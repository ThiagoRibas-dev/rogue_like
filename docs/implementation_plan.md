# Milestone 212 — Phase 2 Implementation Plan
**Scope:** `LifeCycleComponent`, PHB Aging Stage Tables, `HouseholdRecord`, Cartridge-Controlled Reproduction & Weighted Crossbreeding, Taming / Capture / Juvenile Domestication

**Confirmed Phase 1 Decisions (`./docs/research_notes.md`):**
1. Calendar year scale defaults to `DAYS_PER_SEASON * SEASONS_PER_YEAR = 120` days/year (overridable via `rules.lifeSim.daysPerYear`), matching `readSeasonalCalendar` and Ring-2 `macroWorld.legends`; animals/livestock author explicit `minAgeDays` for playable maturation.
2. PHB Table 6–5 cumulative aging modifiers (`-1/+1` Middle, `-3/+2` Old, `-6/+3` Venerable) project at Horizon 3 via `collectActiveLifeStageEffects` (`sourcePath: "lifecycle:stage/<stageId>/<id>"`) with exact SRD *Timeless Body* penalty-locking (`agingPenaltiesLockedAtStageId`); true dragons (`ageCategoryId` / `rhdProgression.tiers`) are exempted from humanoid aging frailty.
3. Live-bearing species store `gestation` on the mother's `LifeCycleComponent`; oviparous species (`birthMode: 'egg'`) lay a physical `ItemComponent` egg carrying `LifeCycleComponent.eggIncubation` that hatches on monotonic catch-up (leaving M210 unfertilized culinary eggs untouched).
4. Save schema remains at `CURRENT_SAVE_SCHEMA_VERSION = 5` (`GameState.households` defaults to `{}` on load), with full foreign-key registration in `save.ts` and head-succession cleanup in `death.system.ts`.
5. `TrapComponent` gains an optional declarative `captureProfile` (non-lethal restraint), and food-taming, D&D 3.5e *Wild Empathy* (via declarative `scalingPoolContribution` + `grantedTags`), M211's `rearWildCreatureCheck`, and juvenile-to-adult domestication unify onto `executeSocialAction` + `ControllerLinkComponent`.

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

With concrete TypeScript interfaces, Zod schemas, and call flows drafted, each Phase 1 generalization was re-tested at the code level:

| Generalization | Concrete Code-Level Re-Evaluation | Reuse Contract | Explicit Non-Goals |
| :--- | :--- | :--- | :--- |
| **`LifeCycleComponent` + `stage_tables.json` + `collectActiveLifeStageEffects`** | **Validated.** Mirroring `bond_synergies.ts` and `religion.system.ts` keeps Tier 1 `age_stage.system.ts` 100% downward-dependency safe (`lint:arch`) while letting both `dnd35e_dag_adapter.ts` and `classic_stats.ts` project aging modifiers + `RuleOverride`s + `lifecycle:*` tags at Horizon 3 with `O(1)` DAG cache invalidation (`computeLifeStageCacheSignature`). | Any actor or incubating egg may carry `LifeCycleComponent`. `syncActorLifeCycleToTurn` advances stage, locks *Timeless Body* floor, triggers max-age natural death (`CauseOfDeath = 'old_age'`), resolves live birth / egg laying / egg hatching, and evaluates juvenile→adult domestication idempotently in `O(1)` elapsed time. | Does **not** mutate Horizon-1 `levelHistory`, Horizon-2 `abilityScores.base`, or Dragon `ageCategoryId` / `rhdProgression.tiers`. Does **not** run per-turn loops (catch-up only). |
| **`GameState.households: Record<string, HouseholdRecord>` + `household.system.ts`** | **Validated.** Keeping `HouseholdRecord` as a flat ID-referenced record at `GameState.households` avoids coupling with `SettlementSiteState` (which is keyed by `areaId` and requires a founded homestead) and keeps Ring-2 `MacroWorldState` payloads untouched. | Canonical SPOC (`createHousehold`, `getActorHousehold`, `addHouseholdMember`, `removeHouseholdMember`, `addHouseholdLivestock`, `pruneDeadActorFromHouseholds`, `transferHouseholdHead`). Consumed by `exclusivity.ts`, `reproduction.system.ts`, `death.system.ts`, `save.ts`, and future M213 heir succession. | Does **not** store spatial cells, crop plots, pasture forage, or settlement taxes (owned by `ColonySimulationState`). Does **not** replace `FactionComponent`. |
| **`reproduction.system.ts` + `species_compatibility.json` + `RulesetContract.resolveReproductionParams`** | **Validated.** Separating generic biological eligibility, additive `fertility`/`virility` evaluation, weighted `OffspringOutcomeEntry` selection, parental facet/value/preference blending, and kinship bond wiring (Tier 1) from ruleset fertility stacking & `applyCreatureTemplate` (Tier 2) eliminates any upward imports while passing the New Content Mod test cleanly. | `resolveReproductionAttempt(state, parentAId, parentBId, options)` is the single SPOC for both humanoid intimacy conception (`spend_the_night`) and livestock/creature breeding. Effective `fertility <= 0` or `virility <= 0` strictly guarantees 0% conception. | Does **not** generate explicit adult text or bypass `rules.lifeSim.intimacyMode` / `fertilityMode`. Does **not** hardcode hybrid templates in Tier 1. |
| **Carryable Incubating Egg Entity (`ItemComponent` + `LifeCycleComponent.eggIncubation`)** | **Validated.** Storing `EggIncubationRecord` inside `LifeCycleComponent` on a real `ItemComponent` entity avoids inventing a separate `EggComponent` while allowing both floor/nest eggs (`applyColonyAreaCatchUp`) and carried inventory eggs (`applyAnalyticalActorCatchUp`) to hatch deterministically via one SPOC (`hatchIncubatingEgg`). | Any item entity with `LifeCycleComponent.eggIncubation` hatches at `globalTurn >= hatchTurn`, spawning the newborn at the egg's tile (or carrier's adjacent free tile), wiring `parent`/`child` bonds and household enrollment, and removing the egg item. | Does **not** interfere with unfertilized culinary eggs from M210 `collect_egg` (which have no `LifeCycleComponent`). Does **not** pre-spawn invisible hidden actors inside eggs. |
| **Unified Taming Pipeline (`ControllerLinkComponent` + `TrapComponent.captureProfile` + `executeSocialAction`)** | **Validated.** Extending `ControllerLinkComponent` (`bondStrength`, `domesticated`, `careNeedIds`, extended roles) and routing capture snares (`processTraps`), `feed_wild_beast`, `wild_empathy`, and `rear_wild_beast` through `executeSocialAction` + M211's `rearWildCreatureCheck` completely eliminates parallel taming systems. | `updateControllerLink` preserves every M211 + M212 field. `executeSocialAction` gates all beast-taming actions through `evaluateActorInterpersonalEligibility(..., 'taming')` and delegates D&D 3.5e *Wild Empathy* / *Handle Animal* rearing via `RulesetContract.resolveTamingCheck?`. | Does **not** rewrite M211's `handle_animal_resolver.ts` trick/purpose/push checks or `command_authority.ts` matrices. |

