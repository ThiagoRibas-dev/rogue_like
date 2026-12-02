# D&D 3.5e Compendium & Cartridge Catalogue

This directory is a documentation-only cross-reference between the extracted source material in [`docs/dnd35e/corpus/compendium/`](../compendium/) and the currently implemented D&D 3.5e cartridge. It is an **implementation inventory and authoring-triage aid**, not a claim of complete D&D 3.5e rules parity.

## Documents

| Document | Purpose |
| :--- | :--- |
| [Class coverage](CLASSES.md) | All 11 compendium classes, their game artifacts, and feature-level coverage. |
| [Spell coverage](SPELLS.md) | Index to an exhaustive, partitioned matrix for all 4,655 canonical spell files, including source-distinct qualified spell records. |
| [Rules corpus](RULES_CORPUS.md) | Canonical index of all 250 standalone rules pages under `docs/dnd35e/corpus/rules/`. |
| [Monster coverage](MONSTERS.md) | Index to an exhaustive, partitioned matrix for all 975 monster source files. |
| [Rules and primitives](RULES_AND_PRIMITIVES.md) | Rule-family matrix, canonical runtime entry points, reusable schemas, and known extension boundaries. |
| [Implemented game content](GAME_CONTENT.md) | Reverse catalogue of the current modular JSON registries, including content absent from the compendium. |

## Headline results

| Area | Result |
| :--- | :--- |
| Classes | **11 / 11** compendium classes have same-named game artifacts and 20-level progressions; feature-level mechanics vary. |
| Spells | **271 / 4,655** canonical rows match one of 294 game spell artifacts by exact normalized title; **4,384** have no conservative exact-title match. |
| Monsters | **93 Present**, **7 Partial**, and **875 Not found** across 975 sparse source stubs. |
| Spell primitives | **17 / 17** current spell effect-unit schema types have runtime dispatch cases; semantic parity remains a separate audit. |
| Reverse registries | 31 classes, 266 spells, 89 races, 16 templates, 150 feats, 255 items, and all smaller registries are catalogued. |

## Source inventory

| Compendium category | Source files | Current directly comparable game artifacts |
| :--- | ---: | ---: |
| Classes | 11 | 31 class definitions |
| Spells | 4,655 | 294 spell definitions |
| Monsters | 975 | 89 race/archetype definitions, 16 templates, 15 creature-type engines, 20 subtypes, plus campaign actors |

The documentation set now has a standalone canonical rules tree at `docs/dnd35e/corpus/rules/` in addition to the `classes`, `spells`, and `monsters` compendium trees. Rules pages are indexed by [Rules corpus](RULES_CORPUS.md); rule-family-to-runtime-entry-point coverage remains in [Rules and primitives](RULES_AND_PRIMITIVES.md).

## How to read the matrices

### Presence

| Label | Meaning |
| :--- | :--- |
| **Present** | A game artifact was found by the stated exact or explicit-alias match. This establishes existence, **not** complete behavioral parity. |
| **Partial** | A related base creature, template, family, or mechanic exists, but the exact compendium concept or variant is not established as implemented. |
| **Declared** | A class feature name exists in data, but the JSON does not expose enough mechanical fields to establish runtime coverage from this audit alone. |
| **Not found** | No artifact matched under the conservative matching rules. This is an audit result, not proof that no indirect implementation exists. |
| **Unresolved** | Source quality or naming prevents a responsible determination. |

### Primitive readiness for missing or partial content

| Label | Meaning |
| :--- | :--- |
| **Ready candidate** | Existing declarative schemas and canonical resolvers appear to cover the detected mechanic; authoring and live-pipeline verification are still required. |
| **Partial** | Useful primitives exist, but at least one orchestration, lifecycle, targeting, persistence, UI, or rules-specific extension is likely. |
| **Missing extension** | The detected mechanic requires a new general-purpose rule/effect primitive or workflow rather than content authoring alone. |
| **Unknown** | The source does not contain enough mechanical detail to assess readiness. |
| **N/A** | A directly matching artifact is already present, or the row describes a non-content rule. |

## Matching methodology

1. Read the compendium entry's `#` title and compare it with game registry keys, artifact IDs, and display names.
2. Normalize Unicode to ASCII where possible, ignore case, punctuation, and whitespace, and preserve one row per source file.
3. Accept explicit aliases only for deterministic naming variations: `Mass X` versus `X, Mass`, `Greater X` versus `X, Greater`, `Lesser X` versus `X, Lesser`, documented caster-name prefixes, token-order changes such as `Dragon, Black` versus `Black Dragon`, and each side of a slash-separated source title that explicitly declares multiple aliases.
4. Do **not** count fuzzy/similarity matches as implementations. Near matches are review leads only.
5. A same-named spell JSON file is **Present**, not automatically “fully implemented.” Its `effectUnits` and `effectBundle` are evidence of mechanical data, while exact spell text parity still needs a separate audit.
6. A same-named race is not automatically a spawn-ready campaign encounter. The monster matrix distinguishes race/template artifacts from campaign entity records and spawn integration.
7. Primitive readiness is a conservative heuristic based on the canonical effect-unit vocabulary and cartridge subsystems. It is not an implementation estimate or a substitute for reading the full source mechanic.

## Source-quality limitations

- **All 975 monster files are sparse stubs** (at most 30 lines). They generally contain a title, a small CR/source table, a generic description, and extraction provenance, but no full stat block or special-ability text. Missing monsters therefore normally receive **Unknown** readiness even though generic actor/race/template/spawn primitives exist.
- Spell extraction quality varies. The latest hygiene audit found **32 canonical spell docs lacking an isolated `Description`**, **592 canonical spell docs whose Description says `No description available.`**, **36 canonical spell docs lacking the modern `School` bullet**, and **0 normalized duplicate-title groups** in the current canonical spell corpus. Some files contain adjacent spell text from the source extraction. Rows with weak metadata receive lower-confidence triage.
- Normalized duplicate titles are an active audit invariant. After the pre-commit case-variant cleanup, the current duplicate-title audit found **0** groups, with redundant uppercase variants retired into reversible local quarantine only when the title-case canonical body/provenance was retained. Mechanically distinct same-name records use the existing `Name (Source Title).md` convention; **36** qualified spell docs are currently present.
- The catalogue is a point-in-time snapshot. It does not update automatically when either the compendium or cartridge changes.

## Canonical implementation references

The primary implementation references used for this audit are `src/rulesets/dnd35e/`(../../../../src/rulesets/dnd35e/), `src/rulesets/dnd35e/types/system/spell_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/spell_system.types.ts), `src/rulesets/dnd35e/types/system/effect_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/effect_system.types.ts), `src/rulesets/dnd35e/types/system/creature_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/creature_system.types.ts), `public/data/rulesets/dnd35e/`(../../../../public/data/rulesets/dnd35e/), `public/data/campaigns/dnd35e-crypt/entities.json`(../../../../public/data/campaigns/dnd35e-crypt/entities.json), and the generated ownership map `docs/SSOT_DND35E.md`(../../../SSOT_DND35E.md).

No game code or game data was changed for this catalogue.
