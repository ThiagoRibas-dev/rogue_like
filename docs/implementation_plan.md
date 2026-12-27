# Milestone 248 — Implementation Plan (`docs/implementation_plan.md`)

**Milestone:** M248 — Spells: Evocation, Enchantment & Illusion (`docs/MILESTONES.md:3173–3179`)  
**Phase:** Phase 4 — Implemented & Verified  
**Confirmed Research:** `docs/research_notes.md`

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

With real interfaces, Zod schemas, and call flows inspected, each generalization from Phase 1 is re-tested at code level:

| Primitive | Concrete Shape & File | Reuse Contract | Explicit Non-Goals | Final Verdict |
| --- | --- | --- | --- | --- |
| **Tier 1 `breaksOnHostileAction`** | Optional `breaksOnHostileAction?: boolean` on `ActiveStatusEffect` (`src/types/components/actor_components.types.ts`) + forwarded via `ActiveStatusEffectMetadata` (`status_condition_semantics.ts` / `status_apply.ts`). | Any ruleset status (invisibility, truce buffs, stealth cloaks, pacifism charms) can declare `breaksOnHostileAction: true`; ruleset combat/spell hostile entry points sweep & revoke matching statuses cleanly. | Tier 1 does **not** define what constitutes a "hostile action" or interpret D&D targeting/alignment rules. | **KEEP TIER 1** |
| **Tier 1 `interceptInformationQuery?`** | Optional hook on `RulesetContract` (`src/types/ruleset.types.ts`): `(state, actorId, request, findings) => { state, findings, blocked? }` invoked inside `executeInformationQuery` (`src/systems/information_query.system.ts`) **before** recording `MemoryComponent.knowledge` and emitting `InformationQueried`. | Any ruleset can redact, block, or substitute deceptive findings (e.g., *False Vision*, *Screen*, *Magic Aura*, *Nondetection*, *Mind Blank*) for any `InformationQueryKind` in one place. | Tier 1 does **not** inspect D&D spell schools, CL checks, or Will disbelief saves. | **KEEP TIER 1** |
| **Tier 1 `FieldComponent` hazard & mask metadata** | Optional serializable `hazardDamage?: { dice, damageType, saveType?, saveEffect?, triggerOn: ('enter' \| 'turn_start')[] }` & `illusionMask?: { maskKind, maskedAuraSchool?, willDisbeliefDc?, falseSceneSummary? }` on `FieldComponent` (`world_components.types.ts`). | Lets any ruleset spawn persistent damaging zones (*Wall of Fire*, *Whirlwind*, *Blade Barrier*, lava clouds) or deceptive illusion zones (*False Vision*, *Screen*, *Hallucinatory Terrain*, *Mirage Arcana*, *Persistent/Permanent Image*) as pure serializable ECS fields. | Tier 1 does **not** roll D&D saves or apply D&D mitigation; Tier 2 lifecycle/query handlers read these fields. | **KEEP TIER 1 (data-only optional fields)** |
| **Tier 2 Unseen Attacker via existing `resolveActorCombatConcealment`** | Extend `PreAttackContext` (`combat_exchange_phases.ts`) + `dnd35e_ranged_adapter.ts` + `strike_on_hit_damage.ts` to call `resolveActorCombatConcealment({ observerId: defenderId, targetId: attackerId, ... })`. | Zero new perception systems! Automatically covers `invisibility`, `greater_invisibility`, `mislead`, `conditions/invisible`, total darkness, heavy fog, and blinded defenders; automatically negated by *See Invisibility*, *True Seeing*, *Blindsight*, *Faerie Fire*, *Glitterdust*; automatically honors *Uncanny Dodge* via `flatFootedAC`. | Does not stack `+2` with `condition:blinded`'s existing `-2 AC` (PHB p. 151 equivalence). | **REUSE EXISTING TIER 2 SPOC** |
| **Tier 2 `decoy_pool` & `resolveIncomingDecoyInterception`** | New SPOC `src/rulesets/dnd35e/combat/decoy_interception.ts` + `type: 'decoy_pool'` unit (`spell_system.types.ts`) + serializable `decoyPool?: { remainingDecoys, maxDecoys, destroyOnNearMissMargin?, piercedByVisualSight }` on `ActiveStatusEffect`. | Single interception SPOC shared by melee (`combat_exchange_roll_phase.ts`), ranged (`dnd35e_ranged_adapter.ts`), and ray/touch spell strikes (`spell_strike_resolver.ts`). Powers *Mirror Image*, *Gift of the Spider Queen*, *Mislead*, and *Project Image*. | Area spells do not roll against decoys (PHB p. 254). | **KEEP TIER 2** |
| **Tier 2 `incomingDamageMultipliers` on `DnD35EffectBundle`** | Reuse existing `DnD35IncomingDamageMultiplierSchema` (`effect_system.types.ts:253`), adding optional `selfTagsAll?: string[]` and `zeroOnSuccessfulRefHalf?: boolean` + projecting active spell-status multipliers in `dnd35e_damage_processor.ts` & `saving_throw_resolver.ts`. | Warm/Chill *Fire Shield* reuses the exact same multiplier primitive as Swarms (`multiplier: 0.5` for `['cold']` when `stance:fire_shield_mode:warm`, `['fire']` when `stance:fire_shield_mode:chill`, plus 0 dmg on successful Ref-half save). | Zero bespoke `fire_shield_half_damage` ruleKey. | **REUSE & EXTEND EXISTING TIER 2** |
| **Tier 2 `random_effect_table` & `grant_temporary_sla` & `onMovementStepDamage`** | Three small declarative `DnD35SpellEffectUnit` / `DnD35EffectBundle` schemas in `spell_system.types.ts` / `effect_system.types.ts`. | Expresses *Prismatic Spray* (7 rays + roll-8-twice + ≤8 HD blind), *Imbue with Spell Ability* (temporary castable SLAs via `sla_scaling.ts`), and *Bloodbriars* (movement-step slashing via `onDnD35eActorMovementStep`) with zero spell-ID branching. | `random_effect_table` enforces depth guard (`maxDepth = 2`) to prevent cyclic JSON. | **KEEP TIER 2** |

