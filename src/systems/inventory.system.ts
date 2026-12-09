import type { GameState, EntityId } from '../types/game-state.types.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ClueComponent,
  type PositionComponent
} from '../types/components.types.ts';
import { getComponent, addComponent, removeComponent, removeEntity, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { spawnItem } from '../core/ecs/ecs_item_promoter.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { GameEventType, type GameEvent } from '../types/events.types.ts';
import { processQuestEvent } from './quest.system.ts';
import type { ActionResult } from '../types/intents/intent.union.ts';
import { absorbCurrencyItemGrant, formatCurrency } from './currency.system.ts';
import {
  buildAnatomyEquipmentSlots,
  isEquipmentSlotBlocked,
  processEquipItemIntent,
  processUnequipItemIntent,
  type AnatomyBodyPlan
} from './inventory/equipment_slots.ts';

export type { AnatomyBodyPlan };
export { processEquipItemIntent, processUnequipItemIntent, buildAnatomyEquipmentSlots };

/** Structured overflow diagnostic emitted whenever granted items cannot fit in inventory and fall to the ground. */
export interface InventoryOverflowReport {
  readonly itemId: string;
  readonly itemName: string;
  readonly reason: 'slot_capacity' | 'weight_capacity';
  readonly droppedCount: number;
  readonly droppedAt?: { readonly x: number; readonly y: number; readonly z: number } | undefined;
}

/** Default maximum carry weight (lbs) when neither campaign nor ruleset declares a weight limit (`100`). */
const DEFAULT_MAX_CARRY_WEIGHT_LBS = 100;

/** Canonical slot and carry-weight capacity evaluation result (`M219`). */
export interface InventoryCapacityEvaluation {
  readonly usedSlots: number;
  readonly maxSlots: number;
  readonly currentWeightLbs: number;
  readonly maxWeightLbs: number;
  readonly canAccept: boolean;
  readonly rejectionReason?: 'over_slots' | 'over_weight' | undefined;
}

/**
 * Resolves carried inventory weight (lbs) for `entityId` across inventory and equipped slots without double-counting.
 */
function computeActorCarriedWeightLbs(state: Readonly<GameState>, entityId: EntityId): number {
  const inventory = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const counted = new Set<EntityId>();
  let totalWeight = 0;

  const addItemWeight = (itemEntityId: EntityId): void => {
    if (counted.has(itemEntityId)) return;
    counted.add(itemEntityId);
    const item = getComponent(state, itemEntityId, ComponentType.Item);
    if (!item) return;
    const def = state.campaign.items[item.itemId];
    totalWeight += def?.weight ?? 0;
  };

  for (const itemEntityId of inventory?.items ?? []) {
    addItemWeight(itemEntityId);
  }
  for (const slot of equipment?.slots ?? []) {
    if (slot.equippedItem !== null) {
      addItemWeight(slot.equippedItem);
    }
  }
  return totalWeight;
}

/**
 * Evaluates slot and weight capacity for `entityId` against `campaign.rules.inventory`,
 * equipped container bonuses (`carryBonus`, `carryWeightBonusLbs`), and `RulesetContract.resolveActorCarryWeightLimitLbs?`.
 *
 * @param state Readonly GameState.
 * @param entityId Target actor EntityId.
 * @param candidate Optional `{ itemDelta, weightDeltaLbs }` candidate addition to validate.
 * @returns Structured capacity evaluation including `canAccept` and optional `rejectionReason`.
 */
export function evaluateInventoryCapacity(
  state: Readonly<GameState>,
  entityId: EntityId,
  candidate?: { readonly itemDelta?: number | undefined; readonly weightDeltaLbs?: number | undefined }
): InventoryCapacityEvaluation {
  const inventory = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const invRules = state.campaign?.rules?.inventory;
  const capacityMode = invRules?.capacityMode ?? 'slots_and_weight';

  let carrySlotBonus = 0;
  let carryWeightBonusLbs = 0;
  for (const slot of equipment?.slots ?? []) {
    if (slot.equippedItem === null || isEquipmentSlotBlocked(slot)) continue;
    const item = getComponent(state, slot.equippedItem, ComponentType.Item);
    const def = item ? state.campaign.items[item.itemId] : undefined;
    carrySlotBonus += def?.equippable?.carryBonus ?? 0;
    carryWeightBonusLbs += def?.equippable?.carryWeightBonusLbs ?? 0;
  }

  const maxSlots = (inventory?.baseCapacity ?? 0) + carrySlotBonus;
  const usedSlots = inventory?.items.length ?? 0;

  const rulesetWeight = getActiveRuleset(state as GameState).resolveActorCarryWeightLimitLbs?.(state, entityId);
  const currentWeightLbs = rulesetWeight?.currentWeightLbs ?? computeActorCarriedWeightLbs(state, entityId);
  const baseMaxWeight = rulesetWeight?.maxWeightLbs ?? invRules?.defaultMaxWeightLbs ?? DEFAULT_MAX_CARRY_WEIGHT_LBS;
  const slotWeightBonus = carrySlotBonus * (invRules?.weightBonusPerCarrySlotLbs ?? 0);
  const maxWeightLbs = baseMaxWeight + carryWeightBonusLbs + slotWeightBonus;

  const itemDelta = candidate?.itemDelta ?? 0;
  const weightDeltaLbs = candidate?.weightDeltaLbs ?? 0;
  const nextSlots = usedSlots + itemDelta;
  const nextWeight = currentWeightLbs + weightDeltaLbs;

  let rejectionReason: 'over_slots' | 'over_weight' | undefined;
  if (capacityMode !== 'weight_only' && nextSlots > maxSlots) {
    rejectionReason = 'over_slots';
  } else if (
    capacityMode !== 'slots_only' &&
    invRules?.enforceWeightLimitOnPickup !== false &&
    nextWeight > maxWeightLbs
  ) {
    rejectionReason = 'over_weight';
  }

  return {
    usedSlots,
    maxSlots,
    currentWeightLbs,
    maxWeightLbs,
    canAccept: rejectionReason === undefined,
    ...(rejectionReason !== undefined ? { rejectionReason } : {})
  };
}

/**
 * Computes the effective inventory capacity for an entity by summing
 * the base capacity from InventoryComponent with any carry bonuses from equipped items.
 * This is the canonical "query time" approach — no mutation of base values.
 *
 * @param state The current GameState.
 * @param entityId The entity whose capacity to compute.
 * @returns The effective maximum number of items the entity can carry.
 */
export function getEffectiveCapacity(state: GameState, entityId: EntityId): number {
  return evaluateInventoryCapacity(state, entityId).maxSlots;
}

/**
 * Processes a PickUp intent.
 * Finds the first item entity at the actor's position, absorbs currency items directly into wallet,
 * or validates inventory capacity, removes PositionComponent, and adds to inventory.
 *
 * @param state The current GameState.
 * @param entityId The entity picking up the item.
 * @returns The updated GameState.
 */
export function processPickUpIntent(state: GameState, entityId: EntityId, targetItemEntityId?: EntityId): ActionResult {
  const pos = getComponent(state, entityId, ComponentType.Position);
  if (!pos) return { state, success: false, energyCost: 0 };

  const entitiesAtTile = getEntitiesAtPosition(state, pos.x, pos.y, pos.z ?? 0);

  let itemEntityId: EntityId | undefined;
  if (
    targetItemEntityId !== undefined &&
    targetItemEntityId !== entityId &&
    entitiesAtTile.includes(targetItemEntityId) &&
    getComponent(state, targetItemEntityId, ComponentType.Item) !== undefined
  ) {
    itemEntityId = targetItemEntityId;
  } else {
    for (const id of entitiesAtTile) {
      if (id !== entityId && getComponent(state, id, ComponentType.Item) !== undefined) {
        itemEntityId = id;
        break;
      }
    }
  }

  if (itemEntityId === undefined) {
    return {
      state: addMessage(state, 'There is nothing here to pick up.', MessageLogCategory.System),
      success: false,
      energyCost: 0
    };
  }

  const inventory = getComponent(state, entityId, ComponentType.Inventory);
  if (!inventory) return { state, success: false, energyCost: 0 };

  const itemComp = getComponent(state, itemEntityId, ComponentType.Item);
  if (!itemComp) return { state, success: false, energyCost: 0 };

  const def = state.campaign.items[itemComp.itemId];
  if (!def) return { state, success: false, energyCost: 0 };
  const itemName = resolveEntityDisplayName(state, itemEntityId, itemComp.itemId);

  if (def.currencyGrant) {
    const stackCount = itemComp.charges ?? 1;
    const totalCount = def.currencyGrant.amount * stackCount;
    const credit = absorbCurrencyItemGrant(state, entityId, def, stackCount);
    let nextState = removeComponent(credit.state, itemEntityId, ComponentType.Position);
    nextState = removeEntity(nextState, itemEntityId);
    if (isPlayerEntity(nextState, entityId)) {
      nextState = processQuestEvent(nextState, 'gather', itemComp.itemId, totalCount);
    }
    const formattedAmount = formatCurrency(credit.amountBaseUnits, credit.currencyCfg);
    return {
      state: addMessage(nextState, `You collect ${formattedAmount} (${itemName}).`, MessageLogCategory.System),
      success: true,
      energyCost: 100,
      events: [
        {
          type: GameEventType.ItemPickedUp,
          entityId,
          itemId: itemEntityId
        }
      ]
    };
  }

  const capCheck = evaluateInventoryCapacity(state, entityId, {
    itemDelta: 1,
    weightDeltaLbs: def.weight ?? 0
  });
  if (!capCheck.canAccept) {
    const msg =
      capCheck.rejectionReason === 'over_weight'
        ? `You cannot carry any more weight (${capCheck.currentWeightLbs}/${capCheck.maxWeightLbs} lbs)!`
        : 'Your inventory is full!';
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      energyCost: 0
    };
  }

  let nextState = removeComponent(state, itemEntityId, ComponentType.Position);

  const nextInventory: InventoryComponent = {
    ...inventory,
    items: [...inventory.items, itemEntityId]
  };
  nextState = addComponent(nextState, entityId, nextInventory);
  nextState = getActiveRuleset(nextState)?.onActorGearChanged?.(nextState, entityId) ?? nextState;

  if (isPlayerEntity(nextState, entityId)) {
    nextState = processQuestEvent(nextState, 'gather', itemComp.itemId, 1);
  }

  const clueComp = getComponent(nextState, itemEntityId, ComponentType.Clue) as ClueComponent | undefined;
  const events: GameEvent[] = [
    {
      type: GameEventType.ItemPickedUp,
      entityId,
      itemId: itemEntityId
    }
  ];
  if (clueComp) {
    events.push({
      type: GameEventType.ClueDiscovered,
      clueId: clueComp.clueId,
      sourceEntityId: itemEntityId,
      implicatesEntityId: clueComp.implicatesEntityId
    });
  }

  return {
    state: addMessage(nextState, `You pick up the ${itemName}.`, MessageLogCategory.System),
    success: true,
    energyCost: 100,
    events
  };
}

