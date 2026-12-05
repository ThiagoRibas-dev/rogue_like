/**
 * @file Authentic live-pipeline tests for Milestone 213:
 * - Personal Ambitions (`AmbitionComponent` + `ambitions.json`), character creation ambition selection,
 *   experiential ambition discovery (`unlockConditions` & `unlock_ambition` consequence), and completion
 * - Universal Item Legacy / Heirloom primitives (`ItemLegacyComponent`), multi-track progression,
 *   wielder bonds, permanent `ItemOverlayEntry` projection (D&D 3.5e & Classic), and legend rumor emission
 * - Heir Discovery & Multi-Generational Succession (`listEligibleSuccessors`, `succeedToHeir`) on death
 *   and voluntary retirement, including cross-area dormant floor wake-up and corpse-run non-heirloom drop
 * - Declarative End Conditions (`end_conditions.json`), AwSW-style conditional `epilogueFragments`,
 *   and `LegacySummaryDTO` projection
 * - Save Schema v5 round-trip (`serializeGameState` -> `deserializeGameState`) preserving all M213 state.
 */

import { describe, expect, test } from 'bun:test';
import {
  AMBITION_FULFILLED_THOUGHT_SLOT,
  ITEM_LEGACY_OVERLAY_PREFIX,
  ITEM_LEGACY_RUMOR_RULE_ID
} from '../../src/constants/ending.constants.ts';
import { CURRENT_SAVE_SCHEMA_VERSION } from '../../src/constants/save.constants.ts';
import { addComponent, getComponent, getPlayerEntityId, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { locateEntityInWorld } from '../../src/core/ecs/ecs_world_storage.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { computeClassicEffectiveStats } from '../../src/rulesets/classic/classic_stats.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import {
  applySrdObjectAttackDamage,
  resolveLegacyItemSaveBonus
} from '../../src/rulesets/dnd35e/combat/object_durability_resolver.ts';
import { processDeathSystem } from '../../src/systems/death.system.ts';
import { evaluateActorAmbitions, evaluateAllActorsAmbitions } from '../../src/systems/ending/ambition.system.ts';
import {
  getActorAmbitions,
  hasCompletedAmbition,
  listAvailableAmbitionsForActor,
  listCreationAmbitions,
  selectActorPrimaryAmbition
} from '../../src/systems/ending/ambition_state.ts';
import {
  buildLegacySummaryDTO,
  continueAfterCampaignEnding,
  evaluateCampaignEndConditions,
  triggerVoluntaryRetirement
} from '../../src/systems/ending/end_condition.system.ts';
import {
  advanceItemLegacyGeneration,
  collectActorLegacyItems,
  consecrateItemLegacy,
  recordItemLegacyDeed,
  unlockItemLegacyTier
} from '../../src/systems/ending/item_legacy.system.ts';
import { listEligibleSuccessors, succeedToHeir } from '../../src/systems/ending/succession.system.ts';
import { foundOrBindAreaSettlement, updateAreaSettlement } from '../../src/systems/labor/settlement.system.ts';
import { createLifeCycleComponentForActor } from '../../src/systems/lifecycle/age_stage.system.ts';
import {
  addHouseholdMember,
  createHousehold,
  getActorHousehold,
  setHouseholdDesignatedHeir
} from '../../src/systems/social/household.system.ts';
import { addOrUpdateSocialBond, adjustDirectedSocialAxis } from '../../src/systems/social/social_graph.system.ts';
import { applyConsequence, evaluateCondition } from '../../src/systems/trigger.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type ItemLegacyComponent,
  type MemoryComponent,
  type PositionComponent,
  type QuestLogComponent
} from '../../src/types/components.types.ts';
import { type GameEvent, GameEventType } from '../../src/types/events.types.ts';
import { type AreaData, type EntityId, UIMode } from '../../src/types/game-state.types.ts';
import { buildGameState, buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const PROBE_EVENT: GameEvent = { type: GameEventType.InvestigationStalled, turnsStalled: 0 };

function buildCreationDraftWithAmbition(name: string, primaryAmbitionId: string): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'fighter',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { climb: 4, jump: 4 },
    selectedFeats: ['power_attack', 'cleave', 'weapon_focus:longsword'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [{ itemId: 'longsword', count: 1, equipSlot: 'main_hand' }],
    primaryAmbitionId
  };
}

