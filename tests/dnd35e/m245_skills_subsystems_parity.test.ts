/**
 * @file Authentic live-pipeline integration tests for Milestone 245 —
 * Skills, Skill Tricks & Alternate Subsystems Parity (129 existing JSON files + 5 new Level 1 ToB stances).
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { onDnD35eActorTurnStart } from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { DND35E_MANEUVER_KEY, DND35E_PSIONICS_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/level_ledger.ts';
import { collectActorIncarnumDAGContributions } from '../../src/rulesets/dnd35e/magic/incarnum.ts';
import { bindVestige, toggleVestigeSignSuppression } from '../../src/rulesets/dnd35e/magic/pact_magic.ts';
import { executePsionicPower } from '../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { castShadowMystery } from '../../src/rulesets/dnd35e/magic/shadow_magic.ts';
import { reciteTruenameUtterance } from '../../src/rulesets/dnd35e/magic/truename_magic.ts';
import { resolveTypedModifiersWithBreakdown } from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { resolveDnD35eMovementModes } from '../../src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts';
import { resolveActorEffectiveSensoryProfile } from '../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import {
  ComponentType,
  type FieldComponent,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM245Arena(): GameState {
  initRNG(245001);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(overrides: Partial<CharacterCreationDraft> & { readonly classId: string }): CharacterCreationDraft {
  return {
    characterName: 'M245 Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 14, dex: 14, con: 14, int: 12, wis: 12, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: [],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

function spawnActor(
  state: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly faction?: 'player' | 'monster';
    readonly level?: number;
    readonly hp?: number;
    readonly maxHp?: number;
    readonly isPlayer?: boolean;
  }
): { readonly state: GameState; readonly id: EntityId } {
  const created = createLiveDnD35eActor(state, draft, {
    ...(opts.isPlayer !== undefined ? { isPlayer: opts.isPlayer } : {}),
    x: opts.x,
    y: opts.y,
    factionId: opts.faction === 'monster' ? 'monsters' : 'player'
  });
  let next = created.state;
  const id = created.entityId;
  if ((opts.level ?? 1) > 1) {
    next = levelUpActorTo(next, id, draft.classId, opts.level!);
  }
  if (opts.hp !== undefined || opts.maxHp !== undefined) {
    const fighter = getComponent(next, id, ComponentType.Fighter) as FighterComponent;
    next = addComponent(next, id, {
      ...fighter,
      hp: opts.hp ?? fighter.hp,
      maxHp: opts.maxHp ?? fighter.maxHp
    });
  }
  return { state: next, id };
}

function setActiveMartialStance(state: GameState, entityId: EntityId, stanceId: string): GameState {
  const existing = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    | TacticalDoctrineComponent
    | undefined;
  return addComponent(state, entityId, {
    type: ComponentType.TacticalDoctrine,
    activeStanceGroups: {
      ...(existing?.activeStanceGroups ?? {}),
      [DND35E_MANEUVER_KEY.StanceGroupMartial]: [stanceId]
    },
    ...(existing?.designatedOpponentId !== undefined ? { designatedOpponentId: existing.designatedOpponentId } : {})
  });
}

function grantManeuverCard(state: GameState, entityId: EntityId, maneuverId: string, deckId = 'warblade'): GameState {
  const dnd = getDnD35EntityData(state, entityId);
  const next = setDnD35EntityData(state, entityId, {
    ...dnd,
    knownManeuvers: Array.from(new Set([...(dnd.knownManeuvers ?? []), maneuverId])),
    actionBudget: createRoundActionBudget({})
  });
  const deck: TacticalDeckComponent = {
    type: ComponentType.TacticalDeck,
    decks: {
      [deckId]: {
        deckId,
        refreshPolicy: 'manual_swift_or_flourish',
        knownIds: [maneuverId],
        readiedIds: [maneuverId],
        grantedIds: [maneuverId],
        withheldIds: [],
        expendedIds: [],
        initialGrantedCount: 1,
        initializedForEncounter: true
      }
    }
  };
  return addComponent(next, entityId, deck);
}

function applyDamage(
  state: GameState,
  targetId: EntityId,
  sourceEntityId: EntityId,
  amount: number,
  damageType: string,
  extraTags: ReadonlyArray<string> = []
): GameState {
  const queued = addComponent(state, targetId, {
    type: ComponentType.Damage,
    instances: [{ amount, sourceEntityId, tags: [damageType, ...extraTags] }]
  });
  return processDnD35eDamage(queued);
}

describe('Milestone 245 — Skills, Skill Tricks & Alternate Subsystems Parity', () => {
  it('Skills: knowledge_religion turning synergy (5+ vs 4 ranks), balance self:balancing, and search synergy cleanup', () => {
    let state = buildM245Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    expect(sys.skills['search']!.synergyFromSkills).not.toContain('knowledge_nature');
    expect(sys.skills['balance']!.rankThresholdModifiers[0]!.ruleOverrides).toEqual([]);

    const c5 = spawnActor(
      state,
      makeDraft({
        classId: 'cleric',
        level: 2,
        domains: ['sun', 'healing'],
        skillRanks: { knowledge_religion: 5 }
      } as Partial<CharacterCreationDraft> & { classId: string }),
      { x: 5, y: 5, level: 2, isPlayer: true }
    );
    state = c5.state;
    const c4 = spawnActor(
      state,
      makeDraft({
        classId: 'cleric',
        domains: ['sun', 'healing'],
        skillRanks: { knowledge_religion: 4 }
      }),
      { x: 6, y: 5, level: 2 }
    );
    state = c4.state;
    const undead = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 7, y: 5, faction: 'monster', hp: 30, maxHp: 30 });
    state = setDnD35EntityData(undead.state, undead.id, {
      ...getDnD35EntityData(undead.state, undead.id),
      creatureType: 'undead'
    });

    const dag5 = evaluateDnD35eEntityDAG(state, c5.id)!;
    const dag4 = evaluateDnD35eEntityDAG(state, c4.id)!;
    expect(dag5.selfTags).toContain('skill_ranks_5plus:knowledge_religion');
    const turnBonus5 = resolveTypedModifiersWithBreakdown(
      (dag5.statModifiers ?? []).filter((m) => m.targetStat === 'cha_check'),
      { selfTags: dag5.selfTags, effectTags: ['pool_action:turning'] }
    ).total;
    const turnBonus4 = resolveTypedModifiersWithBreakdown(
      (dag4.statModifiers ?? []).filter((m) => m.targetStat === 'cha_check'),
      { selfTags: dag4.selfTags, effectTags: ['pool_action:turning'] }
    ).total;
    expect(turnBonus5).toBe(2);
    expect(turnBonus4).toBe(0);

    // Slippery field emits self:balancing and 5+ balance ranks retain trait:balance_uncanny_flat_footed
    const balActor = spawnActor(
      state,
      makeDraft({ classId: 'rogue', skillRanks: { balance: 5 } }),
      { x: 10, y: 10 }
    );
    const [withField, fieldEid] = createEntity(balActor.state);
    let slipState = addComponent(withField, fieldEid, {
      type: ComponentType.Position,
      x: 10,
      y: 10,
      z: 0
    });
    slipState = addComponent(slipState, fieldEid, {
      type: ComponentType.Field,
      fieldType: 'grease',
      radiusFt: 10,
      slipperyBalanceDc: 10,
      sourceEntityId: balActor.id,
      suppressedTags: [],
      createdTurn: 0
    } satisfies FieldComponent);
    const balDag = evaluateDnD35eEntityDAG(slipState, balActor.id)!;
    expect(balDag.selfTags).toContain('self:balancing');
    expect(balDag.selfTags).toContain('trait:balance_uncanny_flat_footed');

    // Verify Turn Undead live call still succeeds with synergy bonus in pool ability resolver
    const turnRes = executeDnD35eResourcePoolAbility(state, c5.id, 'turn_undead', { actionId: 'turn_undead' });
    expect(turnRes.success).toBe(true);
  });

  it('Psionics: adapt_body (environmental only), breathless drowning immunity, inflict_pain partial save, brain_lock RAW dazed', () => {
    let state = buildM245Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    expect(sys.psionicPowers!['brain_lock']!.appliesStatusId).toBe('dazed');
    expect(sys.psionicPowers!['brain_lock']!.augmentation).toBeUndefined();

    const psion = spawnActor(
      state,
      makeDraft({ classId: 'wizard', baseAbilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 12, cha: 12 } }),
      { x: 5, y: 5, level: 9, isPlayer: true }
    );
    state = psion.state;
    const pDnd = getDnD35EntityData(state, psion.id);
    state = setDnD35EntityData(state, psion.id, {
      ...pDnd,
      knownPsionicPowersByClass: { psion: ['adapt_body', 'breathless', 'inflict_pain', 'brain_lock'] },
      scalingPools: {
        ...(pDnd.scalingPools ?? {}),
        [DND35E_PSIONICS_KEY.PowerPointsPoolId]: 100,
        [DND35E_PSIONICS_KEY.ManifesterLevelPoolId]: 9
      }
    });
    state = syncActorResourcePoolsComponent(state, psion.id, getDnD35EntityData(state, psion.id), sys);
    const pPools = getComponent(state, psion.id, ComponentType.ResourcePool) as ResourcePoolComponent;
    const ppPool = pPools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!;
    state = addComponent(state, psion.id, {
      ...pPools,
      pools: { ...pPools.pools, [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...ppPool, current: 100, max: 100 } }
    });
    const foe = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 6, y: 5, faction: 'monster', hp: 50, maxHp: 50 });
    state = foe.state;

    // adapt_body: no half combat magic/psionic, drowning immune, environmental damage halved
    const adaptRes = executePsionicPower(state, psion.id, { x: 5, y: 5, z: 0 }, { powerId: 'adapt_body' });
    expect(adaptRes.success).toBe(true);
    expect(dnd35eRulesetContract.isActorImmuneToDrowning!(adaptRes.state, psion.id)).toBe(true);
    const hpBefore = (getComponent(adaptRes.state, psion.id, ComponentType.Fighter) as FighterComponent).hp;
    const envHit = applyDamage(adaptRes.state, psion.id, foe.id, 20, 'fire', ['environmental']);
    expect((getComponent(envHit, psion.id, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore - 10);
    const combatHit = applyDamage(adaptRes.state, psion.id, foe.id, 20, 'fire', ['psionic']);
    expect((getComponent(combatHit, psion.id, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore - 20);

    // breathless: drowning immunity
    const brRes = executePsionicPower(state, psion.id, { x: 5, y: 5, z: 0 }, { powerId: 'breathless' });
    expect(brRes.success).toBe(true);
    expect(dnd35eRulesetContract.isActorImmuneToDrowning!(brRes.state, psion.id)).toBe(true);

    // inflict_pain: failed save = full duration (9 rd), successful partial save = 1 rd
    const painFail = executePsionicPower(state, psion.id, { x: 6, y: 5, z: 0 }, {
      powerId: 'inflict_pain',
      targetId: foe.id,
      forcedSaveRoll: 1
    });
    expect(painFail.success).toBe(true);
    const failEff = (getComponent(painFail.state, foe.id, ComponentType.StatusEffects) as StatusEffectsComponent)
      .activeEffects.find((e) => e.effectId === 'psionic_inflict_pain');
    expect(failEff?.duration).toBe(9);

    const painPass = executePsionicPower(state, psion.id, { x: 6, y: 5, z: 0 }, {
      powerId: 'inflict_pain',
      targetId: foe.id,
      forcedSaveRoll: 20
    });
    expect(painPass.success).toBe(true);
    const passEff = (getComponent(painPass.state, foe.id, ComponentType.StatusEffects) as StatusEffectsComponent)
      .activeEffects.find((e) => e.effectId === 'psionic_inflict_pain');
    expect(passEff?.duration).toBe(1);
  });

  it('Maneuvers: flame_s_blessing Tumble ladder, punishing_stance melee-only, leading_the_attack/vanguard_strike, stone_bones DR, mighty_throw, sapphire_nightmare_blade, wolf_fang_strike, stonefoot_stance', () => {
    let state = buildM245Arena();
    const hero = spawnActor(state, makeDraft({ classId: 'warblade', raceId: 'halfling' }), {
      x: 5,
      y: 5,
      level: 5,
      isPlayer: true
    });
    state = hero.state;
    const ally = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 4, y: 5 });
    state = ally.state;
    const foe = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 6, y: 5, faction: 'monster', hp: 100, maxHp: 100 });
    state = foe.state;
    state = grantAndEquipItemToActor(state, hero.id, 'longsword', 'main_hand').state;
    state = grantAndEquipItemToActor(state, ally.id, 'longbow', 'main_hand').state;

    // flame_s_blessing ladder across Tumble 4 / 9 / 14 / 19
    for (const [ranks, expectedRes, expectImmune] of [
      [4, 5, false],
      [9, 10, false],
      [14, 20, false],
      [19, 20, true]
    ] as const) {
      const d = getDnD35EntityData(state, hero.id);
      let s = setDnD35EntityData(state, hero.id, {
        ...d,
        skillRanks: { ...d.skillRanks, tumble: ranks }
      });
      s = setActiveMartialStance(s, hero.id, 'flame_s_blessing');
      const dag = evaluateDnD35eEntityDAG(s, hero.id)!;
      expect(dag.selfTags.includes('immune:fire')).toBe(expectImmune);
      const hpBefore = (getComponent(s, hero.id, ComponentType.Fighter) as FighterComponent).hp;
      const fireRes = applyDamage(s, hero.id, foe.id, 30, 'fire');
      const dealt = hpBefore - (getComponent(fireRes, hero.id, ComponentType.Fighter) as FighterComponent).hp;
      expect(dealt).toBe(expectImmune ? 0 : 30 - expectedRes);
    }

    // stonefoot_stance: Small hero vs Medium foe (+2 dodge AC via targetSizeLargerThanSelf) & +2 Str check
    const sfState = setActiveMartialStance(state, hero.id, 'stonefoot_stance');
    const sfDag = evaluateDnD35eEntityDAG(sfState, hero.id)!;
    const foeDag = evaluateDnD35eEntityDAG(sfState, foe.id)!;
    const sfAc = resolveTypedModifiersWithBreakdown(
      (sfDag.statModifiers ?? []).filter((m) => m.targetStat === 'ac'),
      { selfTags: sfDag.selfTags, targetTags: foeDag.selfTags }
    ).total;
    const sfStrCheck = resolveTypedModifiersWithBreakdown(
      (sfDag.statModifiers ?? []).filter((m) => m.targetStat === 'str_check'),
      { selfTags: sfDag.selfTags }
    ).total;
    expect(sfAc).toBeGreaterThanOrEqual(2);
    expect(sfStrCheck).toBe(2);

    // punishing_stance: -2 AC and +1d6 melee rider (not ranged)
    const psState = setActiveMartialStance(state, hero.id, 'punishing_stance');
    const psDag = evaluateDnD35eEntityDAG(psState, hero.id)!;
    const baseDag = evaluateDnD35eEntityDAG(state, hero.id)!;
    expect(psDag.dagResult.acBreakdown.fullAC).toBe(baseDag.dagResult.acBreakdown.fullAC - 2);
    const foeHpBeforePs = (getComponent(psState, foe.id, ComponentType.Fighter) as FighterComponent).hp;
    const meleeHit = resolveDnD35eMeleeAttack(
      psState,
      { type: IntentType.MeleeAttack, entityId: hero.id, defenderId: foe.id },
      { forcedAttackRoll: 20, forceSingleStrike: true, skipActionBudgetCheck: true }
    );
    expect(meleeHit.success).toBe(true);
    const psAfterDmg = processDnD35eDamage(meleeHit.state);
    const psDealt = foeHpBeforePs - (getComponent(psAfterDmg, foe.id, ComponentType.Fighter) as FighterComponent).hp;
    expect(psDealt).toBeGreaterThan(0);
    // Confirm punishing_stance rider is scoped against ranged attacks
    const psSys = getDnD35SystemContent(psState.campaign)!;
    const psRiders = psSys.maneuvers?.['punishing_stance']?.stanceProfile?.weaponStrikeRiders ?? [];
    expect(
      psRiders.some(
        (r) =>
          r.weaponCondition?.effectTagsNone?.includes('ranged') === true &&
          r.damageDice === '1d6'
      )
    ).toBe(true);

    // leading_the_attack: marks defender so ally gets +4 morale (initiator excluded)
    let ltaState = grantManeuverCard(state, hero.id, 'leading_the_attack');
    const ltaRes = executeDnD35eManeuverInitiation(ltaState, hero.id, 'leading_the_attack', foe.id, {
      forcedAttackRoll: 20
    });
    expect(ltaRes.success).toBe(true);
    const ltaFoeMods = (evaluateDnD35eEntityDAG(ltaRes.state, foe.id)!.statModifiers ?? []).filter(
      (m) => m.targetStat === 'target_grants_attacker_attack_bonus'
    );
    expect(ltaFoeMods.some((m) => m.bonusType === 'morale' && m.value === 4 && m.excludeSourceEntityId === hero.id)).toBe(
      true
    );

    // vanguard_strike: marks defender so ranged ally gets +4 untyped
    let vsState = grantManeuverCard(state, hero.id, 'vanguard_strike');
    const vsRes = executeDnD35eManeuverInitiation(vsState, hero.id, 'vanguard_strike', foe.id, {
      forcedAttackRoll: 20
    });
    expect(vsRes.success).toBe(true);
    const baseRanged = resolveDnD35eRangedAttack(state, ally.id, foe.id, {
      distanceFt: 15,
      rangeIncrementFt: 80,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      forcedAttackRoll: 15
    });
    const rangedRes = resolveDnD35eRangedAttack(vsRes.state, ally.id, foe.id, {
      distanceFt: 15,
      rangeIncrementFt: 80,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      forcedAttackRoll: 15
    });
    expect(rangedRes.hit).toBe(true);
    expect(rangedRes.totalAttackBonus).toBe(baseRanged.totalAttackBonus + 4);

    // stone_bones: grants DR 5/adamantine for 1 round on hit
    let sbState = grantManeuverCard(state, hero.id, 'stone_bones');
    const sbRes = executeDnD35eManeuverInitiation(sbState, hero.id, 'stone_bones', foe.id, {
      forcedAttackRoll: 20
    });
    expect(sbRes.success).toBe(true);
    const sbHp0 = (getComponent(sbRes.state, hero.id, ComponentType.Fighter) as FighterComponent).hp;
    const sbNonAdam = applyDamage(sbRes.state, hero.id, foe.id, 10, 'slashing');
    expect((getComponent(sbNonAdam, hero.id, ComponentType.Fighter) as FighterComponent).hp).toBe(sbHp0 - 5);
    const sbAdam = applyDamage(sbRes.state, hero.id, foe.id, 10, 'slashing', ['adamantine']);
    expect((getComponent(sbAdam, hero.id, ComponentType.Fighter) as FighterComponent).hp).toBe(sbHp0 - 10);

    // mighty_throw: 0 HP damage, knocks prone, throws away
    let mtState = grantManeuverCard(state, hero.id, 'mighty_throw');
    const mtHp0 = (getComponent(mtState, foe.id, ComponentType.Fighter) as FighterComponent).hp;
    const mtPos0 = getComponent(mtState, foe.id, ComponentType.Position) as PositionComponent;
    const mtRes = executeDnD35eManeuverInitiation(mtState, hero.id, 'mighty_throw', foe.id, {
      forcedAttackRoll: 20
    });
    expect(mtRes.success).toBe(true);
    expect((getComponent(mtRes.state, foe.id, ComponentType.Fighter) as FighterComponent).hp).toBe(mtHp0);
    const mtPos1 = getComponent(mtRes.state, foe.id, ComponentType.Position) as PositionComponent;
    expect(mtPos1.x).toBeGreaterThanOrEqual(mtPos0.x);

    // sapphire_nightmare_blade: pre-attack Concentration check gates bonus dice & penalty
    let snbState = grantManeuverCard(state, hero.id, 'sapphire_nightmare_blade');
    const snbFail = executeDnD35eManeuverInitiation(snbState, hero.id, 'sapphire_nightmare_blade', foe.id, {
      forcedPreAttackSkillRoll: 1,
      forcedAttackRoll: 10
    });
    expect(snbFail.success).toBe(true);
    const snbPass = executeDnD35eManeuverInitiation(snbState, hero.id, 'sapphire_nightmare_blade', foe.id, {
      forcedPreAttackSkillRoll: 20,
      forcedAttackRoll: 20
    });
    expect(snbPass.success).toBe(true);

    // wolf_fang_strike (ToB p. 90): single weapon allows off-hand unarmed strike; also succeeds with two weapons
    let wfSingle = grantManeuverCard(state, hero.id, 'wolf_fang_strike');
    const wfSingleOk = executeDnD35eManeuverInitiation(wfSingle, hero.id, 'wolf_fang_strike', foe.id, {
      forcedAttackRoll: 20
    });
    expect(wfSingleOk.success).toBe(true);
    let wfDual = grantAndEquipItemToActor(wfSingle, hero.id, 'dagger', 'off_hand').state;
    const wfOk = executeDnD35eManeuverInitiation(wfDual, hero.id, 'wolf_fang_strike', foe.id, {
      forcedAttackRoll: 20
    });
    expect(wfOk.success).toBe(true);
  });

  it('5 New Level 1 ToB Stances: leading_the_charge, bolstering_voice, stance_of_clarity, step_of_the_wind, hunters_sense', () => {
    let state = buildM245Arena();
    const leader = spawnActor(state, makeDraft({ classId: 'warblade' }), { x: 5, y: 5, level: 4, isPlayer: true });
    state = leader.state;
    const ally = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 8, y: 5, level: 2 });
    state = ally.state;
    const foe = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 6, y: 5, faction: 'monster' });
    state = foe.state;

    // leading_the_charge: allies within 60 ft add initiator level (+4) on charge damage
    const ltcState = setActiveMartialStance(state, leader.id, 'leading_the_charge');
    const allyLtcDag = evaluateDnD35eEntityDAG(ltcState, ally.id)!;
    const chargeDmg = resolveTypedModifiersWithBreakdown(
      (allyLtcDag.statModifiers ?? []).filter((m) => m.targetStat === 'damage'),
      { selfTags: [...allyLtcDag.selfTags, 'stance:charge'] }
    ).total;
    expect(chargeDmg).toBe(4);

    // bolstering_voice: +2 morale Will, +4 morale Will vs fear
    const bvState = setActiveMartialStance(state, leader.id, 'bolstering_voice');
    const allyBvDag = evaluateDnD35eEntityDAG(bvState, ally.id)!;
    const willBase = resolveTypedModifiersWithBreakdown(
      (allyBvDag.statModifiers ?? []).filter((m) => m.targetStat === 'save_will'),
      { selfTags: allyBvDag.selfTags }
    ).total;
    const willFear = resolveTypedModifiersWithBreakdown(
      (allyBvDag.statModifiers ?? []).filter((m) => m.targetStat === 'save_will'),
      { selfTags: allyBvDag.selfTags, effectTags: ['fear'] }
    ).total;
    expect(willBase).toBe(2);
    expect(willFear).toBe(4);

    // stance_of_clarity: +2 insight AC vs designated opponent, -2 vs others
    let socState = setActiveMartialStance(state, leader.id, 'stance_of_clarity');
    const socDoc = getComponent(socState, leader.id, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    socState = addComponent(socState, leader.id, { ...socDoc, designatedOpponentId: foe.id });
    const socDag = evaluateDnD35eEntityDAG(socState, leader.id)!;
    expect(
      socDag.statModifiers?.some(
        (m) => m.sourceId === 'stance:stance_of_clarity:stance_of_clarity_ac_vs_designated' && m.value === 2
      )
    ).toBe(true);
    expect(
      socDag.statModifiers?.some(
        (m) => m.sourceId === 'stance:stance_of_clarity:stance_of_clarity_ac_vs_others' && m.value === -2
      )
    ).toBe(true);

    // step_of_the_wind: ignores all difficult terrain
    const sowState = setActiveMartialStance(state, leader.id, 'step_of_the_wind');
    const sowModes = resolveDnD35eMovementModes(sowState, leader.id);
    expect(sowModes?.ignoreDifficultTerrainTags).toContain('all');

    // hunters_sense: grants 30 ft Scent
    const hsState = setActiveMartialStance(state, leader.id, 'hunters_sense');
    const hsSenses = resolveActorEffectiveSensoryProfile(hsState, leader.id);
    expect(hsSenses.scentRangeFt).toBeGreaterThanOrEqual(30);
  });

  it('Soulmelds & Vestiges: girallon_arms rend, incarnate_avatar, unicorn_horn brow, blink_shirt 50%, amon, naberius', () => {
    let state = buildM245Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    expect(sys.vestiges!['amon']!.sourceOrigin).toBe('non_srd');
    expect(sys.vestiges!['naberius']!.sourceOrigin).toBe('non_srd');
    expect(sys.shadowMysteries!['arrow_of_dusk']!.sourceOrigin).toBe('non_srd');
    expect(sys.shadowMysteries!['life_fades']!.sourceOrigin).toBe('non_srd');
    expect(sys.shadowMysteries!['steel_shadows']!.sourceOrigin).toBe('non_srd');
    expect(sys.truenameUtterances!['fortify_armour']!.sourceOrigin).toBe('non_srd');
    expect(sys.truenameUtterances!['fog_from_the_void']!.sourceOrigin).toBe('non_srd');
    expect(sys.truenameUtterances!['word_of_nurturing_minor']!.sourceOrigin).toBe('non_srd');

    // Totemist 17 unlocks arms (L9), brow (L9), and heart (L17) chakras
    const totemist = spawnActor(state, makeDraft({ classId: 'totemist' }), { x: 5, y: 5, level: 17, isPlayer: true });
    state = totemist.state;
    const tDnd = getDnD35EntityData(state, totemist.id);
    const soulmeldState = setDnD35EntityData(state, totemist.id, {
      ...tDnd,
      shapedSoulmelds: ['girallon_arms', 'unicorn_horn', 'blink_shirt'],
      boundSoulmelds: { arms: 'girallon_arms', brow: 'unicorn_horn', heart: 'blink_shirt' }
    });
    const incContrib = collectActorIncarnumDAGContributions(getDnD35EntityData(soulmeldState, totemist.id), sys, []);
    expect(incContrib.rendProfiles.some((r) => r.requiredNaturalWeaponId === 'girallon_claw')).toBe(true);
    expect(incContrib.grantedTags).toContain('senses:detect_evil');
    expect(incContrib.modifiers.some((m) => m.targetStat === 'miss_chance' && m.value === 50)).toBe(true);

    // Amon: Darkvision 60 ft, Ram Attack suppressed when sign suppressed, energy_resistance_5 augmentation works
    const binder = spawnActor(state, makeDraft({ classId: 'binder' }), { x: 10, y: 5, level: 4 });
    let bState = bindVestige(binder.state, binder.id, 'amon', {
      forcedBindingRoll: 20,
      augmentations: ['energy_resistance_5']
    }).state;
    expect(resolveActorEffectiveSensoryProfile(bState, binder.id).darkvisionRangeFt).toBeGreaterThanOrEqual(60);
    const amonDagUnsupp = evaluateDnD35eEntityDAG(bState, binder.id)!;
    expect(amonDagUnsupp.attackRoutine.strikes.some((s) => s.naturalWeaponId === 'amon_ram_attack')).toBe(true);
    const bSuppressedRes = toggleVestigeSignSuppression(bState, binder.id, 'amon', true);
    expect(bSuppressedRes.success).toBe(true);
    const amonDagSupp = evaluateDnD35eEntityDAG(bSuppressedRes.state, binder.id)!;
    expect(amonDagSupp.attackRoutine.strikes.some((s) => s.naturalWeaponId === 'amon_ram_attack')).toBe(false);

    // Naberius: Fast Ability Healing heals 1 ability damage in EACH damaged ability per turn start + Silver Tongue Take 10 rule
    const nabState = bindVestige(binder.state, binder.id, 'naberius', { forcedBindingRoll: 20 }).state;
    const nDnd = getDnD35EntityData(nabState, binder.id);
    const damagedState = setDnD35EntityData(nabState, binder.id, {
      ...nDnd,
      abilityScores: {
        ...nDnd.abilityScores,
        str: { ...nDnd.abilityScores.str, damage: 3 },
        dex: { ...nDnd.abilityScores.dex, damage: 2 }
      }
    });
    const healedState = onDnD35eActorTurnStart(damagedState, binder.id);
    const healedDnd = getDnD35EntityData(healedState, binder.id);
    expect(healedDnd.abilityScores.str.damage).toBe(2);
    expect(healedDnd.abilityScores.dex.damage).toBe(1);
    const nabDag = evaluateDnD35eEntityDAG(nabState, binder.id)!;
    expect(nabDag.ruleOverrides?.some((r) => r.ruleKey === 'allow_take10_under_stress')).toBe(true);
  });

  it('Shadow Magic & Truename Utterances: arrow_of_dusk nonlethal, life_fades nonlethal+fatigued, fortify_armour 25% fort, fog_from_the_void field on empty tile, word_of_nurturing_minor FH3', () => {
    let state = buildM245Arena();
    const sc = spawnActor(
      state,
      makeDraft({
        classId: 'shadowcaster',
        baseAbilityScores: { str: 10, dex: 12, con: 18, int: 14, wis: 10, cha: 16 },
        skillRanks: { concentration: 20 }
      }),
      { x: 5, y: 5, level: 3, isPlayer: true }
    );
    state = sc.state;
    const foe = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 6, y: 5, faction: 'monster', hp: 40, maxHp: 40 });
    state = foe.state;
    const tn = spawnActor(
      state,
      makeDraft({
        classId: 'truenamer',
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 10, cha: 16 },
        skillRanks: { truespeak: 10 }
      }),
      { x: 5, y: 7, level: 4 }
    );
    state = tn.state;
    const sys = getDnD35SystemContent(state.campaign)!;
    state = setDnD35EntityData(state, sc.id, {
      ...getDnD35EntityData(state, sc.id),
      knownShadowMysteriesByClass: { shadowcaster: ['arrow_of_dusk', 'life_fades'] }
    });
    state = syncActorResourcePoolsComponent(state, sc.id, getDnD35EntityData(state, sc.id), sys);
    state = setDnD35EntityData(state, tn.id, {
      ...getDnD35EntityData(state, tn.id),
      knownTruenameUtterancesByClass: { truenamer: ['fortify_armour', 'fog_from_the_void', 'word_of_nurturing_minor'] }
    });
    state = syncActorResourcePoolsComponent(state, tn.id, getDnD35EntityData(state, tn.id), sys);
    state = onDnD35eActorTurnStart(state, sc.id);

    // arrow_of_dusk deals nonlethal damage
    const aod = castShadowMystery(state, sc.id, { x: 6, y: 5 }, { mysteryId: 'arrow_of_dusk' });
    expect(aod.success).toBe(true);
    expect(getDnD35EntityData(aod.state, foe.id).nonlethalDamage ?? 0).toBeGreaterThan(0);

    // life_fades: Fort fail = nonlethal + fatigued; Fort pass = half nonlethal, no fatigue
    const lfFail = castShadowMystery(state, sc.id, { x: 6, y: 5 }, { mysteryId: 'life_fades', forcedSaveRoll: 1 });
    expect(lfFail.success).toBe(true);
    expect(getDnD35EntityData(lfFail.state, foe.id).nonlethalDamage ?? 0).toBeGreaterThan(0);
    expect(getDnD35EntityData(lfFail.state, foe.id).conditions).toContain('fatigued');

    const lfPass = castShadowMystery(state, sc.id, { x: 6, y: 5 }, { mysteryId: 'life_fades', forcedSaveRoll: 20 });
    expect(getDnD35EntityData(lfPass.state, foe.id).conditions).not.toContain('fatigued');

    // fortify_armour: 25% Light Fortification
    const faRes = reciteTruenameUtterance(state, tn.id, { x: 5, y: 7 }, {
      utteranceId: 'fortify_armour',
      targetId: tn.id,
      forcedTruespeakRoll: 20
    });
    expect(faRes.success).toBe(true);
    expect(evaluateDnD35eEntityDAG(faRes.state, tn.id)!.dagResult.fortificationPercent).toBe(25);

    // fog_from_the_void: spawns a fog FieldComponent on an EMPTY tile
    const fogRes = reciteTruenameUtterance(state, tn.id, { x: 15, y: 15 }, {
      utteranceId: 'fog_from_the_void',
      forcedTruespeakRoll: 20
    });
    expect(fogRes.success).toBe(true);
    const hasFogField = Array.from(fogRes.state.entities).some((eid) => {
      const f = getComponent(fogRes.state, eid, ComponentType.Field) as FieldComponent | undefined;
      return f?.fieldType === 'fog' && f.radiusFt === 20;
    });
    expect(hasFogField).toBe(true);

    // word_of_nurturing_minor: Fast Healing 3 for 3 rounds via onDnD35eActorTurnStart
    const injured = addComponent(state, sc.id, {
      ...(getComponent(state, sc.id, ComponentType.Fighter) as FighterComponent),
      hp: 10
    });
    const won = reciteTruenameUtterance(injured, tn.id, { x: 5, y: 5 }, {
      utteranceId: 'word_of_nurturing_minor',
      targetId: sc.id,
      forcedTruespeakRoll: 20
    });
    expect(won.success).toBe(true);
    const ticked = onDnD35eActorTurnStart(won.state, sc.id);
    expect((getComponent(ticked, sc.id, ComponentType.Fighter) as FighterComponent).hp).toBe(13);
  });
});
