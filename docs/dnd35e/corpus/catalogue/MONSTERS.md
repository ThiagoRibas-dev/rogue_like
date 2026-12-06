# Monster Coverage Catalogue

This index covers every Markdown file under [`docs/dnd35e/corpus/compendium/monsters/`](../compendium/monsters/). The matrix is partitioned by the compendium's CR buckets, with separate `under_1` and `template` partitions.

## Important source limitation

**Every one of the 975 compendium monster files is a sparse stub of at most 30 lines.** They do not provide complete ability scores, attacks, saves, skills, feats, special attacks, or special qualities. Consequently, in the completed audit ledger [`audit/monsters.jsonl`](audit/monsters.jsonl):

- All **975 / 975** entries (`0` pending) are classified **`source-blocked`** (`sourceQuality: stub`), because no sparse stub is verifiable as full stat-block parity.
- **`exact` (`64` rows)** means a matching race/archetype or template artifact exists in `public/data/rulesets/dnd35e/`; **`none` (`911` rows)** means no exact artifact matched.
- The legacy CR partition tables below preserve pre-audit triage presence/readiness counts (`93` Present / `7` Partial / `875` Not found) where campaign actors or related variants were originally noted; authoritative dispositions live in [`audit/monsters.jsonl`](audit/monsters.jsonl) and [`audit/races.jsonl`](audit/races.jsonl) (`395` rows: `374` `source-blocked`, `12` `declared-only`, `9` `reference-only`; `1` `exact`, `27` `alias`, `367` `none`).

## Canonical implementation references

