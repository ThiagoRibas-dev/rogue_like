# Class Coverage Catalogue

This document provides the feature-level coverage breakdown for the **11 core PHB classes** ([`docs/dnd35e/corpus/compendium/classes/`](../compendium/classes/)), while the full **360-entry** canonical class domain (11 root PHB classes + 55 base + 27 epic + 267 prestige classes) is clause-audited in [`audit/classes.jsonl`](audit/classes.jsonl) (`0` pending). Across the full 360-entry ledger: **24** entries have exact game-artifact matches in [`public/data/rulesets/dnd35e/classes/`](../../../../public/data/rulesets/dnd35e/classes/) (`31` total class JSON files; `7` reverse game-only in [`audit/REVERSE_GAPS.md`](audit/REVERSE_GAPS.md)), with post-M220 readiness **`307` `composition-required` · `22` `authorable-now` · `12` `declared-only` · `9` `verified-implemented` · `7` `cartridge-primitive-missing` · `3` `source-blocked`**.

## Core 11 PHB Class Feature Matrix

“Mechanical fields” counts `featureDetails` records that directly declare at least one recognized mechanical block such as modifiers, rule overrides, granted tags/feats, activated abilities, resource/scaling pools, smite/channel/aura/companion profiles, invariant or spontaneous-conversion rules, delayed-damage capacity, combat-style choices, or effect bundles. It does not count a feature name alone as an implementation.

| Compendium class | Game artifact | Feature records | Records with direct mechanical fields | Class-level support | Presence |
| :--- | :--- | ---: | ---: | :--- | :--- |
| [Barbarian](../compendium/classes/barbarian.md) | [`barbarian.json`](../../../../public/data/rulesets/dnd35e/classes/barbarian.json) | 28 | 7 | 20-level progression; rage/trap/DR feature families | Present |
| [Bard](../compendium/classes/bard.md) | [`bard.json`](../../../../public/data/rulesets/dnd35e/classes/bard.json) | 16 | 4 | 20-level progression; spontaneous casting; inspire/bardic-music pools | Present |
| [Cleric](../compendium/classes/cleric.md) | [`cleric.json`](../../../../public/data/rulesets/dnd35e/classes/cleric.json) | 8 | 5 | 20-level progression; prepared casting; domains; turn/rebuke; spontaneous conversion | Present |
| [Druid](../compendium/classes/druid.md) | [`druid.json`](../../../../public/data/rulesets/dnd35e/classes/druid.json) | 25 | 10 | 20-level progression; prepared casting; companion; wild shape; nature stride | Present |
| [Fighter](../compendium/classes/fighter.md) | [`fighter.json`](../../../../public/data/rulesets/dnd35e/classes/fighter.json) | 13 | 2 | 20-level progression; bonus-feat slots and selectable feat pool | Present |
| [Monk](../compendium/classes/monk.md) | [`monk.json`](../../../../public/data/rulesets/dnd35e/classes/monk.json) | 47 | 15 | 20-level progression; unarmed/AC/speed tracks; slow fall; abundant step | Present |
| [Paladin](../compendium/classes/paladin.md) | [`paladin.json`](../../../../public/data/rulesets/dnd35e/classes/paladin.json) | 19 | 5 | 20-level progression; prepared casting; smite; lay on hands; mount; remove disease | Present |
| [Ranger](../compendium/classes/ranger.md) | [`ranger.json`](../../../../public/data/rulesets/dnd35e/classes/ranger.json) | 18 | 7 | 20-level progression; prepared casting; favored-enemy scaling; combat style; companion | Present |
| [Rogue](../compendium/classes/rogue.md) | [`rogue.json`](../../../../public/data/rulesets/dnd35e/classes/rogue.json) | 31 | 7 | 20-level progression; sneak-attack scaling; uncanny dodge; special-ability pools | Present |
| [Sorcerer](../compendium/classes/sorcerer.md) | [`sorcerer.json`](../../../../public/data/rulesets/dnd35e/classes/sorcerer.json) | 2 | 2 | 20-level progression; spontaneous casting; familiar | Present |
| [Wizard](../compendium/classes/wizard.md) | [`wizard.json`](../../../../public/data/rulesets/dnd35e/classes/wizard.json) | 8 | 3 | 20-level progression; prepared casting; summon familiar; arcane-school channel | Present |
| **Total (11 PHB root classes)** | **11 / 11 artifacts** | **215** | **67** | All have 20 progression entries | **Present** |

**Caution:** a feature without its own mechanical block may be a level-scaled label, inherit a base feature, or be driven by another progression field. Conversely, a mechanical block is evidence of declarative support, not proof of full tabletop parity. Authoritative clause-verified readiness for all 360 classes lives in [`audit/classes.jsonl`](audit/classes.jsonl).