---

## 2. SPOC & Reuse Table (Step 1 Primitives & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Unseen attacker advantage (+2 atk, deny Dex)** | **Reuse + Extend** `resolveActorCombatConcealment` (`src/rulesets/dnd35e/spatial/sense_resolver.ts`) via thin helper `evaluateUnseenAttackerStatus` in `sense_resolver.ts` | `combat_exchange_phases.ts`, `combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, `strike_on_hit_damage.ts` | Evicts static unconditional `+2` from `conditions/invisible.json` and fragmented `attackerSelfTags.includes('trait:invisible')` check in `strike_on_hit_damage.ts:402` |
| **Hostile-action buff/ward breaking** | **Extend** `breakWardsOnHostileAction` (`src/rulesets/dnd35e/combat/interaction_ward_resolver.ts`) | `combat_exchange_pipeline.ts:220`, `dnd35e_ranged_adapter.ts:277`, `spell_cast_resolver.ts:1273` | Evicts dead `invisibility_persists_on_attack` ruleKey; unifies `invisibility`, `mislead`, and `interactionWards` breaking |
| **Illusory decoy interception** | **Create (Step 1)** `src/rulesets/dnd35e/combat/decoy_interception.ts` (`resolveIncomingDecoyInterception`) | `combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, `spell_strike_resolver.ts` | Evicts dead `mirror_image_active` ruleKey |
| **Divination / Aura deception & masking** | **Extend (Step 1)** `executeInformationQuery` (`src/systems/information_query.system.ts`) + `executeAuraDetectionSweep` (`aura_detection_resolver.ts`) + `spell_cast_resolver.ts` via shared helper `evaluateDivinationCountermeasures` in `src/rulesets/dnd35e/magic/illusion_mask_resolver.ts` | `information_query.system.ts` (`dnd35e_ruleset.ts:interceptInformationQuery`), `aura_detection_resolver.ts`, `spell_cast_resolver.ts` | Evicts dead `anti_scrying_false_vision`, `aura_masking_active`, `screen_illusion_active`, `ward:false_vision`, `ward:screen` |
| **Retaliatory damage shields** | **Extend** `retaliation_resolver.ts` (`resolveRetaliationRiders`, `collectDirectSpellRetaliationRiders`, `applyPostStrikeRetaliationPhase`) | `combat_exchange_roll_phase.ts:334`, `fire_shield.json` | Evicts dead `retaliatory_damage_dice` ruleKey and hardcoded `'force'` / `"Retaliating spectral blade"` strings |
| **Active-spell incoming damage multipliers** | **Extend** `collectActorIncomingDamageMultipliers` helper in `src/rulesets/dnd35e/combat/damage_vitality.ts` (merges race/subtype + active spell status multipliers matching `selfTags`) | `dnd35e_damage_processor.ts`, `combat_exchange_phases.ts`, `retaliation_resolver.ts`, `saving_throw_resolver.ts` | Prevents bespoke `fire_shield` cold/fire halving branches |
| **Attacker weapon strike riders (melee + ranged + spell buffs)** | **Extend** `collectAttackerWeaponStrikeRidersAndBypassTags` (`src/rulesets/dnd35e/combat/strike_on_hit_damage.ts`) | `combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts` | Evicts dead `bonus_damage:1d6:positive` tag and flat `+3` sacred approximation on `blessing_of_the_righteous.json` |
| **Movement-step status & field hazard damage** | **Extend** `onDnD35eActorMovementStep` & `onDnD35eTurnStart` (`src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`) | `movement.system.ts` (`runActorMovementStep`), turn-start loop | Evicts dead `hazard:movement_thorns` tag; serves `bloodbriars`, `wall_of_fire`, `whirlwind`, `blade_barrier` |
| **Temporary granted SLAs** | **Extend** `collectActorSpellLikeAbilities` (`src/rulesets/dnd35e/magic/sla_scaling.ts`) & `syncActorResourcePoolsComponent` (`level_ledger.ts`) | `spell_cast_units.ts` (`case 'grant_temporary_sla'`), `sla_resolver.ts`, `dnd35e_quickcast_model.ts` | Evicts dead `imbued_spell_ability_active` ruleKey |
| **Random multi-effect spell tables** | **Extend** `spell_cast_effects.ts` / `spell_cast_units.ts` (`case 'random_effect_table'`) | `prismatic_spray.json` | Eliminates hardcoded 20d6 fire stub and any spell-ID branches |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| `blur` / `displacement` miss chance | Keep `concealment:20` / `concealment:50` tags or legacy `miss_chance` | `StatModifier { target: "magical_concealment", value: 20\|50, type: "enhancement" }` | ✅ Yes |
| `invisibility` breaks on attack; `greater_invisibility` persists | `if (spell.id === 'invisibility')` or `ruleKey: 'invisibility_persists_on_attack'` | `DnD35EffectBundle.breaksOnHostileAction: true` on `invisibility` (default `false` on `greater_invisibility`) + canonical `ruleKey: "invisible"` | ✅ Yes |
| `mirror_image` / `mislead` / `project_image` decoys | `if (hasRuleOverride('mirror_image_active'))` | `type: 'decoy_pool'` spell unit `{ countDice, countScaling, maxCount, piercedByVisualSight: true }` | ✅ Yes |
| `fire_shield` Warm/Chill retaliation + element halving | `ruleKey: 'retaliatory_damage_dice'` + hardcoded cold/fire resistance 10 | Modal `activatedAbilities` (`stance:fire_shield_mode:{warm,chill}`) + 2 stance-gated `retaliation_rider` units (`1d6 + 1/CL max +15`, `fire`/`cold`) + `incomingDamageMultipliers` (`0.5` vs `cold`/`fire`, `zeroOnSuccessfulRefHalf: true`) | ✅ Yes |
| `blessing_of_the_righteous` `+1d6` holy + Good bypass | `grantedTags: ["bonus_damage:1d6:positive", "bypass:good"]` + flat `+3` | `weaponStrikeRiders: [{ kind: "aligned_damage", damageDice: "1d6", damageType: "positive", requiredTargetTagsAny: [] }, { kind: "dr_penetration", bypassTags: ["good"] }]` | ✅ Yes |
| `bloodbriars` damage on movement | `if (selfTags.includes('hazard:movement_thorns'))` | `DnD35EffectBundle.onMovementStepDamage: { dice: "1d8", damageType: "slashing" }` | ✅ Yes |
| `false_vision`, `magic_aura`, `screen`, `hallucinatory_terrain`, `mirage_arcana`, `veil`, `permanent_image`, `persistent_image`, `ventriloquism` | Bespoke `anti_scrying_false_vision`, `aura_masking_active`, `screen_illusion_active`, `ward:*` | Unified `illusionMaskProfile: { maskKind: 'false_scrying' \| 'aura_mask' \| 'sensory_screen' \| 'figment_field', maskedAuraSchool?, blocksDivinationSubschools?, falseSceneSummary? }` on `DnD35EffectBundle` & `spatial_field` (+ `item_overlay` on `magic_aura.json`) | ✅ Yes |
| `imbue_with_spell_ability` | `ruleKey: 'imbued_spell_ability_active'` | `type: 'grant_temporary_sla'` unit `{ spellPoolByMaxLevel, hdTiers, usesPerSpell: 1, casterLevelFormula: 'caster' }` | ✅ Yes |
| `prismatic_spray` 7 rays + ≤8 HD blind | `if (spell.id === 'prismatic_spray')` | `condition` unit (`maxTargetHitDice: 8`, `blinded`, `2d4`) + `type: 'random_effect_table'` unit (`rollDice: '1d8'`, `doubleRollOnValue: 8`, 7 declarative ray units) | ✅ Yes |
| `searing_light` undead/construct/sunlight | Unemitted `vulnerability:light` + missing construct branch | Canonical `trait:sunlight_vulnerability` + `type:construct` `1d6/2 CL max 5d6` unit + tag `wraith`, `vampire_spawn`, `vampire` | ✅ Yes |
| `righteous_wrath_of_the_faithful` extra attack | Dead `effect_group:haste_extra_attack` tag | Existing `StatModifier { target: "extra_full_bab_attacks", value: 1, type: "haste" }` (remove dead tag) | ✅ Yes |
| `wind_wall`, `whirlwind`, `wall_of_fire`, `hallow`, `unhallow`, `dancing_lights` | Bespoke field-ID switches | Existing `spatial_field` (`interactionWards`, `illuminationOverride`, `fieldHazardDamage`, `movementCostMultiplier`) | ✅ Yes |

**Hot-Loop & Schema Discipline:** All new Zod schemas are validated only at load/edit boundaries (zero uncached `.parse()` in turn/combat/DAG/render loops). Canonical field names only (zero alias sprawl).

---

## 4. Concrete Implementation Steps & Key Snippets

### Step 1 — Tier 1 Console Primitives (`src/types/`, `src/systems/`)
1. **`src/types/components/actor_components.types.ts`:** Add optional serializable fields to `ActiveStatusEffect`:
   ```ts
   readonly breaksOnHostileAction?: boolean | undefined;
   readonly decoyPool?: {
     readonly remainingDecoys: number;
     readonly maxDecoys: number;
     readonly piercedByVisualSight: boolean;
   } | undefined;
   readonly onMovementStepDamage?: {
     readonly dice: string;
     readonly damageType: string;
     readonly saveType?: 'fort' | 'ref' | 'will' | undefined;
     readonly saveEffect?: 'half' | 'negates' | undefined;
   } | undefined;
   readonly illusionMask?: {
     readonly maskKind: 'false_scrying' | 'aura_mask' | 'sensory_screen' | 'figment_field';
     readonly maskedAuraSchool?: string | undefined;
     readonly willDisbeliefDc?: number | undefined;
     readonly falseSceneSummary?: string | undefined;
   } | undefined;
   ```
2. **`src/types/components/world_components.types.ts`:** Add optional `hazardDamage` & `illusionMask` to `FieldComponent`.
3. **`src/systems/status/status_condition_semantics.ts` & `src/systems/status/status_apply.ts`:** Forward `breaksOnHostileAction`, `decoyPool`, `onMovementStepDamage`, and `illusionMask` on `ActiveStatusEffectMetadata` → `ActiveStatusEffect`.
4. **`src/types/ruleset.types.ts` & `src/systems/information_query.system.ts`:** Add optional `interceptInformationQuery?` on `RulesetContract` and invoke it in `executeInformationQuery` right after `onInformationQuery` and before `recordKnowledgeFindings` / `InformationQueried` emission:
   ```ts
   if (ruleset.interceptInformationQuery) {
     const filtered = ruleset.interceptInformationQuery(nextState, actorId, effectiveRequest, findings);
     nextState = filtered.state;
     findings.length = 0;
     findings.push(...filtered.findings);
   }
   ```

### Step 2 — Tier 2 Cartridge Schemas & Canonical SPOCs (`src/rulesets/dnd35e/`)
1. **Schemas & Protocol Keys:**
   - `src/rulesets/dnd35e/types/system/effect_system.types.ts`:
     - Add `selfTagsAll?: string[]` and `zeroOnSuccessfulRefHalf?: boolean` to `DnD35IncomingDamageMultiplierSchema`.
     - Add `breaksOnHostileAction?: boolean`, `incomingDamageMultipliers?: DnD35IncomingDamageMultiplier[]`, `onMovementStepDamage?`, and `illusionMaskProfile?` to `DnD35EffectBundleSchema`.
     - Allow `requiredTargetTagsAny` to default to `[]` (empty = matches any target) on `DnD35WeaponStrikeRiderSchema` (`kind: 'aligned_damage'`).
   - `src/rulesets/dnd35e/types/system/spell_system.types.ts`:
     - Add optional `requiredStanceTag?: string` on `retaliation_rider`.
     - Add optional `hazardDamage?` & `illusionMaskProfile?` on `spatial_field`.
     - Add `type: 'decoy_pool'`, `type: 'grant_temporary_sla'`, and `type: 'random_effect_table'` (non-recursive 1-level sub-unit array or `z.lazy` bounded at runtime with `MAX_RANDOM_TABLE_DEPTH = 2`) to `DnD35SpellEffectUnitSchema`.
   - `src/rulesets/dnd35e/types/dnd35e.types.ts`: Add optional `temporaryGrantedSlas?: ReadonlyArray<DnD35TemporaryGrantedSlaEntry>` to `DnD35EntityData` (pure JSON-serializable with `sourcePath` provenance).
   - `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`: Verify/register any new canonical tags (no dead prefixes!).
2. **New SPOC `src/rulesets/dnd35e/combat/decoy_interception.ts`:**
   - `resolveIncomingDecoyInterception(params)` — finds active `decoyPool` status (`remainingDecoys > 0`), skips if attacker has `trueSeeing` / `blindsight` / `blinded` / `pierce_magical_concealment` (when `piercedByVisualSight`), rolls `1..(N+1)` via `rng` (or optional `forcedDecoyRoll`), compares against decoy AC `10 + DexMod + sizeMod` (PHB p. 254), decrements `remainingDecoys` (removing status + revoking `sourcePath` when `0`), and returns `{ state, intercepted, decoyDestroyed, logMessage }`.
   - Wired into `combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, and `spell_strike_resolver.ts`.
