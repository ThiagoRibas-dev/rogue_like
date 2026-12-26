# Milestone 242b — Unified Reversible Age/Size Progression & True Dragon Parity Fixes: Implementation Plan (Phase 2)

> **Status:** Implemented (Phase 3 complete) — verifying via `.\verify.bat`.
> **Inputs:** Confirmed research in `docs/research_notes.md` (Sections 1–7) + verbatim SRD ledger in `docs/dnd35e/true_dragon_parity_ledger.md` + updated compendium `docs/dnd35e/corpus/compendium/monsters/template/DRAGON *.md`.

---

## 0. Open Decisions (need User input before coding)

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| **D1** | **Source of truth for SRD True Dragon data** | ~~(a) User pastes/drops SRD tables~~ | **RESOLVED** — transcribed verbatim into `docs/dnd35e/true_dragon_parity_ledger.md` from user's `d20srd.org` paste. |
| **D2** | **Semantics of non-additive tier fields** under "diff from previous tier" | (a) **Hybrid:** additive fields (`abilityAdjustmentsStep`, `naturalArmorBonusStep`) are stepwise deltas; `hitDice`, `sizeCategory`, `cr` stay required absolute values on every tier; optional fields (`spellResistance`, `damageReduction`, `innateCasterLevel`, `breathDiceCount`, `movementModes`, `frightfulPresence`, `levelAdjustment`, `unlockedNaturalWeapons`) **carry forward** from the previous tier when omitted; (b) everything is a numeric delta | **(a).** Deltas of size, CR, or DR type are meaningless. Carry-forward keeps the "only author what changes" property. |
| **D3** | **Rename the delta fields on `DnD35ProgressionTierSchema`** | (a) Rename `abilityAdjustmentsDelta` → `abilityAdjustmentsStep` and `naturalArmorBonusDelta` → `naturalArmorBonusStep`; (b) keep the names and silently change their meaning | **(a).** The meaning changes from cumulative to stepwise, so stale cumulative data should fail loudly at Zod load instead of silently doubling stats. Templates keep their own `naturalArmorBonusDelta` (different schema, unaffected). |
| **D4** | **Baseline tier vs. chronological age for dragons** | (a) Baseline tier = explicit `ageCategoryId`, else the RHD-derived tier (Horizon 2). `LifeCycleComponent` chronology only contributes the **offset** caused by temporary `ageYearsDelta` / `ageStageOffset` effects; natural aging past a threshold does **not** auto-grant RHD; (b) chronological age drives the tier directly | **(a).** Matches your Q2 answer and avoids two competing sources of truth. Natural chronological advancement into a new category (granting RHD) is a future milestone. |
| **D5** | **What a temporary age shift changes** | (a) Overlay only: size, ability steps, natural armor, SR, DR, speeds, natural weapons, breath dice, Frightful Presence, tier SLAs, innate CL, LA display. HD/BAB/saves/HP/feats/skills from `levelHistory` stay unchanged; (b) also suppress or add RHD | **(a)**, per your Q2 answer. Please confirm that innate CL and tier SLAs are part of the overlay (an "Adult-for-an-hour" Wyrmling casts as an Adult). |
| **D6** | **Evict `syncEntityDragonAgeTier`** | (a) Delete it. `ledger_history_accumulator.ts` only sets `ageCategoryId`; all tier stats are projected live; (b) keep it as a destructive Horizon 2 sync | **(a).** It's the root of the sticky SR/DR/feat bugs and has exactly one caller. |