## Feature-matrix interpretation

- **Present; mechanics declared** — at least one same-family game feature record has direct mechanical fields.
- **Declared; mechanics not evident** — a same-family feature record exists, but its own JSON record does not expose recognized mechanical fields.
- **Class-level support** — the compendium concept is represented by class-level casting, proficiency, progression, or companion data rather than a single feature record.
- **Generic rule / N/A** — explanatory source text rather than a separate class feature.

The compendium source includes advice, examples, related-class notes, and duplicate explanations of companion rules. Those rows are retained and labeled rather than silently discarded.

## Feature matrices

The sections below preserve every `###` feature/rule heading from the 11 class source files.

<!-- BEGIN CLASS:barbarian -->
## Barbarian

Source: [`barbarian.md`](../compendium/classes/barbarian.md). Game artifact: `barbarian.json`(../../../../public/data/rulesets/dnd35e/classes/barbarian.json). Feature/prose headings covered: **13**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/barbarian.md#L42>) | Present; class-level support | N/A | weapons: 2, armor: 2, shields: 1 | Class-level proficiency data; not a standalone feature record |
| [Fast Movement (Ex)](<../compendium/classes/barbarian.md#L45>) | Present; mechanics declared | N/A | 1 matching game record(s): fast_movement; direct fields: modifiers | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Illiteracy](<../compendium/classes/barbarian.md#L48>) | Present; mechanics declared | N/A | 1 matching game record(s): illiteracy; direct fields: grantedTags | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Rage (Ex)](<../compendium/classes/barbarian.md#L51>) | Present; mechanics declared | N/A | 6 matching game record(s): rage_1, rage_2, rage_3, rage_4; +2 more; direct fields: resourcePool | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Uncanny Dodge (Ex)](<../compendium/classes/barbarian.md#L54>) | Present; mechanics declared | N/A | 1 matching game record(s): uncanny_dodge; direct fields: scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Trap Sense (Ex)](<../compendium/classes/barbarian.md#L57>) | Declared; mechanics not evident | Ready candidate | 6 matching game record(s): trap_sense_1, trap_sense_2, trap_sense_3, trap_sense_4; +2 more | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Improved Uncanny Dodge (Ex)](<../compendium/classes/barbarian.md#L60>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): improved_uncanny_dodge | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Damage Reduction (Ex)](<../compendium/classes/barbarian.md#L63>) | Declared; mechanics not evident | Ready candidate | 5 matching game record(s): damage_reduction_1, damage_reduction_2, damage_reduction_3, damage_reduction_4; +1 more | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Greater Rage (Ex)](<../compendium/classes/barbarian.md#L66>) | Declared; mechanics not evident | Partial | 1 matching game record(s): greater_rage | Resource pools and effect bundles help; fatigue, ending, and variant scaling semantics need review |
| [Indomitable Will (Ex)](<../compendium/classes/barbarian.md#L69>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): indomitable_will | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Tireless Rage (Ex)](<../compendium/classes/barbarian.md#L72>) | Declared; mechanics not evident | Partial | 1 matching game record(s): tireless_rage | Resource pools and effect bundles help; fatigue, ending, and variant scaling semantics need review |
| [Mighty Rage (Ex)](<../compendium/classes/barbarian.md#L75>) | Declared; mechanics not evident | Partial | 1 matching game record(s): mighty_rage | Resource pools and effect bundles help; fatigue, ending, and variant scaling semantics need review |
| [Ex-Barbarians](<../compendium/classes/barbarian.md#L78>) | Partial; alignment/invariant support | Partial | allowedAlignments; invariantProfile / invariant track | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |

<!-- END CLASS:barbarian -->

<!-- BEGIN CLASS:bard -->
## Bard

Source: [`bard.md`](../compendium/classes/bard.md). Game artifact: `bard.json`(../../../../public/data/rulesets/dnd35e/classes/bard.json). Feature/prose headings covered: **14**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/bard.md#L42>) | Present; class-level support | N/A | weapons: 7, armor: 1, shields: 1 | Class-level proficiency data; not a standalone feature record |
| [Spells](<../compendium/classes/bard.md#L45>) | Present; class-level support | N/A | castingMode=spontaneous; tradition=None; spellsPerDay + known table | Class-level spellcasting schema and per-level progression |
| [Bardic Knowledge](<../compendium/classes/bard.md#L52>) | Declared; mechanics not evident | Partial | 1 matching game record(s): bardic_knowledge | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Bardic Music](<../compendium/classes/bard.md#L62>) | Present; mechanics declared | N/A | 1 matching game record(s): bardic_music; direct fields: resourcePool | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Countersong (Su)](<../compendium/classes/bard.md#L66>) | Declared; mechanics not evident | Partial | 1 matching game record(s): countersong | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Fascinate (Sp)](<../compendium/classes/bard.md#L69>) | Declared; mechanics not evident | Partial | 1 matching game record(s): fascinate | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Inspire Courage (Su)](<../compendium/classes/bard.md#L73>) | Present; mechanics declared | N/A | 4 matching game record(s): inspire_courage_1, inspire_courage_2, inspire_courage_3, inspire_courage_4; direct fields: modifiers | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Inspire Competence (Su)](<../compendium/classes/bard.md#L76>) | Declared; mechanics not evident | Partial | 1 matching game record(s): inspire_competence | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Suggestion (Sp)](<../compendium/classes/bard.md#L79>) | Declared; mechanics not evident | Partial | 1 matching game record(s): suggestion | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Inspire Greatness (Su)](<../compendium/classes/bard.md#L82>) | Declared; mechanics not evident | Partial | 1 matching game record(s): inspire_greatness | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Song of Freedom (Sp)](<../compendium/classes/bard.md#L85>) | Declared; mechanics not evident | Partial | 1 matching game record(s): song_of_freedom | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Inspire Heroics (Su)](<../compendium/classes/bard.md#L88>) | Declared; mechanics not evident | Partial | 1 matching game record(s): inspire_heroics | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Mass Suggestion (Sp)](<../compendium/classes/bard.md#L91>) | Declared; mechanics not evident | Partial | 1 matching game record(s): mass_suggestion | Pools, fields, conditions, and effect bundles help; performance targeting, concentration, and social/sonic rules need review |
| [Ex-Bards](<../compendium/classes/bard.md#L94>) | Partial; alignment/invariant support | Partial | allowedAlignments; invariantProfile / invariant track | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |

<!-- END CLASS:bard -->

<!-- BEGIN CLASS:cleric -->
## Cleric

Source: [`cleric.md`](../compendium/classes/cleric.md). Game artifact: `cleric.json`(../../../../public/data/rulesets/dnd35e/classes/cleric.json). Feature/prose headings covered: **9**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/cleric.md#L43>) | Present; class-level support | N/A | weapons: 1, armor: 3, shields: 1 | Class-level proficiency data; not a standalone feature record |
| [Aura (Ex)](<../compendium/classes/cleric.md#L46>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): aura | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Spells](<../compendium/classes/cleric.md#L49>) | Present; class-level support | N/A | castingMode=prepared; tradition=None; spellsPerDay + known table | Class-level spellcasting schema and per-level progression |
| [Deity, Domains, and Domain Spells](<../compendium/classes/cleric.md#L55>) | Present; class-level support | N/A | Cleric Domains and Deity Domains feature records; domain registry; per-level domainSpellSlots | Class/domain data support is present; individual domain powers and spell-access parity are covered separately |
| [Spontaneous Casting](<../compendium/classes/cleric.md#L61>) | Present; mechanics declared | N/A | 1 matching game record(s): spontaneous_casting; direct fields: spontaneousConversionMode | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Chaotic, Evil, Good, and Lawful Spells](<../compendium/classes/cleric.md#L66>) | Partial; related class rule support | Partial | alignment/proficiency/build data; no direct feature-family match | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |
| [Turn or Rebuke Undead (Su)](<../compendium/classes/cleric.md#L69>) | Present; mechanics declared | N/A | 1 matching game record(s): turn_or_rebuke_undead; direct fields: grantedTags, resourcePool, scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Bonus Languages](<../compendium/classes/cleric.md#L74>) | Partial; related class rule support | Partial | alignment/proficiency/build data; no direct feature-family match | Character choices can be represented, but a language-selection workflow is not established by this feature record |
| [Ex-Clerics](<../compendium/classes/cleric.md#L77>) | Partial; alignment/invariant support | Partial | allowedAlignments; invariantProfile / invariant track | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |

<!-- END CLASS:cleric -->

<!-- BEGIN CLASS:druid -->
## Druid

Source: [`druid.md`](../compendium/classes/druid.md). Game artifact: `druid.json`(../../../../public/data/rulesets/dnd35e/classes/druid.json). Feature/prose headings covered: **30**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/druid.md#L44>) | Present; class-level support | N/A | weapons: 9, armor: 2, shields: 1 | Class-level proficiency data; not a standalone feature record |
| [Spells](<../compendium/classes/druid.md#L49>) | Present; class-level support | N/A | castingMode=prepared; tradition=None; spellsPerDay + known table | Class-level spellcasting schema and per-level progression |
| [Spontaneous Casting](<../compendium/classes/druid.md#L55>) | Present; mechanics declared | N/A | 1 matching game record(s): spontaneous_summon_natures_ally; direct fields: spontaneousConversionMode | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Chaotic, Evil, Good, and Lawful Spells](<../compendium/classes/druid.md#L58>) | Partial; related class rule support | Partial | alignment/proficiency/build data; no direct feature-family match | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |
| [Bonus Languages](<../compendium/classes/druid.md#L61>) | Partial; related class rule support | Partial | alignment/proficiency/build data; no direct feature-family match | Character choices can be represented, but a language-selection workflow is not established by this feature record |
| [Animal Companion (Ex)](<../compendium/classes/druid.md#L65>) | Present; mechanics declared | N/A | 1 matching game record(s): animal_companion; direct fields: scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Nature Sense (Ex)](<../compendium/classes/druid.md#L70>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): nature_sense | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Wild Empathy (Ex)](<../compendium/classes/druid.md#L73>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): wild_empathy | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Woodland Stride (Ex)](<../compendium/classes/druid.md#L79>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): woodland_stride | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Trackless Step (Ex)](<../compendium/classes/druid.md#L82>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): trackless_step | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Resist Nature’s Lure (Ex)](<../compendium/classes/druid.md#L85>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): resist_natures_lure | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Wild Shape (Su)](<../compendium/classes/druid.md#L88>) | Present; mechanics declared | N/A | 13 matching game record(s): wild_shape_1, wild_shape_2, wild_shape_3, wild_shape_4; +9 more; direct fields: grantedTags, resourcePool | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Venom Immunity (Ex)](<../compendium/classes/druid.md#L98>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): venom_immunity | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [A Thousand Faces (Su)](<../compendium/classes/druid.md#L101>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): a_thousand_faces | Form overlays, scaling pools, and effect bundles are the canonical support family |
| [Timeless Body (Ex)](<../compendium/classes/druid.md#L104>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): timeless_body | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Ex-Druids](<../compendium/classes/druid.md#L107>) | Partial; alignment/invariant support | Partial | allowedAlignments; invariantProfile / invariant track | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |
| [The Druid’s Animal Companion](<../compendium/classes/druid.md#L110>) | Partial; subsystem support | Partial | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |
| [Animal Companion Basics](<../compendium/classes/druid.md#L123>) | Partial; subsystem support | Partial | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |
| [Class Level (Animal Companion)](<../compendium/classes/druid.md#L126>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Bonus HD (Animal Companion)](<../compendium/classes/druid.md#L129>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Natural Armor Adj. (Animal Companion)](<../compendium/classes/druid.md#L132>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Str/Dex Adj. (Animal Companion)](<../compendium/classes/druid.md#L135>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Bonus Tricks (Animal Companion)](<../compendium/classes/druid.md#L138>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Link (Ex) (Animal Companion)](<../compendium/classes/druid.md#L141>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Share Spells (Ex) (Animal Companion)](<../compendium/classes/druid.md#L144>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Evasion (Ex) (Animal Companion)](<../compendium/classes/druid.md#L148>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Devotion (Ex) (Animal Companion)](<../compendium/classes/druid.md#L151>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Multiattack (Animal Companion)](<../compendium/classes/druid.md#L154>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Improved Evasion (Ex) (Animal Companion)](<../compendium/classes/druid.md#L157>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Alternative Animal Companions](<../compendium/classes/druid.md#L160>) | Partial; subsystem support | Partial | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |

<!-- END CLASS:druid -->

<!-- BEGIN CLASS:fighter -->
## Fighter

Source: [`fighter.md`](../compendium/classes/fighter.md). Game artifact: `fighter.json`(../../../../public/data/rulesets/dnd35e/classes/fighter.json). Feature/prose headings covered: **2**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/fighter.md#L42>) | Present; class-level support | N/A | weapons: 2, armor: 3, shields: 2 | Class-level proficiency data; not a standalone feature record |
| [Bonus Feats](<../compendium/classes/fighter.md#L45>) | Present; class-level support | N/A | 11 bonus-feat feature records; levelTable bonusFeatSlot / granted-feat progression | Mechanics are driven by class progression rather than repeated feature-local modifier blocks |

<!-- END CLASS:fighter -->

<!-- BEGIN CLASS:monk -->
## Monk

Source: [`monk.md`](../compendium/classes/monk.md). Game artifact: `monk.json`(../../../../public/data/rulesets/dnd35e/classes/monk.json). Feature/prose headings covered: **23**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/monk.md#L42>) | Present; class-level support | N/A | weapons: 13, armor: 0, shields: 0 | Class-level proficiency data; not a standalone feature record |
| [AC Bonus (Ex)](<../compendium/classes/monk.md#L45>) | Present; mechanics declared | N/A | 5 matching game record(s): monk_ac_bonus, monk_ac_bonus_1, monk_ac_bonus_2, monk_ac_bonus_3; +1 more; direct fields: modifiers | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Flurry of Blows (Ex)](<../compendium/classes/monk.md#L48>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): flurry_of_blows | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Unarmed Strike](<../compendium/classes/monk.md#L54>) | Present; mechanics declared | N/A | 1 matching game record(s): unarmed_strike; direct fields: grantedFeats, ruleOverrides | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Table: Small or Large Monk Unarmed Damage](<../compendium/classes/monk.md#L60>) | Generic rule / N/A | N/A | Source progression/reference table; class levelTable and feature records hold game data | Reference presentation rather than a separate class feature |
| [Bonus Feat](<../compendium/classes/monk.md#L70>) | Present; mechanics declared | N/A | 3 matching game record(s): monk_bonus_feat_1, monk_bonus_feat_2, monk_bonus_feat_6; direct fields: bonusFeatPool | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Evasion (Ex)](<../compendium/classes/monk.md#L73>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): evasion | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Fast Movement (Ex)](<../compendium/classes/monk.md#L76>) | Declared; mechanics not evident | Ready candidate | 6 matching game record(s): fast_movement_monk_1, fast_movement_monk_2, fast_movement_monk_3, fast_movement_monk_4; +2 more | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Still Mind (Ex)](<../compendium/classes/monk.md#L79>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): still_mind | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Ki Strike (Su)](<../compendium/classes/monk.md#L82>) | Declared; mechanics not evident | Ready candidate | 3 matching game record(s): ki_strike_magic, ki_strike_lawful, ki_strike_adamantine | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Slow Fall (Ex)](<../compendium/classes/monk.md#L85>) | Declared; mechanics not evident | Ready candidate | 9 matching game record(s): slow_fall_20, slow_fall_30, slow_fall_40, slow_fall_50; +5 more | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Purity of Body (Ex)](<../compendium/classes/monk.md#L88>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): purity_of_body | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Wholeness of Body (Su)](<../compendium/classes/monk.md#L91>) | Present; mechanics declared | N/A | 1 matching game record(s): wholeness_of_body; direct fields: resourcePool | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Improved Evasion (Ex)](<../compendium/classes/monk.md#L94>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): improved_evasion | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Diamond Body (Su)](<../compendium/classes/monk.md#L97>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): diamond_body | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Abundant Step (Su)](<../compendium/classes/monk.md#L100>) | Declared; mechanics not evident | Partial | 1 matching game record(s): abundant_step | Movement/displacement and activated-effect primitives help; exact movement/planar semantics need review |
| [Diamond Soul (Ex)](<../compendium/classes/monk.md#L103>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): diamond_soul | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Quivering Palm (Su)](<../compendium/classes/monk.md#L106>) | Declared; mechanics not evident | Partial | 1 matching game record(s): quivering_palm | Activated abilities, saves, death effects, and delayed triggers are relevant; exact workflow needs review |
| [Timeless Body (Ex)](<../compendium/classes/monk.md#L109>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): timeless_body | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Tongue of the Sun and Moon (Ex)](<../compendium/classes/monk.md#L112>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): tongue_of_the_sun_and_moon | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Empty Body (Su)](<../compendium/classes/monk.md#L115>) | Declared; mechanics not evident | Partial | 1 matching game record(s): empty_body | Movement/displacement and activated-effect primitives help; exact movement/planar semantics need review |
| [Perfect Self](<../compendium/classes/monk.md#L118>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): perfect_self | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Ex-Monks](<../compendium/classes/monk.md#L121>) | Partial; alignment/invariant support | Partial | allowedAlignments; invariantProfile / invariant track | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |

<!-- END CLASS:monk -->

<!-- BEGIN CLASS:paladin -->
## Paladin

Source: [`paladin.md`](../compendium/classes/paladin.md). Game artifact: `paladin.json`(../../../../public/data/rulesets/dnd35e/classes/paladin.json). Feature/prose headings covered: **28**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/paladin.md#L42>) | Present; class-level support | N/A | weapons: 2, armor: 3, shields: 1 | Class-level proficiency data; not a standalone feature record |
| [Aura of Good (Ex)](<../compendium/classes/paladin.md#L45>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): aura_of_good | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Detect Evil (Sp)](<../compendium/classes/paladin.md#L48>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): detect_evil | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Smite Evil (Su)](<../compendium/classes/paladin.md#L51>) | Present; mechanics declared | N/A | 5 matching game record(s): smite_evil_1, smite_evil_2, smite_evil_3, smite_evil_4; +1 more; direct fields: grantedTags, resourcePool, scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Divine Grace (Su)](<../compendium/classes/paladin.md#L54>) | Present; mechanics declared | N/A | 1 matching game record(s): divine_grace; direct fields: modifiers | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Lay on Hands (Su)](<../compendium/classes/paladin.md#L57>) | Present; mechanics declared | N/A | 1 matching game record(s): lay_on_hands; direct fields: resourcePool | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Aura of Courage (Su)](<../compendium/classes/paladin.md#L60>) | Declared; mechanics not evident | Partial | 1 matching game record(s): aura_of_courage | Resource pools and effect bundles help; fatigue, ending, and variant scaling semantics need review |
| [Divine Health (Ex)](<../compendium/classes/paladin.md#L63>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): divine_health | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Turn Undead (Su)](<../compendium/classes/paladin.md#L66>) | Present; mechanics declared | N/A | 1 matching game record(s): turn_undead_paladin; direct fields: grantedTags, resourcePool, scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Spells](<../compendium/classes/paladin.md#L69>) | Present; class-level support | N/A | castingMode=prepared; tradition=None; spellsPerDay + known table | Class-level spellcasting schema and per-level progression |
| [Special Mount (Sp)](<../compendium/classes/paladin.md#L75>) | Declared; mechanics not evident | Partial | 1 matching game record(s): special_mount | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |
| [Remove Disease (Sp)](<../compendium/classes/paladin.md#L81>) | Declared; mechanics not evident | Ready candidate | 5 matching game record(s): remove_disease_1, remove_disease_2, remove_disease_3, remove_disease_4; +1 more | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Code of Conduct](<../compendium/classes/paladin.md#L84>) | Partial; alignment/invariant support | Partial | allowedAlignments; invariantProfile / invariant track | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |
| [Associates](<../compendium/classes/paladin.md#L87>) | Partial; alignment/invariant support | Partial | allowedAlignments; invariantProfile / invariant track | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |
| [Ex-Paladins](<../compendium/classes/paladin.md#L90>) | Partial; alignment/invariant support | Partial | allowedAlignments; invariantProfile / invariant track | Alignment data and invariant monitoring exist; class-specific oath/spell restriction semantics need review |
| [The Paladin's Mount](<../compendium/classes/paladin.md#L94>) | Partial; subsystem support | Partial | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |
| [Paladin’s Mount Basics](<../compendium/classes/paladin.md#L105>) | Partial; subsystem support | Partial | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |
| [Bonus HD (Paladin's Mount)](<../compendium/classes/paladin.md#L108>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Natural Armor Adj. (Paladin's Mount)](<../compendium/classes/paladin.md#L111>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Str Adj. (Paladin's Mount)](<../compendium/classes/paladin.md#L114>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Int (Paladin's Mount)](<../compendium/classes/paladin.md#L117>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Empathic Link (Su)](<../compendium/classes/paladin.md#L120>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Improved Evasion (Ex)](<../compendium/classes/paladin.md#L123>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Share Spells](<../compendium/classes/paladin.md#L126>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Share Saving Throws](<../compendium/classes/paladin.md#L129>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Improved Speed (Ex)](<../compendium/classes/paladin.md#L132>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Command (Sp)](<../compendium/classes/paladin.md#L135>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Spell Resistance (Ex)](<../compendium/classes/paladin.md#L138>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |

<!-- END CLASS:paladin -->

<!-- BEGIN CLASS:ranger -->
## Ranger

Source: [`ranger.md`](../compendium/classes/ranger.md). Game artifact: `ranger.json`(../../../../public/data/rulesets/dnd35e/classes/ranger.json). Feature/prose headings covered: **16**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/ranger.md#L42>) | Present; class-level support | N/A | weapons: 2, armor: 1, shields: 1 | Class-level proficiency data; not a standalone feature record |
| [Favored Enemy (Ex)](<../compendium/classes/ranger.md#L45>) | Declared; mechanics not evident | Ready candidate | 5 matching game record(s): favored_enemy_1, favored_enemy_2, favored_enemy_3, favored_enemy_4; +1 more | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Table: Ranger Favored Enemies](<../compendium/classes/ranger.md#L50>) | Generic rule / N/A | N/A | Source progression/reference table; class levelTable and feature records hold game data | Reference presentation rather than a separate class feature |
| [Track](<../compendium/classes/ranger.md#L70>) | Present; mechanics declared | N/A | 1 matching game record(s): track; direct fields: grantedFeats | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Wild Empathy (Ex)](<../compendium/classes/ranger.md#L73>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): wild_empathy | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Combat Style (Ex)](<../compendium/classes/ranger.md#L78>) | Present; mechanics declared | N/A | 1 matching game record(s): combat_style; direct fields: combatStyleFeatByChoice | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Endurance](<../compendium/classes/ranger.md#L84>) | Present; mechanics declared | N/A | 1 matching game record(s): endurance; direct fields: grantedFeats | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Animal Companion (Ex)](<../compendium/classes/ranger.md#L87>) | Present; mechanics declared | N/A | 1 matching game record(s): animal_companion_ranger; direct fields: scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Spells](<../compendium/classes/ranger.md#L91>) | Present; class-level support | N/A | castingMode=prepared; tradition=None; spellsPerDay + known table | Class-level spellcasting schema and per-level progression |
| [Improved Combat Style (Ex)](<../compendium/classes/ranger.md#L98>) | Present; mechanics declared | N/A | 1 matching game record(s): improved_combat_style; direct fields: combatStyleFeatByChoice | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Woodland Stride (Ex)](<../compendium/classes/ranger.md#L103>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): woodland_stride | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Swift Tracker (Ex)](<../compendium/classes/ranger.md#L106>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): swift_tracker | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Evasion (Ex)](<../compendium/classes/ranger.md#L109>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): evasion | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Combat Style Mastery (Ex)](<../compendium/classes/ranger.md#L112>) | Present; mechanics declared | N/A | 1 matching game record(s): combat_style_mastery; direct fields: combatStyleFeatByChoice | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Camouflage (Ex)](<../compendium/classes/ranger.md#L117>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): camouflage | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Hide in Plain Sight (Ex)](<../compendium/classes/ranger.md#L120>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): hide_in_plain_sight_natural | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |

<!-- END CLASS:ranger -->

<!-- BEGIN CLASS:rogue -->
## Rogue

Source: [`rogue.md`](../compendium/classes/rogue.md). Game artifact: `rogue.json`(../../../../public/data/rulesets/dnd35e/classes/rogue.json). Feature/prose headings covered: **8**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/rogue.md#L42>) | Present; class-level support | N/A | weapons: 6, armor: 1, shields: 0 | Class-level proficiency data; not a standalone feature record |
| [Sneak Attack](<../compendium/classes/rogue.md#L45>) | Present; mechanics declared | N/A | 10 matching game record(s): sneak_attack_1d6, sneak_attack_2d6, sneak_attack_3d6, sneak_attack_4d6; +6 more; direct fields: grantedTags, scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Trapfinding](<../compendium/classes/rogue.md#L52>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): trapfinding | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Evasion (Ex)](<../compendium/classes/rogue.md#L58>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): evasion | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Trap Sense (Ex)](<../compendium/classes/rogue.md#L61>) | Declared; mechanics not evident | Ready candidate | 6 matching game record(s): trap_sense_1, trap_sense_2, trap_sense_3, trap_sense_4; +2 more | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Uncanny Dodge (Ex)](<../compendium/classes/rogue.md#L65>) | Present; mechanics declared | N/A | 1 matching game record(s): uncanny_dodge; direct fields: scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Improved Uncanny Dodge (Ex)](<../compendium/classes/rogue.md#L69>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): improved_uncanny_dodge | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Special Abilities](<../compendium/classes/rogue.md#L74>) | Present; class-level support | N/A | Rogue special-ability feature records: Crippling Strike, Defensive Roll, Improved Evasion, Opportunist, Skill Mastery, Slippery Mind | Class feature family is present; individual choice records still require per-feature parity review |

<!-- END CLASS:rogue -->

<!-- BEGIN CLASS:sorcerer -->
## Sorcerer

Source: [`sorcerer.md`](../compendium/classes/sorcerer.md). Game artifact: `sorcerer.json`(../../../../public/data/rulesets/dnd35e/classes/sorcerer.json). Feature/prose headings covered: **3**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/sorcerer.md#L42>) | Present; class-level support | N/A | weapons: 1, armor: 0, shields: 0 | Class-level proficiency data; not a standalone feature record |
| [Spells](<../compendium/classes/sorcerer.md#L45>) | Present; class-level support | N/A | castingMode=spontaneous; tradition=None; spellsPerDay + known table | Class-level spellcasting schema and per-level progression |
| [Familiar](<../compendium/classes/sorcerer.md#L53>) | Present; mechanics declared | N/A | 1 matching game record(s): summon_familiar; direct fields: scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |

<!-- END CLASS:sorcerer -->

<!-- BEGIN CLASS:wizard -->
## Wizard

Source: [`wizard.md`](../compendium/classes/wizard.md). Game artifact: `wizard.json`(../../../../public/data/rulesets/dnd35e/classes/wizard.json). Feature/prose headings covered: **30**.

| Compendium feature or rule | Presence | Primitive readiness | Game evidence | Assessment |
| :--- | :--- | :--- | :--- | :--- |
| [Weapon and Armor Proficiency](<../compendium/classes/wizard.md#L42>) | Present; class-level support | N/A | weapons: 5, armor: 0, shields: 0 | Class-level proficiency data; not a standalone feature record |
| [Spells](<../compendium/classes/wizard.md#L45>) | Present; class-level support | N/A | castingMode=prepared; tradition=None; spellsPerDay + known table | Class-level spellcasting schema and per-level progression |
| [Bonus Languages](<../compendium/classes/wizard.md#L51>) | Partial; related class rule support | Partial | alignment/proficiency/build data; no direct feature-family match | Character choices can be represented, but a language-selection workflow is not established by this feature record |
| [Familiar](<../compendium/classes/wizard.md#L54>) | Present; mechanics declared | N/A | 1 matching game record(s): summon_familiar; direct fields: scalingPoolContribution | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Scribe Scroll](<../compendium/classes/wizard.md#L57>) | Present; mechanics declared | N/A | 1 matching game record(s): scribe_scroll; direct fields: grantedFeats | Direct mechanical declaration exists; full tabletop parity and live-pipeline behavior not audited |
| [Bonus Feats](<../compendium/classes/wizard.md#L60>) | Present; class-level support | N/A | 4 bonus-feat feature records; levelTable bonusFeatSlot / granted-feat progression | Mechanics are driven by class progression rather than repeated feature-local modifier blocks |
| [Spellbooks](<../compendium/classes/wizard.md#L64>) | Present; class-level support | N/A | prepared spellbookByClass / spellbook casting model | Class-level prepared-casting support; exact learning/copying workflow not audited |
| [School Specialization](<../compendium/classes/wizard.md#L68>) | Declared; mechanics not evident | Ready candidate | 1 matching game record(s): arcane_school_specialization | Same-family feature declaration exists; review whether generic modifiers/rule overrides already project it before adding anything |
| [Familiars](<../compendium/classes/wizard.md#L104>) | Partial; subsystem support | Partial | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |
| [Familiar Basics](<../compendium/classes/wizard.md#L124>) | Partial; subsystem support | Partial | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |
| [Hit Dice (Familiar)](<../compendium/classes/wizard.md#L127>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Hit Points (Familiar)](<../compendium/classes/wizard.md#L130>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Attacks (Familiar)](<../compendium/classes/wizard.md#L133>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Saving Throws (Familiar)](<../compendium/classes/wizard.md#L137>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Skills (Familiar)](<../compendium/classes/wizard.md#L140>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Familiar Ability Descriptions](<../compendium/classes/wizard.md#L143>) | Partial; subsystem support | Partial | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Companion lifecycle/synchronization primitives exist; the specific companion rule needs individual projection and resolver review |
| [Natural Armor Adj. (Familiar)](<../compendium/classes/wizard.md#L159>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Int (Familiar)](<../compendium/classes/wizard.md#L162>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Alertness (Ex) (Familiar)](<../compendium/classes/wizard.md#L165>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Improved Evasion (Ex) (Familiar)](<../compendium/classes/wizard.md#L168>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Share Spells (Familiar)](<../compendium/classes/wizard.md#L171>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Empathic Link (Su) (Familiar)](<../compendium/classes/wizard.md#L176>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Deliver Touch Spells (Su) (Familiar)](<../compendium/classes/wizard.md#L180>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Speak with Master (Ex) (Familiar)](<../compendium/classes/wizard.md#L183>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Speak with Animals of Its Kind (Ex) (Familiar)](<../compendium/classes/wizard.md#L186>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Spell Resistance (Ex) (Familiar)](<../compendium/classes/wizard.md#L189>) | Partial; subsystem support | Unknown | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | No direct feature-family match; inspect the source mechanic and canonical class resolver before assigning primitives |
| [Scry on Familiar (Sp) (Familiar)](<../compendium/classes/wizard.md#L192>) | Partial; subsystem support | Missing extension | companions.ts; companionGrant; animalCompanionProfile / familiarProfile | Remote-information workflow is not established by the companion/effect primitives |
| [Arcane Spells and Armor](<../compendium/classes/wizard.md#L195>) | Present; generic rule support | N/A | armorStats.arcaneSpellFailure; spellcasting failure resolver | Generic armor and arcane-failure primitive, not a class feature record |
| [Multiclass Characters](<../compendium/classes/wizard.md#L202>) | Generic rule / N/A | N/A | levelHistory; class progression aggregation | Generic character-building rule rather than a class feature |
| [Class and Level Features](<../compendium/classes/wizard.md#L205>) | Generic rule / N/A | N/A | levelHistory; class progression aggregation | Generic character-building rule rather than a class feature |

<!-- END CLASS:wizard -->