/**
 * Processes a Drop intent.
 * Removes the item at the given inventory index from the entity's inventory
 * and places it back on the map at the entity's current position.
 *
 * @param state The current GameState.
 * @param entityId The entity dropping the item.
 * @param itemIndex The index of the item in the inventory array.
 * @returns The updated GameState.
 */
export function processDropIntent(
  state: GameState,
  entityId: EntityId,
  itemIndex: number
): { state: GameState; success: boolean; events?: readonly GameEvent[] } {
  const pos = getComponent(state, entityId, ComponentType.Position);
  const inventory = getComponent(state, entityId, ComponentType.Inventory);
  if (!pos || !inventory) return { state, success: false };

  const itemEntityId = inventory.items[itemIndex];
  if (itemEntityId === undefined) return { state, success: false };

  const itemComp = getComponent(state, itemEntityId, ComponentType.Item);
  if (!itemComp) return { state, success: false };

  const def = state.campaign.items[itemComp.itemId];
  if (!def) return { state, success: false };
  const itemName = resolveEntityDisplayName(state, itemEntityId, itemComp.itemId);

  const equipment = getComponent(state, entityId, ComponentType.Equipment);
  if (equipment && equipment.slots.some((s) => s.equippedItem === itemEntityId)) {
    return {
      state: addMessage(state, `You must unequip the ${itemName} before dropping it.`, MessageLogCategory.System),
      success: false
    };
  }

  let nextState = state;

  const nextInventory: InventoryComponent = {
    ...inventory,
    items: inventory.items.filter((_, i) => i !== itemIndex)
  };
  nextState = addComponent(nextState, entityId, nextInventory);
  nextState = getActiveRuleset(nextState)?.onActorGearChanged?.(nextState, entityId) ?? nextState;

  const droppedPos = { type: ComponentType.Position as const, x: pos.x, y: pos.y };
  nextState = addComponent(nextState, itemEntityId, droppedPos);

  return {
    state: addMessage(nextState, `You drop the ${itemName}.`, MessageLogCategory.System),
    success: true,
    events: [
      {
        type: GameEventType.ItemDropped,
        entityId,
        itemId: itemEntityId
      }
    ]
  };
}

