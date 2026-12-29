# Milestone 254a — Tier 1 Status Lifecycle, Consumable/Activation SPOC & Rule #22 Fixes (Phase 2 Implementation Plan)

> **Milestone Spec:** `docs/MILESTONES.md` — **Phase 66**, **Milestone 254a** (`Task 254a.1` & `Task 254a.2`).
> **Confirmed Research:** `docs/research_notes.md` (Phase 1 confirmed; covers bugs **`B1`**, **`B2`**, **`B3`**, **`B8`**, and Tier 1 **`B10`**).
> **Rules Enforced:** `AGENTS.md` Rules #12 (no `any`), #13 (no magic values), #16 (Three-Tier Console placement), #21 (Behavioral Traits & Macro-Behavior Strategies), #22 (`Validate → Execute → Commit`), §3 (`exactOptionalPropertyTypes: true`, exhaustive switches with `assertNever`), §8 (downward acyclic dependencies, <300 LOC leaf modules).

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Generalizations Against Concrete Design** (Section 1)
- [x] **SPOC & Reuse Table + Old-Brain Eviction** (Section 2)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 3)
- [x] **Step-by-Step Concrete Design & Code Snippets** (Section 4)
- [x] **Cascading Effects & Dependency Check** (Section 5)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 6)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 7)

---

## 1. Re-Evaluate Generalizations Against Concrete Design

Testing each confirmed research generalization against real TypeScript interfaces, file-length limits, and dependency graphs:

| Primitive / Module | Still the Right Generalization at Code Level? | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| **`StatusStackingMode` + `STATUS_STACKING_STRATEGIES` + `buildStatusMetadataPatch`** (`src/types/campaign/entity.ts`, `src/systems/status/status_apply.ts`) | **Yes.** A 4-mode typed strategy map (`'refresh_max' \| 'replace' \| 'stack_instances' \| 'extend'`) + single compile-time-verified `ACTIVE_STATUS_METADATA_KEYS` table shrinks `status_apply.ts` by ~90 lines and makes `B1` drift a TypeScript compile error. | Resolves stacking mode in precedence order: `metadata?.stackingMode` → legacy `allowMultipleInstances` (`'stack_instances'`) / `replaceExisting` (`'replace'`) → `def?.stackingMode` → `'refresh_max'`. Applies identical metadata overlay on create, refresh, and extend. | Does **not** absorb Tier 2 D&D 3.5e affliction recovery modes (`afflictions/affliction_profile.ts`). Does **not** change `ActiveStatusEffect` serialized JSON fields. |
| **`evaluateStatusTemporalStep`** (`src/systems/status/status_tick.ts`) | **Yes.** Unifying `step = 1` and `step = k` temporal countdown/anchor/secondary-stage evaluation eliminates ~110 duplicated lines and fixes bulk-jump secondary-stage provenance loss while keeping $O(k)$ bulk jumps intact. | Purely evaluates 1 active non-suspended status across `step >= 1` turns (aura anchor, sight anchor, permanent, finite duration, progression due flag, legacy secondary stage), returning kept/expired/auraExpired/dueProgression/secondaryResolved + damage provenance. | Does **not** merge movement-step `syncActorAuraAnchoredStatuses` (`status_aura_anchor.ts`) or break `hasPerTurnStatusActivity` / `getNextStatusProgressionJumpCap` $O(k)$ guarantees. |
| **`validate*ActivationBudget` & `commit*ActivationBudget`** (`src/systems/effects/activation_budget.ts`) | **Yes.** Splitting validation (read-only) from commit (mutation) is ~40 lines and enforces Rule #22 across `processUseAbilityIntent`, `activateConsumableItem`, and `processReactions`. Evicting unused `consume*` wrappers avoids `lint:orphans` dead-export failures. | `validate*` returns `{ allowed, refreshedBudget, remainingIfCommitted, reason? }` with zero state mutation. `commit*` writes the decremented `ActivationBudgetState` only after fallible execution succeeds. | Does **not** manage D&D 3.5e spell slots, resource pools, or combat action economy (Tier 2 `M254b`). |
| **`consumeItemChargeOrRemove`** (`src/systems/inventory/item_charges.ts`) | **Yes.** A ~70-line pure leaf module (imports only `ecs_core.ts` & `types/`) replaces 10 scattered inventory-filter / charge-decrement / `removeEntity` blocks and fixes `light_emitter.system.ts` multi-charge oil deletion (`B8`). | Decrements `charges` by `count` (default `1`, resolving `itemComp.charges ?? fallbackInitialCharges ?? 1`). On `<= 0`, either removes from owner's inventory + `removeEntity` (`onDepleted: 'destroy'`, default) or sets `charges: 0` (`onDepleted: 'keep_at_zero'`). Returns `{ state, consumed, depleted, remainingCharges }`. | Does **not** handle `projectile.system.ts` ground-drop relocation (1-charge thrown spears move to floor tiles, not destroyed). Does **not** handle currency absorption (`inventory.system.ts:208`). |
| **`activateConsumableItem`** (`src/systems/effects.system.ts`) | **Yes.** Placing `activateConsumableItem` directly in `src/systems/effects.system.ts` (already imported by `apply.system.ts`, `trigger/player.ts`, `zap.system.ts`, `action.registry.ts`) prevents circular imports and unifies all 3 consumable activation flows (`processUseItemIntent`, `apply.system.ts:917`, `trigger/player.ts:apply_item_effect`) with consistent `activationBudget`, identification, `activationContext`, `onItemConsumed`, and charge consumption. | Enforces Validate (`validateItemActivationBudget`) → Execute (`applyItemEffect` with `activationContext` + `ruleset.onItemConsumed`) → Commit (`commitItemActivationBudget` + `consumeItemChargeOrRemove` when `!budgetDef || hasExplicitFiniteCharges`). Configurable flags `{ consumeCharges, emitItemUsedEvent, identifyForActor, logMessageMode }` cover all 3 callers without branching on caller identity. | Does **not** replace `apply.system.ts:1014` organic scavenging nourishment payload (which only reuses `consumeItemChargeOrRemove` and keeps its own `satisfyActorNeed` + `onItemConsumed` call). Does **not** own D&D 3.5e UMD/scroll-CL math (`item_activation.ts`). |
| **`queueDamageInstance` & `queueDamageInstances`** (`src/systems/combat/damage_queue.ts`) | **Yes.** A ~40-line pure leaf module (imports only `ecs_core.ts` & `types/`) eliminates 17 Tier 1 copy-paste blocks across 13 files with zero circular dependencies (`damage.system.ts` imports `status-effect.system.ts`, so leaf placement is mandatory). | Appends 1 or N `DamageInstance` entries onto `targetId`'s `ComponentType.Damage` component (creating it if absent; no-op when `instances.length === 0`). | Does **not** run `processDamageSystem` or mutate HP directly. Tier 2 cartridge call-site adoption is intentionally deferred to `M254b`/`M254c` to keep `M254a` surgical. |

