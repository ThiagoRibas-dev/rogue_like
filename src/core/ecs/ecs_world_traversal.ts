import type { Component } from '../../types/components.types.ts';
import type { AreaData, EntityId, GameState, PersistentEntityRecord } from '../../types/game-state.types.ts';
import { forEachDormantChunkEntity, mapDormantChunkEntitiesInGrid } from './ecs_chunk_storage.ts';
import type { WorldStorageBucket } from './ecs_world_storage.ts';

/**
 * Traverses all entities across all 5 world storage buckets (`active`, `persistent`, `active_evicted`,
 * `area`, and `area_evicted`, including `ownedEntities` inside evicted chunks) and applies `mapper`
 * copy-on-write whenever `mapper` returns a new component record reference.
 *
 * @param state Current immutable GameState.
 * @param mapper Visitor returning an updated component record or `undefined` if unchanged.
 * @returns Updated GameState (or original reference if nothing changed).
 * @remarks Callers must not add, modify, or remove `PositionComponent`; use `updateEntityComponentsInWorld` to keep `spatialIndex` maps synchronized.
 */
export function mapAllWorldEntityComponents(
  state: GameState,
  mapper: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>
  ) => Readonly<Record<string, Component>> | undefined
): GameState {
  let modified = false;
  let activeChanged = false;
  const nextComponents = new Map(state.components);
  for (const [entityId, comps] of state.components.entries()) {
    const mapped = mapper(entityId, comps);
    if (mapped !== undefined && mapped !== comps) {
      activeChanged = true;
      modified = true;
      nextComponents.set(entityId, mapped);
    }
  }

  let persistentChanged = false;
  const nextPersistent = new Map<EntityId, PersistentEntityRecord>(state.persistentEntities);
  for (const [entityId, record] of state.persistentEntities.entries()) {
    const mapped = mapper(entityId, record.components);
    if (mapped !== undefined && mapped !== record.components) {
      persistentChanged = true;
      modified = true;
      nextPersistent.set(entityId, { ...record, components: mapped });
    }
  }

  const rootGridRes = mapDormantChunkEntitiesInGrid(state.map.chunkGrid, mapper);
  if (rootGridRes.changed) modified = true;

  let areasChanged = false;
  const nextAreas = new Map<string, AreaData>(state.areas);
  for (const [areaId, areaData] of state.areas.entries()) {
    let areaCompChanged = false;
    const nextAreaComps = new Map(areaData.components);
    for (const [entityId, comps] of areaData.components.entries()) {
      const mapped = mapper(entityId, comps);
      if (mapped !== undefined && mapped !== comps) {
        areaCompChanged = true;
        areasChanged = true;
        modified = true;
        nextAreaComps.set(entityId, mapped);
      }
    }
    const areaGridRes = mapDormantChunkEntitiesInGrid(areaData.map.chunkGrid, mapper);
    if (areaCompChanged || areaGridRes.changed) {
      areasChanged = true;
      modified = true;
      nextAreas.set(areaId, {
        ...areaData,
        components: areaCompChanged ? nextAreaComps : areaData.components,
        map: areaGridRes.changed && areaGridRes.next ? { ...areaData.map, chunkGrid: areaGridRes.next } : areaData.map
      });
    }
  }

  if (!modified) return state;
  return {
    ...state,
    components: activeChanged ? nextComponents : state.components,
    persistentEntities: persistentChanged ? nextPersistent : state.persistentEntities,
    map: rootGridRes.changed && rootGridRes.next ? { ...state.map, chunkGrid: rootGridRes.next } : state.map,
    areas: areasChanged ? nextAreas : state.areas
  };
}

function visitAllWorldEntities(
  state: Readonly<GameState>,
  visitor: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>,
    areaId: string,
    bucket: WorldStorageBucket
  ) => boolean | void
): boolean {
  for (const [entityId, comps] of state.components.entries()) {
    if (visitor(entityId, comps, state.currentAreaId, 'active') === true) return true;
  }
  if (state.persistentEntities) {
    for (const [entityId, rec] of state.persistentEntities.entries()) {
      if (visitor(entityId, rec.components, rec.areaId, 'persistent') === true) return true;
    }
  }
  if (
    forEachDormantChunkEntity(state.map?.chunkGrid?.evictedChunkEntities, (id, comps) =>
      visitor(id, comps, state.currentAreaId, 'active_evicted') === true ? false : undefined
    )
  ) {
    return true;
  }
  if (state.areas) {
    for (const [areaId, areaData] of state.areas.entries()) {
      for (const [entityId, comps] of areaData.components.entries()) {
        if (visitor(entityId, comps, areaId, 'area') === true) return true;
      }
      if (
        forEachDormantChunkEntity(areaData.map?.chunkGrid?.evictedChunkEntities, (id, comps) =>
          visitor(id, comps, areaId, 'area_evicted') === true ? false : undefined
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Visits every entity across all 5 world storage buckets (including `ownedEntities` in evicted chunks) read-only.
 *
 * @param state Current readonly GameState.
 * @param visitor Callback receiving `(entityId, components, areaId, bucket)`.
 */
export function forEachWorldEntity(
  state: Readonly<GameState>,
  visitor: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>,
    areaId: string,
    bucket: WorldStorageBucket
  ) => void
): void {
  visitAllWorldEntities(state, (id, comps, areaId, bucket) => {
    visitor(id, comps, areaId, bucket);
  });
}

/**
 * Evaluates `predicate` across all entities in all 5 world storage buckets, short-circuiting as soon as a match is found.
 *
 * @param state Current readonly GameState.
 * @param predicate Test function receiving `(entityId, components, areaId, bucket)`.
 * @returns `true` if any entity in the world satisfies `predicate`.
 */
export function someWorldEntityComponents(
  state: Readonly<GameState>,
  predicate: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>,
    areaId: string,
    bucket: WorldStorageBucket
  ) => boolean
): boolean {
  return visitAllWorldEntities(state, predicate);
}