**Explicit non-goals (future refinements):** the ability-increase-every-4-HD double-dip guard you mentioned, natural chronological tier advancement granting RHD, a generic Console "size ladder" schema for non-tiered monsters (`advancementByHd` already covers that), and authoring the 11 missing dragon SLA spells (still handed off to M246/M248/M249).

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Primitive | Concrete Interface & File | Reuse Contract | Non-Goals | Still Right at Code Level? |
| --- | --- | --- | --- | --- |
| **Tier 1 age-shift fields** | `ActiveStatusEffect.ageYearsDelta?`, `.ageStageOffset?` (`src/types/components.types.ts`), passed through `ActiveStatusEffectMetadata` in `applyStatusEffect` (`src/systems/status/status_apply.ts`) | Any spell, curse, item, or aura can shift age temporarily. Expiry or dispel restores the baseline automatically. | No D&D math in Tier 1. | **Yes.** Two optional serializable numbers, no new component. |
| **Tier 1 `collectActiveAgeShiftFromStatuses`** | `src/systems/lifecycle/age_stage.system.ts` | Sums non-suspended shifts. Used by `collectActiveLifeStageEffects` (humanoids/livestock) and by the Tier 2 tier projection (works even without a `LifeCycleComponent`, e.g. Elementals) | Doesn't resolve D&D tiers. | **Yes.** Zero-cycle import (`status_condition_semantics.ts` has no lifecycle imports). |
| **Tier 2 `foldProgressionTierSnapshot`** | New `src/rulesets/dnd35e/families/progression_tier_projection.ts` (keeps `dragon_tier_effects.ts` under ~250 lines) | Pure fold over `tiers[0..targetIdx]`: sums step deltas, applies carry-forward, merges natural weapons by `id`, accumulates bundles. Single source for dragons **and** elementals. | No `GameState` access. | **Yes.** It replaces `resolveDragonTierSnapshot`'s fold body (which becomes a thin wrapper, then gets evicted in Step 4). |
| **Tier 2 `resolveEffectiveProgressionTier`** | Same file | `baseline = resolveActiveProgressionTier(...)` (existing SPOC) → `offset = Σ ageStageOffset + stageIndexDelta(ageYearsDelta)` → clamp into `tiers`. The one entry point for every live consumer. | Never writes state. | **Yes.** |
| **Tier 2 `movement_speed_fixed:<mode>`** | `DND35E_RULE_KEY.MovementSpeedFixedPrefix`, consumed next to `MovementSpeedFromLandPrefix` in `dnd35e_dag_adapter.ts:1292` | Flat speed grants (*Spider Climb* 20 ft, *Fly*, items, racial) | Doesn't replace the land multipliers. | **Yes.** |

---

## 2. SPOC & Reuse Table (Step 1 first + Old-Brain Eviction)

