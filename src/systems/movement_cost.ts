/**
 * @file Tier 1 Console cumulative terrain movement cost evaluator and route budget accumulator.
 * Provides single-point-of-contact step cost computation honoring `TileDefinition.movementCost`,
 * difficult terrain, `CrossingComponent.traversalCost`, and actor `MovementModes`.
 */

import { getComponent } from '../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { getTileDefAt, isInMapBounds } from '../map/map_accessor.ts';
import type { VoxelCoord } from '../types/colony.types.ts';
import { ComponentType, type CrossingComponent, type MovementModes } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { TilePassabilityTier } from '../types/ruleset.types.ts';
import { evaluateTileTraversal, getEntityMovementModes } from './movement_displacement.ts';

/** Baseline movement cost for entering a single unimpeded orthogonal tile (`1.0`). */
export const NORMAL_TERRAIN_STEP_COST = 1;

/** Diagonal movement multiplier applied when both `dx !== 0` and `dy !== 0`. */
export const DIAGONAL_TERRAIN_STEP_MULTIPLIER = 1.4;

/** Baseline `TileDefinition.movementCost` integer corresponding to `1.0x` movement cost. */
const NORMAL_TILE_REGISTRY_COST = 100;

/** Single evaluated step inside a {@link TerrainCostAccumulator}. */
export interface TerrainStepCostEntry {
  readonly coord: VoxelCoord;
  readonly cost: number;
  readonly passability: TilePassabilityTier;
}

/** Immutable cumulative terrain cost ledger tracking movement budget consumption along a route. */
export interface TerrainCostAccumulator {
  readonly budget: number;
  readonly totalCost: number;
  readonly remainingBudget: number;
  readonly stepsTaken: number;
  readonly exhausted: boolean;
  readonly stepCosts: ReadonlyArray<TerrainStepCostEntry>;
}

/** Result of evaluating a single tile's effective movement cost for an entity or movement profile. */
export interface TileMovementCostResult {
  readonly traversable: boolean;
  readonly cost: number;
  readonly passability: TilePassabilityTier;
}

/** Optional flags customizing single-tile movement cost evaluation. */
export interface EvaluateTileMovementCostOptions {
  readonly isDiagonal?: boolean | undefined;
}

function resolveCrossingCostMultiplier(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z: number
): number | undefined {
  const entities = getEntitiesAtPosition(state, x, y, z);
  for (const eid of entities) {
    const crossing = getComponent(state, eid, ComponentType.Crossing) as CrossingComponent | undefined;
    if (!crossing) continue;
    if (crossing.traversalCost !== undefined && Number.isFinite(crossing.traversalCost) && crossing.traversalCost > 0) {
      return crossing.traversalCost > 10 ? crossing.traversalCost / NORMAL_TILE_REGISTRY_COST : crossing.traversalCost;
    }
    return crossing.crossingKind === 'bridge' ? 1 : 2;
  }
  return undefined;
}

/**
 * Evaluates the effective movement cost for entering tile `(x, y, z)` under an entity's active
 * `MovementModes`, accounting for `TileDefinition.movementCost`, difficult terrain, cellular fluid wading,
 * and placed `CrossingComponent.traversalCost`.
 *
 * @param state Current readonly GameState.
 * @param entityId Optional moving entity ID (used to resolve `MovementModes` when `movementModes` is omitted).
 * @param x Target X coordinate.
 * @param y Target Y coordinate.
 * @param z Target Z coordinate (defaults to `0`).
 * @param movementModes Optional explicit `MovementModes` override.
 * @param options Optional diagonal-step flag.
 * @returns Structured {@link TileMovementCostResult}.
 */
