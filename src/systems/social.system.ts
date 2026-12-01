import {
  RelationshipAxisKey,
  SOCIAL_WILLINGNESS_BASELINE,
  SOCIAL_WILLINGNESS_FEAR_WEIGHT,
  SOCIAL_WILLINGNESS_LOYALTY_WEIGHT
} from '../constants/personality.constants.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { ApplyIntent } from '../types/intents/interaction.intents.ts';
import { getComponent } from '../core/ecs.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { ComponentType } from '../types/components.types.ts';
import type { MemoryComponent } from '../types/components.types.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import type { GameEvent } from '../types/events.types.ts';
import { executeSocialAction } from './social/social_action_executor.ts';
import { getDirectedSocialAxes } from './social/social_graph.system.ts';

/**
 * Intercepts social verbs ('intimidate', 'persuade', 'feint', and declarative `social_actions.json` verbs)
 * from `ApplyIntent`, delegating to `activeRuleset.resolveSkillVerb` for combat/tactical skill maneuvers
 * and routing interpersonal execution through the unified `executeSocialAction` SPOC (`Rule #23`).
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

  const res = executeSocialAction(state, playerId, npcId, intent.verb, {
    ...(intent.toolEntityId !== undefined ? { toolEntityId: intent.toolEntityId } : {})
  });

  return {
    state: res.state,
    success: res.outcome !== 'blocked',
    events: res.events
  };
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
