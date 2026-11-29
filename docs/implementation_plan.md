# Implementation Plan — Milestone 200: Player Resource-Exhaustion & Blocked-Action Sprite Feedback + Pre-Action Affordability SPOC (Phase 52)

## 1. Architectural Compliance & Mandatory Tables

### A. Single-Point-of-Contact (SPOC) & Reuse Table (`AGENTS.md` Rule #23)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **SPOC #1: Deterministic Above-Actor Floating Feedback & Chronicle Log** | **Create** `addAboveActorFloatingText` & `reportActorActionBlocked` in `src/systems/feedback.system.ts`; **Extend** `VisualEffect` (`game-state.types.ts`), `VisualEffectDTO` (`viewport_snapshot.types.ts`, `viewport_snapshot.ts`), `renderVisualEffectsOverlay` (`vfx_overlay.ui.ts`), and `.visual-effect--above-actor` (`layout.css`). | `intent_cost_resolver.ts`, `movement.system.ts`, `apply.system.ts`, `zap.system.ts`, `dnd35e_combat_adapter.ts`, `item_activation.ts`, `maneuver_resolver.ts`, `pool_ability_resolver.ts`, `spell_cast_resolver.ts`, `charge_resolver.ts`, `channel_spell.ts`, `harrier_orders.ts`, `psionics_resolver.ts`, `incarnum.ts`. | Prevents calling `addFloatingText` (`damage.system.ts`) on failed/blocked actions (which consumes `3` `ROT.RNG` rolls per call and corrupts seed determinism), prevents multi-tile off-center head labels, and prevents DOM node spam on held keys via `dedupeKey`. |
| **SPOC #2: 5-Tier Action Cost Consumption with Short Head-Text Labels** | **Extend** `consumeActionCostFromBudget` (and tier helpers `consumeStandardActionFromBudget`, `consumeMoveActionFromBudget`, `consumeSwiftActionFromBudget`, `consumeImmediateActionFromBudget`) in `src/rulesets/dnd35e/action_economy.ts` and `consumeSpellActionBudget` in `src/rulesets/dnd35e/magic/spell_cast_helpers.ts` with `shortLabel?: string`. | `dnd35e_turn_budget.ts`, `item_activation.ts`, `maneuver_resolver.ts`, `pool_ability_resolver.ts`, `channel_spell.ts`, `harrier_orders.ts`, `psionics_resolver.ts`, `incarnum.ts`. | **Evicts** private duplicate `consumeAbilityActionFromBudget` in `src/rulesets/dnd35e/equipment/item_activation.ts` and eliminates ad-hoc `if (cost === 'swift') ...` chains in `dnd35e_turn_budget.ts`. |
| **SPOC #3: Pre-Dispatch Intent Affordability Gate** | **Create** `evaluateActorIntentAffordability` in `src/systems/lifecycle.system.ts` + `RulesetContract.evaluateActorIntentAffordability` (`src/types/ruleset.types.ts`) + `evaluateDnD35eActorIntentAffordability` (`src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts`); **Gate** `applyIntentWithCost` (`src/core/loop/intent_cost_resolver.ts`). | `applyIntentWithCost` (`intent_cost_resolver.ts`), `canActorPerformIntent` (`lifecycle.system.ts`), `canDnD35eActorPerformIntent` (`dnd35e_turn_budget.ts`). | Prevents `dispatchAction` from mutating world/inventory state when the actor has `0` actions/movement for `PickUp`, `EquipItem`, `UnequipItem`, `Interact`, `Apply`, or `Move`, and prevents `resolveDnD35eActionEnergyCost` from prematurely ending the player's turn via `clearBudgetAndEndRound` while other action tiers remain. |
| **SPOC #4: Pre-Reaction Melee Attack Budget, Stance & Structural Object Gate** | **Extend** `resolveDnD35eMeleeAttack` in `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`. | All melee attacks (`processMeleeAttackIntent`, bump-to-attack in `movement.system.ts`, `executeDnD35eChargeAction`, `executeDnD35eManeuverInitiation`). | Prevents `evaluateOffTurnImmediateReactions` (`before_melee_attack`, e.g., *Abrupt Jaunt*) from firing on an attack the attacker cannot afford (`standardRemaining < 1`) or cannot execute (*Total Defense*), and prevents free `0`-Standard-action structural object attacks. |

