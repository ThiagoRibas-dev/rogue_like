# Milestone 243 — Feats Parity (Part 1: A–L): Implementation Plan (Phase 2 — Revised)

> **Status:** Revised with User Decisions `D1–D5` resolved — awaiting final approval to begin Phase 3 coding.
> **Scope:** All **168 A–L feat files** (`public/data/rulesets/dnd35e/feats/[a-l]*.json`) + missing PHB2 A–L prerequisite `infernal_sorcerer_heritage.json`, all **39 automated content-parity findings** (`docs/dnd35e/CONTENT_PARITY_REPORT.md:212-266`), all hidden A–L runtime/data bug fixes, and the supporting Tier 2 Cartridge SPOCs & audit scanner updates.
> **Inputs:** Confirmed Phase 1 research in `docs/research_notes.md` (`§1`–`§8`, aligned to verbatim RAW) + updated compendium entries (`LLIIRAS_BLESSING_EXALTED.md`, `JUDICIOUS_SPELL_METAMAGIC.md`, `INFERNAL_SORCERER_RESISTANCE_Heritage.md`, `INFERNAL_SORCERER_HERITAGE_Heritage.md`, `DEFORMITY_SKIN_VILE.md`, `GOOD_KARMA_LUCK.md`, `CELESTIAL_HERITAGE_HERITAGE.md`).

---

## 0. Decisions (All Resolved by User)

| # | Decision | Resolution |
| --- | --- | --- |
| **D1** | **Bundle hidden A–L bug fixes alongside the 39 parity findings** | **RESOLVED — YES.** Include all hidden A–L fixes (`saving_throw_resolver.ts` `targetTags` projection; 6 PHB `itemCreationProfile`s; `armor_skin`/`draconic_skin`/`deformity_skin` natural armor stacking; `guerrilla_*` `classSkillsAdded` creation-builder wiring; `intuitive_attack` dedup; `lliiras_blessing` tight paralysis/hold/entangle tags). |
| **D2** | **`infernal_sorcerer_resistance` RAW vs JSON & docs** | **RESOLVED — Strict RAW (PHB2 p. 80) + update deviating docs.** Acid & cold resistance equals `1×` total infernal sorcerer heritage feats (`valueFormula` `feat_count` matching `heritage:infernal_sorcerer`, prereq `Infernal Sorcerer Heritage, sorcerer level 1st`). Author its A–L prerequisite `infernal_sorcerer_heritage.json` (`+1/feat` saves vs fire/poison, `+2 CL` when casting `subschool:summoning` with `descriptor:evil`) so validator & live tests pass end-to-end. Updated `docs/research_notes.md` and `docs/implementation_plan.md` to eliminate all non-RAW `2× / min 5` drift. |
| **D3** | **Missing SLA cantrips (`message.json`, `dancing_lights.json`)** | **RESOLVED — Defer to M248 with explicit task.** Added explicit **Task 248.2** in `docs/MILESTONES.md` under Milestone 248 to author `spells/dancing_lights.json` and `spells/message.json` and wire them into `communicator.json`, `races/drow.json`, and `gift_of_the_spider_queen.json`. In M243, `communicator` wires its 2 existing spells (`arcane_mark`, `comprehend_languages`) cleanly and `sla_scaling.ts` safely ignores missing spell IDs. |
| **D4** | **`unarmed_strike_lethal` PHB nonlethal default** | **RESOLVED — Full PHB p. 139 RAW.** Bare-handed unarmed strikes without `unarmed_strike_lethal` deal nonlethal damage by default (or lethal at `-4` attack penalty via combat option); route `'nonlethal'` / `'damage_mode:nonlethal'` through `dnd35e_damage_processor.ts` into `nonlethalDamage`. |
| **D5** | **`good_karma` ally-intercept reaction UX & policy** | **RESOLVED — Existing Toggle + Reaction Modal systems, ON by default.** Uses `TacticalDoctrineComponent.reactionPolicies` (already rendered as Toggle + Mode chips `Auto` / `Prompt` / `Arm Next` in `DnD35eSheetAttacksCol.tsx` for any immediate-action pool!) AND raises the existing `PendingReactionPromptModal` (`GameState.pendingReactionPrompt` + `resolveDnD35ePendingReactionPrompt`) when mode is `auto_pause_prompt`. Defaults **ON** (`enabled: true`, `mode: 'auto_trigger'`) for actors possessing the feat, with players able to switch to `Prompt` (reaction modal), `Arm Next`, or `Off` at any time. |

**Explicit Non-Goals (Deferred / Out of Scope for M243):**
- Feats starting with **M–Z** (Milestone 244).
- Missing cantrips `dancing_lights` & `message` (explicitly tracked in `docs/MILESTONES.md` **Task 248.2**).
- Crafting workbench UI forms for rods/staves/wands/wondrous items beyond `DnD35ItemCreationProfileSchema` + `item_construction.ts` (Milestone 250).

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

Every M243 capability resolves cleanly at **Tier 2 Cartridge SPOCs** and **Tier 3 JSON** with **zero Tier 1 Console (`src/core/`, `src/systems/`, `src/types/`) structural bloat** (only optional `deferredContext` payload fields on existing `PendingReactionDeferredContext` if needed for ranged/ally-intercept continuation).

