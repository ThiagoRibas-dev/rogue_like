# D&D 3.5e Content-Parity Baseline Report (Milestone 235)

> Generated deterministically by `bun scripts/audit-content-parity.ts`. Companion machine-readable baseline: `docs/dnd35e/content_parity_baseline.json`.

## 1. Executive Summary

- **Ruleset files scanned:** **1764** JSON files across **21** subdirectories + **12** top-level files (`public/data/rulesets/dnd35e/`).
- **Units evaluated:** **2429** (class `featureDetails` entries scored individually).
- **Actionable findings (non-`wired`):** **509**
- **Campaigns scanned:** **5** (`default`, `dnd35e-crypt`, `megacampaign`, `realms-of-shroudgarde`, `shroudgarde`) — **50** drift records across Tiers A–C.

### Classification Totals (Unit-Level)

| Classification | Units |
| --- | ---: |
| `wired` | 1844 |
| `prose-only` | 209 |
| `tag-or-schema-mismatch` | 224 |
| `missing-reference` | 1 |
| `intentionally-narrative` | 151 |

### Actionable Findings by Remediation Triage

| Remediation Triage | Findings |
| --- | ---: |
| Pure JSON Fixes (`json-only`) | 201 |
| Engine Primitive Gaps (`engine-primitive-gap`) | 261 |
| Schema & Tag Alignment (`schema-or-tag-alignment`) | 23 |
| Cross-Campaign Drift (`cross-campaign-drift`) | 0 |
| Manual Review / ID-Wired Verification (`manual-review`) | 24 |

## 2. Ruleset Registry Coverage (`public/data/rulesets/dnd35e/`)

| Registry / File | Files | Units | `wired` | `prose-only` | `tag-or-schema-mismatch` | `missing-reference` | `intentionally-narrative` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `classes` | 58 | 619 | 392 | 150 | 7 | 0 | 70 |
| `command_authority.json` | 1 | 5 | 5 | 0 | 0 | 0 | 0 |
| `conditions` | 48 | 48 | 43 | 0 | 5 | 0 | 0 |
| `crafting_rules.json` | 1 | 1 | 1 | 0 | 0 | 0 | 0 |
| `creature_types` | 15 | 15 | 15 | 0 | 0 | 0 | 0 |
| `deities` | 37 | 37 | 37 | 0 | 0 | 0 | 0 |
| `demographic_profiles.json` | 1 | 7 | 7 | 0 | 0 | 0 | 0 |
| `diseases` | 20 | 20 | 20 | 0 | 0 | 0 | 0 |
| `domains` | 22 | 22 | 20 | 0 | 0 | 0 | 2 |
| `effects.json` | 1 | 6 | 6 | 0 | 0 | 0 | 0 |
| `familiars.json` | 1 | 2 | 2 | 0 | 0 | 0 | 0 |
| `feats` | 367 | 367 | 253 | 31 | 63 | 0 | 20 |
| `item_enhancements.json` | 1 | 38 | 29 | 8 | 1 | 0 | 0 |
| `items` | 308 | 308 | 212 | 17 | 26 | 0 | 53 |
| `leadership.json` | 1 | 2 | 2 | 0 | 0 | 0 | 0 |
| `maneuvers` | 19 | 19 | 19 | 0 | 0 | 0 | 0 |
| `poisons` | 48 | 48 | 48 | 0 | 0 | 0 | 0 |
| `psionic_powers` | 42 | 42 | 33 | 2 | 2 | 0 | 5 |
| `races` | 175 | 175 | 143 | 0 | 32 | 0 | 0 |
| `reincarnate_tables.json` | 1 | 1 | 1 | 0 | 0 | 0 | 0 |
| `settlement_categories.json` | 1 | 8 | 8 | 0 | 0 | 0 | 0 |
| `shadow_mysteries` | 3 | 3 | 3 | 0 | 0 | 0 | 0 |
| `skill_tricks` | 1 | 1 | 0 | 0 | 1 | 0 | 0 |
| `skills` | 56 | 56 | 53 | 0 | 2 | 0 | 1 |
| `soulmelds` | 4 | 4 | 4 | 0 | 0 | 0 | 0 |
| `species_compatibility.json` | 1 | 15 | 15 | 0 | 0 | 0 | 0 |
| `spells` | 485 | 485 | 401 | 0 | 83 | 1 | 0 |
| `stage_tables.json` | 1 | 18 | 18 | 0 | 0 | 0 | 0 |
| `status.json` | 1 | 13 | 12 | 1 | 0 | 0 | 0 |
| `subtypes` | 23 | 23 | 23 | 0 | 0 | 0 | 0 |
| `templates` | 16 | 16 | 16 | 0 | 0 | 0 | 0 |
| `truename_utterances` | 3 | 3 | 3 | 0 | 0 | 0 | 0 |
| `vestiges` | 2 | 2 | 0 | 0 | 2 | 0 | 0 |

## 3. Phase 65 Milestone Backlog Overview (`M236`–`M251`)

| Milestone | Scope | Total Findings | Engine Gaps | Schema / Tags | Pure JSON | Manual Review |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **M236** | Foundation Taxonomy, Domains, Deities & Ruleset Tables | 0 | 0 | 0 | 0 | 0 |
| **M237** | Core 11 PHB Classes Parity | 0 | 0 | 0 | 0 | 0 |
| **M238** | Non-PHB Base Classes Parity | 45 | 0 | 0 | 45 | 0 |
| **M239** | Prestige Classes Parity | 115 | 1 | 9 | 97 | 8 |
| **M240** | Humanoid Races Parity | 36 | 19 | 4 | 0 | 13 |
| **M241** | Non-Dragon Monster Races Parity | 2 | 1 | 1 | 0 | 0 |
| **M242** | True Dragon Races Parity | 1 | 1 | 0 | 0 | 0 |
| **M243** | Feats Parity — Part 1: A–L | 39 | 36 | 0 | 3 | 0 |
| **M244** | Feats Parity — Part 2: M–Z | 66 | 33 | 5 | 28 | 0 |
| **M245** | Skills, Skill Tricks & Alternate Subsystems Parity | 14 | 10 | 2 | 2 | 0 |
| **M246** | Spells (Conj/Necro/Univ), Conditions, Diseases & Poisons | 19 | 19 | 0 | 0 | 0 |
| **M247** | Spells — Abjuration & Divination | 73 | 72 | 0 | 1 | 0 |
| **M248** | Spells — Evocation, Enchantment & Illusion | 19 | 19 | 0 | 0 | 0 |
| **M249** | Spells — Transmutation | 19 | 17 | 2 | 0 | 0 |
| **M250** | Items, Item Enhancements & Crafting Rules | 60 | 33 | 0 | 24 | 3 |
| **M251** | Ruleset Status/Effects & All 5 Campaigns Alignment | 1 | 0 | 0 | 1 | 0 |

## 4. Prioritized Backlog by Milestone (`M236`–`M251`)

### M236 — Foundation Taxonomy, Domains, Deities & Ruleset Tables (0 findings)

_0 automated findings — perform manual SRD spot-check during milestone audit._

### M237 — Core 11 PHB Classes Parity (0 findings)

_0 automated findings — perform manual SRD spot-check during milestone audit._

### M238 — Non-PHB Base Classes Parity (45 findings)

#### Pure JSON Fixes (45)

<details><summary>Show all 45 pure json fixes findings</summary>

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `classes/archivist.dark_knowledge_dread_secret` | `prose-only` | `high` | `prose_only_feature` | Class feature "archivist.dark_knowledge_dread_secret" describes mechanics (condition_or_cure) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Daze or stun a studied foe.`)* |
| `classes/archivist.dark_knowledge_foe` | `prose-only` | `high` | `prose_only_feature` | Class feature "archivist.dark_knowledge_foe" describes mechanics (bonus_or_penalty, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Grant allies bonus damage against studied foes.`)* |
| `classes/archivist.dark_knowledge_foreknowledge` | `prose-only` | `high` | `prose_only_feature` | Class feature "archivist.dark_knowledge_foreknowledge" describes mechanics (bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Grant allies an insight bonus to AC.`)* |
| `classes/archivist.dark_knowledge_puissance` | `prose-only` | `high` | `prose_only_feature` | Class feature "archivist.dark_knowledge_puissance" describes mechanics (saving_throw, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Grant allies a bonus on saving throws.`)* |
| `classes/beguiler.cloaked_casting_dc_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "beguiler.cloaked_casting_dc_2" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+2 spell save DC against targets denied Dexterity to AC.`)* |
| `classes/beguiler.cloaked_casting_overcome_sr` | `prose-only` | `high` | `prose_only_feature` | Class feature "beguiler.cloaked_casting_overcome_sr" describes mechanics (resistance) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Automatically overcome spell resistance against targets denied Dexterity to AC.`)* |
| `classes/beguiler.cloaked_casting_sr_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "beguiler.cloaked_casting_sr_2" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+2 caster level check to overcome SR against targets denied Dexterity to AC.`)* |
| `classes/beguiler.surprise_casting` | `prose-only` | `high` | `prose_only_feature` | Class feature "beguiler.surprise_casting" describes mechanics (bonus_or_penalty, combat_maneuver, action_economy) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Feint as a standard action to deny target Dexterity bonus against your next spel`)* |
| `classes/beguiler.surprise_casting_move` | `prose-only` | `high` | `prose_only_feature` | Class feature "beguiler.surprise_casting_move" describes mechanics (combat_maneuver, action_economy) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Feint as a move action for Surprise Casting.`)* |
| `classes/binder.binder_bonus_feat` | `prose-only` | `high` | `prose_only_feature` | Class feature "binder.binder_bonus_feat" describes mechanics (bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gains a bonus feat from the Binder bonus feat list.`)* |
| `classes/duskblade.arcane_attunement` | `prose-only` | `high` | `prose_only_feature` | Class feature "duskblade.arcane_attunement" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Use minor utility SLAs 3 + Int modifier times per day.`)* |
| `classes/duskblade.quick_cast` | `prose-only` | `high` | `prose_only_feature` | Class feature "duskblade.quick_cast" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Cast one spell per use as a swift action.`)* |
| `classes/duskblade.spell_power_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "duskblade.spell_power_2" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+2 bonus on checks to overcome SR after a successful melee hit.`)* |
| `classes/duskblade.spell_power_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "duskblade.spell_power_3" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+3 bonus on checks to overcome SR after a successful melee hit.`)* |
| `classes/duskblade.spell_power_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "duskblade.spell_power_4" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+4 bonus on checks to overcome SR after a successful melee hit.`)* |
| `classes/duskblade.spell_power_5` | `prose-only` | `high` | `prose_only_feature` | Class feature "duskblade.spell_power_5" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+5 bonus on checks to overcome SR after a successful melee hit.`)* |
| `classes/favoredsoul.energy_resistance_10` | `prose-only` | `high` | `prose_only_feature` | Class feature "favoredsoul.energy_resistance_10" describes mechanics (resistance) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain energy resistance 10 to a chosen energy type (5th, 10th, 15th).`)* |
| `classes/incarnate.expanded_soulmeld_capacity_1` | `prose-only` | `high` | `prose_only_feature` | Class feature "incarnate.expanded_soulmeld_capacity_1" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Increase essentia capacity of your incarnate soulmelds by +1.`)* |
| `classes/incarnate.expanded_soulmeld_capacity_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "incarnate.expanded_soulmeld_capacity_2" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Increase essentia capacity of your incarnate soulmelds by +2.`)* |
| `classes/incarnate.perfect_meldshaper` | `prose-only` | `high` | `prose_only_feature` | Class feature "incarnate.perfect_meldshaper" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Once per day treat all soulmelds as invested at maximum capacity.`)* |
| `classes/incarnate.rapid_meldshaping` | `prose-only` | `high` | `prose_only_feature` | Class feature "incarnate.rapid_meldshaping" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Unshape and reshape one soulmeld as a full-round action.`)* |
| `classes/jesterbase.jesters_performance` | `prose-only` | `high` | `prose_only_feature` | Class feature "jesterbase.jesters_performance" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Use Perform checks to produce magical effects once per day per Jester level.`)* |
| `classes/shadowcaster.fundamentals_of_shadow` | `prose-only` | `high` | `prose_only_feature` | Class feature "shadowcaster.fundamentals_of_shadow" describes mechanics (dc_check, usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Begins with three 0-level supernatural fundamentals (3/day each, DC 10 + Cha mod`)* |
| `classes/soulborn.incarnum_defense` | `prose-only` | `high` | `prose_only_feature` | Class feature "soulborn.incarnum_defense" describes mechanics (immunity, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain an alignment-keyed immunity (fear for LG, paralysis for CG, exhaustion for`)* |
| `classes/soulborn.share_incarnum_defense` | `prose-only` | `high` | `prose_only_feature` | Class feature "soulborn.share_incarnum_defense" describes mechanics (immunity) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Share your Incarnum Defense immunity with adjacent allies.`)* |
| `classes/soulknife.bladewind` | `prose-only` | `high` | `prose_only_feature` | Class feature "soulknife.bladewind" describes mechanics (bonus_or_penalty, action_economy) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Strike all adjacent foes with a mind blade at your highest base attack bonus as`)* |
| `classes/soulknife.free_draw` | `prose-only` | `high` | `prose_only_feature` | Class feature "soulknife.free_draw" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Materialize your mind blade as a free action once per round.`)* |
| `classes/soulknife.knife_to_the_soul` | `prose-only` | `high` | `prose_only_feature` | Class feature "soulknife.knife_to_the_soul" describes mechanics (healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Trade psychic strike dice for Intelligence, Wisdom, or Charisma damage on hit.`)* |
| `classes/spellthief.steal_spell_grace` | `prose-only` | `high` | `prose_only_feature` | Class feature "spellthief.steal_spell_grace" describes mechanics (dice_expression, saving_throw, bonus_or_penalty, combat_rule) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Sacrifice 1d6 Sneak Attack damage to borrow a target's spell-related saving thro`)* |
| `classes/swordsage.discipline_focus_defensive_stance` | `prose-only` | `high` | `prose_only_feature` | Class feature "swordsage.discipline_focus_defensive_stance" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+2 bonus on saves while in a stance of your chosen discipline.`)* |
| `classes/swordsage.discipline_focus_insightful_strike` | `prose-only` | `high` | `prose_only_feature` | Class feature "swordsage.discipline_focus_insightful_strike" describes mechanics (bonus_or_penalty, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Add Wisdom bonus to damage with strikes from one chosen discipline.`)* |
| `classes/swordsage.dual_boost` | `prose-only` | `high` | `prose_only_feature` | Class feature "swordsage.dual_boost" describes mechanics (usage_cadence, action_economy) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Initiate two boost maneuvers with a single swift action (3/day).`)* |
| `classes/totemist.rebind_totem_soulmeld` | `prose-only` | `high` | `prose_only_feature` | Class feature "totemist.rebind_totem_soulmeld" describes mechanics (usage_cadence, action_economy) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `As a full-round action once per day, unbind your Totem soulmeld and bind another`)* |
| `classes/totemist.totem_chakra_bind` | `prose-only` | `high` | `prose_only_feature` | Class feature "totemist.totem_chakra_bind" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Unlock your Totem chakra bind (does not occupy a magic item slot) and increase t`)* |
| `classes/truenamer.bonus_recitation_feat` | `prose-only` | `high` | `prose_only_feature` | Class feature "truenamer.bonus_recitation_feat" describes mechanics (bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gains a bonus Recitation feat at 8th and 15th level.`)* |
| `classes/truenamer.knowledge_focus` | `prose-only` | `high` | `prose_only_feature` | Class feature "truenamer.knowledge_focus" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gains a permanent +3 bonus on a chosen Knowledge skill.`)* |
| `classes/truenamer.known_personal_truename` | `prose-only` | `high` | `prose_only_feature` | Class feature "truenamer.known_personal_truename" describes mechanics (numeric_modifier, dc_check, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Knows their own personal truename (+4 bonus on Truespeak checks to speak it, DC`)* |
| `classes/truenamer.see_the_named` | `prose-only` | `high` | `prose_only_feature` | Class feature "truenamer.see_the_named" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Once per day can scry on a creature whose personal truename is known via a Trues`)* |
| `classes/truenamer.sending_truename` | `prose-only` | `high` | `prose_only_feature` | Class feature "truenamer.sending_truename" describes mechanics (dc_check, usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Three times per day can contact a known personal truename via a Truespeak check`)* |
| `classes/truenamer.speak_unto_the_masses` | `prose-only` | `high` | `prose_only_feature` | Class feature "truenamer.speak_unto_the_masses" describes mechanics (numeric_modifier, speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Affects multiple creatures of the same type within 30 ft (+2 DC per extra creatu`)* |
| `classes/truenamer.truename_research` | `prose-only` | `high` | `prose_only_feature` | Class feature "truenamer.truename_research" describes mechanics (bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gains Truename Research as a bonus feat at 6th level.`)* |
| `classes/warblade.battle_ardor` | `prose-only` | `high` | `prose_only_feature` | Class feature "warblade.battle_ardor" describes mechanics (bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Add Intelligence bonus on rolls to confirm critical hits.`)* |
| `classes/warblade.battle_cunning` | `prose-only` | `high` | `prose_only_feature` | Class feature "warblade.battle_cunning" describes mechanics (bonus_or_penalty, combat_rule, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Add Intelligence bonus to damage against flat-footed or flanked foes.`)* |
| `classes/warblade.battle_mastery` | `prose-only` | `high` | `prose_only_feature` | Class feature "warblade.battle_mastery" describes mechanics (bonus_or_penalty, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Add Intelligence bonus on attack and damage rolls for attacks of opportunity.`)* |
| `classes/warblade.battle_skill` | `prose-only` | `high` | `prose_only_feature` | Class feature "warblade.battle_skill" describes mechanics (bonus_or_penalty, combat_maneuver) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Add Intelligence bonus on opposed checks to bull rush, disarm, feint, overrun, s`)* |

</details>

### M239 — Prestige Classes Parity (115 findings)

#### Engine Primitive Gaps (1)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `classes/urbansavant` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:low_light_vision" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `urbansavant.featureDetails.eyes_of_the_city.grantedTags = "sense:low_light_visio`)* |

#### Schema & Tag Alignment (9)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `classes/righteous_cohort_of_kiri_jolith` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:charm" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:charm" or immunities[]). *(evidence: `righteous_cohort_of_kiri_jolith.featureDetails.rc_unswerving_honor.grantedTags =`)* |
| `classes/righteous_cohort_of_kiri_jolith` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:compulsion" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:compulsion" or immunities[]). *(evidence: `righteous_cohort_of_kiri_jolith.featureDetails.rc_unswerving_honor.grantedTags =`)* |
| `classes/righteous_cohort_of_kiri_jolith` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:fear" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:fear" or immunities[]). *(evidence: `righteous_cohort_of_kiri_jolith.featureDetails.rc_unswerving_honor.grantedTags =`)* |
| `classes/righteous_cohort_of_kiri_jolith` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:mind_affecting" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:mind_affecting" or immunities[]). *(evidence: `righteous_cohort_of_kiri_jolith.featureDetails.rc_unswerving_honor.grantedTags =`)* |
| `classes/skullclanhunter` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:ability_drain" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:ability_drain" or immunities[]). *(evidence: `skullclanhunter.featureDetails.immunity_ability_damage_drain.grantedTags = "immu`)* |
| `classes/skullclanhunter` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:disease" uses non-canonical "immunity:" alias (canonical prefix is "immune:"; accepted only by affliction_immunity.ts). *(evidence: `skullclanhunter.featureDetails.immunity_disease.grantedTags = "immunity:disease"`)* |
| `classes/skullclanhunter` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:energy_drain" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:energy_drain" or immunities[]). *(evidence: `skullclanhunter.featureDetails.immunity_energy_drain.grantedTags = "immunity:ene`)* |
| `classes/skullclanhunter` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:fear_undead" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:fear_undead" or immunities[]). *(evidence: `skullclanhunter.featureDetails.immunity_undead_fear.grantedTags = "immunity:fear`)* |
| `classes/skullclanhunter` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:paralysis" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:paralysis" or immunities[]). *(evidence: `skullclanhunter.featureDetails.immunity_paralysis.grantedTags = "immunity:paraly`)* |

