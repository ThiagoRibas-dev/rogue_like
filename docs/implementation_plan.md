# Wave 221B Implementation Plan — 37 Open Cartridge Gaps (Batches 4, 7 & 5)

**Milestone:** Wave 221B (Post-221A Cartridge Hardening — **37 Open Cartridge Gaps**)  
**Prerequisites:** Phase 1 Research (`docs/research_notes.md`) confirmed across Pass 1 (Batches 4 + 7 — 19 gaps) and Pass 2 (Batch 5 — 18 gaps, including universal source-agnostic `roll_intervention.ts`).  
**Constraint:** Zero legacy fallback shims — upgrade all affected Tier 3 JSONs cleanly and evict hardcoded TypeScript heuristics.

---

## 0. Phase 2 Planning Checklist (`AGENTS.md` §1)

- [x] **Re-Evaluate Generalizations Against Concrete Design** (§1 — Reuse Contracts & Explicit Non-Goals)
- [x] **SPOC & Reuse Table + Old-Brain Eviction Map** (§2 — SPOCs scheduled in Step 1 before feature callers)
- [x] **Declarative Purity & Canonical Schema Audit** (§3 — Zero alias sprawl, zero uncached hot-loop Zod `.parse()`)
- [x] **Cascading Effects, `lint:arch` Dependency Check & Mandatory Provenance Docs** (§4)
- [x] **Concrete Execution Plan with Exact Schemas, Interfaces & Integration Snippets** (§5 — Steps 1–7)
- [x] **Authentic Live-Pipeline Test Strategy** (§6 — 5 focused live-pipeline suites covering all 37 gaps)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§7 — 5 implementation traps resolved explicitly)

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

Re-testing every Tier 1 Console vs. Tier 2 Cartridge boundary now that exact Zod schemas, component fields, and module flows are drafted:

| Generalization / Boundary | Concrete Tier & Files | Reuse Contract | Explicit Non-Goals (Where to Stop) | Re-Evaluated Verdict |
| --- | --- | --- | --- | --- |
| **Lifecycle & Reproduction Provenance** (Gaps 5–6) | **Tier 1:** `LifeStageTableSchema` & `SpeciesCompatibilityRuleSchema` in `src/types/lifecycle.types.ts` (`provenance: 'canonical' \| 'simulation_assumption' \| 'homebrew'`, default `'simulation_assumption'`, + optional `sourceReference?: string`). | Shared across `dnd35e`, `default`, and future rulesets so Validators, Campaign Editor, and data authors unambiguously separate ruleset-canonical tables (e.g., PHB Table 6–5) from simulation defaults. **Distinct from `ContentSourceOriginSchema` (`srd \| non_srd \| homebrew`)**, which tracks IP/licensing origin rather than canonical rulebook authority vs. engine simulation assumptions. | Do **not** put D&D-specific citations into the enum; do **not** change runtime aging/reproduction math based on `provenance`. Document rationale thoroughly in `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, and JSDoc comments in `lifecycle.types.ts`, `lifecycle_resolver.ts`, and `dnd35e_validator.ts`. | **Keep in Tier 1** (Confirmed). |
| **Tier 1 `'daily'` Resource Refresh Cycle** (Gap 24) | **Tier 1:** `ResourceRefreshCycle` & `ResourcePoolEntry.lastRefreshedDay?: number` in `src/types/components/actor_components.types.ts`, `src/types/campaign/meta.ts`, `src/core/ecs/ecs_lifecycle.ts#refreshResourcePools`. | Any ruleset can mark a pool `refreshCycle: 'daily'` so it refreshes strictly when `readWorldClock(state).day > (entry.lastRefreshedDay ?? -1)` (calendar-day / dawn rollover), distinct from `'rest_8h'`. | Do **not** move D&D 8-hour spell preparation or 15-minute rest rules into Tier 1; Tier 1 only compares `worldClock.day` against `lastRefreshedDay`. | **Keep in Tier 1** (Confirmed). |
| **Tier 1 `InvariantTrackEntry` & `DEED_TAG.AbandonAlly`** (Gaps 11, 15–17) | **Tier 1:** Additive fields on `InvariantTrackEntry` (`actor_components.types.ts`): `violationScope?: 'temporary' \| 'full'`, `blocksClassProgressionId?: string`, `boundPatronId?: string`, `forfeitCompanionTags?: ReadonlyArray<string>`, `'patron_deity_unchanged'` on `InvariantConditionRule`; `DEED_TAG.AbandonAlly = 'act:abandon_ally'` in `src/constants/social.constants.ts`. | Self-describing serialized oath/vow violation state usable by any ruleset with classes, patrons, or companion oaths. | Do **not** embed D&D alignment grids, deity one-step math, or class-feature category maps in Tier 1. | **Keep in Tier 1** (Confirmed). |
| **Tier 1 Hotbar Target Hint** (Gap 32) | **Tier 1:** Additive `requiresTargetKind?: 'ally' \| 'enemy' \| 'any_creature'` and `rangeFt?: number` on projected hotbar action entries (`src/types/cartridge_ui.types.ts`), consumed by Console targeting UI (`input_handler.ts` / `dnd35e_ui_hotbar.ts`). | Any ruleset's Cartridge UI adapter can project single-ally or single-target pool actions into the existing Console target picker without custom UI dialogs. | Do **not** put D&D buff math, alignment checks, or spell-resistance logic into Tier 1 targeting UI. | **Keep in Tier 1** (Confirmed). |
| **Universal Roll Intervention (`roll_intervention.ts`)** (Gaps 33–35) | **Tier 2 Cartridge Leaf SPOC:** `src/rulesets/dnd35e/combat/roll_intervention.ts`, reading Tier 1 `ResourcePoolComponent` & `StatusEffectsComponent`. | Source-agnostic SPOC for **all** rerolls (`roll_reroll`) and armed declared roll bonuses (`arm_declared_roll_bonus`) — Luck feats, Luck/Pride domains, Crusader *Zealous Surge*, destiny/exalted feats, spells (*Guidance*, *Moment of Prescience*), magic items (*Luckblade*). | Keep in Tier 2 because `DnD35BonusType`, `SaveType`, `manifester_level_check`, `power_damage`, and `DnD35ActionBudget` (`immediate`/`free`) are D&D 3.5e laws. Do **not** bloat Tier 1 with d20 roll types. | **Keep in Tier 2** (Confirmed). |
| **SLA Pipeline, HD Advancement Matrices, Templates, Turning, Zone of Animation, Healing Denial, Condition DAG, Equipped-Item Energy Resistance, Dials, Reserve, Bardic Performance** (Gaps 1–4, 7–10, 12–14, 18–23, 25–31, 36–37) | **Tier 2 Cartridge** + **Tier 3 JSON** (`public/data/rulesets/dnd35e/`). | Composes cleanly with Tier 1 `ResourcePoolComponent`, `StatusEffectsComponent`, `CorpseComponent`, `ControllerLinkComponent`, `TacticalDoctrineComponent`, `ActorComponent.languages`, `applyHealingWithDelayedBuffer`. | Zero Tier 1 leaks; zero content-ID branching in Tier 2 `.ts`. | **Keep in Tier 2 + Tier 3** (Confirmed). |

---

## 2. SPOC & Reuse Table + Old-Brain Eviction Map

