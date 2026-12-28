import { CONSOLE_EFFECT_ID_PREFIX } from '../../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ItemOverlayEntry,
  type PositionComponent,
  type ResourcePoolComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { consumeActionCostFromBudget, createRoundActionBudget, grantExtraActionToBudget } from '../action_economy.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import { activateItemSpecialAttacks } from '../combat/breath_weapon_resolver.ts';
import { executeDnD35eSpellCast } from '../magic/spell_cast_resolver.ts';
import { resolveItemAbilityDescriptor, type ResolvedItemAbilityMatch } from './item_ability_lookup.ts';

export { resolveItemAbilityDescriptor, type ResolvedItemAbilityMatch };

const DEFAULT_ITEM_OVERLAY_TURNS = 5;

/**
 * Activates a declarative item or enhancement ability (e.g. *Belt of Battle* action grants or *Blurring* armor),
 * consuming action budget + item `ResourcePoolComponent` charges and applying granted budget actions or overlays.
 */
export function activateEquippedItemAbility(
  state: GameState,
  actorId: EntityId,
  itemEntityId: EntityId,
  abilityId: string,
  targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined }
): { readonly state: GameState; readonly success: boolean } {
  // 1. VALIDATE (read-only checks against clean `state` — zero state mutations before fallible steps succeed)
  const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const isEquipped = eq?.slots.some((s) => s.equippedItem === itemEntityId) ?? false;
  const isCarried = inv?.items.includes(itemEntityId) ?? false;
  if (!isEquipped && !isCarried) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Not Carried',
        logMessage: 'You do not possess that item.'
      }),
      success: false
    };
  }

  const match = resolveItemAbilityDescriptor(state, itemEntityId, abilityId);
  if (!match) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Unavailable',
        logMessage: 'Item ability is unavailable.'
      }),
      success: false
    };
  }

  const { itemComp, ability, resourcePool } = match;
  const itemName = resolveEntityDisplayName(state, itemEntityId, match.itemDef.name);

  const dndData = getDnD35EntityData(state, actorId);
  let validatedNextBudget = dndData.actionBudget;
  if (state.engineMode === EngineMode.TurnBased) {
    const activeBudget = dndData.actionBudget ?? createRoundActionBudget({ dexModifier: 0 });
    const actRes = consumeActionCostFromBudget(activeBudget, ability.actionCost);
    if (!actRes.allowed) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: actRes.shortLabel ?? 'No Action',
          logMessage: `${ability.name}: Required ${ability.actionCost} action unavailable.`
        }),
        success: false
      };
    }
    validatedNextBudget = actRes.budget;
  }

  const poolId = ability.usageLimitPoolId ?? resourcePool?.poolId;
  const chargeCost = ability.chargeCost ?? 1;
  if (poolId !== undefined) {
    const existingPools = getComponent(state, itemEntityId, ComponentType.ResourcePool) as
      ResourcePoolComponent | undefined;
    const existingPool = existingPools?.pools[poolId];
    const availableCharges =
      existingPool !== undefined
        ? existingPool.current
        : resourcePool && resourcePool.poolId === poolId
          ? resourcePool.maxBase
          : 0;
    const maxCharges = existingPool?.max ?? resourcePool?.maxBase ?? chargeCost;
    if (availableCharges < chargeCost) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: `${availableCharges}/${maxCharges} Charges`,
          logMessage: `${itemName}: Insufficient charges for ${ability.name}.`
        }),
        success: false
      };
    }
  }

  let resolvedSpellTarget: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  if (ability.spellLikeSpellId !== undefined) {
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    resolvedSpellTarget =
      targetPos ??
      (actorPos ? { x: actorPos.x, y: actorPos.y, ...(actorPos.z !== undefined ? { z: actorPos.z } : {}) } : undefined);
    if (resolvedSpellTarget === undefined) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Target',
          logMessage: `${ability.name}: Unable to resolve a valid target position.`
        }),
        success: false
      };
    }
  }

  // 2. EXECUTE fallible effect(s) against clean `state` before committing costs
  let nextState = state;
  if (ability.spellLikeSpellId !== undefined && resolvedSpellTarget !== undefined) {
    const castRes = executeDnD35eSpellCast(nextState, actorId, resolvedSpellTarget, {
      classId: 'item_sla',
      spellId: ability.spellLikeSpellId,
      isSpellLikeAbility: true,
      bypassSlotSpend: true,
      bypassActionCost: true,
      ...(ability.spellLikeCasterLevel !== undefined ? { casterLevelOverride: ability.spellLikeCasterLevel } : {})
    });
    if (!castRes.success) {
      return castRes;
    }
    nextState = castRes.state;
  }

  // 3. COMMIT costs & non-fallible side effects only after all fallible steps succeed
  if (poolId !== undefined) {
    let itemPools = getComponent(nextState, itemEntityId, ComponentType.ResourcePool) as
      ResourcePoolComponent | undefined;
    if (!itemPools?.pools[poolId] && resourcePool && resourcePool.poolId === poolId) {
      itemPools = {
        type: ComponentType.ResourcePool,
        pools: {
          ...(itemPools?.pools ?? {}),
          [poolId]: {
            current: resourcePool.maxBase,
            max: resourcePool.maxBase,
            resetOnRest: resourcePool.refreshCycle === 'rest_8h' || resourcePool.refreshCycle === 'short_rest',
            label: match.itemDef.name,
            refreshCycle: resourcePool.refreshCycle,
            ...(resourcePool.actionCost !== undefined ? { actionCost: resourcePool.actionCost } : {})
          }
        }
      };
      nextState = addComponent(nextState, itemEntityId, itemPools);
    }
    nextState = consumeResourcePool(nextState, itemEntityId, poolId, chargeCost).state;
  }

  let committedBudget = validatedNextBudget;
  if (ability.grantBudgetAction) {
    const budgetBase = committedBudget ?? createRoundActionBudget({ dexModifier: 0 });
    committedBudget = grantExtraActionToBudget(budgetBase, ability.grantBudgetAction);
  }
  if (committedBudget !== undefined) {
    nextState = setDnD35EntityData(nextState, actorId, {
      ...getDnD35EntityData(nextState, actorId),
      actionBudget: committedBudget
    });
  }

  if ((ability.grantedOverlayModifiers?.length ?? 0) > 0 || (ability.grantedOverlayTags?.length ?? 0) > 0) {
    const latestComp =
      (getComponent(nextState, itemEntityId, ComponentType.Item) as ItemComponent | undefined) ?? itemComp;
    const mods: StatModifier[] = (ability.grantedOverlayModifiers ?? []).map((m) => ({
      targetStat: m.target as StatModifier['targetStat'],
      value: m.value,
      bonusType: m.type,
      sourceId: `${CONSOLE_EFFECT_ID_PREFIX.ItemAbility}${ability.abilityId}:${m.id}`,
      sourcePath: `item:${itemComp.itemId}/ability:${ability.abilityId}/${m.id}`,
      origin: 'su',
      ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
      ...(m.condition !== undefined ? { condition: m.condition } : {})
    }));
    const overlay: ItemOverlayEntry = {
      overlayId: `ability:${ability.abilityId}`,
      sourceId: ability.abilityId,
      sourcePath: `item:${itemComp.itemId}/ability:${ability.abilityId}`,
      applierId: actorId,
      remainingTurns: ability.grantedOverlayTurns ?? DEFAULT_ITEM_OVERLAY_TURNS,
      ...(ability.grantedOverlayTags?.length ? { grantedTags: ability.grantedOverlayTags } : {}),
      ...(mods.length > 0 ? { statModifiers: mods } : {})
    };
    const nextOverlays = [...(latestComp.itemOverlays ?? []).filter((o) => o.sourceId !== ability.abilityId), overlay];
    nextState = addComponent(nextState, itemEntityId, { ...latestComp, itemOverlays: nextOverlays });
  }

  if (match.itemDef.specialAttacks?.some((u) => u.trigger === 'on_activate')) {
    nextState = activateItemSpecialAttacks(nextState, actorId, itemEntityId, match.itemDef, 'on_activate');
  }

  return {
    state: addMessage(nextState, `Activated ${itemName}: ${ability.name}.`, MessageLogCategory.System),
    success: true
  };
}
