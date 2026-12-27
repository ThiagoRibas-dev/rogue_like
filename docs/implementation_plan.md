# Milestone 247 — Implementation Plan (`docs/implementation_plan.md`)

**Milestone:** M247 — Spells: Abjuration & Divination Parity (`docs/MILESTONES.md:3167–3171`)  
**Phase:** Phase 2 — Concrete Solution Space, Schema Stress-Testing & Integration Plan  
**Status:** Ready for User Review & Approval before Phase 3 (Coding)

---

## 1. Phase 2 Architectural Re-Evaluation & Checklist

### 1.1 Re-Evaluation of Generalizations Against Concrete Code

| Primitive / Generalization | Concrete Code Location & Contract | Reuse Contract | Explicit Non-Goals (Where to Stop) | Verdict |
| --- | --- | --- | --- | --- |
| **Tier 1 `information_query.system.ts`** + `GameEventType.InformationQueried` | `src/systems/information_query.system.ts` (`executeInformationQuery`), `src/types/events/interaction_events.types.ts` (`InformationQueriedEvent`), optional `RulesetContract.onInformationQuery?` | Accepts `{ queryKind, sourceId, rangeFt?, targetEntityId?, targetPos? }`. Resolves built-in Console intelligence (`identifiedItems`, hidden `TrapComponent`/secret doors, active `quests`, `schemes`/`ClueComponent`/`socialSecrets`, NPC `AttitudeComponent`, nearby entities/exits), invokes optional `ruleset.onInformationQuery` for ruleset-specific lore (e.g., D&D 3.5e `monster_lore_tracker.ts`), writes discoveries to `MemoryComponent.knowledge`, and emits `GameEventType.InformationQueried` to `state.events`. | Do **not** build an AI oracle or procedural prose generator; do **not** add new ECS components or alter Ring-2 save schemas (`MemoryComponent.knowledge` and `state.events` already exist). | **KEEP & BUILD (Tier 1 SPOC)** |
| **Tier 1 `RulesetContract.evaluateMovementStep?`** | `src/types/ruleset.types.ts` + single check in `src/systems/movement.system.ts` (right after `placement.valid` check) | Optional `(state, entityId, fromPos, toPos) => { state, allowed, blockedReason? }`. Runs only when `placement.valid` is true and the moving actor is attempting to enter `toPos`. | Do **not** embed D&D SR, Will saves, or spell field definitions in `movement.system.ts`. Do **not** intercept teleportation (`planar_transit`), which is gated by *Dimensional Lock* separately. | **KEEP & BUILD (Tier 1 thin hook)** |
| **Tier 1 `suspend_status_tag:<tag>` Reuse** | Existing `src/systems/status/status_condition_semantics.ts` (`collectSuspendedStatusSets`, `isStatusEffectSuspended`) | Mental-control conditions (`dominated.json`, `charmed.json`) carry `effect:mental_control`. `spell_cast_effects.ts` copies linked condition `grantedTags` onto `ActiveStatusEffect.grantedTags`. Alignment wards grant `["suspend_status_tag:effect:mental_control", "suspend_status_tag:effect:possession"]`. `command_authority_profile.ts` and `attitude_projection.ts` filter suspended statuses. | Do **not** add any `suppress_mental_control` or `immune_mental_control_*` ruleKey. Do **not** suspend non-control compulsions (*Hold Person*, *Confusion*) unless tagged `effect:mental_control`. | **REUSE EXISTING (Zero new ruleKeys)** |
| **Tier 2 Declarative `interactionWards`** | `src/rulesets/dnd35e/combat/interaction_ward_resolver.ts` + `DnD35InteractionWardSchema` on `DnD35EffectBundle` & `spatial_field` | Single orthogonal 4-trait schema (`gatedActions`, `condition`, `bypassGate`, `saveType`, `breaksOnWardedAttack`) evaluated via `matchesEntityTagCondition` (`selfTags` = warded actor, `targetTags` = intruding/attacking actor, `effectTags` = attack/spell tags). Consumes canonical `origin:summoned` & `alignment:*` tags. | Do **not** duplicate existing `antimagic_zone.ts` or `globe_of_invulnerability` spell-level suppression logic; `interactionWards` governs actor-targeted/approach wards (`protection_from_*`, `magic_circle_*`, `sanctuary`, `shield`, `spell_immunity`, `antilife_shell`, `antiplant_shell`, `anti_ectoplasm_shell`, `anticold_sphere`, `antifire_sphere`, `repulsion`). | **KEEP & BUILD (Tier 2 unified SPOC)** |
| **Tier 2 Conditional `non_visual_miss_chance`** | Existing `src/rulesets/dnd35e/spatial/sense_resolver.ts:244` (`resolveActorCombatConcealment`) | Already resolves `StatModifier` targeting `non_visual_miss_chance` against `attackEffectTags` via `resolveTypedModifiers`! Only needs `'ranged'` / `'melee'` / `'melee_touch'` delivery tags added to `spell_cast_units.ts:case 'spell_strike'`. | Never fold ranged miss chance into visual concealment (must NOT be bypassed by *True Seeing*, *Blindsight*, or *Blind-Fight*). | **REUSE EXISTING (1-line caller tag fix)** |
| **Tier 2 Finite DR & Ability Absorption Pools** | `TemporaryDamageReductionEntry.remainingAbsorb?` + `ActiveStatusEffect.abilityDamageAbsorptionRemaining?` | Mirrors proven `ActiveStatusEffect.energyAbsorptionRemaining` (`protection_from_energy`). `stoneskin` scales `absorbPerCl: 10, absorbMax: 150` on `DnD35DamageReductionSchema`; `body_ward` declares `abilityDamageAbsorption: { amount: 5, abilities: ['str', 'dex', 'con'] }` on `DnD35EffectBundleSchema`. | Do **not** introduce a new ECS component or separate HP shield layer; consume in `dnd35e_damage_processor.ts` (for DR pool) and `ability_loss_helper.ts` (for ability damage pool). | **KEEP & BUILD (Extend existing pattern)** |

