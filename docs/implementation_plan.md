# ECS World-Storage SPOC Consolidation & Specialized Core Decomposition — Phase 2 Implementation Plan (Code-Complete Specification)

**Scope:** Confirming Research decisions in `docs/research_notes.md`:
1. **Core SPOC Cleanup Scope (Items 1–4):** Consolidate all duplicate 5-bucket/dormant-chunk traversals, add `removeEntityFromWorld`, `forEachWorldEntity`, and `forEachDormantChunkEntity`, patch `areaData.spatialIndex` symmetrically, and route `isEntityIdInUse`, `resolveEntityDisplayName`, `removeNemesisEntity`, `pruneSocialGraphOnSave`, `pruneExpiredThoughtsFromState`, `collectExtraReferencedEntityIds`, `rivalry_scheduler`, and `map.system` through the SPOC.
2. **Optional Extension (Part A + Part B):** Storage-aware `collectOwnedEntityIds`, persistent owned-item wake symmetry across `wakeEntityIntoActiveArea` and `nemesis_tracker.ts`, plus a carefully guarded `relocateEntityToActiveArea` cross-area extraction SPOC (`'area'` / `'area_evicted'` / `'persistent'` / `'active_evicted'` $\rightarrow$ `'active'`).
3. **SSOT & Zero-Barrel File Layout:** Delete `src/core/ecs.ts` completely, decompose `ecs_core.ts` (479 lines), `ecs_world_storage.ts` (559 lines), and `ecs_lifecycle.ts` (363 lines) into focused, single-concern modules under `src/core/ecs/` (each $\le 260$ lines, zero ESLint `max-lines` warnings), rewrite all ~360 direct imports across `src/`, `tests/`, and `scripts/`, and update `docs/ssot/ssot_console.json` + `docs/SSOT_CONSOLE.md`.

> **Status:** Phase 2 Implementation Plan (Enhanced with exact TypeScript implementations and caller diffs). Waiting for explicit User approval before editing any `.ts` codebase files.

---

## 1. Zero-Barrel Core Module DAG & File Budgets

```
Level 0 (Foundations only: types/ + utils/grid.ts + utils/assert.ts)
  ├── ecs_spatial.ts          (~125 lines)  3D/footprint spatialIndex patch & query
  └── ecs_chunk_storage.ts    (~195 lines)  ChunkedWorldGrid evictedChunkEntities primitives

Level 1 (Depends on Level 0)
  └── ecs_world_storage.ts    (~245 lines)  5-bucket locate / query / update / map / remove SPOC

Level 2 (Depends on Level 0–1)
  ├── ecs_core.ts             (~135 lines)  Active-floor O(1) create / CRUD / query / player helpers
  ├── ecs_display.ts          (~105 lines)  Cross-world resolveEntityDisplayName + createDefaultMemoryComponent
  └── ecs_batch.ts            (~212 lines)  Transactional EcsBatch (updated imports only)

Level 3 (Depends on Level 0–2)
  ├── ecs_ownership.ts        (~175 lines)  5-bucket-aware collectOwnedEntityIds & companion follow check
  └── ecs_lifecycle.ts        (~185 lines)  Overlay duration ticks, equipment restore & ResourcePool ops

Level 4 (Depends on Level 0–3)
  └── ecs_world_relocation.ts (~260 lines)  moveToLimbo, wakeEntityIntoActiveArea (Part A), relocateEntityToActiveArea (Part B)

Spawners (Sibling leaves importing ecs_core + ecs_display + ecs_batch):
  ecs_item_promoter.ts -> ecs_spawner_equipment.ts -> ecs_spawner.ts (remove barrel line 46 re-export)
```

### Explicit Reuse Contracts & Non-Goals

| Module | Reuse Contract (What it Owns) | Explicit Non-Goals (What Stays Out) |
| --- | --- | --- |
| `ecs_spatial.ts` | Single canonical owner for 3D (`toSpatialKey(x,y,z)`) & multi-tile footprint spatial indexing (`patchSpatialIndexInPlace`, `patchSpatialIndexForEntity`, `updateSpatialIndex`, `getEntitiesAtPosition`). | No entity CRUD, no dormant chunk logic, no `ecs_core` dependency (`updateSpatialIndex` reads `state.components` directly so Level 0 stays pure). |
| `ecs_chunk_storage.ts` | Single canonical owner for `ChunkedWorldGrid.evictedChunkEntities` (`DormantChunkEntityRecord` + `ownedEntities`) iteration, lookup, COW update, COW map, removal (with child pointer scrubbing), and extraction. | Never touches IndexedDB (`chunk_store.ts`), binary `WorldChunk` terrain buffers, chunk window distances, or RNG generation. |
| `ecs_world_storage.ts` | Single canonical owner for 5-bucket entity location (`locateEntityInWorld`), ID collision check (`isEntityIdInUse`), component read (`getWorldEntityComponent`), COW mutation (`updateEntityComponentsInWorld` with active + dormant-area `spatialIndex` sync), world traversal (`forEachWorldEntity`, `someWorldEntityComponents`, `mapAllWorldEntityComponents`), and world deletion (`removeEntityFromWorld`). | Never manages cross-entity ownership pointers (`Inventory`/`Equipment`/`ControllerLink` closure lives in `ecs_ownership.ts`), scheduler registration, or campaign social cleanup. |
| `ecs_ownership.ts` | Single canonical owner for containment traversal (`collectOwnedEntityIds`, `shouldControlledEntityFollowAcrossAreas`) across active, persistent, dormant areas, and evicted chunk records. | `extraCollectors` remain caller-injected read-only GC hints (`save.ts`) — containment never pulls unrelated domain records (spouses, workshops, founders). |
| `ecs_world_relocation.ts` | Single canonical owner for evacuating/waking/relocating entities & their physical ownership closure between `'active'`, `'persistent'`, `'active_evicted'`, `'area'`, and `'area_evicted'` (`moveToLimbo`, `wakeEntityIntoActiveArea`, `relocateEntityToActiveArea`). | Never swaps `state.currentAreaId`, never runs `wakeSavedAreaFloor`, never mutates `ROT.Scheduler.Action` directly (`nemesis_tracker.ts` still owns scheduler `addActor`), and never guesses walkable tiles with RNG. |

---

## 2. SPOC & Reuse Table (Plus Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit | Call Sites Routed Through It | Bypass / Duplication / Bug Fixed |
| --- | --- | --- | --- |
| **3D Multi-Tile Spatial Indexing** | **Create** `src/core/ecs/ecs_spatial.ts` | `ecs_core.ts`, `ecs_batch.ts`, `ecs_world_storage.ts`, `ecs_world_relocation.ts`, `chunk_streaming.ts`, `succession.system.ts`, `map.system.ts`, `save.ts`, AI/rendering | Breaks `ecs_core ↔ ecs_world_storage` cycle; removes hardcoded `${pos.x},${pos.y}` spatial rebuild in `rivalry/query.ts`. |
| **Dormant Chunk Entity Access & Mutations** | **Create** `src/core/ecs/ecs_chunk_storage.ts` | `ecs_world_storage.ts`, `ecs_world_relocation.ts`, `map.system.ts` (return portal scan), `save.ts` (`markEvictedEntitiesReachable`) | Eliminates duplicate `for (const list of Object.values(grid.evictedChunkEntities))` loops across 4 files; adds child pointer scrubbing on partial deletion. |
| **ID Collision & Display Name Lookup** | **Extend** `ecs_world_storage.ts` (`isEntityIdInUse`) + **Create** `ecs_display.ts` | `ecs_core.ts` (`createEntity`), `ecs_batch.ts` (`createEntity`), all UI/system `resolveEntityDisplayName` callers | **Evicts** `isEntityInDormantChunkMap`, `findEntityComponentMapInDormantChunks`, `findEntityComponentMapAcrossWorld` from `ecs_core.ts`. |
| **World-Wide Deletion** | **Create** `removeEntityFromWorld` in `ecs_world_storage.ts` | `src/systems/rivalry/query.ts` (`removeNemesisEntity`) | **Fixes** missing `evictedChunkEntities` deletion + stale dormant-area `${pos.x},${pos.y}` spatial key; deletes ~75 lines of manual 3-bucket logic. |
| **5-Bucket Save Pruning** | **Reuse** `mapAllWorldEntityComponents` (`ecs_world_storage.ts`) | `social_graph.system.ts` (`pruneSocialGraphOnSave`), `save.ts` (`pruneExpiredThoughtsFromState`) | **Evicts** `pruneSocialGraphInComponentMap`, `pruneSocialGraphInChunkGrid`, `pruneExpiredThoughtsFromComponentMap`, `pruneExpiredThoughtsFromChunkGrid` (~170 lines deleted). |
| **Read-Only World Traversal** | **Create** `forEachWorldEntity` in `ecs_world_storage.ts` | `rivalry/query.ts` (`findAllNemeses`), `save.ts` (`collectExtraReferencedEntityIds`), `rivalry_scheduler.ts` (`locateEntityInWorld`) | Fixes missed `evictedChunkEntities` refs in `save.ts`; fixes `'area'`/`'area_evicted'` lookup bypass in `rivalry_scheduler.ts`. |
| **Storage-Aware Ownership & Wake Symmetry (Part A)** | **Create** `ecs_ownership.ts` + `ecs_world_relocation.ts` | `moveToLimbo`, `wakeEntityIntoActiveArea`, `relocateEntityToActiveArea`, `rivalry/query.ts`, `save.ts` (`pruneOrphanEntities`) | **Evicts** `collectOwnedFromComponentMap` (`rivalry/query.ts`) and duplicate persistent child scan (`save.ts`); **fixes** owned gear/companions left stranded in `persistentEntities`. |
| **Cross-Area Extraction (Part B)** | **Create** `relocateEntityToActiveArea` in `ecs_world_relocation.ts` | `wakeEntityIntoActiveArea`, `nemesis_tracker.ts`, future cross-floor summon/recall callers | Prevents coordinate clobbering, preserves multi-tile footprints on `'place'`, never places inventory items onto floor tiles, and refuses unsafe `isOwnedChild` splits. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Controlled follower cross-area travel** | Hardcoding `'companion'`, `'summon'`, or template prefixes in `ecs_ownership.ts` | `shouldControlledEntityFollowAcrossAreas` reading `link.stance`, `link.followsAcrossAreas`, and `AIProfile.followsControllerAcrossAreas` via `getWorldEntityComponent` | **Yes** — mods author `followsControllerAcrossAreas` in `ai.json` or `ControllerLinkComponent`. |
| **Destination placement during relocation (Part B)** | Random walkable search inside `core/ecs/` or blindly reusing stale `(x, y)` | `RelocatePositionPolicy` discriminated union (`'place' \| 'strip' \| 'preserve'`) switched exhaustively with `assertNever` | **Yes** — campaign-agnostic and deterministic. |
| **Which child entities receive coordinates on `'place'`** | Applying `PositionComponent` to all owned entities (dropping swords/potions onto tiles!) | Role check: stamp destination coordinates ONLY when `id === rootId || comps[Actor] !== undefined || comps[Position] !== undefined` (preserving `footprintWidth`/`Height`/`Depth`). Held/equipped items stay positionless. | **Yes** — pure ECS component structure check. |
| **Partial extraction inside evicted chunks** | Splitting a packed `OwnedDormantEntityRecord` without updating its dormant parent | Typed guard `{ relocated: false, blockedReason: 'owned_child_in_evicted_chunk' }` when `located.isOwnedChild === true` | **Yes** — structural invariant across any content. |

