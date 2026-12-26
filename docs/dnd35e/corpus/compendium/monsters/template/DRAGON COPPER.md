# DRAGON, COPPER
*(Dragon (Earth) — MMI)*

## Stats

| Stat | Value |
|------|-------|
| **Size/Type** | Varies Dragon (Earth) |
| **Challenge Rating** | Varies by age category (see table below) |
| **Source** | MMI (d20srd.org 3.5e SRD) |

---

## Progression & Traits (Verbatim 3.5e SRD)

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
