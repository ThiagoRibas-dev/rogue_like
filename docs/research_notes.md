# Milestone 234 Research Notes — Contagion, Environmental Vectors & Extended Splatbook Packs (Pass 2)

> **Phase 1 — Research Pass** (`AGENTS.md` §1)
> **Scope:** Task 234.1 (Opt-In Contagion, Tainted Food/Water & Environmental Exposure + Diagnosis) & Task 234.2 (BoED Ravages & Afflictions, Libris Mortis Positoxins, Magic-Infused/Antimagic Poisons, Psychic Poisons, and `prevent_natural_ability_healing` / `prevent_magical_ability_healing` enforcement).
> **Status:** Pass 1 ready for user review and confirmation before Phase 2 (`./docs/implementation_plan.md`).

---

## 1. Problem Space & Codebase Discovery

Milestone 234 completes **Phase 64 (Pass 2)** on top of the M229–M233 affliction architecture (`StatusProgressionState`, `affliction_schemas.ts`, `affliction_immunity.ts`, `affliction_exposure.ts`, `affliction_progression.ts`, `affliction_cure.ts`, `affliction_contagion.ts`, `affliction_payload.ts`).

### Verified Existing Foundations
- **`StatusProgressionState`** (`src/types/components/actor_components.types.ts:267–300`) already contains `asymptomaticCarrier?: boolean`, `isHiddenUntilOnset?: boolean`, `diagnosed?: boolean`, `stageIndex: number`, `suppressPeriodicDamage?: boolean`, and `contagiousChargesRemaining?: number`.
- **`DnD35AfflictionDefinitionSchema`** (`src/rulesets/dnd35e/afflictions/affliction_schemas.ts:6–139`) already supports `kind: 'disease' | 'poison' | 'ravage' | 'affliction' | 'positoxin'`, `targetingAndBypass.antimagic`, `targetingAndBypass.bypassImmunityTags`, `targetingAndBypass.addSourceCharismaToDamage`, `targetingAndBypass.extraEvilTierBonusDamage`, `preventNaturalAbilityHealing`, `preventMagicalAbilityHealing`, and `contagious: { enabled, vectors }`.
- **`ItemComponent`** (`src/types/components/item_components.types.ts:133–154`) already carries serializable `customMetadata?: PrimitiveMetadataRecord` and `itemOverlays`.
- **`stacking_engine.ts`** (`src/rulesets/dnd35e/modifiers/stacking_engine.ts:36, 65–68`) already supports `StatQueryContext.inAntimagicField` suppressing magical-origin modifiers (`spell`, `su`, `sp`, `magic_item`) via `isSuppressedByAntimagic`.
- **`DnD35RulesetOptionsSchema`** (`src/rulesets/dnd35e/types/system/base_system.types.ts:317–345`) already houses campaign variant toggles such as `hiddenDiseaseIncubation`.

