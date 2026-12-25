# Milestone 240 — Implementation Plan: Humanoid Races Parity

**Status:** Completed (Phase 3–4 Implemented, Audited & Verified — all 8 `verify.sh` stages green)  
**Base Commit:** `0037be51`  
**Scope:**
- **Step 1 (Tier 2 SPOCs, Spell Immunities & Environmental Exposure):**
  1. Extract shared `normalizeSaveTargetStat` in `src/rulesets/dnd35e/modifiers/dag_helpers.ts` and call it in `src/rulesets/dnd35e/combat/saving_throw_resolver.ts` (`computeMarginalConditionalSaveBonus`), **plus** include `collectEquippedItemDAGContributions(...).modifiers` in `computeMarginalConditionalSaveBonus` so conditional save bonuses on worn items (like `cold_weather_outfit`) apply live.
  2. Add optional `classificationOverride` to `projectSpellEffectTags` (`src/rulesets/dnd35e/magic/spell_effects.ts`) and pass `'sp'` when `isSla` / `params.isSla === true` in `src/rulesets/dnd35e/magic/spell_cast_resolver.ts` (lines 262, 839, 870).
  3. Add `DND35E_IMMUNITY_KEY.Phantasm = 'phantasm'` and `DND35E_RULE_KEY.ImmuneEnvironmentalHeatCold = 'immune_environmental_heat_cold'` (`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`), and add generic `hasActorImmunity` gates in `spell_cast_resolver.ts` (for `spell.descriptors` & `spell.subschool`) and `spell_cast_effects.ts` (`case 'condition'` for `paralyzed`/`asleep`/`stunned`).
  4. Create pure Tier 2 `src/rulesets/dnd35e/spatial/environmental_exposure.ts` (routing energy resistance through canonical `resolveEffectiveEnergyResistance`), and hook it into `onDnD35eWorldHourElapsed` (`src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`) **after** temperate nonlethal healing while suppressing natural nonlethal recovery during harsh cold/heat exposure (DMG p. 302–303).
  5. Register `'light:'` in `OPEN_DYNAMIC_TAG_PREFIXES` (`scripts/audit-content-parity/src_consumer_index.ts`).
- **Step 2 (Tier 3 Content Parity — Humanoid Races + `cold_weather_outfit.json`):**
  - Update affected humanoid race JSONs (exact scoped saves, immunities, `trait:no_breathe`, `immune:*`, `env:cold`/`env:heat`, SRD skill/DC traits with exact `skill:craft_alchemy`, `svirfneblin` unconditional traits moved to `traitBundles`, and existing-spell SLAs via `slaUnlocksByTier`).
  - Add `equippable: { slot: "back", ... }` and `+5` circumstance Fort vs `env:cold` `effectBundle` to `public/data/rulesets/dnd35e/items/cold_weather_outfit.json`.
