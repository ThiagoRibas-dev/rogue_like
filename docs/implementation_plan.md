# Milestone 255 (Phase 67) — Phase 2 Implementation Plan
## Task 255.1b-0: Tome of Battle Reusable Martial & Capability Engine Primitives (`G1–G6`, 5 Unwired Strike Fields, `utility` Type, `move` Action Cost, Per-Maneuver `saveDcAbility`)

> **Phase:** Phase 2 — Implementation Plan Pass (Solution Space & Concrete Schema/Diff Design)
> **Task:** `Task 255.1b-0` in `docs/MILESTONES.md` (prerequisite for Batches `255.1b-1`, `255.1b-2`, `255.1b-3`, and `255.1b-4`)
> **Confirmed Research:** `docs/research_notes.md` (Phase 1 Gate resolved & confirmed by user)
> **Architectural Mandates:** `AGENTS.md` Rules #12–#22, `exactOptionalPropertyTypes: true`, `<= 300 lines` per new module, acyclic `lint:arch`, Unified Capability Invariant (`capability_effect_bridge.ts`), Pre-1.0 Clean Root Fixes (zero legacy fallbacks), zero maneuver/discipline/class-ID branches in `.ts`.

---

## Phase 2 Implementation Plan Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1 — Reuse Contracts & Non-Goals)
- [x] **SPOC & Reuse Table** (§2 — Canonical Owners, Call Sites Routed, Step 1 Prerequisite Schedule)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3 — "New Content Mod" Litmus Test & Zero-Alias Schema Audit)
- [x] **Cascading Effects & Dependency Check** (§4 — File Edit Matrix, `lint:arch` Acyclicity, File-Length Budget)
- [x] **Authentic Live-Pipeline Test Strategy** (§5 — `tests/dnd35e/m255_1b_0_martial_primitives.test.ts`)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§6 — 5 Concrete Edge Cases & Ordering Traps Resolved)
- [x] **Concrete Step-by-Step Implementation Plan & Integration Snippets/Diffs** (§7 — Steps 1–7)

---

## 1. Re-Evaluation of Console-First Composition & Polymorphic Units

Every new mechanic in `255.1b-0` composes onto existing Tier 1 Console primitives (`enterTargetingMode`, `pickLivingTargetAtPosition`, `applyStatusEffect`, `expendTacticalDeckCard`, `displaceEntityStep`, `raisePendingReactionPrompt`, `canUseTriggeredReactionThisRound`) and existing Tier 2 polymorphic registries (`MANEUVER_TYPE_UNITS`, `MARTIAL_COUNTER_UNITS`, `executeUnifiedCapabilityEffects`, `tryExecuteDeclarativeRollReroll`).

| Primitive / Polymorphic Unit | Tier | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| `MANEUVER_TYPE_UNITS` (`stance \| boost \| strike \| counter \| utility`) in `maneuver_type_units.ts` | Tier 2 | Exhaustive `Record<DnD35ManeuverDefinition['maneuverType'], ManeuverTypeUnit>` dispatched via `assertNever`. Adding `'utility'` handles RAW subtype-less maneuvers (*Iron Heart Surge*, *Order Forged from Chaos*, *Shadow Jaunt/Stride/Blink*) without mislabeling them as boosts or strikes. | Does **not** bypass `[Su]` Antimagic gating or deck expenditure; does **not** trigger Swordsage `Dual Boost` or `maneuver_strike_*` mastery bonuses. |
| `resolveManeuverSaveAbilityMod` in `maneuver_initiation_helpers.ts` | Tier 2 | Resolves per-maneuver `saveDcAbility` (`str \| dex \| con \| int \| wis \| cha \| highest_str_dex`), falling back to `resolveMentalSaveAbilityMod` only when omitted. Used identically by AoE strikes, melee-hit `effectUnits`, boosts, utilities, and counters. | Does **not** hardcode discipline-to-ability tables in `.ts` (authored declaratively on each maneuver JSON so custom disciplines can pick any ability!). |
| `executeMeleeStrikeOverlayEffects` in `strike_on_hit_effects.ts` → `capability_effect_bridge.ts` | Tier 2 | On a confirmed melee strike hit, invokes `executeUnifiedCapabilityEffects` for `strikeOverlay.effectUnits` (targeted at `defenderId` or post-hit AoE burst centered on `defenderId`/`attackerId`), honoring per-maneuver `saveDc`, `saveType`, `saveEffect`, and `[Su]` Antimagic checks. | Does **not** duplicate spell effect execution or roll melee weapon damage; never fires on misses. |
| Shared `DnD35ChargeProfile` (`charge_resolver.ts`), `DnD35RendProfile` (`dnd35e_combat_adapter.ts`), `resolveRangedTouchAttackRoll` (`attack_roll.ts`), & thin `maneuver_strike_modes.ts` (`<= 220 lines`) | Tier 2 | Reuses existing `DnD35ChargeProfileSchema` (feats + charge strikes), `DnD35RendProfileSchema` (monsters + Incarnum + boosts), `resolveWhirlwindTargets` (Whirlwind + multi-target strikes), `extra_full_bab_attacks`/`per_weapon_extra_attack`, and a shared ranged-touch roll helper across spells/pools/maneuvers. `maneuver_strike_modes.ts` only orchestrates strike dispatch + Rule #22 `deferredStrikeManeuver` prompt safety. | Does **not** invent a parallel charge, rend, or ranged-touch schema/engine. |
| `DnD35SpellEffectUnit` extensions (`initiative_shift`, `grant_ally_action`, `cleanse_conditions`) in `spell_system.types.ts` + `spell_cast_units.ts` | Tier 2 | Reusable across **all** capabilities (Spells, Psionics, Mysteries, Utterances, Maneuvers) via `executeUnifiedCapabilityEffects`, reusing `grantExtraActionToBudget` (`action_economy.ts`), `removeStatusEffect`, `revokeModifiersByPathPrefix`, and `cureOrTreatDnD35eAfflictions`. | Does **not** hardcode maneuver names or bypass immunities/turn-order bounds. |
| `MARTIAL_COUNTER_UNITS` + `tryExecuteDeclarativeRollReroll` (`roll_intervention.ts`) + `evaluateAllyAttackInterceptReactions` (`immediate_reactions.ts`) | Tier 2 | Extends existing counter kinds declaratively (`flatBonusScalesWithIl`, `evadeMode`, `touchDamageDice`, `allyRangeFt`) and wires `reroll_attack_or_save` directly into `tryExecuteDeclarativeRollReroll` so Luck feats, domains, psionics, and counters share one anti-recursion reroll SPOC. | Does **not** introduce a parallel reroll loop or bypass `validateImmediateOrSwiftAction`. |
| `DnD35EffectBundle.reactiveTriggers` + `stance_reactive_triggers.ts` (`<= 200 lines`) + generalized `retaliation_resolver.ts` + `opportunist_reaction.ts` | Tier 2 | Hosts `reactiveTriggers` on **`DnD35EffectBundleSchema`** (so Feats, Spells, Psionics, Class Features, Stances, and Boosts all share it!), reuses existing `type: 'retaliation_rider'` `DnD35SpellEffectUnit` (zero duplicate stance schema!), and routes `on_hit_allies_free_attack` through existing `resolveOpportunistFollowups` (`opportunist_reaction.ts`). | Does **not** create a maneuver-only retaliation/rend/ally-attack silo or an arbitrary scripting DSL. |

---

## 2. SPOC & Reuse Table

