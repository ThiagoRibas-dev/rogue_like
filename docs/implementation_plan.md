# Phase 2 Implementation Plan — Milestone 221A (Wave 221A): Spellcasting Integrity, Metamagic/SR/Cover/Summons, Planar Transit, Resurrection/Afterlife & Orphan-Export Tooling

**Status:** Pass 1 Complete (Architecture + Concrete Interfaces/Schemas + Integration Steps) — Awaiting Explicit User Approval Before Coding  
**Derived From:** `./docs/research_notes.md` (Pass 3 — All 4 Design & Tooling Decisions Confirmed)  
**Scope:**
- **Task 221A.1:** `GAP_BACKLOG` **Batch 3 (`15 / 15` Cartridge Gaps)**
- **Task 221A.2:** Resurrection, Soul Willingness, Level/Con Loss, Layered Corpse Decay & Afterlife Integration (*Revivify*, *Raise Dead*, *Resurrection*, *True Resurrection*, *Reincarnate*, *Speak with Dead*, *Wish* revival mode)
- **Task 221A.3:** Wave 221A Audit Catalogue Freshness & Gap-Closure Sync (`gaps-cartridge.jsonl`, `primitives-*.jsonl`, `inventory.json`, `freshness_gate.ts`, `generate:prompt-kit`)
- **Tooling Addition (Confirmed):** `scripts/audit-orphan-exports.ts` (`bun run lint:orphans`) integrated into **Stage `[5b/8]`** of both `verify.sh` and `verify.bat`

---

## 1. Re-Evaluation of Console Generalizations Against Concrete Design

Re-testing every Tier 1 Console generalization from Phase 1 against real TypeScript interfaces, Zod schemas, save serialization (`save.ts`), and `lint:arch` boundaries:

| Primitive / Extension | Concrete Code-Level Re-Evaluation | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| **1. `FieldComponent.coverGeometry`** (`src/types/components/world_components.types.ts`) | **Still Right.** Additive optional plain-data object on `FieldComponent` (`coverTier`, `blocksLoE`, `heightFt`, `coveragePercent`, `directedAgainstEntityId`). Zero changes to `ecs_core.ts`, `save.ts` (v5 compatible), or `COMPONENT_ARCHIVE_POLICY`. | Any ruleset or campaign trigger creating a `FieldComponent` can declare tactical cover geometry; `FieldComponent` owns lifecycle expiration, rendering, and spatial coordinates. | Tier 1 Console does **not** compute d20 AC/Reflex cover bonuses or *Improved Precise Shot* bypass (those stay in Tier 2 `cover_senses.ts`). |
| **2. `ControllerLinkComponent` Control-Budget Fields** (`src/types/components/actor_components.types.ts`) | **Still Right.** Adding 5 optional scalar fields (`controlPoolKey?`, `controlCostHd?`, `sourceCastId?`, `commandRangeFt?`, `onControlLost?`) reuses existing area-transition foreign-key transfer and save v5 serialization without a parallel summon registry. | Any ruleset can tag controlled minions/summons with a control-pool key, unit cost, provenance `sourceCastId`, range limit, and loss policy (`dismiss` / `release_uncontrolled` / `turn_hostile`). | Tier 1 Console does **not** enforce D&D 3.5e `4 HD/CL` undead math or spell-level casting checks (owned by Tier 2 `spell_cast_units.ts` / `command_authority.ts`). |
| **3. `RulesetContract.resolveItemEffect` Optional `activationContext`** (`src/types/ruleset.types.ts`, `effects.system.ts`, `zap.system.ts`) | **Still Right.** Appending optional 6th arg `activationContext?: ItemEffectActivationContext` (`itemEntityId?`, `extraChargesSpent?`, `casterLevelOverride?`, `useActorCasterLevel?`) breaks zero existing callers/tests and gives every Cartridge access to the live item entity instance. | `effects.system.ts#applyItemEffect` and `zap.system.ts#processWandZap` forward `{ itemEntityId }` automatically; callers can pass optional activation modifiers. | Tier 1 Console does **not** evaluate *Reckless Wand Wielder* UMD checks or *Residual Magic* spell-memory windows (owned by Tier 2 `spell_cast_resolver.ts`). |
| **4. Layered Priority-Ordered Corpse Decay (`CorpseRulesConfigSchema` + `corpse.system.ts#resolveCorpseDecayTurns`)** | **Still Right.** `CorpseComponent.decayTurn` is already a number; adding optional layered override maps/rules on `rules.corpse` and `EntityTemplate.corpseDecayTurns` requires zero `CorpseComponent` migration and gives campaign authors declarative control across 7 specificity layers. | `resolveCorpseDecayTurns(state, victimId, options)` resolves `default` < `notable/archived` < `creatureType` < `subtype/tag` < `appliedTemplate` < `entityTemplate` < `suppressDecayTagsAny` / explicit override. | Tier 1 Console does **not** enforce spell-specific death windows (*Revivify* 1 round vs *Raise Dead* 1 day/CL); those live in Tier 3 spell JSONs evaluated by Tier 2 `resurrection_resolver.ts`. |
| **5. Tier 1 Dead-Soul Dialogue & Willingness Bridge** (`deceased_archive.system.ts`, `dialogue.system.ts`, `procedural_dialogue.ts`, `DialogueModal.tsx`) | **Still Right — with 1 Concrete Safety Guard.** `DialogueModal.tsx` and `dialogue.actions.ts` already accept arbitrary `treeId` + `npcEntityId`. Adding an optional `archivedDeceasedEntityId?: EntityId` (or resolving via `getDeceasedActorRecord` when `!state.entities.includes(npcEntityId)`) plus `resolveDeceasedSoulDialogueTree` lets `DialogueModal`, `save.ts`, and RTwP pause work out of the box with zero ghost entities on the map! | Any ruleset can call `startDeceasedSoulDialogue(state, casterId, deceasedEntityId, mode, context)` for `'corpse_commune'` or `'resurrection_negotiation'`, using archived `SocialGraph`, `Memory`, `Needs`, `Religion`, and `Preferences` without mutating `state.components`. | Tier 1 Console does **not** compute D&D 3.5e Will saves vs alignment difference, Reincarnate `d100` rolls, or level/Con penalties (owned by Tier 2 `resurrection_resolver.ts`). |

---

