# Milestone 202 Implementation Plan — Utility AI Response Curves, ScheduleComponent, Place Tags & Analytical LOD Catch-Up

**Phase:** 53 (Autonomous World, Deep Psychology, Social Dynamics & Procedural History)
**Milestone:** 202
**Prerequisite Reading Verified:** `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/MILESTONES.md`, `docs/SSOT_CONSOLE.md`, `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§L.1–L.4`, `§O.5–O.8`, `§P–§S.2`), `docs/research_notes.md`.

---

## 0. Architectural Answers & Design Confirmations

### A. Routine Execution & Work Verbs (Clarification #2)
> *User asked: "Is that approach better than having specific activities or verbs for specific work or work steps?"*

**Architectural Comparison & Recommendation (Hybrid Approach):**
1. **Keep `ScheduleBlock.activityId` at the coarse role/activity level** (`sleep`, `eat`, `work`, `socialize`, `worship`, `leisure`, `patrol`) rather than scheduling granular micro-steps (*"09:00 haul stone -> 10:00 chisel"*). Dynamic colony production (`workshops`, `designations`, `stockpiles`) changes turn-by-turn; RimWorld/Elin-style priority blackboards dynamically order `haul -> craft -> store` far better than static hourly blocks.
2. **Execute every coarse activity through real domain verbs (`ApplyIntent` / `JobTypeDefinition`) and real 3D HPA* movement**, never passive teleportation or empty stalls:
   - **`work`**: Delegates first to the live colony job blackboard (`selectAndReserveLaborAction` -> `PickUp`, `Drop`, `Apply(craft|mine|chop|build|harvest)`), scoring/preferring stations near the actor's `place:workplace` (`occupation.placeTag`). When no open colony bill/designation exists (e.g., Shroudgarde's peaceful town NPCs), navigates via 3D HPA* to the bound `place:workplace` anchor.
   - **Optional Declarative Overrides (`ScheduleBlock.jobTypeId` & `ScheduleBlock.applyVerb`)**: Campaigns that *do* want a specific shift block (e.g., *"18:00 Evening Prayer"*, *"06:00 Forge Work"*) to trigger a specific `JobTypeDefinition` or `ApplyIntent` verb can declare `jobTypeId` or `applyVerb` directly in Tier 3 JSON with zero `.ts` changes (`Rule #21`).
   - **`eat`**: Uses carried food via `{ type: IntentType.Apply, verb: 'eat', target: { type: 'item', itemEntityId } }` (`apply.system.ts` handles both data-driven reactions and `consumable` food items), or navigates to `place:tavern` / `place:home` to recover nourishment.
   - **`worship`**: Navigates to `place:shrine` / altar and issues `{ type: IntentType.Apply, verb: 'pray', target: { type: 'entity', entityId } }` via `prayAtAltarOrShrine`.
   - **`sleep` / `socialize` / `leisure` / `patrol`**: Navigates via unified 3D HPA* to `place:home` (`furniture:bed` recovery), `place:tavern` (`NearbyAlly` social recovery), or cycling `place:patrol_route` anchors.

### B. Zero-Guard Needs & Catch-Up Ownership (Clarification #4)
> *User pushed back: "We should do our best to architect things so that we don't have to manually add conditions or put specific guards against that kind of thing if at all possible."*

**Eliminating Skip Flags & Duplicate Ticks via Monotonic Single-Owner Sync:**
Previously, `processActorPsychologyTick` bundled two fundamentally different things:
- **Discrete narrative cadence** (`evaluateEntityPsychologyMood`: thought expiration + mood/break checks).
- **Elapsed-time metering** (`processActorNeedsTick`: spatial neighbor scans + linear `decayPerInterval * elapsedIntervals`).
And both `simulation_cadence.ts` (`processTier2LocalCadence`) and `world_time_skip.ts` (`stepBulkMacroCadence`) invoked `processActorPsychologyTick(..., 1)`.

**Clean Replacement Architecture (Zero Boolean Guards):**
1. Add `lastSyncTurn?: number` directly onto `NeedsComponent` (same pattern as `WorldChunk.lastSimulatedTurn` and `AreaData.lastVisitedTurn`).
2. `stepBulkMacroCadence` in `world_time_skip.ts` evaluates **mood & thought decay** (`evaluateAllActorsPsychologyMood`), NOT repeated linear per-10-turn spatial needs scans.
3. One canonical SPOC function `syncActorNeedsToTurn(state, entityId, targetTurn, scheduleOverride?)` in `src/systems/psychology/needs.system.ts` owns **all** runtime Needs time progression:
   - Computes `elapsedTurns = targetTurn - (needs.lastSyncTurn ?? targetTurn)` and stamps `lastSyncTurn = targetTurn`.
   - If `elapsedTurns <= 0`, it is mathematically a no-op — **impossible to double-tick**, with **zero exclusion booleans or manual skip guards**.
   - Called automatically at the end of turn cadence (`simulation_cadence.ts`), bulk rest/time-skip (`world_time_skip.ts`), chunk wake (`chunk_streaming.ts`), and area entry (`map.system.ts`) after `processHungerTick` (so player `nourishment` always stays synced to `HungerComponent`).

---

## 1. Core Rules & Compliance Audit

- **No `any` (`Rule #11`), No magic literals (`Rule #12`), Strict `exactOptionalPropertyTypes: true`:** All optionals omitted when `undefined`, all enums declared as standard TypeScript `enum`s (`UtilityConsiderationKind`, `ResponseCurveKind`, `ScheduleActivityKind`, `WeekdayKind`, `ComponentType.Schedule`), all switches exhaustive via `assertNever`, explicit return types on every function.
- **Single-Point-of-Contact (SPOC) & Reuse Table (`Rule #23`):**