---

## 4. Code-Complete Core Module Implementations (`src/core/ecs/`)

### 4.1 `src/core/ecs/ecs_spatial.ts` (New Level-0 Leaf, ~125 lines)
Purely extracts lines 73–218 of `ecs_core.ts`, reading `state.components` directly in `updateSpatialIndex` so `ecs_spatial.ts` depends only on `types/` and `utils/grid.ts`:

```ts
import { type Component, ComponentType, type PositionComponent } from '../../types/components.types.ts';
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

/** Incrementally patches a working spatialIndex Map in place with copy-on-write per touched bucket array. */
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

/** Incrementally patches `spatialIndex` for a single entity's previous vs. next `PositionComponent` in O(k). */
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

/** Rebuilds the spatial index by scanning all active entities for Position components. */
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

/** Queries active entities occupying the given 3D grid coordinate via the uniform 3D spatial index. */
export function getEntitiesAtPosition(state: GameState, x: number, y: number, z = 0): ReadonlyArray<EntityId> {
  return state.spatialIndex.get(toSpatialKey(x, y, z)) ?? [];
}

/** Updates a component map map entry's Position reference cleanly (type-safe helper). */
export type ComponentRecord = Readonly<Record<string, Component>>;
```

---

### 4.2 `src/core/ecs/ecs_chunk_storage.ts` (New Level-0 Leaf, ~195 lines)
Single canonical owner for all operations on `ChunkedWorldGrid.evictedChunkEntities`:

```ts
import {
  type Component,
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ShopComponent
} from '../../types/components.types.ts';
import type { EntityId } from '../../types/game-state.types.ts';
import type { ChunkedWorldGrid, DormantChunkEntityRecord, OwnedDormantEntityRecord } from '../../types/world-chunk.types.ts';

/** Resolved match for an entity residing inside a chunk's `evictedChunkEntities` cold storage. */
export interface DormantChunkMatch {
  readonly chunkKey: string;
  readonly record: DormantChunkEntityRecord;
  readonly isOwnedChild: boolean;
  readonly parentEntityId?: EntityId | undefined;
  readonly components: Readonly<Record<string, Component>>;
}

function scrubRemovedChildIdsFromComponents(
  comps: Readonly<Record<string, Component>>,
  removedIds: ReadonlySet<EntityId>
): Readonly<Record<string, Component>> {
  let next: Record<string, Component> | undefined;
  const ensureMutable = (): Record<string, Component> => {
    if (!next) next = { ...comps };
    return next;
  };

  const inv = comps[ComponentType.Inventory] as InventoryComponent | undefined;
  if (inv) {
    const filtered = inv.items.filter((id) => !removedIds.has(id));
    if (filtered.length !== inv.items.length) {
      ensureMutable()[ComponentType.Inventory] = { ...inv, items: filtered };
    }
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
    if (filtered.length !== shop.inventory.length) {
      ensureMutable()[ComponentType.Shop] = { ...shop, inventory: filtered };
    }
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
 * Returning `false` from `visitor` stops iteration early.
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
      if (visitor(rec.entityId, rec.components, chunkKey, false, undefined) === false) {
        return true;
      }
      for (const child of rec.ownedEntities) {
        if (visitor(child.entityId, child.components, chunkKey, true, rec.entityId) === false) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Finds a root or owned child entity inside `evictedChunkEntities`. */
export function findDormantChunkEntity(
  evicted: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>> | undefined,
  entityId: EntityId
): DormantChunkMatch | undefined {
  if (!evicted) return undefined;
  for (const [chunkKey, list] of Object.entries(evicted)) {
    for (const rec of list) {
      if (rec.entityId === entityId) {
        return { chunkKey, record: rec, isOwnedChild: false, components: rec.components };
      }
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

/** Immutably updates `entityId` (root or owned child) inside a `ChunkedWorldGrid` copy-on-write. */
export function updateDormantChunkEntityInGrid(
  grid: ChunkedWorldGrid | undefined,
  entityId: EntityId,
  updater: (components: Readonly<Record<string, Component>>) => Readonly<Record<string, Component>>
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  if (!grid) return { next: undefined, changed: false };
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};

  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    let listChanged = false;
    const nextList = list.map((rec) => {
      if (rec.entityId === entityId) {
        const updatedComps = updater(rec.components);
        if (updatedComps !== rec.components) {
          listChanged = true;
          changed = true;
          return { ...rec, components: updatedComps };
        }
        return rec;
      }
      let childChanged = false;
      const nextOwned = rec.ownedEntities.map((child) => {
        if (child.entityId !== entityId) return child;
        const updatedChildComps = updater(child.components);
        if (updatedChildComps !== child.components) {
          childChanged = true;
          listChanged = true;
          changed = true;
          return { ...child, components: updatedChildComps };
        }
        return child;
      });
      return childChanged ? { ...rec, ownedEntities: nextOwned } : rec;
    });
    nextEvicted[chunkKey] = listChanged ? nextList : list;
  }

  return changed
    ? { next: { ...grid, evictedChunkEntities: nextEvicted }, changed: true }
    : { next: grid, changed: false };
}

/** Maps all root & owned entities inside a `ChunkedWorldGrid` copy-on-write. */
export function mapDormantChunkEntitiesInGrid(
  grid: ChunkedWorldGrid | undefined,
  mapper: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>
  ) => Readonly<Record<string, Component>> | undefined
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  if (!grid) return { next: undefined, changed: false };
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};

  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    let listChanged = false;
    const nextList = list.map((rec) => {
      const mappedRoot = mapper(rec.entityId, rec.components);
      const rootChanged = mappedRoot !== undefined && mappedRoot !== rec.components;
      let childChanged = false;
      const nextOwned = rec.ownedEntities.map((child) => {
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

/** Removes all matching entities (whole record if root matches, or filtered + parent-scrubbed if child matches). */
export function removeDormantChunkEntitiesFromGrid(
  grid: ChunkedWorldGrid | undefined,
  targetIds: ReadonlySet<EntityId>
): { readonly next: ChunkedWorldGrid | undefined; readonly removedIds: ReadonlySet<EntityId> } {
  if (!grid || targetIds.size === 0) {
    return { next: grid, removedIds: new Set<EntityId>() };
  }
  const removedIds = new Set<EntityId>();
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};

  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    const nextList: DormantChunkEntityRecord[] = [];
    let listChanged = false;

    for (const rec of list) {
      if (targetIds.has(rec.entityId)) {
        removedIds.add(rec.entityId);
        for (const child of rec.ownedEntities) {
          removedIds.add(child.entityId);
        }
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
        const scrubbedRoot = scrubRemovedChildIdsFromComponents(rec.components, targetIds);
        const scrubbedOwned = survivingOwned.map((child) => {
          const nextComps = scrubRemovedChildIdsFromComponents(child.components, targetIds);
          return nextComps !== child.components ? { ...child, components: nextComps } : child;
        });
        nextList.push({
          ...rec,
          components: scrubbedRoot,
          ownedEntities: scrubbedOwned
        });
      } else {
        nextList.push(rec);
      }
    }

    if (listChanged) {
      if (nextList.length > 0) {
        nextEvicted[chunkKey] = nextList;
      }
    } else {
      nextEvicted[chunkKey] = list;
    }
  }

  return changed
    ? { next: { ...grid, evictedChunkEntities: nextEvicted }, removedIds }
    : { next: grid, removedIds };
}

/** Extracts (removes and returns) a single root `DormantChunkEntityRecord` from a `ChunkedWorldGrid`. */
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
      if (remaining.length > 0) {
        nextEvicted[chunkKey] = remaining;
      }
    } else {
      nextEvicted[chunkKey] = list;
    }
  }

  if (extracted === undefined) {
    return { next: grid };
  }
  return {
    next: { ...grid, evictedChunkEntities: nextEvicted },
    extracted,
    ...(matchedChunkKey !== undefined ? { chunkKey: matchedChunkKey } : {})
  };
}

/** Appends a root `DormantChunkEntityRecord` back into `chunkKey` in a `ChunkedWorldGrid` copy-on-write. */
export function insertDormantChunkRecordIntoGrid(
  grid: ChunkedWorldGrid,
  chunkKey: string,
  record: DormantChunkEntityRecord
): ChunkedWorldGrid {
  const existing = grid.evictedChunkEntities[chunkKey] ?? [];
  return {
    ...grid,
    evictedChunkEntities: {
      ...grid.evictedChunkEntities,
      [chunkKey]: [...existing, record]
    }
  };
}
```
Look at that `insertDormantChunkRecordIntoGrid`: we'll use it in `ecs_world_relocation.ts` when an `'active_evicted'` or `'area_evicted'` record is relocated with `includeFollowingCompanions: false` so any non-following companion subtrees inside `ownedEntities` can stay packed inside `chunkKey` rather than silently disappearing or being dragged along against `includeFollowingCompanions: false`!

