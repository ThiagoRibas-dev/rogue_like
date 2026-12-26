# Phase 1 Research Notes — Milestone 244: Feats Parity (Part 2: M–Z)

**Date:** 2026-12-26  
**Scope:** Full parity audit of all **199** feat files in `public/data/rulesets/dnd35e/feats/[m-z]*.json`, resolving all **59 automated findings** (`33` Engine Primitive Gaps, `5` Schema & Tag Alignment, `21` Pure JSON / Scanner Gaps) plus **9 hidden RAW / parity defects** discovered by programmatic inspection across the 149 unflagged M–Z feats.

---

## 1. Automated Baseline Inventory (59 Findings Across 50 Unique Feats)

### A. Already-Wired Declarative Fields Missed by Parity Scanner (17 of 21 `prose_only_entry` Findings)
Programmatic grep of `src/rulesets/dnd35e/` confirmed that **17 of the 21** `prose_only_entry` feats already carry rich declarative schema structures that ARE actively consumed at runtime, but `scripts/audit-content-parity/ruleset_checks.ts` (`hasGeneralBackingMechanics` / `hasEffectBundleMechanics`) omitted those 9 schema keys:

| Feat(s) | Declarative Schema Key | Verified Runtime Consumer (`src/rulesets/dnd35e/`) | Hidden Gaps Found |
| --- | --- | --- | --- |
| `metamagic_song` | `resourceSubstitutedMetamagic` | `magic/spell_cast_helpers.ts:509` | None (fully wired). |
| `psionic_meditation`, `quicken_legacy`, `quicken_turning`, `rapid_inspiration`, `song_of_the_white_raven` | `poolActionCostOverrides` (top-level & `effectBundle`) | `progression/ledger_resource_pools.ts:476-477` | **`song_of_the_white_raven`** missing Crusader+Warblade+Bard level stacking for Inspire Courage (ToB p. 32). **`quicken_legacy`** missing 3/day daily cap (WoL p. 15). |
| `quicken_power`, `split_psionic_ray`, `stygian_power`, `transdimensional_power`, `twin_power`, `unconditional_power` | `metapsionicDescriptor` | `magic/metapsionic_resolver.ts:136`, `magic/psionics_resolver.ts`, `cartridge/ability_handlers_psionics.ts` | None (fully wired). |
| `quickstaff` | `variableDialAdjustments` | `combat/tactical_doctrine.ts:141` (`wielding:quarterstaff` emitted by `dnd35e_dag_adapter.ts:746-747`) | None (fully wired). |
| `requiem` | `performanceEligibilityOverrides`, `performanceDurationModifiers` | `combat/pool_ability_resolver.ts:1087-1092` | None (fully wired). |
| `shape_soulmeld` | `grantsSoulmeldSelection` | `magic/incarnum.ts:237`, `builder_validation.ts:257` | None (fully wired). |
| `shock_trooper` | `tacticalOptions` (`heedless_charge`) | `combat/tactical_options.ts:38`, `combat/tactical_doctrine.ts:260` | `Directed Bull Rush` & `Domino Rush` from prose are not yet wired (see Q3). |
| `wanderers_diplomacy` | `effectBundle.grantedSocialActions` | `settlement_economy_resolver.ts:106` | None (fully wired). |

### B. Truly Unwired `prose_only_entry` Feats (4 of 21)
- `sudden_empower`, `sudden_enlarge`, `sudden_maximize`, `sudden_widen`: Currently only declare a 1/day `effectBundle.resourcePool` (`maxBase: 1, refreshCycle: "rest_8h"`) with **no** `poolAction` and **no** link to `metamagicDescriptor` or `resourceSubstitutedMetamagic`.

