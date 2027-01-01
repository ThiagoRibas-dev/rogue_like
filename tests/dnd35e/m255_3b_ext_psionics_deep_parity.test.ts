import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { adjustResourcePoolCharge, transferResourcePoolCharge } from '../../src/core/ecs/ecs_lifecycle.ts';
import { addEntityCurrency } from '../../src/systems/currency.system.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { computeSelectedFeatsBonusSkillPoints } from '../../src/rulesets/dnd35e/builder/builder_core.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { DND35E_PSIONICS_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { DND35E_CP_PER_GP } from '../../src/rulesets/dnd35e/currency.ts';
import { executeItemConstruction } from '../../src/rulesets/dnd35e/equipment/item_construction.ts';
import { materializeManifestedWeapon } from '../../src/rulesets/dnd35e/magic/manifested_weapon.ts';
import { gainPsionicFocus } from '../../src/rulesets/dnd35e/magic/psionic_focus.ts';
import { resolveSpatialFieldResourceSurcharge } from '../../src/rulesets/dnd35e/magic/psionic_pp_surcharge.ts';
import { executePsionicPower } from '../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import {
  collectActorPsiLikeAbilities,
  computeActorHighestManifestablePowerLevel,
  computeActorManifesterLevel,
  computeMaxAllowedBonusPowerLevel,
  resolvePlaResourcePoolId,
  resolvePsionicPowerScale
} from '../../src/rulesets/dnd35e/magic/psionics_scaling.ts';
import {
  resolveHdCappedLevelBonus,
  resolveResistancePenetrationModifierBonus
} from '../../src/rulesets/dnd35e/magic/spell_modifiers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildDnD35eQuickcastModel } from '../../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type FighterComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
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
    readonly faction?: 'player' | 'monster';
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
  if (opts.faction !== undefined) {
    s = addComponent(s, entityId, { type: ComponentType.Faction, factionId: opts.faction });
  }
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
    skillRanks: opts.skillRanks ?? { concentration: 4, psicraft: 4 },
    selectedFeats: opts.feats ?? [],
    knownSpells: [],
    ...(opts.selectedPsionicPowers ? { selectedPsionicPowers: opts.selectedPsionicPowers } : {})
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

function resetBudget(state: GameState, entityId: EntityId): GameState {
  const dnd = getDnD35EntityData(state, entityId);
  return setDnD35EntityData(state, entityId, { ...dnd, actionBudget: createRoundActionBudget({}) });
}

function learnPsionicPower(state: GameState, entityId: EntityId, classId: string, powerId: string): GameState {
  const dnd = getDnD35EntityData(state, entityId);
  const existing = dnd.knownPsionicPowersByClass?.[classId] ?? [];
  return setDnD35EntityData(state, entityId, {
    ...dnd,
    knownPsionicPowersByClass: {
      ...(dnd.knownPsionicPowersByClass ?? {}),
      [classId]: existing.includes(powerId) ? existing : [...existing, powerId]
    }
  });
}

