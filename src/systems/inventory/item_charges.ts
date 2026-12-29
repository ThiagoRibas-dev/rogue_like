/**
 * @file Acyclic Tier 1 Console Item Charge & Depletion SPOC (`M254a`).
 * Centralizes decrementing item charges/units and handling depletion (`'destroy'` vs `'keep_at_zero'`)
 * across consumables, fuel flasks, tools, disguise kits, offerings, gifts, and wands.
 */

import { addComponent, getComponent, removeEntity } from '../../core/ecs/ecs_core.ts';
import { ComponentType, type InventoryComponent, type ItemComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';

/** Policy applied when an item's remaining charges drop to `<= 0`. */
export type ItemChargeDepletionMode = 'destroy' | 'keep_at_zero';

/** Options controlling `consumeItemChargeOrRemove`. */
export interface ConsumeItemChargeOptions {
  /** Number of charges/units to deduct (defaults to `1`). */
  readonly count?: number | undefined;
  /** Fallback charge count when `ItemComponent.charges` is omitted (e.g., `def.consumable?.charges ?? 1`). */
  readonly fallbackInitialCharges?: number | undefined;
  /** Whether reaching `<= 0` removes the item from inventory & ECS (`'destroy'`, default) or keeps it at `0` (`'keep_at_zero'`). */
  readonly onDepleted?: ItemChargeDepletionMode | undefined;
}

/** Structured result returned by `consumeItemChargeOrRemove`. */
export interface ConsumeItemChargeResult {
  readonly state: GameState;
  readonly consumed: boolean;
  readonly depleted: boolean;
  readonly remainingCharges: number;
}

function removeItemEntityFromOwner(state: GameState, ownerId: EntityId | undefined, itemEntityId: EntityId): GameState {
  let nextState = state;
  if (ownerId !== undefined) {
    const inv = getComponent(nextState, ownerId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (inv && inv.items.includes(itemEntityId)) {
      nextState = addComponent(nextState, ownerId, {
        ...inv,
        items: inv.items.filter((id) => id !== itemEntityId)
      });
    }
  }
  return removeEntity(nextState, itemEntityId);
}

/**
 * Canonical Tier 1 item charge-decrement and depletion SPOC.
 * Decrements `charges` on `itemEntityId` by `count`, removing it from `ownerId`'s inventory and ECS
 * when depleted (`onDepleted: 'destroy'`), or clamping to `0` (`onDepleted: 'keep_at_zero'`).
 *
 * @param state Current immutable GameState.
 * @param ownerId Optional owning actor EntityId whose inventory list should drop the item on destroy.
 * @param itemEntityId Target item (or scavenged organic entity when `onDepleted === 'destroy'`).
 * @param options Charge count, fallback initial charge count, and depletion policy.
 * @returns Updated GameState plus consumption/depletion metadata.
 */
export function consumeItemChargeOrRemove(
  state: GameState,
  ownerId: EntityId | undefined,
  itemEntityId: EntityId,
  options?: ConsumeItemChargeOptions
): ConsumeItemChargeResult {
  const count = Math.max(1, Math.floor(options?.count ?? 1));
  const onDepleted = options?.onDepleted ?? 'destroy';
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;

  if (!itemComp) {
    if (onDepleted === 'keep_at_zero') {
      return { state, consumed: false, depleted: false, remainingCharges: 0 };
    }
    return {
      state: removeItemEntityFromOwner(state, ownerId, itemEntityId),
      consumed: true,
      depleted: true,
      remainingCharges: 0
    };
  }

  const currentCharges = itemComp.charges ?? options?.fallbackInitialCharges ?? 1;
  const remainingCharges = Math.max(0, currentCharges - count);

  if (remainingCharges > 0) {
    const nextState = addComponent(state, itemEntityId, { ...itemComp, charges: remainingCharges });
    return { state: nextState, consumed: true, depleted: false, remainingCharges };
  }

  if (onDepleted === 'keep_at_zero') {
    const nextState = addComponent(state, itemEntityId, { ...itemComp, charges: 0 });
    return { state: nextState, consumed: true, depleted: true, remainingCharges: 0 };
  }

  return {
    state: removeItemEntityFromOwner(state, ownerId, itemEntityId),
    consumed: true,
    depleted: true,
    remainingCharges: 0
  };
}
