# Implemented Game Content — Reverse Catalogue

This is the game-to-compendium view. It inventories the current Tier 3 registries under `public/data/rulesets/dnd35e/`(../../../../public/data/rulesets/dnd35e/) and links each artifact to its mechanical declaration. For compendium-to-game coverage, use the [class](CLASSES.md), [spell](SPELLS.md), and [monster](MONSTERS.md) matrices.

## Registry summary

| Registry | Artifacts | Detailed catalogue | Compendium relationship |
| :--- | ---: | :--- | :--- |
| Classes | 31 | [Classes](game/classes.md) | 11 core compendium classes; remaining classes are game-only in this source set. |
| Spells | 294 | [Spell matrix](SPELLS.md) | 271 source rows matched by exact normalized title; 23 reverse gaps remain. |
| Races / creature archetypes | 91 | [Races](game/races.md) | Direct, related-variant, or absent status from the monster audit. |
| Templates | 16 | [Templates](game/templates.md) | Direct, related-variant, or absent status from the monster audit. |
| Feats | 150 | [Feats](game/feats.md) | No compendium feat tree; listed as implemented game content only. |
| Items | 255 | [Items](game/items.md) | No compendium item tree; listed as implemented game content only. |
| Conditions | 34 | [Conditions](game/conditions.md) | Canonical rules-text coverage is indexed in [RULES_CORPUS.md](RULES_CORPUS.md). |
| Domains | 22 | [Domains](game/domains.md) | Referenced by class/rule coverage rather than a compendium domain tree. |
| Skills | 51 | [Skills](game/skills.md) | No standalone compendium skill tree. |
| Maneuvers | 10 | [Maneuvers](game/maneuvers.md) | No compendium maneuver tree. |
| Psionic powers | 16 | [Psionic powers](game/psionic_powers.md) | No compendium power tree; do not conflate with spell coverage. |
| Soulmelds | 4 | [Soulmelds](game/soulmelds.md) | No compendium soulmeld tree. |
| Creature types | 15 | [Creature types](game/creature_types.md) | Generic rule engines, not concrete monster artifacts. |
| Subtypes | 20 | [Subtypes](game/subtypes.md) | Generic rule/tag engines, not concrete monster artifacts. |
| Skill tricks | 1 | [Skill tricks](game/skill_tricks.md) | No compendium skill-trick tree. |
| Item enhancements | 21 | [Item enhancements](game/item_enhancements.md) | Auxiliary item registry. |
| Campaign actors | 17 non-player actors | [Campaign actors](game/campaign_actors.md) | Campaign-specific records, not generic monster-parity evidence. |
| Effects / status / crafting | Auxiliary registries | [Auxiliary registries](game/auxiliary.md) | Small shared configuration/data files. |

## Interpretation

- Every row in the detailed files is an existing artifact, so primitive readiness is normally **N/A**. The mechanical-evidence column identifies fields that can be inspected for actual behavior.
- **No compendium row** means the current source set does not represent that game artifact. It is not an implementation defect.
- **Related variant only** means the compendium contains a base/family/template relative, not the exact artifact.
- Mechanical evidence is deliberately descriptive: `effectBundle`, modifiers, rule overrides, granted tags, activated abilities, resource pools, weapon/armor stats, or effect units. It is not a parity certification.
- Campaign actors use the older generic campaign entity format in several cases. Their presence must not be treated as equivalent to a fully hydrated D&D 3.5e race/class monster.

## Canonical loading and schema references

Registry IDs and loader descriptors live in `system_content_files.ts`(../../../../src/rulesets/dnd35e/system_content_files.ts). The principal schemas are `creature_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/creature_system.types.ts), `effect_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/effect_system.types.ts), `spell_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/spell_system.types.ts), `item_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/item_system.types.ts), `maneuver_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/maneuver_system.types.ts), `psionics_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/psionics_system.types.ts), and `incarnum_system.types.ts`(../../../../src/rulesets/dnd35e/types/system/incarnum_system.types.ts).