### Verified Gaps Surfaced During Codebase Audit
1. **Disease Contagion & Asymptomatic Carriers Unwired:** `affliction_contagion.ts` currently only iterates effects with `contagiousChargesRemaining > 0` (Dragon #322 1-touch poisons). It does not evaluate `def.contagious`, stage windows (e.g., *The Dancing Death* stages 1–2 only vs. *Darkrot* all active stages), campaign opt-in flags, or `asymptomaticCarrier` status.
2. **Tainted Food/Water & Container Contamination Missing Hook:** `src/systems/apply.system.ts:917–1055` applies `applyItemEffect` (or organic scavenging) and immediately decrements charges / calls `removeEntity(consumableEntityId)`. Because `resolveDnD35eSpellItemEffect` returns `null` for non-`spell:` consumables (like rations or waterskins), there is no Console lifecycle hook allowing a ruleset to inspect an item's contamination metadata when eaten/drunk, nor a verb/spell flow to contaminate or purify food/water items/containers.
3. **Field/Environmental Exposure Missing Ruleset Hook:** `src/systems/field.system.ts:638–649` only applies raw `def.statusEffectId` (`applyStatusEffect(..., 2)`) and has no `onFieldOccupantTick` ruleset hook or declarative `hazardPayloadId` / `hazardVector` / `hazardDc` fields on `FieldDefinition`.
4. **Unsanitary Injury (`damage > Con`) Unwired:** `src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts` processes HP damage without checking whether the damaged actor stands in an unsanitary/sewer tile, field, or area carrying a `damage_exceeds_con` environmental disease hazard (DMG p. 292 *Filth Fever*).
5. **Diagnosis (`Heal DC 20` & `Detect Disease`) Incomplete:** `affliction_cure.ts:334` only diagnoses hidden afflictions when `healRollTotal >= afflictionDc`, rather than honoring RAW `Heal DC 20` diagnosis for hidden/asymptomatic diseases regardless of high disease DC; `detect_disease.json` and `purify_food_and_drink.json` do not yet exist.
6. **`antimagic` Poison Bypass Incomplete:** `affliction_exposure.ts` tags `'antimagic'` on the applied effect, but neither `checkActorAfflictionImmunity` nor `resolveContextualAfflictionSaveBonus` passes `inAntimagicField: true`, and `dnd35e_dag_adapter.ts:1426–1433` merges `itemContrib.immunities`, `incarnumContrib.immunities`, and `statusSpellImmunities` even when `contextOverride?.inAntimagicField === true`.
7. **Ability-Healing Enforcement Gaps (3 Call Sites):**
   - `spell_cast_effects.ts:857–893` (`clears_negative_levels_and_ability_drain` — *Restoration* & *Greater Restoration*) **bypasses** `checkMagicalAbilityHealingAllowed` (only *Lesser Restoration* at line 924 checked it).
   - `pool_ability_resolver.ts:1717–1727` (`abilityDamageHealPerStep` — supernatural/magical restoration pools) **bypasses** `checkMagicalAbilityHealingAllowed`.
   - `affliction_cure.ts:268`, `rest_recovery.ts:210–215`, and `affliction_exposure.ts:337–340` omit checking `initialEffects.preventNaturalAbilityHealing`, `initialEffects.preventMagicalAbilityHealing`, `def.targetingAndBypass.antimagic`, and `dag.ruleOverrides` (`DND35E_RULE_KEY.PreventMagicalAbilityHealing`).
8. **Psychic Poisons Unwired:** `spell_cast_resolver.ts` has no reactive spell-affliction hook when a caster targets a tainted creature/object/area with a `mind_affecting` or `divination` spell (forcing a Will save against mental ability damage).
9. **Positoxin Minimum-1 Score Floor:** *Libris Mortis* p. 75 specifies that standard positoxins cannot reduce an undead target's ability score below `1`, whereas *Liquid Mortality* can reduce STR to `0` (destroying the undead). `DnD35AfflictionAbilityDeltaSchema` lacks a declarative `minScoreFloor?: number` field.
10. **Tier-3 Splatbook Content Packs Missing:** Only `golden_ice_ravage.json` exists; remaining BoED Ravages & Afflictions, Libris Mortis Positoxins, Antimagic/Magic-Infused Poisons, Psychic Poisons, and stage-gated contagious diseases (*Darkrot*, *Dancing Death*) need declarative JSON entries.

---

## 2. Phase 1 Checklist

### 2.1 Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Tainted food/water consumption trigger | `RulesetContract.onItemConsumed` hook in `src/systems/apply.system.ts` + generic `ItemComponent.customMetadata` contamination keys | Any ruleset or mod (classic spoiled rations, sci-fi radiation food, D&D ingested poisons/diseases) can intercept `eat`/`drink`/`apply` before item deletion without duplicating consumable routing. | Do **not** add a D&D-specific `TaintedFoodComponent` or hardcode poison IDs in Tier 1 `apply.system.ts`; keep contamination storage inside existing serializable `ItemComponent.customMetadata` (zero save-schema bloat). | **Generalize** (`onItemConsumed` hook in Tier 1; taint/purify semantics in Tier 2) |
| Environmental / swarm / cloud field exposure | `RulesetContract.onFieldOccupantTick` hook in `src/systems/field.system.ts` + optional generic `hazardPayloadId`, `hazardVector`, `hazardDc`, `hazardIntervalTurns` on `FieldDefinitionSchema` | Replaces raw 2-turn `statusEffectId` workarounds for *Cloudkill*, *Burnt Othur Fumes*, *Biting Insect Swarms*, *Sewer Miasma*, and *Psychic Poison* zones across all campaigns/mods. | Do **not** put saving throw math, disease incubation, or Con-threshold rules in `field.system.ts`. Console only ticks fields and invokes the optional ruleset hook when `hazardPayloadId` or `hazardTags` are present. | **Generalize** (generic `FieldDefinition` hazard fields + `onFieldOccupantTick` hook) |
| Unsanitary/sewer area hazard metadata | Optional generic `environmentalHazards` array on `AreaDefinitionSchema` / `TileDefinitionSchema` (or `tags: ['env:unsanitary']` + `RulesConfig` table) | Lets dungeon authors paint sewer tiles, plague swamps, or insect-ridden crypts purely in JSON without TS edits; reusable by non-D&D rulesets (bleed/radiation/hypothermia triggers). | Keep trigger enum narrow (`'damage_exceeds_con' | 'periodic_tick' | 'on_enter'`); do **not** run heavy spatial scans on every turn—evaluate `damage_exceeds_con` strictly inside damage processing when `hpDamage > 0`. | **Generalize** (generic declarative `EnvironmentalHazardRule` on `FieldDefinition` / `AreaDefinition` / `TileDefinition` tags; D&D evaluation in Tier 2) |
| Stage-gated disease contagion & asymptomatic carriers | Reuse existing Tier 1 `StatusProgressionState` (`asymptomaticCarrier`, `stageIndex`, `suppressPeriodicDamage`) + evolve Tier 2 `affliction_contagion.ts` | Zero new Tier 1 components or fields required; unifies Dragon #322 1-touch poisons and opt-in diseases through one contact-transfer SPOC. | Do **not** push contagion loops into Tier 1 movement ticks (would cause O(N²) epidemic spam and save bloat in settlements). Keep contagion strictly contact-driven (unarmed/natural hits, grapple, touch spells, Heal, optional explicit contact helper). | **Reuse Tier 1 as-is; evolve Tier 2 SPOC** |
| Exotic toxins (Ravages, Positoxins, Antimagic, Psychic Poisons) | Pure Tier 2/3 schema extensions on `DnD35AfflictionDefinitionSchema` + `dnd35e_dag_adapter.ts` `inAntimagicField` immunity filtering | Zero Tier 1 changes needed; all 4 splatbook families run through the single `exposeActorToAffliction` / `resolveDnD35eAfflictionStage` / `tryDnD35ePurgeStatusEffect` pipeline. | Do **not** create separate `PositoxinEngine` or `RavageEngine` files. Express every distinction via declarative schema flags (`requiredTargetTagsAny`, `bypassImmunityTags`, `minScoreFloor`, `antimagic`, `reactiveSpellTrigger`). | **Tier 2/3 Only** |

---

### 2.2 Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Existing Call Sites Audited | Canonical SPOC Owner | Consolidation Action |
| --- | --- | --- | --- |
| Contact contagion transfer | `strike_on_hit_effects.ts`, `grapple_resolver.ts`, `spell_cast_resolver.ts`, `dungeon_skill_verbs.ts` | `src/rulesets/dnd35e/afflictions/affliction_contagion.ts` (`triggerContagiousPoisonContactTransfer`) | Extend into unified `triggerContagiousAfflictionContactTransfer` (keeping existing export as alias/wrapper) covering both 1-touch poisons and opt-in stage-gated diseases/carriers. |
| Magical ability-healing gate | `spell_cast_effects.ts:924` (Lesser Restoration), **missing** at `spell_cast_effects.ts:857` (Restoration/Greater Restoration) & `pool_ability_resolver.ts:1717` | `src/rulesets/dnd35e/afflictions/affliction_cure.ts` (`checkMagicalAbilityHealingAllowed`) | Extend `checkMagicalAbilityHealingAllowed` to also honor `DND35E_RULE_KEY.PreventMagicalAbilityHealing`, `initialEffects.preventMagicalAbilityHealing`, and active `antimagic` afflictions; route `clears_negative_levels_and_ability_drain` and `abilityDamageHealPerStep` through it. |
| Natural ability-healing gate | `rest_recovery.ts:203–220` (8h rest), `aoe_rest.ts:270–312` (pure math helper) | Extract shared `isNaturalAbilityHealingBlocked(state, actorId)` SPOC in `affliction_cure.ts` | Check `initialEffects` + `periodicEffects` + `grantedTags` + `gripping` + `DND35E_RULE_KEY.PreventNaturalAbilityHealing` in one place; route `rest_recovery.ts` through it. |
| Antimagic save & immunity bypass | `stacking_engine.ts:65` (`inAntimagicField`), `dnd35e_dag_adapter.ts:1426`, `affliction_exposure.ts:110, 165`, `affliction_progression.ts:100, 143` | `evaluateDnD35eEntityDAG(..., { inAntimagicField })` + `resolveContextualAfflictionSaveBonus` + `checkActorAfflictionImmunity` | Suppress magic-item, incarnum, and spell-status immunities in `dnd35e_dag_adapter.ts` when `inAntimagicField === true`; pass `inAntimagicField: def.targetingAndBypass.antimagic` during exposure and periodic saves. |
| Consumable / organic ingestion | `apply.system.ts:917–1055`, `effects.system.ts:46` | `apply.system.ts` → `RulesetContract.onItemConsumed` → `affliction_vectors.ts` (or `affliction_exposure.ts`) | Invoke `onItemConsumed` before item deletion for both `consumable` and organic `eat` paths so tainted food/water always triggers `exposeActorToAffliction(..., vectorOverride: 'ingested')`. |
| Field occupant hazard ticks | `field.system.ts:601–653` | `field.system.ts` → `RulesetContract.onFieldOccupantTick` | Keep raw `damagePerTurn` / `statusEffectId` intact; invoke `onFieldOccupantTick` when the ruleset implements it so D&D 3.5e handles insect swarms, plague miasmas, and inhaled poison clouds via `exposeActorToAffliction`. |
| Disease diagnosis & medical treatment | `affliction_cure.ts:313` (`applyMedicalTreatmentCheckToActor`), `dungeon_skill_verbs.ts:470`, `aura_detection_resolver.ts` | `affliction_cure.ts` (`diagnoseActorAfflictions` + `applyMedicalTreatmentCheckToActor`) | Split/augment `Heal` to diagnose hidden/asymptomatic diseases at `DC 20` (and still apply `+4 competence` when `>= afflictionDc`), and reuse the same SPOC for `Detect Disease` spell scanning (creatures + tainted food/water). |
| Ability loss clamping (Positoxin floor) | `affliction_payload.ts:170–245`, `ability_loss_helper.ts` | `applyDnD35eAbilityLossToActor` (`src/rulesets/dnd35e/combat/ability_loss_helper.ts`) | Support optional `minScoreFloor?: number` per `DnD35AbilityLossDelta` so standard positoxins clamp undead scores at `1` while *Liquid Mortality* (`minScoreFloor: undefined`) drops STR to `0` and triggers undead destruction. |

---

### 2.3 Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)

- **Tier 1 Console (`src/types/`, `src/systems/`):**
  - `RulesetContract`: optional `onItemConsumed` and `onFieldOccupantTick` hooks.
  - `FieldDefinitionSchema` (`src/types/campaign/world.ts`): optional generic `hazardPayloadId`, `hazardVector`, `hazardDc`, `hazardIntervalTurns`, `hazardTrigger` (`'periodic_tick' | 'damage_exceeds_con'`).
  - `TileDefinitionSchema` & `AreaDefinitionSchema`: optional generic `environmentalHazard` descriptor (`{ payloadId, vector, dc?, trigger: 'damage_exceeds_con' | 'periodic_tick' }`) or tag-driven lookup.
  - Zero D&D 3.5e math, zero disease/poison IDs in Tier 1.
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):**
  - `affliction_schemas.ts`: additive fields only — `contagious.{ minStageIndex, maxStageIndex, contagiousWhileAsymptomatic, transferMode, dcOffset }`, `abilityDeltas[].minScoreFloor`, `reactiveSpellTrigger: { schoolsAny?, descriptorsAny?, triggersOnPsionics? }`, `cureRequirements.dispellableCasterLevel?`.
  - `DnD35RulesetOptionsSchema`: additive campaign toggles — `enableDiseaseContagion: boolean (default false)`, `enableAsymptomaticCarrierOnNat1: boolean (default false)`.
  - `SpellEffectUnit` (`spell_system.types.ts` / `effect_system.types.ts`): declarative `diagnose_afflictions` (for *Detect Disease*) and `purify_consumables` (for *Purify Food and Drink*) and `apply_reactive_affliction_ward` (for *Psychic Poison*), all driven by generic parameters with **zero** `if (spell.id === ...)` branches.
