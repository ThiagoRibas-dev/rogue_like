# Milestone 254b — Console Targeting/Transaction Primitives, Polymorphic Pool Action & Capability Units, Magic Rule #22 & Psionics `effectUnits` (Phase 2 Implementation Plan)

> **Milestone Spec:** `docs/MILESTONES.md` — **Phase 66**, **Milestone 254b** (`Task 254b.1`, `Task 254b.2`, `Task 254b.3`).
> **Confirmed Research:** `docs/research_notes.md` (**Pass 2**; covers bugs **`B5`**, **`B6`**, Tier 2 **`B10`**, plus multi-Z `targetingMode` preservation and ADR **Decision 36** Option B).
> **Rules Enforced:** `AGENTS.md` Rules #12 (zero `any`), #13 (zero magic gameplay literals), #16 (Console-first composition), #17 (modifiers/overrides over content branches), #19 (`sourcePath` provenance), #21 (generic mechanisms & self-contained polymorphic `unit.doThing` objects), #22 (`Validate → Execute → Commit`), §3 (`exactOptionalPropertyTypes: true`, exhaustive switches with `assertNever`), §8 (downward acyclic dependencies, modular file sizes).

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (Section 1)
- [x] **SPOC & Reuse Table + Old-Brain Eviction** (Section 2)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (Section 3)
- [x] **Step-by-Step Concrete Design & Code Snippets** (Section 4)
- [x] **Cascading Effects & Dependency Check** (Section 5)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 6)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 7)

---

## 1. Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design

Testing every Tier 1 Console primitive and Tier 2 polymorphic unit against real TypeScript signatures, `depcruise` dependency direction, and `lint:orphans` constraints:

| Primitive / Unit | Still the Right Design at Code Level? | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| **Tier 1 `src/systems/targeting_primitives.ts`** (`enterTargetingMode`, `pickLivingTargetAtPosition`, `collectTargetsInScope`) | **Yes.** A ~150-LOC pure leaf (imports only `ecs_core`, `ecs_spatial`, `message.system`, `faction`, `types/`) consolidates 9 hand-rolled `targetingMode` sites (fixing multi-Z `z: pos.z` drops at 7 of them) and 6 target-selection loops across Tier 1 & Tier 2 with zero cycles. | `enterTargetingMode(state, actorId, spec)` reads `Position`, preserves `z`, clamps `maxRangeTiles`, sets `targetingMode`, and logs `promptMessage`. `pickLivingTargetAtPosition` selects a living/structural occupant by mode. `collectTargetsInScope` enumerates targets in `self \| single_creature \| creature \| ally \| enemy \| area` using an optional injected `distanceFn` (defaulting to Console grid distance). | Does **not** absorb D&D 3.5e spell AoE templates (`cone`/`line`/`wall` + *Sculpt Spell* + `target_category_filter.ts` creature-type filters). |
| **Tier 1 `canConsumeResourcePool`** (`src/core/ecs/ecs_lifecycle.ts`) + **`runValidatedAction`** (`src/systems/effects/action_transaction.ts`) | **Yes.** `canConsumeResourcePool` (~15 LOC) adds the missing read-only sibling to `consumeResourcePool`; `runValidatedAction` (~45 LOC pure functional leaf) enforces Rule #22 structurally so `commit` is unreachable when `validate` or `execute` fails. | `canConsumeResourcePool(state, entityId, poolId, amount)` returns `{ allowed, resolvedKey?, entry? }` without mutating state. `runValidatedAction({ state, validate, execute, commit })` runs `validate(state)` → if `!ok` returns failure state; runs `execute(state, plan)` on clean state → if `!result.success` returns `result` verbatim (preserving floating text/logs); runs `commit(result.state, plan, result)` only on success. | Does **not** swallow in-fiction D&D 3.5e RAW mid-cast roll failures (ASF/Concentration/Truespeak/SR): those occur *after* target/preflight validation succeeds (see Section 7 Q1). |
| **Tier 2 `PoolActionDescriptorUnit` → `PoolActionUnit`** (`combat/pool_action_descriptors.ts` + `combat/pool_actions/*` + `combat/pool_ability_resolver.ts`) | **Yes.** Splitting pure descriptor methods (`isUnlimitedUses`, `resolveFuelSpec`, `resolveTargeting`, `activationSurface`, `reactionFamily`) into a zero-cycle leaf and composing `{ ...descriptor, validate, execute, commit? }` into full `PoolActionUnit` objects lets **every** caller (`ledger_resource_pools`, `dnd35e_ui_hotbar`, `ability_handlers_tactical`, `immediate_reactions`, `pool_ability_resolver`) call `unit.doThing(...)` directly with zero `if (action.kind === ...)` branches and zero `depcruise` cycles. | Compile-time exhaustive `Record<DnD35PoolActionDescriptor['kind'], ...>` maps ensure adding a 37th `PoolAction` kind forces TypeScript to require its descriptor & executor unit immediately. `pool_ability_resolver.ts` shrinks from 3,901 LOC to ~260 LOC and preserves all existing exported symbols. | Does **not** refactor `immediate_reactions.ts` / `lethal_interception.ts` / `roll_intervention.ts` internal reaction policy engines (reserved for `M254c`). |
| **Tier 2 `CapabilityUnit`** (`modifiers/capability_units.ts`, re-exported as `CAPABILITY_RULES` from `magic/spellcasting.ts`) | **Yes.** Placing `CAPABILITY_UNITS` in a leaf under `modifiers/` breaks the `modifiers/provenance.ts` → `stacking_engine.ts` → `magic/spellcasting.ts` cycle risk cleanly. Callers invoke `cap.isSuppressedInAntimagic(inAmf)`, `cap.checksSpellResistance(allowsSr)`, `cap.isDispellable()`, `cap.requiresComponents(isSla)`, `cap.validateKeyAbility(score, level)` with zero `classification ===` / `origin ===` conditionals. | Accepts `CapabilityClassification` (`'spell' \| 'sp' \| 'su' \| 'ex'`) or optional `StatModifier['origin']` (`isOriginSuppressedByAntimagic`). Fixes `pact_magic.ts:257` `'ex' → 'sp'` bug cleanly. | Does **not** conflate spell-specific penalty stripping (`m.origin === 'spell'` in `spell_cast_effects.ts:1002, 1088` for *Remove Curse*-style dispels of spell penalties) with Antimagic suppression. |
| **Tier 2 Alternate Magic Units & Additive `power.effectUnits`** (`shadow_magic.ts`, `truename_magic.ts`, `pact_magic_dag.ts`, `psionics_resolver.ts`, `psionics_system.types.ts`) | **Yes.** Polymorphic units (`SHADOW_MYSTERY_CATEGORY_UNITS`, `TRUENAME_LEXICON_UNITS`, `PACT_AUGMENTATION_UNITS`) eliminate `if/switch` cascades; additive `power.effectUnits` composes directly onto `applyResolvedSpellEffectsToTarget` so `M255.3` XPH powers author 100% in JSON. | `power.effectUnits` is optional (defaults `[]`). Placement/field/summon units run once before target iteration; target units run after PR & live-DAG Save checks, passing `saveResultByUnitId` and mapped metapsionic flags. | Does **not** delete or rewrite existing flat fields on the 42 shipped SRD psionic powers. Does **not** merge Vancian/Psionic/Pact/Shadow/Truename into one mega-resolver. |
| **Tier 2 Generic Tiered Race Synthesizer, `FEAT_SLOT_POLICIES`, `classifyDnD35eItemRole` & `resolveClassSpellAcquisitionMode`** | **Yes.** `synthesizeRaceFromProgressionTier` reads `creatureTypes[raceDef.creatureType]` (including new optional `defaultStageTableId`) so any tiered monster race synthesizes with zero `dragon`/`elemental` branches across all 5 files. `FEAT_SLOT_POLICIES[poolType].allowsFeat(featDef, slot)` replaces `switch (slot.poolType)` and evicts `WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS`. | Thin wrappers `synthesizeDragonFromRaceTier`, `synthesizeTrueDragonArchetype`, `synthesizeElementalFromRaceTier`, `synthesizeElementalArchetype` delegate directly to `synthesizeRaceFromProgressionTier` for 100% backward compatibility. | Does **not** remove optional `tierSynthesizerKind` from `DnD35RhdProgressionSchema` (keeps existing race JSONs valid without mass churn). |