> **Scheduling Rule:** All **Step 1** schema extensions and leaf SPOC units (`roll_intervention.ts`, `sla_resolver.ts`, `maneuver_healing.ts` unification, `invariant_condition_rules` canonical enum, `condition_registry.ts` full projection) are built **first** before feature callers.

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Actor Healing & Natural Rest** (Gaps 20–21) | **Extend** `src/rulesets/dnd35e/combat/maneuver_healing.ts#applyDnD35eHealingToActor` | `rest_recovery.ts#applyEightHourRestToActor`, `spell_cast_effects.ts`, `psionics_resolver.ts`, `pool_ability_resolver.ts`, `strike_on_hit_effects.ts` | Eliminates direct `fighter.hp` mutation in `rest_recovery.ts:255–257`; enforces dead-state guard, nonlethal reduction, `DelayedDamageBuffer`, and `deny_healing_subschool` universally. |
| **Universal Roll Intervention (Rerolls & Declared Bonuses)** (Gaps 33–35) | **Create** leaf SPOC `src/rulesets/dnd35e/combat/roll_intervention.ts` (`consumeArmedDeclaredRollBonus`, `tryExecuteDeclarativeRollReroll`, `armDeclaredRollBonusStatus`) | `saving_throw_resolver.ts`, `attack_roll.ts`, `skills.ts`, `psionics_resolver.ts`, `pool_ability_resolver.ts` | Replaces narrow `failed_save_reroll` and prevents 3 separate luck/destiny/domain reroll silos; wires *Zealous Surge*, *Good Fortune*, *Protected Destiny*, *Psychic Luck*, and *Servant of the Heavens* through ONE SPOC. |
| **Monster/Template SLA Pipeline & Meta-SLA Budgets** (Gap 4) | **Create** `src/rulesets/dnd35e/magic/sla_resolver.ts` (`collectActorSpellLikeAbilities`, `executeSpellLikeAbility`, `resolveMetaSlaBudget`) | `ledger_resource_pools.ts` (`sla:<spellId>` pools), `dnd35e_ruleset.ts` / `pool_ability_resolver.ts`, `dnd35e_ui_hotbar.ts`, `templates.ts`, `races.ts` | Eliminates dead `slaUnlocksByTier` schema; mirrors `pla:<powerId>` pipeline and feeds directly into `executeSpellCast(..., { isSpellLikeAbility: true })`. |
| **Condition Modifiers, Rule Overrides & Ability Penalties in DAG** (Gap 22) | **Extend** `src/rulesets/dnd35e/combat/condition_registry.ts` (`buildConditionStatModifiers`, `collectConditionRuleOverrides`, `collectConditionAbilityPenalties`) → wired into `dnd35e_dag_adapter.ts#evaluateDnD35eEntityDAG` | `dnd35e_dag_adapter.ts`, `skill_synergies.ts` (deduplicated), `strike_on_hit_damage.ts`, `skill_verb_helpers.ts` | Eliminates `dnd35e_dag_adapter.ts:833–834` partial AC/melee-only projection and prevents double-counting in `skill_synergies.ts:220`. |
| **Equipped-Item Energy Resistance & Absorption** (Gap 23) | **Extend** `src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts#collectEquippedItemDAGContributions` → merged in `dnd35e_dag_adapter.ts` & `invariant_scaling.ts#resolveEffectiveEnergyResistance` → consumed by `damage_vitality.ts#mitigateIncomingDamage` | `dnd35e_dag_adapter.ts`, `damage_vitality.ts`, `spell_cast_effects.ts`, `dnd35e_ui_sheet.ts` | Fixes silent drop of `evalRes.energyResistances` on items/sockets/relics/enhancements; enforces RAW overlap (`Math.max`) + optional campaign cap & absorption pool. |
| **Opposed-Alignment Spell Restriction & One-Step Neutrality** (Gaps 12–13) | **Extend** `src/rulesets/dnd35e/combat/invariant_scaling.ts` (`isAlignmentWithinDeityOneStep`, `isSpellOpposedToActorAlignmentPolicy`) | `builder_validation.ts`, `builder_spell_eligibility.ts`, `spell_cast_resolver.ts`, `invariant_enforcement.ts`, `attitude_projection.ts` | Evicts hardcoded `book.classId === 'cleric'` (`spell_cast_resolver.ts:168`), `DIVINE_ALIGNED_RESTRICTED_CLASSES` (`builder_spell_eligibility.ts:5`), and broken `N` vs `NG` one-step check. |
| **Horizon 2/3 Invariant Suppression, Scaling Pools & Level Gating** (Gaps 10–11, 14–17) | **Extend** `src/rulesets/dnd35e/combat/invariant_scaling.ts` + `invariant_enforcement.ts` + `dnd35e_dag_adapter.ts` + `builder_levelup_commit_helpers.ts` | `onActorInvariantStateChangedHandler`, `evaluateActorAlignmentInvariants`, `applyLevelUpToActor`, `evaluateDnD35eEntityDAG`, `syncActorCompanionsAndFamiliars` | Fixes missing `scalingPool` revocation, missing `class:`/`feature:`/`domain:`/`bundle:` DAG suppression prefixes, unblocked leveling while violated, and Druid `ex`/companion forfeiture gaps. |
| **Canonical Watched Invariant Rules** (Gap 17) | **Create** `INVARIANT_CONDITION_RULE_VALUES` + `InvariantConditionRuleSchema` (`src/types/components/actor_components.types.ts` / `effect_system.types.ts`) | `effect_system.types.ts`, `spell_system.types.ts:438`, `spell_cast_units.ts:58`, `dnd35e_validator.ts`, `invariant_enforcement.ts` | Eliminates raw `z.array(z.string())` drift in `penance_assignment.watchedRules` and rejects unsupported `watchedRules` at validation time. |
| **Dynamic Formula Evaluation (`feat_count`)** (Gap 27) | **Extend** `src/rulesets/dnd35e/modifiers/dynamic_formulas.ts#resolveDynamicModifierValues` | `dnd35e_dag_adapter.ts`, `ledger_modifiers.ts` | Single formula evaluator for all dynamic modifiers (*Psionic Body* `+2 HP` per psionic feat, etc.). |
| **Repeatable Feat Stacking & Feat Scaling Pools** (Gaps 25–26) | **Extend** `ledger_history_accumulator.ts`, `ledger_features_spells.ts`, `ledger_resource_pools.ts` | `buildActorResourcePoolsComponent`, `findActorResourcePoolDescriptor`, `collectActiveClassFeaturesAndPools`, `companion_sync.ts` | Evicts hardcoded `'toughness' \|\| 'extra_turning'`, fixes spent-delta preservation on new copies, and feeds *Natural Bond* into `animal_companion_effective_level` clamped `<= totalHD`. |
| **Pool Action Execution & Action-Cost Overrides** (Gaps 8–9, 24, 28–29, 31–32, 36–37) | **Extend** `src/rulesets/dnd35e/combat/pool_ability_resolver.ts` (`resolveEffectivePoolActionCost`, `turn_or_rebuke_undead`, `animate_corpse_zone`, `wild_shape`, `reserve_save_or_condition`, upgraded `self_heal` / `status_buff` / `aoe_ally_buff`) | `dnd35e_ruleset.ts`, `dnd35e_ui_hotbar.ts`, `input_handler.ts` | Evicts all string-matching heuristics (`normalizedId === 'wild_shape'`, `'druid'`, `'cleric'`, `raceId.includes('undead')`, `poolId.includes('greater' \| 'bardic' \| 'song' \| 'heal' \| 'rage')`). |
| **Tactical Dials & Cross-Feat Dial Adjustments** (Gap 30) | **Extend** `src/rulesets/dnd35e/combat/tactical_doctrine.ts` | `extractActorTacticalDials`, `evaluateTacticalDoctrineModifiers`, `dnd35e_ui_hotbar.ts` | Evicts `featDef.id === 'power_attack' \| 'combat_expertise'` hardcoding; reads `twoHandedMultiplier` and `variableDialAdjustments` purely from JSON. |
| **Creature Advancement, Templates & Language Comprehension** (Gaps 1–3, 18–19) | **Extend** `creature_advancement.ts`, `templates.ts`, `language_comprehension.ts` | `races.ts`, `archetype_resolver.ts`, `lifecycle_resolver.ts`, `dnd35e_ruleset.ts` | Evicts hardcoded `dragon`/`outsider` CR divisor, 26-entry `allClassIds` array, hardcoded `'undead'` RHD curves, and `NON_VOCAL_CREATURE_TYPES` set. |

### Old-Brain Eviction Checklist (Deleted Hardcoded Heuristics)
1. `src/rulesets/dnd35e/templates.ts:401–468` — Delete 26-entry `allClassIds` array and hardcoded `'undead'` track curve literals; use `track.trackCategory !== 'racial_hd'` + `sysContent.creatureTypes[targetType]`.
2. `src/rulesets/dnd35e/creature_advancement.ts:74–76` — Delete `creatureType === 'dragon' || creatureType === 'outsider' ? 2 : 3`; read `creatureTypeEngine.advancementCrDivisor` (default `3`) and explicit `entry.crOverride` / `entry.crAdjustment`.
3. `src/rulesets/dnd35e/combat/pool_ability_resolver.ts:149, 169–185, 203, 457, 561–571, 1282, 1358–1398` — Delete ALL `'cleric'`, `'druid'`, `raceId.includes('undead')`, `con.base === null`, `poolId.includes('greater' | 'turn' | 'rebuke' | 'bardic' | 'inspire' | 'song' | 'music' | 'lay_on_hands' | 'heal' | 'rage')`, `normalizedId === 'wild_shape'`, and `normalizedId === 'healing_hymn'` heuristics after upgrading `classes/{cleric,paladin,druid,bard,barbarian,monk}.json` and `domains/{sun,luck,protection,air,earth,fire,water,plant}.json`.
4. `src/rulesets/dnd35e/magic/rest_recovery.ts:255–257` — Delete raw `addComponent(nextState, actorId, { ...fighter, hp: ... })` healing bypass; route through `applyDnD35eHealingToActor`.
5. `src/rulesets/dnd35e/magic/spell_cast_resolver.ts:168–178` & `src/rulesets/dnd35e/progression/builder_spell_eligibility.ts:5–12` — Delete `book.classId === 'cleric'` and `DIVINE_ALIGNED_RESTRICTED_CLASSES`; read declarative `classDef.forbidOpposedAlignmentSpells`.
6. `src/rulesets/dnd35e/language_comprehension.ts:25–30` — Delete `NON_VOCAL_CREATURE_TYPES` map; read `creatureTypeDef.nonVocalSpeechChannel` and bundle `grantedLanguages`.
7. `src/rulesets/dnd35e/combat/tactical_doctrine.ts:93–109` — Delete `featDef.id === 'power_attack'` / `'combat_expertise'` branches; read `variableDial.twoHandedMultiplier` and `variableDialAdjustments`.
8. `src/rulesets/dnd35e/progression/ledger_history_accumulator.ts:109` — Delete `f === 'toughness' || f === 'extra_turning'` hardcoded override; ensure `toughness.json` & `extra_turning.json` carry `repeatable: { mode: 'stacking' }`.
9. `src/rulesets/dnd35e/types/system/effect_system.types.ts:432` — Replace narrow `kind: 'failed_save_reroll'` with universal `kind: 'roll_reroll'` and upgrade `classes/crusader.json` (*Zealous Surge*) cleanly.

