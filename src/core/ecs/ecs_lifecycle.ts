import {
  ComponentType,
  type AIComponent,
  type InventoryComponent,
  type EquipmentComponent,
  type ItemComponent,
  type ShopComponent,
  type ControllerLinkComponent,
  type PositionComponent,
  type PropertyOverlayComponent,
  type ResourcePoolComponent,
  type ResourcePoolEntry,
  type ResourceRefreshCycle
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { addComponent, getComponent, patchSpatialIndexInPlace, removeComponent, removeEntity } from './ecs_core.ts';

/** Extensible callback returning additional owned/referenced entity IDs from `currentId` (e.g. labor jobs, households). */
export type ExtraEntityRefCollector = (state: Readonly<GameState>, entityId: EntityId) => ReadonlyArray<EntityId>;

/**
 * Evaluates declaratively whether a controlled entity (`ControllerLinkComponent`) should migrate
 * across area transitions and stay pinned in active chunk memory with its controller:
 * 1. If `link.stance === 'hold'`, the entity is explicitly ordered to hold its position in the current area (`false`).
 * 2. If `link.followsAcrossAreas` is explicitly boolean on the link, returns `link.followsAcrossAreas`.
 * 3. If the entity has an `AIComponent` referencing a campaign AI profile:
 *    - If `profile.followsControllerAcrossAreas` is explicitly boolean, returns `profile.followsControllerAcrossAreas`.
 *    - If the profile defines a `'follow'` behavior entry with an explicit `followsAcrossAreas` boolean, returns it.
 * 4. Otherwise defaults to `true` (linked companions, summons, and thralls travel with their controller unless opted out).
 *
 * @param state Current immutable GameState.
 * @param entityId Controlled entity ID.
 * @param link The controlled entity's `ControllerLinkComponent`.
 * @returns True when the entity travels with its controller across area/chunk boundaries.
 */
export function shouldControlledEntityFollowAcrossAreas(
  state: Readonly<GameState>,
  entityId: EntityId,
  link: ControllerLinkComponent
): boolean {
  if (link.stance === 'hold') {
    return false;
  }
  if (typeof link.followsAcrossAreas === 'boolean') {
    return link.followsAcrossAreas;
  }
  const aiComp = getComponent(state, entityId, ComponentType.AI) as AIComponent | undefined;
  const aiProfile = aiComp ? state.campaign?.ai?.[aiComp.profileId] : undefined;
  if (aiProfile) {
    if (typeof aiProfile.followsControllerAcrossAreas === 'boolean') {
      return aiProfile.followsControllerAcrossAreas;
    }
    const followBehavior = aiProfile.behaviors.find((behavior) => behavior.behaviorId === 'follow');
    if (followBehavior && typeof followBehavior.followsAcrossAreas === 'boolean') {
      return followBehavior.followsAcrossAreas;
    }
  }
  return true;
}

/**
 * Recursively collects a root entity ID and all owned child entity IDs
 * referenced in Inventory, Equipment, Shop, Sockets, following ControllerLinks, and any optional `extraCollectors`.
 *
 * @param state The current game state.
 * @param rootEntityId The ID of the root entity to inspect.
 * @param extraCollectors Optional extensible collectors for subsystem-specific entity references.
 * @returns An array containing the root entity ID and all recursively owned entity IDs.
 */
export function collectOwnedEntityIds(
  state: GameState,
  rootEntityId: EntityId,
  extraCollectors?: ReadonlyArray<ExtraEntityRefCollector>
): ReadonlyArray<EntityId> {
  const visited = new Set<EntityId>();
  const queue: EntityId[] = [rootEntityId];

  while (queue.length > 0) {
    const currentId = queue.shift();
    if (currentId === undefined || visited.has(currentId)) continue;
    visited.add(currentId);

    const inv = getComponent(state, currentId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (inv) {
      for (const itemId of inv.items) {
        if (!visited.has(itemId)) queue.push(itemId);
      }
    }

    const equip = getComponent(state, currentId, ComponentType.Equipment) as EquipmentComponent | undefined;
    if (equip) {
      for (const slot of equip.slots) {
        if (slot.equippedItem !== null && !visited.has(slot.equippedItem)) {
          queue.push(slot.equippedItem);
        }
      }
    }

    const shop = getComponent(state, currentId, ComponentType.Shop) as ShopComponent | undefined;
    if (shop) {
      for (const itemId of shop.inventory) {
        if (!visited.has(itemId)) queue.push(itemId);
      }
    }

    const itemComp = getComponent(state, currentId, ComponentType.Item) as ItemComponent | undefined;
    if (itemComp?.attachedSockets) {
      for (const socketId of itemComp.attachedSockets) {
        if (!visited.has(socketId)) queue.push(socketId);
      }
    }

    // Traverse companion, minion, and summon links where currentId is the controller and the entity follows across areas
    for (const candidateId of state.entities) {
      if (visited.has(candidateId)) continue;
      const link = getComponent(state, candidateId, ComponentType.ControllerLink) as
        ControllerLinkComponent | undefined;
      if (
        link &&
        link.controllerEntityId === currentId &&
        shouldControlledEntityFollowAcrossAreas(state, candidateId, link)
      ) {
        queue.push(candidateId);
      }
    }

    if (extraCollectors) {
      for (const collector of extraCollectors) {
        for (const extraId of collector(state, currentId)) {
          if (!visited.has(extraId)) queue.push(extraId);
        }
      }
    }
  }

  return Array.from(visited);
}

/**
 * Restores any equipment slots marked `suppressed: true` on `entityId` (for example after an
 * overlay transformation expires or ends).
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor entity ID.
 * @returns Updated GameState with suppressed equipment slots restored.
 */
export function restoreSuppressedEquipmentSlots(state: GameState, entityId: EntityId): GameState {
  const equipCmp = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equipCmp || !equipCmp.slots.some((s) => s.suppressed === true)) {
    return state;
  }

  const restoredSlots = equipCmp.slots.map((slot) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { suppressed, ...rest } = slot;
    return rest;
  });

  return addComponent(state, entityId, {
    ...equipCmp,
    slots: restoredSlots
  });
}

