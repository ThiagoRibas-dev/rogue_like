# Milestone 245 — Phase 2 Implementation Plan: Skills, Skill Tricks & Alternate Subsystems Parity

**Status:** Phase 2 Draft — Awaiting User Approval (Gate 2)  
**Inputs:** Confirmed `/docs/research_notes.md` + User Gate 1 decisions (`Q1: Yes`, `Q2: Yes — maximize generality & reuse`, `Q3: Check MILESTONES.md & author missing stances`, `Q4: Yes`).

---

## 0. Scope Confirmation (Including Q3 Check Against `docs/MILESTONES.md`)

- **Confirmed from `docs/MILESTONES.md`:** There is **no** separate future milestone for authoring Tome of Battle maneuvers/stances (Milestones 246–252 cover Spells, Items, Campaigns, and the Permanent Parity Gate; M253+ covers Taxonomy-Branching Refactors).
- **Q3 Recommendation & Concrete Scope:** Full Tome of Battle has ~190 maneuvers across Levels 1–9, which would bloat a parity-audit milestone. Instead, to achieve **100% Level 1 Stance Parity across all 9 ToB disciplines** (unblocking M244's `white_raven_defense` & `song_of_the_white_raven` AND giving Crusader, Swordsage, and Warblade full Level 1 stance coverage across every discipline), this plan authors all **5 missing Level 1 stances** across the 4 disciplines that currently have 0 stances:
  1. `maneuvers/leading_the_charge.json` (White Raven, Stance 1, ToB p. 91) — 60 ft ally aura adding Initiator Level to melee charge damage.
  2. `maneuvers/bolstering_voice.json` (White Raven, Stance 1, ToB p. 90) — 60 ft ally aura granting `+2` morale bonus on Will saves (`+4` vs. fear).
  3. `maneuvers/stance_of_clarity.json` (Diamond Mind, Stance 1, ToB p. 66) — `+2` insight AC vs. designated opponent, `-2` AC vs. all other foes.
  4. `maneuvers/step_of_the_wind.json` (Setting Sun, Stance 1, ToB p. 74) — ignore difficult terrain movement penalties + `+2` attack & `+4` bull rush/trip against foes on difficult terrain.
  5. `maneuvers/hunters_sense.json` (Tiger Claw, Stance 1, ToB p. 88) — grants Scent (`sense_range:scent: 30`).
  *(If you also want a larger catalog expansion of L1–L9 ToB strikes/boosts/counters later, we can track that as a dedicated content-expansion milestone.)*

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Generalized Primitive | Reuse Contract | Explicit Non-Goals | Still Optimal at Code Level? |
| --- | --- | --- | --- |
| **1. `resolveEffectiveEnergyResistance(dndData, dagModifiers?, selfTags?)`** (`invariant_scaling.ts`) | Evaluates base `dndData.energyResistance` + conditional `energy_resistance:<elem>` modifiers from `dagModifiers` (using `matchesEntityTagCondition`) and takes `Math.max` per element (SRD non-stacking rule). | Does not mutate `dndData` or introduce new component storage; does not sum separate resistance sources. | **Yes** — 1 SPOC fixes `flame_s_blessing`, Binder `energy_resistance_5`, and every future buff/feat/item resistance across all 4 combat/environmental callers. |
| **2. Universal `DnD35WeaponStrikeRider` Extensions** (`effect_system.types.ts`, `declarative_strike_riders.ts`, `strike_declarative_rider_apply.ts`) | Reuses the existing strike-rider pipeline (already wired for feats/items/enhancements) by: (a) honoring existing `aligned_damage.weaponCondition`, (b) collecting active stance & `strikeOverlay` riders in `collectAttackerWeaponStrikeRidersAndBypassTags`, (c) adding general `apply_status_bundle` (attacker/defender status + modifiers + tags + temporary DR + optional `excludeSourceActor`), and (d) adding general `opposed_trip_throw` (reusing `resolveSpecialCombatManeuver` + `displaceEntityAlongVector` + `prone`). | Does not create ToB-only status or knockback code paths; maneuvers, feats, items, and monster attacks all share the exact same rider union. | **Yes** — directly satisfies Q2 by extending one existing combat SPOC instead of adding 4 maneuver-specific hacks. |
| **3. General `DnD35PassiveAura` on Stances + `initiator_level` & `skill_ranks` `valueFormula`** (`dnd35e_passive_aura_helper.ts`, `dynamic_formulas.ts`) | Extends existing `collectSourcePassiveAuras` to read active stance `passiveAura` (same `DnD35PassiveAuraSchema` used by class features/feats/items), and adds `initiator_level` & `level_matrix.source: 'skill_ranks'` to `DnD35ModifierValueFormulaSchema`. | Does not build a separate stance-aura system or hardcode `leading_the_charge`/`bolstering_voice`/`flame_s_blessing`. | **Yes** — powers `leading_the_charge`, `bolstering_voice`, and `flame_s_blessing` Tumble ladder cleanly. |
| **4. General `targetSizeLargerThanSelf` Tag Condition** (`src/systems/reaction.system.ts` & `effect_system.types.ts`) | Compares `size:<cat>` ranks between `selfTags` and `targetTags` inside `matchesEntityTagCondition`. | Pure stateless comparison on existing `size:*` tags; zero extra arguments required at call sites. | **Yes** — fixes `stonefoot_stance` for Small/Large initiators and works for any giant-slayer/underfoot feat or item. |
| **5. `ability_damage_healing_per_round` & `ability_drain_healing_per_hour` `StatModifier` Targets** (`dnd35e_lifecycle_adapter.ts`, `aoe_rest.ts` / `rest_recovery.ts`) | Ticks right beside existing `fast_healing` on turn start and natural rest/hourly recovery. | No vestige-ID branching; does not touch Tier 1 Console. | **Yes** — powers Naberius's *Faster Ability Healing* and any future spell/item/template with accelerated ability recovery. |
| **6. Unified `grantedNaturalWeapons` & `rendProfile` Projection** (`pact_magic_dag.ts`, `incarnum.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_combat_adapter.ts`) | Pipes `pactContrib.grantedNaturalWeapons` into existing `buildActorNaturalWeaponLimbs` and `incarnumContrib.rendProfiles` into existing combat rend collector. | Does not introduce a parallel limb or rend builder. | **Yes** — 1-line merge in `dnd35e_dag_adapter.ts` & `dnd35e_combat_adapter.ts`. |
| **7. `spatial_field` Dispatch in `alternate_magic_helpers.ts`** | Spawns `spatial_field` units via existing `applyResolvedSpellEffectsToTarget` / `spell_cast_units.ts` even when targeting an empty tile, once per cast (not once per creature in AoE). | Reuses `FieldComponent` & `spell_cast_units.ts` wholesale; zero duplicate field creation logic. | **Yes** — unlocks `fog_from_the_void` and all future alternate-magic zone spells. |
| **8. `preAttackSkillCheck` & `dualWeaponStrike` on Strike Execution** (`maneuver_system.types.ts`, `maneuver_resolver.ts`, `dnd35e_melee_helpers.ts`, `combat_exchange_roll_phase.ts`) | Reuses `resolveDnD35eSkillBonus` (canonical skill SPOC), `flatFootedAC`, `isTouchAttack`/`dealsNoHpDamage`, and `attackRoutine.strikes` primary+offhand slicing. | No bespoke attack-roll calculator; delegates 100% through `resolveDnD35eMeleeAttack`. | **Yes** — cleanly wires `sapphire_nightmare_blade`, `wolf_fang_strike`, and `mighty_throw`. |

---

## 2. SPOC & Reuse Table (Ordered: Step 1 SPOCs Before Feature Callers)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Effective energy resistance | **Extend** `resolveEffectiveEnergyResistance` (`invariant_scaling.ts`) | `dnd35e_damage_processor.ts`, `combat_exchange_phases.ts`, `retaliation_resolver.ts`, `environmental_exposure.ts` | Prevents DAG-projected resistances (stances, pact augmentations, buffs) from being silently ignored. |
| Weapon strike riders (bonus dice, status/DR buffs, trip+throw) | **Extend** `collectAttackerWeaponStrikeRidersAndBypassTags` (`strike_on_hit_damage.ts`), `evaluateDeclarativeWeaponStrikeRiders` (`declarative_strike_riders.ts`), `applyDeclarativeWeaponStrikeRidersOnHit` (`strike_declarative_rider_apply.ts`) | `combat_exchange_pipeline.ts`, `maneuver_resolver.ts` | Prevents ToB-only damage/buff/throw pipelines; reuses `temporaryDamageReductions`, `resolveSpecialCombatManeuver`, `displaceEntityAlongVector`. |
| Defender-granted attack bonus (`target_grants_attacker_attack_bonus`) | **Extend** `combat_exchange_roll_phase.ts:136` & **Reuse** in `dnd35e_ranged_adapter.ts` (adding `attacker:is_status_source` effect-tag check for ally-only marks) | Melee & Ranged attack resolution | Prevents `vanguard_strike` from failing on ranged allies or leaking ally-only marks to the initiator. |
| Passive proximity auras | **Extend** `collectSourcePassiveAuras` & `computePassiveAuraSourcesCacheSignature` (`dnd35e_passive_aura_helper.ts`) | `dnd35e_dag_adapter.ts` | Eliminates duplicate stance-aura scanning; powers `leading_the_charge` & `bolstering_voice`. |
| Dynamic modifier formulas | **Extend** `resolveDynamicModifierValues` (`dynamic_formulas.ts`) | `dnd35e_dag_adapter.ts`, `dnd35e_passive_aura_helper.ts` | Adds `initiator_level` & `level_matrix.source: 'skill_ranks'` in one SPOC. |
| Turn-start & hourly ability recovery | **Extend** `onTurnStart` (`dnd35e_lifecycle_adapter.ts`) & `rest_recovery.ts` / hourly tick | Turn start & time skip / rest | Mirrors `fast_healing` SPOC; prevents Naberius-specific hooks. |
| Natural weapon limbs & Rend | **Extend** `dnd35e_dag_adapter.ts:1565` & `dnd35e_combat_adapter.ts:335` | `pact_magic_dag.ts`, `incarnum.ts` | Reuses `buildActorNaturalWeaponLimbs` and rend pipeline without duplication. |
| Environmental exposure & damage halving | **Extend** `processActorEnvironmentalTemperatureExposure` (`environmental_exposure.ts`) & `dnd35e_damage_processor.ts` | Ambient heat/cold ticks & `'environmental'`-tagged damage | Replaces broken `adapt_body` magic-damage halving with true environmental adaptation. |
| Suffocation / drowning immunity | **Extend** `isActorImmuneToDrowning` (`dnd35e_ruleset.ts`) | `breath.system.ts` | Honors `immune:suffocation` / `immune:drowning` alongside `trait:no_breathe`. |
| Turn Undead Charisma check | **Extend** `resolveTurnUndeadPool` (`pool_ability_resolver.ts:487`) | Turning pool execution | Passes `effectTags: ['pool_action:turning']` so `knowledge_religion.json`'s modifier fires declaratively. |
| Balance hazard situational tag | **Extend** `resolveEntitySituationalTagContext` (`semantic_tags_context.ts`) | `dnd35e_dag_adapter.ts:1465` | Emits `self:balancing` on slippery/narrow balance-required hazards so `balance.json` 5+ ranks triggers live. |
| Psionic power save & partial duration | **Fix** `executePsionicPower` (`psionics_resolver.ts`) | All 42 psionic powers | Applies `saveModifierBonus`, `partialSaveDurationRounds`, and accurate `damage_mode:nonlethal` tagging. |
| Alternate magic spatial fields & nonlethal | **Extend** `applyDeclarativeMagicEffects` (`alternate_magic_helpers.ts`) | Shadow mysteries, Truename utterances, Pact abilities | Reuses `spell_cast_units.ts` `spatial_field` & `damageMode: 'nonlethal'` on empty or occupied tiles. |
| Parity scanner detection | **Extend** `scripts/audit-content-parity/{ruleset_checks,src_consumer_index}.ts` | `bun scripts/audit-content-parity.ts` & `scripts/run-validator.ts` | Fixes false positives (`brain_lock`, `microcosm`, `skill_trick:`, `vestige:`) and closes empty-`strikeProfile` blind spot. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| `knowledge_religion` +2 Turn Undead synergy | `if ((skillRanks['knowledge_religion'] ?? 0) >= 5) bonus += 2` in `pool_ability_resolver.ts` | `StatModifier { target: "cha_check", value: 2, type: "untyped", condition: { effectTagsAny: ["pool_action:turning"] } }` in `knowledge_religion.json` | **Yes** |
| `flame_s_blessing` Tumble-scaled Fire Res & Immunity | `if (stanceId === 'flame_s_blessing') ...` | `valueFormula: { kind: "level_matrix", source: "skill_ranks", sourceId: "tumble", valuesByLevel: {...} }` + `conditionalGrantedTags: [{ tags: ["immune:fire"], minSkillRanks: { tumble: 19 } }]` | **Yes** |
| `punishing_stance` +1d6 melee damage | Hardcoding `if (tags.includes('bonus_melee_damage_1d6'))` | Existing `weaponStrikeRiders: [{ kind: "aligned_damage", damageDice: "1d6", damageType: "physical", weaponCondition: { effectTagsNone: ["ranged"] } }]` on `stanceProfile` | **Yes** |
| `leading_the_attack` / `vanguard_strike` / `stone_bones` | Custom ToB-only `onHitAllyMark` & `onHitSelfDr` branches | General `weaponStrikeRiders: [{ kind: "apply_status_bundle", target: "defender"|"attacker", ... }]` reusing `target_grants_attacker_attack_bonus` & `temporaryDamageReductions` | **Yes** |
| `mighty_throw` touch attack + trip + 10 ft throw | Bespoke `if (maneuverId === 'mighty_throw')` handler | `strikeProfile: { touchAttackOnly: true, dealsNoHpDamage: true, weaponStrikeRiders: [{ kind: "opposed_trip_throw", checkBonus: 4, allowDexForCheck: true, throwDistanceFt: 10, applyProne: true }] }` | **Yes** |
| `sapphire_nightmare_blade` Concentration check vs AC | Hardcoded Concentration branch in `maneuver_resolver.ts` | `strikeProfile.preAttackSkillCheck: { skillId: "concentration", dcSource: "target_ac", onSuccessFlatFootedForStrike: true, onSuccessExtraDamageDice: "1d6", onFailureAttackPenalty: -2 }` | **Yes** |
| `wolf_fang_strike` two-weapon strike | Hardcoded TWF override in `maneuver_resolver.ts` | `strikeProfile.dualWeaponStrike: { attackPenaltyAll: -2, requireTwoWeapons: true }` | **Yes** |
| `stonefoot_stance` larger foe check | Listing `size:large..colossal` (breaks Small PCs) | `condition: { targetSizeLargerThanSelf: true }` in `matchesEntityTagCondition` | **Yes** |
| `naberius` Faster Ability Healing | `if (hasTag('faster_ability_healing'))` | `StatModifier { target: "ability_damage_healing_per_round", value: 1, type: "untyped" }` & `{ target: "ability_drain_healing_per_hour", value: 1, type: "untyped" }` | **Yes** |
| `amon` Darkvision & Ram Attack | `senses:darkvision:60` tag & bespoke Amon attack code | `StatModifier { target: "sense_range:darkvision", value: 60 }` & `grantedNaturalWeapons: [{ ..., requiresUnsuppressedSign: true }]` | **Yes** |
| `adapt_body` environmental adaptation | Leaving `halvesIncomingMagicOrPsionicDamage: true` | `grantedTags: ["trait:water_breathing", "trait:no_breathe", "trait:environmental_adapted"]` | **Yes** |
| `word_of_nurturing_minor` Fast Healing 3 for 3 rds | Instant `1d6+2` heal unit ignoring duration | Existing `fast_healing` `StatModifier` (`{ target: "fast_healing", value: 3, type: "untyped" }`) via `effectBundle` | **Yes** |
| `fog_from_the_void` obscuring mist | Dead `env:obscuring_mist` tag on targets | Existing `spatial_field` unit (`fieldType: "fog"`, `radiusFt: 20`, `blocksLoS: true`) dispatched by `alternate_magic_helpers.ts` | **Yes** |

*Canonical Field Names & Zero Hot-Loop Zod Parsing:* All new schema fields use canonical names (zero alias drift) and are validated strictly at load/validator boundaries—never `.parse()`d in turn/DAG/combat loops.

---

## 4. Concrete Step-by-Step Implementation Plan

### Step 1 — Protocol Constants, Schemas & Core SPOC Upgrades
1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`**:
   - Add `EnvironmentalAdapted: 'trait:environmental_adapted'` to `DND35E_TRAIT_TAG` (automatically included in `VALID_DND35E_TRAIT_TAGS`).
   - Add `PoolActionTurning: 'pool_action:turning'` and `AttackerIsStatusSource: 'attacker:is_status_source'` to `DND35E_COMBAT_EFFECT_TAG` / `DND35E_POOL_TAG`.
   - Add `AbilityDamageHealingPerRound: 'ability_damage_healing_per_round'` and `AbilityDrainHealingPerHour: 'ability_drain_healing_per_hour'` to `DND35E_STAT_TARGET`.
   - Add `SelfBalancing: 'self:balancing'` constant if absent.
2. **`src/systems/reaction.system.ts`**:
   - Add optional `readonly targetSizeLargerThanSelf?: boolean | undefined` to `EntityTagCondition` and evaluate it in `matchesEntityTagCondition` using a local static size-order map (`fine: 0 .. colossal: 8`) on `size:*` tags present in `selfTags` and `targetTags`.
3. **`src/rulesets/dnd35e/types/system/effect_system.types.ts` & `src/rulesets/dnd35e/types/dnd35e.types.ts`**:
   - Add `targetSizeLargerThanSelf: z.boolean().optional()` to `DnD35ModifierTagConditionSchema` (and `DnD35ModifierTagCondition`).
   - Extend `DnD35ModifierValueFormulaSchema`:
     - Add `'skill_ranks'` to `level_matrix.source` enum.
     - Add `{ kind: z.literal('initiator_level'), multiplier: z.number().default(1), flatOffset: z.number().default(0), min: z.number().optional(), maxCap: z.number().optional() }`.
   - Extend `DnD35WeaponStrikeRiderSchema` with two general kinds:
     - `apply_status_bundle`: `{ kind: 'apply_status_bundle', id, target: 'defender' | 'attacker', statusId, displayName, durationRounds, polarity: 'buff' | 'debuff', modifiers, grantedTags, damageReduction?, excludeSourceActorFromTargetGrants?, attackerCondition?, targetCondition?, weaponCondition? }`.
     - `opposed_trip_throw`: `{ kind: 'opposed_trip_throw', id, checkBonus: number, allowDexForCheck: boolean, throwDistanceFt: number, applyProne: boolean, provokesAoO: boolean, weaponCondition? }`.
   - Mirror `initiator_level` & `'skill_ranks'` in `StatModifierValueFormula` (`dnd35e.types.ts`) and add optional `excludeSourceEntityId?: EntityId` on `StatModifier` (or encode `sourceEntityId` so `target_grants_attacker_attack_bonus` skips the initiator when `excludeSourceActorFromTargetGrants` is set!).
4. **`src/rulesets/dnd35e/modifiers/dynamic_formulas.ts`**:
   - Handle `formula.source === 'skill_ranks'` in `level_matrix` (`dndData.skillRanks[formula.sourceId] ?? 0` with largest matching threshold `<= ranks` or direct lookup—let's support exact key lookup with fallback to highest defined key `<= ranks` so explicit matrices stay clean!).
   - Handle `case 'initiator_level':` calling `computeActorInitiatorLevel(dndData, sysContent)`.
   - Export/update `resolveDynamicModifierValues` exhaustively (`assertNever`).
5. **`src/rulesets/dnd35e/combat/invariant_scaling.ts` + 4 Callers**:
   - Upgrade `resolveEffectiveEnergyResistance(dndData, dagModifiers?, selfTags?)`:
     ```ts
     export function resolveEffectiveEnergyResistance(
       dndData: DnD35EntityData,
       dagModifiers?: ReadonlyArray<StatModifier>,
       selfTags?: ReadonlyArray<string>
     ): Readonly<Record<string, number>>
     ```
     Scans both `dndData.statModifiers` and `dagModifiers` (deduping or scanning `dagModifiers ?? dndData.statModifiers`), evaluates `mod.condition` via `matchesEntityTagCondition(mod.condition, undefined, undefined, selfTags)` when present, respects `suppressedBundleIds`, and merges via `Math.max(merged[elem] ?? 0, mod.value)`.
   - Pass `defenderDag.statModifiers, defenderDag.selfTags` from `dnd35e_damage_processor.ts`, `combat_exchange_phases.ts`, `retaliation_resolver.ts`, and `environmental_exposure.ts`.

### Step 2 — Subsystem Schemas & Runtime Resolvers (Maneuvers, Incarnum, Pact, Psionics, Alternate Magic, Skills)
1. **`src/rulesets/dnd35e/types/system/maneuver_system.types.ts`**:
   - Extend `DnD35ManeuverStrikeProfileSchema`:
     - `touchAttackOnly: z.boolean().default(false)`
     - `dealsNoHpDamage: z.boolean().default(false)`
     - `weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([])`
     - `preAttackSkillCheck: z.object({ skillId: z.string(), dcSource: z.enum(['target_ac', 'fixed']), fixedDc: z.number().int().optional(), onSuccessFlatFootedForStrike: z.boolean().default(false), onSuccessExtraDamageDice: z.string().optional(), onFailureAttackPenalty: z.number().int().default(0) }).optional()`
     - `dualWeaponStrike: z.object({ attackPenaltyAll: z.number().int().default(-2), requireTwoWeapons: z.boolean().default(true) }).optional()`
   - Extend `DnD35ManeuverStanceProfileSchema`:
     - `weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([])`
     - `passiveAura: DnD35PassiveAuraSchema.optional()`
     - `conditionalGrantedTags: z.array(z.object({ tags: z.array(z.string()).min(1), minSkillRanks: z.record(z.string(), z.number().int().nonnegative()).optional(), condition: DnD35ModifierTagConditionSchema.optional() })).default([])`
2. **Weapon Strike Rider Pipeline (`declarative_strike_riders.ts`, `strike_declarative_rider_apply.ts`, `strike_on_hit_damage.ts`)**:
   - In `declarative_strike_riders.ts`:
     - Enforce `rider.weaponCondition` inside `case 'aligned_damage':`!
     - Handle `case 'apply_status_bundle':` (check `weaponCondition`/`attackerCondition`/`targetCondition`, emit `appliedStatusBundles` entry).
     - Handle `case 'opposed_trip_throw':` (emit `tripThrows` entry for execution in `strike_declarative_rider_apply.ts` where `GameState`, `PositionComponent`, `resolveSpecialCombatManeuver`, and `displaceEntityAlongVector` live!).
   - In `strike_declarative_rider_apply.ts`:
     - Apply `appliedStatusBundles`: writes `statModifiers` (with `sourcePath`, optional `excludeSourceEntityId: attackerId` if `excludeSourceActorFromTargetGrants`), `temporaryDamageReductions` (if `damageReduction` present), and `applyStatusEffect` (storing `grantedTags` and `sourcePath` so expiration auto-revokes both modifiers & DR!).
     - Execute `tripThrows`: computes attacker Str (or max(Str, Dex) if `allowDexForCheck`) + `checkBonus` + size modifier vs. defender max(Str, Dex) + size + stability via `resolveSpecialCombatManeuver({ maneuver: 'trip', bypassesTouchAttack: true, ... })`; on success, pushes defender up to `throwDistanceFt` via `displaceEntityAlongVector` and adds `'prone'` condition!
   - In `strike_on_hit_damage.ts`:
     - Update `collectAttackerWeaponStrikeRidersAndBypassTags` to also collect `weaponStrikeRiders` from the attacker's active martial stance (`resolveActiveMartialStanceDefinition`) and from `strikeOverlay?.weaponStrikeRiders`!
3. **Maneuver & Combat Pipeline Integration (`maneuver_resolver.ts`, `strike_on_hit_effects.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_melee_helpers.ts`, `combat_exchange_pipeline.ts`, `combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_passive_aura_helper.ts`)**:
   - In `maneuver_resolver.ts`:
     - Validate `dualWeaponStrike.requireTwoWeapons` (check attacker has both primary & offhand strikes in `attackerEval.attackRoutine.strikes`) before expending the maneuver card!
     - If `strikeProfile.preAttackSkillCheck` is defined: roll skill check via `resolveDnD35eSkillBonus` + `rollD20('skill', ...)` against target full AC (`defenderEval.dagResult.acBreakdown.fullAC`); pass resolved `targetFlatFootedForStrike`, `extraDamageDice`, or `attackBonusOffset` on `StrikeManeuverOverlay` (and support `forcedPreAttackSkillRoll?: number` in `ManeuverInitiationOptions` for deterministic testing!).
     - Forward `touchAttackOnly`, `dealsNoHpDamage`, `weaponStrikeRiders`, `dualWeaponStrike` on `StrikeManeuverOverlay` / `resolveDnD35eMeleeAttack` options.
   - In `dnd35e_melee_helpers.ts`:
     - Support `dualWeaponStrike` option: slice `[firstPrimaryStrike, firstOffhandStrike]` from `attackerEval.attackRoutine.strikes` and adjust each strike's `attackBonus` by `dualWeaponStrike.attackPenaltyAll`.
     - If `strikeOverlay?.touchAttackOnly` or `strikeOverlay?.dealsNoHpDamage`, apply `isTouchAttack: true` / `dealsNoHpDamage: true` onto the strike profile.
   - In `combat_exchange_roll_phase.ts` & `dnd35e_ranged_adapter.ts`:
     - Support `targetFlatFootedForStrike` (uses `defenderEval.dagResult.acBreakdown.flatFootedAC`!).
     - Filter `target_grants_attacker_attack_bonus` modifiers to exclude any modifier where `m.excludeSourceEntityId === attackerId` (so `leading_the_attack` & `vanguard_strike` grant `+4` to allies, not the initiator, per ToB RAW!).
     - Add `target_grants_attacker_attack_bonus` resolution to `dnd35e_ranged_adapter.ts` as well (so `vanguard_strike` works for ranged allies per ToB p. 61!).
   - In `dnd35e_dag_adapter.ts` & `dnd35e_passive_aura_helper.ts`:
     - Project `activeStanceDef.stanceProfile.conditionalGrantedTags` when `minSkillRanks` / `condition` are met (enabling `flame_s_blessing` Tumble 19+ `immune:fire`!).
     - Include `activeStanceDef.stanceProfile.passiveAura` in `collectSourcePassiveAuras` & `computePassiveAuraSourcesCacheSignature` (make sure the WeakMap cache key in `collectSourcePassiveAuras` tracks active stance ID so switching stances immediately updates auras!).
     - Ensure `dnd35e_dag_adapter.ts` attaches `temporaryDamageReductions` and `status-effect.system` expiration cleans up `temporaryDamageReductions` by `sourcePath` (verify existing cleanup in `dnd35e_lifecycle_adapter.ts` / `status_expiry`).
4. **Incarnum & Pact Magic Projection (`incarnum_system.types.ts`, `incarnum.ts`, `pact_magic_system.types.ts`, `pact_magic_dag.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_lifecycle_adapter.ts`, `aoe_rest.ts`)**:
   - `incarnum_system.types.ts`: Add optional `rendProfile: DnD35RendProfileSchema.optional()` to `DnD35SoulmeldChakraBindEffectSchema`.
   - `incarnum.ts`: Return `rendProfiles: ReadonlyArray<DnD35RendProfile>` on `ActorIncarnumDAGContributions`; collect from bound chakra effects.
   - `dnd35e_combat_adapter.ts:335`: Merge `incarnumContrib.rendProfiles` when resolving actor rend triggers!
   - `pact_magic_system.types.ts`: Add optional `grantedNaturalWeapons: z.array(NaturalWeaponDescriptorSchema.extend({ requiresUnsuppressedSign: z.boolean().default(false) })).default([])` on `DnD35VestigeDefinitionSchema`.
   - `pact_magic_dag.ts`:
     - Preserve `m.condition` and `m.effectTags` when materializing vestige `modifiers`.
     - Return `grantedNaturalWeapons` (filtering out entries with `requiresUnsuppressedSign: true` when `bound.suppressedSign === true`).
   - `dnd35e_dag_adapter.ts:1571`: Pass `[...incarnumContrib.grantedNaturalWeapons, ...pactContrib.grantedNaturalWeapons]` into `buildActorNaturalWeaponLimbs`.
   - `dnd35e_lifecycle_adapter.ts:452`: Right after `fast_healing`, resolve `ability_damage_healing_per_round` `StatModifier`; if `> 0` and actor has any `abilityDamage > 0`, heal up to that amount from each damaged ability (logging message, syncing DAG/vitality).
   - Hourly/rest recovery (`dnd35e_lifecycle_adapter.ts` hourly hook / `aoe_rest.ts`): resolve `ability_drain_healing_per_hour` `StatModifier`; if `> 0`, heal up to `rate * hoursElapsed` of `abilityDrain` per ability.
5. **Psionics, Environmental Adaptation, Drowning & Skills (`psionics_system.types.ts`, `psionics_resolver.ts`, `environmental_exposure.ts`, `dnd35e_damage_processor.ts`, `dnd35e_ruleset.ts`, `pool_ability_resolver.ts`, `semantic_tags_context.ts`)**:
   - `psionics_system.types.ts`: Add `partialSaveDurationRounds: z.number().int().positive().optional()` to `DnD35PsionicPowerSchema`.
   - `psionics_resolver.ts`:
     - Line 728: Add `+ (power.saveModifierBonus ?? 0)` to `saveModifier`!
     - Line 712: Fix `damage_mode:nonlethal` check to `scaled.damageDiceCount === 0 && power.damageDice === undefined`.
     - Lines 741–775: When `saveRes.success && power.saveEffect === 'partial' && power.partialSaveDurationRounds !== undefined`, use `power.partialSaveDurationRounds` instead of `effDurationRounds` for applied debuffs/statuses!
   - `environmental_exposure.ts` & `dnd35e_damage_processor.ts`:
     - In `environmental_exposure.ts`: skip ambient extreme temperature exposure damage/fatigue when `selfTags.includes(DND35E_TRAIT_TAG.EnvironmentalAdapted)`.
     - In `dnd35e_damage_processor.ts`: halve incoming damage instances tagged `'environmental'` when defender has `DND35E_TRAIT_TAG.EnvironmentalAdapted`.
   - `dnd35e_ruleset.ts:isActorImmuneToDrowning`: also return `true` when `hasActorImmunity(dndData.immunities ?? [], mergedTags, 'suffocation')` or `'drowning'`.
   - `pool_ability_resolver.ts:487`: Pass `effectTags: [DND35E_POOL_TAG.PoolActionTurning]` (`'pool_action:turning'`) when resolving `cha_check` modifiers in `resolveTurnUndeadPool`.
   - `semantic_tags_context.ts`: Detect when an actor stands on a slippery/narrow balance-required field (`field.slipperyBalanceDc !== undefined`) or balance floor hazard and emit `'self:balancing'` in situational tags.
6. **Alternate Magic Spatial Fields & Nonlethal (`alternate_magic_helpers.ts`)**:
   - Partition `params.units` into `fieldUnits` (`u.type === 'spatial_field'`) and `targetUnits` (all others).
   - If `fieldUnits.length > 0`, dispatch `fieldUnits` ONCE at `params.targetPos` (even if `targets.length === 0`, using `targetId: params.casterId`) and increment `hitCount`.
   - Dispatch `targetUnits` & `effectBundle` across `targets` as before (if `targets.length === 0 && fieldUnits.length === 0`, return `"No Target"`).
   - Verify `spell_cast_units.ts` / `spell_cast_effects.ts` routes `damageMode: 'nonlethal'` and `saveEffect: 'partial'` cleanly for `arrow_of_dusk` & `life_fades`!

---

### Step 3 — Tier 3 JSON Content Parity Edits (All 8 Registries + 5 New Level 1 Stances)

1. **`skills/` & `skill_tricks/`:**
   - `skills/balance.json`: Remove dead `ruleOverrides: [{ ruleKey: "retain_dex_to_ac_while_balancing", ... }]` (keep canonical `grantedTags: ["trait:balance_uncanny_flat_footed"]`).
   - `skills/knowledge_religion.json`: Replace dead `skill_ranks_5plus:knowledge_religion` tag with `modifiers: [{ id: "knowledge_religion_turning_synergy", target: "cha_check", value: 2, type: "untyped", condition: { effectTagsAny: ["pool_action:turning"] } }]`.
   - `skills/search.json`: Remove non-RAW `"knowledge_nature"` from `synergyFromSkills`.
2. **`psionic_powers/`:**
   - `psionic_powers/adapt_body.json`: Remove `"halvesIncomingMagicOrPsionicDamage": true`; replace dead tags `breath:water`, `breath:vacuum`, `environmental:adapted` with `["trait:water_breathing", "trait:no_breathe", "trait:environmental_adapted"]`.
   - `psionic_powers/breathless.json`: Replace `immunity:suffocation`, `immunity:inhaled_poison` with `["trait:no_breathe", "immune:suffocation", "immune:inhaled_poison"]`.
   - `psionic_powers/inflict_pain.json`: Add `"partialSaveDurationRounds": 1`.
   - `psionic_powers/brain_lock.json`: Add XPH augmentation (`ppPerStep: 2, saveDcBonusPerStep: 1`).
3. **`maneuvers/` (8 Existing Fixes + 5 New Level 1 Stances + `system_content_files.ts` manifest):**
   - `flame_s_blessing.json`: Use `level_matrix` (`source: "skill_ranks"`, `sourceId: "tumble"`: `4..8 → 5`, `9..13 → 10`, `14..18 → 20`, `19+ → 20`) + `conditionalGrantedTags: [{ tags: ["immune:fire"], minSkillRanks: { tumble: 19 } }]`.
   - `punishing_stance.json`: Remove dead `"bonus_melee_damage_1d6"` tag; add `weaponStrikeRiders: [{ kind: "aligned_damage", id: "punishing_stance_melee_1d6", requiredTargetTagsAny: [], damageDice: "1d6", damageType: "physical", weaponCondition: { effectTagsNone: ["ranged"] } }]`.
   - `leading_the_attack.json`: Add `strikeProfile.weaponStrikeRiders`: `apply_status_bundle` (`target: "defender"`, `durationRounds: 1`, `excludeSourceActorFromTargetGrants: true`, `modifiers: [{ id: "leading_the_attack_ally_atk", target: "target_grants_attacker_attack_bonus", value: 4, type: "morale" }]`).
   - `vanguard_strike.json`: Add `strikeProfile.weaponStrikeRiders`: `apply_status_bundle` (`target: "defender"`, `durationRounds: 1`, `excludeSourceActorFromTargetGrants: true`, `modifiers: [{ id: "vanguard_strike_ally_atk", target: "target_grants_attacker_attack_bonus", value: 4, type: "untyped" }]`).
   - `stone_bones.json`: Add `strikeProfile.weaponStrikeRiders`: `apply_status_bundle` (`target: "attacker"`, `durationRounds: 1`, `damageReduction: { amount: 5, bypassTags: ["adamantine"] }`).
   - `mighty_throw.json`: Set `touchAttackOnly: true`, `dealsNoHpDamage: true`, `weaponStrikeRiders: [{ kind: "opposed_trip_throw", id: "mighty_throw_trip", checkBonus: 4, allowDexForCheck: true, throwDistanceFt: 10, applyProne: true, provokesAoO: false }]`.
   - `sapphire_nightmare_blade.json`: Replace unconditional `extraDamageDice` + post-hit `flat_footed` with `preAttackSkillCheck: { skillId: "concentration", dcSource: "target_ac", onSuccessFlatFootedForStrike: true, onSuccessExtraDamageDice: "1d6", onFailureAttackPenalty: -2 }`.
   - `wolf_fang_strike.json`: Replace `extraDamageDice: "1d6"` with `dualWeaponStrike: { attackPenaltyAll: -2, requireTwoWeapons: true }`.
   - `stonefoot_stance.json`: Add `{ id: "stonefoot_str_checks", target: "str_check", value: 2, type: "untyped" }` and update larger-foe AC modifier condition to `{ targetSizeLargerThanSelf: true }`.
   - **5 New Level 1 Stances** (registered in `src/rulesets/dnd35e/system_content_files.ts`):
     - `leading_the_charge.json` (White Raven, Stance 1): `passiveAura` 60 ft allies granting `damage` `valueFormula: { kind: "initiator_level" }` when `selfTagsAny: ["stance:charge"]`.
     - `bolstering_voice.json` (White Raven, Stance 1): `passiveAura` 60 ft allies granting `+2` morale `save_will` and `+4` morale `save_will` with `effectTagsAny: ["fear"]`.
     - `stance_of_clarity.json` (Diamond Mind, Stance 1): `+2` insight AC (`condition: { designatedOpponent: true }`) and `-2` untyped AC (`condition: { designatedOpponent: false }`).
     - `step_of_the_wind.json` (Setting Sun, Stance 1): `ruleOverrides` ignore difficult terrain (`ignore_difficult_terrain`) + `+2` untyped `attack` and `+4` untyped `bull_rush`/`trip` when `targetTagsAny: ["terrain:difficult"]`.
     - `hunters_sense.json` (Tiger Claw, Stance 1): `modifiers: [{ id: "hunters_sense_scent", target: "sense_range:scent", value: 30, type: "untyped" }]`.
4. **`soulmelds/`:**
   - `girallon_arms.json`: Add `rendProfile: { id: "girallon_arms_rend", requiredHitCount: 2, weaponTagMatch: "natural", baseDice: "1d4", flatBonus: 0, strMultiplier: 1.5 }` to `boundEffectsByChakra.arms`; update `totem` bind to grant 4 claws (1 primary + 3 secondary, or 2 primary + 2 secondary per MoI p. 68).
   - `incarnate_avatar.json`: Scope Lawful `attack` to `effectTagsAny: ["melee"]`, Chaotic `attack` to `effectTagsAny: ["ranged"]`, Evil `damage` to `effectTagsAny: ["melee"]`; wire `boundEffectsByChakra.soul` with alignment-conditional immunity tags (`alignment:good → immune:evil`, `alignment:evil → immune:good`, `alignment:lawful → immune:chaotic`, `alignment:chaotic → immune:lawful`, plus `+1` bonus per essentia matching MoI p. 71).
   - `unicorn_horn.json`: Add `boundEffectsByChakra.brow` (`grantedTags: ["senses:detect_evil"]`, `+2` deflection AC & `+2` resistance saves vs. `targetTagsAny: ["alignment:evil"]`).
   - `blink_shirt.json`: Update `heart` bind `miss_chance` from `20` to `50` (MoI p. 60 *Displacement* 50% miss chance).
5. **`vestiges/` (plus `sourceOrigin: "non_srd"`):**
   - `amon.json`: Replace dead `senses:darkvision:60` with `StatModifier { id: "amon_darkvision", target: "sense_range:darkvision", value: 60, type: "untyped" }`; add `grantedNaturalWeapons: [{ id: "amon_ram_attack", name: "Ram Attack", slot: "gore", damageDice: "1d6", damageType: "bludgeoning", isPrimary: true, count: 1, critRange: 20, critMultiplier: 2, requiresUnsuppressedSign: true }]` (+ `+1d8` charge damage rider or modifier when charging with ram attack!); align `sourceOrigin: "non_srd"`.
   - `naberius.json`: Replace dead `"faster_ability_healing"` tag with `StatModifier`s `{ target: "ability_damage_healing_per_round", value: 1 }` and `{ target: "ability_drain_healing_per_hour", value: 1 }`; canonicalize `"skill:diplomacy"` / `"skill:bluff"`; add `ruleOverrides: [{ id: "naberius_silver_tongue_take10", ruleKey: "allow_take_10_under_stress", value: true, condition: { effectTagsAny: ["skill:diplomacy", "skill:bluff"] } }]`; fix `persuasive_words` prose/effect parity (`+2` Will saves + `+2` Diplomacy/Bluff or keep Cha + Will matching prose); align `sourceOrigin: "non_srd"`.
6. **`shadow_mysteries/` & `truename_utterances/` (plus `sourceOrigin: "non_srd"`):**
   - `shadow_mysteries/arrow_of_dusk.json`: Set `damageMode: "nonlethal"`, `damageType: "untyped"` (ToM p. 142: `2d4` nonlethal ray, ×3 crit), `sourceOrigin: "non_srd"`.
   - `shadow_mysteries/life_fades.json`: Set `damageMode: "nonlethal"`, `damageType: "untyped"` + add `status` unit applying `fatigued` (`saveEffect: "negates"` on the fatigue unit while damage is Fort half, matching Fort partial RAW!), `sourceOrigin: "non_srd"`.
   - `shadow_mysteries/steel_shadows.json`: Align `sourceOrigin: "non_srd"`.
   - `truename_utterances/fortify_armour.json`: Replace `+2 ac` with `{ id: "fortify_armour_light", target: "fortification", value: 25, type: "untyped" }` (and update description to Light Fortification 25% per ToM p. 253); `sourceOrigin: "non_srd"`.
   - `truename_utterances/fog_from_the_void.json`: Replace dead `env:obscuring_mist` tag with `spellEffectUnits: [{ unitId: "fog_from_the_void_field", targetRole: "primary_target", type: "spatial_field", fieldType: "fog", radiusFt: 20, anchorToCaster: false, blocksLoS: true, blocksLoE: false, suppressedTags: [] }]`; `sourceOrigin: "non_srd"`.
   - `truename_utterances/word_of_nurturing_minor.json`: Replace instant `1d6+2` normal heal with `effectBundle: { modifiers: [{ id: "word_of_nurturing_minor_fh", target: "fast_healing", value: 3, type: "untyped" }] }` (duration `3 rounds` → Fast Healing 3 for 3 rounds per ToM p. 251!); `sourceOrigin: "non_srd"`.

### Step 4 — Parity Scanner & Baseline Refresh
- **`scripts/audit-content-parity/src_consumer_index.ts`**: Add `'skill_trick:'` and `'vestige:'` to `OPEN_DYNAMIC_TAG_PREFIXES`.
- **`scripts/audit-content-parity/ruleset_checks.ts`**:
  - Add `'appliesStatusId'`, `'baseHealDiceCount'`, `'planarTransit'` to `hasGeneralBackingMechanics` `directKeys`.
  - Tighten `strikeProfile` check: only treat `strikeProfile` as backing mechanics when at least one active effect field is populated (`extraDamageDice`, `bypassesAllDrAndHardness === true`, `onHitTargetStatus`, `onHitHeal`, `weaponStrikeRiders.length > 0`, `preAttackSkillCheck`, `dualWeaponStrike`).
- Re-run `bun scripts/audit-content-parity.ts` and verify **0** M245 findings across all 134 M245 files (129 existing + 5 new Level 1 stances), then regenerate `docs/dnd35e/content_parity_baseline.json`.

### Step 5 — Authentic Live-Pipeline Test Suite (`tests/dnd35e/m245_skills_subsystems_parity.test.ts`)
Exercise real character creation / level-up / equip / live resolver pipelines (zero synthetic shortcut blobs):
1. **Skills & Skill Tricks:**
   - Cleric with 5+ ranks in `knowledge_religion` rolls Turn Undead via `resolveTurnUndeadPool` → receives `+2` synergy bonus (4 ranks receives `+0`).
   - Actor on slippery balance hazard (`self:balancing`) with 5+ ranks in `balance` retains Dex to AC (`!isFlatFooted`), while <5 ranks loses Dex.
   - `search.json` does not receive synergy from `knowledge_nature`; `collector_of_stories` activates & consumes per-encounter pool on Monster Lore.
2. **Psionics:**
   - `adapt_body` prevents drowning/environmental heat exposure and halves `'environmental'` damage, while **NOT** halving hostile combat spell/psionic damage (contrast with `intellect_fortress` which still halves magic/psionic damage!).
   - `breathless` grants drowning/suffocation immunity (`isActorImmuneToDrowning === true`) and inhaled poison immunity.
   - `psychic_crush` adds `+4` to defender's Will save (`saveModifierBonus`).
   - `inflict_pain` applies full duration on failed save and `1` round on successful partial save.
3. **Martial Maneuvers & 5 New Level 1 Stances:**
   - `flame_s_blessing` (Tumble 4 / 9 / 14 / 19) applies Fire Resistance 5 / 10 / 20 / Immunity through live `processDnD35eDamage`!
   - `punishing_stance` applies `-2 AC` AND `+1d6` bonus melee damage through live `resolveDnD35eMeleeAttack` (and NOT on ranged attacks).
   - `leading_the_attack` & `vanguard_strike` mark defender on hit so allies get `+4` morale / untyped attack bonus (including ranged allies for `vanguard_strike`), while the initiator does not self-benefit.
   - `stone_bones` grants `DR 5/adamantine` for 1 round on hit (mitigates non-adamantine hit, bypassed by adamantine, expires after 1 round).
   - `mighty_throw` executes melee touch attack dealing 0 HP damage, wins opposed trip check with `+4` (best of Str/Dex), throws defender 10 ft, and knocks prone.
   - `sapphire_nightmare_blade` succeeds Concentration vs AC (flat-footed AC + `+1d6` damage) vs. fails (`-2` attack, no extra damage).
   - `wolf_fang_strike` executes primary + offhand attacks at `-2` when dual-wielding, and blocks initiation when wielding only 1 weapon.
   - `stonefoot_stance` grants `+2` Str check and `+2` dodge AC for a Small initiator vs. Medium defender (`targetSizeLargerThanSelf`).
   - New Level 1 stances: `leading_the_charge` (allies within 60 ft gain `+IL` charge damage; works with M244 `white_raven_defense`!), `bolstering_voice` (`+2` Will / `+4` vs fear), `stance_of_clarity` (`+2` vs designated opponent, `-2` vs others), `step_of_the_wind`, `hunters_sense` (Scent 30 ft).
4. **Soulmelds & Vestiges:**
   - `girallon_arms` bound to Arms triggers Rend on 2 claw hits; `incarnate_avatar` scopes Lawful/Chaotic/Evil bonuses & Soul bind immunity; `unicorn_horn` Brow bind projects `senses:detect_evil` & vs-evil AC/saves; `blink_shirt` Heart bind grants 50% miss chance.
   - `amon` grants Darkvision 60 ft (`resolveActorEffectiveSensoryProfile`) + Ram Attack natural weapon (suppressed when sign suppressed) + Binder `energy_resistance_5` pact augmentation works in `processDnD35eDamage`!
   - `naberius` heals 1 point of ability damage on turn start via `onTurnStart` (`ability_damage_healing_per_round`) and grants Silver Tongue Take 10 on Diplomacy/Bluff.
5. **Shadow Magic & Truename Utterances:**
   - `arrow_of_dusk` & `life_fades` deal nonlethal damage (`dndData.nonlethalDamage`) and `life_fades` inflicts `fatigued` on failed Fort save (half nonlethal, no fatigue on success).
   - `fortify_armour` grants 25% fortification (`dagResult.fortificationPercent === 25`).
   - `fog_from_the_void` spawns a `FieldComponent` (`fieldType: 'fog'`, `radiusFt: 20`) on an **empty** tile via `executeTruenameUtterance`.
   - `word_of_nurturing_minor` grants Fast Healing 3 for 3 rounds, healing 3 HP per turn start via `onTurnStart`.

### Step 6 — Verification, SSOT & Docs Sync
- Run `./verify.sh` across all 8 stages (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`).
- Update `docs/MILESTONES.md`:
  - Check off Milestone 245 with full summary.
  - Add a dedicated future **Official Content Catalog Parity Milestone** (scheduled after the M252 Permanent Parity Gate / M253+ Taxonomy Refactors) covering full official authoring + missing mechanic building blocks for Tome of Battle maneuvers/stances/boosts/counters, Shadow Mysteries, Truename Utterances, Soulmelds, Vestiges, Psionic Powers, and Spells.