3. **New SPOC `src/rulesets/dnd35e/magic/illusion_mask_resolver.ts`:**
   - `evaluateDivinationCountermeasures(state, observerId, request, findings)` — inspects target entity statuses, item overlays, and overlapping `FieldComponent.illusionMask` / `divination_ward_dc` / `immunities: ['divination']`:
     - `false_scrying`: replaces `remote_perception` / `locate_target` / `surface_thoughts` findings with deceptive `falseSceneSummary` (zero real leak!).
     - `sensory_screen`: replaces/redacts `remote_perception` / `detect_hidden` / `locate_target` for entities inside the screened field unless observer passes Will disbelief.
     - `aura_mask`: masks `magicAuras` in `aura_detection_resolver.ts` (`maskedAuraSchool === 'none'` hides aura; otherwise overrides reported school/potency) and masks `identify_items` findings unless observer disbelieves.
     - Also enforces `nondetection` (`divination_ward_dc` CL check) and `mind_blank` (`divination` immunity) inside `executeInformationQuery` & `executeAuraDetectionSweep`!
   - Wired into `dnd35e_ruleset.ts:interceptInformationQuery` and `aura_detection_resolver.ts:executeAuraDetectionSweep`.
4. **Extend Existing SPOCs:**
   - **`sense_resolver.ts` + `combat_exchange_phases.ts` + `combat_exchange_roll_phase.ts` + `dnd35e_ranged_adapter.ts` + `strike_on_hit_damage.ts`:**
     - Add `evaluateUnseenAttackerStatus(params)` reusing `resolveActorCombatConcealment` in reverse (`observer: defender, target: attacker`): returns `{ attackerUnseenByDefender, grantUnseenAttackBonus, denyDefenderDex }` (granting `+2` when unseen & defender is not already penalized by `condition:blinded`; denying Dex via existing `targetFlatFootedForStrike` / `flatFootedAC` which respects Uncanny Dodge!).
     - Update `conditions/invisible.json`: replace static `+2 attack` modifier with `ruleKey: "invisible"` so invisible condition and invisible spells use ONE perception-aware path.
   - **`interaction_ward_resolver.ts:breakWardsOnHostileAction`:** Also revoke any `ActiveStatusEffect` with `breaksOnHostileAction === true` (and its `sourcePath` modifiers).
   - **`retaliation_resolver.ts`:** Use `unit.damageType`, `spell.name` (instead of hardcoded `'force'` / `"Retaliating spectral blade"`), and honor `unit.requiredStanceTag` against `defenderSelfTags`.
   - **`damage_vitality.ts` + `dnd35e_damage_processor.ts` + `combat_exchange_phases.ts` + `saving_throw_resolver.ts`:** Add `collectActorIncomingDamageMultipliers(state, entityId, dndData, selfTags)` merging `dndData.incomingDamageMultipliers` + active spell status `incomingDamageMultipliers` (filtering by `selfTagsAll`), and when `zeroOnSuccessfulRefHalf` matches on a successful Reflex-half save, reduce damage to `0` (PHB *Fire Shield* RAW).
   - **`strike_on_hit_damage.ts` + `dnd35e_ranged_adapter.ts`:** Collect `weaponStrikeRiders` from active spell statuses (via `StatusEffectsComponent` backing spells) and evaluate them on both melee and ranged hits!
   - **`dnd35e_lifecycle_adapter.ts` (`onDnD35eActorMovementStep` + turn-start):** Process `onMovementStepDamage` on active statuses (`bloodbriars`) and `FieldComponent.hazardDamage` on field entry / turn-start (`wall_of_fire`, `whirlwind`).
   - **`spell_cast_effects.ts` & `spell_cast_units.ts`:**
     - Wire `breaksOnHostileAction`, `onMovementStepDamage`, `illusionMaskProfile` onto applied `ActiveStatusEffect`s and `FieldComponent`s.
     - Handle `decoy_pool`, `grant_temporary_sla`, and `random_effect_table` (calling recursive unit execution bounded by `MAX_RANDOM_TABLE_DEPTH = 2`).
     - Ensure `dispel` / status expiry revokes matching `temporaryGrantedSlas` by `sourcePath`.
   - **`sla_scaling.ts` & `level_ledger.ts`:** Include `dndData.temporaryGrantedSlas` in `collectActorSpellLikeAbilities` and `syncActorResourcePoolsComponent`, and decrement `usesRemaining` on cast in `sla_resolver.ts` (evicting when 0).
   - **`modifiers/dag_resolver.ts:313`:** Defensively include `modsByStat['save_all']` alongside `modsByStat['saves']` (while canonicalizing `miracle.json` to `'saves'`).

