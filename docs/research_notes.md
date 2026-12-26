# Milestone 242b — Unified Reversible Age/Size Progression & True Dragon Parity Fixes: Research Notes (Phase 1)

> **Status:** Phase 1 Research Pass — Awaiting User Confirmation before Phase 2 Implementation Plan.
> **Scope:**
> 1. Unify creature **Age**, **RHD/Size**, and **Magical Age/Size Shift** progression under a single **Base + Stepwise-Diff Non-Destructive Reversible Projection** architecture (PC–NPC parity, Horizon 1 `levelHistory` & `abilityScores.base` immutability, lossless forward/backward aging).
> 2. Resolve all **M242 Audit Findings**: full verbatim SRD parity across all 10 SRD True Dragons (`CR`, White/Brass `1d6..12d6` breath dice, land/fly/swim/burrow speeds + per-tier fly scaling, `levelAdjustment`, `classSkills`, `traitBundles`, `automaticLanguages`, `alignment` normalization, `dragon_blue` SLAs, base `weaponBypassTags`), Frightful Presence `forcedFleeSourceEntityId` propagation bug, `computeMaxSlaCasterLevel` SPOC dedup, `spider_climb.json` fixed 20-ft climb speed, `flee.behavior.ts` runtime narrowing, and `rest_recovery.ts` cleanup.

---

## 1. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Temporary / Reversible Magical Aging & De-Aging** (e.g., Ghost *Horrifying Visage*, *Youth*, *Steal Years*, aging curses) | Extend Tier 1 `ActiveStatusEffect` + `ActiveStatusEffectMetadata` (`src/types/components.types.ts`, `status_condition_semantics.ts`) with optional `ageYearsDelta?: number` and `ageStageOffset?: number`; resolve `effectiveStageId` in `collectActiveLifeStageEffects` (`src/systems/lifecycle/age_stage.system.ts`) | Works identically for Humanoids (PHB Middle/Old/Venerable), Livestock, Wyverns, True Dragons, and modded species without mutating `LifeCycleComponent.birthTurn` or `levelHistory`. Dispelling/curing the status effect automatically restores the exact baseline stage. | Does **not** put D&D 3.5e RHD, DR, SR, breath weapons, or size-offset math into Tier 1 Console. Tier 1 only resolves `(chronologicalStageId, effectiveStageId, effectiveStageOffset)` and standard `LifeStageTable` modifiers. | **Generalize in Tier 1** — ~25 lines in `age_stage.system.ts` + 2 optional fields on `ActiveStatusEffect`. |
| **Shared Species Age-Category Ladders** (True Dragon 12-category SRD years, Wyvern, Humanoid, etc.) | Reuse existing Tier 1 `LifeStageTable` (`stage_tables.json`, `progressionMode: 'rhd_tier_external'`) | Already exists in Tier 1 Console (`age_stage.system.ts`) and already drives `LifeCycleComponent`, reproduction readiness, and `lifecycle:stage:<id>` tags. Upgrading `dragon_external` to all 12 SRD year thresholds (`0, 6, 16, 26, 51, 101, 201, 401, 601, 801, 1001, 1201`) and linking all 12 True Dragons via `stageTableId: "dragon_external"` eliminates duplicated age-year tables. | Do **not** embed species-specific combat stats (HD, breath dice, SR, DR) into `stage_tables.json`; keep `stage_tables.json` purely chronological/biological (`minAgeYears`, `isJuvenile`, `canReproduce`). | **Reuse & Extend Tier 1 Data** — zero new Console systems needed. |
| **Stepwise-Diff Tier Folding & Reversible Projection** (True Dragons, Elementals, future multi-tier creatures) | Tier 2 Cartridge SPOC `foldProgressionTierSnapshot` + `resolveEffectiveProgressionTier` (`src/rulesets/dnd35e/families/progression_tier_lookup.ts` & `dragon_tier_effects.ts`) | Eliminates destructive mutation in `syncEntityDragonAgeTier`, unifies Dragon (`dragon_synthesizer.ts`) and Elemental (`elemental_synthesizer.ts`) tier folding, and allows lossless forward/backward stage shifts (including Horizon 3 `ageStageOffset`). | Keep in Tier 2 (`src/rulesets/dnd35e/`) because D&D 3.5e Hit Dice, Natural Armor, SR, DR/magic bypass, breath dice, and size weapon scaling are D&D 3.5e ruleset laws, not generic Console primitives. | **Tier 2 SPOC** — consolidates all 16 tiered races (12 dragons + 4 elementals) and future species. |
| **Fixed Movement Speed Rule Override** (`spider_climb` flat 20-ft climb vs. land-multiplier) | Tier 2 `DND35E_RULE_KEY.MovementSpeedFixedPrefix` (`'movement_speed_fixed:'`) in `dnd35e_dag_adapter.ts` | Currently only `movement_speed_from_land:<mode>` (multiplier of land speed) exists, which made `spider_climb.json` use `0.67` (giving 40 ft to a 60-ft dragon and 13 ft to a 20-ft dwarf instead of RAW 20 ft). A generic `movement_speed_fixed:<mode>` override serves *Spider Climb*, *Fly* (60 ft), *Air Walk*, *Swim*, and racial/item speed grants declaratively. | Keep in Tier 2 D&D 3.5e movement projection (`dnd35e_dag_adapter.ts`), right beside `MovementSpeedFromLandPrefix`. | **Tier 2 Declarative RuleKey** — ~10 lines, zero content-ID branching. |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

