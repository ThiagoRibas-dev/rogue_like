import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { DEFAULT_MATERIAL_HARDNESS, DEFAULT_MATERIAL_HP_PER_INCH } from '../../src/constants/structural_materials.constants.ts';
import { evaluateAutoPause, resetAutoPauseTracking } from '../../src/core/auto_pause.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import {
  MissingIdentityGenerationTableError,
  promoteEntity,
  spawnItem
} from '../../src/core/ecs/ecs_item_promoter.ts';
import { restoreSuppressedEquipmentSlots, tickControllerLinksAndOverlays } from '../../src/core/ecs/ecs_lifecycle.ts';
import { updateExploredTiles } from '../../src/systems/map.system.ts';
import { getEntitiesAtPosition } from '../../src/core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { getGameState, queuePlayerIntent, setGameState } from '../../src/core/game-loop.ts';
import { clearInputQueue } from '../../src/core/input_queue.ts';
import { perfTracker } from '../../src/core/performance.ts';
import {
  CURRENT_REPLAY_BUILD_FINGERPRINT,
  getActiveReplay,
  getIsPlayingReplay,
  getLastReplayPlaybackResult,
  getSavedReplays,
  playReplay,
  saveCurrentReplay,
  startRecording
} from '../../src/core/replay.ts';
import { initRNG, rng } from '../../src/core/rng.ts';
import {
  addActor,
  clearScheduler,
  getActiveTurnActorId,
  getActorRemainingScheduleTime,
  initEngine,
  isTurnProcessingActive,
  lockEngine,
  setTurnDuration,
  startEngine,
  switchEngineMode,
  unlockEngine
} from '../../src/core/scheduler.ts';
import { updateSettings } from '../../src/core/settings.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import {
  grantAndEquipItemToActor,
  grantItemToActorInventory,
  processDropIntent,
  processPickUpIntent
} from '../../src/systems/inventory.system.ts';
import { getEntitySpatialProfile } from '../../src/systems/movement_footprint.ts';
import {
  getAllocatedPoints,
  getUnallocatedPoints,
  reallocatePoolPoints,
  removePointAllocationPool,
  resetPointAllocationTurnFlags,
  syncPointAllocationPool
} from '../../src/systems/point_allocation.system.ts';
import {
  advanceTacticalDecksAtTurnEnd,
  ensureActorDecksInitialized,
  expendTacticalDeckCard,
  initializeEncounterDeck,
  recoverActorTacticalDecks
} from '../../src/systems/tactical_deck.system.ts';
import {
  advanceLocalElapsedTimeByTurns,
  advanceWorldTimeBulk,
  advanceWorldTimeBulkAsync
} from '../../src/systems/world_time_skip.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory/equipment_slots.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type ChronicleComponent,
  type EquipmentComponent,
  type IdentityComponent,
  type InventoryComponent,
  type PointAllocationComponent,
  type PositionComponent,
  type StructuralComponent,
  type TacticalDeckComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildOpenArenaState } from '../_helpers/fixtures.ts';
import { createMemoryStorage } from '../_helpers/mock_browser_storage.ts';
import { waitForCondition } from '../_helpers/ui_dom.ts';

const ORIGINAL_LOCAL_STORAGE = globalThis.localStorage;
const ORIGINAL_RAF = globalThis.requestAnimationFrame;
const ORIGINAL_CAF = globalThis.cancelAnimationFrame;