### Step 3 — Tier 3 Content Updates & 15 New Handoff Spells (`public/data/rulesets/dnd35e/`)
1. **Fix all 13 flagged M248 spells (17 findings -> 0):**
   - `blur.json`, `displacement.json`: `magical_concealment` (20 / 50), remove dead `concealment:*` tags.
   - `invisibility.json`: `breaksOnHostileAction: true`, canonical `ruleKey: "invisible"`, remove dead `concealment:total`.
   - `greater_invisibility.json`: canonical `ruleKey: "invisible"`, remove dead `is_invisible` & `invisibility_persists_on_attack`.
   - `mirror_image.json`: `decoy_pool` (`1d4`, `perCL: 1, clStepInterval: 3`, `maxCount: 8`, `piercedByVisualSight: true`), remove dead `mirror_image_active`.
   - `fire_shield.json`: Warm/Chill modal `activatedAbilities` (`stance:fire_shield_mode:{warm,chill}`, warm default) + 2 stance-gated `retaliation_rider` units (`1d6 + 1/CL max +15` fire / cold) + `incomingDamageMultipliers` (`0.5` vs cold/fire, `zeroOnSuccessfulRefHalf: true`), remove dead `retaliatory_damage_dice`.
   - `blessing_of_the_righteous.json`: `weaponStrikeRiders` (`1d6` positive + `dr_penetration: ["good"]`), remove flat `+3`, `bypass:good`, `bonus_damage:1d6:positive`.
   - `bloodbriars.json`: `onMovementStepDamage: { dice: "1d8", damageType: "slashing" }`, remove dead `hazard:movement_thorns`.
   - `false_vision.json`: 40-ft `spatial_field` + `illusionMaskProfile` (`maskKind: 'false_scrying'`), remove dead `anti_scrying_false_vision` & `ward:false_vision`.
   - `magic_aura.json`: `item_overlay` (`allowCreatureTarget: true`) + `illusionMaskProfile` (`maskKind: 'aura_mask'`, `maskedAuraSchool: 'none'`), remove dead `aura_masking_active`.
   - `screen.json`: 15-ft `spatial_field` + `illusionMaskProfile` (`maskKind: 'sensory_screen'`), remove dead `screen_illusion_active` & `ward:screen`.
   - `imbue_with_spell_ability.json`: `grant_temporary_sla` unit (1–2 HD: `cure_light_wounds`; 3–4 HD: + `shield_of_faith`; 5+ HD: + `aid`), remove dead `imbued_spell_ability_active`.
   - `righteous_wrath_of_the_faithful.json`: remove dead `effect_group:haste_extra_attack` tag.
   - `searing_light.json`: `trait:sunlight_vulnerability` + add `searing_construct_damage` (`1d6/2 CL max 5d6`).