### B. Cascading Effects Matrix (`AGENTS.md` Rule #15)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| **`VisualEffect` / `VisualEffectDTO` (`anchor`, `dedupeKey`)** | `addAboveActorFloatingText`, `reportActorActionBlocked` (`feedback.system.ts`), `addFloatingText` (`damage.system.ts`) | `buildViewportSnapshot` (`viewport_snapshot.ts`), `renderVisualEffectsOverlay` (`vfx_overlay.ui.ts`), `.visual-effect--above-actor` (`layout.css`) | `docs/ssot/ssot_console.json`, `docs/SSOT_CONSOLE.md` |
| **`consumeActionCostFromBudget` (`shortLabel` field)** | `action_economy.ts`, `spell_cast_helpers.ts` | `evaluateDnD35eActorIntentAffordability`, `item_activation.ts`, `maneuver_resolver.ts`, `pool_ability_resolver.ts`, `channel_spell.ts`, `harrier_orders.ts`, `psionics_resolver.ts`, `incarnum.ts` | `tests/dnd35e_action_economy.test.ts` |
| **`evaluateActorIntentAffordability` & `applyIntentWithCost` gate** | `turn.system.ts`, `rtwp.system.ts`, tests calling `applyIntentWithCost` | `reportActorActionBlocked` on unaffordable intents; `energyCost: 0` returned so turn remains open | `canActorPerformIntent` & `canDnD35eActorPerformIntent` remain boolean wrappers for AI behaviors (`ai.system.ts`, `hunt.behavior.ts`, `wander.behavior.ts`) |
| **`resolveDnD35eMeleeAttack` pre-reaction & structural budget gate** | `combat.system.ts`, `movement.system.ts`, `charge_resolver.ts`, `maneuver_resolver.ts` | `evaluateOffTurnImmediateReactions`, `applySrdObjectAttackDamage`, `reportActorActionBlocked` | `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_DND35E.md` |

### C. Declarative Purity & Anti-Hardcoding Audit Table (`AGENTS.md` Rule #21)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Action-Cost Exhaustion Head Labels** | Branching on specific feat/spell/ability IDs (`if (effectId === 'harrier_harry') return 'No Swift'`). | Derived generically from the 5-tier `actionCost` parameter in `consumeActionCostFromBudget` (`"No Standard Action"`, `"No Move Action"`, `"No Swift Action"`, `"No Immediate Action"`, `"No Full-Round Action"`). | **Yes** — any new JSON ability, feat, item, spell, or maneuver declaring `actionCost` automatically emits the matching head-text label. |
| **Pool & Item Charge Exhaustion Head Labels** | Hardcoding pool names or capacities (`if (poolId === 'turn_undead')`). | Reads live `ResourcePoolComponent.pools[poolId]` (`current` / `max`), `DnD35ResourcePoolDescriptor.maxBase`, and `ItemComponent.charges` dynamically (`"0/${maxUses} Uses"`, `"0 Charges"`). | **Yes** — any new JSON class/domain/feat/item resource pool or wand automatically displays its exact charge ratio. |

---

## 2. Step-by-Step Implementation Specification & Code Snippets

### Step 1: SPOC #1 — Tier 1 Deterministic Feedback & Above-Actor VFX Primitive

#### 1.1 `src/types/game-state.types.ts` & `src/rendering/viewport_snapshot.types.ts`
Extend `VisualEffect` and `VisualEffectDTO` with optional `anchor` and `dedupeKey`:
```ts
// In src/types/game-state.types.ts:
export interface VisualEffect {
  readonly id: string;
  readonly type: 'floating_text' | 'particle_burst';
  readonly x: number;
  readonly y: number;
  readonly content: string;
  readonly color: string;
  readonly createdAt: number;
  readonly durationMs: number;
  /** Optional vertical anchor relative to `(x, y)` tile coordinates (`'center'` default, `'above_actor'` for head feedback). */
  readonly anchor?: 'center' | 'above_actor' | undefined;
  /** Optional deduplication key; when set, replaces any existing active VisualEffect sharing the same key. */
  readonly dedupeKey?: string | undefined;
}

// In src/rendering/viewport_snapshot.types.ts:
export interface VisualEffectDTO {
  readonly id: string;
  readonly type: 'floating_text' | 'particle_burst';
  readonly screenX: number;
  readonly screenY: number;
  readonly content: string;
  readonly color: string;
  readonly createdAt: number;
  readonly durationMs: number;
  readonly anchor?: 'center' | 'above_actor' | undefined;
}
```

