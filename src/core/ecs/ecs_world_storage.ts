/**
 * @file Centralized Tier 1 ECS World-Storage SPOC (`M213`).
 * Provides canonical 5-bucket entity lookup, component inspection, copy-on-write mutation,
 * world-wide traversal, and dormant-to-active wake-up across:
 * 1. `'active'` (`state.components`)
 * 2. `'persistent'` (`state.persistentEntities`)
 * 3. `'active_evicted'` (`state.map.chunkGrid.evictedChunkEntities` + `ownedEntities`)
 * 4. `'area'` (`state.areas.get(areaId).components`)
 * 5. `'area_evicted'` (`state.areas.get(areaId).map.chunkGrid.evictedChunkEntities` + `ownedEntities`)
 */

import { type Component, ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { AreaData, EntityId, GameState, PersistentEntityRecord } from '../../types/game-state.types.ts';
import type { ChunkedWorldGrid, DormantChunkEntityRecord } from '../../types/world-chunk.types.ts';
import { patchSpatialIndexForEntity, updateSpatialIndex } from './ecs_core.ts';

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
    | ReadonlyArray<{
        readonly entityId: EntityId;
        readonly components: Readonly<Record<string, Component>>;
      }>
    | undefined;
}

function searchEvictedChunkRecords(
  evicted: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>> | undefined,
  entityId: EntityId,
  areaId: string,
  bucket: 'active_evicted' | 'area_evicted'
): WorldEntityLocation | undefined {
  if (!evicted) return undefined;
  for (const [chunkKey, list] of Object.entries(evicted)) {
    for (const rec of list) {
      if (rec.entityId === entityId) {
        return {
          bucket,
          areaId,
          chunkKey,
          components: rec.components,
          ownedEntities: rec.ownedEntities
        };
      }
      for (const child of rec.ownedEntities) {
        if (child.entityId === entityId) {
          return {
            bucket,
            areaId,
            chunkKey,
            isOwnedChild: true,
            parentEntityId: rec.entityId,
            components: child.components
          };
        }
      }
    }
  }
  return undefined;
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
    return {
      bucket: 'active',
      areaId: state.currentAreaId,
      components: activeComps
    };
  }

  const persistent = state.persistentEntities?.get(entityId);
  if (persistent !== undefined) {
    return {
      bucket: 'persistent',
      areaId: persistent.areaId,
      components: persistent.components
    };
  }

  const activeEvicted = searchEvictedChunkRecords(
    state.map?.chunkGrid?.evictedChunkEntities,
    entityId,
    state.currentAreaId,
    'active_evicted'
  );
  if (activeEvicted !== undefined) {
    return activeEvicted;
  }

  if (state.areas) {
    for (const [areaId, areaData] of state.areas.entries()) {
      const areaComps = areaData.components.get(entityId);
      if (areaComps !== undefined) {
        return {
          bucket: 'area',
          areaId,
          components: areaComps
        };
      }
      const areaEvicted = searchEvictedChunkRecords(
        areaData.map?.chunkGrid?.evictedChunkEntities,
        entityId,
        areaId,
        'area_evicted'
      );
      if (areaEvicted !== undefined) {
        return areaEvicted;
      }
    }
  }

  return undefined;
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
  const located = locateEntityInWorld(state, entityId);
  return located?.components[type] as Extract<Component, { readonly type: T }> | undefined;
}

function updateEntityInChunkGrid(
  grid: ChunkedWorldGrid | undefined,
  entityId: EntityId,
  updater: (components: Readonly<Record<string, Component>>) => Readonly<Record<string, Component>>
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  if (!grid) return { next: undefined, changed: false };
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};

  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    let listChanged = false;
    const nextList = list.map((rec) => {
      if (rec.entityId === entityId) {
        const updatedComps = updater(rec.components);
        if (updatedComps !== rec.components) {
          listChanged = true;
          changed = true;
          return { ...rec, components: updatedComps };
        }
        return rec;
      }
      let childChanged = false;
      const nextOwned = rec.ownedEntities.map((child) => {
        if (child.entityId !== entityId) return child;
        const updatedChildComps = updater(child.components);
        if (updatedChildComps !== child.components) {
          childChanged = true;
          listChanged = true;
          changed = true;
          return { ...child, components: updatedChildComps };
        }
        return child;
      });
      return childChanged ? { ...rec, ownedEntities: nextOwned } : rec;
    });
    nextEvicted[chunkKey] = listChanged ? nextList : list;
  }

  return changed
    ? { next: { ...grid, evictedChunkEntities: nextEvicted }, changed: true }
    : { next: grid, changed: false };
}