## 2. SPOC & Reuse Table (Scheduled as Step 1 Before Feature Callers)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented & Old-Brain Eviction |
| --- | --- | --- | --- |
| **Spatial Cover Evaluation (Walls + Creatures + Spell Fields)** | **Extend** `src/rulesets/dnd35e/spatial/cover_senses.ts` (`evaluateSpatialCoverInState`) | `immediate_reactions.ts`, `pool_ability_resolver.ts`, `incarnum.ts`, `counterspell_interrupt.ts`, `aoe_rest.ts`, `stealth_resolver.ts`, ranged/spell combat checks | Eliminates 6+ fragmented tile-only `evaluateCover(..., isWallAt)` calls that ignored spell-created cover fields. |
| **Summon Hydration & Control Budget Enforcement** | **Extend** `src/rulesets/dnd35e/companions/companion_spawning.ts` (`spawnSummonedRaceActor`, `enforceSummonControlBudget`, `releaseOrDismissControlledSummons`) | `spell_cast_units.ts` (`case 'summon'`), `companion_spawning.ts`, `concentration_lifecycle.ts` | **Old-Brain Eviction:** Evicts the `if (raceDef && !chosen.templateId)` bypass in `spell_cast_units.ts:319` that fell back to unhydrated Console `spawnEntity()`. |
| **Spell Material / Focus / Divine Focus Enforcement** | **Create** `src/rulesets/dnd35e/magic/spell_cast_components.ts` (`validateAndConsumeSpellComponents`) | `spell_cast_resolver.ts#executeDnD35eSpellCast` | Centralizes inventory/currency checks, consumed vs reusable focus logic, and `ignore_material_cost_gp_threshold` substitution (zero inline component checks). |
| **D&D 3.5e XP Expenditure (Level-Floor Safe)** | **Create** `src/rulesets/dnd35e/progression/xp_expenditure.ts` (`evaluateAndSpendDnD35eXp`) | `spell_cast_resolver.ts` (spell XP costs), `item_crafting.ts` (item creation XP) | **Old-Brain Eviction:** Replaces inline `fighter.xp - costSummary.xpCost` mutation in `item_crafting.ts:555–565` with shared level-floor-enforcing SPOC. |
| **Live Concentration Lifecycle & Damage Disruption** | **Create** `src/rulesets/dnd35e/magic/concentration_lifecycle.ts` (delegating roll math to existing `metamagic_dispel.ts#maintainOrDisruptConcentration`) | `spell_cast_resolver.ts` (register), `dnd35e_damage_processor.ts` (damage check), `dnd35e_lifecycle_adapter.ts` (turn tick), `attitude_projection.ts` (resurrection sanitize) | Wires the previously orphaned `maintainOrDisruptConcentration` helper into the live damage/turn/cast pipelines; single cascade cleanup for modifiers + statuses + fields + summons. |
| **Effective SR / PR (Floor + Additive + Voluntary Set-Aside)** | **Extend** `src/rulesets/dnd35e/magic/resistance_resolver.ts` (`resolveEffectiveResistanceAgainstEffect`, `setActorVoluntarySrLowered`) | `spell_cast_resolver.ts`, `spell_cast_effects.ts`, `dnd35e_lifecycle_adapter.ts:198`, `psionics` callers | Fixes `Math.max(baseSr, condSr)` swallowing additive `spell_resistance_bonus` / `power_resistance_bonus`; guarantees `effectTags` forwarding everywhere. |
| **Item Spell Activation & CL Override** | **Extend** `src/systems/effects.system.ts`, `src/systems/zap.system.ts`, `src/rulesets/dnd35e/magic/spell_cast_resolver.ts#resolveDnD35eSpellItemEffect` | `processUseItemIntent`, `processWandZap`, direct `applyItemEffect` callers | Evicts hardcoded `Math.max(1, spell.level * 2 - 1)` fallback-only CL; forwards `itemEntityId` + optional extra-charge/CL overrides cleanly. |
| **Planar Phase, Transit Locks & Planar Transit Action** | **Create** `src/rulesets/dnd35e/magic/planar_transit_resolver.ts` (`isActorTransitBlocked`, `executeDnD35ePlanarTransit`) | `spell_cast_units.ts` (`planar_transit` / `teleport` units), `action_economy.ts` (planar transit action verb), `dnd35e_lifecycle_adapter.ts` | Single transit-lock checker (`transit_blocked:teleport`, `transit_blocked:planar`, `transit_blocked:ethereal`) across spells, SLAs, and action surfaces. |
| **Layered Priority-Ordered Corpse Decay** | **Extend** `src/systems/corpse.system.ts` (`resolveCorpseDecayTurns`) | `corpse.system.ts#spawnCorpseForSlainEntity`, `death.system.ts` | Replaces flat `defaultDecayTurns ?? 300` with 7-layer priority resolver; zero duplicate decay calculations. |
| **Dead-Soul Willingness & Procedural Dialogue Bridge** | **Create** `src/systems/social/deceased_soul_dialogue.ts` + **Extend** `src/systems/dialogue.system.ts` & `src/rendering/ui/modals/DialogueModal.tsx` | `resurrection_resolver.ts`, `dialogue.system.ts#resolveDialogueTree`, `social_consequences.ts` | Reuses M205 Ruskin procedural dialogue & `DialogueModal` without spawning map ghosts or duplicating UI. |
| **Resurrection, Reincarnate, Level/Con Loss & Speak with Dead** | **Create** `src/rulesets/dnd35e/magic/resurrection_resolver.ts` (reusing `deceased_archive.system.ts#restoreDeceasedActorToWorld` + `ledger_level_drain.ts#applyPermanentLevelDrain`) | `spell_cast_units.ts` (`resurrection`, `corpse_commune` units), `social_consequences.ts` (accept resurrection after soul negotiation) | Wires the previously orphaned `restoreDeceasedActorToWorld` SPOC; **Old-Brain Eviction** of fake healing stub in `raise_dead.json` and dummy tag stub in `speak_with_dead.json`. |
| **Automated Orphan-Export Detection** | **Create** `scripts/audit-orphan-exports.ts` (`bun run lint:orphans`) | `package.json`, `verify.sh` (Stage `5b/8`), `verify.bat` (Stage `5b/8`) | Automatically catches dead exports & test-only runtime orphans across all future milestones. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes Litmus Test? |
| --- | --- | --- | --- |
| **Eschew Materials / Material Substitution (`B3.1`)** | `if (feats.includes('eschew_materials'))` | `RuleOverride` `ruleKey: DND35E_RULE_KEY.IgnoreMaterialCostGpThreshold` (`value: 1` or higher) + `DnD35SpellComponentsSchema.{materialCostGp, focusCostGp, requiredComponentTag}` | **Yes** |
| **Penance Assignment (`B3.2`)** | Hardcoded `if (spell.id === 'atonement')` | `DnD35SpellEffectUnit` discriminated union variant `type: 'penance_assignment'` (`trackId`, `label`, `durationDays`, `completionDeedTags`, `watchedRules`) writing to `InvariantTrackComponent` | **Yes** |
| **Concentration Immunity (`B3.3`)** | Hardcoded feat/class check | `RuleOverride` `ruleKey: DND35E_RULE_KEY.ImmuneConcentrationLoss` (`value: true`) + `spell.requiresConcentration?: boolean` (or `duration` containing `'concentration'`) | **Yes** |
| **Rapid Spell Casting-Time Reduction (`B3.4`)** | `if (featId === 'rapid_spell')` | `DnD35MetamagicDescriptorSchema.castingTimeReduction`: `{ eligibleMinCastingTime, stepDownMap: Record<string, string> }` | **Yes** |
| **Repeat / Sacred / Sanctum / Sculpt / Searing / Smiting Metamagic (`B3.5`)** | Branching on metamagic feat IDs | Canonical sub-objects on `DnD35MetamagicDescriptorSchema`: `delayedEcho`, `damageConversion`, `locationCondition`, `aoeShapeRemapOptions`, `imbueTouchIntoWeapon` | **Yes** |
| **Purify Spell / Alignment-Tier Damage (`B3.6`)** | `if (metamagic === 'purify_spell')` | `alignmentDamageProfile: { good?: ..., neutral?: ..., evil?: ... }` (`multiplier`, `dieStepDelta`, `bonusPerDie`) on both `DnD35MetamagicDescriptorSchema` and `DnD35SpellEffectUnit[type='damage']` | **Yes** |
| **Ray / First-Ray / First-Round Conditions (`B3.7`)** | Ad-hoc boolean flags on combat functions | Canonical projected semantic tags (`delivery:ray`, `delivery:ranged_touch`, `delivery:first_ray`, `delivery:subsequent_ray`, `temporal:first_round_of_combat`) matched by existing `DnD35ModifierTagCondition` + optional `deliveryMode` / `firstDeliveryOnly` / `combatRoundMax` fields | **Yes** |
| **Descriptor-Conditional SR & Voluntary SR Toggle (`B3.8`, `B3.9`)** | `if (feat === 'psychic_refusal')` / `if (feat === 'reactive_resistance')` | Additive `StatModifier` target `'spell_resistance_bonus'` / `'power_resistance_bonus'` with `condition.effectTagsAny`; `PrerequisiteNode` `{ type: 'min_spell_resistance', minSr }`; `RuleOverride` `ruleKey: DND35E_RULE_KEY.ImmediateVoluntarySrToggle` | **Yes** |
| **Wand Extra-Charge CL / Residual Magic (`B3.10`)** | Hardcoded feat checks in `resolveDnD35eSpellItemEffect` | `RuleOverride`s `DND35E_RULE_KEY.WandExtraChargeClBonus` (`value: 2`) & `DND35E_RULE_KEY.ResidualMagicClCarry` (`value: true`); `ItemDefinition.casterLevel` / `ItemComponent.casterLevel` | **Yes** |
| **Multiplicative Range Modifiers (`B3.11`)** | `if (feats.includes('ranged_inspiration')) range *= 2` | `StatModifier` target `'pool_action_range_multiplier'` / `'ability_range_multiplier'` resolved via `resolveTypedModifiersWithBreakdown` | **Yes** |
| **Spell Cover Geometry (`B3.12`)** | `if (spell.id === 'blade_barrier')` | `FieldComponent.coverGeometry` authored on `DnD35SpellEffectUnit[type='field']` (`coverTier`, `blocksLoE`, `heightFt`, `coveragePercent`, `directedAgainstTarget`) | **Yes** |
| **Summon Control Budget (`B3.13`)** | Hardcoded `4 * cl` check for `'animate_dead'` | `DnD35SpellEffectUnit[type='summon'].controlBudget`: `{ poolKey, maxHdPerCl?, maxTotalHd?, maxCreatures?, overflowPolicy, commandRangeFt?, commandAction?, onConcentrationLost? }` | **Yes** |
| **Planar Transit & Dimensional Lock (`B3.15`)** | Hardcoded spell ID checks on teleport/blink | `DnD35SpellEffectUnit[type='planar_transit']` (`transitKind: 'teleport' \| 'ethereal' \| 'planar'`, `destinationPlaneId?`, `durationRounds?`, `allowsSwiftWithOverride?`) + `transit_blocked:*` tags on `StatusEffects` / `FieldComponent.suppressedTags` + `RuleOverride` `DND35E_RULE_KEY.QuickenedPlanarTransit` | **Yes** |
| **Resurrection, Reincarnate & Speak with Dead (`221A.2`)** | `switch (spell.id)` across 7 spells | `DnD35SpellEffectUnit` discriminated union variants `type: 'resurrection'` & `type: 'corpse_commune'` + Tier 3 `public/data/rulesets/dnd35e/reincarnate_tables.json` loaded in `loader.ts` | **Yes** |

