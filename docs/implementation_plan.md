# Implementation Plan — Task 255.2: Tome of Magic Full Catalogs, Engine Bridge, Base-Class Parity, 15 PrCs & Canonical Schema Cleanup

> **Phase:** Phase 2 — Implementation Plan Pass (Concrete Schemas, SPOC Wiring, Complete Authoring Manifest & Execution Order)
> **Confirmed Research:** `docs/research_notes.md`
> **User Decisions Confirmed:**
> - **Q1:** Author **all vestiges** (**51** total: 47 non-Epic Levels 1–8 + 4 Epic vestiges, extending `DnD35VestigeDefinitionSchema` with `isEpic: boolean` + `level: 1..9` for clean Epic representation).
> - **Q2:** Author **all 15 Tome of Magic Prestige Classes** (downloaded from `new.dndtools.org` into `docs/dnd35e/corpus/compendium/classes/prestige/tome_of_magic/`).
> - **Q3:** **No backwards compatibility** — rename `fortify_armour.json` → `fortify_armor.json` (`id: "fortify_armor"`), update all references, purge old ID, and bump `CURRENT_SAVE_SCHEMA_VERSION` / `MIN_SUPPORTED_SAVE_SCHEMA_VERSION` (`5 → 6`) in `src/constants/save.constants.ts`.
>
> **Total Scope Summary:**
> - **Engine SPOC consolidation & prestige advancement** (5 targeted `.ts` files + `save.constants.ts` + `system_content_tom_ids.ts`).
> - **Vestiges (`vestiges/`):** **51** total (2 existing polished/kept + **49** new).
> - **Shadow Mysteries (`shadow_mysteries/`):** **69** total (3 existing + **66** new).
> - **Truename Utterances (`truename_utterances/`):** **65** total (2 existing + `fortify_armor` renamed + **62** new).
> - **Tome of Magic Feats (`feats/`):** **15** new feats needed for the `binder_bonus_feat`, `bonus_recitation_feat`, and `truename_research` allowlist rows (plus any PrC prerequisite feats).
> - **Tome of Magic Prestige Classes (`classes/`):** **15** new PrCs.
> - **Base Class Parity (`binder.json`, `shadowcaster.json`, `truenamer.json`):** Wire & prune all **9** `M255.2` allowlist rows in `docs/dnd35e/content_parity_allowlist.json`.

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1)
- [x] **SPOC & Reuse Table (SPOC-First Step Ordering + Old-Brain Eviction)** (§2)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3)
- [x] **Cascading Effects & Dependency Check (`lint:arch` Safe)** (§4)
- [x] **Authentic Live-Pipeline Test Strategy** (§5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§6 — 5 concrete traps resolved)

---

## 1. Engine & Schema Changes (Step 1 — Foundation)

### 1.1 Tier 1 Console
- **Zero new Tier 1 files or components.**
- Bump `CURRENT_SAVE_SCHEMA_VERSION = 6 as const` and `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 6 as const` in `src/constants/save.constants.ts` (per Q3 schema break removing `fortify_armour`).

### 1.2 Vestige Schema Support for Epic Vestiges (`src/rulesets/dnd35e/types/system/pact_magic_system.types.ts`)
- Change `level: z.number().int().min(1).max(8)` → `level: z.number().int().min(1).max(9)` and add `isEpic: z.boolean().default(false)` on `DnD35VestigeDefinitionSchema` so the 4 Epic vestiges (*Amun-her Khepeshef*, *Gaia*, *Tkhaluuljin*, *Zuriel*) validate cleanly with `level: 9, isEpic: true`.
- In `bindVestige` (`pact_magic.ts`), reject binding an Epic vestige unless the actor has `effectiveBinderLevel >= 21` (standard Epic rule) or a matching override.

### 1.3 Unify `alternate_magic_helpers.ts` → `capability_effect_bridge.ts`
- Refactor `applyDeclarativeMagicEffects` in `src/rulesets/dnd35e/magic/alternate_magic_helpers.ts` to delegate synthetic-spell creation and effect delivery through `executeUnifiedCapabilityEffects` (`src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts`) instead of maintaining a parallel `synthSpell` + `applyResolvedSpellEffectsToTarget` loop.
- Preserve existing SR penetration check, `processDnD35eDamage`, and `{ state, hitCount, blockedBySrCount, noValidTarget }` return shape so all existing Pact/Shadow/Truename callers and tests remain seamless.

