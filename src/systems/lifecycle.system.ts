import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { tickControllerLinksAndOverlays } from '../core/ecs/ecs_lifecycle.ts';
import { processTier2LocalCadence, processTier3GlobalCadence } from '../core/simulation_cadence.ts';
import { resolveStateStabilization } from '../core/state_stabilizer.ts';
import { getRuleset } from '../rulesets/registry.ts';
import { ComponentType, type AIComponent, type TacticalDoctrineComponent } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import type { DisplacementContext, IntentAffordabilityEvaluation } from '../types/ruleset.types.ts';
import { processActorBreathTick } from './breath.system.ts';
import { tickCorpseDecay } from './corpse.system.ts';
import { processCrossingsTick } from './crossing.system.ts';
import { processDyingAndStabilizationTick } from './death.system.ts';
import { markDelayedBufferTurnStart } from './delayed_damage.system.ts';
import { tickDisguiseSuspicionDecay } from './disguise.system.ts';
import { evaluateActorAmbitions } from './ending/ambition.system.ts';
import { evaluateCampaignEndConditions } from './ending/end_condition.system.ts';
import { syncAnchoredFieldsForEntity } from './field.system.ts';
import { processNaturalHealingAndBleedTick } from './healing.system.ts';
import { processLedgerSystem } from './ledger.system.ts';
import { processActorLightEmittersTick } from './light_emitter.system.ts';
import { tickAIAlertnessDecay } from './sound.system.ts';
import { resetTriggeredReactionsForNewRound } from './stance.system.ts';
import { processStatusEffectsTick } from './status-effect.system.ts';
import { advanceTacticalDecksAtTurnEnd, ensureActorDecksInitialized } from './tactical_deck.system.ts';
import { processTraps } from './trigger.system.ts';
import { applyElapsedWorldHours } from './world_clock.system.ts';

/**
 * Universal Tier 1 Console Actor Turn-Start lifecycle window:
 * 1. Ticks active status effects, natural healing/bleed wounds, dying stabilization, disguise suspicion decay, and breath/submersion counters on the actor.
 * 2. Runs state stabilization to drain any damage or death consequences.
 * 3. Resets Tier 1 per-round triggered reaction quotas (`resetTriggeredReactionsForNewRound`).
 * 4. Ticks down positive AI action cooldowns.
 * 5. Invokes ruleset-specific turn-start lifecycle hook (`onActorTurnStart`).
 *
 * @param state Current immutable GameState.
 * @param entityId The actor whose turn is starting.
 * @returns Updated GameState after turn-start processing.
 */
