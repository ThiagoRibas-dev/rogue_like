import type { GameState, EntityId } from '../../types/game-state.types.ts';
import type {
  AnatomyBodyPlanDefinition,
  CampaignData,
  SlotAliasRule,
  SlotOverlayOwnerDefinition
} from '../../types/campaign.types.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type EquipmentSlotInstance,
  type ItemComponent
} from '../../types/components.types.ts';
import { getComponent, addComponent } from '../../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { readWorldClock } from '../world_clock.system.ts';
import { GameEventType, type GameEvent } from '../../types/events.types.ts';
import {
  getSlotLimbGroupKey,
  HAND_WIELD_SLOT_TYPES,
  isHandWieldSlot,
  isItemAnimatedHandFree
} from '../../utils/equipment.ts';
import { resolveMergedVocabulary } from '../../utils/vocabulary_registry.ts';

const SINGLE_HAND_FALLBACK_REQUIRED = 1;
const TWO_HAND_REQUIRED = 2;

/** Default Console slot alias matching rules (mergeable via `campaign.slotAliases`). */
export const DEFAULT_SLOT_ALIAS_RULES: Readonly<Record<string, SlotAliasRule>> = {
  back: { id: 'back', requestedType: 'back', matchingSlotTypes: ['back', 'shoulders'], exactMatchFirst: true },
  shoulders: {
    id: 'shoulders',
    requestedType: 'shoulders',
    matchingSlotTypes: ['shoulders', 'back'],
    exactMatchFirst: true
  },
  torso: { id: 'torso', requestedType: 'torso', matchingSlotTypes: ['torso', 'body'], exactMatchFirst: true },
  body: { id: 'body', requestedType: 'body', matchingSlotTypes: ['body', 'torso'], exactMatchFirst: true },
  hand: { id: 'hand', requestedType: 'hand', matchingSlotTypes: ['hand', 'held'], exactMatchFirst: true },
  held: { id: 'held', requestedType: 'held', matchingSlotTypes: ['held', 'hand'], exactMatchFirst: true },
  two_handed: {
    id: 'two_handed',
    requestedType: 'two_handed',
    matchingSlotTypes: ['two_handed', 'hand', 'held', 'main_hand'],
    exactMatchFirst: true
  },
  main_hand: {
    id: 'main_hand',
    requestedType: 'main_hand',
    matchingSlotTypes: ['main_hand', 'hand', 'held'],
    exactMatchFirst: true
  },
  off_hand: {
    id: 'off_hand',
    requestedType: 'off_hand',
    matchingSlotTypes: ['off_hand', 'hand', 'held', 'main_hand'],
    exactMatchFirst: true
  }
};

/** Default Console equipment-slot overlay owner policies (mergeable via `campaign.slotOverlayOwners`). */
export const DEFAULT_SLOT_OVERLAY_OWNERS: Readonly<Record<string, SlotOverlayOwnerDefinition>> = {
  polymorph: { prefix: 'polymorph:', label: 'Polymorph Form', priority: 100, allowStacking: false },
  wild_shape: { prefix: 'wild_shape:', label: 'Wild Shape', priority: 90, allowStacking: false },
  graft: { prefix: 'graft:', label: 'Anatomical Graft', priority: 50, allowStacking: false },
  bind: { prefix: 'bind:', label: 'Soulmeld / Binding', priority: 40, allowStacking: false },
  status: { prefix: 'status:', label: 'Status Lock', priority: 30, allowStacking: false },
  overlay: { prefix: 'overlay:', label: 'Generic Overlay', priority: 10, allowStacking: false }
};

/** Resolves the merged slot alias rule dictionary (`DEFAULT_SLOT_ALIAS_RULES < campaign.slotAliases`). */
export function resolveSlotAliases(campaign?: Readonly<CampaignData>): Readonly<Record<string, SlotAliasRule>> {
  return resolveMergedVocabulary(DEFAULT_SLOT_ALIAS_RULES, undefined, campaign?.slotAliases);
}

