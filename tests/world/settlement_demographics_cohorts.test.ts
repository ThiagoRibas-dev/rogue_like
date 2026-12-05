import { describe, expect, test } from 'bun:test';
import {
  CARAVAN_SHOP_CASH_REFILL_RATIO,
  SETTLEMENT_SCARCITY_MAX_MULT,
  SETTLEMENT_SCARCITY_MIN_MULT,
  TABLE_5_3_MAX_NPC_LEVEL
} from '../../src/constants/macro_world.constants.ts';
import { addComponent, getComponent, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { generateContinentalMacroWorld } from '../../src/map/worldgen_continent.ts';
import { resolveCurrencyConfig, setEntityCurrencyBalance, toBaseUnits } from '../../src/systems/currency.system.ts';
import { createMacroRng } from '../../src/systems/macro/macro_world.system.ts';
import {
  computeSettlementReadyCashCapBaseUnits,
  rollHighestLevelLocals,
  seedSiteCohorts,
  summarizeCohortsPopulation
} from '../../src/systems/macro/macro_demographics.ts';
import {
  advanceMacroWorldTicks,
  applyMacroTickBatchToGameState
} from '../../src/systems/macro/macro_world.system.ts';
import {
  generateLegendsWorldSync,
  seedGameStateFromLegends
} from '../../src/systems/macro/legends_simulator.ts';
import {
  buildLegendsInputWithRuleset,
  buildMacroSimContextWithRuleset,
  computeSettlementScarcityMultiplier,
  resolveAllDemographicProfiles,
  resolveAllSettlementCategories,
  resolveShopEconomyProfile
} from '../../src/systems/macro/settlement_registry.ts';
import { materializeMacroSitesForArea } from '../../src/systems/map/site_materializer.ts';
import { executeBuyItem, executeSellItem, restockShop } from '../../src/systems/shop.system.ts';
import { ComponentType, type InventoryComponent, type ShopComponent } from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { evaluateMerchantBuybackEligibility, getTradePriceBreakdown } from '../../src/utils/trade.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function seedLiveAreaWorld(campaignId: string, seed = 21401): { readonly state: GameState; readonly siteId: string } {
  const campaign = loadCampaignFromDisk(campaignId);
  const base = buildGameState(campaign, seed);
  const input = buildLegendsInputWithRuleset(campaign, seed);
  const macro = generateLegendsWorldSync({ ...input, width: 20, height: 20, historyYears: 40, siteCount: 6 });
  let state = seedGameStateFromLegends(base, macro);

  const boundSiteId =
    campaign.areas[state.currentAreaId]?.macroSiteId ??
    campaign.rules.macroWorld?.areaSiteBindings?.[state.currentAreaId] ??
    Object.keys(macro.sites)[0]!;
  const resolvedSite = state.macroWorld?.sites[boundSiteId];
  if (state.macroWorld && resolvedSite && resolvedSite.boundAreaId !== state.currentAreaId) {
    const existingBinding =
      campaign.areas[state.currentAreaId]?.macroSiteId ??
      campaign.rules.macroWorld?.areaSiteBindings?.[state.currentAreaId];
    if (!existingBinding) {
      state = {
        ...state,
        macroWorld: {
          ...state.macroWorld,
          sites: {
            ...state.macroWorld.sites,
            [boundSiteId]: {
              ...resolvedSite,
              boundAreaId: state.currentAreaId
            }
          }
        }
      };
    }
  }
  return { state, siteId: boundSiteId };
}

