# ECS World-Storage SPOC Expansion — Phase 1 Research Notes
**Scope:** Completing the Tier 1 5-Bucket World-Storage ECS SPOC (`src/core/ecs/ecs_world_storage.ts`), consolidating remaining duplicate 5-bucket/limbo/spatial loops, and evaluating the Optional Extension (5-bucket `collectOwnedEntityIds`, persistent owned-item wake symmetry, and cross-area relocation).

> **Status:** Phase 1 Research Pass (Problem Space & Codebase Discovery). No `.ts` source code has been modified. Waiting for User confirmation before Phase 2 (`./docs/implementation_plan.md`).

---

## 1. Executive Problem Framing

Milestone 213 introduced `src/core/ecs/ecs_world_storage.ts` as the centralized Tier 1 5-bucket ECS World-Storage SPOC covering `'active'`, `'persistent'`, `'active_evicted'`, `'area'`, and `'area_evicted'` (including `ownedEntities` inside `DormantChunkEntityRecord`). While `succession.system.ts`, `rivalry/query.ts` (partially), `social_graph.system.ts` (partially), and `resolveEntityDisplayName` now route through it, a full codebase audit reveals **five active structural gaps**:

1. **`removeNemesisEntity` (`src/systems/rivalry/query.ts:125–200`) silently bypasses evicted streaming chunks:** While `findNemesisComponents`, `updateNemesisComponents`, and `findAllNemeses` in the same file were migrated to `ecs_world_storage.ts`, `removeNemesisEntity` still hand-rolls deletion across `active`, `persistentEntities`, and `state.areas` — and **never inspects `evictedChunkEntities`**, leaving slain/demoted nemeses stranded in dormant chunks and using a stale `${pos.x},${pos.y}` spatial-key format when rebuilding dormant area `spatialIndex` (missing `z` depth and multi-tile footprints).
2. **Duplicate ~80–100 line hand-rolled 5-bucket traversals remain in two hot save paths:** `pruneSocialGraphOnSave` (`src/systems/social/social_graph.system.ts:931–1070`) and `pruneExpiredThoughtsFromState` (`src/core/save.ts:789–870`) both duplicate `mapAllWorldEntityComponents` verbatim (including private `prune*InChunkGrid` helpers). Additionally, `collectExtraReferencedEntityIds` (`save.ts:381–395`) walks `state.areas` and `state.persistentEntities` manually while **skipping `evictedChunkEntities`**.
3. **Import cycle blocks `ecs_core.ts` from reusing `ecs_world_storage.ts`:** Because `ecs_world_storage.ts` imports `patchSpatialIndexForEntity` and `updateSpatialIndex` from `ecs_core.ts`, `ecs_core.ts` cannot import `locateEntityInWorld` cleanly. As a result, `ecs_core.ts` keeps two private duplicate 5-bucket scanners: `isEntityInDormantChunkMap` (`ecs_core.ts:12–43`, used by `isEntityIdInUse`) and `findEntityComponentMapAcrossWorld` (`ecs_core.ts:338–373`, used by `resolveEntityDisplayName`).
4. **Silent `areaData.spatialIndex` desync & awkward visitor ergonomics:** `updateEntityComponentsInWorld` (`ecs_world_storage.ts:250–266`) patches `state.spatialIndex` when editing `'active'` entities, **but omits patching `areaData.spatialIndex`** when editing `PositionComponent` on `'area'` entities. Meanwhile, non-short-circuiting collectors (`findAllNemeses`, `listEligibleSuccessors`, `collectExtraReferencedEntityIds`) must return `false` from `someWorldEntityComponents` instead of calling a dedicated `forEachWorldEntity`.
5. **Asymmetric Ownership & Limbo/Area Wake-Up (The Optional Extension):** `moveToLimbo` (`ecs_lifecycle.ts:333`) packs a root actor *and all owned inventory/equipment/socket items* into `state.persistentEntities` as flat records, **whereas `wakeEntityIntoActiveArea` (`ecs_world_storage.ts:487–501`) and `nemesis_tracker.ts:122–155` wake ONLY the root `entityId`**, stranding owned items in `persistentEntities`! Furthermore, `collectOwnedEntityIds` (`ecs_lifecycle.ts:70`) only inspects `'active'` (`state.components` / `state.entities`), forcing `save.ts` and `rivalry/query.ts` to re-implement local `collectOwnedFromComponentMap` helpers.

---

