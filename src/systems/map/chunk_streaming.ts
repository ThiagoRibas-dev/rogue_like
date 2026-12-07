import {
  CHUNK_DIRTY_PERSIST,
  CHUNK_DIRTY_TEMP,
  CHUNK_FLAG_OUTDOOR,
  MAX_PREFETCH_CACHE_CHUNKS
} from '../../constants/world_chunk.constants.ts';
import {
  getCachedWorldChunkDeltaSync,
  putWorldChunkDeltaSync,
  resolveDefaultChunkScopeKey,
  saveWorldChunkDelta
} from '../../core/chunk_store.ts';
import { getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { collectOwnedEntityIds, shouldControlledEntityFollowAcrossAreas } from '../../core/ecs/ecs_ownership.ts';
import { cloneSpatialIndex, patchSpatialIndexInPlace } from '../../core/ecs/ecs_spatial.ts';
import {
  buildChunkSynthesisParams,
  type ChunkSynthesisParams,
  generateWorldChunkFromParams
} from '../../map/chunk_generator.ts';
import { releaseAllWorkerReservations } from '../labor/job_blackboard.ts';
import { getActiveOutdoorWeatherAt } from '../macro/macro_world.system.ts';
import { demoteEligibleCohortEntities } from '../macro/population_bridge.ts';
import {
  applyAnalyticalActorCatchUp,
  applyAnalyticalChunkCatchUp,
  applyColonyAreaCatchUp
} from '../physics/chunk_catchup.ts';
import { bindActorSchedulePlaces, syncAreaPlaceAnchors } from '../schedule.system.ts';
import { hasUnmaterializedMacroActivityForGrid, materializeMacroSitesForChunk } from './site_materializer.ts';
import { ComponentType, type ControllerLinkComponent, type PositionComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type {
  ChunkedWorldGrid,
  DormantChunkEntityRecord,
  OwnedDormantEntityRecord,
  WorldChunk
} from '../../types/world-chunk.types.ts';
import { formatChunkKey, packWorldCoord3D, worldToChunkCoord } from '../../utils/grid.ts';
import { generateChunkBatchOffload } from '../../worker/worker_bridge.ts';
import type { StreamingChunkCoord } from '../../worker/worker.types.ts';

const prefetchChunkCache = new Map<string, WorldChunk>();

function buildPrefetchKey(scopeKey: string, areaId: string, worldSeed: number, cx: number, cy: number, cz = 0): string {
  return `${scopeKey}:${areaId}:${worldSeed}:${cx},${cy},${cz}`;
}

function storePrefetchChunk(key: string, chunk: WorldChunk): void {
  if (prefetchChunkCache.has(key)) {
    prefetchChunkCache.delete(key);
  }
  prefetchChunkCache.set(key, chunk);
  while (prefetchChunkCache.size > MAX_PREFETCH_CACHE_CHUNKS) {
    const oldestKey = prefetchChunkCache.keys().next().value;
    if (oldestKey === undefined) break;
    prefetchChunkCache.delete(oldestKey);
  }
}

function consumePrefetchChunk(key: string): WorldChunk | undefined {
  const hit = prefetchChunkCache.get(key);
  if (hit) {
    prefetchChunkCache.delete(key);
  }
  return hit;
}

/**
 * Clears any prefetched chunk cache entries matching the specified area ID (and optional scopeKey).
 *
 * @param areaId Streaming area identifier.
 * @param scopeKey Optional persistence scope key filter.
 */
export function clearStreamingPrefetchCache(areaId?: string, scopeKey?: string): void {
  if (!areaId && !scopeKey) {
    prefetchChunkCache.clear();
    return;
  }
  for (const key of Array.from(prefetchChunkCache.keys())) {
    if (scopeKey && !key.startsWith(`${scopeKey}:`)) continue;
    if (areaId && !key.includes(`:${areaId}:`)) continue;
    prefetchChunkCache.delete(key);
  }
}

function packOutOfWindowEntities(
  state: GameState,
  evictedChunkKeys: ReadonlySet<string>,
  chunkSize: number,
  existingEvicted: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>>
): {
  readonly state: GameState;
  readonly evictedChunkEntities: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>>;
} {
  if (evictedChunkKeys.size === 0) {
    return { state, evictedChunkEntities: existingEvicted };
  }

  // Player, Persistent entities, and everything they own/command (companions, inventory, gear) stay active.
  const protectedIds = new Set<EntityId>();
  for (const entityId of state.entities) {
    if (isPlayerEntity(state, entityId) || getComponent(state, entityId, ComponentType.Persistent) !== undefined) {
      for (const ownedId of collectOwnedEntityIds(state, entityId)) {
        protectedIds.add(ownedId);
      }
    }
  }

  const rootToChunkKey = new Map<EntityId, string>();
  for (const entityId of state.entities) {
    if (protectedIds.has(entityId)) continue;
    const link = getComponent(state, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    if (
      link &&
      !protectedIds.has(link.controllerEntityId) &&
      state.components.has(link.controllerEntityId) &&
      shouldControlledEntityFollowAcrossAreas(state, entityId, link)
    ) {
      // Controlled minions/summons pack with their non-protected controller root rather than duplicating as roots.
      continue;
    }
    const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;

    const cx = worldToChunkCoord(pos.x, chunkSize);
    const cy = worldToChunkCoord(pos.y, chunkSize);
    const cz = pos.z ?? 0;
    const key = formatChunkKey(cx, cy, cz);
    if (evictedChunkKeys.has(key)) {
      rootToChunkKey.set(entityId, key);
    }
  }

  if (rootToChunkKey.size === 0) {
    return { state, evictedChunkEntities: existingEvicted };
  }

  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = { ...existingEvicted };
  const removeIds = new Set<EntityId>();

  for (const [rootId, chunkKey] of rootToChunkKey.entries()) {
    if (protectedIds.has(rootId) || removeIds.has(rootId)) continue;
    const ownedAll = collectOwnedEntityIds(state, rootId);
    const rootComps = state.components.get(rootId);
    if (!rootComps) continue;

    const ownedEntities: OwnedDormantEntityRecord[] = [];
    removeIds.add(rootId);
    for (const childId of ownedAll) {
      if (childId === rootId || protectedIds.has(childId) || removeIds.has(childId)) continue;
      const childComps = state.components.get(childId);
      if (childComps) {
        ownedEntities.push({ entityId: childId, components: childComps });
        removeIds.add(childId);
      }
    }

    const prevBucket = nextEvicted[chunkKey] ?? [];
    nextEvicted[chunkKey] = [...prevBucket, { entityId: rootId, components: rootComps, ownedEntities }];
  }

  if (removeIds.size === 0) {
    return { state, evictedChunkEntities: nextEvicted };
  }

  const nextEntities = state.entities.filter((id) => !removeIds.has(id));
  const nextComponents = new Map(state.components);
  const nextSpatial = cloneSpatialIndex(state.spatialIndex);
  const copiedKeys = new Set<string>();

  for (const id of removeIds) {
    const comps = nextComponents.get(id);
    const prevPos = comps?.[ComponentType.Position] as PositionComponent | undefined;
    if (prevPos !== undefined) {
      patchSpatialIndexInPlace(nextSpatial, copiedKeys, id, prevPos, undefined);
    }
    nextComponents.delete(id);
  }

  let nextState: GameState = {
    ...state,
    entities: nextEntities,
    components: nextComponents,
    spatialIndex: nextSpatial
  };
  for (const id of removeIds) {
    nextState = releaseAllWorkerReservations(nextState, id);
  }

  return {
    state: nextState,
    evictedChunkEntities: nextEvicted
  };
}

function wakeEntitiesForChunks(
  state: GameState,
  wokenChunkKeys: ReadonlyArray<string>,
  existingEvicted: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>>
): {
  readonly state: GameState;
  readonly evictedChunkEntities: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>>;
  readonly wokenRootEntityIds: ReadonlyArray<EntityId>;
} {
  let hasAnyToWake = false;
  for (const key of wokenChunkKeys) {
    if ((existingEvicted[key]?.length ?? 0) > 0) {
      hasAnyToWake = true;
      break;
    }
  }
  if (!hasAnyToWake) {
    return { state, evictedChunkEntities: existingEvicted, wokenRootEntityIds: [] };
  }

  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = { ...existingEvicted };
  const recordsToWake: DormantChunkEntityRecord[] = [];
  for (const key of wokenChunkKeys) {
    const list = nextEvicted[key];
    if (list && list.length > 0) {
      recordsToWake.push(...list);
      delete nextEvicted[key];
    }
  }

  const existingIds = new Set(state.entities);
  const nextEntities = [...state.entities];
  const nextComponents = new Map(state.components);
  const nextSpatial = cloneSpatialIndex(state.spatialIndex);
  const copiedKeys = new Set<string>();
  const wokenRootEntityIds: EntityId[] = [];

  for (const record of recordsToWake) {
    wokenRootEntityIds.push(record.entityId);
    if (!existingIds.has(record.entityId)) {
      nextEntities.push(record.entityId);
      existingIds.add(record.entityId);
    }
    nextComponents.set(record.entityId, record.components);
    const rootPos = record.components[ComponentType.Position] as PositionComponent | undefined;
    if (rootPos !== undefined) {
      patchSpatialIndexInPlace(nextSpatial, copiedKeys, record.entityId, undefined, rootPos);
    }
    for (const child of record.ownedEntities) {
      if (!existingIds.has(child.entityId)) {
        nextEntities.push(child.entityId);
        existingIds.add(child.entityId);
      }
      nextComponents.set(child.entityId, child.components);
      const childPos = child.components[ComponentType.Position] as PositionComponent | undefined;
      if (childPos !== undefined) {
        patchSpatialIndexInPlace(nextSpatial, copiedKeys, child.entityId, undefined, childPos);
      }
    }
  }

  return {
    state: {
      ...state,
      entities: nextEntities,
      components: nextComponents,
      spatialIndex: nextSpatial
    },
    evictedChunkEntities: nextEvicted,
    wokenRootEntityIds
  };
}

function scheduleRing1Prefetch(
  scopeKey: string,
  params: ChunkSynthesisParams,
  originCx: number,
  originCy: number,
  originCz: number,
  activeRadius: number,
  prefetchRadius: number,
  minLoadZ: number,
  maxLoadZ: number,
  loadedChunks: ReadonlyMap<number, WorldChunk>
): void {
  if (prefetchRadius <= activeRadius) return;
  const coordsToFetch: StreamingChunkCoord[] = [];

  for (let cz = minLoadZ; cz <= maxLoadZ; cz++) {
    for (let cy = originCy - prefetchRadius; cy <= originCy + prefetchRadius; cy++) {
      for (let cx = originCx - prefetchRadius; cx <= originCx + prefetchRadius; cx++) {
        if (Math.max(Math.abs(cx - originCx), Math.abs(cy - originCy)) <= activeRadius && cz === originCz) continue;
        if (loadedChunks.has(packWorldCoord3D(cx, cy, cz))) continue;
        const cacheKey = buildPrefetchKey(scopeKey, params.areaId, params.worldSeed, cx, cy, cz);
        if (prefetchChunkCache.has(cacheKey)) continue;
        coordsToFetch.push({ cx, cy, cz });
      }
    }
  }

  if (coordsToFetch.length === 0) return;

  void generateChunkBatchOffload(params, coordsToFetch)
    .then((generatedChunks) => {
      for (const chunk of generatedChunks) {
        const key = buildPrefetchKey(scopeKey, params.areaId, params.worldSeed, chunk.cx, chunk.cy, chunk.cz);
        storePrefetchChunk(key, chunk);
      }
    })
    .catch(() => {
      // Background prefetch failures remain non-fatal because Ring 0 synthesizes deterministically on demand.
    });
}

/**
 * Slides the Ring 0 active chunk window to stay centered around `(anchorX, anchorY, anchorZ)`,
 * waking/loading newly entered chunks, sleeping/evicting distant chunks beyond `evictRadiusChunks`,
 * and issuing non-blocking batched worker prefetch requests across Ring 1.
 *
 * @param state Current immutable GameState.
 * @param anchorX Player/anchor X coordinate.
 * @param anchorY Player/anchor Y coordinate.
 * @param options Optional persistence scope key, Z anchor, and prefetch control.
 * @returns Updated GameState with synchronized chunks and active/dormant entities.
 */
export function updateStreamingWorldWindow(
  state: GameState,
  anchorX: number,
  anchorY: number,
  options?: {
    readonly scopeKey?: string | undefined;
    readonly enablePrefetch?: boolean | undefined;
    readonly anchorZ?: number | undefined;
  }
): GameState {
  const grid = state.map.chunkGrid;
  if (!grid) return state;

  const areaDef = state.campaign.areas[grid.areaId];
  if (!areaDef) return state;

  const targetCx = worldToChunkCoord(anchorX, grid.chunkSize);
  const targetCy = worldToChunkCoord(anchorY, grid.chunkSize);
  const minZ = grid.minZ ?? areaDef.streamingConfig?.minZ ?? 0;
  const maxZ = grid.maxZ ?? areaDef.streamingConfig?.maxZ ?? 0;
  const activeRadiusZ = grid.activeRadiusZ ?? areaDef.streamingConfig?.activeRadiusZ ?? 0;
  const targetCz = Math.max(minZ, Math.min(maxZ, options?.anchorZ ?? grid.originChunkZ ?? 0));
  const minLoadZ = Math.max(minZ, targetCz - activeRadiusZ);
  const maxLoadZ = Math.min(maxZ, targetCz + activeRadiusZ);
  const evictRadiusZ = activeRadiusZ + 1;

  const activeRadius = grid.activeRadiusChunks;
  const evictRadius = Math.max(activeRadius + 1, grid.evictRadiusChunks);
  const scopeKey = options?.scopeKey ?? resolveDefaultChunkScopeKey(state.campaignId);
  const baseSynthParams = buildChunkSynthesisParams(grid.palette, areaDef, state.campaign.tiles);
  const synthParams: ChunkSynthesisParams = {
    ...baseSynthParams,
    worldSeed: grid.worldSeed,
    chunkSize: grid.chunkSize,
    minZ,
    maxZ
  };

  // Fast-path: check whether origin matches and every Ring 0 3D chunk is already resident
  let missingRing0 = false;
  for (let cz = minLoadZ; cz <= maxLoadZ && !missingRing0; cz++) {
    for (let cy = targetCy - activeRadius; cy <= targetCy + activeRadius && !missingRing0; cy++) {
      for (let cx = targetCx - activeRadius; cx <= targetCx + activeRadius; cx++) {
        if (!grid.chunks.has(packWorldCoord3D(cx, cy, cz))) {
          missingRing0 = true;
          break;
        }
      }
    }
  }
  if (
    !missingRing0 &&
    grid.originChunkX === targetCx &&
    grid.originChunkY === targetCy &&
    (grid.originChunkZ ?? 0) === targetCz &&
    !hasUnmaterializedMacroActivityForGrid(state, grid)
  ) {
    return state;
  }

  const nextChunks = new Map(grid.chunks);
  const wokenChunkKeys: string[] = [];

  for (let cz = minLoadZ; cz <= maxLoadZ; cz++) {
    for (let cy = targetCy - activeRadius; cy <= targetCy + activeRadius; cy++) {
      for (let cx = targetCx - activeRadius; cx <= targetCx + activeRadius; cx++) {
        const packed = packWorldCoord3D(cx, cy, cz);
        if (nextChunks.has(packed)) continue;

        const deltaChunk = getCachedWorldChunkDeltaSync(scopeKey, grid.areaId, cx, cy, cz);
        if (deltaChunk) {
          nextChunks.set(packed, applyAnalyticalChunkCatchUp(deltaChunk, state.globalTurn));
        } else {
          const prefetched = consumePrefetchChunk(buildPrefetchKey(scopeKey, grid.areaId, grid.worldSeed, cx, cy, cz));
          nextChunks.set(packed, prefetched ?? generateWorldChunkFromParams(synthParams, cx, cy, cz));
        }
        wokenChunkKeys.push(formatChunkKey(cx, cy, cz));
      }
    }
  }

  const evictedKeys = new Set<string>();
  for (const [packed, chunk] of Array.from(nextChunks.entries())) {
    const hDist = Math.max(Math.abs(chunk.cx - targetCx), Math.abs(chunk.cy - targetCy));
    const zDist = Math.abs(chunk.cz - targetCz);
    if (hDist > evictRadius || (minZ < maxZ && zDist > evictRadiusZ)) {
      if ((chunk.dirtyFlags & CHUNK_DIRTY_PERSIST) !== 0) {
        putWorldChunkDeltaSync(scopeKey, grid.areaId, chunk);
        void saveWorldChunkDelta(scopeKey, grid.areaId, chunk);
      }
      nextChunks.delete(packed);
      evictedKeys.add(formatChunkKey(chunk.cx, chunk.cy, chunk.cz));
    }
  }

  let workingState = state;
  let nextEvictedEntities = grid.evictedChunkEntities;

  if (evictedKeys.size > 0) {
    const cohortCandidateIds: EntityId[] = [];
    for (const entityId of workingState.entities) {
      if (getComponent(workingState, entityId, ComponentType.CohortOrigin) === undefined) continue;
      const pos = getComponent(workingState, entityId, ComponentType.Position) as PositionComponent | undefined;
      if (!pos) continue;
      const chunkKey = formatChunkKey(
        worldToChunkCoord(pos.x, grid.chunkSize),
        worldToChunkCoord(pos.y, grid.chunkSize),
        pos.z ?? 0
      );
      if (evictedKeys.has(chunkKey)) {
        cohortCandidateIds.push(entityId);
      }
    }
    if (cohortCandidateIds.length > 0) {
      workingState = demoteEligibleCohortEntities(workingState, cohortCandidateIds).state;
    }
  }

  const sleepRes = packOutOfWindowEntities(workingState, evictedKeys, grid.chunkSize, nextEvictedEntities);
  workingState = sleepRes.state;
  nextEvictedEntities = sleepRes.evictedChunkEntities;

  const wakeRes = wakeEntitiesForChunks(workingState, wokenChunkKeys, nextEvictedEntities);
  workingState = wakeRes.state;
  nextEvictedEntities = wakeRes.evictedChunkEntities;

  const nextGrid: ChunkedWorldGrid = {
    ...grid,
    originChunkX: targetCx,
    originChunkY: targetCy,
    originChunkZ: targetCz,
    activeRadiusZ,
    minZ,
    maxZ,
    chunks: nextChunks,
    evictedChunkEntities: nextEvictedEntities
  };

  workingState = {
    ...workingState,
    map: {
      ...workingState.map,
      chunkGrid: nextGrid
    }
  };

  if (workingState.macroWorld !== undefined) {
    const isOutdoorArea = areaDef.environmentType === 'outdoors';
    const wokenSet = new Set(wokenChunkKeys);
    const surfaceChunks = Array.from(nextChunks.values()).filter((c) => c.cz === 0);
    for (const surfaceChunk of surfaceChunks) {
      let currentChunk = surfaceChunk;
      const chunkKeyStr = formatChunkKey(currentChunk.cx, currentChunk.cy, currentChunk.cz);
      if (wokenSet.has(chunkKeyStr)) {
        const chunkIsOutdoor = isOutdoorArea || currentChunk.flags.some((f) => (f & CHUNK_FLAG_OUTDOOR) !== 0);
        const centerWx = currentChunk.cx * currentChunk.size + Math.floor(currentChunk.size / 2);
        const centerWy = currentChunk.cy * currentChunk.size + Math.floor(currentChunk.size / 2);
        if (chunkIsOutdoor && getActiveOutdoorWeatherAt(workingState, centerWx, centerWy) !== undefined) {
          const updatedGrid = workingState.map.chunkGrid;
          if (updatedGrid) {
            const packed = packWorldCoord3D(currentChunk.cx, currentChunk.cy, currentChunk.cz);
            const dirtyChunk: WorldChunk = {
              ...currentChunk,
              dirtyFlags: currentChunk.dirtyFlags | CHUNK_DIRTY_TEMP
            };
            const patchedChunks = new Map(updatedGrid.chunks);
            patchedChunks.set(packed, dirtyChunk);
            const patchedDirtyKeys = new Set(updatedGrid.dirtyChunkKeys);
            patchedDirtyKeys.add(packed);
            workingState = {
              ...workingState,
              map: {
                ...workingState.map,
                chunkGrid: {
                  ...updatedGrid,
                  chunks: patchedChunks,
                  dirtyChunkKeys: patchedDirtyKeys
                }
              }
            };
            currentChunk = dirtyChunk;
          }
        }
      }
      const matRes = materializeMacroSitesForChunk(workingState, currentChunk, grid.areaId);
      workingState = matRes.state;
    }
  }

  if (wakeRes.wokenRootEntityIds.length > 0) {
    workingState = syncAreaPlaceAnchors(workingState, grid.areaId);
    for (const wokenId of wakeRes.wokenRootEntityIds) {
      if (getComponent(workingState, wokenId, ComponentType.Schedule) !== undefined) {
        workingState = bindActorSchedulePlaces(workingState, wokenId);
      }
    }
    workingState = applyAnalyticalActorCatchUp(workingState, wakeRes.wokenRootEntityIds);
  }
  if (wokenChunkKeys.length > 0) {
    workingState = applyColonyAreaCatchUp(workingState, grid.areaId);
  }

  const finalChunks = workingState.map.chunkGrid?.chunks ?? nextChunks;
  if (options?.enablePrefetch !== false) {
    scheduleRing1Prefetch(
      scopeKey,
      synthParams,
      targetCx,
      targetCy,
      targetCz,
      activeRadius,
      grid.prefetchRadiusChunks,
      minLoadZ,
      maxLoadZ,
      finalChunks
    );
  }

  return workingState;
}
