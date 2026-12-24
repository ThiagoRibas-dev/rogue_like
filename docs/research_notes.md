# Milestone 238 — Non-PHB Base Classes Parity: Research Notes (Phase 1)

> **Scope:** All **23 non-PHB 20-level base classes** in `public/data/rulesets/dnd35e/classes/`:
> - **18 PC non-PHB base classes:** `archivist`, `beguiler`, `binder`, `crusader`, `duskblade`, `favoredsoul`, `incarnate`, `jesterbase`, `mystic`, `shadowcaster`, `soulborn`, `soulknife`, `spellthief`, `swordsage`, `totemist`, `truenamer`, `warblade`, `warmage`
> - **5 NPC base classes:** `adept`, `aristocrat`, `commoner`, `expert`, `warrior` (0 automated findings; verified clean)
>
> **Baseline Automated Findings (`CONTENT_PARITY_REPORT.md`):** **85 total** — **7 Engine Primitive Gaps**, **5 Schema & Tag Alignment**, **73 Pure JSON Fixes** (0 Manual Review).

---

## 1. Key Discoveries & Root-Cause Breakdown

Inspecting all 23 class JSONs alongside live `src/` consumers reveals that the 85 findings fall into **four distinct buckets**, plus **4 real runtime/schema bugs beyond the scanner**:

### Bucket A — Real Missing/Disconnected Primitives & Consumers (Engine Gaps)
1. **`favoredsoul.favored_soul_wings` (`movement:fly_60`):**
   - `dnd35e_spatial_3d.ts` already resolves flight via `ruleOverrides: can_fly`, or `selfTags: fly_active | flying | flight:*` — defaulting speed to `DEFAULT_MAGIC_FLY_SPEED_FT = 60`.
   - `favoredsoul.json` uses unregistered `movement:fly_60` which has zero `src/` consumers!
   - Replacing `movement:fly_60` with `flight:good` (and/or `ruleKey: "can_fly"`) immediately wires real 3D flight, fluid/chasm traversal, and `resolveDnD35eMovementModes` with zero new code (Wait: if we also want arbitrary fly speeds for other classes/items later, e.g. 30/40/90 ft, check whether `movement_speed:fly` modifier belongs here or is out-of-scope YAGNI — see Decision Table).
2. **`shadowcaster.umbral_sight_30` & `umbral_sight_60` (`senses:darkvision:30`, `senses:darkvision:60`, `senses:see_in_darkness`):**
   - `sense_resolver.ts` ALREADY consumes canonical `sense_range:darkvision` stat modifiers (used by `goggles_of_night`, `belt_of_dwarvenkind`, `shadow_vision`, etc.)!
   - `shadowcaster.json` instead emits dead tags `senses:darkvision:30` / `senses:darkvision:60` that have zero consumers.
   - However, **`senses:see_in_darkness`** (seeing through *magical/supernatural darkness* out to 60 ft) has **zero** consumer anywhere in `src/rulesets/dnd35e/spatial/cover_senses.ts` (and note: *Umbral Sight* at L2 grants darkvision 30 ft or +30 ft to existing darkvision; at L11 it grants darkvision 60 ft + See in Darkness).
3. **`shadowcaster.sustaining_shadow_1..4` (`sustaining_shadow:*` dead tags):**
   - `protocol_keys.constants.ts` ALREADY defines `trait:sustenance` (`DND35E_TRAIT_TAG.Sustenance`) and `trait:greater_sustenance` (`DND35E_TRAIT_TAG.GreaterSustenance`), used by `sustaining_spoon` and `vow_of_poverty`.
   - `src/systems/breath.system.ts` ALREADY checks `isEntityImmuneToDrowning` (including `trait:water_breathing`, `type:undead`, `type:construct`, and `ruleset.isActorImmuneToDrowning`).
   - `shadowcaster.sustaining_shadow_1..4` uses unregistered `sustaining_shadow:meal_per_week`, `sustaining_shadow:sleep_1h`, and `sustaining_shadow:no_breathe_eat_sleep` — zero consumers!
   - Canonicalizing to `trait:sustenance`, `trait:greater_sustenance`, and a generic `trait:no_breathe` / breath-exempt tag (wired into Console `breath.system.ts` via `CONSOLE_TRAIT_TAG`) fixes `shadowcaster` AND unlocks reuse for `vow_of_poverty`, `ring_of_sustenance`, `necklace_of_adaptation`, undead/constructs, and future classes/items!
