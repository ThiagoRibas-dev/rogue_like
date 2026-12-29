import { DEFAULT_MAX_SATIATION, MIN_NEED_VALUE, NeedRecoveryDriver } from '../constants/personality.constants.ts';
import { CONSOLE_EFFECT_TAG } from '../constants/protocol_keys.constants.ts';
import { getComponent, addComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { isTileKeyInFov } from '../map/map_accessor.ts';
import {
  ComponentType,
  type ItemComponent,
  type NeedMeterState,
  type NeedsComponent,
  type PositionComponent
} from '../types/components.types.ts';
import { UIMode, type EntityId, type GameState } from '../types/game-state.types.ts';
import type { ItemEffectActivationContext } from '../types/ruleset.types.ts';
import { assertNever } from '../utils/assert.ts';
import { getEffectiveStats } from '../utils/stats.ts';
import { queueDamageInstance } from './combat/damage_queue.ts';
import { applyHealingWithDelayedBuffer } from './delayed_damage.system.ts';
import { consumeItemChargeOrRemove } from './inventory/item_charges.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { GameEventType, type GameEvent } from '../types/events.types.ts';
import type { UseAbilityIntent } from '../types/intents/combat.intents.ts';
import {
  matchesTargetFilters,
  resolveDamageNearestEffect,
  resolveDamageAreaEffect,
  resolveApplyStatusEffect
} from './effects/spatial_effects.ts';
import {
  commitActorAbilityActivationBudget,
  commitItemActivationBudget,
  validateActorAbilityActivationBudget,
  validateItemActivationBudget
} from './effects/activation_budget.ts';
import { resolveSpawnActorLinkEffect } from './effects/actor_link_effects.ts';
import { resolveNeedDefinitions } from './psychology/needs.system.ts';
import { applySatiationGain } from './hunger.system.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';

/**
 * Applies an item effect to a target entity, interpreting the declarative
 * ItemEffectDefinition rather than encoding logic inline.
 * Every new effect type requires a case here + an entry in ITEM_EFFECTS.
 *
 * @param state The current GameState.
 * @param userId The entity that used the item (for range calculations, messaging).
 * @param effectId The effectId string from the consumable's ItemDefinition.
 * @param itemName The display name of the item (for log messages).
 * @param explicitTargetId Optional explicit target for direct effects (like wand zaps).
 * @returns The updated GameState.
 */
export function applyItemEffect(
  state: GameState,
  userId: EntityId,
  effectId: string,
  itemName: string,
  explicitTargetId?: EntityId,
  activationContext?: ItemEffectActivationContext
): GameState {
  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.resolveItemEffect) {
    const rulesetState = activeRuleset.resolveItemEffect(
      state,
      userId,
      effectId,
      itemName,
      explicitTargetId,
      activationContext
    );
    if (rulesetState !== null) {
      return rulesetState;
    }
  }

  const effectDef = state.campaign.effects[effectId];
  if (!effectDef) {
    return addMessage(state, `Unknown effect: ${effectId}`, MessageLogCategory.System);
  }

  switch (effectDef.type) {
    case 'heal': {
      const targetId = explicitTargetId ?? userId;
      const fighter = getComponent(state, targetId, ComponentType.Fighter);
      if (!fighter) return state;

      const { maxHp } = getEffectiveStats(state, targetId);
      const healRes = applyHealingWithDelayedBuffer(state, targetId, effectDef.value, maxHp);
      const totalRestored = healRes.hpRestored + healRes.bufferReduced;
      if (totalRestored <= 0) {
        const isTargetPlayer = isPlayerEntity(state, targetId);
        const fullHpMsg = isTargetPlayer
          ? `You drink the ${itemName}, but you are already at full health.`
          : `${resolveEntityDisplayName(state, targetId, 'The target')} is already at full health.`;
        return addMessage(state, fullHpMsg, MessageLogCategory.System);
      }

      const targetName = isPlayerEntity(healRes.state, targetId)
        ? 'You'
        : resolveEntityDisplayName(healRes.state, targetId, 'Something');
      const msg = effectDef.message
        .replace('{item}', itemName)
        .replace('{value}', String(totalRestored))
        .replace('{target}', targetName);
      return addMessage(healRes.state, msg, MessageLogCategory.CombatHit);
    }

    case 'damage': {
      if (explicitTargetId === undefined) return state;

      const targetFighter = getComponent(state, explicitTargetId, ComponentType.Fighter);
      if (!targetFighter) return state;

      if (!matchesTargetFilters(state, userId, explicitTargetId, effectDef)) return state;

      const targetName = resolveEntityDisplayName(state, explicitTargetId, 'target');

      const msg = effectDef.message.replace('{target}', targetName).replace('{value}', String(effectDef.value));
      const nextState = addMessage(state, msg, MessageLogCategory.CombatHit);
      return queueDamageInstance(nextState, explicitTargetId, {
        amount: effectDef.value,
        sourceEntityId: userId,
        tags: [CONSOLE_EFFECT_TAG.Spell, CONSOLE_EFFECT_TAG.Magic]
      });
    }

    case 'damage_nearest':
      return resolveDamageNearestEffect(state, userId, effectDef);

    case 'damage_area':
      return resolveDamageAreaEffect(state, userId, effectDef);

    case 'apply_status':
      return resolveApplyStatusEffect(state, userId, effectDef, itemName, explicitTargetId);

    case 'identify': {
      const inventory = getComponent(state, userId, ComponentType.Inventory);
      if (!inventory) return state;

      const newIdentifiedSet = new Set(state.identifiedItems);
      for (const itemEntityId of inventory.items) {
        const itemComp = getComponent(state, itemEntityId, ComponentType.Item);
        if (itemComp) {
          newIdentifiedSet.add(itemComp.itemId);
        }
      }

      const msg = effectDef.message.replace('{item}', itemName);
      const nextState = addMessage(state, msg, MessageLogCategory.System);
      return { ...nextState, identifiedItems: newIdentifiedSet };
    }

    case 'satiate': {
      const targetId = explicitTargetId ?? userId;
      const hunger = getComponent(state, targetId, ComponentType.Hunger);
      const needsComp = getComponent(state, targetId, ComponentType.Needs) as NeedsComponent | undefined;
      if (!hunger && !needsComp) return state;

      const maxSat = Math.max(1, state.campaign.rules.hunger.maxSatiation || DEFAULT_MAX_SATIATION);
      let nextState = state;
      let syncedSatiation: number | undefined;

      if (hunger) {
        const satRes = applySatiationGain(nextState, targetId, effectDef.value);
        nextState = satRes.state;
        syncedSatiation = satRes.newSatiation;
      }

      if (needsComp) {
        const needDefs = resolveNeedDefinitions(nextState.campaign);
        const nextNeeds: Record<string, NeedMeterState> = { ...needsComp.needs };
        let needsChanged = false;
        for (const [needId, meter] of Object.entries(needsComp.needs)) {
          if (needDefs[needId]?.recoveryDriver !== NeedRecoveryDriver.HungerSync) continue;
          const nextCurrent =
            syncedSatiation !== undefined
              ? Math.max(MIN_NEED_VALUE, Math.min(meter.max, Math.round((syncedSatiation / maxSat) * meter.max)))
              : Math.max(
                  MIN_NEED_VALUE,
                  Math.min(
                    meter.max,
                    meter.current +
                      (effectDef.value > 0
                        ? Math.max(1, Math.round((effectDef.value / maxSat) * meter.max))
                        : Math.round((effectDef.value / maxSat) * meter.max))
                  )
                );
          if (nextCurrent !== meter.current) {
            nextNeeds[needId] = { ...meter, current: nextCurrent };
            needsChanged = true;
          }
        }
        if (needsChanged) {
          nextState = addComponent(nextState, targetId, { ...needsComp, needs: nextNeeds });
        }
      }

      if (isPlayerEntity(nextState, userId)) {
        const msg = effectDef.message.replace('{item}', itemName);
        nextState = addMessage(nextState, msg, MessageLogCategory.System);
      }
      return nextState;
    }

    case 'spawn_actor_link':
      return resolveSpawnActorLinkEffect(state, userId, effectDef, itemName, explicitTargetId);

    default:
      return assertNever(effectDef.type);
  }
}