/**
 * Immutably updates the component record of `entityId` in whichever of the 5 world storage buckets
 * it currently resides (`active`, `persistent`, `active_evicted`, `area`, or `area_evicted`).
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
    return {
      ...state,
      persistentEntities: nextPersistent
    };
  }

  const activeGridRes = updateEntityInChunkGrid(state.map.chunkGrid, entityId, updater);
  if (activeGridRes.changed && activeGridRes.next !== undefined) {
    return {
      ...state,
      map: {
        ...state.map,
        chunkGrid: activeGridRes.next
      }
    };
  }

  for (const [areaId, areaData] of state.areas.entries()) {
    const areaComps = areaData.components.get(entityId);
    if (areaComps !== undefined) {
      const updated = updater(areaComps);
      if (updated === areaComps) return state;
      const nextAreaComponents = new Map(areaData.components);
      nextAreaComponents.set(entityId, updated);
      const nextAreas = new Map(state.areas);
      nextAreas.set(areaId, {
        ...areaData,
        components: nextAreaComponents
      });
      return {
        ...state,
        areas: nextAreas
      };
    }

    const areaGridRes = updateEntityInChunkGrid(areaData.map.chunkGrid, entityId, updater);
    if (areaGridRes.changed && areaGridRes.next !== undefined) {
      const nextAreas = new Map(state.areas);
      nextAreas.set(areaId, {
        ...areaData,
        map: {
          ...areaData.map,
          chunkGrid: areaGridRes.next
        }
      });
      return {
        ...state,
        areas: nextAreas
      };
    }
  }

  return state;
}

function mapChunkGridComponents(
  grid: ChunkedWorldGrid | undefined,
  mapper: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>
  ) => Readonly<Record<string, Component>> | undefined
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  if (!grid) return { next: undefined, changed: false };
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};

  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    let listChanged = false;
    const nextList = list.map((rec) => {
      const mappedRoot = mapper(rec.entityId, rec.components);
      const rootChanged = mappedRoot !== undefined && mappedRoot !== rec.components;
      let childChanged = false;
      const nextOwned = rec.ownedEntities.map((child) => {
        const mappedChild = mapper(child.entityId, child.components);
        if (mappedChild !== undefined && mappedChild !== child.components) {
          childChanged = true;
          return { ...child, components: mappedChild };
        }
        return child;
      });
      if (rootChanged || childChanged) {
        listChanged = true;
        changed = true;
        return {
          ...rec,
          components: rootChanged && mappedRoot !== undefined ? mappedRoot : rec.components,
          ownedEntities: childChanged ? nextOwned : rec.ownedEntities
        };
      }
      return rec;
    });
    nextEvicted[chunkKey] = listChanged ? nextList : list;
  }

  return changed
    ? { next: { ...grid, evictedChunkEntities: nextEvicted }, changed: true }
    : { next: grid, changed: false };
}

/**
 * Traverses all entities across all 5 world storage buckets (`active`, `persistent`, `active_evicted`,
 * `area`, and `area_evicted`, including `ownedEntities` inside evicted chunks) and applies `mapper`
 * copy-on-write whenever `mapper` returns a new component record reference.
 *
 * @param state Current immutable GameState.
 * @param mapper Visitor returning an updated component record or `undefined` if unchanged.
 * @returns Updated GameState (or original reference if nothing changed).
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

  const rootGridRes = mapChunkGridComponents(state.map.chunkGrid, mapper);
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
    const areaGridRes = mapChunkGridComponents(areaData.map.chunkGrid, mapper);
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

/**
 * Evaluates `predicate` across all entities in all 5 world storage buckets (including `ownedEntities`
 * inside evicted streaming chunks), short-circuiting as soon as a match is found.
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
  for (const [entityId, comps] of state.components.entries()) {
    if (predicate(entityId, comps, state.currentAreaId, 'active')) return true;
  }
  if (state.persistentEntities) {
    for (const [entityId, rec] of state.persistentEntities.entries()) {
      if (predicate(entityId, rec.components, rec.areaId, 'persistent')) return true;
    }
  }
  const activeEvicted = state.map?.chunkGrid?.evictedChunkEntities;
  if (activeEvicted) {
    for (const list of Object.values(activeEvicted)) {
      for (const rec of list) {
        if (predicate(rec.entityId, rec.components, state.currentAreaId, 'active_evicted')) return true;
        for (const child of rec.ownedEntities) {
          if (predicate(child.entityId, child.components, state.currentAreaId, 'active_evicted')) return true;
        }
      }
    }
  }
  if (state.areas) {
    for (const [areaId, areaData] of state.areas.entries()) {
      for (const [entityId, comps] of areaData.components.entries()) {
        if (predicate(entityId, comps, areaId, 'area')) return true;
      }
      const areaEvicted = areaData.map?.chunkGrid?.evictedChunkEntities;
      if (areaEvicted) {
        for (const list of Object.values(areaEvicted)) {
          for (const rec of list) {
            if (predicate(rec.entityId, rec.components, areaId, 'area_evicted')) return true;
            for (const child of rec.ownedEntities) {
              if (predicate(child.entityId, child.components, areaId, 'area_evicted')) return true;
            }
          }
        }
      }
    }
  }
  return false;
}

/**
 * Wakes a dormant entity from `state.persistentEntities` or `state.map.chunkGrid.evictedChunkEntities`
 * into the active area (`state.entities` + `state.components`), rehydrating any `ownedEntities`
 * (carried inventory and equipped item entities) alongside the root actor and rebuilding `spatialIndex`.
 *
 * @param state Current immutable GameState.
 * @param entityId Target EntityId to wake into the active area.
 * @returns `{ state, woken }`.
 */
