/**
 * @file Core interaction verb descriptors (`throw`, `zap`, `trade`, `social`, `command`, `talk`, `attack`, `shove`, `companion_orders`) (`M254f.1`).
 */

import { getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type StructuralComponent
} from '../../types/components.types.ts';
import { UIMode, type EntityId, type GameState } from '../../types/game-state.types.ts';
import { IntentType } from '../../types/intents/intent.enum.ts';
import { isHostile, provokeActorHostility } from '../../utils/faction.ts';
import { processMeleeAttackIntent } from '../combat.system.ts';
import {
  COMPANION_ORDERS_DIALOGUE_ID,
  getValidCompanionVerbsForTarget,
  isPlayerControlledCompanion,
  processCompanionVerbIntent
} from '../companion_commands.system.ts';
import { canActorEnterProceduralDialogue, startDialogue } from '../dialogue.system.ts';
import { reportActorActionBlocked } from '../feedback.system.ts';
import { processInteractIntent } from '../intent.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { displaceEntityStep, isEntityImmovable } from '../movement_displacement.ts';
import { processProjectileThrow } from '../projectile.system.ts';
import { executeBuyItem, executeSellItem, executeTradeSocialAction } from '../shop.system.ts';
import { processSocialIntent } from '../social.system.ts';
import { getSocialActionDefinition } from '../social/social_action_executor.ts';
import { processWandZap } from '../zap.system.ts';
import {
  buildApplyResolvedEvent,
  resolveTargetEntityAtTile,
  type VerbHandlerDescriptor
} from './verb_handler.types.ts';

const TRADE_SOCIAL_VERBS = new Set<string>(['buy', 'sell', 'barter', 'appraise', 'haggle']);
const CLASSIC_SOCIAL_VERBS = new Set<string>(['intimidate', 'persuade', 'feint']);

function canTalkToTargetEntity(state: GameState, sourceId: EntityId, targetId: EntityId): boolean {
  return (
    getComponent(state, targetId, ComponentType.Dialogue) !== undefined ||
    isPlayerControlledCompanion(state, sourceId, targetId) ||
    canActorEnterProceduralDialogue(state, sourceId, targetId)
  );
}

function canAttackTargetEntity(state: GameState, targetId: EntityId): boolean {
  const f = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  const s = getComponent(state, targetId, ComponentType.Structural) as StructuralComponent | undefined;
  return (f !== undefined && f.hp > 0) || (s !== undefined && s.ruined !== true);
}

function canShoveTargetEntity(state: GameState, targetId: EntityId): boolean {
  const f = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  return getComponent(state, targetId, ComponentType.Actor) !== undefined || (f !== undefined && f.hp > 0);
}