| Operation / Concern | Canonical SPOC Unit (`Reuse / Extend / Create`) | Call Sites Routed Through It | Bypass / Duplication Prevented |
|---|---|---|---|
| **3D HPA* Actor Step** | `computeHpaStepForActor` in `src/ai/pathfinding_hpa.ts` (**Extend**) | `labor.behavior.ts`, `follow.behavior.ts`, `routine.behavior.ts`, `ai.system.ts` acoustic investigation | Unifies duplicated `labor.behavior.ts:resolveMoveStepToward` and `follow.behavior.ts:computeNextStepToward` |
| **Needs Time Advancement** | `syncActorNeedsToTurn` / `syncAllActorsNeedsToTurn` in `src/systems/psychology/needs.system.ts` (**Extend**) | `simulation_cadence.ts`, `world_time_skip.ts`, `chunk_catchup.ts` | Eliminates duplicated turn-loop vs catch-up Needs decay and avoids any skip-guard booleans |
| **Schedule Resolution & Place Binding** | `src/systems/schedule.system.ts` (`resolveActiveScheduleBlock`, `bindActorSchedulePlaces`, `syncAreaPlaceAnchors`) (**Create**) | `ecs_spawner.ts`, `map.system.ts`, `ai.system.ts`, `routine.behavior.ts`, `chunk_catchup.ts` | Prevents scattered clock modulo math and ad-hoc `place:*` entity scans |
| **Analytical Actor Catch-Up** | `applyAnalyticalActorCatchUp` in `src/systems/physics/chunk_catchup.ts` (**Extend**) | `chunk_streaming.ts` (chunk wake), `map.system.ts` (area entry), `world_time_skip.ts` (bulk skip) | Prevents 3 separate catch-up implementations across wake boundaries |
| **Place Anchor Index** | `colonyState.placeAnchors` helpers in `src/systems/labor/job_blackboard.ts` (**Extend**) | `map_generation_spawner.ts`, `map.system.ts`, `schedule.system.ts`, `labor.behavior.ts` | Avoids scanning all map tiles/entities on every AI turn |
| **Save Normalization** | `stripTransientFieldsForSave` / `serializeGameState` in `src/core/save.ts` (**Extend**) | `save.ts` | Single choke point stripping `lastUtilitySnapshot` across active, dormant, and persistent entities |

- **Declarative Purity & Anti-Hardcoding Audit Table (`Rule #21`):**

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
|---|---|---|---|
| Utility considerations | `if (ai.profileId === 'town_guard') ...` | `UtilityConsiderationSchema` (`kind` enum + `needId`/`tag`/`facet`/curve params) in `ai.json` | Yes |
| Weekday & Festival triggers | Hardcoded holiday dates or calendar names | `WeekdayKind` cyclic index + `RulesConfig.calendarFestivals` array (`dayOfSeason` / `intervalDays`) | Yes |
| Routine place targets | `if (occupationId === 'blacksmith') ...` | `OccupationSchema.placeTag`, `ScheduleBlock.placeTag`, `EntityTemplate.tags` (`place:*`) | Yes |
| Shift-specific work actions | `if (block.activityId === 'pray') ...` only hardcoded | Canonical `ScheduleActivityKind` behaviors + optional `ScheduleBlock.jobTypeId` / `applyVerb` | Yes |
| Creature schedule opt-out | `if (templateId === 'goblin') skip` | Only actors with `scheduleId`, `scheduleOverrides`, or occupation `defaultScheduleTemplateId` get `ScheduleComponent` | Yes |

---

## 2. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream | Downstream | Lateral |
|---|---|---|---|
| Add `ComponentType.Schedule` + `ScheduleComponent` + `AIComponent.lastUtilitySnapshot` | `ecs_spawner.ts`, `schedule.system.ts`, `ai.system.ts` | `save.ts` (strips `lastUtilitySnapshot`, preserves `Schedule`), `campaign_validator.ts` (`KNOWN_COMPONENT_TYPE_MAP`), `DebugOverlay.tsx` | All entity factories & serialization roundtrip tests |
| Add optional `CampaignData.schedules` (`schedules.json`) + `RulesConfig.calendarFestivals` + `Occupation.placeTag` / `defaultScheduleTemplateId` + `EntityTemplate.scheduleId` / `scheduleOverrides` | `loader.ts`, `campaign.types.ts`, `campaign/{entity,meta,world}.ts` | `campaign_validator.ts`, `entity.validator.ts`, `reference_index.ts`, `ui_utils.ts`, `run-validator.ts`, `generate-ai-prompt-kit.ts`, `ssot_console.json` | `editor_config.ts`, `campaign.constants.ts`, `workspace_file_service.ts`, `blank_slate_campaign.ts` |
| Extend `AIBehaviorEntrySchema` with `utilityWeight`, `hysteresisBonus`, `considerations`, `behaviorId: 'routine'` | Campaign `ai.json` authoring | `ai.system.ts` (score + hysteresis + `lastUtilitySnapshot`), `routine.behavior.ts` | Legacy `ai.json` files (default cleanly via priority weights when `considerations` absent) |
| Split `NeedsComponent.lastSyncTurn` & extract `syncActorNeedsToTurn` | `createNeedsComponentForActor` (`lastSyncTurn`), `simulation_cadence.ts`, `world_time_skip.ts` | `chunk_catchup.ts`, `tests/psychology_engine.test.ts` (`processActorPsychologyTick` preserved) | `rest.system.ts`, `hunger.system.ts` |
| Extend `ColonySimulationState.placeAnchors` | `normalizeColonyStateForV1` (`save.ts`), `createInitialColonyState`, `syncAreaPlaceAnchors` | `schedule.system.ts`, `routine.behavior.ts`, `labor.behavior.ts` | Save migration `CURRENT_SAVE_SCHEMA_VERSION` backward compat (defaults `placeAnchors: {}`) |
| Unify 3D HPA* step into `pathfinding_hpa.ts` | `follow.behavior.ts`, `labor.behavior.ts`, `routine.behavior.ts`, `ai.system.ts` | `processMoveIntent` | All movement callers share consistent passability & multi-Z rules |
| Extend `apply.system.ts` (`'eat'` verb on consumable items) | `routine.behavior.ts`, `labor.behavior.ts` | `applyItemEffect` -> `HungerComponent` / `NeedsComponent` | Consumable reactions already matching `'eat'` still run first via `processReactions` |
| Author Town NPC schedules & utility profiles in `shroudgarde` + minimal fixtures in `default` | `ecs_spawner.ts`, `shroudgarde/{areas,entities,occupations,ai,schedules}.json`, `default/*` | `scripts/run-validator.ts`, `tests/phase53_m202_utility_ai_schedules.test.ts` | Parallel test suites loading `default` and `shroudgarde` campaigns |

