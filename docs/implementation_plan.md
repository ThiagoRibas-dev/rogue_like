# Milestone 234 Implementation Plan — Contagion, Environmental Vectors & Extended Splatbook Packs (Pass 2)

> **Phase 2 — Implementation Plan** (`AGENTS.md` §1)
> **Confirmed Research:** `./docs/research_notes.md` (Q1 separate opt-ins confirmed; Q2 `Detect Disease` + `Purify Food and Drink` + `Heal DC 20` confirmed; Q3 complete official splatbook tables confirmed).
> **Status:** Awaiting explicit user approval before modifying any codebase files.

---

## 1. Phase 2 Architectural Stress-Test & Checklists

### 1.1 Re-Evaluated Console Generalizations, Reuse Contracts & Non-Goals

| Primitive | Tier | Reuse Contract | Explicit Non-Goals | Still Right at Code Level? |
| --- | --- | --- | --- | --- |
| `RulesetContract.onItemConsumed` (`src/types/ruleset.types.ts`, invoked in `src/systems/apply.system.ts`) | Tier 1 | Invoked right after `applyItemEffect` (for `consumable`) or organic scavenging (`eat`) **before** `removeEntity` deletes a 0-charge item, passing `{ consumerId, targetId, itemEntityId, verb }`. Returns updated `GameState`. | Does **not** interpret contamination metadata in Tier 1, does **not** add a `TaintedComponent`, and does **not** run on non-consumable `apply` tool uses. | **Yes** — 12 lines in `apply.system.ts`; preserves full item metadata visibility before entity removal. |
| `RulesetContract.onFieldOccupantTick` + generic `FieldDefinition.hazard*` (`src/types/campaign/world.ts`, `src/systems/field.system.ts`) | Tier 1 | `FieldDefinitionSchema` gains optional `hazardPayloadId`, `hazardVector`, `hazardDc`, `hazardIntervalTurns`, `hazardTrigger` (`'periodic_tick' \| 'damage_exceeds_con'`). `processFieldsTick` invokes `activeRuleset.onFieldOccupantTick(...)` for every living fighter occupant when the field defines `hazardPayloadId` (and `hazardTrigger !== 'damage_exceeds_con'`). | Does **not** compute saving throws, Con thresholds, or immunity checks in `field.system.ts`; does **not** replace `damagePerTurn` / `statusEffectId` for Classic campaigns. | **Yes** — reuses `FieldComponent` + `FieldDefinitionSchema` cleanly with zero save-schema migration. |
| Generic `environmentalHazard` on `TileDefinitionSchema` & `AreaDefinitionSchema` (`src/types/campaign/world.ts`) | Tier 1 | Optional `{ payloadId, vector?, dc?, trigger: 'damage_exceeds_con' \| 'periodic_tick' }` on tiles/areas so dungeon authors can tag sewer tiles/areas (`filth_fever`, `damage_exceeds_con`) declaratively in JSON. | Does **not** execute per-turn map scans in Tier 1; `damage_exceeds_con` triggers strictly in damage resolution when `hpDamage > 0`. | **Yes** — zero hot-loop cost; pure JSON-driven. |
| Unified `affliction_contagion.ts` SPOC | Tier 2 | Handles both Dragon #322 1-touch poisons (`contagiousChargesRemaining > 0`) **and** opt-in / stage-gated contagious diseases & asymptomatic carriers (`def.contagious`). | Does **not** run automatic per-turn O(N²) proximity epidemic loops in settlements; fires strictly on live physical contact (`unarmed_or_natural`, `grapple`, `touch_spell`, `heal_skill`, or explicit `contact`). | **Yes** — zero parallel pipeline; single transfer path. |
| Unified `affliction_vectors.ts` SPOC (new focused module under `src/rulesets/dnd35e/afflictions/`) | Tier 2 | Owns D&D 3.5e environmental/item/reactive-spell exposure orchestration (`onDnD35eItemConsumed`, `onDnD35eFieldOccupantTick`, `checkDnD35eUnsanitaryInjuryExposure`, `contaminateConsumableItem`, `purifyConsumableItems`, `triggerReactiveSpellAfflictions`), keeping `affliction_exposure.ts` under ~450 lines and respecting one-concern-per-file. | Does **not** duplicate immunity, saving-throw, or stage-application logic; delegates 100% of exposures to `exposeActorToAffliction`. | **Yes** — prevents `affliction_exposure.ts` from bloating into a god-file while maintaining strict downward imports. |

---

