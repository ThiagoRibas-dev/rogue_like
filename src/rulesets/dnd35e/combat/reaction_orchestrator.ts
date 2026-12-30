/**
 * @file Tier 2 D&D 3.5e Immediate-Action Reaction Orchestrator.
 * Composes on Tier 1 `src/systems/combat/reaction_prompt.ts` to provide:
 * 1. Validate / Commit split for Swift & Immediate action budgets (Rule #22).
 * 2. Polymorphic `INCOMING_REACTION_POOL_UNITS` unifying evaluation, prompt building,
 *    and execution across `immediate_evade_teleport`, `immediate_self_status`,
 *    and `ally_attack_intercept` without duplicated `poolAction.kind` switches.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import {
  ComponentType,
  type PositionComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import {
  EngineMode,
  type EntityId,
  type GameState,
  type PendingReactionOption
} from '../../../types/game-state.types.ts';
import { buildDnD35ReactionOption } from '../types/dnd35e_reaction.types.ts';
import { resolveAttackRedirectionReaction, useImmediateAction } from '../action_economy_reactions.ts';
import { hydrateEntityRoundActionBudget, isEntityCurrentlyOnTurn } from '../cartridge/action_budget_hydration.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ActionBudget } from '../types/dnd35e.types.ts';
import type { DnD35PoolActionDescriptor } from '../types/dnd35e_system.types.ts';
import { clearPreArmedReactionPolicy } from '../../../systems/combat/reaction_prompt.ts';

/** Union of declarative pool-action kinds dispatched as incoming-attack immediate reactions. */
export type IncomingReactionPoolKind = 'immediate_evade_teleport' | 'immediate_self_status' | 'ally_attack_intercept';

/** Action-cost tier checked by `validateImmediateOrSwiftAction`. */
export type ImmediateOrSwiftCostKind = 'immediate' | 'swift' | 'free';

/** Result of a read-only immediate/swift action availability check. */
export interface ImmediateActionCheckResult {
  readonly allowed: boolean;
  readonly nextBudget?: DnD35ActionBudget | undefined;
  readonly consumedFreeCounterLatch?: boolean | undefined;
}

/** Enforcement policy for `validateImmediateOrSwiftAction`. */
export type ImmediateActionEnforceMode = 'turn_based_or_budget' | 'always' | 'turn_based_only';

/** Options controlling immediate/swift action validation. */
export interface ValidateImmediateActionOptions {
  readonly isOnTurn?: boolean | undefined;
  readonly enforceMode?: ImmediateActionEnforceMode | undefined;
  readonly isMartialCounter?: boolean | undefined;
  readonly freeCountersPerRound?: number | undefined;
}

/**
 * Validates whether `entityId` can spend an immediate, swift, or free action on clean `state`
 * without mutating `GameState` (Rule #22 Validate step).
 */
export function validateImmediateOrSwiftAction(
  state: Readonly<GameState>,
  entityId: EntityId,
  costKind: ImmediateOrSwiftCostKind,
  options?: boolean | ValidateImmediateActionOptions
): ImmediateActionCheckResult {
  if (costKind === 'free') return { allowed: true };
  const isOnTurnOverride = typeof options === 'boolean' ? options : options?.isOnTurn;
  const enforceMode: ImmediateActionEnforceMode =
    typeof options === 'object' && options?.enforceMode !== undefined ? options.enforceMode : 'turn_based_or_budget';
  const dndData = getDnD35EntityData(state, entityId);
  const freeCountersLimit =
    typeof options === 'object' && options?.freeCountersPerRound !== undefined
      ? Math.max(0, Math.floor(options.freeCountersPerRound))
      : 0;
  if (
    costKind === 'immediate' &&
    typeof options === 'object' &&
    options?.isMartialCounter === true &&
    freeCountersLimit > 0
  ) {
    const counterBudget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, entityId);
    if (counterBudget.isFlatFooted) {
      return { allowed: false };
    }
    const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    if (canUseTriggeredReactionThisRound(doctrine, DND35E_MANEUVER_KEY.FreeCounterReactionKey, freeCountersLimit)) {
      return { allowed: true, consumedFreeCounterLatch: true };
    }
  }
  if (enforceMode === 'turn_based_or_budget') {
    const isTurnBasedActive = state.engineMode === EngineMode.TurnBased || dndData.actionBudget !== undefined;
    if (!isTurnBasedActive) return { allowed: true };
  }
  const budget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, entityId);
  const isOnTurn =
    isOnTurnOverride !== undefined
      ? isOnTurnOverride
      : costKind === 'swift'
        ? true
        : isEntityCurrentlyOnTurn(state, entityId);
  const immRes = useImmediateAction(budget, isOnTurn);
  if (!immRes.allowed) {
    if (enforceMode === 'turn_based_only' && state.engineMode !== EngineMode.TurnBased) {
      return { allowed: true, nextBudget: budget };
    }
    return { allowed: false };
  }
  return { allowed: true, nextBudget: immRes.budget };
}