- **Tier 3 System Content (`public/data/rulesets/dnd35e/` & `public/data/campaigns/default/`):**
  - Pure JSON entries in `diseases/`, `poisons/`, `spells/`, plus `default` campaign showcase fields/items.
- **"New Content Mod" Litmus Test:** *"If a campaign author adds a brand-new stage-gated plague, a custom BoED-style ravage, a new undead positoxin with a floor of 1, a new antimagic venom, a custom psychic poison, or a custom sewer/swarm field in JSON tomorrow, would they have to edit any `.ts` file?"* → **NO.** Every mechanic is driven strictly by schema fields and semantic tags.

---

### 2.4 Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| `RulesetContract.onItemConsumed` & `onFieldOccupantTick` | `apply.system.ts`, `field.system.ts`, `ruleset.types.ts` | `dnd35e_ruleset.ts` wiring; Classic ruleset safely ignores optional hooks | `tests/` for `apply.system` & `field.system`; `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md` |
| `FieldDefinitionSchema` / `TileDefinitionSchema` / `AreaDefinitionSchema` optional hazard fields | Campaign loaders, Zod validators, `scripts/run-validator.ts` | `field.system.ts`, `dnd35e_damage_processor.ts`, save/load serialization | Campaign editor schema-driven forms (automatically render optional Zod fields), `default` campaign showcase |
| `DnD35AfflictionDefinitionSchema` additive fields (`contagious.*`, `minScoreFloor`, `reactiveSpellTrigger`) | `loader.ts`, `dnd35e_validator.ts`, `system_content_files.ts` | `affliction_exposure.ts`, `affliction_progression.ts`, `affliction_contagion.ts`, `affliction_payload.ts`, `spell_cast_resolver.ts` | New Tier 3 JSONs in `diseases/`, `poisons/`, `spells/`; `system_content_files.ts` & `system_content_world_ids.ts` & `system_content_spell_ids_*.ts` disk parity |
| `inAntimagicField` immunity suppression in `dnd35e_dag_adapter.ts` | `evaluateDnD35eEntityDAG` callers | `affliction_exposure.ts`, `affliction_progression.ts`, existing Antimagic Field tests | Verify existing `antimagic_field` tests still pass (only suppresses magic-item/incarnum/spell-status immunities when `inAntimagicField === true`, never innate `Ex` immunities) |
| `checkMagicalAbilityHealingAllowed` enforced in `Restoration` / `Greater Restoration` / `pool_ability_resolver` | `spell_cast_effects.ts`, `pool_ability_resolver.ts` | All ability-damage/drain healing spells and restoration pool actions | Verify existing *Mummy Rot*, *Restoration*, and *Martyr/Stigmata* tests; update any test that expects un-unlocked *Mummy Rot* to allow *Restoration* without CL check |
| `DnD35RulesetOptionsSchema` new flags (`enableDiseaseContagion`, `enableAsymptomaticCarrierOnNat1`) | `srd_registry.ts` (`resolveDnD35eRulesetOptions`), campaign `rules.json` | `affliction_exposure.ts`, `affliction_contagion.ts`, `dnd35e_active_effects.ts` | Default values (`false`) preserve 100% backward compatibility across all 5 campaigns and all 1,111 existing tests |
| New `diseases/`, `poisons/`, `spells/` JSON files | `system_content_files.ts`, `system_content_spell_ids_*.ts` | `scripts/run-validator.ts` disk-parity check, Vite `system_content.bundle.json` | `tests/dnd35e/` tests asserting exact registry counts (check `skills_matrix.test.ts` or similar count assertions!) |

