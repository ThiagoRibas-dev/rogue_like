import { SPATIAL_BUCKET_SIZE } from '../../constants/protocol_keys.constants.ts';
import { ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { getPositionFootprintCells } from '../../utils/footprint_geometry.ts';
import { toSpatialKey } from '../../utils/grid.ts';

interface SpatialIndexMeta {
  epoch: number;
  buckets?: Map<string, Set<EntityId>> | undefined;
}

const spatialIndexMetaMap = new WeakMap<ReadonlyMap<string, ReadonlyArray<EntityId>>, SpatialIndexMeta>();

function getOrCreateSpatialMeta(index: ReadonlyMap<string, ReadonlyArray<EntityId>>): SpatialIndexMeta {
  let meta = spatialIndexMetaMap.get(index);
  if (!meta) {
    meta = { epoch: 0 };
    spatialIndexMetaMap.set(index, meta);
  }
  return meta;
}

/**
 * Returns the deterministic monotonic mutation epoch associated with a `GameState.spatialIndex` snapshot.
 */
export function getSpatialIndexEpoch(index: ReadonlyMap<string, ReadonlyArray<EntityId>>): number {
  return getOrCreateSpatialMeta(index).epoch;
}

/**
 * Advances the deterministic monotonic mutation epoch for `index` (optionally inheriting `baseEpoch`)
 * and clears any lazy coarse region buckets cached on `index`.
 */
export function bumpSpatialIndexEpoch(index: ReadonlyMap<string, ReadonlyArray<EntityId>>, baseEpoch?: number): number {
  const prevEpoch = baseEpoch ?? spatialIndexMetaMap.get(index)?.epoch ?? 0;
  const nextEpoch = prevEpoch + 1;
  spatialIndexMetaMap.set(index, { epoch: nextEpoch });
  return nextEpoch;
}

/**
 * Shallow-clones a spatial index `Map` for copy-on-write mutation while preserving its inherited
 * deterministic mutation epoch so subsequent `patchSpatialIndexInPlace` calls advance monotonically.
 *
 * @param source Existing spatial index snapshot.
 * @returns Mutable shallow clone initialized with `source`'s current epoch.
 */
export function cloneSpatialIndex(
  source: ReadonlyMap<string, ReadonlyArray<EntityId>>
): Map<string, ReadonlyArray<EntityId>> {
  const cloned = new Map<string, ReadonlyArray<EntityId>>(source);
  spatialIndexMetaMap.set(cloned, { epoch: getSpatialIndexEpoch(source) });
  return cloned;
}

function getPositionFootprintKeys(pos: PositionComponent | undefined): ReadonlyArray<string> {
  if (pos === undefined) return [];
  const cells = getPositionFootprintCells(pos);
  if (cells.length === 1) {
    const cell = cells[0]!;
    return [toSpatialKey(cell.x, cell.y, cell.z)];
  }
  return cells.map((cell) => toSpatialKey(cell.x, cell.y, cell.z));
}

function sameFootprintCells(a: PositionComponent['footprintCells'], b: PositionComponent['footprintCells']): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ca = a[i]!;
    const cb = b[i]!;
    if (ca.dx !== cb.dx || ca.dy !== cb.dy || (ca.dz ?? 0) !== (cb.dz ?? 0)) {
      return false;
    }
  }
  return true;
}

function sameSpatialFootprint(a: PositionComponent | undefined, b: PositionComponent | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return (
    a.x === b.x &&
    a.y === b.y &&
    (a.z ?? 0) === (b.z ?? 0) &&
    Math.max(1, a.footprintWidth ?? 1) === Math.max(1, b.footprintWidth ?? 1) &&
    Math.max(1, a.footprintHeight ?? 1) === Math.max(1, b.footprintHeight ?? 1) &&
    Math.max(1, a.footprintDepth ?? 1) === Math.max(1, b.footprintDepth ?? 1) &&
    sameFootprintCells(a.footprintCells, b.footprintCells)
  );
}

/**
 * Incrementally patches a working `spatialIndex` Map in place with copy-on-write per touched bucket array,
 * ensuring frozen or shared prior-snapshot bucket arrays are never mutated directly.
 *
 * @param workingIndex Mutable working spatial index Map.
 * @param copiedKeys Set of bucket keys already cloned during the current transaction.
 * @param entityId Entity whose spatial footprint changed.
 * @param prevPos Previous PositionComponent (or undefined if newly added).
 * @param nextPos Next PositionComponent (or undefined if removed).
 */
