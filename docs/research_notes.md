# Milestone 235 Research Notes — Automated Content-Parity Scanner & Baseline Report

> **Phase 1 — Research Pass** (`AGENTS.md` §1)
> **Scope:** Task 235.1 (`scripts/audit-content-parity.ts` read-only scanner) & Task 235.2 (`docs/dnd35e/CONTENT_PARITY_REPORT.md` prioritized backlog keyed to M236–M251 + cross-campaign drift diff across all 5 campaigns).
> **Status:** Pass 1 ready for user review and confirmation before Phase 2 (`./docs/implementation_plan.md`). No implementation files have been modified.

---

## 1. Problem Space & Verified Codebase Discovery

### 1.1 Exact On-Disk Ruleset Inventory (`public/data/rulesets/dnd35e/`)

`docs/MILESTONES.md:3072,3080` references *"19 directories + 12 top-level files (1,677 JSON files)"*. Actual disk state after Phase 64 is **21 subdirectories (1,750 JSON files) + 12 top-level files = 1,762 JSON files (3,230.8 KB)**:

| Kind | Registry / File | Files | Size (KB) | Target Milestone |
| --- | --- | ---: | ---: | --- |
| Dir | `classes/` | 58 | 537.6 | M237 (Core 11 PHB), M238 (Non-PHB base), M239 (Prestige) |
| Dir | `conditions/` | 48 | 24.6 | M246 |
| Dir | `creature_types/` | 15 | 22.5 | M236 |
| Dir | `deities/` | 37 | 109.6 | M236 |
| Dir | `diseases/` *(new in Phase 64)* | 20 | 21.0 | **Unassigned (confirm: M246 or M236?)** |
| Dir | `domains/` | 22 | 42.8 | M236 |
| Dir | `feats/` | 367 | 325.5 | M243 (`a*`–`l*`), M244 (`m*`–`z*`) |
| Dir | `items/` | 308 | 267.4 | M250 |
| Dir | `maneuvers/` | 19 | 14.0 | M245 |
| Dir | `poisons/` *(new in Phase 64)* | 48 | 45.7 | **Unassigned (confirm: M246 or M250?)** |
| Dir | `psionic_powers/` | 42 | 39.4 | M245 |
| Dir | `races/` | 175 | 642.7 | M240 (humanoid), M241 (non-dragon monster), M242 (dragon) |
| Dir | `shadow_mysteries/` | 3 | 2.8 | M245 |
| Dir | `skill_tricks/` | 1 | 1.5 | M245 |
| Dir | `skills/` | 56 | 66.5 | M245 |
| Dir | `soulmelds/` | 4 | 10.9 | M245 |
| Dir | `spells/` | 485 | 878.3 | M246 (Conj/Necro/Univ), M247 (Abj/Div), M248 (Evo/Ench/Ill), M249 (Trans) |
| Dir | `subtypes/` | 21 | 11.5 | M236 |
| Dir | `templates/` | 16 | 28.3 | M236 |
| Dir | `truename_utterances/` | 3 | 4.5 | M245 |
| Dir | `vestiges/` | 2 | 3.4 | M245 |
| Top | `command_authority.json` | 1 | 19.7 | M236 |
| Top | `crafting_rules.json` | 1 | 4.7 | M250 |
| Top | `demographic_profiles.json` | 1 | 7.9 | M236 |
| Top | `effects.json` *(base content)* | 1 | 1.7 | M251 |
| Top | `familiars.json` | 1 | 8.0 | M236 |
| Top | `item_enhancements.json` | 1 | 25.2 | M250 |
| Top | `leadership.json` | 1 | 2.3 | M236 |
| Top | `reincarnate_tables.json` | 1 | 2.2 | M236 |
| Top | `settlement_categories.json` | 1 | 3.3 | M236 |
| Top | `species_compatibility.json` | 1 | 13.5 | M236 |
| Top | `stage_tables.json` | 1 | 36.9 | M236 |
| Top | `status.json` *(base content)* | 1 | 5.0 | M251 |
| **Total** | **21 subdirs + 12 top-level** | **1,762** | **3,230.8** | **M236–M251** |

