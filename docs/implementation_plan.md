# Phase 2 Implementation Plan — Milestone 254c (Tier 2 Combat Pipelines — Reactions, Maneuvers, Breath/Special Attacks & Melee/Ranged Phases + `B9`)

*Built from confirmed Phase 1 Research (`docs/research_notes.md`), incorporating user confirmations:*
- **Q1 (Lance Mounted Charge RAW):** Use D&D 3.5e PHB p. 118 RAW (`lance` deals `×2` mounted charge damage even without *Spirited Charge*) AND route **all** abstract strike/charge damage multipliers through the existing canonical SRD combinator `combineAbstractMultipliers` (`src/rulesets/dnd35e/math/multipliers.ts`) instead of hardcoding any inline `a + b - 1` formula.
- **Q2 (Pure Validate → Execute → Commit in `maneuver_resolver.ts`):** Reorder `executeDnD35eManeuverInitiation` strictly to **Validate → Execute → Check → Commit** (matching `perception_check_resolver.ts` and `dnd35e_combat_adapter.ts`). `resolveDnD35eMeleeAttack` returns `readonly deferred?: boolean` when paused on an off-turn reaction prompt, so `maneuver_resolver.ts` commits `expendTacticalDeckCard` + `actionBudget` strictly on `meleeRes.success && !meleeRes.deferred` without touching `pending_reaction_resolver.ts`.

---

## 1. Phase 2 Checklist — Architectural Stress-Testing

### 1.1 Console-First Composition & Polymorphic Units Re-Evaluation

