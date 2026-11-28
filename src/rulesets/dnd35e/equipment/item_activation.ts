import { CONSOLE_EFFECT_ID_PREFIX } from '../../../constants/protocol_keys.constants.ts';
import { addComponent, consumeResourcePool, getComponent, resolveEntityDisplayName } from '../../../core/ecs.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ItemOverlayEntry,
  type ResourcePoolComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import {
  consumeMoveActionFromBudget,
  consumeStandardActionFromBudget,
  createRoundActionBudget,
  grantExtraActionToBudget
} from '../action_economy.ts';
import {
  getDnD35EntityData,
  getDnD35ItemDefinition,
  getDnD35ItemsRegistry,
  setDnD35EntityData
} from '../srd_registry.ts';
import type { DnD35ActionBudget, StatModifier } from '../types/dnd35e.types.ts';
import {
  type DnD35ActivatedAbilityDescriptor,
  type DnD35ItemDefinition,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { collectItemEnhancementIds, resolveEffectiveItemDefinition } from './item_inheritance.ts';

const DEFAULT_ITEM_OVERLAY_TURNS = 5;

/** Resolved item ability descriptor paired with its optional owning `ResourcePool` config. */
export interface ResolvedItemAbilityMatch {
  readonly itemComp: ItemComponent;
  readonly itemDef: DnD35ItemDefinition;
  readonly ability: DnD35ActivatedAbilityDescriptor;
  readonly resourcePool?: NonNullable<DnD35ItemDefinition['effectBundle']>['resourcePool'] | undefined;
}

/** Looks up an activated ability descriptor and its resource pool on an item or its enhancements. */
export function resolveItemAbilityDescriptor(
  state: GameState,
  itemEntityId: EntityId,
  abilityId: string
): ResolvedItemAbilityMatch | undefined {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const rawDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
  if (!itemComp || !rawDef) return undefined;
  const itemDef = resolveEffectiveItemDefinition(rawDef, getDnD35ItemsRegistry(state.campaign), itemComp);

  if (itemDef.effectBundle) {
    const found = itemDef.effectBundle.activatedAbilities.find((a) => a.abilityId === abilityId);
    if (found) {
      return {
        itemComp,
        itemDef,
        ability: found,
        ...(itemDef.effectBundle.resourcePool ? { resourcePool: itemDef.effectBundle.resourcePool } : {})
      };
    }
  }

  const enhReg = getDnD35SystemContent(state.campaign)?.itemEnhancements ?? {};
  const enhIds = collectItemEnhancementIds(itemDef, itemComp);
  for (const enhId of enhIds) {
    const bundle = enhReg[enhId]?.effectBundle;
    if (!bundle) continue;
    const found = bundle.activatedAbilities.find((a) => a.abilityId === abilityId);
    if (found) {
      return {
        itemComp,
        itemDef,
        ability: found,
        ...(bundle.resourcePool ? { resourcePool: bundle.resourcePool } : {})
      };
    }
  }

  return undefined;
}

function consumeAbilityActionFromBudget(
  budget: DnD35ActionBudget,
  actionCost: DnD35ActivatedAbilityDescriptor['actionCost']
): { readonly allowed: boolean; readonly budget: DnD35ActionBudget } {
  switch (actionCost) {
    case 'free':
    case 'none':
      return { allowed: true, budget };
    case 'swift':
    case 'immediate':
      if (budget.swiftRemaining < 1) return { allowed: false, budget };
      return {
        allowed: true,
        budget: { ...budget, swiftRemaining: budget.swiftRemaining - 1, hasActedThisRound: true }
      };
    case 'move':
      return consumeMoveActionFromBudget(budget);
    case 'standard':
      return consumeStandardActionFromBudget(budget);
    case 'full_round':
      if (budget.standardRemaining < 1 || budget.moveRemaining < 1) return { allowed: false, budget };
      return {
        allowed: true,
        budget: {
          ...budget,
          standardRemaining: budget.standardRemaining - 1,
          moveRemaining: budget.moveRemaining - 1,
          hasActedThisRound: true
        }
      };
  }
}

/**
 * Activates a declarative item or enhancement ability (e.g. *Belt of Battle* action grants or *Blurring* armor),
 * consuming action budget + item `ResourcePoolComponent` charges and applying granted budget actions or overlays.
 */
export function activateEquippedItemAbility(
  state: GameState,
  actorId: EntityId,
  itemEntityId: EntityId,
  abilityId: string
): { readonly state: GameState; readonly success: boolean } {
  const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const isEquipped = eq?.slots.some((s) => s.equippedItem === itemEntityId) ?? false;
  const isCarried = inv?.items.includes(itemEntityId) ?? false;
  if (!isEquipped && !isCarried) {
    return {
      state: addMessage(state, 'You do not possess that item.', MessageLogCategory.System),
      success: false
    };
  }

  const match = resolveItemAbilityDescriptor(state, itemEntityId, abilityId);
  if (!match) {
    return { state: addMessage(state, 'Item ability is unavailable.', MessageLogCategory.System), success: false };
  }

  let nextState = state;
  const { itemComp, ability, resourcePool } = match;
  const itemName = resolveEntityDisplayName(nextState, itemEntityId, match.itemDef.name);

  const dndData = getDnD35EntityData(nextState, actorId);
  let nextBudget = dndData.actionBudget;
  if (nextState.engineMode === EngineMode.TurnBased) {
    const activeBudget = dndData.actionBudget ?? createRoundActionBudget({ dexModifier: 0 });
    const actRes = consumeAbilityActionFromBudget(activeBudget, ability.actionCost);
    if (!actRes.allowed) {
      return {
        state: addMessage(
          nextState,
          `${ability.name}: Required ${ability.actionCost} action unavailable.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    nextBudget = actRes.budget;
  }

  const poolId = ability.usageLimitPoolId ?? resourcePool?.poolId;
  const chargeCost = ability.chargeCost ?? 1;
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
    const spent = consumeResourcePool(nextState, itemEntityId, poolId, chargeCost);
    if (!spent.allowed) {
      return {
        state: addMessage(
          nextState,
          `${itemName}: Insufficient charges for ${ability.name}.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    nextState = spent.state;
  }

  if (ability.grantBudgetAction) {
    const budgetBase = nextBudget ?? createRoundActionBudget({ dexModifier: 0 });
    nextBudget = grantExtraActionToBudget(budgetBase, ability.grantBudgetAction);
  }
  if (nextBudget !== undefined) {
    nextState = setDnD35EntityData(nextState, actorId, {
      ...getDnD35EntityData(nextState, actorId),
      actionBudget: nextBudget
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

  return {
    state: addMessage(nextState, `Activated ${itemName}: ${ability.name}.`, MessageLogCategory.System),
    success: true
  };
}
