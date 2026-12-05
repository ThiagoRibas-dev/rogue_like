import { describe, expect, it } from 'bun:test';
import { processSelectDialogueOptionIntent } from '../../src/actions/dialogue.actions.ts';
import { CURRENT_SAVE_SCHEMA_VERSION } from '../../src/constants/save.constants.ts';
import { PLACE_TAG_HOME } from '../../src/constants/schedule.constants.ts';
import {
  HEARTHSTONE_HUB_DIALOGUE_ID,
  NOTICE_BOARD_HUB_DIALOGUE_ID,
  PROPERTY_TAX_CYCLE_DAYS,
  TAX_DELINQUENCY_CYCLE_THRESHOLD
} from '../../src/constants/settlement.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import {
  deserializeGameState,
  IncompatibleSaveVersionError,
  serializeGameState
} from '../../src/core/save.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import {
  getValidVerbsForTarget,
  hasOutOfReachVerbsForTarget,
  processApplyIntent
} from '../../src/systems/apply.system.ts';
import { isPlayerControlledCompanion } from '../../src/systems/companion_commands.system.ts';
import { getActiveBountiesForActor } from '../../src/systems/crime.system.ts';
import { getEntityCurrencyBalance } from '../../src/systems/currency.system.ts';
import { processDeathSystem } from '../../src/systems/death.system.ts';
import { resolveDialogueTree, startDialogue } from '../../src/systems/dialogue.system.ts';
import { grantItemToActorInventory } from '../../src/systems/inventory.system.ts';
import {
  applyCropPlotCatchUp,
  computeAreaFertilitySummary,
  formatCropPlotKey
} from '../../src/systems/labor/farming.system.ts';
import {
  applyPastureHusbandryCatchUp,
  assignLivestockToPasture,
  createPastureZone
} from '../../src/systems/labor/pasture.system.ts';
import {
  assignSettlementRole,
  claimSettlementTreasury,
  foundOrBindAreaSettlement,
  resolveActorBedQualityMultiplier,
  resolveAreaSettlement,
  setSettlementRank,
  toggleSettlementPolicy
} from '../../src/systems/labor/settlement.system.ts';
import {
  applySettlementEconomyCatchUp,
  computeDelegatedCommerceMultiplier
} from '../../src/systems/labor/settlement_economy.system.ts';
import { createStockpileZone } from '../../src/systems/labor/stockpile.system.ts';
import { applyColonyAreaCatchUp } from '../../src/systems/physics/chunk_catchup.ts';
import {
  executeCivicShiftOrPerformance,
  resolveNoticeBoardJobsForArea
} from '../../src/systems/procedural-quest.system.ts';
import { computeFocusWorkRateMultiplier } from '../../src/systems/psychology/preferences.system.ts';
import { grantQuest } from '../../src/systems/quest.system.ts';
import { applyConsequence } from '../../src/systems/trigger.system.ts';
import { getTurnsPerDay } from '../../src/systems/world_clock.system.ts';
import {
  ComponentType,
  type HusbandryComponent,
  type InventoryComponent,
  type ItemComponent,
  type MemoryComponent,
  type PositionComponent,
  type QuestLogComponent,
  type ScheduleComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildSafeHubState(seed = 21001): { readonly state: GameState; readonly playerId: EntityId } {
  const baseCampaign = loadCampaignFromDisk('default');
  const campaign = {
    ...baseCampaign,
    rules: {
      ...baseCampaign.rules,
      map: { ...baseCampaign.rules.map, startingAreaId: 'safe_hub' }
    }
  };
  let state = buildGameState(campaign, seed);
  for (const placed of campaign.areas['safe_hub']?.placedEntities ?? []) {
    state = spawnEntity(state, placed.templateId, placed.x, placed.y)[0];
  }
  const playerId = getPlayerEntityId(state)!;
  return { state, playerId };
}

describe('Phase 54 / Milestone 210: Homestead, Settlement Spine, Policies, Farming, Livestock & Civic Economy', () => {
  it('1. Unified Settlement Spine, Hearthstone Policies, Bed Quality Scaling & Source-Agnostic Hub Triggering', () => {
    let { state, playerId } = buildSafeHubState(21011);

    // Found homestead settlement in safe_hub and verify MacroSiteRecord bridge if macroWorld exists
    const founded = foundOrBindAreaSettlement(state, {
      areaId: 'safe_hub',
      name: 'Oakvale Homestead',
      ownerEntityId: playerId
    });
    state = founded.state;
    expect(resolveAreaSettlement(state, 'safe_hub')?.name).toBe('Oakvale Homestead');

    // Open Hearthstone hub via prop dialogueId ('__hearthstone__')
    const hearthstoneId = state.entities.find(
      (eid) =>
        (getComponent(state, eid, ComponentType.Dialogue) as { readonly dialogueId?: string } | undefined)
          ?.dialogueId === HEARTHSTONE_HUB_DIALOGUE_ID
    );
    expect(hearthstoneId).toBeDefined();
    const opened = startDialogue(state, hearthstoneId!, HEARTHSTONE_HUB_DIALOGUE_ID);
    state = opened.state;
    expect(state.uiMode).toBe(UIMode.Dialogue);
    expect(state.activeDialogue?.treeId).toBe(HEARTHSTONE_HUB_DIALOGUE_ID);

    // Toggle 'soil_enhancement' policy directly through the Hearthstone dialogue hub
    const openedPolicies = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hearthstone_open_policies'
    });
    state = openedPolicies.state;
    const toggledSoil = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hearthstone_policy_soil_enhancement'
    });
    state = toggledSoil.state;
    expect(resolveAreaSettlement(state, 'safe_hub')?.activePolicies).toContain('soil_enhancement');

    // Source-agnostic trigger: invoking `open_dialogue` from ANY entity (e.g., barkeeper) opens `__notice_board__`
    const barkeeperId = state.entities.find(
      (eid) =>
        (getComponent(state, eid, ComponentType.Template) as { readonly templateId?: string } | undefined)
          ?.templateId === 'barkeeper'
    );
    expect(barkeeperId).toBeDefined();
    state = applyConsequence(
      state,
      { type: GameEventType.DialogueSelected, dialogueId: 'test', optionId: 'test' },
      {
        type: 'open_dialogue',
        dialogueId: NOTICE_BOARD_HUB_DIALOGUE_ID,
        _npcEntityId: barkeeperId,
        _playerEntityId: playerId
      }
    );
    expect(state.uiMode).toBe(UIMode.Dialogue);
    expect(state.activeDialogue?.treeId).toBe(NOTICE_BOARD_HUB_DIALOGUE_ID);
    expect(state.colonyState?.noticeBoards['safe_hub']?.activeQuestIds.length ?? 0).toBeGreaterThanOrEqual(4);

    // Bed quality scaling: farmer bound to fine_bed (quality 1.5) gets higher work-rate & fertility contribution than unbound/default
    const [withFarmer, farmerId] = spawnEntity(state, 'homestead_farmer', 10, 4);
    state = withFarmer;
    expect(resolveActorBedQualityMultiplier(state, farmerId)).toBe(1);
    const baseWorkRate = computeFocusWorkRateMultiplier(state, farmerId, 'farming').multiplier;
    const baseFertility = computeAreaFertilitySummary(state, 'safe_hub').totalCap;

    const fineBedId = state.entities.find(
      (eid) =>
        (getComponent(state, eid, ComponentType.Template) as { readonly templateId?: string } | undefined)
          ?.templateId === 'fine_bed'
    );
    expect(fineBedId).toBeDefined();
    const existingSchedule = getComponent(state, farmerId, ComponentType.Schedule) as ScheduleComponent | undefined;
    state = addComponent(state, farmerId, {
      type: ComponentType.Schedule,
      templateId: existingSchedule?.templateId ?? 'default',
      blocks: existingSchedule?.blocks ?? [],
      boundPlaces: {
        ...(existingSchedule?.boundPlaces ?? {}),
        [PLACE_TAG_HOME]: { areaId: 'safe_hub', x: 17, y: 2, z: 0, entityId: fineBedId }
      }
    });

    expect(resolveActorBedQualityMultiplier(state, farmerId)).toBeGreaterThan(1);
    expect(computeFocusWorkRateMultiplier(state, farmerId, 'farming').multiplier).toBeGreaterThan(baseWorkRate);
    expect(computeAreaFertilitySummary(state, 'safe_hub').totalCap).toBeGreaterThan(baseFertility);
  });

  it('2. Farming Verbs, Reach Enforcement, Seed Consumption, Territory Fertility Cap & Treasury Surplus', () => {
    let { state, playerId } = buildSafeHubState(21022);
    const turnsPerDay = getTurnsPerDay(state);

    // Position player adjacent to plotA (11,4) and plotB (12,4)
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 11, y: 5, z: 0 } as PositionComponent);
    state = grantItemToActorInventory(state, playerId, 'iron_hoe', 1).state;

    // Out-of-reach tile blocks farming verb while reporting out-of-reach contextual verb
    const farTile = { type: 'tile' as const, x: 18, y: 8, z: 0 };
    expect(hasOutOfReachVerbsForTarget(state, playerId, farTile)).toBe(true);
    const farTill = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'till',
      target: farTile
    });
    expect(farTill.success).toBe(false);

    // Adjacent tile projects 'till' in UI verb menu
    const plotA = { x: 11, y: 4, z: 0 };
    const plotB = { x: 12, y: 4, z: 0 };
    expect(getValidVerbsForTarget(state, playerId, { type: 'tile', x: plotA.x, y: plotA.y, z: 0 })).toContain('till');

    // Till plotA, then verify sowing with ZERO seeds fails cleanly (no free crop exploit)
    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'till',
      target: { type: 'tile', x: plotA.x, y: plotA.y, z: plotA.z }
    }).state;
    const freeSowAttempt = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'sow',
      target: { type: 'tile', x: plotA.x, y: plotA.y, z: plotA.z }
    });
    expect(freeSowAttempt.success).toBe(false);

    // Grant seeds via real inventory pipeline and verify sowing consumes & destroys the seed entity (zero orphan leak)
    const grantedWheat = grantItemToActorInventory(state, playerId, 'wheat_seed', 4);
    state = grantedWheat.state;
    const firstSeedId = grantedWheat.grantedItemEntityIds[0]!;
    state = grantItemToActorInventory(state, playerId, 'turnip_seed', 2).state;
    expect(getValidVerbsForTarget(state, playerId, { type: 'tile', x: plotA.x, y: plotA.y, z: 0 })).toContain('sow');

    const sowA = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'sow',
      target: { type: 'tile', x: plotA.x, y: plotA.y, z: plotA.z },
      toolEntityId: firstSeedId
    });
    state = sowA.state;
    expect(sowA.success).toBe(true);
    expect(state.entities.includes(firstSeedId)).toBe(false);
    expect(state.components.has(firstSeedId)).toBe(false);

    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'water',
      target: { type: 'tile', x: plotA.x, y: plotA.y, z: plotA.z }
    }).state;

    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'till',
      target: { type: 'tile', x: plotB.x, y: plotB.y, z: plotB.z }
    }).state;
    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'sow',
      target: { type: 'tile', x: plotB.x, y: plotB.y, z: plotB.z }
    }).state;
    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'water',
      target: { type: 'tile', x: plotB.x, y: plotB.y, z: plotB.z }
    }).state;

    const plotAKey = formatCropPlotKey('safe_hub', plotA.x, plotA.y, 0);
    const plotBKey = formatCropPlotKey('safe_hub', plotB.x, plotB.y, 0);
    expect(state.colonyState?.cropPlots[plotAKey]?.cropId).toBe('wheat');
    expect(state.colonyState?.cropPlots[plotBKey]?.cropId).toBeDefined();

    // Territory fertility tracks active crop drain
    const fertility = computeAreaFertilitySummary(state, 'safe_hub');
    expect(fertility.cropDrain).toBeGreaterThan(0);

    // Advance 5 days and run O(1) analytical crop catch-up -> plots reach maturity
    state = { ...state, globalTurn: (state.globalTurn ?? 0) + turnsPerDay * 5 };
    const catchUp1 = applyCropPlotCatchUp(state, 'safe_hub');
    state = catchUp1.state;
    expect(state.colonyState?.cropPlots[plotAKey]?.isMature).toBe(true);
    expect(getValidVerbsForTarget(state, playerId, { type: 'tile', x: plotA.x, y: plotA.y, z: 0 })).toContain(
      'harvest_crop'
    );

    // Calling catch-up again on the exact same turn is strictly idempotent (zero double growth)
    const catchUpIdem = applyCropPlotCatchUp(state, 'safe_hub');
    expect(catchUpIdem.plotsUpdated).toBe(0);
    expect(catchUpIdem.surplusTreasuryUnits).toBe(0);

    // Harvest mature plot via live `harvest_crop` verb -> spawns produce items cleanly
    const itemsBefore = state.entities.filter((e) => getComponent(state, e, ComponentType.Item) !== undefined).length;
    const harvested = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'harvest_crop',
      target: { type: 'tile', x: plotA.x, y: plotA.y, z: plotA.z }
    });
    state = harvested.state;
    const itemsAfter = state.entities.filter((e) => getComponent(state, e, ComponentType.Item) !== undefined).length;
    expect(itemsAfter).toBeGreaterThan(itemsBefore);

    // Enable `delegated_farming` + `auto_shipping`, move adjacent to berryPlot, sow perennial crop -> surplus goes to treasury
    state = foundOrBindAreaSettlement(state, { areaId: 'safe_hub', ownerEntityId: playerId }).state;
    state = toggleSettlementPolicy(state, 'delegated_farming', 'safe_hub').state;
    state = toggleSettlementPolicy(state, 'auto_shipping', 'safe_hub').state;
    const berrySeedGrant = grantItemToActorInventory(state, playerId, 'hearth_berry_seed', 1);
    state = berrySeedGrant.state;
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 12, y: 5, z: 0 } as PositionComponent);
    const berryPlot = { x: 13, y: 4, z: 0 };
    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'till',
      target: { type: 'tile', x: berryPlot.x, y: berryPlot.y, z: berryPlot.z }
    }).state;
    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'sow',
      target: { type: 'tile', x: berryPlot.x, y: berryPlot.y, z: berryPlot.z },
      toolEntityId: berrySeedGrant.grantedItemEntityIds[0]!
    }).state;
    const treasuryBefore = resolveAreaSettlement(state, 'safe_hub')?.treasuryBaseUnits ?? 0;
    state = { ...state, globalTurn: (state.globalTurn ?? 0) + turnsPerDay * 14 };
    const multiCycle = applyCropPlotCatchUp(state, 'safe_hub');
    state = multiCycle.state;
    expect(multiCycle.surplusTreasuryUnits).toBeGreaterThan(0);
    expect((resolveAreaSettlement(state, 'safe_hub')?.treasuryBaseUnits ?? 0) - treasuryBefore).toBe(
      multiCycle.surplusTreasuryUnits
    );
  });

  it('3. Universal Actor Livestock Symmetry, Pasture Capacity, Husbandry Verbs & Catch-Up Surplus', () => {
    let { state, playerId } = buildSafeHubState(21033);
    const turnsPerDay = getTurnsPerDay(state);

    // Dairy cow already spawned in safe_hub as a standard Actor with opt-in HusbandryComponent
    const cowId = state.entities.find(
      (eid) =>
        (getComponent(state, eid, ComponentType.Template) as { readonly templateId?: string } | undefined)
          ?.templateId === 'dairy_cow'
    )!;
    expect(cowId).toBeDefined();
    expect(getComponent(state, cowId, ComponentType.Actor)).toBeDefined();
    expect(getComponent(state, cowId, ComponentType.Husbandry)).toBeDefined();

    // Create PastureZone and link cow as livestock (NOT a tactical combat companion!)
    state = createPastureZone(state, {
      id: 'pasture_east',
      name: 'East Meadow Pen',
      cells: [
        { x: 15, y: 7, z: 0 },
        { x: 16, y: 7, z: 0 },
        { x: 17, y: 7, z: 0 },
        { x: 17, y: 8, z: 0 }
      ],
      carryingCapacity: 2,
      speciesTags: ['livestock']
    });
    const assignRes = assignLivestockToPasture(state, cowId, playerId, 'pasture_east');
    state = assignRes.state;
    expect(assignRes.assigned).toBe(true);
    expect(isPlayerControlledCompanion(state, playerId, cowId)).toBe(false);

    // Verify out-of-reach feed is blocked, then move adjacent to dairy_cow (17, 8)
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 2, y: 5, z: 0 } as PositionComponent);
    const hayGrant = grantItemToActorInventory(state, playerId, 'hay_bale', 2);
    state = hayGrant.state;
    const outOfReachFeed = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'feed',
      target: { type: 'entity', entityId: cowId }
    });
    expect(outOfReachFeed.success).toBe(false);

    // Move adjacent to cow, verify 'feed' appears in UI verb projection and consumes/destroys 1 hay bale
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 16, y: 8, z: 0 } as PositionComponent);
    expect(getValidVerbsForTarget(state, playerId, { type: 'entity', entityId: cowId })).toContain('feed');
    const firstHayId = hayGrant.grantedItemEntityIds[0]!;
    const fedRes = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'feed',
      target: { type: 'entity', entityId: cowId },
      toolEntityId: firstHayId
    });
    state = fedRes.state;
    expect(fedRes.success).toBe(true);
    expect(state.entities.includes(firstHayId)).toBe(false);
    expect(state.components.has(firstHayId)).toBe(false);

    // Advance 1 day so yield interval elapses, verify 'milk' is projected and succeeds via live `processApplyIntent`
    state = { ...state, globalTurn: (state.globalTurn ?? 0) + turnsPerDay };
    expect(getValidVerbsForTarget(state, playerId, { type: 'entity', entityId: cowId })).toContain('milk');
    const milked = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'milk',
      target: { type: 'entity', entityId: cowId }
    });
    state = milked.state;
    expect(milked.success).toBe(true);
    const hasMilkOnMap = state.entities.some(
      (e) => (getComponent(state, e, ComponentType.Item) as ItemComponent | undefined)?.itemId === 'fresh_milk'
    );
    expect(hasMilkOnMap).toBe(true);

    // Multi-day pasture catch-up with `auto_shipping` liquidates background milk surpluses directly into treasury
    state = foundOrBindAreaSettlement(state, { areaId: 'safe_hub', ownerEntityId: playerId }).state;
    state = toggleSettlementPolicy(state, 'auto_shipping', 'safe_hub').state;
    const treasuryBefore = resolveAreaSettlement(state, 'safe_hub')?.treasuryBaseUnits ?? 0;
    state = { ...state, globalTurn: (state.globalTurn ?? 0) + turnsPerDay * 5 };
    const pastureCatch = applyPastureHusbandryCatchUp(state, 'safe_hub');
    state = pastureCatch.state;
    expect(pastureCatch.animalsUpdated).toBeGreaterThanOrEqual(1);
    expect(pastureCatch.surplusTreasuryUnits).toBeGreaterThan(0);
    expect((resolveAreaSettlement(state, 'safe_hub')?.treasuryBaseUnits ?? 0) - treasuryBefore).toBe(
      pastureCatch.surplusTreasuryUnits
    );
    const cowHusb = getComponent(state, cowId, ComponentType.Husbandry) as HusbandryComponent | undefined;
    expect(cowHusb?.lastUpdatedTurn).toBe(state.globalTurn);
  });

  it('4. Delegated Shopkeeper/Innkeeper Revenue, Shipping Chest, Ruleset Skill Scaling (Classic & D&D 3.5e) & Tax Delinquency', () => {
    let { state, playerId } = buildSafeHubState(21044);
    const turnsPerDay = getTurnsPerDay(state);

    // Frontier exemption check: remove lawProfiles to simulate unruled frontier -> 0 property taxes charged
    const savedLawProfiles = state.campaign.lawProfiles;
    state = { ...state, campaign: { ...state.campaign, lawProfiles: {} } };
    state = foundOrBindAreaSettlement(state, { areaId: 'safe_hub', ownerEntityId: playerId }).state;
    state = toggleSettlementPolicy(state, 'open_for_business', 'safe_hub').state;
    state = toggleSettlementPolicy(state, 'auto_shipping', 'safe_hub').state;

    const [withMerchant, merchantId] = spawnEntity(state, 'merchant', 14, 4);
    state = withMerchant;
    state = assignSettlementRole(state, 'shopkeeper', merchantId, true, 'safe_hub');
    state = assignSettlementRole(state, 'innkeeper', merchantId, true, 'safe_hub');

    state = createStockpileZone(state, {
      id: 'shipping_chest_1',
      name: 'Homestead Shipping Chest',
      cells: [{ x: 14, y: 5, z: 0 }],
      role: 'shipping'
    });
    state = spawnItem(state, 'wheat_grain', 14, 5)[0];

    state = { ...state, globalTurn: (state.globalTurn ?? 0) + turnsPerDay * PROPERTY_TAX_CYCLE_DAYS };
    const frontierEco = applySettlementEconomyCatchUp(state, 'safe_hub');
    state = frontierEco.state;
    expect(frontierEco.shippingRevenueUnits).toBeGreaterThan(0);
    expect(frontierEco.shopRevenueUnits).toBeGreaterThan(0);
    expect(frontierEco.lodgingRevenueUnits).toBeGreaterThan(0);
    expect(frontierEco.taxPaidUnits).toBe(0);
    expect(frontierEco.taxDelinquent).toBe(false);

    // Claim treasury into player pouch via real settlement SPOC
    const balanceBefore = getEntityCurrencyBalance(state, playerId);
    const claim = claimSettlementTreasury(state, playerId, 'safe_hub');
    state = claim.state;
    expect(claim.claimedUnits).toBeGreaterThan(0);
    expect(getEntityCurrencyBalance(state, playerId)).toBe(balanceBefore + claim.claimedUnits);

    // Ruled jurisdiction tax delinquency using real `safe_hub_town_law` -> standing drop + M208 tax evasion bounty!
    state = { ...state, campaign: { ...state.campaign, lawProfiles: savedLawProfiles } };
    state = foundOrBindAreaSettlement(state, {
      areaId: 'safe_hub',
      ownerEntityId: playerId,
      taxJurisdictionId: 'safe_hub_town_law'
    }).state;
    state = setSettlementRank(state, 2, 'safe_hub');
    // Disable commerce so treasury stays 0 across 2 billing cycles -> unpaid tax delinquency triggers
    state = toggleSettlementPolicy(state, 'open_for_business', 'safe_hub').state;
    state = {
      ...state,
      globalTurn: (state.globalTurn ?? 0) + turnsPerDay * PROPERTY_TAX_CYCLE_DAYS * TAX_DELINQUENCY_CYCLE_THRESHOLD
    };
    const delinquentRes = applySettlementEconomyCatchUp(state, 'safe_hub');
    state = delinquentRes.state;
    expect(delinquentRes.taxDelinquent).toBe(true);
    expect(resolveAreaSettlement(state, 'safe_hub')?.unpaidTaxBaseUnits ?? 0).toBeGreaterThan(0);
    const playerMem = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent | undefined;
    expect(playerMem?.factionStandings['town'] ?? 0).toBeLessThan(0);
    expect(getActiveBountiesForActor(state, playerId).length).toBeGreaterThanOrEqual(1);

    // Authentic D&D 3.5e ruleset check: high-CHA Bard built via `applyCharacterCreationToPlayer` outperforms low-CHA Fighter
    const dndCampaign = loadCampaignFromDisk('dnd35e-crypt');
    const dndState = buildGameState(dndCampaign, 21045);
    const dndPlayerId = getPlayerEntityId(dndState)!;
    const highChaState = applyCharacterCreationToPlayer(dndState, dndPlayerId, {
      characterName: 'Lyra Silvervoice',
      raceId: 'human',
      classId: 'bard',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 10, dex: 12, con: 10, int: 12, wis: 10, cha: 18 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { diplomacy: 4, appraise: 4, perform: 4 },
      selectedFeats: [],
      knownSpells: [],
      equipmentPackageId: 'bard_standard',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    const highChaMult = computeDelegatedCommerceMultiplier(highChaState, dndPlayerId);

    const lowChaBase = buildGameState(dndCampaign, 21046);
    const lowChaPlayerId = getPlayerEntityId(lowChaBase)!;
    const lowChaState = applyCharacterCreationToPlayer(lowChaBase, lowChaPlayerId, {
      characterName: 'Grim Ironjaw',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: [],
      equipmentPackageId: 'fighter_standard',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    const lowChaMult = computeDelegatedCommerceMultiplier(lowChaState, lowChaPlayerId);
    expect(highChaMult).toBeGreaterThan(lowChaMult);
  });

  it('5. Civic Notice-Board Repeatable Jobs, Save Schema v5 Round-Trip & Strict v4 Rejection', () => {
    let { state, playerId } = buildSafeHubState(21055);
    const turnsPerDay = getTurnsPerDay(state);

    // Populate notice board jobs deterministically
    const boardRes = resolveNoticeBoardJobsForArea(state, 'safe_hub');
    state = boardRes.state;
    expect(boardRes.questIds.length).toBeGreaterThanOrEqual(5);

    // Verify synthetic __notice_board__ tree resolves cleanly
    const boardTree = resolveDialogueTree(state, NOTICE_BOARD_HUB_DIALOGUE_ID, playerId);
    expect(boardTree).toBeDefined();
    expect(boardTree?.nodes[boardTree.startNodeId]?.options.length ?? 0).toBeGreaterThanOrEqual(5);

    // Accept & execute a tavern_shift repeatable job -> grants currency + XP
    const shiftQuestId = boardRes.questIds.find((qid) => state.dynamicQuests[qid]?.boardCategory === 'tavern_shift')!;
    expect(shiftQuestId).toBeDefined();
    state = grantQuest(state, playerId, shiftQuestId);
    const coinsBefore = getEntityCurrencyBalance(state, playerId);
    const shiftExec = executeCivicShiftOrPerformance(state, playerId, shiftQuestId);
    state = shiftExec.state;
    expect(shiftExec.success).toBe(true);
    expect(getEntityCurrencyBalance(state, playerId)).toBeGreaterThan(coinsBefore);
    const qLog = getComponent(state, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined;
    expect(qLog?.quests[shiftQuestId]?.status).toBe('completed');

    // Accept & execute a delivery job with wheat_grain in inventory -> consumes items and completes
    const deliveryQuestId = boardRes.questIds.find((qid) => state.dynamicQuests[qid]?.boardCategory === 'delivery')!;
    expect(deliveryQuestId).toBeDefined();
    const deliveryObj = state.dynamicQuests[deliveryQuestId]!.objectives[0]!;
    state = grantQuest(state, playerId, deliveryQuestId);
    state = grantItemToActorInventory(state, playerId, deliveryObj.targetId, deliveryObj.requiredAmount).state;
    const invBeforeCount =
      (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent | undefined)?.items.length ?? 0;
    const deliverExec = executeCivicShiftOrPerformance(state, playerId, deliveryQuestId);
    state = deliverExec.state;
    expect(deliverExec.success).toBe(true);
    const invAfterCount =
      (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent | undefined)?.items.length ?? 0;
    expect(invAfterCount).toBeLessThan(invBeforeCount);

    // Advance 4 days -> notice board rotates to new cycle and prunes expired unaccepted dynamic quests
    state = { ...state, globalTurn: (state.globalTurn ?? 0) + turnsPerDay * 4 };
    const rotated = resolveNoticeBoardJobsForArea(state, 'safe_hub');
    state = rotated.state;
    expect(rotated.questIds[0]).not.toBe(boardRes.questIds[0]);

    // Unified area catch-up facade runs cleanly without errors
    state = applyColonyAreaCatchUp(state, 'safe_hub');

    // Save Schema v5 round-trip + strict v4 rejection
    state = foundOrBindAreaSettlement(state, { areaId: 'safe_hub', name: 'Hearthstead', ownerEntityId: playerId }).state;
    const v5Save = serializeGameState(state);
    expect(v5Save.saveSchemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(CURRENT_SAVE_SCHEMA_VERSION).toBe(5);

    expect(() =>
      deserializeGameState({ ...structuredClone(v5Save), saveSchemaVersion: 4 }, state.campaign, 'default')
    ).toThrow(IncompatibleSaveVersionError);

    const reloaded = deserializeGameState(v5Save, state.campaign, 'default');
    expect(resolveAreaSettlement(reloaded, 'safe_hub')?.name).toBe('Hearthstead');
    expect(reloaded.colonyState?.noticeBoards['safe_hub']?.activeQuestIds.length ?? 0).toBeGreaterThan(0);
  });

  it('6. Audit Regressions: Whole-Hour Live Economy Quanta, Non-Overselling Shop Stock, Death Pruning & Board Escort/Farmhand', () => {
    let { state, playerId } = buildSafeHubState(21066);
    const turnsPerDay = getTurnsPerDay(state);

    // 1. Live 10-turn economy catch-up accumulates across whole-hour quanta without rounding to 0 or overselling shop_stock
    state = foundOrBindAreaSettlement(state, { areaId: 'safe_hub', ownerEntityId: playerId }).state;
    state = toggleSettlementPolicy(state, 'open_for_business', 'safe_hub').state;
    const merchantId = state.entities.find(
      (eid) =>
        (getComponent(state, eid, ComponentType.Template) as { readonly templateId?: string } | undefined)
          ?.templateId === 'merchant'
    )!;
    state = assignSettlementRole(state, 'shopkeeper', merchantId, true, 'safe_hub');
    state = assignSettlementRole(state, 'innkeeper', merchantId, true, 'safe_hub');
    state = createStockpileZone(state, {
      id: 'shop_shelf_1',
      name: 'Market Stall',
      cells: [{ x: 13, y: 3, z: 0 }],
      role: 'shop_stock'
    });
    state = spawnItem(state, 'wheat_grain', 13, 3)[0];
    state = spawnItem(state, 'wheat_grain', 13, 3)[0];
    state = spawnItem(state, 'wheat_grain', 13, 3)[0];

    let totalShopRevenue = 0;
    let totalLodgingRevenue = 0;
    const stepTurns = 10;
    const totalTicks = Math.ceil((turnsPerDay / 12) / stepTurns); // 2 in-game hours in 10-turn increments
    for (let i = 0; i < totalTicks; i++) {
      state = { ...state, globalTurn: (state.globalTurn ?? 0) + stepTurns };
      const eco = applySettlementEconomyCatchUp(state, 'safe_hub');
      state = eco.state;
      totalShopRevenue += eco.shopRevenueUnits;
      totalLodgingRevenue += eco.lodgingRevenueUnits;
    }
    expect(totalShopRevenue).toBeGreaterThan(0);
    expect(totalLodgingRevenue).toBeGreaterThan(0);
    // Only 2 in-game hours elapsed with 1 shopkeeper (2/day cap -> floor(0.166) = 0 stock sales), so all 3 shelf items survive!
    const remainingShelfGrain = state.entities.filter((e) => {
      const pos = getComponent(state, e, ComponentType.Position) as PositionComponent | undefined;
      const ic = getComponent(state, e, ComponentType.Item) as ItemComponent | undefined;
      return pos?.x === 13 && pos?.y === 3 && ic?.itemId === 'wheat_grain';
    }).length;
    expect(remainingShelfGrain).toBe(3);

    // 2. Feeding with zero feed in inventory or troughs fails cleanly
    const cowId = state.entities.find(
      (eid) =>
        (getComponent(state, eid, ComponentType.Template) as { readonly templateId?: string } | undefined)
          ?.templateId === 'dairy_cow'
    )!;
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 16, y: 8, z: 0 } as PositionComponent);
    const noFeedAttempt = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'feed',
      target: { type: 'entity', entityId: cowId }
    });
    expect(noFeedAttempt.success).toBe(false);

    // 3. Killing assigned shopkeeper/innkeeper and pastured cow prunes colony rosters automatically
    state = createPastureZone(state, {
      id: 'pasture_death_check',
      name: 'South Pen',
      cells: [{ x: 17, y: 8, z: 0 }],
      carryingCapacity: 2
    });
    state = assignLivestockToPasture(state, cowId, playerId, 'pasture_death_check').state;
    state = addComponent(state, merchantId, { type: ComponentType.Death, causeOfDeath: 'test' });
    state = addComponent(state, cowId, { type: ComponentType.Death, causeOfDeath: 'test' });
    state = processDeathSystem(state);

    const postDeathSettlement = resolveAreaSettlement(state, 'safe_hub');
    expect(postDeathSettlement?.assignedShopkeeperIds).not.toContain(merchantId);
    expect(postDeathSettlement?.assignedInnkeeperIds).not.toContain(merchantId);
    expect(state.colonyState?.pastures['pasture_death_check']?.assignedEntityIds).not.toContain(cowId);

    // 4. Notice-board civic_farmhand progresses via real field tilling, civic_escort completes via startDialogue,
    //    and civic_tavern_shift routes time advancement through advanceWorldTimeBulk (decaying status effects!)
    const board = resolveNoticeBoardJobsForArea(state, 'safe_hub');
    state = board.state;

    const farmhandQuestId = board.questIds.find((qid) => state.dynamicQuests[qid]?.boardCategory === 'farmhand')!;
    expect(farmhandQuestId).toBeDefined();
    state = grantQuest(state, playerId, farmhandQuestId);
    state = grantItemToActorInventory(state, playerId, 'iron_hoe', 1).state;
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 11, y: 5, z: 0 } as PositionComponent);
    const tillForQuest = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'till',
      target: { type: 'tile', x: 11, y: 4, z: 0 }
    });
    state = tillForQuest.state;
    expect(tillForQuest.success).toBe(true);
    const qLogAfterTill = getComponent(state, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined;
    expect(qLogAfterTill?.quests[farmhandQuestId]?.status).toBe('completed');

    const escortQuestId = board.questIds.find((qid) => state.dynamicQuests[qid]?.boardCategory === 'escort')!;
    expect(escortQuestId).toBeDefined();
    const escortTargetTpl = state.dynamicQuests[escortQuestId]!.objectives[0]!.targetId;
    let escortTargetEntityId = state.entities.find(
      (eid) =>
        (getComponent(state, eid, ComponentType.Template) as { readonly templateId?: string } | undefined)
          ?.templateId === escortTargetTpl
    );
    if (escortTargetEntityId === undefined) {
      const spawned = spawnEntity(state, escortTargetTpl, 12, 5);
      state = spawned[0];
      escortTargetEntityId = spawned[1];
    }
    state = grantQuest(state, playerId, escortQuestId);
    state = startDialogue(state, escortTargetEntityId).state;
    const qLogAfterEscort = getComponent(state, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined;
    expect(qLogAfterEscort?.quests[escortQuestId]?.status).toBe('completed');

    // Verify work shift runs advanceWorldTimeBulk by attaching a 5-turn status effect that must expire during a 15-turn shift
    const shiftQuestId = board.questIds.find((qid) => state.dynamicQuests[qid]?.boardCategory === 'tavern_shift')!;
    state = grantQuest(state, playerId, shiftQuestId);
    state = addComponent(state, playerId, {
      type: ComponentType.StatusEffects,
      activeEffects: [{ effectId: 'shift_test_buff', displayName: 'Focused', duration: 5 }]
    } satisfies StatusEffectsComponent);
    const shiftRes = executeCivicShiftOrPerformance(state, playerId, shiftQuestId);
    state = shiftRes.state;
    expect(shiftRes.success).toBe(true);
    const statusesAfterShift = getComponent(state, playerId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(statusesAfterShift?.activeEffects.some((e) => e.effectId === 'shift_test_buff') ?? false).toBe(false);
  });
});