#### Pure JSON Fixes (97)

<details><summary>Show all 97 pure json fixes findings</summary>

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `classes/arcane_archer.arrow_of_death` | `prose-only` | `high` | `prose_only_feature` | Class feature "arcane_archer.arrow_of_death" describes mechanics (dc_check, saving_throw) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Create an arrow of death that forces the target, if damaged by the arrow, to mak`)* |
| `classes/arcane_archer.enhance_arrow_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "arcane_archer.enhance_arrow_2" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Nonmagical arrows fired by the arcane archer become +2 magic arrows.`)* |
| `classes/arcane_archer.enhance_arrow_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "arcane_archer.enhance_arrow_3" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Nonmagical arrows fired by the arcane archer become +3 magic arrows.`)* |
| `classes/arcane_archer.enhance_arrow_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "arcane_archer.enhance_arrow_4" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Nonmagical arrows fired by the arcane archer become +4 magic arrows.`)* |
| `classes/arcane_archer.enhance_arrow_5` | `prose-only` | `high` | `prose_only_feature` | Class feature "arcane_archer.enhance_arrow_5" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Nonmagical arrows fired by the arcane archer become +5 magic arrows.`)* |
| `classes/arcane_archer.hail_of_arrows` | `prose-only` | `high` | `prose_only_feature` | Class feature "arcane_archer.hail_of_arrows" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `In lieu of regular attacks, fire an arrow at each and every target within range`)* |
| `classes/arcane_archer.phase_arrow` | `prose-only` | `high` | `prose_only_feature` | Class feature "arcane_archer.phase_arrow" describes mechanics (usage_cadence, combat_rule, negation_or_bypass) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Launch an arrow 1/day that travels in a straight path, passing through nonmagica`)* |
| `classes/arcane_archer.seeker_arrow` | `prose-only` | `high` | `prose_only_feature` | Class feature "arcane_archer.seeker_arrow" describes mechanics (usage_cadence, combat_rule) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Launch an arrow 1/day that travels to a known target, negating cover and conceal`)* |
| `classes/assassin.hide_in_plain_sight_shadow` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.hide_in_plain_sight_shadow" describes mechanics (speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Use the Hide skill even while being observed, as long as within 10 feet of some`)* |
| `classes/assassin.save_bonus_against_poison_1` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.save_bonus_against_poison_1" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty, condition_or_cure) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a +1 natural saving throw bonus against poison.`)* |
| `classes/assassin.save_bonus_against_poison_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.save_bonus_against_poison_2" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty, condition_or_cure) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a +2 natural saving throw bonus against poison.`)* |
| `classes/assassin.save_bonus_against_poison_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.save_bonus_against_poison_3" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty, condition_or_cure) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a +3 natural saving throw bonus against poison.`)* |
| `classes/assassin.save_bonus_against_poison_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.save_bonus_against_poison_4" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty, condition_or_cure) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a +4 natural saving throw bonus against poison.`)* |
| `classes/assassin.save_bonus_against_poison_5` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.save_bonus_against_poison_5" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty, condition_or_cure) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a +5 natural saving throw bonus against poison.`)* |
| `classes/assassin.sneak_attack_2d6` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.sneak_attack_2d6" describes mechanics (dice_expression, bonus_or_penalty, combat_rule, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Deal an extra 2d6 damage when flanking or when the target is denied its Dexterit`)* |
| `classes/assassin.sneak_attack_3d6` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.sneak_attack_3d6" describes mechanics (dice_expression, bonus_or_penalty, combat_rule, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Deal an extra 3d6 damage when flanking or when the target is denied its Dexterit`)* |
| `classes/assassin.sneak_attack_4d6` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.sneak_attack_4d6" describes mechanics (dice_expression, bonus_or_penalty, combat_rule, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Deal an extra 4d6 damage when flanking or when the target is denied its Dexterit`)* |
| `classes/assassin.sneak_attack_5d6` | `prose-only` | `high` | `prose_only_feature` | Class feature "assassin.sneak_attack_5d6" describes mechanics (dice_expression, bonus_or_penalty, combat_rule, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Deal an extra 5d6 damage when flanking or when the target is denied its Dexterit`)* |
| `classes/blackguard.aura_of_despair` | `prose-only` | `high` | `prose_only_feature` | Class feature "blackguard.aura_of_despair" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty, speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Radiate a malign aura that causes enemies within 10 feet to take a -2 penalty on`)* |
| `classes/blackguard.detect_good` | `prose-only` | `high` | `prose_only_feature` | Class feature "blackguard.detect_good" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Detect the presence and strength of good auras at will.`)* |
| `classes/blackguard.smite_good_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "blackguard.smite_good_2" describes mechanics (bonus_or_penalty, usage_cadence, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Add Charisma bonus to attack roll and class level to damage against a good foe (`)* |
| `classes/blackguard.smite_good_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "blackguard.smite_good_3" describes mechanics (bonus_or_penalty, usage_cadence, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Add Charisma bonus to attack roll and class level to damage against a good foe (`)* |
| `classes/blackguard.sneak_attack_2d6` | `prose-only` | `high` | `prose_only_feature` | Class feature "blackguard.sneak_attack_2d6" describes mechanics (dice_expression, bonus_or_penalty, combat_rule, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Deal an extra 2d6 damage when flanking or when the target is denied its Dexterit`)* |
| `classes/blackguard.sneak_attack_3d6` | `prose-only` | `high` | `prose_only_feature` | Class feature "blackguard.sneak_attack_3d6" describes mechanics (dice_expression, bonus_or_penalty, combat_rule, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Deal an extra 3d6 damage when flanking or when the target is denied its Dexterit`)* |
| `classes/dragon_disciple.dd_ability_boost_con_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_ability_boost_con_2" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a permanent +2 Constitution increase.`)* |
| `classes/dragon_disciple.dd_ability_boost_int_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_ability_boost_int_2" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a permanent +2 Intelligence increase.`)* |
| `classes/dragon_disciple.dd_ability_boost_str_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_ability_boost_str_4" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a permanent +2 inherent Strength increase (cumulative +4).`)* |
| `classes/dragon_disciple.dd_blindsense_30` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_blindsense_30" describes mechanics (speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Sense unseen creatures within 30 feet by nonvisual means.`)* |
| `classes/dragon_disciple.dd_blindsense_60` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_blindsense_60" describes mechanics (speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Sense unseen creatures within 60 feet by nonvisual means.`)* |
| `classes/dragon_disciple.dd_breath_weapon_2d8` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_breath_weapon_2d8" describes mechanics (dice_expression, saving_throw, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Exhale a cone or line of energy dealing 2d8 damage (Reflex half).`)* |
| `classes/dragon_disciple.dd_breath_weapon_4d8` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_breath_weapon_4d8" describes mechanics (dice_expression, saving_throw, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Exhale a cone or line of energy dealing 4d8 damage (Reflex half).`)* |
| `classes/dragon_disciple.dd_dragon_apotheosis` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_dragon_apotheosis" describes mechanics (numeric_modifier, dice_expression, immunity, senses) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Takes on the Half-Dragon template: +4 STR, +2 CHA, +4 natural armor, 6d8 breath`)* |
| `classes/dragon_disciple.dd_natural_armor_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_natural_armor_2" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Dragon scales thicken, increasing natural armor bonus to +2.`)* |
| `classes/dragon_disciple.dd_natural_armor_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "dragon_disciple.dd_natural_armor_3" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Dragon scales thicken further, increasing natural armor bonus to +3.`)* |
| `classes/duelist.enhanced_mobility` | `prose-only` | `high` | `prose_only_feature` | Class feature "duelist.enhanced_mobility" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain an additional +4 dodge bonus to AC against attacks of opportunity provoked`)* |
| `classes/duelist.improved_reaction_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "duelist.improved_reaction_2" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+2 bonus on initiative checks (+4 at 8th level).`)* |
| `classes/duelist.improved_reaction_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "duelist.improved_reaction_4" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Initiative bonus increases to +4.`)* |
| `classes/duelist.precise_strike_1d6` | `prose-only` | `high` | `prose_only_feature` | Class feature "duelist.precise_strike_1d6" describes mechanics (numeric_modifier, dice_expression, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain the ability to strike precisely with a light or one-handed piercing weapon,`)* |
| `classes/duelist.precise_strike_2d6` | `prose-only` | `high` | `prose_only_feature` | Class feature "duelist.precise_strike_2d6" describes mechanics (dice_expression, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Deal an extra 2d6 damage when attacking with a light or one-handed piercing weap`)* |
| `classes/dwarven_defender.damage_reduction_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.damage_reduction_3" describes mechanics (healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Subtract 3 from damage dealt by weapons and natural attacks.`)* |
| `classes/dwarven_defender.damage_reduction_6` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.damage_reduction_6" describes mechanics (healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Subtract 6 from damage dealt by weapons and natural attacks.`)* |
| `classes/dwarven_defender.dd_ac_bonus_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.dd_ac_bonus_2" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Dwarven Defender dodge bonus to AC increases to +2.`)* |
| `classes/dwarven_defender.dd_ac_bonus_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.dd_ac_bonus_3" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Dwarven Defender dodge bonus to AC increases to +3.`)* |
| `classes/dwarven_defender.dd_ac_bonus_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.dd_ac_bonus_4" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Dwarven Defender dodge bonus to AC increases to +4.`)* |
| `classes/dwarven_defender.defensive_stance_1` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.defensive_stance_1" describes mechanics (numeric_modifier, resistance, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Become a bastion of defense (+2 STR, +4 CON, +2 resistance bonus on all saves, +`)* |
| `classes/dwarven_defender.defensive_stance_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.defensive_stance_2" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Enter a rooted defensive stance twice per day.`)* |
| `classes/dwarven_defender.defensive_stance_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.defensive_stance_3" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Enter a rooted defensive stance three times per day.`)* |
| `classes/dwarven_defender.defensive_stance_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.defensive_stance_4" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Enter a rooted defensive stance four times per day.`)* |
| `classes/dwarven_defender.defensive_stance_5` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.defensive_stance_5" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Enter a rooted defensive stance five times per day.`)* |
| `classes/dwarven_defender.trap_sense_1` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.trap_sense_1" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain +1 bonus on Reflex saves and +1 dodge bonus to AC against traps.`)* |
| `classes/dwarven_defender.trap_sense_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "dwarven_defender.trap_sense_2" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain +2 bonus on Reflex saves and +2 dodge bonus to AC against traps.`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_1` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_1" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `From 2nd through 10th level, gain new spells per day and caster level as if also`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_2" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if you had also gained a level in an`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_3" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if you had also gained a level in an`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_4" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if you had also gained a level in an`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_5` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_5" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if you had also gained a level in an`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_6` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_6" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if you had also gained a level in an`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_7` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_7" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if you had also gained a level in an`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_8` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_8" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if you had also gained a level in an`)* |
| `classes/eldritch_knight.ek_arcane_spellcasting_9` | `prose-only` | `high` | `prose_only_feature` | Class feature "eldritch_knight.ek_arcane_spellcasting_9" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if you had also gained a level in an`)* |
| `classes/forestreeve.natures_rejuvenation` | `prose-only` | `high` | `prose_only_feature` | Class feature "forestreeve.natures_rejuvenation" describes mechanics (usage_cadence, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Heal self or allies once per day at Lv2, 2/day at Lv4, 3/day at Lv5.`)* |
| `classes/fortunesfriend.lucky_strike` | `prose-only` | `high` | `prose_only_feature` | Class feature "fortunesfriend.lucky_strike" describes mechanics (bonus_or_penalty, combat_rule, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Spend a luck reroll to add bonus damage or confirm a critical hit.`)* |
| `classes/jobber.favored_mark` | `prose-only` | `high` | `prose_only_feature` | Class feature "jobber.favored_mark" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+2/+4/+6 bonus on social and Appraise checks against marks.`)* |
| `classes/knight_of_the_raven.kotr_baffle` | `prose-only` | `high` | `prose_only_feature` | Class feature "knight_of_the_raven.kotr_baffle" describes mechanics (saving_throw) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `A creature sharing space with your raven harrier must make a Will save at the st`)* |
| `classes/knight_of_the_raven.kotr_divine_casting_advancement` | `prose-only` | `high` | `prose_only_feature` | Class feature "knight_of_the_raven.kotr_divine_casting_advancement" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if also gaining a level in a previou`)* |
| `classes/knight_of_the_raven.kotr_sun_domain` | `prose-only` | `high` | `prose_only_feature` | Class feature "knight_of_the_raven.kotr_sun_domain" describes mechanics (numeric_modifier, usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain the Sun domain (or +1 Greater Turning per day if you already possess the Su`)* |
| `classes/legendarydreadnought.unmovable` | `prose-only` | `high` | `prose_only_feature` | Class feature "legendarydreadnought.unmovable" describes mechanics (numeric_modifier, resistance, bonus_or_penalty, combat_maneuver) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+20 bonus to resist bull rush, trip, or grapple attempts.`)* |
| `classes/legendarydreadnought.unstoppable` | `prose-only` | `high` | `prose_only_feature` | Class feature "legendarydreadnought.unstoppable" describes mechanics (numeric_modifier, bonus_or_penalty, combat_maneuver) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+20 bonus on Strength checks to break objects, bull rush, overrun, or grapple ch`)* |
| `classes/loremaster.lore` | `prose-only` | `high` | `prose_only_feature` | Class feature "loremaster.lore" describes mechanics (dice_expression) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Know legends or information regarding various topics with a check of 1d20 + lore`)* |
| `classes/loremaster.loremaster_spellcasting_1` | `prose-only` | `high` | `prose_only_feature` | Class feature "loremaster.loremaster_spellcasting_1" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain spells per day and caster level as if you had also gained a level in a prev`)* |
| `classes/loremaster.true_lore` | `prose-only` | `high` | `prose_only_feature` | Class feature "loremaster.true_lore" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `1/day use knowledge to gain the effect of a legend lore or analyze dweomer spell`)* |
| `classes/mamluk.rally` | `prose-only` | `high` | `prose_only_feature` | Class feature "mamluk.rally" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Project a morale aura (+1/+2/+3 at Lv3/6/9).`)* |
| `classes/mamluk.zealot` | `prose-only` | `high` | `prose_only_feature` | Class feature "mamluk.zealot" describes mechanics (numeric_modifier, saving_throw, bonus_or_penalty, condition_or_cure) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+2 bonus on saving throws against mind-affecting, sleep, paralysis, stun, and de`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_1` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_1" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `When a new Mystic Theurge level is gained, gain new spells per day and caster le`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_10` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_10" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_2` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_2" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_3` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_3" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_4` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_4" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_5` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_5" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_6` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_6" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_7` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_7" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_8` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_8" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/mystic_theurge.mt_dual_spellcasting_9` | `prose-only` | `high` | `prose_only_feature` | Class feature "mystic_theurge.mt_dual_spellcasting_9" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Advance spells per day and caster level in both an arcane and a divine spellcast`)* |
| `classes/ordained_champion.oc_combat_feats` | `prose-only` | `high` | `prose_only_feature` | Class feature "ordained_champion.oc_combat_feats" describes mechanics (bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `At 1st level, you may trade away the granted powers of any number of your domain`)* |
| `classes/ordained_champion.oc_divine_casting_advancement` | `prose-only` | `high` | `prose_only_feature` | Class feature "ordained_champion.oc_divine_casting_advancement" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if also gaining a level in your divi`)* |
| `classes/righteous_cohort_of_kiri_jolith.rc_divine_casting_advancement` | `prose-only` | `high` | `prose_only_feature` | Class feature "righteous_cohort_of_kiri_jolith.rc_divine_casting_advancement" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain new spells per day and caster level as if also gaining a level in a previou`)* |
| `classes/ronin.banzai_charge` | `prose-only` | `high` | `prose_only_feature` | Class feature "ronin.banzai_charge" describes mechanics (healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Trade up to BAB of AC for extra melee damage on a charge.`)* |
| `classes/shadowdancer.darkvision_60` | `prose-only` | `high` | `prose_only_feature` | Class feature "shadowdancer.darkvision_60" describes mechanics (speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `See in complete darkness out to 60 feet in black and white.`)* |
| `classes/shadowdancer.hide_in_plain_sight_shadow` | `prose-only` | `high` | `prose_only_feature` | Class feature "shadowdancer.hide_in_plain_sight_shadow" describes mechanics (speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Use the Hide skill even while being observed, as long as within 10 feet of some`)* |
| `classes/shadowdancer.shadow_illusion` | `prose-only` | `high` | `prose_only_feature` | Class feature "shadowdancer.shadow_illusion" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Create visual illusions (as silent image) 1/day.`)* |
| `classes/shadowdancer.shadow_jump_160` | `prose-only` | `high` | `prose_only_feature` | Class feature "shadowdancer.shadow_jump_160" describes mechanics (usage_cadence, speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Travel between shadows up to a total of 160 feet per day.`)* |
| `classes/shadowdancer.shadow_jump_20` | `prose-only` | `high` | `prose_only_feature` | Class feature "shadowdancer.shadow_jump_20" describes mechanics (speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Travel between shadows as if by means of a dimension door spell (20 ft/day at 4t`)* |
| `classes/shadowdancer.shadow_jump_40` | `prose-only` | `high` | `prose_only_feature` | Class feature "shadowdancer.shadow_jump_40" describes mechanics (usage_cadence, speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Travel between shadows up to a total of 40 feet per day.`)* |
| `classes/shadowdancer.shadow_jump_80` | `prose-only` | `high` | `prose_only_feature` | Class feature "shadowdancer.shadow_jump_80" describes mechanics (usage_cadence, speed_or_range) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Travel between shadows up to a total of 80 feet per day.`)* |
| `classes/skullclanhunter.track_undead` | `prose-only` | `high` | `prose_only_feature` | Class feature "skullclanhunter.track_undead" describes mechanics (bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Gain a bonus to locate and track undead creatures.`)* |
| `classes/urbansavant.continuing_education` | `prose-only` | `high` | `prose_only_feature` | Class feature "urbansavant.continuing_education" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `+1/+2/+3 bonus on Knowledge checks (Lv2/6/10).`)* |
| `classes/urbansavant.urban_savvy` | `prose-only` | `high` | `prose_only_feature` | Class feature "urbansavant.urban_savvy" describes mechanics (bonus_or_penalty, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or poolAction. *(evidence: `Analyze foes with Knowledge checks to uncover strengths, weaknesses, and bonus d`)* |

</details>

#### Manual Review / ID-Wired Verification (8)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `classes/assassin.improved_uncanny_dodge` | `prose-only` | `likely-id-wired-in-ts` | `feature_id_wired_no_json` | Class feature "assassin.improved_uncanny_dodge" has no JSON modifiers/tags/pools, though "improved_uncanny_dodge" is referenced in src/ (verify live projection). *(evidence: `Can no longer be flanked; rogues must be at least 4 levels higher to sneak attac`)* |
| `classes/dwarven_defender.improved_uncanny_dodge` | `prose-only` | `likely-id-wired-in-ts` | `feature_id_wired_no_json` | Class feature "dwarven_defender.improved_uncanny_dodge" has no JSON modifiers/tags/pools, though "improved_uncanny_dodge" is referenced in src/ (verify live projection). *(evidence: `Can no longer be flanked; rogues must be at least 4 levels higher to sneak attac`)* |
| `classes/ronin.infamy` | `prose-only` | `likely-id-wired-in-ts` | `feature_id_wired_no_json` | Class feature "ronin.infamy" has no JSON modifiers/tags/pools, though "infamy" is referenced in src/ (verify live projection). *(evidence: `-4 penalty on Charisma-based checks with lawful authority.`)* |
| `classes/shadowdancer.defensive_roll` | `prose-only` | `likely-id-wired-in-ts` | `feature_id_wired_no_json` | Class feature "shadowdancer.defensive_roll" has no JSON modifiers/tags/pools, though "defensive_roll" is referenced in src/ (verify live projection). *(evidence: `1/day roll with a potentially lethal blow to take half damage (Reflex save DC =`)* |
| `classes/shadowdancer.evasion` | `prose-only` | `likely-id-wired-in-ts` | `feature_id_wired_no_json` | Class feature "shadowdancer.evasion" has no JSON modifiers/tags/pools, though "evasion" is referenced in src/ (verify live projection). *(evidence: `Take no damage instead of half damage on a successful Reflex save.`)* |
| `classes/shadowdancer.improved_evasion` | `prose-only` | `likely-id-wired-in-ts` | `feature_id_wired_no_json` | Class feature "shadowdancer.improved_evasion" has no JSON modifiers/tags/pools, though "improved_evasion" is referenced in src/ (verify live projection). *(evidence: `Take no damage on a successful Reflex save, and only half damage even on a faile`)* |
| `classes/shadowdancer.improved_uncanny_dodge` | `prose-only` | `likely-id-wired-in-ts` | `feature_id_wired_no_json` | Class feature "shadowdancer.improved_uncanny_dodge" has no JSON modifiers/tags/pools, though "improved_uncanny_dodge" is referenced in src/ (verify live projection). *(evidence: `Can no longer be flanked; rogues must be at least 4 levels higher to sneak attac`)* |
| `classes/shadowdancer.slippery_mind` | `prose-only` | `likely-id-wired-in-ts` | `feature_id_wired_no_json` | Class feature "shadowdancer.slippery_mind" has no JSON modifiers/tags/pools, though "slippery_mind" is referenced in src/ (verify live projection). *(evidence: `If affected by an enchantment and fails saving throw, attempt it again 1 round l`)* |

### M240 — Humanoid Races Parity (36 findings)

#### Engine Primitive Gaps (19)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `races/arctic_dwarf` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_dwarf.traitBundles[0].modifiers[0].condition.effectTagsAny = "environment`)* |
| `races/arctic_elf` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_elf.traitBundles[0].modifiers[0].condition.effectTagsAny = "environment:c`)* |
| `races/arctic_gnome` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_gnome.traitBundles[0].modifiers[0].condition.effectTagsAny = "environment`)* |
| `races/arctic_goblin` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_goblin.traitBundles[0].modifiers[0].condition.effectTagsAny = "environmen`)* |
| `races/arctic_half_elf` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_half_elf.traitBundles[0].modifiers[0].condition.effectTagsAny = "environm`)* |
| `races/arctic_half_orc` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_half_orc.traitBundles[0].modifiers[0].condition.effectTagsAny = "environm`)* |
| `races/arctic_halfling` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_halfling.traitBundles[0].modifiers[0].condition.effectTagsAny = "environm`)* |
| `races/arctic_kobold` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_kobold.traitBundles[1].modifiers[0].condition.effectTagsAny = "environmen`)* |
| `races/arctic_orc` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:cold" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `arctic_orc.traitBundles[0].modifiers[0].condition.effectTagsAny = "environment:c`)* |
| `races/desert_dwarf` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_dwarf.traitBundles[0].modifiers[0].condition.effectTagsAny = "environment`)* |
| `races/desert_elf` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_elf.traitBundles[0].modifiers[0].condition.effectTagsAny = "environment:h`)* |
| `races/desert_gnome` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_gnome.traitBundles[0].modifiers[0].condition.effectTagsAny = "environment`)* |
| `races/desert_goblin` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_goblin.traitBundles[0].modifiers[0].condition.effectTagsAny = "environmen`)* |
| `races/desert_half_elf` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_half_elf.traitBundles[0].modifiers[0].condition.effectTagsAny = "environm`)* |
| `races/desert_half_orc` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_half_orc.traitBundles[0].modifiers[0].condition.effectTagsAny = "environm`)* |
| `races/desert_halfling` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_halfling.traitBundles[0].modifiers[0].condition.effectTagsAny = "environm`)* |
| `races/desert_kobold` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_kobold.traitBundles[0].modifiers[0].condition.effectTagsAny = "environmen`)* |
| `races/desert_orc` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environment:heat" uses unregistered namespace "environment:" with zero consumers in src/. *(evidence: `desert_orc.traitBundles[1].modifiers[0].condition.effectTagsAny = "environment:h`)* |
| `races/drow` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light:bright" uses unregistered namespace "light:" with zero consumers in src/. *(evidence: `drow.traitBundles[0].modifiers[0].condition.selfTagsAny = "light:bright"`)* |

#### Schema & Tag Alignment (4)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `races/air_gnome` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:inhaled_poison" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:inhaled_poison" or immunities[]). *(evidence: `air_gnome.traitBundles[0].grantedTags = "immunity:inhaled_poison"`)* |
| `races/air_gnome` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:suffocation" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:suffocation" or immunities[]). *(evidence: `air_gnome.traitBundles[0].grantedTags = "immunity:suffocation"`)* |
| `races/air_goblin` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:inhaled_poison" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:inhaled_poison" or immunities[]). *(evidence: `air_goblin.traitBundles[0].grantedTags = "immunity:inhaled_poison"`)* |
| `races/air_goblin` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:suffocation" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:suffocation" or immunities[]). *(evidence: `air_goblin.traitBundles[0].grantedTags = "immunity:suffocation"`)* |

#### Manual Review / ID-Wired Verification (13)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `races/air_gnome.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "air_gnome" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/aquatic_dwarf.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "aquatic_dwarf" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/aquatic_gnome.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "aquatic_gnome" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/arctic_dwarf.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "arctic_dwarf" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/arctic_gnome.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "arctic_gnome" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/desert_dwarf.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "desert_dwarf" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/desert_gnome.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "desert_gnome" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/duergar.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "duergar" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/dwarf.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "dwarf" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/gnome.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "gnome" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/jungle_dwarf.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "jungle_dwarf" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/jungle_gnome.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "jungle_gnome" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |
| `races/svirfneblin.saveBonuses` | `tag-or-schema-mismatch` | `medium` | `broad_unconditional_race_save_bonus` | Humanoid race "svirfneblin" grants unconditional saveBonuses (+2/+2/+2) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only). |