4. **Canonical `immune:*` Prefix Drift & Missing Runtime Immunity Enforcement:**
   - `binder.soul_guardian_fear`, `soul_guardian_energy_drain`, `soul_guardian_mind_blank` use unregistered `immunity:fear`, `immunity:energy_drain`, `immunity:mind_affecting`.
   - `shadowcaster.sustaining_shadow_3` uses non-canonical `immunity:poison:nonmagical`, `immunity:disease:nonmagical` (should be `immune:poison:nonmagical`, `immune:disease:nonmagical`).
   - **Critical runtime bug discovered:** `src/rulesets/dnd35e/combat/combat_exchange_phases.ts:399` applies `negativeLevels + 1` on `energy_drain` melee riders **without checking** `immunities.includes('energy_drain')` or `selfTags.includes('immune:energy_drain')`!
   - **Critical runtime bug discovered:** `src/rulesets/dnd35e/magic/spell_cast_units.ts:531` checks `imm.includes('energy_drain')` on `dndData.immunities`, NOT `targetDag.selfTags.includes('immune:energy_drain')`! Same pattern appears in `invariant_enforcement.ts:1256` and `psionics_resolver.ts:614` for `mind_affecting`.
   - **Note on Binder Soul Guardian gating:** Per *Tome of Magic* RAW, `Soul Guardian` immunities apply **while bound to a vestige** (`condition: { selfTagsAny: ["pact:bound"] }` or equivalent active-vestige tag — verify exact tag emitted by `pact_magic_dag.ts` in Phase 2!).

### Bucket B — Already-Wired Class Profiles & Milestone Markers (Scanner Blind Spots vs. Real Content Gaps)
Many of the 73 `prose-only` findings are **milestone markers** or **profile-driven features** where the engine ALREADY has a dedicated profile/schema, just invisible to `ruleset_checks.ts`:
- **`crusader.steely_resolve_10..30`** (5): Milestone markers for `crusader.steely_resolve`, which already has `delayedDamageCapacityByLevel: { 1:5 .. 20:30 }` and `activatedAbilities`. *(Note: `ruleset_checks.ts` does NOT currently list `delayedDamageCapacityByLevel` in `directKeys`!)*
- **`crusader.crusader_smite_2`** (1): Milestone marker for `crusader.crusader_smite`, which already has `maxByClassLevel: { ..., 18: 2 }`.
- **`soulknife.mind_blade_enhancement_1..5` & `psychic_strike_2d8..5d8`** (9): Driven by `soulknife.manifestedWeaponProfile` (already consumed by `manifested_weapon.ts`).
- **`spellthief.steal_spell`, `steal_spell_effect`, `steal_energy_resistance`** (3): Already have `sneakAttackRiders` consumed by `strike_on_hit_damage.ts` and `steal_arcana_state.ts`! *(Note: `ruleset_checks.ts` does NOT currently list `sneakAttackRiders` in `directKeys`!)*
- **`warblade.weapon_aptitude`** (1): Already has `effectiveClassLevelContribution` (`targetClassId: "fighter", offset: -2, minClassLevel: 3`)! *(Note: `ruleset_checks.ts` does NOT currently list `effectiveClassLevelContribution` in `directKeys`!)*
- **`duskblade.arcane_channeling` / `arcane_channeling_full_attack`**: Already have `channelSpellProfile` (not flagged, consumed by `channel_spell.ts`).
- **`binder.soul_binding`**: Already has `scalingPoolContribution`.

