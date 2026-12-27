import { CONSOLE_DAMAGE_TAG, DEFAULT_CONSOLE_ACTION_ENERGY } from '../constants/protocol_keys.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { tickControllerLinksAndOverlays } from '../core/ecs/ecs_lifecycle.ts';
import { processTier2LocalCadence, processTier3GlobalCadence } from '../core/simulation_cadence.ts';
import { resolveStateStabilization } from '../core/state_stabilizer.ts';
import { getRuleset } from '../rulesets/registry.ts';
import {
  ComponentType,
  type ActorComponent,
  type AIComponent,
  type DamageComponent,
  type TacticalDoctrineComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { UseAbilityIntent } from '../types/intents/combat.intents.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import type { DisplacementContext, IntentAffordabilityEvaluation } from '../types/ruleset.types.ts';
import { processActorBreathTick } from './breath.system.ts';
import { tickCorpseDecay } from './corpse.system.ts';
import { processCrossingsTick } from './crossing.system.ts';
import { processDyingAndStabilizationTick } from './death.system.ts';
import { drainDelayedDamageBufferAtTurnEnd, markDelayedBufferTurnStart } from './delayed_damage.system.ts';
import { tickDisguiseSuspicionDecay } from './disguise.system.ts';
import { evaluateActorAmbitions } from './ending/ambition.system.ts';
import { evaluateCampaignEndConditions } from './ending/end_condition.system.ts';
import { syncAnchoredFieldsForEntity } from './field.system.ts';
import { processNaturalHealingAndBleedTick } from './healing.system.ts';
import { createInteractionChain } from './interaction_provenance.system.ts';
import { processLedgerSystem } from './ledger.system.ts';
import { syncActorAuraAnchoredStatuses } from './status/status_aura_anchor.ts';
import { pruneExpiredRuntimeSpeciesCompatibilityRules } from './lifecycle/reproduction.system.ts';
import { processActorLightEmittersTick } from './light_emitter.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { tickAIAlertnessDecay } from './sound.system.ts';
import { resetTriggeredReactionsForNewRound } from './stance.system.ts';
import { processStatusEffectsTick, resolveActorConditionSemantics } from './status-effect.system.ts';
import { advanceTacticalDecksAtTurnEnd, ensureActorDecksInitialized } from './tactical_deck.system.ts';
import { processTraps } from './trigger.system.ts';
import { applyElapsedWorldHours } from './world_clock.system.ts';

/** Canonical ordering contract for Tier 1 Console turn-start lifecycle phases. */
export const TURN_WINDOW_START_PHASES = [
  'reset_actor_turn_window',
  'tick_statuses_and_vitality',
  'stabilize_state',
  'init_decks_and_delayed_buffer',
  'reset_reactions_and_cooldowns',
  'advance_world_cadence_if_player',
  'ruleset_on_actor_turn_start'
] as const;

/** Canonical ordering contract for Tier 1 Console turn-end lifecycle phases. */
export const TURN_WINDOW_END_PHASES = [
  'advance_tactical_decks',
  'drain_delayed_damage_buffer',
  'ruleset_on_actor_turn_end',
  'evaluate_player_end_conditions',
  'clear_actor_turn_window'
] as const;

/** Baseline Console energy cost table for standard intents when no ruleset override applies. */
const DEFAULT_CONSOLE_INTENT_ENERGY: Partial<Record<IntentType, number>> = {
  [IntentType.Move]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.MeleeAttack]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.Wait]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.Apply]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.PickUp]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.Drop]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.EquipItem]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.UnequipItem]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.UseAbility]: DEFAULT_CONSOLE_ACTION_ENERGY,
  [IntentType.Interact]: DEFAULT_CONSOLE_ACTION_ENERGY
};