**Hot-Loop Validation Guarantee:** All new Zod schemas (`CorpseRulesConfigSchema`, `DnD35SpellDefinitionSchema`, `DnD35MetamagicDescriptorSchema`, `PrerequisiteNodeSchema`, `DnD35ReincarnateTablesSchema`) are parsed strictly at **campaign load / editor save time** in `src/core/loader.ts` and `scripts/run-validator.ts` — **zero uncached `.parse()` calls** in turn, DAG, damage, or render loops.

---

## 4. Detailed Step-by-Step Implementation Architecture & Concrete Contracts

### Step 1 — Tier 1 Console Primitives & Tooling Foundations

#### 1A. `FieldComponent.coverGeometry` (`src/types/components/world_components.types.ts`)
```ts
export type FieldCoverTier = 'none' | 'soft' | 'standard' | 'improved' | 'total';

export interface FieldCoverGeometry {
  readonly coverTier: FieldCoverTier;
  readonly blocksLoE?: boolean | undefined;
  readonly heightFt?: number | undefined;
  readonly coveragePercent?: number | undefined;
  /** When set (e.g., Bigby's Interposing Hand), cover applies specifically against attacks from this attacker. */
  readonly directedAgainstEntityId?: EntityId | undefined;
}
```
Add `readonly coverGeometry?: FieldCoverGeometry | undefined;` to `FieldComponent`.

#### 1B. `ControllerLinkComponent` Control-Budget Fields (`src/types/components/actor_components.types.ts`)
Add optional fields to `ControllerLinkComponent`:
```ts
export type SummonControlLossPolicy = 'dismiss' | 'release_uncontrolled' | 'turn_hostile';

// Inside ControllerLinkComponent:
readonly controlPoolKey?: string | undefined;
readonly controlCostHd?: number | undefined;
readonly sourceCastId?: string | undefined;
readonly commandRangeFt?: number | undefined;
readonly onControlLost?: SummonControlLossPolicy | undefined;
```

#### 1C. `CorpseComponent.lastSpokenWithTurn` & Layered Corpse Decay (`src/types/components/world_components.types.ts`, `src/types/campaign/meta.ts`, `src/types/campaign/entity.ts`, `src/systems/corpse.system.ts`, `src/systems/death.system.ts`)
- Add `readonly lastSpokenWithTurn?: number | undefined;` to `CorpseComponent`.
- Extend `CorpseRulesConfigSchema` (`src/types/campaign/meta.ts:737`) with additive, priority-layered decay configuration:
```ts
export const CorpseDecayValueSchema = z.union([z.number().int().positive(), z.literal('never')]);
export type CorpseDecayValue = z.infer<typeof CorpseDecayValueSchema>;

export const CorpseDecayOverrideRuleSchema = z.object({
  priority: z.number().int().default(0),
  matchArchivedNotable: z.boolean().optional(),
  matchCreatureTypesAny: z.array(z.string().min(1)).optional(),
  matchSubtypesAny: z.array(z.string().min(1)).optional(),
  matchAppliedTemplatesAny: z.array(z.string().min(1)).optional(),
  matchEntityTemplateIdsAny: z.array(z.string().min(1)).optional(),
  matchTagsAny: z.array(z.string().min(1)).optional(),
  decayTurns: CorpseDecayValueSchema
});

// Added to CorpseRulesConfigSchema:
notableActorDecayTurns: CorpseDecayValueSchema.optional(),
decayTurnsByCreatureType: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
decayTurnsBySubtype: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
decayTurnsByTag: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
decayTurnsByAppliedTemplate: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
decayTurnsByEntityTemplateId: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
decayOverrideRules: z.array(CorpseDecayOverrideRuleSchema).optional(),
```
- Add optional `corpseDecayTurns: CorpseDecayValueSchema.optional()` on `EntityTemplateSchema` (`src/types/campaign/entity.ts`).
- Export `resolveCorpseDecayTurns(state, victimId, options?: { isArchivedNotable?: boolean; explicitDecayTurns?: number }): number` in `src/systems/corpse.system.ts` implementing the strict ascending specificity ladder (Layer 0 `defaultDecayTurns ?? 300` -> Layer 1 `notableActorDecayTurns` -> Layer 2 `creatureType` -> Layer 3 `subtype`/`tag` + `decayOverrideRules` -> Layer 4 `appliedTemplate` -> Layer 5 `entityTemplate` -> Layer 6 `suppressDecayTagsAny` / `'corpse:no_decay'` / explicit override).
- In `src/systems/death.system.ts`: compute `const willArchive = shouldArchiveDeceasedActor(nextState, entityId, deathDisposition);` *before* `spawnCorpseForSlainEntity` and pass `{ isArchivedNotable: willArchive }`!

#### 1D. `RulesetContract.resolveItemEffect` Optional `activationContext` (`src/types/ruleset.types.ts`, `src/systems/effects.system.ts`, `src/systems/zap.system.ts`, `src/types/components/item_components.types.ts`, `src/types/campaign/item.ts`)
```ts
export interface ItemEffectActivationContext {
  readonly itemEntityId?: EntityId | undefined;
  readonly extraChargesSpent?: number | undefined;
  readonly casterLevelOverride?: number | undefined;
  readonly useActorCasterLevel?: boolean | undefined;
}
```
- Add optional `readonly casterLevel?: number | undefined;` on `ItemComponent` and `casterLevel: z.number().int().positive().optional()` on `ItemDefinitionSchema`.
- Forward `{ itemEntityId: intent.itemEntityId }` from `effects.system.ts#processUseItemIntent` and `{ itemEntityId: intent.toolEntityId }` from `zap.system.ts#processWandZap`.

