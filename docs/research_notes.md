# Milestone 255 (Phase 67) — Phase 1 Research Notes
## Task 255.1: Tome of Battle — Unified Capability Execution, Multiclass & Prestige Initiator Architecture, Swordsage/Warblade Features & Full 9-Discipline Catalog

> **Phase:** Phase 1 — Research Pass (Problem Space & Architectural Discovery — Pass 2 Confirmed & Expanded)
> **Milestone:** Milestone 255 (`255.1a → 255.1b → 255.2 → 255.3 → 255.4`) in `docs/MILESTONES.md`
> **Architectural Mandates:** `AGENTS.md` Rules #14, #16, #17, #21, #22 + **Pre-1.0 No Legacy Fallbacks Rule** (fix root causes & downstream consumers directly; zero legacy compatibility shims; adding a new JSON entity must "simply work" with 0 `.ts` edits).
> **Official Rules Sources:** `srd.dndtools.org`, `realmshelps.net`, `new.dndtools.org`, `dndtools.one` (*Tome of Battle: The Book of Nine Swords*, pp. 16–39, 96, 119).

---

## Scope & Phasing Decision (Confirmed)

Milestone 255 spans **4 distinct subsystem catalogs** and **30 deferred allowlist rows** (`docs/dnd35e/content_parity_allowlist.json`), split into sequential sub-milestones (updating `docs/MILESTONES.md`):
- **Milestone 255.1a — Unified Capability Execution Layer, Multi-Stance Console Upgrade, ToB Multiclass & Unified Prestige Advancement, Declarative Martial Primitives, Swordsage/Warblade Features & `master_of_nine` Proof PrC:** Locks all engine primitives, prunes all **7** `M255.1` allowlist rows + 5 companion ToB class stubs, authors 4 proof maneuvers + `master_of_nine.json`.
- **Milestone 255.1b — Full Official 9-Discipline Tome of Battle Catalog (`maneuvers/`):** Authors the complete official ~200-maneuver & stance catalog across all 9 disciplines (Levels 1–9) onto the proven `255.1a` declarative primitives.
- **Milestone 255.2 — Tome of Magic Full Catalogs (`shadow_mysteries/`, `truename_utterances/`, `vestiges/`):** Prunes **9** `M255.2` allowlist rows.
- **Milestone 255.3 — Magic of Incarnum & Expanded Psionics Full Catalogs (`soulmelds/`, `psionic_powers/`):** Prunes **11** `M255.3` allowlist rows.
- **Milestone 255.4 — Core SRD & Splatbook Spell Catalog Completion (`spells/`):** Prunes **3** `M255.4` allowlist rows.

---

## Phase 1 Research Checklist

- [x] **Console-First Composition & Anti-Silo Trade-Off Check** (§1 — Generalization & Anti-Silo Decision Table)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (§2 — Maneuver gaps, Unified Capability Execution gaps, ToB Multiclass & Prestige Advancement gaps, 7 `M255.1` allowlist rows + 5 stubs)
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check** (§3 — Tier map + "New Content Mod" Litmus Test)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (§4 — Cascading Effects Matrix)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (§5 — 7 task-specific nuances & traps investigated explicitly)

---

