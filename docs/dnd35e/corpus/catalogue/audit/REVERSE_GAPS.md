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
| `items` | 226 |
| `skills` | 55 |
| `races` | 28 |
| `domains` | 22 |
| `spells` | 19 |
| `classes` | 7 |
| `templates` | 7 |
| `feats` | 2 |
| `psionic_powers` | 0 |
| **Total** | **366** |

The exhaustive row data is in [`reverse-gaps.jsonl`](reverse-gaps.jsonl).

## Items — 226 game-only artifacts

The full item list is stored in the ledger. The majority are mundane equipment and standard loadout artifacts outside the current canonical item compendium: weapons, armor, shields, adventuring gear, alchemical items, coins, gems, potions, wands/scrolls/staves, rings, rods, and masterwork or material variants.

This is a source-coverage result, not an implementation failure. It means the current `compendium/items/` source does not contain a canonical row for these implemented artifacts, or only contains a related magical-item family that does not justify an exact match.

## Races — 28 game-only artifacts

These live race-registry artifacts had no exact source match after race aliases and the monsters domain accounted for source-backed creatures.

| Artifact ID | Artifact name |
| :--- | :--- |
| `elemental_air` | Air Elemental |
| `balor` | Balor |
| `black_bear` | Black Bear |
| `dragon_blue` | Blue Dragon |
| `dragon_brass` | Brass Dragon |
| `dragon_bronze` | Bronze Dragon |
| `clay_golem` | Clay Golem |
| `dragon_copper` | Copper Dragon |
| `elemental_earth` | Earth Elemental |
| `elemental_fire` | Fire Elemental |
| `fire_giant` | Fire Giant |
| `flesh_golem` | Flesh Golem |
| `frost_giant` | Frost Giant |
| `giant_centipede` | Giant Centipede |
| `giant_fire_beetle` | Giant Fire Beetle |
| `giant_spider` | Giant Spider |
| `dragon_gold` | Gold Dragon |
| `dragon_green` | Green Dragon |
| `dragon_iron` | Iron Dragon |
| `iron_golem` | Iron Golem |
| `marilith` | Marilith |
| `pit_fiend` | Pit Fiend |
| `dragon_purple` | Purple Dragon |
| `riding_dog` | Riding Dog |
| `dragon_silver` | Silver Dragon |
| `stone_golem` | Stone Golem |
| `viper` | Viper |
| `elemental_water` | Water Elemental |

## Spells — 19 game-only artifacts

| Artifact ID | Artifact name |
| :--- | :--- |
| `blade_tempest_invocation` | Blade Tempest Invocation |
| `breath_of_life` | Breath of Life |
| `crushing_hand` | Crushing Hand |
| `delay_disease` | Delay Disease |
| `greater_dispel_magic` | Greater Dispel Magic |
| `greater_invisibility` | Greater Invisibility |
| `greater_magic_fang` | Greater Magic Fang |
| `greater_magic_weapon` | Greater Magic Weapon |
| `greater_teleport` | Greater Teleport |
| `irians_light` | Irian's Light |
| `lesser_restoration` | Lesser Restoration |
| `cure_critical_wounds_mass` | Mass Cure Critical Wounds |
| `cure_light_wounds_mass` | Mass Cure Light Wounds |
| `heal_mass` | Mass Heal |
| `inflict_light_wounds_mass` | Mass Inflict Light Wounds |
| `reduce_person` | Reduce Person |
| `mass_resist_energy` | Resist Energy, Mass |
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

Campaign actors are evidence only and are not counted as generic monster or rules parity. The current evidence ledger records **802** actors.

| Campaign | Actors |
| :--- | ---: |
| `megacampaign` | 677 |
| `realms-of-shroudgarde` | 57 |
| `shroudgarde` | 32 |
| `default` | 18 |
| `dnd35e-crypt` | 18 |
| **Total** | **802** |

Classification counts:

| Classification | Actors |
| :--- | ---: |
| `campaign-only` | 710 |
| `canonical-and-ruleset` | 75 |
| `ruleset-artifact` | 17 |
| `canonical-source-backed` | 0 |

The exhaustive campaign-actor evidence rows are in [`campaign-actor-evidence.jsonl`](campaign-actor-evidence.jsonl).

## Audit conclusion

- The reverse-gap ledger is deterministic and validated.
- Most item gaps are canonical-source-coverage gaps for mundane and standard equipment.
- Race, template, class, spell, feat, and domain gaps require per-entry review before being consolidated as content gaps.
- Campaign actors support reverse-gap context but do not prove rules parity.

## M220 Tier-3 artifact classification (reviewed)

Milestone 220 added three ruleset-root Tier-3 registries: `public/data/rulesets/dnd35e/command_authority.json`, `familiars.json`, and `leadership.json`. These files were evicted from duplicate hardcoded TypeScript tables into canonical Tier-3 JSON, so their mechanics are canonical-source-derived (PHB leadership tables, familiar/psicrystal acquisition, and command-authority tables), not game-authored inventions. They are **not** reverse game-only artifacts and are therefore correctly absent from `reverse-gaps.jsonl`: the ledger's method only indexes domain-registry artifacts (`classes`, `spells`, `feats`, `items`, `psionics`, `monsters`, `races`, `deities`, `rules`), and the validator rejects any reverse-gap row whose artifact has a canonical source match. The **311** game-only total therefore remains valid and unchanged.