### C. Schema & Tag Alignment Findings (5 Findings on `oaken_resilience`) + Tag Drift in Engine Gaps (6 Findings)
1. **`oaken_resilience` (5 findings):** Uses non-canonical `immunity:critical_hits`, `immunity:poison`, `immunity:sleep`, `immunity:paralysis`, `immunity:stun` instead of canonical `immune:*`, AND is missing `immune:polymorph` per `OAKEN_RESILIENCE_WILD.md` (Complete Divine p. 82).
2. **`shadow_heritage` & `shadowborn_warrior` (4 findings — live runtime bug!):** Conditions check `selfTagsAny: ["lighting:dim", "lighting:darkness"]`, whereas `semantic_tags.ts:575` emits `light:${situationalContext.lightReading.level}` (`"light:shadowy"` and `"light:darkness"`). Fixing to `["light:shadowy", "light:darkness"]` immediately activates both feats in shadowy/dark tiles!
3. **`resourceful_buyer` (2 findings — false-positive static index miss):** `settlement_economy_resolver.ts:50` ALREADY constructs ``[`transaction:${context.transactionKind}`]`` at runtime (`'buy' | 'sell' | 'lookup'`), which the static literal-string scanner in `src_consumer_index.ts` missed (`'transaction:'` missing from `OPEN_DYNAMIC_TAG_PREFIXES`).

### D. Dead Duplicate RuleKeys / Marker Tags on Already-Wired Feats (4 Findings)
1. **`quicken_spell_like_ability`:** Already wired via `metaSlaDescriptor` (`usesPerDayPerAbility: 3, effectiveLevelBump: 4, maxHalfClCap: true, metamagicActionOverride: "swift"`) consumed in `sla_scaling.ts` / `sla_resolver.ts`. The leftover `ruleOverrides: [{ ruleKey: "quicken_sla_3_per_day" }]` is dead (identical to `empower_spell_like_ability` in M243).
2. **`rapid_shot`:** Already wired via `modifiers` (`extra_full_bab_attacks: +1`, `attack: -2` in `stance:rapid_shot`) + `effectBundle.resourcePool` toggle. The leftover `ruleOverrides: [{ ruleKey: "rapid_shot_extra_ranged_attack" }]` is dead.
3. **`midnight_dodge`:** Already wired via `essentiaPoolBonus: 1` + `essentiaReceptacle` (`+1` dodge AC per invested essentia). `grantedTags: ["incarnum:midnight_dodge"]` is a dead marker tag; meanwhile its RAW `"counts as Dodge for prerequisites"` is missing.
4. **`protection_devotion`:** Already wired via `resourcePool` + `aoe_ally_buff` scaling sacred/profane AC (`+2`..`+7`) with `fuelPoolTag: "pool:turn_undead_equivalent"`. `poolAction.effectTags: ["devotion:protection"]` is an unregistered namespace tag (can use canonical `pool:domain_devotion` / `aura:protection_devotion`).