describe('Milestone 213 — Personal Ambitions, Item Legacy Primitives, Heir Succession & End-State Framework', () => {
  test('1. Character creation applies primaryAmbitionId, discovers experiential ambitions, and completes ambitions', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const creationList = listCreationAmbitions(campaign);
    expect(creationList.length).toBeGreaterThanOrEqual(4);
    expect(creationList.some((a) => a.id === 'prosperous_homestead')).toBe(true);
    expect(creationList.some((a) => a.id === 'warlord_slayer_destiny')).toBe(false);

    let { state, playerId } = buildOpenArenaState(campaign);
    const draft = buildCreationDraftWithAmbition('Sir Rowan', 'prosperous_homestead');
    state = applyCharacterCreationToPlayer(state, playerId, draft);

    const ambComp = getActorAmbitions(state, playerId);
    expect(ambComp.primaryAmbitionId).toBe('prosperous_homestead');
    expect(ambComp.activeAmbitionIds).toContain('prosperous_homestead');

    // Before tutorial_quest is completed, experiential ambition warlord_slayer_destiny is locked
    expect(listAvailableAmbitionsForActor(state, playerId).some((a) => a.id === 'warlord_slayer_destiny')).toBe(false);

    // Complete tutorial_quest -> evaluateActorAmbitions unlocks warlord_slayer_destiny experientially
    state = addComponent(state, playerId, {
      type: ComponentType.QuestLog,
      quests: {
        tutorial_quest: {
          questId: 'tutorial_quest',
          status: 'completed',
          objectiveProgress: { kill_goblins: 3 }
        }
      }
    });
    state = evaluateActorAmbitions(state, playerId);
    expect(getActorAmbitions(state, playerId).discoveredAmbitionIds).toContain('warlord_slayer_destiny');
    expect(listAvailableAmbitionsForActor(state, playerId).some((a) => a.id === 'warlord_slayer_destiny')).toBe(true);

    // Consequence unlock_ambition with autoActivate activates it immediately
    state = applyConsequence(state, PROBE_EVENT, {
      type: 'unlock_ambition',
      ambitionId: 'warlord_slayer_destiny',
      autoActivate: true
    });
    expect(getActorAmbitions(state, playerId).activeAmbitionIds).toContain('warlord_slayer_destiny');

    // Elevate homestead rank to 2 -> completes prosperous_homestead
    state = foundOrBindAreaSettlement(state, {
      areaId: state.currentAreaId,
      ownerEntityId: playerId,
      name: 'Rowan Hold',
      initialRank: 2
    }).state;
    state = evaluateActorAmbitions(state, playerId);

    expect(hasCompletedAmbition(state, playerId, 'prosperous_homestead')).toBe(true);
    expect(
      evaluateCondition(state, PROBE_EVENT, {
        type: 'ambition_completed',
        ambitionId: 'prosperous_homestead',
        entityId: playerId
      })
    ).toBe(true);

    const memory = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent | undefined;
    expect(memory?.thoughts?.some((t) => t.thoughtId === AMBITION_FULFILLED_THOUGHT_SLOT)).toBe(true);
  });

  test('2. Universal ItemLegacyComponent consecration, multi-track tiers, deeds, rumor emission, and D&D 3.5e + Classic stat overlay projection', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let { state, playerId } = buildOpenArenaState(campaign);
    state = applyCharacterCreationToPlayer(
      state,
      playerId,
      buildCreationDraftWithAmbition('Alden', 'forge_living_legend')
    );

    const equip = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent | undefined;
    const mainHandItemId =
      equip?.slots.find((s) => s.slotId === 'main_hand' || s.equippedItem !== null)?.equippedItem ?? null;
    expect(mainHandItemId).not.toBeNull();
    const swordEntityId = mainHandItemId!;

    const dagBefore = evaluateDnD35eEntityDAG(state, playerId);
    const baseAttackBonus = dagBefore.dagResult.attackBonus;

    // Consecrate equipped longsword via canonical SPOC
    const consecratedRes = consecrateItemLegacy(state, playerId, swordEntityId, {
      customName: 'Dawnblade of Alden',
      omenText: 'Its fuller glows with a faint golden sunrise when drawn.',
      isHeirloom: true,
      trackId: 'legacy_path_dawn',
      initialDeed: 'Awakened at the Altar of Dawn'
    });
    expect(consecratedRes.consecrated).toBe(true);
    state = consecratedRes.state;
    state = unlockItemLegacyTier(state, swordEntityId, 'legacy_path_dawn', 'least');

    const legacyComp = getComponent(state, swordEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
    expect(legacyComp).toBeDefined();
    expect(legacyComp?.isDesignatedHeirloom).toBe(true);
    expect(legacyComp?.generationCount).toBe(1);
    expect(legacyComp?.tracks.find((t) => t.trackId === 'legacy_path_dawn')?.unlockedTierIds).toContain('least');

    const itemComp = getComponent(state, swordEntityId, ComponentType.Item) as ItemComponent | undefined;
    expect(itemComp?.customName).toBe('Dawnblade of Alden');
    expect(itemComp?.itemOverlays?.some((o) => o.overlayId.startsWith(ITEM_LEGACY_OVERLAY_PREFIX))).toBe(true);

    // Record notable deeds and advance generation -> unlocks 'storied' tier (+1 sacred bonus) and emits legend rumor
    state = recordItemLegacyDeed(state, swordEntityId, 'Slew the Crypt Guardian in single combat', playerId);
    state = unlockItemLegacyTier(state, swordEntityId, 'legacy_path_dawn', 'lesser');
    state = advanceItemLegacyGeneration(state, swordEntityId, playerId, 'Seraphina');

    // D&D 3.5e DAG automatically picks up the permanent ItemOverlayEntry sacred modifier
    const dagAfter = evaluateDnD35eEntityDAG(state, playerId);
    expect(dagAfter.dagResult.attackBonus).toBeGreaterThan(baseAttackBonus);

    const updatedLegacy = getComponent(state, swordEntityId, ComponentType.ItemLegacy) as
      | ItemLegacyComponent
      | undefined;
    expect(updatedLegacy?.generationCount).toBe(2);
    expect(updatedLegacy?.fameScore).toBeGreaterThanOrEqual(25);
    expect(updatedLegacy?.tracks.find((t) => t.trackId === 'legacy_path_dawn')?.unlockedTierIds).toEqual(
      expect.arrayContaining(['least', 'lesser'])
    );
    expect(state.pendingRumors.some((r) => r.ruleId === ITEM_LEGACY_RUMOR_RULE_ID)).toBe(true);

    // Evaluate actor ambitions: forge_living_legend (minFame: 15) now completes!
    state = evaluateActorAmbitions(state, playerId);
    expect(hasCompletedAmbition(state, playerId, 'forge_living_legend')).toBe(true);

    // Also verify Classic ruleset computeClassicEffectiveStats applies item.itemOverlays bonusMagnitude
    let classicState = buildGameState(loadCampaignFromDisk('default'));
    const classicPlayerId = getPlayerEntityId(classicState)!;
    const baseClassicStats = computeClassicEffectiveStats(classicState, classicPlayerId);
    const [stateWithSword, classicSwordId] = spawnItem(classicState, 'short_sword', 0, 0);
    classicState = stateWithSword;
    classicState = addComponent(classicState, classicPlayerId, {
      type: ComponentType.Equipment,
      slots: [{ slotId: 'main_hand', label: 'Main Hand', slotType: 'main_hand', equippedItem: classicSwordId }]
    });
    const statsBeforeHeirloom = computeClassicEffectiveStats(classicState, classicPlayerId);
    classicState = consecrateItemLegacy(classicState, classicPlayerId, classicSwordId, {
      customName: 'Ancestral Short Sword',
      initialDeed: 'Forged in the First Expedition'
    }).state;
    classicState = advanceItemLegacyGeneration(classicState, classicSwordId, classicPlayerId, 'Heir Apparent');
    const statsAfterHeirloom = computeClassicEffectiveStats(classicState, classicPlayerId);
    expect(statsAfterHeirloom.attack).toBeGreaterThan(statsBeforeHeirloom.attack);
    expect(statsBeforeHeirloom.attack).toBeGreaterThan(baseClassicStats.attack);
  });

  test('3. Heir discovery & multi-generational succession on death transfers heirlooms, household, settlement, companions, and drops non-heirlooms for corpse-run', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let { state, playerId } = buildOpenArenaState(campaign);
    state = applyCharacterCreationToPlayer(
      state,
      playerId,
      buildCreationDraftWithAmbition('Founder Garrick', 'found_a_dynasty')
    );

    // Spawn an adult child heir, a spouse, and a juvenile child (juvenile must be excluded)
    const npcTemplateId = Object.keys(state.campaign.entities).find((k) => k !== 'player')!;
    let adultChildId: EntityId = 0 as EntityId;
    let spouseId: EntityId = 0 as EntityId;
    let juvenileChildId: EntityId = 0 as EntityId;
    [state, adultChildId] = spawnEntity(state, npcTemplateId, 6, 5);
    [state, spouseId] = spawnEntity(state, npcTemplateId, 7, 5);
    [state, juvenileChildId] = spawnEntity(state, npcTemplateId, 8, 5);

    state = addComponent(state, adultChildId, {
      type: ComponentType.Identity,
      name: 'Beren the Heir',
      mannerisms: []
    });
    state = addComponent(state, adultChildId, {
      ...createLifeCycleComponentForActor(state, 'human', { initialStageId: 'adult', initialAgeYears: 22 }),
      parentEntityIds: [playerId]
    });

    state = addComponent(state, spouseId, {
      type: ComponentType.Identity,
      name: 'Elena the Spouse',
      mannerisms: []
    });
    state = addComponent(
      state,
      spouseId,
      createLifeCycleComponentForActor(state, 'human', { initialStageId: 'adult', initialAgeYears: 28 })
    );

    state = addComponent(state, juvenileChildId, {
      type: ComponentType.Identity,
      name: 'Young Pip',
      mannerisms: []
    });
    state = addComponent(state, juvenileChildId, {
      type: ComponentType.LifeCycle,
      stageTableId: 'human',
      birthTurn: state.globalTurn,
      ageDaysOffset: 10,
      currentStageId: 'infant',
      stageTags: ['stage:infant', 'lifecycle:juvenile'],
      parentEntityIds: [playerId]
    });

    // Establish household + social bonds using canonical SPOCs
    const householdId = 'house_garrick';
    state = createHousehold(state, {
      id: householdId,
      name: 'House Garrick',
      headEntityId: playerId,
      homeAreaId: state.currentAreaId,
      homeCoord: { x: 5, y: 5 },
      treasuryCopper: 500
    });
    state = addHouseholdMember(state, householdId, adultChildId);
    state = addHouseholdMember(state, householdId, spouseId);
    state = addHouseholdMember(state, householdId, juvenileChildId);

    state = adjustDirectedSocialAxis(state, playerId, adultChildId, 'affinity', 60);
    state = addOrUpdateSocialBond(state, playerId, adultChildId, { bondKind: 'child', strength: 80 });
    state = adjustDirectedSocialAxis(state, playerId, spouseId, 'affinity', 80);
    state = addOrUpdateSocialBond(state, playerId, spouseId, { bondKind: 'spouse', strength: 90 });

    // Designate adultChildId as heir
    state = setHouseholdDesignatedHeir(state, householdId, adultChildId);

    const eligible = listEligibleSuccessors(state, playerId);
    expect(eligible.some((c) => c.entityId === juvenileChildId)).toBe(false);
    expect(eligible[0]?.entityId).toBe(adultChildId);
    expect(eligible[0]?.isDesignatedHeir).toBe(true);

    // Consecrate main-hand weapon as heirloom, and spawn a non-heirloom item in inventory
    const equip = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    const heirloomSwordId = equip.slots.find((s) => s.equippedItem !== null)!.equippedItem!;
    state = consecrateItemLegacy(state, playerId, heirloomSwordId, {
      customName: 'Garrick Ancestral Blade',
      isHeirloom: true
    }).state;

    let mundanePotionId: EntityId = 0 as EntityId;
    [state, mundanePotionId] = spawnItem(state, 'health_potion', 5, 5);
    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, {
      ...inv,
      items: [...inv.items, mundanePotionId]
    });

    // Bind a companion and a settlement to the outgoing player
    let wolfCompanionId: EntityId = 0 as EntityId;
    [state, wolfCompanionId] = spawnEntity(state, npcTemplateId, 5, 6);
    state = addComponent(state, wolfCompanionId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: playerId,
      linkType: 'companion',
      stance: 'defensive'
    });
    state = foundOrBindAreaSettlement(state, {
      areaId: state.currentAreaId,
      ownerEntityId: playerId,
      name: 'Garrick Stead'
    }).state;

    // Kill the player and run processDeathSystem -> transitions to UIMode.CampaignEnding with eligible heirs
    const fighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, playerId, { ...fighter, hp: 0 });
    state = addComponent(state, playerId, {
      type: ComponentType.Death,
      causeOfDeath: 'Fell to an Orc Warlord'
    });
    state = processDeathSystem(state);

    expect(state.uiMode).toBe(UIMode.CampaignEnding);
    expect(state.isGameOver).toBe(true);
    const summary = buildLegacySummaryDTO(state);
    expect(summary.canSucceedToHeir).toBe(true);
    expect(summary.eligibleSuccessors[0]?.entityId).toBe(adultChildId);

    // Execute succession to adultChildId
    const succ = succeedToHeir(state, playerId, adultChildId, 'death');
    expect(succ.succeeded).toBe(true);
    state = succ.state;

    expect(getPlayerEntityId(state)).toBe(adultChildId);
    expect(state.uiMode).toBe(UIMode.Game);
    expect(state.isGameOver).toBe(false);
    expect(state.lineageHistory?.length).toBe(1);
    expect(state.lineageHistory?.[0]?.displayName).toBe('Founder Garrick');
    expect(state.lineageHistory?.[0]?.fate).toBe('fallen');

    // Outgoing player was archived into deceasedActors and removed from live entities
    expect(state.entities.includes(playerId)).toBe(false);
    expect(state.deceasedActors?.[String(playerId)]).toBeDefined();

    // Heir received the consecrated heirloom (now Generation 2), while mundane potion dropped at death position (5, 5)
    const heirItemIds = collectActorLegacyItems(state, adultChildId);
    expect(heirItemIds).toContain(heirloomSwordId);
    const swordLegacy = getComponent(state, heirloomSwordId, ComponentType.ItemLegacy) as ItemLegacyComponent;
    expect(swordLegacy.generationCount).toBe(2);

    const droppedPotionPos = getComponent(state, mundanePotionId, ComponentType.Position) as
      | PositionComponent
      | undefined;
    expect(droppedPotionPos?.x).toBe(5);
    expect(droppedPotionPos?.y).toBe(5);

    // Household headship, settlement ownership, and companion ControllerLink transferred to adultChildId
    expect(getActorHousehold(state, adultChildId)?.headEntityId).toBe(adultChildId);
    expect(state.colonyState?.settlements?.[state.currentAreaId]?.ownerEntityId).toBe(adultChildId);
    const wolfLink = getComponent(state, wolfCompanionId, ComponentType.ControllerLink) as ControllerLinkComponent;
    expect(wolfLink.controllerEntityId).toBe(adultChildId);
  });

  test('4. Voluntary retirement keeps retired protagonist alive as friendly Homestead NPC and supports cross-area heir succession', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let { state, playerId } = buildOpenArenaState(campaign);
    state = applyCharacterCreationToPlayer(
      state,
      playerId,
      buildCreationDraftWithAmbition('Elder Lyra', 'prosperous_homestead')
    );

    // Spawn heir and pack them into a dormant area ('dungeon_1')
    const npcTemplateId = Object.keys(state.campaign.entities).find((k) => k !== 'player')!;
    let dormantHeirId: EntityId = 0 as EntityId;
    [state, dormantHeirId] = spawnEntity(state, npcTemplateId, 4, 4);
    state = addComponent(state, dormantHeirId, {
      type: ComponentType.Identity,
      name: 'Kaelen of the Watch',
      mannerisms: []
    });
    state = addComponent(state, dormantHeirId, {
      ...createLifeCycleComponentForActor(state, 'human', { initialStageId: 'adult', initialAgeYears: 24 }),
      parentEntityIds: [playerId]
    });

    const lyraHouseholdId = 'house_lyra';
    state = createHousehold(state, {
      id: lyraHouseholdId,
      name: 'House Lyra',
      headEntityId: playerId,
      homeAreaId: state.currentAreaId,
      homeCoord: { x: 4, y: 4 }
    });
    state = addHouseholdMember(state, lyraHouseholdId, dormantHeirId);

    // Consecrate heirloom on outgoing player
    const equip = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    const swordId = equip.slots.find((s) => s.equippedItem !== null)!.equippedItem!;
    state = consecrateItemLegacy(state, playerId, swordId, {
      customName: 'Lyra Starblade',
      isHeirloom: true
    }).state;

    // Move dormantHeirId into a dormant AreaData entry ('dungeon_1')
    const heirComps = state.components.get(dormantHeirId)!;
    const nextActiveComponents = new Map(state.components);
    nextActiveComponents.delete(dormantHeirId);
    const dormantAreaComponents = new Map([[dormantHeirId, heirComps]]);
    const dormantArea: AreaData = {
      map: state.map,
      entities: [dormantHeirId],
      components: dormantAreaComponents,
      spatialIndex: new Map(),
      rooms: [],
      lastSpawnTurn: 0,
      lastVisitedTurn: 0
    };
    const nextAreas = new Map(state.areas);
    nextAreas.set('dungeon_1', dormantArea);
    state = {
      ...state,
      entities: state.entities.filter((id) => id !== dormantHeirId),
      components: nextActiveComponents,
      areas: nextAreas
    };

    // Trigger voluntary retirement
    state = triggerVoluntaryRetirement(state);
    expect(state.uiMode).toBe(UIMode.CampaignEnding);
    const summary = buildLegacySummaryDTO(state);
    expect(summary.kind).toBe('retire');
    expect(summary.canContinueCurrentCharacter).toBe(true);
    expect(summary.canSucceedToHeir).toBe(true);
    expect(summary.eligibleSuccessors[0]?.entityId).toBe(dormantHeirId);
    expect(summary.eligibleSuccessors[0]?.areaId).toBe('dungeon_1');

    // Succeed to dormantHeirId in 'dungeon_1'
    const succ = succeedToHeir(state, playerId, dormantHeirId, 'retire');
    expect(succ.succeeded).toBe(true);
    state = succ.state;

    expect(state.currentAreaId).toBe('dungeon_1');
    expect(getPlayerEntityId(state)).toBe(dormantHeirId);
    expect(collectActorLegacyItems(state, dormantHeirId)).toContain(swordId);

    // Retired founder remains alive inside packed 'safe_hub' area with AI + helpful Attitude
    const packedHub = state.areas.get('safe_hub');
    expect(packedHub).toBeDefined();
    expect(packedHub?.entities.includes(playerId)).toBe(true);
    const retiredComps = packedHub?.components.get(playerId);
    expect(retiredComps?.[ComponentType.Player]).toBeUndefined();
    expect(retiredComps?.[ComponentType.AI]).toBeDefined();
    expect((retiredComps?.[ComponentType.Attitude] as { readonly attitude: string } | undefined)?.attitude).toBe(
      'helpful'
    );
  });

  test('5. Declarative campaign end conditions, AwSW-style conditional epilogueFragments, continueAfterCampaignEnding, and Save v5 round-trip', () => {
    const campaign = loadCampaignFromDisk('default');
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;

    state = selectActorPrimaryAmbition(state, playerId, 'prosperous_homestead');
    state = foundOrBindAreaSettlement(state, {
      areaId: state.currentAreaId,
      ownerEntityId: playerId,
      name: 'Frontier Bastion'
    }).state;
    state = updateAreaSettlement(state, state.currentAreaId, (s) => ({ ...s, rank: 2 }));

    const [stateWithSword, swordId] = spawnItem(state, 'short_sword', 0, 0);
    state = stateWithSword;
    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, {
      ...inv,
      items: [...inv.items, swordId]
    });
    state = consecrateItemLegacy(state, playerId, swordId, {
      customName: 'Blade of the Frontier',
      isHeirloom: true
    }).state;

    // Complete main_quest_bandit_king and run evaluateCampaignEndConditions()
    const qLog = getComponent(state, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined;
    state = addComponent(state, playerId, {
      type: ComponentType.QuestLog,
      quests: {
        ...(qLog?.quests ?? {}),
        main_quest_bandit_king: {
          questId: 'main_quest_bandit_king',
          status: 'completed',
          objectiveProgress: { kill_warlord: 1 }
        }
      }
    });

    state = evaluateActorAmbitions(state, playerId);
    state = evaluateCampaignEndConditions(state);

    expect(state.uiMode).toBe(UIMode.CampaignEnding);
    expect(state.completedEndConditionIds).toContain('victory_bandit_warlord');

    const summary = buildLegacySummaryDTO(state);
    expect(summary.title).toBe('Triumph Over the Bandit King');
    expect(summary.kind).toBe('victory');
    expect(summary.epilogueFragments.some((f) => f.id === 'epilogue_homestead_rank2')).toBe(true);
    expect(summary.epilogueFragments.some((f) => f.id === 'epilogue_ancestral_relic')).toBe(true);
    expect(summary.completedAmbitions.some((a) => a.id === 'prosperous_homestead')).toBe(true);
    expect(summary.legacyItems.some((i) => i.itemName === 'Blade of the Frontier')).toBe(true);

    // Save v5 round-trip preserves activeCampaignEnding, completedEndConditionIds, AmbitionComponent, and ItemLegacyComponent
    const serialized = serializeGameState(state);
    expect(serialized.saveSchemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    const rehydrated = deserializeGameState(serialized, campaign);
    expect(rehydrated.activeCampaignEnding?.endConditionId).toBe('victory_bandit_warlord');
    expect(rehydrated.completedEndConditionIds).toContain('victory_bandit_warlord');
    expect(hasCompletedAmbition(rehydrated, playerId, 'prosperous_homestead')).toBe(true);
    const rehydratedSwordItem = getComponent(rehydrated, swordId, ComponentType.Item) as ItemComponent | undefined;
    expect(rehydratedSwordItem?.customName).toBe('Blade of the Frontier');
    expect(
      evaluateCondition(rehydrated, PROBE_EVENT, {
        type: 'has_legacy_item',
        minGeneration: 1,
        entityId: playerId
      })
    ).toBe(true);
    expect(
      evaluateCondition(rehydrated, PROBE_EVENT, {
        type: 'lineage_generation',
        operator: '>=',
        value: 1
      })
    ).toBe(true);

    // Keep playing current character clears activeCampaignEnding and does not re-fire victory_bandit_warlord
    const continued = continueAfterCampaignEnding(rehydrated);
    expect(continued.uiMode).toBe(UIMode.Game);
    expect(continued.activeCampaignEnding).toBeUndefined();
    const afterNextTurn = evaluateCampaignEndConditions(continued);
    expect(afterNextTurn.uiMode).toBe(UIMode.Game);
  });

  test('6. Audit Fix Regressions: 5-bucket World-Storage evicted chunk heir succession, equipped corpse-run drop & no_drop filtering, Weapons of Legacy durability & Legacy-vs-Legacy sunder, retired ancestor cycle guard, equipped consecrate_legacy_item, and NPC experiential ambition discovery', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let { state, playerId } = buildOpenArenaState(campaign);
    state = applyCharacterCreationToPlayer(
      state,
      playerId,
      buildCreationDraftWithAmbition('Founder Aldric', 'found_a_dynasty')
    );

    // 1. Equipped-item consecrate_legacy_item consequence when inventory is empty
    const playerInv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, { ...playerInv, items: [] });
    const playerEquip = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    const equippedWeaponId = playerEquip.slots.find((s) => s.equippedItem !== null)!.equippedItem!;

    state = applyConsequence(state, PROBE_EVENT, {
      type: 'consecrate_legacy_item',
      isHeirloom: true,
      deedSummary: 'Awakened in the Founding Trial',
      omenText: 'Whispers with ancestral fire.',
      _playerEntityId: playerId
    });
    const weaponLegacy = getComponent(state, equippedWeaponId, ComponentType.ItemLegacy) as
      | ItemLegacyComponent
      | undefined;
    expect(weaponLegacy).toBeDefined();
    expect(weaponLegacy?.isDesignatedHeirloom).toBe(true);
    expect(weaponLegacy?.durabilityProfile?.bonusHardness).toBe(10);
    expect(weaponLegacy?.durabilityProfile?.minHitPoints).toBe(50);
    expect(weaponLegacy?.durabilityProfile?.saveBonus).toBe(20);
    expect(resolveLegacyItemSaveBonus(state, equippedWeaponId)).toBe(20);

    // 2. Weapons of Legacy durability (+10 hardness, min 50 HP) & Legacy-vs-Legacy hardness bypass
    state = addComponent(state, equippedWeaponId, {
      type: ComponentType.Structural,
      materialTag: 'steel',
      hardness: 10,
      hp: 50,
      maxHp: 10,
      breakDc: 24,
      objectSize: 'medium'
    });
    // Normal sunder attack of 18 slashing damage against legacy steel sword (base 10 + legacy 10 = 20 hardness -> 0 net damage)
    const normalHit = applySrdObjectAttackDamage(state, equippedWeaponId, {
      rawDamage: 18,
      damageType: 'slashing'
    });
    expect(normalHit.evaluation.effectiveHardness).toBe(20);
    expect(normalHit.evaluation.effectiveMaxHp).toBe(50);
    expect(normalHit.evaluation.netDamage).toBe(0);
    expect(normalHit.remainingHp).toBe(50);

    // Rival legacy weapon sunder attack of 18 slashing damage ignores the defender's extra +10 legacy hardness (10 hardness -> 8 net damage)
    let rivalWeaponId: EntityId = 0 as EntityId;
    [state, rivalWeaponId] = spawnItem(state, 'short_sword', 6, 6);
    state = consecrateItemLegacy(state, playerId, rivalWeaponId, {
      customName: 'Rival Legacy Blade',
      isHeirloom: false
    }).state;
    const legacyVsLegacyHit = applySrdObjectAttackDamage(state, equippedWeaponId, {
      rawDamage: 18,
      damageType: 'slashing',
      attackerWeaponEntityId: rivalWeaponId
    });
    expect(legacyVsLegacyHit.evaluation.effectiveHardness).toBe(10);
    expect(legacyVsLegacyHit.evaluation.netDamage).toBe(8);
    expect(legacyVsLegacyHit.remainingHp).toBe(42);
    state = legacyVsLegacyHit.state;

    // 3. Equip a non-heirloom item AND a `no_drop` intrinsic item in EquipmentComponent (NOT in InventoryComponent)
    let equippedMundaneDaggerId: EntityId = 0 as EntityId;
    let intrinsicClawId: EntityId = 0 as EntityId;
    [state, equippedMundaneDaggerId] = spawnItem(state, 'short_sword', 0, 0);
    [state, intrinsicClawId] = spawnItem(state, 'short_sword', 0, 0);
    state = removeComponent(state, equippedMundaneDaggerId, ComponentType.Position);
    state = removeComponent(state, intrinsicClawId, ComponentType.Position);
    state = addComponent(state, intrinsicClawId, {
      type: ComponentType.Tags,
      tags: ['no_drop', 'natural_weapon']
    });
    const updatedEquip = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    state = addComponent(state, playerId, {
      ...updatedEquip,
      slots: [
        ...updatedEquip.slots,
        { slotId: 'off_hand_audit', slotType: 'off_hand', label: 'Off Hand', equippedItem: equippedMundaneDaggerId },
        { slotId: 'natural_claw_audit', slotType: 'natural', label: 'Claw', equippedItem: intrinsicClawId }
      ]
    });

    // 4. Spawn an adult heir (carrying an owned potion) AND a companion, then evict both into map.chunkGrid.evictedChunkEntities
    const npcTemplateId = Object.keys(state.campaign.entities).find((k) => k !== 'player')!;
    let evictedHeirId: EntityId = 0 as EntityId;
    let heirCarriedPotionId: EntityId = 0 as EntityId;
    let evictedCompanionId: EntityId = 0 as EntityId;
    [state, evictedHeirId] = spawnEntity(state, npcTemplateId, 9, 9);
    [state, heirCarriedPotionId] = spawnItem(state, 'health_potion', 9, 9);
    [state, evictedCompanionId] = spawnEntity(state, npcTemplateId, 9, 10);

    state = addComponent(state, evictedHeirId, {
      type: ComponentType.Identity,
      name: 'Rowan of the Far Chunk',
      mannerisms: []
    });
    state = addComponent(state, evictedHeirId, {
      ...createLifeCycleComponentForActor(state, 'human', { initialStageId: 'adult', initialAgeYears: 21 }),
      parentEntityIds: [playerId]
    });
    state = addComponent(state, evictedHeirId, {
      type: ComponentType.Inventory,
      items: [heirCarriedPotionId],
      baseCapacity: 26
    });
    state = addComponent(state, evictedCompanionId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: playerId,
      linkType: 'companion',
      stance: 'aggressive'
    });

    const householdId = 'house_aldric';
    state = createHousehold(state, {
      id: householdId,
      name: 'House Aldric',
      headEntityId: playerId,
      homeAreaId: state.currentAreaId,
      homeCoord: { x: 5, y: 5 }
    });
    state = addHouseholdMember(state, householdId, evictedHeirId);
    state = adjustDirectedSocialAxis(state, playerId, evictedHeirId, 'affinity', 75);
    state = addOrUpdateSocialBond(state, playerId, evictedHeirId, { bondKind: 'child', strength: 85 });

    // Package evictedHeirId (+ ownedEntities: [heirCarriedPotionId]) and evictedCompanionId into map.chunkGrid.evictedChunkEntities
    const heirComps = state.components.get(evictedHeirId)!;
    const potionComps = state.components.get(heirCarriedPotionId)!;
    const companionComps = state.components.get(evictedCompanionId)!;
    const strippedComps = new Map(state.components);
    strippedComps.delete(evictedHeirId);
    strippedComps.delete(heirCarriedPotionId);
    strippedComps.delete(evictedCompanionId);

    state = {
      ...state,
      entities: state.entities.filter(
        (id) => id !== evictedHeirId && id !== heirCarriedPotionId && id !== evictedCompanionId
      ),
      components: strippedComps,
      map: {
        ...state.map,
        chunkGrid: {
          chunkSize: 16,
          activeRadius: 2,
          centerChunkX: 0,
          centerChunkY: 0,
          centerChunkZ: 0,
          chunks: new Map(),
          evictedChunkEntities: {
            '2,2,0': [
              {
                entityId: evictedHeirId,
                components: heirComps,
                ownedEntities: [{ entityId: heirCarriedPotionId, components: potionComps }]
              },
              {
                entityId: evictedCompanionId,
                components: companionComps,
                ownedEntities: []
              }
            ]
          }
        }
      }
    };

    // Verify 5-bucket World-Storage SPOC locates the evicted heir and resolves their display name
    const locatedHeir = locateEntityInWorld(state, evictedHeirId);
    expect(locatedHeir?.bucket).toBe('active_evicted');
    const successors = listEligibleSuccessors(state, playerId);
    expect(successors.length).toBe(1);
    expect(successors[0]?.entityId).toBe(evictedHeirId);
    expect(successors[0]?.displayName).toBe('Rowan of the Far Chunk');

    // Execute death succession to evictedHeirId
    const deathSucc = succeedToHeir(state, playerId, evictedHeirId, 'death');
    expect(deathSucc.succeeded).toBe(true);
    state = deathSucc.state;

    // Evicted heir AND their owned potion were woken into active state.entities & state.components
    expect(getPlayerEntityId(state)).toBe(evictedHeirId);
    expect(state.entities).toContain(evictedHeirId);
    expect(state.entities).toContain(heirCarriedPotionId);
    expect(state.components.has(heirCarriedPotionId)).toBe(true);

    // Evicted companion inside chunkGrid.evictedChunkEntities had its ControllerLinkComponent reparented to evictedHeirId
    const locatedCompanion = locateEntityInWorld(state, evictedCompanionId);
    expect(locatedCompanion?.bucket).toBe('active_evicted');
    const reparentedLink = locatedCompanion?.components[ComponentType.ControllerLink] as
      | ControllerLinkComponent
      | undefined;
    expect(reparentedLink?.controllerEntityId).toBe(evictedHeirId);

    // Equipped non-heirloom dagger dropped at death tile (5, 5), while `no_drop` intrinsic claw did NOT drop on the map
    const droppedDaggerPos = getComponent(state, equippedMundaneDaggerId, ComponentType.Position) as
      | PositionComponent
      | undefined;
    expect(droppedDaggerPos?.x).toBe(5);
    expect(droppedDaggerPos?.y).toBe(5);
    expect(getComponent(state, intrinsicClawId, ComponentType.Position)).toBeUndefined();

    // 5. NPC experiential ambition discovery (household NPC without pre-seeded AmbitionComponent) & retired ancestor cycle guard
    let secondHeirId: EntityId = 0 as EntityId;
    [state, secondHeirId] = spawnEntity(state, npcTemplateId, 6, 5);
    state = addComponent(state, secondHeirId, {
      type: ComponentType.Identity,
      name: 'Mira the Younger',
      mannerisms: []
    });
    state = addComponent(state, secondHeirId, {
      ...createLifeCycleComponentForActor(state, 'human', { initialStageId: 'adult', initialAgeYears: 20 }),
      parentEntityIds: [evictedHeirId]
    });
    state = addHouseholdMember(state, householdId, secondHeirId);
    state = adjustDirectedSocialAxis(state, evictedHeirId, secondHeirId, 'affinity', 70);
    state = addOrUpdateSocialBond(state, evictedHeirId, secondHeirId, { bondKind: 'child', strength: 80 });

    // Give secondHeirId the legacy sword so their `has_legacy_item` unlockCondition for 'bearer_of_ancestral_relic' is met
    const secondHeirInv = getComponent(state, secondHeirId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, secondHeirId, {
      ...secondHeirInv,
      items: [...secondHeirInv.items, equippedWeaponId]
    });
    state = removeComponent(state, secondHeirId, ComponentType.Ambition);
    expect(getComponent(state, secondHeirId, ComponentType.Ambition)).toBeUndefined();
    state = evaluateAllActorsAmbitions(state);
    expect(getActorAmbitions(state, secondHeirId)?.discoveredAmbitionIds).toContain('bearer_of_ancestral_relic');

    // Now retire evictedHeirId -> succeed to secondHeirId; verify retired evictedHeirId stays in household but is excluded from future listEligibleSuccessors
    const retireSucc = succeedToHeir(state, evictedHeirId, secondHeirId, 'retire');
    expect(retireSucc.succeeded).toBe(true);
    state = retireSucc.state;
    expect(getPlayerEntityId(state)).toBe(secondHeirId);

    const nextGenerationCandidates = listEligibleSuccessors(state, secondHeirId);
    expect(nextGenerationCandidates.some((c) => c.entityId === evictedHeirId)).toBe(false);
    expect(nextGenerationCandidates.some((c) => c.entityId === playerId)).toBe(false);
  });
});