---

## 2. SPOC & Reuse Table + Old-Brain Eviction

Tier 1 Console primitives (**Step 1**) and Tier 2 leaf SPOCs (**Step 2**) are created **first**, before any callers are migrated.

| Operation / Concern | Canonical SPOC Unit (Create / Extend / Reuse) | Call Sites Routed Through It | Old-Brain Eviction / Duplication Prevented |
| --- | --- | --- | --- |
| **Targeting mode entry** | **Create (Tier 1)** `enterTargetingMode` (`src/systems/targeting_primitives.ts`) | **Tier 1:** `targeting.system.ts:51`, `companion_commands.system.ts:1322`<br>**Tier 2:** `ability_handlers_combat.ts` (3 sites), `ability_handlers_alt_magic.ts` (3 sites), `ability_handlers_tactical.ts`, `spell_cast_resolver.ts:2019`, `sla_resolver.ts:152`, `incarnum.ts:940`, `psionics_resolver.ts:228` | Evicts `enterAbilityTargetingMode` (`ability_handlers_alt_magic.ts:42`) and 8 hand-rolled `targetingMode` blocks; fixes 7 multi-Z `z: pos.z` omissions. |
| **Spatial target picking & scope enumeration** | **Create (Tier 1)** `pickLivingTargetAtPosition`, `collectTargetsInScope` (`src/systems/targeting_primitives.ts`) | **Tier 1:** `targeting.system.ts:117, 204`<br>**Tier 2:** `ability_handlers_combat.ts`, `ability_handlers_alt_magic.ts:268`, `alternate_magic_helpers.ts:97`, `ability_handlers_tactical.ts` | Evicts local `pickLivingTargetAtPos` (`ability_handlers_combat.ts:29`, kept as re-export only if external callers exist; verified internal-only to `cartridge/`) and inline `collectTargetEntityIds` (`alternate_magic_helpers.ts:97`). |
| **Read-only pool validation + Rule #22 transactions** | **Extend (Tier 1)** `canConsumeResourcePool` (`src/core/ecs/ecs_lifecycle.ts`) + **Create (Tier 1)** `runValidatedAction` (`src/systems/effects/action_transaction.ts`) | `pool_ability_resolver.ts`, `psionics_resolver.ts`, `pact_magic.ts`, `shadow_magic.ts`, `truename_magic.ts`, `wish_effect_resolver.ts` | Evicts premature charge/PP/XP/cooldown/Law-of-Resistance deductions (**`B5`**, **`B6`**) and `actionBudget: undefined` hacks (`psionics_resolver.ts:518`, `spell_cast_resolver.ts:1037`). |
| **Damage queue append in Psionics** | **Reuse (Tier 1 M254a)** `queueDamageInstance` (`src/systems/combat/damage_queue.ts`) | `magic/psionics_resolver.ts:80` (`queuePsionicDamage`) | Evicts inline `ComponentType.Damage` get/spread/add boilerplate. |
| **36-kind `PoolAction` metadata & execution** | **Create (Tier 2)** `POOL_ACTION_DESCRIPTORS` (`combat/pool_action_descriptors.ts`) + `POOL_ACTION_UNITS` (`combat/pool_actions/*`) + `pool_ability_resolver.ts` facade | `pool_ability_resolver.ts`, `ledger_resource_pools.ts`, `dnd35e_ui_hotbar.ts`, `ability_handlers_tactical.ts`, `immediate_reactions.ts`, `roll_intervention.ts`, `lethal_interception.ts`, `combat_acf_riders.ts`, `sense_resolver.ts`, `dnd35e_dag_adapter.ts` | Evicts 36-case `switch (poolAction.kind)` monolith (`B5`), `ledger_resource_pools.ts` drift (`B10`), duplicated hotbar/tactical targeting switches, and hardcoded `t.trackId === 'monk'` (`L3799`). |
| **Ex/Su/Sp/Spell laws & Antimagic** | **Create (Tier 2 leaf)** `CAPABILITY_UNITS`, `getCapabilityUnit`, `isOriginSuppressedByAntimagic` (`modifiers/capability_units.ts`, re-exported as `CAPABILITY_RULES` from `magic/spellcasting.ts`) | `spellcasting.ts`, `modifiers/provenance.ts`, `ac_breakdown.ts`, `stacking_engine.ts`, `dnd35e_dag_adapter.ts:938`, `templates.ts:738`, `spell_cast_resolver.ts`, `spell_cast_components.ts`, `pact_magic.ts:257`, `alternate_magic_helpers.ts:225` | Evicts 19 ad-hoc `classification ===`/`origin ===` checks and fixes `pact_magic.ts:257` `'ex' → 'sp'` bug (`B10`). |
| **Scaling range, DAG saves, Spell budget, Shared Zod enums** | **Create (Tier 2 leaves)** `computeScalingRangeFt` (`magic/magic_range.ts`), `resolveActorSaveModifierFromDAG` (`combat/save_modifier_helper.ts`), shared enums in `types/system/base_system.types.ts`; **Reuse** `consumeActionCostFromBudget` (`action_economy.ts`) | `spell_cast_helpers.ts`, `ability_handlers_alt_magic.ts`, `psionics_resolver.ts`, `alternate_magic_helpers.ts`, 10+ `types/system/*.ts` files | Evicts `computeMysteryRangeFt`, `resolvePowerRangeTiles`, `computeSaveModifier`, `resolveSaveModifierForEntity`, inline swift/full-round/standard pip math in `consumeSpellActionBudget`, and 20+ repeated save/action Zod enums. |
| **Alternate Magic category/lexicon/augmentation dispatch** | **Create (Tier 2 units)** `SHADOW_MYSTERY_CATEGORY_UNITS`, `TRUENAME_LEXICON_UNITS`, `PACT_AUGMENTATION_UNITS` | `shadow_magic.ts`, `truename_magic.ts`, `pact_magic_dag.ts` | Evicts 3 multi-branch `if/switch` cascades. |
| **Tiered race synthesis & stage table resolution** | **Create (Tier 2)** `synthesizeRaceFromProgressionTier`, `resolveRaceDefaultStageTableId` (`families/tiered_race_synthesizer.ts`) | `race_hydrator.ts`, `dragon_synthesizer.ts` (thin wrapper), `elemental_synthesizer.ts` (thin wrapper), `dnd35e_spawn_hydrator.ts:158`, `builder_hydrator_creation.ts:480` | Evicts hardcoded `dragon`/`elemental` chassis/senses/stageTable branches across 5 files. |
| **Feat slot eligibility, Item role, Spell acquisition mode, Affliction stragglers** | **Extend** `FEAT_SLOT_POLICIES` (`builder/builder_feats.ts`); **Create (Tier 2 leaves)** `classifyDnD35eItemRole` (`equipment/item_role.ts`), `resolveClassSpellAcquisitionMode` (`magic/spell_acquisition_mode.ts`); **Reuse** `resolveAfflictionBehaviorProfile` (`afflictions/affliction_profile.ts`) | `builder_feats.ts`, `builder_core.ts`, `dnd35e_equipped_item_dag.ts`, `spell_subtarget.ts`, `special_materials.ts`, `invariant_enforcement.ts`, `action_budget_hydration.ts`, `dnd35e_ui_projection.ts`, `channel_spell.ts`, `ledger_features_spells.ts`, `builder_spell_eligibility.ts`, `builder_prereq_helpers.ts`, `spellbook_loot.ts`, `spell_cast_effects.ts:1211` | **Old-Brain Eviction:** Deletes `WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS` (0 test callers), 7 inline `isShield`/`isArmor`/`isWeapon` checks, duplicate `spellAcquisitionMode` logic, and the 2 post-M234 `affDef.kind ===` stragglers. |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Imperative Shortcut | Chosen Generic / Polymorphic Unit / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Targeting & spatial selection** | Hand-rolling `targetingMode` and tile loops inside each Cartridge ability handler | Tier 1 Console `enterTargetingMode` + `pickLivingTargetAtPosition` + `collectTargetsInScope`; `PoolActionDescriptorUnit.resolveTargeting` composes directly onto them | **Yes.** New abilities inherit multi-Z targeting and scope filtering automatically. |
| **Pool Action unlimited uses, fuel pools, targeting & execution** | 75+ scattered `if (poolAction.kind === ...)` checks + passive flag cascades | Polymorphic `PoolActionDescriptorUnit` → `PoolActionUnit` (`unit.isUnlimitedUses(a)`, `unit.resolveFuelSpec(a)`, `unit.resolveTargeting(...)`, `unit.validate`, `unit.execute`) composed on Tier 1 `runValidatedAction` | **Yes.** Any JSON pool using any of the 36 kinds shares 100% consistent ledger, hotbar, tactical, and execution behavior. |
| **Stunning Fist full daily progression** | `tracks.filter((t) => t.trackId === 'monk')` (`pool_ability_resolver.ts:3799`) | Canonical `scalingPoolContribution: { poolId: "stunning_fist_full_progression_level", multiplier: 1, offset: 0, minClassLevel: 1 }` on `monk.json` → `featureDetails.unarmed_strike` (never replaced by ACFs) + `DND35E_SCALING_POOL_KEY.StunningFistFullLevel` | **Yes.** Any modded martial class or prestige class declares the same `scalingPoolContribution` in JSON. |
| **Ex / Su / Sp / Spell laws** | `ability.abilityType === 'su' ? 'su' : 'sp'` (`pact_magic.ts:257`) & 19 inline `origin ===` / `classification ===` checks | Polymorphic `CAPABILITY_UNITS[cls]` (`cap.isSuppressedInAntimagic(inAmf)`, `cap.checksSpellResistance(allowsSr)`, `cap.requiresComponents(isSla)`, `cap.validateKeyAbility(score, lvl)`) | **Yes.** Extraordinary vestige powers bypass AMF & SR out of the box. |
| **Complex XPH Psionic Powers (`M255.3`)** | Adding more flat fields (`summonRaceId`, `fieldType`, `teleportRangeFt`, etc.) to `psionics_resolver.ts` | Additive `effectUnits: z.array(DnD35SpellEffectUnitSchema).default([])` on `DnD35PsionicPowerDefinitionSchema` delegating to `applyResolvedSpellEffectsToTarget` | **Yes.** *Astral Construct*, *Energy Wall*, *Dimension Door*, *Dispel Psionics*, *Dominate*, *Metamorphosis* author purely in JSON. |
| **Tiered monster synthesis & default aging table** | `if (kind === 'dragon') ... else if (kind === 'elemental') ...` across 5 files | `synthesizeRaceFromProgressionTier` reads `creatureTypes[raceDef.creatureType]` (chassis, `traitBundles[].grantedSenses`, optional `defaultStageTableId?: string` on `DnD35CreatureTypeEngineSchema` set on `dragon.json` & `elemental.json`) | **Yes.** Any new tiered monster family (*Inevitables*, *Linnorms*, *Slaadi*) synthesizes from `races/<id>.json` + `creature_types/<type>.json` with zero `.ts` edits. |
| **Wizard bonus feat eligibility** | Hardcoded 9-ID `WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS` + `switch (slot.poolType)` | Polymorphic `FEAT_SLOT_POLICIES[slot.poolType].allowsFeat(featDef, slot)` matching `featCategory === 'item_creation'`, `metamagicDescriptor !== undefined`, or `grantedTags.includes('feat:wizard_bonus')` | **Yes.** All 11 existing item-creation feats plus any modded item-creation or spell-mastery feat qualify automatically. |
| **Spell-delivered poison DC & ravage lookup** | `affDef?.kind === 'poison'` (`spell_cast_effects.ts:1211`) & `p.kind === 'ravage'` (`invariant_enforcement.ts:1071`) | `resolveAfflictionBehaviorProfile(affDef).baseStatusId === 'poison'` and `resolveAfflictionBehaviorProfile(def).effectTags.includes('effect:ravage')` | **Yes.** Custom afflictions overriding `behaviorProfile` work seamlessly. |