Step 1 schedules all schema, constant, and leaf SPOC additions **before** feature callers so no duplicate logic is ever written.

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Maneuver save DC ability resolution | **Create** `resolveManeuverSaveAbilityMod` in `maneuver_initiation_helpers.ts` | `maneuver_strike_unit.ts`, `maneuver_strike_modes.ts`, `maneuver_type_units.ts`, `strike_on_hit_effects.ts` | Eliminates hardcoded `resolveMentalSaveAbilityMod` bias on Str/Dex physical strikes |
| Melee-hit secondary effects & post-hit AoE bursts (`G1`) | **Reuse** `executeUnifiedCapabilityEffects` (`capability_effect_bridge.ts`) from `strike_on_hit_effects.ts` | `combat_exchange_pipeline.ts` → `applyStrikeWeaponAndManeuverOnHitEffects` | Prevents parallel condition/ability-harm/energy-drain/save-or-die/healing/swap code in melee strikes |
| Charge Strikes (`G2`) | **Reuse & Extend** `DnD35ChargeProfileSchema` + `executeDnD35eChargeAction` (`charge_resolver.ts`) | Feats (*Dire Charge*, *Powerful Charge*) + all 11 ToB Charge Strikes via `maneuver_strike_modes.ts` | Eliminates bespoke `chargeStrike` schema and duplicate charge path/displacement/AoO code |
| Multi-hit Rend (`G6`) | **Reuse & Extend** `DnD35RendProfileSchema` + Rend block in `dnd35e_combat_adapter.ts` | Monsters (*Troll*), Incarnum (*Girallon Arms*), Feats, and *Girallon Windmill Flesh Rip* boost | Eliminates bespoke `rend_on_multi_hit` trigger and duplicate Rend damage loop |
| Multi-target & Extra-attack routines (`G2`) | **Reuse** `resolveWhirlwindTargets` (`cleave_whirlwind.ts`) + `extra_full_bab_attacks` / `per_weapon_extra_attack` + **Extend** `prepareMeleeAttackCombatantsAndBudget` (`dnd35e_melee_helpers.ts`) for `full_attack` / `double_full_attack` | `maneuver_strike_modes.ts`, `dnd35e_combat_adapter.ts` | Reuses existing extra-attack stacking engine; adds only genuinely new `double_full_attack` & `iterative_avalanche` |
| Ranged touch attack roll (`G2`) | **Create shared SPOC** `resolveRangedTouchAttackRoll` in `attack_roll.ts` | `maneuver_strike_modes.ts` + reusable by `spell_cast_resolver.ts` / `pool_units_combat.ts` | Prevents diverging ranged-touch `attackBonus - strMod + dexMod` vs `touchAC` math |
| Weapon damage overrides (`convertsAllWeaponDamageType`, `noStrengthBonus`, `damageMultiplier`, `skillReplacesDamage`, `woundedTargetBonusDice`, `exploding_max_damage_dice`) | **Extend** `combat_exchange_roll_phase.ts`, `strike_on_hit_damage.ts`, `attack_roll.ts` | Single melee strike damage pipeline (`executeCombatStrikeExchange`) | Prevents diverging strike math outside `resolveAttackRoll` & `applyOnHitDamageAndDeclarativeRiders` |
| Targeted Utility / Boost / Ranged Touch targeting (`G2`, `G3`) | **Reuse** Tier 1 `enterTargetingMode` & `pickLivingTargetAtPosition` (`targeting_primitives.ts`) via `martialManeuverHandler` (`ability_handlers_combat.ts`) | All non-personal boosts, utility maneuvers, ranged touch strikes, and AoE maneuvers | Reuses single Console targeting UX across all 9 disciplines |
| Move-action, extra-action grant & free-counter economy (`G3`, `G5`) | **Reuse** `capability_action_economy.ts` (`'move'` ready) + `grantExtraActionToBudget` (`action_economy.ts`, used by *Belt of Battle*) + **Extend** `validateImmediateOrSwiftAction` (`reaction_orchestrator.ts`) | `spell_cast_units.ts`, `maneuver_type_units.ts`, `maneuver_counter_units.ts`, `ability_handlers_combat.ts` | Zero parallel action budget math; honors *Stance of Alacrity* cleanly |
| Attack & save reroll Counters (`G4`) | **Extend** `tryExecuteDeclarativeRollReroll` (`roll_intervention.ts`) to inspect armed `reroll_attack_or_save` counters | `saving_throw_resolver.ts` (saves) & `strike_shared_phases.ts` (attacks) | One single-reroll anti-recursion SPOC across Luck feats, domains, psionics, and counters |
| Ally-window martial Counters (`G4`) | **Extend** `evaluateAllyAttackInterceptReactions` (`immediate_reactions.ts`) for adjacent allies' armed `allyRangeFt` counters | `strike_shared_phases.ts` → `runAllyAttackInterceptPhase` | Reuses existing ally intercept & deferred prompt pipeline |
| Retaliation riders (`G5`) | **Reuse** existing `DnD35SpellEffectUnit` `type: 'retaliation_rider'` + **Extend** `retaliation_resolver.ts` to query `resolveActiveMartialStanceDefinitions` + `resolveActiveStatusCapabilitySource` | `applyPostStrikeRetaliationPhase` (`combat_exchange_roll_phase.ts`) | Eliminates `sys.spells`-only silo AND zero new schema fields on `stanceProfile` |
| On-hit ally free attacks (`G6`) | **Reuse & Extend** `resolveOpportunistFollowups` (`opportunist_reaction.ts`) with attacker-granted `on_hit_allies_free_attack` triggers | `combat_exchange_pipeline.ts` (Rogue *Opportunist* + *Flanking Maneuver* + *Swarming Assault*) | Reuses single ally-scan, hostility, reach, and `isOpportunistReaction` anti-recursion SPOC |
| Reactive combat triggers (`G5`, `G6`) | **Attach** `reactiveTriggers` to **`DnD35EffectBundleSchema`** + **Create** focused dispatcher `stance_reactive_triggers.ts` (`<= 200 lines`) | Feats, Spells, Psionics, Class Features, Stances, Boosts, and Strikes via `combat_exchange_roll_phase.ts` & `combat_exchange_pipeline.ts` | Prevents maneuver-only trigger silos and scattering checks across combat files |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Imperative Shortcut | Chosen Generic / Polymorphic Unit / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Per-discipline save DC ability (*Earthstrike Quake* Str vs *Hatchling's Flame* Wis vs *Devoted Spirit* Cha) | `if (discipline === 'stone_dragon') return strMod` | Canonical optional `saveDcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha', 'highest_str_dex'])` on `DnD35ManeuverDefinitionSchema` | **Yes** (0 `.ts` edits) |
| Subtype-less ToB maneuvers (*Iron Heart Surge*, *Shadow Jaunt/Stride/Blink*, *Order Forged from Chaos*) | Mislabeling as `maneuverType: 'boost'` with `if (id === 'iron_heart_surge')` | 5th polymorphic unit `'utility'` in `MANEUVER_TYPE_UNITS` + `utilityProfile` (`targetScope`, `rangeFt`, `duration`) + `actionCost: 'move'` | **Yes** (0 `.ts` edits) |
| Physical/elemental damage conversions & unwired strike flags | Special-casing *Burning Brand* or *Mountain Hammer* | Wire all 5 canonical fields on `DnD35ManeuverStrikeProfileSchema` (`aoeExcludeAllyTags`, `rangedTouchAttack`, `convertsAllWeaponDamageType`, `bypassDamageReductionTypes`, `noStrengthBonus`) | **Yes** (0 `.ts` edits) |
| Charge strikes, multi-hit rend, extra attacks & special strike routines | Bespoke `chargeStrike` / `rend_on_multi_hit` / `extra_main_hand_attack` or `if (maneuverId === ...)` | Reuse & extend **`DnD35ChargeProfileSchema`**, **`DnD35RendProfileSchema`**, `extra_full_bab_attacks` / `per_weapon_extra_attack`, plus declarative `strikeProfile` fields (`attackRoutineMode`, `multiTargetMode`, `extraFlatDamage`, `damageMultiplier`, `skillReplacesDamage`, `woundedTargetBonusDice`, `preAttackSkillCheck.dcMode`, `postHitAoe`) | **Yes** (0 `.ts` edits) |
| Counter scaling, approach teleport, touch riposte, reroll, ally shield | `if (maneuverId === 'diamond_defense')` or `if (maneuverId === 'leaping_flame')` | Declarative `counterProfile` fields: `flatBonusScalesWithIl`, `evadeMode`, `touchDamageDice`, `touchDamageType`, `rerollRollKind`, `rerollResolutionMode`, `allyRangeFt`, `allyAcBonusMode` | **Yes** (0 `.ts` edits) |
| Reactive stances, feats, spells & boosts (*Holocaust Cloak*, *Thicket of Blades*, *Press the Advantage*, *Stance of Alacrity*, *Aura of Chaos*, *Aura of Perfect Order*, *Immortal Fortitude*, *Blood in the Water*, *Pearl of Black Doubt*, *Shifting Defense*, *Fountain of Blood*, *Flanking Maneuver*) | Checking active stance/boost IDs or maneuver-only schemas | Canonical `DND35E_RULE_KEY` overrides (6 reusable keys) + existing `type: 'retaliation_rider'` `DnD35SpellEffectUnit` + **`DnD35EffectBundleSchema.reactiveTriggers`** (shared across feats, spells, psionics, stances, boosts!) | **Yes** (0 `.ts` edits) |

**Canonical Schema & Hot-Loop Hygiene Check:**
- Zero alias sprawl and zero duplicate schemas — Charge, Rend, Retaliation, Action Grants, Rerolls, Ally Intercepts, and Opportunist Followups ALL extend their existing cross-system SPOCs.
- Zero uncached Zod `.parse()` in turn/combat/DAG loops — all schemas remain validated at load time only (`src/core/loader.ts`).
- `exactOptionalPropertyTypes: true` — every optional field emitted via conditional spread `...(x !== undefined ? { x } : {})`.

---

## 4. Cascading Effects & Acyclic Dependency Check (`lint:arch`)

### File-Length & Module Structure Plan (`<= 300 lines` for new files)
| File | Action | Purpose & Est. Delta | Acyclic Direction (`lint:arch`) |
| --- | --- | --- | --- |
| `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` | Extend | Add 6 canonical `DND35E_RULE_KEY` entries + reactive status prefix constants (`+20 lines`) | Pure leaf constants |
| `src/rulesets/dnd35e/types/system/spell_system.types.ts` | Extend | Add 3 reusable `DnD35SpellEffectUnit` variants: `initiative_shift`, `grant_ally_action`, `cleanse_conditions` (`+35 lines`) | Pure Zod types |
| `src/rulesets/dnd35e/types/system/effect_system.types.ts` | Extend | Extend `DnD35ChargeProfileSchema` (`grantsFullAttack`, `noAoO`, `flyDuringCharge`, `ignoreDifficultTerrain`, `bullRushOnHit`), extend `DnD35RendProfileSchema` (optional `requiredNaturalWeaponId`, `extraDicePerAdditionalHit`, `maxExtraHits`), add `DnD35ReactiveCombatTriggerSchema` on **`DnD35EffectBundleSchema`** (`+70 lines`) | Pure Zod types |
| `src/rulesets/dnd35e/types/system/maneuver_system.types.ts` | Extend | Add `maneuverType: 'utility'`, `actionCost: 'move'`, `saveDcAbility`, `rangeFt`, `utilityProfile`, `stanceProfile.effectBundle`, `strikeProfile.chargeProfile` (reusing `DnD35ChargeProfileSchema`), and `G1–G4` fields (`+80 lines`, ~300 total) | Pure Zod types |
| `src/rulesets/dnd35e/combat/maneuver_initiation_helpers.ts` | Extend | Add `resolveManeuverSaveAbilityMod`, `resolveManeuverRangeFt`, `ManeuverInitiationOptions` additions (`+35 lines`, ~165 total) | Leaf helper |
| `src/rulesets/dnd35e/combat/maneuver_strike_modes.ts` | **Create** | Thin strike mode orchestrator (`executeChargeStrike` → `executeDnD35eChargeAction`, `executeMultiTargetStrike` → `resolveWhirlwindTargets`, `executeRangedTouchStrike` → `resolveRangedTouchAttackRoll`, `executeAvalancheStrike`) (`~210 lines`) | `combat → cartridge/dnd35e_combat_adapter`, `charge_resolver`, `cleave_whirlwind`, `capability_effect_bridge` |
| `src/rulesets/dnd35e/combat/stance_reactive_triggers.ts` | **Create** | Polymorphic `REACTIVE_COMBAT_TRIGGER_UNITS` (`on_crit_stacking_bonus`, `on_miss_vs_self_stacking_ac`, `on_miss_vs_self_free_step`, `on_drop_foe_free_aoo`, `on_drop_foe_effect`, `on_hit_allies_free_step`) + `collectActorReactiveCombatTriggers` reading `EffectBundle`, active stances, active statuses, and `strikeOverlay` (`~200 lines`) | `combat → systems`, `maneuver_stance_helpers`, `capability_effect_bridge` (acyclic leaf) |
| `src/rulesets/dnd35e/magic/spell_cast_units.ts` | Extend | Wire `initiative_shift`, `grant_ally_action` (reusing `grantExtraActionToBudget`), `cleanse_conditions` (reusing `removeStatusEffect` + `revokeModifiersByPathPrefix` + `cureOrTreatDnD35eAfflictions`) (`+80 lines`) | Already handles all `DnD35SpellEffectUnit` variants |
| `src/rulesets/dnd35e/combat/maneuver_strike_unit.ts` | Extend | Wire `aoeExcludeAllyTags`, `bypassDamageReductionTypes`, `saveDcAbility`, delegate Charge/Multi-Target/Ranged-Touch/Avalanche to `maneuver_strike_modes.ts`, forward new `StrikeManeuverOverlay` fields (`+45 lines`) | Same existing edges |
| `src/rulesets/dnd35e/combat/maneuver_type_units.ts` | Extend | Add 5th unit `utility` to `MANEUVER_TYPE_UNITS` + `assertNever` dispatch; support `targetScope` (`self \| ally \| allies_in_radius \| tile`) & `rangeFt` on boosts & utilities (`+65 lines`) | Same existing edges |
| `src/rulesets/dnd35e/combat/strike_on_hit_effects.ts` | Extend | Extend `StrikeManeuverOverlay` with `effectUnits`, `saveDc`, `saveType`, `saveEffect`, `postHitAoe`, `convertsAllWeaponDamageType`, `noStrengthBonus`, `damageMultiplier`, `skillReplacesDamage`, `woundedTargetBonusDice`, `reactiveTriggers`, `classification`; invoke `executeUnifiedCapabilityEffects` on confirmed melee hits (`+75 lines`) | Imports `capability_effect_bridge.ts` (acyclic!) |
| `src/rulesets/dnd35e/combat/strike_on_hit_damage.ts` | Extend | Honor `convertsAllWeaponDamageType`, `noStrengthBonus`, `skillReplacesDamage`, `woundedTargetBonusDice`, `exploding_max_damage_dice` (`+55 lines`) | Same existing edges |
| `src/rulesets/dnd35e/combat/opportunist_reaction.ts` | Extend | Extend `resolveOpportunistFollowups` to also process attacker's `on_hit_allies_free_attack` reactive triggers (reusing the exact same ally scan, reach, hostility, and `isOpportunistReaction` anti-recursion guard!) (`+35 lines`) | Same existing edges |
| `src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts` & `combat_exchange_roll_phase.ts` | Extend | Combine `strikeOverlay.damageMultiplier` into `strikeDmgMult`; pass `noStrengthBonus` & `take_eleven_once_per_round` into `resolveAttackRoll`; call `stance_reactive_triggers.ts` on miss/crit/hit/drop (`+45 lines`) | Same existing edges |
| `src/rulesets/dnd35e/combat/attack_roll.ts` | Extend | Add shared `resolveRangedTouchAttackRoll` SPOC + optional `take11OnAttackRoll?: boolean` & `explodingMaxDamageDice?: boolean` (`+45 lines`) | Pure math leaf |
| `src/rulesets/dnd35e/combat/charge_resolver.ts` | Extend | Accept optional `chargeProfileOverride?: DnD35ChargeProfile`, `strikeOverlay`, `deferredStrikeManeuver`, `skipFullRoundBudgetCommit` on `executeDnD35eChargeAction`; honor `grantsFullAttack`, `noAoO`, `flyDuringCharge`, `ignoreDifficultTerrain`, `bullRushOnHit` for BOTH feats and charge strikes (`+45 lines`) | Same existing edges |
| `src/rulesets/dnd35e/cartridge/dnd35e_melee_helpers.ts` & `dnd35e_combat_adapter.ts` | Extend | Add `attackRoutineMode?: 'single' \| 'dual_weapon' \| 'full_attack' \| 'double_full_attack'`; extend existing `DnD35RendProfile` loop in `dnd35e_combat_adapter.ts` to also support weapon-agnostic hits, `extraDicePerAdditionalHit`, active capability statuses, and active stances (`+45 lines`) | Same existing edges |
| `src/rulesets/dnd35e/combat/maneuver_counter_registry.ts` & `maneuver_counter_units.ts` | Extend | Wire `flatBonusScalesWithIl`, `evadeMode: 'adjacent_to_attacker'`, `touchDamageDice`/`touchDamageType` on `counter_melee_strike`, `free_counter_once_per_round` waiver in `validateImmediateOrSwiftAction` (`reaction_orchestrator.ts`) (`+55 lines`) | Same existing edges |
| `src/rulesets/dnd35e/combat/roll_intervention.ts` | Extend | In `tryExecuteDeclarativeRollReroll`, check armed `reroll_attack_or_save` martial counters (`TacticalDoctrine` + `TacticalDeck` + `validateImmediateOrSwiftAction`) (`+55 lines`) | Leaf import of `maneuver_counter_context.ts` + `maneuver_stance_helpers.ts` |
| `src/rulesets/dnd35e/combat/immediate_reactions.ts` & `magic/pending_reaction_resolver.ts` | Extend | Support ally-window martial counters (`allyRangeFt`, `allyAcBonusMode`) in `evaluateAllyAttackInterceptReactions` and propagate `defenseAcFloor` / `attackNegated` cleanly (`+45 lines`) | Same existing edges |
| `src/rulesets/dnd35e/combat/retaliation_resolver.ts` | Extend | Generalize `collectDirectSpellRetaliationRiders` → `collectDirectCapabilityRetaliationRiders` reading existing `type === 'retaliation_rider'` `effectUnits` from `resolveActiveMartialStanceDefinitions` + `resolveActiveStatusCapabilitySource` (with `[Su]` Antimagic gating) (`+40 lines`) | Imports `maneuver_stance_helpers.ts` & `capability_status_source.ts` |
| `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`, `action_economy.ts`, `combat/lethal_interception.ts` | Extend | Wire `five_foot_step_provokes_aoo`, `extra_five_foot_step_per_round`, and `lethal_save_survive_at_1hp` (alongside existing `DefensiveRollInterception` & `lethal_stabilize_intercept`) (`+65 lines` total) | Same existing edges |
| `src/rulesets/dnd35e/cartridge/ability_handlers_combat.ts` & `ui/dnd35e_ui_hotbar.ts` | Extend | Support targeting for `maneuverType: 'utility'`, `rangedTouchAttack`, `chargeProfile`, `targetScope: 'ally' \| 'tile'`, and `actionCost: 'move'` (`+45 lines`) | Same existing edges |

**Cascading Verification:**
- **Upstream:** `initiator.ts` (`maneuverType !== 'stance'`) and `character_builder.ts` (`maneuverType !== 'stance'`) automatically accept `'utility'` as a non-stance maneuver with zero edits! `dnd35e_ui_hotbar.ts` already maps `ACTION_COST_LABELS['move']`!
- **Downstream:** `PendingReactionDeferredContext` (`game-state.types.ts`) needs `'move'` added to `deferredStrikeManeuver.actionCost` union (`'standard' | 'full_round' | 'swift' | 'immediate' | 'move'`) if it narrows on `DnD35ManeuverDefinition['actionCost']`.
- **Lateral:** Update `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_*.md` in Phase 4 for the 2 new files (`maneuver_strike_modes.ts`, `stance_reactive_triggers.ts`). Existing `28` maneuvers remain 100% backward-compatible with zero breaking schema changes.

---

## 5. Authentic Live-Pipeline Test Strategy

Create **`tests/dnd35e/m255_1b_0_martial_primitives.test.ts`** using real `applyCharacterCreationToPlayer`, chronological `applyLevelUpToActor`, real weapon/shield equipment (`equipItem`), real deck granting, and live execution (`executeDnD35eManeuverInitiation`, `resolveDnD35eMeleeAttack`, `resolveActorSavingThrow`, `processDnD35eDamage`, `resolveDnD35ePendingReactionPrompt`) — **zero synthetic `DnD35EntityData` shortcut blobs**:

1. **5 Unwired Strike Fields + Per-Maneuver `saveDcAbility`:**
   - Verify `aoeExcludeAllyTags` spares an ally inside an AoE cone while damaging a hostile using Str-based `saveDcAbility: 'str'`.
   - Verify `convertsAllWeaponDamageType: 'fire'`, `noStrengthBonus: true`, and `bypassDamageReductionTypes: ['adamantine']` through live melee resolution.
   - Verify `rangedTouchAttack: true` resolves against target Touch AC at `rangeFt: 60` and applies `effectUnits`.
2. **G1 — Melee-Hit `effectUnits` & Post-Hit AoE Burst:**
   - Verify a melee strike with `effectUnits` (`condition` + `ability_harm` + `postHitAoe`) applies save-gated secondary effects ONLY on hit (and skips them on miss), honoring `saveDcAbility` and `[Su]` Antimagic suppression.
3. **G2 — Charge Strike (`DnD35ChargeProfile`), Multi-Target Strike, Double Full Attack, Skill-Replaces-Damage & Wounded Bonus:**
   - Verify a strike using shared `chargeProfile` with `grantsFullAttack: true` + `noAoO: true` moves via `executeDnD35eChargeAction`, delivers full attack without provoking AoO, and preserves Rule #22 deferred reaction prompt safety (card & budget NOT spent when defender prompts!).
   - Verify `multiTargetMode: 'all_in_reach'` strikes multiple adjacent enemies cleanly; `attackRoutineMode: 'double_full_attack'` doubles strikes; `skillReplacesDamage` substitutes Concentration roll for weapon damage; `woundedTargetBonusDice` scales by target HP threshold.
4. **G3 — `maneuverType: 'utility'`, `actionCost: 'move'`, and 3 Reusable `DnD35SpellEffectUnit`s:**
   - Verify `'utility'` maneuver with `actionCost: 'move'` expends a Move action + card, does NOT consume Swordsage `Dual Boost`, and executes `planar_transit` (tile teleport), `cleanse_conditions` (*Iron Heart Surge* condition/status purge), `grant_ally_action` (adds action to ally budget via `grantExtraActionToBudget`), and `initiative_shift` (boosts initiative).
5. **G4 — Counter Unit Completions (`IL scaling`, `adjacent_to_attacker`, `touchDamageDice`, `reroll_attack_or_save`, `allyRangeFt`):**
   - Verify `flatBonusScalesWithIl: true` adds Initiator Level to save bonus; `evadeMode: 'adjacent_to_attacker'` teleports adjacent to a ranged/distant attacker; `counter_melee_strike` with `touchDamageDice` resolves melee touch fire counter; armed `reroll_attack_or_save` fires via `tryExecuteDeclarativeRollReroll` on both a failed attack (+2 bonus) and a failed save (single-reroll guard holds); ally-window counter (`allyRangeFt: 5`, `allyAcBonusMode: 'shield_plus_flat'`) boosts an adjacent ally's AC floor against an incoming melee strike.
6. **G5 — Generalized `retaliation_resolver.ts` & Reactive Triggers (`DnD35EffectBundle.reactiveTriggers`) + `RuleOverride`s:**
   - Verify `[Su]` retaliation stance authoring existing `effectUnits: [{ type: 'retaliation_rider', ... }]` deals fire damage to melee attackers via `applyPostStrikeRetaliationPhase` AND is suppressed inside an Antimagic Field!
   - Verify `five_foot_step_provokes_aoo` (*Thicket of Blades*), `extra_five_foot_step_per_round` (*Press the Advantage*), `free_counter_once_per_round` (*Stance of Alacrity*), `exploding_max_damage_dice` (*Aura of Chaos*), `take_eleven_once_per_round` (*Aura of Perfect Order*), `lethal_save_survive_at_1hp` (*Immortal Fortitude*), `on_crit_stacking_bonus` (*Blood in the Water*), `on_miss_vs_self_stacking_ac` (*Pearl of Black Doubt*), and `on_miss_vs_self_free_step` (*Shifting Defense*).
7. **G6 — On-Drop, On-Hit Ally Coordination (`opportunist_reaction.ts`) & Shared `DnD35RendProfile`:**
   - Verify `on_drop_foe_effect` triggers AoE fear/buff when a foe drops, `on_hit_allies_free_attack` (routed through `resolveOpportunistFollowups`) / `on_hit_allies_free_step` coordinate adjacent allies on hit, and shared `DnD35RendProfile` (via `effectBundle.rendProfile`) deals scaling rend damage when `>= 2` weapon strikes hit the same target in one turn.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Rule #22 Deferred Reaction Prompt Safety on Charge Strikes & Multi-Target Strikes (Ordering Trap):**
   - *Risk:* In `charge_resolver.ts`, `executeDnD35eChargeAction` currently mutates `actionBudget` and applies `'charging'` before calling `resolveDnD35eMeleeAttack`. If a defender raises an `auto_pause_prompt` during a Charge Strike, `resolveDnD35eMeleeAttack` returns `{ deferred: true }`. If the card were already expended or `executeDnD35eChargeAction` didn't propagate `deferred: true`, the player would lose their card or replay the movement twice!
   - *Resolution:* Return `readonly deferred?: boolean` from `executeDnD35eChargeAction`. When called from `executeChargeStrike`, pass `deferredStrikeManeuver` with `skipChargeMovementOnReplay: true` (so on prompt resolution, replay executes the melee attack at the post-charge position rather than re-running the charge displacement, and commits card + action budget ONLY when `!res.deferred`). For Multi-Target Strikes, pass `deferredStrikeManeuver` on target #1 so a prompt on the first foe defers cleanly before expending card/budget.
2. **Per-Maneuver `saveDcAbility` Backward Compatibility with All 28 Existing Maneuvers:**
   - *Risk:* Existing tests for `hatchlings_flame` (*Desert Wind*, Wis) or `255.1a` tests expect `resolveMentalSaveAbilityMod(actorEval)` when `saveDcAbility` is omitted.
   - *Resolution:* Make `saveDcAbility` optional on `DnD35ManeuverDefinitionSchema`. `resolveManeuverSaveAbilityMod(actorEval, maneuverDef.saveDcAbility)` uses explicit `saveDcAbility` when present (`'highest_str_dex'` returns `Math.max(mods.str, mods.dex)` for *Setting Sun*!), and falls back cleanly to `resolveMentalSaveAbilityMod(actorEval)` when omitted.
3. **Antimagic Suppression Consistency for `[Su]` Retaliation Stances & Reactive Triggers:**
   - *Risk:* If `retaliation_resolver.ts` or `stance_reactive_triggers.ts` read `TacticalDoctrine.activeStanceGroups` directly without Antimagic checks, `[Su]` stances like *Holocaust Cloak* or *Rising Phoenix* would fire inside an Antimagic Field.
   - *Resolution:* Both `retaliation_resolver.ts` and `stance_reactive_triggers.ts` MUST read active stances exclusively through `resolveActiveMartialStanceDefinitions(state, actorId, sysContent)` (which enforces `isOriginSuppressedByAntimagic`) and active buffs through `resolveActiveStatusCapabilitySource` + `getCapabilityUnit(capSrc.classification).isSuppressedInAntimagic(inAntimagic)`.
4. **Anti-Recursion Guards on Reactive Combat Triggers (`on_hit_allies_free_attack`, `on_drop_foe_free_aoo`, `on_miss_vs_self_free_step`):**
   - *Risk:* An ally's free attack granted by `on_hit_allies_free_attack` (*Flanking Maneuver* / *Swarming Assault*) or a free AoO from `on_drop_foe_free_aoo` (*Prey on the Weak*) could recursively re-trigger reactive followups or exceed 1/round limits.
   - *Resolution:* Pass `isReactiveFollowup: true` (reusing the same guard pattern as `isOpportunistReaction` in `combat_exchange_pipeline.ts:515`) so reactive followup strikes never re-trigger reactive triggers, and gate 1/round triggers (`free_counter_once_per_round`, `take_eleven_once_per_round`, `on_drop_foe_free_aoo`) via Tier 1 `canUseTriggeredReactionThisRound` / `incrementTriggeredReactionUse` (`stance.system.ts`).
5. **Deterministic Exploding Dice Cap (`exploding_max_damage_dice` — *Aura of Chaos*):**
   - *Risk:* An uncapped exploding-dice loop (`if roll === sides, roll again`) could loop excessively under degenerate mock RNG or huge dice pools.
   - *Resolution:* Cap cascading explosions per die at `MAX_EXPLODING_DIE_REROLLS = 10` (named constant) and roll exclusively through `src/core/rng.ts` (`evaluateDiceExpression` / `rng.getUniform()`), preserving 100% seed determinism.

---

## 7. Concrete Step-by-Step Implementation Plan & Integration Snippets

### Step 1 — Canonical Constants, Reusable Effect Units & Maneuver Schemas
**Files:** `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`, `src/rulesets/dnd35e/types/system/spell_system.types.ts`, `src/rulesets/dnd35e/types/system/effect_system.types.ts`, `src/rulesets/dnd35e/types/system/maneuver_system.types.ts`, `src/types/game-state.types.ts`

1. **`protocol_keys.constants.ts`:** Add 6 canonical `DND35E_RULE_KEY` entries:
```ts
  FiveFootStepProvokesAoo: 'five_foot_step_provokes_aoo',
  ExtraFiveFootStepPerRound: 'extra_five_foot_step_per_round',
  FreeCounterOncePerRound: 'free_counter_once_per_round',
  ExplodingMaxDamageDice: 'exploding_max_damage_dice',
  TakeElevenOncePerRound: 'take_eleven_once_per_round',
  LethalSaveSurviveAt1Hp: 'lethal_save_survive_at_1hp',
