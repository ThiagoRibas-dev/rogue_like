import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { spawnField } from '../../../systems/field.system.ts';
import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { consumeItemChargeOrRemove } from '../../../systems/inventory/item_charges.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import type { ItemDefinition } from '../../../types/campaign/item.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InteractionChain,
  type ItemComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Default SRD footwear armor bonus (`+2` for shoes or boots). */
const DEFAULT_FOOTWEAR_ARMOR_BONUS = 2;

/** Default field duration in turns when `ItemDefinition.deployment.duration` is omitted. */
const DEFAULT_DEPLOYED_FIELD_DURATION_TURNS = 20;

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
 * Delegates canonically to Tier 1 `consumeItemChargeOrRemove`.
 */
export function consumeOneChargeOrDestroyActorItem(
  state: GameState,
  actorId: EntityId,
  itemEntityId: EntityId
): GameState {
  const res = consumeItemChargeOrRemove(state, actorId, itemEntityId, { count: 1, onDepleted: 'destroy' });
  if (!res.depleted) return res.state;
  const equip = getComponent(res.state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equip && equip.slots.some((s) => s.equippedItem === itemEntityId)) {
    return addComponent(res.state, actorId, {
      ...equip,
      slots: equip.slots.map((s) => (s.equippedItem === itemEntityId ? { ...s, equippedItem: null } : s))
    });
  }
  return res.state;
}

/** Resolves an item's declared deployment specification strictly from `itemDef.deployment`. */
export function resolveItemDeploymentSpec(
  itemDef: Pick<ItemDefinition, 'deployment'> | undefined
): { readonly fieldId: string; readonly duration: number } | undefined {
  if (!itemDef?.deployment?.fieldId) return undefined;
  return {
    fieldId: itemDef.deployment.fieldId,
    duration: itemDef.deployment.duration ?? DEFAULT_DEPLOYED_FIELD_DURATION_TURNS
  };
}

/** Returns whether an item carries a declarative `deployment.fieldId` configuration. */
export function isDeployableFieldItem(itemDef: Pick<ItemDefinition, 'deployment'> | undefined): boolean {
  return resolveItemDeploymentSpec(itemDef) !== undefined;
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
  const deploySpec = resolveItemDeploymentSpec(mergedDef);
  if (!deploySpec) return { state, success: false };

  const { fieldId, duration } = deploySpec;
  if (!state.campaign.fields[fieldId]) {
    return {
      state: addMessage(
        state,
        `Cannot deploy ${itemComp.itemId}: unknown field "${fieldId}".`,
        MessageLogCategory.System
      ),
      success: false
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

  const [spawnedState] = spawnField(state, fieldId, targetX, targetY, 1, duration, undefined, deployChain);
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
