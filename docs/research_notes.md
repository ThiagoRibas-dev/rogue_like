# Phase 1 Research Notes — Task 255.3b: Expanded Psionics Handbook (XPH) & Complete Psionic (CPsi) Full Catalogs, Engine Bridge, 7 Base Classes, 17 PrCs, Mantles, Races & Feats

## 1. Problem Space & Exact Official Scope

Per `docs/MILESTONES.md` (Task 255.3b), complete parity across both *Expanded Psionics Handbook (XPH)* and *Complete Psionic (CPsi)* (`https://srd.dndtools.org/srd/meta/books/3.5/CompletePsionic.html`):

| Category | Pre-255.3b Baseline | Current on Disk (`ddcbb3b1`) | Remaining Target | Source / Reference |
| --- | --- | --- | --- | --- |
| **Psionic Powers** (`psionic_powers/*.json`) | 42 | **432** JSONs | Verify 0 hollow + register in `system_content_psionic_ids.ts` | `docs/dnd35e/corpus/compendium/psionics/powers/` (XPH + CPsi) |
| **Psionic Base Classes** (`classes/*.json`) | 1 (`soulknife`) | **8** (`soulknife` + `psion`, `psychic_warrior`, `wilder`, `ardent`, `divine_mind`, `erudite`, `lurk`) | Register IDs + wire deep class mechanics (*Wild Surge*, *Erudite Repertoire*, *Lurk Augment*, *Divine Mind* ML & multi-aura, builder) | XPH (4) + CPsi (4) |
| **Psionic Prestige Classes** (`classes/*.json`) | 0 | **17** (`9` XPH + `8` CPsi) | Fix 3 Zod errors (`fist_of_zuoken`, `illumine_soul`, `zerth_cenobite`), register IDs, wire ranged/touch manifested weapons (*Soulbow*, *Pyrokineticist*) + *Anarchic Initiate* / *Thrallherd* | XPH (9) + CPsi (8) |
| **Complete Psionic Mantles** (`mantles/*.json`) | 0 | **15** (`chaos`–`freedom`) | Author remaining **15** standard (`good`–`time`) + **4** CPsi Variant Elemental Mantles (`air`, `earth`, `fire`, `water`) = **34 total**, fix power IDs, register in `system_content_mantle_ids.ts` | `Divinemind.md` + `Ardent.md` |
| **Playable Psionic Races** (`races/*.json`) | 1 (`duergar`) | **12** (+11: 10 XPH + `synad`) | Fix 4 Zod errors (`blue`, `dromite`, `thri_kreen`, `unbodied`) + register in `system_content_world_ids.ts` | XPH (10) + CPsi (`synad`) |
| **Psionic & Metapsionic Feats** (`feats/*.json`) | 26 psionic (385 total) | 26 psionic | Author missing **XPH (`psionic/`) & CPsi (`complete_psionic/`)** feats + register in `system_content_feat_ids_*.ts` | `docs/dnd35e/corpus/compendium/feats/{psionic,complete_psionic}/` |
| **Allowlist Cleanup** (`M255.3`) | 3 (`soulknife.*`) | Pruned in `ddcbb3b1` (`48 → 45`) | Fix `bladewind` Mind Blade guard (`canExecuteWhirlwindAttack`) + wire `free_draw` in `resolveEffectivePoolActionCost` | `docs/dnd35e/content_parity_allowlist.json` |

---

## 2. Phase 1 Checklist & Merged Codebase Audit