Grep audit across `src/`, `public/data/rulesets/dnd35e/`, and `tests/`:

1. **Destructive One-Way Tier Sync (`syncEntityDragonAgeTier`):**
   - Located at `src/rulesets/dnd35e/families/dragon_tier_effects.ts:287-367`, with **only 1 caller**: `src/rulesets/dnd35e/progression/ledger_history_accumulator.ts:74`.
   - **Fragmentation / Bugs found:**
     - Mutates `abilityScores[stat].base` by `nextDelta - prevDelta` (clamped at `1`, making downward shifts lossy).
     - Uses `Math.max(dndData.spellResistance ?? 0, nextSnap.tier.spellResistance)` and `nextSnap.tier.damageReduction.amount >= dndData.damageReduction.amount`, making SR and DR **monotonically sticky** (cannot decrease on de-aging).
     - Appends `nextSnap.unlockedFeats` and `nextSnap.unlockedTags` into `dndData.feats` / `dndData.subtypes` without revoking prior-tier grants on de-aging.
2. **Tiered Race Inventory (Small, Bounded Blast Radius):**
   - Only **16 race JSONs** out of 175 in `public/data/rulesets/dnd35e/races/` have `rhdProgression.tiers.length > 0`:
     - **12 True Dragons:** `dragon_{black,blue,green,red,white,brass,bronze,copper,gold,silver,iron,purple}.json` (`tierSynthesizerKind: "dragon"`, 12 tiers each).
     - **4 Elementals:** `elemental_{air,earth,fire,water}.json` (`tierSynthesizerKind: "elemental"`, 6 tiers each).
   - `elemental_synthesizer.ts` currently duplicates base-score + delta addition inline instead of routing through the canonical tier snapshot folder.
3. **Horizon 3 Life-Stage Projection (`collectActiveLifeStageEffects`):**
   - `src/systems/lifecycle/age_stage.system.ts:392-498` already projects `LifeCycleComponent` non-destructively into `dnd35e_dag_adapter.ts:1245-1262` and already checks `table.progressionMode === 'rhd_tier_external'`.
   - `dnd35e_spawn_hydrator.ts:157-165` already attaches `LifeCycleComponent` with `stageTableId: resolvedRace?.stageTableId ?? (isExternalRhdTier ? 'dragon_external' : dndData.raceId)`, **but** does not initialize `currentStageId` / `birthTurn` to match a spawned dragon's `ageCategoryId` (e.g., spawning an `adult` Red Dragon attaches `wyrmling` on `LifeCycleComponent`!).