---

### 4.3 `src/core/ecs/ecs_world_storage.ts` (Slimmed to ~245 lines; Level 1)
Removes `wakeEntityIntoActiveArea` (moved to `ecs_world_relocation.ts`), delegates chunk operations to `ecs_chunk_storage.ts`, adds `isEntityIdInUse`, `forEachWorldEntity`, and `removeEntityFromWorld`, and fixes the missing `'area'` `spatialIndex` patch in `updateEntityComponentsInWorld`:

```ts
import { type Component, ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { AreaData, EntityId, GameState, PersistentEntityRecord } from '../../types/game-state.types.ts';
import {
  findDormantChunkEntity,
  forEachDormantChunkEntity,
  mapDormantChunkEntitiesInGrid,
  removeDormantChunkEntitiesFromGrid,
  updateDormantChunkEntityInGrid
} from './ecs_chunk_storage.ts';
import { patchSpatialIndexForEntity, patchSpatialIndexInPlace } from './ecs_spatial.ts';

/** Canonical world storage bucket identifier. */
export type WorldStorageBucket = 'active' | 'persistent' | 'area' | 'active_evicted' | 'area_evicted';

/** Resolved world location and component record for an entity across all 5 storage buckets. */
export interface WorldEntityLocation {
  readonly bucket: WorldStorageBucket;
  readonly areaId: string;
  readonly chunkKey?: string | undefined;
  readonly isOwnedChild?: boolean | undefined;
  readonly parentEntityId?: EntityId | undefined;
  readonly components: Readonly<Record<string, Component>>;
  readonly ownedEntities?:
    | ReadonlyArray<{
        readonly entityId: EntityId;
        readonly components: Readonly<Record<string, Component>>;
      }>
    | undefined;
}

/** Locates an entity across all 5 world storage buckets (`active`, `persistent`, `active_evicted`, `area`, `area_evicted`). */
export function locateEntityInWorld(state: Readonly<GameState>, entityId: EntityId): WorldEntityLocation | undefined {
  const activeComps = state.components.get(entityId);
  if (activeComps !== undefined) {
    return { bucket: 'active', areaId: state.currentAreaId, components: activeComps };
  }

  const persistent = state.persistentEntities?.get(entityId);
  if (persistent !== undefined) {
    return { bucket: 'persistent', areaId: persistent.areaId, components: persistent.components };
  }

  const activeEvicted = findDormantChunkEntity(state.map?.chunkGrid?.evictedChunkEntities, entityId);
  if (activeEvicted !== undefined) {
    return {
      bucket: 'active_evicted',
      areaId: state.currentAreaId,
      chunkKey: activeEvicted.chunkKey,
      ...(activeEvicted.isOwnedChild ? { isOwnedChild: true, parentEntityId: activeEvicted.parentEntityId } : {}),
      components: activeEvicted.components,
      ...(!activeEvicted.isOwnedChild ? { ownedEntities: activeEvicted.record.ownedEntities } : {})
    };
  }

  if (state.areas) {
    for (const [areaId, areaData] of state.areas.entries()) {
      const areaComps = areaData.components.get(entityId);
      if (areaComps !== undefined) {
        return { bucket: 'area', areaId, components: areaComps };
      }
      const areaEvicted = findDormantChunkEntity(areaData.map?.chunkGrid?.evictedChunkEntities, entityId);
      if (areaEvicted !== undefined) {
        return {
          bucket: 'area_evicted',
          areaId,
          chunkKey: areaEvicted.chunkKey,
          ...(areaEvicted.isOwnedChild ? { isOwnedChild: true, parentEntityId: areaEvicted.parentEntityId } : {}),
          components: areaEvicted.components,
          ...(!areaEvicted.isOwnedChild ? { ownedEntities: areaEvicted.record.ownedEntities } : {})
        };
      }
    }
  }

  return undefined;
}

/** Checks whether `entityId` is allocated in any of the 5 world storage buckets so IDs never collide. */
export function isEntityIdInUse(state: Readonly<GameState>, entityId: EntityId): boolean {
  if (state.components.has(entityId)) return true;
  if (state.persistentEntities?.has(entityId)) return true;
  if (state.entities.includes(entityId)) return true;
  return locateEntityInWorld(state, entityId) !== undefined;
}

/** Retrieves a typed component from an entity regardless of which storage bucket it currently resides in. */
export function getWorldEntityComponent<T extends ComponentType>(
  state: Readonly<GameState>,
  entityId: EntityId,
  type: T
): Extract<Component, { readonly type: T }> | undefined {
  const fastActive = state.components.get(entityId);
  if (fastActive !== undefined) {
    return fastActive[type] as Extract<Component, { readonly type: T }> | undefined;
  }
  return locateEntityInWorld(state, entityId)?.components[type] as Extract<Component, { readonly type: T }> | undefined;
}

/** Immutably updates `entityId`'s components across all 5 storage buckets, syncing active & dormant-area spatial indexes. */
export function updateEntityComponentsInWorld(
  state: GameState,
  entityId: EntityId,
  updater: (components: Readonly<Record<string, Component>>) => Readonly<Record<string, Component>>
): GameState {
  const activeComps = state.components.get(entityId);
  if (activeComps !== undefined) {
    const updated = updater(activeComps);
    if (updated === activeComps) return state;
    const prevPos = activeComps[ComponentType.Position] as PositionComponent | undefined;
    const nextPos = updated[ComponentType.Position] as PositionComponent | undefined;
    const nextComponents = new Map(state.components);
    nextComponents.set(entityId, updated);
    return {
      ...state,
      components: nextComponents,
      spatialIndex: patchSpatialIndexForEntity(state.spatialIndex, entityId, prevPos, nextPos)
    };
  }

  const persistent = state.persistentEntities.get(entityId);
  if (persistent !== undefined) {
    const updated = updater(persistent.components);
    if (updated === persistent.components) return state;
    const nextPersistent = new Map(state.persistentEntities);
    nextPersistent.set(entityId, { ...persistent, components: updated });
    return { ...state, persistentEntities: nextPersistent };
  }

  const activeGridRes = updateDormantChunkEntityInGrid(state.map.chunkGrid, entityId, updater);
  if (activeGridRes.changed && activeGridRes.next !== undefined) {
    return { ...state, map: { ...state.map, chunkGrid: activeGridRes.next } };
  }

  for (const [areaId, areaData] of state.areas.entries()) {
    const areaComps = areaData.components.get(entityId);
    if (areaComps !== undefined) {
      const updated = updater(areaComps);
      if (updated === areaComps) return state;
      const prevPos = areaComps[ComponentType.Position] as PositionComponent | undefined;
      const nextPos = updated[ComponentType.Position] as PositionComponent | undefined;
      const nextAreaComponents = new Map(areaData.components);
      nextAreaComponents.set(entityId, updated);
      const nextAreas = new Map(state.areas);
      nextAreas.set(areaId, {
        ...areaData,
        components: nextAreaComponents,
        spatialIndex: patchSpatialIndexForEntity(areaData.spatialIndex, entityId, prevPos, nextPos)
      });
      return { ...state, areas: nextAreas };
    }

    const areaGridRes = updateDormantChunkEntityInGrid(areaData.map.chunkGrid, entityId, updater);
    if (areaGridRes.changed && areaGridRes.next !== undefined) {
      const nextAreas = new Map(state.areas);
      nextAreas.set(areaId, {
        ...areaData,
        map: { ...areaData.map, chunkGrid: areaGridRes.next }
      });
      return { ...state, areas: nextAreas };
    }
  }

  return state;
}

/** Traverses all entities across all 5 world storage buckets and applies `mapper` copy-on-write. */
export function mapAllWorldEntityComponents(
  state: GameState,
  mapper: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>
  ) => Readonly<Record<string, Component>> | undefined
): GameState {
  // Exact COW implementation delegating chunk grids to mapDormantChunkEntitiesInGrid (ecs_chunk_storage.ts)
  ...
}

function visitAllWorldEntities(
  state: Readonly<GameState>,
  visitor: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>,
    areaId: string,
    bucket: WorldStorageBucket
  ) => boolean | void
): boolean {
  for (const [entityId, comps] of state.components.entries()) {
    if (visitor(entityId, comps, state.currentAreaId, 'active') === true) return true;
  }
  if (state.persistentEntities) {
    for (const [entityId, rec] of state.persistentEntities.entries()) {
      if (visitor(entityId, rec.components, rec.areaId, 'persistent') === true) return true;
    }
  }
  if (
    forEachDormantChunkEntity(state.map?.chunkGrid?.evictedChunkEntities, (id, comps) =>
      visitor(id, comps, state.currentAreaId, 'active_evicted') === true ? false : undefined
    )
  ) {
    return true;
  }
  if (state.areas) {
    for (const [areaId, areaData] of state.areas.entries()) {
      for (const [entityId, comps] of areaData.components.entries()) {
        if (visitor(entityId, comps, areaId, 'area') === true) return true;
      }
      if (
        forEachDormantChunkEntity(areaData.map?.chunkGrid?.evictedChunkEntities, (id, comps) =>
          visitor(id, comps, areaId, 'area_evicted') === true ? false : undefined
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Visits every entity across all 5 world storage buckets (including `ownedEntities` in evicted chunks) read-only. */
export function forEachWorldEntity(
  state: Readonly<GameState>,
  visitor: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>,
    areaId: string,
    bucket: WorldStorageBucket
  ) => void
): void {
  visitAllWorldEntities(state, (id, comps, areaId, bucket) => {
    visitor(id, comps, areaId, bucket);
  });
}

/** Evaluates `predicate` across all 5 world storage buckets, short-circuiting as soon as a match returns `true`. */
export function someWorldEntityComponents(
  state: Readonly<GameState>,
  predicate: (
    entityId: EntityId,
    components: Readonly<Record<string, Component>>,
    areaId: string,
    bucket: WorldStorageBucket
  ) => boolean
): boolean {
  return visitAllWorldEntities(state, predicate);
}

/**
 * Removes one or more entities across all 5 world storage buckets in a single copy-on-write pass,
 * patching both active and dormant-area 3D `spatialIndex` maps incrementally and scrubbing dormant-chunk
 * parent references when child IDs are deleted individually.
 */
export function removeEntityFromWorld(
  state: GameState,
  entityIds: EntityId | ReadonlyArray<EntityId> | ReadonlySet<EntityId>
): { readonly state: GameState; readonly removedCount: number; readonly removedIds: ReadonlySet<EntityId> } {
  const targetSet =
    entityIds instanceof Set
      ? entityIds
      : Array.isArray(entityIds)
        ? new Set<EntityId>(entityIds)
        : new Set<EntityId>([entityIds as EntityId]);

  if (targetSet.size === 0) {
    return { state, removedCount: 0, removedIds: new Set<EntityId>() };
  }

  const removedIds = new Set<EntityId>();
  let modified = false;

  // 1. Active floor
  let activeChanged = false;
  const nextActiveComponents = new Map(state.components);
  const nextActiveSpatial = new Map(state.spatialIndex);
  const activeCopiedKeys = new Set<string>();

  for (const id of targetSet) {
    const existing = nextActiveComponents.get(id);
    if (existing !== undefined) {
      const prevPos = existing[ComponentType.Position] as PositionComponent | undefined;
      if (prevPos !== undefined) {
        patchSpatialIndexInPlace(nextActiveSpatial, activeCopiedKeys, id, prevPos, undefined);
      }
      nextActiveComponents.delete(id);
      removedIds.add(id);
      activeChanged = true;
    }
  }
  const nextActiveEntities = state.entities.filter((id) => {
    if (!targetSet.has(id)) return true;
    removedIds.add(id);
    activeChanged = true;
    return false;
  });
  if (activeChanged) modified = true;

  // 2. Persistent entities
  let persistentChanged = false;
  const nextPersistent = new Map<EntityId, PersistentEntityRecord>(state.persistentEntities);
  for (const id of targetSet) {
    if (nextPersistent.delete(id)) {
      removedIds.add(id);
      persistentChanged = true;
      modified = true;
    }
  }

  // 3. Active map evicted chunks
  const activeChunkRes = removeDormantChunkEntitiesFromGrid(state.map.chunkGrid, targetSet);
  for (const id of activeChunkRes.removedIds) {
    removedIds.add(id);
    modified = true;
  }

  // 4. Dormant areas (`area` + `area_evicted`)
  let areasChanged = false;
  const nextAreas = new Map<string, AreaData>(state.areas);
  for (const [areaId, areaData] of state.areas.entries()) {
    let areaModified = false;
    const nextAreaComps = new Map(areaData.components);
    const nextAreaSpatial = new Map(areaData.spatialIndex);
    const areaCopiedKeys = new Set<string>();

    for (const id of targetSet) {
      const existing = nextAreaComps.get(id);
      if (existing !== undefined) {
        const prevPos = existing[ComponentType.Position] as PositionComponent | undefined;
        if (prevPos !== undefined) {
          patchSpatialIndexInPlace(nextAreaSpatial, areaCopiedKeys, id, prevPos, undefined);
        }
        nextAreaComps.delete(id);
        removedIds.add(id);
        areaModified = true;
      }
    }

    const nextAreaEntities = areaData.entities.filter((id) => {
      if (!targetSet.has(id)) return true;
      removedIds.add(id);
      areaModified = true;
      return false;
    });

    const areaChunkRes = removeDormantChunkEntitiesFromGrid(areaData.map.chunkGrid, targetSet);
    for (const id of areaChunkRes.removedIds) {
      removedIds.add(id);
      areaModified = true;
    }

    if (areaModified) {
      areasChanged = true;
      modified = true;
      nextAreas.set(areaId, {
        ...areaData,
        entities: nextAreaEntities,
        components: nextAreaComps,
        spatialIndex: nextAreaSpatial,
        map: areaChunkRes.removedIds.size > 0 ? { ...areaData.map, chunkGrid: areaChunkRes.next } : areaData.map
      });
    }
  }

  if (!modified) {
    return { state, removedCount: 0, removedIds };
  }

  return {
    state: {
      ...state,
      entities: activeChanged ? nextActiveEntities : state.entities,
      components: activeChanged ? nextActiveComponents : state.components,
      spatialIndex: activeChanged ? nextActiveSpatial : state.spatialIndex,
      persistentEntities: persistentChanged ? nextPersistent : state.persistentEntities,
      map: activeChunkRes.removedIds.size > 0 ? { ...state.map, chunkGrid: activeChunkRes.next } : state.map,
      areas: areasChanged ? nextAreas : state.areas
    },
    removedCount: removedIds.size,
    removedIds
  };
}
```

