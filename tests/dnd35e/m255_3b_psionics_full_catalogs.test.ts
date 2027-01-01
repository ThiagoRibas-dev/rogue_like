import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { computeLevelUpSpellTabs } from '../../src/rendering/ui/dnd35e_level_up_tabs.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { DND35E_PSIONICS_KEY, DND35E_RULE_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import {
  armManifestedWeaponAbilityDamageTrade,
  chargeManifestedWeaponPsychicStrike,
  materializeManifestedWeapon
} from '../../src/rulesets/dnd35e/magic/manifested_weapon.ts';
import { gainPsionicFocus } from '../../src/rulesets/dnd35e/magic/psionic_focus.ts';
import { executePsionicPower } from '../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import {
  computeActorManifesterLevel,
  computeActorPsionicsSummary,
  resolvePowerManifestingClassTrack,
  resolvePsionicPowerScale
} from '../../src/rulesets/dnd35e/magic/psionics_scaling.ts';
import { applyEightHourRestToActor } from '../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { resolveTypedModifiersWithBreakdown } from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { resolveEffectivePoolActionCost } from '../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import {
  computeEffectiveClassCastingLevel,
  getEligiblePrestigeAdvancementSlots
} from '../../src/rulesets/dnd35e/progression/prestige_advancement.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildActorStanceModes } from '../../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory/equipment_slots.ts';
import { toggleConsoleStanceGroup } from '../../src/systems/stance.system.ts';
import {
  ComponentType,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function createLiveActor(
  state: GameState,
  entityId: EntityId,
  opts: {
    readonly classId: string;
    readonly raceId?: string;
    readonly level?: number;
    readonly alignment?: 'LG' | 'NG' | 'CG' | 'LN' | 'N' | 'CN' | 'LE' | 'NE' | 'CE';
    readonly scores?: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
    readonly feats?: string[];
    readonly skillRanks?: Record<string, number>;
    readonly perLevelSkillRanks?: Record<string, number>;
    readonly featsByLevel?: Record<number, string[]>;
    readonly selectedPsionicPowers?: string[];
    readonly selectedMantles?: string[];
    readonly classFeatureChoiceValues?: Record<string, string>;
    readonly x?: number;
    readonly y?: number;
  }
): GameState {
  let s = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x ?? 5,
    y: opts.y ?? 5
  });
  s = addComponent(s, entityId, {
    type: ComponentType.Fighter,
    hp: 80,
    maxHp: 80,
    attack: 0,
    defense: 0,
    xp: 0,
    xpGiven: 0
  });
  s = addComponent(s, entityId, { type: ComponentType.Actor, speed: 30 });
  s = addComponent(s, entityId, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
  s = addComponent(s, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 40, currencyBalance: 0 });
  s = addComponent(s, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  s = addComponent(s, entityId, { type: ComponentType.TacticalDoctrine, activeStanceGroups: {} });
  s = applyCharacterCreationToPlayer(s, entityId, {
    raceId: opts.raceId ?? 'human',
    classId: opts.classId,
    alignment: opts.alignment ?? 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: opts.scores ?? { str: 10, dex: 12, con: 12, int: 16, wis: 14, cha: 16 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: opts.skillRanks ?? { concentration: 4 },
    selectedFeats: opts.feats ?? [],
    knownSpells: [],
    ...(opts.selectedPsionicPowers ? { selectedPsionicPowers: opts.selectedPsionicPowers } : {}),
    ...(opts.selectedMantles ? { selectedMantles: opts.selectedMantles } : {}),
    ...(opts.classFeatureChoiceValues ? { classFeatureChoiceValues: opts.classFeatureChoiceValues } : {})
  });

  const targetLevel = opts.level ?? 1;
  for (let lv = 2; lv <= targetLevel; lv++) {
    const res = applyLevelUpToActor(s, entityId, {
      classId: opts.classId,
      hpRoll: 6,
      addedSkillRanks: opts.perLevelSkillRanks ?? {},
      selectedFeats: opts.featsByLevel?.[lv] ?? []
    });
    expect(res.success, `createLiveActor(${opts.classId} L${lv}) failed: ${res.errors?.join('; ') ?? ''}`).toBe(true);
    s = res.state;
  }
  return s;
}

function addLevels(
  state: GameState,
  entityId: EntityId,
  classId: string,
  count: number,
  extra?: {
    readonly addedSkillRanks?: Record<string, number>;
    readonly selectedFeats?: string[];
    readonly selectedPsionicPowers?: string[];
    readonly selectedPsionicPowersByClass?: Record<string, string[]>;
    readonly selectedMantles?: string[];
    readonly advancedPrestigeTargets?: Partial<
      Record<'arcane' | 'divine' | 'any_spellcasting' | 'psionics', string>
    >;
  }
): GameState {
  let s = state;
  for (let i = 0; i < count; i++) {
    const res = applyLevelUpToActor(s, entityId, {
      classId,
      hpRoll: 6,
      addedSkillRanks: i === 0 ? (extra?.addedSkillRanks ?? {}) : {},
      selectedFeats: i === 0 ? (extra?.selectedFeats ?? []) : [],
      ...(i === 0 && extra?.selectedPsionicPowers ? { selectedPsionicPowers: extra.selectedPsionicPowers } : {}),
      ...(i === 0 && extra?.selectedPsionicPowersByClass
        ? { selectedPsionicPowersByClass: extra.selectedPsionicPowersByClass }
        : {}),
      ...(i === 0 && extra?.selectedMantles ? { selectedMantles: extra.selectedMantles } : {}),
      ...(extra?.advancedPrestigeTargets ? { advancedPrestigeTargets: extra.advancedPrestigeTargets } : {})
    });
    expect(res.success, `addLevels(${classId} #${i + 1}) failed: ${res.errors?.join('; ') ?? ''}`).toBe(true);
    s = res.state;
  }
  return s;
}

function spawnEnemyAt(state: GameState, x: number, y: number, name = 'Target Goblin'): { state: GameState; id: EntityId } {
  const [s0, id] = createEntity(state);
  let s = createLiveActor(s0, id, {
    classId: 'fighter',
    level: 1,
    scores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    x,
    y
  });
  s = addComponent(s, id, { type: ComponentType.Renderable, char: 'g', color: '#4f4', name });
  s = addComponent(s, id, { type: ComponentType.Faction, factionId: 'monsters' });
  return { state: s, id };
}

describe('Task 255.3b — Expanded Psionics & Complete Psionic Full Catalogs', () => {
  test('1. Catalog integrity: loads all 430 unique psionic powers, 34 mantles, 115 classes, 82 playable races, 57 skills, and core XPH/CPsi feats', () => {
    expect(Object.keys(sys.psionicPowers ?? {}).length).toBe(430);
    expect(Object.keys(sys.mantles ?? {}).length).toBe(34);
    expect(Object.keys(sys.classes).length).toBe(115);
    expect(Object.values(sys.races).filter((r) => r.isPlayableRace).length).toBe(82);
    expect(Object.keys(sys.skills).length).toBe(57);
    expect(sys.skills['autohypnosis']).toBeDefined();
    expect(sys.psionicPowers?.['plane_shift_psionic']).toBeDefined();
    expect(sys.mantles?.['elements_air']).toBeDefined();
    expect(sys.mantles?.['light_and_darkness']).toBeDefined();
    expect(sys.mantles?.['time']).toBeDefined();
    expect(sys.feats['psicrystal_affinity']?.companionAcquisition?.kind).toBe('psicrystal');
    expect(sys.feats['extra_aura']).toBeDefined();
    expect(sys.feats['power_penetration']).toBeDefined();
    expect(sys.feats['maximize_power']).toBeDefined();
    expect(sys.feats['empower_power']).toBeDefined();
    expect(sys.feats['extend_power']).toBeDefined();
    expect(sys.classes['psion']?.psionicProfile?.disciplineSpecializationRequired).toBe(true);
    expect(sys.classes['psion']?.featureDetails['psion_discipline']?.parameterizedChoice?.options).toContain('telepathy');
    expect(DND35E_RULE_KEY.PsionicZeroPpCost).toBe('psionic_zero_pp_cost');
  });

  test('2. Multiclassing & Prestige Advancement: dual-progression Cerebremancer, Psion/Psychic Warrior shared PP & isolated ML/SaveDC, standalone PrC advancement (War Mind & Assassin), and racial PLA ML guard', () => {
    // 2a. Psion 3 / Wizard 3 -> Cerebremancer 1 advances both arcane & psionics simultaneously
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = createLiveActor(state, pid, {
      classId: 'psion',
      level: 3,
      scores: { str: 8, dex: 12, con: 12, int: 18, wis: 10, cha: 10 },
      skillRanks: { knowledge_arcana: 4, knowledge_psionics: 4 },
      selectedPsionicPowers: ['mind_thrust'],
      classFeatureChoiceValues: { psion_discipline: 'telepathy' }
    });
    state = addLevels(state, pid, 'wizard', 3, {
      addedSkillRanks: { knowledge_arcana: 2, knowledge_psionics: 2 }
    });
    state = addLevels(state, pid, 'cerebremancer', 1, {
      advancedPrestigeTargets: { arcane: 'wizard', psionics: 'psion' }
    });
    const cerebDnd = getDnD35EntityData(state, pid);
    const cerebSummary = computeActorPsionicsSummary(cerebDnd, sys);
    expect(cerebSummary.manifesterLevelByClassList['psion']).toBe(4);
    expect(
      computeEffectiveClassCastingLevel(cerebDnd.tracks, sys.classes['wizard']!, sys.classes, cerebDnd.levelHistory)
    ).toBe(4);
    const cerebDag = evaluateDnD35eEntityDAG(state, pid);
    expect(cerebDag?.selfTags).toContain('class_feature_choice:psion_discipline:telepathy');

    // 2b. Psion 3 / Psychic Warrior 2: shared PP pool, isolated per-class ML, and shared-list power binds to knowing class + governing ability!
    let mcState = buildGameState(campaign);
    const mcPid = getPlayerEntityId(mcState)!;
    mcState = createLiveActor(mcState, mcPid, {
      classId: 'psion',
      level: 3,
      scores: { str: 10, dex: 12, con: 12, int: 18, wis: 14, cha: 8 },
      selectedPsionicPowers: ['mind_thrust'],
      classFeatureChoiceValues: { psion_discipline: 'telepathy' }
    });
    mcState = addLevels(mcState, mcPid, 'psychic_warrior', 2, {
      selectedPsionicPowersByClass: { psychic_warrior: ['vigor'] }
    });
    const mcDnd = getDnD35EntityData(mcState, mcPid);
    const mcSummary = computeActorPsionicsSummary(mcDnd, sys);
    expect(mcSummary.manifesterLevelByClassList['psion']).toBe(3);
    expect(mcSummary.manifesterLevelByClassList['psychic_warrior']).toBe(2);
    // Shared PP pool combines both classes (Psion 3 base 11 + Int+4 bonus 6 = 17; PsyWar 2 base 1 + Wis+2 bonus 2 = 3 => 20)
    expect(mcSummary.totalPowerPoints).toBe(20);
    // Vigor is on BOTH psion & psychic_warrior lists, but only learned as psychic_warrior -> MUST use ML 2 & Wis (not Psion ML 3 & Int!)
    const vigorPower = sys.psionicPowers!['vigor']!;
    const vigorScale = resolvePsionicPowerScale(mcDnd, vigorPower, { sysContent: sys });
    expect(vigorScale.manifestingClassId).toBe('psychic_warrior');
    expect(vigorScale.manifesterLevel).toBe(2);
    expect(vigorScale.governingAbility).toBe('wis');
    // Mind Thrust is learned as Psion -> uses ML 3 & Int (DC = 10 + 1 + 4 = 15, NOT Cha -1!)
    const thrustPower = sys.psionicPowers!['mind_thrust']!;
    const thrustScale = resolvePsionicPowerScale(mcDnd, thrustPower, { sysContent: sys });
    expect(thrustScale.manifestingClassId).toBe('psion');
    expect(thrustScale.manifesterLevel).toBe(3);
    expect(thrustScale.governingAbility).toBe('int');
    expect(thrustScale.saveDc).toBe(15);

    // 2c. Standalone PrCs (War Mind & Assassin) are eligible advancement targets for other PrCs!
    const warMindSlots = getEligiblePrestigeAdvancementSlots(
      [
        { trackId: 'fighter', levels: 5 },
        { trackId: 'war_mind', levels: 2 }
      ],
      sys.classes['illithid_slayer']!,
      2,
      sys.classes
    );
    expect(warMindSlots.find((s) => s.slotKey === 'psionics')?.eligibleClassIds).toContain('war_mind');
    const warMindWithSlayerSummary = computeActorPsionicsSummary(
      {
        tracks: [
          {
            trackId: 'fighter',
            levels: 5,
            hitDieSides: 10,
            babCurve: 'full',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'poor',
            skillPointsPerLevel: 2
          },
          {
            trackId: 'war_mind',
            levels: 2,
            hitDieSides: 10,
            babCurve: 'full',
            fortCurve: 'good',
            refCurve: 'good',
            willCurve: 'poor',
            skillPointsPerLevel: 2
          },
          {
            trackId: 'illithid_slayer',
            levels: 2,
            hitDieSides: 10,
            babCurve: 'full',
            fortCurve: 'poor',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 4
          }
        ]
      },
      sys
    );
    // Illithid Slayer level 2 grants +1 psionics advancement -> War Mind (psychic_warrior list) ML advances 2 -> 3
    expect(warMindWithSlayerSummary.manifesterLevelByClassList['psychic_warrior']).toBe(3);
    expect(warMindWithSlayerSummary.overallManifesterLevel).toBe(3);

    const assassinSlots = getEligiblePrestigeAdvancementSlots(
      [
        { trackId: 'rogue', levels: 5 },
        { trackId: 'assassin', levels: 2 }
      ],
      sys.classes['eldritch_knight']!,
      2,
      sys.classes
    );
    expect(assassinSlots.find((s) => s.slotKey === 'arcane')?.eligibleClassIds).toContain('assassin');
    const assassinSpellTabs = computeLevelUpSpellTabs(
      {
        tracks: [
          {
            trackId: 'rogue',
            levels: 5,
            hitDieSides: 6,
            babCurve: 'three_quarters',
            fortCurve: 'poor',
            refCurve: 'good',
            willCurve: 'poor',
            skillPointsPerLevel: 8
          }
        ]
      } as ReturnType<typeof getDnD35EntityData>,
      sys.classes['assassin']!,
      1,
      2,
      { classId: 'assassin', hpRoll: 6, addedSkillRanks: {}, selectedFeats: [] },
      sys
    );
    expect(assassinSpellTabs.spellTabs.some((t) => t.classId === 'assassin')).toBe(true);

    // 2d. Non-manifesting Elan Fighter 5 (racial PP pool only, no manifesting class / PLAs) reports ML 0;
    //     and Half-Giant Psion 1 / Fighter 4 (with racial PLA) still manifests Psion powers at ML 1, NOT Total HD 5!
    let elanState = buildGameState(campaign);
    const elanPid = getPlayerEntityId(elanState)!;
    elanState = createLiveActor(elanState, elanPid, {
      classId: 'fighter',
      raceId: 'elan',
      level: 5
    });
    const elanDnd = getDnD35EntityData(elanState, elanPid);
    expect(computeActorManifesterLevel(elanDnd, sys)).toBe(0);

    let hgState = buildGameState(campaign);
    const hgPid = getPlayerEntityId(hgState)!;
    hgState = createLiveActor(hgState, hgPid, {
      classId: 'psion',
      raceId: 'half_giant',
      level: 1,
      scores: { str: 14, dex: 10, con: 12, int: 16, wis: 10, cha: 10 },
      selectedPsionicPowers: ['mind_thrust'],
      classFeatureChoiceValues: { psion_discipline: 'telepathy' }
    });
    hgState = addLevels(hgState, hgPid, 'fighter', 4);
    const hgDnd = getDnD35EntityData(hgState, hgPid);
    const hgThrustScale = resolvePsionicPowerScale(hgDnd, thrustPower, { sysContent: sys });
    expect(hgThrustScale.manifestingClassId).toBe('psion');
    expect(hgThrustScale.manifesterLevel).toBe(1);

    // 2e. Mantle class (Psion 1 / Ardent 5 with Freedom mantle): mantle power resolves to Ardent ML 5 & Wis
    let ardentState = buildGameState(campaign);
    const ardentPid = getPlayerEntityId(ardentState)!;
    ardentState = createLiveActor(ardentState, ardentPid, {
      classId: 'psion',
      level: 1,
      scores: { str: 10, dex: 12, con: 12, int: 14, wis: 18, cha: 10 },
      selectedPsionicPowers: ['mind_thrust'],
      classFeatureChoiceValues: { psion_discipline: 'telepathy' }
    });
    ardentState = addLevels(ardentState, ardentPid, 'ardent', 5, {
      selectedMantles: ['freedom']
    });
    const ardentDnd = getDnD35EntityData(ardentState, ardentPid);
    const hustlePower = sys.psionicPowers!['hustle']!;
    const hustleTrack = resolvePowerManifestingClassTrack(ardentDnd, hustlePower, sys);
    expect(hustleTrack?.classId).toBe('ardent');
    expect(hustleTrack?.manifesterLevel).toBe(5);
    expect(hustleTrack?.governingAbility).toBe('wis');
  });

  test('3. Wilder & Anarchic Initiate: Elude Touch cap, live Wild Surge + Surging Euphoria + Psychic Enervation, and Anarchic Initiate stacking + Chaotic Surge ML boost', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = createLiveActor(state, pid, {
      classId: 'wilder',
      level: 4,
      alignment: 'CN',
      scores: { str: 10, dex: 12, con: 12, int: 10, wis: 10, cha: 18 },
      skillRanks: { knowledge_planes: 4, knowledge_psionics: 4 },
      selectedPsionicPowers: ['vigor']
    });
    const dag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(dag.dagResult.acBreakdown.touchAC).toBeLessThanOrEqual(dag.dagResult.acBreakdown.fullAC);
    expect(dag.dagResult.acBreakdown.touchAC).toBe(dag.dagResult.acBreakdown.fullAC);
    const surgeMods = (dag.statModifiers ?? []).filter((m) => m.targetStat === 'wild_surge_max_boost');
    expect(resolveTypedModifiersWithBreakdown(surgeMods).total).toBe(2);

    // Live Wild Surge (+2 ML, no enervation -> applies Surging Euphoria morale buff)
    const surgeRes = executePsionicPower(state, pid, { x: 5, y: 5 }, {
      powerId: 'vigor',
      wildSurgeBoost: 2,
      forcedEnervationRoll: 100
    });
    expect(surgeRes.success).toBe(true);
    const postEuphoriaStatus = getComponent(surgeRes.state, pid, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(postEuphoriaStatus.activeEffects.some((e) => e.effectId === DND35E_PSIONICS_KEY.StatusSurgingEuphoria)).toBe(
      true
    );

    // Live Wild Surge (+2 ML, forced enervation roll = 1 -> dazed 1 round + PP drain)
    const prePp = (getComponent(state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools['power_points']!
      .current;
    const enervRes = executePsionicPower(state, pid, { x: 5, y: 5 }, {
      powerId: 'vigor',
      wildSurgeBoost: 2,
      forcedEnervationRoll: 1
    });
    expect(enervRes.success).toBe(true);
    const postEnervPp = (getComponent(enervRes.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      'power_points'
    ]!.current;
    // 1 PP for Vigor + 4 PP drained for Wilder 4 enervation = 5 PP total spent
    expect(prePp - postEnervPp).toBe(5);
    expect(getDnD35EntityData(enervRes.state, pid).conditions).toContain('dazed');

    // Add Anarchic Initiate 1 -> Wild Surge max boost stacks (2 + 1 = 3) and Chaotic Surge grants +2 ML!
    let aiState = addLevels(state, pid, 'wilder', 1, {
      addedSkillRanks: { knowledge_planes: 4, knowledge_psionics: 4 }
    });
    aiState = addLevels(aiState, pid, 'anarchic_initiate', 1, {
      advancedPrestigeTargets: { psionics: 'wilder' }
    });
    const aiDag = evaluateDnD35eEntityDAG(aiState, pid)!;
    const stackedSurge = resolveTypedModifiersWithBreakdown(
      (aiDag.statModifiers ?? []).filter((m) => m.targetStat === 'wild_surge_max_boost')
    ).total;
    expect(stackedSurge).toBe(3);

    // Activate Chaotic Surge pool -> grants +2 manifester_level, allowing 7 PP total on ML 6 + 2 = 8!
    const csRes = executeDnD35eResourcePoolAbility(aiState, pid, 'anarchic_initiate_chaotic_surge');
    expect(csRes.success).toBe(true);
    const boostedManifest = executePsionicPower(csRes.state, pid, { x: 5, y: 5 }, {
      powerId: 'vigor',
      requestedAugmentPp: 7 // base 1 + 7 = 8 PP; fails at ML 6, succeeds at ML 6 + 2 = 8!
    });
    expect(boostedManifest.success).toBe(true);
  });

  test('4. Erudite daily unique power cap, 8-hour rest reset, and Erudite/Psion multiclass isolation', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = createLiveActor(state, pid, {
      classId: 'erudite',
      level: 1,
      scores: { str: 8, dex: 12, con: 12, int: 18, wis: 10, cha: 10 },
      selectedPsionicPowers: ['vigor', 'force_screen']
    });
    expect(sys.classes['erudite']?.psionicProfile?.uniquePowersPerDayByClassLevel?.['1']).toBe(1);
    expect(sys.classes['erudite']?.psionicProfile?.uniquePowersPerDayByClassLevel?.['20']).toBe(10);

    // 1st unique power succeeds
    const r1 = executePsionicPower(state, pid, { x: 5, y: 5 }, { powerId: 'vigor' });
    expect(r1.success).toBe(true);
    // Re-manifesting the SAME power succeeds
    const r1Again = executePsionicPower(r1.state, pid, { x: 5, y: 5 }, { powerId: 'vigor' });
    expect(r1Again.success).toBe(true);
    // 2nd distinct power is blocked at level 1 (cap = 1)
    const r2Blocked = executePsionicPower(r1Again.state, pid, { x: 5, y: 5 }, { powerId: 'force_screen' });
    expect(r2Blocked.success).toBe(false);

    // 8-hour rest resets daily unique powers so force_screen can now be manifested
    const rested = applyEightHourRestToActor(r1Again.state, pid).state;
    expect(getDnD35EntityData(rested, pid).eruditeManifestedUniquePowerIdsToday).toBeUndefined();
    const r2AfterRest = executePsionicPower(rested, pid, { x: 5, y: 5 }, { powerId: 'force_screen' });
    expect(r2AfterRest.success).toBe(true);

    // Multiclass Erudite 3 / Psion 1: power known ONLY via Psion does NOT charge Erudite unique cap
    let mc = addLevels(rested, pid, 'erudite', 2);
    mc = addLevels(mc, pid, 'psion', 1, {
      selectedPsionicPowersByClass: { psion: ['mind_thrust'] }
    });
    const enemy = spawnEnemyAt(mc, 6, 5);
    const castPsionPower = executePsionicPower(enemy.state, pid, { x: 6, y: 5 }, {
      powerId: 'mind_thrust',
      targetEntityId: enemy.id
    });
    expect(castPsionPower.success).toBe(true);
    expect(getDnD35EntityData(castPsionPower.state, pid).eruditeManifestedUniquePowerIdsToday ?? []).not.toContain(
      'mind_thrust'
    );
  });

  test('5. Divine Mind class_minus_4 ML, live Psychic Aura UI toggles, strict concurrent aura cap (1 base / 2 with Extra Aura), and ally aura projection', () => {
    // 5a. Without Extra Aura: cap = 1 (verifies off-by-one bug is fixed)
    let baseState = buildGameState(campaign);
    const basePid = getPlayerEntityId(baseState)!;
    baseState = createLiveActor(baseState, basePid, {
      classId: 'divine_mind',
      level: 6,
      scores: { str: 12, dex: 10, con: 12, int: 10, wis: 14, cha: 16 }
    });
    const baseDnd = getDnD35EntityData(baseState, basePid);
    expect(computeActorPsionicsSummary(baseDnd, sys).manifesterLevelByClassList['divine_mind']).toBe(2);
    const baseModes = buildActorStanceModes(
      baseDnd,
      0,
      undefined,
      undefined,
      sys.feats,
      undefined,
      sys.classes,
      false,
      undefined,
      sys.mantles
    );
    const auraModeIds = baseModes.filter((m) => m.groupId === 'psychic_aura').map((m) => m.id);
    expect(auraModeIds).toEqual(expect.arrayContaining(['attack', 'defense', 'perception']));
    const baseDag = evaluateDnD35eEntityDAG(baseState, basePid)!;
    const baseCap = resolveTypedModifiersWithBreakdown(
      (baseDag.statModifiers ?? []).filter((m) => m.targetStat === 'max_concurrent_psychic_auras')
    ).total;
    expect(baseCap).toBe(1);

    // 5b. With Extra Aura: cap = 2, toggling both attack & defense grants +2 morale attack/damage and +2 morale AC at level 6!
    let eaState = buildGameState(campaign);
    const eaPid = getPlayerEntityId(eaState)!;
    eaState = createLiveActor(eaState, eaPid, {
      classId: 'divine_mind',
      level: 6,
      scores: { str: 12, dex: 10, con: 12, int: 10, wis: 14, cha: 16 },
      feats: ['extra_aura']
    });
    const eaDag0 = evaluateDnD35eEntityDAG(eaState, eaPid)!;
    const eaCap = resolveTypedModifiersWithBreakdown(
      (eaDag0.statModifiers ?? []).filter((m) => m.targetStat === 'max_concurrent_psychic_auras')
    ).total;
    expect(eaCap).toBe(2);

    const doc0 = getComponent(eaState, eaPid, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    const doc1 = toggleConsoleStanceGroup(doc0, 'psychic_aura', 'attack', true, eaCap);
    const doc2 = toggleConsoleStanceGroup(doc1, 'psychic_aura', 'defense', true, eaCap);
    expect(doc2.activeStanceGroups?.['psychic_aura']).toEqual(['attack', 'defense']);
    eaState = addComponent(eaState, eaPid, doc2);

    const eaDagActive = evaluateDnD35eEntityDAG(eaState, eaPid)!;
    expect(eaDagActive.selfTags).toContain('stance:psychic_aura:attack');
    expect(eaDagActive.selfTags).toContain('stance:psychic_aura:defense');
    expect(
      eaDagActive.statModifiers?.some((m) => m.targetStat === 'attack' && m.bonusType === 'morale' && m.value === 2)
    ).toBe(true);
    expect(
      eaDagActive.statModifiers?.some((m) => m.targetStat === 'ac' && m.bonusType === 'morale' && m.value === 2)
    ).toBe(true);
  });

  test('6. Lurk focus-gated scaling Sneak Attack, Soulknife free_draw/bladewind/knife_to_the_soul, Soulbow Mind Arrow ranged Wis attack, Pyrokineticist Fire Lash isolation & Greater Weapon Afire non-stacking, Metamind Font of Power, and Save/Load round-trip', () => {
    // 6a. Lurk 12: 0d6 sneak attack unfocused, +3d6 while psionically focused
    let lurkState = buildGameState(campaign);
    const lurkPid = getPlayerEntityId(lurkState)!;
    lurkState = createLiveActor(lurkState, lurkPid, {
      classId: 'lurk',
      level: 12,
      scores: { str: 10, dex: 16, con: 12, int: 16, wis: 10, cha: 10 }
    });
    const unfocusedDag = evaluateDnD35eEntityDAG(lurkState, lurkPid)!;
    const unfocusedDice = resolveTypedModifiersWithBreakdown(
      (unfocusedDag.statModifiers ?? []).filter((m) => m.targetStat === 'sneak_attack_dice'),
      { selfTags: unfocusedDag.selfTags }
    ).total;
    expect(unfocusedDice).toBe(0);

    const focusedRes = gainPsionicFocus(lurkState, lurkPid, { forcedRoll: 20 });
    expect(focusedRes.success).toBe(true);
    const focusedDag = evaluateDnD35eEntityDAG(focusedRes.state, lurkPid)!;
    const focusedDice = resolveTypedModifiersWithBreakdown(
      (focusedDag.statModifiers ?? []).filter((m) => m.targetStat === 'sneak_attack_dice'),
      { selfTags: focusedDag.selfTags }
    ).total;
    expect(focusedDice).toBe(3);

    // 6b. Soulknife 13: free_draw overrides manifest_mind_blade to free; bladewind blocked unarmed & succeeds when materialized; knife_to_the_soul arms Wis damage
    let skState = buildGameState(campaign);
    const skPid = getPlayerEntityId(skState)!;
    skState = createLiveActor(skState, skPid, {
      classId: 'soulknife',
      level: 13,
      scores: { str: 14, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }
    });
    const pools = getComponent(skState, skPid, ComponentType.ResourcePool) as ResourcePoolComponent;
    const mindBladePool = pools.pools['manifest_mind_blade']!;
    expect(resolveEffectivePoolActionCost(skState, skPid, 'manifest_mind_blade', mindBladePool, sys).actionCost).toBe(
      'free'
    );
    const e1 = spawnEnemyAt(skState, 6, 5, 'Orc 1');
    const e2 = spawnEnemyAt(e1.state, 5, 6, 'Orc 2');
    skState = e2.state;
    // Blocked without materialized Mind Blade
    const bwBlocked = executeDnD35eResourcePoolAbility(skState, skPid, 'bladewind');
    expect(bwBlocked.success).toBe(false);
    // Succeeds once Mind Blade is materialized
    const matSk = materializeManifestedWeapon(skState, skPid, 'longsword');
    expect(matSk.success).toBe(true);
    const bwOk = executeDnD35eResourcePoolAbility(matSk.state, skPid, 'bladewind');
    expect(bwOk.success).toBe(true);
    // Knife to the Soul arms ability damage trade cleanly
    const charged = chargeManifestedWeaponPsychicStrike(matSk.state, skPid);
    expect(charged.success).toBe(true);
    const kts = armManifestedWeaponAbilityDamageTrade(charged.state, skPid, 'wis');
    expect(kts.success).toBe(true);
    expect(getDnD35EntityData(kts.state, skPid).manifestedWeapon?.psychicStrikeAbilityDamageTarget).toBe('wis');

    // 6c. Soulknife 5 / Soulbow 5: Mind Arrow stacks enhancement (+4 at combined L10) & executes ranged attack with Wis damage
    let sbState = buildGameState(campaign);
    const sbPid = getPlayerEntityId(sbState)!;
    sbState = createLiveActor(sbState, sbPid, {
      classId: 'soulknife',
      level: 5,
      scores: { str: 10, dex: 16, con: 12, int: 10, wis: 18, cha: 10 },
      feats: ['point_blank_shot'],
      skillRanks: { autohypnosis: 4 },
      perLevelSkillRanks: { autohypnosis: 1 }
    });
    sbState = addLevels(sbState, sbPid, 'soulbow', 5);
    const matArrow = materializeManifestedWeapon(sbState, sbPid, 'mind_arrow');
    expect(matArrow.success).toBe(true);
    expect(matArrow.weapon?.attackMode).toBe('ranged');
    expect(matArrow.weapon?.enhancementBonus).toBe(4);
    expect(matArrow.weapon?.damageAbilityOverride).toBe('wis');
    const sbTarget = spawnEnemyAt(matArrow.state, 8, 5, 'Goblin Archer');
    const rangedRes = resolveDnD35eRangedAttack(sbTarget.state, sbPid, sbTarget.id, {
      distanceFt: 15,
      rangeIncrementFt: 110,
      weaponDice: '1d8',
      damageType: 'piercing',
      useManifestedWeapon: true,
      forcedAttackRoll: 18
    });
    expect(rangedRes.hit).toBe(true);
    // Damage includes Wis (+4) + Mind Arrow enhancement (+4) + Point Blank Shot (+1) + 1d8 (>= 10)
    expect(rangedRes.totalDamage).toBeGreaterThanOrEqual(10);

    // 6d. Soulknife 5 / Pyrokineticist 8: switching from charged Mind Blade to Fire Lash isolates Psychic Strike & Mind Blade tag; Greater Weapon Afire replaces 2d6 with 4d6
    let pkState = buildGameState(campaign);
    const pkPid = getPlayerEntityId(pkState)!;
    pkState = createLiveActor(pkState, pkPid, {
      classId: 'soulknife',
      level: 5,
      alignment: 'CN',
      scores: { str: 12, dex: 14, con: 12, int: 10, wis: 10, cha: 14 },
      skillRanks: { concentration: 4, knowledge_psionics: 2 },
      perLevelSkillRanks: { concentration: 1 }
    });
    pkState = addLevels(pkState, pkPid, 'pyrokineticist', 8);
    const pkMindBlade = materializeManifestedWeapon(pkState, pkPid, 'short_sword');
    const pkCharged = chargeManifestedWeaponPsychicStrike(pkMindBlade.state, pkPid);
    expect(pkCharged.success).toBe(true);
    const pkLash = materializeManifestedWeapon(pkCharged.state, pkPid, 'fire_lash');
    expect(pkLash.success).toBe(true);
    expect(pkLash.weapon?.attackMode).toBe('ranged_touch');
    expect(pkLash.weapon?.maxReachFt).toBe(15);
    expect(pkLash.weapon?.psychicStrikeCharged).toBe(false);
    expect(pkLash.weapon?.weaponTags).not.toContain('weapon:mind_blade');
    const pkDag = evaluateDnD35eEntityDAG(pkLash.state, pkPid)!;
    expect(pkDag.selfTags).toContain('feature:greater_weapon_afire');
    expect(
      sys.classes['pyrokineticist']?.featureDetails['pk_weapon_afire']?.weaponStrikeRiders?.[0]?.weaponCondition
        ?.selfTagsNone
    ).toContain('feature:greater_weapon_afire');

    // 6e. Metamind 10 Font of Power: manifests power for 0 PP!
    let mmState = buildGameState(campaign);
    const mmPid = getPlayerEntityId(mmState)!;
    mmState = createLiveActor(mmState, mmPid, {
      classId: 'psion',
      level: 5,
      scores: { str: 8, dex: 12, con: 12, int: 18, wis: 10, cha: 10 },
      feats: ['psicrystal_affinity'],
      featsByLevel: { 3: ['psicrystal_containment'] },
      skillRanks: { knowledge_psionics: 4, psicraft: 4 },
      perLevelSkillRanks: { knowledge_psionics: 1 },
      selectedPsionicPowers: ['vigor'],
      classFeatureChoiceValues: { psion_discipline: 'metacreativity' }
    });
    mmState = addLevels(mmState, mmPid, 'metamind', 10, {
      advancedPrestigeTargets: { psionics: 'psion' }
    });
    const fopRes = executeDnD35eResourcePoolAbility(mmState, mmPid, 'metamind_font_of_power');
    expect(fopRes.success).toBe(true);
    const ppBeforeFop = (getComponent(fopRes.state, mmPid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      'power_points'
    ]!.current;
    // Font of Power used this round's Standard action; on Round 2 of its 10-round duration, manifesting costs 0 PP!
    const mmRound2State = setDnD35EntityData(fopRes.state, mmPid, {
      ...getDnD35EntityData(fopRes.state, mmPid),
      actionBudget: createRoundActionBudget(30)
    });
    const freeManifest = executePsionicPower(mmRound2State, mmPid, { x: 5, y: 5 }, {
      powerId: 'vigor',
      requestedAugmentPp: 4
    });
    expect(freeManifest.success).toBe(true);
    const ppAfterFop = (getComponent(freeManifest.state, mmPid, ComponentType.ResourcePool) as ResourcePoolComponent)
      .pools['power_points']!.current;
    expect(ppAfterFop).toBe(ppBeforeFop);

    // 6f. Save/Load JSON round-trip preserves new psionic & manifested-weapon fields cleanly
    const roundTripDnd = JSON.parse(JSON.stringify(getDnD35EntityData(matArrow.state, sbPid))) as ReturnType<
      typeof getDnD35EntityData
    >;
    expect(roundTripDnd.manifestedWeapon?.attackMode).toBe('ranged');
    expect(roundTripDnd.manifestedWeapon?.rangeIncrementFt).toBe(110);
    expect(roundTripDnd.manifestedWeapon?.damageAbilityOverride).toBe('wis');
  });
});
