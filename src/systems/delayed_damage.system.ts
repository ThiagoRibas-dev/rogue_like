/**
 * @file Universal Tier 1 Console Delayed Damage Buffer System (`DelayedDamageBufferComponent`).
 * Absorbs incoming HP damage into a capacity-bounded buffer, supports toggleable healing split
 * (`hp_first` vs `buffer_first`), and drains buffered damage at the end of the actor's next turn.
 */

import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type DelayedDamageBufferComponent,
  type DelayedDamageHealPriority,
  type FighterComponent,
  type InteractionChain
} from '../types/components.types.ts';
import { GameEventType, type EntityHealedEvent } from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { createInteractionChain } from './interaction_provenance.system.ts';

/**
 * Absorbs up to available buffer capacity from `rawHpDamage` into `entityId`'s `DelayedDamageBufferComponent`.
 * Damage received during the actor's own turn (`isActorsOwnTurn === true`) enters `deferredNextTurnAmount`
 * so it drains at the end of the actor's *next* turn rather than immediately at the end of the current turn.
 *
 * @param state Current `GameState`.
 * @param entityId Damaged actor `EntityId`.
 * @param rawHpDamage Positive mitigated HP damage about to be applied.
 * @returns Updated state, amount absorbed into buffer, and unabsorbed overflow damage hitting HP immediately.
 */
