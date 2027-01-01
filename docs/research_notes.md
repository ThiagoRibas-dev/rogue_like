# Phase 1 Research Notes — Task 255.3b: Expanded Psionics Handbook (XPH) & Complete Psionic (CPsi) Full Catalogs, Engine Bridge, 7 Base Classes, 17 PrCs & 11 Races

## 1. Problem Space & Exact Official Scope

Per `docs/MILESTONES.md` (Task 255.3b) and user confirmation to include **everything** from both *Expanded Psionics Handbook (XPH)* and *Complete Psionic (CPsi)* (`https://srd.dndtools.org/srd/meta/books/3.5/CompletePsionic.html`):

| Category | Existing on Disk | New to Author | Total | Source / Reference |
| --- | --- | --- | --- | --- |
| **Psionic Powers** (`psionic_powers/*.json`) | 42 | **388** | **430** | `docs/dnd35e/corpus/compendium/psionics/powers/` (already contains both XPH + CPsi powers) |
| **Psionic Base Classes** (`classes/*.json`) | 1 (`soulknife`, needs 3 allowlist features) | **7** (`psion`, `psychic_warrior`, `wilder`, `ardent`, `divine_mind`, `erudite`, `lurk`) | **8** | XPH (4) + CPsi (4) |
| **Psionic Prestige Classes** (`classes/*.json`) | 0 | **17** (9 XPH + 8 CPsi) | **17** | XPH: `cerebremancer`, `elocater`, `fist_of_zuoken`, `illithid_slayer`, `metamind`, `psion_uncarnate`, `pyrokineticist`, `thrallherd`, `war_mind`; CPsi: `anarchic_initiate`, `ebon_saint`, `ectopic_adept`, `flayerspawn_psychic`, `illumine_soul`, `soulbow`, `storm_disciple`, `zerth_cenobite` |
| **Playable Psionic Races** (`races/*.json`) | 1 (`duergar`) | **11** (10 XPH + 1 CPsi) | **12** | XPH: `dromite`, `elan`, `githyanki`, `githzerai`, `half_giant`, `maenad`, `thri_kreen`, `xeph`, `blue`, `unbodied`; CPsi: `synad` |
| **Allowlist Cleanup** (`M255.3`) | 3 remaining (`soulknife.bladewind`, `soulknife.free_draw`, `soulknife.knife_to_the_soul`) | Wire all 3 & prune (`48 → 45`) | **0 remaining `M255.3`** | `docs/dnd35e/content_parity_allowlist.json` |

---

## 2. Phase 1 Checklist

### 2.1 Console-First Composition & Anti-Silo Trade-Off Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Shared Power Points Pool & Per-Class Manifester Level** | Tier 1 `ResourcePoolComponent` (`power_points`) + Tier 2 `prestige_advancement.ts` (`'psionics'`) | `ResourcePoolComponent` already owns `power_points` and `psionic_focus`; `prestige_advancement.ts` already defines `'psionics'` slot key. | Bonus PP formula `floor(abilityMod * ML / 2)` and per-class ML tables are D&D 3.5e XPH math → keep in Tier 2 `psionics_scaling.ts` & `ledger_resource_pools.ts`. | **Reuse Tier 1 `ResourcePoolComponent`; extend Tier 2 `psionics_scaling.ts` + `ledger_resource_pools.ts`.** |
| **Psionic Power Execution** (`388` new powers) | Tier 2 `capability_effect_bridge.ts` (`buildSyntheticCapabilitySpell` + `applyResolvedSpellEffectsToTarget`) | `psionics_resolver.ts` already routes `effectUnits` through `capability_effect_bridge.ts` + `spell_cast_effects.ts`. Zero parallel power engine needed. | Augmentation cap (`basePp + augment <= ML`) and Psionic Focus expenditure are XPH-specific → stay in `psionics_resolver.ts`. | **Reuse Tier 2 `capability_effect_bridge.ts` + `psionics_resolver.ts`.** |
| **Soulknife `bladewind`** (attack all adjacent foes) | Tier 2 `combat_exchange_pipeline.ts` (`resolveDnD35eAttackExchange`) via polymorphic `PoolActionUnit` | Any whirlwind/cleave-sweep ability (Whirlwind Attack, Bladewind, martial sweeps) needs "one attack at highest BAB vs every adjacent hostile". | Melee BAB/reach/weapon math is Tier 2 D&D 3.5e combat, not Tier 1 Console. | **Reuse Tier 2 `combat_exchange_pipeline.ts` inside `manifest_weapon_action` (`bladewind` sub-action).** |
| **Soulknife `free_draw` & `knife_to_the_soul`** | Tier 2 `manifested_weapon.ts` + `applyDnD35eAbilityLossToActor` SPOC | Declarative `RuleOverride` for action-cost reduction (`free_draw`) and ability-damage trade on Psychic Strike (`knife_to_the_soul`) work for any `manifestedWeaponProfile` (Soulknife, Soulbow, future Call Weaponry). | Manifested weapon state & Psychic Strike dice are Tier 2 D&D 3.5e mechanics. | **Extend Tier 2 `manifested_weapon.ts` declaratively.** |

