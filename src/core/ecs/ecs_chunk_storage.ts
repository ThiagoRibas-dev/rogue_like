import {
  type Component,
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ShopComponent
} from '../../types/components.types.ts';
import type { EntityId } from '../../types/game-state.types.ts';
import type {
  ChunkedWorldGrid,
  DormantChunkEntityRecord,
  OwnedDormantEntityRecord
} from '../../types/world-chunk.types.ts';

/** Resolved match for an entity residing inside a chunk's `evictedChunkEntities` cold storage. */
export interface DormantChunkMatch {
  readonly chunkKey: string;
  readonly record: DormantChunkEntityRecord;
  readonly isOwnedChild: boolean;
  readonly parentEntityId?: EntityId | undefined;
  readonly components: Readonly<Record<string, Component>>;
}

/**
 * Removes any deleted or detached child entity IDs from container components (`Inventory`,
 * `Equipment`, `Shop`, `Item.attachedSockets`) copy-on-write, returning the original object when unchanged.
 *
 * @param comps Component map of a surviving parent/container entity.
 * @param removedIds Set of child entity IDs detached or deleted from the container.
 * @returns Updated component map or original `comps` reference when unchanged.
 */
export function scrubRemovedChildIdsFromComponents(
  comps: Readonly<Record<string, Component>>,
  removedIds: ReadonlySet<EntityId>
): Readonly<Record<string, Component>> {
  let next: Record<string, Component> | undefined;
  const ensureMutable = (): Record<string, Component> => (next ??= { ...comps });
  const inv = comps[ComponentType.Inventory] as InventoryComponent | undefined;
  if (inv) {
    const filtered = inv.items.filter((id) => !removedIds.has(id));
    if (filtered.length !== inv.items.length) ensureMutable()[ComponentType.Inventory] = { ...inv, items: filtered };
  }
  const equip = comps[ComponentType.Equipment] as EquipmentComponent | undefined;
  if (equip && equip.slots.some((s) => s.equippedItem !== null && removedIds.has(s.equippedItem))) {
    ensureMutable()[ComponentType.Equipment] = {
      ...equip,
      slots: equip.slots.map((s) =>
        s.equippedItem !== null && removedIds.has(s.equippedItem) ? { ...s, equippedItem: null } : s
      )
    };
  }
  const shop = comps[ComponentType.Shop] as ShopComponent | undefined;
  if (shop) {
    const filtered = shop.inventory.filter((id) => !removedIds.has(id));
    if (filtered.length !== shop.inventory.length)
      ensureMutable()[ComponentType.Shop] = { ...shop, inventory: filtered };
  }
  const item = comps[ComponentType.Item] as ItemComponent | undefined;
  if (item?.attachedSockets) {
    const filtered = item.attachedSockets.filter((id) => !removedIds.has(id));
    if (filtered.length !== item.attachedSockets.length) {
      ensureMutable()[ComponentType.Item] = { ...item, attachedSockets: filtered };
    }
  }
  return next ?? comps;
}

/**
 * Visits every root and owned child entity stored in `evictedChunkEntities`.
 * Returning `false` from `visitor` short-circuits iteration early.
 * @param evicted Record mapping chunk keys to dormant entity records.
 * @param visitor Callback invoked per root or child record.
 * @returns `true` if `visitor` short-circuited via `false`.
 */
export function forEachDormantChunkEntity(
  evicted: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>> | undefined,
  visitor: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>,
    chunkKey: string,
    isOwnedChild: boolean,
    parentEntityId: EntityId | undefined
  ) => boolean | void
): boolean {
  if (!evicted) return false;
  for (const [chunkKey, list] of Object.entries(evicted)) {
    for (const rec of list) {
      if (visitor(rec.entityId, rec.components, chunkKey, false, undefined) === false) return true;
      for (const child of rec.ownedEntities) {
        if (visitor(child.entityId, child.components, chunkKey, true, rec.entityId) === false) return true;
      }
    }
  }
  return false;
}