*Canonical Schema / Hot-Loop Check:* All new Zod fields (`effectUnits` default `[]`, `defaultStageTableId` optional) are validated strictly at load time in `loader.ts` / `dnd35e_validator.ts` — zero uncached `.parse()` in turn/DAG/render loops, zero alias sprawl.

---

## 4. Step-by-Step Concrete Design & Code Snippets

### Step 1 — Tier 1 Console Primitives (Targeting, Spatial Selection, Pool Preflight & Rule #22 Transactions)

1. **`src/systems/targeting_primitives.ts` *(new acyclic leaf, ~150 LOC)***:
   Imports only `ecs_core.ts`, `ecs_spatial.ts`, `message.system.ts`, `faction.ts`, and `types/`.
   ```ts
   export interface EnterTargetingModeSpec {
     readonly maxRangeTiles?: number | undefined;
     readonly radius?: number | undefined;
     readonly context: TargetingContext;
     readonly promptMessage: string;
     readonly initialPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
     /** Returned as `{ state, success }` (default `true` for UseAbility flows; `false` for ToggleTargetingIntent). */
     readonly returnSuccess?: boolean | undefined;
   }

   export function enterTargetingMode(
     state: GameState,
     actorId: EntityId,
     spec: EnterTargetingModeSpec
   ): { readonly state: GameState; readonly success: boolean } {
     const pos = spec.initialPos ?? (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined);
     if (!pos) return { state, success: false };
     const nextState = addMessage(
       {
         ...state,
         targetingMode: {
           active: true,
           x: pos.x,
           y: pos.y,
           ...((pos.z ?? 0) !== 0 ? { z: pos.z } : {}),
           ...(spec.radius !== undefined ? { radius: spec.radius } : {}),
           ...(spec.maxRangeTiles !== undefined ? { maxRangeTiles: Math.max(1, spec.maxRangeTiles) } : {}),
           context: spec.context
         }
       },
       spec.promptMessage,
       MessageLogCategory.System
     );
     return { state: nextState, success: spec.returnSuccess ?? true };
   }

   export type TargetPickMode = 'hostile_first' | 'hostile_only' | 'ally_only' | 'hostile_or_structural';

   export function pickLivingTargetAtPosition(
     state: Readonly<GameState>,
     actorId: EntityId,
     pos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
     mode: TargetPickMode
   ): EntityId | undefined { /* ... */ }

   export type TargetScopeKind = 'self' | 'single_creature' | 'ally' | 'enemy' | 'area' | 'creature' | 'object';

   export function collectTargetsInScope(
     state: Readonly<GameState>,
     actorId: EntityId,
     scope: TargetScopeKind,
     targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
     areaRadius: number,
     distanceFn?: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => number
   ): ReadonlyArray<EntityId> { /* ... */ }
   ```
   - Wire `src/systems/targeting.system.ts` (`processToggleTargetingIntent`, `processFireAimedIntent`) and `src/systems/companion_commands.system.ts:1319` (`enterTargetingMode`) directly onto this Console primitive.