## 2. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Pure 3D Spatial Index Patching** (currently inside `ecs_core.ts`) | Extract `src/core/ecs/ecs_spatial.ts` (`patchSpatialIndexForEntity`, `patchSpatialIndexInPlace`, `updateSpatialIndex`, `getEntitiesAtPosition`) | Breaks the `ecs_core ↔ ecs_world_storage` cycle cleanly while keeping `Rule #8` strict downward DAG (`ecs_core` & `ecs_world_storage` → `ecs_spatial`). Eliminates `isEntityInDormantChunkMap` & `findEntityComponentMapAcrossWorld` duplicates. | **Boundary:** Keep `spatialIndex` key semantics (`toSpatialKey(x, y, z)` + multi-tile footprints) encapsulated in `ecs_spatial.ts`. Do NOT touch `createEntity` / `addComponent` signatures in `src/core/ecs.ts` so external imports stay 100% unchanged. | **Extract (`ecs_spatial.ts`)** |
| **World-Wide Entity Deletion** (`removeNemesisEntity` + future deletions) | `removeEntityFromWorld(state, entityId, options?)` in `ecs_world_storage.ts` | Eliminates ~75 lines of manual 3-bucket removal in `rivalry/query.ts`, closes the missing `evictedChunkEntities` bug, fixes the stale `${x},${y}` area spatial key bug, and serves any future faction/quest/purge system deleting an entity regardless of storage bucket. | **Boundary:** Do NOT silently cascade-delete campaign-level records like `HouseholdRecord` or `SettlementSiteState` inside low-level ECS deletion — ECS deletion should prune entities/owned items and patch `spatialIndex`, leaving higher-level social/political cleanup to domain systems. | **Generalize in Tier 1 SPOC** |
| **Read-Only Multi-Bucket Traversal & Sub-Visitors** | `forEachWorldEntity(state, visitor)` + `forEachDormantChunkEntity(evicted, visitor)` | Gives `findAllNemeses`, `collectExtraReferencedEntityIds` (`save.ts`), `rivalry_scheduler.ts`, and `map.system.ts` (evicted portal scan) a zero-allocation read-only visitor without abusing `someWorldEntityComponents(... => false)` or scanning `evictedChunkEntities` manually. | **Boundary:** Read-only visitor must never allocate intermediate arrays/Maps or wrap components in `{ ...comps }`. For hot per-frame active-area loops (AI, FOV, physics), callers MUST keep using `state.entities` / `getComponent` directly—never scan dormant areas on a per-turn tick. | **Generalize in Tier 1 SPOC** |
| **Save-Time 5-Bucket Component Pruning** (`pruneSocialGraphOnSave`, `pruneExpiredThoughtsFromState`) | Route both through `mapAllWorldEntityComponents` in `ecs_world_storage.ts` | Deletes ~170 lines of identical hand-rolled 5-bucket + `ownedEntities` copy-on-write cloning in `social_graph.system.ts` and `save.ts`. Guarantees any future 6th bucket (if one ever exists) works automatically across all mappers. | **Boundary:** Preserve save-specific `WeakMap`/fast-path early returns inside the per-entity mapper callback so untouched entity dictionaries keep reference identity (`return undefined` when unchanged). Do NOT pull domain pruning logic (thought expiration, insight caps) into `core/ecs/`. | **Reuse existing SPOC** |
| **Multi-Bucket Ownership & Cross-Area Wake-Up *(Optional Extension)*** | Storage-aware `collectOwnedEntityIds` + persistent owned-item waking + optional `relocateEntityToActiveArea` | Fixes the real `moveToLimbo` ↔ `wakeEntityIntoActiveArea` asymmetry (owned items left behind in `persistentEntities`), eliminates `collectOwnedFromComponentMap` in `rivalry/query.ts`, and fixes `nemesis_tracker.ts` leaving nemesis equipment in limbo when returning. | **Boundary (Crucial):** Cross-area relocation from `'area'` or `'area_evicted'` MUST require explicit destination coordinates (or strip stale `PositionComponent`) and MUST NOT handle camera/player floor transitions, `wakeSavedAreaFloor`, or procedural chunk loading (`chunk_streaming.ts`). | **Approve Split (See §7)** |
| **Floor Transition, Chunk Streaming & Nemesis AI** (`chunk_streaming.ts`, `map_wake_respawn.ts`, `nemesis_tracker.ts`, `chunk_store.ts`) | **Keep Outside `ecs_world_storage.ts`** | Clear separation of concerns: spatial chunk windowing, IndexedDB binary chunk deltas (`WorldChunk` tiles), Encounter Director respawns, and nemesis return scheduling depend on map/scheduler/RNG systems above `core/ecs`. | Moving these into `ecs_world_storage.ts` would violate `Rule #8` (downward dependencies: `core` must not import `systems/map`, `scheduler`, or `rng` loops) and create a >1,200-line god module. | **Exclude cleanly** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

