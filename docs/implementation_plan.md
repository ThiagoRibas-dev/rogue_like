# Milestone 249 — Implementation Plan (`docs/implementation_plan.md`)

**Milestone:** M249 — Spells: Transmutation (`docs/MILESTONES.md:3180–3184`)  
**Phase:** Phase 4 — Implemented & Verified  
**Confirmed Research:** `docs/research_notes.md` (Gate 1 confirmed with Q1=RAW `(Ex)` dragons, Q2=Full scope + generic crafting prereq substitute + all missing SRD `*_mass` spells, Q3=RAW `align_weapon`, Q4=Keep ToM `augment_truefriend.json` & remove typo `augment_truefiend.json`)

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Primitive | Concrete Shape & File | Reuse Contract | Explicit Non-Goals | Final Verdict |
| --- | --- | --- | --- | --- |
| **Tier 2 `weapon_damage_size_step` StatModifier** | `DND35E_STAT_TARGET.WeaponDamageSizeStep = 'weapon_damage_size_step'` (`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`), added to `WEAPON_SCOPED_TARGET_STATS` (`dnd35e_equipped_item_dag.ts:62-67`), and resolved inside `parseEquippedItem` (`weapon_profile_parser.ts:302`) via existing `stepDamageDiceLadder` (`weapon_scaling.ts:72-101`). | Any weapon `item_overlay`, enhancement, feat, or buff can step a manufactured weapon's damage die ladder (e.g., *Shillelagh* `+2` steps: `1d6 → 1d8 → 2d6` club/quarterstaff, future *Lead Blades* `+1`, *Impact* `+1`). | Does not alter physical wield size / handedness penalties (those remain `weaponSize` / `size_step`). | **KEEP TIER 2** |
| **Tier 2 `crafting_prereq_substitute_max_level` StatModifier** *(Answering Q2b)* | `DND35E_STAT_TARGET.CraftingPrereqSubstituteMaxLevel = 'crafting_prereq_substitute_max_level'` resolved via `resolveTypedModifiers` in `providersSatisfyPrerequisite` (`item_construction.ts:73-91`) against semantic `effectTags`: `['crafting_prereq:spell' \| 'crafting_prereq:power' \| 'crafting_prereq:maneuver', 'item_kind:<kind>', ...spellSchoolOrTagMetadata]`. | More general than a spell-only flag! Any active spell (*Anvil of the Kami* ≤5th spell), feat, item, or class feature can substitute for **any** crafting prerequisite (spell, power, maneuver, or scoped school/item kind) up to `maxLevel` with zero new `.ts` code. | Does not bypass feat/XP/GP costs or deity requirements (`deityId` stays explicit). | **KEEP TIER 2 (Generalized beyond spell-only)** |
| **Tier 2 `DND35E_IMMUNITY_KEY.{Blindness,Deafness}`** | Add `Blindness: 'blindness'` & `Deafness: 'deafness'` (`protocol_keys.constants.ts:930-957`) + map `blinded: [Blindness]` & `deafened: [Deafness]` in `CONDITION_IMMUNITY_KEY_MAP` (`spell_cast_effects.ts:133-137`). | Any spell, template, race, or condition-applicator checking `CONDITION_IMMUNITY_KEY_MAP` automatically blocks `blinded` / `deafened` on immune actors (*Iron Body*, future Constructs/Oozes/Elementals). | Does not retroactively rewrite unrelated monster JSONs outside M249 scope. | **KEEP TIER 2** |
| **Tier 2 `targeting.maxTargetsScaling` Enforcement** | Read `spell.targeting?.maxTargetsScaling` via `evaluateSpellScalingRule` inside `enumerateSpellTargets` (`target_category_filter.ts:297-443`) using deterministic ordering: caster first (if eligible buff), then ascending distance to `targetPos`, tie-break by `EntityId`. | Automatically enforces `1 creature/level` caps across **all** `*_mass` buffs, `haste`, `slow`, and `feather_fall` in both execution and `predictSpellAoEVictims` preview! | Does not change single-target spells or area spells lacking `maxTargetsScaling`. | **WIRE EXISTING TIER 2 SCHEMA** |
| **Tier 2 `outgoing_miss_chance` StatModifier + `'blinking'` Wall Passage** | Add `DND35E_STAT_TARGET.OutgoingMissChance = 'outgoing_miss_chance'` in `protocol_keys.constants.ts`, resolve in `dag_resolver.ts` (capped `0–100%`), check inside `resolveAttackRoll` (`attack_roll.ts:132-154`), and allow `dndData.planarPhase === 'blinking'` in `canActorPassSolidObstacle` (`dnd35e_ruleset.ts:682`). | Unlocks strict RAW *Blink* (`non_visual_miss_chance: 50` incoming, `outgoing_miss_chance: 20` outgoing, solid wall passage via `'blinking'` + half damage from area attacks via existing `incomingDamageMultipliers`!). | Does not invent a bespoke `blink_ethereal_active` ruleKey. Does not alter `'ethereal'` phase rules. | **KEEP TIER 2** |
| **Tier 2 `align_weapon` Modal / Sub-Target Choice** | Use existing `effectUnits` `item_overlay` + `stat_bundle` toggle group (`toggleGroup: "align_weapon_alignment"` with `good`/`evil`/`lawful`/`chaotic` options granting `bypass:<align>` OR declarative `item_overlay` per stance). *(Simpler & cleaner: check `item_overlay` emitting `emitsTargetItemTag` from `subTarget` OR 4 conditional `item_overlay` units matching caster/requested alignment tag, defaulting to caster alignment or `good`!)* | Zero new Tier 1 UI modals! Weapons actually receive canonical `bypass:good` / `bypass:evil` / `bypass:lawful` / `bypass:chaotic` tags via `item_overlay`, bypassing matching DR X/good etc. | Does not hardcode spell ID `'align_weapon'`. | **REUSE EXISTING TIER 2 (`item_overlay` + `grantedTags`)** |
| **Tier 2 `halve_movement_speed` Sheet Parity** | Verify & wire `DND35E_RULE_KEY.HalveMovementSpeed` in `dag_resolver.ts` (alongside `action_budget_hydration.ts:200`) so `derivedMovementSpeedsFt.land` reflects half speed on character sheets and movement budgets alike. | Makes `iron_body.json` and `slow.json` display exact halved speeds (e.g., 20 ft dwarf → 10 ft; 40 ft barbarian → 20 ft) everywhere. | No Tier 1 change. | **REUSE & SYNC EXISTING TIER 2** |
| **Tier 2 `item_overlay` Overlay Modifier Projection** | Verify `weapon_profile_parser.ts` & `dnd35e_equipped_item_dag.ts` read `itemComp.itemOverlays[].statModifiers` (specifically `crit_threat_doubling`, `weapon_damage_size_step`, `enhancement` atk/dmg, and `grantedTags` `bypass:*`) so `keen_edge`, `magic_weapon`, `shillelagh`, and `align_weapon` affect **only** the targeted weapon! | Eliminates actor-wide leakage (off-hand/unarmed/ray receiving `magic_weapon`/`keen_edge`/`shillelagh` bonuses). | Does not alter permanent weapon definitions on disk. | **VERIFY & EXTEND EXISTING TIER 2** |
| **Tier 2 `corrupt_water` & `major_creation`** | `corrupt_water.json`: `spatial_field` (`field_corrupted_water` + hazard/poison exposure, sibling `befoul_water.json`). `major_creation.json`: Conjuration `(Creation)` using `create_food_and_water.json` pattern (declarative `stat_bundle` marker + `terrain_sculpt` / `fluid_spawn` utility tag). | Reuses existing spell units cleanly with zero bespoke item-crafting menu bloat. | Does not build a free-form arbitrary-item-spawner UI. | **REUSE EXISTING TIER 2** |

