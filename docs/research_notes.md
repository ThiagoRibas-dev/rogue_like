# Milestone 202 Research Notes — Utility AI Response Curves, `ScheduleComponent`, Place Tags & Analytical LOD Catch-Up

**Phase 53 / Milestone 202**  
*Prepared per `AGENTS.md` §1 Steps 1–3 (`docs/MILESTONES.md:2722-2730` & `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` `§L.1`, `§L.2`, `§O.5`, `§O.7`, `§R.2 #2/#6`, `§R.3 #3`, `§S.1 #7/#11`).*

> **Git Status Note (`AGENTS.md` Rule #2 & Environment Check):**  
> Workspace root `/` (`/app/applet`) does not contain a `.git` repository directory (only `.gitignore`, `.gitattributes`, and `.github`), so `git status`, `git diff`, `git commit`, and `git push` cannot execute inside this sandbox. Commit and push must be performed from a local clone with git initialized.

---

## 1. Core Rules & Standards Reiteration (`AGENTS.md` & `docs/ARCHITECTURE.md`)

1. **Strict TypeScript Discipline (`AGENTS.md` §3):**
   - `exactOptionalPropertyTypes: true`: Never assign `undefined` to optional properties; omit keys conditionally or mark unions explicitly where read.
   - Zero `any` (`Rule #11`), zero magic gameplay literals (`Rule #12` — hoist all weights, thresholds, default radii, and durations into named constants/enums), explicit return types on every function, `readonly` / `ReadonlyArray` by default, `satisfies` over `as`, and exhaustive `switch` statements with `assertNever`.
   - Use standard TypeScript `enum`s (never `const enum` for new engine enums and never bare string literal switches) for closed categories (`UtilityConsiderationKind`, `ResponseCurveKind`, `ScheduleActivityKind`, `DayPhaseAlias`, `WeekdayKind`).
2. **Pure ECS & Tiered Architecture (`Rule #16`, `Rule #18`, `Rule #19`):**
   - All new actor state (`ScheduleComponent`, AI hysteresis & snapshot state on `AIComponent`) and spatial place registries (`ColonySimulationState.placeAnchors`) are pure, JSON-serializable data structures (`GameState` immutable).
   - **Three-Tier Placement (`Rule #16`):** Utility AI scoring, `ScheduleComponent`, Place Tags, Routine Behaviors, and `applyActorScheduleCatchUp` belong strictly in **Tier 1 (Console Engine)** (`src/systems/`, `src/ai/`, `src/types/`), consuming Tier 3 campaign JSON (`schedules.json`, `ai.json`, `occupations.json`, `entities.json`, `areas.json`) cleanly with zero ruleset-specific branching.
   - **Zero Content-ID Branching (`Rule #21`):** Engine code must pass the *"New Content Mod" Litmus Test* — never branch on specific campaign entity/occupation/schedule/place IDs (like `'barkeep_bertram'` or `'golden_grain_inn'`); always resolve declaratively via schema tags, component fields, and registry definitions.
3. **Observability & Defensive Simulation (`ARCHITECTURE.md` §2 & `§S.1 #11`):**
   - Keep player-facing HUD strictly diegetic; expose Utility AI scores, hysteresis, and active schedule blocks inside the **Developer Debug Overlay** (`src/rendering/ui/modals/DebugOverlay.tsx`, gated on `UIMode.Debug`).
   - Gracefully fall back (do not crash or soft-lock) if an actor lacks `ScheduleComponent`, has an unmapped `placeTag`, or references a target in an unreachable/unloaded coordinate.
4. **Verification Gate:** All changes must pass `./verify.sh` across all 8 stages (`tsc`, Prettier, ESLint, dependency-cruiser, knip deadcode, `bun test`, Vite build, campaign & SSOT parity validator) plus `Rule #22` live-pipeline tests.

---

## 2. Verified Codebase Findings Across Milestone 202 Scope

### 2.1 Utility AI Scorer (`src/systems/ai.system.ts`, `src/types/campaign/entity.ts`, `src/types/components/actor_components.types.ts`)
- **Current scoring pipeline (`src/systems/ai.system.ts:96-113`):**
  - Scores each `profile.behaviors` entry as `(profile.behaviors.length - index) * 1000 + sum(facets[facetName] * multiplier)` from `entry.weightModifiers`, sorts descending, and executes behaviors sequentially (`lines 152-201`) returning the first `intent !== null` that passes `canActorPerformIntent(nextState, intent)`.
  - `BEHAVIOR_REGISTRY` (`ai.system.ts:19-27`) registers `'hunt'`, `'wander'`, `'flee'`, `'ranged'`, `'spell'`, `'follow'`, `'labor'`. Notably, `spell` is in `BEHAVIOR_REGISTRY` even though `AIBehaviorEntrySchema` (`src/types/campaign/entity.ts:242-271`) currently only accepts a `z.discriminatedUnion` over `'hunt' | 'flee' | 'ranged' | 'follow' | 'wander' | 'labor'`.
  - `'labor'` (`ai.system.ts:169-173`) invokes `selectAndReserveLaborAction(nextState, entityId, searchRadius)`, which can update `nextState` (`colonyState.reservations` / `activeJob`) even if a reservation fails or falls through.
- **Target Schema Extension (`§L.1`):**
  - Extend `AIBehaviorEntrySchema` entries with optional:
    - `baseScore?: number` (optional override; if `considerations` is omitted, retain exact legacy `(profile.behaviors.length - index) * 1000 + facetWeights` scoring for 100% backward compatibility).
    - `considerations?: UtilityConsideration[]` with inputs (`need_deficit`, `hp_ratio`, `schedule_match`, `threat_present`, `facet`, `bond_present`, `has_available_job`), curves (`linear`, `quadratic`, `inverse`, `logistic`, `step`), `slope`, `threshold`, `invert`, and `weight`.
    - `hysteresisBonus?: number` / cooldown or profile-level `hysteresisBonus` so an actor already performing a non-combat routine/activity does not oscillate every turn when two needs/blocks tie near a boundary.
- **`AIComponent` (`src/types/components/actor_components.types.ts:72-85`):**
  - Currently stores `profileId`, `aggroRadius`, `wanders`, `cooldowns`, `alertnessState`, `lastHeardPos`, `alertnessDecayTurns`.
  - Can hold optional `activeBehaviorId?: string`, `activeActivityId?: string`, `activeBehaviorTurns?: number`, and `lastUtilitySnapshot?: UtilityDecisionSnapshot` (`chosenBehaviorId`, `activeScheduleActivity`, `activePlaceTag`, `topScores[]`, `evaluatedAtTurn`) updated when `processAITurn` selects a winner.

### 2.2 Diurnal Clock, Seasons & `ScheduleComponent` (`src/systems/world_clock.system.ts`, `src/types/campaign/meta.ts`, `src/types/components.types.ts`)
- **Existing World Clock & Calendar Substrate (`src/systems/world_clock.system.ts:56-202, 335-367`):**
  - `readWorldClock(state)` computes `{ day, hour, minute, phaseId, phaseLabel, skyIllumination, isNaturalSunlight }` from `state.globalTurn` and `getEffectiveWorldClockConfig(state)`.
  - `DEFAULT_WORLD_CLOCK_CONFIG.phases` defines `'night'` (00:00), `'dawn'` (05:00), `'day'` (07:00), `'dusk'` (18:00), `'night'` (20:00). Campaigns/rulesets can customize `hoursPerDay` and `phases`.
  - `readSeasonalCalendar(state)` deterministically computes `{ year, season, seasonIndex, dayOfSeason, dayOfYear }` across `DAYS_PER_SEASON = 14`, `SEASONS_PER_YEAR = 4` (`'spring' | 'summer' | 'autumn' | 'winter'`).
  - Weekday/weekend can be computed deterministically from `clock.day` (7-day week `(day - 1) % 7`: Monday..Sunday / `weekday` vs `weekend` mask).
- **Existing Occupation Hooks (`src/types/campaign/meta.ts:293-304`):**
  - `OccupationDefinitionSchema` **already declares** `defaultScheduleTemplateId: z.string().optional()` (line 299) and `placeTag: z.string().optional()` (line 300).
  - `public/data/campaigns/default/occupations.json` already authors `"placeTag": "workshop:masonry"` on `"mason"`; `shroudgarde/occupations.json` defines `farmer`, `tavern_keeper`, and `town_watch` without `placeTag` or `defaultScheduleTemplateId` yet.
  - `shroudgarde/entities.json:669-780` defines town NPCs (`constable_derek`, `barkeep_bertram`, `villager_subverted`) with `occupationId`, `persistent: true`, `dialogueId`, and `tags: ["actor"]`, **but no `ai` profile** (so they currently take no autonomous turns).
- **`ComponentType` (`src/types/components.types.ts:195-255`):**
  - Must add `Schedule = 'Schedule'`, `ScheduleComponent` interface (`actor_components.types.ts`), and `KNOWN_COMPONENT_TYPE_MAP` entry (`src/editor/campaign_validator.ts:24-84`).

### 2.3 Spatial Place-Tags, `ColonySimulationState`, & 3D Pathfinding (`src/types/colony.types.ts`, `src/ai/pathfinding_hpa.ts`, `src/systems/labor/workshop.system.ts`)
- **Spatial Substrate:**
  - `GameState.colonyState` (`src/types/colony.types.ts:87-93`) holds `designations`, `stockpiles`, `reservations`, `workshops`, `timedTerrainReverts`.
  - `default/entities.json:726-745` places `masonry_workshop` (`tags: ["workshop:masonry"]`) and `camp_bed` (`tags: ["furniture:bed"]`).
  - `shroudgarde/areas.json` contains static hub areas (`shroudgarde_gate`, `shroudgarde_courtyard`, `shroudgarde_inner_keep`, `orlane_east`, `golden_grain_inn`, etc.) with `placedEntities`.
  - Adding a canonical `placeAnchors` registry on `ColonySimulationState` (`§R.2 #2`) keyed by area + tag (`PlaceAnchorRecord`: `{ areaId, placeTag, x, y, z, radius?, sourceEntityId?, patrolWaypoints? }`) unifies entity-tagged anchors (`place:*`, `workshop:*`, `furniture:*`), explicit `AreaDefinition.placeAnchors`, and room bounds (`state.activeRooms` / `RoomBounds.subBiome`).
- **3D Pathfinding (`src/ai/pathfinding_hpa.ts` & `src/ai/labor.behavior.ts:66-103`):**
  - `computeHierarchicalNextStep` handles multi-Z 3D paths natively using flow fields + bounded local 3D A* (`computeBoundedAStar3DStep`).

### 2.4 Catch-Up & Wake Boundaries (`chunk_streaming.ts`, `map.system.ts`, `world_time_skip.ts`)
Verified all 3 wake/catch-up integration sites (`POST_M200` `§L.2`):
1. `src/systems/map/chunk_streaming.ts:379, 410`: `updateStreamingWorldWindow` calls `applyAnalyticalChunkCatchUp(deltaChunk, state.globalTurn)` and wakes chunk entities via `wakeEntitiesForChunks`. Persistent entities in woken chunks wake back into `workingState.entities` here.
2. `src/systems/map.system.ts:248-262, 358-368`: `processChangeAreaIntent` wakes saved/generated floor entities + `nextPersistentEntities` belonging to `targetAreaId` (lines 249-261), updates `spatialIndex` (line 358), calls `applyAnalyticalActiveGridCatchUp` (line 360), then `updateStreamingWorldWindow` or `materializeMacroSitesForArea`, then `updateExploredTiles(nextState)` (line 391 — populates `cachedFov`!).
   - **Important ordering insight:** At `map.system.ts:360`, `state.cachedFov` was explicitly reset to `new Set()` (`line 355`) and isn't recomputed until `line 391` (`updateExploredTiles`). Therefore, `applyActorScheduleCatchUp` on area entry must either run **after** `updateExploredTiles` (computing visibility from the player's new entry coordinates so NPCs in immediate line-of-sight don't pop while offscreen ones relocate) OR accept an explicit offscreen predicate `isInFov` computed once player landing position FOV is established! Running `applyActorScheduleCatchUp` immediately after `updateExploredTiles` (or after computing arrival FOV) ensures offscreen vs visible separation works cleanly on area transitions.
3. `src/systems/world_time_skip.ts:129, 274, 341`: `advanceLocalElapsedTimeByTurns`, `advanceWorldTimeBulk`, and `advanceWorldTimeBulkAsync` call `applyAnalyticalActiveGridCatchUp` after skipping turns/hours.

### 2.5 Developer Debug Overlay (`src/rendering/ui/modals/DebugOverlay.tsx`, `src/core/game-loop.ts`)
- `DebugOverlay.tsx` renders when `state.uiMode === UIMode.Debug` and already inspects cursor coordinates (`inspectMode` / `targetingMode`) and world telemetry (`perfTracker`, recent events, `fieldsAtCursor`).
- Adding an **AI Utility & Schedule Inspector** section in `DebugOverlay.tsx` showing the hovered/inspected actor (plus a compact summary list of active AI actors in the area: name, active schedule activity & placeTag, `chosenBehaviorId`, and top `lastUtilitySnapshot.scores`) satisfies `§S.1 #11` with zero clutter on the gameplay HUD.

---

## 3. Mandatory Existing Primitives & Fragmentation Audit (`Rule #23`)

| Recurring Operation | Current State in Codebase | Fragmentation / Risk Flagged | Canonical SPOC Plan (M202) |
|---|---|---|---|
| **1. 3D HPA* Actor Movement Step** | `hunt.behavior.ts`, `follow.behavior.ts`, and `ai.system.ts` call `computeNextStepToward` (`follow.behavior.ts`); meanwhile `labor.behavior.ts:66-103` reimplements `resolveMoveStepToward` calling `computeHierarchicalNextStep` with `getEntityMovementModes` + `canTraverseTile` + `canTraverseVerticalTiles`. | Two parallel movement-step helpers exist (`computeNextStepToward` vs `resolveMoveStepToward`), and routine behaviors (`sleep`, `eat`, `socialize`, `worship`, `leisure`, `patrol`) also need 3D HPA* pathing with optional adjacent-vs-exact stopping. | Export one canonical `resolveActorHpaMoveStep` (e.g., from `src/ai/pathfinding_hpa.ts` or `src/ai/follow.behavior.ts`) handling 3D movement modes, vertical links, and `stopAdjacent`, and route `labor.behavior.ts` + routine behaviors through it (`Rule #23`). |
| **2. Active-Turn vs Analytical Catch-Up Needs Updates** | `world_time_skip.ts:190` invokes `processActorPsychologyTick(stepped, 1)` inside `stepBulkMacroCadence` every 10 turns across **all** active entities; simultaneously M202 adds `applyActorScheduleCatchUp` at `world_time_skip.ts:274,341` to advance `NeedsComponent` analytically for offscreen (`!isTileKeyInFov`) actors. | **Double-tick risk:** If `stepBulkMacroCadence` runs neighborhood `processActorPsychologyTick` on offscreen actors during a rest/wait AND `applyActorScheduleCatchUp` also runs on `lastScheduleSyncTurn`, offscreen actors' needs would decay/recover twice! Also during an 8-hour rest, offscreen sleeping townsfolk should analytically recover `rest` via their sleep schedule rather than decay while standing idle on turn 0. | Gate cleanly via `lastScheduleSyncTurn`: have `applyActorScheduleCatchUp` compute elapsed closed-form schedule-weighted recovery/decay strictly over `(targetTurn - lastScheduleSyncTurn)` for **unseen** (`!isTileKeyInFov`) actors with `ScheduleComponent`, while `stepBulkMacroCadence` skips `Needs` ticks for actors whose `ScheduleComponent` is managed by analytical catch-up during that bulk skip (or updates `lastScheduleSyncTurn` per macro psychology tick for onscreen actors). |
| **3. Needs Satisfaction & Recovery Math** | `needs.system.ts:282` exports `satisfyActorNeed` and `needs.system.ts:439` exports `processActorNeedsTick`. | Routine behaviors (`eat` consuming carried/nearby food or visiting tavern, `sleep` next to bed, `worship`, `socialize`) must not mutate `NeedsComponent` directly inline. | Add clean `needs.system.ts` helper (`applyAnalyticalScheduleNeedProgress` / reuse `satisfyActorNeed` + `resolveNeedDefinitions`) so all routine need math lives inside `needs.system.ts` (`Rule #23`). |
| **4. Place-Tag Discovery & Spatial Anchors** | Workshops are stored in `colonyState.workshops`; rooms in `state.activeRooms`; furniture entities (`furniture:bed`, `workshop:*`) in `state.entities` + `TagsComponent`; area definitions in `state.campaign.areas`. | No central index exists for `place:home`, `place:workplace`, `place:tavern`, `place:shrine`, `place:shop`, `place:patrol_route` across `ScheduleComponent`, `labor.behavior.ts`, and `ai`. | Add `placeAnchors` to `ColonySimulationState` (`§R.2 #2`) + one canonical `src/systems/schedule.system.ts` resolver (`syncAreaPlaceAnchors` / `bindActorSchedulePlaces` / `resolvePlaceTargetCoord`) queried by both AI behaviors and catch-up. |
| **5. Schedule Block Evaluation** | No `ScheduleComponent` evaluator exists yet. | Risk of Utility AI (`schedule_match`), routine behaviors (`getActiveRoutineDestination`), `DebugOverlay`, and `applyActorScheduleCatchUp` each re-implementing time/phase/season/weekday/festival matching. | Single `resolveActiveScheduleBlock(state, entityId, turnOffset?)` in `src/systems/schedule.system.ts` used by all 4 callers (`Rule #23`). |

---

## 4. Preliminary Cascading Effects Matrix (`Rule #15`)

| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Validators / Serializers) | Lateral (Mirrors / Sibling Campaigns / Tooling) |
|---|---|---|---|
| **Add `AIBehaviorEntrySchema` `considerations[]`, curves, `hysteresisBonus`, `'spell'`, & routine behaviors (`sleep`, `eat`, `socialize`, `worship`, `leisure`, `patrol`)** (`src/types/campaign/entity.ts`, `src/systems/ai.system.ts`, `src/ai/`) | Campaign authors (`ai.json`), `blank_slate_campaign.ts`, `default/ai.json`, `shroudgarde/ai.json` (`town_folk` / `town_guard` / `shopkeeper` profiles) | `processAITurn`, `DebugOverlay.tsx` (`lastUtilitySnapshot`), `campaign_validator.ts` (`validateAIPersonalityModifiers` — extend to validate facets inside `considerations[]` & schedule activity refs), `save.ts` (if `lastUtilitySnapshot` is pruned or capped) | `dnd35e-crypt/ai.json`, `megacampaign/ai.json`, `realms-of-shroudgarde/ai.json` (must continue passing strict Zod & validator checks unchanged), `reference_index.ts` (facet / jobTag references) |
| **Add `ScheduleComponent` & `ComponentType.Schedule`** (`src/types/components.types.ts`, `src/types/components/actor_components.types.ts`) | `ecs_spawner.ts` (`spawnEntity` instantiating `ScheduleComponent` from `template.scheduleId` / `occupation.defaultScheduleTemplateId` + auto-binding `boundPlaces`), `OccupationDefinitionSchema.defaultScheduleTemplateId` | `schedule.system.ts`, `ai.system.ts`, `chunk_catchup.ts`, `map.system.ts`, `chunk_streaming.ts`, `world_time_skip.ts`, `save.ts` (persisted cleanly via ECS `components` map), `DebugOverlay.tsx` | `KNOWN_COMPONENT_TYPE_MAP` in `src/editor/campaign_validator.ts:24`, `ecs_core.ts` / `ecs_lifecycle.ts` (`wakeEntitiesForChunks`, persistent entity restore) |
| **Add `schedules` top-level campaign file (`schedules.json`) & `rules.calendarFestivals` / area `placeAnchors`** (`src/types/campaign.types.ts`, `src/types/campaign/meta.ts`, `src/types/campaign/world.ts`) | Campaign JSON authors, `loadCampaign` (`loader.ts`), `normalizeInstalledCampaignData` (`loader.ts`), `workspace_file_service.ts` (`CAMPAIGN_FILES`), `run-validator.ts` (`CATEGORY_FILE_OVERRIDES`/loader), `blank_slate_campaign.ts` | `schedule.system.ts`, `entity.validator.ts` (validate `occupation.defaultScheduleTemplateId`, `entity.scheduleId`, `aiProfileId`), `campaign_validator.ts` (validate `ScheduleDefinition` hours, phases, seasons, placeTags), `ZodFormRenderer` / Editor UI | `AUTHORING_LEVELS` (`campaign.constants.ts`), `CAMPAIGN_CATEGORY_META` (`editor_config.ts`), `resolveOptionsByKind` (`ui_utils.ts`), `ReferenceTargetKind` (`reference_index.ts`), `generate-ai-prompt-kit.ts` (`xrefMd` + dependency order), all 5 campaigns |
| **Add `placeAnchors` to `ColonySimulationState`** (`src/types/colony.types.ts`, `src/systems/labor/job_blackboard.ts`) | `ensureColonyState`, `ecs_spawner.ts` (auto-registering spawned tagged furniture/stations like `furniture:bed`, `workshop:*`, `place:*`), `map_generation_spawner.ts` / `map.system.ts` (syncing area anchors & rooms on area enter/gen) | `schedule.system.ts` (`bindActorSchedulePlaces`, target coordinate resolution), `ai/routine.behavior.ts`, `chunk_catchup.ts` (`applyActorScheduleCatchUp`) | `save.ts` (backward-compatible hydration when `colonyState.placeAnchors` is absent in older v1 saves — `ensureColonyState` backfills cleanly!) |
| **Wire `applyActorScheduleCatchUp` across 3 wake boundaries** (`chunk_catchup.ts`, `chunk_streaming.ts`, `map.system.ts`, `world_time_skip.ts`) | `updateStreamingWorldWindow`, `processChangeAreaIntent`, `advanceLocalElapsedTimeByTurns`, `advanceWorldTimeBulk`, `advanceWorldTimeBulkAsync` | `NeedsComponent` meters, `PositionComponent` & `spatialIndex` (`updateSpatialIndex` / tile relocation), `ScheduleComponent.lastScheduleSyncTurn` | `game-loop.ts`, `docs/ssot/ssot_console.json`, `docs/ARCHITECTURE.md` |

