# Phase 2 Implementation Plan — Task 255.3b: Expanded Psionics & Complete Psionic Full Catalogs (Merged)

## 1. Confirmed Scope & Current Baseline (`ddcbb3b1` → Completion)

- **Powers (`psionic_powers/`):** `432` JSON files on disk (`42` previously registered + `390` new). Verify zero hollowness & register all IDs in `system_content_psionic_ids.ts`.
- **Mantles (`mantles/`):** `15` on disk (`chaos`–`freedom`); author remaining **15** standard mantles (`good`–`time`) + **4** CPsi Elemental Variant Mantles (`air`, `earth`, `fire`, `water`) = **34 total**, fix mismatched power IDs, and register in `system_content_mantle_ids.ts`.
- **Base Classes (`7` new + `soulknife`):** `psion`, `psychic_warrior`, `wilder`, `ardent`, `divine_mind`, `erudite`, `lurk` already on disk — upgrade deep class mechanics (*Divine Mind* `class_minus_4` ML & `activeStanceGroups['psychic_aura']`, *Wilder* Wild Surge/Enervation/Euphoria, *Erudite* daily unique cap, *Lurk* Lurk Augments & focus-gated sneak attack, *Soulknife* `bladewind` Mind Blade guard + `free_draw` pool cost override), and register all IDs in `system_content_class_ids.ts`.
- **Prestige Classes (`17` total: `9` XPH + `8` CPsi):** Already on disk — fix 3 Zod schema failures (`fist_of_zuoken`, `illumine_soul`, `zerth_cenobite`), extend `manifested_weapon.ts` + `attack_routine.ts` for *Soulbow* Mind Arrow & *Pyrokineticist* Fire Lash, wire *Anarchic Initiate* surge stacking, and register all IDs in `system_content_class_ids.ts`.
- **Playable Psionic Races (`11` new + `duergar`):** Already on disk — fix 4 Zod schema failures (`blue`, `dromite`, `thri_kreen`, `unbodied`) and register all IDs in `system_content_world_ids.ts`.
- **Psionic & Metapsionic Feats (`feats/`):** Audit & author missing XPH (`psionic/`) & CPsi (`complete_psionic/`) feats (starting with `psicrystal_affinity` and any PrC/compendium psionic feats not yet on disk), register in `system_content_feat_ids_*.ts`.

---

## 2. Phase 2 Checklist Audits

### 2.1 Console-First Composition & Polymorphic Units Re-Check
- **Tier 1 Console Reuse:**
  - *Divine Mind* *Psychic Aura* (`1 → 2 → 3` simultaneous auras) composes directly onto Tier 1 `TacticalDoctrineComponent.activeStanceGroups['psychic_aura']` (`trimConsoleStanceGroupToCapacity`).
  - *Lurk Augments*, *Wild Surge* / *Surging Euphoria*, and *ResourcePoolComponent* (`power_points`, `psionic_focus`, `pla:*`) compose on Tier 1 `StatusEffectsComponent` + `runValidatedAction`.
  - **Explicit Non-Goals:** Zero psionics-specific fields in Tier 1 `GameState` or Console components; zero bespoke per-power `.ts` handlers; zero `advancedPsionicClassId` (use `advancedPrestigeTargets.psionics`).
- **Tier 2 Cartridge SPOCs:**
  1. `DnD35PsionicClassProfileSchema`: Add `manifesterLevelFormula: z.enum(['full', 'class_minus_4', 'half']).default('full')`, `disciplineSpecializationRequired: z.boolean().default(false)`, and `uniquePowersPerDayByClassLevel: z.record(z.string(), z.number().int().nonnegative()).optional()`.
  2. `psionics_scaling.ts` & `psionics_resolver.ts`:
     - Honor `manifesterLevelFormula` inside `computeActorPsionicsSummary`.
     - **Fix bug:** Pass `sysContent: sys` at both `resolvePsionicPowerScale` call sites in `psionics_resolver.ts` (`initiatePsionicAbilityUse` & `executePsionicPower`).
     - Wire Wild Surge / Chaotic Surge (`wild_surge_max_boost` `StatModifier` + surge boost option + `5% * boost` enervation vs *Surging Euphoria*) and Erudite daily unique power limit inside `psionics_resolver.ts` Validate → Execute → Commit flow.
  3. `ledger_resource_pools.ts`:
     - Extend `resolveEffectivePoolActionCost` to also collect `poolActionCostOverrides` from active, non-suppressed `classDef.featureDetails`.
  4. `manifested_weapon.ts`, `attack_routine.ts`, `dnd35e_combat_adapter.ts`, `pool_units_subsystems.ts`:
     - Remove `skipFeatCheck: true` bypass in `executeWhirlwindFullAttack` / `bladewind`; gate `soulknife.json`'s `bladewind` via declarative `WhirlwindFullAttack` `ruleOverrides` with `condition: { selfTagsAll: ['weapon:mind_blade'] }`.
     - Extend `DnD35ManifestedWeaponProfileSchema` forms + `manifested_weapon.ts` + `attack_routine.ts` for ranged/touch manifested weapons (`attackMode?: 'melee' | 'ranged' | 'ranged_touch'`, `rangeIncrementFt`, `maxReachFt`, `damageAbilityOverride`) and `classLevelStackingOverrides` for `Soulbow` + `Soulknife` enhancement stacking.
  5. `builder_types.ts`, `builder_hydrator_creation.ts`, `builder_hydrator_levelup.ts`, `ledger_history_accumulator.ts`:
     - Propagate `selectedPsionicPowers`, `selectedMantles`, and Psion discipline `classFeatureChoiceValues` cleanly into `knownPsionicPowersByClass` and `dndData.mantles`.