---

### 1.2 SPOC & Reuse Table (Step 1 First + Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Information / Divination Queries | **CREATE (Step 1):** `src/systems/information_query.system.ts` (`executeInformationQuery`) + `dnd35e_ruleset.ts:onInformationQuery` | `spell_cast_units.ts` (`case 'information_query'`) for all 11 divination spells (`identify`, `analyze_dweomer`, `detect_secret_doors`, `clairaudience_clairvoyance`, `commune_with_nature`, `detect_thoughts`, `discern_location`, `divination`, `find_the_path`, `legend_lore`, `locate_object`) | Evicts 18 dead `senses:*` / `navigation:*` / `divination:*` / `*_active` ruleKeys across 11 spells. |
| Incoming Attack / Spell / Approach Wards | **CREATE (Step 1):** `src/rulesets/dnd35e/combat/interaction_ward_resolver.ts` (`evaluateIncomingInteractionWards`, `evaluateMovementApproachWards`, `breakWardsOnHostileAction`) | `combat_exchange_pipeline.ts`, `dnd35e_ranged_adapter.ts`, `spell_cast_resolver.ts`, `dnd35e_ruleset.ts:evaluateMovementStep` (`movement.system.ts`) | Evicts 10 dead ruleKeys (`block_summoned_bodily_contact_*`, `sanctuary_ward_active`, `immune_magic_missile`) and activates 6 previously dead shell/sphere/repulsion fields. |
| Status Suspension by Tag | **EXTEND (Step 1):** `spell_cast_effects.ts` (copy linked condition `grantedTags`), `command_authority_profile.ts`, `attitude_projection.ts` | All `protection_from_*` and `magic_circle_*` spells via `suspend_status_tag:effect:mental_control` + `suspend_status_tag:effect:possession` | Evicts 5 dead `immune_mental_control_*` ruleKeys; prevents raw `statusComp` bypass in command authority & attitude projection. |
| Semantic Tag Projection (`alignment:*`, `origin:summoned`, `never_flat_footed`) | **EXTEND (Step 1):** `dnd35e_dag_adapter.ts` (`projectDnD35eActorSemanticTags`, `evaluateDnD35eEntityDAG`), `isActorImmuneToFlatFooted` helper | `dnd35e_dag_adapter.ts`, `dnd35e_ruleset.ts:onAmbushSurprise`, `action_budget_hydration.ts`, `dnd35e_ranged_adapter.ts` | Eliminates lowercase/axis mismatch on deed/alignment tags, projects `origin:summoned` once for all summons, enforces `never_flat_footed` consistently. |
| Spell School / Scrying / Nondetection Gate | **EXTEND (Step 2):** `spell_cast_resolver.ts` (`findBlockingSpellImmunityKey` + `divination_ward_dc` CL check) | `executeDnD35eSpellCast` per-target gate (before SR/save) | Evicts dead `immune_mind_affecting` & `immune_scrying` ruleKeys on `mind_blank` & `nondetection`; wires real RAW CL check on `nondetection` (`11 + CL` self / `15 + CL` other). |
| Dispel vs. *Break Enchantment* | **EXTEND (Step 2):** `spell_cast_units.ts` (`case 'dispel'`) | `dispel_magic`, `greater_dispel_magic`, `mages_disjunction`, `break_enchantment` | Lets `break_enchantment` (`ignoresUndispellable: true`) lift curses while keeping `bestow_curse` immune to `dispel_magic`. |
| Finite DR & Ability-Damage Absorption | **EXTEND (Step 2):** `spell_cast_effects.ts`, `dnd35e_damage_processor.ts`, `ability_loss_helper.ts`, `damage_vitality.ts` | `stoneskin` (`10 * CL` max 150), `body_ward` (5 pts Str/Dex/Con damage), plus any modded ablative ward | Evicts dead `dr:10/adamantine`, `dr:5/evil`, `ward:ability_damage_5` tags and fixes `ancient_wisdom` `bypassTags: ["evil"]`. |
| Damage-Sharing Bonds (`shield_other`) | **EXTEND (Step 2):** `dnd35e_damage_processor.ts` | Any active unsuspended status granting `split_damage_with_caster: true` (forwards `floor(finalDamage / 2)` to `sourceEntityId` with non-recursive `shield_other_split` tag guard) | Wires `shield_other` (and future *Share Pain*) cleanly without infinite mutual-split loops. |
| Tag-Scoped Evasion (`aura_of_evasion`) | **EXTEND (Step 2):** `saving_throw_resolver.ts` (`resolveActorEvasionTier`) | `resolveActorSavingThrow` (passes `effectTags` to `resolveActorEvasionTier`) | Evicts dead `evasion:breath_weapons` tag; grants Evasion on Reflex saves when `effectTags` includes `'breath_weapon'`. |
| Non-Visual Ranged Miss Chance | **REUSE + FIX CALLER (Step 2):** `sense_resolver.ts:244` + `spell_cast_units.ts:514` | `entropic_shield.json` (`non_visual_miss_chance: 20`, `condition: { effectTagsAny: ['ranged'] }`) | Evicts dead `ranged_attack_miss_chance` ruleKey; ensures rays & ranged touch spells respect *Entropic Shield* while melee attacks do not. |

---

