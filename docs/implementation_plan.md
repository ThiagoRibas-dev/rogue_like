# Phase 2 Implementation Plan — Task 255.3a: Magic of Incarnum Full Catalog, Engine Bridge, 10 PrCs & 4 Races

> **Status:** Awaiting explicit user approval before editing codebase files.
> **Confirmed Research Decisions:**
> - **Q1 = Yes:** Split `Task 255.3` in `docs/MILESTONES.md` into **Task 255.3a (Magic of Incarnum)** and **Task 255.3b (Expanded Psionics & Complete Psionic)**.
> - **Q2 = Include Races:** Author all **4** Magic of Incarnum races (*Azurin*, *Duskling*, *Rilkan*, *Skarn*) alongside all **67** official MoI soulmelds (63 new + 4 existing), all **10** MoI Prestige Classes, and all **8** Incarnum `M255.3` allowlist features.
> - **Q3 = Everything (for Task 255.3b):** Recorded in `docs/MILESTONES.md` under `Task 255.3b` (430+ XPH/CPsi powers, 3 XPH + CPsi base classes, 9 XPH + 8 CPsi PrCs, 3 Soulknife allowlist rows).

---

## 1. Phase 2 Architectural Checklists

### [x] 1. Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design
- **Tier 1 Console Reuse (Zero New Components):**
  - Soulmeld essentia pools remain composed on Tier 1 `PointAllocationComponent` (`point_allocation.system.ts`), physical chakra locks on `syncEquipmentSlotOverlayLocks` (`equipment_slots.ts`), active timed buffs on `StatusEffectsComponent`, and fallible actions on `runValidatedAction` (`action_transaction.ts`).
  - **Explicit non-goals:** Do not add any Incarnum-specific fields to Tier 1 components or `GameState`.
