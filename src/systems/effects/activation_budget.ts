/**
 * @file Canonical Calendar-Driven Activation Use-Budget SPOC (`M219`).
 * Tracks remaining per-period uses (`'turn' | 'day' | 'week' | 'custom_turns'`) on item instances
 * and actor ability ledgers, rolling them over deterministically when the world clock period advances.
 */

import { WEEKDAY_ORDER } from '../../constants/schedule.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import type { ActivationBudgetDefinition } from '../../types/campaign/item.ts';
import {
  ComponentType,
  type ActivationBudgetState,
  type ActorComponent,
  type ItemComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { readWorldClock } from '../world_clock.system.ts';

/** Result returned when checking/consuming an item or ability activation budget. */
export interface ConsumeActivationBudgetResult {
  readonly allowed: boolean;
  readonly state: GameState;
  readonly remainingAfter: number;
  readonly reason?: string | undefined;
}

function formatBudgetPeriodLabel(period: ActivationBudgetDefinition['period'], customPeriodTurns?: number): string {
  switch (period) {
    case 'turn':
      return 'turn';
    case 'day':
      return 'day';
    case 'week':
      return 'week';
    case 'custom_turns':
      return `${Math.max(1, customPeriodTurns ?? 1)}-turn interval`;
  }
}

/**
 * Computes the deterministic monotonic period window index for an `ActivationBudgetDefinition`
 * from `state.globalTurn` and the active campaign diurnal clock (`readWorldClock`).
 */
export function computeActivationBudgetWindowIndex(
  state: Readonly<GameState>,
  period: ActivationBudgetDefinition['period'],
  customPeriodTurns?: number
): number {
  const turn = Math.max(0, Math.floor(state.globalTurn ?? 0));
  switch (period) {
    case 'turn':
      return turn;
    case 'day':
      return readWorldClock(state as GameState).day - 1;
    case 'week': {
      const daysPerWeek = Math.max(1, WEEKDAY_ORDER.length);
      return Math.floor((readWorldClock(state as GameState).day - 1) / daysPerWeek);
    }
    case 'custom_turns': {
      const span = Math.max(1, Math.floor(customPeriodTurns ?? 1));
      return Math.floor(turn / span);
    }
  }
}

/**
 * Returns an up-to-date `ActivationBudgetState`, refreshing `usesRemaining` back to `def.maxUses`
 * if no budget state existed yet, the definition changed, or the period window rolled over.
 */
export function refreshActivationBudgetState(
  state: Readonly<GameState>,
  existing: ActivationBudgetState | undefined,
  def: ActivationBudgetDefinition
): ActivationBudgetState {
  const currentWindow = computeActivationBudgetWindowIndex(state, def.period, def.customPeriodTurns);
  if (
    existing !== undefined &&
    existing.period === def.period &&
    existing.maxUses === def.maxUses &&
    currentWindow <= existing.periodWindowIndex
  ) {
    return existing;
  }

  return {
    usesRemaining: def.maxUses,
    maxUses: def.maxUses,
    period: def.period,
    periodWindowIndex: currentWindow,
    lastResetTurn: Math.max(0, Math.floor(state.globalTurn ?? 0))
  };
}

/** Pure read-only validation result for an item or ability activation budget (Rule #22). */
export interface ActivationBudgetValidationResult {
  readonly allowed: boolean;
  readonly refreshedBudget?: ActivationBudgetState | undefined;
  readonly remainingIfCommitted: number;
  readonly reason?: string | undefined;
}

/**
 * Pure read-only Rule #22 precondition check for an item's calendar activation budget.
 * Performs zero state mutation.
 */
export function validateItemActivationBudget(
  state: Readonly<GameState>,
  itemEntityId: EntityId,
  def: ActivationBudgetDefinition
): ActivationBudgetValidationResult {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return { allowed: false, remainingIfCommitted: 0, reason: 'Item not found.' };
  }

  const refreshed = refreshActivationBudgetState(state, itemComp.activationBudget, def);
  if (refreshed.usesRemaining <= 0) {
    const periodLabel = formatBudgetPeriodLabel(def.period, def.customPeriodTurns);
    return {
      allowed: false,
      refreshedBudget: refreshed,
      remainingIfCommitted: 0,
      reason: `Activation budget exhausted (${def.maxUses}/${periodLabel}).`
    };
  }

  return {
    allowed: true,
    refreshedBudget: refreshed,
    remainingIfCommitted: refreshed.usesRemaining - 1
  };
}

