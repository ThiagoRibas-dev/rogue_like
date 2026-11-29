# Research Notes — Milestone 200: Player Resource-Exhaustion & Blocked-Action Sprite Feedback + Pre-Action Affordability SPOC (Phase 52)

## 1. Reiteration of Rules & Standards (`AGENTS.md` & `docs/ARCHITECTURE.md`)

- **Rule #11 (Zero `any`):** Strictly typed TypeScript across all functions, parameters, and return types; `exactOptionalPropertyTypes: true` enforced (`anchor?: 'center' | 'above_actor' | undefined`, `dedupeKey?: string | undefined`).
- **Rule #12 (Zero Magic Values):** Named constants for all colors (`BLOCKED_ACTION_TEXT_COLOR`), durations (`ABOVE_ACTOR_TEXT_DURATION_MS`), CSS class suffixes, and action-cost short labels (`"No Standard Action"`, `"No Move Action"`, `"No Swift Action"`, `"No Full-Round Action"`, `"0 ft Movement"`).
- **Rule #15 (Cascading Effects Matrix):** All upstream, downstream, and lateral effects of changes to `VisualEffect`, `VisualEffectDTO`, `RulesetContract.evaluateActorIntentAffordability`, `consumeActionCostFromBudget`, `applyIntentWithCost`, `resolveDnD35eMeleeAttack`, and Tier 1/Tier 2 action resolvers are mapped below.
- **Rule #16 (Three-Tier Placement Heuristic):**
  - **Tier 1 Console (`src/systems/feedback.system.ts`, `src/core/loop/intent_cost_resolver.ts`, `src/systems/lifecycle.system.ts`, `src/types/game-state.types.ts`, `src/types/ruleset.types.ts`, `src/rendering/viewport_snapshot.ts`, `src/rendering/ui/vfx_overlay.ui.ts`, `src/styles/layout.css`):** Owns deterministic non-RNG above-actor floating feedback (`addAboveActorFloatingText`, `reportActorActionBlocked`), `Footprint`-centered above-head projection (`anchor: 'above_actor'`), `dedupeKey` replacement for held-key spam, and pre-dispatch intent affordability gating (`evaluateActorIntentAffordability`).
  - **Tier 2 Cartridge (`src/rulesets/dnd35e/action_economy.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`, `src/rulesets/dnd35e/equipment/item_activation.ts`, `src/rulesets/dnd35e/combat/*`, `src/rulesets/dnd35e/magic/*`):** Owns D&D 3.5e 5-tier action economy affordability reasons + short labels, pre-reaction melee attack validation, and resource-exhaustion reporting via `reportActorActionBlocked`.
- **Rule #21 (Zero Content-ID Branching / "New Content Mod" Litmus Test):** Feedback labels and affordability checks derive strictly from generic action-cost tiers (`standard`, `move`, `swift`, `immediate`, `full_round`, `free`), generic component state (`ResourcePoolComponent`, `ItemComponent.charges`, `TacticalDeckComponent`), and declarative names (`ability.name`, `spell.name`, `maneuverDef.name`) — never branching on specific feat, spell, or item IDs.
- **Rule #22 (Authentic Live-Pipeline Testing):** Regression tests in `tests/phase52_m200_action_feedback.test.ts` will build actors through the live pipeline, run `onDnD35eActorTurnStart`, and dispatch real intents through `applyIntentWithCost` / `processTurn` while verifying `ROT.RNG.getState()` invariance, reaction non-triggering, turn preservation, `visualEffects` `above_actor` anchoring + `dedupeKey` deduplication, and Chronicle message logging.
- **Rule #23 (Single-Point-of-Contact Primitives & Zero Parallel Pipelines):** Consolidates 4 fragmented concerns into canonical SPOC units before wiring callers.
- **Determinism (`AGENTS.md` §6 — PRNG Discipline):** UI and feedback effects must **never** call `ROT.RNG`. `addAboveActorFloatingText` uses a module-level monotonic counter for effect IDs and zero random jitter so blocked/unaffordable player inputs cannot shift the game seed.

---

## 2. Existing Primitives & Fragmentation Audit (Rule #23)