Grep across `src/` and `tests/` (`evictedChunkEntities`, `persistentEntities`, `state.areas`, `collectOwnedEntityIds`, `moveToLimbo`, `wakeEntityIntoActiveArea`, `removeNemesisEntity`, `isEntityIdInUse`):

| Operation / Concern | Canonical SPOC Owner | Fragmented / Bypassed Call Sites Found | Issue / Consolidation Strategy |
| --- | --- | --- | --- |
| **Entity ID Collision Check & Display Name** | `locateEntityInWorld` (`ecs_world_storage.ts`) | `src/core/ecs/ecs_core.ts:12–43` (`isEntityInDormantChunkMap` + `isEntityIdInUse`), `ecs_core.ts:338–373` (`findEntityComponentMapInDormantChunks` + `findEntityComponentMapAcrossWorld`) | Duplicate 5-bucket search caused solely by `ecs_world_storage` importing spatial functions from `ecs_core.ts`. Extract `ecs_spatial.ts` -> route both through `locateEntityInWorld`. |
| **5-Bucket Component Copy-on-Write Mapping** | `mapAllWorldEntityComponents` (`ecs_world_storage.ts:341`) | `src/systems/social/social_graph.system.ts:931–1070` (`pruneSocialGraphOnSave` + `pruneSocialGraphInChunkGrid`), `src/core/save.ts:789–870` (`pruneExpiredThoughtsFromState` + `pruneExpiredThoughtsFromChunkGrid`) | ~170 lines of duplicate cloning across `state.components`, `state.map.chunkGrid`, `state.areas`, `area.map.chunkGrid`, and `state.persistentEntities`. Route both through `mapAllWorldEntityComponents`. |
| **World-Wide Entity Deletion (+ Owned Children)** | *Missing in SPOC* (`removeEntityFromWorld`) | `src/systems/rivalry/query.ts:125–200` (`removeNemesisEntity`) | Skips `evictedChunkEntities` completely (`active_evicted`, `area_evicted`), duplicates `collectOwnedFromComponentMap`, and rebuilds dormant `area.spatialIndex` with non-3D key `${pos.x},${pos.y}` instead of `toSpatialKey` / footprints. Add `removeEntityFromWorld` and delegate `removeNemesisEntity`. |
| **Area Spatial Index Sync on Dormant Area Edit** | `patchSpatialIndexForEntity` (to `ecs_spatial.ts`) | `src/core/ecs/ecs_world_storage.ts:250–266` (`updateEntityComponentsInWorld` `'area'` branch) | Updates `areaData.components` without patching `areaData.spatialIndex` when `PositionComponent` changes on a dormant area entity. Patch `areaData.spatialIndex` symmetrically with `'active'`. |
| **World-Wide Read-Only Scanning & Area Lookup** | `locateEntityInWorld` & *Missing `forEachWorldEntity`* | `src/core/save.ts:372–397` (`collectExtraReferencedEntityIds`), `src/systems/rivalry/rivalry_scheduler.ts:54`, `src/systems/map.system.ts:216–235`, `src/systems/rivalry/query.ts:210` (`findAllNemeses`) | `collectExtraReferencedEntityIds` misses `evictedChunkEntities` for labor/schedule/lifecycle/legacy refs; `rivalry_scheduler` only checks `persistentEntities` instead of `locateEntityInWorld`; `map.system` loops `evictedChunkEntities` manually; `findAllNemeses` misuses `someWorldEntityComponents`. |
| **Ownership Traversal & Limbo Wake Symmetry *(Optional)*** | `collectOwnedEntityIds` (`ecs_lifecycle.ts:70`) + `wakeEntityIntoActiveArea` (`ecs_world_storage.ts:478`) | `src/systems/rivalry/query.ts:68–116` (`collectOwnedFromComponentMap`), `src/core/save.ts:423–433` (manual persistent child loop), `src/systems/nemesis/nemesis_tracker.ts:122–155` (persistent root-only wake), `src/systems/nemesis/nemesis_hierarchy.ts:228–260` (limbo round-trip) | `collectOwnedEntityIds` is active-only; `wakeEntityIntoActiveArea` only wakes owned items for `active_evicted` and drops/strands owned items inside `persistentEntities`! Covered in §7. |

---

## 4. Three-Tier Placement & Declarative Purity Check

