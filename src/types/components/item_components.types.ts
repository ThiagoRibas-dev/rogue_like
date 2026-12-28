import type { ComponentType } from '../components.types.ts';
import type { EntityId } from '../game-state.types.ts';
import type { EquipmentSlot } from '../campaign.types.ts';
import type { InteractionChain } from '../interaction_provenance.types.ts';
import type { MovementModes } from './actor_components.types.ts';
import type { PrimitiveMetadataRecord } from './world_components.types.ts';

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
 * Declarative tag filter evaluated when checking if an item overlay trigger fires on a creature.
 */
export interface ItemOverlayTriggerTagCondition {
  readonly selfTagsAll?: ReadonlyArray<string> | undefined;
  readonly selfTagsAny?: ReadonlyArray<string> | undefined;
  readonly selfTagsNone?: ReadonlyArray<string> | undefined;
  readonly targetTagsAll?: ReadonlyArray<string> | undefined;
  readonly targetTagsAny?: ReadonlyArray<string> | undefined;
  readonly targetTagsNone?: ReadonlyArray<string> | undefined;
  readonly effectTagsAll?: ReadonlyArray<string> | undefined;
  readonly effectTagsAny?: ReadonlyArray<string> | undefined;
  readonly effectTagsNone?: ReadonlyArray<string> | undefined;
  readonly anyOf?: ReadonlyArray<ItemOverlayTriggerTagCondition> | undefined;
  readonly allOf?: ReadonlyArray<ItemOverlayTriggerTagCondition> | undefined;
}

/**
 * Trigger metadata for an item overlay that discharges on contact or strike (e.g. Sacred Item).
 */
export interface ItemOverlayTriggerDescriptor {
  readonly triggerType: 'touch_or_hit';
  readonly targetTagsAny: ReadonlyArray<string>;
  readonly targetCondition?: ItemOverlayTriggerTagCondition | undefined;
  readonly charges: number;
  readonly damageDice?: string | undefined;
  readonly damageType?: string | undefined;
  readonly saveType?: 'fort' | 'ref' | 'will' | undefined;
  readonly saveDc?: number | undefined;
  readonly onFailedSaveConditionId?: string | undefined;
  readonly onFailedSaveDurationRounds?: number | undefined;
  readonly onSavedConditionId?: string | undefined;
  readonly onSavedDurationRounds?: number | undefined;
  readonly revertsShapechanger?: boolean | undefined;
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
 * Serializable activation budget state tracking per-turn, per-day, per-week, or custom-turn charges on an item or ability (`M219`).
 */
export interface ActivationBudgetState {
  readonly period: 'turn' | 'day' | 'week' | 'custom_turns';
  readonly maxUses: number;
  readonly usesRemaining: number;
  readonly periodWindowIndex: number;
  readonly lastResetTurn: number;
  readonly periodTurns?: number | undefined;
  readonly windowStartTurn?: number | undefined;
  readonly nextResetTurn?: number | undefined;
}

/**
 * Optional per-instance weapon coating override carried by crafted or magic-infused consumable vials.
 * Mirrors `CoatingComponent` fields without mutating static campaign item templates.
 */
export interface ItemCoatingOverride {
  readonly statusId?: string | undefined;
  readonly poisonId?: string | undefined;
  readonly dcOverride?: number | undefined;
  readonly qualities?: ReadonlyArray<string> | undefined;
  readonly charges?: number | undefined;
  readonly duration?: number | undefined;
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
  readonly customBaseValue?: number | undefined;
  readonly customCurrencyUnit?: string | undefined;
  readonly customMetadata?: PrimitiveMetadataRecord | undefined;
  readonly coatingOverride?: ItemCoatingOverride | undefined;
  readonly specialMaterial?: string | undefined;
  readonly enhancementBonus?: number | undefined;
  readonly enhancements?: ReadonlyArray<string> | undefined;
  readonly attachedSockets?: ReadonlyArray<EntityId> | undefined;
  readonly combinedEffects?: ReadonlyArray<AttachedItemEffectRecord> | undefined;
  readonly itemOverlays?: ReadonlyArray<ItemOverlayEntry> | undefined;
  readonly attunedSinceDay?: number | undefined;
  readonly activationBudget?: ActivationBudgetState | undefined;
  /** Optional item-level caster level override (wands, staves, potions, scrolls) (`B3.10`). */
  readonly casterLevel?: number | undefined;
  /** Optional target mundane item ID when a matter-shaping item (e.g. Shapesand) is reshaped non-destructively. */
  readonly shapedAsItemId?: string | undefined;
  /** Optional bound owner entity ID for recallable/bonded gear (e.g. Crystal of Return). */
  readonly boundOwnerId?: EntityId | undefined;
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
  readonly poisonId?: string | undefined;
  readonly dcOverride?: number | undefined;
  readonly qualities?: ReadonlyArray<string> | undefined;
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
  /** Canonical {@link EquipmentSlot} or custom declarative body-plan slot type (`campaign.anatomyBodyPlans`). */
  readonly slotType: EquipmentSlot | (string & Record<never, never>);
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

/**
 * Progression state for one legacy track on an item (supports single-path family heirlooms,
 * D&D 3.5e Weapons of Legacy Least/Lesser/Greater/Epic tiers, and Dual Legacy items).
 */
export interface ItemLegacyTrackState {
  readonly trackId: string;
  readonly legacyDefinitionId?: string | undefined;
  readonly unlockedTierIds: ReadonlyArray<string>;
  readonly completedRitualIds: ReadonlyArray<string>;
  readonly unlockedLoreIds: ReadonlyArray<string>;
  readonly customAbilitySelections?: Readonly<Record<string, string>> | undefined;
  readonly suppressedUntilTurn?: number | undefined;
}

/**
 * Active or renounced wielder bond record on a legacy item (supports shared/dual bonds
 * and personal-cost modifier provenance revocation via `revokeModifiersByPathPrefix`).
 */
export interface ItemLegacyBondRecord {
  readonly wielderEntityId: EntityId;
  readonly trackId: string;
  readonly bondedTurn: number;
  readonly activeTierIds: ReadonlyArray<string>;
  readonly personalCostSourcePath?: string | undefined;
  readonly renounced?: boolean | undefined;
}

/**
 * Optional legacy durability hardening metadata (e.g., Weapons of Legacy +10 hardness,
 * minimum 50 HP, +20 flat saving throw bonus, and legacy-vs-legacy hardness bypass).
 */
export interface ItemLegacyDurabilityProfile {
  readonly bonusHardness?: number | undefined;
  readonly minHitPoints?: number | undefined;
  readonly saveBonus?: number | undefined;
  readonly bypassLegacyHardness?: boolean | undefined;
}

/**
 * Universal Tier 1 Console component for storied, bonded, generational, or tiered-progression items
 * (serves both M213 family heirlooms and future D&D 3.5e Weapons of Legacy cartridges).
 */
export interface ItemLegacyComponent {
  readonly type: ComponentType.ItemLegacy;
  readonly founderEntityId?: EntityId | undefined;
  readonly founderName: string;
  readonly consecratedTurn: number;
  readonly generationCount: number;
  readonly lineageOwnerNames: ReadonlyArray<string>;
  readonly notableDeeds: ReadonlyArray<string>;
  readonly fameScore: number;
  readonly isDesignatedHeirloom: boolean;
  readonly omenText?: string | undefined;
  readonly tracks: ReadonlyArray<ItemLegacyTrackState>;
  readonly bonds: ReadonlyArray<ItemLegacyBondRecord>;
  readonly durabilityProfile?: ItemLegacyDurabilityProfile | undefined;
}