- Update `docs/ssot/ssot_dnd35e.json` (if any new `.ts` files are added) and run `bun scripts/map-codebase.ts` if needed.

---

## 5. Cascading Effects & Dependency Verification
- **Downward Dependency Check (`lint:arch`):**
  - `src/systems/reaction.system.ts` stays 100% Tier 1 Console (only inspects string tags `size:fine..colossal` with zero imports from `src/rulesets/`).
  - `src/rulesets/dnd35e/modifiers/dynamic_formulas.ts` importing `computeActorInitiatorLevel` — **check for circular dependency before wiring!** If `initiator.ts` imports `dynamic_formulas.ts` or `dag_adapter.ts`, compute initiator level from `dndData.tracks` + `sysContent.classes[t.trackId]?.initiatorProfile` via a pure helper in `progression.ts` or `initiator.ts` (confirmed downward: `dynamic_formulas.ts` already imports `progression.ts`).
- **Status Expiration Cleanup for `temporaryDamageReductions`:** Verify `dnd35e_lifecycle_adapter.ts` revokes `temporaryDamageReductions` matching expired `sourcePath` when `stone_bones` expires after 1 round; if not yet wired, add the 3-line filter alongside `revokeModifiersByPathPrefix`.
- **Existing Tests Regression Check:** Verify existing tests for `search.json`, `adapt_body`, `breathless`, `flame_s_blessing`, `sapphire_nightmare_blade`, `wolf_fang_strike`, `amon`, `naberius`, `fortify_armour`, `word_of_nurturing_minor`, `arrow_of_dusk`, `life_fades`, `fog_from_the_void` and update any assertions that tested old broken behavior.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*
1. **Stance WeakMap Cache Invalidation in `dnd35e_passive_aura_helper.ts`:** `collectSourcePassiveAuras` caches per-entity auras keyed by `state.components.get(sourceId)` + `equippedItemRefs`. Because `TacticalDoctrineComponent` lives inside `state.components.get(sourceId)`, switching stances creates a new `entityCompRecord` object reference, automatically invalidating the WeakMap cache! We will still explicitly verify stance switching updates ally auras in our live test.
2. **Circular Import Guard (`dynamic_formulas.ts` ↔ `initiator.ts`):** Before adding `initiator_level` to `dynamic_formulas.ts`, check `initiator.ts`'s imports so `lint:arch` passes with zero cycles.
3. **Nonlethal Damage Routing Through `alternate_magic_helpers.ts` → `spell_cast_effects.ts`:** Verify `DnD35SpellDamageUnitSchema` supports `damageMode: 'nonlethal'` and that `spell_cast_units.ts` tags the `DamageInstance` with `'nonlethal'` / `DND35E_DAMAGE_MODE_TAG.Nonlethal` so `dnd35e_damage_processor.ts` routes damage to `dndData.nonlethalDamage` (not lethal HP).
4. **RTwP vs. Turn-Based Action Economy on `mighty_throw` & `wolf_fang_strike`:** Both consume 1 standard action (already enforced by `executeDnD35eManeuverInitiation` before delegating with `skipActionBudgetCheck: true`); `wolf_fang_strike` must validate dual-wielding **before** expending the TacticalDeck card or consuming the standard action so failed attempts never eat the player's turn!
5. **`excludeSourceActorFromTargetGrants` vs. Self-Marking Edge Case:** Storing `excludeSourceEntityId: attackerId` on the `StatModifier` created by `apply_status_bundle` ensures that if Initiator A strikes Goblin 1 with *Leading the Attack*, Ally B gets `+4` morale vs Goblin 1, while Initiator A gets `+0` — and if Ally C also uses *Leading the Attack* on Goblin 1, each modifier tracks its own `excludeSourceEntityId` cleanly (with typed morale non-stacking handled automatically by `resolveTypedModifiers`).