/** Parameters for the canonical Tier 1 consumable activation SPOC (`activateConsumableItem`). */
export interface ActivateConsumableItemParams {
  readonly userId: EntityId;
  readonly targetActorId?: EntityId | undefined;
  readonly itemEntityId: EntityId;
  readonly verb: 'apply' | 'drink' | 'eat';
  readonly consumeCharges?: boolean | undefined;
  readonly identifyPolicy?: 'always' | 'player_only' | undefined;
  readonly logMessageMode: 'inventory' | 'apply' | 'silent';
}

/** Structured outcome returned by `activateConsumableItem`. */
export interface ActivateConsumableItemResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly blockedByBudget?: boolean | undefined;
  readonly reason?: string | undefined;
  readonly events?: GameEvent[] | undefined;
}

/**
 * Canonical Tier 1 consumable item activation SPOC (`M254a`, `B8`, Rule #22).
 * Enforces Validate (read-only activation budget) → Execute (identify, log, `applyItemEffect`,
 * `onItemConsumed`) → Commit (`commitItemActivationBudget`, `consumeItemChargeOrRemove`).
 *
 * @param state Current immutable GameState.
 * @param params Activation target, verb, charge-consumption flag, and logging mode.
 * @returns Updated GameState and structured execution/block outcome.
 */
