# Milestone 236 — Phase 1 Research Notes: Foundation Taxonomy, Domains, Deities & Ruleset Tables

> **Scope (`docs/MILESTONES.md`):**
> - **Task 236.1 — Creature Types, Subtypes & Templates:** `creature_types/` (15), `subtypes/` (21), `templates/` (16).
> - **Task 236.2 — Domains, Deities & Ruleset Tables:** `domains/` (22), `deities/` (37), plus 8 top-level tables (`familiars.json`, `leadership.json`, `command_authority.json`, `stage_tables.json`, `species_compatibility.json`, `demographic_profiles.json`, `settlement_categories.json`, `reincarnate_tables.json`).
> - **Total Footprint:** 111 JSON files in 5 directories + 8 top-level tables (~315 KB).
> - **Authoritative SRD Order:** `srd.dndtools.org` → `realmshelps.net` → `new.dndtools.org` → `dndtools.one`.

---

## 1. Inventory & Parity Gap Audit (Automated + Deep Manual SRD Inspection)

### 1.1 Automated M235 Baseline Findings Routed to M236 (9 Total)

| # | File | Finding Kind | Current JSON | Root Cause |
| --- | --- | --- | --- | --- |
| 1 | `subtypes/incorporeal.json` | `engine-primitive-gap` | `ruleOverrides: [{ ruleKey: "auto_succeed_move_silently", value: true }]` | Zero consumer in `src/rulesets/dnd35e/`. `spatial/stealth_resolver.ts:147` (`computeStealthCheckRoll`) rolls d20 normally without checking a rule override, and `DND35E_RULE_KEY` has no entry for it. |
| 2 | `templates/wyrm_of_war.json` | `dead-tag` | `grantedTags: ["archetype:wyrm_of_war"]` | Unregistered `archetype:` namespace with zero consumer in `src/`. (The template's actual mechanics — `bonusFeatPerNHitDice: 4`, `bonusFeatSlotCategory`, `grantsWeaponProficiencies`, `grantsArmorProficiencies` — are already structured and tested in `myn_dragon_benchmarks.test.tsx`.) |
| 3 | `domains/death.json` | `hollow-pool` | `domain_death_touch` (`maxBase: 1`, no `poolAction`) | Death Touch (SRD: melee touch attack, roll `1d6` per cleric level; if total ≥ target's current HP, target dies; death effect) has no `poolAction`. |
| 4 | `domains/destruction.json` | `hollow-pool` | `domain_destruction_smite` (`maxBase: 1`, no `poolAction`) | Destruction Smite (SRD: `+4` attack, `+cleric level` damage on a single melee attack, any target) has no `poolAction`. Existing `arm_smite` supports `attackAbility` but lacks a fixed attack bonus (`fixedAttackBonus: 4`) and `collectActiveSmiteProfiles` doesn't scan domains yet. |
| 5 | `domains/strength.json` | `hollow-pool` | `domain_feat_of_strength` (`maxBase: 1`, no `poolAction`) | Feat of Strength (SRD: free action, enhancement bonus to Strength equal to cleric level for 1 round, 1/day) has no `poolAction`. Existing `status_buff` already handles self buffs with `valueFormula` modifiers! |
| 6 | `creature_types/ooze.json` | `unrecognized-immunity` | `immunities: [..., "gaze_attacks", "visual_illusions"]` | Not in `DND35E_IMMUNITY_KEY` or `protocol_tag_validator.ts`. Oozes are sightless (`trait:sightless` already exists in `DND35E_TRAIT_TAG.Sightless`!). |
| 7 | `creature_types/undead.json` | `unrecognized-immunity` | `immunities: [..., "nonlethal_damage"]` | Non-canonical alias; engine/validator canonical token is `"nonlethal"`. |
| 8 | `subtypes/incorporeal.json` | `unrecognized-immunity` | `immunities: ["nonmagical_attacks"]` | Non-canonical token. Engine already enforces incorporeal immunity to nonmagical attacks via `subtype:incorporeal` in `combat_exchange_roll_phase.ts:118` and `dag_resolver.ts`. |
| 9 | *(cross-cutting in 5 creature types)* | **Silent RAW Bug (missed by scanner)** | `"stun"` in `undead`, `construct`, `ooze`, `plant`, `elemental` | `DND35E_IMMUNITY_KEY.Stunning = 'stunning'` (`protocol_keys.constants.ts:794`) and `spell_cast_units.ts:512` check `imm.includes('stunning')`! Because all 5 creature types wrote `"stun"` instead of `"stunning"`, **none of them are actually immune to stunning in live combat!** |

---

### 1.2 Deep Manual SRD & Structural Findings Beyond the Automated Scanner

#### A. `creature_types/` (15 files)
- **Live Stunning Immunity Bug (5 files):** `undead.json`, `construct.json`, `ooze.json`, `plant.json`, `elemental.json` all use `"stun"` instead of canonical `DND35E_IMMUNITY_KEY.Stunning` (`"stunning"`).
- **Missing Core SRD Immunities:**
  - `undead.json`: missing `"mind_affecting"`, `"fatigue"`, `"exhaustion"` (SRD Undead traits); uses `"nonlethal_damage"` instead of `"nonlethal"`.
  - `construct.json`: missing `"fatigue"`, `"exhaustion"`, `"nonlethal"`, `"ability_drain"`, `"energy_drain"` (SRD Construct traits).
  - `ooze.json`: missing `"mind_affecting"`, `"polymorph"` (SRD Ooze traits); lacks `"trait:sightless"` (`DND35E_TRAIT_TAG.Sightless`) to back its gaze/visual-illusion immunity cleanly.
  - `plant.json`: missing `"polymorph"` (SRD Plant traits).
- **Remaining 10 creature types** (`aberration`, `animal`, `dragon`, `fey`, `giant`, `humanoid`, `magical_beast`, `monstrous_humanoid`, `outsider`, `vermin`): HD, BAB, good saves, skill points, darkvision/low-light, and proficiencies match SRD 3.5e cleanly.

#### B. `subtypes/` (21 files)
- `incorporeal.json`: `auto_succeed_move_silently` has zero consumer; `"nonmagical_attacks"` is non-canonical.
- `swarm.json`: already cleanly wired (`traitBundles`, `incomingDamageMultipliers`, `immune_to_single_target_spells`).
- **Missing Subtype Definitions Referenced by `templates/`:**
  - `half_celestial.json` and `half_fiend.json` declare `"addSubtypes": ["native", ...]`, but `subtypes/native.json` does **not** exist in `subtypes/`!
  - `phrenic.json` declares `"addSubtypes": ["psionic"]`, and `DND35E_SUBTYPE_TAG.Psionic` exists, but `subtypes/psionic.json` does **not** exist in `subtypes/`!
  - `ghost.json`, `lich.json`, `vampire.json` declare `"addSubtypes": ["augmented_humanoid"]`, whereas `subtypes/augmented.json` exists (`"augmented"`).
- **Bare metadata tags in alignment/aquatic subtypes:** `aquatic.json` has `"amphibious_or_water_breathing"` (engine uses canonical `trait:water_breathing`), while `chaotic`/`evil`/`good`/`lawful` carry `"weapons_*_aligned"` (note: SRD states alignment-subtyped creatures' natural & wielded weapons overcome aligned DR — can be backed declaratively via `weapon_bypass:<alignment>` or `trait:water_breathing`!).

#### C. `templates/` (16 files)
- **`half_celestial.json` & `half_fiend.json`:**
  - Missing `slaUnlocksByHd` even though `templates.ts:302`, `sla_scaling.ts:141`, and `dnd35e_validator.ts:468` **already implement `template.slaUnlocksByHd`**!
  - Existing spell availability check:
    - Half-Celestial SRD SLAs already in `spells/`: `protection_from_evil` (1 HD, 3/day), `bless` (1 HD, 1/day), `aid` (3 HD), `cure_serious_wounds` (5 HD), `neutralize_poison` (5 HD), `holy_smite` (7 HD), `remove_disease` (7 HD), `dispel_evil` (9 HD), `holy_word` (11 HD), `holy_aura` (13 HD, 3/day), `resurrection` (19 HD). *(Missing in `spells/`: `detect_evil`, `hallow`, `mass_charm_monster`, `summon_monster_ix`.)*
    - Half-Fiend SRD SLAs already in `spells/`: `darkness` (1 HD, 3/day), `desecrate` (3 HD), `poison` (7 HD, 3/day), `contagion` (9 HD), `blasphemy` (11 HD), `horrid_wilting` (15 HD), `destruction` (19 HD). *(Missing in `spells/`: `unholy_blight`, `unholy_aura`, `unhallow`, `summon_monster_ix`.)*
  - Missing `hdScalingByHd` for SRD DR scaling (`5/magic` at 1–11 HD → `10/magic` at 12+ HD — `templates.ts:332` already supports `hdScalingByHd`, just like `celestial.json` & `fiendish.json`!).
  - Missing Smite Evil / Smite Good `specialQualityBundles` (currently only bare tag `"smite_evil"` / `"smite_good"`).
- **`lich.json`:**
  - Missing `"polymorph"` in `immunities` (SRD Lich: *"Immunity to cold, electricity, polymorph, and mind-affecting attacks"*).
  - Has `"spellResistanceBonus": 15` — **non-SRD!** SRD Liches do **not** have Spell Resistance (checked `srd.dndtools.org` / MM p. 166; zero tests assert Lich SR 15).
- **`zombie.json`:** uses bare `"single_actions_only"` in `grantedTags` instead of canonical `DND35E_TRAIT_TAG.SingleActionsOnly` (`"trait:single_actions_only"`).
- **`wyrm_of_war.json`:** dead `"archetype:wyrm_of_war"` tag; remove or keep zero dead tags.

#### D. `domains/` (22 files)
1. **5 Hollow Granted Power Pools (3 flagged by M235 + 2 masked by passive fields):**
   - `death.json`: `domain_death_touch` (no `poolAction`).
   - `destruction.json`: `domain_destruction_smite` (no `poolAction`).
   - `strength.json`: `domain_feat_of_strength` (no `poolAction`).
   - `travel.json`: `domain_freedom_of_movement` has `maxBase: 1` (SRD: **1 round per cleric level per day** → `maxBase: 0, perClassLevel: 1`!) and **no `poolAction`** (missed by M235 because `classSkillsAdded: ["survival"]` made it look non-hollow). `DND35E_TRAIT_TAG.FreedomOfMovement` (`trait:freedom_of_movement`) already exists!
   - `animal.json`: `domain_speak_with_animals` has **no `poolAction`** (missed by M235 because `classSkillsAdded: ["knowledge_nature"]`). `spells/speak_with_animals.json` already exists!
2. **Passive Granted Power with Zero Engine Consumer:**
   - `magic.json`: *"Use spell completion and spell trigger devices as a wizard of one-half your cleric level (min 1)"* only emits `grantedTags: ["domain:magic"]` with **zero** consumer in `src/`. `equipment/weapon_scaling.ts:151` (`resolveMagicItemActivation`) and `magic/spell_cast_resolver.ts:1468` (`resolveDnD35eSpellItemEffect`) are the canonical magic-item activation SPOCs.
3. **12 Duplicate Placeholder Spells Across 9 Domains (all 12 SRD replacements currently missing from `spells/`):**
   - `air`: L2 `gaseous_form` (SRD: *Wind Wall*), L8 `control_winds` (SRD: *Whirlwind*)
   - `animal`: L4 `hold_animal` (SRD: *Summon Nature's Ally IV*), L8 `animal_shapes` (SRD: *Summon Nature's Ally VIII*)
   - `earth`: L5 `earthquake` (SRD: *Wall of Stone*)
   - `evil`: L4 `desecrate` (SRD: *Unholy Blight*), L8 `blasphemy` (SRD: *Unholy Aura*)
   - `fire`: L4 `fire_storm` (SRD: *Wall of Fire*)
   - `knowledge`: L5 `legend_lore` (SRD: *True Seeing*)
   - `plant`: L5 `control_plants` (SRD: *Wall of Thorns*)
   - `travel`: L5 `dimension_door` (SRD: *Teleport*)
   - `water`: L3 `control_water` (SRD: *Water Breathing*)
   - **Verified:** 0 of those 12 SRD spells currently exist in `public/data/rulesets/dnd35e/spells/`. Adding spell JSONs belongs to the Spell Audit milestones (M247–M250) unless we explicitly choose to author those 12 domain spells now or track them as explicit M247–M250 handoff items.

#### E. `deities/` (37 files)
- All 37 deities have valid alignments, domains, favored weapons, `tagAffinities`, `tabooTags`, `deedReactionRules`, and 2 `favorTierBoons` (`favored` + `chosen`).
- **19 PHB core deities** have populated `prayerInterventions` (`favoredAid`, `chosenAid`, `anathemaRebuke`).
- **18 non-PHB deities** (`aasterinian`, `afflux`, `astilabor`, `bahamut`, `chronepsis`, `doresain`, `evening_glory`, `falazure`, `garyx`, `hlal`, `ilsensine`, `io`, `kurtulmak`, `lolth`, `orcus`, `tamara`, `tiamat`, `zuoken`) have **no `prayerInterventions`**.
- Checked `src/systems/religion.system.ts:1343-1379`: when `prayerInterventions` is absent, praying falls back cleanly to `'prayer_quiet'` (no crash, grants `+5` favor, emits whisper) — however, devotees of those 18 deities at `favored`/`chosen` tier receive **zero active prayer aid** and **zero anathema rebuke** compared to PHB deities.

#### F. 8 Top-Level Ruleset Tables
- `familiars.json`: 17 entries (10 core SRD familiars, 2 improved familiars, 5 psicrystals); all `creatureRaceId` resolve to valid `races/*.json`; all master bonuses and L1–20 `masterLevelProgression` match PHB p. 52–53 RAW. (Note: `lizard` proxies `toad`, `homunculus_improved` proxies `hawk`, `pseudodragon_improved` proxies `dragon_copper`, psicrystals proxy `rat` — valid until dedicated monster races exist in M237–M239.)
- `reincarnate_tables.json`: 12 entries covering 1–100 with zero gaps/overlaps, all `raceId` valid, physical modifiers match PHB p. 270 RAW.
- `leadership.json`, `command_authority.json`, `stage_tables.json`, `species_compatibility.json`, `demographic_profiles.json`, `settlement_categories.json`: schema-valid, 0 M235 findings, actively consumed by their respective Tier 2/Tier 1 systems.

---

## 2. Console Generalization & Anti-Silo Trade-Off Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Domain Death Touch (`death.json`) | New declarative Tier 2 `poolAction` kind: `melee_touch_hp_threshold_death` (in `DnD35PoolActionDescriptorSchema`) | Reusable for any HP-threshold touch death/slay effect (Death domain, Assassin/Blackguard variants, campaign monster powers, future *Power Word* style pool abilities) with zero domain-ID checks. | Keep in Tier 2 (`dnd35e`) rather than Tier 1 Console because d20 touch AC, dice-per-level scaling, and `DND35E_IMMUNITY_KEY.DeathEffects` are D&D 3.5e ruleset laws. | **Generalize at Tier 2** (`poolAction` kind) |
| Destruction Smite (`destruction.json`) & Half-Celestial/Half-Fiend Smite | Extend Tier 2 `DnD35SmiteProfileSchema` with optional `fixedAttackBonus` + extend `collectActiveSmiteProfiles` to scan `domains` and `templates`/`specialQualityBundles` | Reuses the exact existing Smite pipeline (`arm_smite` + `resolveSmiteAndChargeContext`) across classes, feats, domains, AND templates with zero parallel combat paths. | Do not invent a separate `domain_smite` action or push smite math to Tier 1 Console. | **Extend Tier 2 SPOC** (`DnD35SmiteProfile` + `collectActiveSmiteProfiles`) |
| Animal Domain `speak_with_animals` (`animal.json`) & future SLA-backed domain/feature pools | New declarative Tier 2 `poolAction` kind: `cast_sla_spell` (delegating to existing `executeDnD35eSpellCast` with `bypassSlotSpend: true` & `casterLevelSource`) | Immediately powers `domains/animal.json` (`speak_with_animals`) AND any future domain, prestige class, or item pool that grants a 1/day spell-like activation without duplicating spell resolution. | Don't duplicate `slaUnlocksByHd` (which creates standalone `sla:<spellId>` pools); `cast_sla_spell` specifically backs an already-declared `ResourcePoolDescriptor` on a domain/feature. | **Generalize at Tier 2** (`cast_sla_spell` poolAction) |
| Strength Domain (`strength.json`) & Travel Domain (`travel.json`) | Reuse existing Tier 2 `status_buff` `poolAction` (adding optional `valueFormula` resolution on `status_buff` modifiers if not yet evaluated, plus `grantedTags: ["trait:freedom_of_movement"]`) | Zero new `poolAction` kinds! `status_buff` already handles self buffs, duration, `sourcePath` revocation, `modifiers`, and `grantedTags`. | Keep `status_buff` focused on timed self/ally buffs; do not bloat it with attack rolls or spell casting. | **Reuse & Slightly Extend Tier 2 SPOC** (`status_buff`) |
| Incorporeal silent movement (`subtypes/incorporeal.json`) | Canonical `DND35E_RULE_KEY.AutoSucceedMoveSilently` (`'auto_succeed_move_silently'`) honored inside `stealth_resolver.ts` (`computeStealthCheckRoll` / opposed Listen checks) | Any subtype, spell, item, or template (e.g., *Silence* boots, ghostly mounts, custom campaign spirits) can declare the same `RuleOverride` without checking `subtype:incorporeal`. | Keep inside Tier 2 `stealth_resolver.ts` (Move Silently / Listen are D&D 3.5e skills, not generic Console physics). | **Wire Tier 2 `RuleOverride` SPOC** |
| Magic Domain wizard scroll/wand equivalence (`domains/magic.json`) | Canonical `DND35E_RULE_KEY.MagicItemEffectiveCasterClass` (e.g., `{ classId: 'wizard', levelDivisor: 2, minLevel: 1 }`) or typed helper consumed by `resolveMagicItemActivation` / item activation | Reusable by Magic domain, Artificer/Spellthief/factotum-style prestige features, and custom homebrew domains without hardcoding `domain:magic`. | Don't rewrite the whole consumable pipeline; add a clean helper `resolveActorMagicItemActivationContext(state, actorId, spellId, activationType)` that feeds existing `resolveMagicItemActivation`. | **Wire Tier 2 `RuleOverride` + Helper SPOC** |
| Sightless gaze/visual-illusion immunity (`creature_types/ooze.json`) | Canonical `DND35E_TRAIT_TAG.Sightless` (`trait:sightless`) + canonical immunity keys (`gaze_attacks`, `visual_illusions` OR normalized via `trait:sightless` in gaze/illusion checks) | Already partially exists as `DND35E_TRAIT_TAG.Sightless`! Making gaze/visual-illusion checks respect `trait:sightless` (and registering canonical immunity keys if needed) works for Oozes, Grimlocks, blinded creatures, and custom sightless monsters. | Don't create one-off `ooze` checks; tie to `trait:sightless` and canonical immunity keys. | **Consolidate on Tier 2 Trait + Immunity SPOC** |
| Non-PHB Deity `prayerInterventions` (`deities/*.json`) | Pure Tier 3 JSON data authoring using existing `DeityDefinition.prayerInterventions` (`ConsequenceAction[]`) | Zero engine changes; brings all 37 deities to 100% gameplay parity in `religion.system.ts`. | Do not add hardcoded fallback buffs in `religion.system.ts` when data authoring cleanly expresses each deity's flavor (e.g., Bahamut radiance/protection vs. Orcus negative energy/fear). | **Tier 3 Data Parity** (confirm with user) |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Canonical SPOC Owner | Current State / Fragmentation Found | Action Needed |
| --- | --- | --- | --- |
| Immunity key registry & checks | `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` (`DND35E_IMMUNITY_KEY`) + `scripts/shared/protocol_tag_validator.ts` | `DND35E_IMMUNITY_KEY` has `'stunning'`, `'fatigue'`, `'exhaustion'`, `'mind_affecting'`, `'ability_drain'`, `'energy_drain'`, etc., while `creature_types/` used non-canonical `'stun'`, `'nonlethal_damage'`, `'gaze_attacks'`, `'visual_illusions'`. Also `'nonlethal'` & `'polymorph'` are used in JSON/validator but missing from `DND35E_IMMUNITY_KEY`. | Add `Nonlethal`, `Polymorph` (and if desired `GazeAttacks` / `VisualIllusions` or unify on `trait:sightless`) to `DND35E_IMMUNITY_KEY`; fix all 5 creature type JSONs (`stun` → `stunning`, `nonlethal_damage` → `nonlethal`, add missing SRD immunities). |
| Pool ability dispatch | `src/rulesets/dnd35e/combat/pool_ability_resolver.ts` + `DnD35PoolActionDescriptorSchema` | Handles 25+ declarative `poolAction` kinds (`arm_smite`, `status_buff`, `roll_reroll`, `turn_or_rebuke_undead`, etc.), leaving 5 domain pools without `poolAction`. | Add `melee_touch_hp_threshold_death` and `cast_sla_spell` kinds; verify `status_buff` resolves `valueFormula` cleanly for Feat of Strength; wire all 5 domains in JSON. |
| Smite profile collection & resolution | `src/rulesets/dnd35e/combat/combat_acf_riders.ts` (`collectActiveSmiteProfiles`, `resolveSmiteAndChargeContext`) | Scans class `featureDetails` and `feats`, **misses** `domains[].grantedPowerBundle` and `templates[].specialQualityBundles`; lacks `fixedAttackBonus` for Destruction Smite (`+4`). | Extend `collectActiveSmiteProfiles` to scan active domains and applied templates; add optional `fixedAttackBonus` to `DnD35SmiteProfileSchema`. |
| Stealth / Move Silently resolution | `src/rulesets/dnd35e/spatial/stealth_resolver.ts` (`computeStealthCheckRoll`) | Computes `rollD20('skill_check', totalMod)` with zero check for `auto_succeed_move_silently`. | Register `DND35E_RULE_KEY.AutoSucceedMoveSilently` and short-circuit `computeStealthCheckRoll` for `'move_silently'` when active (returning auto-success / unhearable sentinel or skipping Listen detection cleanly). |
| Magic item activation (`spell_trigger` / `spell_completion`) | `src/rulesets/dnd35e/equipment/weapon_scaling.ts` (`resolveMagicItemActivation`) & `src/rulesets/dnd35e/magic/spell_cast_resolver.ts` | Pure `resolveMagicItemActivation` takes boolean `userHasSpellOnList` + `casterLevel`, with no actor-level SPOC reading `RuleOverride`s like Magic domain's 1/2-level wizard equivalence. | Add an actor-aware SPOC helper in `equipment/weapon_scaling.ts` (or `magic/item_activation.ts`) honoring `DND35E_RULE_KEY.MagicItemEffectiveCasterClass` and wire `domains/magic.json` to emit that `RuleOverride`. |
| Template SLA & HD-scaling resolution | `src/rulesets/dnd35e/templates.ts` (`computeTemplateSrPrAndAbilitiesAtHd`, `resolveTemplateHdMatrixEntry`) & `src/rulesets/dnd35e/magic/sla_scaling.ts` | Already fully implemented and validated by `dnd35e_validator.ts:468`! Just unused by `half_celestial.json` and `half_fiend.json`. | Populate `hdScalingByHd` and `slaUnlocksByHd` (for existing spells) + `specialQualityBundles` on `half_celestial.json` & `half_fiend.json`. |
| Subtype registry | `public/data/rulesets/dnd35e/subtypes/*.json` + `src/rulesets/dnd35e/system_content_files.ts` | `native` and `psionic` subtypes are referenced by `templates/` (`half_celestial`, `half_fiend`, `phrenic`) but lack JSON files; `augmented_humanoid` is used by `ghost`/`lich`/`vampire` where `subtypes/augmented.json` is canonical. | Add `subtypes/native.json` and `subtypes/psionic.json` (register in `system_content_files.ts`), and normalize `augmented_humanoid` → `augmented` (verifying no test breaks). |

---

## 4. Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)

| Tier | Planned Changes | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- |
| **Tier 1 (Core Console)** | **Zero changes.** All mechanisms are D&D 3.5e ruleset laws or Tier 3 data. | Yes — Console stays 100% ruleset-agnostic. |
| **Tier 2 (D&D 3.5e Cartridge)** | 1) Register canonical `DND35E_RULE_KEY` / `DND35E_IMMUNITY_KEY` entries.<br>2) Add generic `poolAction` kinds (`melee_touch_hp_threshold_death`, `cast_sla_spell`) + `fixedAttackBonus` on `DnD35SmiteProfileSchema` + scan domain/template bundles in `collectActiveSmiteProfiles`.<br>3) Wire `auto_succeed_move_silently` in `stealth_resolver.ts`.<br>4) Wire `MagicItemEffectiveCasterClass` `RuleOverride` in magic-item activation SPOC.<br>5) Add `native` and `psionic` to `SUBTYPE_FILE_IDS` in `system_content_files.ts`. | **Yes!** If a campaign author creates a brand-new "Void Touched" subtype with `auto_succeed_move_silently`, a "Reaper" domain with `melee_touch_hp_threshold_death`, a "Warforged" template with `stunning`/`nonlethal`/`fatigue` immunities, or a "Rune" domain with `MagicItemEffectiveCasterClass` (`sorcerer`, divisor 2), they edit **JSON only** — zero `.ts` edits! |
| **Tier 3 (System Content JSON)** | Fix `creature_types/` (5 files), `subtypes/` (`incorporeal`, `aquatic`, alignment subtypes + new `native.json`, `psionic.json`), `templates/` (`wyrm_of_war`, `lich`, `zombie`, `ghost`, `vampire`, `half_celestial`, `half_fiend`), `domains/` (`death`, `destruction`, `strength`, `travel`, `animal`, `magic`), and optionally `deities/` (18 non-PHB `prayerInterventions`). | **Yes!** Zero content-ID branches in `.ts`; every mechanic is parameterized purely in JSON. |

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Fix `"stun"` → `"stunning"`, `"nonlethal_damage"` → `"nonlethal"`, add missing SRD immunities on `undead`, `construct`, `ooze`, `plant`, `elemental` | `system_content_files.ts`, `DND35E_IMMUNITY_KEY`, `scripts/shared/protocol_tag_validator.ts` | `spell_cast_units.ts` (undead/constructs/oozes/plants/elementals now truly immune to stun!), `rest_recovery.ts` (undead/constructs immune to fatigue/exhaustion), `damage_vitality.ts` (nonlethal), `manifested_weapon.ts` (`mind_affecting`), M235 parity scanner (`CONTENT_PARITY_REPORT.md` & baseline drop!) | Any existing tests in `tests/dnd35e/` that test stunning/fatiguing/mind-affecting undead, constructs, oozes, or plants must be checked; campaign overrides (`default`, etc.) inherit base ruleset creature types automatically. |
| Add `subtypes/native.json` & `subtypes/psionic.json`; normalize `augmented_humanoid` → `augmented` | `system_content_files.ts` (`SUBTYPE_FILE_IDS`), `templates/{ghost,lich,vampire,half_celestial,half_fiend,phrenic}.json` | `dnd35e_validator.ts` (validates subtype refs), `dnd35e_dag_adapter.ts` (projects `subtype:native`, `subtype:psionic`, `subtype:augmented` tags & traits), character builder preview | Check tests for `augmented_humanoid` (already grepped: **0 matches** in `src/` and `tests/`!). |
| Wire `auto_succeed_move_silently` in `stealth_resolver.ts` | `DND35E_RULE_KEY`, `subtypes/incorporeal.json` | `toggleActorStealth`, periodic stealth cadence checks, opposed Listen checks, M235 scanner clears `engine-primitive-gap` | `docs/SSOT_DND35E.md` (if new export added); `tests/` live incorporeal stealth test. |
| Wire 5 domain `poolAction`s (`death`, `destruction`, `strength`, `travel`, `animal`) + `magic` `RuleOverride` | `DnD35PoolActionDescriptorSchema`, `DnD35SmiteProfileSchema`, `DND35E_RULE_KEY`, 6 domain JSONs | `pool_ability_resolver.ts`, `combat_acf_riders.ts`, `ledger_resource_pools.ts`, UI hotbar/pool activation (`dnd35e_ui_adapter`), M235 scanner clears all 3 hollow-pool findings | Check `scripts/audit-content-parity/` & re-run `bun scripts/audit-content-parity.ts` so `CONTENT_PARITY_REPORT.md` and `content_parity_baseline.json` reflect M236's cleared findings! |
| Remove non-SRD `spellResistanceBonus: 15` and add `"polymorph"` immunity on `templates/lich.json` | `templates/lich.json` | `templates.ts` (`computeTemplateSrPrAndAbilitiesAtHd`), `builder_prereq_helpers.ts` | Grepped `tests/` & `src/`: **0 tests** assert Lich SR 15. |
| Populate `hdScalingByHd` / `slaUnlocksByHd` / `specialQualityBundles` on `half_celestial.json` & `half_fiend.json` | `templates/{half_celestial,half_fiend}.json` | `templates.ts`, `sla_scaling.ts`, `dnd35e_validator.ts` (verifies every `spellId` exists in `spells/`!), UI SLA bar | Must only reference spells that already exist in `public/data/rulesets/dnd35e/spells/` (otherwise `run-validator.ts` fails!). |
| Populate `prayerInterventions` on 18 non-PHB deities (optional) | `deities/*.json` | `src/systems/religion.system.ts` (`prayAtAltarOrShrine`), `scripts/run-validator.ts` (validates `ConsequenceAction` schema) | Ensures all 37 deities have consistent `favoredAid`, `chosenAid`, and `anathemaRebuke` behavior. |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

