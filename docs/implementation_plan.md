# Phase 2 — Implementation Plan: Milestone 219 Wave 219B (All 51 Remaining Console Gaps + Canonical Audit Sync)

*Target Milestone:* [`docs/MILESTONES.md`](MILESTONES.md) — Milestone 219 Wave 219B (`51/51` remaining Console gaps -> closes **118/118** Console gaps across M219)  
*Confirmed Research:* [`docs/research_notes.md`](research_notes.md)  
*Previous Wave Archive:* [`docs/archive/implementation_plan_m219a.md`](archive/implementation_plan_m219a.md)  
*Execution Mode:* Single comprehensive Wave 219B pass ("all in") + full canonical Audit Catalogue (`.jsonl` + `.md`) and SSOT synchronization.

---

## 1. Re-Evaluation of Console Generalizations Against Concrete Design

Every Phase 1 generalization verdict was re-tested against concrete TypeScript interfaces, Zod schemas, `.dependency-cruiser.cjs` rules, and save budgets:

| Primitive / Subsystem | Concrete Interface / Schema | Reuse Contract | Explicit Non-Goals | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Merged Open Vocabularies (`resolveMergedVocabulary<T>`)** | Extended schemas in `src/types/campaign/vocabularies.ts` & `src/types/campaign/meta.ts`: `AnatomyBodyPlanDefinition`, `SlotAliasRule`, `SlotOverlayOwnerDefinition`, `NeedRecoveryDriverDefinition`, `ScheduleActivityDefinition`, `UtilityConsiderationDefinition`, `ConditionFlagDefinition`, `AIBehaviorDefinition`, `MentalBreakDefinition`, `InspirationDefinition`, `LanguageDefinition`, `RepairToolCategoryDefinition` | Every vocabulary merges in strict precedence (`Console defaults < Ruleset Cartridge entries < Campaign JSON`). Campaign validator & editor dropdowns derive allowed IDs from the same merged resolver. | Never store runtime closures/callbacks inside JSON schemas or `CampaignData`. Runtime behavior/consideration executors live in typed Console registries (`registerAIBehaviorHandler`, `registerUtilityConsiderationEvaluator`, `registerNeedRecoveryDriver`) separate from serializable JSON metadata. | **Keep — Reuse Wave 219A SPOC** |
| **Unified `MaterialDefinitionSchema`** | Extended `MaterialDefinitionSchema` in `src/types/campaign/meta.ts` (`isMetal?`, `durability?`, `repairToolTags?`, `structuralLoadCapacity?`, `maxSpanTiles?`) + `resolveMaterialDefinition(state, materialId)` SPOC | Single source of truth for metal affinity (`religion.system.ts`), durability wear/repair (`durability.system.ts`), structural span/load (`structural_support.ts`), and bidirectional `MaterialPaletteRegistry` parity (`material_palette.ts`). | Do **not** encode D&D 3.5e DR bypass or spell-failure tables in Tier 1 `MaterialDefinitionSchema`. Cartridge registers D&D special materials (`darkwood`, `dragonhide`, `mithral`, `adamantine`) through campaign/ruleset data or cartridge material hooks. | **Keep — Unify 4 silos** |
| **Tile-Mutation & Bulk-Advance Invalidation SPOCs** | `mutateMapTile(state, x, y, tileId, z?)` in `src/map/map_invalidation.ts` + `mapMutationEpoch` on `GameMap` + `invalidateDerivedWorldCaches(state, reason)` in `src/core/cache_invalidation.ts` | Every map tile edit calls `mutateMapTile` (which wraps `setTileIdAt`, bumps `mapMutationEpoch`, sets `fovNeedsUpdate: true`, and invalidates region-graph, flow-field, and exposure caches). Bulk time skips call `invalidateDerivedWorldCaches`. | Never persist transient caches (`flowFieldCache`, `regionGraphCache`, `exposureIndexCache`, `spatialBucketCache`) in `SerializedGameState`. Epochs reset cleanly on load without bloating saves. | **Keep — Create 2 focused SPOCs** |
| **Epoch-Stamped Spatial Index + Bucketed Query** | `getSpatialIndexEpoch(index)`, `queryEntitiesInRadius(state, x, y, z, radius, options?)` in `src/core/ecs/ecs_spatial.ts` using a `WeakMap<ReadonlyMap<...>, SpatialBucketMeta>` | Exact-tile `getEntitiesAtPosition` remains O(1). `updateSpatialIndex` / `patchSpatialIndexForEntity` / `patchSpatialIndexInPlace` stamp a monotonic epoch on the index via `WeakMap` and maintain lazy coarse `8×8` region buckets for O(nearby) radius queries. | Do **not** replace `GameState.spatialIndex`'s `ReadonlyMap<string, ReadonlyArray<EntityId>>` shape (preserves 100% compatibility with all existing callers and AreaData sleep/wake). | **Keep — Zero breaking shape changes** |
| **Non-Rectangular Footprints, Multi-Tile Crossings & Full Path Planner** | `PositionComponent.footprintCells?: ReadonlyArray<VoxelOffset>`, `CrossingComponent.spanCells?: ReadonlyArray<VoxelOffset>`, `validateCrossingChain`, `accumulateRouteTerrainCost`, `planPath3D` | `1×1×1` single-cell actors retain zero-allocation fast paths. Multi-cell footprints and crossings project symmetrically into `spatialIndex`, occupancy checks, pathfinding smoothing, and destruction drops. | Do **not** replace bounded HPA* with unbounded global A*. Keep `planPath3D` bounded by configurable step/node budget and keyed by `(areaId, goal, radius, movementModeKey, mapMutationEpoch)`. | **Keep — Fast path preserved** |
| **Console Turn-Window & Delayed Damage Drain SPOC** | `runActorTurnStart` / `runActorTurnEnd` in `src/systems/lifecycle.system.ts`, `CONSOLE_DAMAGE_TAG.DelayedBufferDrain`, default Console energy/affordability/acted-flag tracking | Console owns delayed damage turn-end drain (with `InteractionChain` provenance) and baseline turn-window invariants; D&D 3.5e Cartridge evicts duplicate `onDnD35eActorTurnEnd` drain while retaining custom combat log formatting if desired. | Do **not** pull D&D 3.5e Standard/Move/Swift action economy into Tier 1 Console; Cartridge hooks still override energy/affordability when present. | **Keep — Evict duplicate Cartridge path** |
| **Per-Zone Gravity & Multi-Z Acoustics** | `ZoneComponent.gravityMultiplier` / `AreaDefinition.gravityMultiplier` + `resolveZoneGravityMultiplier(state, x, y, z)` + 3D `(x,y,z)` `propagateSoundField` | Unified spatial gravity lookup across `Zone`, `Field`, and `Area` layers; 3D acoustic flood fill traverses vertical open-air/stair/floor attenuation on multi-Z maps and short-circuits on 2D maps (`!isMultiZMap`). | Do **not** add per-frame physics integration; keep gravity discrete per turn/displacement step and preserve existing 2D sound attenuation values at `z = 0`. | **Keep — Preserve 2D parity** |

---

## 2. SPOC & Reuse Table (Step 1 Scheduling & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented (Old-Brain Eviction) |
| :--- | :--- | :--- | :--- |
| **Open Vocabulary Resolution** | **Reuse** `resolveMergedVocabulary<T>` (`src/utils/vocabulary_registry.ts`) | All 11 new open registries (anatomy, slot aliases, overlay owners, recovery drivers, schedule activities, utility inputs, condition flags, AI behaviors, mental breaks, languages, repair tools) | Eliminates 11 ad-hoc merge/fallback paths and closed TypeScript unions. |
| **Tile Mutation & Derived Cache Invalidation** | **Create (Step 1)** `mutateMapTile` (`src/map/map_invalidation.ts`) + `invalidateDerivedWorldCaches` (`src/core/cache_invalidation.ts`) | `structural_support.ts`, `movement.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `site_materializer.ts`, `construction.system.ts`, `world_time_skip.ts` | **Evicts** uncoordinated direct `setTileIdAt` + partial `fovNeedsUpdate` edits that left `flowFieldCache`, `regionGraph`, and exposure indices stale. |
| **Material Properties Lookup** | **Create (Step 1)** `resolveMaterialDefinition` (`src/utils/material_registry.ts`) | `religion.system.ts`, `durability.system.ts`, `structural_support.ts`, `material_palette.ts` | **Evicts** hardcoded `NON_METAL_SPECIAL_MATERIALS` in `religion.system.ts:772`, flat-only `DEFAULT_DURABILITY_CONFIG` in `durability.system.ts`, and binary stone-only spans in `structural_support.ts`. |
| **Spatial Index Epoch & Radius Query** | **Extend (Step 1)** `src/core/ecs/ecs_spatial.ts` (`getSpatialIndexEpoch`, `queryEntitiesInRadius`) | `companion_targeting.ts` (`resolveAITarget`), `spatial_effects.ts`, `needs.system.ts`, `rest.system.ts` | **Evicts** linear `state.entities` scans in `resolveAITarget` and `resolveDamageNearestEffect` / `resolveDamageAreaEffect`. |
| **Footprint Cell Projection** | **Extend (Step 1)** `getPositionFootprintCells` (`src/utils/footprint_geometry.ts`) | `ecs_spatial.ts`, `movement_footprint.ts`, `movement_displacement.ts`, `crossing.system.ts`, `pathfinding_hpa.ts`, `friendly_fire.ts` | **Evicts** duplicated `footprintWidth`/`footprintHeight` rectangular loops across 6 files; enables non-rectangular `footprintCells` + multi-tile `CrossingComponent.spanCells`. |
| **Coordinate Packing & Bounds Guard** | **Extend (Step 1)** `src/utils/grid.ts` (`assertWorldCoordInRange`, `assertWorldCoord3DInRange`, `clampWorldCoord*`, guarded `packWorldCoord*`) | All `packWorldCoord` / `packWorldCoord3D` call sites in `map_accessor.ts`, `world_chunk.ts`, `fov_3d.ts`, `region_graph.ts`, `flow_field.ts` | Prevents silent 26-bit / 20-bit signed integer wraparound on extreme streaming coordinates. |
| **Equipment Slot Matching, Lock Ownership & Capacity** | **Extend** `src/systems/inventory/equipment_slots.ts` + `src/systems/inventory.system.ts` | `processEquipItemIntent`, `syncEquipmentSlotOverlayLocks`, `evaluateInventoryCapacity`, `ecs_spawner_equipment.ts`, `dnd35e/magic/incarnum.ts` | **Evicts** hardcoded 5-plan `switch`, duplicated `back/shoulders` & `hand/held` alias checks, unregistered overlay prefixes, and the `evaluateInventoryCapacity` bug that counted `lockedByOverlayId` carry bonuses. |
| **Delayed Damage Buffer Turn-End Drain** | **Extend** `src/systems/lifecycle.system.ts` (`runActorTurnEnd`) + `src/systems/delayed_damage.system.ts` | `runActorTurnEnd` -> `drainDelayedDamageBufferAtTurnEnd` -> `processDamageSystem` | **Evicts** duplicate Steely Resolve drain in `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts#onDnD35eActorTurnEnd` (zero double-drain!). |
| **Simulation Cadence Config** | **Create (Step 1)** `resolveSimulationCadenceConfig` (`src/core/simulation_cadence.ts`) | `processTier2LocalCadence`, `processTier3GlobalCadence`, `world_time_skip.ts#stepBulkMacroCadence` | **Evicts** split hardcoded constant imports across `simulation_cadence.ts` and `world_time_skip.ts`. |
| **Item-Effect Spatial Target Selection** | **Extend** `src/systems/effects/spatial_effects.ts` (`matchesTargetFilters`) | `resolveDamageNearestEffect`, `resolveDamageAreaEffect`, `resolveApplyStatusEffect` | **Evicts** inline `state.entities` + ad-hoc tag filter loops in `resolveDamageNearestEffect` & `resolveDamageAreaEffect`. |
| **Condition Flag Semantics** | **Create** `resolveConditionFlagSemantics` (`src/systems/status-effect.system.ts`) | Turn scheduler, `combat.system.ts`, `movement.system.ts`, `ai.system.ts`, `input_handler.ts` | **Evicts** scattered inline `skipTurn` / `cannotAct` boolean re-implementations across 5 call sites. |
| **Resource Pool Namespacing & Refresh** | **Extend** `src/core/ecs/ecs_lifecycle.ts` (`formatActorResourcePoolKey`, `formatItemResourcePoolKey`, `refreshActorAndEquipmentResourcePools`) | `ecs_spawner.ts`, `world_time_skip.ts`, `rest.system.ts`, `dnd35e/magic/rest_recovery.ts` | **Evicts** Cartridge-only `refreshResourcePools` dependency and flat actor/item key collision risk while remaining backward-compatible with bare keys. |