---

## 2. SPOC & Reuse Table + Old-Brain Eviction

New/extended SPOC units are scheduled as **Step 1** before migrating any caller.

| Operation / Concern | Canonical SPOC Unit (Create / Extend / Reuse) | Call Sites Routed Through It | Bypass / Duplication Prevented (Old-Brain Eviction) |
| --- | --- | --- | --- |
| **Damage queue append** | **Create** `src/systems/combat/damage_queue.ts` (`queueDamageInstance`, `queueDamageInstances`) | 17 Tier 1 sites across 13 files: `effects.system.ts`, `spatial_effects.ts` (2), `status_tick.ts` (unified), `healing.system.ts` (multi-instance), `trigger/systemic.ts`, `trigger/systemic_entity.ts`, `projectile.system.ts`, `fluid_physics.ts`, `gravity.system.ts`, `breath.system.ts`, `lifecycle.system.ts`, `field.system.ts` (2), `map/structural_support.ts` (2) | Evicts 17 manual `getComponent(Damage) → spread/create → addComponent(Damage)` blocks. |
| **Item charge decrement & removal** | **Create** `src/systems/inventory/item_charges.ts` (`consumeItemChargeOrRemove`) | 10 Tier 1 sites: `effects.system.ts` (`activateConsumableItem`), `apply.system.ts` (consumable + organic scavenge), `trigger/player.ts` (`consume_item`), `light_emitter.system.ts` (`refuelLightEmitter`), `durability.system.ts` (`spikeDoorWithIronSpike`), `disguise.system.ts` (`applyDisguiseWithTool`), `religion.system.ts`, `social_action_executor.ts`, `zap.system.ts` (`onDepleted: 'keep_at_zero'`) | Evicts `consumeOneOfferedItemFromInventory` (`religion.system.ts:753`), `consumeOneGiftItemFromInventory` (`social_action_executor.ts:1108`), and 7 inline charge/inventory removal blocks; fixes multi-charge oil deletion (`B8`). |
| **Calendar activation budget (Rule #22)** | **Extend** `src/systems/effects/activation_budget.ts` (`validateItemActivationBudget`, `commitItemActivationBudget`, `validateActorAbilityActivationBudget`, `commitActorAbilityActivationBudget`) | `effects.system.ts` (`activateConsumableItem`, `processUseAbilityIntent`), `reaction.system.ts` (`processReactions` guard) | **Old-Brain Eviction:** Replaces single-step `consumeItemActivationBudget` and `consumeActorAbilityActivationBudget` (0 external test imports) so no caller can mutate budget before fallible execution (`B3`) and `lint:orphans` stays at 0. |
| **Status metadata merge & stacking** | **Extend** `src/systems/status/status_apply.ts` (`buildStatusMetadataPatch`, `resolveStatusStackingMode`, `STATUS_STACKING_STRATEGIES`) + `src/types/campaign/entity.ts` (`StatusStackingModeSchema`) | `applyStatusEffect` (all 60+ Console/Cartridge callers) | Evicts the duplicated 37-field manual spread in `status_apply.ts:226–293` (fixes `B1`: 8 dropped refresh fields). |
| **Status temporal ticking** | **Extend** `src/systems/status/status_tick.ts` (`evaluateStatusTemporalStep`) | `tickActorStatusEffectsSingleTurn` (`step = 1`) and `advanceActorStatusEffectsByTurns` (`step = k`) | Evicts duplicated countdown/progression/secondary-stage/damage logic in `status_tick.ts:442–525` and fixes bulk secondary-stage provenance loss. |
| **Status removal & def/suspension lookups** | **Reuse** `removeStatusEffect`, `resolveStatusDefForEffect`, `collectSuspendedStatusSets`, `isStatusEffectSuspended` | `rest.system.ts` (`wakeSleepingActor`, `evaluateRestSafety`), `trigger/systemic.ts` (`applyHealAndCureConsequence`), `healing.system.ts` (`resolveActorVitalityProfile`), `lifecycle/reproduction.system.ts` (`resolveEffectiveFertility`) | Evicts 2 direct `activeEffects.filter` bypasses and 3 raw `state.campaign.status[active.effectId]` lookups (`B10`). |
| **Consumable activation** | **Create** `activateConsumableItem` in `src/systems/effects.system.ts` | `processUseItemIntent`, `apply.system.ts:917`, `trigger/player.ts:apply_item_effect` (+ `reaction.system.ts` exhausted-budget guard) | Evicts 3 divergent consumable activation implementations; guarantees `activationBudget`, `activationContext`, `onItemConsumed`, and `def.consumable.charges` everywhere (`B8`). |
| **Trap `captureProfile` Rule #22 ordering** | **Fix in-place** `src/systems/trigger/systemic.ts` (`processTraps`) | `processTraps` | Evicts premature disarm/reveal/triggerCount mutation before `captureProfile` tag validation (`B2`). |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Status stacking behavior on re-application** | Hardcoding `if (effectId === 'poison')` or requiring `.ts` callers to pass `replaceExisting` / `allowMultipleInstances` | Canonical `StatusStackingModeSchema = z.enum(['refresh_max', 'replace', 'stack_instances', 'extend'])` added as optional `stackingMode` on `StatusEffectDefinitionSchema` (`src/types/campaign/entity.ts`) + optional runtime override on `ActiveStatusEffectMetadata` | **Yes.** A campaign author declares `"stackingMode": "extend"` / `"replace"` / `"stack_instances"` in `status.json` with zero `.ts` edits. |
| **Item activation budget & charge depletion** | Hardcoding item categories/IDs (e.g., `if (itemId === 'oil_flask')`) for depletion vs calendar preservation | Uses existing canonical `ItemDefinition.activationBudget`, `ItemEffectDefinition.activationBudget`, `ItemDefinition.consumable.charges`, and `ItemComponent.charges` uniformly across all consumable/tool SPOCs | **Yes.** Any modded item declaring `activationBudget` and/or `charges` behaves identically across Inventory, Apply, Reactions, and Refuel with zero `.ts` edits. |
| **Tainted consumable exposure (`onItemConsumed`)** | Only checking taint inside `apply.system.ts` for `'eat'`/`'drink'` verbs | Unified `activateConsumableItem` derives canonical verb (`'eat' \| 'drink' \| 'apply'`) and invokes `getActiveRuleset(nextState).onItemConsumed` for all consumable flows | **Yes.** Any modded tainted food/potion triggers exposure regardless of how the player activates it. |
| **Capture snare target filtering** | Disarming/revealing before checking `captureProfile` tags | Evaluates `captureProfile.allowedTargetTagsAny` / `excludedTargetTagsAny` read-only against effective actor tags before mutating `TrapComponent` or `Renderable` | **Yes.** Any modded capture trap with custom tag filters stays armed and hidden against non-matching actors. |

- **Zero alias sprawl:** `stackingMode` is the single canonical JSON field name. Legacy runtime-only booleans (`replaceExisting`, `allowMultipleInstances`) remain on `ActiveStatusEffectMetadata` strictly for call-site backward compatibility and map cleanly inside `resolveStatusStackingMode` without adding JSON aliases.
- **Zero uncached Zod `.parse()` in hot loops:** `StatusStackingModeSchema` is parsed only at campaign load/editor validation time as part of `StatusEffectDefinitionSchema`.

---

## 4. Step-by-Step Concrete Design & Code Snippets

### Step 1 — Create Leaf SPOC Primitives & Extend Schemas (Zero Call-Site Drift)

#### 1A. `src/systems/combat/damage_queue.ts` *(new leaf file, ~45 LOC)*
```ts
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type DamageComponent,
  type DamageInstance
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';

/**
 * Appends one or more `DamageInstance` entries to `targetId`'s `ComponentType.Damage` queue,
 * creating the component if absent. No-op when `instances` is empty.
 */
export function queueDamageInstances(
  state: GameState,
  targetId: EntityId,
  instances: ReadonlyArray<DamageInstance>
): GameState {
  if (instances.length === 0) return state;
  const existing = getComponent(state, targetId, ComponentType.Damage) as DamageComponent | undefined;
  const nextDamage: DamageComponent = {
    type: ComponentType.Damage,
    instances: existing ? [...existing.instances, ...instances] : [...instances]
  };
  return addComponent(state, targetId, nextDamage);
}

/** Appends a single `DamageInstance` to `targetId`'s `ComponentType.Damage` queue. */
export function queueDamageInstance(
  state: GameState,
  targetId: EntityId,
  instance: DamageInstance
): GameState {
  return queueDamageInstances(state, targetId, [instance]);
}
```

#### 1B. `src/systems/inventory/item_charges.ts` *(new leaf file, ~80 LOC)*
```ts
import { addComponent, getComponent, removeEntity } from '../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type InventoryComponent,
  type ItemComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';

/** Policy applied when an item's remaining charges drop to `<= 0`. */
export type ItemChargeDepletionMode = 'destroy' | 'keep_at_zero';

/** Options controlling `consumeItemChargeOrRemove`. */
export interface ConsumeItemChargeOptions {
  /** Number of charges/units to deduct (defaults to `1`). */
  readonly count?: number | undefined;
  /** Fallback charge count when `ItemComponent.charges` is omitted (e.g., `def.consumable?.charges ?? 1`). */
  readonly fallbackInitialCharges?: number | undefined;
  /** Whether reaching `<= 0` removes the item from inventory & ECS (`'destroy'`, default) or keeps it at `0` (`'keep_at_zero'`). */
  readonly onDepleted?: ItemChargeDepletionMode | undefined;
}

/** Structured result from `consumeItemChargeOrRemove`. */
export interface ConsumeItemChargeResult {
  readonly state: GameState;
  readonly consumed: boolean;
  readonly depleted: boolean;
  readonly remainingCharges: number;
}

/**
 * Canonical Tier 1 item charge-decrement and depletion SPOC.
 * Decrements `charges` on `itemEntityId` by `count`, removing it from `ownerId`'s inventory and ECS
 * when depleted (`onDepleted: 'destroy'`), or clamping to `0` (`onDepleted: 'keep_at_zero'`).
 */
export function consumeItemChargeOrRemove(
  state: GameState,
  ownerId: EntityId | undefined,
  itemEntityId: EntityId,
  options?: ConsumeItemChargeOptions
): ConsumeItemChargeResult {
  const count = Math.max(1, Math.floor(options?.count ?? 1));
  const onDepleted = options?.onDepleted ?? 'destroy';
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;

  if (!itemComp) {
    // Allow non-Item organic entities (e.g. corpses scavenged via `eat`) to be destroyed cleanly when `onDepleted === 'destroy'`
    if (onDepleted === 'keep_at_zero') {
      return { state, consumed: false, depleted: false, remainingCharges: 0 };
    }
    let nextState = state;
    if (ownerId !== undefined) {
      const inv = getComponent(nextState, ownerId, ComponentType.Inventory) as InventoryComponent | undefined;
      if (inv && inv.items.includes(itemEntityId)) {
        nextState = addComponent(nextState, ownerId, {
          ...inv,
          items: inv.items.filter((id) => id !== itemEntityId)
        });
      }
    }
    nextState = removeEntity(nextState, itemEntityId);
    return { state: nextState, consumed: true, depleted: true, remainingCharges: 0 };
  }

  const currentCharges = itemComp.charges ?? options?.fallbackInitialCharges ?? 1;
  const remainingCharges = Math.max(0, currentCharges - count);

  if (remainingCharges > 0) {
    const nextState = addComponent(state, itemEntityId, { ...itemComp, charges: remainingCharges });
    return { state: nextState, consumed: true, depleted: false, remainingCharges };
  }

  if (onDepleted === 'keep_at_zero') {
    const nextState = addComponent(state, itemEntityId, { ...itemComp, charges: 0 });
    return { state: nextState, consumed: true, depleted: true, remainingCharges: 0 };
  }

  let nextState = state;
  if (ownerId !== undefined) {
    const inv = getComponent(nextState, ownerId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (inv && inv.items.includes(itemEntityId)) {
      nextState = addComponent(nextState, ownerId, {
        ...inv,
        items: inv.items.filter((id) => id !== itemEntityId)
      });
    }
  }
  nextState = removeEntity(nextState, itemEntityId);
  return { state: nextState, consumed: true, depleted: true, remainingCharges: 0 };
}
```

#### 1C. `src/systems/effects/activation_budget.ts` *(Rule #22 Validate / Commit Split)*
```ts
/** Pure read-only validation result for an item or ability activation budget (Rule #22). */
export interface ActivationBudgetValidationResult {
  readonly allowed: boolean;
  readonly refreshedBudget?: ActivationBudgetState | undefined;
  readonly remainingIfCommitted: number;
  readonly reason?: string | undefined;
}

/** Read-only Rule #22 precondition check for an item's calendar activation budget. */
export function validateItemActivationBudget(
  state: Readonly<GameState>,
  itemEntityId: EntityId,
  def: ActivationBudgetDefinition
): ActivationBudgetValidationResult {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return { allowed: false, remainingIfCommitted: 0, reason: 'Item not found.' };
  }
  const refreshed = refreshActivationBudgetState(state, itemComp.activationBudget, def);
  if (refreshed.usesRemaining <= 0) {
    const periodLabel = formatBudgetPeriodLabel(def.period, def.customPeriodTurns);
    return {
      allowed: false,
      refreshedBudget: refreshed,
      remainingIfCommitted: 0,
      reason: `Activation budget exhausted (${def.maxUses}/${periodLabel}).`
    };
  }
  return {
    allowed: true,
    refreshedBudget: refreshed,
    remainingIfCommitted: refreshed.usesRemaining - 1
  };
}

/** Rule #22 commit step decrementing 1 use from an item's calendar activation budget after execution succeeds. */
export function commitItemActivationBudget(
  state: GameState,
  itemEntityId: EntityId,
  def: ActivationBudgetDefinition
): ConsumeActivationBudgetResult { ... }

/** Read-only Rule #22 precondition check for an actor's per-ability calendar activation budget. */
export function validateActorAbilityActivationBudget(
  state: Readonly<GameState>,
  actorId: EntityId,
  budgetKey: string,
  def: ActivationBudgetDefinition
): ActivationBudgetValidationResult { ... }

/** Rule #22 commit step decrementing 1 use from an actor's per-ability calendar activation budget after execution succeeds. */
export function commitActorAbilityActivationBudget(
  state: GameState,
  actorId: EntityId,
  budgetKey: string,
  def: ActivationBudgetDefinition
): ConsumeActivationBudgetResult { ... }
```
*(Old-brain eviction: remove unused `consumeItemActivationBudget` and `consumeActorAbilityActivationBudget` so zero dead exports remain.)*

#### 1D. `src/types/campaign/entity.ts` *(Declarative `StatusStackingMode` Schema)*
```ts
/** Canonical declarative stacking modes when re-applying an existing status effect. */
export const StatusStackingModeSchema = z.enum(['refresh_max', 'replace', 'stack_instances', 'extend']);
export type StatusStackingMode = z.infer<typeof StatusStackingModeSchema>;

// Inside StatusEffectDefinitionSchema:
stackingMode: StatusStackingModeSchema.optional(),
```

---

### Step 2 — Task 254a.1: Status Stacking, Metadata Merge, Temporal Unification & SPOC Routing

#### 2A. `src/systems/status/status_condition_semantics.ts` & `src/systems/status/status_apply.ts` (`B1`)
- Add optional `readonly stackingMode?: StatusStackingMode | undefined;` to `ActiveStatusEffectMetadata`.
- Define compile-time-verified payload key table inside `status_apply.ts`:
```ts
type ActiveStatusPayloadMetadata = Omit<
  ActiveStatusEffectMetadata,
  'replaceExisting' | 'allowMultipleInstances' | 'stackingMode'
>;

/** Compile-time exhaustive key registry preventing create-vs-refresh metadata field drift (`B1`). */
const ACTIVE_STATUS_PAYLOAD_KEYS = {
  displayName: true,
  summary: true,
  polarity: true,
  color: true,
  sourcePath: true,
  casterLevel: true,
  linkedConditionId: true,
  grantedTags: true,
  isPermanent: true,
  breakOnHitSourceEntityId: true,
  contingency: true,
  dischargePayload: true,
  dynamicEnergyResistances: true,
  energyAbsorptionRemaining: true,
  remainingTurnLevels: true,
  modalRequiredStanceTag: true,
  expireTurningWhenDepleted: true,
  modalSpellId: true,
  activeModeId: true,
  grantedBreathModes: true,
  ongoingBurn: true,
  declaredRollBonus: true,
  dismissible: true,
  remainingCharges: true,
  maxCharges: true,
  chargeRefreshCycle: true,
  triggerRelease: true,
  sightAnchoredToEntityId: true,
  afterSightLostRounds: true,
  sightLostRemainingRounds: true,
  progressionState: true,
  baseStatusId: true,
  onExpireConditionId: true,
  onExpireDurationRounds: true,
  onExpireSuppressedByTags: true,
  saveReplacementRoll: true,
  saveReplacementEffectTagsAny: true,
  auraAnchor: true,
  grantedModifiers: true,
  ageYearsDelta: true,
  ageStageOffset: true,
  grantedTempHpAmount: true,
  abilityDamageAbsorptionRemaining: true,
  breaksOnHostileAction: true,
  decoyPool: true,
  onMovementStepDamage: true,
  illusionMask: true
} as const satisfies Record<keyof ActiveStatusPayloadMetadata, true>;

const ACTIVE_STATUS_PAYLOAD_KEY_LIST = Object.keys(ACTIVE_STATUS_PAYLOAD_KEYS) as ReadonlyArray<
  keyof ActiveStatusPayloadMetadata
>;

function buildStatusMetadataPatch(metadata: ActiveStatusEffectMetadata | undefined): Partial<ActiveStatusPayloadMetadata> {
  if (!metadata) return {};
  const patch: Record<string, unknown> = {};
  for (const key of ACTIVE_STATUS_PAYLOAD_KEY_LIST) {
    const value = metadata[key];
    if (value !== undefined) {
      patch[key] = value;
    }
  }
  return patch as Partial<ActiveStatusPayloadMetadata>;
}
```
- Resolve stacking mode cleanly in one function:
```ts
export function resolveStatusStackingMode(
  def: StatusEffectDefinition | undefined,
  metadata: ActiveStatusEffectMetadata | undefined
): StatusStackingMode {
  if (metadata?.stackingMode !== undefined) return metadata.stackingMode;
  if (metadata?.allowMultipleInstances === true) return 'stack_instances';
  if (metadata?.replaceExisting === true) return 'replace';
  return def?.stackingMode ?? 'refresh_max';
}
```
- Dispatch existing-entry resolution through `STATUS_STACKING_STRATEGIES: Record<StatusStackingMode, StatusStackingStrategyFn>`:
  - `'stack_instances'`: allocates next unique `${effectId}#${seq}`, sets `baseStatusId: resolvedBaseId`, appends new instance.
  - `'replace'`: appends old entry to `expiredHistory` (`'replaced'`), replaces entry in-place preserving `interaction ?? existing.interaction`.
  - `'refresh_max'`: keeps `existing`, updates `duration: Math.max(existing.duration, duration)`, updates `sourceEntityId` / `hasSecondaryStage` / `interaction`, and spreads the **identical** `metadataPatch` (fixing all 8 dropped `B1` fields!).
  - `'extend'`: identical to `'refresh_max'` except `duration: existing.duration + duration` (additive duration; respects `isPermanent`).

#### 2B. `src/systems/status/status_tick.ts` *(Unified `evaluateStatusTemporalStep`)*
- Extract a single `evaluateStatusTemporalStep` helper shared by `tickActorStatusEffectsSingleTurn` (`step = 1`) and `advanceActorStatusEffectsByTurns` (`step = k`):
  - Handles progression countdown (`turnsUntilNextCheck - step`), legacy `secondaryTriggerAfterTurns` (`elapsedTurns + step` + `evaluateStatusSecondaryStageTick` + full `sourceEntityId`/`interaction` provenance), and expiry transitions (`auraAnchor` → `sightAnchoredToEntityId` → `isPermanent` → `duration - step`).
  - Routes all queued status damage through `queueDamageInstance` (`src/systems/combat/damage_queue.ts`), eliminating the duplicate bulk damage write and restoring `sourceEntityId`/`interaction` provenance on bulk-triggered secondary stages.
  - Keeps `advanceActorStatusEffectsByTurns`'s $O(k)$ jump loop (`hasPerTurnStatusActivity` + `getNextStatusProgressionJumpCap` + `shortestSuspendingWard`) 100% intact.

#### 2C. Status SPOC Routing (`rest.system.ts`, `trigger/systemic.ts`, `healing.system.ts`, `reproduction.system.ts`) (`B10`)
- **`src/systems/rest.system.ts`:**
  - `wakeSleepingActor`: route through `removeStatusEffect(state, sleeperId, SLEEPING_STATUS_ID, 'removed')` (and also remove any stacked `baseStatusId === SLEEPING_STATUS_ID` if present).
  - `evaluateRestSafety` (`L262–280`): compute `const suspended = collectSuspendedStatusSets(statusComp.activeEffects)`, use `resolveStatusDefForEffect(state, eff)`, and `if (isStatusEffectSuspended(eff, def, suspended)) continue;`.
- **`src/systems/trigger/systemic.ts`:**
  - `applyHealAndCureConsequence` (`L208–220`): collect matching `eff.effectId`s where `cureSet.has(eff.effectId) || (eff.baseStatusId !== undefined && cureSet.has(eff.baseStatusId))` and remove each via `removeStatusEffect(nextState, targetEntityId, matchedId, 'cured')`.
- **`src/systems/healing.system.ts`:**
  - `resolveActorVitalityProfile` (`L113–134`): compute `const suspended = collectSuspendedStatusSets(activeEffects)`, use `resolveStatusDefForEffect(state, active)`, and skip when `isStatusEffectSuspended(active, def, suspended)`.
- **`src/systems/lifecycle/reproduction.system.ts`:**
  - `resolveEffectiveFertility` (`L172–182`): compute `const suspended = collectSuspendedStatusSets(statuses.activeEffects)`, use `resolveStatusDefForEffect(state, active)`, and skip when `isStatusEffectSuspended(active, def, suspended)`.

---

### Step 3 — Task 254a.2: Consumable Activation SPOC, Activation Budget Rule #22, Trap Rule #22 & Charge Consolidation

#### 3A. `src/systems/effects.system.ts` (`activateConsumableItem`, `processUseItemIntent`, `processUseAbilityIntent`) (`B3`, `B8`)
- Add canonical `activateConsumableItem(state, params)`:
  1. **Validate (read-only):** Resolve `itemComp`, `itemDef.consumable`, `effectDef`, `budgetDef = itemDef.activationBudget ?? effectDef?.activationBudget`. If `budgetDef`, call `validateItemActivationBudget(state, itemEntityId, budgetDef)`. On `!allowed`, return `{ state: reportedState, success: false, blockedByBudget: true, reason }` — zero state mutated!
  2. **Execute:** Identify item if `identifyForActor` (player or inventory use), emit log message according to `logMessageMode` (`'inventory' | 'apply' | 'silent'`), call `applyItemEffect(nextState, userId, itemDef.consumable.effectId, itemNameFinal, targetActorId, { itemEntityId, ...(itemDef.category !== undefined ? { itemCategory: itemDef.category } : {}) })`, then invoke `getActiveRuleset(nextState).onItemConsumed?.(nextState, { consumerId: userId, targetId: targetActorId ?? userId, itemEntityId, verb }) ?? nextState`!
  3. **Commit:** If `budgetDef`, call `commitItemActivationBudget(nextState, itemEntityId, budgetDef)`. If `consumeCharges !== false`, check `hasExplicitFiniteCharges = latestItemComp.charges !== undefined || itemDef.consumable.charges !== undefined`; if `!budgetDef || hasExplicitFiniteCharges`, call `consumeItemChargeOrRemove(nextState, ownerId, itemEntityId, { fallbackInitialCharges: itemDef.consumable.charges ?? 1 })`.
- Rewrite `processUseItemIntent` to validate inventory slot + non-consumable message, then delegate directly to `activateConsumableItem` (fixing dropped `onItemConsumed` in `B8`!).
- Fix `processUseAbilityIntent` (`B3`) with strict **Validate → Execute → Commit**:
  1. **Validate (read-only):** If `budgetDef`, call `validateActorAbilityActivationBudget(state, intent.entityId, budgetKey, budgetDef)`. On `!allowed`, return `{ state: addMessage(state, reason, ...), success: false, reason }` without mutating state.
  2. **Execute on clean `state`:** Call `activeRuleset.resolveUseAbility(state, intent)`. If `rulesetOutcome !== null`:
     - If `!rulesetOutcome.success`: return `{ state: rulesetOutcome.state, success: false }` immediately (zero budget committed!).
     - If `rulesetOutcome.success`: commit `commitActorAbilityActivationBudget` ONLY when `budgetDef !== undefined` and the handler did not merely open an interactive selection prompt (`!(state.targetingMode === undefined && rulesetOutcome.state.targetingMode !== undefined)` and `!(state.uiMode !== UIMode.CartridgeModal && rulesetOutcome.state.uiMode === UIMode.CartridgeModal)`).
  3. **Fallback Console execution:** Run `applyItemEffect`, commit `commitActorAbilityActivationBudget` (if `budgetDef`), and apply AI `intent.cooldown`.

#### 3B. `src/systems/reaction.system.ts`, `src/systems/trigger/player.ts` & `src/systems/apply.system.ts` (`B8`)
- **`src/systems/reaction.system.ts`:**
  - Extend `processReactions` return type to `{ state: GameState; success: boolean; blocked?: boolean | undefined }`.
  - Before executing `winningReaction.consequences`, if any consequence has `type === 'apply_item_effect'` targeting an item entity with a `budgetDef`, run read-only `validateItemActivationBudget`. If `!allowed`, report/log the exhaustion reason once and return `{ state: blockedState, success: false, blocked: true }`.
- **`src/systems/apply.system.ts`:**
  - At `L852`: if `result.blocked === true`, return `{ state: result.state, success: false }` immediately (no fallthrough, no double-log, no turn burned).
  - At `L917–1010`: replace inline consumable activation/budget/charge block with `activateConsumableItem`.
  - At `L1039–1054` (organic scavenge): replace inline charge/inventory removal with `consumeItemChargeOrRemove`.
- **`src/systems/trigger/player.ts`:**
  - `apply_item_effect`: delegate to `activateConsumableItem(state, { userId: sourceId, targetActorId: effectTargetId, itemEntityId, verb: 'apply', consumeCharges: false, logMessageMode: 'silent' })` — guarantees `activationBudget`, `activationContext`, identification, and `onItemConsumed` even for standalone triggers.
  - `consume_item`: resolve `budgetDef` and `hasExplicitFiniteCharges = itemComp.charges !== undefined || itemDef?.consumable?.charges !== undefined`. If `!budgetDef || hasExplicitFiniteCharges`, call `consumeItemChargeOrRemove(state, sourceId, itemEntityId, { fallbackInitialCharges: itemDef?.consumable?.charges ?? 1 })`, then emit `ItemUsed`.

#### 3C. Remaining Charge-Deduction Sites (`light_emitter.system.ts`, `durability.system.ts`, `disguise.system.ts`, `religion.system.ts`, `social_action_executor.ts`, `zap.system.ts`) (`B8`)
- `light_emitter.system.ts:643–650`: replace unconditional inventory filter + `removeEntity` with `consumeItemChargeOrRemove(nextState, actorId, fuelItemEntityId)` — fixes multi-charge oil flask deletion (`B8`)!
- `durability.system.ts:578–593`: replace inline spike charge/removal block with `consumeItemChargeOrRemove(nextState, actorId, resolvedSpikeId)`.
- `disguise.system.ts:125–142`: when `itemComp?.charges !== undefined`, call `consumeItemChargeOrRemove(nextState, actorId, toolEntityId)`.
- `religion.system.ts:753–771`: replace `consumeOneOfferedItemFromInventory` body (or callers) with `consumeItemChargeOrRemove(state, actorId, itemEntityId)`.
- `social_action_executor.ts:1108–1126`: replace `consumeOneGiftItemFromInventory` body (or callers) with `consumeItemChargeOrRemove(state, giverId, itemEntityId)`.
- `zap.system.ts:203–205`: replace `addComponent(... charges: currentCharges - 1)` with `consumeItemChargeOrRemove(nextState, intent.entityId, intent.toolEntityId, { fallbackInitialCharges: currentCharges, onDepleted: 'keep_at_zero' })`.

#### 3D. Trap `captureProfile` Rule #22 Fix (`src/systems/trigger/systemic.ts:74–148`) (`B2`)
- Move the read-only `captureProfile` tag-evaluation block (`allowedTargetTagsAny` / `excludedTargetTagsAny` against `Tags` + `StatusEffects.grantedTags` + `ruleset.resolveActorEffectiveTags`) **above** `const nextTrap: TrapComponent = ...` and `addComponent(Renderable)`.
- If `!allowedOk || excludedHit`, `continue` immediately on clean `nextState`—leaving the trap armed, hidden, with unchanged `triggerCount` / `cooldownUntilTurn`, and emitting no `TrapTriggered` event!

---

### Step 4 — Migrate All 17 Tier 1 `DamageComponent` Sites to `queueDamageInstance` / `queueDamageInstances`
Route all 17 Tier 1 sites across 13 files (`effects.system.ts`, `spatial_effects.ts` [2], `status_tick.ts` [unified], `healing.system.ts` [`queueDamageInstances`], `trigger/systemic.ts`, `trigger/systemic_entity.ts`, `projectile.system.ts`, `fluid_physics.ts`, `gravity.system.ts`, `breath.system.ts`, `lifecycle.system.ts`, `field.system.ts` [2], `map/structural_support.ts` [2]) through `src/systems/combat/damage_queue.ts`, removing unused `DamageComponent` imports where appropriate.

---

### Step 5 — `default` Campaign Showcase & SSOT Metadata Sync
- Showcase declarative `stackingMode` on an existing appropriate `default` campaign status (e.g., `"stackingMode": "refresh_max"` or `"extend"` on a non-breaking status, or check `default/status.json` so zero existing tests change behavior—specifically `"stackingMode": "refresh_max"` on `burning` or `"stackingMode": "extend"` on a newly added showcase status if needed; wait: adding `"stackingMode": "refresh_max"` on an existing status like `haste` or `antitoxin` proves the JSON field validates cleanly in `run-validator.ts --all` with zero gameplay regression, while our live-pipeline test exercises all 4 modes `'refresh_max' | 'replace' | 'stack_instances' | 'extend'`!).
- Register new modules `src/systems/combat/damage_queue.ts` and `src/systems/inventory/item_charges.ts` and update modified entries (`activation_budget.ts`, `status_apply.ts`, `status_tick.ts`, `effects.system.ts`) in `docs/ssot/ssot_console.json`, then run `bun scripts/map-codebase.ts` to regenerate `docs/SSOT_*.md`.

---

### Step 6 — Authentic Live-Pipeline Test Suite & 8-Stage Verification
Create `tests/dnd35e/m254a_tier1_status_activation_spoc.test.ts` and run `./verify.sh` across all 8 stages.

---

## 5. Cascading Effects & Dependency Check

| Check Dimension | Verified Result |
| --- | --- |
| **Downward Acyclic Dependencies (`lint:arch`)** | `damage_queue.ts` and `item_charges.ts` depend ONLY on `src/core/ecs/ecs_core.ts` and `src/types/*` (pure leaf modules). `effects.system.ts` imports `activation_budget.ts`, `item_charges.ts`, `damage_queue.ts`; `apply.system.ts`, `trigger/player.ts`, `zap.system.ts` import `effects.system.ts` — strictly acyclic! |
| **Orphan / Dead Exports (`lint:orphans`, `lint:deadcode`)** | Old `consumeItemActivationBudget` and `consumeActorAbilityActivationBudget` are evicted (0 external imports). Every new export (`queueDamageInstance`, `queueDamageInstances`, `consumeItemChargeOrRemove`, `validate*ActivationBudget`, `commit*ActivationBudget`, `activateConsumableItem`, `resolveStatusStackingMode`) is directly called from live `src/` chains. |
| **Save-Schema Backward Compatibility** | Zero breaking changes to `ActiveStatusEffect`, `ItemComponent`, `ActorComponent`, `TrapComponent`, or `DamageComponent` JSON shapes. `StatusEffectDefinition.stackingMode` is optional and defaults to `'refresh_max'`. |
| **Editor & Validator Parity** | `StatusStackingModeSchema` is declared directly on `StatusEffectDefinitionSchema` (`src/types/campaign/entity.ts`), automatically surfacing in `schema_metadata_index.ts` and `run-validator.ts --all`. |
| **Content Parity Gate (`[5d/8] lint:parity`)** | Remains at **0 blocking findings, 0 Tier A/C drift, 72 allowlisted, 0 stale**. |
| **File Length Hygiene (`lint:filelength`)** | New files (`damage_queue.ts` ~45 LOC, `item_charges.ts` ~80 LOC) are well under 300 LOC; `status_apply.ts` and `status_tick.ts` **shrink** significantly; `effects.system.ts`, `apply.system.ts`, `trigger/player.ts` stay cleaner or smaller. |

---

## 6. Authentic Live-Pipeline Test Strategy

Create **`tests/dnd35e/m254a_tier1_status_activation_spoc.test.ts`** using real D&D 3.5e character creation (`applyCharacterCreationToPlayer`), real item granting (`grantItemToActorInventory`), real `dispatchAction` / `processUseItemIntent` / `processApplyIntent` / `processTraps` / `processStatusEffectsTick` / `advanceWorldTimeBulk` / `refuelLightEmitter`, and real JSON save/load round-trips (`JSON.parse(JSON.stringify(state))`):

1. **`B1` Regression + Declarative `stackingMode` ("New Content Mod" Litmus Test):**
   - Refresh an active status carrying all 8 previously dropped fields (`energyAbsorptionRemaining`, `declaredRollBonus`, `ageYearsDelta`, `ageStageOffset`, `breaksOnHostileAction`, `decoyPool`, `onMovementStepDamage`, `illusionMask`) via `applyStatusEffect` → verify **all 8 fields** survive and update cleanly (fail-before / pass-after).
   - Add custom modded statuses in `campaign.status` with `"stackingMode": "extend"`, `"stackingMode": "replace"`, and `"stackingMode": "stack_instances"` (zero `.ts` edits) → verify additive duration (`3 + 4 = 7`), replacement history (`reason: 'replaced'`), and `#2` instance stacking with `baseStatusId`.
2. **Unified `status_tick.ts` Temporal Step & `B10` SPOC Routing:**
   - Verify bulk jump (`advanceActorStatusEffectsByTurns(state, actorId, 10)`) across a delayed secondary-stage poison preserves `sourceEntityId` and `interaction` provenance on the queued `DamageInstance`.
   - Verify `wakeSleepingActor` and `applyHealAndCureConsequence` remove stacked statuses, record `expiredHistory` (`'removed'` / `'cured'`), and invoke `onStatusEffectExpired` (revoking `sourcePath` modifiers).
   - Verify suspended statuses (`Delay Poison` ward) do **not** block `evaluateRestSafety`, do **not** modify `resolveActorVitalityProfile`, and do **not** modify `resolveEffectiveFertility`; meanwhile unsuspended stacked `effectId#2` statuses (`baseStatusId`) **do** apply in all 3 systems.
3. **`B2` Trap `captureProfile` Rule #22 Regression:**
   - Place an armed, hidden capture snare (`allowedTargetTagsAny: ['animal']`) on a tile; step a real D&D 3.5e Human Fighter onto it via `processTraps` → verify trap remains `armed: true`, `triggered: false`, `triggerCount: 0`, no `Renderable` added, no `TrapTriggered` event emitted. Then step a wolf (`tags: ['animal']`) onto the same tile → verify snare fires, restrains wolf, disarms, and reveals!
4. **`B3` `processUseAbilityIntent` Rule #22 Regression:**
   - Dispatch a `UseAbilityIntent` with `activationBudget: { period: 'day', maxUses: 1 }` targeting a failing `resolveUseAbility` handler (e.g., an ability that returns `{ state, success: false }`) → verify `abilityActivationBudgets` is NOT decremented (`usesRemaining` stays intact / unburned); then succeed and verify budget decrements to `0`, blocking the next attempt.
5. **`B8` Consumable SPOC, `reactions.json:use_consumable`, Tainted Food & Multi-Charge Oil Regression:**
   - Taint a consumable apple with ingested poison metadata (`DND35E_TAINT_METADATA_KEY.AfflictionId`) and consume it via `processUseItemIntent` AND via `processApplyIntent` (`verb: 'apply'`, matching `reactions.json:use_consumable`) → verify `onDnD35eItemConsumed` fires in BOTH paths and exposes the real D&D 3.5e character to the affliction!
   - Test a hybrid `category: 'consumable'` item with `activationBudget: { period: 'day', maxUses: 1 }` AND `charges: 3` through `processApplyIntent` (`verb: 'apply'`): Use #1 succeeds (`usesRemaining: 0`, `charges: 2`); Use #2 same day is blocked cleanly (`success: false`, `charges` stays `2`, no double log, no `ItemUsed` event).
   - Refuel an oil lantern using a 3-charge oil flask via `refuelLightEmitter` → verify flask survives in inventory with `charges: 2` instead of being deleted!
   - Zap a 2-charge wand via `processWandZap` twice → verify wand remains in inventory with `charges: 0` (`onDepleted: 'keep_at_zero'`).
6. **`queueDamageInstance` + Save/Load Round-Trip:**
   - Verify multiple damage sources append cleanly onto one `DamageComponent`, and serialize/deserialize the mutated `GameState` cleanly via `JSON.stringify` / `JSON.parse` (with `Set`/`Map` helpers or component snapshots) verifying all status/budget/charge fields round-trip losslessly.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **P1 (`exactOptionalPropertyTypes: true` in `buildStatusMetadataPatch`):** Assigning `undefined` to optional keys fails strict `tsc`. `buildStatusMetadataPatch` MUST only assign `patch[key] = value` when `value !== undefined`, and `applyStatusEffect` must preserve `baseStatusId` whenever `resolvedEffectId !== effectId` (stacked `#2` instances) even if `metadata.baseStatusId` was omitted.
2. **P2 (`lint:orphans` & `knip` Compliance on `activation_budget.ts`):** Because `consumeItemActivationBudget` and `consumeActorAbilityActivationBudget` have zero test or external `src/` callers outside `effects.system.ts` and `apply.system.ts`, keeping them as dead wrappers would trip `lint:orphans`. Replacing them outright with `validate*` + `commit*` keeps `lint:orphans` and `lint:deadcode` at 0 errors.
3. **P3 (Hybrid `activationBudget` + Explicit `charges` Items Across All 3 Consumable Entry Points):** In `activateConsumableItem` and `trigger/player.ts:consume_item`, compute `hasExplicitFiniteCharges = latestItemComp.charges !== undefined || itemDef.consumable.charges !== undefined`. Pure calendar-budgeted items (`!hasExplicitFiniteCharges`) never decrement/destroy; hybrid items (`budgetDef && hasExplicitFiniteCharges`) decrement 1 charge on valid activation and 0 charges when blocked by exhausted budget (enforced by `processReactions`'s `blocked: true` short-circuit).
4. **P4 (Stacked Status Matching in `applyHealAndCureConsequence` & `wakeSleepingActor`):** When curing status IDs (e.g., `'poison'`) or waking `'sleeping'`, match `eff.effectId === targetId || eff.baseStatusId === targetId` before invoking `removeStatusEffect(nextState, actorId, eff.effectId, reason)`, ensuring stacked `#2`/`#3` instances are cured alongside the primary instance and every removed instance records `expiredHistory` and notifies `onStatusEffectExpired`.
5. **P5 (`status_tick.ts` Unified Temporal Step & Bulk Secondary-Stage Preservation):** In `evaluateStatusTemporalStep`, keep `isPlayer` expiry messaging, `aura_exited` vs `duration` history separation, and `sourceEntityId`/`interaction` extraction identical between `step = 1` and `step > 1`. Preserve `hasPerTurnStatusActivity` forcing `step = 1` when any active status has `perTurnDamage`, `perTurnHeal`, `auraAnchor`, or `sightAnchoredToEntityId`, so spatial/LOS anchors continue evaluating every turn while long finite/progression timers retain $O(k)$ jumps.

---

## 8. Approval Gate

Ready to execute **Phase 3 (Implementation)** upon explicit User approval of this plan.