---

## 2. SPOC & Reuse Table (Step 1 Primitives & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Weapon damage-dice size stepping** | **Extend** `parseEquippedItem` (`weapon_profile_parser.ts:302`) reusing `stepDamageDiceLadder` (`weapon_scaling.ts:72`) + `WEAPON_SCOPED_TARGET_STATS` (`dnd35e_equipped_item_dag.ts:62`) | `shillelagh.json` (`item_overlay` `+2` `weapon_damage_size_step` scoped to `club`/`quarterstaff` tags) + future *Lead Blades*/*Impact* | Evicts dead `ruleKey: "shillelagh_2d6_damage"` |
| **Weapon crit threat doubling** | **Reuse** `crit_threat_doubling` + `threat_expansion` (`weapon_profile_parser.ts:318-343`) | `keen_edge.json` (`item_overlay` on piercing/slashing weapon) | Evicts dead target `"threat_range"` & dead `ruleKey: "keen_threat_doubled"` |
| **Crafting prerequisite substitution** | **Extend** `providersSatisfyPrerequisite` (`item_construction.ts:73-91`) | `anvil_of_the_kami.json` (`crafting_prereq_substitute_max_level: 5` conditioned on `crafting_prereq:spell`) | Evicts dead tag `"crafting:spell_substitute_5"` |
| **Blindness / Deafness immunity** | **Extend** `DND35E_IMMUNITY_KEY` (`protocol_keys.constants.ts:930`) + `CONDITION_IMMUNITY_KEY_MAP` (`spell_cast_effects.ts:133`) | `iron_body.json` (`immunities: ["blindness", "deafness", ...]`) | Unifies condition immunity enforcement |
| **Mass target count cap** | **Extend** `enumerateSpellTargets` (`target_category_filter.ts:297`) | `spell_cast_resolver.ts` (`casterLevel` param), `predictSpellAoEVictims`, all `*_mass` spells, `haste`, `slow`, `feather_fall` | Activates orphaned `targeting.maxTargetsScaling` schema field |
| **Outgoing miss chance & Blink wall passage** | **Extend** `dag_resolver.ts` + `attack_roll.ts` + `dnd35e_ruleset.ts:682` | `blink.json` (`non_visual_miss_chance: 50`, `outgoing_miss_chance: 20`, `planar_transit: blink`) | Evicts dead `concealment:50` tag & dead `blink_ethereal_active` ruleKey |
| **Halved & fixed movement speed** | **Reuse + Sync** `halve_movement_speed` (`dag_resolver.ts` + `action_budget_hydration.ts:200`) & `movement_speed_fixed:<mode>` (`dnd35e_dag_adapter.ts:1421`) | `iron_body.json`, `slow.json`, `gaseous_form.json`, `fly.json`, `armor_lock.json` | Evicts dead `fly_speed` ruleKey, land-speed boost bug on `fly.json`, flat `-20` on `armor_lock.json` |
| **Effect-bundle Damage Reduction** | **Reuse** `extractEffectBundleDamageReduction` (`spell_cast_effects.ts:221`) | `gaseous_form.json` (`DR 10/magic`), `iron_body.json` (`DR 15/adamantine`), `righteous_might.json` (`DR 3/6/9` by CL, `evil`/`good` bypass) | Evicts dead `dr:*` tags, dead `ruleKey: "damage_reduction": 3`, and `gaseous_form`'s silent `DR 10/-` bug |
| **Natural armor enhancement stacking** | **Reuse** `natural_armor_enhancement` compound group (`stacking_engine.ts:333`) | `righteous_might.json`, `armored_vermin.json` | Prevents illegal stacking with *Barkskin* / Amulet of NA |
| **Audit namespace recognition** | **Extend** `OPEN_DYNAMIC_TAG_PREFIXES` (`scripts/audit-content-parity/src_consumer_index.ts:46-141`) | Add `'settlement:'` (matches `CONSOLE_SETTLEMENT_TAG_PREFIX.MinCategory`) | Prevents false-positive `dead_tag_no_src_consumer` on `animate_city.json` & future settlement-gated spells |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| *Shillelagh* `2d6` club/quarterstaff | `if (spell.id === 'shillelagh') dice = '2d6'` | `item_overlay` with `targetItemFilter: 'weapon'`, `weapon_damage_size_step: 2` (`condition: { effectTagsAny: ['weapon:club', 'weapon:quarterstaff'] }`), `+1` enhancement | **Yes** |
| *Keen Edge* double threat | `if (hasTag('keen_edge_active')) crit--` | `item_overlay` emitting `crit_threat_doubling: 1` (`type: 'threat_expansion'`) | **Yes** |
| *Anvil of the Kami* ≤5th crafting prereq | `if (hasTag('crafting:spell_substitute_5')) return true` | `StatModifier { target: 'crafting_prereq_substitute_max_level', value: 5, condition: { effectTagsAny: ['crafting_prereq:spell'] } }` | **Yes** |
| *Righteous Might* DR 3/6/9 evil/good | Hardcoded CL switch in `spell_cast_effects.ts` | 3 conditional CL-gated `stat_bundle` units (`minCl`/`maxCl` or `casterSelfTags` alignment condition) with canonical `effectBundle.damageReduction` | **Yes** |
| *Blink* miss chance & wall passage | `if (spell.id === 'blink')` | `non_visual_miss_chance: 50`, `outgoing_miss_chance: 20`, `planar_transit: 'blink'`, `incomingDamageMultipliers` area `0.5` | **Yes** |
| *Align Weapon* choice | Hardcoded `"weapon:aligned"` tag | `item_overlay` emitting canonical `bypass:good\|evil\|lawful\|chaotic` based on `subTarget` / caster alignment condition | **Yes** |
| *Mass* ability & size buffs | Per-spell target counting | `targeting.maxTargetsScaling: { baseValue: 0, perCL: 1, clStepInterval: 1, startAboveCL: 0 }` inside `enumerateSpellTargets` | **Yes** |
| *Blindness* / *Deafness* immunity | `if (dndData.immunities.includes('blindness'))` scattered | `DND35E_IMMUNITY_KEY.{Blindness,Deafness}` inside canonical `CONDITION_IMMUNITY_KEY_MAP` | **Yes** |