| Primitive / Extension | Concrete Interface & File | Reuse Contract | Non-Goals | Still Right at Code Level? |
| --- | --- | --- | --- | --- |
| **Leaf Martial Discipline Constants** | New `src/rulesets/dnd35e/constants/martial_disciplines.constants.ts` (exports `DISCIPLINE_KEY_SKILL_MAP`, `DISCIPLINE_PREFERRED_WEAPONS_MAP`; re-exported by `combat/initiator.ts`) | Shared single source for discipline key skills and preferred weapons across `initiator.ts`, `ledger_companion_and_mods.ts`, and `effect_bundle.ts` | No runtime ECS logic | **Yes — critical.** Avoids `combat/initiator.ts` <-> `effect_bundle.ts` circular dependency flagged by `.dependency-cruiser.cjs`. |
| **`{target}` Parameterization & School Save Binding** | `resolveFeatEffectBundle` (`src/rulesets/dnd35e/effect_bundle.ts`) | Expands `{target}` in `grantedTags`, `modifiers[].condition`, `weaponStrikeRiders[].weaponCondition`, and `target: 'discipline_key_skill'` (`SKILL_PREFIX + keySkill`); for `targetCategory: 'school'`, scopes `save_all`/`saves`/`fort`/`ref`/`will` modifiers to `school:${targetId}` | Not a generic expression/scripting language — deterministic token substitution only | **Yes.** Reused across Creation, Horizon-2 ledger, Live DAG, Saving Throws, and Weapon Strike Riders. |
| **Feat / Item SLA Collection** | `collectActorSpellLikeAbilities` (`src/rulesets/dnd35e/magic/sla_scaling.ts`) | Aggregates `effectBundle.activatedAbilities[]` where `typeof spellLikeSpellId === 'string'` from feats & equipped items, honoring `usesPerDay`, `spellLikeCasterLevel`, `scalingAbility`, and meta-SLA compat | Does not alter existing `spellLikeAbilities` / `slaUnlocksByTier` contracts | **Yes.** Unifies 2 M243 feats (`communicator`, `gift_of_the_spider_queen`) and 4 SRD items in one SPOC. |
| **Conditional Passive Aura** | `DnD35PassiveAuraSchema.sourceCondition` (`effect_system.types.ts`) + `dnd35e_passive_aura_helper.ts` | Evaluates bearer's `selfTags` against `aura.sourceCondition` before radiating aura; includes conditional-aura status in `WeakMap` cache signature | No new ECS component or per-tile aura tick engine | **Yes.** Covers `ironheart_aura` and future stance/alignment-gated M244 auras. |
| **Source-Origin Save Tag Projection** | `computeMarginalConditionalSaveBonus` (`src/rulesets/dnd35e/combat/saving_throw_resolver.ts`) | Projects `sourceEntityId`'s `selfTags` into `targetTags`, checks all `effectTags*`/`targetTags*` condition clauses, evaluates baseline vs conditioned totals (no double-counting!), routes feat modifiers through `resolveFeatEffectBundle` | Does not mutate `GameState` | **Yes.** Fixes `celestial_heritage`, `axiomatic_heritage`, `anarchic_heritage`, `blood_calls_to_blood`, `favored_magic_foe`, and `arcane_defense:<school>` cleanly. |
| **Unified Maneuver RuleOverride SPOC** | `resolveManeuverRuleOverrides` + `resolveFeintActionCost` + `resolveAwesomeBlowManeuver` (`src/rulesets/dnd35e/combat/maneuvers_conditions.ts`) | Single authoritative projection of all combat maneuver ruleKeys (`bull_rush`, `grapple`, `disarm`, `feint`, `overrun`, `sunder`, `trip`, `awesome_blow`) | Remains Tier 2 d20 combat logic (not Tier 1 Console) | **Yes.** Evicts inline `bull_rush_no_aoo` / `grapple_no_aoo` checks cleanly. |
| **AoO Budget SPOC** | `DnD35ActionBudget.unlimitedAoO` + `canMakeAttackOfOpportunity` / `consumeAttackOfOpportunity` (`action_economy.ts`) | Single budget gate for unlimited AoOs (`improved_combat_reflexes`) with loop-safety guard in `retaliation_resolver.ts` | No UI-specific AoO counters outside `ICartridgeUIAdapter` | **Yes.** Unifies 5 AoO callers. |
| **Healing Reroll & Ally-Intercept Reaction** | `DnD35RollKind` (`'healing'`) in `roll_intervention.ts` + `poolAction.kind: 'ally_attack_intercept'` wired into `immediate_reactions.ts` + `pending_reaction_resolver.ts` + `DnD35eSheetAttacksCol.tsx` | Reuses existing `TacticalDoctrineComponent.reactionPolicies` (`auto_trigger` default ON, `auto_pause_prompt` modal, `pre_arm_next_roll`, `off`) and `PendingReactionPromptModal` + `resolveAttackRedirectionReaction` with RAW reach/range check, reactor AC check, and `incomingDamageMultiplier` (`1.5`) | No parallel modal or custom reaction UI widget | **Yes.** Integrates natively with existing reaction modal and character sheet toggles. |
| **PHB Item Creation Kinds** | `DnD35ItemCreationProfileSchema.kind` (`effect_system.types.ts`) | Adds `'magic_arms_and_armor' | 'rod' | 'staff' | 'wand' | 'wondrous_item' | 'ring'` for `item_construction.ts` | Full Workbench UI for crafting rods/wands deferred to M250 | **Yes.** Verified zero exhaustive `switch (profile.kind)` breakages across `src/`. |

---

## 2. SPOC & Reuse Table (Step 1 First + Old-Brain Eviction)