## 1. Console-First Composition & Anti-Silo Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Single-slot `activeStanceGroups: Record<string, string>` blocking Warblade Lv20 `stance_mastery` & Master of Nine Lv2 `dual_stance` | Upgrade `activeStanceGroups` in Tier 1 `src/systems/stance.system.ts` directly to `Record<string, ReadonlyArray<string>>` + `maxConcurrent` parameter (zero legacy shims) | Any ruleset or campaign stance group can run `maxConcurrent = 1` or `> 1`, unifying tag projection, FIFO rotation, pruning, and validation in one Console SPOC. | Never hardcode `'martial_stance'`, `warblade`, or `master_of_nine` inside `stance.system.ts`; Cartridge supplies `maxConcurrent` & optional discipline uniqueness checks. | **Upgrade Tier 1 `stance.system.ts`** |
| Siloed status/effect/action pipelines across Spells, SLAs, Psionics, Maneuvers, Mysteries, Utterances, and Pool Abilities | Shared Tier 2 **Unified Capability Bridge** (`src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts`) reusing `spell_cast_effects.ts`, `aoe_save_payload_engine.ts`, `action_economy.ts`, and `antimagic_zone.ts` | Spells, SLAs, Psionics, Maneuvers, Mysteries, Utterances, and Pool Abilities execute effects, project active status modifiers/riders, enforce action costs, and obey Antimagic (`spell`/`sp`/`su` suppressed; `ex` immune) through **one** code path—differing only in **resource spent**, **classification**, and **semantic tags**. | Resource-pool / slot / PP / deck-card expenditure remains owned by each subsystem's thin Validate→Commit wrapper; keep weapon-swing math in `strikeProfile`. | **Create Tier 2 `capabilities/capability_effect_bridge.ts`** |
| Spellcasting-only Prestige advancement (`prestige_casting.ts` / `advancedSpellcastingClassIds`) vs ToB, Psionics, Shadow, Pact, Truenaming, and Incarnum PrCs | Unified Tier 2 **Prestige Advancement SPOC** (`src/rulesets/dnd35e/progression/prestige_advancement.ts`) + `advancedPrestigeTargets: Record<PrestigeAdvancementSlotKey, string>` | Eliminates per-subsystem proliferation (`advancedSpellcastingClassIds`, `advancedInitiatorClassId`, `advancedPsionicClassId`, etc.). Supports single- and dual-progression PrCs (*Mystic Theurge*, *Master of Nine*, *Jade Phoenix Mage*, *Ruby Knight Vindicator*, *Cerebremancer*, *Anima Mage*, *Noctumancer*, *Brimstone Speaker*) through one builder/UI/ledger pipeline. | Keep D&D 3.5e class progression semantics in Tier 2 (Tier 1 Console has no class-level ledger). | **Generalize `prestige_casting.ts` → `prestige_advancement.ts`** |
| Immediate-action Counter maneuvers (`Wall of Blades`, `Moment of Perfect Mind`, `Baffling Defense`, `Fire Riposte`, *Master of Nine* `Counter Stance`) | Compose onto Tier 1 `src/systems/combat/reaction_prompt.ts` + Tier 2 `reaction_orchestrator.ts` & `immediate_reactions.ts` | Reuses M254c off-turn prompt, pause-and-resume, pre-arm, and Validate→Commit immediate-action budget pipelines without creating a second reaction system. | Counter math (`MARTIAL_COUNTER_UNITS`) stays in Tier 2. | **Reuse Tier 1 `reaction_prompt.ts`; extend Tier 2 `immediate_reactions.ts`** |
| Swordsage `discipline_focus` choices (`weapon_focus`, `insightful_strike` 1&2, `defensive_stance` 1&2) | Generic Tier 2 `parameterizedChoice` descriptor on `DnD35ClassFeatureDetailSchema` + `classFeatureChoiceValues` ledger map | Any class/PrC can declare discipline-bound or parameterized choices with `{choice}` template substitution in JSON (0 `.ts` edits). | Belongs in Tier 2 `dnd35e` progression/builder. | **Create generic Tier 2 `parameterizedChoice`** |
| Initiator maneuver recovery (`Warblade`, `Swordsage`, `Crusader`) | Reuse Tier 1 `src/systems/tactical_deck.system.ts`; split Warblade vs Swordsage recovery policies cleanly in Tier 2 | Tier 1 `tactical_deck.system.ts` already owns `recoverActorTacticalDecks`, `recoverSingleTacticalDeckCard`, `advanceTacticalDecksAtTurnEnd`. | Split ambiguous `'action_recovery'` into explicit per-deck recovery policies (`full_recovery_swift_attack` vs `single_recovery_full_round`) so Warblade/Swordsage multiclasses keep distinct deck mechanics. | **Reuse Tier 1 `tactical_deck.system.ts`; split Tier 2 recovery policies** |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

### 2.1 Unified Capability Execution & Active-Status Silos Found
1. **Spell-Only Active Status Scans (`dnd35e_dag_adapter.ts:1249–1278` & `strike_on_hit_damage.ts:170–181`):**
   - Both sites scan `statusComp.activeEffects` and ONLY query `sysContent.spells[spellId]`, ignoring active `maneuver:*`, `psionic:*`, `mystery:*`, and `utterance:*` status effects!
   - Extracting `resolveActiveStatusCapabilitySource(effectId, sysContent)` into `capability_effect_bridge.ts` lets **all** active capability buffs project modifiers, `ruleOverrides`, `immunities`, `energyResistances`, and `weaponStrikeRiders` uniformly with one `isOriginSuppressedByAntimagic(source.classification, inAntimagic)` check.