### 1.2 SPOC & Reuse Table (Scheduled as Step 1 Before Feature Callers)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Natural ability healing lock check | **Create** `isNaturalAbilityHealingBlocked(state, actorId)` in `src/rulesets/dnd35e/afflictions/affliction_cure.ts` | `rest_recovery.ts` (`applyEightHourRestToActor`) | Eliminates duplicated inline active-effect scanning and covers `initialEffects`, `periodicEffects`, `grantedTags`, `gripping`, and `DND35E_RULE_KEY.PreventNaturalAbilityHealing`. |
| Magical ability healing lock check | **Extend** `checkMagicalAbilityHealingAllowed` in `src/rulesets/dnd35e/afflictions/affliction_cure.ts` | `spell_cast_effects.ts` (*Lesser Restoration* line 924 **and** *Restoration / Greater Restoration* line 857) + `pool_ability_resolver.ts` (`abilityDamageHealPerStep` line 1717) | Closes the 2 existing bypasses where *Restoration*, *Greater Restoration*, and restoration pools ignored `prevent_magical_ability_healing` & `antimagic` poisons. |
| Antimagic immunity & save suppression | **Extend** `evaluateDnD35eEntityDAG` (`dnd35e_dag_adapter.ts:1426`) + `resolveContextualAfflictionSaveBonus` (`affliction_payload.ts:86`) + `checkActorAfflictionImmunity` (`affliction_immunity.ts:73`) | `affliction_exposure.ts`, `affliction_progression.ts` | Reuses existing `StatQueryContext.inAntimagicField` in `stacking_engine.ts` instead of writing a second save-bonus filter. |
| Contact contagion transfer | **Extend** `triggerContagiousPoisonContactTransfer` → unified `triggerContagiousAfflictionContactTransfer` in `affliction_contagion.ts` (re-exporting existing name as wrapper) | `strike_on_hit_effects.ts`, `grapple_resolver.ts`, `spell_cast_resolver.ts`, `dungeon_skill_verbs.ts` | Prevents parallel poison-contagion vs. disease-contagion hooks at all 4 contact sites. |
| Diagnosis of hidden & asymptomatic afflictions + tainted items | **Create** `diagnoseActorAfflictions` & `scanTaintedItemsInRange` in `affliction_cure.ts` / `affliction_vectors.ts` | `dungeon_skill_verbs.ts` (`Heal DC 20`), `spell_cast_effects.ts` (`diagnose_afflictions` unit for *Detect Disease*) | Unifies `Heal` diagnosis and *Detect Disease* onto one state-mutation helper (`diagnosed: true`). |
| Consumable / container contamination & purification | **Create** `contaminateConsumableItem`, `purifyConsumableItems`, `onDnD35eItemConsumed` in `affliction_vectors.ts` | `apply.system.ts` → `dnd35e_ruleset.ts`, `dungeon_skill_verbs.ts` (`dip`/`apply` poison onto food/water), `spell_cast_effects.ts` (`purify_consumables` unit for *Purify Food and Drink*) | Zero hardcoded item IDs; uses canonical `DND35E_TAINT_METADATA_KEY` in `ItemComponent.customMetadata`. |
| Environmental & reactive-spell exposure | **Create** `onDnD35eFieldOccupantTick`, `checkDnD35eUnsanitaryInjuryExposure`, `triggerReactiveSpellAfflictions` in `affliction_vectors.ts` | `field.system.ts` → `dnd35e_ruleset.ts`, `dnd35e_damage_processor.ts`, `spell_cast_resolver.ts` | Routes all environmental, swarm, sewer, and psychic-poison exposures through `exposeActorToAffliction`. |
| Ability score minimum floor & 0-score undead destruction | **Reuse** `DnD35AbilityLossDelta.minimumScore` in `ability_loss_helper.ts` + extend `affliction_payload.ts` | All positoxins (`minimumScore: 1`) vs. *Liquid Mortality* (`destroyTargetOnZeroAbility: 'str'`) | Zero separate positoxin damage pipeline. |

---

### 1.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Stage-gated contagion (*Darkrot* vs. *Dancing Death*) | `if (def.id === 'dancing_death' && stage >= 3)` | `contagious: { enabled, alwaysActive, vectors, minStageIndex, maxStageIndex, contagiousWhileAsymptomatic, transferMode, dcOffset }` on `DnD35AfflictionDefinitionSchema` | **Yes** |
| Asymptomatic carrier on nat `1` | Hardcoded global carrier chance | `DnD35RulesetOptionsSchema.enableAsymptomaticCarrierOnNat1` + `enableDiseaseContagion` (both default `false`) | **Yes** |
| Standard positoxins floor at 1 vs. *Liquid Mortality* destroys undead at 0 STR | `if (def.id !== 'liquid_mortality_positoxin') clamp(1)` | `DnD35AfflictionAbilityDeltaSchema.minimumScore` (canonical name matching `DnD35AbilityLossDelta`) + `onZeroScoreOrDeath.destroyTargetOnZeroAbility` | **Yes** |
| BoED Ravages & Afflictions victim Cha bonus + evil tier bonus | `if (def.kind === 'ravage')` hardcoded math | Existing `targetingAndBypass.requiredTargetTagsAny`, `extraEvilTierBonusDamage`, `addSourceCharismaToDamage` + additive `addTargetCharismaToDamage: boolean` | **Yes** |
| Antimagic & Magic-Infused poisons | `if (def.id === 'creeping_nullscourge')` | `targetingAndBypass.antimagic: true` (suppresses magical immunities, save bonuses, wards & magical restoration) + `bypassImmunityTags: ['poison:nonmagical']` + `cureRequirements.dispellableCasterLevel` | **Yes** |
| Psychic Poisons on Mind-Affecting / Divination casting | `if (spell.id === 'detect_thoughts')` | `reactiveSpellTrigger: { schoolsAny, descriptorsAny, triggerOnPsionics }` on `DnD35AfflictionDefinitionSchema` + `apply_reactive_affliction_ward` spell unit on `psychic_poison.json` | **Yes** |
| *Detect Disease* & *Purify Food and Drink* | `if (spell.id === 'detect_disease')` | Discriminated `SpellEffectUnit` variants `type: 'diagnose_afflictions'` and `type: 'purify_consumables'` in `spell_system.types.ts` / `effect_system.types.ts` | **Yes** |
| Sewer (`damage > Con`) & Insect Cloud fields | `if (fieldType === 'sewer') expose('filth_fever')` | Generic `hazardPayloadId`, `hazardVector`, `hazardDc`, `hazardIntervalTurns`, `hazardTrigger` on `FieldDefinitionSchema` & `environmentalHazard` on `TileDefinitionSchema` / `AreaDefinitionSchema` | **Yes** |

*Hot-loop Zod check:* All campaign/system schemas are parsed strictly at load time (with `resolveDnD35eRulesetOptions` WeakMap-memoized). Zero uncached `.parse()` in turn/field/damage/DAG loops.

---

### 1.4 Cascading Effects & Dependency Check