| Operation / Concern | Canonical SPOC (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Tier stat folding | **Create** `foldProgressionTierSnapshot` | `dragon_synthesizer.ts`, `elemental_synthesizer.ts` (evicts its inline delta addition, lines 26–33 & 66), `races.ts:191`, `builder_ecl.ts:124`, `builder_draft_prereq_context.ts:48`, `archetype_resolver.ts:194`, `breath_weapon_resolver.ts:339`, `dnd35e_quickcast_model.ts:686` | Three independent fold implementations reduced to one. |
| Live effective tier | **Create** `resolveEffectiveProgressionTier` (wraps the existing `resolveActiveProgressionTier`) | `dnd35e_dag_adapter.ts:1187`, `effect_bundle.ts:420`, `invariant_scaling.ts:348`, `roll_intervention.ts:411`, `ledger_resource_pools.ts:185,1039`, `sla_scaling.ts:128,188`, `proximity_aura_resolver.ts` (FP), `breath_weapon_resolver.ts`, `level_ledger.ts:149` | Prevents consumers from reading `dndData.ageCategoryId` raw and missing temporary shifts. |
| Tier → `DnD35EntityData` mutation | **Evict** `syncEntityDragonAgeTier` (D6) | `ledger_history_accumulator.ts:74` (now sets only `ageCategoryId`) | Ends sticky SR/DR, feat/subtype accretion, and lossy `base` clamping. |
| Race application at creation | **Extend** `applyRaceToActorChassis` (`races.ts:181`) | `builder_hydrator_creation.ts:102`, archetype hydration | Bakes only Tier 0 adjustments into `base`, giving PC/NPC Horizon 1 symmetry. |
| LifeCycle initialization | **Extend** call sites of the existing `createLifeCycleComponentForActor({ initialStageId })` | `dnd35e_spawn_hydrator.ts:157-165`, `builder_hydrator_creation.ts:479-489` | Fixes every dragon spawning as `young_adult`, and the builder ignoring `raceDef.stageTableId`. |
| Footprint after size change | **Reuse** `syncDnD35eActorSpatialFootprint` | Age-shift status apply/expire hook (same path *Enlarge Person* uses; located in Step 2) | Prevents a de-aged Colossal dragon from keeping a 6×6 footprint. |
| SLA CL formula | **Reuse** `resolveSlaCasterLevel` | `builder_prereq_helpers.ts:321-326` (delegates instead of duplicating) | Removes the second `tier_or_caster_level` implementation. |
| Aura condition tags | **Extend** `applyAuraPayload` (`proximity_aura_resolver.ts:448-456`) to merge `conditionEffects[chosenCondition].grantedTags` | Frightful Presence and every future fear aura | Fixes the `forcedFleeSourceEntityId` gap and mirrors `breath_weapon_resolver.ts:683-688`. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Mechanism | Passes Litmus Test? |
| --- | --- | --- | --- |
| Age-category growth | Per-dragon cumulative tables / `if (tierSynthesizerKind === 'dragon')` stat code | Stepwise `abilityAdjustmentsStep` / `naturalArmorBonusStep` plus carry-forward fields, folded by one SPOC | **Yes** |
| Age ladder (years → category) | Hardcoded year brackets in `.ts` | `stage_tables.json` `dragon_external` (12 stages, `stageId` = `tierId`) and a new `wyvern` table; races reference `stageTableId` | **Yes** |
| Temporary aging / de-aging | Mutating `birthTurn` or `levelHistory` | `ageYearsDelta` / `ageStageOffset` on `ActiveStatusEffect` | **Yes** |
| Elementals not aging | Branching on creature type | `stageTableId: "ageless"` in JSON; the spawn default uses `tierSynthesizerKind` only as a fallback preset | **Yes** |
| Flat climb speed | Per-spell special case | `movement_speed_fixed:climb` RuleOverride | **Yes** |

Canonical names: D3 renames are a hard eviction with no alias. No uncached `.parse()` gets added. Folding runs on already-parsed definitions and is memoized per `(raceDef, tierId)` via `WeakMap<DnD35RaceDefinition, Map<string, Snapshot>>`.

---

## 4. Step-by-Step Blueprint

### Step 0 — SRD Source Ledger (BLOCKED on D1)
- Add primary-source pages under `docs/dnd35e/corpus/compendium/monsters/true_dragons/<variety>.md`.
- Author `docs/dnd35e/true_dragon_parity_ledger.md`: one table per variety (12 rows × HD, size, Str–Cha, NA, CR, SR, DR, breath dice, innate CL, land/fly/swim/burrow/climb + maneuverability, LA, SLAs, special qualities), each row citing its source file and line.
- Every JSON value in Step 7 must trace to a ledger row.

### Step 1 — Tier 2 Projection SPOC (create first)
`src/rulesets/dnd35e/families/progression_tier_projection.ts`:
```ts
/** Cumulative, carry-forward-resolved view of a race's progression at one tier. */
export interface FoldedProgressionTier {
  readonly tier: DnD35ProgressionTier;            // the raw target tier
  readonly tierIdx: number;                       // 0-based index into tiers
  readonly abilityDeltaFromBase: Readonly<Record<AbilityId, number>>; // Σ abilityAdjustmentsStep[0..idx]
  readonly naturalArmorDeltaFromBase: number;     // Σ naturalArmorBonusStep[0..idx]
  readonly sizeCategory: CreatureSizeCategory;
  readonly hitDice: number;
  readonly cr: number;
  readonly spellResistance?: number | undefined;      // carry-forward
  readonly damageReduction?: DnD35DamageReduction | undefined;
  readonly innateCasterLevel?: number | undefined;
  readonly innateCastingClassId?: string | undefined;
  readonly breathDiceCount?: number | undefined;
  readonly frightfulPresence: boolean;
  readonly levelAdjustment: number | null;
  readonly movementModes: MovementModes;          // race base ⊕ carried tier overrides
  readonly naturalWeapons: ReadonlyArray<NaturalWeaponDescriptor>; // size-scaled + merged by id
  readonly weaponBypassTags: ReadonlyArray<string>; // + magic iff damageReduction present
  readonly unlockedModifiers: ReadonlyArray<StatModifier>; // sourcePath race:<id>/tier:<tierId>/...
  readonly unlockedFeats: ReadonlyArray<string>;
  readonly unlockedTags: ReadonlyArray<string>;
  readonly unlockedBreathModes: ReadonlyArray<DnD35BreathWeaponMode>;
}

export function foldProgressionTierSnapshot(
  raceDef: DnD35RaceDefinition,
  tierId: string
): FoldedProgressionTier | undefined;

/** Live effective tier: baseline (Horizon 2) shifted by temporary age effects (Horizon 3). */
export function resolveEffectiveProgressionTier(
  state: Readonly<GameState>,
  entityId: EntityId,
  dndData: Pick<DnD35EntityData, 'ageCategoryId' | 'tracks'>,
  raceDef: DnD35RaceDefinition | undefined,
  classesDict?: Readonly<Record<string, unknown>>
): { readonly baseline: DnD35ProgressionTier; readonly effective: FoldedProgressionTier; readonly offset: number } | undefined;
```
- Offset rule (D4): `offset = Σ ageStageOffset + (stageIdx(ageDays + Σ ageYearsDelta·daysPerYear) − stageIdx(ageDays))`. The second term applies only when the actor has a `LifeCycleComponent` whose table `stageId`s match the race's `tierId`s. The result is clamped to `[0, tiers.length − 1]`.
- Unit tests (pure-math fixtures are allowed here): fold equivalence, carry-forward, natural-weapon merge, magic-bypass gating, clamp at both ends.

### Step 2 — Tier 1 Age-Shift Primitives
- `components.types.ts`: add `readonly ageYearsDelta?: number | undefined; readonly ageStageOffset?: number | undefined;` to `ActiveStatusEffect`. Mirror them in `ActiveStatusEffectMetadata` (`status_condition_semantics.ts:28`) and pass them through in `applyStatusEffect` (`status_apply.ts:101`) using conditional spreads (`exactOptionalPropertyTypes`).
- `age_stage.system.ts`: export `collectActiveAgeShiftFromStatuses(state, entityId)`. In `collectActiveLifeStageEffects`, resolve the **effective** stage from shifted age days plus the clamped stage offset, and add `chronologicalStageId` to `ActiveLifeStageEffectsProjection` (`src/types/lifecycle.types.ts`). The human Venerable penalties then follow a magically aged human too.
- Locate the existing apply/expire hook that calls `syncDnD35eActorSpatialFootprint` for size buffs (planning trap P3). Make the age-shift status trigger it the same way.

### Step 3 — Schema Changes (D2/D3)
`creature_system.types.ts` `DnD35ProgressionTierSchema`:
```diff
-  abilityAdjustmentsDelta: z.object({...}).default({}),
-  naturalArmorBonusDelta: z.number().int().default(0),
-  frightfulPresence: z.boolean().default(false),
+  /** Stepwise delta from the PREVIOUS tier (tier 0 = delta from race base). */
+  abilityAdjustmentsStep: z.object({...}).default({}),
+  /** Stepwise natural armor delta from the previous tier. */
+  naturalArmorBonusStep: z.number().int().default(0),
+  /** Omitted = carry forward from previous tier (tier 0 default false). */
+  frightfulPresence: z.boolean().optional(),
```
- `class_race_validator.ts`: require tier 0 steps to be all-zero (base = lowest tier), keep the sequential `tierIndex` check, and require `stageTableId`'s `stageId`s to equal the race's `tierId`s when the table is `rhd_tier_external`.

### Step 4 — Route All Consumers & Evict Old Brains
1. `dragon_synthesizer.ts` / `elemental_synthesizer.ts` → `foldProgressionTierSnapshot`. `DnD35Archetype` output stays a **full statblock** (`bestiary_races_templates.test.ts` stays green).
2. `archetype_resolver.ts`: when hydrating a tiered race into live `DnD35EntityData`, store Tier 0 `abilityScores` and `naturalArmorBonus` (archetype minus `abilityDeltaFromBase` / `naturalArmorDeltaFromBase`) plus `ageCategoryId`.
3. `races.ts` `applyRaceToActorChassis`: bake only `race.abilityAdjustments` (Tier 0). The tier still selects the starting RHD count.
4. `ledger_history_accumulator.ts`: set `ageCategoryId` from `resolveHighestDragonTierForHd`. **Delete** `syncEntityDragonAgeTier`.
5. `dnd35e_dag_adapter.ts`: compute `resolveEffectiveProgressionTier` once per evaluation and feed:
   - ability deltas as `StatModifier`s (`bonusType: 'untyped'`, `sourcePath: race:<id>/tier:<tierId>/ability:<ab>`, the same pattern lifecycle stage modifiers use at lines 1249–1258);
   - `baseSize` (1341), `baseNaturalArmor` (1357, `+ naturalArmorDeltaFromBase`), and `baseMovementSpeeds` (1366) from the folded tier;
   - `mergedDndData` (1654–1674) with the effective `ageCategoryId`, `sizeCategory`, `naturalWeapons`, `weaponBypassTags`, `spellResistance` (max with item SR), and tier `damageReduction`;
   - the existing tier-bundle loop (1186–1197) iterating up to the **effective** tier.
6. Route every row in §2 "Live effective tier" through `resolveEffectiveProgressionTier`. Delete `resolveDragonTierSnapshot` once it has zero importers.
7. Audit the 12 direct `.abilityScores.<x>.base` readers (research §7.6). Most are damage/drain bookkeeping and stay as-is. Any reader that needs the *effective* score switches to the DAG.

### Step 5 — LifeCycle Initialization
- `dnd35e_spawn_hydrator.ts` and `builder_hydrator_creation.ts` both use:
  `stageTableId = raceDef.stageTableId ?? (tierSynthesizerKind === 'dragon' ? 'dragon_external' : tierSynthesizerKind === 'elemental' ? 'ageless' : raceId)` with `{ initialStageId: dndData.ageCategoryId }` when defined.
- `stage_tables.json`: expand `dragon_external` to 12 stages (`minAgeYears` 0, 6, 16, 26, 51, 101, 201, 401, 601, 801, 1001, 1201, using the table you provided), with `isJuvenile` for wyrmling–juvenile and `canReproduce` from young_adult. Add a `wyvern` table (**values from D1 source**).

### Step 6 — M242 Residual Fixes
1. `applyAuraPayload`: merge `sysContent.conditionEffects[chosenCondition]?.grantedTags` into `grantedTags`.
2. `computeMaxSlaCasterLevel`: delegate `tier_or_caster_level` to `resolveSlaCasterLevel`.
3. `MovementSpeedFixedPrefix` plus `spider_climb.json` → `movement_speed_fixed:climb: 20`.
4. `flee.behavior.ts`: `typeof params.threatEntityId === 'number'` narrowing.
5. `rest_recovery.ts`: restore `Math.max(1, Math.floor(EIGHT_HOURS_IN_ROUNDS / FAST_REST_DIVISOR))`.

### Step 7 — Data Migration & SRD Parity (two commits-worth of diffs, kept separate)
- **7a. Lossless mechanical migration:** a scratch script (`<artifacts>/scratch/migrate_tiers_to_steps.ts`, not shipped) converts all 16 tiered races (12 dragons + 4 elementals) from cumulative to stepwise + carry-forward. **Gate:** `fold(new)[i]` must equal `old[i]` for every tier and every field before anything else is changed. That proves the migration itself changed no stats.
- **7b. SRD corrections (after Step 0):** apply ledger values for the 10 SRD dragons (ability steps, CR, speeds/maneuverability, LA, `classSkills`, `automaticLanguages`, canonical `alignment`, `traitBundles`, SLAs, `stageTableId`, base `weaponBypassTags` without `magic`). Iron/Purple only get `stageTableId` and the migration. Wyvern gets `stageTableId: "wyvern"`.

### Step 8 — Tests, Docs & SSOT
- Update `m242_true_dragon_races_parity.test.ts` (it asserts raw `tiers[5].abilityAdjustmentsDelta.str`, so switch it to folded/ledger expectations).
- New `tests/dnd35e/m242b_reversible_age_progression.test.ts` (live pipeline, see §6).
- `docs/MILESTONES.md` (M242 correction note + M242b), `docs/DECISIONS.md` (stepwise + carry-forward, D4/D5), `docs/ARCHITECTURE.md` (Horizon 3 age shift), `docs/ssot/ssot_dnd35e.json` + `ssot_console.json` (new file, evicted symbols), then `bun scripts/map-codebase.ts`, `bun scripts/audit-content-parity.ts`, and the primitive fingerprint scripts.

---

## 5. Cascading Effects & Dependency Check

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| D3 field rename | 16 race JSONs; any campaign override (grep: **none** in `public/data/campaigns/`) | All fold consumers (§2) | `content_parity_baseline.json`, the editor form for races (derives from Zod, so it gets the new field names automatically) |
| Tier stats leave `DnD35EntityData` | `archetype_resolver`, `races.ts`, ledger accumulator | DAG, footprint, combat, breath, auras, SLAs, quickcast UI, `DnD35eInspector.tsx`, `CharBuilderRaceAbilitiesStep.tsx` | Save files: old saves have tier-baked `base` scores (**P1**) |
| Tier 1 age fields | Status applicators | `age_stage.system.ts`, Tier 2 projection, footprint sync | `save.ts` (plain optional numbers, no migration needed) |
| `lint:arch` | `progression_tier_projection.ts` imports `systems/lifecycle` (rulesets → systems is the allowed downward direction, matching existing `dnd35e_dag_adapter.ts` imports) | — | — |

---

## 6. Authentic Live-Pipeline Test Strategy

All through real entry points (`applyCharacterCreationToPlayer`, `applyLevelUpToActor`, `onDnD35eEntitySpawned`, `applyStatusEffect`, `evaluateDnD35eEntityDAG`, `processAITurn`):
1. **PC dragon parity:** create a PC Red Wyrmling via the builder and spawn an NPC `dragon_red_wyrmling`. Both must store identical Tier 0 `base` scores and evaluate to identical DAG scores.
2. **Reversible shift round-trip:** take an Adult Red NPC, apply `ageStageOffset: -4` (→ Very Young). Assert size Large, footprint 2×2, SR none, DR none, no FP aura, breath dice 4, and unchanged HD/HP/BAB/feats. Expire the effect, then assert byte-identical `DnD35EntityData` and the original DAG values.
3. **Forward shift + clamp:** Great Wyrm `+3` stays Great Wyrm; Wyrmling `-2` stays Wyrmling.
4. **`ageYearsDelta` on a humanoid:** a human aged +40 years gets the Middle-Aged/Old modifiers while the status is active; they vanish when it ends.
5. **Elemental:** a Small Fire Elemental gets the `ageless` table, and an `ageStageOffset: +2` effect gives Large stats (no LifeCycle dependency).
6. **LifeCycle init:** spawned Adult dragon has `currentStageId === 'adult'`; a builder PC Wyrmling has `'wyrmling'`.
7. **Frightful Presence flee:** a panicked low-HD target flees *away from the dragon* past a closer hostile decoy.
8. **Save/load** mid-shift, then expire after load.
9. **Migration gate** (7a) as a one-off script assertion, plus a permanent test that folding every tiered race produces a monotonic HD/size ladder.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

- **P1 — Old saves with tier-baked `base` scores.** Loading a pre-M242b save would double-apply tier deltas. *Resolution:* save-schema migration in `save.ts`. For actors with a tiered `raceId` and `ageCategoryId`, subtract the **pre-migration cumulative** delta once, gated by the save version. Needs confirmation that save back-compat matters for this project; if saves are disposable, skip it and document that.
- **P2 — Two sources of `sizeCategory`.** Templates and *Enlarge* also modify size. *Resolution:* the effective tier sets the **base** size fed to the DAG. Size-step modifiers keep stacking on top as today (`size_step` bonus type), so ordering is tier → template → spells.
- **P3 — Footprint sync trigger.** The hook location still needs to be confirmed in Step 2. If size buffs currently only sync on turn start, the age shift inherits that timing (acceptable, documented).
- **P4 — Breath-weapon pool on a shift.** The cooldown pool is keyed by mode. A shift that removes a mode (`minTierIndex`) must hide it without deleting pool state, so it comes back intact when the shift ends.
- **P5 — Memoization correctness.** The fold cache is keyed by the frozen `raceDef` object identity. The campaign editor creates new objects on edit, so the cache invalidates naturally.

---

### Phase 2 Planning Checklist
- [x] Re-Evaluate Generalizations Against Concrete Design (§1)
- [x] SPOC & Reuse Table with Step 1 SPOC first + Old-Brain Eviction (§2)
- [x] Declarative Purity & Canonical Schema Audit (§3)
- [x] Cascading Effects & Dependency Check (§5)
- [x] Authentic Live-Pipeline Test Strategy (§6)
- [x] Task-Specific Planning Considerations P1–P5 (§7)
- [ ] **Open Decisions D1–D6 answered** → then a detail pass adding exact diffs for Steps 4–5
