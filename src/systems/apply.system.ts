import type { ApplyFailedEvent, ApplyResolvedEvent, GameEvent } from '../types/events.types.ts';
import { GameEventType } from '../types/events.types.ts';
import { UIMode, type GameState } from '../types/game-state.types.ts';
import type { ApplyIntent } from '../types/intents/interaction.intents.ts';
import { reportActorActionBlocked } from './feedback.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { processProjectileThrow } from './projectile.system.ts';
import { processMeleeAttackIntent } from './combat.system.ts';
import { processWandZap } from './zap.system.ts';
import { executeBuyItem, executeSellItem, executeTradeSocialAction } from './shop.system.ts';
import { processSocialIntent } from './social.system.ts';
import { processReactions, getValidReactionsForTarget } from './reaction.system.ts';
import { sortVerbsForDisplay, VERBS, type Verb } from '../constants/verbs.constants.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type ReligionComponent,
  type StructuralComponent,
  type TagsComponent,
  type TemplateComponent
} from '../types/components.types.ts';
import { addComponent, getComponent, removeEntity, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { isTileKeyInFov } from '../map/map_accessor.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { REACH_PROBE_ITEM_TAG, REACH_PROBE_MAX_RANGE_TILES } from './durability.system.ts';
import { consumeItemActivationBudget } from './effects/activation_budget.ts';
import { applyItemEffect } from './effects.system.ts';
import { displaceEntityStep, isEntityImmovable } from './movement_displacement.ts';
import { computeRectDistanceTiles, getEntitySpatialProfile } from './movement_footprint.ts';
import { processQuestEvent } from './quest.system.ts';
import type { EntityId, SubTargetCandidateDTO } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { ApplyIntentTarget, VerbOption } from '../types/intents/interaction.intents.ts';
import { isHostile, provokeActorHostility } from '../utils/faction.ts';
import {
  COMPANION_ORDERS_DIALOGUE_ID,
  getValidCompanionVerbsForTarget,
  isPlayerControlledCompanion,
  processCompanionVerbIntent
} from './companion_commands.system.ts';
import { canActorEnterProceduralDialogue, startDialogue } from './dialogue.system.ts';
import { processInteractIntent } from './intent.system.ts';
import { getGiftableInventoryItems, getSocialActionDefinition } from './social/social_action_executor.ts';
import { canIgniteLightEmitterItem, igniteLightEmitter, refuelLightEmitter } from './light_emitter.system.ts';
import { canHarvestCorpseEntity, harvestCorpseEntity } from './corpse.system.ts';
import {
  isAltarOrShrineEntity,
  offerAtAltarOrShrine,
  prayAtAltarOrShrine,
  previewAltarOfferingAffinity,
  resolveAltarDeityId,
  resolveDeityDefinition
} from './religion.system.ts';
import { applyDisguiseFromTool, isDisguiseToolItem } from './disguise.system.ts';
import { constructTerrainTile, mineTerrainTile } from './construction.system.ts';
import { formatDesignationKey } from './labor/designation.system.ts';
import {
  executeFarmingVerb,
  FARMING_VERBS,
  getValidFarmingVerbsForTile,
  type FarmingVerb
} from './labor/farming.system.ts';
import {
  executeHusbandryVerb,
  getValidHusbandryVerbsForEntity,
  HUSBANDRY_VERBS,
  resolveActorHusbandryProfile,
  type HusbandryVerb
} from './labor/pasture.system.ts';
import { advanceWorkshopBillWork } from './labor/workshop.system.ts';
import { CONSOLE_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { CanonicalNeedKey } from '../constants/personality.constants.ts';
import { collectConsoleActorSemanticTags } from './environment_tags.ts';
import { satisfyActorNeed } from './psychology/needs.system.ts';
import { getTileDefAt } from '../map/map_accessor.ts';
import type { LaborProfileComponent } from '../types/components.types.ts';
const ORGANIC_EDIBLE_TAGS: ReadonlyArray<string> = ['organic', 'food', 'corpse', 'carrion', 'spoiled'];
const ORGANIC_SCAVENGE_NOURISHMENT_GAIN = 25;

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

/** Physical and touch-based interaction verbs that require target proximity within actor reach. */
export const TOUCH_INTERACTION_VERBS: ReadonlySet<Verb> = new Set<Verb>([
  'open',
  'close',
  'lock',
  'unlock',
  'kick',
  'search',
  'disarm',
  'harvest',
  'pray',
  'offer',
  'apply',
  'dip',
  'ignite',
  'eat',
  'drink',
  'heal',
  'feint',
  'mine',
  'chop',
  'build',
  'craft',
  'till',
  'sow',
  'water',
  'tend',
  'harvest_crop',
  'clear_weed',
  'feed',
  'milk',
  'shear',
  'collect_egg',
  'talk',
  'attack',
  'shove'
]);

const REACH_PROBE_VERBS: ReadonlySet<Verb> = new Set<Verb>(['search', 'disarm']);

function hasReachProbeTool(state: GameState, actorId: EntityId, toolEntityId?: EntityId): boolean {
  const hasProbeTag = (itemId: EntityId): boolean => {
    const tags = (getComponent(state, itemId, ComponentType.Tags) as TagsComponent | undefined)?.tags;
    if (tags?.includes(REACH_PROBE_ITEM_TAG)) return true;
    const item = getComponent(state, itemId, ComponentType.Item) as ItemComponent | undefined;
    const defTags = item ? state.campaign.items[item.itemId]?.tags : undefined;
    return defTags?.includes(REACH_PROBE_ITEM_TAG) === true;
  };
  if (toolEntityId !== undefined && hasProbeTag(toolEntityId)) return true;
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  return inv?.items.some((id) => hasProbeTag(id)) === true;
}

/**
 * Resolves an actor's effective interaction reach (in Chebyshev footprint tiles) for a given verb,
 * factoring in creature natural reach, reach-probe tools (`10-ft pole`), declarative farming/husbandry
 * verb `reachTiles`, and active ruleset modifiers (e.g. Mage Hand `interaction_reach_tiles`).
 */
export function resolveActorInteractionReachTiles(
  state: GameState,
  actorId: EntityId,
  verb: Verb,
  toolEntityId?: EntityId
): number {
  const profile = getEntitySpatialProfile(state, actorId);
  let reachTiles = Math.max(1, profile.naturalReachTiles);
  if (REACH_PROBE_VERBS.has(verb) && hasReachProbeTool(state, actorId, toolEntityId)) {
    reachTiles = Math.max(reachTiles, REACH_PROBE_MAX_RANGE_TILES);
  }
  const customFarmingReach = state.campaign.farmingVerbs?.[verb]?.reachTiles;
  if (customFarmingReach !== undefined) {
    reachTiles = Math.max(reachTiles, customFarmingReach);
  }
  const customHusbandryReach = state.campaign.husbandryVerbs?.[verb]?.reachTiles;
  if (customHusbandryReach !== undefined) {
    reachTiles = Math.max(reachTiles, customHusbandryReach);
  }
  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.resolveInteractionReachTiles) {
    reachTiles = activeRuleset.resolveInteractionReachTiles(state, actorId, verb, reachTiles, toolEntityId);
  }
  return Math.max(1, reachTiles);
}

/**
 * Computes Chebyshev tile distance from `actorId`'s footprint to `target`, returning `0` for
 * `self` targets and items already carried or equipped by `actorId`.
 */
export function computeInteractionTargetDistanceTiles(
  state: GameState,
  actorId: EntityId,
  target: ApplyIntentTarget
): number | null {
  if (target.type === 'self') return 0;

  if (target.type === 'item') {
    const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (inv?.items.includes(target.itemEntityId)) return 0;
    const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
    if (equip?.slots.some((slot) => slot.equippedItem === target.itemEntityId)) return 0;
  } else if (target.type === 'entity' && target.entityId === actorId) {
    return 0;
  }

  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!actorPos) return null;
  const actorW = Math.max(1, actorPos.footprintWidth ?? 1);
  const actorH = Math.max(1, actorPos.footprintHeight ?? 1);

  if (target.type === 'tile') {
    return computeRectDistanceTiles(actorPos.x, actorPos.y, actorW, actorH, target.x, target.y, 1, 1);
  }

  const targetEntityId = target.type === 'entity' ? target.entityId : target.itemEntityId;
  const targetPos = getComponent(state, targetEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!targetPos) return null;

  return computeRectDistanceTiles(
    actorPos.x,
    actorPos.y,
    actorW,
    actorH,
    targetPos.x,
    targetPos.y,
    Math.max(1, targetPos.footprintWidth ?? 1),
    Math.max(1, targetPos.footprintHeight ?? 1)
  );
}