---

## 4. Cascading Effects & Dependency Check

- **Downward dependency rule (`lint:arch`):** All new logic stays inside Tier 2 (`src/rulesets/dnd35e/`). Zero `combat → cartridge` cycles; `dag_resolver.ts` and `attack_roll.ts` stay pure math/data functions.
- **Save schema impact:** Zero new Tier 1 component fields or breaking save migrations! All new spell metadata serializes inside existing `ItemOverlayEntry.statModifiers` / `StatusEffectsComponent` / `DnD35EntityData.statModifiers`.
- **Registry & disk counts:**
  - **+6 handoff spells:** `water_breathing`, `corrupt_water`, `transmute_mud_to_rock`, `move_earth`, `wind_walk`, `major_creation`
  - **+6 missing SRD `*_mass` spells:** `bears_endurance_mass`, `eagles_splendor_mass`, `foxs_cunning_mass`, `owls_wisdom_mass`, `enlarge_person_mass`, `reduce_person_mass`
  - **−1 typo duplicate:** remove `augment_truefiend.json` (keeping ToM `augment_truefriend.json`, updated with `spellthief: 2` if `spellthief` class exists)
  - Net change: **+11 spell JSON files** (`1832 → 1843` in `audit_content_parity.test.ts` and `1822 → 1833` in `run-validator.ts`).