---

## 3. Step-by-Step Implementation Plan & Code Integration

### Step 1: Enums, Constants, Component & Campaign Zod Schemas
**Files:**
- `src/constants/schedule.constants.ts` (**Create**)
- `src/constants/personality.constants.ts` (**Update** if shared defaults belong cleanly; keep schedule/utility constants cleanly modularized in `schedule.constants.ts`)
- `src/types/components.types.ts` & `src/types/components/actor_components.types.ts` (**Update**)
- `src/types/colony.types.ts` (**Update**)
- `src/types/campaign/meta.ts`, `src/types/campaign/world.ts`, `src/types/campaign/entity.ts`, `src/types/campaign.types.ts` (**Update**)

**Key Shapes & Snippets:**

`src/constants/schedule.constants.ts`:
```ts
/** Canonical diurnal response curve shapes used by Utility AI considerations. */
export enum ResponseCurveKind {
  Linear = 'linear',
  Logistic = 'logistic',
  Quadratic = 'quadratic',
  Threshold = 'threshold'
}

/** Closed set of rule-driven Utility AI consideration inputs evaluated on actors. */
export enum UtilityConsiderationKind {
  NeedDeficit = 'need_deficit',
  ScheduleMatch = 'schedule_match',
  ThreatProximity = 'threat_proximity',
  HpRatio = 'hp_ratio',
  AllyHpLow = 'ally_hp_low',
  BondPresent = 'bond_present',
  TraitTag = 'trait_tag',
  FacetValue = 'facet_value',
  PlaceTagMatch = 'place_tag_match',
  Cohesion = 'cohesion'
}

/** Canonical routine schedule activity identifiers handled natively by `routine.behavior.ts`. */
export enum ScheduleActivityKind {
  Sleep = 'sleep',
  Eat = 'eat',
  Work = 'work',
  Socialize = 'socialize',
  Worship = 'worship',
  Leisure = 'leisure',
  Patrol = 'patrol'
}

/** Cyclic calendar weekday keys ordered sequentially starting on Monday. */
export enum WeekdayKind {
  Monday = 'mon',
  Tuesday = 'tue',
  Wednesday = 'wed',
  Thursday = 'thu',
  Friday = 'fri',
  Saturday = 'sat',
  Sunday = 'sun'
}

export const WEEKDAY_ORDER: ReadonlyArray<WeekdayKind> = [
  WeekdayKind.Monday,
  WeekdayKind.Tuesday,
  WeekdayKind.Wednesday,
  WeekdayKind.Thursday,
  WeekdayKind.Friday,
  WeekdayKind.Saturday,
  WeekdayKind.Sunday
];

export const PlaceTagPrefix = 'place:' as const;
export const PlaceTagHome = 'place:home' as const;
export const PlaceTagWorkplace = 'place:workplace' as const;
export const PlaceTagTavern = 'place:tavern' as const;
export const PlaceTagShrine = 'place:shrine' as const;
export const PlaceTagPatrolRoute = 'place:patrol_route' as const;

export const UTILITY_LEGACY_PRIORITY_STEP = 1000;
export const UTILITY_SCORE_BASE = 100;
export const DEFAULT_UTILITY_HYSTERESIS_BONUS = 15;
export const DEFAULT_THREAT_PROXIMITY_RADIUS = 10;
export const ROUTINE_PATROL_STEP_RADIUS = 6;
export const ROUTINE_LEISURE_WANDER_RADIUS = 3;
export const ROUTINE_WORK_SEARCH_RADIUS = 24;
export const ROUTINE_MEAL_NOURISHMENT_GAIN = 45;
export const ROUTINE_MEAL_SATIATION_GAIN = 400;
export const ROUTINE_SLEEP_REST_BONUS = 5;
export const SCHEDULE_OFFSCREEN_SLEEP_REST_RATE = 8;
export const SCHEDULE_OFFSCREEN_WORK_REST_DRAIN = 2;
export const SCHEDULE_OFFSCREEN_EAT_NOURISHMENT_GAIN = 25;
export const SCHEDULE_OFFSCREEN_SOCIAL_GAIN = 10;
```

`src/types/components/actor_components.types.ts`:
```ts
export interface UtilityConsiderationTrace {
  readonly kind: UtilityConsiderationKind;
  readonly rawInput: number;
  readonly curvedScore: number;
  readonly weight: number;
}

export interface UtilityBehaviorTrace {
  readonly behaviorId: string;
  readonly finalScore: number;
  readonly baseScore: number;
  readonly hysteresisApplied: number;
  readonly considerations: ReadonlyArray<UtilityConsiderationTrace>;
}

export interface UtilityDecisionSnapshot {
  readonly turn: number;
  readonly chosenBehaviorId: string;
  readonly activeActivityId?: string | undefined;
  readonly candidates: ReadonlyArray<UtilityBehaviorTrace>;
}

// On AIComponent:
export interface AIComponent {
  // ...existing fields...
  readonly lastBehaviorId?: string | undefined;
  readonly lastUtilitySnapshot?: UtilityDecisionSnapshot | undefined;
}

/** Bound anchor target in a specific area for one `place:*` semantic tag. */
export interface BoundPlaceAnchor {
  readonly areaId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly entityId?: EntityId | undefined;
}

/** Component defining an actor's daily/seasonal schedule template, overrides, and bound spatial places. */
export interface ScheduleComponent {
  readonly type: ComponentType.Schedule;
  readonly templateId?: string | undefined;
  readonly customBlocks?: ReadonlyArray<ScheduleBlock> | undefined;
  readonly boundPlaces: Readonly<Record<string, BoundPlaceAnchor>>;
  readonly currentActivityId?: string | undefined;
  readonly currentBlockLabel?: string | undefined;
  readonly lastScheduleSyncTurn?: number | undefined;
  readonly patrolWaypointIndex?: number | undefined;
}
```
And on `NeedsComponent`:
```ts
export interface NeedsComponent {
  readonly type: ComponentType.Needs;
  readonly needs: Readonly<Record<string, NeedMeterState>>;
  /** Global turn watermark recording up to which turn needs have already been evaluated. */
  readonly lastSyncTurn?: number | undefined;
}
```