#### 1.2 `src/rendering/viewport_snapshot.ts` & `src/rendering/ui/vfx_overlay.ui.ts` & `src/styles/layout.css`
Pass `anchor` through in `buildViewportSnapshot` (`src/rendering/viewport_snapshot.ts:338`), apply `.visual-effect--above-actor` in `renderVisualEffectsOverlay` (`src/rendering/ui/vfx_overlay.ui.ts`), and add unstyled crisp typography in `src/styles/layout.css`:
```ts
// In src/rendering/viewport_snapshot.ts:
  const visualEffects: VisualEffectDTO[] = state.visualEffects.map((effect) => {
    const screenPos = worldToScreen(
      Math.floor(effect.x),
      Math.floor(effect.y),
      cameraX,
      cameraY,
      viewportW,
      viewportH,
      state.isRotated
    );
    const fracX = effect.x - Math.floor(effect.x);
    const fracY = effect.y - Math.floor(effect.y);
    return {
      id: effect.id,
      type: effect.type,
      screenX: screenPos.x + fracX,
      screenY: screenPos.y + fracY,
      content: effect.content,
      color: effect.color,
      createdAt: effect.createdAt,
      durationMs: effect.durationMs,
      ...(effect.anchor !== undefined ? { anchor: effect.anchor } : {})
    };
  });
```
```ts
// In src/rendering/ui/vfx_overlay.ui.ts:
    if (!el) {
      el = document.createElement('div');
      el.className = `visual-effect visual-effect--${effect.type}${
        effect.anchor === 'above_actor' ? ' visual-effect--above-actor' : ''
      }`;
      el.style.setProperty('--vfx-color', effect.color);
      el.style.setProperty('--vfx-duration', `${effect.durationMs}ms`);
      el.textContent = effect.content;
      overlayContainer.appendChild(el);
      activeVfxElements.set(effect.id, el);
    }
```
```css
/* In src/styles/layout.css: */
.visual-effect--above-actor {
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  white-space: nowrap;
  background: none;
  border: none;
  padding: 0;
  text-shadow:
    -1px -1px 0 #000,
     1px -1px 0 #000,
    -1px  1px 0 #000,
     1px  1px 0 #000,
     0    2px 4px rgba(0, 0, 0, 0.85);
  transform: translate(-50%, -100%);
  animation: float-up-above-actor var(--vfx-duration, 950ms) cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes float-up-above-actor {
  0% {
    opacity: 0;
    transform: translate(-50%, -85%) scale(0.92);
  }
  15% {
    opacity: 1;
    transform: translate(-50%, -105%) scale(1);
  }
  80% {
    opacity: 1;
    transform: translate(-50%, -135%) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -150%) scale(0.96);
  }
}
```