---

## 3. Declarative Purity & Canonical Schema Audit

All new schemas live in `src/types/campaign/meta.ts`, `src/types/campaign/vocabularies.ts`, `src/types/campaign/entity.ts`, and `src/types/campaign/world.ts`, validated **once at load/edit time** (zero uncached Zod `.parse()` in turn/DAG/render loops!).

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Custom creature body plans & slot locks** | Hardcoded `switch (bodyPlan)` for 5 species | `campaign.anatomyBodyPlans?: Record<string, AnatomyBodyPlanDefinition>` + `EntityTemplate.equipmentSlotInstances?: EquipmentSlotInstanceSpec[]` | **Yes** — 6-armed insectoid or hydra authored purely in JSON. |
| **Slot aliases & hand requirements** | Inline `if (slot === 'back' \|\| slot === 'shoulders')` & ruleset-only hand check | `campaign.slotAliases?: Record<string, SlotAliasRule>` + `ItemDefinition.handsRequired?: number` + Console `resolveItemHandRequirement(state, itemDef)` | **Yes** — custom slot groups & multi-hand weapons authored in JSON. |
| **Overlay lock ownership** | Untracked string prefix passed ad-hoc by callers | `campaign.slotOverlayOwners?: Record<string, SlotOverlayOwnerDefinition>` + `registerSlotOverlayOwner` (conflict detection + priority) | **Yes** — mods declare custom slot lock overlays without colliding. |
| **Hunger metabolism, starvation damage & spoilage** | Hardcoded starvation interval/damage constants | `rules.hunger` extended with `starvingDamage`, `starvingDamageIntervalTurns`, `sizeMetabolismMultipliers`, `activityMultipliers`, `enableSpoilage`, `defaultFoodFreshnessTurns` | **Yes** — custom starvation curves, metabolism, and spoiled food effects in JSON. |
| **Need recovery drivers** | Closed `z.enum([...])` of 7 recovery drivers | `NeedDefinitionSchema.recoveryDriver: z.string().min(1)` + `campaign.needRecoveryDrivers?: Record<string, NeedRecoveryDriverDefinition>` + runtime `registerNeedRecoveryDriver` | **Yes** — custom recovery drivers declarative via tag/tile/stat specs or registered handler. |
| **Rest safety gates & camp watch rosters** | Fixed 3-boolean safety gate + hardcoded `-10` sleep penalty & DC `15` | `rules.rest` (`RestRulesConfigSchema`: `blockingStatusTags`, `blockingHazardConditions`, `coverAwarenessBonuses`, `proneAwarenessPenalty`) & `rules.campWatch` (`CampWatchRulesConfigSchema`: `sleepingAwarenessPenalty`, `defaultAmbushSpotDc`, `shiftDurationHours`, `defaultShiftCount`) | **Yes** — custom rest blockers and multi-shift watches authored in JSON. |
| **Corpse yield, decay & suppression** | `DEFAULT_CORPSE_DECAY_TURNS` + hardcoded tag heuristics | `rules.corpse` (`CorpseRulesConfigSchema`: `defaultDecayTurns`, `suppressCorpseTagsAny`, `suppressDecayTagsAny`, `harvestYieldRules[]`) | **Yes** — custom monster pelts/ichors/immortal corpses authored in JSON. |
| **Languages & literacy** | Hardcoded `LANGUAGE_DISPLAY_NAMES` constant | `campaign.languages?: Record<string, LanguageDefinition>` (`displayName`, `script`, `family`, `obfuscationCharset`) + `ActorComponent.illiterate` / `literacyTag` | **Yes** — new languages & scripts authored in JSON. |
| **Schedule activity kinds & priority weights** | Closed `ScheduleActivityKind` enum + fixed specificity score | `campaign.scheduleActivityKinds?: Record<string, ScheduleActivityDefinition>` (`defaultPlaceTag`, `defaultWeight`, `behaviorHint`) + `ScheduleBlock.weight?: number` | **Yes** — custom daily activities & tie-break weights in JSON. |
| **Utility AI consideration inputs & open AI behaviors** | Closed `UtilityConsiderationKind` enum & hardcoded `BEHAVIOR_REGISTRY` | `campaign.utilityConsiderations?: Record<string, UtilityConsiderationDefinition>` + `campaign.aiBehaviors?: Record<string, AIBehaviorDefinition>` + `registerAIBehaviorHandler` / `registerUtilityConsiderationEvaluator` | **Yes** — data-driven considerations & open behavior IDs without editing enums. |
| **Open mental breaks & inspirations** | Closed `CanonicalMentalBreakKind` / `CanonicalInspirationKind` enums | `campaign.mentalBreakKinds?: Record<string, MentalBreakDefinition>` + `campaign.inspirationKinds?: Record<string, InspirationDefinition>` (`category`, `aiOverrideBehavior`, `durationTurns`, `workRateMultiplier`, `grantedTags`) | **Yes** — custom psychology taxonomy authored in JSON. |
| **Material durability, repair tools, metalness & structural load** | `NON_METAL_SPECIAL_MATERIALS`, flat `DEFAULT_DURABILITY_CONFIG`, hardcoded tool tags, stone-only span | `MaterialDefinitionSchema` extended with `isMetal`, `durability`, `repairToolTags`, `structuralLoadCapacity`, `maxSpanTiles`; `rules.durabilityConfig` extended with `categoryOverrides` & `toolTagRegistry` | **Yes** — new special materials & tool families authored in JSON. |
| **Resource pool authoring & namespacing** | Cartridge-only pool hydration on flat keys | `EntityTemplate.resourcePools?: Record<string, ResourcePoolSpec>` & `ItemDefinition.resourcePools?: Record<string, ResourcePoolSpec>` + `actor:`/`item:` namespace helpers | **Yes** — Console-only actors & wand-like items author pools in JSON. |
| **Cadence intervals & spawn density budgets** | Constant imports (`LOCAL_NARRATIVE_TICK_INTERVAL`, etc.) & timer-only respawn | `rules.cadence?: SimulationCadenceConfig` & `rules.spawning.groupBudgets` / `densityCeilingPerChunk` / `rebalanceOnAttrition` | **Yes** — pacing & ecology budgets fully campaign-configurable. |
| **Condition flags, status secondary dice & `unsuspendable`** | Hardcoded `skipTurn`/`cannotAct` booleans & flat `secondaryDamage` int | `campaign.conditionFlags?: Record<string, ConditionFlagDefinition>` + `StatusEffectDefinitionSchema.conditionFlags`, `unsuspendable`, `secondaryDamageFormula` | **Yes** — new qualitative conditions, dice secondary effects, and un-suppressible curses in JSON. |
| **Importer translation tables** | Hardcoded `NETHACK_*` & `INCURSION_*` maps in `.ts` | `scripts/data_importers/tables/{nethack,incursion}.json` loaded via Zod-validated `loadImporterTranslationTable(datasetId)` | **Yes** — adding a 3rd dataset (e.g. DCSS/ADOM) requires only a JSON file. |

**Canonical Field Name Discipline (Zero Alias Sprawl):**
- `footprintCells` (never `shapeCells` / `customTiles`)
- `spanCells` (never `bridgeTiles` / `coveredCells`)
- `mapMutationEpoch` (never `mapVersion` / `tileRevision`)
- `gravityMultiplier` (never `gravityScale` / `gravFactor`)
- `isMetal` (never `metallic` / `metalMaterial`)
- `unsuspendable` (never `cannotSuspend` / `immuneToSuspension`)
- `expiredHistory` (never `statusHistory` / `pastEffects`)

---

## 4. Detailed Execution Plan — All `51` Wave 219B Gaps + Audit Catalogue Sync

### Step 1 — Foundational Types, Protocol Keys, Geometry & Invalidation Primitives *(Must land first)*

1. **`src/constants/protocol_keys.constants.ts`:**
   - Add `CONSOLE_STATUS_KEY` (`SuspendPrefix: 'suspend_status:'`, `SuspendTagPrefix: 'suspend_status_tag:'`, `SuspendEffectPrefix: 'suspend_status_effect:'`, `LegacySuspendTagPrefix: 'suspend_status_tag:'`) + strict typed builders `buildSuspendStatusTagKey(tag)` / `buildSuspendStatusEffectKey(effectId)` and strict parser `parseSuspendStatusKey(rawTag)`.
   - Add `CONSOLE_DAMAGE_TAG` (`DelayedBufferDrain: 'delayed_buffer_drain'`, `Starvation: 'starvation'`, `SecondaryStatus: 'secondary_status'`, `CaveIn: 'cave_in'`).
   - Add `CONSOLE_RESOURCE_POOL_PREFIX` (`Actor: 'actor:'`, `Item: 'item:'`) + `formatActorResourcePoolKey(poolId)` / `formatItemResourcePoolKey(itemEntityId, poolId)` / `parseResourcePoolKey(key)` (keeping bare actor keys backward-compatible during lookup).
   - Add `CONSOLE_OVERLAY_OWNER_PREFIX` (`Polymorph: 'polymorph'`, `Chakra: 'chakra'`, `Status: 'status'`, `Equipment: 'equipment'`).
   - Add `MAX_EXPIRED_STATUS_HISTORY = 20`, `SPATIAL_BUCKET_SIZE = 8`, `DEFAULT_CONSOLE_ACTION_ENERGY = 100`.