2. **Fix all hidden RAW / hollow spells in M248:**
   - `bless.json`, `bane.json`: `"target": "saves"` + `"condition": { "effectTagsAny": ["descriptor:fear"] }`.
   - `prayer.json`: `"target": "saves"` (×2).
   - `heroism.json`: `"target": "attack"`.
   - `disguise_self.json`: `"target": "skill:disguise"`.
   - `miracle.json`: `"target": "saves"` on `major_boon`.
   - `prismatic_spray.json`: `<= 8 HD` `2d4` `blinded` + `random_effect_table` (1d8, double on 8: Red 20 fire, Orange 40 acid, Yellow 80 elec, Green poison save-or-die / 1d6 Con, Blue petrify, Indigo insanity, Violet planar banish).
   - `unholy_blight.json`: full SRD CL scaling (`1d8/2 CL max 5d8`, `1d6/CL max 10d6` vs Good Outsiders, half vs Neutral, 0 vs Evil, `1d4` sickened, `levelByDomain: { evil: 4 }`).
   - `mislead.json`: `breaksOnHostileAction: false` (SRD *Mislead* grants *Greater Invisibility* + figment double!) + `ruleKey: "invisible"` + `decoy_pool` (`countDice: "1"`, `maxCount: 1`).
   - `persistent_image.json` & `project_image.json`: upgrade from hollow empty bundles to live `spatial_field` (`illusionMaskProfile: { maskKind: 'figment_field' }`) and `decoy_pool` + `illusionMaskProfile`.
   - `conditions/invisible.json`: replace static `+2 attack` with `ruleKey: "invisible"`.
   - `races/wraith.json`, `races/vampire_spawn.json`, `templates/vampire.json`: add `trait:sunlight_vulnerability`.