```
And in `DND35E_MANEUVER_KEY`:
```ts
  FreeCounterReactionKey: 'stance_free_counter',
  TakeElevenReactionKey: 'stance_take_eleven',
  ReactiveStackPrefix: 'maneuver_stack:',
```

2. **`spell_system.types.ts`:** Add 3 reusable `DnD35SpellEffectUnit` discriminated union variants (usable by Spells, Psionics, Mysteries, Utterances, and Maneuvers):
```ts
  z.object({
    type: z.literal('initiative_shift'),
    unitId: z.string(),
    bonus: z.number().int().optional(),
    setToCasterInitiativeMinusOne: z.boolean().default(false),
    grantImmediateTurnRefresh: z.boolean().default(false),
    condition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    type: z.literal('grant_ally_action'),
    unitId: z.string(),
    actionKind: z.enum(['move', 'standard', 'full_round', 'five_foot_step']),
    excludeSelf: z.boolean().default(true),
    condition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    type: z.literal('cleanse_conditions'),
    unitId: z.string(),
    maxCount: z.number().int().positive().default(1),
    includeConditions: z.boolean().default(true),
    includeDebuffStatuses: z.boolean().default(true),
    excludeInstantaneousOrPermanent: z.boolean().default(true),
    condition: DnD35ModifierTagConditionSchema.optional()
  }),