/**
 * Universal Tier 1 Console Actor Turn-Start lifecycle window:
 * 1. Initializes Console per-turn tracking on `ActorComponent` (`actedThisTurn: false`, `movementInProgress: false`, `energySpentThisTurn: 0`).
 * 2. Ticks active status effects, natural healing/bleed wounds, dying stabilization, disguise suspicion decay, and breath/submersion counters on the actor.
 * 3. Runs state stabilization to drain any damage or death consequences.
 * 4. Initializes tactical decks & delayed-damage turn-start marker.
 * 5. Resets Tier 1 per-round triggered reaction quotas and ticks down AI cooldowns.
 * 6. Advances world clock & macro cadences when starting the Player's turn.
 * 7. Invokes ruleset-specific turn-start lifecycle hook (`onActorTurnStart`).
 *
 * @param state Current immutable GameState.
 * @param entityId The actor whose turn is starting.
 * @returns Updated GameState after turn-start processing.
 */
export function runActorTurnStart(state: GameState, entityId: EntityId): GameState {
  let nextState: GameState = { ...state, activeTurnEntityId: entityId };
  const actorComp = getComponent(nextState, entityId, ComponentType.Actor) as ActorComponent | undefined;
  if (actorComp) {
    nextState = addComponent(nextState, entityId, {
      ...actorComp,
      actedThisTurn: false,
      movementInProgress: false,
      energySpentThisTurn: 0
    });
  }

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

  // Reset Tier 1 per-round triggered reaction quotas (e.g. retaliation riders)
  const doctrine = getComponent(nextState, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (doctrine?.triggeredUsesThisRound && Object.keys(doctrine.triggeredUsesThisRound).length > 0) {
    nextState = addComponent(nextState, entityId, resetTriggeredReactionsForNewRound(doctrine));
  }

  // Tick AI cooldowns if present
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

  // If this is the Player's turn start, advance the world clock & macro cadences by 1 world turn (TB + RTwP)
  if (isPlayerEntity(nextState, entityId)) {
    nextState = tickControllerLinksAndOverlays(nextState);
    nextState = pruneExpiredRuntimeSpeciesCompatibilityRules(nextState);
    nextState = processCrossingsTick(nextState);
    nextState = tickCorpseDecay(nextState);
    nextState = processTier2LocalCadence(nextState, true);
    const prevGlobalTurn = nextState.globalTurn || 0;
    nextState = processTier3GlobalCadence(nextState, true);
    nextState = applyElapsedWorldHours(nextState, prevGlobalTurn, nextState.globalTurn || 0);
    nextState = processLedgerSystem(nextState, true);
  }

  // Delegate to active ruleset cartridge turn-start hook
  const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
  if (ruleset.onActorTurnStart) {
    nextState = ruleset.onActorTurnStart(nextState, entityId);
  }

  return nextState;
}

/**
 * Universal Tier 1 Console Actor Turn-End lifecycle window:
 * 1. Advances `random_draw_auto_refresh` Tactical Decks (`advanceTacticalDecksAtTurnEnd`).
 * 2. Drains `DelayedDamageBufferComponent.pendingDrainAmount` onto HP via `DamageComponent`
 *    tagged with `CONSOLE_DAMAGE_TAG.DelayedBufferDrain` and `InteractionChain` provenance,
 *    stabilizing damage/death through `resolveStateStabilization`.
 * 3. Invokes ruleset-specific turn-end lifecycle hook (`onActorTurnEnd`).
 * 4. Evaluates player personal ambitions and declarative campaign end conditions (`M213`).
 * 5. Clears `activeTurnEntityId` and Console turn-window tracking flags.
 *
 * @param state Current immutable GameState.
 * @param entityId The actor whose turn is ending.
 * @returns Updated GameState after turn-end processing.
 */
export function runActorTurnEnd(state: GameState, entityId: EntityId): GameState {
  let nextState = advanceTacticalDecksAtTurnEnd(state, entityId);

  // Console-owned canonical Delayed Damage Buffer turn-end drain
  const drainRes = drainDelayedDamageBufferAtTurnEnd(nextState, entityId);
  nextState = drainRes.state;
  if (drainRes.drainedAmount > 0) {
    const existingDmg = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
    const drainChain = createInteractionChain(entityId, [
      {
        kind: 'effect',
        effectId: CONSOLE_DAMAGE_TAG.DelayedBufferDrain,
        effectKind: 'status'
      }
    ]);
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Damage,
      instances: [
        ...(existingDmg?.instances ?? []),
        {
          amount: drainRes.drainedAmount,
          sourceEntityId: entityId,
          tags: [CONSOLE_DAMAGE_TAG.DelayedBufferDrain, 'delayed_drain', 'untyped'],
          interaction: drainChain
        }
      ]
    });
    const actorName = resolveEntityDisplayName(nextState, entityId, 'Actor');
    nextState = addMessage(
      nextState,
      `${actorName} takes ${drainRes.drainedAmount} delayed damage as the delayed damage buffer drains.`,
      MessageLogCategory.CombatHit
    );
    nextState = resolveStateStabilization(nextState);
  }

  const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
  if (ruleset.onActorTurnEnd) {
    nextState = ruleset.onActorTurnEnd(nextState, entityId);
  }
  if (isPlayerEntity(nextState, entityId)) {
    nextState = evaluateActorAmbitions(nextState, entityId);
    nextState = evaluateCampaignEndConditions(nextState);
  }

  const endingActor = getComponent(nextState, entityId, ComponentType.Actor) as ActorComponent | undefined;
  if (endingActor && (endingActor.actedThisTurn || endingActor.movementInProgress)) {
    nextState = addComponent(nextState, entityId, {
      ...endingActor,
      actedThisTurn: false,
      movementInProgress: false
    });
  }

  if (nextState.activeTurnEntityId === entityId) {
    const { activeTurnEntityId: _cleared, ...rest } = nextState;
    nextState = rest;
  }
  return nextState;
}

