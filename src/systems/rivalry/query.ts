import type { GameState, EntityId } from '../../types/game-state.types.ts';
import { ComponentType, type Component, type NemesisComponent } from '../../types/components.types.ts';
import { collectOwnedEntityIds } from '../../core/ecs/ecs_ownership.ts';
import { removeEntityFromWorld } from '../../core/ecs/ecs_world_removal.ts';
import { locateEntityInWorld, updateEntityComponentsInWorld } from '../../core/ecs/ecs_world_storage.ts';
import { forEachWorldEntity } from '../../core/ecs/ecs_world_traversal.ts';
import type { NemesisInfo } from '../../types/rivalry.types.ts';

/**
 * Searches all 5 world storage buckets (active entities, persistent limbo, inactive area data,
 * and evicted streaming chunks) to locate the components of a given entity.
 * @param state The current global game state.
 * @param entityId The ID of the target entity.
 * @returns The location and components map if found, undefined otherwise.
 */
export function findNemesisComponents(
  state: GameState,
  entityId: EntityId
):
  | {
      readonly location: 'active' | 'persistent' | 'area';
      readonly areaId?: string;
      readonly components: Record<string, Component>;
    }
  | undefined {
  const located = locateEntityInWorld(state, entityId);
  if (!located) return undefined;
  if (located.bucket === 'active' || located.bucket === 'active_evicted') {
    return { location: 'active', components: { ...located.components } };
  }
  if (located.bucket === 'persistent') {
    return { location: 'persistent', components: { ...located.components } };
  }
  return {
    location: 'area',
    areaId: located.areaId,
    components: { ...located.components }
  };
}

/**
 * Updates the components of an entity wherever it resides across all 5 world storage buckets.
 * @param state The current global game state.
 * @param entityId The ID of the entity to update.
 * @param updater The function that mutates/replaces component mappings.
 * @returns The updated global game state.
 */
export function updateNemesisComponents(
  state: GameState,
  entityId: EntityId,
  updater: (components: Record<string, Component>) => Record<string, Component>
): GameState {
  return updateEntityComponentsInWorld(state, entityId, (comps) => updater({ ...comps }));
}

/**
 * Removes an entity and its owned closure completely across all 5 world storage buckets
 * (active, persistent, active_evicted, inactive areas, and evicted chunks in inactive areas).
 * @param state The current global game state.
 * @param entityId The ID of the entity to delete.
 * @returns The updated global game state.
 */
export function removeNemesisEntity(state: GameState, entityId: EntityId): GameState {
  if (!locateEntityInWorld(state, entityId)) return state;
  const toRemove = collectOwnedEntityIds(state, entityId);
  return removeEntityFromWorld(state, toRemove).state;
}

/**
 * Finds all nemeses registered in the global game state across all 5 world storage buckets
 * (active, persistent, inactive areas, and evicted streaming chunks).
 * @param state The current global game state.
 * @returns A list of brief nemesis information descriptors.
 */
export function findAllNemeses(state: GameState): ReadonlyArray<NemesisInfo> {
  const result: NemesisInfo[] = [];
  forEachWorldEntity(state, (entityId, comps) => {
    const nemesis = comps[ComponentType.Nemesis] as NemesisComponent | undefined;
    if (nemesis) {
      result.push({
        entityId,
        hierarchyId: nemesis.hierarchyId,
        rankId: nemesis.rankId,
        tier: nemesis.tier
      });
    }
  });
  return result;
}
