import { ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { AreaData, EntityId, GameState, PersistentEntityRecord } from '../../types/game-state.types.ts';
import { removeDormantChunkEntitiesFromGrid } from './ecs_chunk_storage.ts';
import { cloneSpatialIndex, patchSpatialIndexInPlace } from './ecs_spatial.ts';

/**
 * Removes one or more entities across all 5 world storage buckets (`active`, `persistent`,
 * `active_evicted`, `area`, and `area_evicted`) in a single copy-on-write pass, patching both
 * active and dormant-area 3D `spatialIndex` maps incrementally and scrubbing dormant-chunk
 * parent pointers when child IDs are deleted individually.
 *
 * @param state Current immutable GameState.
 * @param entityIds Target EntityId, array, or set of EntityIds to remove.
 * @returns Updated GameState, total `removedCount`, and `removedIds`.
 */
export function removeEntityFromWorld(
  state: GameState,
  entityIds: EntityId | ReadonlyArray<EntityId> | ReadonlySet<EntityId>
): { readonly state: GameState; readonly removedCount: number; readonly removedIds: ReadonlySet<EntityId> } {
  const targetSet =
    entityIds instanceof Set
      ? entityIds
      : Array.isArray(entityIds)
        ? new Set<EntityId>(entityIds)
        : new Set<EntityId>([entityIds as EntityId]);
  if (targetSet.size === 0) return { state, removedCount: 0, removedIds: new Set<EntityId>() };

  const removedIds = new Set<EntityId>();
  let modified = false;
  let activeEntitiesChanged = false;
  let activeCompsChanged = false;
  const nextActiveComponents = new Map(state.components);
  const nextActiveSpatial = cloneSpatialIndex(state.spatialIndex);
  const activeCopiedKeys = new Set<string>();

  for (const id of targetSet) {
    const existing = nextActiveComponents.get(id);
    if (existing !== undefined) {
      const prevPos = existing[ComponentType.Position] as PositionComponent | undefined;
      if (prevPos !== undefined) patchSpatialIndexInPlace(nextActiveSpatial, activeCopiedKeys, id, prevPos, undefined);
      nextActiveComponents.delete(id);
      removedIds.add(id);
      activeCompsChanged = true;
    }
  }
  const nextActiveEntities = state.entities.filter((id) => {
    if (!targetSet.has(id)) return true;
    removedIds.add(id);
    activeEntitiesChanged = true;
    return false;
  });
  if (activeEntitiesChanged || activeCompsChanged) modified = true;

  let persistentChanged = false;
  const nextPersistent = new Map<EntityId, PersistentEntityRecord>(state.persistentEntities);
  for (const id of targetSet) {
    if (nextPersistent.delete(id)) {
      removedIds.add(id);
      persistentChanged = true;
      modified = true;
    }
  }

  const activeChunkRes = removeDormantChunkEntitiesFromGrid(state.map.chunkGrid, targetSet);
  for (const id of activeChunkRes.removedIds) {
    removedIds.add(id);
    modified = true;
  }

  let areasChanged = false;
  const nextAreas = new Map<string, AreaData>(state.areas);
  for (const [areaId, areaData] of state.areas.entries()) {
    let areaEntitiesChanged = false;
    let areaCompsChanged = false;
    const nextAreaComps = new Map(areaData.components);
    const nextAreaSpatial = cloneSpatialIndex(areaData.spatialIndex);
    const areaCopiedKeys = new Set<string>();

    for (const id of targetSet) {
      const existing = nextAreaComps.get(id);
      if (existing !== undefined) {
        const prevPos = existing[ComponentType.Position] as PositionComponent | undefined;
        if (prevPos !== undefined) patchSpatialIndexInPlace(nextAreaSpatial, areaCopiedKeys, id, prevPos, undefined);
        nextAreaComps.delete(id);
        removedIds.add(id);
        areaCompsChanged = true;
      }
    }
    const nextAreaEntities = areaData.entities.filter((id) => {
      if (!targetSet.has(id)) return true;
      removedIds.add(id);
      areaEntitiesChanged = true;
      return false;
    });
    const areaChunkRes = removeDormantChunkEntitiesFromGrid(areaData.map.chunkGrid, targetSet);
    for (const id of areaChunkRes.removedIds) {
      removedIds.add(id);
    }

    if (areaEntitiesChanged || areaCompsChanged || areaChunkRes.removedIds.size > 0) {
      areasChanged = true;
      modified = true;
      nextAreas.set(areaId, {
        ...areaData,
        entities: areaEntitiesChanged ? nextAreaEntities : areaData.entities,
        components: areaCompsChanged ? nextAreaComps : areaData.components,
        spatialIndex: areaCompsChanged ? nextAreaSpatial : areaData.spatialIndex,
        map: areaChunkRes.removedIds.size > 0 ? { ...areaData.map, chunkGrid: areaChunkRes.next } : areaData.map
      });
    }
  }

  if (!modified) return { state, removedCount: 0, removedIds };
  return {
    state: {
      ...state,
      entities: activeEntitiesChanged ? nextActiveEntities : state.entities,
      components: activeCompsChanged ? nextActiveComponents : state.components,
      spatialIndex: activeCompsChanged ? nextActiveSpatial : state.spatialIndex,
      persistentEntities: persistentChanged ? nextPersistent : state.persistentEntities,
      map: activeChunkRes.removedIds.size > 0 ? { ...state.map, chunkGrid: activeChunkRes.next } : state.map,
      areas: areasChanged ? nextAreas : state.areas
    },
    removedCount: removedIds.size,
    removedIds
  };
}