`src/types/colony.types.ts`:
```ts
export interface PlaceAnchorEntry {
  readonly entityId?: EntityId | undefined;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly tags: ReadonlyArray<string>;
}

export interface ColonySimulationState {
  // ...existing fields...
  /** Area-scoped registry of discoverable `place:*` anchors (`areaId -> placeTag -> anchors[]`). */
  readonly placeAnchors?: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<PlaceAnchorEntry>>>>> | undefined;
}
```

`src/types/campaign/entity.ts` & `src/types/campaign/world.ts` & `src/types/campaign/meta.ts`:
- `UtilityConsiderationSchema`: `kind: z.nativeEnum(UtilityConsiderationKind)`, `curve: z.nativeEnum(ResponseCurveKind).default(ResponseCurveKind.Linear)`, `slope`, `exponent`, `midpoint`, `threshold`, `invert`, `weight`, optional parameters (`needId`, `activityId`, `tag`, `facet`, `placeTag`, `radius`).
- `ScheduleBlockSchema`: `startHour: z.number().int().min(0)`, `endHour: z.number().int().min(0)`, `dayPhases?: string[]`, `seasons?: ('spring'|'summer'|'autumn'|'winter')[]`, `weekdays?: WeekdayKind[]`, `festivalOnly?: boolean`, `festivalIds?: string[]`, `activityId: z.string().min(1)`, `placeTag?: string`, `jobTypeId?: string`, `applyVerb?: string`, `priority?: number`, `label?: string`.
- `ScheduleTemplateSchema`: `id`, `name`, `blocks: z.array(ScheduleBlockSchema)`.
- Extend `AIBehaviorEntrySchema` variants with optional `utilityWeight?: number`, `hysteresisBonus?: number`, `considerations?: UtilityConsideration[]`, plus add `{ behaviorId: z.literal('routine'), utilityWeight?, hysteresisBonus?, considerations?, weightModifiers? }`.
- Extend `OccupationSchema` with `defaultScheduleTemplateId?: z.string().min(1)`, `placeTag?: z.string().min(1)`.
- Extend `EntityTemplateSchema` with `scheduleId?: z.string().min(1)`, `scheduleOverrides?: z.array(ScheduleBlockSchema)`.
- Extend `RulesConfigSchema` with `calendarFestivals?: z.array(FestivalDefinitionSchema)` where `FestivalDefinitionSchema` declares `{ id, name, season?, dayOfSeason?, intervalDays? }`.
- Extend `CampaignDataSchema` with `schedules: z.record(z.string(), ScheduleTemplateSchema).default({})`.

---

### Step 2: Shared Engine SPOCs (3D HPA*, Place Anchors, Calendar & Needs Catch-Up)
**Files:**
- `src/ai/pathfinding_hpa.ts` (**Extend** — export `computeHpaStepForActor`)
- `src/ai/follow.behavior.ts` & `src/ai/labor.behavior.ts` (**Update** — delegate to `computeHpaStepForActor`)
- `src/systems/labor/job_blackboard.ts` (**Extend** — `createInitialColonyState` initializes `placeAnchors: {}`; export `registerPlaceAnchorInColony` / `getAreaPlaceAnchors`)
- `src/systems/world_clock.system.ts` (**Extend** — `getWeekdayForClockReading`, `getActiveFestivalIds`, `readCalendarContext`)
- `src/systems/psychology/needs.system.ts` (**Extend** — `syncActorNeedsToTurn`, `syncAllActorsNeedsToTurn`, `applyRoutineMealRecovery`, schedule-weighted offscreen closed-form delta)
- `src/systems/apply.system.ts` (**Update** — allow `'eat'` alongside `'apply' | 'drink'` for consumable food items if no reaction intercepts)

**Key Snippets:**

`src/ai/pathfinding_hpa.ts`:
```ts
export interface ActorHpaStepOptions {
  readonly stopAdjacent?: boolean | undefined;
  readonly isTileExtraBlocked?: ((x: number, y: number, z: number) => boolean) | undefined;
}

export function computeHpaStepForActor(
  state: Readonly<GameState>,
  entityId: EntityId,
  from: VoxelCoord,
  goal: VoxelCoord,
  options?: ActorHpaStepOptions
): { readonly dx: number; readonly dy: number; readonly dz?: number | undefined } | null {
  const stopAdjacent = options?.stopAdjacent ?? false;
  const cheb = Math.max(Math.abs(from.x - goal.x), Math.abs(from.y - goal.y));
  if (stopAdjacent && cheb <= 1 && from.z === goal.z) return null;
  if (!stopAdjacent && from.x === goal.x && from.y === goal.y && from.z === goal.z) return null;
  // Reuses getEntityMovementModes, getMapZBounds, canTraverseVerticalTiles, canTraverseTile,
  // hard-corner diagonal guard, and computeHierarchicalNextStep.
}
```
Wait: `follow.behavior.ts:computeNextStepToward` additionally enforces `isTileBlockedByActor` + footprint squeezing (`isStepPassable`). `computeHpaStepForActor` can accept an optional `checkActorOccupancy?: boolean` (default `true` for actor behaviors, preserving exact `follow` and `labor` behavior without duplicating pathfinding loops!).

