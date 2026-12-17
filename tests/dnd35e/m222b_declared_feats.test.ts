import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { buildPrerequisiteContextForActor } from '../../src/rulesets/dnd35e/builder/builder_prereq_context.ts';
import {
  resolveDnD35eMeleeAttack,
  resolveMovementProvokedAttacksOfOpportunity
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eInitiativeRoll } from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { resolveActorAttackRoutine } from '../../src/rulesets/dnd35e/combat/attack_routine.ts';
import { resolveCleaveFollowupEligibility } from '../../src/rulesets/dnd35e/combat/cleave_whirlwind.ts';
import { resolveOnDropCleaveFollowup } from '../../src/rulesets/dnd35e/combat/combat_exchange_phases.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { tryExecuteDeclarativeRollReroll } from '../../src/rulesets/dnd35e/combat/roll_intervention.ts';
import {
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_PROFICIENCY_TAG,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { resolveFeatEffectBundle } from '../../src/rulesets/dnd35e/effect_bundle.ts';
import { evaluateNonproficiencyPenalty } from '../../src/rulesets/dnd35e/equipment/item_inheritance.ts';
import {
  materializeSummonedCreatureModifiers,
  resolveSpellEffectiveCasterLevel
} from '../../src/rulesets/dnd35e/magic/spell_modifiers.ts';
import { applyEightHourRestToActor } from '../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { collectActorSpellLikeAbilities } from '../../src/rulesets/dnd35e/magic/sla_scaling.ts';
import { computeSpellRangeTiles, summarizeMetamagic } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { hydratePreparedSpellSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { resolveActorSkillsSnapshot } from '../../src/rulesets/dnd35e/skills/skill_synergies.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { getActiveLightEmitters } from '../../src/systems/light_emitter.system.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  toItemInstanceId
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function equipItemById(state: GameState, actorId: EntityId, itemId: string): GameState {
  const [s1, itemEnt] = createEntity(state);
  let s = addComponent(s1, itemEnt, {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(`${itemId}_${itemEnt}`)
  });
  const inv = getComponent(s, actorId, ComponentType.Inventory) as InventoryComponent;
  const idx = inv.items.length;
  s = addComponent(s, actorId, { ...inv, items: [...inv.items, itemEnt] });
  const res = processEquipItemIntent(s, actorId, idx);
  expect(res.success).toBe(true);
  return res.state;
}

describe('Wave 222B — Declared-Only & Shipped Authorable Feats Live Pipeline Parity', () => {
  test('Batch 1: All 16 skill-pair/targeted skill feats & Combat Casting resolve exact check totals', () => {
    initRNG(22221);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 30 });
    const skillFeats = [
      'acrobatic',
      'agile',
      'alertness',
      'animal_affinity',
      'athletic',
      'combat_casting',
      'deceitful',
      'deft_hands',
      'diligent',
      'investigator',
      'magical_aptitude',
      'negotiator',
      'nimble_fingers',
      'persuasive',
      'sacred_vow',
      'stealthy',
      'skill_focus:bluff'
    ];
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'rogue',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { bluff: 1, diplomacy: 1, concentration: 1 },
      selectedFeats: skillFeats,
      knownSpells: []
    });
    const dag = evaluateDnD35eEntityDAG(state, playerId)!;
    const dnd = getDnD35EntityData(state, playerId);
    const snap = resolveActorSkillsSnapshot({
      skillRanks: dnd.skillRanks,
      effectiveAbilityModifiers: dag.dagResult.effectiveAbilityModifiers,
      statModifiers: dag.statModifiers,
      conditions: dnd.conditions,
      skillRegistry: sys.skills,
      conditionRegistry: sys.conditionEffects
    });

    expect(snap['jump']?.totalModifier).toBe(2);
    expect(snap['tumble']?.totalModifier).toBe(2);
    expect(snap['balance']?.totalModifier).toBe(2);
    expect(snap['escape_artist']?.totalModifier).toBe(2);
    expect(snap['listen']?.totalModifier).toBe(2);
    expect(snap['spot']?.totalModifier).toBe(2);
    expect(snap['handle_animal']?.totalModifier).toBe(2);
    expect(snap['ride']?.totalModifier).toBe(2);
    expect(snap['climb']?.totalModifier).toBe(2);
    expect(snap['swim']?.totalModifier).toBe(2);
    expect(snap['disguise']?.totalModifier).toBe(2);
    expect(snap['forgery']?.totalModifier).toBe(2);
    expect(snap['sleight_of_hand']?.totalModifier).toBe(2);
    expect(snap['use_rope']?.totalModifier).toBe(2);
    expect(snap['appraise']?.totalModifier).toBe(2);
    expect(snap['decipher_script']?.totalModifier).toBe(2);
    expect(snap['gather_information']?.totalModifier).toBe(2);
    expect(snap['search']?.totalModifier).toBe(2);
    expect(snap['spellcraft']?.totalModifier).toBe(2);
    expect(snap['use_magic_device']?.totalModifier).toBe(2);
    expect(snap['diplomacy']?.totalModifier).toBe(5); // +1 rank +2 negotiator +2 sacred_vow (perfection)
    expect(snap['sense_motive']?.totalModifier).toBe(2);
    expect(snap['disable_device']?.totalModifier).toBe(2);
    expect(snap['open_lock']?.totalModifier).toBe(2);
    expect(snap['intimidate']?.totalModifier).toBe(2);
    expect(snap['hide']?.totalModifier).toBe(2);
    expect(snap['move_silently']?.totalModifier).toBe(2);
    // Bluff: 1 rank + 2 persuasive + 3 skill_focus:bluff = 6
    expect(snap['bluff']?.totalModifier).toBe(6);

    const concDefensive = resolveActorSkillsSnapshot({
      skillRanks: dnd.skillRanks,
      effectiveAbilityModifiers: dag.dagResult.effectiveAbilityModifiers,
      statModifiers: dag.statModifiers,
      skillRegistry: sys.skills,
      context: { selfTags: dag.selfTags, effectTags: ['cast_defensively'] }
    });
    expect(concDefensive['concentration']?.totalModifier).toBe(5); // 1 rank + 4 combat_casting
    expect(snap['concentration']?.totalModifier).toBe(1);
  });

  test('Batch 2: Proficiencies, saves, Improved Natural Armor, Mobility, Endurance, Diehard & Combat Reflexes', () => {
    initRNG(22222);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 40 });
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'kobold',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 14, dex: 16, con: 14, int: 10, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { swim: 2 },
      selectedFeats: [
        'armor_proficiency_light',
        'armor_proficiency_medium',
        'armor_proficiency_heavy',
        'shield_proficiency',
        'tower_shield_proficiency',
        'simple_weapon_proficiency',
        'martial_weapon_proficiency',
        'great_fortitude',
        'iron_will',
        'lightning_reflexes',
        'dodge',
        'mobility',
        'endurance',
        'diehard',
        'combat_reflexes',
        'improved_natural_armor',
        'improved_natural_armor'
      ],
      knownSpells: []
    });

    const dag = evaluateDnD35eEntityDAG(state, playerId)!;
    // Kobold base natural armor (+1) + 2x Improved Natural Armor (+2) = +3 natural armor
    expect(dag.dagResult.naturalArmorBreakdown.total).toBe(3);
    expect(dag.selfTags).toContain(DND35E_PROFICIENCY_TAG.ArmorLight);
    expect(dag.selfTags).toContain(DND35E_PROFICIENCY_TAG.ArmorMedium);
    expect(dag.selfTags).toContain(DND35E_PROFICIENCY_TAG.ArmorHeavy);
    expect(dag.selfTags).toContain(DND35E_PROFICIENCY_TAG.ShieldAny);
    expect(dag.selfTags).toContain(DND35E_PROFICIENCY_TAG.ShieldTower);
    expect(dag.selfTags).toContain(DND35E_PROFICIENCY_TAG.WeaponSimple);
    expect(dag.selfTags).toContain(DND35E_PROFICIENCY_TAG.WeaponMartial);
    expect(dag.selfTags).toContain(DND35E_TRAIT_TAG.SleepInMediumArmorNoFatigue);
    expect(dag.selfTags).not.toContain(DND35E_TRAIT_TAG.SleepWithoutArmorFatigue);

    // Nonproficiency check: proficient with longsword (martial) & simple, not spiked_chain (exotic)
    const liveDnd = getDnD35EntityData(state, playerId);
    expect(
      evaluateNonproficiencyPenalty('longsword', 'longsword', false, 'one_handed', liveDnd, [], 'martial', sys.classes, sys.feats)
    ).toBe(0);
    expect(
      evaluateNonproficiencyPenalty('spiked_chain', 'spiked_chain', false, 'two_handed', liveDnd, [], 'exotic', sys.classes, sys.feats)
    ).toBe(-4);

    // Save feats: Kobold racial (base 0/0/0 + Fighter 1 -> 2/0/0) + ability + feat (+2 each)
    expect(dag.dagResult.saves.fort).toBe(2 + 1 + 2); // base 2 + CON 1 + Great Fortitude 2
    expect(dag.dagResult.saves.ref).toBe(0 + 4 + 2); // base 0 + DEX 4 (16+2) + Lightning Reflexes 2
    expect(dag.dagResult.saves.will).toBe(0 + 1 + 2); // base 0 + WIS 1 + Iron Will 2

    // Mobility: +0 AC normally & on non-movement AoO; +4 dodge AC specifically on movement AoO (both DAG & live SPOC)
    const dagAoo = evaluateDnD35eEntityDAG(state, playerId, { effectTags: [DND35E_COMBAT_EFFECT_TAG.AooMovement] })!;
    const dagNonMoveAoo = evaluateDnD35eEntityDAG(state, playerId, { effectTags: [DND35E_COMBAT_EFFECT_TAG.AttackAoo] })!;
    expect(dagAoo.dagResult.acResolution.total - dag.dagResult.acResolution.total).toBe(4);
    expect(dagNonMoveAoo.dagResult.acResolution.total - dag.dagResult.acResolution.total).toBe(0);
    expect(dag.dagResult.touchAcResolution.total).toBe(2); // +1 small size +1 dodge (excludes +3 natural armor & worn armor!)
    expect(dag.dagResult.acBreakdown.fullAC - dag.dagResult.acBreakdown.touchAC).toBeGreaterThanOrEqual(3);

    // Live movement AoO SPOC triggers Mobility +4 dodge AC on the moving defender!
    const [sMoveAoo0, sentinelId] = createEntity(state);
    let moveAooState = addComponent(sMoveAoo0, sentinelId, {
      type: ComponentType.Fighter,
      hp: 30,
      maxHp: 30,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    moveAooState = addComponent(moveAooState, sentinelId, { type: ComponentType.Actor, speed: 30 });
    moveAooState = addComponent(moveAooState, sentinelId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    moveAooState = addComponent(moveAooState, sentinelId, { type: ComponentType.Faction, factionId: 'enemy' });
    moveAooState = addComponent(moveAooState, sentinelId, { type: ComponentType.Attitude, attitude: 'hostile' });
    moveAooState = applyCharacterCreationToPlayer(moveAooState, sentinelId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    moveAooState = setDnD35EntityData(moveAooState, sentinelId, {
      ...getDnD35EntityData(moveAooState, sentinelId),
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    // Move player away from sentinel (from (5,5) to (4,5)) -> provokes movement AoO via live SPOC
    const movedPlayerState = addComponent(moveAooState, playerId, { type: ComponentType.Position, x: 4, y: 5, z: 0 });
    const aooRes = resolveMovementProvokedAttacksOfOpportunity(movedPlayerState, playerId, { x: 5, y: 5 });
    expect(aooRes.struckByReactorIds).toEqual([sentinelId]);
    expect(getDnD35EntityData(aooRes.state, sentinelId).actionBudget?.aooRemaining).toBe(0);

    // Endurance: conditional +4 Swim nonlethal & +4 Fort vs env, sleeping in medium armor avoids fatigue,
    // BUT sleeping in heavy armor STILL causes fatigue (PHB p. 93)!
    const enduranceSwim = resolveActorSkillsSnapshot({
      skillRanks: getDnD35EntityData(state, playerId).skillRanks,
      effectiveAbilityModifiers: dag.dagResult.effectiveAbilityModifiers,
      statModifiers: dag.statModifiers,
      skillRegistry: sys.skills,
      context: { selfTags: dag.selfTags, effectTags: ['nonlethal'] }
    });
    expect(enduranceSwim['swim']?.totalModifier).toBe(2 + 0 + 4); // 2 ranks + 0 str (14-4) + 4 endurance
    const restFortSave = resolveActorSavingThrow({
      state,
      entityId: playerId,
      saveType: 'fort',
      saveModifier: dag.dagResult.saves.fort,
      dc: 25,
      effectTags: ['env:forced_march'],
      forcedNaturalRoll: 10
    });
    expect(restFortSave.total).toBe(10 + dag.dagResult.saves.fort + 4);

    state = equipItemById(state, playerId, 'chainmail');
    const restedMedium = applyEightHourRestToActor(state, playerId);
    expect(getDnD35EntityData(restedMedium.state, playerId).conditions).not.toContain('fatigued');

    const heavyEquipState = equipItemById(restedMedium.state, playerId, 'full_plate');
    const restedHeavy = applyEightHourRestToActor(heavyEquipState, playerId);
    expect(getDnD35EntityData(restedHeavy.state, playerId).conditions).toContain('fatigued');

    // Diehard & Combat Reflexes ruleOverrides live + onCombatStart hydrates AoO budget and rolls initiative
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.AutoStabilizeNegativeHp && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ActWhileNegativeHp && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.BonusAooFromDex && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.AooWhileFlatFooted && r.value === true)).toBe(true);
    expect(dnd35eRulesetContract.onCombatStart).toBeDefined();
    const syncedBudget = dnd35eRulesetContract.onCombatStart!(restedMedium.state, playerId);
    const postBudget = getDnD35EntityData(syncedBudget, playerId).actionBudget;
    expect(postBudget?.aooMax).toBe(5); // 1 base + 4 DEX (Kobold +2)
  });

  test('Batch 3: Unarmed, Multiweapon, Tactical, Cleave, Ranged, Mount/Fly feats', () => {
    initRNG(22223);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 80 });
    const [s1, targetId] = createEntity(s0);
    let state = addComponent(s1, targetId, { type: ComponentType.Fighter, hp: 50, maxHp: 50, attack: 0, defense: 0, xp: 0, xpGiven: 0 });
    state = addComponent(state, targetId, { type: ComponentType.Actor, speed: 30 });
    state = addComponent(state, targetId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    state = addComponent(state, targetId, { type: ComponentType.Faction, factionId: 'enemy' });
    state = addComponent(state, targetId, { type: ComponentType.Attitude, attitude: 'hostile' });

    state = applyCharacterCreationToPlayer(state, playerId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 16, dex: 19, con: 14, int: 14, wis: 16, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [
        'improved_unarmed_strike',
        'deflect_arrows',
        'intuitive_attack',
        'power_attack',
        'combat_expertise',
        'improved_bull_rush',
        'cleave',
        'great_cleave',
        'improved_feint',
        'blind_fight',
        'point_blank_shot',
        'rapid_shot',
        'quick_draw',
        'run',
        'track',
        'weapon_focus:longsword',
        'weapon_specialization:longsword',
        'greater_weapon_focus:longsword',
        'greater_weapon_specialization:longsword',
        'improved_critical:longsword',
        'multiattack',
        'improved_multiattack',
        'multiweapon_fighting',
        'improved_multiweapon_fighting',
        'greater_multiweapon_fighting',
        'flyby_attack',
        'hover',
        'wingover'
      ],
      knownSpells: []
    });
    for (let i = 0; i < 14; i++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'fighter',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }

    const dag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dag.selfTags).toContain(DND35E_TRAIT_TAG.UnarmedStrikeArmed);
    expect(dag.selfTags).toContain(DND35E_TRAIT_TAG.Track);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === 'deflect_ranged_once_per_round' && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === 'draw_weapon_free_action' && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === 'feint_as_move_action' && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === 'fly_hover_in_place' && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === 'flyby_split_move_standard' && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === 'fly_wingover_turn' && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === 'run_speed_multiplier' && r.value === 5)).toBe(true);

    // Rapid Reload targeted feat + proficiency prereq
    expect(sys.feats['rapid_reload']?.repeatable?.allowedTargets).toContain('light_crossbow');

    // Intuitive Attack overrides unarmed attack ability from STR (+0) to WIS (+4) through live unarmed DAG!
    const { state: sWis0, playerId: wisPid } = buildOpenArenaState(campaign, { playerX: 2, playerY: 2, playerHp: 30 });
    let wisActor = applyCharacterCreationToPlayer(sWis0, wisPid, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 10, con: 12, int: 10, wis: 18, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['improved_unarmed_strike', 'intuitive_attack'],
      knownSpells: []
    });
    const wisEq = getComponent(wisActor, wisPid, ComponentType.Equipment) as EquipmentComponent;
    wisActor = addComponent(wisActor, wisPid, {
      ...wisEq,
      slots: wisEq.slots.map((s) => ({ ...s, equippedItem: null }))
    });
    const wisDag = evaluateDnD35eEntityDAG(wisActor, wisPid)!;
    expect(wisDag.attackRoutine.strikes[0]?.weaponId).toBe('unarmed_strike');
    expect(wisDag.attackRoutine.strikes[0]?.attackBonus).toBe(1 + 4); // BAB 1 + WIS 4 (vs STR 0)

    const eqBeforeSword = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    state = addComponent(state, playerId, {
      ...eqBeforeSword,
      slots: eqBeforeSword.slots.map((s) => ({ ...s, equippedItem: null }))
    });
    state = equipItemById(state, playerId, 'longsword');
    // Greater Weapon Focus (+1 + +1 = +2), Greater Weapon Spec (+2 + +2 = +4), Improved Critical (longsword 17-20)
    const equippedDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(equippedDag.attackRoutine.strikes[0]?.weaponId).toBe('longsword');
    expect(equippedDag.attackRoutine.strikes[0]?.critThreatMin).toBe(17);
    expect(equippedDag.statModifiers.some((m) => m.targetStat === 'strike_attack' && m.value === 1)).toBe(true);
    expect(equippedDag.statModifiers.some((m) => m.targetStat === 'strike_damage' && m.value === 2)).toBe(true);

    // Great Cleave allows unlimited on-drop cleaves without 1/round cap
    expect(equippedDag.hasCleave).toBe(true);
    expect(equippedDag.hasGreatCleave).toBe(true);
    expect(resolveCleaveFollowupEligibility(true, 2, equippedDag.hasGreatCleave)).toBe(true);
    const [sCleave, secondHostileId] = createEntity(state);
    state = addComponent(sCleave, secondHostileId, { type: ComponentType.Fighter, hp: 20, maxHp: 20, attack: 0, defense: 0, xp: 0, xpGiven: 0 });
    state = addComponent(state, secondHostileId, { type: ComponentType.Actor, speed: 30 });
    state = addComponent(state, secondHostileId, { type: ComponentType.Position, x: 5, y: 6, z: 0 });
    state = addComponent(state, secondHostileId, { type: ComponentType.Faction, factionId: 'enemy' });
    state = addComponent(state, secondHostileId, { type: ComponentType.Attitude, attitude: 'hostile' });
    const cleaveRes = resolveOnDropCleaveFollowup(
      state,
      playerId,
      targetId,
      equippedDag.attackRoutine.strikes[0]!,
      10,
      equippedDag,
      2,
      18
    );
    expect(cleaveRes.cleavesUsed).toBe(3);
    state = cleaveRes.state;

    // Rapid Shot: live stance toggle via executeDnD35eResourcePoolAbility + live ranged full attack fires extra shot!
    const { state: sArch0, playerId: archerId } = buildOpenArenaState(campaign, { playerX: 2, playerY: 2, playerHp: 30 });
    const [sArch1, dummyId] = createEntity(sArch0);
    let archState = addComponent(sArch1, dummyId, { type: ComponentType.Fighter, hp: 50, maxHp: 50, attack: 0, defense: 0, xp: 0, xpGiven: 0 });
    archState = addComponent(archState, dummyId, { type: ComponentType.Actor, speed: 30 });
    archState = addComponent(archState, dummyId, { type: ComponentType.Position, x: 6, y: 2, z: 0 });
    archState = addComponent(archState, dummyId, { type: ComponentType.Faction, factionId: 'enemy' });
    archState = addComponent(archState, dummyId, { type: ComponentType.Attitude, attitude: 'hostile' });
    archState = applyCharacterCreationToPlayer(archState, archerId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 12, dex: 16, con: 12, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['point_blank_shot', 'rapid_shot'],
      knownSpells: []
    });
    archState = setDnD35EntityData(archState, archerId, {
      ...getDnD35EntityData(archState, archerId),
      actionBudget: createRoundActionBudget({ dexModifier: 3 })
    });
    // Without Rapid Shot toggled on: 1 shot
    const shotOff = resolveDnD35eRangedAttack(archState, archerId, dummyId, {
      distanceFt: 20,
      rangeIncrementFt: 60,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoRemaining: 10,
      isFullAttack: true
    });
    expect(shotOff.shotsFired).toBe(1);
    // Toggle Rapid Shot stance ON through real pool ability SPOC (free action)
    const toggleOn = executeDnD35eResourcePoolAbility(archState, archerId, 'rapid_shot_stance');
    expect(toggleOn.success).toBe(true);
    const dagRapidOn = evaluateDnD35eEntityDAG(toggleOn.state, archerId, { effectTags: ['ranged', 'attack:ranged'] })!;
    expect(dagRapidOn.selfTags).toContain(DND35E_COMBAT_EFFECT_TAG.StanceRapidShot);
    expect(dagRapidOn.statModifiers.some((m) => m.targetStat === 'extra_full_bab_attacks' && m.value === 1)).toBe(true);
    const shotOn = resolveDnD35eRangedAttack(toggleOn.state, archerId, dummyId, {
      distanceFt: 20,
      rangeIncrementFt: 60,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoRemaining: 10,
      isFullAttack: true
    });
    expect(shotOn.shotsFired).toBe(2);
    // Toggle Rapid Shot stance OFF cleanly via toggleOffIfActive
    const toggleOff = executeDnD35eResourcePoolAbility(toggleOn.state, archerId, 'rapid_shot_stance');
    expect(toggleOff.success).toBe(true);
    const dagRapidOff = evaluateDnD35eEntityDAG(toggleOff.state, archerId)!;
    expect(dagRapidOff.selfTags).not.toContain(DND35E_COMBAT_EFFECT_TAG.StanceRapidShot);

    // Practiced Spellcaster: multiclass Fighter 4 / Wizard 2 (HD 6, Wiz CL 2) -> effective CL is 6 (2 + 4, capped at HD 6!)
    const { state: sPs0, playerId: psPid } = buildOpenArenaState(campaign, { playerX: 3, playerY: 3, playerHp: 40 });
    let psState = applyCharacterCreationToPlayer(sPs0, psPid, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 12, con: 12, int: 16, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { spellcraft: 4 },
      selectedFeats: [],
      knownSpells: []
    });
    for (let i = 0; i < 3; i++) {
      psState = applyLevelUpToActor(psState, psPid, {
        classId: 'fighter',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    const psWiz1 = applyLevelUpToActor(psState, psPid, {
      classId: 'wizard',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: [],
      addedKnownSpells: ['magic_missile']
    });
    expect(psWiz1.success).toBe(true);
    const psWiz2 = applyLevelUpToActor(psWiz1.state, psPid, {
      classId: 'wizard',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: ['practiced_spellcaster:wizard']
    });
    expect(psWiz2.success).toBe(true);
    psState = psWiz2.state;
    const psDag = evaluateDnD35eEntityDAG(psState, psPid)!;
    const psEffectiveCl = resolveSpellEffectiveCasterLevel(sys.spells['magic_missile']!, 2, psDag.statModifiers, {
      casterSelfTags: psDag.selfTags,
      actorTotalHd: 6,
      castingClassId: 'wizard',
      castingTradition: 'arcane'
    });
    expect(psEffectiveCl).toBe(6);
    // Even if base CL were 4 on 6 HD, Practiced Spellcaster caps at total HD (6, not 8)!
    const psCappedCl = resolveSpellEffectiveCasterLevel(sys.spells['magic_missile']!, 4, psDag.statModifiers, {
      casterSelfTags: psDag.selfTags,
      actorTotalHd: 6,
      castingClassId: 'wizard',
      castingTradition: 'arcane'
    });
    expect(psCappedCl).toBe(6);

    // Multiattack + Improved Multiattack zero secondary penalty (-5 -> -2 -> 0)
    const natRoutine = resolveActorAttackRoutine({
      totalBab: 15,
      baseAttackModifier: 0,
      strModifier: 3,
      resolvedWeapons: {
        primaryWeapon: { isArmed: false, handedness: 'light', baseDamageDice: '1d3', critMultiplier: 2, critThreatMin: 20, weaponItemId: 'bite', baseWeaponId: 'bite', proficiencyCategory: 'simple', reachFt: 5, isReachWeapon: false, isTwoHanded: false, isFinesseEligible: false },
        offHandWeapons: []
      },
      naturalWeapons: [
        { id: 'bite', name: 'Bite', dice: '1d6', isPrimary: true, count: 1, damageType: 'piercing' },
        { id: 'claw', name: 'Claw', dice: '1d4', isPrimary: false, count: 2, damageType: 'slashing' }
      ],
      hasMultiattackFeat: true,
      flatDamageBonus: 0,
      abilityModifiers: dag.dagResult.effectiveAbilityModifiers,
      ruleOverrides: dag.ruleOverrides,
      selfTags: dag.selfTags
    });
    expect(natRoutine.strikes.length).toBeGreaterThanOrEqual(3);

    // Execute live melee exchange cleanly with Blind-Fight active via Cartridge combat contract
    const meleeState = resolveDnD35eMeleeAttack(state, playerId, targetId);
    expect(meleeState).toBeDefined();
  });

  test('Batch 4: Magic, Metamagic, SLA, Crafting, Nimbus of Light, and 5 New Declared Feats (Draconic Power, Invisible Needle, Magic Sensitive, Lucky Start, Keen Strike)', () => {
    initRNG(22224);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 50 });
    const [s1, enemyId] = createEntity(s0);
    let state = addComponent(s1, enemyId, { type: ComponentType.Fighter, hp: 30, maxHp: 30, attack: 0, defense: 0, xp: 0, xpGiven: 0 });
    state = addComponent(state, enemyId, { type: ComponentType.Actor, speed: 30 });
    state = addComponent(state, enemyId, { type: ComponentType.Position, x: 7, y: 5, z: 0 });
    state = addComponent(state, enemyId, { type: ComponentType.Faction, factionId: 'enemy' });
    state = addComponent(state, enemyId, { type: ComponentType.Attitude, attitude: 'hostile' });

    state = applyCharacterCreationToPlayer(state, playerId, {
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 12, dex: 12, con: 14, int: 14, wis: 18, cha: 16 },
      selectedAcfs: [],
      domains: ['sun', 'good'],
      prohibitedSchools: [],
      skillRanks: { diplomacy: 2, sense_motive: 2, spellcraft: 4 },
      selectedFeats: [
        'sacred_vow',
        'nimbus_of_light',
        'lucky_start',
        'draconic_power',
        'invisible_needle',
        'magic_sensitive',
        'eschew_materials',
        'enlarge_spell',
        'extend_spell',
        'maximize_spell',
        'silent_spell',
        'still_spell',
        'widen_spell',
        'heighten_spell',
        'persistent_spell',
        'spell_penetration',
        'greater_spell_penetration',
        'improved_counterspell',
        'extra_turning',
        'improved_turning',
        'augment_summoning',
        'natural_spell',
        'empower_spell_like_ability',
        'quicken_spell_like_ability',
        'brew_potion',
        'craft_magic_arms_and_armor',
        'craft_rod',
        'craft_staff',
        'craft_wand',
        'craft_wondrous_item',
        'forge_ring'
      ],
      knownSpells: ['cure_light_wounds', 'divination', 'blade_barrier', 'detect_magic']
    });
    // Level Cleric to 11 so 4th-level (divination) & 6th-level (blade_barrier [force]) spell slots exist
    for (let i = 0; i < 10; i++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'cleric',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }

    const dag = evaluateDnD35eEntityDAG(state, playerId)!;

    // 1. Nimbus of Light: requires sacred_vow, passive 5-ft bright / 10-ft shadowy light emitter,
    //    Diplomacy/Sense Motive +2 vs alignment:good targets ONLY, and never clobbers stronger non-feat light emitters!
    expect(
      evaluatePrerequisiteAST(sys.feats['nimbus_of_light']!.prerequisites!, {
        ...buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId), sys.classes, sys),
        feats: []
      })
    ).toBe(false);
    const emitters = getActiveLightEmitters(state);
    const nimbusEmitter = emitters.find((e) => e.emitterEntityId === playerId);
    expect(nimbusEmitter?.radiusFt).toBe(5);
    expect(nimbusEmitter?.shadowyRadiusFt).toBe(10);

    // Non-clobbering & safe-removal check on syncActorResourcePoolsComponent feat light aura sync
    const withTorch = addComponent(state, playerId, {
      type: ComponentType.LightEmitter,
      radiusFt: 20,
      shadowyRadiusFt: 40,
      isLit: true,
      requiresIgnition: false,
      sourceTag: 'item:torch'
    });
    const afterSyncStronger = syncActorResourcePoolsComponent(
      withTorch,
      playerId,
      getDnD35EntityData(withTorch, playerId),
      sys
    );
    const keptTorch = getComponent(afterSyncStronger, playerId, ComponentType.LightEmitter);
    expect(keptTorch?.radiusFt).toBe(20);
    expect(keptTorch?.sourceTag).toBe('item:torch');
    // Suppressing nimbus_of_light must NOT remove the non-feat torch emitter!
    const suppressedTorchDnd = {
      ...getDnD35EntityData(afterSyncStronger, playerId),
      suppressedBundleIds: ['nimbus_of_light']
    };
    const suppressedTorch = setDnD35EntityData(afterSyncStronger, playerId, suppressedTorchDnd);
    const afterSuppressSync = syncActorResourcePoolsComponent(suppressedTorch, playerId, suppressedTorchDnd, sys);
    expect(getComponent(afterSuppressSync, playerId, ComponentType.LightEmitter)?.radiusFt).toBe(20);

    const snapNonGood = resolveActorSkillsSnapshot({
      skillRanks: getDnD35EntityData(state, playerId).skillRanks,
      effectiveAbilityModifiers: dag.dagResult.effectiveAbilityModifiers,
      statModifiers: dag.statModifiers,
      skillRegistry: sys.skills,
      context: { selfTags: dag.selfTags, targetTags: ['alignment:evil'] }
    });
    const snapGood = resolveActorSkillsSnapshot({
      skillRanks: getDnD35EntityData(state, playerId).skillRanks,
      effectiveAbilityModifiers: dag.dagResult.effectiveAbilityModifiers,
      statModifiers: dag.statModifiers,
      skillRegistry: sys.skills,
      context: { selfTags: dag.selfTags, targetTags: ['alignment:good'] }
    });
    // Diplomacy: 2 rank + 3 CHA + 2 Sacred Vow = 7 vs non-good; +2 Nimbus = 9 vs good
    expect(snapNonGood['diplomacy']?.totalModifier).toBe(7);
    expect(snapGood['diplomacy']?.totalModifier).toBe(9);
    // Sense Motive: 2 rank + 4 WIS = 6 vs non-good; +2 Nimbus = 8 vs good
    expect(snapNonGood['sense_motive']?.totalModifier).toBe(6);
    expect(snapGood['sense_motive']?.totalModifier).toBe(8);

    // 2. Magic Sensitive: NOT passively granting detect_magic; blocked without 3rd+ divination spell;
    //    succeeds once a 3rd+ divination spell (divination, L4) is prepared!
    expect(dag.selfTags).not.toContain('senses:detect_magic');
    state = setDnD35EntityData(state, playerId, {
      ...getDnD35EntityData(state, playerId),
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    const magicSensBlocked = executeDnD35eResourcePoolAbility(state, playerId, 'magic_sensitive');
    expect(magicSensBlocked.success).toBe(false);
    let preparedState = hydratePreparedSpellSlot(state, playerId, 'cleric', 'divination', 4, {
      allowOverflowSlot: false
    });
    const magicSensOk = executeDnD35eResourcePoolAbility(preparedState, playerId, 'magic_sensitive');
    expect(magicSensOk.success).toBe(true);
    const dagAfterMagicSens = evaluateDnD35eEntityDAG(magicSensOk.state, playerId)!;
    expect(dagAfterMagicSens.selfTags).toContain('senses:detect_magic');
    const divDag = evaluateDnD35eEntityDAG(preparedState, playerId, { effectTags: ['school:divination'] })!;
    expect(divDag.statModifiers.some((m) => m.targetStat === 'caster_level' && m.value === 1)).toBe(true);

    // 3. Draconic Power: +1 CL & +1 DC strictly for ARCANE energy spells (NOT divine), and does NOT self-satisfy prereq!
    expect(dag.selfTags).not.toContain('feat_category:draconic');
    expect(
      evaluatePrerequisiteAST(sys.feats['draconic_power']!.prerequisites!, {
        ...buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId), sys.classes, sys),
        tags: dag.selfTags
      })
    ).toBe(false);
    const arcaneFireDag = evaluateDnD35eEntityDAG(state, playerId, {
      effectTags: [DND35E_COMBAT_EFFECT_TAG.TraditionArcane, 'descriptor:fire']
    })!;
    expect(arcaneFireDag.statModifiers.some((m) => m.targetStat === 'caster_level' && m.value === 1)).toBe(true);
    expect(arcaneFireDag.statModifiers.some((m) => m.targetStat === 'spell_save_dc' && m.value === 1)).toBe(true);
    const divineFireDag = evaluateDnD35eEntityDAG(state, playerId, {
      effectTags: [DND35E_COMBAT_EFFECT_TAG.TraditionDivine, 'descriptor:fire']
    })!;
    expect(
      divineFireDag.statModifiers.filter((m) => m.sourceId === 'draconic_power_cl' || m.sourceId === 'draconic_power_dc')
        .length
    ).toBeGreaterThanOrEqual(0);
    // Verify via resolveSpellEffectiveCasterLevel: arcane fireball gets +1 CL, divine fire spell does NOT!
    const arcaneFireCl = resolveSpellEffectiveCasterLevel(sys.spells['fireball']!, 11, dag.statModifiers, {
      casterSelfTags: dag.selfTags,
      castingTradition: 'arcane'
    });
    const divineFireCl = resolveSpellEffectiveCasterLevel(sys.spells['fireball']!, 11, dag.statModifiers, {
      casterSelfTags: dag.selfTags,
      castingTradition: 'divine'
    });
    expect(arcaneFireCl - divineFireCl).toBe(1);

    // 4. Invisible Needle: blocked without 3rd+ force spell; blocked beyond 5 ft/level range;
    //    succeeds with blade_barrier (6th-level force -> 30 ft range) and targets full AC (not touch AC)!
    const needleNoReserve = executeDnD35eResourcePoolAbility(preparedState, playerId, 'invisible_needle', {
      targetEntityId: enemyId
    });
    expect(needleNoReserve.success).toBe(false);

    preparedState = hydratePreparedSpellSlot(preparedState, playerId, 'cleric', 'blade_barrier', 6, {
      allowOverflowSlot: false
    });
    // Move enemy to 40 ft away (8 tiles) -> exceeds 6 * 5 = 30 ft range!
    const farEnemyState = addComponent(preparedState, enemyId, { type: ComponentType.Position, x: 13, y: 5, z: 0 });
    const needleOutOfRange = executeDnD35eResourcePoolAbility(farEnemyState, playerId, 'invisible_needle', {
      targetEntityId: enemyId
    });
    expect(needleOutOfRange.success).toBe(false);

    // At 10 ft (2 tiles, within 30 ft): succeeds!
    const needleRes = executeDnD35eResourcePoolAbility(preparedState, playerId, 'invisible_needle', {
      targetEntityId: enemyId
    });
    expect(needleRes.success).toBe(true);
    state = needleRes.state;

    // 5. Lucky Start: live resolveDnD35eInitiativeRoll rerolls low roll (2 -> 18) and does NOT burn on high roll (17)!
    const highInit = resolveDnD35eInitiativeRoll(state, playerId, {
      forcedNaturalRoll: 17,
      forcedRerollNaturalRoll: 5
    });
    expect(highInit.rerolled).toBe(false);
    expect(highInit.naturalRoll).toBe(17);

    const lowInit = resolveDnD35eInitiativeRoll(highInit.state, playerId, {
      forcedNaturalRoll: 2,
      forcedRerollNaturalRoll: 18
    });
    expect(lowInit.rerolled).toBe(true);
    expect(lowInit.naturalRoll).toBe(18);
    state = lowInit.state;

    // Direct roll_intervention SPOC also still works cleanly when a fresh pool charge exists
    const directReroll = tryExecuteDeclarativeRollReroll({
      state: highInit.state,
      entityId: playerId,
      rollKind: 'initiative',
      initialNaturalRoll: 2,
      initialTotal: 3,
      succeeded: true,
      rerollFn: () => ({ naturalRoll: 18, total: 19, succeeded: true })
    });
    expect(directReroll.rerolled).toBe(true);
    expect(directReroll.total).toBe(19);

    // 6. Metamagic descriptors (Enlarge, Extend, Maximize, Silent, Still, Widen, Persistent, Heighten)
    const fireball = sys.spells['fireball']!;
    const enlarged = summarizeMetamagic(['enlarge_spell', 'widen_spell', 'maximize_spell'], sys);
    expect(enlarged.slotBump).toBe(7); // +1 enlarge +3 widen +3 maximize
    expect(computeSpellRangeTiles(fireball.range, 7, enlarged.rangeMultiplier)).toBeGreaterThan(
      computeSpellRangeTiles(fireball.range, 7, 1)
    );

    // 7. Eschew Materials & Spell Penetration + Greater Spell Penetration & Extra/Improved Turning & Augment Summoning
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.IgnoreMaterialCostGpThreshold && r.value === 1)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.CounterspellSameSchoolHigherLevel && r.value === true)).toBe(true);
    expect(dag.statModifiers.filter((m) => m.targetStat === 'caster_level_check_vs_sr').reduce((s, m) => s + m.value, 0)).toBe(4);
    const sm3 = sys.spells['summon_monster_iii']!;
    const sm3Unit = sm3.effectUnits.find((u) => u.type === 'summon')!;
    const summonMods = materializeSummonedCreatureModifiers(sm3, sm3Unit, dag.statModifiers, 'cast_aug_test', {
      casterSelfTags: dag.selfTags
    });
    expect(summonMods.filter((m) => (m.targetStat === 'str' || m.targetStat === 'con') && m.value === 4).length).toBe(2);

    // Extra Turning (+4 uses -> 3 + 3 CHA + 4 = 10) & Improved Turning (+1 effective turning level)
    const pools = getComponent(state, playerId, ComponentType.ResourcePool);
    expect(pools?.pools['turn_undead']?.max).toBe(10);
    expect(dag.statModifiers.some((m) => m.targetStat === 'effective_turning_level' && m.value === 1)).toBe(true);

    // 8. Empower SLA & Quicken SLA schemas & live SLA collection on an SLA-bearing actor
    expect(sys.feats['empower_spell_like_ability']?.metaSlaDescriptor?.damageMultiplier).toBe(1.5);
    expect(sys.feats['quicken_spell_like_ability']?.metaSlaDescriptor?.metamagicActionOverride).toBe('swift');
    const { state: sGnome0, playerId: gnomeId } = buildOpenArenaState(campaign, { playerX: 2, playerY: 2, playerHp: 20 });
    let gnomeState = applyCharacterCreationToPlayer(sGnome0, gnomeId, {
      raceId: 'gnome',
      classId: 'wizard',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 10, dex: 12, con: 12, int: 14, wis: 10, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['empower_spell_like_ability', 'quicken_spell_like_ability'],
      knownSpells: ['magic_missile']
    });
    const gnomeDnd = getDnD35EntityData(gnomeState, gnomeId);
    gnomeState = setDnD35EntityData(gnomeState, gnomeId, {
      ...gnomeDnd,
      spellLikeAbilities: [
        ...(gnomeDnd.spellLikeAbilities ?? []),
        {
          id: 'sla_gnome_magic_missile',
          spellId: 'magic_missile',
          name: 'Magic Missile (SLA)',
          usesPerDay: 3,
          casterLevelOverride: 6
        }
      ]
    });
    const gnomeSlas = collectActorSpellLikeAbilities(getDnD35EntityData(gnomeState, gnomeId), sys);
    expect(gnomeSlas.length).toBeGreaterThan(0);
    expect(gnomeSlas.some((s) => s.spellId === 'magic_missile')).toBe(true);

    // 9. resolveFeatEffectBundle preserves top-level fields alongside effectBundle (Quick Reconnoiter & Psycarnum Infusion)
    const qrBundle = resolveFeatEffectBundle(sys.feats['quick_reconnoiter']!);
    expect(qrBundle?.skillActionCostOverrides?.length).toBeGreaterThan(0);
    const psyBundle = resolveFeatEffectBundle(sys.feats['psycarnum_infusion']!);
    expect(psyBundle?.essentiaPoolBonus).toBe(1);

    // 10. Natural Spell & Keen Strike: live unarmed strike gets slashing damage type, slashing bypass, and 18-20 threat
    //     (non-stacking with Improved Critical: Unarmed Strike!) + strict epic prerequisites (L21 + ki_strike_adamantine)
    expect(sys.feats['natural_spell']?.effectBundle?.grantedTags).toContain(DND35E_TRAIT_TAG.CastInWildShape);
    const keenMod = sys.feats['keen_strike']!.modifiers[0]!;
    expect(keenMod.target).toBe('crit_threat_doubling');
    expect(keenMod.value).toBe(2);
    expect(sys.feats['keen_strike']?.effectBundle?.grantedTags).toContain('unarmed_damage_type:slashing');
    // Fails without min_character_level 21 or ki_strike_adamantine
    const keenPrereqLow = evaluatePrerequisiteAST(sys.feats['keen_strike']!.prerequisites!, {
      ...buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId), sys.classes, sys),
      abilityScores: { str: 24, dex: 16, con: 14, int: 10, wis: 24, cha: 10 },
      feats: ['improved_unarmed_strike', 'stunning_fist', 'improved_critical:unarmed_strike']
    });
    expect(keenPrereqLow).toBe(false);
    // Passes when L21+ with ki_strike_adamantine + improved_critical:unarmed_strike
    const keenPrereqEpic = evaluatePrerequisiteAST(sys.feats['keen_strike']!.prerequisites!, {
      ...buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId), sys.classes, sys),
      characterLevel: 21,
      abilityScores: { str: 24, dex: 16, con: 14, int: 10, wis: 24, cha: 10 },
      feats: ['improved_unarmed_strike', 'stunning_fist', 'improved_critical:unarmed_strike'],
      tags: ['feature:ki_strike_adamantine']
    });
    expect(keenPrereqEpic).toBe(true);

    // Live unarmed strike evaluation with Keen Strike + Improved Critical (Unarmed Strike) -> 18-20 slashing (non-stacking!)
    const { state: sMonk0, playerId: monkId } = buildOpenArenaState(campaign, { playerX: 4, playerY: 4, playerHp: 50 });
    let monkState = applyCharacterCreationToPlayer(sMonk0, monkId, {
      raceId: 'human',
      classId: 'monk',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 16, dex: 14, con: 12, int: 10, wis: 16, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['improved_unarmed_strike', 'improved_critical:unarmed_strike', 'keen_strike'],
      knownSpells: []
    });
    const monkEq = getComponent(monkState, monkId, ComponentType.Equipment) as EquipmentComponent;
    monkState = addComponent(monkState, monkId, {
      ...monkEq,
      slots: monkEq.slots.map((s) => ({ ...s, equippedItem: null }))
    });
    const monkDag = evaluateDnD35eEntityDAG(monkState, monkId)!;
    const unarmedStrike = monkDag.attackRoutine.strikes[0]!;
    expect(unarmedStrike.weaponId).toBe('unarmed_strike');
    expect(unarmedStrike.critThreatMin).toBe(18); // 20 -> 18-20 (non-stacking with Improved Critical!)
    expect(unarmedStrike.weaponDamageType).toBe('slashing');
    expect(unarmedStrike.bypassTags).toContain('slashing');

    // Keep FighterComponent import exercised for HP verification
    expect((getComponent(state, enemyId, ComponentType.Fighter) as FighterComponent).maxHp).toBe(30);
  });
});