2. **Duplicated Synthetic Spell Wrapping (`psionics_resolver.ts` `buildSyntheticPowerSpell`):**
   - M254b wrapped `DnD35PsionicPowerDefinition` into a synthetic spell to reuse `applyResolvedSpellEffectsToTarget`. Hoisting this into `buildSyntheticCapabilitySpell` + `executeUnifiedCapabilityEffects` in `capability_effect_bridge.ts` lets Spells, SLAs, Psionics, Maneuvers (Boosts, Supernatural/AoE/Teleport Strikes, Counters), Mysteries, and Utterances share ONE effect engine!
3. **Action-Cost Symmetry:**
   - Under D&D 3.5e rules, the 4 official capability origins are `spell`, `sp` (Spell-Like), `su` (Supernatural), and `ex` (Extraordinary) — already typed as `CapabilityClassification`. `spell`/`sp`/`su` are magical (suppressed in Antimagic Field); `spell`/`sp` allow SR & dispelling; `su` ignores SR & cannot be dispelled; `ex` is non-magical (unaffected by Antimagic). A swift-action boost and a swift-action spell share the exact same action-economy gate and effect engine, differing only in resource spent, classification, and tags.

### 2.2 ToB Multiclassing & Initiator Prestige Class Gaps Found (`initiator.ts`, `prestige_casting.ts`)
1. **Bug — Multiclass Initiator Level (`initiator.ts:85–142`):**
   - `computeActorInitiatorLevel` sums ALL base adept classes `1:1` together (giving a Warblade 6 / Swordsage 4 an illegal IL 10 for both).
   - Official *ToB* p. 39 & p. 96 rule:
     - Each **base** initiator class computes its own IL: `baseClassLevels + fullPrestigeInitiatorLevels + floor(allOtherClassAndRhdLevels / 2)`.
     - Example: Warblade 6 / Swordsage 4 → Warblade IL = `6 + floor(4/2) = 8`; Swordsage IL = `4 + floor(6/2) = 7`.
     - Example: Warblade 6 / Swordsage 4 / Master of Nine 5 → Warblade IL = `6 + 5 + floor(4/2) = 13`; Swordsage IL = `4 + 5 + floor(6/2) = 12`!
   - `computeClassInitiatorLevel` (`initiator.ts:126`) already existed with **zero callers** and lacked full-IL Prestige Initiator awareness. `maneuver_resolver.ts:292`, `builder_draft_prereq_context.ts:329`, and `builder_levelup_prereq_context.ts:260` all called the flat global helper instead of per-class IL!
2. **Bug — Initiator Prestige Classes Don't Own Independent Decks (`initiator.ts:535–627`):**
   - `syncActorTacticalDecksAndDelayedBuffer` treats every class with `initiatorProfile` as owning its own deck.
   - Official *ToB* p. 96 & *Master of Nine* (p. 119): initiator PrCs (`deckMode: 'attaches_to_existing'`) do **not** create a separate deck or recovery mechanic. Their PrC-table maneuvers known and bonus maneuvers readied attach to a player-chosen existing base initiator class's deck (auto-selected if the actor has only 1 base initiator class), while stances join the shared `knownStances` pool.
3. **Bug — Warblade vs Swordsage Recovery Policies Collapsed (`maneuver_system.types.ts:132`):**
   - `refreshPolicy` currently only distinguishes `'random_draw_auto_refresh' | 'action_recovery'`, losing the difference between Warblade (`full_recovery_swift_attack` — swift action + melee attack/flourish recovers all Warblade maneuvers) and Swordsage (`single_recovery_full_round` — full-round action recovers 1 Swordsage maneuver). On a Warblade/Swordsage multiclass, each deck MUST preserve its own recovery policy and own class IL.
