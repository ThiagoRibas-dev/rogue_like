import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { deserializeGameState, serializeGameState } from '../../../src/core/save.ts';
import { DND35E_POISON_METADATA_KEY } from '../../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import {
  executeDnD35eCraftPoisonmakingWeek,
  findMatchingRawVenomGland,
  RAW_VENOM_GLAND_ITEM_ID,
  REFINE_POISON_RECIPE_ID,
  VENOM_GLAND_YIELD_TAG
} from '../../../src/rulesets/dnd35e/afflictions/affliction_crafting.ts';
import { DND35E_CP_PER_GP, DND35E_DEFAULT_CURRENCY_CONFIG } from '../../../src/rulesets/dnd35e/currency.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { harvestCorpseTag, spawnCorpseForSlainEntity } from '../../../src/systems/corpse.system.ts';
import {
  addEntityCurrency,
  getEntityCurrencyBalance,
  resolveItemBaseValueInBaseUnits
} from '../../../src/systems/currency.system.ts';
import {
  advanceWorkshopBillWork,
  enqueueCraftingBill,
  registerWorkshop
} from '../../../src/systems/labor/workshop.system.ts';
import { executeSellItem } from '../../../src/systems/shop.system.ts';
import { getTurnsPerDay } from '../../../src/systems/world_clock.system.ts';
import { getEffectiveItemPriceInBaseUnits } from '../../../src/utils/trade.ts';
import {
  ComponentType,
  type CorpseComponent,
  type ItemComponent,
  toItemInstanceId
} from '../../../src/types/components.types.ts';
import { buildAfflictionArena, createHydratedHero, createHydratedMonster } from './_affliction_test_helpers.ts';

