# Phase 2 Implementation Plan — Milestone 215: Deterministic Cohort Promote/Demote Bridge (`population_bridge.ts`) & Classic Showcase (`shroudgarde`)

*Status: Phase 2 Implementation Plan (Awaiting Explicit User Approval Before Coding)*  
*Reference Milestone:* [`docs/MILESTONES.md`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/docs/MILESTONES.md#L2862-L2865) — Phase 59, Milestone 215  
*Confirmed Research:* [`docs/research_notes.md`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/docs/research_notes.md)

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

Re-testing each confirmed Phase 1 generalization against concrete schemas, component contracts, and hot-loop boundaries:

1. **Cohort Promote / Demote Bridge (`CohortOriginComponent` + `DemotedIndividualDelta` + `src/systems/macro/population_bridge.ts`)**
   - **Still Right at Code Level:** Placing `CohortOriginComponent` on Tier 1 `actor_components.types.ts` and `DemotedIndividualDelta` on `MacroSiteRecord` gives both Classic and D&D 3.5e (including Phase 61's flagship living-world continent) an identical Ring-2 $\leftrightarrow$ Ring-1 bridge with zero ruleset branching.
   - **Reuse Contract:** `population_bridge.ts` owns all promotions, demotions, permanent death syncing, save delta pruning, and resident materialization for both streaming chunks and finite areas.
   - **Explicit Non-Goals:** `DemotedIndividualDelta` will **never** store `InventoryComponent`, `EquipmentComponent`, `RulesetDataComponent`, or full `SocialGraphComponent` edges; per-site history is strictly bounded by `MAX_DEMOTED_DELTAS_PER_SITE` (`32`).

2. **Demotion Significance Gate (`evaluateDemotionEligibility` + `DemotionBlockReason`)**
   - **Still Right at Code Level:** Pure evaluation of generic ECS primitives (`Player`, `Persistent`, `ControllerLink`, `Nemesis`, household membership via `getActorHousehold`, active quest participation, and `getSocialBonds` with the player) guarantees high-significance NPCs keep their exact `EntityId` inside `persistentEntities` / `evictedChunkEntities` across any ruleset.
   - **Reuse Contract:** Single gate invoked by both `chunk_streaming.ts` and `map.system.ts`.
   - **Explicit Non-Goals:** Never branch on `rulesetId` or hardcoded template IDs inside `evaluateDemotionEligibility`.

3. **Declarative Cohort Template Selection (`resolveTemplateForCohort`)**
   - **Still Right at Code Level:** Adding optional `cohortTemplateByOccupation` and `fallbackTemplateId` to `DemographicProfileDefinitionSchema`, backed by metadata matching on `EntityTemplate.occupationId` / `tags` / `faction`, eliminates hardcoded villager/farmer template IDs in `.ts`.
   - **Reuse Contract:** All campaign-authored or ruleset-authored `DemographicProfileDefinition`s and mods reuse this lookup automatically.
   - **Explicit Non-Goals:** Do not introduce a separate NPC blueprint generator schema duplicating `EntityTemplate`.

4. **Campaign Feature Flags (`CampaignManifestFeaturesSchema` + `CampaignFeatureFlag`)**
   - **Still Right at Code Level:** Optional `features` (`lifeSim?`, `schedules?`, `ecology?`) on `CampaignManifestSchema` and `CampaignRegistryEntrySchema` project coarse capability badges directly into `<CampaignSelectModal />` without pre-fetching `rules.json`.
   - **Reuse Contract:** Used by built-in `public/data/campaigns.json`, `listInstalledCampaigns()`, `createBlankSlateCampaign()`, and `<CampaignSelectModal />`.
   - **Explicit Non-Goals:** Never duplicate numeric tuning (`daysPerYear`, `intimacyMode`, `wildEcologyRules`) in `manifest.json`.

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Cohort Promote / Demote / Death Sync** | **Create** `src/systems/macro/population_bridge.ts` (`promoteCohortMemberToEntity`, `demoteEntityToCohort`, `demoteEligibleCohortEntities`, `evaluateDemotionEligibility`, `recordCohortMemberDeath`, `materializeSiteCohortResidents`, `pruneDemotedDeltasOnSave`, `collectDemotedDeltaEntityIds`) | `site_materializer.ts`, `chunk_streaming.ts`, `map.system.ts`, `death.system.ts`, `save.ts` | Ad-hoc villager spawning, duplicated eviction significance checks, leaked `promotedIndices` on death |
| **Deterministic Actor Preferences** | **Reuse** `generateActorPreferences` (`src/systems/psychology/preferences.system.ts`) | `population_bridge.ts` (`seed: "${worldSeed}:${cohortId}:${memberIndex}"`) | Re-implementing 3-layer species/culture/individual preference draws |
| **Deterministic LifeCycle Hydration** | **Reuse** `createLifeCycleComponentForActor` (`src/systems/lifecycle/age_stage.system.ts`) | `population_bridge.ts` (anchored deterministic `birthTurn`, `genderId`, `lifespanDaysOverride`) | Drifting `getCurrentSeed()` / `state.globalTurn` age snapshots across re-promotion |
| **Labor & Schedule Hydration** | **Reuse** `buildInitialLaborProfile` (`job_registry.ts`), `bindActorSchedulePlaces` (`schedule.system.ts`), `applyAnalyticalActorCatchUp` (`chunk_catchup.ts`) | `population_bridge.ts` | Inline `LaborProfileComponent` or unanchored `ScheduleComponent` |
| **Significance Gate Queries** | **Reuse** `getActorHousehold` (`household.system.ts`), `getSocialBonds` (`social_graph.system.ts`), `isPlayerEntity` (`ecs_core.ts`) | `evaluateDemotionEligibility` | Scanning raw arrays or duplicating bond/household checks |
| **Entity Cleanup on Demotion** | **Reuse** `releaseAllWorkerReservations` (`job_blackboard.ts`), `pruneDeadActorFromColonyRoles` (`settlement.system.ts`), `removeEntity` (`ecs_core.ts`), `removeActor` (`scheduler.ts`) | `demoteEntityToCohort` | Leaked orphan unpositioned items, dangling blackboard reservations, or stale scheduler IDs |
| **Demographics Arithmetic** | **Reuse** `summarizeCohortsPopulation`, `selectSettlementCategoryForPopulation` (`macro_demographics.ts`) | `population_bridge.ts` | Desynchronized `site.population` / `adultPopulation` / `settlementCategoryId` |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Selecting Template for Cohort Occupation** | `if (occupationId === 'farmer') return 'villager'` | `DemographicProfileDefinition.cohortTemplateByOccupation?.[occId]` $\rightarrow$ `fallbackTemplateId` $\rightarrow$ `EntityTemplate` matching `occupationId`, `tags`, `faction` | **Yes** (new occupations/templates work with zero `.ts` edits) |
| **Blocking Demotion of Important NPCs** | Hardcoded list of named town NPCs or template IDs | Live component & relation gate (`DemotionBlockReason` over `Player`, `Persistent`, `ControllerLink`, `Nemesis`, `Household`, active `QuestLog`, player `SocialGraph` bonds) | **Yes** |
| **Campaign Feature Capability Badges** | `if (campaign.id === 'shroudgarde')` in UI | `CampaignManifestFeaturesSchema` (`lifeSim`, `schedules`, `ecology`) projected via `CampaignFeatureFlag` & `CAMPAIGN_FEATURE_LABELS` | **Yes** (`.zip` mods set `manifest.features` in JSON) |
| **Hot-Loop Schema Validation** | Parsing `DemographicProfileDefinitionSchema` during chunk stream | Validate strictly at campaign load / validator boundaries; runtime reads typed plain DTOs | **Yes** (`0` uncached Zod `.parse()` calls in turn/render/stream loops) |

---

## 4. Concrete Implementation Blueprint (Steps 1–8)

### Step 1 — Enums & Named Constants (`src/constants/macro_world.constants.ts`)

Add the following exports to [`src/constants/macro_world.constants.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/constants/macro_world.constants.ts):

```ts
/** Canonical blocking reasons preventing an active promoted cohort NPC from being demoted. */
export enum DemotionBlockReason {
  Player = 'player',
  Persistent = 'persistent',
  ControlledCompanion = 'controlled_companion',
  Nemesis = 'nemesis',
  PlayerHousehold = 'player_household',
  QuestParticipant = 'quest_participant',
  PlayerBonded = 'player_bonded',
  MissingCohortOrigin = 'missing_cohort_origin'
}

/** Coarse capability flags declared on `CampaignManifest.features` and `campaigns.json`. */
export enum CampaignFeatureFlag {
  LifeSim = 'lifeSim',
  Schedules = 'schedules',
  Ecology = 'ecology'
}

/** Human-readable UI labels for `CampaignFeatureFlag` badges. */
export const CAMPAIGN_FEATURE_LABELS: Readonly<Record<CampaignFeatureFlag, string>> = {
  [CampaignFeatureFlag.LifeSim]: 'Life-Sim',
  [CampaignFeatureFlag.Schedules]: 'Schedules',
  [CampaignFeatureFlag.Ecology]: 'Ecology'
};

/** Hard LRU cap on `MacroSiteRecord.demotedDeltas` per settlement for the 5 MB save budget. */
export const MAX_DEMOTED_DELTAS_PER_SITE = 32;

/** Maximum notable directed edges preserved on a compact `DemotedIndividualDelta`. */
export const DEMOTED_DELTA_MAX_NOTABLE_EDGES = 8;

/** Default maximum simultaneous promoted cohort residents materialized on an intact waking site. */
export const COHORT_RESIDENT_DEFAULT_CAP_PER_SITE = 6;

/** Significance weight contributed per historical scar when ranking `DemotedIndividualDelta` entries. */
export const COHORT_SIGNIFICANCE_SCAR_WEIGHT = 10;

/** Significance weight contributed per notable social bond edge when ranking `DemotedIndividualDelta` entries. */
export const COHORT_SIGNIFICANCE_EDGE_WEIGHT = 5;

/** Divisor converting absolute opinion magnitude into significance score points. */
export const COHORT_SIGNIFICANCE_OPINION_DIVISOR = 10;

/** Inclusive baseline facet score bounds synthesized for deterministic promoted cohort members. */
export const COHORT_FACET_DEFAULT_MIN = 25;
export const COHORT_FACET_DEFAULT_MAX = 75;

/** Search radius (tiles) around a waking site anchor when placing promoted cohort residents. */
export const COHORT_SPAWN_SEARCH_RADIUS = 6;
```

### Step 2 — Component, Macro Types, Schemas & Validator Parity

1. **[`src/types/components/actor_components.types.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/types/components/actor_components.types.ts):**
   ```ts
   /** Tracks provenance connecting a promoted Ring-1 NPC back to its Ring-2 settlement cohort (`M215`). */
   export interface CohortOriginComponent {
     readonly type: ComponentType.CohortOrigin;
     readonly siteId: string;
     readonly cohortId: string;
     readonly memberIndex: number;
     readonly significanceScore: number;
   }
   ```
2. **[`src/types/components.types.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/types/components.types.ts):**
   - Add `CohortOrigin = 'CohortOrigin'` to `ComponentType` enum and `CohortOriginComponent` to the `Component` union + re-exports.
3. **[`src/types/macro_world.types.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/types/macro_world.types.ts):**
   ```ts
   /** Compact directed social memory snapshot preserved across cohort demotion and re-promotion (`M215`). */
   export interface DemotedNotableEdge {
     readonly targetEntityId: EntityId;
     readonly opinionDelta: number;
     readonly bonds: ReadonlyArray<string>;
   }

   /** Compact Ring-2 delta retained for a demoted cohort NPC, LRU-capped per site (`M215`). */
   export interface DemotedIndividualDelta {
     readonly cohortId: string;
     readonly memberIndex: number;
     readonly name: string;
     readonly title?: string | undefined;
     readonly scars: ReadonlyArray<string>;
     readonly notableEdges: ReadonlyArray<DemotedNotableEdge>;
     readonly significanceScore: number;
     readonly lastDemotedTurn: number;
   }
   ```
   - Add `readonly demotedDeltas?: ReadonlyArray<DemotedIndividualDelta> | undefined;` to `MacroSiteRecord`.
4. **[`src/types/campaign/settlement_demographics.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/types/campaign/settlement_demographics.ts):**
   - Add optional `cohortTemplateByOccupation: z.record(z.string().min(1), z.string().min(1)).optional()` and `fallbackTemplateId: z.string().min(1).optional()` to `DemographicProfileDefinitionSchema`.
5. **[`src/types/campaign/meta.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/types/campaign/meta.ts):**
   - Add `CampaignManifestFeaturesSchema` with optional `lifeSim`, `schedules`, `ecology` booleans (`CampaignFeatureFlag` keys), and attach `features: CampaignManifestFeaturesSchema.optional()` to `CampaignManifestSchema` and `CampaignRegistryEntrySchema`.
6. **[`src/editor/campaign_validator.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/editor/campaign_validator.ts):**
   - Add `[ComponentType.CohortOrigin]: true` to `KNOWN_COMPONENT_TYPE_MAP` (`L84`).
   - Validate campaign-authored `cohortTemplateByOccupation` values and `fallbackTemplateId` against `campaign.entities` (severity `'error'`).

### Step 3 — Canonical Promote / Demote Bridge (`src/systems/macro/population_bridge.ts`)

Create [`src/systems/macro/population_bridge.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/systems/macro/population_bridge.ts) with clean helper decomposition and full JSDoc:

- **`evaluateDemotionEligibility(state, entityId)`**:
  - Checks in order:
    1. `getComponent(state, entityId, ComponentType.CohortOrigin)` missing $\rightarrow$ `MissingCohortOrigin`
    2. `isPlayerEntity(state, entityId)` $\rightarrow$ `Player`
    3. `getComponent(state, entityId, ComponentType.Persistent) !== undefined` $\rightarrow$ `Persistent`
    4. `getComponent(state, entityId, ComponentType.ControllerLink) !== undefined` $\rightarrow$ `ControlledCompanion`
    5. `getComponent(state, entityId, ComponentType.Nemesis) !== undefined` $\rightarrow$ `Nemesis`
    6. Player exists & `getActorHousehold(state, playerId)` contains `entityId` (in `memberEntityIds`, `headEntityId`, `designatedHeirId`, or `livestockEntityIds`) $\rightarrow$ `PlayerHousehold`
    7. Player `QuestLogComponent` active quest has objectives/target/giver referencing `templateId`, `entityId`, or actor tags $\rightarrow$ `QuestParticipant`
    8. `getSocialBonds(state, entityId, playerId).length > 0` or `getSocialBonds(state, playerId, entityId).length > 0` $\rightarrow$ `PlayerBonded`
  - Computes `significanceScore` from Chronicle `scars.length * COHORT_SIGNIFICANCE_SCAR_WEIGHT` + edge count * `COHORT_SIGNIFICANCE_EDGE_WEIGHT` + `floor(|opinion| / COHORT_SIGNIFICANCE_OPINION_DIVISOR)`.
- **`resolveTemplateForCohort(campaign, site, cohort)`**:
  - Precedence: `profile.cohortTemplateByOccupation?.[cohort.occupationId]` (if valid actor template in `campaign.entities`) $\rightarrow$ `profile.fallbackTemplateId` $\rightarrow$ first `EntityTemplate` with `isActor !== false && occupationId === cohort.occupationId` (preferring matching `faction === site.factionId`) $\rightarrow$ first `EntityTemplate` with `isActor !== false && (faction === site.factionId || attitude !== 'hostile')`.
- **`promoteCohortMemberToEntity(state, siteId, cohortId, spawnCoord, requestedIndex?)`**:
  1. Locates `site = state.macroWorld?.sites[siteId]` and `cohort = site.cohorts?.find((c) => c.id === cohortId)`. Resolves any matching `storedDelta` when `requestedIndex !== undefined`; aborts cleanly when neither unpromoted count (`cohort.count > 0`) nor `storedDelta` is available, or when `memberIndex` is already in `cohort.promotedIndices`.
  2. Picks lowest unused non-negative `memberIndex` (checking both `cohort.promotedIndices` and reserved `site.demotedDeltas` for `cohortId`, unless `requestedIndex` explicitly targets a stored `DemotedIndividualDelta`).
  3. Initializes isolated Mulberry32 PRNG via `createMacroRng(worldSeed, hashCohortSeed(cohortId, memberIndex))`.
  4. Spawns entity via `spawnEntity(nextState, templateId, spawnCoord.x, spawnCoord.y, undefined, undefined, spawnCoord.z ?? 0)` (invoking `activeRuleset.onEntitySpawned` + `syncActorSpatialFootprint`).
  5. Deterministically stamps `Identity`, `Preferences` (`generateActorPreferences` with `seed: "${worldSeed}:${cohortId}:${memberIndex}"`), `Memory` traits/facets (`personalityGeneration` or balanced deterministic facets), `LifeCycle` (`birthTurn = Math.round(-initialAgeDays * turnsPerDay)` so age is Turn-0-anchored and monotonic), `LaborProfile` (`buildInitialLaborProfile`), `Schedule` (`bindActorSchedulePlaces` from occupation's `defaultScheduleTemplateId`), and `CohortOriginComponent`.
  6. Overlays `storedDelta` (restores `Identity.name`/`title`, appends `Chronicle.scars`, applies `notableEdges` opinion/bonds toward live `targetEntityId`s, and removes that delta from `site.demotedDeltas`).
  7. Updates `cohort` (`count: storedDelta && cohort.count === 0 ? 0 : Math.max(0, cohort.count - 1)`, `promotedIndices: [...cohort.promotedIndices, memberIndex].sort((a, b) => a - b)`), syncs `site.population` / `adultPopulation` via `summarizeCohortsPopulation`, and runs `applyAnalyticalActorCatchUp(nextState, [entityId])`.
- **`demoteEntityToCohort(state, entityId)`**:
  1. Calls `evaluateDemotionEligibility(state, entityId)`. Returns `{ state, demoted: false, blockReason }` if blocked.
  2. Extracts `DemotedIndividualDelta` when actor has scars, non-zero `SocialGraph` opinion/bonds, or non-empty identity/title, and merges into `site.demotedDeltas` enforcing `MAX_DEMOTED_DELTAS_PER_SITE` (sorting descending by `(significanceScore, lastDemotedTurn)` and slicing to `32`).
  3. Removes `origin.memberIndex` from `cohort.promotedIndices`, increments `cohort.count` (or re-creates the cohort bucket if missing), and syncs `site.population` & `adultPopulation`.
  4. Cleans up `releaseAllWorkerReservations`, `pruneDeadActorFromColonyRoles`, unpositioned owned `Inventory`/`Shop` items, `removeEntity`, and `removeActor`.
- **`recordCohortMemberDeath(state, entityId)`**:
  - Reads `CohortOriginComponent`; removes `memberIndex` from `cohort.promotedIndices` **without** incrementing `cohort.count`; purges any stale `demotedDeltas` entry matching `(cohortId, memberIndex)`; recomputes `site.population`, `site.adultPopulation`, and `site.settlementCategoryId` via `summarizeCohortsPopulation` & `selectSettlementCategoryForPopulation`.
- **`materializeSiteCohortResidents(state, siteId, anchorCoord, maxResidents = COHORT_RESIDENT_DEFAULT_CAP_PER_SITE)`**:
  - Counts currently active `CohortOriginComponent` actors belonging to `siteId` in `state.entities`.
  - Computes `needed = maxResidents - activeCount`. If `needed <= 0`, returns `state` immediately (strictly idempotent).
  - First re-promotes up to `needed` `site.demotedDeltas` (ordered by `significanceScore` desc, then `lastDemotedTurn` desc) whose `memberIndex` is not already in `promotedIndices`, then promotes remaining slots from adult unpromoted `site.cohorts` proportionally on non-occupied walkable tiles within `COHORT_SPAWN_SEARCH_RADIUS`.
- **`pruneDemotedDeltasOnSave` & `collectDemotedDeltaEntityIds`**:
  - Filters out dead/unreachable `notableEdges[].targetEntityId` (except IDs present in `deceasedActors` / `reachableEntityIds`) and clamps `site.demotedDeltas` to `MAX_DEMOTED_DELTAS_PER_SITE`; feeds `computeSafeNextEntityId` in `save.ts`.

### Step 4 — Live Call Site Wiring

1. **[`src/systems/map/site_materializer.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/systems/map/site_materializer.ts):**
   - In `materializeMacroSitesForChunk`: when `site.status === MacroSiteStatusKind.Intact` (and outside the one-shot `if (!realized.has(stampKey))` guard), call `materializeSiteCohortResidents(nextState, site.id, { x: baseWx, y: baseWy, z: 0 })` and increment `materializedCount` if any resident was promoted.
   - In `materializeMacroSitesForArea`: for `site.status !== 'ruined' && site.status !== 'abandoned'`, call `materializeSiteCohortResidents(nextState, site.id, { x: cx, y: cy, z: 0 })` even when `!needsInitialStamp && pending.length === 0` so leaving & returning to a finite settlement re-promotes demoted residents.
2. **[`src/systems/map/chunk_streaming.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/systems/map/chunk_streaming.ts):**
   - In `updateStreamingWorldWindow`, immediately before `packOutOfWindowEntities(workingState, evictedKeys, ...)`, collect entity IDs whose position lies inside `evictedKeys` and carry `ComponentType.CohortOrigin`, and pass them to `demoteEligibleCohortEntities`. Eligible low-significance residents demote cleanly into Ring 2; significant/bonded residents fail the gate and stay in `evictedChunkEntities` with their exact `EntityId`.
3. **[`src/systems/map.system.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/systems/map.system.ts):**
   - In `processChangeAreaIntent`, immediately before partitioning `savedEntityIds` (`L115`), collect non-migrating entities carrying `ComponentType.CohortOrigin` and run `demoteEligibleCohortEntities`. Eligible villagers demote into Ring 2 instead of serializing into inactive `AreaData`; bonded/household/companion/quest residents stay serialized with full ECS fidelity.
4. **[`src/systems/death.system.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/systems/death.system.ts):**
   - In `processDeathSystem` right alongside `pruneDeadActorFromColonyRoles` / `pruneDeadActorFromHouseholds` (`L466`), call `nextState = recordCohortMemberDeath(nextState, entityId)`.
5. **[`src/core/save.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/core/save.ts):**
   - Wire `pruneDemotedDeltasOnSave` in `pruneOrphanEntities` and `collectDemotedDeltaEntityIds` in `computeSafeNextEntityId`. Keep `CURRENT_SAVE_SCHEMA_VERSION = 5` (all new fields optional).

### Step 5 — Campaign Manifest Flags & UI Projection

1. **[`public/data/campaigns.json`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/public/data/campaigns.json):** Add `"features": { "lifeSim": true, "schedules": true, "ecology": true }` to `"default"` and `"shroudgarde"`.
2. **[`src/core/campaign_store.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/core/campaign_store.ts):** Project `...(c.manifest.features !== undefined ? { features: c.manifest.features } : {})` in `listInstalledCampaigns` (`L125`).
3. **[`src/editor/blank_slate_campaign.ts`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/editor/blank_slate_campaign.ts):** Accept optional `features` in manifest builder / preserve clean optionality.
4. **[`src/rendering/ui/menus/CampaignSelectModal.tsx`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/src/rendering/ui/menus/CampaignSelectModal.tsx):** Render `Badge` chips for each `CampaignFeatureFlag` enabled on `selectedCampaign.features` using `CAMPAIGN_FEATURE_LABELS` (`Life-Sim`, `Schedules`, `Ecology`), and optional compact feature indicator pills on campaign list items.

### Step 6 — Classic Life-Sim Showcase (`shroudgarde`) & Smoke Fixtures (`default`)

1. **[`public/data/campaigns/shroudgarde/`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/public/data/campaigns/shroudgarde/):**
   - **`manifest.json`:** Add `"features": { "lifeSim": true, "schedules": true, "ecology": true }`.
   - **`rules.json`:** Add `worldClock` (Dawn/Day/Dusk/Night diurnal phases matching existing `schedules.json`), `macroWorld` (`enabled: true`, `worldWidth: 24`, `worldHeight: 24`, `historyYears: 80`, `siteCount: 8`, `areaSiteBindings: { "shroudgarde_courtyard": "site_0", "orlane_east": "site_1" }`, `defaultDemographicProfileId: "shroudgarde_borderfolk"`, `wildEcologyRules` for `deer` and `wolf`), and `lifeSim` (`allowHeirContinuation: true`, `retireMinAgeYears: 45`, `intimacyMode: "romantic_fade"`).
   - **New JSONs:**
     - `settlement_categories.json` (gold-unit tiers `thorp`..`metropolis`)
     - `demographic_profiles.json` (`shroudgarde_borderfolk` using existing `shroudgarde/occupations.json` keys `farmer`, `tavern_keeper`, `town_watch` + `cohortTemplateByOccupation` + `fallbackTemplateId: "elan_villager"`)
     - `crops.json` (`wheat`, `turnip`)
     - `policies.json` (`open_markets`, `delegated_harvests`, `civic_militia_levy`)
     - `bond_types.json` (`friend`, `romance`, `spouse`, `rival`, `kin`)
     - `social_actions.json` (`friendly_chat`, `give_gift`, `court_compliment`, `propose_partnership`, `trade_gossip`)
   - **`items.json` & `tag_registry.json`:** Add crop seeds/harvest items (`wheat_seed`, `wheat_grain`, `turnip_seed`, `turnip_root`, `hay_bale`, `iron_hoe`) and required semantic tags while leaving every existing quest/dungeon item untouched.
   - **`entities.json` & `areas.json`:** Add `homestead_hearthstone` (`__hearthstone__`), `civic_notice_board` (`__notice_board__`), `pasture_sheep` / `dairy_cow` livestock (`husbandryProfile`), and a dedicated town artisan/suitor template (`border_farmer` with `occupationId: "farmer"`); annotate `shroudgarde_courtyard` (`settlementCategoryId: "small_town"`, `demographicProfileId: "shroudgarde_borderfolk"`) and `orlane_east` (`settlementCategoryId: "hamlet"`, `demographicProfileId: "shroudgarde_borderfolk"`), placing the hearthstone, notice board, and livestock on verified open floor tiles in `shroudgarde_courtyard` without disturbing existing NPCs or test anchors (`place:shrine`, `place:home`, `constable_derek`, `barkeep_bertram`, `villager_subverted`, `gold_dwarf_laurent`, `aasimar_isabelle`, `wood_elf_luc`).
2. **[`public/data/campaigns/default/`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/public/data/campaigns/default/):**
   - **`manifest.json`:** Add `"features": { "lifeSim": true, "schedules": true, "ecology": true }`.
   - **`demographic_profiles.json`:** Add `cohortTemplateByOccupation` (`farmer` $\rightarrow$ `homestead_farmer`, `mason` $\rightarrow$ `quarry_mason`, `shopkeeper` $\rightarrow$ `merchant`) & `fallbackTemplateId: "homestead_farmer"`.
3. Regenerate `ai-prompt-kit/` via `bun scripts/generate-ai-prompt-kit.ts` so `scripts/run-validator.ts` reports `0` parity errors.

### Step 7 — Authentic Live-Pipeline Integration Tests (`tests/integration/promote_demote_shroudgarde.test.ts`)

Write comprehensive tests exercising real pipelines (never synthetic component shortcuts):
1. **Deterministic Promote $\rightarrow$ Interact/Scar $\rightarrow$ Area/Chunk Demote $\rightarrow$ Re-Promote Round-Trip:** Promote a cohort resident via live `materializeSiteCohortResidents`, mutate name/scars + add unbonded edge, demote via `processChangeAreaIntent` / `updateStreamingWorldWindow`, verify `cohort.count` restored and `promotedIndices` cleared, advance turns, re-enter area/chunk, and confirm the exact same `Identity`, `Preferences`, anchored `LifeCycle.birthTurn`, `Schedule`, `LaborProfile`, and `DemotedIndividualDelta` scars/edges restore deterministically (without disturbing global `ROT.RNG`).
2. **Significance Gate Protection:** Attach `addOrUpdateSocialBond` with player, `createHousehold`, `ControllerLink`, `Persistent`, `Nemesis`, and active `QuestLog` target/giver to distinct promoted cohort residents; trigger chunk eviction and area transition and confirm every protected NPC fails `evaluateDemotionEligibility` with the exact `DemotionBlockReason` and keeps its `EntityId` intact.
3. **Permanent Death Hook (`processDeathSystem`):** Slay an active promoted cohort NPC via `DeathComponent` + `processDeathSystem` and verify `memberIndex` is permanently removed from `cohort.promotedIndices`, `cohort.count` does **not** increment, stale `demotedDeltas` are cleaned, and `site.population` & `settlementCategoryId` stay exact.
4. **LRU Cap (`32`), Orphan Entity Hygiene & Save Budget:** Demote 40 distinct cohort members into one site; verify `site.demotedDeltas.length <= MAX_DEMOTED_DELTAS_PER_SITE`, highest-significance entries win retention, 0 unreferenced item/component orphans remain in `state.components`, and `serializeGameState`/`deserializeGameState` round-trips cleanly well under `MAX_SAVE_SIZE_BYTES`.
5. **`shroudgarde` Classic Showcase & UI Badges Verification:** Run `validateCampaign` on `shroudgarde` (`0` errors, `0` warnings), start a live `shroudgarde` game via `buildGameState` + `seedGameStateFromLegends`, verify hearthstone, notice-board, farm crops, pasture livestock, town schedules, romance/bond actions, live Courtyard $\leftrightarrow$ Gate Promote/Demote cycle, and SSR rendering of `CampaignFeatureFlag` badges inside `<CampaignSelectModal />`.

### Step 8 — Docs, SSOT Sync & 8-Stage Verification

1. Update [`docs/MILESTONES.md`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/docs/MILESTONES.md#L2862-L2865) (fix `realms-of-shroudgarde` typo to `shroudgarde` and mark Milestone 215 `[x]`).
2. Add §9.54 to [`docs/ARCHITECTURE.md`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/docs/ARCHITECTURE.md).
3. Update [`docs/ssot/ssot_console.json`](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/docs/ssot/ssot_console.json), run `bun scripts/map-codebase.ts` and `bun scripts/map-codebase.ts --check`.
4. Run full verification (`./verify.sh`, `bun test --no-isolate`, `bun run scripts/run-validator.ts`) and verify 0 errors across all stages.

---

## 5. Cascading Effects & Dependency Check

- **Layer Direction (`lint:arch`):** `population_bridge.ts` lives in `src/systems/macro/` and imports only from `constants/`, `types/`, `utils/`, `core/`, `map/map_accessor.ts`, and sibling `systems/` — zero `rendering/`, `editor/`, or direct `rulesets/<id>/` imports. Calling `population_bridge.ts` from `site_materializer.ts`, `chunk_streaming.ts`, `map.system.ts`, `death.system.ts`, and `save.ts` maintains cycle-free downward flow (`save.ts` already imports from `systems/social/`, `systems/crime.system.ts`, and `systems/deceased_archive.system.ts`).
- **Save v5 Compatibility:** All new fields (`MacroSiteRecord.demotedDeltas`, `CampaignManifest.features`, `DemographicProfileDefinition.cohortTemplateByOccupation`) are optional, and older saves without `CohortOriginComponent` load cleanly.
- **Ring-2 Worker Preservation:** `advanceSiteCohortsForTick` and `applyRaidCasualtiesToSite` use `{ ...site, ... }`, preserving `site.demotedDeltas` cleanly across Ring-2 ticks without needing DOM or ECS access inside `world_sim.worker.ts`.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Re-Entry Early-Return Trap in `site_materializer.ts`:** Both `materializeMacroSitesForChunk` (`!realized.has(stampKey)`) and `materializeMacroSitesForArea` (`if (!needsInitialStamp && pending.length === 0) return state`) short-circuit after initial stamping. `materializeSiteCohortResidents` must run outside the one-shot `stampKey` gate for intact active sites so re-entering a town/chunk re-promotes demoted residents up to cap idempotently.
2. **Turn-0 `birthTurn` Anchoring for LifeCycle Determinism:** Anchoring `birthTurn = Math.round(-initialAgeDays * turnsPerDay)` ensures `promoteCohortMemberToEntity` reconstructs the exact same chronological `birthTurn` regardless of whether an actor re-promotes at Turn 50 or Turn 5,000, while still aging naturally via `computeActorAgeDays`.
3. **Zero Orphan Inventory / Reservation Leaks on Demotion:** Releasing `job_blackboard` reservations, pruning colony roles, and removing unpositioned `Inventory`/`Shop` child item entities inside `demoteEntityToCohort` guarantees repeated Promote/Demote cycles never leak unreachable entity IDs into `state.components`.
4. **`shroudgarde` Open-Tile Placement Verification:** Before writing `shroudgarde/areas.json` additions, parse `shroudgarde_courtyard`'s `staticMap` layout programmatically to place `homestead_hearthstone`, `civic_notice_board`, and livestock on verified walkable `.` tiles that do not collide with existing `placedEntities` or portal squares.
5. **Existing Regression Suite Preservation:** Do not alter existing quests, dialogues, factions, or placed NPC behaviors in `shroudgarde` so `utility_ai_schedules.test.ts`, `world_schedule_catchup_determinism.test.ts`, `psychology_needs_registries.test.ts`, and `sprite_mapping.test.ts` continue passing with zero assertion edits.

---

## Phase 2 Verification Checklist

- [x] Console generalizations re-evaluated with concrete interfaces, reuse contracts & non-goals
- [x] SPOC & Reuse Table mapped (creating `population_bridge.ts` in Steps 1–3 before callers)
- [x] Declarative Purity & Canonical Schema Audit completed
- [x] Cascading Effects & `lint:arch` dependency check completed
- [x] Authentic live-pipeline test strategy (`promote_demote_shroudgarde.test.ts`) specified
- [x] Task-specific planning edge cases resolved