---

### 2.5 Task-Specific Research Considerations *(Self-Extending)*

1. **Q1 — How should `asymptomaticCarrier` work mechanically without turning into a dead flag or soft-locking a player?**
   - **Finding:** When `enableAsymptomaticCarrierOnNat1 === true` and a target rolls a natural `1` on their initial save against a contagious disease (OR when an actor has an explicit carrier trait like `trait:pestilence_carrier`), `exposeActorToAffliction` sets `asymptomaticCarrier: true`, `suppressPeriodicDamage: true`, `isHiddenUntilOnset: true`, and `diagnosed: false`.
   - Because `suppressPeriodicDamage: true`, the carrier suffers **no periodic ability damage** and does **not** trigger onset interruption, yet remains contagious on contact (while `stage !== 'recovered'`). They do **not** naturally recover on daily saves (or require magical curing / `Remove Disease` / `Heal` once diagnosed via `Heal DC 20` or `Detect Disease`), and `dnd35e_active_effects.ts` displays `"Asymptomatic Carrier"` once `diagnosed === true`.
   - When `enableAsymptomaticCarrierOnNat1 === false` (default), natural `1` behaves as a standard failed save (100% SRD RAW).

2. **Q2 — How does `antimagic` poison distinguish *magical* immunities from *innate (`Ex`)* immunities?**
   - **Finding:** In `dnd35e_dag_adapter.ts:1426–1433`, immunities come from four distinct sources:
     - `dndData.immunities` (innate racial/creature-type/class `Ex` immunities: Undead, Construct, Dwarf, Monk *Diamond Body* (`Su`? Note: Monk *Diamond Body* is actually `Su` per PHB p. 42, whereas Druid *Venom Immunity* is `Ex` per PHB p. 37!), etc.),
     - `itemContrib.immunities` (magic items like *Periapt of Proof against Poison*, *Necklace of Adaptation*),
     - `incarnumContrib.immunities` (soulmelds — magical/incarnum),
     - `statusSpellImmunities` (spells like *Heroes' Feast*, *Delay Poison* ward).
   - When `contextOverride?.inAntimagicField === true`:
     - Skip `itemContrib.immunities` (for items tagged `'magic'` / `'wondrous'` / `'artifact' !== true`), `incarnumContrib.immunities`, and `statusSpellImmunities`!
     - Also bypass `Delay Poison` / `Delay Disease` suspension wards in `checkActorAfflictionImmunity` when `affliction.targetingAndBypass.antimagic === true` (since `Delay Poison` is a spell!).
     - Meanwhile, `resolveTypedModifiersWithBreakdown` ALREADY suppresses all magical save bonuses (`Cloak of Resistance`, `Bless`, `Resistance`) while preserving base saves, Con, Dwarven `+2` (`origin: 'ex'`), and alchemical *Antitoxin* `+5` (`origin: 'mundane'`).
     - Also note: **Magic-Infused Poisons** (*Drow of the Underdark* p. 94) are distinct from **Antimagic Poisons**: Magic-Infused poisons bypass *mundane* poison immunity (`bypassImmunityTags: ['poison:nonmagical']`) and can be removed by `Dispel Magic` (`dispellableCasterLevel`), whereas Antimagic poisons bypass *magical* immunities/save bonuses/restoration (`targetingAndBypass.antimagic: true`). Supporting both orthogonally covers the full D&D 3.5e spectrum cleanly!

3. **Q3 — How should `Psychic Poison` (*Book of Vile Darkness* p. 43 & 101) trigger without hardcoding spell IDs?**
   - **Finding:** A psychic poison definition in `poisons/` declares `saveType: 'will'` and `reactiveSpellTrigger: { schoolsAny: ['divination'], descriptorsAny: ['mind_affecting'], triggerOnPsionics: true }`.
   - When a creature (or area field) has an active status effect or field carrying `reactiveAfflictionId` (applied by the *Psychic Poison* spell or a tainted item/field), `spell_cast_resolver.ts` (and `psionics_resolver.ts` if psionics-magic transparency is enabled) checks `triggerReactiveSpellAfflictions`: if the incoming spell matches `schoolsAny` or `descriptorsAny`, it calls `exposeActorToAffliction` against the **caster** (`targetId: casterId`, `vectorOverride: 'spell'`), forcing the Will save!

4. **Q4 — How should `field.system.ts` avoid spamming 1 exposure per round for a creature standing in a sewer/insect cloud?**
   - **Finding:** Two safeguards keep field exposure strictly RAW and spam-free:
     - First, `exposeActorToAffliction` already deduplicates active diseases (`alreadyInfected` check at `affliction_exposure.ts:135–142`).
     - Second, `FieldDefinition.hazardIntervalTurns` (e.g., `1` for *Burnt Othur Fumes* / insect swarm attack each round, or `10` / `600` for periodic sewer exposure) can be checked cleanly via `(state.globalTurn % intervalTurns === 0)` or per-field `lastHazardTickTurn` on `FieldComponent` — AND for `damage_exceeds_con` sewer tiles/fields, exposure fires **only** inside `dnd35e_damage_processor.ts` when an actor actually takes HP damage exceeding their effective Constitution score!

5. **Q5 — Could any existing tests break from adding new JSON files to `diseases/`, `poisons/`, or `spells/`?**
   - **Finding:** Need to check `tests/` for any hardcoded count assertions on `diseases`, `poisons`, or `spells`, and remember to register all new JSON files in `src/rulesets/dnd35e/system_content_files.ts` (and `system_content_spell_ids_*.ts` / `system_content_world_ids.ts`), regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`, and recompute primitive fingerprints via `bun scripts/recompute-primitive-fingerprints.ts`.

---

## 3. Open Design Choices for User Confirmation

Before proceeding to **Phase 2 (`./docs/implementation_plan.md`)**, please confirm these 3 design choices (or tell me any adjustments you'd prefer):

1. **Contagion Activation Semantics:**
   - **Recommended:** Keep `enableDiseaseContagion: false` and `enableAsymptomaticCarrierOnNat1: false` as default campaign options in `DnD35RulesetOptionsSchema` (preserving 100% SRD baseline in existing campaigns), while allowing a disease definition to optionally declare `contagious.alwaysActive: true` (for explicitly contagious splatbook plagues like *Darkrot* / *Dancing Death*) OR require `enableDiseaseContagion: true` for standard SRD diseases (`filth_fever`, `red_ache`, etc.).
   - *Alternative:* Require `enableDiseaseContagion: true` for ALL disease contagion (even *Darkrot* / *Dancing Death*), so contagion never fires unless the campaign opts in.
2. **Tainted Food/Water Contamination UX & Counterplay:**
   - **Recommended:** Support (a) tainting any food/water/consumable item or container contents via a clean SPOC (`contaminateConsumableItem`) + `apply`/`dip` with an ingested poison or tainted source, (b) automatic ingested exposure via Console `onItemConsumed` when eaten/drunk (covering both `consumable` and scavenged organic items), and (c) full counterplay via **Purify Food and Drink** (`spells/purify_food_and_drink.json`) and **Detect Disease** (`spells/detect_disease.json`, which reveals both hidden/asymptomatic diseases on creatures and tainted food/water in range).
3. **Splatbook Pack Breadth (Tier-3 JSONs):**
   - **Recommended compact, iconic pack (17 new JSON files total):**
     - **BoED Ravages (3 new + existing `golden_ice_ravage`):** `jade_water_ravage`, `unicorn_blood_ravage`, `purified_couatl_venom_ravage`
     - **BoED Afflictions (4):** `eternal_torpor_affliction`, `raging_desire_affliction`, `haunting_conscience_affliction`, `consuming_passion_affliction`
     - **Libris Mortis Positoxins (4):** `gravedust_positoxin`, `boneshard_paste_positoxin`, `celestial_essence_positoxin`, `liquid_mortality_positoxin`
     - **Antimagic & Magic-Infused Poisons (2):** `nullifying_venom` (antimagic) & `drow_spellbane_ichor` (magic-infused)
     - **Psychic Poisons (3 + 1 spell):** `psychic_poison_darin_tasith`, `psychic_poison_karadrach`, `psychic_poison_stradda`, + `spells/psychic_poison.json`
     - **Stage-Gated Contagious Diseases (2):** `darkrot`, `dancing_death`
     - **Diagnostic / Purification Spells (2):** `detect_disease`, `purify_food_and_drink`
   - Plus `default` campaign showcase (a sewer/unsanitary field, a biting insect cloud field, and a tainted waterskin/ration item).

---

*Awaiting user confirmation on `./docs/research_notes.md` before drafting `./docs/implementation_plan.md` (Phase 2).*
