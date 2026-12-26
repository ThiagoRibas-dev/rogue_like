# Milestone 242 — True Dragon Races Parity: Research Notes (Phase 1 — Pass 2)

> **Scope:** All 13 `creatureType: "dragon"` files in `public/data/rulesets/dnd35e/races/` (~249 KB):
> - **10 SRD True Dragons:** `dragon_black`, `dragon_blue`, `dragon_green`, `dragon_red`, `dragon_white` (Chromatic); `dragon_brass`, `dragon_bronze`, `dragon_copper`, `dragon_gold`, `dragon_silver` (Metallic).
> - **2 Non-SRD Playable True Dragons (Myn Benchmarks):** `dragon_iron` (Dragon Magazine #356), `dragon_purple` (Dragon Compendium).
> - **1 SRD Lesser Dragon:** `wyvern`.
>
> **Automated Baseline Finding (`CONTENT_PARITY_REPORT.md`):** 1 finding (`races/dragon_purple` → `unknown_rule_key: ignore_skill_size_penalty:hide`).
> **Manual Deep Audit Findings:** 10 major engine/data parity gaps across SRD True Dragon tables, Frightful Presence, Innate Sorcerer Casting + Weighted NPC Spell Loadouts, Breath Weapons (plus full Old-Brain Eviction of legacy singular `race.breathWeapon`), Reusable Console `forced_flee` Source Tracking, Natural Weapon Scaling, Age-Tier Hydration, and Wyvern Improved Grab.

---

## 1. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Dragon Frightful Presence (`tier.frightfulPresence`)** | Reuse existing Tier 1 `ActiveStatusAuraAnchor` + Tier 2 `DnD35ProximityAuraDescriptor` (`proximity_aura_resolver.ts`) | Already built in M241 with `maxTargetHdBelowSource`, `excludedTargetTagsAny`, `lowHdThreshold`/`lowHdConditionId` (`<=4 HD` panicked, `>=5 HD` shaken), `saveImmunityOnPassHours: 24`, and `category: 'ex'` (immune to Antimagic). Zero new Tier 1 schema needed. | True Dragon radius formula (`30 ft × ageCategory`), dragon exclusion (`type:dragon`), and `4d6` round duration are D&D 3.5e ruleset laws, not generic Console laws. | **Reuse Tier 1 + project in Tier 2 `proximity_aura_resolver.ts`**. |
| **Forced-Flee Conditions (Bronze Repulsion Gas, Turn Undead, Frightened, Panicked, Aversion, future Repulsion/Antipathy)** | Reuse & extend existing Tier 1 `DEFAULT_CONDITION_FLAGS.forced_flee` (`status_condition_semantics.ts`) + `fleeBehavior` (`src/ai/flee.behavior.ts`) | Tier 1 Console **already owns** `causesForcedFlee: true` (used by `turned.json` and psionic `aversion`). Currently `fleeBehavior` only flees from *nearest hostile* (ignoring `ActiveStatusEffect.sourceEntityId`), and `frightened.json`/`panicked.json` omit `"condition:forced_flee"`. Adding `forcedFleeSourceEntityId?: EntityId` to `ResolvedActorConditionSemantics`, passing `threatEntityId` into `fleeBehavior`, expanding `condition:<flag>` tags in `getActorConditionFlagIds`, and targeting canonical `'forced_flee'` directly on Bronze Dragon Repulsion Gas gives **all** forced-flee mechanics (Turn Undead, Fear, Repulsion Gas, Aversion, Repulsion/Antipathy spells) one shared zero-bespoke-code pipeline. | Compulsion vs. fear immunity/save-DC math belongs to Tier 2 `effectTags` (`['compulsion', 'mind_affecting']` vs. `['fear', 'mind_affecting']`), not Tier 1. | **Reuse & extend Tier 1 `forced_flee` + `fleeBehavior`** (zero new bespoke condition file or enum). |
| **Condition-Immunity Gate on Non-Damage Breath Weapons (`asleep`, `paralyzed`, `forced_flee`, `slowed`)** | Reuse existing Tier 2 `hasActorImmunity` (`semantic_tags.ts`) | Already handles `sleep`, `paralysis`, `fear`, `mind_affecting`, `compulsion`, `blindness`, `ability_damage`, etc. across spells, riders, and proximity auras. Reusing it in `breath_weapon_resolver.ts` ensures Dragons/Undead/Elves resist Sleep Gas, Dragons/Undead resist Paralyzing Gas, and Mind-Affecting-immune targets resist Repulsion Gas (while Fear-immune targets like Paladins are *still* affected by Repulsion Gas per RAW!). | Breath-weapon effect-tag semantics are D&D 3.5e-specific; Console `status-effect.system.ts` already handles generic tag-based status immunity hooks. | **Reuse Tier 2 SPOC (`hasActorImmunity`)** inside `breath_weapon_resolver.ts`. |
| **Canonical Progression-Tier Resolution (`resolveActiveProgressionTier`)** | Tier 2 Cartridge SPOC (`dragon_tier_effects.ts`) | Currently 7+ files duplicate `dndData.ageCategoryId ? tiers.find(...) : undefined` (failing silently whenever `ageCategoryId` is omitted on archetype-hydrated dragons like Pyroclast `dragon_red_very_old`). A single Tier 2 SPOC serves True Dragons, Elementals, and any modded multi-tier RHD race. | RHD progression tiers (`hitDice`, `breathDiceCount`, `frightfulPresence`, `innateCasterLevel`) are D&D 3.5e mechanics; Console only knows `LifeCycleComponent` stage tables. | **Consolidate at Tier 2 Cartridge (`resolveActiveProgressionTier`)**. |
| **Innate Racial Spellcasting (`innateCasterLevel`) & Weighted NPC Spell Loadouts (`DnD35SpellLoadoutSpec`)** | Tier 2 Cartridge SPOCs (`ledger_features_spells.ts` + new `magic/spell_loadout_resolver.ts`) | `tier.innateCasterLevel` / `innateCastingClassId` already exist in schema (`dragon_iron`, `dragon_purple`) and apply to all 10 SRD True Dragons + future bestiary casters (Nymph/Druid, Rakshasa/Sorcerer, Planetar/Cleric). Pairing this with a reusable declarative `DnD35SpellLoadoutSpec` (`guaranteedSpells` + `weightedPool: [{ spellId, weight }]` + optional `fallbackToClassList` / `schoolWeights`, capped by `classDef.progression[CL].spellsKnown` and rolled deterministically via `rng.getWeightedValue`) lets *any* NPC caster (dragons, monsters, NPC Sorcerers/Bards/Wizards) mix signature guaranteed spells with weighted-random variety — while PCs still pick spells manually. | Spell lists, class `spellsKnown`/`spellsPerDay` tables, and alignment legality are pure Tier 2 D&D 3.5e rules. | **Build reusable Tier 2 SPOC (`spell_loadout_resolver.ts`) + wire `buildActorSpellbooksByClass`**. |
| **Skill Size-Penalty Override (`ignore_skill_size_penalty:hide`)** | Tier 2 Protocol Key (`DND35E_RULE_KEY` in `protocol_keys.constants.ts`) | Already consumed in `dnd35e_dag_adapter.ts:1416`, just unregistered as a raw string literal (causing the 1 automated M242 parity error). | D&D 3.5e size Hide modifier law is Cartridge-specific. | **Register in Tier 2 `DND35E_RULE_KEY`**. |

---

## 2. Existing Primitives, Fragmentation Audit & Old-Brain Eviction (SPOC)

Grep audit of all dragon / tier / breath / aura / SLA / spellbook / flee call sites surfaced **8 concrete bugs & eviction targets**:

1. **Full Old-Brain Eviction — Legacy Singular `race.breathWeapon`:**
   - Grep across all 1,762 ruleset JSONs and all 5 campaigns confirms `"breathWeapon"` (singular) ONLY exists in the 10 SRD dragon JSONs!
   - `races.ts:118` already emits `DEFAULT_BREATH_WEAPON_TAGS` for `race.breathWeapons[]`, and zero tests construct synthetic `race.breathWeapon` fixtures (`feats_registry_and_mechanics.test.ts:279` loads real `sys.races['dragon_red']`).
   - **Eviction Verdict:** Delete legacy `breathWeapon` completely from `DnD35RaceDefinitionSchema` (`creature_system.types.ts:411`), `races.ts:115`, `dragon_tier_effects.ts:136`, and all 10 SRD dragon JSONs — leaving ONE canonical `race.breathWeapons[]` array with full `rangeFtBySize` + `effectTags`. Zero legacy shims!

2. **Fragmented Age-Tier Lookups (7 call sites, silent failure on archetype-hydrated dragons):**
   - `src/rulesets/dnd35e/effect_bundle.ts:420`
   - `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts:1186`
   - `src/rulesets/dnd35e/progression/ledger_resource_pools.ts:185, 1039`
   - `src/rulesets/dnd35e/combat/invariant_scaling.ts:348`
   - `src/rulesets/dnd35e/combat/roll_intervention.ts:411`
   - `src/rulesets/dnd35e/magic/sla_scaling.ts:128`
   - `src/rulesets/dnd35e/archetype_resolver.ts:190` (passes `activeTier = undefined` to `collectRaceSlaUnlocks(raceDef, totalHd)` — causing `numericKey <= totalHd` to wrongly unlock Great Wyrm SLAs on Wyrmlings!)
   - **SPOC Fix:** Add `ageCategoryId` to `DnD35Archetype` + `synthesizeDragonFromRaceTier` + `hydrateArchetypeData`, and extract `resolveActiveProgressionTier(dndData, raceDef)` in `dragon_tier_effects.ts` (falling back to `resolveHighestDragonTierForHd`) so all 7+ call sites route through one canonical resolver.

3. **Duplicate Dragon Tier Hydration (`dragon_synthesizer.ts` vs `dragon_tier_effects.ts`):**
   - `dragon_synthesizer.ts` manually rebuilds bite/claw with `scaleWeaponDamageDice('1d8', 'medium', targetSize)` and unconditionally grants `weaponBypassTags: [DR_BYPASS_KEY.Magic]` (even to Wyrmlings with no DR!), while skipping `tier.unlockedBundles`.
   - `dragon_tier_effects.ts` (`resolveDragonTierSnapshot`) resolves `unlockedBundles` + reach, but **forgets to scale base `bite`/`claw` dice** when a dragon ages from `dragonRace.size` to `tier.sizeCategory`.
   - **SPOC Fix:** Scale base `naturalWeapons` dice in `resolveDragonTierSnapshot`, gate `DR_BYPASS_KEY.Magic` on `tier.damageReduction !== undefined` (RAW SRD: dragons' natural weapons count as magic once they gain DR at Young Adult+), and route `dragon_synthesizer.ts` through `resolveDragonTierSnapshot`.

4. **Dead Schema Field — `tier.frightfulPresence` (Zero Consumers):**
   - All 12 True Dragons declare `"frightfulPresence": true` on tiers 5–12 (`young_adult`..`great_wyrm`), yet zero `.ts` files read it.
   - **SPOC Fix:** In `collectActorProximityAuras` (`proximity_aura_resolver.ts`), project a canonical `DnD35ProximityAuraDescriptor` when `activeTier?.frightfulPresence === true`: `auraId: 'frightful_presence'`, `category: 'ex'`, `radiusFt: activeTier.tierIndex * 30` (150–360 ft), `recipientScope: 'enemies'`, `maxTargetHdBelowSource: true`, `excludedTargetTagsAny: ['type:dragon']`, Will DC `10 + floor(HD/2) + Cha`, `effectTags: ['aura', 'ex', 'fear', 'mind_affecting']`, `immunityCheckKeys: ['fear', 'mind_affecting']`, `immunityOnSaveHours: 24`, `detached_duration` `4d6` rounds, `lowHdThreshold: 4`, `lowHdConditionId: 'panicked'`, `conditionId: 'shaken'`.

5. **Dead Schema Field — `tier.innateCasterLevel` & `tier.innateCastingClassId` + Reusable Weighted NPC Spell Loadout:**
   - Declared in `DnD35ProgressionTierSchema` and already populated on `dragon_iron` and `dragon_purple`, yet zero `.ts` files read it.
   - **SPOC Fix:**
     - Wire `tier.innateCasterLevel` + `tier.innateCastingClassId` (default `'sorcerer'`) into `buildActorSpellbooksByClass` (`ledger_features_spells.ts`), stacking with Sorcerer class levels per SRD RAW (works for PCs and NPCs alike, plus future Nymph/Rakshasa/Planetar races!).
     - Create reusable `resolveWeightedSpellLoadout(spec, classDef, effectiveCasterLevel, sysContent, options)` (`src/rulesets/dnd35e/magic/spell_loadout_resolver.ts`) accepting `DnD35SpellLoadoutSpec` (`guaranteedSpells`, `weightedPool: [{ spellId, weight }]`, optional `schoolWeights`, `fallbackToClassList`) and filling per-level `spellsKnown` quotas from `classDef.progression` deterministically via `rng.getWeightedValue` (seeded, zero duplicates, alignment/list-validated).
     - Attach declarative `innateSpellLoadout` on races/archetypes (applied during NPC `hydrateArchetypeData`; PCs continue choosing known spells via character creation & level-up!).

6. **Shared Console `forced_flee` Pipeline + Missing Fear Tag & Source-Threat Fleeing:**
   - `conditions/turned.json` already emits `"condition:forced_flee"` and `status_condition_semantics.ts` already maps `forced_flee` → `causesForcedFlee: true` → `ai.system.ts:585` `fleeBehavior`.
   - **Two gaps found:**
     1. `conditions/frightened.json` and `conditions/panicked.json` do NOT emit `"condition:forced_flee"`, and `dnd35e_ruleset.ts:617` (`getActorConditionFlagIds`) returns raw `dndData.conditions` without expanding `condition:*` tags from `sys.conditionEffects[condId].grantedTags`.
     2. `fleeBehavior` (`src/ai/flee.behavior.ts`) only flees from *nearest hostile* instead of preferring the specific `ActiveStatusEffect.sourceEntityId` that caused the forced flee!
   - **SPOC Fix:** Add `"condition:forced_flee"` to `frightened.json` & `panicked.json`; expand `condition:*` tags in `getActorConditionFlagIds`; project `forcedFleeSourceEntityId` in `resolveActorConditionSemantics` and honor `threatEntityId` in `fleeBehavior`; use canonical `'forced_flee'` directly on Bronze Dragon's *Cone of Repulsion Gas* (`effectTags: ['compulsion', 'mind_affecting']`, zero fear tag/penalty, zero bespoke condition file).

7. **Breath Weapon Immunity Gate & Contextual Save Evaluation (`breath_weapon_resolver.ts`):**
   - `breath_weapon_resolver.ts:605-626` applies `mode.applyConditionId` without checking `hasActorImmunity`, and line 476 evaluates target saves without `{ effectTags: breathTags, targetTags: attackerSelfTags }`. Also guard `tDnd.conditions` escalation so Console-only flags like `'forced_flee'` (not in `sys.conditionEffects`) apply cleanly via `applyStatusEffect` without polluting `DnD35ConditionId[]`.

8. **Unregistered Protocol Key (`ignore_skill_size_penalty:hide`) & Wyvern `improved_grab`:**
   - Register `DND35E_RULE_KEY.IgnoreSkillSizePenaltyHide` in `protocol_keys.constants.ts` and use it in `dnd35e_dag_adapter.ts:1416` (clears the 1 automated M242 parity finding).
   - Add `improved_grab` on-hit rider to `talon` in `wyvern.json`.

---

## 3. Complete 13-File RAW SRD Data Discrepancy Audit

| Defect | Affected Files | Current State in Repo | D&D 3.5e RAW SRD |
| --- | --- | --- | --- |
| **Damage Reduction (`DR`)** | All 10 SRD True Dragons | `5, 10, 15, 20, 25, 30, 35, 40/magic` | `5, 5, 10, 10, 15, 15, 20, 20/magic` (tiers 5–12) |
| **Spell Resistance (`SR`)** | All 10 SRD True Dragons | Identical copy-paste `19..31` on all 10 | Species-specific per-tier SR (`White 16..27` up to `Gold 21..33`) |
| **Challenge Rating (`CR`)** | All 10 SRD True Dragons | Identical copy-paste `..., 6, 8, 11, ..., 25` (Gold drops CR 7→6!) | Species-specific per-tier CR (`White 2..21` up to `Gold 5..27`) |
| **Breath Weapon Dice & Die Size** | `dragon_white`, `dragon_brass`, `dragon_copper` | White `2d6..24d6`; Brass `2d6..24d6`; Copper `2d6..24d6` | White `1d6..12d6` (cone); Brass `1d6..12d6` (line); Copper `2d4..24d4` (line) |
| **Secondary Metallic Gas Breaths** | `dragon_brass`, `dragon_bronze`, `dragon_copper`, `dragon_silver` | Missing secondary gas modes | Brass: Sleep Gas (`asleep`, Will); Bronze: Repulsion Gas (`forced_flee`, Will, `compulsion`+`mind_affecting`); Copper: Slow Gas (`slowed`, Fort); Silver: Paralyzing Gas (`paralyzed`, Fort) — all `1d6 + age` rounds |
| **Legacy Singular `breathWeapon`** | All 10 SRD True Dragons | Legacy `breathWeapon` without size range scaling | Evicted completely; all 10 use canonical `breathWeapons[]` with RAW `rangeFtBySize` + `effectTags` |
| **Ability Score Deltas (Higher Ages)** | All 10 SRD True Dragons | Same copy-pasted delta curve | Species-specific SRD per-tier ability tables |
| **Innate Sorcerer Casting & Loadouts** | All 10 SRD True Dragons | Missing `innateCasterLevel` & `innateSpellLoadout` | Species-specific RAW Sorcerer CL + thematic `innateSpellLoadout` (`guaranteedSpells` + `weightedPool`) |
| **SLA Unlocks (`slaUnlocksByTier`)** | All 10 SRD True Dragons | Empty | All 24 existing SRD spells + 7 new combat dragon SLAs wired now; 13 utility/scheduled SLAs explicitly handed off in `docs/MILESTONES.md` (see §6) |
| **Movement, Class Skills, LA & Special Qualities** | 9 SRD dragons (`gold` partial) | Missing swim/burrow/climb/fly-by-size speeds, class skills, Wyrmling–Juvenile LA, special qualities, `sourceOrigin: "srd"` | Full RAW movement speeds, class skills, special quality bundles (Water Breathing, Icewalking, Spider Climb, Cloudwalking, Alternate Form), LA, and `sourceOrigin: "srd"` |
| **Non-SRD Dragons (`dragon_iron`, `dragon_purple`)** | `dragon_iron`, `dragon_purple` | Preserved Myn benchmarks; `dragon_purple` has 1 parity finding | Preserve non-SRD stats & Myn benchmarks 100%; wire `DND35E_RULE_KEY.IgnoreSkillSizePenaltyHide`, live `frightfulPresence`, `innateCasterLevel`, and thematic `innateSpellLoadout` |
| **Wyvern (`wyvern.json`)** | `wyvern.json` | Already SRD-accurate except missing `improved_grab` on `talon` | Add `improved_grab` on-hit rider to `talon` |

---

## 4. Three-Tier & Declarative Purity Check

- **Tier 1 Console (`src/systems/`, `src/ai/`):**
  - `src/systems/status/status_condition_semantics.ts`: Project `forcedFleeSourceEntityId?: EntityId` on `ResolvedActorConditionSemantics` from active non-suspended `causesForcedFlee` status effects.
  - `src/systems/ai.system.ts` + `src/ai/flee.behavior.ts`: Pass `threatEntityId` from `forcedFleeSourceEntityId` so any forced-flee actor flees directly away from its source entity (falling back to nearest hostile).
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):**
  - `protocol_keys.constants.ts`: Register `DND35E_RULE_KEY.IgnoreSkillSizePenaltyHide`.
  - `dnd35e_ruleset.ts`: Expand `condition:*` tags from `sys.conditionEffects[condId].grantedTags` inside `getActorConditionFlagIds`.
  - `types/system/creature_system.types.ts` + `races.ts`: Evict legacy singular `breathWeapon`; add reusable `DnD35SpellLoadoutSchema` (`innateSpellLoadout`) and `effectTags` on `DnD35BreathWeaponModeSchema`.
  - `families/dragon_tier_effects.ts`: Add `resolveActiveProgressionTier(dndData, raceDef)`, scale base `naturalWeapons` dice by `tier.sizeCategory`, remove legacy `raceDef.breathWeapon` fallback.
  - `families/dragon_synthesizer.ts` & `archetype_resolver.ts`: Preserve `ageCategoryId`, route through `resolveDragonTierSnapshot`, gate `DR_BYPASS_KEY.Magic` on `tier.damageReduction !== undefined`, pass `activeTier` to `collectRaceSlaUnlocks`, and hydrate NPC `spellbooksByClass` (including `innateCasterLevel` + `resolveWeightedSpellLoadout`).
  - `magic/spell_loadout_resolver.ts`: New pure deterministic SPOC resolving `guaranteedSpells` + `weightedPool` via `rng.getWeightedValue` against `classDef.progression[CL].spellsKnown`.
  - `progression/ledger_features_spells.ts`: Wire `tier.innateCasterLevel` / `innateCastingClassId` stacking with matching class levels.
  - `combat/proximity_aura_resolver.ts`: Project canonical Frightful Presence aura when `activeTier?.frightfulPresence === true`.
  - `combat/breath_weapon_resolver.ts`: Add `hasActorImmunity` gate, contextual save DAG evaluation, and safe Console-flag vs. D&D-condition separation.
  - `cartridge/dnd35e_dag_adapter.ts`, `effect_bundle.ts`, `ledger_resource_pools.ts`, `sla_scaling.ts`, `invariant_scaling.ts`, `roll_intervention.ts`: Route age-tier lookup through `resolveActiveProgressionTier`.
- **Tier 3 JSON (`public/data/rulesets/dnd35e/`):**
  - All 10 SRD True Dragons + `dragon_iron`/`dragon_purple` (`innateSpellLoadout`) + `wyvern.json` + `conditions/{frightened,panicked}.json` (`"condition:forced_flee"`) + 7 high-impact combat dragon SLA spells (`dominate_person`, `sunburst`, `gust_of_wind`, `reverse_gravity`, `spider_climb`, `insect_plague`, `wall_of_ice`).
- **"New Content Mod" Litmus Test:** *If a campaign author adds `dragon_amethyst.json` or `nymph.json` tomorrow with innate casting, a weighted spell loadout, multi-mode breath weapons (including `forced_flee`), and `frightfulPresence: true`, do they edit any `.ts` file?* **NO — zero `.ts` edits and zero dragon-color branching anywhere.**

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| **Evicting legacy singular `race.breathWeapon`** | Verified 0 callers outside the 10 SRD dragons (`races.ts`, `dragon_tier_effects.ts`, `creature_system.types.ts`). | Validator (`scripts/run-validator.ts`), content parity scanner (`scripts/audit-content-parity.ts`), campaign editor forms (no dead duplicate field!). | `feats_registry_and_mechanics.test.ts` (uses real `dragon_red`, which still emits `trait:special_attack` via `race.breathWeapons[]`). |
| **Extending Tier 1 `forced_flee` (`forcedFleeSourceEntityId`, `fleeBehavior` `threatEntityId`) + adding `condition:forced_flee` to `frightened`/`panicked`** | `applyStatusEffect` (already stores `sourceEntityId`!), `breath_weapon_resolver.ts`, `proximity_aura_resolver.ts`, Turn Undead (`pool_ability_resolver.ts`), psionic `aversion`. | `ai.system.ts:585`, `dnd35e_ruleset.ts` (`getActorConditionFlagIds`). | Existing tests checking `frightened`/`panicked` AI behavior: verify none expect frightened enemies to stand and attack instead of fleeing! |
| **Fixing SRD Dragon tables + adding `ageCategoryId` + `resolveActiveProgressionTier` SPOC** | `synthesizeDragonFromRaceTier`, `hydrateArchetypeData`, `dragon_*.json`. | `effect_bundle.ts`, `dnd35e_dag_adapter.ts`, `ledger_resource_pools.ts`, `sla_scaling.ts`, `invariant_scaling.ts`, `roll_intervention.ts`, `proximity_aura_resolver.ts`, `save.ts`, `realms-of-shroudgarde/entities.json` (`dragon_red_very_old`). | `bestiary_races_templates.test.ts` & `myn_dragon_benchmarks.test.tsx` (verified all asserted values match RAW SRD); `CONTENT_PARITY_REPORT.md` (`1 → 0`). |
| **Adding `innateCasterLevel` + `resolveWeightedSpellLoadout` SPOC** | `level_ledger.ts`, `archetype_resolver.ts`, `dnd35e_spawn_hydrator.ts`. | `spellbooksByClass['sorcerer']`, Quickcast UI, hotbar, save/load round-trip (known spells persisted as plain `string[]`!). | Reusable across future bestiary casters (Nymph, Rakshasa, Planetar, Couatl, NPC casters) with zero duplication. |
| **Explicit M242 vs. M246–M249 Spell Handoffs** | `docs/MILESTONES.md`. | `public/data/rulesets/dnd35e/spells/`, `system_content_spell_ids_*.ts`. | Every deferred SRD dragon SLA spell is explicitly assigned to its spell-school milestone (M246/M248/M249), and stale M236 handoffs already built in M241 (`teleport`, `true_seeing`, `unholy_aura`, `detect_evil`, `unholy_blight`) are cleaned up for accuracy. |

---

## 6. Confirmed Scope & Spell Responsibility Breakdown (`docs/MILESTONES.md` Sync)

Based on User confirmation of Q1–Q3:

- **M242 (True Dragon Races Parity — This Milestone):**
  - Wire all **24 existing** SRD dragon SLA spells (`darkness`, `plant_growth`, `suggestion`, `command_plants`, `locate_object`, `find_the_path`, `discern_location`, `fog_cloud`, `control_weather`, `speak_with_animals`, `endure_elements`, `control_winds`, `detect_thoughts`, `control_water`, `stone_shape`, `transmute_rock_to_mud`, `bless`, `foresight`, `feather_fall`, `polymorph`, `alter_self`, `detect_magic`, `charm_monster`, `create_water`).
  - Author **7 high-impact combat dragon SLA spells** now: `dominate_person` (Green), `sunburst` (Gold), `gust_of_wind` (White), `reverse_gravity` (Silver), `spider_climb` (Copper), `insect_plague` (Black), `wall_of_ice` (White).
- **Explicit M242 Handoffs to Update in `docs/MILESTONES.md`:**
  - **M246 (Conjuration, Necromancy, Universal):** Add `create_food_and_water` (Bronze), `freezing_fog` (White), `summon_djinni` (Brass), and attach `dragon_copper` to already-listed `wall_of_stone`. *(Also note `teleport` from M236 was already completed in M241.)*
  - **M247 (Abjuration & Divination):** Zero new missing dragon SLAs. *(Also note `true_seeing`, `unholy_aura`, `detect_evil` from M236 were already completed in M241.)*
  - **M248 (Evocation, Enchantment & Illusion):** Add `charm_reptiles` (Black), `geas_quest` (Gold), `ventriloquism` (Blue), `hallucinatory_terrain` (Blue), `veil` (Blue), `mirage_arcana` (Blue). *(Also note `unholy_blight` from M236 was already completed in M241.)*
  - **M249 (Transmutation):** Add `corrupt_water` (Black), `transmute_mud_to_rock` (Copper), `move_earth` (Copper), and attach `dragon_{black,green,bronze,gold}` to already-listed `water_breathing`.

---

## 7. Task-Specific Research Considerations *(Self-Extending — Verified)*

- [x] **1. Myn Benchmark Invariants vs. Base Natural-Weapon Dice Scaling:** Verified `myn_dragon_benchmarks.test.tsx` and `dragons_and_breath_weapons.test.ts` — scaling base Bite/Claw dice by `tier.sizeCategory` in `resolveDragonTierSnapshot` matches `dragon_synthesizer.ts` and RAW SRD without conflicting with Myn assertions.
- [x] **2. Deterministic Weighted Spell Loadout & Save Stability:** `resolveWeightedSpellLoadout` runs once at NPC hydration using `rng.getWeightedValue` (seeded ROT.RNG) and writes concrete `knownSpellIds: string[]` into `DnD35EntityData` — so saving/loading never re-rolls a spawned dragon's spells!
- [x] **3. Forced-Flee Source Priority Without Regressing Existing Fear Tests:** `fleeBehavior` checks `params.threatEntityId` first (if alive and on the same map), then falls back to nearest hostile; we will verify all existing combat/AI tests once `"condition:forced_flee"` is added to `frightened.json`/`panicked.json`.
- [x] **4. Evicting Legacy `race.breathWeapon` Cleanly:** Confirmed zero callers outside the 10 SRD dragons (`races.ts`, `dragon_tier_effects.ts`, `creature_system.types.ts`) — full eviction keeps schemas and editor forms single-path.
- [x] **5. Exact RAW SRD Table Verification:** In Phase 2, every single per-tier value (HD, Size, NA, Ability Scores, DR, SR, CR, Caster Level, Breath Dice, Movement Speeds, LA, Class Skills, Special Qualities, SLAs) for all 10 SRD True Dragons will be cross-checked against SRD sources (`srd.dndtools.org` / `realmshelps.net` / `d20srd.org`) before writing JSON.