1. **How should `auto_succeed_move_silently` behave numerically in `stealth_resolver.ts`?**
   - *Investigation:* `stealth_resolver.ts` stores `lastMoveSilentlyRoll: number` on `StealthStanceState` and compares it against an observer's Listen check (`resolveOpposedListenCheck` / `evaluateStealthDetection`). Returning a named constant (e.g., `AUTO_SUCCEED_STEALTH_TOTAL = 999` or an explicit `silentMovement: boolean` bypass in the Listen comparison + clean log text `"Move Silently: Auto (Incorporeal/Silent)"`) guarantees an incorporeal creature is never heard by Listen while keeping `StealthStanceState` 100% JSON-serializable and deterministic. Let's check exact Listen comparison sites in `stealth_resolver.ts` during Phase 2 so it cannot be beaten even by an epic-level Listen check!
2. **Does `status_buff` in `pool_ability_resolver.ts` already evaluate `valueFormula` (for Strength domain's `+cleric level` STR bonus) and `grantedTags` (for Travel domain's `trait:freedom_of_movement`)?**
   - *Investigation:* `pool_ability_resolver.ts:1268` maps `action.modifiers` to `StatModifier[]`. We must inspect lines 1270–1325 in Phase 2 to verify whether `m.valueFormula` is forwarded and whether `action.grantedTags` is projected onto the active status/actor tags while the status is active (and revoked when the 1-round buff expires!).