### 1.4 Extend `capability_status_source.ts` with `vestige_ability`
- Add `'vestige_ability'` to `CapabilityKind` in `src/rulesets/dnd35e/capabilities/capability_status_source.ts` so active status effects carrying `vestige:` / `pact:vestige:` prefixes project `effectBundle`, `effectUnits`, `ruleOverrides`, `weaponStrikeRiders`, `immunities`, `energyResistances`, and `grantedTags` identically to Spells, Psionics, Maneuvers, Mysteries, and Utterances.

### 1.5 Wire `prestige_advancement.ts` into All 3 ToM Level Resolvers
- **`pact_magic_dag.ts` (`resolveEffectiveBinderLevel`):** Add prestige advancement levels targeting `'pact_binding'` (via `resolvePrestigeAdvancementBonus` from `prestige_advancement.ts`) to total EBL.
- **`shadow_magic.ts` (`resolveShadowcasterClassState`):** Add prestige advancement levels targeting `'shadow_magic'` to `shadowcasterLevel` (advancing Spell → SLA → Su progression & unlimited fundamentals at 14th).
- **`truename_magic.ts` (`resolveTruenamerLevel`):** Add prestige advancement levels targeting `'truenaming'` to total Truenamer level.
- Zero PrC-ID checks anywhere — *Anima Mage*, *Knight of the Sacred Seal*, *Tenebrous Apostate*, *Noctumancer*, *Child of Night*, *Master of Shadow*, *Shadowsmith*, *Bereft*, *Brimstone Speaker*, etc. all advance automatically via `advancedPrestigeTargets`.

### 1.6 Wire `speak_unto_the_masses` & `known_personal_truename` (`src/rulesets/dnd35e/magic/truename_magic.ts`)
- When `actor` has `ruleOverride: 'speak_unto_the_masses'` (boolean `true`), allow `reciteTruenameUtterance` to accept optional `additionalTargetIds` (same `type:*` creature-type tag, within `30 ft`), adding `+2` DC per extra target beyond the first and delivering the utterance effect to all targeted creatures.
- Honor `ruleOverride: 'known_personal_truename'` cleanly when computing personal truename bonus in `computeTruespeakDc`.
- Register `KnownPersonalTruename: 'known_personal_truename'` and `SpeakUntoTheMasses: 'speak_unto_the_masses'` in `DND35E_RULE_KEY` (`protocol_keys.constants.ts`).

### 1.7 Registry Extraction (`src/rulesets/dnd35e/system_content_tom_ids.ts`)
- Extract `VESTIGE_IDS` (**51**), `SHADOW_MYSTERY_IDS` (**69**), and `TRUENAME_UTTERANCE_IDS` (**65**) from `system_content_files.ts` into `src/rulesets/dnd35e/system_content_tom_ids.ts` (mirroring `system_content_maneuver_ids.ts`).
- Register all 15 new ToM PrC IDs in `system_content_class_ids.ts` and the 15 new ToM feat IDs in `system_content_feat_ids_*.ts`.

### 1.8 Purge `fortify_armour` → `fortify_armor`
- Rename `public/data/rulesets/dnd35e/truename_utterances/fortify_armour.json` → `fortify_armor.json` with key & `"id": "fortify_armor"`.
- Update `system_content_tom_ids.ts`, `tests/dnd35e/m221c_batch9_alternate_magic.test.ts`, and `tests/dnd35e/m245_skills_subsystems_parity.test.ts`.
- Bump save schema version `5 → 6` in `src/constants/save.constants.ts`.

---

## 2. SPOC & Reuse Table (SPOC-First Ordering)

