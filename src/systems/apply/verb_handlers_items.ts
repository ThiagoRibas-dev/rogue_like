/**
 * @file Disguise, ruleset-skill, data-driven reaction, light-emitter, consumable, and organic scavenging verb descriptors (`M254f.1`).
 */

import { CanonicalNeedKey } from '../../constants/personality.constants.ts';
import { CONSOLE_TRAIT_TAG } from '../../constants/protocol_keys.constants.ts';
import type { Verb } from '../../constants/verbs.constants.ts';
import { getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import { ComponentType, type ItemComponent, type TagsComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { applyDisguiseFromTool, isDisguiseToolItem } from '../disguise.system.ts';
import { activateConsumableItem } from '../effects.system.ts';
import { collectConsoleActorSemanticTags } from '../environment_tags.ts';
import { reportActorActionBlocked } from '../feedback.system.ts';
import { consumeItemChargeOrRemove } from '../inventory/item_charges.ts';
import { canIgniteLightEmitterItem, igniteLightEmitter, refuelLightEmitter } from '../light_emitter.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { satisfyActorNeed } from '../psychology/needs.system.ts';
import { getValidReactionsForTarget, processReactions } from '../reaction.system.ts';
import {
  buildApplyResolvedEvent,
  emitInteractQuestEventIfApplicable,
  type VerbHandlerDescriptor
} from './verb_handler.types.ts';

const ORGANIC_EDIBLE_TAGS: ReadonlyArray<string> = ['organic', 'food', 'corpse', 'carrion', 'spoiled'];
const ORGANIC_SCAVENGE_NOURISHMENT_GAIN = 25;
const DIP_REFUEL_TAGS: ReadonlyArray<string> = ['liquid', 'poison', 'flammable_oil', 'fuel'];

/**
 * Evaluates whether `actorId` can eat `targetEntityId` via organic-scavenging traits
 * (`trait:eat_any_organic_matter`) even when the item lacks `consumable` metadata (`Gap 8`).
 */
export function evaluateActorItemEdibility(
  state: Readonly<GameState>,
  actorId: EntityId,
  targetEntityId: EntityId
): boolean {
  const consoleTags = collectConsoleActorSemanticTags(state, actorId);
  const rulesetTags = getActiveRuleset(state as GameState).projectActorSemanticTags?.(state, actorId) ?? [];
  const hasTrait =
    consoleTags.includes(CONSOLE_TRAIT_TAG.EatAnyOrganicMatter) ||
    rulesetTags.includes(CONSOLE_TRAIT_TAG.EatAnyOrganicMatter);
  if (!hasTrait) return false;

  if (getComponent(state, targetEntityId, ComponentType.Corpse) !== undefined) {
    return true;
  }
  const targetTags = getComponent(state, targetEntityId, ComponentType.Tags) as TagsComponent | undefined;
  if (targetTags?.tags.some((t) => ORGANIC_EDIBLE_TAGS.includes(t))) {
    return true;
  }
  const itemComp = getComponent(state, targetEntityId, ComponentType.Item) as ItemComponent | undefined;
  const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
  return itemDef?.tags?.some((t) => ORGANIC_EDIBLE_TAGS.includes(t)) ?? false;
}

function hasDipRefuelTags(tags: ReadonlyArray<string>): boolean {
  return tags.some((t) => DIP_REFUEL_TAGS.includes(t)) || (tags.includes('holy') && tags.includes('splash_weapon'));
}

/** Ordered descriptors for disguise, ruleset-skill, data-driven reactions, light emitters, and consumables. */
export const ITEM_AND_REACTION_VERB_HANDLERS: ReadonlyArray<VerbHandlerDescriptor> = [
  {
    id: 'disguise_apply',
    verbs: ['apply'],
    requiresReach: true,
    matches: (state, intent) => {
      if (intent.verb !== 'apply') return false;
      const candidateToolId =
        intent.toolEntityId !== undefined
          ? intent.toolEntityId
          : intent.target.type === 'item'
            ? intent.target.itemEntityId
            : undefined;
      return candidateToolId !== undefined && isDisguiseToolItem(state, candidateToolId);
    },
    collectValidVerbs: ({ state, target, toolEntityId }) => {
      const candidateToolId =
        toolEntityId !== undefined ? toolEntityId : target.type === 'item' ? target.itemEntityId : undefined;
      return candidateToolId !== undefined && isDisguiseToolItem(state, candidateToolId) ? ['apply'] : [];
    },
    execute: (state, intent) => {
      const candidateToolId =
        intent.toolEntityId !== undefined
          ? intent.toolEntityId
          : intent.target.type === 'item'
            ? intent.target.itemEntityId
            : undefined;
      if (candidateToolId === undefined) return null;
      const disguiseRes = applyDisguiseFromTool(state, intent.entityId, intent.target, candidateToolId);
      return disguiseRes.success
        ? { state: disguiseRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
        : { state: disguiseRes.state, success: false };
    }
  },
  {
    id: 'ruleset_skill',
    requiresReach: false,
    matches: (state) => getActiveRuleset(state).resolveSkillVerb !== undefined,
    collectValidVerbs: ({ state, sourceEntityId, target }) =>
      getActiveRuleset(state).getValidRulesetVerbsForTarget?.(state, sourceEntityId, target) ?? [],
    execute: (state, intent) => {
      const rulesetOutcome = getActiveRuleset(state).resolveSkillVerb?.(state, intent) ?? null;
      if (rulesetOutcome === null) return null;
      const nextState = rulesetOutcome.success
        ? emitInteractQuestEventIfApplicable(rulesetOutcome.state, intent)
        : rulesetOutcome.state;
      return { ...rulesetOutcome, state: nextState };
    }
  },
  {
    id: 'reactions',
    requiresReach: false,
    matches: () => true,
    collectValidVerbs: ({ state, sourceEntityId, target, toolEntityId }) => {
      const candidateVerbs = new Set<Verb>();
      for (const reaction of Object.values(state.campaign.reactions)) {
        candidateVerbs.add(reaction.verb);
      }
      const out: Verb[] = [];
      for (const verb of candidateVerbs) {
        if (getValidReactionsForTarget(state, verb, sourceEntityId, target, toolEntityId).length > 0) {
          out.push(verb);
        }
      }
      return out;
    },
    execute: (state, intent) => {
      const result = processReactions(state, intent.verb, intent.entityId, intent.target, intent.toolEntityId);
      if (result.blocked) return { state: result.state, success: false };
      if (!result.success) return null;
      return {
        state: emitInteractQuestEventIfApplicable(result.state, intent),
        success: true,
        events: [buildApplyResolvedEvent(intent)]
      };
    }
  },
  {
    id: 'ignite_fallback',
    verbs: ['ignite'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'ignite',
    collectValidVerbs: ({ state, sourceEntityId, target, toolEntityId }) => {
      const targetItemEntityId =
        target.type === 'item' ? target.itemEntityId : target.type === 'entity' ? target.entityId : undefined;
      return targetItemEntityId !== undefined &&
        canIgniteLightEmitterItem(state, sourceEntityId, targetItemEntityId, toolEntityId)
        ? ['ignite']
        : [];
    },
    execute: (state, intent) => {
      const targetItemId =
        intent.target.type === 'item'
          ? intent.target.itemEntityId
          : intent.target.type === 'entity'
            ? intent.target.entityId
            : undefined;
      if (targetItemId === undefined) return null;
      const igniteRes = igniteLightEmitter(state, intent.entityId, targetItemId, intent.toolEntityId);
      return igniteRes.success
        ? { state: igniteRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
        : { state: igniteRes.state, success: false };
    }
  },
  {
    id: 'dip_refuel_fallback',
    verbs: ['dip'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'dip' && intent.toolEntityId !== undefined,
    collectValidVerbs: ({ state, toolEntityId }) => {
      if (toolEntityId === undefined) return [];
      const itemComp = getComponent(state, toolEntityId, ComponentType.Item) as ItemComponent | undefined;
      const tags = itemComp ? (state.campaign.items[itemComp.itemId]?.tags ?? []) : [];
      return hasDipRefuelTags(tags) ? ['dip'] : [];
    },
    execute: (state, intent) => {
      if (intent.toolEntityId === undefined) return null;
      const targetItemEntityId =
        intent.target.type === 'item'
          ? intent.target.itemEntityId
          : intent.target.type === 'entity'
            ? intent.target.entityId
            : undefined;
      if (targetItemEntityId === undefined) return null;
      const refuelRes = refuelLightEmitter(state, intent.entityId, targetItemEntityId, intent.toolEntityId);
      return refuelRes.success
        ? { state: refuelRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
        : { state: refuelRes.state, success: false };
    }
  },
  {
    id: 'consumable',
    verbs: ['apply', 'drink', 'eat'],
    requiresReach: true,
    matches: (state, intent) => {
      if (intent.verb !== 'apply' && intent.verb !== 'drink' && intent.verb !== 'eat') return false;
      const consumableEntityId = intent.target.type === 'item' ? intent.target.itemEntityId : intent.toolEntityId;
      if (consumableEntityId === undefined) return false;
      const itemComp = getComponent(state, consumableEntityId, ComponentType.Item) as ItemComponent | undefined;
      return itemComp !== undefined && state.campaign.items[itemComp.itemId]?.consumable !== undefined;
    },
    collectValidVerbs: ({ state, target, toolEntityId }) => {
      const consumableEntityId = target.type === 'item' ? target.itemEntityId : toolEntityId;
      if (consumableEntityId === undefined) return [];
      const itemComp = getComponent(state, consumableEntityId, ComponentType.Item) as ItemComponent | undefined;
      const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
      if (!itemDef?.consumable) return [];
      const verbs: Verb[] = ['apply', 'drink'];
      if (itemDef.tags?.includes('food') || itemDef.tags?.includes('edible')) {
        verbs.push('eat');
      }
      return verbs;
    },
    execute: (state, intent) => {
      const consumableEntityId = intent.target.type === 'item' ? intent.target.itemEntityId : intent.toolEntityId;
      if (consumableEntityId === undefined) return null;
      const itemComp = getComponent(state, consumableEntityId, ComponentType.Item) as ItemComponent | undefined;
      const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
      if (!itemComp || !itemDef?.consumable) return null;

      const targetActorId = intent.target.type === 'entity' ? intent.target.entityId : intent.entityId;
      const itemName = resolveEntityDisplayName(state, consumableEntityId, itemDef.name);
      const activation = activateConsumableItem(state, {
        userId: intent.entityId,
        targetActorId,
        itemEntityId: consumableEntityId,
        verb: intent.verb === 'eat' ? 'eat' : intent.verb === 'drink' ? 'drink' : 'apply',
        consumeCharges: true,
        identifyPolicy: 'player_only',
        logMessageMode: 'apply'
      });

      if (!activation.success) {
        const reason = activation.reason ?? `The ${itemName} cannot be activated right now.`;
        const blockedState = isPlayerEntity(activation.state, intent.entityId)
          ? reportActorActionBlocked(activation.state, intent.entityId, {
              headText: 'Cannot Activate',
              logMessage: reason,
              logCategory: MessageLogCategory.System
            })
          : addMessage(activation.state, reason, MessageLogCategory.System);
        return { state: blockedState, success: false };
      }

      return { state: activation.state, success: true, events: [buildApplyResolvedEvent(intent)] };
    }
  },
  {
    id: 'organic_scavenge',
    verbs: ['eat'],
    requiresReach: true,
    matches: (state, intent) => {
      if (intent.verb !== 'eat') return false;
      const organicTargetId =
        intent.target.type === 'item'
          ? intent.target.itemEntityId
          : (intent.toolEntityId ?? (intent.target.type === 'entity' ? intent.target.entityId : undefined));
      return organicTargetId !== undefined && evaluateActorItemEdibility(state, intent.entityId, organicTargetId);
    },
    collectValidVerbs: ({ state, sourceEntityId, target, toolEntityId }) => {
      const candidateId =
        target.type === 'item'
          ? target.itemEntityId
          : (toolEntityId ?? (target.type === 'entity' ? target.entityId : undefined));
      return candidateId !== undefined && evaluateActorItemEdibility(state, sourceEntityId, candidateId) ? ['eat'] : [];
    },
    execute: (state, intent) => {
      const organicTargetId =
        intent.target.type === 'item'
          ? intent.target.itemEntityId
          : (intent.toolEntityId ?? (intent.target.type === 'entity' ? intent.target.entityId : undefined));
      if (organicTargetId === undefined) return null;

      const targetItem = getComponent(state, organicTargetId, ComponentType.Item) as ItemComponent | undefined;
      const targetItemDef = targetItem ? state.campaign.items[targetItem.itemId] : undefined;
      const targetDisplay = resolveEntityDisplayName(state, organicTargetId, targetItemDef?.name ?? 'organic matter');
      let nextState = satisfyActorNeed(
        state,
        intent.entityId,
        CanonicalNeedKey.Nourishment,
        ORGANIC_SCAVENGE_NOURISHMENT_GAIN
      );
      if (isPlayerEntity(nextState, intent.entityId)) {
        nextState = addMessage(nextState, `You devour the ${targetDisplay}.`, MessageLogCategory.System);
      }
      nextState =
        getActiveRuleset(nextState).onItemConsumed?.(nextState, {
          consumerId: intent.entityId,
          targetId: intent.entityId,
          itemEntityId: organicTargetId,
          verb: 'eat'
        }) ?? nextState;

      nextState = consumeItemChargeOrRemove(nextState, intent.entityId, organicTargetId).state;
      return { state: nextState, success: true, events: [buildApplyResolvedEvent(intent)] };
    }
  }
];