describe('Phase 59 M214: Settlement Categories, Demographic Profiles, Trade Caps & Wild Ecology', () => {
  test('D&D 3.5e DMG Table 5-2 categories and Table 5-3 cultural profiles resolve via RulesetContract and compute ready cash', () => {
    const dndCampaign = loadCampaignFromDisk('dnd35e-crypt');
    const dndState = buildGameState(dndCampaign, 21402);

    const categories = resolveAllSettlementCategories(dndState);
    expect(Object.keys(categories).length).toBe(8);
    expect(categories['thorp']?.gpLimitInBaseUnits).toBe(4000);
    expect(categories['village']?.gpLimitInBaseUnits).toBe(20000);
    expect(categories['metropolis']?.gpLimitInBaseUnits).toBe(10000000);

    const profiles = resolveAllDemographicProfiles(dndState);
    expect(profiles['human_frontier']).toBeDefined();
    expect(profiles['dwarven_hold']?.speciesWeights['dwarf']).toBeGreaterThan(0.8);
    expect(profiles['elven_enclave']?.speciesWeights['elf']).toBeGreaterThan(0.8);

    const villageCash = computeSettlementReadyCashCapBaseUnits(categories['village']!, 600);
    // DMG: (200 gp * 600) / 20 = 6,000 gp = 600,000 cp
    expect(villageCash).toBe(600000);

    const defaultCampaign = loadCampaignFromDisk('default');
    const defaultState = buildGameState(defaultCampaign, 21403);
    const defaultCats = resolveAllSettlementCategories(defaultState);
    expect(defaultCats['small_town']?.gpLimitInBaseUnits).toBe(800);

    // Unbound campaign merchants stay unconstrained
    const shroudgarde = loadCampaignFromDisk('realms-of-shroudgarde');
    const shroudState = buildGameState(shroudgarde, 21404);
    expect(resolveShopEconomyProfile(shroudState)).toBeUndefined();
  });

  test('executeSellItem enforces DMG GP limit and independent per-shop ready cash pool, while caravans replenish cash', () => {
    initRNG(21405);
    const { state: initial, siteId } = seedLiveAreaWorld('dnd35e-crypt', 21405);
    const currencyCfg = resolveCurrencyConfig(initial);

    // Pick two merchant templates or spawn two shopkeepers in safe_hub (village: 200 gp = 20,000 cp limit)
    const merchantTplId = Object.entries(initial.campaign.entities).find(([, t]) => t.shop !== undefined)?.[0];
    expect(merchantTplId).toBeDefined();

    let state = initial;
    let merchA: EntityId;
    let merchB: EntityId;
    [state, merchA] = spawnEntity(state, merchantTplId!, 3, 3);
    [state, merchB] = spawnEntity(state, merchantTplId!, 4, 3);

    // Ensure merchants accept general sellable items
    const shopA = getComponent(state, merchA, ComponentType.Shop) as ShopComponent;
    const shopB = getComponent(state, merchB, ComponentType.Shop) as ShopComponent;
    expect(shopA.readyCashCapBaseUnits).toBeGreaterThan(0);
    expect(shopA.readyCashRemainingBaseUnits).toBe(shopA.readyCashCapBaseUnits);
    expect(shopB.readyCashRemainingBaseUnits).toBe(shopB.readyCashCapBaseUnits);

    // Give shopA buyTags matching a valuable test item, and set tight ready cash for cash depletion check
    const tightCap = 5000; // 50 gp = 5,000 cp
    state = addComponent(state, merchA, {
      ...shopA,
      buyTags: [],
      readyCashCapBaseUnits: tightCap,
      readyCashRemainingBaseUnits: tightCap
    });
    state = addComponent(state, merchB, {
      ...shopB,
      buyTags: []
    });

    // Inject two custom test items: one exceeding 200 gp limit (350 gp), one within limit (120 gp -> ~30 gp sell)
    const highValueItemId = 'test_mithral_coronet';
    const modestItemId = 'test_silver_chalice';
    const baseTemplateItem = Object.values(state.campaign.items).find((it) => !it.currencyGrant)!;
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        items: {
          ...state.campaign.items,
          [highValueItemId]: {
            ...baseTemplateItem,
            id: highValueItemId,
            name: 'Mithral Coronet',
            baseValue: 350,
            currencyUnit: 'gp',
            tags: ['valuable']
          },
          [modestItemId]: {
            ...baseTemplateItem,
            id: modestItemId,
            name: 'Silver Chalice',
            baseValue: 120,
            currencyUnit: 'gp',
            tags: ['valuable']
          }
        }
      }
    };

    const playerId = state.entities.find((eid) => getComponent(state, eid, ComponentType.Player) !== undefined)!;
    let expensiveEntityId: EntityId;
    let modestEntityId1: EntityId;
    let modestEntityId2: EntityId;
    [state, expensiveEntityId] = spawnItem(state, highValueItemId, 0, 0);
    [state, modestEntityId1] = spawnItem(state, modestItemId, 0, 0);
    [state, modestEntityId2] = spawnItem(state, modestItemId, 0, 0);
    state = removeComponent(state, expensiveEntityId, ComponentType.Position);
    state = removeComponent(state, modestEntityId1, ComponentType.Position);
    state = removeComponent(state, modestEntityId2, ComponentType.Position);
    const pInv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, {
      ...pInv,
      items: [...pInv.items, expensiveEntityId, modestEntityId1, modestEntityId2]
    });

    // 1. Over-limit item (> 200 gp) must be rejected cleanly
    const overLimitSell = executeSellItem(state, playerId, merchA, expensiveEntityId);
    expect(overLimitSell.success).toBe(false);
    expect(overLimitSell.state.messages[overLimitSell.state.messages.length - 1]?.text.toLowerCase()).toContain('gp limit');

    // 2. Affordable chalice sells and decrements Shop A's ready cash, leaving Shop B untouched
    const sellChalice1 = executeSellItem(overLimitSell.state, playerId, merchA, modestEntityId1);
    expect(sellChalice1.success).toBe(true);
    const postShopA = getComponent(sellChalice1.state, merchA, ComponentType.Shop) as ShopComponent;
    const postShopB = getComponent(sellChalice1.state, merchB, ComponentType.Shop) as ShopComponent;
    expect(postShopA.readyCashRemainingBaseUnits!).toBeLessThan(tightCap);
    expect(postShopB.readyCashRemainingBaseUnits).toBe(shopB.readyCashRemainingBaseUnits);

    // 3. Second chalice exceeds Shop A's remaining cash -> rejected cleanly
    state = addComponent(sellChalice1.state, merchA, {
      ...postShopA,
      readyCashRemainingBaseUnits: 500
    });
    const brokeSell = executeSellItem(state, playerId, merchA, modestEntityId2);
    expect(brokeSell.success).toBe(false);
    expect(brokeSell.state.messages[brokeSell.state.messages.length - 1]?.text.toLowerCase()).toContain('ready cash');

    // Verify UI eligibility helper agrees cleanly
    const uiElig = evaluateMerchantBuybackEligibility(
      brokeSell.state,
      merchA,
      state.campaign.items[modestItemId]!,
      toBaseUnits(30, 'gp', currencyCfg)
    );
    expect(uiElig.allowed).toBe(false);

    // 4. Buying back increases Shop A ready cash; caravan arrival also replenishes ready cash
    state = setEntityCurrencyBalance(brokeSell.state, playerId, toBaseUnits(500, 'gp', currencyCfg));
    const buyBack = executeBuyItem(state, playerId, merchA, modestEntityId1);
    expect(buyBack.success).toBe(true);
    const afterBuyShopA = getComponent(buyBack.state, merchA, ComponentType.Shop) as ShopComponent;
    expect(afterBuyShopA.readyCashRemainingBaseUnits!).toBeGreaterThan(500);

    // 5. Caravan delta arrival replenishes shop ready cash pool
    const lowCash = 100;
    let caravanState: GameState = addComponent(buyBack.state, merchA, {
      ...afterBuyShopA,
      readyCashCapBaseUnits: tightCap,
      readyCashRemainingBaseUnits: lowCash
    });
    const activeMacro = caravanState.macroWorld!;
    caravanState = {
      ...caravanState,
      macroWorld: {
        ...activeMacro,
        pendingSiteDeltas: [
          ...activeMacro.pendingSiteDeltas,
          {
            id: 'test_caravan_refill_1',
            tick: activeMacro.currentTick + 1,
            siteId,
            kind: 'caravan_arrived',
            factionId: 'town',
            itemTemplateTags: ['valuable'],
            summary: 'Merchant train arrived with coin and wares.'
          }
        ]
      }
    };
    const afterCaravan = materializeMacroSitesForArea(caravanState, caravanState.currentAreaId);
    const refilledShop = getComponent(afterCaravan, merchA, ComponentType.Shop) as ShopComponent;
    expect(refilledShop.readyCashRemainingBaseUnits!).toBeGreaterThan(lowCash);
    expect(Math.round(tightCap * CARAVAN_SHOP_CASH_REFILL_RATIO)).toBeGreaterThan(0);

    // 6. Save/load preserves ShopComponent readyCashRemainingBaseUnits
    const reloaded = deserializeGameState(serializeGameState(afterCaravan));
    const reloadedShop = getComponent(reloaded, merchA, ComponentType.Shop) as ShopComponent;
    expect(reloadedShop.readyCashRemainingBaseUnits).toBe(refilledShop.readyCashRemainingBaseUnits);

    // 7. Restock shop clears & refills readyCashRemainingBaseUnits
    const emptiedState = addComponent(afterCaravan, merchA, {
      ...refilledShop,
      inventory: [],
      buyTags: ['valuable'],
      readyCashRemainingBaseUnits: 0
    });
    const restocked = restockShop(emptiedState, merchA);
    const restockedShop = getComponent(restocked, merchA, ComponentType.Shop) as ShopComponent;
    expect(restockedShop.readyCashRemainingBaseUnits!).toBeGreaterThan(0);
  });

  test('Scarcity/prosperity curve stays bounded within [0.80, 1.25] and updates TradePriceBreakdown', () => {
    const { state, siteId } = seedLiveAreaWorld('default', 21406);
    const merchantTplId = Object.entries(state.campaign.entities).find(([, t]) => t.shop !== undefined)?.[0]!;
    const [spawnedState, merchId] = spawnEntity(state, merchantTplId, 3, 3);
    const playerId = spawnedState.entities.find((eid) => getComponent(spawnedState, eid, ComponentType.Player) !== undefined)!;

    const baseSite = spawnedState.macroWorld!.sites[siteId]!;
    const boomSite = { ...baseSite, prosperity: 100, foodStock: 100 };
    const famineSite = { ...baseSite, prosperity: 0, foodStock: 0 };
    const neutralSite = { ...baseSite, prosperity: 50, foodStock: 50 };

    expect(computeSettlementScarcityMultiplier(neutralSite, ['food'])).toBe(1.0);
    expect(computeSettlementScarcityMultiplier(boomSite, ['food'])).toBe(SETTLEMENT_SCARCITY_MIN_MULT);
    expect(computeSettlementScarcityMultiplier(famineSite, ['food'])).toBe(SETTLEMENT_SCARCITY_MAX_MULT);

    const famineState: GameState = {
      ...spawnedState,
      macroWorld: {
        ...spawnedState.macroWorld!,
        sites: { ...spawnedState.macroWorld!.sites, [siteId]: famineSite }
      }
    };
    const famineBreakdown = getTradePriceBreakdown(famineState, merchId, playerId, false, ['food']);
    expect(famineBreakdown.annotations.some((a) => a.includes('Settlement Economy'))).toBe(true);
    expect(famineBreakdown.economyProfile).toBeDefined();
  });

  test('Table 5-3 local rolling honors bonusRollRules, clamps to [1, 20], and dwarven_hold seeds majority dwarf cohorts matching total population', () => {
    const dndCampaign = loadCampaignFromDisk('dnd35e-crypt');
    const context = buildMacroSimContextWithRuleset(dndCampaign);
    const thorp = context.settlementCategories?.['thorp'];
    const dwarvenHold = context.demographicProfiles?.['dwarven_hold'];
    expect(thorp).toBeDefined();
    expect(dwarvenHold).toBeDefined();

    // Sample across seeds to verify [1, 20] clamping and thorp bonus rule range
    let sawHighNature = false;
    for (let s = 1; s <= 120; s++) {
      const locals = rollHighestLevelLocals(thorp, dwarvenHold, createMacroRng(21407, s));
      for (const entry of locals) {
        expect(entry.level).toBeGreaterThanOrEqual(1);
        expect(entry.level).toBeLessThanOrEqual(TABLE_5_3_MAX_NPC_LEVEL);
        if ((entry.classOrTrackId === 'druid' || entry.classOrTrackId === 'ranger') && entry.level >= 9) {
          sawHighNature = true;
        }
      }
    }
    expect(sawHighNature).toBe(true);

    // Seed cohorts for a small_town Dwarven Hold and verify exact population sum & dwarf ratio
    const smallTown = context.settlementCategories?.['small_town'];
    const cohorts = seedSiteCohorts(1200, smallTown, dwarvenHold, context);
    const summary = summarizeCohortsPopulation(cohorts, context);
    expect(summary.adultPopulation).toBe(1200);
    expect(summary.totalPopulation).toBeGreaterThan(1200);
    const dwarfMembers = cohorts
      .filter((c) => c.speciesId === 'dwarf')
      .reduce((sum, c) => sum + c.count + c.promotedIndices.length, 0);
    expect(dwarfMembers / summary.totalPopulation).toBeGreaterThan(0.75);
  });

  test('Ring-2 cohort births/aging/mortality and predator-prey wild ecology stay synchronized across seasons and save round-trips', () => {
    const campaign = loadCampaignFromDisk('default');
    const context = buildMacroSimContextWithRuleset(campaign);
    const input = buildLegendsInputWithRuleset(campaign, 21408);
    const world0 = generateContinentalMacroWorld({ ...input, width: 24, height: 24, siteCount: 6 });

    expect(world0.wildPopulations && world0.wildPopulations.length > 0).toBe(true);
    for (const site of Object.values(world0.sites)) {
      expect(site.cohorts && site.cohorts.length > 0).toBe(true);
      expect(site.highestLevelLocals && site.highestLevelLocals.length > 0).toBe(true);
      const summed = summarizeCohortsPopulation(site.cohorts!, context);
      expect(summed.totalPopulation).toBe(site.population);
      expect(summed.adultPopulation).toBe(site.adultPopulation);
    }

    // Advance 40 macro ticks (~several months/seasons) and verify cohorts & wildlife stability
    const batch = advanceMacroWorldTicks(world0, world0.currentTick + 40, context);
    const worldLater = batch.nextMacroWorld;
    for (const site of Object.values(worldLater.sites)) {
      if (site.cohorts && site.cohorts.length > 0) {
        const summed = summarizeCohortsPopulation(site.cohorts, context);
        expect(summed.totalPopulation).toBe(site.population);
        expect(summed.adultPopulation).toBe(site.adultPopulation);
        expect(site.population).toBeGreaterThanOrEqual(1);
      }
    }
    for (const bucket of worldLater.wildPopulations ?? []) {
      expect(Number.isFinite(bucket.count)).toBe(true);
      expect(bucket.count).toBeGreaterThanOrEqual(0);
      expect(bucket.count).toBeLessThanOrEqual(bucket.carryingCapacity);
    }

    // Save/load round-trip on MacroWorldState cohorts + wildPopulations
    const state0 = seedGameStateFromLegends(buildGameState(campaign, 21408), world0);
    const state1 = applyMacroTickBatchToGameState(state0, batch);
    const roundTripped = deserializeGameState(serializeGameState(state1));
    expect(roundTripped.macroWorld?.wildPopulations).toEqual(state1.macroWorld?.wildPopulations);
    expect(roundTripped.macroWorld?.sites).toEqual(state1.macroWorld?.sites);
  });

  test('Campaign validator passes default and dnd35e-crypt cleanly and rejects broken settlement refs', async () => {
    const defaultCampaign = loadCampaignFromDisk('default');
    const reportDefault = await validateCampaign(defaultCampaign);
    expect(reportDefault.errors).toEqual([]);

    const dndCampaign = loadCampaignFromDisk('dnd35e-crypt');
    const reportDnd = await validateCampaign(dndCampaign);
    expect(reportDnd.errors).toEqual([]);

    const brokenCampaign = {
      ...defaultCampaign,
      areas: {
        ...defaultCampaign.areas,
        safe_hub: {
          ...defaultCampaign.areas['safe_hub']!,
          settlementCategoryId: 'nonexistent_settlement_tier'
        }
      }
    };
    const reportBroken = await validateCampaign(brokenCampaign);
    expect(reportBroken.errors.some((e) => e.path.includes('settlementCategoryId'))).toBe(true);
  });
});
