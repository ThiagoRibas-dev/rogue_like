# Phase 1 Research Notes — Task 255.3: Magic of Incarnum & Expanded Psionics Full Catalogs

> **Milestone Context:** Phase 67 (`Milestone 255`) — Official D&D 3.5e Content Catalog Parity for **Magic of Incarnum** (`soulmelds/`, Incarnum PrCs, 8 allowlist rows) and **Expanded Psionics Handbook** (`psionic_powers/`, 3 base classes, 9 XPH PrCs, 3 Soulknife allowlist rows).

---

## 1. Current Codebase & Compendium Inventory

| Domain | On Disk Today | Official Compendium / Target | Gap |
| --- | ---: | ---: | ---: |
| **Soulmelds (`soulmelds/`)** | **4** (`blink_shirt`, `girallon_arms`, `incarnate_avatar`, `unicorn_horn`) | **67** official *Magic of Incarnum* soulmelds (Incarnate, Totemist, Soulborn, Necrocarnum) | **63** new JSONs + `system_content_soulmeld_ids.ts` |
| **Incarnum Classes** | **3** base (`incarnate`, `soulborn`, `totemist`), **0** PrCs | **3** base + **10** MoI PrCs (*Incandescent Champion*, *Incarnum Blade*, *Ironsoul Forgemaster*, *Necrocarnate*, *Sapphire Hierarch*, *Soulcaster*, *Spinemeld Warrior*, *Totem Rager*, *Umbral Disciple*, *Witchborn Binder*) | **10** new MoI PrCs + **8** allowlist features wired |
| **Psionic Classes** | **1** base (`soulknife`), **0** manifester base classes, **0** PrCs | **4** XPH base (`psion`, `psychic_warrior`, `soulknife`, `wilder` — all in `compendium/classes/base/`) + **9** XPH PrCs (all in `compendium/classes/prestige/psionic/`) + optional **8** Complete Psionic PrCs | **3** base + **9** XPH PrCs + **3** Soulknife allowlist features |
| **Psionic Powers (`psionic_powers/`)** | **42** JSONs | **430** compendium `.md` files already on disk in `docs/dnd35e/corpus/compendium/psionics/powers/` | **~388** remaining JSONs |
| **M255.3 Allowlist Rows** | **11** rows (`incarnate` ×4, `soulborn` ×2, `soulknife` ×3, `totemist` ×2) | **0** rows remaining | Wire all **11** & prune from `content_parity_allowlist.json` |

### Key Engine Gaps Found in Audit
1. **`incarnum.ts` is NOT yet bridged to `capability_effect_bridge.ts` or `prestige_advancement.ts`:**
   - Currently `incarnum.ts` only has a bespoke `teleportAbility` (`blink_shirt`) and `boundEffectsByChakra.activatedAbilities`; it does **not** route active soulmeld/chakra abilities (`su`/`sp`) through `executeUnifiedCapabilityEffects`, `capability_status_source.ts` does not yet include `'soulmeld_ability'`, and `incarnum.ts` does not call `computeEffectiveSubsystemClassLevel(..., 'incarnum')` for PrC meldshaping advancement.
2. **`psionics_resolver.ts` is already bridged to `capability_effect_bridge.ts` (`buildSyntheticCapabilitySpell`),** but does **not** yet call `computeEffectiveSubsystemClassLevel(..., 'psionics')` for PrC manifester-level/PP/powers-known advancement!
3. **11 `M255.3` allowlist rows decompose cleanly into existing + tiny reusable primitives:**
   - `incarnate.expanded_soulmeld_capacity_1` / `_2`: countable `StatModifier` on `essentia_capacity` (scoped to `incarnum:incarnate` or `essentia_capacity:soulmeld` — already supported by `DND35E_INCARNUM_KEY.EssentiaCapacityStat`!).
   - `incarnate.perfect_meldshaper`: 1/day 1-round status buff with `RuleOverride` `perfect_meldshaper_max_essentia` read by `incarnum.ts` to treat all shaped soulmelds as invested at maximum capacity.
   - `incarnate.rapid_meldshaping`: 1/day full-round `poolAction` (`rapid_reshape_soulmeld`) calling a clean SPOC in `incarnum.ts`.
   - `soulborn.incarnum_defense` & `share_incarnum_defense`: alignment-gated conditional `grantedTags` (`activationCondition: { selfTagsAll: ['alignment:LG'] }` → `immune:fear`, `CG` → `immune:paralysis`, `LE` → `immune:exhaustion`, `CE` → `immune:ability_penalty`) + passive adjacent-ally aura! **Zero hardcoded Soulborn branches.**
   - `totemist.totem_chakra_bind` & `rebind_totem_soulmeld`: `totem` chakra capacity is already in `totemist.json`'s `meldshaperProfile`; wire `totem_chakra_bind` feature detail (`grantedTags` / `ruleOverrides`) and add a 1/day full-round `rebind_totem_soulmeld` pool action in `incarnum.ts`.
   - `soulknife.bladewind`, `free_draw`, `knife_to_the_soul`: compose onto existing `whirlwind_full_attack` (`DND35E_RULE_KEY.WhirlwindFullAttack`), `draw_weapon_free_action` (`DND35E_RULE_KEY.DrawWeaponFreeAction`), and a generic `sacrificePrecisionDiceForAbilityDamage` rider on `psychic_strike` / `strike_on_hit_damage.ts`!

