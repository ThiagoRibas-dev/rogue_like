import { addComponent, getComponent, removeComponent } from '../core/ecs/ecs_core.ts';
import { addActor } from '../core/scheduler.ts';
import {
  ComponentType,
  type ActorComponent,
  type FactionComponent,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../types/components.types.ts';
import type { EntityId, GameState, PendingReformationRecord } from '../types/game-state.types.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { applyStatusEffect } from './status/status_apply.ts';

/** Optional ruleset-supplied hooks when processing due `PendingReformationRecord` entries. */
export interface PendingReformationProcessOptions {
  /** Optional callback for applying a ruleset template during `undead_rise` reformation. */
  readonly applyTemplate?: (state: GameState, record: PendingReformationRecord) => GameState;
}

/** Options controlling `grantImmediateExtraTurn`. */
export interface ImmediateExtraTurnOptions {
  /** When true, refreshes turn readiness without altering relative initiative order. */
  readonly preserveInitiativeOrder: boolean;
  /** Optional ruleset callback to refresh ruleset-specific action budgets (e.g. D&D 3.5e round budget). */
  readonly onRefreshActionBudget?: (state: GameState, actorId: EntityId) => GameState;
}

/**
 * Schedules a pending reformation or delayed rise entry on `GameState.pendingReformations`.
 * Replaces any existing entry sharing the same `reformationId` or `(entityId, kind)`.
 *
 * @param state Current immutable GameState.
 * @param record Reformation record to enqueue.
 * @returns Updated GameState.
 */
export function schedulePendingReformation(state: GameState, record: PendingReformationRecord): GameState {
  const existing = state.pendingReformations ?? [];
  const filtered = existing.filter(
    (entry) =>
      entry.reformationId !== record.reformationId &&
      !(entry.entityId === record.entityId && entry.kind === record.kind)
  );
  return {
    ...state,
    pendingReformations: [...filtered, record]
  };
}

/**
 * Returns whether `entityId` currently has an active pending reformation record
 * (optionally filtered by `kind`).
 *
 * @param state Readonly GameState.
 * @param entityId Target actor EntityId.
 * @param kind Optional reformation kind filter.
 * @returns True if a matching pending reformation entry exists.
 */
export function isEntityPendingReformation(
  state: Readonly<GameState>,
  entityId: EntityId,
  kind?: PendingReformationRecord['kind']
): boolean {
  const entries = state.pendingReformations;
  if (!entries || entries.length === 0) return false;
  return entries.some((entry) => entry.entityId === entityId && (kind === undefined || entry.kind === kind));
}

/**
 * Collects every `EntityId` referenced by `pendingReformations` for save high-water-mark calculation.
 *
 * @param entries Pending reformation records from serialized state.
 * @param recordId Callback invoked for each referenced EntityId.
 */
export function collectPendingReformationEntityIds(
  entries: ReadonlyArray<PendingReformationRecord> | undefined,
  recordId: (id: EntityId) => void
): void {
  if (!entries) return;
  for (const entry of entries) {
    recordId(entry.entityId);
  }
}

/**
 * Removes all status effects matching `clearConditionIds` from an actor's `StatusEffectsComponent`.
 */
function clearReformationStatuses(
  state: GameState,
  entityId: EntityId,
  clearConditionIds: ReadonlyArray<string> | undefined
): GameState {
  if (!clearConditionIds || clearConditionIds.length === 0) return state;
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) return state;
  const blocked = new Set(clearConditionIds);
  const nextEffects = statusComp.activeEffects.filter((eff) => !blocked.has(eff.effectId));
  if (nextEffects.length === statusComp.activeEffects.length) return state;
  return addComponent(state, entityId, {
    ...statusComp,
    activeEffects: nextEffects
  });
}

/**
 * Processes all due `GameState.pendingReformations` records whose `reformsAtTurn <= state.globalTurn`.
 * Records requiring `applyTemplateId` remain queued until a caller provides `options.applyTemplate`.
 *
 * @param state Current immutable GameState.
 * @param options Optional ruleset callback hooks.
 * @returns Updated GameState after reforming any due actors.
 */