#### 1.3 Create `src/systems/feedback.system.ts`
Create `src/systems/feedback.system.ts` with deterministic monotonic counter IDs (zero `ROT.RNG` calls), `Footprint` top-center anchoring, and `dedupeKey` replacement:
```ts
/**
 * @file Tier 1 Deterministic Actor Feedback & Above-Head Floating Text SPOC (`feedback.system.ts`).
 * Provides zero-PRNG above-actor floating text (`addAboveActorFloatingText`) and unified
 * blocked-action / resource-exhaustion reporting (`reportActorActionBlocked`) with multi-tile
 * Footprint horizontal centering and held-key `dedupeKey` replacement.
 */

import { getComponent } from '../core/ecs.ts';
import { isTileKeyInFov } from '../map/map_accessor.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FootprintComponent,
  type PositionComponent
} from '../types/components.types.ts';
import type { EntityId, GameState, VisualEffect } from '../types/game-state.types.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';

/** Default amber-gold warning color for blocked action or exhausted resource floating labels. */
export const BLOCKED_ACTION_TEXT_COLOR = '#ffcc66';

/** Default duration in milliseconds (`950`) for above-actor floating text feedback. */
export const ABOVE_ACTOR_TEXT_DURATION_MS = 950;

let monotonicFeedbackCounter = 0;

/** Options for `reportActorActionBlocked`. */
export interface BlockedActionFeedbackOptions {
  readonly headText: string;
  readonly logMessage: string;
  readonly logCategory?: MessageLogCategory | undefined;
  readonly color?: string | undefined;
  readonly dedupeKey?: string | undefined;
}

function shouldEmitAboveActorVfx(state: Readonly<GameState>, actorId: EntityId, pos: PositionComponent): boolean {
  const isPlayer = getComponent(state, actorId, ComponentType.Player) !== undefined;
  if (isPlayer) return true;
  const link = getComponent(state, actorId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const isPlayerCompanion =
    link !== undefined && getComponent(state, link.controllerEntityId, ComponentType.Player) !== undefined;
  if (!isPlayerCompanion && state.activeTurnEntityId !== actorId) {
    return false;
  }
  return state.cachedFov.size === 0 || isTileKeyInFov(state, pos.x, pos.y);
}

/**
 * Spawns or replaces an unstyled, single-line floating text label anchored directly above
 * the horizontal center of `entityId`'s top edge (`Footprint` / `PositionComponent`),
 * using a deterministic monotonic ID without touching `ROT.RNG`.
 */
export function addAboveActorFloatingText(
  state: GameState,
  entityId: EntityId,
  content: string,
  color: string = BLOCKED_ACTION_TEXT_COLOR,
  dedupeKey: string = `blocked:${entityId}`
): GameState {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos || !shouldEmitAboveActorVfx(state, entityId, pos)) {
    return state;
  }

  const footprint = getComponent(state, entityId, ComponentType.Footprint) as FootprintComponent | undefined;
  const width = Math.max(1, pos.footprintWidth ?? footprint?.width ?? 1);
  const centerX = pos.x + (width - 1) / 2;
  const topY = pos.y;

  monotonicFeedbackCounter += 1;
  const newEffect: VisualEffect = {
    id: `vfx_above_${state.globalTurn}_${monotonicFeedbackCounter}`,
    type: 'floating_text',
    x: centerX,
    y: topY,
    content,
    color,
    createdAt: Date.now(),
    durationMs: ABOVE_ACTOR_TEXT_DURATION_MS,
    anchor: 'above_actor',
    dedupeKey
  };

  const filtered = state.visualEffects.filter((e) => e.dedupeKey !== dedupeKey);
  return {
    ...state,
    visualEffects: [...filtered, newEffect]
  };
}

/**
 * Canonical SPOC for reporting a blocked action or exhausted resource on `actorId`:
 * 1. Appends `options.logMessage` to the Chronicle message log (deduplicated via `addMessage`).
 * 2. Emits above-actor floating text (`options.headText`) centered above `actorId`'s sprite
 *    (replacing any in-flight label with the same `dedupeKey`), consuming zero `ROT.RNG` calls.
 */
export function reportActorActionBlocked(
  state: GameState,
  actorId: EntityId,
  options: BlockedActionFeedbackOptions
): GameState {
  const withLog = addMessage(
    state,
    options.logMessage,
    options.logCategory ?? MessageLogCategory.System
  );
  return addAboveActorFloatingText(
    withLog,
    actorId,
    options.headText,
    options.color ?? BLOCKED_ACTION_TEXT_COLOR,
    options.dedupeKey ?? `blocked:${actorId}`
  );
}
```

---

### Step 2: SPOC #2 & #3 — Structured Pre-Action Affordability Gate & Action-Cost Reason Unification

#### 2.1 `src/rulesets/dnd35e/action_economy.ts` & `src/rulesets/dnd35e/magic/spell_cast_helpers.ts`
Extend `ActionBudgetConsumptionResult` with `shortLabel?: string | undefined`:
- `consumeStandardActionFromBudget`: when `budget.standardRemaining < 1`, return `{ allowed: false, budget, shortLabel: 'No Standard Action', reason: 'No Standard action remaining this round.' }`.
- `consumeMoveActionFromBudget`: when `budget.moveRemaining < 1 && budget.standardRemaining < 1`, return `{ allowed: false, budget, shortLabel: 'No Move Action', reason: 'No Move (or Standard) action remaining this round.' }`.
- `consumeSwiftActionFromBudget`: when `budget.swiftRemaining < 1`, return `{ allowed: false, budget, shortLabel: 'No Swift Action', reason: 'No Swift action remaining this round.' }`.
- `consumeImmediateActionFromBudget`: when disallowed, return `shortLabel: 'No Immediate Action'` (or `'No Swift Action'` when on-turn).
- `consumeActionCostFromBudget`:
  - `'full_round'`: when `budget.standardRemaining < 1 || budget.moveRemaining < 1 || budget.distanceMovedThisRoundFt > 5`, return `{ allowed: false, budget, shortLabel: 'No Full-Round Action', reason: 'Requires a Full-Round Action (Standard + Move, max 5-ft step).' }`.
  - Delegates `'standard'`, `'move'`, `'swift'`, `'immediate'` so `shortLabel` and `reason` are always populated on failure.
