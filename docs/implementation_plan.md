# Milestone 255.1a — Phase 2 Implementation Plan
## Unified Capability Execution Layer, Multi-Stance Console Upgrade, ToB Multiclass & Unified Prestige Advancement, Declarative Martial Primitives, Swordsage/Warblade Features & `master_of_nine` Proof PrC

> **Phase:** Phase 2 — Implementation Plan Pass (Solution Space & Concrete Architecture — Pass 2 Expanded)
> **Milestone:** Milestone **255.1a** (first step of `255.1a → 255.1b → 255.2 → 255.3 → 255.4`, updating `docs/MILESTONES.md`)
> **Confirmed Research:** `docs/research_notes.md` (Pass 2: Q1/Q2/Q3 confirmed + Unified Capability Execution + ToB Multiclassing & Unified Prestige Advancement + `master_of_nine` proof PrC)
> **Core Principles:**
> 1. **Unified Capability Architecture:** Spells, SLAs, Psionic Powers, Martial Maneuvers, Shadow Mysteries, Truename Utterances, and Pool/Feat Abilities share ONE effect-application engine, ONE active-status projection bridge, and ONE Validate→Commit action-economy gate — differing ONLY in **resource spent**, **classification** (`spell` | `sp` | `su` | `ex`), and **semantic tags**.
> 2. **Unified Prestige Advancement:** Spellcasting, Martial Initiator, Psionics, Shadow Magic, Pact Binding, and Incarnum PrCs share ONE slot-descriptor & target-map architecture (`advancedPrestigeTargets`) — zero per-subsystem proliferation.
> 3. **Pre-1.0 No Legacy Fallbacks:** Root-fix schemas, types, callers, and tests directly in lockstep. Zero legacy compatibility shims.

---

## Phase 2 Implementation Plan Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1 — Reuse contracts & explicit non-goals)
- [x] **SPOC & Reuse Table** (§2 — Step 1 Console/Capability/Prestige SPOCs scheduled first + Old-Brain Eviction)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3 — Zero content-ID branches, canonical schemas, "New Content Mod" Litmus Test)
- [x] **Cascading Effects & Dependency Check** (§4 — Downward `lint:arch` graph, clean schema migrations, UI/builder/validator parity)
- [x] **Authentic Live-Pipeline Test Strategy** (§5 — Real creation, multiclassing, Master of Nine PrC progression, equip, combat, saves, Antimagic)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§6 — 7 concrete traps & ordering guarantees resolved)

---

## 1. Console-First Composition & Polymorphic Units Re-Evaluation

### 1.1 Tier 1 Console Primitive — Multi-Slot Stance Groups (`src/systems/stance.system.ts`)
- **Canonical Shape Upgrade (Zero Legacy Fallbacks):**
  - `TacticalDoctrineComponent.activeStanceGroups`: `Readonly<Record<string, ReadonlyArray<string>>>` across `actor_components.types.ts`, `vocabularies.ts`, `stance.system.ts`, and all callers/tests.
  - `toggleConsoleStanceGroup(doctrine, groupId, stanceId, allowDeselect = false, maxConcurrent = 1)`: FIFO capacity cap (`appended.slice(appended.length - cap)`).
  - `trimConsoleStanceGroupToCapacity(doctrine, groupId, maxConcurrent)`: Pure helper trimming active stances down to the latest `maxConcurrent` entries when a temporary capacity buff (e.g., *Master of Nine* `Dual Stance`) expires!
  - `resolveActiveStancesInGroup(doctrine, groupId, options, fallbackToFirst): ReadonlyArray<string>` + `resolveActiveStanceInGroup(...)` returning `[0]`.
- **Explicit Non-Goals:** `stance.system.ts` never references `'martial_stance'`, `warblade`, or `master_of_nine`.