- **Downward Dependencies (`lint:arch`):**
  - `src/systems/apply.system.ts` and `src/systems/field.system.ts` call only `getActiveRuleset(state)` hooks (strictly Tier 1 → `RulesetContract`, zero Tier 2 imports).
  - `src/rulesets/dnd35e/afflictions/affliction_vectors.ts` imports `affliction_exposure.ts`, `affliction_cure.ts`, `srd_registry.ts`, `ecs_core.ts`, `field.system.ts` — strictly downward, zero circular imports.
  - `src/rulesets/dnd35e/magic/spell_cast_resolver.ts` and `src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts` import `affliction_vectors.ts` — verify `affliction_vectors.ts` NEVER imports `spell_cast_resolver.ts` or `dnd35e_damage_processor.ts`!
- **Save-Schema Compatibility:** All new `FieldDefinition` / `TileDefinition` / `AreaDefinition` / `DnD35RulesetOptions` / `DnD35AfflictionDefinition` fields are optional or defaulted; `ItemComponent.customMetadata` and `StatusProgressionState.asymptomaticCarrier` already serialize via JSON cleanly.
- **Registry Disk Parity (`scripts/run-validator.ts`):** Every new JSON file in `diseases/`, `poisons/`, and `spells/` must be registered in `src/rulesets/dnd35e/system_content_files.ts`, `system_content_spell_ids_c_to_h.ts`, and `system_content_spell_ids_i_to_z.ts`.
- **SSOT & Primitive Fingerprints:** Register `src/rulesets/dnd35e/afflictions/affliction_vectors.ts` in `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts`, and run `bun scripts/recompute-primitive-fingerprints.ts` on both `primitives-console.jsonl` and `primitives-cartridge.jsonl`.
- **Default Campaign Showcase (`public/data/campaigns/default/`):** Add `sewer_filth` (unsanitary `damage_exceeds_con` field for `filth_fever`) and `biting_insect_cloud` (`periodic_tick` swarm field for `red_ache`) to `fields.json`, plus `tainted_waterskin` (carrying pre-contaminated `blinding_sickness` metadata or consumable taint) to `items.json` and tags to `tag_registry.json`.

---

### 1.5 Task-Specific Planning Considerations *(Self-Extending)*

1. **Ordering Trap — `apply.system.ts` Item Deletion vs. `onItemConsumed`:** When a 1-charge ration or waterskin is eaten/drunk, `apply.system.ts:972–981` removes the item from inventory and calls `removeEntity(nextState, consumableEntityId)`. If `onItemConsumed` ran *after* `removeEntity`, `getComponent(state, itemEntityId, ComponentType.Item)` would return `undefined`! **Resolution:** Invoke `activeRuleset.onItemConsumed` immediately *after* `applyItemEffect` / organic nourishment and *before* charge decrement & `removeEntity`.
2. **Ordering Trap — `inAntimagicField` + `itemContrib.immunities` on Mundane vs. Magic Items:** In `dnd35e_dag_adapter.ts`, non-magical items (if any ever grant immunities) shouldn't be stripped by antimagic, whereas magic items (`tags` includes `'magic'`, `'wondrous'`, `'ring'`, `'rod'`, `'staff'`, or `enhancementBonus > 0` or `enhancements.length > 0`) MUST have their immunities suppressed when `contextOverride?.inAntimagicField === true`. **Resolution:** Track `itemContrib.magicImmunities` vs `itemContrib.mundaneImmunities` (or filter by `isMagicItemDef` inside `collectEquippedItemContributions`) so *Periapt of Proof against Poison* is cleanly bypassed by antimagic poisons while innate `Ex` immunities (`Undead`, `Construct`, `Druid` Venom Immunity) remain intact!
3. **Edge Case — `Psychic Poison` Triggering on Self-Cast or Reflected Spells:** Casting *Detect Magic* on oneself or having a spell reflected back should NOT trigger an enemy's psychic poison ward unless the tainted entity/field is actually targeted or occupied by the caster. **Resolution:** Trigger `triggerReactiveSpellAfflictions` for: (a) each `targetId !== casterId` (with `!isReflected`) whose active statuses carry a matching `reactiveAfflictionId`, AND (b) any active `FieldComponent` at `casterPos` or `targetPos` whose `FieldDefinition` carries a psychic-poison `hazardPayloadId` with `reactiveSpellTrigger`!
4. **Edge Case — `Liquid Mortality` Undead Destruction at `STR = 0`:** In `abilities.ts`, `evaluateAbilityCollapseState` only returns `'dead'` when `con === 0` (and `'helpless_paralyzed'` when `str === 0`). Because undead have `con.base === null`, dropping an undead's `str` to `0` normally yields `'helpless_paralyzed'`, NOT `'dead'`. **Resolution:** In `affliction_payload.ts`, after `applyDnD35eAbilityLossToActor`, inspect `affliction.onZeroScoreOrDeath?.destroyTargetOnZeroAbility`: if that ability's effective score is now `<= 0`, set HP to `0`, add `ComponentType.Death`, sync vitality, and log destruction!
5. **Edge Case — `Asymptomatic Carrier` Daily Progression & Contagion Infinite Loops:** An asymptomatic carrier (`asymptomaticCarrier: true`) must NOT take daily damage, must NOT automatically recover on passive daily saves (since they show no symptoms and require diagnosis + cure, OR can only recover via `Remove Disease` / `Heal`), and when transmitting a disease to a healthy recipient, the recipient rolls a normal initial save (never inheriting `asymptomaticCarrier: true` unless they independently roll a natural `1` under `enableAsymptomaticCarrierOnNat1: true`, and `exposeActorToAffliction` already prevents duplicate infection on already-infected actors, eliminating ping-pong loops).

---

## 2. Step-by-Step Concrete Implementation Plan