/** Resolves the merged slot overlay owner policy dictionary (`DEFAULT_SLOT_OVERLAY_OWNERS < campaign.slotOverlayOwners`). */
export function resolveSlotOverlayOwners(
  campaign?: Readonly<CampaignData>
): Readonly<Record<string, SlotOverlayOwnerDefinition>> {
  return resolveMergedVocabulary(DEFAULT_SLOT_OVERLAY_OWNERS, undefined, campaign?.slotOverlayOwners);
}

function resolveOverlayOwnerPolicy(
  lockIdOrPrefix: string,
  owners: Readonly<Record<string, SlotOverlayOwnerDefinition>>
): SlotOverlayOwnerDefinition | undefined {
  let matched: SlotOverlayOwnerDefinition | undefined;
  for (const def of Object.values(owners)) {
    if (lockIdOrPrefix.startsWith(def.prefix)) {
      if (!matched || def.prefix.length > matched.prefix.length) {
        matched = def;
      }
    }
  }
  return matched;
}

/** Conflict record emitted when a lower-priority overlay attempts to claim a slot locked by a higher-priority owner. */
export interface EquipmentSlotOverlayConflict {
  readonly slotId: string;
  readonly slotType: string;
  readonly existingLockId: string;
  readonly requestedLockId: string;
}

function stampItemAttunementOnEquip(state: GameState, itemEntityId: EntityId): GameState {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const def = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
  if (!itemComp || def?.attunementDaysRequired === undefined || itemComp.attunedSinceDay !== undefined) {
    return state;
  }
  return addComponent(state, itemEntityId, {
    ...itemComp,
    attunedSinceDay: readWorldClock(state).day
  });
}

function clearItemAttunementOnUnequip(state: GameState, itemEntityId: EntityId): GameState {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp || itemComp.attunedSinceDay === undefined) {
    return state;
  }
  const { attunedSinceDay: _cleared, ...rest } = itemComp;
  return addComponent(state, itemEntityId, rest);
}

function clearGripLockIfMatching(
  slot: EquipmentSlotInstance,
  releasedParentIds: ReadonlySet<string>
): EquipmentSlotInstance {
  if (slot.occupiedBySlotId === undefined || !releasedParentIds.has(slot.occupiedBySlotId)) {
    return slot;
  }
  const { occupiedBySlotId: _cleared, ...rest } = slot;
  return rest;
}

function resolveDisplayItemName(state: GameState, itemEntityId: EntityId): string {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item);
  if (!itemComp) return 'item';
  const def = state.campaign.items[itemComp.itemId];
  const isIdentified = state.identifiedItems.has(def?.id ?? itemComp.itemId);
  return (
    (isIdentified
      ? def?.name
      : (state.itemUnidentifiedNames.get(def?.id ?? itemComp.itemId) ?? def?.unidentifiedName)) ?? itemComp.itemId
  );
}

/**
 * Canonical Console SPOC for determining how many free hands an item requires to wield/equip.
 * Evaluates declarative `ItemDefinition.handsRequired`, animated/hand-free flags, and slot tags first,
 * delegating to an optional Cartridge override (`ruleset.resolveItemHandRequirement`) when present.
 */
export function resolveConsoleItemHandRequirement(
  state: Readonly<GameState>,
  entityId: EntityId,
  itemEntityId: EntityId
): {
  readonly requiredHands: number;
  readonly blockedReason?: string | undefined;
} {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const def = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
  if (def?.handsRequired !== undefined) {
    return { requiredHands: Math.max(0, Math.floor(def.handsRequired)) };
  }
  const hook = getActiveRuleset(state as GameState).resolveItemHandRequirement;
  if (hook) {
    return hook(state as GameState, entityId, itemEntityId);
  }
  const tags = def?.tags ?? [];
  if (isItemAnimatedHandFree(def)) {
    return { requiredHands: 0 };
  }
  if (def?.equippable?.slot === 'two_handed' || tags.includes('two_handed')) {
    return { requiredHands: TWO_HAND_REQUIRED };
  }
  if (def?.equippable?.slot === 'hand' && def.armorStats === undefined && def.category !== 'weapon') {
    return { requiredHands: 0 };
  }
  return { requiredHands: SINGLE_HAND_FALLBACK_REQUIRED };
}