- **Existing tests to verify/update:**
  - `tests/ui/active_buffs_duration_ui.test.ts` (casts `magic_weapon` — verify whether actor holds a weapon & overlay displays properly)
  - `tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts`
  - `tests/scripts/audit_content_parity.test.ts` (updated total file count)
- **Campaign & SSOT sync:** `docs/SSOT_DND35E.md`, `docs/dnd35e/CONTENT_PARITY_REPORT.md`, `docs/dnd35e/content_parity_baseline.json`, primitive fingerprints (`primitives-console.jsonl`, `primitives-cartridge.jsonl`), `docs/MILESTONES.md`.

---

## 5. Implementation Waves (Parallel Subagent Execution Plan)

### Wave 1 — Tier 2 Primitives & SPOCs (Sequential / Lead Agent)
1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`**: Add `WeaponDamageSizeStep`, `CraftingPrereqSubstituteMaxLevel`, `OutgoingMissChance`, `DND35E_IMMUNITY_KEY.Blindness`, `DND35E_IMMUNITY_KEY.Deafness`.
2. **`src/rulesets/dnd35e/equipment/weapon_profile_parser.ts` + `src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts`**:
   - Add `'weapon_damage_size_step'` to `WEAPON_SCOPED_TARGET_STATS`.
   - Ensure `itemComp.itemOverlays[].statModifiers` and `itemOverlays[].grantedTags` feed into `parseEquippedItem` (`crit_threat_doubling`, `weapon_damage_size_step`, `enhancement` atk/dmg, `bypass:*` tags).
   - Resolve `weapon_damage_size_step` via `stepDamageDiceLadder`.
3. **`src/rulesets/dnd35e/equipment/item_construction.ts`**:
   - Add `crafting_prereq_substitute_max_level` check inside `providersSatisfyPrerequisite`, projecting `effectTags` (`crafting_prereq:<kind>`, `item_kind:<kind>`, spell school/tags if available).
4. **`src/rulesets/dnd35e/magic/spell_cast_effects.ts`**:
   - Map `blinded` and `deafened` in `CONDITION_IMMUNITY_KEY_MAP`.
   - Support conditional `weapon` overlay matching via `item_overlay` (check `targetItemFilter` + `statModifiers` scoping).
   - Allow `item_overlay` `grantedTags` to carry `bypass:<align>` tags cleanly.
5. **`src/rulesets/dnd35e/magic/target_category_filter.ts` + `src/rulesets/dnd35e/magic/spell_cast_resolver.ts`**:
   - Wire `targeting.maxTargetsScaling` inside `enumerateSpellTargets` (accept optional `casterLevel` parameter; deterministic caster-first + ascending distance + `EntityId` tie-break).
6. **`src/rulesets/dnd35e/modifiers/dag_resolver.ts` + `src/rulesets/dnd35e/combat/attack_roll.ts` + `src/rulesets/dnd35e/combat/combat_exchange_phases.ts` / `combat_exchange_roll_phase.ts` / `dnd35e_ranged_adapter.ts` + `src/rulesets/dnd35e/dnd35e_ruleset.ts`**:
   - Resolve `outgoing_miss_chance` in `dag_resolver.ts` (`outgoingMissChancePercent`) and check in `resolveAttackRoll` (melee & ranged).
   - Sync `halve_movement_speed` into `dag_resolver.ts` `derivedMovementSpeedsFt.land` (when passed via `dag_adapter.ts`).
   - Support `dndData.planarPhase === 'blinking'` in `canActorPassSolidObstacle` (`dnd35e_ruleset.ts:682`).
7. **`scripts/audit-content-parity/src_consumer_index.ts`**: Add `'settlement:'` to `OPEN_DYNAMIC_TAG_PREFIXES`.

### Wave 2 — Disjoint Parallel Subagents (JSON & Content)
- **Subagent A (13 Automated Parity Flagged Spells):** Fix `air_breathing`, `animate_city`, `anvil_of_the_kami` (also set `"duration": "24 hours"` so buff persists during crafting), `aspect_of_the_deity`, `battletide`, `blade_tempest_invocation`, `blink` (incoming 50%, outgoing 20%, area 0.5x, `planar_transit`), `gaseous_form` (`DR 10/magic`, `movement_speed_fixed:fly: 10`, `sneak_attack` immunity, `verbal: false`, `divineFocus: true`), `haste` (drop dead tag + add `maxTargetsScaling`), `iron_body` (`DR 15/adamantine`, `halve_movement_speed`, full SRD immunities `blindness`, `deafness`, `electricity`, `ability_damage`, `drowning`, `stunning`, `fatigue`, `exhaustion`, drop dead tag), `keen_edge` (`item_overlay` + `crit_threat_doubling`), `mage_hand` (drop dead ruleKey), `shillelagh` (`item_overlay` + `+1` + `weapon_damage_size_step: 2` scoped to `club`/`quarterstaff`).
- **Subagent B (Hidden RAW Fixes on Existing Transmutation Spells + Duplicate Removal):** Fix `righteous_might` (move to `effectUnits`, `natural_armor_enhancement`, CL-scaled DR 3/6/9 evil/good, `strength: 5` domain), `fly` (`movement_speed_fixed:fly: 60`, remove land `speed: 60`, `focus: true`), `levitate` (real vertical-lift `stat_bundle` + `trait:levitation`), `slow` (`halve_movement_speed` + `maxTargetsScaling`), `magic_weapon` (`item_overlay` +1), `align_weapon` & `align_weapon_mass` (RAW alignment choice → `bypass:<align>`), `spell_resistance` (`school: "abjuration"`, `magic: 5`/`protection: 5` domains), `command_plants` (`perCL: 14400` + `type:plant`), `control_plants` (`type:plant`), `armored_vermin` (`natural_armor_enhancement` + `type:vermin`), `adrenaline_surge` (`origin:summoned`), `algid_enhancement` (`subtype:cold` + caps), `armor_lock` (`speed` fix / fixed cap), `baleful_polymorph` (`permanent` + secondary Will save unit), `disintegrate` (`targeting.mode: "ray"`), `bloodlust` (reconcile `level: 4`), `air_walk` (`air: 4` domain), `bulls_strength_mass` / `cats_grace_mass` / `animalistic_power_mass` / `burrow_mass` / `feather_fall` (`maxTargetsScaling` + consistent `aoeShape`/`targetRole`), `augment_truefriend.json` (ToM classes, check `spellthief`), **delete** `augment_truefiend.json` + remove from `system_content_spell_ids_a_to_b.ts`.
- **Subagent C (6 Handoff Spells + 6 Missing SRD `*_mass` Spells + Target Wiring):**
  - Author **6 handoffs:** `water_breathing`, `corrupt_water`, `transmute_mud_to_rock`, `move_earth`, `wind_walk`, `major_creation`.
  - Author **6 missing SRD `*_mass` spells:** `bears_endurance_mass`, `eagles_splendor_mass`, `foxs_cunning_mass`, `owls_wisdom_mass`, `enlarge_person_mass`, `reduce_person_mass`.
  - Register all 12 new IDs in `system_content_spell_ids_{a_to_b,c_to_h,i_to_z}.ts`.
  - Wire `domains/water.json` slot `"3"` → `"water_breathing"`, `races/dragon_black.json` tier `"6"` → `corrupt_water`, `races/dragon_copper.json` tier `"8"` → `transmute_mud_to_rock` & tier `"12"` → `move_earth`, `races/djinni.json` tier `"7"` → `wind_walk` & `major_creation` (CL 20 fixed, 1/day). Keep Black/Green/Bronze/Gold dragons SRD-verbatim on `(Ex)` *Water Breathing*.

### Wave 3 — Audit, Live-Pipeline Tests & Full Verification
- Create `tests/dnd35e/m249_transmutation_parity.test.ts` testing through **live gameplay pipelines**:
  1. `shillelagh` (club `1d6 → 2d6` + `+1` atk/dmg, NOT applied to unarmed/longsword), `keen_edge` (crit threat doubled on targeted weapon only), `magic_weapon` (overlay on targeted weapon only).
  2. `gaseous_form` (`DR 10/magic` bypassed by magic weapon, NOT by mundane weapon; fly 10 ft; immune poison/sneak_attack) & `iron_body` (`DR 15/adamantine`, halved speed, immune blindness/deafness/electricity/stunning/ability_damage).
  3. `righteous_might` (size +1, +4 Str, +2 Con, `natural_armor_enhancement` does NOT stack with *Barkskin*, CL-scaled DR 3/6/9 evil/good).
  4. `fly` (fly speed 60 ft, land speed **unchanged**), `slow` (halved speed + single action), `blink` (50% incoming miss chance, 20% outgoing miss chance, passes solid wall via `'blinking'`).
  5. `anvil_of_the_kami` (substitutes for a ≤5th-level spell prerequisite inside real `executeItemConstruction`, rejects 6th-level!).
  6. `maxTargetsScaling` enforcement (`bulls_strength_mass` / `haste` / `slow` caps targets at CL), `align_weapon` (`bypass:good` bypasses `DR/good`), `spell_resistance` (`school: abjuration`), `disintegrate` (`ray` tag).
  7. All 6 handoff spells + 6 new `*_mass` spells + domain/dragon/djinni swaps + `augment_truefiend` removed + save/load round-trip + **0 remaining M249 findings** in `scanDnD35eRuleset`.
- Sync SSOT (`map-codebase.ts`), parity baseline (`audit-content-parity.ts --update-baseline`), primitive fingerprints, `docs/MILESTONES.md`, and run `.\verify.bat` (all 8 stages).

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **`item_overlay` + `weapon_profile_parser.ts` interaction for non-equipped vs. equipped weapons:** When casting `magic_weapon`/`keen_edge`/`shillelagh` on an ally who holds a club in hand, `parseEquippedItem` must read `itemComp.itemOverlays` directly on that specific `ItemEntityId` (not merge into actor-wide `dndData.statModifiers`), ensuring dual-wielding only buffs the targeted weapon!
2. **`anvil_of_the_kami` casting/duration vs `executeItemConstruction`:** In `anvil_of_the_kami.json`, `"duration": "instantaneous"` would expire immediately before `executeItemConstruction` checks the crafter's live DAG. Setting `"duration": "24 hours"` makes the spell's `crafting_prereq_substitute_max_level: 5` persist cleanly across crafting checks.
3. **`righteous_might` DR scaling vs. `extractEffectBundleDamageReduction`:** Because `extractEffectBundleDamageReduction` takes a static `amount` per `effectBundle`, authoring 3 `stat_bundle` units gated by `minCasterLevel` / `maxCasterLevel` (wait — verify if `DnD35SpellEffectUnit` supports `minCl`/`maxCl` or if we need `damageReductionScaling`!) — **check before coding**: if `SpellEffectUnitBaseSchema` lacks `minCl`/`maxCl`, add optional `minCasterLevel?`/`maxCasterLevel?` OR `amountScaling` on `effectBundle.damageReduction` (a tiny 3-line extension to `extractEffectBundleDamageReduction` using existing `evaluateSpellScalingRule`!).
4. **`align_weapon` + `item_overlay` alignment choice without new UI:** Check `spell_cast_effects.ts` to verify how `item_overlay` receives `subTarget` or caster alignment tags so `good`/`evil`/`lawful`/`chaotic` maps deterministically (defaulting to matching caster's non-neutral alignment, else `good`) and emits `bypass:<align>`.
5. **`augment_truefriend.json` ToM `spellthief` check:** Verify whether `spellthief` exists in `public/data/rulesets/dnd35e/classes/` before adding `"spellthief": 2` to `augment_truefriend.json` (avoiding a broken class-ID reference in validator Stage 8).