### Audit Area 1: Floating Text & Blocked-Action Feedback (`src/systems/damage.system.ts` vs. New SPOC `src/systems/feedback.system.ts`)
- **Existing Primitive (`addFloatingText` in `src/systems/damage.system.ts:25`):**
  - Calls `rng.getUniform()` **3 times** per invocation (`id`, `jitterX`, `jitterY`). Calling `addFloatingText` on a failed or blocked player action mutates the `ROT.RNG` stream, violating deterministic replay (`AGENTS.md` §6).
  - Anchors at `(pos.x, pos.y)` (top-left tile of an entity) with `transform: translate(-50%, -50%)` (dead-center over the sprite) and does not account for `FootprintComponent` / `PositionComponent.footprintWidth` on Large/Huge creatures.
  - Has no `dedupeKey` replacement mechanism: holding a movement key against a wall or spamming an attack key with 0 Standard actions would stack dozens of overlapping DOM nodes.
  - Only emits floating text if `state.cachedFov.size === 0 || isTileKeyInFov(state, pos.x, pos.y)`, and does not pair with `addMessage` or filter out off-turn/AI noise when reporting player-facing blocked actions.
- **SPOC Consolidation Plan (SPOC #1 — `src/systems/feedback.system.ts`):**
  - Extend `VisualEffect` (`src/types/game-state.types.ts`) and `VisualEffectDTO` (`src/rendering/viewport_snapshot.types.ts`) with optional `anchor?: 'center' | 'above_actor'` and `dedupeKey?: string`.
  - In `src/rendering/viewport_snapshot.ts`, pass `anchor` through to `VisualEffectDTO`.
  - In `src/rendering/ui/vfx_overlay.ui.ts`, add `.visual-effect--above-actor` when `effect.anchor === 'above_actor'`.
  - In `src/styles/layout.css`, style `.visual-effect--above-actor` with `transform: translate(-50%, -100%)`, `white-space: nowrap`, crisp `1px` dark text-shadow outline, and zero pill/border/background chrome (`@keyframes float-up-above-actor` drifting from `translate(-50%, -95%)` to `translate(-50%, -155%)`).
  - Create `src/systems/feedback.system.ts` exporting:
    - `addAboveActorFloatingText(state, entityId, text, color?, dedupeKey?)`: Deterministic monotonic counter ID (`vfx_above_${++monotonicCounter}`), zero `ROT.RNG` calls, horizontal center across multi-tile footprint (`pos.x + (footprintWidth - 1) / 2`), top edge `pos.y`, `anchor: 'above_actor'`, replacing any existing `VisualEffect` matching `dedupeKey`.
    - `reportActorActionBlocked(state, actorId, options: { headText, logMessage, logCategory?, color?, dedupeKey? })`: Single SPOC that appends the Chronicle message (`addMessage`) and, when the actor is the Player (or a player-controlled companion / on-screen actor for player-initiated feedback), attaches the above-head floating text (`addAboveActorFloatingText`) with default `dedupeKey: "blocked:${actorId}"`.

### Audit Area 2: Action-Cost Consumption & Structured Failure Labels (`src/rulesets/dnd35e/action_economy.ts` vs. `item_activation.ts` & `dnd35e_turn_budget.ts`)
- **Existing Fragmentation:**
  - `consumeActionCostFromBudget` in `src/rulesets/dnd35e/action_economy.ts:179` returns `{ allowed, budget, reason?: string }`, without a compact `shortLabel` for above-head sprite feedback.
  - `src/rulesets/dnd35e/equipment/item_activation.ts:85` defines a private duplicate `consumeAbilityActionFromBudget(budget, actionCost)` that re-implements the exact 5-tier switch (`free`/`none`, `swift`/`immediate`, `move`, `standard`, `full_round`) and furthermore fails to allow Standard-to-Move downgrade on full-round movement checks.
  - `src/rulesets/dnd35e/magic/spell_cast_helpers.ts:470` (`consumeSpellActionBudget`) returns `{ allowed, budget, reason }` without `shortLabel`.
  - `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts:710-724, 801-816` manually repeats `if (cost === 'free' || cost === 'none') ... if (cost === 'swift') ...` instead of calling `consumeActionCostFromBudget(budget, cost)`.
- **SPOC Consolidation Plan (SPOC #2 — `src/rulesets/dnd35e/action_economy.ts`):**
  - Extend `consumeActionCostFromBudget` (and `consumeStandardActionFromBudget`, `consumeMoveActionFromBudget`, `consumeSwiftActionFromBudget`, `consumeImmediateActionFromBudget`, `consumeSpellActionBudget`) to return `shortLabel?: string`:
    - Standard unavailable -> `shortLabel: 'No Standard Action'`, `reason: 'No Standard action remaining this round.'`
    - Move unavailable -> `shortLabel: 'No Move Action'`, `reason: 'No Move (or Standard) action remaining this round.'`
    - Swift unavailable -> `shortLabel: 'No Swift Action'`, `reason: 'No Swift action remaining this round.'`
    - Immediate unavailable -> `shortLabel: 'No Immediate Action'`, `reason: 'Immediate action unavailable (already used or flat-footed).'`
    - Full-Round unavailable -> `shortLabel: 'No Full-Round Action'`, `reason: 'Requires a Full-Round Action (Standard + Move, max 5-ft step).'`
  - Delete `consumeAbilityActionFromBudget` in `src/rulesets/dnd35e/equipment/item_activation.ts` and route directly through `consumeActionCostFromBudget`.

### Audit Area 3: Pre-Dispatch Intent Affordability Gate (`src/core/loop/intent_cost_resolver.ts`, `src/systems/lifecycle.system.ts`, `src/types/ruleset.types.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts`)
- **Existing Bug / Gap:**
  - `applyIntentWithCost` in `src/core/loop/intent_cost_resolver.ts:32` calls `dispatchAction(state, intent)` unconditionally before checking whether the actor can afford the intent's action cost!
  - Only AI behaviors (`src/systems/ai.system.ts`, `src/ai/hunt.behavior.ts`, `src/ai/wander.behavior.ts`) call `canActorPerformIntent(state, intent)`.
  - When the player has `0` Move and `0` Standard actions (e.g., after a Full-Round action, while `1` Swift action remains) and presses `g` (`PickUp`), equips/unequips an item (`EquipItem`/`UnequipItem`), opens a door (`Interact` / `Apply`), or tries to step (`Move`):
    1. `dispatchAction(state, intent)` **executes the action anyway**, mutating inventory/equipment/door/position state for free!
    2. Then `resolveActionEnergyCost` runs `resolveDnD35eActionEnergyCost`, sees `moveRes.allowed === false` (or `stepResult.allowed === false`), and calls `clearBudgetAndEndRound(state, entityId, dndData)` — **forcibly ending the player's turn** even though the player still had a Swift action available!
- **Exception / Nuance for Bump-to-Interact / Bump-to-Attack on `IntentType.Move`:**
  - What if a player has `0` movement remaining (`movementRemainingFt === 0`, `moveRemaining === 0`), **still has `1` Standard action** (`standardRemaining >= 1`), and presses a direction key into an adjacent enemy to bump-attack?
  - Note: in `canDnD35eActorPerformIntent`, `IntentType.Move` checks `budget.canMoveFurtherThisRound && (budget.movementRemainingFt >= 5 || budget.moveRemaining > 0 || budget.standardRemaining > 0)`. However, if the player moved `15 ft` (`distanceMovedThisRoundFt = 15 > 0`, consuming the Move action) and then attacked once or did something else, wait:
    - If the player moved `30 ft` (exhausting their Move action pool: `moveRemaining = 0, movementRemainingFt = 0`, `standardRemaining = 1`), in D&D 3.5e:
      - Can the player still bump-attack an adjacent enemy? **Yes**, a melee attack costs a Standard Action (`standardRemaining === 1`)!
      - Can the player take another walking step (`Move`)? **Yes**, by converting their Standard action into a Move action (`standardRemaining > 0` and `canMoveFurtherThisRound === true`)!
      - What if the player took a `5-ft step` (`fiveFootStepTakenThisRound: true`, `canMoveFurtherThisRound: false`), still has `standardRemaining: 1` and `moveRemaining: 1`, and presses a direction key?
        - If the target square contains a hostile creature (`occupancy.meleeTargetId !== undefined`) or dialogue NPC / closed door, pressing the direction key is a **bump-attack / bump-interact**, NOT a walking step!
        - If the target square is empty floor, pressing the direction key is a **walking step**, which is blocked because `fiveFootStepTakenThisRound === true` (`canMoveFurtherThisRound === false`)!
  - **Crucial Insight:** In `evaluateDnD35eActorIntentAffordability(state, intent)`, when `intent.type === IntentType.Move` and walking movement is exhausted (`!budget.canMoveFurtherThisRound` or `movementRemainingFt < 5 && moveRemaining < 1 && standardRemaining < 1`), we must check if the target square `(pos.x + intent.dx, pos.y + intent.dy)` would resolve as a bump-attack / bump-dialogue / bump-interact in `processMoveIntent`!
    - Specifically, if `intent.type === IntentType.Move`:
      - If the destination square triggers a bump-attack against a hostile actor or structural object, its affordability is governed by `IntentType.MeleeAttack` (`standardRemaining >= 1`)!
      - If the destination square triggers a bump-dialogue (`DialogueComponent`), dialogue is free!
      - If the destination square triggers a bump-open/apply on an interactable/door, its affordability is governed by `IntentType.Apply` / `IntentType.Interact`!
      - Otherwise (it is an actual movement step or wall bump), it requires movement affordability (`budget.canMoveFurtherThisRound && (budget.movementRemainingFt >= 5 || budget.moveRemaining > 0 || budget.standardRemaining > 0)`), and if unaffordable, rejects pre-dispatch with:
        - `headText: '0 ft Movement'` (or `'5-ft Step Taken'` if `fiveFootStepTakenThisRound` blocked further movement)
        - `logMessage: 'No movement remaining this round.'` (or `'Cannot move further after taking a 5-foot step.'`)
- **SPOC Consolidation Plan (SPOC #3 — `evaluateActorIntentAffordability` & `applyIntentWithCost`):**
  - Define `IntentAffordabilityEvaluation` in `src/types/ruleset.types.ts`:
    ```ts
    export interface IntentAffordabilityEvaluation {
      readonly allowed: boolean;
      readonly headText?: string | undefined;
      readonly reason?: string | undefined;
    }
    ```
  - Add optional `evaluateActorIntentAffordability?(state: GameState, intent: Intent): IntentAffordabilityEvaluation` to `RulesetContract`.
  - Add `evaluateActorIntentAffordability(state: GameState, intent: Intent): IntentAffordabilityEvaluation` to `src/systems/lifecycle.system.ts`, and make `canActorPerformIntent(state, intent)` a 1-line wrapper returning `evaluateActorIntentAffordability(state, intent).allowed`.
  - Implement `evaluateDnD35eActorIntentAffordability(state: GameState, intent: Intent): IntentAffordabilityEvaluation` in `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts` (and make `canDnD35eActorPerformIntent` a 1-line `.allowed` wrapper).
  - Note on `IntentType.UseAbility` & `IntentType.FireAimed`:
    - When `evaluateDnD35eActorIntentAffordability` evaluates `IntentType.PickUp`, `IntentType.EquipItem`, `IntentType.UnequipItem`, `IntentType.Interact`, `IntentType.Apply`, `IntentType.Move`, `IntentType.MeleeAttack`, `IntentType.UseAbility`, or `IntentType.FireAimed`, if the actor's `actionBudget` cannot afford the required action (or Essentia reallocation was already used this round), it returns `{ allowed: false, headText, reason }`.
    - In `applyIntentWithCost` (`src/core/loop/intent_cost_resolver.ts`), **before** calling `dispatchAction(state, intent)`, if `baseCost > 0` (or if the intent is a turn-consuming/budget-gated action), check `const afford = evaluateActorIntentAffordability(state, intent)`.
    - Wait: What about `UseAbility` or `FireAimed` where a downstream Tier 2 resolver (like `executeDnD35eSpellCast`, `executeDnD35eManeuverInitiation`, `executeDnD35eResourcePoolAbility`, `activateEquippedItemAbility`) might have a more specific failure reason (e.g., `"Out of Range"`, `"No Spell Slots"`, `"0/1 Charges"`, `"Not Granted"` vs `"No Standard Action"`)?
      - Let's trace carefully!
      - If `evaluateDnD35eActorIntentAffordability` checks **action budget** affordability for `Move`, `PickUp`, `EquipItem`, `UnequipItem`, `Interact`, `Apply`, `MeleeAttack`, `UseAbility`, and `FireAimed`:
        - What if `UseAbility` is `pool:turn_undead` and the actor has `0` pool charges AND `0` Standard actions, or `1` Standard action and `0` pool charges?
          - If the actor has `1` Standard action and `0` pool charges, `evaluateDnD35eActorIntentAffordability` (which checks **action budget** affordability, except for psionics where `canDnD35eActorPerformIntent` also checked PP/ML so AI wouldn't loop) — wait: why did `canDnD35eActorPerformIntent` check psionic PP/ML on line 745? Because AI calls `canActorPerformIntent` to decide if it can use an ability!
          - If `evaluateDnD35eActorIntentAffordability` returns `{ allowed: false, headText: 'No Power Points', reason: '...' }` for psionics (or if the downstream resolver reports it), either way it gets reported! Even better: if `evaluateDnD35eActorIntentAffordability` returns specific `headText` and `reason` for every branch it rejects (including `'No Standard Action'`, `'No Move Action'`, `'No Swift Action'`, `'No Full-Round Action'`, `'0 ft Movement'`, `'Already Reallocated'`, `'No Power Points'`, `'0/1 Uses'`), AND downstream Tier 2 resolvers ALSO call `reportActorActionBlocked` when invoked directly or when failing on range/slots/charges/grant status, both live-pipeline `applyIntentWithCost` callers and direct resolver unit/integration callers get 100% consistent `reportActorActionBlocked` feedback!
      - And because `reportActorActionBlocked` uses `dedupeKey` and `applyIntentWithCost` short-circuits with `{ state: blockedState, energyCost: 0 }` whenever `!afford.allowed`, `dispatchAction` is not even called when pre-action affordability fails, so there is never double-logging!

### Audit Area 4: Bump-Attack Budget, Pre-Reaction Ordering & Structural Strike Check (`src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`)
- **Existing Bugs in `resolveDnD35eMeleeAttack` (`src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`):**
  1. **Bug A — Structural Object Free Attacks (lines 102–146):**
     - When `!targetFighter && targetStructural` (e.g. bumping a locked/jammed door or chest), `resolveDnD35eMeleeAttack` immediately rolls weapon damage and calls `applySrdObjectAttackDamage` **without** checking `attackerEval.canAttack` (*Total Defense*), **without** checking `actionBudget.standardRemaining >= 1`, and **without** consuming the Standard Action from `attackerData.actionBudget`!
  2. **Bug B — Immediate Reaction Fired Before Attacker Affordability / Stance Check (lines 166–175 vs. 253–265):**
     - `evaluateOffTurnImmediateReactions(state, 'before_melee_attack', attackerId, defenderId, ...)` runs at line 169, **before** evaluating `attackerEval.canAttack` (line 253) and **before** checking `actionBudget.standardRemaining < 1` (line 263)!
     - As a result, if a player with `0` Standard actions remaining bumps into an enemy wizard with *Abrupt Jaunt*, the enemy wizard teleports away (`before_melee_attack` triggers and consumes the wizard's Immediate action + pool charge) in response to an attack the player could not legally make!
  3. **Bug C — Silent Failure on `standardRemaining < 1` (line 263):**
     - Line 263: `if (options?.skipActionBudgetCheck !== true && actionBudget && actionBudget.standardRemaining < 1) { return { state: activeState, success: false }; }` — returns silently with zero Chronicle message and zero above-head feedback!
- **SPOC Consolidation Plan (SPOC #4 — `resolveDnD35eMeleeAttack`):**
  - Move attacker DAG / stance (`canAttack`) and `actionBudget.standardRemaining >= 1` validation to the **very top** of `resolveDnD35eMeleeAttack` (immediately after `if (!attackerFighter)` and `if (options?.enforceReach === true)`), **before** both the `!targetFighter && targetStructural` branch and `evaluateOffTurnImmediateReactions`:
    1. If `options?.enforceReach === true` and `!reachCheck.inReach`: return `reportActorActionBlocked(state, attackerId, { headText: 'Out of Reach', logMessage: 'Target is out of melee reach (...).' })`.
    2. Evaluate `preAttackerData`, `preAttackerEval`, and `preActionBudget`:
       - If `preAttackerEval && !preAttackerEval.canAttack`: return `reportActorActionBlocked(state, attackerId, { headText: 'Total Defense', logMessage: 'Cannot attack while in Total Defense stance!', logCategory: MessageLogCategory.CombatMiss })`.
       - If `options?.skipActionBudgetCheck !== true && preActionBudget && preActionBudget.standardRemaining < 1`: return `reportActorActionBlocked(state, attackerId, { headText: 'No Standard Action', logMessage: 'No Standard action remaining this round.' })`.
    3. In the `!targetFighter && targetStructural` branch:
       - If `options?.allowStructuralTarget === false`: return `reportActorActionBlocked(state, attackerId, { headText: 'Invalid Target', logMessage: 'Cannot target inanimate objects with this strike.' })`.
       - Consume the Standard action from `preActionBudget` (when `options?.skipActionBudgetCheck !== true && preActionBudget`) when striking the structural object so smashing doors/chests respects the 5-tier action budget!
    4. Only **after** the attacker is verified able to attack and able to afford the Standard action does `evaluateOffTurnImmediateReactions(state, 'before_melee_attack', ...)` execute.

### Audit Area 5: Tier 1 & Tier 2 Blocked-Action & Resource-Exhaustion Call Sites
Let's catalog every required caller from the Milestone 200 specification and its exact compact `headText` + `logMessage`:

1. **Tier 1 Movement & Collision (`src/systems/movement.system.ts`):**
   - Bumping into an impassable wall / chasm / deep water (`!placement.valid`, lines 301–320):
     - Route through `reportActorActionBlocked(state, entityId, { headText: 'Blocked', logMessage: 'Ouch! You bumped into ...', logCategory: MessageLogCategory.CombatHit })`.
   - Bumping into a non-hostile, non-swappable, non-dialogue blocking entity (`occupancy.blocked`, lines 466–470):
     - Route through `reportActorActionBlocked(state, entityId, { headText: 'Blocked', logMessage: 'Something is in the way.', logCategory: MessageLogCategory.CombatHit })`.
2. **Tier 1 Interaction / Apply (`src/systems/apply.system.ts`):**
   - Out of interaction reach (`!isTargetWithinInteractionReach`, lines 211–225):
     - Route through `reportActorActionBlocked(state, intent.entityId, { headText: 'Out of Reach', logMessage: 'That is out of reach.' })`.
   - `verb === 'command'` on non-companion (line 280):
     - `reportActorActionBlocked(state, intent.entityId, { headText: 'Invalid Target', logMessage: 'You can only command your own companions.' })`.
   - `verb === 'talk'` with no one there (line 299):
     - `reportActorActionBlocked(state, intent.entityId, { headText: 'No Target', logMessage: 'There is no one there to talk to.' })`.
   - `verb === 'attack'` with nothing there (line 326):
     - `reportActorActionBlocked(state, intent.entityId, { headText: 'No Target', logMessage: 'There is nothing there to attack.' })`.
   - `verb === 'shove'` with no one there (line 365) or immovable target (line 373):
     - `reportActorActionBlocked(state, intent.entityId, { headText: 'No Target' / 'Immovable', logMessage: ... })`.
   - Unmatched fallback (`Nothing interesting happens.`, line 711):
     - `reportActorActionBlocked(state, intent.entityId, { headText: 'Cannot Use', logMessage: 'Nothing interesting happens.' })`.
3. **Tier 1 Wand / Tool Zap (`src/systems/zap.system.ts`):**
   - `currentCharges <= 0` (`The ${itemDef.name} is out of charges!`, lines 113–122):
     - Route through `reportActorActionBlocked(state, intent.entityId, { headText: '0 Charges', logMessage: 'The ${itemDef.name} is out of charges!' })`.
   - Ruleset wand activation gate failure (`!wandGate.allowed`, lines 94–106):
     - Route through `reportActorActionBlocked(wandGate.state, intent.entityId, { headText: 'Use Magic Device Failed', logMessage: wandGate.reason })` (when `wandGate.reason` is present, or if `wandGate.state` already logged, attach `addAboveActorFloatingText(wandGate.state, intent.entityId, 'Activation Failed')`).
4. **Tier 2 Item Activation (`src/rulesets/dnd35e/equipment/item_activation.ts`):**
   - Unaffordable action cost (lines 152–162):
     - Use `consumeActionCostFromBudget(activeBudget, ability.actionCost)` (SPOC #2) and route failure through `reportActorActionBlocked(nextState, actorId, { headText: actRes.shortLabel ?? 'No Action', logMessage: '${ability.name}: Required ${ability.actionCost} action unavailable.' })`.
   - Insufficient item pool charges (`!spent.allowed`, lines 189–197):
     - Compute `currentCharges = itemPools?.pools[poolId]?.current ?? 0` and `maxCharges = itemPools?.pools[poolId]?.max ?? resourcePool?.maxBase ?? chargeCost`; route through `reportActorActionBlocked(nextState, actorId, { headText: '${currentCharges}/${maxCharges} Charges', logMessage: '${itemName}: Insufficient charges for ${ability.name}.' })`.
5. **Tier 2 Martial Maneuvers (`src/rulesets/dnd35e/combat/maneuver_resolver.ts`):**
   - Initiation condition not met (lines 89–95):
     - `reportActorActionBlocked(state, actorId, { headText: 'Condition Unmet', logMessage: msg })`.
   - Action budget exhausted (`!costRes.allowed`, lines 102–105):
     - `reportActorActionBlocked(state, actorId, { headText: costRes.shortLabel ?? 'No Action', logMessage: msg })`.
   - Maneuver not currently granted (`!owningDeckId`, lines 137–140):
     - `reportActorActionBlocked(state, actorId, { headText: 'Not Granted', logMessage: msg })`.
   - Total Defense stance (`!attackerEval.canAttack`, lines 161–164):
     - `reportActorActionBlocked(state, actorId, { headText: 'Total Defense', logMessage: msg, logCategory: MessageLogCategory.CombatMiss })`.
   - Out of melee reach (`!reachCheck.inReach`, lines 167–170):
     - `reportActorActionBlocked(state, actorId, { headText: 'Out of Reach', logMessage: msg })`.
6. **Tier 2 Resource Pool Abilities (`src/rulesets/dnd35e/combat/pool_ability_resolver.ts`):**
   - Breath weapon recharging (lines 1040–1050):
     - `reportActorActionBlocked(state, actorId, { headText: 'Recharging', logMessage: ... })`.
   - No spell slot to sacrifice (`!sacrificePlan`, lines 1061–1070):
     - `reportActorActionBlocked(state, actorId, { headText: 'No Spell Slots', logMessage: ... })`.
   - Action budget exhausted (`!actionRes.allowed`, lines 1105–1114):
     - `reportActorActionBlocked(baseState, actorId, { headText: actionRes.shortLabel ?? 'No Action', logMessage: ... })`.
   - Insufficient alternate pool fuel (`totalAvailable < alternatePoolCost`, lines 1142–1151):
     - `reportActorActionBlocked(baseState, actorId, { headText: '${totalAvailable}/${alternatePoolCost} Uses', logMessage: ... })`.
   - Pool exhausted (`0` uses remaining, lines 1168 & 1217–1222):
     - `const maxUses = entry?.max ?? resolvedDesc?.poolDesc.maxBase ?? 1;`
     - `reportActorActionBlocked(state, actorId, { headText: '0/${maxUses} Uses', logMessage: '${label}: No uses remaining.' })`.
7. **Tier 2 Vancian Spell Casting (`src/rulesets/dnd35e/magic/spell_cast_resolver.ts` & `spell_cast_helpers.ts`):**
   - Metamagic substitution / DMM pool / rod charge failure (`!subPlan.ok`, lines 122–127):
     - `reportActorActionBlocked(state, casterId, { headText: subPlan.shortLabel ?? 'No Uses', logMessage: subPlan.reason ?? 'Metamagic substitution failed.' })`.
   - Metamagic validation failure (`!metaValidation.valid`, lines 129–138):
     - `reportActorActionBlocked(state, casterId, { headText: 'Invalid Metamagic', logMessage: metaValidation.reason ?? 'Metamagic cannot modify this spell.' })`.
   - Out of range (`distTiles > maxRangeTiles`, lines 194–203):
     - `reportActorActionBlocked(state, casterId, { headText: 'Out of Range', logMessage: '${spell.name} is out of range (${distTiles} > ${maxRangeTiles} tiles).' })`.
   - Action budget exhausted (`!actionRes.allowed`, lines 284–289):
     - `reportActorActionBlocked(state, casterId, { headText: actionRes.shortLabel ?? 'No Action', logMessage: actionRes.reason ?? 'Cannot cast spell right now.' })`.
   - Insufficient ability score for sacrifice (`effScore === null || effScore <= 1`, lines 299–308):
     - `reportActorActionBlocked(state, casterId, { headText: 'Low Ability Score', logMessage: ... })`.
   - No spell slots remaining (`!slotRes.ok`, lines 313–318):
     - `reportActorActionBlocked(state, casterId, { headText: 'No Spell Slots', logMessage: slotRes.reason ?? 'No slot available.' })`.
8. **Tier 2 Charge (`src/rulesets/dnd35e/combat/charge_resolver.ts`):**
   - `initiateDnD35eChargeTargeting` when Full-Round action unavailable (lines 377–386):
     - `reportActorActionBlocked(state, actorId, { headText: 'No Full-Round Action', logMessage: 'Charge requires a Full-Round Action with no prior movement this round.' })`.
   - `executeDnD35eChargeAction` when `validateChargeLine` fails (`!validation.valid`, lines 456–465):
     - Derive concise `headText` from `validation.shortLabel` (`'No Full-Round Action'`, `'Total Defense'`, `'Too Close'`, `'Out of Range'`, `'Path Blocked'`, `'Cannot Charge'`) and route through `reportActorActionBlocked(state, attackerId, { headText: validation.shortLabel ?? 'Cannot Charge', logMessage: '[Charge] ${validation.reason ?? "Cannot Charge target."}', logCategory: MessageLogCategory.CombatMiss })`.
9. **Tier 2 Channel Spell (`src/rulesets/dnd35e/magic/channel_spell.ts`) & Harrier Orders (`src/rulesets/dnd35e/combat/harrier_orders.ts`):**
   - `channelSpellIntoWeapon`:
     - Missing Move action (`!actionRes.allowed`, lines 247–250): `reportActorActionBlocked(state, actorId, { headText: actionRes.shortLabel ?? 'No Move Action', logMessage: msg })`.
     - Missing spell slot (`!slotRes.ok`, lines 268–271): `reportActorActionBlocked(state, actorId, { headText: 'No Spell Slots', logMessage: msg })`.
     - Missing equipped melee weapon (lines 202–205, 211–214): `reportActorActionBlocked(state, actorId, { headText: 'No Melee Weapon', logMessage: msg })`.
   - `executeHarrierHarryCommand`:
     - Out of range (`distFt > HARRIER_COMMAND_RANGE_FT`, lines 140–149): `reportActorActionBlocked(state, masterId, { headText: 'Out of Range', logMessage: ... })`.
     - Missing Swift action (`!swRes.allowed`, lines 154–159): `reportActorActionBlocked(state, masterId, { headText: swRes.shortLabel ?? 'No Swift Action', logMessage: ... })`.
10. **Tier 2 Psionics (`src/rulesets/dnd35e/magic/psionics_resolver.ts`) & Incarnum (`src/rulesets/dnd35e/magic/incarnum.ts`):**
    - `executePsionicPower`:
      - Missing action budget (`!costRes.allowed`, lines 227–236): `reportActorActionBlocked(state, casterId, { headText: costRes.shortLabel ?? 'No Action', logMessage: ... })`.
      - Insufficient PP / PLA uses (lines 244–253): `reportActorActionBlocked(state, casterId, { headText: options.isPsiLikeAbility ? '0 Uses' : 'No Power Points', logMessage: ... })`.
    - `executeSoulmeldTeleport`:
      - Missing action budget (`!costRes.allowed`, lines 852–862): `reportActorActionBlocked(state, actorId, { headText: costRes.shortLabel ?? 'No Action', logMessage: ... })`.
      - Invalid destination (lines 875–884): `reportActorActionBlocked(state, actorId, { headText: 'Invalid Target', logMessage: ... })`.

---

## 3. Cascading Effects Matrix (`AGENTS.md` Rule #15)

| Change | Upstream (Callers / Producers) | Downstream (Consumers / Renderers / Ledger) | Lateral (Sibling Systems / SSOT / Tests) |
| :--- | :--- | :--- | :--- |
| **`VisualEffect` & `VisualEffectDTO` (`anchor?: 'center' \| 'above_actor'`, `dedupeKey?: string`)** | `addFloatingText` (`damage.system.ts`), `addAboveActorFloatingText` & `reportActorActionBlocked` (`feedback.system.ts`) | `buildViewportSnapshot` (`viewport_snapshot.ts`), `renderVisualEffectsOverlay` (`vfx_overlay.ui.ts`), `.visual-effect--above-actor` (`layout.css`), `turn.system.ts` expiry filter (`durationMs`) | `docs/ssot/ssot_console.json`, `docs/SSOT_CONSOLE.md` |
| **SPOC #1: `src/systems/feedback.system.ts` (`addAboveActorFloatingText`, `reportActorActionBlocked`)** | `intent_cost_resolver.ts`, `movement.system.ts`, `apply.system.ts`, `zap.system.ts`, `dnd35e_combat_adapter.ts`, `item_activation.ts`, `maneuver_resolver.ts`, `pool_ability_resolver.ts`, `spell_cast_resolver.ts`, `charge_resolver.ts`, `channel_spell.ts`, `harrier_orders.ts`, `psionics_resolver.ts`, `incarnum.ts` | `state.visualEffects`, `state.messages` (deduplicated via `addMessage`), `ROT.RNG` (untouched — 0 PRNG calls) | `damage.system.ts` (`addFloatingText` remains for combat damage/healing pops that intentionally jitter) |
| **SPOC #2: `consumeActionCostFromBudget` (`shortLabel` added) & `consumeAbilityActionFromBudget` eviction** | `dnd35e_turn_budget.ts`, `item_activation.ts`, `maneuver_resolver.ts`, `pool_ability_resolver.ts`, `channel_spell.ts`, `harrier_orders.ts`, `psionics_resolver.ts`, `incarnum.ts` | `evaluateDnD35eActorIntentAffordability`, `reportActorActionBlocked` head-text labels | `spell_cast_helpers.ts` (`consumeSpellActionBudget` also returns `shortLabel`) |
| **SPOC #3: `evaluateActorIntentAffordability` & pre-dispatch gate in `applyIntentWithCost`** | `processTurn` (`turn.system.ts`), `advanceRTwPTick` (`rtwp.system.ts`), direct test callers of `applyIntentWithCost` | Prevents illegal state mutation & premature `clearBudgetAndEndRound` when `PickUp`, `EquipItem`, `UnequipItem`, `Interact`, `Apply`, `Move`, or `MeleeAttack` is unaffordable; emits `reportActorActionBlocked` | `canActorPerformIntent` (`lifecycle.system.ts`) and `canDnD35eActorPerformIntent` (`dnd35e_turn_budget.ts`) remain 100% backward-compatible boolean wrappers for AI behaviors |
| **SPOC #4: `resolveDnD35eMeleeAttack` pre-reaction budget/stance gate & structural object budget spend** | `processMeleeAttackIntent` (`combat.system.ts`), `processMoveIntent` bump-attack (`movement.system.ts`), `executeDnD35eChargeAction`, `executeDnD35eManeuverInitiation` | `evaluateOffTurnImmediateReactions` (`before_melee_attack` no longer fires on unaffordable or Total-Defense attacks); `applySrdObjectAttackDamage` (now checks & spends Standard Action) | Existing combat & immediate reaction tests (`tests/dnd35e_immediate_reactions.test.ts`, `tests/phase50_*.test.ts`) |