/**
 * Grants `count` instances of an item definition directly to an actor's wallet (when `currencyGrant`
 * is present) or inventory (dropping excess items at the actor's coordinates if capacity is full).
 */
export function grantItemToActorInventory(
  state: GameState,
  recipientId: EntityId,
  itemId: string,
  count = 1
): {
  readonly state: GameState;
  readonly droppedOnGround: boolean;
  readonly absorbedCurrencyFormatted?: string | undefined;
  readonly itemName: string;
  readonly grantedItemEntityIds: ReadonlyArray<EntityId>;
  readonly overflowReport?: InventoryOverflowReport | undefined;
} {
  const safeCount = Math.max(0, Math.floor(count));
  const itemDef = state.campaign.items[itemId];
  const itemName = itemDef?.name ?? itemId;
  if (!itemDef || safeCount <= 0) {
    return { state, droppedOnGround: false, itemName, grantedItemEntityIds: [] };
  }

  const isPlayer = isPlayerEntity(state, recipientId);
  if (itemDef.currencyGrant) {
    const credit = absorbCurrencyItemGrant(state, recipientId, itemDef, safeCount);
    let nextState = credit.state;
    if (isPlayer) {
      nextState = processQuestEvent(nextState, 'gather', itemId, itemDef.currencyGrant.amount * safeCount);
    }
    const formatted = formatCurrency(credit.amountBaseUnits, credit.currencyCfg);
    return {
      state: nextState,
      droppedOnGround: false,
      absorbedCurrencyFormatted: formatted,
      itemName,
      grantedItemEntityIds: []
    };
  }

  let nextState = state;
  const inventory = getComponent(nextState, recipientId, ComponentType.Inventory) as InventoryComponent | undefined;
  const pos = getComponent(nextState, recipientId, ComponentType.Position) as PositionComponent | undefined;
  const px = pos?.x ?? 0;
  const py = pos?.y ?? 0;
  const pz = pos?.z ?? 0;

  const currentInventoryItems = inventory ? [...inventory.items] : [];
  const grantedItemEntityIds: EntityId[] = [];
  let droppedOnGround = false;
  let droppedCount = 0;
  let overflowReason: 'slot_capacity' | 'weight_capacity' = 'slot_capacity';

  for (let i = 0; i < safeCount; i++) {
    const capState = inventory
      ? addComponent(nextState, recipientId, { ...inventory, items: currentInventoryItems })
      : nextState;
    const capCheck = inventory
      ? evaluateInventoryCapacity(capState, recipientId, { itemDelta: 1, weightDeltaLbs: itemDef.weight ?? 0 })
      : { canAccept: false, rejectionReason: 'over_slots' as const };
    let itemEntityId: EntityId;
    [nextState, itemEntityId] = spawnItem(nextState, itemId, px, py);
    grantedItemEntityIds.push(itemEntityId);
    if (inventory && capCheck.canAccept) {
      nextState = removeComponent(nextState, itemEntityId, ComponentType.Position);
      currentInventoryItems.push(itemEntityId);
    } else {
      droppedOnGround = true;
      droppedCount += 1;
      if (capCheck.rejectionReason === 'over_weight') {
        overflowReason = 'weight_capacity';
      }
    }
  }

  if (inventory) {
    nextState = addComponent(nextState, recipientId, { ...inventory, items: currentInventoryItems });
    nextState = getActiveRuleset(nextState)?.onActorGearChanged?.(nextState, recipientId) ?? nextState;
  }
  if (isPlayer) {
    nextState = processQuestEvent(nextState, 'gather', itemId, safeCount);
  }

  let overflowReport: InventoryOverflowReport | undefined;
  if (droppedOnGround && droppedCount > 0) {
    overflowReport = {
      itemId,
      itemName,
      reason: overflowReason,
      droppedCount,
      ...(pos !== undefined ? { droppedAt: { x: px, y: py, z: pz } } : {})
    };
    const recipientName = isPlayer ? 'Your' : `${resolveEntityDisplayName(nextState, recipientId, 'Actor')}'s`;
    const reasonText = overflowReason === 'weight_capacity' ? 'carry weight limit' : 'inventory capacity';
    const qtyPrefix = droppedCount > 1 ? `${droppedCount}x ` : '';
    nextState = addMessage(
      nextState,
      `${recipientName} ${reasonText} is full; ${qtyPrefix}${itemName} dropped at (${px}, ${py}).`,
      MessageLogCategory.System
    );
    nextState = {
      ...nextState,
      events: [
        ...nextState.events,
        {
          type: GameEventType.InventoryOverflow,
          entityId: recipientId,
          itemId,
          itemName,
          reason: overflowReason,
          ...(pos !== undefined ? { x: px, y: py, z: pz } : {})
        }
      ]
    };
  }

  return {
    state: nextState,
    droppedOnGround,
    itemName,
    grantedItemEntityIds,
    ...(overflowReport !== undefined ? { overflowReport } : {})
  };
}