/**
 * Universal Tier 1 Console Actor Movement-Step lifecycle window:
 * 1. Marks Console `movementInProgress` on `ActorComponent` for non-forced voluntary movement.
 * 2. Synchronizes coordinates of all mobile emanation fields anchored to the mover (`syncAnchoredFieldsForEntity`).
 * 3. Triggers physical floor traps at the destination square (`processTraps`).
 * 4. Invokes ruleset-specific movement step lifecycle hook (`onActorMovementStep`).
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
  let nextState = state;
  if (displacementContext?.isForced !== true && displacementContext?.mode !== 'teleport') {
    const actorComp = getComponent(nextState, entityId, ComponentType.Actor) as ActorComponent | undefined;
    if (actorComp && !actorComp.movementInProgress) {
      nextState = addComponent(nextState, entityId, {
        ...actorComp,
        movementInProgress: true
      });
    }
  }

  // Immediately synchronize any anchored mobile fields
  nextState = syncAnchoredFieldsForEntity(nextState, entityId, toPos.x, toPos.y);

  // Immediately synchronize any aura-anchored status effects (instant exit drop / linger arming / re-entry cancel)
  nextState = syncActorAuraAnchoredStatuses(nextState, entityId);

  // Physical floor traps
  nextState = processTraps(nextState, entityId);

  // Ruleset-specific step hook (e.g. D&D 3.5e aura entry saves and terrain cost)
  const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
  if (ruleset.onActorMovementStep) {
    nextState = ruleset.onActorMovementStep(nextState, entityId, fromPos, toPos, displacementContext);
  }

  return nextState;
}

/**
 * Universal Tier 1 Console Action Energy Cost resolver:
 * Delegates to ruleset-specific action cost resolution if provided; otherwise applies
 * Console baseline energy costs (`DEFAULT_CONSOLE_INTENT_ENERGY` / `DEFAULT_CONSOLE_ACTION_ENERGY`)
 * and records Console turn-window expenditure on `ActorComponent`.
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
    let nextState = res.state;
    if (res.energyCost > 0) {
      const actor = getComponent(nextState, intent.entityId, ComponentType.Actor) as ActorComponent | undefined;
      if (actor) {
        nextState = addComponent(nextState, intent.entityId, {
          ...actor,
          actedThisTurn: true,
          energySpentThisTurn: (actor.energySpentThisTurn ?? 0) + res.energyCost
        });
      }
    }
    return { state: nextState, energyCost: res.energyCost, alreadySpeedScaled: true };
  }

  const effectiveCost =
    baseEnergyCost > 0
      ? baseEnergyCost
      : baseEnergyCost === 0
        ? 0
        : (DEFAULT_CONSOLE_INTENT_ENERGY[intent.type] ?? DEFAULT_CONSOLE_ACTION_ENERGY);

  let nextState = state;
  if (effectiveCost > 0) {
    const actor = getComponent(nextState, intent.entityId, ComponentType.Actor) as ActorComponent | undefined;
    if (actor) {
      nextState = addComponent(nextState, intent.entityId, {
        ...actor,
        actedThisTurn: true,
        movementInProgress: intent.type === IntentType.Move ? true : actor.movementInProgress === true,
        energySpentThisTurn: (actor.energySpentThisTurn ?? 0) + effectiveCost
      });
    }
  }
  return { state: nextState, energyCost: effectiveCost, alreadySpeedScaled: false };
}

/**
 * Evaluates whether an actor currently has sufficient intra-turn action resources in the active ruleset
 * to execute `intent`, returning a structured `{ allowed, headText?, reason? }` payload for pre-action gating.
 * Enforces Console condition flag semantics (`blocksActions` / `skipsTurn` / `blocksMovement`) uniformly
 * even when no ruleset cartridge override is registered.
 *
 * @param state Current immutable GameState.
 * @param intent Candidate Intent to evaluate.
 * @returns Structured `IntentAffordabilityEvaluation`.
 */