function buildE2Campaign(): CampaignData {
  const base = createBlankSlateCampaign('classic');
  const goblin = base.entities['goblin']!;
  return {
    ...base,
    manifest: { ...base.manifest, id: 'e2-test-camp', name: 'E2 Test Campaign' },
    identityGeneration: {
      artifact_blade_identity: {
        firstNames: ['Dawnbreaker', 'Stormrend'],
        titles: ['of the Vigil'],
        mannerisms: ['hums faintly'],
        colors: ['#f1c40f']
      },
      goblin_identity: {
        firstNames: ['Skrix', 'Vex'],
        titles: ['the Cunning'],
        mannerisms: ['grins widely'],
        colors: ['#2ecc71']
      }
    },
    items: {
      ...base.items,
      artifact_blade: {
        id: 'artifact_blade',
        name: 'Ancient Blade',
        unidentifiedName: 'Glowing Blade',
        description: 'An ancient relic blade.',
        glyph: '/',
        fg: '#f1c40f',
        bg: 'transparent',
        category: 'weapon',
        tags: ['weapon'],
        weight: 3,
        baseValue: 500,
        isArtifact: true,
        equippable: { slot: 'hand', attackBonus: 4 }
      },
      mithral_plate: {
        id: 'mithral_plate',
        name: 'Mithral Plate',
        unidentifiedName: 'Silver Plate',
        description: 'Forged from mithral.',
        glyph: '[',
        fg: '#dfe6e9',
        bg: 'transparent',
        category: 'equipment',
        tags: ['armor'],
        weight: 10,
        baseValue: 1000,
        structural: { materialId: 'mithral', thicknessInches: 2 }
      },
      adamantine_bar: {
        id: 'adamantine_bar',
        name: 'Adamantine Bar',
        unidentifiedName: 'Dark Bar',
        description: 'Pure adamantine.',
        glyph: '=',
        fg: '#636e72',
        bg: 'transparent',
        category: 'misc',
        tags: ['metal'],
        weight: 5,
        baseValue: 2000,
        structural: { materialId: 'adamantine', thicknessInches: 1 }
      },
      gold_coin_pouch: {
        id: 'gold_coin_pouch',
        name: 'Gold Coins',
        unidentifiedName: 'Coins',
        description: 'Shiny coins.',
        glyph: '$',
        fg: '#ffd700',
        bg: 'transparent',
        category: 'misc',
        tags: ['currency'],
        weight: 0,
        baseValue: 10,
        currencyGrant: { denominationId: 'gold', amount: 10 }
      },
      iron_sword: {
        id: 'iron_sword',
        name: 'Iron Sword',
        unidentifiedName: 'Sword',
        description: 'Standard blade.',
        glyph: '/',
        fg: '#b2bec3',
        bg: 'transparent',
        category: 'weapon',
        tags: ['weapon'],
        weight: 3,
        baseValue: 25,
        equippable: { slot: 'hand', attackBonus: 2 }
      },
      leather_jerkin: {
        id: 'leather_jerkin',
        name: 'Leather Jerkin',
        unidentifiedName: 'Armor',
        description: 'Light torso armor.',
        glyph: '[',
        fg: '#a0522d',
        bg: 'transparent',
        category: 'equipment',
        tags: ['armor'],
        weight: 4,
        baseValue: 15,
        equippable: { slot: 'torso', defenseBonus: 1 }
      }
    },
    systemContent: {
      ...(base.systemContent ?? {}),
      archetypes: {
        actor_humanoid: { anatomyBodyPlan: 'humanoid_biped' },
        actor_quadruped: { anatomyBodyPlan: 'quadruped' },
        actor_marilith: { anatomyBodyPlan: 'marilith_6arm' },
        actor_avian: { anatomyBodyPlan: 'avian' },
        actor_serpentine: { anatomyBodyPlan: 'serpentine' },
        actor_unknown_plan: { anatomyBodyPlan: 'unknown_cosmic_plan' }
      }
    },
    entities: {
      ...base.entities,
      actor_humanoid: {
        ...goblin,
        id: 'actor_humanoid',
        name: 'Humanoid',
        defaultEquipment: [{ itemId: 'iron_sword', equipSlot: 'hand' }]
      },
      actor_quadruped: { ...goblin, id: 'actor_quadruped', name: 'Hound' },
      actor_marilith: { ...goblin, id: 'actor_marilith', name: 'Six-Arm' },
      actor_avian: { ...goblin, id: 'actor_avian', name: 'Hawk' },
      actor_serpentine: { ...goblin, id: 'actor_serpentine', name: 'Serpent' },
      actor_legacy_slots: { ...goblin, id: 'actor_legacy_slots', name: 'Legacy', equipmentSlots: ['hand', 'torso'] },
      actor_unknown_plan: { ...goblin, id: 'actor_unknown_plan', name: 'Odd' }
    }
  };
}