- `consumeSpellActionBudget` (`src/rulesets/dnd35e/magic/spell_cast_helpers.ts`): add `readonly shortLabel?: string | undefined` to return type (`'No Swift Action'`, `'No Full-Round Action'`, `'No Standard Action'`).
- In `src/rulesets/dnd35e/equipment/item_activation.ts`, delete `consumeAbilityActionFromBudget` and call `consumeActionCostFromBudget(activeBudget, ability.actionCost)`.

#### 2.2 `src/types/ruleset.types.ts` & `src/systems/lifecycle.system.ts`
Add `IntentAffordabilityEvaluation` and `evaluateActorIntentAffordability`:
```ts
// In src/types/ruleset.types.ts:
export interface IntentAffordabilityEvaluation {
  readonly allowed: boolean;
  readonly headText?: string | undefined;
  readonly reason?: string | undefined;
}
// On RulesetContract:
  evaluateActorIntentAffordability?(state: GameState, intent: Intent): IntentAffordabilityEvaluation;
  canActorPerformIntent?(state: GameState, intent: Intent): boolean;
```
```ts
// In src/systems/lifecycle.system.ts:
export function evaluateActorIntentAffordability(
  state: GameState,
  intent: Intent
): IntentAffordabilityEvaluation {
  const ruleset = getActiveRuleset(state);
  if (ruleset.evaluateActorIntentAffordability) {
    return ruleset.evaluateActorIntentAffordability(state, intent);
  }
  if (ruleset.canActorPerformIntent) {
    return { allowed: ruleset.canActorPerformIntent(state, intent) };
  }
  return { allowed: true };
}

export function canActorPerformIntent(state: GameState, intent: Intent): boolean {
  return evaluateActorIntentAffordability(state, intent).allowed;
}
```

#### 2.3 `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts` & `src/core/loop/intent_cost_resolver.ts`
Implement `evaluateDnD35eActorIntentAffordability(state: GameState, intent: Intent): IntentAffordabilityEvaluation` in `dnd35e_turn_budget.ts`:
- For `IntentType.Move`:
  - Check if walking movement is still available:
    `const canWalk = budget.canMoveFurtherThisRound && (budget.movementRemainingFt >= FEET_PER_GRID_SQUARE || budget.moveRemaining > 0 || budget.standardRemaining > 0);`
  - If `canWalk` is `true`, return `{ allowed: true }`.
  - If `canWalk` is `false`, check if the target step `(pos.x + intent.dx, pos.y + intent.dy)` is an in-place bump interaction against an adjacent occupant (`evaluateFootprintOccupancy`):
    - If `occupancy.meleeTargetId !== undefined` (or blocked by a non-openable `Structural` object), delegate affordability to `consumeStandardActionFromBudget(budget)` (`'No Standard Action'`).
    - If blocked by an entity with `ComponentType.Dialogue`, return `{ allowed: true }`.
    - If blocked by an openable door or `ComponentType.Interactable`, delegate to `consumeActionCostFromBudget(budget, 'standard')` / `'move'`.
    - Otherwise (actual walking movement or bumping a wall with 0 movement), return:
      - If `budget.fiveFootStepTakenThisRound`: `{ allowed: false, headText: '5-ft Step Taken', reason: 'Cannot move further this round after taking a 5-foot step.' }`
      - Else: `{ allowed: false, headText: '0 ft Movement', reason: 'No movement remaining this round.' }`.
- For `IntentType.PickUp`, `IntentType.UnequipItem`, `IntentType.Interact`, and non-free `IntentType.EquipItem`:
  - Delegate to `consumeMoveActionFromBudget(budget)` -> `{ allowed: false, headText: 'No Move Action', reason: 'No Move (or Standard) action remaining this round.' }`.
