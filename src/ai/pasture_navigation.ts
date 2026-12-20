import { getComponent } from '../core/ecs/ecs_core.ts';
import { rng } from '../core/rng.ts';
import { canActorPerformIntent, hasActorActedThisTurn } from '../systems/lifecycle.system.ts';
import type { PastureZone, VoxelCoord } from '../types/colony.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type HusbandryComponent,
  type PositionComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import { computeHpaStepForActor } from './pathfinding_hpa.ts';

const CARDINAL_AND_DIAGONAL_OFFSETS: ReadonlyArray<{ readonly dx: number; readonly dy: number }> = [
  { dx: 0, dy: -1 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 1, dy: 0 },
  { dx: -1, dy: -1 },
  { dx: 1, dy: -1 },
  { dx: -1, dy: 1 },
  { dx: 1, dy: 1 }
];

/**
 * Resolves an actor's assigned {@link PastureZone} in `state.currentAreaId` from `ControllerLink.assignedZoneId`
 * (or fallback `HusbandryComponent.pastureId`). Returns `undefined` when unassigned, in another area, or empty.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Assigned `PastureZone`, or `undefined`.
 */
export function resolveAssignedPastureForActor(
  state: Readonly<GameState>,
  entityId: EntityId
): PastureZone | undefined {
  const link = getComponent(state, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const husbandry = getComponent(state, entityId, ComponentType.Husbandry) as HusbandryComponent | undefined;
  const zoneId = link?.assignedZoneId ?? husbandry?.pastureId;
  if (zoneId === undefined) return undefined;

  const pasture = state.colonyState?.pastures[zoneId];
  if (!pasture || pasture.areaId !== state.currentAreaId || pasture.cells.length === 0) {
    return undefined;
  }
  return pasture;
}

/**
 * Checks whether `coord` falls inside `pasture.cells` on the same Z-slice (`z ?? 0`).
 *
 * @param coord Coordinate to test.
 * @param pasture Target PastureZone.
 * @returns `true` if `coord` is one of `pasture.cells`.
 */
export function isCoordInPasture(
  coord: Readonly<{ readonly x: number; readonly y: number; readonly z?: number | undefined }>,
  pasture: Readonly<PastureZone>
): boolean {
  const targetZ = coord.z ?? 0;
  return pasture.cells.some((c) => c.x === coord.x && c.y === coord.y && c.z === targetZ);
}

function findNearestPastureCell(pos: PositionComponent, pasture: Readonly<PastureZone>): VoxelCoord | undefined {
  const posZ = pos.z ?? 0;
  let bestCell: VoxelCoord | undefined;
  let bestScore = Infinity;

  for (const cell of pasture.cells) {
    const score = Math.max(Math.abs(cell.x - pos.x), Math.abs(cell.y - pos.y)) + Math.abs(cell.z - posZ) * 2;
    if (score < bestScore) {
      bestScore = score;
      bestCell = cell;
    }
  }
  return bestCell;
}

/**
 * Selects a pasture-bounded movement intent for an animal assigned to a `PastureZone`:
 * - If outside the pasture, computes a 3D HPA* step back toward the nearest pasture cell.
 * - If inside the pasture, picks a deterministic random adjacent tile that remains inside `pasture.cells`
 *   (or returns `null` to graze in place if no adjacent pasture tile is passable).
 *
 * @param state Current GameState.
 * @param entityId Pastured animal EntityId.
 * @returns Valid bounded `MoveIntent`, or `null`.
 */
export function selectPastureBoundedWanderIntent(state: GameState, entityId: EntityId): Intent | null {
  if (hasActorActedThisTurn(state, entityId)) return null;

  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  const pasture = resolveAssignedPastureForActor(state, entityId);
  if (!pos || !pasture) return null;

  const posZ = pos.z ?? 0;
  if (!isCoordInPasture(pos, pasture)) {
    const targetCell = findNearestPastureCell(pos, pasture);
    if (!targetCell) return null;
    const step = computeHpaStepForActor(state, entityId, { x: pos.x, y: pos.y, z: posZ }, targetCell, {
      stopAdjacent: false,
      avoidSteppingOnGoal: false,
      checkActorOccupancy: true
    });
    if (!step) return null;
    const returnIntent: Intent = {
      type: IntentType.Move,
      entityId,
      dx: step.dx,
      dy: step.dy,
      ...(step.dz !== undefined ? { dz: step.dz } : {})
    };
    return canActorPerformIntent(state, returnIntent) ? returnIntent : null;
  }

  const candidateMoves: Intent[] = [];
  for (const dir of CARDINAL_AND_DIAGONAL_OFFSETS) {
    const nx = pos.x + dir.dx;
    const ny = pos.y + dir.dy;
    if (!isCoordInPasture({ x: nx, y: ny, z: posZ }, pasture)) continue;
    const moveIntent: Intent = {
      type: IntentType.Move,
      entityId,
      dx: dir.dx,
      dy: dir.dy
    };
    if (canActorPerformIntent(state, moveIntent)) {
      candidateMoves.push(moveIntent);
    }
  }

  if (candidateMoves.length === 0) return null;
  return rng.getItem(candidateMoves) ?? null;
}