2. **`src/utils/grid.ts` (`console:coordinate-range-guard`):**
   - Export `WORLD_COORD_2D_MIN`, `WORLD_COORD_2D_MAX` (`±33_554_431`), `WORLD_COORD_3D_XY_MIN/MAX` (`±524_287`), `WORLD_COORD_3D_Z_MIN/MAX` (`±2_047`).
   - Add `isWorldCoordInRange(x, y)`, `isWorldCoord3DInRange(x, y, z)`, `assertWorldCoordInRange(x, y)`, `assertWorldCoord3DInRange(x, y, z)`, and `clampWorldCoord3D(x, y, z)`.
   - Guard `packWorldCoord` and `packWorldCoord3D` to throw a descriptive `RangeError` if inputs are non-finite or outside the safe bit-packed domain (zero silent overflow).
3. **`src/utils/footprint_geometry.ts` (New small pure utility):**
   - Export `VoxelOffset = { readonly dx: number; readonly dy: number; readonly dz?: number }`.
   - Export `getPositionFootprintCells(pos)` — fast-paths `1×1×1` with zero extra allocations when `footprintCells` is absent and `width/height/depth === 1`; enumerates arbitrary L-shaped / T-shaped / multi-Z `footprintCells` when provided, or rectangular `w×h×d` otherwise.
   - Export `getCrossingCoveredCells(pos, crossing)` — expands `crossing.spanCells` or `spanWidth × spanLength` relative to `(pos.x, pos.y, pos.z ?? 0)`.
4. **`src/utils/material_registry.ts` (New small pure utility):**
   - Export `resolveMaterialDefinition(state, materialId)` merging Console defaults (`iron`, `steel`, `wood`, `stone`, `leather`, `cloth`, `bone`, `glass`, `mithral`, `adamantine`, `darkwood`, `dragonhide`, etc.) with `campaign.rules.materials` via `resolveMergedVocabulary`.
   - Export `isMaterialMetallic(state, materialId, itemTags?)` — checks `MaterialDefinition.isMetal` (with tag fallback `'material:metal'` / `'material:non_metal'`), completely replacing `NON_METAL_SPECIAL_MATERIALS`.
5. **`src/core/ecs/ecs_spatial.ts` (`console:spatial-index-epoch-versioning`):**
   - Maintain a `WeakMap<ReadonlyMap<string, ReadonlyArray<EntityId>>, SpatialIndexMeta>` storing `{ epoch: number; buckets?: Map<string, Set<EntityId>> }` plus monotonic `nextSpatialEpoch`.
   - Stamp/bump epoch in `updateSpatialIndex`, `patchSpatialIndexForEntity`, and `patchSpatialIndexInPlace`; export `getSpatialIndexEpoch(index)` and `invalidateSpatialIndexBuckets(index)`.
   - Update `getPositionFootprintKeys` & `sameSpatialFootprint` to delegate to `getPositionFootprintCells(pos)` (supporting non-rectangular footprints and multi-tile crossings automatically!).
   - Export `queryEntitiesInRadius(state, x, y, z, radius, options?: { readonly maxDz?: number; readonly includeZ?: boolean; readonly dedupe?: boolean })` backed by lazy `8×8` coarse region buckets stored in the `WeakMap`.
6. **`src/map/map_invalidation.ts` & `src/core/cache_invalidation.ts` (`console:tile-mutation-invalidation-spoc`, `console:cache-invalidation-on-bulk-advance`):**
   - Add optional `readonly mapMutationEpoch?: number | undefined` and canonical `readonly zBounds?: { readonly minZ: number; readonly maxZ: number } | undefined` to `GameMap` (`src/types/game-state.types.ts`) and read `map.zBounds` first in `getMapZBounds`.
   - Create `src/map/map_invalidation.ts` exporting `mutateMapTile(state, x, y, tileId, z = 0)` and `mutateMapTilesBatch(state, edits)` which call `setTileIdAt`, increment `map.mapMutationEpoch`, set `fovNeedsUpdate: true`, mark `regionGraph` dirty, invalidate `flowFieldCache` for `state.currentAreaId`, and invalidate `exposureIndexCache` for `state.currentAreaId`.
   - Create `src/core/cache_invalidation.ts` exporting `invalidateDerivedWorldCaches(state, options?: { readonly areaId?: string; readonly clearFov?: boolean; readonly clearNavigation?: boolean; readonly clearExposure?: boolean; readonly clearSocial?: boolean })` — invoked by `advanceLocalElapsedTimeByTurns` / `advanceWorldTimeBulk` and area transitions.
7. **Component & Schema Extensions (`src/types/components/*.ts`, `src/types/campaign/*.ts`, `src/types/campaign.types.ts`):**
   - Extend `PositionComponent` with `footprintCells?: ReadonlyArray<VoxelOffset>`.
   - Extend `CrossingComponent` with `spanCells?: ReadonlyArray<VoxelOffset>`, `spanWidth?: number`, `spanLength?: number`, `traversalCost?: number`.
   - Extend `StatusEffectsComponent` with `expiredHistory?: ReadonlyArray<ExpiredStatusEffectRecord>` (capped at `20`).
   - Extend `StatusEffectDefinitionSchema` with `unsuspendable?: boolean`, `secondaryDamageFormula?: string`, `conditionFlags?: string[]`.
   - Extend `AIComponent` with `alertnessByLevel?: Record<number, number>` (preserving `alertnessLevel` compatibility) and preserve `lastUtilityDecision` in `save.ts`.
   - Extend `NeedsComponent` with `lastEvaluatedTurn` rollback handling (allow explicit rewind when `targetTurn < lastEvaluatedTurn` instead of silently no-oping).
   - Extend `HungerComponent` with `lastConsumedContribution?: number`, `spoiledStacks?: number`.
   - Extend `ZoneComponent` & `AreaDefinitionSchema` with `gravityMultiplier?: number` (`> 0`, `0` for zero-G).
   - Add `ActorTurnWindowState` optional fields on `ActorComponent` (`actedThisTurn?: boolean`, `movementInProgress?: boolean`, `energySpentThisTurn?: number`) for Console-owned turn-window invariant tracking.
   - Add all new optional Campaign schemas to `CampaignDataSchema` (`src/types/campaign.types.ts`) and `RulesConfigSchema` (`src/types/campaign/meta.ts`) with lossless defaults so all 5 existing campaigns remain 100% valid.

```ts
// Snippet: src/map/map_invalidation.ts
export function mutateMapTile(
  state: GameState,
  x: number,
  y: number,
  tileId: string,
  z = 0
): GameState {
  const nextMap = setTileIdAt(state.map, x, y, tileId, z);
  if (nextMap === state.map) return state;
  const nextEpoch = (state.map.mapMutationEpoch ?? 0) + 1;
  const stampedMap: GameMap = { ...nextMap, mapMutationEpoch: nextEpoch };
  invalidateAreaNavigationAndExposureCaches(state.currentAreaId);
  return {
    ...state,
    map: stampedMap,
    fovNeedsUpdate: true
  };
}
```

---

### Track A — Task 219.2: Remaining Declarative Actor, Survival, Material & World-Gen Schemas (`14` gaps)

1. **`console:declarative-anatomy-body-plan-schema` & `console:declarative-slot-alias-and-hand-requirement-registry`** (`src/systems/inventory/equipment_slots.ts`, `src/types/campaign/vocabularies.ts`, `src/types/campaign/entity.ts`, `src/core/ecs/ecs_spawner_equipment.ts`):
   - Define `AnatomyBodyPlanDefinitionSchema` (`id`, `label`, `slots: EquipmentSlotInstanceSpec[]` supporting `slotId`, `slotType`, `limbGroupId?`, `suppressed?`, `occupiedBySlotId?`, `lockedByOverlayId?`, `carryBonus?`).
   - Export `DEFAULT_ANATOMY_BODY_PLANS` (the 5 shipped plans) + `resolveAnatomyBodyPlans(campaign)` + `buildAnatomyEquipmentSlots(bodyPlanId, campaign?)` (backward-compatible signature).
   - Define `SlotAliasRuleSchema` (`id`, `requestedType`, `matchingSlotTypes: string[]`, `exactMatchFirst?: boolean`) + `DEFAULT_SLOT_ALIAS_RULES` + `resolveSlotAliases(campaign)`.
   - Add `ItemDefinition.handsRequired?: number` and Console SPOC `resolveItemHandRequirement(state, itemEntityId, itemDef)` (checks `itemDef.handsRequired`, then active ruleset hook if present, then declarative tag/slot fallback — one ruleset-neutral law).
   - Allow `EntityTemplate.equipmentSlotInstances` alongside `equipmentSlots` so templates can author `limbGroupId` and initial slot states in JSON.
2. **`console:declarative-hunger-thresholds`** (`src/types/campaign/meta.ts`, `src/systems/hunger.system.ts`, `src/systems/inventory.system.ts`):
   - Extend `rules.hunger` with optional `starvingDamage`, `starvingDamageIntervalTurns`, `sizeMetabolismMultipliers`, `activityMultipliers`, `enableSpoilage`, `spoiledSatiationMultiplier`, `spoiledStatusEffectId`.
   - Compute effective satiation drain in `processHungerTick` using size tag (`size:*`) and activity/status multipliers (`resting`, `encumbered`, `sprinting`).
   - Add `feedActorFromItem` / `applySatiationGain(state, entityId, amount, options?: { readonly spoiled?: boolean; readonly sourceId?: string })` tracking `lastConsumedContribution`, respecting spoilage penalty/status, and capping cleanly.