/**
 * Ticks non-permanent `itemOverlays` durations on a single item entity by `elapsedTurns`,
 * pruning expired entries while preserving permanent overlays.
 *
 * @param state Current GameState.
 * @param entityId Item entity ID to inspect.
 * @param elapsedTurns Number of turns elapsed (defaults to `1`).
 * @returns Updated GameState.
 */
export function tickEntityItemOverlays(state: GameState, entityId: EntityId, elapsedTurns = 1): GameState {
  if (elapsedTurns <= 0) return state;
  const itemComp = getComponent(state, entityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp?.itemOverlays || itemComp.itemOverlays.length === 0) {
    return state;
  }

  let changed = false;
  const nextOverlays = itemComp.itemOverlays.flatMap((entry) => {
    if (entry.isPermanent === true) {
      return [entry];
    }
    const nextRemaining = entry.remainingTurns - elapsedTurns;
    changed = true;
    if (nextRemaining <= 0) {
      return [];
    }
    return [{ ...entry, remainingTurns: nextRemaining }];
  });

  if (!changed) return state;
  if (nextOverlays.length === 0) {
    const { itemOverlays: _cleared, ...rest } = itemComp;
    return addComponent(state, entityId, rest);
  }
  return addComponent(state, entityId, {
    ...itemComp,
    itemOverlays: nextOverlays
  });
}

/**
 * Ticks duration counters on PropertyOverlayComponents by `elapsedTurns` and manages expiration
 * of ControllerLinkComponents. Expired overlays restore suppressed equipment slots; expired
 * temporary summons are despawned. Also decays temporary `ItemComponent.itemOverlays`.
 *
 * @param state The current game state.
 * @param elapsedTurns Number of turns elapsed (defaults to `1`).
 * @returns The updated game state.
 */
