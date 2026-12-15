# D&D 3.5e Compendium & Cartridge Catalogue

This directory is a documentation-only cross-reference between the extracted source material in [`docs/dnd35e/corpus/compendium/`](../compendium/) and [`docs/dnd35e/corpus/rules/`](../rules/) and the currently implemented D&D 3.5e cartridge (verified against runtime baseline **M221A**, global runtime fingerprint `3cfba7d85ab08f386de1ef3e8b5be811f89fa5737a993306e74276042d42ff32`). It is an **implementation inventory and authoring-triage aid**, not a claim of complete D&D 3.5e rules parity.

## Documents

| Document | Purpose |
| :--- | :--- |
| [Audit Contract](../../../archive/2026-12-06/AUDIT_CONTRACT.md) | Authoritative per-entry schema, stable IDs, evidence/readiness rules, lineage invalidation, and registry contracts (archived `2026-12-06`). |
| [Audit Progress](../../../archive/2026-12-06/AUDIT_PROGRESS.md) | Workstream tracker (`W0`–`W16`), wave history, and chronological execution log (archived `2026-12-06`). |
| [Audit Validation Snapshot](audit/VALIDATION.md) | Current counts, validator commands, test baselines, and known canonical source defects. |
| [Gap Backlog](audit/GAP_BACKLOG.md) | Consolidated, dependency-ordered backlog of **73** open Cartridge gaps (**0** open Console gaps; all **118 / 118** Console gaps closed in M219, **80** Cartridge gaps closed across M220 [`65`] and M221A [`15`] and retained as closed records). |
| [Reverse Gaps](audit/REVERSE_GAPS.md) | Reverse inventory of **311** live Tier-3 game-only artifacts with no canonical source match. |
| [Class coverage](CLASSES.md) | All 11 PHB compendium classes, their game artifacts, feature coverage, and 360-entry class ledger context. |
| [Spell coverage](SPELLS.md) | Index to the partitioned catalogue covering all **4,654** canonical spell entries (`275` artifact matches). |
| [Rules corpus](RULES_CORPUS.md) | Canonical index of all **250** standalone rules pages under `docs/dnd35e/corpus/rules/`. |
| [Monster coverage](MONSTERS.md) | Index to the partitioned matrix for all **975** monster/template source stubs (`975` `source-blocked`). |
| [Rules and primitives](RULES_AND_PRIMITIVES.md) | Rule-family matrix, **27 / 27** spell effect-unit dispatch table, and links to all **224** primitive families. |
| [Implemented game content](GAME_CONTENT.md) | Reverse catalogue of the current Tier-3 JSON registries and **802** campaign actor evidence records. |

## Completed Full-Catalogue Audit Summary (`9,473 / 9,473` Reviewed, `0` Pending)

| Domain | Reviewed | Total | Exact / Alias / Related Matches | Notes |
| :--- | ---: | ---: | ---: | :--- |
| `classes` | 360 | 360 | 24 exact | Includes 11 PHB root classes + 349 base/prestige/epic entries; 31 class artifacts exist (`7` reverse game-only). |
| `deities` | 38 | 38 | 38 `unresolved` (no 1:1 registry) | Game deity `tagAffinities`, boons, and wrath are game-authored; `0` deity rows are `verified-implemented`. |
| `feats` | 1,966 | 1,966 | 176 exact | Includes 150 feat artifacts (`2` reverse game-only). |
| `items` | 405 | 405 | 6 exact, 2 alias, 7 related | 255 item artifacts (`226` reverse game-only mundane/standard items). |
| `monsters` | 975 | 975 | 64 exact | All 975 rows are `source-blocked` sparse stubs (`<= 30` lines). |
| `psionics` | 430 | 430 | 16 exact | All 16 shipped `psionic_powers` artifacts match canonical powers (`0` reverse game-only). |
| `races` | 395 | 395 | 1 exact, 27 alias | Aggregate union of `By Subraces` and `By Book`; legacy `.html` race links are absent from disk. |
| `rules` | 250 | 250 | 250 `unresolved` (no 1:1 registry) | Covers 5 root pages and 17 populated rule directories (`46` `verified-implemented`). |
| `spells` | 4,654 | 4,654 | 272 exact, 3 alias | 303 shipped spell artifacts (`19` reverse game-only); all `27 / 27` effect-unit schemas have runtime dispatch. |
| **Total** | **9,473** | **9,473** | **559 exact · 32 alias · 7 related · 288 unresolved · 8,587 none** | **100% reviewed (`0` pending)** |

### Canonical Readiness Distribution (`9,473` Entries)

| Readiness | Count | Share |
| :--- | ---: | ---: |
| `composition-required` | 5,841 | 61.7% |
| `source-blocked` | 2,210 | 23.3% |
| `cartridge-primitive-missing` | 388 | 4.1% |
| `declared-only` | 409 | 4.3% |
| `authorable-now` | 406 | 4.3% |
| `verified-implemented` | 163 | 1.7% |
| `reference-only` | 56 | 0.6% |
| `console-primitive-missing` | 0 | 0.0% |