Note also: `diseases/golden_ice_ravage.json` is stored under `diseases/` (legacy path) while other ravages live under `poisons/`.

### 1.2 Exact Campaign Inventory (`public/data/campaigns/`)

| Campaign | `rulesetId` | Top-Level JSON Files | Subdirs |
| --- | --- | ---: | --- |
| `default` | `classic` | 48 | `[]` |
| `dnd35e-crypt` | `dnd35e` | 37 | `[]` |
| `megacampaign` | `classic` | 31 | `[]` |
| `realms-of-shroudgarde` | `dnd35e` | 45 | `[]` |
| `shroudgarde` | `classic` | 46 | `[]` |

Two important discrepancies from `docs/MILESTONES.md:3180`:
1. **None** of the 5 campaigns contain a `conditions/` subdirectory on disk (`conditions/` exists only under `public/data/rulesets/dnd35e/conditions/`).
2. Out of **46** JSON filenames shared across `≥2` campaigns, **44 differ by SHA-1 hash** (only `keybinds.json` and `need_definitions.json` are identical across all sharing campaigns). Crucially, the campaigns span **two rulesets** (3 `classic`, 2 `dnd35e`), so naive byte-diffing will flood the report unless we separate **intentional narrative/ruleset overrides** (`areas.json`, `entities.json`, `quests.json`, `dialogues.json`, `manifest.json`, `theme.json`, `tiles.json`) from **rule-bearing shadow copies** (`status.json`, `effects.json`, `fields.json`, `items.json`, `law_profiles.json`, `reactions.json`, `tag_registry.json`, `trait_registry.json`, `rules.json`, `spawn_pools.json`).

### 1.3 Live Verification of Seeded Defects & Newly Surfaced Real Issues

Inspecting the roadmap's example defects reveals that Phase 64 already resolved several of them, while surfacing **real live parity issues** the scanner must catch:

| Entry | Roadmap Claim | Actual Current State on Disk | Scanner Signal Expected |
| --- | --- | --- | --- |
| `races/dwarf.json` | Missing `+2` vs. poison | Has `dwarven_resistance_poison` (`+2` vs. `effect:poison`), **AND** unconditional `saveBonuses: { fort: 2, ref: 2, will: 2 }` | Flag broad unconditional `saveBonuses` anomaly for human review (Dwarves get `+2` vs. spells/SLAs/poison, not all saves) |
| `items/necklace_of_adaptation.json` | `"inhaled_poison"` mismatch | Fixed: `"effect:poison+vector:inhaled"` | `wired` (positive calibration check) |
| `spells/heal.json` | Missing `"diseased"` | Fixed: `curesConditions` includes `"diseased"` | `wired` (positive calibration check) |
| `spells/poison.json` | Missing file | Exists on disk (along with `spells/contagion.json`) | `wired` |
| `classes/monk.json` | Prose-only `purity_of_body`, `diamond_body` | Both now carry `grantedTags`; **however**, `evasion` & `still_mind` have **no** backing modifiers/tags/overrides in `featureDetails` | Must distinguish `feature:<id>` auto-consumed tags (e.g., `feature:evasion` in `protocol_keys.constants.ts:171`) from truly `prose-only` features (`still_mind`) |
| `classes/druid.json` & `classes/paladin.json` | Prose-only immunities | `venom_immunity` (`immunity:poison`) and `divine_health` (`immunity:disease`) now carry tags | `wired` for tag presence; flag `immunity:` vs `immune:` prefix alias drift! |
| `classes/shadowcaster.json` | Scope bug on poison/disease immunity | `sustaining_shadow_3` now uses `immunity:poison:nonmagical`, `immunity:disease:nonmagical`; **however**, `umbral_sight_30`, `umbral_sight_60`, `sustaining_shadow_1/2/4` emit `"senses:darkvision:30"`, `"senses:darkvision:60"`, `"senses:see_in_darkness"`, `"sustaining_shadow:*"` — **zero consumers in `src/`**! | `tag-or-schema-mismatch` (unrecognized/dead tag strings) |
| `domains/destruction.json` | Missing/bad `contagion` ref | `domainSpells["3"] === "contagion"` resolves; **however**, `grantedPowerBundle.modifiers` is `[]` and `activatedAbilities` has no effect payload while `grantedPowerDescription` states *"Smite 1/day: +4 attack, +cleric level damage"* | `prose-only` |

