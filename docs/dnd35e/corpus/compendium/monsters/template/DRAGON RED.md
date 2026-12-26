# DRAGON, RED
*(Dragon (Fire) — MMI)*

## Stats

| Stat | Value |
|------|-------|
| **Size/Type** | Varies Dragon (Fire) |
| **Challenge Rating** | Varies by age category (see table below) |
| **Source** | MMI (d20srd.org 3.5e SRD) |

---

## Progression & Traits (Verbatim 3.5e SRD)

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

---

## Source Reference

- Source: https://www.d20srd.org/srd/monsters/dragonTrue.htm
- Original source: MMI
- Parity ledger: docs/dnd35e/true_dragon_parity_ledger.md