---

## 2. Phase 1 Checklist

### [x] 1. Console-First Composition & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Soulmeld essentia investment & chakra slot locks | Already composed on Tier 1 `PointAllocationComponent` (`point_allocation.system.ts`) and `syncEquipmentSlotOverlayLocks` (`equipment_slots.ts`) | Reuse existing Tier 1 point-allocation & equipment-slot lock primitives without adding any new Tier 1 component. | Essentia capacity tables (`ESSENTIA_CAPACITY_BY_HD`) and chakra names are D&D 3.5e Incarnum rules. | **Reuse existing Tier 1 primitives as-is** |
| Active Soulmeld / Chakra abilities & Psionic Powers | Tier 2 `capability_effect_bridge.ts` + `capability_status_source.ts` (backed by Tier 1 `StatusEffectsComponent` + `runValidatedAction`) | Avoids building a parallel soulmeld active-effect executor; ensures Antimagic suppression, status projection, and Rule #22 action economy are 100% uniform across all 7 D&D 3.5e magic/martial subsystems. | Classification (`su`/`sp`) and meldshaper DC formulas (`10 + essentia + Con mod`) belong in Tier 2. | **Extend Tier 2 `capability_effect_bridge.ts` & `capability_status_source.ts`** |
| Multi-subsystem Prestige Advancement (`incarnum`, `psionics`) | Existing Tier 2 `prestige_advancement.ts` (`computeEffectiveSubsystemClassLevel`) | Already designed for `'incarnum'` and `'psionics'` in `PrestigeAdvancementSlotKey`; zero new advancement fields needed. | Strictly Tier 2 progression math. | **Reuse `prestige_advancement.ts` directly** |

### [x] 2. Existing Primitives & Fragmentation Audit (SPOC)
- **Active Soulmeld Abilities:** Currently `incarnum.ts` only executes `teleportAbility` (`executeBlinkShirtTeleport`). Adding a generic `executeSoulmeldGrantedAbility(state, actorId, soulmeldId, abilityId, targetPos)` backed by `executeUnifiedCapabilityEffects` (exact same pattern as `executeVestigeGrantedAbility` in `pact_magic.ts`!) eliminates any need for per-soulmeld TS handlers across all 67 soulmelds.
- **Subsystem Level Stacking:** `prestige_advancement.ts` (`computeEffectiveSubsystemClassLevel`) is already wired for `pact_binding`, `shadow_magic`, `truenaming`, `martial_initiator`, and `spellcasting`, but NOT yet called in `incarnum.ts` or `psionics_resolver.ts`. Wiring both completes 100% subsystem parity across the cartridge.
- **Mind Blade / Soulknife:** `free_draw` and `bladewind` already have canonical `DND35E_RULE_KEY`s (`DrawWeaponFreeAction`, `WhirlwindFullAttack`).

