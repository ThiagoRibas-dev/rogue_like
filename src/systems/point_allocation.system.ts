import { addComponent, getComponent, removeComponent } from '../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type PointAllocationComponent,
  type PointAllocationPoolState
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';

/** Result of attempting to reallocate mutable pool points across receptacles. */
export interface ReallocatePointsResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly reason?: string | undefined;
}

/** Synchronization config passed by a ruleset to keep a mutable point pool clamped cleanly. */
export interface SyncPointAllocationPoolConfig {
  readonly poolId: string;
  readonly totalPoints: number;
  readonly defaultCapacity: number;
  readonly capacityByReceptacle: Readonly<Record<string, number>>;
  readonly validReceptacleIds: ReadonlyArray<string>;
  readonly lockedReceptacleIds?: ReadonlyArray<string> | undefined;
}

/**
 * Reads the currently invested points for `receptacleId` inside `poolId` (returns `0` if absent).
 */
export function getAllocatedPoints(
  comp: PointAllocationComponent | undefined,
  poolId: string,
  receptacleId: string
): number {
  return Math.max(0, comp?.pools[poolId]?.allocations[receptacleId] ?? 0);
}

/**
 * Returns effective invested points for `receptacleId`, honoring active non-expired
 * `effectivePointOverrides` (e.g. *Psycarnum Infusion*) when higher/present (`Gap 11`).
 */
export function getEffectiveAllocatedPoints(
  pool: PointAllocationPoolState | undefined,
  receptacleId: string,
  currentTurn?: number
): number {
  if (!pool) return 0;
  const base = Math.max(0, pool.allocations[receptacleId] ?? 0);
  const override = pool.effectivePointOverrides?.[receptacleId];
  if (!override) return base;
  if (currentTurn !== undefined && override.expiresTurn <= currentTurn) return base;
  return Math.max(base, Math.floor(override.points));
}

/**
 * Computes total uninvested points currently available inside a named `PointAllocationPoolState`.
 */
export function getUnallocatedPoints(pool: PointAllocationPoolState | undefined): number {
  if (!pool) return 0;
  let allocated = 0;
  for (const val of Object.values(pool.allocations)) {
    allocated += Math.max(0, val);
  }
  return Math.max(0, pool.totalPoints - allocated);
}

/**
 * Synchronizes a mutable point pool's total capacity, per-receptacle caps, and valid receptacles,
 * preserving valid existing investments and deterministically clamping any overflow.
 */
export function syncPointAllocationPool(
  state: GameState,
  entityId: EntityId,
  config: SyncPointAllocationPoolConfig
): GameState {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
  const prevPool = existing?.pools[config.poolId];
  const totalPoints = Math.max(0, Math.floor(config.totalPoints));
  const defaultCapacity = Math.max(0, Math.floor(config.defaultCapacity));

  let remainingBudget = totalPoints;
  const clampedAllocations: Record<string, number> = {};
  const seen = new Set<string>();

  for (const receptacleId of config.validReceptacleIds) {
    if (seen.has(receptacleId)) continue;
    seen.add(receptacleId);
    const prevVal = Math.max(0, Math.floor(prevPool?.allocations[receptacleId] ?? 0));
    const rawCap = config.capacityByReceptacle[receptacleId] ?? defaultCapacity;
    const cap = Math.max(0, Math.floor(rawCap));
    const nextVal = Math.min(prevVal, cap, remainingBudget);
    if (nextVal > 0) {
      clampedAllocations[receptacleId] = nextVal;
      remainingBudget -= nextVal;
    }
  }

  const validSet = new Set(config.validReceptacleIds);
  const mergedLocks = Array.from(
    new Set([
      ...(prevPool?.lockedReceptacleIds ?? []).filter((id) => validSet.has(id)),
      ...(config.lockedReceptacleIds ?? []).filter((id) => validSet.has(id))
    ])
  );
  const nextPool: PointAllocationPoolState = {
    poolId: config.poolId,
    totalPoints,
    allocations: clampedAllocations,
    capacityByReceptacle: { ...config.capacityByReceptacle },
    defaultCapacity,
    ...(prevPool?.reallocatedThisRound === true ? { reallocatedThisRound: true } : {}),
    ...(mergedLocks.length > 0 ? { lockedReceptacleIds: mergedLocks } : {}),
    ...(prevPool?.effectivePointOverrides !== undefined
      ? { effectivePointOverrides: prevPool.effectivePointOverrides }
      : {})
  };

  return addComponent(state, entityId, {
    type: ComponentType.PointAllocation,
    pools: { ...(existing?.pools ?? {}), [config.poolId]: nextPool }
  });
}

/**
 * Validates and commits a new point allocation map across receptacles within pool & per-receptacle caps.
 */