export function wakeEntityIntoActiveArea(
  state: GameState,
  entityId: EntityId
): { readonly state: GameState; readonly woken: boolean } {
  if (state.entities.includes(entityId) && state.components.has(entityId)) {
    return { state, woken: true };
  }

  // 1. Check persistentEntities
  const persistentRec = state.persistentEntities.get(entityId);
  if (persistentRec !== undefined) {
    const nextPersistent = new Map(state.persistentEntities);
    nextPersistent.delete(entityId);
    const nextEntities = state.entities.includes(entityId) ? state.entities : [...state.entities, entityId];
    const nextComponents = new Map(state.components);
    nextComponents.set(entityId, persistentRec.components);
    const wokenState = updateSpatialIndex({
      ...state,
      entities: nextEntities,
      components: nextComponents,
      persistentEntities: nextPersistent
    });
    return { state: wokenState, woken: true };
  }

  // 2. Check active map's evictedChunkEntities
  const grid = state.map.chunkGrid;
  if (!grid) {
    return { state, woken: false };
  }

  let matchedRecord: DormantChunkEntityRecord | undefined;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};

  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    const found = list.find((r) => r.entityId === entityId);
    if (found !== undefined && matchedRecord === undefined) {
      matchedRecord = found;
      const filtered = list.filter((r) => r.entityId !== entityId);
      if (filtered.length > 0) {
        nextEvicted[chunkKey] = filtered;
      }
    } else {
      nextEvicted[chunkKey] = list;
    }
  }

  if (matchedRecord === undefined) {
    return { state, woken: false };
  }

  const nextEntities: EntityId[] = [...state.entities];
  const nextComponents = new Map(state.components);

  if (!nextEntities.includes(matchedRecord.entityId)) {
    nextEntities.push(matchedRecord.entityId);
  }
  nextComponents.set(matchedRecord.entityId, matchedRecord.components);

  for (const child of matchedRecord.ownedEntities) {
    if (!nextEntities.includes(child.entityId)) {
      nextEntities.push(child.entityId);
    }
    nextComponents.set(child.entityId, child.components);
  }

  const wokenState = updateSpatialIndex({
    ...state,
    entities: nextEntities,
    components: nextComponents,
    map: {
      ...state.map,
      chunkGrid: {
        ...grid,
        evictedChunkEntities: nextEvicted
      }
    }
  });

  return { state: wokenState, woken: true };
}