### 1.2 Tier 2 Unified Capability Execution & Status Projection Layer (`src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts`)
- **`resolveActiveStatusCapabilitySource(effectId, sysContent)`:** Single SPOC resolving `spell:*`, `psionic:*`, `maneuver:*`, `mystery:*`, `utterance:*`, or bare IDs into `{ capabilityKind, id, name, classification, effectBundle, effectUnits, weaponStrikeRiders, ruleOverrides }`, gating on `isOriginSuppressedByAntimagic(source.classification, inAntimagic)`.
- **`buildSyntheticCapabilitySpell(descriptor)` & `executeUnifiedCapabilityEffects(params)`:** Universal bridge adapting any capability's `effectUnits` / `effectBundle` onto `applyResolvedSpellEffectsToTarget` (`spell_cast_effects.ts`) and `executeAoESavePayloadLoop` (`aoe_save_payload_engine.ts`). Evicts `psionics_resolver.ts`'s private `buildSyntheticPowerSpell`.
- **`validateCapabilityActionCost` & `commitCapabilityActionCost`:** Rule #22 Validate→Commit action-economy gate across all action costs (`standard | move | full_round | swift | immediate | free | none`), honoring declarative `dual_boost_extra_swift_boost` when `effectTags` includes `'maneuver:boost'`.

### 1.3 Tier 2 Unified Prestige Advancement & Multiclass Initiator Layer (`src/rulesets/dnd35e/progression/prestige_advancement.ts` + `src/rulesets/dnd35e/combat/initiator.ts`)
- **Unified Slot Keys & Target Map (Zero Legacy Fallbacks):**
  ```ts
  export type PrestigeAdvancementSlotKey =
    | 'arcane'
    | 'divine'
    | 'any_spellcasting'
    | 'psionics'
    | 'shadow_magic'
    | 'pact_binding'
    | 'truenaming'
    | 'incarnum'
    | 'martial_initiator';
  ```
  - On `DnD35CharacterLevelRecord` & `LevelUpChoice`: replace `advancedSpellcastingClassIds?: ReadonlyArray<string>` with canonical `advancedPrestigeTargets?: Readonly<Partial<Record<PrestigeAdvancementSlotKey, string>>>`.
  - On `DnD35ClassProgressionRowSchema`: keep `advancesSpellcasting` AND add optional `advancesSubsystems?: ReadonlyArray<'psionics' | 'shadow_magic' | 'pact_binding' | 'truenaming' | 'incarnum'>`.
  - On `DnD35ClassInitiatorProfileSchema`:
    - `deckMode: z.enum(['standalone', 'attaches_to_existing']).default('standalone')`
    - `refreshPolicy: z.enum(['random_draw_auto_refresh', 'full_recovery_swift_attack', 'single_recovery_full_round', 'attaches_to_existing'])`
    - `initiatorLevelMode: z.enum(['base_class', 'full_prestige']).default('base_class')` (`base_class`: `1:1` for own class, `1/2` for other classes; `full_prestige`: `1:1` added to **every** base initiator class's IL per ToB p. 96!).
- **Unified Slot Resolver (`prestige_advancement.ts`):**
  - `getEligiblePrestigeAdvancementSlots(tracks, prcDef, nextPrcLevel, classRegistry)` produces slots for spellcasting (`arcane`/`divine`/`any_spellcasting`), table-advancing subsystems (`psionics`/`shadow_magic`/`pact_binding`/`truenaming`/`incarnum`), AND deck-attaching ToB PrCs (`martial_initiator` whenever `prcDef.initiatorProfile?.deckMode === 'attaches_to_existing'` and the level grants new maneuvers or bonus readied slots!).
  - `computeEffectiveSubsystemClassLevel(tracks, baseClassDef, slotKey, classRegistry, levelHistory)` generalizes `computeEffectiveClassCastingLevel` across all table-advancing subsystems!
- **Per-Class Initiator Level & Deck Attachment (`initiator.ts`):**
  - `computeClassInitiatorLevel(tracks, targetClassId, sysContent)`:
    - For a base initiator class `C`: `levels(C) + sum(full_prestige initiator PrC levels) + floor(otherLevels / 2)`.
    - For a `full_prestige` PrC (e.g. when selecting maneuvers during Master of Nine level-up attached to base class `B`): `computeClassInitiatorLevel(tracks, B, sysContent)` (or max across base classes if none specified).
    - For `'martial_study'` (non-adept): `max(1, floor(totalHD / 2))`.
  - `syncActorTacticalDecksAndDelayedBuffer`:
    - Builds one `TacticalDeckState` per `deckMode === 'standalone'` base initiator class (carrying `ownerClassId` / `deckId` and exact per-class `refreshPolicy`).
    - Accumulates maneuvers known & bonus readied slots from `deckMode === 'attaches_to_existing'` PrCs (like *Master of Nine*) into the chosen base initiator class's deck (`rec.advancedPrestigeTargets?.martial_initiator`, defaulting to the actor's sole base initiator class when unambiguous)!
    - `maneuver_resolver.ts` computes Initiator Level using the **owning deck's class** (`computeClassInitiatorLevel(tracks, owningClassId, sysContent)`), NOT a global flat sum!