3. **Author 15 Missing Handoff Spells + Register in `system_content_spell_ids_*.ts`:**
   - **M236 (6):** `wind_wall.json`, `whirlwind.json`, `wall_of_fire.json`, `hallow.json`, `unhallow.json`, `mass_charm_monster.json`.
   - **M242 Dragons (6):** `charm_reptiles.json`, `geas_quest.json`, `ventriloquism.json`, `hallucinatory_terrain.json`, `veil.json`, `mirage_arcana.json`.
   - **M246 Genies (1):** `permanent_image.json` (while keeping `races/djinni.json` on SRD-verbatim `persistent_image`).
   - **Task 248.2 Cantrips (2):** `dancing_lights.json` (Evocation `[Light]`, 20-ft shadowy illumination field), `message.json` (Transmutation `[Language-Dependent]`, whispered communication).
4. **Wire Handoff Targets:**
   - `domains/air.json`: L3 → `wind_wall`, L8 → `whirlwind`.
   - `domains/fire.json`: L4 → `wall_of_fire`.
   - `domains/evil.json`: L4 → `unholy_blight`.
   - `templates/half_celestial.json`: HD 1 add `daylight` (at will), HD 13 add `hallow` (1/day), HD 15 add `mass_charm_monster` (1/day).
   - `templates/half_fiend.json`: HD 5 add `unholy_blight` (1/day), HD 13 add `unhallow` (1/day).
   - `races/dragon_black.json`: T12 add `charm_reptiles` (3/day).
   - `races/dragon_gold.json`: T8 add `geas_quest` (1/day).
   - `races/dragon_blue.json`: T6 `ventriloquism` (3/day), T8 `hallucinatory_terrain` (1/day), T10 `veil` (1/day), T12 `mirage_arcana` (1/day).
   - `races/efreeti.json`: add `wall_of_fire` (1/day, CL 12).
   - `races/drow.json`: add `dancing_lights` (1/day).
   - `feats/communicator.json`: add `message` (1/day, CL 1) as 3rd SLA.