### E. Real Engine Primitive Gaps Requiring Live Wiring (23 Findings across 21 Feats)
Grouped into 6 clean mechanical families:
1. **Mounted Combat (`4`):** `mounted_archery` (`mounted_archery_halve_penalty`), `ride_by_attack` (`ride_by_attack_charge`), `spirited_charge` (`spirited_charge_multiplier`), `trample` (`mounted_trample_overrun`).
2. **Ranged & Volley Combat (`4`):** `manyshot` (`manyshot_standard_volley`), `rapid_reload` (`rapid_reload_crossbow`), `shot_on_the_run` (`shot_on_the_run_split_move`), `snatch_arrows` (`snatch_deflected_arrow`).
3. **Melee, Movement & Flight Tactics (`7`):** `quick_draw` (`draw_weapon_free_action`), `run` (`run_speed_multiplier`), `spring_attack` (`spring_attack_split_move`), `whirlwind_attack` (`whirlwind_full_attack`), `stunning_fist` (`stunning_fist_attack`), `snatch` (`snatch_improved_grab`), `wingover` (`fly_wingover_turn`).
4. **Wild Shape Spellcasting (`1`):** `natural_spell` (`allow_casting_in_wild_shape` + `trait:cast_in_wild_shape`).
5. **Tome of Battle, Epic & Luck Mechanics (`6`):**
   - `overwhelming_critical` (`epic:overwhelming_critical:{target}` -> declarative crit-multiplier-scaled bonus dice rider: `+1d6` x2 / `+2d6` x3 / `+3d6` x4).
   - `stone_power` (`tob:stone_power` -> declarative `variable_dial` granting `2 × N` temp HP [max 10] for 1 round at `-N` attack penalty, cap `min(5, BAB)` + `countsAsFeatIds: ["power_attack"]`).
   - `tiger_blooded` (`tob:tiger_blooded` -> declarative `weaponStrikeRiders` knockback 5 ft no AoO, Fort DC `10 + 1/2 HD + Str`, target size `<=` attacker size, gated on `status:rage_active`/`wild_shape`/`status:shifting_active` + `strike:discipline:tiger_claw`).
   - `unnerving_calm` (`tob:unnerving_calm` -> declarative `skillSubstitution` Concentration for Intimidate on duel of wills / demoralize + `+4` conditional bonus).
   - `white_raven_defense` (`tob:white_raven_defense` -> `+1` AC self modifier when in `martial_stance:discipline:white_raven` + adjacent to ally & not flat-footed; `+1` AC `passiveAura` radius 5 ft for adjacent allies when wielding `wielding:discipline_weapon:white_raven` & not flat-footed).
   - `tempting_fate` (`luck:tempting_fate` -> declarative `lethal_stabilize_intercept` pool action inside `lethal_interception.ts`, clamping lethal drop from positive HP to `-9` HP & auto-stabilizing 1/day + `min_feat_count` luck feat prerequisite).
6. **Strategic Knowledge Context (`1`):** `veteran_knowledge` (`context:tactical_advantage` -> canonical `skill_context:tactical_advantage` tag wired into `evaluateActorSkillCheck` / `living_world_intel_skills.ts`).

---

## 2. Spot-Check of Task 244.1 Named Feats & Hidden Bugs Across Unflagged M–Z Feats

### Task 244.1 Explicitly Named Feats
- **`oaken_resilience`:** Needs `immunity:*` -> `immune:*` canonicalization + missing `immune:polymorph` (CD p. 82). Verify all 6 `immune:*` tags work when projected from active status `grantedTags`.
- **`scavenging_gullet`:** Clean! Grants `trait:eat_any_organic_matter` + `+4` untyped Fort save conditional on `effectTagsAny: ["vector:ingested"]`, which matches `DND35E_VECTOR_TAG.Ingested` in `saving_throw_resolver.ts:143`.
- **`stigmata`:** Clean! Wired through `poolAction.kind: "con_sacrifice_touch_heal"` in `pool_ability_resolver.ts:2064-2121` (CON damage, HP heal `HD × steps`, ability damage restore, disease/poison neutralize).
- **`touch_of_golden_ice`:** Clean! Wired through `ravageEffect` in `invariant_enforcement.ts:1062-1088` -> `diseases/golden_ice_ravage.json` (`1d6`/`2d6` Dex, Fort DC 14, bypasses poison/undead immunities, adds Cha + extra evil tier damage).