| Operation / Concern | Canonical SPOC Unit | Call Sites Routed Through It | Duplication / Bypass Prevented |
| --- | --- | --- | --- |
| Alternate-magic effect delivery | **Consolidate** `alternate_magic_helpers.ts` → `capability_effect_bridge.ts` | `pact_magic.ts`, `shadow_magic.ts`, `truename_magic.ts` | Removes parallel synthetic-spell loop |
| Active Vestige buff/rider/Antimagic projection | **Extend** `capability_status_source.ts` (`vestige_ability`) | `dnd35e_dag_adapter.ts`, `strike_on_hit_damage.ts` | Matches Spell/Psionic/Maneuver/Mystery/Utterance projection |
| Prestige class level stacking | **Reuse** `prestige_advancement.ts` | `pact_magic_dag.ts`, `shadow_magic.ts`, `truename_magic.ts` | Zero hardcoded PrC-ID level checks |
| Multi-target utterance expansion | **Extend** `truename_magic.ts` + Tier 1 `collectTargetsInScope` | `speak_unto_the_masses` | Zero separate AoE utterance pipeline |
| Canonical ID lists | **Create** `system_content_tom_ids.ts` | `system_content_files.ts` | Keeps `system_content_files.ts` small and mirrors `system_content_maneuver_ids.ts` |
| `fortify_armor` naming | **Purge & Rename** (`save.constants.ts` v6) | `truename_utterances/fortify_armor.json`, tests | Zero alias sprawl |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Shortcut | Chosen Generic / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Vestige/Mystery/Utterance execution | Per-entry `.ts` handlers | `spellEffectUnits` + `effectBundle` + `capability_effect_bridge.ts` | Yes |
| 15 ToM PrC subsystem progression | `if (trackId === 'anima_mage')` | `prestige_advancement.ts` (`pact_binding`, `shadow_magic`, `truenaming` + dual spellcasting) | Yes |
| 4 Epic Vestiges | Separate epic registry or ignoring them | `isEpic: true, level: 9` on `DnD35VestigeDefinitionSchema` | Yes |
| `binder_bonus_feat` & `bonus_recitation_feat` | Hardcoded feat allowlists in `.ts` | `bonusFeatPool` + 15 authored feat JSONs | Yes |
| `truenamer.knowledge_focus` | Custom skill branch | Generic `parameterizedChoice` (`+3` untyped Knowledge bonus) | Yes |
| `truenamer.see_the_named` / `sending_truename` | Hardcoded class ability switches | Declarative `poolAction` (`1/day`, `3/day`) | Yes |
| `truenamer.speak_unto_the_masses` / `known_personal_truename` | `if (hasClassFeature(...))` | Canonical `DND35E_RULE_KEY` booleans | Yes |

---

## 4. Cascading Effects & Dependency Check

- **`lint:arch` safety:** `capability_status_source.ts` remains strictly acyclic; `alternate_magic_helpers.ts` → `capability_effect_bridge.ts` is strictly downward/lateral within `magic/` & `capabilities/`.
- **Save schema bump (`5 → 6`):** Check any test asserting `CURRENT_SAVE_SCHEMA_VERSION === 5` and update to `6`.
- **Content Parity Audit (`[5d/8] lint:parity`):**
  - Confirm `scripts/audit-content-parity/ruleset_checks.ts` recognizes `vestiges` (`grantedAbilities`, `modifiers`, `ruleOverrides`, `grantedTags`, `grantedNaturalWeapons`, `companionGrant`), `shadow_mysteries` (`spellEffectUnits`, `effectBundle`), and `truename_utterances` (`normalEffect`, `reversedEffect`) as wired mechanics with **0 blocking findings**.
  - Prune all **9** `M255.2` allowlist rows from `docs/dnd35e/content_parity_allowlist.json`.
  - Update expected file count in `tests/scripts/audit_content_parity.test.ts` after authoring all new JSONs.
- **SSOT Sync:** Register `src/rulesets/dnd35e/system_content_tom_ids.ts` in `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`.

---

## 5. Authentic Live-Pipeline Test Strategy

