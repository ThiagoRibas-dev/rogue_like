# Milestone 238 — Non-PHB Base Classes Parity: Implementation Plan (Phase 2)

> **Goal:** Bring all **23 non-PHB 20-level base classes** (`public/data/rulesets/dnd35e/classes/`) to parity with **zero bespoke class-ID code**, reusing existing Console and Cartridge primitives, fixing the **4 real runtime bugs** uncovered in Phase 1, and clearing the **85 automated findings** (`7` Engine Gaps, `5` Schema/Tag Alignment, `73` Pure JSON) cleanly.

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Primitive / Unit | Action | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| `CONSOLE_TRAIT_TAG.NoBreathe` (`'trait:no_breathe'`) in `src/constants/protocol_keys.constants.ts`, checked in `src/systems/breath.system.ts` & `src/rulesets/dnd35e/dnd35e_ruleset.ts` | **Extend existing Console tag registry** | Any entity carrying `trait:no_breathe` (Shadowcaster L20, items like *Necklace of Adaptation*, templates, undead/constructs) is exempt from underwater drowning/suffocation. | Does NOT overhaul `needs.system.ts` hunger/sleep schedules for 1-meal/week or 1-hour sleep. |
| `DND35E_TRAIT_TAG.SeeInDarkness` (`'trait:see_in_darkness'`) + `SensoryProfile.seeInDarkness?: boolean` in `src/rulesets/dnd35e/spatial/sense_resolver.ts` & `cover_senses.ts` | **Extend existing Cartridge sense resolver** | Observer with `trait:see_in_darkness` clears `illumination === 'darkness'` (including magical darkness) out to `darkvisionRangeFt` (default 60 ft). Reused by Shadowcaster L11, devils/fiends (M241), and *Devil's Sight*. | Does NOT alter Tier 1 Console FOV (`fov.ts`) or `shadowy` low-light rules. |
| `hasActorImmunity(immunities, selfTags, key)` in `src/rulesets/dnd35e/semantic_tags.ts` | **Create tiny Cartridge SPOC helper** | Checks both `dndData.immunities` and `selfTags` (`immune:<key>`). Routes `combat_exchange_phases.ts`, `spell_cast_units.ts`, `psionics_resolver.ts`, `invariant_enforcement.ts`, and `pool_ability_resolver.ts` through one owner. | Does NOT merge with `affliction_immunity.ts` origin/vector `+` compound logic (that stays specialized for diseases/poisons). |
| DAG ordering for `pact:bound_vestige` in `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts` | **Fix existing call order** | Seed `pact:bound_vestige` (when active non-expired vestiges exist) **before** `projectDnD35ActorSemanticTags(...)` so `activationCondition: { selfTagsAll: ["pact:bound_vestige"] }` on `binder.soul_guardian_*` (and any future pact-gated feat/item) works on pass 1. | Does NOT rewrite `pact_magic_dag.ts`. |
| Existing class profiles & tags | **Reuse as-is** | `flight:good` / `can_fly` (`dnd35e_spatial_3d.ts`, 60 ft default), `sense_range:darkvision` (`sense_resolver.ts`), `trait:sustenance`, `trait:greater_sustenance`, `trait:no_food_or_water_needed`, `trait:sleep_2h_full_rest`, `trait:slippery_mind`, `trait:trapfinding`, `immune:poison:nonmagical`, `immune:disease:nonmagical`, `freeze_aging_penalties`, `immune_magical_aging`, `creatureTypeOverride` / `grantedSubtypes`, `activationCondition`, `milestoneOfFeatureId`. | Zero new class-specific engines for *ToB*, *MoI*, *ToM*, *Soulknife*, or *Spellthief* subsystems belonging to M245. |
| `scripts/audit-content-parity/ruleset_checks.ts` `directKeys` | **Extend verified key list** | Recognize `delayedDamageCapacityByLevel`, `sneakAttackRiders`, `effectiveClassLevelContribution`, `bonusFeatAllowedCategories`, and `bonusFeatPoolIgnorePrerequisites` (only keys with live `src/` consumers). | Does NOT suppress genuine prose-only features. |

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit | Action | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- | --- |
| Drowning / no-breath check | `src/systems/breath.system.ts:isEntityImmuneToDrowning` + `dnd35e_ruleset.ts:isActorImmuneToDrowning` | **Extend** | `shadowcaster.sustaining_shadow_4` (plus any future `trait:no_breathe` source) | Prevents dead `sustaining_shadow:no_breathe_eat_sleep` tag |
| Darkvision & magical darkness pierce | `sense_resolver.ts:resolveActorEffectiveSensoryProfile` + `cover_senses.ts:resolveTileLightReading` / `evaluateConcealmentAndSenses` | **Extend** | `shadowcaster.umbral_sight_30/60` | Reuses existing `hasMagicalDarknessOverride` (`cover_senses.ts:708`); prevents dead `senses:darkvision:*` & `senses:see_in_darkness` tags |
| Actor immunity checks (`energy_drain`, `mind_affecting`, `death_effects`, `fear`) | `semantic_tags.ts:hasActorImmunity` | **Create (Step 1)** | `combat_exchange_phases.ts:399`, `spell_cast_units.ts:531`, `psionics_resolver.ts:614`, `invariant_enforcement.ts:1256`, `pool_ability_resolver.ts:1213,2629,2858` | Fixes missing `energy_drain` check on melee riders & eliminates `immunities[]`-only drift ignoring `immune:*` tags |
| Conditional class-feature `grantedTags` | `semantic_tags.ts:projectDnD35ActorSemanticTags` (`activationCondition`) | **Reuse** (fix `pact:bound_vestige` ordering in `dnd35e_dag_adapter.ts`) | `binder.soul_guardian_fear`, `soul_guardian_slippery_mind`, `soul_guardian_energy_drain`, `soul_guardian_mind_blank` | Prevents unconditional Soul Guardian immunities when no vestige is bound |
| Flight mode resolution | `dnd35e_spatial_3d.ts:resolveDnD35eMovementModes` | **Reuse** | `favoredsoul.favored_soul_wings` (`flight:good` + `can_fly`) | Prevents dead `movement:fly_60` tag |
| Aging freeze & type override | `druid.timeless_body`, `monk.timeless_body`, `monk.perfect_self` pattern | **Reuse** | `soulborn.timeless_body`, `incarnate.true_incarnation` | Matches M237 patterns identically |
| Parity scanner backing check | `scripts/audit-content-parity/ruleset_checks.ts:hasGeneralBackingMechanics` | **Extend** | All 58 class JSONs (M238 + M239) | Prevents false-positive `prose_only_feature` on already-wired schema fields |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Mechanism / JSON | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Shadowcaster L20 No Breathe | `if (classId === 'shadowcaster' && level >= 20)` in `breath.system.ts` | `"grantedTags": ["trait:no_breathe"]` | **Yes** |
| Shadowcaster L2/L11 Umbral Sight | `senses:darkvision:30` custom string parser | `"modifiers": [{ "target": "sense_range:darkvision", "value": 30/60, "type": "untyped" }]` + `"grantedTags": ["trait:see_in_darkness"]` | **Yes** |
| Shadowcaster L7/L12/L17 Sustaining Shadow | `sustaining_shadow:*` & `immunity:*` dead tags | `trait:sustenance`, `trait:sleep_2h_full_rest`, `immune:poison:nonmagical`, `immune:disease:nonmagical`, `trait:greater_sustenance`, `trait:no_food_or_water_needed`, `trait:no_breathe` | **Yes** |
| Favored Soul L17 Wings | `movement:fly_60` dead tag | `"grantedTags": ["flight:good"]` + `"ruleOverrides": [{ "id": "favored_soul_wings_fly", "ruleKey": "can_fly", "value": true }]` | **Yes** |
| Binder Soul Guardian (L6/9/13/19) | Unconditional `immunity:*` tags or `if (hasBoundVestige)` in resolver | `"activationCondition": { "selfTagsAll": ["pact:bound_vestige"] }` + `"grantedTags": ["immune:fear"]` / `["trait:slippery_mind"]` / `["immune:energy_drain"]` / `["immune:mind_affecting"]` | **Yes** |
| Soulborn Timeless Body | Empty prose-only feature | `freeze_aging_penalties: true`, `immune_magical_aging: true` | **Yes** |
| Incarnate True Incarnation | `grantedTags: ["type:outsider"]` | `creatureTypeOverride: "outsider"`, `grantedSubtypes: ["native"]` | **Yes** |
| Beguiler Trapfinding | `feature:trapfinding` only | Align to canonical `["trait:trapfinding"]` (matching `rogue.json` & `spellthief.json`) | **Yes** |
| Progression milestone features (`crusader.steely_resolve_10..30`, `crusader.crusader_smite_2`, `soulknife.mind_blade_enhancement_1..5`, `soulknife.psychic_strike_2d8..5d8`, `shadowcaster.*_mysteries*`, `shadowcaster.unlimited_fundamentals`) | Duplicating resource pools or ignoring scanner | Link via canonical `"milestoneOfFeatureId": "<backingFeatureId>"` (verified existing key in `ruleset_checks.ts:237`) — and verify `description` accurately matches the backing profile! | **Yes** |
| `archivist.dark_knowledge`, `duskblade.arcane_attunement`, `duskblade.quick_cast`, `jesterbase.jesters_performance`, `soulborn.share_incarnum_defense`, `swordsage.dual_boost`, `incarnate.rapid_meldshaping` | Fake no-op `poolAction` stubs | Wire real `poolAction` where existing generic actions fit cleanly (e.g., `archivist.dark_knowledge` Tactics/Puissance/Foreknowledge via `aoe_ally_buff`, `soulborn.share_incarnum_defense` via `aoe_ally_buff`, `duskblade.quick_cast` only if already supported — otherwise mark honestly as M245 / follow-up rather than faking!). | **Yes** |