Adding the canonical **existing** schema keys (`delayedDamageCapacityByLevel`, `sneakAttackRiders`, `effectiveClassLevelContribution`, `bonusFeatAllowedCategories`) to `ruleset_checks.ts` `directKeys` (plus `milestoneOfFeatureId` on true progression milestone markers like `steely_resolve_10..30`, `crusader_smite_2`, `mind_blade_enhancement_*`, `psychic_strike_*d8`, keeping `milestoneOfFeatureId` pointing to the backing feature ID!) prevents fake churn without suppressing real missing features.

### Bucket C — Genuine Prose-Only Features Ready for Declarative JSON Wiring (or Small Generic Primitives)
Grouped by class:
1. **`archivist`** (`dark_knowledge_puissance`, `dark_knowledge_foe`, `dark_knowledge_dread_secret`, `dark_knowledge_foreknowledge`):
   - `dark_knowledge` already has a `resourcePool` (3/day + scaling to 9/day), **with NO `poolAction`**!
   - Can wire `dark_knowledge` Tactics (`+1` to `+3` insight attack vs foes), Puissance (`+1` to `+3` insight saves), Foe (`+1d6` to `+3d6` bonus damage), Foreknowledge (`+1` to `+3` insight AC), and Dread Secret (daze/stun) using existing `aoe_ally_buff` / `status_buff` pool actions OR a generic Knowledge-gated pool action (keep bounded in Phase 2).
2. **`beguiler`** (`cloaked_casting_dc_2`, `cloaked_casting_sr_2`, `cloaked_casting_overcome_sr`, `surprise_casting`, `surprise_casting_move`):
   - Currently `cloaked_casting_dc_1` only emits `grantedTags: ["feature:cloaked_casting"]` with zero `spell_dc` / `spell_penetration` modifiers!
   - Can wire conditional `spell_save_dc` / `spell_penetration` modifiers (and verify whether `targetTagsAny: ["condition:flat_footed", "status:cond_flat_footed"]` or `combat:target_denied_dex` is emitted during spellcasting) + `feint_action_cost` override (`standard` / `move`) for Surprise Casting.
3. **`binder`** (`binder_bonus_feat`, `pact_augmentation` + `soul_guardian_*` prefix drift):
   - `binder_bonus_feat`: wire `bonusFeatPool` (or `bonusFeatAllowedCategories`).
   - `soul_guardian_fear`, `soul_guardian_energy_drain`, `soul_guardian_mind_blank`: migrate `immunity:*` → `immune:*` **and** gate on active vestige pact!
   - `soul_guardian_slippery_mind`: currently `grantedTags: ["feature:slippery_mind"]` — verify canonical `trait:slippery_mind` (`DND35E_TRAIT_TAG.SlipperyMind`).
4. **`duskblade`** (`arcane_attunement`, `quick_cast`, `spell_power_2..5`):
   - `arcane_attunement` & `quick_cast` have `resourcePool` entries with **no `poolAction`**.
   - `spell_power_2..5`: currently empty prose-only features (`+2`..`+5` bonus on SR checks after a melee hit) — can wire declarative `spell_penetration` conditional modifier (triggered by melee-hit status or `status_buff`)!
5. **`favoredsoul`** (`energy_resistance_10`, `favored_soul_wings`, `favored_soul_dr`):
   - `favored_soul_wings`: migrate `movement:fly_60` → `flight:good` + `ruleKey: "can_fly"`.
   - `energy_resistance_10`: prose-only (needs choice or declarative resistance prompt — check `grantsChoiceKind`).
   - `favored_soul_dr`: `grantedTags: ["feature:favored_soul_dr"]` — verify alignment-keyed DR 10/cold iron (chaotic) vs DR 10/silver (lawful).