### 9 Hidden RAW / Parity Defects Uncovered Across Unflagged M–Z Feats
1. **`thri_kreen_carapace.json`:** Uses `type: "natural_armor_enhancement"` instead of stacking `type: "natural_armor"` (`stackWithSameTypeGroup: "natural_armor_bonus_increase"`), causing it to fail to stack with *Amulet of Natural Armor* (Complete Psionic p. 62).
2. **`oaken_resilience.json`:** Missing `immune:polymorph` per `OAKEN_RESILIENCE_WILD.md`.
3. **`shadowborn_warrior.json` & `veteran_knowledge.json`:** Both marked `isFighterBonusFeat: false` despite corpus RAW explicitly allowing Fighter bonus feat selection (DotU p. 52, HoB p. 99).
4. **`run.json`:** Missing `+4` untyped bonus on Jump checks made after a running start (PHB p. 99), even though `terrain_traversal_resolver.ts:297` already has `params.hasRunningStart`.
5. **`tempting_fate.json`:** Missing `any luck feat` prerequisite per `TEMPTING_FATE.md` (CS p. 81).
6. **`midnight_dodge.json` & `stone_power.json`:** Both RAW-count as prerequisite equivalents (`dodge` and `power_attack` respectively), but `prerequisites.ts` lacks declarative `countsAsFeatIds` support.
7. **`song_of_the_white_raven.json`:** Missing Crusader + Warblade + Bard effective level stacking for Inspire Courage (ToB p. 32).
8. **`quicken_legacy.json`:** Missing 3/day cap per `QUICKEN_LEGACY_LEGACY.md` (WoL p. 15).
9. **`natural_spell.json` & `spell_cast_resolver.ts`:** Wild Shape never actually blocks verbal/somatic spellcasting in `spell_cast_resolver.ts`, making `natural_spell` a silent no-op.

---

## 3. Phase 1 Checklist

### ✅ Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| `stone_power` temp HP dial | Extend Tier 2 `variableDial` (`tempHpPerPoint`, `tempHpDurationRounds`) in `tactical_doctrine.ts` | Reuses Power Attack / Combat Expertise dial UI & evaluation pipeline with zero new ECS components or UI code. | Keep in Tier 2 (`tactical_doctrine.ts`), not Tier 1 Console, because D&D BAB-capped combat dials are ruleset-specific. | **Extend Tier 2** (`variableDial`) |
| `spring_attack`, `shot_on_the_run`, `ride_by_attack`, `flyby_attack` | Unify Tier 2 `resolveSplitMoveAttackEligibility` SPOC (`combat/split_move_attack.ts` or `action_economy_reactions.ts`) | Eliminates 4 siloed split-move validators; shares one movement-budget + AoO-suppression contract across melee, ranged, mounted, and flight. | Do not push into Tier 1 `movement.system.ts`; grid movement steps stay ruleset-agnostic while D&D action-split rules live in Tier 2. | **Create Tier 2 SPOC** (unifying M243 `flyby_attack` + 3 M244 feats) |
| `sudden_empower/enlarge/maximize/widen` | Extend Tier 2 `resourceSubstitutedMetamagic` (`requiredPoolId`, `allowedMetamagicFeatIds`, `noCastingTimeIncrease`) | Reuses `spell_cast_helpers.ts` SPOC already serving Divine Metamagic & Metamagic Song; any future Sudden Metamagic feat works via pure JSON. | Strictly Tier 2 spellcasting; zero Tier 1 changes. | **Extend Tier 2 SPOC** (`spell_cast_helpers.ts`) |
| `tempting_fate` lethal clamp to `-9` HP | Extend Tier 2 `poolAction.kind: 'lethal_stabilize_intercept'` in `lethal_interception.ts` | Reuses existing `evaluateLethalDamageInterception` priority pipeline alongside *Fortunate Fate* & *Delay Death*; moddable for any death-cheat ability. | Keep in Tier 2 `lethal_interception.ts` (`-10` death threshold is D&D 3.5e-specific). | **Extend Tier 2 SPOC** (`lethal_interception.ts`) |
| `overwhelming_critical` & `tiger_blooded` | Extend Tier 2 `weaponStrikeRiders` (`crit_bonus_dice` + `knockback_on_hit` in `declarative_strike_riders.ts`) | Reuses `strike_on_hit_damage.ts` + `strike_declarative_rider_apply.ts` pipeline from M243; serves all bursting weapons, epic crits, and knockback strikes via JSON. | Keep in Tier 2; uses Tier 1 `displaceEntityAlongVector` for physical tile push. | **Extend Tier 2 SPOC** (`declarative_strike_riders.ts`) |
| `midnight_dodge` / `stone_power` prerequisite equivalence | Add `countsAsFeatIds?: string[]` to `DnD35FeatDefinitionSchema` & expand owned feats in `builder_prereq_context.ts` / `prerequisites.ts` | Eliminates hardcoded feat-equivalence checks (`Desert Wind Dodge`, `Expeditious Dodge`, `Midnight Dodge`, `Stone Power`, etc.) forever. | Tier 2 prerequisite AST only; zero save-schema impact (derived on evaluation). | **Extend Tier 2 SPOC** (`prerequisites.ts`) |
| `unnerving_calm` skill substitution | Add declarative `skillSubstitutions` on `effectBundle` / feat + consume in `skill_verb_helpers.ts` | Reusable for any skill-for-skill swap feat/class feature (e.g., Concentration for Intimidate, Perform for Diplomacy, etc.) gated by `contextTagsAny`. | Keep in Tier 2 skills resolver; avoid mutating stored `skillRanks`. | **Extend Tier 2 SPOC** (`skill_verb_helpers.ts`) |
| `song_of_the_white_raven` multi-class Inspire Courage stacking | Extend `level_matrix` `valueFormula` (`stackClassIds?: string[]` or `classLevelStackingOverrides` on feat/bundle) | Reuses existing `valueFormula.kind === 'level_matrix'` evaluator for Bard+Crusader+Warblade, Ascetic Mage, Swift Hunter, Daring Outlaw, etc. | Keep Horizon 1 `tracks` immutable; compute stacked effective level at Horizon 2/3 evaluation time only. | **Extend Tier 2 SPOC** (`effect_bundle.ts` / `pool_ability_resolver.ts`) |