- For `IntentType.MeleeAttack`, `IntentType.Apply`, `IntentType.UseAbility`, `IntentType.FireAimed`:
  - Delegate every action-cost check to `consumeActionCostFromBudget(budget, cost)` so every rejection carries `headText: res.shortLabel` and `reason: res.reason`.
  - Note: For `IntentType.UseAbility` with `CONSOLE_EFFECT_ID_PREFIX.Pool`, check `consumeActionCostFromBudget(budget, actionCost)` only when `poolAction?.kind !== 'immediate_self_status' && poolAction?.kind !== 'immediate_evade_teleport'` (or let `consumeActionCostFromBudget` check `'immediate'` / `'swift'`).
- Make `canDnD35eActorPerformIntent(state, intent)` return `evaluateDnD35eActorIntentAffordability(state, intent).allowed`.
- Wire `evaluateDnD35eActorIntentAffordability` onto `dnd35eRulesetContract` (`src/rulesets/dnd35e/dnd35e_ruleset.ts` and `dnd35e_lifecycle_adapter.ts`).
- Gate `applyIntentWithCost` in `src/core/loop/intent_cost_resolver.ts`:
```ts
export function applyIntentWithCost(state: GameState, intent: Intent): ActionResult {
  const turnTime0 = performance.now();
  const isImmediate = 'isImmediate' in intent && intent.isImmediate;
  if (!isImmediate) {
    const afford = evaluateActorIntentAffordability(state, intent);
    if (!afford.allowed) {
      const blockedState = reportActorActionBlocked(state, intent.entityId, {
        headText: afford.headText ?? 'No Action',
        logMessage: afford.reason ?? 'Not enough actions remaining this round.'
      });
      return {
        state: blockedState,
        success: false,
        energyCost: 0,
        events: []
      };
    }
  }

  const posBefore = getComponent(state, intent.entityId, ComponentType.Position);
  const result = dispatchAction(state, intent);
```
Look at that `isRejectedAttempt` check in `applyIntentWithCost`:
Previously, when an action failed inside `dispatchAction` (e.g., `processMoveIntent` bumping into a wall and calling `addMessage`, or `processApplyIntent` saying `"That is out of reach."`, or `executeDnD35eSpellCast` failing with `"Out of range"`), `nextState !== state` was **true** because `state.messages` changed! And then `applyIntentWithCost` called `resolveActionEnergyCost(nextState, intent, baseCost, state)` which **consumed the player's Move or Standard action on a failed wall bump or out-of-reach click!**
Wait — let's verify how `processMoveIntent` and `action.registry.ts` work today!
Let's check `src/actions/action.registry.ts` before finalizing that detail.

---

### Step 3: SPOC #4 — Fix Bump-Attack Budget, Reaction Ordering & Structural Strike Check

In `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts` (`resolveDnD35eMeleeAttack`):
1. Immediately after `if (!attackerFighter) return { state, success: false };`:
   - If `options?.enforceReach === true`: check `isTargetWithinMeleeReach(state, attackerId, defenderId)`. If `!reachCheck.inReach`, return:
     ```ts
     return {
       state: reportActorActionBlocked(state, attackerId, {
         headText: 'Out of Reach',
         logMessage: `Target is out of melee reach (${reachCheck.distanceFt} ft; reach ${reachCheck.band.maxReachFt} ft).`
       }),
       success: false
     };
     ```
2. Evaluate attacker pre-reaction eligibility (`preAttackerData`, `preAttackerEval`, `preActionBudget`) **before** both `!targetFighter && targetStructural` and `evaluateOffTurnImmediateReactions`:
   ```ts
   const preAttackerData = resolveEffectiveEntityDataWithOverlays(
     getDnD35EntityData(state, attackerId),
     getComponent(state, attackerId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
   );
   const preAttackerEval = evaluateDnD35eEntityDAG(state, attackerId);
   if (preAttackerEval && !preAttackerEval.canAttack) {
     return {
       state: reportActorActionBlocked(state, attackerId, {
         headText: 'Total Defense',
         logMessage: 'Cannot attack while in Total Defense stance!',
         logCategory: MessageLogCategory.CombatMiss
       }),
       success: false
     };
   }
   const preActionBudget =
     preAttackerData.actionBudget ??
     (state.engineMode === EngineMode.RTwP ? hydrateEntityRoundActionBudget(state, attackerId) : undefined);
   if (options?.skipActionBudgetCheck !== true && preActionBudget && preActionBudget.standardRemaining < 1) {
     return {
       state: reportActorActionBlocked(state, attackerId, {
         headText: 'No Standard Action',
         logMessage: 'No Standard action remaining this round.'
       }),
       success: false
     };
   }
   ```