Create `tests/dnd35e/m255_2_tome_of_magic_catalogs.test.ts` with 6 focused live-pipeline clusters using real `createLiveDnD35eActor` + `bindVestige` + `castShadowMystery` + `reciteTruenameUtterance`:
1. **Full Catalog & Schema Integrity:** Loads and Zod-validates all **51** vestiges (47 non-Epic + 4 Epic), **69** shadow mysteries (9 Fundamentals + 60 path mysteries across 20 paths with valid `prerequisiteMysteryId` chains), **65** truename utterances (all 3 Lexicons, confirming `fortify_armor` exists and `fortify_armour` is purged), **15** new ToM feats, and **15** new ToM PrCs.
2. **Unified Execution Bridge & Status Projection:** Verifies `applyDeclarativeMagicEffects` routes through `capability_effect_bridge.ts` and `capability_status_source.ts` projects `vestige_ability`, `shadow_mystery`, and `truename_utterance` statuses (incl. Antimagic suppression).
3. **Prestige Advancement Across All 3 Subsystems:** Verifies *Anima Mage* advances both arcane CL & Binder EBL, *Noctumancer* advances both arcane CL & Shadowcaster level (Spell→SLA→Su), and *Bereft*/*Brimstone Speaker* advance Truenamer level generically.
4. **All 9 `M255.2` Base-Class Features Live:** Verifies Binder bonus feats, Shadowcaster fundamentals (3/day → unlimited at 14th), Truenamer `truename_research`, `bonus_recitation_feat`, `knowledge_focus`, `known_personal_truename` (`+4` check), `see_the_named` (`1/day`), `sending_truename` (`3/day`), and `speak_unto_the_masses` (same-type multi-target, `+2` DC per extra creature).
5. **Representative Subsystem Execution:** Live `bindVestige` (Good/Poor pact, Suppress Sign, Epic level-21 gate), `castShadowMystery` (path prerequisite gating, Spell/SLA/Su modes), and `reciteTruenameUtterance` (all 3 Lexicons, Law of Resistance, Law of Sequence, Normal & Reversed).
6. **Save/Load Round-Trip & Schema v6:** Verifies `CURRENT_SAVE_SCHEMA_VERSION === 6`, active bound vestiges, and old `fortify_armour` purge.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Epic Vestige Binding Gate (`level: 9, isEpic: true`):** Must reject non-Epic binders (`ebl < 21`) with a clear diagnostic message rather than silently binding.
2. **Shadow Mystery Path Prerequisite Integrity:** Every Apprentice/Initiate/Master path has 3 ordered mysteries (`stepIndex: 0, 1, 2`). Every `stepIndex > 0` mystery must reference the exact `id` of `stepIndex - 1` in `prerequisiteMysteryId` so `run-validator.ts` and `shadow_magic.ts` agree 100%.
3. **Save Schema v6 Test Ripple:** Grep `tests/` for `CURRENT_SAVE_SCHEMA_VERSION` or hardcoded `saveSchemaVersion: 5` right after bumping `save.constants.ts`.
4. **Parity Classification for Pure-Utility Entries:** Every vestige, shadow mystery, and truename utterance must have real backing `spellEffectUnits`, `effectBundle`, `modifiers`, `ruleOverrides`, or `grantedTags` matching its SRD mechanics so `audit-content-parity` classifies all 185 entries as `wired` (0 prose-only / 0 tag-or-schema / 0 missing-ref).
5. **Parallel Subagent Sharding:** Because this pass authors **185 + 15 + 15 = 215** JSONs (182 net new + 3 base class updates + 1 rename), shard cleanly into disjoint subagents so every single file is carefully authored from its exact compendium `.md` source without truncation or shortcuts:
   - *Track 1 (Engine):* `save.constants.ts`, `protocol_keys.constants.ts`, `pact_magic_system.types.ts`, `pact_magic.ts`, `pact_magic_dag.ts`, `alternate_magic_helpers.ts`, `capability_status_source.ts`, `shadow_magic.ts`, `truename_magic.ts`.
   - *Track 2 (Vestiges Batch A — 25 new, A–G)* & *Track 3 (Vestiges Batch B — 24 new, H–Z incl. 4 Epic)*
   - *Track 4 (Shadow Mysteries — Fundamentals + Apprentice, 28 new)* & *Track 5 (Shadow Mysteries — Initiate + Master, 38 new)*
   - *Track 6 (Truename Utterances — Evolving Mind, 42 new)* & *Track 7 (Truename Utterances — Crafted Tool + Perfected Map, 20 new + `fortify_armor` rename)*
   - *Track 8 (15 ToM Feats + 3 Base Class JSON updates)*
   - *Track 9 (15 ToM Prestige Classes)*

---

## 7. Step-by-Step Execution Order

1. **Step 1 — Engine SPOC Consolidation, Prestige Advancement & Schema v6** (Track 1)
2. **Step 2 — Parallel JSON Authoring** (Tracks 2–9: Vestiges, Shadow Mysteries, Truename Utterances, 15 Feats + 3 Base Classes, 15 PrCs) + register IDs in `system_content_tom_ids.ts`, `system_content_files.ts`, `system_content_class_ids.ts`, `system_content_feat_ids_*.ts`.
3. **Step 3 — Zod Bulk Validation:** Run a single `bun -e` validation script checking 100% of vestiges (`51/51`), shadow mysteries (`69/69`), truename utterances (`65/65`), new feats (`15/15`), and new PrCs (`15/15`).
4. **Step 4 — Allowlist Pruning, Parity Check & Live-Pipeline Tests:** Prune all **9** `M255.2` rows from `content_parity_allowlist.json`, update `m221c_batch9`, `m245`, `audit_content_parity.test.ts`, and create `tests/dnd35e/m255_2_tome_of_magic_catalogs.test.ts`.
5. **Step 5 — SSOT Sync, Milestones & Full 8-Stage `.\verify.bat`:** Update `docs/ssot/ssot_dnd35e.json`, `docs/MILESTONES.md`, run `prettier`, `map-codebase.ts`, `audit-content-parity.ts --write`, recompute primitive fingerprints, and pass all 8/8 stages of `.\verify.bat`.