4. **Unified Prestige Advancement Across All Subsystems (`prestige_casting.ts`):**
   - Today only Spellcasting has Prestige advancement (`advancesSpellcasting` + `advancedSpellcastingClassIds` across 9 PrC JSONs, 8 `src/` files, and 5 test files).
   - Replacing `advancedSpellcastingClassIds` cleanly (zero legacy fallbacks!) with `advancedPrestigeTargets: Readonly<Record<PrestigeAdvancementSlotKey, string>>` + `getEligiblePrestigeAdvancementSlots(...)` supports Spellcasting (`arcane`, `divine`, `any_spellcasting`), Martial Initiator (`martial_initiator`), and future table-advancing subsystems (`psionics`, `shadow_magic`, `pact_binding`, `truenaming`, `incarnum`) — including dual-progression PrCs (*Mystic Theurge*, *Jade Phoenix Mage*, *Ruby Knight Vindicator*, *Cerebremancer*, *Anima Mage*, *Noctumancer*) — in ONE mechanism!

### 2.3 Martial Maneuver Execution Gaps (`maneuver_system.types.ts`, `maneuver_resolver.ts`, `ability_handlers_combat.ts`)
1. **Boosts & Counters Hard-Blocked (`maneuver_resolver.ts:373`):** Returns `Unsupported maneuver type` for `'boost'` and `'counter'`; `DnD35ManeuverDefinitionSchema` lacks `boostProfile`, `counterProfile`, `effectUnits`, and expanded `range` / AoE fields (`scripts/audit-content-parity/ruleset_checks.ts:238–239` already expects them!).
2. **Strike Profile Gaps:** `strike_on_hit_damage.ts:416` hardcodes maneuver extra dice as physical weapon damage (needs `extraDamageType`), and `strikeProfile` needs `attackBonus`, `flatDamageBonus`, `damageMultiplier`, `strikeCountMode`, `skillCheckReplacesDamage`, `requiresCharge`, and `onHitEffectUnits`.
3. **Fragmented Single-Stance Lookups (8 Call Sites):** `maneuver_resolver.ts`, `maneuver_healing.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_active_effects.ts`, `dnd35e_passive_aura_helper.ts`, `semantic_tags.ts`, `dnd35e_ui_hotbar.ts`, `DnD35eSheetAttacksCol.tsx` all read `activeStanceGroups.martial_stance` inline as a single string. Consolidating through plural `resolveActiveMartialStanceDefinitions` fixes all 8 sites + Antimagic enforcement + dual stances (`stance_mastery`, `dual_stance`).

### 2.4 Exact Audit of the 7 `M255.1` Allowlisted Class Features + 5 Companion Stubs + `master_of_nine`
- **`warblade.battle_ardor`** (`M255.1`): Add `critConfirmBonus` to `attack_roll.ts` + resolve `targetStat: 'crit_confirm'` in `combat_exchange_roll_phase.ts`. Pure JSON modifier (`insight`, `+Int`).
- **`warblade.battle_cunning`** (`M255.1`): Compute marginal contextual melee `damage` delta in `strike_on_hit_damage.ts` for `attack:melee` + (`combat:target_flanked` | `combat:target_flat_footed`). Pure JSON modifier.
- **`warblade.battle_mastery`** (`M255.1`): Pass `attackerEffectTags` (`attack:aoo`) into attacker DAG eval in `dnd35e_melee_helpers.ts:184`. Pure JSON modifiers on `attack` & `damage`.
- **`warblade.battle_skill`** (`M255.1`): `maneuvers_conditions.ts:338` already resolves `StatModifier`s targeting `bull_rush`, `disarm`, `feint`, `overrun`, `sunder`, `trip`! Verify all live callers pass `attackerStatModifiers` / `defenderStatModifiers`. Pure JSON modifiers.
- **`warblade.stance_mastery`** (stub): Pure JSON `StatModifier` `{ target: 'max_concurrent_martial_stances', value: 1, type: 'untyped' }`.
- **`swordsage.discipline_focus_*`** (`insightful_strike` 1&2, `defensive_stance` 1&2, `weapon_focus` — 2 allowlisted + 3 stubs): Generic `parameterizedChoice` (`choiceDomain: 'initiator_discipline'`) emitting templated `StatModifier`s (`maneuver_strike_damage` already resolved at `maneuver_resolver.ts:296`, saves conditioned on `martial_stance:discipline:{choice}` already projected at `dnd35e_dag_adapter.ts:858`, and virtual discipline Weapon Focus conditioned on `wielding:discipline_weapon:{choice}` already projected at `dnd35e_dag_adapter.ts:843`).
- **`swordsage.dual_boost`** (`M255.1`): Pure JSON `resourcePool.poolAction` (`status_buff` granting `dual_boost_active` with `ruleKey: 'dual_boost_extra_swift_boost'`) consumed by unified `validateCapabilityActionCost` + Boost unit.
- **`swordsage.sense_magic`** (stub): Pure JSON modifier (`+2` Spellcraft to identify magic items) + `feature:sense_magic` tag.
- **`master_of_nine`** (ToB p. 119 proof Prestige Class — 5 levels, d8, 3/4 BAB `+0/+1/+2/+3/+3`, Poor Fort/Ref `+0/+0/+1/+1/+1`, Good Will `+2/+3/+3/+4/+4`, 6+Int skills, `deckMode: 'attaches_to_existing'`, all 9 disciplines, Known `2/3/5/6/8`, Bonus Readied `1/2/3/4/5`, Stances `0/1/1/2/2`):
  - **Lv2 `dual_stance`**: Daily pool (`2 rounds / Mo9 lvl / day`) activating timed `dual_stance_active` (`+1` `max_concurrent_martial_stances` + `ruleKey: 'dual_stance_require_distinct_disciplines'`).
  - **Lv3 `perfect_form`**: Pure JSON `StatModifier` `{ target: 'maneuver_save_dc', value: 1 }` (already consumed at `maneuver_resolver.ts:302`!).
  - **Lv4 `counter_stance`**: Pure JSON `RuleOverride` `{ ruleKey: 'counter_allows_free_stance_change', value: true }` consumed by counter trigger pipeline!
  - **Lv5 `mastery_of_nine`**: Pure JSON `StatModifier`s `{ target: 'maneuver_strike_attack', value: 2 }` + `{ target: 'maneuver_strike_damage', valueFormula: { kind: 'distinct_readied_maneuver_disciplines' } }`.