6. **`incarnate`**, **`soulborn`**, **`totemist`** (*Magic of Incarnum*):
   - `incarnate.true_incarnation`: uses `grantedTags: ["type:outsider"]` instead of canonical `creatureTypeOverride: "outsider"` + `grantedSubtypes: ["native"]` (matching M237 `monk.perfect_self`).
   - `soulborn.timeless_body`: missing `ruleOverrides: [{ ruleKey: "freeze_aging_penalties", value: true }, { ruleKey: "immune_magical_aging", value: true }]` (exact copy of M237 `druid.timeless_body` / `monk.timeless_body`!).
   - `soulborn.incarnum_defense` & `share_incarnum_defense`: alignment-conditional immunities (LG: fear, CG: paralysis, LE: exhaustion, CE: ability penalties).
   - `incarnate.expanded_soulmeld_capacity_1..2`, `rapid_meldshaping`, `perfect_meldshaper`, `totemist.totem_chakra_bind`, `rebind_totem_soulmeld`: `meldshaperProfile` already exists; audit which hooks live in `soulmeld` systems vs which are out-of-scope for M245 (`soulmelds/`).
7. **`jesterbase`** (`jesters_performance`):
   - `resourcePool` exists with no `poolAction` (note: `evasion` uses `feature:evasion` — canonical!).
8. **`shadowcaster`** (`umbral_sight_30/60`, `sustaining_shadow_1..4`, mystery tier features):
   - `umbral_sight_30` & `umbral_sight_60`: replace dead `senses:darkvision:30/60` with `sense_range:darkvision` stat modifiers (+ wire `senses:see_in_darkness` or `trait:see_in_darkness` into `cover_senses.ts`).
   - `sustaining_shadow_1..4`: replace dead `sustaining_shadow:*` and `immunity:*` tags with `trait:sustenance`, `trait:greater_sustenance`, `trait:no_breathe`, `immune:poison:nonmagical`, `immune:disease:nonmagical`.
   - Mystery tier features (`fundamentals_of_shadow`, `apprentice_mysteries*`, `initiate_mysteries*`, `master_mysteries`, `unlimited_fundamentals`, `shadowcaster_bonus_feat`): already driven by `shadowMagicProfile` in `shadow_magic.ts`! Add `milestoneOfFeatureId` or recognize `shadowMagicProfile` in `ruleset_checks.ts` as appropriate (and verify `unlimited_fundamentals` etc. match `shadow_magic.ts`).
9. **`soulknife`** (`free_draw`, `bladewind`, `knife_to_the_soul` + enhancement/psychic strike milestones):
   - `mind_blade` & `psychic_strike` already have `poolAction: manifest_weapon_action`.
   - Check `free_draw` (free action materialize at L5), `bladewind` (full-round attack all adjacent foes at L9), `knife_to_the_soul` (trade psychic strike dice for INT/WIS/CHA damage at L13) — check `manifested_weapon.ts` to see which are implemented vs missing.
10. **`spellthief`** (`steal_spell_grace`):
    - First 3 steal features have `sneakAttackRiders`; `steal_spell_grace` has none! Check `DnD35StealArcanaDomain` enum in `steal_arcana_state.ts`.
11. **`swordsage`** (`discipline_focus_defensive_stance`, `discipline_focus_insightful_strike`, `dual_boost`):
    - `dual_boost` has `resourcePool` with no `poolAction`.
    - `discipline_focus_*` need discipline-stance conditional modifiers (verify if `stance:*` / `discipline:*` tags exist in `dnd35e_dag_adapter.ts`).
12. **`truenamer`** (`knowledge_focus`, `known_personal_truename`, `see_the_named`, `sending_truename`, `speak_unto_the_masses`, `truename_research`, `bonus_recitation_feat`):
    - `truenamerProfile` exists; check `src/rulesets/dnd35e/magic/truename_magic.ts` for which are already implemented vs missing.