---

### 4.4 `src/core/ecs/ecs_core.ts` (~135 lines) & `src/core/ecs/ecs_display.ts` (~105 lines)
- **`ecs_core.ts`**: Imports `patchSpatialIndexForEntity` from `./ecs_spatial.ts` and `isEntityIdInUse` from `./ecs_world_storage.ts`. Keeps strictly: `createEntity`, `addComponent`, `removeComponent`, `getComponent`, `queryEntities`, `removeEntity`, `isPlayerEntity`, `getPlayerEntityId`. **Zero** dormant-chunk scanners, **zero** spatial-key logic, **zero** display-name fallback chains.
- **`ecs_display.ts`**: Imports `locateEntityInWorld` from `./ecs_world_storage.ts`. Houses `resolveEntityDisplayName` (using `locateEntityInWorld(state, entityId)?.components` instead of the deleted `findEntityComponentMapAcrossWorld`) and `createDefaultMemoryComponent`.

---

### 4.5 `src/core/ecs/ecs_ownership.ts` (New Level-3 Module, ~175 lines)
Makes ownership traversal bucket-aware without sacrificing active hot-loop speed:

```ts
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
 * Reads `AI` across all 5 buckets via `getWorldEntityComponent`.
 */
export function shouldControlledEntityFollowAcrossAreas(
  state: Readonly<GameState>,
  entityId: EntityId,
  link: ControllerLinkComponent
): boolean {
  if (link.stance === 'hold') return false;
  if (typeof link.followsAcrossAreas === 'boolean') return link.followsAcrossAreas;
  const aiComp = getWorldEntityComponent(state, entityId, ComponentType.AI) as AIComponent | undefined;
  const aiProfile = aiComp ? state.campaign?.ai?.[aiComp.profileId] : undefined;
  if (aiProfile) {
    if (typeof aiProfile.followsControllerAcrossAreas === 'boolean') {
      return aiProfile.followsControllerAcrossAreas;
    }
    const followBehavior = aiProfile.behaviors.find((b) => b.behaviorId === 'follow');
    if (followBehavior && typeof followBehavior.followsAcrossAreas === 'boolean') {
      return followBehavior.followsAcrossAreas;
    }
  }
  return true;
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
        | ControllerLinkComponent
        | undefined;
      if (link && link.controllerEntityId === controllerId && shouldControlledEntityFollowAcrossAreas(state, candidateId, link)) {
        queue.push(candidateId);
      }
    }
    return;
  }

  if (loc.bucket === 'persistent') {
    for (const [candidateId, rec] of state.persistentEntities.entries()) {
      if (visited.has(candidateId)) continue;
      const link = rec.components[ComponentType.ControllerLink] as ControllerLinkComponent | undefined;
      if (link && link.controllerEntityId === controllerId && shouldControlledEntityFollowAcrossAreas(state, candidateId, link)) {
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
        | ControllerLinkComponent
        | undefined;
      if (link && link.controllerEntityId === controllerId && shouldControlledEntityFollowAcrossAreas(state, candidateId, link)) {
        queue.push(candidateId);
      }
    }
  }
}

/**
 * Recursively collects a root entity ID and all owned child entity IDs (Inventory, Equipment, Shop,
 * AttachedSockets, optional following ControllerLinks in the node's storage scope, and `extraCollectors`)
 * across all 5 world storage buckets.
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

    if (comps) {
      const inv = comps[ComponentType.Inventory] as InventoryComponent | undefined;
      if (inv) {
        for (const itemId of inv.items) {
          if (!visited.has(itemId)) queue.push(itemId);
        }
      }

      const equip = comps[ComponentType.Equipment] as EquipmentComponent | undefined;
      if (equip) {
        for (const slot of equip.slots) {
          if (slot.equippedItem !== null && !visited.has(slot.equippedItem)) {
            queue.push(slot.equippedItem);
          }
        }
      }

      const shop = comps[ComponentType.Shop] as ShopComponent | undefined;
      if (shop) {
        for (const itemId of shop.inventory) {
          if (!visited.has(itemId)) queue.push(itemId);
        }
      }

      const itemComp = comps[ComponentType.Item] as ItemComponent | undefined;
      if (itemComp?.attachedSockets) {
        for (const socketId of itemComp.attachedSockets) {
          if (!visited.has(socketId)) queue.push(socketId);
        }
      }
    }

    if (includeFollowers) {
      enqueueFollowerCandidatesFromContainer(state, currentId, loc, visited, queue);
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
```
Notice how `enqueueFollowerCandidatesFromContainer` avoids scanning active entities when collecting from `'persistent'` or `'area'` (and avoids scanning `persistentEntities` for `'active'` actors in hot chunk eviction!).