---

## 3. Declarative Purity & Canonical Schema Audit

Every new behavior uses ONE canonical field name (zero alias sprawl) and runs Zod validation only at load/edit boundaries (or via the memoized `WeakMap` in `getDnD35SystemContent`):

| Behavior | Rejected Imperative Shortcut | Chosen Canonical Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Explicit HD advancement (Gap 1) | `CUMULATIVE_SIZE_OFFSETS` + hardcoded `dragon`/`outsider` CR divisor | Extend `DnD35AdvancementHdEntrySchema` (`sizeCategory`, `crAdjustment?`, `crOverride?`, `abilityDeltas?`, `naturalArmorDelta?`, `saveBonuses?`, `attackBonusDelta?`, `reachFt?`, `footprint?`, `naturalWeaponsOverride?`, `unlockedBundles?`) + `DnD35CreatureTypeEngineSchema.advancementCrDivisor` | **Yes** |
| Template eligibility matrix (Gap 2) | Hardcoded `allClassIds` / `'undead'` checks in `templates.ts` | Additive `eligibilityMatrix` fields on `DnD35TemplateSchema` (`excludedCreatureTypes`, `requiredSubtypes`, `excludedSubtypes`, `minHitDice`, `maxHitDice`, `requiredEnvironmentTags`, `requiredTemplateIds`, `excludedTemplateIds`, `requiredSelfTagsAll`, `requiredSelfTagsNone`, `requireLiving`, `requireCorporeal`) + `stripClassLevels` via `trackCategory !== 'racial_hd'` | **Yes** |
| Class-level age projection (Gap 3) | `if (classId === 'dragon_disciple')` | `DnD35ClassFeatureDetailSchema.ageCategoryProjection?: { formula: 'half_class_level' \| 'class_level', rankToAgeCategoryId: Record<string, string>, bonusTierOffset?: number }` projecting `age_category:<id>` & `age_category_rank:<n>` into `selfTags` & `PrerequisiteEvalContext` | **Yes** |
| Monster/template SLAs & Meta-SLAs (Gap 4) | Hardcoding `quicken_spell_like_ability` / `empower_spell_like_ability` | `DnD35SlaUnlockEntrySchema` (`spellId`, `usesPerDay`, `casterLevelFormula`, `fixedCasterLevel?`, `scalingAbility?`), `DnD35TemplateSchema.slaUnlocksByHd`, `DnD35EntityData.spellLikeAbilities`, `DnD35FeatDefinitionSchema.metaSlaDescriptor` (`metamagicActionOverride?`, `damageMultiplier?`, `alignmentDamageProfile?`, `usesPerDayPerAbility: 3`, `effectiveLevelBump: 2 \| 4`, `maxHalfClCap: true`) | **Yes** |
| Lifecycle provenance (Gaps 5–6) | Comments inside JSON files | `LifeStageProvenanceSchema = z.enum(['canonical', 'simulation_assumption', 'homebrew'])` + `sourceReference?: string` on `LifeStageTableSchema` & `SpeciesCompatibilityRuleSchema` | **Yes** |
| Turning / Rebuking & Zone of Animation (Gaps 7–9) | `poolId.includes('greater')`, `'cleric'`, `raceId.includes('undead')` | Extend `turn_or_rebuke_undead` (`mode: 'turn' \| 'rebuke' \| 'by_alignment'`, `isGreaterTurning`, `rangeFt`, `levelSourceId`, `targetCondition`, `turningDamageDice`, `destroyHdDivisor`, `turnResistanceStat`, `turnedStatusId`, `rebukedStatusId`, `commandedStatusId`) + new `animate_corpse_zone` poolAction (`rangeFt`, `alternatePoolTag`, `alternatePoolCost`, `maxHdMultiplier`, `recentCorpseThresholdDays`, `recentTemplateId`, `agedTemplateId`, `controlPoolKey`) | **Yes** |
| Religious enforcement, cohort gate, neutrality, opposed spells, revocation (Gaps 10–17) | `DIVINE_ALIGNED_RESTRICTED_CLASSES`, `book.classId === 'cleric'`, `isAlignmentWithinOneStep('N','NG')` | `DnD35ClassDefinitionSchema.forbidOpposedAlignmentSpells: boolean` + `disallowTrueNeutralForNonNeutralDeity: boolean`; `DnD35InvariantProfileSchema`: `requiredSubordinateAlignments`, `subordinateRoles`, `subordinateTags`, `blocksClassProgressionId`, `forfeitCompanionTags`, `violationScopes: { temporary?, full? }`; `InvariantConditionRule` adds `'patron_deity_unchanged'` & implements `'no_abandoning_allies'` via `DEED_TAG.AbandonAlly` | **Yes** |
| Language knowledge (Gaps 18–19) | `NON_VOCAL_CREATURE_TYPES` | `DnD35CreatureTypeEngineSchema.nonVocalSpeechChannel?: string` + `DnD35EffectBundleSchema.grantedLanguages: string[]` + `DnD35ClassFeatureDetailSchema.grantedLanguages: string[]` | **Yes** |
| Healing subschool denial (Gaps 20–21) | `if (hasFeat('improved_fortification'))` | `DND35E_RULE_KEY.DenyHealingSubschool = 'deny_healing_subschool'` (`value: 'healing'` or subschool string) evaluated in `applyDnD35eHealingToActor` | **Yes** |
| Condition DAG & Item Energy Resistance (Gaps 22–23) | Ad-hoc `summarizeConditionEffects` in 3 callers; dropping item resistances | Full `buildConditionStatModifiers` + `ruleOverrides` + `abilityPenalties` in `evaluateDnD35eEntityDAG`; `EquippedItemDAGContributions.energyResistances` + `energyAbsorptionPools` + `DnD35RulesetOptionsSchema.energyResistanceCap` | **Yes** |
| Self-heal formula, feat scaling pool, repeatable pool, `feat_count` (Gaps 24–27) | `f === 'toughness' \|\| 'extra_turning'` | `self_heal.healFormula` adds `'ability_modifier_min_one'`; `DnD35ScalingPoolContributionSchema.capByCharacterLevel?: boolean` + `DnD35FeatDefinitionSchema.scalingPoolContribution`; `DnD35ModifierValueFormulaSchema` adds `kind: 'feat_count'` | **Yes** |
| Pool action-cost override, wild shape, cross-feat dials (Gaps 28–30) | `normalizedId === 'wild_shape'`, `featDef.id === 'power_attack'` | `DnD35EffectBundleSchema.poolActionCostOverrides` (`targetPoolTagsAny?`, `targetPoolActionKindsAny?`, `overrideActionCost`, `maxUsesPerRound?`); `poolAction.kind: 'wild_shape'`; `variableDial.twoHandedMultiplier` + `DnD35FeatDefinitionSchema.variableDialAdjustments` | **Yes** |
| Alignment-typed buffs & single-ally targeting (Gaps 31–32) | Self-only `modal_allocation_buff` | Promote `bonusTypeByAlignment` onto `DnD35DeclarativeModifierSchema`; add `targetMode: 'self' \| 'chosen_ally' \| 'self_or_chosen_ally'` + `rangeFt` to `status_buff` | **Yes** |
| Universal roll intervention (Gaps 33–35) | Separate `failed_save_reroll` + `luck_reroll_pool` | `arm_declared_roll_bonus` + unified `roll_reroll` (`eligibleRollKinds`, `triggerCondition`, `resolutionMode`, `costPerUse`, `actionCost`, `bonusDelta`, `bonusType`) in `roll_intervention.ts` | **Yes** |
| Reserve save-or-condition & Bardic performance (Gaps 36–37) | `poolId.includes('bardic' \| 'song')` | `reserve_save_or_condition` poolAction; `aoe_ally_buff` `targetCondition` + `performanceTag` + `DnD35EffectBundleSchema.performanceEligibilityOverrides` & `performanceDurationModifiers` | **Yes** |

---

## 4. Cascading Effects, `lint:arch` Dependency Check & Mandatory Documentation

### 4.1 `lint:arch` Downward Dependency Verification
- **Tier 1 (`src/types/`, `src/constants/`, `src/core/ecs/ecs_lifecycle.ts`):** Only imports from `src/types/` & `src/constants/`. Never imports from `src/rulesets/`.
- **New Cartridge Leaf Modules:**
  - `src/rulesets/dnd35e/combat/roll_intervention.ts` — imports ONLY from `src/types/`, `src/core/ecs/`, `src/core/rng.ts`, `src/systems/message.system.ts`, `src/rulesets/dnd35e/types/`, `src/rulesets/dnd35e/constants/`, `src/rulesets/dnd35e/srd_registry.ts`, `src/rulesets/dnd35e/progression/ledger_resource_pools.ts`. Imported cleanly by `saving_throw_resolver.ts`, `attack_roll.ts`, `skills.ts`, `psionics_resolver.ts`, `pool_ability_resolver.ts` (ZERO cycles!).
  - `src/rulesets/dnd35e/magic/sla_resolver.ts` — imports from `spell_cast_resolver.ts` & `srd_registry.ts`; imported by `pool_ability_resolver.ts` and `dnd35e_ruleset.ts` (ZERO cycles!).
