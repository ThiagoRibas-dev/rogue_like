import { type EntityId, type GameState } from '../../types/game-state.types.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent
} from '../../types/components.types.ts';
import { getComponent } from '../ecs/ecs_core.ts';
import { queuePlayerIntent, setGameState } from '../game-loop.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import {
  createDropAction,
  createEquipItemAction,
  createToggleInventoryAction,
  createUnequipItemAction
} from '../../actions/inventory.actions.ts';
import { createApplyAction } from '../../actions/interaction.actions.ts';

/** Lowest lowercase ASCII letter code used for inventory slot selection. */
const SLOT_KEY_MIN_CHAR_CODE = 97;

/** Highest lowercase ASCII letter code used for inventory slot selection. */
const SLOT_KEY_MAX_CHAR_CODE = 122;

/** Maximum number of inventory slots reachable by single-letter `a`–`z` hotkeys (`26`). */
export const MAX_INVENTORY_HOTKEY_SLOTS = SLOT_KEY_MAX_CHAR_CODE - SLOT_KEY_MIN_CHAR_CODE + 1;

/** Deterministic report of inventory slots beyond the 26-letter hotkey cap (`M219`). */
export interface UnreachableInventorySlotsReport {
  readonly totalItems: number;
  readonly hotkeyCapacity: number;
  readonly unreachableIndices: ReadonlyArray<number>;
  readonly unreachableEntityIds: ReadonlyArray<EntityId>;
}

/**
 * Deterministically reports which inventory items (`index >= 26`) cannot be addressed
 * via single-letter `a`–`z` inventory hotkeys.
 *
 * @param inventory InventoryComponent (or item-list slice) to inspect.
 * @returns Structured report containing unreachable slot indices and entity IDs.
 */
export function getUnreachableInventorySlots(
  inventory: Pick<InventoryComponent, 'items'> | undefined
): UnreachableInventorySlotsReport {
  const items = inventory?.items ?? [];
  const unreachableIndices: number[] = [];
  const unreachableEntityIds: EntityId[] = [];
  for (let idx = MAX_INVENTORY_HOTKEY_SLOTS; idx < items.length; idx++) {
    const id = items[idx];
    if (id !== undefined) {
      unreachableIndices.push(idx);
      unreachableEntityIds.push(id);
    }
  }
  return {
    totalItems: items.length,
    hotkeyCapacity: MAX_INVENTORY_HOTKEY_SLOTS,
    unreachableIndices,
    unreachableEntityIds
  };
}

/**
 * Handles a keypress while the inventory panel is open.
 *
 * Supports closing with Escape, plus per-slot letter keys:
 * plain letter equips/unequips equippables or uses consumables/tools, Shift+letter drops it,
 * Alt+letter equips or unequips it.
 *
 * @param event The originating KeyboardEvent.
 * @param state The current GameState.
 * @param playerEntityId The player's EntityId.
 */
export function handleInventoryKey(event: KeyboardEvent, state: GameState, playerEntityId: EntityId): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    queuePlayerIntent(createToggleInventoryAction(playerEntityId));
    return;
  }

  // Ignore multi-character keys, system modifier chords, and non a-z keys.
  if (event.ctrlKey || event.metaKey || event.key.length !== 1) return;
  const code = event.key.toLowerCase().charCodeAt(0);
  if (code < SLOT_KEY_MIN_CHAR_CODE || code > SLOT_KEY_MAX_CHAR_CODE) return;

  event.preventDefault();
  const slotIndex = code - SLOT_KEY_MIN_CHAR_CODE;

  const inventory = getComponent(state, playerEntityId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inventory === undefined || slotIndex >= inventory.items.length) return;

  const itemEntityId = inventory.items[slotIndex];
  const equipment = getComponent(state, playerEntityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const itemComponent =
    itemEntityId !== undefined
      ? (getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined)
      : undefined;
  const definition = itemComponent !== undefined ? state.campaign.items[itemComponent.itemId] : undefined;

  let itemName = 'item';
  if (definition !== undefined && itemComponent !== undefined) {
    const isIdentified = state.identifiedItems.has(itemComponent.itemId);
    itemName = isIdentified
      ? definition.name
      : (state.itemUnidentifiedNames.get(itemComponent.itemId) ?? definition.unidentifiedName ?? itemComponent.itemId);
  }

  const isEquipped =
    itemEntityId !== undefined && equipment !== undefined
      ? equipment.slots.some((slot) => slot.equippedItem === itemEntityId)
      : false;
  const equippedSlot =
    isEquipped && itemEntityId !== undefined && equipment !== undefined
      ? equipment.slots.find((slot) => slot.equippedItem === itemEntityId)
      : undefined;

  if (event.shiftKey) {
    setGameState(addMessage(state, `Queued: Drop ${itemName}`, MessageLogCategory.System));
    queuePlayerIntent(createDropAction(playerEntityId, slotIndex));
    return;
  }

  const isConsumable = definition?.category === 'consumable' || definition?.consumable !== undefined;
  if (event.altKey || (!isConsumable && definition?.equippable !== undefined)) {
    if (equippedSlot !== undefined) {
      setGameState(addMessage(state, `Queued: Unequip ${itemName}`, MessageLogCategory.System));
      queuePlayerIntent(createUnequipItemAction(playerEntityId, equippedSlot.id));
      return;
    }

    setGameState(addMessage(state, `Queued: Equip ${itemName}`, MessageLogCategory.System));
    queuePlayerIntent(createEquipItemAction(playerEntityId, slotIndex));
    return;
  }

  setGameState(addMessage(state, `Queued: Use ${itemName}`, MessageLogCategory.System));
  if (itemEntityId !== undefined) {
    queuePlayerIntent(createApplyAction(playerEntityId, 'apply', { type: 'item', itemEntityId }));
  }
}