2. **`src/core/ecs/ecs_lifecycle.ts` *(extend)***:
   Add read-only `canConsumeResourcePool` immediately above `consumeResourcePool`:
   ```ts
   export function canConsumeResourcePool(
     state: Readonly<GameState>,
     entityId: EntityId,
     poolId: string,
     amount = 1
   ): { readonly allowed: boolean; readonly resolvedKey?: string | undefined; readonly entry?: ResourcePoolEntry | undefined } {
     const resolved = resolveResourcePoolEntry(state, entityId, poolId);
     if (!resolved || resolved.entry.current < amount) {
       return { allowed: false };
     }
     return { allowed: true, resolvedKey: resolved.resolvedKey, entry: resolved.entry };
   }
   ```

3. **`src/systems/effects/action_transaction.ts` *(new acyclic leaf, ~50 LOC)***:
   ```ts
   export type ActionValidationResult<TPlan> =
     | { readonly ok: true; readonly plan: TPlan }
     | { readonly ok: false; readonly state: GameState };

   export interface ValidatedActionSpec<TPlan, TExec extends { readonly state: GameState; readonly success: boolean }> {
     readonly state: GameState;
     readonly validate: (state: GameState) => ActionValidationResult<TPlan>;
     readonly execute: (cleanState: GameState, plan: TPlan) => TExec;
     readonly commit: (executedState: GameState, plan: TPlan, execResult: TExec) => GameState;
   }

   /** Structural Rule #22 Validate → Execute → Commit Console transaction primitive. */
   export function runValidatedAction<TPlan, TExec extends { readonly state: GameState; readonly success: boolean }>(
     spec: ValidatedActionSpec<TPlan, TExec>
   ): TExec | { readonly state: GameState; readonly success: false } {
     const validation = spec.validate(spec.state);
     if (!validation.ok) {
       return { state: validation.state, success: false };
     }
     const execResult = spec.execute(spec.state, validation.plan);
     if (!execResult.success) {
       return execResult;
     }
     return { ...execResult, state: spec.commit(execResult.state, validation.plan, execResult) };
   }
   ```

---

### Step 2 — Tier 2 Shared Leaf Primitives & Canonical Zod Enums

1. **`src/rulesets/dnd35e/types/system/base_system.types.ts`:**
   Export canonical shared Zod enums and replace 20+ inline copies across `types/system/*.ts`:
   - `DnD35SaveTypeSchema = z.enum(['fort', 'ref', 'will'])`
   - `DnD35OptionalSaveTypeSchema = z.enum(['none', 'fort', 'ref', 'will'])`
   - `DnD35ActionCostSchema = z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none'])`
   - `DnD35ActiveActionCostSchema = z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free'])`

2. **`src/rulesets/dnd35e/modifiers/capability_units.ts` *(new acyclic leaf, ~120 LOC)***:
   Polymorphic `CapabilityUnit` registry (`cap.doThing(...)`) + `isOriginSuppressedByAntimagic`:
   ```ts
   export interface CapabilityUnit {
     readonly classification: CapabilityClassification;
     readonly suppressedByAntimagic: boolean;
     readonly subjectToSpellResistance: boolean;
     readonly subjectToDispel: boolean;
     readonly provokesAoO: boolean;
     readonly requiresConcentration: boolean;
     readonly requiresKeyAbilityGate: boolean;
     readonly exemptFromSpellComponents: boolean;
     readonly isSuppressedInAntimagic: (inAntimagicField: boolean) => boolean;
     readonly checksSpellResistance: (effectAllowsSr: boolean) => boolean;
     readonly isDispellable: () => boolean;
     readonly requiresComponents: (isSlaOverride?: boolean) => boolean;
     readonly validateKeyAbility: (keyAbilityScore: number | null, spellLevel: number) => boolean;
   }

   export const CAPABILITY_UNITS: Readonly<Record<CapabilityClassification, CapabilityUnit>> = { /* spell, sp, su, ex */ };

   export function getCapabilityUnit(classification: CapabilityClassification): CapabilityUnit {
     return CAPABILITY_UNITS[classification];
   }

   export function isOriginSuppressedByAntimagic(origin: StatModifier['origin']): boolean {
     if (origin === undefined || origin === 'natural') return false;
     if (origin === 'magic_item') return true;
     return CAPABILITY_UNITS[origin].suppressedByAntimagic;
   }
   ```
   - `magic/spellcasting.ts` re-exports `CAPABILITY_RULES = CAPABILITY_UNITS` and delegates `resolveCastPipeline` key-ability & AMF checks to `getCapabilityUnit(params.classification)`.
   - `modifiers/provenance.ts:185` (`isSuppressedByAntimagic`) delegates directly to `isOriginSuppressedByAntimagic(modifier.origin)`.

3. **4 Small Tier 2 Acyclic Leaves (<80 LOC each):**
   - `src/rulesets/dnd35e/magic/magic_range.ts`: `computeScalingRangeFt(rangeType, casterOrManifesterLevel, fixedRangeFt?)` + `computeScalingRangeTiles(...)`.
   - `src/rulesets/dnd35e/combat/save_modifier_helper.ts`: `resolveActorSaveModifierFromDAG(state, entityId, saveType)` (evaluates live `evaluateDnD35eEntityDAG(state, entityId)?.dagResult.saves[saveType]` with pure chassis+ability+modifier fallback if DAG unavailable).
   - `src/rulesets/dnd35e/equipment/item_role.ts`: `classifyDnD35eItemRole(def, slot?)` returning `{ isWeapon, isArmor, isShield, isArmorOrShield, isConsumable, uiCategory }`.
   - `src/rulesets/dnd35e/magic/spell_acquisition_mode.ts`: `resolveClassSpellAcquisitionMode(classDef)` (re-exported by `builder/builder_spell_eligibility.ts`).

---

### Step 3 — Task 254b.1: Polymorphic `PoolAction` Units, Rule #22 (`B5`), `ledger_resource_pools.ts` (`B10`) & Monk Pool