- **Save-Schema Compatibility:** All new fields on `ResourcePoolEntry`, `InvariantTrackEntry`, `ActiveStatusEffect`, and `DnD35EntityData` are optional additive fields with safe defaults; existing save files deserialize with zero breakage.

### 4.2 Cascading Effects Audit Across Exact Files
- **Upstream:** `public/data/rulesets/dnd35e/{classes,domains,feats,creature_types,races,templates,stage_tables.json,species_compatibility.json}`, `public/data/campaigns/default/{stage_tables.json,species_compatibility.json}`, `src/rulesets/dnd35e/system_content_feat_ids.ts` (register every new feat JSON ID so the loader & validator include them!).
- **Downstream:** `dnd35e_dag_adapter.ts`, `dnd35e_ui_hotbar.ts`, `dnd35e_ui_sheet.ts`, `dnd35e_validator.ts`, `scripts/run-validator.ts`, `skill_synergies.ts` (deduplication!), `strike_on_hit_damage.ts`, `damage_vitality.ts`, `companion_sync.ts`, `builder_hydrator_levelup.ts`.
- **Lateral & Mandatory Documentation:**
  1. **User-Mandated Lifecycle Provenance Documentation:**
     - `docs/DECISIONS.md` — Add a dedicated ADR (**ADR: Lifecycle & Reproduction Table Provenance vs. Content Source Origin**) explaining *why* `provenance: 'canonical' | 'simulation_assumption' | 'homebrew'` + `sourceReference` exists orthogonally to `ContentSourceOriginSchema` (`srd | non_srd | homebrew`), citing the PHB Table 6–5 split vs. simulation-only tables (`orc`, `wolf`, `horse`, `poultry`, `bovine`, `dragon_external`, `ageless`) and noncanonical reproduction parameters (`baseConceptionChance`, `gestationDays`, `carrierSlot`).
     - `docs/ARCHITECTURE.md` — Document the provenance contract in the Lifecycle & Reproduction section and the Universal Roll-Intervention (`roll_intervention.ts`) + SLA (`sla_resolver.ts`) architecture.
     - **In-code JSDoc & inline comments** in `src/types/lifecycle.types.ts`, `src/rulesets/dnd35e/lifecycle_resolver.ts`, and `src/rulesets/dnd35e/dnd35e_validator.ts` explicitly warning future contributors why `provenance` exists and how to tag newly added stage tables / compatibility rules.
  2. **SSOT & Backlog Parity:** Update `docs/ssot/ssot_dnd35e.json` & `docs/ssot/ssot_console.json`, run `bun scripts/map-codebase.ts` to regenerate `docs/SSOT_*.md` (0 SSOT parity errors), and mark resolved Wave 221B gaps in `docs/dnd35e/corpus/catalogue/audit/GAP_BACKLOG.md` & `docs/MILESTONES.md`.

---

## 5. Step-by-Step Execution Plan & Exact Schemas / Snippets

### Step 1 — Tier 1 Console Primitives, Protocol Constants & Core Zod Schemas (Foundation First)
1. **`src/types/lifecycle.types.ts`** (Gaps 5–6):
   ```ts
   /**
    * Distinguishes whether a lifecycle/reproduction table reflects published ruleset canon
    * (e.g., D&D 3.5e PHB Table 6-5 aging thresholds) vs. an engine simulation default authored
    * to keep ecology/husbandry/crossbreeding playable when rulesets omit numbers (e.g., conception
    * probabilities, gestation lengths, livestock lifespans).
    *
    * NOTE: Intentionally orthogonal to `ContentSourceOriginSchema` (`'srd' | 'non_srd' | 'homebrew'`),
    * which tracks IP/licensing origin rather than ruleset-canonical vs. simulation-assumed parameters.
    */
   export const LifecycleProvenanceSchema = z.enum(['canonical', 'simulation_assumption', 'homebrew']);
   export type LifecycleProvenance = z.infer<typeof LifecycleProvenanceSchema>;
   ```
   - Add `provenance: LifecycleProvenanceSchema.default('simulation_assumption')` and `sourceReference: z.string().min(1).optional()` to BOTH `LifeStageTableSchema` and `SpeciesCompatibilityRuleSchema`.
2. **`src/types/components/actor_components.types.ts`**, **`src/types/campaign/meta.ts`**, **`src/constants/social.constants.ts`**, **`src/core/ecs/ecs_lifecycle.ts`**, **`src/types/cartridge_ui.types.ts`**:
   - Add `'daily'` to `ResourceRefreshCycle` and `lastRefreshedDay?: number` to `ResourcePoolEntry`.
   - Update `refreshResourcePools(state, entityId, cycle)` in `src/core/ecs/ecs_lifecycle.ts`: when `cycle === 'daily'`, read `currentDay = state.worldClock?.day ?? 0`, refresh pools with `refreshCycle === 'daily'` when `entry.lastRefreshedDay === undefined || currentDay > entry.lastRefreshedDay`, and stamp `lastRefreshedDay: currentDay`.
   - Add `DEED_TAG.AbandonAlly = 'act:abandon_ally'` to `src/constants/social.constants.ts`.
   - Export `INVARIANT_CONDITION_RULE_VALUES` (`as const`) including `'patron_deity_unchanged'`, and derive `InvariantConditionRule` from it.
   - Extend `InvariantTrackEntry` with optional `violationScope?: 'temporary' | 'full'`, `blocksClassProgressionId?: string`, `boundPatronId?: string`, `forfeitCompanionTags?: ReadonlyArray<string>`.
   - Extend `ActiveStatusEffect` with optional `declaredRollBonus?: { readonly eligibleRollKinds: ReadonlyArray<string>; readonly bonusValue: number; readonly bonusType: string; readonly requiredSelfTagsAll?: ReadonlyArray<string>; readonly requiresConductPredicate?: 'exalted' | 'good' | 'lawful' }` and `energyAbsorptionRemaining?: Readonly<Record<string, number>>`.
   - Add optional `requiresTargetKind?: 'ally' | 'enemy' | 'any_creature'` and `rangeFt?: number` on projected hotbar action items in `src/types/cartridge_ui.types.ts`.
3. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`**:
   - Add canonical constants: `DND35E_RULE_KEY.DenyHealingSubschool = 'deny_healing_subschool'`, `DND35E_POOL_TAG.WildShape = 'pool:wild_shape'`, `DND35E_POOL_TAG.BardicMusic = 'pool:bardic_music'`, `DND35E_POOL_TAG.LuckReroll = 'pool:luck_reroll'`, `DND35E_TAG_PREFIX.AgeCategory = 'age_category:'`, `DND35E_TAG_PREFIX.AgeCategoryRank = 'age_category_rank:'`, `DND35E_SLA_KEY = { PoolPrefix: 'sla:', EffectPrefix: 'sla:', PoolTag: 'spell_like_ability' }`.
4. **Tier 2 System Schemas (`base_system.types.ts`, `creature_system.types.ts`, `effect_system.types.ts`, `spell_system.types.ts`, `dnd35e_system.types.ts`, `dnd35e.types.ts`)**:
   - `base_system.types.ts`: Expand `DnD35AdvancementHdEntrySchema` (`sizeCategory`, `crAdjustment?`, `crOverride?`, `abilityDeltas?`, `naturalArmorDelta?`, `saveBonuses?`, `attackBonusDelta?`, `reachFt?`, `footprint?`, `naturalWeaponsOverride?`, `unlockedBundles?`); add `energyResistanceCap?: number` to `DnD35RulesetOptionsSchema`.
   - `creature_system.types.ts`: Add `DnD35SlaUnlockEntrySchema`; add `slaUnlocksByHd` & eligibility matrix fields (`excludedCreatureTypes`, `requiredSubtypes`, `excludedSubtypes`, `minHitDice`, `maxHitDice`, `requiredEnvironmentTags`, `requiredTemplateIds`, `excludedTemplateIds`, `requiredSelfTagsAll`, `requiredSelfTagsNone`, `requireLiving`, `requireCorporeal`) to `DnD35TemplateSchema`; add `advancementCrDivisor` & `nonVocalSpeechChannel` to `DnD35CreatureTypeEngineSchema`.
   - `effect_system.types.ts`:
     - Add `feat_count` variant to `DnD35ModifierValueFormulaSchema`.
     - Add optional `bonusTypeByAlignment` to `DnD35DeclarativeModifierSchema`.
     - Add `twoHandedMultiplier` to `DnD35ActivatedAbilityDescriptorSchema.variableDial`.
     - Add `DnD35PoolActionCostOverrideSchema`, `DnD35PerformanceEligibilityOverrideSchema`, `DnD35PerformanceDurationModifierSchema`, `grantedLanguages`, `energyAbsorption` onto `DnD35EffectBundleSchema`.
     - Add `capByCharacterLevel?: boolean` to `DnD35ScalingPoolContributionSchema`.
     - Update `DnD35ResourcePoolDescriptorSchema.refreshCycle` to include `'daily'`.
     - Update `DnD35PoolActionDescriptorSchema`:
       - Expand `turn_or_rebuke_undead` (`mode`, `levelSourceId`, `targetCondition`, `turningDamageDice`, `destroyHdDivisor`, `turnResistanceStat`, `turnedStatusId`, `rebukedStatusId`, `commandedStatusId`).
       - Expand `self_heal` (`healFormula` adds `'ability_modifier_min_one'`).
       - Expand `status_buff` (`targetMode: 'self' | 'chosen_ally' | 'self_or_chosen_ally'`, `rangeFt`).
       - Expand `aoe_ally_buff` (`targetCondition?`, `performanceTag?`, `isMindAffecting?`).
       - Replace `failed_save_reroll` with universal **`roll_reroll`** (`eligibleRollKinds`, `triggerCondition`, `resolutionMode`, `costPerUse`, `actionCost`, `bonusDelta`, `bonusType`).
       - Add **`arm_declared_roll_bonus`**, **`wild_shape`**, **`animate_corpse_zone`**, and **`reserve_save_or_condition`**.
     - Expand `DnD35ClassFeatureDetailSchema`: add `grantedLanguages`, `ageCategoryProjection`; expand `invariantProfile` with `requiredSubordinateAlignments`, `subordinateRoles`, `subordinateTags`, `blocksClassProgressionId`, `forfeitCompanionTags`, `temporaryScope` / `fullScope`, and canonical `InvariantConditionRuleSchema` (`'patron_deity_unchanged'` included).
   - `spell_system.types.ts`: Replace `penance_assignment.watchedRules: z.array(z.string())` with `z.array(InvariantConditionRuleSchema)`.
   - `dnd35e_system.types.ts`: Add `forbidOpposedAlignmentSpells` & `disallowTrueNeutralForNonNeutralDeity` to `DnD35ClassDefinitionSchema`; add `scalingPoolContribution`, `metaSlaDescriptor`, `variableDialAdjustments`, `poolActionCostOverrides`, `performanceEligibilityOverrides`, `performanceDurationModifiers` to `DnD35FeatDefinitionSchema`.
   - `dnd35e.types.ts`: Add `DnD35ActorSpellLikeAbilityEntry` + `spellLikeAbilities?: ReadonlyArray<DnD35ActorSpellLikeAbilityEntry>` + `metaSlaUsesRemainingByKey?: Readonly<Record<string, number>>` onto `DnD35EntityData`; add `energyResistances?: Readonly<Record<string, number>>` onto `DnD35ResolvedActorStats`.

### Step 2 — Batch 4 Core Resolvers (Advancement, Templates, Age Projection, SLA Pipeline, Provenance Validation)
1. **`src/rulesets/dnd35e/creature_advancement.ts`** (Gap 1):
   - Read exact `advancementByHd[String(targetHd)]` (falling back cleanly to highest key `<= targetHd` only for transitional steps when authored as checkpoints, while applying explicit `abilityDeltas`, `naturalArmorDelta`, `saveBonuses`, `attackBonusDelta`, `reachFt`, `footprint`, `naturalWeaponsOverride`, `unlockedBundles`, and `crOverride`/`crAdjustment`).
   - Replace hardcoded `dragon`/`outsider` divisor with `sysContent?.creatureTypes?.[creatureType]?.advancementCrDivisor ?? 3`.
2. **`src/rulesets/dnd35e/templates.ts`** (Gap 2):
   - Expand `validateTemplatePrerequisites(dndData, template, context)` to check every new eligibility matrix field (`excludedCreatureTypes`, `requiredSubtypes`, `excludedSubtypes`, `minHitDice`, `maxHitDice`, `requiredEnvironmentTags`, `requiredTemplateIds`, `excludedTemplateIds`, `requiredSelfTagsAll`, `requiredSelfTagsNone`, `requireLiving`, `requireCorporeal`, and `applicationKind` timing rules when `context.phase` is provided).
   - Evict `allClassIds` 26-entry array & hardcoded `'undead'` curves in `applyCreatureTemplate` → filter tracks via `track.trackCategory !== 'racial_hd'` and derive `hitDieSides`/`babCurve`/`fortCurve`/`refCurve`/`willCurve`/`skillPointsPerLevel` from `sysContent.creatureTypes[newType]`.
   - Hydrate `template.slaUnlocksByHd` into `dndData.spellLikeAbilities` (matching `plaUnlocksByHd` pattern!).
3. **Class-Level Age Category Projection** (Gap 3):
   - In `src/rulesets/dnd35e/progression/ledger_features_spells.ts` & `dnd35e_dag_adapter.ts`, evaluate `feature.ageCategoryProjection` from class levels to compute effective `ageCategoryId` / `ageCategoryRank`, projecting `age_category:<id>` and `age_category_rank:<n>` into `selfTags` and passing `ageCategoryId` / `ageCategoryRank` into `PrerequisiteEvalContext`.
4. **`src/rulesets/dnd35e/magic/sla_resolver.ts`** (Gap 4 — new SPOC):
   - `collectActorSpellLikeAbilities(dndData, sysContent)` merges `race.slaUnlocksByTier` (matching current tier / HD) + `template.slaUnlocksByHd` + `dndData.spellLikeAbilities`.
   - `ledger_resource_pools.ts` synthesizes `sla:<spellId>` pools (tagged `pool:spell_like_ability`, `refreshCycle: 'daily'`), and `dnd35e_ui_hotbar.ts` projects them cleanly.
   - `executeSpellLikeAbility(state, casterId, spellId, options)` verifies pool charges, resolves SRD SLA CL (`casterLevelFormula` or fixed), optionally applies a Meta-SLA feat (`quicken_spell_like_ability`, `empower_spell_like_ability`, `purify_spell_like_ability` via `metaSlaDescriptor`: enforces `maxSpellLevel <= Math.floor(cl / 2) - levelGap` and `3/day` per-SLA-per-feat budget), spends swift/standard action, and delegates execution to `executeSpellCast(..., { isSpellLikeAbility: true, bypassSlotSpend: true })`.
5. **`src/rulesets/dnd35e/lifecycle_resolver.ts` & `dnd35e_validator.ts`** (Gaps 5–6, 17):
   - Add detailed provenance documentation comments to `lifecycle_resolver.ts` and `dnd35e_validator.ts`.
   - In `dnd35e_validator.ts`: validate that every `stageTables` and `speciesCompatibility` entry has explicit `provenance`, warn/error if `provenance === 'canonical'` lacks `sourceReference`, and **reject** any `watchedRules` entry across classes/feats/templates/spells not in `INVARIANT_CONDITION_RULE_VALUES`.

### Step 3 — Batch 7 Core Resolvers (Turning/Rebuking, Zone of Animation, Religious Invariants, Languages)
1. **Declarative Turning/Rebuking & Zone of Animation** (Gaps 7–9) in `src/rulesets/dnd35e/combat/pool_ability_resolver.ts`:
   - Rewrite `turn_or_rebuke_undead` execution: zero hardcoded `'cleric'`, zero `raceId.includes('undead')`, zero `con.base === null`, zero `poolId.includes('greater')`.
   - Resolve `mode` (`'turn' | 'rebuke'` or `'by_alignment'` → Evil rebukes, else turns), effective level from `action.levelSourceId` (`scalingPools`), turning check `1d20 + CHA + modifiers` → SRD Table 8–9 max HD offset (`-4..+4`), turning damage `roll(turningDamageDice) + effectiveLevel + CHA`, target eligibility via `matchesEntityTagCondition(targetTags, action.targetCondition)` (default `{ targetTagsAll: ['type:undead'] }`), turn resistance from `action.turnResistanceStat` (`turn_resistance`), closest-first sorting, and outcomes:
     - `turn`: if `effectiveTargetHd <= Math.floor(effectiveLevel / destroyHdDivisor)` or `action.isGreaterTurning` → **destroyed**; else apply `turnedStatusId` (`'turned'`, 10 rounds).
     - `rebuke`: if `effectiveTargetHd <= Math.floor(effectiveLevel / destroyHdDivisor)` and within command HD cap (`effectiveLevel`) → **commanded** (`upsertLinkedServantActor` + `controlPoolKey: 'commanded_undead'`); else apply `rebukedStatusId` (`'rebuked'` / cowering, 10 rounds).
   - Add `animate_corpse_zone` execution (*Zone of Animation*): spends `alternatePoolTag` (`pool:turn_undead_equivalent`), scans `CorpseComponent` entities within `rangeFt`, respects total HD cap (`maxHdMultiplier * effectiveTurningLevel`), compares `(state.turn - corpse.diedAtTurn)` against `recentCorpseThresholdDays * TURNS_PER_DAY` to apply `recentTemplateId` (`'zombie'`) vs. `agedTemplateId` (`'skeleton'`), spawns via `upsertLinkedServantActor`, removes consumed corpse, and enforces `enforceSummonControlBudget`.
2. **Religious Invariants, Neutrality, Opposed Spells, Level Gating & Patron Revocation** (Gaps 10–17):
   - `invariant_scaling.ts`:
     - Fix `isAlignmentWithinDeityOneStep(actorAlignment, deityAlignment, disallowTrueNeutralForNonNeutralDeity)`: when `disallowTrueNeutralForNonNeutralDeity` is true, `actorAlignment === 'N'` is ONLY allowed if `deityAlignment === 'N'` (SRD PHB p. 32!).
     - Export `isSpellOpposedToActorAlignmentPolicy(spellDescriptors, actorAlignment, deityAlignment, classDef)` — single SPOC for `builder_spell_eligibility.ts`, `spell_cast_resolver.ts`, and `attitude_projection.ts`.
     - Expand `computeInvariantProfileSuppressionTokens` to emit: suppressed `scalingPoolContribution.poolId` tokens, `feat:<id>` & `bundle:<bundleId>` tokens (including patron-bound feats), and scope-specific (`temporary` vs `full`) `feature:<classId>:<featureId>` tokens.
   - `invariant_enforcement.ts`:
     - Add subordinate cohort alignment evaluator (`requiredSubordinateAlignments` scoped to `ControllerLinkComponent.role` in `subordinateRoles` or `tags` in `subordinateTags` — distinguishing accepted subordinates from ordinary adventuring companions!).
     - Add `'patron_deity_unchanged'` evaluator (compares `dndData.deityId` against `track.boundPatronId`; violates on apostasy/deity switch and restores on atonement/return!).
     - Add `'no_abandoning_allies'` deed evaluator matching `DEED_TAG.AbandonAlly` in `attitude_projection.ts#evaluateDeedAgainstInvariants`.
     - In `onActorInvariantStateChangedHandler`: rebuild Horizon-2 derived `scalingPools` & `activeClassFeatures` (filtering suppressed features/pools), sync companion forfeiture (`forfeitCompanionTags` → dismiss/unlink forfeited companions via `syncActorCompanionsAndFamiliars`), and ensure Horizon-3 `dnd35e_dag_adapter.ts:705–719` suppresses ALL prefixes (`feat:`, `template:`, `class:`, `feature:`, `domain:`, `bundle:`)!
   - `builder_levelup_commit_helpers.ts` & `builder_hydrator_levelup.ts`:
     - Reject leveling into `classId` when an active `InvariantTrackComponent` entry has `status === 'violated'` and `blocksClassProgressionId === classId`.