13. **`warblade`** (`battle_ardor`, `battle_cunning`, `battle_mastery`, `battle_skill` + `weapon_aptitude`):
    - `battle_clarity` already uses `valueFormula: { kind: "ability_modifier", ability: "int", minZero: true }`.
    - Check whether `attack_roll.ts` / `attack_routine.ts` / combat maneuver resolvers already have target stat keys for crit confirm (`crit_confirm`), flanked/flat-footed damage, AoO attack/damage, and combat maneuver checks.

### Bucket D — Subtle Unflagged Checks (Verified!)
- `archivist.still_mind`: **CLEAN** — conditioned on `effectTagsAny: ["school:enchantment"]`.
- `crusader.indomitable_soul`: **CLEAN** — conditioned on `selfTagsNone: ["feature:divine_grace"]`.
- `crusader.furious_counterstrike`: **CLEAN** — uses `delayed_damage_buffer_tier`.
- `swordsage.quick_to_act_1..5`: **CLEAN** — 5 separate `+1` untyped modifiers with distinct IDs (stack to `+5`).
- `totemist.totem_protection`: **CLEAN** — conditioned on `targetTagsAny: ["type:magical_beast"]`. *(Minor SRD nuance: applies vs Su/Sp abilities specifically — acceptable tag match.)*
- 5 NPC classes (`adept`, `aristocrat`, `commoner`, `expert`, `warrior`): **0 automated findings**.

---