### Step 1 — Tier 1 Console Contracts, Schemas & Hook Wiring
1. **`src/types/campaign/world.ts`**:
   - Add reusable `EnvironmentalHazardConfigSchema`:
     ```ts
     export const EnvironmentalHazardConfigSchema = z.object({
       payloadId: z.string().min(1),
       vector: z.string().min(1).optional(),
       dc: z.number().int().positive().optional(),
       intervalTurns: z.number().int().positive().optional(),
       trigger: z.enum(['periodic_tick', 'damage_exceeds_con']).default('periodic_tick')
     });
     ```
   - Add optional `environmentalHazard: EnvironmentalHazardConfigSchema.optional()` to `TileDefinitionSchema` and `AreaDefinitionSchema`.
   - Add optional `hazardPayloadId: z.string().min(1).optional()`, `hazardVector: z.string().min(1).optional()`, `hazardDc: z.number().int().positive().optional()`, `hazardIntervalTurns: z.number().int().positive().optional()`, `hazardTrigger: z.enum(['periodic_tick', 'damage_exceeds_con']).optional()` to `FieldDefinitionSchema`.
2. **`src/types/ruleset.types.ts`**:
   - Add two optional hooks on `RulesetContract`:
     ```ts
     readonly onItemConsumed?: (
       state: GameState,
       params: {
         readonly consumerId: EntityId;
         readonly targetId: EntityId;
         readonly itemEntityId: EntityId;
         readonly verb: 'eat' | 'drink' | 'apply';
       }
     ) => GameState;

     readonly onFieldOccupantTick?: (
       state: GameState,
       params: {
         readonly fieldEntityId: EntityId;
         readonly fieldDef: FieldDefinition;
         readonly fieldComponent: FieldComponent;
         readonly occupantId: EntityId;
         readonly interaction?: InteractionChain | undefined;
       }
     ) => GameState;
     ```
3. **`src/systems/apply.system.ts`**:
   - Invoke `getActiveRuleset(nextState).onItemConsumed?.(nextState, { consumerId: intent.entityId, targetId: targetActorId, itemEntityId: consumableEntityId, verb: intent.verb })` right after `applyItemEffect` (before charge decrement & `removeEntity`), and symmetrically on the organic `eat` scavenging path before `removeEntity`.
4. **`src/systems/field.system.ts`**:
   - Inside `processFieldsTick` occupant loop (for living fighter occupants), invoke `getActiveRuleset(nextState).onFieldOccupantTick?.(nextState, { fieldEntityId: entityId, fieldDef: def, fieldComponent: fieldCmp, occupantId, interaction: fieldChain })` whenever `def.hazardPayloadId !== undefined` (and `def.hazardTrigger !== 'damage_exceeds_con'`).

---

