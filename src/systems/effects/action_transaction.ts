/**
 * @file Acyclic Tier 1 Console structural Rule #22 transaction helper (`Validate → Execute → Commit`).
 * Guarantees `commit` is never invoked when read-only `validate` fails or fallible `execute` returns `success: false`,
 * preserving exact blocked-action feedback and log diagnostics emitted by the failing step.
 */

import type { GameState } from '../../types/game-state.types.ts';

/** Result returned by a read-only `validate` phase. */
export type ActionValidationResult<TPlan> =
  { readonly ok: true; readonly plan: TPlan } | { readonly ok: false; readonly state: GameState };

/** Minimum outcome shape required from a fallible `execute` phase. */
export interface ValidatedActionOutcome {
  readonly state: GameState;
  readonly success: boolean;
}

/** Three-phase Rule #22 action specification. */
export interface ValidatedActionSpec<TPlan, TExec extends ValidatedActionOutcome> {
  readonly state: GameState;
  /** Phase 1 (read-only preconditions against clean state). */
  readonly validate: (state: GameState) => ActionValidationResult<TPlan>;
  /** Phase 2 (fallible execution against clean state; returning `success: false` aborts commit verbatim). */
  readonly execute: (cleanState: GameState, plan: TPlan) => TExec;
  /** Phase 3 (resource/cooldown/action-budget commit invoked strictly after `execute` succeeds). */
  readonly commit: (executedState: GameState, plan: TPlan, execResult: TExec) => GameState;
}

/**
 * Runs a fallible action through strict **Validate → Execute → Commit** ordering.
 *
 * @param spec Action specification containing `state`, `validate`, `execute`, and `commit`.
 * @returns The failure result from `validate`/`execute` unchanged, or the committed `execute` result on success.
 */
export function runValidatedAction<TPlan, TExec extends ValidatedActionOutcome>(
  spec: ValidatedActionSpec<TPlan, TExec>
): TExec | { readonly state: GameState; readonly success: false } {
  const validation = spec.validate(spec.state);
  if (!validation.ok) {
    return { state: validation.state, success: false };
  }
  const execResult = spec.execute(spec.state, validation.plan);
  if (!execResult.success) {
    return execResult;
  }
  return {
    ...execResult,
    state: spec.commit(execResult.state, validation.plan, execResult)
  };
}