### 1.4 Tier 2 Polymorphic Martial Registries (`maneuver_type_units.ts` & `maneuver_counter_units.ts`)
- **`MANEUVER_TYPE_UNITS: Readonly<Record<DnD35ManeuverType, ManeuverTypeUnit>>`** (`stance`, `strike`, `boost`, `counter`) under strict Rule #22 Validate → Execute → Commit:
  - **`stance`**: Validates known stance + `[Su]` Antimagic + optional `dual_stance_require_distinct_disciplines` rule override, computes `maxConcurrent = 1 + resolveTypedModifiers('max_concurrent_martial_stances')`, toggles via `toggleConsoleStanceGroup`, commits swift action.
  - **`strike`**: Validates granted card + `[Su]` Antimagic + reach/target/AoE; computes per-deck `initiatorLevel` + `maneuver_strike_attack` + `maneuver_strike_damage` (including `distinct_readied_maneuver_disciplines` formula!) + `maneuver_save_dc`; routes melee strikes through `resolveDnD35eMeleeAttack` and AoE/ranged/supernatural strikes through `executeUnifiedCapabilityEffects`; commits card & action cost.
  - **`boost`**: Validates granted card + `[Su]` Antimagic + swift action (or `dual_boost_extra_swift_boost` latch); applies `boostProfile` + `effectUnits` via `executeUnifiedCapabilityEffects`; consumes dual-boost latch if used; commits card & action cost.
  - **`counter`**: On hotbar click, toggles/arms its `reactionPolicies` entry on `TacticalDoctrineComponent`; off-turn firing dispatches through `MARTIAL_COUNTER_UNITS` and honors `counter_allows_free_stance_change` (*Master of Nine* Lv4 `Counter Stance`).