3. In the `!targetFighter && targetStructural` block:
   - If `options?.allowStructuralTarget === false`, return `reportActorActionBlocked` with `headText: 'Invalid Target'`.
   - When `options?.skipActionBudgetCheck !== true && preActionBudget`, consume the Standard action from `preActionBudget` via `consumeStandardActionFromBudget(preActionBudget)` and persist `actionBudget` on `attackerId` so structural strikes properly spend the attacker's Standard Action.

---

### Step 4: Unify Tier 1 & Tier 2 Resource-Exhaustion & Blocked-Action Callers

Route all blocked-action and resource-exhaustion branches through `reportActorActionBlocked`:
1. **`src/systems/movement.system.ts`**:
   - Wall / chasm / deep water collision (lines 316–319): `headText: 'Blocked'`, `logMessage: 'Ouch! You bumped into ${obstacleName}.'`, `logCategory: MessageLogCategory.CombatHit`.
   - Solid non-swappable blocker entity (lines 467–469): `headText: 'Blocked'`, `logMessage: 'Something is in the way.'`, `logCategory: MessageLogCategory.CombatHit`.
2. **`src/systems/apply.system.ts`**:
   - Out of interaction reach (line 221): `headText: 'Out of Reach'`, `logMessage: 'That is out of reach.'`.
   - `command` non-companion (line 280): `headText: 'Invalid Target'`.
   - `talk` no target (line 299): `headText: 'No Target'`.
   - `attack` no target (line 326): `headText: 'No Target'`.
   - `shove` no target (line 365) / immovable (line 373) / no leverage (line 404): `headText: 'No Target'` / `'Immovable'` / `'Cannot Shove'`.
   - Unmatched fallback (line 711): `headText: 'Cannot Use'`, `logMessage: 'Nothing interesting happens.'`.
3. **`src/systems/zap.system.ts`**:
   - `!wandGate.allowed` (lines 94–106): `reportActorActionBlocked` with `headText: 'Activation Failed'`.
   - `currentCharges <= 0` (lines 113–122): `reportActorActionBlocked` with `headText: '0 Charges'`, `logMessage: 'The ${itemDef.name} is out of charges!'`.
4. **`src/rulesets/dnd35e/equipment/item_activation.ts`**:
   - Action cost unavailable: `headText: actRes.shortLabel ?? 'No Action'`.
   - Insufficient item charges: `headText: '${currentCharges}/${maxCharges} Charges'`.
5. **`src/rulesets/dnd35e/combat/maneuver_resolver.ts`**:
   - Initiation condition not met: `headText: 'Condition Unmet'`.
   - Action cost unavailable: `headText: costRes.shortLabel ?? 'No Action'`.
   - Not a known stance: `headText: 'Unknown Stance'`.
   - Maneuver not granted: `headText: 'Not Granted'`.
   - Total Defense: `headText: 'Total Defense'`.
   - Out of reach: `headText: 'Out of Reach'`.
6. **`src/rulesets/dnd35e/combat/pool_ability_resolver.ts`**:
   - Breath weapon recharging: `headText: 'Recharging'`.
   - No spell slot to sacrifice: `headText: 'No Spell Slots'`.
   - Action cost unavailable: `headText: actionRes.shortLabel ?? 'No Action'`.
   - Insufficient alternate pool fuel: `headText: '${totalAvailable}/${alternatePoolCost} Uses'`.
   - Pool uses exhausted: `headText: '0/${maxUses} Uses'`.
7. **`src/rulesets/dnd35e/magic/spell_cast_resolver.ts` & `src/rulesets/dnd35e/magic/spell_cast_helpers.ts`**:
   - `planMetamagicSubstitutions`: include `shortLabel?: string` (`'0 Charges'` for depleted metamagic rod, `'No Uses'` for insufficient DMM pool uses) and route `!subPlan.ok` through `reportActorActionBlocked`.
   - `!metaValidation.valid`: `headText: 'Invalid Metamagic'`.
   - Out of range (`distTiles > maxRangeTiles`): `headText: 'Out of Range'`.
   - `!actionRes.allowed`: `headText: actionRes.shortLabel ?? 'No Action'`.
   - Ability sacrifice unaffordable: `headText: 'Low Ability Score'`.
   - `!slotRes.ok`: `headText: 'No Spell Slots'`.