---

## 2. SPOC & Reuse Table (with Old-Brain Eviction)

New and extended SPOC units are scheduled in **Steps 1–3** before any downstream callers or Cartridge hooks consume them.

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Life-Stage Table Lookup & Horizon-3 Overlay Projection** | **Create:** `src/systems/lifecycle/age_stage.system.ts` (`resolveLifeStageTable`, `syncActorLifeCycleToTurn`, `collectActiveLifeStageEffects`, `computeLifeStageCacheSignature`) | `chunk_catchup.ts`, `dnd35e_dag_adapter.ts`, `classic_stats.ts`, `ecs_spawner.ts`, `exclusivity.ts`, `reproduction.system.ts` | Prevents duplicated age math, prevents mutating base ability scores, and enforces single `sourcePath: "lifecycle:stage/<stageId>/<id>"` provenance. |
| **Household Registry & Membership Lookup** | **Create:** `src/systems/social/household.system.ts` (`createHousehold`, `getActorHousehold`, `addHouseholdMember`, `removeHouseholdMember`, `addHouseholdLivestock`, `pruneDeadActorFromHouseholds`, `transferHouseholdHead`) | `exclusivity.ts`, `reproduction.system.ts`, `death.system.ts`, `save.ts` | **Old-Brain Eviction:** Replaces ad-hoc `getActorHouseholdIdentifier` tag/schedule guessing in `exclusivity.ts:458` with canonical `getActorHousehold(state, actorId)` (retaining legacy fallback only when actor has no `HouseholdRecord`). |
| **Reproduction, Fertility/Virility & Weighted Crossbreeding** | **Create:** `src/systems/lifecycle/reproduction.system.ts` (`resolveReproductionAttempt`, `deliverDueGestation`, `hatchIncubatingEgg`, `blendOffspringPsychology`) | `social_action_executor.ts` (`spend_the_night`), `chunk_catchup.ts`, `pasture.system.ts` | Single biological/hybrid offspring pipeline shared by humanoids, livestock, and monsters; guarantees `fertility <= 0` contraception everywhere. |
| **Monotonic `O(1)` World Time Catch-Up** | **Extend:** `src/systems/physics/chunk_catchup.ts` (`applyAnalyticalActorCatchUp`, `applyColonyAreaCatchUp`) | Already called by all 4 time-progression sites (`simulation_cadence.ts`, `map.system.ts`, `world_time_skip.ts`, `chunk_streaming.ts`) | Eliminates any need for per-turn aging/gestation loops; works identically across active turns, rest, area switches, and chunk wakes. |
| **ControllerLink State Mutation** | **Extend:** `src/systems/companion_commands.system.ts` (`updateControllerLink`) | `social_action_executor.ts`, `age_stage.system.ts`, `handle_animal_resolver.ts`, `pasture.system.ts` | Prevents silently dropping `bondStrength`, `domesticated`, `careNeedIds`, `trainedTricks`, or `gambits` during updates. |
| **D&D 3.5e Handle Animal Rearing** | **Reuse / Minor Extend:** `src/rulesets/dnd35e/handle_animal_resolver.ts` (`rearWildCreatureCheck`) | `src/rulesets/dnd35e/lifecycle_resolver.ts` (`resolveDnD35eTamingCheck`) → `social_action_executor.ts` | Prevents duplicating DC `15 + HD` / `30 + HD` rearing checks; stamps `domesticated: true` & initial `bondStrength`. |
| **D&D 3.5e Inherited Template Composition** | **Reuse:** `src/rulesets/dnd35e/templates.ts` (`applyCreatureTemplate`, `validateTemplatePrerequisites`) | `src/rulesets/dnd35e/lifecycle_resolver.ts` (`onDnD35eOffspringSynthesized`) | Reuses full SRD template engine (`half_dragon_*`, `half_celestial`, `half_fiend`, `celestial`, `fiendish`) with zero duplicated stat logic. |
| **Interpersonal Eligibility Gate** | **Reuse / Minor Extend:** `src/systems/social/exclusivity.ts` (`evaluateActorInterpersonalEligibility`) & `src/rulesets/dnd35e/skills/attitude_projection.ts` | `reproduction.system.ts`, `social_action_executor.ts` | Ensures juvenile lock (`LifeCycleComponent` stage `isJuvenile`), `lifeSim.fertilityMode`, and ontological exclusions apply consistently across all social & breeding entry points. |
| **Capture Traps** | **Extend:** `src/systems/trigger/systemic.ts` (`processTraps`) | Movement/step trap pipeline (`movement.system.ts` / `turn.system.ts`) | Reuses existing trap visibility, `resetByEntityId` friendliness guard, and `applyStatusEffect` without bespoke trap scripts. |
| **Save Orphan Pruning & High-Water-Mark ID Safety** | **Extend:** `src/core/save.ts` (`collectExtraReferencedEntityIds`, `pruneOrphanEntities`, `computeSafeNextEntityId`, `serializeGameState`, `deserializeGameState`) | Save/load round-trips | Prevents orphan household/gestation/egg entity IDs and prevents `nextEntityId` collisions. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :---: |
| **PHB Racial Aging Thresholds & Stat Penalties** | `if (raceId === 'elf') ... else if (raceId === 'human') ...` | `stage_tables.json` (`LifeStageTableSchema`) mapping `stageTableId` → ordered `stages[]` (`minAgeDays` or `minAgeYears`, `isJuvenile`, `canReproduce`, `modifiers[]` with `category: 'physical_aging_penalty' \| 'mental_aging_bonus' \| 'general'`, `ruleOverrides[]`, `grantedTags[]`) + `maxAgeBaseYears` / `maxAgeDice` / `maxAgeBaseDays` + `mortalityEnabled` + `progressionMode: 'standard' \| 'rhd_tier_external'`. | **Yes** |
| **Druid 15 / Monk 17 *Timeless Body*** | `if (classId === 'druid' && level >= 15) ...` | Declarative `ruleOverrides` on `timeless_body` feature in `druid.json` & `monk.json`: `{ ruleKey: 'freeze_aging_penalties', value: true }` and `{ ruleKey: 'immune_magical_aging', value: true }`. Any modded class/feat/item emitting `freeze_aging_penalties` locks `LifeCycleComponent.agingPenaltiesLockedAtStageId` automatically. | **Yes** |
| **Druid / Ranger / Totemist *Wild Empathy*** | `if (trackId === 'druid' \|\| trackId === 'ranger')` | Declarative `scalingPoolContribution: { poolId: 'wild_empathy_effective_level', multiplier: 1, offset: 0, minClassLevel: 1 }` and `grantedTags: ['capability:wild_empathy']` on `wild_empathy` in `druid.json`, `ranger.json`, `totemist.json`. Resolver checks `scalingPools['wild_empathy_effective_level']` + CHA mod + `-4` penalty when target has `type:magical_beast` & `INT 1–2`. | **Yes** |
| **Contraception, Sterility & Fertility Boosts** | `isSterile: boolean` or `if (hasStatus('contraceptive'))` | Additive `StatModifier`s targeting `'fertility'` and `'virility'` (`Rule #17`), evaluated via `resolveTypedModifiersWithBreakdown` (D&D 3.5e) or Console additive sum (Classic) over stage modifiers, status effects, equipped items, and traits. Baseline `100`; effective `<= 0` guarantees 0% conception. | **Yes** |
| **Weighted Crossbreeding & Egg Laying** | Hardcoded `if (elf && human) return 'half_elf'` | `species_compatibility.json` (`SpeciesCompatibilityRuleSchema`) declaring unordered species tag/ID pairs (`speciesA`, `speciesB`), `baseConceptionChance`, `birthMode: 'live' \| 'egg'`, `gestationDays`, `layingDays?`, `incubationDays?`, `eggItemId?`, and `outcomes: OffspringOutcomeEntry[]` (`weight`, `templateId`, `raceId?`, `appliedTemplateIds?`, `stageTableId?`, `speciesTag?`). Default fallback when no rule matches: same-species only (`speciesA === speciesB`). | **Yes** |
| **Capture Snares / Non-Lethal Traps** | Hardcoded trigger script per trap template | Declarative `captureProfile` on `EntityTemplateSchema.trap` & `TrapComponent` (`restraintStatusId`, `durationTurns`, `allowedTargetTagsAny?`, `excludedTargetTagsAny?`, `bondPenaltyOnCapture?`). | **Yes** |