---

### 4.6 `src/core/ecs/ecs_world_relocation.ts` (Part A + Part B, New Level-4 Module, ~260 lines)
Complete guarded implementation of `moveToLimbo`, `wakeEntityIntoActiveArea`, and `relocateEntityToActiveArea`:

```ts
import { type Component, ComponentType, type PositionComponent } from '../../types/components.types.ts';
import type { AreaData, EntityId, GameState } from '../../types/game-state.types.ts';
import type { OwnedDormantEntityRecord } from '../../types/world-chunk.types.ts';
import { assertNever } from '../../utils/assert.ts';
import { extractDormantChunkRecordFromGrid, insertDormantChunkRecordIntoGrid } from './ecs_chunk_storage.ts';
import { collectOwnedEntityIds } from './ecs_ownership.ts';
import { patchSpatialIndexInPlace } from './ecs_spatial.ts';
import { locateEntityInWorld, type WorldStorageBucket } from './ecs_world_storage.ts';

/** Position normalization strategy when relocating an entity onto the active area floor. */
export type RelocatePositionPolicy =
  | { readonly mode: 'place'; readonly x: number; readonly y: number; readonly z?: number | undefined }
  | { readonly mode: 'strip' }
  | { readonly mode: 'preserve' };

/** Options controlling cross-bucket relocation into the active floor. */
export interface RelocateEntityOptions {
  /** Position policy applied to spatial units (`rootId` + relocated actor followers). Non-spatial items never get placed on ground tiles. */
  readonly position: RelocatePositionPolicy;
  /** Pull owned items/equipment/shops/sockets (`default: true`). */
  readonly includeOwned?: boolean | undefined;
  /** Pull following `ControllerLinkComponent` companions in the source storage (`default: true`). */
  readonly includeFollowingCompanions?: boolean | undefined;
}

/** Result returned by {@link relocateEntityToActiveArea}. */
export interface RelocateEntityResult {
  readonly state: GameState;
  readonly relocated: boolean;
  readonly sourceBucket?: WorldStorageBucket | undefined;
  readonly sourceAreaId?: string | undefined;
  readonly relocatedEntityIds: ReadonlyArray<EntityId>;
  readonly blockedReason?:
    | 'not_found'
    | 'already_active'
    | 'owned_child_in_evicted_chunk'
    | 'source_area_missing'
    | undefined;
}

function isSpatialRelocationUnit(
  entityId: EntityId,
  rootEntityId: EntityId,
  comps: Readonly<Record<string, Component>>
): boolean {
  if (entityId === rootEntityId) return true;
  return comps[ComponentType.Actor] !== undefined || comps[ComponentType.Position] !== undefined;
}

function applyRelocatePositionPolicy(
  comps: Readonly<Record<string, Component>>,
  isSpatialUnit: boolean,
  policy: RelocatePositionPolicy
): Readonly<Record<string, Component>> {
  const prevPos = comps[ComponentType.Position] as PositionComponent | undefined;

  if (!isSpatialUnit) {
    if (policy.mode === 'preserve' || prevPos === undefined) {
      return comps;
    }
    const { [ComponentType.Position]: _stripped, ...rest } = comps;
    return rest;
  }

  switch (policy.mode) {
    case 'preserve':
      return comps;
    case 'strip': {
      if (prevPos === undefined) return comps;
      const { [ComponentType.Position]: _stripped, ...rest } = comps;
      return rest;
    }
    case 'place': {
      const z = policy.z ?? 0;
      const nextPos: PositionComponent = {
        ...(prevPos ?? {}),
        type: ComponentType.Position,
        x: policy.x,
        y: policy.y,
        ...(z !== 0 ? { z } : {}),
        ...(z === 0 ? {} : {})
      };
      // Ensure stale non-zero z from prevPos is omitted cleanly when placed at z === 0:
      const cleanPos: PositionComponent =
        z === 0 && 'z' in nextPos
          ? (({ z: _oldZ, ...restPos }) => restPos)(nextPos)
          : nextPos;
      return { ...comps, [ComponentType.Position]: cleanPos };
    }
    default:
      return assertNever(policy);
  }
}

function moveRecordsIntoActive(
  baseState: GameState,
  entries: ReadonlyArray<readonly [EntityId, Readonly<Record<string, Component>>]>,
  rootEntityId: EntityId,
  policy: RelocatePositionPolicy,
  patchBase: (draft: {
    nextEntities: EntityId[];
    nextComponents: Map<EntityId, Readonly<Record<string, Component>>>;
    nextSpatialIndex: Map<string, ReadonlyArray<EntityId>>;
  }) => GameState
): { readonly nextState: GameState; readonly movedIds: ReadonlyArray<EntityId> } {
  const nextEntities = [...baseState.entities];
  const existingEntitySet = new Set<EntityId>(nextEntities);
  const nextComponents = new Map(baseState.components);
  const nextSpatialIndex = new Map(baseState.spatialIndex);
  const copiedKeys = new Set<string>();
  const movedIds: EntityId[] = [];

  for (const [id, comps] of entries) {
    const prevActivePos = nextComponents.get(id)?.[ComponentType.Position] as PositionComponent | undefined;
    const finalComps = applyRelocatePositionPolicy(comps, isSpatialRelocationUnit(id, rootEntityId, comps), policy);
    const nextPos = finalComps[ComponentType.Position] as PositionComponent | undefined;
    if (!existingEntitySet.has(id)) {
      nextEntities.push(id);
      existingEntitySet.add(id);
    }
    nextComponents.set(id, finalComps);
    patchSpatialIndexInPlace(nextSpatialIndex, copiedKeys, id, prevActivePos, nextPos);
    movedIds.push(id);
  }

  const nextState = patchBase({ nextEntities, nextComponents, nextSpatialIndex });
  return { nextState, movedIds };
}

function splitEvictedOwnedFollowers(
  rootComps: Readonly<Record<string, Component>>,
  ownedEntities: ReadonlyArray<OwnedDormantEntityRecord>,
  includeFollowingCompanions: boolean
): {
  readonly moving: ReadonlyArray<readonly [EntityId, Readonly<Record<string, Component>>]>;
  readonly stayingRecords: ReadonlyArray<{
    readonly entityId: EntityId;
    readonly components: Readonly<Record<string, Component>>;
    readonly ownedEntities: ReadonlyArray<OwnedDormantEntityRecord>;
  }>;
} {
  if (includeFollowingCompanions) {
    return {
      moving: ownedEntities.map((c) => [c.entityId, c.components] as const),
      stayingRecords: []
    };
  }
  const byId = new Map<EntityId, Readonly<Record<string, Component>>>();
  for (const child of ownedEntities) {
    byId.set(child.entityId, child.components);
  }
  const heldRoots = ownedEntities.filter((c) => c.components[ComponentType.ControllerLink] !== undefined);
  if (heldRoots.length === 0) {
    return {
      moving: ownedEntities.map((c) => [c.entityId, c.components] as const),
      stayingRecords: []
    };
  }
  // Collect subtrees of non-following companions so their equipped/carried items stay packed with them
  const stayingIdSet = new Set<EntityId>();
  const collectChildSubtree = (startId: EntityId): ReadonlyArray<EntityId> => {
    const sub: EntityId[] = [];
    const queue: EntityId[] = [startId];
    const seen = new Set<EntityId>();
    while (queue.length > 0) {
      const cid = queue.shift();
      if (cid === undefined || seen.has(cid)) continue;
      seen.add(cid);
      sub.push(cid);
      const cc = byId.get(cid);
      if (!cc) continue;
      for (const itemId of cc[ComponentType.Inventory]?.items ?? []) queue.push(itemId);
      for (const s of cc[ComponentType.Equipment]?.slots ?? []) if (s.equippedItem !== null) queue.push(s.equippedItem);
      for (const itemId of cc[ComponentType.Shop]?.inventory ?? []) queue.push(itemId);
      for (const sockId of cc[ComponentType.Item]?.attachedSockets ?? []) queue.push(sockId);
    }
    return sub;
  };

  const stayingRecords = heldRoots.map((hr) => {
    const subtreeIds = collectChildSubtree(hr.entityId);
    for (const sid of subtreeIds) stayingIdSet.add(sid);
    return {
      entityId: hr.entityId,
      components: hr.components,
      ownedEntities: ownedEntities.filter((c) => c.entityId !== hr.entityId && subtreeIds.includes(c.entityId))
    };
  });
  void rootComps;
  return {
    moving: ownedEntities.filter((c) => !stayingIdSet.has(c.entityId)).map((c) => [c.entityId, c.components] as const),
    stayingRecords
  };
}

/** Recursively moves an active entity and its owned closure into `state.persistentEntities` (Limbo). */
export function moveToLimbo(state: GameState, rootEntityId: EntityId, targetAreaId: string): GameState {
  const toMove = new Set<EntityId>(collectOwnedEntityIds(state, rootEntityId));
  const nextActiveEntities = state.entities.filter((id) => !toMove.has(id));
  const nextActiveComponents = new Map(state.components);
  const nextPersistent = new Map(state.persistentEntities);
  const nextSpatialIndex = new Map(state.spatialIndex);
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

/** Relocates an entity (and optionally its ownership closure) from any dormant bucket into the active floor. */
export function relocateEntityToActiveArea(
  state: GameState,
  entityId: EntityId,
  options: RelocateEntityOptions
): RelocateEntityResult {
  const located = locateEntityInWorld(state, entityId);
  if (!located) {
    return { state, relocated: false, relocatedEntityIds: [], blockedReason: 'not_found' };
  }
  if (located.bucket === 'active') {
    return {
      state,
      relocated: false,
      sourceBucket: 'active',
      sourceAreaId: located.areaId,
      relocatedEntityIds: [],
      blockedReason: 'already_active'
    };
  }
  if (located.isOwnedChild === true) {
    return {
      state,
      relocated: false,
      sourceBucket: located.bucket,
      sourceAreaId: located.areaId,
      relocatedEntityIds: [],
      blockedReason: 'owned_child_in_evicted_chunk'
    };
  }

  const includeOwned = options.includeOwned !== false;
  const includeFollowers = options.includeFollowingCompanions !== false;

  switch (located.bucket) {
    case 'persistent': {
      const idsToMove = includeOwned
        ? collectOwnedEntityIds(state, entityId, undefined, { includeLinkedFollowers: includeFollowers })
        : [entityId];
      const nextPersistent = new Map(state.persistentEntities);
      const entries: Array<readonly [EntityId, Readonly<Record<string, Component>>]> = [];
      for (const id of idsToMove) {
        const rec = nextPersistent.get(id);
        if (rec) {
          entries.push([id, rec.components]);
          nextPersistent.delete(id);
        }
      }
      const { nextState, movedIds } = moveRecordsIntoActive(
        state,
        entries,
        entityId,
        options.position,
        ({ nextEntities, nextComponents, nextSpatialIndex }) => ({
          ...state,
          entities: nextEntities,
          components: nextComponents,
          spatialIndex: nextSpatialIndex,
          persistentEntities: nextPersistent
        })
      );
      return {
        state: nextState,
        relocated: true,
        sourceBucket: 'persistent',
        sourceAreaId: located.areaId,
        relocatedEntityIds: movedIds
      };
    }

    case 'active_evicted': {
      const extracted = extractDormantChunkRecordFromGrid(state.map.chunkGrid, entityId);
      if (!extracted.extracted || !extracted.next) {
        return { state, relocated: false, relocatedEntityIds: [], blockedReason: 'not_found' };
      }
      const split = includeOwned
        ? splitEvictedOwnedFollowers(extracted.extracted.components, extracted.extracted.ownedEntities, includeFollowers)
        : { moving: [], stayingRecords: [] };
      let nextGrid = extracted.next;
      if (extracted.chunkKey !== undefined) {
        for (const stay of split.stayingRecords) {
          nextGrid = insertDormantChunkRecordIntoGrid(nextGrid, extracted.chunkKey, stay);
        }
      }
      const entries: ReadonlyArray<readonly [EntityId, Readonly<Record<string, Component>>]> = [
        [extracted.extracted.entityId, extracted.extracted.components],
        ...split.moving
      ];
      const { nextState, movedIds } = moveRecordsIntoActive(
        state,
        entries,
        entityId,
        options.position,
        ({ nextEntities, nextComponents, nextSpatialIndex }) => ({
          ...state,
          entities: nextEntities,
          components: nextComponents,
          spatialIndex: nextSpatialIndex,
          map: { ...state.map, chunkGrid: nextGrid }
        })
      );
      return {
        state: nextState,
        relocated: true,
        sourceBucket: 'active_evicted',
        sourceAreaId: located.areaId,
        relocatedEntityIds: movedIds
      };
    }

    case 'area': {
      const sourceArea = state.areas.get(located.areaId);
      if (!sourceArea) {
        return {
          state,
          relocated: false,
          sourceBucket: 'area',
          sourceAreaId: located.areaId,
          relocatedEntityIds: [],
          blockedReason: 'source_area_missing'
        };
      }
      const idsToMove = includeOwned
        ? collectOwnedEntityIds(state, entityId, undefined, { includeLinkedFollowers: includeFollowers })
        : [entityId];
      const moveSet = new Set<EntityId>(idsToMove);
      const nextAreaComponents = new Map(sourceArea.components);
      const nextAreaSpatial = new Map(sourceArea.spatialIndex);
      const areaCopiedKeys = new Set<string>();
      const entries: Array<readonly [EntityId, Readonly<Record<string, Component>>]> = [];

      for (const id of idsToMove) {
        const comps = nextAreaComponents.get(id);
        if (comps !== undefined) {
          const prevPos = comps[ComponentType.Position] as PositionComponent | undefined;
          if (prevPos !== undefined) {
            patchSpatialIndexInPlace(nextAreaSpatial, areaCopiedKeys, id, prevPos, undefined);
          }
          nextAreaComponents.delete(id);
          entries.push([id, comps]);
        }
      }
      const nextAreaEntities = sourceArea.entities.filter((id) => !moveSet.has(id));
      const nextAreas = new Map<string, AreaData>(state.areas);
      nextAreas.set(located.areaId, {
        ...sourceArea,
        entities: nextAreaEntities,
        components: nextAreaComponents,
        spatialIndex: nextAreaSpatial
      });

      const { nextState, movedIds } = moveRecordsIntoActive(
        state,
        entries,
        entityId,
        options.position,
        ({ nextEntities, nextComponents, nextSpatialIndex }) => ({
          ...state,
          entities: nextEntities,
          components: nextComponents,
          spatialIndex: nextSpatialIndex,
          areas: nextAreas
        })
      );
      return {
        state: nextState,
        relocated: true,
        sourceBucket: 'area',
        sourceAreaId: located.areaId,
        relocatedEntityIds: movedIds
      };
    }

    case 'area_evicted': {
      const sourceArea = state.areas.get(located.areaId);
      if (!sourceArea) {
        return {
          state,
          relocated: false,
          sourceBucket: 'area_evicted',
          sourceAreaId: located.areaId,
          relocatedEntityIds: [],
          blockedReason: 'source_area_missing'
        };
      }
      const extracted = extractDormantChunkRecordFromGrid(sourceArea.map.chunkGrid, entityId);
      if (!extracted.extracted || !extracted.next) {
        return { state, relocated: false, relocatedEntityIds: [], blockedReason: 'not_found' };
      }
      const split = includeOwned
        ? splitEvictedOwnedFollowers(extracted.extracted.components, extracted.extracted.ownedEntities, includeFollowers)
        : { moving: [], stayingRecords: [] };
      let nextGrid = extracted.next;
      if (extracted.chunkKey !== undefined) {
        for (const stay of split.stayingRecords) {
          nextGrid = insertDormantChunkRecordIntoGrid(nextGrid, extracted.chunkKey, stay);
        }
      }
      const nextAreas = new Map<string, AreaData>(state.areas);
      nextAreas.set(located.areaId, {
        ...sourceArea,
        map: { ...sourceArea.map, chunkGrid: nextGrid }
      });
      const entries: ReadonlyArray<readonly [EntityId, Readonly<Record<string, Component>>]> = [
        [extracted.extracted.entityId, extracted.extracted.components],
        ...split.moving
      ];
      const { nextState, movedIds } = moveRecordsIntoActive(
        state,
        entries,
        entityId,
        options.position,
        ({ nextEntities, nextComponents, nextSpatialIndex }) => ({
          ...state,
          entities: nextEntities,
          components: nextComponents,
          spatialIndex: nextSpatialIndex,
          areas: nextAreas
        })
      );
      return {
        state: nextState,
        relocated: true,
        sourceBucket: 'area_evicted',
        sourceAreaId: located.areaId,
        relocatedEntityIds: movedIds
      };
    }

    default:
      return assertNever(located.bucket);
  }
}

/**
 * Wakes a dormant entity (alongside all owned items/followers) from `state.persistentEntities` or
 * `state.map.chunkGrid.evictedChunkEntities` into the active floor, preserving existing coordinates.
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
```
*(Bonus edge case check: notice in `splitEvictedOwnedFollowers`, when `includeOwned === false`, an evicted record has packed `ownedEntities` sitting on it. Wait: if someone ever passes `includeOwned: false` on an `active_evicted`/`area_evicted` root, what happens to its non-following packed items? If `includeOwned === false`, we shouldn't leave packed items deleted — either leave `includeOwned` prohibited on evicted buckets unless unpacked, OR forbid partial unpacking via `{ blockedReason: 'owned_child_in_evicted_chunk' }`! Wait: a sleeping actor in a chunk has NO live entity list entry for its items; deleting `ownedEntities` by omission would destroy them! Making `if (!includeOwned && located.ownedEntities && located.ownedEntities.length > 0 && (located.bucket === 'active_evicted' || located.bucket === 'area_evicted'))` pack/unpack items safely OR returning `blockedReason: 'owned_child_in_evicted_chunk'` guarantees **zero silent item loss**! Better still: if `includeOwned === false` on an evicted bucket with items, just leave packed `ownedEntities` out? No — owned items don't exist outside their parent record unless detached! So returning `blockedReason: 'owned_child_in_evicted_chunk'` if `!includeOwned && (located.ownedEntities?.length ?? 0) > 0` makes item-safety airtight!)*