- **Tier 2 Cartridge SPOCs:**
  1. `src/rulesets/dnd35e/capabilities/capability_status_source.ts` (**Extend**): Add `'soulmeld_ability'` to `CapabilityKind` and project active soulmeld-granted status effects via `DND35E_INCARNUM_KEY.EffectPrefixSoulmeld`.
  2. `src/rulesets/dnd35e/magic/incarnum.ts` (**Extend**):
     - Route `computeActorMeldshapingSummary` through `computeEffectiveSubsystemClassLevel(..., 'incarnum')` (`prestige_advancement.ts`) so all meldshaping PrCs stack meldshaper level, soulmelds shaped, essentia pool, chakra binds, and unlocked chakras seamlessly.
     - Honor `essentia_capacity` / `essentia_capacity:<listId>` `StatModifier`s in `resolveSoulmeldEssentiaCapacity` (powering *Incarnate* `expanded_soulmeld_capacity_1`/`_2` via Rule #17 `StatModifier`s).
     - Honor `DND35E_RULE_KEY.PerfectMeldshaperMaxEssentia` in `collectActorIncarnumDAGContributions` so *Perfect Meldshaper* treats all shaped soulmelds as invested at maximum capacity for 1 round.
     - Add `executeSoulmeldGrantedAbility(state, actorId, soulmeldId, abilityId, targetPos)` routing through `executeUnifiedCapabilityEffects` (`capability_effect_bridge.ts`) with Antimagic gating (`su`/`sp`) and meldshaper save DC (`10 + investedEssentia + Con mod`).
     - Add Rule #22 validated `rapidReshapeSoulmeld(state, actorId, unshapeMeldId, shapeMeldId)` and `rebindTotemSoulmeld(state, actorId, targetMeldId)`.
  3. `src/rulesets/dnd35e/system_content_soulmeld_ids.ts` (**Create**): Extract canonical `SOULMELD_IDS` array (67 entries) out of `system_content_files.ts` (matching `system_content_tom_ids.ts` & `system_content_maneuver_ids.ts`).

### [x] 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Soulmeld active ability execution | **Extend** `incarnum.ts` (`executeSoulmeldGrantedAbility`) → **Reuse** `executeUnifiedCapabilityEffects` (`capability_effect_bridge.ts`) | All active soulmeld/chakra abilities across 67 soulmelds | Eliminates bespoke per-soulmeld TS handlers |
| Active soulmeld status projection | **Extend** `capability_status_source.ts` (`'soulmeld_ability'`) | `dnd35e_dag_adapter.ts`, `strike_on_hit_damage.ts`, `roll_intervention.ts` | Prevents soulmeld status buffs from being invisible to DAG/Antimagic |
| Incarnum prestige advancement | **Reuse** `computeEffectiveSubsystemClassLevel(..., 'incarnum')` (`prestige_advancement.ts`) | `computeActorMeldshapingSummary` in `incarnum.ts` | Prevents separate PrC meldshaper tracking fields |
| Essentia capacity bonuses | **Extend** `resolveSoulmeldEssentiaCapacity` (`incarnum.ts`) | `syncActorIncarnumState`, `collectActorIncarnumDAGContributions` | Expresses `expanded_soulmeld_capacity_1`/`_2` as countable `StatModifier`s (Rule #17) |
| Soulmeld ID registry | **Create** `system_content_soulmeld_ids.ts` | `system_content_files.ts` | Keeps `system_content_files.ts` lean and SSOT-registered |

### [x] 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Shortcut | Chosen Generic / Polymorphic Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| `incarnate.expanded_soulmeld_capacity_1`/`_2` | `if (classId === 'incarnate' && level >= 3)` | `StatModifier` on `essentia_capacity` (`+1` at Lv3, `+1` at Lv15 = `+2` total) | **Yes** |
| `incarnate.perfect_meldshaper` | `if (hasStatus('perfect_meldshaper'))` | `poolAction: status_buff` + `RuleOverride` `perfect_meldshaper_max_essentia` | **Yes** |
| `incarnate.rapid_meldshaping` | Hardcoded class check | Rule #22 `rapidReshapeSoulmeld` consuming `rapid_meldshaping` pool + full-round action | **Yes** |
| `soulborn.incarnum_defense` & `share_incarnum_defense` | `if (classId === 'soulborn') switch (alignment)` | Conditional `effectBundle` / `modifiers` + `grantedTags` gated on `alignment:LG` / `CG` / `LE` / `CE` + `status_buff` ally share | **Yes** |
| `totemist.totem_chakra_bind` & `rebind_totem_soulmeld` | Hardcoded class check | `meldshaperProfile.bonusCapacityByChakraAtLevel` + `ruleKey: 'totem_chakra_bind_unlocked'` + Rule #22 `rebindTotemSoulmeld` | **Yes** |
| 67 Soulmelds active powers & chakra binds | Custom TS functions per soulmeld | `DnD35SoulmeldGrantedAbilitySchema` (`spellEffectUnits`, `effectBundle`, `requiresBoundChakra?`) via `executeUnifiedCapabilityEffects` | **Yes** |

### [x] 4. Cascading Effects & Dependency Check
- **Downward dependency (`lint:arch`):**
  - `incarnum.ts` imports `executeUnifiedCapabilityEffects` from `../capabilities/capability_effect_bridge.ts` and `computeEffectiveSubsystemClassLevel` from `../progression/prestige_advancement.ts` — verify zero `depcruise` cycles (`capability_effect_bridge.ts` does NOT import `incarnum.ts`).
- **SSOT Registry:** Register `src/rulesets/dnd35e/system_content_soulmeld_ids.ts` in `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_DND35E.md`.
- **Content Parity Audit (`lint:parity`):**
  - Prune all **8** Incarnum `M255.3` rows from `docs/dnd35e/content_parity_allowlist.json` (`56 → 48`, leaving 3 `soulknife` rows + 3 `M255.4` + 42 `M256`).
  - Update test count assertions in `tests/scripts/audit_content_parity.test.ts`, `tests/dnd35e/character_builder/cartridge_pyramid.test.ts` (`81 → 91` classes), and `tests/dnd35e/character_builder/classes_builder.test.ts` (`47 → 57` PrCs).
- **Save Schema:** Strictly additive optional fields (`grantedAbilities` on soulmeld JSON, no save component changes) → keep `CURRENT_SAVE_SCHEMA_VERSION = 6`.

### [x] 5. Authentic Live-Pipeline Test Strategy
- Create `tests/dnd35e/m255_3a_magic_of_incarnum_catalogs.test.ts`:
  1. **Cluster 1 (Catalog & Schema Parity):** Loads & Zod-validates all **67** soulmelds, all **10** MoI PrCs, and all **4** MoI races (*Azurin*, *Duskling*, *Rilkan*, *Skarn* with `+1` essentia pool).
  2. **Cluster 2 (Unified Bridge & Status Projection):** Executes a soulmeld-granted active ability through `executeSoulmeldGrantedAbility` (`capability_effect_bridge.ts`), verifies Antimagic suppression on `[Su]`, and verifies `resolveActiveStatusCapabilitySource` projects `'soulmeld_ability'`.
  3. **Cluster 3 (Prestige Advancement):** Levels a live `incarnate` + `wizard` into `soulcaster` and `totemist` + `barbarian` into `totem_rager` and verifies `computeActorMeldshapingSummary` advances meldshaper soulmelds, essentia, and chakra binds via `prestige_advancement.ts`.
  4. **Cluster 4 (All 8 Incarnum Allowlist Features Live):**
     - `incarnate`: `expanded_soulmeld_capacity_1` (+1) / `_2` (+2), `perfect_meldshaper` (max capacity override), `rapid_meldshaping` (`rapidReshapeSoulmeld` Rule #22).
     - `soulborn`: `incarnum_defense` (LG fear immunity vs CE ability-penalty immunity) & `share_incarnum_defense`.
     - `totemist`: `totem_chakra_bind` (+1 capacity on Totem) & `rebind_totem_soulmeld` (`rebindTotemSoulmeld` Rule #22).

### [x] 6. Task-Specific Planning Considerations *(Self-Extending)*
1. **Zero unregistered tokens in 67 soulmelds & 10 PrCs:** Every authored JSON must use only registered `DND35E_RULE_KEY`s, canonical `grantedTags` namespaces, and valid `DnD35SpellEffectUnitSchema` / `DnD35EffectBundleSchema` fields so `lint:parity` stays at `tag-or-schema=0, missing-ref=0, blocking=0`.
2. **Parallel subagent authoring for the 63 soulmelds, 10 PrCs, and 4 races:** Split authoring cleanly into 4 non-overlapping parallel tracks after the engine bridge lands (Track A: 32 Incarnate/Soulborn soulmelds; Track B: 31 Totemist/Necrocarnum soulmelds; Track C: 10 MoI PrCs; Track D: 4 MoI races + 3 updated base classes + allowlist prune), then audit and verify everything centrally.
3. **Essentia scaling on soulmeld modifiers:** `incarnum.ts` already supports `perEssentia` / `essentia_invested:<meldId>` dynamic modifier scaling — verify exact formula field name in `incarnum.ts` before authoring so every soulmeld's essentia scaling resolves live in DAG!

---

## 2. Step-by-Step Execution Plan

### Step 1 — Engine Bridge, Schemas & Protocol Keys
1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`:** Add `DND35E_RULE_KEY.PerfectMeldshaperMaxEssentia: 'perfect_meldshaper_max_essentia'` and `DND35E_RULE_KEY.TotemChakraBindUnlocked: 'totem_chakra_bind_unlocked'`.
2. **`src/rulesets/dnd35e/types/system/incarnum_system.types.ts`:** Add optional `grantedAbilities` array (`abilityId`, `name`, `abilityType: 'su' | 'sp' | 'ex'`, `actionCost`, `rangeFt`, `targetScope`, `areaRadiusFt?`, `duration`, `saveType`, `saveEffect`, `allowsSpellResistance`, `requiresBoundChakra?`, `spellEffectUnits`, `effectBundle?`, `description`) to `DnD35SoulmeldDefinitionSchema`.
3. **`src/rulesets/dnd35e/capabilities/capability_status_source.ts`:** Add `'soulmeld_ability'` to `CapabilityKind` and project `soulmeld:<id>/<abilityId>` statuses.
4. **`src/rulesets/dnd35e/magic/incarnum.ts`:**
   - Wire `computeEffectiveSubsystemClassLevel(..., 'incarnum')` in `computeActorMeldshapingSummary`.
   - Wire `essentia_capacity` `StatModifier`s in `resolveSoulmeldEssentiaCapacity`.
   - Wire `perfect_meldshaper_max_essentia` in `collectActorIncarnumDAGContributions`.
   - Add `executeSoulmeldGrantedAbility`, `rapidReshapeSoulmeld`, and `rebindTotemSoulmeld`.

### Step 2 — Registries & Parallel Content Authoring
1. Create `src/rulesets/dnd35e/system_content_soulmeld_ids.ts` (all 67 IDs), wire into `system_content_files.ts`, add 10 MoI PrC IDs to `system_content_class_ids.ts`, and add 4 MoI race IDs (`azurin`, `duskling`, `rilkan`, `skarn`) to `system_content_world_ids.ts`.
2. Author in parallel:
   - **63 new soulmelds** in `public/data/rulesets/dnd35e/soulmelds/` (completing all **67** official MoI soulmelds).
   - **10 new MoI PrCs** in `public/data/rulesets/dnd35e/classes/`.
   - **4 new MoI races** in `public/data/rulesets/dnd35e/races/`.
   - Update `incarnate.json`, `soulborn.json`, and `totemist.json` to wire all **8** Incarnum `M255.3` allowlist features, and prune those **8** rows from `docs/dnd35e/content_parity_allowlist.json` (`56 → 48`).

### Step 3 — Tests, Docs, SSOT & 8-Stage Verification
1. Update `docs/MILESTONES.md` to split `Task 255.3` into `Task 255.3a` (checked off upon completion) and `Task 255.3b` (Expanded Psionics & Complete Psionic).
2. Register `system_content_soulmeld_ids.ts` in `docs/ssot/ssot_dnd35e.json` and run `bun scripts/map-codebase.ts`.
3. Add `tests/dnd35e/m255_3a_magic_of_incarnum_catalogs.test.ts` (Clusters 1–4) and update class/parity count tests.
4. Run `bun scripts/audit-content-parity.ts --write` (confirm `blocking=0, tag-or-schema=0`), refresh primitive fingerprints, and pass all 8 stages of `.\verify.bat`.