### [x] 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check
- **Zero content-ID branching:**
  - *Soulborn* `incarnum_defense` uses existing `activationCondition.selfTagsAll` (`alignment:LG`, `alignment:CG`, `alignment:LE`, `alignment:CE`) rather than `if (classId === 'soulborn')`.
  - *Incarnate* `expanded_soulmeld_capacity` uses `StatModifier` on `essentia_capacity` (`AGENTS.md` Rule #17), not boolean flags.
  - *Soulmeld* active abilities use declarative `spellEffectUnits` (`DnD35SpellEffectUnitSchema`) routed through `executeUnifiedCapabilityEffects`, matching Vestiges/Mysteries/Utterances/Powers.
- **"New Content Mod" Litmus Test:** PASS — adding a brand-new soulmeld, psionic power, or meldshaping/psionic PrC requires pure JSON only.

### [x] 4. Cascading Effects Map (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| `DnD35SoulmeldDefinitionSchema` (`grantedAbilities` with `spellEffectUnits`) | `incarnum_system.types.ts`, `incarnum.ts` | `capability_status_source.ts` (`'soulmeld_ability'`), `dnd35e_dag_adapter.ts`, `system_content_soulmeld_ids.ts` | 67 `soulmelds/*.json`, `docs/SSOT_DND35E.md`, `tests/scripts/audit_content_parity.test.ts` file counts |
| `prestige_advancement.ts` wired into `incarnum.ts` & `psionics_resolver.ts` | `computeEffectiveSubsystemClassLevel` | Meldshaper level, essentia/binds, Manifester level, PP & powers known | 10 MoI PrCs + 9 XPH PrCs (`advancesSubsystems: ["incarnum"]` / `["psionics"]`) |
| 11 `M255.3` allowlist rows wired | `incarnate.json`, `soulborn.json`, `soulknife.json`, `totemist.json` | Prune all 11 rows from `docs/dnd35e/content_parity_allowlist.json` (`56 → 45`) | `audit_content_parity.test.ts` allowlist count, `CONTENT_PARITY_REPORT.md` |
| New classes (`psion`, `psychic_warrior`, `wilder`, 10 MoI PrCs, 9 XPH PrCs) | `system_content_class_ids.ts` | Character builder, `cartridge_pyramid.test.ts` class count, `classes_builder.test.ts` PrC count | `docs/MILESTONES.md` |

### [x] 5. Task-Specific Research Considerations *(Self-Extending)*
1. **Batching Strategy (Preventing Context/Quality Overload):**
   - Unlike Tome of Magic (~218 JSONs total), **Task 255.3** spans **~480+ JSON files** across two complete sourcebooks (*Magic of Incarnum*: 63 new soulmelds + 10 PrCs + 8 allowlist rows; *Expanded Psionics*: ~388 new powers + 3 base classes + 9 XPH PrCs + 3 allowlist rows).
   - Splitting Task 255.3 into **two clean milestones/sub-tasks** (mirroring `255.1b-0..4`):
     - **Task 255.3a — Magic of Incarnum Complete:** Engine bridge (`incarnum.ts` + `capability_status_source.ts` + `prestige_advancement.ts`), 8 Incarnum allowlist rows pruned, all **67** official MoI soulmelds, and all **10** MoI Prestige Classes.
     - **Task 255.3b — Expanded Psionics Complete:** `prestige_advancement.ts` psionics wiring, 3 Soulknife allowlist rows pruned, **3** XPH base classes (`psion`, `psychic_warrior`, `wilder`), **9** XPH PrCs, and the **~388** remaining psionic powers (authored in clean level-tier parallel batches!).
2. **Magic of Incarnum Reference Text:**
   - All 430 psionic powers + 4 XPH base classes + 9 XPH PrCs are already in `docs/dnd35e/corpus/compendium/`.
   - For Magic of Incarnum, `srd.dndtools.org` covers the 3 base classes, 4 races, MoI feats, and MoI spells, while the 67 soulmelds & 10 PrCs are standard *Magic of Incarnum* Chapter 4 & 6 material (we should also generate concise `docs/dnd35e/corpus/compendium/soulmelds/` reference docs if desired, or author directly into Zod-validated JSON with `sourceOrigin: "non_srd"`).
3. **Complete Psionic PrCs (8 extra PrCs in `compendium/classes/prestige/complete_psionic/`):**
   - We should confirm whether **Task 255.3b** should include only the **9 core XPH PrCs** (*Cerebremancer*, *Elocater*, *Psionic Fist*, *Metamind*, *Psion Uncarnate*, *Pyrokineticist*, *Slayer*, *Thrallherd*, *War Mind*) or also the **8 Complete Psionic PrCs** (*Anarchic Initiate*, *Ebon Saint*, *Ectopic Adept*, *Flayerspawn Psychic*, *Illumine Soul*, *Soulbow*, *Storm Disciple*, *Zerth Cenobite*).

---

## 3. Questions to Confirm Before Phase 2

1. **Q1 — Split Task 255.3 into `255.3a` (Magic of Incarnum) and `255.3b` (Expanded Psionics)?**
   - **Recommended:** Yes — start with **Task 255.3a (Magic of Incarnum: engine bridge, 8 allowlist rows, all 67 soulmelds, 10 MoI PrCs)** cleanly verified end-to-end, then follow immediately with **Task 255.3b (Expanded Psionics: engine parity, 3 Soulknife allowlist rows, 3 base classes, XPH PrCs, and full 430-power catalog)**.
2. **Q2 — Magic of Incarnum Scope (`255.3a`):**
   - Author all **67** official MoI soulmelds + all **10** MoI Prestige Classes + wire all **8** Incarnum allowlist rows (plus the 4 MoI races *Azurin*, *Duskling*, *Rilkan*, *Skarn* or keep races out of `255.3a`)?
3. **Q3 — Psionics PrC Scope (`255.3b`):**
   - Include the **9 core XPH PrCs** only, or also the **8 Complete Psionic PrCs** already in `docs/dnd35e/corpus/compendium/classes/prestige/complete_psionic/`?