export function patchSpatialIndexInPlace(
  workingIndex: Map<string, ReadonlyArray<EntityId>>,
  copiedKeys: Set<string>,
  entityId: EntityId,
  prevPos: PositionComponent | undefined,
  nextPos: PositionComponent | undefined
): void {
  if (sameSpatialFootprint(prevPos, nextPos)) return;

  for (const oldKey of getPositionFootprintKeys(prevPos)) {
    const existing = workingIndex.get(oldKey);
    if (!existing) continue;
    const filtered = existing.filter((id) => id !== entityId);
    if (filtered.length === 0) {
      workingIndex.delete(oldKey);
      copiedKeys.delete(oldKey);
    } else if (filtered.length !== existing.length) {
      workingIndex.set(oldKey, filtered);
      copiedKeys.add(oldKey);
    }
  }

  for (const newKey of getPositionFootprintKeys(nextPos)) {
    const existing = workingIndex.get(newKey);
    if (!existing) {
      workingIndex.set(newKey, [entityId]);
      copiedKeys.add(newKey);
      continue;
    }
    if (existing.includes(entityId)) continue;
    if (copiedKeys.has(newKey)) {
      (existing as EntityId[]).push(entityId);
    } else {
      workingIndex.set(newKey, [...existing, entityId]);
      copiedKeys.add(newKey);
    }
  }

  bumpSpatialIndexEpoch(workingIndex);
}

/**
 * Incrementally patches `spatialIndex` for a single entity's previous vs. next `PositionComponent` in O(k).
 *
 * @param spatialIndex Current spatial index Map.
 * @param entityId Target EntityId.
 * @param prevPos Previous PositionComponent or undefined.
 * @param nextPos Next PositionComponent or undefined.
 * @returns Updated spatial index Map (or the original reference if unchanged).
 */
export function patchSpatialIndexForEntity(
  spatialIndex: ReadonlyMap<string, ReadonlyArray<EntityId>>,
  entityId: EntityId,
  prevPos: PositionComponent | undefined,
  nextPos: PositionComponent | undefined
): ReadonlyMap<string, ReadonlyArray<EntityId>> {
  if (sameSpatialFootprint(prevPos, nextPos)) {
    return spatialIndex;
  }
  const prevEpoch = getSpatialIndexEpoch(spatialIndex);
  const nextIndex = new Map<string, ReadonlyArray<EntityId>>(spatialIndex);
  const copiedKeys = new Set<string>();
  patchSpatialIndexInPlace(nextIndex, copiedKeys, entityId, prevPos, nextPos);
  bumpSpatialIndexEpoch(nextIndex, prevEpoch);
  return nextIndex;
}

/**
 * Rebuilds the active spatial index by scanning all active entities for Position components.
 * Reserved for full save rehydration and area transitions.
 *
 * @param state The current game state.
 * @returns The updated game state with the rebuilt spatial index.
 */
export function updateSpatialIndex(state: GameState): GameState {
  const prevEpoch = getSpatialIndexEpoch(state.spatialIndex);
  const newIndex = new Map<string, EntityId[]>();
  for (const entityId of state.entities) {
    const pos = state.components.get(entityId)?.[ComponentType.Position] as PositionComponent | undefined;
    if (pos !== undefined) {
      for (const key of getPositionFootprintKeys(pos)) {
        let arr = newIndex.get(key);
        if (!arr) {
          arr = [];
          newIndex.set(key, arr);
        }
        if (!arr.includes(entityId)) {
          arr.push(entityId);
        }
      }
    }
  }
  bumpSpatialIndexEpoch(newIndex, prevEpoch);
  return { ...state, spatialIndex: newIndex };
}

/**
 * Queries entities occupying the given 3D grid coordinate via the uniform 3D spatial index.
 *
 * @param state The current game state.
 * @param x The map X coordinate.
 * @param y The map Y coordinate.
 * @param z The map Z coordinate (defaults to 0).
 * @returns Read-only array of EntityIds at `(x, y, z)`.
 */
export function getEntitiesAtPosition(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z = 0
): ReadonlyArray<EntityId> {
  return state.spatialIndex.get(toSpatialKey(x, y, z)) ?? [];
}

/** Options configuring coarse-bucketed radius queries over `GameState.spatialIndex`. */
export interface SpatialRadiusQueryOptions {
  /** Maximum inclusive vertical `|dz|` delta (defaults to `radius` when `includeAllZ` is false). */
  readonly maxDz?: number | undefined;
  /** When true, ignores Z differences and searches across all Z strata present in the index. */
  readonly includeAllZ?: boolean | undefined;
  /** Optional entity ID excluded from results (e.g. querying entity itself). */
  readonly excludeEntityId?: EntityId | undefined;
}