### M241 — Non-Dragon Monster Races Parity (2 findings)

#### Engine Primitive Gaps (1)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `races/wolf` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "tracking:scent" uses unregistered namespace "tracking:" with zero consumers in src/. *(evidence: `wolf.conditionalModifiers[0].condition.effectTagsAny = "tracking:scent"`)* |

#### Schema & Tag Alignment (1)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `races/unicorn` | `tag-or-schema-mismatch` | `medium` | `unrecognized_immunity_token` | Immunity token "charm" in immunities[] has no canonical key or literal consumer in src/. *(evidence: `unicorn.immunities = "charm"`)* |

### M242 — True Dragon Races Parity (1 findings)

#### Engine Primitive Gaps (1)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `races/dragon_purple` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "ignore_skill_size_penalty:hide" has no consumer in src/rulesets/dnd35e/. *(evidence: `dragon_purple.rhdProgression.tiers[0].unlockedBundles[0].ruleOverrides.ruleKey =`)* |

### M243 — Feats Parity — Part 1: A–L (39 findings)

#### Engine Primitive Gaps (36)

<details><summary>Show all 36 engine primitive gaps findings</summary>

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `feats/augment_summoning` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "subschool:summoning" uses unregistered namespace "subschool:" with zero consumers in src/. *(evidence: `augment_summoning.modifiers[0].condition.effectTagsAny = "subschool:summoning"`)* |
| `feats/augment_summoning` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "summoned_creature_str_con_enhancement" has no consumer in src/rulesets/dnd35e/. *(evidence: `augment_summoning.ruleOverrides.ruleKey = "summoned_creature_str_con_enhancement`)* |
| `feats/awesome_blow` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "awesome_blow_maneuver" has no consumer in src/rulesets/dnd35e/. *(evidence: `awesome_blow.ruleOverrides.ruleKey = "awesome_blow_maneuver"`)* |
| `feats/axiomatic_heritage` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "subschool:charm" uses unregistered namespace "subschool:" with zero consumers in src/. *(evidence: `axiomatic_heritage.modifiers[0].condition.effectTagsAny = "subschool:charm"`)* |
| `feats/azure_toughness` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "incarnum:azure_toughness" uses unregistered namespace "incarnum:" with zero consumers in src/. *(evidence: `azure_toughness.effectBundle.grantedTags = "incarnum:azure_toughness"`)* |
| `feats/blade_meditation` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "tob:blade_meditation:{target}" uses unregistered namespace "tob:" with zero consumers in src/. *(evidence: `blade_meditation.effectBundle.grantedTags = "tob:blade_meditation:{target}"`)* |
| `feats/bonus_essentia` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "incarnum:bonus_essentia" uses unregistered namespace "incarnum:" with zero consumers in src/. *(evidence: `bonus_essentia.effectBundle.grantedTags = "incarnum:bonus_essentia"`)* |
| `feats/cobalt_charge` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "combat:charge" uses unregistered namespace "combat:" with zero consumers in src/. *(evidence: `cobalt_charge.essentiaReceptacle.perPointModifiers[0].condition.effectTagsAny =`)* |
| `feats/cobalt_charge` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "incarnum:cobalt_charge" uses unregistered namespace "incarnum:" with zero consumers in src/. *(evidence: `cobalt_charge.effectBundle.grantedTags = "incarnum:cobalt_charge"`)* |
| `feats/cobalt_power` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "incarnum:cobalt_power" uses unregistered namespace "incarnum:" with zero consumers in src/. *(evidence: `cobalt_power.effectBundle.grantedTags = "incarnum:cobalt_power"`)* |
| `feats/cold_focus` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "damage_type:cold" uses unregistered namespace "damage_type:" with zero consumers in src/. *(evidence: `cold_focus.modifiers[0].condition.effectTagsAny = "damage_type:cold"`)* |
| `feats/deflect_arrows` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "deflect_ranged_once_per_round" has no consumer in src/rulesets/dnd35e/. *(evidence: `deflect_arrows.ruleOverrides.ruleKey = "deflect_ranged_once_per_round"`)* |
| `feats/devastating_critical` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "epic:devastating_critical:{target}" uses unregistered namespace "epic:" with zero consumers in src/. *(evidence: `devastating_critical.effectBundle.grantedTags = "epic:devastating_critical:{targ`)* |
| `feats/dire_charge` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "epic:dire_charge" uses unregistered namespace "epic:" with zero consumers in src/. *(evidence: `dire_charge.effectBundle.grantedTags = "epic:dire_charge"`)* |
| `feats/empower_spell_like_ability` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "empower_sla_3_per_day" has no consumer in src/rulesets/dnd35e/. *(evidence: `empower_spell_like_ability.ruleOverrides.ruleKey = "empower_sla_3_per_day"`)* |
| `feats/far_shot` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "far_shot_range_multiplier" has no consumer in src/rulesets/dnd35e/. *(evidence: `far_shot.ruleOverrides.ruleKey = "far_shot_range_multiplier"`)* |
| `feats/favored` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "organization:favored" uses unregistered namespace "organization:" with zero consumers in src/. *(evidence: `favored.effectBundle.grantedTags = "organization:favored"`)* |
| `feats/favored_of_the_companions` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "exalted:guardinal_patron" uses unregistered namespace "exalted:" with zero consumers in src/. *(evidence: `favored_of_the_companions.effectBundle.grantedTags = "exalted:guardinal_patron"`)* |
| `feats/flyby_attack` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "flyby_split_move_standard" has no consumer in src/rulesets/dnd35e/. *(evidence: `flyby_attack.ruleOverrides.ruleKey = "flyby_split_move_standard"`)* |
| `feats/good_karma` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "luck:good_karma" uses unregistered namespace "luck:" with zero consumers in src/. *(evidence: `good_karma.effectBundle.grantedTags = "luck:good_karma"`)* |
| `feats/greater_cold_focus` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "damage_type:cold" uses unregistered namespace "damage_type:" with zero consumers in src/. *(evidence: `greater_cold_focus.modifiers[0].condition.effectTagsAny = "damage_type:cold"`)* |
| `feats/healers_luck` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "luck:healers_luck" uses unregistered namespace "luck:" with zero consumers in src/. *(evidence: `healers_luck.effectBundle.grantedTags = "luck:healers_luck"`)* |
| `feats/hover` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "fly_hover_in_place" has no consumer in src/rulesets/dnd35e/. *(evidence: `hover.ruleOverrides.ruleKey = "fly_hover_in_place"`)* |
| `feats/improved_combat_reflexes` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "unlimited_aoo" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_combat_reflexes.effectBundle.ruleOverrides.ruleKey = "unlimited_aoo"`)* |
| `feats/improved_critical` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "double_weapon_threat_range" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_critical.ruleOverrides.ruleKey = "double_weapon_threat_range"`)* |
| `feats/improved_disarm` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "disarm_no_aoo" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_disarm.ruleOverrides.ruleKey = "disarm_no_aoo"`)* |
| `feats/improved_disarm` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "disarm_no_counter" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_disarm.ruleOverrides.ruleKey = "disarm_no_counter"`)* |
| `feats/improved_feint` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "feint_as_move_action" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_feint.ruleOverrides.ruleKey = "feint_as_move_action"`)* |
| `feats/improved_overrun` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "overrun_target_cannot_avoid" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_overrun.ruleOverrides.ruleKey = "overrun_target_cannot_avoid"`)* |
| `feats/improved_shield_bash` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "retain_shield_ac_on_bash" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_shield_bash.ruleOverrides.ruleKey = "retain_shield_ac_on_bash"`)* |
| `feats/improved_sunder` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "sunder_no_aoo" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_sunder.ruleOverrides.ruleKey = "sunder_no_aoo"`)* |
| `feats/improved_trip` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "trip_followup_melee_attack" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_trip.ruleOverrides.ruleKey = "trip_followup_melee_attack"`)* |
| `feats/improved_trip` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "trip_no_aoo" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_trip.ruleOverrides.ruleKey = "trip_no_aoo"`)* |
| `feats/improved_unarmed_strike` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "unarmed_strike_lethal" has no consumer in src/rulesets/dnd35e/. *(evidence: `improved_unarmed_strike.ruleOverrides.ruleKey = "unarmed_strike_lethal"`)* |
| `feats/ironheart_aura` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "tob:ironheart_aura" uses unregistered namespace "tob:" with zero consumers in src/. *(evidence: `ironheart_aura.effectBundle.grantedTags = "tob:ironheart_aura"`)* |
| `feats/knight_of_stars` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "exalted:eladrin_patron" uses unregistered namespace "exalted:" with zero consumers in src/. *(evidence: `knight_of_stars.effectBundle.grantedTags = "exalted:eladrin_patron"`)* |