### 2.2 SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Per-Class ML, Formula & Shared PP** | Extend `psionics_scaling.ts` + `prestige_advancement.ts` (`'psionics'`) | `ledger_resource_pools.ts`, `psionics_resolver.ts` (pass `sysContent: sys`), builder | Prevents `track.levels` naive sums & missing `class_minus_4` (*Divine Mind*) / PrC advancement |
| **Class-Feature Pool Action Cost** | Extend `resolveEffectivePoolActionCost` (`ledger_resource_pools.ts`) | `soulknife.free_draw`, all pool activations | Prevents hardcoded `if (hasFeature('free_draw'))` bypasses |
| **Mind Blade Bladewind Guard** | Reuse `canExecuteWhirlwindAttack` (`cleave_whirlwind.ts`) + `executeWhirlwindFullAttack` | `pool_units_subsystems.ts`, `soulknife.bladewind` | Prevents Bladewind firing without a materialized Mind Blade |
| **Ranged/Touch Manifested Weapons** | Extend `manifested_weapon.ts` + `attack_routine.ts` | `soulknife`, `soulbow`, `pyrokineticist` | Prevents parallel Mind Arrow / Fire Lash combat subsystems |
| **Mantle & Aura Projection** | Reuse `evaluateEffectBundle` + `dnd35e_passive_aura_helper.ts` + `activeStanceGroups['psychic_aura']` | `ardent`, `divine_mind`, all 34 mantles | Zero bespoke mantle-effect engine |
| **Power Execution & Wild Surge** | Extend `psionics_resolver.ts` + reuse `capability_effect_bridge.ts` | All 432 powers, PLAs, Wilder, Anarchic Initiate, Erudite | Zero per-power execution branches |

### 2.3 Declarative Purity & "New Content Mod" Litmus Test

| Behavior | Rejected Specific Branch / Shortcut | Chosen Generic / Polymorphic Mechanism | Passes Litmus Test? |
| --- | --- | --- | --- |
| `Divine Mind` delayed ML (`ML = level - 4`) | `if (classId === 'divine_mind')` | `psionicProfile.manifesterLevelFormula: 'class_minus_4'` | **Yes** |
| `soulknife.bladewind` Mind Blade requirement | `executeWhirlwindFullAttack(..., { skipFeatCheck: true })` | `ruleOverrides: [{ ruleKey: 'whirlwind_full_attack', value: true, condition: { selfTagsAll: ['weapon:mind_blade'] } }]` | **Yes** |
| `Wild Surge` + `Anarchic Initiate` stacking | `if (classId === 'wilder')` | Countable `wild_surge_max_boost` `StatModifier` + surge options in `psionics_resolver.ts` | **Yes** |
| `Mind Arrow` / `Fire Lash` attack modality | Hardcoded Soulbow/Pyro branches | `attackMode: 'ranged' \| 'ranged_touch'`, `rangeIncrementFt`, `maxReachFt`, `damageAbilityOverride` | **Yes** |
| `Psion` discipline specialization | `if (classId === 'psion')` | `psionicProfile.disciplineSpecializationRequired` + `parameterizedChoice` | **Yes** |

### 2.4 Authentic Live-Pipeline Test Strategy

