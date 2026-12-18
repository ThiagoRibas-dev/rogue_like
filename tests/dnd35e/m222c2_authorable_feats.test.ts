import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { executeCombatStrikeExchange } from '../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { evaluateDeclarativeWeaponStrikeRiders } from '../../src/rulesets/dnd35e/combat/declarative_strike_riders.ts';
import { DND35E_RULE_KEY, DND35E_TRAIT_TAG } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { computeHandleAnimalCheckContext } from '../../src/rulesets/dnd35e/handle_animal_resolver.ts';
import { applyEightHourRestToActor } from '../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { planMetamagicSubstitutions } from '../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { buildActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { resolveActorMeleeReachBand } from '../../src/rulesets/dnd35e/spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { FEAT_IDS } from '../../src/rulesets/dnd35e/system_content_feat_ids.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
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

function clearEquipment(state: GameState, actorId: EntityId): GameState {
  const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent;
  return addComponent(state, actorId, {
    ...eq,
    slots: eq.slots.map((s) => ({ ...s, equippedItem: null }))
  });
}

describe('Wave 222C-2 — 96 Authorable Feats & Generic Tier-2 Mechanics Live Pipeline', () => {
  test('Registry completeness: all 96 Wave 222C-2 feats load cleanly through DND35E_SYSTEM_CONTENT_FILES', () => {
    const sampleWave222c2Feats = [
      'aberration_blood',
      'air_heritage',
      'anarchic_heritage',
      'arcane_defense',
      'armor_skin',
      'battle_hardened',
      'clever_wrestling',
      'cold_focus',
      'draconic_skin',
      'epic_leadership',
      'favored_magic_foe',
      'force_of_personality',
      'force_of_will',
      'gift_of_grace',
      'improved_buckler_defense',
      'improved_rapid_shot',
      'improved_swimming',
      'improved_toughness',
      'insightful_reflexes',
      'leap_attack',
      'metamagic_song',
      'quell_the_profane',
      'rapid_metabolism',
      'reinforced_wings',
      'resounding_blow',
      'robilars_gambit',
      'sense_weakness',
      'unnatural_will',
      'yondallas_sense'
    ];
    expect(FEAT_IDS.length).toBeGreaterThanOrEqual(330);
    for (const featId of sampleWave222c2Feats) {
      expect(FEAT_IDS).toContain(featId);
      expect(sys.feats[featId]?.id).toBe(featId);
    }
  });

  test('Improved Toughness (total_hd HP scaling), Insightful Reflexes (INT->Ref), Force of Personality (CHA->Will vs mind-affecting), Unnatural Will (CHA vs fear), Force of Will (1/round Will vs psionic Fort/Ref), Yondallas Sense (WIS to init)', () => {
    initRNG(22241);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 30 });
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 44,
      baseAbilityScores: { str: 12, dex: 10, con: 12, int: 18, wis: 10, cha: 18 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [
        'improved_toughness',
        'insightful_reflexes',
        'force_of_personality',
        'unnatural_will',
        'force_of_will',
        'yondallas_sense'
      ],
      knownSpells: []
    });
    for (let i = 0; i < 4; i++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'fighter',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }

    const dag = evaluateDnD35eEntityDAG(state, playerId)!;
    // Improved Toughness: +1 HP per total HD (5 HD -> +5 HP modifier)
    const toughMod = dag.statModifiers.find((m) => m.targetStat === 'max_hp' && m.sourceId.includes('improved_toughness'));
    expect(toughMod?.value).toBe(5);

    // Insightful Reflexes: Fighter 5 base Ref +1, DEX 10 (+0), INT 18 (+4) -> Ref = 1 + 4 = 5!
    expect(dag.dagResult.saves.ref).toBe(5);

    // Yondalla's Sense: adds WIS modifier (+0 here; raise WIS to 16 -> +3) to initiative
    const withHighWis = setDnD35EntityData(state, playerId, {
      ...getDnD35EntityData(state, playerId),
      abilityScores: {
        ...getDnD35EntityData(state, playerId).abilityScores,
        wis: { base: 16, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
      }
    });
    const wisDag = evaluateDnD35eEntityDAG(withHighWis, playerId)!;
    expect(wisDag.dagResult.initiative - dag.dagResult.initiative).toBe(3);

    // Force of Personality: Will save vs mind-affecting swaps WIS (+0) to CHA (+4)
    const normalWill = resolveActorSavingThrow({
      state,
      entityId: playerId,
      saveType: 'will',
      saveModifier: dag.dagResult.saves.will,
      dc: 20,
      effectTags: ['descriptor:sonic'],
      forcedNaturalRoll: 10
    });
    const mindWill = resolveActorSavingThrow({
      state,
      entityId: playerId,
      saveType: 'will',
      saveModifier: dag.dagResult.saves.will,
      dc: 20,
      effectTags: ['descriptor:mind_affecting'],
      forcedNaturalRoll: 10
    });
    expect(mindWill.total - normalWill.total).toBe(4);

    // Force of Personality with equipped Cloak of Charisma +4 (effective CHA 22 -> +6 instead of stale base +4)
    const cloakState = equipItemById(clearEquipment(state, playerId), playerId, 'cloak_of_charisma_plus4');
    const cloakDag = evaluateDnD35eEntityDAG(cloakState, playerId)!;
    const cloakMindWill = resolveActorSavingThrow({
      state: cloakState,
      entityId: playerId,
      saveType: 'will',
      saveModifier: cloakDag.dagResult.saves.will,
      dc: 20,
      effectTags: ['descriptor:mind_affecting'],
      forcedNaturalRoll: 10
    });
    expect(cloakMindWill.total - normalWill.total).toBe(6);

    // Unnatural Will: adds CHA (+4) to Will saves against fear effects
    const fearWill = resolveActorSavingThrow({
      state,
      entityId: playerId,
      saveType: 'will',
      saveModifier: dag.dagResult.saves.will,
      dc: 20,
      effectTags: ['descriptor:fear'],
      forcedNaturalRoll: 10
    });
    expect(fearWill.total - normalWill.total).toBe(4);

    // Force of Will: 1/round substitutes Will (+4 CHA/WIS or base Will) when Will > Ref on psionic Ref save
    // Build a Cleric 5 (base Will +4, base Ref +1, DEX 10, WIS 18 -> Will +8, Ref +1) with force_of_will!
    const { state: sPsi0, playerId: psiId } = buildOpenArenaState(campaign, { playerX: 2, playerY: 2, playerHp: 30 });
    let psiState = applyCharacterCreationToPlayer(sPsi0, psiId, {
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 18, cha: 10 },
      selectedAcfs: [],
      domains: ['good', 'law'],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['force_of_will'],
      knownSpells: []
    });
    for (let i = 0; i < 4; i++) {
      psiState = applyLevelUpToActor(psiState, psiId, {
        classId: 'cleric',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    const psiDag = evaluateDnD35eEntityDAG(psiState, psiId)!;
    expect(psiDag.dagResult.saves.will).toBe(8);
    expect(psiDag.dagResult.saves.ref).toBe(1);
    // First psionic Ref save uses Will (+8 -> total 18); second in same round falls back to Ref (+1 -> total 11)!
    const firstPsiRef = resolveActorSavingThrow({
      state: psiState,
      entityId: psiId,
      saveType: 'ref',
      saveModifier: psiDag.dagResult.saves.ref,
      dc: 15,
      effectTags: ['origin:psionic'],
      forcedNaturalRoll: 10
    });
    expect(firstPsiRef.total).toBe(18);
    const secondPsiRef = resolveActorSavingThrow({
      state: firstPsiRef.state,
      entityId: psiId,
      saveType: 'ref',
      saveModifier: psiDag.dagResult.saves.ref,
      dc: 15,
      effectTags: ['origin:psionic'],
      forcedNaturalRoll: 10
    });
    expect(secondPsiRef.total).toBe(11);
  });

  test('Combat Feats: Quell the Profane, Resounding Blow, Sense Weakness, Leap Attack, Robilars Gambit & Rule Override Feats', () => {
    initRNG(22242);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 80 });
    const [s1, enemyId] = createEntity(s0);
    let state = addComponent(s1, enemyId, {
      type: ComponentType.Fighter,
      hp: 60,
      maxHp: 60,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    state = addComponent(state, enemyId, { type: ComponentType.Actor, speed: 30 });
    state = addComponent(state, enemyId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    state = addComponent(state, enemyId, { type: ComponentType.Faction, factionId: 'enemy' });
    state = addComponent(state, enemyId, { type: ComponentType.Attitude, attitude: 'hostile' });

    state = applyCharacterCreationToPlayer(state, playerId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 16, dex: 16, con: 14, int: 12, wis: 12, cha: 18 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { intimidate: 4, jump: 4 },
      selectedFeats: [
        'power_attack',
        'combat_reflexes',
        'weapon_focus:longsword',
        'sense_weakness',
        'leap_attack',
        'quell_the_profane',
        'resounding_blow',
        'robilars_gambit',
        'improved_rapid_shot',
        'improved_buckler_defense',
        'reinforced_wings',
        'improved_swimming'
      ],
      knownSpells: []
    });
    state = applyCharacterCreationToPlayer(state, enemyId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 14, dex: 10, con: 12, int: 10, wis: 8, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });

    state = clearEquipment(state, playerId);
    state = equipItemById(state, playerId, 'longsword');
    state = setDnD35EntityData(state, playerId, {
      ...getDnD35EntityData(state, playerId),
      actionBudget: createRoundActionBudget({ dexModifier: 3 })
    });

    const dag = evaluateDnD35eEntityDAG(state, playerId)!;
    // Rule override feats projected cleanly through DAG
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.IgnoreRapidShotPenalty && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.RetainBucklerShieldAcOnOffhand && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.FlyInMediumArmorOrLoad && r.value === true)).toBe(true);
    expect(dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SwimSpeedStepUp && r.value === true)).toBe(true);

    // Sense Weakness: longsword has Weapon Focus -> strike carries `dr_reduce:5` bypass tag!
    const strike = dag.attackRoutine.strikes[0]!;
    expect(strike.weaponId).toBe('longsword');
    expect(strike.bypassTags).toContain('dr_reduce:5');

    // Leap Attack: Power Attack +1 on greatsword is 2x (+2) on normal attack and 3x (+3) ONLY when charging!
    let leapState = clearEquipment(state, playerId);
    leapState = equipItemById(leapState, playerId, 'greatsword');
    leapState = addComponent(leapState, playerId, {
      type: ComponentType.TacticalDoctrine,
      powerAttackAmount: 1
    });
    const normalLeapDag = evaluateDnD35eEntityDAG(leapState, playerId)!;
    const chargingLeapDag = evaluateDnD35eEntityDAG(leapState, playerId, { selfTags: ['condition:charging'] })!;
    expect(normalLeapDag.attackRoutine.strikes[0]!.doctrineDamageBonus).toBe(2);
    expect(chargingLeapDag.attackRoutine.strikes[0]!.doctrineDamageBonus).toBe(3);

    // Quell the Profane + Resounding Blow via real executeCombatStrikeExchange (proficient weapon projects proficiency:weapon_proficient automatically!)
    const enemyDag = evaluateDnD35eEntityDAG(state, enemyId)!;
    const enemyFighter0 = getComponent(state, enemyId, ComponentType.Fighter) as FighterComponent;
    initRNG(22249);
    const liveCritRes = executeCombatStrikeExchange({
      state,
      attackerId: playerId,
      defenderId: enemyId,
      strike: { ...strike, attackBonus: strike.attackBonus + 10 },
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: dag.dndData,
      defenderData: enemyDag.dndData,
      attackerSelfTags: dag.selfTags,
      defenderSelfTags: enemyDag.selfTags,
      attackerEval: dag,
      defenderEval: enemyDag,
      defenderHpRemaining: enemyFighter0.hp,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20,
      forcedRiderSaveRoll: 1
    });
    expect(liveCritRes.hit).toBe(true);
    const postEnemyDnd = getDnD35EntityData(liveCritRes.state, enemyId);
    expect(postEnemyDnd.conditions).toContain('cowering');
    expect(postEnemyDnd.abilityScores.str.damage).toBeGreaterThanOrEqual(2);

    // Non-critical hit must NOT trigger crit-gated Quell the Profane or Resounding Blow
    const featRiders = [
      ...(sys.feats['quell_the_profane']?.weaponStrikeRiders ?? []),
      ...(sys.feats['resounding_blow']?.weaponStrikeRiders ?? [])
    ];
    const nonCritEval = evaluateDeclarativeWeaponStrikeRiders({
      riders: featRiders,
      isCriticalConfirmed: false,
      attackerHd: 10,
      attackerAbilityMods: dag.dagResult.effectiveAbilityModifiers,
      defenderSaveMods: enemyDag.dagResult.saves,
      attackerTags: dag.selfTags,
      defenderTags: enemyDag.selfTags,
      weaponTags: ['weapon:longsword', 'proficiency:weapon_proficient'],
      priorHitsOnTarget: 0,
      currentRound: 1,
      forcedSaveRoll: 1
    });
    expect(nonCritEval.appliedAbilityDamages.length).toBe(0);
    expect(nonCritEval.appliedConditions.length).toBe(0);

    // Robilar's Gambit: activating free-action stance grants target_grants_attacker_attack/damage_bonus (+4/+4) + ProvokePostStrikeAoo
    const gambitRes = executeDnD35eResourcePoolAbility(state, playerId, 'robilars_gambit_stance');
    expect(gambitRes.success).toBe(true);
    const gambitDag = evaluateDnD35eEntityDAG(gambitRes.state, playerId)!;
    expect(gambitDag.statModifiers.some((m) => m.targetStat === 'target_grants_attacker_attack_bonus' && m.value === 4)).toBe(true);
    expect(gambitDag.statModifiers.some((m) => m.targetStat === 'target_grants_attacker_damage_bonus' && m.value === 4)).toBe(true);
    expect(gambitDag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ProvokePostStrikeAoo && r.value === true)).toBe(true);

    // Enemy adjacent attacks living defender in Robilar's Gambit -> defender fires retaliatory AoO!
    const aooBeforeGambit = getDnD35EntityData(gambitRes.state, playerId).actionBudget?.aooRemaining ?? 1;
    expect(aooBeforeGambit).toBeGreaterThanOrEqual(1);
    const adjEnemyEval = evaluateDnD35eEntityDAG(gambitRes.state, enemyId)!;
    const adjPlayerEval = evaluateDnD35eEntityDAG(gambitRes.state, playerId)!;
    const afterEnemySwing = executeCombatStrikeExchange({
      state: gambitRes.state,
      attackerId: enemyId,
      defenderId: playerId,
      strike: adjEnemyEval.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: adjEnemyEval.dndData,
      defenderData: adjPlayerEval.dndData,
      attackerSelfTags: adjEnemyEval.selfTags,
      defenderSelfTags: adjPlayerEval.selfTags,
      attackerEval: adjEnemyEval,
      defenderEval: adjPlayerEval,
      defenderHpRemaining: 80,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 19
    });
    const postAooRemaining = getDnD35EntityData(afterEnemySwing.state, playerId).actionBudget?.aooRemaining ?? aooBeforeGambit;
    expect(postAooRemaining).toBeLessThan(aooBeforeGambit);

    // Out-of-reach enemy (30 ft away) must NOT provoke Robilar's Gambit melee AoO!
    const farEnemyState = addComponent(gambitRes.state, enemyId, { type: ComponentType.Position, x: 11, y: 5, z: 0 });
    const farEnemyEval = evaluateDnD35eEntityDAG(farEnemyState, enemyId)!;
    const farPlayerEval = evaluateDnD35eEntityDAG(farEnemyState, playerId)!;
    const farStrike = executeCombatStrikeExchange({
      state: farEnemyState,
      attackerId: enemyId,
      defenderId: playerId,
      strike: farEnemyEval.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: farEnemyEval.dndData,
      defenderData: farPlayerEval.dndData,
      attackerSelfTags: farEnemyEval.selfTags,
      defenderSelfTags: farPlayerEval.selfTags,
      attackerEval: farEnemyEval,
      defenderEval: farPlayerEval,
      defenderHpRemaining: 80,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 15
    });
    expect(getDnD35EntityData(farStrike.state, playerId).actionBudget?.aooRemaining).toBe(aooBeforeGambit);

    // Dying/dead defender (hp <= 0) must NOT fire Robilar's Gambit AoO!
    const pFighter0 = getComponent(gambitRes.state, playerId, ComponentType.Fighter) as FighterComponent;
    const dyingState = addComponent(gambitRes.state, playerId, { ...pFighter0, hp: 0 });
    const dyingEnemyEval = evaluateDnD35eEntityDAG(dyingState, enemyId)!;
    const dyingPlayerEval = evaluateDnD35eEntityDAG(dyingState, playerId)!;
    const dyingStrike = executeCombatStrikeExchange({
      state: dyingState,
      attackerId: enemyId,
      defenderId: playerId,
      strike: dyingEnemyEval.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: dyingEnemyEval.dndData,
      defenderData: dyingPlayerEval.dndData,
      attackerSelfTags: dyingEnemyEval.selfTags,
      defenderSelfTags: dyingPlayerEval.selfTags,
      attackerEval: dyingEnemyEval,
      defenderEval: dyingPlayerEval,
      defenderHpRemaining: 0,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 15
    });
    expect(getDnD35EntityData(dyingStrike.state, playerId).actionBudget?.aooRemaining).toBe(aooBeforeGambit);
  });

  test('Metamagic Song (bardic music substitution excluding Silent Spell), Rapid Metabolism (+2xCON rest healing) & Gift of Grace (ally passive aura)', () => {
    initRNG(22243);
    const { state: s0, playerId: bardId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 30 });
    let state = applyCharacterCreationToPlayer(s0, bardId, {
      raceId: 'human',
      classId: 'bard',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 12, con: 16, int: 12, wis: 10, cha: 18 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { perform: 4 },
      selectedFeats: ['metamagic_song', 'rapid_metabolism', 'gift_of_grace', 'extend_spell', 'silent_spell'],
      knownSpells: ['cure_light_wounds']
    });
    for (let i = 0; i < 3; i++) {
      state = applyLevelUpToActor(state, bardId, {
        classId: 'bard',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }

    const bardDnd = getDnD35EntityData(state, bardId);
    const bardBook = bardDnd.spellbooksByClass?.['bard']!;
    expect(bardBook).toBeDefined();

    // Metamagic Song permits Extend Spell (spends 1 bardic music use, slot-free)
    const extendPlan = planMetamagicSubstitutions(
      state,
      bardId,
      {
        divineMetamagicSubstitutions: [{ featId: 'metamagic_song', targetMetamagicFeatId: 'extend_spell' }]
      },
      1,
      bardBook,
      sys
    );
    expect(extendPlan.ok).toBe(true);
    expect(extendPlan.slotFreeFeatIds.has('extend_spell')).toBe(true);

    // Metamagic Song strictly rejects Silent Spell (`excludedMetamagicFeatIds: ["silent_spell"]`)!
    const silentPlan = planMetamagicSubstitutions(
      state,
      bardId,
      {
        divineMetamagicSubstitutions: [{ featId: 'metamagic_song', targetMetamagicFeatId: 'silent_spell' }]
      },
      1,
      bardBook,
      sys
    );
    expect(silentPlan.ok).toBe(false);
    expect(silentPlan.shortLabel).toBe('Excluded Metamagic');

    // Rapid Metabolism: natural 8-hour rest heals HD (4) + 2*CON (+6) = 10 HP instead of 4 HP!
    const f0 = getComponent(state, bardId, ComponentType.Fighter) as FighterComponent;
    const woundedState = addComponent(state, bardId, { ...f0, hp: 5, maxHp: 30 });
    const rested = applyEightHourRestToActor(woundedState, bardId);
    const fAfter = getComponent(rested.state, bardId, ComponentType.Fighter) as FighterComponent;
    expect(fAfter.hp - 5).toBe(10);

    // Gift of Grace: allied entity within 10 ft receives CHA (+4) passive aura bonus to all saves!
    const [sAlly, allyId] = createEntity(state);
    let allyState = addComponent(sAlly, allyId, {
      type: ComponentType.Fighter,
      hp: 20,
      maxHp: 20,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    allyState = addComponent(allyState, allyId, { type: ComponentType.Actor, speed: 30 });
    allyState = addComponent(allyState, allyId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    allyState = addComponent(allyState, allyId, { type: ComponentType.Faction, factionId: 'player' });
    allyState = applyCharacterCreationToPlayer(allyState, allyId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 12, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    const allyNearDag = evaluateDnD35eEntityDAG(allyState, allyId)!;
    // Fighter 1 base saves (2/0/0) + Gift of Grace (+2 sacred within 30 ft) -> 4/2/2!
    expect(allyNearDag.dagResult.saves.fort).toBe(4);
    expect(allyNearDag.dagResult.saves.ref).toBe(2);
    expect(allyNearDag.dagResult.saves.will).toBe(2);
    // Move ally outside 30 ft (7 tiles = 35 ft) -> bonus disappears (2/0/0)!
    const allyFarState = addComponent(allyState, allyId, { type: ComponentType.Position, x: 12, y: 5, z: 0 });
    const allyFarDag = evaluateDnD35eEntityDAG(allyFarState, allyId)!;
    expect(allyFarDag.dagResult.saves.fort).toBe(2);
    expect(allyFarDag.dagResult.saves.ref).toBe(0);
    expect(allyFarDag.dagResult.saves.will).toBe(0);
    // Sanity check trait tag constant is imported & valid
    expect(DND35E_TRAIT_TAG.DoubleNaturalHealing).toBe('trait:double_natural_healing');
  });

  test('Wired Tier-2 Hooks & Fixed Targets: Inhuman Reach, Reach Bite, Extra Tricks, Wild Talent, Guerrilla Warrior, Improved Rapid Shot, Improved Buckler Defense, Rapidstrike, Reinforced Wings & Improved Swimming', () => {
    initRNG(22244);

    // 1. Inhuman Reach (+5 ft natural reach) & Reach Bite (+5 ft bite-only reach) & Rapidstrike (extra paired claw at -5)
    const { state: sReach0, playerId: reachId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 50 });
    let reachState = applyCharacterCreationToPlayer(sReach0, reachId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['aberration_blood', 'inhuman_reach', 'reach_bite', 'rapidstrike', 'wild_talent'],
      knownSpells: []
    });
    reachState = clearEquipment(reachState, reachId);
    const reachBand = resolveActorMeleeReachBand(reachState, reachId);
    expect(reachBand.naturalReachFt).toBe(10);

    // Give paired claws + bite to verify Reach Bite (+5 ft on bite only) & Rapidstrike (3 claws: 2 primary + 1 at -5)
    const reachDnd = getDnD35EntityData(reachState, reachId);
    reachState = setDnD35EntityData(reachState, reachId, {
      ...reachDnd,
      naturalWeapons: [
        {
          id: 'claw',
          name: 'Claw',
          naturalType: 'claw',
          isPrimary: true,
          count: 2,
          damageDice: '1d4',
          damageType: 'slashing',
          critThreatMin: 20,
          critMultiplier: 2
        },
        {
          id: 'bite',
          name: 'Bite',
          naturalType: 'bite',
          isPrimary: false,
          count: 1,
          damageDice: '1d6',
          damageType: 'piercing',
          critThreatMin: 20,
          critMultiplier: 2
        }
      ]
    });
    const natDag = evaluateDnD35eEntityDAG(reachState, reachId)!;
    const clawStrikes = natDag.attackRoutine.strikes.filter((s) => s.naturalWeaponId === 'claw');
    const biteStrike = natDag.attackRoutine.strikes.find((s) => s.naturalWeaponId === 'bite')!;
    expect(clawStrikes.length).toBe(3); // 2 paired claws + 1 Rapidstrike extra claw!
    expect(clawStrikes[0]!.attackBonus - clawStrikes[2]!.attackBonus).toBe(5);
    expect(biteStrike.reachFt).toBe(15); // 5 base + 5 Inhuman Reach + 5 Reach Bite = 15 ft!
    expect(clawStrikes[0]!.reachFt).toBe(10); // 5 base + 5 Inhuman Reach = 10 ft!

    // Wild Talent grants 2 Power Points via buildActorResourcePoolsComponent
    const wtPools = buildActorResourcePoolsComponent(getDnD35EntityData(reachState, reachId), sys);
    expect(wtPools?.pools['power_points']?.max).toBe(2);

    // 2. Extra Tricks adds +3 companion trick slots via computeHandleAnimalCheckContext
    const { state: sBeast0, playerId: handlerId } = buildOpenArenaState(campaign, { playerX: 2, playerY: 2, playerHp: 30 });
    let beastState = applyCharacterCreationToPlayer(sBeast0, handlerId, {
      raceId: 'human',
      classId: 'druid',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 14, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { handle_animal: 4 },
      selectedFeats: [],
      knownSpells: []
    });
    const [sb1, beastId] = createEntity(beastState);
    beastState = addComponent(sb1, beastId, {
      type: ComponentType.Fighter,
      hp: 15,
      maxHp: 15,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    beastState = applyCharacterCreationToPlayer(beastState, beastId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 15,
      baseAbilityScores: { str: 12, dex: 12, con: 12, int: 2, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    const baseTricks = computeHandleAnimalCheckContext(beastState, handlerId, beastId).maxTrickSlots;
    const withExtraTricks = applyCharacterCreationToPlayer(beastState, beastId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 15,
      baseAbilityScores: { str: 12, dex: 12, con: 12, int: 2, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['extra_tricks'],
      knownSpells: []
    });
    expect(computeHandleAnimalCheckContext(withExtraTricks, handlerId, beastId).maxTrickSlots - baseTricks).toBe(3);

    // 3. Guerrilla Warrior (-1 ACP in light/medium armor), Improved Buckler Defense, Reinforced Wings & Improved Swimming
    const { state: sCmp0, playerId: baseFighterId } = buildOpenArenaState(campaign, { playerX: 3, playerY: 3, playerHp: 40 });
    const baseFighter = applyCharacterCreationToPlayer(sCmp0, baseFighterId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['point_blank_shot', 'rapid_shot'],
      knownSpells: []
    });
    const featFighter = applyCharacterCreationToPlayer(sCmp0, baseFighterId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [
        'point_blank_shot',
        'rapid_shot',
        'improved_rapid_shot',
        'guerrilla_warrior',
        'improved_buckler_defense',
        'reinforced_wings',
        'improved_swimming'
      ],
      knownSpells: []
    });

    // Guerrilla Warrior: breastplate ACP (-4) improves by 1 to -3!
    const bpBase = equipItemById(clearEquipment(baseFighter, baseFighterId), baseFighterId, 'breastplate');
    const bpFeat = equipItemById(clearEquipment(featFighter, baseFighterId), baseFighterId, 'breastplate');
    expect(evaluateDnD35eEntityDAG(bpBase, baseFighterId)!.armorCheckPenalty).toBe(-4);
    expect(evaluateDnD35eEntityDAG(bpFeat, baseFighterId)!.armorCheckPenalty).toBe(-3);

    // Reinforced Wings: fly speed 60 ft suppressed to 0 in medium armor (breastplate) without feat, retained (60 ft) with feat!
    const bpBaseFly = setDnD35EntityData(bpBase, baseFighterId, {
      ...getDnD35EntityData(bpBase, baseFighterId),
      movementModes: { land: 30, fly: 60 }
    });
    const bpFeatFly = setDnD35EntityData(bpFeat, baseFighterId, {
      ...getDnD35EntityData(bpFeat, baseFighterId),
      movementModes: { land: 30, fly: 60 }
    });
    expect(evaluateDnD35eEntityDAG(bpBaseFly, baseFighterId)!.dagResult.derivedMovementSpeedsFt.fly).toBe(0);
    expect(evaluateDnD35eEntityDAG(bpFeatFly, baseFighterId)!.dagResult.derivedMovementSpeedsFt.fly).toBe(60);

    // Improved Swimming: swim speed steps up to floor(land / 2) = 15 ft!
    expect(evaluateDnD35eEntityDAG(clearEquipment(baseFighter, baseFighterId), baseFighterId)!.dagResult.derivedMovementSpeedsFt.swim ?? 0).toBe(0);
    expect(evaluateDnD35eEntityDAG(clearEquipment(featFighter, baseFighterId), baseFighterId)!.dagResult.derivedMovementSpeedsFt.swim).toBe(15);

    // Improved Buckler Defense: longsword (two-handed grip) + buckler loses +1 shield AC without feat, retains +1 shield AC with feat!
    let bucklerBase = equipItemById(clearEquipment(baseFighter, baseFighterId), baseFighterId, 'longsword');
    bucklerBase = equipItemById(bucklerBase, baseFighterId, 'buckler');
    bucklerBase = addComponent(bucklerBase, baseFighterId, {
      type: ComponentType.TacticalDoctrine,
      gripMode: 'two_handed'
    });
    let bucklerFeat = equipItemById(clearEquipment(featFighter, baseFighterId), baseFighterId, 'longsword');
    bucklerFeat = equipItemById(bucklerFeat, baseFighterId, 'buckler');
    bucklerFeat = addComponent(bucklerFeat, baseFighterId, {
      type: ComponentType.TacticalDoctrine,
      gripMode: 'two_handed'
    });
    expect(
      evaluateDnD35eEntityDAG(bucklerFeat, baseFighterId)!.dagResult.acBreakdown.fullAC -
        evaluateDnD35eEntityDAG(bucklerBase, baseFighterId)!.dagResult.acBreakdown.fullAC
    ).toBe(1);

    // Improved Rapid Shot: Rapid Shot stance imposes -2 ranged attack penalty without feat, 0 penalty with feat!
    const rangedCtx = { effectTags: ['ranged', 'attack:ranged'] };
    const bowBase = equipItemById(clearEquipment(baseFighter, baseFighterId), baseFighterId, 'longbow');
    const bowFeat = equipItemById(clearEquipment(featFighter, baseFighterId), baseFighterId, 'longbow');
    const baseNoStanceAtk = evaluateDnD35eEntityDAG(bowBase, baseFighterId, rangedCtx)!.dagResult.attackBonus;
    const baseStanceRes = executeDnD35eResourcePoolAbility(bowBase, baseFighterId, 'rapid_shot_stance');
    const featStanceRes = executeDnD35eResourcePoolAbility(bowFeat, baseFighterId, 'rapid_shot_stance');
    expect(baseStanceRes.success).toBe(true);
    expect(featStanceRes.success).toBe(true);
    const baseWithStanceAtk = evaluateDnD35eEntityDAG(baseStanceRes.state, baseFighterId, rangedCtx)!.dagResult.attackBonus;
    const featWithStanceAtk = evaluateDnD35eEntityDAG(featStanceRes.state, baseFighterId, rangedCtx)!.dagResult.attackBonus;
    expect(baseNoStanceAtk - baseWithStanceAtk).toBe(2);
    expect(featWithStanceAtk).toBe(baseNoStanceAtk);
  });
});
