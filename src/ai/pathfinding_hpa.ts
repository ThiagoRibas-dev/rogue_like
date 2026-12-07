import * as ROT from 'rot-js';
import { getComponent } from '../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import {
  canTraverseVerticalTiles,
  getMapZBounds,
  getTileDefAt,
  isInMapBounds,
  isMultiZMap
} from '../map/map_accessor.ts';
import { buildOrUpdateRegionGraph, getRegionKeyAt } from '../map/region_graph.ts';
import { evaluateTileMovementCost } from '../systems/movement_cost.ts';
import { evaluateTileTraversal, getEntityMovementModes } from '../systems/movement_displacement.ts';
import {
  getEntitySpatialProfile,
  isFootprintDiagonalBlockedByHardCorner,
  SIZE_DIFF_PASS_THROUGH_THRESHOLD
} from '../systems/movement_footprint.ts';
import type { VoxelCoord } from '../types/colony.types.ts';
import { ComponentType, type MovementModes, type PositionComponent } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { ActorSpatialProfile } from '../types/ruleset.types.ts';
import type { VoxelOffset } from '../utils/footprint_geometry.ts';
import { getBresenhamLine3D, packWorldCoord3D } from '../utils/grid.ts';
import { formatMovementModeSignature, lookupFlowFieldStep, resolveHpaIntermediateWaypoint } from './flow_field.ts';

/** Node search budget for bounded local 3D A* refinement toward a waypoint. */
const HPA_LOCAL_ASTAR_BUDGET = 900;

const GREEDY_STEP_OFFSETS: ReadonlyArray<{ readonly dx: number; readonly dy: number }> = [
  { dx: 0, dy: -1 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 1, dy: 0 },
  { dx: -1, dy: -1 },
  { dx: 1, dy: -1 },
  { dx: -1, dy: 1 },
  { dx: 1, dy: 1 }
];

const LOCAL_2D_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1]
];

/**
 * Computes a bounded 3D local A* step toward `(targetX, targetY, targetZ)`,
 * traversing stairs, ladders, and ramps natively across Z slices.
 */