The audit cross-references [`public/data/rulesets/dnd35e/races/`](../../../../public/data/rulesets/dnd35e/races/), [`public/data/rulesets/dnd35e/templates/`](../../../../public/data/rulesets/dnd35e/templates/), [`public/data/rulesets/dnd35e/creature_types/`](../../../../public/data/rulesets/dnd35e/creature_types/), [`public/data/rulesets/dnd35e/subtypes/`](../../../../public/data/rulesets/dnd35e/subtypes/), [`public/data/campaigns/dnd35e-crypt/entities.json`](../../../../public/data/campaigns/dnd35e-crypt/entities.json), [`creature_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/creature_system.types.ts), [`dnd35e_spawn_hydrator.ts`](../../../../src/rulesets/dnd35e/cartridge/dnd35e_spawn_hydrator.ts), [`templates.ts`](../../../../src/rulesets/dnd35e/templates.ts), and [`family_synthesizer.ts`](../../../../src/rulesets/dnd35e/family_synthesizer.ts).

## Coverage summary

| Measure | Count |
| :--- | ---: |
| Compendium source rows (`monsters.jsonl`) | **975** (`0` pending) |
| Audit presence (`monsters.jsonl`) | **64** `exact` · **911** `none` |
| Audit readiness (`monsters.jsonl`) | **975** `source-blocked` |
| Legacy partition triage (`monsters/*.md`) | **93** Present · **7** Partial · **875** Not found (`41` Partial / `841` Unknown readiness) |

CR labels and bucket placement are reproduced from the extraction and are **not** independently validated against D&D canon.

## Partition index

| Bucket | Rows | Present | Partial | Not found | Readiness: Partial | Readiness: Unknown |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| [under_1](monsters/under_1.md) | 24 | 10 | 0 | 14 | 0 | 14 |
| [cr_1](monsters/cr_1.md) | 82 | 10 | 1 | 71 | 1 | 71 |
| [cr_2](monsters/cr_2.md) | 69 | 1 | 0 | 68 | 0 | 68 |
| [cr_3](monsters/cr_3.md) | 113 | 8 | 0 | 105 | 0 | 105 |
| [cr_4](monsters/cr_4.md) | 82 | 4 | 0 | 78 | 0 | 78 |
| [cr_5](monsters/cr_5.md) | 114 | 11 | 0 | 103 | 0 | 103 |
| [cr_6](monsters/cr_6.md) | 53 | 1 | 1 | 51 | 1 | 51 |
| [cr_7](monsters/cr_7.md) | 61 | 7 | 0 | 54 | 0 | 54 |
| [cr_8](monsters/cr_8.md) | 49 | 3 | 1 | 45 | 1 | 45 |
| [cr_9](monsters/cr_9.md) | 50 | 1 | 0 | 49 | 0 | 49 |
| [cr_10](monsters/cr_10.md) | 29 | 2 | 0 | 27 | 0 | 27 |
| [cr_11](monsters/cr_11.md) | 25 | 1 | 0 | 24 | 0 | 24 |
| [cr_12](monsters/cr_12.md) | 21 | 1 | 0 | 20 | 0 | 20 |
| [cr_13](monsters/cr_13.md) | 14 | 2 | 0 | 12 | 0 | 12 |
| [cr_14](monsters/cr_14.md) | 9 | 0 | 0 | 9 | 0 | 9 |
| [cr_15](monsters/cr_15.md) | 11 | 0 | 0 | 11 | 0 | 11 |
| [cr_16](monsters/cr_16.md) | 14 | 1 | 0 | 13 | 0 | 13 |
| [cr_17](monsters/cr_17.md) | 8 | 1 | 0 | 7 | 0 | 7 |
| [cr_18](monsters/cr_18.md) | 8 | 0 | 0 | 8 | 0 | 8 |
| [cr_19](monsters/cr_19.md) | 6 | 0 | 0 | 6 | 0 | 6 |
| [cr_20](monsters/cr_20.md) | 7 | 2 | 0 | 5 | 0 | 5 |
| [cr_21](monsters/cr_21.md) | 6 | 0 | 0 | 6 | 0 | 6 |
| [cr_22](monsters/cr_22.md) | 4 | 0 | 0 | 4 | 0 | 4 |
| [cr_23](monsters/cr_23.md) | 6 | 0 | 0 | 6 | 0 | 6 |
| [cr_24](monsters/cr_24.md) | 4 | 0 | 0 | 4 | 0 | 4 |
| [cr_25](monsters/cr_25.md) | 18 | 3 | 0 | 15 | 0 | 15 |
| [cr_26](monsters/cr_26.md) | 3 | 0 | 0 | 3 | 0 | 3 |
| [cr_27](monsters/cr_27.md) | 3 | 0 | 0 | 3 | 0 | 3 |
| [cr_28](monsters/cr_28.md) | 3 | 0 | 0 | 3 | 0 | 3 |
| [cr_30](monsters/cr_30.md) | 3 | 0 | 0 | 3 | 0 | 3 |
| [cr_31](monsters/cr_31.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_32](monsters/cr_32.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_33](monsters/cr_33.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_34](monsters/cr_34.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_35](monsters/cr_35.md) | 4 | 0 | 0 | 4 | 0 | 4 |
| [cr_36](monsters/cr_36.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_39](monsters/cr_39.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_41](monsters/cr_41.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_42](monsters/cr_42.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_50](monsters/cr_50.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [cr_57](monsters/cr_57.md) | 1 | 0 | 0 | 1 | 0 | 1 |
| [template](monsters/template.md) | 62 | 24 | 4 | 34 | 38 | 0 |
| **Total** | **975** | **93** | **7** | **875** | **41** | **841** |

## Reverse gaps: implemented creature artifacts not represented in the compendium

In [`audit/REVERSE_GAPS.md`](audit/REVERSE_GAPS.md), **28** race artifacts and **7** template artifacts are currently `game-only` across all 9 audited domains (`91` shipped races and `16` shipped templates). Below are the subset originally flagged during the pre-audit monster pass; see [`audit/REVERSE_GAPS.md`](audit/REVERSE_GAPS.md) for the complete validated `28` race and `7` template list. Campaign actors are campaign-specific records, not claims of generic D&D monster support.

### Legacy monster-pass reverse sample

| Game artifact | Kind |
| :--- | :--- |
| [`Black Bear`](../../../../public/data/rulesets/dnd35e/races/black_bear.json) | Race/archetype |
| [`Iron Dragon`](../../../../public/data/rulesets/dnd35e/races/dragon_iron.json) | Race/archetype |
| [`Purple Dragon`](../../../../public/data/rulesets/dnd35e/races/dragon_purple.json) | Race/archetype |
| [`Giant Centipede`](../../../../public/data/rulesets/dnd35e/races/giant_centipede.json) | Race/archetype |
| [`Giant Fire Beetle`](../../../../public/data/rulesets/dnd35e/races/giant_fire_beetle.json) | Race/archetype |
| [`Giant Spider`](../../../../public/data/rulesets/dnd35e/races/giant_spider.json) | Race/archetype |
| [`Half-Elf`](../../../../public/data/rulesets/dnd35e/races/half_elf.json) | Race/archetype |
| [`Human`](../../../../public/data/rulesets/dnd35e/races/human.json) | Race/archetype |
| [`Riding Dog`](../../../../public/data/rulesets/dnd35e/races/riding_dog.json) | Race/archetype |
| [`Viper`](../../../../public/data/rulesets/dnd35e/races/viper.json) | Race/archetype |
| [`Sanctified Creature`](../../../../public/data/rulesets/dnd35e/templates/sanctified_creature.json) | Template |
| [`Wyrm of War`](../../../../public/data/rulesets/dnd35e/templates/wyrm_of_war.json) | Template |

### Campaign actors

Across all 5 shipped campaigns, **802** actor evidence records are tracked in [`audit/campaign-actor-evidence.jsonl`](audit/campaign-actor-evidence.jsonl) (`710` `campaign-only`, `75` `canonical-and-ruleset`, `17` `ruleset-artifact`, `0` `canonical-source-backed`), including 18 actor records in [`public/data/campaigns/dnd35e-crypt/entities.json`](../../../../public/data/campaigns/dnd35e-crypt/entities.json).

## Authoring implication

The matrix should not be read as “975 monsters are almost ready.” All **975** monster entries require a **source-data recovery pass first** before full stat blocks, natural attacks, SLAs, and special abilities can be assessed against the existing creature schemas, racial-HD/family tracks, templates, and spawning primitives.