/**
 * Records consumption of one `free_counters_per_round` waiver on `entityId`.
 */
export function commitFreeCounterLatch(state: GameState, entityId: EntityId): GameState {
  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  return addComponent(
    state,
    entityId,
    incrementTriggeredReactionUse(doctrine, DND35E_MANEUVER_KEY.FreeCounterReactionKey)
  );
}

/**
 * Commits a previously validated `RoundActionBudget` onto `entityId` (Rule #22 Commit step).
 */
export function commitValidatedActionBudget(
  state: GameState,
  entityId: EntityId,
  nextBudget: DnD35ActionBudget | undefined
): GameState {
  if (nextBudget === undefined) return state;
  const latest = getDnD35EntityData(state, entityId);
  return setDnD35EntityData(state, entityId, {
    ...latest,
    actionBudget: nextBudget
  });
}

/** Execution hooks supplied by `immediate_reactions.ts` to keep module graph acyclic. */
export interface IncomingPoolReactionHooks {
  readonly findBestEvadeTile: (
    state: GameState,
    defenderId: EntityId,
    defenderPos: PositionComponent,
    threatPos: PositionComponent,
    maxTiles: number
  ) => { readonly x: number; readonly y: number } | undefined;
  readonly executeEvadeTeleport: (
    state: GameState,
    defenderId: EntityId,
    targetX: number,
    targetY: number,
    isOnTurn: boolean,
    options: {
      readonly poolId: string;
      readonly abilityName: string;
      readonly maxRangeTiles: number;
      readonly floatingText?: string | undefined;
      readonly actionVerb?: string | undefined;
    }
  ) => { readonly state: GameState; readonly success: boolean };
  readonly executeSelfStatus: (
    state: GameState,
    defenderId: EntityId,
    options: {
      readonly poolId: string;
      readonly abilityName: string;
      readonly statusId: string;
      readonly durationRounds: number;
      readonly cooldownStatusId?: string | undefined;
      readonly cooldownRounds?: number | undefined;
      readonly floatingText?: string | undefined;
      readonly isOnTurn: boolean;
    }
  ) => { readonly state: GameState; readonly success: boolean };
}

/** Normalized context passed to an `IncomingReactionPoolUnit` method. */
export interface IncomingPoolUnitContext {
  readonly state: GameState;
  readonly reactorId: EntityId;
  readonly attackerId: EntityId;
  readonly poolId: string;
  readonly abilityLabel: string;
  readonly isOnTurn: boolean;
  readonly poolAction: DnD35PoolActionDescriptor;
  readonly hooks: IncomingPoolReactionHooks;
  readonly protectedTargetName?: string | undefined;
}

/** Outcome returned by `IncomingReactionPoolUnit.execute`. */
export interface IncomingPoolExecuteResult {
  readonly state: GameState;
  readonly triggered: boolean;
  readonly defenderTeleportedOutOfReach: boolean;
  readonly redirectedToId?: EntityId | undefined;
  readonly incomingDamageMultiplier?: number | undefined;
}

/** Self-contained polymorphic unit for one incoming-attack immediate-reaction pool kind. */
export interface IncomingReactionPoolUnit {
  readonly kind: IncomingReactionPoolKind;
  readonly canEvaluatePrompt: (ctx: IncomingPoolUnitContext) => boolean;
  readonly buildPromptOption: (ctx: IncomingPoolUnitContext, attackerName: string) => PendingReactionOption;
  readonly execute: (ctx: IncomingPoolUnitContext) => IncomingPoolExecuteResult;
}