**Hot-Loop Zod Discipline (`Rule #5`):**
- `stage_tables.json` and `species_compatibility.json` are validated **once at load time** inside `loader.ts` (`CampaignDataSchema`) and `parseDnD35SystemContent` (memoized by `WeakMap` in `dnd35e_system.types.ts`), and **never** parsed inside turn, catch-up, DAG, or render loops.
- Canonical field names only — zero legacy aliases.

---

## 4. Concrete Schemas, Types & Key Integration Snippets

### 4.1 New Constants (`src/constants/lifecycle.constants.ts`)
- `DEFAULT_AGING_DAYS_PER_YEAR = DAYS_PER_SEASON * SEASONS_PER_YEAR` (`120`, matching `macro_world.constants.ts`)
- `DEFAULT_BASELINE_FERTILITY = 100`, `DEFAULT_BASELINE_VIRILITY = 100`, `MIN_VIABLE_REPRODUCTION_SCORE = 1`
- `DEFAULT_CONCEPTION_CHANCE = 0.25`, `DEFAULT_GESTATION_DAYS = 90`, `DEFAULT_EGG_LAYING_DAYS = 2`, `DEFAULT_EGG_INCUBATION_DAYS = 14`
- `DEFAULT_JUVENILE_DOMESTICATION_BOND_THRESHOLD = 50`, `DEFAULT_ADULT_TAMING_BOND_THRESHOLD = 75`
- `FOOD_TAMING_BASE_BOND_GAIN = 25`, `FOOD_TAMING_LOVED_BONUS_GAIN = 15`, `SOOTHE_BEAST_BOND_GAIN = 15`, `WILD_EMPATHY_BOND_GAIN = 20`, `WILD_EMPATHY_MAGICAL_BEAST_PENALTY = -4`, `WILD_EMPATHY_BASE_DC = 15`
- `LIFECYCLE_SOURCE_PATH_PREFIX = 'lifecycle:stage/'`, `TAG_LIFECYCLE_JUVENILE = 'lifecycle:juvenile'`, `TAG_LIFECYCLE_ADULT = 'lifecycle:adult'`, `TAG_LIFECYCLE_ELDER = 'lifecycle:elder'`, `TAG_LIFECYCLE_CAPTURED = 'captured'`, `TAG_CAPABILITY_WILD_EMPATHY = 'capability:wild_empathy'`
- `STAT_TARGET_FERTILITY = 'fertility'`, `STAT_TARGET_VIRILITY = 'virility'`
- `RULE_KEY_FREEZE_AGING_PENALTIES = 'freeze_aging_penalties'`, `RULE_KEY_IMMUNE_MAGICAL_AGING = 'immune_magical_aging'`
- `OFFSPRING_FACET_MUTATION_RANGE = 8` (deterministic RNG variance around parental midpoint)

