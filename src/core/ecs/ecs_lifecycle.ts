import { formatActorResourcePoolKey, formatItemResourcePoolKey } from '../../constants/protocol_keys.constants.ts';
import {
  DEFAULT_CLOCK_START_HOUR,
  DEFAULT_HOURS_PER_DAY,
  DEFAULT_SECONDS_PER_TURN,
  MINUTES_PER_HOUR,
  SECONDS_PER_MINUTE
} from '../../constants/world_clock.constants.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  type ResourcePoolEntry,
  type ResourceRefreshCycle,
  type StatusEffectsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { addComponent, getComponent, removeComponent, removeEntity } from './ecs_core.ts';
import { tickEntityPropertyOverlayLayers } from './property_overlay.ts';

/** Number of calendar days required between `'weekly'` resource pool refreshes. */
const WEEKLY_REFRESH_INTERVAL_DAYS = 7;

/** Computes the 1-based calendar day index from `GameState.globalTurn` and campaign `worldClock` settings. */
export function computeCalendarDayFromState(state: Readonly<GameState>): number {
  const clockCfg = state.campaign?.rules?.worldClock;
  const startHour = clockCfg?.startHour ?? DEFAULT_CLOCK_START_HOUR;
  const hoursPerDay = clockCfg?.hoursPerDay ?? DEFAULT_HOURS_PER_DAY;
  const secondsPerTurn = clockCfg?.secondsPerGlobalTurn ?? DEFAULT_SECONDS_PER_TURN;
  const startOffsetSeconds = startHour * MINUTES_PER_HOUR * SECONDS_PER_MINUTE;
  const totalSeconds = startOffsetSeconds + Math.max(0, state.globalTurn || 0) * secondsPerTurn;
  const secondsPerDay = Math.max(1, hoursPerDay * MINUTES_PER_HOUR * SECONDS_PER_MINUTE);
  return Math.floor(totalSeconds / secondsPerDay) + 1;
}

/**
 * Restores any equipment slots marked `suppressed: true` on `entityId` (for example after an
 * overlay transformation expires or ends).
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor entity ID.
 * @returns Updated GameState with suppressed equipment slots restored.
 */
export function restoreSuppressedEquipmentSlots(state: GameState, entityId: EntityId): GameState {
  const equipCmp = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equipCmp || !equipCmp.slots.some((s) => s.suppressed === true)) {
    return state;
  }

  const restoredSlots = equipCmp.slots.map((slot) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { suppressed, ...rest } = slot;
    return rest;
  });

  return addComponent(state, entityId, {
    ...equipCmp,
    slots: restoredSlots
  });
}

/**
 * Ticks non-permanent `itemOverlays` durations on a single item entity by `elapsedTurns`,
 * pruning expired entries while preserving permanent overlays.
 *
 * @param state Current GameState.
 * @param entityId Item entity ID to inspect.
 * @param elapsedTurns Number of turns elapsed (defaults to `1`).
 * @returns Updated GameState.
 */
export function tickEntityItemOverlays(state: GameState, entityId: EntityId, elapsedTurns = 1): GameState {
  if (elapsedTurns <= 0) return state;
  const itemComp = getComponent(state, entityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp?.itemOverlays || itemComp.itemOverlays.length === 0) {
    return state;
  }

  let changed = false;
  const nextOverlays = itemComp.itemOverlays.flatMap((entry) => {
    if (entry.isPermanent === true) {
      return [entry];
    }
    const nextRemaining = entry.remainingTurns - elapsedTurns;
    changed = true;
    if (nextRemaining <= 0) {
      return [];
    }
    return [{ ...entry, remainingTurns: nextRemaining }];
  });

  if (!changed) return state;
  if (nextOverlays.length === 0) {
    const { itemOverlays: _cleared, ...rest } = itemComp;
    return addComponent(state, entityId, rest);
  }
  return addComponent(state, entityId, {
    ...itemComp,
    itemOverlays: nextOverlays
  });
}