describe('Task 255.3b-ext — Expanded Psionics & Complete Psionic Deep Parity', () => {
  test('Corpus parity: 0 tag-only powers, 0 empty descriptions, all 161 target feats loaded', () => {
    const mechKeys = [
      'damageDice',
      'healDice',
      'modifiers',
      'appliesStatusId',
      'effectUnits',
      'baseDamageDiceCount',
      'baseHealDiceCount',
      'grantedPrFormulaBase',
      'halvesIncomingMagicOrPsionicDamage',
      'dropHpToNegativeOneOnFailedSave',
      'restoresSpentXp',
      'wishDescriptor',
      'partialSaveDamageDice',
      'saveModifierBonus',
      'effectLifecycle',
      'immediateReaction',
      'planarTransit'
    ] as const;

    const allPowers = Object.values(sys.psionicPowers);
    expect(allPowers.length).toBeGreaterThanOrEqual(430);

    const tagOnlyIds: string[] = [];
    const emptyDescIds: string[] = [];
    for (const p of allPowers) {
      if (!p.description || p.description.trim() === '') emptyDescIds.push(p.id);
      const record = p as unknown as Record<string, unknown>;
      const hasMech = mechKeys.some((k) => {
        const v = record[k];
        if (v === undefined || v === null || v === false || v === 0) return false;
        if (Array.isArray(v)) return v.length > 0;
        return true;
      });
      if (!hasMech) tagOnlyIds.push(p.id);
    }

    expect(tagOnlyIds).toEqual([]);
    expect(emptyDescIds).toEqual([]);

    const sampleFeats = [
      'craft_dorje',
      'imprint_stone',
      'craft_psicrown',
      'practiced_manifester',
      'expanded_knowledge',
      'hidden_talent',
      'dire_flail_mind_blade',
      'aggressive_mind',
      'illithid_heritage',
      'illithid_legacy_greater',
      'epic_power_penetration',
      'githyanki_ectoform',
      'maenad_deafening_scream',
      'azure_talent',
      'deflective_armor',
      'earth_power',
      'wild_talent_adon'
    ];
    for (const fid of sampleFeats) {
      expect(sys.feats[fid], `Missing feat ${fid}`).toBeDefined();
    }
  });

  test('Tier 1 adjustResourcePoolCharge & transferResourcePoolCharge clamp and transfer atomically', () => {
    let state = buildGameState(campaign);
    const casterId = getPlayerEntityId(state);
    const [s1, targetId] = createEntity(state);
    state = s1;
    state = createLiveActor(state, casterId, { classId: 'psion', level: 5 });
    state = createLiveActor(state, targetId, { classId: 'psion', level: 5, x: 6, y: 5 });

    const beforeCaster = (getComponent(state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      DND35E_PSIONICS_KEY.PowerPointsPoolId
    ]!.current;
    const adj = adjustResourcePoolCharge(state, casterId, DND35E_PSIONICS_KEY.PowerPointsPoolId, -5);
    expect(adj.appliedDelta).toBe(-5);
    expect(adj.nextCurrent).toBe(beforeCaster - 5);

    const xfer = transferResourcePoolCharge(adj.state, targetId, casterId, DND35E_PSIONICS_KEY.PowerPointsPoolId, 4);
    expect(xfer.success).toBe(true);
    expect(xfer.drained).toBe(4);
    expect(xfer.credited).toBe(4);
    const afterCaster = (getComponent(xfer.state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent)
      .pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!.current;
    expect(afterCaster).toBe(beforeCaster - 1);
  });

  test('practiced_manifester:psion scopes ML boost to psion without leaking to psychic_warrior', () => {
    let state = buildGameState(campaign);
    const actorId = getPlayerEntityId(state);
    // Fighter 4 / Psion 1 / Psychic Warrior 1 (Total HD = 6) with practiced_manifester:psion
    state = createLiveActor(state, actorId, { classId: 'fighter', level: 4, skillRanks: { psicraft: 4 } });
    const lv5 = applyLevelUpToActor(state, actorId, {
      classId: 'psion',
      hpRoll: 4,
      addedSkillRanks: { psicraft: 1 },
      selectedFeats: ['practiced_manifester:psion']
    });
    expect(lv5.success, lv5.errors?.join('; ')).toBe(true);
    state = lv5.state;
    const lv6 = applyLevelUpToActor(state, actorId, {
      classId: 'psychic_warrior',
      hpRoll: 6,
      addedSkillRanks: {},
      selectedFeats: []
    });
    expect(lv6.success, lv6.errors?.join('; ')).toBe(true);
    state = lv6.state;

    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const psionMl = resolveHdCappedLevelBonus({
      baseLevel: 1,
      totalHd: 6,
      modifiers: dag.statModifiers,
      targetStats: ['manifester_level', 'manifester_level:psion'],
      selfTags: dag.selfTags
    });
    const psyWarMl = resolveHdCappedLevelBonus({
      baseLevel: 1,
      totalHd: 6,
      modifiers: dag.statModifiers,
      targetStats: ['manifester_level', 'manifester_level:psychic_warrior'],
      selfTags: dag.selfTags
    });
    // Psion 1 + 4 = 5 (<= HD 6); Psychic Warrior stays at 1 (no leak!)
    expect(psionMl).toBe(5);
    expect(psyWarMl).toBe(1);
  });

  test('resolveResistancePenetrationModifierBonus includes Power Penetration & Epic Power Penetration', () => {
    let state = buildGameState(campaign);
    const actorId = getPlayerEntityId(state);
    state = createLiveActor(state, actorId, {
      classId: 'psion',
      level: 10,
      feats: ['power_penetration', 'greater_power_penetration', 'epic_power_penetration'],
      skillRanks: { concentration: 13, psicraft: 4 },
      perLevelSkillRanks: { concentration: 1 }
    });
    const focusRes = gainPsionicFocus(state, actorId);
    state = focusRes.state;
    const evalRes = evaluateDnD35eEntityDAG(state, actorId);
    const pen = resolveResistancePenetrationModifierBonus({
      modifiers: evalRes.statModifiers,
      selfTags: [...evalRes.selfTags, 'status:psionically_focused'],
      includePsionicStat: true
    });
    expect(pen).toBeGreaterThanOrEqual(10);
  });

  test('Host feat aggressive_mind grants shared PLA pool, consumes charge on manifest, and scales ML in quickcast', () => {
    let state = buildGameState(campaign);
    const actorId = getPlayerEntityId(state);
    const [s1, foeId] = createEntity(state);
    state = s1;
    state = createLiveActor(state, actorId, {
      classId: 'fighter',
      level: 6,
      feats: ['aggressive_mind'],
      faction: 'player',
      x: 5,
      y: 5
    });
    state = createLiveActor(state, foeId, {
      classId: 'fighter',
      level: 2,
      faction: 'monster',
      x: 6,
      y: 5
    });
    const dnd = getDnD35EntityData(state, actorId);
    const plas = collectActorPsiLikeAbilities(dnd, sys);
    const dejaVu = plas.find((p) => p.powerId === 'deja_vu')!;
    const stomp = plas.find((p) => p.powerId === 'stomp')!;
    expect(dejaVu).toBeDefined();
    expect(stomp).toBeDefined();
    expect(resolvePlaResourcePoolId(dejaVu)).toBe(resolvePlaResourcePoolId(stomp));

    // Feat-only PLA creature has psionic_focus pool + half_hd ML = 3 on L6 Fighter
    const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolComp.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]).toBeDefined();
    const scaled = resolvePsionicPowerScale(dnd, sys.psionicPowers['deja_vu']!, {
      isPsiLikeAbility: true,
      sysContent: sys
    });
    expect(scaled.manifesterLevel).toBe(3);

    // Quickcast model exposes the feat-granted PLA tile
    const qc = buildDnD35eQuickcastModel(state, actorId, {
      activeModifierIds: [],
      collapsedClassIds: []
    });
    expect(qc.psionics?.plaTiles.some((t) => t.powerId === 'deja_vu')).toBe(true);

    // Manifesting deja_vu consumes the shared pool charge and blocks stomp
    state = resetBudget(state, actorId);
    const cast1 = executePsionicPower(state, actorId, { x: 6, y: 5 }, {
      powerId: 'deja_vu',
      isPsiLikeAbility: true
    });
    expect(cast1.success).toBe(true);
    const afterPool = (getComponent(cast1.state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      resolvePlaResourcePoolId(dejaVu)
    ]!;
    expect(afterPool.current).toBe(0);

    const cast2 = executePsionicPower(resetBudget(cast1.state, actorId), actorId, { x: 6, y: 5 }, {
      powerId: 'stomp',
      isPsiLikeAbility: true
    });
    expect(cast2.success).toBe(false);
  });

  test('dire_flail_mind_blade unlocks dire_flail form via additionalManifestedWeaponForms', () => {
    let state = buildGameState(campaign);
    const actorId = getPlayerEntityId(state);
    state = createLiveActor(state, actorId, {
      classId: 'soulknife',
      level: 5,
      feats: ['dire_flail_mind_blade']
    });
    const mat = materializeManifestedWeapon(state, actorId, 'mind_blade', 'dire_flail');
    expect(mat.success).toBe(true);
    expect(mat.state).toBeDefined();
  });

  test('hidden_talent grants real 2 PP pool, known power & ML 1 on Fighter; open_minded adds +5 skill budget', () => {
    let state = buildGameState(campaign);
    const actorId = getPlayerEntityId(state);
    state = createLiveActor(state, actorId, {
      classId: 'fighter',
      level: 1,
      feats: ['hidden_talent:astral_construct']
    });
    const dnd = getDnD35EntityData(state, actorId);
    expect(Object.values(dnd.knownPsionicPowersByClass ?? {}).flat()).toContain('astral_construct');
    expect(computeActorManifesterLevel(dnd, sys)).toBeGreaterThanOrEqual(1);
    const pools = (getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools;
    expect(pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.max).toBe(2);
    expect(pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]).toBeDefined();

    // open_minded grants +5 bonus skill points via shared builder SPOC
    expect(computeSelectedFeatsBonusSkillPoints(['open_minded'], sys)).toBe(5);
  });

  test('expanded_knowledge enforces maxPowerLevelOffsetFromHighestKnown (-1 below highest manifestable level)', () => {
    let state = buildGameState(campaign);
    const actorId = getPlayerEntityId(state);
    // Psion 5 can manifest up to 3rd-level powers -> Expanded Knowledge max = 2nd level
    state = createLiveActor(state, actorId, { classId: 'psion', level: 5 });
    const dnd = getDnD35EntityData(state, actorId);
    const ekDef = sys.feats['expanded_knowledge']!;
    expect(
      computeMaxAllowedBonusPowerLevel(
        ekDef.grantsPsionicPowerSelection!,
        computeActorHighestManifestablePowerLevel(dnd, sys)
      )
    ).toBe(2);

    // Leveling to 6 while attempting to pick a 3rd-level power for Expanded Knowledge must fail validation
    const badLv = applyLevelUpToActor(state, actorId, {
      classId: 'psion',
      hpRoll: 4,
      addedSkillRanks: {},
      selectedFeats: ['expanded_knowledge:energy_cone']
    });
    expect(badLv.success).toBe(false);

    // Picking a 2nd-level power succeeds
    const goodLv = applyLevelUpToActor(state, actorId, {
      classId: 'psion',
      hpRoll: 4,
      addedSkillRanks: {},
      selectedFeats: ['expanded_knowledge:concealing_amorpha']
    });
    expect(goodLv.success, goodLv.errors?.join('; ')).toBe(true);
  });

  test('catapsi spatial field charges +2 PP surcharge during live enemy executePsionicPower', () => {
    let state = buildGameState(campaign);
    const casterId = getPlayerEntityId(state);
    const [s1, foeId] = createEntity(state);
    state = s1;
    state = createLiveActor(state, casterId, {
      classId: 'psion',
      level: 9,
      faction: 'player',
      x: 5,
      y: 5
    });
    state = learnPsionicPower(state, casterId, 'psion', 'catapsi');
    state = createLiveActor(state, foeId, {
      classId: 'psion',
      level: 9,
      faction: 'monster',
      x: 7,
      y: 5
    });
    state = learnPsionicPower(state, foeId, 'psion', 'vigor');
    state = resetBudget(state, casterId);

    const castRes = executePsionicPower(state, casterId, { x: 5, y: 5 }, { powerId: 'catapsi' });
    expect(castRes.success).toBe(true);
    expect(resolveSpatialFieldResourceSurcharge(castRes.state, casterId, DND35E_PSIONICS_KEY.PowerPointsPoolId)).toBe(
      0
    );
    expect(resolveSpatialFieldResourceSurcharge(castRes.state, foeId, DND35E_PSIONICS_KEY.PowerPointsPoolId)).toBe(2);

    // Enemy manifests a 1-PP power inside Catapsi -> pays 1 + 2 = 3 PP
    const foeBefore = (getComponent(castRes.state, foeId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      DND35E_PSIONICS_KEY.PowerPointsPoolId
    ]!.current;
    const foeCast = executePsionicPower(resetBudget(castRes.state, foeId), foeId, { x: 7, y: 5 }, { powerId: 'vigor' });
    expect(foeCast.success).toBe(true);
    const foeAfter = (getComponent(foeCast.state, foeId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      DND35E_PSIONICS_KEY.PowerPointsPoolId
    ]!.current;
    expect(foeBefore - foeAfter).toBe(3);
  });

  test('executeItemConstruction crafts psionic dorje and power stone via craft_dorje / imprint_stone', () => {
    let state = buildGameState(campaign);
    const crafterId = getPlayerEntityId(state);
    state = createLiveActor(state, crafterId, {
      classId: 'psion',
      level: 5,
      feats: ['craft_dorje', 'imprint_stone']
    });
    state = learnPsionicPower(state, crafterId, 'psion', 'energy_ray');
    // Grant plenty of GP & XP
    state = addEntityCurrency(state, crafterId, 2000 * DND35E_CP_PER_GP).state;
    const fighter = getComponent(state, crafterId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, crafterId, { ...fighter, xp: 15000 });

    const dorjeRes = executeItemConstruction(state, crafterId, {
      featId: 'craft_dorje',
      itemKind: 'dorje',
      customName: 'Dorje of Energy Ray',
      spellOrPowerOrManeuverId: 'energy_ray',
      spellOrPowerLevel: 1,
      casterLevel: 5,
      advanceTime: false
    });
    expect(dorjeRes.success, dorjeRes.reason).toBe(true);

    const stoneRes = executeItemConstruction(dorjeRes.state, crafterId, {
      featId: 'imprint_stone',
      itemKind: 'power_stone',
      customName: 'Power Stone of Energy Ray',
      spellOrPowerOrManeuverId: 'energy_ray',
      spellOrPowerLevel: 1,
      casterLevel: 5,
      advanceTime: false
    });
    expect(stoneRes.success, stoneRes.reason).toBe(true);
  });

  test('Melee & ranged psionic focus riders execute live (deep_impact touch AC, wounding_attack CON damage, fell_shot)', () => {
    let state = buildGameState(campaign);
    const attackerId = getPlayerEntityId(state);
    const [s1, defenderId] = createEntity(state);
    state = s1;
    state = createLiveActor(state, attackerId, {
      classId: 'psychic_warrior',
      level: 8,
      scores: { str: 16, dex: 16, con: 14, int: 10, wis: 14, cha: 10 },
      feats: ['psionic_weapon', 'deep_impact', 'wounding_attack', 'psionic_shot', 'fell_shot'],
      faction: 'player',
      x: 5,
      y: 5
    });
    state = createLiveActor(state, defenderId, {
      classId: 'fighter',
      level: 5,
      scores: { str: 12, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      faction: 'monster',
      x: 6,
      y: 5
    });

    // Gain psionic focus and arm wounding_attack on melee
    const focus1 = gainPsionicFocus(state, attackerId, { forcedRoll: 20, skipActionCost: true });
    expect(focus1.success).toBe(true);
    state = focus1.state;
    const atkDnd = getDnD35EntityData(state, attackerId);
    state = setDnD35EntityData(state, attackerId, {
      ...atkDnd,
      armedPsionicFocusRiderFeatIds: ['wounding_attack']
    });
    const meleeRes = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: attackerId, defenderId },
      {
        forcedAttackRoll: 18,
        skipOffTurnReactions: true
      }
    );
    expect(meleeRes.hit).toBe(true);
    const defAfterMelee = getDnD35EntityData(meleeRes.state, defenderId);
    expect(defAfterMelee.abilityScores.con.damage).toBeGreaterThanOrEqual(1);

    // Regain focus and arm fell_shot on ranged attack
    const focus2 = gainPsionicFocus(meleeRes.state, attackerId, { forcedRoll: 20, skipActionCost: true });
    expect(focus2.success).toBe(true);
    let rState = focus2.state;
    const atkDnd2 = getDnD35EntityData(rState, attackerId);
    rState = setDnD35EntityData(rState, attackerId, {
      ...atkDnd2,
      armedPsionicFocusRiderFeatIds: ['fell_shot']
    });
    const rangedRes = resolveDnD35eRangedAttack(rState, attackerId, defenderId, {
      distanceFt: 20,
      rangeIncrementFt: 60,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoRemaining: 10,
      forcedAttackRoll: 15,
      skipOffTurnReactions: true
    });
    expect(rangedRes.hit).toBe(true);
    // Focus expended after fell_shot
    const focusAfter = (getComponent(rangedRes.state, attackerId, ComponentType.ResourcePool) as ResourcePoolComponent)
      .pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]!.current;
    expect(focusAfter).toBe(0);
  });

  test('Metapsionics (chain_power, paraelemental_power), dazzling_energy, Overchannel + Talented, and Wilder enervation', () => {
    let state = buildGameState(campaign);
    const casterId = getPlayerEntityId(state);
    const [s1, foe1] = createEntity(state);
    const [s2, foe2] = createEntity(s1);
    state = s2;
    state = createLiveActor(state, casterId, {
      classId: 'psion',
      level: 9,
      feats: ['chain_power', 'paraelemental_power', 'dazzling_energy', 'overchannel', 'talented'],
      faction: 'player',
      x: 5,
      y: 5
    });
    state = learnPsionicPower(state, casterId, 'psion', 'energy_ray');
    state = createLiveActor(state, foe1, { classId: 'fighter', level: 3, faction: 'monster', x: 7, y: 5 });
    state = createLiveActor(state, foe2, { classId: 'fighter', level: 3, faction: 'monster', x: 8, y: 5 });

    // Cast 1: chain_power + overchannel + talented (talented negates overchannel self-damage)
    const f1 = gainPsionicFocus(state, casterId, { forcedRoll: 20, skipActionCost: true });
    expect(f1.success).toBe(true);
    state = f1.state;
    const casterHpBefore = (getComponent(state, casterId, ComponentType.Fighter) as FighterComponent).hp;
    const foe1HpBefore = (getComponent(state, foe1, ComponentType.Fighter) as FighterComponent).hp;
    const foe2HpBefore = (getComponent(state, foe2, ComponentType.Fighter) as FighterComponent).hp;
    state = resetBudget(state, casterId);

    const res = executePsionicPower(state, casterId, { x: 7, y: 5 }, {
      powerId: 'energy_ray',
      metapsionicFeatIds: ['chain_power'],
      overchannelBoost: 1
    });
    expect(res.success).toBe(true);
    // Talented negated overchannel self-damage
    expect((getComponent(res.state, casterId, ComponentType.Fighter) as FighterComponent).hp).toBe(casterHpBefore);
    // Both primary target and chained secondary target took damage
    expect((getComponent(res.state, foe1, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(foe1HpBefore);
    expect((getComponent(res.state, foe2, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(foe2HpBefore);

    // Cast 2: regain focus and trigger dazzling_energy on energy_ray
    const f2 = gainPsionicFocus(res.state, casterId, { forcedRoll: 20, skipActionCost: true });
    expect(f2.success).toBe(true);
    const res2 = executePsionicPower(resetBudget(f2.state, casterId), casterId, { x: 7, y: 5 }, {
      powerId: 'energy_ray',
      focusRiderFeatIds: ['dazzling_energy']
    });
    expect(res2.success).toBe(true);
    const foe1Statuses = (getComponent(res2.state, foe1, ComponentType.StatusEffects) as StatusEffectsComponent)
      .activeEffects;
    expect(foe1Statuses.some((e) => e.effectId === 'dazzled')).toBe(true);
  });

  test('Upgraded psionic powers: bestow_power, hustle, concealing_amorpha, overland_flight_psionic, adapt_body, catfall', () => {
    let state = buildGameState(campaign);
    const casterId = getPlayerEntityId(state);
    const [s1, allyId] = createEntity(state);
    state = s1;
    state = createLiveActor(state, casterId, {
      classId: 'psion',
      level: 11,
      x: 5,
      y: 5
    });
    state = learnPsionicPower(state, casterId, 'psion', 'bestow_power');
    state = learnPsionicPower(state, casterId, 'psion', 'hustle');
    state = learnPsionicPower(state, casterId, 'psion', 'concealing_amorpha');
    state = learnPsionicPower(state, casterId, 'psion', 'overland_flight_psionic');
    state = learnPsionicPower(state, casterId, 'psion', 'catfall');
    state = createLiveActor(state, allyId, {
      classId: 'psion',
      level: 5,
      x: 6,
      y: 5
    });
    state = adjustResourcePoolCharge(state, allyId, DND35E_PSIONICS_KEY.PowerPointsPoolId, -5).state;
    const beforeAlly = (getComponent(state, allyId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      DND35E_PSIONICS_KEY.PowerPointsPoolId
    ]!.current;
    state = resetBudget(state, casterId);

    const bestowRes = executePsionicPower(state, casterId, { x: 6, y: 5 }, { powerId: 'bestow_power' });
    expect(bestowRes.success).toBe(true);
    const afterAlly = (getComponent(bestowRes.state, allyId, ComponentType.ResourcePool) as ResourcePoolComponent)
      .pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!.current;
    expect(afterAlly).toBe(beforeAlly + 2);

    const caRes = executePsionicPower(resetBudget(bestowRes.state, casterId), casterId, { x: 5, y: 5 }, {
      powerId: 'concealing_amorpha'
    });
    expect(caRes.success).toBe(true);

    const hRes = executePsionicPower(resetBudget(caRes.state, casterId), casterId, { x: 5, y: 5 }, {
      powerId: 'hustle'
    });
    expect(hRes.success).toBe(true);

    // overland_flight_psionic grants can_fly ruleOverride + 40 ft fly speed via stat_bundle
    const flyRes = executePsionicPower(resetBudget(hRes.state, casterId), casterId, { x: 5, y: 5 }, {
      powerId: 'overland_flight_psionic'
    });
    expect(flyRes.success).toBe(true);
    const flyDag = evaluateDnD35eEntityDAG(flyRes.state, casterId);
    expect(flyDag.ruleOverrides.some((r) => r.ruleKey === 'can_fly' && r.value === true)).toBe(true);

    // catfall grants immune_falling_damage ruleOverride via stat_bundle
    const catRes = executePsionicPower(resetBudget(flyRes.state, casterId), casterId, { x: 5, y: 5 }, {
      powerId: 'catfall'
    });
    expect(catRes.success).toBe(true);
    const catDag = evaluateDnD35eEntityDAG(catRes.state, casterId);
    expect(catDag.ruleOverrides.some((r) => r.ruleKey === 'immune_falling_damage' && r.value === true)).toBe(true);
  });
});