---

### 4.7 `src/core/ecs/ecs_lifecycle.ts` (Slimmed to ~185 lines)
Keeps exclusively: `restoreSuppressedEquipmentSlots`, `tickEntityItemOverlays`, `tickControllerLinksAndOverlays`, `consumeResourcePool`, `refreshResourcePools` (importing `addComponent`, `getComponent`, `removeComponent`, `removeEntity` from `./ecs_core.ts`).

---

## 5. Exact System & Core Caller Consolidation Diffs

### 5.1 `src/systems/rivalry/query.ts`
Replaces `collectOwnedFromComponentMap` and 75 lines of manual 3-bucket deletion/non-3D spatial rebuild with:
```ts
export function removeNemesisEntity(state: GameState, entityId: EntityId): GameState {
  const located = locateEntityInWorld(state, entityId);
  if (!located) return state;
  const toRemove = collectOwnedEntityIds(state, entityId);
  return removeEntityFromWorld(state, toRemove).state;
}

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
```

### 5.2 `src/systems/rivalry/rivalry_scheduler.ts` (Lines 51–55)
```ts
const sourceLoc = locateEntityInWorld(state, source.entityId);
const targetAreaId = sourceLoc?.areaId ?? state.currentAreaId;
```

### 5.3 `src/systems/social/social_graph.system.ts` (`pruneSocialGraphOnSave`)
Deletes `pruneSocialGraphInComponentMap` + `pruneSocialGraphInChunkGrid` (lines 904–975) and replaces lines 986–1070 with:
```ts
export function pruneSocialGraphOnSave(state: GameState, reachableEntityIds: ReadonlySet<EntityId>): GameState {
  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = getTurnsPerDay(state);
  const maxRelations = state.campaign.rules.social?.maxTrackedRelations ?? MAX_TRACKED_RELATIONS_PER_ACTOR;
  const archivedDeceasedIds = new Set<EntityId>(Object.values(state.deceasedActors ?? {}).map((rec) => rec.entityId));
  return mapAllWorldEntityComponents(state, (_entityId, comps) => {
    const res = pruneSocialGraphFromComponents(
      comps,
      reachableEntityIds,
      currentTurn,
      turnsPerDay,
      maxRelations,
      archivedDeceasedIds
    );
    return res.changed ? res.next : undefined;
  });
}
```

