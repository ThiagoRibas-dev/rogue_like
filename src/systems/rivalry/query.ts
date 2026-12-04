import type { GameState, EntityId } from '../../types/game-state.types.ts';
import {
  ComponentType,
  type Component,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type NemesisComponent,
  type PositionComponent,
  type ShopComponent
} from '../../types/components.types.ts';
import {
  collectOwnedEntityIds,
  locateEntityInWorld,
  someWorldEntityComponents,
  updateEntityComponentsInWorld,
  updateSpatialIndex
} from '../../core/ecs.ts';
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

function collectOwnedFromComponentMap(
  rootId: EntityId,
  lookup: (id: EntityId) => Record<string, Component> | undefined
): Set<EntityId> {
  const owned = new Set<EntityId>([rootId]);
  const queue: EntityId[] = [rootId];
  while (queue.length > 0) {
    const currentId = queue.pop()!;
    const comps = lookup(currentId);
    if (!comps) continue;
    const inv = comps[ComponentType.Inventory] as InventoryComponent | undefined;
    if (inv) {
      for (const itemId of inv.items) {
        if (!owned.has(itemId)) {
          owned.add(itemId);
          queue.push(itemId);
        }
      }
    }
    const eq = comps[ComponentType.Equipment] as EquipmentComponent | undefined;
    if (eq) {
      for (const slot of eq.slots) {
        if (slot.equippedItem !== null && !owned.has(slot.equippedItem)) {
          owned.add(slot.equippedItem);
          queue.push(slot.equippedItem);
        }
      }
    }
    const shop = comps[ComponentType.Shop] as ShopComponent | undefined;
    if (shop) {
      for (const itemId of shop.inventory) {
        if (!owned.has(itemId)) {
          owned.add(itemId);
          queue.push(itemId);
        }
      }
    }
    const item = comps[ComponentType.Item] as ItemComponent | undefined;
    if (item?.attachedSockets) {
      for (const sockId of item.attachedSockets) {
        if (!owned.has(sockId)) {
          owned.add(sockId);
          queue.push(sockId);
        }
      }
    }
  }
  return owned;
}

/**
 * Removes an entity and its owned item entities completely from the game state
 * (active entities, persistent registry, or inactive floors).
 * @param state The current global game state.
 * @param entityId The ID of the entity to delete.
 * @returns The updated global game state.
 */
export function removeNemesisEntity(state: GameState, entityId: EntityId): GameState {
  let nextState = state;

  // 1. Remove from active entities (including owned items)
  if (nextState.entities.includes(entityId)) {
    const toRemove = new Set<EntityId>(collectOwnedEntityIds(nextState, entityId));
    const nextComponents = new Map(nextState.components);
    for (const id of toRemove) {
      nextComponents.delete(id);
    }
    nextState = {
      ...nextState,
      entities: nextState.entities.filter((id) => !toRemove.has(id)),
      components: nextComponents
    };
    nextState = updateSpatialIndex(nextState);
  }

  // 2. Remove from persistent entities (including owned items in limbo)
  if (nextState.persistentEntities.has(entityId)) {
    const toRemove = collectOwnedFromComponentMap(entityId, (id) => nextState.persistentEntities.get(id)?.components);
    const nextPersistent = new Map(nextState.persistentEntities);
    for (const id of toRemove) {
      nextPersistent.delete(id);
    }
    nextState = {
      ...nextState,
      persistentEntities: nextPersistent
    };
  }

  // 3. Remove from other areas (including owned items)
  let modifiedArea = false;
  const nextAreas = new Map(nextState.areas);
  for (const [areaId, areaData] of nextState.areas.entries()) {
    if (areaData.entities.includes(entityId)) {
      const toRemove = collectOwnedFromComponentMap(entityId, (id) => areaData.components.get(id));
      const nextAreaEntities = areaData.entities.filter((id) => !toRemove.has(id));
      const nextAreaComponents = new Map(areaData.components);
      for (const id of toRemove) {
        nextAreaComponents.delete(id);
      }

      const nextSpatialIndex = new Map<string, EntityId[]>();
      for (const id of nextAreaEntities) {
        const pos = nextAreaComponents.get(id)?.[ComponentType.Position] as PositionComponent | undefined;
        if (pos) {
          const key = `${pos.x},${pos.y}`;
          let arr = nextSpatialIndex.get(key);
          if (!arr) {
            arr = [];
            nextSpatialIndex.set(key, arr);
          }
          arr.push(id);
        }
      }

      nextAreas.set(areaId, {
        ...areaData,
        entities: nextAreaEntities,
        components: nextAreaComponents,
        spatialIndex: nextSpatialIndex
      });
      modifiedArea = true;
    }
  }

  if (modifiedArea) {
    nextState = {
      ...nextState,
      areas: nextAreas
    };
  }

  return nextState;
}

/**
 * Finds all nemeses registered in the global game state across all 5 world storage buckets
 * (active, persistent, inactive areas, and evicted streaming chunks).
 * @param state The current global game state.
 * @returns A list of brief nemesis information descriptors.
 */
export function findAllNemeses(state: GameState): ReadonlyArray<NemesisInfo> {
  const result: NemesisInfo[] = [];
  someWorldEntityComponents(state, (entityId, comps) => {
    const nemesis = comps[ComponentType.Nemesis] as NemesisComponent | undefined;
    if (nemesis) {
      result.push({
        entityId,
        hierarchyId: nemesis.hierarchyId,
        rankId: nemesis.rankId,
        tier: nemesis.tier
      });
    }
    return false;
  });
  return result;
}