export function evaluateActorIntentAffordability(state: GameState, intent: Intent): IntentAffordabilityEvaluation {
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  if (ruleset.evaluateActorIntentAffordability) {
    const rulesetEval = ruleset.evaluateActorIntentAffordability(state, intent);
    if (!rulesetEval.allowed) return rulesetEval;
  } else if (ruleset.canActorPerformIntent) {
    if (!ruleset.canActorPerformIntent(state, intent)) {
      return { allowed: false };
    }
  }

  if (intent.type !== IntentType.Wait) {
    const semantics = resolveActorConditionSemantics(state, intent.entityId);
    if (semantics.skipsTurn || semantics.blocksActions) {
      return {
        allowed: false,
        headText: 'Incapacitated',
        reason: 'Active status conditions prevent taking actions.'
      };
    }
    if (intent.type === IntentType.Move && semantics.blocksMovement) {
      return {
        allowed: false,
        headText: 'Immobilized',
        reason: 'Active status conditions prevent movement.'
      };
    }
    const isAttackIntent =
      intent.type === IntentType.MeleeAttack ||
      intent.type === IntentType.FireAimed ||
      (intent.type === IntentType.UseAbility && isOffensiveUseAbilityIntent(state, intent));
    if (isAttackIntent && semantics.blocksAttacks) {
      return {
        allowed: false,
        headText: 'Attack Blocked',
        reason: 'Active status conditions prevent taking offensive actions.'
      };
    }
  }

  return { allowed: true };
}

/**
 * Returns true if a Console `UseAbility` intent resolves an offensive effect (damage, detrimental
 * status application, or hostile-targeted ability) that should be suppressed by `blocksAttacks`.
 *
 * @param state Current immutable GameState.
 * @param intent Candidate UseAbilityIntent.
 * @returns True if the ability effect is offensive.
 */
export function isOffensiveUseAbilityIntent(state: GameState, intent: UseAbilityIntent): boolean {
  const effectDef = state.campaign.effects[intent.effectId];
  if (!effectDef) return false;
  if (effectDef.type === 'damage' || effectDef.type === 'damage_nearest' || effectDef.type === 'damage_area') {
    return true;
  }
  if (effectDef.type === 'apply_status') {
    const statusDef = effectDef.statusId ? state.campaign.status[effectDef.statusId] : undefined;
    return statusDef?.detrimental !== false;
  }
  return effectDef.targetFilters?.factions?.includes('hostile') === true;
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
 * active turn in the current ruleset, falling back to Console `ActorComponent.actedThisTurn`.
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
  const actor = getComponent(state, entityId, ComponentType.Actor) as ActorComponent | undefined;
  return actor?.actedThisTurn === true;
}

/**
 * Returns true if the actor is currently mid-way through an active multi-step movement pool
 * in the current ruleset, falling back to Console `ActorComponent.movementInProgress`.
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
  const actor = getComponent(state, entityId, ComponentType.Actor) as ActorComponent | undefined;
  return actor?.movementInProgress === true;
}
