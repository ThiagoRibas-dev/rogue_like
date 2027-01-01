# Phase 2 Implementation Plan — Task 255.3b: Expanded Psionics Handbook (XPH) & Complete Psionic (CPsi) Full Catalogs

## 1. Confirmed Decisions from Phase 1
- **Q1 (Scope):** Author **everything** from both *Expanded Psionics Handbook (XPH)* and *Complete Psionic (CPsi)*:
  - **388 new Psionic Powers** (`42` existing → **`430` total**)
  - **29 Complete Psionic Mantles** (new self-contained `mantles/` registry)
  - **7 new Base Classes** (`psion`, `psychic_warrior`, `wilder`, `ardent`, `divine_mind`, `erudite`, `lurk`) + **`soulknife`** parity (`bladewind`, `free_draw`, `knife_to_the_soul`, pruning the final **3** `M255.3` allowlist rows: `48 → 45`)
  - **17 new Prestige Classes** (`9` XPH + `8` CPsi)
  - **11 new Playable Psionic Races** (`10` XPH + `synad` from CPsi; `duergar` already exists)
  - **136 new Psionic & Metapsionic Feats** (`62` XPH + `74` CPsi, bringing total feats `385 → 521`)
- **Q2 (Mantles):** Dedicated self-contained `public/data/rulesets/dnd35e/mantles/` registry mirroring `domains/`, reusing `DnD35EffectBundleSchema` and `DnD35PassiveAuraSchema`.
- **Q3 (Execution Order):** Wire all reusable Tier 2 primitives first (**Step 1**), then author all Tier 3 content en-masse via parallel subagent batches (**Steps 2–6**), followed by live-pipeline tests and full 8-stage verification (**Step 7**).

---

## 2. Phase 2 Checklist Audits

### 2.1 Console-First Composition & Polymorphic Units Re-Check
- **Tier 1 Console:** Zero new Tier 1 primitives required — `ResourcePoolComponent` (`power_points`, `psionic_focus`, `pla:*`), `StatusEffectsComponent`, `runValidatedAction`, and `applyStatusEffect` already cover all psionic pool/buff/action lifecycles.
- **Tier 2 Cartridge:**
  - `psionicProfile` on `DnD35ClassDefinitionSchema` composes directly onto `prestige_advancement.ts` (`'psionics'`) and `ledger_resource_pools.ts` (`power_points`).
  - `DnD35PsionicMantleDefinitionSchema` composes directly onto `evaluateEffectBundle` (`dnd35e_dag_adapter.ts`, `semantic_tags.ts`) and `dnd35e_passive_aura_helper.ts`.
  - Soulknife's `free_draw`, `bladewind`, and `knife_to_the_soul` compose onto `manifested_weapon.ts`, `combat_exchange_pipeline.ts`, and `applyDnD35eAbilityLossToActor` via polymorphic `manifest_weapon_action`.
- **Explicit Non-Goals:** No bespoke per-power `.ts` handlers, no separate `advancedPsionicClassId` field (must use `advancedPrestigeTargets.psionics`), and no legacy fallback reads.

### 2.2 SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Per-Class ML & Shared PP Pool** | Extend `src/rulesets/dnd35e/magic/psionics_scaling.ts` (`computeActorPsionicsSummary`, `resolvePowerManifesterLevel`) | `ledger_resource_pools.ts`, `psionics_resolver.ts`, `dnd35e_quickcast_model.ts` | Prevents naive `track.levels` summing across multiclass psionic classes & enforces XPH p. 64 + p. 18 bonus PP |
| **Prestige Psionic Advancement** | Extend `src/rulesets/dnd35e/progression/prestige_advancement.ts` (`'psionics'` slot) | `psionics_scaling.ts`, `builder_levelup_*` | Prevents bespoke PrC ML math for all 17 psionic PrCs |
| **Psionic Mantle Projection** | Reuse `evaluateEffectBundle` + `dnd35e_passive_aura_helper.ts` + `semantic_tags.ts` | `dnd35e_dag_adapter.ts`, `dnd35e_passive_aura_helper.ts`, `semantic_tags.ts` | Zero separate mantle-effect engine; mirrors `domains/` |
| **Psionic Power Execution** | Reuse `psionics_resolver.ts` + `capability_effect_bridge.ts` | All 430 powers & PLAs | Zero parallel power-effect engine |
| **Manifested Weapon Actions** | Extend `src/rulesets/dnd35e/magic/manifested_weapon.ts` + `manifest_weapon_action` unit | `soulknife.json` (`free_draw`, `bladewind`, `knife_to_the_soul`) + `soulbow.json` | Eliminates all 3 `M255.3` Soulknife allowlist stubs |

### 2.3 Declarative Purity & "New Content Mod" Litmus Test