/** Ordered descriptors for core interaction, combat, trade, social, and companion verbs. */
export const INTERACTION_VERB_HANDLERS: ReadonlyArray<VerbHandlerDescriptor> = [
  {
    id: 'throw',
    verbs: ['throw'],
    requiresReach: false,
    matches: (_state, intent) => intent.verb === 'throw' && intent.toolEntityId !== undefined,
    collectValidVerbs: ({ state, toolEntityId }) => {
      if (toolEntityId === undefined) return [];
      const itemComp = getComponent(state, toolEntityId, ComponentType.Item) as ItemComponent | undefined;
      return itemComp && state.campaign.items[itemComp.itemId]?.throwable ? ['throw'] : [];
    },
    execute: (state, intent) => processProjectileThrow(state, intent)
  },
  {
    id: 'zap',
    verbs: ['zap'],
    requiresReach: false,
    matches: (_state, intent) => intent.verb === 'zap' && intent.toolEntityId !== undefined,
    collectValidVerbs: ({ state, toolEntityId }) => {
      if (toolEntityId === undefined) return [];
      const itemComp = getComponent(state, toolEntityId, ComponentType.Item) as ItemComponent | undefined;
      return itemComp && state.campaign.items[itemComp.itemId]?.zappable ? ['zap'] : [];
    },
    execute: (state, intent) => processWandZap(state, intent)
  },
  {
    id: 'trade',
    verbs: ['buy', 'sell', 'barter', 'appraise', 'haggle'],
    requiresReach: false,
    matches: (state, intent) => {
      if (intent.target.type !== 'entity') return false;
      if (TRADE_SOCIAL_VERBS.has(intent.verb)) {
        if (intent.verb === 'buy' || intent.verb === 'sell' || intent.verb === 'barter') {
          return intent.toolEntityId !== undefined;
        }
        return true;
      }
      return state.uiMode === UIMode.Trade && (intent.verb === 'persuade' || intent.verb === 'intimidate');
    },
    collectValidVerbs: () => [],
    execute: (state, intent) => {
      if (intent.target.type !== 'entity') return null;
      if (intent.verb === 'buy' && intent.toolEntityId !== undefined) {
        return executeBuyItem(state, intent.entityId, intent.target.entityId, intent.toolEntityId);
      }
      if ((intent.verb === 'sell' || intent.verb === 'barter') && intent.toolEntityId !== undefined) {
        return executeSellItem(state, intent.entityId, intent.target.entityId, intent.toolEntityId);
      }
      if (intent.verb === 'appraise') {
        return executeTradeSocialAction(state, intent.entityId, intent.target.entityId, 'appraise');
      }
      if (intent.verb === 'haggle') {
        return executeTradeSocialAction(state, intent.entityId, intent.target.entityId, 'bluff');
      }
      if (state.uiMode === UIMode.Trade && (intent.verb === 'persuade' || intent.verb === 'intimidate')) {
        return executeTradeSocialAction(
          state,
          intent.entityId,
          intent.target.entityId,
          intent.verb === 'persuade' ? 'diplomacy' : 'intimidate'
        );
      }
      return null;
    }
  },
  {
    id: 'social',
    requiresReach: false,
    matches: (state, intent) =>
      CLASSIC_SOCIAL_VERBS.has(intent.verb) || getSocialActionDefinition(state.campaign, intent.verb) !== undefined,
    collectValidVerbs: () => [],
    execute: (state, intent) => processSocialIntent(state, intent)
  },
  {
    id: 'command',
    verbs: ['command'],
    requiresReach: false,
    matches: (_state, intent) => intent.verb === 'command',
    collectValidVerbs: () => [],
    execute: (state, intent) => {
      if (
        intent.target.type === 'entity' &&
        isPlayerControlledCompanion(state, intent.entityId, intent.target.entityId)
      ) {
        return startDialogue(state, intent.target.entityId, COMPANION_ORDERS_DIALOGUE_ID);
      }
      return {
        state: reportActorActionBlocked(state, intent.entityId, {
          headText: 'Invalid Target',
          logMessage: 'You can only command your own companions.'
        }),
        success: false
      };
    }
  },
  {
    id: 'talk',
    verbs: ['talk'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'talk',
    collectValidVerbs: ({ state, sourceEntityId, target }) => {
      const targetEntityId = resolveTargetEntityAtTile(state, sourceEntityId, target, (id) =>
        canTalkToTargetEntity(state, sourceEntityId, id)
      );
      if (targetEntityId === undefined || targetEntityId === sourceEntityId) return [];
      if (!canTalkToTargetEntity(state, sourceEntityId, targetEntityId)) return [];
      return !isHostile(state, targetEntityId, sourceEntityId) ? ['talk'] : [];
    },
    execute: (state, intent) => {
      const targetEntityId = resolveTargetEntityAtTile(state, intent.entityId, intent.target, (id) =>
        canTalkToTargetEntity(state, intent.entityId, id)
      );
      if (targetEntityId === undefined) {
        return {
          state: reportActorActionBlocked(state, intent.entityId, {
            headText: 'No Target',
            logMessage: 'There is no one there to talk to.'
          }),
          success: false
        };
      }
      return processInteractIntent(state, {
        type: IntentType.Interact,
        entityId: intent.entityId,
        targetId: targetEntityId
      });
    }
  },
  {
    id: 'attack',
    verbs: ['attack'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'attack',
    collectValidVerbs: ({ state, sourceEntityId, target }) => {
      const targetEntityId = resolveTargetEntityAtTile(state, sourceEntityId, target, (id) =>
        canAttackTargetEntity(state, id)
      );
      if (targetEntityId === undefined || targetEntityId === sourceEntityId) return [];
      return canAttackTargetEntity(state, targetEntityId) ? ['attack'] : [];
    },
    execute: (state, intent) => {
      const targetEntityId = resolveTargetEntityAtTile(state, intent.entityId, intent.target, (id) =>
        canAttackTargetEntity(state, id)
      );
      if (targetEntityId === undefined || targetEntityId === intent.entityId) {
        return {
          state: reportActorActionBlocked(state, intent.entityId, {
            headText: 'No Target',
            logMessage: 'There is nothing there to attack.'
          }),
          success: false
        };
      }
      const targetFighter = getComponent(state, targetEntityId, ComponentType.Fighter) as FighterComponent | undefined;
      const nextState =
        targetFighter !== undefined && targetFighter.hp > 0
          ? provokeActorHostility(state, targetEntityId, intent.entityId)
          : state;
      const attackRes = processMeleeAttackIntent(nextState, {
        type: IntentType.MeleeAttack,
        entityId: intent.entityId,
        defenderId: targetEntityId
      });
      return attackRes.success ? { ...attackRes, events: [buildApplyResolvedEvent(intent)] } : attackRes;
    }
  },
  {
    id: 'shove',
    verbs: ['shove'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'shove',
    collectValidVerbs: ({ state, sourceEntityId, target }) => {
      const targetEntityId = resolveTargetEntityAtTile(state, sourceEntityId, target, (id) =>
        canShoveTargetEntity(state, id)
      );
      if (targetEntityId === undefined || targetEntityId === sourceEntityId) return [];
      return canShoveTargetEntity(state, targetEntityId) ? ['shove'] : [];
    },
    execute: (state, intent) => {
      const actorPos = getComponent(state, intent.entityId, ComponentType.Position) as PositionComponent | undefined;
      const targetEntityId = resolveTargetEntityAtTile(state, intent.entityId, intent.target, (id) =>
        canShoveTargetEntity(state, id)
      );
      if (targetEntityId === undefined || targetEntityId === intent.entityId) {
        return {
          state: reportActorActionBlocked(state, intent.entityId, {
            headText: 'No Target',
            logMessage: 'There is no one there to shove.'
          }),
          success: false
        };
      }

      const targetName = resolveEntityDisplayName(state, targetEntityId, 'them');
      if (isEntityImmovable(state, targetEntityId)) {
        return {
          state: reportActorActionBlocked(state, intent.entityId, {
            headText: 'Immovable',
            logMessage: `${targetName} is immovable and refuses to budge!`,
            logCategory: MessageLogCategory.CombatMiss
          }),
          success: false
        };
      }

      const targetWasHostile =
        isHostile(state, targetEntityId, intent.entityId) || isHostile(state, intent.entityId, targetEntityId);

      const activeRulesetForShove = getActiveRuleset(state);
      if (targetWasHostile && activeRulesetForShove.resolveShove) {
        const shoveRes = activeRulesetForShove.resolveShove(state, intent.entityId, targetEntityId);
        return shoveRes.success
          ? { state: shoveRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
          : { state: shoveRes.state, success: false };
      }

      const targetPos = getComponent(state, targetEntityId, ComponentType.Position) as PositionComponent | undefined;
      if (!actorPos || !targetPos) {
        return { state, success: false };
      }
      const dx = Math.sign(targetPos.x - actorPos.x);
      const dy = Math.sign(targetPos.y - actorPos.y);
      if (dx === 0 && dy === 0) {
        return {
          state: reportActorActionBlocked(state, intent.entityId, {
            headText: 'Cannot Shove',
            logMessage: `You cannot get leverage to shove ${targetName}.`
          }),
          success: false
        };
      }

      const dispRes = displaceEntityStep({
        state,
        entityId: targetEntityId,
        targetX: targetPos.x + dx,
        targetY: targetPos.y + dy,
        targetZ: targetPos.z ?? 0,
        context: {
          mode: 'forced_push',
          isForced: true,
          provokesAoO: false,
          sourceEntityId: intent.entityId
        }
      });
      let nextState = dispRes.state;
      const msg = targetWasHostile
        ? dispRes.moved
          ? `You shove ${targetName} back!`
          : `${targetName} cannot be pushed back further.`
        : dispRes.moved
          ? `You shove ${targetName} aside.`
          : `${targetName} has nowhere to step aside.`;
      const logCategory = targetWasHostile
        ? dispRes.moved
          ? MessageLogCategory.CombatHit
          : MessageLogCategory.CombatMiss
        : MessageLogCategory.System;
      nextState = addMessage(nextState, msg, logCategory);
      return {
        state: nextState,
        success: dispRes.moved,
        ...(dispRes.moved ? { events: [buildApplyResolvedEvent(intent)] } : {})
      };
    }
  },
  {
    id: 'companion_orders',
    requiresReach: false,
    matches: () => true,
    collectValidVerbs: ({ state, sourceEntityId, target }) =>
      getValidCompanionVerbsForTarget(state, sourceEntityId, target),
    execute: (state, intent) => processCompanionVerbIntent(state, intent)
  }
];
