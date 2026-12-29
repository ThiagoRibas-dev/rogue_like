# Implementation Plan — Milestone 253: Codebase Evaluation & Taxonomy-Branching Audit (Phase 66)

> **Status:** Phase 4 — Implemented & Verified
> **Confirmed Scope:** Pure documentation, architectural audit report, and concrete `Milestone 254a–254f` backlog breakdown (**zero `src/` or JSON edits in M253**). All 10 verified live bugs (`B1`–`B10`) and behavioral-trait refactors (including **Option B**: additive `power.effectUnits` delegation inside `M254b`) are explicitly scoped, sequenced, and assigned to `M254a`–`M254f`.

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Generalizations Against Concrete Design** (Section 1)
- [x] **SPOC & Reuse Table** (Section 2)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 3)
- [x] **Cascading Effects & Dependency Check** (Section 4)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 6)

---

## 1. Re-Evaluate Generalizations Against Concrete Design

Because Milestone 253 defines the architectural blueprint for **Phase 66 (`M254a`–`M254f`)**, each proposed generalization is re-tested here at the file/contract level with explicit **Reuse Contracts** and **Explicit Non-Goals** before locking it into `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md` and `docs/MILESTONES.md`:

| Milestone | Concrete Primitive / Strategy Contract | Tier | Reuse Contract | Explicit Non-Goals (Where to Stop) |
| --- | --- | --- | --- | --- |
| **`M254a`** | `StatusStackingMode` + single metadata merge helper (`status_apply.ts`); `evaluateStatusTemporalStep` (`status_tick.ts`); `validateActivationBudget` / `commitActivationBudget` (`activation_budget.ts`); `activateConsumableItem` + `consumeItemChargeOrRemove`; `queueDamageInstance` | **Tier 1 Console** | Shared by Classic, D&D 3.5e, and all campaign JSON items/statuses/triggers. Guarantees zero dropped fields on refresh (B1), strict Rule #22 on traps/abilities/items (B2/B3/B8), and single damage-queue append (12 sites). | Do **not** move D&D 3.5e affliction recovery (`consecutive_saves`/`magic_only`) or spell-trigger/UMD wand checks into Tier 1. |
| **`M254b`** | `resolvePoolActionBehaviorProfile(poolAction)` + `POOL_ACTION_STRATEGIES` (`{ validate, execute, commit? }`); expanded `resolveCapabilityBehaviorProfile` (`spellcasting.ts`) + `isOriginSuppressedByAntimagic` (`provenance.ts`); `synthesizeRaceFromProgressionTier`; shared `computeScalingRangeFt` / `buildDnD35eTargetingSpec` / DAG save helper; additive `power.effectUnits` → `applyResolvedSpellEffectsToTarget` delegation (`psionics_resolver.ts`, **Option B**); `SHADOW_MYSTERY_CATEGORY_PROFILES`, `TRUENAME_LEXICON_DC_STRATEGIES`, `PACT_AUGMENTATION_SPECS`, `classifyDnD35eItemRole` | **Tier 2 Cartridge** | Eliminates 75+ scattered `poolAction.kind` checks (10 files), 19 capability/AMF bypasses, 5 Magic/Psionics/Wish Rule #22 bugs (B5/B6), and unlocks pure-JSON XPH power authoring for `M255.3` via optional `power.effectUnits`. | Do **not** push d20 pool actions, Vancian/Psionic/Shadow/Truename/Pact laws into Tier 1. Do **not** break existing flat psionic power fields (`damageDice`, `healDice`, `modifiers`, `appliesStatusId`) — `effectUnits` is strictly additive. |
| **`M254c`** | `evaluateReactionCandidates` orchestrator (`immediate_reactions.ts`, `lethal_interception.ts`, `roll_intervention.ts`); `COMBAT_MANEUVER_PROFILES` (`maneuvers_conditions.ts`); unified AoE/save/evasion/payload engine (`breath_weapon_resolver.ts`); shared Melee/Ranged pre/post strike phases (`combat_exchange_*.ts` + `dnd35e_ranged_adapter.ts`); `resolveIntentActionCostProfile` (`dnd35e_turn_budget.ts`); shared aura footprint-distance + AMF helper | **Tier 2 Cartridge** | Collapses 8 parallel reaction loops, 20 `maneuver ===` checks, 2 parallel breath/special-attack pipelines, and Melee/Ranged drift; fixes B9 Rule #22 melee/maneuver budget leaks. | **Keep As-Is:** Do **not** merge Passive DAG Auras (`dnd35e_passive_aura_helper.ts`), Save-Gated Proximity Auras (`proximity_aura_resolver.ts`), and Tile-Field Spell Auras (`dnd35e_lifecycle_adapter.ts`) — distinct evaluation horizons. Keep `ON_HIT_RIDER_STRATEGIES`, `declarative_strike_riders.ts`, `split_move_attack.ts`, `attack_roll.ts` as-is. |
| **`M254d`** | `resolveFieldBehaviorProfile` (`field.system.ts`), `FLUID_BEHAVIOR_PROFILES` (`fluid_physics.ts`), `CROSSING_BEHAVIOR_PROFILES` (`crossing.system.ts`), declarative `FieldDefinition.hazardProfile` + `TOOL_APPLY_STRATEGIES` (`floor_hazard_*.ts`, `dungeon_skill_verbs.ts`), extended `material_registry.ts` + data-driven `special_materials.ts`, tag-driven `corpse.system.ts` harvest defaults | **Tier 1 (traits) + Tier 2 (d20 checks)** | Eliminates 15+ `fieldType.includes(...)` sniffs, magic `=== 2` magma literal, hardcoded `'frozen ice sheet'` expiry text, 4× hazard tag copies, 3× `switch (material)` blocks, and 11 `creatureType` leaks in Tier 1 `corpse.system.ts`. | Keep D&D 3.5e foot-AC/Balance/ACP/ASF formulas in Tier 2; Tier 1 stores only ruleset-agnostic chemistry/physics/material traits. |
| **`M254e`** | `resolveSocialActionBehaviorProfile(def)` + `SecretHookHandler` strategy map + `resolveSecretCategoryProfile` (`social_action_executor.ts`, `dialogue.system.ts`); `resolveCompanionStanceProfile` + `resolveControllerRoleProfile`; unified `resolveMentalBreakKinds` / `resolveInspirationKinds` + stateful `BEHAVIOR_REGISTRY` (`ai.system.ts`); `resolveQuestObjectiveBehaviorProfile`; shared `resolveEventPropagationContext` (`gossip.system.ts` + `knowledge.system.ts`) | **Tier 1 Console** | Removes 31 content-ID checks, 24 stance/role checks, 3-file quest scatter, Gossip/Knowledge drift; fixes live `Tantrum` bug (B7) and Social/Religion Rule #22 item/hook leaks (B4). | Do **not** turn social actions into an arbitrary scripting VM. Keep `psychology/needs`, `crime`, `reputation`, `disguise`, `shop`, `nemesis`, `scheme`, `macro`, `rivalry`, `QUEST_REWARD_APPLIERS`, and Utility AI response curves untouched. |
| **`M254f`** | `VerbHandlerDescriptor` registry (`{ match, requiresReach, isValid, execute }`) decomposing `apply.system.ts` (1,293 LOC) + minor cleanups (`SITE_DELTA_BEHAVIOR_PROFILES` in `site_materializer.ts`, `durability.system.ts` role/trigger lookup maps, `classic_stats.ts` shared accumulator, `resolveItemDisplayName` / `collectConeTiles` / `isOffensiveItemEffect` / `rollDeterministicDice` hygiene) | **Tier 1 Console (+ `classic_stats.ts`)** | Eliminates the 1,293-line mirrored verb waterfall (`processApplyIntent` + `collectRawValidVerbsForTarget`) and remaining minor duplications. | Keep `activeRuleset.resolveApplyIntent` IoC boundary intact; do **not** pull D&D 3.5e dungeon skill verbs into Tier 1. |