### Architecture Mapping
- **Tier 1 — Core Console (`src/core/ecs/`, `src/core/save.ts`, `src/systems/`):**
  - `src/core/ecs/ecs_spatial.ts`: Ruleset-agnostic 3D/multi-tile `spatialIndex` helpers (`patchSpatialIndexForEntity`, `patchSpatialIndexInPlace`, `updateSpatialIndex`, `getEntitiesAtPosition`), re-exported via `src/core/ecs.ts`.
  - `src/core/ecs/ecs_world_storage.ts`: Canonical 5-bucket entity storage SPOC (`locateEntityInWorld`, `getWorldEntityComponent`, `updateEntityComponentsInWorld`, `mapAllWorldEntityComponents`, `someWorldEntityComponents`, `forEachWorldEntity`, `forEachDormantChunkEntity`, `removeEntityFromWorld`, `wakeEntityIntoActiveArea`, and optional `relocateEntityToActiveArea`).
  - `src/core/ecs/ecs_core.ts`, `src/core/ecs/ecs_lifecycle.ts`, `src/core/ecs/ecs_batch.ts`: Rewire `isEntityIdInUse`, `resolveEntityDisplayName`, and `collectOwnedEntityIds` cleanly down to `ecs_spatial.ts` / `ecs_world_storage.ts`.
  - `src/core/save.ts`, `src/systems/social/social_graph.system.ts`, `src/systems/rivalry/query.ts`, `src/systems/rivalry/rivalry_scheduler.ts`, `src/systems/map.system.ts`: Thin callers delegating traversal, deletion, and lookup to the SPOC.
- **Tier 2 — Ruleset Cartridges (`src/rulesets/*`):** **Zero changes.** All storage buckets and ownership pointers (`Inventory`, `Equipment`, `Shop`, `Item.attachedSockets`, `ControllerLink`) are 100% ruleset-agnostic Console ECS primitives.
- **Tier 3 — Campaign / Ruleset JSON (`public/data/*`):** **Zero schema changes.** Storage normalization and SPOC consolidation are purely internal engine invariants with zero save-format breakage.

### "New Content Mod" Litmus Test
> *"If a campaign author adds a new item/companion/ambition/nemesis template in JSON tomorrow—stored on the active floor, packed into an evicted 16×16 chunk, parked in a sleeping floor, or exiled to persistent limbo—will every engine lookup, deletion, save-pruner, and wake-up handle it without editing a `.ts` file?"*

**Answer: YES** (and **strictly stronger than today** once `removeEntityFromWorld`, `collectExtraReferencedEntityIds`, and persistent owned-item wake symmetry are closed). No content-ID branching exists anywhere in `ecs_world_storage.ts`; ownership and follow rules already rely strictly on declarative `ComponentType.*` and `shouldControlledEntityFollowAcrossAreas` metadata.

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| **Extract `src/core/ecs/ecs_spatial.ts`** | `src/core/ecs/ecs_core.ts`, `ecs_batch.ts`, `ecs_lifecycle.ts`, `ecs_world_storage.ts` | `src/core/ecs.ts` preserves identical public re-exports (no external caller breakage) | `docs/ssot/ssot_console.json`, regenerated `docs/SSOT_CONSOLE.md`, `lint:arch` cycle verification |
| **Route `isEntityIdInUse` & `resolveEntityDisplayName` through `locateEntityInWorld`** | `createEntity` (`ecs_core.ts`), `EcsBatch.createEntity` (`ecs_batch.ts`), UI/log display name resolvers | Removes duplicate `isEntityInDormantChunkMap` & `findEntityComponentMapAcrossWorld` | Verify hot-loop batch spawning in `ecs_spatial_batch.test.ts` stays O(1) for `'active'` hits (`state.components.has(id)` short-circuit) |
| **Add `removeEntityFromWorld` & rewire `removeNemesisEntity`** | `src/systems/rivalry.system.ts` (`duel`/`betrayal` loser removal) | `rivalry/query.ts`, `areaData.spatialIndex`, `chunkGrid.evictedChunkEntities`, `worker` / reservation cleanup callers | Note: if a deleted entity was a child inside `rec.ownedEntities`, ensure parent `Inventory`/`Equipment`/`Shop` refs don't dangle or pass `collectOwnedEntityIds` closure cleanly |
| **Route `pruneSocialGraphOnSave` & `pruneExpiredThoughtsFromState` via `mapAllWorldEntityComponents`** | `src/core/save.ts` (`pruneOrphanEntities`, `saveGame` budget overflow trimmer) | `social_graph.system.ts`, `save.ts` (`tests/social/psychology_needs_registries.test.ts`) | Verify save-size pruning stays deterministic and preserves unchanged object references (`mapper` returns `undefined`) |
| **Add `forEachWorldEntity` + route `collectExtraReferencedEntityIds`, `rivalry_scheduler`, `findAllNemeses`, `map.system`** | `save.ts` orphan reachability, `rivalry_scheduler.ts` (`scheduleRivalry`), `map.system.ts` floor entry portal lookup | Prevents false-positive pruning of entities referenced only inside `evictedChunkEntities` (e.g., dormant parent/founder/gestation partner links) | `findAllNemeses`, `listEligibleSuccessors`, `tests/world/streaming_chunks.test.ts` / nemesis tests |
| ***(Optional)* Storage-aware `collectOwnedEntityIds` & Persistent Owned-Item Wake Symmetry** | `moveToLimbo`, `wakeEntityIntoActiveArea`, `nemesis_tracker.ts`, `succession.system.ts`, `save.ts:pruneOrphanEntities` | `ecs_lifecycle.ts`, `ecs_world_storage.ts` | Check `nemesis_tracker.ts` wake-up tests, `ecs_spatial_batch.test.ts` (`moveToLimbo`), and `ambitions_succession_legacy.test.tsx` |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