export function processPendingReformations(state: GameState, options?: PendingReformationProcessOptions): GameState {
  const entries = state.pendingReformations;
  if (!entries || entries.length === 0) return state;

  const currentTurn = state.globalTurn || 0;
  let nextState = state;
  const remaining: PendingReformationRecord[] = [];

  for (const record of entries) {
    if (record.reformsAtTurn > currentTurn) {
      remaining.push(record);
      continue;
    }

    if (record.applyTemplateId !== undefined && !options?.applyTemplate) {
      remaining.push(record);
      continue;
    }

    const entityId = record.entityId;
    if (!nextState.entities.includes(entityId)) {
      nextState = {
        ...nextState,
        entities: [...nextState.entities, entityId]
      };
    }

    // Clear DeathComponent if still present
    if (getComponent(nextState, entityId, ComponentType.Death) !== undefined) {
      nextState = removeComponent(nextState, entityId, ComponentType.Death);
    }

    // Place actor back at reformation coordinates
    const prevPos = getComponent(nextState, entityId, ComponentType.Position) as PositionComponent | undefined;
    nextState = addComponent(nextState, entityId, {
      ...(prevPos ?? { type: ComponentType.Position }),
      type: ComponentType.Position,
      x: record.x,
      y: record.y,
      ...(record.z !== undefined ? { z: record.z } : {})
    });

    // Clear configured negative conditions
    nextState = clearReformationStatuses(nextState, entityId, record.clearConditionIds);

    // Apply ruleset template transformation if requested
    if (record.applyTemplateId !== undefined && options?.applyTemplate) {
      nextState = options.applyTemplate(nextState, record);
    }

    // Update faction override if specified
    if (record.setFactionId !== undefined) {
      const factionComp = getComponent(nextState, entityId, ComponentType.Faction) as FactionComponent | undefined;
      nextState = addComponent(nextState, entityId, {
        ...(factionComp ?? { type: ComponentType.Faction }),
        type: ComponentType.Faction,
        factionId: record.setFactionId
      });
    }

    // Restore HP to max if requested
    if (record.restoreFullHp) {
      const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
      if (fighter) {
        nextState = addComponent(nextState, entityId, {
          ...fighter,
          hp: fighter.maxHp
        });
      }
    }

    // Apply post-reformation status effect (e.g. dazed 1 round after Emerald Immolation)
    if (record.postReformStatusId !== undefined) {
      const duration = record.postReformStatusDurationTurns ?? 1;
      nextState = applyStatusEffect(nextState, entityId, record.postReformStatusId, duration, entityId, undefined, {
        replaceExisting: true,
        polarity: 'debuff'
      });
    }

    // Restore scheduler participation
    const actorComp = getComponent(nextState, entityId, ComponentType.Actor) as ActorComponent | undefined;
    if (actorComp) {
      nextState = addComponent(nextState, entityId, {
        ...actorComp,
        actedThisTurn: false,
        movementInProgress: false,
        energySpentThisTurn: 0
      });
      addActor(entityId);
    }

    if (record.logMessage) {
      nextState = addMessage(nextState, record.logMessage, MessageLogCategory.System);
    }
  }

  if (remaining.length === entries.length) return state;
  if (remaining.length > 0) {
    return {
      ...nextState,
      pendingReformations: remaining
    };
  }
  const { pendingReformations: _cleared, ...restState } = nextState;
  return restState;
}

/**
 * Grants an actor an immediate out-of-sequence extra turn by resetting their Tier 1 turn readiness
 * and invoking any optional ruleset action-budget refresh callback.
 * When `preserveInitiativeOrder` is true, existing `rtwpRoundEnergyElapsed` / relative initiative order
 * is left untouched.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor receiving the immediate extra turn.
 * @param options Configuration controlling initiative preservation and ruleset budget refresh.
 * @returns Updated GameState.
 */
export function grantImmediateExtraTurn(
  state: GameState,
  actorId: EntityId,
  options: ImmediateExtraTurnOptions
): GameState {
  let nextState = state;
  const actorComp = getComponent(nextState, actorId, ComponentType.Actor) as ActorComponent | undefined;
  if (actorComp) {
    const nextActor: ActorComponent = {
      ...actorComp,
      actedThisTurn: false,
      movementInProgress: false,
      energySpentThisTurn: 0,
      ...(options.preserveInitiativeOrder ? {} : { rtwpRoundEnergyElapsed: 0 })
    };
    nextState = addComponent(nextState, actorId, nextActor);
  }
  if (options.onRefreshActionBudget) {
    nextState = options.onRefreshActionBudget(nextState, actorId);
  }
  return nextState;
}