function getOrBuildSpatialBuckets(
  index: ReadonlyMap<string, ReadonlyArray<EntityId>>
): ReadonlyMap<string, ReadonlySet<EntityId>> {
  const meta = getOrCreateSpatialMeta(index);
  if (meta.buckets) {
    return meta.buckets;
  }
  const buckets = new Map<string, Set<EntityId>>();
  for (const [key, ids] of index.entries()) {
    if (ids.length === 0) continue;
    const firstComma = key.indexOf(',');
    const secondComma = key.indexOf(',', firstComma + 1);
    if (firstComma < 0 || secondComma < 0) continue;
    const x = Number(key.slice(0, firstComma));
    const y = Number(key.slice(firstComma + 1, secondComma));
    const z = Number(key.slice(secondComma + 1));
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const bx = Math.floor(x / SPATIAL_BUCKET_SIZE);
    const by = Math.floor(y / SPATIAL_BUCKET_SIZE);
    const bKey = `${bx},${by},${z}`;
    let set = buckets.get(bKey);
    if (!set) {
      set = new Set<EntityId>();
      buckets.set(bKey, set);
    }
    for (const id of ids) {
      set.add(id);
    }
  }
  meta.buckets = buckets;
  return buckets;
}

/**
 * Queries all unique entities occupying any cell within Chebyshev horizontal `radius` (and vertical `maxDz`)
 * around `(x, y, z)` using lazy `8x8` coarse spatial buckets attached via `WeakMap` to `state.spatialIndex`.
 *
 * @param state Current readonly GameState.
 * @param x Center X coordinate.
 * @param y Center Y coordinate.
 * @param z Center Z coordinate (defaults to `0`).
 * @param radius Inclusive Chebyshev search radius (`>= 0`).
 * @param options Optional Z bounds and self-exclusion filters.
 * @returns Deduplicated array of candidate `EntityId`s within the bounding radius.
 */
export function queryEntitiesInRadius(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z = 0,
  radius = 0,
  options?: SpatialRadiusQueryOptions
): ReadonlyArray<EntityId> {
  const safeRadius = Math.max(0, Math.ceil(radius));
  const excludeId = options?.excludeEntityId;
  const includeAllZ = options?.includeAllZ === true;
  const maxDz = options?.maxDz !== undefined ? Math.max(0, Math.ceil(options.maxDz)) : safeRadius;

  if (safeRadius === 0 && !includeAllZ && maxDz === 0) {
    const exact = getEntitiesAtPosition(state, x, y, z);
    if (excludeId === undefined) return exact;
    return exact.filter((id) => id !== excludeId);
  }

  const buckets = getOrBuildSpatialBuckets(state.spatialIndex);
  const minBx = Math.floor((x - safeRadius) / SPATIAL_BUCKET_SIZE);
  const maxBx = Math.floor((x + safeRadius) / SPATIAL_BUCKET_SIZE);
  const minBy = Math.floor((y - safeRadius) / SPATIAL_BUCKET_SIZE);
  const maxBy = Math.floor((y + safeRadius) / SPATIAL_BUCKET_SIZE);

  const candidateIds = new Set<EntityId>();
  if (includeAllZ) {
    for (const [bKey, ids] of buckets.entries()) {
      const firstComma = bKey.indexOf(',');
      const secondComma = bKey.indexOf(',', firstComma + 1);
      if (firstComma < 0 || secondComma < 0) continue;
      const bx = Number(bKey.slice(0, firstComma));
      const by = Number(bKey.slice(firstComma + 1, secondComma));
      if (bx < minBx || bx > maxBx || by < minBy || by > maxBy) continue;
      for (const id of ids) {
        if (id !== excludeId) candidateIds.add(id);
      }
    }
  } else {
    const minZ = z - maxDz;
    const maxZ = z + maxDz;
    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let by = minBy; by <= maxBy; by++) {
        for (let bx = minBx; bx <= maxBx; bx++) {
          const ids = buckets.get(`${bx},${by},${cz}`);
          if (!ids) continue;
          for (const id of ids) {
            if (id !== excludeId) candidateIds.add(id);
          }
        }
      }
    }
  }

  const results: EntityId[] = [];
  for (const id of candidateIds) {
    const pos = state.components.get(id)?.[ComponentType.Position] as PositionComponent | undefined;
    if (!pos) continue;
    const cells = getPositionFootprintCells(pos);
    for (const cell of cells) {
      const hDist = Math.max(Math.abs(cell.x - x), Math.abs(cell.y - y));
      const dz = Math.abs(cell.z - z);
      if (hDist <= safeRadius && (includeAllZ || dz <= maxDz)) {
        results.push(id);
        break;
      }
    }
  }
  return results;
}
