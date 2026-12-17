import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { buildPrerequisiteContextForActor } from '../../src/rulesets/dnd35e/builder/builder_prereq_context.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { resolveActorAttackRoutine } from '../../src/rulesets/dnd35e/combat/attack_routine.ts';
import { resolveCleaveFollowupEligibility } from '../../src/rulesets/dnd35e/combat/cleave_whirlwind.ts';
import { resolveOnDropCleaveFollowup } from '../../src/rulesets/dnd35e/combat/combat_exchange_phases.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { tryExecuteDeclarativeRollReroll } from '../../src/rulesets/dnd35e/combat/roll_intervention.ts';
import {
  DND35E_PROFICIENCY_TAG,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { evaluateNonproficiencyPenalty } from '../../src/rulesets/dnd35e/equipment/item_inheritance.ts';
import { resolveAllEquippedWeaponProfiles } from '../../src/rulesets/dnd35e/equipment_physics.ts';
import { materializeSummonedCreatureModifiers } from '../../src/rulesets/dnd35e/magic/spell_modifiers.ts';
import { applyEightHourRestToActor } from '../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { collectActorSpellLikeAbilities } from '../../src/rulesets/dnd35e/magic/sla_scaling.ts';
import { computeSpellRangeTiles, summarizeMetamagic } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { resolveActorSkillsSnapshot } from '../../src/rulesets/dnd35e/skills/skill_synergies.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { getActiveLightEmitters } from '../../src/systems/light_emitter.system.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import { ComponentType, type EquipmentComponent, type InventoryComponent, toItemInstanceId } from '../../src/types/components.types.ts';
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
    expect(dag.selfTags).toContain(DND35E_TRAIT_TAG.SleepWithoutArmorFatigue);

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

    // Mobility: +0 AC normally, +4 dodge AC against movement AoO
    const dagAoo = evaluateDnD35eEntityDAG(state, playerId, { effectTags: ['aoo:movement'] })!;
    expect(dagAoo.dagResult.acResolution.total - dag.dagResult.acResolution.total).toBe(4);
    expect(dag.dagResult.touchAcResolution.total).toBe(2); // +1 small size +1 dodge (excludes +3 natural armor & worn armor!)
    expect(dag.dagResult.acBreakdown.fullAC - dag.dagResult.acBreakdown.touchAC).toBeGreaterThanOrEqual(3);

    // Endurance: conditional +4 Swim nonlethal & +4 Fort vs env, plus sleeping in medium armor avoids fatigue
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
    const rested = applyEightHourRestToActor(state, playerId);
    expect(getDnD35EntityData(rested.state, playerId).conditions).not.toContain('fatigued');

    // Diehard & Combat Reflexes ruleOverrides live
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.AutoStabilizeNegativeHp && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ActWhileNegativeHp && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.BonusAooFromDex && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.AooWhileFlatFooted && r.value === true)).toBe(true);
    const syncedBudget = dnd35eRulesetContract.onCombatStart?.(rested.state, playerId);
    const postBudget = getDnD35EntityData(syncedBudget ?? rested.state, playerId).actionBudget;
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

    // Rapid Shot StatModifier active under stance:rapid_shot on ranged attack
    const withStance = setDnD35EntityData(state, playerId, {
      ...getDnD35EntityData(state, playerId),
      activeStances: ['stance:rapid_shot']
    });
    const rangedDag = evaluateDnD35eEntityDAG(withStance, playerId, { effectTags: ['ranged', 'attack:ranged'] })!;
    expect(rangedDag.statModifiers.some((m) => m.targetStat === 'extra_full_bab_attacks' && m.value === 1)).toBe(true);
    const rangedHit = resolveDnD35eRangedAttack(withStance, playerId, targetId, {
      distanceFt: 20,
      rangeIncrementFt: 60,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoRemaining: 10
    });
    expect(rangedHit.state).toBeDefined();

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
      knownSpells: ['cure_light_wounds', 'fireball', 'magic_missile', 'detect_magic']
    });
    for (let i = 0; i < 6; i++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'cleric',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }

    const dag = evaluateDnD35eEntityDAG(state, playerId)!;
    // Nimbus of Light: passive 5-ft bright / 10-ft shadowy light emitter + Diplomacy/Sense Motive +2
    const emitters = getActiveLightEmitters(state);
    const nimbusEmitter = emitters.find((e) => e.emitterEntityId === playerId);
    expect(nimbusEmitter?.radiusFt).toBe(5);
    expect(nimbusEmitter?.shadowyRadiusFt).toBe(10);
    const snap = resolveActorSkillsSnapshot({
      skillRanks: getDnD35EntityData(state, playerId).skillRanks,
      effectiveAbilityModifiers: dag.dagResult.effectiveAbilityModifiers,
      statModifiers: dag.statModifiers,
      skillRegistry: sys.skills
    });
    expect(snap['diplomacy']?.totalModifier).toBe(2 + 3 + 2); // 2 rank + 3 CHA + 2 Nimbus
    expect(snap['sense_motive']?.totalModifier).toBe(2 + 4 + 2); // 2 rank + 4 WIS + 2 Nimbus

    // Magic Sensitive: detect_magic_active + +1 divination CL
    expect(dag.selfTags).toContain('senses:detect_magic');
    const divDag = evaluateDnD35eEntityDAG(state, playerId, { effectTags: ['school:divination'] })!;
    expect(divDag.statModifiers.some((m) => m.targetStat === 'caster_level' && m.value === 1)).toBe(true);

    // Draconic Power: +1 CL and +1 Save DC for energy descriptors
    const fireDag = evaluateDnD35eEntityDAG(state, playerId, { effectTags: ['descriptor:fire'] })!;
    expect(fireDag.statModifiers.some((m) => m.targetStat === 'caster_level' && m.value === 1)).toBe(true);
    expect(fireDag.statModifiers.some((m) => m.targetStat === 'spell_save_dc' && m.value === 1)).toBe(true);

    // Invisible Needle: ranged_touch_ray reserve pool deals force damage to hostile enemy
    const needleRes = executeDnD35eResourcePoolAbility(state, playerId, 'invisible_needle', {
      targetEntityId: enemyId
    });
    expect(needleRes.success).toBe(true);
    state = needleRes.state;

    // Lucky Start: rerolls an initiative roll via roll_intervention SPOC
    const initReroll = tryExecuteDeclarativeRollReroll({
      state,
      entityId: playerId,
      rollKind: 'initiative',
      initialNaturalRoll: 2,
      initialTotal: 3,
      succeeded: true,
      rerollFn: () => ({ naturalRoll: 18, total: 19, succeeded: true })
    });
    expect(initReroll.rerolled).toBe(true);
    expect(initReroll.total).toBe(19);
    state = initReroll.state;

    // Metamagic descriptors (Enlarge, Extend, Maximize, Silent, Still, Widen, Persistent, Heighten)
    const fireball = sys.spells['fireball']!;
    const enlarged = summarizeMetamagic(['enlarge_spell', 'widen_spell', 'maximize_spell'], sys);
    expect(enlarged.slotBump).toBe(7); // +1 enlarge +3 widen +3 maximize
    expect(computeSpellRangeTiles(fireball.range, 7, enlarged.rangeMultiplier)).toBeGreaterThan(
      computeSpellRangeTiles(fireball.range, 7, 1)
    );

    // Eschew Materials & Spell Penetration + Greater Spell Penetration & Extra/Improved Turning & Augment Summoning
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

    // Empower SLA & Quicken SLA schemas & prerequisites valid + live SLA collect works
    expect(sys.feats['empower_spell_like_ability']?.metaSlaDescriptor?.damageMultiplier).toBe(1.5);
    expect(sys.feats['quicken_spell_like_ability']?.metaSlaDescriptor?.metamagicActionOverride).toBe('swift');
    expect(collectActorSpellLikeAbilities(getDnD35EntityData(state, playerId), sys)).toBeDefined();

    // Natural Spell & Keen Strike prerequisites/modifiers
    expect(sys.feats['natural_spell']?.effectBundle?.grantedTags).toContain(DND35E_TRAIT_TAG.CastInWildShape);
    const keenMod = sys.feats['keen_strike']!.modifiers[0]!;
    expect(keenMod.target).toBe('crit_threat_doubling');
    expect(sys.feats['keen_strike']?.effectBundle?.grantedTags).toContain('unarmed_damage_type:slashing');
    const keenPrereq = evaluatePrerequisiteAST(sys.feats['keen_strike']!.prerequisites!, {
      ...buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId), sys.classes, sys),
      abilityScores: { str: 24, dex: 16, con: 14, int: 10, wis: 24, cha: 10 },
      feats: ['improved_unarmed_strike', 'stunning_fist', 'improved_critical:unarmed_strike']
    });
    expect(keenPrereq).toBe(true);
  });
});