| Unit / Primitive | Tier | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| **`src/systems/combat/reaction_prompt.ts`** | **Tier 1 Console** | Exports 4 ruleset-agnostic primitives over Tier 1 types (`GameState`, `TacticalDoctrineComponent`, `PendingReactionPrompt`, `PendingReactionOption`, `PendingReactionDeferredContext`, `ControllerLink`):<br/>1. `isPlayerOrCompanionReactor(state, entityId): boolean`<br/>2. `resolveReactionPolicyDecision(state, reactorId, trigger): ImmediateReactionPolicy`<br/>3. `clearPreArmedReactionPolicy(state, reactorId, trigger): GameState`<br/>4. `raisePendingReactionPrompt(state, params): GameState` (constructs `PendingReactionPrompt`, sets `isPaused: true`, `autoPauseReason: 'reaction_opportunity'`, appends combat log). | Zero D&D 3.5e imports, zero `actionBudget`, zero `ResourcePoolComponent` D&D schemas, zero spell-slot or `DnD35EntityData` knowledge. |
| **`src/rulesets/dnd35e/combat/reaction_orchestrator.ts`** | **Tier 2 Cartridge** | Composes on Tier 1 `reaction_prompt.ts` to provide:<br/>1. `canCommitImmediateOrSwiftAction(state, reactorId, costKind)` & `commitImmediateOrSwiftAction(state, reactorId, costKind)` (Validate vs. Commit split for Rule #22!).<br/>2. Polymorphic `INCOMING_REACTION_POOL_UNITS: Readonly<Record<IncomingReactionPoolKind, IncomingReactionPoolUnit>>` where each unit (`immediate_evade_teleport`, `immediate_self_status`, `ally_attack_intercept`) brings its own `matchesTrigger`, `buildOption`, and `execute` methods — eliminating both mirrored kind-switches in `immediate_reactions.ts`. | Does **not** absorb `magic/pending_reaction_resolver.ts` (Audit §5 Keep-As-Is) or spell counterspelling math (only its prompt/policy gate delegates to Tier 1 `reaction_prompt.ts`). |
| **`COMBAT_MANEUVER_UNITS`** in `combat/maneuvers_conditions.ts` | **Tier 2 Cartridge** | Exhaustive `Readonly<Record<CombatManeuverType, CombatManeuverUnit>>`. Every maneuver (`trip`, `disarm`, `sunder`, `bull_rush`, `overrun`, `grapple`, `feint`) brings its own `ruleOverrideKeys`, `resolveOpposedRoll`, and `applyOutcome` — eliminating all 20 `maneuver ===` conditionals. | Does **not** move D&D maneuver math into Tier 1; preserves existing exported function signatures (`resolveManeuverRuleOverrides`, `resolveCombatManeuver`, `executeDnD35eCombatManeuverAction`) so `grapple_resolver.ts` & `bull_rush_resolver.ts` stay untouched and green. |
| **`src/rulesets/dnd35e/combat/aoe_save_payload_engine.ts`** | **Tier 2 Cartridge** | Shared AoE/target-acquisition + per-target DAG + immunity + saving throw + Reflex Evasion/Improved Evasion + damage/ability-damage/condition/ongoing-burn/negative-level delivery engine. Both `executeDragonBreathWeaponMode` and `executeLiveDnD35eSpecialAttackUnit` build a normalized `AoESavePayloadRequest` and invoke `executeAoESavePayload(state, req)`. | Does **not** import `spell_cast_resolver.ts` (keeps `combat/special_attack_executor.ts` acyclic via `spellCastCallback`). Does **not** merge into spell casting pipeline. |
| **`src/rulesets/dnd35e/combat/strike_shared_phases.ts`** | **Tier 2 Cartridge** | Exports 6 clean modality-agnostic strike phase helpers shared by melee (`dnd35e_combat_adapter.ts`, `combat_exchange_{pipeline,roll_phase}.ts`) and ranged (`dnd35e_ranged_adapter.ts`):<br/>1. `runAllyAttackInterceptPhase`<br/>2. `runHostileWardBreakAndIncomingWardGate`<br/>3. `resolveStrikeTargetAndDeclaredBonuses`<br/>4. `runAttackRollWithDeclarativeReroll`<br/>5. `runDecoyInterceptionPhase`<br/>6. `queueStrikeDamageInstance` (crit immunity + incoming damage multiplier + `DamageComponent` + `processDnD35eDamage`). | Does **not** merge melee-only (reach, flanking, Cleave, Rend, Opportunist, Snatch) or ranged-only (range increments, Manyshot, Deflect/Snatch Arrows, ammo recovery) logic. |
| **`measureFootprintToFootprintDistance3DFt`** in `spatial/grid_geometry.ts` | **Tier 2 Cartridge** | Canonical O(1) 3D footprint-to-footprint distance using `measureDnD35Distance3DFt`. Reused by `dnd35e_passive_aura_helper.ts`, `proximity_aura_resolver.ts`, and `semantic_tags_context.ts`. | Keeps Passive DAG Auras, Proximity Status Auras, and Tile-Field Spell Auras as **3 permanently separate horizon-distinct resolvers** (Audit §4). |
| **`resolveIntentActionCostProfile`** in `cartridge/dnd35e_turn_budget.ts` | **Tier 2 Cartridge** | Single `IntentType` resolver returning a normalized `IntentActionCostProfile`, consumed by both `resolveDnD35eActionEnergyCost` and `evaluateDnD35eActorIntentAffordability`. | Does **not** alter `IntentType` enum or RTwP scheduler timing semantics. |

---

### 1.2 SPOC & Reuse Table (Step-1-First Ordering)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Reaction policy gate & auto-pause prompt emission | **Create (Step 1):** `src/systems/combat/reaction_prompt.ts` | `immediate_reactions.ts` (4 prompt sites), `lethal_interception.ts` (1 site), `counterspell_interrupt.ts` (1 site), `roll_intervention.ts` (policy check), `reaction_orchestrator.ts` | Eliminates 6 duplicate `PendingReactionPrompt` builders & 4 divergent policy-gate helpers. |
| Incoming-reaction pool dispatch & immediate-action validate/commit | **Create (Step 1):** `src/rulesets/dnd35e/combat/reaction_orchestrator.ts` | `immediate_reactions.ts`, `lethal_interception.ts`, `roll_intervention.ts` | Eliminates both mirrored `immediate_evade_teleport` / `immediate_self_status` / `ally_attack_intercept` switches and fixes `B9` Site 4. |
| 3D footprint-to-footprint distance | **Extend (Step 1):** `measureFootprintToFootprintDistance3DFt` in `spatial/grid_geometry.ts` | `dnd35e_passive_aura_helper.ts`, `proximity_aura_resolver.ts`, `semantic_tags_context.ts` | Eliminates 2 inline O(1) clamp blocks + 1 O(W₁×H₁×W₂×H₂) nested loop + 3D diagonal discrepancy. |
| Abstract damage multiplier stacking | **Reuse (Existing):** `combineAbstractMultipliers` in `math/multipliers.ts` | `combat_acf_riders.ts` (`collectMountedChargeDamageMultipliers`), `combat_exchange_pipeline.ts` | Eliminates inline `a + b - 1` math and supports arbitrary stacking/non-stacking mounted charge multipliers (PHB p. 118 + p. 304). |
| Combat maneuver behavior dispatch | **Extend (Step 2):** `COMBAT_MANEUVER_UNITS` in `combat/maneuvers_conditions.ts` | `resolveManeuverRuleOverrides`, `resolveCombatManeuver`, `executeDnD35eCombatManeuverAction` (and transitively `grapple_resolver.ts`, `bull_rush_resolver.ts`) | Eliminates 20 scattered `maneuver ===` conditionals. |
| Breath & special attack AoE / save / evasion / payload | **Create (Step 3):** `combat/aoe_save_payload_engine.ts` | `executeDragonBreathWeaponMode`, `executeLiveDnD35eSpecialAttackUnit` in `combat/breath_weapon_resolver.ts` | Eliminates 2 parallel 300+ LOC engines; grants special attacks Reflex Evasion & cone/line geometry. |
| Modality-agnostic strike phases | **Create (Step 4):** `combat/strike_shared_phases.ts` | `dnd35e_ranged_adapter.ts`, `dnd35e_combat_adapter.ts`, `combat_exchange_pipeline.ts`, `combat_exchange_roll_phase.ts` | Eliminates 6 duplicated combat blocks (~180 LOC). |
| Intent → Action cost profile | **Extend (Step 5):** `resolveIntentActionCostProfile` in `cartridge/dnd35e_turn_budget.ts` | `resolveDnD35eActionEnergyCost`, `evaluateDnD35eActorIntentAffordability` | Eliminates mirrored 200-line `IntentType` switches and closes `Apply` (`order_harry` / `charge` / `targetingMode`) drift. |
| On-hit rider pre-save gate | **Extend (Step 5):** `evaluateOnHitRiderPreSave` in `combat/on_hit_rider_strategies.ts` | `combat/combat_exchange_phases.ts` | Evicts inline `if (rider.type === 'rust_equipment')` branch from `combat_exchange_phases.ts`. |

---

### 1.3 Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Imperative Shortcut | Chosen Generic / Polymorphic Unit / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Mounted charge weapon multiplier | `strikeWeaponId === 'lance' \|\| strikeBaseWeaponId === 'lance' \|\| tags.includes('lance')` + hardcoded `baseMult + 1` | `DnD35WeaponStatsSchema.mountedChargeDamageMultiplier` (`z.number().min(1).optional()`) propagated via `EquippedWeaponProfile` → `DnD35ResolvedStrikeProfile`, authored as `"mountedChargeDamageMultiplier": 2` on `lance.json`, combined generically via `combineAbstractMultipliers([...mountedChargeFactors, baseStrikeDmgMult])` | **YES** — any weapon JSON can declare `mountedChargeDamageMultiplier` and any future charge multiplier source slots into `combineAbstractMultipliers` cleanly. |
| On-hit rider pre-save filtering | `if (rider.type === 'rust_equipment')` in `combat_exchange_phases.ts` | `evaluateOnHitRiderPreSave(rider, state, defenderId)` in `on_hit_rider_strategies.ts` backed by a typed optional `preSaveCheck` hook on the strategy registry | **YES** — callers never inspect `rider.type`. |
| Combat maneuver resolution | 20 `if (maneuver === 'trip') ...` branches across 3 functions | `COMBAT_MANEUVER_UNITS[maneuver].resolveOpposedRoll(...)` / `.applyOutcome(...)` | **YES** — exhaustive `Record<CombatManeuverType, CombatManeuverUnit>` with zero scattered switches. |
| Incoming-reaction pool dispatch | Mirrored `if (poolAction.kind === 'immediate_evade_teleport') ...` switches in evaluation & execution | `INCOMING_REACTION_POOL_UNITS[kind]` polymorphic units bringing `matchesTrigger`, `buildOption`, `execute` | **YES** — new JSON abilities using any incoming-reaction pool kind route cleanly without touching callers. |
| Dragon breath vs. monster special attacks | Two parallel AoE/save/damage implementations | One `executeAoESavePayload` engine parameterized by declarative JSON breath/special-attack fields | **YES** — any JSON monster special attack gets full AoE geometry, Evasion, and payload parity automatically. |
| Schema validation discipline | Uncached `.parse()` in combat loops | `mountedChargeDamageMultiplier` validated strictly at load/import boundary via existing `DnD35WeaponStatsSchema` (zero hot-loop parsing). | **YES**. |

---

## 2. Detailed Step-by-Step Implementation & Concrete Snippets

### Step 1 — Tier 1 Console Reaction Prompt Primitive, Tier 2 Reaction Orchestrator & 3D Footprint SPOC

#### 1A. Create `src/systems/combat/reaction_prompt.ts` (Tier 1 Console, ~130 LOC)
```ts
import { getComponent, setComponent } from '../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type ImmediateReactionPolicy,
  type ImmediateReactionTrigger,
  type TacticalDoctrineComponent
} from '../../types/components.types.ts';
import type {
  EntityId,
  GameState,
  PendingReactionDeferredContext,
  PendingReactionOption,
  PendingReactionPrompt
} from '../../types/game-state.types.ts';

/** Parameters for raising a ruleset-agnostic tactical reaction prompt & RTwP auto-pause. */
export interface RaisePendingReactionPromptParams {
  readonly trigger: ImmediateReactionTrigger;
  readonly reactorEntityId: EntityId;
  readonly title: string;
  readonly summary: string;
  readonly options: ReadonlyArray<PendingReactionOption>;
  readonly deferredContext: PendingReactionDeferredContext;
  readonly logMessage?: string | undefined;
}

/** Returns true if `entityId` is the player or a player-controlled companion. */
export function isPlayerOrCompanionReactor(state: Readonly<GameState>, entityId: EntityId): boolean {
  if (entityId === state.playerId) return true;
  const link = getComponent(state, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  return link?.controllerId === state.playerId;
}

/** Resolves the actor's configured doctrine policy for a reaction trigger (defaulting by player vs. AI). */
export function resolveReactionPolicyDecision(
  state: Readonly<GameState>,
  reactorId: EntityId,
  trigger: ImmediateReactionTrigger,
  defaultPolicy?: ImmediateReactionPolicy
): ImmediateReactionPolicy {
  const doctrine = getComponent(state, reactorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  const configured = doctrine?.reactionPolicies?.[trigger];
  if (configured !== undefined) return configured;
  if (defaultPolicy !== undefined) return defaultPolicy;
  return isPlayerOrCompanionReactor(state, reactorId) ? 'auto_pause_prompt' : 'auto_spend';
}

/** Resets a one-shot `pre_armed` reaction policy back to `auto_pause_prompt` after consumption. */
export function clearPreArmedReactionPolicy(
  state: GameState,
  reactorId: EntityId,
  trigger: ImmediateReactionTrigger
): GameState {
  const doctrine = getComponent(state, reactorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  if (doctrine?.reactionPolicies?.[trigger] !== 'pre_armed') return state;
  return setComponent(state, reactorId, {
    ...doctrine,
    reactionPolicies: { ...doctrine.reactionPolicies, [trigger]: 'auto_pause_prompt' }
  });
}

/** Emits a `PendingReactionPrompt`, pauses RTwP with `reaction_opportunity`, and logs the prompt. */
export function raisePendingReactionPrompt(state: GameState, params: RaisePendingReactionPromptParams): GameState {
  const prompt: PendingReactionPrompt = {
    trigger: params.trigger,
    reactorEntityId: params.reactorEntityId,
    title: params.title,
    summary: params.summary,
    options: params.options,
    deferredContext: params.deferredContext
  };
  let nextState: GameState = {
    ...state,
    pendingReactionPrompt: prompt,
    isPaused: true,
    autoPauseReason: 'reaction_opportunity'
  };
  if (params.logMessage) {
    nextState = addMessage(nextState, params.logMessage, MessageLogCategory.System);
  }
  return nextState;
}
```

#### 1B. Create `src/rulesets/dnd35e/combat/reaction_orchestrator.ts` (Tier 2 Cartridge, ~240 LOC)
- Exports **Validate / Commit** immediate-or-swift action helpers (so callers never mutate `actionBudget` before verifying resource pool sufficiency — fixing `B9` Site 4 cleanly!):
  ```ts
  export interface ImmediateActionCheckResult {
    readonly allowed: boolean;
    readonly nextBudget?: DnD35ActionBudget | undefined;
  }
  export function validateImmediateOrSwiftAction(
    state: Readonly<GameState>,
    entityId: EntityId,
    costKind: 'immediate' | 'swift' | 'free'
  ): ImmediateActionCheckResult;
  export function commitValidatedActionBudget(
    state: GameState,
    entityId: EntityId,
    nextBudget: DnD35ActionBudget | undefined
  ): GameState;
  ```
- Exports polymorphic **`INCOMING_REACTION_POOL_UNITS`**:
  ```ts
  export type IncomingReactionPoolKind =
    | 'immediate_evade_teleport'
    | 'immediate_self_status'
    | 'ally_attack_intercept';

  export interface IncomingReactionPoolUnit {
    readonly kind: IncomingReactionPoolKind;
    readonly matchesTrigger: (trigger: IncomingReactionTriggerKind) => boolean;
    readonly buildPromptOption: (ctx: IncomingPoolOptionBuildContext) => PendingReactionOption | null;
    readonly execute: (ctx: IncomingPoolExecuteContext) => IncomingPoolExecuteResult;
  }

  export const INCOMING_REACTION_POOL_UNITS: Readonly<Record<IncomingReactionPoolKind, IncomingReactionPoolUnit>> = { ... };
  ```
- Refactor callers to delegate to Tier 1 `reaction_prompt.ts` + Tier 2 `reaction_orchestrator.ts`:
  - `src/rulesets/dnd35e/combat/immediate_reactions.ts` (removes 4 inline prompt builders, local `isPlayerOrCompanionReactor`/`clearPolicyPreArmed`, and both mirrored `poolAction.kind ===` switches).
  - `src/rulesets/dnd35e/combat/lethal_interception.ts` (delegates prompt build & policy gate to Tier 1 `reaction_prompt.ts` and immediate-action validation/commit to `reaction_orchestrator.ts`).
  - `src/rulesets/dnd35e/combat/roll_intervention.ts` (delegates policy check to `reaction_prompt.ts` and fixes **`B9` Site 4** at lines `533–556`: validates both `validateImmediateOrSwiftAction` AND `poolEntry.current >= action.costPerUse` BEFORE committing either `actionBudget` or `consumeResourcePool`!).
  - `src/rulesets/dnd35e/magic/counterspell_interrupt.ts` (delegates its prompt builder & policy check at lines `290–348` to Tier 1 `reaction_prompt.ts`).

#### 1C. Extend `src/rulesets/dnd35e/spatial/grid_geometry.ts`
Add canonical O(1) `measureFootprintToFootprintDistance3DFt`:
```ts
/**
 * Minimal positional shape required for O(1) 3D footprint-to-footprint distance measurement.
 */
export interface FootprintPositionLike {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly footprintWidth?: number | undefined;
  readonly footprintHeight?: number | undefined;
}

/**
 * Measures the shortest 3D D&D 3.5e `1-2-1-2` distance in feet between two rectangular
 * creature footprints in O(1) time. Reduces identically to 2D distance when `z` matches.
 */
export function measureFootprintToFootprintDistance3DFt(
  posA: FootprintPositionLike,
  posB: FootprintPositionLike
): number {
  const aMaxX = posA.x + (posA.footprintWidth ?? 1) - 1;
  const aMaxY = posA.y + (posA.footprintHeight ?? 1) - 1;
  const bMaxX = posB.x + (posB.footprintWidth ?? 1) - 1;
  const bMaxY = posB.y + (posB.footprintHeight ?? 1) - 1;
  const nearAx = Math.max(posA.x, Math.min(aMaxX, posB.x));
  const nearAy = Math.max(posA.y, Math.min(aMaxY, posB.y));
  const nearBx = Math.max(posB.x, Math.min(bMaxX, nearAx));
  const nearBy = Math.max(posB.y, Math.min(bMaxY, nearAy));
  return measureDnD35Distance3DFt(nearAx, nearAy, posA.z ?? 0, nearBx, nearBy, posB.z ?? 0);
}
```
Route all **3** call sites through `measureFootprintToFootprintDistance3DFt`:
- `src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts:346–355`
- `src/rulesets/dnd35e/combat/proximity_aura_resolver.ts:507–518` (removing the O(W₁×H₁×W₂×H₂) nested loop)
- `src/rulesets/dnd35e/semantic_tags_context.ts:60–76` (`hasAdjacentLivingAlly`)

---

### Step 2 — Polymorphic `COMBAT_MANEUVER_UNITS` (`combat/maneuvers_conditions.ts`)

Replace all 20 `maneuver ===` conditionals in `src/rulesets/dnd35e/combat/maneuvers_conditions.ts` with a self-contained polymorphic unit table:
```ts
/** Self-contained polymorphic unit bundling all D&D 3.5e rules for one combat maneuver. */
export interface CombatManeuverUnit {
  readonly maneuver: CombatManeuverType;
  readonly noProvokeRuleKeys: ReadonlyArray<string>;
  readonly bonusRuleKeys: ReadonlyArray<string>;
  readonly resolveOpposedRoll: (ctx: ManeuverRollContext) => ManeuverResolutionResult;
  readonly applyActionOutcome: (ctx: ManeuverActionApplyContext) => CombatManeuverActionResult;
}

export const COMBAT_MANEUVER_UNITS: Readonly<Record<CombatManeuverType, CombatManeuverUnit>> = {
  trip: { ... },
  disarm: { ... },
  sunder: { ... },
  bull_rush: { ... },
  overrun: { ... },
  grapple: { ... },
  feint: { ... }
};
```
- `resolveManeuverRuleOverrides`, `resolveCombatManeuver`, and `executeDnD35eCombatManeuverAction` keep their exact public signatures and delegate directly via `COMBAT_MANEUVER_UNITS[maneuver]`.
- `grapple_resolver.ts` and `bull_rush_resolver.ts` remain cleanly routed through those exported functions with zero code duplication.

---

### Step 3 — Unified Breath Weapon & Monster Special Attack Engine (`combat/aoe_save_payload_engine.ts`)

Create `src/rulesets/dnd35e/combat/aoe_save_payload_engine.ts` (~300–350 LOC) handling:
1. **Target Acquisition (`resolveAoESaveTargets`):**
   - Single-target explicit `targetEntityId` → validate range + LOS (`canAttackHarmTarget`).
   - Cone / Line AoE (`shape: 'cone' | 'line'`) → derive aim point from `targetPos ?? targetEntityPos` (preserving `m241_non_dragon_monster_races_parity.test.ts` where `mind_flayer_mind_blast` passes `targetEntityId` without `targetPos`), compute affected tiles via `computeAoEAffectedSquares`, filter by `canAttackHarmTarget(..., AttackDeliveryKind.Breath)`, faction/friendly-fire rules, and `exemptSubtypes` / `exemptTypes`.
   - Radius / Emanation AoE (`shape: 'radius'`) → scan entities within `areaRadiusFt` (or scoped `targetEntityId` if explicitly targeted), apply `canAttackHarmTarget` + subtype exemptions.
2. **Per-Target Resolution (`executeAoESavePayload`):**
   - Evaluate target DAG (`evaluateDnD35eEntityDAG`), check elemental/effect immunities.
   - Roll saving throw (`resolveActorSavingThrow`) when `saveType !== 'none'`.
   - Resolve **Reflex Evasion & Improved Evasion** cleanly for both Dragon Breath modes and Monster Special Attack units (closing the parity gap!).
   - Deliver all declarative payloads: HP damage (energy/typed + resistance/vulnerability via `DamageComponent` + `processDnD35eDamage`), ability damage/drain, condition/status application (with save-negates vs. partial), ongoing burn/DoT status, and negative levels.
3. **Thin Wrappers in `combat/breath_weapon_resolver.ts`:**
   - `executeDragonBreathWeaponMode` handles dragon breath-mode lookup, cooldown/recharge, metabreath/DC calculation, builds `AoESavePayloadRequest`, and delegates to `executeAoESavePayload`.
   - `executeLiveDnD35eSpecialAttackUnit` handles spell-callback dispatch (preserving `special_attack_executor.ts` acyclicity), usage/recharge checks, HD-scaled DC calculation, builds `AoESavePayloadRequest`, and delegates to `executeAoESavePayload`.

---

### Step 4 — Shared Melee/Ranged Strike Phases (`combat/strike_shared_phases.ts`)

Create `src/rulesets/dnd35e/combat/strike_shared_phases.ts` (~220–260 LOC) extracting the 6 genuinely modality-agnostic phases duplicated between `dnd35e_ranged_adapter.ts` and `dnd35e_combat_adapter.ts` / `combat_exchange_{pipeline,roll_phase}.ts`:
1. `runAllyAttackInterceptPhase` — wraps `evaluateAllyAttackInterceptReactions`, returning `{ state, promptedForReaction, effectiveDefenderId, effectiveIncomingDamageMultiplier }`.
2. `runHostileWardBreakAndIncomingWardGate` — wraps `breakWardsOnHostileAction` + `evaluateIncomingInteractionWards` loop over `actionKinds` (`['melee_contact', 'attack']` vs. `['ranged', 'attack']`).
3. `resolveStrikeTargetAndDeclaredBonuses` — combines `resolveTargetGrantedAttackAndDamageBonuses` + `consumeArmedDeclaredRollBonus` cleanly.
4. `runAttackRollWithDeclarativeReroll` — unifies the duplicated 35-line `tryExecuteDeclarativeRollReroll` + re-evaluation wrapper.
5. `runDecoyInterceptionPhase` — unifies the duplicated 20-line `resolveIncomingDecoyInterception` + Mirror Image miss/log branch.
6. `applyCritImmunityAndQueueStrikeDamage` — unifies critical-hit immunity check (`isCriticalHitImmune`), incoming damage multiplier scaling, `ComponentType.Damage` queueing, and `processDnD35eDamage`.

Melee-only and ranged-only mechanics remain completely isolated in their respective adapters.

---

### Step 5 — `B9` Validate → Execute → Commit Fixes, Turn-Budget SPOC & Purity Cleanups

#### 5A. Live Bug `B9` — All 4 Verified Sites
1. **Site 1 (`cartridge/dnd35e_melee_helpers.ts` + `cartridge/dnd35e_combat_adapter.ts`):**
   - Split `prepareMeleeAttackCombatantsAndBudget` so it returns `{ ok, runningState (uncommitted budget), pendingActionBudget, strikes, ... }`.
   - In `dnd35e_combat_adapter.ts`, **before** writing `pendingActionBudget`: filter `strikes` to executable strikes (checking per-strike `isTargetWithinMeleeReach` when `enforceReach !== false`, and read-only pool balance check `pool.current >= cost` for any strike with `volleyPoolId`).
   - If `executableStrikes.length === 0` → report blocked (`Out of Reach` / `Volley Exhausted`) and return `{ state: activeState, success: false }` with **`actionBudget` untouched**!
   - Commit `pendingActionBudget` only once at least 1 executable strike is confirmed, then run the strike loop.
   - Also add `readonly deferred?: boolean` to `resolveDnD35eMeleeAttack`'s return type, setting `deferred: true` at lines `189` and `226` when `promptedForReaction === true`.
2. **Site 2 (`combat/maneuver_resolver.ts:254–343`) — Pure Validate → Execute → Check → Commit:**
   - **Validate** (on clean `state`): readied card in deck, `nextBudget` valid, target in reach, dual-weapon check.
   - **Execute** (on clean `state` — zero card or budget mutation yet): run optional `preAttackSkillCheck` + `resolveDnD35eMeleeAttack(runningState, ..., { skipActionBudgetCheck: true, ... })`.
   - **Check → Commit:**
     - If `!meleeRes.success` → return `{ state: meleeRes.state, success: false }` (deck card & budget untouched!).
     - If `meleeRes.deferred === true` → return `{ state: meleeRes.state, success: true }` (reaction modal paused; deck card & budget untouched!).
     - Otherwise → commit `expendTacticalDeckCard(meleeRes.state, actorId, owningDeckId, maneuverId)` + write `actionBudget: nextBudget` + `processDnD35eDamage(...)` and return `{ state: finalState, success: true }`.
3. **Site 3 (`skills/perception_check_resolver.ts:41–89`) — Pure Validate → Execute → Check → Commit:**
   - **Validate** (on clean `state`): check `consumeActionCostFromBudget(budget, costRes.actionCost)` purely; if `!budgetRes.allowed`, return blocked immediately without mutation. Hold `pendingBudget = budgetRes.budget` in a local variable.
   - **Execute** (on clean `state`): call `resolveActorSkillCheckWithReactions(state, ...)`.
   - **Check → Commit:**
     - If `res.deferred === true` → return `{ state: res.state, success: true, deferred: true, actionCost: costRes.actionCost, check: res.check }` (zero budget spent, zero Quick Reconnoiter free-use spent, zero bogus `"rolled 0"` log!).
     - If `!res.check.allowed` → return `{ state: res.state, success: false, actionCost: costRes.actionCost, check: res.check }` (zero budget/free-use spent!).
     - Otherwise → commit `pendingBudget` + `consumeActiveSkillActionUse` + combat log, and return `{ state: nextState, success: ..., actionCost: costRes.actionCost, check: res.check }`.
4. **Site 4 (`combat/roll_intervention.ts:533–556`):**
   - Validate `validateImmediateOrSwiftAction` AND verify `poolEntry.unlimitedUses === true || poolEntry.current >= action.costPerUse` on clean `req.state` BEFORE committing either `commitValidatedActionBudget` or `consumeResourcePool`.

#### 5B. Turn-Budget SPOC (`cartridge/dnd35e_turn_budget.ts`)
- Introduce `resolveIntentActionCostProfile(state, entityId, intent, context)` returning a structured `IntentActionCostProfile` (covering `actionTier`: `'free' | 'swift' | 'immediate' | 'move' | 'standard' | 'full_round' | 'move_distance' | 'none'`, energy multiplier, and `Apply` sub-actions including `order_harry`, `charge`, `targetingMode`).
- Route both `resolveDnD35eActionEnergyCost` and `evaluateDnD35eActorIntentAffordability` through `resolveIntentActionCostProfile`, removing ~200 LOC of duplicated `IntentType` switches and eliminating the existing `Apply` drift.

#### 5C. Purity Cleanups (Zero Content-ID / Rider-Kind Leaks)
1. **`combat/on_hit_rider_strategies.ts` + `combat/combat_exchange_phases.ts:380–385`:**
   - Add `evaluateOnHitRiderPreSave(rider, state, defenderId): boolean` to `on_hit_rider_strategies.ts` (backed by a typed pre-save evaluator table keyed by rider type; `rust_equipment` checks metallic gear eligibility, default returns `true`), keeping the rest of `on_hit_rider_strategies.ts` untouched.
   - Replace `if (rider.type === 'rust_equipment') { ... }` in `combat_exchange_phases.ts:380–385` with `if (!evaluateOnHitRiderPreSave(rider, runningState, defenderId)) continue;`.
2. **`weaponStats.mountedChargeDamageMultiplier` + `combineAbstractMultipliers` (`item_system.types.ts` → `weapon_profile_parser.ts` → `attack_routine.ts` → `combat_exchange_pipeline.ts` → `combat_acf_riders.ts` + `lance.json`):**
   - `src/types/system/item_system.types.ts`: add `mountedChargeDamageMultiplier: z.number().min(1).optional()` to `DnD35WeaponStatsSchema`.
   - `public/data/rulesets/dnd35e/items/lance.json`: add `"mountedChargeDamageMultiplier": 2` inside `weaponStats`.
   - `src/rulesets/dnd35e/equipment/weapon_profile_parser.ts` & `src/rulesets/dnd35e/combat/attack_routine.ts`: propagate `readonly mountedChargeDamageMultiplier?: number | undefined` onto `EquippedWeaponProfile` and `DnD35ResolvedStrikeProfile`.
   - `src/rulesets/dnd35e/combat/combat_acf_riders.ts`: replace literal `'lance'` check with generic `collectMountedChargeDamageMultipliers(ruleOverrides, selfTags, strikeMountedChargeDamageMultiplier)` returning `ReadonlyArray<number>` of independent abstract multiplier factors (weapon's `mountedChargeDamageMultiplier` if `> 1`, plus non-stacking best `SpiritedChargeMultiplier` override if `> 1`, when `selfTags.includes('mounted:true')`), and keep `resolveMountedChargeDamageMultiplier(...)` delegating to `combineAbstractMultipliers(collectMountedChargeDamageMultipliers(...))`.
   - `src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts:255–270`: replace inline `mountedChargeMult + baseStrikeDmgMult - 1` with:
     ```ts
     const mountedChargeFactors = isCharge
       ? collectMountedChargeDamageMultipliers(
           attackerEval.ruleOverrides,
           attackerSelfTags,
           strike.mountedChargeDamageMultiplier
         )
       : [];
     const strikeDmgMult = combineAbstractMultipliers([...mountedChargeFactors, baseStrikeDmgMult]);
     ```

---

## 3. Cascading Effects & Dependency Verification

- **Downward Dependency Check (`lint:arch`):**
  - `src/systems/combat/reaction_prompt.ts` imports ONLY `core/ecs/ecs_core.ts`, `systems/message.system.ts`, `types/components.types.ts`, `types/game-state.types.ts` (zero upward or ruleset imports!).
  - `src/rulesets/dnd35e/combat/reaction_orchestrator.ts` imports Tier 1 `reaction_prompt.ts` + Tier 2 `action_economy.ts` / `srd_registry.ts` / `pool_action_descriptors.ts` (acyclic).
  - `src/rulesets/dnd35e/combat/aoe_save_payload_engine.ts` does NOT import `magic/spell_cast_resolver.ts` (preserves `special_attack_executor.ts` acyclicity).
  - `src/rulesets/dnd35e/combat/strike_shared_phases.ts` sits below `cartridge/dnd35e_{combat,ranged}_adapter.ts` and `combat/combat_exchange_{pipeline,roll_phase}.ts` (strictly downward, acyclic).
- **Save-Schema & Parity Preservation:**
  - `PendingReactionPrompt`, `GameState`, and `DnD35EntityData` shapes remain 100% backward-compatible.
  - `docs/dnd35e/content_parity_allowlist.json` is NOT modified (`[5d/8] lint:parity` remains exact **72 allowlisted / 0 stale / 0 blocking**).
  - `docs/ssot/ssot_console.json` and `docs/ssot/ssot_dnd35e.json` will be updated for all 4 newly added `.ts` files (`src/systems/combat/reaction_prompt.ts`, `src/rulesets/dnd35e/combat/reaction_orchestrator.ts`, `src/rulesets/dnd35e/combat/aoe_save_payload_engine.ts`, `src/rulesets/dnd35e/combat/strike_shared_phases.ts`), followed by `bun scripts/map-codebase.ts`.
  - Default campaign showcase: `lance.json` is part of the core `dnd35e` ruleset loaded by the `default` campaign (verified via `scripts/run-validator.ts`).

---

## 4. Authentic Live-Pipeline Test Strategy

Create a dedicated Milestone 254c live-pipeline test suite (`tests/dnd35e/m254c_combat_pipelines_parity.test.ts`) exercising real actor creation, chronological level-up, real item equip, and live Console/Cartridge hooks (zero synthetic `DnD35EntityData` shortcut blobs):
1. **Tier 1 `reaction_prompt.ts` + Tier 2 `reaction_orchestrator.ts` Parity:**
   - Live player/companion defender with `auto_pause_prompt` triggers off-turn immediate reaction (*Abrupt Jaunt* / ally intercept / lethal interception / counterspell) → sets `pendingReactionPrompt`, `isPaused: true`, `autoPauseReason: 'reaction_opportunity'`.
   - Live `pre_armed` policy auto-executes and resets back to `auto_pause_prompt`.
2. **Polymorphic `COMBAT_MANEUVER_UNITS` Parity:**
   - Live trip, disarm, sunder, bull rush, overrun, grapple, and feint via `executeDnD35eCombatManeuverAction` and `resolveCombatManeuver` (verifying Improved feat `+4` + no-AoO overrides and exact outcomes).
3. **Unified Breath & Special Attack AoE/Save/Evasion Engine:**
   - Live rogue with Evasion targeted by a Reflex-half monster special attack (and dragon breath cone) takes `0` damage on successful Reflex save.
   - Live Mind Flayer Mind Blast / Vrock Screech parity preserved with `targetEntityId` (without explicit `targetPos`).
4. **Shared Melee/Ranged Strike Phases:**
   - Live ranged & melee attacks both trigger ally intercept, decoy/Mirror Image interception, declarative reroll retry, and crit-immunity damage queueing identically.
5. **Live Bug `B9` Regression Tests (All 4 Sites):**
   - **Site 1 (Melee reach/volley):** Equipped reach weapon (`lance`, `strikesAdjacent: false`) attacking an adjacent enemy returns `success: false` and leaves `actionBudget.standardRemaining` completely untouched.
   - **Site 2 (Martial strike):** Blocked martial strike (e.g., target out of reach or blocked strike) returns `success: false` and leaves both `TacticalDeck.expendedIds` AND `actionBudget` untouched; deferred reaction prompt (`deferred: true`) leaves card & budget uncommitted; legal strike (hit OR miss) commits both card & budget.
   - **Site 3 (Active perception check):** Active Spot check when a reaction prompt defers (`res.deferred === true`) leaves `actionBudget`, Quick Reconnoiter free-use counter, and combat log clean (no `"rolled 0"`).
   - **Site 4 (Roll intervention):** Immediate-action roll reroll with an exhausted resource pool leaves immediate/swift `actionBudget` completely untouched.
6. **Lance Mounted Charge RAW + `combineAbstractMultipliers`:**
   - Live mounted Fighter wielding equipped `lance` charging *without* Spirited Charge deals `×2` damage (PHB p. 118 RAW).
   - Live mounted Fighter wielding equipped `lance` charging *with* Spirited Charge deals `×3` damage (`combineAbstractMultipliers([2, 2]) = 3`).
   - Custom weapon with `mountedChargeDamageMultiplier: 2` + Decisive Strike (`×2`) + Spirited Charge (`×2`) combines via `combineAbstractMultipliers([2, 2, 2]) = 4` with zero hardcoded weapon-ID checks.
7. **Turn-Budget SPOC & 3D Footprint Distance SPOC:**
   - `Apply` (`order_harry` / `charge` / `targetingMode`) affordability and energy cost agree 100%.
   - Large (`2×2`) vs Medium (`1×1`) footprints at elevated `z` produce identical O(1) `1-2-1-2` 3D distances across passive auras, proximity auras, and `hasAdjacentLivingAlly`.

---

## 5. Task-Specific Planning Considerations *(Self-Extending)*

1. **File-Length Gate (`npm run lint:filelength`):**
   - All 4 new files (`reaction_prompt.ts`, `reaction_orchestrator.ts`, `aoe_save_payload_engine.ts`, `strike_shared_phases.ts`) must stay strictly under the repo's file-length ceiling (~250–350 LOC each), and extracting them will shrink `immediate_reactions.ts` (`1588` → ~`900` LOC), `breath_weapon_resolver.ts` (`1332` → ~`600` LOC), and `dnd35e_ranged_adapter.ts` (`984` → ~`800` LOC).
2. **Orphan Exports & Dead-Code Gate (`lint:orphans` + `lint:deadcode` / `knip`):**
   - Every exported function/type/constant in the 4 new files must be imported by at least one live consumer (keep helper types internal unless genuinely consumed externally). Check all removed internal helpers in `immediate_reactions.ts` / `breath_weapon_resolver.ts` so `knip` reports 0 unused exports.
3. **Preserve `preAttackSkillCheck` Ordering in `maneuver_resolver.ts` (`B9` Site 2):**
   - Under `Validate → Execute → Commit`, `preAttackSkillCheck` runs right before `resolveDnD35eMeleeAttack` (as part of the Execute phase). If `resolveDnD35eMeleeAttack` fails (`!meleeRes.success`) — e.g. blocked before attack resolution — returning `{ state, success: false }` (or `meleeRes.state` with failure message only) must not leave a stale skill-check success message if the attack was illegal! Validating reach/mount-cover/two-weapons BEFORE `preAttackSkillCheck` (already done at lines 225–252) ensures `preAttackSkillCheck` only executes on legal strike attempts, and if `resolveDnD35eMeleeAttack` still returns `!meleeRes.success`, zero deck card or action budget is committed.
4. **Volley Pool Deduction Ordering in `dnd35e_combat_adapter.ts` (`B9` Site 1):**
   - When filtering strikes before committing `actionBudget`, perform a **read-only** check of `ResourcePoolComponent` (`pool.unlimitedUses === true || pool.current >= cost`, accounting for multiple strikes drawing from the same `volleyPoolId` via a local `Map<string, number>` remaining-charge counter) so we never mutate `ResourcePoolComponent` during the Validate pass — actual `consumeResourcePool` stays inside the Execute/Commit strike loop!
5. **`exactOptionalPropertyTypes: true` Hygiene:**
   - All new optional properties (`mountedChargeDamageMultiplier?: number`, `deferred?: boolean`, `logMessage?: string`, `nextBudget?: DnD35ActionBudget`) must use conditional spread `...(val !== undefined ? { prop: val } : {})` rather than assigning `undefined`.

---

## 6. Phase 2 Checklist Verification

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design:** Completed (§1.1 with reuse contracts & explicit non-goals).
- [x] **SPOC & Reuse Table:** Completed (§1.2 with Step-1-first ordering).
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit:** Completed (§1.3 + `combineAbstractMultipliers` reuse).
- [x] **Cascading Effects & Dependency Check:** Completed (§3).
- [x] **Authentic Live-Pipeline Test Strategy:** Completed (§4).
- [x] **Task-Specific Planning Considerations *(Self-Extending)*:** Completed (§5 items 1–5).

---

*Awaiting explicit User approval of `./docs/implementation_plan.md` before entering Phase 3 (Coding). No codebase files have been modified.*
