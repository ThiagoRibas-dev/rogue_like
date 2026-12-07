# Phase 1 — Research Notes: Milestone 219 Wave 219B (Remaining 51 Tier-1 Console Gaps)

*Target Milestone:* [`docs/MILESTONES.md`](MILESTONES.md#L2896-L2904) — Milestone 219 Wave 219B (`51` remaining of `118` Console gaps; Wave 219A landed `67/118` in commit `4e208e7b`)  
*Previous Wave Archive:* [`docs/archive/research_notes_m219a.md`](archive/research_notes_m219a.md) · [`docs/archive/implementation_plan_m219a.md`](archive/implementation_plan_m219a.md)  
*Authoritative Gap Source:* [`docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl`](dnd35e/corpus/catalogue/audit/gaps-console.jsonl)  
*Pass:* 1 (Problem Space, SPOC Discovery, Generalization Trade-Offs & Cascading Effects)

---

## 0. Scope Inventory — All `51` Remaining Wave 219B Gaps

Wave 219B closes all remaining Tier-1 Console gaps across three incomplete M219 tasks (spanning Batches 12.2, 14.1, 14.2–14.3, and 15):

1. **Task 219.2 — Remaining Declarative Actor, Survival, Material & World-Gen Schemas (`14` gaps · Batch 12.2):**
   - `console:declarative-anatomy-body-plan-schema`
   - `console:declarative-slot-alias-and-hand-requirement-registry`
   - `console:declarative-hunger-thresholds`
   - `console:declarative-need-recovery-drivers`
   - `console:declarative-rest-blocking-conditions`
   - `console:camp-watch-ambush-configuration`
   - `console:declarative-corpse-yield-and-decay-configuration`
   - `console:declarative-language-knowledge-metadata`
   - `console:declarative-schedule-activity-kinds`
   - `console:declarative-utility-consideration-inputs`
   - `console:generation-stage-contract`
   - `console:material-driven-durability-configuration`
   - `console:religion-material-affinity-rule-declarativization`
   - `console:resource-pool-declarative-schema-and-refresh-routing`

2. **Task 219.5 — Spatial Indexing, Non-Rectangular Geometry, Crossings & Cost-Aware Pathfinding (`12` gaps · Batch 14.1):**
   - `console:spatial-index-epoch-versioning`
   - `console:spatial-index-target-query`
   - `console:tile-mutation-invalidation-spoc`
   - `console:non-rectangular-footprint-geometry`
   - `console:multi-tile-crossing-geometry`
   - `console:crossing-chain-connectivity-validation`
   - `console:cumulative-terrain-cost-accumulator`
   - `console:traversal-cost-weighted-region-graph`
   - `console:movement-mode-aware-flow-fields`
   - `console:pathfinding-cost-and-smoothing`
   - `console:full-path-planning-api`
   - `console:coordinate-range-guard`

3. **Task 219.6 — Turn-Window Invariants, Status Semantics, Open AI/Psychology, 3D Physics, Macro Terrain & Persistence/Importers (`25` gaps · Batches 14.2–14.3 & 15):**
   - **Turn Window & Cadence (`4`):** `console:turn-window-ordering-invariants`, `console:delayed-damage-buffer-turn-end-wiring`, `console:cache-invalidation-on-bulk-advance`, `console:data-driven-cadence-intervals`
   - **Status & Condition Semantics (`4`):** `console:status-effect-expiry-history`, `console:status-secondary-stage-console-default-resolver`, `console:status-suspension-protocol-key-registry`, `console:condition-flag-semantics-registry`
   - **Equipment Overlays, Inventory Overflow & Item Targeting (`3`):** `console:slot-suppression-overlay-ownership-registry`, `console:inventory-overflow-reporting`, `console:item-effect-targeting-spoc-unification`
   - **AI, Mental Breaks & Investigation (`4`):** `console:open-ai-behavior-registry`, `console:open-mental-break-kind-registry`, `console:persisted-utility-decision-trace`, `console:investigation-event-type-extension`
   - **Caches, Multi-Z Acoustics, Gravity & Structural Load (`5`):** `console:cross-area-place-anchor-cache`, `console:cached-area-exposure-index`, `console:multi-z-acoustic-propagation`, `console:per-zone-gravity-layer`, `console:structural-load-model`
   - **Palette, Infinite Macro Terrain & Spawn Budgeting (`3`):** `console:material-palette-bidirectional-parity`, `console:infinite-macro-terrain-sampling`, `console:spawn-density-budget-rebalancing`
   - **Batch 15 Tooling & Lifecycle (`2`):** `console:importer-translation-table-declarativization`, `console:persistence-flush-on-visibility-change`

---

## 1. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **11 Closed Vocabularies / Tables** (anatomy plans, slot aliases, overlay lock prefixes, need recovery drivers, schedule activities, utility inputs, condition flags, AI behaviors, mental break/inspiration kinds, languages, repair tools) | Reuse **`resolveMergedVocabulary<T>`** (`src/utils/vocabulary_registry.ts`) + lightweight runtime handler registries for executable behaviors/considerations | Prevents authoring 11 incompatible merge engines; guarantees uniform precedence (`Console defaults < Cartridge hooks < Campaign JSON`), identical editor dropdown derivation, and zero closed union edits for new mods. | Do **not** merge runtime callback functions inside serializable JSON registries. Keep JSON definitions purely declarative (`evaluatorKind`, parameters, tags) and map behavior/consideration handler functions via separate typed runtime maps. | **Generalize (Reuse Wave 219A primitive)** |
| **Material Properties Across 3 Systems** (`durability.system.ts`, `religion.system.ts` `NON_METAL_SPECIAL_MATERIALS`, `structural_support.ts`, `material_palette.ts`) | Extend canonical **`MaterialDefinitionSchema`** (`campaign.rules.materials`) with `isMetal`, `durability` overrides, `repairToolTags`, and `structuralLoadCapacity` / `maxSpanTiles` | Eliminates hardcoded `NON_METAL_SPECIAL_MATERIALS = new Set(['darkwood', 'dragonhide'])`, flat `DEFAULT_DURABILITY_CONFIG`, and binary stone-only structural spans in one schema; directly unlocks D&D 3.5e special materials and custom campaign alloys. | Do **not** bake D&D 3.5e hardness/DR bypass tables into Tier-1 `MaterialDefinitionSchema`; keep Console material properties limited to generic durability multipliers, `isMetal` predicate, repair tool tags, and structural span/load tiers. | **Generalize (Unify on `MaterialDefinitionSchema`)** |
| **Map Mutation, Spatial Occupancy & Cache Invalidation** (`setTileIdAt`, `ecs_spatial.ts`, `region_graph.ts`, `flow_field.ts`, `friendly_fire.ts`, `world_time_skip.ts`) | **Tile-Mutation Invalidation SPOC** (`mutateMapTile` + monotonic `mapMutationEpoch` / `spatialIndexEpoch`) + **Bulk-Advance Cache Invalidation SPOC** (`invalidateDerivedWorldCaches`) | Today `setTileIdAt` mutates chunk SoA planes in place and returns the same `GameMap` reference, silently leaving `flowFieldCache`, `regionGraph`, and exposure indices stale. One epoch-stamped mutation SPOC eliminates stale-cache drift across 6+ callers (`structural_support`, `movement`, `fluid_physics`, `temperature_physics`, `site_materializer`, `construction`). | Do **not** serialize transient caches (`flowFieldCache`, `regionGraph`, `exposureIndex`, `spatialIndexEpoch`) into save JSON; keep them strictly derived/ephemeral per runtime session and re-seeded cleanly on load. | **Generalize (Create unified invalidation SPOCs)** |
| **Non-Rectangular Footprints, Multi-Tile Crossings & Cost-Aware Pathfinding** (`movement_footprint.ts`, `crossing.system.ts`, `region_graph.ts`, `flow_field.ts`, `pathfinding_hpa.ts`) | **Cell-Offset Footprint Contract** (`footprintCells?: ReadonlyArray<VoxelOffset>`), **Span-Aware Crossing Geometry** (`spanCells`), **Traversal Cost Accumulator** (`accumulateRouteTerrainCost`), and **Full Path Planning API** (`planPath3D` returning `{ pathId, steps, totalCost, smoothed }`) | Unifies L-shaped/custom creature footprints, multi-tile bridges/rope spans, chain connectivity checks, mode-aware flow fields (walk/fly/swim/climb/burrow), and cost-budgeted path previews under one geometry & cost math pipeline. | Keep the fast-path `1×1×1` single-cell case zero-allocation (no array churn for standard Medium actors). Do **not** replace `computeHpaStepForActor` with a slow global A* on streaming worlds; keep bounded HPA* + Dial's bucket Dijkstra with mode-keyed LRU caching. | **Generalize (Fast-path preserved)** |
| **Console Turn-Window, Delayed Damage Drain & Resource Pool Refresh** (`lifecycle.system.ts`, `delayed_damage.system.ts`, `ecs_lifecycle.ts`, `world_time_skip.ts`) | Console-owned **Turn-Window Ordering Contract** (including turn-end `drainDelayedDamageBufferAtTurnEnd` with provenance, default Console energy/affordability fallbacks, and `refreshResourcePools` wired into bulk rest/time-skip) | Evicts duplicate Steely Resolve drain in `dnd35e_lifecycle_adapter.ts` (`onDnD35eActorTurnEnd` currently exists *only* to drain the Console buffer!), makes Console-only builds self-sufficient, and guarantees namespaced pool keys (`actor:*` vs `item:*`). | Do **not** pull D&D 3.5e action-economy (Standard/Move/Swift) math into Console; Console provides clean default fallbacks when a cartridge omits `resolveActionEnergyCost` / `evaluateActorIntentAffordability`, while preserving cartridge authority when registered. | **Generalize (Evict Cartridge duplicate)** |
| **Per-Zone Gravity & Multi-Z Acoustics** (`gravity.system.ts`, `sound.system.ts`) | Reuse existing **Spatial Zone / Field Layer** (`ZoneComponent` / `AreaDefinition` gravity modifier + 3D `(x,y,z)` attenuation flood fill in `propagateSoundField`) | Lets low-gravity/high-gravity/zero-G zones and multi-story acoustic propagation work purely from map/zone data rather than global constants or 2D-only flood fills. | Keep 2D single-Z maps on a fast `z = 0` path (`!isMultiZMap(state.map)` skips vertical neighbors) and preserve existing `"x,y"` key compatibility where callers expect `z = 0` lookups while supporting 3D `(x,y,z)` keys. | **Generalize (Preserve 2D fast path)** |
| **Dataset Importer Translation Tables** (`scripts/data_importers/constants.ts`) | External JSON translation tables (`scripts/data_importers/tables/*.json`) loaded via a small Zod-validated loader helper | Decouples NetHack/Incursion color, glyph, material, and flag mappings from TypeScript source so adding a third roguelike dataset requires only JSON data. | Scope strictly to `scripts/data_importers/`; do **not** bundle importer JSON tables into the runtime Vite browser build (`src/`). | **Generalize (Build-script scoped)** |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Current Call Sites Found in Audit | Fragmentation / Gap Identified | Canonical SPOC Strategy |
| :--- | :--- | :--- | :--- |
| **Tile Mutation & Cache Invalidation** | `src/map/map_accessor.ts#setTileIdAt` called directly in `structural_support.ts:115`, `movement.system.ts:294`, `fluid_physics.ts:166`, `temperature_physics.ts:226`, `site_materializer.ts:751,806`, `construction.system.ts` | In-place chunk SoA mutation returns identical `GameMap` ref; callers inconsistently toggle `fovNeedsUpdate` and never invalidate `flowFieldCache`, `regionGraph`, or exposure caches. | Create `mutateMapTile(state, x, y, tileId, z)` SPOC that delegates to `setTileIdAt`, bumps `mapMutationEpoch`, marks `fovNeedsUpdate`, and invalidates region-graph, flow-field, and exposure caches in one call. |
| **Delayed Damage Buffer Turn-End Drain** | `src/systems/delayed_damage.system.ts#drainDelayedDamageBufferAtTurnEnd` called ONLY in `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts:406` (zero Console callers!) | Console owns `DelayedDamageBufferComponent` and calls `markDelayedBufferTurnStart` in `lifecycle.system.ts:52`, but turn-end drain lives only in D&D 3.5e cartridge and emits no `InteractionChain`. | Move turn-end drain + provenance-tagged unbuffered damage emission into Console `runActorTurnEnd` (`lifecycle.system.ts`) and evict duplicate drain from `onDnD35eActorTurnEnd`. |
| **Equipment Slots, Aliases, Hands & Overlay Locks** | `src/systems/inventory/equipment_slots.ts:113-186`, `src/systems/inventory.system.ts:93`, `src/core/ecs/ecs_spawner_equipment.ts:86`, `src/rulesets/dnd35e/magic/incarnum.ts:342`, `src/rulesets/dnd35e/companions.ts:762,841` | 5 hardcoded body plans; inline alias branches (`back`/`shoulders`, `torso`/`body`, `hand`/`held`) duplicated between `findMatchingSlotsForRequestedType` & `hasLockedSlotForRequestedType`; `evaluateInventoryCapacity` checks `slot.suppressed === true` but misses `slot.lockedByOverlayId !== undefined`; no overlay prefix registry. | Consolidate onto declarative `anatomyBodyPlans`, `slotAliases`, and `slotOverlayPrefixes` registries + single `isEquipmentSlotBlocked(slot)` check in `evaluateInventoryCapacity` and `resolveSlotCandidates`. |
| **Item-Effect Spatial Targeting** | `src/systems/effects/spatial_effects.ts#resolveDamageNearestEffect` & `resolveDamageAreaEffect` vs `matchesTargetFilters` | Both spatial item-effect resolvers run inline `state.entities` scans and ad-hoc tag checks instead of calling `matchesTargetFilters` (and spatial-index range lookup). | Route both resolvers through canonical `matchesTargetFilters` + spatial-index neighborhood query. |
| **Condition Flags (`skipTurn` / `cannotAct`)** | `src/systems/status-effect.system.ts:409-425` (`skipTurn`) + 4+ scheduler/combat/input call sites checking boolean flags independently | Two ad-hoc booleans instead of a declarative `ConditionFlagDefinition` registry; Console-only builds leave `replaceExisting`, `breakOnHitSourceEntityId`, `modalRequiredStanceTag`, `secondarySaveDc`, and `resistedByStatusIds` inert. | Add canonical `resolveConditionFlagSemantics` registry, `StatusEffectsComponent.expiredHistory` (bounded ring buffer), protocol-keyed suspension prefix (`PROTOCOL_KEY`), `unsuspendable` flag, and Console default secondary-stage save/dice resolver. |
| **AI Target Selection & Spatial Queries** | `src/ai/companion_targeting.ts#resolveAITarget` (`src/ai/hunt.behavior.ts`, `ranged.behavior.ts`, `spell.behavior.ts`) | Scans every entity in `state.entities` linearly using 2D Chebyshev distance only (ignoring Z and threat weighting). | Add `queryEntitiesInRadius(state, x, y, z, radius)` on `ecs_spatial.ts` (with epoch counter + coarse chunk/region bucket index) and route `resolveAITarget` through it with 3D Z-weighted distance & threat scoring. |
| **Material Metalness & Durability Rules** | `src/systems/religion.system.ts:772` (`NON_METAL_SPECIAL_MATERIALS`), `src/systems/durability.system.ts:163` (`DEFAULT_DURABILITY_CONFIG`), `src/map/structural_support.ts` | Three separate systems duplicate/hardcode material traits instead of querying `campaign.rules.materials`. | Route metalness check in `religion.system.ts`, per-material durability & repair-tool lookup in `durability.system.ts`, and span/load strength in `structural_support.ts` through one `resolveMaterialDefinition(state, materialId)` SPOC. |
| **Place Anchors & Bulk Time Cache Invalidation** | `src/systems/schedule.system.ts:224,323,394`, `src/systems/labor/job_blackboard.ts:16-50`, `src/systems/world_time_skip.ts:95` | Place anchors rebuild only for `state.currentAreaId`; `advanceLocalElapsedTimeByTurns` / `advanceWorldTimeBulk` never invalidates FOV/social/exposure caches or refreshes `ResourcePoolComponent` (`rest_8h` / `daily`). | Preserve per-area `placeAnchors` cache across area transitions (supporting cross-area schedule queries without full rebuild) and add `invalidateDerivedWorldCaches(state)` + Console `refreshResourcePools` hooks in `world_time_skip.ts`. |
| **Cadence Intervals & Drama Budget** | `src/core/simulation_cadence.ts:16-25,63-105` & `src/systems/world_time_skip.ts:8-18` | Both files independently import hardcoded constants (`LOCAL_NARRATIVE_TICK_INTERVAL`, `NEMESIS_EVALUATION_INTERVAL`, `RIVALRY_EVALUATION_INTERVAL`, `WORLD_EVENT_TICK_INTERVAL`, `DRAMA_BUDGET_REGEN_PER_TURN`, `MAX_GLOBAL_DRAMA_BUDGET`). | Create one `resolveSimulationCadenceConfig(state)` SPOC reading `campaign.rules.cadence` with constant defaults and route both `simulation_cadence.ts` and `world_time_skip.ts` through it. |

---

## 3. Three-Tier Placement & Declarative Purity Check ("New Content Mod" Litmus Test)

- **Tier 1 — Core Console (`src/core/`, `src/map/`, `src/ai/`, `src/systems/`, `src/types/`, `src/utils/`):**
  - Owns all 51 Wave 219B primitives: open schemas/vocabularies, spatial index epoching & radius queries, tile-mutation invalidation SPOC, non-rectangular footprints, multi-tile crossings, weighted region graphs, mode-aware flow fields, full path planner, 3D acoustic propagation, per-zone gravity, graded structural load, coordinate bounds guard, Console turn-window invariants, status expiry history/suspension/secondary-stage defaults, open AI/mental-break/investigation hooks, infinite macro terrain sampling, spawn density budgets, and visibility-change persistence flush.
- **Tier 2 — Ruleset Cartridge (`src/rulesets/dnd35e/`, `src/rulesets/classic/`):**
  - Thin integration updates only where Console now owns a canonical law:
    - Remove duplicate `drainDelayedDamageBufferAtTurnEnd` call from `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts` (preserving exact Steely Resolve behavior & combat log flavor via Console's delayed drain + optional label/hook).
    - Register D&D 3.5e special material properties (e.g., `darkwood`, `dragonhide` `isMetal: false`) declaratively rather than via Console `NON_METAL_SPECIAL_MATERIALS`.
    - Wire D&D 3.5e optional overrides cleanly (e.g., `resolveStatusSecondaryStage`, `resolveItemHandRequirement`) without duplicating Console fallbacks.
- **Tier 3 — System & Campaign Content (`public/data/campaigns/default/`, `scripts/data_importers/tables/*.json`):**
  - All new campaign rules/registries (`anatomyBodyPlans`, `slotAliases`, `slotOverlayPrefixes`, `hunger`, `needRecoveryDrivers`, `rest`, `campWatch`, `corpse`, `languages`, `scheduleActivityKinds`, `utilityConsiderations`, `generationStageConfig`, `materials`, `resourcePools`, `cadence`, `conditionFlags`, `aiBehaviors`, `mentalBreakKinds`, `spawnBudgets`) are optional in Zod schemas with lossless Console defaults, so all 5 existing campaigns validate with 0 regressions while `default` / test campaigns exercise custom entries purely in JSON.

**Litmus Test Result:** *"If a campaign author adds a 6-armed insectoid body plan, a new non-metal chitin material with custom repair tools and structural span, a custom hunger metabolism curve, a custom schedule activity, a custom mental break kind, a new AI behavior/consideration, a custom language, or a new dataset importer mapping tomorrow, would they have to edit a `.ts` file?"*  
**Answer:** **No** — every single one becomes JSON-authorable (with optional runtime handler registration only for genuinely novel imperative AI behavior executors).

---

## 4. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned Change Cluster | Upstream Impact (Callers / Inputs / Authors) | Downstream Impact (Renderers / Validators / Saves) | Lateral Impact (Sibling Campaigns / Tests / Docs / SSOT) |
| :--- | :--- | :--- | :--- |
| **Anatomy, Slot Aliases, Hand & Overlay Ownership Registry** | `ecs_spawner_equipment.ts`, `companions.ts`, `incarnum.ts`, `equipment_slots.ts`, `inventory.system.ts` | `evaluateInventoryCapacity` now excludes `lockedByOverlayId` slots from `carryBonus` (fixes bug where locked slots still granted capacity); `UIInventoryModel` paper-doll projections keep exact slot IDs. | Existing D&D Incarnum chakra-bind & Wild Shape melding tests must stay 100% green; `campaign_validator.ts` validates custom `anatomyBodyPlans` & `slotAliases`. |
| **Tile-Mutation Invalidation SPOC + Spatial Index Epoch + Coordinate Guard** | `structural_support.ts`, `movement.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `site_materializer.ts`, `construction.system.ts`, `utils/grid.ts` | `flowFieldCache`, `regionGraph`, `friendly_fire` exposure cache, and `fovNeedsUpdate` automatically stay synchronized; `packWorldCoord` / `packWorldCoord3D` reject out-of-range coordinates cleanly instead of silently wrapping. | Check all existing tests calling `packWorldCoord` / `packWorldCoord3D` to confirm no test passes sentinel out-of-range ints (`> ±524,287` in 3D or `> ±33,554,431` in 2D). |
| **Weighted Region Graph, Mode-Aware Flow Fields & Full Path API** | `ai/*.behavior.ts`, `pathfinding_hpa.ts`, `flow_field.ts`, `region_graph.ts`, `crossing.system.ts` | Cache keys include movement mode signature & map mutation epoch so flyers/swimmers/walkers never poison each other's cached flow fields. | Watch benchmark performance across 802+ tests (`computeOrGetFlowField` LRU cap & 1×1 fast path must keep `./verify.sh` runtime flat). |
| **Console Turn-End Delayed Damage Drain & Resource Pool Refresh** | `lifecycle.system.ts`, `dnd35e_lifecycle_adapter.ts`, `world_time_skip.ts`, `rest.system.ts`, `ecs_lifecycle.ts` | Prevents double-draining Steely Resolve on D&D Crusaders; ensures bulk rest refreshes Console-declared `rest_8h`/`daily` pools; namespaced pool IDs must remain backward-compatible with existing un-prefixed D&D pool IDs (`lay_on_hands`, `turn_undead`). | `tome_of_battle_maneuvers.test.ts` and all D&D rest-recovery tests must pass unchanged. |
| **Status Expiry History, Secondary Stage Defaults & Suspension Keys** | `status-effect.system.ts`, `protocol_keys.constants.ts`, `combat.system.ts` (for `breakOnHitSourceEntityId`), `stance.system.ts` (for `modalRequiredStanceTag`) | `StatusEffectsComponent.expiredHistory` MUST be capped (e.g., max `20` entries) so long runs never bloat save files; suspension prefix moves to `CONSOLE_STATUS_KEY` while preserving compatibility with existing `suspend_status_tag:*` data. | Verify `save.ts` round-trips `expiredHistory` and `UtilityDecisionSnapshot` cleanly without violating save size budgets. |
| **Persisted `UtilityDecisionSnapshot` & Open AI/Mental-Break Registries** | `save.ts`, `ai.system.ts`, `thoughts.system.ts`, `campaign_validator.ts` | Currently `save.ts` explicitly strips `lastUtilityDecision` — persisting it (bounded to the single latest decision snapshot per AI actor) enables replay/inspection without unbounded history bloat. | Existing save round-trip & determinism tests must verify clean serialization/deserialization of `AIComponent.lastUtilityDecision`. |
| **Visibility-Change Persistence Flush & Importer JSON Tables** | `persistence_service.ts`, `session_controller.ts`, `scripts/data_importers/*` | Must guard `typeof document !== 'undefined'` / `typeof window !== 'undefined'` so Bun headless tests never crash; `scheduleDebouncedSave` must still respect `isSandbox === true` while allowing intentional modal/UI flush without losing edits. | Update `m219_track_e1_bootstrap_persistence_io.test.ts` and importer tests (`parse_nethack`, `parse_incursion`) cleanly. |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

1. **R1 — Avoiding Double-Drain on `DelayedDamageBufferComponent` Across Console + D&D 3.5e:**  
   *Finding:* `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts:405-430` currently implements `onDnD35eActorTurnEnd` solely to call `drainDelayedDamageBufferAtTurnEnd`, append a `DamageComponent` with `DND35E_MANEUVER_KEY.DamageTagDelayedDrain`, log a Steely Resolve message, and invoke `processDnD35eDamage`.  
   *Design Requirement:* Console `runActorTurnEnd` should become the single SPOC that drains `DelayedDamageBufferComponent`, attaches an `InteractionChain` (`sourceType: 'delayed_damage_buffer'`), appends `DamageComponent` with a canonical Console protocol key (`CONSOLE_DAMAGE_TAG.DelayedBufferDrain`), and runs `processDamageSystem` (which routes through `ruleset.processDamage` -> `processDnD35eDamage`!). Then `onDnD35eActorTurnEnd` no longer duplicates the drain, guaranteeing both Console-only and D&D 3.5e Crusaders execute the exact same single drain path.

2. **R2 — Backward Compatibility of `ResourcePoolComponent` Namespacing & `StatusEffectsComponent` Suspension Prefixes:**  
   *Finding:* Existing D&D 3.5e class/feat pools use flat keys (`turn_undead`, `lay_on_hands`, `smite_evil`) across dozens of tests and JSON files, and existing status wards use `suspend_status_tag:<tag>`.  
   *Design Requirement:* Introduce canonical namespace helpers (`formatActorResourcePoolKey`, `formatItemResourcePoolKey` — e.g. `actor:<id>` / `item:<entityId>:<id>`) and `CONSOLE_STATUS_KEY.SuspendPrefix` in `protocol_keys.constants.ts` with non-breaking resolution for bare actor pool keys (so existing D&D 3.5e pools work identically while item-scoped pools never collide with actor pools). For suspension matching, enforce canonical strict matching (`exact` or explicitly declared `tag:`/`effect:` namespace via protocol key helpers) and support `unsuspendable: true` on `StatusEffectDefinitionSchema`.

3. **R3 — Save-File Size & Determinism Budget for `expiredHistory`, `lastUtilityDecision`, and `placeAnchors`:**  
   *Finding:* Three Wave 219B gaps add or retain data in `GameState` (`StatusEffectsComponent.expiredHistory`, `AIComponent.lastUtilityDecision`, cross-area `colonyState.placeAnchors`).  
   *Design Requirement:* Bound `expiredHistory` to a fixed FIFO ring cap (`MAX_EXPIRED_STATUS_HISTORY = 20`), persist only the single most recent `lastUtilityDecision` snapshot per actor (already compact JSON), and keep cross-area `placeAnchors` pruned on area deletion while preserving `collectColonyStateRefs` coverage. Never persist transient spatial/flow/region/exposure caches in saves.

4. **R4 — Performance Guard for Spatial Index, Weighted Region Graph, Mode-Aware Flow Fields & 3D Acoustics:**  
   *Finding:* `verify.sh` currently runs 802 tests in ~41s. Naively rebuilding weighted region graphs or scanning 3D radii per AI tick could regress turn latency or test time.  
   *Design Requirement:*
   - Keep `ecs_spatial.ts` exact-key `Map<string, ReadonlyArray<EntityId>>` intact alongside a lightweight `WeakMap` coarse spatial-chunk bucket index (rebuilt lazily per `spatialIndex` identity) + monotonic `spatialEpoch` counter, so `getEntitiesAtPosition` stays O(1) while `queryEntitiesInRadius` is O(nearby buckets) instead of O(`state.entities.length`).
   - Cache `FlowField3D` keyed by `(areaId, goalX, goalY, goalZ, radius, movementModeKey, mapMutationEpoch)` with LRU eviction.
   - Short-circuit 3D vertical neighbors in `propagateSoundField` and `computeOrGetFlowField` whenever `!isMultiZMap(state.map)`.

5. **R5 — Execution Cadence & Audit Catalogue Synchronization (`51` Gaps Scope Strategy):**  
   *Finding:* `51` gaps is substantial (~35–45 touched modules + comprehensive live-pipeline tests). Splitting Wave 219B into **two cohesive sub-waves** keeps each Phase 2 Plan, implementation diff, and Phase 4 Audit sharp and reviewable:
   - **Sub-Wave 219B-1 (`26` gaps):** **Task 219.2** (`14` declarative config/schema gaps) + **Task 219.5** (`12` spatial index, geometry, crossings & cost-aware pathfinding gaps).
   - **Sub-Wave 219B-2 (`25` gaps):** **Task 219.6** (`23` lifecycle/status/AI/physics/macro gaps + `2` Batch 15 importer/persistence gaps) + final **M219 Audit Catalogue Sync** (`docs/dnd35e/corpus/catalogue/audit/` updating all `118/118` closed Console gaps so `GAP_BACKLOG.md` drops cleanly to only Cartridge gaps for M220!).

---

## Phase 1 Research Gate Checklist
- [x] **Console Generalization & Anti-Silo Trade-Off Check** completed (7 architectural trade-off verdicts with explicit boundaries).
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** completed across live codebase files and call sites.
- [x] **Three-Tier & Declarative Purity Check** completed and passed the "New Content Mod" Litmus Test across all 51 gaps.
- [x] **Cascading Effects Matrix (`Upstream / Downstream / Lateral`)** mapped across all change clusters.
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (5 concrete risks & architectural invariants investigated and answered).

**Status:** Awaiting User confirmation of Phase 1 Research (and preference on **2 sub-waves `219B-1` + `219B-2`** vs. **1 single Wave 219B pass**, plus **audit catalogue JSONL sync timing**) before proceeding to Phase 2 (`docs/implementation_plan.md`).