describe('Milestone 233.1 — Generic Corpse Venom Harvesting, Craft (poisonmaking) & Workshop Bills', () => {
  test('Wyvern corpse auto-extracts 500 gp raw venom gland usable for sale or 1/6 Craft gold discount', () => {
    const arena = buildAfflictionArena(23301);
    const crafterSetup = createHydratedHero(arena.state, {
      name: 'Master Poisoner',
      raceId: 'human',
      classId: 'rogue',
      level: 8,
      isPlayer: true,
      abilityScores: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 10 },
      skillRanks: { craft_poisonmaking: 11 },
      x: 5,
      y: 5
    });
    const wyvernSetup = createHydratedMonster(crafterSetup.state, {
      name: 'Elder Wyvern',
      raceId: 'wyvern',
      x: 6,
      y: 5
    });
    let state = wyvernSetup.state;
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        items: {
          ...state.campaign.items,
          raw_venom_gland: {
            id: 'raw_venom_gland',
            name: 'Raw Venom Gland',
            description: 'Raw reagent',
            glyph: ',',
            fg: '#2ecc71',
            bg: 'transparent',
            category: 'tool',
            weight: 1,
            baseValue: 1,
            tags: ['harvest_yield:venom_gland', 'raw_venom_reagent']
          }
        }
      }
    };
    const crafterId = crafterSetup.entityId;
    const wyvernId = wyvernSetup.entityId;

    // 1. Spawn corpse from slain wyvern while victim is still in ECS
    const corpseRes = spawnCorpseForSlainEntity(state, wyvernId, 6, 5);
    expect(corpseRes.corpseEntityId).toBeDefined();
    state = corpseRes.state;
    const corpseId = corpseRes.corpseEntityId!;
    const corpse = getComponent(state, corpseId, ComponentType.Corpse) as CorpseComponent;
    expect(corpse.harvestableTags).toContain(VENOM_GLAND_YIELD_TAG);
    expect(corpse.harvestYieldOverrides?.[VENOM_GLAND_YIELD_TAG]?.customBaseValue).toBe(500);

    // 2. Harvest venom_gland cleanly into crafter inventory
    const harvestRes = harvestCorpseTag(state, crafterId, corpseId, VENOM_GLAND_YIELD_TAG);
    expect(harvestRes.success).toBe(true);
    state = harvestRes.state;

    const glandId = findMatchingRawVenomGland(state, crafterId, 'wyvern_poison');
    expect(glandId).toBeDefined();
    const glandItem = getComponent(state, glandId!, ComponentType.Item) as ItemComponent;
    expect(glandItem.itemId).toBe(RAW_VENOM_GLAND_ITEM_ID);
    expect(glandItem.customBaseValue).toBe(500);
    expect(glandItem.customCurrencyUnit).toBe('gp');
    expect(glandItem.customMetadata?.[DND35E_POISON_METADATA_KEY.PoisonId]).toBe('wyvern_poison');
    expect(
      resolveItemBaseValueInBaseUnits(
        state.campaign.items[glandItem.itemId] ?? { baseValue: 1 },
        DND35E_DEFAULT_CURRENCY_CONFIG,
        glandItem
      )
    ).toBe(500 * DND35E_CP_PER_GP);

    // 3. Selling a harvested gland pays based on 500 gp custom value, not template 1 gp
    const [withMerchant, merchantId] = createEntity(state, 'Alchemist Merchant');
    state = withMerchant;
    state = addComponent(state, merchantId, { type: ComponentType.Actor, speed: 100 });
    state = addComponent(state, merchantId, { type: ComponentType.Position, x: 5, y: 6, z: 0 });
    state = addComponent(state, merchantId, {
      type: ComponentType.Inventory,
      items: [],
      baseCapacity: 30
    });
    state = addComponent(state, merchantId, {
      type: ComponentType.Shop,
      inventory: [],
      markupMultiplier: 1.0,
      buyTags: [],
      sellTags: [],
      readyCashRemainingBaseUnits: 5000 * DND35E_CP_PER_GP,
      readyCashCapBaseUnits: 5000 * DND35E_CP_PER_GP
    });
    state = addEntityCurrency(state, merchantId, 5000 * DND35E_CP_PER_GP).state;
    const balanceBeforeSale = getEntityCurrencyBalance(state, crafterId);
    // Village merchant (200 gp / 20 pp limit) rejects the 500 gp harvested gland (proving customBaseValue overrides template 1 gp)
    const villageSellRes = executeSellItem(state, crafterId, merchantId, glandId!);
    expect(villageSellRes.success).toBe(false);

    // At an uncapped merchant, selling the 500 gp gland succeeds at its custom base valuation
    const currentArea = state.campaign.areas[state.currentAreaId]!;
    const uncappedState = {
      ...state,
      macroWorld: undefined,
      campaign: {
        ...state.campaign,
        areas: {
          ...state.campaign.areas,
          [state.currentAreaId]: { ...currentArea, settlementCategoryId: undefined }
        }
      }
    };
    const expectedSalePrice = getEffectiveItemPriceInBaseUnits(
      uncappedState,
      uncappedState.campaign.items[glandItem.itemId]!,
      merchantId,
      crafterId,
      true,
      glandItem
    );
    const sellRes = executeSellItem(uncappedState, crafterId, merchantId, glandId!);
    expect(sellRes.success).toBe(true);
    const balanceAfterSale = getEntityCurrencyBalance(sellRes.state, crafterId);
    expect(balanceAfterSale - balanceBeforeSale).toBe(expectedSalePrice);
    expect(expectedSalePrice).toBeGreaterThanOrEqual(150 * DND35E_CP_PER_GP);

    // 4. Attempting to start crafting with gland but insufficient gold (0 gp < 500 gp 1/6 raw cost) must fail WITHOUT consuming gland
    const brokeCraft = executeDnD35eCraftPoisonmakingWeek(state, crafterId, 'wyvern_poison', {
      forcedD20: 20,
      advanceTime: false
    });
    expect(brokeCraft.success).toBe(false);
    expect(findMatchingRawVenomGland(brokeCraft.state, crafterId, 'wyvern_poison')).toBe(glandId);

    // 5. With sufficient gold, supplying the gland cuts raw material gold from 1/3 (1000 gp) to 1/6 (500 gp)
    const craftState = addEntityCurrency(state, crafterId, 1000 * DND35E_CP_PER_GP).state;
    const goldBeforeCraft = getEntityCurrencyBalance(craftState, crafterId);

    // Craft week 1 fails by 5+ -> spends 500 gp (1/6) + gland, ruins half (250 gp replacement required)
    const ruinWeek = executeDnD35eCraftPoisonmakingWeek(craftState, crafterId, 'wyvern_poison', {
      forcedD20: 1,
      advanceTime: false
    });
    expect(ruinWeek.success).toBe(true);
    expect(ruinWeek.usedRawVenomGland).toBe(true);
    expect(ruinWeek.ruinedMaterials).toBe(true);
    expect(ruinWeek.replacementGoldNeededGp).toBe(250);
    expect(goldBeforeCraft - getEntityCurrencyBalance(ruinWeek.state, crafterId)).toBe(500 * DND35E_CP_PER_GP);

    // Save/load round-trip mid-project preserves poisonmakingProjects + corpse harvestYieldOverrides
    const serializedMid = JSON.parse(JSON.stringify(serializeGameState(ruinWeek.state)));
    const rehydratedMid = deserializeGameState(serializedMid, ruinWeek.state.campaign);
    const restoredProj = getDnD35EntityData(rehydratedMid, crafterId).poisonmakingProjects?.['wyvern_poison'];
    expect(restoredProj?.usedRawVenomGland).toBe(true);
    expect(restoredProj?.pendingReplacementGoldGp).toBe(250);
    const restoredCorpse = getComponent(rehydratedMid, corpseId, ComponentType.Corpse) as CorpseComponent;
    expect(restoredCorpse.harvestYieldOverrides?.[VENOM_GLAND_YIELD_TAG]?.customBaseValue).toBe(500);

    // Week 2+ pays 250 gp replacement and completes 3000 gp wyvern poison at check * DC gp/week
    let multiState = rehydratedMid;
    const dnd = getDnD35EntityData(multiState, crafterId);
    multiState = setDnD35EntityData(multiState, crafterId, {
      ...dnd,
      skillRanks: { ...dnd.skillRanks, craft_poisonmaking: 15 }
    });
    let completedVialId: number | undefined;
    for (let wk = 0; wk < 6; wk++) {
      const wkRes = executeDnD35eCraftPoisonmakingWeek(multiState, crafterId, 'wyvern_poison', {
        forcedD20: 20,
        advanceTime: false
      });
      expect(wkRes.success).toBe(true);
      expect(wkRes.skillUsed).toBe('craft_poisonmaking');
      expect(wkRes.progressAddedGp).toBe(wkRes.checkTotal * wkRes.dc);
      multiState = wkRes.state;
      if (wkRes.completed) {
        completedVialId = wkRes.spawnedItemEntityId;
        break;
      }
    }
    expect(completedVialId).toBeDefined();
    const vialItem = getComponent(multiState, completedVialId!, ComponentType.Item) as ItemComponent;
    expect(vialItem.customBaseValue).toBe(3000);
    expect(vialItem.coatingOverride?.poisonId).toBe('wyvern_poison');
    expect(vialItem.coatingOverride?.dcOverride).toBe(17);
    // Total gold spent = 500 gp (1/6 gland discount) + 250 gp (ruined replacement) = 750 gp
    expect(goldBeforeCraft - getEntityCurrencyBalance(multiState, crafterId)).toBe(750 * DND35E_CP_PER_GP);
  });

  test('Crafting without gland charges 1/3 market price, advances 7-day downtime, and respects Alchemy fallback vs untrained Int', () => {
    const arena = buildAfflictionArena(23302);
    const alchemistSetup = createHydratedHero(arena.state, {
      name: 'Field Alchemist',
      raceId: 'human',
      classId: 'wizard',
      level: 5,
      isPlayer: true,
      abilityScores: { str: 10, dex: 12, con: 12, int: 18, wis: 12, cha: 10 },
      skillRanks: { craft_alchemy: 8 },
      x: 5,
      y: 5
    });
    const untrainedSetup = createHydratedHero(alchemistSetup.state, {
      name: 'Untrained Dabbler',
      raceId: 'human',
      classId: 'fighter',
      level: 3,
      factionId: 'player',
      abilityScores: { str: 12, dex: 12, con: 12, int: 14, wis: 10, cha: 10 },
      skillRanks: {},
      x: 6,
      y: 5
    });

    // 1. Alchemist (0 poisonmaking ranks, 8 alchemy ranks) auto-substitutes Craft (alchemy) at -4, pays 1/3 (25 gp), advances 7 days
    let state = addEntityCurrency(untrainedSetup.state, alchemistSetup.entityId, 500 * DND35E_CP_PER_GP).state;
    const goldBefore = getEntityCurrencyBalance(state, alchemistSetup.entityId);
    const turnBefore = state.globalTurn;
    const weekRes = executeDnD35eCraftPoisonmakingWeek(state, alchemistSetup.entityId, 'drow_poison', {
      forcedD20: 15,
      advanceTime: true
    });
    expect(weekRes.success).toBe(true);
    expect(weekRes.usedRawVenomGland).toBe(false);
    expect(weekRes.usedAlchemyFallback).toBe(true);
    expect(weekRes.skillUsed).toBe('craft_alchemy');
    // Drow poison 75 gp -> 1/3 raw cost = 25 gp; check 15 + 8 (ranks) + 4 (Int) - 4 (substitution) = 23 vs DC 18
    expect(weekRes.completed).toBe(true);
    expect(weekRes.checkTotal).toBe(23);
    expect(goldBefore - getEntityCurrencyBalance(weekRes.state, alchemistSetup.entityId)).toBe(25 * DND35E_CP_PER_GP);
    expect(weekRes.state.globalTurn - turnBefore).toBe(7 * getTurnsPerDay(state));

    // 2. Untrained actor with 0 ranks in BOTH skills rolls untrained Craft (poisonmaking) without unwarranted -4 penalty
    const untrainedState = addEntityCurrency(untrainedSetup.state, untrainedSetup.entityId, 100 * DND35E_CP_PER_GP).state;
    const untrainedRes = executeDnD35eCraftPoisonmakingWeek(untrainedState, untrainedSetup.entityId, 'drow_poison', {
      forcedD20: 16,
      advanceTime: false
    });
    expect(untrainedRes.success).toBe(true);
    expect(untrainedRes.usedAlchemyFallback).toBe(false);
    expect(untrainedRes.skillUsed).toBe('craft_poisonmaking');
    // 16 + 2 (Int 14) = 18 vs DC 18 -> succeeds cleanly
    expect(untrainedRes.checkTotal).toBe(18);
    expect(untrainedRes.completed).toBe(true);
  });

  test('Workshop bill completion enforces Craft (poisonmaking) check and 1/6 raw gold debit', () => {
    const arena = buildAfflictionArena(23303);
    const workerSetup = createHydratedHero(arena.state, {
      name: 'Workshop Poisoner',
      raceId: 'human',
      classId: 'rogue',
      level: 5,
      isPlayer: true,
      abilityScores: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 10 },
      skillRanks: { craft_poisonmaking: 8 },
      x: 5,
      y: 5
    });
    let state = workerSetup.state;
    const workerId = workerSetup.entityId;

    state = {
      ...state,
      campaign: {
        ...state.campaign,
        items: {
          ...state.campaign.items,
          raw_venom_gland: {
            id: 'raw_venom_gland',
            name: 'Raw Venom Gland',
            description: 'Raw reagent',
            glyph: ',',
            fg: '#2ecc71',
            bg: 'transparent',
            category: 'tool',
            weight: 1,
            baseValue: 1,
            tags: ['harvest_yield:venom_gland', 'raw_venom_reagent']
          },
          crafted_poison_vial: {
            id: 'crafted_poison_vial',
            name: 'Refined Poison Vial',
            description: 'Refined vial',
            glyph: '!',
            fg: '#9b59b6',
            bg: 'transparent',
            category: 'tool',
            weight: 1,
            baseValue: 100,
            tags: ['poison', 'coating', 'crafted_poison_vial']
          }
        },
        rules: {
          ...state.campaign.rules,
          craftingRecipes: {
            ...(state.campaign.rules.craftingRecipes ?? {}),
            [REFINE_POISON_RECIPE_ID]: {
              id: REFINE_POISON_RECIPE_ID,
              name: 'Refine Poison Vial',
              workshopTag: 'workshop:alchemy',
              skillId: 'craft_poisonmaking',
              requiredInputs: [{ tag: 'raw_venom_reagent', count: 1 }],
              workUnits: 1,
              outputs: [{ itemId: 'crafted_poison_vial', count: 1 }]
            }
          }
        }
      }
    };

    const [afterWs, wsId] = createEntity(state, 'Alchemy Bench');
    state = afterWs;
    state = addComponent(state, wsId, { type: ComponentType.Position, x: 5, y: 6, z: 0 });
    state = registerWorkshop(state, wsId, 'workshop:alchemy');

    const placeWyvernGland = (s: typeof state): typeof state => {
      const [afterGland, glandId] = createEntity(s, 'Raw Wyvern Poison Gland');
      let next = addComponent(afterGland, glandId, {
        type: ComponentType.Item,
        itemId: 'raw_venom_gland',
        instanceId: toItemInstanceId(`raw_gland_${glandId}`),
        customBaseValue: 500,
        customCurrencyUnit: 'gp',
        customMetadata: {
          [DND35E_POISON_METADATA_KEY.Kind]: DND35E_POISON_METADATA_KEY.RawVenomReagent,
          [DND35E_POISON_METADATA_KEY.PoisonId]: 'wyvern_poison'
        }
      });
      next = addComponent(next, glandId, {
        type: ComponentType.Tags,
        tags: ['raw_venom_reagent', 'poison_source:wyvern_poison']
      });
      return addComponent(next, glandId, { type: ComponentType.Position, x: 5, y: 6, z: 0 });
    };

    // Case A: Insufficient gold (< 500 gp 1/6 raw reagent cost) blocks free poison exploit
    let brokeState = placeWyvernGland(state);
    brokeState = enqueueCraftingBill(brokeState, wsId, {
      billId: 'bill_wyvern_broke',
      recipeId: REFINE_POISON_RECIPE_ID,
      targetCount: 1,
      recipeContext: { poisonId: 'wyvern_poison', forcedD20: 20 }
    });
    const brokeWork = advanceWorkshopBillWork(brokeState, workerId, wsId, 'bill_wyvern_broke');
    const brokeVial = brokeWork.state.entities.find((eid) => {
      const it = getComponent(brokeWork.state, eid, ComponentType.Item) as ItemComponent | undefined;
      return it?.itemId === 'crafted_poison_vial';
    });
    expect(brokeVial).toBeUndefined();

    // Case B: Sufficient gold but failed Craft (poisonmaking) check destroys placeholder vial cleanly
    let failState = addEntityCurrency(placeWyvernGland(state), workerId, 600 * DND35E_CP_PER_GP).state;
    failState = enqueueCraftingBill(failState, wsId, {
      billId: 'bill_wyvern_fail',
      recipeId: REFINE_POISON_RECIPE_ID,
      targetCount: 1,
      recipeContext: { poisonId: 'wyvern_poison', forcedD20: 1 }
    });
    const failWork = advanceWorkshopBillWork(failState, workerId, wsId, 'bill_wyvern_fail');
    const failVial = failWork.state.entities.find((eid) => {
      const it = getComponent(failWork.state, eid, ComponentType.Item) as ItemComponent | undefined;
      return it?.itemId === 'crafted_poison_vial';
    });
    expect(failVial).toBeUndefined();

    // Case C: Sufficient gold + passing check deducts 500 gp (1/6) and stamps 3000 gp wyvern poison vial
    let passState = addEntityCurrency(placeWyvernGland(state), workerId, 600 * DND35E_CP_PER_GP).state;
    const goldBeforePass = getEntityCurrencyBalance(passState, workerId);
    passState = enqueueCraftingBill(passState, wsId, {
      billId: 'bill_wyvern_pass',
      recipeId: REFINE_POISON_RECIPE_ID,
      targetCount: 1,
      recipeContext: { poisonId: 'wyvern_poison', forcedD20: 20 }
    });
    // Verify save/load round-trip preserves recipeContext on WorkshopBill
    const serializedWs = JSON.parse(JSON.stringify(serializeGameState(passState)));
    const rehydratedWs = deserializeGameState(serializedWs, passState.campaign);
    const workRes = advanceWorkshopBillWork(rehydratedWs, workerId, wsId, 'bill_wyvern_pass');
    expect(workRes.completed).toBe(true);
    expect(goldBeforePass - getEntityCurrencyBalance(workRes.state, workerId)).toBe(500 * DND35E_CP_PER_GP);
    const spawnedVial = workRes.state.entities.find((eid) => {
      const it = getComponent(workRes.state, eid, ComponentType.Item) as ItemComponent | undefined;
      return it?.itemId === 'crafted_poison_vial';
    });
    expect(spawnedVial).toBeDefined();
    const vialItem = getComponent(workRes.state, spawnedVial!, ComponentType.Item) as ItemComponent;
    expect(vialItem.customName).toBe('Wyvern Poison');
    expect(vialItem.customBaseValue).toBe(3000);
    expect(vialItem.coatingOverride?.poisonId).toBe('wyvern_poison');
    expect(vialItem.coatingOverride?.dcOverride).toBe(17);
  });
});