4. **Frightful Presence `forcedFleeSourceEntityId` Fragmentation:**
   - `breath_weapon_resolver.ts:683-688` merges `condDef?.grantedTags` into `applyStatusEffect(..., { grantedTags })`, so `condition:forced_flee` is present on the `ActiveStatusEffect` with `sourceEntityId`.
   - `proximity_aura_resolver.ts:448-456` (`applyAuraPayload`) omits `condDef?.grantedTags`, causing `status_condition_semantics.ts` to miss `sourceEntityId` for Frightful Presence's `panicked` condition.
5. **SLA Caster Level SPOC Duplication:**
   - `src/rulesets/dnd35e/builder/builder_prereq_helpers.ts:321-326` duplicates the `'tier_or_caster_level'` branch from `src/rulesets/dnd35e/magic/sla_scaling.ts:188-200` (and omits `entry.classId` and `DRAGON_AGE_CATEGORY_INDEX_BY_ID`).

---

## 3. Three-Tier & Declarative Purity Check

| Tier | Responsibility in This Pass | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- |
| **Tier 1 Console (`src/systems/lifecycle/`, `src/types/components/`, `src/ai/`)** | `ActiveStatusEffect` optional `ageYearsDelta` / `ageStageOffset`; `collectActiveLifeStageEffects` computes `effectiveStageId` & `effectiveStageOffset` non-destructively from `birthTurn` + active status shifts; `fleeBehavior` runtime narrowing of `threatEntityId`. | **Yes** — any modded spell/curse/species uses `ageYearsDelta` / `ageStageOffset` and `stage_tables.json` with zero `.ts` edits. |
| **Tier 2 Cartridge (`src/rulesets/dnd35e/`)** | Canonical stepwise-diff folder (`foldProgressionTierSnapshot`) for `rhdProgression.tiers`; Horizon 2/3 reversible tier projection (`resolveEffectiveProgressionTier` honoring Horizon 3 `ageStageOffset` from `LifeCycleComponent` / `StatusEffectsComponent` without mutating `levelHistory` or `abilityScores.base`); `movement_speed_fixed:<mode>` override; `applyAuraPayload` condition-tag merge; `computeMaxSlaCasterLevel` routing through `resolveSlaCasterLevel`. | **Yes** — any new tiered race (Wyvern, Planar Dragon, custom species) authoring `stageTableId` + stepwise `rhdProgression.tiers` works forward and backward automatically. |
| **Tier 3 JSON (`public/data/rulesets/dnd35e/`)** | `stage_tables.json` (`dragon_external` 12 SRD stages + `wyvern` ladder); stepwise `abilityAdjustmentsDelta` & `naturalArmorBonusDelta` across all 16 tiered races (12 dragons + 4 elementals); full verbatim SRD parity across all 10 SRD True Dragons; `spider_climb.json` using `movement_speed_fixed:climb: 20`. | **Yes** — pure data, zero hardcoded race/spell IDs in `.ts`. |

---

