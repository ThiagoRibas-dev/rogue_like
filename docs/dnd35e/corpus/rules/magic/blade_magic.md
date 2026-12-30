# Blade Magic & The Sublime Way

*(Curated Rules Reference for D&D 3.5e Tome of Battle: The Book of Nine Swords)*

The **Sublime Way** represents an ancient martial tradition combining rigorous physical training, mental discipline, and spiritual focus. Unlike spellcasters who expend finite daily spell slots, martial adepts ready a tactical repertoire of maneuvers per encounter and recover them during battle through specific class-driven disciplines.

---

## Core Martial Concepts

### 1. Stances vs. Maneuvers
- **Stances:** Continuous postures granting passive benefits, weapon damage boosts, defenses, or tactical auras. Changing stances requires a **Swift Action**. Stances are **never expended** and remain active indefinitely until another stance is assumed or the character is incapacitated.
- **Maneuvers:** Discrete tactical strikes, defensive counters, and utility boosts. Each time a maneuver is initiated, it is **expended**. It cannot be used again until recovered.

### 2. Maneuver Types
1. **Strikes:** Special combat attacks initiated usually as a **Standard Action** (or **Full-Round Action**). Strikes replace or enhance a standard melee attack or attack routine.
2. **Boosts:** Swift actions that enhance personal mobility, weapon damage, or tactical advantages during the current turn.
3. **Counters:** Immediate actions taken outside your turn in reaction to enemy attacks, spells, or movements (e.g., rolling a Concentration check in place of a saving throw, or replacing Armor Class with an attack roll).
4. **Utility:** Subtype-less maneuvers such as supernatural teleports (*Shadow Jaunt*, *Shadow Stride*, *Shadow Blink*), condition removal (*Iron Heart Surge*), and ally tactical coordination (*Order Forged from Chaos*).

---

## Initiator Level (IL)

Your ability to initiate maneuvers depends on your **Initiator Level (IL)**:
$$\text{IL} = \text{Martial Class Levels} + \frac{1}{2} \times \text{Non-Martial Class Levels}$$

| Initiator Level | Maximum Maneuver Level Available |
| :---: | :---: |
| 1st--2nd | 1st |
| 3rd--4th | 2nd |
| 5th--6th | 3rd |
| 7th--8th | 4th |
| 9th--10th | 5th |
| 11th--12th | 6th |
| 13th--14th | 7th |
| 15th--16th | 8th |
| 17th+ | 9th |

---

## Recovery Mechanics by Class

| Class | Readying & Granted System | In-Combat Recovery Cadence |
| :--- | :--- | :--- |
| **Crusader** | Steeled by faith: Readies 5 maneuvers (scaling up). At the start of combat, receives **2 granted maneuvers at random**. At the start of each subsequent turn, receives 1 additional granted maneuver. Once all are granted, the deck reshuffles automatically on the following turn. | **Passive & Automatic:** Crusaders never spend an action to recover maneuvers; their granted deck cyclically resets. |
| **Swordsage** | Deep meditation: Readies maneuvers through 5 minutes of exercise. | **Full-Round Action:** Expending a full-round action of quiet focus recovers a single expended maneuver. Alternatively, the **Adaptive Style** feat allows readying a completely new hand as a **Full-Round Action**. |
| **Warblade** | Instant battlefield adaptation: Readies maneuvers via 5 minutes of physical drills. | **Swift Action + Attack (or Standard Action):** A Warblade recovers **all** expended maneuvers as a swift action followed by making a melee attack or using a standard action to do nothing else in the round. He cannot initiate a maneuver or change his stance during that round. |

---

## Difficulty Class (DC) & Saving Throws

There is **no single class-wide save DC ability score** in *Tome of Battle* RAW. Each maneuver that allows a saving throw specifies its formula directly in its description:
$$\text{DC} = 10 + \text{Maneuver Level} + \text{Specified Ability Modifier}$$

Across the 208 official maneuvers, the specified ability modifiers by discipline are:
- **Desert Wind:** Wisdom
- **Devoted Spirit:** Charisma
- **Diamond Mind:** Strength
- **Iron Heart:** Strength
- **Setting Sun:** Strength or Dexterity (per maneuver)
- **Shadow Hand:** Wisdom
- **Stone Dragon:** Strength
- **Tiger Claw:** Strength
- **White Raven:** *(no saving-throw DCs in official White Raven maneuvers)*

---

## Cross-References

- **Full Catalog Index:** [`compendium/maneuvers/README.md`](../../compendium/maneuvers/README.md)
- **Raw Overview Source:** [`compendium/sources/rules/blade-magic.md`](../../compendium/sources/rules/blade-magic.md)
- **Official Stances & Maneuvers Text:** [`compendium/sources/rules/blade-magic-maneuvers.md`](../../compendium/sources/rules/blade-magic-maneuvers.md)
