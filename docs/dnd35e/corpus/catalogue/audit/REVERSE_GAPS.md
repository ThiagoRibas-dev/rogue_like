# Reverse gap catalogue

This catalogue records implemented artifacts that have no defensible canonical source candidate in the current corpus. It is the reverse companion to the canonical domain ledgers.

## Method

1. Every live Tier 3 registry artifact was indexed by registry and artifact ID.
2. Every canonical domain ledger row retained its deterministic artifact matches: exact, alias, or related.
3. A live artifact with **zero** matches across **all** domain ledgers was recorded as `game-only`.
4. Similarity was never used as a match.
5. Registry namespacing is preserved, so duplicate artifact IDs across different registries are not collapsed.

Searched domains:

```text
classes, spells, feats, items, psionics, monsters, races, deities, rules
```

## Current totals

| Registry | Game-only artifacts |
| :--- | ---: |
| `items` | 221 |
| `races` | 69 |
| `domains` | 22 |
| `skills` | 18 |
| `classes` | 7 |
| `templates` | 7 |
| `item_enhancements` | 5 |
| `spells` | 5 |
| `feats` | 2 |
| `psionic_powers` | 0 |
| **Total** | **356** |

The exhaustive row data is in [`reverse-gaps.jsonl`](reverse-gaps.jsonl).

## Items — 221 game-only artifacts

The full item list is stored in the ledger. The majority are mundane equipment and standard loadout artifacts outside the current canonical item compendium: weapons, armor, shields, adventuring gear, alchemical items, coins, gems, potions, wands/scrolls/staves, rings, rods, and masterwork or material variants.

This is a source-coverage result, not an implementation failure. It means the current `compendium/items/` source does not contain a canonical row for these implemented artifacts, or only contains a related magical-item family that does not justify an exact match.

## Item enhancements — 5 game-only artifacts

Indexed from `public/data/rulesets/dnd35e/item_enhancements.json` (`38` total enhancements; `33` matched to `items.jsonl`, `5` non-corpus/splatbook enhancements): `blurring`, `durable`, `greater_blurring`, `restful`, and `sanctified`.

## Skills — 18 game-only artifacts

Fixing `rulesSkillTitleVariants` in `registry_index.ts` matched `37` of `55` skills directly to `Skill: <Name>` corpus pages; the remaining `18` are specialized sub-skills (`craft_alchemy`, `craft_armorsmithing`, `craft_bowmaking`, `craft_trapmaking`, `craft_weaponsmithing`, `knowledge_arcana`, `knowledge_architecture`, `knowledge_dungeoneering`, `knowledge_geography`, `knowledge_history`, `knowledge_local`, `knowledge_nature`, `knowledge_nobility`, `knowledge_psionics`, `knowledge_religion`, `knowledge_planes`) and subsystem skills (`martial_lore`, `truespeak`).

## Races — 69 game-only artifacts

Includes Wave 222C-3 UA elemental/environmental variant races (`47` variants, represented under `rules:unearthedelementalvariants` / `rules:unearthedenvironmentalvariants`), Wave 222D domestic livestock (`chicken`, `cow`, `goat`, `pig`, `sheep`), and core non-corpus monster races (`elemental_*`, dragons, giants, vermin). See [`reverse-gaps.jsonl`](reverse-gaps.jsonl) for the exhaustive 69-row list.

## Spells — 5 game-only artifacts

After adding all `17` exact inverted/slash canonical corpus aliases to `SPELL_ALIASES` in Wave 222E, only `5` non-corpus/custom spells remain:

| Artifact ID | Artifact name |
| :--- | :--- |
| `breath_of_life` | Breath of Life |
| `delay_disease` | Delay Disease |
| `irians_light` | Irian's Light |
| `superior_resistance` | Resistance, Superior |
| `triadspell` | Triadspell |

## Classes — 7 game-only artifacts

| Artifact ID | Artifact name |
| :--- | :--- |
| `adept` | Adept |
| `aristocrat` | Aristocrat |
| `commoner` | Commoner |
| `expert` | Expert |
| `knight_of_the_raven` | Knight of the Raven |
| `righteous_cohort_of_kiri_jolith` | Righteous Cohort of Kiri-Jolith |
| `warrior` | Warrior |

## Templates — 7 game-only artifacts

| Artifact ID | Artifact name |
| :--- | :--- |
| `half_dragon_black` | Half-Dragon (Black) |
| `half_dragon_gold` | Half-Dragon (Gold) |
| `half_dragon_red` | Half-Dragon (Red) |
| `half_dragon_silver` | Half-Dragon (Silver) |
| `phrenic` | Phrenic Creature |
| `sanctified_creature` | Sanctified Creature |
| `wyrm_of_war` | Wyrm of War |

## Feats — 2 game-only artifacts

| Artifact ID | Artifact name |
| :--- | :--- |
| `judicious_spell` | Judicious Spell |
| `lliiras_blessing` | Lliira's Blessing |

## Domains — 22 game-only artifacts

The full list is in the ledger: `air`, `animal`, `chaos`, `death`, `destruction`, `earth`, `evil`, `fire`, `good`, `healing`, `knowledge`, `law`, `luck`, `magic`, `plant`, `protection`, `strength`, `sun`, `travel`, `trickery`, `war`, and `water`.

Domains are unresolved in the canonical domain ledgers because the deity corpus has no direct live-domain registry mapping. This is a catalogue-mapping gap, not yet evidence that the 22 implemented domains are noncanonical.

## Campaign actor evidence

Campaign actors are evidence only and are not counted as generic monster or rules parity. The current evidence ledger records **816** actors.

| Campaign | Actors |
| :--- | ---: |
| `megacampaign` | 677 |
| `realms-of-shroudgarde` | 57 |
| `shroudgarde` | 36 |
| `default` | 26 |
| `dnd35e-crypt` | 20 |
| **Total** | **816** |

Classification counts:

| Classification | Actors |
| :--- | ---: |
| `campaign-only` | 713 |
| `canonical-and-ruleset` | 100 |
| `ruleset-artifact` | 3 |
| `canonical-source-backed` | 0 |

The exhaustive campaign-actor evidence rows are in [`campaign-actor-evidence.jsonl`](campaign-actor-evidence.jsonl).

## Audit conclusion

- The reverse-gap ledger is deterministic and validated (disjointness enforced by `reverse_gap_records.ts`).
- Most item gaps are canonical-source-coverage gaps for mundane and standard equipment.
- Race gaps reflect UA variant races (`47`), domestic livestock (`5`), and non-corpus monster races.
- Campaign actors support reverse-gap context but do not prove rules parity.

## M220 Tier-3 artifact classification (reviewed)

Milestone 220 added three ruleset-root Tier-3 registries: `public/data/rulesets/dnd35e/command_authority.json`, `familiars.json`, and `leadership.json`. These files were evicted from duplicate hardcoded TypeScript tables into canonical Tier-3 JSON, so their mechanics are canonical-source-derived (PHB leadership tables, familiar/psicrystal acquisition, and command-authority tables), not game-authored inventions. They are **not** reverse game-only artifacts and are therefore correctly absent from `reverse-gaps.jsonl`: the ledger's method only indexes domain-registry artifacts (`classes`, `spells`, `feats`, `items`, `item_enhancements`, `psionics`, `monsters`, `races`, `deities`, `rules`), and the validator rejects any reverse-gap row whose artifact has a canonical source match.