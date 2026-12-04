# Centralized World-Storage ECS SPOC & Milestone 213 Audit Fixes

This plan centralizes cross-world entity lookup, component inspection, mutation, and wake-up across all five engine storage buckets (`active`, `persistent`, `area`, `active_evicted`, and `area_evicted`) into a single Tier 1 Console SPOC, and resolves all six Milestone 213 audit findings (heir discovery in evicted streaming chunks, corpse-run equipped gear drop, *Weapons of Legacy* durability hardening integration, retired-ancestor cycle prevention, equipped-item consecration triggers, and NPC experiential ambition discovery).

### User Review & Critical Decisions

> [!IMPORTANT]
> Please review the consolidated 5-bucket World-Storage SPOC contract and the six audit fixes below. No source code has been modified yet; execution will begin once you approve this plan.

- **Confirmed Decision 1 — Centralize World-Storage Lookup & Mutation in Tier 1 ECS Core**: Instead of allowing feature systems (`succession`, `rivalry`, `social_graph`) to maintain separate 3-bucket or 5-bucket loops, a single canonical Tier 1 module owns all five world storage buckets (`active`, `persistent`, `area`, `active_evicted`, `area_evicted`).
- **Confirmed Decision 2 — Full 5-Bucket Coverage for Succession, Rivalry & Social Graph**: Route `succession.system.ts`, `rivalry/query.ts`, `social_graph.system.ts`, and `resolveEntityDisplayName` through the new centralized world-storage primitives so entities inside streamed-out chunks (`evictedChunkEntities`) or dormant areas are never leaked, missed, or orphaned.
- **Confirmed Decision 3 — Wire `ItemLegacyComponent.durabilityProfile` into Durability & Sunder**: Apply canonical *Weapons of Legacy* durability rules (`+10` hardness, minimum `50` max HP, `+20` flat saving throw bonus, and *Legacy against Legacy* ignoring the defender's extra `+10` hardness) through declarative `ItemLegacyDurabilityProfile` metadata.

---

### 1. Overview & Core Concept

- **What It Does**:
  1. Establishes a single **World-Storage ECS SPOC** capable of locating, reading, updating, traversing, and waking entities (along with their owned inventory/equipped child entities) regardless of whether they currently reside in the active area, cross-area persistent limbo, an inactive area floor, or an evicted streaming chunk (`chunkGrid.evictedChunkEntities`).
  2. Fixes all 6 Milestone 213 audit edge cases so multi-generational succession, corpse-run item recovery, *Weapons of Legacy* durability hardening, trigger-driven item consecration, and NPC experiential ambition discovery operate with 100% fidelity.
- **Target Audience / Persona**: Engine developers, campaign authors, and players running multi-generational or open-world streaming campaigns.
- **Key Value**: Eliminates multi-bucket fragmentation across systems (Old-Brain Eviction), prevents silent entity loss when chunks stream out to cold storage, and completes the Tier 1 *Weapons of Legacy* durability contract.

---

### 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Streaming-Chunk Heir Succession & Companion Reparenting**: When a player dies or retires while an adult household heir or bonded animal companion resides in a streamed-out chunk (`evictedChunkEntities`) on the current map or a dormant homestead map, the heir still appears in the **Heir Succession Panel** (`CampaignEndingModal`) and **Homestead Modal** (`Legacy & Ambitions` tab) with their resolved display name, relation, and area. Selecting **"Continue as Heir"** cleanly wakes the heir and all of their carried/equipped items into active play and reparents companions across all 5 storage buckets.
  2. **Death-Site Corpse-Run Recovery**: When a protagonist falls in a dungeon and play continues as their heir, all non-heirloom carried *and* equipped items (excluding intrinsic `no_drop` natural weapons) drop onto the death tile and remain persisted on that dungeon floor for the heir to recover.
  3. **Legacy Item Durability in Combat & Sunder**: Consecrated legacy items automatically exhibit enhanced durability (`+10` hardness, `>= 50` max HP, `+20` flat save bonus), while attacks made with another legacy weapon ignore the defender's extra `+10` legacy hardness.
  4. **Multi-Generational Retirement**: A retired protagonist who stays at the Homestead as an elder NPC is recorded in `lineageHistory` and never re-offered as a candidate heir to their own descendants.
- **Visual Identity & Theme**:
  - Preserves the existing terminal-crisp dark fantasy UI in `CampaignEndingModal` and `HomesteadModal` (`Legacy & Ambitions` tab) with live ECS/DAG projection and zero mock fallbacks.

---

### 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Canonical 5-Bucket World-Storage SPOC vs. Per-System Traversals**:
  - *Chosen Approach*: Create a dedicated Tier 1 ECS world-storage module (`locateEntityInWorld`, `getWorldEntityComponent`, `updateEntityComponentsInWorld`, `mapAllWorldEntityComponents`, `wakeEntityIntoActiveArea`) and route all cross-world callers through it.
  - *Why*: Eliminates duplicated 3-bucket loops in `succession.system.ts` and `rivalry/query.ts`, unifies the 5-bucket traversal in `social_graph.system.ts`, and upgrades `resolveEntityDisplayName` so off-screen actors always resolve their true name.
  - *Alternatives Considered*: Adding a local `evictedChunkEntities` loop only inside `succession.system.ts`. Rejected because it leaves `rivalry/query.ts` and future systems vulnerable to the exact same streaming-chunk blind spot.
- **Decision 2 — Declarative `ItemLegacyDurabilityProfile` Integration**:
  - *Chosen Approach*: Default `durabilityProfile` on `consecrateItemLegacy` (`hardnessBonus: 10`, `minMaxHp: 50`, `flatSaveBonus: 20`, `ignoreLegacyExtraHardness: true`) and read it in both Tier 1 `durability.system.ts` and Tier 2 D&D 3.5e `object_durability_resolver.ts`.
  - *Why*: Keeps Tier 1 ruleset-agnostic while honoring exact D&D 3.5e *Weapons of Legacy* sunder/durability laws without content-ID branches.

---

### 4. Technical Architecture & Data Strategy *(Technical Reference)*

#### Architecture & Component Diagram

```
┌────────────────────────────────────────────────────────────────────────────┐
│                   Tier 1 ECS World-Storage SPOC (5 Buckets)                │
│  ┌──────────────────┐  ┌────────────────────┐  ┌────────────────────────┐  │
│  │ 1. Active Area   │  │ 2. Persistent      │  │ 3. Dormant Areas       │  │
│  │ state.components │  │ persistentEntities │  │ state.areas.components │  │
│  └──────────────────┘  └────────────────────┘  └────────────────────────┘  │
│  ┌───────────────────────────────────┐ ┌─────────────────────────────────┐ │
│  │ 4. Active Area Evicted Chunks     │ │ 5. Dormant Area Evicted Chunks  │ │
│  │ map.chunkGrid.evictedChunkEntities│ │ area.map.chunkGrid.evicted...   │ │
│  │ (+ rec.ownedEntities)             │ │ (+ rec.ownedEntities)           │ │
│  └───────────────────────────────────┘ └─────────────────────────────────┘ │
└──────────────────────────────────────┬─────────────────────────────────────┘
                                       │
       ┌───────────────────────────────┼───────────────────────────────┐
       ▼                               ▼                               ▼
┌──────────────────────┐   ┌───────────────────────┐   ┌──────────────────────┐
│ Succession & Ending  │   │ Social Graph & Kin    │   │ Rivalry & Nemesis    │
│ • locateEntityInWorld│   │ • mapAllWorldEntity   │   │ • findNemesisComps   │
│ • wakeEntityIntoArea │   │   Components          │   │ • updateNemesisComps │
│ • reparentLinks      │   │ • hasAnySocialRef     │   │ • findAllNemeses     │
└──────────────────────┘   └───────────────────────┘   └──────────────────────┘
```

#### Phase 2 Checklist & Audit tables (`AGENTS.md` Compliance)

##### 1. Re-Evaluate Generalizations Against Concrete Design

| Console Primitive | Concrete Interface / Contract | Reuse Contract | Explicit Non-Goals | Verdict |
| --- | --- | --- | --- | --- |
| **5-Bucket World-Storage ECS SPOC** | `WorldEntityLocation` (`bucket: 'active' \| 'persistent' \| 'area' \| 'active_evicted' \| 'area_evicted'`, `areaId`, `chunkKey?`, `isOwnedChild?`, `components`, `ownedEntities?`) + `locateEntityInWorld`, `getWorldEntityComponent`, `updateEntityComponentsInWorld`, `mapAllWorldEntityComponents`, `wakeEntityIntoActiveArea` | Any system needing to inspect, mutate, or wake an entity across active, persistent, dormant area, or evicted streaming chunks calls this single Tier 1 SPOC. | Does not alter per-turn active-area hot loops (`queryEntities` stays O(N_active) on `state.entities`). | **Yes — eliminates bucket fragmentation** |
| **Declarative Legacy Durability Profile** | `ItemLegacyDurabilityProfile` (`hardnessBonus`, `minMaxHp`, `flatSaveBonus`, `ignoreLegacyExtraHardness`) consumed by `durability.system.ts` and `object_durability_resolver.ts` | Any legacy item or heirloom gains structural hardening (`+10` hardness, `min 50 HP`, `+20` save bonus, legacy-vs-legacy hardness bypass) purely from component data. | No hardcoded item IDs; non-legacy items use standard SRD material/enhancement formulas. | **Yes — 100% data-driven** |

##### 2. SPOC & Reuse Table (with Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Cross-world entity lookup, component read, mutation & wake-up** | **Create** Tier 1 ECS World-Storage SPOC (re-exported via `ecs.ts`) | `succession.system.ts`, `rivalry/query.ts`, `social_graph.system.ts`, `ecs_core.ts` (`isEntityIdInUse`, `resolveEntityDisplayName`) | **Old-Brain Eviction:** Evicts private 3-bucket `locateEntityAcrossWorld` & `reparentControllerLinksAcrossWorld` in `succession.system.ts`, upgrades 3-bucket `findNemesisComponents` & `updateNemesisComponents` in `rivalry/query.ts` to 5 buckets, and unifies 5-bucket chunk traversal with `social_graph.system.ts`. |
| **Legacy item structural Max HP, Hardness & Save Bonus** | **Extend** `durability.system.ts` (`computeEffectiveStructuralMaxHp`, `resolveItemLegacyDurabilityProfile`) & `object_durability_resolver.ts` (`resolveEffectiveStructuralStats`, `evaluateSrdObjectDamage`, `applySrdObjectAttackDamage`, `resolveLegacyItemSaveBonus`) | `repairRuinedItem`, `applySrdObjectAttackDamage`, `resolveSrdBreakObjectCheck`, `consecrateItemLegacy` | Prevents split durability math between Tier 1 repair and Tier 2 D&D 3.5e sunder/object damage. |

##### 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Legacy against Legacy Hardness Bypass** | Checking `if (attackerWeaponId === 'ancestral_blade')` | `ItemLegacyComponent.durabilityProfile.ignoreLegacyExtraHardness === true` on attacking weapon ignores defender's `durabilityProfile.hardnessBonus` | **Yes** |
| **Corpse-Run Intrinsics Filtering** | Checking template IDs for claws/bite | Filtering items via declarative `'no_drop'` tag (`itemHasTag(state, itemId, 'no_drop')`) across both `InventoryComponent` and `EquipmentComponent` | **Yes** |
| **Retired Protagonist Cycle Guard** | Adding bespoke boolean flags on `ActorComponent` | Checking `state.lineageHistory` membership (`lineageHistory.some(e => e.entityId === candidateId)`) in `listEligibleSuccessors` | **Yes** |

##### 4. Detailed Fix Breakdown (All 6 Audit Items + World-Storage SPOC)

1. **Step 1 — Tier 1 World-Storage ECS SPOC**:
   - `locateEntityInWorld(state, entityId)`: Searches (1) `state.components`, (2) `state.persistentEntities`, (3) `state.map.chunkGrid?.evictedChunkEntities` (root + `ownedEntities`), (4) `state.areas` -> `areaData.components`, and (5) `state.areas` -> `areaData.map.chunkGrid?.evictedChunkEntities` (root + `ownedEntities`).
   - `getWorldEntityComponent(state, entityId, type)`: Returns `locateEntityInWorld(state, entityId)?.components[type]`. Used by `resolveEntityDisplayName` so dormant/evicted heirs and NPCs always resolve their true name.
   - `updateEntityComponentsInWorld(state, entityId, updater)`: Immutably updates `entityId`'s component map in whichever of the 5 buckets it resides.
   - `mapAllWorldEntityComponents(state, visitor)`: Iterates all 5 buckets and applies `visitor(entityId, components)` copy-on-write when changed.
   - `wakeEntityIntoActiveArea(state, entityId)`: If `entityId` is in `persistentEntities` or `evictedChunkEntities` (on the active map), removes it from dormant storage and inserts `entityId` plus any `ownedEntities` (carried/equipped items) into `state.entities` and `state.components`.
   - Route `succession.system.ts`, `rivalry/query.ts`, and `social_graph.system.ts` through these primitives.

2. **Step 2 — Cross-Area & Evicted-Chunk Heir Succession (`succession.system.ts`)**:
   - Use `locateEntityInWorld` in `listEligibleSuccessors` and `succeedToHeir`.
   - Exclude any candidate already present in `state.lineageHistory` so retired ancestors never re-inherit.
   - When switching areas (`targetAreaId !== nextState.currentAreaId`), preserve `streamingState` on `packedCurrentArea` and restore `savedTargetArea.streamingState`, and if the heir resides inside `evictedChunkEntities` on the target or current map, call `wakeEntityIntoActiveArea` so the heir and all their `ownedEntities` (inventory/equipment items) are live in `nextState.entities` and `nextState.components`.
   - Route `reparentControllerLinksAcrossWorld` through `mapAllWorldEntityComponents` so companions in evicted chunks are reparented too.

3. **Step 3 — Corpse-Run Equipped Gear & `no_drop` Filtering (`succession.system.ts`)**:
   - On `reason === 'death'`, collect all non-transferred items from **both** `outgoingInv.items` and `outgoingEquip.slots`.
   - Exclude any item with the `'no_drop'` tag (intrinsic natural weapons) from dropping.
   - Attach `PositionComponent` at `outgoingPos` to each dropped item, ensure its `EntityId` is present in `nextState.entities` (and `spatialIndex`), and clear non-intrinsic slots on `outgoingEquip` before `archiveDeceasedActor`.

4. **Step 4 — *Weapons of Legacy* Durability Profile Integration (`ending.constants.ts`, `item_legacy.system.ts`, `durability.system.ts`, `object_durability_resolver.ts`)**:
   - Define `DEFAULT_LEGACY_ITEM_HARDNESS_BONUS = 10`, `DEFAULT_LEGACY_ITEM_MIN_MAX_HP = 50`, `DEFAULT_LEGACY_ITEM_FLAT_SAVE_BONUS = 20`, and `DEFAULT_LEGACY_ITEM_DURABILITY_PROFILE` in `ending.constants.ts`.
   - Default `durabilityProfile` in `consecrateItemLegacy` (and sync `StructuralComponent.hp` up to `>= minMaxHp` if undamaged).
   - Update `computeEffectiveStructuralMaxHp` in `durability.system.ts` and `resolveEffectiveStructuralStats` / `evaluateSrdObjectDamage` / `applySrdObjectAttackDamage` in `object_durability_resolver.ts` to apply `hardnessBonus` (`+10`), `minMaxHp` (`min 50 HP`), and *Legacy against Legacy* (`attackerIgnoreLegacyExtraHardness` bypassing the defender's `hardnessBonus`), plus export `resolveLegacyItemSaveBonus(state, itemEntityId)` returning `+20`.

5. **Step 5 — Equipped Item Support in `consecrate_legacy_item` Consequence (`ending_predicates.ts`)**:
   - In `endingConsequences.consecrate_legacy_item`, inspect `EquipmentComponent.slots` first (excluding `'no_drop'` intrinsic items), then fall back to `InventoryComponent.items`.

6. **Step 6 — Experiential Ambition Discovery for Social/Named NPCs (`ambition.system.ts`)**:
   - In `evaluateAllActorsAmbitions`, evaluate living actors carrying `ComponentType.Ambition`, `ComponentType.Player`, or `ComponentType.SocialGraph` (so household members, companions, and named NPCs without a pre-seeded `AmbitionComponent` can experientially discover ambitions when `unlockConditions` are met).

##### 5. Authentic Live-Pipeline Test Strategy

Extend `tests/social/ambitions_succession_legacy.test.tsx` with dedicated live-pipeline regression tests verifying:
1. **5-Bucket World-Storage & Evicted Streaming Chunk Heir Succession**: Evict a chunk containing an adult household heir and their carried items + companion into `map.chunkGrid.evictedChunkEntities`, confirm `listEligibleSuccessors` finds the heir with their full name, execute `succeedToHeir`, and verify the heir, their owned inventory items, and their reparented companion are woken cleanly into active play.
2. **Death-Site Corpse-Run Equipped Gear Drop & `no_drop` Filtering**: Equip the founder with a non-heirloom sword, a designated heirloom ring, and a `no_drop` natural claw; trigger death and `succeedToHeir(..., 'death')`; verify the heirloom transfers to the heir, the equipped non-heirloom sword drops at the death coordinate in `entities`, and the `no_drop` claw is never dropped on the ground.
3. **Weapons of Legacy Durability Hardening & Legacy-vs-Legacy Sunder**: Consecrate a legacy weapon (`consecrateItemLegacy`), verify `resolveEffectiveStructuralStats` grants `+10` hardness, `>= 50` max HP, and `+20` save bonus, and verify `applySrdObjectAttackDamage` applies the `+10` hardness against normal attacks while ignoring the extra `+10` hardness when struck by another legacy weapon (`attackerIgnoreLegacyExtraHardness: true`).
4. **Retired Founder Cycle Prevention, Equipped-Item Consecration Consequence & NPC Experiential Discovery**: Verify a retired founder in `lineageHistory` is excluded from `listEligibleSuccessors`, verify `{ type: 'consecrate_legacy_item' }` consecrates an equipped weapon when inventory is empty, and verify a household NPC without an initial `AmbitionComponent` experientially discovers an ambition when its `unlockConditions` are met.

##### 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Child `ownedEntities` Inside `DormantChunkEntityRecord`**: When an actor is evicted to `chunkGrid.evictedChunkEntities`, `collectOwnedEntityIds` packages their inventory and equipped items into `rec.ownedEntities` and removes them from `state.components`. `wakeEntityIntoActiveArea` must rehydrate both `rec` and every entry in `rec.ownedEntities` into `state.components` (and `rec.entityId` + `ownedEntities` into `state.entities`) so the woken heir's equipment and inventory are never broken.
2. **Downward Dependency Hygiene (`lint:arch`)**: `ecs_world_storage.ts` lives in `src/core/ecs/` and imports only `types/*` and `ecs_core.ts`, keeping `core -> systems -> rendering` strictly acyclic.
3. **SSOT Registry Parity**: Register `src/core/ecs/ecs_world_storage.ts` in `docs/ssot/ssot_console.json` and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts` before running `./verify.sh`.