### 1.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Alignment ward mental control | `if (hasSpell('protection_from_evil'))` or 4x `immune_mental_control_<align>` | Tier 1 `grantedTags: ["suspend_status_tag:effect:mental_control", "suspend_status_tag:effect:possession"]` | **YES** |
| Summoned contact hedge, Sanctuary, Shield vs. Magic Missile, Shell/Sphere/Repulsion barriers | 8x `block_summoned_*` + `sanctuary_ward_active` + `immune_magic_missile` + per-field `if` switches | `interactionWards: [{ id, gatedActions, condition, bypassGate, saveType?, breaksOnWardedAttack? }]` on `DnD35EffectBundle` & `spatial_field` | **YES** |
| Entropic Shield 20% ranged miss chance | `ruleKey: "ranged_attack_miss_chance"` (violates Rule 17) | `StatModifier { target: "non_visual_miss_chance", value: 20, type: "untyped", condition: { effectTagsAny: ["ranged"] } }` | **YES** |
| True Strike ignore concealment | Bespoke `ruleKey: "ignore_concealment"` | Existing orthogonal sight `ruleOverrides`: `negate_invisibility_concealment`, `pierce_magical_concealment`, `pierce_natural_concealment` | **YES** |
| Stoneskin finite DR cap | `if (spell.id === 'stoneskin')` | `damageReduction: { amount: 10, bypassTags: ["adamantine"], absorbPerCl: 10, absorbMax: 150 }` on `DnD35DamageReductionSchema` | **YES** |
| Body Ward 5-pt physical ability absorption | Hardcoded spell check in `ability_loss_helper.ts` | `abilityDamageAbsorption: { amount: 5, abilities: ["str", "dex", "con"] }` on `DnD35EffectBundleSchema` -> `ActiveStatusEffect.abilityDamageAbsorptionRemaining` | **YES** |
| Break Enchantment removing undispellable curses | `if (spell.id === 'break_enchantment')` in `case 'dispel'` | `ignoresUndispellable: true` (optional boolean, default `false`) on `dispel` effect unit | **YES** |
| Nondetection divination CL check | `if (spell.id === 'nondetection')` | `divinationWardDcBase: 11` / `divinationWardDcOtherBase: 15` (or `StatModifier` `target: 'divination_ward_dc'` scaled with CL: `11 + CL` / `15 + CL`) checked in `spell_cast_resolver.ts` | **YES** |
| Divination intelligence spells | 11 bespoke `*_active` ruleKeys + fake no-op code | `effectUnits: [{ type: "information_query", queryKind, rangeFt }]` -> Tier 1 `executeInformationQuery` + `InformationQueried` event | **YES** |
| Protection from Spells scope | Unscoped `+8 resistance` on all saves | `condition: { effectTagsAny: ["spell", "sla"] }` (verifying `spell_effects.ts` emits `'spell'` / `'sla'`!) | **YES** |

**Schema Hygiene Confirmations:**
- Zero new uncached Zod `.parse()` calls in turn/DAG/render loops (all new fields live on existing load-time-validated schemas).
- Zero alias sprawl: remove all dead `ward:*`, `sense:*`, `dr:*`, `divination:*`, `navigation:*`, and obsolete `*_active` ruleKeys from the M247 JSONs rather than keeping duplicate aliases.

---

### 1.4 Detailed Implementation Steps & Integration Snippets

#### Step 1 — Tier 1 Console Primitives & Event Types (Foundation)
1. **`src/types/events.types.ts` & `src/types/events/interaction_events.types.ts`:**
   - Add `GameEventType.InformationQueried = 'InformationQueried'` and `InformationQueriedEvent`:
     ```ts
     export interface InformationQueriedEvent extends BaseGameEvent {
       readonly type: GameEventType.InformationQueried;
       readonly actorId: EntityId;
       readonly sourceId: string;
       readonly queryKind: InformationQueryKind;
       readonly targetEntityId?: EntityId | undefined;
       readonly areaId: string;
       readonly findingsCount: number;
       readonly summary: string;
     }
     ```
2. **`src/types/components/actor_components.types.ts` & `src/systems/status/status_condition_semantics.ts`:**
   - Add optional `abilityDamageAbsorptionRemaining?: { readonly remaining: number; readonly abilities?: ReadonlyArray<string> | undefined } | undefined` to `ActiveStatusEffect` and `ActiveStatusEffectMetadata` (and thread it in `status_apply.ts`).
   - Add optional `sourceCastId?: string | undefined` or reuse existing `sourcePath` + `casterLevel` + `sourceEntityId` (already on `ActiveStatusEffect`!) for ward DC/SR/break tracking.
3. **`src/types/components/world_components.types.ts`:**
   - Add optional `interactionWards?: ReadonlyArray<FieldInteractionWard> | undefined` (plain JSON-serializable mirror of `DnD35InteractionWard`) on `FieldComponent` so `spatial_field` barriers (`antilife_shell`, `antiplant_shell`, `anti_ectoplasm_shell`, `anticold_sphere`, `antifire_sphere`, `repulsion`) carry their ward configuration cleanly across save/load and without re-parsing spell JSONs in movement hot loops.
4. **`src/types/ruleset.types.ts` & `src/systems/movement.system.ts`:**
   - Add optional `RulesetContract.evaluateMovementStep?(state, entityId, fromPos, toPos): { readonly state: GameState; readonly allowed: boolean; readonly blockedReason?: string | undefined }` and optional `RulesetContract.onInformationQuery?(state, actorId, request): { readonly state: GameState; readonly findings: ReadonlyArray<InformationQueryFinding> }`.
   - In `movement.system.ts`, immediately after `if (!placement.valid)` succeeds (before moving the actor onto `(targetX, targetY, targetZ)`), call `ruleset.evaluateMovementStep?.(state, entityId, position, { x: targetX, y: targetY, z: targetZ })`. If `!allowed`, log `blockedReason` (if player) and return `{ state: stepRes.state, success: false }`.