- **`MARTIAL_COUNTER_UNITS: Readonly<Record<DnD35CounterKind, MartialCounterUnit>>`**: Exhaustive registry for `skill_replaces_save`, `attack_replaces_ac`, `skill_replaces_ac`, `evade_step_or_teleport`, `immediate_buff_or_effect`, `counter_melee_strike`, `reroll_attack_or_save`, `deflect_or_redirect_attack`.

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Step 1a:** Multi-slot stance groups & trimming | **Extend** `src/systems/stance.system.ts` (`activeStanceGroups: Record<string, ReadonlyArray<string>>`, `resolveActiveStancesInGroup`, `toggleConsoleStanceGroup`, `trimConsoleStanceGroupToCapacity`) | All 15+ Tier 1 & Tier 2 callers + status-expiration hook in `status-effect.system.ts` / turn tick | Evicts single-string limitation; zero legacy fallback shims. |
| **Step 1b:** Active martial stances lookup | **Replace** `resolveActiveMartialStanceDefinition` with plural `resolveActiveMartialStanceDefinitions(state, actorId, sysContent)` in `maneuver_healing.ts` (Antimagic-aware) | All 8 fragmented martial-stance sites (`dag_adapter`, `active_effects`, `passive_aura`, `semantic_tags`, `maneuver_healing`, `strike_on_hit_damage`, `dnd35e_ui_hotbar`, `DnD35eSheetAttacksCol`) | Consolidates 8 inline reads + enforces `[Su]` Antimagic on stances. |
| **Step 1c:** Unified capability execution & status projection | **Create** `src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts` | `dnd35e_dag_adapter.ts`, `strike_on_hit_damage.ts`, `psionics_resolver.ts`, `maneuver_type_units.ts`, `maneuver_counter_units.ts`, `strike_on_hit_effects.ts` | Evicts spell-only status scans & private `buildSyntheticPowerSpell`. |
| **Step 1d:** Unified Prestige Advancement & Multiclass IL | **Replace/Extend** `prestige_casting.ts` → `prestige_advancement.ts` (`advancedPrestigeTargets`, `getEligiblePrestigeAdvancementSlots`) + fix `initiator.ts` (`computeClassInitiatorLevel`, `deckMode`, distinct recovery policies) | `level_ledger.ts`, `ledger_history_accumulator.ts`, `ledger_features_spells.ts`, `builder_levelup_*`, `DnD35eLevelUpClassStep.tsx`, `dnd35e_level_up_tabs.ts`, `maneuver_resolver.ts`, `warblade.json`, `swordsage.json`, `crusader.json`, `master_of_nine.json` | Evicts `advancedSpellcastingClassIds` silo & fixes Warblade/Swordsage multiclass IL & PrC deck bugs. |
| **Step 2:** Combat modifiers (`crit_confirm`, AoO attacker tags, flanked/flat-footed marginal dmg, maneuver opposed bonuses) & `distinct_readied_maneuver_disciplines` formula | **Extend** `attack_roll.ts`, `combat_exchange_roll_phase.ts`, `dnd35e_melee_helpers.ts`, `strike_on_hit_damage.ts`, `dynamic_formulas.ts`, `prerequisites.ts` | `warblade.json`, `master_of_nine.json`, all melee/AoO exchanges & combat maneuvers | Zero class-ID branches in combat math. |
| **Step 3:** Parameterized `discipline_focus` class choice | **Extend** `DnD35ClassFeatureDetailSchema` (`parameterizedChoice`), `DnD35EntityData` / `DnD35CharacterLevelRecord` (`classFeatureChoiceValues`), ledger & builder | `swordsage.json` (all 5 `discipline_focus_*` features) | Zero Swordsage hardcoding; generic `{choice}` template emission. |
| **Step 4:** Polymorphic Maneuver & Counter execution + Per-Deck Recovery | **Create** `maneuver_type_units.ts`, `maneuver_counter_units.ts`; **Extend** `maneuver_resolver.ts`, `ability_handlers_combat.ts`, `immediate_reactions.ts`, `saving_throw_resolver.ts`, `dnd35e_ui_hotbar.ts` | All stances, strikes, boosts, counters, Warblade swift full-recovery, Swordsage full-round single recovery, Swordsage `dual_boost`, Mo9 `counter_stance` | Evicts `Unsupported maneuver type` dead-end & integrates counters into M254c reactions. |

