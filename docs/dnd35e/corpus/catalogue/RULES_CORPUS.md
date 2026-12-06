# Rules Corpus Canonical Index

This index covers every canonical Markdown file under [`docs/dnd35e/corpus/rules/`](../rules/), excluding raw SRD source compilations under [`docs/dnd35e/corpus/compendium/sources/rules/`](../compendium/sources/rules/). All **250** canonical rules pages have been audited in [`audit/rules.jsonl`](audit/rules.jsonl) (`0` pending). For rule-family-to-runtime-entry-point coverage, see [Rules and Primitives](RULES_AND_PRIMITIVES.md).

## Coverage summary

| Measure | Count |
| :--- | ---: |
| Canonical rules files | **250** |
| Root rule pages | **5** |
| Populated rule section directories | **17** |
| Rule readiness (`rules.jsonl`) | **46** `verified-implemented`, **147** `composition-required`, **26** `reference-only`, **14** `declared-only`, **12** `cartridge-primitive-missing`, **2** `authorable-now`, **3** `source-blocked` |

## Root rule pages

| Page | Purpose |
| :--- | :--- |
| [Core mechanics](<../rules/core_mechanics.md>) | Core dice, ability, saving-throw, and check framework. |
| [Combat and conditions](<../rules/combat_and_conditions.md>) | Combat turn structure, attack resolution, and condition overview. |
| [Class progression](<../rules/class_progression.md>) | Class advancement, BAB, saves, and level-progression primitives. |
| [Magic systems](<../rules/magic_systems.md>) | Spell preparation, casting, concentration, and magic-family overview. |
| [Skills matrix](<../rules/skills_matrix.md>) | Consolidated skill rules and skill-family matrix. |

## Section index

| Section | Files | Canonical directory |
| :--- | ---: | :--- |
| [Actions](<../rules/actions/>) | 35 | `docs/dnd35e/corpus/rules/actions/` |
| [Basics](<../rules/basics/>) | 13 | `docs/dnd35e/corpus/rules/basics/` |
| [Combat](<../rules/combat/>) | 19 | `docs/dnd35e/corpus/rules/combat/` |
| [Conditions](<../rules/conditions/>) | 2 | `docs/dnd35e/corpus/rules/conditions/` |
| [Creatures](<../rules/creatures/>) | 3 | `docs/dnd35e/corpus/rules/creatures/` |
| [Divine](<../rules/divine/>) | 3 | `docs/dnd35e/corpus/rules/divine/` |
| [DM aids](<../rules/dm_aids/>) | 10 | `docs/dnd35e/corpus/rules/dm_aids/` |
| [Environment](<../rules/environment/>) | 8 | `docs/dnd35e/corpus/rules/environment/` |
| [Epic](<../rules/epic/>) | 2 | `docs/dnd35e/corpus/rules/epic/` |
| [Equipment](<../rules/equipment/>) | 4 | `docs/dnd35e/corpus/rules/equipment/` |
| [Feats](<../rules/feats/>) | 1 | `docs/dnd35e/corpus/rules/feats/` |
| [Injury and death](<../rules/injury-and-death/>) | 11 | `docs/dnd35e/corpus/rules/injury-and-death/` |
| [Magic](<../rules/magic/>) | 10 | `docs/dnd35e/corpus/rules/magic/` |
| [Movement and exploration](<../rules/movement-and-exploration/>) | 10 | `docs/dnd35e/corpus/rules/movement-and-exploration/` |
| Psionics | 0 | `docs/dnd35e/corpus/rules/psionics/` (no canonical Markdown directory on disk; psionic powers reside under `compendium/psionics/`). |
| [Skills](<../rules/skills/>) | 41 | `docs/dnd35e/corpus/rules/skills/` |
| [Special abilities](<../rules/special-abilities/>) | 35 | `docs/dnd35e/corpus/rules/special-abilities/` |
| [Variant rules](<../rules/variant-rules/>) | 38 | `docs/dnd35e/corpus/rules/variant-rules/` |

## Raw sources

The rules pages frequently reference raw SRD source compilations under [`docs/dnd35e/corpus/compendium/sources/rules/`](../compendium/sources/rules/), currently **12** rule source files. Those raw extracts are excluded from the 250 canonical rules pages (`audit/rules.jsonl`). Note that some extracted rules pages (such as `variant-list.md`) still retain legacy relative `.html` anchors from the original HTML extraction; all **250** canonical `.md` source paths resolve in `rules.jsonl`.