### 2.2 Existing Primitives & Fragmentation Audit (SPOC)

- **`src/rulesets/dnd35e/magic/psionics_resolver.ts` (1,000 lines):** Already supports `effectUnits` via `buildSyntheticCapabilitySpell` + `applyResolvedSpellEffectsToTarget`, augmentation steps, metapsionics, focus riders, immediate-action psionic reactions, XP costs, planar transit, and wish-like effects.
- **`src/rulesets/dnd35e/magic/psionics_scaling.ts`:** `computeActorManifesterLevel` currently sums raw `track.levels` across classes with `power_points`/`manifester_level` pools and **does NOT call `computeEffectiveSubsystemClassLevel(..., 'psionics')`** and **does NOT compute per-class Manifester Level** (XPH p. 64 multiclass rule: PP stack into one pool, but ML is tracked per manifesting class + its attached PrCs!).
- **`src/rulesets/dnd35e/progression/ledger_resource_pools.ts`:** Already hydrates `power_points` and `psionic_focus` pools + `pla:<powerId>` pools, and reads `bonus_power_points` `StatModifier`s, but **does NOT yet hydrate PP from a declarative `cls.psionicProfile`** (`powerPointsByClassLevel` + `floor(abilityMod * ML / 2)` bonus PP per XPH p. 18).
- **`src/rulesets/dnd35e/progression/prestige_advancement.ts`:** Already has `'psionics'` in `PrestigeAdvancementSlotKey`, but `doesClassQualifyForSlot` checks only `scalingPoolContribution` / `resourcePool` — should also check `cls.psionicProfile !== undefined`.
- **`src/rulesets/dnd35e/magic/manifested_weapon.ts`:** Owns `materializeManifestedWeapon`, `chargeManifestedWeaponPsychicStrike`, `dismissManifestedWeapon`, and `consumeManifestedWeaponPsychicStrikeOnHit`. Needs declarative support for `free_draw` (free-action materialization override), `bladewind` (adjacent hostile sweep), and `knife_to_the_soul` (trade Psychic Strike dice for Int/Wis/Cha damage via `applyDnD35eAbilityLossToActor`).
- **`src/rulesets/dnd35e/system_content_psionic_ids.ts`:** Already exists as the dedicated ID registry for `psionic_powers/` (currently 42 IDs; will expand to 430).

### 2.3 Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Tier 1 Console:** Zero changes required (reuses `ResourcePoolComponent`, `StatusEffectsComponent`, `PointAllocationComponent`, `runValidatedAction`).
- **Tier 2 Cartridge:**
  - Add declarative `DnD35PsionicClassProfileSchema` (`psionicProfile`) on `DnD35ClassDefinitionSchema` (`manifesterListId`, `governingAbility`, `powerPointsByClassLevel`, `powersKnownByClassLevel`, `maxPowerLevelByClassLevel`, `bonusPowerPointsFromAbility`).
  - Add `levelByClass: z.record(z.string(), z.number().int().min(1).max(9)).default({})` to `DnD35PsionicPowerDefinitionSchema`.
  - Wire `computeEffectiveSubsystemClassLevel(..., 'psionics')` into `psionics_scaling.ts` (`computeActorPsionicsSummary` + `resolvePowerManifesterLevel`) and `ledger_resource_pools.ts`.
  - Wire Soulknife's 3 features via generic `manifested_weapon.ts` rules/sub-actions (`free_draw_manifested_weapon` rule override, `bladewind` + `knife_to_the_soul` sub-actions on `manifest_weapon_action`).
- **Tier 3 JSON:** 388 new psionic powers, 7 new base classes, 17 new PrCs, 11 new races, and updated `soulknife.json` — zero content-ID branches in `.ts`.
- **"New Content Mod" Litmus Test:** Adding a brand-new psionic power, manifesting base class, psionic PrC (`advancesSubsystems: { psionics: ... }`), or psionic race requires **100% pure JSON** with zero `.ts` edits.