export function computeBoundedAStar3DStep(
  state: Readonly<GameState>,
  fromX: number,
  fromY: number,
  fromZ: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  isPassable: (nx: number, ny: number, nz: number, prevX: number, prevY: number, prevZ: number) => boolean
): { readonly dx: number; readonly dy: number; readonly dz: number } | null {
  if (!isMultiZMap(state.map) && fromZ === targetZ) {
    const astar = new ROT.Path.AStar(
      targetX,
      targetY,
      (x: number, y: number): boolean => {
        if (x === fromX && y === fromY) return true;
        if (x === targetX && y === targetY) return true;
        return isPassable(x, y, fromZ, fromX, fromY, fromZ);
      },
      { topology: 8 }
    );
    const steps: Array<{ readonly x: number; readonly y: number }> = [];
    astar.compute(fromX, fromY, (x: number, y: number): void => {
      steps.push({ x, y });
    });
    if (steps.length >= 2) {
      const next = steps[1]!;
      if (isPassable(next.x, next.y, fromZ, fromX, fromY, fromZ)) {
        return { dx: next.x - fromX, dy: next.y - fromY, dz: 0 };
      }
    }
    return null;
  }

  const startKey = packWorldCoord3D(fromX, fromY, fromZ);
  const gScore = new Map<number, number>([[startKey, 0]]);
  const cameFrom = new Map<
    number,
    { readonly key: number; readonly x: number; readonly y: number; readonly z: number }
  >();
  const open: Array<{
    readonly key: number;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly f: number;
  }> = [
    {
      key: startKey,
      x: fromX,
      y: fromY,
      z: fromZ,
      f: Math.hypot(targetX - fromX, targetY - fromY, (targetZ - fromZ) * 2)
    }
  ];
  const closed = new Set<number>();
  let iterations = 0;

  while (open.length > 0 && iterations < HPA_LOCAL_ASTAR_BUDGET) {
    iterations++;
    open.sort((a, b) => a.f - b.f);
    const cur = open.shift()!;
    if (cur.x === targetX && cur.y === targetY && cur.z === targetZ) {
      let traceKey = cur.key;
      let nextCoord: { readonly x: number; readonly y: number; readonly z: number } = {
        x: cur.x,
        y: cur.y,
        z: cur.z
      };
      while (cameFrom.has(traceKey)) {
        const parent = cameFrom.get(traceKey)!;
        if (parent.key === startKey) {
          return { dx: nextCoord.x - fromX, dy: nextCoord.y - fromY, dz: nextCoord.z - fromZ };
        }
        traceKey = parent.key;
        nextCoord = { x: parent.x, y: parent.y, z: parent.z };
      }
      return null;
    }

    if (closed.has(cur.key)) continue;
    closed.add(cur.key);

    const curG = gScore.get(cur.key) ?? Infinity;
    const candidates: Array<{ readonly x: number; readonly y: number; readonly z: number; readonly cost: number }> = [];

    for (const [dx, dy] of LOCAL_2D_OFFSETS) {
      candidates.push({ x: cur.x + dx, y: cur.y + dy, z: cur.z, cost: dx !== 0 && dy !== 0 ? 1.4 : 1 });
    }
    const curDef = getTileDefAt(state, cur.x, cur.y, cur.z);
    for (const dz of [-1, 1] as const) {
      const nz = cur.z + dz;
      if (isInMapBounds(state.map, cur.x, cur.y, nz)) {
        const nDef = getTileDefAt(state, cur.x, cur.y, nz);
        if (curDef?.verticalLink !== undefined || nDef?.verticalLink !== undefined || nDef?.isClimbable === true) {
          candidates.push({ x: cur.x, y: cur.y, z: nz, cost: 1 });
        }
      }
      for (const [dx, dy] of LOCAL_2D_OFFSETS) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (!isInMapBounds(state.map, nx, ny, nz)) continue;
        const nDef = getTileDefAt(state, nx, ny, nz);
        if (curDef?.verticalLink === 'ramp' || nDef?.verticalLink === 'ramp') {
          candidates.push({ x: nx, y: ny, z: nz, cost: 1.4 });
        }
      }
    }

    for (const cand of candidates) {
      const nKey = packWorldCoord3D(cand.x, cand.y, cand.z);
      if (closed.has(nKey)) continue;
      const isGoal = cand.x === targetX && cand.y === targetY && cand.z === targetZ;
      if (!isGoal && !isPassable(cand.x, cand.y, cand.z, cur.x, cur.y, cur.z)) continue;
      const nextG = curG + cand.cost;
      if (nextG < (gScore.get(nKey) ?? Infinity)) {
        gScore.set(nKey, nextG);
        cameFrom.set(nKey, { key: cur.key, x: cur.x, y: cur.y, z: cur.z });
        open.push({
          key: nKey,
          x: cand.x,
          y: cand.y,
          z: cand.z,
          f: nextG + Math.hypot(targetX - cand.x, targetY - cand.y, (targetZ - cand.z) * 2)
        });
      }
    }
  }

  return null;
}

/**
 * Resolves the optimal next 3D step `{ dx, dy, dz }` toward `(goalX, goalY, goalZ)` using:
 * 1. Shared 3D Dijkstra Flow Field lookup within radius,
 * 2. HPA* abstract region portal routing across clusters and Z strata,
 * 3. Bounded local A* refinement.
 */