### 4.2 New Component & Domain Types (`src/types/lifecycle.types.ts` + `src/types/components/actor_components.types.ts`)

```ts
// src/types/lifecycle.types.ts (Zod schemas + z.infer types)

export const LifeStageModifierCategorySchema = z.enum([
  'physical_aging_penalty',
  'mental_aging_bonus',
  'general'
]);

export const LifeStageStatModifierSchema = z.object({
  id: z.string().min(1),
  targetStat: z.string().min(1),
  value: z.number(),
  bonusType: z.string().min(1).default('untyped'),
  category: LifeStageModifierCategorySchema.default('general')
});

export const LifeStageRuleOverrideSchema = z.object({
  id: z.string().min(1),
  ruleKey: z.string().min(1),
  value: z.union([z.boolean(), z.number(), z.string()]),
  priority: z.number().int().default(10)
});

export const LifeStageEntrySchema = z.object({
  stageId: z.string().min(1), // e.g. 'infant' | 'child' | 'adolescent' | 'adult' | 'middle' | 'old' | 'venerable'
  label: z.string().min(1),
  minAgeDays: z.number().nonnegative().optional(),
  minAgeYears: z.number().nonnegative().optional(),
  isJuvenile: z.boolean().default(false),
  canReproduce: z.boolean().default(true),
  modifiers: z.array(LifeStageStatModifierSchema).default([]),
  ruleOverrides: z.array(LifeStageRuleOverrideSchema).default([]),
  grantedTags: z.array(z.string().min(1)).default([])
});

export const LifeStageTableSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  progressionMode: z.enum(['standard', 'rhd_tier_external']).default('standard'),
  mortalityEnabled: z.boolean().default(true),
  maxAgeBaseYears: z.number().nonnegative().optional(),
  maxAgeBaseDays: z.number().nonnegative().optional(),
  maxAgeDice: z.string().min(1).optional(), // e.g. '2d20', '4d100' (in years when maxAgeBaseYears set, else days)
  defaultBirthMode: z.enum(['live', 'egg']).default('live'),
  defaultGestationDays: z.number().positive().optional(),
  defaultIncubationDays: z.number().positive().optional(),
  defaultEggItemId: z.string().min(1).optional(),
  stages: z.array(LifeStageEntrySchema).min(1)
});

export const OffspringOutcomeEntrySchema = z.object({
  id: z.string().min(1),
  weight: z.number().positive(),
  templateId: z.string().min(1),
  raceId: z.string().min(1).optional(),
  speciesTag: z.string().min(1).optional(),
  stageTableId: z.string().min(1).optional(),
  appliedTemplateIds: z.array(z.string().min(1)).default([]),
  grantedTags: z.array(z.string().min(1)).default([])
});

export const SpeciesCompatibilityRuleSchema = z.object({
  id: z.string().min(1),
  speciesA: z.string().min(1), // matches raceId, species:<id> tag, husbandryProfile.speciesTag, or templateId
  speciesB: z.string().min(1),
  compatible: z.boolean().default(true),
  baseConceptionChance: z.number().min(0).max(1).default(0.25),
  birthMode: z.enum(['live', 'egg']).default('live'),
  gestationDays: z.number().positive().default(90),
  layingDays: z.number().positive().optional(),
  incubationDays: z.number().positive().optional(),
  eggItemId: z.string().min(1).optional(),
  gestationDaysMultiplier: z.number().positive().default(1),
  outcomes: z.array(OffspringOutcomeEntrySchema).min(1)
});

export interface HouseholdCoord {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
}

export interface HouseholdRecord {
  readonly id: string;
  readonly name: string;
  readonly headEntityId?: EntityId | undefined;
  readonly formerHeadEntityId?: EntityId | undefined;
  readonly memberEntityIds: ReadonlyArray<EntityId>;
  readonly homeAreaId: string;
  readonly homeCoord: HouseholdCoord;
  readonly sharedStockpileId?: string | undefined;
  readonly treasuryCopper: number;
  readonly livestockEntityIds: ReadonlyArray<EntityId>;
}
```