---

## 2. SPOC & Reuse Table (Milestone 253 Deliverables)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites / Consumers Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Permanent Phase 66 Audit Reference** | **Create:** `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md` | Referenced by `docs/MILESTONES.md` (`M253`, `M254a`–`M254f`) and `docs/DECISIONS.md` (Decision 36) | Prevents losing file/line evidence, bug IDs `B1`–`B10`, and "Keep As-Is" guardrails when future milestones overwrite `docs/research_notes.md`. |
| **Milestone Roadmap & Phase 66 Task Breakdown** | **Extend:** `docs/MILESTONES.md` (`L3204–L3218`) | Project tracking across Phase 66 (`M253`, `M254a`–`M254f`) and Phase 67 (`M255`–`M256`) | Replaces ambiguous `Milestone 254+: TBD` placeholder with 6 topologically ordered, self-contained milestones while keeping `M255`/`M256` IDs frozen for `content_parity_allowlist.json`. |
| **Architectural Rationale & Guardrails** | **Extend:** `docs/DECISIONS.md` (**Decision 36**) | Future agents/reviewers checking why specific subsystems are refactored vs. explicitly kept as-is | Prevents future over-abstraction of clean discriminated-union dispatchers and horizon-distinct aura resolvers, and documents `M254a–f` allowlist-preserving numbering. |