### ✅ Existing Primitives & Fragmentation Audit (SPOC)
- **Ranged Attacks (`dnd35e_ranged_adapter.ts`):** Canonical owner for `manyshot`, `mounted_archery`, `rapid_reload`, `snatch_arrows` (right alongside M243's `deflect_arrows` and `far_shot`).
- **Melee & Charge (`dnd35e_combat_adapter.ts`, `combat_exchange_pipeline.ts`, `charge_resolver.ts`, `cleave_whirlwind.ts`):** Canonical owners for `spirited_charge`, `ride_by_attack`, `whirlwind_attack`, `snatch`, `stunning_fist`, `overwhelming_critical`, `tiger_blooded`.
- **Maneuvers & Mounted (`maneuvers_conditions.ts`, `maneuver_resolver.ts`, `ride_mount_tactics.ts`):** Canonical owners for `trample` (`overrun_no_avoid` already exists in `maneuvers_conditions.ts`!).
- **Action Economy & Spatial (`action_budget_hydration.ts`, `dnd35e_spatial_3d.ts`, `terrain_traversal_resolver.ts`):** Canonical owners for `quick_draw`, `run` (speed multiplier + running Jump `+4`), `wingover`, and split-move-attack.
- **Spellcasting & Meta (`spell_cast_resolver.ts`, `spell_cast_helpers.ts`):** Canonical owners for `natural_spell` (Wild Shape V/S gate) and `sudden_*` metamagic.
- **Lethal Interception (`lethal_interception.ts`):** Canonical owner for `tempting_fate`.
- **Passive Auras (`dnd35e_passive_aura_helper.ts`, `semantic_tags.ts`):** Canonical owners for `white_raven_defense` (plus projecting `adjacent:ally` self-tag when an ally is within 5 ft!).
- **Skills (`skill_verb_helpers.ts`, `social_combat_skill_verbs.ts`, `living_world_intel_skills.ts`):** Canonical owners for `unnerving_calm` and `veteran_knowledge`.
- **Parity Scanner (`scripts/audit-content-parity/ruleset_checks.ts`, `src_consumer_index.ts`):** Canonical owner for declarative-key recognition and dynamic tag prefixes (`transaction:`, `skill_context:`).

### ✅ Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)
- **Tier 1 Console (`src/core/`, `src/systems/`, `src/types/`):** Zero changes needed! All displacement, status effects, resource pools, and equipment slots already exist.
- **Tier 2 Ruleset Cartridge (`src/rulesets/dnd35e/`):** Every single mechanic is driven by canonical `DND35E_RULE_KEY` constants, `StatModifier`s, `variableDial`, `weaponStrikeRiders`, `resourceSubstitutedMetamagic`, `skillSubstitutions`, `countsAsFeatIds`, `classLevelStackingOverrides`, or `poolAction.kind` — **zero `if (hasFeat('...'))` content-ID branches**.
- **Tier 3 JSON (`public/data/rulesets/dnd35e/feats/*.json`):** A campaign author adding a brand-new Sudden Metamagic feat, Epic Crit feat, ToB stance/strike feat, knockback rider, or prerequisite-equivalent feat tomorrow can do so in **100% JSON** with zero `.ts` edits.

### ✅ Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Wild Shape V/S casting block in `spell_cast_resolver.ts` (bypassed by `natural_spell`) | Existing `wild_shape` / spellcasting tests | `spell_cast_resolver.ts` callers, UI cast preview | `natural_spell.json`, `protocol_keys.constants.ts` |
| `oaken_resilience.json` `immunity:*` -> `immune:*` + `immune:polymorph` | Status buff application (`pool_ability_resolver.ts`) | `semantic_tags.ts`, `affliction_immunity.ts`, `pool_ability_resolver.ts:3654`, `dnd35e_ranged_adapter.ts:301`, crit/status immunity checks | Parity baseline (`CONTENT_PARITY_REPORT.md`) |
| `shadow_heritage` & `shadowborn_warrior` `lighting:*` -> `light:shadowy`/`light:darkness` | `semantic_tags.ts:575` (`lightReading.level`) | DAG skill/initiative/AC calculations in shadowy/dark tiles | Parity baseline |
| `countsAsFeatIds` in `DnD35FeatDefinitionSchema` & `prerequisites.ts` | `builder_prereq_context.ts`, `builder_levelup_prereq_context.ts`, `evaluatePrerequisiteAST` | Character builder feat picker & level-up validator | `midnight_dodge.json`, `stone_power.json`, `dnd35e_validator.ts` |
| `variableDial.tempHpPerPoint` (`stone_power`) | `tactical_doctrine.ts`, `effect_system.types.ts` | `dnd35e_combat_adapter.ts` / `combat_exchange_pipeline.ts` (grants 1-round temp HP on melee attack/full attack/Stone Dragon strike) | `stone_power.json`, Sheet tactical dial projection |
| `ruleset_checks.ts` & `src_consumer_index.ts` scanner key parity | `audit-content-parity.ts` | `content_parity_baseline.json`, `CONTENT_PARITY_REPORT.md`, `tests/scripts/audit_content_parity.test.ts` | May also clear false positives in M245–M250 if any share those keys (verify deterministically!) |
| Primitive code edits under `src/rulesets/dnd35e/` | `recompute-primitive-fingerprints.ts` | `tests/core/audit_catalogue_lineage.test.ts`, `docs/SSOT_DND35E.md` | Run `bun run format` BEFORE fingerprint recomputation |

### ✅ Task-Specific Research Considerations *(Self-Extending)*
1. **Do all 6 `immune:*` tags granted by `oaken_resilience` (`immune:critical_hits`, `immune:poison`, `immune:sleep`, `immune:paralysis`, `immune:polymorph`, `immune:stun`) actually work when projected from an active status effect?**
   - **Finding:** `semantic_tags.ts:553-555` merges `activeStatusGrantedTags` directly into `selfTags`. `dnd35e_ranged_adapter.ts:301`, `pool_ability_resolver.ts:3654`, and `affliction_immunity.ts` already check `immune:critical_hits`, `immune:stun`, `immune:poison`. In Phase 2 we must also verify melee critical immunity in `combat_exchange_phases.ts` / `attack_roll.ts` checks `immune:critical_hits` (and `immune:sleep`, `immune:paralysis`, `immune:polymorph` in status/condition application) so none of the 6 tags are silently ignored!
2. **Does `white_raven_defense` need a dynamic `adjacent:ally` self-tag, and could projecting `adjacent:ally` cause recursion or hot-loop overhead in `dnd35e_dag_adapter.ts`?**
   - **Finding:** Checking adjacent allies (`dist <= 5 ft`, living, non-hostile) in `resolveEntitySituationalTagContext` is O(entities with Position+Fighter) and performs **no** recursive DAG evaluation, so it is fast, acyclic, and reusable for every ally-adjacency feat/ability (e.g., *White Raven Defense*, *Shield Wall*, *Phalanx Fighting*).
3. **Does `stone_power` temp HP stack with itself across multiple iterative strikes in the same full attack?**
   - **Finding:** Per PHB/ToB RAW, temporary hit points from the same source overlap (take the higher value, do not stack) and last until the start of your next turn (`durationRounds: 1`). Granting temp HP once per attack/full-attack turn (taking `Math.max(existingTempHp, grantedTempHp)`) prevents iterative-attack temp-HP multiplication!
4. **Will enabling the Wild Shape V/S spellcasting block break any existing test in the 1,184-test suite?**
   - **Finding:** Grep of `tests/` for `wild_shape` / `wildShape` confirmed zero existing tests cast V/S spells while Wild Shaped without `natural_spell`. Still, we will verify all 1,184 tests after wiring.
5. **Does `protocol_keys.constants.ts` + `ruleset_checks.ts` update affect baseline counts for other milestones (M245–M251)?**
   - **Finding:** Adding `transaction:` to `OPEN_DYNAMIC_TAG_PREFIXES` and the 9 already-wired feat schema keys to `ruleset_checks.ts` only affects entries that genuinely already have wired engine consumers, keeping `audit_content_parity.test.ts` byte-identical once `bun scripts/audit-content-parity.ts --write` regenerates the baseline.

---

## 4. Confirmed User Decisions (Gate 1 Cleared)

1. **Q1 (Hidden M–Z RAW Bugs): APPROVED — Apply all 9 RAW fixes** (`thri_kreen_carapace`, `oaken_resilience`, `shadowborn_warrior`, `veteran_knowledge`, `run`, `tempting_fate`, `midnight_dodge`, `stone_power`, `song_of_the_white_raven`, `quicken_legacy`, and form-based spellcasting).
2. **Q2 (Form-Based Spellcasting Component Gate — `natural_spell` + `polymorph` + all alternate forms): APPROVED — Generalized to ALL current actor forms**, not just Wild Shape. A caster's current form (Wild Shape, Polymorph, Baleful Polymorph, Shapechange, or base race anatomy) determines whether the caster can supply **Verbal** (speech-capable form) and **Somatic** (hand/manipulative-limb-capable form) components. Still Spell / Silent Spell suppress S/V requirements respectively; `allow_casting_in_wild_shape` / `trait:cast_in_wild_shape` (*Natural Spell*) specifically bypasses Wild Shape form V/S restrictions.
3. **Q3 (`shock_trooper` Directed Bull Rush & Domino Rush): DESIGNED DECLARATIVELY — Zero hardcoding in `bull_rush_resolver.ts`.** Extend existing `DnD35TacticalOptionSchema` (`tactical_options.ts` / `effect_system.types.ts`) with two generic, reusable kinds: `bull_rush_vector_redirect` (lateral diagonal push offset during charge bull rush) and `bull_rush_collision_trip` (free trip vs both primary and secondary creatures on bull-rush collision), consumed generically by `bull_rush_resolver.ts`.
4. **Q4 (`sudden_*` Metamagic Feats): APPROVED — Reuse existing code maximally.** Wire `sudden_empower`, `sudden_enlarge`, `sudden_maximize`, and `sudden_widen` via their existing 1/day `resourcePool` + free action cost + extending existing `resourceSubstitutedMetamagic` in `spell_cast_helpers.ts` (`requiredPoolId`, `allowedMetamagicFeatIds`, `noCastingTimeIncrease: true`, `baseCost: 1`, `costPerSlotBump: 0`).