### Step 2 — Tier 2 Protocol Keys, Ruleset Options & Affliction Schema Extensions
1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`**:
   - Add `DND35E_TAINT_METADATA_KEY` (`AfflictionId: 'taintedAfflictionId'`, `Vector: 'taintedVector'`, `DcOverride: 'taintedDcOverride'`, `Qualities: 'taintedQualities'`, `SourceEntityId: 'taintedSourceEntityId'`, `ReactiveAfflictionId: 'reactiveAfflictionId'`, `ReactiveDcOverride: 'reactiveDcOverride'`) and `DND35E_DIAGNOSIS_HEAL_DC = 20`.
2. **`src/rulesets/dnd35e/types/system/base_system.types.ts`**:
   - Add two opt-in campaign booleans to `DnD35RulesetOptionsSchema`:
     ```ts
     enableDiseaseContagion: z
       .boolean()
       .default(false)
       .describe('Enable Contagious Disease Contact Transfer'),
     enableAsymptomaticCarrierOnNat1: z
       .boolean()
       .default(false)
       .describe('Natural 1 Initial Save Creates Asymptomatic Carrier')
     ```
3. **`src/rulesets/dnd35e/afflictions/affliction_schemas.ts`**:
   - Extend `DnD35AfflictionAbilityDeltaSchema` with `minimumScore: z.number().int().nonnegative().optional()`.
   - Extend `contagious` with:
     ```ts
     contagious: z.object({
       enabled: z.boolean().default(false),
       alwaysActive: z.boolean().default(false),
       vectors: z.array(DnD35AfflictionVectorSchema).default([]),
       minStageIndex: z.number().int().nonnegative().default(1),
       maxStageIndex: z.number().int().nonnegative().optional(),
       contagiousWhileAsymptomatic: z.boolean().default(true),
       transferMode: z.enum(['unlimited', 'single_touch']).default('unlimited'),
       dcOffset: z.number().int().default(0)
     }).optional()
     ```
   - Extend `targetingAndBypass` with `addTargetCharismaToDamage: z.boolean().default(false)`.
   - Extend `cureRequirements` with `dispellableCasterLevel: z.number().int().positive().optional()`.
   - Extend `onZeroScoreOrDeath` with `destroyTargetOnZeroAbility: AbilityIdSchema.optional()`.
   - Add optional `reactiveSpellTrigger`:
     ```ts
     reactiveSpellTrigger: z.object({
       schoolsAny: z.array(z.string()).default([]),
       descriptorsAny: z.array(z.string()).default([]),
       triggerOnPsionics: z.boolean().default(true)
     }).optional()
     ```
4. **`src/types/components/actor_components.types.ts`**:
   - Add optional `reactiveAfflictionId?: string | undefined` and `reactiveAfflictionDc?: number | undefined` on `ActiveStatusEffect` (pure JSON-serializable, used by *Psychic Poison* wards and any moddable reactive affliction ward).

---

### Step 3 — Ability-Healing Locks & Antimagic Immunity/Save Bypass
1. **`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`**:
   - Distinguish magical vs. mundane item immunities in equipped item collection; when `contextOverride?.inAntimagicField === true`, exclude magical item immunities, `incarnumContrib.immunities`, and `statusSpellImmunities` from `mergedImmunities`.
2. **`src/rulesets/dnd35e/afflictions/affliction_immunity.ts`**:
   - When `affliction.targetingAndBypass.antimagic === true`, bypass magical suspension wards (`Delay Poison` / `Delay Disease` spell wards) so `suspendedByWard` is `false`.
3. **`src/rulesets/dnd35e/afflictions/affliction_payload.ts`**:
   - Extend `resolveContextualAfflictionSaveBonus` with optional `inAntimagicField?: boolean`: forward `inAntimagicField` to `evaluateDnD35eEntityDAG` and `resolveTypedModifiers`, suppressing magical save bonuses (*Cloak of Resistance*, *Bless*, *Resistance*) while keeping base saves, Con, Dwarven racial `+2`, and alchemical *Antitoxin* `+5`.
   - In `applyAfflictionStagePayload`:
     - Support `addTargetCharismaToDamage` (BoED p. 34–35 victim Cha bonus) alongside `addSourceCharismaToDamage`, and refine `extraEvilTierBonusDamage` (`+1` evil undead/elemental, `+2` evil outsider/evil cleric).
     - Pass `minimumScore: term.minimumScore` into `DnD35AbilityLossDelta`.
     - Check `affliction.onZeroScoreOrDeath?.destroyTargetOnZeroAbility`: if that ability's effective score reaches `0`, destroy the target (set HP `0`, attach `ComponentType.Death`, sync vitality, log destruction).
4. **`src/rulesets/dnd35e/afflictions/affliction_cure.ts`**:
   - Extract `isNaturalAbilityHealingBlocked(state, actorId)` checking `initialEffects.preventNaturalAbilityHealing`, `periodicEffects.payload.preventNaturalAbilityHealing`, `grantedTags`, `grippingDegree`, and `DND35E_RULE_KEY.PreventNaturalAbilityHealing`.
   - Extend `checkMagicalAbilityHealingAllowed` to also check `initialEffects.preventMagicalAbilityHealing`, `affDef.targetingAndBypass.antimagic`, and `DND35E_RULE_KEY.PreventMagicalAbilityHealing` from live DAG `ruleOverrides`.
   - Extract `diagnoseActorAfflictions({ state, targetId, observerLabel })` setting `diagnosed: true` on hidden incubating diseases & asymptomatic carriers and returning a structured diagnostic list (`payloadId`, `name`, `stage`, `asymptomaticCarrier`).
   - Upgrade `applyMedicalTreatmentCheckToActor` to diagnose hidden/asymptomatic diseases whenever `healRollTotal >= DND35E_DIAGNOSIS_HEAL_DC` (`20`) OR `healRollTotal >= dc`, while granting `+4 competence` when `healRollTotal >= dc`.
5. **Close Ability-Healing Enforcement Gaps:**
   - `src/rulesets/dnd35e/magic/rest_recovery.ts`: replace inline block at lines 198–220 with `isNaturalAbilityHealingBlocked(nextState, actorId)`.
   - `src/rulesets/dnd35e/magic/spell_cast_effects.ts`: enforce `checkMagicalAbilityHealingAllowed` inside `clears_negative_levels_and_ability_drain` (line 857 — *Restoration* & *Greater Restoration*) so blocked targets do not restore ability damage/drain (while still permitting negative-level clearing if separate, or gating ability damage/drain restoration strictly on `abHealCheck.allowed`).
   - `src/rulesets/dnd35e/combat/pool_ability_resolver.ts`: enforce `checkMagicalAbilityHealingAllowed` before `abilityDamageHealPerStep` (line 1717).
6. **`src/rulesets/dnd35e/afflictions/affliction_exposure.ts` & `affliction_progression.ts`**:
   - Pass `inAntimagicField: def.targetingAndBypass.antimagic` into `evaluateDnD35eEntityDAG` and `resolveContextualAfflictionSaveBonus` for both initial and periodic saves.
   - Grant `'prevent_natural_ability_healing'` and `'prevent_magical_ability_healing'` tags from BOTH `def.initialEffects` and `def.periodicEffects.payload` (plus `'prevent_magical_ability_healing'` whenever `def.targetingAndBypass.antimagic === true`).
   - Implement `asymptomaticCarrier` creation in `exposeActorToAffliction`: when `rulesetOpts.enableAsymptomaticCarrierOnNat1 === true`, `def.kind === 'disease'`, `def.contagious?.enabled === true`, and `saveRes.naturalRoll === 1`, set `asymptomaticCarrier: true`, `suppressPeriodicDamage: true`, `isHiddenUntilOnset: true`, `diagnosed: false` (and in `affliction_progression.ts`, keep asymptomatic carriers asymptomatic with no symptom damage and no passive self-cure until cured).
   - Update `src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts`: when `prog.asymptomaticCarrier === true` and `prog.diagnosed === true`, project `stageLabel = 'Asymptomatic Carrier'`.

---

### Step 4 — Unified Contagion, Environmental Vectors, Tainted Food/Water & Psychic Poison SPOC
1. **`src/rulesets/dnd35e/afflictions/affliction_contagion.ts`**:
   - Evolve into unified SPOC `triggerContagiousAfflictionContactTransfer` (keeping `triggerContagiousPoisonContactTransfer` and `applyGrappleContagiousContactTransfer` as exported wrappers):
     - Path A: Existing Dragon #322 1-touch poisons (`(prog.contagiousChargesRemaining ?? 0) > 0`) — decrements charges to `0`, strips `'contagious'`.
     - Path B: Declarative contagious diseases (`def.contagious?.enabled === true` AND (`def.contagious.alwaysActive === true` OR `rulesetOpts.enableDiseaseContagion === true`)):
       - Verify vector match (`contact` or `contactKind`-compatible vector).
       - Verify stage gate: if `prog.asymptomaticCarrier === true`, check `def.contagious.contagiousWhileAsymptomatic !== false`; otherwise require `prog.stageIndex >= def.contagious.minStageIndex` and (`def.contagious.maxStageIndex === undefined || prog.stageIndex <= def.contagious.maxStageIndex`) and `prog.stage !== 'incubating'` (unless `minStageIndex === 0`).
       - Expose recipient via `exposeActorToAffliction` (`vectorOverride: 'contact'`, optional `dcOffset`).
2. **Create `src/rulesets/dnd35e/afflictions/affliction_vectors.ts`**:
   - `contaminateConsumableItem(state, itemEntityId, params: { afflictionId, vector?, dcOverride?, qualities?, sourceEntityId? })`: stamps `DND35E_TAINT_METADATA_KEY` onto `ItemComponent.customMetadata` (supports single food/water items and containers holding items via `contaminateContainerContents`).
   - `purifyConsumableItems(state, itemEntityIds)`: strips all `DND35E_TAINT_METADATA_KEY` entries and returns `{ state, purifiedCount, purifiedItemIds }`.
   - `onDnD35eItemConsumed(state, params)`: checks `ItemComponent.customMetadata[DND35E_TAINT_METADATA_KEY.AfflictionId]` (and item definition's default `ingestedAfflictionId` if authored via `customMetadata` or tags) and exposes `params.targetId` via `exposeActorToAffliction({ vectorOverride: 'ingested', ... })`.
   - `onDnD35eFieldOccupantTick(state, params)`: evaluates `fieldDef.hazardPayloadId`, respects `fieldDef.hazardIntervalTurns` (`(state.globalTurn % interval) === 0`), and exposes `params.occupantId` via `exposeActorToAffliction`.
   - `checkDnD35eUnsanitaryInjuryExposure(state, victimId, hpDamage)`: when `hpDamage > 0`, reads victim's effective Constitution (`dag.dagResult.abilityBreakdowns?.con?.effectiveScore ?? con.base`); if `hpDamage > effectiveCon`, inspects victim's current tile (`tileDef.environmentalHazard`), active fields at victim's position (`fieldDef.hazardTrigger === 'damage_exceeds_con'`), and current area (`areaDef.environmentalHazard`), and triggers `exposeActorToAffliction` for each matching `damage_exceeds_con` hazard!
   - `triggerReactiveSpellAfflictions(state, params: { casterId, targetIds, spell, casterPos, targetPos })`: inspects target actors' `ActiveStatusEffect.reactiveAfflictionId` and active fields at `casterPos`/`targetPos` whose `hazardPayloadId` resolves to an affliction with `reactiveSpellTrigger`; if `spell.school` matches `schoolsAny` or `spell.descriptors`/`spell.tags` match `descriptorsAny`, exposes `casterId` via `exposeActorToAffliction({ targetId: casterId, vectorOverride: 'spell', ... })`!
   - `executeDetectDiseaseScan(state, casterId, rangeFt)`: scans all creatures within `rangeFt` via `diagnoseActorAfflictions` AND scans all ground/inventory food & water items within `rangeFt` for `DND35E_TAINT_METADATA_KEY.AfflictionId`, logging clear diagnostic messages and marking hidden/asymptomatic diseases `diagnosed: true`.
3. **Wire Tier 2 Call Sites:**
   - `src/rulesets/dnd35e/dnd35e_ruleset.ts`: wire `onItemConsumed: onDnD35eItemConsumed` and `onFieldOccupantTick: onDnD35eFieldOccupantTick`.
   - `src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts`: invoke `checkDnD35eUnsanitaryInjuryExposure(nextState, entityId, hpDamage)` when `hpDamage > 0` and actor is still alive (`newHp > -10` / not dead).
   - `src/rulesets/dnd35e/magic/spell_cast_resolver.ts`: invoke `triggerReactiveSpellAfflictions` when resolving targeted/area spells (before spell effects land, respecting `!isReflected`), and support `dispel_magic` dispelling active magic-infused poisons that declare `cureRequirements.dispellableCasterLevel`.
   - `src/rulesets/dnd35e/skills/dungeon_skill_verbs.ts`: allow `dip` / `apply` of an ingested poison vial onto a food/water item (`tags` includes `'food'`, `'water'`, `'beverage'`, `'ration'`, or `consumable`) to taint it via `contaminateConsumableItem` (consuming 1 poison charge).

---

### Step 5 — Declarative Spell Effect Units (`Detect Disease`, `Purify Food and Drink`, `Psychic Poison`)
1. **`src/rulesets/dnd35e/types/system/spell_system.types.ts` & `effect_system.types.ts` & `spell_cast_units.ts` & `spell_cast_effects.ts`**:
   - Add 3 lean discriminated union variants:
     - `type: 'diagnose_afflictions'` (`rangeFt: number`, `detectTaintedConsumables: boolean`) → calls `executeDetectDiseaseScan`.
     - `type: 'purify_consumables'` (`rangeFt: number`) → cleanses all contaminated food/water items carried by targets or on tiles within `rangeFt` via `purifyConsumableItems`.
     - `type: 'apply_reactive_affliction_ward'` (`afflictionId: string`, `durationTurnsPerLevel?: number`, `dcOverride?: number`) → applies a timed `ActiveStatusEffect` with `reactiveAfflictionId` onto the target (or spawns a timed ward field on the target tile).

---

### Step 6 — Tier 3 Official Splatbook Content Packs & Default Campaign Showcase
Create and register all 23 official JSON files (100% schema-validated, `sourceOrigin: "non_srd"` where splatbook, `"srd"` for *Purify Food and Drink*):

1. **BoED Ravages (`public/data/rulesets/dnd35e/poisons/`, 3 new + existing `golden_ice_ravage`):**
   - `jade_water_ravage.json` (Injury DC 14, 1d4 Wis / 1d4 Int + 1d4 Wis, 350 gp, `addTargetCharismaToDamage: true`, `extraEvilTierBonusDamage: 1`, `requiredTargetTagsAny: ['alignment:evil']`, `bypassImmunityTags: ['poison', 'undead']`)
   - `purified_couatl_venom_ravage.json` (Injury DC 16, 2d4 Str / 4d4 Str, 3,000 gp)
   - `unicorn_blood_ravage.json` (Injury DC 17, 1d3 Str / 1d4 Str, 500 gp)
2. **BoED Afflictions (`public/data/rulesets/dnd35e/diseases/`, all 6 official Table 3-3 entries):**
   - `eternal_torpor_affliction.json` (Contact DC 14, immediate onset, 1d6 Dex)
   - `raging_desire_affliction.json` (Inhaled DC 15, immediate onset, 1d3 Con)
   - `haunting_conscience_affliction.json` (Inhaled DC 16, immediate onset, 1d4 Wis)
   - `consuming_passion_affliction.json` (Contact DC 17, immediate onset, 1d4 Int)
   - `depraved_decadence_affliction.json` (Ingested DC 18, immediate onset, 1d4 Str)
   - `pride_in_vain_affliction.json` (Ingested DC 20, immediate onset, 1d6 Cha)
3. **Libris Mortis Positoxins (`public/data/rulesets/dnd35e/poisons/`, all 7 official Table 4-1 entries):**
   - `gravedust_positoxin.json` (Contact DC 10, 1 Dex drain / 1d4 Dex drain, 100 gp, Craft DC 20, `minimumScore: 1`)
   - `bloodwine_positoxin.json` (Injury/Ingested DC 11, 1d4 Cha dmg / 2d4 Cha dmg, 250 gp, Craft DC 22, `minimumScore: 1`)
   - `boneshard_paste_positoxin.json` (Contact DC 13, 1 Str drain / 1d4 Str drain, 750 gp, Craft DC 26, `minimumScore: 1`)
   - `celestial_essence_positoxin.json` (Injury DC 14, 1d6 Wis dmg / 2d6 Wis dmg, 400 gp, Craft DC 28, `minimumScore: 1`)
   - `sunlight_oil_positoxin.json` (Contact DC 16, 1d3 Str drain / 1d3 Dex drain + 1d3 Str drain, 1,300 gp, Craft DC 32, `minimumScore: 1`)
   - `lichbane_positoxin.json` (Injury DC 17, 1 Int/Wis/Cha drain / 1d4 Int/Wis/Cha dmg, 650 gp, Craft DC 34, `minimumScore: 1`)
   - `liquid_mortality_positoxin.json` (Injury DC 20, 1d4 Str drain / 2d4 Str drain, 1,250 gp, Craft DC 40, **no `minimumScore`**, `onZeroScoreOrDeath: { destroyTargetOnZeroAbility: 'str' }`)
4. **Drow of the Underdark Magic-Infused & Antimagic Poisons (`public/data/rulesets/dnd35e/poisons/`, 4 official Table 4-4 entries):**
   - `creeping_nullscourge.json` (Injury DC 25, Craft DC 28, 1,000 gp, `targetingAndBypass.antimagic: true`, `preventMagicalAbilityHealing: true`, `preventNaturalAbilityHealing: true`, `dispellableCasterLevel: 12`)
   - `the_calling_poison.json` (Ingested DC 20, 2d6 Con / 2d6 Con, 2,000 gp, `magicClass: 'su'`, `bypassImmunityTags: ['poison:nonmagical']`, `dispellableCasterLevel: 10`)
   - `slowswarming_poison.json` (Ingested DC 25, 1d2 Con + 1d6 Cha / 1d2 Con, 1,200 gp, `magicClass: 'su'`, `bypassImmunityTags: ['poison:nonmagical']`, `dispellableCasterLevel: 12`)
   - `swarming_spiderbite_poison.json` (Ingested DC 22, 1d6 Con / 2d6 Con, 1,800 gp, `magicClass: 'su'`, `bypassImmunityTags: ['poison:nonmagical']`, `dispellableCasterLevel: 11`)
5. **Book of Vile Darkness Psychic Poisons (`public/data/rulesets/dnd35e/poisons/` + `spells/`):**
   - `psychic_poison_darin_tasith.json` (Will DC 18, 1d6 Int / 1d6 Int, `reactiveSpellTrigger: { schoolsAny: ['divination'], descriptorsAny: ['mind_affecting'], triggerOnPsionics: true }`)
   - `psychic_poison_karadrach.json` (Will DC 18, 1d6 Wis / 2d6 Wis)
   - `psychic_poison_estadrach.json` (Will DC 20, 1d8 Wis / 2d8 Wis)
   - `psychic_poison_stradda.json` (Will DC 18, 1d6 Cha / 1d6 Cha)
   - `spells/psychic_poison.json` (4th-level Cleric/Sorcerer/Wizard Abjuration [Evil], `apply_reactive_affliction_ward`)
6. **Stage-Gated Contagious Diseases (`public/data/rulesets/dnd35e/diseases/`):**
   - `darkrot.json` (Contact/Injury DC 15, 1d3 days, 1d4 Con + 1d2 Str, `contagious: { enabled: true, alwaysActive: true, vectors: ['contact'], minStageIndex: 1 }`)
   - `dancing_death.json` (Contact/Inhaled DC 16, 1d3 days, 1d4 Dex + 1d2 Con, `contagious: { enabled: true, alwaysActive: true, vectors: ['contact'], minStageIndex: 1, maxStageIndex: 2 }`)
7. **Diagnostic & Purification Spells (`public/data/rulesets/dnd35e/spells/`):**
   - `detect_disease.json` (0-level Cleric/Druid/Paladin Divination, 60 ft cone, `diagnose_afflictions`)
   - `purify_food_and_drink.json` (0-level Cleric/Druid Transmutation, `purify_consumables`)
8. **Register all new IDs** in `system_content_files.ts`, `system_content_spell_ids_c_to_h.ts`, `system_content_spell_ids_i_to_z.ts`.
9. **Default Campaign Showcase (`public/data/campaigns/default/`):**
   - Add `sewer_filth` (`hazardPayloadId: 'filth_fever'`, `hazardTrigger: 'damage_exceeds_con'`) and `biting_insect_cloud` (`hazardPayloadId: 'red_ache'`, `hazardVector: 'swarm'`, `hazardIntervalTurns: 1`) to `fields.json`.
   - Add `waterskin` (clean beverage consumable) to `items.json` and register `env:unsanitary`, `beverage`, `swarm` tags in `tag_registry.json`.

---

### Step 7 — Authentic Live-Pipeline Test Suite (Zero Fuzzy Regex/String Matching)
Add two focused live-pipeline test files under `tests/dnd35e/afflictions/`:
1. **`tests/dnd35e/afflictions/contagion_environmental_vectors.test.ts`**:
   - **Opt-In Contagion & Stage Gating:** Live hydrated Monk/Fighter/Cleric actors: verify standard SRD *Filth Fever* does NOT spread when `enableDiseaseContagion: false`, spreads when `enableDiseaseContagion: true`; verify *Darkrot* spreads across active stages (`alwaysActive: true`); verify *The Dancing Death* spreads at Stage 1–2 and STOPS spreading once it reaches Stage 3 (`maxStageIndex: 2`).
   - **Asymptomatic Carrier on Nat 1:** Enable `enableAsymptomaticCarrierOnNat1: true`, force nat `1` initial save → verify `asymptomaticCarrier: true`, `isHiddenUntilOnset: true`, `diagnosed: false`, zero periodic ability damage after multi-day `O(stages)` time advance, yet still infects a contact recipient; verify `Heal DC 20` and `Detect Disease` reveal and mark `diagnosed: true` (`stageLabel === 'Asymptomatic Carrier'`).
   - **Tainted Food/Water & Purify Food and Drink:** Contaminate a `waterskin` / `food_ration` via `dip`/`contaminateConsumableItem` with `blinding_sickness` (or `arsenic`); verify `Detect Disease` detects the tainted item; verify `processApplyIntent({ verb: 'drink' })` exposes consumer via `ingested` vector BEFORE entity removal; verify casting `purify_food_and_drink` strips all taint so drinking afterward causes zero exposure.
   - **Environmental Sewer (`damage > Con`) & Insect Cloud Fields:** Spawn `sewer_filth` field; deal damage `<= Con` (no exposure) vs. damage `> Con` via live `processDnD35eDamage` (triggers `filth_fever` exposure); spawn `biting_insect_cloud` field and run `processFieldsTick` (triggers `red_ache` swarm exposure); JSON save/load round-trip preserves asymptomatic carriers and tainted item metadata.
2. **`tests/dnd35e/afflictions/exotic_splatbook_toxins.test.ts`**:
   - **BoED Ravages & Afflictions:** Verify `jade_water_ravage` and `eternal_torpor_affliction` leave Good/Neutral actors completely unaffected, harm Evil actors with target Cha bonus + Evil Outsider `+2` tier bonus, and bypass poison immunity.
   - **Libris Mortis Positoxins:** Verify `gravedust_positoxin` / `boneshard_paste_positoxin` leave living humanoids unaffected, bypass Undead `CON: null` & poison immunity, drain Undead stats down to `minimumScore: 1` (never 0), whereas `liquid_mortality_positoxin` drains Undead STR all the way to `0` and destroys the Undead (`ComponentType.Death`).
   - **Antimagic & Magic-Infused Poisons + Ability-Healing Locks:** Equip *Periapt of Proof against Poison* + *Cloak of Resistance +5* + cast *Delay Poison* on a Fighter; verify `creeping_nullscourge` (`antimagic: true`) bypasses the Periapt, Delay Poison, and Cloak of Resistance bonus (while still honoring nonmagical Dwarven `+2` / *Antitoxin* `+5` and innate Undead/Construct immunity); verify `prevent_natural_ability_healing` blocks 8-hour rest ability recovery AND `prevent_magical_ability_healing` blocks *Lesser Restoration*, *Restoration*, and restoration pool abilities until cured! Also verify `the_calling_poison` (`bypassImmunityTags: ['poison:nonmagical']`) bypasses mundane poison immunity.
   - **Book of Vile Darkness Psychic Poisons:** Cast `psychic_poison` ward onto a defender; have an enemy Wizard cast a non-mind-affecting/non-divination spell (*Magic Missile*) → no trigger; then cast *Detect Thoughts* (divination) or a `mind_affecting` spell targeting the warded defender → triggers `psychic_poison_darin_tasith` Will save against the **caster**, inflicting Intelligence damage on failure!

---

### Step 8 — Phase 4 Verification, SSOT Sync & Audit
1. Update `docs/ssot/ssot_dnd35e.json` with `affliction_vectors.ts` and `docs/MILESTONES.md` (mark Milestone 234 complete).
2. Run `bun scripts/map-codebase.ts` and `bun scripts/recompute-primitive-fingerprints.ts` on both `primitives-console.jsonl` and `primitives-cartridge.jsonl`.
3. Run all 8 stages of `bash ./verify.sh` (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`) and co-execute `compile_applet` + `lint_applet` until 0 errors.

---

*Awaiting explicit user approval before modifying any codebase files.*