---

## 3. Declarative Purity & Canonical Schema Audit

Milestone 253 introduces **zero code or JSON schema edits**. Instead, it codifies the declarative purity contract enforced across `M254a`–`M254f`:

| Future Behavior (`M254a`–`M254f`) | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Custom social / taming / political actions (`M254e`) | Adding more `actionId === '...'` branches to `social_action_executor.ts` | Optional behavioral traits on `SocialActionDefinition` + single-point `resolveSocialActionBehaviorProfile(def)` fallback | **Yes** |
| Custom tiered monster races (`M254b`) | Adding `else if (kind === 'giant')` to `race_hydrator.ts` | Single generic `synthesizeRaceFromProgressionTier` driven by `creatureTypes[raceDef.creatureType]` + `rhdProgression.tiers` | **Yes** |
| Custom psionic powers with fields/summons/dispels (`M254b`, Option B) | Re-implementing spatial fields, summons, dispels, and overlays inside `psionics_resolver.ts` | Optional additive `effectUnits?: DnD35SpellEffectUnit[]` on `DnD35PsionicPowerDefinition` delegating to `applyResolvedSpellEffectsToTarget` | **Yes** |
| Custom elemental / hazard fields & special materials (`M254d`) | Extending `fieldType.includes(...)` sniffs or `switch (material)` blocks | `FieldDefinition.hazardProfile` / `resolveFieldBehaviorProfile` + `material_registry.ts` traits | **Yes** |
| Custom wizard bonus item-creation feats & affliction variants (`M254b`) | Appending literal IDs to `WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS` or `kind === 'poison'` checks | `featCategory` / tag predicate + `resolveAfflictionBehaviorProfile(affDef)` | **Yes** |

---

## 4. Cascading Effects & Dependency Check