**Major discovery — dual immunity prefix drift:** `src/rulesets/dnd35e/constants/protocol_keys.constants.ts:112` declares `DND35E_TAG_PREFIX.Immune = 'immune:'`, **not** `'immunity:'`. `src/rulesets/dnd35e/afflictions/affliction_immunity.ts:13–14` accepts **both** `'immune:'` and `'immunity:'`, whereas `pool_ability_resolver.ts:946,2794` and `dnd35e_ranged_adapter.ts:259` check only `'immune:'`. Meanwhile `monk.json`, `druid.json`, `paladin.json`, and `shadowcaster.json` emit `'immunity:*'`. The scanner should explicitly detect unrecognized/aliased tag prefixes across **all** registries (`immunity:`, `immune:`, `senses:`, `sustaining_shadow:`, `trait:`, `armor:`, `load:`, `alignment:`, `lang:`, `bypass:`, `effect:`, `vector:`).

---

## 2. Phase 1 Checklist

### 2.1 Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Protocol tag validation logic duplicated inside `scripts/run-validator.ts` (`checkEnhTag` + two branches of `scanProtocolTags`, lines 603–618, 706–738) | Extract pure shared helper `validateProtocolTag(tag, contextLabel)` into a shared script/util helper (or reuse inside `scripts/run-validator.ts` and `scripts/audit-content-parity.ts`) | Eliminates 3x copy-pasted prefix `if/else` chains right now; guarantees M235 report and M252 CI gate (`run-validator.ts`) share the exact same canonical tag sets from `protocol_keys.constants.ts`. | Keep `run-validator.ts` behavior strictly unchanged in M235 (do NOT turn M235 into a failing CI gate yet — M235 is read-only discovery). Only add new prefix checks (`immunity:`, `senses:`, `effect:`, `vector:`) in the *parity scanner* or behind a non-fatal audit mode until M236–M251 fix existing debt. | **Generalize (extract shared tag-check helper, additive audit mode)** |
| Scanner orchestration & classification engine (`wired` / `prose-only` / `tag-or-schema-mismatch` / `missing-reference` / `intentionally-narrative`) | Split `scripts/audit-content-parity/` into small, single-concern modules (generic report/finding types & Markdown emitter + D&D 3.5e registry descriptors & prose/ref/tag evaluators + campaign drift comparator) | Matches the existing `scripts/audit-dnd35e-corpus/` pattern (clean modular files under `~250` lines), keeps D&D 3.5e rules out of generic report/diff logic, and makes M252 allowlist + exit-code gating a tiny diff. | Do **not** build a full multi-ruleset plugin framework in `src/` or touch runtime ECS/loader code — this is dev-time CLI tooling under `scripts/`, not Tier 1 runtime architecture. | **Keep in `scripts/audit-content-parity/` (modular, read-only)** |
| Cross-campaign drift diff | Generic JSON structural diff helper comparing campaigns against canonical base (grouped by `rulesetId`) | Reuses across all 5 campaigns now and future mod campaigns; distinguishes structural key additions/removals from pure hash diffs. | Do **not** merge or auto-rewrite campaign files in M235 (strictly read-only). Exclude cosmetic/layout fields (`fg`, `bg`, `spriteId`, `x`, `y`) from rule-drift noise. | **Generalize as pure read-only structural diff helper in `scripts/`** |
| Hardcoded prose-only allowlist | Optional JSON allowlist path (`scripts/audit-content-parity/allowlist.json` or empty placeholder in M235, populated in M252) | Lets M235 output clean baseline counts and M252 lock in `intentionally-narrative` / explicitly deferred entries without editing `.ts` files. | Do **not** pre-suppress defects in M235 to artificially lower findings. Keep allowlist empty or strictly documented narrative-only entries until review. | **Defer population to M252; keep schema ready in M235** |