**Old-Brain Eviction:**
1. Delete private `buildSyntheticPowerSpell` in `psionics_resolver.ts` → route to `capability_effect_bridge.ts`.
2. Delete spell-only status scans in `dnd35e_dag_adapter.ts:1249–1278` & `strike_on_hit_damage.ts:170–181` → route to `resolveActiveStatusCapabilitySource`.
3. Replace `advancedSpellcastingClassIds` across `src/` and `tests/` with canonical `advancedPrestigeTargets` (zero legacy dual-field fallback!).
4. Replace single-string `activeStanceGroups` across `src/` and `tests/` with `ReadonlyArray<string>` (zero legacy string fallback!).
5. Replace `'action_recovery'` in `warblade.json` / `swordsage.json` with `'full_recovery_swift_attack'` / `'single_recovery_full_round'`.
6. Replace imperative `if (maneuverType === ...)` chain in `maneuver_resolver.ts` with `MANEUVER_TYPE_UNITS[maneuverDef.maneuverType]`.

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Imperative Shortcut | Chosen Generic / Polymorphic Unit / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Warblade `battle_ardor` / `battle_cunning` / `battle_mastery` / `battle_skill` / `stance_mastery` | `if (hasFeature(...))` combat branches | Pure JSON `StatModifier`s (`crit_confirm`, flanked/flat-footed melee `damage`, `attack:aoo` `attack`/`damage`, 6 maneuver targets, `max_concurrent_martial_stances`) | **Yes** |
| Swordsage `discipline_focus_*` (×5), `dual_boost`, `sense_magic` | Hardcoded Swordsage fields/checks | Generic `parameterizedChoice` (`{choice}` templates), `poolAction` (`dual_boost_extra_swift_boost`), Spellcraft modifier | **Yes** |
| Master of Nine `dual_stance`, `perfect_form`, `counter_stance`, `mastery_of_nine` | `if (classId === 'master_of_nine')` | Daily pool status (`max_concurrent_martial_stances +1` + `dual_stance_require_distinct_disciplines`), `maneuver_save_dc +1`, `counter_allows_free_stance_change`, `maneuver_strike_attack +2` + `valueFormula: { kind: 'distinct_readied_maneuver_disciplines' }` | **Yes** |
| Master of Nine Prerequisites (6 distinct maneuver disciplines; 4 key skills at 10+ ranks) | Hardcoded PrC prereq check | Generic AST nodes in `prerequisites.ts`: `min_distinct_maneuver_disciplines` and `min_skills_at_ranks` (`{ skills: string[], minRanks: number, count: number }`) | **Yes** |
| Multiclass IL & PrC Deck Attachment | `if (classId === 'master_of_nine')` or flat IL sum | `initiatorProfile.deckMode: 'standalone' \| 'attaches_to_existing'` + `initiatorLevelMode: 'base_class' \| 'full_prestige'` + `advancedPrestigeTargets.martial_initiator` | **Yes** |
| Boosts, Counters, AoE/Elemental Strikes | Per-maneuver switches | `boostProfile`, `counterProfile` (`MARTIAL_COUNTER_UNITS`), extended `strikeProfile` + unified `effectUnits` | **Yes** |

**Hot-Loop Discipline:** Zero uncached Zod `.parse()` in turn/DAG/combat loops; all schemas parsed once at load/editor boundaries.

---

## 4. Cascading Effects & Dependency Check

- **Downward `lint:arch` Graph (Zero Cycles):**
  - `src/types/components/actor_components.types.ts` & `src/types/campaign/vocabularies.ts` → `src/systems/stance.system.ts`
  - `src/rulesets/dnd35e/types/system/maneuver_system.types.ts` imports `DnD35SpellEffectUnitSchema` from `spell_system.types.ts` (acyclic — `spell_system.types.ts` does not import `maneuver_system.types.ts`).
  - `src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts` imports `spell_cast_effects.ts`, `aoe_save_payload_engine.ts`, `action_economy.ts`, `antimagic_zone.ts` (does NOT import `dnd35e_dag_adapter.ts` or `maneuver_resolver.ts`).
  - `src/rulesets/dnd35e/progression/prestige_advancement.ts` (leaf progression module, replacing/re-exporting `prestige_casting.ts` helpers — zero upward imports).
  - `src/rulesets/dnd35e/combat/maneuver_counter_units.ts` receives hooks via context (matching `reaction_orchestrator.ts` — zero cycle with `immediate_reactions.ts`).