### Q1. Hot-Loop Performance & Reference Identity Inside `mapAllWorldEntityComponents` and `locateEntityInWorld`
- **Question:** Moving `isEntityIdInUse`, `pruneExpiredThoughtsFromState`, and `pruneSocialGraphOnSave` onto SPOC helpers touches entity creation batches (`withEcsBatch`) and save serialization under tight 5 MB budgets. Could generalizing hurt performance or break copy-on-write reference stability?
- **Findings:**
  - `locateEntityInWorld` checks `state.components.get(entityId)` **first** ($O(1)$ Map lookup) before checking `persistentEntities`, `state.map.chunkGrid`, or iterating `state.areas`. `isEntityIdInUse` fast-paths `state.components.has(id)` similarly, so normal entity creation inside an active chunk pays zero extra cost.
  - `mapAllWorldEntityComponents` (`ecs_world_storage.ts:341`) already checks `if (mapped !== undefined && mapped !== comps)` before cloning any `Map` or `AreaData`, and returns the exact original `state` reference when `!modified`. Both `pruneSocialGraphOnSave` and `pruneExpiredThoughtsFromState` naturally match this contract (`return undefined` when no field changed).
  - **Subtle catch fixed by inspection:** In `rivalry/query.ts:65`, `updateNemesisComponents` currently wraps `{ ...comps }` unconditionally (`updater({ ...comps })`) even when the caller doesn't change anything; keeping `mapAllWorldEntityComponents` strict (`undefined` = no-op) avoids accidental clones.

### Q2. Dormant `ownedEntities` Ownership Graph vs. Owned-Child Deletion (`isOwnedChild`)
- **Question:** Inside `'active_evicted'` and `'area_evicted'`, `DormantChunkEntityRecord` nests child entities in `rec.ownedEntities` instead of storing them top-level. How must `removeEntityFromWorld` and `forEachWorldEntity` handle `isOwnedChild`?
- **Findings:**
  - Look closely at `removeEntityFromWorld`: if `targetId` is a **root** record (`rec.entityId === targetId`), removing the entire `DormantChunkEntityRecord` removes the actor *and* its packed `ownedEntities` atomically.
  - However, if a caller deletes a **sub-entity** (e.g., an owned companion `ControllerLinkComponent` or socketed gem) where `child.entityId === targetId` (`isOwnedChild === true`), removing `child` from `rec.ownedEntities` leaves its ID inside the parent's `InventoryComponent.items` / `EquipmentComponent.slots` unless cleaned, AND if a caller deletes an entity in `'active'` that holds a foreign key to an `'active_evicted'` entity (rare, e.g., labor job target or non-following companion), traversing via a bucket-aware `collectOwnedEntityIds` is essential before deleting!
  - Furthermore, `save.ts` (`markEvictedEntitiesReachable`, line 246) explicitly adds `child.entityId` for `rec.ownedEntities`, so deleting an unused nemesis from `evictedChunkEntities` via `removeEntityFromWorld` also stops dead nemeses and their gear from bloating the save file indefinitely.

### Q3. IndexedDB Offloading (`chunk_store.ts`) & `evictedChunkEntities` Consistency
- **Question:** Does `src/core/chunk_store.ts` offload entity records (`evictedChunkEntities`) to IndexedDB, or only terrain/fluid/lighting `WorldChunk` buffers? Could `removeEntityFromWorld` or relocation go out of sync with IndexedDB?
- **Findings:**
  - Inspected `src/core/chunk_store.ts` (`saveWorldChunkDelta`, `loadWorldChunkDelta`, `overlayPersistedDeltasOnGrid`): IndexedDB `WORLD_CHUNKS_STORE` stores **binary terrain/tile `WorldChunk` buffers only**.
  - Entity records (`evictedChunkEntities` inside `ChunkedWorldGrid`) always remain in-memory on `GameState.map.chunkGrid` / `AreaData.map.chunkGrid` and serialize in JSON inside `SerializedChunkStreamingState`.
  - Therefore, mutating or deleting entities across all 5 buckets via `ecs_world_storage.ts` is **100% synchronous and atomic with `GameState`**, with zero async IndexedDB desync risk!
  - **One exception to note:** if a deleted or relocated worker entity held a spatial reservation in `state.colonyState.reservations` (`releaseAllWorkerReservations`, called in `chunk_streaming.ts:191`), releasing reservations stays a caller/system responsibility (outside `core/ecs/`).