| Behavior | Rejected Specific Branch / Shortcut | Chosen Generic / Polymorphic / JSON Mechanism | Passes Litmus Test? |
| --- | --- | --- | --- |
| Psionic class PP & ML progression | `if (classId === 'psion' \|\| classId === 'wilder')` | `cls.psionicProfile` (`powerPointsByClassLevel`, `governingAbility`, `bonusPowerPointsFromAbility`) | Yes |
| Psionic PrC manifesting advancement | Hardcoded PrC list or `advancedPsionicClassId` | `advancesSubsystems: { psionics: ... }` + `advancedPrestigeTargets.psionics` | Yes |
| Ardent / Divine Mind Mantles | Hardcoded mantle switch inside class features | Self-contained `mantles/*.json` registry (`grantedPowerBundle`, `passiveAura`, `powersByLevel`) | Yes |
| Soulknife Free Draw / Bladewind / Knife to the Soul | `if (hasFeature('free_draw'))` | `DND35E_RULE_KEY.FreeDrawManifestedWeapon` + `manifest_weapon_action` (`bladewind` / `knife_to_the_soul`) | Yes |

### 2.4 Cascading Effects & Dependency Check
- **Downward Dependencies (`lint:arch`):** `psionics_scaling.ts` stays an acyclic leaf (imports only `abilities.ts`, `protocol_keys.constants.ts`, `progression.ts`, `prestige_advancement.ts`, and `types/`). `manifested_weapon.ts` stays below `pool_units_subsystems.ts`; `bladewind` combat exchange runs in `pool_units_subsystems.ts` (which already sits at the combat layer) so `manifested_weapon.ts` does NOT import `combat_exchange_pipeline.ts`!
- **Parity Scanner (`scripts/audit-content-parity/`):** Register `mantles` directory in `ruleset_checks.ts` so all 29 mantles are automatically parity-audited.
- **SSOT (`docs/ssot/ssot_dnd35e.json`):** Register `src/rulesets/dnd35e/system_content_mantle_ids.ts` and regenerate `docs/SSOT_DND35E.md`.
- **Tests:** Update registry count assertions in `cartridge_pyramid.test.ts`, `classes_builder.test.ts`, and `audit_content_parity.test.ts` (updating negative calibration target from `soulknife.bladewind` to an `M255.4`/`M256` allowlisted feature).

### 2.5 Authentic Live-Pipeline Test Strategy
Author `tests/dnd35e/m255_3b_psionics_full_catalogs.test.ts` exercising real `createLiveDnD35eActor` + chronological `applyLevelUpToActor`:
1. **Cluster 1 — Full Catalog Zod & Zero-Hollowness Audit:** All 430 powers, 29 mantles, 7 new base classes, 17 new PrCs, 11 new races, and 136 new feats load and pass Zod with zero hollow entries.
2. **Cluster 2 — Dual-Progression PrC (`Psion 3 / Wizard 3 → Cerebremancer 1`):** Proves `prestige_advancement.ts` advances BOTH `'arcane'` and `'psionics'` simultaneously, increasing PP + bonus PP + Psion ML.
3. **Cluster 3 — Multiclass Psionic Characters (XPH p. 64, `Psion 3 / Psychic Warrior 2`):** Proves shared `power_points` pool stacks PP from both classes + governing abilities while `manifesterLevelByClassList` stays separate (`psion: 3`, `psychic_warrior: 2`).
4. **Cluster 4 — Self-Contained Mantles (`Ardent` / `Divine Mind`):** Proves `mantles/` `grantedPowerBundle` and `passiveAura` project cleanly into live DAG & nearby allies.
5. **Cluster 5 — Soulknife Parity (`free_draw`, `bladewind`, `knife_to_the_soul`):** Proves free-action materialization, full-round adjacent-foe sweep hitting multiple enemies, and Psychic Strike ability-damage discharge via `applyDnD35eAbilityLossToActor`.

### 2.6 Task-Specific Planning Considerations *(Self-Extending)*
1. **Acyclic `bladewind` Placement:** `manifested_weapon.ts` is imported by low-level combat/DAG modules; putting the `bladewind` attack-loop execution inside `manifestWeaponActionUnit` (`pool_units_subsystems.ts`) calling `resolveDnD35eAttackExchange` avoids any circular dependency with `combat_exchange_pipeline.ts`.
2. **`knife_to_the_soul` State Field:** Adding an optional `psychicStrikeAbilityDamageTarget?: 'int' | 'wis' | 'cha'` on `DnD35ActiveManifestedWeaponState` (plain JSON-serializable string) lets `manifest_weapon_action` (`knife_to_the_soul`) arm the mental-damage trade cleanly, and `strike_on_hit_damage.ts` / `manifested_weapon.ts` discharge it via `applyDnD35eAbilityLossToActor` with zero save/ECS purity issues.
3. **Power Authoring Consistency Across 388 Powers:** All 430 power markdowns are already on disk in `docs/dnd35e/corpus/compendium/psionics/powers/`. Each of the 4 parallel power-authoring subagents will read the exact markdown files in its alphabetical slice, extract RAW `discipline`, `levelByClass`, `basePpCost`, `manifestingTime`, `rangeType`, `saveType`, `allowsPowerResistance`, `augmentation`, and real mechanical payloads (`damageDice`, `healDice`, `modifiers`, `grantedTags`, `appliesStatusId`, `effectUnits`, etc.), and validate its slice against `DnD35PsionicPowerDefinitionSchema` before reporting back.
4. **PrC Prerequisite Integrity:** All 17 PrCs must reference only valid existing or newly authored feat IDs, skill IDs, and `minManifesterLevel` / `minPowerLevel` prerequisites verified by `scripts/run-validator.ts`.

