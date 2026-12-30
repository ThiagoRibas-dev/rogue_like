import {
  type AIComponent,
  type Component,
  ComponentType,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ShopComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { DormantChunkEntityRecord, OwnedDormantEntityRecord } from '../../types/world-chunk.types.ts';
import { resolveCompanionStanceProfile } from '../../utils/companion_profiles.ts';
import { getWorldEntityComponent, locateEntityInWorld, type WorldEntityLocation } from './ecs_world_storage.ts';

/** Extensible callback returning additional owned/referenced entity IDs from `currentId` (used by `save.ts` GC). */
export type ExtraEntityRefCollector = (state: Readonly<GameState>, entityId: EntityId) => ReadonlyArray<EntityId>;

/** Optional filters controlling `collectOwnedEntityIds` traversal. */
export interface CollectOwnedOptions {
  /** Include linked followers where `shouldControlledEntityFollowAcrossAreas` is true (`default: true`). */
  readonly includeLinkedFollowers?: boolean | undefined;
}

/**
 * Evaluates declaratively whether a controlled entity (`ControllerLinkComponent`) should migrate
 * across area transitions and stay pinned in active chunk memory with its controller.
 *
 * @param state Current readonly GameState.
 * @param entityId Controlled entity ID.
 * @param link The controlled entity's `ControllerLinkComponent`.
 * @returns True when the entity travels with its controller across area/chunk boundaries.
 */
export function shouldControlledEntityFollowAcrossAreas(
  state: Readonly<GameState>,
  entityId: EntityId,
  link: ControllerLinkComponent
): boolean {
  if (!resolveCompanionStanceProfile(link.stance).followsAcrossAreas) return false;
  if (typeof link.followsAcrossAreas === 'boolean') return link.followsAcrossAreas;
  const aiComp = getWorldEntityComponent(state, entityId, ComponentType.AI) as AIComponent | undefined;
  const aiProfile = aiComp ? state.campaign?.ai?.[aiComp.profileId] : undefined;
  if (aiProfile) {
    if (typeof aiProfile.followsControllerAcrossAreas === 'boolean') return aiProfile.followsControllerAcrossAreas;
    const followBehavior = aiProfile.behaviors.find((b) => b.behaviorId === 'follow');
    if (
      followBehavior &&
      'followsAcrossAreas' in followBehavior &&
      typeof followBehavior.followsAcrossAreas === 'boolean'
    ) {
      return followBehavior.followsAcrossAreas;
    }
  }
  return true;
}

function pushDirectOwnedIdsFromComponents(
  comps: Readonly<Record<string, Component>>,
  visited: ReadonlySet<EntityId>,
  queue: EntityId[]
): void {
  const inv = comps[ComponentType.Inventory] as InventoryComponent | undefined;
  if (inv) for (const id of inv.items) if (!visited.has(id)) queue.push(id);
  const equip = comps[ComponentType.Equipment] as EquipmentComponent | undefined;
  if (equip)
    for (const s of equip.slots)
      if (s.equippedItem !== null && !visited.has(s.equippedItem)) queue.push(s.equippedItem);
  const shop = comps[ComponentType.Shop] as ShopComponent | undefined;
  if (shop) for (const id of shop.inventory) if (!visited.has(id)) queue.push(id);
  const itemComp = comps[ComponentType.Item] as ItemComponent | undefined;
  if (itemComp?.attachedSockets) for (const id of itemComp.attachedSockets) if (!visited.has(id)) queue.push(id);
}

function enqueueFollowerCandidatesFromContainer(
  state: Readonly<GameState>,
  controllerId: EntityId,
  loc: WorldEntityLocation | undefined,
  visited: ReadonlySet<EntityId>,
  queue: EntityId[]
): void {
  if (!loc || loc.bucket === 'active') {
    for (const candidateId of state.entities) {
      if (visited.has(candidateId)) continue;
      const link = state.components.get(candidateId)?.[ComponentType.ControllerLink] as
        ControllerLinkComponent | undefined;
      if (
        link &&
        link.controllerEntityId === controllerId &&
        shouldControlledEntityFollowAcrossAreas(state, candidateId, link)
      ) {
        queue.push(candidateId);
      }
    }
    return;
  }
  if (loc.bucket === 'persistent') {
    for (const [candidateId, rec] of state.persistentEntities.entries()) {
      if (visited.has(candidateId)) continue;
      const link = rec.components[ComponentType.ControllerLink] as ControllerLinkComponent | undefined;
      if (
        link &&
        link.controllerEntityId === controllerId &&
        shouldControlledEntityFollowAcrossAreas(state, candidateId, link)
      ) {
        queue.push(candidateId);
      }
    }
    return;
  }
  if (loc.bucket === 'area') {
    const areaData = state.areas.get(loc.areaId);
    if (!areaData) return;
    for (const candidateId of areaData.entities) {
      if (visited.has(candidateId)) continue;
      const link = areaData.components.get(candidateId)?.[ComponentType.ControllerLink] as
        ControllerLinkComponent | undefined;
      if (
        link &&
        link.controllerEntityId === controllerId &&
        shouldControlledEntityFollowAcrossAreas(state, candidateId, link)
      ) {
        queue.push(candidateId);
      }
    }
    return;
  }
  if (loc.bucket === 'active_evicted' || loc.bucket === 'area_evicted') {
    const ownedList =
      loc.ownedEntities ??
      (loc.parentEntityId !== undefined ? locateEntityInWorld(state, loc.parentEntityId)?.ownedEntities : undefined);
    if (!ownedList) return;
    for (const child of ownedList) {
      if (visited.has(child.entityId)) continue;
      const link = child.components[ComponentType.ControllerLink] as ControllerLinkComponent | undefined;
      if (
        link &&
        link.controllerEntityId === controllerId &&
        shouldControlledEntityFollowAcrossAreas(state, child.entityId, link)
      ) {
        queue.push(child.entityId);
      }
    }
  }
}

/**
 * Recursively collects a root entity ID and all owned child entity IDs referenced in Inventory,
 * Equipment, Shop, AttachedSockets, following ControllerLinks (scoped to the container bucket),
 * and any optional `extraCollectors` across all 5 world storage buckets.
 *
 * @param state Current readonly GameState.
 * @param rootEntityId Root EntityId to inspect.
 * @param extraCollectors Optional extensible collectors for subsystem-specific references.
 * @param options Optional traversal filters.
 * @returns Array containing the root entity ID and all recursively owned entity IDs.
 */
export function collectOwnedEntityIds(
  state: Readonly<GameState>,
  rootEntityId: EntityId,
  extraCollectors?: ReadonlyArray<ExtraEntityRefCollector>,
  options?: CollectOwnedOptions
): ReadonlyArray<EntityId> {
  const visited = new Set<EntityId>();
  const queue: EntityId[] = [rootEntityId];
  const includeFollowers = options?.includeLinkedFollowers !== false;

  while (queue.length > 0) {
    const currentId = queue.shift();
    if (currentId === undefined || visited.has(currentId)) continue;
    visited.add(currentId);

    const activeComps = state.components.get(currentId);
    const loc = activeComps === undefined ? locateEntityInWorld(state, currentId) : undefined;
    const comps: Readonly<Record<string, Component>> | undefined = activeComps ?? loc?.components;
    if (comps) pushDirectOwnedIdsFromComponents(comps, visited, queue);

    if (includeFollowers) enqueueFollowerCandidatesFromContainer(state, currentId, loc, visited, queue);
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
 * Separates non-following companion subtrees out of a packed `DormantChunkEntityRecord`'s
 * `ownedEntities` list (either when `includeFollowers` is false, or when a companion fails
 * `shouldControlledEntityFollowAcrossAreas`), preserving each companion's equipped/carried items.
 *
 * @param owned Packed `ownedEntities` array from an extracted dormant record.
 * @param includeFollowers Whether following companions should move with the root entity.
 * @param state Optional GameState used to evaluate declarative per-companion follow rules (e.g. `stance: 'hold'`).
 * @returns Entries moving with root plus standalone `DormantChunkEntityRecord`s staying in the chunk.
 */
export function partitionDormantChunkOwnedByFollowers(
  owned: ReadonlyArray<OwnedDormantEntityRecord>,
  includeFollowers: boolean,
  state?: Readonly<GameState>
): {
  readonly moving: ReadonlyArray<readonly [EntityId, Readonly<Record<string, Component>>]>;
  readonly stayingRecords: ReadonlyArray<DormantChunkEntityRecord>;
} {
  const heldRoots = owned.filter((c) => {
    const link = c.components[ComponentType.ControllerLink] as ControllerLinkComponent | undefined;
    if (!link) return false;
    return (
      !includeFollowers || (state !== undefined && !shouldControlledEntityFollowAcrossAreas(state, c.entityId, link))
    );
  });
  if (heldRoots.length === 0)
    return { moving: owned.map((c) => [c.entityId, c.components] as const), stayingRecords: [] };

  const heldRootIds = new Set<EntityId>(heldRoots.map((h) => h.entityId));
  const byId = new Map<EntityId, Readonly<Record<string, Component>>>(owned.map((c) => [c.entityId, c.components]));
  const stayingIdSet = new Set<EntityId>();
  const collectSubtree = (startId: EntityId): ReadonlyArray<EntityId> => {
    const sub: EntityId[] = [];
    const queue: EntityId[] = [startId];
    const seen = new Set<EntityId>();
    while (queue.length > 0) {
      const cid = queue.shift();
      if (cid === undefined || seen.has(cid)) continue;
      seen.add(cid);
      sub.push(cid);
      const cc = byId.get(cid);
      if (cc) pushDirectOwnedIdsFromComponents(cc, seen, queue);
      for (const candidate of owned) {
        if (seen.has(candidate.entityId) || heldRootIds.has(candidate.entityId)) continue;
        const clink = candidate.components[ComponentType.ControllerLink] as ControllerLinkComponent | undefined;
        if (clink && clink.controllerEntityId === cid) queue.push(candidate.entityId);
      }
    }
    return sub;
  };

  const stayingRecords: DormantChunkEntityRecord[] = heldRoots.map((hr) => {
    const subIds = collectSubtree(hr.entityId);
    for (const sid of subIds) stayingIdSet.add(sid);
    return {
      entityId: hr.entityId,
      components: hr.components,
      ownedEntities: owned.filter((c) => c.entityId !== hr.entityId && subIds.includes(c.entityId))
    };
  });
  return {
    moving: owned.filter((c) => !stayingIdSet.has(c.entityId)).map((c) => [c.entityId, c.components] as const),
    stayingRecords
  };
}