- **Cascading Migration Lists Verified by Grep:**
  - `activeStanceGroups`: 15 `src/` files + test fixtures (updated directly to `ReadonlyArray<string>`).
  - `advancedSpellcastingClassIds` → `advancedPrestigeTargets`: 8 `src/` files (`prestige_advancement.ts`, `ledger_features_spells.ts`, `dnd35e.types.ts`, `builder_levelup_record.ts`, `builder_levelup_validation.ts`, `builder_levelup_prereq_context.ts`, `builder_types.ts`, `DnD35eLevelUpClassStep.tsx`, `dnd35e_level_up_viewmodel.ts`, `dnd35e_level_up_tabs_vm.ts`, `dnd35e_level_up_tabs.ts`) + 5 test files (`tome_of_battle_maneuvers.test.ts`, `classes_smites_companions.test.ts`, `multiclass_builder.test.ts`, `l20_triel_remi_myn_benchmark.test.tsx`, `m222c3_prestige_classes_epic.test.ts`).
  - `system_content_maneuver_ids.ts` extracted from `system_content_files.ts`, and `master_of_nine` added to `CLASS_IDS` in `system_content_files.ts`.

---

## 5. Authentic Live-Pipeline Test Strategy

New integration test suite `tests/dnd35e/m255_1a_unified_martial_primitives.test.ts` exercising **real gameplay entry points** (zero synthetic `DnD35EntityData` shortcut blobs):
1. **Warblade Progression (Lv1 → Lv20 via `applyCharacterCreationToPlayer` + chronological `applyLevelUpToActor` + real weapon equip):**
   - `battle_ardor` (`+Int` insight crit confirm only), `battle_cunning` (`+Int` insight melee damage vs flanked/flat-footed only), `battle_mastery` (`+Int` insight AoO attack+damage only), `battle_skill` (`+Int` insight on opposed trip/bull_rush/disarm/feint), `stance_mastery` (2 concurrent stances active + FIFO rotation on 3rd), Warblade swift full-recovery (`full_recovery_swift_attack`).
2. **Swordsage Progression (Lv1 → Lv17+ via real creation & level-up):**
   - `discipline_focus_weapon_focus` (Lv1), `discipline_focus_insightful_strike` (Lv4 & Lv12), `discipline_focus_defensive_stance` (Lv8 & Lv16), `sense_magic`, `dual_boost` (2 Swift Boosts in 1 round using 1 swift action + 1 daily charge; 3rd boost blocked), Swordsage full-round single-maneuver recovery (`single_recovery_full_round`).
3. **ToB Multiclassing & `master_of_nine` Prestige Class Live Progression:**
   - **Warblade 6 / Swordsage 4 multiclass:** Verify Warblade IL = `8` (`6 + floor(4/2)`), Swordsage IL = `7` (`4 + floor(6/2)`), two separate Tactical Decks with distinct recovery policies, and initiating from Warblade deck uses IL 8 while Swordsage deck uses IL 7!
   - **Swordsage / Warblade → Master of Nine 1..5:**
     - Real prerequisite enforcement (`min_distinct_maneuver_disciplines: 6`, `min_skills_at_ranks: 4 skills @ 10`, 5 required feats).
     - `advancedPrestigeTargets: { martial_initiator: 'warblade' }` attaches Master of Nine's new maneuvers & `+1` readied/level onto the `warblade_maneuvers` deck (NO separate `master_of_nine` deck created!) while adding full `+5` Master of Nine levels to BOTH Warblade IL and Swordsage IL!
     - `dual_stance` (Lv2): Activates 2 concurrent stances from **distinct disciplines** (rejects 2 stances from the same discipline!), and when `dual_stance_active` expires, trims back to 1 stance!
     - `perfect_form` (Lv3): `+1` maneuver save DC verified on live save maneuver!
     - `counter_stance` (Lv4): Triggering an armed counter switches stance off-turn without costing an extra action!
     - `mastery_of_nine` (Lv5): `+2` strike attack + `+N` strike damage equal to distinct readied maneuver disciplines!
