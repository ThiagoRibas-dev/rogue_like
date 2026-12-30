import { type GameState, type EntityId } from './game-state.types.ts';
import { type Intent } from './intents/intent.union.ts';

/** Result returned by a stateful `AIBehaviorFn` execution. */
export interface AIBehaviorResult {
  readonly intent: Intent | null;
  readonly state: GameState;
}

/**
 * A function that encapsulates a single AI behavior (stateful, returning `{ intent, state }`).
 * @param state The current GameState.
 * @param entityId The EntityId taking its turn.
 * @param params Behavior-specific configuration (e.g. { threshold: 0.3 }).
 * @returns An `{ intent, state }` pair.
 */
export type AIBehaviorFn = (
  state: GameState,
  entityId: EntityId,
  params: Readonly<Record<string, unknown>>
) => AIBehaviorResult;

/**
 * Pure read-only AI behavior function returning `Intent | null` without mutating `GameState`.
 * Adaptable into `AIBehaviorFn` via `asStatefulAIBehavior`.
 */
export type StatelessAIBehaviorFn = (
  state: GameState,
  entityId: EntityId,
  params: Readonly<Record<string, unknown>>
) => Intent | null;

/**
 * Wraps a stateless read-only `StatelessAIBehaviorFn` into a stateful `AIBehaviorFn` for `BEHAVIOR_REGISTRY`.
 *
 * @param fn Stateless behavior function.
 * @returns Stateful `AIBehaviorFn` preserving `state`.
 */
export function asStatefulAIBehavior(fn: StatelessAIBehaviorFn): AIBehaviorFn {
  return (state, entityId, params) => ({ intent: fn(state, entityId, params), state });
}