function resolveItemHands(
  state: GameState,
  entityId: EntityId,
  itemEntityId: EntityId
): { readonly requiredHands: number; readonly blockedReason?: string | undefined } {
  return resolveConsoleItemHandRequirement(state, entityId, itemEntityId);
}

/**
 * Returns `true` when an equipment slot is suppressed (e.g., Wild Shape melding) or locked by an active overlay.
 */
export function isEquipmentSlotBlocked(slot: EquipmentSlotInstance): boolean {
  return slot.suppressed === true || slot.lockedByOverlayId !== undefined;
}

/**
 * Claims/updates overlay locks under `overlayPrefix` while enforcing `resolveSlotOverlayOwners` priority rules
 * so lower-priority overlays never silently clobber higher-priority owners, returning both updated state and conflicts.
 */
export function claimEquipmentSlotOverlayLocks(
  state: GameState,
  entityId: EntityId,
  overlayPrefix: string,
  desiredLockIdBySlotType: Readonly<Record<string, string>>
): { readonly state: GameState; readonly conflicts: ReadonlyArray<EquipmentSlotOverlayConflict> } {
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equipment) return { state, conflicts: [] };

  const owners = resolveSlotOverlayOwners(state.campaign);
  const incomingPolicy = resolveOverlayOwnerPolicy(overlayPrefix, owners);
  const incomingPriority = incomingPolicy?.priority ?? 0;

  let changed = false;
  const conflicts: EquipmentSlotOverlayConflict[] = [];

  const nextSlots: EquipmentSlotInstance[] = equipment.slots.map((slot) => {
    const isOwnedLock = slot.lockedByOverlayId?.startsWith(overlayPrefix) === true;
    const desiredLockId = desiredLockIdBySlotType[slot.slotType];

    if (desiredLockId !== undefined && slot.suppressed !== true) {
      if (slot.lockedByOverlayId === desiredLockId) {
        return slot;
      }
      if (slot.lockedByOverlayId !== undefined && !isOwnedLock) {
        const existingPolicy = resolveOverlayOwnerPolicy(slot.lockedByOverlayId, owners);
        const existingPriority = existingPolicy?.priority ?? 0;
        if (existingPriority > incomingPriority) {
          conflicts.push({
            slotId: slot.id,
            slotType: slot.slotType,
            existingLockId: slot.lockedByOverlayId,
            requestedLockId: desiredLockId
          });
          return slot;
        }
      }
      changed = true;
      return { ...slot, lockedByOverlayId: desiredLockId };
    }

    if (isOwnedLock) {
      changed = true;
      const { lockedByOverlayId: _cleared, ...rest } = slot;
      return rest;
    }

    return slot;
  });

  if (!changed) return { state, conflicts };
  return {
    state: addComponent(state, entityId, { ...equipment, slots: nextSlots }),
    conflicts
  };
}

/**
 * Synchronizes overlay lock ownership (`lockedByOverlayId`) for slots managed under `overlayPrefix`,
 * unlocking any slot previously locked under `overlayPrefix` that is no longer claimed and locking
 * unoccupied matching physical slots claimed in `desiredLockIdBySlotType` (respecting overlay owner priorities).
 */
export function syncEquipmentSlotOverlayLocks(
  state: GameState,
  entityId: EntityId,
  overlayPrefix: string,
  desiredLockIdBySlotType: Readonly<Record<string, string>>
): GameState {
  return claimEquipmentSlotOverlayLocks(state, entityId, overlayPrefix, desiredLockIdBySlotType).state;
}

function resolveCandidateSlotTypes(slotType: string, campaign?: Readonly<CampaignData>): ReadonlyArray<string> {
  const aliases = resolveSlotAliases(campaign);
  const rule = aliases[slotType] ?? Object.values(aliases).find((entry) => entry.requestedType === slotType);
  if (rule) {
    return rule.matchingSlotTypes;
  }
  return [slotType];
}