const NO_OP_RESULT = (state: GameState): IncomingPoolExecuteResult => ({
  state,
  triggered: false,
  defenderTeleportedOutOfReach: false
});

/** Type guard narrowing any `DnD35PoolActionDescriptor` kind to `IncomingReactionPoolKind`. */
export function isIncomingReactionPoolKind(kind: string): kind is IncomingReactionPoolKind {
  return kind === 'immediate_evade_teleport' || kind === 'immediate_self_status' || kind === 'ally_attack_intercept';
}

/** Exhaustive polymorphic registry covering all incoming-attack immediate-reaction pool kinds. */
export const INCOMING_REACTION_POOL_UNITS: Readonly<Record<IncomingReactionPoolKind, IncomingReactionPoolUnit>> = {
  immediate_evade_teleport: {
    kind: 'immediate_evade_teleport',
    canEvaluatePrompt: (ctx) => {
      if (ctx.poolAction.kind !== 'immediate_evade_teleport') return false;
      const defPos = getComponent(ctx.state, ctx.reactorId, ComponentType.Position) as PositionComponent | undefined;
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      return Boolean(
        defPos &&
        atkPos &&
        ctx.hooks.findBestEvadeTile(ctx.state, ctx.reactorId, defPos, atkPos, ctx.poolAction.maxRangeTiles)
      );
    },
    buildPromptOption: (ctx, attackerName) =>
      buildDnD35ReactionOption(
        {
          optionId: `pool:${ctx.reactorId}:${ctx.poolId}`,
          reactionKey: ctx.poolId,
          label: `Use ${ctx.abilityLabel}`,
          detail: `Immediate Action — Teleport away from ${attackerName}`,
          actionCost: 'immediate',
          reactorId: ctx.reactorId
        },
        {
          kind: 'pool_ability',
          poolId: ctx.poolId
        }
      ),
    execute: (ctx) => {
      if (ctx.poolAction.kind !== 'immediate_evade_teleport') return NO_OP_RESULT(ctx.state);
      const defPos = getComponent(ctx.state, ctx.reactorId, ComponentType.Position) as PositionComponent | undefined;
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      const evadeTile =
        defPos && atkPos
          ? ctx.hooks.findBestEvadeTile(ctx.state, ctx.reactorId, defPos, atkPos, ctx.poolAction.maxRangeTiles)
          : undefined;
      if (!evadeTile || !defPos) return NO_OP_RESULT(ctx.state);
      const res = ctx.hooks.executeEvadeTeleport(ctx.state, ctx.reactorId, evadeTile.x, evadeTile.y, ctx.isOnTurn, {
        poolId: ctx.poolId,
        abilityName: ctx.abilityLabel,
        maxRangeTiles: ctx.poolAction.maxRangeTiles,
        floatingText: ctx.poolAction.floatingText,
        actionVerb: ctx.poolAction.actionVerb
      });
      if (!res.success) return NO_OP_RESULT(res.state);
      const clearedState = clearPreArmedReactionPolicy(res.state, ctx.reactorId, ctx.poolId);
      const reachRes = isTargetWithinMeleeReach(clearedState, ctx.attackerId, ctx.reactorId, undefined, {
        targetPosOverride: { x: evadeTile.x, y: evadeTile.y, z: defPos.z ?? 0 }
      });
      return {
        state: clearedState,
        triggered: true,
        defenderTeleportedOutOfReach: !reachRes.inReach
      };
    }
  },

  immediate_self_status: {
    kind: 'immediate_self_status',
    canEvaluatePrompt: (ctx) => ctx.poolAction.kind === 'immediate_self_status',
    buildPromptOption: (ctx, attackerName) =>
      buildDnD35ReactionOption(
        {
          optionId: `pool:${ctx.reactorId}:${ctx.poolId}`,
          reactionKey: ctx.poolId,
          label: `Use ${ctx.abilityLabel}`,
          detail: `Immediate Action — Activate ${ctx.abilityLabel} before ${attackerName}'s strike`,
          actionCost: 'immediate',
          reactorId: ctx.reactorId
        },
        {
          kind: 'pool_ability',
          poolId: ctx.poolId
        }
      ),
    execute: (ctx) => {
      if (ctx.poolAction.kind !== 'immediate_self_status') return NO_OP_RESULT(ctx.state);
      const res = ctx.hooks.executeSelfStatus(ctx.state, ctx.reactorId, {
        poolId: ctx.poolId,
        abilityName: ctx.abilityLabel,
        statusId: ctx.poolAction.statusId,
        durationRounds: ctx.poolAction.durationRounds,
        cooldownStatusId: ctx.poolAction.cooldownStatusId,
        cooldownRounds: ctx.poolAction.cooldownRounds,
        floatingText: ctx.poolAction.floatingText,
        isOnTurn: ctx.isOnTurn
      });
      return {
        state: res.success ? clearPreArmedReactionPolicy(res.state, ctx.reactorId, ctx.poolId) : res.state,
        triggered: res.success,
        defenderTeleportedOutOfReach: false
      };
    }
  },

  ally_attack_intercept: {
    kind: 'ally_attack_intercept',
    canEvaluatePrompt: (ctx) => ctx.poolAction.kind === 'ally_attack_intercept',
    buildPromptOption: (ctx, attackerName) => {
      const mult = ctx.poolAction.kind === 'ally_attack_intercept' ? ctx.poolAction.incomingDamageMultiplier : 1;
      const allyName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Ally');
      return buildDnD35ReactionOption(
        {
          optionId: `pool:${ctx.reactorId}:${ctx.poolId}`,
          reactionKey: ctx.poolId,
          label: `Use ${ctx.abilityLabel}`,
          detail: `Immediate Action — Redirect ${attackerName}'s attack onto ${allyName} (${mult}× dmg)`,
          actionCost: 'immediate',
          reactorId: ctx.reactorId
        },
        {
          kind: 'pool_ability',
          poolId: ctx.poolId
        }
      );
    },
    execute: (ctx) => {
      if (ctx.poolAction.kind !== 'ally_attack_intercept') return NO_OP_RESULT(ctx.state);
      const dndData = getDnD35EntityData(ctx.state, ctx.reactorId);
      const activeBudget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(ctx.state, ctx.reactorId);
      const redirectRes = resolveAttackRedirectionReaction({
        defenderBudget: activeBudget,
        consumeKind: 'immediate',
        isOnTurn: ctx.isOnTurn,
        incomingAttackTotal: 0,
        candidateTargets: [{ entityId: ctx.reactorId, ac: 0, isAdjacentAndInReach: true }]
      });
      if (!redirectRes.redirected) return NO_OP_RESULT(ctx.state);
      const spend = consumeResourcePool(ctx.state, ctx.reactorId, ctx.poolId, 1);
      if (!spend.allowed) return NO_OP_RESULT(ctx.state);
      let nextState = commitValidatedActionBudget(spend.state, ctx.reactorId, redirectRes.updatedDefenderBudget);
      nextState = clearPreArmedReactionPolicy(nextState, ctx.reactorId, ctx.poolId);
      nextState = addFloatingText(nextState, ctx.reactorId, 'INTERCEPT!', '#fbbf24');
      const allyName = resolveEntityDisplayName(nextState, ctx.reactorId, 'Ally');
      const interceptMsg =
        ctx.protectedTargetName !== undefined
          ? `[Immediate Action] ${allyName} triggers ${ctx.abilityLabel}, intercepting the attack meant for ${ctx.protectedTargetName} (${ctx.poolAction.incomingDamageMultiplier}× damage)!`
          : `[Immediate Action] ${allyName} intercepts the attack with ${ctx.abilityLabel} (${ctx.poolAction.incomingDamageMultiplier}× damage)!`;
      nextState = addMessage(nextState, interceptMsg, MessageLogCategory.System);
      return {
        state: nextState,
        triggered: true,
        defenderTeleportedOutOfReach: false,
        redirectedToId: ctx.reactorId,
        incomingDamageMultiplier: ctx.poolAction.incomingDamageMultiplier
      };
    }
  }
};