### 5.4 `src/core/save.ts`
1. **`markEvictedEntitiesReachable`** routes via `forEachDormantChunkEntity(grid?.evictedChunkEntities, ...)`:
   ```ts
   function markEvictedEntitiesReachable(
     grid: ChunkedWorldGrid | undefined,
     mark: (id: EntityId) => void,
     reachable: Set<EntityId>
   ): void {
     forEachDormantChunkEntity(grid?.evictedChunkEntities, (entityId, _comps, _chunkKey, isOwnedChild) => {
       reachable.add(entityId);
       if (!isOwnedChild) mark(entityId);
     });
   }
   ```
2. **`collectExtraReferencedEntityIds`** replaces separate `state.areas` / `state.persistentEntities` loops (lines 381–395) with `forEachWorldEntity` (fixing missed `'active'` / `'active_evicted'` / `'area_evicted'` checks, note `laborJobEntityRefCollector` already checks `state.components` via `collectOwnedEntityIds` and `forEachWorldEntity` safely idempotently covers non-active buckets or all non-active buckets when `bucket !== 'active'`!):
   ```ts
   forEachWorldEntity(state, (_entityId, comps, _areaId, bucket) => {
     if (bucket === 'active') return;
     collectLaborJobRefsFromComponents(comps, pushRef);
     collectSchedulePlaceRefsFromComponents(comps, pushRef);
     collectLifeCycleRefsFromComponents(comps, pushRef);
     collectItemLegacyRefsFromComponents(comps, pushRef);
   });
   ```
3. **`pruneOrphanEntities` persistent loop** (lines 423–433): since `collectOwnedEntityIds` is now storage-aware, the manual `inv`/`equip`/`shop`/`attachedSockets` unpacking on `state.persistentEntities` becomes simply:
   ```ts
   for (const id of state.persistentEntities.keys()) {
     mark(id);
   }
   ```
4. **`pruneExpiredThoughtsFromState`** deletes `pruneExpiredThoughtsFromComponentMap` + `pruneExpiredThoughtsFromChunkGrid` (lines 773–815) and becomes:
   ```ts
   export function pruneExpiredThoughtsFromState(state: GameState): GameState {
     const currentTurn = state.globalTurn ?? 0;
     return mapAllWorldEntityComponents(state, (_entityId, comps) => {
       const res = pruneExpiredThoughtsFromComponentRecord(comps, currentTurn);
       return res.changed ? res.next : undefined;
     });
   }
   ```

### 5.5 `src/systems/map.system.ts` (Lines 216–235)
Replaces nested `Object.values(targetMap.chunkGrid.evictedChunkEntities)` loop with:
```ts
if (!foundStairs && spawnX === -1 && targetMap.chunkGrid !== undefined) {
  forEachDormantChunkEntity(targetMap.chunkGrid.evictedChunkEntities, (_id, comps, _key, isOwnedChild) => {
    if (isOwnedChild) return true;
    const portal = comps[ComponentType.Portal] as PortalComponent | undefined;
    if (portal && portal.targetAreaId === state.currentAreaId) {
      const pos = comps[ComponentType.Position] as PositionComponent | undefined;
      if (pos) {
        spawnX = pos.x;
        spawnY = pos.y;
        if (targetZ === undefined) spawnZ = pos.z ?? 0;
        foundStairs = true;
        return false;
      }
    }
    return true;
  });
}
```