/**
 * Grants a single instance of `itemId` to `recipientId` and attempts to equip it immediately
 * through the canonical `processEquipItemIntent` anatomical slot pipeline.
 */
export function grantAndEquipItemToActor(
  state: GameState,
  recipientId: EntityId,
  itemId: string
): {
  readonly state: GameState;
  readonly itemEntityId: EntityId | undefined;
  readonly equipped: boolean;
  readonly droppedOnGround: boolean;
  readonly overflowReport?: InventoryOverflowReport | undefined;
} {
  const granted = grantItemToActorInventory(state, recipientId, itemId, 1);
  const itemEntityId = granted.grantedItemEntityIds[0];
  if (granted.droppedOnGround || itemEntityId === undefined) {
    return {
      state: granted.state,
      itemEntityId,
      equipped: false,
      droppedOnGround: granted.droppedOnGround,
      ...(granted.overflowReport !== undefined ? { overflowReport: granted.overflowReport } : {})
    };
  }
  const postInv = getComponent(granted.state, recipientId, ComponentType.Inventory) as InventoryComponent | undefined;
  const itemIdx = postInv ? postInv.items.indexOf(itemEntityId) : -1;
  if (itemIdx < 0) {
    return { state: granted.state, itemEntityId, equipped: false, droppedOnGround: false };
  }
  const equipRes = processEquipItemIntent(granted.state, recipientId, itemIdx);
  return {
    state: equipRes.state,
    itemEntityId,
    equipped: equipRes.success,
    droppedOnGround: false
  };
}