3. **Does `domains/travel.json`'s `freedom_of_movement` have an engine consumer for `trait:freedom_of_movement`?**
   - *Investigation:* `DND35E_TRAIT_TAG.FreedomOfMovement` is defined in `protocol_keys.constants.ts:313`, and `spells/freedom_of_movement.json` + `ring_of_freedom_of_movement` already exist. We will inspect `spells/freedom_of_movement.json` in Phase 2 so Travel domain's 1-round `status_buff` grants the exact same canonical tags/immunities (`paralysis`, grapple/web/difficult-terrain bypass) used by the spell and ring!
4. **How does `scripts/audit-content-parity.ts` interact with M236 fixes?**
   - *Investigation:* After M236 finishes, all **9 automated M236 findings** in `content_parity_baseline.json` should drop to **0**, and we should regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` + `docs/dnd35e/content_parity_baseline.json` as part of M236 so the parity dashboard stays strictly accurate.
5. **What about the 12 duplicate placeholder spells in `domains/` and the missing SLAs on `half_celestial` / `half_fiend`?**
   - *Investigation:* All 12 duplicate domain spells (*Wind Wall*, *Whirlwind*, *Summon Nature's Ally IV/VIII*, *Wall of Stone*, *Unholy Blight*, *Unholy Aura*, *Wall of Fire*, *True Seeing*, *Wall of Thorns*, *Teleport*, *Water Breathing*) and 6 missing template SLAs (*Detect Evil*, *Hallow*, *Unhallow*, *Mass Charm Monster*, *Summon Monster IX*, plus *Unholy Blight*/*Unholy Aura*) do not have JSON files in `public/data/rulesets/dnd35e/spells/` yet. Authoring 12+ brand-new spells (many needing wall/summon/teleport mechanics) could bloat M236 well beyond its Foundation Taxonomy/Domain scope, whereas M247–M250 are dedicated to the Spellbook audit.

---

## 7. Open Design Questions for User Confirmation (Before Phase 2 Plan)

1. **Duplicate Domain Spells (12 slots across 9 domains):** None of the 12 missing SRD replacement spells (*Wind Wall*, *Wall of Fire*, *Wall of Stone*, *True Seeing*, *Water Breathing*, *Teleport*, *Unholy Blight*, *Unholy Aura*, *Whirlwind*, *Wall of Thorns*, *Summon Nature's Ally IV/VIII*) exist in `spells/` yet. Should we:
   - **(A, Recommended):** Keep M236 focused on foundation taxonomy, domain granted powers, subtypes, templates, and tables — defer authoring those 12 new spell JSONs to the Spellbook milestones (M247–M250) and record a clean checklist note in `docs/MILESTONES.md` so they are swapped in as soon as each spell lands?
   - **(B):** Author all 12 missing SRD domain spell JSONs right now inside M236?
2. **18 Non-PHB Deities Missing `prayerInterventions`:** Should we populate thematic `prayerInterventions` (`favoredAid`, `chosenAid`, `anathemaRebuke`) on all 18 remaining deities (`bahamut`, `tiamat`, `lolth`, `orcus`, `io`, etc.) in M236 so all 37 deities have full parity with the 19 PHB deities, or leave them on the quiet-prayer fallback?
3. **`templates/lich.json` Non-SRD `spellResistanceBonus: 15`:** Confirmed SRD Liches have no Spell Resistance (MM p. 166) and zero tests assert it. OK to remove `spellResistanceBonus: 15` and add SRD `"polymorph"` immunity?
4. **Template `slaUnlocksByHd` on `half_celestial.json` & `half_fiend.json`:** OK to wire all **existing** SRD SLAs now (11 of 15 for Half-Celestial, 7 of 11 for Half-Fiend) + `hdScalingByHd` (DR 5/magic → 10/magic at 12+ HD) + declarative Smite Evil/Good `specialQualityBundles`, and note the remaining missing spells (*Detect Evil*, *Hallow*, *Unhallow*, *Mass Charm Monster*, *Summon Monster IX*, *Unholy Blight*, *Unholy Aura*) for M247–M250?

---

## 8. Confirmed Phase 1 Gate Decisions

- **Q1 (Confirmed):** Defer the 12 missing SRD domain replacement spells to the Spellbook milestones (M246–M249 by school) and update `docs/MILESTONES.md` task text so each school milestone explicitly tracks swapping its authored spells back into `domains/*.json`.
- **Q2 (Confirmed):** Populate thematic `prayerInterventions` (`favoredAid`, `chosenAid`, `anathemaRebuke`) on all 18 non-PHB deities (`aasterinian`, `afflux`, `astilabor`, `bahamut`, `chronepsis`, `doresain`, `evening_glory`, `falazure`, `garyx`, `hlal`, `ilsensine`, `io`, `kurtulmak`, `lolth`, `orcus`, `tamara`, `tiamat`, `zuoken`) for 100% parity with the 19 PHB deities.
- **Q3 (Confirmed):** Keep `templates/lich.json` pure 3.5e SRD (MM p. 166): remove the non-SRD `spellResistanceBonus: 15`, and add missing SRD Lich traits (`hitDieOverride: 12`, `"polymorph"` immunity, `+4` Turn Resistance, `+8` racial bonus on Hide/Listen/Move Silently/Search/Sense Motive/Spot, `crAdjustment: 2`, and `natural_limb_magic:all`). Keep FR variant liches (Banelich/Archlich/Baelnorn) and the 4-level Lich Template Class cleanly separate if ever authored later.
- **Q4 (Confirmed):** Wire all existing SRD SLAs (`11/15` Half-Celestial, `7/11` Half-Fiend) + `hdScalingByHd` (DR 5→10/magic at 12+ HD) + declarative Smite Evil/Good `specialQualityBundles`, and track the remaining missing spells in `docs/MILESTONES.md` under M246–M248.