```

3. **`effect_system.types.ts`:**
   - Extend **`DnD35ChargeProfileSchema`** (already shared by feats & `EffectBundle`): add optional `grantsFullAttack?: boolean`, `noAoO?: boolean`, `flyDuringCharge?: boolean`, `ignoreDifficultTerrain?: boolean`, `bullRushOnHit?: boolean`.
   - Extend **`DnD35RendProfileSchema`** (already shared by monsters, Incarnum & `EffectBundle`): make `requiredNaturalWeaponId` optional (when omitted, counts any melee hits in the routine!), add optional `extraDicePerAdditionalHit?: string` and `maxExtraHits?: number`.
   - Add canonical **`DnD35ReactiveCombatTriggerSchema`** and attach `reactiveTriggers: z.array(DnD35ReactiveCombatTriggerSchema).default([])` directly on **`DnD35EffectBundleSchema`** (so Feats, Spells, Psionics, Class Features, Stances, and Boosts ALL share one mechanism — note `rend_on_multi_hit` is removed because `DnD35RendProfileSchema` already handles Rend!):
```ts
export const DnD35ReactiveCombatTriggerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('on_crit_stacking_bonus'),
    statusId: z.string(),
    displayName: z.string(),
    attackBonusPerStack: z.number().int().default(1),
    damageBonusPerStack: z.number().int().default(1),
    maxStacks: z.number().int().positive().default(20),
    durationRounds: z.number().int().positive().default(10)
  }),
  z.object({
    kind: z.literal('on_miss_vs_self_stacking_ac'),
    statusId: z.string(),
    displayName: z.string(),
    acBonusPerStack: z.number().int().positive().default(2),
    maxStacks: z.number().int().positive().default(20)
  }),
  z.object({
    kind: z.literal('on_miss_vs_self_free_step'),
    stepFt: z.number().int().positive().default(5),
    provokesAoO: z.boolean().default(false)
  }),
  z.object({
    kind: z.literal('on_drop_foe_free_aoo'),
    maxPerRound: z.number().int().positive().default(1)
  }),
  z.object({
    kind: z.literal('on_drop_foe_effect'),
    aoeRadiusFt: z.number().int().nonnegative().default(30),
    targetScope: z.enum(['self', 'allies', 'enemies']).default('enemies'),
    saveType: DnD35SaveTypeSchema.optional(),
    saveEffect: z.enum(['negates', 'half', 'partial', 'none']).default('negates'),
    effectUnits: z.array(DnD35SpellEffectUnitSchema).default([])
  }),
  z.object({
    kind: z.literal('on_hit_allies_free_attack'),
    maxAllies: z.number().int().positive().default(6),
    requireFlanking: z.boolean().default(false),
    attackBonus: z.number().int().default(0)
  }),
  z.object({
    kind: z.literal('on_hit_allies_free_step'),
    rangeFt: z.number().int().nonnegative().default(30),
    stepFt: z.number().int().positive().default(5)
  })
]);
```

4. **`maneuver_system.types.ts`:**
   - Extend `DnD35ManeuverDefinitionSchema`:
     - `maneuverType: z.enum(['strike', 'boost', 'counter', 'stance', 'utility'])`
     - `actionCost: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate']).default('standard')`
     - `rangeFt: z.number().int().nonnegative().optional()`
     - `saveDcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha', 'highest_str_dex']).optional()`
     - `utilityProfile: DnD35ManeuverUtilityProfileSchema.optional()` (`targetScope: 'self' | 'ally' | 'allies_in_radius' | 'tile'`, `rangeFt`, `duration`, `effectBundle`, `grantedTags`, `statusSummary`)
   - Extend `DnD35ManeuverStrikeProfileSchema` (`G1`, `G2`, `G6`):
     - `extraFlatDamage: z.number().int().optional()`
     - `damageMultiplier: z.number().int().min(1).max(4).optional()`
     - `attackRoutineMode: z.enum(['single', 'dual_weapon', 'full_attack', 'double_full_attack', 'iterative_avalanche']).optional()` *(Extra attacks for *Dancing/Raging Mongoose* & *Flashing Sun* reuse existing `extra_full_bab_attacks` / `per_weapon_extra_attack`!)*
     - `attackPenaltyAll: z.number().int().optional()`
     - `attackBonusAll: z.number().int().optional()`
     - `multiTargetMode: z.enum(['single', 'up_to_two_in_reach', 'all_in_reach']).optional()`
     - `chargeProfile: DnD35ChargeProfileSchema.optional()` *(reuses shared `DnD35ChargeProfileSchema` directly!)*
     - `skillReplacesDamage: z.object({ skillId: z.string(), multiplier: z.number().int().min(1).max(2).default(1) }).optional()`
     - `woundedTargetBonusDice: z.object({ woundedDice: z.string(), belowHalfHpDice: z.string().optional() }).optional()`
     - `preAttackSkillCheck`: extend `dcMode: z.enum(['target_ac', 'fixed']).default('target_ac')`, add `fixedDc?: number`, `onSuccessAttackBonus?: number`, `onSuccessDamageMultiplier?: number`, `onFailureNegatesAttack?: boolean`
     - `postHitAoe: z.object({ shape: z.enum(['burst', 'cone', 'line', 'spread']), radiusFt: z.number().int().positive(), centerOn: z.enum(['target', 'attacker']).default('target'), damageDice: z.string().optional(), damageType: DnD35DamageTypeSchema.optional(), saveType: DnD35SaveTypeSchema.optional(), saveEffect: z.enum(['negates', 'half', 'partial', 'none']).default('half'), excludeAllies: z.boolean().default(false), excludeSelf: z.boolean().default(true) }).optional()`
     - `reactiveTriggers: z.array(DnD35ReactiveCombatTriggerSchema).default([])`
   - Extend `DnD35ManeuverStanceProfileSchema` (`G5`):
     - `effectBundle: DnD35EffectBundleSchema.optional()` *(carries shared `reactiveTriggers`, `rendProfile`, `modifiers`, `ruleOverrides`, etc. — and retaliation stances reuse existing `maneuverDef.effectUnits` `type: 'retaliation_rider'` with ZERO bespoke field on `stanceProfile`!)*
   - Extend `DnD35ManeuverBoostProfileSchema` (`G3`, `G6`):
     - `targetScope: z.enum(['self', 'ally', 'allies_in_radius', 'tile']).default('self')`
     - `rangeFt: z.number().int().nonnegative().optional()` *(boosts already have `effectBundle`, which now carries `reactiveTriggers` and `rendProfile`!)*
   - Extend `DnD35ManeuverCounterProfileSchema` (`G4`):
     - `flatBonusScalesWithIl: z.boolean().default(false)`
     - `evadeMode: z.enum(['away_from_attacker', 'adjacent_to_attacker']).default('away_from_attacker')`
     - `touchDamageDice: z.string().optional()`
     - `touchDamageType: DnD35DamageTypeSchema.optional()`
     - `rerollRollKind: z.enum(['attack', 'save']).optional()`
     - `rerollResolutionMode: z.enum(['accept_second', 'take_higher']).default('accept_second')`
     - `allyRangeFt: z.number().int().nonnegative().optional()`
     - `allyAcBonusMode: z.enum(['flat', 'shield_plus_flat']).optional()`
   - In `src/types/game-state.types.ts`: widen `deferredStrikeManeuver.actionCost` to include `'move'` and add optional `readonly skipChargeMovementOnReplay?: boolean | undefined`.