function findMatchingSlotsForRequestedType(
  slots: ReadonlyArray<EquipmentSlotInstance>,
  slotType: string,
  campaign?: Readonly<CampaignData>
): EquipmentSlotInstance[] {
  const active = slots.filter((s) => !isEquipmentSlotBlocked(s));
  const aliases = resolveSlotAliases(campaign);
  const rule = aliases[slotType] ?? Object.values(aliases).find((entry) => entry.requestedType === slotType);
  const exactFirst = rule?.exactMatchFirst ?? true;

  if (exactFirst) {
    const exact = active.filter((s) => s.slotType === slotType);
    if (exact.length > 0) return exact;
  }
  const matchingTypes = new Set(rule ? rule.matchingSlotTypes : [slotType]);
  return active.filter((s) => matchingTypes.has(s.slotType));
}

function hasLockedSlotForRequestedType(
  slots: ReadonlyArray<EquipmentSlotInstance>,
  slotType: string,
  campaign?: Readonly<CampaignData>
): boolean {
  const candidateTypes = new Set(resolveCandidateSlotTypes(slotType, campaign));
  const candidates = slots.filter((s) => candidateTypes.has(s.slotType));
  return candidates.length > 0 && candidates.every((s) => isEquipmentSlotBlocked(s));
}

/**
 * Processes an EquipItem intent.
 * Moves the item from inventory into the appropriate equipment slot, enforcing hand-count and
 * two-handed grip constraints (auto-unequipping conflicting hand items when enough hands exist).
 *
 * @param state The current GameState.
 * @param entityId The entity equipping the item.
 * @param itemIndex The index of the item in the inventory array.
 * @returns The updated GameState.
 */
