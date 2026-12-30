# Implemented Game Content — Reverse Catalogue

This is the game-to-compendium view. It inventories the live Tier-3 registries under [`public/data/rulesets/dnd35e/`](../../../../public/data/rulesets/dnd35e/) and campaign actor records across all five shipped campaigns, cross-referenced against the completed domain ledgers and [Reverse Gaps](audit/REVERSE_GAPS.md). For compendium-to-game coverage, see [Class coverage](CLASSES.md), [Spell coverage](SPELLS.md), [Monster coverage](MONSTERS.md), and [Rules corpus](RULES_CORPUS.md).

## Registry summary (Runtime Baseline M217)

| Registry | Artifacts | Detailed catalogue | Compendium / audit relationship |
| :--- | ---: | :--- | :--- |
| Classes | 31 | [Classes](game/classes.md) | 24 matched in `classes.jsonl` (11 core PHB + 13 additional); **7** reverse game-only (`REVERSE_GAPS.md`). |
| Spells | 294 | [Spell matrix](SPELLS.md) | 275 matched in `spells.jsonl` (`272` exact + `3` alias); **19** reverse game-only (`REVERSE_GAPS.md`). |
| Races / creature archetypes | 91 | [Races](game/races.md) | 63 matched across `races.jsonl` / `monsters.jsonl`; **28** reverse game-only (`REVERSE_GAPS.md`). |
| Templates | 16 | [Templates](game/templates.md) | 9 matched in `monsters.jsonl`; **7** reverse game-only (`REVERSE_GAPS.md`). |
| Feats | 150 | [Feats](game/feats.md) | 148 matched in `feats.jsonl`; **2** reverse game-only (`REVERSE_GAPS.md`). |
| Items | 255 | [Items](game/items.md) | 29 matched in `items.jsonl` (`exact`/`alias`/`related`); **226** reverse game-only mundane/loadout items. |
| Conditions | 34 | [Conditions](game/conditions.md) | Canonical rules-text coverage is indexed in [RULES_CORPUS.md](RULES_CORPUS.md) (`conditions.md`, condition definitions). |
| Domains | 22 | [Domains](game/domains.md) | 22 domain definitions; **22** reverse game-only at domain-registry granularity (domain powers audited via `classes` / `feats` / `spells`). |
| Skills | 51 | [Skills](game/skills.md) | Covered canonically by the 41 skill pages in `rules.jsonl`. |
| Maneuvers | 10 | [Maneuvers](game/maneuvers.md) | Tome of Battle maneuver artifacts (`combat:combat-maneuvers` / `maneuver_resolver.ts`). |
| Psionic powers | 16 | [Psionic powers](game/psionic_powers.md) | All 16 matched in `psionics.jsonl` (`0` reverse game-only). |
| Soulmelds | 4 | [Soulmelds](game/soulmelds.md) | Incarnum soulmeld artifacts (`magic:incarnum` / `incarnum.ts`). |
| Creature types | 15 | [Creature types](game/creature_types.md) | Generic RHD/type engines, not concrete monster artifacts. |
| Subtypes | 20 | [Subtypes](game/subtypes.md) | Generic rule/tag engines, not concrete monster artifacts. |
| Skill tricks | 1 | [Skill tricks](game/skill_tricks.md) | Single skill-trick artifact; rules covered in `rules:skilltricks`. |
| Item enhancements | 21 | [Item enhancements](game/item_enhancements.md) | Auxiliary item enhancement registry (`item_enhancements.json`). |
| Stage tables | 15 | [`stage_tables.json`](../../../../public/data/rulesets/dnd35e/stage_tables.json) | M212 life-stage/aging tables (PHB Table 6-5 races + extra animal/dragon_external/ageless tables). |
| Species compatibility | 11 | [`species_compatibility.json`](../../../../public/data/rulesets/dnd35e/species_compatibility.json) | M212 simulation-only reproduction compatibility rules (`cartridge:noncanonical-reproduction-parameter-provenance`). |
| Campaign actors | 828 records | [`campaign-actor-evidence.jsonl`](audit/campaign-actor-evidence.jsonl) | `725` `campaign-only`, `100` `canonical-and-ruleset`, `3` `ruleset-artifact`, `0` `canonical-source-backed` (`default`: `28`, `dnd35e-crypt`: `20`, `megacampaign`: `677`, `realms-of-shroudgarde`: `67`, `shroudgarde`: `36`); legacy [Crypt actors](game/campaign_actors.md) lists 17 NPCs. |
| Effects / status / crafting | Auxiliary registries | [Auxiliary registries](game/auxiliary.md) | Shared configuration/data files (`crafting_rules.json`, status/effect metadata). |

**Total reverse game-only artifacts validated (`reverse-gaps.jsonl`):** **311** (`items` `226`, `races` `28`, `domains` `22`, `spells` `19`, `classes` `7`, `templates` `7`, `feats` `2`, `psionic_powers` `0`).

> **Note:** The registry artifact rows and `311` reverse-gap total above reflect the **M217 baseline snapshot** before Waves 222A–222D and M223 expanded `public/data/rulesets/dnd35e/` to **1,689** JSON files (`1,679` ruleset files validated by `run-validator.ts`; live `validate-audit-catalogue.ts` reports **`356`** reverse game-only artifacts). The **Campaign actors** row reflects the live `campaign-actor-evidence.jsonl` ledger (`828` records). The [Maneuvers](game/maneuvers.md) partition was subsequently refreshed to **28** artifacts linked to the full 208-entry [`compendium/maneuvers/`](../compendium/maneuvers/README.md) tree.

## Interpretation

- A **game-only (`reverse-gaps.jsonl`)** entry means the current extracted compendium does not contain a matching canonical row at that registry's granularity—it is a source-coverage boundary, not necessarily an engine defect.
- **Mechanical fields on JSON artifacts are necessary, not sufficient, for `verified-implemented`:** live-pipeline test evidence covering the canonical source clauses is required (`AUDIT_CONTRACT.md`).
- **Campaign actor records** (`828` total across `default`, `dnd35e-crypt`, `megacampaign`, `realms-of-shroudgarde`, and `shroudgarde`) use conservative exact-ID/archetype matching (`100` match both a canonical source and a ruleset artifact, `3` match a ruleset artifact only, `725` are campaign-only). Their presence never counts as full canonical D&D stat-block parity.

## Canonical loading and schema references

Registry IDs and loader descriptors live in [`system_content_files.ts`](../../../../src/rulesets/dnd35e/system_content_files.ts). The principal schemas are [`base_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/base_system.types.ts), [`creature_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/creature_system.types.ts), [`effect_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/effect_system.types.ts), [`spell_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/spell_system.types.ts), [`item_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/item_system.types.ts), [`maneuver_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/maneuver_system.types.ts), [`psionics_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/psionics_system.types.ts), [`incarnum_system.types.ts`](../../../../src/rulesets/dnd35e/types/system/incarnum_system.types.ts), and [`dnd35e_system.types.ts`](../../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts).