- **Step 3 (Tests, SSOT Sync & Baselines):**
  - Add `tests/dnd35e/m240_humanoid_races_parity.test.ts` (authentic live-pipeline tests).
  - Update `tests/scripts/audit_content_parity.test.ts:74` calibration fixture (`arctic_dwarf` → an open dead-tag finding).
  - Register `environmental_exposure.ts` in `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts`.
  - Regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` & `docs/dnd35e/content_parity_baseline.json`, and refresh audit-catalogue primitive fingerprints (`recompute-primitive-fingerprints.ts` + `prepare-audit-lanes.ts --refresh`).
  - Run `bash verify.sh` (all 8 stages green).

---

## 1. Generalization Re-Evaluation (Concrete Code Level)

| Generalization | Reuse Contract | Explicit Non-Goals | Still Worth Doing? |
| --- | --- | --- | --- |
| `normalizeSaveTargetStat(rawStat)` (`dag_helpers.ts`) + equipped-item mods in `computeMarginalConditionalSaveBonus` (`saving_throw_resolver.ts`) | Normalizes all save target aliases (`save_all`, `save_fort`, `save_ref`, `save_will`, etc.) in one shared helper and includes `collectEquippedItemDAGContributions(...).modifiers` when evaluating conditional saves. | Does not handle non-save stats or mutate `StatModifier` objects in place. | **Yes** — closes two live silent-drop bugs (`dwarf.json`'s `save_all` and conditional save items like `cold_weather_outfit`) in ~20 lines. |
| `projectSpellEffectTags(..., { classificationOverride })` (`spell_effects.ts`) | Emits `classification:sp` when a spell entry is cast as a spell-like ability (`isSla` / `params.isSla === true`), matching `spell.classification` otherwise. | Does not alter spell DC, SR, component stripping, or metamagic rules. | **Yes** — ensures `['classification:spell', 'classification:sp']` works authentically for both spells and SLAs. |
| Generic spell descriptor / subschool / condition immunity gate (`spell_cast_resolver.ts`, `spell_cast_effects.ts`) | Checks `hasActorImmunity(targetImm, targetSelfTags, key)` for `spell.descriptors` (`sleep`, `mind_affecting`, `fear`, `death`), `spell.subschool` (`phantasm`, `charm`, `compulsion`), and condition mappings (`paralyzed` → `paralysis`, `asleep` → `sleep`, `stunned` → `stunning`/`stun`). | Does not add spell-ID or race-ID branches; purely tag/descriptor/subschool-driven. | **Yes** — makes `immunities: ['sleep']` (elf/half-elf/drow) and `['paralysis', 'phantasm', 'poison']` (duergar) actually function against live spells (*Sleep*, *Hold Person*, *Phantasmal Killer*). |
| `processActorEnvironmentalTemperatureExposure` (`environmental_exposure.ts`) | Called hourly from `onDnD35eWorldHourElapsed`. Reads live voxel temp via `getTemperatureAt(state.map, pos.x, pos.y, pos.z ?? 0)`. Fast-paths any cell within `[4°C, 32°C]` (zero RNG/DAG cost). Applies SRD DMG p. 302–303 Fort save (DC `15 + priorChecks`) with `effectTags: ['env:cold', 'cold', 'nonlethal']` or `['env:heat', 'heat', 'nonlethal']`, honors `immune_environmental_heat_cold` (`endure_elements`) within `[-45°C, 60°C]`, honors `con.base === null`, cold/fire immunity (`hasActorImmunity`), and `resolveEffectiveEnergyResistance(dag.dndData)`, applies nonlethal damage + `fatigued` (`applyConditionWithEscalation`), and reports `inHarshEnvironment` so hourly nonlethal healing is suppressed while exposed. | Does **not** add 10-minute sub-hour ticks, wind-chill modifiers, or starvation/thirst checks. Does not overlap with Tier 1 `needs.system.ts:570` (which only drives psychological warmth mood meters). | **Yes** — immediately lights up `temperature_physics.ts`, `WEATHER_TEMP_DELTA_BY_KIND`, `endure_elements.json`, `endurance.json`, `cold_weather_outfit.json`, and all 18 `arctic_*`/`desert_*` races in one cohesive file. |
| `'light:'` open prefix (`src_consumer_index.ts`) | Marks the live illumination namespace emitted by `semantic_tags.ts:572-575` (`light:bright`, `light:shadowy`, `light:darkness`, `light:sunlight`). | Does not add `'environment:'` (which is migrated to `'env:'`). | **Yes** — eliminates the `drow` false positive cleanly. |

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Save target-stat alias normalization | **Extend:** `normalizeSaveTargetStat` in `dag_helpers.ts` | `partitionDAGModifiers`, `computeMarginalConditionalSaveBonus` (`saving_throw_resolver.ts`) | Eliminates silent drop of `save_all` / `save_fort` / `save_ref` / `save_will`. |
| Equipped-item conditional saves | **Reuse:** `collectEquippedItemDAGContributions` (`dnd35e_equipped_item_dag.ts`) | `computeMarginalConditionalSaveBonus` (`saving_throw_resolver.ts`) | Eliminates silent drop of conditional save modifiers on worn items (`cold_weather_outfit`, etc.). |
| Spell vs SLA classification tag | **Extend:** `projectSpellEffectTags` in `spell_effects.ts` | `spell_cast_resolver.ts:262,839,870` | Prevents SLAs from masquerading as `classification:spell`. |
| Spell descriptor / subschool / condition immunity | **Reuse:** `hasActorImmunity` (`semantic_tags.ts`) | `spell_cast_resolver.ts` (descriptor/subschool gate), `spell_cast_effects.ts` (`case 'condition'`) | Single immunity check SPOC covering both `immunities[]` and `immune:*` tags. |
| Environmental cold/heat exposure | **Create:** `src/rulesets/dnd35e/spatial/environmental_exposure.ts` (reuses `getTemperatureAt`, `resolveActorSavingThrow`, `resolveEffectiveEnergyResistance`, `applyConditionWithEscalation`, `hasActorImmunity`) | `onDnD35eWorldHourElapsed` (`dnd35e_lifecycle_adapter.ts`) | Single ruleset-pure entry point; zero weather/temperature checks scattered across movement/turn loops. |
| Breathlessness / drowning & inhaled poison immunity | **Reuse:** `CONSOLE_TRAIT_TAG.NoBreathe` (`breath.system.ts`) + `checkActorAfflictionImmunity` (`affliction_immunity.ts`) | `air_gnome.json`, `air_goblin.json` | Eliminates dead `trait:breathless` and drifting `immunity:*` prefixes. |
| Non-stacking racial traits & immunities | **Reuse:** `conditionalModifiers`, `immunities[]`, `traitBundles`, `slaUnlocksByTier` | All updated humanoid race JSONs | Zero race-ID branches in `src/`. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Dwarf / Duergar / Drow magic & poison saves | `if (raceId === 'dwarf') bonus += 2` | `conditionalModifiers` targeting `saves` (or `will` for `drow`) with `effectTagsAny: ['classification:spell', 'classification:sp']` and `['effect:poison', 'poison']` | Yes |
| Gnome / Svirfneblin illusion DC & saves | Hardcoding illusion bonuses in `spell_cast_resolver.ts` | `conditionalModifiers` / `traitBundles` targeting `saves` (`effectTagsAny: ['school:illusion', 'illusion']`) and `spell_save_dc` (`effectTagsAny: ['school:illusion']`) | Yes |
| Elf / Half-Elf / Drow / Duergar spell immunities | `if (raceId === 'elf' && spell.id === 'sleep')` | `immunities: ['sleep']` / `['paralysis', 'phantasm', 'poison']` evaluated generically against `spell.descriptors`, `spell.subschool`, and `conditionId` via `hasActorImmunity` | Yes |
| Halfling courage vs fear | Hardcoding `+2` vs fear | `conditionalModifiers` with `type: 'morale'`, `target: 'saves'`, `value: 2`, `effectTagsAny: ['descriptor:fear', 'fear']` (stacks cleanly with racial `+1` `saveBonuses`!) | Yes |
| Endure Elements immunity | `if (hasSpell('endure_elements'))` | Existing `ruleKey: 'immune_environmental_heat_cold'` (`DND35E_RULE_KEY.ImmuneEnvironmentalHeatCold`) read from `dag.ruleOverrides` | Yes |
| Cold Weather Outfit bonus | Hardcoding item ID in `environmental_exposure.ts` | `equippable: { slot: 'back', ... }` + `effectBundle` on `cold_weather_outfit.json` granting `+5` `circumstance` on `fort` vs `effectTagsAny: ['env:cold']` | Yes |
| Arctic / Desert cold & heat endurance | Adding `'environment:'` to scanner | Migrating all 18 race JSONs from `environment:cold`/`environment:heat` → canonical `env:cold`/`env:heat` | Yes |

---

## 4. Exact Planned Changes (Code Snippets)

### 4.1 `src/rulesets/dnd35e/modifiers/dag_helpers.ts`
Export `normalizeSaveTargetStat(rawStat: string): string` using the canonical save alias map (`save_fort`/`save:fort` → `'fort'`, `save_ref`/`save_reflex`/`save:ref` → `'ref'`, `save_will`/`save:will` → `'will'`, `save_all`/`saves_all`/`save_fear`/`save:all`/`saving_throw` → `'saves'`) and reuse it inside `partitionDAGModifiers`.

### 4.2 `src/rulesets/dnd35e/combat/saving_throw_resolver.ts`
In `computeMarginalConditionalSaveBonus`:
- Normalize each modifier's target via `normalizeSaveTargetStat(m.targetStat)` (and auto-scope bare `save_fear` to `['fear', 'descriptor:fear']` when absent).
- Also collect `collectEquippedItemDAGContributions(state, entityId, suppressedIds, selfTags).modifiers` and feed them through `pushSaveMod` so conditional save modifiers on worn items (like `cold_weather_outfit`) participate live!

### 4.3 `src/rulesets/dnd35e/magic/spell_effects.ts`, `spell_cast_resolver.ts` & `spell_cast_effects.ts`
- **`spell_effects.ts`:** Add optional `classificationOverride?: DnD35SpellDefinition['classification'] | undefined` to `projectSpellEffectTags` options; emit `classification:${options?.classificationOverride ?? spell.classification}`.
- **`spell_cast_resolver.ts`:**
  - Line 262 (`executeDnD35eSpellCast`): pass `...(isSla ? { classificationOverride: 'sp' } : {})`.
  - Lines 839 & 870 (`resolveSpellDeliveryAfterCounterspell`): pass `...(params.isSla === true ? { classificationOverride: 'sp' } : {})`.
  - Target resolution loop (after single-target immunity check, before SR/save): when `targetDag && targetId !== casterId` and `spell.savingThrow?.effect !== 'harmless'`, check generic spell-level immunity via `hasActorImmunity(targetDag.dndData.immunities, targetDag.selfTags, key)` for every descriptor in `spell.descriptors` (`sleep`, `mind_affecting`, `fear`, `death`, etc.) and for `spell.subschool` (`phantasm`, `charm`, `compulsion`). If immune, log immunity message and `continue`.
- **`spell_cast_effects.ts` (`case 'condition'`):** Before applying `rawCondId`, map condition-to-immunity key (`paralyzed` → `DND35E_IMMUNITY_KEY.Paralysis`, `asleep` → `DND35E_IMMUNITY_KEY.Sleep`, `stunned` → `DND35E_IMMUNITY_KEY.Stunning`) and skip condition application if `hasActorImmunity` returns true.

### 4.4 `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`
- Add `Phantasm: 'phantasm'` to `DND35E_IMMUNITY_KEY`.
- Add `ImmuneEnvironmentalHeatCold: 'immune_environmental_heat_cold'` to `DND35E_RULE_KEY`.

### 4.5 New File: `src/rulesets/dnd35e/spatial/environmental_exposure.ts`
Pure Tier 2 helper exporting `processActorEnvironmentalTemperatureExposure(state, entityId, hoursElapsed)` returning `{ readonly state: GameState; readonly inHarshEnvironment: boolean }`:
- Named constants:
  - `ENV_COLD_THRESHOLD_C = 4` (~40°F)
  - `ENV_HEAT_THRESHOLD_C = 32` (~90°F)
  - `ENV_ENDURE_ELEMENTS_MIN_C = -45` (~-50°F)
  - `ENV_ENDURE_ELEMENTS_MAX_C = 60` (~140°F)
  - `ENV_EXPOSURE_BASE_DC = 15`
  - `ENV_COLD_NONLETHAL_DICE = '1d6'`
  - `ENV_HEAT_NONLETHAL_DICE = '1d4'`
- Fast-path & exemptions:
  1. No `Position` or `hoursElapsed <= 0` → `{ state, inHarshEnvironment: false }`.
  2. Read `const tempC = getTemperatureAt(state.map, pos.x, pos.y, pos.z ?? 0);`
  3. Determine `kind: 'cold' | 'heat' | undefined` (`tempC < 4` → `'cold'`, `tempC > 32` → `'heat'`). If `undefined`: clear `dndData.environmentalExposure` (if set) and return `{ state, inHarshEnvironment: false }`.
  4. Skip if `dndData.abilityScores?.con?.base === null` or `fighter.hp <= 0`.
  5. Evaluate DAG once; skip if `dag.dagResult.abilityBreakdowns?.con?.effectiveScore === null`.
  6. Protected exemption (`inHarshEnvironment: false`): active `DND35E_RULE_KEY.ImmuneEnvironmentalHeatCold === true` ruleOverride AND `tempC >= -45 && tempC <= 60`, OR `hasActorImmunity(dag.dndData.immunities, dag.selfTags, kind === 'cold' ? 'cold' : 'fire')`.
- Hourly checks (`h = 0 .. hoursElapsed - 1`):
  - `dc = ENV_EXPOSURE_BASE_DC + priorChecks`
  - `effectTags = kind === 'cold' ? ['env:cold', 'cold', 'nonlethal'] : ['env:heat', 'heat', 'nonlethal']`
  - Call `resolveActorSavingThrow({ state, entityId, saveType: 'fort', saveModifier: dag.dagResult.saves.fort, dc, effectTags })`.
  - Persist incremented `environmentalExposure: { kind, checks: priorChecks + 1 }` on `DnD35EntityData` (JSON-serializable, omitted when temperate).
  - On failure: roll `1d6` (cold) or `1d4` (heat) via deterministic `evaluateDiceExpression`, subtract `resolveEffectiveEnergyResistance(dag.dndData)[kind === 'cold' ? 'cold' : 'fire'] ?? 0`, and if `> 0`, add to `nonlethalDamage` and apply `'fatigued'` via `applyConditionWithEscalation`.
  - Return `{ state: runningState, inHarshEnvironment: true }`.

### 4.6 `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`
In `onDnD35eWorldHourElapsed`:
- Call `const exposureRes = processActorEnvironmentalTemperatureExposure(nextState, entityId, hoursElapsed); nextState = exposureRes.state;`
- Only execute the natural hourly `nonlethalDamage` healing block when `!exposureRes.inHarshEnvironment` (per SRD DMG p. 302–303: environmental nonlethal damage cannot heal until the actor leaves extreme cold/heat or is protected!).

### 4.7 `scripts/audit-content-parity/src_consumer_index.ts`
Add `'light:',` to `OPEN_DYNAMIC_TAG_PREFIXES` (alphabetical, right after `'item:'`).

### 4.8 Tier 3 JSON Updates (`public/data/rulesets/dnd35e/`)
- **All 9 `arctic_*` races:** `environment:cold` → `env:cold`.
- **All 9 `desert_*` races:** `environment:heat` → `env:heat`.
- **`air_gnome.json` & `air_goblin.json`:**
  - `trait:breathless` → `trait:no_breathe`
  - `immunity:suffocation` → `immune:suffocation`
  - `immunity:inhaled_poison` → `immune:inhaled_poison`
  - `air_gnome.json`: remove unconditional `saveBonuses: { fort: 2, ref: 2, will: 2 }` (UA removes illusion save bonus).
- **Dwarf family (`dwarf`, `aquatic_dwarf`, `arctic_dwarf`, `desert_dwarf`, `jungle_dwarf`, `duergar`):**
  - Remove unconditional `saveBonuses: { fort: 2, ref: 2, will: 2 }`.
  - Add scoped `conditionalModifiers` (`type: 'racial'`, `target: 'saves'`):
    - `dwarven_resistance_poison`: `value: 2`, `effectTagsAny: ['effect:poison', 'poison']` (omitted on `duergar` since `duergar` is immune to poison).
    - `dwarven_resistance_spells`: `value: 2`, `effectTagsAny: ['classification:spell', 'classification:sp']`.
  - `dwarf.json`: add `traitBundles` entry for `stability` (`trait:stability`).
  - `duergar.json`: add `immunities: ['paralysis', 'phantasm', 'poison']` and `slaUnlocksByTier.all` (`enlarge_person`, `invisibility`, 1/day, `casterLevelFormula: 'total_hd'`, `scalingAbility: 'cha'`).
- **`earth_dwarf.json`:** keep `saveBonuses: {}`; add scoped `+2` racial `saves` vs `['effect:poison', 'poison']` (UA drops vs spells/SLAs only).
- **Gnome family (`gnome`, `aquatic_gnome`, `arctic_gnome`, `desert_gnome`, `jungle_gnome`):**
  - Remove unconditional `saveBonuses: { fort: 2, ref: 2, will: 2 }`.
  - Add scoped `conditionalModifiers`: `+2` racial `saves` vs `effectTagsAny: ['school:illusion', 'illusion']`.
  - `gnome.json`: add `+1` racial `spell_save_dc` vs `effectTagsAny: ['school:illusion']`, `+2` racial `skill:listen`, `+2` racial `skill:craft_alchemy`, and `slaUnlocksByTier.all` for existing spell `speak_with_animals` (1/day, CL 1, `scalingAbility: 'cha'`).
- **`svirfneblin.json`:** **keep** unconditional `saveBonuses: { fort: 2, ref: 2, will: 2 }`; move unconditional `+4` dodge AC (`dodge_vs_creatures`, which had `condition: {}`) + `+1` illusion spell DC + `+2` racial `skill:hide` into `traitBundles` with `conditionalModifiers: []` (cleaner data and resolves the `broad_unconditional_race_save_bonus` finding honestly!).
- **Elf & Half-Elf family (12 files: `elf`, `half_elf`, `ua_aquatic_elf`, `arctic_elf`, `desert_elf`, `jungle_elf`, `fire_elf`, `aquatic_half_elf`, `arctic_half_elf`, `desert_half_elf`, `jungle_half_elf`, `fire_half_elf`):**
  - Remove unconditional `saveBonuses: { will: 2 }`.
  - Add `immunities: ['sleep']` (preserving any existing entries).
  - Add scoped `conditionalModifiers`: `+2` racial `saves` vs `effectTagsAny: ['school:enchantment', 'enchantment']`.
  - `elf.json`: add `+2` racial `skill:listen`, `skill:search`, `skill:spot`.
  - `half_elf.json`: add `+1` racial `skill:diplomacy`, `skill:gather_information`, `skill:listen`, `skill:search`, `skill:spot`.
- **`drow.json`:**
  - Remove unconditional `saveBonuses: { will: 2 }`.
  - Add `immunities: ['sleep']`.
  - Add scoped `conditionalModifiers`: `+2` racial `will` vs `effectTagsAny: ['classification:spell', 'classification:sp']`.
  - Add `slaUnlocksByTier.all` for existing spells `darkness` and `faerie_fire` (1/day each, `casterLevelFormula: 'total_hd'`, `scalingAbility: 'cha'`).
- **Halfling family (`halfling`, `aquatic_halfling`, `arctic_halfling`, `desert_halfling`, `water_halfling`):**
  - **Keep** unconditional `saveBonuses: { fort: 1, ref: 1, will: 1 }`.
  - Add scoped `conditionalModifiers`: `+2` **`morale`** `saves` vs `effectTagsAny: ['descriptor:fear', 'fear']`.
  - `halfling.json`: add `+2` racial `skill:climb`, `skill:jump`, `skill:listen`, `skill:move_silently`.
- **`jungle_halfling.json`:** leave `saveBonuses: {}` untouched (UA accurate!).
- **`public/data/rulesets/dnd35e/items/cold_weather_outfit.json`:** add `tags: ["clothing_outfit", "slot:back"]`, `equippable: { slot: "back", attackBonus: 0, defenseBonus: 0, maxHpBonus: 0, carryBonus: 0 }`, and `effectBundle` granting `+5` `circumstance` on `fort` vs `effectTagsAny: ['env:cold']`.

---

## 5. Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| `normalizeSaveTargetStat` (`dag_helpers.ts`) + equipped-item mods (`saving_throw_resolver.ts`) | All `StatModifier`s with save aliases & worn items with conditional saves | Conditional save bonuses now work identically in DAG and live `resolveActorSavingThrow` | Refresh audit-catalogue fingerprints (`recompute-primitive-fingerprints.ts` + `prepare-audit-lanes.ts --refresh`). |
| `projectSpellEffectTags` `classificationOverride: 'sp'` + spell immunity gate | `executeDnD35eSpellCast`, `activateDnD35eSla`, `spell_cast_effects.ts` | SLAs emit `classification:sp`; `sleep`/`paralysis`/`phantasm`/`mind_affecting` immunities block live spells cleanly | Verify `tests/dnd35e/magic/` stays green (check no existing spell test expects immune targets to be affected). |
| `environmental_exposure.ts` + `onDnD35eWorldHourElapsed` | `getTemperatureAt`, `WEATHER_TEMP_DELTA_BY_KIND`, `endure_elements`, `endurance`, `arctic_*`/`desert_*`, `cold_weather_outfit` | Cold/heat cells trigger hourly Fort saves, nonlethal damage, `fatigued`, and suppress natural nonlethal recovery while exposed | Temperate maps (`20°C`) fast-path with zero behavior change; register new `.ts` file in `docs/ssot/ssot_dnd35e.json` and run `bun scripts/map-codebase.ts`. |
| Race JSON scoped saves, immunities & `svirfneblin` `traitBundles` | `applyRaceToActorChassis` | Accurate unconditional/conditional saves & immunities; M240 automated findings drop `36` → `0` | Verify `exotic_splatbook_toxins.test.ts:231`, `m222c3_ua_variant_races.test.ts`, `m239_prestige_classes_parity.test.ts`; update `tests/scripts/audit_content_parity.test.ts:74`. |
| `'light:'` prefix in `src_consumer_index.ts` | `semantic_tags.ts:572-575` | Clears `drow` false positive | Regenerate `CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json`. |

---

## 6. Authentic Live-Pipeline Test Strategy (`tests/dnd35e/m240_humanoid_races_parity.test.ts`)

1. **Dwarf / Duergar / Earth Dwarf:** Create via real `createLiveDnD35eActor`; verify unconditional Fort/Ref/Will drop by 2, live `resolveActorSavingThrow` grants `+2` vs `['effect:poison']` (and legacy `save_all` alias works directly), live `executeDnD35eSpellCast` grants `+2` vs both `spell` and `isSpellLikeAbility: true` (`classification:sp`), `duergar` blocks *Hold Person* (`paralysis`), *Phantasmal Killer* (`phantasm`), and poison via live resolvers and receives `enlarge_person`/`invisibility` SLAs, and `earth_dwarf` gets `+2` vs poison but `+0` vs spells.
2. **Gnome / Air Gnome / Svirfneblin:** Verify `gnome` unconditional saves drop to `+0`, `+2` vs `school:illusion`, `+1` illusion spell DC, `+2` Listen & Craft (alchemy), `speak_with_animals` SLA; `air_gnome` has `saveBonuses` empty (`+0` even vs illusion), `trait:no_breathe` makes `isEntityImmuneToDrowning === true`, and `immune:inhaled_poison` blocks inhaled poison via `checkActorAfflictionImmunity`; `svirfneblin` retains unconditional `+2/+2/+2` + `+4` dodge AC + `+1` illusion DC + `+2` Hide.
3. **Elf / Half-Elf / Drow:** Verify unconditional Will is `+0`, live *Sleep* cast is blocked by `sleep` immunity, `+2` vs `enchantment` (elf/half-elf) or vs `classification:spell`/`classification:sp` (drow), `drow` receives `darkness`/`faerie_fire` SLAs and `light:bright` dazzled check works live.
4. **Halfling / Jungle Halfling:** Verify `halfling` retains `+1/+1/+1` + `+2` morale vs `fear` (`+3` total vs fear) + racial skills, and `jungle_halfling` keeps `+0` general / `+0` fear / `+2` Fort vs poison.
5. **Environmental Temperature Exposure (Live Pipeline):** Place human, `arctic_dwarf`, `desert_dwarf`, `endure_elements`-buffed hero, `cold_weather_outfit`-equipped hero, and undead (`con: null`) on temperate (`20°C`), cold (`-10°C`), and hot (`40°C`) tiles, advance via `onDnD35eWorldHourElapsed(state, 1)`, and verify:
   - Temperate (`20°C`) triggers zero saves/fatigue and heals prior nonlethal damage.
   - Cold (`-10°C`) gives `arctic_dwarf` `+4` and `cold_weather_outfit` `+5` on the live Fort save, deals nonlethal + `fatigued` on fail without healing it back on the same hour, and honors `endure_elements` (`-45°C` to `60°C`).
   - Heat (`40°C`) gives `desert_dwarf` `+4`, escalates DC by `+1` on consecutive hours, and resets DC when returning to `20°C`.
   - Undead (`con.base === null`) are exempt.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **`save_fear` auto-scoping parity:** When `normalizeSaveTargetStat` maps `save_fear` → `'saves'`, preserve the `['fear', 'descriptor:fear']` default condition in both `dag_helpers.ts` and `saving_throw_resolver.ts`.
2. **Harmless spell guard on immunity gate:** Never block harmless spells (like a friendly buff or `restoration`) with the descriptor/subschool immunity gate in `spell_cast_resolver.ts` — gate on `spell.savingThrow?.effect !== 'harmless'` and `targetId !== casterId`.
3. **`cold_weather_outfit` equip slot vs armor:** Putting `cold_weather_outfit` in `slot: 'back'` matches `cloak_of_resistance_plus1.json` and lets characters wear armor in `torso` simultaneously.
4. **Nonlethal healing suppression in harsh weather:** Returning `{ state, inHarshEnvironment }` from `processActorEnvironmentalTemperatureExposure` cleanly prevents `onDnD35eWorldHourElapsed` from immediately healing away environmental nonlethal damage on the same hour.
5. **SSOT & Audit Catalogue parity:** Register `src/rulesets/dnd35e/spatial/environmental_exposure.ts` in `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts`, regenerate parity reports, and refresh audit-catalogue primitive fingerprints before running `bash verify.sh`.