export function tickControllerLinksAndOverlays(state: GameState, elapsedTurns = 1): GameState {
  if (elapsedTurns <= 0) return state;
  let nextState = state;

  for (const entityId of nextState.entities) {
    nextState = tickEntityItemOverlays(nextState, entityId, elapsedTurns);

    // Tick property overlay
    const overlay = getComponent(nextState, entityId, ComponentType.PropertyOverlay) as
      PropertyOverlayComponent | undefined;
    if (overlay && overlay.durationTurns !== undefined) {
      const nextDuration = overlay.durationTurns - elapsedTurns;
      if (nextDuration <= 0) {
        nextState = removeComponent(nextState, entityId, ComponentType.PropertyOverlay);
        nextState = restoreSuppressedEquipmentSlots(nextState, entityId);
      } else {
        nextState = addComponent(nextState, entityId, {
          ...overlay,
          durationTurns: nextDuration
        });
      }
    }

    // Check controller link expiration
    const link = getComponent(nextState, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    if (link) {
      const controllerExists = nextState.entities.includes(link.controllerEntityId);
      const isExpired = link.expirationTurn !== undefined && nextState.globalTurn >= link.expirationTurn;
      const isTemporary = link.tags.includes('summon') || link.tags.includes('temporary_ally');
      if (isExpired || (!controllerExists && isTemporary)) {
        nextState = removeEntity(nextState, entityId);
      }
    }
  }

  return nextState;
}

/**
 * Consumes charges from a named resource pool on an entity's ResourcePoolComponent.
 *
 * @param state Current GameState.
 * @param entityId Target entity ID.
 * @param poolId Resource pool identifier (e.g. 'rage', 'turn_undead', 'wild_shape', 'ki').
 * @param amount Number of charges to expend (default 1).
 * @returns Object with allowed flag and updated GameState.
 */
export function consumeResourcePool(
  state: GameState,
  entityId: EntityId,
  poolId: string,
  amount = 1
): { readonly allowed: boolean; readonly state: GameState } {
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const entry = poolComp?.pools[poolId];
  if (!poolComp || !entry || entry.current < amount) {
    return { allowed: false, state };
  }

  const nextState = addComponent(state, entityId, {
    ...poolComp,
    pools: {
      ...poolComp.pools,
      [poolId]: {
        ...entry,
        current: entry.current - amount
      }
    }
  });

  return { allowed: true, state: nextState };
}

/**
 * Refreshes all resource pools on an entity matching the specified refresh cycle
 * (or where `resetOnRest === true` when cycle is `'rest_8h'`).
 *
 * @param state Current GameState.
 * @param entityId Target entity ID.
 * @param cycle Refresh cycle trigger ('round' | 'encounter' | 'short_rest' | 'rest_8h').
 * @returns Updated GameState.
 */
export function refreshResourcePools(state: GameState, entityId: EntityId, cycle: ResourceRefreshCycle): GameState {
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  if (!poolComp) return state;

  const nextPools: Record<string, ResourcePoolEntry> = {};
  let changed = false;

  for (const [poolId, entry] of Object.entries(poolComp.pools)) {
    const isLevelOnlyPool = entry.refreshCycle === 'on_level_up';
    const matchesCycle = isLevelOnlyPool
      ? cycle === 'on_level_up'
      : entry.refreshCycle === cycle ||
        cycle === 'rest_8h' ||
        (cycle === 'short_rest' && (entry.refreshCycle === 'encounter' || entry.refreshCycle === 'round')) ||
        (cycle === 'encounter' && entry.refreshCycle === 'round');
    if (matchesCycle && entry.current !== entry.max) {
      nextPools[poolId] = { ...entry, current: entry.max };
      changed = true;
    } else {
      nextPools[poolId] = entry;
    }
  }

  if (!changed) return state;
  return addComponent(state, entityId, {
    ...poolComp,
    pools: nextPools
  });
}

/**
 * Recursively moves an entity and all entities it owns (inventory, equipment, shop) into persistent storage (Limbo).
 * @param state The current game state.
 * @param rootEntityId The ID of the root entity to move.
 * @param targetAreaId The area ID to associate with the persistent records.
 * @returns The updated game state.
 */
export function moveToLimbo(state: GameState, rootEntityId: EntityId, targetAreaId: string): GameState {
  const nextState = state;
  const toMove = new Set<EntityId>(collectOwnedEntityIds(state, rootEntityId));

  const nextActiveEntities = nextState.entities.filter((id) => !toMove.has(id));
  const nextActiveComponents = new Map(nextState.components);
  const nextPersistent = new Map(nextState.persistentEntities);
  const nextSpatialIndex = new Map(nextState.spatialIndex);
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
    ...nextState,
    entities: nextActiveEntities,
    components: nextActiveComponents,
    spatialIndex: nextSpatialIndex,
    persistentEntities: nextPersistent
  };
}