/**
 * Rule #22 commit step decrementing 1 activation charge from an item's `ActivationBudgetState`
 * after fallible execution has succeeded.
 */
export function commitItemActivationBudget(
  state: GameState,
  itemEntityId: EntityId,
  def: ActivationBudgetDefinition
): ConsumeActivationBudgetResult {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return { allowed: false, state, remainingAfter: 0, reason: 'Item not found.' };
  }

  const check = validateItemActivationBudget(state, itemEntityId, def);
  const refreshed = check.refreshedBudget;
  if (!check.allowed || !refreshed) {
    const syncedState =
      refreshed !== undefined && refreshed !== itemComp.activationBudget
        ? addComponent(state, itemEntityId, { ...itemComp, activationBudget: refreshed })
        : state;
    return {
      allowed: false,
      state: syncedState,
      remainingAfter: 0,
      ...(check.reason !== undefined ? { reason: check.reason } : {})
    };
  }

  const updatedBudget: ActivationBudgetState = {
    ...refreshed,
    usesRemaining: refreshed.usesRemaining - 1
  };
  const nextState = addComponent(state, itemEntityId, {
    ...itemComp,
    activationBudget: updatedBudget
  });
  return {
    allowed: true,
    state: nextState,
    remainingAfter: updatedBudget.usesRemaining
  };
}

/**
 * Pure read-only Rule #22 precondition check for an actor's per-ability calendar activation budget.
 * Performs zero state mutation.
 */
export function validateActorAbilityActivationBudget(
  state: Readonly<GameState>,
  actorId: EntityId,
  budgetKey: string,
  def: ActivationBudgetDefinition
): ActivationBudgetValidationResult {
  const actorComp = getComponent(state, actorId, ComponentType.Actor) as ActorComponent | undefined;
  if (!actorComp) {
    return { allowed: false, remainingIfCommitted: 0, reason: 'Actor lacks activation capability.' };
  }

  const resolvedKey = def.budgetId ?? budgetKey;
  const existingMap = actorComp.abilityActivationBudgets ?? {};
  const refreshed = refreshActivationBudgetState(state, existingMap[resolvedKey], def);
  if (refreshed.usesRemaining <= 0) {
    const periodLabel = formatBudgetPeriodLabel(def.period, def.customPeriodTurns);
    return {
      allowed: false,
      refreshedBudget: refreshed,
      remainingIfCommitted: 0,
      reason: `Ability activation budget exhausted (${def.maxUses}/${periodLabel}).`
    };
  }

  return {
    allowed: true,
    refreshedBudget: refreshed,
    remainingIfCommitted: refreshed.usesRemaining - 1
  };
}

/**
 * Rule #22 commit step decrementing 1 activation charge from an actor's per-ability
 * `ActorComponent.abilityActivationBudgets` ledger after fallible execution has succeeded.
 */
export function commitActorAbilityActivationBudget(
  state: GameState,
  actorId: EntityId,
  budgetKey: string,
  def: ActivationBudgetDefinition
): ConsumeActivationBudgetResult {
  const actorComp = getComponent(state, actorId, ComponentType.Actor) as ActorComponent | undefined;
  if (!actorComp) {
    return { allowed: false, state, remainingAfter: 0, reason: 'Actor lacks activation capability.' };
  }

  const resolvedKey = def.budgetId ?? budgetKey;
  const existingMap = actorComp.abilityActivationBudgets ?? {};
  const check = validateActorAbilityActivationBudget(state, actorId, resolvedKey, def);
  const refreshed = check.refreshedBudget;
  if (!check.allowed || !refreshed) {
    const syncedState =
      refreshed !== undefined && refreshed !== existingMap[resolvedKey]
        ? addComponent(state, actorId, {
            ...actorComp,
            abilityActivationBudgets: {
              ...existingMap,
              [resolvedKey]: refreshed
            }
          })
        : state;
    return {
      allowed: false,
      state: syncedState,
      remainingAfter: 0,
      ...(check.reason !== undefined ? { reason: check.reason } : {})
    };
  }

  const updatedBudget: ActivationBudgetState = {
    ...refreshed,
    usesRemaining: refreshed.usesRemaining - 1
  };
  const nextState = addComponent(state, actorId, {
    ...actorComp,
    abilityActivationBudgets: {
      ...existingMap,
      [resolvedKey]: updatedBudget
    }
  });
  return {
    allowed: true,
    state: nextState,
    remainingAfter: updatedBudget.usesRemaining
  };
}
