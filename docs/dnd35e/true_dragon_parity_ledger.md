# D&D 3.5e True Dragon Parity Ledger (Verbatim `d20srd.org` Source)

> **Source:** Verbatim D&D 3.5e SRD *Dragon, True* tables pasted from `https://www.d20srd.org/srd/monsters/dragonTrue.htm` (M242b Step 0).
> **Scope:** All 10 SRD True Dragons (`Black`, `Blue`, `Green`, `Red`, `White`, `Brass`, `Bronze`, `Copper`, `Gold`, `Silver`).
> **Note:** Non-SRD playable dragons (`dragon_iron`, `dragon_purple`) retain their existing source tables (Dragon #356 / Dragon Compendium Vol. 1) and are migrated mechanically to stepwise diffs in Step 7a.

---

## Shared SRD True Dragon Rules

- **Age Categories (12):** `wyrmling` (0–5), `very_young` (6–15), `young` (16–25), `juvenile` (26–50), `young_adult` (51–100), `adult` (101–200), `mature_adult` (201–400), `old` (401–600), `very_old` (601–800), `ancient` (801–1,000), `wyrm` (1,001–1,200), `great_wyrm` (1,201+).
- **Languages:** All speak `draconic`.
- **Immunities (Ex):** All immune to `sleep` and `paralysis` + variety immunities below.
- **Senses:** Blindsense `60 ft`, Low-Light Vision (4× shadowy, 2× normal), Darkvision `120 ft`.
- **DR Ladder (all 10):** Tiers 1–4 `—`; Tiers 5–6 `5/magic`; Tiers 7–8 `10/magic`; Tiers 9–10 `15/magic`; Tiers 11–12 `20/magic`. Natural weapons overcome DR/magic when dragon has DR/magic (Young Adult+).
- **Frightful Presence (Ex):** Tiers 5–12 (`young_adult`+), radius `30 ft × tierIndex`, affects enemies with `HD < sourceHD`, excludes `type:dragon`, Will DC `10 + floor(HD/2) + Cha`, 24h save immunity, `4d6` rounds (`panicked` if `<= 4 HD`, else `shaken`).
- **Base Dragon Class Skills:** `listen`, `search`, `spot`, `concentration`, `diplomacy`, `escape_artist`, `intimidate`, `knowledge_*`, `sense_motive`, `use_magic_device` (+ 3 variety skills below).
- **SLA Caster Level:** `max(tierIndex, sorcererCasterLevel)`. Save DC `10 + Cha + spellLevel`.

### Space, Reach & Natural Weapons by Size

| Size | Space / Reach (Bite Reach) | 1 Bite | 2 Claws | 2 Wings | 1 Tail Slap | 1 Crush | 1 Tail Sweep |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Tiny | 2.5 ft / 0 ft (5 ft) | 1d4 | 1d3 | — | — | — | — |
| Small | 5 ft / 5 ft (5 ft) | 1d6 | 1d4 | — | — | — | — |
| Medium | 5 ft / 5 ft (5 ft) | 1d8 | 1d6 | 1d4 | — | — | — |
| Large | 10 ft / 5 ft (10 ft) | 2d6 | 1d8 | 1d6 | 1d8 | — | — |
| Huge | 15 ft / 10 ft (15 ft) | 2d8 | 2d6 | 1d8 | 2d6 | 2d8 | — |
| Gargantuan | 20 ft / 15 ft (20 ft) | 4d6 | 2d8 | 2d6 | 2d8 | 4d6 | 2d6 |
| Colossal | 30 ft / 20 ft (30 ft) | 4d8 | 4d6 | 2d8 | 4d6 | 4d8 | 2d8 |

### Breath Weapon Range by Size

| Size | Tiny | Small | Medium | Large | Huge | Gargantuan | Colossal |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Line | 30 ft | 40 ft | 60 ft | 80 ft | 100 ft | 120 ft | 140 ft |
| Cone | 15 ft | 20 ft | 30 ft | 40 ft | 50 ft | 60 ft | 70 ft |

---

## 1. Black Dragon (`dragon_black`)
- **Alignment:** `CE` | **Subtype:** `water` | **Immunities:** `acid` | **Vulnerabilities:** none
- **Special Qualities:** Water Breathing (Ex), Corrupt Water (Sp, Adult+, 1/day), Charm Reptiles (Sp, Great Wyrm, 3/day)
- **Variety Class Skills:** `hide`, `move_silently`, `swim`
- **Speeds:** Land `60`, Swim `60`, Fly `100 (avg)` T1–2 → `150 (poor)` T3–10 → `200 (clumsy)` T11–12
- **Breath:** Line of Acid (`2d4..24d4`, step `+2`)
- **SLAs:** 3/day `darkness` (T4+); 1/day `plant_growth` (T8+); 3/day `insect_plague` (T10+)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | tiny | 4 | 11 | 10 | 13 | 8 | 11 | 8 | 3 | 3 | 3 | — | — |
| 2 very_young | small | 7 | 13 | 10 | 13 | 8 | 11 | 8 | 6 | 4 | 3 | — | — |
| 3 young | medium | 10 | 15 | 10 | 15 | 10 | 11 | 10 | 9 | 5 | 3 | — | — |
| 4 juvenile | medium | 13 | 17 | 10 | 15 | 10 | 11 | 10 | 12 | 7 | 4 | — | — |
| 5 young_adult | large | 16 | 19 | 10 | 17 | 12 | 13 | 12 | 15 | 9 | — | 1 | 17 |
| 6 adult | large | 19 | 23 | 10 | 19 | 12 | 13 | 12 | 18 | 11 | — | 3 | 18 |
| 7 mature_adult | huge | 22 | 27 | 10 | 21 | 14 | 15 | 14 | 21 | 14 | — | 5 | 21 |
| 8 old | huge | 25 | 29 | 10 | 21 | 14 | 15 | 14 | 24 | 16 | — | 7 | 22 |
| 9 very_old | huge | 28 | 31 | 10 | 23 | 16 | 17 | 16 | 27 | 18 | — | 9 | 23 |
| 10 ancient | huge | 31 | 33 | 10 | 23 | 16 | 17 | 16 | 30 | 19 | — | 11 | 25 |
| 11 wyrm | gargantuan | 34 | 35 | 10 | 25 | 18 | 19 | 18 | 33 | 20 | — | 13 | 26 |
| 12 great_wyrm | gargantuan | 37 | 37 | 10 | 27 | 20 | 21 | 20 | 36 | 22 | — | 15 | 28 |

---

## 2. Blue Dragon (`dragon_blue`)
- **Alignment:** `LE` | **Subtype:** `earth` | **Immunities:** `electricity` | **Vulnerabilities:** none
- **Special Qualities:** Create/Destroy Water (Sp, T1+, 3/day), Sound Imitation (Ex, T4+); Cleric + Air/Evil/Law domain spells as arcane
- **Variety Class Skills:** `bluff`, `hide`, `spellcraft`
- **Speeds:** Land `40`, Burrow `20`, Fly `100 (avg)` T1 → `150 (poor)` T2–9 → `200 (clumsy)` T10–12
- **Breath:** Line of Lightning (`2d8..24d8`, step `+2`)
- **SLAs:** 3/day `create_water` (T1+); 3/day `ventriloquism` (T6+, missing); 1/day `hallucinatory_terrain` (T8+, missing), `veil` (T10+, missing), `mirage_arcana` (T12+, missing)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | small | 6 | 13 | 10 | 13 | 10 | 11 | 10 | 5 | 3 | 4 | — | — |
| 2 very_young | medium | 9 | 15 | 10 | 15 | 10 | 11 | 10 | 8 | 4 | 4 | — | — |
| 3 young | medium | 12 | 17 | 10 | 15 | 12 | 13 | 12 | 11 | 6 | 5 | — | — |
| 4 juvenile | large | 15 | 19 | 10 | 17 | 14 | 15 | 14 | 14 | 8 | — | 1 | — |
| 5 young_adult | large | 18 | 23 | 10 | 19 | 14 | 15 | 14 | 17 | 11 | — | 3 | 19 |
| 6 adult | huge | 21 | 27 | 10 | 21 | 16 | 17 | 16 | 20 | 14 | — | 5 | 21 |
| 7 mature_adult | huge | 24 | 29 | 10 | 21 | 16 | 17 | 16 | 23 | 16 | — | 7 | 22 |
| 8 old | huge | 27 | 31 | 10 | 23 | 18 | 19 | 18 | 26 | 18 | — | 9 | 24 |
| 9 very_old | huge | 30 | 33 | 10 | 23 | 18 | 19 | 18 | 29 | 19 | — | 11 | 25 |
| 10 ancient | gargantuan | 33 | 35 | 10 | 25 | 20 | 21 | 20 | 32 | 21 | — | 13 | 27 |
| 11 wyrm | gargantuan | 36 | 37 | 10 | 27 | 20 | 21 | 20 | 35 | 23 | — | 15 | 29 |
| 12 great_wyrm | gargantuan | 39 | 39 | 10 | 27 | 22 | 23 | 22 | 38 | 25 | — | 17 | 31 |

---

## 3. Green Dragon (`dragon_green`)
- **Alignment:** `LE` | **Subtype:** `air` | **Immunities:** `acid` | **Vulnerabilities:** none
- **Special Qualities:** Water Breathing (Ex)
- **Variety Class Skills:** `bluff`, `hide`, `move_silently`
- **Speeds:** Land `40`, Swim `40`, Fly `100 (avg)` T1 → `150 (poor)` T2–9 → `200 (clumsy)` T10–12
- **Breath:** Cone of Corrosive Gas (acid, `2d6..24d6`, step `+2`)
- **SLAs:** 3/day `suggestion` (T6+), `dominate_person` (T10+); 1/day `plant_growth` (T8+), `command_plants` (T12+)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | small | 5 | 13 | 10 | 13 | 10 | 11 | 10 | 4 | 3 | 5 | — | — |
| 2 very_young | medium | 8 | 15 | 10 | 15 | 10 | 11 | 10 | 7 | 4 | 5 | — | — |
| 3 young | medium | 11 | 17 | 10 | 15 | 12 | 13 | 12 | 10 | 5 | 5 | — | — |
| 4 juvenile | large | 14 | 19 | 10 | 17 | 14 | 15 | 14 | 13 | 8 | 6 | 1 | — |
| 5 young_adult | large | 17 | 23 | 10 | 19 | 14 | 15 | 14 | 16 | 11 | — | 3 | 19 |
| 6 adult | huge | 20 | 27 | 10 | 21 | 16 | 17 | 16 | 19 | 13 | — | 5 | 21 |
| 7 mature_adult | huge | 23 | 29 | 10 | 21 | 16 | 17 | 16 | 22 | 16 | — | 7 | 22 |
| 8 old | huge | 26 | 31 | 10 | 23 | 18 | 19 | 18 | 25 | 18 | — | 9 | 24 |
| 9 very_old | huge | 29 | 33 | 10 | 23 | 18 | 19 | 18 | 28 | 19 | — | 11 | 25 |
| 10 ancient | gargantuan | 32 | 35 | 10 | 25 | 20 | 21 | 20 | 31 | 21 | — | 13 | 27 |
| 11 wyrm | gargantuan | 35 | 37 | 10 | 27 | 20 | 21 | 20 | 34 | 22 | — | 15 | 28 |
| 12 great_wyrm | gargantuan | 38 | 39 | 10 | 27 | 22 | 23 | 22 | 37 | 24 | — | 17 | 30 |

---

## 4. Red Dragon (`dragon_red`)
- **Alignment:** `CE` | **Subtype:** `fire` | **Immunities:** `fire` | **Vulnerabilities:** `cold`
- **Special Qualities:** Cleric + Chaos/Evil/Fire domain spells as arcane
- **Variety Class Skills:** `appraise`, `bluff`, `jump`
- **Speeds:** Land `40`, Fly `150 (poor)` T1–7 → `200 (clumsy)` T8–12
- **Breath:** Cone of Fire (`2d10..24d10`, step `+2`)
- **SLAs:** `locate_object` (T4+, 1/day per age category); 3/day `suggestion` (T8+); 1/day `find_the_path` (T10+), `discern_location` (T12+)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | medium | 7 | 17 | 10 | 15 | 10 | 11 | 10 | 6 | 4 | 4 | — | — |
| 2 very_young | large | 10 | 21 | 10 | 17 | 12 | 13 | 12 | 9 | 5 | 5 | — | — |
| 3 young | large | 13 | 25 | 10 | 17 | 12 | 13 | 12 | 12 | 7 | 6 | 1 | — |
| 4 juvenile | large | 16 | 29 | 10 | 19 | 14 | 15 | 14 | 15 | 10 | — | 3 | — |
| 5 young_adult | huge | 19 | 31 | 10 | 21 | 14 | 15 | 14 | 18 | 13 | — | 5 | 19 |
| 6 adult | huge | 22 | 33 | 10 | 21 | 16 | 19 | 16 | 21 | 15 | — | 7 | 21 |
| 7 mature_adult | huge | 25 | 33 | 10 | 23 | 18 | 19 | 18 | 24 | 18 | — | 9 | 23 |
| 8 old | gargantuan | 28 | 35 | 10 | 25 | 20 | 21 | 20 | 27 | 20 | — | 11 | 24 |
| 9 very_old | gargantuan | 31 | 37 | 10 | 27 | 22 | 23 | 22 | 30 | 21 | — | 13 | 26 |
| 10 ancient | gargantuan | 34 | 39 | 10 | 29 | 24 | 25 | 24 | 33 | 23 | — | 15 | 28 |
| 11 wyrm | gargantuan | 37 | 41 | 10 | 31 | 24 | 25 | 24 | 36 | 24 | — | 17 | 30 |
| 12 great_wyrm | colossal | 40 | 45 | 10 | 31 | 26 | 27 | 26 | 39 | 26 | — | 19 | 32 |

---

## 5. White Dragon (`dragon_white`)
- **Alignment:** `CE` | **Subtype:** `cold` | **Immunities:** `cold` | **Vulnerabilities:** `fire`
- **Special Qualities:** Icewalking (Ex, like *spider climb* on ice + grease immunity), Freezing Fog (Sp, T8+, 3/day)
- **Variety Class Skills:** `hide`, `move_silently`, `swim`
- **Speeds:** Land `60`, Burrow `30`, Swim `60`, Fly `150 (avg)` T1–2 → `200 (poor)` T3–10 → `250 (clumsy)` T11–12
- **Breath:** Cone of Cold (`1d6..12d6`, step `+1`)
- **SLAs:** 3/day `fog_cloud` (T4+), `gust_of_wind` (T6+), `wall_of_ice` (T10+); 1/day `control_weather` (T12+)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | tiny | 3 | 11 | 10 | 13 | 6 | 11 | 6 | 2 | 2 | 2 | — | — |
| 2 very_young | small | 6 | 13 | 10 | 13 | 6 | 11 | 6 | 5 | 3 | 3 | — | — |
| 3 young | medium | 9 | 15 | 10 | 15 | 6 | 11 | 6 | 8 | 4 | 3 | — | — |
| 4 juvenile | medium | 12 | 17 | 10 | 15 | 8 | 11 | 8 | 11 | 6 | 5 | — | — |
| 5 young_adult | large | 15 | 19 | 10 | 17 | 8 | 11 | 10 | 14 | 8 | — | — | 16 |
| 6 adult | large | 18 | 23 | 10 | 19 | 10 | 11 | 12 | 17 | 10 | — | 1 | 18 |
| 7 mature_adult | huge | 21 | 27 | 10 | 21 | 12 | 13 | 12 | 20 | 12 | — | 3 | 20 |
| 8 old | huge | 24 | 29 | 10 | 21 | 12 | 13 | 12 | 23 | 15 | — | 5 | 21 |
| 9 very_old | huge | 27 | 31 | 10 | 23 | 14 | 15 | 14 | 26 | 17 | — | 7 | 23 |
| 10 ancient | huge | 30 | 33 | 10 | 23 | 14 | 15 | 14 | 29 | 18 | — | 9 | 24 |
| 11 wyrm | gargantuan | 33 | 35 | 10 | 25 | 14 | 15 | 16 | 32 | 19 | — | 11 | 25 |
| 12 great_wyrm | gargantuan | 36 | 37 | 10 | 27 | 18 | 19 | 18 | 35 | 21 | — | 13 | 27 |

---

## 6. Brass Dragon (`dragon_brass`)
- **Alignment:** `CG` | **Subtype:** `fire` | **Immunities:** `fire` | **Vulnerabilities:** `cold`
- **Special Qualities:** Cleric + Chaos/Knowledge domain spells as arcane; Summon Djinni (Sp, T12)
- **Variety Class Skills:** `bluff`, `gather_information`, `survival`
- **Speeds:** Land `60`, Burrow `30`, Fly `150 (avg)` T1–2 → `200 (poor)` T3–10 → `250 (clumsy)` T11–12
- **Breath:** Line of Fire (`1d6..12d6`, step `+1`) + Cone of Sleep Gas (Will, `1d6 + tierIndex` rounds)
- **SLAs:** at will `speak_with_animals` (T1+); 3/day `endure_elements` (T4+); 1/day `suggestion` (T6+), `control_winds` (T8+), `control_weather` (T10+)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | tiny | 4 | 11 | 10 | 13 | 10 | 11 | 10 | 3 | 3 | 2 | — | — |
| 2 very_young | small | 7 | 13 | 10 | 13 | 10 | 11 | 10 | 6 | 4 | 3 | — | — |
| 3 young | medium | 10 | 15 | 10 | 15 | 12 | 13 | 12 | 9 | 6 | 4 | 1 | — |
| 4 juvenile | medium | 13 | 17 | 10 | 15 | 12 | 13 | 12 | 12 | 8 | 4 | 3 | — |
| 5 young_adult | large | 16 | 19 | 10 | 17 | 14 | 15 | 14 | 15 | 10 | — | 5 | 18 |
| 6 adult | large | 19 | 23 | 10 | 19 | 14 | 15 | 14 | 18 | 12 | — | 7 | 20 |
| 7 mature_adult | huge | 22 | 27 | 10 | 21 | 16 | 17 | 16 | 21 | 15 | — | 9 | 22 |
| 8 old | huge | 25 | 29 | 10 | 21 | 16 | 17 | 16 | 24 | 17 | — | 11 | 24 |
| 9 very_old | huge | 28 | 31 | 10 | 23 | 18 | 19 | 18 | 27 | 19 | — | 13 | 25 |
| 10 ancient | huge | 31 | 33 | 10 | 23 | 18 | 19 | 18 | 30 | 20 | — | 15 | 27 |
| 11 wyrm | gargantuan | 34 | 35 | 10 | 25 | 20 | 21 | 20 | 33 | 21 | — | 17 | 28 |
| 12 great_wyrm | gargantuan | 37 | 37 | 10 | 27 | 20 | 21 | 20 | 36 | 23 | — | 19 | 30 |

---

## 7. Bronze Dragon (`dragon_bronze`)
- **Alignment:** `LG` | **Subtype:** `water` | **Immunities:** `electricity` | **Vulnerabilities:** none
- **Special Qualities:** Water Breathing (Ex), Alternate Form (Su, T3+, 3/day); Cleric + Animal/Law/Water domain spells as arcane
- **Variety Class Skills:** `disguise`, `swim`, `survival`
- **Speeds:** Land `40`, Swim `60`, Fly `100 (avg)` T1 → `150 (poor)` T2–9 → `200 (clumsy)` T10–12
- **Breath:** Line of Lightning (`2d6..24d6`, step `+2`) + Cone of Repulsion Gas (Will, `1d6 + tierIndex` rounds)
- **SLAs:** at will `speak_with_animals` (T1+); 3/day `alter_self` (T3+, Alternate Form), `fog_cloud` (T6+), `detect_thoughts` (T8+), `control_water` (T10+); 1/day `control_weather` (T12+) (`create_food_and_water` T6 — check existence on disk during coding)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | small | 6 | 13 | 10 | 13 | 14 | 15 | 14 | 5 | 3 | 4 | — | — |
| 2 very_young | medium | 9 | 15 | 10 | 15 | 14 | 15 | 14 | 8 | 5 | 4 | — | — |
| 3 young | medium | 12 | 17 | 10 | 15 | 16 | 17 | 16 | 11 | 7 | 6 | 1 | — |
| 4 juvenile | large | 15 | 19 | 10 | 17 | 18 | 19 | 18 | 14 | 9 | — | 3 | — |
| 5 young_adult | large | 18 | 23 | 10 | 19 | 18 | 19 | 18 | 17 | 12 | — | 5 | 20 |
| 6 adult | huge | 21 | 27 | 10 | 21 | 20 | 21 | 20 | 20 | 15 | — | 7 | 22 |
| 7 mature_adult | huge | 24 | 29 | 10 | 21 | 20 | 21 | 20 | 23 | 17 | — | 9 | 23 |
| 8 old | huge | 27 | 31 | 10 | 23 | 22 | 23 | 22 | 26 | 19 | — | 11 | 25 |
| 9 very_old | huge | 30 | 33 | 10 | 23 | 22 | 23 | 22 | 29 | 20 | — | 13 | 26 |
| 10 ancient | gargantuan | 33 | 35 | 10 | 25 | 24 | 25 | 24 | 32 | 22 | — | 15 | 28 |
| 11 wyrm | gargantuan | 36 | 37 | 10 | 27 | 26 | 27 | 26 | 35 | 23 | — | 17 | 29 |
| 12 great_wyrm | gargantuan | 39 | 39 | 10 | 27 | 26 | 27 | 26 | 38 | 25 | — | 19 | 31 |

---

## 8. Copper Dragon (`dragon_copper`)
- **Alignment:** `CG` | **Subtype:** `earth` | **Immunities:** `acid` | **Vulnerabilities:** none
- **Special Qualities:** Spider Climb (Ex, stone surfaces, `movement_speed_fixed:climb: 20`); Cleric + Chaos/Earth/Trickery domain spells as arcane
- **Variety Class Skills:** `bluff`, `hide`, `jump`
- **Speeds:** Land `40`, Fly `100 (avg)` T1–2 → `150 (poor)` T3–10 → `200 (clumsy)` T11–12
- **Breath:** Line of Acid (`2d4..24d4`, step `+2`) + Cone of Slow Gas (Fort, `1d6 + tierIndex` rounds)
- **SLAs:** 2/day `stone_shape` (T6+); 1/day `transmute_rock_to_mud` (T8+); (`wall_of_stone` T10, `move_earth` T12, `transmute_mud_to_rock` T8 — handoff/verify on disk)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | tiny | 5 | 11 | 10 | 13 | 12 | 13 | 12 | 4 | 3 | 2 | — | — |
| 2 very_young | small | 8 | 13 | 10 | 13 | 12 | 13 | 12 | 7 | 5 | 3 | — | — |
| 3 young | medium | 11 | 15 | 10 | 15 | 14 | 15 | 14 | 10 | 7 | 4 | 1 | — |
| 4 juvenile | medium | 14 | 17 | 10 | 15 | 14 | 15 | 14 | 13 | 9 | 4 | 3 | — |
| 5 young_adult | large | 17 | 19 | 10 | 17 | 16 | 17 | 16 | 16 | 11 | — | 5 | 19 |
| 6 adult | large | 20 | 23 | 10 | 19 | 16 | 17 | 16 | 19 | 14 | — | 7 | 21 |
| 7 mature_adult | huge | 23 | 27 | 10 | 21 | 18 | 19 | 18 | 22 | 16 | — | 9 | 23 |
| 8 old | huge | 26 | 29 | 10 | 21 | 18 | 19 | 18 | 25 | 19 | — | 11 | 25 |
| 9 very_old | huge | 29 | 31 | 10 | 23 | 20 | 21 | 20 | 28 | 20 | — | 13 | 26 |
| 10 ancient | huge | 32 | 33 | 10 | 23 | 20 | 21 | 20 | 31 | 22 | — | 15 | 28 |
| 11 wyrm | gargantuan | 35 | 35 | 10 | 25 | 22 | 23 | 22 | 34 | 23 | — | 17 | 29 |
| 12 great_wyrm | gargantuan | 38 | 37 | 10 | 27 | 22 | 23 | 22 | 37 | 25 | — | 19 | 31 |

---

## 9. Gold Dragon (`dragon_gold`)
- **Alignment:** `LG` | **Subtype:** `fire` | **Immunities:** `fire` | **Vulnerabilities:** `cold`
- **Special Qualities:** Alternate Form (Su, T1+, 3/day), Water Breathing (Ex), Luck Bonus (Sp, T6+, 1/day), Detect Gems (Sp, T8+, 3/day); Cleric + Law/Luck/Good domain spells as arcane
- **Variety Class Skills:** `disguise`, `heal`, `swim`
- **Speeds:** Land `60`, Swim `60`, Fly `200 (poor)` T1–7 → `250 (clumsy)` T8–12
- **Breath:** Cone of Fire (`2d10..24d10`, step `+2`) + Cone of Weakening Gas (Fort, `1` Str damage per tierIndex)
- **SLAs:** 3/day `alter_self` (T1+, Alternate Form), `bless` (T4+); 1/day `sunburst` (T10+), `foresight` (T12+) (`geas_quest` T8 missing)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | medium | 8 | 17 | 10 | 15 | 14 | 15 | 14 | 7 | 5 | 4 | — | — |
| 2 very_young | large | 11 | 21 | 10 | 17 | 16 | 17 | 16 | 10 | 7 | 5 | — | — |
| 3 young | large | 14 | 25 | 10 | 17 | 16 | 17 | 16 | 13 | 9 | 6 | 1 | — |
| 4 juvenile | large | 17 | 29 | 10 | 19 | 18 | 19 | 18 | 16 | 11 | — | 3 | — |
| 5 young_adult | huge | 20 | 31 | 10 | 21 | 18 | 19 | 18 | 19 | 14 | — | 5 | 21 |
| 6 adult | huge | 23 | 33 | 10 | 21 | 20 | 21 | 20 | 22 | 16 | — | 7 | 23 |
| 7 mature_adult | huge | 26 | 35 | 10 | 23 | 20 | 21 | 20 | 25 | 19 | — | 9 | 25 |
| 8 old | gargantuan | 29 | 39 | 10 | 25 | 24 | 25 | 24 | 28 | 21 | — | 11 | 27 |
| 9 very_old | gargantuan | 32 | 41 | 10 | 27 | 26 | 27 | 26 | 31 | 22 | — | 13 | 28 |
| 10 ancient | gargantuan | 35 | 43 | 10 | 29 | 28 | 29 | 28 | 34 | 24 | — | 15 | 30 |
| 11 wyrm | colossal | 38 | 45 | 10 | 31 | 30 | 31 | 30 | 37 | 25 | — | 17 | 31 |
| 12 great_wyrm | colossal | 41 | 47 | 10 | 33 | 32 | 33 | 32 | 40 | 27 | — | 19 | 33 |

---

## 10. Silver Dragon (`dragon_silver`)
- **Alignment:** `LG` | **Subtype:** `cold` | **Immunities:** `acid`, `cold` | **Vulnerabilities:** `fire`
- **Special Qualities:** Alternate Form (Su, T1+, 3/day), Cloudwalking (Su); Cleric + Air/Good/Law/Sun domain spells as arcane
- **Variety Class Skills:** `bluff`, `disguise`, `jump`
- **Speeds:** Land `40`, Fly `100 (avg)` T1 → `150 (poor)` T2–9 → `200 (clumsy)` T10–12
- **Breath:** Cone of Cold (`2d8..24d8`, step `+2`) + Cone of Paralyzing Gas (Fort, `1d6 + tierIndex` rounds)
- **SLAs:** 3/day `alter_self` (T1+, Alternate Form), `fog_cloud` (T6+), `control_winds` (T8+); 2/day `feather_fall` (T4+); 1/day `control_weather` (T10+), `reverse_gravity` (T12+)

| Tier | Size | HD | Str | Dex | Con | Int | Wis | Cha | NA | CR | LA | CL | SR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 wyrmling | small | 7 | 13 | 10 | 13 | 14 | 15 | 14 | 6 | 4 | 4 | — | — |
| 2 very_young | medium | 10 | 15 | 10 | 15 | 14 | 15 | 14 | 9 | 5 | 4 | — | — |
| 3 young | medium | 13 | 17 | 10 | 15 | 16 | 17 | 16 | 12 | 7 | 5 | 1 | — |
| 4 juvenile | large | 16 | 19 | 10 | 17 | 18 | 19 | 18 | 15 | 10 | — | 3 | — |
| 5 young_adult | large | 19 | 23 | 10 | 19 | 18 | 19 | 18 | 18 | 13 | — | 5 | 20 |
| 6 adult | huge | 22 | 27 | 10 | 21 | 20 | 21 | 20 | 21 | 15 | — | 7 | 22 |
| 7 mature_adult | huge | 25 | 29 | 10 | 21 | 20 | 21 | 20 | 24 | 18 | — | 9 | 24 |
| 8 old | huge | 28 | 31 | 10 | 23 | 22 | 23 | 22 | 27 | 20 | — | 11 | 26 |
| 9 very_old | huge | 31 | 33 | 10 | 23 | 24 | 25 | 24 | 30 | 21 | — | 13 | 27 |
| 10 ancient | gargantuan | 34 | 35 | 10 | 25 | 26 | 27 | 26 | 33 | 23 | — | 15 | 29 |
| 11 wyrm | gargantuan | 37 | 39 | 10 | 29 | 28 | 29 | 28 | 36 | 24 | — | 17 | 30 |
| 12 great_wyrm | colossal | 40 | 43 | 10 | 31 | 30 | 31 | 30 | 39 | 26 | — | 19 | 32 |