export function computeHierarchicalNextStep(
  state: Readonly<GameState>,
  fromX: number,
  fromY: number,
  fromZ: number,
  goalX: number,
  goalY: number,
  goalZ: number,
  isPassable: (nx: number, ny: number, nz: number, prevX: number, prevY: number, prevZ: number) => boolean,
  movementModes?: MovementModes | undefined
): { readonly dx: number; readonly dy: number; readonly dz: number } | null {
  const flowStep = lookupFlowFieldStep(
    state,
    fromX,
    fromY,
    fromZ,
    goalX,
    goalY,
    goalZ,
    (nx, ny, nz) => isPassable(nx, ny, nz, fromX, fromY, fromZ),
    movementModes
  );
  if (flowStep) {
    return flowStep;
  }

  const graph = buildOrUpdateRegionGraph(state);
  const startReg = getRegionKeyAt(graph, fromX, fromY, fromZ);
  const goalReg = getRegionKeyAt(graph, goalX, goalY, goalZ);

  if (startReg && goalReg && startReg !== goalReg) {
    const waypoint = resolveHpaIntermediateWaypoint(state, fromX, fromY, fromZ, goalX, goalY, goalZ);
    if (waypoint) {
      const hpaLocal = computeBoundedAStar3DStep(
        state,
        fromX,
        fromY,
        fromZ,
        waypoint.x,
        waypoint.y,
        waypoint.z,
        isPassable
      );
      if (hpaLocal) return hpaLocal;
    }
  }

  return computeBoundedAStar3DStep(state, fromX, fromY, fromZ, goalX, goalY, goalZ, isPassable);
}

/** Options configuring actor-aware 3D HPA* step computation. */
export interface ActorHpaStepOptions {
  readonly stopAdjacent?: boolean | undefined;
  readonly checkActorOccupancy?: boolean | undefined;
  readonly avoidSteppingOnGoal?: boolean | undefined;
}

function getCachedProfile(
  state: Readonly<GameState>,
  entityId: EntityId,
  cache: Map<EntityId, ActorSpatialProfile>
): ActorSpatialProfile {
  const existing = cache.get(entityId);
  if (existing) return existing;
  const resolved = getEntitySpatialProfile(state as GameState, entityId);
  cache.set(entityId, resolved);
  return resolved;
}

function isStepBlockedByOtherActor(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z: number,
  selfId: EntityId,
  selfProfile: ActorSpatialProfile,
  profileCache: Map<EntityId, ActorSpatialProfile>
): boolean {
  const entitiesAtTile = getEntitiesAtPosition(state, x, y, z);
  if (entitiesAtTile.length === 0) return false;
  for (const id of entitiesAtTile) {
    if (id === selfId) continue;
    const hasFighter = getComponent(state, id, ComponentType.Fighter) !== undefined;
    const hasActor = getComponent(state, id, ComponentType.Actor) !== undefined;
    if (!hasFighter && !hasActor) continue;
    const otherProfile = getCachedProfile(state, id, profileCache);
    if (otherProfile.isCompletelyFillingSpace) return true;
    const sizeDiff = Math.abs(selfProfile.sizeRankIndex - otherProfile.sizeRankIndex);
    const canMovePast =
      otherProfile.isHelpless || selfProfile.canShareTile || sizeDiff >= SIZE_DIFF_PASS_THROUGH_THRESHOLD;
    if (!canMovePast) return true;
  }
  return false;
}