---

## 5. Cascading Effects & Dependency Check

- **Downward Dependency Integrity (`lint:arch`):**
  - `src/systems/information_query.system.ts` imports only Tier 1 types & `getActiveRuleset` (already valid).
  - New `src/rulesets/dnd35e/combat/decoy_interception.ts` and `src/rulesets/dnd35e/magic/illusion_mask_resolver.ts` sit strictly inside Tier 2 (`src/rulesets/dnd35e/`), importing only downward into types/utils/math/spatial/constants (zero circular imports).
- **Save-Schema Compatibility:** All new fields on `ActiveStatusEffect`, `FieldComponent`, and `DnD35EntityData` are strictly optional plain JSON values (zero `Map`/`Set`, zero breaking schema changes).
- **SSOT, Content Parity & Validator Parity:**
  - Register the 2 new `.ts` files (`decoy_interception.ts`, `illusion_mask_resolver.ts`) in `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`.
  - Register all 15 new spell IDs in `system_content_spell_ids_{a_to_b,c_to_h,i_to_z}.ts` (so `run-validator.ts` disk parity stays 100%).
  - Re-run `bun scripts/audit-content-parity.ts` (confirming **0 remaining M248 findings** and **0 new findings** on all 15 new spells), update `tests/scripts/audit_content_parity.test.ts` file count (`1817 -> 1832`), and recompute `primitives-{console,cartridge}.jsonl` fingerprints.

---

## 6. Authentic Live-Pipeline Test Strategy (`tests/dnd35e/m248_evocation_enchantment_illusion_parity.test.ts`)

All integration tests will exercise real creation (`applyCharacterCreationToPlayer` / real race/template spawning), real `resolveDnD35eSpellCast`, real `resolveDnD35eMeleeAttack` / ranged / movement / `executeInformationQuery` / `executeAuraDetectionSweep`, and real save/load serialization (zero synthetic shortcut blobs):

1. **Invisibility Lifecycle & Unseen Attacker Parity:**
   - Cast `invisibility` -> verify 50% visual concealment + unseen attacker gets `+2` attack & denies defender Dex-to-AC -> verify hostile melee/ranged/spell action **breaks** `invisibility` and revokes its modifiers.
   - Cast `greater_invisibility` -> verify hostile attack does **NOT** break it, and *See Invisibility* / *True Seeing* negates both concealment AND the unseen `+2` / Dex-denial.
   - Verify `blur` (20%) & `displacement` (50%) feed Channel 4 (`magical_concealment`) and are pierced by *True Seeing*.
2. **Mirror Image Decoy Interception & Gift of the Spider Queen:**
   - Cast `mirror_image` (and test Drow with `gift_of_the_spider_queen` immediate SLA) -> verify decoy pool rolls `1d4 + floor(CL/3)` (max 8), melee/ranged hits against decoys destroy 1 image and deal 0 HP damage to caster, and *True Seeing* bypasses decoys completely.
3. **Fire Shield, Blessing of the Righteous & Bloodbriars:**
   - Cast `fire_shield` -> verify Warm Shield deals `1d6 + CL` (max +15) **fire** retaliation on melee hit and halves incoming cold damage (0 on successful Ref-half save); toggle to Chill Shield -> **cold** retaliation and halves fire damage.
   - Cast `blessing_of_the_righteous` -> verify melee & ranged weapon strikes deal extra `+1d6` positive damage and bypass `DR/good`.
   - Cast `bloodbriars` -> move target 1 tile via live movement pipeline -> verify `1d8` slashing damage fires per step.
4. **Divination Countermeasures & Illusion Masking (`false_vision`, `magic_aura`, `screen`, `nondetection`, `mind_blank`):**
   - Cast `magic_aura` on a magical item -> `executeAuraDetectionSweep` hides/masks its aura!
   - Cast `false_vision` / `screen` -> `executeInformationQuery` (`remote_perception` / `locate_target`) returns deceptive/redacted results rather than leaking real target location!