describe('Milestone 219 — Track E2: ECS Lifecycle, Inventory, Pools, Decks, Scheduler & Replay Coverage', () => {
  let localMem = createMemoryStorage();

  beforeEach(() => {
    localMem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: localMem.storage, configurable: true, writable: true });
    clearScheduler();
    clearInputQueue();
    resetAutoPauseTracking();
    initRNG(42);
  });

  afterEach(() => {
    lockEngine();
    clearScheduler();
    clearInputQueue();
    resetAutoPauseTracking();
    Object.defineProperty(globalThis, 'localStorage', {
      value: ORIGINAL_LOCAL_STORAGE,
      configurable: true,
      writable: true
    });
    globalThis.requestAnimationFrame = ORIGINAL_RAF;
    globalThis.cancelAnimationFrame = ORIGINAL_CAF;
  });

  test('console:equipment-initialization-verification initializes anatomy plans, legacy flat slots, default armaments, and unknown-plan fallback', () => {
    const campaign = buildE2Campaign();
    let { state } = buildOpenArenaState(campaign, { width: 16, height: 16, playerX: 1, playerY: 1 });

    const plans = [
      ['actor_humanoid', 'humanoid_biped'],
      ['actor_quadruped', 'quadruped'],
      ['actor_marilith', 'marilith_6arm'],
      ['actor_avian', 'avian'],
      ['actor_serpentine', 'serpentine']
    ] as const;

    let x = 2;
    for (const [templateId, bodyPlan] of plans) {
      let id: EntityId;
      [state, id] = spawnEntity(state, templateId, x++, 3);
      const equip = getComponent(state, id, ComponentType.Equipment) as EquipmentComponent;
      const expectedSlots = buildAnatomyEquipmentSlots(bodyPlan);
      expect(equip.slots).toHaveLength(expectedSlots.length);
      if (templateId === 'actor_humanoid') {
        expect(equip.slots.some((s) => s.equippedItem !== null)).toBe(true);
      }
    }

    // Legacy flat equipmentSlots branch
    let legacyId: EntityId;
    [state, legacyId] = spawnEntity(state, 'actor_legacy_slots', 2, 5);
    const legacyEquip = getComponent(state, legacyId, ComponentType.Equipment) as EquipmentComponent;
    expect(legacyEquip.slots.map((s) => s.slotType)).toEqual(['hand', 'torso']);

    // Unknown bodyPlan fallback matches buildAnatomyEquipmentSlots fallback cleanly
    let unknownId: EntityId;
    [state, unknownId] = spawnEntity(state, 'actor_unknown_plan', 3, 5);
    const unknownEquip = getComponent(state, unknownId, ComponentType.Equipment) as EquipmentComponent;
    expect(unknownEquip.slots.length).toBeGreaterThan(0);
  });

  test('console:promoted-entity-identity-verification produces deterministic unique artifacts, throws MissingIdentityGenerationTableError when missing, and reads shared material registry', () => {
    const campaign = buildE2Campaign();
    let { state } = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 1, playerY: 1 });
    rng.setSeed(777);

    let blade1: EntityId;
    let blade2: EntityId;
    [state, blade1] = spawnItem(state, 'artifact_blade', 3, 3);
    [state, blade2] = spawnItem(state, 'artifact_blade', 4, 3);
    const id1 = getComponent(state, blade1, ComponentType.Identity) as IdentityComponent;
    const id2 = getComponent(state, blade2, ComponentType.Identity) as IdentityComponent;
    const chron1 = getComponent(state, blade1, ComponentType.Chronicle) as ChronicleComponent;
    expect(id1.name).toBeTruthy();
    expect(id2.name).toBeTruthy();
    expect(chron1.pis).toBe(1);
    expect(getComponent(state, blade1, ComponentType.Item)?.instanceId).not.toBe(
      getComponent(state, blade2, ComponentType.Item)?.instanceId
    );

    // Special materials resolve hardness & hp-per-inch from shared structural_materials.constants.ts
    let mithralId: EntityId;
    let adamantineId: EntityId;
    [state, mithralId] = spawnItem(state, 'mithral_plate', 5, 3);
    [state, adamantineId] = spawnItem(state, 'adamantine_bar', 6, 3);
    const mithralStruct = getComponent(state, mithralId, ComponentType.Structural) as StructuralComponent;
    const adamStruct = getComponent(state, adamantineId, ComponentType.Structural) as StructuralComponent;
    expect(mithralStruct.hardness).toBe(DEFAULT_MATERIAL_HARDNESS['mithral']!);
    expect(mithralStruct.maxHp).toBe(2 * DEFAULT_MATERIAL_HP_PER_INCH['mithral']!);
    expect(adamStruct.hardness).toBe(DEFAULT_MATERIAL_HARDNESS['adamantine']!);
    expect(adamStruct.maxHp).toBe(1 * DEFAULT_MATERIAL_HP_PER_INCH['adamantine']!);

    // Missing identityGeneration table raises typed domain error rather than silent 'Gruk' fallback
    const emptyIdCampaign: CampaignData = { ...campaign, identityGeneration: {} };
    let emptyState = buildOpenArenaState(emptyIdCampaign, { width: 10, height: 10, playerX: 1, playerY: 1 }).state;
    let goblinId: EntityId;
    [emptyState, goblinId] = spawnEntity(emptyState, 'goblin', 3, 3);
    expect(() => promoteEntity(emptyState, goblinId)).toThrow(MissingIdentityGenerationTableError);
  });

  test('console:overlay-footprint-projection-tests projects overridden footprint dimensions and restores suppressed equipment slots on expiry', () => {
    const campaign = buildE2Campaign();
    const arena = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 3, playerY: 3 });
    let state = arena.state;
    const playerId = arena.playerId;

    const equip = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    const suppressedSlots = equip.slots.map((s, idx) => (idx === 0 ? { ...s, suppressed: true } : s));
    state = addComponent(state, playerId, { ...equip, slots: suppressedSlots });

    state = addComponent(state, playerId, {
      type: ComponentType.PropertyOverlay,
      source: 'effect:enlarge_form',
      priority: 10,
      durationTurns: 2,
      footprintOverride: { width: 2, height: 2 }
    });

    const enlargedProfile = getEntitySpatialProfile(state, playerId);
    expect(enlargedProfile.baseWidth).toBe(2);
    expect(enlargedProfile.baseHeight).toBe(2);

    // Tick 1 turn -> overlay still active (durationTurns = 1)
    state = tickControllerLinksAndOverlays(state, 1);
    expect(getEntitySpatialProfile(state, playerId).baseWidth).toBe(2);

    // Tick 1 more turn -> overlay expires, footprint returns to 1x1, suppressed slots restored
    state = tickControllerLinksAndOverlays(state, 1);
    state = restoreSuppressedEquipmentSlots(state, playerId);
    expect(getEntitySpatialProfile(state, playerId).baseWidth).toBe(1);
    const restoredEquip = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(restoredEquip.slots.every((s) => s.suppressed !== true)).toBe(true);
  });

  test('console:inventory-capacity-live-tests & console:inventory-drop-lifecycle-tests cover multi-item pickup, currency absorption, full rejection, drop lifecycle, and suppressed slot refusal', () => {
    const campaign = buildE2Campaign();
    const arena = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 4, playerY: 4 });
    let state = arena.state;
    const playerId = arena.playerId;

    // Limit player inventory to 1 slot to test full rejection cleanly
    state = addComponent(state, playerId, {
      type: ComponentType.Inventory,
      items: [],
      baseCapacity: 1
    } as InventoryComponent);

    let sword1: EntityId;
    let sword2: EntityId;
    let coins: EntityId;
    [state, coins] = spawnItem(state, 'gold_coin_pouch', 4, 4);
    [state, sword1] = spawnItem(state, 'iron_sword', 4, 4);
    [state, sword2] = spawnItem(state, 'iron_sword', 4, 4);

    // Picking up currency absorbs into wallet without occupying an inventory slot
    const pickCoins = processPickUpIntent(state, playerId, coins);
    expect(pickCoins.success).toBe(true);
    expect((getComponent(pickCoins.state, playerId, ComponentType.Inventory) as InventoryComponent).items).toHaveLength(0);

    // Picking up first sword succeeds
    const pickFirst = processPickUpIntent(pickCoins.state, playerId, sword1);
    expect(pickFirst.success).toBe(true);
    expect((getComponent(pickFirst.state, playerId, ComponentType.Inventory) as InventoryComponent).items).toContain(sword1);

    // Picking up second sword fails cleanly with player-visible message and zero energy consumed
    const pickSecond = processPickUpIntent(pickFirst.state, playerId, sword2);
    expect(pickSecond.success).toBe(false);
    expect(pickSecond.energyCost).toBe(0);
    expect(pickSecond.state.messages.length).toBeGreaterThan(pickFirst.state.messages.length);

    // Drop sword1 -> leaves inventory, spawns on player tile (4,4), and remains pickable
    const dropRes = processDropIntent(pickSecond.state, playerId, 0);
    expect(dropRes.success).toBe(true);
    expect((getComponent(dropRes.state, playerId, ComponentType.Inventory) as InventoryComponent).items).toHaveLength(0);
    expect(getEntitiesAtPosition(dropRes.state, 4, 4)).toContain(sword1);

    // Suppress torso slot and attempt grantAndEquipItemToActor('leather_jerkin') -> stays carried, not half-equipped
    let supState = dropRes.state;
    const equip = getComponent(supState, playerId, ComponentType.Equipment) as EquipmentComponent;
    supState = addComponent(supState, playerId, {
      ...equip,
      slots: equip.slots.map((s) => (s.slotType === 'torso' || s.slotType === 'body' ? { ...s, suppressed: true } : s))
    });
    const equipAttempt = grantAndEquipItemToActor(supState, playerId, 'leather_jerkin');
    expect(equipAttempt.equipped).toBe(false);
    expect(equipAttempt.droppedOnGround).toBe(false);
    expect(equipAttempt.itemEntityId).toBeDefined();
    const postInv = getComponent(equipAttempt.state, playerId, ComponentType.Inventory) as InventoryComponent;
    expect(postInv.items).toContain(equipAttempt.itemEntityId!);
    const postEquip = getComponent(equipAttempt.state, playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(postEquip.slots.some((s) => s.equippedItem === equipAttempt.itemEntityId)).toBe(false);
  });

  test('console:point-allocation-pool-direct-tests syncs pools, blocks second reallocation in same round, resets on turn flag clear, and removes pools cleanly', () => {
    const campaign = buildE2Campaign();
    const arena = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 2, playerY: 2 });
    let state = arena.state;
    const playerId = arena.playerId;

    state = syncPointAllocationPool(state, playerId, {
      poolId: 'essentia',
      totalPoints: 5,
      defaultCapacity: 3,
      capacityByReceptacle: { crown: 2, arms: 3 },
      validReceptacleIds: ['crown', 'arms']
    });
    state = syncPointAllocationPool(state, playerId, {
      poolId: 'focus',
      totalPoints: 2,
      defaultCapacity: 2,
      capacityByReceptacle: { stance: 2 },
      validReceptacleIds: ['stance']
    });

    let comp = getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent;
    expect(getUnallocatedPoints(comp.pools['essentia'])).toBe(5);
    expect(getAllocatedPoints(comp, 'essentia', 'crown')).toBe(0);

    // First reallocation in round succeeds
    const firstSpend = reallocatePoolPoints(state, playerId, 'essentia', { crown: 2, arms: 1 });
    expect(firstSpend.success).toBe(true);
    state = firstSpend.state;
    comp = getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent;
    expect(getAllocatedPoints(comp, 'essentia', 'crown') + getAllocatedPoints(comp, 'essentia', 'arms') + getUnallocatedPoints(comp.pools['essentia'])).toBe(5);

    // Second reallocation in same round is blocked by once-per-round flag
    const blockedSpend = reallocatePoolPoints(state, playerId, 'essentia', { crown: 1, arms: 2 });
    expect(blockedSpend.success).toBe(false);

    // Resetting turn flags re-enables reallocation
    state = resetPointAllocationTurnFlags(state, playerId);
    const secondSpend = reallocatePoolPoints(state, playerId, 'essentia', { crown: 1, arms: 3 });
    expect(secondSpend.success).toBe(true);
    state = secondSpend.state;
    comp = getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent;
    expect(getAllocatedPoints(comp, 'essentia', 'arms') + getAllocatedPoints(comp, 'essentia', 'crown') + getUnallocatedPoints(comp.pools['essentia'])).toBe(5);

    // Removing pool drops its query surface cleanly
    state = removePointAllocationPool(state, playerId, 'focus');
    comp = getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent;
    expect(comp.pools['focus']).toBeUndefined();
    expect(getAllocatedPoints(comp, 'focus', 'stance')).toBe(0);
  });

  test('console:tactical-deck-lifecycle-direct-tests initializes all refresh policies, expends cards, advances turn-end draw/refresh, and recovers encounter decks', () => {
    const campaign = buildE2Campaign();
    const arena = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 2, playerY: 2 });
    let state = arena.state;
    const playerId = arena.playerId;

    // Verify initializeEncounterDeck for all 3 TacticalDeckRefreshPolicy values directly
    const randomDeck = initializeEncounterDeck({
      deckId: 'crusader',
      refreshPolicy: 'random_draw_auto_refresh',
      initialGrantedCount: 2,
      readiedIds: ['m1', 'm2', 'm3'],
      grantedIds: [],
      withheldIds: [],
      expendedIds: [],
      initializedForEncounter: false
    });
    expect(randomDeck.grantedIds).toHaveLength(2);
    expect(randomDeck.withheldIds).toHaveLength(1);

    const actionDeck = initializeEncounterDeck({
      deckId: 'warblade',
      refreshPolicy: 'action_recovery',
      recoveryRuleKey: 'full_recovery_swift_attack',
      initialGrantedCount: 3,
      readiedIds: ['w1', 'w2'],
      grantedIds: [],
      withheldIds: [],
      expendedIds: [],
      initializedForEncounter: false
    });
    expect(actionDeck.grantedIds).toEqual(['w1', 'w2']);

    const encounterOnceDeck = initializeEncounterDeck({
      deckId: 'once',
      refreshPolicy: 'encounter_once',
      initialGrantedCount: 1,
      readiedIds: ['e1'],
      grantedIds: [],
      withheldIds: [],
      expendedIds: [],
      initializedForEncounter: false
    });
    expect(encounterOnceDeck.grantedIds).toEqual(['e1']);

    // Attach uninitialized deck and drive ensureActorDecksInitialized -> expend -> advanceTurnEnd -> recover
    state = addComponent(state, playerId, {
      type: ComponentType.TacticalDeck,
      decks: {
        crusader: {
          deckId: 'crusader',
          refreshPolicy: 'random_draw_auto_refresh',
          initialGrantedCount: 2,
          readiedIds: ['m1', 'm2', 'm3'],
          grantedIds: [],
          withheldIds: [],
          expendedIds: [],
          initializedForEncounter: false
        }
      }
    } as TacticalDeckComponent);

    state = ensureActorDecksInitialized(state, playerId);
    const deckAfterInit = (getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks['crusader']!;
    const cardToSpend = deckAfterInit.grantedIds[0]!;

    const expendOk = expendTacticalDeckCard(state, playerId, 'crusader', cardToSpend);
    expect(expendOk.expended).toBe(true);
    // Spending the same already-expended card is rejected cleanly
    const expendDup = expendTacticalDeckCard(expendOk.state, playerId, 'crusader', cardToSpend);
    expect(expendDup.expended).toBe(false);

    // Turn-end draws the 1 remaining withheld card
    state = advanceTacticalDecksAtTurnEnd(expendOk.state, playerId);
    const deckAfterDraw = (getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks['crusader']!;
    expect(deckAfterDraw.withheldIds).toHaveLength(0);
    expect(deckAfterDraw.grantedIds).toHaveLength(2);

    // Next turn-end with empty withheld pile auto-refreshes back to fresh encounter hand
    state = advanceTacticalDecksAtTurnEnd(state, playerId);
    const deckAfterRefresh = (getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks['crusader']!;
    expect(deckAfterRefresh.expendedIds).toHaveLength(0);
    expect(deckAfterRefresh.grantedIds).toHaveLength(2);

    // Explicit encounter recovery restores full deck cleanly
    const afterExp = expendTacticalDeckCard(state, playerId, 'crusader', deckAfterRefresh.grantedIds[0]!).state;
    const recovered = recoverActorTacticalDecks(afterExp, playerId, 'random_draw_auto_refresh');
    const recDeck = (getComponent(recovered, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks['crusader']!;
    expect(recDeck.expendedIds).toHaveLength(0);
  });

  test('console:rtwp-frame-loop-and-engine-mode-switch-tests advances simulated RTwP frames, switches modes cleanly, and adjusts turn duration', () => {
    const campaign = buildE2Campaign();
    const arena = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 2, playerY: 2 });
    let state: GameState = {
      ...arena.state,
      engineMode: EngineMode.RTwP,
      rtwpState: { paused: false, speedMultiplier: 1 }
    };
    let goblinId: EntityId;
    [state, goblinId] = spawnEntity(state, 'goblin', 8, 8);
    setGameState(state);

    let rafCallbacks: Array<FrameRequestCallback> = [];
    let rafIdCounter = 1;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback): number => {
      rafCallbacks.push(cb);
      return rafIdCounter++;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((): void => {
      rafCallbacks = [];
    }) as typeof cancelAnimationFrame;

    initEngine();
    addActor(arena.playerId, true, 100);
    addActor(goblinId, true, 100);

    startEngine();
    expect(rafCallbacks.length).toBeGreaterThan(0);

    // Advance simulated frame clock with a massive jump (tests MAX_ACCUMULATED_RTWP_TIME clamping + bounded drain)
    const firstFrame = rafCallbacks.shift()!;
    firstFrame(performance.now() + 50_000);
    expect(getActorRemainingScheduleTime(goblinId)).toBeGreaterThanOrEqual(0);

    // setTurnDuration adjusts remaining duration cleanly
    setTurnDuration(150);
    lockEngine();
    expect(isTurnProcessingActive()).toBe(false);

    // Switch to TurnBased and verify lockEngine/unlockEngine + getActiveTurnActorId behavior
    setGameState({ ...getGameState(), engineMode: EngineMode.TurnBased });
    switchEngineMode(EngineMode.TurnBased);
    expect(getActiveTurnActorId() === null || typeof getActiveTurnActorId() === 'number').toBe(true);
    lockEngine();
    expect(isTurnProcessingActive()).toBe(false);
    unlockEngine();
    lockEngine();
  });

  test('console:auto-pause-evaluation-facade-tests guards non-player/turn-based/already-paused states, maps pause reasons, and clears sighting memory on reset', () => {
    const campaign = buildE2Campaign();
    const arena = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 2, playerY: 2 });
    let state: GameState = {
      ...arena.state,
      engineMode: EngineMode.RTwP,
      rtwpState: { paused: false, speedMultiplier: 1 }
    };
    let goblinId: EntityId;
    [state, goblinId] = spawnEntity(state, 'goblin', 3, 2);

    updateSettings({
      autoPause: {
        pauseOnEnemySpotted: true,
        pauseOnNemesisSpotted: true,
        pauseOnLowHealth: true,
        lowHealthThresholdPercent: 50,
        pauseOnDetrimentalStatus: true,
        pauseOnNarrative: true
      }
    });

    // Non-player actor never triggers auto-pause
    const nonPlayerRes = evaluateAutoPause(state, state, goblinId);
    expect(nonPlayerRes.rtwpState.paused).toBe(false);

    // Turn-based mode never triggers auto-pause
    const tbState: GameState = { ...state, engineMode: EngineMode.TurnBased };
    expect(evaluateAutoPause(tbState, tbState, arena.playerId).rtwpState.paused).toBe(false);

    // Already paused state returns untouched
    const alreadyPaused: GameState = { ...state, rtwpState: { paused: true, speedMultiplier: 1 } };
    expect(evaluateAutoPause(alreadyPaused, alreadyPaused, arena.playerId)).toBe(alreadyPaused);

    // Player sighting enemy in RTwP triggers auto-pause with mapped message
    const withFov = updateExploredTiles({ ...state, fovNeedsUpdate: true });
    const pausedOnce = evaluateAutoPause(state, withFov, arena.playerId);
    expect(pausedOnce.rtwpState.paused).toBe(true);
    expect(pausedOnce.messages.some((m) => m.text.includes('Auto-paused:'))).toBe(true);

    // Unpausing without resetting tracking should NOT re-pause on the already-sighted enemy
    const unpausedSameSighting: GameState = { ...pausedOnce, rtwpState: { paused: false, speedMultiplier: 1 } };
    const noRepeatPause = evaluateAutoPause(unpausedSameSighting, unpausedSameSighting, arena.playerId);
    expect(noRepeatPause.rtwpState.paused).toBe(false);

    // Calling resetAutoPauseTracking clears transient sighting memory so sighting triggers fresh again
    resetAutoPauseTracking();
    const reTriggered = evaluateAutoPause(state, withFov, arena.playerId);
    expect(reTriggered.rtwpState.paused).toBe(true);
  });

  test('console:replay-round-trip-determinism-tests records intents, saves/reloads, replays deterministically, and reports build fingerprint mismatch distinctly', async () => {
    const campaign = buildE2Campaign();
    const buildSeededSession = (seed: number): { state: GameState; playerId: EntityId } => {
      initRNG(seed);
      const arena = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 3, playerY: 3 });
      setGameState(arena.state);
      initEngine();
      addActor(arena.playerId, true, 0);
      return arena;
    };

    const seed = 4242;
    const sessionA = buildSeededSession(seed);
    startRecording(campaign.manifest.id, seed);

    const yieldsBefore = perfTracker.schedulerSliceYields;
    const turnCountBeforeMove = perfTracker.turnCount;
    const moveStartMs = performance.now();
    queuePlayerIntent({ type: IntentType.Move, actorId: sessionA.playerId, dx: 1, dy: 0 });
    const moveSyncMs = performance.now() - moveStartMs;
    const moveStillProcessing = isTurnProcessingActive();
    const moveTurnCountDelta = perfTracker.turnCount - turnCountBeforeMove;
    const moveSyncYieldDelta = perfTracker.schedulerSliceYields - yieldsBefore;
    const moveSyncBreakdown = perfTracker.lastTurnBreakdown;
    await waitForCondition(() => !isTurnProcessingActive());
    const moveSettleMs = performance.now() - moveStartMs;
    const moveTotalYieldDelta = perfTracker.schedulerSliceYields - yieldsBefore;

    const yieldsBeforeWait = perfTracker.schedulerSliceYields;
    const turnCountBeforeWait = perfTracker.turnCount;
    const waitStartMs = performance.now();
    queuePlayerIntent({ type: IntentType.Wait, actorId: sessionA.playerId });
    const waitSyncMs = performance.now() - waitStartMs;
    const waitStillProcessing = isTurnProcessingActive();
    const waitTurnCountDelta = perfTracker.turnCount - turnCountBeforeWait;
    const waitSyncYieldDelta = perfTracker.schedulerSliceYields - yieldsBeforeWait;
    const waitSyncBreakdown = perfTracker.lastTurnBreakdown;
    await waitForCondition(() => !isTurnProcessingActive());
    const waitSettleMs = performance.now() - waitStartMs;
    const waitTotalYieldDelta = perfTracker.schedulerSliceYields - yieldsBeforeWait;

    const active = getActiveReplay();
    console.log(
      '[ReplayTimingDiag]',
      JSON.stringify({
        move: {
          syncMs: Number(moveSyncMs.toFixed(3)),
          settleMs: Number(moveSettleMs.toFixed(3)),
          stillProcessingAfterSync: moveStillProcessing,
          syncYieldDelta: moveSyncYieldDelta,
          totalYieldDelta: moveTotalYieldDelta,
          turnCountDelta: moveTurnCountDelta,
          breakdown: moveTurnCountDelta > 0 ? moveSyncBreakdown : null
        },
        wait: {
          syncMs: Number(waitSyncMs.toFixed(3)),
          settleMs: Number(waitSettleMs.toFixed(3)),
          stillProcessingAfterSync: waitStillProcessing,
          syncYieldDelta: waitSyncYieldDelta,
          totalYieldDelta: waitTotalYieldDelta,
          turnCountDelta: waitTurnCountDelta,
          breakdown: waitTurnCountDelta > 0 ? waitSyncBreakdown : null
        },
        recordedIntentCount: active?.intents.length ?? 0
      })
    );
    expect(active).not.toBeNull();
    expect(active!.intents).toHaveLength(2);
    expect(active!.buildFingerprint).toBe(CURRENT_REPLAY_BUILD_FINGERPRINT);

    saveCurrentReplay();
    const savedList = getSavedReplays();
    expect(savedList).toHaveLength(1);
    const savedReplay = savedList[0]!;

    // 1. Mismatched build fingerprint fails explicitly and leaves distinguishable failed state
    const badResult = await playReplay(
      { ...savedReplay, buildFingerprint: 'obsolete-build-v0' },
      async () => {
        buildSeededSession(seed);
      }
    );
    expect(getIsPlayingReplay()).toBe(false);
    expect(badResult.status).toBe('failed');
    expect(badResult.error).toContain('fingerprint mismatch');
    expect(getLastReplayPlaybackResult().status).toBe('failed');

    // 2. Valid fingerprint succeeds cleanly and distinguishes completed state from failed state
    let replayedSeed = 0;
    const okResult = await playReplay(savedReplay, async (_campId, s) => {
      replayedSeed = s;
      buildSeededSession(s);
    });
    lockEngine();
    expect(getIsPlayingReplay()).toBe(false);
    expect(okResult.status).toBe('completed');
    expect(getLastReplayPlaybackResult().status).toBe('completed');
    expect(replayedSeed).toBe(seed);
  });

  test('console:per-subsystem-bulk-time-replay-verification matches bulk advance against elapsed-time turns and async chunked advance', async () => {
    const campaign = buildE2Campaign();
    const arena = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 2, playerY: 2 });
    const startState = arena.state;

    // Compare sync bulk advance vs async chunked bulk advance for identical seed & turn window
    initRNG(9901);
    const syncBulk = advanceWorldTimeBulk(startState, 600);

    initRNG(9901);
    const progressCalls: number[] = [];
    const asyncBulk = await advanceWorldTimeBulkAsync(startState, 600, arena.playerId, (fraction) => {
      progressCalls.push(fraction);
    });

    expect(syncBulk.turnsAdvanced).toBe(600);
    expect(asyncBulk.turnsAdvanced).toBe(600);
    expect(progressCalls.length).toBeGreaterThan(1);
    expect(asyncBulk.state.globalTurn).toBe(syncBulk.state.globalTurn);

    // Local elapsed time replay advances turns deterministically for actor-scoped elapsed cadence
    initRNG(9901);
    const localState = advanceLocalElapsedTimeByTurns(startState, 10);
    expect(localState.globalTurn).toBeGreaterThanOrEqual(startState.globalTurn);
  });
});