function isCustomYieldVerbOnTarget(state: GameState, target: ApplyIntentTarget, verb: Verb): boolean {
  if (target.type !== 'entity') return false;
  const profile = resolveActorHusbandryProfile(state, target.entityId);
  return profile?.yields.some((y) => y.verb === verb) === true;
}

/**
 * Returns `true` if `verb` is either non-touch or `target` falls within `actorId`'s resolved
 * interaction reach.
 */
export function isTargetWithinInteractionReach(
  state: GameState,
  actorId: EntityId,
  verb: Verb,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): boolean {
  const requiresReach =
    TOUCH_INTERACTION_VERBS.has(verb) ||
    state.campaign.farmingVerbs?.[verb] !== undefined ||
    state.campaign.husbandryVerbs?.[verb] !== undefined ||
    isCustomYieldVerbOnTarget(state, target, verb);
  if (!requiresReach) return true;
  const dist = computeInteractionTargetDistanceTiles(state, actorId, target);
  if (dist === null) return true;
  return dist <= resolveActorInteractionReachTiles(state, actorId, verb, toolEntityId);
}

/**
 * Emits an 'interact' quest event when the player successfully interacts with an entity target.
 */
function emitInteractQuestEventIfApplicable(state: GameState, intent: ApplyIntent): GameState {
  if (!isPlayerEntity(state, intent.entityId)) return state;
  const targetEntityId = intent.target.type === 'entity' ? intent.target.entityId : undefined;
  if (targetEntityId === undefined) return state;

  const templateComp = getComponent(state, targetEntityId, ComponentType.Template) as TemplateComponent | undefined;
  if (!templateComp) return state;

  return processQuestEvent(state, 'interact', templateComp.templateId, 1);
}

