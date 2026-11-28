import type { ComponentType } from '../components.types.ts';
import type { EntityId } from '../game-state.types.ts';
import type { EquipmentSlot } from '../campaign.types.ts';
import type { InteractionChain } from '../interaction_provenance.types.ts';
import type { MovementModes } from './actor_components.types.ts';

/**
 * A branded string type uniquely identifying a single item instance.
 * Two items with the same itemId (same template) will have different instanceIds.
 */
export type ItemInstanceId = string & { readonly __brand: unique symbol };

/**
 * Helper to cast a string to ItemInstanceId.
 * @param id The raw string to cast.
 * @returns The branded ItemInstanceId.
 */
export function toItemInstanceId(id: string): ItemInstanceId {
  return id as ItemInstanceId;
}

/**
 * Serializable secondary effect attached to a slotted item instance (e.g. MIC common effect composition).
 */
export interface AttachedItemEffectRecord {
  readonly effectId: string;
  readonly tier: number;
  readonly slotType?: string | undefined;
  readonly sourcePath?: string | undefined;
}

/**
 * Trigger metadata for an item overlay that discharges on contact or strike.
 */
export interface ItemOverlayTriggerDescriptor {
  readonly triggerType: 'touch_or_hit';
  readonly targetTagsAny: ReadonlyArray<string>;
  readonly charges: number;
}

/**
 * Serializable stored-spell charge payload attached to a weapon/item via Channel Spell or Spell Storing.
 */
export interface ItemOverlayStoredSpellPayload {
  readonly spellId: string;
  readonly classId: string;
  readonly casterLevel: number;
  readonly spellLevel: number;
  readonly saveDc: number;
  readonly singleTargetOverride: boolean;
  readonly dischargeMode?: 'next_hit' | 'all_hits_this_round' | undefined;
  readonly maxCharges: number;
  readonly remainingCharges: number;
}

/**
 * Serializable, ruleset-agnostic temporary or permanent overlay attached to a specific item instance.
 */
export interface ItemOverlayEntry {
  readonly overlayId: string;
  readonly sourceId: string;
  readonly sourcePath: string;
  readonly applierId?: EntityId | undefined;
  readonly powerLevel?: number | undefined;
  readonly remainingTurns: number;
  readonly isPermanent?: boolean | undefined;
  readonly bonusMagnitude?: number | undefined;
  readonly grantedTags?: ReadonlyArray<string> | undefined;
  readonly statModifiers?: ReadonlyArray<unknown> | undefined;
  readonly triggerDescriptor?: ItemOverlayTriggerDescriptor | undefined;
  readonly storedSpellPayload?: ItemOverlayStoredSpellPayload | undefined;
}

/**
 * Component tagging an entity as an item and linking it to its ITEM_REGISTRY definition.
 * Every field here is serializable — no functions or closures.
 */
export interface ItemComponent {
  readonly type: ComponentType.Item;
  readonly itemId: string;
  readonly instanceId: ItemInstanceId;
  readonly charges?: number | undefined;
  readonly customName?: string | undefined;
  readonly customDescription?: string | undefined;
  readonly specialMaterial?: string | undefined;
  readonly enhancementBonus?: number | undefined;
  readonly enhancements?: ReadonlyArray<string> | undefined;
  readonly attachedSockets?: ReadonlyArray<EntityId> | undefined;
  readonly combinedEffects?: ReadonlyArray<AttachedItemEffectRecord> | undefined;
  readonly itemOverlays?: ReadonlyArray<ItemOverlayEntry> | undefined;
  readonly attunedSinceDay?: number | undefined;
}

/**
 * Component applied to an item representing a temporary coating or buff (e.g., dipped in poison, oil, or holy water).
 */
export interface CoatingComponent {
  readonly type: ComponentType.Coating;
  readonly statusId: string;
  readonly charges: number;
  readonly duration: number;
  readonly coatingItemId?: string | undefined;
  readonly bonusDamageDice?: string | undefined;
  readonly bonusDamageType?: string | undefined;
  readonly targetConditionTag?: string | undefined;
  readonly interaction?: InteractionChain | undefined;
}

/**
 * Component attached to entities that can hold items (player, containers).
 */
export interface InventoryComponent {
  readonly type: ComponentType.Inventory;
  readonly items: ReadonlyArray<EntityId>;
  readonly baseCapacity: number;
  readonly currencyBalance?: number | undefined;
}

/**
 * Component attached to entities that can equip gear.
 */
export interface EquipmentSlotInstance {
  readonly id: string;
  readonly slotType: EquipmentSlot;
  readonly equippedItem: EntityId | null;
  readonly limbGroupId?: string | undefined;
  readonly occupiedBySlotId?: string | undefined;
  readonly suppressed?: boolean | undefined;
  /** Non-empty when an overlay (such as an Incarnum Chakra Bind) locks this physical equipment slot. */
  readonly lockedByOverlayId?: string | undefined;
}

/**
 * Component tracking the equipment slots and equipped items of an entity.
 */
export interface EquipmentComponent {
  readonly type: ComponentType.Equipment;
  readonly slots: EquipmentSlotInstance[];
}

/**
 * Declarative width/height grid dimensions for a creature footprint override.
 */
export interface FootprintOverrideDimensions {
  readonly width: number;
  readonly height: number;
}

/**
 * A single composable layer within a PropertyOverlayComponent stack.
 */
export interface PropertyOverlayLayer {
  readonly layerId: string;
  readonly source: string;
  readonly priority: number;
  readonly durationTurns?: number | undefined;
  readonly statOverrides?: Readonly<Record<string, number>> | undefined;
  readonly statModifiers?: ReadonlyArray<unknown> | undefined;
  readonly sizeCategoryOverride?: string | undefined;
  readonly creatureTypeOverride?: string | undefined;
  readonly movementModesOverride?: MovementModes | undefined;
  readonly naturalWeaponsOverride?: ReadonlyArray<unknown> | undefined;
  readonly footprintOverride?: FootprintOverrideDimensions | undefined;
  readonly footprintsBySizeOverride?: Readonly<Record<string, FootprintOverrideDimensions | undefined>> | undefined;
  readonly grantedTags?: ReadonlyArray<string> | undefined;
  readonly suppressedTags?: ReadonlyArray<string> | undefined;
  readonly suppressedSlots?: ReadonlyArray<string> | undefined;
}

/**
 * Component representing a non-destructive property overlay or priority-ordered overlay stack
 * (Wild Shape, polymorph, Enlarge Person, possession, curses).
 */
export interface PropertyOverlayComponent {
  readonly type: ComponentType.PropertyOverlay;
  readonly source: string;
  readonly priority: number;
  readonly durationTurns?: number | undefined;
  readonly statOverrides?: Readonly<Record<string, number>> | undefined;
  readonly statModifiers?: ReadonlyArray<unknown> | undefined;
  readonly sizeCategoryOverride?: string | undefined;
  readonly creatureTypeOverride?: string | undefined;
  readonly movementModesOverride?: MovementModes | undefined;
  readonly naturalWeaponsOverride?: ReadonlyArray<unknown> | undefined;
  readonly footprintOverride?: FootprintOverrideDimensions | undefined;
  readonly footprintsBySizeOverride?: Readonly<Record<string, FootprintOverrideDimensions | undefined>> | undefined;
  readonly grantedTags?: ReadonlyArray<string> | undefined;
  readonly suppressedTags?: ReadonlyArray<string> | undefined;
  readonly suppressedSlots?: ReadonlyArray<string> | undefined;
  readonly layers?: ReadonlyArray<PropertyOverlayLayer> | undefined;
}