5. **`src/systems/information_query.system.ts` (New Tier 1 SPOC):**
   - Exports `InformationQueryKind` (`'identify_items' | 'detect_hidden' | 'creature_lore' | 'quest_omen' | 'surface_thoughts' | 'locate_target' | 'route_guidance' | 'wilderness_survey' | 'remote_perception'`), `InformationQueryFinding`, and `executeInformationQuery(state, actorId, request)`:
     - `'identify_items'`: Identifies unidentified items carried by `actorId` or `targetEntityId` (adding `itemComp.itemId` to `state.identifiedItems`, respecting `maxItems` cap when provided — e.g. `1` for *Identify*, unlimited for *Analyze Dweomer*).
     - `'detect_hidden'`: Scans entities/tiles within `rangeFt` (default 60 ft) for hidden `TrapComponent`s (`detected: false` -> `detected: true`) and hidden/secret door tiles, reporting discovered count & coordinates.
     - `'quest_omen'`: Summarizes active `state.quests` objectives and any unexamined `ClueComponent` / active `SchemeComponent` leads in the current area.
     - `'surface_thoughts'`: Inspects `targetEntityId` (or nearest thinking actor within `rangeFt`), revealing `AttitudeComponent`, active `SocialSecrets` known/subject to them, and disposition/intent tags.
     - `'creature_lore'`: Delegates to `ruleset.onInformationQuery` (D&D 3.5e unlocks & logs `collectCreatureLoreTraitDescriptors` / `evaluateAndRecordMonsterLore`), plus reports Console entity identity/faction/secrets.
     - `'locate_target'` / `'route_guidance'` / `'wilderness_survey'` / `'remote_perception'`: Reports direction/distance to matching items/portals/stairs/exits/creatures in the current area, records findings in `MemoryComponent.knowledge` under `divination:<queryKind>:<sourceId>`, and always emits `GameEventType.InformationQueried` so future quest/narrative/NPC subscribers can attach cleanly!