---

## 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Tier 1 Console (`src/systems/stance.system.ts`, `src/types/components/actor_components.types.ts`, `src/types/campaign/vocabularies.ts`):** Generic multi-slot stance groups (`Record<string, ReadonlyArray<string>>` + `maxConcurrent`). Reuses `tactical_deck.system.ts` and `combat/reaction_prompt.ts`.
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):**
  - `capabilities/capability_effect_bridge.ts`: Unified active-status source lookup, unified `effectUnits` execution, unified Validate→Commit action economy.
  - `progression/prestige_advancement.ts`: Unified Prestige Class advancement across all subsystems (`arcane`, `divine`, `any`, `psionics`, `shadow_magic`, `pact_binding`, `incarnum`, `martial_initiator`).
  - `combat/maneuver_type_units.ts` (`MANEUVER_TYPE_UNITS`) & `combat/maneuver_counter_units.ts` (`MARTIAL_COUNTER_UNITS`): Exhaustive polymorphic registries with zero maneuver-ID or class-ID branches.
- **Tier 3 System Content (`public/data/rulesets/dnd35e/`):** `classes/warblade.json`, `classes/swordsage.json`, `classes/master_of_nine.json`, 9 PrC JSONs cleanly using unified progression advancement, and `maneuvers/*.json` registered via `system_content_maneuver_ids.ts`.
- **"New Content Mod" Litmus Test:** Adding a brand-new JSON maneuver (strike, boost, counter, stance, AoE, teleport), a new Discipline Focus class, or a new ToB / hybrid Prestige Class (*Jade Phoenix Mage*, *Ruby Knight Vindicator*, *Eternal Blade*) requires **0 `.ts` edits**.

---

