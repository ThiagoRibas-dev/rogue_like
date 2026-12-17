import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type InteractionChain,
  type PropertyOverlayComponent,
  type StructuralComponent
} from '../../../types/components.types.ts';
import { EngineMode, type GameState } from '../../../types/game-state.types.ts';
import type { MeleeAttackIntent } from '../../../types/intents/combat.intents.ts';
import { consumeStandardActionFromBudget } from '../action_economy.ts';
import { executeCombatStrikeExchange, type StrikeManeuverOverlay } from '../combat/combat_exchange_pipeline.ts';
import { evaluateOffTurnImmediateReactions } from '../combat/immediate_reactions.ts';
import { isRiderInFullMountCover } from '../ride_mount_resolver.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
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
    readonly interaction?: InteractionChain | undefined;
    readonly skipActionBudgetCheck?: boolean | undefined;
    readonly forceSingleStrike?: boolean | undefined;
    readonly strikeOverlay?: StrikeManeuverOverlay | undefined;
    readonly allowStructuralTarget?: boolean | undefined;
    readonly forcedAttackRoll?: number | undefined;
    readonly enforceReach?: boolean | undefined;
    readonly skipOffTurnReactions?: boolean | undefined;
  }
): { state: GameState; success: boolean } {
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

  if (options?.enforceReach === true) {
    const reachCheck = isTargetWithinMeleeReach(state, attackerId, defenderId);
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

  const preAttackerEval = evaluateDnD35eEntityDAG(state, attackerId);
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
      ? { state, triggered: false, defenderTeleportedOutOfReach: false, promptedForReaction: false }
      : evaluateOffTurnImmediateReactions(state, 'before_melee_attack', attackerId, defenderId, {
          ...(options?.isChargeAttack !== undefined ? { isChargeAttack: options.isChargeAttack } : {}),
          ...(options?.skipActionBudgetCheck !== undefined
            ? { skipActionBudgetCheck: options.skipActionBudgetCheck }
            : {}),
          interaction: actionInteraction
        });
  let activeState = reactionRes.state;
  if (reactionRes.promptedForReaction) {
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

  const prep = prepareMeleeAttackCombatantsAndBudget({
    activeState,
    attackerId,
    defenderId,
    isChargeAttack: options?.isChargeAttack,
    forceSingleStrike: options?.forceSingleStrike,
    skipActionBudgetCheck: options?.skipActionBudgetCheck
  });
  if (!prep.ok) {
    return { state: prep.state, success: false };
  }

  let runningState = prep.runningState;
  let anyStrikeAttempted = false;
  let defenderHpRemaining = targetFighter.hp;
  let cleavesUsedThisTurn = 0;

  for (let sIdx = 0; sIdx < prep.strikes.length; sIdx++) {
    const strike = prep.strikes[sIdx]!;
    if (options?.enforceReach === true || prep.isFullAttack) {
      const strikeReachCheck = isTargetWithinMeleeReach(runningState, attackerId, defenderId, prep.attackerEval, {
        strikeReachFtOverride: strike.reachFt,
        strikesAdjacentOverride: strike.strikesAdjacent
      });
      if (!strikeReachCheck.inReach) {
        continue;
      }
    }
    anyStrikeAttempted = true;

    const exchangeRes = executeCombatStrikeExchange({
      state: runningState,
      attackerId,
      defenderId,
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
      ...(options?.strikeOverlay !== undefined ? { strikeOverlay: options.strikeOverlay } : {})
    });

    runningState = exchangeRes.state;
    defenderHpRemaining = exchangeRes.defenderHpRemaining;
    cleavesUsedThisTurn = exchangeRes.cleavesUsedThisTurn;

    if (defenderHpRemaining <= 0) {
      break;
    }
  }

  if (anyStrikeAttempted && prep.attackerData.ephemeralWeapon) {
    const postData = getDnD35EntityData(runningState, attackerId);
    if (postData.ephemeralWeapon) {
      const { ephemeralWeapon: _expired, ...cleanedData } = postData;
      runningState = setDnD35EntityData(runningState, attackerId, cleanedData);
    }
  }

  return {
    state: runningState,
    success: anyStrikeAttempted
  };
}