export function processEquipItemIntent(
  state: GameState,
  entityId: EntityId,
  itemIndex: number
): { state: GameState; success: boolean; events?: GameEvent[] } {
  const inventory = getComponent(state, entityId, ComponentType.Inventory);
  const equipment = getComponent(state, entityId, ComponentType.Equipment);
  if (!inventory || !equipment) return { state, success: false };

  const itemEntityId = inventory.items[itemIndex];
  if (itemEntityId === undefined) return { state, success: false };

  const itemComp = getComponent(state, itemEntityId, ComponentType.Item);
  if (!itemComp) return { state, success: false };

  const def = state.campaign.items[itemComp.itemId];
  const itemName = resolveDisplayItemName(state, itemEntityId);
  if (!def?.equippable) {
    return {
      state: addMessage(state, `The ${itemName} cannot be equipped.`, MessageLogCategory.System),
      success: false
    };
  }

  const slotType = def.equippable.slot;
  const matchingSlots = findMatchingSlotsForRequestedType(equipment.slots, slotType, state.campaign);
  if (matchingSlots.length === 0) {
    const lockedByOverlay = hasLockedSlotForRequestedType(equipment.slots, slotType, state.campaign);
    return {
      state: addMessage(
        state,
        lockedByOverlay
          ? `Cannot equip the ${itemName}: your ${slotType} slot is locked by an active overlay.`
          : `You have no available ${slotType} slot to equip the ${itemName}.`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  if (matchingSlots.some((s) => s.equippedItem === itemEntityId)) {
    return {
      state: addMessage(state, `The ${itemName} is already equipped.`, MessageLogCategory.System),
      success: false
    };
  }

  if (!HAND_WIELD_SLOT_TYPES.has(slotType)) {
    let targetSlot = matchingSlots.find((s) => s.equippedItem === null);
    if (!targetSlot) {
      targetSlot = matchingSlots[0]!;
    }
    let nextState = state;
    const events: GameEvent[] = [];
    if (targetSlot.equippedItem !== null && targetSlot.equippedItem !== itemEntityId) {
      const oldName = resolveDisplayItemName(nextState, targetSlot.equippedItem);
      nextState = clearItemAttunementOnUnequip(nextState, targetSlot.equippedItem);
      nextState = addMessage(nextState, `You unequip the ${oldName}.`, MessageLogCategory.System);
      events.push({ type: GameEventType.ItemUnequipped, entityId, itemId: targetSlot.equippedItem });
    }
    const nextEquipment: EquipmentComponent = {
      ...equipment,
      slots: equipment.slots.map((s) => (s.id === targetSlot!.id ? { ...s, equippedItem: itemEntityId } : s))
    };
    nextState = addComponent(nextState, entityId, nextEquipment);
    nextState = stampItemAttunementOnEquip(nextState, itemEntityId);
    nextState = getActiveRuleset(nextState)?.onActorGearChanged?.(nextState, entityId) ?? nextState;
    events.push({ type: GameEventType.ItemEquipped, entityId, itemId: itemEntityId });
    return {
      state: addMessage(nextState, `You equip the ${itemName}.`, MessageLogCategory.System),
      success: true,
      events
    };
  }

  const handReq = resolveItemHands(state, entityId, itemEntityId);
  if (handReq.blockedReason) {
    return {
      state: addMessage(state, handReq.blockedReason, MessageLogCategory.System),
      success: false
    };
  }

  const allHandSlots = equipment.slots.filter((s) => !isEquipmentSlotBlocked(s) && isHandWieldSlot(s));
  const distinctHands = new Set<string>(allHandSlots.map(getSlotLimbGroupKey));
  if (handReq.requiredHands > distinctHands.size) {
    return {
      state: addMessage(
        state,
        `You do not have enough free hands to equip the ${itemName}.`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  const targetSlot =
    matchingSlots.find((s) => s.equippedItem === null && s.occupiedBySlotId === undefined) ??
    matchingSlots.find((s) => s.equippedItem === null) ??
    matchingSlots[0]!;

  const companionSlots: EquipmentSlotInstance[] = [];
  if (handReq.requiredHands >= TWO_HAND_REQUIRED) {
    const usedLimbKeys = new Set<string>([getSlotLimbGroupKey(targetSlot)]);
    const neededExtra = handReq.requiredHands - 1;
    const preferredOrder = [
      ...allHandSlots.filter((s) => s.equippedItem === null && s.occupiedBySlotId === undefined),
      ...allHandSlots.filter((s) => s.equippedItem === null && s.occupiedBySlotId !== undefined),
      ...allHandSlots
    ];
    for (const candidate of preferredOrder) {
      if (companionSlots.length >= neededExtra) break;
      const limbKey = getSlotLimbGroupKey(candidate);
      if (usedLimbKeys.has(limbKey)) continue;
      usedLimbKeys.add(limbKey);
      companionSlots.push(candidate);
    }
    if (companionSlots.length < neededExtra) {
      return {
        state: addMessage(
          state,
          `You do not have enough free hands to equip the ${itemName}.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
  }

  const consumedHandsByTarget = handReq.requiredHands;
  const slotsToClear = new Set<string>();
  const limbsBeingClaimed = new Set<string>();
  if (consumedHandsByTarget > 0) {
    limbsBeingClaimed.add(getSlotLimbGroupKey(targetSlot));
    for (const comp of companionSlots) {
      limbsBeingClaimed.add(getSlotLimbGroupKey(comp));
    }
  }

  if (targetSlot.equippedItem !== null) {
    slotsToClear.add(targetSlot.id);
  }
  if (consumedHandsByTarget > 0 && targetSlot.occupiedBySlotId !== undefined) {
    slotsToClear.add(targetSlot.occupiedBySlotId);
  }

  for (const s of allHandSlots) {
    if (limbsBeingClaimed.has(getSlotLimbGroupKey(s)) && s.occupiedBySlotId !== undefined) {
      slotsToClear.add(s.occupiedBySlotId);
    }
    if (s.equippedItem === null || s.id === targetSlot.id) continue;
    if (!limbsBeingClaimed.has(getSlotLimbGroupKey(s))) continue;
    const existingReq = resolveItemHands(state, entityId, s.equippedItem);
    if (existingReq.requiredHands > 0) {
      slotsToClear.add(s.id);
    }
  }

  const releasedParentIds = new Set<string>([targetSlot.id, ...slotsToClear]);
  const companionLimbKeys = new Set<string>(companionSlots.map(getSlotLimbGroupKey));

  let nextState = state;
  const events: GameEvent[] = [];
  for (const slot of equipment.slots) {
    if (slotsToClear.has(slot.id) && slot.equippedItem !== null && slot.equippedItem !== itemEntityId) {
      const oldName = resolveDisplayItemName(nextState, slot.equippedItem);
      nextState = clearItemAttunementOnUnequip(nextState, slot.equippedItem);
      nextState = addMessage(nextState, `You unequip the ${oldName}.`, MessageLogCategory.System);
      events.push({ type: GameEventType.ItemUnequipped, entityId, itemId: slot.equippedItem });
    }
  }

  const updatedSlots = equipment.slots.map((s) => {
    const unlocked = clearGripLockIfMatching(s, releasedParentIds);
    if (unlocked.id === targetSlot.id) {
      return { ...unlocked, equippedItem: itemEntityId };
    }
    const base = slotsToClear.has(unlocked.id) ? { ...unlocked, equippedItem: null } : unlocked;
    if (isHandWieldSlot(base) && base.suppressed !== true && companionLimbKeys.has(getSlotLimbGroupKey(base))) {
      return { ...base, occupiedBySlotId: targetSlot.id };
    }
    return base;
  });

  const nextEquipment: EquipmentComponent = {
    ...equipment,
    slots: updatedSlots
  };

  nextState = addComponent(nextState, entityId, nextEquipment);
  nextState = stampItemAttunementOnEquip(nextState, itemEntityId);
  nextState = getActiveRuleset(nextState)?.onActorGearChanged?.(nextState, entityId) ?? nextState;
  events.push({ type: GameEventType.ItemEquipped, entityId, itemId: itemEntityId });

  return {
    state: addMessage(nextState, `You equip the ${itemName}.`, MessageLogCategory.System),
    success: true,
    events
  };
}

/**
 * Processes an UnequipItem intent.
 * Moves the item in the given slot back to inventory, clearing any linked 2H grip locks.
 *
 * @param state The current GameState.
 * @param entityId The entity unequipping the item.
 * @param slotId The equipment slot to unequip from.
 * @returns The updated GameState.
 */
export function processUnequipItemIntent(
  state: GameState,
  entityId: EntityId,
  slotId: string
): { state: GameState; success: boolean; events?: GameEvent[] } {
  const inventory = getComponent(state, entityId, ComponentType.Inventory);
  const equipment = getComponent(state, entityId, ComponentType.Equipment);
  if (!inventory || !equipment) return { state, success: false };

  const targetSlot = equipment.slots.find((s) => s.id === slotId);
  if (!targetSlot || targetSlot.equippedItem === null) {
    return { state: addMessage(state, 'Nothing equipped in that slot.', MessageLogCategory.System), success: false };
  }
  const itemEntityId = targetSlot.equippedItem;
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item);
  const def = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
  if (!itemComp || !def) return { state, success: false };
  const itemName = resolveDisplayItemName(state, itemEntityId);

  const releasedParents = new Set<string>([slotId]);
  const nextEquipment: EquipmentComponent = {
    ...equipment,
    slots: equipment.slots.map((s) => {
      const unlocked = clearGripLockIfMatching(s, releasedParents);
      return unlocked.id === slotId ? { ...unlocked, equippedItem: null } : unlocked;
    })
  };

  let nextState = addComponent(state, entityId, nextEquipment);
  nextState = clearItemAttunementOnUnequip(nextState, itemEntityId);
  nextState = getActiveRuleset(nextState)?.onActorGearChanged?.(nextState, entityId) ?? nextState;

  return {
    state: addMessage(nextState, `You unequip the ${itemName}.`, MessageLogCategory.System),
    success: true,
    events: [{ type: GameEventType.ItemUnequipped, entityId, itemId: itemEntityId }]
  };
}

/**
 * Open body anatomy topology identifier (built-in plans + campaign `anatomyBodyPlans`).
 */
export type AnatomyBodyPlan = string;

/**
 * Default built-in anatomical body plans shipped by Tier 1 Console.
 */
export const DEFAULT_ANATOMY_BODY_PLANS: Readonly<Record<string, AnatomyBodyPlanDefinition>> = {
  humanoid_biped: {
    id: 'humanoid_biped',
    label: 'Humanoid Biped',
    slots: [
      { slotId: 'head_1', slotType: 'head' },
      { slotId: 'eyes_1', slotType: 'eyes' },
      { slotId: 'neck_1', slotType: 'neck' },
      { slotId: 'shoulders_1', slotType: 'shoulders' },
      { slotId: 'torso_1', slotType: 'torso' },
      { slotId: 'body_1', slotType: 'body' },
      { slotId: 'waist_1', slotType: 'waist' },
      { slotId: 'arm_1', slotType: 'arm', limbGroupId: 'arm_group_1' },
      { slotId: 'arm_2', slotType: 'arm', limbGroupId: 'arm_group_2' },
      { slotId: 'hand_1', slotType: 'hand', limbGroupId: 'arm_group_1' },
      { slotId: 'hand_2', slotType: 'hand', limbGroupId: 'arm_group_2' },
      { slotId: 'finger_1', slotType: 'finger' },
      { slotId: 'finger_2', slotType: 'finger' },
      { slotId: 'leg_1', slotType: 'leg' },
      { slotId: 'leg_2', slotType: 'leg' },
      { slotId: 'foot_1', slotType: 'foot' },
      { slotId: 'foot_2', slotType: 'foot' },
      { slotId: 'main_hand_1', slotType: 'main_hand', limbGroupId: 'arm_group_1' },
      { slotId: 'off_hand_1', slotType: 'off_hand', limbGroupId: 'arm_group_2' }
    ]
  },
  quadruped: {
    id: 'quadruped',
    label: 'Quadruped',
    slots: [
      { slotId: 'head_1', slotType: 'head' },
      { slotId: 'eyes_1', slotType: 'eyes' },
      { slotId: 'neck_1', slotType: 'neck' },
      { slotId: 'torso_1', slotType: 'torso' },
      { slotId: 'body_1', slotType: 'body' },
      { slotId: 'waist_1', slotType: 'waist' },
      { slotId: 'foot_1', slotType: 'foot', limbGroupId: 'foreleg_left' },
      { slotId: 'foot_2', slotType: 'foot', limbGroupId: 'foreleg_right' },
      { slotId: 'foot_3', slotType: 'foot', limbGroupId: 'hindleg_left' },
      { slotId: 'foot_4', slotType: 'foot', limbGroupId: 'hindleg_right' }
    ]
  },
  marilith_6arm: {
    id: 'marilith_6arm',
    label: 'Six-Armed Serpentine',
    slots: [
      { slotId: 'head_1', slotType: 'head' },
      { slotId: 'eyes_1', slotType: 'eyes' },
      { slotId: 'neck_1', slotType: 'neck' },
      { slotId: 'shoulders_1', slotType: 'shoulders' },
      { slotId: 'torso_1', slotType: 'torso' },
      { slotId: 'body_1', slotType: 'body' },
      { slotId: 'waist_1', slotType: 'waist' },
      { slotId: 'arm_1', slotType: 'arm', limbGroupId: 'arm_group_1' },
      { slotId: 'arm_2', slotType: 'arm', limbGroupId: 'arm_group_2' },
      { slotId: 'arm_3', slotType: 'arm', limbGroupId: 'arm_group_3' },
      { slotId: 'arm_4', slotType: 'arm', limbGroupId: 'arm_group_4' },
      { slotId: 'arm_5', slotType: 'arm', limbGroupId: 'arm_group_5' },
      { slotId: 'arm_6', slotType: 'arm', limbGroupId: 'arm_group_6' },
      { slotId: 'hand_1', slotType: 'hand', limbGroupId: 'arm_group_1' },
      { slotId: 'hand_2', slotType: 'hand', limbGroupId: 'arm_group_2' },
      { slotId: 'hand_3', slotType: 'hand', limbGroupId: 'arm_group_3' },
      { slotId: 'hand_4', slotType: 'hand', limbGroupId: 'arm_group_4' },
      { slotId: 'hand_5', slotType: 'hand', limbGroupId: 'arm_group_5' },
      { slotId: 'hand_6', slotType: 'hand', limbGroupId: 'arm_group_6' },
      { slotId: 'finger_1', slotType: 'finger' },
      { slotId: 'finger_2', slotType: 'finger' },
      { slotId: 'finger_3', slotType: 'finger' },
      { slotId: 'finger_4', slotType: 'finger' },
      { slotId: 'finger_5', slotType: 'finger' },
      { slotId: 'finger_6', slotType: 'finger' },
      { slotId: 'main_hand_1', slotType: 'main_hand', limbGroupId: 'arm_group_1' },
      { slotId: 'off_hand_1', slotType: 'off_hand', limbGroupId: 'arm_group_2' },
      { slotId: 'off_hand_2', slotType: 'off_hand', limbGroupId: 'arm_group_3' },
      { slotId: 'off_hand_3', slotType: 'off_hand', limbGroupId: 'arm_group_4' },
      { slotId: 'off_hand_4', slotType: 'off_hand', limbGroupId: 'arm_group_5' },
      { slotId: 'off_hand_5', slotType: 'off_hand', limbGroupId: 'arm_group_6' }
    ]
  },
  avian: {
    id: 'avian',
    label: 'Avian',
    slots: [
      { slotId: 'head_1', slotType: 'head' },
      { slotId: 'eyes_1', slotType: 'eyes' },
      { slotId: 'neck_1', slotType: 'neck' },
      { slotId: 'torso_1', slotType: 'torso' },
      { slotId: 'body_1', slotType: 'body' },
      { slotId: 'arm_1', slotType: 'arm', limbGroupId: 'wing_left' },
      { slotId: 'arm_2', slotType: 'arm', limbGroupId: 'wing_right' },
      { slotId: 'foot_1', slotType: 'foot', limbGroupId: 'talon_left' },
      { slotId: 'foot_2', slotType: 'foot', limbGroupId: 'talon_right' }
    ]
  },
  serpentine: {
    id: 'serpentine',
    label: 'Serpentine',
    slots: [
      { slotId: 'head_1', slotType: 'head' },
      { slotId: 'eyes_1', slotType: 'eyes' },
      { slotId: 'neck_1', slotType: 'neck' },
      { slotId: 'torso_1', slotType: 'torso' },
      { slotId: 'body_1', slotType: 'body' },
      { slotId: 'waist_1', slotType: 'waist' }
    ]
  }
};

/**
 * Resolves the merged anatomy body plan registry (`DEFAULT_ANATOMY_BODY_PLANS` + `campaign.anatomyBodyPlans`).
 *
 * @param campaign Optional CampaignData providing custom body plan overrides or additions.
 * @returns Merged dictionary of `AnatomyBodyPlanDefinition` records.
 */
export function resolveAnatomyBodyPlans(
  campaign?: Readonly<CampaignData>
): Readonly<Record<string, AnatomyBodyPlanDefinition>> {
  return resolveMergedVocabulary(DEFAULT_ANATOMY_BODY_PLANS, campaign?.anatomyBodyPlans);
}

/**
 * Builds an array of `EquipmentSlotInstance` objects for a given anatomical body plan ID,
 * consulting `resolveAnatomyBodyPlans(campaign)` before falling back to `humanoid_biped`.
 *
 * @param bodyPlan AnatomyBodyPlan topology identifier.
 * @param campaign Optional CampaignData containing custom `anatomyBodyPlans`.
 * @returns Array of `EquipmentSlotInstance` records.
 */
export function buildAnatomyEquipmentSlots(
  bodyPlan: AnatomyBodyPlan,
  campaign?: Readonly<CampaignData>
): EquipmentSlotInstance[] {
  const plans = resolveAnatomyBodyPlans(campaign);
  const resolvedPlan = plans[bodyPlan] ?? DEFAULT_ANATOMY_BODY_PLANS['humanoid_biped']!;
  return resolvedPlan.slots.map((spec) => ({
    id: spec.slotId,
    slotType: spec.slotType,
    equippedItem: null,
    ...(spec.limbGroupId !== undefined ? { limbGroupId: spec.limbGroupId } : {}),
    ...(spec.suppressed !== undefined ? { suppressed: spec.suppressed } : {}),
    ...(spec.occupiedBySlotId !== undefined ? { occupiedBySlotId: spec.occupiedBySlotId } : {}),
    ...(spec.lockedByOverlayId !== undefined ? { lockedByOverlayId: spec.lockedByOverlayId } : {})
  }));
}