## 4. Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Multi-slot `activeStanceGroups: Record<string, ReadonlyArray<string>>` | `actor_components.types.ts`, `vocabularies.ts`, `stance.system.ts`, test fixtures | All 15+ stance callers + 8 martial-stance consumers consolidated onto `resolveActiveMartialStanceDefinitions` | `docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json` |
| Unified `capability_effect_bridge.ts` | `spell_cast_effects.ts`, `aoe_save_payload_engine.ts`, `action_economy.ts` | `dnd35e_dag_adapter.ts`, `strike_on_hit_damage.ts`, `psionics_resolver.ts`, `maneuver_type_units.ts`, `maneuver_counter_units.ts` | Future `255.2` Mysteries/Utterances & `255.3` Psionics reuse verbatim |
| Unified `prestige_advancement.ts` (`advancedPrestigeTargets`) & per-class IL (`initiator.ts`) | `DnD35CharacterLevelRecord`, `LevelUpChoice`, `builder_levelup_*`, `DnD35eLevelUpClassStep.tsx`, `dnd35e_level_up_tabs.ts` | `ledger_history_accumulator.ts`, `ledger_features_spells.ts`, `initiator.ts`, `maneuver_resolver.ts`, 5 existing PrC test files | Enables *Master of Nine* + all future ToB/Psionic/Shadow/Pact/Incarnum PrCs |
| `DnD35ManeuverDefinitionSchema` extended + `system_content_maneuver_ids.ts` | `maneuvers/*.json`, `loader.ts` | `maneuver_resolver.ts`, `ability_handlers_combat.ts`, `immediate_reactions.ts`, `saving_throw_resolver.ts`, `dnd35e_ui_hotbar.ts` | `scripts/audit-content-parity/ruleset_checks.ts`, `CONTENT_PARITY_REPORT.md` |
| Combat modifiers (`crit_confirm`, `attack:aoo` attacker tags, flanked/flat-footed marginal damage) + `parameterizedChoice` | `warblade.json`, `swordsage.json`, `master_of_nine.json` | `attack_roll.ts`, `combat_exchange_roll_phase.ts`, `dnd35e_melee_helpers.ts`, `strike_on_hit_damage.ts`, `ledger_companion_and_mods.ts` | `content_parity_allowlist.json` (7 `M255.1` rows pruned), `docs/MILESTONES.md` |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

1. **Q1 — Multi-Slot `activeStanceGroups` (Confirmed Option A):** Cleanly upgrade `activeStanceGroups` directly to `Record<string, ReadonlyArray<string>>` across Tier 1 & Tier 2 with zero legacy fallback shims.
2. **Q2 — Official *Tome of Battle* `[Su]` vs `[Ex]` Antimagic Parity:** Every maneuver already has `classification: 'ex' | 'su'`. Enforce `isOriginSuppressedByAntimagic` uniformly across stances, strikes, boosts, active boost status effects, and counters via `capability_effect_bridge.ts`.
3. **Q3 — Counter Maneuver Deck Expenditure & Reaction Policy UX:** Counters trigger only when in `TacticalDeck.grantedIds`, spend immediate action + deck card atomically on commit (Rule #22), and project toggleable reaction policy entries automatically on the UI.
4. **Q4 — Multiclass Deck Isolation & Recovery Actions:** A Warblade/Swordsage/Crusader multiclass owns distinct decks (`warblade_maneuvers`, `swordsage_maneuvers`, `crusader_maneuvers`) with distinct recovery policies (`full_recovery_swift_attack`, `single_recovery_full_round`, `random_draw_auto_refresh`) and distinct per-class Initiator Levels when initiating cards from each deck!
5. **Q5 — Master of Nine Prerequisite Support (`minDistinctManeuverDisciplines`, `skillRankThresholdCount`):** *Master of Nine* requires knowing maneuvers from **6 different disciplines** and **10 ranks in 4 key discipline skills**. Audit `prerequisites.ts` during Phase 2/3 to confirm whether `PrerequisiteNodeSchema` already supports `minDistinctManeuverDisciplines` / `minSkillsAtRanks` — and if not, add those two tiny generic AST predicates cleanly (zero hardcoded Mo9 checks!).
6. **Q6 — Dual Stance Duration Expiration vs Permanent Stance Mastery:** When *Master of Nine*'s timed `dual_stance_active` status expires and `max_concurrent_martial_stances` drops back from `2` to `1`, turn-end / status-expiration pruning must cleanly trim `activeStanceGroups.martial_stance` back to the most recent `1` stance (reusing `stance.system.ts` trimming helper)!
7. **Q7 — `lint:parity` Zero-Prose-Only & Stale-Allowlist Gate:** Pruning all 7 `M255.1` rows and authoring `master_of_nine.json` + 4 proof maneuvers requires 0 prose-only stubs and 100% live consumer parity across all tags, `ruleKey`s, and `targetStat`s.