### 5.6 `src/systems/nemesis/nemesis_tracker.ts` (Lines 100–210)
Eliminates the stale `nextPersistentEntities` overwrite trap AND restores owned weapons/armor/inventory/companions + `spatialIndex`:
```ts
  // 2. Return Timer Ticking (limbo management)
  const persistentIdsToProcess = Array.from(nextState.persistentEntities.keys());

  for (const entityId of persistentIdsToProcess) {
    const record = nextState.persistentEntities.get(entityId);
    if (!record) continue;
    const nemesis = record.components[ComponentType.Nemesis] as NemesisComponent | undefined;
    if (!nemesis || nemesis.returnDelay === undefined || nemesis.returnDelay <= 0) continue;

    const nextDelay = nemesis.returnDelay - 1;
    const { returnDelay: _cleared, ...nemesisRest } = nemesis;
    const nextNemesis: NemesisComponent =
      nextDelay <= 0 ? nemesisRest : { ...nemesis, returnDelay: nextDelay };
    const targetAreaId = nemesis.targetAreaId || nextState.currentAreaId;

    // Persist ticked nemesis component in limbo first (immutable COW update)
    nextState = updateEntityComponentsInWorld(nextState, entityId, (comps) => ({
      ...comps,
      [ComponentType.Nemesis]: nextNemesis
    }));

    if (nextDelay <= 0 && targetAreaId === nextState.currentAreaId) {
      for (let attempt = 0; attempt < 100; attempt++) {
        const sampled = findRandomWalkableCoord(nextState, () => rng.getUniform(), 1);
        if (sampled && getEntitiesAtPosition(nextState, sampled.x, sampled.y, 0).length === 0) {
          const relocated = relocateEntityToActiveArea(nextState, entityId, {
            position: { mode: 'place', x: sampled.x, y: sampled.y, z: 0 },
            includeOwned: true,
            includeFollowingCompanions: true
          });
          if (!relocated.relocated) break;
          nextState = relocated.state;

          const activeComps = nextState.components.get(entityId);
          if (activeComps?.[ComponentType.Actor] !== undefined) {
            addActor(entityId);
          }

          const eventId = `evt_${nextState.globalTurn}_return_${Math.floor(rng.getUniform() * 10000)}`;
          nextState = {
            ...nextState,
            events: [
              ...nextState.events,
              {
                id: eventId,
                importance: 'high',
                summary: `Returned to ${targetAreaId} to seek vengeance.`,
                type: GameEventType.NemesisReturned,
                entityId,
                areaId: targetAreaId
              }
            ]
          };

          const name = resolveEntityDisplayName(nextState, entityId, 'A nemesis');
          nextState = addMessage(nextState, `${name} has returned to seek vengeance!`, MessageLogCategory.System);
          nextState = recordChronicleEvent(nextState, entityId, eventId);
          break;
        }
      }
    }
  }
```
Notice how clean that is: zero manual `Map` cloning of `nextPersistentEntities`, `spatialIndex` stays synchronized, all owned items/companions return cleanly, and `resolveEntityDisplayName` handles name/title/template fallback cleanly!

---

## 6. AST Import Migration Map & SSOT Update

When deleting `src/core/ecs.ts` AND splitting symbols out of `ecs_core.ts` / `ecs_lifecycle.ts` / `ecs_world_storage.ts` / `ecs_spawner.ts`, the temporary TypeScript AST codemod rewrites imports from **any** of `core/ecs.ts`, `core/ecs/ecs_core.ts`, `core/ecs/ecs_lifecycle.ts`, `core/ecs/ecs_world_storage.ts`, or `core/ecs/ecs_spawner.ts` using this authoritative mapping:

| Symbol(s) | Authoritative Target File (`src/core/ecs/...`) |
| --- | --- |
| `updateSpatialIndex`, `patchSpatialIndexForEntity`, `patchSpatialIndexInPlace`, `getEntitiesAtPosition` | `ecs_spatial.ts` |
| `forEachDormantChunkEntity`, `findDormantChunkEntity`, `updateDormantChunkEntityInGrid`, `mapDormantChunkEntitiesInGrid`, `removeDormantChunkEntitiesFromGrid`, `extractDormantChunkRecordFromGrid`, `insertDormantChunkRecordIntoGrid`, `type DormantChunkMatch` | `ecs_chunk_storage.ts` |
| `type WorldStorageBucket`, `type WorldEntityLocation`, `locateEntityInWorld`, `isEntityIdInUse`, `getWorldEntityComponent`, `updateEntityComponentsInWorld`, `mapAllWorldEntityComponents`, `forEachWorldEntity`, `someWorldEntityComponents`, `removeEntityFromWorld` | `ecs_world_storage.ts` |
| `createEntity`, `addComponent`, `removeComponent`, `getComponent`, `queryEntities`, `removeEntity`, `isPlayerEntity`, `getPlayerEntityId` | `ecs_core.ts` |
| `resolveEntityDisplayName`, `createDefaultMemoryComponent` | `ecs_display.ts` |
| `withEcsBatch`, `withEcsBatchState`, `type EcsBatch` | `ecs_batch.ts` |
| `spawnItem`, `promoteEntity` | `ecs_item_promoter.ts` *(also remove line-46 barrel re-export in `ecs_spawner.ts`)* |
| `spawnEntity` | `ecs_spawner.ts` |
| `DEFAULT_ACTOR_INVENTORY_CAPACITY`, `initializeActorEquipmentAndInventory`, `equipActorDefaultArmaments` | `ecs_spawner_equipment.ts` |
| `collectOwnedEntityIds`, `shouldControlledEntityFollowAcrossAreas`, `type ExtraEntityRefCollector`, `type CollectOwnedOptions` | `ecs_ownership.ts` |
| `restoreSuppressedEquipmentSlots`, `tickEntityItemOverlays`, `tickControllerLinksAndOverlays`, `consumeResourcePool`, `refreshResourcePools` | `ecs_lifecycle.ts` |
| `moveToLimbo`, `wakeEntityIntoActiveArea`, `relocateEntityToActiveArea`, `type RelocatePositionPolicy`, `type RelocateEntityOptions`, `type RelocateEntityResult` | `ecs_world_relocation.ts` |

*(Checks both `'.../core/ecs'` / `'.../core/ecs.ts'` AND `'.../core/ecs/ecs_core.ts'` like `age_stage.system.ts:16`, `'.../core/ecs/ecs_lifecycle.ts'`, `'.../core/ecs/ecs_world_storage.ts'`, `'.../core/ecs/ecs_spawner.ts'` across `src/`, `tests/`, and `scripts/`!)*

---

## 7. Authentic Live-Pipeline Test Strategy (`tests/core/ecs_world_storage.test.ts` + Existing Suites)

1. **5-Bucket `locateEntityInWorld` / `updateEntityComponentsInWorld` + Dormant `2x2` Spatial Sync:**
   - Spawn a `2x2` actor onto a dormant floor via `processChangeAreaIntent`, update its `PositionComponent` via `updateEntityComponentsInWorld`, assert all 4 old 3D `toSpatialKey` entries vanish and all 4 new footprint keys exist on `areaData.spatialIndex`.
2. **`removeEntityFromWorld` + `removeNemesisEntity` Across Evicted Chunks + Child Scrubbing:**
   - Evict a nemesis with equipped gear into `evictedChunkEntities`, invoke `removeNemesisEntity`, verify both root and `ownedEntities` vanish without touching sibling records; separately call `removeEntityFromWorld(state, childItemId)` and confirm parent `Inventory`/`Equipment` slot pointers are scrubbed cleanly inside `evictedChunkEntities`.
3. **Save Pruner Consolidation (`pruneSocialGraphOnSave`, `pruneExpiredThoughtsFromState`, `collectExtraReferencedEntityIds`):**
   - Preserve `tests/social/psychology_needs_registries.test.ts` AND test an `ItemLegacy`/`LifeCycle`-referenced entity stored inside `'active_evicted'` during `pruneOrphanEntities`.
4. **Part A Persistent Limbo Wake Symmetry (`moveToLimbo` + `wakeEntityIntoActiveArea` + `nemesis_tracker`):**
   - `spawnEntity` with sword + potion, `moveToLimbo`, verify items in `persistentEntities`, run `wakeEntityIntoActiveArea` and separately tick `processNemesisSystem` (`nemesis_tracker.ts`) — assert root, sword, potion, and `spatialIndex` are restored to active with zero leftovers in `persistentEntities`.
5. **Part B Cross-Area Extraction (`relocateEntityToActiveArea`) Matrix:**
   - **`'area'` + `'place'`:** Relocate an actor with inventory item + following companion + `'hold'` companion from dormant `'homestead'` to `(12, 14, 0)` on active floor. Assert actor + following companion move onto `state.spatialIndex` at `(12, 14, 0)` preserving any multi-tile footprint; carried sword moves to `state.components` **without** a ground `PositionComponent`; `'hold'` companion remains on `'homestead'`.
   - **`'area_evicted'` + `'strip'`:** Evict actor + `ownedEntities` in dormant `'homestead'`, relocate with `{ mode: 'strip' }`, verify packed children unpack cleanly with no stale coordinates and vanish from `homestead.map.chunkGrid.evictedChunkEntities`.
   - **Owned-child & `includeOwned: false` eviction guards:** Verify both `isOwnedChild: true` and `includeOwned: false` on a packed evicted record return `blockedReason: 'owned_child_in_evicted_chunk'` cleanly with zero state mutation.

---

## 8. Cascading Effects & Edge-Case Checklist

- [x] **No `nextPersistentEntities` clobber in `nemesis_tracker.ts`:** Replaced stale pre-loop `Map` snapshot with per-iteration `updateEntityComponentsInWorld` + `relocateEntityToActiveArea`.
- [x] **Zero-leak `z` omission in `'place'` mode:** When relocating to `z = 0`, stale `z` from a prior non-zero `PositionComponent` is explicitly omitted rather than carried over.
- [x] **Internal `src/core/ecs/ecs_*` direct leaf callers included in codemod:** E.g., `age_stage.system.ts:16` importing `resolveEntityDisplayName` from `ecs_core.ts`, `day_night_environment.test.ts`, etc.
- [x] **Multi-tile footprint & non-placement invariant:** Preserved on spatial units (`rootId` / `Actor` / `Position`), never attached onto carried items or equipment slots.
- [x] **SSOT 100% parity (`scripts/run-validator.ts`):** Update `docs/ssot/ssot_console.json` (remove `src/core/ecs.ts`, add 5 new modules, update canonical entry points on modified modules) and regenerate `docs/SSOT_CONSOLE.md` via `bun scripts/map-codebase.ts`.

**Ready for approval:** Confirm to proceed with Phase 3 implementation step-by-step according to this code-complete plan.
