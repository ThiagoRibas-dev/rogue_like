import { AUTOPAUSE_REASON_LABELS } from '../../constants/autopause.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type ImmediateReactionPolicy,
  type ImmediateReactionTrigger,
  type TacticalDoctrineComponent
} from '../../types/components.types.ts';
import type {
  EntityId,
  GameState,
  PendingReactionDeferredContext,
  PendingReactionOption
} from '../../types/game-state.types.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';

/** Parameters for raising a ruleset-agnostic tactical reaction prompt and RTwP auto-pause. */
export interface RaisePendingReactionPromptParams {
  readonly reactorId: EntityId;
  readonly trigger: ImmediateReactionTrigger;
  readonly title: string;
  readonly summary: string;
  readonly options: ReadonlyArray<PendingReactionOption>;
  readonly deferredContext: PendingReactionDeferredContext;
  readonly logDetail?: string | undefined;
}

/**
 * Returns `true` if `actorId` is the player entity or a player-controlled companion.
 *
 * @param state Current read-only GameState.
 * @param actorId Candidate reactor entity ID.
 */
export function isPlayerOrCompanionReactor(state: Readonly<GameState>, actorId: EntityId): boolean {
  if (isPlayerEntity(state, actorId)) return true;
  const ctrl = getComponent(state, actorId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  return ctrl !== undefined && isPlayerEntity(state, ctrl.controllerEntityId);
}

/**
 * Resolves an actor's configured doctrine policy entry for `policyKey` and determines whether
 * the policy allows execution under its current mode (`auto_trigger`, `auto_pause_prompt`, or `pre_arm_next_roll`).
 *
 * @param policy Optional policy entry from `TacticalDoctrineComponent.reactionPolicies`.
 * @param defaultMode Fallback mode when `policy.mode` is omitted.
 */
export function resolveReactionPolicyMode(
  policy: ImmediateReactionPolicy | undefined,
  defaultMode: NonNullable<ImmediateReactionPolicy['mode']> = 'auto_trigger'
): {
  readonly eligible: boolean;
  readonly mode: NonNullable<ImmediateReactionPolicy['mode']>;
} {
  if (policy && !policy.enabled) {
    return { eligible: false, mode: policy.mode ?? defaultMode };
  }
  const mode = policy?.mode ?? defaultMode;
  if (mode === 'pre_arm_next_roll' && policy?.preArmed !== true) {
    return { eligible: false, mode };
  }
  return { eligible: true, mode };
}

/**
 * Clears the one-shot `preArmed` flag on a `pre_arm_next_roll` reaction policy after consumption.
 *
 * @param state Current GameState.
 * @param actorId Entity whose doctrine policy should be updated.
 * @param policyKey Key inside `TacticalDoctrineComponent.reactionPolicies`.
 */
export function clearPreArmedReactionPolicy(state: GameState, actorId: EntityId, policyKey: string): GameState {
  const doc = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  const existing = doc?.reactionPolicies?.[policyKey];
  if (!doc || !existing || existing.mode !== 'pre_arm_next_roll') return state;
  return addComponent(state, actorId, {
    ...doc,
    reactionPolicies: {
      ...doc.reactionPolicies,
      [policyKey]: { ...existing, preArmed: false }
    }
  });
}

/**
 * Emits a `PendingReactionPrompt` onto `GameState`, pauses RTwP with `reaction_opportunity`,
 * and appends the standardized auto-pause combat log entry.
 *
 * @param state Current GameState.
 * @param params Prompt metadata, selectable options, and deferred continuation context.
 */
export function raisePendingReactionPrompt(state: GameState, params: RaisePendingReactionPromptParams): GameState {
  const logBody = params.logDetail ?? params.summary;
  return addMessage(
    {
      ...state,
      rtwpState: { ...state.rtwpState, paused: true },
      pendingReactionPrompt: {
        promptId: `react_${state.globalTurn}_${state.messages.length}`,
        reactorId: params.reactorId,
        trigger: params.trigger,
        title: params.title,
        summary: params.summary,
        options: params.options,
        deferredContext: params.deferredContext
      }
    },
    `[Auto-Pause] ${AUTOPAUSE_REASON_LABELS.reaction_opportunity}: ${logBody}`,
    MessageLogCategory.System
  );
}