#### Step 2 — Tier 2 Cartridge Schemas, Protocol Keys & SPOC Resolvers
1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`:**
   - Register canonical constants:
     - `DND35E_ORIGIN_TAG.Summoned = 'origin:summoned'`
     - `DND35E_STATUS_TAG.EffectMentalControl = 'effect:mental_control'`, `EffectPossession = 'effect:possession'`, `ShieldOtherSplitDamageTag = 'shield_other_split'`
     - `DND35E_TRAIT_TAG.EvasionBreathWeapons = 'trait:evasion_breath_weapons'`
     - `DND35E_RULE_KEY.NeverFlatFooted = 'never_flat_footed'`, `SplitDamageWithCaster = 'split_damage_with_caster'`
     - `DND35E_STAT_TARGET.DivinationWardDc = 'divination_ward_dc'`
     - `DND35E_DETECT_KEY.SenseDetectTighmaevril = 'senses:detect_tighmaevril'` (or use `substanceDetectionProfiles` on `detect_tighmaevril.json`!)
2. **`src/rulesets/dnd35e/types/system/effect_system.types.ts`, `src/rulesets/dnd35e/types/system/spell_system.types.ts`, `src/rulesets/dnd35e/types/dnd35e.types.ts`:**
   - Add `DnD35InteractionWardSchema` (on `DnD35EffectBundleSchema` as `interactionWards: z.array(DnD35InteractionWardSchema).default([])` AND on `spatial_field` spell unit).
   - Extend `DnD35DamageReductionSchema` with optional `absorbPerCl?: number`, `absorbMax?: number`, `absorbFlat?: number` and `TemporaryDamageReductionEntry` with optional `remainingAbsorb?: number`.
   - Add optional `abilityDamageAbsorption: z.object({ amount: z.number().int().positive(), abilities: z.array(z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha'])).optional() }).optional()` on `DnD35EffectBundleSchema`.
   - Add optional `ignoresUndispellable: z.boolean().default(false)` on `dispel` effect unit.
   - Add `type: z.literal('information_query')` effect unit (`queryKind`, `rangeFt?`, `maxItems?`, `revealTargetLore?`).
   - Update `src/rulesets/dnd35e/effect_bundle.ts` default bundle normalizer for `interactionWards: []`.
3. **`src/rulesets/dnd35e/combat/interaction_ward_resolver.ts` (New Tier 2 SPOC):**
   - Collects active unsuspended `interactionWards` from `StatusEffectsComponent` (resolving backing spell/bundle definitions) + active `FieldComponent`s anchored to or covering the warded actor.
   - `evaluateIncomingInteractionWards({ state, actingEntityId, wardedEntityId, actionKind, effectTags, forcedSaveRoll?, forcedSrRoll? })`:
     - Evaluates `ward.gatedActions.includes(actionKind)` and `matchesEntityTagCondition(ward.condition, actingSelfTags, effectTags, wardedSelfTags)`.
     - Resolves `bypassGate`:
       - `'none'` -> blocked immediately.
       - `'save'` -> runs `resolveActorSavingThrow` (`ward.saveType ?? 'will'`, DC = `10 + spellLevel + castingMod` or `10 + floor(casterLevel / 2) + 2` fallback); remembers result per cast if needed; failed save blocks action.
       - `'sr'` -> checks `actingEval`'s Spell Resistance vs. ward's `casterLevel` (`d20 + CL >= actorSR` means ward holds; if actor SR beats ward's CL check, actor penetrates the hedge — exact SRD *Protection from Evil* / *Antilife Shell* SR rule!).
   - `evaluateMovementApproachWards({ state, movingEntityId, fromPos, toPos })`:
     - Scans `FieldComponent`s with `interactionWards` containing `'approach'`; if `toPos` moves inside `radiusFt` (or strictly closer while inside `radiusFt` for *Repulsion*) of an anchored/stationary barrier not owned by `movingEntityId`, runs `evaluateIncomingInteractionWards(..., 'approach', ['movement', 'approach'])`.
   - `breakWardsOnHostileAction(state, attackerId, targetId)`:
     - Removes any active `StatusEffectsComponent` effect or caster-anchored `FieldComponent` owned by `attackerId` whose `interactionWards` have `breaksOnWardedAttack === true` (and whose `condition` matches `targetId` — or unconditionally for *Sanctuary* where `condition` is empty).
4. **Wire Tag Projection, Status Suspension & Flat-Footed Immunity:**
   - `dnd35e_dag_adapter.ts:434` (`projectDnD35eActorSemanticTags`): emit canonical alignment axis tags (`alignment:evil`, `alignment:good`, `alignment:lawful`, `alignment:chaotic`, `alignment:neutral`) alongside lowercase code.
   - `dnd35e_dag_adapter.ts:691` (`evaluateDnD35eEntityDAG`): project `DND35E_ORIGIN_TAG.Summoned` (`'origin:summoned'`) into `preClassTags` whenever `ControllerLinkComponent.tags.includes('summon')`.
   - `dnd35e_dag_adapter.ts:733` + `dnd35e_ruleset.ts:409` + `action_budget_hydration.ts:134` + `dnd35e_ranged_adapter.ts:476`: add `isActorImmuneToFlatFooted(ruleOverrides, selfTags)` honoring `DND35E_RULE_KEY.NeverFlatFooted` / `'never_flat_footed'` tag so *Foresight* prevents flat-footedness everywhere.
   - `spell_cast_effects.ts`: copy linked condition's `grantedTags` (e.g., `effect:mental_control` from `dominated.json`/`charmed.json`) onto `ActiveStatusEffect.grantedTags`; materialize `damageReduction` `absorbPerCl`/`absorbMax` into `TemporaryDamageReductionEntry.remainingAbsorb`; materialize `abilityDamageAbsorption` into `ActiveStatusEffect.abilityDamageAbsorptionRemaining`; copy `unit.interactionWards` onto `FieldComponent` in `spell_cast_units.ts:case 'spatial_field'`.
   - `command_authority_profile.ts:86–92` & `attitude_projection.ts`: use `collectSuspendedStatusSets` / `isStatusEffectSuspended` and `targetDag.dndData.conditions` so suspended `dominated`/`charmed` statuses do not grant command authority or force attitude floors while *Protection from Evil* is active!
5. **Wire Combat, Spell, Damage, Save & Ability-Loss Callers:**
   - `combat_exchange_pipeline.ts`: check `evaluateIncomingInteractionWards` (`actionKind: strike.isNaturalOrUnarmed ? 'melee_contact' : 'attack'`, also checking `'attack'` for natural strikes so *Sanctuary* blocks both weapon & natural strikes, while *Protection from Evil* only declares `'melee_contact'` so manufactured weapons bypass it per RAW!), and call `breakWardsOnHostileAction(runningState, attackerId, defenderId)` when the attacker attacks.
   - `dnd35e_ranged_adapter.ts`: check `evaluateIncomingInteractionWards` (`actionKind: 'attack'`) and call `breakWardsOnHostileAction`.
   - `spell_cast_resolver.ts`:
     - Verify `projectSpellEffectTags` (`spell_effects.ts`) emits `'spell'` (or `'sla'` for SLAs) + `spell:<id>` so `protection_from_spells` (`condition: { effectTagsAny: ['spell', 'sla'] }`) and `shield` (`effectTagsAny: ['spell:magic_missile']`) match cleanly!
     - Extend `findBlockingSpellImmunityKey` to also match `spell.school` (`divination`) and `spell.subschool` (`scrying`) for *Mind Blank*.
     - Add generic `divination_ward_dc` CL check (`d20 + casterLevel >= dc`) when `spell.school === 'divination'` (for *Nondetection*: `11 + wardCL` self / `15 + wardCL` other).
     - Check `evaluateIncomingInteractionWards` (`actionKind: 'targeted_spell'`, plus `'melee_contact'` if `spell.range === 'touch' && spell.savingThrow?.effect !== 'harmless'`) and call `breakWardsOnHostileAction` when caster casts a hostile spell.
   - `spell_cast_units.ts`:
     - `case 'dispel'`: honor `unit.ignoresUndispellable === true` so *Break Enchantment* can lift undispellable curses while *Dispel Magic* still respects `curse:undispellable`.
     - `case 'spell_strike'`: pass delivery tags (`'ranged'` for ranged touch/ray, `'melee'` / `'melee_touch'` for melee touch) in `attackEffectTags` so *Entropic Shield* applies to rays/ranged touch spells only.
     - `case 'information_query'`: dispatch to Tier 1 `executeInformationQuery`.
   - `dnd35e_damage_processor.ts`:
     - Decrement `TemporaryDamageReductionEntry.remainingAbsorb` by `mitigated.drAbsorbed` (and drop depleted DR entries + their backing status if `remainingAbsorb <= 0`) so *Stoneskin*'s `10 * CL` (max 150) cap depletes authentically!
     - After final lethal HP damage `> 0` (and `!inst.tags.includes(DND35E_STATUS_TAG.ShieldOtherSplitDamageTag)`), if defender has an active unsuspended `split_damage_with_caster: true` status with a living `sourceEntityId !== entityId` in the same area, halve the damage (`const forwarded = Math.floor(netDamage / 2)`) and queue `forwarded` tagged `['untyped', DND35E_STATUS_TAG.ShieldOtherSplitDamageTag]` onto `sourceEntityId` (re-invoking or queuing for immediate delivery without recursion).
   - `ability_loss_helper.ts`:
     - Before applying `delta.kind === 'damage'`, check `StatusEffectsComponent` for any active unsuspended effect with `abilityDamageAbsorptionRemaining.remaining > 0` (matching `abilities` filter if specified). Absorb `min(actualAmount, remaining)`, decrement `remaining`, and remove the status when depleted (implementing *Body Ward* cleanly!).
   - `saving_throw_resolver.ts`:
     - Pass `effectTags` into `resolveActorEvasionTier` and grant `'evasion'` when `selfTags` includes `DND35E_TRAIT_TAG.EvasionBreathWeapons` (or `'evasion:breath_weapons'`) and `effectTags` includes `'breath_weapon'`.
   - `dnd35e_ruleset.ts`:
     - Wire `evaluateMovementStep` -> `evaluateMovementApproachWards` and `onInformationQuery` -> D&D 3.5e creature lore (`evaluateAndRecordMonsterLore` / `collectCreatureLoreTraitDescriptors`).

#### Step 3 — Tier 3 JSON Parity Updates (All Flagged + Hidden RAW + M236 Handoff)
1. **Conditions (2 files):**
   - `conditions/dominated.json`, `conditions/charmed.json`: add `"effect:mental_control"` to `grantedTags`.
2. **Alignment Wards & Hedging (16 spells):**
   - `protection_from_{evil,good,law,chaos}.json` & `magic_circle_against_{evil,good,law,chaos}.json`:
     - Standardize modifier conditions to canonical `alignment:{evil,good,lawful,chaotic}`.
     - Replace dead `ward:*`, `immune_mental_control_*`, `block_summoned_bodily_contact_*` with `grantedTags: ["suspend_status_tag:effect:mental_control", "suspend_status_tag:effect:possession"]` + declarative `interactionWards` (`gatedActions: ["melee_contact"]`, `condition: { targetTagsAll: ["origin:summoned"], targetTagsNone: ["alignment:<own>"] }`, `bypassGate: "sr"`, `breaksOnWardedAttack: true`).
   - `holy_aura.json`, `unholy_aura.json`, `cloak_of_chaos.json`, `shield_of_law.json`:
     - Remove dead `ward:{good,chaos,law}` tags; scope `spell_resistance: 25` to opposed alignment descriptor (`descriptor:evil`, `descriptor:good`, `descriptor:lawful`, `descriptor:chaotic`) and ensure `holy_aura`/`unholy_aura`/`shield_of_law` match `cloak_of_chaos` SRD fidelity.
   - `dispel_{evil,good,chaos,law}.json`:
     - Scope `+4 deflection AC` to `targetTagsAny: ["alignment:{evil,good,chaotic,lawful}"]`.
3. **Barrier / Shell / Sphere / Ward Spells (14 spells):**
   - `sanctuary.json`: replace dead `sanctuary_ward_active` with `interactionWards` (`gatedActions: ["attack", "targeted_spell"]`, `bypassGate: "save"`, `saveType: "will"`, `breaksOnWardedAttack: true`).
   - `shield.json`: replace dead `immune_magic_missile` with `interactionWards` (`gatedActions: ["targeted_spell"]`, `condition: { effectTagsAny: ["spell:magic_missile"] }`, `bypassGate: "none"`).
   - `antilife_shell.json`, `antiplant_shell.json`, `anti_ectoplasm_shell.json`, `anticold_sphere.json`, `antifire_sphere.json`, `repulsion.json`: add declarative `interactionWards` onto their `spatial_field` units (`approach` + `melee_contact` with type/subtype conditions & `sr`/`save`/`none`).
   - `prismatic_sphere.json`: remove dead `ward:prismatic` tag (retaining `prismatic_sphere_active`).
   - `stoneskin.json`: replace dead `dr:10/adamantine` + legacy `target: "dr"`/`dr_bypass_tags` with canonical `damageReduction: { amount: 10, bypassTags: ["adamantine"], absorbPerCl: 10, absorbMax: 150 }`.
   - `ancient_wisdom.json`: fix `damageReduction.bypassTags` from `["magic"]` -> `["evil"]` and remove dead `dr:5/evil` tag.
   - `body_ward.json`: replace dead `ward:ability_damage_5` tag with `abilityDamageAbsorption: { amount: 5, abilities: ["str", "dex", "con"] }` (removing non-RAW `+5` save modifier).
   - `protection_from_energy.json`: remove redundant dead `absorb_energy_active` ruleOverride (`chosenEnergyResistance.mode: "absorption"` is already live).
   - `protection_from_spells.json`: scope `+8 resistance` saves with `condition: { effectTagsAny: ["spell", "sla"] }`.
4. **Combat Defense, Dispel & Mind/Scrying Wards (8 spells):**
   - `break_enchantment.json`: add `ignoresUndispellable: true` on its `dispel` unit.
   - `entropic_shield.json`: replace dead `ranged_attack_miss_chance` ruleOverride with `StatModifier { id: "entropic_shield_ranged_miss", target: "non_visual_miss_chance", value: 20, type: "untyped", condition: { effectTagsAny: ["ranged"] } }`.
   - `true_strike.json`: replace dead `ignore_concealment` with orthogonal sight ruleOverrides (`negate_invisibility_concealment`, `pierce_magical_concealment`, `pierce_natural_concealment`).
   - `foresight.json`: keep `never_flat_footed` (now live in `DND35E_RULE_KEY.NeverFlatFooted`).
   - `shield_other.json`: keep `split_damage_with_caster` (now live in `dnd35e_damage_processor.ts`).
   - `aura_of_evasion.json`: replace dead `evasion:breath_weapons` with canonical `trait:evasion_breath_weapons`.
   - `mind_blank.json`: remove redundant dead `immune_mind_affecting` & `immune_scrying` ruleOverrides (`immunities: ["mind_affecting", "divination"]` is now fully enforced for both descriptors and school/scrying!).
   - `nondetection.json`: replace dead `immune_scrying` with `StatModifier { id: "nondetection_ward_dc", target: "divination_ward_dc", value: 11, type: "untyped", valueFormula: ... }` (or `statScalingRules` `11 + CL` self / `15 + CL` other).
5. **Sense Prefix Fixes & Divination Information Queries (16 spells):**
   - `animal_spirit.json` & `animal_spirit_mass.json`: fix `sense:low_light_vision` / `sense:scent` -> `trait:low_light_vision` / `trait:scent`.
   - `armor_of_darkness.json`: remove dead `sense:darkvision_60` (already has live `sense_range:darkvision:60`).
   - `read_magic.json`: replace dead `senses:read_magic` & `read_magic_active` with canonical `trait:read_magic`.
   - `detect_tighmaevril.json`: replace dead `sense:detect_tighmaevril` with canonical `substanceDetectionProfiles` (`tighmaevril`) / `senses:detect_tighmaevril` wired into `aura_detection_resolver.ts`.
   - `identify.json` (`queryKind: "identify_items", maxItems: 1`), `analyze_dweomer.json` (`queryKind: "identify_items"`), `detect_secret_doors.json` (`queryKind: "detect_hidden", rangeFt: 60`), `detect_thoughts.json` (`queryKind: "surface_thoughts", rangeFt: 60`), `clairaudience_clairvoyance.json` (`queryKind: "remote_perception"`), `commune_with_nature.json` (`queryKind: "wilderness_survey"`), `discern_location.json` (`queryKind: "locate_target"`), `divination.json` (`queryKind: "quest_omen"`), `find_the_path.json` (`queryKind: "route_guidance"`), `legend_lore.json` (`queryKind: "creature_lore"`), `locate_object.json` (`queryKind: "locate_target", rangeFt: 400`): add `information_query` effectUnit and remove dead `senses:*` / `navigation:*` / `divination:*` / `*_active` ruleKeys while preserving all existing insight skill modifiers!
6. **M236 Handoff (3 files):**
   - `domains/knowledge.json`: swap duplicate L5 `legend_lore` -> `true_seeing` (PHB p. 187).
   - `domains/evil.json`: swap duplicate L8 `blasphemy` -> `unholy_aura` (PHB p. 186).
   - `templates/half_fiend.json`: add HD 13 SLA `unholy_aura` (3/day, matching Half-Celestial's HD 13 `holy_aura` 3/day per MM p. 147).
7. **Scanner Calibration (`scripts/audit-content-parity/ruleset_checks.ts`):**
   - Recognize virtual cure tokens `'cursed'`, `'curse'`, `'lock:curse'` in `curesConditions` (matching `affliction_cure.ts:186`) so `remove_curse` passes with 0 false positives.
   - Recognize `information_query` unit and `interactionWards` schema fields cleanly.

---

### 1.5 Cascading Effects & Dependency Check

- **Downward Dependency Direction (`lint:arch`):**
  - `src/systems/information_query.system.ts` imports ONLY `src/core/`, `src/systems/message.system.ts`, `src/rulesets/registry.ts`, `src/types/` (zero imports from `src/rulesets/dnd35e/`).
  - `src/rulesets/dnd35e/combat/interaction_ward_resolver.ts` imports downward from `src/core/`, `src/systems/`, `src/types/`, and sibling D&D helpers (`saving_throw_resolver.ts`, `resistance_resolver.ts`, `dnd35e_dag_adapter.ts`). No circular imports with `combat_exchange_pipeline.ts` or `spell_cast_resolver.ts`.
- **Save-Schema Compatibility:**
  - All new fields (`ActiveStatusEffect.abilityDamageAbsorptionRemaining`, `FieldComponent.interactionWards`, `TemporaryDamageReductionEntry.remainingAbsorb`) are optional, JSON-serializable plain objects/arrays with zero `Map`/`Set` usage. Existing saves deserialize cleanly with zero migration breakage.
- **Ledger & Baseline Maintenance:**
  - Refresh primitive fingerprints (`bun scripts/recompute-primitive-fingerprints.ts`), content parity report/baseline (`bun scripts/audit-content-parity.ts`), and SSOT maps (`bun scripts/map-codebase.ts`) in Phase 4.

---

### 1.6 Authentic Live-Pipeline Test Strategy

Author `tests/dnd35e/m247_abjuration_divination_parity.test.ts` exercising **real creation (`applyCharacterCreationToPlayer`), chronological `applyLevelUpToActor`, real equipment, live `executeDnD35eSpellCast`, live combat (`resolveStrikePreAttackContext` / `executeCombatExchange` / `resolveDnD35eRangedAttack`), live movement (`processMoveIntent`), and live `processDnD35eDamage`**:
1. **Alignment Wards, Tag-Driven Mental Control Suspension & Summoned Contact Hedging:**
   - Cast `dominate_person` on target -> target is `dominated` and `command_authority_profile` sees `dominated`. Cast `protection_from_evil` -> `dominated` is **suspended** (not deleted!) while ward is active, and resumes when ward expires!
   - Evil creature attacks warded target -> `+2 deflection` AC & `+2 resistance` saves apply against evil, NOT against neutral/good.
   - Summoned evil creature (`origin:summoned`) attempts natural melee attack -> blocked by `interactionWards` (`melee_contact`) when SR fails, passes if SR succeeds, and ward drops (`breaksOnWardedAttack`) if warded actor attacks the summoned creature. Good summoned creature bypasses *Protection from Evil*'s hedge!
2. **Unified `interactionWards` (`sanctuary`, `shield`, `antilife_shell`, `antiplant_shell`):**
   - `sanctuary` blocks attacker failing Will save on melee, ranged, and targeted spell; allows attacker passing Will save; drops immediately if warded actor attacks.
   - `shield` blocks `magic_missile` (`targeted_spell`, `spell:magic_missile`) while letting `scorching_ray` through.
   - `antilife_shell` blocks a living creature moving into the 10-ft field (`processMoveIntent` returns `success: false`) while allowing an undead/construct actor to walk right in.
3. **Conditional Non-Visual Miss Chance (`entropic_shield`), Orthogonal Sight (`true_strike`), & `never_flat_footed` (`foresight`):**
   - `entropic_shield` grants `20%` non-visual miss chance against ranged bow attacks AND ranged touch `spell_strike`, `0%` against melee attacks, and is NOT negated by *True Seeing* or *Blindsight*.
   - `true_strike` ignores invisibility, magical concealment (*Displacement*), and natural fog concealment, while still suffering `Incorporeal` 50% non-visual miss chance.
   - `foresight` prevents `onAmbushSurprise` from making the actor `flat_footed` and keeps Dex-to-AC intact.
4. **Ablative Wards & Damage Sharing (`stoneskin`, `ancient_wisdom`, `body_ward`, `shield_other`, `aura_of_evasion`):**
   - `stoneskin` at CL 7 absorbs 10 physical damage per hit up to 70 HP total (depleting `remainingAbsorb` and ending when 0), bypassed by Adamantine.
   - `ancient_wisdom` grants DR `5/evil` (blocked by magic non-evil weapon, bypassed by evil-aligned attack).
   - `body_ward` absorbs 5 pts of physical (`str`/`dex`/`con`) ability damage before passing overflow through, and does NOT absorb mental (`wis`) ability damage.
   - `shield_other` splits final HP damage 50/50 with caster without infinite recursion even when two actors cast *Shield Other* on each other.
   - `aura_of_evasion` grants Evasion (0 damage on successful Reflex save) against `breath_weapon` saves, NOT against ordinary *Fireball*.
5. **Dispel, Curse, Mind/Scrying Immunities & Divination Information Queries:**
   - `bestow_curse` resists `dispel_magic` (`curse:undispellable`), is lifted by `break_enchantment` (`ignoresUndispellable: true`), and is lifted by `remove_curse`.
   - `protection_from_spells` grants `+8 resistance` against spells/SLAs, NOT against mundane poison/trap saves.
   - `mind_blank` blocks both `mind_affecting` and `divination` (`scrying`) spells; `nondetection` forces a CL check against divinations.
   - `identify` / `analyze_dweomer` identify carried unidentified items, `detect_secret_doors` reveals hidden traps within 60 ft, and `divination` / `legend_lore` / `detect_thoughts` record discoveries in `MemoryComponent.knowledge` and emit `GameEventType.InformationQueried`!
6. **M236 Domain/Template Handoff & Zero M247 Parity Findings:**
   - Verify `domains/knowledge.json` L5 = `true_seeing`, `domains/evil.json` L8 = `unholy_aura`, `templates/half_fiend.json` HD 13 grants `unholy_aura` 3/day, and `bun scripts/audit-content-parity.ts --no-write` reports **0** M247 findings.

---

### 1.7 Task-Specific Planning Considerations *(Self-Extending)*

1. **Ordering Trap — `shield_other` Damage Forwarding Inside `processDnD35eDamage`:**
   - `processDnD35eDamage` loops over `state.entities` once. If `entityA` is processed *after* `entityB` (the caster), simply queuing a `DamageComponent` onto `entityB` wouldn't resolve until the next damage tick unless we either (a) process forwarded split-damage in a second bounded pass (`maxPasses = 2`) inside `processDnD35eDamage`, or (b) apply it cleanly via a follow-up pass. **Resolution:** Add a clean bounded `while (hasQueuedDamage && pass < 2)` loop in `processDnD35eDamage` (with the `shield_other_split` tag guaranteeing zero re-splitting!).
2. **Interaction Trap — `protection_from_evil` Blocking Natural Weapons vs. Manufactured Weapons:**
   - RAW: *Protection from Evil* blocks **bodily contact** (natural weapons, unarmed strikes, melee touch spells) from hedged summons, NOT a summoned demon swinging a manufactured greatsword or firing a bow!
   - **Resolution:** In `combat_exchange_pipeline.ts`, classify strikes with `strike.isNaturalOrUnarmed === true` as BOTH `'melee_contact'` and `'attack'`, while manufactured weapons only check `'attack'`. Thus *Protection from Evil* (`gatedActions: ['melee_contact']`) blocks natural weapons & touch spells only, while *Sanctuary* (`gatedActions: ['attack', 'targeted_spell']`) blocks all attacks!
3. **Case & Compatibility Trap — Existing Tests Checking `alignment:CE` or `stoneskin`:**
   - Existing tests (`semantic_tags.test.ts`, `m222a_declared_spells_*.test.ts`, `perception_concealment_matrix.test.ts`) may assert specific tags or DR behavior on `stoneskin`, `true_strike`, `protection_from_evil`, or `break_enchantment`.
   - **Resolution:** Keep `semantic_tags.ts` emitting BOTH `alignment:CE` and `alignment:evil` (zero regressions), and inspect/update any legacy M222 test that asserted old dead stub tags (like `ward:protection_from_evil` or `ignore_concealment`) to verify the live behavior instead.
4. **Antimagic Suppression Trap — `interactionWards` & `shield_other` Inside an Antimagic Field:**
   - Magical wards (`protection_from_evil`, `sanctuary`, `shield`, `shield_other`, `stoneskin`) MUST be suppressed inside an `antimagic_field` or Beholder `antimagic_cone`!
   - **Resolution:** In `interaction_ward_resolver.ts` and `dnd35e_damage_processor.ts`, check `isEntityInAntimagicZone(state, entityId)` before honoring spell-sourced `interactionWards` or `split_damage_with_caster`.
5. **Save/Load Round-Trip Trap — `FieldComponent.interactionWards`:**
   - Ensure `FieldInteractionWard` contains only plain primitives (`string`, `boolean`, `ReadonlyArray<string>`, plain nested condition object) — zero functions, zero `Set`/`Map` — so `JSON.stringify` save/load preserves active shell/sphere/repulsion barriers losslessly.

---

**STOP HERE — Awaiting your approval of `docs/implementation_plan.md` before beginning Phase 3 implementation.**