---

### 2.2 Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Existing Call Sites Audited | Canonical SPOC Owner | Reuse / Consolidation Plan |
| --- | --- | --- | --- |
| Canonical protocol tag sets (`trait:`, `armor:`, `load:`, `alignment:`, `bypass:`, `immune:`, `effect:`, `vector:`, `senses:`, `feature:`, `ruleKey`) | `scripts/run-validator.ts:603–618, 706–738` (3x duplicated inline checks; misses `immune:`, `immunity:`, `senses:`, `effect:`, `vector:`, `feature:`); `src/rulesets/dnd35e/afflictions/affliction_immunity.ts:13–14` | `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` (and `src/constants/protocol_keys.constants.ts` for Console `senses:*` / `lang:*`) | Import canonical sets directly from `protocol_keys.constants.ts` (zero hardcoded tag lists in scanner). Also scan `src/` statically (regex index of literal prefixed tags) to catch *inert/dead* tags like `senses:darkvision:30` and `sustaining_shadow:*`. |
| Declared ruleset file registry (21 dirs + 12 top-level files) | `src/rulesets/dnd35e/system_content_files.ts` (31 descriptor groups, 1,760 files); `scripts/run-validator.ts:565` (disk parity); `scripts/audit-dnd35e-corpus/registry_index.ts:25–44` (only 10 registries!) | `DND35E_SYSTEM_CONTENT_FILES` + `dnd35e` base content descriptors (`status.json`, `effects.json`) | Reuse `DND35E_SYSTEM_CONTENT_FILES` + base descriptors (or direct disk scan cross-checked against them) so **all 21 dirs + 12 top-level files** are scanned automatically when new registries are added. Do NOT copy the incomplete 10-registry list from `audit-dnd35e-corpus/registry_index.ts`. |
| Structural & cross-reference validation | `src/rulesets/dnd35e/dnd35e_validator.ts` (`validateDnD35eSystemContentIntegrity`) + `src/rulesets/dnd35e/validation/class_race_validator.ts` + `src/editor/campaign_validator.ts` | `validateDnD35eSystemContentIntegrity` | Invoke or reuse `validateDnD35eSystemContentIntegrity` directly for checks it already owns (classes, feats, skills, spells, domains' `domainSpells`, races, templates, items, reincarnate tables, afflictions) — do **not** duplicate those checks! Layer *additional* checks it currently lacks (e.g., `deities.domains` / `favoredWeaponId`, `conditionEffects` references in `curesConditions`, `spell.effectUnits` `afflictionId` / `statusEffectId`, `familiars` / `leadership` / `command_authority` cross-refs). |
| Affliction preset behavioral profile (`Rule 21`) | `src/rulesets/dnd35e/afflictions/affliction_profile.ts` (`resolveAfflictionBehaviorProfile`) | `resolveAfflictionBehaviorProfile` | Evaluate `diseases/` and `poisons/` entries through their resolved `AfflictionBehaviorProfile` (plus `behaviorProfile` overrides and `initialEffects`/`periodicEffects`/`abilityDeltas`/`targetingAndBypass`), so valid preset-backed entries are never false-flagged as `prose-only`. |
| Repo root & deterministic formatting helpers | `scripts/audit-dnd35e-corpus/source_inventory.ts` (`REPOSITORY_ROOT`), `scripts/run-validator.ts` (`PROJECT_ROOT`), `scripts/audit-dev-tools.ts` | Reuse `process.cwd()` / `import.meta.url` relative root + pure deterministic sorting | Keep `scripts/audit-content-parity.ts` standalone with zero side effects and deterministic sort order (by milestone bucket → severity → registry → entryId) so re-runs produce identical diffs. |
| Campaign loading | `scripts/run-validator.ts` reads `public/data/campaigns/*` directly | `public/data/campaigns/<id>/manifest.json` + JSON files | Read campaigns directly from disk (no Vite dev server needed), grouped by `manifest.rulesetId`. |

---

### 2.3 Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)

- **Tier 1 Console (`src/core/`, `src/systems/`, `src/types/`):** Zero changes. M235 is strictly dev-time read-only discovery tooling under `scripts/` + report doc under `docs/dnd35e/`.
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):** Zero changes to runtime rules or validators in M235. Scanner imports existing pure constants (`protocol_keys.constants.ts`, `system_content_files.ts`, `dnd35e_validator.ts`, `affliction_profile.ts`) read-only.
- **Tier 3 System Content (`public/data/rulesets/dnd35e/`, `public/data/campaigns/*`):** Zero edits in M235.
- **"New Content Mod" Litmus Test (applied to the scanner itself):** *"If a new JSON registry directory or a brand-new feat/spell/disease/poison/item is added tomorrow, would `scripts/audit-content-parity.ts` require a `.ts` edit to scan it?"*
  - Registry specs use declarative descriptor rows (`{ registry, isBaseFile, idFields, milestoneRouter, backingFieldExtractors, proseFields, referenceExtractors }`), with a fallback generic descriptor for any unknown directory/file on disk (so new registries are surfaced rather than silently skipped).
  - Classification logic checks **declarative structural traits** (does the entry have modifiers, ruleOverrides, grantedTags, immunities, vulnerabilities, energyResistances, effectUnits, activatedAbilities, resourcePool, riders, slaUnlocks, behavioral preset profile, etc.?) — **never** `if (entry.id === 'dwarf')` or `if (entry.id === 'monk')` content-ID branches.
  - Note: Any tag-prefix validation derives allowed sets from `protocol_keys.constants.ts` and a static literal-tag consumer index scanned from `src/`, so adding a new `DND35E_TRAIT_TAG` or consuming a new `senses:*` tag in `src/` automatically updates parity results with zero scanner edits!