</details>

#### Pure JSON Fixes (3)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `feats/communicator` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/communicator" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Grants spell-like abilities as a 1st-level caster: 1/day arcane mark and compreh`)* |
| `feats/gift_of_the_spider_queen` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/gift_of_the_spider_queen" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `As an immediate action, combine your racial drow spell-like abilities (darkness,`)* |
| `feats/greater_psionic_endowment` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/greater_psionic_endowment" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus when manifesting a power to add +2 to its save DC inst`)* |

### M244 — Feats Parity — Part 2: M–Z (66 findings)

#### Engine Primitive Gaps (33)

<details><summary>Show all 33 engine primitive gaps findings</summary>

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `feats/manyshot` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "manyshot_standard_volley" has no consumer in src/rulesets/dnd35e/. *(evidence: `manyshot.ruleOverrides.ruleKey = "manyshot_standard_volley"`)* |
| `feats/midnight_dodge` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "incarnum:midnight_dodge" uses unregistered namespace "incarnum:" with zero consumers in src/. *(evidence: `midnight_dodge.effectBundle.grantedTags = "incarnum:midnight_dodge"`)* |
| `feats/mounted_archery` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "mounted_archery_halve_penalty" has no consumer in src/rulesets/dnd35e/. *(evidence: `mounted_archery.ruleOverrides.ruleKey = "mounted_archery_halve_penalty"`)* |
| `feats/natural_spell` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "allow_casting_in_wild_shape" has no consumer in src/rulesets/dnd35e/. *(evidence: `natural_spell.effectBundle.ruleOverrides.ruleKey = "allow_casting_in_wild_shape"`)* |
| `feats/overwhelming_critical` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "epic:overwhelming_critical:{target}" uses unregistered namespace "epic:" with zero consumers in src/. *(evidence: `overwhelming_critical.effectBundle.grantedTags = "epic:overwhelming_critical:{ta`)* |
| `feats/protection_devotion` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "devotion:protection" uses unregistered namespace "devotion:" with zero consumers in src/. *(evidence: `protection_devotion.effectBundle.resourcePool.poolAction.effectTags = "devotion:`)* |
| `feats/quick_draw` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "draw_weapon_free_action" has no consumer in src/rulesets/dnd35e/. *(evidence: `quick_draw.ruleOverrides.ruleKey = "draw_weapon_free_action"`)* |
| `feats/quicken_spell_like_ability` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "quicken_sla_3_per_day" has no consumer in src/rulesets/dnd35e/. *(evidence: `quicken_spell_like_ability.ruleOverrides.ruleKey = "quicken_sla_3_per_day"`)* |
| `feats/rapid_reload` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "rapid_reload_crossbow" has no consumer in src/rulesets/dnd35e/. *(evidence: `rapid_reload.ruleOverrides.ruleKey = "rapid_reload_crossbow"`)* |
| `feats/rapid_shot` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "rapid_shot_extra_ranged_attack" has no consumer in src/rulesets/dnd35e/. *(evidence: `rapid_shot.ruleOverrides.ruleKey = "rapid_shot_extra_ranged_attack"`)* |
| `feats/resourceful_buyer` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "transaction:buy" uses unregistered namespace "transaction:" with zero consumers in src/. *(evidence: `resourceful_buyer.modifiers[0].condition.effectTagsAny = "transaction:buy"`)* |
| `feats/resourceful_buyer` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "transaction:lookup" uses unregistered namespace "transaction:" with zero consumers in src/. *(evidence: `resourceful_buyer.modifiers[0].condition.effectTagsAny = "transaction:lookup"`)* |
| `feats/ride_by_attack` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "ride_by_attack_charge" has no consumer in src/rulesets/dnd35e/. *(evidence: `ride_by_attack.ruleOverrides.ruleKey = "ride_by_attack_charge"`)* |
| `feats/run` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "run_speed_multiplier" has no consumer in src/rulesets/dnd35e/. *(evidence: `run.ruleOverrides.ruleKey = "run_speed_multiplier"`)* |
| `feats/shadow_heritage` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "lighting:darkness" uses unregistered namespace "lighting:" with zero consumers in src/. *(evidence: `shadow_heritage.modifiers[0].condition.selfTagsAny = "lighting:darkness"`)* |
| `feats/shadow_heritage` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "lighting:dim" uses unregistered namespace "lighting:" with zero consumers in src/. *(evidence: `shadow_heritage.modifiers[0].condition.selfTagsAny = "lighting:dim"`)* |
| `feats/shadowborn_warrior` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "lighting:darkness" uses unregistered namespace "lighting:" with zero consumers in src/. *(evidence: `shadowborn_warrior.modifiers[0].condition.selfTagsAny = "lighting:darkness"`)* |
| `feats/shadowborn_warrior` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "lighting:dim" uses unregistered namespace "lighting:" with zero consumers in src/. *(evidence: `shadowborn_warrior.modifiers[0].condition.selfTagsAny = "lighting:dim"`)* |
| `feats/shot_on_the_run` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "shot_on_the_run_split_move" has no consumer in src/rulesets/dnd35e/. *(evidence: `shot_on_the_run.ruleOverrides.ruleKey = "shot_on_the_run_split_move"`)* |
| `feats/snatch` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "snatch_improved_grab" has no consumer in src/rulesets/dnd35e/. *(evidence: `snatch.ruleOverrides.ruleKey = "snatch_improved_grab"`)* |
| `feats/snatch_arrows` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "snatch_deflected_arrow" has no consumer in src/rulesets/dnd35e/. *(evidence: `snatch_arrows.ruleOverrides.ruleKey = "snatch_deflected_arrow"`)* |
| `feats/spirited_charge` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "spirited_charge_multiplier" has no consumer in src/rulesets/dnd35e/. *(evidence: `spirited_charge.ruleOverrides.ruleKey = "spirited_charge_multiplier"`)* |
| `feats/spring_attack` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "spring_attack_split_move" has no consumer in src/rulesets/dnd35e/. *(evidence: `spring_attack.ruleOverrides.ruleKey = "spring_attack_split_move"`)* |
| `feats/stone_power` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "tob:stone_power" uses unregistered namespace "tob:" with zero consumers in src/. *(evidence: `stone_power.effectBundle.grantedTags = "tob:stone_power"`)* |
| `feats/stunning_fist` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "stunning_fist_attack" has no consumer in src/rulesets/dnd35e/. *(evidence: `stunning_fist.ruleOverrides.ruleKey = "stunning_fist_attack"`)* |
| `feats/tempting_fate` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "luck:tempting_fate" uses unregistered namespace "luck:" with zero consumers in src/. *(evidence: `tempting_fate.effectBundle.grantedTags = "luck:tempting_fate"`)* |
| `feats/tiger_blooded` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "tob:tiger_blooded" uses unregistered namespace "tob:" with zero consumers in src/. *(evidence: `tiger_blooded.effectBundle.grantedTags = "tob:tiger_blooded"`)* |
| `feats/trample` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "mounted_trample_overrun" has no consumer in src/rulesets/dnd35e/. *(evidence: `trample.ruleOverrides.ruleKey = "mounted_trample_overrun"`)* |
| `feats/unnerving_calm` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "tob:unnerving_calm" uses unregistered namespace "tob:" with zero consumers in src/. *(evidence: `unnerving_calm.effectBundle.grantedTags = "tob:unnerving_calm"`)* |
| `feats/veteran_knowledge` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "context:tactical_advantage" uses unregistered namespace "context:" with zero consumers in src/. *(evidence: `veteran_knowledge.modifiers[0].condition.effectTagsAny = "context:tactical_advan`)* |
| `feats/whirlwind_attack` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "whirlwind_full_attack" has no consumer in src/rulesets/dnd35e/. *(evidence: `whirlwind_attack.ruleOverrides.ruleKey = "whirlwind_full_attack"`)* |
| `feats/white_raven_defense` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "tob:white_raven_defense" uses unregistered namespace "tob:" with zero consumers in src/. *(evidence: `white_raven_defense.effectBundle.grantedTags = "tob:white_raven_defense"`)* |
| `feats/wingover` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "fly_wingover_turn" has no consumer in src/rulesets/dnd35e/. *(evidence: `wingover.ruleOverrides.ruleKey = "fly_wingover_turn"`)* |

