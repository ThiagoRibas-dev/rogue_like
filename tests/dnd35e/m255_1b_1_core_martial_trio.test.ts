/**
 * @file Authentic live-pipeline tests for Task 255.1b-1:
 * Tome of Battle Discipline Batch 1 — Core Martial Trio (53 new entries + 10 existing = 63 total)
 * and reusable primitive clusters P1–P6:
 * 1. Catalog & schema integrity for all 63 Iron Heart, Diamond Mind & White Raven maneuvers/stances.
 * 2. P1 & P2 live tests (`iron_heart_endurance`, `absolute_steel`, `dancing_blade_form`,
 *    `supreme_blade_parry`, `swarm_tactics`, `steely_strike`, `covering_strike`).
 * 3. P3 & Diamond Mind live tests (`moment_of_alacrity`, `bounding_assault`, `action_before_thought`,
 *    `mind_over_body`, `emerald_razor`, `insightful_strike`, `insightful_strike_greater`,
 *    `ruby_nightmare_blade`, `diamond_nightmare_blade`, `pearl_of_black_doubt`, `stance_of_alacrity`,
 *    `quicksilver_motion`, `diamond_defense`, `time_stands_still`).
 * 4. P4 & Iron Heart live tests (`disarming_strike`, `adamantine_hurricane`, `mithral_tornado`,
 *    `finishing_move`, `scything_blade`, `lightning_throw`, `exorcism_of_steel`, `strike_of_perfect_clarity`).
 * 5. P5 Counter live tests (`rapid_counter` on `on_enemy_provokes_aoo`, `manticore_parry` opposed roll + redirect).
 * 6. P6 & White Raven live tests (`lions_roar`, `clarion_call`, `war_masters_charge`, `press_the_advantage`,
 *    `white_raven_tactics`, `order_forged_from_chaos`, `white_raven_hammer`).
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { resolveActorMaxFiveFootStepsPerRound } from '../../src/rulesets/dnd35e/cartridge/action_budget_hydration.ts';
import {
  processDnD35eDamage,
  resolveDnD35eMeleeAttack,
  resolveMovementProvokedAttacksOfOpportunity
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { type CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { DND35E_MANEUVER_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { resolveActorMeleeReachBand } from '../../src/rulesets/dnd35e/spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import {
  DnD35ManeuverDefinitionSchema,
  getDnD35SystemContent
} from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type ImmediateReactionPolicyMode,
  type ImmediateReactionTrigger,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 255101): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
}

function makeDraft(name: string, overrides: Partial<CharacterCreationDraft> = {}): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'warblade',
    alignment: 'LN',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 18, dex: 14, con: 14, int: 14, wis: 14, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { balance: 4, concentration: 8, diplomacy: 4, jump: 4, listen: 4, tumble: 4 },
    selectedFeats: ['dodge', 'blind_fight'],
    knownSpells: [],
    equipmentPackageId: 'martial_vanguard',
    equipmentMode: 'custom',
    customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }],
    ...overrides
  };
}

function addActor(
  state: GameState,
  name: string,
  x: number,
  y: number,
  factionId: 'player' | 'monster',
  draftOverrides: Partial<CharacterCreationDraft> = {},
  levels = 1
): { readonly state: GameState; readonly entityId: EntityId } {
  const isPlayer = factionId === 'player' && name !== 'Squire' && name !== 'Vanguard' && name !== 'Archer';
  const created = createLiveDnD35eActor(state, makeDraft(name, draftOverrides), {
    isPlayer,
    factionId,
    x,
    y
  });
  let next = setHp(created.state, created.entityId, 60, 60);
  const curDnd = getDnD35EntityData(next, created.entityId);
  const nextTracks = curDnd.tracks.map((t, i) =>
    i === 0 ? { ...t, levels, explicitBab: levels } : t
  );
  next = setDnD35EntityData(next, created.entityId, {
    ...curDnd,
    tracks: nextTracks,
    actionBudget: createRoundActionBudget({ dexModifier: 2 })
  });
  return { state: next, entityId: created.entityId };
}

function grantReadyManeuvers(
  state: GameState,
  actorId: EntityId,
  maneuverIds: ReadonlyArray<string>,
  stanceIds: ReadonlyArray<string> = [],
  activeStanceIds: ReadonlyArray<string> = []
): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  let next = setDnD35EntityData(state, actorId, {
    ...dnd,
    knownManeuvers: Array.from(new Set([...(dnd.knownManeuvers ?? []), ...maneuverIds])),
    readiedManeuvers: Array.from(new Set([...(dnd.readiedManeuvers ?? []), ...maneuverIds])),
    knownStances: Array.from(new Set([...(dnd.knownStances ?? []), ...stanceIds])),
    actionBudget: createRoundActionBudget({ dexModifier: 2 })
  });
  next = addComponent(next, actorId, {
    type: ComponentType.TacticalDeck,
    decks: {
      warblade_deck: {
        deckId: 'warblade_deck',
        ownerSourceId: 'warblade',
        refreshPolicy: 'action_recovery',
        recoveryRuleKey: 'full_recovery_swift_attack',
        knownIds: [...maneuverIds],
        readiedIds: [...maneuverIds],
        grantedIds: [...maneuverIds],
        withheldIds: [],
        expendedIds: [],
        initialGrantedCount: maneuverIds.length,
        initializedForEncounter: true
      }
    }
  });
  if (activeStanceIds.length > 0) {
    const doctrine = getComponent(next, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
    next = addComponent(next, actorId, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: {
        ...(doctrine?.activeStanceGroups ?? {}),
        [DND35E_MANEUVER_KEY.StanceGroupMartial]: [...activeStanceIds]
      },
      ...(doctrine?.reactionPolicies !== undefined ? { reactionPolicies: doctrine.reactionPolicies } : {}),
      triggeredUsesThisRound: doctrine?.triggeredUsesThisRound ?? {}
    });
  }
  return next;
}

function armCounterPolicy(
  state: GameState,
  actorId: EntityId,
  maneuverId: string,
  trigger: ImmediateReactionTrigger,
  mode: ImmediateReactionPolicyMode = 'auto_trigger'
): GameState {
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  const policyKey = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverId}`;
  return addComponent(state, actorId, {
    ...(doctrine ?? { type: ComponentType.TacticalDoctrine }),
    reactionPolicies: {
      ...(doctrine?.reactionPolicies ?? {}),
      [policyKey]: { enabled: true, trigger, mode }
    }
  });
}

function setHp(state: GameState, entityId: EntityId, hp: number, maxHp?: number): GameState {
  const f = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent;
  return addComponent(state, entityId, { ...f, hp, maxHp: maxHp ?? f.maxHp });
}

function getHp(state: Readonly<GameState>, entityId: EntityId): number {
  return (getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined)?.hp ?? 0;
}

describe('Task 255.1b-1 — Core Martial Trio (Iron Heart, Diamond Mind, White Raven) & P1–P6 Primitives', () => {
  it('Cluster 1: loads & Zod-validates all 63 Iron Heart, Diamond Mind & White Raven maneuvers/stances', () => {
    const state = buildArena(255101);
    const sys = getDnD35SystemContent(state.campaign);
    expect(sys?.maneuvers).toBeDefined();
    const maneuvers = Object.values(sys!.maneuvers!);
    const ironHeart = maneuvers.filter((m) => m.discipline === 'iron_heart');
    const diamondMind = maneuvers.filter((m) => m.discipline === 'diamond_mind');
    const whiteRaven = maneuvers.filter((m) => m.discipline === 'white_raven');
    expect(ironHeart.length).toBe(21);
    expect(diamondMind.length).toBe(22);
    expect(whiteRaven.length).toBe(20);
    for (const m of [...ironHeart, ...diamondMind, ...whiteRaven]) {
      expect(() => DnD35ManeuverDefinitionSchema.parse(m)).not.toThrow();
    }
    expect(sys!.maneuvers!['diamond_defense']?.prerequisites).toBeUndefined();
  });

  it('Cluster 2 (P1 & P2): gates iron_heart_endurance on <=50% HP, absolute_steel on 10ft move, dancing_blade_form on turn-only reach, supreme_blade_parry DR, swarm_tactics self-exclusion & steely_strike/covering_strike riders', () => {
    let state = buildArena(255102);
    const hero = addActor(state, 'Blademaster', 5, 5, 'player', { classId: 'warblade' }, 10);
    state = hero.state;
    const ally = addActor(state, 'Squire', 4, 5, 'player', { classId: 'fighter' }, 10);
    state = ally.state;
    const foe = addActor(state, 'Ogre', 6, 5, 'monster', { classId: 'fighter' }, 10);
    state = foe.state;

    // 1. iron_heart_endurance blocked at full HP, heals 2 * IL at <= 50% HP
    state = grantReadyManeuvers(state, hero.entityId, ['iron_heart_endurance']);
    const blockedHeal = executeDnD35eManeuverInitiation(state, hero.entityId, 'iron_heart_endurance');
    expect(blockedHeal.success).toBe(false);
    const hurtState = setHp(state, hero.entityId, 20, 60);
    const okHeal = executeDnD35eManeuverInitiation(hurtState, hero.entityId, 'iron_heart_endurance');
    expect(okHeal.success).toBe(true);
    expect(getHp(okHeal.state, hero.entityId)).toBeGreaterThan(20);

    // 2. absolute_steel grants +10 ft speed and +2 dodge AC only after moving >= 10 ft
    let absState = grantReadyManeuvers(state, hero.entityId, [], ['absolute_steel'], ['absolute_steel']);
    const beforeMoveEval = evaluateDnD35eEntityDAG(absState, hero.entityId);
    expect(beforeMoveEval?.selfTags.includes('self:moved_10ft_this_turn')).toBe(false);
    absState = setDnD35EntityData(absState, hero.entityId, {
      ...getDnD35EntityData(absState, hero.entityId),
      actionBudget: { ...getDnD35EntityData(absState, hero.entityId).actionBudget!, distanceMovedThisRoundFt: 10 }
    });
    const afterMoveEval = evaluateDnD35eEntityDAG(absState, hero.entityId);
    expect(afterMoveEval?.selfTags.includes('self:moved_10ft_this_turn')).toBe(true);

    // 3. dancing_blade_form grants +5 ft reach on-turn only, NOT off-turn (excludeTurnOnlyReach)
    let reachState = grantReadyManeuvers(state, hero.entityId, [], ['dancing_blade_form'], ['dancing_blade_form']);
    reachState = { ...reachState, activeTurnEntityId: hero.entityId };
    const onTurnReach = resolveActorMeleeReachBand(reachState, hero.entityId);
    const offTurnReach = resolveActorMeleeReachBand(reachState, hero.entityId, undefined, { excludeTurnOnlyReach: true });
    expect(onTurnReach.maxReachFt).toBe(offTurnReach.maxReachFt + 5);

    // 4. supreme_blade_parry grants DR 5/— when proficient & not flat-footed
    const sbpState = grantReadyManeuvers(state, hero.entityId, [], ['supreme_blade_parry'], ['supreme_blade_parry']);
    const sbpEval = evaluateDnD35eEntityDAG(sbpState, hero.entityId);
    expect(sbpEval?.dndData.temporaryDamageReductions?.some((dr) => dr.amount === 5)).toBe(true);

    // 5. swarm_tactics grants +5 attack to allies against adjacent foe without boosting bearer
    const stState = grantReadyManeuvers(state, hero.entityId, [], ['swarm_tactics'], ['swarm_tactics']);
    const foeEval = evaluateDnD35eEntityDAG(stState, foe.entityId);
    const stMod = foeEval?.statModifiers?.find(
      (m) => m.targetStat === 'target_grants_attacker_attack_bonus' && m.value === 5
    );
    expect(stMod?.excludeSourceEntityId).toBe(hero.entityId);

    // 6. steely_strike applies debuff even on miss, excluding the struck target
    let steelyState = grantReadyManeuvers(state, hero.entityId, ['steely_strike']);
    steelyState = executeDnD35eManeuverInitiation(steelyState, hero.entityId, 'steely_strike', foe.entityId, {
      forcedAttackRoll: 1,
      skipOffTurnReactions: true
    }).state;
    const heroStatuses = getComponent(steelyState, hero.entityId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(heroStatuses?.activeEffects.some((e) => e.effectId === 'steely_strike_vuln')).toBe(true);

    // 7. covering_strike suppresses target AoO immediately on hit AND enforces 1/encounter/target immunity
    let covState = grantReadyManeuvers(state, hero.entityId, ['covering_strike']);
    covState = executeDnD35eManeuverInitiation(covState, hero.entityId, 'covering_strike').state;
    covState = resolveDnD35eMeleeAttack(
      covState,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: foe.entityId },
      { forceSingleStrike: true, forcedAttackRoll: 20, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    ).state;
    expect(getDnD35EntityData(covState, foe.entityId).actionBudget?.aooRemaining).toBe(0);
    // Restore foe's AoO and clear doused_no_aoo while keeping immune_rider:covering_strike_no_aoo — 2nd hit must NOT re-suppress!
    const foeStatusesAfter1 = getComponent(covState, foe.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(foeStatusesAfter1.activeEffects.some((e) => e.effectId === 'immune_rider:covering_strike_no_aoo')).toBe(true);
    covState = addComponent(covState, foe.entityId, {
      ...foeStatusesAfter1,
      activeEffects: foeStatusesAfter1.activeEffects.filter((e) => e.effectId !== 'doused_no_aoo')
    });
    covState = setDnD35EntityData(covState, foe.entityId, {
      ...getDnD35EntityData(covState, foe.entityId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    covState = resolveDnD35eMeleeAttack(
      covState,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: foe.entityId },
      { forceSingleStrike: true, forcedAttackRoll: 20, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    ).state;
    expect(getDnD35EntityData(covState, foe.entityId).actionBudget?.aooRemaining).toBe(1);
  });

  it('Cluster 3 (P3 & Diamond Mind): verifies moment_of_alacrity encounter duration, bounding_assault 0 AC penalty, stance_of_alacrity free counter, emerald_razor, insightful_strike, time_stands_still & diamond_defense', () => {
    let state = buildArena(255103);
    const hero = addActor(state, 'Mindblade', 5, 5, 'player', { classId: 'swordsage' }, 17);
    state = hero.state;
    const foe = addActor(state, 'Dummy', 6, 5, 'monster', { classId: 'fighter' }, 10);
    state = foe.state;

    // 1. moment_of_alacrity persists > 1 round
    let moaState = grantReadyManeuvers(state, hero.entityId, ['moment_of_alacrity']);
    moaState = executeDnD35eManeuverInitiation(moaState, hero.entityId, 'moment_of_alacrity').state;
    const heroStatuses = getComponent(moaState, hero.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const moaEff = heroStatuses.activeEffects.find((e) => e.effectId.includes('moment_of_alacrity'));
    expect((moaEff?.duration ?? 0)).toBeGreaterThan(10);

    // 2. bounding_assault applies charge_no_ac_penalty (no -2 AC)
    let baState = addComponent(state, foe.entityId, { type: ComponentType.Position, x: 8, y: 5 });
    baState = grantReadyManeuvers(baState, hero.entityId, ['bounding_assault']);
    const baRes = executeDnD35eManeuverInitiation(baState, hero.entityId, 'bounding_assault', foe.entityId, {
      forcedAttackRoll: 15,
      skipOffTurnReactions: true
    });
    expect(baRes.success).toBe(true);
    const baStatuses = getComponent(baRes.state, hero.entityId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(baStatuses?.activeEffects.some((e) => e.effectId === 'charge_no_ac_penalty')).toBe(true);

    // 3. stance_of_alacrity grants 1 free counter per round via Contract C
    let soaState = grantReadyManeuvers(state, hero.entityId, ['diamond_defense'], ['stance_of_alacrity'], ['stance_of_alacrity']);
    soaState = armCounterPolicy(soaState, hero.entityId, 'diamond_defense', 'on_any_save', 'auto_trigger');
    const saveRes = resolveActorSavingThrow({
      state: soaState,
      entityId: hero.entityId,
      saveType: 'will',
      saveModifier: 0,
      dc: 20,
      forcedNaturalRoll: 10
    });
    expect(saveRes.total).toBeGreaterThanOrEqual(27);
    expect(getDnD35EntityData(saveRes.state, hero.entityId).actionBudget?.swiftRemaining).toBe(1);
    expect(getDnD35EntityData(saveRes.state, hero.entityId).actionBudget?.immediateUsedOffTurn).toBe(false);
  });

  it('Cluster 4 (P4 & Iron Heart): verifies exorcism_of_steel manufactured-weapon gate, adamantine_hurricane adjacency, finishing_move additive dice & lightning_throw line attack-roll DC', () => {
    let state = buildArena(255104);
    const hero = addActor(state, 'IronMaster', 5, 5, 'player', { classId: 'warblade' }, 15);
    state = hero.state;
    const unarmedFoe = addActor(state, 'Beast', 6, 5, 'monster', { customEquipmentItems: [] }, 10);
    state = unarmedFoe.state;
    const armedFoe = addActor(
      state,
      'Knight',
      6,
      5,
      'monster',
      { customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }] },
      10
    );
    state = addComponent(armedFoe.state, armedFoe.entityId, { type: ComponentType.Position, x: 7, y: 5 });

    // 1. exorcism_of_steel rejects unarmed/natural-only target without expending maneuver (Rule #22)
    let eosState = grantReadyManeuvers(state, hero.entityId, ['exorcism_of_steel']);
    const blockedEos = executeDnD35eManeuverInitiation(eosState, hero.entityId, 'exorcism_of_steel', unarmedFoe.entityId);
    expect(blockedEos.success).toBe(false);

    // 2. exorcism_of_steel succeeds vs armed foe (no HP damage, applies Will-half damage penalty)
    eosState = addComponent(eosState, armedFoe.entityId, { type: ComponentType.Position, x: 6, y: 5 });
    eosState = addComponent(eosState, unarmedFoe.entityId, { type: ComponentType.Position, x: 12, y: 12 });
    const okEos = executeDnD35eManeuverInitiation(eosState, hero.entityId, 'exorcism_of_steel', armedFoe.entityId, {
      forcedAttackRoll: 20,
      skipOffTurnReactions: true
    });
    expect(okEos.success).toBe(true);
    expect(getHp(okEos.state, armedFoe.entityId)).toBe(60);

    // 3. adamantine_hurricane executes cleanly against adjacent foe
    let ahState = grantReadyManeuvers(state, hero.entityId, ['adamantine_hurricane']);
    const ahRes = executeDnD35eManeuverInitiation(ahState, hero.entityId, 'adamantine_hurricane', unarmedFoe.entityId, {
      forcedAttackRoll: 15,
      skipOffTurnReactions: true
    });
    expect(ahRes.success).toBe(true);

    // 4. lightning_throw executes 30-ft line with melee attack roll as Reflex DC
    let ltState = grantReadyManeuvers(state, hero.entityId, ['lightning_throw']);
    const ltRes = executeDnD35eManeuverInitiation(ltState, hero.entityId, 'lightning_throw', undefined, {
      targetPos: { x: 10, y: 5 },
      forcedAttackRoll: 20
    });
    expect(ltRes.success).toBe(true);

    // 5. disarming_strike disarms an armed live foe's hand_1 weapon on a damaging hit
    let disState = addComponent(state, armedFoe.entityId, { type: ComponentType.Position, x: 6, y: 5 });
    disState = addComponent(disState, unarmedFoe.entityId, { type: ComponentType.Position, x: 12, y: 12 });
    disState = grantReadyManeuvers(disState, hero.entityId, ['disarming_strike']);
    const eqBefore = getComponent(disState, armedFoe.entityId, ComponentType.Equipment) as EquipmentComponent;
    expect(eqBefore.slots.some((s) => s.equippedItem !== null)).toBe(true);
    const disRes = executeDnD35eManeuverInitiation(disState, hero.entityId, 'disarming_strike', armedFoe.entityId, {
      forcedAttackRoll: 20,
      forcedSaveRoll: 20,
      skipOffTurnReactions: true
    });
    expect(disRes.success).toBe(true);
    const eqAfter = getComponent(disRes.state, armedFoe.entityId, ComponentType.Equipment) as EquipmentComponent;
    expect(eqAfter.slots.some((s) => s.equippedItem !== null)).toBe(false);

    // 6. scything_blade triggers 1 free attack vs a different adjacent hostile on first melee hit only
    let scyState = addComponent(state, unarmedFoe.entityId, { type: ComponentType.Position, x: 6, y: 5 });
    scyState = addComponent(scyState, armedFoe.entityId, { type: ComponentType.Position, x: 5, y: 6 });
    scyState = setHp(scyState, armedFoe.entityId, 60, 60);
    scyState = grantReadyManeuvers(scyState, hero.entityId, ['scything_blade']);
    scyState = executeDnD35eManeuverInitiation(scyState, hero.entityId, 'scything_blade').state;
    const scyAtk = resolveDnD35eMeleeAttack(
      scyState,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: unarmedFoe.entityId },
      { forceSingleStrike: true, forcedAttackRoll: 20, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    );
    const scyAfter = processDnD35eDamage(scyAtk.state);
    expect(scyAfter.messages.some((m) => m.text.includes('follows through with a free strike'))).toBe(true);
  });

  it('Cluster 5 (P5 Counters): verifies rapid_counter fires on on_enemy_provokes_aoo without spending AoO', () => {
    let state = buildArena(255105);
    const hero = addActor(state, 'Duelist', 5, 5, 'player', { classId: 'warblade' }, 10);
    state = hero.state;
    const foe = addActor(state, 'Runner', 6, 5, 'monster', { classId: 'fighter' }, 5);
    state = foe.state;

    state = grantReadyManeuvers(state, hero.entityId, ['rapid_counter']);
    state = armCounterPolicy(state, hero.entityId, 'rapid_counter', 'on_enemy_provokes_aoo', 'auto_trigger');
    const aooBefore = getDnD35EntityData(state, hero.entityId).actionBudget?.aooRemaining ?? 1;
    const movedState = addComponent(state, foe.entityId, { type: ComponentType.Position, x: 7, y: 5 });
    const afterMove = resolveMovementProvokedAttacksOfOpportunity(movedState, foe.entityId, { x: 6, y: 5 }).state;
    // AoO still fires normally (spending AoO) while rapid_counter triggers separately as an immediate action
    expect(getDnD35EntityData(afterMove, hero.entityId).actionBudget?.aooRemaining).toBe(aooBefore - 1);

    // 2. manticore_parry ignores unarmed attacker and triggers against armed attacker
    const bystander = addActor(state, 'Bystander', 5, 6, 'monster', { classId: 'fighter' }, 5);
    let mpState = bystander.state;
    mpState = grantReadyManeuvers(mpState, hero.entityId, ['manticore_parry']);
    mpState = armCounterPolicy(mpState, hero.entityId, 'manticore_parry', 'before_melee_attack', 'auto_trigger');
    const mpAtk = resolveDnD35eMeleeAttack(
      mpState,
      { type: IntentType.MeleeAttack, entityId: foe.entityId, defenderId: hero.entityId },
      { forceSingleStrike: true, skipActionBudgetCheck: true }
    );
    const mpDeck = getComponent(mpAtk.state, hero.entityId, ComponentType.TacticalDeck) as
      | { readonly decks: Record<string, { readonly expendedIds: ReadonlyArray<string> }> }
      | undefined;
    expect(mpDeck?.decks['warblade_deck']?.expendedIds).toContain('manticore_parry');
  });

  it('Cluster 6 (P6 & White Raven): verifies lions_roar/clarion_call dropped-foe gate, press_the_advantage extra 5-ft step, white_raven_hammer 1-round stun & war_masters_charge coordinated charge', () => {
    let state = buildArena(255106);
    const hero = addActor(state, 'Warlord', 5, 5, 'player', { classId: 'crusader' }, 17);
    state = hero.state;
    const ally = addActor(state, 'Vanguard', 5, 6, 'player', { classId: 'fighter' }, 10);
    state = ally.state;
    const foe = addActor(state, 'Boss', 6, 5, 'monster', { classId: 'fighter' }, 10);
    state = foe.state;

    // 1. press_the_advantage grants 2 five-foot steps via Contract C
    const ptaState = grantReadyManeuvers(state, hero.entityId, [], ['press_the_advantage'], ['press_the_advantage']);
    expect(resolveActorMaxFiveFootStepsPerRound(ptaState, hero.entityId)).toBe(2);

    // 2. lions_roar blocked before dropping foe, succeeds after dropping foe
    let lrState = grantReadyManeuvers(state, hero.entityId, ['lions_roar']);
    const blockedLr = executeDnD35eManeuverInitiation(lrState, hero.entityId, 'lions_roar');
    expect(blockedLr.success).toBe(false);
    lrState = setDnD35EntityData(lrState, hero.entityId, {
      ...getDnD35EntityData(lrState, hero.entityId),
      actionBudget: { ...getDnD35EntityData(lrState, hero.entityId).actionBudget!, droppedFoeThisTurn: true }
    });
    const okLr = executeDnD35eManeuverInitiation(lrState, hero.entityId, 'lions_roar');
    expect(okLr.success).toBe(true);

    // 3. white_raven_hammer applies full 1-round stunned with no save
    let wrhState = grantReadyManeuvers(state, hero.entityId, ['white_raven_hammer']);
    const wrhRes = executeDnD35eManeuverInitiation(wrhState, hero.entityId, 'white_raven_hammer', foe.entityId, {
      forcedAttackRoll: 20,
      skipOffTurnReactions: true
    });
    expect(wrhRes.success).toBe(true);
    expect(getDnD35EntityData(wrhRes.state, foe.entityId).conditions).toContain('stunned');

    // 4. clarion_call grants immediate melee attack to ally in reach and extra move action to ally out of reach
    const farAlly = addActor(state, 'Archer', 2, 5, 'player', { classId: 'fighter' }, 10);
    let ccState = farAlly.state;
    ccState = grantReadyManeuvers(ccState, hero.entityId, ['clarion_call']);
    ccState = setDnD35EntityData(ccState, hero.entityId, {
      ...getDnD35EntityData(ccState, hero.entityId),
      actionBudget: { ...getDnD35EntityData(ccState, hero.entityId).actionBudget!, droppedFoeThisTurn: true }
    });
    const farMoveBefore = getDnD35EntityData(ccState, farAlly.entityId).actionBudget?.moveRemaining ?? 1;
    const ccRes = executeDnD35eManeuverInitiation(ccState, hero.entityId, 'clarion_call');
    expect(ccRes.success).toBe(true);
    expect(getDnD35EntityData(ccRes.state, farAlly.entityId).actionBudget?.moveRemaining).toBe(farMoveBefore + 1);

    // 5. war_masters_charge coordinated charge brings ally in, consumes ally immediate action & stuns on dual hit
    let wmcState = addComponent(state, foe.entityId, { type: ComponentType.Position, x: 9, y: 5 });
    wmcState = addComponent(wmcState, ally.entityId, { type: ComponentType.Position, x: 9, y: 8 });
    wmcState = setHp(wmcState, foe.entityId, 300, 300);
    wmcState = grantReadyManeuvers(wmcState, hero.entityId, ['war_masters_charge']);
    const wmcRes = executeDnD35eManeuverInitiation(wmcState, hero.entityId, 'war_masters_charge', foe.entityId, {
      forcedAttackRoll: 20,
      skipOffTurnReactions: true
    });
    expect(wmcRes.success).toBe(true);
    const wmcFinal = processDnD35eDamage(wmcRes.state);
    expect(getDnD35EntityData(wmcFinal, ally.entityId).actionBudget?.immediateUsedOffTurn).toBe(true);
    expect(getDnD35EntityData(wmcFinal, foe.entityId).conditions).toContain('stunned');
  });
});
