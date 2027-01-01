import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type InteractionChain,
  type PositionComponent,
  type PropertyOverlayComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type StructuralComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import type { DnD35DeferredDeckRecovery, DnD35DeferredStrikeManeuver } from '../types/dnd35e_reaction.types.ts';
import type { MeleeAttackIntent } from '../../../types/intents/combat.intents.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { isHostile } from '../../../utils/faction.ts';
import {
  canMakeAttackOfOpportunity,
  consumeAttackOfOpportunity,
  consumeStandardActionFromBudget,
  filterAndOrderAoOReactors,
  type CandidateAoOReactor
} from '../action_economy.ts';
import { applyImmediateManeuverBuffEffect } from '../capabilities/capability_effect_bridge.ts';
import { resolveAttackRoll } from '../combat/attack_roll.ts';
import { executeCombatStrikeExchange, type StrikeManeuverOverlay } from '../combat/combat_exchange_pipeline.ts';
import { canExecuteWhirlwindAttack, resolveWhirlwindTargets } from '../combat/cleave_whirlwind.ts';
import { evaluateOffTurnImmediateReactions } from '../combat/immediate_reactions.ts';
import { evaluateAttackMartialCounters } from '../combat/maneuver_counter_units.ts';
import { collectActorReactiveCombatTriggers } from '../combat/stance_reactive_triggers.ts';
import { REACTIVE_COMBAT_TRIGGER_UNITS } from '../combat/stance_reactive_units.ts';
import { queueAndProcessStrikeDamage, runAllyAttackInterceptPhase } from '../combat/strike_shared_phases.ts';
import { getDnD35eActorSkillModifier } from '../skills/trade_social_checks.ts';
import { canExecuteTrampleMountFollowup } from '../companions/ride_mount_tactics.ts';
import { DND35E_COMBAT_EFFECT_TAG, DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { collectActorEffectBundles } from '../effect_bundle.ts';
import { resolveActiveStatusCapabilitySource } from '../capabilities/capability_status_source.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { collectActorIncarnumDAGContributions } from '../magic/incarnum.ts';
import { resolveActiveMartialStanceDefinitions } from '../combat/maneuver_stance_helpers.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { dndFloor } from '../math/multipliers.ts';
import { isRiderInFullMountCover } from '../ride_mount_resolver.ts';
import { isTargetWithinMeleeReach, resolveActorMeleeReachBand } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { type DnD35RendProfile, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from './dnd35e_damage_processor.ts';
import {
  prepareMeleeAttackCombatantsAndBudget,
  resolveMeleeAttackAgainstStructuralObject
} from './dnd35e_melee_helpers.ts';
import { resolveDnD35eRangedAttack } from './dnd35e_ranged_adapter.ts';
import { hydrateEntityRoundActionBudget } from './action_budget_hydration.ts';

export { processDnD35eDamage, resolveDnD35eRangedAttack };

/** Resolves an actor's effective shield AC bonus from the live DAG (equipped shield + enhancement + shield spells). */
export function resolveActorShieldAcBonus(state: GameState, actorId: EntityId): number {
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const rawShield = getDnD35EntityData(state, actorId).shieldBonus ?? 0;
  if (!dag) return rawShield;
  const mods = dag.statModifiers ?? [];
  const wornShieldMods = mods.filter((m) => m.targetStat === 'worn_shield_bonus');
  if (rawShield > 0) {
    wornShieldMods.push({
      targetStat: 'worn_shield_bonus',
      value: rawShield,
      bonusType: 'base',
      sourceId: 'physical_shield',
      origin: 'mundane'
    });
  }
  const wornShieldTotal = Math.max(
    0,
    resolveTypedModifiersWithBreakdown(wornShieldMods, { selfTags: dag.selfTags }).total
  );
  const standaloneShieldMods = mods.filter(
    (m) => (m.targetStat === 'ac' || m.targetStat === 'ac_shield') && m.bonusType === 'shield'
  );
  if (wornShieldTotal > 0) {
    standaloneShieldMods.push({
      targetStat: 'ac',
      value: wornShieldTotal,
      bonusType: 'shield',
      sourceId: 'worn_shield_substat',
      origin: 'mundane'
    });
  }
  return Math.max(0, resolveTypedModifiersWithBreakdown(standaloneShieldMods, { selfTags: dag.selfTags }).total);
}

/**
 * Executes a melee touch counter-attack (e.g., *Fire Riposte*) from `reactorId` against `targetId`,
 * resolving against Touch AC and routing energy damage through `queueAndProcessStrikeDamage`.
 */
export function executeDnD35eTouchCounterAttack(
  state: GameState,
  reactorId: EntityId,
  targetId: EntityId,
  damageDice: string,
  damageType: string
): { readonly state: GameState; readonly success: boolean } {
  if (!isTargetWithinMeleeReach(state, reactorId, targetId).inReach) {
    return { state, success: false };
  }
  const rEval = evaluateDnD35eEntityDAG(state, reactorId);
  const tEval = evaluateDnD35eEntityDAG(state, targetId);
  if (!rEval || !tEval) return { state, success: false };
  const atkBonus = rEval.attackRoutine.strikes[0]?.attackBonus ?? rEval.dagResult.effectiveBab ?? 0;
  const roll = resolveAttackRoll({
    attackBonus: atkBonus,
    targetAC: tEval.dagResult.acBreakdown.touchAC,
    weaponDice: damageDice,
    strModifier: 0,
    handedness: 'one_handed',
    flatDamageBonus: 0,
    critThreatMin: 20,
    critMultiplier: 2
  });
  if (!roll.hit) {
    return {
      state: addMessage(
        state,
        `Touch counter misses (${roll.totalAttackRoll} vs Touch AC ${tEval.dagResult.acBreakdown.touchAC})!`,
        MessageLogCategory.CombatMiss
      ),
      success: true
    };
  }
  const dmgRes = queueAndProcessStrikeDamage({
    state,
    attackerId: reactorId,
    defenderId: targetId,
    entries: [{ baseAmount: Math.max(1, roll.totalDamage), tags: ['melee', 'touch', 'energy', damageType] }]
  });
  return {
    state: addMessage(
      dmgRes.state,
      `Touch counter hits for ${dmgRes.totalScaledAmount} ${damageType} damage!`,
      MessageLogCategory.CombatHit
    ),
    success: true
  };
}

function buildMartialCounterHooks(): NonNullable<Parameters<typeof evaluateAttackMartialCounters>[0]['hooks']> {
  return {
    resolveMeleeAttackBonus: (s: GameState, rId: EntityId): number => {
      const ev = evaluateDnD35eEntityDAG(s, rId);
      return ev?.attackRoutine.strikes[0]?.attackBonus ?? ev?.dagResult.effectiveBab ?? 0;
    },
    resolveSkillBonus: getDnD35eActorSkillModifier,
    resolveShieldAcBonus: resolveActorShieldAcBonus,
    executeCounterAttack: (
      s: GameState,
      rId: EntityId,
      tId: EntityId,
      counterOpts?: { readonly attackBonusOffset?: number | undefined }
    ): { readonly state: GameState; readonly success: boolean; readonly hit?: boolean | undefined } => {
      const res = resolveDnD35eMeleeAttack(
        s,
        { type: IntentType.MeleeAttack, entityId: rId, defenderId: tId },
        {
          forceSingleStrike: true,
          skipActionBudgetCheck: true,
          skipOffTurnReactions: true,
          enforceReach: true,
          ...(counterOpts?.attackBonusOffset !== undefined ? { attackBonusOffset: counterOpts.attackBonusOffset } : {})
        }
      );
      return {
        state: processDnD35eDamage(res.state),
        success: res.success,
        ...(res.hit !== undefined ? { hit: res.hit } : {})
      };
    },
    executeTouchCounterAttack: executeDnD35eTouchCounterAttack,
    applyImmediateBuffEffect: applyImmediateManeuverBuffEffect
  };
}

/**
 * Resolves a melee attack intent in the `dnd35e` ruleset cartridge using the 5-phase
 * Composable `executeCombatStrikeExchange` pipeline (PreAttack, StrikeRoll, OnHitRiders,
 * PostStrikeReaction, and OnDropFollowup), or routes attacks against inanimate `StructuralComponent`
 * objects/doors through `applySrdObjectAttackDamage`.
 *
 * @param state The current GameState.
 * @param intent The MeleeAttackIntent to resolve.
 * @returns Updated GameState and success boolean.
 */
export function resolveDnD35eMeleeAttack(
  state: GameState,
  intent: MeleeAttackIntent,
  options?: {
    readonly isChargeAttack?: boolean | undefined;
    readonly allowFullAttackOnCharge?: boolean | undefined;
    readonly interaction?: InteractionChain | undefined;
    readonly skipActionBudgetCheck?: boolean | undefined;
    readonly forceSingleStrike?: boolean | undefined;
    readonly dualWeaponStrike?: boolean | undefined;
    readonly extraFullBabAttacks?: number | undefined;
    readonly attackRoutineMode?:
      | 'single'
      | 'dual_weapon'
      | 'full_attack'
      | 'double_full_attack'
      | 'two_highest_bab'
      | 'iterative_avalanche'
      | undefined;
    readonly strikeOverlay?: StrikeManeuverOverlay | undefined;
    readonly allowStructuralTarget?: boolean | undefined;
    readonly forcedAttackRoll?: number | undefined;
    readonly forcedDamageRolls?: ReadonlyArray<number> | undefined;
    readonly enforceReach?: boolean | undefined;
    readonly skipOffTurnReactions?: boolean | undefined;
    readonly isMovementAoo?: boolean | undefined;
    readonly isAttackOfOpportunity?: boolean | undefined;
    readonly defenderEffectTags?: ReadonlyArray<string> | undefined;
    readonly incomingDamageMultiplier?: number | undefined;
    readonly defenseAcFloor?: number | undefined;
    readonly extraDefenderAcBonus?: number | undefined;
    readonly attackBonusOffset?: number | undefined;
    readonly attackNegated?: boolean | undefined;
    readonly forcedCounterNaturalRoll?: number | undefined;
    readonly switchToStanceId?: string | undefined;
    readonly deferredStrikeManeuver?: DnD35DeferredStrikeManeuver | undefined;
    readonly deferredDeckRecovery?: DnD35DeferredDeckRecovery | undefined;
  }
): {
  state: GameState;
  success: boolean;
  readonly hit?: boolean | undefined;
  readonly deferred?: boolean | undefined;
} {
  const { entityId: attackerId, defenderId } = intent;
  const attackerFighter = getComponent(state, attackerId, ComponentType.Fighter);
  const targetFighter = getComponent(state, defenderId, ComponentType.Fighter);
  const targetStructural = getComponent(state, defenderId, ComponentType.Structural) as StructuralComponent | undefined;

  if (!attackerFighter) {
    return { state, success: false };
  }

  if (isRiderInFullMountCover(state, attackerId)) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'In Mount Cover',
        logMessage:
          'You cannot attack while hanging alongside your mount for Cover (Ride DC 15). Emerge from cover or use Epic Attack from Cover (Ride DC 60).'
      }),
      success: false
    };
  }

  const preAttackerEval = evaluateDnD35eEntityDAG(state, attackerId);

  if (options?.enforceReach === true) {
    const primaryStrike = preAttackerEval?.attackRoutine.strikes[0];
    if (primaryStrike?.isRanged === true && primaryStrike.rangeIncrementFt !== undefined) {
      const distCheck = isTargetWithinMeleeReach(state, attackerId, defenderId, preAttackerEval);
      const maxRangedFt = primaryStrike.rangeIncrementFt * 10;
      if (distCheck.distanceFt > maxRangedFt) {
        return {
          state: reportActorActionBlocked(state, attackerId, {
            headText: 'Out of Range',
            logMessage: `Target is out of ranged attack range (${distCheck.distanceFt} ft; max ${maxRangedFt} ft).`
          }),
          success: false
        };
      }
    } else {
      const reachCheck = isTargetWithinMeleeReach(state, attackerId, defenderId, preAttackerEval);
      if (!reachCheck.inReach) {
        return {
          state: reportActorActionBlocked(state, attackerId, {
            headText: 'Out of Reach',
            logMessage: `Target is out of melee reach (${reachCheck.distanceFt} ft; reach ${reachCheck.band.maxReachFt} ft).`
          }),
          success: false
        };
      }
    }
  }

  if (preAttackerEval && !preAttackerEval.canAttack) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'Total Defense',
        logMessage: 'Cannot attack while in Total Defense stance!',
        logCategory: MessageLogCategory.CombatMiss
      }),
      success: false
    };
  }

  const preAttackerData = getDnD35EntityData(state, attackerId);
  const preActionBudget =
    preAttackerData.actionBudget ??
    (state.engineMode === EngineMode.RTwP ? hydrateEntityRoundActionBudget(state, attackerId) : undefined);
  if (options?.skipActionBudgetCheck !== true && preActionBudget && preActionBudget.standardRemaining < 1) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'No Standard Action',
        logMessage: 'No Standard action remaining to attack this round.'
      }),
      success: false
    };
  }

  if (!targetFighter && targetStructural) {
    return resolveMeleeAttackAgainstStructuralObject({
      state,
      attackerId,
      defenderId,
      preAttackerEval,
      preActionBudget,
      allowStructuralTarget: options?.allowStructuralTarget,
      skipActionBudgetCheck: options?.skipActionBudgetCheck,
      strikeOverlay: options?.strikeOverlay
    });
  }

  if (!targetFighter) {
    return { state, success: false };
  }

  const baseInteraction =
    options?.interaction ??
    intent.interaction ??
    createInteractionChain(attackerId, {
      kind: 'intent',
      intentType: intent.type,
      actorId: attackerId
    });
  const actionInteraction = appendInteractionFrame(baseInteraction, {
    kind: 'action',
    actionId: options?.isChargeAttack === true ? 'charge_attack' : 'melee_attack',
    actorId: attackerId
  });

  const reactionRes =
    options?.skipOffTurnReactions === true
      ? {
          state,
          triggered: false,
          defenderTeleportedOutOfReach: false,
          promptedForReaction: false,
          ...(options?.defenseAcFloor !== undefined ? { defenseAcFloor: options.defenseAcFloor } : {}),
          ...(options?.attackNegated === true ? { attackNegated: true } : {})
        }
      : evaluateOffTurnImmediateReactions(state, 'before_melee_attack', attackerId, defenderId, {
          ...(options?.isChargeAttack !== undefined ? { isChargeAttack: options.isChargeAttack } : {}),
          ...(options?.skipActionBudgetCheck !== undefined
            ? { skipActionBudgetCheck: options.skipActionBudgetCheck }
            : {}),
          ...(options?.forcedCounterNaturalRoll !== undefined
            ? { forcedCounterNaturalRoll: options.forcedCounterNaturalRoll }
            : {}),
          ...(options?.switchToStanceId !== undefined ? { switchToStanceId: options.switchToStanceId } : {}),
          ...(options?.deferredStrikeManeuver !== undefined
            ? { deferredStrikeManeuver: options.deferredStrikeManeuver }
            : {}),
          ...(options?.deferredDeckRecovery !== undefined
            ? { deferredDeckRecovery: options.deferredDeckRecovery }
            : {}),
          resolveDefenderAttackBonus: (s, rId) => {
            const ev = evaluateDnD35eEntityDAG(s, rId);
            return ev?.attackRoutine.strikes[0]?.attackBonus ?? ev?.dagResult.effectiveBab ?? 0;
          },
          resolveSkillBonus: getDnD35eActorSkillModifier,
          resolveShieldAcBonus: resolveActorShieldAcBonus,
          executeCounterAttack: (s, rId, tId, counterOpts) => {
            const res = resolveDnD35eMeleeAttack(
              s,
              { type: IntentType.MeleeAttack, entityId: rId, defenderId: tId },
              {
                forceSingleStrike: true,
                skipActionBudgetCheck: true,
                skipOffTurnReactions: true,
                enforceReach: true,
                ...(counterOpts?.attackBonusOffset !== undefined
                  ? { attackBonusOffset: counterOpts.attackBonusOffset }
                  : {})
              }
            );
            return {
              state: processDnD35eDamage(res.state),
              success: res.success,
              ...(res.hit !== undefined ? { hit: res.hit } : {})
            };
          },
          executeTouchCounterAttack: executeDnD35eTouchCounterAttack,
          applyImmediateBuffEffect: applyImmediateManeuverBuffEffect,
          interaction: actionInteraction
        });
  let activeState = reactionRes.state;
  if (reactionRes.promptedForReaction) {
    return { state: activeState, success: true, deferred: true };
  }

  const attackerFighterAfterReaction = getComponent(activeState, attackerId, ComponentType.Fighter) as
    FighterComponent | undefined;
  if (
    getComponent(activeState, attackerId, ComponentType.Death) !== undefined ||
    !attackerFighterAfterReaction ||
    attackerFighterAfterReaction.hp <= 0
  ) {
    return { state: activeState, success: true };
  }

  if (reactionRes.attackNegated === true) {
    const attackerDataPostReaction = resolveEffectiveEntityDataWithOverlays(
      getDnD35EntityData(activeState, attackerId),
      getComponent(activeState, attackerId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
    );
    const budget = attackerDataPostReaction.actionBudget;
    if (options?.skipActionBudgetCheck !== true && budget && budget.standardRemaining >= 1) {
      const stdRes = consumeStandardActionFromBudget(budget);
      activeState = setDnD35EntityData(activeState, attackerId, {
        ...attackerDataPostReaction,
        actionBudget: stdRes.budget
      });
    }
    return { state: activeState, success: true };
  }

  if (reactionRes.defenderTeleportedOutOfReach) {
    const attackerDataPostReaction = resolveEffectiveEntityDataWithOverlays(
      getDnD35EntityData(activeState, attackerId),
      getComponent(activeState, attackerId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
    );
    const budget = attackerDataPostReaction.actionBudget;
    if (options?.skipActionBudgetCheck !== true && budget && budget.standardRemaining >= 1) {
      const stdRes = consumeStandardActionFromBudget(budget);
      activeState = setDnD35EntityData(activeState, attackerId, {
        ...attackerDataPostReaction,
        actionBudget: stdRes.budget
      });
    }
    return {
      state: addMessage(
        activeState,
        'Melee attack swings through empty space as defender blinks away!',
        MessageLogCategory.CombatMiss
      ),
      success: true
    };
  }
  const effectiveDefenseAcFloor = reactionRes.defenseAcFloor ?? options?.defenseAcFloor;

  const interceptPhase = runAllyAttackInterceptPhase({
    state: activeState,
    attackerId,
    defenderId,
    isRangedAttack: false,
    ...(options?.skipOffTurnReactions !== undefined ? { skipOffTurnReactions: options.skipOffTurnReactions } : {}),
    ...(options?.incomingDamageMultiplier !== undefined
      ? { incomingDamageMultiplier: options.incomingDamageMultiplier }
      : {}),
    ...(options?.isChargeAttack !== undefined ? { isChargeAttack: options.isChargeAttack } : {}),
    ...(options?.skipActionBudgetCheck !== undefined ? { skipActionBudgetCheck: options.skipActionBudgetCheck } : {}),
    ...(options?.deferredStrikeManeuver !== undefined
      ? { deferredStrikeManeuver: options.deferredStrikeManeuver }
      : {}),
    ...(options?.deferredDeckRecovery !== undefined ? { deferredDeckRecovery: options.deferredDeckRecovery } : {}),
    ...(effectiveDefenseAcFloor !== undefined ? { defenseAcFloor: effectiveDefenseAcFloor } : {}),
    resolveDefenderAttackBonus: (s, rId) => {
      const ev = evaluateDnD35eEntityDAG(s, rId);
      return ev?.attackRoutine.strikes[0]?.attackBonus ?? ev?.dagResult.effectiveBab ?? 0;
    },
    resolveSkillBonus: getDnD35eActorSkillModifier,
    resolveShieldAcBonus: resolveActorShieldAcBonus,
    executeCounterAttack: (s, rId, tId, counterOpts) => {
      const res = resolveDnD35eMeleeAttack(
        s,
        { type: IntentType.MeleeAttack, entityId: rId, defenderId: tId },
        {
          forceSingleStrike: true,
          skipActionBudgetCheck: true,
          skipOffTurnReactions: true,
          enforceReach: true,
          ...(counterOpts?.attackBonusOffset !== undefined ? { attackBonusOffset: counterOpts.attackBonusOffset } : {})
        }
      );
      return {
        state: processDnD35eDamage(res.state),
        success: res.success,
        ...(res.hit !== undefined ? { hit: res.hit } : {})
      };
    },
    executeTouchCounterAttack: executeDnD35eTouchCounterAttack,
    applyImmediateBuffEffect: applyImmediateManeuverBuffEffect,
    interaction: actionInteraction
  });
  activeState = interceptPhase.state;
  if (interceptPhase.promptedForReaction) {
    return { state: activeState, success: true, deferred: true };
  }
  const attackerFighterAfterIntercept = getComponent(activeState, attackerId, ComponentType.Fighter) as
    FighterComponent | undefined;
  if (
    getComponent(activeState, attackerId, ComponentType.Death) !== undefined ||
    !attackerFighterAfterIntercept ||
    attackerFighterAfterIntercept.hp <= 0
  ) {
    return { state: activeState, success: true };
  }
  if (interceptPhase.attackNegated === true) {
    const attackerDataPost = resolveEffectiveEntityDataWithOverlays(
      getDnD35EntityData(activeState, attackerId),
      getComponent(activeState, attackerId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
    );
    const budget = attackerDataPost.actionBudget;
    if (options?.skipActionBudgetCheck !== true && budget && budget.standardRemaining >= 1) {
      const stdRes = consumeStandardActionFromBudget(budget);
      activeState = setDnD35EntityData(activeState, attackerId, {
        ...attackerDataPost,
        actionBudget: stdRes.budget
      });
    }
    return { state: activeState, success: true };
  }
  const mergedDefenseAcFloor =
    interceptPhase.defenseAcFloor !== undefined && effectiveDefenseAcFloor !== undefined
      ? Math.max(interceptPhase.defenseAcFloor, effectiveDefenseAcFloor)
      : (interceptPhase.defenseAcFloor ?? effectiveDefenseAcFloor);
  const effectiveAllyAcBonus =
    interceptPhase.allyAcBonus !== undefined || options?.extraDefenderAcBonus !== undefined
      ? (interceptPhase.allyAcBonus ?? 0) + (options?.extraDefenderAcBonus ?? 0)
      : undefined;
  const effectiveDefenderId = interceptPhase.effectiveDefenderId;
  const effectiveIncomingDamageMultiplier = interceptPhase.effectiveIncomingDamageMultiplier;
  const effectiveTargetFighter =
    effectiveDefenderId === defenderId
      ? targetFighter
      : ((getComponent(activeState, effectiveDefenderId, ComponentType.Fighter) as FighterComponent | undefined) ??
        targetFighter);

  const contextualDefenderEffectTags: string[] = [...(options?.defenderEffectTags ?? [])];
  const contextualAttackerEffectTags: string[] = [];
  if (options?.isMovementAoo === true) {
    contextualDefenderEffectTags.push(DND35E_COMBAT_EFFECT_TAG.AooMovement, DND35E_COMBAT_EFFECT_TAG.AttackAoo);
    contextualAttackerEffectTags.push(DND35E_COMBAT_EFFECT_TAG.AooMovement, DND35E_COMBAT_EFFECT_TAG.AttackAoo);
  } else if (options?.isAttackOfOpportunity === true) {
    contextualDefenderEffectTags.push(DND35E_COMBAT_EFFECT_TAG.AttackAoo);
    contextualAttackerEffectTags.push(DND35E_COMBAT_EFFECT_TAG.AttackAoo);
  }

  const prep = prepareMeleeAttackCombatantsAndBudget({
    activeState,
    attackerId,
    defenderId: effectiveDefenderId,
    isChargeAttack: options?.isChargeAttack,
    ...(options?.allowFullAttackOnCharge !== undefined
      ? { allowFullAttackOnCharge: options.allowFullAttackOnCharge }
      : {}),
    forceSingleStrike: options?.forceSingleStrike,
    ...(options?.dualWeaponStrike !== undefined ? { dualWeaponStrike: options.dualWeaponStrike } : {}),
    ...(options?.extraFullBabAttacks !== undefined ? { extraFullBabAttacks: options.extraFullBabAttacks } : {}),
    ...(options?.attackRoutineMode !== undefined ? { attackRoutineMode: options.attackRoutineMode } : {}),
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    ...(contextualAttackerEffectTags.length > 0 ? { attackerEffectTags: contextualAttackerEffectTags } : {}),
    ...(contextualDefenderEffectTags.length > 0 ? { defenderEffectTags: contextualDefenderEffectTags } : {})
  });
  if (!prep.ok) {
    return { state: prep.state, success: false };
  }

  // Read-only pre-filter for executable strikes BEFORE committing actionBudget or consuming resource pools (B9 Site 1).
  const initialPoolComp = getComponent(prep.runningState, attackerId, ComponentType.ResourcePool) as
    ResourcePoolComponent | undefined;
  const projectedPoolBalances = new Map<string, number>();
  let blockedByReach = false;
  let blockedByVolley = false;
  let firstOutOfReachInfo: { readonly distanceFt: number; readonly maxReachFt: number } | undefined;
  const executableStrikes: Array<(typeof prep.strikes)[number]> = [];

  for (const strike of prep.strikes) {
    if (strike.volleyPoolId !== undefined) {
      const poolEntry = initialPoolComp?.pools[strike.volleyPoolId];
      if (poolEntry !== undefined) {
        const remaining = projectedPoolBalances.get(strike.volleyPoolId) ?? poolEntry.current;
        if (remaining < 1) {
          blockedByVolley = true;
          continue;
        }
        projectedPoolBalances.set(strike.volleyPoolId, remaining - 1);
      }
    }
    if (
      (options?.enforceReach === true || prep.isFullAttack) &&
      (strike.isRanged !== true || strike.rangeIncrementFt === undefined)
    ) {
      const strikeReachCheck = isTargetWithinMeleeReach(
        prep.runningState,
        attackerId,
        effectiveDefenderId,
        prep.attackerEval,
        {
          strikeReachFtOverride: strike.reachFt,
          strikesAdjacentOverride: strike.strikesAdjacent
        }
      );
      if (!strikeReachCheck.inReach) {
        blockedByReach = true;
        if (firstOutOfReachInfo === undefined) {
          firstOutOfReachInfo = {
            distanceFt: strikeReachCheck.distanceFt,
            maxReachFt: strikeReachCheck.band.maxReachFt
          };
        }
        continue;
      }
    }
    executableStrikes.push(strike);
  }

  if (executableStrikes.length === 0) {
    if (blockedByReach && firstOutOfReachInfo !== undefined) {
      return {
        state: reportActorActionBlocked(prep.runningState, attackerId, {
          headText: 'Out of Reach',
          logMessage: `Target is out of melee reach (${firstOutOfReachInfo.distanceFt} ft; reach ${firstOutOfReachInfo.maxReachFt} ft).`
        }),
        success: false
      };
    }
    if (blockedByVolley) {
      return {
        state: reportActorActionBlocked(prep.runningState, attackerId, {
          headText: 'Volley Exhausted',
          logMessage: 'No volley charges remaining for this attack.'
        }),
        success: false
      };
    }
    return { state: prep.runningState, success: false };
  }

  let runningState = prep.runningState;
  if (prep.pendingActionBudget !== undefined) {
    runningState = setDnD35EntityData(runningState, attackerId, {
      ...getDnD35EntityData(runningState, attackerId),
      actionBudget: prep.pendingActionBudget
    });
  }

  let anyStrikeAttempted = false;
  let anyStrikeHit = false;
  const initialDefenderHp = effectiveTargetFighter.hp;
  let defenderHpRemaining = effectiveTargetFighter.hp;
  let cleavesUsedThisTurn = 0;
  const hitsByNaturalWeaponId: Record<string, number> = {};

  if (options?.skipOffTurnReactions !== true) {
    const atkStatuses = getComponent(runningState, attackerId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const rebukeSources = new Set<EntityId>();
    for (const eff of atkStatuses?.activeEffects ?? []) {
      if (eff.duration <= 0 && eff.isPermanent !== true) continue;
      if (!eff.grantedTags?.includes(DND35E_RULE_KEY.ProvokesAooOnAttackOtherThanSource)) continue;
      if (eff.sourceEntityId === undefined || eff.sourceEntityId === effectiveDefenderId) continue;
      rebukeSources.add(eff.sourceEntityId);
    }
    for (const sourceId of rebukeSources) {
      const srcFighter = getComponent(runningState, sourceId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!srcFighter || srcFighter.hp <= 0) continue;
      if (getComponent(runningState, sourceId, ComponentType.Death) !== undefined) continue;
      if (!isTargetWithinMeleeReach(runningState, sourceId, attackerId).inReach) continue;
      const srcDnd = getDnD35EntityData(runningState, sourceId);
      const srcBudget = srcDnd.actionBudget ?? hydrateEntityRoundActionBudget(runningState, sourceId);
      if (!canMakeAttackOfOpportunity(srcBudget)) continue;
      runningState = setDnD35EntityData(runningState, sourceId, {
        ...srcDnd,
        actionBudget: consumeAttackOfOpportunity(srcBudget)
      });
      const aooRes = resolveDnD35eMeleeAttack(
        runningState,
        { type: IntentType.MeleeAttack, entityId: sourceId, defenderId: attackerId },
        {
          forceSingleStrike: true,
          skipActionBudgetCheck: true,
          skipOffTurnReactions: true,
          isAttackOfOpportunity: true,
          enforceReach: true
        }
      );
      runningState = processDnD35eDamage(aooRes.state);
      const liveAtkFighter = getComponent(runningState, attackerId, ComponentType.Fighter) as
        FighterComponent | undefined;
      if (
        !liveAtkFighter ||
        liveAtkFighter.hp <= 0 ||
        getComponent(runningState, attackerId, ComponentType.Death) !== undefined
      ) {
        return { state: runningState, success: true, hit: false };
      }
    }
  }

  for (let sIdx = 0; sIdx < executableStrikes.length; sIdx++) {
    const strike = executableStrikes[sIdx]!;
    if (strike.volleyPoolId !== undefined) {
      const poolComp = getComponent(runningState, attackerId, ComponentType.ResourcePool) as
        ResourcePoolComponent | undefined;
      if (poolComp?.pools[strike.volleyPoolId] !== undefined) {
        const spend = consumeResourcePool(runningState, attackerId, strike.volleyPoolId, 1);
        if (!spend.allowed) {
          continue;
        }
        runningState = spend.state;
      }
    }
    anyStrikeAttempted = true;

    const exchangeRes = executeCombatStrikeExchange({
      state: runningState,
      attackerId,
      defenderId: effectiveDefenderId,
      strike,
      strikeIndex: sIdx,
      totalStrikes: prep.strikes.length,
      attackerData: prep.attackerData,
      defenderData: prep.defenderData,
      attackerSelfTags: prep.attackerSelfTags,
      defenderSelfTags: prep.defenderSelfTags,
      attackerEval: prep.attackerEval,
      defenderEval: prep.defenderEval,
      defenderHpRemaining,
      cleavesUsedThisTurn,
      isChargeAttack: prep.isChargeAttack,
      interaction: actionInteraction,
      ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
      ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {}),
      ...(options?.strikeOverlay !== undefined ? { strikeOverlay: options.strikeOverlay } : {}),
      ...(contextualAttackerEffectTags.length > 0 ? { attackEffectTags: contextualAttackerEffectTags } : {}),
      ...(effectiveIncomingDamageMultiplier !== undefined
        ? { incomingDamageMultiplier: effectiveIncomingDamageMultiplier }
        : {}),
      ...(sIdx === 0 && mergedDefenseAcFloor !== undefined ? { defenseAcFloor: mergedDefenseAcFloor } : {}),
      ...(sIdx === 0 && effectiveAllyAcBonus !== undefined ? { extraDefenderAcBonus: effectiveAllyAcBonus } : {}),
      ...(options?.attackBonusOffset !== undefined ? { attackBonusOffset: options.attackBonusOffset } : {})
    });

    runningState = exchangeRes.state;
    defenderHpRemaining = exchangeRes.defenderHpRemaining;
    cleavesUsedThisTurn = exchangeRes.cleavesUsedThisTurn;
    if (exchangeRes.hit) {
      anyStrikeHit = true;
      hitsByNaturalWeaponId['__total_hits__'] = (hitsByNaturalWeaponId['__total_hits__'] ?? 0) + 1;
      if (strike.naturalWeaponId) {
        hitsByNaturalWeaponId[strike.naturalWeaponId] = (hitsByNaturalWeaponId[strike.naturalWeaponId] ?? 0) + 1;
      }
    }

    if (options?.attackRoutineMode === 'iterative_avalanche' && !exchangeRes.hit) {
      break;
    }

    if (defenderHpRemaining <= 0) {
      break;
    }
  }

  if (defenderHpRemaining > 0) {
    const sysContent = getDnD35SystemContent(runningState.campaign);
    if (sysContent) {
      const rendProfiles: DnD35RendProfile[] = [];
      for (const { bundle } of collectActorEffectBundles(prep.attackerData, sysContent)) {
        if (bundle.rendProfile) {
          rendProfiles.push(bundle.rendProfile);
        }
      }
      const incarnumRendContrib = collectActorIncarnumDAGContributions(
        prep.attackerData,
        sysContent,
        prep.attackerSelfTags
      );
      if (incarnumRendContrib.rendProfiles.length > 0) {
        rendProfiles.push(...incarnumRendContrib.rendProfiles);
      }
      const attackerInAntimagic = isEntityInAntimagicZone(runningState, attackerId);
      for (const stanceDef of resolveActiveMartialStanceDefinitions(
        runningState,
        attackerId,
        sysContent,
        attackerInAntimagic
      )) {
        if (stanceDef.stanceProfile?.effectBundle?.rendProfile) {
          rendProfiles.push(stanceDef.stanceProfile.effectBundle.rendProfile);
        }
      }
      const attackerStatuses = getComponent(runningState, attackerId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      if (attackerStatuses) {
        for (const eff of attackerStatuses.activeEffects) {
          if (eff.duration <= 0 && eff.isPermanent !== true) continue;
          const capSrc = resolveActiveStatusCapabilitySource(eff.effectId, sysContent, {
            sourcePath: eff.sourcePath
          });
          if (!capSrc?.effectBundle?.rendProfile) continue;
          if (attackerInAntimagic && isOriginSuppressedByAntimagic(capSrc.classification)) continue;
          rendProfiles.push(capSrc.effectBundle.rendProfile);
        }
      }
      const strMod = prep.attackerEval.dagResult.effectiveAbilityModifiers.str;
      for (const rend of rendProfiles) {
        const hitCount =
          rend.requiredNaturalWeaponId !== undefined
            ? (hitsByNaturalWeaponId[rend.requiredNaturalWeaponId] ?? 0)
            : (hitsByNaturalWeaponId['__total_hits__'] ?? 0);
        if (hitCount < rend.minHitsInRoutine) continue;
        const strBonus = rend.strMultiplier === 0 ? 0 : strMod > 0 ? dndFloor(strMod * rend.strMultiplier) : strMod;
        let rendDmg = evaluateDiceExpression(rend.damageDice).total + strBonus;
        if (rend.extraDicePerAdditionalHit && hitCount > rend.minHitsInRoutine) {
          const extraHits = Math.min(hitCount - rend.minHitsInRoutine, rend.maxExtraHits ?? Number.MAX_SAFE_INTEGER);
          for (let e = 0; e < extraHits; e++) {
            rendDmg += evaluateDiceExpression(rend.extraDicePerAdditionalHit).total;
          }
        }
        rendDmg = Math.max(1, rendDmg);
        const existingDmg = getComponent(runningState, effectiveDefenderId, ComponentType.Damage) as
          DamageComponent | undefined;
        runningState = addComponent(runningState, effectiveDefenderId, {
          type: ComponentType.Damage,
          instances: [
            ...(existingDmg?.instances ?? []),
            {
              amount: rendDmg,
              sourceEntityId: attackerId,
              tags: ['melee', 'physical', 'rend', rend.damageType],
              interaction: actionInteraction
            }
          ]
        });
        runningState = processDnD35eDamage(runningState);
        const attName = resolveEntityDisplayName(runningState, attackerId, 'Creature');
        const defName = resolveEntityDisplayName(runningState, effectiveDefenderId, 'Target');
        const rendTriggerLabel =
          rend.requiredNaturalWeaponId !== undefined
            ? `both ${rend.requiredNaturalWeaponId} attacks`
            : `${hitCount} attacks`;
        runningState = addMessage(
          runningState,
          `[${rend.label ?? 'Rend'}] ${attName} latches on with ${rendTriggerLabel} and rends ${defName} for ${rendDmg} ${rend.damageType} damage!`,
          MessageLogCategory.CombatHit
        );
      }
    }
  }

  if (anyStrikeAttempted && prep.attackerData.ephemeralWeapon) {
    const postData = getDnD35EntityData(runningState, attackerId);
    if (postData.ephemeralWeapon) {
      const { ephemeralWeapon: _expired, ...cleanedData } = postData;
      runningState = setDnD35EntityData(runningState, attackerId, cleanedData);
    }
  }

  if (
    anyStrikeAttempted &&
    prep.isFullAttack &&
    (prep.attackerData.actionBudget?.distanceMovedThisRoundFt ?? 0) === 0
  ) {
    const sysContent = getDnD35SystemContent(runningState.campaign);
    const triggers = collectActorReactiveCombatTriggers(runningState, attackerId, sysContent);
    for (const trigger of triggers) {
      if (trigger.kind !== 'on_stationary_full_attack_aoe') continue;
      runningState = REACTIVE_COMBAT_TRIGGER_UNITS.on_stationary_full_attack_aoe.execute(trigger, {
        state: runningState,
        ownerId: attackerId,
        attackerId,
        defenderId: effectiveDefenderId,
        sysContent: sysContent ?? undefined
      });
    }
  }

  if (anyStrikeAttempted && options?.skipOffTurnReactions !== true) {
    const afterAnyRes = evaluateAttackMartialCounters({
      state: runningState,
      defenderId: effectiveDefenderId,
      attackerId,
      triggerWindow: 'after_any_attack',
      allowAutoPausePrompt: false,
      hooks: buildMartialCounterHooks()
    });
    runningState = afterAnyRes.state;
  }

  const postDefFighterCheck = getComponent(runningState, effectiveDefenderId, ComponentType.Fighter) as
    FighterComponent | undefined;
  const liveDefHp = postDefFighterCheck?.hp ?? defenderHpRemaining;
  if (initialDefenderHp > 0 && liveDefHp <= 0 && isHostile(runningState, attackerId, effectiveDefenderId)) {
    const killerDnd = getDnD35EntityData(runningState, attackerId);
    const killerBudget = killerDnd.actionBudget ?? hydrateEntityRoundActionBudget(runningState, attackerId);
    runningState = setDnD35EntityData(runningState, attackerId, {
      ...killerDnd,
      actionBudget: {
        ...killerBudget,
        droppedFoeThisTurn: true,
        foesDroppedThisTurnCount: (killerBudget.foesDroppedThisTurnCount ?? 0) + 1,
        lastDroppedFoeEntityId: effectiveDefenderId
      }
    });
  }

  return {
    state: runningState,
    success: anyStrikeAttempted,
    hit: anyStrikeHit
  };
}

/**
 * Resolves movement-provoked Attacks of Opportunity from living hostile actors whose melee reach
 * covered `fromPos`, deducting `aooRemaining` and invoking `resolveDnD35eMeleeAttack` with
 * `isMovementAoo: true` so Mobility (`aoo:movement`) and AoO-scoped modifiers trigger live.
 *
 * @param state Current immutable GameState.
 * @param moverId Moving entity ID that vacated a threatened square.
 * @param fromPos Vacated tile coordinate.
 * @param options Optional deterministic attack roll override for testing.
 * @returns Updated GameState and list of reactor entity IDs that struck.
 */
export function resolveMovementProvokedAttacksOfOpportunity(
  state: GameState,
  moverId: EntityId,
  fromPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: {
    readonly forcedAttackRoll?: number | undefined;
    readonly onlyReactorIds?: ReadonlySet<EntityId> | undefined;
  }
): { readonly state: GameState; readonly struckByReactorIds: ReadonlyArray<EntityId> } {
  const moverFighter = getComponent(state, moverId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!moverFighter || moverFighter.hp <= 0) {
    return { state, struckByReactorIds: [] };
  }
  const moverPos = getComponent(state, moverId, ComponentType.Position) as PositionComponent | undefined;
  const fromZ = fromPos.z ?? moverPos?.z ?? 0;

  const moverData = getDnD35EntityData(state, moverId);
  const provokerBudget = moverData.actionBudget ?? hydrateEntityRoundActionBudget(state, moverId);

  const candidates: CandidateAoOReactor[] = [];
  for (const candId of state.entities) {
    if (candId === moverId) continue;
    if (options?.onlyReactorIds && !options.onlyReactorIds.has(candId)) continue;
    const candFighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!candFighter || candFighter.hp <= 0 || !candPos || !isHostile(state, moverId, candId)) continue;
    const reachCheck = isTargetWithinMeleeReach(state, candId, moverId, undefined, {
      targetPosOverride: { x: fromPos.x, y: fromPos.y, z: fromZ },
      excludeTurnOnlyReach: true
    });
    if (!reachCheck.inReach) continue;

    const candDag = evaluateDnD35eEntityDAG(state, candId);
    if (!candDag || !candDag.canAttack || candDag.attackRoutine.strikes.length === 0) continue;
    const candData = getDnD35EntityData(state, candId);
    const candBudget = candData.actionBudget ?? hydrateEntityRoundActionBudget(state, candId);
    const hasCombatReflexes =
      candDag.ruleOverrides?.some(
        (r) =>
          (r.ruleKey === DND35E_RULE_KEY.BonusAooFromDex || r.ruleKey === DND35E_RULE_KEY.AooWhileFlatFooted) &&
          r.value === true
      ) ?? false;

    candidates.push({
      reactorId: candId,
      aooRemaining: candBudget.aooRemaining,
      ...(candBudget.unlimitedAoO === true ? { unlimitedAoO: true } : {}),
      isFlatFooted: candBudget.isFlatFooted,
      hasCombatReflexes,
      isArmedOrThreatening: true,
      targetHasCover: false,
      targetHasTotalConcealment: false
    });
  }

  if (candidates.length === 0) {
    return { state, struckByReactorIds: [] };
  }

  let runningState = state;
  const struckByReactorIds: EntityId[] = [];

  for (const cand of candidates) {
    const liveMover = getComponent(runningState, moverId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!liveMover || liveMover.hp <= 0) break;
    const candReactorId = cand.reactorId as EntityId;
    if (candReactorId === moverId || !isHostile(runningState, moverId, candReactorId)) continue;
    const rapidRes = evaluateAttackMartialCounters({
      state: runningState,
      defenderId: candReactorId,
      attackerId: moverId,
      triggerWindow: 'on_enemy_provokes_aoo',
      allowAutoPausePrompt: false,
      hooks: buildMartialCounterHooks()
    });
    runningState = rapidRes.state;
  }

  const ordered = filterAndOrderAoOReactors('movement', provokerBudget, candidates);
  if (ordered.lifoReactorIds.length === 0) {
    return { state: runningState, struckByReactorIds };
  }

  runningState = setDnD35EntityData(runningState, moverId, {
    ...moverData,
    actionBudget: ordered.updatedProvokerBudget
  });

  for (const reactorNum of ordered.lifoReactorIds) {
    const reactorId = reactorNum as EntityId;
    const liveMover = getComponent(runningState, moverId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!liveMover || liveMover.hp <= 0) break;

    const rData = getDnD35EntityData(runningState, reactorId);
    const rBudget = rData.actionBudget ?? hydrateEntityRoundActionBudget(runningState, reactorId);
    if (!canMakeAttackOfOpportunity(rBudget)) continue;
    runningState = setDnD35EntityData(runningState, reactorId, {
      ...rData,
      actionBudget: consumeAttackOfOpportunity(rBudget)
    });

    const beforeAooRes = evaluateAttackMartialCounters({
      state: runningState,
      defenderId: moverId,
      attackerId: reactorId,
      triggerWindow: 'before_incoming_aoo',
      allowAutoPausePrompt: false,
      hooks: buildMartialCounterHooks()
    });
    runningState = beforeAooRes.state;
    if (beforeAooRes.attackNegated || beforeAooRes.defenderTeleportedOutOfReach) {
      continue;
    }

    const moverHpBefore = liveMover.hp;
    const aooExtraAcBonus = beforeAooRes.selfAcBonus ?? beforeAooRes.allyAcBonus;
    const aooRes = resolveDnD35eMeleeAttack(
      runningState,
      { type: IntentType.MeleeAttack, entityId: reactorId, defenderId: moverId },
      {
        forceSingleStrike: true,
        skipActionBudgetCheck: true,
        isMovementAoo: true,
        ...(beforeAooRes.defenseAcFloor !== undefined ? { defenseAcFloor: beforeAooRes.defenseAcFloor } : {}),
        ...(aooExtraAcBonus !== undefined ? { extraDefenderAcBonus: aooExtraAcBonus } : {}),
        ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {})
      }
    );
    runningState = aooRes.state;
    if (aooRes.success) {
      struckByReactorIds.push(reactorId);
    }

    if (beforeAooRes.aooProvokeCounterActive === true) {
      const moverAfter = getComponent(runningState, moverId, ComponentType.Fighter) as FighterComponent | undefined;
      const aooHit = moverAfter !== undefined && moverAfter.hp < moverHpBefore;
      if (!aooHit) {
        const mData = getDnD35EntityData(runningState, moverId);
        const mBudget = mData.actionBudget ?? hydrateEntityRoundActionBudget(runningState, moverId);
        if (canMakeAttackOfOpportunity(mBudget)) {
          runningState = setDnD35EntityData(runningState, moverId, {
            ...mData,
            actionBudget: consumeAttackOfOpportunity(mBudget)
          });
          const counterRes = resolveDnD35eMeleeAttack(
            runningState,
            { type: IntentType.MeleeAttack, entityId: moverId, defenderId: reactorId },
            {
              forceSingleStrike: true,
              skipActionBudgetCheck: true,
              skipOffTurnReactions: true,
              isAttackOfOpportunity: true,
              enforceReach: true
            }
          );
          runningState = processDnD35eDamage(counterRes.state);
        }
      } else {
        for (const allyId of runningState.entities) {
          if (allyId === moverId || allyId === reactorId) continue;
          const aFighter = getComponent(runningState, allyId, ComponentType.Fighter) as FighterComponent | undefined;
          if (!aFighter || aFighter.hp <= 0) continue;
          if (isHostile(runningState, allyId, moverId) || !isHostile(runningState, allyId, reactorId)) continue;
          if (!isTargetWithinMeleeReach(runningState, allyId, reactorId).inReach) continue;
          const aData = getDnD35EntityData(runningState, allyId);
          const aBudget = aData.actionBudget ?? hydrateEntityRoundActionBudget(runningState, allyId);
          if (!canMakeAttackOfOpportunity(aBudget)) continue;
          runningState = setDnD35EntityData(runningState, allyId, {
            ...aData,
            actionBudget: consumeAttackOfOpportunity(aBudget)
          });
          const allyAooRes = resolveDnD35eMeleeAttack(
            runningState,
            { type: IntentType.MeleeAttack, entityId: allyId, defenderId: reactorId },
            {
              forceSingleStrike: true,
              skipActionBudgetCheck: true,
              skipOffTurnReactions: true,
              isAttackOfOpportunity: true,
              enforceReach: true
            }
          );
          runningState = processDnD35eDamage(allyAooRes.state);
        }
      }
    }
  }

  return { state: runningState, struckByReactorIds };
}

/**
 * Executes a Full-Round **Whirlwind Attack** (`whirlwind_full_attack`), striking every
 * living hostile target within melee reach once at full base attack bonus.
 */
export function executeWhirlwindFullAttack(
  state: GameState,
  attackerId: EntityId,
  options?: {
    readonly skipActionBudgetCheck?: boolean | undefined;
    readonly skipFeatCheck?: boolean | undefined;
    readonly forcedAttackRoll?: number | undefined;
  }
): {
  readonly state: GameState;
  readonly allowed: boolean;
  readonly struckTargetIds: ReadonlyArray<EntityId>;
  readonly reason?: string | undefined;
} {
  const attackerEval = evaluateDnD35eEntityDAG(state, attackerId);
  if (
    !attackerEval ||
    (!options?.skipFeatCheck && !canExecuteWhirlwindAttack(attackerEval.ruleOverrides, attackerEval.selfTags))
  ) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'Requires Whirlwind Attack',
        logMessage: 'Whirlwind Attack requires the Whirlwind Attack feat (whirlwind_full_attack).'
      }),
      allowed: false,
      struckTargetIds: [],
      reason: 'Requires Whirlwind Attack (whirlwind_full_attack).'
    };
  }

  const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  if (!attackerPos) {
    return { state, allowed: false, struckTargetIds: [], reason: 'Missing attacker position.' };
  }

  const attackerDnd = getDnD35EntityData(state, attackerId);
  const budget = attackerDnd.actionBudget;
  if (
    options?.skipActionBudgetCheck !== true &&
    budget !== undefined &&
    (budget.standardRemaining < 1 || budget.moveRemaining < 1)
  ) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'No Full-Round Action',
        logMessage: 'Whirlwind Attack requires a Full-Round action.'
      }),
      allowed: false,
      struckTargetIds: [],
      reason: 'Requires a Full-Round action.'
    };
  }

  const reachBand = resolveActorMeleeReachBand(state, attackerId, attackerEval, { primaryStrikeOnly: true });
  const hostileCandidates: Array<{
    readonly entityId: number;
    readonly pos: { readonly x: number; readonly y: number };
  }> = [];
  for (const candId of state.entities) {
    if (candId === attackerId) continue;
    const candFighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!candFighter || candFighter.hp <= 0 || !candPos || !isHostile(state, attackerId, candId)) continue;
    hostileCandidates.push({ entityId: candId, pos: { x: candPos.x, y: candPos.y } });
  }

  const rawTargets = resolveWhirlwindTargets(
    { x: attackerPos.x, y: attackerPos.y },
    reachBand.maxReachFt,
    hostileCandidates
  );
  const targetIds = rawTargets
    .map((id) => id as EntityId)
    .filter((tid) => isTargetWithinMeleeReach(state, attackerId, tid, attackerEval).inReach);

  let runningState = state;
  if (options?.skipActionBudgetCheck !== true && budget !== undefined) {
    runningState = setDnD35EntityData(runningState, attackerId, {
      ...attackerDnd,
      actionBudget: {
        ...budget,
        standardRemaining: 0,
        moveRemaining: 0,
        movementRemainingFt: 0,
        hasActedThisRound: true
      }
    });
  }

  const struckTargetIds: EntityId[] = [];
  for (const targetId of targetIds) {
    const res = resolveDnD35eMeleeAttack(
      runningState,
      { type: IntentType.MeleeAttack, entityId: attackerId, defenderId: targetId },
      {
        forceSingleStrike: true,
        skipActionBudgetCheck: true,
        ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {})
      }
    );
    runningState = res.state;
    if (res.success) {
      struckTargetIds.push(targetId);
    }
  }

  return { state: runningState, allowed: true, struckTargetIds };
}

/**
 * Executes a free mount follow-up melee strike granted by *Trample* (`mounted_trample_overrun`)
 * when the rider's mount knocks an overrun target prone.
 */
export function resolveTrampleMountFollowupAttack(
  state: GameState,
  riderId: EntityId,
  mountId: EntityId,
  targetId: EntityId,
  targetKnockedProne: boolean,
  options?: { readonly forcedAttackRoll?: number | undefined }
): { readonly state: GameState; readonly triggered: boolean; readonly success: boolean } {
  if (!canExecuteTrampleMountFollowup(state, riderId, mountId, targetKnockedProne)) {
    return { state, triggered: false, success: false };
  }
  const atkRes = resolveDnD35eMeleeAttack(
    state,
    { type: IntentType.MeleeAttack, entityId: mountId, defenderId: targetId },
    {
      forceSingleStrike: true,
      skipActionBudgetCheck: true,
      ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {})
    }
  );
  return { state: atkRes.state, triggered: true, success: atkRes.success };
}