/**
 * Finds a root or owned child entity inside `evictedChunkEntities`.
 * @param evicted Record mapping chunk keys to dormant entity records.
 * @param entityId Target entity ID.
 * @returns Resolved `DormantChunkMatch` or `undefined`.
 */
export function findDormantChunkEntity(
  evicted: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>> | undefined,
  entityId: EntityId
): DormantChunkMatch | undefined {
  if (!evicted) return undefined;
  for (const [chunkKey, list] of Object.entries(evicted)) {
    for (const rec of list) {
      if (rec.entityId === entityId) return { chunkKey, record: rec, isOwnedChild: false, components: rec.components };
      for (const child of rec.ownedEntities) {
        if (child.entityId === entityId) {
          return {
            chunkKey,
            record: rec,
            isOwnedChild: true,
            parentEntityId: rec.entityId,
            components: child.components
          };
        }
      }
    }
  }
  return undefined;
}

/**
 * Maps all root & owned entities inside a `ChunkedWorldGrid` copy-on-write,
 * optionally matching a single `targetEntityId` for early-skip.
 * @param grid Target `ChunkedWorldGrid` or `undefined`.
 * @param mapper Visitor returning an updated component record or `undefined` if unchanged.
 * @param targetEntityId Optional entity ID filter to avoid invoking `mapper` on unrelated entities.
 * @returns Updated grid plus `changed` flag.
 */
export function mapDormantChunkEntitiesInGrid(
  grid: ChunkedWorldGrid | undefined,
  mapper: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>
  ) => Readonly<Record<string, Component>> | undefined,
  targetEntityId?: EntityId
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  if (!grid) return { next: undefined, changed: false };
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};
  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    let listChanged = false;
    const nextList = list.map((rec) => {
      const mappedRoot =
        targetEntityId === undefined || rec.entityId === targetEntityId
          ? mapper(rec.entityId, rec.components)
          : undefined;
      const rootChanged = mappedRoot !== undefined && mappedRoot !== rec.components;
      let childChanged = false;
      const nextOwned = rec.ownedEntities.map((child) => {
        if (targetEntityId !== undefined && child.entityId !== targetEntityId) return child;
        const mappedChild = mapper(child.entityId, child.components);
        if (mappedChild !== undefined && mappedChild !== child.components) {
          childChanged = true;
          return { ...child, components: mappedChild };
        }
        return child;
      });
      if (rootChanged || childChanged) {
        listChanged = true;
        changed = true;
        return {
          ...rec,
          components: rootChanged && mappedRoot !== undefined ? mappedRoot : rec.components,
          ownedEntities: childChanged ? nextOwned : rec.ownedEntities
        };
      }
      return rec;
    });
    nextEvicted[chunkKey] = listChanged ? nextList : list;
  }
  return changed
    ? { next: { ...grid, evictedChunkEntities: nextEvicted }, changed: true }
    : { next: grid, changed: false };
}

/**
 * Immutably updates `entityId` (root or owned child) inside a `ChunkedWorldGrid` copy-on-write.
 * @param grid Target `ChunkedWorldGrid` or `undefined`.
 * @param entityId Target entity ID.
 * @param updater Pure transform returning updated components.
 * @returns Updated grid plus `changed` flag.
 */
export function updateDormantChunkEntityInGrid(
  grid: ChunkedWorldGrid | undefined,
  entityId: EntityId,
  updater: (components: Readonly<Record<string, Component>>) => Readonly<Record<string, Component>>
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  return mapDormantChunkEntitiesInGrid(grid, (_id, comps) => updater(comps), entityId);
}

/**
 * Removes all matching entities from `evictedChunkEntities`, scrubbing parent Inventory/Equipment/Shop/Socket
 * pointers when child IDs are removed without removing their root record.
 * @param grid Target `ChunkedWorldGrid` or `undefined`.
 * @param targetIds Set of entity IDs to remove.
 * @returns Updated grid plus `removedIds` actually deleted (including children of deleted roots).
 */