---

### 2.4 Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned M235 Deliverable | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| `scripts/audit-content-parity.ts` (+ `scripts/audit-content-parity/*.ts` helpers) | Imports `protocol_keys.constants.ts`, `system_content_files.ts`, `dnd35e_validator.ts`, `affliction_profile.ts` | Must pass `tsc -p tsconfig.scripts.json --noEmit` (`lint:scripts`), `knip` (`lint:deadcode`, since `knip.json` includes `scripts/**/*.ts`!), `bun scripts/check-file-length.ts`, and `depcruise` (`lint:arch`) | Future M252 will wire it into `verify.sh`, `verify.bat`, and `package.json` scripts (NOT in M235) |
| Shared protocol-tag helper extracted from `scripts/run-validator.ts` *(if approved)* | `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`, `src/constants/protocol_keys.constants.ts` | `scripts/run-validator.ts` behavior MUST remain 100% identical (0 new failures); `bun run validate:campaigns` passes | Reused by `scripts/audit-content-parity.ts` and later M252 CI gate |
| `docs/dnd35e/CONTENT_PARITY_REPORT.md` (+ optional JSON sidecar?) | Generated deterministically by `bun scripts/audit-content-parity.ts` | Input backlog for M236–M251 audits | Cross-reference discrepancies with `docs/MILESTONES.md` (19 vs 21 dirs, 0 campaign `conditions/` dirs, already-fixed Phase 64 defects) |
| Tests (`tests/scripts/` or `tests/dnd35e/` smoke test?) | Exercises scanner against real `public/data/rulesets/dnd35e/` disk files | Confirms deterministic output, zero crashes across all 1,762 files, and detection of seeded known issues (`domains/destruction.json`, `classes/shadowcaster.json` dead `senses:*` tags, `classes/monk.json` `still_mind`, `immunity:` vs `immune:` alias drift) | Must keep test execution fast (<1–2s) in `bun test --parallel --no-isolate` |
| Docs / SSOT | No `src/` files added/moved/deleted → `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`, `docs/SSOT_CLASSIC.md` remain unchanged | `docs/MILESTONES.md` updated only on user-confirmed milestone scope (M235 completion + `diseases/`/`poisons/` assignment note) | No Prettier churn on `src/` (since `prettier` targets `src/**/*.{ts,tsx,css,html}`) |