export function absorbDamageIntoDelayedBuffer(
  state: GameState,
  entityId: EntityId,
  rawHpDamage: number
): { readonly state: GameState; readonly absorbed: number; readonly overflowDamage: number } {
  if (rawHpDamage <= 0) {
    return { state, absorbed: 0, overflowDamage: 0 };
  }
  const buf = getComponent(state, entityId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  if (!buf || buf.maxCapacity <= 0) {
    return { state, absorbed: 0, overflowDamage: rawHpDamage };
  }

  const availableSpace = Math.max(0, buf.maxCapacity - buf.bufferedAmount);
  const absorbed = Math.min(rawHpDamage, availableSpace);
  const overflowDamage = rawHpDamage - absorbed;
  if (absorbed <= 0) {
    return { state, absorbed: 0, overflowDamage: rawHpDamage };
  }

  const nextPending = buf.isActorsOwnTurn ? buf.pendingDrainAmount : buf.pendingDrainAmount + absorbed;
  const nextDeferred = buf.isActorsOwnTurn ? buf.deferredNextTurnAmount + absorbed : buf.deferredNextTurnAmount;
  const updated: DelayedDamageBufferComponent = {
    ...buf,
    pendingDrainAmount: nextPending,
    deferredNextTurnAmount: nextDeferred,
    bufferedAmount: nextPending + nextDeferred
  };
  return {
    state: addComponent(state, entityId, updated),
    absorbed,
    overflowDamage
  };
}

/**
 * Applies `healAmount` to `entityId`, splitting healing between `FighterComponent.hp` and
 * `DelayedDamageBufferComponent` according to `priority` (`'hp_first'` or `'buffer_first'`),
 * automatically overflowing unused healing to the secondary target, and returning causal
 * `InteractionChain` provenance when healing was applied.
 *
 * @param state Current `GameState`.
 * @param entityId Healed actor `EntityId`.
 * @param healAmount Positive healing amount.
 * @param maxHp Effective maximum HP of the actor.
 * @param priority `'hp_first'` (heal HP then reduce buffer) or `'buffer_first'` (reduce buffer then heal HP).
 * @param sourceEntityId Optional healing originator EntityId for provenance.
 * @returns Updated `GameState`, `hpRestored`, `bufferReduced`, and `interaction` provenance.
 */
export function applyHealingWithDelayedBuffer(
  state: GameState,
  entityId: EntityId,
  healAmount: number,
  maxHp: number,
  priority?: DelayedDamageHealPriority,
  sourceEntityId?: EntityId
): {
  readonly state: GameState;
  readonly hpRestored: number;
  readonly bufferReduced: number;
  readonly interaction?: InteractionChain | undefined;
} {
  if (healAmount <= 0) {
    return { state, hpRestored: 0, bufferReduced: 0 };
  }
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) {
    return { state, hpRestored: 0, bufferReduced: 0 };
  }

  const effectiveMaxHp = Math.max(fighter.maxHp, maxHp);
  const buf = getComponent(state, entityId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  const effectivePriority: DelayedDamageHealPriority = priority ?? buf?.healPriority ?? 'hp_first';
  const bufferedTotal = buf?.bufferedAmount ?? 0;

  let remaining = healAmount;
  let hpRestored = 0;
  let bufferReduced = 0;

  const healHpNow = (): void => {
    const missingHp = Math.max(0, effectiveMaxHp - fighter.hp);
    const delta = Math.min(missingHp, remaining);
    hpRestored = delta;
    remaining -= delta;
  };

  const reduceBufferNow = (): void => {
    if (!buf || bufferedTotal <= 0) return;
    const delta = Math.min(bufferedTotal, remaining);
    bufferReduced = delta;
    remaining -= delta;
  };

  if (effectivePriority === 'buffer_first') {
    reduceBufferNow();
    healHpNow();
  } else {
    healHpNow();
    reduceBufferNow();
  }

  let nextState = state;
  if (hpRestored > 0) {
    const nextHp = fighter.hp + hpRestored;
    const recoveredFromDowned = nextHp > 0 && (fighter.vitalityState === 'dying' || fighter.vitalityState === 'stable');
    nextState = addComponent(nextState, entityId, {
      ...fighter,
      hp: nextHp,
      ...(recoveredFromDowned ? { vitalityState: 'alive' as const } : {})
    });
  }
  if (bufferReduced > 0 && buf) {
    const reduceFromPending = Math.min(buf.pendingDrainAmount, bufferReduced);
    const leftAfterPending = bufferReduced - reduceFromPending;
    const reduceFromDeferred = Math.min(buf.deferredNextTurnAmount, leftAfterPending);
    const nextPending = buf.pendingDrainAmount - reduceFromPending;
    const nextDeferred = buf.deferredNextTurnAmount - reduceFromDeferred;
    nextState = addComponent(nextState, entityId, {
      ...buf,
      pendingDrainAmount: nextPending,
      deferredNextTurnAmount: nextDeferred,
      bufferedAmount: nextPending + nextDeferred
    });
  }

  const interaction =
    hpRestored > 0 || bufferReduced > 0
      ? createInteractionChain(sourceEntityId ?? entityId, [
          {
            kind: 'effect',
            effectId: 'delayed_damage_buffer_heal',
            effectKind: 'status'
          }
        ])
      : undefined;

  if (hpRestored > 0) {
    const healedEvent: EntityHealedEvent = {
      type: GameEventType.EntityHealed,
      entityId,
      amount: hpRestored,
      ...(interaction !== undefined ? { interaction } : {})
    };
    nextState = {
      ...nextState,
      events: [...nextState.events, healedEvent]
    };
  }

  return {
    state: nextState,
    hpRestored,
    bufferReduced,
    ...(interaction !== undefined ? { interaction } : {})
  };
}

/**
 * Marks the start of `entityId`'s turn on its `DelayedDamageBufferComponent` so any damage received
 * during its own turn defers until the end of its next turn.
 *
 * @param state Current `GameState`.
 * @param entityId Actor starting its turn.
 * @returns Updated `GameState`.
 */
export function markDelayedBufferTurnStart(state: GameState, entityId: EntityId): GameState {
  const buf = getComponent(state, entityId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  if (!buf || buf.isActorsOwnTurn) return state;
  return addComponent(state, entityId, { ...buf, isActorsOwnTurn: true });
}

/**
 * Drains `pendingDrainAmount` from `entityId`'s `DelayedDamageBufferComponent` at turn end and
 * promotes `deferredNextTurnAmount` into `pendingDrainAmount` for the following turn.
 *
 * @param state Current `GameState`.
 * @param entityId Actor ending its turn.
 * @returns Updated `GameState` and `drainedAmount` to apply directly to HP (unbuffered).
 */
export function drainDelayedDamageBufferAtTurnEnd(
  state: GameState,
  entityId: EntityId
): { readonly state: GameState; readonly drainedAmount: number } {
  const buf = getComponent(state, entityId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  if (!buf) return { state, drainedAmount: 0 };

  const drainedAmount = buf.pendingDrainAmount;
  const nextPending = buf.deferredNextTurnAmount;
  if (drainedAmount === 0 && nextPending === 0 && !buf.isActorsOwnTurn) {
    return { state, drainedAmount: 0 };
  }

  const nextBuf: DelayedDamageBufferComponent = {
    ...buf,
    pendingDrainAmount: nextPending,
    deferredNextTurnAmount: 0,
    bufferedAmount: nextPending,
    isActorsOwnTurn: false
  };
  return {
    state: addComponent(state, entityId, nextBuf),
    drainedAmount
  };
}
