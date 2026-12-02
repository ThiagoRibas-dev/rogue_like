# Auxiliary Registries

Reverse catalogue partition of [Implemented Game Content](../GAME_CONTENT.md). These small registries support item use, status projection, and crafting. They are existing game data, so primitive readiness is **N/A**; the field summaries are not full-parity claims.

## Effects registry

Source: `effects.json`(../../../../../public/data/rulesets/dnd35e/effects.json).

| Artifact | Mechanical evidence | Compendium coverage |
| :--- | :--- | :--- |
| Antitoxin Dose (`antitoxin_dose`) | `apply_status`; applies `antitoxin`; duration 600; tag `alchemical` | N/A — no compendium effect tree |

## Status registry

Source: `status.json`(../../../../../public/data/rulesets/dnd35e/status.json).

| Artifact | Mechanical evidence | Compendium coverage |
| :--- | :--- | :--- |
| Poisoned (`poison`) | 2 per-turn damage; secondary trigger after 10 rounds; secondary save DC 14; secondary damage 3; resisted by `antitoxin` | N/A |
| Antitoxin Protection (`antitoxin`) | +5 alchemical Fortitude-save modifier against `effect:poison` | N/A |
| Limping (`limping`) | Movement-speed wound description; Heal DC 15 / eight-hour rest recovery text | N/A; runtime recovery behavior requires separate review |
| Sleeping (`sleeping`) | Detrimental status; `skipTurn` flag; source notes Listen penalty and helpless state | N/A; not every described penalty is represented in this shallow field audit |
| Holy Water Splash (`holy_water_splash`) | Detrimental status and undead/evil-outsider damage description | N/A; damage execution is not evident from this status record alone |

## Crafting rules registry

Source: `crafting_rules.json`(../../../../../public/data/rulesets/dnd35e/crafting_rules.json). Canonical resolver: `item_crafting.ts`(../../../../../src/rulesets/dnd35e/equipment/item_crafting.ts).

The `default` profile declares armor/weapon price multipliers, actual and effective enhancement caps, caster-level scaling, hardness/HP per plus, masterwork costs, gold/XP/day creation ratios, surcharges and discounts, ammunition batch size, and item-save base DC.

### Common crafting effects

| Effect | Modifier target | Bonus type | Allowed slots | Allowed tiers |
| :--- | :--- | :--- | :--- | :--- |
| Strength Enhancement (`ability_str`) | `str` | enhancement | arm, hand, waist | 2, 4, 6 |
| Dexterity Enhancement (`ability_dex`) | `dex` | enhancement | arm, foot, hand, torso | 2, 4, 6 |
| Constitution Enhancement (`ability_con`) | `con` | enhancement | body, neck, torso, waist | 2, 4, 6 |
| Intelligence Enhancement (`ability_int`) | `int` | enhancement | eyes, head, neck | 2, 4, 6 |
| Wisdom Enhancement (`ability_wis`) | `wis` | enhancement | eyes, head, neck, torso | 2, 4, 6 |
| Charisma Enhancement (`ability_cha`) | `cha` | enhancement | head, shoulders, neck | 2, 4, 6 |
| Armor Bonus (`armor_bonus`) | `ac` | armor | arm, body | 1–8 |
| Deflection Bonus to AC (`deflection_bonus`) | `ac` | deflection | body, ring, finger, shoulders | 1–5 |
| Natural Armor Enhancement (`natural_armor_enhancement`) | `ac` | natural_armor_enhancement | neck, body, torso | 1–5 |
| Resistance Bonus to Saving Throws (`resistance_saves`) | `saves` | resistance | shoulders, torso | 1–5 |

Each common effect also declares cost multiplier, quadratic formula kind, and caster-level-by-tier data. See the source registry for those values.
