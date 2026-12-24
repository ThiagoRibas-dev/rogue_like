# Milestone 236 — Phase 2 Implementation Plan: Foundation Taxonomy, Domains, Deities & Ruleset Tables

> **Status:** Completed & Audited (`AGENTS.md` §1 Phase 4 Verified)
> **Based on Confirmed Research:** `docs/research_notes.md` (Q1–Q4 confirmed)
> **Scope:** Task 236.1 (`creature_types/`, `subtypes/`, `templates/`) + Task 236.2 (`domains/`, `deities/`, 8 top-level tables) + minimal reusable Tier 2 SPOC extensions (incl. `resolveEffectiveDomainLevel`, `magic_item_activation.ts`) + parity report regeneration + live-pipeline integration tests.

---

## 1. Re-Evaluated Generalizations Against Concrete Design

| Primitive / Extension | Concrete Code Shape | Reuse Contract | Explicit Non-Goals | Still Right? |
| --- | --- | --- | --- | --- |
| `melee_touch_hp_threshold_death` (`DnD35PoolActionDescriptorSchema`) | Discriminated union branch in `effect_system.types.ts` + handler in `pool_ability_resolver.ts` (melee touch attack vs touch AC, rolls `<dicePerLevel>` per scaling level, kills target if `rollTotal >= targetHp`, respects `DND35E_IMMUNITY_KEY.DeathEffects` & `targetCondition`) | Any touch-delivered HP-threshold death ability (Death domain, future monster/prestige slay touches) authored purely in JSON. | Does not implement general spell-damage rays or instant-death saving throws (those already belong to `ranged_touch_ray` and `spell_cast_units.ts`). | **Yes** |
| `cast_sla_spell` (`DnD35PoolActionDescriptorSchema`) | Discriminated union branch `{ kind: 'cast_sla_spell', spellId: string, casterLevelSource: 'class_level' \| 'total_hd' \| 'fixed', fixedCasterLevel?: number, classId?: string }` delegating to `executeDnD35eSpellCast(..., { isSpellLikeAbility: true, bypassSlotSpend: true })` | Any domain/feature/item resource pool that casts an existing spell JSON as an SLA (`domains/animal.json` → `speak_with_animals`, plus future domain/class SLA pools). | Does not replace `slaUnlocksByHd` / `slaUnlocksByTier` (which mint standalone `sla:<spellId>` pools); strictly backs an already-declared `ResourcePoolDescriptor`. | **Yes** |
| `DnD35SmiteProfileSchema.fixedAttackBonus` + Domain/Template Smite scanning | Optional `fixedAttackBonus: z.number().int().optional()` on `DnD35SmiteProfileSchema`; extend `collectActiveSmiteProfiles` in `combat_acf_riders.ts` to also scan `domains[].grantedPowerBundle` and `templates[].specialQualityBundles` | Unified Smite pipeline for Classes, Feats, Domains (`destruction.json`: `+4` attack / `+cleric level` damage), AND Templates (`half_celestial.json`, `half_fiend.json`, `celestial.json`, `fiendish.json`). | Does not create a separate domain-smite combat branch or alter Paladin Smite Evil math (`fixedAttackBonus` omitted → existing `attackAbility` math). | **Yes** |
| `DND35E_RULE_KEY.AutoSucceedMoveSilently` (`'auto_succeed_move_silently'`) | Constant in `protocol_keys.constants.ts` + short-circuit check in `stealth_resolver.ts` (`evaluateStealthDetection` skips auditory Listen detection and `computeStealthCheckRoll` returns `AUTO_SUCCEED_STEALTH_TOTAL` for `'move_silently'`) | Any subtype (`incorporeal`), item, spell, or template granting completely silent movement. | Does not auto-succeed `Hide` checks or bypass Tremorsense/Blindsight/Scent (SRD Incorporeal is still visible and has no footsteps, so Listen fails while Spot still works). | **Yes** |
| `DND35E_RULE_KEY.MagicItemEffectiveCasterClass` (`'magic_item_effective_caster_class'`) | Constant in `protocol_keys.constants.ts` + pure actor-aware helper `resolveActorMagicItemActivation(state, actorId, spellId, activationType, options)` in `equipment/weapon_scaling.ts` reading `RuleOverride` value `{ classId: string, sourceClassId?: string, levelDivisor?: number, minLevel?: number }` | Any domain (`magic.json`: Wizard at `floor(clericLevel / 2)`, min 1), prestige class, or feat granting effective caster-class spell-trigger / spell-completion equivalence. | Does not alter spell slots or learned spells; strictly applies to `spell_trigger` and `spell_completion` activation checks. | **Yes** |
| Canonical `DND35E_IMMUNITY_KEY` alignment | Add `Nonlethal: 'nonlethal'`, `Polymorph: 'polymorph'`, `GazeAttacks: 'gaze_attacks'`, `VisualIllusions: 'visual_illusions'` to `DND35E_IMMUNITY_KEY` (and sync `CANONICAL_IMMUNITY_TOKENS` automatically via `Object.values(DND35E_IMMUNITY_KEY)`), plus fix `"stun"` → `"stunning"` across all 5 creature types | Single canonical immunity vocabulary shared by runtime resolvers, `run-validator.ts`, and `audit-content-parity.ts`. | Never keep legacy aliases (`"stun"`, `"nonlethal_damage"`) in JSON. | **Yes** |