`src/systems/psychology/needs.system.ts` (Monotonic Needs Sync):
```ts
export function syncActorNeedsToTurn(
  state: GameState,
  entityId: EntityId,
  targetTurn: number,
  options?: {
    readonly offscreenSchedule?: ScheduleComponent | undefined;
  }
): GameState {
  const needsComp = getComponent(state, entityId, ComponentType.Needs) as NeedsComponent | undefined;
  if (!needsComp) return state;
  const prevTurn = needsComp.lastSyncTurn ?? 0;
  const elapsedTurns = Math.max(0, Math.floor(targetTurn - prevTurn));
  if (elapsedTurns <= 0) return state;

  const intervals = elapsedTurns / NEEDS_TURN_INTERVAL;
  if (options?.offscreenSchedule) {
    // Closed-form schedule-weighted estimate using elapsed hours across blocks
    return applyClosedFormScheduleNeedsDelta(state, entityId, needsComp, prevTurn, targetTurn, options.offscreenSchedule);
  }

  // Whole-interval discrete tick + fractional preservation via aligned watermark
  const wholeIntervals = Math.floor(elapsedTurns / NEEDS_TURN_INTERVAL);
  if (wholeIntervals <= 0) return state;
  const syncedTurn = prevTurn + wholeIntervals * NEEDS_TURN_INTERVAL;
  let nextState = processActorNeedsTick(state, entityId, wholeIntervals);
  const latest = getComponent(nextState, entityId, ComponentType.Needs) as NeedsComponent | undefined;
  if (latest) {
    nextState = addComponent(nextState, entityId, { ...latest, lastSyncTurn: syncedTurn });
  }
  return nextState;
}
```
Notice how mathematically clean that watermark (`prevTurn + wholeIntervals * NEEDS_TURN_INTERVAL`) is:
- At turn 10: `0 -> 10` (`wholeIntervals = 1`, `lastSyncTurn = 10`).
- At turn 11..19: `elapsedTurns = 1..9 < 10`, returns immediately.
- At bulk jump `10 -> 115` (`targetTurn = 115`):
  - Offscreen `!FOV` actors take exact fractional closed-form schedule-weighted catch-up and stamp `lastSyncTurn = 115`.
  - In-FOV actors run `syncActorNeedsToTurn` with `targetTurn = 115`, applying `Math.floor((115 - 10) / 10) = 10` intervals once (`lastSyncTurn = 110`), leaving `5` turns seamlessly carried into turn `120`!
- **Zero skip flags, zero `isBulk` conditionals, zero double-ticks!**

---

### Step 3: `ScheduleComponent` Resolution & Place Anchor System
**File:** `src/systems/schedule.system.ts` (**Create**)

**Exports & Logic:**
- `resolveActorScheduleBlocks(state, schedule)`: merges `campaign.schedules[schedule.templateId]?.blocks` with `schedule.customBlocks` (`customBlocks` override by `[startHour, endHour]` or replace when templateId omitted; custom-first priority on tie).
- `matchesScheduleHourWindow(hour, startHour, endHour, hoursPerDay)`: handles both normal (`[8, 17)`) and wrap-around midnight (`[22, 6)` -> `hour >= 22 || hour < 6`) cleanly using modulo `hoursPerDay`.
- `resolveActiveScheduleBlock(state, schedule, turnOffset?)`:
  - Reads `WorldClockReading`, `SeasonalCalendarReading`, `WeekdayKind`, and active `festivalIds`.
  - Evaluates all blocks matching `(hour window)` AND optional `(dayPhases)` AND `(seasons)` AND `(weekdays)` AND `(festivalOnly / festivalIds)`.
  - Returns highest `priority` (then `customBlocks` precedence, then specificity count `festivalIds + weekdays + seasons + dayPhases`).
- `syncAreaPlaceAnchors(state, areaId?)`:
  - Scans active entities in `state.entities` (workshops, shops, shrines/altars, furniture with `place:*` tags, `furniture:bed`, `portal`, `roleTags`) and tiles/area tags, updating `state.colonyState.placeAnchors[areaId]` so town & colony anchors are indexed cleanly without hardcoding coordinates.
