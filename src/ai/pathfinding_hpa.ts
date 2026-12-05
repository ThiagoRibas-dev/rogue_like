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
import { evaluateTileTraversal, getEntityMovementModes } from '../systems/movement_displacement.ts';
import {
  getEntitySpatialProfile,
  isFootprintDiagonalBlockedByHardCorner,
  SIZE_DIFF_PASS_THROUGH_THRESHOLD
} from '../systems/movement_footprint.ts';
import type { VoxelCoord } from '../types/colony.types.ts';
import { ComponentType, type MovementModes } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { ActorSpatialProfile } from '../types/ruleset.types.ts';
import { packWorldCoord3D } from '../utils/grid.ts';
import { lookupFlowFieldStep, resolveHpaIntermediateWaypoint } from './flow_field.ts';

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
  isPassable: (nx: number, ny: number, nz: number, prevX: number, prevY: number, prevZ: number) => boolean
): { readonly dx: number; readonly dy: number; readonly dz: number } | null {
  const flowStep = lookupFlowFieldStep(state, fromX, fromY, fromZ, goalX, goalY, goalZ, (nx, ny, nz) =>
    isPassable(nx, ny, nz, fromX, fromY, fromZ)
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
  multiZ: boolean
): boolean {
  if (!isInMapBounds(state.map, x, y, z)) return false;
  if (multiZ && (z < minZ || z > maxZ)) return false;

  if (z !== prevZ) {
    const fromDef = getTileDefAt(state, prevX, prevY, prevZ);
    const toDef = getTileDefAt(state, x, y, z);
    if (!canTraverseVerticalTiles(fromDef, toDef, z - prevZ)) return false;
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
      multiZ
    );

  const step = computeHierarchicalNextStep(state, from.x, from.y, from.z, goal.x, goal.y, goal.z, isPassable);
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