---

## 2. SPOC & Reuse Table (Step 1 SPOC First)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Canonical immunity & rule keys | **Extend** `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` (`DND35E_IMMUNITY_KEY`, `DND35E_RULE_KEY`) | `spell_cast_units.ts`, `stealth_resolver.ts`, `weapon_scaling.ts`, `scripts/audit-content-parity/src_consumer_index.ts`, all Tier 3 JSONs | Prevents `"stun"` vs `"stunning"` and `"nonlethal_damage"` vs `"nonlethal"` drift. |
| Active Smite profile discovery & math | **Extend** `src/rulesets/dnd35e/combat/combat_acf_riders.ts` (`collectActiveSmiteProfiles`, `resolveSmiteAndChargeContext`) | `combat_exchange_roll_phase.ts`, `combat_exchange_damage_phase.ts`, `pool_ability_resolver.ts` (`arm_smite`) | Eliminates parallel domain/template smite pipelines. |
| Pool ability resolution | **Extend** `src/rulesets/dnd35e/combat/pool_ability_resolver.ts` (`melee_touch_hp_threshold_death`, `cast_sla_spell`) + **Reuse** `status_buff` & `arm_smite` | `ability_handlers_tactical.ts` (all player/AI pool activations) | Eliminates hollow domain pools and prevents ad-hoc domain switch statements. |
| Stealth & Move Silently opposed Listen check | **Extend** `src/rulesets/dnd35e/spatial/stealth_resolver.ts` (`hasAutoSucceedMoveSilently`, `computeStealthCheckRoll`, `evaluateStealthDetection`) | `toggleActorStealth`, `evaluateStealthDetection` | Prevents scattered `subtype:incorporeal` checks in stealth/AI perception. |
| Magic item (`spell_trigger`/`spell_completion`) activation | **Create** `src/rulesets/dnd35e/equipment/magic_item_activation.ts` (`resolveActorMagicItemActivation` delegating to `resolveMagicItemActivation` in `weapon_scaling.ts`) & wire into `resolveDnD35eSpellItemEffect` | Scroll/wand/staff activation & effective CL checks | Prevents hardcoding `domain:magic` in item or spell resolvers and preserves acyclic layering. |
| Weapon DR bypass & natural magic weapons | **Reuse** `src/rulesets/dnd35e/combat/attack_routine.ts` (`weapon_bypass:*`, `natural_limb_magic:all`) | `subtypes/{good,evil,lawful,chaotic}.json`, `templates/lich.json` | Replaces dead `"weapons_*_aligned"` strings with live engine protocol tags. |
| Template SLA & HD-scaling resolution | **Reuse** `src/rulesets/dnd35e/templates.ts` & `src/rulesets/dnd35e/magic/sla_scaling.ts` | `templates/{half_celestial,half_fiend,lich}.json` | Reuses existing `hdScalingByHd`, `slaUnlocksByHd`, `hitDieOverride`, `specialQualityBundles`. |
| Subtype JSON registry loading | **Extend** `src/rulesets/dnd35e/system_content_files.ts` (`SUBTYPE_IDS`) | `loader.ts`, `dnd35e_validator.ts`, `dnd35e_dag_adapter.ts` | Closes missing `native` and `psionic` subtype definitions. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Death Touch (1d6/level touch, kill if ≥ target HP) | `if (poolId === 'domain_death_touch')` | `poolAction: { kind: 'melee_touch_hp_threshold_death', dicePerLevel: '1d6', levelSource: 'class_level', classId: 'cleric', isDeathEffect: true }` | **Yes** |
| Destruction Smite (+4 attack, +cleric level damage) | Hardcoded `+4` if `smiteId === 'destruction_smite'` | `poolAction: { kind: 'arm_smite', smiteProfile: { smiteId: 'domain_destruction_smite', fixedAttackBonus: 4, damageScalingSource: 'class_level', damageScalingId: 'cleric', ... } }` | **Yes** |
| Feat of Strength (+cleric level enhancement to STR, 1 round) | Custom strength domain handler | Existing `poolAction: { kind: 'status_buff', statusId: 'domain_feat_of_strength_active', durationRounds: 1, modifiers: [{ id: '...', target: 'str', value: 0, valueFormula: { kind: 'class_level', classId: 'cleric', min: 1 }, type: 'enhancement' }] }` | **Yes** |
| Travel Freedom of Movement (1 round/level/day) | Hardcoded travel domain check | `resourcePool: { poolId: 'domain_freedom_of_movement', maxBase: 0, perClassLevel: 1, actionCost: 'free', poolAction: { kind: 'status_buff', statusId: 'domain_freedom_of_movement_active', durationRounds: 1, grantedTags: ['trait:freedom_of_movement', 'freedom_of_movement_active'], ruleOverrides: [{ id: 'travel_fom_escape', ruleKey: 'auto_escape_grapple_and_pins', value: true, priority: 10 }] } }` | **Yes** |
| Animal Speak with Animals (1/day SLA) | Bespoke animal domain cast path | `poolAction: { kind: 'cast_sla_spell', spellId: 'speak_with_animals', casterLevelSource: 'class_level', classId: 'cleric' }` | **Yes** |
| Magic Domain wizard scroll/wand use (½ cleric level, min 1) | `if (hasTag('domain:magic'))` in item resolver | `ruleOverrides: [{ id: 'magic_domain_item_cl', ruleKey: 'magic_item_effective_caster_class', value: { classId: 'wizard', sourceClassId: 'cleric', levelDivisor: 2, minLevel: 1 }, priority: 10 }]` | **Yes** |
| Incorporeal silent movement | `if (hasTag('subtype:incorporeal'))` in stealth | `ruleOverrides: [{ id: 'incorporeal_move_silently', ruleKey: 'auto_succeed_move_silently', value: true, priority: 10 }]` | **Yes** |
| Alignment subtypes DR bypass (`good`/`evil`/`lawful`/`chaotic`) | `if (hasSubtype('good'))` in attack routine | `grantedTags: ['subtype:good', 'weapon_bypass:good']` (already read by `attack_routine.ts:446,598`) | **Yes** |

