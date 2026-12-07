/**
 * @file Centralized derived-world-cache invalidation SPOC (`invalidateDerivedWorldCaches`).
 * Clears HPA* region graphs, shared Dijkstra flow fields, registered map invalidation listeners
 * (exposure index, cross-area caches), and flags active FOV for recomputation.
 */

import { clearFlowFieldCache } from '../ai/flow_field.ts';
import { notifyMapInvalidationListeners } from '../map/map_invalidation.ts';
import { clearRegionGraphCache } from '../map/region_graph.ts';
import type { GameState } from '../types/game-state.types.ts';

type ExposureCacheClearer = (areaId?: string) => void;
const additionalDerivedCacheClearers = new Set<ExposureCacheClearer>();

/**
 * Registers an extra derived cache invalidator (such as area exposure index) invoked by
 * {@link invalidateDerivedWorldCaches} without creating cyclic imports.
 */
export function registerDerivedWorldCacheClearer(clearer: ExposureCacheClearer): () => void {
  additionalDerivedCacheClearers.add(clearer);
  return () => {
    additionalDerivedCacheClearers.delete(clearer);
  };
}

/**
 * Invalidates all derived spatial/navigation/visibility/exposure caches on bulk world advances,
 * area transitions, or destructive world mutations, returning updated `GameState` with `fovNeedsUpdate: true`.
 */
export function invalidateDerivedWorldCaches(state: GameState, areaId?: string): GameState {
  clearRegionGraphCache();
  clearFlowFieldCache();
  for (const clearer of additionalDerivedCacheClearers) {
    clearer(areaId);
  }
  notifyMapInvalidationListeners({
    areaId: areaId ?? state.currentAreaId,
    nextMap: state.map,
    edits: []
  });
  return state.fovNeedsUpdate ? state : { ...state, fovNeedsUpdate: true };
}