## 2. Generalization & Anti-Silo Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Shadowcaster `No Breathe` (`sustaining_shadow_4`) | Console `CONSOLE_TRAIT_TAG.NoBreathe` (`'trait:no_breathe'`) checked in `src/systems/breath.system.ts` | Reused by undead, constructs, elementals, *Necklace of Adaptation*, *Ironguard*, *Vow of Poverty*, and future classes/items needing airless survival beyond just `water_breathing`. | Do NOT build a full sleep/hunger simulation rewrite for `sustaining_shadow_1/2` (1 meal/week, 1h sleep); keep `trait:sustenance` / `trait:greater_sustenance` as tag markers until a dedicated needs-reduction milestone. | **Generalize (Console tag in `breath.system.ts`)** |
| Shadowcaster `See in Darkness` (`umbral_sight_60`) | Cartridge `DND35E_TRAIT_TAG.SeeInDarkness` (`'trait:see_in_darkness'`) consumed in `cover_senses.ts` + `sense_resolver.ts` | Reused by devils, fiends, *Ebon Eyes*, *Devil's Sight* warlock invocation, and *Shadowcaster* — a classic SRD universal sensory trait distinct from normal `darkvision`. | Keep inside Tier 2 Cartridge `cover_senses.ts` (Console FOV stays ruleset-agnostic). | **Generalize (Cartridge sense trait)** |
| `immune:energy_drain` & `immune:mind_affecting` tag unification | Single Cartridge helper `hasActorImmunity(immunities, selfTags, key)` in `src/rulesets/dnd35e/` | Currently scattered across `spell_cast_units.ts`, `combat_exchange_phases.ts`, `pool_ability_resolver.ts`, `psionics_resolver.ts`, `invariant_enforcement.ts` — and `combat_exchange_phases.ts` missed the check entirely! | Do NOT push D&D immunity semantics into Tier 1 Console; keep in Tier 2 Cartridge. | **Generalize (Cartridge SPOC helper)** |
| `favoredsoul_wings` (`movement:fly_60`) | Reuse existing `dnd35e_spatial_3d.ts` (`flight:good` / `can_fly` override) | Zero new code; `DEFAULT_MAGIC_FLY_SPEED_FT` is already `60` ft and handles 3D flight, chasms, and fluid traversal. | Do NOT add a new `movement_speed:fly` modifier until a class/item needs a non-60 ft fly override via tags (keep M238 minimal). | **Reuse existing Cartridge primitive** |
| `soulborn.timeless_body` & `incarnate.true_incarnation` | Reuse existing `freeze_aging_penalties`, `immune_magical_aging`, `creatureTypeOverride: "outsider"`, `grantedSubtypes: ["native"]` | Exact M237 parity with `druid.timeless_body` and `monk.perfect_self`; zero new code. | None. | **Reuse existing Cartridge primitive** |
| `combat` situational stat targets (Warblade `battle_ardor`, `battle_cunning`, `battle_mastery`, `battle_skill`; Beguiler `cloaked_casting`) | Optional Cartridge `StatModifier` target/tag extensions (`crit_confirm`, `aoo_attack`, `aoo_damage`, `spell_penetration`, `spell_save_dc` vs denied Dex) | Reused by feats (*Power Critical*, *Improved Critical* variants, *Combat Reflexes* combos), prestige classes (M239), and spells. | Avoid bloating M238 with full custom engines for *Tome of Battle* Dual Boost, *Soulknife* Bladewind/Knife to the Soul, or *Truenamer* Utterances — check what already exists first and clearly scope what belongs in M238 vs M245. | **Selective Cartridge extension (verify existing targets in Phase 2)** |
| `audit-content-parity` recognition of existing class schema keys | Add `delayedDamageCapacityByLevel`, `sneakAttackRiders`, `effectiveClassLevelContribution`, `bonusFeatAllowedCategories` to `ruleset_checks.ts` `directKeys` | Eliminates false-positive `prose-only` noise on already-implemented features across M238 and M239. | Do NOT add arbitrary prose-ignoring flags; only genuine schema keys that have verified `src/` consumers. | **Extend scanner accurately** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Existing SPOC / Call Sites Found | Fragmentation / Bug Identified |
| --- | --- | --- |
| Drowning / no-breath exemption | `src/systems/breath.system.ts:isEntityImmuneToDrowning` | Checks `water_breathing`, `undead`, `construct` — lacks `CONSOLE_TRAIT_TAG.NoBreathe` (`'trait:no_breathe'`). |
| Darkvision & magical darkness | `src/rulesets/dnd35e/spatial/sense_resolver.ts` (`sense_range:darkvision`) & `cover_senses.ts` (`evaluateVisualDetection`) | `shadowcaster.json` emits dead `senses:darkvision:30/60` and `senses:see_in_darkness`; `cover_senses.ts` has no `seeInDarkness` pierce for magical darkness. |
| Flight mode resolution | `src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts:resolveDnD35eMovementModes` | Already handles `can_fly`, `fly_active`, `flying`, `flight:*` at 60 ft. `favoredsoul.json` uses dead `movement:fly_60`. |
| Immunity checks (`energy_drain`, `mind_affecting`, `fear`) | `spell_cast_units.ts:531`, `combat_exchange_phases.ts:399`, `pool_ability_resolver.ts:1213,2629,2858`, `psionics_resolver.ts:614`, `invariant_enforcement.ts:1256` | Fragmented: `combat_exchange_phases.ts:399` has **zero** `energy_drain` immunity check; `spell_cast_units.ts`, `psionics_resolver.ts`, and `invariant_enforcement.ts` check `immunities[]` only (ignoring `immune:*` tags from features/auras/statuses!). |
| Nonmagical poison/disease immunity | `src/rulesets/dnd35e/afflictions/affliction_immunity.ts` | Canonical prefix is `immune:`; `shadowcaster.sustaining_shadow_3` still uses deprecated `immunity:` prefix. |
| Aging immunity & type override | `druid.timeless_body`, `monk.timeless_body`, `monk.perfect_self` (M237) | `soulborn.timeless_body` is empty `{}`; `incarnate.true_incarnation` uses `grantedTags: ["type:outsider"]` instead of `creatureTypeOverride: "outsider"` + `grantedSubtypes: ["native"]`. |
| Resource-pool action backing | `scripts/audit-content-parity/ruleset_checks.ts:hasGeneralBackingMechanics` | Missing verified schema keys: `delayedDamageCapacityByLevel`, `sneakAttackRiders`, `effectiveClassLevelContribution`, `bonusFeatAllowedCategories`. |
| Feature tag prefix consistency | `DND35E_TRAIT_TAG.Trapfinding` (`trait:trapfinding`), `DND35E_TRAIT_TAG.SlipperyMind` (`trait:slippery_mind`) | `binder.soul_guardian_slippery_mind` uses `feature:slippery_mind` (check whether `src/` checks `trait:slippery_mind` vs `feature:slippery_mind`!). |