</details>

#### Schema & Tag Alignment (5)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `feats/oaken_resilience` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:critical_hits" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:critical_hits" or immunities[]). *(evidence: `oaken_resilience.effectBundle.resourcePool.poolAction.grantedTags = "immunity:cr`)* |
| `feats/oaken_resilience` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:paralysis" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:paralysis" or immunities[]). *(evidence: `oaken_resilience.effectBundle.resourcePool.poolAction.grantedTags = "immunity:pa`)* |
| `feats/oaken_resilience` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:poison" uses non-canonical "immunity:" alias (canonical prefix is "immune:"; accepted only by affliction_immunity.ts). *(evidence: `oaken_resilience.effectBundle.resourcePool.poolAction.grantedTags = "immunity:po`)* |
| `feats/oaken_resilience` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:sleep" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:sleep" or immunities[]). *(evidence: `oaken_resilience.effectBundle.resourcePool.poolAction.grantedTags = "immunity:sl`)* |
| `feats/oaken_resilience` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:stun" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:stun" or immunities[]). *(evidence: `oaken_resilience.effectBundle.resourcePool.poolAction.grantedTags = "immunity:st`)* |

#### Pure JSON Fixes (28)

<details><summary>Show all 28 pure json fixes findings</summary>

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `feats/metamagic_song` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/metamagic_song" describes mechanics (negation_or_bypass) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Spend bardic music uses equal to a metamagic feat’s spell-level adjustment to ap`)* |
| `feats/psionic_endowment` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/psionic_endowment" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus when manifesting a power to add +1 to the power's save`)* |
| `feats/psionic_meditation` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/psionic_meditation" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `You can become psionically focused as a move action instead of a full-round acti`)* |
| `feats/psionic_weapon` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/psionic_weapon" describes mechanics (numeric_modifier, dice_expression, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus before making a melee attack to deal +2d6 extra damage`)* |
| `feats/psycarnum_blade` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/psycarnum_blade" describes mechanics (numeric_modifier, dice_expression, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Invest essentia into this feat to deal an extra +1d6 mind-affecting damage per i`)* |
| `feats/purify_spell_like_ability` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/purify_spell_like_ability" describes mechanics (numeric_modifier, usage_cadence, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Three times per day, purify a spell-like ability so it deals no damage to good c`)* |
| `feats/quell_the_profane` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/quell_the_profane" describes mechanics (numeric_modifier, dc_check, dice_expression, saving_throw) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Whenever you score a critical hit against an evil creature with a proficient mel`)* |
| `feats/quicken_legacy` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/quicken_legacy" describes mechanics (usage_cadence, action_economy) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Activate one chosen spell-like or command-activated legacy ability as a swift ac`)* |
| `feats/quicken_power` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/quicken_power" describes mechanics (numeric_modifier, action_economy) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus and pay +6 PP (cannot exceed Manifester Level) to mani`)* |
| `feats/quicken_turning` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/quicken_turning" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `You can turn or rebuke undead as a swift (free) action once per round instead of`)* |
| `feats/quickstaff` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/quickstaff" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `When wielding a quarterstaff and using Combat Expertise for at least a -2 penalt`)* |
| `feats/rapid_inspiration` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/rapid_inspiration" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `You may begin a bardic music performance as a swift action once per round instea`)* |
| `feats/requiem` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/requiem" describes mechanics (immunity) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Your bardic music affects undead creatures normally despite their immunity to mi`)* |
| `feats/resounding_blow` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/resounding_blow" describes mechanics (dc_check, saving_throw, combat_rule) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Whenever you score a critical hit with a proficient melee weapon, the target mus`)* |
| `feats/sapphire_fist` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/sapphire_fist" describes mechanics (bonus_or_penalty, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Invest essentia into this feat to gain an insight bonus to unarmed damage and St`)* |
| `feats/shape_soulmeld` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/shape_soulmeld" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Select any one soulmeld from the incarnate or totemist list. You can shape that`)* |
| `feats/shock_trooper` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/shock_trooper" describes mechanics (bonus_or_penalty, combat_maneuver) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Tactical feat granting Directed Bull Rush, Domino Rush, and Heedless Charge (red`)* |
| `feats/song_of_the_white_raven` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/song_of_the_white_raven" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `While in a White Raven stance, you can activate Bardic Music Inspire Courage as`)* |
| `feats/split_psionic_ray` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/split_psionic_ray" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus and pay +2 PP to split a psionic ray power into two be`)* |
| `feats/stygian_power` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/stygian_power" describes mechanics (numeric_modifier, immunity) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus and pay +2 PP to channel negative psionic resonance th`)* |
| `feats/sudden_empower` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/sudden_empower" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Once per day, apply Empower Spell to a spell without increasing its spell slot l`)* |
| `feats/sudden_enlarge` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/sudden_enlarge" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Once per day, apply Enlarge Spell to a spell without increasing its spell slot l`)* |
| `feats/sudden_maximize` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/sudden_maximize" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Once per day, apply Maximize Spell to a spell without increasing its spell slot`)* |
| `feats/sudden_widen` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/sudden_widen" describes mechanics (usage_cadence) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Once per day, apply Widen Spell to a spell without increasing its spell slot lev`)* |
| `feats/transdimensional_power` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/transdimensional_power" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus and pay +2 PP so your power affects incorporeal, ether`)* |
| `feats/twin_power` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/twin_power" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus and pay +6 PP to manifest a power twice simultaneously`)* |
| `feats/unconditional_power` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/unconditional_power" describes mechanics (numeric_modifier, condition_or_cure) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Expend your psionic focus and pay +8 PP to manifest a power even while dazed, st`)* |
| `feats/wanderers_diplomacy` | `prose-only` | `high` | `prose_only_entry` | Entry "feats/wanderers_diplomacy" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Grants three specialized tactical social actions: Canny Merchant (temporary +1 s`)* |

</details>

### M245 — Skills, Skill Tricks & Alternate Subsystems Parity (14 findings)

#### Engine Primitive Gaps (10)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `psionic_powers/adapt_body` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "breath:vacuum" uses unregistered namespace "breath:" with zero consumers in src/. *(evidence: `adapt_body.grantedTags = "breath:vacuum"`)* |
| `psionic_powers/adapt_body` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "breath:water" uses unregistered namespace "breath:" with zero consumers in src/. *(evidence: `adapt_body.grantedTags = "breath:water"`)* |
| `psionic_powers/adapt_body` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "environmental:adapted" uses unregistered namespace "environmental:" with zero consumers in src/. *(evidence: `adapt_body.grantedTags = "environmental:adapted"`)* |
| `skill_tricks/collector_of_stories` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "skill_trick:collector_of_stories" uses unregistered namespace "skill_trick:" with zero consumers in src/. *(evidence: `collector_of_stories.effectBundle.grantedTags = "skill_trick:collector_of_storie`)* |
| `skills/balance` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "retain_dex_to_ac_while_balancing" has no consumer in src/rulesets/dnd35e/. *(evidence: `balance.rankThresholdModifiers[0].ruleOverrides.ruleKey = "retain_dex_to_ac_whil`)* |
| `skills/knowledge_religion` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "skill_ranks_5plus:knowledge_religion" uses unregistered namespace "skill_ranks_5plus:" with zero consumers in src/. *(evidence: `knowledge_religion.rankThresholdModifiers[0].grantedTags = "skill_ranks_5plus:kn`)* |
| `vestiges/amon` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:darkvision:60" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `amon.grantedTags = "senses:darkvision:60"`)* |
| `vestiges/amon` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "vestige:amon" uses unregistered namespace "vestige:" with zero consumers in src/. *(evidence: `amon.grantedTags = "vestige:amon"`)* |
| `vestiges/naberius` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "vestige:naberius" uses unregistered namespace "vestige:" with zero consumers in src/. *(evidence: `naberius.grantedTags = "vestige:naberius"`)* |
| `vestiges/naberius` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "vestige:naberius_silver_tongue" uses unregistered namespace "vestige:" with zero consumers in src/. *(evidence: `naberius.grantedAbilities[0].effectBundle.grantedTags = "vestige:naberius_silver`)* |

#### Schema & Tag Alignment (2)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `psionic_powers/breathless` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:inhaled_poison" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:inhaled_poison" or immunities[]). *(evidence: `breathless.grantedTags = "immunity:inhaled_poison"`)* |
| `psionic_powers/breathless` | `tag-or-schema-mismatch` | `high` | `immunity_prefix_drift` | Tag "immunity:suffocation" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:suffocation" or immunities[]). *(evidence: `breathless.grantedTags = "immunity:suffocation"`)* |

#### Pure JSON Fixes (2)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `psionic_powers/brain_lock` | `prose-only` | `high` | `prose_only_entry` | Entry "psionic_powers/brain_lock" describes mechanics (negation_or_bypass) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Mentally paralyzes higher cognitive motor action, leaving the target unable to t`)* |
| `psionic_powers/microcosm` | `prose-only` | `high` | `prose_only_entry` | Entry "psionic_powers/microcosm" describes mechanics (saving_throw, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Traps a target with 100 or fewer hit points inside an inescapable solitary dream`)* |

### M246 — Spells (Conj/Necro/Univ), Conditions, Diseases & Poisons (19 findings)

#### Engine Primitive Gaps (19)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `conditions/calmed` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "can_attack" has no consumer in src/rulesets/dnd35e/. *(evidence: `calmed.ruleOverrides.ruleKey = "can_attack"`)* |
| `conditions/confused` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "confused_behavior" has no consumer in src/rulesets/dnd35e/. *(evidence: `confused.ruleOverrides.ruleKey = "confused_behavior"`)* |
| `conditions/dominated` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "mind_controlled" has no consumer in src/rulesets/dnd35e/. *(evidence: `dominated.ruleOverrides.ruleKey = "mind_controlled"`)* |
| `conditions/pinned` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "can_move" has no consumer in src/rulesets/dnd35e/. *(evidence: `pinned.ruleOverrides.ruleKey = "can_move"`)* |
| `conditions/slowed` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "staggered_to_single_action" has no consumer in src/rulesets/dnd35e/. *(evidence: `slowed.ruleOverrides.ruleKey = "staggered_to_single_action"`)* |
| `spells/airbubble` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "breath:water_pocket" uses unregistered namespace "breath:" with zero consumers in src/. *(evidence: `airbubble.effectUnits[0].effectBundle.grantedTags = "breath:water_pocket"`)* |
| `spells/astral_projection` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "planar:astral" uses unregistered namespace "planar:" with zero consumers in src/. *(evidence: `astral_projection.effectUnits[0].effectBundle.grantedTags = "planar:astral"`)* |
| `spells/astral_projection` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "astral_projection_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `astral_projection.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "astral_pr`)* |
| `spells/bestow_curse` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "curse:undispellable" uses unregistered namespace "curse:" with zero consumers in src/. *(evidence: `bestow_curse.effectUnits[0].effectBundle.grantedTags = "curse:undispellable"`)* |
| `spells/bleed` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "wound:bleed_con_1" uses unregistered namespace "wound:" with zero consumers in src/. *(evidence: `bleed.effectUnits[0].effectBundle.grantedTags = "wound:bleed_con_1"`)* |
| `spells/death_ward` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_death_effects" has no consumer in src/rulesets/dnd35e/. *(evidence: `death_ward.effectBundle.ruleOverrides.ruleKey = "immune_death_effects"`)* |
| `spells/death_ward` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_energy_drain" has no consumer in src/rulesets/dnd35e/. *(evidence: `death_ward.effectBundle.ruleOverrides.ruleKey = "immune_energy_drain"`)* |
| `spells/dimension_door` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "mobility:dimension_door" uses unregistered namespace "mobility:" with zero consumers in src/. *(evidence: `dimension_door.effectUnits[0].effectBundle.grantedTags = "mobility:dimension_doo`)* |
| `spells/dimension_door` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "dimension_door_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `dimension_door.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "dimension_do`)* |
| `spells/glitterdust` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "negate_invisibility_concealment" has no consumer in src/rulesets/dnd35e/. *(evidence: `glitterdust.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "negate_invisibi`)* |
| `spells/greater_teleport` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "mobility:greater_teleport" uses unregistered namespace "mobility:" with zero consumers in src/. *(evidence: `greater_teleport.effectUnits[0].effectBundle.grantedTags = "mobility:greater_tel`)* |
| `spells/greater_teleport` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "greater_teleport_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `greater_teleport.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "greater_te`)* |
| `spells/phase_door` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "phase_door_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `phase_door.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "phase_door_activ`)* |
| `spells/summon_monster_iii` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "subschool:summoning" uses unregistered namespace "subschool:" with zero consumers in src/. *(evidence: `summon_monster_iii.tags = "subschool:summoning"`)* |

### M247 — Spells — Abjuration & Divination (73 findings)

#### Engine Primitive Gaps (72)

<details><summary>Show all 72 engine primitive gaps findings</summary>

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `spells/analyze_dweomer` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "identify_magic_items_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `analyze_dweomer.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "identify_ma`)* |
| `spells/ancient_wisdom` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "dr:5/evil" uses unregistered namespace "dr:" with zero consumers in src/. *(evidence: `ancient_wisdom.effectUnits[0].effectBundle.grantedTags = "dr:5/evil"`)* |
| `spells/animal_spirit` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:low_light_vision" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `animal_spirit.effectUnits[0].effectBundle.grantedTags = "sense:low_light_vision"`)* |
| `spells/animal_spirit` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:scent" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `animal_spirit.effectUnits[0].effectBundle.grantedTags = "sense:scent"`)* |
| `spells/animal_spirit_mass` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:low_light_vision" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `animal_spirit_mass.effectUnits[0].effectBundle.grantedTags = "sense:low_light_vi`)* |
| `spells/animal_spirit_mass` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:scent" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `animal_spirit_mass.effectUnits[0].effectBundle.grantedTags = "sense:scent"`)* |
| `spells/arcane_sight_greater` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "negate_invisibility_concealment" has no consumer in src/rulesets/dnd35e/. *(evidence: `arcane_sight_greater.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "negate`)* |
| `spells/armor_of_darkness` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:darkvision_60" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `armor_of_darkness.effectUnits[0].effectBundle.grantedTags = "sense:darkvision_60`)* |
| `spells/aura_of_evasion` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "evasion:breath_weapons" uses unregistered namespace "evasion:" with zero consumers in src/. *(evidence: `aura_of_evasion.effectUnits[0].effectBundle.grantedTags = "evasion:breath_weapon`)* |
| `spells/body_ward` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:ability_damage_5" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `body_ward.effectUnits[0].effectBundle.grantedTags = "ward:ability_damage_5"`)* |
| `spells/clairaudience_clairvoyance` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:clairaudience_clairvoyance" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `clairaudience_clairvoyance.effectUnits[0].effectBundle.grantedTags = "senses:cla`)* |
| `spells/clairaudience_clairvoyance` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "remote_perception_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `clairaudience_clairvoyance.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "`)* |
| `spells/cloak_of_chaos` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:chaos" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `cloak_of_chaos.effectUnits[0].effectBundle.grantedTags = "ward:chaos"`)* |
| `spells/commune_with_nature` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:commune_with_nature" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `commune_with_nature.effectUnits[0].effectBundle.grantedTags = "senses:commune_wi`)* |
| `spells/commune_with_nature` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "wilderness_lore_revealed" has no consumer in src/rulesets/dnd35e/. *(evidence: `commune_with_nature.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "wildern`)* |
| `spells/detect_secret_doors` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:detect_secret_doors" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `detect_secret_doors.effectUnits[0].effectBundle.grantedTags = "senses:detect_sec`)* |
| `spells/detect_secret_doors` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "detect_secret_doors_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `detect_secret_doors.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "detect_`)* |
| `spells/detect_thoughts` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:detect_thoughts" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `detect_thoughts.effectUnits[0].effectBundle.grantedTags = "senses:detect_thought`)* |
| `spells/detect_thoughts` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "detect_thoughts_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `detect_thoughts.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "detect_thou`)* |
| `spells/detect_tighmaevril` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:detect_tighmaevril" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `detect_tighmaevril.effectUnits[0].effectBundle.grantedTags = "sense:detect_tighm`)* |
| `spells/discern_location` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:discern_location" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `discern_location.effectUnits[0].effectBundle.grantedTags = "senses:discern_locat`)* |
| `spells/discern_location` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "discern_location_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `discern_location.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "discern_lo`)* |
| `spells/divination` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "divination:omen" uses unregistered namespace "divination:" with zero consumers in src/. *(evidence: `divination.effectUnits[0].effectBundle.grantedTags = "divination:omen"`)* |
| `spells/divination` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "divination_omen_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `divination.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "divination_omen_`)* |
| `spells/endure_elements` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_environmental_heat_cold" has no consumer in src/rulesets/dnd35e/. *(evidence: `endure_elements.effectBundle.ruleOverrides.ruleKey = "immune_environmental_heat_`)* |
| `spells/entropic_shield` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "ranged_attack_miss_chance" has no consumer in src/rulesets/dnd35e/. *(evidence: `entropic_shield.effectBundle.ruleOverrides.ruleKey = "ranged_attack_miss_chance"`)* |
| `spells/find_the_path` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "navigation:find_the_path" uses unregistered namespace "navigation:" with zero consumers in src/. *(evidence: `find_the_path.effectUnits[0].effectBundle.grantedTags = "navigation:find_the_pat`)* |
| `spells/find_the_path` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "find_the_path_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `find_the_path.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "find_the_path`)* |
| `spells/foresight` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "never_flat_footed" has no consumer in src/rulesets/dnd35e/. *(evidence: `foresight.effectBundle.ruleOverrides.ruleKey = "never_flat_footed"`)* |
| `spells/holy_aura` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:good" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `holy_aura.effectBundle.grantedTags = "ward:good"`)* |
| `spells/identify` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:identify" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `identify.effectUnits[0].effectBundle.grantedTags = "senses:identify"`)* |
| `spells/identify` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "identify_magic_items_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `identify.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "identify_magic_ite`)* |
| `spells/legend_lore` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:legend_lore" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `legend_lore.effectUnits[0].effectBundle.grantedTags = "senses:legend_lore"`)* |
| `spells/legend_lore` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "legend_lore_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `legend_lore.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "legend_lore_act`)* |
| `spells/locate_object` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:locate_object" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `locate_object.effectUnits[0].effectBundle.grantedTags = "senses:locate_object"`)* |
| `spells/locate_object` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "locate_object_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `locate_object.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "locate_object`)* |
| `spells/magic_circle_against_chaos` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:anti_chaos" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `magic_circle_against_chaos.effectUnits[1].effectBundle.grantedTags = "ward:anti_`)* |
| `spells/magic_circle_against_chaos` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:magic_circle_against_chaos" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `magic_circle_against_chaos.effectUnits[1].effectBundle.grantedTags = "ward:magic`)* |
| `spells/magic_circle_against_chaos` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "block_summoned_bodily_contact_chaos" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_circle_against_chaos.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "`)* |
| `spells/magic_circle_against_chaos` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_mental_control_chaos" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_circle_against_chaos.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "`)* |
| `spells/magic_circle_against_evil` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:anti_evil" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `magic_circle_against_evil.effectUnits[1].effectBundle.grantedTags = "ward:anti_e`)* |
| `spells/magic_circle_against_evil` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:magic_circle_against_evil" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `magic_circle_against_evil.effectUnits[1].effectBundle.grantedTags = "ward:magic_`)* |
| `spells/magic_circle_against_evil` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "block_summoned_bodily_contact_evil" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_circle_against_evil.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "b`)* |
| `spells/magic_circle_against_evil` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_mental_control_evil" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_circle_against_evil.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "i`)* |
| `spells/magic_circle_against_good` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:anti_good" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `magic_circle_against_good.effectUnits[1].effectBundle.grantedTags = "ward:anti_g`)* |
| `spells/magic_circle_against_good` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:magic_circle_against_good" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `magic_circle_against_good.effectUnits[1].effectBundle.grantedTags = "ward:magic_`)* |
| `spells/magic_circle_against_good` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "block_summoned_bodily_contact_good" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_circle_against_good.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "b`)* |
| `spells/magic_circle_against_good` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_mental_control_good" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_circle_against_good.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "i`)* |
| `spells/magic_circle_against_law` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:anti_law" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `magic_circle_against_law.effectUnits[1].effectBundle.grantedTags = "ward:anti_la`)* |
| `spells/magic_circle_against_law` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:magic_circle_against_law" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `magic_circle_against_law.effectUnits[1].effectBundle.grantedTags = "ward:magic_c`)* |
| `spells/magic_circle_against_law` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "block_summoned_bodily_contact_law" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_circle_against_law.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "bl`)* |
| `spells/magic_circle_against_law` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_mental_control_law" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_circle_against_law.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "im`)* |
| `spells/mind_blank` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_mind_affecting" has no consumer in src/rulesets/dnd35e/. *(evidence: `mind_blank.effectBundle.ruleOverrides.ruleKey = "immune_mind_affecting"`)* |
| `spells/mind_blank` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_scrying" has no consumer in src/rulesets/dnd35e/. *(evidence: `mind_blank.effectBundle.ruleOverrides.ruleKey = "immune_scrying"`)* |
| `spells/nondetection` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_scrying" has no consumer in src/rulesets/dnd35e/. *(evidence: `nondetection.effectBundle.ruleOverrides.ruleKey = "immune_scrying"`)* |
| `spells/prismatic_sphere` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:prismatic" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `prismatic_sphere.effectBundle.grantedTags = "ward:prismatic"`)* |
| `spells/protection_from_chaos` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:protection_from_chaos" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `protection_from_chaos.effectBundle.grantedTags = "ward:protection_from_chaos"`)* |
| `spells/protection_from_energy` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "absorb_energy_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `protection_from_energy.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "abso`)* |
| `spells/protection_from_evil` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:protection_from_evil" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `protection_from_evil.effectBundle.grantedTags = "ward:protection_from_evil"`)* |
| `spells/protection_from_evil` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "block_summoned_bodily_contact_evil" has no consumer in src/rulesets/dnd35e/. *(evidence: `protection_from_evil.effectBundle.ruleOverrides.ruleKey = "block_summoned_bodily`)* |
| `spells/protection_from_evil` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_mental_control_evil" has no consumer in src/rulesets/dnd35e/. *(evidence: `protection_from_evil.effectBundle.ruleOverrides.ruleKey = "immune_mental_control`)* |
| `spells/protection_from_good` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:protection_from_good" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `protection_from_good.effectBundle.grantedTags = "ward:protection_from_good"`)* |
| `spells/protection_from_law` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:protection_from_law" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `protection_from_law.effectBundle.grantedTags = "ward:protection_from_law"`)* |
| `spells/read_magic` | `tag-or-schema-mismatch` | `high` | `dead_senses_tag` | Sense tag "senses:read_magic" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer). *(evidence: `read_magic.effectUnits[0].effectBundle.grantedTags = "senses:read_magic"`)* |
| `spells/read_magic` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "read_magic_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `read_magic.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "read_magic_activ`)* |
| `spells/sanctuary` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "sanctuary_ward_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `sanctuary.effectBundle.ruleOverrides.ruleKey = "sanctuary_ward_active"`)* |
| `spells/see_invisibility` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "see_invisibility_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `see_invisibility.effectBundle.ruleOverrides.ruleKey = "see_invisibility_active"`)* |
| `spells/shield` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "immune_magic_missile" has no consumer in src/rulesets/dnd35e/. *(evidence: `shield.effectBundle.ruleOverrides.ruleKey = "immune_magic_missile"`)* |
| `spells/shield_of_law` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:law" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `shield_of_law.effectBundle.grantedTags = "ward:law"`)* |
| `spells/shield_other` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "split_damage_with_caster" has no consumer in src/rulesets/dnd35e/. *(evidence: `shield_other.effectBundle.ruleOverrides.ruleKey = "split_damage_with_caster"`)* |
| `spells/stoneskin` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "dr:10/adamantine" uses unregistered namespace "dr:" with zero consumers in src/. *(evidence: `stoneskin.effectBundle.grantedTags = "dr:10/adamantine"`)* |
| `spells/true_strike` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "ignore_concealment" has no consumer in src/rulesets/dnd35e/. *(evidence: `true_strike.effectBundle.ruleOverrides.ruleKey = "ignore_concealment"`)* |