### Step 2 — Reusable Effect Units (`G3`), Per-Maneuver Save DC Ability & Utility/Boost Targeting
**Files:** `src/rulesets/dnd35e/magic/spell_cast_units.ts`, `src/rulesets/dnd35e/combat/maneuver_initiation_helpers.ts`, `src/rulesets/dnd35e/combat/maneuver_type_units.ts`, `src/rulesets/dnd35e/cartridge/ability_handlers_combat.ts`

- **`spell_cast_units.ts`:** Handle `initiative_shift` (applies status/initiative adjustment and optional immediate round action-budget refresh for *White Raven Tactics* / *Moment of Alacrity*), `grant_ally_action` (calls `grantExtraActionToBudget` from `action_economy.ts` or enables `fiveFootStepAvailable` on ally's budget for *Order Forged from Chaos* / *Quicksilver Motion*), and `cleanse_conditions` (removes up to `maxCount` non-instantaneous debuff statuses + linked `DnD35EntityData.conditions` and revokes their `sourcePath` modifiers for *Iron Heart Surge*).
- **`maneuver_initiation_helpers.ts`:** Add `resolveManeuverSaveAbilityMod(actorEval, saveDcAbility)`:
```ts
export function resolveManeuverSaveAbilityMod(
  actorEval: DnD35EntityDAGResult | null | undefined,
  saveDcAbility?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' | 'highest_str_dex'
): number {
  const mods = actorEval?.dagResult.effectiveAbilityModifiers;
  if (!mods) return 0;
  if (saveDcAbility === undefined) return resolveMentalSaveAbilityMod(actorEval);
  if (saveDcAbility === 'highest_str_dex') return Math.max(mods.str ?? 0, mods.dex ?? 0);
  return mods[saveDcAbility] ?? 0;
}
```
- **`maneuver_type_units.ts`:**
  - Add `executeUtilityUnit` as the 5th entry in `MANEUVER_TYPE_UNITS` (`utility: { execute: executeUtilityUnit }`) and `case 'utility':` in `dispatchManeuverTypeUnit`.
  - Support `targetScope` (`'self' | 'ally' | 'allies_in_radius' | 'tile'`) and `rangeFt` identically in both `executeBoostUnit` and `executeUtilityUnit` (validating ally/tile range before spending deck card & action budget — Rule #22!).
- **`ability_handlers_combat.ts`:** Update `martialManeuverHandler.execute` & `executeTargeted`:
  - `chargeProfile` → enter targeting with charge range (`tacticalSpeedFt * 2 / 5 + 1`).
  - `rangedTouchAttack` → enter targeting with `rangeFt` (default 60 ft).
  - `targetScope === 'tile'` (e.g., *Shadow Jaunt/Stride/Blink*, *Distracting Ember*) → enter tile targeting with `rangeFt`, pass `{ targetPos }` directly to `executeDnD35eManeuverInitiation` without requiring an entity at `targetPos`.
  - `targetScope === 'ally'` (e.g., *White Raven Tactics*) → enter targeting with `rangeFt`, pick `'ally_first'` via `pickLivingTargetAtPos`.

### Step 3 — Unwired Strike Fields, Melee-Hit `effectUnits` (`G1`) & Strike Modes (`G2`)
**Files:** `src/rulesets/dnd35e/combat/maneuver_strike_modes.ts` (new), `src/rulesets/dnd35e/combat/maneuver_strike_unit.ts`, `src/rulesets/dnd35e/combat/strike_on_hit_effects.ts`, `src/rulesets/dnd35e/combat/strike_on_hit_damage.ts`, `src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts`, `src/rulesets/dnd35e/combat/combat_exchange_roll_phase.ts`, `src/rulesets/dnd35e/combat/attack_roll.ts`, `src/rulesets/dnd35e/combat/charge_resolver.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_melee_helpers.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`

1. **Wire all 5 unwired fields:**
   - `aoeExcludeAllyTags` → in `executeAoEStrike`, filter out non-hostile target IDs (`isHostile(state, actorId, tid)`) before `executeUnifiedCapabilityEffects`.
   - `bypassDamageReductionTypes` → append all entries onto `strikeOverlay.extraBypassTags` alongside `bypassesAllDrAndHardness ? [DR_BYPASS_KEY.All] : []`.
   - `convertsAllWeaponDamageType` → in `strike_on_hit_damage.ts`, replace `weaponDamageType` with `strikeOverlay.convertsAllWeaponDamageType ?? weaponDamageType` (replacing `'physical'` with `'energy'` tag when energy type).
   - `noStrengthBonus` → in `combat_exchange_roll_phase.ts`, zero out `strike.strDamageBonus` when `strikeOverlay?.noStrengthBonus === true`.
   - `rangedTouchAttack` → route to `executeRangedTouchStrike` in `maneuver_strike_modes.ts`: validates range (`rangeFt ?? 60`), resolves `resolveAttackRoll` against Defender Touch AC using `BAB + Dex + attackBonus`, applies `extraDamageDice` / `extraFlatDamage` via `queueAndProcessStrikeDamage`, and runs `executeUnifiedCapabilityEffects` for `maneuverDef.effectUnits` on hit!
2. **G1 Melee-Hit `effectUnits` & `postHitAoe`:**
   - In `applyStrikeWeaponAndManeuverOnHitEffects` (`strike_on_hit_effects.ts`): when `strikeOverlay?.effectUnits?.length` or `strikeOverlay?.postHitAoe` is present, evaluate per-target saving throw (`resolveActorSavingThrow` using `strikeOverlay.saveType` / `strikeOverlay.saveDc` / `strikeOverlay.saveEffect`) when needed, and invoke `executeUnifiedCapabilityEffects` for `defenderId` (and for `postHitAoe`, resolve `resolveAoESaveTargetIds` centered on `defenderPos` or `attackerPos` with `excludeAllies`/`excludeSelf` filters).
3. **G2 Strike Modes (`maneuver_strike_modes.ts` + `charge_resolver.ts` + `dnd35e_melee_helpers.ts`):**
   - **Charge Strikes:** Extend `executeDnD35eChargeAction` with optional `chargeProfileOverride?: DnD35ChargeProfile`, `strikeOverlay`, `deferredStrikeManeuver`, and `skipFullRoundBudgetCommit`. Honor `chargeProfile.noAoO` (`provokesAoO: false`), `chargeProfile.grantsFullAttack`, `chargeProfile.ignoreDifficultTerrain`, `chargeProfile.flyDuringCharge` (temporary fly tag during validation/displacement), `chargeProfile.damageBonus`/`bonusDamageDice`, and `chargeProfile.bullRushOnHit` (triggers `executeDnD35eBullRush` on hit) symmetrically for both feats and charge strikes! Return `{ state, success, deferred }`.
   - **Multi-Target Strikes:** `up_to_two_in_reach` / `all_in_reach` resolve eligible hostile targets via `resolveWhirlwindTargets` + `isTargetWithinMeleeReach`, prioritize `targetEntityId` first, pass `deferredStrikeManeuver` on target #1, and strike each target with `forceSingleStrike: true`.
   - **Attack Routine Modes:** Extend `prepareMeleeAttackCombatantsAndBudget` (`dnd35e_melee_helpers.ts`) with `attackRoutineMode`:
     - `'full_attack'` → full `attackerEval.attackRoutine.strikes` (extra attacks from *Dancing/Raging Mongoose* or *Flashing Sun* reuse existing `extra_full_bab_attacks` / `per_weapon_extra_attack`!)
     - `'double_full_attack'` (*Time Stands Still*) → `[...strikes, ...strikes]`
     - `'iterative_avalanche'` (*Avalanche of Blades*) → handled in `maneuver_strike_modes.ts` looping primary strikes with cumulative `-4` `attackBonusOffset` until first miss or defender HP `<= 0` (capped at `MAX_AVALANCHE_STRIKES = 12`).
   - **Damage & Pre-Check Modes:**
     - `strikeOverlay.damageMultiplier` combined into `strikeDmgMult` via `combineAbstractMultipliers` (`combat_exchange_pipeline.ts`).
     - `strikeOverlay.skillReplacesDamage` (*Insightful Strike* / *Greater Insightful Strike*): rolls skill check (`rollD20`) × `multiplier` in `strike_on_hit_damage.ts` replacing `multipliedBaseDamage`.
     - `strikeOverlay.woundedTargetBonusDice` (*Finishing Move*): inspects defender `FighterComponent.hp < maxHp` (and `hp <= maxHp / 2`) to pick bonus dice.
     - `preAttackSkillCheck`: support `dcMode: 'fixed'` (`fixedDc`), `onSuccessAttackBonus`, `onSuccessDamageMultiplier`, and `onFailureNegatesAttack` (*Ruby/Diamond Nightmare Blade*, *Claw at the Moon*, *Soaring Raptor Strike*, *Death from Above*).

### Step 4 — Counter Unit Completions (`G4`)
**Files:** `src/rulesets/dnd35e/combat/maneuver_counter_registry.ts`, `src/rulesets/dnd35e/combat/maneuver_counter_units.ts`, `src/rulesets/dnd35e/combat/roll_intervention.ts`, `src/rulesets/dnd35e/combat/immediate_reactions.ts`, `src/rulesets/dnd35e/combat/reaction_orchestrator.ts`, `src/rulesets/dnd35e/magic/pending_reaction_resolver.ts`

- **`flatBonusScalesWithIl` (*Diamond Defense*):** In `immediate_buff_or_effect` / `reroll_attack_or_save` / `skill_replaces_save`, compute `effectiveBonus = counterProfile.flatBonus + (counterProfile.flatBonusScalesWithIl ? ctx.initiatorLevel : 0)` and return `{ saveBonus: effectiveBonus }` on save windows!
- **`evadeMode: 'adjacent_to_attacker'` (*Leaping Flame*, *Mirrored Pursuit*):** Add `findAdjacentApproachTile` helper (finding open walkable tile adjacent to `atkPos` within `maxTiles`) when `evadeMode === 'adjacent_to_attacker'` (does NOT mark `defenderTeleportedOutOfReach` when teleporting *toward* the attacker!).
- **`touchDamageDice` / `touchDamageType` on `counter_melee_strike` (*Fire Riposte*):** When `counterProfile.touchDamageDice` is set, resolve melee touch attack roll against attacker's Touch AC and queue `touchDamageDice` of `touchDamageType ?? 'fire'` directly via `queueAndProcessStrikeDamage`.
- **Real `reroll_attack_or_save` wiring (*Lightning Recovery*, *Iron Heart Focus*):** Inside `tryExecuteDeclarativeRollReroll` (`roll_intervention.ts`), after checking `ResourcePool` reroll candidates, evaluate armed `TacticalDoctrine.reactionPolicies` matching `counterKind === 'reroll_attack_or_save'` and `rerollRollKind === req.rollKind` (with valid granted `TacticalDeck` card, Antimagic check, and `validateImmediateOrSwiftAction`). Execute `req.rerollFn(counterProfile.flatBonus)`, commit card + immediate budget + Counter Stance swap via `commitMartialCounterState`, and return the rerolled outcome!
- **Ally-Window Counters (*Shield Block*, *Shield Counter*):** In `evaluateAllyAttackInterceptReactions` (`immediate_reactions.ts`), after checking `ally_attack_intercept` resource pools, check adjacent living allies with armed martial counters having `counterProfile.allyRangeFt !== undefined` within `allyRangeFt` of `defenderId`. Support `allyAcBonusMode: 'shield_plus_flat'` (reads ally's equipped shield AC bonus + `flatBonus`, returning `defenseAcFloor` / AC bonus onto the attacked ally) and `counter_melee_strike` against the attacker!

### Step 5 — Generalized Retaliation Riders, Shared Rend/Opportunist Extensions & Reactive Triggers (`G5`, `G6`)
**Files:** `src/rulesets/dnd35e/combat/retaliation_resolver.ts`, `src/rulesets/dnd35e/combat/stance_reactive_triggers.ts` (new), `src/rulesets/dnd35e/combat/opportunist_reaction.ts`, `src/rulesets/dnd35e/combat/reaction_orchestrator.ts`, `src/rulesets/dnd35e/action_economy.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`, `src/rulesets/dnd35e/combat/lethal_interception.ts`, `src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts`, `src/rulesets/dnd35e/combat/combat_exchange_roll_phase.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`

1. **Generalized `retaliation_resolver.ts`:** Rename/extend `collectDirectSpellRetaliationRiders` → `collectDirectCapabilityRetaliationRiders`:
   - Keeps existing `statModifiers` `spell:` lookup intact.
   - Adds active Martial Stances via `resolveActiveMartialStanceDefinitions(state, defenderId, sys)` reading existing `stanceDef.effectUnits` where `u.type === 'retaliation_rider'` (automatically `[Su]` Antimagic-gated, zero duplicate stance schema!).
   - Adds active capability statuses via `resolveActiveStatusCapabilitySource` checking `isSuppressedInAntimagic` for any `retaliation_rider` units on active maneuvers/powers/mysteries/spells.
2. **6 New Declarative `RuleOverride`s (usable by any Feat, Class Feature, Spell, Psionic Power, or Stance):**
   - `free_counter_once_per_round` (*Stance of Alacrity*): In `validateImmediateOrSwiftAction` (`reaction_orchestrator.ts`), when `costKind === 'immediate'` and `options?.isMartialCounter === true` and actor has `free_counter_once_per_round` + `canUseTriggeredReactionThisRound(doctrine, DND35E_MANEUVER_KEY.FreeCounterReactionKey, 1)`, allow without consuming `swiftRemaining`/`immediateUsedOffTurn` and return `consumedFreeCounterLatch: true` (incremented on commit!).
   - `five_foot_step_provokes_aoo` (*Thicket of Blades*): In `dnd35e_lifecycle_adapter.ts`, when `isFiveFootStep` is true, scan hostile threatening enemies within reach who have `five_foot_step_provokes_aoo` active and resolve movement AoO!
   - `extra_five_foot_step_per_round` (*Press the Advantage*): Extend `takeFiveFootStep` (`action_economy.ts`) with optional `maxFiveFootStepsPerRound` (`1` default, `2` when `extra_five_foot_step_per_round` is active), tracking `fiveFootStepsTakenThisRound` on `DnD35ActionBudget` (backwards-compatible optional field).
   - `exploding_max_damage_dice` (*Aura of Chaos*): In `attack_roll.ts`, when `explodingMaxDamageDice === true`, re-roll any base weapon damage die that lands on its maximum face (capped at `MAX_EXPLODING_DIE_REROLLS = 10` per die).
   - `take_eleven_once_per_round` (*Aura of Perfect Order*): In `combat_exchange_roll_phase.ts`, when attacker has `take_eleven_once_per_round` and `canUseTriggeredReactionThisRound(doctrine, DND35E_MANEUVER_KEY.TakeElevenReactionKey, 1)` (and no `forcedAttackRoll`), pass `take11OnAttackRoll: true` into `resolveAttackRoll` and increment the per-round tracker.
   - `lethal_save_survive_at_1hp` (*Immortal Fortitude*): In `evaluateLethalDamageInterception` (`lethal_interception.ts`, right beside existing `DefensiveRollInterception` & `lethal_stabilize_intercept`), when `resultingHp <= deathThreshold` and actor has `lethal_save_survive_at_1hp`, roll `resolveActorSavingThrow` (`fort`, `dc: Math.max(10, params.realHpDamageApplied ?? params.incomingDamage ?? 10)`); on success set HP to `1` and return `{ deathPrevented: true, resultingHp: 1 }`!
3. **Reuse existing `DnD35RendProfile` (`dnd35e_combat_adapter.ts`) & `resolveOpportunistFollowups` (`opportunist_reaction.ts`), plus thin `stance_reactive_triggers.ts` (`<= 200 lines`):**
   - **Rend (`dnd35e_combat_adapter.ts`):** Track `totalHitsInRoutine` alongside `hitsByNaturalWeaponId`; collect `rendProfile` from `collectActorEffectBundles`, Incarnum, active stances (`stanceProfile.effectBundle?.rendProfile`), and active capability statuses (`resolveActiveStatusCapabilitySource`, Antimagic-gated!). Support optional `requiredNaturalWeaponId` (any weapon when omitted) and `extraDicePerAdditionalHit` / `maxExtraHits`.
   - **On-Hit Ally Free Attack (`opportunist_reaction.ts`):** Extend `resolveOpportunistFollowups` to also inspect attacker's active `on_hit_allies_free_attack` reactive triggers (*Flanking Maneuver* / *Swarming Assault*), reusing the exact same ally reach/hostility scan and `isOpportunistReaction: true` anti-recursion guard!
   - **`stance_reactive_triggers.ts`:** `collectActorReactiveCombatTriggers(state, actorId, sysContent, strikeOverlay)` collects `reactiveTriggers` from `collectActorEffectBundles` (Feats/Classes/Items), active Martial Stances (`stanceProfile.effectBundle`, Antimagic-aware), active Capability Statuses (Spells/Psionics/Boosts, Antimagic-aware), and `strikeOverlay.reactiveTriggers`. Dispatches:
     - `resolveOnMissReactiveTriggers`: `on_miss_vs_self_stacking_ac` (*Pearl of Black Doubt*) and `on_miss_vs_self_free_step` (*Shifting Defense*).
     - `resolveOnCritReactiveTriggers`: `on_crit_stacking_bonus` (*Blood in the Water*).
     - `resolveOnHitAllyStepTriggers`: `on_hit_allies_free_step` (*Tactical Strike*).
     - `resolveOnDropReactiveTriggers`: `on_drop_foe_effect` (*Fountain of Blood* / *Lion's Roar* / *Clarion Call* via `executeUnifiedCapabilityEffects`) and `on_drop_foe_free_aoo` (*Prey on the Weak*).

### Step 6 — Live-Pipeline Tests (`tests/dnd35e/m255_1b_0_martial_primitives.test.ts`)
- Write and run the full authentic live-pipeline test suite covering all 7 verification clusters in §5.

### Step 7 — Phase 4 Verification, SSOT Regeneration & Audit
- Update `docs/ssot/ssot_dnd35e.json` with `maneuver_strike_modes.ts` and `stance_reactive_triggers.ts` and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`.
- Run all 8 stages of `./verify.sh` (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`) and verify 0 errors across the board.

---

**Phase 2 Gate:** Waiting for explicit User approval of `docs/implementation_plan.md` before modifying any `src/` files!
