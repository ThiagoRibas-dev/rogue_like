/**
 * @file Inverted `IntentType.UseAbility` handler contract (`DnD35eUseAbilityHandler`).
 * Every Cartridge ability family registers one handler owning `parse`, `resolveCostAndPreflight`,
 * `execute`, and optional targeting-mode verbs, eliminating duplicate `if/else` chains across
 * `dnd35e_turn_budget.ts` and `dnd35e_ruleset.ts`.
 */

import type { EntityId, GameState, TargetingContext } from '../../../types/game-state.types.ts';
import type { consumeActionCostFromBudget } from '../action_economy.ts';

/** Canonical D&D 3.5e action cost union accepted by `consumeActionCostFromBudget`. */
export type DnD35UseAbilityActionCost = Parameters<typeof consumeActionCostFromBudget>[1];

/** Coordinated affordability & budget-consumption plan returned by a handler. */
export interface DnD35eUseAbilityPreflightResult {
  readonly allowed: boolean;
  readonly actionCost: DnD35UseAbilityActionCost;
  readonly headText?: string | undefined;
  readonly reason?: string | undefined;
  /**
   * True when `execute()` or `executeTargeted()` consumes `actionBudget` internally
   * (or when the action intentionally consumes zero round budget on direct execution),
   * preventing `resolveDnD35eActionEnergyCost` from double-charging.
   */
  readonly selfManagedBudget?: boolean | undefined;
}

/** Single-point handler definition for one `IntentType.UseAbility` family. */
export interface DnD35eUseAbilityHandler<TParsed = unknown> {
  readonly id: string;
  readonly parse: (effectId: string) => TParsed | undefined;
  readonly targetingVerbs?: ReadonlyArray<string> | undefined;
  readonly resolveCostAndPreflight: (
    state: Readonly<GameState>,
    actorId: EntityId,
    parsed: TParsed
  ) => DnD35eUseAbilityPreflightResult;
  readonly execute: (
    state: GameState,
    actorId: EntityId,
    parsed: TParsed
  ) => { readonly state: GameState; readonly success: boolean };
  readonly resolveTargetedActionCost?: (
    state: Readonly<GameState>,
    actorId: EntityId,
    context: TargetingContext
  ) => {
    readonly allowed: boolean;
    readonly actionCost: DnD35UseAbilityActionCost;
    readonly headText?: string;
    readonly reason?: string;
  };
  readonly executeTargeted?: (
    state: GameState,
    actorId: EntityId,
    targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
    context: TargetingContext
  ) => { readonly state: GameState; readonly success: boolean };
}