export function removeDormantChunkEntitiesFromGrid(
  grid: ChunkedWorldGrid | undefined,
  targetIds: ReadonlySet<EntityId>
): { readonly next: ChunkedWorldGrid | undefined; readonly removedIds: ReadonlySet<EntityId> } {
  if (!grid || targetIds.size === 0) return { next: grid, removedIds: new Set<EntityId>() };
  const removedIds = new Set<EntityId>();
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};
  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    const nextList: DormantChunkEntityRecord[] = [];
    let listChanged = false;
    for (const rec of list) {
      if (targetIds.has(rec.entityId)) {
        removedIds.add(rec.entityId);
        for (const child of rec.ownedEntities) removedIds.add(child.entityId);
        listChanged = true;
        changed = true;
        continue;
      }
      let removedAnyChild = false;
      const survivingOwned: OwnedDormantEntityRecord[] = [];
      for (const child of rec.ownedEntities) {
        if (targetIds.has(child.entityId)) {
          removedIds.add(child.entityId);
          removedAnyChild = true;
        } else {
          survivingOwned.push(child);
        }
      }
      if (removedAnyChild) {
        listChanged = true;
        changed = true;
        nextList.push({
          ...rec,
          components: scrubRemovedChildIdsFromComponents(rec.components, targetIds),
          ownedEntities: survivingOwned.map((child) => {
            const nextComps = scrubRemovedChildIdsFromComponents(child.components, targetIds);
            return nextComps !== child.components ? { ...child, components: nextComps } : child;
          })
        });
      } else {
        nextList.push(rec);
      }
    }
    if (listChanged) {
      if (nextList.length > 0) nextEvicted[chunkKey] = nextList;
    } else {
      nextEvicted[chunkKey] = list;
    }
  }
  return changed ? { next: { ...grid, evictedChunkEntities: nextEvicted }, removedIds } : { next: grid, removedIds };
}

/**
 * Extracts (removes and returns) a single root `DormantChunkEntityRecord` from a `ChunkedWorldGrid`.
 * @param grid Target `ChunkedWorldGrid` or `undefined`.
 * @param rootEntityId Root entity ID to extract.
 * @returns Updated grid, extracted record, and matched `chunkKey`.
 */
export function extractDormantChunkRecordFromGrid(
  grid: ChunkedWorldGrid | undefined,
  rootEntityId: EntityId
): {
  readonly next: ChunkedWorldGrid | undefined;
  readonly extracted?: DormantChunkEntityRecord | undefined;
  readonly chunkKey?: string | undefined;
} {
  if (!grid) return { next: undefined };
  let extracted: DormantChunkEntityRecord | undefined;
  let matchedChunkKey: string | undefined;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};
  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    const found = extracted === undefined ? list.find((r) => r.entityId === rootEntityId) : undefined;
    if (found !== undefined) {
      extracted = found;
      matchedChunkKey = chunkKey;
      const remaining = list.filter((r) => r.entityId !== rootEntityId);
      if (remaining.length > 0) nextEvicted[chunkKey] = remaining;
    } else {
      nextEvicted[chunkKey] = list;
    }
  }
  if (extracted === undefined) return { next: grid };
  return {
    next: { ...grid, evictedChunkEntities: nextEvicted },
    extracted,
    ...(matchedChunkKey !== undefined ? { chunkKey: matchedChunkKey } : {})
  };
}

/**
 * Appends a root `DormantChunkEntityRecord` back into `chunkKey` in a `ChunkedWorldGrid` copy-on-write.
 * @param grid Target `ChunkedWorldGrid`.
 * @param chunkKey Chunk coordinate key.
 * @param record Record to insert.
 * @returns Updated `ChunkedWorldGrid`.
 */
export function insertDormantChunkRecordIntoGrid(
  grid: ChunkedWorldGrid,
  chunkKey: string,
  record: DormantChunkEntityRecord
): ChunkedWorldGrid {
  const existing = grid.evictedChunkEntities[chunkKey] ?? [];
  return {
    ...grid,
    evictedChunkEntities: { ...grid.evictedChunkEntities, [chunkKey]: [...existing, record] }
  };
}
