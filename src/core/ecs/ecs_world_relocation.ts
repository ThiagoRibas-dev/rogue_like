import { type Component, ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { AreaData, EntityId, GameState } from '../../types/game-state.types.ts';
import type { ChunkedWorldGrid } from '../../types/world-chunk.types.ts';
import { assertNever } from '../../utils/assert.ts';
import {
  extractDormantChunkRecordFromGrid,
  insertDormantChunkRecordIntoGrid,
  scrubRemovedChildIdsFromComponents
} from './ecs_chunk_storage.ts';
import { collectOwnedEntityIds, partitionDormantChunkOwnedByFollowers } from './ecs_ownership.ts';
import { cloneSpatialIndex, patchSpatialIndexInPlace } from './ecs_spatial.ts';
import { locateEntityInWorld, type WorldEntityLocation, type WorldStorageBucket } from './ecs_world_storage.ts';

/** Position normalization strategy when relocating an entity onto the active area floor. */
export type RelocatePositionPolicy =
  | { readonly mode: 'place'; readonly x: number; readonly y: number; readonly z?: number | undefined }
  | { readonly mode: 'strip' }
  | { readonly mode: 'preserve' };

/** Options controlling cross-bucket relocation into the active floor. */
export interface RelocateEntityOptions {
  /** Position policy applied to spatial units (`rootId` + relocated actor followers). Non-spatial items never get placed on ground tiles. */
  readonly position: RelocatePositionPolicy;
  /** Pull owned items/equipment/shops/sockets (`default: true`). */
  readonly includeOwned?: boolean | undefined;
  /** Pull following `ControllerLinkComponent` companions in the source storage (`default: true`). */
  readonly includeFollowingCompanions?: boolean | undefined;
}

/** Result returned by {@link relocateEntityToActiveArea}. */
export interface RelocateEntityResult {
  readonly state: GameState;
  readonly relocated: boolean;
  readonly sourceBucket?: WorldStorageBucket | undefined;
  readonly sourceAreaId?: string | undefined;
  readonly relocatedEntityIds: ReadonlyArray<EntityId>;
  readonly blockedReason?:
    | 'not_found'
    | 'already_active'
    | 'owned_child_in_evicted_chunk'
    | 'split_owned_closure_blocked'
    | 'source_area_missing'
    | undefined;
}

function isSpatialUnit(eid: EntityId, rootId: EntityId, comps: Readonly<Record<string, Component>>): boolean {
  return (
    eid === rootId || comps[ComponentType.Actor] !== undefined || comps[ComponentType.ControllerLink] !== undefined
  );
}

function applyRelocatePositionPolicy(
  comps: Readonly<Record<string, Component>>,
  spatial: boolean,
  policy: RelocatePositionPolicy
): Readonly<Record<string, Component>> {
  const prevPos = comps[ComponentType.Position] as PositionComponent | undefined;
  if (!spatial) {
    if (policy.mode === 'preserve' || prevPos === undefined) return comps;
    const { [ComponentType.Position]: _stripped, ...rest } = comps;
    return rest;
  }
  switch (policy.mode) {
    case 'preserve':
      return comps;
    case 'strip': {
      if (prevPos === undefined) return comps;
      const { [ComponentType.Position]: _stripped, ...rest } = comps;
      return rest;
    }
    case 'place': {
      const z = policy.z ?? 0;
      const base = prevPos !== undefined ? (({ z: _oldZ, ...restPos }) => restPos)(prevPos) : undefined;
      const nextPos: PositionComponent = {
        ...(base ?? {}),
        type: ComponentType.Position,
        x: policy.x,
        y: policy.y,
        ...(z !== 0 ? { z } : {})
      };
      return { ...comps, [ComponentType.Position]: nextPos };
    }
    default:
      return assertNever(policy);
  }
}

function moveRecordsIntoActive(
  baseState: GameState,
  entries: ReadonlyArray<readonly [EntityId, Readonly<Record<string, Component>>]>,
  rootId: EntityId,
  policy: RelocatePositionPolicy,
  patchBase: (draft: {
    nextEntities: EntityId[];
    nextComponents: Map<EntityId, Readonly<Record<string, Component>>>;
    nextSpatialIndex: Map<string, ReadonlyArray<EntityId>>;
  }) => GameState
): { readonly nextState: GameState; readonly movedIds: ReadonlyArray<EntityId> } {
  const nextEntities = [...baseState.entities];
  const existingSet = new Set<EntityId>(nextEntities);
  const nextComponents = new Map(baseState.components);
  const nextSpatialIndex = cloneSpatialIndex(baseState.spatialIndex);
  const copiedKeys = new Set<string>();
  const movedIds: EntityId[] = [];

  for (const [id, comps] of entries) {
    const prevActivePos = nextComponents.get(id)?.[ComponentType.Position] as PositionComponent | undefined;
    const finalComps = applyRelocatePositionPolicy(comps, isSpatialUnit(id, rootId, comps), policy);
    const nextPos = finalComps[ComponentType.Position] as PositionComponent | undefined;
    if (!existingSet.has(id)) {
      nextEntities.push(id);
      existingSet.add(id);
    }
    nextComponents.set(id, finalComps);
    patchSpatialIndexInPlace(nextSpatialIndex, copiedKeys, id, prevActivePos, nextPos);
    movedIds.push(id);
  }
  return { nextState: patchBase({ nextEntities, nextComponents, nextSpatialIndex }), movedIds };
}

function prepareEvictedRelocation(
  state: Readonly<GameState>,
  grid: ChunkedWorldGrid | undefined,
  entityId: EntityId,
  includeFollowers: boolean
):
  | {
      readonly nextGrid: ChunkedWorldGrid;
      readonly entries: ReadonlyArray<readonly [EntityId, Readonly<Record<string, Component>>]>;
    }
  | undefined {
  const extracted = extractDormantChunkRecordFromGrid(grid, entityId);
  if (!extracted.extracted || !extracted.next) return undefined;
  const split = partitionDormantChunkOwnedByFollowers(extracted.extracted.ownedEntities, includeFollowers, state);
  let nextGrid = extracted.next;
  if (extracted.chunkKey !== undefined) {
    for (const stay of split.stayingRecords)
      nextGrid = insertDormantChunkRecordIntoGrid(nextGrid, extracted.chunkKey, stay);
  }
  return { nextGrid, entries: [[extracted.extracted.entityId, extracted.extracted.components], ...split.moving] };
}

function blockedResult(
  state: GameState,
  blockedReason: NonNullable<RelocateEntityResult['blockedReason']>,
  located?: Pick<WorldEntityLocation, 'bucket' | 'areaId'>
): RelocateEntityResult {
  return {
    state,
    relocated: false,
    ...(located !== undefined ? { sourceBucket: located.bucket, sourceAreaId: located.areaId } : {}),
    relocatedEntityIds: [],
    blockedReason
  };
}

function relocatedResult(
  state: GameState,
  located: Pick<WorldEntityLocation, 'bucket' | 'areaId'>,
  relocatedEntityIds: ReadonlyArray<EntityId>
): RelocateEntityResult {
  return { state, relocated: true, sourceBucket: located.bucket, sourceAreaId: located.areaId, relocatedEntityIds };
}

/**
 * Relocates an entity (and optionally its ownership closure) from any dormant storage bucket
 * (`persistent`, `active_evicted`, `area`, or `area_evicted`) onto the active floor with explicit placement policy.
 *
 * @param state Current immutable GameState.
 * @param entityId Target EntityId to relocate.
 * @param options Relocation position and ownership options.
 * @returns Structured `RelocateEntityResult` including migrated entity IDs or any `blockedReason`.
 */
export function relocateEntityToActiveArea(
  state: GameState,
  entityId: EntityId,
  options: RelocateEntityOptions
): RelocateEntityResult {
  const located = locateEntityInWorld(state, entityId);
  if (!located) return blockedResult(state, 'not_found');
  if (located.bucket === 'active') return blockedResult(state, 'already_active', located);
  const includeOwned = options.includeOwned !== false;
  const includeFollowers = options.includeFollowingCompanions !== false;
  if (
    located.isOwnedChild === true ||
    (!includeOwned &&
      (located.bucket === 'active_evicted' || located.bucket === 'area_evicted') &&
      (located.ownedEntities?.length ?? 0) > 0)
  ) {
    return blockedResult(state, 'owned_child_in_evicted_chunk', located);
  }

  if (
    !includeOwned &&
    (located.bucket === 'persistent' || located.bucket === 'area') &&
    collectOwnedEntityIds(state, entityId, undefined, { includeLinkedFollowers: false }).length > 1
  ) {
    return blockedResult(state, 'split_owned_closure_blocked', located);
  }

  switch (located.bucket) {
    case 'persistent': {
      const idsToMove = includeOwned
        ? collectOwnedEntityIds(state, entityId, undefined, { includeLinkedFollowers: includeFollowers })
        : [entityId];
      const moveSet = new Set<EntityId>(idsToMove);
      const nextPersistent = new Map(state.persistentEntities);
      const entries: Array<readonly [EntityId, Readonly<Record<string, Component>>]> = [];
      for (const id of idsToMove) {
        const rec = nextPersistent.get(id);
        if (rec) {
          entries.push([id, rec.components]);
          nextPersistent.delete(id);
        }
      }
      for (const [sid, srec] of nextPersistent.entries()) {
        const scrubbed = scrubRemovedChildIdsFromComponents(srec.components, moveSet);
        if (scrubbed !== srec.components) nextPersistent.set(sid, { ...srec, components: scrubbed });
      }
      const { nextState, movedIds } = moveRecordsIntoActive(
        state,
        entries,
        entityId,
        options.position,
        ({ nextEntities, nextComponents, nextSpatialIndex }) => ({
          ...state,
          entities: nextEntities,
          components: nextComponents,
          spatialIndex: nextSpatialIndex,
          persistentEntities: nextPersistent
        })
      );
      return relocatedResult(nextState, located, movedIds);
    }
    case 'active_evicted': {
      const prep = prepareEvictedRelocation(state, state.map.chunkGrid, entityId, includeFollowers);
      if (!prep) return blockedResult(state, 'not_found');
      const { nextState, movedIds } = moveRecordsIntoActive(
        state,
        prep.entries,
        entityId,
        options.position,
        ({ nextEntities, nextComponents, nextSpatialIndex }) => ({
          ...state,
          entities: nextEntities,
          components: nextComponents,
          spatialIndex: nextSpatialIndex,
          map: { ...state.map, chunkGrid: prep.nextGrid }
        })
      );
      return relocatedResult(nextState, located, movedIds);
    }
    case 'area': {
      const sourceArea = state.areas.get(located.areaId);
      if (!sourceArea) return blockedResult(state, 'source_area_missing', located);
      const idsToMove = includeOwned
        ? collectOwnedEntityIds(state, entityId, undefined, { includeLinkedFollowers: includeFollowers })
        : [entityId];
      const moveSet = new Set<EntityId>(idsToMove);
      const nextAreaComponents = new Map(sourceArea.components);
      const nextAreaSpatial = cloneSpatialIndex(sourceArea.spatialIndex);
      const areaCopiedKeys = new Set<string>();
      const entries: Array<readonly [EntityId, Readonly<Record<string, Component>>]> = [];
      for (const id of idsToMove) {
        const comps = nextAreaComponents.get(id);
        if (comps !== undefined) {
          const prevPos = comps[ComponentType.Position] as PositionComponent | undefined;
          if (prevPos !== undefined) patchSpatialIndexInPlace(nextAreaSpatial, areaCopiedKeys, id, prevPos, undefined);
          nextAreaComponents.delete(id);
          entries.push([id, comps]);
        }
      }
      for (const [sid, scomps] of nextAreaComponents.entries()) {
        const scrubbed = scrubRemovedChildIdsFromComponents(scomps, moveSet);
        if (scrubbed !== scomps) nextAreaComponents.set(sid, scrubbed);
      }
      const nextAreas = new Map<string, AreaData>(state.areas);
      nextAreas.set(located.areaId, {
        ...sourceArea,
        entities: sourceArea.entities.filter((id) => !moveSet.has(id)),
        components: nextAreaComponents,
        spatialIndex: nextAreaSpatial
      });
      const { nextState, movedIds } = moveRecordsIntoActive(
        state,
        entries,
        entityId,
        options.position,
        ({ nextEntities, nextComponents, nextSpatialIndex }) => ({
          ...state,
          entities: nextEntities,
          components: nextComponents,
          spatialIndex: nextSpatialIndex,
          areas: nextAreas
        })
      );
      return relocatedResult(nextState, located, movedIds);
    }
    case 'area_evicted': {
      const sourceArea = state.areas.get(located.areaId);
      if (!sourceArea) return blockedResult(state, 'source_area_missing', located);
      const prep = prepareEvictedRelocation(state, sourceArea.map.chunkGrid, entityId, includeFollowers);
      if (!prep) return blockedResult(state, 'not_found');
      const nextAreas = new Map<string, AreaData>(state.areas);
      nextAreas.set(located.areaId, { ...sourceArea, map: { ...sourceArea.map, chunkGrid: prep.nextGrid } });
      const { nextState, movedIds } = moveRecordsIntoActive(
        state,
        prep.entries,
        entityId,
        options.position,
        ({ nextEntities, nextComponents, nextSpatialIndex }) => ({
          ...state,
          entities: nextEntities,
          components: nextComponents,
          spatialIndex: nextSpatialIndex,
          areas: nextAreas
        })
      );
      return relocatedResult(nextState, located, movedIds);
    }
    default:
      return assertNever(located.bucket);
  }
}
