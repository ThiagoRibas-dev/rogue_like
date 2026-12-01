import {
  DEFAULT_PRIVACY_MAX_WITNESS_DISTANCE_TILES,
  RELAXED_PRIVACY_UNBOUNDED_WITNESS_RADIUS_TILES
} from '../../constants/social.constants.ts';
import { getComponent } from '../../core/ecs.ts';
import { has3DLineOfSight } from '../../map/fov_3d.ts';
import type { LifeSimPrivacyMode } from '../../types/campaign/meta.ts';
import { ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { RoomBounds } from '../../types/encounter.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { shouldSkipTurn } from '../status-effect.system.ts';

/** 3D grid coordinate evaluated for spatial privacy. */
export interface PrivacyCoordinate {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
}

/** Optional tuning parameters for `evaluateLocationPrivacy` and `isPrivateLocation`. */
export interface PrivacyCheckOptions {
  readonly maxWitnessDistanceTiles?: number | undefined;
  readonly requireEnclosedRoom?: boolean | undefined;
  readonly privacyModeOverride?: LifeSimPrivacyMode | undefined;
}

/** Detailed spatial privacy evaluation result including any observing witnesses and room enclosure status. */
export interface PrivacyEvaluationResult {
  readonly isPrivate: boolean;
  readonly witnessIds: ReadonlyArray<EntityId>;
  readonly inEnclosedRoom: boolean;
  readonly reason?: string | undefined;
}

function isCoordInsideRoom(room: Readonly<RoomBounds>, x: number, y: number): boolean {
  if (room.exactTiles && room.exactTiles.length > 0) {
    return room.exactTiles.includes(`${x},${y}`);
  }
  return x >= room.left && x <= room.right && y >= room.top && y <= room.bottom;
}

function findEnclosingRoom(rooms: ReadonlyArray<RoomBounds>, x: number, y: number): RoomBounds | undefined {
  for (const room of rooms) {
    if (isCoordInsideRoom(room, x, y)) {
      return room;
    }
  }
  return undefined;
}

function chebyshevDistance3D(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  return Math.max(Math.abs(x0 - x1), Math.abs(y0 - y1), Math.abs(z0 - z1));
}

function resolveAreaStateView(state: Readonly<GameState>, areaId: string): Readonly<GameState> {
  if (areaId === state.currentAreaId) {
    return state;
  }
  const dormant = state.areas.get(areaId);
  if (!dormant) {
    return state;
  }
  return {
    ...state,
    currentAreaId: areaId,
    map: dormant.map,
    entities: dormant.entities,
    components: dormant.components,
    activeRooms: dormant.rooms ?? []
  };
}

/**
 * Evaluates whether `coord` in `areaId` is private for `participantIds` according to the campaign's
 * `rules.lifeSim.privacyMode` (`'strict_spatial_los' | 'relaxed_room' | 'unrestricted'`), checking
 * enclosing room bounds and 3D Line of Sight (`has3DLineOfSight`) for any living, conscious non-participant witnesses.
 *
 * @param state Current readonly GameState.
 * @param areaId Area identifier being checked.
 * @param coord Target coordinate `{ x, y, z? }`.
 * @param participantIds Actors participating in the private interaction (excluded from witness checks).
 * @param options Optional witness radius, enclosed-room requirement, or privacy mode override.
 * @returns Full `PrivacyEvaluationResult`.
 */
export function evaluateLocationPrivacy(
  state: Readonly<GameState>,
  areaId: string,
  coord: Readonly<PrivacyCoordinate>,
  participantIds: ReadonlyArray<EntityId>,
  options?: Readonly<PrivacyCheckOptions>
): PrivacyEvaluationResult {
  const mode: LifeSimPrivacyMode =
    options?.privacyModeOverride ?? state.campaign?.rules?.lifeSim?.privacyMode ?? 'strict_spatial_los';
  const areaState = resolveAreaStateView(state, areaId);
  const enclosingRoom = findEnclosingRoom(areaState.activeRooms, coord.x, coord.y);
  const inEnclosedRoom = enclosingRoom !== undefined;

  if (mode === 'unrestricted') {
    return {
      isPrivate: true,
      witnessIds: [],
      inEnclosedRoom
    };
  }

  if (options?.requireEnclosedRoom && !inEnclosedRoom) {
    return {
      isPrivate: false,
      witnessIds: [],
      inEnclosedRoom: false,
      reason: 'Not inside an enclosed room or shelter.'
    };
  }

  const participantSet = new Set<EntityId>(participantIds);
  const maxDistance = options?.maxWitnessDistanceTiles ?? DEFAULT_PRIVACY_MAX_WITNESS_DISTANCE_TILES;
  const targetZ = coord.z ?? 0;
  const witnessIds: EntityId[] = [];

  for (const candidateId of areaState.entities) {
    if (participantSet.has(candidateId)) continue;
    const isActor =
      getComponent(areaState, candidateId, ComponentType.Actor) !== undefined ||
      getComponent(areaState, candidateId, ComponentType.Player) !== undefined;
    if (!isActor) continue;
    if (getComponent(areaState, candidateId, ComponentType.Death) !== undefined) continue;
    if (shouldSkipTurn(areaState as GameState, candidateId)) continue;

    const pos = getComponent(areaState, candidateId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;

    const candZ = pos.z ?? 0;
    const dist = chebyshevDistance3D(pos.x, pos.y, candZ, coord.x, coord.y, targetZ);
    if (dist > maxDistance) continue;

    if (mode === 'relaxed_room') {
      if (enclosingRoom !== undefined) {
        if (candZ === targetZ && isCoordInsideRoom(enclosingRoom, pos.x, pos.y)) {
          witnessIds.push(candidateId);
        }
      } else if (dist <= RELAXED_PRIVACY_UNBOUNDED_WITNESS_RADIUS_TILES) {
        witnessIds.push(candidateId);
      }
      continue;
    }

    if (has3DLineOfSight(areaState, pos.x, pos.y, candZ, coord.x, coord.y, targetZ)) {
      witnessIds.push(candidateId);
    }
  }

  if (witnessIds.length > 0) {
    return {
      isPrivate: false,
      witnessIds,
      inEnclosedRoom,
      reason: 'Observed by nearby witnesses.'
    };
  }

  return {
    isPrivate: true,
    witnessIds: [],
    inEnclosedRoom
  };
}

/**
 * Convenience boolean wrapper around {@link evaluateLocationPrivacy} returning true when `coord`
 * in `areaId` has no observing non-participant witnesses under the active `privacyMode`.
 *
 * @param state Current readonly GameState.
 * @param areaId Area identifier being checked.
 * @param coord Target coordinate `{ x, y, z? }`.
 * @param participantIds Actors participating in the interaction.
 * @param options Optional witness radius, enclosed-room requirement, or privacy mode override.
 * @returns True if the location is private for the participants.
 */
export function isPrivateLocation(
  state: Readonly<GameState>,
  areaId: string,
  coord: Readonly<PrivacyCoordinate>,
  participantIds: ReadonlyArray<EntityId>,
  options?: Readonly<PrivacyCheckOptions>
): boolean {
  return evaluateLocationPrivacy(state, areaId, coord, participantIds, options).isPrivate;
}