8. **`src/rulesets/dnd35e/combat/charge_resolver.ts`**:
   - `validateChargeLine`: include `shortLabel?: string` on `ChargeValidationResult` (`'No Full-Round Action'`, `'Total Defense'`, `'Cannot Charge'`, `'Too Close'`, `'Out of Range'`, `'Path Blocked'`) and route both `initiateDnD35eChargeTargeting` and `executeDnD35eChargeAction` failures through `reportActorActionBlocked`.
9. **`src/rulesets/dnd35e/magic/channel_spell.ts` & `src/rulesets/dnd35e/combat/harrier_orders.ts` & `src/rulesets/dnd35e/magic/psionics_resolver.ts` & `src/rulesets/dnd35e/magic/incarnum.ts`**:
   - Route missing action budget (`shortLabel`), missing spell slots (`'No Spell Slots'`), missing melee weapon (`'No Melee Weapon'`), out of range (`'Out of Range'`), and insufficient Power Points (`'No Power Points'`) through `reportActorActionBlocked`.

---

### Step 5: Authentic Live-Pipeline Verification (`Rule #22`), SSOT Sync & 8-Stage Pipeline

1. Create `tests/phase52_m200_action_feedback.test.ts` testing through live Console & Cartridge pipelines (`applyCharacterCreationToPlayer`, `onDnD35eActorTurnStart`, `applyIntentWithCost`):
   - **Test 1 — Bump-Attack with 0 Standard Actions (`SPOC #1, #3, #4`):**
     - Player spends Standard action, still has Move + Swift actions remaining, and bump-attacks an adjacent enemy with *Abrupt Jaunt* (`immediate_evade_teleport`) armed.
     - Asserts `ROT.RNG.getState()` is 100% identical before and after the blocked bump-attack.
     - Asserts the defender's `before_melee_attack` immediate reaction does **not** fire (defender stays at original position with full pool charges).
     - Asserts player's turn remains open (`energyCost === 0`, Move and Swift actions preserved).
     - Asserts `state.visualEffects` contains an `above_actor` effect with `content: 'No Standard Action'` and `dedupeKey: "blocked:${playerId}"`, and repeating the blocked bump replaces the effect in-place (`visualEffects.length === 1`) and increments the Chronicle message count (`count === 2`).
   - **Test 2 — Pre-Action Affordability Gate for Console Actions (`PickUp`, `EquipItem`, `Apply`, `Move`):**
     - Player with `0` Move and `0` Standard actions (1 Swift action remaining) attempts `PickUp`, `EquipItem`, `Apply` (open door), and `Move`.
     - Asserts inventory, equipment, door state, and position are **not** mutated, the player's turn does **not** prematurely end (`energyCost === 0`, Swift action remains usable), and `"No Move Action"` / `"No Standard Action"` / `"0 ft Movement"` `above_actor` feedback is emitted.
   - **Test 3 — Multi-Tile Footprint Centering & Held-Key Deduplication:**
     - Large (`2x2`) actor emits blocked feedback (`"Blocked"` on wall collision); asserts `visualEffects[0].x === pos.x + 0.5`, `visualEffects[0].y === pos.y`, and `anchor === 'above_actor'`.
   - **Test 4 — Resource Exhaustion & Blocked Actions Across Spell, Pool, Maneuver, Charge, Item & Wand Zap:**
     - Live checks for `"No Spell Slots"`, `"Out of Range"`, `"0/1 Uses"` (exhausted pool), `"Not Granted"` (ungranted maneuver), `"Total Defense"`, `"Path Blocked"` / `"Too Close"` (Charge), `"0 Charges"` (0-charge wand zap), and `"Out of Reach"` (`Apply`).
2. Register `src/systems/feedback.system.ts` in `docs/ssot/ssot_console.json`, update `docs/ssot/ssot_console.json` / `docs/ssot/ssot_dnd35e.json` entry points (`evaluateActorIntentAffordability`, `evaluateDnD35eActorIntentAffordability`), regenerate `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts`, update `docs/MILESTONES.md`, and run all 8 stages of `./verify.sh`.