3. **`console:declarative-need-recovery-drivers`** (`src/types/campaign/meta.ts`, `src/systems/psychology/needs.system.ts`):
   - Open `NeedDefinitionSchema.recoveryDriver` from closed `z.enum` to `z.string().min(1)`.
   - Add `NeedRecoveryDriverDefinitionSchema` (`id`, `mode: 'built_in' | 'tag_proximity' | 'tile_tag' | 'stat_threshold' | 'custom_handler'`, `radius?`, `requiredTagsAny?`, `recoveryRate?`, `decayRate?`) + `registerNeedRecoveryDriver(id, evaluator)` runtime hook.
   - Make proximity scan radius configurable (`driverParams.proximityRadius ?? driverDef.radius`) and use `queryEntitiesInRadius` from `ecs_spatial.ts`.
   - Fix `syncActorNeedsToTurn` watermark handling: if `targetTurn < needs.lastEvaluatedTurn` (e.g. save rollback or time rewind), reset/re-anchor `lastEvaluatedTurn = targetTurn` (and accept optional `allowRewind` behavior) instead of leaving needs frozen behind a future watermark.
4. **`console:declarative-rest-blocking-conditions` & `console:camp-watch-ambush-configuration`** (`src/types/campaign/meta.ts`, `src/systems/rest.system.ts`):
   - Add `RestRulesConfigSchema` (`rules.rest`): `blockOnPerTurnStatus`, `blockOnStarving`, `blockOnVisibleHostiles`, `blockingStatusTagsAny`, `blockingActorTagsAny`, `blockingTileTagsAny`, `coverAwarenessBonuses` (`Record<string, number>`), `proneAwarenessPenalty`.
   - Add `CampWatchRulesConfigSchema` (`rules.campWatch`): `sleepingAwarenessPenalty`, `defaultAmbushSpotDc`, `shiftDurationHours`, `defaultWatchShifts`, `perWatcherSkillTag`.
   - Extend `evaluateActorRestSafety` to evaluate declarative blocking conditions & tags; extend `evaluateSleepingActorAwareness` & passive awareness with cover/prone modifiers; add `CampWatchRoster` & `resolveCampWatchSchedule(state, partyIds, totalHours, roster?)` supporting multi-shift rotating watchers with per-NPC perception modifiers.
5. **`console:declarative-corpse-yield-and-decay-configuration`** (`src/types/campaign/meta.ts`, `src/systems/corpse.system.ts`):
   - Add `CorpseRulesConfigSchema` (`rules.corpse`): `defaultDecayTurns`, `suppressCorpseTagsAny`, `suppressDecayTagsAny`, `harvestYieldRules: Array<{ readonly id: string; readonly matchTagsAny: string[]; readonly yieldTag: string; readonly itemId?: string; readonly count?: number; readonly skillId?: string; readonly dc?: number }>`.
   - Route `deriveHarvestableCorpseTags`, `spawnCorpseForSlainEntity`, `harvestCorpseTag`, and `tickCorpseDecay` through `resolveCorpseRulesConfig(state)` (preserving all default pelt/venom/reagent/trophy/zombie_husk yields when unconfigured, while letting immortal/summoned/custom corpses override declaratively).
6. **`console:declarative-language-knowledge-metadata`** (`src/types/campaign/vocabularies.ts`, `src/systems/language.system.ts`):
   - Add `LanguageDefinitionSchema` (`id`, `displayName`, `script?`, `family?`, `obfuscationAlphabet?`, `requiresLiteracyForWritten?`) + `campaign.languages`.
   - Route `getLanguageDisplayName(languageId, campaign?)` through `resolveLanguagesRegistry(campaign)` (keeping `LANGUAGE_DISPLAY_NAMES` as Console defaults).
   - Add `evaluateActorLiteracy(state, entityId)` (checks `ActorComponent.illiterate`, `trait:illiterate`, `trait:literate`, and ruleset override) and wire `isWritten?: boolean` into `evaluateActorDialogueComprehension` so illiterate actors cannot read written scripts even if they speak the spoken language.
7. **`console:declarative-schedule-activity-kinds`** (`src/types/campaign/vocabularies.ts`, `src/types/components/actor_components.types.ts`, `src/systems/schedule.system.ts`):
   - Add `ScheduleActivityDefinitionSchema` (`id`, `label`, `defaultPlaceTag?`, `defaultPriorityWeight?`, `behaviorHint?`) + `campaign.scheduleActivityKinds` + `DEFAULT_SCHEDULE_ACTIVITY_KINDS`.
   - Add optional `weight?: number` to `ScheduleBlockSpec` & `ScheduleBlockSchema`; resolve equal-specificity overlaps by authored `weight` descending (then `priority`, then deterministic index) instead of array order alone.
8. **`console:declarative-utility-consideration-inputs`** (`src/types/campaign/vocabularies.ts`, `src/types/campaign/entity.ts`, `src/systems/ai.system.ts`):
   - Open `UtilityConsiderationSchema.input` from closed enum to `z.string().min(1)` (preserving all existing built-in inputs).
   - Add `UtilityConsiderationDefinitionSchema` (`id`, `label`, `evaluatorKind: 'built_in' | 'actor_stat_ratio' | 'self_tag_present' | 'target_tag_present' | 'need_value' | 'resource_pool_ratio' | 'custom_handler'`, `statKey?`, `tag?`, `needId?`, `poolId?`, `maxReference?`) + `campaign.utilityConsiderations` + `registerUtilityConsiderationEvaluator(id, fn)`.
   - Unify legacy priority behavior entries cleanly inside the utility scoring pipeline (`convertLegacyPriorityBehaviorToUtilityScore`) so both authored styles pass through one scored decision trace (`UtilityDecisionSnapshot`).
9. **`console:generation-stage-contract`** (`src/map/generator_stages.ts`, `src/map/stages/biome_dijkstra_stages.ts`, `src/map/generator.ts`):
   - Define canonical `GenerationStageConfig` & `GenerationStagePipelineContract` (`orderedStages: ['carve_base', 'carve_rooms_portals', 'apply_biomes_cull', 'hot_path_dijkstra']`, `biomeCullRatio`, `hotPathProtectionRadius`, `minPlayableFloorRatio`, `ensurePortalConnectivity`).
   - Add `runDungeonGenerationPipeline(input, stageConfig?)` executing stages in declared contract order with explicit stage telemetry/assertions (`StageExecutionReport`) so stage coupling is directly verifiable in tests.
10. **`console:material-driven-durability-configuration` & `console:religion-material-affinity-rule-declarativization`** (`src/types/campaign/meta.ts`, `src/systems/durability.system.ts`, `src/systems/religion.system.ts`, `src/utils/material_registry.ts`):
    - Extend `MaterialDefinitionSchema` with `isMetal?: boolean`, `durability?: { readonly wearMultiplier?: number; readonly baseHpMultiplier?: number; readonly repairable?: boolean }`, `repairToolTags?: string[]`, `structuralLoadCapacity?: number`, `maxSpanTiles?: number`.
    - Extend `DurabilityConfigSchema` with `categoryOverrides?: Record<string, Partial<DurabilityConfig>>` and `toolTags?: { readonly repair?: string[]; readonly hammer?: string[]; readonly doorSpike?: string[]; readonly reachProbe?: string[] }`.
    - Update `resolveDurabilityConfig(state, options?: { readonly materialId?: string; readonly itemCategory?: string })` and `resolveDurabilityToolTags(state, role, materialId?)` so material + category overrides and custom tool tags work purely from JSON.
    - **Evict** `NON_METAL_SPECIAL_MATERIALS` from `src/systems/religion.system.ts:772`; call `isMaterialMetallic(state, materialId, itemTags)` in `collectOfferedItemTags`.
11. **`console:resource-pool-declarative-schema-and-refresh-routing`** (`src/types/campaign/entity.ts`, `src/types/campaign/item.ts`, `src/core/ecs/ecs_lifecycle.ts`, `src/core/ecs/ecs_spawner.ts`, `src/systems/world_time_skip.ts`, `src/systems/rest.system.ts`):
    - Add `ResourcePoolSpecSchema` (`id`, `label`, `max`, `current?`, `refreshCycle: ResourceRefreshCycle`, `scope?: 'actor' | 'item'`) on `EntityTemplateSchema.resourcePools` and `ItemDefinitionSchema.resourcePools`.
    - Hydrate declared `resourcePools` onto spawned actors (`actor:<id>` or canonical key) and spawned items (`item:<entityId>:<id>`) in `ecs_spawner.ts` / `ecs_spawner_equipment.ts`.
    - Add `refreshActorAndEquipmentResourcePools(state, entityId, cycles)` in `ecs_lifecycle.ts` supporting both namespaced (`actor:*`, `item:*`) and legacy flat keys (`lay_on_hands`, `turn_undead`), and invoke it from `advanceWorldTimeBulk` (when crossing daily/8h thresholds) and `executeWatchChunkedBulkRest` (on uninterrupted 8h rest).

---

### Track B — Task 219.5: Spatial Indexing, Non-Rectangular Geometry, Crossings & Cost-Aware Pathfinding (`12` gaps)

