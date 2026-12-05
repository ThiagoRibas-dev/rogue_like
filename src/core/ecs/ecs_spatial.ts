import { ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { toSpatialKey } from '../../utils/grid.ts';

function getPositionFootprintKeys(pos: PositionComponent | undefined): ReadonlyArray<string> {
  if (pos === undefined) return [];
  const z = pos.z ?? 0;
  const footprintWidth = Math.max(1, pos.footprintWidth ?? 1);
  const footprintHeight = Math.max(1, pos.footprintHeight ?? 1);
  const footprintDepth = Math.max(1, pos.footprintDepth ?? 1);
  if (footprintWidth === 1 && footprintHeight === 1 && footprintDepth === 1) {
    return [toSpatialKey(pos.x, pos.y, z)];
  }
  const keys: string[] = [];
  for (let dz = 0; dz < footprintDepth; dz++) {
    for (let dy = 0; dy < footprintHeight; dy++) {
      for (let dx = 0; dx < footprintWidth; dx++) {
        keys.push(toSpatialKey(pos.x + dx, pos.y + dy, z + dz));
      }
    }
  }
  return keys;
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
    Math.max(1, a.footprintDepth ?? 1) === Math.max(1, b.footprintDepth ?? 1)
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
  const nextIndex = new Map<string, ReadonlyArray<EntityId>>(spatialIndex);
  const copiedKeys = new Set<string>();
  patchSpatialIndexInPlace(nextIndex, copiedKeys, entityId, prevPos, nextPos);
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
export function getEntitiesAtPosition(state: GameState, x: number, y: number, z = 0): ReadonlyArray<EntityId> {
  return state.spatialIndex.get(toSpatialKey(x, y, z)) ?? [];
}