---

## 4. Concrete Step-by-Step Edit Plan

### Step 1 — Shared Primitives & DAG Ordering (Tier 1 & Tier 2)
1. **`src/constants/protocol_keys.constants.ts`:**
   - Add `NoBreathe: 'trait:no_breathe'` to `CONSOLE_TRAIT_TAG`.
2. **`src/systems/breath.system.ts`:**
   - In `isEntityImmuneToDrowning`, add `tags.includes(CONSOLE_TRAIT_TAG.NoBreathe)` and `traits.includes(CONSOLE_TRAIT_TAG.NoBreathe)`.
3. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`:**
   - Add `NoBreathe: 'trait:no_breathe'` and `SeeInDarkness: 'trait:see_in_darkness'` to `DND35E_TRAIT_TAG`.
4. **`src/rulesets/dnd35e/dnd35e_ruleset.ts`:**
   - In `isActorImmuneToDrowning`, also check `dag.selfTags.includes(DND35E_TRAIT_TAG.NoBreathe)`.
5. **`src/rulesets/dnd35e/types/stats.types.ts`:**
   - Add `readonly seeInDarkness?: boolean | undefined;` to `SensoryProfile` (optional so existing fixtures stay valid under `exactOptionalPropertyTypes: true`).
6. **`src/rulesets/dnd35e/spatial/sense_resolver.ts`:**
   - Compute `const seeInDarkness = tags.includes(DND35E_TRAIT_TAG.SeeInDarkness) || undefined;` and conditionally spread `...(seeInDarkness ? { seeInDarkness: true } : {})` into the returned `SensoryProfile`.
   - Ensure `senses.darkvisionRangeFt` works cleanly with `sense_range:darkvision` (note: keep `Math.max` semantics intact so `goggles_of_night` / `belt_of_dwarvenkind` don't double-stack).
7. **`src/rulesets/dnd35e/spatial/cover_senses.ts`:**
   - Expose the already-computed `hasMagicalDarknessOverride` (`cover_senses.ts:708`) as `isMagicalDarkness?: boolean` on `TileLightReading` (`isMagicalDarkness: hasMagicalDarknessOverride && level === 'darkness'`).
   - In `evaluateConcealmentAndSenses`, pass optional `isMagicalDarkness?: boolean` on `options` (default `false`); `isDarkClearedByDarkvision` becomes:
     ```ts
     const canSeeInDark =
       options?.isMagicalDarkness === true
         ? senses.seeInDarkness === true && senses.darkvisionRangeFt >= distanceFt
         : senses.darkvisionRangeFt >= distanceFt;
     const isDarkClearedByDarkvision = illumination === 'darkness' && canSeeInDark;
     ```
8. **`src/rulesets/dnd35e/semantic_tags.ts`:**
   - Export `hasActorImmunity(immunities: ReadonlyArray<string>, selfTags: ReadonlyArray<string>, key: string): boolean`:
     ```ts
     export function hasActorImmunity(
       immunities: ReadonlyArray<string>,
       selfTags: ReadonlyArray<string>,
       key: string
     ): boolean {
       return immunities.includes(key) || selfTags.includes(`${DND35E_TAG_PREFIX.Immune}${key}`);
     }
     ```
9. **Route all fragmented immunity checks through `hasActorImmunity`:**
   - `src/rulesets/dnd35e/combat/combat_exchange_phases.ts:399` — before incrementing `negativeLevels` on `rider.type === 'energy_drain'`, evaluate `targetDag` (or `dndData.immunities` + projected `selfTags`) and skip with a `CombatMiss` message if `hasActorImmunity(..., DND35E_IMMUNITY_KEY.EnergyDrain) || hasActorImmunity(..., DND35E_IMMUNITY_KEY.Negative)`.
   - `src/rulesets/dnd35e/magic/spell_cast_units.ts:531` — replace raw `imm.includes(...)` with `hasActorImmunity(imm, targetDag?.selfTags ?? [], ...)`.
   - `src/rulesets/dnd35e/magic/psionics_resolver.ts:614` — replace raw `targetDnd.immunities.includes('mind_affecting')` with `hasActorImmunity(targetDnd.immunities, targetSelfTags, DND35E_IMMUNITY_KEY.MindAffecting)`.
   - `src/rulesets/dnd35e/combat/invariant_enforcement.ts:1256` — compute `targetSelfTags` once and replace raw `latestTgt.immunities.includes('mind_affecting')` with `hasActorImmunity(latestTgt.immunities, targetSelfTags, DND35E_IMMUNITY_KEY.MindAffecting)`.
   - `src/rulesets/dnd35e/combat/pool_ability_resolver.ts:1213, 2629, 2858` — route through `hasActorImmunity`.
10. **`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`:**
    - Seed `DND35E_PACT_KEY.TagBoundVestige` into `preClassExistingTags` when `(dndData.boundVestiges ?? []).some((b) => b.expiresAtTurn > (state.globalTurn ?? 0))` **before** calling `projectDnD35ActorSemanticTags(...)` (line 660), so `activationCondition: { selfTagsAll: ["pact:bound_vestige"] }` on class features works on the very first DAG pass.

### Step 2 — Parity Scanner Key Accuracy
11. **`scripts/audit-content-parity/ruleset_checks.ts`:**
    - Add verified live-consumed schema keys to `directKeys`: `'delayedDamageCapacityByLevel'`, `'sneakAttackRiders'`, `'effectiveClassLevelContribution'`, `'bonusFeatAllowedCategories'`.

### Step 3 — Declarative Tier 3 Class JSON Fixes (`public/data/rulesets/dnd35e/classes/`)
12. **`favoredsoul.json`:**
    - `favored_soul_wings`: replace `grantedTags: ["movement:fly_60"]` with `grantedTags: ["flight:good"]` and `ruleOverrides: [{ "id": "favored_soul_wings_fly", "ruleKey": "can_fly", "value": true }]`.
13. **`shadowcaster.json`:**
    - `umbral_sight_30`: replace `grantedTags: ["senses:darkvision:30"]` with `modifiers: [{ "id": "umbral_sight_30_dv", "target": "sense_range:darkvision", "value": 30, "type": "untyped" }]`.
    - `umbral_sight_60`: replace `grantedTags: ["senses:darkvision:60", "senses:see_in_darkness"]` with `modifiers: [{ "id": "umbral_sight_60_dv", "target": "sense_range:darkvision", "value": 60, "type": "untyped" }]` + `grantedTags: ["trait:see_in_darkness"]`.
    - `sustaining_shadow_1`: replace `sustaining_shadow:meal_per_week` → `grantedTags: ["trait:sustenance"]`.
    - `sustaining_shadow_2`: replace `sustaining_shadow:sleep_1h` → `grantedTags: ["trait:sleep_2h_full_rest"]`.
    - `sustaining_shadow_3`: replace `immunity:poison:nonmagical`, `immunity:disease:nonmagical` → `grantedTags: ["immune:poison:nonmagical", "immune:disease:nonmagical"]`.
    - `sustaining_shadow_4`: replace `sustaining_shadow:no_breathe_eat_sleep` → `grantedTags: ["trait:greater_sustenance", "trait:no_food_or_water_needed", "trait:no_breathe"]`.
    - Mystery progression features (`fundamentals_of_shadow`, `apprentice_mysteries`, `apprentice_mysteries_sla`, `apprentice_mysteries_su`, `initiate_mysteries`, `initiate_mysteries_sla`, `master_mysteries`, `unlimited_fundamentals`, `shadowcaster_bonus_feat`): link honestly via `milestoneOfFeatureId` to `fundamentals_of_shadow` (wait — let's check if `milestoneOfFeatureId` counts as backing for `shadowcaster` OR keep `shadowMagicProfile` recognized cleanly; note `shadowMagicProfile` drives ALL of them inside `shadow_magic.ts`!).
14. **`binder.json`:**
    - `soul_guardian_fear`: add `activationCondition: { selfTagsAll: ["pact:bound_vestige"] }`, change `immunity:fear` → `immune:fear`.
    - `soul_guardian_slippery_mind`: add `activationCondition: { selfTagsAll: ["pact:bound_vestige"] }`, change `feature:slippery_mind` → `trait:slippery_mind` (keeping `feature:slippery_mind` too only if needed; check `rogue.json`!).
    - `soul_guardian_energy_drain`: add `activationCondition: { selfTagsAll: ["pact:bound_vestige"] }`, change `immunity:energy_drain` → `immune:energy_drain`.
    - `soul_guardian_mind_blank`: add `activationCondition: { selfTagsAll: ["pact:bound_vestige"] }`, change `immunity:mind_affecting` → `immune:mind_affecting`.
    - `binder_bonus_feat`: wire `bonusFeatAllowedCategories` / `bonusFeatPool` (verify existing Binder bonus feats in `public/data/rulesets/dnd35e/feats/` before committing the list).
15. **`soulborn.json`:**
    - `timeless_body`: add `ruleOverrides: [{ "id": "timeless_body_freeze_aging", "ruleKey": "freeze_aging_penalties", "value": true }, { "id": "timeless_body_immune_magical_aging", "ruleKey": "immune_magical_aging", "value": true }]`.
16. **`incarnate.json`:**
    - `true_incarnation`: replace `grantedTags: ["type:outsider"]` with `creatureTypeOverride: "outsider"`, `grantedSubtypes: ["native"]`.
17. **`beguiler.json`:**
    - `trapfinding`: align `feature:trapfinding` → `trait:trapfinding` (matching `rogue.json` and `spellthief.json`).
18. **`crusader.json` & `soulknife.json`:**
    - Add `milestoneOfFeatureId: "steely_resolve"` on `steely_resolve_10..30`, `milestoneOfFeatureId: "crusader_smite"` on `crusader_smite_2`.
    - Add `milestoneOfFeatureId: "mind_blade"` on `mind_blade_enhancement_1..5` and `milestoneOfFeatureId: "psychic_strike"` on `psychic_strike_2d8..5d8`.
19. **Honest audit of remaining prose-only features in `archivist`, `beguiler`, `binder`, `duskblade`, `favoredsoul`, `incarnate`, `jesterbase`, `soulborn`, `soulknife`, `spellthief`, `swordsage`, `totemist`, `truenamer`, `warblade`:**
    - Wire every feature that maps cleanly onto **existing** declarative primitives (`aoe_ally_buff`, `status_buff`, `modifiers`, `ruleOverrides`, `bonusFeatPool`).
    - Do **NOT** invent fake no-op `poolAction`s or bespoke class-ID code! Any feature that genuinely requires a new multi-step engine mechanic (e.g., *Archivist* Knowledge-check-gated DC scaling inside Dread Secret, *Beguiler* Feint-for-next-spell state machine, *Spellthief* Steal Spell Grace, *Truenamer* Truespeak-scrying, *Swordsage* Dual Boost double swift action) will be either cleanly implemented with a tiny **generic** primitive (only if 1–2 lines & reusable) OR explicitly documented as deferred to M245 / follow-up milestone in `docs/MILESTONES.md`.

### Step 4 — Live-Pipeline Tests & Full Verification
20. **Create `tests/dnd35e/m238_non_phb_base_classes_parity.test.ts`:**
    - Authentic live pipelines (`createLiveDnD35eActor`, `applyLevelUpToActor`, real `evaluateDnD35eEntityDAG`, `resolveDnD35eMovementModes`, `isEntityImmuneToDrowning`, `resolveActorEffectiveSensoryProfile`, `evaluateVisualDetection`, `processMeleeHit`/energy drain rider, `spell_cast_units` energy drain, `psionics_resolver` mind-affecting, `pact_magic` vestige binding/expiry):
      1. **Favored Soul L17 Wings:** `resolveDnD35eMovementModes` grants `fly: 60`; chasm/water traversal succeeds.
      2. **Shadowcaster L2 / L11 / L17 / L20:** darkvision 30 -> 60 ft, `seeInDarkness` clears **magical darkness** while standard darkvision does NOT, `immune:poison:nonmagical` / `immune:disease:nonmagical` block `origin:ex` afflictions but NOT magical `origin:sp`/`su`, and `trait:no_breathe` makes L20 Shadowcaster immune to drowning.
      3. **Binder L6 / L13 / L19 Soul Guardian:** WITHOUT a bound vestige, NO `immune:fear` / `immune:energy_drain` / `immune:mind_affecting` / `trait:slippery_mind`; WITH an active bound vestige, all 4 activate and block BOTH melee `energy_drain` riders (`combat_exchange_phases.ts`), spell `energy_drain` (`spell_cast_units.ts`), AND psionic `mind_affecting` (`psionics_resolver.ts`)!
      4. **Soulborn L20 Timeless Body & Incarnate L20 True Incarnation:** aging freeze rule overrides active; `type:outsider` + `subtype:native` projected cleanly.
      5. **Crusader / Soulknife / Spellthief / Warblade / Beguiler / Archivist:** live-verify `steely_resolve` buffer + `furious_counterstrike`, `indomitable_soul` non-stacking with `divine_grace`, `mind_blade` & `psychic_strike`, `weapon_aptitude` Fighter feat qualification offset `-2`, `trapfinding` canonical tag, and `still_mind` enchantment-only scoping.
21. **Refresh derived artifacts & run all 8 stages of `bash verify.sh`:**
    - `bun scripts/audit-content-parity.ts`
    - `bun scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-console.jsonl`
    - `bun scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl`
    - `bun scripts/audit-dnd35e-corpus.ts`
    - `bun scripts/map-codebase.ts`
    - `bash verify.sh` (0 errors across all 8 stages)

---

## 5. Cascading Effects & Dependency Check

- **Dependency direction (`lint:arch`):** `CONSOLE_TRAIT_TAG.NoBreathe` lives in `src/constants/` -> read by `src/systems/breath.system.ts` -> mirrored in `src/rulesets/dnd35e/constants/`. Zero cycles.
- **Save schema compatibility:** Zero breaking save-schema changes. `SensoryProfile.seeInDarkness` is optional (`exactOptionalPropertyTypes: true`).
- **SSOT sync:** `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md` regenerated via `bun scripts/map-codebase.ts` after adding `hasActorImmunity`.
- **Content parity reports:** `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json` updated cleanly.

---

## 6. Authentic Live-Pipeline Test Strategy

- Zero synthetic `DnD35EntityData` shortcuts for integration tests. Every class test creates a live PC with `createLiveDnD35eActor(...)` and levels up chronologically with `applyLevelUpToActor(...)`.
- Pure unit assertions allowed only on pure helpers (`hasActorImmunity`, `evaluateConcealmentAndSenses`).

---

## 7. Task-Specific Planning Considerations (Self-Extending)

1. **`combat_exchange_phases.ts` Energy Drain Immunity Check:** Check whether `evaluateDnD35eEntityDAG` is already available in `combat_exchange_phases.ts` (avoid adding an extra uncached DAG eval per hit unless `rider.type === 'energy_drain'`). Only evaluate when `rider.type === 'energy_drain'`.
2. **Existing `rogue.json` / `spellthief.json` / `beguiler.json` `trapfinding` & `slippery_mind`:** Verify whether any `src/` code checks `feature:trapfinding` or `feature:slippery_mind` before removing `feature:slippery_mind` on `binder.json` (in `rogue.json`, it carries BOTH `feature:slippery_mind` and `trait:slippery_mind` — keep `trait:slippery_mind` and remove only unregistered drift, or align cleanly!).
3. **Binder `activationCondition` & `pact:bound_vestige` Cache Invalidation:** Because `dnd35e_dag_adapter.ts` caches DAG results, confirm `boundVestiges` is already part of the DAG cache key (if `dndData` reference changes on bind/expire, cache invalidates automatically).
4. **D&D 3.5e `sense_range:darkvision` Floor vs. Additive:** Existing `sense_range:darkvision` items (`goggles_of_night`, `belt_of_dwarvenkind`) rely on `Math.max` semantics in `sense_resolver.ts`. We explicitly preserve `Math.max` here so we do not double-stack existing items; document `umbral_sight_30` additive `+30 ft` for races with pre-existing darkvision as a minor known nuance if a follow-up adds a separate `sense_range:darkvision_bonus` modifier.
5. **No Fake `poolAction` Wiring:** Under `ruleset_checks.ts` (tightened in M237), we only wire real working `poolAction` descriptors or genuine `milestoneOfFeatureId` references — never empty stubs — and update `docs/MILESTONES.md` accurately with any deferred M245 items.

---

## Phase 2 Checklist

- [x] **Re-Evaluate Generalizations Against Concrete Design** (§1)
- [x] **SPOC & Reuse Table** (§2)
- [x] **Declarative Purity & Canonical Schema Audit** (§3)
- [x] **Cascading Effects & Dependency Check** (§5)
- [x] **Authentic Live-Pipeline Test Strategy** (§6)
- [x] **Task-Specific Planning Considerations (Self-Extending)** (§7)