/**
 * Processes an ApplyIntent, which represents a generic attempt by an actor
 * to apply a specific verb to a specific target, optionally using a tool.
 *
 * @param state The current GameState.
 * @param intent The ApplyIntent to process.
 * @returns A result object containing the potentially modified state, success flag, and emitted events.
 */
export function processApplyIntent(
  state: GameState,
  intent: ApplyIntent
): { state: GameState; success: boolean; events?: readonly GameEvent[] } {
  if (!isTargetWithinInteractionReach(state, intent.entityId, intent.verb, intent.target, intent.toolEntityId)) {
    const failedEvent: ApplyFailedEvent = {
      type: GameEventType.ApplyFailed,
      entityId: intent.entityId,
      verb: intent.verb,
      target: intent.target,
      toolEntityId: intent.toolEntityId,
      reason: 'Target is out of interaction reach.'
    };
    return {
      state: reportActorActionBlocked(state, intent.entityId, {
        headText: 'Out of Reach',
        logMessage: 'That is out of reach.'
      }),
      success: false,
      events: [failedEvent]
    };
  }

  if (intent.verb === 'throw' && intent.toolEntityId) {
    return processProjectileThrow(state, intent);
  }

  if (intent.verb === 'zap' && intent.toolEntityId) {
    return processWandZap(state, intent);
  }

  if (intent.verb === 'buy' && intent.target.type === 'entity' && intent.toolEntityId !== undefined) {
    return executeBuyItem(state, intent.entityId, intent.target.entityId, intent.toolEntityId);
  }

  if (
    (intent.verb === 'sell' || intent.verb === 'barter') &&
    intent.target.type === 'entity' &&
    intent.toolEntityId !== undefined
  ) {
    return executeSellItem(state, intent.entityId, intent.target.entityId, intent.toolEntityId);
  }

  if (intent.verb === 'appraise' && intent.target.type === 'entity') {
    return executeTradeSocialAction(state, intent.entityId, intent.target.entityId, 'appraise');
  }

  if (intent.verb === 'haggle' && intent.target.type === 'entity') {
    return executeTradeSocialAction(state, intent.entityId, intent.target.entityId, 'bluff');
  }

  if (
    state.uiMode === UIMode.Trade &&
    (intent.verb === 'persuade' || intent.verb === 'intimidate') &&
    intent.target.type === 'entity'
  ) {
    return executeTradeSocialAction(
      state,
      intent.entityId,
      intent.target.entityId,
      intent.verb === 'persuade' ? 'diplomacy' : 'intimidate'
    );
  }

  if (
    intent.verb === 'intimidate' ||
    intent.verb === 'persuade' ||
    intent.verb === 'feint' ||
    getSocialActionDefinition(state.campaign, intent.verb) !== undefined
  ) {
    return processSocialIntent(state, intent);
  }

  if (intent.verb === 'command') {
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

  if (intent.verb === 'talk') {
    const targetEntityId =
      intent.target.type === 'entity'
        ? intent.target.entityId
        : intent.target.type === 'tile'
          ? getEntitiesAtPosition(state, intent.target.x, intent.target.y, intent.target.z ?? 0).find(
              (id) =>
                id !== intent.entityId &&
                (getComponent(state, id, ComponentType.Dialogue) !== undefined ||
                  isPlayerControlledCompanion(state, intent.entityId, id) ||
                  canActorEnterProceduralDialogue(state, intent.entityId, id))
            )
          : undefined;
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

  if (intent.verb === 'attack') {
    const actorPos = getComponent(state, intent.entityId, ComponentType.Position) as PositionComponent | undefined;
    const tileZ = actorPos?.z ?? 0;
    const targetEntityId =
      intent.target.type === 'entity'
        ? intent.target.entityId
        : intent.target.type === 'tile'
          ? getEntitiesAtPosition(state, intent.target.x, intent.target.y, intent.target.z ?? tileZ).find((id) => {
              if (id === intent.entityId) return false;
              const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
              const s = getComponent(state, id, ComponentType.Structural) as StructuralComponent | undefined;
              return (f !== undefined && f.hp > 0) || (s !== undefined && s.ruined !== true);
            })
          : undefined;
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
    const resolvedEvent: ApplyResolvedEvent = {
      type: GameEventType.ApplyResolved,
      entityId: intent.entityId,
      verb: intent.verb,
      target: intent.target,
      toolEntityId: intent.toolEntityId
    };
    return attackRes.success ? { ...attackRes, events: [resolvedEvent] } : attackRes;
  }

  if (intent.verb === 'shove') {
    const actorPos = getComponent(state, intent.entityId, ComponentType.Position) as PositionComponent | undefined;
    const tileZ = actorPos?.z ?? 0;
    const targetEntityId =
      intent.target.type === 'entity'
        ? intent.target.entityId
        : intent.target.type === 'tile'
          ? getEntitiesAtPosition(state, intent.target.x, intent.target.y, intent.target.z ?? tileZ).find((id) => {
              if (id === intent.entityId) return false;
              const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
              return getComponent(state, id, ComponentType.Actor) !== undefined || (f !== undefined && f.hp > 0);
            })
          : undefined;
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
      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return shoveRes.success
        ? { state: shoveRes.state, success: true, events: [resolvedEvent] }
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
    const resolvedEvent: ApplyResolvedEvent = {
      type: GameEventType.ApplyResolved,
      entityId: intent.entityId,
      verb: intent.verb,
      target: intent.target,
      toolEntityId: intent.toolEntityId
    };
    return {
      state: nextState,
      success: dispRes.moved,
      ...(dispRes.moved ? { events: [resolvedEvent] } : {})
    };
  }

  const companionOutcome = processCompanionVerbIntent(state, intent);
  if (companionOutcome !== null) {
    return companionOutcome;
  }

  if (intent.verb === 'harvest' && intent.target.type === 'entity') {
    const harvestRes = harvestCorpseEntity(state, intent.entityId, intent.target.entityId);
    if (harvestRes.success) {
      const nextState = emitInteractQuestEventIfApplicable(harvestRes.state, intent);
      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return { state: nextState, success: true, events: [resolvedEvent] };
    }
    return { state: harvestRes.state, success: false };
  }

  if (intent.verb === 'pray' && intent.target.type === 'entity') {
    const prayRes = prayAtAltarOrShrine(state, intent.entityId, intent.target.entityId);
    if (prayRes.success) {
      const nextState = emitInteractQuestEventIfApplicable(prayRes.state, intent);
      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return { state: nextState, success: true, events: [resolvedEvent] };
    }
    return { state: prayRes.state, success: false };
  }

  if (intent.verb === 'offer' && intent.target.type === 'entity') {
    const altarEntityId = intent.target.entityId;
    if (intent.toolEntityId !== undefined) {
      const offerRes = offerAtAltarOrShrine(state, intent.entityId, altarEntityId, intent.toolEntityId);
      if (offerRes.success) {
        const nextState = emitInteractQuestEventIfApplicable(offerRes.state, intent);
        const resolvedEvent: ApplyResolvedEvent = {
          type: GameEventType.ApplyResolved,
          entityId: intent.entityId,
          verb: intent.verb,
          target: intent.target,
          toolEntityId: intent.toolEntityId
        };
        return { state: nextState, success: true, events: [resolvedEvent] };
      }
      return { state: offerRes.state, success: false };
    }

    const offerableItems = getGiftableInventoryItems(state, intent.entityId);
    if (offerableItems.length === 0) {
      const msg = 'You have no unequipped items in your pack to offer.';
      return {
        state: isPlayerEntity(state, intent.entityId)
          ? reportActorActionBlocked(state, intent.entityId, {
              headText: 'No Offering',
              logMessage: msg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(state, msg, MessageLogCategory.System),
        success: false
      };
    }

    const actorRel = getComponent(state, intent.entityId, ComponentType.Religion) as ReligionComponent | undefined;
    const altarDeityId = resolveAltarDeityId(state, altarEntityId);
    const evaluatingDeityId = actorRel?.deityOrPatronId ?? altarDeityId;
    const deityName = resolveDeityDefinition(state, evaluatingDeityId)?.name ?? evaluatingDeityId ?? ' the Altar';

    if (!isPlayerEntity(state, intent.entityId)) {
      const firstId = offerableItems[0]!.itemEntityId;
      const offerRes = offerAtAltarOrShrine(state, intent.entityId, altarEntityId, firstId);
      return { state: offerRes.state, success: offerRes.success };
    }

    const altarPos = (getComponent(state, altarEntityId, ComponentType.Position) as PositionComponent | undefined) ??
      (getComponent(state, intent.entityId, ComponentType.Position) as PositionComponent | undefined) ?? {
        type: ComponentType.Position,
        x: 0,
        y: 0,
        z: 0
      };

    const candidates: SubTargetCandidateDTO[] = offerableItems.map((item) => {
      const preview = previewAltarOfferingAffinity(state, evaluatingDeityId, item.itemEntityId);
      const hintLabel =
        preview.tier === 'disliked'
          ? 'Displeasing'
          : preview.tier === 'abhorred'
            ? 'Abhorred Taboo!'
            : !preview.accepted
              ? 'Ignored'
              : preview.tier === 'sacred'
                ? 'Sacred Tribute'
                : preview.tier === 'loved'
                  ? 'Favored Offering'
                  : preview.tier === 'liked'
                    ? 'Pleasing Offering'
                    : 'Accepted';
      return {
        subTargetId: `item:${item.itemEntityId}`,
        ref: { kind: 'item' as const, itemEntityId: item.itemEntityId },
        label: item.displayName,
        categoryLabel: hintLabel,
        isEquippedOrNatural: false
      };
    });

    return {
      state: {
        ...state,
        pendingSubTargetSelection: {
          actorId: intent.entityId,
          targetEntityId: altarEntityId,
          targetPos: { x: altarPos.x, y: altarPos.y, ...(altarPos.z !== undefined ? { z: altarPos.z } : {}) },
          promptTitle: `Select Offering for ${deityName}`,
          context: { verb: 'offer' },
          candidates
        }
      },
      success: false
    };
  }

  if ((intent.verb === 'mine' || intent.verb === 'chop') && intent.target.type === 'tile') {
    const mineRes = mineTerrainTile(
      state,
      intent.entityId,
      intent.target.x,
      intent.target.y,
      intent.target.z ?? 0,
      intent.toolEntityId
    );
    if (mineRes.success) {
      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return { state: mineRes.state, success: true, events: [resolvedEvent] };
    }
    return { state: mineRes.state, success: false };
  }

  if (intent.verb === 'build' && intent.target.type === 'tile') {
    const targetZ = intent.target.z ?? 0;
    const desig =
      state.colonyState?.designations[
        formatDesignationKey(state.currentAreaId, intent.target.x, intent.target.y, targetZ)
      ];
    const buildRes = constructTerrainTile(
      state,
      intent.entityId,
      intent.target.x,
      intent.target.y,
      targetZ,
      desig?.blueprintId,
      intent.toolEntityId
    );
    if (buildRes.success) {
      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return { state: buildRes.state, success: true, events: [resolvedEvent] };
    }
    return { state: buildRes.state, success: false };
  }

  if (intent.verb === 'craft' && intent.target.type === 'entity') {
    const profile = getComponent(state, intent.entityId, ComponentType.LaborProfile) as
      LaborProfileComponent | undefined;
    const reservedBillId =
      profile?.activeJob?.workshopEntityId === intent.target.entityId ? profile.activeJob.billId : undefined;
    const craftRes = advanceWorkshopBillWork(state, intent.entityId, intent.target.entityId, reservedBillId);
    if (craftRes.progressed) {
      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return { state: craftRes.state, success: true, events: [resolvedEvent] };
    }
    return { state: craftRes.state, success: false };
  }

  if (
    (FARMING_VERBS.has(intent.verb) || state.campaign.farmingVerbs?.[intent.verb] !== undefined) &&
    intent.target.type === 'tile'
  ) {
    const targetZ = intent.target.z ?? 0;
    const farmRes = executeFarmingVerb(
      state,
      intent.entityId,
      intent.verb as FarmingVerb,
      {
        x: intent.target.x,
        y: intent.target.y,
        z: targetZ
      },
      { ...(intent.toolEntityId !== undefined ? { toolEntityId: intent.toolEntityId } : {}) }
    );
    if (farmRes.success) {
      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return { state: farmRes.state, success: true, events: [resolvedEvent] };
    }
    return { state: farmRes.state, success: false };
  }

  if (
    intent.target.type === 'entity' &&
    (HUSBANDRY_VERBS.has(intent.verb) ||
      state.campaign.husbandryVerbs?.[intent.verb] !== undefined ||
      isCustomYieldVerbOnTarget(state, intent.target, intent.verb))
  ) {
    const husbRes = executeHusbandryVerb(
      state,
      intent.entityId,
      intent.verb as HusbandryVerb,
      intent.target.entityId,
      intent.toolEntityId
    );
    if (husbRes.success) {
      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return { state: husbRes.state, success: true, events: [resolvedEvent] };
    }
    return { state: husbRes.state, success: false };
  }

  if (intent.verb === 'apply') {
    const candidateToolId =
      intent.toolEntityId !== undefined
        ? intent.toolEntityId
        : intent.target.type === 'item'
          ? intent.target.itemEntityId
          : undefined;
    if (candidateToolId !== undefined && isDisguiseToolItem(state, candidateToolId)) {
      const disguiseRes = applyDisguiseFromTool(state, intent.entityId, intent.target, candidateToolId);
      if (disguiseRes.success) {
        const resolvedEvent: ApplyResolvedEvent = {
          type: GameEventType.ApplyResolved,
          entityId: intent.entityId,
          verb: intent.verb,
          target: intent.target,
          toolEntityId: intent.toolEntityId
        };
        return { state: disguiseRes.state, success: true, events: [resolvedEvent] };
      }
      return { state: disguiseRes.state, success: false };
    }
  }

  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.resolveSkillVerb) {
    const rulesetOutcome = activeRuleset.resolveSkillVerb(state, intent);
    if (rulesetOutcome !== null) {
      const nextState = rulesetOutcome.success
        ? emitInteractQuestEventIfApplicable(rulesetOutcome.state, intent)
        : rulesetOutcome.state;
      return { ...rulesetOutcome, state: nextState };
    }
  }

  const result = processReactions(state, intent.verb, intent.entityId, intent.target, intent.toolEntityId);

  if (result.success) {
    const nextState = emitInteractQuestEventIfApplicable(result.state, intent);

    const resolvedEvent: ApplyResolvedEvent = {
      type: GameEventType.ApplyResolved,
      entityId: intent.entityId,
      verb: intent.verb,
      target: intent.target,
      toolEntityId: intent.toolEntityId
    };
    return {
      state: nextState,
      success: true,
      events: [resolvedEvent]
    };
  }

  if (intent.verb === 'ignite') {
    const targetItemId =
      intent.target.type === 'item'
        ? intent.target.itemEntityId
        : intent.target.type === 'entity'
          ? intent.target.entityId
          : undefined;
    if (targetItemId !== undefined) {
      const igniteRes = igniteLightEmitter(state, intent.entityId, targetItemId, intent.toolEntityId);
      if (igniteRes.success) {
        const resolvedEvent: ApplyResolvedEvent = {
          type: GameEventType.ApplyResolved,
          entityId: intent.entityId,
          verb: intent.verb,
          target: intent.target,
          toolEntityId: intent.toolEntityId
        };
        return { state: igniteRes.state, success: true, events: [resolvedEvent] };
      }
      return { state: igniteRes.state, success: false };
    }
  }

  if (intent.verb === 'dip' && intent.toolEntityId !== undefined) {
    const targetItemEntityId =
      intent.target.type === 'item'
        ? intent.target.itemEntityId
        : intent.target.type === 'entity'
          ? intent.target.entityId
          : undefined;
    if (targetItemEntityId !== undefined) {
      const refuelRes = refuelLightEmitter(state, intent.entityId, targetItemEntityId, intent.toolEntityId);
      if (refuelRes.success) {
        const resolvedEvent: ApplyResolvedEvent = {
          type: GameEventType.ApplyResolved,
          entityId: intent.entityId,
          verb: intent.verb,
          target: intent.target,
          toolEntityId: intent.toolEntityId
        };
        return { state: refuelRes.state, success: true, events: [resolvedEvent] };
      }
      return { state: refuelRes.state, success: false };
    }
  }

  if (intent.verb === 'apply' || intent.verb === 'drink' || intent.verb === 'eat') {
    const consumableEntityId = intent.target.type === 'item' ? intent.target.itemEntityId : intent.toolEntityId;
    if (consumableEntityId !== undefined) {
      const itemComp = getComponent(state, consumableEntityId, ComponentType.Item) as ItemComponent | undefined;
      const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
      if (itemComp && itemDef?.consumable) {
        const targetActorId = intent.target.type === 'entity' ? intent.target.entityId : intent.entityId;
        const itemName = resolveEntityDisplayName(state, consumableEntityId, itemDef.name);
        const isPlayer = isPlayerEntity(state, intent.entityId);
        let nextState = state;
        const effectDef = nextState.campaign.effects[itemDef.consumable.effectId];
        const budgetDef = itemDef.activationBudget ?? effectDef?.activationBudget;
        if (budgetDef) {
          const budgetRes = consumeItemActivationBudget(nextState, consumableEntityId, budgetDef);
          nextState = budgetRes.state;
          if (!budgetRes.allowed) {
            const reason = budgetRes.reason ?? `The ${itemName} cannot be activated right now.`;
            return {
              state: isPlayer
                ? reportActorActionBlocked(nextState, intent.entityId, {
                    headText: 'Cannot Activate',
                    logMessage: reason,
                    logCategory: MessageLogCategory.System
                  })
                : addMessage(nextState, reason, MessageLogCategory.System),
              success: false
            };
          }
        }
        if (isPlayer) {
          nextState = addMessage(nextState, `You use the ${itemName}.`, MessageLogCategory.System);
          if (!nextState.identifiedItems.has(itemComp.itemId)) {
            const nextIdentified = new Set(nextState.identifiedItems);
            nextIdentified.add(itemComp.itemId);
            nextState = { ...nextState, identifiedItems: nextIdentified };
          }
        } else {
          const actorPos = getComponent(nextState, intent.entityId, ComponentType.Position) as
            PositionComponent | undefined;
          if (actorPos && isTileKeyInFov(nextState, actorPos.x, actorPos.y, actorPos.z ?? 0)) {
            const actorName = resolveEntityDisplayName(nextState, intent.entityId, 'Someone');
            nextState = addMessage(nextState, `${actorName} uses ${itemName}.`, MessageLogCategory.System);
          }
        }
        nextState = applyItemEffect(nextState, intent.entityId, itemDef.consumable.effectId, itemName, targetActorId, {
          itemEntityId: consumableEntityId,
          ...(itemDef.category !== undefined ? { itemCategory: itemDef.category } : {})
        });
        nextState =
          getActiveRuleset(nextState).onItemConsumed?.(nextState, {
            consumerId: intent.entityId,
            targetId: targetActorId,
            itemEntityId: consumableEntityId,
            verb: intent.verb === 'eat' ? 'eat' : intent.verb === 'drink' ? 'drink' : 'apply'
          }) ?? nextState;

        const latestItemComp =
          (getComponent(nextState, consumableEntityId, ComponentType.Item) as ItemComponent | undefined) ?? itemComp;
        const hasExplicitFiniteCharges =
          latestItemComp.charges !== undefined || itemDef.consumable.charges !== undefined;
        if (!budgetDef || hasExplicitFiniteCharges) {
          const remainingCharges = (latestItemComp.charges ?? itemDef.consumable.charges ?? 1) - 1;
          if (remainingCharges <= 0) {
            const inv = getComponent(nextState, intent.entityId, ComponentType.Inventory) as
              InventoryComponent | undefined;
            if (inv && inv.items.includes(consumableEntityId)) {
              nextState = addComponent(nextState, intent.entityId, {
                ...inv,
                items: inv.items.filter((id) => id !== consumableEntityId)
              });
            }
            nextState = removeEntity(nextState, consumableEntityId);
          } else {
            nextState = addComponent(nextState, consumableEntityId, {
              ...latestItemComp,
              charges: remainingCharges
            });
          }
        }

        const resolvedEvent: ApplyResolvedEvent = {
          type: GameEventType.ApplyResolved,
          entityId: intent.entityId,
          verb: intent.verb,
          target: intent.target,
          toolEntityId: intent.toolEntityId
        };
        return {
          state: nextState,
          success: true,
          events: [resolvedEvent]
        };
      }
    }

    const organicTargetId =
      consumableEntityId ?? (intent.target.type === 'entity' ? intent.target.entityId : undefined);
    if (
      intent.verb === 'eat' &&
      organicTargetId !== undefined &&
      evaluateActorItemEdibility(state, intent.entityId, organicTargetId)
    ) {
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

      const remainingCharges = (targetItem?.charges ?? 1) - 1;
      if (targetItem && remainingCharges > 0) {
        nextState = addComponent(nextState, organicTargetId, {
          ...targetItem,
          charges: remainingCharges
        });
      } else {
        const inv = getComponent(nextState, intent.entityId, ComponentType.Inventory) as InventoryComponent | undefined;
        if (inv && inv.items.includes(organicTargetId)) {
          nextState = addComponent(nextState, intent.entityId, {
            ...inv,
            items: inv.items.filter((id) => id !== organicTargetId)
          });
        }
        nextState = removeEntity(nextState, organicTargetId);
      }

      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return {
        state: nextState,
        success: true,
        events: [resolvedEvent]
      };
    }
  }

  const failedEvent: ApplyFailedEvent = {
    type: GameEventType.ApplyFailed,
    entityId: intent.entityId,
    verb: intent.verb,
    target: intent.target,
    toolEntityId: intent.toolEntityId,
    reason: 'No reaction matched this combination.'
  };

  const stateWithMessage = reportActorActionBlocked(state, intent.entityId, {
    headText: 'Cannot Use',
    logMessage: 'Nothing interesting happens.'
  });

  return {
    state: stateWithMessage,
    success: false,
    events: [failedEvent]
  };
}

/**
 * Returns a list of valid verbs for a given target combination,
 * evaluating both hardcoded item mechanics (throw/zap) and data-driven reactions.
 */
function collectRawValidVerbsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): ReadonlyArray<Verb> {
  const validVerbs = new Set<Verb>();

  // 1. Check hardcoded fallback verb systems (if holding a tool)
  if (toolEntityId) {
    const itemComp = getComponent(state, toolEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (itemComp) {
      const itemDef = state.campaign.items[itemComp.itemId];
      if (itemDef) {
        if (itemDef.throwable) validVerbs.add('throw');
        if (itemDef.zappable) validVerbs.add('zap');
        if (itemDef.consumable) {
          validVerbs.add('apply');
          validVerbs.add('drink');
          if (evaluateActorItemEdibility(state, sourceEntityId, toolEntityId)) {
            validVerbs.add('eat');
          }
        } else if (evaluateActorItemEdibility(state, sourceEntityId, toolEntityId)) {
          validVerbs.add('eat');
        }
        if (isDisguiseToolItem(state, toolEntityId)) {
          validVerbs.add('apply');
        }
        const tags = itemDef.tags ?? [];
        if (
          tags.includes('liquid') ||
          tags.includes('poison') ||
          tags.includes('flammable_oil') ||
          tags.includes('fuel') ||
          (tags.includes('holy') && tags.includes('splash_weapon'))
        ) {
          validVerbs.add('dip');
        }
      }
    }
  }

  const targetItemEntityId =
    target.type === 'item' ? target.itemEntityId : target.type === 'entity' ? target.entityId : undefined;
  if (targetItemEntityId !== undefined) {
    if (canIgniteLightEmitterItem(state, sourceEntityId, targetItemEntityId, toolEntityId)) {
      validVerbs.add('ignite');
    }
    if (isDisguiseToolItem(state, targetItemEntityId)) {
      validVerbs.add('apply');
    }
  }

  if (target.type === 'entity') {
    if (canHarvestCorpseEntity(state, target.entityId)) {
      validVerbs.add('harvest');
    }
    if (evaluateActorItemEdibility(state, sourceEntityId, target.entityId)) {
      validVerbs.add('eat');
    }
    if (isAltarOrShrineEntity(state, target.entityId)) {
      validVerbs.add('pray');
      validVerbs.add('offer');
    }
    if (state.colonyState?.workshops[String(target.entityId)] !== undefined) {
      validVerbs.add('craft');
    }
    for (const verb of getValidHusbandryVerbsForEntity(state, sourceEntityId, target.entityId, toolEntityId)) {
      validVerbs.add(verb);
    }
    if (target.entityId !== sourceEntityId) {
      const targetDialogue = getComponent(state, target.entityId, ComponentType.Dialogue);
      const isCompanion = isPlayerControlledCompanion(state, sourceEntityId, target.entityId);
      const canProceduralTalk = canActorEnterProceduralDialogue(state, sourceEntityId, target.entityId);
      if (
        (targetDialogue !== undefined || isCompanion || canProceduralTalk) &&
        !isHostile(state, target.entityId, sourceEntityId)
      ) {
        validVerbs.add('talk');
      }
      const targetFighter = getComponent(state, target.entityId, ComponentType.Fighter) as FighterComponent | undefined;
      const targetStructural = getComponent(state, target.entityId, ComponentType.Structural) as
        StructuralComponent | undefined;
      if (
        (targetFighter !== undefined && targetFighter.hp > 0) ||
        (targetStructural !== undefined && targetStructural.ruined !== true)
      ) {
        validVerbs.add('attack');
      }
      const targetActor = getComponent(state, target.entityId, ComponentType.Actor);
      if (targetActor !== undefined || (targetFighter !== undefined && targetFighter.hp > 0)) {
        validVerbs.add('shove');
      }
    }
  } else if (target.type === 'tile') {
    const tileDef = getTileDefAt(state, target.x, target.y, target.z ?? 0);
    if (tileDef && (tileDef.mineable === true || tileDef.tags?.includes('mineable'))) {
      validVerbs.add('mine');
    }
    if (tileDef && (tileDef.tags?.includes('tree') || tileDef.tags?.includes('chop'))) {
      validVerbs.add('chop');
    }
    for (const verb of getValidFarmingVerbsForTile(
      state,
      sourceEntityId,
      { x: target.x, y: target.y, z: target.z ?? 0 },
      toolEntityId
    )) {
      validVerbs.add(verb);
    }
  }

  // 2. Check all verbs against data-driven reactions
  for (const verb of VERBS) {
    if (validVerbs.has(verb)) continue; // Already validated

    const matches = getValidReactionsForTarget(state, verb, sourceEntityId, target, toolEntityId);
    if (matches.length > 0) {
      validVerbs.add(verb);
    }
  }

  // 3. Add ruleset-provided context verbs
  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.getValidRulesetVerbsForTarget) {
    for (const verb of activeRuleset.getValidRulesetVerbsForTarget(state, sourceEntityId, target)) {
      validVerbs.add(verb);
    }
  }

  // 4. Add Console companion command verbs
  for (const verb of getValidCompanionVerbsForTarget(state, sourceEntityId, target)) {
    validVerbs.add(verb);
  }

  return Array.from(validVerbs);
}

/**
 * Returns `true` if `target` has at least one contextually valid verb that was blocked solely
 * because `target` is outside `sourceEntityId`'s resolved physical/touch interaction reach.
 */
export function hasOutOfReachVerbsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): boolean {
  const rawVerbs = collectRawValidVerbsForTarget(state, sourceEntityId, target, toolEntityId);
  return (
    rawVerbs.length > 0 &&
    rawVerbs.every((verb) => !isTargetWithinInteractionReach(state, sourceEntityId, verb, target, toolEntityId))
  );
}

export function getValidVerbsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): Verb[] {
  // 5. Enforce physical/touch interaction reach
  return collectRawValidVerbsForTarget(state, sourceEntityId, target, toolEntityId).filter((verb) =>
    isTargetWithinInteractionReach(state, sourceEntityId, verb, target, toolEntityId)
  );
}

/**
 * Returns every engine verb annotated with its current applicability for a target,
 * so a view can illuminate the ones that will actually work.
 *
 * Validity is delegated to {@link getValidVerbsForTarget} rather than recomputed,
 * keeping a single source of truth for interaction resolution.
 *
 * @param state The current GameState.
 * @param sourceEntityId The acting entity.
 * @param target The interaction target.
 * @param toolEntityId Optional tool entity in hand.
 * @returns All verbs, each flagged valid or invalid.
 */
export function getVerbOptionsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): ReadonlyArray<VerbOption> {
  const validList = getValidVerbsForTarget(state, sourceEntityId, target, toolEntityId);
  const validVerbs = new Set<Verb>(validList);
  const builtInSet = new Set<string>(VERBS);
  const allVerbs: Verb[] = [...VERBS];
  for (const dynamicVerb of validList) {
    if (!builtInSet.has(String(dynamicVerb))) {
      allVerbs.push(dynamicVerb);
    }
  }
  const ordered = sortVerbsForDisplay(allVerbs, state.campaign);
  return ordered.map((verb) => ({ verb, valid: validVerbs.has(verb) }));
}