---

### 2.5 Task-Specific Research Considerations *(Self-Extending)*

1. **Q1 — How do we prevent massive false positives on `prose-only` vs. missing real gaps?**
   - **Finding:** Two traps dominate automated parity scans in D&D 3.5e:
     - *False positive A (implicit engine wiring by ID):* e.g., `classes/monk.json` `featureDetails.evasion` has no `grantedTags`/`modifiers` inside JSON, yet `src/rulesets/dnd35e/constants/protocol_keys.constants.ts:171` defines `feature:evasion` and runtime resolvers read `evasionTier`. Scanning `src/` for literal references to `feature:<id>`, `trait:<id>`, `<entryId>`, and `ruleKey`s lets us emit a distinct confidence flag (`likely-id-wired-in-ts`) instead of falsely calling it `prose-only`!
     - *False positive B (non-mechanical flavor prose & prerequisite/description text):* Splitting `description` keywords into weighted mechanical signals (numeric bonuses like `[+-]\d+`, `immun(e|ity)`, `resist(ance)?`, `save|saving throw`, `DC \d+`, `per day|/day`, `speed`, `darkvision`, `damage`, `condition`, `spell-like`, `heal`, `cure`, `bypass`, `DR \d+`, `concealment`, `miss chance`, `grapple`, `AoO`, `flank`, `penalty`, `bonus`, `advantage`, `disadvantage`, `suppress`, `negate`, `cannot`) and scoring **sub-features independently** (e.g., per `class.featureDetails[k]`, per `domain.grantedPowerBundle`, per `race` trait) gives far sharper signal than file-level keyword matching.
     - *False positive C (preset-backed registries):* `diseases/`, `poisons/`, `creature_types/`, `subtypes/`, `conditions/`, and top-level lookup tables (`stage_tables.json`, `species_compatibility.json`, `demographic_profiles.json`, `settlement_categories.json`, `reincarnate_tables.json`, `leadership.json`, `command_authority.json`, `crafting_rules.json`) are structured rule data rather than description-only entries; diseases/poisons must be checked via `resolveAfflictionBehaviorProfile(def)` + effect fields rather than naive `modifiers.length > 0`.

2. **Q2 — How should `diseases/` (20) and `poisons/` (48) be assigned to M236–M251?**
   - **Finding:** `docs/MILESTONES.md` was written before Phase 64 split `diseases/` and `poisons/` out as standalone directories (21 dirs vs. 19 listed). Every single file in `public/data/rulesets/dnd35e/` should map cleanly to a milestone bucket (no orphaned "unbucketed" findings). Natural fit: route `diseases/` and `poisons/` to **M246** (alongside `conditions/` and Conjuration/Necromancy healing/affliction spells) — OR split `poisons/` to **M250** (items/crafting) and `diseases/` to **M246**. We should confirm the user's preferred bucket mapping before Phase 2.

3. **Q3 — How do we distinguish intentional campaign overrides from drifted shadow-copies?**
   - **Finding:** Comparing raw SHA-1 hashes across all 5 campaigns flags 44/46 shared files as "drifted", which is mostly noise. We should classify shared campaign files into 3 explicit drift tiers:
     - **Tier A — Ruleset/Core Shadow Copies** (`status.json`, `effects.json`, `fields.json`, `items.json`, `law_profiles.json`, `reactions.json`, `tag_registry.json`, `trait_registry.json`, `rules.json`): compare **per entry ID**, reporting keys present in one campaign with missing/divergent mechanical fields relative to peers of the **same `rulesetId`** (`classic` vs `dnd35e`) AND cross-ruleset base (`public/data/rulesets/dnd35e/status.json`, `effects.json`).
     - **Tier B — World/Simulation Policies** (`ai.json`, `agreements.json`, `ambitions.json`, `crops.json`, `demographic_profiles.json`, `encounter_profiles.json`, `end_conditions.json`, `factions.json`, `job_types.json`, `knowledge_propagation.json`, `nemesis_hierarchies.json`, `occupations.json`, `phase_blocks.json`, `policies.json`, `preference_pools.json`, `relationship_thresholds.json`, `rumor_propagation.json`, `schedules.json`, `schemes.json`, `settlement_categories.json`, `spawn_pools.json`, `trigger_templates.json`, `triggers.json`, `villains.json`): summarize entry-count / schema-key divergence only.
     - **Tier C — Campaign-Authored Content** (`areas.json`, `dialogues.json`, `entities.json`, `manifest.json`, `quest_templates.json`, `quests.json`, `theme.json`, `tiles.json`, `identity_generation.json`, `personality_generation.json`): skip content-value diffing (only verify cross-references to valid `status`/`effect`/`item`/`condition` IDs!).