### Q4. Dormant Area `spatialIndex` Integrity (`updateEntityComponentsInWorld` & `removeEntityFromWorld`)
- **Question:** Are all dormant areas (`state.areas.get(areaId)`) guaranteed to stay spatially consistent if components or entities change while the area is asleep?
- **Findings:**
  - Right now `updateEntityComponentsInWorld` (`ecs_world_storage.ts:250–266`) updates `areaData.components` **without patching `areaData.spatialIndex`** when `ComponentType.Position` changes!
  - Even worse, `removeNemesisEntity` (`rivalry/query.ts:168–180`) rebuilds `areaData.spatialIndex` on removal using `${pos.x},${pos.y}` instead of `toSpatialKey(pos.x, pos.y, z)` and ignores `footprintWidth` / `footprintHeight` / `footprintDepth` — subtly breaking 3D multi-Z stairs/tiles and Large+ (`2x2`) monsters!
  - Once `ecs_spatial.ts` is extracted, both `updateEntityComponentsInWorld` (`'area'` branch) and `removeEntityFromWorld` can use `patchSpatialIndexForEntity` / `patchSpatialIndexInPlace` directly so every area's `spatialIndex` obeys exact 3D multi-tile invariants.

---

## 7. Deep-Dive: Considerations for the Optional Extension
*(Persistent Owned-Item Wake Symmetry, Storage-Aware `collectOwnedEntityIds`, and Cross-Area Relocation)*

The optional extension covers **upgrading `ecs_world_storage.ts` + `ecs_lifecycle.ts` from "lookup/map/delete across 5 buckets" to "ownership-complete wake & cross-area entity migration."** Before opting into this, evaluate five concrete technical considerations discovered in the codebase:

### 7.1 Real Bug Exposed Today: `moveToLimbo` vs. `wakeEntityIntoActiveArea` Asymmetry
- **How `moveToLimbo` (`ecs_lifecycle.ts:333–362`) stores entities:** It runs `collectOwnedEntityIds(state, rootEntityId)` and moves **every owned entity** (inventory items, equipped items, shop inventory, socketed gems, following companions) out of `state.entities` / `state.components` and writes each one as a **separate flat entry** in `state.persistentEntities` (`nextPersistent.set(id, { areaId, components })`).
- **How `wakeEntityIntoActiveArea` (`ecs_world_storage.ts:487–501`) currently wakes from `persistentEntities`:** It ONLY deletes and restores `entityId` itself! Every equipped sword, potion, socket, or companion moved into `persistentEntities` alongside `entityId` **stays stranded inside `state.persistentEntities`** (still reachable by `save.ts:425`, invisible on the active floor, and `getComponent(state, itemId, ...)` returns `undefined`!).
- **Same bug in `nemesis_tracker.ts:121–155`:** When a nemesis's `returnDelay` expires and it returns to the player's floor, `nemesis_tracker.ts` manually pulls only `entityId` out of `state.persistentEntities`, leaving the nemesis's gear in limbo.
- **Why fixing this part is strongly recommended even without cross-area relocation:**
  - Making `collectOwnedEntityIds(state, rootEntityId)` storage-aware (reading via `getWorldEntityComponent` / `locateEntityInWorld` instead of `'active'`-only `getComponent`, and optionally resolving `ControllerLink` across `persistentEntities` when waking from limbo) allows `wakeEntityIntoActiveArea` to wake the **entire ownership closure** from `persistentEntities` — matching the `ownedEntities` hydration it already performs for `active_evicted` (`ecs_world_storage.ts:537`).