#### 1E. Tier 1 Dead-Soul Willingness & Procedural Dialogue Bridge (`src/systems/social/deceased_soul_dialogue.ts`, `src/systems/dialogue.system.ts`, `src/types/game-state.types.ts`, `src/types/trigger.types.ts`, `src/systems/trigger/social_consequences.ts`, `src/rendering/ui/modals/DialogueModal.tsx`, `src/core/save.ts`)
- Add optional metadata on `GameState.activeDialogue` (preserving save v5 compatibility in `save.ts:468, 828`):
```ts
readonly deceasedSoulContext?: {
  readonly mode: 'corpse_commune' | 'resurrection_negotiation';
  readonly casterEntityId: EntityId;
  readonly spellId: string;
  readonly casterLevel: number;
  readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly questionsRemaining?: number | undefined;
  readonly askedQuestionIds?: ReadonlyArray<string> | undefined;
  readonly negotiationAttempted?: boolean | undefined;
} | undefined;
```
- Create `src/systems/social/deceased_soul_dialogue.ts`:
  - `evaluateDeceasedSoulWillingness(state, casterId, deceasedEntityId)`: evaluates archived `SocialGraphComponent` edge (opinion, grudge, bonds), `ReligionComponent` vs caster deity polarity (`evaluateDeityRelationPolarity`), alignment delta, `NeedsComponent`/`MemoryComponent` life satisfaction vs `afterlifeDestinationId`, `AmbitionComponent` unfinished goals, and `casterId === record.killerEntityId` -> returns `{ disposition: 'willing' | 'hesitant' | 'refused', score, reasons: ReadonlyArray<string>, negotiationDc }`.
  - `buildDeceasedSoulDialogueTree(state, deceasedEntityId, context)`:
    - `'corpse_commune'` (*Speak with Dead*): synthesizes a dialogue tree listing questions derived from archived `MemoryComponent` (`Who killed you?`, `How did you die?`, `What do you know of...`, `What rumors/secrets did you carry?`), decrementing `questionsRemaining` on each pick and exiting cleanly at `0`.
    - `'resurrection_negotiation'` (hesitant/refusing soul): opens with a Ruskin-style procedural afterlife greeting citing `afterlifeDestinationId` & relation to caster, offering `[Appeal to Bonds / Shared Faith (Diplomacy DC N)]`, `[Invoke Unfinished Business / Justice]`, `[Promise Atonement]` (if caster was killer), or `[Let Their Soul Rest]`.
- Add 2 clean discriminated consequences on `ConsequenceActionSchema` (`src/types/trigger.types.ts`):
  - `{ type: 'ask_deceased_corpse_question', questionId: string }`
  - `{ type: 'negotiate_deceased_resurrection', approach: 'diplomacy' | 'shared_faith' | 'unfinished_business' | 'atonement_plea' }`
  handled in `src/systems/trigger/social_consequences.ts` (delegating revival acceptance to `RulesetContract.onDeceasedSoulAcceptedResurrection?` so Tier 1 never imports Tier 2!).
- Guard `dialogue.system.ts#startDialogue` and `DialogueModal.tsx` when `getDeceasedActorRecord(state, npcEntityId)` is active (skip live `addComponent(state, npcEntityId, Memory)`, fall back to `record.displayName` for speaker header, and read archived `MemoryComponent` / `TagsComponent` safely).

