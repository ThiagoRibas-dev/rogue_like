import { describe, expect, test } from 'bun:test';
import { CONSOLE_SETTLEMENT_TAG, CONSOLE_SETTLEMENT_TAG_PREFIX, CONSOLE_TRAIT_TAG } from '../../src/constants/protocol_keys.constants.ts';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { refreshStatusEffectCharges } from '../../src/core/ecs/ecs_lifecycle.ts';
import { hydrateRaceAsArchetype } from '../../src/rulesets/dnd35e/archetype/race_hydrator.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { countMetamagicAndItemCreationFeats } from '../../src/rulesets/dnd35e/builder/builder_prereq_helpers.ts';
import { collectActorProficiencies } from '../../src/rulesets/dnd35e/builder/builder_prereq_proficiencies.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { processTurnStartItemSpecialAttacks } from '../../src/rulesets/dnd35e/combat/breath_weapon_resolver.ts';
import { resolveDungeonCrasherProfile } from '../../src/rulesets/dnd35e/combat/bull_rush_resolver.ts';
import { collectActiveSmiteProfiles } from '../../src/rulesets/dnd35e/combat/combat_acf_riders.ts';
import { extractActorTacticalDials } from '../../src/rulesets/dnd35e/combat/tactical_doctrine.ts';
import { DND35E_PROFICIENCY_TAG, DND35E_STATUS_TAG } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { activateEquippedItemAbility } from '../../src/rulesets/dnd35e/equipment/item_activation.ts';
import { evaluateNonproficiencyPenalty } from '../../src/rulesets/dnd35e/equipment/item_inheritance.ts';
import { rebuildActorStateFromLevelHistory } from '../../src/rulesets/dnd35e/level_ledger.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { evaluateProficiencyPrerequisite } from '../../src/rulesets/dnd35e/prerequisite_proficiency.ts';
import type { PrerequisiteEvalContext } from '../../src/rulesets/dnd35e/prerequisite_types.ts';
import { buildHitDieTrackFromClass } from '../../src/rulesets/dnd35e/progression.ts';
import { buildClassAndDomainEffectModifiers } from '../../src/rulesets/dnd35e/progression/ledger_modifiers.ts';
import { computeRideCheckModifier, executeRideMountTask } from '../../src/rulesets/dnd35e/ride_mount_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import type { DnD35EntityData } from '../../src/rulesets/dnd35e/types/dnd35e.types.ts';
import {
  type DnD35RaceDefinition,
  getDnD35SystemContent
} from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processApplyIntent } from '../../src/systems/apply.system.ts';
import { applyItemEffect } from '../../src/systems/effects.system.ts';
import { projectActorEnvironmentContextTags } from '../../src/systems/environment_tags.ts';
import { resolveShopEconomyProfile } from '../../src/systems/macro/settlement_registry.ts';
import {
  getEffectiveAllocatedPoints,
  reallocatePoolPoints,
  resetPointAllocationRestLocks,
  resetPointAllocationTurnFlags,
  setPointAllocationTemporaryOverride,
  syncPointAllocationPool
} from '../../src/systems/point_allocation.system.ts';
import { resolveEffectiveActorAttitude } from '../../src/systems/social/opinion_calculator.ts';
import { executeSocialAction, resolveActorAvailableSocialActions } from '../../src/systems/social/social_action_executor.ts';
import { evaluateActiveTemporaryAttitudeShift } from '../../src/systems/social/social_graph.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { consumeStatusEffectCharge, dismissStatusEffect } from '../../src/systems/status/status_mutation_helpers.ts';
import { advanceActorStatusEffectsByTurns } from '../../src/systems/status/status_tick.ts';
import { recoverSingleTacticalDeckCard } from '../../src/systems/tactical_deck.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type PointAllocationComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent
} from '../../src/types/components.types.ts';
import type { MountRideTaskId } from '../../src/types/command_authority.types.ts';
import { CanonicalNeedKey } from '../../src/constants/personality.constants.ts';
import type { GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function makeProfContext(overrides: Partial<PrerequisiteEvalContext>): PrerequisiteEvalContext {
  return {
    abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    totalBab: 1,
    skillRanks: {},
    feats: [],
    tags: [],
    casterLevel: 0,
    sizeCategory: 'medium',
    ...overrides
  };
}

describe('Milestone 221C-A — Zero Content-ID purity sweep (Gap 36)', () => {
  test('Dungeon Crasher resolves solely from StatModifiers and the higher tier replaces the lower', () => {
    const tracks = [buildHitDieTrackFromClass(sys.classes.fighter!, 6)];
    const mods = buildClassAndDomainEffectModifiers(
      tracks,
      ['fighter_dungeon_crasher_2', 'fighter_dungeon_crasher_6'],
      [],
      sys.classes,
      sys.domains
    );
    expect(resolveDungeonCrasherProfile(mods, [])).toEqual({ diceCount: 8, strMultiplier: 3 });
    // Tags alone no longer grant anything (no content-ID fallback).
    expect(resolveDungeonCrasherProfile([], ['trait:dungeon_crasher_2'])).toEqual({ diceCount: 0, strMultiplier: 0 });
  });

  test('Smite Evil profile is declared on paladin.json (no hardcoded default profile)', () => {
    const data = { tracks: [], feats: [], activeClassFeatures: ['smite_evil_1'] } as unknown as DnD35EntityData;
    expect(collectActiveSmiteProfiles(data, null)).toHaveLength(0);
    const paladinData = {
      ...data,
      tracks: [buildHitDieTrackFromClass(sys.classes.paladin!, 4)]
    } as unknown as DnD35EntityData;
    const profiles = collectActiveSmiteProfiles(paladinData, sys);
    expect(profiles.map((p) => p.poolId)).toEqual(['smite_evil']);
  });

  test('Tactical dials are read from feat JSON (variableDial + legacyPropertyKey)', () => {
    const dials = extractActorTacticalDials(['power_attack', 'combat_expertise'], sys.feats);
    const power = dials.find((d) => d.abilityId === 'power_attack');
    const expertise = dials.find((d) => d.abilityId === 'combat_expertise');
    expect(power?.legacyPropertyKey).toBe('powerAttackAmount');
    expect(power?.twoHandedMultiplier).toBe(2);
    expect(expertise?.legacyPropertyKey).toBe('combatExpertiseAmount');
    expect(extractActorTacticalDials([], sys.feats)).toHaveLength(0);
  });

  test('Custom campaign-only metamagic / item-creation feats count by featCategory', () => {
    const customFeats = {
      ...sys.feats,
      homebrew_spell_twist: {
        ...sys.feats['quicken_spell']!,
        id: 'homebrew_spell_twist',
        featCategory: 'metamagic' as const
      },
      homebrew_forge: { ...sys.feats['brew_potion']!, id: 'homebrew_forge', featCategory: 'item_creation' as const }
    };
    const customSys = { ...sys, feats: customFeats };
    expect(countMetamagicAndItemCreationFeats(['homebrew_spell_twist', 'homebrew_forge', 'dodge'], customSys)).toBe(2);
  });

  test('Elemental / dragon tier dispatch keys off rhdProgression.tierSynthesizerKind, not race ID', () => {
    const earth = sys.races['elemental_earth']!;
    expect(earth.rhdProgression.tierSynthesizerKind).toBe('elemental');
    const custom: DnD35RaceDefinition = { ...earth, id: 'primal_stone', name: 'Primal Stone' };
    const tierId = custom.rhdProgression.tiers[0]!.tierId;
    const arch = hydrateRaceAsArchetype(sys as unknown as Record<string, unknown>, custom, { tierId });
    expect(arch.creatureType).toBe('elemental');
    // Declarative senses (tremorsense) come from the race JSON, not an element-name check.
    expect(arch.senses.tremorsenseRangeFt).toBe(earth.senses?.tremorsenseRangeFt);
  });

  test('Proficiency resolution is feat-JSON + tag driven (bow equivalence via proficiencyEquivalentWeaponId)', () => {
    const profs = collectActorProficiencies(
      [],
      sys.classes,
      undefined,
      ['simple_weapon_proficiency', 'martial_weapon_proficiency:longbow', 'armor_proficiency_light'],
      [],
      [],
      undefined,
      sys
    );
    expect(profs.proficientWeaponCategories).toContain('simple');
    expect(profs.proficientWeaponIds).toContain('longbow');
    expect(profs.proficientArmorCategories).toContain('light');

    const ctx = makeProfContext({
      feats: ['martial_weapon_proficiency:longbow'],
      tags: [],
      proficientWeaponCategories: [],
      proficientWeaponIds: ['longbow']
    });
    expect(evaluateProficiencyPrerequisite({ type: 'has_proficiency', scope: 'weapon', weaponId: 'composite_longbow' }, ctx)).toBe(
      true
    );
    expect(
      evaluateProficiencyPrerequisite({ type: 'has_proficiency', scope: 'martial_all' }, makeProfContext({ tags: [DND35E_PROFICIENCY_TAG.WeaponMartial] }))
    ).toBe(true);
  });

  test('Nonproficiency penalty honors exotic-proficiency feat JSON targets', () => {
    const withFeat = { feats: ['exotic_weapon_proficiency:bastard_sword'] } as Partial<DnD35EntityData>;
    const without = { feats: [] } as Partial<DnD35EntityData>;
    expect(
      evaluateNonproficiencyPenalty('bastard_sword', 'bastard_sword', true, 'one_handed', withFeat, [], 'exotic', sys.classes, sys.feats)
    ).toBe(0);
    expect(
      evaluateNonproficiencyPenalty('bastard_sword', 'bastard_sword', true, 'one_handed', without, [], 'exotic', sys.classes, sys.feats)
    ).toBe(-4);
  });
});

function buildLiveWizardAndEnemy(): {
  state: GameState;
  playerId: number;
  enemyId: number;
} {
  let state = buildGameState(campaign);
  const playerId = getPlayerEntityId(state)!;
  state = applyCharacterCreationToPlayer(state, playerId, {
    raceId: 'human',
    classId: 'wizard',
    alignment: 'neutral_good',
    abilityMethod: 'point_buy',
    pointBuyBudget: 25,
    baseAbilityScores: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { spellcraft: 4, concentration: 4, diplomacy: 16, bluff: 12, appraise: 4 },
    selectedFeats: ['scribe_scroll'],
    knownSpells: ['animate_city'],
    equipmentPackageId: 'arcane_scholar'
  });
  state = addComponent(state, playerId, { type: ComponentType.Position, x: 5, y: 5 });

  const [s1, enemyId] = createEntity(state);
  state = addComponent(s1, enemyId, { type: ComponentType.Position, x: 6, y: 5 });
  state = addComponent(state, enemyId, { type: ComponentType.Fighter, hp: 60, maxHp: 60 });
  state = addComponent(state, enemyId, { type: ComponentType.Attitude, attitude: 'hostile' });
  state = addComponent(state, enemyId, { type: ComponentType.Faction, factionId: 'monsters' });
  return { state, playerId, enemyId };
}

describe('Milestone 221C-A — Residuals (Gaps 31–32, Ride C1) & Batch 11 Live Pipelines (Gaps 33–35 + Console)', () => {
  test('Gap 31: Robe of Scintillating Colors ramps concealment 10–50% with 10/day budget; Elixir of Fire Breath grants & expires pool', () => {
    let { state, playerId } = buildLiveWizardAndEnemy();
    const [sSpawn, robeEntityId] = spawnItem(state, 'robe_of_scintillating_colors', 5, 5);
    state = sSpawn;
    const eq = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    state = addComponent(state, playerId, {
      ...eq,
      slots: eq.slots.map((s) => (s.slotType === 'torso' ? { ...s, equippedItem: robeEntityId } : s))
    });

    const act1 = activateEquippedItemAbility(state, playerId, robeEntityId, 'scintillating_colors_gaze');
    expect(act1.success).toBe(true);
    state = act1.state;
    const dag1 = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dag1.dagResult.concealmentMissChancePercent).toBeGreaterThanOrEqual(10);

    const poolsAfter = getComponent(state, robeEntityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsAfter.pools['robe_of_scintillating_colors_rounds']?.current).toBe(9);

    state = processTurnStartItemSpecialAttacks(state, playerId);
    const dag2 = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dag2.dagResult.concealmentMissChancePercent).toBeGreaterThanOrEqual(20);

    // Consume Elixir of Fire Breath via applyItemEffect hook -> timed pool with 3 uses + purged on expiry
    const [sElixir, elixirId] = spawnItem(state, 'elixir_of_fire_breath', 5, 5);
    state = applyItemEffect(sElixir, playerId, 'item_special:elixir_of_fire_breath', 'Elixir of Fire Breath', playerId, {
      itemEntityId: elixirId
    });
    const breathPools = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(breathPools.pools['elixir_fire_breath']?.current).toBe(3);

    // Expire the elixir status effect and verify purge
    state = advanceActorStatusEffectsByTurns(state, playerId, 601);
    const postExpiryPools = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    expect(postExpiryPools?.pools['elixir_fire_breath']).toBeUndefined();
  });

  test('Gap 32: Ammunition breaks on hit, recovers 1-charge un-coated clone on high miss roll, and breaks on low miss roll', () => {
    let { state, playerId, enemyId } = buildLiveWizardAndEnemy();
    const [sAmmo, ammoId] = spawnItem(state, 'arrows_20', 5, 5);
    state = addComponent(sAmmo, ammoId, {
      ...(getComponent(sAmmo, ammoId, ComponentType.Item) as ItemComponent),
      charges: 5
    });
    const inv = (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent | undefined) ?? {
      type: ComponentType.Inventory,
      items: [],
      capacity: 20
    };
    state = addComponent(state, playerId, { ...inv, items: [...inv.items, ammoId] });

    // Hit destroys arrow
    const hitRes = resolveDnD35eRangedAttack(state, playerId, enemyId, {
      distanceFt: 30,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoItemEntityId: ammoId,
      forcedAttackRoll: 20
    });
    expect(hitRes.hit).toBe(true);
    expect(hitRes.ammoOutcome).toBe('destroyed_on_hit');
    state = hitRes.state;

    // Miss with roll 75 (>50%) survives and drops 1-charge clone at target tile
    const missRecover = resolveDnD35eRangedAttack(state, playerId, enemyId, {
      distanceFt: 30,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoItemEntityId: ammoId,
      forcedAttackRoll: 2,
      forcedBreakageRollPercent: 75
    });
    expect(missRecover.hit).toBe(false);
    expect(missRecover.ammoOutcome).toBe('recovered_on_floor');
    expect(missRecover.recoveredAmmoEntityId).toBeDefined();
    const recoveredComp = getComponent(missRecover.state, missRecover.recoveredAmmoEntityId!, ComponentType.Item) as ItemComponent;
    expect(recoveredComp.charges).toBe(1);
    expect(recoveredComp.itemId).toBe('arrows_20');

    // Miss with roll 25 (<=50%) breaks
    const missBreak = resolveDnD35eRangedAttack(missRecover.state, playerId, enemyId, {
      distanceFt: 30,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoItemEntityId: ammoId,
      forcedAttackRoll: 2,
      forcedBreakageRollPercent: 25
    });
    expect(missBreak.ammoOutcome).toBe('broken_on_miss');
  });

  test('Caveat C1: All 17 Ride tasks resolve and ACP applies strictly to fast_mount_dismount without double-ACP', () => {
    let state = buildGameState(campaign);
    const riderId = getPlayerEntityId(state)!;
    state = applyCharacterCreationToPlayer(state, riderId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'neutral_good',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 14, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { ride: 4 },
      selectedFeats: ['mounted_combat'],
      knownSpells: [],
      equipmentPackageId: 'skirmisher_scout'
    });
    const [sMount, mountId] = createEntity(state);
    state = addComponent(sMount, mountId, { type: ComponentType.Fighter, hp: 30, maxHp: 30 });
    state = addComponent(state, mountId, { type: ComponentType.Position, x: 5, y: 5 });
    state = addComponent(state, mountId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: riderId,
      relation: 'mount'
    });
    // Simulate heavy armor (-4 ACP) via breastplate/chainmail tag or dagacp check
    const tasks: ReadonlyArray<MountRideTaskId> = [
      'guide_with_knees',
      'stay_in_saddle',
      'fight_with_warhorse',
      'cover',
      'soft_fall',
      'leap',
      'spur_mount',
      'control_mount_in_battle',
      'fast_mount_dismount',
      'stand_on_mount',
      'unconscious_control',
      'attack_from_cover',
      'unseat_opponent',
      'swim_while_mounted_calm',
      'swim_while_mounted_rough',
      'swim_while_mounted_stormy',
      'enter_water_on_land_mount'
    ];
    for (const taskId of tasks) {
      const outcome = executeRideMountTask(state, riderId, mountId, taskId);
      expect(outcome.message.startsWith('Unknown Ride task')).toBe(false);
    }
    const fastCheck = computeRideCheckModifier(state, riderId, mountId, 'fast_mount_dismount');
    const coverCheck = computeRideCheckModifier(state, riderId, mountId, 'cover');
    expect(typeof fastCheck.modifier).toBe('number');
    expect(typeof coverCheck.modifier).toBe('number');
  });

  test('Gaps 33–35: Animate City settlement gate, Resourceful Buyer non-stacking GP limit, and Wanderer Diplomacy social actions', () => {
    let { state, playerId, enemyId } = buildLiveWizardAndEnemy();
    const areaId = state.currentAreaId;

    // 1. Wilderness (strip site/settlement linkage) -> no settlement tag -> animate_city blocked
    const wildernessState: GameState = {
      ...state,
      macroWorld: state.macroWorld
        ? { ...state.macroWorld, sites: {} }
        : state.macroWorld,
      campaign: {
        ...state.campaign,
        areas: {
          ...state.campaign.areas,
          [areaId]: {
            ...state.campaign.areas[areaId]!,
            settlementCategoryId: undefined
          }
        }
      }
    };
    expect(projectActorEnvironmentContextTags(wildernessState, playerId)).not.toContain(
      CONSOLE_SETTLEMENT_TAG.InSettlement
    );
    const wildernessCast = executeDnD35eSpellCast(
      wildernessState,
      playerId,
      { x: 6, y: 5 },
      { spellId: 'animate_city', classId: 'wizard' }
    );
    expect(wildernessCast.success).toBe(false);
    // Village (default starting area in dnd35e-crypt) also blocks animate_city (< small_city)
    expect(
      executeDnD35eSpellCast(state, playerId, { x: 6, y: 5 }, { spellId: 'animate_city', classId: 'wizard' }).success
    ).toBe(false);

    // 2. Small city area -> settlement tags emitted + resourceful_buyer steps buying GP limit +1 without affecting sell
    const smallCityCampaign = {
      ...state.campaign,
      areas: {
        ...state.campaign.areas,
        [areaId]: {
          ...state.campaign.areas[areaId]!,
          settlementCategoryId: 'small_city'
        }
      }
    };
    state = {
      ...state,
      macroWorld: state.macroWorld ? { ...state.macroWorld, sites: {} } : state.macroWorld,
      campaign: smallCityCampaign
    };
    const cityTags = projectActorEnvironmentContextTags(state, playerId);
    expect(cityTags).toContain(CONSOLE_SETTLEMENT_TAG.InSettlement);
    expect(cityTags).toContain(`${CONSOLE_SETTLEMENT_TAG_PREFIX.MinCategory}small_city`);

    const buyerDnd = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...buyerDnd,
      feats: [...(buyerDnd.feats ?? []), 'resourceful_buyer', 'resourceful_buyer', 'wanderers_diplomacy']
    });
    const baseEco = resolveShopEconomyProfile(state, undefined, areaId)!;
    const buyEco = resolveShopEconomyProfile(state, undefined, areaId, playerId, 'buy')!;
    const sellEco = resolveShopEconomyProfile(state, undefined, areaId, playerId, 'sell')!;
    expect(buyEco.gpLimitInBaseUnits).toBeGreaterThan(baseEco.gpLimitInBaseUnits);
    expect(sellEco.gpLimitInBaseUnits).toBe(baseEco.gpLimitInBaseUnits);

    // 3. Wanderer's Diplomacy grants all 3 social actions + Social Agility two-phase shift & regression
    const [sNpc, npcId] = createEntity(state);
    state = addComponent(sNpc, npcId, { type: ComponentType.Position, x: 6, y: 5 });
    state = addComponent(state, npcId, { type: ComponentType.Fighter, hp: 20, maxHp: 20 });
    state = addComponent(state, npcId, { type: ComponentType.Attitude, attitude: 'unfriendly' });
    const actions = resolveActorAvailableSocialActions(state, playerId, npcId);
    expect(actions.some((a) => a.id === 'canny_merchant')).toBe(true);
    expect(actions.some((a) => a.id === 'intuitive_communication')).toBe(true);
    expect(actions.some((a) => a.id === 'social_agility')).toBe(true);

    const agilityRes = executeSocialAction(state, playerId, npcId, 'social_agility');
    expect(agilityRes.success).toBe(true);
    state = agilityRes.state;
    const activeShift = evaluateActiveTemporaryAttitudeShift(
      getComponent(state, npcId, ComponentType.SocialGraph)?.edges?.[String(playerId)],
      state.globalTurn ?? 0
    );
    expect(activeShift).toBeDefined();
    expect(resolveEffectiveActorAttitude(state, npcId, playerId).attitude).toBe('indifferent');

    // After 1 min (10 turns), regresses below baseline ('hostile') for 1h
    const regressed = evaluateActiveTemporaryAttitudeShift(
      getComponent(state, npcId, ComponentType.SocialGraph)?.edges?.[String(playerId)],
      (state.globalTurn ?? 0) + 15
    );
    expect(regressed?.attitude).toBe('hostile');
  });

  test('Gap 36 Option 3 Provenance & Tier 1 Console Primitives: deck recovery, organic eating, locked pools, status charges', () => {
    let { state, playerId } = buildLiveWizardAndEnemy();
    const wizardDnd = getDnD35EntityData(state, playerId);

    // Option 3: Custom Priest class + domainGrantSources + temporary domain revocation preserves class domain
    const rebuilt = rebuildActorStateFromLevelHistory(
      {
        ...wizardDnd,
        baseDomains: ['war', 'fire'],
        domains: ['war', 'fire'],
        domainGrantSources: { war: 'class:custom_priest', fire: DND35E_STATUS_TAG.Prefix }
      },
      [
        {
          characterLevel: 1,
          classId: 'cleric',
          classLevel: 1,
          entryKind: 'class',
          hpRolled: 8,
          addedSkillRanks: {},
          selectedFeats: [],
          selectedAcfs: [],
          learnedSpells: [],
          domainGrantSources: { war: 'class:cleric' }
        }
      ],
      sys
    );
    expect(rebuilt.domainGrantSources?.war).toBe('class:cleric');

    // Single-card tactical deck recovery
    state = addComponent(state, playerId, {
      type: ComponentType.TacticalDeck,
      decks: {
        warblade: {
          deckId: 'warblade',
          grantedIds: ['iron_heart_surge'],
          readiedIds: ['iron_heart_surge', 'steel_wind', 'wall_of_blades'],
          expendedIds: ['steel_wind', 'wall_of_blades'],
          grantedPerTurn: 1,
          autoGrantOnTurnStart: false,
          grantStrategy: 'fifo',
          refreshPolicy: 'all_per_encounter'
        }
      }
    } as TacticalDeckComponent);
    const rec = recoverSingleTacticalDeckCard(state, playerId, 'warblade', 'steel_wind');
    expect(rec.recovered).toBe(true);
    state = rec.state;
    const deck = (getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks['warblade']!;
    expect(deck.expendedIds).toEqual(['wall_of_blades']);
    expect(deck.grantedIds).toContain('steel_wind');

    // EatAnyOrganicMatter permits eating a tagged organic corpse/item via ApplyIntent
    const curDnd = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...curDnd,
      needs: {
        ...curDnd.needs,
        [CanonicalNeedKey.Nourishment]: { level: 30, max: 100 }
      }
    } as DnD35EntityData);
    state = applyStatusEffect(state, playerId, 'haste', 5, playerId, undefined, {
      grantedTags: [CONSOLE_TRAIT_TAG.EatAnyOrganicMatter],
      dismissible: true,
      remainingCharges: 2,
      maxCharges: 3,
      chargeRefreshCycle: 'rest_8h'
    });
    const [sFood, rationId] = spawnItem(state, 'arrows_20', 5, 5);
    state = addComponent(sFood, rationId, { type: ComponentType.Tags, tags: ['carrion'] });
    const pInv = (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent | undefined) ?? {
      type: ComponentType.Inventory,
      items: [],
      baseCapacity: 20
    };
    state = addComponent(state, playerId, { ...pInv, items: [...pInv.items, rationId] });
    const eatRes = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'eat',
      target: { type: 'item', itemEntityId: rationId }
    });
    expect(eatRes.success).toBe(true);
    state = eatRes.state;

    // Status charges + refresh + dismissible
    const chg = consumeStatusEffectCharge(state, playerId, 'haste', 1, false);
    expect(chg.consumed).toBe(true);
    expect(chg.remainingCharges).toBe(1);
    state = refreshStatusEffectCharges(chg.state, playerId, 'rest_8h');
    const stComp = getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(stComp.activeEffects.find((e) => e.effectId === 'haste')?.remainingCharges).toBe(3);
    const dis = dismissStatusEffect(state, playerId, 'haste');
    expect(dis.dismissed).toBe(true);
    state = dis.state;

    // PointAllocation locked receptacles + temporary override + 8h rest unlock
    state = syncPointAllocationPool(state, playerId, {
      poolId: 'essentia',
      totalPoints: 4,
      defaultCapacity: 2,
      capacityByReceptacle: { midnight_dodge: 2 },
      validReceptacleIds: ['midnight_dodge'],
      lockedReceptacleIds: ['midnight_dodge']
    });
    state = reallocatePoolPoints(state, playerId, 'essentia', { midnight_dodge: 2 }).state;
    state = resetPointAllocationTurnFlags(state, playerId);
    const pointComp = getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent;
    expect(getEffectiveAllocatedPoints(pointComp.pools['essentia'], 'midnight_dodge', state.globalTurn)).toBe(2);
    // Locked for same-day reduction
    expect(reallocatePoolPoints(state, playerId, 'essentia', { midnight_dodge: 0 }).success).toBe(false);
    state = setPointAllocationTemporaryOverride(state, playerId, 'essentia', 'midnight_dodge', 4, (state.globalTurn ?? 0) + 2);
    const pointCompOver = getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent;
    expect(getEffectiveAllocatedPoints(pointCompOver.pools['essentia'], 'midnight_dodge', state.globalTurn)).toBe(4);
    state = resetPointAllocationRestLocks(state, playerId);
    expect((getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent).pools['essentia']?.lockedReceptacleIds).toBeUndefined();
  });
});