### 2.1 Console-First Composition & Anti-Silo Trade-Off Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Shared Power Points Pool & Per-Class Manifester Level** | Tier 1 `ResourcePoolComponent` (`power_points`) + Tier 2 `prestige_advancement.ts` (`'psionics'`) | `ResourcePoolComponent` already owns `power_points`, `psionic_focus`, `lurk_augment`; `prestige_advancement.ts` owns `'psionics'`. | XPH bonus PP (`floor(mod * ML / 2)`), half/offset ML (`Divine Mind`), and per-class ML (XPH p. 64) belong in Tier 2 `psionics_scaling.ts`. | **Reuse Tier 1 `ResourcePoolComponent`; extend Tier 2 `psionics_scaling.ts` + `ledger_resource_pools.ts`.** |
| **Divine Mind Multi-Aura Switching** (`1 → 2 → 3` auras) | Existing Tier 1 `TacticalDoctrineComponent.activeStanceGroups` (`stance.system.ts`) | Already supports arbitrary named stance groups (`'psychic_aura'`) with dynamic capacity (`1/2/3`) & zero new Tier 1 fields. | Aura radius (`5..50 ft`) & morale bonuses stay in Tier 2 `dnd35e_passive_aura_helper.ts` / Tier 3 JSON. | **Reuse existing Tier 1 `activeStanceGroups`.** |
| **Psionic Power Execution** (`432` powers) | Tier 2 `capability_effect_bridge.ts` (`buildSyntheticCapabilitySpell` + `applyResolvedSpellEffectsToTarget`) | `psionics_resolver.ts` already routes `effectUnits` through `capability_effect_bridge.ts` + `spell_cast_effects.ts`. | Augmentation cap (`basePp + augment + metaFee <= ML`), *Wild Surge*, & *Erudite* daily unique cap belong in `psionics_resolver.ts`. | **Reuse Tier 2 `capability_effect_bridge.ts`; extend `psionics_resolver.ts`.** |
| **Class-Feature Pool Action Overrides** (`soulknife.free_draw`) | Extend Tier 2 SPOC `resolveEffectivePoolActionCost` (`ledger_resource_pools.ts`) | Makes `poolActionCostOverrides` source-agnostic across feats, domains, AND class features (beyond only `materializeManifestedWeapon`). | D&D registry schemas stay in Tier 2. | **Extend `resolveEffectivePoolActionCost` to also scan `classDef.featureDetails`.** |
| **Ranged & Touch Manifested Weapons** (*Soulbow* Mind Arrow, *Pyrokineticist* Fire Lash) | Extend Tier 2 `manifested_weapon.ts` + `attack_routine.ts` + `dnd35e_ranged_adapter.ts` | Avoids bespoke one-off Mind Arrow / Fire Lash handlers; benefits future *Call Weaponry* overlays automatically. | Specific form tables stay in Tier 3 JSON (`soulbow.json`, `pyrokineticist.json`). | **Extend Tier 2 `manifested_weapon.ts` + `attack_routine.ts`.** |
| **Soulknife `bladewind`, `free_draw` & `knife_to_the_soul`** | Tier 2 `canExecuteWhirlwindAttack` + `executeWhirlwindFullAttack` + `manifested_weapon.ts` + `applyDnD35eAbilityLossToActor` | Declarative `WhirlwindFullAttack` `ruleOverride` gated by `{ selfTagsAll: ['weapon:mind_blade'] }` prevents firing without a Mind Blade; `knife_to_the_soul` composes on `applyDnD35eAbilityLossToActor`. | Melee BAB/weapon math stays in Tier 2 combat adapters. | **Enforce `canExecuteWhirlwindAttack` (`selfTagsAll: ['weapon:mind_blade']`) & keep declarative `manifested_weapon.ts`.** |

### 2.2 Merged Key Engine, Schema & SPOC Audit Findings

1. **`psionics_resolver.ts` Silent `sysContent` Omission (`lines 169 & 270`):**
   - `initiatePsionicAbilityUse` and `executePsionicPower` still call `resolvePsionicPowerScale(...)` **without passing `sysContent: sys`**, so default invocations bypass `computeActorPsionicsSummary`'s class & `'psionics'` PrC lookup! Both call sites must pass `sysContent: sys`.
2. **`psionicProfile.manifesterLevelFormula` & Offset Progression (`Divine Mind`):**
   - `psionics_scaling.ts` (`ddcbb3b1`) treats every `psionicProfile` as `effMl` (1:1 class level). *Divine Mind* (CPsi p. 9) has ML = `max(0, classLevel - 4)` (0 powers/PP at levels 1–4). Adding `manifesterLevelFormula: 'full' | 'class_minus_4' | 'half'` (default `'full'`) + `disciplineSpecializationRequired` on `DnD35PsionicClassProfileSchema` models this declaratively without class-ID checks.
3. **Soulknife `bladewind` & `free_draw` Hardening (`ddcbb3b1` Audit):**
   - **`bladewind`:** `ddcbb3b1` added `skipFeatCheck: true` to `executeWhirlwindFullAttack`, bypassing `canExecuteWhirlwindAttack` so `bladewind` can fire even without a materialized Mind Blade! Because `dnd35e_dag_adapter.ts:1163` already projects `'weapon:mind_blade'` into `selfTags`, adding `{ "id": "soulknife_bladewind_whirlwind", "ruleKey": "whirlwind_full_attack", "value": true, "condition": { "selfTagsAll": ["weapon:mind_blade"] } }` to `soulknife.json` and removing `skipFeatCheck: true` enforces RAW cleanly.
   - **`free_draw`:** `manifested_weapon.ts` checks `FreeDrawManifestedWeapon`, and extending `resolveEffectivePoolActionCost` (`ledger_resource_pools.ts`) to also scan `classDef.featureDetails` ensures pool-bar/action-cost resolution agrees for any class-feature `poolActionCostOverrides`.
4. **Ranged & Touch Manifested Weapons (*Soulbow* `Mind Arrow` & *Pyrokineticist* `Fire Lash`):**
   - `soulbow.json` & `pyrokineticist.json` define `manifestedWeaponProfile`, but `DnD35ManifestedWeaponProfileSchema` lacks `attackMode` (`'melee' | 'ranged' | 'ranged_touch'`), `rangeIncrementFt`, `maxReachFt`, `damageAbilityOverride`, and Soulknife↔Soulbow `enhancement`/`psychicStrike` stacking (`classLevelStackingOverrides`). Extending `manifested_weapon.ts` + `attack_routine.ts` makes both playable without parallel handlers.