export function evaluateTileMovementCost(
  state: Readonly<GameState>,
  entityId: EntityId | undefined,
  x: number,
  y: number,
  z = 0,
  movementModes?: MovementModes | undefined,
  options?: EvaluateTileMovementCostOptions
): TileMovementCostResult {
  if (!isInMapBounds(state.map, x, y, z)) {
    return { traversable: false, cost: Infinity, passability: 'solid_obstacle' };
  }

  const modes =
    movementModes !== undefined
      ? movementModes
      : entityId !== undefined
        ? getEntityMovementModes(state as GameState, entityId)
        : undefined;
  const tileDef = getTileDefAt(state, x, y, z);
  const evalRes = evaluateTileTraversal(tileDef, modes, state, x, y, z);
  if (evalRes.passability !== 'unimpeded' && evalRes.passability !== 'difficult') {
    return { traversable: false, cost: Infinity, passability: evalRes.passability };
  }

  const canFly = modes?.fly !== undefined && modes.fly > 0;
  let multiplier = evalRes.moveCostMultiplier;

  if (!canFly) {
    const crossingMultiplier = resolveCrossingCostMultiplier(state, x, y, z);
    if (crossingMultiplier !== undefined && tileDef?.walkable !== true) {
      multiplier = crossingMultiplier;
    } else if (tileDef?.movementCost !== undefined && tileDef.movementCost > NORMAL_TILE_REGISTRY_COST) {
      multiplier = Math.max(multiplier, tileDef.movementCost / NORMAL_TILE_REGISTRY_COST);
    }
  }

  const baseStep = options?.isDiagonal === true ? DIAGONAL_TERRAIN_STEP_MULTIPLIER : NORMAL_TERRAIN_STEP_COST;
  const roundedCost = Math.round(baseStep * Math.max(0.25, multiplier) * 100) / 100;
  return {
    traversable: true,
    cost: roundedCost,
    passability: evalRes.passability
  };
}

/**
 * Creates an empty immutable {@link TerrainCostAccumulator} initialized with a movement budget.
 *
 * @param budget Available movement budget (defaults to `Infinity` for unbounded cost tallying).
 */
export function createTerrainCostAccumulator(budget: number = Infinity): TerrainCostAccumulator {
  const safeBudget = Number.isFinite(budget) ? Math.max(0, budget) : Infinity;
  return {
    budget: safeBudget,
    totalCost: 0,
    remainingBudget: safeBudget,
    stepsTaken: 0,
    exhausted: safeBudget <= 0,
    stepCosts: []
  };
}

/**
 * Appends a single step cost into a {@link TerrainCostAccumulator}, updating `totalCost`,
 * `remainingBudget`, `stepsTaken`, and `exhausted` immutably.
 */
export function accumulateStepTerrainCost(
  acc: TerrainCostAccumulator,
  coord: VoxelCoord,
  stepCost: number,
  passability: TilePassabilityTier = 'unimpeded'
): TerrainCostAccumulator {
  const safeCost = Number.isFinite(stepCost) ? Math.max(0, stepCost) : Infinity;
  const nextTotal = Math.round((acc.totalCost + safeCost) * 100) / 100;
  const remaining = Number.isFinite(acc.budget) ? Math.round((acc.budget - nextTotal) * 100) / 100 : Infinity;
  return {
    budget: acc.budget,
    totalCost: nextTotal,
    remainingBudget: remaining,
    stepsTaken: acc.stepsTaken + 1,
    exhausted: remaining <= 0,
    stepCosts: [...acc.stepCosts, { coord, cost: safeCost, passability }]
  };
}

/**
 * Evaluates and accumulates the cumulative terrain cost across an ordered sequence of 3D coordinates,
 * halting before exceeding `budget` (when finite) or hitting an untraversable tile.
 *
 * @param state Current readonly GameState.
 * @param entityId Optional moving entity ID.
 * @param route Ordered sequence of destination steps (excluding or including origin; consecutive deltas detect diagonals).
 * @param budget Optional movement budget (defaults to `Infinity`).
 * @param movementModes Optional explicit `MovementModes` override.
 * @returns Accumulated {@link TerrainCostAccumulator}.
 */
export function accumulateRouteTerrainCost(
  state: Readonly<GameState>,
  entityId: EntityId | undefined,
  route: ReadonlyArray<VoxelCoord>,
  budget: number = Infinity,
  movementModes?: MovementModes | undefined
): TerrainCostAccumulator {
  let acc = createTerrainCostAccumulator(budget);
  let prev: VoxelCoord | undefined;

  for (const step of route) {
    const isDiagonal = prev !== undefined && step.x !== prev.x && step.y !== prev.y;
    const stepEval = evaluateTileMovementCost(state, entityId, step.x, step.y, step.z, movementModes, { isDiagonal });
    if (!stepEval.traversable) {
      return { ...acc, exhausted: true };
    }
    if (Number.isFinite(acc.budget) && acc.totalCost + stepEval.cost > acc.budget + 1e-6) {
      return { ...acc, exhausted: true };
    }
    acc = accumulateStepTerrainCost(acc, step, stepEval.cost, stepEval.passability);
    prev = step;
  }

  return acc;
}