---

## 5. Open Design Questions & Assumptions for User Confirmation (`Rule #7`)

Please confirm or adjust the following design choices before I write `./docs/implementation_plan.md`:

1. **`schedules.json` Authoring & Template Precedence:**
   - I propose adding optional `schedules.json` (`CampaignData.schedules`, defaulting `{}`) alongside optional `scheduleId` / `scheduleOverrides` on `EntityTemplateSchema`. At spawn, an actor gets a `ScheduleComponent` if `template.scheduleId` or `occupation.defaultScheduleTemplateId` resolves (or explicit `template.scheduleOverrides` is set). Does that match how you want campaign authors to assign schedules?
2. **Routine Activity Execution Scope (`sleep`, `eat`, `socialize`, `worship`, `leisure`, `patrol`, `work`):**
   - For `'work'`, routine AI will delegate to `selectAndReserveLaborAction` (so colonists with designations/workshops work at their `place:workplace` during work hours, and townsfolk without active colony bills patrol/tend near their `placeTag`).
   - For `'eat'`, an actor will prefer consuming an `'edible'` / satiate item from inventory (or moving to `place:tavern` / `place:home` to recover `nourishment` smoothly via a tavern/home meal recovery fallback if unstocked so townsfolk don't starve offline).
   - For `'sleep'`, moving to `place:home` (or nearest `furniture:bed` anchor) and recovering `rest` (complemented by `NeedsComponent`'s existing `furniture:bed` proximity driver).
   - For `'socialize'` / `'worship'` / `'leisure'` / `'patrol'`, routing via 3D HPA* (`resolveActorHpaMoveStep`) to the bound `placeTag` (`place:tavern`, `place:shrine`, hobby/leisure site, or cycling patrol waypoints around `place:patrol_route` / town gates), with light bounded local idle movement once arrived. Is this scope right for M202?
3. **`bond_present` Utility Consideration Pre-M204:**
   - `SocialGraphComponent` arrives in Milestone 204. Until M204 lands, should the `bond_present` consideration check existing pre-M204 relationship substrates (`ControllerLinkComponent` controller/companion tags, same-faction allies, or `MemoryComponent.relationshipAxes`) and otherwise gracefully return `0`?
4. **Preventing Needs Double-Tick During `world_time_skip.ts` Bulk Rest/Wait:**
   - Currently `stepBulkMacroCadence` (`world_time_skip.ts:190`) calls `processActorPsychologyTick` across all actors every 10 turns during bulk waits/rests. For Milestone 202, if we let `applyActorScheduleCatchUp` analytically resolve `NeedsComponent` + position for **offscreen** (`!isTileKeyInFov`) scheduled actors in $O(1)$ using `lastScheduleSyncTurn`, I propose skipping `processActorNeedsTick` inside `stepBulkMacroCadence` for offscreen scheduled actors (or passing an exclusion filter during bulk skip) so their needs never double-decay/double-recover while the player camps/waits. Confirm this separation?
5. **Debug Snapshot Scope (`lastUtilitySnapshot` in `DebugOverlay.tsx`):**
   - I propose keeping `lastUtilitySnapshot` compact (`chosenBehaviorId`, `activeScheduleActivity`, top 3 scored behaviors with breakdown) on `AIComponent`, clearing/updating it each AI decision, and displaying inspected/cursor AI actor details (plus a concise area AI inspector table) inside `DebugOverlay.tsx` only when `UIMode.Debug` is active. Should we also strip `lastUtilitySnapshot` during save serialization (`save.ts`) so saves stay lean?