function isActorStepPassable(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z: number,
  prevX: number,
  prevY: number,
  prevZ: number,
  entityId: EntityId,
  goal: VoxelCoord,
  movementModes: MovementModes | undefined,
  selfProfile: ActorSpatialProfile,
  profileCache: Map<EntityId, ActorSpatialProfile>,
  stopAdjacent: boolean,
  checkActorOccupancy: boolean,
  minZ: number,
  maxZ: number,
  multiZ: boolean,
  footprintCells?: ReadonlyArray<VoxelOffset> | undefined
): boolean {
  if (!isInMapBounds(state.map, x, y, z)) return false;
  if (multiZ && (z < minZ || z > maxZ)) return false;

  if (z !== prevZ) {
    const canFly = movementModes?.fly !== undefined && movementModes.fly > 0;
    const fromDef = getTileDefAt(state, prevX, prevY, prevZ);
    const toDef = getTileDefAt(state, x, y, z);
    const flyOpenAir = canFly && (fromDef?.isOpenAir === true || toDef?.isOpenAir === true);
    if (!flyOpenAir && !canTraverseVerticalTiles(fromDef, toDef, z - prevZ)) return false;
    if (checkActorOccupancy && isStepBlockedByOtherActor(state, x, y, z, entityId, selfProfile, profileCache)) {
      return false;
    }
    return true;
  }

  const baseW = selfProfile.baseWidth;
  const baseH = selfProfile.baseHeight;
  if (
    !selfProfile.isIncorporeal &&
    isFootprintDiagonalBlockedByHardCorner(state as GameState, prevX, prevY, baseW, baseH, x - prevX, y - prevY, z)
  ) {
    return false;
  }

  if (stopAdjacent && x === goal.x && y === goal.y && z === goal.z) {
    return true;
  }

  if (footprintCells !== undefined && footprintCells.length > 0) {
    for (const cell of footprintCells) {
      const tx = x + cell.dx;
      const ty = y + cell.dy;
      const tz = z + (cell.dz ?? 0);
      if (!isInMapBounds(state.map, tx, ty, tz)) return false;
      const tileDef = getTileDefAt(state, tx, ty, tz);
      if (!tileDef) return false;
      const traversal = evaluateTileTraversal(tileDef, movementModes, state, tx, ty, tz);
      if (traversal.passability !== 'unimpeded' && traversal.passability !== 'difficult') return false;
      if (checkActorOccupancy && isStepBlockedByOtherActor(state, tx, ty, tz, entityId, selfProfile, profileCache)) {
        return false;
      }
    }
    return true;
  }

  const minW = baseW >= 2 ? Math.ceil(baseW / 2) : baseW;
  const minH = baseH >= 2 ? Math.ceil(baseH / 2) : baseH;
  for (let dy = 0; dy < minH; dy++) {
    for (let dx = 0; dx < minW; dx++) {
      const tx = x + dx;
      const ty = y + dy;
      if (!isInMapBounds(state.map, tx, ty, z)) return false;
      const tileDef = getTileDefAt(state, tx, ty, z);
      if (!tileDef) return false;
      const traversal = evaluateTileTraversal(tileDef, movementModes, state, tx, ty, z);
      if (traversal.passability !== 'unimpeded' && traversal.passability !== 'difficult') return false;
      if (checkActorOccupancy && isStepBlockedByOtherActor(state, tx, ty, z, entityId, selfProfile, profileCache)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Single-point-of-contact 3D HPA* actor navigation resolver shared across follow, labor,
 * routine, and acoustic investigation behaviors.
 *
 * @param state Current GameState.
 * @param entityId Moving actor EntityId.
 * @param from Origin 3D voxel coordinate.
 * @param goal Destination 3D voxel coordinate.
 * @param options Optional adjacency and actor-occupancy settings.
 * @returns Relative `{ dx, dy, dz? }` step, or `null` if arrived or unreachable.
 */
export function computeHpaStepForActor(
  state: Readonly<GameState>,
  entityId: EntityId,
  from: VoxelCoord,
  goal: VoxelCoord,
  options?: ActorHpaStepOptions
): { readonly dx: number; readonly dy: number; readonly dz?: number | undefined } | null {
  const stopAdjacent = options?.stopAdjacent ?? false;
  const checkActorOccupancy = options?.checkActorOccupancy ?? true;
  const avoidSteppingOnGoal = options?.avoidSteppingOnGoal ?? stopAdjacent;

  const cheb = Math.max(Math.abs(from.x - goal.x), Math.abs(from.y - goal.y));
  if (stopAdjacent && cheb <= 1 && from.z === goal.z) return null;
  if (!stopAdjacent && from.x === goal.x && from.y === goal.y && from.z === goal.z) return null;

  const movementModes = getEntityMovementModes(state as GameState, entityId);
  const profileCache = new Map<EntityId, ActorSpatialProfile>();
  const selfProfile = getCachedProfile(state, entityId, profileCache);
  const posComp = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  const { minZ, maxZ } = getMapZBounds(state.map);
  const multiZ = isMultiZMap(state.map);

  const isPassable = (nx: number, ny: number, nz: number, px: number, py: number, pz: number): boolean =>
    isActorStepPassable(
      state,
      nx,
      ny,
      nz,
      px,
      py,
      pz,
      entityId,
      goal,
      movementModes,
      selfProfile,
      profileCache,
      stopAdjacent,
      checkActorOccupancy,
      minZ,
      maxZ,
      multiZ,
      posComp?.footprintCells
    );

  const step = computeHierarchicalNextStep(
    state,
    from.x,
    from.y,
    from.z,
    goal.x,
    goal.y,
    goal.z,
    isPassable,
    movementModes
  );
  if (step && (step.dx !== 0 || step.dy !== 0 || step.dz !== 0)) {
    const nx = from.x + step.dx;
    const ny = from.y + step.dy;
    const nz = from.z + step.dz;
    if (!(avoidSteppingOnGoal && nx === goal.x && ny === goal.y && nz === goal.z)) {
      return {
        dx: step.dx,
        dy: step.dy,
        ...(step.dz !== 0 ? { dz: step.dz } : {})
      };
    }
  }

  const rankedCandidates = GREEDY_STEP_OFFSETS.map((offset) => {
    const nx = from.x + offset.dx;
    const ny = from.y + offset.dy;
    const distSq = (goal.x - nx) ** 2 + (goal.y - ny) ** 2;
    return { dx: offset.dx, dy: offset.dy, nx, ny, distSq };
  }).sort((a, b) => a.distSq - b.distSq);

  const currentDistSq = (goal.x - from.x) ** 2 + (goal.y - from.y) ** 2;
  for (const cand of rankedCandidates) {
    if (cand.distSq >= currentDistSq) continue;
    if (avoidSteppingOnGoal && cand.nx === goal.x && cand.ny === goal.y && from.z === goal.z) continue;
    if (isPassable(cand.nx, cand.ny, from.z, from.x, from.y, from.z)) {
      return { dx: cand.dx, dy: cand.dy };
    }
  }

  return null;
}

/** Complete cost-accounted, optionally smoothed 3D route returned by {@link planPath3D}. */
export interface PlannedPath3D {
  readonly pathId: string;
  readonly areaId: string;
  readonly mapMutationEpoch: number;
  readonly steps: ReadonlyArray<VoxelCoord>;
  readonly stepCosts: ReadonlyArray<number>;
  readonly totalCost: number;
  readonly smoothed: boolean;
  readonly reachable: boolean;
  readonly movementModeKey: string;
}

/** Configuration options for {@link planPath3D}. */
export interface PlanPath3DOptions {
  readonly maxExpansions?: number | undefined;
  readonly smooth?: boolean | undefined;
  readonly movementBudget?: number | undefined;
  readonly allowPartial?: boolean | undefined;
  readonly stopAdjacent?: boolean | undefined;
  readonly checkActorOccupancy?: boolean | undefined;
  readonly movementModes?: MovementModes | undefined;
}

/**
 * Applies footprint-safe geometric line-of-sight string-pulling over a raw step path.
 * Only collapses intermediate zig-zag cells when every consecutive voxel step along the straight
 * 3D Bresenham segment passes `isPassable` (protecting rectangular & non-rectangular footprints
 * and hard-corner diagonals) without raising total terrain cost.
 */
export function smoothPathForFootprint(
  state: Readonly<GameState>,
  rawSteps: ReadonlyArray<VoxelCoord>,
  isPassable: (nx: number, ny: number, nz: number, prevX: number, prevY: number, prevZ: number) => boolean,
  movementModes?: MovementModes | undefined
): ReadonlyArray<VoxelCoord> {
  if (rawSteps.length <= 2) return rawSteps;
  const smoothed: VoxelCoord[] = [rawSteps[0]!];
  let anchorIdx = 0;

  while (anchorIdx < rawSteps.length - 1) {
    const anchor = rawSteps[anchorIdx]!;
    let bestJumpIdx = anchorIdx + 1;
    let bestSegment: ReadonlyArray<VoxelCoord> = [rawSteps[anchorIdx + 1]!];

    for (let targetIdx = rawSteps.length - 1; targetIdx > anchorIdx + 1; targetIdx--) {
      const target = rawSteps[targetIdx]!;
      if (target.z !== anchor.z) continue;
      const line = getBresenhamLine3D(anchor.x, anchor.y, anchor.z, target.x, target.y, target.z);
      if (line.length <= 1) continue;

      let lineValid = true;
      let lineCost = 0;
      for (let k = 1; k < line.length; k++) {
        const prev = line[k - 1]!;
        const curr = line[k]!;
        if (Math.abs(curr.x - prev.x) > 1 || Math.abs(curr.y - prev.y) > 1 || curr.z !== prev.z) {
          lineValid = false;
          break;
        }
        if (!isPassable(curr.x, curr.y, curr.z, prev.x, prev.y, prev.z)) {
          lineValid = false;
          break;
        }
        const costEval = evaluateTileMovementCost(state, undefined, curr.x, curr.y, curr.z, movementModes, {
          isDiagonal: curr.x !== prev.x && curr.y !== prev.y
        });
        if (!costEval.traversable) {
          lineValid = false;
          break;
        }
        lineCost += costEval.cost;
      }
      if (!lineValid) continue;

      let originalCost = 0;
      for (let k = anchorIdx + 1; k <= targetIdx; k++) {
        const prev = rawSteps[k - 1]!;
        const curr = rawSteps[k]!;
        const cEval = evaluateTileMovementCost(state, undefined, curr.x, curr.y, curr.z, movementModes, {
          isDiagonal: curr.x !== prev.x && curr.y !== prev.y
        });
        originalCost += cEval.traversable ? cEval.cost : 1;
      }

      if (lineCost <= originalCost + 1e-6) {
        bestJumpIdx = targetIdx;
        bestSegment = line.slice(1);
        break;
      }
    }

    for (const segCell of bestSegment) {
      smoothed.push(segCell);
    }
    anchorIdx = bestJumpIdx;
  }

  return smoothed;
}

/**
 * Plans a full cost-weighted, footprint-safe 3D route from an actor's live `PositionComponent`
 * to `goal`, returning exact per-step terrain costs, total cost, deterministic `pathId`,
 * optional line-of-sight smoothing, and optional movement-budget truncation.
 */
export function planPath3D(
  state: Readonly<GameState>,
  entityId: EntityId,
  goal: VoxelCoord,
  options?: PlanPath3DOptions
): PlannedPath3D {
  const mapEpoch = state.map.mapMutationEpoch ?? 0;
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  const movementModes = options?.movementModes ?? getEntityMovementModes(state as GameState, entityId);
  const movementModeKey = formatMovementModeSignature(movementModes);

  if (!pos) {
    return {
      pathId: `${state.currentAreaId}:${entityId}:missing->${goal.x},${goal.y},${goal.z}:e${mapEpoch}:m${movementModeKey}`,
      areaId: state.currentAreaId,
      mapMutationEpoch: mapEpoch,
      steps: [],
      stepCosts: [],
      totalCost: 0,
      smoothed: false,
      reachable: false,
      movementModeKey
    };
  }

  const from: VoxelCoord = { x: pos.x, y: pos.y, z: pos.z ?? 0 };
  const pathId = `${state.currentAreaId}:${entityId}:${from.x},${from.y},${from.z}->${goal.x},${goal.y},${goal.z}:e${mapEpoch}:m${movementModeKey}`;
  const stopAdjacent = options?.stopAdjacent ?? false;
  const checkActorOccupancy = options?.checkActorOccupancy ?? true;
  const maxExpansions = Math.max(16, options?.maxExpansions ?? HPA_LOCAL_ASTAR_BUDGET);
  const shouldSmooth = options?.smooth ?? true;

  const isGoalReached = (coord: VoxelCoord): boolean => {
    if (stopAdjacent) {
      return coord.z === goal.z && Math.max(Math.abs(coord.x - goal.x), Math.abs(coord.y - goal.y)) <= 1;
    }
    return coord.x === goal.x && coord.y === goal.y && coord.z === goal.z;
  };

  if (isGoalReached(from)) {
    return {
      pathId,
      areaId: state.currentAreaId,
      mapMutationEpoch: mapEpoch,
      steps: [],
      stepCosts: [],
      totalCost: 0,
      smoothed: false,
      reachable: true,
      movementModeKey
    };
  }

  const profileCache = new Map<EntityId, ActorSpatialProfile>();
  const selfProfile = getCachedProfile(state, entityId, profileCache);
  const { minZ, maxZ } = getMapZBounds(state.map);
  const multiZ = isMultiZMap(state.map);

  const isPassable = (nx: number, ny: number, nz: number, px: number, py: number, pz: number): boolean =>
    isActorStepPassable(
      state,
      nx,
      ny,
      nz,
      px,
      py,
      pz,
      entityId,
      goal,
      movementModes,
      selfProfile,
      profileCache,
      stopAdjacent,
      checkActorOccupancy,
      minZ,
      maxZ,
      multiZ,
      pos.footprintCells
    );

  const startKey = packWorldCoord3D(from.x, from.y, from.z);
  const gScore = new Map<number, number>([[startKey, 0]]);
  const cameFrom = new Map<number, { readonly key: number; readonly coord: VoxelCoord }>();
  const coordByKey = new Map<number, VoxelCoord>([[startKey, from]]);
  const heuristic = (c: VoxelCoord): number => Math.hypot(goal.x - c.x, goal.y - c.y, (goal.z - c.z) * 2);

  const open: Array<{ readonly key: number; readonly coord: VoxelCoord; readonly f: number }> = [
    { key: startKey, coord: from, f: heuristic(from) }
  ];
  const closed = new Set<number>();

  let goalReachedKey: number | undefined;
  let closestKey = startKey;
  let closestH = heuristic(from);
  let expansions = 0;

  while (open.length > 0 && expansions < maxExpansions) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i]!.f < open[bestIdx]!.f) bestIdx = i;
    }
    const cur = open[bestIdx]!;
    open[bestIdx] = open[open.length - 1]!;
    open.pop();

    if (closed.has(cur.key)) continue;
    closed.add(cur.key);
    expansions += 1;

    const h = heuristic(cur.coord);
    if (h < closestH) {
      closestH = h;
      closestKey = cur.key;
    }

    if (isGoalReached(cur.coord)) {
      goalReachedKey = cur.key;
      break;
    }

    const curG = gScore.get(cur.key) ?? Infinity;
    const neighbors: Array<{ readonly coord: VoxelCoord; readonly isDiagonal: boolean }> = [];

    for (const [dx, dy] of LOCAL_2D_OFFSETS) {
      neighbors.push({
        coord: { x: cur.coord.x + dx, y: cur.coord.y + dy, z: cur.coord.z },
        isDiagonal: dx !== 0 && dy !== 0
      });
    }

    if (multiZ) {
      const curDef = getTileDefAt(state, cur.coord.x, cur.coord.y, cur.coord.z);
      const canFly = movementModes?.fly !== undefined && movementModes.fly > 0;
      for (const dz of [-1, 1] as const) {
        const nz = cur.coord.z + dz;
        if (nz < minZ || nz > maxZ) continue;
        if (isInMapBounds(state.map, cur.coord.x, cur.coord.y, nz)) {
          const nDef = getTileDefAt(state, cur.coord.x, cur.coord.y, nz);
          if (
            canFly ||
            curDef?.verticalLink !== undefined ||
            nDef?.verticalLink !== undefined ||
            nDef?.isClimbable === true
          ) {
            neighbors.push({ coord: { x: cur.coord.x, y: cur.coord.y, z: nz }, isDiagonal: false });
          }
        }
        for (const [dx, dy] of LOCAL_2D_OFFSETS) {
          const nx = cur.coord.x + dx;
          const ny = cur.coord.y + dy;
          if (!isInMapBounds(state.map, nx, ny, nz)) continue;
          const nDef = getTileDefAt(state, nx, ny, nz);
          if (curDef?.verticalLink === 'ramp' || nDef?.verticalLink === 'ramp') {
            neighbors.push({ coord: { x: nx, y: ny, z: nz }, isDiagonal: true });
          }
        }
      }
    }

    for (const neighbor of neighbors) {
      const { coord, isDiagonal } = neighbor;
      if (!isInMapBounds(state.map, coord.x, coord.y, coord.z)) continue;
      const nKey = packWorldCoord3D(coord.x, coord.y, coord.z);
      if (closed.has(nKey)) continue;
      if (!isPassable(coord.x, coord.y, coord.z, cur.coord.x, cur.coord.y, cur.coord.z)) continue;

      const stepEval = evaluateTileMovementCost(state, entityId, coord.x, coord.y, coord.z, movementModes, {
        isDiagonal
      });
      const stepCost = stepEval.traversable ? stepEval.cost : isDiagonal ? 1.4 : 1;
      const nextG = curG + stepCost;
      if (nextG < (gScore.get(nKey) ?? Infinity)) {
        gScore.set(nKey, nextG);
        cameFrom.set(nKey, { key: cur.key, coord: cur.coord });
        coordByKey.set(nKey, coord);
        open.push({ key: nKey, coord, f: nextG + heuristic(coord) });
      }
    }
  }

  const reachable = goalReachedKey !== undefined;
  const endKey = reachable ? goalReachedKey : options?.allowPartial === true ? closestKey : undefined;
  if (endKey === undefined || endKey === startKey) {
    return {
      pathId,
      areaId: state.currentAreaId,
      mapMutationEpoch: mapEpoch,
      steps: [],
      stepCosts: [],
      totalCost: 0,
      smoothed: false,
      reachable,
      movementModeKey
    };
  }

  const fullChain: VoxelCoord[] = [];
  let traceKey: number | undefined = endKey;
  while (traceKey !== undefined) {
    const c = coordByKey.get(traceKey);
    if (c) fullChain.push(c);
    if (traceKey === startKey) break;
    traceKey = cameFrom.get(traceKey)?.key;
  }
  fullChain.reverse();

  const finalChain = shouldSmooth ? smoothPathForFootprint(state, fullChain, isPassable, movementModes) : fullChain;
  const smoothedApplied = shouldSmooth && finalChain.length < fullChain.length;

  const steps: VoxelCoord[] = [];
  const stepCosts: number[] = [];
  let totalCost = 0;
  const budget = options?.movementBudget ?? Infinity;

  for (let i = 1; i < finalChain.length; i++) {
    const prev = finalChain[i - 1]!;
    const curr = finalChain[i]!;
    const stepEval = evaluateTileMovementCost(state, entityId, curr.x, curr.y, curr.z, movementModes, {
      isDiagonal: curr.x !== prev.x && curr.y !== prev.y
    });
    const cost = stepEval.traversable ? stepEval.cost : curr.x !== prev.x && curr.y !== prev.y ? 1.4 : 1;
    if (Number.isFinite(budget) && totalCost + cost > budget + 1e-6) {
      break;
    }
    steps.push(curr);
    stepCosts.push(cost);
    totalCost = Math.round((totalCost + cost) * 100) / 100;
  }

  return {
    pathId,
    areaId: state.currentAreaId,
    mapMutationEpoch: mapEpoch,
    steps,
    stepCosts,
    totalCost,
    smoothed: smoothedApplied,
    reachable,
    movementModeKey
  };
}