5. **Prismatic Spray, Searing Light, Imbue with Spell Ability & Silent RAW Fixes:**
   - Cast `prismatic_spray` with deterministic seeds -> verify ≤8 HD targets become `blinded` (`2d4` rounds) and rays resolve distinct Red/Orange/Yellow/Green(poison)/Blue/Indigo/Violet/double-ray outcomes.
   - Cast `searing_light` on Living (`1d8/2 CL`), Construct (`1d6/2 CL`, no longer 0!), Undead (`1d6/CL`), and Sunlight-Vulnerable Wraith (`1d8/CL`).
   - Cast `imbue_with_spell_ability` on a 5 HD ally -> verify ally gains castable temporary SLAs via `collectActorSpellLikeAbilities`, casts one cleanly, and loses it when expended/dispelled.
   - Cast `bless`, `bane`, `prayer`, `heroism`, `disguise_self`, and `miracle` (`major_boon`) -> verify EVERY modifier (fear saves, all saves, attack, Disguise skill, +4 luck saves) projects accurately into live DAG/skill checks!
   - Verify `righteous_wrath_of_the_faithful` + `haste` do NOT stack extra full-BAB attacks.
6. **All 15 Handoff Spells & Target Swaps (Domains, Templates, Dragons, Genies, Drow, Communicator):**
   - Verify `domains/{air,fire,evil}`, `templates/{half_celestial,half_fiend}`, `dragon_{black,blue,gold}`, `efreeti`, `djinni` (keeping SRD `persistent_image`), `drow` (`dancing_lights`), and `communicator` (`message`) hydrate cleanly, pass `dnd35e_validator`, cast live (`wall_of_fire` field hazard damage, `wind_wall` blocking arrows, `dancing_lights` shadowy illumination, `unholy_blight` alignment scaling, `charm_reptiles` reptilian filter), and survive save/load round-trip.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **Perception Matrix Regression Safety (`conditions/invisible.json` change):**
   - **Risk:** Removing static `+2 attack` from `conditions/invisible.json` could break an existing unit test that checks `dagResult.attackBonus` directly on an actor with `conditions: ['invisible']` (without a defender in `resolveStrikePreAttackContext`).
   - **Mitigation:** Before editing `conditions/invisible.json`, grep `tests/` for `'invisible'` assertions on `attackBonus`. If any isolated DAG test expects `conditions/invisible` to show `+2` without a defender, keep `conditions/invisible` clean by checking `attackerDag` vs `defenderDag` properly (e.g., only suppressing the `+2` when defender perceives attacker, OR checking which tests exist and aligning appropriately — we will verify with grep in Phase 3!).
2. **Break-on-Attack Timing vs. Unseen Attacker Advantage (`invisibility`):**
   - **Ordering Trap:** `breakWardsOnHostileAction` is currently called at the **start** of `combat_exchange_pipeline.ts:220` / `dnd35e_ranged_adapter.ts:277` — **BEFORE** the first strike's attack roll! If `invisibility` breaks *before* resolving the triggering attack, the attacker would lose their PHB RAW `+2` / Dex-denial on the very attack that breaks invisibility!
   - **Resolution:** In PHB p. 245, the attack that breaks *Invisibility* **still benefits from being invisible** (then invisibility ends immediately after that strike / before iterative follow-ups or at the end of the single attack!). Ensure `breaksOnHostileAction` fires **after** the triggering first strike's pre-attack context (or snapshot `attackerEval` before breaking, and break before any subsequent iterative strikes on a full attack!).
3. **Decoy Destruction vs. Concealment Order (`mirror_image` + `blur`):**
   - **Ordering Trap:** If an attacker attacks a target with both `mirror_image` and `blur`/`invisibility`, PHB RAW states: if the attacker cannot see the figments (e.g. target is `invisible` and attacker lacks *See Invisibility*, or attacker is `blinded`), `mirror_image` has **no effect** (attacker just rolls normal 50% invisibility concealment!).
   - **Resolution:** Inside `resolveIncomingDecoyInterception`, check `perception.targetInvisible && !attackerSeesInvisibility` (or `attackerBlinded`) and skip decoy interception automatically!
4. **Ranged `weaponStrikeRiders` & `blessing_of_the_righteous` Cleanliness:**
   - **Risk:** Calling `collectAttackerWeaponStrikeRidersAndBypassTags` inside `dnd35e_ranged_adapter.ts` must not double-apply riders or fail when ranged attack uses ammunition.
   - **Resolution:** Pass the active ranged weapon + active spell statuses into the same SPOC and merge any `aligned_damage` / `dr_penetration` riders cleanly into the ranged hit's damage & bypass tags.
5. **Non-Cyclic `random_effect_table` Schema & Prismatic Spray 8-Roll Cap:**
   - **Risk:** A naive recursive Zod schema can cause TypeScript `z.infer` depth issues or infinite loops if a custom mod writes `rollValues: [8]` triggering itself.
   - **Resolution:** Keep `random_effect_table` entries typed as a flat union of leaf spell effect units (`damage`, `condition`, `save_or_die`, `ability_harm`, `planar_transit`, `stat_bundle`), and in `doubleRollOnValue` explicitly reroll ignoring `doubleRollOnValue` (exact PHB p. 264 RAW: *"roll twice more, ignoring any '8' results"*), guaranteeing termination in O(1) rolls!