1. **`src/rulesets/dnd35e/combat/pool_action_descriptors.ts` *(new acyclic leaf, ~260 LOC, imports ONLY types/constants)***:
   Every one of the 36 `DnD35PoolActionDescriptor['kind']` values defines a cohesive `PoolActionDescriptorUnit`:
   ```ts
   export interface PoolActionTargetingResolution {
     readonly mode: 'self' | 'aimed';
     readonly maxRangeFt?: number | undefined;
     readonly verb?: string | undefined;
     readonly isOffensive?: boolean | undefined;
     readonly skipAllies?: boolean | undefined;
     readonly promptLabel?: string | undefined;
   }

   export interface PoolActionDescriptorUnit<TAction extends DnD35PoolActionDescriptor = DnD35PoolActionDescriptor> {
     readonly kind: TAction['kind'];
     readonly activationSurface: 'active' | 'reactive' | 'passive_modal' | 'passive_sense' | 'combat_rider';
     readonly reactionFamily?: 'immediate_self_status' | 'immediate_evade' | 'roll_reroll' | 'ally_intercept' | 'lethal_intercept' | undefined;
     readonly isUnlimitedUses: (action: TAction) => boolean;
     readonly resolveFuelSpec: (action: TAction) => { readonly poolTag: string; readonly cost: number } | undefined;
     readonly resolveTargeting: (action: TAction, actorContext: { readonly meleeReachFt: number }) => PoolActionTargetingResolution;
   }
   ```
   - `ledger_resource_pools.ts:785–835` replaces its drifted `kind` checks with `const desc = getPoolActionDescriptor(action); desc.isUnlimitedUses(action); desc.resolveFuelSpec(action);` — immediately fixing **`B10`** (`toggle_meta_breath`, `reserve_save_or_condition`, `animate_corpse_zone`).
   - `dnd35e_ui_hotbar.ts` and `ability_handlers_tactical.ts` call `getPoolActionDescriptor(action).resolveTargeting(action, { meleeReachFt })` and hand aimed abilities directly to Tier 1 `enterTargetingMode`!
   - `immediate_reactions.ts`, `roll_intervention.ts`, `lethal_interception.ts`, `combat_acf_riders.ts`, `sense_resolver.ts`, and `dnd35e_dag_adapter.ts` query `getPoolActionDescriptor(action)` for discovery/filtering instead of scattering raw `kind` lists (leaving `M254c` internal reaction logic untouched).

2. **`src/rulesets/dnd35e/combat/pool_actions/` *(5 focused modules)*:**
   - `pool_action_unit.types.ts`: `PoolActionUnitContext`, `PoolActionUnit<TAction>` extending `PoolActionDescriptorUnit<TAction>` with `{ validate, execute, commit? }`, where `execute` returns `{ readonly state: GameState; readonly success: boolean; readonly chargeCostOverride?: number | undefined; readonly skipDefaultCommit?: boolean | undefined }`.
   - `pool_units_combat.ts`: combat/offense/breath/intercept units (`turn_or_rebuke_undead`, `aoe_damage_burst`, `arm_smite`, `ranged_touch_ray`, `breath_weapon_mode`, `toggle_meta_breath`, `melee_touch_hp_threshold_death`, `melee_save_or_effect`, `ally_attack_intercept`, `lethal_stabilize_intercept`).
   - `pool_units_buffs_healing.ts`: buff/healing/negative-level/roll units (`aoe_ally_buff`, `self_heal`, `spell_slot_sacrifice_buff`, `modal_allocation_buff`, `status_buff`, `shed_negative_level_will`, `aoe_remove_negative_levels_turning`, `arm_declared_roll_bonus`, `reserve_save_or_condition`, `con_sacrifice_touch_heal`, `roll_reroll`).
   - `pool_units_subsystems.ts`: subsystem/tactical units (`wild_shape`, `animate_corpse_zone`, `sense_overlay`, `proximity_sense_sweep`, `opposed_social_attack`, `modify_taint`, `essentia_capacity_override`, `manifest_weapon_action`, `reshape_soulmeld`, `perform_ritual`, `gain_psionic_focus`, `recover_single_maneuver`, `cast_sla_spell`, `immediate_self_status`, `immediate_evade_teleport`).
   - `pool_action_registry.ts`: compiles exhaustive `POOL_ACTION_UNITS: Readonly<Record<DnD35PoolActionDescriptor['kind'], PoolActionUnit>>`.

3. **`src/rulesets/dnd35e/combat/pool_ability_resolver.ts` *(canonical facade, ~280 LOC)*:**
   - `executeDnD35eResourcePoolAbility` composes directly onto Tier 1 **`runValidatedAction`**:
     1. **`validate` (read-only):** Resolve pool descriptor + `const unit = POOL_ACTION_UNITS[action.kind]`; check `minSkillRanks`, `actionBudget` affordability (`consumeActionCostFromBudget` read-only without writing to state), `canConsumeResourcePool` (or fuel pool via `unit.resolveFuelSpec(action)` when `!unit.isUnlimitedUses(action)`), and `unit.validate(ctx)`.
     2. **`execute` (clean state):** Run `unit.execute(cleanState, plan)`. On `!res.success`, `runValidatedAction` returns `res` directly — zero leaked charges, zero burned fuel, zero spent actions (**`B5` fixed!**).
     3. **`commit` (on `res.success === true` only):** Unless `res.skipDefaultCommit`, write `actionBudget` and call `consumeResourcePool` (pool or fuel pool, honoring `res.chargeCostOverride`), then run `unit.commit?.(committedState, plan, res)`.
   - `resolveActorStunningFistAttempt`: add `DND35E_SCALING_POOL_KEY.StunningFistFullLevel = 'stunning_fist_full_progression_level'` in `protocol_keys.constants.ts`, add `"scalingPoolContribution": { "poolId": "stunning_fist_full_progression_level", "multiplier": 1, "offset": 0, "minClassLevel": 1 }` on `public/data/rulesets/dnd35e/classes/monk.json` (`featureDetails.unarmed_strike`), and replace `t.trackId === 'monk'` with `const fullLevels = attackerDnd.scalingPools?.[DND35E_SCALING_POOL_KEY.StunningFistFullLevel] ?? 0; const otherLevels = Math.max(0, totalCharacterLevel - fullLevels);`.

---

### Step 4 — Task 254b.2: `CapabilityUnit`, Magic/Psionics/Wish Rule #22 (`B6`), Alternate Magic Units & Additive Psionics `effectUnits`

1. **`CapabilityUnit` Rollout across 19 Sites + `pact_magic.ts:257` Fix (`B10`):**
   - `pact_magic.ts:257`: Pass `ability.abilityType` (`'ex' | 'su' | 'sp'`) directly into `applyDeclarativeMagicEffects` (widen `DeclarativeMagicDispatchParams.classification` to `CapabilityClassification`) and check `getCapabilityUnit(ability.abilityType).isSuppressedInAntimagic(inAmf)` instead of hardcoding `abilityType === 'su' ? 'su' : 'sp'`.
   - `alternate_magic_helpers.ts:225`: `getCapabilityUnit(params.classification).checksSpellResistance(params.allowsSpellResistance)`.
   - `spell_cast_resolver.ts:523, 607, 695` & `spell_cast_components.ts:367`: `getCapabilityUnit(spell.classification).requiresComponents(isSla)`.
   - `dnd35e_dag_adapter.ts:938` & `templates.ts:738`: `isOriginSuppressedByAntimagic(origin)` / `getCapabilityUnit(origin).suppressedByAntimagic`.
   - `spellcasting.ts:192`: `const cap = getCapabilityUnit(params.classification); if (!cap.validateKeyAbility(params.keyAbilityScore, params.spellLevel)) ... if (cap.isSuppressedInAntimagic(params.inAntimagicField === true)) ...`.