3. **Declarative Language Knowledge** (Gaps 18–19):
   - `language_comprehension.ts`: Evict `NON_VOCAL_CREATURE_TYPES`; derive speech channel from `sysContent.creatureTypes[creatureType]?.nonVocalSpeechChannel`, merge `grantedLanguages` from active `effectBundles` / `classFeatures` / `ActorComponent.languages` / `dndData.languages`.

### Step 4 — Batch 5 Core Engine SPOCs (Healing, Condition DAG, Equipped-Item Resistance, Daily Refresh, Formulas & Pools)
1. **Unified Healing & Subschool Denial** (Gaps 20–21):
   - Extend `applyDnD35eHealingToActor(state, targetId, amount, options)` in `src/rulesets/dnd35e/combat/maneuver_healing.ts`:
     - Accept `options?: { sourceKind?: 'spell' | 'potion' | 'natural_rest' | 'regeneration' | 'maneuver' | 'pool'; spellSubschool?: string; effectTags?: ReadonlyArray<string>; maxHpOverride?: number; allowHealDead?: boolean }`.
     - Dead-state guard: refuse healing if `ComponentType.Death` is present or `fighter.vitalityState === 'dead'` (unless `allowHealDead` is explicitly true — resurrection uses `resurrection_resolver.ts`).
     - Subschool denial guard: inspect active DAG `ruleOverrides` for `ruleKey === DND35E_RULE_KEY.DenyHealingSubschool`; if `options.spellSubschool` matches (e.g. `'healing'`), block healing (`appliedHp: 0`, `deniedByRule: 'deny_healing_subschool'`) and log clear combat feedback — while letting `'natural_rest'`, `'maneuver'`, `'pool'`, or non-`healing` subschool spells (*Repair Damage*) pass through cleanly!
   - Refactor `src/rulesets/dnd35e/magic/rest_recovery.ts:255–257` to call `applyDnD35eHealingToActor(nextState, actorId, restHealAmount, { sourceKind: 'natural_rest', maxHpOverride: effectiveMaxHp })`, AND invoke `refreshResourcePools(nextState, actorId, 'daily')` when the calendar day advanced during rest!
2. **Full Condition DAG Projection** (Gap 22):
   - In `src/rulesets/dnd35e/combat/condition_registry.ts`, add `collectConditionRuleOverrides(conditions, registry)` and `collectConditionAbilityPenalties(conditions, registry)` alongside `buildConditionStatModifiers(conditions, registry)`.
   - In `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts:833–834`, replace the 2-line `acPenalty`/`meleeAttackPenalty` shortcut with full injection of `buildConditionStatModifiers(...)` into `allModifiers`, `collectConditionRuleOverrides(...)` into `allRuleOverrides`, and `collectConditionAbilityPenalties(...)` into ability penalty resolution.
   - Deduplicate `src/rulesets/dnd35e/skills/skill_synergies.ts:220`: skip appending `buildConditionStatModifiers` when `statModifiers` already contain `sourcePath.startsWith('condition:')`!
3. **Equipped-Item Energy Resistance & Absorption DAG Projection** (Gap 23):
   - In `src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts`, add `energyResistances: Record<string, number>` (merged via `Math.max` per energy type across items, sockets, relics, enhancements) and `energyAbsorption: Record<string, number>` onto `EquippedItemDAGContributions`.
   - Merge `itemDag.energyResistances` into `DnD35ResolvedActorStats.energyResistances` in `dnd35e_dag_adapter.ts` and `resolveEffectiveEnergyResistance` in `invariant_scaling.ts`.
   - In `src/rulesets/dnd35e/combat/damage_vitality.ts#mitigateIncomingDamage`, apply optional campaign `rulesetOptions.energyResistanceCap` and deplete any matching active `energyAbsorptionRemaining` pool before applying HP damage.
4. **Dynamic `feat_count` Formula, Feat Scaling Pools & Repeatable Pool Stacking** (Gaps 25–27):
   - `dynamic_formulas.ts`: implement `case 'feat_count'` filtering `dndData.feats` against `sysContent.feats[id]` by `category?`, `tagsAny?`, `tagsAll?`, computing `Math.min(cap, count * multiplier + flatOffset)`.
   - `ledger_features_spells.ts`: aggregate `featDef.scalingPoolContribution` into `scalingPools`, clamping `<= totalHd` whenever `capByCharacterLevel === true` (*Natural Bond*).
   - `ledger_history_accumulator.ts:109`: remove hardcoded `'toughness' || 'extra_turning'` check; rely strictly on `featDef?.repeatable?.mode === 'stacking'`.
   - `ledger_resource_pools.ts`: fix `buildActorResourcePoolsComponent` to compute `prevSpent = Math.max(0, prevMax - prevCurrent)` and set `nextCurrent = Math.max(0, combinedMax - prevSpent)` when a repeatable feat gains a new copy; fix `findActorResourcePoolDescriptor` to sum `maxBase` across ALL owned copies of a stacking repeatable feat.

### Step 5 — Batch 5 Interactive Combat & Utility Resolvers (Roll Intervention, Action-Cost Overrides, Wild Shape, Dials, Buffs, Reserve, Bardic)
1. **Universal Roll-Intervention SPOC (`src/rulesets/dnd35e/combat/roll_intervention.ts`)** (Gaps 33–35):
   ```ts
   export type DnD35RollKind =
     | 'save'
     | 'attack'
     | 'skill'
     | 'ability_check'
     | 'damage'
     | 'power_damage'
     | 'manifester_level_check'
     | 'caster_level_check';

   export interface RollRerollRequest {
     readonly state: GameState;
     readonly entityId: EntityId;
     readonly rollKind: DnD35RollKind;
     readonly initialNaturalRoll: number;
     readonly initialTotal: number;
     readonly succeeded?: boolean | undefined;
     readonly saveType?: SaveType | undefined;
     readonly effectTags?: ReadonlyArray<string> | undefined;
     readonly allowReroll?: boolean | undefined;
     readonly rerollFn: () => { readonly naturalRoll: number; readonly total: number; readonly succeeded?: boolean | undefined };
   }
   ```
   - `armDeclaredRollBonusStatus(...)`: called by `pool_ability_resolver.ts` on `arm_declared_roll_bonus`; checks optional `requiresConductPredicate` / `requiredSelfTagsAll`, spends 1 pool use, and applies a 1-use `ActiveStatusEffect` with `declaredRollBonus`.
   - `consumeArmedDeclaredRollBonus(state, entityId, rollKind)`: inspects active statuses for a matching `declaredRollBonus`, returns `{ state, bonusValue, bonusType, sourceName }`, and consumes (removes) the status! Wired into `saving_throw_resolver.ts`, `attack_roll.ts`, `skills.ts`, `psionics_resolver.ts`.
   - `tryExecuteDeclarativeRollReroll(req)`: scans active `roll_reroll` resource pools (from classes, domains, feats, items) with `current >= costPerUse`, filters by `eligibleRollKinds`, `triggerCondition` (`onFailureOnly`, `naturalRollMax`, `naturalRollMin`, `saveTypes`, `effectTagsAny`), enforces `actionCost` (`'immediate'` checks & consumes `actionBudget.immediateUsedOffTurn` / swift budget!), consumes `costPerUse`, executes `req.rerollFn()` ONCE (strict anti-recursion guard: never triggers a second reroll on the same roll!), resolves `'accept_second' | 'take_higher' | 'take_lower'`, and logs combat feedback.
   - Wired into `saving_throw_resolver.ts` (replacing old `findAvailableFailedSaveRerollPool`), `attack_roll.ts`, `skills.ts`, and `psionics_resolver.ts` (power damage & ML checks).