---

## 4. Three-Tier & Declarative Purity Check

- **Tier 1 Console:** `CONSOLE_TRAIT_TAG.NoBreathe` (`'trait:no_breathe'`) in `src/constants/protocol_keys.constants.ts` and checked in `src/systems/breath.system.ts`. Zero D&D class IDs.
- **Tier 2 Cartridge:**
  - `hasActorImmunity(immunities, selfTags, key)` SPOC in `src/rulesets/dnd35e/` (zero content-ID checks).
  - `seeInDarkness` support in `sense_resolver.ts` / `cover_senses.ts` consuming `trait:see_in_darkness`.
  - Any missing generic combat stat targets (only those genuinely needed for Warblade / Beguiler / Duskblade / Archivist — confirmed in Phase 2).
- **Tier 3 Content (`public/data/rulesets/dnd35e/classes/*.json`):**
  - All 18 non-PHB PC base classes authored purely through declarative `modifiers`, `ruleOverrides`, `grantedTags`, `creatureTypeOverride`, `grantedSubtypes`, `poolAction`, `milestoneOfFeatureId`, and existing class profiles.
- **"New Content Mod" Litmus Test:** *If a campaign author adds a new class tomorrow with 60 ft wings, See in Darkness, no breathing, nonmagical poison/disease immunity, energy-drain immunity while a pact is active, or timeless body, do they need to edit `.ts`?* **No** — every one is pure JSON!

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Add `CONSOLE_TRAIT_TAG.NoBreathe` & wire in `breath.system.ts` | `protocol_keys.constants.ts`, `shadowcaster.json` (and any items/templates) | Underwater drowning / suffocation ticks, `resolveActorBreathProfile` | `tests/`, `docs/SSOT_CONSOLE.md`, `primitives-console.jsonl` fingerprint |
| Add `hasActorImmunity` SPOC & wire in `combat_exchange_phases.ts`, `spell_cast_units.ts`, `psionics_resolver.ts`, `invariant_enforcement.ts`, `pool_ability_resolver.ts` | `dnd35e_dag_adapter.ts` / `semantic_tags.ts` (`immune:*` tags), `binder.json`, `shadowcaster.json` | Melee energy drain riders, spell energy drain, psionic mind-affecting powers, aura mind-affecting checks | M239 prestige classes (`skullclanhunter`, `righteous_cohort_of_kiri_jolith`), M241 monsters, `primitives-cartridge.jsonl` |
| Add `seeInDarkness` to `SensoryProfile` / `sense_resolver.ts` / `cover_senses.ts` | `shadowcaster.json`, `DND35E_TRAIT_TAG.SeeInDarkness` | `evaluateVisualDetection` in magical darkness | Devils/fiends in M241, `docs/SSOT_DND35E.md`, existing `SensoryProfile` test fixtures |
| Fix `favoredsoul`, `shadowcaster`, `binder`, `soulborn`, `incarnate`, etc. JSONs | None (pure data) | Live DAG evaluation, character builder, `audit-content-parity.ts` | `docs/dnd35e/CONTENT_PARITY_REPORT.md`, `docs/dnd35e/content_parity_baseline.json`, `tests/dnd35e/m238_*` |
| Extend `ruleset_checks.ts` `directKeys` for verified class schema keys | `classes/*.json` | `audit-content-parity.ts`, `CONTENT_PARITY_REPORT.md` | M239 prestige classes using `effectiveClassLevelContribution` / `sneakAttackRiders`, `tests/scripts/audit_content_parity.test.ts` |

---

## 6. Task-Specific Research Considerations (Self-Extending)