- **Schema hygiene check:** Zero uncached Zod `.parse()` in hot loops; zero alias fields added; `exactOptionalPropertyTypes` respected across all new interfaces and helpers.

---

## 4. Detailed Step-by-Step Implementation Plan

### Step 1 — Canonical Protocol Keys, Schemas & Tier 2 SPOC Extensions

1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`**
   - Add to `DND35E_RULE_KEY`:
     - `AutoSucceedMoveSilently: 'auto_succeed_move_silently'`
     - `MagicItemEffectiveCasterClass: 'magic_item_effective_caster_class'`
     - `AutoEscapeGrappleAndPins: 'auto_escape_grapple_and_pins'` (already declared in `spells/freedom_of_movement.json` and now also used by `domains/travel.json`!)
   - Add to `DND35E_IMMUNITY_KEY`:
     - `Nonlethal: 'nonlethal'`
     - `Polymorph: 'polymorph'`
     - `GazeAttacks: 'gaze_attacks'`
     - `VisualIllusions: 'visual_illusions'`
   - Add `Native: 'subtype:native'`, `Augmented: 'subtype:augmented'` to `DND35E_SUBTYPE_TAG`.

2. **`src/rulesets/dnd35e/types/system/effect_system.types.ts`**
   - Extend `DnD35SmiteProfileSchema` with:
     ```ts
     fixedAttackBonus: z.number().int().optional(),
     ```
   - Add two discriminated union members to `DnD35PoolActionDescriptorSchema`:
     ```ts
     z.object({
       kind: z.literal('melee_touch_hp_threshold_death'),
       rangeFt: z.number().int().positive().default(5),
       dicePerLevel: z.string().default('1d6'),
       levelSource: z.enum(['class_level', 'character_level', 'total_hd']).default('class_level'),
       classId: z.string().optional(),
       isDeathEffect: z.boolean().default(true),
       targetCondition: DnD35ModifierTagConditionSchema.optional()
     }),
     z.object({
       kind: z.literal('cast_sla_spell'),
       spellId: z.string(),
       casterLevelSource: z.enum(['class_level', 'total_hd', 'fixed']).default('class_level'),
       classId: z.string().optional(),
       fixedCasterLevel: z.number().int().positive().optional(),
       scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('wis')
     })
     ```
   - Check `DnD35RuleOverrideEntrySchema`: verify whether `value` already accepts `z.record(z.string(), z.unknown())` or typed object (if `value` is currently `z.union([z.boolean(), z.number(), z.string()])`, extend it cleanly with a typed `z.object({ classId: z.string(), sourceClassId: z.string().optional(), levelDivisor: z.number().positive().optional(), minLevel: z.number().int().positive().optional() })` so we never use `z.record(z.string(), z.unknown())` per Rule §5!).

3. **`src/rulesets/dnd35e/combat/combat_acf_riders.ts`**
   - In `collectActiveSmiteProfiles`: also scan:
     - `attackerData.selectedDomains` → `sysContent.domains?.[domId]?.grantedPowerBundle` (`smiteProfile` and `resourcePool?.poolAction.kind === 'arm_smite'`)
     - `attackerData.appliedTemplates` → `sysContent.templates?.[tplId]?.specialQualityBundles` (`smiteProfile` and `resourcePool?.poolAction.kind === 'arm_smite'`)
   - In `resolveSmiteAndChargeContext`: compute `smiteAttackBonus` as:
     ```ts
     const smiteAttackBonus =
       activeProfile.fixedAttackBonus !== undefined
         ? activeProfile.fixedAttackBonus
         : Math.max(0, abMod);
     ```
   - Also check `src/rulesets/dnd35e/progression/ledger_resource_pools.ts`: verify that resource pools declared inside `template.specialQualityBundles` are hydrated onto `ResourcePoolComponent` and discovered by `findActorResourcePoolDescriptor` (so `half_celestial` / `half_fiend` Smite pools activate cleanly!).

4. **`src/rulesets/dnd35e/combat/pool_ability_resolver.ts`**
   - Handle `case 'melee_touch_hp_threshold_death'`:
     - Validate target within `rangeFt` (default 5 ft melee touch), hostile/harmable via `canAttackHarmTarget`.
     - Check `targetCondition` and `isDeathEffect && targetImmunities.includes(DND35E_IMMUNITY_KEY.DeathEffects)` → immune message, consume action & charge.
     - Resolve melee touch attack roll (`resolveAttackRoll` vs target touch AC, using actor melee touch bonus = BAB + Str mod + size mod).
     - On hit: compute scaling level (`class_level` / `total_hd` / `character_level`, min 1), roll `<level>d6` (via `evaluateDiceExpression`), compare total against target's current HP (`fighter.hp`). If `rollTotal >= fighter.hp`, deal lethal damage sufficient to slay (routing through `processDnD35eDamage` / death pipeline so death hooks & loot fire cleanly) and emit combat log; otherwise emit *"resisted the death touch (rolled X vs Y HP)"*.
   - Handle `case 'cast_sla_spell'`:
     - Compute `casterLevel` from `class_level` (matching `action.classId ?? owningClassId`), `total_hd`, or `fixedCasterLevel`, min 1.
     - Delegate to `executeDnD35eSpellCast(state, actorId, targetPos, { classId: action.classId ?? owningClassId ?? 'cleric', spellId: action.spellId, isSpellLikeAbility: true, bypassSlotSpend: true, casterLevelOverride: casterLevel, targetEntityId: options?.targetEntityId })` (verified zero circular dependency since `pool_ability_resolver.ts` is only imported by `cartridge/ability_handlers_tactical.ts`!).
   - Also ensure `findActorResourcePoolDescriptor` / `status_buff` cleanly supports `domain_freedom_of_movement` (1 round, `actionCost: 'free'`).

5. **`src/rulesets/dnd35e/spatial/stealth_resolver.ts`**
   - Add named constant `AUTO_SUCCEED_STEALTH_TOTAL = 999` and helper:
     ```ts
     function hasAutoSucceedMoveSilently(dag: ReturnType<typeof evaluateDnD35eEntityDAG>): boolean {
       return (dag?.ruleOverrides ?? []).some(
         (r) => r.ruleKey === DND35E_RULE_KEY.AutoSucceedMoveSilently && r.value === true
       );
     }
     ```
   - In `computeStealthCheckRoll`: when `skillId === 'move_silently'` and `hasAutoSucceedMoveSilently(dag)` is `true`, return `AUTO_SUCCEED_STEALTH_TOTAL` (skipping d20 roll and water/fast-stealth noise penalties).
   - In `evaluateStealthDetection`: when `hasAutoSucceedMoveSilently(actorDag)` is `true`, skip the auditory Listen block (`lines 491–514`) entirely so even an epic-level Listen check can never hear a silent/incorporeal creature!
   - In `toggleActorStealth`: format message cleanly (`Move Silently auto-succeed` when silent).

6. **`src/rulesets/dnd35e/equipment/weapon_scaling.ts`**
   - Add exported SPOC helper `resolveActorMagicItemActivation(state, actorId, spellId, activationType, options)` that:
     - Evaluates actor's `DnD35eEntityDAG`.
     - Checks actor's actual `spellbooksByClass` for `spellId` on their class list (`spell.levelByClass[classId] !== undefined`) and tracks max matching CL.
     - Scans `dag.ruleOverrides` for `DND35E_RULE_KEY.MagicItemEffectiveCasterClass`: if the override grants an effective `classId` (e.g., `'wizard'`) where `spell.levelByClass[effectiveClassId] !== undefined`, computes `effectiveCl = Math.max(minLevel, Math.floor(sourceClassLevel / levelDivisor))` and marks `userHasSpellOnList = true` with `casterLevel = Math.max(bestCl, effectiveCl)`!
     - Delegates directly to existing `resolveMagicItemActivation(activationType, userHasSpellOnList, { ... })`.
   - Also check `src/rulesets/dnd35e/magic/spell_cast_resolver.ts` (`resolveDnD35eSpellItemEffect`) to ensure no duplicate logic exists and check whether `dnd35e_validator.ts` or `protocol_tag_validator.ts` needs any sync.

7. **`src/rulesets/dnd35e/system_content_files.ts`**
   - Add `'native'` and `'psionic'` to `SUBTYPE_IDS` (alphabetical order).

---

### Step 2 — Task 236.1 JSON Fixes: `creature_types/`, `subtypes/`, `templates/`

1. **`public/data/rulesets/dnd35e/creature_types/` (5 files):**
   - `undead.json`: replace `"stun"` → `"stunning"`, `"nonlethal_damage"` → `"nonlethal"`, add `"mind_affecting"`, `"fatigue"`, `"exhaustion"`.
   - `construct.json`: replace `"stun"` → `"stunning"`, add `"fatigue"`, `"exhaustion"`, `"nonlethal"`, `"ability_drain"`, `"energy_drain"`.
   - `ooze.json`: replace `"stun"` → `"stunning"`, add `"mind_affecting"`, `"polymorph"`, add `"trait:sightless"` to `grantedTags` (keeping `"gaze_attacks"`, `"visual_illusions"` now backed by `DND35E_IMMUNITY_KEY`).
   - `plant.json`: replace `"stun"` → `"stunning"`, add `"polymorph"`.
   - `elemental.json`: replace `"stun"` → `"stunning"`.

2. **`public/data/rulesets/dnd35e/subtypes/` (6 updated + 2 new):**
   - **New `native.json`:** SRD Native subtype (`subtype:native`, Outsider native to Material Plane — eats/sleeps/breathes, can be raised/resurrected).
   - **New `psionic.json`:** XPH Psionic subtype (`subtype:psionic`, `trait:naturally_psionic`).
   - **`incorporeal.json`:** remove non-canonical `"nonmagical_attacks"` from `immunities` (already enforced by `subtype:incorporeal` in `combat_exchange_roll_phase.ts:118`); keep `ruleOverrides: [{ id: "incorporeal_move_silently", ruleKey: "auto_succeed_move_silently", value: true, priority: 10 }]` (now wired!).
   - **`aquatic.json`:** replace `"amphibious_or_water_breathing"` with canonical `"trait:water_breathing"`.
   - **`good.json`, `evil.json`, `lawful.json`, `chaotic.json`:** replace dead `"weapons_*_aligned"` with canonical `"weapon_bypass:good"` / `"weapon_bypass:evil"` / `"weapon_bypass:lawful"` / `"weapon_bypass:chaotic"`.

3. **`public/data/rulesets/dnd35e/templates/` (7 files):**
   - **`lich.json` (Confirmed Q3 — Pure 3.5e SRD MM p. 166):**
     - Remove `spellResistanceBonus: 15`.
     - Normalize `addSubtypes: ["augmented"]`.
     - Add `hitDieOverride: 12`, `crAdjustment: 2`.
     - Add `"polymorph"` to `immunities` (`["cold", "electricity", "polymorph"]`).
     - Add `"natural_limb_magic:all"` to `grantedTags`.
     - Add `specialQualityBundles` with `+4` `turn_resistance` (`untyped`) and `+8` `racial` skill bonuses on `skill:hide`, `skill:listen`, `skill:move_silently`, `skill:search`, `skill:sense_motive`, `skill:spot`.
   - **`ghost.json` & `vampire.json`:** normalize `addSubtypes`: `"augmented_humanoid"` → `"augmented"`.
   - **`zombie.json`:** replace bare `"single_actions_only"` in `grantedTags` with canonical `"trait:single_actions_only"`.
   - **`wyrm_of_war.json`:** remove dead `"archetype:wyrm_of_war"` from `grantedTags` (all mechanical fields `bonusFeatPerNHitDice`, proficiencies, etc. remain intact).
   - **`half_celestial.json` (Confirmed Q4):**
     - Add `hdScalingByHd` (`"1"` → DR 5/magic, `"12"` → DR 10/magic).
     - Add `slaUnlocksByHd` for all **11 existing** SRD spells:
       - `1`: `protection_from_evil` (3/day), `bless` (1/day)
       - `3`: `aid` (1/day)
       - `5`: `cure_serious_wounds` (1/day), `neutralize_poison` (1/day)
       - `7`: `holy_smite` (1/day), `remove_disease` (1/day)
       - `9`: `dispel_evil` (1/day)
       - `11`: `holy_word` (1/day)
       - `13`: `holy_aura` (3/day)
       - `19`: `resurrection` (1/day)
     - Add `specialQualityBundles` granting declarative **Smite Evil 1/day** (`arm_smite`, `targetCondition: { targetTagsAll: ['alignment:evil'] }`, `damageScalingSource: 'total_hd'`, `damageMaxCap: 20`, `fixedAttackBonus: 0` — per SRD Half-Celestial Smite Evil adds no attack bonus, `+HD` damage max `+20`!).
   - **`half_fiend.json` (Confirmed Q4):**
     - Add `hdScalingByHd` (`"1"` → DR 5/magic, `"12"` → DR 10/magic).
     - Add `slaUnlocksByHd` for all **7 existing** SRD spells:
       - `1`: `darkness` (3/day)
       - `3`: `desecrate` (1/day)
       - `7`: `poison` (3/day)
       - `9`: `contagion` (1/day)
       - `11`: `blasphemy` (1/day)
       - `15`: `horrid_wilting` (1/day)
       - `19`: `destruction` (1/day)
     - Add `specialQualityBundles` granting declarative **Smite Good 1/day** (`arm_smite`, `targetCondition: { targetTagsAll: ['alignment:good'] }`, `damageScalingSource: 'total_hd'`, `damageMaxCap: 20`, `fixedAttackBonus: 0` — per SRD Half-Fiend Smite Good!).

---

### Step 3 — Task 236.2 JSON Fixes: `domains/` (6 files) & `deities/` (18 files)

1. **`public/data/rulesets/dnd35e/domains/` (6 files):**
   - **`death.json`:** wire `poolAction: { kind: 'melee_touch_hp_threshold_death', rangeFt: 5, dicePerLevel: '1d6', levelSource: 'class_level', classId: 'cleric', isDeathEffect: true }` on both `grantedPowerBundle.resourcePool` and top-level `resourcePool`.
   - **`destruction.json`:** wire `poolAction: { kind: 'arm_smite', smiteProfile: { smiteId: 'domain_destruction_smite', name: 'Destruction Smite', armedStatusId: 'domain_destruction_smite_armed', poolId: 'domain_destruction_smite', actionCost: 'free', fixedAttackBonus: 4, damageScalingSource: 'class_level', damageScalingId: 'cleric' } }`.
   - **`strength.json`:** wire `actionCost: 'free'` + `poolAction: { kind: 'status_buff', statusId: 'domain_feat_of_strength_active', durationRounds: 1, targetMode: 'self', modifiers: [{ id: 'domain_feat_of_strength_str', target: 'str', value: 0, valueFormula: { kind: 'class_level', classId: 'cleric', min: 1 }, type: 'enhancement' }] }`.
   - **`travel.json`:** fix `maxBase: 0, perClassLevel: 1` (SRD: 1 round/cleric level/day!), `actionCost: 'free'`, and wire `poolAction: { kind: 'status_buff', statusId: 'domain_freedom_of_movement_active', durationRounds: 1, targetMode: 'self', grantedTags: ['trait:freedom_of_movement', 'freedom_of_movement_active'], ruleOverrides: [{ id: 'travel_fom_escape', ruleKey: 'auto_escape_grapple_and_pins', value: true, priority: 10 }] }`.
   - **`animal.json`:** wire `actionCost: 'standard'` + `poolAction: { kind: 'cast_sla_spell', spellId: 'speak_with_animals', casterLevelSource: 'class_level', classId: 'cleric', scalingAbility: 'wis' }`.
   - **`magic.json`:** wire `ruleOverrides: [{ id: 'magic_domain_item_cl', ruleKey: 'magic_item_effective_caster_class', value: { classId: 'wizard', sourceClassId: 'cleric', levelDivisor: 2, minLevel: 1 }, priority: 10 }]` inside `grantedPowerBundle`.

2. **`public/data/rulesets/dnd35e/deities/` (18 non-PHB deities — Confirmed Q2):**
   - Author thematic `prayerInterventions` (`cooldownTurns: 100`, `favoredAid`, `chosenAid`, `anathemaRebuke`) matching the exact validated `ConsequenceAction` vocabulary used by the 19 PHB deities (`heal`, `apply_status` with `divine_blessing` / `divine_wrath`, `damage` with thematic damage types: `fire` for Garyx/Tiamat/Tamara, `cold` for Bahamut/Chronepsis, `negative` for Orcus/Falazure/Doresain/Afflux, `acid` for Lolth/Kurtulmak, `force`/`untyped` for Io/Ilsensine/Zuoken/Aasterinian/Astilabor/Hlal/Evening Glory):
     - `aasterinian`, `afflux`, `astilabor`, `bahamut`, `chronepsis`, `doresain`, `evening_glory`, `falazure`, `garyx`, `hlal`, `ilsensine`, `io`, `kurtulmak`, `lolth`, `orcus`, `tamara`, `tiamat`, `zuoken`.

---

### Step 4 — Update `docs/MILESTONES.md` & Regenerate Content Parity Baseline

1. **`docs/MILESTONES.md`:**
   - Mark Milestone 236 (Tasks 236.1 & 236.2) complete when finished.
   - Update the school Spellbook milestones with explicit deferred handoff notes (Confirmed Q1 & Q4):
     - **M246 (Conjuration & Necromancy):** add note to author `wall_of_stone` (Earth L5), `wall_of_thorns` (Plant L5), `teleport` (Travel L5), `summon_natures_ally_iv` (Animal L4), `summon_natures_ally_viii` (Animal L8), `summon_monster_ix` (Half-Celestial/Half-Fiend 17 HD SLA) and swap them into `domains/{earth,plant,travel,animal}.json` & `templates/{half_celestial,half_fiend}.json`.
     - **M247 (Abjuration & Divination):** add note to author `true_seeing` (Knowledge L5), `unholy_aura` (Evil L8 + Half-Fiend 13 HD SLA), `detect_evil` (Half-Celestial 1 HD SLA) and swap them in.
     - **M248 (Evocation, Enchantment & Illusion):** add note to author `wind_wall` (Air L2), `whirlwind` (Air L8), `wall_of_fire` (Fire L4), `unholy_blight` (Evil L4 + Half-Fiend 7 HD SLA), `hallow` (Half-Celestial 13 HD SLA), `unhallow` (Half-Fiend 13 HD SLA), `mass_charm_monster` (Half-Celestial 15 HD SLA) and swap them in.
     - **M249 (Transmutation):** add note to author `water_breathing` (Water L3) and swap into `domains/water.json`.
2. **Regenerate M235 Parity Artifacts:**
   - Run `bun scripts/audit-content-parity.ts` and confirm **all 9 M236 findings drop to 0**, updating `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json`.
3. **SSOT Sync:**
   - Run `bun scripts/map-codebase.ts` if any exported functions/files changed so `docs/SSOT_DND35E.md` has 0 parity drift.

---

### Step 5 — Authentic Live-Pipeline Test Strategy (`tests/dnd35e/m236_foundation_taxonomy_domains_deities.test.ts`)

All integration tests run through real gameplay entry points (`applyCharacterCreationToPlayer`, `applyLevelUpToActor`, `applyTemplateToEntityData`, `evaluateDnD35eEntityDAG`, `executeDnD35eResourcePoolAbility`, `toggleActorStealth`, `evaluateStealthDetection`, `resolveActorMagicItemActivation`, `prayAtAltarOrShrine`):
1. **Creature Type Immunities (Live Spell/Condition Pipeline):** Undead, Construct, Ooze, Plant, and Elemental actors resist `stunned` outcomes in `spell_cast_units.ts`; Undead & Construct resist fatigue/exhaustion & nonlethal; Ooze carries `trait:sightless` + `mind_affecting` + `polymorph`.
2. **Incorporeal Auto-Succeed Move Silently:** Ghost-templated actor enters Stealth and is NOT heard by an adjacent hostile observer with a high Listen check (`forcedObserverListenD20: 20`), while still remaining subject to visual Spot checks when unhidden.
3. **Subtypes & Alignment DR Bypass:** `native` and `psionic` subtypes load cleanly; Good/Evil/Lawful/Chaotic subtypes project `weapon_bypass:<align>` onto live attack routines.
4. **Pure SRD Lich & Half-Celestial / Half-Fiend Templates:**
   - Lich applied to L11 Wizard produces `d12` HD, **no SR**, `DR 15/bludgeoning+magic`, `polymorph` immunity, `+4` Turn Resistance, `+8` racial bonus on Hide/Listen/Move Silently/Search/Sense Motive/Spot, and `natural_limb_magic:all`.
   - Half-Celestial at 12 HD projects `DR 10/magic` via `hdScalingByHd`, unlocks existing SRD SLAs (`protection_from_evil`..`holy_word`), and arms/resolves **Smite Evil** (`+0` attack, `+12` damage vs Evil target).
   - Half-Fiend at 12 HD projects `DR 10/magic`, unlocks existing SRD SLAs (`darkness`..`blasphemy`), and arms/resolves **Smite Good** vs Good target.
5. **All 6 Newly Wired Domain Powers (Live Cleric Character):**
   - **Death:** `domain_death_touch` rolls melee touch + `Nd6`, slaying a wounded target with HP ≤ roll and failing safely against `death_effects`-immune undead.
   - **Destruction:** `domain_destruction_smite` arms smite and adds fixed `+4` attack and `+clericLevel` damage on live melee strike.
   - **Strength:** `domain_feat_of_strength` grants `+clericLevel` enhancement bonus to STR for 1 round via `status_buff`.
   - **Travel:** `domain_freedom_of_movement` scales to `clericLevel` charges/day and activates `trait:freedom_of_movement` + `auto_escape_grapple_and_pins` for 1 round.
   - **Animal:** `domain_speak_with_animals` delegates cleanly through `cast_sla_spell` to `speak_with_animals`.
   - **Magic:** L4 Cleric with Magic domain passes `resolveActorMagicItemActivation` for a Wizard-only scroll/wand (`fireball` / `magic_missile`) at effective Wizard CL 2 (`floor(4/2)`), while a non-Magic-domain Cleric must roll UMD.
6. **All 37 Deities Prayer Intervention Parity:** Live `prayAtAltarOrShrine` test verifying a `favored` devotee of Bahamut (and Orcus) triggers active divine aid (`intervened: true`) and an `anathema` devotee receives rebuke, plus schema check across all 37 deity files.

---

## 5. Cascading Effects & Dependency Check

- **Downward dependency (`lint:arch`):** `combat/pool_ability_resolver.ts` is a leaf of `cartridge/ability_handlers_tactical.ts` (never imported by `magic/`), so importing `executeDnD35eSpellCast` from `../magic/spell_cast_resolver.ts` preserves acyclic direction (`lint:arch` verified in Phase 4).
- **Save-schema impact:** Zero breaking save-schema changes (`RuleOverride.value` union extension is strictly additive; `StealthStanceState` unchanged; `ResourcePoolComponent` unchanged).
- **Validator & M235 Scanner parity:** All new subtype IDs (`native`, `psionic`), immunity keys, and rule keys are registered in canonical Tier 2 registries so both `scripts/run-validator.ts` and `scripts/audit-content-parity.ts` pass with 0 M236 findings.
- **Default campaign & other campaigns:** Inherit ruleset updates automatically; zero shadow-copy conflicts introduced.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **`DnD35RuleOverrideEntrySchema.value` Union Typing:** Must verify `effect_system.types.ts` allows structured object payloads on `RuleOverride.value` without breaking any existing `typeof r.value === 'boolean' | 'number' | 'string'` checks. We will use a narrow typed schema `DnD35MagicItemCasterClassOverrideSchema` inside `RuleOverride.value`'s `z.union` and narrow via a clean type guard helper.
2. **Template `specialQualityBundles` Pool Hydration:** Must verify `ledger_resource_pools.ts` scans `appliedTemplates` → `specialQualityBundles[].resourcePool` so Half-Celestial Smite Evil and Half-Fiend Smite Good pools appear in `ResourcePoolComponent` and `findActorResourcePoolDescriptor` automatically on live actors (if not scanned yet, add the 10-line template bundle scan in `ledger_resource_pools.ts` cleanly).
3. **`domains/travel.json` Pool Sizing (`maxBase: 0, perClassLevel: 1`):** Must verify `ledger_resource_pools.ts` evaluates `maxBase + Math.floor(perClassLevel * classLevel)` correctly for domain pools when `maxBase === 0` (so an L5 Cleric gets `5/5` uses of Freedom of Movement, not `0/0`).
4. **Death Touch Damage vs. Immediate Kill Pipeline:** When `rollTotal >= targetHp`, routing damage through `processDnD35eDamage` with `bypassDr: true` (or `damageType: 'untyped'` + `amount: targetFighter.hp + 10`) guarantees `processDeathSystem`, XP/loot drops, and `death_effects` / lethal-interception hooks run identically to spells like *Slay Living*.
5. **Existing Regression Safety:** Re-run full `./verify.sh` (all 8 stages including all 1,128+ existing tests and `scripts/run-validator.ts`) to confirm zero regressions across `myn_dragon_benchmarks.test.tsx`, `l20_triel_remi_myn_benchmark.test.tsx`, `dragons_and_breath_weapons.test.ts`, and `m219_religion_completion.test.ts`.