2. **Rule #22 Fixes (`B6`) via Tier 1 `runValidatedAction` + `collectTargetsInScope`:**
   - **`alternate_magic_helpers.ts`:**
     - Replace local `collectTargetEntityIds` with Tier 1 `collectTargetsInScope(..., measureDnD35Distance3DFt)` and export `hasValidDeclarativeMagicTarget(...)` (read-only target preflight!) + add `readonly noValidTarget: boolean` to `applyDeclarativeMagicEffects` result.
     - Replace local `computeSaveModifier` (`L82`) with `resolveActorSaveModifierFromDAG(runningState, tid, params.saveType)`.
   - **`pact_magic.ts`:** Wrap `executeVestigeGrantedAbility` in `runValidatedAction`:
     - `validate`: verify binding, ability, cooldown, `getCapabilityUnit(ability.abilityType).isSuppressedInAntimagic(inAmf)`, `actionBudget`, AND `hasValidDeclarativeMagicTarget(...)` (no cost spent on `No Target`!).
     - `execute` + `commit`: once valid target exists, commit `actionBudget` + 5-round cooldown and dispatch `applyDeclarativeMagicEffects` (return `success: !dispatched.noValidTarget`).
   - **`shadow_magic.ts`:**
     - Replace `L83–101` with `SHADOW_MYSTERY_CATEGORY_UNITS: Record<ShadowMysteryCategory, ShadowMysteryCategoryUnit>` (`unit.resolveEffectiveCapability(effectiveTier)`, `unit.resolveBaseUsesPerDay(effectiveTier)`).
     - Validate mystery ownership, `Int >= 10 + level`, `canConsumeResourcePool`, `actionBudget`, AMF (via `cap.isSuppressedInAntimagic`), AND `hasValidDeclarativeMagicTarget(...)` **before** committing pool use + `actionBudget`. Then commit action + use and run `resolveCastPipeline` (preserving RAW ASF/Concentration fizzle expenditure!) + `applyDeclarativeMagicEffects`.
   - **`truename_magic.ts`:**
     - Replace `L76–109` with `TRUENAME_LEXICON_UNITS: Record<TruenameLexicon, TruenameLexiconUnit>` (`unit.computeBaseDc(ctx)`).
     - Validate utterance ownership, AMF, `actionBudget`, AND `hasValidDeclarativeMagicTarget(...)` **before** committing action budget or rolling Truespeak. On valid target, commit `actionBudget`, roll Truespeak (failed Truespeak returns `success: false` with action spent and Law of Resistance untouched per RAW; succeeded Truespeak increments Law of Resistance and applies effects).
   - **`wish_effect_resolver.ts`:**
     - Wrap `executeWishLikeEffect` in `runValidatedAction`: `validate` runs `evaluateAndSpendDnD35eXp(..., { dryRun: true })`; `execute` runs `resolveWishOptionOutcome` on clean state; `commit` runs `evaluateAndSpendDnD35eXp(..., { dryRun: false })` **only** when `outcome.success === true`.
   - **`psionics_resolver.ts` & `spell_cast_resolver.ts`:**
     - Replace `actionBudget: undefined` save/restore hacks (`psionics_resolver.ts:518–536` and `spell_cast_resolver.ts:1037–1048`) with `bypassActionCost: true` in `executeDnD35eSpellCast`.
     - Replace `resolvePowerRangeTiles` (`L102`) with `computeScalingRangeTiles`, `resolveSaveModifierForEntity` (`L112`) with `resolveActorSaveModifierFromDAG`, `queuePsionicDamage` (`L80`) with Tier 1 `queueDamageInstance`, and `targetingMode` (`L228`) with Tier 1 `enterTargetingMode`.
     - Wrap `executePsionicPower` in Rule #22 ordering via `runValidatedAction`: validate PP, focus, XP (`dryRun: true`), `actionBudget`, AND target availability (accounting for placement/field `effectUnits`, `wishDescriptor`, and `planarTransit`) **before** spending any resource. For `wishDescriptor` / `planarTransit`, execute on clean state and commit PP/focus/XP/`actionBudget` **only** on `success: true`.
   - **`pact_magic_dag.ts`:** Replace `materializeAugmentationModifiers` 8-case switch with `PACT_AUGMENTATION_UNITS: Record<PactAugmentationId, PactAugmentationUnit>` (`unit.materializeModifiers(vestigeId, index)`).
   - **`spell_cast_helpers.ts:715–788` (`consumeSpellActionBudget`):** Resolve effective action cost (`'swift' | 'full_round' | 'standard'`) from metamagic + spontaneous rules, then delegate pip validation & mutation directly to `consumeActionCostFromBudget`.

3. **Additive Psionics `power.effectUnits` (`psionics_system.types.ts` + `psionics_resolver.ts`):**
   - Add `effectUnits: z.array(DnD35SpellEffectUnitSchema).default([])` to `DnD35PsionicPowerDefinitionSchema` (imports `DnD35SpellEffectUnitSchema` from `./spell_system.types.ts` — verify acyclic in Section 5!).
   - In `psionics_resolver.ts`:
     - Split `power.effectUnits` into `placementUnits` (`isPlacementOrFieldUnit(u)`) and `targetUnits`.
     - Allow 0-creature target tiles whenever `placementUnits.length > 0`.
     - Synthesize a lightweight `DnD35SpellDefinition` adapter (`classification: options.isPsiLikeAbility ? 'sp' : 'su'`, `level: power.level`, `descriptors: power.descriptors`, `effectUnits: power.effectUnits`).
     - Run `placementUnits` once via `applyResolvedSpellEffectsToTarget` before the target loop.
     - Inside the target loop, **after** PR & live-DAG Save checks, if `targetUnits.length > 0 && (!saved || power.saveEffect !== 'negates')`, call `applyResolvedSpellEffectsToTarget` with `casterLevel: scaled.manifesterLevel`, `saveResultByUnitId` populated from `saved`, mapped `metamagic` (`maximize: meta.maximizeDice`, `empower: (meta.damageMultiplier ?? 1) > 1`, `extend: (meta.extendDurationMultiplier ?? 1) > 1`), `effectiveSaveDc`, and `sourcePathOverride`, followed by `processDnD35eDamage(runningState)`.

---

### Step 5 — Task 254b.3: Generic Tiered Race Synthesizer & Tier 2 Hygiene

1. **Generic Tiered Race Synthesizer (`families/tiered_race_synthesizer.ts` + `creature_system.types.ts` + `creature_types/{dragon,elemental}.json`):**
   - Add optional `defaultStageTableId: z.string().min(1).optional()` to `DnD35CreatureTypeEngineSchema`, and set `"defaultStageTableId": "dragon_external"` on `creature_types/dragon.json` and `"defaultStageTableId": "ageless"` on `creature_types/elemental.json`.
   - Implement `synthesizeRaceFromProgressionTier(raceDef, tierId, systemContent?)` reading `ctEngine = systemContent?.creatureTypes?.[raceDef.creatureType]`:
     - Track: `trackId: 'racial_' + raceDef.creatureType`, `levels: snap.hitDice`, `hitDieSides: raceDef.racialHitDice?.hitDieSides ?? ctEngine?.hitDieSides ?? 8`, `babCurve: raceDef.racialHitDice?.babCurve ?? ctEngine?.babCurve ?? 'three_quarters'`, save curves from `raceDef.rhdProgression.saveCurveOverrides` → `ctEngine.goodSaveBySubtype` → `ctEngine` defaults, `skillPointsPerLevel: ctEngine?.skillPointsPerLevel ?? 2`.
     - Senses: `raceDef.senses ?? ctEngine?.traitBundles.find((b) => b.grantedSenses)?.grantedSenses ?? ...`.
     - Movement maneuverability: if `snap.movementModes.fly` exists and `maneuverability` is omitted, derive `'clumsy'` for Gargantuan+ else `'poor'`.
     - Feats / skills / weapon bypass / subtypes / SR / DR / LA: exact parity with `foldProgressionTierSnapshot`.
   - Export `resolveRaceDefaultStageTableId(raceDef, systemContent)` reading `raceDef.stageTableId ?? ctEngine?.defaultStageTableId ?? raceDef.id`.
   - Update `race_hydrator.ts:32–42` to invoke `synthesizeRaceFromProgressionTier(raceDef, options.tierId, systemContent)` for **any** race with `(raceDef.rhdProgression?.tiers.length ?? 0) > 0` — zero `'dragon'` / `'elemental'` checks!
   - Update `dnd35e_spawn_hydrator.ts:158` and `builder_hydrator_creation.ts:480` to call `resolveRaceDefaultStageTableId(raceDef, sysContent)`.
   - Keep `dragon_synthesizer.ts` and `elemental_synthesizer.ts` as thin ~25-LOC compat wrappers delegating to `synthesizeRaceFromProgressionTier` (passing creature-type fallback defaults only when a legacy 2-arg test omits `systemContent`).