2. **Pool Action-Cost Overrides, Declarative `wild_shape`, `self_heal`, Ally Buffs, Reserve & Bardic Performance** (Gaps 24, 28–29, 31–32, 36–37) in `src/rulesets/dnd35e/combat/pool_ability_resolver.ts` & `dnd35e_ui_hotbar.ts`:
   - `resolveEffectivePoolActionCost(state, actorId, poolId, poolDesc, baseCost)`: scans active `effectBundle.poolActionCostOverrides` & feat `poolActionCostOverrides`; matches by `targetPoolTagsAny` or `targetPoolActionKindsAny`; checks `maxUsesPerRound` via `TacticalDoctrineComponent.triggeredUsesThisRound`; returns overridden `actionCost` (also projected onto `dnd35e_ui_hotbar.ts`!).
   - `case 'wild_shape'`: delegates to `wild_shape.ts` reading effective level from `action.levelSourceId` (`wild_shape_level`) with zero `'druid'` or `normalizedId === 'wild_shape'` checks!
   - `case 'self_heal'`: add `'ability_modifier_min_one'` → `Math.max(1, abilityMod)` routed through `applyDnD35eHealingToActor(..., { sourceKind: 'pool' })`.
   - `case 'status_buff'`: honor `targetMode` (`'self' | 'chosen_ally' | 'self_or_chosen_ally'`) + `rangeFt` using `options.targetEntityId`; project `requiresTargetKind: 'ally'` in `dnd35e_ui_hotbar.ts`.
   - Per-recipient `bonusTypeByAlignment` resolution helper shared by `aoe_ally_buff`, `status_buff`, and `modal_allocation_buff` (reads each recipient's `alignment` → `evil` vs `other`).
   - `case 'reserve_save_or_condition'`: evaluates `requiredReserveFormula` (`highest_available_spell_level`), verifies target within `rangeFt`, rolls target save (`resolveActorSavingThrow`), and on fail applies `statusId` + scaled `modifiers` (`-spellLevel` Spot) + `grantedTags` (`concealment_from_target`).
   - `case 'aoe_ally_buff'`: check `targetCondition` + `isMindAffecting` immunity (`mind_affecting`) on each ally; apply active feat `performanceEligibilityOverrides` (e.g., *Requiem* unlocking `type:undead` even for mind-affecting performances!) and `performanceDurationModifiers` (e.g., `0.5x` floor min 1 for undead via *Requiem*, or `+5` rounds via *Lingering Song*).
3. **Cross-Feat Variable Dial Adjustments** (Gap 30) in `src/rulesets/dnd35e/combat/tactical_doctrine.ts`:
   - Evict `featDef.id === 'power_attack'` / `'combat_expertise'` hardcoding.
   - Read `variableDial.twoHandedMultiplier` directly from JSON (`power_attack.json`).
   - Scan owned feats for `variableDialAdjustments` targeting `dial.abilityId`: when `dialPoints >= adj.minDialPoints` and `matchesEntityTagCondition(selfTags, adj.activationCondition)` (e.g., `wielding:quarterstaff`), apply `extraAcDelta` / `extraDamageDelta` / `maxCapBonus` with full `sourcePath` provenance!

### Step 6 — Tier 3 JSON Upgrades, Provenance Tagging & Showcase Content
1. **Lifecycle Provenance Tagging** (Gaps 5–6):
   - Tag every entry in `public/data/rulesets/dnd35e/stage_tables.json` (`human`, `dwarf`, `elf`, `gnome`, `half_elf`, `half_orc`, `halfling` → `provenance: 'canonical'`, `sourceReference: 'D&D 3.5e PHB Table 6-5'`; `orc`, `wolf`, `riding_dog`, `horse`, `poultry`, `bovine`, `dragon_external`, `ageless` → `provenance: 'simulation_assumption'`).
   - Tag all 11 pair rules in `public/data/rulesets/dnd35e/species_compatibility.json` → `provenance: 'simulation_assumption'`.
   - Sync `public/data/campaigns/default/{stage_tables.json,species_compatibility.json}` with matching `provenance` fields.
2. **Creature Types, Classes, Domains & Core Feats Upgrades** (Evicting all heuristics):
   - `creature_types/*.json`: add `advancementCrDivisor` (`2` on `dragon.json` & `outsider.json`, `3` on others) and `nonVocalSpeechChannel` (`'animal_speech'` on `animal.json`, `'plant_speech'` on `plant.json`, `'vermin_speech'` on `vermin.json`, `'ooze_speech'` on `ooze.json`).
   - `classes/cleric.json`: add `forbidOpposedAlignmentSpells: true`, `disallowTrueNeutralForNonNeutralDeity: true`, `blocksClassProgressionId: 'cleric'`, explicit `turn_or_rebuke_undead` fields (`mode: 'by_alignment'`, `levelSourceId: 'turn_undead_effective_level'`).
   - `classes/druid.json`: add `forbidOpposedAlignmentSpells: true`, `blocksClassProgressionId: 'druid'`, temporary vs. full violation scopes (`metal_armor` = `temporary` 24h vs. `nature_desecration` = `full` including `ex` + `forfeitCompanionTags: ['animal_companion']`), `poolTags: ['pool:wild_shape']` & `poolAction: { kind: 'wild_shape', levelSourceId: 'wild_shape_level' }`, and `rage` `poolAction`.
   - `classes/paladin.json`: add `blocksClassProgressionId: 'paladin'`, `requiredSubordinateAlignments` for cohorts/followers (`subordinateRoles: ['retainer']`, `subordinateTags: ['cohort', 'follower']`), `forfeitCompanionTags: ['special_mount']`, explicit `poolAction` on `turn_undead` and `lay_on_hands`.
   - `classes/bard.json`, `classes/barbarian.json`, `classes/monk.json`, `classes/crusader.json`: add explicit `poolAction` & `poolTags` (`pool:bardic_music`, `roll_reroll` on *Zealous Surge*, `self_heal` on *Wholeness of Body*, etc.).
   - `domains/{sun,luck,protection,air,earth,fire,water,plant}.json`: wire explicit `poolAction` (`isGreaterTurning: true`, `roll_reroll` for *Good Fortune*, `status_buff` `targetMode: 'self_or_chosen_ally'` for *Protective Ward*, elemental turning targets).
   - `feats/{power_attack,combat_expertise,toughness,extra_turning,quicken_spell_like_ability,empower_spell_like_ability}.json`: add `twoHandedMultiplier: 2` on `power_attack.json`, `repeatable: { mode: 'stacking' }` on `toughness.json` & `extra_turning.json`, `metaSlaDescriptor` on `quicken_spell_like_ability.json` & `empower_spell_like_ability.json`.
3. **Author Missing Canonical Showcase Feats & Register in `system_content_feat_ids.ts`** (18 feats):
   - Batch 4/7: `purify_spell_like_ability.json`, `zone_of_animation.json`, `servant_of_the_heavens.json` (also serves as patron-bound feat showcase for Gap 16 + declared luck bonus for Gap 33!).
   - Batch 5: `improved_fortification.json`, `second_wind.json`, `natural_bond.json`, `protection_devotion.json`, `psionic_body.json`, `quicken_turning.json`, `rapid_inspiration.json`, `oaken_resilience.json`, `quickstaff.json`, `protective_ward.json`, `psychic_luck.json`, `protected_destiny.json`, `shadow_veil.json`, `requiem.json`.
   - Register all newly authored feat IDs in `src/rulesets/dnd35e/system_content_feat_ids.ts` so `loader.ts` and `scripts/run-validator.ts` load and validate every single file.

### Step 7 — Mandatory Documentation, SSOT Sync & 8-Stage Verification
- Write the **Lifecycle Provenance ADR** in `docs/DECISIONS.md` and update `docs/ARCHITECTURE.md` & `docs/MILESTONES.md`.
- Update `docs/ssot/ssot_dnd35e.json` & `docs/ssot/ssot_console.json` for new modules (`roll_intervention.ts`, `sla_resolver.ts`) and run `bun scripts/map-codebase.ts`.
- Run `./verify.sh` (all 8 stages: `tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`) to 0 errors.

---

## 6. Authentic Live-Pipeline Test Strategy (`AGENTS.md` §1)

All integration tests construct real actors through `applyCharacterCreationToPlayer`, chronological `applyLevelUpToActor`, real equipment equipping, and live Console/Cartridge hooks (zero synthetic `DnD35EntityData` shortcut blobs):

1. **`tests/dnd35e/creatures/dnd35e_advancement_templates_sla_provenance.test.ts`** (Batch 4 — Gaps 1–6):
   - Explicit HD advancement matrix (ability/NA/save/attack/reach/footprint/CR overrides & creature-type CR divisor).
   - Template eligibility matrix rejection & acceptance (excluded types, subtypes, HD bounds, environment/self tags, living/corporeal checks, non-hardcoded `stripClassLevels` via `creatureTypes`).
   - Class-level age category projection into `selfTags` & prerequisite evaluation.
   - Live SLA activation pipeline (`sla:<spellId>` pool hydration, `executeSpellLikeAbility`, Meta-SLA 3/day budget + swift action + CL/2 cap via `quicken_spell_like_ability`, `empower_spell_like_ability`, `purify_spell_like_ability`).
   - Lifecycle & reproduction provenance validation (canonical PHB Table 6–5 vs. `simulation_assumption`, validator rejection of canonical without `sourceReference`).
2. **`tests/dnd35e/religion/dnd35e_turning_zone_animation_languages.test.ts`** (Batch 7A — Gaps 7–9, 18–19):
   - Live-leveled Cleric Turn Undead (check roll, HD cap, `2d6 + level + CHA` pool, closest-first targeting, `turned` status vs. Destroy) & Evil Cleric Rebuke/Command Undead + Sun Domain Greater Turning.
   - *Zone of Animation* live execution spending Rebuke Undead to animate fresh corpse (`<= 1 day` → Zombie) vs. aged corpse (`> 1 day` → Skeleton) within `2 * commandable` HD cap.
   - Declarative language comprehension via `dnd35eRulesetContract.evaluateLanguageComprehension` (creature-type `nonVocalSpeechChannel`, bundle `grantedLanguages`, campaign custom language).
3. **`tests/dnd35e/religion/dnd35e_religious_invariants_revocation.test.ts`** (Batch 7B — Gaps 10–17):
   - True Neutral Cleric neutrality clause (`N` rejected for `NG` deity, allowed for `N` deity).
   - Opposed-alignment spell restriction unified in builder AND live casting (Cleric & Druid alike).
   - Level progression gating blocking class level-up while violated, restored after Atonement.
   - Cohort/retainer subordinate alignment gate vs. ordinary adventuring companion distinction.
   - Druid temporary metal-armor violation vs. full nature-desecration violation (revoking `ex` features, `scalingPools`, and forfeiting `animal_companion`).
   - Patron-bound feat (`servant_of_the_heavens`) revocation on deity change (`patron_deity_unchanged`) and full Horizon 2+3 restoration on Atonement.
   - `no_abandoning_allies` violation on `DEED_TAG.AbandonAlly` + validator rejection of unsupported `watchedRules`.
4. **`tests/dnd35e/combat/dnd35e_healing_condition_item_dag.test.ts`** (Batch 5A — Gaps 20–23):
   - Unified rest healing routed through `applyDnD35eHealingToActor` (nonlethal, Delayed Damage Buffer, dead-state refusal).
   - *Improved Fortification* (`deny_healing_subschool: 'healing'`) blocking *Cure Light Wounds* while allowing 8-hour natural rest, pool self-heals, and non-healing-subschool repair.
   - Full Condition DAG projection across AC, saves, skills, movement, ranged attacks, and `ruleOverrides` with **explicit assertion of zero double-counting on skill checks**.
   - Equipped-item energy resistance overlap (`Math.max`), campaign cap (`rulesetOptions.energyResistanceCap`), and absorption pool depletion in `mitigateIncomingDamage`.
5. **`tests/dnd35e/combat/dnd35e_pools_dials_roll_intervention_bardic.test.ts`** (Batch 5B — Gaps 24–37):
   - *Second Wind* (`ability_modifier_min_one` + `'daily'` calendar-day refresh: same-day second rest does NOT refresh, next-day rollover DOES).
   - *Natural Bond* (`scalingPoolContribution` + `capByCharacterLevel: true` clamping effective Druid level `<= totalHD`).
   - Repeatable *Protection Devotion* stacking per copy preserving spent delta on level-up + per-recipient sacred/profane `bonusTypeByAlignment`.
   - *Psionic Body* (`feat_count` dynamic formula scaling HP per psionic feat).
   - *Quicken Turning* & *Rapid Inspiration* (`poolActionCostOverrides` → swift action) + *Oaken Resilience* spending `pool:wild_shape`.
   - *Quickstaff* cross-feat `variableDialAdjustment` boosting *Combat Expertise* AC when wielding quarterstaff at `>= 2` dial points.
   - *Protective Ward* single-ally `status_buff` targeting (`chosen_ally` within range).
   - Universal `roll_intervention.ts`: *Servant of the Heavens* (`arm_declared_roll_bonus`), *Psychic Luck* (`roll_reroll` on power damage & ML checks), *Protected Destiny* (`roll_reroll` `naturalRollMax: 1` ignoring nat 2 failures), Crusader *Zealous Surge* & Luck Domain *Good Fortune* parity.
   - *Shadow Veil* (`reserve_save_or_condition` gated by 2nd-level illusion spell) & *Requiem* (bardic performance affecting `type:undead` at `0.5x` duration).

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

### P1. Preventing Double-Counting When Condition Modifiers Enter the Live Stat DAG (Gap 22)
- **Risk:** `skill_synergies.ts:220` already invokes `buildConditionStatModifiers(conditions)` independently. Once `dnd35e_dag_adapter.ts` injects full `buildConditionStatModifiers(...)` into `allModifiers`, skill checks would suffer double penalties (e.g., `-4` instead of `-2` when `shaken`).
- **Resolution:** In `dnd35e_dag_adapter.ts`, replace lines 833–834 (`acPenalty`/`meleeAttackPenalty`) with `buildConditionStatModifiers(dndData.conditions, sysContent?.conditionEffects)`. In `skill_synergies.ts:220`, check `const hasConditionModsFromDag = dagModifiers.some((m) => m.sourcePath.startsWith('condition:'))` and only compute fallback condition mods when `dagModifiers` were NOT passed from `evaluateDnD35eEntityDAG`. Add a dedicated regression assertion in Suite 4 (`shaken` gives exactly `-2` to Attack, Saves, and Skills).

### P2. Anti-Recursion & Action-Economy Guard in Universal `roll_intervention.ts` (Gaps 33–35)
- **Risk:** If a reroll invokes `resolveActorSavingThrow` or `resolveAttackRoll` recursively, a second reroll pool could fire on the same roll, or an immediate-action reroll could fire twice in one round.
- **Resolution:** Every caller passes `allowReroll: false` inside `rerollFn` (matching `saving_throw_resolver.ts`'s pattern) AND `tryExecuteDeclarativeRollReroll` enforces an explicit `if (req.allowReroll === false) return undefined` guard. When `poolAction.actionCost === 'immediate'`, `tryExecuteDeclarativeRollReroll` verifies `!actionBudget.immediateUsedOffTurn` (or `swiftRemaining > 0` on own turn) and consumes it atomically alongside `consumeResourcePool(..., costPerUse)`.

### P3. Horizon 2 vs. Horizon 3 Invariant Suppression & Restoration Round-Trip (Gaps 14–16)
- **Risk:** If `onActorInvariantStateChangedHandler` mutates `dndData.feats` or `levelHistory` when a patron-bound feat is revoked, Atonement can never cleanly restore it; conversely, if it leaves `dndData.statModifiers` or `dndData.scalingPools` stale, revoked bonuses keep applying.
- **Resolution:** Never touch Horizon 1 (`levelHistory`, `feats`). On violation/atonement: (1) update `dndData.suppressedBundleIds` from `computeInvariantProfileSuppressionTokens`; (2) recompute Horizon 2 `scalingPools` & `activeClassFeatures` via `collectActiveClassFeaturesAndPools` skipping suppressed feature/pool tokens; (3) filter Horizon 3 `baseStatMods` in `dnd35e_dag_adapter.ts` against ALL suppressed prefixes (`feat:`, `template:`, `class:`, `feature:`, `domain:`, `bundle:`). On Atonement, clearing `suppressedBundleIds` and re-running `collectActiveClassFeaturesAndPools` restores 100% of original stats, scaling pools, and feat benefits losslessly!

### P4. `'daily'` Refresh Cycle Monotonicity Across Same-Day Rests & Time Skips (Gap 24)
- **Risk:** Players resting 8 hours twice inside the same calendar day (e.g., 01:00–09:00 and 10:00–18:00) would accidentally refresh a `1/day` pool twice if `'daily'` refreshed blindly inside `applyEightHourRestToActor`.
- **Resolution:** `ResourcePoolEntry.lastRefreshedDay` records `state.worldClock?.day ?? 0` on initial hydration and every `'daily'` refresh. `refreshResourcePools(state, entityId, 'daily')` is strictly monotonic: it refreshes only when `currentDay > (entry.lastRefreshedDay ?? -1)` (so two rests on Day 1 do NOT double-refresh, whereas resting overnight from Day 1 → Day 2 or advancing time via `world_time_skip` across midnight refreshes cleanly once per day!).

### P5. `systemContent` `WeakMap` Cache Freshness for New Registries (`stageTables`, `speciesCompatibility`, `creatureTypes`, `domains`)
- **Risk:** `isCachedEntryFresh` in `dnd35e_system.types.ts:673–682` checks `feats`, `items`, `spells`, `classes`, `skills`, `races` references, so tests overriding `stageTables`, `speciesCompatibility`, `creatureTypes`, `domains`, or `templates` on a cloned `systemContent` could hit a stale cache if not careful.
- **Resolution:** Include `templatesRef`, `domainsRef`, `creatureTypesRef`, `stageTablesRef`, and `speciesCompatibilityRef` in `CachedSystemContentEntry` / `isCachedEntryFresh` (`dnd35e_system.types.ts`) so cache invalidation is 100% sound for every registry touched in Wave 221B!

---

**STOP HERE (Phase 2 Gate):** Please review `./docs/implementation_plan.md` and approve (or request adjustments) before I begin Phase 3 implementation.