---

## 3. Execution Steps

### Step 1 — Engine Primitives, Mantles Registry & Soulknife Parity (Main Agent)
- `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`: Add `FreeDrawManifestedWeapon: 'free_draw_manifested_weapon'` to `DND35E_RULE_KEY`.
- `src/rulesets/dnd35e/types/system/psionics_system.types.ts`: Add `DnD35PsionicClassProfileSchema`, `DnD35PsionicMantleDefinitionSchema`, and `levelByClass` on `DnD35PsionicPowerDefinitionSchema`.
- `src/rulesets/dnd35e/types/dnd35e_system.types.ts` & `src/rulesets/dnd35e/types/dnd35e.types.ts`: Wire `psionicProfile` on `DnD35ClassDefinitionSchema`, `mantles` on `DnD35SystemContentSchema`, and `mantles?: ReadonlyArray<string>` + `psychicStrikeAbilityDamageTarget` on `DnD35EntityData` / `DnD35ActiveManifestedWeaponState`.
- `src/rulesets/dnd35e/types/system/effect_system.types.ts`: Extend `manifest_weapon_action.subAction` with `'bladewind' | 'knife_to_the_soul'` and optional `abilityTarget?: 'int' | 'wis' | 'cha'`.
- `src/rulesets/dnd35e/progression/prestige_advancement.ts`, `src/rulesets/dnd35e/magic/psionics_scaling.ts`, `src/rulesets/dnd35e/progression/ledger_resource_pools.ts`, `src/rulesets/dnd35e/magic/psionics_resolver.ts`: Wire `computeActorPsionicsSummary`, `resolvePowerManifesterLevel`, `'psionics'` PrC advancement, and XPH p. 18 bonus PP + XPH p. 64 multiclass rules.
- `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts`, `src/rulesets/dnd35e/semantic_tags.ts`: Project `dndData.mantles` `grantedPowerBundle` and `passiveAura`.
- `src/rulesets/dnd35e/magic/manifested_weapon.ts`, `src/rulesets/dnd35e/combat/pool_actions/pool_units_subsystems.ts`, `src/rulesets/dnd35e/combat/strike_on_hit_damage.ts`, `public/data/rulesets/dnd35e/classes/soulknife.json`: Wire `free_draw`, `bladewind`, and `knife_to_the_soul`; prune final **3** `M255.3` rows from `docs/dnd35e/content_parity_allowlist.json`.
- `scripts/audit-content-parity/ruleset_checks.ts`: Include `mantles` directory in parity scanner.

### Step 2 — Parallel Batch 1: 29 Complete Psionic Mantles + 7 Base Classes + 11 Psionic Races
- Author all **29** CPsi mantles in `public/data/rulesets/dnd35e/mantles/*.json` + `src/rulesets/dnd35e/system_content_mantle_ids.ts`.
- Author **7** base classes (`psion`, `psychic_warrior`, `wilder`, `ardent`, `divine_mind`, `erudite`, `lurk`) + **11** races (`dromite`, `elan`, `githyanki`, `githzerai`, `half_giant`, `maenad`, `thri_kreen`, `xeph`, `blue`, `unbodied`, `synad`).

### Step 3 — Parallel Batch 2: 17 Psionic Prestige Classes (9 XPH + 8 CPsi)
- Author all **17** PrCs in `public/data/rulesets/dnd35e/classes/*.json` using `prestige_advancement.ts` (`'psionics'` + dual slots where RAW).

### Step 4 — Parallel Batches 3A–3D: 388 New Psionic Powers (4 × ~97 Powers)
- 4 parallel subagents author all **388** missing powers from `docs/dnd35e/corpus/compendium/psionics/powers/` into `public/data/rulesets/dnd35e/psionic_powers/*.json`, then update `src/rulesets/dnd35e/system_content_psionic_ids.ts` (430 total).

### Step 5 — Parallel Batches 4A–4B: 136 New XPH & Complete Psionic Feats (62 XPH + 74 CPsi)
- 2 parallel subagents author all **62** missing XPH feats and **74** missing CPsi feats into `public/data/rulesets/dnd35e/feats/*.json`, then register in `system_content_feat_ids_*.ts`.

### Step 6 — Registries, SSOT, Parity Baseline, Live Tests & 8-Stage Verification
- Register all new IDs in `system_content_*.ts` & `docs/ssot/ssot_dnd35e.json`, regenerate `docs/SSOT_DND35E.md`, refresh `CONTENT_PARITY_REPORT.md` / `content_parity_baseline.json`.
- Author `tests/dnd35e/m255_3b_psionics_full_catalogs.test.ts`, update count assertions in `cartridge_pyramid.test.ts`, `classes_builder.test.ts`, and `audit_content_parity.test.ts`.
- Update `docs/MILESTONES.md` (check off Task 255.3b) and run full verification (`tsc`, `lint`, `lint:arch`, `lint:parity`, `bun test`, `build`, `scripts/run-validator.ts`).