- **Primitive Registry & Gap Totals:** **224** audited primitive families (**182 Console** [`177` complete, `5` partial cartridge-blocked] + **42 Cartridge** [`10` complete, `32` partial after M220 promoted `6` families and Wave 221A promoted `3` additional families]), **222** validated primitive fingerprints, and **153** registered primitive gaps (**73** open [`0 Console` + `73` Cartridge] + **80** closed across M220 [`65`] and M221A [`15`] and retained as closed records; all `118 / 118` Console gaps closed in M219) consolidated in [Gap Backlog](audit/GAP_BACKLOG.md).
- **Reverse & Campaign Totals:** **311** reverse game-only artifacts ([Reverse Gaps](audit/REVERSE_GAPS.md)) and **802** campaign actor evidence records ([`audit/campaign-actor-evidence.jsonl`](audit/campaign-actor-evidence.jsonl)).

## How to read the audit ledgers and legacy partition matrices

### Canonical audit presence (`audit/*.jsonl`)

| Label | Meaning |
| :--- | :--- |
| **`exact`** | A live Tier-3 game artifact matched by exact normalized title/ID within the owning domain. Presence alone never proves behavioral parity. |
| **`alias`** | Deterministic documented naming variation (`Mass X` vs. `X, Mass`, `Dragon, Black` vs. `Black Dragon`, plural/singular race aliases, etc.). |
| **`related`** | Deterministic base-family or enhancement/packaging match (e.g., `+1 Longsword` or base template family), never counted as exact parity. |
| **`unresolved`** | Domains without a 1:1 Tier-3 content registry (`rules` and `deities`). |
| **`none`** | No canonical Tier-3 artifact matched under deterministic matching rules. |

### Canonical audit readiness (`audit/*.jsonl`)

| Readiness | Definition |
| :--- | :--- |
| **`verified-implemented`** | Correct artifact and live runtime path exist with passing live-pipeline test evidence covering the canonical mechanic. |
| **`declared-only`** | A matching artifact or mechanical data block exists, but live-pipeline behavioral parity is not yet verified. |
| **`authorable-now`** | Existing schemas and resolvers support the mechanic via declarative Tier-3 authoring plus live tests. |
| **`composition-required`** | Supporting primitives exist, but new orchestration, multi-hook composition, or lifecycle wiring is still needed. |
| **`cartridge-primitive-missing`** | A D&D 3.5e-specific formula, resolver, progression hook, or rule extension is absent (`primitiveGapIds` non-empty). |
| **`console-primitive-missing`** | A reusable ruleset-agnostic Console engine primitive is absent (`primitiveGapIds` non-empty). |
| **`source-blocked`** | Canonical source text is incomplete, sparse stub (`monsters`), missing linked `.html`, or extraction-contaminated. |
| **`reference-only`** | Prose, advice, summary table, or non-mechanical rule explanation rather than an implementable game option. |

*(Legacy pre-audit partition tables under `CLASSES.md`, `monsters/*.md`, and `spells/*.md` still display their initial triage labels `Present` / `Partial` / `Not found` and `Ready candidate` / `Partial` / `Missing extension` / `Unknown` / `N/A`; the authoritative clause-verified dispositions live in `audit/*.jsonl`.)*

## Source-quality limitations

- **All 975 monster files are sparse stubs** (`<= 30` lines) lacking full stat blocks and special-ability text; all `975` are `source-blocked`.
- **All 395 race rows** expand the aggregate `RACES` index whose `.html` subrace links do not exist on disk (`374` `source-blocked`, `12` `declared-only`, `9` `reference-only`).
- **Spell extraction defects** affect `763` partial-quality spell entries (`3,891` complete, `763` partial out of `4,654`), including displaced bodies, mojibake/U+FFFD corruption, index-dump overwrites, and `No description available.` stubs documented in [Validation Snapshot](audit/VALIDATION.md).
- **Duplicate-title hygiene:** Canonical spells maintain **0** normalized duplicate-title groups across `4,654` entries (`36` source-qualified `Name (Source).md` variants); `compendium/spells/README.md` is excluded from canonical spell entries.

## Canonical implementation references

The primary implementation references used for this audit are [`src/rulesets/dnd35e/`](../../../../src/rulesets/dnd35e/), [`src/rulesets/dnd35e/types/system/spell_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/spell_system.types.ts), [`src/rulesets/dnd35e/types/system/effect_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/effect_system.types.ts), [`src/rulesets/dnd35e/types/system/creature_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/creature_system.types.ts), [`public/data/rulesets/dnd35e/`](../../../../public/data/rulesets/dnd35e/), [`public/data/campaigns/dnd35e-crypt/entities.json`](../../../../public/data/campaigns/dnd35e-crypt/entities.json), and the generated ownership map [`docs/SSOT_DND35E.md`](../../../SSOT_DND35E.md).

No runtime source (`src/`), campaign/ruleset JSON (`public/`), or test file (`tests/`) was modified by this audit.