- `bindActorSchedulePlaces(state, entityId, originHint?)`:
  - Ensures `ScheduleComponent.boundPlaces` maps key tags (`place:home`, `place:workplace`, `place:tavern`, `place:shrine`, `occupation.placeTag`, plus any `place:*` referenced by the actor's schedule blocks) to deterministic nearest/matching `PlaceAnchorEntry` coordinates in the area (falling back to spawn home / origin coordinate for `place:home`).
- `resolveScheduleTargetCoord(state, entityId, block)`:
  - Resolves target `BoundPlaceAnchor` for `block.placeTag ?? defaultPlaceTagForActivity(block.activityId)` across `schedule.boundPlaces` first, then `colonyState.placeAnchors[currentAreaId]`.

---

### Step 4: Utility AI Scorer, Hysteresis & `routine.behavior.ts`
**Files:**
- `src/ai/routine.behavior.ts` (**Create**)
- `src/systems/ai.system.ts` (**Update**)

**Utility Scoring & Hysteresis (`src/systems/ai.system.ts`):**
- Preserve 100% backward compatibility:
  - Base score per entry = `entry.utilityWeight ?? (profile.behaviors.length - index) * UTILITY_LEGACY_PRIORITY_STEP`.
  - When `entry.considerations` is present and non-empty, evaluate each `UtilityConsideration`:
    - Read normalized `[0..1]` `rawInput` via exhaustive `switch (consideration.kind)` (`assertNever`):
      - `NeedDeficit`: `(max - current) / max` for `needId` (1.0 when starving/exhausted, 0 when full).
      - `ScheduleMatch`: `1` if actor's active `ScheduleBlock.activityId` (or `activeBlock.activityId === consideration.activityId`) matches, else `0`.
      - `ThreatProximity`: distance to closest hostile within `radius ?? DEFAULT_THREAT_PROXIMITY_RADIUS` -> `1 - dist / radius` (`0` if none).
      - `HpRatio`: `fighter.hp / fighter.maxHp`.
      - `AllyHpLow`: `1 - minAllyHpRatio` within `radius ?? 8`.
      - `BondPresent`: inspects `ControllerLinkComponent` allies + `MemoryComponent.relationshipAxes` (`> 0` affinity with nearby allies within radius -> clamped `[0..1]`, cleanly `0` if none exist; ready for M204 deepening).
      - `TraitTag`: `1` if actor `Tags` or `Traits` contains `consideration.tag`, else `0`.
      - `FacetValue`: `(facets[facet] ?? 50) / 100`.
      - `PlaceTagMatch`: `1` if active schedule block or actor is near `placeTag`, else `0`.
      - `Cohesion`: fraction of nearby living squad/faction allies within radius.
    - Evaluate response curve (`evaluateResponseCurve(rawInput, consideration)`):
      - `Linear`: `clamp01(slope * x + (1 - slope) * 0)` -> standard linear scaled with `invert`.
      - `Quadratic`: `clamp01(Math.pow(x, exponent))`.
      - `Logistic`: `clamp01(1 / (1 + Math.exp(-slope * (x - midpoint))))`.
      - `Threshold`: `x >= threshold ? 1 : 0`.
      - Combine multiplicative/geometric mean or weighted sum cleanly (`entryScore += curvedScore * weight * UTILITY_SCORE_BASE`).
  - **Hysteresis (`anti-thrashing`)**: if `ai.lastBehaviorId === entry.behaviorId`, add `entry.hysteresisBonus ?? DEFAULT_UTILITY_HYSTERESIS_BONUS` (only when `considerations` are active or `hysteresisBonus` is configured so legacy static-priority profiles never pin an exhausted fallback).
  - Stamp `AIComponent.lastBehaviorId` & `AIComponent.lastUtilitySnapshot` cleanly on return!
  - Register `routine: routineBehavior` in `BEHAVIOR_REGISTRY` and support `routineBehaviorWithState(nextState, entityId, params)` (just like `selectAndReserveLaborAction` for `labor`) so reserving labor jobs during scheduled `work` or updating `ScheduleComponent.patrolWaypointIndex` commits cleanly to returned `GameState`.

**`src/systems/ai.system.ts` Utility AI Integration Snippet:**
```ts
const scoreConsideration = (state: GameState, entityId: EntityId, c: UtilityConsideration, ctx: UtilityEvalContext): UtilityConsiderationTrace => {
  const rawInput = clamp01(evaluateConsiderationInput(state, entityId, c, ctx));
  const curvedScore = clamp01(evaluateResponseCurve(rawInput, c));
  return { kind: c.kind, rawInput, curvedScore, weight: c.weight };
};

// Per entry:
const hasUtility = (entry.considerations?.length ?? 0) > 0 || entry.utilityWeight !== undefined;
const baseScore = entry.utilityWeight ?? (profile.behaviors.length - index) * UTILITY_LEGACY_PRIORITY_STEP;
const considerationTraces = (entry.considerations ?? []).map((c) => scoreConsideration(nextState, entityId, c, ctx));
const considerationsSum = considerationTraces.reduce((sum, t) => sum + t.curvedScore * t.weight * UTILITY_SCORE_BASE, 0);
const hysteresisApplied = hasUtility && ai.lastBehaviorId === entry.behaviorId
  ? (entry.hysteresisBonus ?? DEFAULT_UTILITY_HYSTERESIS_BONUS)
  : 0;
const finalScore = baseScore + considerationsSum + facetScore + hysteresisApplied;
```
And register `routine: routineBehavior` in `BEHAVIOR_REGISTRY`, routing `entry.behaviorId === 'routine'` through `selectRoutineActionWithState(nextState, entityId, params)` (analogous to `selectAndReserveLaborAction`) so reservation/patrol state updates commit cleanly alongside `AIComponent.lastBehaviorId` & `lastUtilitySnapshot`.

**`src/ai/routine.behavior.ts` Activity Dispatch Snippet:**
```ts
switch (activityKind) {
  case ScheduleActivityKind.Work: {
    const preferredCoord = resolveScheduleTargetCoord(state, entityId, block);
    const laborRes = selectAndReserveLaborAction(state, entityId, ROUTINE_WORK_SEARCH_RADIUS, {
      ...(preferredCoord ? { preferredTargetCoord: preferredCoord } : {}),
      ...(block.jobTypeId ?? laborProfile?.primaryJobTypeId ? { preferredJobTypeId: block.jobTypeId ?? laborProfile?.primaryJobTypeId } : {})
    });
    if (laborRes.intent !== null) return laborRes;
    return moveTowardTargetOrFallback(laborRes.state, entityId, preferredCoord, true);
  }
  case ScheduleActivityKind.Eat: {
    const edibleId = findEdibleInventoryItemId(state, entityId);
    if (edibleId !== undefined) {
      return { state, intent: { type: IntentType.Apply, entityId, verb: PsychologyVerb.Eat, target: { type: 'item', itemEntityId: edibleId } } };
    }
    const mealCoord = resolveScheduleTargetCoord(state, entityId, block, [PlaceTagTavern, PlaceTagHome]);
    return arriveAndApplyMeal(state, entityId, mealCoord);
  }
  case ScheduleActivityKind.Worship:
    return navigateAndInteractWithTagOrAltar(state, entityId, resolveScheduleTargetCoord(state, entityId, block, [PlaceTagShrine]), PsychologyVerb.Pray);
  case ScheduleActivityKind.Sleep:
    return navigateAndRestAtAnchor(state, entityId, resolveScheduleTargetCoord(state, entityId, block, [PlaceTagHome]));
  case ScheduleActivityKind.Patrol:
    return advancePatrolWaypointStep(state, entityId, schedule);
  case ScheduleActivityKind.Socialize:
  case ScheduleActivityKind.Leisure:
    return navigateAndMingleAtAnchor(state, entityId, resolveScheduleTargetCoord(state, entityId, block, [PlaceTagTavern]), pos);
}
```

---

### Step 5: Analytical LOD Catch-Up SPOC & 3 Wake Boundary Integrations
**Files:**
- `src/systems/physics/chunk_catchup.ts` (**Extend** — export `applyAnalyticalActorCatchUp(state, candidateEntityIds?)`)
- `src/systems/map/chunk_streaming.ts` (**Update** — after `wakeEntitiesForChunks`, call `applyAnalyticalActorCatchUp(nextState, wokenEntityIds)` when waking evicted chunk actors)
- `src/systems/map.system.ts` (**Update** — call `syncAreaPlaceAnchors` + `bindActorSchedulePlaces` after waking area entities; call `applyAnalyticalActorCatchUp(nextState)` **after** `updateExploredTiles(nextState)` so `state.cachedFov` accurately reflects player's landing FOV!)
- `src/core/simulation_cadence.ts` (**Update** — replace `processActorPsychologyTick(nextState, 1)` with `syncAllActorsNeedsToTurn(nextState, globalTurn)` + `evaluateAllActorsPsychologyMood(nextState)`)
- `src/systems/world_time_skip.ts` (**Update** — `stepBulkMacroCadence` calls `evaluateAllActorsPsychologyMood(stepped)` instead of `processActorPsychologyTick`; `advanceWorldTimeBulk` & `advanceWorldTimeBulkAsync` call `processHungerTick` then `applyAnalyticalActorCatchUp(nextState)` at completion)

**Integration Snippets (`simulation_cadence.ts`, `world_time_skip.ts`, `map.system.ts`, `chunk_catchup.ts`):**
```ts
// simulation_cadence.ts (processTier2LocalCadence):
if (didGlobalTurnAdvance && globalTurn % LOCAL_NARRATIVE_TICK_INTERVAL === 0) {
  nextState = tickPendingKnowledge(nextState);
  nextState = tickPendingRumors(nextState);
  nextState = cullStaleAndConfirmedRumors(nextState);
  nextState = processPersonalitySystem(nextState);
  nextState = syncAllActorsNeedsToTurn(nextState, globalTurn);
  nextState = evaluateAllActorsPsychologyMood(nextState);
}

// world_time_skip.ts (stepBulkMacroCadence):
if (t % LOCAL_NARRATIVE_TICK_INTERVAL === 0) {
  stepped = tickPendingKnowledge(stepped);
  stepped = tickPendingRumors(stepped);
  stepped = cullStaleAndConfirmedRumors(stepped);
  stepped = processPersonalitySystem(stepped);
  stepped = evaluateAllActorsPsychologyMood(stepped);
}
// End of advanceWorldTimeBulk / advanceWorldTimeBulkAsync:
if (playerId !== undefined && advanced > 0) {
  nextState = processHungerTick(nextState, playerId, advanced * STANDARD_ENERGY_PER_TURN);
}
if (advanced > 0) {
  nextState = applyAnalyticalActiveGridCatchUp(nextState, advanced);
  nextState = applyAnalyticalActorCatchUp(nextState);
  nextState = flushMacroWorldSyncForBulkTurns(nextState);
}

// map.system.ts (tail of processChangeAreaIntent):
nextState = syncAreaPlaceAnchors(nextState);
for (const wakeId of nextState.entities) {
  if (getComponent(nextState, wakeId, ComponentType.Schedule) !== undefined) {
    nextState = bindActorSchedulePlaces(nextState, wakeId);
  }
}
const exploredState = updateExploredTiles(nextState);
const caughtUpState = applyAnalyticalActorCatchUp(exploredState);
return { state: caughtUpState, success: true };
```

**Critical Visibility Invariant:**
In `applyAnalyticalActorCatchUp(state, candidateEntityIds?)`:
- For each candidate actor with `ScheduleComponent` or `NeedsComponent`:
  - `isVisibleToPlayer = pos !== undefined && isTileKeyInFov(state, pos.x, pos.y, pos.z ?? 0)` (note: `state.cachedFov` is populated whenever player FOV has run).
  - If **offscreen** (`!isVisibleToPlayer`) and actor is non-player, alive, has `ScheduleComponent`, and is not actively hostile/in-combat:
    - Resolve active block at `state.globalTurn` via `resolveActiveScheduleBlock`.
    - Relocate actor deterministically onto `resolveScheduleTargetCoord` (or nearest free walkable adjacent tile) and update `spatialIndex`!
    - Sync `NeedsComponent` via `syncActorNeedsToTurn(state, entityId, state.globalTurn, { offscreenSchedule: schedule })` (closed-form schedule-weighted estimate).
  - If **onscreen** (`isVisibleToPlayer`) or player actor:
    - Never teleport!
    - Sync `NeedsComponent` monotonically via `syncActorNeedsToTurn(state, entityId, state.globalTurn)`.

---

### Step 6: Spawner, Loader & Save/Hydration Plumbing
**Files:**
- `src/core/ecs/ecs_spawner.ts` (**Update** — resolve `scheduleId` precedence: `template.scheduleId` -> `occupation?.defaultScheduleTemplateId` -> if `template.scheduleOverrides` alone, still create `ScheduleComponent`; bind initial `boundPlaces` if `placeAnchors` exist; stamp initial `NeedsComponent.lastSyncTurn = state.globalTurn ?? 0`).
- `src/core/loader.ts` (**Update** — fetch optional `schedules.json`, fallback `{}`).
- `src/core/save.ts` (**Update** — strip transient `AIComponent.lastUtilitySnapshot` in `serializeGameState` across active, dormant area, persistent, and evicted chunk entities; normalize `placeAnchors: colony?.placeAnchors ?? {}` in `normalizeColonyStateForV1`).

---

### Step 7: Editor, Validators, Prompt-Kit & SSOT Registries
**Files:**
- `src/constants/campaign.constants.ts` (`AUTHORING_LEVELS.schedules = 'Blueprint'`)
- `src/rendering/editor/editor_config.ts` (`CAMPAIGN_CATEGORY_META.schedules = { groupId: 'actors', label: 'Schedules' }`)
- `src/editor/reference_index.ts` (add `'schedule'` reference kind; map `EntityTemplate.scheduleId`, `Occupation.defaultScheduleTemplateId`, etc.)
- `src/rendering/ui/ui_utils.ts` (handle `'schedule'` in `resolveOptionsByKind`)
- `src/editor/campaign_validator.ts` & `src/editor/validator/entity.validator.ts` (`KNOWN_COMPONENT_TYPE_MAP[ComponentType.Schedule] = true`, validate schedule template refs, hour ranges, utility consideration facet/need refs)
- `src/editor/workspace_file_service.ts` & `src/editor/blank_slate_campaign.ts` (`schedules.json` persistence + empty `{}` slate)
- `scripts/run-validator.ts` & `scripts/generate-ai-prompt-kit.ts` & `docs/ssot/ssot_console.json`

---

### Step 8: Developer Debug Inspector (`DebugOverlay.tsx`)
**File:** `src/rendering/ui/modals/DebugOverlay.tsx` (**Update**)
- Under cursor inspection (`cursorX`, `cursorY`, `cursorZ`), inspect actors with `AIComponent` / `ScheduleComponent` and render their `lastUtilitySnapshot` (chosen behavior, final score, consideration breakdown: `kind: raw -> curved × weight`) and active `ScheduleComponent` block (`activityId`, `currentBlockLabel`, bound place coords). Zero HUD/live canvas clutter (`UIMode.Debug` only).

---

### Step 9: Tier 3 Campaign Content (`shroudgarde` Showcase + `default` Minimal Test Fixtures)
**Files:**
- `public/data/campaigns/default/schedules.json` (**Create** — minimal `villager_daily` fixture), `ai.json`, `occupations.json`, `entities.json` (ensure `quarry_mason` or test villager cleanly carries minimal utility/schedule fixture without altering existing combat mob profiles).
- `public/data/campaigns/shroudgarde/schedules.json` (**Create** — `town_guard_shift`, `innkeeper_daily`, `smith_daily`, `villager_daily`, including seasonal/weekday/festival blocks), `rules.json` (`calendarFestivals`), `ai.json` (utility-scored `village_guard_utility`, `town_resident_utility`), `occupations.json` (`defaultScheduleTemplateId` + `placeTag`), `entities.json` (attach `place:*` tags to village shrines/beds/hearths/forges/tavern tables and town schedules to `constable_derek`, `barkeep_bertram`, `villager_subverted`), `areas.json` (ensure starting town hub spawns tagged place anchors / furniture cleanly).

---

### Step 10: Live-Pipeline Test Suite (`tests/phase53_m202_utility_ai_schedules.test.ts`)
Per `Rule #22`, tests exercise live `loadCampaignFromDisk`, `buildGameState`, `spawnEntity`, `processAITurn`, `applyAction`, `advanceWorldTimeBulk`, `processChangeAreaIntent`, `updateStreamingWorldWindow`, `serializeGameState`, and `deserializeGameState`:
1. **Response Curves & Backward Compatibility:** All 4 `ResponseCurveKind` curves (`Linear`, `Quadratic`, `Logistic`, `Threshold`) + hysteresis anti-thrashing + legacy `behaviors` ordering invariance without `considerations`.
2. **Schedule Matching:** Modulo-24h windows (including wrap-around midnight `[22, 6)`), `dayPhases`, `seasons`, `WeekdayKind` cycles, and `RulesConfig.calendarFestivals` precedence + `EntityTemplate.scheduleOverrides` > `scheduleId` > `occupation.defaultScheduleTemplateId`.
3. **3D HPA* Routine Navigation & Real Verbs:** Multi-step movement & real `IntentType.Apply` (`eat`, `pray`, `work` blackboard job / workplace tending, `sleep` bed recovery, `patrol` multi-waypoint loop).
4. **Zero-Guard Needs & 3-Boundary Analytical Catch-Up:**
   - Needs monotonicity (`lastSyncTurn`) across active turns + `advanceWorldTimeBulk` -> zero double-ticking.
   - Offscreen (`!FOV`) NPC teleports analytically onto bound scheduled `place:*` anchor + closed-form schedule-weighted needs on bulk time skip, area re-entry (`processChangeAreaIntent`), and chunk wake (`updateStreamingWorldWindow`).
   - Onscreen (`in FOV`) NPC never teleports during bulk skip and updates closed-form needs cleanly.
5. **Save Normalization & Debug Telemetry:** `lastUtilitySnapshot` is populated by `processAITurn`, stripped in `serializeGameState`, and preserved cleanly across `ScheduleComponent` save/load roundtrips.

---

## 4. Verification Checklist (Post-Implementation `AGENTS.md` §1 Steps 8–12)
1. Audit generated code against `./docs/implementation_plan.md` & `AGENTS.md` Rules #10–23.
2. Execute full 8-stage pipeline: `verify.sh` / individual checks (`tsc --noEmit`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`).
3. Re-verify Cascading Effects Matrix & inspect `docs/ssot/ssot_console.json` -> regenerate `docs/SSOT_CONSOLE.md` via `bun scripts/map-codebase.ts`.
4. Update `docs/ARCHITECTURE.md`, `docs/MILESTONES.md`, and suggest a concrete manual play-test scenario in `shroudgarde`.