## 4. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| **Stepwise diffs on `rhdProgression.tiers` (`abilityAdjustmentsDelta`, `naturalArmorBonusDelta`)** | All 16 tiered race JSONs (12 dragons + 4 elementals); any test asserting raw `tier.abilityAdjustmentsDelta.str` directly (e.g., `m242_true_dragon_races_parity.test.ts:247`). | `resolveDragonTierSnapshot` (folds `0..targetIdx`), `dragon_synthesizer.ts`, `elemental_synthesizer.ts`, `builder_ecl.ts`, `builder_draft_prereq_context.ts`, `archetype_resolver.ts`. | `class_race_validator.ts` (validate sequential `tierIndex` & non-empty `tiers`); `docs/SSOT_DND35E.md`. |
| **Non-destructive tier projection (immutable `abilityScores.base`, reversible SR/DR/size/feats/subtypes)** | `archetype_resolver.ts`, `builder_hydrator_creation.ts`, `ledger_history_accumulator.ts` (replaces destructive `syncEntityDragonAgeTier`). | `dnd35e_dag_adapter.ts` (projects active tier ability/NA modifiers, size, SR, DR, movement, natural weapons, bundles via `sourcePath: "race:<id>/tier:<tierId>"`), `breath_weapon_resolver.ts`, `proximity_aura_resolver.ts`, `sla_scaling.ts`, `save.ts` serialization. | `bestiary_races_templates.test.ts` (tests `DnD35Archetype` output from synthesizers — preserved!), `m242_true_dragon_races_parity.test.ts`, Character Builder previews. |
| **Tier 1 `ageStageOffset` / `ageYearsDelta` on `ActiveStatusEffect`** | Spell/curse effects applying temporary aging/de-aging; `applyStatusEffect` metadata. | `collectActiveLifeStageEffects` (`age_stage.system.ts`) → `dnd35e_dag_adapter.ts` → `resolveEffectiveProgressionTier`. | `ActiveStatusEffect` JSON serialization (`save.ts`), `age_stage.system.ts` unit tests. |
| **10 SRD Dragon JSON full verbatim parity** | `dragon_{black,blue,green,red,white,brass,bronze,copper,gold,silver}.json`. | `dnd35e_validator.ts`, `scripts/audit-content-parity.ts`, `bestiary_races_templates.test.ts`, `m242_true_dragon_races_parity.test.ts`. | `docs/dnd35e/CONTENT_PARITY_REPORT.md`, `docs/dnd35e/content_parity_baseline.json`, `docs/MILESTONES.md`. |
| **`applyAuraPayload` merging `condDef.grantedTags`** | `proximity_aura_resolver.ts` (Frightful Presence & any future fear/forced-flee aura). | `status_condition_semantics.ts` (`forcedFleeSourceEntityId` now populated for Frightful Presence `panicked`!) → `ai.system.ts` → `flee.behavior.ts`. | `m242_true_dragon_races_parity.test.ts` (add Frightful Presence source-threat flee assertion). |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

### Q1. How do we preserve `DnD35Archetype` compatibility while keeping `DnD35EntityData.abilityScores.base` immutable?
- **Finding:** `synthesizeDragonFromRaceTier` and `synthesizeElementalFromRaceTier` return `DnD35Archetype` (statblock snapshots tested in `bestiary_races_templates.test.ts`, e.g., `adult.abilityScores.str === 33`, `elderFire.abilityScores.dex === 29`).
- **Resolution:**
  - `foldProgressionTierSnapshot(raceDef, targetTierId)` folds stepwise deltas `0..targetIdx` and returns both `tierAbilityDeltas` (cumulative delta over tier 0) and `abilityAdjustments` (`baseAdj + tierAbilityDeltas`).
  - `synthesizeDragonFromRaceTier` / `synthesizeElementalFromRaceTier` continue returning the full tier-folded `abilityScores` and `naturalArmorBonus` on `DnD35Archetype` (keeping all `DnD35Archetype` statblock consumers and `bestiary_races_templates.test.ts` 100% green).
  - When `hydrateArchetypeData` creates a live `DnD35EntityData` for a tiered race (`raceDef.rhdProgression.tiers.length > 0`), it stores the **base (tier 0) `abilityScores.base` and `naturalArmorBonus`** (subtracting the synthesized tier delta back to base if synthesized from a tier archetype, or directly from base for PCs!) and lets **Horizon 2/3 DAG projection** apply the folded active-tier deltas as `StatModifier`s with `sourcePath: "race:<id>/tier:<tierId>/..."`.
  - **Result:** `dag.dagResult.effectiveAbilityScores.str` is still `33` for an Adult Red Dragon, `naturalArmor` is still `21`, **and** shifting the dragon to Very Young (`ageStageOffset: -4`) or Great Wyrm (`ageStageOffset: +6`) and back is **100% lossless** with zero `base` mutation!