export function reallocatePoolPoints(
  state: GameState,
  entityId: EntityId,
  poolId: string,
  requestedAllocations: Readonly<Record<string, number>>
): ReallocatePointsResult {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
  const pool = existing?.pools[poolId];
  if (!pool) {
    return { state, success: false, reason: `No point allocation pool "${poolId}" found on actor.` };
  }
  if (pool.reallocatedThisRound === true) {
    return { state, success: false, reason: `Point allocation pool "${poolId}" was already reallocated this round.` };
  }

  for (const lockedId of pool.lockedReceptacleIds ?? []) {
    const prevAmount = Math.max(0, Math.floor(pool.allocations[lockedId] ?? 0));
    const nextAmount = Math.floor(requestedAllocations[lockedId] ?? 0);
    if (nextAmount < prevAmount) {
      return {
        state,
        success: false,
        reason: `Receptacle "${lockedId}" is locked until rest and cannot be reduced below ${prevAmount}.`
      };
    }
  }

  let totalRequested = 0;
  const normalized: Record<string, number> = {};
  for (const [receptacleId, rawAmount] of Object.entries(requestedAllocations)) {
    const amount = Math.floor(rawAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      return { state, success: false, reason: `Negative or invalid allocation for "${receptacleId}" is not allowed.` };
    }
    const cap = pool.capacityByReceptacle[receptacleId] ?? pool.defaultCapacity;
    if (amount > cap) {
      return {
        state,
        success: false,
        reason: `Allocation ${amount} for "${receptacleId}" exceeds receptacle capacity ${cap}.`
      };
    }
    totalRequested += amount;
    if (amount > 0) {
      normalized[receptacleId] = amount;
    }
  }

  if (totalRequested > pool.totalPoints) {
    return {
      state,
      success: false,
      reason: `Requested ${totalRequested} points exceeds pool total ${pool.totalPoints}.`
    };
  }

  const nextState = addComponent(state, entityId, {
    type: ComponentType.PointAllocation,
    pools: {
      ...existing.pools,
      [poolId]: {
        ...pool,
        allocations: normalized,
        reallocatedThisRound: true
      }
    }
  });
  return { state: nextState, success: true };
}

/**
 * Clears per-round `reallocatedThisRound` flags at the start of the actor's turn.
 */
export function resetPointAllocationTurnFlags(state: GameState, entityId: EntityId): GameState {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
  if (!existing) return state;

  const currentTurn = state.globalTurn || 0;
  let changed = false;
  const nextPools: Record<string, PointAllocationPoolState> = {};
  for (const [key, pool] of Object.entries(existing.pools)) {
    let updatedPool = pool;
    let poolChanged = false;
    if (updatedPool.reallocatedThisRound === true) {
      const { reallocatedThisRound: _cleared, ...rest } = updatedPool;
      updatedPool = rest;
      poolChanged = true;
    }
    if (updatedPool.effectivePointOverrides) {
      const activeOverrides: Record<string, { readonly points: number; readonly expiresTurn: number }> = {};
      let anyExpired = false;
      for (const [rId, entry] of Object.entries(updatedPool.effectivePointOverrides)) {
        if (entry.expiresTurn > currentTurn) {
          activeOverrides[rId] = entry;
        } else {
          anyExpired = true;
        }
      }
      if (anyExpired) {
        poolChanged = true;
        const { effectivePointOverrides: _dropped, ...rest } = updatedPool;
        updatedPool =
          Object.keys(activeOverrides).length > 0 ? { ...rest, effectivePointOverrides: activeOverrides } : rest;
      }
    }
    if (poolChanged) changed = true;
    nextPools[key] = updatedPool;
  }

  return changed ? addComponent(state, entityId, { type: ComponentType.PointAllocation, pools: nextPools }) : state;
}

/**
 * Sets a temporary effective point override (e.g., *Psycarnum Infusion*) on `receptacleId` until `expiresTurn`.
 */
export function setPointAllocationTemporaryOverride(
  state: GameState,
  entityId: EntityId,
  poolId: string,
  receptacleId: string,
  points: number,
  expiresTurn: number
): GameState {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
  const pool = existing?.pools[poolId];
  if (!existing || !pool) return state;

  return addComponent(state, entityId, {
    type: ComponentType.PointAllocation,
    pools: {
      ...existing.pools,
      [poolId]: {
        ...pool,
        effectivePointOverrides: {
          ...(pool.effectivePointOverrides ?? {}),
          [receptacleId]: { points: Math.max(0, Math.floor(points)), expiresTurn }
        }
      }
    }
  });
}

/**
 * Clears daily `lockedReceptacleIds` across all mutable point pools on `entityId` during an 8-hour rest (`Gap 11`).
 */
export function resetPointAllocationRestLocks(state: GameState, entityId: EntityId): GameState {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
  if (!existing) return state;

  let changed = false;
  const nextPools: Record<string, PointAllocationPoolState> = {};
  for (const [key, pool] of Object.entries(existing.pools)) {
    if (pool.lockedReceptacleIds && pool.lockedReceptacleIds.length > 0) {
      changed = true;
      const { lockedReceptacleIds: _cleared, ...rest } = pool;
      nextPools[key] = rest;
    } else {
      nextPools[key] = pool;
    }
  }

  return changed ? addComponent(state, entityId, { type: ComponentType.PointAllocation, pools: nextPools }) : state;
}

/**
 * Removes a named mutable point pool and cleans up empty `PointAllocationComponent`.
 */
export function removePointAllocationPool(state: GameState, entityId: EntityId, poolId: string): GameState {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
  if (!existing || existing.pools[poolId] === undefined) return state;

  const { [poolId]: _removed, ...rest } = existing.pools;
  if (Object.keys(rest).length === 0) {
    return removeComponent(state, entityId, ComponentType.PointAllocation);
  }
  return addComponent(state, entityId, { type: ComponentType.PointAllocation, pools: rest });
}
