import { addComponent, getComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { spawnField } from '../../../systems/field.system.ts';
import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import type { ItemDefinition } from '../../../types/campaign/item.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InteractionChain,
  type InventoryComponent,
  type ItemComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Default SRD footwear armor bonus (`+2` for shoes or boots). */
const DEFAULT_FOOTWEAR_ARMOR_BONUS = 2;

export function resolveMergedItemDefinition(
  state: Readonly<GameState>,
  itemComp: ItemComponent
): ItemDefinition | undefined {
  const sysItems = getDnD35SystemContent(state.campaign)?.items;
  const campaignDef = state.campaign.items[itemComp.itemId];
  const rawSysDef = sysItems?.[itemComp.itemId];
  const sysDef = rawSysDef && sysItems ? resolveEffectiveItemDefinition(rawSysDef, sysItems, itemComp) : undefined;
  if (!campaignDef && !sysDef) return undefined;
  if (campaignDef && sysDef) {
    return {
      ...sysDef,
      ...campaignDef,
      tags: Array.from(new Set([...(sysDef.tags ?? []), ...(campaignDef.tags ?? [])]))
    };
  }
  return campaignDef ?? sysDef;
}

export function resolveItemTags(state: Readonly<GameState>, itemEntityId: EntityId): ReadonlyArray<string> {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return [];
  return resolveMergedItemDefinition(state, itemComp)?.tags ?? [];
}

export function isTargetCoatableWeaponOrAmmo(
  state: Readonly<GameState>,
  targetItemEntityId: EntityId,
  targetItem: ItemComponent
): boolean {
  const def = resolveMergedItemDefinition(state, targetItem);
  if (!def) return false;
  const tags = def.tags ?? [];
  return (
    def.category === 'weapon' ||
    def.weaponStats !== undefined ||
    tags.includes('weapon') ||
    tags.includes('ammunition') ||
    tags.includes('ammo') ||
    def.equippable?.slot === 'main_hand' ||
    def.equippable?.slot === 'off_hand' ||
    def.equippable?.slot === 'two_handed' ||
    def.equippable?.slot === 'ranged' ||
    def.equippable?.slot === 'hand' ||
    def.equippable?.slot === 'held' ||
    getComponent(state, targetItemEntityId, ComponentType.Coating) !== undefined
  );
}

/**
 * Consumes 1 charge of `itemEntityId` or removes it from `actorId`'s inventory/equipment and deletes the entity.
 */
export function consumeOneChargeOrDestroyActorItem(
  state: GameState,
  actorId: EntityId,
  itemEntityId: EntityId
): GameState {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return state;

  if (itemComp.charges !== undefined && itemComp.charges > 1) {
    return addComponent(state, itemEntityId, {
      ...itemComp,
      charges: itemComp.charges - 1
    });
  }

  let nextState = state;
  const inv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv && inv.items.includes(itemEntityId)) {
    nextState = addComponent(nextState, actorId, {
      ...inv,
      items: inv.items.filter((id) => id !== itemEntityId)
    });
  }

  const equip = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equip && equip.slots.some((s) => s.equippedItem === itemEntityId)) {
    nextState = addComponent(nextState, actorId, {
      ...equip,
      slots: equip.slots.map((s) => (s.equippedItem === itemEntityId ? { ...s, equippedItem: null } : s))
    });
  }

  return removeEntity(nextState, itemEntityId);
}

export function resolveFootwearArmorContribution(state: Readonly<GameState>, entityId: EntityId): number {
  const equip = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equip) return 0;
  let bonus = 0;
  for (const slot of equip.slots) {
    if (slot.slotType !== 'foot' || slot.equippedItem === null) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    const def = itemComp ? resolveMergedItemDefinition(state, itemComp) : undefined;
    const armorBonus =
      def?.equippable?.defenseBonus !== undefined && def.equippable.defenseBonus > 0
        ? def.equippable.defenseBonus
        : DEFAULT_FOOTWEAR_ARMOR_BONUS;
    bonus = Math.max(bonus, armorBonus);
  }
  return bonus;
}

export function addProneCondition(state: GameState, entityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, entityId);
  const current = dndData.conditions ?? [];
  if (current.includes('prone')) return state;
  return setDnD35EntityData(state, entityId, {
    ...dndData,
    conditions: [...current, 'prone' as DnD35ConditionId]
  });
}

/**
 * Deploys a tactical floor hazard item (`caltrops`, `marbles`, `oil_flask`, `smokestick`) onto `(x, y)` as an active field,
 * consuming 1 charge/unit of the deployed item from `actorId` and recording `InteractionChain` provenance.
 */
export function deployTacticalFloorHazardItem(
  state: GameState,
  actorId: EntityId,
  itemEntityId: EntityId,
  targetX: number,
  targetY: number,
  interaction?: InteractionChain,
  options?: { readonly skipConsume?: boolean | undefined }
): { readonly state: GameState; readonly success: boolean } {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return { state, success: false };

  const mergedDef = resolveMergedItemDefinition(state, itemComp);
  const tags = mergedDef?.tags ?? [];
  let fieldId = mergedDef?.deployment?.fieldId;
  let duration = mergedDef?.deployment?.duration ?? 20;

  if (!fieldId) {
    if (tags.includes('caltrops_hazard')) {
      fieldId = 'caltrops';
      duration = 100;
    } else if (tags.includes('marbles_hazard')) {
      fieldId = 'marbles';
      duration = 100;
    } else if (tags.includes('flammable_oil')) {
      fieldId = 'oil';
      duration = 50;
    } else if (tags.includes('smoke_emitter')) {
      fieldId = 'smoke';
      duration = 10;
    }
  }

  if (!fieldId) return { state, success: false };

  let nextState = state;
  if (!nextState.campaign.fields[fieldId]) {
    nextState = {
      ...nextState,
      campaign: {
        ...nextState.campaign,
        fields: {
          ...nextState.campaign.fields,
          [fieldId]: {
            id: fieldId,
            name: fieldId.replace(/_/g, ' '),
            glyph: fieldId === 'caltrops' ? '^' : fieldId === 'marbles' ? ':' : '~',
            fg: fieldId === 'caltrops' ? '#95a5a6' : fieldId === 'smoke' ? '#bdc3c7' : '#d35400',
            bg: 'transparent',
            blocksSight: fieldId === 'smoke'
          }
        }
      }
    };
  }

  const deployChain = appendInteractionFrame(
    interaction ??
      createInteractionChain(actorId, {
        kind: 'action',
        actionId: 'deploy_hazard',
        actorId
      }),
    {
      kind: 'item',
      itemEntityId,
      itemId: itemComp.itemId,
      role: 'deployed_source'
    }
  );

  const [spawnedState] = spawnField(nextState, fieldId, targetX, targetY, 1, duration, undefined, deployChain);
  const consumedState =
    options?.skipConsume === true
      ? spawnedState
      : consumeOneChargeOrDestroyActorItem(spawnedState, actorId, itemEntityId);
  return {
    state: addMessage(
      consumedState,
      `Deployed ${itemComp.itemId.replace(/_/g, ' ')} at (${targetX}, ${targetY}).`,
      MessageLogCategory.System
    ),
    success: true
  };
}