| Operation / Concern | Canonical SPOC (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Evicted |
| --- | --- | --- | --- |
| **Discipline Key Skill & Weapons** | **Create** `constants/martial_disciplines.constants.ts` | `combat/initiator.ts` (re-export), `effect_bundle.ts`, `progression/ledger_companion_and_mods.ts` | Evicts circular import edge (`initiator.ts` -> `effect_bundle.ts` -> `initiator.ts`) |
| **`{target}` Bundle Expansion** | **Extend** `resolveFeatEffectBundle` (`effect_bundle.ts`) | `level_ledger.ts`, `saving_throw_resolver.ts`, `declarative_strike_riders.ts`, `builder_*` | Stops raw `featDef.modifiers` reads that skipped bundle resolution |
| **Effective Class Skills** | **Extend** `getEffectiveClassSkillIds` (`builder/builder_core.ts`) | `builder_validation.ts`, `character_builder.ts`, `DnD35eSharedSkillsStep.tsx`, `dnd35e_level_up_viewmodel.ts`, `builder_levelup_validation.ts` | Unifies creation + level-up feat `classSkillsAdded` projection (`guerrilla_scout`, `guerrilla_warrior`) |
| **Conditional Save Bonus** | **Fix & Extend** `computeMarginalConditionalSaveBonus` (`saving_throw_resolver.ts`) | `resolveActorSavingThrow` (`spell_cast_resolver.ts`, `special_attack_resolver.ts`, `breath_weapon_resolver.ts`, `affliction_exposure.ts`) | Fixes raw `featDef.modifiers` bypass and missing `targetTags` / `effectTagsAll` checks |
| **Feat / Item SLA Collection** | **Extend** `collectActorSpellLikeAbilities` (`magic/sla_scaling.ts`) | `sla_resolver.ts`, `dnd35e_quickcast_model.ts`, `builder_prereq_helpers.ts` | Eliminates dead `spellLikeSpellId` fields across 2 feats + 4 items |
| **Combat Maneuver RuleOverrides** | **Create** `resolveManeuverRuleOverrides` (`combat/maneuvers_conditions.ts`) | `bull_rush_resolver.ts`, `grapple_resolver.ts`, `resolveCombatManeuver`, `executeDnD35eCombatManeuverAction`, `resolveAwesomeBlowManeuver` | **Evicts inline `bull_rush_no_aoo` (`bull_rush_resolver.ts:135`) and `grapple_no_aoo` (`grapple_resolver.ts:69`)** |
| **AoO Budget Gate** | **Create** `canMakeAttackOfOpportunity` & `consumeAttackOfOpportunity` (`action_economy.ts`) | `action_budget_hydration.ts`, `action_economy_reactions.ts`, `opportunist_reaction.ts`, `retaliation_resolver.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_ui_hotbar.ts` | **Evicts inline `budget.aooRemaining <= 0` and `- 1` mutations** |
| **Ranged Range & Deflect Arrows** | **Extend** `resolveRangedAttackProfile` & `executeDnD35eRangedAttack` (`dnd35e_ranged_adapter.ts`) | All ranged weapon attacks (`combat_exchange_pipeline`, AI ranged attack) | Consumes `far_shot_range_multiplier` & `deflect_ranged_once_per_round` |
| **Shield Bash AC Suppression** | **Extend** `dnd35e_equipped_item_dag.ts` + `combat_exchange_pipeline.ts` / turn expiry | Shield bash attacks (`improved_shield_bash`) | Mirrors existing `BucklerOffhandSuppressed` pattern cleanly |
| **Nonlethal Damage Routing** | **Fix** `dnd35e_damage_processor.ts` + `combat_exchange_roll_phase.ts` | All melee unarmed attacks & `'nonlethal'` damage instances | Fixes ignored `'nonlethal'` / `'damage_mode:nonlethal'` damage tags in `dnd35e_damage_processor.ts` |
| **Strike Crit Save-or-Die** | **Extend** `declarative_strike_riders.ts` & `strike_declarative_rider_apply.ts` | `executeCombatStrikeExchange` (`devastating_critical`) | Adds `instantDeath` + death-effect immunity check to existing `crit_gated_save` pipeline |
| **Martial Maneuver Damage / DC** | **Extend** `maneuver_resolver.ts` | `executeMartialManeuver` (`blade_meditation`) | Resolves `maneuver_strike_damage` & `maneuver_save_dc` with `discipline:<id>` tags |
| **Charge Full Attack Profile** | **Extend** `executeDnD35eChargeAction` & `resolveActorChargeBonusProfile` (`charge_resolver.ts`) | `dire_charge`, `pounce` | Connects already-written `grantsFullAttackOnFirstRound` to `DnD35ChargeProfileSchema` |
| **Flight Hover & Flyby** | **Extend** `dnd35e_spatial_3d.ts` (hover / wing-gust) & `charge_resolver.ts` (flyby split move-standard-move) | Flying actors, True Dragons (`hover`, `flyby_attack`) | Reuses `executeDnD35eSpringAttackFlow` move-act-move structure |
| **Healing Reroll & Ally Intercept** | **Extend** `roll_intervention.ts`, `spell_cast_effects.ts`, `immediate_reactions.ts`, `pending_reaction_resolver.ts`, `pool_ability_resolver.ts` | Healing spells (`healers_luck`), melee/ranged attack targeting adjacent ally (`good_karma`) | Hooks directly into existing `evaluateRollInterventions`, `TacticalDoctrineComponent.reactionPolicies`, `PendingReactionPromptModal`, and `resolveAttackRedirectionReaction` |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Mechanism | Passes Litmus Test? |
| --- | --- | --- | --- |
| Heritage / Foe save bonuses | `if (featId === 'blood_calls_to_blood')` | `targetTagsAll` / `targetTagsAny` (+ `effectTagsAny` where RAW specifies spell/SLA/Su) projected by `computeMarginalConditionalSaveBonus` | **Yes** |
| Infernal Sorcerer Heritage scaling | Hardcoded `value: 5` or feat-ID count | `valueFormula: { kind: 'feat_count', featTag: 'heritage:infernal_sorcerer', perFeatValue: 1 }` (`1×` per PHB2 p. 80 RAW) | **Yes** |
| School / Discipline / Weapon targeted feats | `if (feat.id.startsWith('blade_meditation:'))` | `repeatable.targetCategory: 'discipline' \| 'school' \| 'weapon'` + `{target}` token expansion + `target: 'discipline_key_skill'` in `resolveFeatEffectBundle` | **Yes** |
| Stance-gated proximity aura | Hardcoded `ironheart_aura` check in DAG | `passiveAura.sourceCondition: { selfTagsAll: ['martial_stance:discipline:iron_heart'] }` evaluated via `matchesEntityTagCondition` | **Yes** |
| Crit Save-or-Die (`devastating_critical`) | Hardcoded weapon crit instant-kill check | `weaponStrikeRiders: [{ kind: 'crit_gated_save', dcBase: 10, dcHalfHd: true, dcAbility: 'str', instantDeath: true, effectTags: ['descriptor:death'], weaponCondition: { effectTagsAny: ['weapon:{target}'] } }]` | **Yes** |
| Healing luck reroll & ally intercept | Feat ID check in `spell_cast_effects` / `immediate_reactions` | `poolAction: { kind: 'roll_reroll', eligibleRollKinds: ['healing'] }` and `poolAction: { kind: 'ally_attack_intercept', rangeFt: 5, incomingDamageMultiplier: 1.5, defaultPolicyEnabled: true }` | **Yes** |
| Combat maneuvers & flight | Per-feat `hasFeat(actor, 'improved_trip')` switches | Registered `DND35E_RULE_KEY` booleans read through `resolveManeuverRuleOverrides` / `dnd35e_spatial_3d.ts` / `charge_resolver.ts` | **Yes** |
| Meldshaper conditional bonus essentia | `if (feats.includes('bonus_essentia') && isMeldshaper)` | `essentiaPoolBonus: 1` + `essentiaPoolBonusIfMeldshaper: 2` read by `computeActorMeldshapingSummary` | **Yes** |
| Canonical schema / tag hygiene | Dual `ruleOverrides` copies or dead `damage_type:cold` / `combat:charge` | Single canonical tags (`descriptor:cold`, `condition:charging`, `stance:charge`, `classification:spell`, `classification:sp`); remove duplicate dead `ruleOverrides`; zero uncached Zod `.parse()` in loops | **Yes** |

---

## 4. Step-by-Step Blueprint

### Step 1 — Leaf Constants, Protocol Keys & Zod Schemas
1. **New leaf module `src/rulesets/dnd35e/constants/martial_disciplines.constants.ts`:**
   - Extract `DISCIPLINE_KEY_SKILL_MAP` and `DISCIPLINE_PREFERRED_WEAPONS_MAP` (pure `Readonly<Record<DnD35MartialDiscipline, ...>>` constants, importing only `type DnD35MartialDiscipline`).
   - Re-export both from `src/rulesets/dnd35e/combat/initiator.ts` so all existing importers compile unchanged.
2. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`:**
   - Add `DND35E_COMBAT_EFFECT_TAG.ShieldBashAcSuppressed = 'shield_bash_ac_suppressed'`.
   - Add 15 entries to `DND35E_RULE_KEY`:
     - `UnlimitedAoO: 'unlimited_aoo'`
     - `FarShotRangeMultiplier: 'far_shot_range_multiplier'`
     - `DeflectRangedOncePerRound: 'deflect_ranged_once_per_round'`
     - `RetainShieldAcOnBash: 'retain_shield_ac_on_bash'`
     - `UnarmedStrikeLethal: 'unarmed_strike_lethal'`
     - `DisarmNoAoo: 'disarm_no_aoo'`
     - `DisarmNoCounter: 'disarm_no_counter'`
     - `FeintAsMoveAction: 'feint_as_move_action'`
     - `OverrunTargetCannotAvoid: 'overrun_target_cannot_avoid'`
     - `SunderNoAoo: 'sunder_no_aoo'`
     - `TripNoAoo: 'trip_no_aoo'`
     - `TripFollowupMeleeAttack: 'trip_followup_melee_attack'`
     - `AwesomeBlowManeuver: 'awesome_blow_maneuver'`
     - `FlyHoverInPlace: 'fly_hover_in_place'`
     - `FlybySplitMoveStandard: 'flyby_split_move_standard'`
3. **`src/rulesets/dnd35e/types/dnd35e.types.ts`:**
   - Add `readonly unlimitedAoO?: boolean | undefined;` to `DnD35ActionBudget`.
4. **`src/rulesets/dnd35e/types/dnd35e_system.types.ts`:**
   - Add `'discipline'` to `DnD35FeatRepeatableSchema` `targetCategory` enum.
   - Add `essentiaPoolBonusIfMeldshaper: z.number().int().nonnegative().optional()` on `DnD35FeatDefinitionSchema` (and `DnD35EffectBundleSchema`).
5. **`src/rulesets/dnd35e/types/system/effect_system.types.ts`:**
   - `DnD35ActivatedAbilityDescriptorSchema`: add `usesPerDay: z.number().int().positive().optional()`, `spellLikeCasterLevel: z.number().int().positive().optional()`, `scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional()`.
   - `DnD35PassiveAuraSchema`: add `sourceCondition: DnD35ModifierTagConditionSchema.optional()`.
   - `DnD35WeaponStrikeRiderSchema` (`crit_gated_save` variant): add `instantDeath: z.boolean().optional()`, `effectTags: z.array(z.string()).default([])`.
   - `DnD35ChargeProfileSchema`: add `bonusDamageDice: z.string().optional()`, `grantsFullAttackOnFirstRound: z.boolean().optional()`.
   - `DnD35PoolActionDescriptorSchema`: add `'healing'` to `eligibleRollKinds` (and to `DnD35RollKind` in `roll_intervention.ts`) AND add union member:
     ```ts
     z.object({
       kind: z.literal('ally_attack_intercept'),
       rangeFt: z.number().int().positive().default(5),
       incomingDamageMultiplier: z.number().positive().default(1.5),
       defaultPolicyEnabled: z.boolean().default(true),
       actionCost: z.enum(['free', 'swift', 'immediate']).default('immediate')
     })
     ```
   - `DnD35ItemCreationProfileSchema.kind`: extend enum to `['scroll', 'epic_scroll', 'martial_script', 'psionic_tattoo', 'sanctified_relic', 'potion', 'magic_arms_and_armor', 'rod', 'staff', 'wand', 'wondrous_item', 'ring']`.
   - Verify `DnD35ModifierValueFormulaSchema` `feat_count` supports `featTag` (`heritage:infernal_sorcerer`) with `perFeatValue: 1` (if `featTag` isn't already present on `feat_count`, add `featTag: z.string().optional()` and evaluate it cleanly in `modifiers/dynamic_formulas.ts`).
6. **`src/rulesets/dnd35e/system_content_feat_ids_h_to_q.ts`:**
   - Register `'infernal_sorcerer_heritage'` so the loader includes the new PHB2 A–L feat file automatically.

### Step 2 — Tier 2 Cartridge SPOC Resolvers

#### Step 2a: Effect Bundles, Builder Class Skills, Dynamic Formulas & Conditional Saving Throws
- **`src/rulesets/dnd35e/effect_bundle.ts`:**
  - Substitute `{target}` across `grantedTags`, `modifiers[].condition` (`selfTagsAll`/`Any`/`None`, `targetTagsAll`/`Any`/`None`, `effectTagsAll`/`Any`/`None`), `weaponStrikeRiders[].weaponCondition`, and `weaponStrikeRiders[].effectTags` via pure helper `substituteTargetToken(tags, targetId)`.
  - If modifier `target === 'discipline_key_skill'` and `targetId` is a valid `DnD35MartialDiscipline`, resolve `target = DND35E_TAG_PREFIX.Skill + DISCIPLINE_KEY_SKILL_MAP[targetId]` (imported from leaf `martial_disciplines.constants.ts`).
  - In `isSchoolTargeted`, also bind `school:${targetId}` onto save modifiers (`save_all`, `saves`, `fort`, `ref`, `will`) — fixing `arcane_defense:<school>`.
- **`src/rulesets/dnd35e/modifiers/dynamic_formulas.ts`:**
  - Ensure `feat_count` counts matching feats carrying `featTag` (in `featDef.grantedTags` or `featDef.effectBundle.grantedTags`) multiplied by `perFeatValue` (`1` for `infernal_sorcerer_heritage` / `infernal_sorcerer_resistance` per PHB2 p. 80 RAW).
- **`src/rulesets/dnd35e/builder/builder_core.ts` & Creation/Level-Up Callers:**
  - Add optional 4th parameter `featIds?: ReadonlyArray<string>` to `getEffectiveClassSkillIds(classDef, domainIds, sysContent, featIds)`, collecting `classSkillsAdded` from both `featDef` and `featDef.effectBundle`.
  - Pass selected feats from `builder_validation.ts`, `character_builder.ts`, and `DnD35eSharedSkillsStep.tsx`.
  - In `ledger_companion_and_mods.ts` (`applyFeatGrantedManeuversAndClassSkills`), also merge top-level/bundle `featDef.classSkillsAdded` into `grantedClassSkills`.
- **`src/rulesets/dnd35e/combat/saving_throw_resolver.ts`:**
  - Update `computeMarginalConditionalSaveBonus(state, entityId, saveType, effectiveEffectTags, sourceEntityId?)`:
    - Project `sourceSelfTags` when `sourceEntityId !== undefined` via `projectDnD35ActorSemanticTags(...)`.
    - Resolve `featMods` via `resolveFeatEffectBundle(featDef, rawFeatId, sysContent)`.
    - Match conditional modifiers having ANY of `effectTagsAny`, `effectTagsAll`, `targetTagsAny`, `targetTagsAll`, `targetTagsNone`.
    - Compute baseline with `{ selfTags: baseSelfTags }` ONLY and conditioned with `{ selfTags: baseSelfTags, effectTags, targetTags }` so there is zero double-counting against the cached DAG save total.

#### Step 2b: Feat/Item SLAs, Healing Reroll, Ally Attack Intercept (Toggle + Reaction Modal) & Essentia
- **`src/rulesets/dnd35e/magic/sla_scaling.ts`:**
  - Extend `collectActorSpellLikeAbilities(state, entityId, sysContent, runtime?)` to scan `dndData.feats` (top-level + `effectBundle` `activatedAbilities` with `spellLikeSpellId`) and equipped items (`resolveEffectiveItemDefinition` -> `effectBundle.activatedAbilities` with `spellLikeSpellId`), safely skipping any spell ID not yet authored in `sysContent.spells`.
- **`src/rulesets/dnd35e/combat/roll_intervention.ts` & `magic/spell_cast_effects.ts`:**
  - Add `'healing'` to `DnD35RollKind`.
  - Invoke `evaluateRollInterventions` in `spell_cast_effects.ts` healing branch when `'healing'` reroll pools (`healers_luck`) are armed and ready.
- **`src/rulesets/dnd35e/combat/immediate_reactions.ts`, `magic/pending_reaction_resolver.ts`, `combat/pool_ability_resolver.ts`, `cartridge/dnd35e_combat_adapter.ts`, `cartridge/dnd35e_ranged_adapter.ts`, `rendering/ui/cartridges/dnd35e/DnD35eSheetAttacksCol.tsx`:**
  - Wire `poolAction.kind === 'ally_attack_intercept'` (`good_karma`) through the **existing Immediate Reaction Policy + `PendingReactionPromptModal` architecture**:
    - Default **ON** (`enabled: true`, `trigger: 'before_any_attack'`, `mode: 'auto_trigger'`) whenever `poolAction.defaultPolicyEnabled` is true and no explicit override disables it in `TacticalDoctrineComponent.reactionPolicies[poolId]`.
    - Exposed cleanly in `DnD35eSheetAttacksCol.tsx`'s existing `Abilities & Pools` reaction toggle chips (`Off` / `Before Any Attack` + `Auto` / `Prompt` / `Arm Next`) with default-ON visual parity when `policy === undefined` and `defaultPolicyEnabled === true`.
    - Before resolving an attack against `defenderId` (melee or ranged), check adjacent allies (`<= rangeFt`) who have a ready `ally_attack_intercept` pool, an available `immediate` action, AND satisfy RAW reach/range (`isTargetWithinMeleeReach` for melee, or within weapon `maxRangeFt` for ranged).
    - If reactor's policy mode is `auto_pause_prompt` (and reactor is player/companion), pause & populate `GameState.pendingReactionPrompt` (`PendingReactionPromptModal`) with an intercept option + Decline!
    - When triggered (either via `auto_trigger`, armed `pre_arm_next_roll`, or player choosing the modal option in `resolveDnD35ePendingReactionPrompt`): spend 1 pool charge + immediate action, redirect the attack onto the reactor (`resolveAttackRedirectionReaction`), resolve the original attack roll against the **reactor's AC**, and if it hits, scale incoming damage by `incomingDamageMultiplier` (`1.5×`, per `GOOD_KARMA_LUCK.md` RAW).
- **`src/rulesets/dnd35e/magic/incarnum.ts`:**
  - In `computeActorMeldshapingSummary`: after computing `maxShapedSoulmelds`, sum `essentiaPoolBonus` plus `(maxShapedSoulmelds > 0 ? feat.essentiaPoolBonusIfMeldshaper : 0)` across feats/bundles (`bonus_essentia`).

#### Step 2c: Combat Maneuvers, Unlimited AoOs, Ranged Far Shot / Deflect Arrows, Shield Bash & Unarmed Lethal
- **`src/rulesets/dnd35e/action_economy.ts`, `cartridge/action_budget_hydration.ts`, `combat/action_economy_reactions.ts`, `combat/opportunist_reaction.ts`, `combat/retaliation_resolver.ts`, `cartridge/dnd35e_combat_adapter.ts`, `ui/dnd35e_ui_hotbar.ts`:**
  - Export `canMakeAttackOfOpportunity(budget)` and `consumeAttackOfOpportunity(budget)` in `action_economy.ts`.
  - Hydrate `unlimitedAoO: true` in `action_budget_hydration.ts` when `DND35E_RULE_KEY.UnlimitedAoO` is present.
  - Route all 5 AoO callers through `canMakeAttackOfOpportunity` & `consumeAttackOfOpportunity` (with deterministic per-exchange chain depth cap).
- **`src/rulesets/dnd35e/combat/maneuvers_conditions.ts`, `bull_rush_resolver.ts`, `grapple_resolver.ts`:**
  - Export `resolveManeuverRuleOverrides(maneuver, ruleOverrides, selfTags)` and refactor `bull_rush_resolver.ts:135` & `grapple_resolver.ts:69` to call it (evicting inline `ruleOverrides` scans).
  - Honor `DisarmNoAoo`, `DisarmNoCounter`, `FeintAsMoveAction`, `OverrunTargetCannotAvoid`, `SunderNoAoo`, `TripNoAoo`, `TripFollowupMeleeAttack`, and export `resolveAwesomeBlowManeuver`.
- **`src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts`:**
  - Consume `DND35E_RULE_KEY.FarShotRangeMultiplier` (`1.5×` projectile/crossbow, `2.0×` thrown) in `resolveRangedAttackProfile`.
  - Consume `DND35E_RULE_KEY.DeflectRangedOncePerRound` (once/round via `canUseTriggeredReactionThisRound`, free hand, not flat-footed) in `executeDnD35eRangedAttack`.
- **`src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts` & `combat/combat_exchange_pipeline.ts`:**
  - Gate non-buckler shield AC modifiers with `selfTagsNone: [DND35E_COMBAT_EFFECT_TAG.ShieldBashAcSuppressed]` and apply 1-round suppression on shield bash unless `DND35E_RULE_KEY.RetainShieldAcOnBash` is active.
- **`src/rulesets/dnd35e/combat/combat_exchange_roll_phase.ts` & `cartridge/dnd35e_damage_processor.ts`:**
  - Per D4 (PHB p. 139 RAW): unarmed strikes without `DND35E_RULE_KEY.UnarmedStrikeLethal` deal nonlethal damage by default (or `-4` attack penalty when opting for lethal via combat option).
  - In `dnd35e_damage_processor.ts:193`: route instances tagged `DND35E_IMMUNITY_KEY.Nonlethal` or `DND35E_DAMAGE_MODE_TAG.Nonlethal` into `nonlethalToAdd`.

#### Step 2d: Instant-Death Crit Riders, Maneuver Strike Modifiers, Dire Charge, Conditional Passive Auras & Flight
- **`src/rulesets/dnd35e/combat/declarative_strike_riders.ts` & `strike_declarative_rider_apply.ts`:**
  - Propagate `instantDeath?: boolean` and `effectTags?: ReadonlyArray<string>` on `crit_gated_save`; apply death check respecting death-effect / critical / undead / construct immunities.
- **`src/rulesets/dnd35e/combat/maneuver_resolver.ts`:**
  - Pass `effectTags: ['maneuver:strike', \`discipline:${maneuver.discipline}\`]` and resolve `maneuver_strike_damage` & `maneuver_save_dc` modifiers (`blade_meditation`).
- **`src/rulesets/dnd35e/combat/charge_resolver.ts` & `spatial/dnd35e_spatial_3d.ts`:**
  - Aggregate feat/bundle `chargeProfile` entries in `resolveActorChargeBonusProfile` (`grantsFullAttackOnFirstRound` for `dire_charge`).
  - Consume `DND35E_RULE_KEY.FlybySplitMoveStandard` in `executeDnD35eFlybyAttackFlow` (`charge_resolver.ts`) and `DND35E_RULE_KEY.FlyHoverInPlace` (`hover` / wing gust) in `dnd35e_spatial_3d.ts`.
- **`src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts`:**
  - Check `aura.sourceCondition` against bearer's `selfTags` via `matchesEntityTagCondition` and include conditional-aura active state inside `computePassiveAuraSourcesCacheSignature`.

### Step 3 — Tier 3 JSON Updates (`public/data/rulesets/dnd35e/feats/[a-l]*.json`)
All **35 parity-report files** + **all hidden A–L bug fixes** + **new `infernal_sorcerer_heritage.json`**:

| File | Exact Declarative Change |
| --- | --- |
| `arcane_defense.json` | Replace dead `effect:spell`/`effect:spell_like` with `["classification:spell", "classification:sp"]` (bound automatically to `school:{target}` via Step 2a) |
| `armor_skin.json`, `draconic_skin.json`, `deformity_skin.json` | Fix `target: "ac", type: "natural_armor_enhancement"` -> `target: "natural_armor", type: "untyped"`; keep `deformity_skin` `repeatable: { mode: "stacking" }` per HoH p. 121 RAW |
| `augment_summoning.json` | Delete dead `ruleOverrides: [{ ruleKey: "summoned_creature_str_con_enhancement" }]` |
| `azure_toughness.json` | Replace dead `incarnum:azure_toughness` with `feat:azure_toughness` |
| `blade_meditation.json` | Add `repeatable: { mode: "targeted", targetCategory: "discipline" }`, replace `tob:blade_meditation:{target}` with `feat:blade_meditation:{target}`, add `+1` `maneuver_strike_damage`, `+1` `maneuver_save_dc`, and `+2` `discipline_key_skill` modifiers |
| `blood_calls_to_blood.json` | Fix `targetTagsAny: ["subtype:evil", "type:outsider"]` -> `targetTagsAll: ["type:outsider", "subtype:evil"]` + `effectTagsAny: ["classification:spell", "classification:sp", "classification:su"]` |
| `bonus_essentia.json` | Replace `incarnum:bonus_essentia` with `feat:bonus_essentia`, set `essentiaPoolBonus: 1` & `essentiaPoolBonusIfMeldshaper: 2` |
| `cobalt_charge.json` | Replace `incarnum:cobalt_charge` with `feat:cobalt_charge`; replace `combat:charge` with `selfTagsAny: ["condition:charging", "stance:charge"]` |
| `cobalt_power.json` | Replace `incarnum:cobalt_power` with `feat:cobalt_power`; scope attack/damage `perPointModifiers` to `selfTagsAll: ["stance:power_attack"]` + add `+1 insight` `bull_rush`, `overrun`, `sunder` per point |
| `cold_focus.json`, `greater_cold_focus.json` | Remove dead `damage_type:cold`, retain canonical `descriptor:cold` |
| `communicator.json` | Keep/update `activatedAbilities` with canonical `spellLikeSpellId` + `usesPerDay: 1` + `spellLikeCasterLevel: 1` for existing spells `arcane_mark` & `comprehend_languages` *(missing `message` explicitly tracked in M248 Task 248.2)* |
| `craft_magic_arms_and_armor.json`, `craft_rod.json`, `craft_staff.json`, `craft_wand.json`, `craft_wondrous_item.json`, `forge_ring.json` | Add canonical `itemCreationProfile` (`kind`: `'magic_arms_and_armor'`, `'rod'`, `'staff'`, `'wand'`, `'wondrous_item'`, `'ring'`) |
| `devastating_critical.json` | Replace `epic:devastating_critical:{target}` with `feat:devastating_critical:{target}`; add `weaponStrikeRiders` (`crit_gated_save`, `instantDeath: true`, `effectTags: ["descriptor:death"]`, `weaponCondition: { effectTagsAny: ["weapon:{target}"] }`) |
| `dire_charge.json` | Replace `epic:dire_charge` with `feat:dire_charge`; add `chargeProfile: { grantsFullAttackOnFirstRound: true }` |
| `empower_spell_like_ability.json` | Delete dead `ruleOverrides: [{ ruleKey: "empower_sla_3_per_day" }]` (`metaSlaDescriptor` already live) |
| `favored.json` | Replace `organization:favored` with `feat:favored` |
| `favored_magic_foe.json` | Replace dead `effect:spell` / `effect:spell_like` with `["classification:spell", "classification:sp"]` |
| `favored_of_the_companions.json`, `knight_of_stars.json` | Replace `exalted:*` with `feat:<id>`; add canonical `poolAction: { kind: "arm_declared_roll_bonus", eligibleRollKinds: ["save", "attack", "skill", "ability_check"], bonusValue: 1, bonusType: "luck", requiresConductPredicate: "exalted" }` |
| `gift_of_the_spider_queen.json` | Keep `activatedAbilities[].spellLikeSpellId` cleanly wired *(missing `dancing_lights` tracked in M248 Task 248.2)* |
| `good_karma.json` | Remove `luck:good_karma`; add `poolAction: { kind: "ally_attack_intercept", rangeFt: 5, incomingDamageMultiplier: 1.5, defaultPolicyEnabled: true, actionCost: "immediate" }` |
| `healers_luck.json` | Remove `luck:healers_luck`; add `poolAction: { kind: "roll_reroll", eligibleRollKinds: ["healing"], actionCost: "immediate", resolutionMode: "accept_second" }` |
| `improved_critical.json` | Delete dead `ruleOverrides: [{ ruleKey: "double_weapon_threat_range" }]` |
| `infernal_sorcerer_heritage.json` *(NEW A–L PHB2 prereq)* | Author verbatim PHB2 p. 80 feat (`grantedTags: ["heritage:infernal_sorcerer"]`, prereq `sorcerer 1`, `+1/feat` saves vs fire/poison via `feat_count`, `+2` `caster_level` on `subschool:summoning` + `descriptor:evil`) |
| `infernal_sorcerer_resistance.json` | Align description, prereq (`infernal_sorcerer_heritage` + `sorcerer 1`), `grantedTags: ["heritage:infernal_sorcerer"]`, and `energy_resistance:acid`/`cold` `valueFormula` (`feat_count`, `1×` per `heritage:infernal_sorcerer` feat) to PHB2 p. 80 RAW |
| `intuitive_attack.json` | Deduplicate `attack_ability_override` and drop empty boilerplate arrays |
| `ironheart_aura.json` | Remove `tob:ironheart_aura`; add `passiveAura: { auraId: "ironheart_aura", radiusFt: 10, includeSelf: false, recipientScope: "allies", sourceCondition: { selfTagsAll: ["martial_stance:discipline:iron_heart"] }, modifiers: [{ id: "ironheart_aura_save", target: "save_all", value: 2, type: "morale" }] }` |
| `lliiras_blessing.json` | Remove over-broad `descriptor:mind_affecting` & `brain_lock`; keep `effect:paralysis`, `paralyzed`, `hold_person`, `hold_monster`, `hold_animal`, `entangled` per PGtF p. 176 RAW |
| *(Zero-JSON-change feats wired by Steps 1–2 & 4)* | `anarchic_heritage`, `awesome_blow`, `axiomatic_heritage`, `celestial_heritage`, `deflect_arrows`, `dragon_cohort`, `far_shot`, `flyby_attack`, `greater_psionic_endowment`, `guerrilla_scout`, `guerrilla_warrior`, `hover`, `improved_combat_reflexes`, `improved_disarm`, `improved_feint`, `improved_overrun`, `improved_shield_bash`, `improved_sunder`, `improved_trip`, `improved_unarmed_strike` |

### Step 4 — Content Parity Scanner & Baseline Sync
- **`scripts/audit-content-parity/src_consumer_index.ts`:** Add `'subschool:'` to `OPEN_DYNAMIC_TAG_PREFIXES`.
- **`scripts/audit-content-parity/ruleset_checks.ts`:**
  - In `hasActivatedAbilityPayload`: recognize `typeof ab['spellLikeSpellId'] === 'string'`.
  - In `directKeys`: add `'psionicFocusRider'`, `'metaSlaDescriptor'`, `'metaBreathProfile'`, `'essentiaPoolBonus'`, `'essentiaPoolBonusIfMeldshaper'`, `'essentiaReceptacle'`, `'tacticalDeckModifiers'`, `'itemCreationProfile'`, `'chargeProfile'`, `'weaponStrikeRiders'`, `'cohortEclReduction'`.
  - In `hasEffectBundleMechanics`: also check `'chargeProfile'`, `'weaponStrikeRiders'`, `'essentiaReceptacle'`, `'essentiaPoolBonus'`, `'essentiaPoolBonusIfMeldshaper'`, `'tacticalDeckModifiers'`, `'itemCreationProfile'`.
- Run `bun scripts/audit-content-parity.ts` and confirm **M243 findings drop from `39` to `0`**.

### Step 5 — Authentic Live-Pipeline Tests, Verification & Documentation
- Author `tests/dnd35e/m243_feats_al_parity.test.ts` (all through real builder/combat/magic/reaction pipelines — see `§6`).
- Update `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/MILESTONES.md` (mark M243 complete; Task 248.2 already recorded for `dancing_lights` & `message`), and `docs/ssot/ssot_dnd35e.json`, then run `bun scripts/map-codebase.ts`.
- Run full 8-stage `verify.sh` / `.\verify.bat` + `bun scripts/audit-content-parity.ts`.

---

## 5. Cascading Effects & Dependency Check

| Planned Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Extract `martial_disciplines.constants.ts` | `combat/initiator.ts` re-exports | `effect_bundle.ts`, `ledger_companion_and_mods.ts` | `lint:arch` (`.dependency-cruiser.cjs` `no-circular-in-foundation-and-cartridges` satisfied 100%) |
| `saving_throw_resolver.ts` `targetTags` | `spell_cast_resolver`, `special_attack_resolver`, `breath_weapon_resolver`, `affliction_exposure` | Save logs & breakdowns show conditional alignment/subtype bonuses accurately | Zero double-counting against DAG cache (`evaluateDnD35eEntityDAG` evaluates without `effectTags`/`targetTags`) |
| `good_karma` reaction policy + modal | `dnd35e_combat_adapter`, `dnd35e_ranged_adapter`, `immediate_reactions`, `pending_reaction_resolver` | `DnD35eSheetAttacksCol` toggle/mode chips & `PendingReactionPromptModal` | Default ON (`auto_trigger`); switching to `Prompt` raises modal; switching to `Off` bypasses cleanly |
| `sla_scaling.ts` `spellLikeSpellId` | `sla_resolver`, `dnd35e_quickcast_model`, `builder_prereq_helpers` | HUD quickcast exposes feat/item SLAs cleanly | Verified `m222c2_authorable_items.test.ts` only checks loading for the 4 SRD items |
| `unarmed_strike_lethal` & `dnd35e_damage_processor.ts` | All unarmed melee strikes & `sap` | `'nonlethal'` damage routes to `fighter.nonlethalDamage` (previously dropped as lethal!) | `vows_sanctified_invariants.test.tsx`, `affliction_poison_pipeline.test.ts`, `m222b_declared_feats.test.ts` checked (Monks & `improved_unarmed_strike` stay lethal) |
| `armor_skin` / `draconic_skin` / `deformity_skin` -> `natural_armor` (`untyped`) | DAG Stage 3 natural armor substat | Properly stacks with `Amulet of Natural Armor` & repeatable `armor_skin` / `deformity_skin` | `m222c2_authorable_feats.test.ts` only checks loading |
| `infernal_sorcerer_heritage` + `infernal_sorcerer_resistance` | `system_content_feat_ids_h_to_q.ts`, `dynamic_formulas.ts` | Exact PHB2 p. 80 RAW (`1×` heritage count) | `scripts/run-validator.ts` verifies prerequisite link cleanly |
| `lliiras_blessing` tight tags | `resolveActorSavingThrow` | `vows_sanctified_invariants.test.tsx:532` (`effect:paralysis`) stays green | Unrelated `mind_affecting` saves no longer falsely trigger Lliira's Blessing |

---

## 6. Authentic Live-Pipeline Test Strategy

Every test in `tests/dnd35e/m243_feats_al_parity.test.ts` will drive **real live pipelines** (`applyCharacterCreationToPlayer`, `applyLevelUpToActor`, `processEquipItemIntent`, `resolveActorSavingThrow`, `executeCombatStrikeExchange`, `resolveDnD35eRangedAttack`, `executeDnD35eCombatManeuverAction`, `executeDnD35eResourcePoolAbility`, `resolveDnD35ePendingReactionPrompt`, `executeDnD35eChargeAction`, `processDnD35eDamage`, `computeItemConstructionCost`):

1. **Heritage, Foe & School Save Projection:** Character created with `celestial_heritage`, `arcane_defense:evocation`, `favored_magic_foe`, `blood_calls_to_blood`, `infernal_sorcerer_heritage`, `infernal_sorcerer_resistance` -> verifies exact conditional bonuses, `2` acid/cold resistance (`1×` 2 infernal feats), and zero double-counting.
2. **Natural Armor Stacking:** PC with `armor_skin` (taken twice) + `draconic_skin` + `deformity_skin` (taken twice) + equipped `amulet_of_natural_armor_1` -> DAG AC reflects full sum.
3. **Class Skills & Builder:** L1 Fighter with `guerrilla_scout` allocates Listen/Spot at 1 pt/rank cleanly; level-up persists `grantedClassSkills`.
4. **Blade Meditation & Ironheart Aura:** Martial initiator with `blade_meditation:iron_heart` + `ironheart_aura`: Balance gets `+2`, Iron Heart strike deals `+1` damage / `+1` DC, adjacent ally gains `+2 morale` save bonus ONLY while initiator is in an Iron Heart stance (`WeakMap` signature invalidates on stance toggle!).
5. **Combat Maneuvers + Shield Bash + Unarmed + AoO + Ranged:**
   - `improved_combat_reflexes` executes >`1+Dex` AoOs in one round cleanly.
   - `improved_disarm` / `improved_sunder` / `improved_trip` / `improved_feint` / `improved_overrun` / `awesome_blow` route through `resolveManeuverRuleOverrides`.
   - `far_shot` extends range increments (`1.5×` bow, `2.0×` javelin); `deflect_arrows` deflects first arrow/round while second arrow attacks normally.
   - `improved_shield_bash` retains shield AC after bashing, whereas bashing without it suppresses shield AC until next turn.
   - Unarmed strike without `improved_unarmed_strike` inflicts `nonlethalDamage` (PHB p. 139 RAW); with `improved_unarmed_strike` deals lethal HP loss.
6. **SLA Feats, Item Creation, Luck & Exalted Pools, Essentia & Crit Riders:**
   - `communicator` & `gift_of_the_spider_queen` appear in `collectActorSpellLikeAbilities` and cast with daily budget decrement.
   - `healers_luck` rerolls healing spell; `favored_of_the_companions` & `knight_of_stars` grant exalted luck arm bonus (`+1`).
   - **`good_karma` (3 modes verified):** (i) default ON (`auto_trigger`) redirects hit on adjacent ally onto reactor using original roll vs reactor's AC and `1.5×` damage; (ii) `auto_pause_prompt` raises `state.pendingReactionPrompt` and executes/declines cleanly through `resolveDnD35ePendingReactionPrompt`; (iii) `enabled: false` (`Off`) leaves ally targeted normally; also verifies out-of-reach attacker cannot be intercepted.
   - `bonus_essentia` grants `+1` essentia to Fighter vs `+2` to Incarnate/Totemist; `cobalt_charge` fires during active charge; `cobalt_power` fires under Power Attack + buffs bull rush/overrun/sunder.
   - `devastating_critical:greatsword` triggers Fort save-or-die on confirmed crit (respecting undead immunity).
   - `dire_charge` executes full attack after first-round charge; `hover` avoids fly stall; `flyby_attack` performs move-standard-move while airborne.
   - All 6 PHB item creation feats compute valid crafting costs via `computeItemConstructionCost`.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

- **P1 — WeakMap Stance Invalidation on `ironheart_aura` (`dnd35e_passive_aura_helper.ts`):** Compute conditional-aura `active:boolean` from `projectDnD35ActorSemanticTags` inside `computePassiveAuraSourcesCacheSignature` (keyed on `state.components`, which changes on stance toggle) so adjacent ally DAGs invalidate cleanly without recursion.
- **P2 — Zero Double-Counting in `saving_throw_resolver.ts`:** `evaluateDnD35eEntityDAG` evaluates save modifiers with `{ selfTags }` only; therefore `computeMarginalConditionalSaveBonus` computes `withTags({ selfTags, effectTags, targetTags }) - baseline({ selfTags })` through `resolveTypedModifiers` so stacking caps stay exact.
- **P3 — Infinite Retaliation Loop Guard with `improved_combat_reflexes`:** Enforce a deterministic per-exchange AoO recursion depth guard (`MAX_CHAINED_AOO_DEPTH`) alongside `unlimitedAoO` so two `improved_combat_reflexes` actors cannot ping-pong infinitely.
- **P4 — `nonlethal` Damage Routing Fix + Existing Test Audit (`dnd35e_damage_processor.ts` & `combat_exchange_roll_phase.ts`):** Audit every unarmed combat test in `tests/dnd35e/` when enabling PHB nonlethal default so no unintended test regressions occur, and verify `m236_foundation_taxonomy_domains_deities.test.ts:136` remains `0`/`0` vs immune undead.
- **P5 — `.dependency-cruiser.cjs` Acyclicity (`lint:arch`):** Moving `DISCIPLINE_*` maps into leaf `constants/martial_disciplines.constants.ts` preserves zero cycles between `combat/initiator.ts` and `effect_bundle.ts`.
- **P6 — `good_karma` Modal Continuation Parity:** When `good_karma` pauses via `auto_pause_prompt`, `PendingReactionDeferredContext` must preserve whether the deferred strike is melee or ranged (plus attacker/original defender/reactor IDs) so accepting executes the redirected attack at `1.5×` damage and declining replays the original un-redirected attack with `skipOffTurnReactions: true` (preventing double-prompting!).

---

### Phase 2 Planning Checklist (`AGENTS.md` §1)
- [x] **Re-Evaluate Generalizations Against Concrete Design (§1)**
- [x] **SPOC & Reuse Table with Step 1 SPOC First + Old-Brain Eviction (§2)**
- [x] **Declarative Purity & Canonical Schema Audit (§3)**
- [x] **Cascading Effects & Dependency Check (§5)**
- [x] **Authentic Live-Pipeline Test Strategy (§6)**
- [x] **Task-Specific Planning Considerations P1–P6 (§7)**
- [x] **Open Decisions D1–D5 Resolved by User (§0)**
- [ ] **Final User approval of revised plan to begin Phase 3 coding**