```ts
// src/types/components/actor_components.types.ts additions

export interface GestationOutcomeSnapshot {
  readonly outcomeId: string;
  readonly templateId: string;
  readonly raceId?: string | undefined;
  readonly speciesTag?: string | undefined;
  readonly stageTableId?: string | undefined;
  readonly appliedTemplateIds: ReadonlyArray<string>;
  readonly grantedTags: ReadonlyArray<string>;
}

export interface GestationRecord {
  readonly partnerEntityId?: EntityId | undefined;
  readonly conceivedTurn: number;
  readonly dueTurn: number;
  readonly birthMode: 'live' | 'egg';
  readonly incubationDays?: number | undefined;
  readonly eggItemId?: string | undefined;
  readonly outcome: GestationOutcomeSnapshot;
  readonly householdId?: string | undefined;
}

export interface EggIncubationRecord {
  readonly laidTurn: number;
  readonly hatchTurn: number;
  readonly parentEntityIds: ReadonlyArray<EntityId>;
  readonly outcome: GestationOutcomeSnapshot;
  readonly inheritedFacets?: Readonly<Record<string, number>> | undefined;
  readonly inheritedValues?: Readonly<Record<string, number>> | undefined;
  readonly inheritedTagAffinities?: Readonly<Record<string, number>> | undefined;
  readonly householdId?: string | undefined;
}

export interface LifeCycleComponent {
  readonly type: ComponentType.LifeCycle;
  readonly birthTurn: number;
  readonly stageTableId: string;
  readonly currentStageId: string;
  readonly lifespanDays?: number | undefined;
  readonly agingPenaltiesLockedAtStageId?: string | undefined;
  readonly gestation?: GestationRecord | undefined;
  readonly eggIncubation?: EggIncubationRecord | undefined;
  readonly lastSyncedTurn?: number | undefined;
}

// ControllerLinkComponent extensions (all optional — zero M211 regression)
export type ControllerLinkRole =
  | 'companion'
  | 'livestock'
  | 'resident'
  | 'retainer'
  | 'mount'
  | 'guard'
  | 'laborer'
  | 'pet';

// New optional fields on ControllerLinkComponent:
//   readonly bondStrength?: number | undefined;         // 0..100 domestication/trust gauge
//   readonly domesticated?: boolean | undefined;        // true once tamed, reared, or domesticated at adulthood
//   readonly careNeedIds?: ReadonlyArray<string> | undefined; // e.g. ['satiation', 'shelter']
```

```ts
// src/types/components/world_components.types.ts — TrapComponent captureProfile
export interface TrapCaptureProfile {
  readonly restraintStatusId: string;
  readonly durationTurns: number;
  readonly allowedTargetTagsAny?: ReadonlyArray<string> | undefined;
  readonly excludedTargetTagsAny?: ReadonlyArray<string> | undefined;
  readonly bondPenaltyOnCapture?: number | undefined;
}
```

### 4.3 `RulesetContract` Extensions (`src/types/ruleset.types.ts`)
Four clean optional hooks (Classic uses Tier 1 defaults; D&D 3.5e implements all four in `src/rulesets/dnd35e/lifecycle_resolver.ts`):
1. `resolveLifeStageTable?(state: Readonly<GameState>, stageTableId: string): LifeStageTable | undefined`
2. `resolveSpeciesCompatibilityRules?(state: Readonly<GameState>): ReadonlyArray<SpeciesCompatibilityRule>`
3. `resolveReproductionParams?(state: Readonly<GameState>, parentAId: EntityId, parentBId: EntityId): RulesetReproductionParams`
   - Returns `{ fertilityA: number; virilityA: number; fertilityB: number; virilityB: number; speciesKeyA: string; speciesKeyB: string; gestationDaysMultiplier?: number; blockedReason?: string }`.
   - In D&D 3.5e: resolves `'fertility'` and `'virility'` through `resolveTypedModifiersWithBreakdown` (summing baseline `100` + all active `StatModifier`s from life stage, status effects, items, spells, traits, feats!).
4. `onOffspringSynthesized?(state: GameState, offspringId: EntityId, context: OffspringSynthesisContext): GameState`
   - In D&D 3.5e: sets `raceId` (re-hydrating racial chassis if needed) and applies every `appliedTemplateIds` entry via `applyCreatureTemplate` (`src/rulesets/dnd35e/templates.ts`).
5. `resolveTamingCheck?(state: GameState, handlerId: EntityId, targetId: EntityId, mode: 'wild_empathy' | 'rear_wild'): RulesetTamingCheckOutcome`
   - In D&D 3.5e: `'wild_empathy'` rolls `1d20 + scalingPools['wild_empathy_effective_level'] + CHA` (`-4` vs INT 1–2 magical beasts); `'rear_wild'` delegates directly to M211's `rearWildCreatureCheck`.

### 4.4 Key Integration Points (Concrete Diffs)

1. **`src/systems/physics/chunk_catchup.ts`:**
   - Inside `applyAnalyticalActorCatchUp`: remove the early `if (!schedule && !needs) continue;` guard when the entity has `ComponentType.LifeCycle` or carries incubating eggs in `InventoryComponent`; call `syncActorLifeCycleToTurn(nextState, entityId, targetTurn)` and `hatchCarriedIncubatingEggs(nextState, entityId, targetTurn)`.
   - Inside `applyColonyAreaCatchUp` (and a lightweight `applyAreaLifecycleCatchUp` callable even when `colonyState` is unset): scan floor/container entities with `LifeCycleComponent.eggIncubation` and call `hatchIncubatingEgg` when `globalTurn >= eggIncubation.hatchTurn`.
