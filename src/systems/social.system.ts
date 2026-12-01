import {
  DEFAULT_FACET_NEUTRAL,
  FacetBindingKey,
  PsychologyVerb,
  RelationshipAxisKey,
  SOCIAL_AXIS_POWER_WEIGHT,
  SOCIAL_CONTEST_BASE_POWER,
  SOCIAL_WILLINGNESS_BASELINE,
  SOCIAL_WILLINGNESS_FEAR_WEIGHT,
  SOCIAL_WILLINGNESS_LOYALTY_WEIGHT
} from '../constants/personality.constants.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { ApplyIntent } from '../types/intents/interaction.intents.ts';
import { getComponent, addComponent } from '../core/ecs.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { ComponentType } from '../types/components.types.ts';
import type { MemoryComponent, TraitsComponent } from '../types/components.types.ts';
import { getEffectiveStandingBetween } from '../utils/faction.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { applyConsequence } from './trigger.system.ts';
import { GameEventType, type ApplyResolvedEvent, type GameEvent } from '../types/events.types.ts';
import { rng } from '../core/rng.ts';
import { clampSessionMarkup } from '../utils/trade.ts';
import { resolveBoundFacetValue, resolveSocialTraitBonus } from '../utils/psychology_facets.ts';
import { getDirectedSocialAxes } from './social/social_graph.system.ts';

const SOCIAL_RNG_ROLL_RANGE = 20;
const SOCIAL_FAVORABLE_MARKUP_DELTA = -0.2;
const SOCIAL_UNFAVORABLE_MARKUP_DELTA = 0.2;

/**
 * Intercepts 'intimidate', 'persuade', and 'feint' verbs from ApplyIntent
 * to resolve either a ruleset-specific skill check or a personality-weighted social contest.
 */
export function processSocialIntent(
  state: GameState,
  intent: ApplyIntent
): { state: GameState; success: boolean; events?: readonly GameEvent[] } {
  if (intent.target.type !== 'entity') {
    return {
      state: addMessage(state, 'You can only do that to a creature.', MessageLogCategory.System),
      success: false
    };
  }

  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.resolveSkillVerb) {
    const rulesetOutcome = activeRuleset.resolveSkillVerb(state, intent);
    if (rulesetOutcome !== null) {
      return rulesetOutcome;
    }
  }

  const npcId = intent.target.entityId;
  const playerId = intent.entityId;

  const npcMemory = getComponent(state, npcId, ComponentType.Memory) as MemoryComponent | undefined;
  if (!npcMemory) {
    return {
      state: addMessage(state, 'They ignore you.', MessageLogCategory.System),
      success: false
    };
  }

  const playerTraits = getComponent(state, playerId, ComponentType.Traits) as TraitsComponent | undefined;

  // Calculate player "power" in the contest
  let playerPower = SOCIAL_CONTEST_BASE_POWER;
  playerPower += getEffectiveStandingBetween(state, npcId, playerId);
  playerPower += resolveSocialTraitBonus(playerTraits?.traits, state.campaign.rules.psychology, intent.verb);

  // Apply directed pairwise relationship axes from SocialGraphComponent
  const axes = getDirectedSocialAxes(state, npcId, playerId);
  if (intent.verb === PsychologyVerb.Intimidate) {
    const fear = axes[RelationshipAxisKey.Fear] ?? 0;
    if (fear > 0) playerPower += fear * SOCIAL_AXIS_POWER_WEIGHT;
  } else if (intent.verb === PsychologyVerb.Persuade) {
    const respect = axes[RelationshipAxisKey.Respect] ?? 0;
    if (respect > 0) playerPower += respect * SOCIAL_AXIS_POWER_WEIGHT;
  }

  // Calculate NPC resistance via canonical SPOC facet bindings
  const facets = npcMemory.facets;
  let npcResistance = DEFAULT_FACET_NEUTRAL;
  if (intent.verb === PsychologyVerb.Intimidate) {
    npcResistance = resolveBoundFacetValue(facets, state.campaign.rules.psychology, FacetBindingKey.IntimidationResist);
  } else if (intent.verb === PsychologyVerb.Persuade) {
    npcResistance = resolveBoundFacetValue(facets, state.campaign.rules.psychology, FacetBindingKey.PersuasionResist);
  }

  // Add RNG variance (0-20)
  const roll = rng.getUniform() * SOCIAL_RNG_ROLL_RANGE;

  const success = playerPower + roll >= npcResistance;

  let nextState = state;
  let message = '';

  const currentMod = npcMemory.sessionMarkupModifier ?? 0;
  const newMemory = { ...npcMemory };

  if (success) {
    message =
      intent.verb === PsychologyVerb.Intimidate
        ? 'You successfully intimidate them. Prices drop for now.'
        : 'You successfully persuade them. Prices drop for now.';

    newMemory.sessionMarkupModifier = clampSessionMarkup(
      Math.min(currentMod, currentMod + SOCIAL_FAVORABLE_MARKUP_DELTA)
    );
  } else {
    message =
      intent.verb === PsychologyVerb.Intimidate
        ? 'They are not intimidated by you. Prices rise!'
        : 'They are not persuaded by you. Prices rise!';

    newMemory.sessionMarkupModifier = clampSessionMarkup(
      Math.max(currentMod, currentMod + SOCIAL_UNFAVORABLE_MARKUP_DELTA)
    );
  }

  nextState = addComponent(nextState, npcId, newMemory);
  nextState = addMessage(nextState, message, MessageLogCategory.System);

  // Emit record_interaction
  const dummyEvent: ApplyResolvedEvent = {
    type: GameEventType.ApplyResolved,
    entityId: playerId,
    verb: intent.verb,
    target: intent.target,
    toolEntityId: intent.toolEntityId
  };

  nextState = applyConsequence(nextState, dummyEvent as unknown as GameEvent, {
    type: 'record_interaction',
    interactionType: intent.verb as PsychologyVerb.Intimidate | PsychologyVerb.Persuade,
    _npcEntityId: npcId,
    _playerEntityId: playerId,
    entityId: playerId
  });

  return { state: nextState, success: true, events: [dummyEvent as unknown as GameEvent] };
}

/**
 * Calculates the willingness of an NPC to share rumors/secrets with a specific target actor.
 * Under pressure/intimidation or out of loyalty, they share more. Resentment stops them.
 *
 * @param state Current readonly GameState.
 * @param npcId NPC actor EntityId.
 * @param targetId Optional target actor EntityId (defaults to the active player).
 * @returns A score representing the willingness to share.
 */
export function getWillingnessToShare(state: Readonly<GameState>, npcId: EntityId, targetId?: EntityId): number {
  const npcMemory = getComponent(state, npcId, ComponentType.Memory) as MemoryComponent | undefined;
  if (!npcMemory) return 0;
  let score = SOCIAL_WILLINGNESS_BASELINE;

  const resolvedTargetId =
    targetId ?? state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined);
  if (resolvedTargetId !== undefined) {
    const axes = getDirectedSocialAxes(state, npcId, resolvedTargetId);
    const loyalty = axes[RelationshipAxisKey.Loyalty] ?? 0;
    const fear = axes[RelationshipAxisKey.Fear] ?? 0;
    const resentment = axes[RelationshipAxisKey.Resentment] ?? 0;

    score += loyalty * SOCIAL_WILLINGNESS_LOYALTY_WEIGHT;
    score += fear * SOCIAL_WILLINGNESS_FEAR_WEIGHT;
    score -= resentment;
  }
  return score;
}