export function runActorTurnStart(state: GameState, entityId: EntityId): GameState {
  let nextState: GameState = { ...state, activeTurnEntityId: entityId };
  nextState = processStatusEffectsTick(nextState, entityId);
  nextState = processNaturalHealingAndBleedTick(nextState, entityId, 1);
  nextState = processDyingAndStabilizationTick(nextState, entityId);
  nextState = processActorBreathTick(nextState, entityId);
  nextState = processActorLightEmittersTick(nextState, entityId);
  nextState = tickAIAlertnessDecay(nextState, entityId);
  nextState = tickDisguiseSuspicionDecay(nextState, entityId, 1);
  nextState = resolveStateStabilization(nextState);
  nextState = ensureActorDecksInitialized(nextState, entityId);
  nextState = markDelayedBufferTurnStart(nextState, entityId);

  // 1. Reset Tier 1 per-round triggered reaction quotas (e.g. retaliation riders)
  const doctrine = getComponent(nextState, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (doctrine?.triggeredUsesThisRound && Object.keys(doctrine.triggeredUsesThisRound).length > 0) {
    nextState = addComponent(nextState, entityId, resetTriggeredReactionsForNewRound(doctrine));
  }

  // 2. Tick AI cooldowns if present
  const aiComp = getComponent(nextState, entityId, ComponentType.AI) as AIComponent | undefined;
  if (aiComp?.cooldowns) {
    const newCooldowns: Record<string, number> = {};
    let changed = false;
    for (const [key, val] of Object.entries(aiComp.cooldowns)) {
      if (val > 0) {
        newCooldowns[key] = val - 1;
        changed = true;
      } else {
        newCooldowns[key] = 0;
      }
    }
    if (changed) {
      nextState = addComponent(nextState, entityId, { ...aiComp, cooldowns: newCooldowns });
    }
  }

  // 3. If this is the Player's turn start, advance the world clock & macro cadences by 1 world turn (TB + RTwP)
  if (isPlayerEntity(nextState, entityId)) {
    nextState = tickControllerLinksAndOverlays(nextState);
    nextState = processCrossingsTick(nextState);
    nextState = tickCorpseDecay(nextState);
    nextState = processTier2LocalCadence(nextState, true);
    const prevGlobalTurn = nextState.globalTurn || 0;
    nextState = processTier3GlobalCadence(nextState, true);
    nextState = applyElapsedWorldHours(nextState, prevGlobalTurn, nextState.globalTurn || 0);
    nextState = processLedgerSystem(nextState, true);
  }

  // 4. Delegate to active ruleset cartridge turn-start hook
  const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
  if (ruleset.onActorTurnStart) {
    nextState = ruleset.onActorTurnStart(nextState, entityId);
  }

  return nextState;
}

/**
 * Universal Tier 1 Console Actor Turn-End lifecycle window:
 * 1. Advances `random_draw_auto_refresh` Tactical Decks (`advanceTacticalDecksAtTurnEnd`).
 * 2. Invokes ruleset-specific turn-end lifecycle hook (`onActorTurnEnd`, e.g., Steely Resolve drain).
 * 3. Evaluates player personal ambitions and declarative campaign end conditions (`M213`).
 *
 * @param state Current immutable GameState.
 * @param entityId The actor whose turn is ending.
 * @returns Updated GameState after turn-end processing.
 */
export function runActorTurnEnd(state: GameState, entityId: EntityId): GameState {
  let nextState = advanceTacticalDecksAtTurnEnd(state, entityId);
  const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
  if (ruleset.onActorTurnEnd) {
    nextState = ruleset.onActorTurnEnd(nextState, entityId);
  }
  if (isPlayerEntity(nextState, entityId)) {
    nextState = evaluateActorAmbitions(nextState, entityId);
    nextState = evaluateCampaignEndConditions(nextState);
  }
  if (nextState.activeTurnEntityId === entityId) {
    const { activeTurnEntityId: _cleared, ...rest } = nextState;
    nextState = rest;
  }
  return nextState;
}

/**
 * Universal Tier 1 Console Actor Movement-Step lifecycle window:
 * 1. Synchronizes coordinates of all mobile emanation fields anchored to the mover (`syncAnchoredFieldsForEntity`).
 * 2. Triggers physical floor traps at the destination square (`processTraps`).
 * 3. Invokes ruleset-specific movement step lifecycle hook (`onActorMovementStep`).
 *
 * @param state Current immutable GameState.
 * @param entityId The moving entity.
 * @param fromPos Origin tile coordinates.
 * @param toPos Destination tile coordinates.
 * @param displacementContext Optional Tier 1 displacement policy metadata (forced/teleport/charge/walk).
 * @returns Updated GameState after movement-step processing.
 */
export function runActorMovementStep(
  state: GameState,
  entityId: EntityId,
  fromPos: { readonly x: number; readonly y: number },
  toPos: { readonly x: number; readonly y: number },
  displacementContext?: DisplacementContext
): GameState {
  // 1. Immediately synchronize any anchored mobile fields
  let nextState = syncAnchoredFieldsForEntity(state, entityId, toPos.x, toPos.y);

  // 2. Physical floor traps
  nextState = processTraps(nextState, entityId);

  // 3. Ruleset-specific step hook (e.g. D&D 3.5e aura entry saves and terrain cost)
  const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
  if (ruleset.onActorMovementStep) {
    nextState = ruleset.onActorMovementStep(nextState, entityId, fromPos, toPos, displacementContext);
  }

  return nextState;
}

/**
 * Universal Tier 1 Console Action Energy Cost resolver:
 * Delegates to ruleset-specific action cost resolution if provided; otherwise falls back to
 * default Console energy cost calculation.
 *
 * @param state Current immutable GameState (post-intent execution).
 * @param intent The intent being applied.
 * @param baseEnergyCost The baseline energy cost calculated by Console.
 * @param preActionState Optional GameState snapshot captured prior to intent execution.
 * @returns Updated GameState and effective energy cost.
 */
export function resolveActorActionEnergyCost(
  state: GameState,
  intent: Intent,
  baseEnergyCost: number,
  preActionState?: GameState
): { readonly state: GameState; readonly energyCost: number; readonly alreadySpeedScaled?: boolean } {
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  if (ruleset.resolveActionEnergyCost) {
    const res = ruleset.resolveActionEnergyCost(state, intent, baseEnergyCost, preActionState);
    return { ...res, alreadySpeedScaled: true };
  }
  return { state, energyCost: baseEnergyCost, alreadySpeedScaled: false };
}

/**
 * Evaluates whether an actor currently has sufficient intra-turn action resources in the active ruleset
 * to execute `intent`, returning a structured `{ allowed, headText?, reason? }` payload for pre-action gating.
 *
 * @param state Current immutable GameState.
 * @param intent Candidate Intent to evaluate.
 * @returns Structured `IntentAffordabilityEvaluation`.
 */
export function evaluateActorIntentAffordability(state: GameState, intent: Intent): IntentAffordabilityEvaluation {
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  if (ruleset.evaluateActorIntentAffordability) {
    return ruleset.evaluateActorIntentAffordability(state, intent);
  }
  if (ruleset.canActorPerformIntent) {
    return { allowed: ruleset.canActorPerformIntent(state, intent) };
  }
  return { allowed: true };
}

/**
 * Checks whether an actor currently has sufficient intra-turn action resources in the active ruleset
 * to execute `intent`. Defaults to `true` when the ruleset does not enforce intra-turn budgets.
 *
 * @param state Current immutable GameState.
 * @param intent Candidate Intent to evaluate.
 * @returns True if the actor can perform the intent.
 */
export function canActorPerformIntent(state: GameState, intent: Intent): boolean {
  return evaluateActorIntentAffordability(state, intent).allowed;
}

/**
 * Returns true if the actor has already expended any movement or action resources during their
 * active turn in the current ruleset. Defaults to `false` when not tracked by the ruleset.
 *
 * @param state Current immutable GameState.
 * @param entityId The acting entity ID.
 * @returns True if the actor has already acted this turn.
 */
export function hasActorActedThisTurn(state: GameState, entityId: EntityId): boolean {
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  if (ruleset.hasActorActedThisTurn) {
    return ruleset.hasActorActedThisTurn(state, entityId);
  }
  return false;
}

/**
 * Returns true if the actor is currently mid-way through an active multi-step movement pool
 * in the current ruleset (e.g. leftover walking feet from a started Move action).
 *
 * @param state Current immutable GameState.
 * @param entityId The acting entity ID.
 * @returns True if movement is currently in progress.
 */
export function hasActorMovementInProgress(state: GameState, entityId: EntityId): boolean {
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  if (ruleset.hasActorMovementInProgress) {
    return ruleset.hasActorMovementInProgress(state, entityId);
  }
  return false;
}