/**
 * Ticks duration counters on PropertyOverlayComponents by `elapsedTurns` and manages expiration
 * of ControllerLinkComponents. Expired overlays restore suppressed equipment slots; expired
 * temporary summons are despawned. Also decays temporary `ItemComponent.itemOverlays`.
 *
 * @param state The current game state.
 * @param elapsedTurns Number of turns elapsed (defaults to `1`).
 * @returns The updated game state.
 */
export function tickControllerLinksAndOverlays(state: GameState, elapsedTurns = 1): GameState {
  if (elapsedTurns <= 0) return state;
  let nextState = state;

  for (const entityId of nextState.entities) {
    nextState = tickEntityItemOverlays(nextState, entityId, elapsedTurns);

    const overlayTick = tickEntityPropertyOverlayLayers(nextState, entityId, elapsedTurns);
    nextState = overlayTick.state;
    if (overlayTick.expiredAnySuppressedLayer) {
      nextState = restoreSuppressedEquipmentSlots(nextState, entityId);
    }

    const link = getComponent(nextState, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    if (link) {
      const controllerExists = nextState.entities.includes(link.controllerEntityId);
      const isExpired = link.expirationTurn !== undefined && nextState.globalTurn >= link.expirationTurn;
      const isTemporary = link.tags.includes('summon') || link.tags.includes('temporary_ally');
      if (isExpired || !controllerExists) {
        if (isTemporary) {
          nextState = removeEntity(nextState, entityId);
        } else {
          nextState = removeComponent(nextState, entityId, ComponentType.ControllerLink);
        }
      }
    }
  }

  return nextState;
}

/**
 * Resolves a resource pool entry on `entityId`, checking the exact `poolId` first and falling back
 * to canonical Console namespaced keys (`actor:<poolId>` and `item:<entityId>:<poolId>`).
 *
 * @param state Readonly GameState.
 * @param entityId Target actor or item entity ID.
 * @param poolId Pool identifier (bare or namespaced).
 * @returns Resolved `{ resolvedKey, entry }` or `undefined`.
 */
export function resolveResourcePoolEntry(
  state: Readonly<GameState>,
  entityId: EntityId,
  poolId: string
): { readonly resolvedKey: string; readonly entry: ResourcePoolEntry } | undefined {
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  if (!poolComp) return undefined;
  const direct = poolComp.pools[poolId];
  if (direct !== undefined) {
    return { resolvedKey: poolId, entry: direct };
  }
  const actorKey = formatActorResourcePoolKey(poolId);
  const actorEntry = poolComp.pools[actorKey];
  if (actorEntry !== undefined) {
    return { resolvedKey: actorKey, entry: actorEntry };
  }
  const itemKey = formatItemResourcePoolKey(entityId, poolId);
  const itemEntry = poolComp.pools[itemKey];
  if (itemEntry !== undefined) {
    return { resolvedKey: itemKey, entry: itemEntry };
  }
  return undefined;
}

/**
 * Read-only preflight check verifying whether `entityId` holds at least `amount` charges in `poolId`.
 * Companion to `consumeResourcePool` for strict Rule #22 (`Validate → Execute → Commit`) workflows.
 *
 * @param state Readonly GameState.
 * @param entityId Target entity ID.
 * @param poolId Resource pool identifier (bare or namespaced `actor:*` / `item:*`).
 * @param amount Number of charges required (default 1).
 * @returns `{ allowed, resolvedKey?, entry? }` without mutating state.
 */
export function canConsumeResourcePool(
  state: Readonly<GameState>,
  entityId: EntityId,
  poolId: string,
  amount = 1
): {
  readonly allowed: boolean;
  readonly resolvedKey?: string | undefined;
  readonly entry?: ResourcePoolEntry | undefined;
} {
  const resolved = resolveResourcePoolEntry(state, entityId, poolId);
  if (!resolved || resolved.entry.current < amount) {
    return { allowed: false };
  }
  return { allowed: true, resolvedKey: resolved.resolvedKey, entry: resolved.entry };
}

/**
 * Consumes charges from a named resource pool on an entity's ResourcePoolComponent.
 *
 * @param state Current GameState.
 * @param entityId Target entity ID.
 * @param poolId Resource pool identifier (bare or namespaced `actor:*` / `item:*`).
 * @param amount Number of charges to expend (default 1).
 * @returns Object with allowed flag and updated GameState.
 */
export function consumeResourcePool(
  state: GameState,
  entityId: EntityId,
  poolId: string,
  amount = 1
): { readonly allowed: boolean; readonly state: GameState } {
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const resolved = resolveResourcePoolEntry(state, entityId, poolId);
  if (!poolComp || !resolved || resolved.entry.current < amount) {
    return { allowed: false, state };
  }

  const nextState = addComponent(state, entityId, {
    ...poolComp,
    pools: {
      ...poolComp.pools,
      [resolved.resolvedKey]: {
        ...resolved.entry,
        current: resolved.entry.current - amount
      }
    }
  });

  return { allowed: true, state: nextState };
}

/**
 * Applies a clamped numeric delta to a named resource pool on `entityId` (`delta > 0` restores up to
 * `max` unless `allowExceedMax` is true; `delta < 0` drains down to `0`).
 * Ruleset-agnostic Tier 1 primitive composable across mana, PP, Ki, Inspiration, and stamina pools.
 *
 * @param state Current GameState.
 * @param entityId Target entity ID.
 * @param poolId Resource pool identifier (bare or namespaced `actor:*` / `item:*`).
 * @param delta Signed integer charge delta.
 * @param options Optional clamping controls.
 * @returns Updated state along with previous, next, and actually applied delta.
 */
export function adjustResourcePoolCharge(
  state: GameState,
  entityId: EntityId,
  poolId: string,
  delta: number,
  options?: { readonly allowExceedMax?: boolean | undefined }
): {
  readonly state: GameState;
  readonly appliedDelta: number;
  readonly previousCurrent: number;
  readonly nextCurrent: number;
} {
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const resolved = resolveResourcePoolEntry(state, entityId, poolId);
  if (!poolComp || !resolved) {
    return { state, appliedDelta: 0, previousCurrent: 0, nextCurrent: 0 };
  }
  const previousCurrent = resolved.entry.current;
  const rawNext = previousCurrent + Math.trunc(delta);
  const nextCurrent =
    options?.allowExceedMax === true ? Math.max(0, rawNext) : Math.max(0, Math.min(resolved.entry.max, rawNext));
  const appliedDelta = nextCurrent - previousCurrent;
  if (appliedDelta === 0) {
    return { state, appliedDelta: 0, previousCurrent, nextCurrent };
  }
  const nextState = addComponent(state, entityId, {
    ...poolComp,
    pools: {
      ...poolComp.pools,
      [resolved.resolvedKey]: {
        ...resolved.entry,
        current: nextCurrent
      }
    }
  });
  return { state: nextState, appliedDelta, previousCurrent, nextCurrent };
}

/**
 * Atomically drains up to `amount` charges from `sourceId`'s `poolId` and credits
 * `floor(drained * transferRatio)` to `recipientId`'s `recipientPoolId ?? poolId`.
 * Strictly Validate -> Commit: returns unchanged `state` with `success: false` if source lacks pool
 * or cannot satisfy `requireFullAmount`.
 *
 * @param state Current GameState.
 * @param sourceId Entity losing charges.
 * @param recipientId Entity receiving charges.
 * @param poolId Source resource pool identifier.
 * @param amount Non-negative integer amount requested to transfer.
 * @param options Optional target pool, ratio, strictness, and max-cap overrides.
 * @returns Updated state with exact `drained`, `credited`, and `success` counts.
 */
export function transferResourcePoolCharge(
  state: GameState,
  sourceId: EntityId,
  recipientId: EntityId,
  poolId: string,
  amount: number,
  options?: {
    readonly recipientPoolId?: string | undefined;
    readonly transferRatio?: number | undefined;
    readonly requireFullAmount?: boolean | undefined;
    readonly allowExceedMax?: boolean | undefined;
  }
): { readonly state: GameState; readonly drained: number; readonly credited: number; readonly success: boolean } {
  const reqAmount = Math.max(0, Math.floor(amount));
  if (reqAmount === 0) {
    return { state, drained: 0, credited: 0, success: true };
  }
  const srcResolved = resolveResourcePoolEntry(state, sourceId, poolId);
  if (!srcResolved) {
    return { state, drained: 0, credited: 0, success: false };
  }
  if (options?.requireFullAmount === true && srcResolved.entry.current < reqAmount) {
    return { state, drained: 0, credited: 0, success: false };
  }
  const drainRes = adjustResourcePoolCharge(state, sourceId, poolId, -reqAmount);
  const drained = Math.max(0, -drainRes.appliedDelta);
  if (drained === 0) {
    return { state, drained: 0, credited: 0, success: false };
  }
  const ratio = Math.max(0, options?.transferRatio ?? 1);
  const creditAmount = Math.floor(drained * ratio);
  if (creditAmount <= 0 || recipientId === sourceId) {
    return { state: drainRes.state, drained, credited: 0, success: true };
  }
  const destPoolId = options?.recipientPoolId ?? poolId;
  const creditRes = adjustResourcePoolCharge(drainRes.state, recipientId, destPoolId, creditAmount, {
    ...(options?.allowExceedMax !== undefined ? { allowExceedMax: options.allowExceedMax } : {})
  });
  return {
    state: creditRes.state,
    drained,
    credited: Math.max(0, creditRes.appliedDelta),
    success: true
  };
}

/**
 * Refreshes all resource pools on an entity matching the specified refresh cycle.
 * `'daily'` pools refresh strictly once per calendar-day rollover (`currentDay > lastRefreshedDay`)
 * rather than on every `'rest_8h'` cycle.
 *
 * @param state Current GameState.
 * @param entityId Target entity ID.
 * @param cycle Refresh cycle trigger ('round' | 'encounter' | 'short_rest' | 'rest_8h' | 'daily' | 'on_level_up').
 * @param currentDayOverride Optional pre-computed 1-based world clock day from `readWorldClock(state).day`.
 * @returns Updated GameState.
 */
function matchesRefreshCycle(entryCycle: ResourceRefreshCycle, cycle: ResourceRefreshCycle): boolean {
  if (entryCycle === 'on_level_up') return cycle === 'on_level_up';
  if (entryCycle === 'weekly') return cycle === 'weekly';
  if (entryCycle === 'daily') return cycle === 'daily';
  return (
    entryCycle === cycle ||
    cycle === 'rest_8h' ||
    (cycle === 'short_rest' && (entryCycle === 'encounter' || entryCycle === 'round')) ||
    (cycle === 'encounter' && entryCycle === 'round')
  );
}

/**
 * Restores `remainingCharges = maxCharges` on active status effects whose `chargeRefreshCycle`
 * matches `cycle` (`Gap 25`).
 */
export function refreshStatusEffectCharges(
  state: GameState,
  entityId: EntityId,
  cycle: ResourceRefreshCycle
): GameState {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return state;

  let changed = false;
  const nextActive = statuses.activeEffects.map((eff) => {
    if (eff.chargeRefreshCycle === undefined || eff.maxCharges === undefined) return eff;
    if (!matchesRefreshCycle(eff.chargeRefreshCycle, cycle)) return eff;
    if (eff.remainingCharges === eff.maxCharges) return eff;
    changed = true;
    return { ...eff, remainingCharges: eff.maxCharges };
  });

  if (!changed) return state;
  return addComponent(state, entityId, { ...statuses, activeEffects: nextActive });
}

export function refreshResourcePools(
  state: GameState,
  entityId: EntityId,
  cycle: ResourceRefreshCycle,
  currentDayOverride?: number
): GameState {
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  let nextState = state;

  if (poolComp) {
    const currentDay = currentDayOverride ?? computeCalendarDayFromState(state);
    const nextPools: Record<string, ResourcePoolEntry> = {};
    let changed = false;

    for (const [poolId, entry] of Object.entries(poolComp.pools)) {
      if (entry.manualRechargeOnly === true) {
        nextPools[poolId] = entry;
        continue;
      }
      if (entry.refreshCycle === 'on_level_up') {
        if (cycle === 'on_level_up' && entry.current !== entry.max) {
          nextPools[poolId] = { ...entry, current: entry.max };
          changed = true;
        } else {
          nextPools[poolId] = entry;
        }
        continue;
      }

      if (entry.refreshCycle === 'daily') {
        const canAdvanceDay = entry.lastRefreshedDay === undefined || currentDay > entry.lastRefreshedDay;
        if (cycle === 'daily' && canAdvanceDay) {
          if (entry.current !== entry.max || entry.lastRefreshedDay !== currentDay) {
            nextPools[poolId] = { ...entry, current: entry.max, lastRefreshedDay: currentDay };
            changed = true;
          } else {
            nextPools[poolId] = entry;
          }
        } else {
          nextPools[poolId] = entry;
        }
        continue;
      }

      if (entry.refreshCycle === 'weekly') {
        const canAdvanceWeek =
          entry.lastRefreshedDay === undefined || currentDay - entry.lastRefreshedDay >= WEEKLY_REFRESH_INTERVAL_DAYS;
        if ((cycle === 'weekly' || cycle === 'daily') && canAdvanceWeek) {
          if (entry.current !== entry.max || entry.lastRefreshedDay !== currentDay) {
            nextPools[poolId] = { ...entry, current: entry.max, lastRefreshedDay: currentDay };
            changed = true;
          } else {
            nextPools[poolId] = entry;
          }
        } else {
          nextPools[poolId] = entry;
        }
        continue;
      }

      if (
        entry.refreshCycle !== undefined &&
        matchesRefreshCycle(entry.refreshCycle, cycle) &&
        entry.current !== entry.max
      ) {
        nextPools[poolId] = { ...entry, current: entry.max };
        changed = true;
      } else {
        nextPools[poolId] = entry;
      }
    }

    if (changed) {
      nextState = addComponent(nextState, entityId, {
        ...poolComp,
        pools: nextPools
      });
    }
  }

  return refreshStatusEffectCharges(nextState, entityId, cycle);
}

/**
 * Refreshes all matching resource pools on an actor AND across every item currently carried
 * in their inventory or equipped in their equipment slots (`M219`).
 *
 * @param state Current GameState.
 * @param entityId Target actor entity ID.
 * @param cycle Refresh cycle trigger.
 * @param currentDayOverride Optional pre-computed 1-based world clock day.
 * @returns Updated GameState.
 */
export function refreshActorAndEquipmentResourcePools(
  state: GameState,
  entityId: EntityId,
  cycle: ResourceRefreshCycle,
  currentDayOverride?: number
): GameState {
  let nextState = refreshResourcePools(state, entityId, cycle, currentDayOverride);

  const visitedItems = new Set<EntityId>();
  const inventory = getComponent(nextState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  for (const itemId of inventory?.items ?? []) {
    visitedItems.add(itemId);
  }
  const equipment = getComponent(nextState, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  for (const slot of equipment?.slots ?? []) {
    if (slot.equippedItem !== null) {
      visitedItems.add(slot.equippedItem);
    }
  }

  for (const itemEntityId of visitedItems) {
    nextState = refreshResourcePools(nextState, itemEntityId, cycle, currentDayOverride);
  }

  return nextState;
}