</details>

#### Pure JSON Fixes (1)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `spells/remove_curse` | `missing-reference` | `high` | `unknown_cured_condition` | Spell "remove_curse" curesConditions references unknown condition/status "cursed". |

### M248 — Spells — Evocation, Enchantment & Illusion (19 findings)

#### Engine Primitive Gaps (19)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `spells/blessing_of_the_righteous` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "bonus_damage:1d6:positive" uses unregistered namespace "bonus_damage:" with zero consumers in src/. *(evidence: `blessing_of_the_righteous.effectUnits[0].effectBundle.grantedTags = "bonus_damag`)* |
| `spells/bloodbriars` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "hazard:movement_thorns" uses unregistered namespace "hazard:" with zero consumers in src/. *(evidence: `bloodbriars.effectUnits[1].effectBundle.grantedTags = "hazard:movement_thorns"`)* |
| `spells/blur` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "concealment:20" uses unregistered namespace "concealment:" with zero consumers in src/. *(evidence: `blur.effectBundle.grantedTags = "concealment:20"`)* |
| `spells/displacement` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "concealment:50" uses unregistered namespace "concealment:" with zero consumers in src/. *(evidence: `displacement.effectBundle.grantedTags = "concealment:50"`)* |
| `spells/faerie_fire` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "negate_invisibility_concealment" has no consumer in src/rulesets/dnd35e/. *(evidence: `faerie_fire.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "negate_invisibi`)* |
| `spells/false_vision` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:false_vision" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `false_vision.effectUnits[0].effectBundle.grantedTags = "ward:false_vision"`)* |
| `spells/false_vision` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "anti_scrying_false_vision" has no consumer in src/rulesets/dnd35e/. *(evidence: `false_vision.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "anti_scrying_f`)* |
| `spells/fire_shield` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "retaliatory_damage_dice" has no consumer in src/rulesets/dnd35e/. *(evidence: `fire_shield.effectBundle.ruleOverrides.ruleKey = "retaliatory_damage_dice"`)* |
| `spells/greater_invisibility` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "invisibility_persists_on_attack" has no consumer in src/rulesets/dnd35e/. *(evidence: `greater_invisibility.effectBundle.ruleOverrides.ruleKey = "invisibility_persists`)* |
| `spells/greater_invisibility` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "is_invisible" has no consumer in src/rulesets/dnd35e/. *(evidence: `greater_invisibility.effectBundle.ruleOverrides.ruleKey = "is_invisible"`)* |
| `spells/imbue_with_spell_ability` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "imbued_spell_ability_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `imbue_with_spell_ability.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "im`)* |
| `spells/invisibility` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "concealment:total" uses unregistered namespace "concealment:" with zero consumers in src/. *(evidence: `invisibility.effectBundle.grantedTags = "concealment:total"`)* |
| `spells/invisibility` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "invisible" has no consumer in src/rulesets/dnd35e/. *(evidence: `invisibility.effectBundle.ruleOverrides.ruleKey = "invisible"`)* |
| `spells/magic_aura` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "aura_masking_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `magic_aura.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "aura_masking_act`)* |
| `spells/mirror_image` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "mirror_image_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `mirror_image.effectBundle.ruleOverrides.ruleKey = "mirror_image_active"`)* |
| `spells/righteous_wrath_of_the_faithful` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "effect_group:haste_extra_attack" uses unregistered namespace "effect_group:" with zero consumers in src/. *(evidence: `righteous_wrath_of_the_faithful.effectUnits[0].effectBundle.grantedTags = "effec`)* |
| `spells/screen` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ward:screen" uses unregistered namespace "ward:" with zero consumers in src/. *(evidence: `screen.effectUnits[1].effectBundle.grantedTags = "ward:screen"`)* |
| `spells/screen` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "screen_illusion_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `screen.effectUnits[1].effectBundle.ruleOverrides.ruleKey = "screen_illusion_acti`)* |
| `spells/searing_light` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "vulnerability:light" uses unregistered namespace "vulnerability:" with zero consumers in src/. *(evidence: `searing_light.effectUnits[1].condition.targetTagsNone = "vulnerability:light"`)* |

### M249 — Spells — Transmutation (19 findings)

#### Engine Primitive Gaps (17)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `spells/air_breathing` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "breath:air" uses unregistered namespace "breath:" with zero consumers in src/. *(evidence: `air_breathing.effectUnits[0].effectBundle.grantedTags = "breath:air"`)* |
| `spells/animate_city` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "settlement:min_category:small_city" uses unregistered namespace "settlement:" with zero consumers in src/. *(evidence: `animate_city.castCondition.selfTagsAll = "settlement:min_category:small_city"`)* |
| `spells/anvil_of_the_kami` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crafting:spell_substitute_5" uses unregistered namespace "crafting:" with zero consumers in src/. *(evidence: `anvil_of_the_kami.effectUnits[0].effectBundle.grantedTags = "crafting:spell_subs`)* |
| `spells/aspect_of_the_deity` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:darkvision_60" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `aspect_of_the_deity.effectUnits[0].effectBundle.grantedTags = "sense:darkvision_`)* |
| `spells/battletide` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "effect_group:haste_extra_attack" uses unregistered namespace "effect_group:" with zero consumers in src/. *(evidence: `battletide.effectUnits[1].effectBundle.grantedTags = "effect_group:haste_extra_a`)* |
| `spells/blade_tempest_invocation` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "buff:coordinated_host" uses unregistered namespace "buff:" with zero consumers in src/. *(evidence: `blade_tempest_invocation.effectUnits[2].effectBundle.grantedTags = "buff:coordin`)* |
| `spells/blade_tempest_invocation` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "debuff:hindered_malice" uses unregistered namespace "debuff:" with zero consumers in src/. *(evidence: `blade_tempest_invocation.effectUnits[1].effectBundle.grantedTags = "debuff:hinde`)* |
| `spells/blade_tempest_invocation` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "sense:darkvision_60ft" uses unregistered namespace "sense:" with zero consumers in src/. *(evidence: `blade_tempest_invocation.effectUnits[2].effectBundle.grantedTags = "sense:darkvi`)* |
| `spells/blink` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "concealment:50" uses unregistered namespace "concealment:" with zero consumers in src/. *(evidence: `blink.effectBundle.grantedTags = "concealment:50"`)* |
| `spells/blink` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "blink_ethereal_active" has no consumer in src/rulesets/dnd35e/. *(evidence: `blink.effectBundle.ruleOverrides.ruleKey = "blink_ethereal_active"`)* |
| `spells/gaseous_form` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "dr:10/magic" uses unregistered namespace "dr:" with zero consumers in src/. *(evidence: `gaseous_form.effectBundle.grantedTags = "dr:10/magic"`)* |
| `spells/haste` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "effect_group:haste_extra_attack" uses unregistered namespace "effect_group:" with zero consumers in src/. *(evidence: `haste.effectUnits[0].effectBundle.grantedTags = "effect_group:haste_extra_attack`)* |
| `spells/iron_body` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "dr:15/adamantine" uses unregistered namespace "dr:" with zero consumers in src/. *(evidence: `iron_body.effectBundle.grantedTags = "dr:15/adamantine"`)* |
| `spells/keen_edge` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "keen_threat_doubled" has no consumer in src/rulesets/dnd35e/. *(evidence: `keen_edge.effectBundle.ruleOverrides.ruleKey = "keen_threat_doubled"`)* |
| `spells/mage_hand` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "telekinetic_object_manipulation" has no consumer in src/rulesets/dnd35e/. *(evidence: `mage_hand.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "telekinetic_objec`)* |
| `spells/shillelagh` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "shillelagh_2d6_damage" has no consumer in src/rulesets/dnd35e/. *(evidence: `shillelagh.effectBundle.ruleOverrides.ruleKey = "shillelagh_2d6_damage"`)* |
| `spells/slow` | `tag-or-schema-mismatch` | `high` | `unknown_rule_key` | RuleOverride ruleKey "staggered_to_single_action" has no consumer in src/rulesets/dnd35e/. *(evidence: `slow.effectUnits[0].effectBundle.ruleOverrides.ruleKey = "staggered_to_single_ac`)* |