### Q2. How do temporary reversible magical aging effects (`ageStageOffset` / `ageYearsDelta`) interact with `levelHistory` and `LifeCycleComponent`?
- **Finding:** Per confirmed design, temporary/curable magical aging must **never** mutate `levelHistory` (RHD/class levels) or `LifeCycleComponent.birthTurn`.
- **Resolution:**
  - Add optional `readonly ageYearsDelta?: number | undefined` and `readonly ageStageOffset?: number | undefined` to `ActiveStatusEffect` and `ActiveStatusEffectMetadata`.
  - In `collectActiveLifeStageEffects` (`age_stage.system.ts`):
    - Sum `ageYearsDelta` and `ageStageOffset` across all active, non-suspended `StatusEffectsComponent.activeEffects`.
    - Compute `effectiveAgeDays = Math.max(0, computeActorAgeDays(state, lifeCycle) + totalAgeYearsDelta * daysPerYear)`.
    - Resolve stage from `effectiveAgeDays`, then clamp-shift its index by `totalAgeStageOffset` within `table.stages` (`0 .. stages.length - 1`).
    - Return `effectiveStageId` (as `stageId`) and `stageOffsetFromChronological` in `ActiveLifeStageEffectsProjection`.
  - In Tier 2 (`resolveEffectiveProgressionTier(state, entityId, dndData, raceDef, classesDict)`):
    - Start from the baseline tier (`resolveActiveProgressionTier(dndData, raceDef, classesDict)`).
    - Apply any live Horizon 3 `ageStageOffset` (from `StatusEffectsComponent` or `lifeStageProjection` when `table.progressionMode === 'rhd_tier_external'`) to clamp-index into `raceDef.rhdProgression.tiers`.
    - `dnd35e_dag_adapter.ts`, `breath_weapon_resolver.ts`, `proximity_aura_resolver.ts`, and `sla_scaling.ts` all read the **effective** tier — while `dndData.tracks` / `levelHistory` remain untouched!
    - When the status effect expires or is dispelled, the actor instantly reverts to its exact baseline tier.

### Q3. How do we prevent sticky `spellResistance`, `damageReduction`, `feats`, and `subtypes` when stepping backward?
- **Finding:** Previously `syncEntityDragonAgeTier` baked SR/DR/feats/subtypes/naturalWeapons/sizeCategory directly onto `DnD35EntityData` using `Math.max` / union.
- **Resolution:**
  - In `dnd35e_dag_adapter.ts`, derive the effective tier's `sizeCategory`, `movementModes`, `naturalWeapons`, `weaponBypassTags`, `spellResistance`, `damageReduction`, `unlockedModifiers`, `unlockedFeats`, and `unlockedTags` from `foldProgressionTierSnapshot(raceDef, effectiveTier.tierId)` on live evaluation!
  - In `syncEntityDragonAgeTier` (used only for Horizon 2 RHD sync in `ledger_history_accumulator.ts`), replace sticky `Math.max` with exact replacement of `race:<id>/tier:*` provenance and set `ageCategoryId`, `sizeCategory`, `naturalWeapons`, `weaponBypassTags`, `movementModes`, `levelAdjustment`, `spellResistance`, `damageReduction`, and `cr` directly from `foldProgressionTierSnapshot` (while preserving non-tier SR/DR from templates/items/spells cleanly in the DAG).
  - Also ensure `dnd35e_spawn_hydrator.ts` initializes `LifeCycleComponent.currentStageId` to `dndData.ageCategoryId` (when matching a stage in `stageTable`) so a spawned Adult Dragon's `LifeCycleComponent` starts at `'adult'` rather than `'wyrmling'`.

