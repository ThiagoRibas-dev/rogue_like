/**
 * @file Centralized Tier 1 ECS World-Storage lookup and single-entity COW mutation SPOC.
 * Operates across all 5 world storage buckets (`active`, `persistent`, `active_evicted`, `area`, `area_evicted`).
 */

import { type Component, ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { findDormantChunkEntity, updateDormantChunkEntityInGrid } from './ecs_chunk_storage.ts';
import { patchSpatialIndexForEntity } from './ecs_spatial.ts';

/** Canonical world storage bucket identifier. */
export type WorldStorageBucket = 'active' | 'persistent' | 'area' | 'active_evicted' | 'area_evicted';

/** Resolved world location and component record for an entity across all 5 storage buckets. */
export interface WorldEntityLocation {
  readonly bucket: WorldStorageBucket;
  readonly areaId: string;
  readonly chunkKey?: string | undefined;
  readonly isOwnedChild?: boolean | undefined;
  readonly parentEntityId?: EntityId | undefined;
  readonly components: Readonly<Record<string, Component>>;
  readonly ownedEntities?:
    | ReadonlyArray<{ readonly entityId: EntityId; readonly components: Readonly<Record<string, Component>> }>
    | undefined;
}

/**
 * Locates an entity across all 5 world storage buckets (`active`, `persistent`, `active_evicted`,
 * `area`, and `area_evicted`), including owned child entities packaged inside evicted streaming chunks.
 *
 * @param state Current readonly GameState.
 * @param entityId Target EntityId to locate.
 * @returns Populated `WorldEntityLocation` if found, or `undefined`.
 */
export function locateEntityInWorld(state: Readonly<GameState>, entityId: EntityId): WorldEntityLocation | undefined {
  const activeComps = state.components.get(entityId);
  if (activeComps !== undefined) {
    return { bucket: 'active', areaId: state.currentAreaId, components: activeComps };
  }
  const persistent = state.persistentEntities?.get(entityId);
  if (persistent !== undefined) {
    return { bucket: 'persistent', areaId: persistent.areaId, components: persistent.components };
  }
  const activeEvicted = findDormantChunkEntity(state.map?.chunkGrid?.evictedChunkEntities, entityId);
  if (activeEvicted !== undefined) {
    return {
      bucket: 'active_evicted',
      areaId: state.currentAreaId,
      chunkKey: activeEvicted.chunkKey,
      ...(activeEvicted.isOwnedChild ? { isOwnedChild: true, parentEntityId: activeEvicted.parentEntityId } : {}),
      components: activeEvicted.components,
      ...(!activeEvicted.isOwnedChild ? { ownedEntities: activeEvicted.record.ownedEntities } : {})
    };
  }
  if (state.areas) {
    for (const [areaId, areaData] of state.areas.entries()) {
      const areaComps = areaData.components.get(entityId);
      if (areaComps !== undefined) return { bucket: 'area', areaId, components: areaComps };
      const areaEvicted = findDormantChunkEntity(areaData.map?.chunkGrid?.evictedChunkEntities, entityId);
      if (areaEvicted !== undefined) {
        return {
          bucket: 'area_evicted',
          areaId,
          chunkKey: areaEvicted.chunkKey,
          ...(areaEvicted.isOwnedChild ? { isOwnedChild: true, parentEntityId: areaEvicted.parentEntityId } : {}),
          components: areaEvicted.components,
          ...(!areaEvicted.isOwnedChild ? { ownedEntities: areaEvicted.record.ownedEntities } : {})
        };
      }
    }
  }
  return undefined;
}

/**
 * Checks whether `id` is already allocated in any of the 5 world storage buckets so stale
 * `nextEntityId` values never collide.
 *
 * @param state Current readonly GameState.
 * @param id Candidate EntityId.
 * @returns `true` if `id` is currently allocated anywhere in the world.
 */
export function isEntityIdInUse(state: Readonly<GameState>, id: EntityId): boolean {
  if (state.components.has(id) || state.persistentEntities?.has(id) || state.entities.includes(id)) return true;
  return locateEntityInWorld(state, id) !== undefined;
}

/**
 * Retrieves a typed component from an entity regardless of which of the 5 world storage buckets
 * the entity currently resides in.
 *
 * @param state Current readonly GameState.
 * @param entityId Target EntityId.
 * @param type ComponentType to read.
 * @returns Matching component or `undefined`.
 */
export function getWorldEntityComponent<T extends ComponentType>(
  state: Readonly<GameState>,
  entityId: EntityId,
  type: T
): Extract<Component, { readonly type: T }> | undefined {
  const fastActive = state.components.get(entityId);
  if (fastActive !== undefined) {
    return fastActive[type] as Extract<Component, { readonly type: T }> | undefined;
  }
  return locateEntityInWorld(state, entityId)?.components[type] as Extract<Component, { readonly type: T }> | undefined;
}

/**
 * Immutably updates the component record of `entityId` across all 5 world storage buckets,
 * keeping both active and dormant-area `spatialIndex` maps synchronized.
 *
 * @param state Current immutable GameState.
 * @param entityId Target EntityId to update.
 * @param updater Pure transform returning the updated component record.
 * @returns Updated GameState.
 */
export function updateEntityComponentsInWorld(
  state: GameState,
  entityId: EntityId,
  updater: (components: Readonly<Record<string, Component>>) => Readonly<Record<string, Component>>
): GameState {
  const activeComps = state.components.get(entityId);
  if (activeComps !== undefined) {
    const updated = updater(activeComps);
    if (updated === activeComps) return state;
    const prevPos = activeComps[ComponentType.Position] as PositionComponent | undefined;
    const nextPos = updated[ComponentType.Position] as PositionComponent | undefined;
    const nextComponents = new Map(state.components);
    nextComponents.set(entityId, updated);
    return {
      ...state,
      components: nextComponents,
      spatialIndex: patchSpatialIndexForEntity(state.spatialIndex, entityId, prevPos, nextPos)
    };
  }
  const persistent = state.persistentEntities.get(entityId);
  if (persistent !== undefined) {
    const updated = updater(persistent.components);
    if (updated === persistent.components) return state;
    const nextPersistent = new Map(state.persistentEntities);
    nextPersistent.set(entityId, { ...persistent, components: updated });
    return { ...state, persistentEntities: nextPersistent };
  }
  const activeGridRes = updateDormantChunkEntityInGrid(state.map.chunkGrid, entityId, updater);
  if (activeGridRes.changed && activeGridRes.next !== undefined) {
    return { ...state, map: { ...state.map, chunkGrid: activeGridRes.next } };
  }
  for (const [areaId, areaData] of state.areas.entries()) {
    const areaComps = areaData.components.get(entityId);
    if (areaComps !== undefined) {
      const updated = updater(areaComps);
      if (updated === areaComps) return state;
      const prevPos = areaComps[ComponentType.Position] as PositionComponent | undefined;
      const nextPos = updated[ComponentType.Position] as PositionComponent | undefined;
      const nextAreaComponents = new Map(areaData.components);
      nextAreaComponents.set(entityId, updated);
      const nextAreas = new Map(state.areas);
      nextAreas.set(areaId, {
        ...areaData,
        components: nextAreaComponents,
        spatialIndex: patchSpatialIndexForEntity(areaData.spatialIndex, entityId, prevPos, nextPos)
      });
      return { ...state, areas: nextAreas };
    }
    const areaGridRes = updateDormantChunkEntityInGrid(areaData.map.chunkGrid, entityId, updater);
    if (areaGridRes.changed && areaGridRes.next !== undefined) {
      const nextAreas = new Map(state.areas);
      nextAreas.set(areaId, { ...areaData, map: { ...areaData.map, chunkGrid: areaGridRes.next } });
      return { ...state, areas: nextAreas };
    }
  }
  return state;
}