#### Schema & Tag Alignment (2)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `spells/iron_body` | `tag-or-schema-mismatch` | `medium` | `unrecognized_immunity_token` | Immunity token "blindness" in immunities[] has no canonical key or literal consumer in src/. *(evidence: `iron_body.effectBundle.immunities = "blindness"`)* |
| `spells/iron_body` | `tag-or-schema-mismatch` | `medium` | `unrecognized_immunity_token` | Immunity token "deafness" in immunities[] has no canonical key or literal consumer in src/. *(evidence: `iron_body.effectBundle.immunities = "deafness"`)* |

### M250 — Items, Item Enhancements & Crafting Rules (60 findings)

#### Engine Primitive Gaps (33)

<details><summary>Show all 33 engine primitive gaps findings</summary>

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `item_enhancements.json/brilliant_energy` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light_source:20ft" uses unregistered namespace "light_source:" with zero consumers in src/. *(evidence: `brilliant_energy.effectBundle.grantedTags = "light_source:20ft"`)* |
| `items/arrows_20` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ammo:arrow" uses unregistered namespace "ammo:" with zero consumers in src/. *(evidence: `arrows_20.tags = "ammo:arrow"`)* |
| `items/belt_of_dwarvenkind` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "context:stonework" uses unregistered namespace "context:" with zero consumers in src/. *(evidence: `belt_of_dwarvenkind.effectBundle.modifiers[20].condition.effectTagsAny = "contex`)* |
| `items/bullseye_lantern` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light_radius_ft:60" uses unregistered namespace "light_radius_ft:" with zero consumers in src/. *(evidence: `bullseye_lantern.tags = "light_radius_ft:60"`)* |
| `items/candle` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light_radius_ft:5" uses unregistered namespace "light_radius_ft:" with zero consumers in src/. *(evidence: `candle.tags = "light_radius_ft:5"`)* |
| `items/common_lamp` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light_radius_ft:15" uses unregistered namespace "light_radius_ft:" with zero consumers in src/. *(evidence: `common_lamp.tags = "light_radius_ft:15"`)* |
| `items/crossbow_bolts_10` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ammo:bolt" uses unregistered namespace "ammo:" with zero consumers in src/. *(evidence: `crossbow_bolts_10.tags = "ammo:bolt"`)* |
| `items/crystal_of_return_greater` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:call_30ft" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_greater.effectBundle.grantedTags = "crystal:call_30ft"`)* |
| `items/crystal_of_return_greater` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:greater" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_greater.tags = "crystal:greater"`)* |
| `items/crystal_of_return_greater` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:quick_draw" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_greater.effectBundle.grantedTags = "crystal:quick_draw"`)* |
| `items/crystal_of_return_greater` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:returning" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_greater.effectBundle.grantedTags = "crystal:returning"`)* |
| `items/crystal_of_return_least` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:least" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_least.tags = "crystal:least"`)* |
| `items/crystal_of_return_least` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:quick_draw" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_least.effectBundle.grantedTags = "crystal:quick_draw"`)* |
| `items/crystal_of_return_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:call_30ft" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_lesser.effectBundle.grantedTags = "crystal:call_30ft"`)* |
| `items/crystal_of_return_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:lesser" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_lesser.tags = "crystal:lesser"`)* |
| `items/crystal_of_return_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "crystal:quick_draw" uses unregistered namespace "crystal:" with zero consumers in src/. *(evidence: `crystal_of_return_lesser.effectBundle.grantedTags = "crystal:quick_draw"`)* |
| `items/everburning_torch` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light_radius_ft:20" uses unregistered namespace "light_radius_ft:" with zero consumers in src/. *(evidence: `everburning_torch.tags = "light_radius_ft:20"`)* |
| `items/expandable_pole` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "probe_reach:11ft" uses unregistered namespace "probe_reach:" with zero consumers in src/. *(evidence: `expandable_pole.tags = "probe_reach:11ft"`)* |
| `items/glyph_seal` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "max_spell_level:2" uses unregistered namespace "max_spell_level:" with zero consumers in src/. *(evidence: `glyph_seal.tags = "max_spell_level:2"`)* |
| `items/glyph_seal_greater` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "max_spell_level:5" uses unregistered namespace "max_spell_level:" with zero consumers in src/. *(evidence: `glyph_seal_greater.tags = "max_spell_level:5"`)* |
| `items/hooded_lantern` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light_radius_ft:30" uses unregistered namespace "light_radius_ft:" with zero consumers in src/. *(evidence: `hooded_lantern.tags = "light_radius_ft:30"`)* |
| `items/lens_of_detection` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "context:tracking" uses unregistered namespace "context:" with zero consumers in src/. *(evidence: `lens_of_detection.effectBundle.modifiers[1].condition.effectTagsAny = "context:t`)* |
| `items/reliquary_holy_symbol` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "skill_ranks_5plus:knowledge_religion" uses unregistered namespace "skill_ranks_5plus:" with zero consumers in src/. *(evidence: `reliquary_holy_symbol.conditionalPoolBonuses[0].condition.selfTagsAll = "skill_r`)* |
| `items/rod_of_metamagic_empower_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "metamagic_rod:empower" uses unregistered namespace "metamagic_rod:" with zero consumers in src/. *(evidence: `rod_of_metamagic_empower_lesser.tags = "metamagic_rod:empower"`)* |
| `items/rod_of_metamagic_enlarge_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "metamagic_rod:enlarge" uses unregistered namespace "metamagic_rod:" with zero consumers in src/. *(evidence: `rod_of_metamagic_enlarge_lesser.tags = "metamagic_rod:enlarge"`)* |
| `items/rod_of_metamagic_extend_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "metamagic_rod:extend" uses unregistered namespace "metamagic_rod:" with zero consumers in src/. *(evidence: `rod_of_metamagic_extend_lesser.tags = "metamagic_rod:extend"`)* |
| `items/rod_of_metamagic_maximize_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "metamagic_rod:maximize" uses unregistered namespace "metamagic_rod:" with zero consumers in src/. *(evidence: `rod_of_metamagic_maximize_lesser.tags = "metamagic_rod:maximize"`)* |
| `items/rod_of_metamagic_quicken_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "metamagic_rod:quicken" uses unregistered namespace "metamagic_rod:" with zero consumers in src/. *(evidence: `rod_of_metamagic_quicken_lesser.tags = "metamagic_rod:quicken"`)* |
| `items/rod_of_metamagic_silent_lesser` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "metamagic_rod:silent" uses unregistered namespace "metamagic_rod:" with zero consumers in src/. *(evidence: `rod_of_metamagic_silent_lesser.tags = "metamagic_rod:silent"`)* |
| `items/shapesand` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "wis_dc:16" uses unregistered namespace "wis_dc:" with zero consumers in src/. *(evidence: `shapesand.tags = "wis_dc:16"`)* |
| `items/sling_bullets_10` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "ammo:sling_bullet" uses unregistered namespace "ammo:" with zero consumers in src/. *(evidence: `sling_bullets_10.tags = "ammo:sling_bullet"`)* |
| `items/sunrod` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light_radius_ft:30" uses unregistered namespace "light_radius_ft:" with zero consumers in src/. *(evidence: `sunrod.tags = "light_radius_ft:30"`)* |
| `items/torch` | `tag-or-schema-mismatch` | `high` | `dead_tag_no_src_consumer` | Prefixed tag "light_radius_ft:20" uses unregistered namespace "light_radius_ft:" with zero consumers in src/. *(evidence: `torch.tags = "light_radius_ft:20"`)* |

</details>

#### Pure JSON Fixes (24)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `item_enhancements.json/bane` | `prose-only` | `high` | `prose_only_item_enhancement` | Item enhancement "bane" describes mechanics (numeric_modifier, dice_expression, bonus_or_penalty, healing_or_damage) without structured backing. *(evidence: `A bane weapon excels at attacking one type or subtype of creature. Against its d`)* |
| `item_enhancements.json/blurring` | `prose-only` | `high` | `prose_only_item_enhancement` | Item enhancement "blurring" describes mechanics (usage_cadence, combat_rule) without structured backing. *(evidence: `Three times per day on swift command, cloak wearer in illusory concealment (20%`)* |
| `item_enhancements.json/greater_blurring` | `prose-only` | `high` | `prose_only_item_enhancement` | Item enhancement "greater_blurring" describes mechanics (combat_rule) without structured backing. *(evidence: `Upgrades Blurring armor to unlimited swift-action concealment lasting 10 minutes`)* |
| `item_enhancements.json/spell_resistance_13` | `prose-only` | `high` | `prose_only_item_enhancement` | Item enhancement "spell_resistance_13" describes mechanics (resistance) without structured backing. *(evidence: `This property grants the armor or shield wearer spell resistance 13 while worn (`)* |
| `item_enhancements.json/spell_resistance_15` | `prose-only` | `high` | `prose_only_item_enhancement` | Item enhancement "spell_resistance_15" describes mechanics (resistance) without structured backing. *(evidence: `This property grants the armor or shield wearer spell resistance 15 while worn (`)* |
| `item_enhancements.json/spell_resistance_17` | `prose-only` | `high` | `prose_only_item_enhancement` | Item enhancement "spell_resistance_17" describes mechanics (resistance) without structured backing. *(evidence: `This property grants the armor or shield wearer spell resistance 17 while worn (`)* |
| `item_enhancements.json/spell_resistance_19` | `prose-only` | `high` | `prose_only_item_enhancement` | Item enhancement "spell_resistance_19" describes mechanics (resistance) without structured backing. *(evidence: `This property grants the armor or shield wearer spell resistance 19 while worn (`)* |
| `item_enhancements.json/throwing` | `prose-only` | `high` | `prose_only_item_enhancement` | Item enhancement "throwing" describes mechanics (speed_or_range) without structured backing. *(evidence: `A melee weapon crafted with this ability gains a range increment of 10 feet and`)* |
| `items/acid_flask` | `prose-only` | `high` | `prose_only_entry` | Entry "items/acid_flask" describes mechanics (dice_expression, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Splash weapon (10-ft. range increment) dealing 1d6 acid damage on a direct hit a`)* |
| `items/alchemists_fire` | `prose-only` | `high` | `prose_only_entry` | Entry "items/alchemists_fire" describes mechanics (dice_expression, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Splash weapon dealing 1d6 fire damage on a direct hit (plus 1d6 next round) and`)* |
| `items/artisan_tools` | `prose-only` | `high` | `prose_only_entry` | Entry "items/artisan_tools" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Standard tools needed to pursue Craft checks without the -2 improvised tool pena`)* |
| `items/cold_weather_outfit` | `prose-only` | `high` | `prose_only_entry` | Entry "items/cold_weather_outfit" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `A wool coat, linen shirt, wool cap, heavy cloak, thick pants, and boots (+5 circ`)* |
| `items/crowbar` | `prose-only` | `high` | `prose_only_entry` | Entry "items/crowbar" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `An iron bar for levering chests and doors open (+2 circumstance bonus on Strengt`)* |
| `items/expandable_pole` | `prose-only` | `high` | `prose_only_entry` | Entry "items/expandable_pole" describes mechanics (action_economy, speed_or_range) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Telescoping wooden-and-iron pole extending from 1 ft. to 11 ft. as a Move action`)* |
| `items/flour_pouch` | `prose-only` | `high` | `prose_only_entry` | Entry "items/flour_pouch" describes mechanics (combat_rule) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Loosely tied satchel of white flour used as a splash weapon to coat invisible fo`)* |
| `items/hempen_rope` | `prose-only` | `high` | `prose_only_entry` | Entry "items/hempen_rope" describes mechanics (dc_check, healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `A 50-foot coil of sturdy hemp rope (2 hp, burst DC 23 Strength check).`)* |
| `items/ladder_10ft` | `prose-only` | `high` | `prose_only_entry` | Entry "items/ladder_10ft" describes mechanics (speed_or_range) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `A straight, simple wooden ladder (10 feet long) that can bridge a 5-foot pit or`)* |
| `items/manacles` | `prose-only` | `high` | `prose_only_entry` | Entry "items/manacles" describes mechanics (dc_check) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Heavy iron restraints that can bind a Medium creature (Escape Artist DC 30, Brea`)* |
| `items/nightstick` | `prose-only` | `high` | `prose_only_entry` | Entry "items/nightstick" describes mechanics (numeric_modifier) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Black rod carved of darkwood/obsidian granting any possessor with Turn or Rebuke`)* |
| `items/portable_ram` | `prose-only` | `high` | `prose_only_entry` | Entry "items/portable_ram" describes mechanics (numeric_modifier, bonus_or_penalty) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `An iron-shod wooden beam granting a +2 circumstance bonus on Strength checks to`)* |
| `items/shapesand` | `prose-only` | `high` | `prose_only_entry` | Entry "items/shapesand" describes mechanics (dc_check) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Psychoreactive sand reshaped via a DC 16 Wisdom check into any non-magical tool`)* |
| `items/thunderstone` | `prose-only` | `high` | `prose_only_entry` | Entry "items/thunderstone" describes mechanics (dc_check) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `Thrown alchemical stone (20-ft. range increment) that erupts with a deafening so`)* |
| `items/tindertwig` | `prose-only` | `high` | `prose_only_entry` | Entry "items/tindertwig" describes mechanics (action_economy) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `An alchemically tipped wooden stick that ignites instantly when struck (lights a`)* |
| `items/wand_of_cure_light_wounds` | `prose-only` | `high` | `prose_only_entry` | Entry "items/wand_of_cure_light_wounds" describes mechanics (healing_or_damage) with no backing modifiers, ruleOverrides, tags, or profiles. *(evidence: `A slender ivory wand inscribed with healing prayers (CL 1st, Cure Light Wounds).`)* |

#### Manual Review / ID-Wired Verification (3)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `items/flint_and_steel` | `prose-only` | `likely-id-wired-in-ts` | `entry_id_wired_no_json` | Entry "items/flint_and_steel" has no JSON mechanical fields, though "flint_and_steel" appears in src/ (verify wiring). *(evidence: `Striking steel and flint together creates sparks to light a torch or campfire (f`)* |
| `items/marbles` | `prose-only` | `likely-id-wired-in-ts` | `entry_id_wired_no_json` | Entry "items/marbles" has no JSON mechanical fields, though "marbles" appears in src/ (verify wiring). *(evidence: `Glass spheres covering a 5-ft. square; creatures moving through must pass a DC 1`)* |
| `items/thieves_tools` | `prose-only` | `likely-id-wired-in-ts` | `entry_id_wired_no_json` | Entry "items/thieves_tools" has no JSON mechanical fields, though "thieves_tools" appears in src/ (verify wiring). *(evidence: `Skeleton keys, picks, pries, and clamps required for Disable Device and Open Loc`)* |

### M251 — Ruleset Status/Effects & All 5 Campaigns Alignment (1 findings)

#### Pure JSON Fixes (1)

| Entry | Classification | Confidence | Code | Details |
| --- | --- | --- | --- | --- |
| `status.json/limping` | `prose-only` | `high` | `prose_only_status` | Status "limping" describes mechanics (dc_check, healing_or_damage) with no statModifiers/saveModifiers/customStatModifiers/flags/perTurnDamage. *(evidence: `Foot wound reduces movement speed until treated with a DC 15 Heal check or 8-hou`)* |

## 5. Cross-Campaign Drift Diff (All 5 Campaigns — M251)

### Campaign Inventory

| Campaign | `rulesetId` | Top-Level JSON Files | Has `conditions/` Dir |
| --- | --- | ---: | --- |
| `default` | `classic` | 48 | no |
| `dnd35e-crypt` | `dnd35e` | 37 | no |
| `megacampaign` | `classic` | 31 | no |
| `realms-of-shroudgarde` | `dnd35e` | 45 | no |
| `shroudgarde` | `classic` | 46 | no |

### Tier A — Rule-Bearing Shadow-Copy Mechanical Drift (21)

_Compares mechanical fields (ignoring cosmetic `fg`/`bg`/`spriteId`/`description`/`message`) across campaigns sharing the same `rulesetId`, plus `dnd35e` campaign shadow copies vs. `public/data/rulesets/dnd35e/{status,effects}.json`._

| Ruleset Group | File | Entry | Code | Summary |
| --- | --- | --- | --- | --- |
| `classic` | `fields.json` | `smoke` | `shared_entry_mechanical_drift` | fields.json[smoke] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: tags |
| `classic` | `items.json` | `apple` | `shared_entry_mechanical_drift` | items.json[apple] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: baseValue |
| `classic` | `items.json` | `bones` | `shared_entry_mechanical_drift` | items.json[bones] differs mechanically across classic campaigns (default vs megacampaign) on: tags |
| `classic` | `items.json` | `food_ration` | `shared_entry_mechanical_drift` | items.json[food_ration] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: baseValue |
| `classic` | `items.json` | `hay_bale` | `shared_entry_mechanical_drift` | items.json[hay_bale] differs mechanically across classic campaigns (default vs shroudgarde) on: tags |
| `classic` | `items.json` | `health_potion` | `shared_entry_mechanical_drift` | items.json[health_potion] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: baseValue |
| `classic` | `items.json` | `potion_haste` | `shared_entry_mechanical_drift` | items.json[potion_haste] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: baseValue |
| `classic` | `items.json` | `scroll_identify` | `shared_entry_mechanical_drift` | items.json[scroll_identify] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: baseValue |
| `classic` | `items.json` | `short_sword` | `shared_entry_mechanical_drift` | items.json[short_sword] differs mechanically across classic campaigns (default vs megacampaign) on: baseValue, equippable, tags, weight |
| `classic` | `items.json` | `wand_of_fire` | `shared_entry_mechanical_drift` | items.json[wand_of_fire] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: baseValue, zappable |
| `classic` | `items.json` | `wand_of_lightning` | `shared_entry_mechanical_drift` | items.json[wand_of_lightning] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: baseValue, zappable |
| `classic` | `rules.json` | _(file)_ | `rule_config_drift` | rules.json diverges across classic campaigns (default, megacampaign, shroudgarde) on keys: blueprints, cadence, calendarFestivals, corpse, craftingRecipes, lifeSim, macroWorld, map |
| `classic` | `status.json` | `poison` | `shared_entry_mechanical_drift` | status.json[poison] differs mechanically across classic campaigns (default vs megacampaign vs shroudgarde) on: resistedByStatusIds, secondaryDamage, secondarySaveDc, secondaryTriggerAfterTurns, tags |
| `classic` | `tag_registry.json` | _(file)_ | `rule_config_drift` | tag_registry.json diverges across classic campaigns (default, megacampaign, shroudgarde) on keys: adamantium, air, alchemical, amphibious, animal, antitoxin, appetizer, bandit |
| `dnd35e_vs_ruleset_base` | `status.json` | `poison` | `shadow_copy_drifts_from_ruleset_base` | Campaign "realms-of-shroudgarde" status.json[poison] shadows rulesets/dnd35e/status.json with mechanical diffs on: detrimental, flags, resistedByStatusIds, secondaryDamage, secondarySaveDc, secondaryTriggerAfterTurns, tags |
| `dnd35e` | `rules.json` | _(file)_ | `rule_config_drift` | rules.json diverges across dnd35e campaigns (dnd35e-crypt, realms-of-shroudgarde) on keys: corpse, currency, lifeSim, macroWorld, map, psychology, reputation, restPressure |
| `dnd35e` | `status.json` | `confusion` | `shared_entry_mechanical_drift` | status.json[confusion] differs mechanically across dnd35e campaigns (dnd35e-crypt vs realms-of-shroudgarde) on: detrimental |
| `dnd35e` | `status.json` | `haste` | `shared_entry_mechanical_drift` | status.json[haste] differs mechanically across dnd35e campaigns (dnd35e-crypt vs realms-of-shroudgarde) on: detrimental, flags, statModifiers |
| `dnd35e` | `status.json` | `poison` | `shared_entry_mechanical_drift` | status.json[poison] differs mechanically across dnd35e campaigns (dnd35e-crypt vs realms-of-shroudgarde) on: detrimental, flags, resistedByStatusIds, secondaryDamage, secondarySaveDc, secondaryTriggerAfterTurns, tags |
| `dnd35e` | `tag_registry.json` | _(file)_ | `rule_config_drift` | tag_registry.json diverges across dnd35e campaigns (dnd35e-crypt, realms-of-shroudgarde) on keys: arcane, artifact, black_market, boss, chasm, clergy, cohort_eligible, contraband |
| `dnd35e` | `trait_registry.json` | _(file)_ | `rule_config_drift` | trait_registry.json diverges across dnd35e campaigns (dnd35e-crypt, realms-of-shroudgarde) on keys: corrupted, elite |

### Tier B — World & Simulation Policy Key-Set Divergence (29)

| Ruleset Group | File | Entry | Code | Summary |
| --- | --- | --- | --- | --- |
| `classic` | `agreements.json` | _(file)_ | `policy_keyset_divergence` | agreements.json entry key sets differ across classic campaigns (default:2, megacampaign:0, shroudgarde:3). |
| `classic` | `ai.json` | _(file)_ | `policy_keyset_divergence` | ai.json entry key sets differ across classic campaigns (default:8, megacampaign:5, shroudgarde:7). |
| `classic` | `crops.json` | _(file)_ | `policy_keyset_divergence` | crops.json entry key sets differ across classic campaigns (default:4, shroudgarde:2). |
| `classic` | `demographic_profiles.json` | _(file)_ | `policy_keyset_divergence` | demographic_profiles.json entry key sets differ across classic campaigns (default:2, shroudgarde:1). |
| `classic` | `factions.json` | _(file)_ | `policy_keyset_divergence` | factions.json entry key sets differ across classic campaigns (default:5, megacampaign:5, shroudgarde:7). |
| `classic` | `job_types.json` | _(file)_ | `policy_keyset_divergence` | job_types.json entry key sets differ across classic campaigns (default:8, shroudgarde:6). |
| `classic` | `nemesis_hierarchies.json` | _(file)_ | `policy_keyset_divergence` | nemesis_hierarchies.json entry key sets differ across classic campaigns (default:2, megacampaign:0, shroudgarde:1). |
| `classic` | `occupations.json` | _(file)_ | `policy_keyset_divergence` | occupations.json entry key sets differ across classic campaigns (default:7, shroudgarde:3). |
| `classic` | `phase_blocks.json` | _(file)_ | `policy_keyset_divergence` | phase_blocks.json entry key sets differ across classic campaigns (default:2, megacampaign:0, shroudgarde:2). |
| `classic` | `policies.json` | _(file)_ | `policy_keyset_divergence` | policies.json entry key sets differ across classic campaigns (default:6, shroudgarde:3). |
| `classic` | `preference_pools.json` | _(file)_ | `policy_keyset_divergence` | preference_pools.json entry key sets differ across classic campaigns (default:3, shroudgarde:2). |
| `classic` | `schedules.json` | _(file)_ | `policy_keyset_divergence` | schedules.json entry key sets differ across classic campaigns (default:1, shroudgarde:4). |
| `classic` | `schemes.json` | _(file)_ | `policy_keyset_divergence` | schemes.json entry key sets differ across classic campaigns (default:1, megacampaign:0, shroudgarde:1). |
| `classic` | `spawn_pools.json` | _(file)_ | `policy_keyset_divergence` | spawn_pools.json entry key sets differ across classic campaigns (default:7, megacampaign:5, shroudgarde:18). |
| `classic` | `triggers.json` | _(file)_ | `policy_keyset_divergence` | triggers.json entry key sets differ across classic campaigns (default:4, megacampaign:0, shroudgarde:1). |
| `classic` | `villains.json` | _(file)_ | `policy_keyset_divergence` | villains.json entry key sets differ across classic campaigns (default:1, megacampaign:0, shroudgarde:1). |
| `dnd35e` | `agreements.json` | _(file)_ | `policy_keyset_divergence` | agreements.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:2, realms-of-shroudgarde:0). |
| `dnd35e` | `ai.json` | _(file)_ | `policy_keyset_divergence` | ai.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:5, realms-of-shroudgarde:4). |
| `dnd35e` | `ambitions.json` | _(file)_ | `policy_keyset_divergence` | ambitions.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:6, realms-of-shroudgarde:6). |
| `dnd35e` | `encounter_profiles.json` | _(file)_ | `policy_keyset_divergence` | encounter_profiles.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:1, realms-of-shroudgarde:7). |
| `dnd35e` | `end_conditions.json` | _(file)_ | `policy_keyset_divergence` | end_conditions.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:2, realms-of-shroudgarde:5). |
| `dnd35e` | `factions.json` | _(file)_ | `policy_keyset_divergence` | factions.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:5, realms-of-shroudgarde:13). |
| `dnd35e` | `nemesis_hierarchies.json` | _(file)_ | `policy_keyset_divergence` | nemesis_hierarchies.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:2, realms-of-shroudgarde:2). |
| `dnd35e` | `phase_blocks.json` | _(file)_ | `policy_keyset_divergence` | phase_blocks.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:2, realms-of-shroudgarde:2). |
| `dnd35e` | `schemes.json` | _(file)_ | `policy_keyset_divergence` | schemes.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:1, realms-of-shroudgarde:2). |
| `dnd35e` | `spawn_pools.json` | _(file)_ | `policy_keyset_divergence` | spawn_pools.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:7, realms-of-shroudgarde:9). |
| `dnd35e` | `trigger_templates.json` | _(file)_ | `policy_keyset_divergence` | trigger_templates.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:2, realms-of-shroudgarde:0). |
| `dnd35e` | `triggers.json` | _(file)_ | `policy_keyset_divergence` | triggers.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:4, realms-of-shroudgarde:0). |
| `dnd35e` | `villains.json` | _(file)_ | `policy_keyset_divergence` | villains.json entry key sets differ across dnd35e campaigns (dnd35e-crypt:1, realms-of-shroudgarde:2). |

### Tier C — Campaign Content Dangling References (0)

_None detected._

