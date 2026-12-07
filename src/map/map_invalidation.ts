/**
 * @file Canonical Console map-mutation SPOC (`mutateMapTile` / `mutateMapTilesBatch`) and invalidation hook registry.
 * Marks `fovNeedsUpdate`, bumps `mapMutationEpoch`, and notifies registered navigation/exposure/anchor cache listeners
 * without introducing upward imports from `src/map/` into `src/ai/` or `src/systems/`.
 */

import type { GameMap, GameState } from '../types/game-state.types.ts';
import { setTileIdAt } from './map_accessor.ts';

/** Single tile replacement entry accepted by `mutateMapTilesBatch`. */
export interface MapTileEdit {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly tileId: string;
}

/** Context payload broadcast to derived-cache invalidation listeners on tile layout edits. */
export interface MapInvalidationEvent {
  readonly areaId: string;
  readonly nextMap: Readonly<GameMap>;
  readonly edits: ReadonlyArray<MapTileEdit>;
}

/** Listener invoked whenever `mutateMapTile` or `mutateMapTilesBatch` mutates one or more map tiles. */
export type MapInvalidationListener = (event: MapInvalidationEvent) => void;

const mapInvalidationListeners = new Set<MapInvalidationListener>();

/**
 * Registers a derived-cache listener invoked on real tile mutations (`mutateMapTile` / `mutateMapTilesBatch`).
 * Returns an unsubscribe callback.
 */
export function registerMapInvalidationListener(listener: MapInvalidationListener): () => void {
  mapInvalidationListeners.add(listener);
  return () => {
    mapInvalidationListeners.delete(listener);
  };
}

/**
 * Emits a map-invalidation notification to all registered derived-cache listeners (or clears caches cleanly).
 */
export function notifyMapInvalidationListeners(event: MapInvalidationEvent): void {
  for (const listener of mapInvalidationListeners) {
    listener(event);
  }
}

/**
 * Canonical SPOC for mutating a single tile on `GameState.map`:
 * updates tile storage, increments `mapMutationEpoch`, marks `fovNeedsUpdate: true`,
 * and notifies all registered navigation/exposure/anchor cache listeners.
 * Returns the original `state` reference unchanged when no tile actually changed.
 */
export function mutateMapTile(state: GameState, x: number, y: number, tileId: string, z = 0): GameState {
  const nextMap = setTileIdAt(state.map, x, y, tileId, z);
  if (nextMap === state.map) {
    return state;
  }
  const edits: ReadonlyArray<MapTileEdit> = [{ x, y, z, tileId }];
  notifyMapInvalidationListeners({ areaId: state.currentAreaId, nextMap, edits });
  return {
    ...state,
    map: nextMap,
    fovNeedsUpdate: true
  };
}

/**
 * Canonical SPOC for applying a batch of tile mutations on `GameState.map`,
 * coalescing cache invalidation notifications into a single emission when at least one tile changed.
 */
export function mutateMapTilesBatch(state: GameState, edits: ReadonlyArray<MapTileEdit>): GameState {
  if (edits.length === 0) return state;
  let workingMap = state.map;
  const applied: MapTileEdit[] = [];
  for (const edit of edits) {
    const z = edit.z ?? 0;
    const updated = setTileIdAt(workingMap, edit.x, edit.y, edit.tileId, z);
    if (updated !== workingMap) {
      workingMap = updated;
      applied.push({ x: edit.x, y: edit.y, z, tileId: edit.tileId });
    }
  }
  if (applied.length === 0) {
    return state;
  }
  notifyMapInvalidationListeners({ areaId: state.currentAreaId, nextMap: workingMap, edits: applied });
  return {
    ...state,
    map: workingMap,
    fovNeedsUpdate: true
  };
}