2. **Declarative `FEAT_SLOT_POLICIES` (`builder/builder_feats.ts` + `builder_core.ts`):**
   - Replace `switch (slot.poolType)` and **evict** `WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS` with:
     ```ts
     const FEAT_SLOT_POLICIES: Readonly<Record<FeatSlotPoolType, { readonly allowsFeat: (featDef: DnD35FeatDefinition, slot: FeatSlotDescriptor, baseFeatId: string) => boolean }>> = {
       general: { allowsFeat: () => true },
       racial_bonus: { allowsFeat: () => true },
       fighter_bonus: {
         allowsFeat: (featDef, slot) =>
           featDef.isFighterBonusFeat === true ||
           (slot.allowedFeatCategories !== undefined &&
             featDef.featCategory !== undefined &&
             slot.allowedFeatCategories.includes(featDef.featCategory))
       },
       wizard_bonus: {
         allowsFeat: (featDef) =>
           featDef.metamagicDescriptor !== undefined ||
           featDef.featCategory === 'item_creation' ||
           featDef.featCategory === 'metamagic' ||
           (featDef.effectBundle?.grantedTags ?? []).includes('feat:wizard_bonus')
       },
       monk_bonus: {
         allowsFeat: (featDef, slot, baseFeatId) =>
           slot.allowedFeatIds !== undefined &&
           (slot.allowedFeatIds.includes(featDef.id) || slot.allowedFeatIds.includes(baseFeatId))
       }
     };
     ```

3. **2 Affliction Stragglers, `classifyDnD35eItemRole` (7 sites) & `resolveClassSpellAcquisitionMode` (4 sites):**
   - `magic/spell_cast_effects.ts:1211`: `const affProfile = affDef ? resolveAfflictionBehaviorProfile(affDef) : undefined;` → `...(affProfile?.baseStatusId === 'poison' && ctx.effectiveSaveDc !== undefined ? { dcOverride: ctx.effectiveSaveDc } : {})`.
   - `combat/invariant_enforcement.ts:1071`: find first affliction in `poisons`/`diseases` where `resolveAfflictionBehaviorProfile(def).effectTags.includes('effect:ravage')`.
   - Wire `classifyDnD35eItemRole` across `dnd35e_equipped_item_dag.ts:197`, `spell_subtarget.ts:67`, `special_materials.ts:232`, `invariant_enforcement.ts:283`, `action_budget_hydration.ts:260`, `dnd35e_ui_projection.ts:141`, and `channel_spell.ts:175`.
   - Wire `resolveClassSpellAcquisitionMode` across `ledger_features_spells.ts:258`, `builder_spell_eligibility.ts:129`, `builder_prereq_helpers.ts:221`, and `spellbook_loot.ts:104, 157`.

---

### Step 6 — Documentation, SSOT Sync & Full 8-Stage Verification
- Update `docs/ARCHITECTURE.md` (Subsystems Inventory: add `src/systems/targeting_primitives.ts` and `src/systems/effects/action_transaction.ts` so all 4 master-doc freshness checks pass).
- Update `docs/ssot/ssot_console.json` and `docs/ssot/ssot_dnd35e.json`, regenerate `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts`.
- Record Decision 37 in `docs/DECISIONS.md` and check off Milestone 254b in `docs/MILESTONES.md`.
- Run full 8-stage `bash verify.sh` (`tsc`, `format`, `lint`, `lint:arch`, `lint:orphans`, `lint:deadcode`, `lint:parity` at exact `72` allowlisted / `0` stale / `0` blocking, `bun test`, `build`, `scripts/run-validator.ts`).

---

## 5. Cascading Effects & Dependency Check

- **Acyclic Import Topology (`lint:arch` verified):**
  - **Tier 1:** `targeting_primitives.ts` → (`ecs_core`, `ecs_spatial`, `message.system`, `faction`, `types/`) — **zero** imports from `targeting.system.ts`, `companion_commands.system.ts`, or `rulesets/`. `action_transaction.ts` → (`types/game-state.types.ts` only!).
  - **Tier 2 Leaves (import ONLY `types/` / `constants/`):** `modifiers/capability_units.ts`, `combat/pool_action_descriptors.ts`, `magic/magic_range.ts`, `equipment/item_role.ts`, `magic/spell_acquisition_mode.ts`.
  - **Schema Cycle Check (`psionics_system.types.ts` → `spell_system.types.ts`):** `spell_system.types.ts` imports `base_system.types.ts` and `effect_system.types.ts` (NOT `psionics_system.types.ts`), while `psionics_system.types.ts` imports `base_system.types.ts`, `effect_system.types.ts`, and now `spell_system.types.ts` — strictly downward, **zero cycles**!
  - **Resolver Cycle Check (`psionics_resolver.ts` → `spell_cast_effects.ts`):** `spell_cast_effects.ts` does NOT import `psionics_resolver.ts` — strictly downward, **zero cycles**!
- **Save-Schema Compatibility:** Zero changes to serialized ECS components, `GameState`, or save versions. All existing saves load cleanly.
- **`lint:orphans` & `lint:parity` Invariants:** Every new exported helper is called in live runtime code (0 orphans); `WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS` evicted cleanly (0 callers); `[5d/8] lint:parity` remains at exact **72 allowlisted / 0 stale / 0 blocking**, 0 Tier A/C drift.

---

## 6. Authentic Live-Pipeline Test Strategy

Two dedicated live-pipeline test suites exercising real actor creation, chronological level-up, real equipment/binding/manifesting, and live Console/Cartridge hooks:

1. **`tests/systems/m254b_console_targeting_transactions.test.ts` (Tier 1 Console Primitives):**
   - `enterTargetingMode` preserves multi-Z (`z: -2`), `radius`, `maxRangeTiles`, and integrates with `processToggleTargetingIntent` & `initiateCompanionFocusTarget` (`companion_commands.system.ts`).
   - `pickLivingTargetAtPosition` & `collectTargetsInScope` across `hostile_only`, `ally_only`, `hostile_or_structural`, `area`, and custom `distanceFn`.
   - `canConsumeResourcePool` read-only invariant + `runValidatedAction` structural guarantee (`commit` skipped when `validate` fails OR when `execute` returns `success: false`, preserving exact blocked-action feedback; `commit` executed once on `success: true`).