### 7.2 `collectOwnedEntityIds` Traversal Scope & Cycle/Ownership Boundaries
- **Subtle Trap #1 — `ControllerLinkComponent` scan scope (`ecs_lifecycle.ts:114–125`):**
  - Currently `collectOwnedEntityIds` scans `for (const candidateId of state.entities)` looking for companions whose `link.controllerEntityId === currentId` and `shouldControlledEntityFollowAcrossAreas` is true.
  - If `collectOwnedEntityIds` is made 5-bucket-aware, **should it scan all 5 buckets for `ControllerLinkComponent` on every call?**
  - **NO for hot callers!** `chunk_streaming.ts:107` calls `collectOwnedEntityIds` for protected actors and every evicted chunk root, and `map.system.ts:116` calls it on floor transitions. Scanning `state.areas` (multi-thousand entity maps) inside every hop of `collectOwnedEntityIds` would turn an $O(\text{inventory} + \text{activeEntities})$ BFS into $O(\text{worldEntities}^2)$.
  - **Clean Design Solution:**
    - Keep component-dictionary lookups (`Inventory`, `Equipment`, `Shop`, `Item.attachedSockets`) 5-bucket-aware with an $O(1)$ active fast-path (`state.components.get(id) ?? locateEntityInWorld(state, id)?.components`).
    - Keep `ControllerLink` companion scanning **bucket-scoped**: scan `state.entities` when root is `'active'`, `state.persistentEntities` when root is `'persistent'`, or `areaData.entities` when migrating out of a specific `'area'` (or pass an explicit `scopeBucket` / optional `includeLinkedFollowers`). Notice also `shouldControlledEntityFollowAcrossAreas` (`ecs_lifecycle.ts:36`) calls `getComponent(state, entityId, ComponentType.AI)` — switching that single line to `getWorldEntityComponent` keeps follower checks accurate in `'persistent'` and `'area'`!
- **Subtle Trap #2 — Shared / Household Ownership Must NOT Cascade on Death or Eviction:**
  - `extraCollectors` (like `laborJobEntityRefCollector` in `save.ts:408`, which collects `targetEntityId`, `workshopEntityId`, `LifeCycle.gestation.partnerEntityId`, `ItemLegacy.founderEntityId`) are **reference reachability** edges for garbage collection (`pruneOrphanEntities`), NOT **physical containment/deletion** edges!
  - Deleting or moving an actor must NEVER delete or kidnap their spouse, their workshop building, or a legacy weapon's founder (`ItemLegacy.founderEntityId`). So `removeEntityFromWorld` and `wakeEntityIntoActiveArea` must pass `extraCollectors: undefined` (physical containment only: `Inventory`, `Equipment`, `Shop`, `attachedSockets`, and optionally following `ControllerLink`).

### 7.3 Cross-Area Relocation (`'area'` / `'area_evicted'` → `'active'`) Hazards
If `wakeEntityIntoActiveArea` (or a dedicated `relocateEntityToActiveArea(state, entityId, options)`) also supports pulling an entity out of a **different, currently sleeping area** (`'area'` or `'area_evicted'`) onto the player's current floor without changing `state.currentAreaId`, four nontrivial invariants must be handled explicitly:

1. **Destination Coordinates & Collision Validation (Crucial!):**
   - An actor sitting in `'homestead'` at `(42, 18, z=0)` cannot simply be dropped onto `(42, 18, z=0)` of `'dungeon_3'` — that coordinate might be out of bounds (`width/height`), inside solid stone, in lava, or occupied by a boss!
   - Therefore, cross-area relocation **cannot** blindly keep `PositionComponent` like same-area chunk wake (`active_evicted` → `active`) does. It MUST accept an explicit `targetPosition?: { x: number; y: number; z?: number }` (or `'strip_position'` mode when the caller—such as `nemesis_tracker` or a summon spell—places the entity onto a validated walkable tile afterward).
2. **Dormant Chunk Bundle Splitting Risk (`'area_evicted'`):**
   - Suppose a target entity is `isOwnedChild === true` inside another NPC's `DormantChunkEntityRecord.ownedEntities` on a sleeping floor. Pulling only the child out without updating the sleeping parent's `InventoryComponent` / `EquipmentComponent` creates duplicate/dangling ownership.
   - **Rule:** Either refuse `isOwnedChild` cross-area relocation (only relocate root actors/ground items) OR require the caller to detach the foreign key from the parent record cleanly.
3. **Analytical Catch-Up Skips When Leaving a Sleeping Area (`chunk_catchup.ts` & `lastVisitedTurn`):**
   - Sleeping areas accumulate elapsed time (`state.globalTurn - areaData.lastVisitedTurn`) and resolve hunger/aging/crops/healing analytically when the player returns (`wakeSavedAreaFloor` / `applyAnalyticalActorCatchUp`).
   - If a companion or heir is pulled *early* from `'homestead'` (`lastVisitedTurn = 100`) to `'dungeon_3'` (`globalTurn = 1500`) via cross-area relocation, they would silently miss `1400` turns of analytical aging/catch-up unless `relocateEntityToActiveArea` documents that callers (like summoning/succession) trigger or accept the time delta explicitly.