1. **Active-Vestige Gating for Binder `Soul Guardian`:**
   - Per *Tome of Magic* p. 11, *Soul Guardian* (fear L6, slippery mind L9, energy drain L13, mind blank L19) only functions **while bound to a vestige**.
   - **Action in Phase 2:** Inspect `src/rulesets/dnd35e/magic/pact_magic_dag.ts` to confirm the exact semantic tag emitted when at least one vestige is bound (e.g., `pact:bound` or `vestige:active`), and condition `soul_guardian_*` modifiers/tags/immunities on it (or note if `immunities` are unconditional in `dndData` and should use conditional `grantedTags` projected inside `semantic_tags.ts`!).
2. **Umbral Sight Darkvision Stacking (+30 ft vs. set to 30/60 ft):**
   - Per *Tome of Magic* p. 112, *Umbral Sight* at L2 grants darkvision 30 ft, **or extends existing darkvision by +30 ft** (e.g., a dwarf with 60 ft darkvision gets 90 ft). At L11 it grants See in Darkness 60 ft.
   - **Action in Phase 2:** Check `sense_resolver.ts:100` — `senseModMax(DND35E_SENSE_STAT_KEY.Darkvision)` uses `resolveTypedModifiers` (max of bonus types!). Confirm whether `untyped` bonus from `sense_range:darkvision` stacks onto `directSenses.darkvisionRangeFt` or takes `Math.max` (line 100 currently takes `Math.max` — we may want to flag that clearly in Phase 2!).
3. **Alternate Subsystem Boundaries (M238 vs. M245):**
   - `soulmelds/` (Incarnate/Soulborn/Totemist), `maneuvers/` (Crusader/Swordsage/Warblade), `shadow_mysteries/` (Shadowcaster), `truename_utterances/` (Truenamer), and `vestiges/` (Binder) all have dedicated audits in **Milestone 245**.
   - **Boundary:** In M238 we audit and fix the **class chassis files** (`classes/*.json`) and their direct class features/immunities/senses/movement/pools, without rewriting M245's individual maneuver/soulmeld/mystery/utterance JSON content.
4. **Feature Tag Prefix Drift (`feature:` vs `trait:`):**
   - Check `trapfinding` (`beguiler` uses `feature:trapfinding`; `spellthief` uses `trait:trapfinding`), `slippery_mind` (`binder` uses `feature:slippery_mind`; `protocol_keys` has `trait:slippery_mind`), and `evasion` (`jesterbase`/`swordsage` use `feature:evasion` which IS canonical in `DND35E_FEATURE_TAG.Evasion`). Verify exact consumers in `src/` during Phase 2 so we align every one cleanly with zero regression!
5. **`immune:*` vs `dndData.immunities[]` Parity:**
   - Remember that `semantic_tags.ts` / `dnd35e_dag_adapter.ts` separates persistent `dndData.immunities[]` from conditional/aura/status `selfTags: ['immune:...']`. Routing runtime immunity checks through a single `hasActorImmunity(immunities, selfTags, key)` helper ensures conditional class features (like Binder Soul Guardian while bound!) and status buffs (*Mind Blank*, *Death Ward*) work identically to racial immunities.

---

## Phase 1 Research Checklist

- [x] **Console Generalization & Anti-Silo Trade-Off Check:** Completed (Decision Table in §2).
- [x] **Existing Primitives & Fragmentation Audit (SPOC):** Completed (§3 — found missing `energy_drain` check in `combat_exchange_phases.ts`, `immunities[]`-only checks ignoring `immune:*`, dead `senses:darkvision:*` / `movement:fly_60` / `sustaining_shadow:*` tags, missing `directKeys` in `ruleset_checks.ts`).
- [x] **Three-Tier & Declarative Purity Check:** Completed (§4 — passes "New Content Mod" Litmus Test).
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`):** Completed (§5).
- [x] **Task-Specific Research Considerations (Self-Extending):** Completed (§6 — 5 M238-specific questions documented for Phase 2).