2. **`tests/dnd35e/m254b_pool_magic_psionics_hygiene.test.ts` (Tier 2 Live-Pipeline Verification):**
   - **`B5` & `B10` Pool Actions:** Real level-up Paladin/Cleric/Monk/Dragonborn via `applyCharacterCreationToPlayer` + `applyLevelUpToActor`: failed pool action (`ranged_touch_ray` / `con_sacrifice_touch_heal` / `cast_sla_spell` on empty tile or out of range) spends **0 charges** and **0 action budget**; `ledger_resource_pools` matches `POOL_ACTION_DESCRIPTORS` on `toggle_meta_breath`, `reserve_save_or_condition`, and `animate_corpse_zone`; Monk Stunning Fist uses scale via `scalingPools['stunning_fist_full_progression_level']` AND a synthetic modded class declaring that same `scalingPoolContribution` gets full progression without `'monk'` track ID.
   - **`B10` `CapabilityUnit` & `pact_magic.ts:257`:** Real Binder binding a vestige with an `'ex'` granted ability activates it successfully inside an Antimagic Field and against high-SR target (no longer coerced to `'sp'`), while `'su'` and `'sp'` vestige abilities are properly suppressed by AMF.
   - **`B6` Rule #22 Across Magic/Psionics/Wish:**
     - Pact / Shadow / Truename aimed at an empty tile (`No Target`) spend **0 cooldown, 0 pool uses, 0 action budget, 0 Law of Resistance** and return `success: false`.
     - RAW Mid-Cast Failure parity: Shadowcaster failing ASF or Truenamer failing Truespeak check against a **valid target** DOES expend action/use per RAW (with Law of Resistance untouched on failed Truespeak).
     - Psionics (`executePsionicPower`) on `No Target` or failing `wishDescriptor` / `planarTransit` spends **0 PP, 0 focus, 0 XP, 0 action budget**; Wish `duplicateSpell` preserves caster's remaining `actionBudget` via `bypassActionCost: true`.
     - `executeWishLikeEffect` failing option validation spends **0 XP**.
   - **Additive Psionics `power.effectUnits`:** Real Psion manifesting a power with `effectUnits` (`summon` / `spatial_field` / `damage` + `condition`) delegates cleanly through `applyResolvedSpellEffectsToTarget`, respects PR and live-DAG saves (cloaks/Shaken), spawns the summon/field, and leaves existing SRD powers (`energy_ray`, `mind_thrust`, `vigor`) 100% intact.
   - **Task 254b.3 Generic Tiered Race & Hygiene:** Hydrating `dragon_red` (`adult`) and `elemental_fire` (`elder`) yields exact canonical HD/BAB/saves/senses/CR/stageTable via `synthesizeRaceFromProgressionTier`; a brand-new modded tiered `outsider` race synthesizes cleanly from `creature_types/outsider.json` with zero `.ts` edits; Wizard bonus feat slot accepts `sanctify_relic`, `scribe_scroll`, metamagic feats, and a custom `'feat:wizard_bonus'`-tagged feat; `classifyDnD35eItemRole` and `resolveClassSpellAcquisitionMode` match across all callers; JSON save/load round-trip preserves state cleanly.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **Q1 — Preserving RAW Mid-Cast Expenditure Inside `runValidatedAction`:**
   *Trap:* If `shadow_magic.ts` or `truename_magic.ts` puts `resolveCastPipeline` (ASF/Concentration) or the Truespeak skill check inside `execute` returning `success: false` before `commit`, then an ASF fizzle or failed Truespeak check would wrongly refund the Standard Action / mystery use!
   *Resolution:* In `shadow_magic.ts` and `truename_magic.ts`, `validate` performs all read-only preflight + `hasValidDeclarativeMagicTarget` checks (blocking with 0 cost spent on `No Target` / AMF / no uses / no action). Once `validate` passes, the cast is **committed** (action budget + Shadow daily use deducted), and then in-fiction rolls (`resolveCastPipeline`, Truespeak roll + conditional Law of Resistance increment, `applyDeclarativeMagicEffects` SR/saves) run. Conversely, in `pool_ability_resolver.ts`, `wish_effect_resolver.ts`, and `psionics_resolver.ts` (for `wishDescriptor` / `planarTransit` / target resolution), `runValidatedAction` commits costs strictly after fallible execution succeeds.
2. **Q2 — `pool_ability_resolver.ts` Actions With Dynamic Charge Costs or Self-Managed Commits:**
   *Trap:* A couple of the 36 pool actions (e.g., `modal_allocation_buff` or `con_sacrifice_touch_heal` or `breath_weapon_mode` which tracks a breath cooldown rather than pool charges, or `spell_slot_sacrifice_buff` which spends a spell slot instead of pool charges) have custom cost semantics (`isUnlimitedUses: true`, or variable charge count).
   *Resolution:* `PoolActionUnit.execute` returns optional `chargeCostOverride?: number` and `skipDefaultCommit?: boolean` alongside `success: boolean`, and `PoolActionDescriptorUnit.isUnlimitedUses(action)` accurately marks non-charge actions (`toggle_meta_breath`, `reserve_save_or_condition`, `spell_slot_sacrifice_buff`, `shed_negative_level_will`, etc.) so the facade never double-charges or wrongly blocks unlimited pools.
3. **Q3 — `dragon_synthesizer.ts` / `elemental_synthesizer.ts` 2-Arg Compat Callers Without `systemContent`:**
   *Trap:* Direct callers of `synthesizeDragonFromRaceTier(dragonRace, 'adult')` or `synthesizeElementalFromRaceTier(elementalRace, 'elder')` do not pass `systemContent`, so `systemContent?.creatureTypes?.[raceDef.creatureType]` would be `undefined`!
   *Resolution:* `synthesizeRaceFromProgressionTier(raceDef, tierId, systemContent?, fallbackChassis?)` reads `systemContent?.creatureTypes?.[raceDef.creatureType]` first (canonical path used by `hydrateRaceAsArchetype` for *every* tiered race), and the two legacy 2-arg wrappers pass an optional minimal fallback (`dragon` / `elemental` SRD chassis) only when `systemContent` is omitted. Zero branches inside `synthesizeRaceFromProgressionTier` itself!
4. **Q4 — `psionics_resolver.ts` `effectUnits` + `action_budget` + `damage_queue` Integration:**
   *Trap:* If a psionic power defines *both* `effectUnits` (with a `damage` unit) and `power.damageDice`, or `effectUnits` with `saveType` set, we must ensure `applyResolvedSpellEffectsToTarget` does not re-roll saves or miss `processDnD35eDamage`.
   *Resolution:* `applyResolvedSpellEffectsToTarget` already accepts pre-rolled `saveResultByUnitId` (exact pattern used in `alternate_magic_helpers.ts:263–288`) and queues `DamageComponent` instances, so calling `processDnD35eDamage(runningState)` once after `effectUnits` complete guarantees exact damage/vitality/death resolution with zero double-saves.
5. **Q5 — `exactOptionalPropertyTypes: true` & `lint:orphans` Guard Across New Leaf Modules:**
   *Trap:* Extracting 6+ new leaf modules (`targeting_primitives.ts`, `action_transaction.ts`, `capability_units.ts`, `pool_action_descriptors.ts`, `magic_range.ts`, `save_modifier_helper.ts`, `item_role.ts`, `spell_acquisition_mode.ts`, `tiered_race_synthesizer.ts`) risks exporting convenience helpers that nothing in `src/` calls (tripping `[5b/8] lint:orphans`) or assigning `prop: undefined` (tripping `tsc` `exactOptionalPropertyTypes`).
   *Resolution:* Every exported symbol in every new module is mapped to at least one live `src/` call site in Section 2's SPOC table, and all optional object keys use conditional spreads `...(val !== undefined ? { key: val } : {})`.

---

**Phase 2 Status:** Complete. Waiting for explicit User approval of `./docs/implementation_plan.md` before modifying any codebase files (`src/`, `public/`, `tests/`).
