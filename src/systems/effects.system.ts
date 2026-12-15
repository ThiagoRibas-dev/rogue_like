import { DEFAULT_MAX_SATIATION, MIN_NEED_VALUE, NeedRecoveryDriver } from '../constants/personality.constants.ts';
import { CONSOLE_EFFECT_TAG } from '../constants/protocol_keys.constants.ts';
import { getComponent, removeEntity, addComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import {
  ComponentType,
  type InventoryComponent,
  type ItemComponent,
  type DamageComponent,
  type DamageInstance,
  type NeedMeterState,
  type NeedsComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { ItemEffectActivationContext } from '../types/ruleset.types.ts';
import { assertNever } from '../utils/assert.ts';
import { getEffectiveStats } from '../utils/stats.ts';
import { applyHealingWithDelayedBuffer } from './delayed_damage.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { GameEventType, type GameEvent } from '../types/events.types.ts';
import type { UseAbilityIntent } from '../types/intents/combat.intents.ts';
import {
  matchesTargetFilters,
  resolveDamageNearestEffect,
  resolveDamageAreaEffect,
  resolveApplyStatusEffect
} from './effects/spatial_effects.ts';
import { consumeActorAbilityActivationBudget, consumeItemActivationBudget } from './effects/activation_budget.ts';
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
      const fighter = getComponent(state, userId, ComponentType.Fighter);
      if (!fighter) return state;

      const { maxHp } = getEffectiveStats(state, userId);
      const healRes = applyHealingWithDelayedBuffer(state, userId, effectDef.value, maxHp);
      const totalRestored = healRes.hpRestored + healRes.bufferReduced;
      if (totalRestored <= 0) {
        return addMessage(
          state,
          `You drink the ${itemName}, but you are already at full health.`,
          MessageLogCategory.System
        );
      }

      const targetName = isPlayerEntity(healRes.state, userId)
        ? 'You'
        : resolveEntityDisplayName(healRes.state, userId, 'Something');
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

      const existingDamageComp = getComponent(nextState, explicitTargetId, ComponentType.Damage) as
        DamageComponent | undefined;
      const damageInstance: DamageInstance = {
        amount: effectDef.value,
        sourceEntityId: userId,
        tags: [CONSOLE_EFFECT_TAG.Spell, CONSOLE_EFFECT_TAG.Magic]
      };

      if (existingDamageComp) {
        const newDamageComp = { ...existingDamageComp, instances: [...existingDamageComp.instances, damageInstance] };
        return addComponent(nextState, explicitTargetId, newDamageComp);
      } else {
        const newDamageComp: DamageComponent = { type: ComponentType.Damage, instances: [damageInstance] };
        return addComponent(nextState, explicitTargetId, newDamageComp);
      }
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

/**
 * Processes a UseItem intent.
 * Looks up the item's consumable effect, applies it, and removes the item from inventory
 * (decrementing charges if > 1, removing entity entirely if charges reach 0, or preserving
 * items governed by a calendar `activationBudget`).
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

  const itemComp = getComponent(state, itemEntityId, ComponentType.Item);
  if (!itemComp) return { state, success: false };

  const def = state.campaign.items[itemComp.itemId];
  const isIdentified = state.identifiedItems.has(itemComp.itemId);
  const itemName = isIdentified
    ? def?.name
    : (state.itemUnidentifiedNames.get(itemComp.itemId) ?? def?.unidentifiedName ?? itemComp.itemId);

  if (!def?.consumable) {
    return {
      state: addMessage(state, `The ${itemName} cannot be used directly. Try equipping it.`, MessageLogCategory.System),
      success: false
    };
  }

  let nextState = state;
  const effectDef = nextState.campaign.effects[def.consumable.effectId];
  const budgetDef = def.activationBudget ?? effectDef?.activationBudget;
  if (budgetDef) {
    const budgetRes = consumeItemActivationBudget(nextState, itemEntityId, budgetDef);
    nextState = budgetRes.state;
    if (!budgetRes.allowed) {
      const reason = budgetRes.reason ?? `The ${itemName ?? def.name} cannot be activated right now.`;
      return {
        state: addMessage(nextState, reason, MessageLogCategory.System),
        success: false,
        reason
      };
    }
  }

  if (!isIdentified) {
    const newIdentifiedSet = new Set(nextState.identifiedItems);
    newIdentifiedSet.add(itemComp.itemId);
    nextState = { ...nextState, identifiedItems: newIdentifiedSet };
  }

  const itemNameFinal =
    (nextState.identifiedItems.has(def.id) ? def.name : nextState.itemUnidentifiedNames.get(def.id)) ??
    def.unidentifiedName ??
    def.name;

  const isPlayer = isPlayerEntity(state, entityId);
  const userName = isPlayer ? 'You' : resolveEntityDisplayName(state, entityId, 'Something');
  const verb = isPlayer ? 'use' : 'uses';
  nextState = addMessage(nextState, `${userName} ${verb} the ${itemNameFinal}.`, MessageLogCategory.System);

  nextState = applyItemEffect(nextState, entityId, def.consumable.effectId, itemNameFinal, undefined, {
    itemEntityId,
    ...(def.category !== undefined ? { itemCategory: def.category } : {})
  });

  const latestItemComp =
    (getComponent(nextState, itemEntityId, ComponentType.Item) as ItemComponent | undefined) ?? itemComp;
  const hasExplicitFiniteCharges = latestItemComp.charges !== undefined || def.consumable.charges !== undefined;

  if (!budgetDef || hasExplicitFiniteCharges) {
    const remainingCharges = (latestItemComp.charges ?? def.consumable.charges ?? 1) - 1;

    if (remainingCharges <= 0) {
      const nextInventory: InventoryComponent = {
        ...inventory,
        items: inventory.items.filter((_, i) => i !== itemIndex)
      };
      nextState = addComponent(nextState, entityId, nextInventory);
      nextState = removeEntity(nextState, itemEntityId);
    } else {
      const nextItemComp: ItemComponent = { ...latestItemComp, charges: remainingCharges };
      nextState = addComponent(nextState, itemEntityId, nextItemComp);
    }
  }

  return {
    state: nextState,
    success: true,
    events: [{ type: GameEventType.ItemUsed, entityId, itemId: itemEntityId }]
  };
}

/**
 * Processes a UseAbility intent (typically from AI or innate/item abilities).
 * Re-uses applyItemEffect but doesn't require an actual Item entity.
 */
export function processUseAbilityIntent(
  state: GameState,
  intent: UseAbilityIntent
): { state: GameState; success: boolean; reason?: string | undefined } {
  const effectDef = state.campaign.effects[intent.effectId];
  const budgetDef = intent.activationBudget ?? effectDef?.activationBudget;
  let workingState = state;
  if (budgetDef) {
    const budgetKey = budgetDef.budgetId ?? `${intent.effectId}:${intent.abilityName}`;
    const budgetRes = consumeActorAbilityActivationBudget(workingState, intent.entityId, budgetKey, budgetDef);
    workingState = budgetRes.state;
    if (!budgetRes.allowed) {
      const reason = budgetRes.reason ?? `${intent.abilityName} cannot be used right now.`;
      return {
        state: addMessage(workingState, reason, MessageLogCategory.System),
        success: false,
        reason
      };
    }
  }

  const activeRuleset = getActiveRuleset(workingState);
  if (activeRuleset.resolveUseAbility) {
    const rulesetOutcome = activeRuleset.resolveUseAbility(workingState, intent);
    if (rulesetOutcome !== null) {
      return { state: rulesetOutcome.state, success: rulesetOutcome.success };
    }
  }

  const isPlayer = isPlayerEntity(workingState, intent.entityId);
  const userName = isPlayer ? 'You' : resolveEntityDisplayName(workingState, intent.entityId, 'Something');
  const verb = isPlayer ? 'cast' : 'casts';
  let nextState = addMessage(workingState, `${userName} ${verb} ${intent.abilityName}.`, MessageLogCategory.System);

  nextState = applyItemEffect(nextState, intent.entityId, intent.effectId, intent.abilityName);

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