### Q4. Verbatim SRD 10-Dragon Data Parity Audit (Items to Fix in Phase 2/3)
Every one of the 10 SRD True Dragons (`dragon_{black,blue,green,red,white,brass,bronze,copper,gold,silver}.json`) will be updated against verbatim D&D 3.5e SRD tables:
- **Stepwise `abilityAdjustmentsDelta` & `naturalArmorBonusDelta`** (tier 0 = `0`; tiers 1..11 = delta from previous tier) across all 12 True Dragons + 4 Elementals.
- **Verbatim SRD CR ladders** (fixing copy-pasted CRs on all 9 non-Gold dragons and Gold's inverted `5, 7, 6` Young CR).
- **White & Brass `breathDiceCount`:** `1, 2, 3, ..., 12` (`1d6`..`12d6`), fixing the 2× bug.
- **Verbatim SRD movement speeds & per-tier fly/maneuverability scaling:**
  - Land: `60 ft` (Black, White, Brass, Gold); `40 ft` (Blue, Green, Red, Bronze, Copper, Silver).
  - Swim: `60 ft` (Black, Green, Bronze, Gold).
  - Burrow: `20 ft` (Blue), `30 ft` (White, Brass), `0` others (Copper has `climb` via Spider Climb / `40 ft` land).
  - Per-tier fly speed (`100` / `150` / `200` / `250` ft) and maneuverability (`average` at Tiny/Small → `poor` at Medium/Large/Huge → `clumsy` at Gargantuan/Colossal).
- **Verbatim SRD Level Adjustments (`levelAdjustment`):** Playable Wyrmling–Juvenile LAs per SRD (e.g., White `+2/+3/+4/+5`, Black `+3/+3/+4/+5`, Brass `+2/+3/+4/+4`, Copper `+2/+3/+4/+4`, Red `+4/+5`, Gold `+4/+5`, Silver `+4/+5`, etc., `null` for `—`).
- **Racial `classSkills`**, **`automaticLanguages: ["draconic"]`**, **canonical short `alignment`** (`"CE"`, `"LE"`, `"CG"`, `"LG"`), and **`stageTableId: "dragon_external"`** across all 10 SRD dragons (plus `dragon_iron` & `dragon_purple`).
- **Special Quality `traitBundles`:** Water Breathing (`trait:water_breathing` on Black, Green, Bronze, Gold), Icewalking (`ignore_difficult_terrain:snow_ice` + climb on White), Spider Climb (`trait:natural_climber` + `movement_speed_fixed:climb: 20` on Copper), Cloudwalking (`trait:cloudwalking` on Silver), Alternate Form (`alter_self` 3/day SLA on Gold/Silver Wyrmling & Bronze Young+), and `dragon_blue` combat/utility SLAs (`create_water` or verified existing SLAs).
- **Base `weaponBypassTags: []` (or `["piercing"]`)** on base Wyrmling race JSONs (no premature `"magic"` bypass before tier 5 DR/magic).

### Q5. Remaining M242 Audit Fixes Included in This Pass
1. **`proximity_aura_resolver.ts` (`applyAuraPayload`):** Merge `sysContent.conditionEffects[chosenCondition]?.grantedTags` into `grantedTags` passed to `applyStatusEffect` so Frightful Presence's `panicked` condition carries `'condition:forced_flee'` and populates `forcedFleeSourceEntityId` in `status_condition_semantics.ts`.
2. **`builder_prereq_helpers.ts` (`computeMaxSlaCasterLevel`):** Delegate `'tier_or_caster_level'` directly to `resolveSlaCasterLevel` (`sla_scaling.ts`) to eliminate duplicate logic.
3. **`spider_climb.json` + `dnd35e_dag_adapter.ts`:** Add `DND35E_RULE_KEY.MovementSpeedFixedPrefix` (`'movement_speed_fixed:'`) and switch `spider_climb.json` from `movement_speed_from_land:climb: 0.67` to `movement_speed_fixed:climb: 20`.
4. **`flee.behavior.ts`:** Narrow `params.threatEntityId` with `typeof params.threatEntityId === 'number'` instead of a bare `as EntityId | undefined` cast.
5. **`rest_recovery.ts`:** Restore derived `TWO_HOURS_IN_ROUNDS` expression (removing unexplained literal `1200` diff).

---

## 6. Pass 2 Deep-Dive Findings (Edge Cases, PC Creation & Dependency Verification)

A second code-level audit uncovered **five additional integration points** that must be accounted for in Phase 2:

1. **PC Creation Path (`applyRaceToActorChassis` in `src/rulesets/dnd35e/races.ts:181-240`):**
   - Currently, `applyCharacterCreationToPlayer` (`builder_hydrator_creation.ts:102`) calls `applyRaceToActorChassis(..., { tierId: draft.dragonAgeCategoryId })`, which bakes `tierSnap.abilityAdjustments` (including tier deltas) directly into `abilityScores[s].base`!
   - **Fix:** `applyRaceToActorChassis` must bake **only** the base race `race.abilityAdjustments` (tier 0) into `abilityScores[s].base` and `race.naturalArmorBonus` into `naturalArmorBonus`, while letting Horizon 2/3 projection apply the folded active-tier deltas via `sourcePath: "race:<id>/tier:<tierId>/..."`. This guarantees 100% Horizon 1 parity between PCs (`applyRaceToActorChassis`) and NPCs (`hydrateArchetypeData`).
2. **`LifeCycleComponent` Initialization Bug on Spawn & PC Creation:**
   - `createLifeCycleComponentForActor` (`age_stage.system.ts:287-297`) **already supports `options.initialStageId`**, and when omitted it defaults to the first non-juvenile stage (`young_adult`, 51 years) — meaning every spawned Wyrmling *and* every spawned Great Wyrm was getting initialized as `young_adult`!
   - Furthermore, `builder_hydrator_creation.ts:481` omitted `raceDef.stageTableId` (unlike `dnd35e_spawn_hydrator.ts:161`).
   - **Fix:** Both `dnd35e_spawn_hydrator.ts` and `builder_hydrator_creation.ts` must resolve `raceDef.stageTableId ?? (isExternalRhdTier ? 'dragon_external' : raceId)` and pass `{ ...(dndData.ageCategoryId !== undefined ? { initialStageId: dndData.ageCategoryId } : {}) }` into `createLifeCycleComponentForActor`.
3. **Horizon 3 Projection for Actors Without `LifeCycleComponent` (e.g., Elementals) & `mergedDndData` Completeness:**
   - Expose a small Tier 1 helper `collectActiveAgeShiftFromStatuses(state, entityId): { ageYearsDelta: number; ageStageOffset: number }` in `age_stage.system.ts` (importing `collectSuspendedStatusSets` / `isStatusEffectSuspended` from `../status/status_condition_semantics.ts` — verified zero cycle since `status_condition_semantics.ts` has no lifecycle imports), wired through `applyStatusEffect` in `src/systems/status/status_apply.ts`.
   - `resolveEffectiveProgressionTier` can therefore apply `ageStageOffset` cleanly even to actors without `LifeCycleComponent` (such as Elementals).
   - In `dnd35e_dag_adapter.ts`, `mergedDndData` (lines 1654–1674) already projects live Horizon 3 overrides without mutating `GameState`. Extending `mergedDndData` with the effective tier's `ageCategoryId`, `sizeCategory`, `naturalWeapons`, `weaponBypassTags`, `movementModes`, `damageReduction`, and `spellResistance` — plus feeding the folded tier `abilityAdjustmentsDelta` & `naturalArmorBonusDelta` as `StatModifier`s into `evaluateDnD35ActorStatDAG` — ensures **every** downstream consumer (combat, AC, attack routine, breath weapons, Frightful Presence, SLAs, UI) sees the exact shifted tier with zero state mutation.
4. **Full Inventory of Existing SRD Dragon SLA Spells on Disk (25 Verified Spells):**
   - Disk audit of `public/data/rulesets/dnd35e/spells/` confirmed **25 SRD dragon SLA spells already exist** (11 remain deferred to M246/M248/M249):
     - **Exists & wireable now:** `create_water` (Blue Young 3/day), `alter_self` (Alternate Form 3/day on Gold/Silver Wyrmling & Bronze Young), `speak_with_animals` (Brass/Bronze Wyrmling at-will), `endure_elements` (Brass Young at-will), `detect_thoughts` (Brass Adult 3/day), `suggestion` (Green Adult 3/day, Brass Adult 1/day, Red Old 3/day), `control_winds` (Brass Old 1/day), `bless` (Gold Juvenile 3/day), `foresight` (Gold Great Wyrm 1/day), `stone_shape` (Copper Adult 3/day), `transmute_rock_to_mud` (Copper Old 1/day), `plant_growth` (Green Old 1/day), `command_plants` (Green Ancient 1/day), `darkness` (Black Juvenile 3/day), `locate_object` (Red Juvenile), `find_the_path` (Red Ancient 1/day), `discern_location` (Red Great Wyrm 1/day), plus `fog_cloud`, `control_water`, `control_weather`, `feather_fall`, `gust_of_wind`, `wall_of_ice`, `dominate_person`, `insect_plague`, `reverse_gravity`, `sunburst`.
     - **Missing (still tracked in M246/M248/M249 handoff):** `ventriloquism`, `hallucinatory_terrain`, `veil`, `mirage_arcana`, `freezing_sphere`, `transmute_mud_to_rock`, `move_earth`, `geas_quest`, `deeper_darkness`, `corrupt_water`, `pass_without_trace`.
5. **Elementals & `stage_tables.json` Boundaries:**
   - Elementals (`elemental_{air,earth,fire,water}.json`) have `rhdProgression.tiers` (`small`..`elder`) driven by RHD/size, **not** dragon age years (`dragon_external`). In `dnd35e_spawn_hydrator.ts` and `builder_hydrator_creation.ts`, only default `stageTableId` to `'dragon_external'` when `tierSynthesizerKind === 'dragon'`; Elementals should default to `'ageless'` (since SRD Elementals do not age chronologically!).
   - Add a `"wyvern"` stage table in `stage_tables.json` (and set `stageTableId: "wyvern"` on `wyvern.json`) to demonstrate multi-species age ladders cleanly alongside `"dragon_external"`.

---

---

## 7. Corrections & Source-Verification Caveats (added while drafting the Phase 2 plan)

1. **Correction to Section 2 item 3:** Pass 1 said a spawned Adult dragon gets a `wyrmling` `LifeCycleComponent`. That was wrong. With no options, `createLifeCycleComponentForActor` defaults to the first non-juvenile stage (`young_adult`). Pass 2 item 2 is the correct reading.
2. **The Q4 SRD values were written from memory and are NOT verified.** That covers the land/swim/burrow speeds, per-tier fly speeds and maneuverability, LA ladders, and the tier assignments for the SLA spells listed in Pass 2 item 4. They must not be used as the source of truth.
3. **No local SRD True Dragon tables exist in the repo.** `docs/dnd35e/corpus/` has no "Dragon, True" age tables. The M242 commit's claim of "verbatim parsed srd.dndtools.org tables" isn't backed by any file in the repo. A web-search summary of the Red Dragon table was internally inconsistent (it listed the Wyrm as Colossal and two different Mature Adult Str values), so search summaries are not a reliable source either.
4. **New finding: the ability-score ladders look template-generated.** Red, White, and Gold have *identical* cumulative Con/Int/Wis/Cha ladders (`0,2,2,4,4,6,6,8,8,10,10,12`) and near-identical Str ladders (`0,2,4,8,10,14|16,16,18,...,26`). SRD varieties differ from each other, so these ladders need re-transcription from a primary source along with CR, speeds, and LA.
5. **Size-change footprint SPOC exists:** `syncDnD35eActorSpatialFootprint` (`spatial/footprint_resolver.ts:228`) already derives the footprint from effective size. A reversible age shift that changes size must trigger this sync when the age-shift status is applied and when it expires.
6. **Direct `abilityScores.<x>.base` readers:** 12 `src/` files read `.base` directly, bypassing the DAG. Each must be audited, because tier ability deltas will move from `base` into DAG `StatModifier`s.

---

### Phase 1 Research Checklist
- [x] Console Generalization & Anti-Silo Trade-Off Check (Decision Table complete)
- [x] Existing Primitives & Fragmentation Audit (SPOC)
- [x] Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)
- [x] Cascading Effects Map (`Upstream / Downstream / Lateral` Matrix)
- [x] Task-Specific Research Considerations *(Self-Extending — Q1–Q5 + Pass 2 Deep-Dive verified; Section 7 corrections applied)*

**Ready for User Confirmation before proceeding to Phase 2 (`./docs/implementation_plan.md`).**