2. **`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`:**
   - Add `lifeStageSignature: computeLifeStageCacheSignature(state, entityId)` to `CachedEntityDAGEntry`.
   - Call `collectActiveLifeStageEffects(state, entityId)` and push its `statModifiers` into `extraModifiers`, `ruleOverrides` into `combinedRuleOverrides`, and `grantedTags` into `mergedSelfTags`.
   - Note: `collectActiveLifeStageEffects` already applies `agingPenaltiesLockedAtStageId` (for *Timeless Body*), and if `combinedRuleOverrides` contains `freeze_aging_penalties: true` when `agingPenaltiesLockedAtStageId` is not yet stamped on `LifeCycleComponent`, `age_stage.system.ts` stamps it on catch-up/level-up AND `dnd35e_dag_adapter.ts` safely honors live `freeze_aging_penalties` on the fly so even immediately after leveling up to Druid 15 / Monk 17 there is zero 1-turn lag!
3. **`src/rulesets/classic/classic_stats.ts`:**
   - Loop over `collectActiveLifeStageEffects(state, entityId).statModifiers` and apply `attack`, `ac`/`defense`, `maxHp`, `speed` deltas identically to `collectActiveBondTacticalSynergies`.
4. **`src/systems/social/exclusivity.ts`:**
   - Update `getActorHouseholdIdentifier` to check `getActorHousehold(state, actorId)?.id` FIRST before falling back to legacy `household:` tag or `place:home` schedule binding.
   - Update `isActorJuvenileOrMinor` to also check `isActorJuvenileByLifeCycle(state, actorId)`.