Author `tests/dnd35e/m255_3b_psionics_full_catalogs.test.ts` exercising real `applyCharacterCreationToPlayer` / `applyLevelUpToActor` + live resolvers:
1. **Catalog Zod, Reference & Zero-Hollowness Audit:** All 432 powers, 34 mantles, 7 base classes, 17 PrCs, 11 races, and new psionic feats load cleanly with 0 missing refs & 0 hollow entries.
2. **Dual-Progression & Multiclass XPH p. 64:** `Psion 3 / Wizard 3 → Cerebremancer 1` advances both `'arcane'` & `'psionics'`; `Psion 3 / Psychic Warrior 2` pools shared PP while keeping separate per-class ML (`psion: 3`, `psychic_warrior: 2`); `Divine Mind 6` enforces `class_minus_4` ML (`ML = 2`).
3. **Soulknife Parity (`free_draw`, `bladewind`, `knife_to_the_soul`):** Verifies free draw, Bladewind blocked without Mind Blade & hitting multiple foes when materialized, and Knife to the Soul discharging Int/Wis/Cha damage via `applyDnD35eAbilityLossToActor`.
4. **Class & PrC Signatures:** *Wilder* Wild Surge + enervation/euphoria, *Erudite* daily unique cap, *Lurk* Augment + focused sneak attack, *Ardent*/*Divine Mind* mantles & multi-aura stance group, *Soulbow* Mind Arrow ranged Wis damage & enhancement stacking, *Pyrokineticist* Fire Lash ranged touch, *Psion Uncarnate* incorporeal form.

---

## 3. Remaining Execution Steps

### Step 1 — Engine Fixes & Merged Primitives (`src/rulesets/dnd35e/`)
- Pass `sysContent: sys` at both `resolvePsionicPowerScale` calls in `psionics_resolver.ts`; add Wild Surge (`wild_surge_max_boost`, enervation, Surging Euphoria) & Erudite daily unique power tracking.
- Add `manifesterLevelFormula`, `disciplineSpecializationRequired`, and `uniquePowersPerDayByClassLevel` to `DnD35PsionicClassProfileSchema` (`psionics_system.types.ts`) and wire into `psionics_scaling.ts`.
- Extend `resolveEffectivePoolActionCost` (`ledger_resource_pools.ts`) to scan `classDef.featureDetails`.
- Remove `skipFeatCheck: true` bypass in `dnd35e_combat_adapter.ts` / `pool_units_subsystems.ts`; gate `soulknife.json` `bladewind` with `{ selfTagsAll: ['weapon:mind_blade'] }`.
- Extend `DnD35ManifestedWeaponProfileSchema`, `manifested_weapon.ts`, `attack_routine.ts`, and `dnd35e_ranged_adapter.ts` for `attackMode` (`melee` | `ranged` | `ranged_touch`), `rangeIncrementFt`, `maxReachFt`, `damageAbilityOverride`, and `classLevelStackingOverrides`.
- Wire `selectedPsionicPowers`, `selectedMantles`, and Psion discipline choice across `builder_types.ts`, `builder_hydrator_creation.ts`, `builder_hydrator_levelup.ts`, `builder_levelup_record.ts`, and `ledger_history_accumulator.ts`.

### Step 2 — Repair Existing JSONs & Complete Mantles Registry
- Fix 3 PrC Zod errors (`fist_of_zuoken.json`, `illumine_soul.json`, `zerth_cenobite.json`), 4 Race Zod errors (`blue.json`, `dromite.json`, `thri_kreen.json`, `unbodied.json`), and upgrade `divine_mind.json`, `wilder.json`, `erudite.json`, `lurk.json`, `soulknife.json`, `soulbow.json`, `pyrokineticist.json`.
- Fix dangling power IDs in existing 15 mantles, author remaining **15** standard mantles (`good`–`time`) + **4** variant elemental mantles (`air`, `earth`, `fire`, `water`) = **34 mantles**.

### Step 3 — Audit Powers & Author Missing XPH / Complete Psionic Feats
- Audit all 432 `psionic_powers/*.json` files for zero hollowness (`tag-or-schema=0`, `prose-only=0`) and valid cross-references.
- Diff `docs/dnd35e/corpus/compendium/feats/{psionic,complete_psionic}/` against existing `feats/` and author all missing XPH & CPsi psionic/metapsionic/racial/host/ectopic feats (including `psicrystal_affinity`).

### Step 4 — Register Content IDs, Sync SSOT & Parity Baseline
- Populate `system_content_psionic_ids.ts`, `system_content_class_ids.ts`, `system_content_world_ids.ts`, `system_content_mantle_ids.ts`, and `system_content_feat_ids_*.ts`.
- Register `system_content_mantle_ids.ts` & updated files in `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_DND35E.md`.
- Run `bun scripts/audit-content-parity.ts` to refresh `CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json`.

### Step 5 — Live-Pipeline Tests, Milestones & Full 8-Stage Verification
- Write `tests/dnd35e/m255_3b_psionics_full_catalogs.test.ts` and update `cartridge_pyramid.test.ts`, `classes_builder.test.ts`, and `audit_content_parity.test.ts` (picking an `M255.4`/`M256` negative calibration target).
- Mark Task 255.3b `[x]` in `docs/MILESTONES.md` and pass all 8 stages of `./verify.sh`.
