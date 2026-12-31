# Phase 2 Implementation Plan — Milestone 255, Task 255.1b-4: Remaining Official Tome of Battle Prestige Classes (7 PrCs)

> **Status:** Phase 2 — Implementation Plan Pass (awaiting explicit User approval before editing any codebase files).
>
> **Confirmed Decisions from Phase 1 (`./docs/research_notes.md`):**
> - **Q1 (*Divine Impetus*):** Strict RAW — free action + 1 Turn/Rebuke Undead → `+1` swift action this round, no artificial 1/round cap (bounded naturally by Turn Undead pool).
> - **Q2 (*Blade Guide*):** Proper spawned incorporeal Fine companion entity (`HP = master max HP`, `AC 18`, `Fly 30 ft perfect`, inherits master's base saves, `respawnPolicy: '1d6_rounds'`) via `companionGrant` + `races/blade_guide.json`.
> - **Q3 (*Balance of Light and Dark* Con-0 outcome):** NPCs hitting 0 Con rise as hostile vampires (`vampire.json` template without sunlight vulnerability) via `pendingReformations`; PCs hitting 0 Con trigger normal PC death / Game Over with a dedicated narrative log message.
> - **Q4 (Batching):** All 7 official Tome of Battle Prestige Classes + shared Tier 1/Tier 2 primitives + `throw_anything.json` + `blade_guide.json` + authentic live-pipeline tests in one cohesive Milestone 255.1b-4 execution.

---

## 1. Re-Evaluation of Console-First Composition & Polymorphic Units

Every new mechanic is designed from Tier 1 Console down to Tier 3 JSON so callers invoke generic primitives and self-contained polymorphic units (`POOL_ACTION_UNITS[kind].validate / .execute`) with **zero** class-ID, PrC-ID, or discipline-ID branches in `.ts`.

### 1.1 Tier 1 Console Primitives (`src/types/`, `src/systems/`, `src/core/save.ts`)

1. **Stance Subsumption Overlay (`TacticalDoctrineComponent` + `src/systems/stance.system.ts`)**
   - **Reuse Contract:** Any ruleset with modal stances can temporarily forgo an active stance in `activeStanceGroups[groupId]` to project an alternate stance/status (`stanceSubsumptions[groupId]`), automatically suppressing the subsumed stance's tags unless `keepSubsumedActive === true` (used by *Indomitable Redoubt*), enforcing optional per-turn movement caps (`maxMoveFtPerTurn`), and restoring the original stance when released or broken.
   - **Explicit Non-Goals:** Tier 1 never validates D&D disciplines, stone/earth ground tiles, or spell-slot burns; Tier 2 validates preconditions before invoking `enterStanceSubsumption` / `exitStanceSubsumption`.
   ```ts
   // src/types/components/actor_components.types.ts
   export interface StanceSubsumptionState {
     readonly overrideId: string;
     readonly subsumedStanceId: string;
     readonly keepSubsumedActive?: boolean | undefined;
     readonly startedTurn: number;
     readonly statusId?: string | undefined;
     readonly maxMoveFtPerTurn?: number | undefined;
     readonly cannotReactivateUntilTurn?: number | undefined;
   }

   export interface FeaturePhaseState {
     readonly phase: string;
     readonly armedTurn: number;
     readonly expiresTurn?: number | undefined;
     readonly storedValue?: number | undefined;
     readonly cooldownUntilTurn?: number | undefined;
   }
   ```
   Added as optional fields on `TacticalDoctrineComponent` (and mirrored in `TacticalDoctrineComponentSchema` in `src/types/campaign/vocabularies.ts` so old saves deserialize cleanly):
   - `readonly stanceSubsumptions?: Readonly<Record<string, StanceSubsumptionState>> | undefined;`
   - `readonly featurePhases?: Readonly<Record<string, FeaturePhaseState>> | undefined;`

2. **Generic Multi-Phase Feature Tracker (`TacticalDoctrineComponent.featurePhases` + `src/systems/stance.system.ts`)**
   - **Reuse Contract:** Pure JSON-serializable map tracking alternating/charged ability states (`setFeaturePhaseState`, `getFeaturePhaseState`, `clearFeaturePhaseState`, `advanceAlternatingFeaturePhasesAtTurnStart`) for *Touch of the Shadow Sun* (negative→positive), *Child of Shadow and Light* (light↔darkness), *Flame of the Shadow Sun* (cold resist triggered → fire bolt armed), *Void of the Shadow Sun* (hit while active → 8d6 cold burst armed + 1-round cooldown), and *Balance of Light and Dark* (accumulated `storedValue` of bestowed negative levels).
   - **Explicit Non-Goals:** No callbacks, timers, or ruleset payloads inside `FeaturePhaseState`; flat primitives only to keep Ring-2 & save snapshots tiny.

3. **Delayed Reformation / Respawn Queue (`GameState.pendingReformations` + `src/systems/reformation.system.ts`)**
   - **Reuse Contract:** Ruleset-agnostic queue of temporarily destroyed/banished actors awaiting scheduled reformation on a future turn (`schedulePendingReformation`, `isEntityPendingReformation`, `processPendingReformations`). Supports both self-reformation (*Emerald Immolation* in `1d6` rounds with full HP/condition restoration + `dazed` 1 round) and delayed template-conversion rise (*Balance of Light and Dark* NPC vampire rise in `1d4` days). Preserves entity off-board without triggering PC Game Over while `reformationKind === 'self_reformation'`.
   - **Explicit Non-Goals:** Does not replace `deceasedActors` archival for permanent death; only holds actors actively scheduled to reform.
   ```ts
   // src/types/game-state.types.ts
   export interface PendingReformationRecord {
     readonly reformationId: string;
     readonly entityId: EntityId;
     readonly areaId: string;
     readonly x: number;
     readonly y: number;
     readonly z?: number | undefined;
     readonly reformsAtTurn: number;
     readonly kind: 'self_reformation' | 'undead_rise';
     readonly restoreFullHp?: boolean | undefined;
     readonly clearConditionIds?: ReadonlyArray<string> | undefined;
     readonly postReformStatusId?: string | undefined;
     readonly postReformStatusDurationTurns?: number | undefined;
     readonly applyTemplateId?: string | undefined;
     readonly suppressTemplateTags?: ReadonlyArray<string> | undefined;
     readonly setFactionId?: string | undefined;
     readonly setAlignment?: string | undefined;
     readonly logMessage?: string | undefined;
   }
   ```
   Persisted as optional `pendingReformations?: ReadonlyArray<PendingReformationRecord> | undefined` on both `GameState` and `SerializedGameState`, wired in `src/core/save.ts` (including `computeSafeNextEntityId`).

4. **Immediate Out-of-Sequence Extra Turn (`src/systems/reformation.system.ts` or `src/systems/turn_order.system.ts`)**
   - **Reuse Contract:** Clean Tier 1 helper `grantImmediateExtraTurn(state, actorId, { preserveInitiativeOrder: boolean })` that refreshes an actor's turn readiness / RTwP cooldown immediately without mutating their initiative order when `preserveInitiativeOrder === true` (*Island in Time*), and shares turn-refresh bookkeeping with `initiative_shift` (*White Raven Tactics*).
   - **Explicit Non-Goals:** No nested multi-round time-bubble simulation; strictly a single immediate turn refresh.

---

### 1.2 Tier 2 Cartridge Primitives & Polymorphic Pool Units (`src/rulesets/dnd35e/`)

1. **Extended `min_discipline_maneuvers` Prerequisite AST (`prerequisite_schema.types.ts`, `prerequisites.ts`, `initiator.ts`, `builder_*_prereq_context.ts`)**
   ```ts
   z.object({
     type: z.literal('min_discipline_maneuvers'),
     discipline: z.string().optional(),
     disciplinesAny: z.array(z.string().min(1)).optional(),
     maneuverTypes: z.array(z.enum(['strike', 'boost', 'counter', 'stance'])).optional(),
     excludeStances: z.boolean().optional(),
     minManeuverLevel: z.number().int().min(1).max(9).optional(),
     minCount: z.number().int().positive()
   })
   ```
   `PrerequisiteEvalContext` gains `knownManeuverEntries?: ReadonlyArray<{ id: string; discipline: string; maneuverType: string; level: number }>` built by a shared helper `collectKnownManeuverPrereqEntries` in `combat/initiator.ts` (100% backward-compatible with existing `knownManeuverCountByDiscipline`).

2. **Consolidated `effectiveClassLevelContribution` with `stackGroupId` (`progression/effective_class_levels.ts`)**
   - Consolidates duplicated loops from `builder_prereq_context.ts` and `builder_levelup_prereq_context.ts` into one SPOC function `computeEffectiveClassLevelsForPrereqs(tracks, activeFeaturesByTrack, classRegistry)`.
   - Adds optional `stackGroupId?: string` to `effectiveClassLevelContribution`: tracks sharing the same `(targetClassId, stackGroupId)` sum their class levels first and apply `offset` **once** (so Warblade 5 + Bloodstorm Blade 3 with `stackGroupId: "weapon_aptitude_fighter", offset: -2` yields effective Fighter level `6`, not `4`!).

3. **Class-Feature `classLevelStackingOverrides` (`effect_system.types.ts`, `modifiers/dynamic_formulas.ts`, `monk.json`)**
   - Adds `classLevelStackingOverrides: z.array(DnD35ClassLevelStackingOverrideSchema).default([])` to `DnD35ClassFeatureDetailSchema` and extends `resolveEffectiveStackedClassLevel()` in `dynamic_formulas.ts` to collect overrides from active, unsuppressed class features in addition to feats.
   - Adds optional `effectiveClassId?: string` on `DnD35RuleOverrideEntrySchema` so `unarmed_base_medium_dice` in `monk.json` (and `shadow_sun_ninja.json`) checks `resolveEffectiveStackedClassLevel('monk', ...)` cleanly.
   - Updates `monk.json` `monk_ac_bonus` (`+1 per 5 monk levels` via `level_matrix` using `class_level: 'monk'` + `sameSourceStackKey: 'monk_unarmored_ac_level_bonus'`) and `fast_movement` to scale via `class_level: 'monk'` so Shadow Sun Ninja stacks seamlessly with Monk (and grants AC bonus + unarmed damage + Stunning Fist scaling even at 0 Monk levels without double-counting).

4. **Extended `companionGrant` (`effect_system.types.ts`, `dnd35e.types.ts`, `companion_sync.ts`, `companion_respawn.ts`, `semantic_tags.ts`)**
   - `hpFormula`: `'own' | 'half_master_max_hp' | 'equal_master_max_hp'`
   - `respawnPolicy`: `'none' | 'next_dawn' | '1d6_rounds'`
   - `DnD35CompanionEntry`: adds `awaitingRespawnUntilTurn?: number | undefined` and `manifestedAwayUntilTurn?: number | undefined`.
   - `companion_respawn.ts`: adds `processPendingRoundCompanionRespawns(state)` (called in turn tick) rolling deterministic `1d6` via `rng` when a `'1d6_rounds'` companion dies/leaves LoE, and respawning it via `syncActorCompanionsAndFamiliars`.
   - `semantic_tags.ts`: projects `companion:<id>:active` (e.g. `companion:eb_blade_guide:active`) onto master when the companion entity is alive, in the same area, within LoE/range, and not temporarily manifested away — so all 7 Eternal Blade guide-dependent abilities gate declaratively via `selfTagsAll: ["companion:eb_blade_guide:active"]`!

5. **Action Economy Swift Action Grant (`action_economy.ts`)**
   - Extends `grantExtraActionToBudget(budget, actionKind)` to accept `'move' | 'standard' | 'full_round' | 'swift'`, incrementing `swiftRemaining: budget.swiftRemaining + 1`.

6. **Generic Combat, Thrown-Weapon, Skill, and Metamagic Rule Overrides (`protocol_keys.constants.ts` + SPOC resolvers)**
   - **Attack Routine (`attack_routine.ts` + `full_attack_sequence.ts`):**
     - `offhand_full_str_damage` (`ruleOverride`, conditional via `matchesEntityTagCondition` on `strikeEffectTags` e.g. `wielding_discipline:tiger_claw` / `weapon:dagger`) → off-hand strike uses `1.0× STR` (*Claws of the Beast*).
     - `twf_penalty_reduction` (`ruleOverride` numeric value, conditional on wielding matching weapons) → reduces `twfPrimaryPenalty` & `twfOffHandPenalty` toward `0` (*Superior Two-Weapon Fighting*).
     - Status-granted temporary `naturalWeapons` on active `StatusEffect` → merged into `filteredNaturals` during DAG/attack-routine evaluation (*Shifting* grows 2 primary `1d4` claws).
     - `ignore_all_dr` (`ruleOverride` on attacker against designated opponent / rest of turn) → adds `bypass_all_dr` (*Guided Strike*).
     - `self_blind_counter_blind` (`ruleOverride`) → when both attacker and target are blinded, ignore own blindness miss/attack penalty, grant `+4` melee attack/damage, and apply `-2` Stunning Fist save penalty (*Darkness within Light*).
     - `excludeSourceActorFromPenalty: boolean` on `StatModifier` → skips applying a debuff on a defender when `attackerId === mod.sourceEntityId` (*Tactical Insight*: `-Int` AC vs allies' attacks only).
   - **Ranged / Thrown (`weapon_profile_parser.ts`, `dnd35e_ranged_adapter.ts`, `maneuver_strike_units.ts`):**
     - `throw_melee_weapons_as_thrown` (`ruleOverride` from `throw_anything.json`) → melee weapons can be thrown with 10-ft range increment and 0 improvised penalty.
     - `treat_thrown_as_melee` (`ruleOverride` from *Thunderous Throw* swift status) → thrown attacks use melee attack bonus (STR), 1.5× STR for 2H weapons, apply Power Attack doctrine damage, and preserve range/cover/into-melee penalties.
     - `immediate_thrown_return` (`ruleOverride` from *Lightning Ricochet*) → thrown weapon returns immediately as a free action after each shot, enabling full iterative thrown attacks.
     - `allow_thrown_discipline_strikes` (`ruleOverride` with `value: "iron_heart"` in `maneuver_strike_units.ts`) → allows single-target strikes of that discipline to be initiated with a thrown weapon (*Martial Throw*).
     - `ignore_armor_for_uncanny_dodge` (`ruleOverride` conditioned on `companion:eb_blade_guide:active`) → preserves Uncanny Dodge / Improved Uncanny Dodge in medium/heavy armor (*Armored Uncanny Dodge*).
   - **Skills (`skills.ts` + `skills/skill_synergies.ts` + `dnd35e_dag_adapter.ts`):**
     - Consolidate `resolveEffectiveSkillAcp` and `canAttemptSkillUntrained` helper shared by both `resolveSkillCheck` and `resolveActorSkillsSnapshot`.
     - `ignore_acp_skills` (`ruleOverride`, e.g. `"hide"` for *Armored Stealth*).
     - `allow_untrained_skill_prefixes` (`ruleOverride`, e.g. `"knowledge_"` for *Rite of Waking*).
     - `skill_check_floor_formula` (`ruleOverride` / `parameterizedChoice` for *Eternal Knowledge*: chosen Knowledge skills gain rank floor = `classLevel` of Eternal Blade so guide rolls `EB level + Int mod`).
   - **Metamagic (`spell_cast_helpers.ts` + `maneuver_strike_units.ts`):**
     - Status payload `freeMetamagicNextSpell: { metamagicFeatId: string; maxSpellLevel?: number; tradition?: 'arcane' | 'divine'; expiresEndOfNextTurn: boolean }` armed automatically via on-hit trigger status (`onMartialStrikeHitArmFreeMetamagic` — 1/encounter pool!) and auto-consumed on next qualifying spell cast (*Empowering Strike* → free Empower Spell; *Quickening Strike* → free Quicken Spell on ≤L5 arcane spell).

7. **New Self-Contained Polymorphic Pool Action Units (`src/rulesets/dnd35e/combat/pool_actions/pool_units_tob_prc.ts` registered in `POOL_ACTION_UNITS`)**
   All units strictly enforce **Rule 22 (Validate → Execute → Commit)**:
   - `stance_subsumption`: Validates actor is in an active martial stance matching `requiredDisciplines` (and optional `requiredTileTags` e.g. stone/earth), optionally sacrifices an arcane spell slot (`optionalSpellSlotBurn` for *Mystic Phoenix Stance* DR `min(10, 2*N)/evil` and *Firebird Stance* 1-min 10-ft `Nd6` half-fire/half-untyped Reflex aura), checks `keepSubsumedIfTag` (*Indomitable Redoubt*), and enters Tier 1 `stanceSubsumptions` + applies stance status. Also handles clean toggle-off / resume base stance.
   - `expend_maneuver_action`: Validates & expends a readied/granted maneuver matching `{ disciplines, maneuverTypes }` from `TacticalDeckComponent` to execute declarative payloads:
     - `pouncing_dual_strike` (*Pouncing Strike*: 1 attack each with 2 weapons at full BAB as standard action or end of charge)
     - `rending_bonus_damage` (*Rending Claws*: `+2d6` bonus when shifting + hitting with 2 Tiger Claw/dagger weapons)
     - `grant_returning_buff` (*Returning Attacks*: thrown weapon gains `returning` for the turn)
     - `ricochet_full_attack` (*Blood Wind Ricochet*: full thrown attack where each shot targets a distinct enemy with range/cover measured from previous target, weapon returns)
     - `blade_storm_all_targets` (*Blade Storm*: 1 thrown attack at full BAB against every chosen target in range)
   - `grant_extra_action`: Spends pool/fuel (`pool:turn_undead_equivalent`) and calls `grantExtraActionToBudget(budget, actionKind)` (*Divine Impetus* → `'swift'`).
   - `phased_touch_ability`: Manages two-phase alternating abilities via Tier 1 `featurePhases` (*Touch of the Shadow Sun*: Phase 1 standard melee touch `unarmedBaseDice + Wis` negative energy [heals undead], stores damage dealt and locks Phase 1 until Phase 2 healing touch [standard, or swift on willing target] heals stored amount).
   - `reactive_ward_charge`: Arms a reactive defense status (*Flame of the Shadow Sun* immediate Cold Resist 10 → next turn swift 60-ft `2d6` fire ray; *Void of the Shadow Sun* swift `+2` deflection AC → if hit, drops bonus + 1-round cooldown & arms next-turn standard 30-ft `8d6` cold Fort-half burst).
   - `temporary_maneuver_or_enemy_training`: *Eternal Training* modal choice (1/encounter, requires `companion:eb_blade_guide:active`): either (a) `+Int` insight attack & damage vs chosen creature type for encounter, OR (b) temporarily adds 1 qualifying Diamond Mind or Devoted Spirit maneuver to `TacticalDeckComponent` (immediately granted for Crusader, recoverable during encounter, pruned at encounter end).
   - `immolation_nova`: *Emerald Immolation* (1/week): 20-ft radius `20d6` (half fire / half untyped, Reflex half `DC 19 + castAbilityMod`), extraplanar creatures failing Reflex must pass Will save or be dismissed, then schedules `PendingReformationRecord` (`1d6` rounds later, full heal + cures ability damage/drain/blindness/deafness/disease/paralysis/poison, applies `dazed` 1 round).
   - `immediate_extra_turn`: *Island in Time* (1/encounter immediate action, requires `companion:eb_blade_guide:active`, disallowed during own turn): calls Tier 1 `grantImmediateExtraTurn(state, actorId, { preserveInitiativeOrder: true })`.
   - `create_terrain_pillar`: *Dragon's Tooth* (standard, 60 ft, earth/stone): creates 5- or 10-ft stone pillar via `sculptTerrainVoxel`, occupant Reflex `DC 10 + 1/2 charLvl + Str` or prone, dismissible as standard action; also supports *Crashing Mountain Juggernaut* (if started turn in Mountain Fortress Stance → end stance, adjacent foes DC 15 Balance ignoring stability or prone + charge with `+2d6` damage).

   Plus small extension to existing `spell_slot_sacrifice_buff` unit in `pool_units_buffs_healing.ts`:
   - Add `effectKind: 'armed_strike_attack_and_dice'` (*Arcane Wrath*: swift burn arcane slot `N` → `+4` attack + `+Nd10` damage on next single attack or martial strike before next turn).

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Effective Class Level Prereq Stacking** | **Create (Consolidate)** `computeEffectiveClassLevelsForPrereqs` in `src/rulesets/dnd35e/progression/effective_class_levels.ts` | `builder_prereq_context.ts`, `builder_levelup_prereq_context.ts`, `builder_draft_prereq_context.ts` | Eliminates duplicated `effectiveClassLevelContribution` loops and prevents double-applying Warblade/Bloodstorm Blade `-2` Fighter offset |
| **Stacked Class Level in Modifiers & RuleOverrides** | **Extend** `resolveEffectiveStackedClassLevel` in `src/rulesets/dnd35e/modifiers/dynamic_formulas.ts` | `monk.json`, `shadow_sun_ninja.json`, `warblade.json`, all feat/class `level_matrix` & `minClassLevel` checks | Prevents bespoke `if (hasShadowSunNinja)` math for Monk AC/unarmed/speed/flurry |
| **Discipline/Type/Level Maneuver Prereqs** | **Extend** `evaluatePrerequisiteAST` (`prerequisites.ts`) + `collectKnownManeuverPrereqEntries` (`combat/initiator.ts`) | All 7 ToB PrCs + all existing ToB maneuvers/feats | Prevents hand-rolled PrC prerequisite checks outside the AST |
| **Stance Subsumption & Multi-Phase Tracking** | **Extend** Tier 1 `src/systems/stance.system.ts` (`enterStanceSubsumption`, `exitStanceSubsumption`, `setFeaturePhaseState`) | `stance_subsumption`, `phased_touch_ability`, `reactive_ward_charge`, `turn.system.ts`, `semantic_tags.ts` | Prevents 6 PrC stances & 4 SSN abilities from inventing ad-hoc component fields |
| **Delayed Reformation / Respawn** | **Create** Tier 1 `src/systems/reformation.system.ts` + **Extend** `companion_respawn.ts` (`1d6_rounds`) | `immolation_nova`, `balance_of_light_and_dark` expiry hook, `turn.system.ts`, `damage_pipeline_death.ts`, `core/save.ts` | Prevents Emerald Immolation from triggering Game Over and unifies companion/self reformation |
| **Maneuver Expenditure as Feature Fuel** | **Extend** `src/rulesets/dnd35e/combat/maneuver_stance_helpers.ts` (`expendTacticalDeckManeuverByFilter`) | `expend_maneuver_action` (Bloodclaw Master & Bloodstorm Blade) | Prevents raw mutation of `TacticalDeckComponent.decks` across callers |
| **Skill ACP Negation / Untrained / Rank Floor** | **Consolidate & Extend** `resolveEffectiveSkillAcp` & `canAttemptSkillUntrained` shared by `skills.ts` and `skill_synergies.ts` | `resolveSkillCheck`, `resolveActorSkillsSnapshot`, `dnd35e_dag_adapter.ts` | Fixes existing ACP/trainedOnly duplication between snapshot and live check |
| **Action Economy `+1 Swift Action`** | **Extend** `grantExtraActionToBudget` in `src/rulesets/dnd35e/action_economy.ts` | `grant_extra_action` (*Divine Impetus*) | Prevents direct mutation of `DnD35ActionBudget.swiftRemaining` |
| **Thrown-as-Melee & Multi-Target Thrown** | **Extend** `weapon_profile_parser.ts`, `dnd35e_ranged_adapter.ts`, `maneuver_strike_units.ts` | `throw_anything`, `thunderous_throw`, `lightning_ricochet`, `martial_throw`, `blood_wind_ricochet`, `blade_storm` | Reuses canonical ranged attack pipeline (range increments, cover, concealment, crit, DR, riders) |
| **Spell Slot Burn & Free Metamagic** | **Extend** `spellSlotSacrificeBuffUnit` (`pool_units_buffs_healing.ts`) & `spell_cast_helpers.ts` | *Arcane Wrath*, *Mystic Phoenix Stance*, *Firebird Stance*, *Empowering Strike*, *Quickening Strike* | Reuses existing Ordained Champion & Sudden Metamagic SPOCs |

*(Step 1 of implementation builds/consolidates all Tier 1 & Tier 2 SPOC units before authoring any PrC JSON or feature callers.)*

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Imperative Shortcut | Chosen Generic / Polymorphic Unit / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **6 Stance-Subsuming PrC Abilities** (*Eye of the Storm*, *Blood Rain*, *Mountain Fortress*, *Mystic Phoenix*, *Firebird*, *Child of Shadow & Light*) | 6 bespoke `if (featureId === ...)` stance switches | Single `poolAction.kind: 'stance_subsumption'` unit + Tier 1 `TacticalDoctrineComponent.stanceSubsumptions` + declarative `statusId`, `requiredDisciplines`, `keepSubsumedIfTag`, `maxMoveFtPerTurn`, `alternatingTurnPhases` | **Yes** |
| **Bloodclaw Master *Claws of the Beast* & *Superior TWF*** | `if (hasFeature('claws_of_the_beast'))` in `attack_routine.ts` | Generic `ruleOverrides`: `offhand_full_str_damage` & `twf_penalty_reduction` gated by `condition.effectTagsAny: ['wielding_discipline:tiger_claw', 'weapon:dagger']` | **Yes** |
| **Bloodstorm Blade *Weapon Aptitude* & *Throw Anything* / *Thunderous Throw* / *Lightning Ricochet* / *Martial Throw*** | `if (classId === 'bloodstorm_blade')` checks in ranged/builder code | `effectiveClassLevelContribution.stackGroupId`, `ruleOverrides`: `throw_melee_weapons_as_thrown`, `treat_thrown_as_melee`, `immediate_thrown_return`, `allow_thrown_discipline_strikes` | **Yes** |
| **Shadow Sun Ninja *Monk Abilities* Stacking** | `const effMonk = monkLvl + ssnLvl` hardcoded in `monk` resolvers | Generic `classLevelStackingOverrides` on class features (`resolveEffectiveStackedClassLevel`) + `monk_effective_level` scaling + `sameSourceStackKey` deduplication | **Yes** |
| **Eternal Blade *Blade Guide* Presence Gating** | `if (hasLivingBladeGuide(state, actor))` scattered across 7 features | Generic `companionGrant` (`hpFormula: 'equal_master_max_hp'`, `respawnPolicy: '1d6_rounds'`) projecting `companion:<id>:active` semantic tag checked by `condition.selfTagsAll` | **Yes** |
| **Ruby Knight Vindicator *Armored Stealth*, JPM *Rite of Waking*, EB *Eternal Knowledge*** | Hardcoded skill exceptions for Hide / Knowledge in `skills.ts` | Generic `ruleOverrides`: `ignore_acp_skills`, `allow_untrained_skill_prefixes`, `skill_floor_by_class_level` | **Yes** |
| **JPM *Empowering Strike* & *Quickening Strike*** | Hardcoded `if (isJadePhoenixMage)` inside `spell_cast_helpers.ts` | Generic status payload `freeMetamagicNextSpell` armed by declarative `onMartialStrikeHit` trigger | **Yes** |
| **Schema Validation Discipline** | Runtime Zod `.parse()` inside combat/DAG loops | Validate at load/edit boundaries only (`DnD35SystemContentSchema`); runtime reads typed interfaces | **Yes** |

---

## 4. Cascading Effects & Dependency Check

- **Downward Dependencies (`lint:arch`):**
  - `src/types/components/actor_components.types.ts` & `src/types/game-state.types.ts` import only Tier 1 types (zero `systems/` or `rulesets/` imports).
  - `src/systems/reformation.system.ts` & `src/systems/stance.system.ts` import only `core/ecs`, `core/rng`, `types/`, `constants/` (zero `rulesets/` imports).
  - `src/rulesets/dnd35e/progression/effective_class_levels.ts` & `combat/pool_actions/pool_units_tob_prc.ts` stay strictly inside Tier 2 Cartridge.
- **Save-Schema Compatibility:**
  - All new fields (`stanceSubsumptions`, `featurePhases`, `pendingReformations`, `awaitingRespawnUntilTurn`, `manifestedAwayUntilTurn`) are optional with safe defaults (`undefined` / `{}` / `[]`), so pre-existing saves deserialize without migration errors.
  - `src/core/save.ts` serializes/deserializes `pendingReformations` and collects its `entityId`s in `computeSafeNextEntityId`.
- **Content Registries & Parity (`scripts/run-validator.ts` & `scripts/audit-content-parity`):**
  - Register all 7 classes in `src/rulesets/dnd35e/system_content_class_ids.ts`, `throw_anything` in `system_content_feat_ids_r_to_z.ts`, and `blade_guide` in `system_content_race_ids.ts`.
  - Register all new `ruleKey`s and semantic tags in `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` and ensure every feature in all 7 class JSONs has structured mechanical backing recognized by `scripts/audit-content-parity/ruleset_checks.ts` (0 prose-only, 0 tag-mismatch, 0 missing-reference findings).
- **SSOT Sync:**
  - Add any new `.ts` files (`src/systems/reformation.system.ts`, `src/rulesets/dnd35e/progression/effective_class_levels.ts`, `src/rulesets/dnd35e/combat/pool_actions/pool_units_tob_prc.ts`) to `docs/ssot/ssot_*.json` and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`.

---

## 5. Step-by-Step Implementation Roadmap

### Step 1 — Tier 1 Console Primitives & Save Parity
1. `src/types/components/actor_components.types.ts` & `src/types/campaign/vocabularies.ts`: Add `StanceSubsumptionState`, `FeaturePhaseState`, and optional `stanceSubsumptions` / `featurePhases` on `TacticalDoctrineComponent` + Zod schema.
2. `src/systems/stance.system.ts`: Add `enterStanceSubsumption`, `exitStanceSubsumption`, `enforceStanceSubsumptionMovementCap`, `setFeaturePhaseState`, `getFeaturePhaseState`, `clearFeaturePhaseState`; update `projectConsoleStanceSelfTags` to respect active subsumption (suppress subsumed stance tags unless `keepSubsumedActive === true` and emit `stance:subsumption:<overrideId>`).
3. `src/types/game-state.types.ts`, `src/systems/reformation.system.ts` (new), `src/core/save.ts`: Add `PendingReformationRecord`, `GameState.pendingReformations`, `schedulePendingReformation`, `isEntityPendingReformation`, `processPendingReformations`, and `grantImmediateExtraTurn`; hook `processPendingReformations` into turn advancement (`src/systems/turn.system.ts`) and ensure `isEntityPendingReformation` prevents permanent PC Game Over while self-reforming.

### Step 2 — Tier 2 Shared SPOC Extensions & Consolidations
1. **Prerequisites (`prerequisite_schema.types.ts`, `prerequisites.ts`, `combat/initiator.ts`, `builder_*_prereq_context.ts`):** Extend `min_discipline_maneuvers` with `disciplinesAny`, `maneuverTypes`, `excludeStances`, `minManeuverLevel`.
2. **Effective Class Levels & Class-Feature Stacking (`progression/effective_class_levels.ts` [new], `effect_system.types.ts`, `modifiers/dynamic_formulas.ts`, `warblade.json`, `monk.json`):** Consolidate `effectiveClassLevelContribution` with `stackGroupId`; extend `resolveEffectiveStackedClassLevel` to read class-feature `classLevelStackingOverrides` and wire `monk.json` unarmed/AC/speed/flurry stacking cleanly.
3. **Companions (`effect_system.types.ts`, `dnd35e.types.ts`, `companions/companion_sync.ts`, `companions/companion_respawn.ts`, `semantic_tags.ts`):** Add `equal_master_max_hp`, `respawnPolicy: '1d6_rounds'`, `processPendingRoundCompanionRespawns`, and `companion:<id>:active` tag projection.
4. **Action Economy (`action_economy.ts`):** Add `'swift'` case to `grantExtraActionToBudget`.
5. **Combat, Thrown, Skills & Metamagic SPOCs (`protocol_keys.constants.ts`, `attack_routine.ts`, `full_attack_sequence.ts`, `weapon_profile_parser.ts`, `dnd35e_ranged_adapter.ts`, `maneuver_strike_units.ts`, `maneuver_stance_helpers.ts`, `skills.ts`, `skills/skill_synergies.ts`, `spell_cast_helpers.ts`, `dnd35e_dag_adapter.ts`):**
   - Wire `offhand_full_str_damage`, `twf_penalty_reduction`, status temporary `naturalWeapons`, `ignore_all_dr`, `self_blind_counter_blind`, `excludeSourceActorFromPenalty`.
   - Wire `throw_melee_weapons_as_thrown`, `treat_thrown_as_melee`, `immediate_thrown_return`, `allow_thrown_discipline_strikes`, `ignore_armor_for_uncanny_dodge`.
   - Consolidate & wire `ignore_acp_skills`, `allow_untrained_skill_prefixes`, `skill_floor_by_class_level`.
   - Wire `freeMetamagicNextSpell` status consumption in `spell_cast_helpers.ts` and on-strike-hit arming in `maneuver_strike_units.ts`.
   - Add `expendTacticalDeckManeuverByFilter` in `maneuver_stance_helpers.ts`.

### Step 3 — Polymorphic Pool Action Units (`pool_units_tob_prc.ts` + `pool_action_registry.ts`)
1. Add Zod descriptors for the 9 new generic `poolAction` kinds (`stance_subsumption`, `expend_maneuver_action`, `grant_extra_action`, `phased_touch_ability`, `reactive_ward_charge`, `temporary_maneuver_or_enemy_training`, `immolation_nova`, `immediate_extra_turn`, `create_terrain_pillar`) + `armed_strike_attack_and_dice` on `spell_slot_sacrifice_buff` in `effect_system.types.ts` and `pool_action_descriptors.ts`.
2. Implement all 9 self-contained polymorphic `PoolActionUnit`s in `src/rulesets/dnd35e/combat/pool_actions/pool_units_tob_prc.ts` (strict Validate → Execute → Commit) and register them in `POOL_ACTION_UNITS` (`pool_action_registry.ts`).
3. Hook turn-start / combat-trigger lifecycle handlers (Blood Rain start-of-turn 3 bleed cleared on any healing or Heal DC 15; Child of Shadow & Light round-start light↔darkness polarity flip; Flame/Void of the Shadow Sun reactive trigger → charge arming; Balance of Light and Dark expiry Con damage & NPC vampire rise; Mountain Fortress Stance movement-cap & adjacent Balance check).

### Step 4 — Supporting Tier 3 Assets (`throw_anything.json`, `blade_guide.json`, `status.json`)
1. `public/data/rulesets/dnd35e/feats/throw_anything.json` + register in `system_content_feat_ids_r_to_z.ts`: BAB +2, Dex 15 prereq; `ruleOverride: throw_melee_weapons_as_thrown`.
2. `public/data/rulesets/dnd35e/races/blade_guide.json` + register in `system_content_race_ids.ts`: Fine size (+8 size AC → base AC 18), incorporeal subtype/tags, Fly 30 ft (perfect), non-combatant spirit.
3. `public/data/rulesets/dnd35e/status.json`: Add reusable status definitions referenced by the 7 PrCs (e.g., `bcm_shifting_active`, `bsb_thunderous_throw_active`, `bsb_eye_of_the_storm_active`, `bsb_blood_rain_stance`, `bsb_blood_rain_bleed`, `ds_mountain_fortress_stance`, `eb_guided_strike_active`, `eb_defensive_insight_active`, `eb_tactical_insight_debuff`, `jpm_arcane_wrath_active`, `jpm_mystic_phoenix_stance`, `jpm_firebird_stance`, `jpm_empowering_strike_ready`, `jpm_quickening_strike_ready`, `rkv_divine_fury_active`, `ssn_flame_cold_resist`, `ssn_darkness_within_light`, `ssn_void_deflection`, `ssn_child_shadow_light_stance`, `ssn_balance_light_dark_form`).

### Step 5 — Author All 7 Official Tome of Battle Prestige Classes (`public/data/rulesets/dnd35e/classes/*.json`)
Register all 7 in `src/rulesets/dnd35e/system_content_class_ids.ts`:
1. **`bloodclaw_master.json`** (5 lvl, Tiger Claw `attaches_to_existing`): *Shifting* (1/2/3 per day, Con+BCM rounds, +2 Str + 2 `1d4` claws + generic Shifter tag bonus), *Claws of the Beast* (full off-hand STR with daggers/TC weapons), *Superior TWF* (negates `-2` TWF penalty), *Tiger Claw Synergy* (L2 modal toggle +1 dodge AC vs +10 ft speed in TC stance; L4 +1 attack on TC strikes), *Low-Light Vision* (L3), *Pouncing Strike* (L3), *Rending Claws* (L4), *Scent* (L5).
2. **`bloodstorm_blade.json`** (10 lvl, **no** `initiatorProfile` — non-initiator PrC): *Throw Anything* bonus feat (L1), *Weapon Aptitude* (L1, `stackGroupId: 'weapon_aptitude_fighter'`), *Returning Attacks* (L1), *Martial Throw* (L2), *Thunderous Throw* (L2), *Bonus Fighter Feat* (L3/6/9), *Lightning Ricochet* (L4), *Blood Wind Ricochet* (L5), *Eye of the Storm* (L7), *Blood Rain* (L8), *Blade Storm* (L10).
3. **`deepstone_sentinel.json`** (5 lvl, Stone Dragon `attaches_to_existing`): *Mountain Fortress Stance* (L1), *Passwall* SLA (L1, 1/day per class level, CL = DS level), *Crashing Mountain Juggernaut* (L2), *Indomitable Redoubt* (L3, dual stance with Stone Dragon stance), *Stone Curse* (L4, immediate Will save on melee hit → 0 non-fly speed 1 round), *Dragon's Tooth* (L4, 5/10-ft pillar), *Awaken the Stone Dragon* (L5, 1/encounter swift 60-ft `12d6` + prone Reflex half ignoring stability).
4. **`eternal_blade.json`** (10 lvl, Devoted Spirit & Diamond Mind `attaches_to_existing`): *Blade Guide* (L1 `companionGrant`), *Eternal Training* (L1/3/5/7/9 uses/day, max 1/encounter, modal enemy bonus OR temporary maneuver), *Guided Strike* (L2), *Armored Uncanny Dodge* (L3, upgrades to Improved if already owned), *Eternal Knowledge* (L4/6/8/10 parameterized Knowledge skill floor = EB level), *Defensive Insight* (L6), *Tactical Insight* (L8, `-Int` AC vs allies' attacks only), *Island in Time* (L10, 1/encounter immediate extra turn preserving initiative).
5. **`jade_phoenix_mage.json`** (10 lvl, **Dual:** Desert Wind & Devoted Spirit `attaches_to_existing` + `arcane` 8/10 on L2–5,7–10): *Arcane Wrath* (L1), *Rite of Waking* (L1: `+2` Knowledge, untrained Knowledge, `+2` saves vs death & fear), *Mystic Phoenix Stance* (L2), *Empowering Strike* (L4), *Firebird Stance* (L6), *Jade Phoenix Master* (L6: proximity sense sweep + ritual), *Quickening Strike* (L8), *Emerald Immolation* (L10).
6. **`ruby_knight_vindicator.json`** (10 lvl, **Dual:** Devoted Spirit, Shadow Hand, Stone Dragon, White Raven `attaches_to_existing` + `divine` 8/10 on L2–5,7–10): *Divine Recovery* (L2, swift + 1 TU → recover 1 maneuver, immediately granted for Crusader), *Armored Stealth* (L5, ignore ACP on Hide), *Divine Impetus* (L7, free + 1 TU → `+1` swift action, RAW unlimited), *Divine Fury* (L9, free + 1 TU → `+4` sacred/profane attack + `+1d10` damage on strike).
7. **`shadow_sun_ninja.json`** (10 lvl, Setting Sun & Shadow Hand `attaches_to_existing`): *Monk Abilities* (L1, stacks with Monk via `classLevelStackingOverrides` + grants Monk AC/unarmed/Stunning Fist even at 0 Monk levels), *Touch of the Shadow Sun* (L1), *Flame of the Shadow Sun* (L2), *Light within Darkness* (L4), *Darkness within Light* (L5), *Void of the Shadow Sun* (L7), *Child of Shadow and Light* (L8), *Balance of Light and Dark* (L10).

### Step 6 — Authentic Live-Pipeline Tests, Content Parity & Verification
- Create `tests/dnd35e_tob_prestige_classes_m255.test.ts` exercising **real creation + chronological `applyLevelUpToActor` + real equipment + live Console/Cartridge hooks** across all 7 PrCs:
  1. **Prerequisite Gate Verification:** All 7 PrCs reject missing prereqs (e.g., Iron Heart strike+stance, Stone Dragon 2+1 stance, Devoted Spirit/Diamond Mind `disciplinesAny`, JPM arcane+strike+stance, RKV Wee Jas + Turn Undead + alignment, SSN 2nd-level+ Setting Sun/Shadow Hand) and accept qualifying builds built through `applyLevelUpToActor`.
  2. **Bloodclaw Master Live Flow:** Shifting (`+2 Str` + 2 `1d4` claws), Claws of the Beast (`1.0× Str` off-hand on paired kukris/daggers vs `0.5× Str` on non-TC shortsword), Superior TWF (`0` TWF penalty), Tiger Claw Synergy toggle (`+1` dodge AC vs `+10 ft` speed), Pouncing Strike & Rending Claws expending readied Tiger Claw maneuvers.
  3. **Bloodstorm Blade Live Flow:** Non-initiator half-IL progression, Throw Anything throwing a greatsword at 10-ft increment, Weapon Aptitude stacking `(Warblade + BSB) - 2` once for Fighter feats, Thunderous Throw (melee STR/1.5× 2H/Power Attack on thrown shot), Lightning Ricochet full iterative thrown attack, Blood Wind Ricochet & Blade Storm expending Iron Heart strike, Blood Rain bleed cleared by healing.
  4. **Deepstone Sentinel Live Flow:** Mountain Fortress Stance subsuming Stone Dragon stance + ending if moving >5 ft, Indomitable Redoubt keeping Stone Dragon stance active concurrently, Passwall SLA uses/day, Crashing Mountain Juggernaut, Stone Curse Will save → 0 non-fly speed, Dragon's Tooth pillar creation + dismissal, Awaken the Stone Dragon `12d6` + prone ignoring stability.
  5. **Eternal Blade Live Flow:** Blade Guide spawned via `companionGrant` (`HP = master`, `AC 18`, Fine, incorporeal, Fly 30 perfect), suppressing Eternal Blade abilities when destroyed and auto-respawning in `1d6` rounds; Eternal Training (enemy insight bonus vs temporary Diamond Mind/Devoted Spirit maneuver); Guided Strike ignoring DR; Armored Uncanny Dodge in heavy plate; Eternal Knowledge rank floor; Defensive Insight & Tactical Insight (`-Int` AC for ally attacker, NOT for Eternal Blade self); Island in Time immediate extra turn preserving initiative.
  6. **Jade Phoenix Mage Live Flow:** Dual advancement (Wizard arcane + Warblade martial initiator on L2–5,7–10), Arcane Wrath spell-slot sacrifice (`+4` atk / `+Nd10` dmg), Rite of Waking untrained Knowledge + death/fear saves, Mystic Phoenix Stance (+1 CL, +2 dodge AC, optional DR `2×N/evil`), Empowering Strike & Quickening Strike free metamagic on next arcane spell, Firebird Stance, Emerald Immolation `20d6` + extraplanar dismissal + `1d6`-round reformation without PC Game Over!
  7. **Ruby Knight Vindicator Live Flow:** Dual advancement (Cleric divine + Crusader martial initiator), Divine Recovery (recover + immediately grant for Crusader), Armored Stealth (0 Hide ACP in full plate), Divine Impetus RAW multiple extra swift actions in one round bounded by Turn Undead pool, Divine Fury (`+4` sacred vs profane for LE RKV + `+1d10` dmg).
  8. **Shadow Sun Ninja Live Flow:** Monk stacking (both Monk 2 / SSN 5 AND Swordsage 5 / SSN 5 with 0 Monk levels!), Touch of the Shadow Sun neg→pos alternation lock, Flame of the Shadow Sun cold resist → fire bolt charge, Light within Darkness & Darkness within Light counter-blindness, Void of the Shadow Sun hit-trigger → 8d6 cold burst + cooldown, Child of Shadow and Light round-start light↔darkness polarity flip, Balance of Light and Dark negative levels + expiry Con damage (NPC rises as hostile sunlight-immune vampire; PC hits Game Over).
- Run `bun scripts/audit-content-parity/index.ts` (assert 0 new parity findings), `bun scripts/map-codebase.ts` (0 SSOT errors), and full 8-stage `./verify.sh`.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Dual-Advancement Level-Up Ordering Trap (`jade_phoenix_mage` & `ruby_knight_vindicator`):**
   - At JPM/RKV levels 3, 5, 7, 9, a single level advances **both** `arcane`/`divine` spellcasting AND `martial_initiator` (`advancesSubsystems: ["arcane", "martial_initiator"]` + `advancesSpellcasting: "arcane"`). We must verify `prestige_advancement.ts` and `builder_levelup_prereq_context.ts` apply both `advancedPrestigeTargets.arcane` (or `.divine`) and `advancedPrestigeTargets.martial_initiator` without dropping either target or double-counting caster level!
2. **Stance Subsumption vs. `dual_stance` / *Indomitable Redoubt* Interaction:**
   - When an actor has `dual_stance` (Warblade 20 / Master of Nine 5) and enters a subsuming stance (*Mystic Phoenix Stance*), only **one** qualifying active stance is subsumed (the other remains active). When a Deepstone Sentinel reaches L3 (*Indomitable Redoubt*), `keepSubsumedActive: true` keeps the subsumed Stone Dragon stance's benefits active simultaneously while still cleanly exiting Mountain Fortress Stance if the Sentinel moves >5 ft in a round.
3. **Save/Load Round-Trip for `pendingReformations` & `stanceSubsumptions`:**
   - If the player saves while reforming from *Emerald Immolation* or mid-phase of *Touch of the Shadow Sun* / *Child of Shadow and Light*, `src/core/save.ts` must preserve `pendingReformations`, `stanceSubsumptions`, and `featurePhases` verbatim and `computeSafeNextEntityId` must scan `pendingReformations` so entity IDs are never recycled.
4. **Monk + Shadow Sun Ninja Zero-Regression Guarantee:**
   - Existing Monk tests (`monk.json`) rely on pure Monk levels 1–20 producing exact PHB unarmed dice (`1d6` → `2d10`), AC bonus (`+0` → `+4`), fast movement (`+10` → `+60`), and flurry (`-2/-1/0`, `1/2` extra attacks). Refactoring `monk.json` to use `resolveEffectiveStackedClassLevel` must preserve 100% bit-for-bit identical output for pure Monks while adding SSN stacking cleanly.
5. **Eternal Blade *Blade Guide* Uniqueness & Non-Combatant Invariants:**
   - The Blade Guide must never take autonomous attack actions, never trigger AoOs on movement (`trait:no_provoke_movement_aoo`), and must update its `maxHp` / base saves whenever the Eternal Blade levels up or changes max HP (`syncActorCompanionsAndFamiliars`).
6. **RTwP vs. Turn-Based Parity for *Island in Time* & *Emerald Immolation*:**
   - In RTwP mode, *Island in Time* resets the Eternal Blade's action cooldown to `0` and refreshes their round budget immediately (and triggers auto-pause if the player is the Eternal Blade); *Emerald Immolation* advances `pendingReformations` cleanly on the standard global turn tick shared by both Turn-Based and RTwP modes.

---

**Phase 2 Gate:** Please review `./docs/implementation_plan.md` and reply to approve (or request any adjustments) before we begin Phase 3 coding!