### 2.4 Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Add `psionicProfile` to `DnD35ClassDefinitionSchema` & `levelByClass` to `DnD35PsionicPowerDefinitionSchema` | Class & power JSON authors | `psionics_scaling.ts`, `ledger_resource_pools.ts`, `prestige_advancement.ts`, `scripts/run-validator.ts` | `docs/dnd35e/CONTENT_PARITY_REPORT.md`, `content_parity_baseline.json` |
| Add 388 powers, 24 classes, 11 races | `system_content_psionic_ids.ts`, `system_content_class_ids.ts`, `system_content_world_ids.ts` | `cartridge_pyramid.test.ts` (`91 → 115` classes), `classes_builder.test.ts` (`71 → 82` playable races), `audit_content_parity.test.ts` (`2322 → 2745` files, `48 → 45` allowlisted) | `docs/MILESTONES.md`, `docs/SSOT_DND35E.md` |
| Prune final 3 `M255.3` rows from `content_parity_allowlist.json` | `soulknife.json` | `audit_content_parity.test.ts` (needs a new negative-calibration target from `M255.4`/`M256` since `soulknife.bladewind` will be wired!) | `docs/dnd35e/CONTENT_PARITY_REPORT.md` |

### 2.5 Task-Specific Research Considerations *(Self-Extending)*

1. **Multiclass Psionic Characters (XPH p. 64):** Just like we caught for Incarnum, XPH p. 64 specifies that **Power Points** from all psionic classes + governing ability bonus PP stack into ONE single pool, while **Manifester Level** is tracked separately per manifesting class (plus any PrC `'psionics'` advancement attached to that class). `computeActorPsionicsSummary` must enforce both!
2. **Ardent & Divine Mind Mantles (Complete Psionic):** Ardent and Divine Mind choose Psionic Mantles (analogous to Cleric Domains) that grant a passive mantle power + a mantle power list. Can we model their granted powers cleanly using existing `featureDetails` + `psionicProfile` (and optional `grantsChoiceKind` / `parameterizedChoice`), or should we add a dedicated `mantles/` registry? (Flagged in Q2 below.)
3. **Psionic Feats Scope:** We already have `20` psionic/metapsionic feats on disk; XPH + CPsi list ~150+ additional feats. Should Task 255.3b stay focused on the **388 powers + 7 base classes + 17 PrCs + 11 races + Soulknife parity**, or also author a batch of core XPH/CPsi psionic feats? (Flagged in Q1 below.)
4. **388 Power Authoring Quality & Zero Hollowness:** Every single one of the 388 new powers must have real mechanical fields (`damageDice`, `healDice`, `modifiers`, `grantedTags`, `appliesStatusId`, `effectUnits`, `planarTransit`, `wishDescriptor`, `immediateReaction`, etc.) — zero hollow prose-only powers, verified by an automated hollowness scan and `lint:parity` (`tag-or-schema=0`, `missing-ref=0`).

---

## 3. Open Questions for Confirmation Before Phase 2

1. **Q1 — Psionic Feats Scope:** Task 255.3b is already huge (**388 new powers + 7 base classes + 17 PrCs + 11 races + Soulknife parity = 423 new JSON files + engine bridge**). Should we:
   - **Option A (Recommended):** Keep 255.3b focused on all **430 powers, 8 base classes, 17 PrCs, 12 races, and Soulknife parity** (plus only any specific feat required as a PrC prerequisite if missing from our existing 20 psionic feats), and track remaining XPH/CPsi feats separately if desired?
   - **Option B:** Also author all ~150+ XPH & Complete Psionic feats in this same task?
2. **Q2 — Ardent / Divine Mind Mantles:** For *Ardent* and *Divine Mind* (Complete Psionic), should we model their Mantles cleanly using existing `featureDetails` + `psionicProfile` (and `parameterizedChoice` / `passiveAura` for Divine Mind auras) without adding a brand-new `mantles/` JSON directory right now (**Option A, Recommended**), or introduce a new top-level `mantles/` registry (**Option B**)?
3. **Q3 — Execution Batching:** Since 388 powers + 24 classes + 11 races is our largest single catalog drop yet, are you good with executing the JSON authoring in parallel subagent batches (e.g., 1 engine batch + 4 power batches of ~97 powers each + 1 classes/PrCs/races batch) with automated schema + hollowness + `lint:parity` verification?