4. **Unified Capability Execution, Boosts, Counters & Antimagic Parity:**
   - `burning_blade` (`[Su]` Boost): Applies `maneuver:burning_blade` status → live melee hit deals `1d6 + IL` fire damage via `resolveActiveStatusCapabilitySource` → suppressed in Antimagic Field (while `[Ex]` boost survives!).
   - `moment_of_perfect_mind` (`[Ex]` Save Counter): Armed in `reactionPolicies` → live `resolveActorSavingThrow` replaces Will save with Concentration check, expends immediate action + deck card atomically!
   - `wall_of_blades` (`[Ex]` AC Counter): Armed in `reactionPolicies` → live incoming melee attack rolls attack roll to replace AC, deflects hit, expends immediate action + deck card!
   - `hatchlings_flame` (`[Su]` AoE Strike): Executes via `executeUnifiedCapabilityEffects` + `executeAoESavePayloadLoop` (fire cone, Reflex half, suppressed in Antimagic Field).
   - Rule #22 Atomicity: Blocked initiation leaves deck and action budget untouched.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Trap 1 — `battle_cunning` Double-Counting on Base `damage`:** Compute marginal delta in `strike_on_hit_damage.ts` (`resolveTypedModifiers` with flanked/flat-footed tags minus without), mirroring `computeMarginalConditionalSaveBonus` in `saving_throw_resolver.ts`.
2. **Trap 2 — `dual_stance` Expiration Trimming:** When `dual_stance_active` expires during `tickStatusEffects`, re-evaluate `max_concurrent_martial_stances` and invoke `trimConsoleStanceGroupToCapacity` so the actor cannot illegally keep 2 stances active after Dual Stance rounds end.
3. **Trap 3 — `dual_stance` Distinct-Discipline Gate vs Permanent `stance_mastery`:** If the actor has BOTH `stance_mastery` (permanent, any 2 stances) and `dual_stance`, only enforce `dual_stance_require_distinct_disciplines` when the 2nd stance slot comes solely from `dual_stance_active` (i.e., `baseMaxStances < 2`).
4. **Trap 4 — `dual_boost` Swift Action Economy:** `dual_boost` pool activates as a `free` action granting 1-round `dual_boost_active` (`dual_boost_extra_swift_boost`). First boost spends normal swift action; second boost in the same round sees `dual_boost_extra_swift_boost`, waives swift cost, and consumes `dual_boost_active`.
5. **Trap 5 — Per-Deck IL on Cross-Class Maneuvers:** If a Warblade/Swordsage knows a maneuver in their Warblade deck (attached via Master of Nine), `maneuver_resolver.ts` resolves `owningDeck.ownerClassId` (`'warblade'`) and computes `computeClassInitiatorLevel(tracks, 'warblade', sysContent)` so IL is always exact for the deck that launched the maneuver!
6. **Trap 6 — Updating Existing PrC Tests for `advancedPrestigeTargets`:** All 5 existing PrC tests (`multiclass_builder.test.ts`, `tome_of_battle_maneuvers.test.ts`, `classes_smites_companions.test.ts`, `l20_triel_remi_myn_benchmark.test.tsx`, `m222c3_prestige_classes_epic.test.ts`) will be updated cleanly to `advancedPrestigeTargets` with zero legacy shims.
7. **Trap 7 — `lint:parity` Gate:** Prune all 7 `M255.1` rows from `docs/dnd35e/content_parity_allowlist.json` and update `docs/dnd35e/CONTENT_PARITY_REPORT.md` so `[5d/8] lint:parity` passes with 0 errors and 0 stale rows.

---

## 7. Concrete Step-by-Step Implementation Order

1. **Step 1 — Tier 1 Multi-Slot Stance Upgrade & Martial Stance SPOC:**
   - Update `actor_components.types.ts`, `vocabularies.ts`, `stance.system.ts`, all 15+ callers, and `maneuver_healing.ts` (`resolveActiveMartialStanceDefinitions` with Antimagic filtering).
   - Wire `trimConsoleStanceGroupToCapacity` when timed stance-capacity buffs expire.