export function activateConsumableItem(
  state: GameState,
  params: ActivateConsumableItemParams
): ActivateConsumableItemResult {
  const itemComp = getComponent(state, params.itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return { state, success: false };

  const itemDef = state.campaign.items[itemComp.itemId];
  const isIdentified = state.identifiedItems.has(itemComp.itemId);
  const initialItemName = isIdentified
    ? (itemDef?.name ?? itemComp.itemId)
    : (state.itemUnidentifiedNames.get(itemComp.itemId) ?? itemDef?.unidentifiedName ?? itemComp.itemId);

  if (!itemDef?.consumable) {
    return {
      state,
      success: false,
      reason: `The ${initialItemName} cannot be used directly. Try equipping it.`
    };
  }

  const effectDef = state.campaign.effects[itemDef.consumable.effectId];
  const budgetDef = itemDef.activationBudget ?? effectDef?.activationBudget;
  if (budgetDef) {
    const budgetCheck = validateItemActivationBudget(state, params.itemEntityId, budgetDef);
    if (!budgetCheck.allowed) {
      return {
        state,
        success: false,
        blockedByBudget: true,
        reason: budgetCheck.reason ?? `The ${initialItemName} cannot be activated right now.`
      };
    }
  }

  let nextState = state;
  const isPlayer = isPlayerEntity(nextState, params.userId);
  const identifyPolicy = params.identifyPolicy ?? 'always';
  if (!isIdentified && (identifyPolicy === 'always' || isPlayer)) {
    const newIdentifiedSet = new Set(nextState.identifiedItems);
    newIdentifiedSet.add(itemComp.itemId);
    nextState = { ...nextState, identifiedItems: newIdentifiedSet };
  }

  const itemNameFinal =
    (nextState.identifiedItems.has(itemDef.id) ? itemDef.name : nextState.itemUnidentifiedNames.get(itemDef.id)) ??
    itemDef.unidentifiedName ??
    itemDef.name;

  if (params.logMessageMode === 'inventory') {
    const userName = isPlayer ? 'You' : resolveEntityDisplayName(nextState, params.userId, 'Something');
    const verbWord = isPlayer ? 'use' : 'uses';
    nextState = addMessage(nextState, `${userName} ${verbWord} the ${itemNameFinal}.`, MessageLogCategory.System);
  } else if (params.logMessageMode === 'apply') {
    if (isPlayer) {
      nextState = addMessage(nextState, `You use the ${itemNameFinal}.`, MessageLogCategory.System);
    } else {
      const actorPos = getComponent(nextState, params.userId, ComponentType.Position) as PositionComponent | undefined;
      if (actorPos && isTileKeyInFov(nextState, actorPos.x, actorPos.y, actorPos.z ?? 0)) {
        const actorName = resolveEntityDisplayName(nextState, params.userId, 'Someone');
        nextState = addMessage(nextState, `${actorName} uses ${itemNameFinal}.`, MessageLogCategory.System);
      }
    }
  }

  const explicitTargetId = params.targetActorId;
  const resolvedTargetId = explicitTargetId ?? params.userId;

  nextState = applyItemEffect(nextState, params.userId, itemDef.consumable.effectId, itemNameFinal, explicitTargetId, {
    itemEntityId: params.itemEntityId,
    ...(itemDef.category !== undefined ? { itemCategory: itemDef.category } : {})
  });

  nextState =
    getActiveRuleset(nextState).onItemConsumed?.(nextState, {
      consumerId: params.userId,
      targetId: resolvedTargetId,
      itemEntityId: params.itemEntityId,
      verb: params.verb
    }) ?? nextState;

  if (budgetDef) {
    const committedBudget = commitItemActivationBudget(nextState, params.itemEntityId, budgetDef);
    nextState = committedBudget.state;
  }

  if (params.consumeCharges !== false) {
    const latestItemComp =
      (getComponent(nextState, params.itemEntityId, ComponentType.Item) as ItemComponent | undefined) ?? itemComp;
    const hasExplicitFiniteCharges = latestItemComp.charges !== undefined || itemDef.consumable.charges !== undefined;
    if (!budgetDef || hasExplicitFiniteCharges) {
      nextState = consumeItemChargeOrRemove(nextState, params.userId, params.itemEntityId, {
        fallbackInitialCharges: itemDef.consumable.charges ?? 1
      }).state;
    }
  }

  return {
    state: nextState,
    success: true,
    events: [{ type: GameEventType.ItemUsed, entityId: params.userId, itemId: params.itemEntityId }]
  };
}

/**
 * Processes a UseItem intent by delegating to `activateConsumableItem`.
 *
 * @param state The current GameState.
 * @param entityId The entity using the item.
 * @param itemIndex The index of the item in the entity's inventory array.
 * @returns The updated GameState.
 */
export function processUseItemIntent(
  state: GameState,
  entityId: EntityId,
  itemIndex: number
): { state: GameState; success: boolean; reason?: string | undefined; events?: GameEvent[] } {
  const inventory = getComponent(state, entityId, ComponentType.Inventory);
  if (!inventory) return { state, success: false };

  const itemEntityId = inventory.items[itemIndex];
  if (itemEntityId === undefined) return { state, success: false };

  const res = activateConsumableItem(state, {
    userId: entityId,
    itemEntityId,
    verb: 'apply',
    consumeCharges: true,
    logMessageMode: 'inventory'
  });

  if (!res.success) {
    return {
      state: res.reason ? addMessage(res.state, res.reason, MessageLogCategory.System) : res.state,
      success: false,
      ...(res.reason !== undefined ? { reason: res.reason } : {})
    };
  }

  return {
    state: res.state,
    success: true,
    ...(res.events !== undefined ? { events: res.events } : {})
  };
}

/**
 * Processes a UseAbility intent (typically from AI or innate/item abilities).
 * Follows Rule #22 (Validate → Execute → Commit): validates activation budget read-only,
 * executes the ruleset or Console resolver on clean state, and commits budget only when the
 * ability actually executed (never on failure or when merely opening targeting/modal UI).
 */
export function processUseAbilityIntent(
  state: GameState,
  intent: UseAbilityIntent
): { state: GameState; success: boolean; reason?: string | undefined } {
  const effectDef = state.campaign.effects[intent.effectId];
  const budgetDef = intent.activationBudget ?? effectDef?.activationBudget;
  const budgetKey = budgetDef ? (budgetDef.budgetId ?? `${intent.effectId}:${intent.abilityName}`) : undefined;

  if (budgetDef && budgetKey !== undefined) {
    const budgetCheck = validateActorAbilityActivationBudget(state, intent.entityId, budgetKey, budgetDef);
    if (!budgetCheck.allowed) {
      const reason = budgetCheck.reason ?? `${intent.abilityName} cannot be used right now.`;
      return {
        state: addMessage(state, reason, MessageLogCategory.System),
        success: false,
        reason
      };
    }
  }

  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.resolveUseAbility) {
    const rulesetOutcome = activeRuleset.resolveUseAbility(state, intent);
    if (rulesetOutcome !== null) {
      if (!rulesetOutcome.success) {
        return { state: rulesetOutcome.state, success: false };
      }
      const openedSelectionUi =
        (rulesetOutcome.state.targetingMode !== undefined && state.targetingMode === undefined) ||
        (rulesetOutcome.state.uiMode === UIMode.CartridgeModal && state.uiMode !== UIMode.CartridgeModal);
      const committedState =
        budgetDef && budgetKey !== undefined && !openedSelectionUi
          ? commitActorAbilityActivationBudget(rulesetOutcome.state, intent.entityId, budgetKey, budgetDef).state
          : rulesetOutcome.state;
      return { state: committedState, success: true };
    }
  }

  if (!effectDef) {
    const reason = `Unknown effect: ${intent.effectId}`;
    return {
      state: addMessage(state, reason, MessageLogCategory.System),
      success: false,
      reason
    };
  }

  const isPlayer = isPlayerEntity(state, intent.entityId);
  const userName = isPlayer ? 'You' : resolveEntityDisplayName(state, intent.entityId, 'Something');
  const verb = isPlayer ? 'cast' : 'casts';
  let nextState = addMessage(state, `${userName} ${verb} ${intent.abilityName}.`, MessageLogCategory.System);

  nextState = applyItemEffect(nextState, intent.entityId, intent.effectId, intent.abilityName);

  if (budgetDef && budgetKey !== undefined) {
    nextState = commitActorAbilityActivationBudget(nextState, intent.entityId, budgetKey, budgetDef).state;
  }

  if (intent.cooldown && intent.cooldown > 0) {
    const aiComponent = getComponent(nextState, intent.entityId, ComponentType.AI);
    if (aiComponent) {
      const currentCooldowns = aiComponent.cooldowns ?? {};
      const newCooldowns = { ...currentCooldowns, [intent.effectId]: intent.cooldown };
      nextState = addComponent(nextState, intent.entityId, { ...aiComponent, cooldowns: newCooldowns });
    }
  }

  return { state: nextState, success: true };
}