| Planned File Edit | Upstream | Downstream | Lateral / Verification Impact |
| --- | --- | --- | --- |
| **Create** `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md` | Synthesizes confirmed `docs/research_notes.md` & 4 domain audit scans | Reference guide for `M254a`–`M254f` research/planning phases | Zero code/bundle/SSOT impact (`scripts/map-codebase.ts` only scans `src/`). |
| **Edit** `docs/MILESTONES.md` (`L3204–L3218`) | Marks M253 (`253.1`, `253.2`) `✅`; expands `254+` into `254a`–`254f` | Guides execution order into Phase 67 (`M255`–`M256`) | **Zero impact on `docs/dnd35e/content_parity_allowlist.json`**, `CONTENT_PARITY_REPORT.md`, `content_parity_baseline.json`, or `tests/scripts/audit_content_parity.test.ts` because `M255.1`–`M255.4` and `M256` keep exact IDs. |
| **Edit** `docs/DECISIONS.md` (append Decision 36) | Records non-obvious Phase 66 boundaries & Option B rationale | Consulted in Phase 1 of every future milestone (Rule #4) | Zero runtime or validator impact. |

---

## 5. Authentic Live-Pipeline Test Strategy

- **For Milestone 253 (this commit):** Zero `.ts` or `.json` files are modified, so no new unit/integration test file is added in M253. We will still run the full **8-stage `.\verify.bat`** (including `[5d/8] lint:parity` and `[6/8] bun test` across all 1,296 tests + `[8/8]` campaign/SSOT validator) to confirm zero broken references, zero formatting/lint regressions, and 100% green parity baseline before concluding.
- **For `M254a`–`M254f` (codified in the Audit Report & `MILESTONES.md`):** Each milestone explicitly mandates an authentic live-pipeline regression test file (`tests/dnd35e/m254a_*.test.ts` through `m254f_*.test.ts`) verifying every fixed live bug (`B1`–`B10`), Rule #22 clean-state failure retention, a "New Content Mod" custom JSON entry test (proving zero `.ts` edits needed), and save/load serialization round-trips.

---

## 6. Exact Planned File Edits (Detailed Snippets / Diffs)

### Step 1 — Create `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`
Standalone permanent evaluation report with 8 structured sections:
1. **Audit Scope & Methodology** (350+ files across 4 domains; M234 `affliction_profile.ts` & M250 `item_activation.ts` reference archetypes).
2. **Verified Live Bugs Ledger (`B1`–`B10`)** — exact file paths, line ranges, root causes, and assigned remediation milestones (`M254a`/`M254b`/`M254c`/`M254e`).
3. **Domain-by-Domain Taxonomy Smell & Duplication Inventory** — full file/line evidence tables for:
   - Domain A: Tier 1 Core Console (`status/`, `effects/`, `trigger/`, `apply.system.ts`, `field.system.ts`, `physics/`, `crossing.system.ts`, `corpse.system.ts`, `site_materializer.ts`, `durability.system.ts`)
   - Domain B: Tier 2 Magic, Alternate Systems, Progression, Families, Builder & UI (`poolAction.kind`, `CAPABILITY_RULES`, `race_hydrator.ts`, `shadow_magic.ts`, `truename_magic.ts`, `pact_magic*.ts`, `psionics_resolver.ts`, `wish_effect_resolver.ts`, `builder_feats.ts`, `types/system/` enums)
   - Domain C: Tier 2 Combat, Equipment, Skills, Cartridge & Classic (`pool_ability_resolver.ts`, `immediate_reactions.ts`, `lethal_interception.ts`, `roll_intervention.ts`, `dnd35e_ranged_adapter.ts`, `breath_weapon_resolver.ts`, `maneuvers_conditions.ts`, `floor_hazard_*.ts`, `special_materials.ts`, `dungeon_skill_verbs.ts`, `dnd35e_turn_budget.ts`, `classic_stats.ts`)
   - Domain D: Tier 1 AI, Social, Faction & Narrative (`social_action_executor.ts`, `dialogue.system.ts`, `companion_targeting.ts`, `companion_commands.system.ts`, `ai.system.ts`, `thoughts.system.ts`, `preferences.system.ts`, `quest.system.ts`, `procedural-quest.system.ts`, `settlement_hubs.ts`, `gossip.system.ts`, `knowledge.system.ts`, `religion.system.ts`, `succession.system.ts`)
4. **Generalization & Anti-Silo Decision Table** (Tier 1 vs. Tier 2 placement & explicit boundaries).
5. **Explicit "Keep As-Is" Anti-Over-Abstraction Registry** (Tier 1 & Tier 2 subsystems verified clean — do NOT over-abstract).
6. **Dependency DAG & Phase 67 Multiplier Matrix** (`mermaid` flowchart showing `M254a → M254b → M254c` critical path + parallel `M254d`/`M254e`/`M254f`, mapped to `M255.1–M255.4` & `M256`).
7. **Detailed Milestone Specifications (`M254a`–`M254f`)** — deliverables, exact files, bug IDs, Rule #21/#22 acceptance criteria, and live-pipeline test requirements for each milestone.
8. **Verification & Regression Checklist** for Phase 66 execution.

### Step 2 — Update `docs/MILESTONES.md` (`L3204–L3218`)
Replace the pending Phase 66 header, Milestone 253 checkboxes, and `Milestone 254+` TBD block with:

```markdown
# 🧩 Phase 66: Behavioral Traits & Macro-Behavior Strategy Refactoring

**Goal:** Audit the existing Console (`src/systems/`, `src/core/`) and Ruleset Cartridge (`src/rulesets/dnd35e/`, `src/rulesets/classic/`) codebases for scattered subtype/taxonomy switches (`if (def.kind === ...)`, exclusive category branches, and fragmented trigger/temporal/stacking logic) and systematically refactor high-leverage areas onto **Rule 21 (`AGENTS.md`)**: single-point preset profiles projecting orthogonal, JSON-overridable behavioral traits consumed by small macro-behavior strategy engines, while enforcing **Rule 22 (`Validate → Execute → Commit`)**. _(Afflictions were already migrated in Milestone 234 as the reference pattern; full codebase findings, live bugs `B1`–`B10`, and explicit "Keep As-Is" guardrails are documented in `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`.)_

## ✅ Milestone 253: Codebase Evaluation & Taxonomy-Branching Audit

Evaluate the codebase to identify every subsystem where exclusive subtype/taxonomy branching causes fragility, duplication, or mod-hostile coupling, and rank them by maintenance leverage.

- [x] **Task 253.1 — Subsystem Inventory & Smell Scan**: Audited 350+ TypeScript files across Tier 1 Console (`src/systems/`, `src/ai/`, `src/actions/`, `src/core/`) and Tier 2 Cartridges (`src/rulesets/dnd35e/`, `src/rulesets/classic/`), cataloging scattered taxonomy switches (`poolAction.kind`, `CAPABILITY_RULES`, `social_action_executor.ts`, `apply.system.ts`, fields/fluids/crossings/hazards/materials, companion stances/roles, combat maneuvers, immediate reactions, tiered monster synthesis, quest objectives), 10 verified live bugs (`B1`–`B10`), and clean single-point discriminated unions/FSMs to keep untouched.
- [x] **Task 253.2 — Prioritized Refactoring Backlog & Milestone Breakdown**: Published permanent evaluation report in `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`, recorded **Decision 36** in `docs/DECISIONS.md`, and split Phase 66 into 6 topologically ordered, Phase 67-aligned milestones (`Milestone 254a`–`254f`, preserving `M255`–`M256` IDs for `docs/dnd35e/content_parity_allowlist.json`).

## ⬜ Milestone 254a: Tier 1 Status Lifecycle, Consumable/Activation SPOC & Rule #22 Fixes

Stabilize the Tier 1 Console status, activation, trap, and damage-queue kernel that all Phase 66/67 systems rest on (`B1`, `B2`, `B3`, `B8`, `B10`).

- [ ] **Task 254a.1 — Status Stacking, Metadata Merge & Temporal Lifecycle (`src/systems/status/`, `healing.system.ts`, `rest.system.ts`, `trigger/systemic.ts`)**: Replace the dual 45-field manual spread in `status_apply.ts` with a single metadata merge helper + typed `StatusStackingMode` strategy map (fixing `B1`: 8 silently dropped refresh fields); unify single-turn & bulk countdown/anchor expiry into `evaluateStatusTemporalStep` (`status_tick.ts`); route `wakeSleepingActor` & `applyHealAndCureConsequence` through `removeStatusEffect`; route `healing.system.ts` & `rest.system.ts` through `resolveStatusDefForEffect` + `isStatusEffectSuspended` (`B10`).
- [ ] **Task 254a.2 — Unified Activation Budget, Consumable SPOC, `queueDamageInstance` & Trap Rule #22 (`activation_budget.ts`, `effects.system.ts`, `apply.system.ts`, `trigger/player.ts`, `trigger/systemic.ts`, `zap.system.ts`, `light_emitter.system.ts`, `durability.system.ts`)**: Split `validateActivationBudget` / `commitActivationBudget` (fixing `B3`: `processUseAbilityIntent` budget burn on failure); unify 4 consumable flows & 6 charge-deduction copies onto `activateConsumableItem` + `consumeItemChargeOrRemove` (fixing `B8`: dropped `onItemConsumed` & `light_emitter` multi-charge oil deletion); move `captureProfile` filtering ahead of trap disarm/reveal in `processTraps` (`B2`); extract `queueDamageInstance` SPOC across 12 call sites.

## ⬜ Milestone 254b: Tier 2 Resource Pool Action Engine, Capability Profiles, Magic Rule #22 & Psionics `effectUnits`

Eliminate the highest-severity Tier 2 taxonomy scatter (`poolAction.kind`, `CAPABILITY_RULES`, tiered races) and prepare alternate magic systems for Phase 67 (`M255.2`–`M256`) (`B5`, `B6`, `B10`).

- [ ] **Task 254b.1 — `resolvePoolActionBehaviorProfile` & `POOL_ACTION_STRATEGIES` (`combat/pool_ability_resolver.ts` + 9 callers)**: Decompose the 3,900-line `pool_ability_resolver.ts` monolith into a single-point behavioral profile resolver + typed `Record<PoolAction['kind'], PoolActionStrategy>` (`{ validate, execute, commit? }` returning `{ state, success }`), enforcing Rule #22 (`B5`), eliminating 75+ scattered `poolAction.kind` branches across 10 files, fixing `ledger_resource_pools.ts` drift (`B10`), and replacing the hardcoded `t.trackId === 'monk'` check.
- [ ] **Task 254b.2 — `CAPABILITY_RULES`, Magic/Psionics/Wish Rule #22 & Additive Psionics `effectUnits` (`magic/`, `modifiers/provenance.ts`, `cartridge/ability_handlers_*.ts`, `types/system/`)**: Expand `CAPABILITY_RULES` into `resolveCapabilityBehaviorProfile` + `isOriginSuppressedByAntimagic` (replacing 19 bypasses incl. `pact_magic.ts:257` `'ex' -> 'sp'` bug); enforce Rule #22 across `psionics_resolver.ts`, `pact_magic.ts`, `shadow_magic.ts`, `truename_magic.ts`, and `wish_effect_resolver.ts` (`B6`, removing `actionBudget: undefined` hacks); unify `computeScalingRangeFt`, `buildDnD35eTargetingSpec`, DAG-backed save modifiers, `consumeActionCostFromBudget`, and shared Zod enums; wire additive `power.effectUnits` → `applyResolvedSpellEffectsToTarget` delegation in `psionics_resolver.ts` so `M255.3` XPH powers author purely in JSON; add `SHADOW_MYSTERY_CATEGORY_PROFILES`, `TRUENAME_LEXICON_DC_STRATEGIES`, and `PACT_AUGMENTATION_SPECS`.
- [ ] **Task 254b.3 — Generic Tiered Race Synthesizer & Tier 2 Hygiene (`archetype/race_hydrator.ts`, `families/`, `builder/builder_feats.ts`, `magic/spell_cast_effects.ts`, `combat/invariant_enforcement.ts`, `ui/`)**: Replace `dragon`/`elemental` branching with generic `synthesizeRaceFromProgressionTier` reading `creatureTypes[raceDef.creatureType]`; replace hardcoded wizard bonus feat IDs with tag/category predicates; clear the 2 post-M234 affliction `kind ===` stragglers; extract `classifyDnD35eItemRole` SPOC and deduplicate `resolveClassSpellAcquisitionMode`.

## ⬜ Milestone 254c: Tier 2 Combat Pipelines — Reactions, Maneuvers, Breath/Special Attacks & Melee/Ranged Phases

Consolidate parallel Tier 2 combat loops to accelerate `M255.1` (Tome of Battle) and `M256` martial/prestige features (`B9`).

- [ ] **Task 254c.1 — Immediate Reaction Orchestrator & `COMBAT_MANEUVER_PROFILES` (`combat/immediate_reactions.ts`, `lethal_interception.ts`, `roll_intervention.ts`, `maneuvers_conditions.ts`, `grapple_resolver.ts`, `bull_rush_resolver.ts`)**: Extract a shared `evaluateReactionCandidates` policy/prompt/budget orchestrator eliminating 8 parallel reaction loops and 6 duplicate `PendingReactionPrompt` builders (consuming `M254b`'s `resolvePoolActionBehaviorProfile`); collapse 20 `maneuver ===` checks into `COMBAT_MANEUVER_PROFILES` + outcome strategy map.
- [ ] **Task 254c.2 — Unified Breath/Special Attack Engine, Shared Melee/Ranged Phases & Turn-Budget SPOC (`combat/breath_weapon_resolver.ts`, `combat_exchange_*.ts`, `cartridge/dnd35e_ranged_adapter.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_melee_helpers.ts`, `combat/maneuver_resolver.ts`, `cartridge/dnd35e_turn_budget.ts`)**: Unify `executeDragonBreathWeaponMode` and `executeLiveDnD35eSpecialAttackUnit` through one AoE/save/evasion/payload engine; share modality-agnostic pre/post strike phases between melee and ranged adapters while fixing Rule #22 budget-before-reach/card-expenditure leaks (`B9`); extract `resolveIntentActionCostProfile` SPOC, shared aura footprint-distance helper (keeping Passive/Proximity/Field auras as 3 horizon-distinct resolvers), `perception_check_resolver.ts` Rule #22 ordering, `rust_equipment` rider hook, and weapon charge-multiplier trait (replacing literal `'lance'`).

## ⬜ Milestone 254d: Tier 1/2 Environmental, Hazard, Material & Corpse Profiles

Eliminate string-sniffing and hardcoded material/creature taxonomies across fields, fluids, crossings, floor hazards, special materials, and corpse harvesting.

- [ ] **Task 254d.1 — `FieldBehaviorProfile`, `FluidBehaviorProfile` & `CrossingBehaviorProfile` (`field.system.ts`, `physics/fluid_physics.ts`, `physics/temperature_physics.ts`, `physics/chunk_catchup.ts`, `crossing.system.ts`, `movement_displacement.ts`, `rest.system.ts`)**: Replace 15+ `fieldType.includes(...)` sniffs, magic `=== 2` magma literal, and hardcoded `'frozen ice sheet'` expiry message with single-point profile resolvers and shared `findFireFieldId` / chemistry tags.
- [ ] **Task 254d.2 — Declarative Floor Hazards, Tool-Apply Strategies, Data-Driven Special Materials & Tag-Driven Corpse Harvesting (`combat/floor_hazard_*.ts`, `combat/splash_weapon_resolver.ts`, `skills/dungeon_skill_verbs.ts`, `utils/material_registry.ts`, `equipment/special_materials.ts`, `corpse.system.ts`)**: Move floor-hazard deployment/step traits into `FieldDefinition`/`ItemDefinition` + `TOOL_APPLY_STRATEGIES` (removing 4× duplicated hazard tag lists); extend `material_registry.ts` traits and replace 3 parallel `switch (material)` blocks in `special_materials.ts`; replace 11 hardcoded `creatureType` checks in Tier 1 `corpse.system.ts` with a tag-driven default harvest table.

## ⬜ Milestone 254e: Tier 1 Social Actions, Companion Stances, AI Mental Breaks, Quests & Event Propagation

Remove content-ID branching and live bugs across social actions, companion AI, mental breaks, quests, and gossip/knowledge (`B4`, `B7`).

- [ ] **Task 254e.1 — Declarative Social Action Profiles & Rule #22 Hardening (`systems/social/social_action_executor.ts`, `dialogue.system.ts`, `types/campaign/social.ts`, `religion.system.ts`, `ending/succession.system.ts`)**: Add orthogonal behavioral traits to `SocialActionDefinition` + single-point `resolveSocialActionBehaviorProfile(def)` + `SecretHookHandler` strategy map + `resolveSecretCategoryProfile` (eliminating 31 hardcoded `actionId ===` checks); enforce Rule #22 so gifts/hooks (`B4`) and rival-altar offerings (`religion.system.ts:1038–1046`) are never consumed on blocked/failed actions; drive `succession.system.ts` kin/spouse checks from `BondTypeDefinition.roleTags`.
- [ ] **Task 254e.2 — Companion Stances/Roles, Mental Break Fix, Quest Objective Profiles & Gossip/Knowledge SPOC (`ai/`, `systems/ai.system.ts`, `companion_commands.system.ts`, `labor/settlement.system.ts`, `psychology/`, `quest.system.ts`, `procedural-quest.system.ts`, `labor/settlement_hubs.ts`, `gossip.system.ts`, `knowledge.system.ts`)**: Add `resolveCompanionStanceProfile` & `resolveControllerRoleProfile` (replacing 24 scattered checks); route `ai.system.ts` mental breaks through `resolveMentalBreakKinds` + unify `preferences.system.ts` inspiration multipliers + support stateful `BEHAVIOR_REGISTRY` handlers (fixing `B7`: `Tantrum` silent `wander` fallthrough); add `resolveQuestObjectiveBehaviorProfile`; extract shared `resolveEventPropagationContext` eliminating `gossip.system.ts` / `knowledge.system.ts` drift.

## ⬜ Milestone 254f: Tier 1 Declarative Interaction Verb Registry (`apply.system.ts`) & Minor SPOC Cleanups

Decompose the 1,293-line `apply.system.ts` dual-waterfall monolith and finish remaining low-risk SPOC hygiene.

- [ ] **Task 254f.1 — `VerbHandlerDescriptor` Registry for `apply.system.ts`**: Decompose the mirrored `processApplyIntent` (798 LOC) + `collectRawValidVerbsForTarget` (145 LOC) waterfalls + `TOUCH_INTERACTION_VERBS` into paired `{ match, requiresReach, isValid, execute }` handler descriptors so validity and execution stay guaranteed in sync while keeping the `activeRuleset.resolveApplyIntent` IoC boundary intact.
- [ ] **Task 254f.2 — Low-Risk SPOC Hygiene (`site_materializer.ts`, `durability.system.ts`, `classic_stats.ts`, `zap.system.ts`, `friendly_fire.ts`, `lifecycle.system.ts`, `field.system.ts`)**: Add `SITE_DELTA_BEHAVIOR_PROFILES` (`site_materializer.ts`), lookup maps for durability tool roles/wear triggers, shared `accumulateClassicStatModifier` (`classic_stats.ts`), shared `resolveItemDisplayName` (4 sites), shared `collectConeTiles` (`zap.system.ts` + `friendly_fire.ts`), unified `isOffensiveItemEffect` (`friendly_fire.ts` + `lifecycle.system.ts`), and replace `parseSimpleDiceTotal` with `rollDeterministicDice`.
```

### Step 3 — Append Decision 36 to `docs/DECISIONS.md`
Record **Decision 36: Phase 66 Behavioral-Trait Audit Boundaries, `M254a–254f` Allowlist-Preserving Numbering, Additive Psionics `effectUnits` (Option B), and Explicit "Keep As-Is" Guardrails** immediately after Decision 35.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **Allowlist & Parity Gate Invariant (`[5d/8] lint:parity`):** Confirm `docs/dnd35e/content_parity_allowlist.json` and `tests/scripts/audit_content_parity.test.ts` remain 100% untouched and green — zero edits to `M255.*` or `M256` milestone headings.
2. **Line-Number Accuracy & Future Drift:** Every file/line citation placed in `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md` will pair line numbers with exact symbol names (`processTraps`, `applyStatusEffect`, `executeDnD35eResourcePoolAbility`, `resolveMentalBreakKinds`, etc.) so future Phase 66 sessions can still grep directly to the exact site even as earlier `M254a`–`M254e` commits shift line numbers.
3. **Mermaid Syntax Validity (`AGENTS.md` Artifacts/Docs Rules):** In `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`, quote all Mermaid node labels containing parentheses/punctuation and avoid HTML tags inside labels (`<br/>` avoided or plain quoted labels) so markdown renderers never choke on syntax.
4. **No Accidental Code Churn or Stale SSOT:** Verify via `git status` after edits that ONLY `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`, `docs/MILESTONES.md`, `docs/DECISIONS.md`, `docs/research_notes.md`, and `docs/implementation_plan.md` are modified, then run `.\verify.bat` across all 8 stages.