4. **Faction / Hostility & Scheduler Enrollment:**
   - Moving an `ActorComponent` from a sleeping floor into `'active'` does NOT automatically enroll it in `ROT.Scheduler.Action` (`game-loop.ts` calls `addActor` on `updateState()`, which handles interactive ticks, while headless tests calling pure systems expect `addActor` if scheduler order matters—matching what `wakeEntityIntoActiveArea` leaves to `game-loop.ts` / caller today).

### 7.4 `nemesis_hierarchy.ts:228–260` Limbo Juggle (`promoteNemesis`)
- Look at `src/systems/nemesis/nemesis_hierarchy.ts:228–260`: when `fillNemesisVacancies` promotes a candidate from `state.persistentEntities`, it pulls the candidate out of `persistentEntities`, injects it into `state.entities`/`state.components`, runs `promoteNemesis`, and manually moves it back into `persistentEntities`.
- **Recommendation for the Optional Extension:** Leave `nemesis_hierarchy.ts`'s limbo juggle *as-is* for now (unless `promoteNemesis` itself is refactored to use `updateEntityComponentsInWorld`), because `promoteNemesis` updates templates, stats overlays, and titles across multiple nemesis helpers that assume active ECS `getComponent`/`addComponent`. Trying to retrofit `promoteNemesis` into 5-bucket mode during a Console storage cleanup bloats scope for little gain.

### 7.5 Recommended Split: What to Adopt Now vs. Defer
- **Adopt as Core SPOC Cleanup (High ROI, Low Risk):**
  - Extract `ecs_spatial.ts` + route `isEntityIdInUse` & `resolveEntityDisplayName` via `locateEntityInWorld`.
  - Add `removeEntityFromWorld`, `forEachWorldEntity`, `forEachDormantChunkEntity`.
  - Patch `areaData.spatialIndex` inside `updateEntityComponentsInWorld` (`'area'` branch).
  - Route `removeNemesisEntity`, `pruneSocialGraphOnSave`, `pruneExpiredThoughtsFromState`, `collectExtraReferencedEntityIds`, `rivalry_scheduler.ts`, `findAllNemeses`, and `map.system.ts` portal scan through the SPOC.
  - **Plus Part A of the Optional Extension:** Make `collectOwnedEntityIds` 5-bucket component-aware (scoped `ControllerLink` lookup, `getWorldEntityComponent` inside `shouldControlledEntityFollowAcrossAreas`) and fix the real bug where `wakeEntityIntoActiveArea` and `nemesis_tracker.ts` strand owned items in `persistentEntities`.
- **Defer or Opt-In Separately (Part B of Optional Extension):**
  - Arbitrary **Cross-Area Relocation** (`'area'` / `'area_evicted'` → `'active'` without changing `currentAreaId`) should be a distinct, explicit `relocateEntityToActiveArea(state, entityId, targetPos)` primitive added *when a concrete feature demands it* (e.g., M218 summoning/recall spells or remote companion summoning), rather than overloading `wakeEntityIntoActiveArea` silently without coordinate validation.

---

## 8. Open Questions for Confirmation Before Phase 2

Before drafting `./docs/implementation_plan.md`, please confirm your preferences on:

1. **Core SPOC Cleanup Scope (Items 1–4 above):** Should we proceed with extracting `ecs_spatial.ts`, adding `removeEntityFromWorld` + `forEachWorldEntity` + `forEachDormantChunkEntity`, fixing `updateEntityComponentsInWorld`'s `'area'` spatial index sync, and migrating all duplicate loops (`ecs_core`, `rivalry/query`, `rivalry_scheduler`, `social_graph.system`, `save.ts`, `map.system`)?
2. **Optional Extension Split (`§7.5`):**
   - **Part A (Recommended now):** Fix the `moveToLimbo` ↔ `wakeEntityIntoActiveArea` & `nemesis_tracker.ts` persistent owned-item stranding bug via bucket-aware `collectOwnedEntityIds` (eliminating `collectOwnedFromComponentMap` in `rivalry/query.ts` and `save.ts`'s manual persistent child loop too). Confirm including Part A?
   - **Part B (Cross-Area Relocation):** Do you want `relocateEntityToActiveArea(state, entityId, targetPos)` built proactively now as part of the SPOC, or deferred until a summoning/recall feature needs off-floor entity extraction?
3. **SSOT & File Layout:** Is extracting `src/core/ecs/ecs_spatial.ts` (keeping `src/core/ecs.ts` barrel re-exports identical) good, rather than merging `ecs_core.ts` and `ecs_world_storage.ts` into one large >800-line file?
