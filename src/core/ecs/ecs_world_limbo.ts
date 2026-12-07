import { ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { collectOwnedEntityIds } from './ecs_ownership.ts';
import { cloneSpatialIndex, patchSpatialIndexInPlace } from './ecs_spatial.ts';
import { relocateEntityToActiveArea } from './ecs_world_relocation.ts';
import { locateEntityInWorld } from './ecs_world_storage.ts';

/**
 * Recursively moves an active entity and its owned closure (inventory, equipment, shop,
 * attached sockets, and following companions) into `state.persistentEntities` (Limbo).
 *
 * @param state The current game state.
 * @param rootEntityId The ID of the root entity to move.
 * @param targetAreaId The area ID to associate with the persistent records.
 * @returns The updated game state.
 */
export function moveToLimbo(state: GameState, rootEntityId: EntityId, targetAreaId: string): GameState {
  const toMove = new Set<EntityId>(collectOwnedEntityIds(state, rootEntityId));
  const nextActiveEntities = state.entities.filter((id) => !toMove.has(id));
  const nextActiveComponents = new Map(state.components);
  const nextPersistent = new Map(state.persistentEntities);
  const nextSpatialIndex = cloneSpatialIndex(state.spatialIndex);
  const copiedKeys = new Set<string>();

  for (const id of toMove) {
    const comps = nextActiveComponents.get(id);
    if (comps) {
      const prevPos = comps[ComponentType.Position] as PositionComponent | undefined;
      if (prevPos !== undefined) {
        patchSpatialIndexInPlace(nextSpatialIndex, copiedKeys, id, prevPos, undefined);
      }
      nextPersistent.set(id, { areaId: targetAreaId, components: comps });
      nextActiveComponents.delete(id);
    }
  }

  return {
    ...state,
    entities: nextActiveEntities,
    components: nextActiveComponents,
    spatialIndex: nextSpatialIndex,
    persistentEntities: nextPersistent
  };
}

/**
 * Wakes a dormant entity (and its owned items/companions) from `state.persistentEntities` or
 * `state.map.chunkGrid.evictedChunkEntities` into the active floor, preserving existing coordinates.
 *
 * @param state Current immutable GameState.
 * @param entityId Target EntityId to wake into the active area.
 * @returns `{ state, woken }`.
 */
export function wakeEntityIntoActiveArea(
  state: GameState,
  entityId: EntityId
): { readonly state: GameState; readonly woken: boolean } {
  const located = locateEntityInWorld(state, entityId);
  if (!located) return { state, woken: false };
  if (located.bucket === 'active') return { state, woken: true };
  if (located.bucket !== 'persistent' && located.bucket !== 'active_evicted') {
    return { state, woken: false };
  }
  const result = relocateEntityToActiveArea(state, entityId, {
    position: { mode: 'preserve' },
    includeOwned: true,
    includeFollowingCompanions: true
  });
  return { state: result.state, woken: result.relocated };
}