5. **`src/systems/social/social_action_executor.ts`:**
   - In `spend_the_night` success branch: when `(state.campaign.rules.lifeSim?.fertilityMode ?? 'biological_simulation') !== 'off'`, invoke `resolveReproductionAttempt(nextState, initiatorId, targetId, { sourceActionId: 'spend_the_night' })` (non-blocking — if incompatible, sterile, or chance doesn't roll, `spend_the_night` still succeeds normally).
   - Add built-in beast-taming actions (`feed_wild_beast`, `wild_empathy`, `rear_wild_beast`) alongside `soothe_beast`, all gated by `eligibilityCategory: 'taming'` and updating `ControllerLinkComponent.bondStrength` / `domesticated` via `updateControllerLink`.
6. **`src/systems/death.system.ts` & `src/core/save.ts`:**
   - In `death.system.ts`: call `pruneDeadActorFromHouseholds(nextState, entityId)` right beside `pruneDeadActorFromColonyRoles` (and on player death, preserve `households` with `formerHeadEntityId` intact for M213 heir succession).
   - In `save.ts`: serialize/deserialize `households` (default `{}`), collect `headEntityId`, `memberEntityIds`, `livestockEntityIds`, `gestation.partnerEntityId`, and `eggIncubation.parentEntityIds` in `collectExtraReferencedEntityIds`, `pruneOrphanEntities`, and `computeSafeNextEntityId`, and sanitize dead/pruned IDs from `households` via `pruneHouseholdsOnSave`.

---

## 5. Step-by-Step Build Sequence

1. **Step 1 — Types, Constants & Campaign/Ruleset Schemas (SPOC Foundation):**
   - Create `src/constants/lifecycle.constants.ts` and `src/types/lifecycle.types.ts`.
   - Update `src/types/components.types.ts`, `src/types/components/actor_components.types.ts` (`ComponentType.LifeCycle`, `LifeCycleComponent`, `ControllerLinkComponent` extensions), `src/types/components/world_components.types.ts` (`TrapCaptureProfile`), `src/types/game-state.types.ts` (`households?: Readonly<Record<string, HouseholdRecord>>`), `src/types/campaign/meta.ts` (`LifeSimRulesConfigSchema.daysPerYear`), `src/types/campaign/entity.ts` (`lifeCycle`, `tamingProfile`, `trap.captureProfile`), `src/types/campaign.types.ts` (`stageTables`, `speciesCompatibility`), `src/types/ruleset.types.ts`, `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`, and `src/rulesets/dnd35e/types/dnd35e_system.types.ts`.
2. **Step 2 — Tier 1 Core Console SPOCs:**
   - Create `src/systems/social/household.system.ts` (and evict legacy heuristic in `exclusivity.ts`).
   - Create `src/systems/lifecycle/age_stage.system.ts` (stage table resolution, `O(1)` age progression, *Timeless Body* floor lock, old-age mortality, Horizon-3 `collectActiveLifeStageEffects`, juvenile→adult domestication).
   - Create `src/systems/lifecycle/reproduction.system.ts` (`resolveReproductionAttempt`, fertility/virility checks, weighted crossbreeding, parental facet/value/preference blending, `parent`/`child` kinship bond wiring, live birth & incubating egg laying/hatching).
3. **Step 3 — Tier 1 Console Integration & Persistence:**
   - Extend `src/systems/companion_commands.system.ts` (`updateControllerLink` + `bondStrength`/`domesticated`/`careNeedIds`).
   - Extend `src/systems/trigger/systemic.ts` (`processTraps` non-lethal `captureProfile`).
   - Extend `src/systems/social/social_action_executor.ts` (`spend_the_night` conception hook, `feed_wild_beast`, `wild_empathy`, `rear_wild_beast`, `soothe_beast` bond gain).
   - Wire `src/systems/physics/chunk_catchup.ts`, `src/core/ecs/ecs_spawner.ts` (auto-attach `LifeCycleComponent` from template or ruleset race), `src/systems/death.system.ts`, `src/core/save.ts`, `src/core/loader.ts`, `scripts/run-validator.ts`, and `tests/helpers.ts`.
4. **Step 4 — Tier 2 Cartridge Implementations (`dnd35e` & `classic`):**
   - Create `src/rulesets/dnd35e/lifecycle_resolver.ts` (PHB stage lookup, `fertility`/`virility` stacking via `resolveTypedModifiersWithBreakdown`, `applyCreatureTemplate` offspring synthesis, *Wild Empathy* + `rearWildCreatureCheck` delegation).
   - Update `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`, `src/rulesets/dnd35e/handle_animal_resolver.ts` (`rearWildCreatureCheck` sets `domesticated: true`, `bondStrength`), `src/rulesets/dnd35e/dnd35e_ruleset.ts`, `src/rulesets/dnd35e/system_content_files.ts`, and `src/rulesets/classic/classic_stats.ts`.
5. **Step 5 — Tier 3 System & Campaign JSON Data:**
   - Create `public/data/rulesets/dnd35e/stage_tables.json` (PHB Table 6–5 for Human, Dwarf, Elf, Gnome, Half-Elf, Half-Orc, Halfling + common animals/livestock + ageless/dragon external-tier entries).
   - Create `public/data/rulesets/dnd35e/species_compatibility.json` (Human+Elf → Half-Elf, Human+Orc → Half-Orc, Red/Gold/Black/Silver Dragon + Humanoid → weighted Half-Dragon egg/live outcomes, Horse+Donkey → Mule, Wolf/Dog/Chicken/Cow breeding profiles).
   - Update `public/data/rulesets/dnd35e/classes/druid.json`, `monk.json`, `ranger.json`, `totemist.json` (`timeless_body` `ruleOverrides`, `wild_empathy` `scalingPoolContribution` + `grantedTags`).
   - Add showcase `public/data/campaigns/default/stage_tables.json`, `species_compatibility.json`, contraceptive tonic, capture snare trap, fertilized egg item, and showcase juvenile beast in `default` campaign (`entities.json` / `items.json` / `status.json`).
6. **Step 6 — Authentic Live-Pipeline Tests & Full 8-Stage Verification:**
   - Create `tests/social/lifecycle_reproduction_taming.test.ts` covering all M212 pillars via authentic live pipelines.
   - Update `docs/ssot/ssot_*.json`, run `bun scripts/map-codebase.ts`, update `docs/MILESTONES.md`, and run `./verify.sh` (all 8 stages: `tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `run-validator.ts`).

---

## 6. Cascading Effects & Dependency Check

- **Downward Dependency Hygiene (`lint:arch`):**
  - `src/systems/lifecycle/*` and `src/systems/social/household.system.ts` import ONLY `src/types/`, `src/constants/`, `src/core/`, `src/systems/`, `src/rulesets/registry.ts` — **zero** imports from `src/rulesets/dnd35e/` or `src/rulesets/classic/`.
  - `src/rulesets/dnd35e/lifecycle_resolver.ts` and `dnd35e_dag_adapter.ts` import Tier 1 `age_stage.system.ts` / `reproduction.system.ts` cleanly.
- **5-Campaign Validator Parity (`scripts/run-validator.ts`):**
  - `stageTables` and `speciesCompatibility` default to `{}` / `[]` in `CampaignDataSchema` and `normalizeInstalledCampaignData`, so existing campaigns lacking those optional JSON files remain 100% valid.
  - Validator verifies every `stageTableId`, `eggItemId`, `outcome.templateId`, and `outcome.appliedTemplateIds` reference when present.
- **Save Schema `v5` Round-Trip Safety:**
  - `serializeGameState` omits empty `households` (zero size bloat for saves without households) and `deserializeGameState` restores `{}` or full records with strict `computeSafeNextEntityId` scanning.
- **SSOT & Dead-Code Parity:**
  - Every new module (`age_stage.system.ts`, `reproduction.system.ts`, `household.system.ts`, `lifecycle_resolver.ts`, `lifecycle.types.ts`, `lifecycle.constants.ts`) will be registered in `docs/ssot/ssot_*.json` and regenerated via `bun scripts/map-codebase.ts` with zero unused exports (`lint:deadcode`).

---

## 7. Authentic Live-Pipeline Test Strategy

`tests/social/lifecycle_reproduction_taming.test.ts` will exercise real gameplay entry points — **no synthetic `DnD35EntityData` shortcut blobs**:
1. **PHB Aging & *Timeless Body* (D&D 3.5e live creation + chronological level-up + catch-up):**
   - Build a Human Druid via `applyCharacterCreationToPlayer` + chronological `applyLevelUpToActor` to Level 15 (`timeless_body` unlocked from `druid.json`).
   - Verify non-destructive PHB Middle/Old/Venerable ability modifiers (`-1/+1`, `-3/+2`, `-6/+3`) on a non-Timeless Human via `evaluateDnD35eEntityDAG`, verifying raw `abilityScores.base` & `levelHistory` are untouched and natural old-age death triggers `DeathComponent` (`causeOfDeath: 'old_age'`) + `processDeathSystem`.
   - Verify a Druid who reaches Middle Age *before* Level 15 retains the `-1` physical penalty while avoiding Old/Venerable `-2`/`-3` physical penalties, still gains `+2`/`+3` mental bonuses, and still dies at `lifespanDays`.
   - Verify a True Dragon (`dragon_red`) is never hit with humanoid aging frailty.
2. **Classic Ruleset Parity:**
   - Verify `computeClassicEffectiveStats` applies `stage_tables.json` modifiers (`attack`/`defense`/`speed`) cleanly on stage transition via `applyAnalyticalActorCatchUp`.
3. **Household Registry, Exclusivity SPOC, Death Cleanup & Save Round-Trip:**
   - Create a household via `createHousehold`, add members & livestock, verify `getActorHouseholdIdentifier` in `exclusivity.ts` reads the canonical `HouseholdRecord`, kill the head via `processDeathSystem` and verify deterministic successor promotion (and zero orphan IDs after `serializeGameState` → `deserializeGameState`).
4. **Reproduction, Additive Contraception (`<= 0`), Weighted Crossbreeding & Carryable Eggs:**
   - Run `executeSocialAction(..., 'spend_the_night')` and `resolveReproductionAttempt`:
     - Verify contraceptive modifier (`fertility: -100` via `StatModifier` / status effect) guarantees 0% conception across deterministic trials.
     - Verify `fertilityMode: 'off'` and juvenile actors are cleanly blocked.
     - Verify weighted crossbreeding (e.g., Dragon + Humanoid → `half_dragon_red` via real `applyCreatureTemplate`, laying a carryable egg `ItemComponent` that hatches in inventory/floor during catch-up, inherits blended parental facets/values, enrolls in household, and wires reciprocal `parent`/`child` bonds).
5. **Unified Taming Pipeline (Capture Trap, Food-Taming, *Wild Empathy*, *Handle Animal* Rearing & Juvenile Domestication):**
   - Step a wild beast onto a `captureProfile` snare trap via `processTraps` → verify non-lethal restraint status (`captured`).
   - Run `executeSocialAction(..., 'wild_empathy')` with a real Level-3 Druid (from `applyCharacterCreationToPlayer` + `applyLevelUpToActor`) to calm a wild animal and verify `-4` penalty vs. an INT 2 magical beast.
   - Run `executeSocialAction(..., 'feed_wild_beast')` consuming an inventory food item to raise `bondStrength` to domestication, and run `rear_wild_beast` routing through M211's `rearWildCreatureCheck`.
   - Advance a linked juvenile wolf into `'adult'` via `applyAnalyticalActorCatchUp`: verify high-`bondStrength` juvenile graduates `domesticated: true`, while neglected (`bondStrength: 0`) juvenile reverts to feral!

---

## 8. Task-Specific Planning Considerations *(Self-Extending)*

1. **Ordering Trap — Juvenile Crossing Multiple Stages in a Single Large Time-Skip:**
   - *Risk:* If the player time-skips 20 years (`applyAnalyticalActorCatchUp`), an infant could jump straight past `child` & `adolescent` to `adult` (or even past `lifespanDays` to death) in one step.
   - *Resolution:* `syncActorLifeCycleToTurn` evaluates stages monotonically: if an actor was juvenile (`prevStage.isJuvenile`) and lands in an adult+ stage (`!nextStage.isJuvenile`), the juvenile-to-adult domestication check fires **once** on that transition; if `ageDays >= lifespanDays` and `mortalityEnabled`, natural death (`DeathComponent` with `causeOfDeath: 'old_age'`) attaches immediately after stage sync and prevents post-mortem gestation delivery.
2. **Ordering Trap — *Timeless Body* Acquired Mid-Campaign Before Next Catch-Up:**
   - *Risk:* A Druid levels up to 15 in the middle of a turn while Middle-Aged, then opens the character sheet before a catch-up tick runs.
   - *Resolution:* `collectActiveLifeStageEffects` accepts an optional `hasLiveFreezeAgingOverride?: boolean` flag (supplied by `dnd35e_dag_adapter.ts` from `combinedRuleOverrides`). If `agingPenaltiesLockedAtStageId` isn't persisted yet, it treats the current stage as the penalty floor immediately; the next `syncActorLifeCycleToTurn` persists `agingPenaltiesLockedAtStageId` permanently onto `LifeCycleComponent`.
3. **Edge Case — Egg Carried Inside a Dead Actor's Inventory or Container:**
   - *Risk:* If a creature carrying a fertilized egg dies and drops its inventory on the floor (`death.system.ts`), the egg is now a floor entity with a `PositionComponent` and should still hatch on area catch-up; if an unpositioned egg is orphaned, `save.ts` must prune it cleanly without leaving broken parent refs.
   - *Resolution:* `hatchIncubatingEgg` checks whether the egg has a `PositionComponent` (floor/nest) or is referenced inside an actor's `InventoryComponent` (spawns newborn adjacent to carrier and removes item from inventory). `save.ts` collects `eggIncubation.parentEntityIds` only for reachable eggs.
4. **Edge Case — `species_compatibility.json` Symmetry & Fallback:**
   - *Risk:* Authoring `{ speciesA: 'human', speciesB: 'elf' }` shouldn't fail when `parentA` is an elf and `parentB` is a human!
   - *Resolution:* `matchSpeciesCompatibilityRule` checks both `(A, B)` and `(B, A)` symmetrically, supports wildcard `'*'` or `type:<creatureType>` tags (e.g. `dragon_red` + `type:humanoid`), and falls back cleanly to same-species reproduction (`speciesKeyA === speciesKeyB`) when no explicit crossbreed rule exists.
5. **Edge Case — Negative/Zero Effective Fertility vs. Stacking Bonus Types:**
   - *Risk:* Under D&D 3.5e stacking, two `'alchemical'` `-100` penalties don't stack (the worst `-100` still zeroes `100`), while an `'enhancement'` `+20` fertility charm + `'alchemical'` `-100` tonic gives `100 + 20 - 100 = 20` (unless the contraceptive uses `-200` or an untyped penalty!).
   - *Resolution:* Standard contraceptives author `value: -200` (or `-1000` for absolute magical/surgical sterility) as `StatModifier`s on `'fertility'`/`'virility'`, so minor fertility buffs can't accidentally bypass strong contraception while strong magical fertility blessings could still narratively overcome mild mundane herbal penalties — 100% faithful to `Rule #17`!

---

**Gate 2 — Awaiting Explicit Approval:**
Please review `./docs/implementation_plan.md`. Once you approve (or request adjustments), I will execute Steps 1–6 cleanly.