2. **Step 2 — Unified Capability Execution Layer (`src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts`):**
   - Implement `resolveActiveStatusCapabilitySource`, `buildSyntheticCapabilitySpell`, `executeUnifiedCapabilityEffects`, `validateCapabilityActionCost`, `commitCapabilityActionCost`.
   - Route `dnd35e_dag_adapter.ts`, `strike_on_hit_damage.ts`, and `psionics_resolver.ts` through it (evicting private `buildSyntheticPowerSpell` & spell-only status scans).
3. **Step 3 — Unified Prestige Advancement (`prestige_advancement.ts`) & ToB Multiclassing (`initiator.ts`):**
   - Upgrade `prestige_casting.ts` → `prestige_advancement.ts` (`PrestigeAdvancementSlotKey`, `advancedPrestigeTargets`, `getEligiblePrestigeAdvancementSlots`, `computeEffectiveSubsystemClassLevel`) and update all 8 `src/` callers + 5 test files.
   - Fix `computeClassInitiatorLevel` (base vs `full_prestige` IL math), add `deckMode: 'standalone' | 'attaches_to_existing'`, split `refreshPolicy` (`full_recovery_swift_attack` vs `single_recovery_full_round`), attach PrC maneuvers/readied slots to target base deck in `syncActorTacticalDecksAndDelayedBuffer`, and add `min_distinct_maneuver_disciplines` & `min_skills_at_ranks` predicates to `prerequisites.ts` + `distinct_readied_maneuver_disciplines` formula to `dynamic_formulas.ts`.
4. **Step 4 — Extended `DnD35ManeuverDefinitionSchema` & Split `MANEUVER_IDS`:**
   - Extract `system_content_maneuver_ids.ts`, extend `maneuver_system.types.ts` with `boostProfile`, `counterProfile`, `effectUnits`, extended `strikeProfile`, and expanded `range`/AoE fields.
5. **Step 5 — Combat Modifiers (Warblade), `parameterizedChoice` (Swordsage) & Class JSONs:**
   - Wire `crit_confirm` (`attack_roll.ts`, `combat_exchange_roll_phase.ts`), `attackerEffectTags` (`dnd35e_melee_helpers.ts`, `dnd35e_combat_adapter.ts`), flanked/flat-footed marginal damage (`strike_on_hit_damage.ts`), verify combat maneuver modifier forwarding, and wire `parameterizedChoice` (`classFeatureChoiceValues`) in ledger/builder/UI.
   - Update `warblade.json`, `swordsage.json`, `crusader.json`, and author `master_of_nine.json` (registered in `system_content_files.ts`).
6. **Step 6 — Polymorphic Maneuver & Counter Execution (`maneuver_type_units.ts`, `maneuver_counter_units.ts`) + Recovery Actions:**
   - Implement `MARTIAL_COUNTER_UNITS` + wire into `immediate_reactions.ts`, `saving_throw_resolver.ts`, and `combat_exchange_roll_phase.ts`.
   - Implement `MANEUVER_TYPE_UNITS` (`stance`, `strike`, `boost`, `counter`) + refactor `maneuver_resolver.ts`, `ability_handlers_combat.ts`, and `dnd35e_ui_hotbar.ts` (including per-deck recovery actions & counter reaction policy projection).
7. **Step 7 — 4 Proof Maneuvers, Allowlist Pruning, `MILESTONES.md`, Tests, SSOT & 8-Stage Verification:**
   - Author `burning_blade.json`, `moment_of_perfect_mind.json`, `wall_of_blades.json`, `hatchlings_flame.json`.
   - Prune all 7 `M255.1` rows from `docs/dnd35e/content_parity_allowlist.json` & refresh `CONTENT_PARITY_REPORT.md`.
   - Update `docs/MILESTONES.md` (`255.1a`, `255.1b`, `255.2`, `255.3`, `255.4`).
   - Add `tests/dnd35e/m255_1a_unified_martial_primitives.test.ts`, update `docs/ssot/ssot_*.json` + regenerate `docs/SSOT_*.md`, and run all 8 stages of `./verify.sh`.