1. **`console:spatial-index-epoch-versioning` & `console:coordinate-range-guard` & `console:tile-mutation-invalidation-spoc`:**
   - Delivered in Step 1 (`ecs_spatial.ts`, `grid.ts`, `map_invalidation.ts`) + wire all 6 direct `setTileIdAt` callers (`structural_support.ts`, `movement.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `site_materializer.ts`, `construction.system.ts`) through `mutateMapTile` / `mutateMapTilesBatch`.
2. **`console:spatial-index-target-query`** (`src/ai/companion_targeting.ts`, `src/types/campaign/vocabularies.ts`):
   - Replace full `state.entities` scan in `resolveAITarget` with `queryEntitiesInRadius(state, pos.x, pos.y, pos.z ?? 0, searchRadius)` (falling back to wider radius only if an explicit target/leash requires it).
   - Weight target score by 3D distance (`Math.max(dx, dy) + dz * Z_DISTANCE_WEIGHT`) plus threat heuristics (recent attacker/hostility/low-HP finisher/taunt tags) and honor declarative `campaign.stanceGroups` targeting rules (`preferLowestHp`, `preferNearest`, `aggroRadiusBonus`) so campaign stances can tune AI target priority.
3. **`console:non-rectangular-footprint-geometry`** (`src/utils/footprint_geometry.ts`, `src/systems/movement_footprint.ts`, `src/systems/movement_displacement.ts`, `src/core/ecs/ecs_spatial.ts`):
   - Support `PositionComponent.footprintCells?: ReadonlyArray<VoxelOffset>` (with `SpatialProfile.footprintCells`) across footprint placement, collision/occupancy checks, rotation/facing transforms, squeezing, and `ecs_spatial.ts`.
4. **`console:multi-tile-crossing-geometry` & `console:crossing-chain-connectivity-validation`** (`src/systems/crossing.system.ts`, `src/types/components/world_components.types.ts`):
   - Extend `SpawnCrossingParams` & `CrossingComponent` with `spanCells?: ReadonlyArray<VoxelOffset>`, `spanWidth?: number`, `spanLength?: number`, `traversalCost?: number`.
   - Project all span cells into `PositionComponent.footprintCells` so `queryCrossingAtPosition(state, x, y, z)` finds multi-tile bridges/rope lines in O(1) via `spatialIndex` and `destroyCrossingEntity` drops occupants standing on *any* span cell!
   - Export `validateCrossingChain(state, startCoord, endCoord, options?: { readonly maxSteps?: number; readonly allowDiagonals?: boolean })`: validates continuous crossing/walkable connectivity across hazards, returning `{ connected: boolean; chainEntityIds: ReadonlyArray<EntityId>; brokenAt?: VoxelCoord; totalCost: number }`.
5. **`console:cumulative-terrain-cost-accumulator`** (`src/systems/movement_cost.ts` — new focused helper, wired into `movement_displacement.ts` & `pathfinding_hpa.ts`):
   - Export `TerrainCostAccumulator` (`totalCost`, `stepCosts`, `remainingBudget`, `stepsTaken`, `exhausted`) and pure SPOC functions `evaluateTileMovementCost(state, entityId, x, y, z, movementModes?)`, `createTerrainCostAccumulator(budget)`, `accumulateStepTerrainCost(acc, stepCoord, stepCost)`, and `accumulateRouteTerrainCost(state, entityId, route, budget?)`.
6. **`console:traversal-cost-weighted-region-graph`** (`src/map/region_graph.ts`):
   - Weight intra-cluster and inter-portal `RegionGraphEdge.cost` using `TileDefinition.movementCost`, difficult-terrain/hazard penalties, and crossing traversal costs instead of uniform `1`.
   - Compute a deterministic content fingerprint combining `areaId`, `mapMutationEpoch`, `chunkGrid` dirty masks, and crossing/traversability epoch (`computeRegionGraphFingerprint(state)`) so out-of-band tile or crossing changes never return a stale cached graph.
   - Make finite cluster size configurable (`clusterSize` option, defaulting to `HPA_FINITE_CLUSTER_SIZE = 16`) without artificial low flood-fill truncation on valid walkable clusters.
7. **`console:movement-mode-aware-flow-fields`** (`src/ai/flow_field.ts`):
   - Accept optional `movementModes?: MovementModes` (or `actorId?: EntityId`) in `computeOrGetFlowField` and `lookupFlowFieldStep`.
   - Key the LRU flow-field cache by `${areaId}|${goalX},${goalY},${goalZ}|r${radius}|m:${modeSignature}|e:${mapMutationEpoch}` so flyers (traverse pits/chasms/open air), swimmers (low water cost), climbers (climbable walls/vertical), and walkers (ground + crossings) each get accurate, non-colliding flow fields.
   - Use cost-weighted Dial's bucket Dijkstra (`stepCost = evaluateTileMovementCost(...)`) instead of unweighted BFS.
8. **`console:pathfinding-cost-and-smoothing` & `console:full-path-planning-api`** (`src/ai/pathfinding_hpa.ts`):
   - Add `PlannedPath3D` interface: `{ readonly pathId: string; readonly areaId: string; readonly mapMutationEpoch: number; readonly steps: ReadonlyArray<VoxelCoord>; readonly stepCosts: ReadonlyArray<number>; readonly totalCost: number; readonly smoothed: boolean; readonly reachable: boolean; readonly movementModeKey: string }`.
   - Export `planPath3D(state, entityId, goal, options?: { readonly maxExpansions?: number; readonly smooth?: boolean; readonly movementBudget?: number; readonly allowPartial?: boolean })` returning a full cost-accounted, footprint-safe path with a deterministic `pathId` (for caching/preview/UI validation).
   - Implement footprint-aware string-pulling / geometric line-of-sight smoothing (`smoothPathForFootprint`) that verifies every swept cell of the actor's footprint (`1×1` or multi-cell/non-rectangular) along a shortcut segment before collapsing intermediate zig-zag nodes.

---

### Track C — Task 219.6a: Turn-Window Invariants, Cadence & Status/Condition Semantics (`8` gaps)

1. **`console:turn-window-ordering-invariants` & `console:delayed-damage-buffer-turn-end-wiring`** (`src/systems/lifecycle.system.ts`, `src/systems/delayed_damage.system.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`):
   - Define explicit `TURN_WINDOW_START_PHASES` / `TURN_WINDOW_END_PHASES` ordering contract inside `lifecycle.system.ts`.
   - In `runActorTurnStart`: initialize Console turn-window tracking on `ActorComponent` (`actedThisTurn: false`, `movementInProgress: false`, `energySpentThisTurn: 0`), tick Console per-round reaction reset + cooldowns + statuses + vitality + breath + light + alertness + disguise + delayed-buffer start marker + ruleset hook.
   - In `runActorTurnEnd`:
     1. Advance tactical decks (`advanceTacticalDecksAtTurnEnd`).
     2. **Console-owned Delayed Damage Buffer drain:** call `drainDelayedDamageBufferAtTurnEnd(nextState, entityId)`; if `drainedAmount > 0`, attach an `InteractionChain` (`sourceType: 'delayed_damage_buffer'`, `sourceEntityId: entityId`, `damageTags: [CONSOLE_DAMAGE_TAG.DelayedBufferDrain]`), append `DamageComponent` with `bypassDelayedBuffer: true` + `CONSOLE_DAMAGE_TAG.DelayedBufferDrain`, log default message (or ruleset label), and invoke `resolveStateStabilization(nextState)` (routing cleanly through `processDamageSystem` -> active ruleset damage processor!).
     3. Invoke `ruleset.onActorTurnEnd` (if registered).
     4. Evaluate ambitions & campaign end conditions for player.
     5. Clear `activeTurnEntityId` and Console turn-window `actedThisTurn`/`movementInProgress` flags.
   - **Old-Brain Eviction:** Remove the duplicate `drainDelayedDamageBufferAtTurnEnd` + `processDnD35eDamage` block from `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts#onDnD35eActorTurnEnd` so D&D 3.5e Crusaders never double-drain Steely Resolve!
   - Wire Console defaults into `resolveActorActionEnergyCost` (default energy table per `IntentType` + `DEFAULT_CONSOLE_ACTION_ENERGY` fallback for any unregistered intent), `evaluateActorIntentAffordability` (checks Console `cannotAct` / `skipTurn` condition semantics when no cartridge override blocks it), `hasActorActedThisTurn` (falls back to `actor.actedThisTurn === true`), and `hasActorMovementInProgress` (falls back to `actor.movementInProgress === true`).
   - Also emit an `InteractionChain` provenance record on delayed-buffer healing in `applyHealingWithDelayedBuffer`.
2. **`console:cache-invalidation-on-bulk-advance` & `console:data-driven-cadence-intervals`** (`src/core/simulation_cadence.ts`, `src/core/cache_invalidation.ts`, `src/systems/world_time_skip.ts`, `src/types/campaign/meta.ts`):
   - Add `SimulationCadenceConfigSchema` (`rules.cadence`): `localNarrativeTickInterval`, `nemesisEvaluationInterval`, `rivalryEvaluationInterval`, `schemeCadenceInterval`, `worldEventTickInterval`, `dramaBudgetRegenPerTurn`, `maxGlobalDramaBudget`.
   - Export `resolveSimulationCadenceConfig(state)` in `src/core/simulation_cadence.ts` and route both `simulation_cadence.ts` and `world_time_skip.ts` through it.
   - Call `invalidateDerivedWorldCaches(nextState, { clearFov: true, clearNavigation: true, clearExposure: true, clearSocial: true })` at the end of `advanceLocalElapsedTimeByTurns` (when bulk `turnsElapsed > 1`) and `advanceWorldTimeBulk` / `advanceWorldTimeBulkAsync`.
3. **`console:status-effect-expiry-history` & `console:status-secondary-stage-console-default-resolver` & `console:status-suspension-protocol-key-registry` & `console:condition-flag-semantics-registry`** (`src/systems/status-effect.system.ts`, `src/types/components/status_components.types.ts`, `src/types/campaign/entity.ts`, `src/systems/combat.system.ts`, `src/systems/stance.system.ts`):
   - **Expiry History:** Append `ExpiredStatusEffectRecord` (`effectId`, `expiredTurn`, `reason: 'duration' | 'removed' | 'replaced' | 'broken_on_hit' | 'stance_lost' | 'secondary_resolved'`, `sourceEntityId?`) to `StatusEffectsComponent.expiredHistory` (FIFO capped at `MAX_EXPIRED_STATUS_HISTORY = 20`).
   - **Console Metadata Consumers:** Implement Console handling for `replaceExisting` in `applyStatusEffect`, `breakStatusEffectsOnHitBySource(state, victimId, attackerId)` wired into `damage.system.ts` / `combat.system.ts` for `breakOnHitSourceEntityId`, and `pruneStatusEffectsMissingRequiredStance(state, actorId)` wired into `stance.system.ts` & `processStatusEffectsTick` for `modalRequiredStanceTag`.
   - **Console Default Secondary-Stage Resolver:** When `ruleset.resolveStatusSecondaryStage` is absent, Console reads `def.resistedByStatusIds` (auto-resists if actor carries any matching active status), evaluates a deterministic Console save (`roll 1d20 + ability/save bonus vs def.secondarySaveDc` when `secondarySaveDc !== undefined`), and rolls `def.secondaryDamageFormula` (dice expression via `rollDice` or flat `def.secondaryDamage`).
   - **Suspension Protocol Key Registry:** Move suspension prefix to `CONSOLE_STATUS_KEY` (`src/constants/protocol_keys.constants.ts`), enforce strict canonical matching (`suspend_status_tag:<tag>` matches tags only; `suspend_status_effect:<effectId>` matches effect IDs only; no ambiguous bare-spelling collisions), precompute suspended sets **once per actor tick** (not per-effect), and honor `def.unsuspendable === true` so un-suppressible curses/auras can never be suspended.
   - **Condition Flag Semantics Registry:** Add `ConditionFlagDefinitionSchema` (`id`, `label`, `blocksActions?`, `blocksMovement?`, `blocksReactions?`, `skipsTurn?`, `statModifiers?: Record<string, number>`) + `DEFAULT_CONDITION_FLAGS` (`skip_turn`, `cannot_act`, `immobilized`, `silenced`, `blinded`, etc.) + `campaign.conditionFlags` + `resolveActorConditionSemantics(state, entityId)` SPOC consumed by turn scheduler, `movement.system.ts`, `combat.system.ts`, `ai.system.ts`, and `lifecycle.system.ts`.

---

### Track D — Task 219.6b: Equipment Overlays, Inventory Overflow, Item Targeting & Open AI/Psychology/Investigation (`7` gaps)

1. **`console:slot-suppression-overlay-ownership-registry`** (`src/systems/inventory/equipment_slots.ts`, `src/systems/inventory.system.ts`, `src/types/campaign/vocabularies.ts`):
   - Add `SlotOverlayOwnerDefinitionSchema` (`id`, `prefix`, `priority`, `label`, `description?`) + `resolveSlotOverlayOwners(campaign)` + conflict-detecting `claimEquipmentSlotOverlayLocks` / `syncEquipmentSlotOverlayLocks` (prevents a lower-priority overlay from silently clobbering a higher-priority owner's lock and reports ownership conflicts deterministically).
   - Fix `hasLockedSlotForRequestedType` to inspect slot availability accurately (only blocking when *all* matching candidate slots are locked/occupied, rather than one locked slot masking an unlocked sibling slot in the same alias bucket).
   - Fix `evaluateInventoryCapacity` (`src/systems/inventory.system.ts:93`) to call `isEquipmentSlotBlocked(slot)` so slots locked by `lockedByOverlayId` (not just `suppressed === true`) no longer grant `carryBonus`.
2. **`console:inventory-overflow-reporting`** (`src/systems/inventory.system.ts`, `src/systems/shop.system.ts`, `src/systems/social/social_action.system.ts`, `src/systems/death.system.ts`, `src/types/events.types.ts`):
   - Extend `grantItemToActorInventory` result with structured `overflowReport?: { readonly itemId: string; readonly itemName: string; readonly reason: 'slot_capacity' | 'weight_capacity'; readonly droppedAt?: VoxelCoord }`.
   - Emit a Console log message (`MessageLogCategory.System`) and structured `InventoryOverflow` event (or message + `overflowReport`) when `droppedOnGround === true`, and surface it consistently across social gift grants, loot drops, and shop/quest rewards.
3. **`console:item-effect-targeting-spoc-unification`** (`src/systems/effects/spatial_effects.ts`):
   - Refactor `resolveDamageNearestEffect` and `resolveDamageAreaEffect` to query candidates via `queryEntitiesInRadius` (`ecs_spatial.ts`) and filter every candidate strictly through `matchesTargetFilters` (evicting duplicated inline `state.entities` + tag loops).
4. **`console:open-ai-behavior-registry`** (`src/systems/ai.system.ts`, `src/types/campaign/vocabularies.ts`, `src/types/campaign/entity.ts`):
   - Replace closed `BEHAVIOR_REGISTRY: Record<AIBehaviorKey, ...>` with a dynamic `Map<string, AIBehaviorExecutor>` pre-populated with all built-in behaviors + exported `registerAIBehaviorHandler(behaviorId, executor)` and `resolveAIBehaviorHandler(behaviorId, campaign?)`.
   - Open `AIBehaviorEntrySchema` so campaign JSON can reference built-in, registered custom, or declarative `campaign.aiBehaviors` entries (which can alias/parameterize a base executor like `hunt`, `ranged`, `flee`, `patrol`, `support`) without editing `ai.system.ts`.
5. **`console:open-mental-break-kind-registry`** (`src/types/campaign/vocabularies.ts`, `src/systems/psychology/thoughts.system.ts`, `src/systems/psychology/needs.system.ts`, `src/systems/ai.system.ts`):
   - Add `MentalBreakKindDefinitionSchema` (`id`, `label`, `category: 'minor' | 'major' | 'extreme'`, `durationTurns`, `aiOverrideBehavior?`, `grantedTags?`, `moodResetTarget?`) and `InspirationKindDefinitionSchema` (`id`, `label`, `durationTurns`, `workRateMultiplier?`, `grantedTags?`).
   - Seed Console defaults matching all existing `CanonicalMentalBreakKind` / `CanonicalInspirationKind` values, merge with `campaign.mentalBreakKinds` / `campaign.inspirationKinds` via `resolveMergedVocabulary`, and read AI override / work-rate / duration declaratively from the merged registry.
6. **`console:persisted-utility-decision-trace`** (`src/core/save.ts`, `src/systems/ai.system.ts`):
   - Stop stripping `AIComponent.lastUtilityDecision` during `serializeGameState` in `src/core/save.ts`, and preserve it cleanly on `deserializeGameState` (bounded strictly to the single latest `UtilityDecisionSnapshot` per AI actor — compact JSON with `selectedBehavior`, `considerationTraces`, `hysteresisBonus`, `turn`, and `contributingSource`).
7. **`console:investigation-event-type-extension`** (`src/systems/investigation.system.ts`, `src/systems/knowledge.system.ts`):
   - Export `InvestigationEventExtractor` and `registerInvestigationEventExtractor(eventType, extractor)` (plus declarative `campaign.investigationRules?: InvestigationEventRule[]`) so `processInvestigationEvents` handles `ClueDiscovered`, `SchemeMutatedArea`, and any registered/declarative investigative event kind without editing `investigation.system.ts`.
   - Add optional `recipientFilter?: { readonly factionIds?: string[]; readonly minOpinion?: number; readonly bondKindsAny?: string[] }` to `PendingKnowledgePropagation` and enforce per-relationship / per-faction filtering in `knowledge.system.ts`.

---

### Track E — Task 219.6c: Caches, 3D Physics, Material Palette, Infinite Macro Terrain & Spawn Budgeting (`8` gaps)

1. **`console:cross-area-place-anchor-cache`** (`src/types/colony.types.ts`, `src/systems/schedule.system.ts`, `src/core/area_transition.ts`, `src/core/save.ts`):
   - Store `placeAnchorsByArea?: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<PlaceAnchorRecord>>>>>` on `ColonySimulationState` alongside active-area projection (`placeAnchors`) for backward compatibility.
   - On area entry (`syncAreaPlaceAnchors`), reuse cached anchors for `(areaId, mapMutationEpoch)` instead of rebuilding from scratch, and expose `resolveCrossAreaPlaceAnchor(state, placeTag, preferredAreaId?)` so cross-area schedules can resolve anchors in dormant visited areas without full rebuilds.
2. **`console:cached-area-exposure-index`** (`src/systems/combat/friendly_fire.ts`, `src/core/cache_invalidation.ts`):
   - Add a `Map<string, CachedAreaExposureIndex>` keyed by `${areaId}|m:${mapMutationEpoch}|s:${spatialIndexEpoch}` storing pre-computed actor disposition & cover/footprint geometry buckets for the active area.
   - Export `invalidateExposureIndexCache(areaId?)` wired into `mutateMapTile` and `invalidateDerivedWorldCaches`; route `predictFriendlyFireExposure` and `evaluateTargetingModeFriendlyFire` through the cached index.
3. **`console:multi-z-acoustic-propagation`** (`src/systems/sound.system.ts`, `src/types/components/ai_components.types.ts`):
   - Extend `propagateSoundField` to accept `z = 0` and traverse 3D neighbors (`dx, dy, dz ∈ {-1, 0, 1}`) when `isMultiZMap(state.map)` is true, applying vertical attenuation (`DEFAULT_OPEN_Z_SOUND_ATTENUATION = 8`, `DEFAULT_SOLID_FLOOR_SOUND_ATTENUATION = 22`) while keeping a zero-overhead 2D fast path when `!isMultiZMap`.
   - Support configurable per-alertness-tier thresholds and decay windows (`SoundAlertnessConfig` on `rules.sound` / `AIComponent.alertnessByLevel` + configurable `alertnessDecayWindows`).
4. **`console:per-zone-gravity-layer`** (`src/systems/gravity.system.ts`, `src/types/campaign/world.ts`, `src/types/components/world_components.types.ts`):
   - Export `resolveGravityAtCoord(state, x, y, z = 0): { readonly multiplier: number; readonly source: 'zone' | 'field' | 'area' | 'default' }` checking overlapping `ZoneComponent.gravityMultiplier`, `FieldComponent`, and `AreaDefinition.gravityMultiplier` (default `1.0`).
   - Route `resolveGravityForEntity` through `resolveGravityAtCoord`: `multiplier === 0` (zero-G) suspends falling cleanly; `multiplier < 1` reduces fall damage proportionally; `multiplier > 1` scales fall damage up proportionally.
5. **`console:structural-load-model`** (`src/map/structural_support.ts`, `src/utils/material_registry.ts`):
   - Add `StructuralLoadEvaluation` (`supported`, `loadRatio`, `spanDistance`, `maxSpanTiles`, `loadCapacity`, `accumulatedLoad`, `stressTier: 'stable' | 'strained' | 'critical' | 'collapsed'`, `partialDamage`).
   - Export `evaluateStructuralLoad(state, x, y, z)` reading material `structuralLoadCapacity` & `maxSpanTiles` via `resolveMaterialDefinition` (wood < stone < reinforced/adamantine), counting supported neighbor columns and overburden load from `z + 1`.
   - Preserve `evaluateStructuralSupport(state, x, y, z): boolean` delegating to `evaluateStructuralLoad(...).supported`, and apply partial structural stress/cracking before collapse in `resolveCaveInAroundVoxel` when `stressTier === 'strained' | 'critical'`.
6. **`console:material-palette-bidirectional-parity`** (`src/map/material_palette.ts`):
   - Add `validateMaterialPaletteParity(palette): { readonly valid: boolean; readonly errors: ReadonlyArray<string> }` verifying index `0 === ''`, bijective `indexToMaterialId[idx] === id` <-> `materialIdToIndex[id] === idx`, and zero duplicate material registrations.
   - Add `registerMaterialInPalette(palette, materialId)` with duplicate detection and unit tests exercising parity directly.
7. **`console:infinite-macro-terrain-sampling`** (`src/map/worldgen_continent.ts`):
   - Add deterministic procedural overflow sampling (`sampleMacroTerrainAtWorldCoord(macroWorld, wx, wy, chunkSize)`) so coordinates inside the generated continental grid return the exact continent cell while coordinates *beyond* `[0, width) × [0, height)` sample deterministic seamless multi-octave elevation/moisture/biome cells from `(macroWorld.seed, cellX, cellY)` instead of repeating clamped border strips!
   - Update `mapWorldCoordToContinentCell` with an optional `{ clampToBounds?: boolean }` (defaulting to deterministic extended sampling or exposing `sampleInfiniteMacroCell` cleanly so existing bounded callers stay safe while streaming worlds extend infinitely without edge clamping artifacts).
8. **`console:spawn-density-budget-rebalancing`** (`src/systems/spawner.system.ts`, `src/types/campaign/meta.ts`, `src/types/campaign/world.ts`):
   - Extend `rules.spawning` with optional `groupBudgets?: Record<string, { readonly maxCount: number; readonly minCount?: number; readonly densityCeilingPerChunk?: number }>`, `globalDensityCeilingPerChunk?: number`, and `rebalanceOnAttrition?: boolean`.
   - Export `evaluateSpawnDensityBudget(state, areaId)` and `rebalanceAreaSpawnPopulation(state, areaId)` enforcing per-group ceilings, chunk-density caps, and deterministic replenishment after chunk eviction or player attrition.
   - Export and explicitly unit-test `collectReservedTokensForArea` (closing the missing direct test reference).

---

### Track F — Task 219.6d (`2` gaps) + Default Campaign Showcase + SSOT & Canonical Audit Catalogue Sync

1. **`console:importer-translation-table-declarativization`** (`scripts/data_importers/tables/nethack.json`, `scripts/data_importers/tables/incursion.json`, `scripts/data_importers/table_loader.ts`, `scripts/data_importers/constants.ts`):
   - Extract `NETHACK_*` and `INCURSION_*` glyph/color/material/flag tables into Zod-validated JSON files under `scripts/data_importers/tables/`.
   - Keep `scripts/data_importers/constants.ts` re-exporting typed loaded tables via `loadImporterTranslationTable('nethack' | 'incursion')` so existing importer scripts (`parse_nethack.ts`, `parse_incursion.ts`) stay 100% compatible while adding a new dataset requires only a new JSON file.
2. **`console:persistence-flush-on-visibility-change`** (`src/core/persistence_service.ts`):
   - Add `installPersistenceLifecycleFlushListeners()` (guarded by `typeof document !== 'undefined'` and `typeof window !== 'undefined'`) attaching idempotent `visibilitychange` (`document.visibilityState === 'hidden'`) and `pagehide` handlers that immediately invoke `flushPendingSave()`, plus `uninstallPersistenceLifecycleFlushListeners()` for clean teardown/tests.
   - Extend `scheduleDebouncedSave(state, delayMs?, options?: { readonly allowNonGameMode?: boolean })` to allow persisting non-sandbox modal/inventory/sheet/dialogue state edits (`uiMode !== UIMode.MainMenu && uiMode !== UIMode.CampaignSelect && uiMode !== UIMode.RulesetSelect && uiMode !== UIMode.Editor`) while still strictly skipping `state.isSandbox === true`.
3. **Default Campaign Showcase (`public/data/campaigns/default/`):**
   - Add clean showcase entries (e.g. a custom material entry with `isMetal`, `durability`, and `structuralLoadCapacity`, custom cadence/corpse/language metadata, and validator verification) ensuring all 5 shipped campaigns validate with 0 errors and 0 warnings.
4. **SSOT & Engine Documentation Sync:**
   - Update `docs/ssot/ssot_console.json` (and `docs/ssot/ssot_dnd35e.json` if touched) for any newly created `.ts` files (`src/utils/footprint_geometry.ts`, `src/utils/material_registry.ts`, `src/map/map_invalidation.ts`, `src/core/cache_invalidation.ts`, `src/systems/movement_cost.ts`).
   - Regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts` and confirm 0 SSOT parity errors.
   - Update `docs/DECISIONS.md`, `docs/MILESTONES.md` (marking Milestone 219 `118/118` Console gaps complete!), and `docs/ARCHITECTURE.md`.
5. **Full Canonical Audit Catalogue Sync (`docs/dnd35e/corpus/catalogue/audit/`):**
   - Update partition files in `docs/dnd35e/corpus/catalogue/audit/console-primitives/*.jsonl` for every Console primitive family closed across Wave 219A + Wave 219B:
     - Clear resolved `console:*` entries from `missingCapabilities`
     - Set `supportStatus: 'complete'` when all `missingCapabilities` on that family are resolved
     - Add accurate `testEvidence`, `schemas`, and `runtimeEntryPoints` pointing to real files/tests
   - Update `docs/dnd35e/corpus/catalogue/audit/console-gaps/*.jsonl` removing all `118` resolved Console gap records (leaving 0 open Console gaps).
   - Run `bun scripts/merge-console-primitives.ts`, `bun scripts/merge-console-gaps.ts` (note: check empty-gap guard in `merge-console-gaps.ts` so `0` open Console gaps writes a clean empty `gaps-console.jsonl`), and `bun scripts/recompute-primitive-fingerprints.ts`.
   - Update affected domain ledger rows (`classes.jsonl`, `deities.jsonl`, `feats.jsonl`, `items.jsonl`, `monsters.jsonl`, `psionics.jsonl`, `races.jsonl`, `rules.jsonl`, `spells.jsonl`):
     - Remove resolved `console:*` gap IDs from `primitiveGapIds`
     - Transition `readiness === 'console-primitive-missing'` rows cleanly: if `cartridge:*` gaps remain -> `'cartridge-primitive-missing'`; if 0 gaps remain -> `'verified-implemented'` (if exact verified artifact) or `'authorable-now'` (if `presence === 'none'`), and refresh `reviewedRuntimeFingerprint` to live fingerprints!
   - Regenerate / update `docs/dnd35e/corpus/catalogue/audit/GAP_BACKLOG.md`, `docs/dnd35e/corpus/catalogue/audit/VALIDATION.md`, and `docs/dnd35e/corpus/catalogue/audit/inventory.json` to reflect `0` remaining Console gaps (leaving only Cartridge gaps for M220!).
   - Validate with `bun run scripts/validate-audit-catalogue.ts` (must exit `0` with `0` errors!).

---

## 5. Cascading Effects & Dependency Check

| Check Dimension | Verification Plan |
| :--- | :--- |
| **`lint:arch` (`.dependency-cruiser.cjs`)** | All new schemas stay in `src/types/campaign/` (zero upward imports); pure geometry/material helpers live in `src/utils/` (importing only `src/types/` & `src/constants/`); `src/map/map_invalidation.ts` imports `src/map/` + cache invalidators without touching `src/rulesets/(classic\|dnd35e)/` or `src/rendering/`. No barrel `index.ts` files created. |
| **Save-Schema Compatibility (`src/core/save.ts`)** | All new component/state fields (`footprintCells`, `spanCells`, `expiredHistory`, `lastUtilityDecision`, `placeAnchorsByArea`, `mapMutationEpoch`, `zBounds`, `gravityMultiplier`) are strictly optional/additive. Existing v0/v1 saves load cleanly without migration breakage. Transient caches are never written into `SerializedGameState`. |
| **D&D 3.5e Cartridge Compatibility** | Evicting `drainDelayedDamageBufferAtTurnEnd` from `onDnD35eActorTurnEnd` requires checking `tome_of_battle_maneuvers.test.ts` to confirm Crusader Steely Resolve drains **exactly once** at turn end and deals exact unbuffered HP loss. `NON_METAL_SPECIAL_MATERIALS` eviction requires `darkwood` & `dragonhide` to have `isMetal: false` in default Console materials so druid metal-oath tests remain 100% green. |
| **Editor & Validator Parity (`src/editor/`, `scripts/run-validator.ts`)** | `CampaignCategorySchemas` auto-derives from `CampaignDataSchema.shape`, so every new top-level registry automatically participates in schema validation. Update `campaign_validator.ts` if any new cross-references (e.g. `anatomyBodyPlans`, `languages`) should be validated without breaking existing campaigns. |
| **8-Stage Verification & Catalogue Validator** | Both `bash ./verify.sh` (all 8 stages) and `bun run scripts/validate-audit-catalogue.ts` must pass with 0 errors and 0 warnings. |

---

## 6. Authentic Live-Pipeline Test Strategy

Zero synthetic `DnD35EntityData` shortcut blobs. All Milestone 219B tests will boot real `GameState` instances through `createInitialState` / real spawners / real equipment, rest, AI, movement, map mutation, and save/load pipelines across focused test suites:

1. **`tests/systems/m219b_track_a_declarative_schemas.test.ts`** *(Task 219.2 — 14 gaps)*:
   - Custom 6-armed insectoid `anatomyBodyPlans` + custom `slotAliases` + Console `resolveItemHandRequirement`
   - Custom hunger metabolism multipliers, starvation damage interval, and food spoilage contribution tracking
   - Custom `needRecoveryDrivers` + save-rollback watermark rewind verification
   - Custom `rules.rest` blocking status/tile tags, cover/prone awareness modifiers, and multi-shift `CampWatchRoster`
   - Custom `rules.corpse` decay turns, immortal corpse suppression, and custom harvest yield table
   - Custom `campaign.languages` + illiterate actor written-dialogue obfuscation
   - Custom `scheduleActivityKinds` + equal-specificity authored `weight` tie-breaker
   - Custom `utilityConsiderations` + unified legacy-priority decision trace
   - `runDungeonGenerationPipeline` stage ordering contract verification
   - Material-driven durability wear/repair tools + `isMaterialMetallic` (non-metal custom chitin material in religion offering without TS edit)
   - Declarative `EntityTemplate.resourcePools` & `ItemDefinition.resourcePools` (actor vs item namespacing) + Console `executeWatchChunkedBulkRest` & `advanceWorldTimeBulk` pool refresh
2. **`tests/map/m219b_track_b_spatial_geometry_pathfinding.test.ts`** *(Task 219.5 — 12 gaps)*:
   - `ecs_spatial.ts` epoch bump on add/move/remove + `queryEntitiesInRadius` bucketed query accuracy vs brute-force
   - `resolveAITarget` spatial-index 3D Z-weighted + threat-weighted + custom stance selection
   - `mutateMapTile` invalidating `mapMutationEpoch`, `fovNeedsUpdate`, `regionGraph`, `flowFieldCache`, and `exposureIndexCache` in one call
   - Non-rectangular L-shaped `footprintCells` occupancy, movement collision, and path smoothing
   - Multi-tile `CrossingComponent.spanCells` occupancy, occupant drop from non-anchor cell on collapse, and `validateCrossingChain` connected vs broken chain checks
   - `accumulateRouteTerrainCost` speed-budget accounting
   - Cost-weighted `RegionGraph` preferring low-cost floor over high-cost swamp/hazard + fingerprint invalidation
   - Mode-aware `computeOrGetFlowField` (flying actor crossing pit vs walking actor routing around pit without cache poisoning!)
   - `planPath3D` full path output (`pathId`, `steps`, `totalCost`, `smoothed`) + `packWorldCoord` / `packWorldCoord3D` range-guard `RangeError` checks
3. **`tests/systems/m219b_track_c_lifecycle_status_conditions.test.ts`** *(Task 219.6a — 8 gaps)*:
   - Console-only `runActorTurnStart` & `runActorTurnEnd` invariants, default energy cost for unregistered intent, `hasActorActedThisTurn`, `hasActorMovementInProgress`
   - Console `runActorTurnEnd` draining `DelayedDamageBufferComponent` with `InteractionChain` provenance + D&D 3.5e Crusader Steely Resolve single-drain regression check
   - Bulk time advance invalidating FOV/navigation/exposure/social caches + data-driven `rules.cadence` intervals
   - `StatusEffectsComponent.expiredHistory` FIFO cap (`20`) + Console `replaceExisting`, `breakOnHitSourceEntityId`, and `modalRequiredStanceTag`
   - Console default secondary-stage save + `resistedByStatusIds` + dice `secondaryDamageFormula`
   - Strict `CONSOLE_STATUS_KEY` suspension matching (no bare/prefixed ambiguity) + `unsuspendable: true` immunity
   - Open `campaign.conditionFlags` registry evaluated uniformly across scheduler/movement/combat
4. **`tests/systems/m219b_track_d_overlays_ai_investigation.test.ts`** *(Task 219.6b — 7 gaps)*:
   - Slot overlay owner registry conflict handling + multi-slot alias lock non-masking + `lockedByOverlayId` excluded from `evaluateInventoryCapacity`
   - `grantItemToActorInventory` overflow report surfaced to message log & callers
   - `resolveDamageNearestEffect` & `resolveDamageAreaEffect` honoring full `matchesTargetFilters`
   - Open `registerAIBehaviorHandler` & declarative `campaign.aiBehaviors` execution
   - Open `campaign.mentalBreakKinds` & `campaign.inspirationKinds` taxonomy
   - `saveGame` / `loadGame` round-trip preserving `AIComponent.lastUtilityDecision`
   - `registerInvestigationEventExtractor` custom event type + faction/opinion-filtered `PendingKnowledgePropagation`
5. **`tests/world/m219b_track_e_physics_macro_persistence_importers.test.ts`** *(Task 219.6c–d — 10 gaps)*:
   - Cross-area `placeAnchorsByArea` cache reuse across area transitions
   - Cached area exposure index hit + automatic invalidation on `mutateMapTile`
   - 3D multi-Z `propagateSoundField` (sound crossing Z floors with attenuation + 2D fast path) & tiered alertness decay
   - Per-zone `gravityMultiplier` (`0` zero-G hover, `0.5` low-G half fall damage, `2.0` high-G double fall damage)
   - Graded `evaluateStructuralLoad` (wood vs stone span, `strained` partial damage vs `collapsed`)
   - `validateMaterialPaletteParity` bidirectional & duplicate-detection checks
   - Infinite macro terrain sampling beyond finite continent bounds (distinct deterministic cells instead of repeated edge strip)
   - `evaluateSpawnDensityBudget`, `rebalanceAreaSpawnPopulation`, and direct `collectReservedTokensForArea` assertions
   - `loadImporterTranslationTable` JSON table loading & round-trip parsing for NetHack/Incursion
   - `PersistenceService` `visibilitychange` / `pagehide` immediate flush + non-Game modal save scheduling (while sandbox remains skipped)

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **P1 — `merge-console-gaps.ts` Behavior at Zero Open Console Gaps:**
   - *Risk:* Inspecting `scripts/merge-console-gaps.ts:159` showed `assertion(partitionFiles.length > 0, ...)` and line `176` writes `${jsonl}\n`. If all 118 Console gaps are closed (0 rows across partition files), `gaps-console.jsonl` must become empty (`''`, not `'\n'` which `readJsonLines` might parse oddly) while keeping partition files present (as empty valid `.jsonl` files) or cleanly handled.
   - *Resolution:* Keep the partition `.jsonl` files in `console-gaps/` empty (`0` bytes) and ensure `merge-console-gaps.ts` writes `''` when `merged.length === 0` so `bun scripts/merge-console-gaps.ts` and `bun run scripts/validate-audit-catalogue.ts` both exit `0` cleanly!
2. **P2 — `packWorldCoord` / `packWorldCoord3D` Guard vs. Existing Test Coordinates:**
   - *Risk:* Throwing `RangeError` inside `packWorldCoord` / `packWorldCoord3D` could break any existing test passing `Infinity`, `NaN`, or sentinel coordinates (`999999`) for negative-test bounds checks.
   - *Resolution:* Grep all existing tests for `packWorldCoord` / `packWorldCoord3D` before enabling the guard; ensure `isInMapBounds` / `getTileAt` return `false` / `undefined` cleanly for out-of-range coordinates *before* calling `packWorldCoord3D`, while direct calls to `packWorldCoord` / `packWorldCoord3D` enforce the exact bit-domain guard.
3. **P3 — `setTileIdAt` vs `mutateMapTile` Circular Import Prevention:**
   - *Risk:* `src/map/map_accessor.ts` is imported by `src/ai/flow_field.ts` and `src/systems/combat/friendly_fire.ts`. If `map_accessor.ts` directly imported `flow_field.ts` or `friendly_fire.ts`, it would create a circular dependency.
   - *Resolution:* Use a lightweight zero-dependency invalidation callback hook or epoch check (`registerMapMutationListener` in `src/map/map_invalidation.ts` or epoch-stamped `map.mapMutationEpoch` checked on cache read in `flow_field.ts`, `region_graph.ts`, and `friendly_fire.ts`!). Checking `map.mapMutationEpoch` on cache read **plus** explicit listener notification guarantees **zero circular imports** and **zero stale cache hits even if a caller mutates via `setTileIdAt` directly**!
4. **P4 — `DelayedDamageBufferComponent` Drain Ordering with D&D 3.5e Steely Resolve:**
   - *Risk:* D&D 3.5e Crusaders inspect `Steely Resolve` bonus (`+1` per `5` damage in pool) *during* their active turn and drain the pool at *turn end* (`runActorTurnEnd`). If Console's `runActorTurnEnd` drained *before* `ruleset.onActorTurnEnd` and a cartridge hook read the pool at turn end, it would see `0`; conversely if both drained, damage would double.
   - *Resolution:* Verified `dnd35e_lifecycle_adapter.ts:405-430`: `onDnD35eActorTurnEnd` does **nothing** except drain the buffer and run `processDnD35eDamage`. Moving that exact drain into Console `runActorTurnEnd` (calling `processDamageSystem` which delegates to `processDnD35eDamage`) and removing the duplicate call from `onDnD35eActorTurnEnd` preserves identical turn-end timing and Crusader mechanics with zero double-drain.
5. **P5 — Audit Catalogue Domain Ledger `readiness` Transitions When Removing Resolved `console:*` Gaps:**
   - *Risk:* `validate-audit-catalogue.ts` enforces strict invariants (`domain_entries.ts:213-235`):
     - `complete` rows with `readiness === 'console-primitive-missing'` MUST have non-empty `primitiveGapIds`.
     - Every ID in `primitiveGapIds` MUST exist in `gaps-console.jsonl` or `gaps-cartridge.jsonl`.
     - `reviewedRuntimeFingerprint` MUST match either `inventory.json.runtimeFingerprint` or a live `primitives-*.jsonl` `runtimeFingerprint`.
   - *Resolution:* Build a deterministic audit-sync pass in Phase 4 that updates `console-primitives/*.jsonl`, `console-gaps/*.jsonl`, merges via `merge-console-primitives.ts` & `merge-console-gaps.ts`, recomputes fingerprints via `recompute-primitive-fingerprints.ts`, strips closed `console:*` gap IDs from domain ledgers while transitioning `console-primitive-missing` rows cleanly (`cartridge:*` remaining -> `'cartridge-primitive-missing'`; none remaining -> `'verified-implemented'` if exact artifact else `'authorable-now'`), updates `GAP_BACKLOG.md` & `VALIDATION.md`, and verifies with `bun run scripts/validate-audit-catalogue.ts`.

---

## Phase 2 Implementation Plan Gate Checklist
- [x] **Re-Evaluate Generalizations Against Concrete Design** completed (7 primitives with interfaces, reuse contracts, and explicit non-goals).
- [x] **SPOC & Reuse Table** completed with Step 1 scheduling and Old-Brain Eviction map.
- [x] **Declarative Purity & Canonical Schema Audit** completed with canonical field names and zero uncached `.parse()` in hot loops.
- [x] **Cascading Effects & Dependency Check** verified against `.dependency-cruiser.cjs`, save compatibility, Cartridge parity, and editor/validator rules.
- [x] **Authentic Live-Pipeline Test Strategy** planned across 5 dedicated Milestone 219B test suites.
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (5 concrete traps & invariants identified and resolved).

**Status:** ✅ **Completed & Verified** (Milestone 219 Wave 219B — all `51 / 51` remaining Console gaps implemented; `118 / 118` Console gaps closed).

---

## Phase 3 & Phase 4 — Completion & Verification Audit
- [x] **Strict TypeScript & Hygiene:** Zero `any`, zero magic gameplay literals, explicit return types, `exactOptionalPropertyTypes` honored, exhaustive `switch` with `assertNever`, flat guard clauses, JSDoc on exports.
- [x] **Zero Content-ID Branching & Zero Parallel Pipelines:** All 12 new open registries resolve declaratively via `resolveMergedVocabulary`; material metalness/durability/structural-load/palette route through `material_registry.ts`; footprints/crossings route through `footprint_geometry.ts`; tile edits route through `mutateMapTile`; delayed damage turn-end drain consolidated into Console `runActorTurnEnd`.
- [x] **ECS Purity, Determinism & Hot-Loop Discipline:** Replaced process-global spatial counter with per-index deterministic epochs (`cloneSpatialIndex`), scoped `areaExposureIndexCache` by `WeakMap<spatialIndex>`, reset transient `placeAnchorEpochsByArea` on save serialization, and verified byte-identical seed determinism (`world_schedule_catchup_determinism.test.ts`).
- [x] **8-Stage Verification & Audit Catalogue Passed:** `bash ./verify.sh` passed all 8 stages (`tsc`, `format`, `lint`, `lint:arch` 0 violations across 745 modules / 6,766 deps, `lint:deadcode`, `bun test` 836 pass / 0 fail across 123 files, Vite `build`, `scripts/run-validator.ts` 5 campaigns 0 errors / 0 warnings, 738 SSOT files 100% coverage) and `bun run scripts/validate-audit-catalogue.ts` passed (`9,473` domain entries, `224` primitive families [`177` complete + `5` partial cartridge-blocked Console], `151` open Cartridge gaps, `0` open Console gaps, `0` `console-primitive-missing` rows, runtime fingerprint `368b9fca1f089bd0dfcb98dbc03d937e7a7eaebc3c2884f2cce2809b69255701`).
- [x] **Documentation & SSOT Sync:** Updated `docs/ssot/ssot_console.json`, regenerated `docs/SSOT_*.md` (`5,702` exports across `737` files), synced all audit `.jsonl` + `.md` files (`GAP_BACKLOG.md`, `VALIDATION.md`, `README.md`, `RULES_AND_PRIMITIVES.md`), and updated `docs/MILESTONES.md`, `docs/DECISIONS.md`, and `docs/ARCHITECTURE.md`.