4. **Q4 — Should the scanner emit a machine-readable JSON sidecar alongside `docs/dnd35e/CONTENT_PARITY_REPORT.md`?**
   - **Finding:** Human reviewers (M236–M251) want the concise, grouped Markdown backlog (`docs/dnd35e/CONTENT_PARITY_REPORT.md`). However, **M252** will need deterministic diffing and allowlist matching against structured records (`{ id, registry, subKey, category, milestone, code, evidence }`), and keeping a `--json` flag (or sidecar file `docs/dnd35e/content_parity_baseline.json`) makes regression tracking trivial without scraping Markdown tables! Confirm whether to emit only the Markdown file (with `--json` stdout flag) or commit both Markdown + JSON sidecar.

5. **Q5 — What tooling constraints apply to `scripts/audit-content-parity.ts` under `./verify.sh`?**
   - **Finding:**
     - `tsconfig.scripts.json` compiles `scripts/**/*` with strict TypeScript (`exactOptionalPropertyTypes: true`, no `any`, explicit return types).
     - `knip.json` includes `scripts/**/*.ts` in both `entry` and `project` — so every helper file and export in `scripts/audit-content-parity/` must be actively imported/used (no orphaned exports or dead files).
     - `scripts/audit-content-parity.ts` must NOT call `Math.random()`, `Date.now()` (avoid volatile timestamps inside the committed Markdown report so re-running produces zero spurious diffs!), or touch the DOM.
     - File length limit: `scripts/check-file-length.ts` targets `src/`, and `AGENTS.md` §8 advises splitting files around ~250 lines regardless.

---

## 3. Open Design Choices for User Confirmation

Before proceeding to **Phase 2 (`./docs/implementation_plan.md`)**, please confirm your preference on these 3 items:

1. **Bucket mapping for `diseases/` (20) & `poisons/` (48):**
   - **Recommended:** Route both `diseases/` and `poisons/` to **M246** (alongside `conditions/` and Conjuration/Necromancy healing/affliction spells), and note the updated total (`21 directories + 12 top-level = 1,762 files`) in the report header (and optionally in `docs/MILESTONES.md`).
   - *Alternative:* Route `diseases/` to **M246** and `poisons/` to **M250** (items/crafting).
2. **Protocol-tag validation helper extraction:**
   - **Recommended:** Extract the duplicated `checkEnhTag` / `scanProtocolTags` logic in `scripts/run-validator.ts` into a tiny shared helper reused by both `run-validator.ts` (zero behavior change) and `scripts/audit-content-parity.ts` (extended with `immunity:`, `immune:`, `senses:`, `effect:`, `vector:`, `sustaining_shadow:` + static `src/` dead-tag indexing).
   - *Alternative:* Leave `scripts/run-validator.ts` untouched in M235 and defer helper extraction to M252.
3. **Report output artifacts:**
   - **Recommended:** Commit `docs/dnd35e/CONTENT_PARITY_REPORT.md` (no volatile timestamps, deterministic ordering, summary table + M236–M251 grouped backlog + engine-vs-JSON triage + 5-campaign drift matrix) **plus** support a `--json` CLI flag (writing `docs/dnd35e/content_parity_baseline.json` only when `--write-json` is passed, or always if preferred — your call).

---

*Awaiting user confirmation on `./docs/research_notes.md` before drafting `./docs/implementation_plan.md` (Phase 2).*