5. **Wild Surge (*Wilder*/*Anarchic Initiate*), *Erudite* Repertoire Cap, *Lurk* Augments & *Divine Mind* Auras:**
   - **Wilder / Anarchic Initiate:** Countable `wild_surge_max_boost` `StatModifier` + surge boost option in `psionics_resolver.ts` (ML/PP boost without extra PP cost, deterministic `5% * boost` enervation vs *Surging Euphoria* morale status).
   - **Erudite:** Track daily unique power IDs manifested capped by `uniquePowersPerDayByClassLevel`.
   - **Lurk:** Wire `lurk_augment` `poolAction` (swift-action queued hit rider) + gate `psionic_sneak_attack` on `{ selfTagsAll: ['status:psionically_focused'] }`.
   - **Builder & Level History (`builder_types.ts`, `builder_hydrator_*`, `ledger_history_accumulator.ts`):** Propagate `selectedPsionicPowers`, `selectedMantles`, and Psion discipline `classFeatureChoiceValues` cleanly into `knownPsionicPowersByClass` & `dndData.mantles`.
6. **Partially Executed Schema & Reference Issues Caught on Disk (`ddcbb3b1`):**
   - **3 PrCs** (`fist_of_zuoken.json`, `illumine_soul.json`, `zerth_cenobite.json`) fail Zod due to missing `id` on `classLevelStackingOverrides`.
   - **4 Races** (`blue.json`, `dromite.json`, `thri_kreen.json`, `unbodied.json`) fail Zod due to missing `condition` on `conditionalModifiers` (should be `modifiers`).
   - **Existing 15 mantles** contain mismatched power IDs (`psionic_plane_shift` → `plane_shift_psionic`, `hostile_empathic_transfer` → `empathic_transfer_hostile`, `greater_teleport` → `teleport_psionic_greater`, `psionic_fly` → `fly_psionic`, `moment_of_prescience` → existing precognition/power ID).
   - **478 unregistered files & 1 SSOT parity error** in `scripts/run-validator.ts` (`system_content_psionic_ids.ts` still `42`, `system_content_class_ids.ts` still `91`, `system_content_world_ids.ts` still `231`, `system_content_mantle_ids.ts` still `[]`, and `system_content_mantle_ids.ts` missing from `docs/ssot/ssot_dnd35e.json`).

### 2.3 Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Tier 1 Console:** Zero new Tier 1 primitives required (reuses `ResourcePoolComponent`, `StatusEffectsComponent`, `TacticalDoctrineComponent.activeStanceGroups`, `PointAllocationComponent`, `runValidatedAction`).
- **Tier 2 Cartridge:** Declarative `DnD35PsionicClassProfileSchema` (`manifesterLevelFormula`, `disciplineSpecializationRequired`, `uniquePowersPerDayByClassLevel`), `DnD35PsionicMantleDefinitionSchema`, `wild_surge_max_boost` `StatModifier`, extended `manifested_weapon.ts` (`attackMode`, ranged/touch, stacking, `knife_to_the_soul`), `psionics_resolver.ts` (`sysContent`, Wild Surge, Erudite cap), and builder/history propagation. Zero class-ID or content-ID branches.
- **Tier 3 JSON:** Complete powers, classes, PrCs, mantles (standard + elemental variants), races, and XPH/CPsi feats authored declaratively.

### 2.4 Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Wire `sysContent`, `manifesterLevelFormula`, Wild Surge, Erudite cap, Lurk Augment, & `resolveEffectivePoolActionCost` (`featureDetails`) | `psionics_system.types.ts`, `psionics_scaling.ts`, `psionics_resolver.ts`, `ledger_resource_pools.ts` | `builder_*`, `ledger_history_accumulator.ts`, `attack_routine.ts`, `manifested_weapon.ts` | `divine_mind.json`, `wilder.json`, `erudite.json`, `lurk.json`, `soulknife.json`, `soulbow.json`, `pyrokineticist.json` |
| Fix 3 PrCs + 4 Races + 15 mantles; author remaining 19 mantles & missing XPH/CPsi feats; register all IDs | `system_content_psionic_ids.ts`, `system_content_class_ids.ts`, `system_content_world_ids.ts`, `system_content_mantle_ids.ts`, `system_content_feat_ids_*.ts` | `scripts/run-validator.ts`, `cartridge_pyramid.test.ts`, `classes_builder.test.ts`, `audit_content_parity.test.ts` | `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_DND35E.md`, `CONTENT_PARITY_REPORT.md`, `docs/MILESTONES.md` |
| Remove `skipFeatCheck: true` on `bladewind` & enforce `weapon:mind_blade` rule override | `pool_units_subsystems.ts`, `dnd35e_combat_adapter.ts`, `soulknife.json` | `audit_content_parity.test.ts` (update negative calibration target off `soulknife.bladewind`) | `docs/dnd35e/content_parity_allowlist.json` (`48 → 45`) |