#### 1F. Automated Orphan-Export Detector (`scripts/audit-orphan-exports.ts`, `package.json`, `verify.sh`, `verify.bat`)
- Uses `typescript` compiler API (`ts.createProgram` from `tsconfig.json` + test files) to:
  1. Collect all exported runtime `function` symbols across `src/**/*.{ts,tsx}` (skipping `export type`, `interface`, entry files `src/main.ts`, `src/workers/*.ts`, and JSDoc-annotated `@test-helper` / `@public-api` symbols).
  2. Walk all `import` / `export ... from` / call-site identifier references across `src/` and `tests/` (resolving re-export hubs like `companions.ts` and `command_authority.ts` transitively so re-exported functions used by callers aren't false-flagged!).
  3. Report:
     - **Dead runtime exports** (`0` `src/` refs, `0` `tests/` refs)
     - **Test-only runtime orphans** (`0` `src/` refs, `>= 1` `tests/` refs, listing importing test files)
  4. Support `--strict` (exits non-zero on findings) and default warning/report mode (exits `0` with concise summary, matching `lint:filelength`).
- Wire `"lint:orphans": "bun scripts/audit-orphan-exports.ts"` in `package.json`, and add **Stage `[5b/8]`** directly after Stage `[5/8]` (`lint:deadcode`) in both `verify.sh` and `verify.bat`.

---

### Step 2 — Cartridge Spellcasting Integrity, XP Expenditure & Live Concentration (`B3.1`, `B3.2`, `B3.3`)

1. **New Protocol Keys (`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`):**
   - `DND35E_RULE_KEY.IgnoreMaterialCostGpThreshold = 'ignore_material_cost_gp_threshold'`
   - `DND35E_RULE_KEY.ImmuneConcentrationLoss = 'immune_concentration_loss'`
   - `DND35E_RULE_KEY.ImmediateVoluntarySrToggle = 'immediate_voluntary_sr_toggle'`
   - `DND35E_RULE_KEY.WandExtraChargeClBonus = 'wand_extra_charge_cl_bonus'`
   - `DND35E_RULE_KEY.ResidualMagicClCarry = 'residual_magic_cl_carry'`
   - `DND35E_RULE_KEY.QuickenedPlanarTransit = 'quickened_planar_transit'`
   - `DND35E_DELIVERY_TAG` (`delivery:ray`, `delivery:ranged_touch`, `delivery:melee_touch`, `delivery:first_ray`, `delivery:subsequent_ray`, `delivery:area`)
   - `DND35E_TEMPORAL_TAG` (`temporal:first_round_of_combat`)
   - `DND35E_TRANSIT_LOCK_TAG` (`transit_blocked:teleport`, `transit_blocked:planar`, `transit_blocked:ethereal`)

2. **New Serializable Fields on `DnD35EntityData` (`src/rulesets/dnd35e/types/dnd35e.types.ts`):**
```ts
export interface DnD35ActiveConcentrationState {
  readonly castId: string;
  readonly spellId: string;
  readonly spellLevel: number;
  readonly casterLevel: number;
  readonly sourcePath: string;
  readonly startedTurn: number;
  readonly maxDurationTurns?: number | undefined;
  readonly requiresStandardActionEachRound: boolean;
}

export interface DnD35PendingSpellEcho {
  readonly echoId: string;
  readonly spellId: string;
  readonly casterLevel: number;
  readonly triggerTurn: number;
  readonly targetEntityId?: number | undefined;
  readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly appliedMetamagicIds?: ReadonlyArray<string> | undefined;
}

export interface DnD35ImbuedTouchSpell {
  readonly spellId: string;
  readonly casterLevel: number;
  readonly expiresOnTurn: number;
  readonly weaponItemEntityId?: number | undefined;
}

// Additive optional fields on DnD35EntityData:
readonly activeConcentration?: DnD35ActiveConcentrationState | undefined;
readonly srSuppressedUntilTurn?: number | undefined;
readonly sanctumAreaId?: string | undefined;
readonly planarPhase?: 'material' | 'ethereal' | 'astral' | 'shadow' | string | undefined;
readonly planarPhaseExpiresTurn?: number | undefined;
readonly pendingSpellEchoes?: ReadonlyArray<DnD35PendingSpellEcho> | undefined;
readonly lastCastSpellCl?: number | undefined;
readonly lastCastSpellId?: string | undefined;
readonly lastCastSpellTurn?: number | undefined;
readonly imbuedTouchSpell?: DnD35ImbuedTouchSpell | undefined;
readonly combatStartedTurn?: number | undefined;
```

3. **Material & Focus Component Enforcement (`src/rulesets/dnd35e/magic/spell_cast_components.ts`):**
   - `validateAndConsumeSpellComponents(state, casterId, spell, dag, options)`:
     - Checks `spell.components.material`, `materialCostGp`, `focus`, `focusCostGp`, `divineFocus`, `requiredComponentTag`, and `casterCosts` (`material_gp`, `focus_gp`).
     - Evaluates `DND35E_RULE_KEY.IgnoreMaterialCostGpThreshold` (e.g. *Eschew Materials* = `1` gp): suppresses inexpensive (`<= threshold`) non-costly material components automatically.
     - For `divineFocus: true`: verifies actor carries an item tagged `'holy_symbol'` / `'divine_focus'` (unless `skipComponentCheck` test/SLA mode, since SLAs have no V/S/M/DF per PHB p. 180!).
     - For costly material (`materialCostGp > 0`): matches carried inventory item by `requiredComponentTag` / value (`itemDef.value >= materialCostGp` or `'spell_component:diamond'` + gp value) and **consumes** it (or deducts equivalent currency if campaign `allowGoldComponentSubstitution` fallback is active and no dedicated gem item exists, with strict item-first priority!).
     - For costly focus (`focusCostGp > 0`): verifies carried inventory item exists and is **reusable (not consumed)**.
     - Never checks components when `spell.classification === 'sp'` (Spell-Like Ability) or `isSpellLikeAbility === true`.

4. **Shared XP Expenditure & Penance Assignment (`src/rulesets/dnd35e/progression/xp_expenditure.ts` + `spell_cast_units.ts`):**
   - `evaluateAndSpendDnD35eXp(state, actorId, xpCost, options?)`: computes `levelFloor = computeXpThresholdForLevel(ecl)`, verifies `fighter.xp - xpCost >= levelFloor` (cannot drop a level by spending XP per PHB p. 174 / DMG p. 282), deducts `xpCost` atomically, and logs message.
   - Route `item_crafting.ts:555–565` and `spell_cast_resolver.ts` (`spell.components.xpCost` + `casterCosts[costType='xp']`) through `evaluateAndSpendDnD35eXp`.
   - Support new `DnD35SpellEffectUnit` variant `type: 'penance_assignment'` (`trackId`, `label`, `durationDays`, `completionDeedTags`, `watchedRules`) creating a timed `InvariantTrackComponent` entry on the target (e.g. *Atonement*).

5. **Live Concentration Maintenance & Disruption (`src/rulesets/dnd35e/magic/concentration_lifecycle.ts`):**
   - `beginSpellConcentration(state, casterId, config)`: terminates any previous `activeConcentration`, writes new `activeConcentration`.
   - `terminateActiveConcentration(state, casterId, reason)`: clears `activeConcentration`, revokes modifiers via `revokeModifiersByPathPrefix(mods, sourcePath)`, removes `StatusEffects` with matching `sourcePath` / `castId`, removes `FieldComponent` entities with `field.castId === castId`, and invokes `handleSummonControlLostByCastId(state, casterId, castId)`.
   - `onActorDamagedConcentrationCheck(state, victimId, netDamage, options?: { isContinuousDamage?: boolean; forcedRoll?: number })`: hooked into `dnd35e_damage_processor.ts#processDnD35eDamage` right after DR/ER/immunity and `DelayedDamageBuffer` interception! Checks `DND35E_RULE_KEY.ImmuneConcentrationLoss`, calls `maintainOrDisruptConcentration` (halving `netDamage` when `isContinuousDamage === true`), and invokes `terminateActiveConcentration` on failure.
   - `tickActorConcentrationOnTurnStart(state, entityId)`: invoked in `onDnD35eActorTurnStart`; expires if `maxDurationTurns` elapsed or caster is incapacitated (`unconscious` / `paralyzed` / `stunned` / `dazed` / `dying`).
   - Also expose `voluntarilyReleaseConcentration(state, entityId)` action helper.

---

### Step 3 — Metamagic Extensions, Delivery/Temporal Tags, SR Overhaul, Item CL & Range Multipliers (`B3.4`–`B3.11`)

1. **Metamagic Descriptor Schema Extensions (`src/rulesets/dnd35e/types/dnd35e_system.types.ts` + `spell_cast_helpers.ts` + `spell_cast_effects.ts` + `spell_cast_resolver.ts`):**
   - `castingTimeReduction?: { eligibleMinCastingTime: DnD35CastingTime; stepDownMap: Record<string, DnD35CastingTime> }` (*Rapid Spell* `B3.4`).
   - `delayedEcho?: { delayRounds: number; allowRetarget: boolean; echoCasterLevelDelta?: number }` (*Repeat Spell* `B3.5` — queues `DnD35PendingSpellEcho` processed at caster's `onDnD35eActorTurnStart`!).
   - `damageConversion?: { splitUntypedRatio?: number; splitDamageType?: string; bypassEnergyResistance?: boolean; halfDamageAgainstImmunity?: boolean; requiredSourceDamageTypes?: string[] }` (*Sacred Spell* 50% divine/untyped, *Searing Spell* fire bypasses resistance & deals half to fire-immune `B3.5`).
   - `locationCondition?: { requiresSanctum: boolean; inSanctumEffectiveLevelDelta: number; outOfSanctumEffectiveLevelDelta: number; inSanctumClDelta?: number }` (*Sanctum Spell* `B3.5`, paired with `setActorSanctumArea(state, actorId, areaId)`).
   - `aoeShapeRemapOptions?: ReadonlyArray<{ shape: DnD35AoEShape; radiusFt?: number; count?: number }>` (*Sculpt Spell* `B3.5`).
   - `imbueTouchIntoWeapon?: { maxHoldRounds: number }` (*Smiting Spell* `B3.5` — stores `imbuedTouchSpell` discharged on next melee hit in `dnd35e_combat_adapter.ts`!).
   - `alignmentDamageProfile?: { good?: AlignmentDamageTier; neutral?: AlignmentDamageTier; evil?: AlignmentDamageTier; lawful?: AlignmentDamageTier; chaotic?: AlignmentDamageTier }` (*Purify Spell* / *Damning Darkness* `B3.6` — `multiplier?: number`, `dieStepDelta?: number`, `bonusPerDie?: number`; evaluated identically for spells, SLAs, and spell-trigger items!).

2. **Delivery & Temporal Tag Projection (`B3.7`):**
   - In `spell_cast_effects.ts`: inside `for (let p = 0; p < projectiles; p++)`, project `delivery:ray` / `delivery:ranged_touch` / `delivery:melee_touch` / `delivery:area` and `p === 0 ? 'delivery:first_ray' : 'delivery:subsequent_ray'` into `effectTags`, and project `temporal:first_round_of_combat` into `selfTags` / `effectTags` when `combatStartedTurn !== undefined && state.globalTurn <= combatStartedTurn` (or round 1 of encounter).
   - Add optional `deliveryMode?: string`, `firstDeliveryOnly?: boolean`, `combatRoundMax?: number` on `DnD35ModifierTagConditionSchema` evaluated in `stacking_engine.ts` / `matchesModifierCondition`.

3. **SR Floor + Additive Bonus + Voluntary Set-Aside + `min_spell_resistance` Prerequisite (`B3.8`, `B3.9`):**
   - `resistance_resolver.ts`:
     - First check `dndData.srSuppressedUntilTurn !== undefined && state.globalTurn < dndData.srSuppressedUntilTurn` -> return `{ effectiveResistance: 0, voluntarilyLowered: true, ... }`.
     - Compute `floorSr = Math.max(baseSr, resolveTypedModifiers(floorMods, ctx))` and `additiveSr = resolveTypedModifiers(additiveMods, ctx)` (`spell_resistance_bonus` / `power_resistance_bonus`) -> `effective = Math.max(0, floorSr + additiveSr)`.
     - Export `toggleVoluntarySpellResistance(state, actorId, options?: { useImmediateAction?: boolean })`: consumes standard action (or immediate action if `DND35E_RULE_KEY.ImmediateVoluntarySrToggle` is active), sets `srSuppressedUntilTurn = state.globalTurn + 1`, and clears automatically in `onDnD35eActorTurnStart`.
   - Add `{ type: 'min_spell_resistance', minSr: number }` across all 5 exhaustive `PrerequisiteNode` files (`prerequisite_types.ts`, `prerequisite_schema.types.ts`, `prerequisites.ts`, `prerequisite_validator.ts`, `DnD35eInspector.tsx`).

4. **Item CL Override (`B3.10`) & Multiplicative Pool Range Modifiers (`B3.11`):**
   - `resolveDnD35eSpellItemEffect`: read `itemComp?.casterLevel ?? itemDef?.casterLevel ?? Math.max(1, spell.level * 2 - 1)`, apply `extraChargesSpent` CL bonus when `DND35E_RULE_KEY.WandExtraChargeClBonus` is active (deducting extra charges from `itemComp`), apply actor CL substitution when `DND35E_RULE_KEY.ResidualMagicClCarry` is active and `lastCastSpellId === spell.id && state.globalTurn - lastCastSpellTurn <= 1`, and honor explicit `activationContext.casterLevelOverride`.
   - `pool_ability_resolver.ts`: add helper `resolveEffectivePoolActionRangeFt(state, actorId, baseRangeFt, effectTags)` multiplying `baseRangeFt` by resolved `pool_action_range_multiplier` / `ability_range_multiplier` `StatModifier`s (`product` or `resolveTypedModifiers` defaulting to `1`) and route `aoe_damage_burst`, `aoe_ally_buff`, `aoe_remove_negative_levels_turning`, `ranged_touch_ray`, and `turn_or_rebuke_undead` through it.

---

### Step 4 — Spell-Created Cover Geometry, Summon Control Budgets & Planar Transit (`B3.12`, `B3.13`, `B3.14`, `B3.15`)

1. **Spell-Created Cover Geometry (`B3.12`):**
   - Extend `DnD35SpellEffectUnit[type='field']` in `spell_system.types.ts` with optional `coverGeometry` (`coverTier`, `blocksLoE`, `heightFt`, `coveragePercent`, `directedAgainstTarget`).
   - In `spell_cast_units.ts`: copy `coverGeometry` onto spawned `FieldComponent` (setting `directedAgainstEntityId: targetId` when `directedAgainstTarget: true`, e.g., *Bigby's Interposing Hand*).
   - In `src/rulesets/dnd35e/spatial/cover_senses.ts`: implement `evaluateSpatialCoverInState(state, origin, target, options?: { attackerId?: EntityId; defenderId?: EntityId; attackerHeightFt?: number; defenderHeightFt?: number })`:
     - Pre-collect active `FieldComponent` entities carrying `coverGeometry` once per raycast (hot-loop safe!).
     - Run base `evaluateCover` / `evaluateCover3D` for walls + intervening creatures, then intersect the ray with active cover fields (checking `directedAgainstEntityId` match, `heightFt`, and `coveragePercent >= 100` -> `'total'` / `blocksLoE: true`), returning the highest cover tier (`none < soft < standard < improved < total`).
   - Route all 6+ callers (`immediate_reactions.ts`, `pool_ability_resolver.ts`, `incarnum.ts`, `counterspell_interrupt.ts`, `aoe_rest.ts`, `stealth_resolver.ts`) through `evaluateSpatialCoverInState`.

2. **Summon Hydration Fix & Control Budgets (`B3.13`, `B3.14`):**
   - Extend `DnD35SpellEffectUnit[type='summon']` in `spell_system.types.ts` with optional `controlBudget`:
     ```ts
     controlBudget: z.object({
       poolKey: z.string().min(1),
       maxHdPerCl: z.number().positive().optional(),
       maxTotalHd: z.number().int().positive().optional(),
       maxCreatures: z.number().int().positive().optional(),
       overflowPolicy: z.enum(['release_oldest', 'block']).default('release_oldest'),
       commandRangeFt: z.number().int().positive().optional(),
       commandAction: z.enum(['free', 'move', 'standard', 'swift']).default('free'),
       onConcentrationLost: z.enum(['dismiss', 'release_uncontrolled', 'turn_hostile']).default('dismiss')
     }).optional()
     ```
   - Fix `spawnSummonedRaceActor` in `companion_spawning.ts` to accept `templateIds?: ReadonlyArray<string>` (applying templates via `applyDnD35eTemplateToActor`!) and `controlLinkMeta`.
   - Fix `spell_cast_units.ts:319` to ALWAYS route summons (with OR without `templateId`, plus legacy `creatureId` fallback lookup) through `spawnSummonedRaceActor`, then call `enforceSummonControlBudget(runningState, casterId, spawnedId, unit.controlBudget, cl)`!
   - Export `issueControlledSummonCommand(state, casterId, summonId, order)` enforcing `commandRangeFt` and `commandAction` cost, and `handleSummonControlLostByCastId(state, casterId, castId)` called by `terminateActiveConcentration`.

3. **Planar Transit Action Surface (`B3.15`):**
   - Create `src/rulesets/dnd35e/magic/planar_transit_resolver.ts`:
     - `isActorTransitBlocked(state, actorId, transitKind)`: checks actor `TagsComponent`, active `StatusEffects.grantedTags`, and active `FieldComponent.suppressedTags` at actor's tile for `transit_blocked:all` or `transit_blocked:${transitKind}` (*Dimensional Anchor*, *Dimensional Lock*).
     - `executeDnD35ePlanarTransit(state, actorId, request: { transitKind: 'teleport' | 'ethereal' | 'planar'; destinationPos?: ...; destinationPlaneId?: string; durationRounds?: number; actionCost?: 'standard' | 'swift' | 'free'; sourceId: string })`: verifies transit lock, resolves action cost (`swift` when `DND35E_RULE_KEY.QuickenedPlanarTransit` applies), updates `PositionComponent` (via Tier 1 displacement helper with `mode: 'teleport'`) or `DnD35EntityData.planarPhase` / `planarPhaseExpiresTurn`, and logs diegetic outcome.
   - Add `type: 'planar_transit'` unit to `DnD35SpellEffectUnitSchema` and handle in `spell_cast_units.ts`.

---

### Step 5 — Resurrection, Reincarnate, Soul Willingness & Dead-Soul Dialogue (`Task 221A.2`)

1. **Extend `applyPermanentLevelDrain` (`src/rulesets/dnd35e/progression/ledger_level_drain.ts`):**
   - Add optional 5th param `options?: { xpPolicy?: 'floor' | 'midpoint' }` (defaulting to `'floor'` so existing energy-drain tests are unchanged; `'midpoint'` sets `xp = Math.min(fighter.xp, Math.floor((xp(newEcl) + xp(newEcl + 1)) / 2))` per PHB p. 268).
   - Export `applyLevel1ResurrectionConDrain(state, entityId, conLoss, rebuildFn)` handling 1st-level actors (`history.length <= 1` -> `con.base -= conLoss`, failing cleanly if `con.base === null || con.base <= conLoss`).

2. **Add Tier 3 Reincarnate Table Registry (`public/data/rulesets/dnd35e/reincarnate_tables.json` + `src/core/loader.ts` + `DnD35SystemContent`):**
   - Author PHB p. 270 `d100` `humanoid_standard` table mapping roll ranges to canonical race IDs already present in `public/data/rulesets/dnd35e/races/` (verified against loaded race IDs by `scripts/run-validator.ts`!).

3. **Create `src/rulesets/dnd35e/magic/resurrection_resolver.ts`:**
   - Handles two new `DnD35SpellEffectUnit` discriminated union variants:
     - `type: 'resurrection'`:
       ```ts
       {
         type: 'resurrection',
         maxDeadTurnsBase?: number, // e.g. 1 for Revivify
         maxDeadDaysPerCl?: number, // e.g. 1 for Raise Dead
         maxDeadDaysFlat?: number,  // e.g. 7 for Reincarnate
         maxDeadYearsPerCl?: number, // e.g. 10 for Resurrection / True Resurrection
         requiresIntactCorpse: boolean,
         requiresAnyRemains: boolean,
         levelLoss: number, // 0 for Revivify / True Resurrection, 1 for Raise Dead / Resurrection / Reincarnate
         level1ConLoss: number, // 2 for Raise Dead / Resurrection / Reincarnate
         restoredHpPolicy: 'minus_one_stable' | 'one_per_hd' | 'full',
         excludedCreatureTypes: ReadonlyArray<string>,
         excludedCausesOfDeath: ReadonlyArray<string>, // e.g. ['old_age', 'death_effect']
         allowNonNativeOutsiders?: boolean,
         reincarnateTableId?: string,
         bypassWillingnessCheck?: boolean // false for all RAW spells; optional campaign toggle
       }
       ```
     - `type: 'corpse_commune'` (*Speak with Dead*):
       ```ts
       {
         type: 'corpse_commune',
         questionsPerTwoCl: number,
         cooldownDays: number, // 7 days RAW
         willSaveIfAlignmentDiffers: boolean
       }
       ```
   - Execution flow for `resolveDnD35eResurrectionUnit`:
     1. Locate `DeceasedActorArchiveRecord` (via target corpse's `CorpseComponent.sourceEntityId`, or direct `deceasedEntityId` target for *True Resurrection* / *Wish*).
     2. Validate death-time window against `state.globalTurn - record.diedAtTurn` (`getTurnsPerDay(state)`), corpse/remains presence, `record.disposition` (`soul_destroyed` fails; `banished_native_plane` fails; non-native outsiders require `allowNonNativeOutsiders`), `record.causeOfDeath` (`CAUSE_OF_DEATH_OLD_AGE`, `'death_effect'`), and archived `creatureType` (`construct`, `undead`, `elemental`, `outsider`).
     3. Run `evaluateDeceasedSoulWillingness(state, casterId, record.entityId)`:
        - `'willing'` -> execute `completeDnD35eResurrection(...)` immediately!
        - `'hesitant'` or `'refused'` -> open Tier 1 `startDeceasedSoulDialogue(state, casterId, record.entityId, 'resurrection_negotiation', ...)` so the soul speaks diegetically and can be persuaded or decline!
     4. `completeDnD35eResurrection`:
        - Calls Tier 1 `restoreDeceasedActorToWorld(state, record.entityId, targetPos, { restoredHp, removeCorpse: true, bypassResurrectableCheck })` (which also triggers `sanitizeDnD35eResurrectedActor`, updated to clear `activeConcentration`, `srSuppressedUntilTurn`, `pendingSpellEchoes`, `imbuedTouchSpell`).
        - Applies `levelLoss` (`applyPermanentLevelDrain(..., { xpPolicy: 'midpoint' })`) or Level-1 `applyLevel1ResurrectionConDrain`, or *Reincarnate* physical racial swap (`reincarnateTableId` rolling via deterministic `rng.getUniformInt(1, 100)`), and sets final HP (`-1` stable for *Revivify*, `totalHd` for *Raise Dead*, `maxHp` for *Resurrection* / *True Resurrection* / *Reincarnate*).
        - Records a positive opinion modifier (`resurrected_by`) in `SocialGraphComponent` when restored!
   - Execution flow for `resolveDnD35eCorpseCommuneUnit` (*Speak with Dead*):
     1. Validate target has `CorpseComponent`, is not undead/construct, and `corpse.lastSpokenWithTurn === undefined || state.globalTurn - corpse.lastSpokenWithTurn >= cooldownTurns`.
     2. If caster alignment differs from archived alignment, roll corpse Will save (`1d20 + archivedWillSave vs spellDc`); on success, corpse resists and sets `lastSpokenWithTurn`.
     3. Stamp `corpse.lastSpokenWithTurn = state.globalTurn` and open Tier 1 `startDeceasedSoulDialogue(state, casterId, corpse.sourceEntityId, 'corpse_commune', { questionsRemaining: Math.max(1, Math.floor(cl / 2)) })`.

---

### Step 6 — Tier 3 Content Authoring & `default` Campaign Showcase

- **Author / Upgrade Spell JSONs (`public/data/rulesets/dnd35e/spells/`):**
  - Upgrade `raise_dead.json` (real `resurrection` unit + `5000 gp` diamond component).
  - Upgrade `speak_with_dead.json` (real `corpse_commune` unit).
  - Author `revivify.json`, `resurrection.json`, `true_resurrection.json`, `reincarnate.json`, `wish.json` (revival mode + `5000 XP`).
  - Upgrade `blade_barrier.json` (`coverGeometry` field), `summon_monster_iii.json` (canonical `summonPool` with `templateId: "celestial"`), `animate_dead.json` (`controlBudget` `4 HD/CL`), `dimension_door.json` (real `planar_transit` unit).
  - Author / verify representative Batch 3 showcase spells & feats as needed (`dimensional_anchor.json`, `dimensional_lock.json`, `ethereal_jaunt.json`, `eschew_materials.json`, `rapid_spell.json`, `repeat_spell.json`, `sacred_spell.json`, `sanctum_spell.json`, `sculpt_spell.json`, `searing_spell.json`, `smiting_spell.json`, `purify_spell.json`, `psychic_refusal.json`, `reactive_resistance.json`, `reckless_wand_wielder.json`, `residual_magic.json`, `ranged_inspiration.json`, `quicken_manifestation.json`, `atonement.json`).
- **Author `public/data/rulesets/dnd35e/reincarnate_tables.json`.**
- **Update `public/data/campaigns/default/`:**
  - Add diamond material items (`diamond_1000gp`, `diamond_5000gp`, `diamond_10000gp`, `diamond_25000gp`) and scrolls (`scroll_revivify`, `scroll_raise_dead`, `scroll_speak_with_dead`, `scroll_blade_barrier`, `scroll_dimensional_anchor`) to merchant/temple stock.
  - Showcase layered `rules.corpse` decay overrides (`defaultDecayTurns: 300`, `notableActorDecayTurns: 144000`, `decayTurnsByCreatureType: { dragon: 28800 }`).

---

### Step 7 — Authentic Live-Pipeline Tests, Verification & Task 221A.3 Catalogue Freshness Sync

- **Authentic Live-Pipeline Test Suites (zero synthetic `DnD35EntityData` shortcut blobs):**
  1. `tests/rulesets/dnd35e/m221a_spell_integrity_concentration.test.ts`: Builds real characters via `applyCharacterCreationToPlayer` + chronological `applyLevelUpToActor`, equips real inventory components/holy symbols, tests material/focus/Eschew Materials enforcement, XP debit with level-floor blocking (both spellcast & `item_crafting.ts`), *Atonement* penance `InvariantTrackComponent`, and live `processDnD35eDamage` -> `onActorDamagedConcentrationCheck` (including *Steely Resolve* delay, DR zero-damage skip, continuous half-damage DC, and full `sourcePath` + field + summon teardown on failure).
  2. `tests/rulesets/dnd35e/m221a_metamagic_sr_itemcl_range.test.ts`: Exercises *Rapid Spell* casting-time reduction, *Repeat*/*Sacred*/*Sanctum*/*Sculpt*/*Searing*/*Smiting*/*Purify* metamagic through live `executeDnD35eSpellCast`, delivery/first-ray/first-round tags, additive `spell_resistance_bonus` stacking over base SR, voluntary SR toggle + `min_spell_resistance` prerequisite, wand activation via live `processWandZap` / `processUseItemIntent` with `itemEntityId` CL + extra-charge CL override + *Residual Magic*, and multiplicative range modifier on `pool_ability_resolver.ts`.
  3. `tests/rulesets/dnd35e/m221a_cover_summons_planar.test.ts`: Casts *Blade Barrier* / directional cover field and verifies `evaluateSpatialCoverInState` across combat/AoE/reactions, casts templated *Summon Monster* & *Animate Dead* verifying full hydrated `DnD35EntityData` + template application + HD/creature control-budget overflow + command range + concentration-drop control loss, and executes *Dimension Door* / *Ethereal Jaunt* blocked by *Dimensional Anchor* / *Dimensional Lock* and swift-cast with *Quicken Manifestation*.
  4. `tests/rulesets/dnd35e/m221a_resurrection_afterlife_corpse.test.ts`: Real combat kill through `processDeathSystem` -> layered priority corpse decay verification -> `GameState.deceasedActors` archive -> *Speak with Dead* corpse-imprint Will save & `DialogueModal` question flow (zero map ghosts, 1-week cooldown) -> *Revivify* (1-round window, -1 HP stable, 0 level loss), *Raise Dead* (-1 level + midpoint XP, Level-1 `-2 CON`, death-effect/old-age/undead rejection), *Resurrection*, *True Resurrection* (no remains, outsider support), *Reincarnate* (racial body swap preserving mental stats/social graph/EntityId), *Wish* (5,000 XP), and hesitant-soul procedural dialogue negotiation (swaying vs refusal).
  5. `tests/scripts/audit_orphan_exports.test.ts`: Verifies `scripts/audit-orphan-exports.ts` detects dead exports, detects test-only runtime orphans, resolves re-export hubs, and respects `@test-helper` / `@public-api` tags.
- **Task 221A.3 — Audit Catalogue Freshness & Prompt Kit Sync:**
  - Close all 15 Batch 3 rows in `docs/dnd35e/corpus/catalogue/audit/gaps-cartridge.jsonl` with verbatim live-test evidence.
  - Update governing SPOC/schema paths in `primitives-cartridge.jsonl` & `primitives-console.jsonl`.
  - Refresh fingerprints (`normalize_primitive_fingerprints.ts`, `inventory.json`, `review_lineage.ts`) and verify `bun scripts/validate-audit-catalogue.ts` exits `0` with `0` stale records (without promoting corpus rows outside M222.5).
  - Run `bun run generate:prompt-kit`, `bun run map:ssot`, and full `./verify.sh` (all 8 stages + new Stage `5b/8` `lint:orphans`).

---

## 5. Cascading Effects & Architectural Dependency Check (`lint:arch`)

- **Downward Dependencies Preserved:**
  - `src/systems/social/deceased_soul_dialogue.ts` -> imports ONLY `src/systems/`, `src/core/ecs/`, `src/types/`, `src/constants/` (never imports `src/rulesets/dnd35e/`!).
  - `src/systems/trigger/social_consequences.ts` -> invokes optional `getActiveRuleset(state).onDeceasedSoulAcceptedResurrection?` hook (IoC, zero upward Cartridge import).
  - `src/rendering/ui/modals/DialogueModal.tsx` -> reads `getDeceasedActorRecord` from `src/systems/deceased_archive.system.ts` (standard `rendering -> systems` downward edge).
  - `src/rulesets/dnd35e/magic/*` -> downward into `src/rulesets/dnd35e/types/`, `src/rulesets/dnd35e/constants/`, `src/systems/`, `src/core/`.
- **Save Schema (`CURRENT_SAVE_SCHEMA_VERSION = 5`, `CURRENT_ARCHIVE_SCHEMA_VERSION = 1`):** 100% additive optional fields; zero breaking migration. `save.ts` serializes/deserializes optional `activeDialogue.deceasedSoulContext` cleanly.
- **SSOT & Docs Parity:** Update `docs/ssot/ssot_console.json` & `docs/ssot/ssot_dnd35e.json` for all newly created `.ts` files and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

Five concrete implementation traps & edge cases resolved explicitly before writing code:

1. **Trap 1 — `DialogueModal` & `save.ts` Handling Archived `npcEntityId` Safely:**
   - *Risk:* `DialogueModal.tsx:70` calls `resolveEntityDisplayName(state, npcEntityId)` and `dialogue.system.ts:883` writes `Memory.timesTalked` into `state.components`. For an archived soul (`!state.entities.includes(npcEntityId)`), `addComponent` would create a phantom live entity entry in `state.components`, and `resolveEntityDisplayName` might fall back to `"Entity #42"`.
   - *Resolution:* Update `resolveEntityDisplayName` (`src/core/ecs/ecs_display.ts`) to check `state.deceasedActors?.[String(entityId)]?.displayName` when no live components exist; guard `startDialogue` and `DialogueModal` when `activeDialogue.deceasedSoulContext !== undefined` so zero writes hit `state.components`; serialize `deceasedSoulContext` via conditional spread in `save.ts:468, 828` honoring `exactOptionalPropertyTypes: true`.
2. **Trap 2 — Re-Entrant Concentration Break & Summon Cleanup Ordering:**
   - *Risk:* If a caster takes lethal damage in `processDnD35eDamage`, calling `terminateActiveConcentration` after `DeathComponent` is attached or mid-loop could try to mutate a removed entity or trigger duplicate field removals.
   - *Resolution:* In `processDnD35eDamage`, run `onActorDamagedConcentrationCheck` immediately after net damage is subtracted from HP and **before** `removeEntity` runs (and if the caster dies or drops to `<= 0` HP / unconscious, concentration breaks automatically without rolling!). Also guard `terminateActiveConcentration` to check entity presence before removing fields/summons.
3. **Trap 3 — `Reincarnate` Racial Swap Without Corrupting Horizon-1 `levelHistory`:**
   - *Risk:* `rebuildActorFromLevelHistory` rebuilds stats from `dndData.levelHistory` + `dndData.raceId`. If *Reincarnate* directly mutates derived stats instead of updating `dndData.raceId` and adjusting physical base ability scores by `(newRaceMod - oldRaceMod)` before calling `rebuildActorFromLevelHistory`, the next level-up would revert the body swap!
   - *Resolution:* *Reincarnate* swaps `dndData.raceId = newRaceId`, transfers racial physical ability adjustments (`str`/`dex`/`con`) cleanly while preserving `int`/`wis`/`cha` and `levelHistory`, updates `sizeCategory`, `movementModes`, `naturalWeapons`, `senses`, `TagsComponent`, and `RenderableComponent` from the new `DnD35RaceDefinition`, and calls `rebuildActorFromLevelHistory` so Horizon-1/2/3 stay 100% consistent across future level-ups.
4. **Trap 4 — `evaluateSpatialCoverInState` Hot-Loop Performance:**
   - *Risk:* Calling `evaluateSpatialCoverInState` inside `aoe_rest.ts` (for every tile of a 20-ft burst) could scan `state.entities` `O(N * tiles)` times per cast if cover fields are re-queried on every tile.
   - *Resolution:* Export a lightweight `collectActiveCoverFields(state)` helper returning `ReadonlyArray<ActiveCoverField>` and accept optional `precomputedCoverFields?: ReadonlyArray<ActiveCoverField>` on `evaluateSpatialCoverInState`, so AoE loops collect active cover fields **once per cast** (`O(N)` once, `O(F)` tiny check per tile where `F` is usually `0..3`!).
5. **Trap 5 — `scripts/audit-orphan-exports.ts` Zero False Positives Across Re-Export Hubs & Windows/Linux:**
   - *Risk:* Barrel/facade files (`companions.ts`, `command_authority.ts`, `types/components.types.ts`) re-export symbols from sub-modules; naive string grep would flag the original sub-module function as "only used by facade" or miss indirect calls, and Windows backslashes in `verify.bat` could break path matching.
   - *Resolution:* Normalize all paths to POSIX forward slashes (`path.posix`), use TypeScript's `ts.TypeChecker` / `Program` to build an import-graph resolving `export { foo } from './bar'` chains transitively, filter strictly to runtime `function` declarations/const-arrow-function exports (excluding pure types, interfaces, enums, constants, and `src/main.ts` / worker entries), and respect `@test-helper` / `@public-api` JSDoc tags.

---

## Phase 2 Implementation Plan Checklist Verification

- [x] **Re-Evaluate Generalizations Against Concrete Design:** Re-verified all 5 Tier 1 extensions with explicit reuse contracts and non-goals (Section 1).
- [x] **SPOC & Reuse Table:** Mapped all 12 canonical SPOC units, scheduled SPOC extensions as Step 1 before feature callers, and explicitly planned Old-Brain Eviction for `spell_cast_units.ts:319`, `item_crafting.ts:555`, `raise_dead.json`, and `speak_with_dead.json` (Section 2).
- [x] **Declarative Purity & Canonical Schema Audit:** Verified all 14 behaviors pass the "New Content Mod" Litmus Test with zero alias sprawl and zero uncached Zod `.parse()` in hot loops (Section 3).
- [x] **Cascading Effects & Dependency Check:** Verified `lint:arch` downward dependencies, save v5 additive compatibility, `default` campaign showcase, prompt-kit, and SSOT map regeneration (Section 5).
- [x] **Authentic Live-Pipeline Test Strategy:** Planned 5 live-pipeline test suites using real character creation, level-up, equipment, combat/damage, death archival, spellcasting, and dialogue entry points (Step 7).
- [x] **Task-Specific Planning Considerations *(Self-Extending)*:** Identified and resolved 5 concrete implementation traps before coding (Section 6).
