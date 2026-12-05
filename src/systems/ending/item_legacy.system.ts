/**
 * @file Universal Tier 1 Item Legacy & Generational Heirloom Primitives (`M213`).
 * Provides a single ruleset-agnostic foundation for:
 * - Generational family heirlooms (`consecrateItemLegacy`, `advanceItemLegacyGeneration`, `recordItemLegacyDeed`)
 * - Multi-track tier, ritual, and Knowledge/history lore progression (`unlockItemLegacyTier`, `completeItemLegacyRitual`, `unlockItemLegacyLore`)
 * - Wielder bonding, personal-cost sourcePath tracking, renunciation, and suppression (`bondActorToItemLegacy`, `renounceItemLegacyBond`, `suppressItemLegacyTrack`)
 * - Permanent `ItemOverlayEntry` projection (`syncItemLegacyOverlays`) + rumor propagation (`ITEM_LEGACY_RUMOR_RULE_ID`)
 */

import {
  DEFAULT_HEIRLOOM_FAME_PER_DEED,
  DEFAULT_HEIRLOOM_FAME_PER_GENERATION,
  DEFAULT_HEIRLOOM_TIER_RULES,
  DEFAULT_HEIRLOOM_TRACK_ID,
  DEFAULT_ITEM_LEGACY_RUMOR_DELAY,
  DEFAULT_LEGACY_ITEM_DURABILITY_PROFILE,
  DEFAULT_MAX_HEIRLOOMS_PER_HOUSEHOLD,
  HEIRLOOM_TAG,
  ITEM_LEGACY_OVERLAY_PREFIX,
  ITEM_LEGACY_RUMOR_RULE_ID,
  LEGACY_ITEM_TAG
} from '../../constants/ending.constants.ts';
import { MAX_PENDING_KNOWLEDGE_QUEUE } from '../../constants/knowledge.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ItemLegacyBondRecord,
  type ItemLegacyComponent,
  type ItemLegacyDurabilityProfile,
  type ItemLegacyTrackState,
  type ItemOverlayEntry,
  type TagsComponent
} from '../../types/components.types.ts';
import type { HeirloomScalingConfig, HeirloomTierRule, LegacyItemSummaryEntry } from '../../types/ending.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { PendingRumorPropagation } from '../../types/knowledge.types.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { getActorHousehold } from '../social/household.system.ts';

/** Resolved campaign heirloom scaling configuration with all defaults populated. */
export interface ResolvedHeirloomScalingConfig {
  readonly enabled: boolean;
  readonly maxDesignatedPerHousehold: number;
  readonly famePerGeneration: number;
  readonly famePerNotableDeed: number;
  readonly tiers: ReadonlyArray<HeirloomTierRule>;
}

/**
 * Resolves the active campaign's `rules.lifeSim.heirloomScaling` configuration, falling back
 * to canonical Tier 1 defaults when omitted.
 *
 * @param state Current readonly GameState.
 * @returns Fully populated `ResolvedHeirloomScalingConfig`.
 */
export function resolveHeirloomScalingConfig(state: Readonly<GameState>): ResolvedHeirloomScalingConfig {
  const raw: HeirloomScalingConfig | undefined = state.campaign?.rules?.lifeSim?.heirloomScaling;
  const tiers: ReadonlyArray<HeirloomTierRule> =
    raw?.tiers && raw.tiers.length > 0
      ? raw.tiers
      : DEFAULT_HEIRLOOM_TIER_RULES.map((t) => ({
          tierId: t.tierId,
          label: t.label,
          minGeneration: t.minGeneration,
          minFame: t.minFame,
          bonusMagnitude: t.bonusMagnitude,
          bonusType: t.bonusType,
          targetStats: [...t.targetStats],
          emitRumor: t.emitRumor
        }));

  return {
    enabled: raw?.enabled ?? true,
    maxDesignatedPerHousehold: raw?.maxDesignatedPerHousehold ?? DEFAULT_MAX_HEIRLOOMS_PER_HOUSEHOLD,
    famePerGeneration: raw?.famePerGeneration ?? DEFAULT_HEIRLOOM_FAME_PER_GENERATION,
    famePerNotableDeed: raw?.famePerNotableDeed ?? DEFAULT_HEIRLOOM_FAME_PER_DEED,
    tiers
  };
}

/**
 * Resolves the highest matching `HeirloomTierRule` for a given `generationCount` and `fameScore`.
 *
 * @param config Resolved heirloom scaling configuration.
 * @param generationCount Current generation count (`>= 1`).
 * @param fameScore Current fame score (`>= 0`).
 * @returns The highest unlocked `HeirloomTierRule`.
 */
export function resolveHeirloomTier(
  config: ResolvedHeirloomScalingConfig,
  generationCount: number,
  fameScore: number
): HeirloomTierRule {
  let best: HeirloomTierRule = config.tiers[0] ?? {
    tierId: 'keepsake',
    label: 'Keepsake',
    minGeneration: 1,
    minFame: 0,
    bonusMagnitude: 0,
    bonusType: 'sacred',
    targetStats: ['attack_bonus', 'damage_bonus'],
    emitRumor: false
  };

  for (const tier of config.tiers) {
    if (generationCount >= tier.minGeneration && fameScore >= tier.minFame) {
      if (
        tier.minGeneration > best.minGeneration ||
        tier.minFame > best.minFame ||
        tier.bonusMagnitude >= best.bonusMagnitude
      ) {
        best = tier;
      }
    }
  }
  return best;
}

/**
 * Resolves the human-readable display name of an item entity (`customName` -> `campaign.items[itemId].name` -> fallback).
 *
 * @param state Current readonly GameState.
 * @param itemEntityId Target item EntityId.
 * @returns Display name of the item.
 */
export function resolveLegacyItemDisplayName(state: Readonly<GameState>, itemEntityId: EntityId): string {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return resolveEntityDisplayName(state, itemEntityId, `Item #${itemEntityId}`);
  }
  if (itemComp.customName && itemComp.customName.trim().length > 0) {
    return itemComp.customName.trim();
  }
  return state.campaign?.items?.[itemComp.itemId]?.name ?? itemComp.itemId;
}

/**
 * Queues a storied item legacy / heirloom rumor into `state.pendingRumors` for organic NPC gossip delivery
 * across connected areas (`ITEM_LEGACY_RUMOR_RULE_ID`).
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Item EntityId whose legend is spreading.
 * @param rumorText Narrative rumor text spoken by NPCs.
 * @returns Updated GameState.
 */
export function emitItemLegacyRumor(state: GameState, itemEntityId: EntityId, rumorText: string): GameState {
  if (state.pendingRumors.length >= MAX_PENDING_KNOWLEDGE_QUEUE) {
    return state;
  }
  const turn = state.globalTurn || 0;
  const rumorId = `item_legacy_${itemEntityId}_t${turn}_${state.pendingRumors.length}`;
  if (state.pendingRumors.some((p) => p.rumorItem.id === rumorId || p.rumorItem.text === rumorText)) {
    return state;
  }

  const pendingItem: PendingRumorPropagation = {
    ruleId: ITEM_LEGACY_RUMOR_RULE_ID,
    rumorItem: {
      id: rumorId,
      text: rumorText,
      persistent: true,
      sourceEventId: `item_legacy_${itemEntityId}`
    },
    sourceAreaId: state.currentAreaId,
    remainingDelay: DEFAULT_ITEM_LEGACY_RUMOR_DELAY,
    deliveredAreas: []
  };

  return {
    ...state,
    pendingRumors: [...state.pendingRumors, pendingItem]
  };
}

/**
 * Synchronizes permanent `ItemOverlayEntry` records and semantic tags (`legacy:item`, `heirloom`, `legacy:tier_<id>`)
 * on `itemEntityId` from its `ItemLegacyComponent`.
 *
 * - Skips any track currently suppressed (`suppressedUntilTurn > state.globalTurn`).
 * - Delegates to `IRuleset.resolveItemLegacyOverlay?` when implemented by the active cartridge (e.g., future D&D 3.5e WoL).
 * - Otherwise projects Tier 1 declarative heirloom tier overlays from `rules.lifeSim.heirloomScaling`.
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Item EntityId to synchronize.
 * @param wielderEntityId Optional wielder EntityId context.
 * @returns Updated GameState.
 */
export function syncItemLegacyOverlays(
  state: GameState,
  itemEntityId: EntityId,
  wielderEntityId?: EntityId
): GameState {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const legacyComp = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!itemComp || !legacyComp) return state;

  const currentTurn = state.globalTurn || 0;
  const nonLegacyOverlays = (itemComp.itemOverlays ?? []).filter(
    (ov) => !ov.overlayId.startsWith(ITEM_LEGACY_OVERLAY_PREFIX)
  );

  const ruleset = getActiveRuleset(state);
  const customRulesetOverlays = ruleset.resolveItemLegacyOverlay?.(state, itemEntityId, legacyComp, wielderEntityId);

  let nextLegacyOverlays: ReadonlyArray<ItemOverlayEntry>;
  const config = resolveHeirloomScalingConfig(state);
  const currentTier = resolveHeirloomTier(config, legacyComp.generationCount, legacyComp.fameScore);

  if (customRulesetOverlays !== undefined) {
    nextLegacyOverlays = customRulesetOverlays;
  } else if (!config.enabled) {
    nextLegacyOverlays = [];
  } else {
    const builtOverlays: ItemOverlayEntry[] = [];
    for (const track of legacyComp.tracks) {
      if (track.suppressedUntilTurn !== undefined && track.suppressedUntilTurn > currentTurn) {
        continue;
      }
      const statModifiers =
        currentTier.bonusMagnitude > 0
          ? currentTier.targetStats.map((targetStat, idx) => ({
              id: `${ITEM_LEGACY_OVERLAY_PREFIX}${itemComp.instanceId}:${track.trackId}:${targetStat}:${idx}`,
              targetStat,
              value: currentTier.bonusMagnitude,
              bonusType: currentTier.bonusType,
              sourceType: 'item',
              sourceId: itemComp.itemId,
              sourcePath: `item:${itemComp.instanceId}/legacy:${track.trackId}/tier:${currentTier.tierId}`
            }))
          : [];

      const grantedTags: string[] = [
        LEGACY_ITEM_TAG,
        `legacy:tier_${currentTier.tierId}`,
        `legacy:gen_${legacyComp.generationCount}`,
        ...(legacyComp.isDesignatedHeirloom ? [HEIRLOOM_TAG] : []),
        ...track.unlockedTierIds.map((tId) => `legacy:unlocked_${tId}`)
      ];

      builtOverlays.push({
        overlayId: `${ITEM_LEGACY_OVERLAY_PREFIX}${track.trackId}`,
        sourceId: itemComp.itemId,
        sourcePath: `item:${itemComp.instanceId}/legacy:${track.trackId}`,
        ...(wielderEntityId !== undefined ? { applierId: wielderEntityId } : {}),
        powerLevel: legacyComp.generationCount,
        remainingTurns: -1,
        isPermanent: true,
        bonusMagnitude: currentTier.bonusMagnitude,
        grantedTags,
        statModifiers
      });
    }
    nextLegacyOverlays = builtOverlays;
  }

  let nextState = addComponent(state, itemEntityId, {
    ...itemComp,
    itemOverlays: [...nonLegacyOverlays, ...nextLegacyOverlays]
  });

  const existingTags = getComponent(nextState, itemEntityId, ComponentType.Tags) as TagsComponent | undefined;
  const tagSet = new Set<string>(existingTags?.tags ?? []);
  tagSet.add(LEGACY_ITEM_TAG);
  if (legacyComp.isDesignatedHeirloom) {
    tagSet.add(HEIRLOOM_TAG);
  }
  nextState = addComponent(nextState, itemEntityId, {
    type: ComponentType.Tags,
    tags: Array.from(tagSet)
  });

  return nextState;
}

/**
 * Returns all item EntityIds currently carried in `InventoryComponent` or equipped in `EquipmentComponent`
 * by `actorEntityId` that possess `ComponentType.ItemLegacy` (or the `heirloom` tag).
 *
 * @param state Current readonly GameState.
 * @param actorEntityId Owner actor EntityId.
 * @param filter Optional filter (`{ heirloomOnly?: boolean }`).
 * @returns Deduplicated array of legacy item EntityIds.
 */
export function collectActorLegacyItems(
  state: Readonly<GameState>,
  actorEntityId: EntityId,
  filter?: { readonly heirloomOnly?: boolean | undefined }
): ReadonlyArray<EntityId> {
  const candidateIds: EntityId[] = [];
  const inv = getComponent(state, actorEntityId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv) {
    candidateIds.push(...inv.items);
  }
  const eq = getComponent(state, actorEntityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (eq) {
    for (const slot of eq.slots) {
      if (slot.equippedItem !== null) {
        candidateIds.push(slot.equippedItem);
      }
    }
  }

  const seen = new Set<EntityId>();
  const result: EntityId[] = [];
  for (const itemId of candidateIds) {
    if (seen.has(itemId)) continue;
    seen.add(itemId);

    const legacy = getComponent(state, itemId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
    const tags = getComponent(state, itemId, ComponentType.Tags) as TagsComponent | undefined;
    const hasHeirloomTag = tags?.tags.includes(HEIRLOOM_TAG) ?? false;

    if (!legacy && !hasHeirloomTag) continue;
    if (filter?.heirloomOnly === true && !(legacy?.isDesignatedHeirloom === true || hasHeirloomTag)) {
      continue;
    }
    result.push(itemId);
  }
  return result;
}

/** Options for `consecrateItemLegacy`. */
export interface ConsecrateItemLegacyOptions {
  readonly isHeirloom?: boolean | undefined;
  readonly customName?: string | undefined;
  readonly omenText?: string | undefined;
  readonly initialDeed?: string | undefined;
  readonly trackId?: string | undefined;
  readonly legacyDefinitionId?: string | undefined;
  readonly durabilityProfile?: ItemLegacyDurabilityProfile | undefined;
}

/**
 * Consecrates an item entity into a storied `ItemLegacyComponent` (and optionally designates it as a
 * generational household heirloom, enforcing `maxDesignatedPerHousehold`).
 *
 * @param state Current immutable GameState.
 * @param ownerEntityId Wielder / founder actor EntityId.
 * @param itemEntityId Target item EntityId.
 * @param options Optional consecration metadata.
 * @returns `{ state, consecrated, reason? }`.
 */
export function consecrateItemLegacy(
  state: GameState,
  ownerEntityId: EntityId,
  itemEntityId: EntityId,
  options: ConsecrateItemLegacyOptions = {}
): { readonly state: GameState; readonly consecrated: boolean; readonly reason?: string | undefined } {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return { state, consecrated: false, reason: 'Target entity is not a valid item.' };
  }

  const config = resolveHeirloomScalingConfig(state);
  const isHeirloom = options.isHeirloom ?? true;
  if (isHeirloom) {
    const existingHeirlooms = collectActorLegacyItems(state, ownerEntityId, { heirloomOnly: true });
    if (!existingHeirlooms.includes(itemEntityId) && existingHeirlooms.length >= config.maxDesignatedPerHousehold) {
      return {
        state,
        consecrated: false,
        reason: `Maximum designated heirlooms (${config.maxDesignatedPerHousehold}) reached.`
      };
    }
  }

  const founderName = resolveEntityDisplayName(state, ownerEntityId, 'Founder');
  const currentTurn = state.globalTurn || 0;
  const existingLegacy = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  const trackId = options.trackId ?? DEFAULT_HEIRLOOM_TRACK_ID;
  const initialFame = (existingLegacy?.fameScore ?? 0) + (options.initialDeed ? config.famePerNotableDeed : 0);
  const generationCount = existingLegacy?.generationCount ?? 1;
  const resolvedTier = resolveHeirloomTier(config, generationCount, initialFame);

  let nextState = state;
  if (options.customName && options.customName.trim().length > 0) {
    nextState = addComponent(nextState, itemEntityId, {
      ...itemComp,
      customName: options.customName.trim()
    });
  }

  const initialTrack: ItemLegacyTrackState = {
    trackId,
    ...(options.legacyDefinitionId !== undefined ? { legacyDefinitionId: options.legacyDefinitionId } : {}),
    unlockedTierIds: [resolvedTier.tierId],
    completedRitualIds: [],
    unlockedLoreIds: []
  };

  const initialBond: ItemLegacyBondRecord = {
    wielderEntityId: ownerEntityId,
    trackId,
    bondedTurn: currentTurn,
    activeTierIds: [resolvedTier.tierId]
  };

  const resolvedDurabilityProfile: ItemLegacyDurabilityProfile =
    options.durabilityProfile ?? existingLegacy?.durabilityProfile ?? DEFAULT_LEGACY_ITEM_DURABILITY_PROFILE;

  const nextLegacy: ItemLegacyComponent = {
    type: ComponentType.ItemLegacy,
    founderEntityId: existingLegacy?.founderEntityId ?? ownerEntityId,
    founderName: existingLegacy?.founderName ?? founderName,
    consecratedTurn: existingLegacy?.consecratedTurn ?? currentTurn,
    generationCount,
    lineageOwnerNames:
      existingLegacy && existingLegacy.lineageOwnerNames.length > 0 ? existingLegacy.lineageOwnerNames : [founderName],
    notableDeeds: options.initialDeed
      ? [...(existingLegacy?.notableDeeds ?? []), options.initialDeed]
      : (existingLegacy?.notableDeeds ?? []),
    fameScore: initialFame,
    isDesignatedHeirloom: isHeirloom || (existingLegacy?.isDesignatedHeirloom ?? false),
    ...(options.omenText !== undefined
      ? { omenText: options.omenText }
      : existingLegacy?.omenText !== undefined
        ? { omenText: existingLegacy.omenText }
        : {}),
    tracks: existingLegacy && existingLegacy.tracks.length > 0 ? existingLegacy.tracks : [initialTrack],
    bonds: existingLegacy && existingLegacy.bonds.length > 0 ? existingLegacy.bonds : [initialBond],
    durabilityProfile: resolvedDurabilityProfile
  };

  nextState = addComponent(nextState, itemEntityId, nextLegacy);
  const existingStructural = getComponent(nextState, itemEntityId, ComponentType.Structural);
  if (
    existingStructural &&
    existingStructural.ruined !== true &&
    resolvedDurabilityProfile.minHitPoints !== undefined &&
    existingStructural.hp >= existingStructural.maxHp &&
    existingStructural.hp < resolvedDurabilityProfile.minHitPoints
  ) {
    nextState = addComponent(nextState, itemEntityId, {
      ...existingStructural,
      hp: resolvedDurabilityProfile.minHitPoints
    });
  }
  nextState = syncItemLegacyOverlays(nextState, itemEntityId, ownerEntityId);

  const itemName = resolveLegacyItemDisplayName(nextState, itemEntityId);
  const household = getActorHousehold(nextState, ownerEntityId);
  const houseLabel = household ? ` of ${household.name}` : '';
  nextState = addMessage(
    nextState,
    `${itemName} has been consecrated as a storied heirloom${houseLabel} by ${founderName}.`,
    MessageLogCategory.System
  );

  if (resolvedTier.emitRumor || options.initialDeed !== undefined) {
    nextState = emitItemLegacyRumor(
      nextState,
      itemEntityId,
      `Travelers speak of ${itemName}, the storied heirloom of ${founderName}${houseLabel}.`
    );
  }

  return { state: nextState, consecrated: true };
}

/**
 * Advances an item's generational lineage when passed down to `newOwnerEntityId` during heir succession,
 * incrementing `generationCount` and `fameScore`, unlocking the corresponding heirloom tier,
 * re-projecting `ItemOverlayEntry` bonuses, and emitting a gossip rumor when the item's legend grows.
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Legacy item EntityId being inherited.
 * @param newOwnerEntityId Inheriting heir EntityId.
 * @param newOwnerName Display name of the inheriting heir.
 * @param notableDeed Optional notable succession deed description.
 * @returns Updated GameState.
 */
export function advanceItemLegacyGeneration(
  state: GameState,
  itemEntityId: EntityId,
  newOwnerEntityId: EntityId,
  newOwnerName: string,
  notableDeed?: string
): GameState {
  let workingState = state;
  let existing = getComponent(workingState, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!existing) {
    workingState = consecrateItemLegacy(workingState, newOwnerEntityId, itemEntityId, { isHeirloom: true }).state;
    existing = getComponent(workingState, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
    if (!existing) return workingState;
  }

  const config = resolveHeirloomScalingConfig(workingState);
  const nextGen = existing.generationCount + 1;
  const nextFame = existing.fameScore + config.famePerGeneration + (notableDeed ? config.famePerNotableDeed : 0);
  const nextTier = resolveHeirloomTier(config, nextGen, nextFame);
  const currentTurn = workingState.globalTurn || 0;

  const nextOwners = existing.lineageOwnerNames.includes(newOwnerName)
    ? existing.lineageOwnerNames
    : [...existing.lineageOwnerNames, newOwnerName];
  const nextDeeds = notableDeed ? [...existing.notableDeeds, notableDeed] : existing.notableDeeds;

  const nextTracks: ReadonlyArray<ItemLegacyTrackState> = existing.tracks.map((tr, idx) =>
    idx === 0
      ? {
          ...tr,
          unlockedTierIds: tr.unlockedTierIds.includes(nextTier.tierId)
            ? tr.unlockedTierIds
            : [...tr.unlockedTierIds, nextTier.tierId]
        }
      : tr
  );

  const primaryTrackId = nextTracks[0]?.trackId ?? DEFAULT_HEIRLOOM_TRACK_ID;
  const nextBonds: ReadonlyArray<ItemLegacyBondRecord> = [
    ...existing.bonds.filter((b) => b.wielderEntityId !== newOwnerEntityId),
    {
      wielderEntityId: newOwnerEntityId,
      trackId: primaryTrackId,
      bondedTurn: currentTurn,
      activeTierIds: [nextTier.tierId]
    }
  ];

  const updated: ItemLegacyComponent = {
    ...existing,
    generationCount: nextGen,
    lineageOwnerNames: nextOwners,
    notableDeeds: nextDeeds,
    fameScore: nextFame,
    tracks: nextTracks,
    bonds: nextBonds
  };

  workingState = addComponent(workingState, itemEntityId, updated);
  workingState = syncItemLegacyOverlays(workingState, itemEntityId, newOwnerEntityId);

  const itemName = resolveLegacyItemDisplayName(workingState, itemEntityId);
  if (nextTier.emitRumor) {
    workingState = emitItemLegacyRumor(
      workingState,
      itemEntityId,
      `Have you heard? ${newOwnerName} now bears ${itemName}, a ${nextTier.label} passed down through ${nextGen} generations!`
    );
  }

  return workingState;
}

/**
 * Records a notable deed on a legacy item, increasing its `fameScore`, recalculating its tier overlay,
 * and propagating a rumor if its legend advances.
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Target legacy item EntityId.
 * @param deedSummary Concise description of the deed accomplished with the item.
 * @param wielderEntityId Optional wielder EntityId.
 * @returns Updated GameState.
 */
export function recordItemLegacyDeed(
  state: GameState,
  itemEntityId: EntityId,
  deedSummary: string,
  wielderEntityId?: EntityId
): GameState {
  const existing = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!existing) return state;

  const config = resolveHeirloomScalingConfig(state);
  const prevTier = resolveHeirloomTier(config, existing.generationCount, existing.fameScore);
  const nextFame = existing.fameScore + config.famePerNotableDeed;
  const nextTier = resolveHeirloomTier(config, existing.generationCount, nextFame);

  const nextTracks = existing.tracks.map((tr, idx) =>
    idx === 0 && !tr.unlockedTierIds.includes(nextTier.tierId)
      ? { ...tr, unlockedTierIds: [...tr.unlockedTierIds, nextTier.tierId] }
      : tr
  );

  let nextState = addComponent(state, itemEntityId, {
    ...existing,
    fameScore: nextFame,
    notableDeeds: [...existing.notableDeeds, deedSummary],
    tracks: nextTracks
  });
  nextState = syncItemLegacyOverlays(nextState, itemEntityId, wielderEntityId);

  if (nextTier.tierId !== prevTier.tierId || nextTier.emitRumor) {
    const itemName = resolveLegacyItemDisplayName(nextState, itemEntityId);
    nextState = emitItemLegacyRumor(
      nextState,
      itemEntityId,
      `Whispers spread of ${itemName} (${nextTier.label}): ${deedSummary}`
    );
  }
  return nextState;
}

/**
 * Unlocks a specific legacy tier ID (e.g., `'least'`, `'lesser'`, `'greater'`, `'epic'`) on a legacy track.
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Target item EntityId.
 * @param trackId Target legacy track ID.
 * @param tierId Tier ID to unlock.
 * @returns Updated GameState.
 */
export function unlockItemLegacyTier(
  state: GameState,
  itemEntityId: EntityId,
  trackId: string,
  tierId: string
): GameState {
  const existing = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!existing) return state;

  const hasTrack = existing.tracks.some((t) => t.trackId === trackId);
  const nextTracks: ReadonlyArray<ItemLegacyTrackState> = hasTrack
    ? existing.tracks.map((t) =>
        t.trackId === trackId && !t.unlockedTierIds.includes(tierId)
          ? { ...t, unlockedTierIds: [...t.unlockedTierIds, tierId] }
          : t
      )
    : [
        ...existing.tracks,
        {
          trackId,
          unlockedTierIds: [tierId],
          completedRitualIds: [],
          unlockedLoreIds: []
        }
      ];

  const nextState = addComponent(state, itemEntityId, { ...existing, tracks: nextTracks });
  return syncItemLegacyOverlays(nextState, itemEntityId);
}

/**
 * Marks a legacy ritual ID as completed on a legacy track (`Weapons of Legacy` ritual primitive).
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Target item EntityId.
 * @param trackId Target legacy track ID.
 * @param ritualId Completed ritual ID.
 * @returns Updated GameState.
 */
export function completeItemLegacyRitual(
  state: GameState,
  itemEntityId: EntityId,
  trackId: string,
  ritualId: string
): GameState {
  const existing = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!existing) return state;

  const nextTracks = existing.tracks.map((t) =>
    t.trackId === trackId && !t.completedRitualIds.includes(ritualId)
      ? { ...t, completedRitualIds: [...t.completedRitualIds, ritualId] }
      : t
  );
  return addComponent(state, itemEntityId, { ...existing, tracks: nextTracks });
}

/**
 * Unlocks a historical lore entry ID on a legacy track (Knowledge (history) / Bardic Lore / divination check primitive).
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Target item EntityId.
 * @param trackId Target legacy track ID.
 * @param loreId Historical lore entry ID to unlock.
 * @returns Updated GameState.
 */
export function unlockItemLegacyLore(
  state: GameState,
  itemEntityId: EntityId,
  trackId: string,
  loreId: string
): GameState {
  const existing = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!existing) return state;

  const nextTracks = existing.tracks.map((t) =>
    t.trackId === trackId && !t.unlockedLoreIds.includes(loreId)
      ? { ...t, unlockedLoreIds: [...t.unlockedLoreIds, loreId] }
      : t
  );
  return addComponent(state, itemEntityId, { ...existing, tracks: nextTracks });
}

/**
 * Bonds `wielderEntityId` to a track on `itemEntityId`, recording optional `personalCostSourcePath`
 * for revocable personal-cost modifiers.
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Target item EntityId.
 * @param wielderEntityId Wielder actor EntityId.
 * @param trackId Target track ID.
 * @param personalCostSourcePath Optional slash-delimited provenance path for personal-cost modifiers.
 * @returns Updated GameState.
 */
export function bondActorToItemLegacy(
  state: GameState,
  itemEntityId: EntityId,
  wielderEntityId: EntityId,
  trackId: string = DEFAULT_HEIRLOOM_TRACK_ID,
  personalCostSourcePath?: string
): GameState {
  const existing = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!existing) return state;

  const track = existing.tracks.find((t) => t.trackId === trackId);
  const bond: ItemLegacyBondRecord = {
    wielderEntityId,
    trackId,
    bondedTurn: state.globalTurn || 0,
    activeTierIds: track?.unlockedTierIds ?? [],
    ...(personalCostSourcePath !== undefined ? { personalCostSourcePath } : {})
  };

  const filteredBonds = existing.bonds.filter((b) => !(b.wielderEntityId === wielderEntityId && b.trackId === trackId));
  const nextState = addComponent(state, itemEntityId, {
    ...existing,
    bonds: [...filteredBonds, bond]
  });
  return syncItemLegacyOverlays(nextState, itemEntityId, wielderEntityId);
}

/**
 * Renounces or severs an actor's bond to a legacy item (`Renouncing a Legacy` / *Sever Legacy* primitive).
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Target item EntityId.
 * @param wielderEntityId Wielder actor EntityId whose bond is severed.
 * @param trackId Optional specific track ID (if omitted, renounces all tracks for `wielderEntityId`).
 * @returns Updated GameState.
 */
export function renounceItemLegacyBond(
  state: GameState,
  itemEntityId: EntityId,
  wielderEntityId: EntityId,
  trackId?: string
): GameState {
  const existing = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!existing) return state;

  const nextBonds = existing.bonds.map((b) => {
    if (b.wielderEntityId === wielderEntityId && (trackId === undefined || b.trackId === trackId)) {
      return { ...b, activeTierIds: [], renounced: true };
    }
    return b;
  });

  const nextState = addComponent(state, itemEntityId, { ...existing, bonds: nextBonds });
  return syncItemLegacyOverlays(nextState, itemEntityId);
}

/**
 * Temporarily suppresses a legacy track on `itemEntityId` until `untilTurn` (*Suppress Legacy* primitive),
 * immediately stripping active legacy overlays for that track while suppressed.
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Target item EntityId.
 * @param trackId Target legacy track ID.
 * @param untilTurn Global turn watermark until which the track remains suppressed.
 * @returns Updated GameState.
 */
export function suppressItemLegacyTrack(
  state: GameState,
  itemEntityId: EntityId,
  trackId: string,
  untilTurn: number
): GameState {
  const existing = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!existing) return state;

  const nextTracks = existing.tracks.map((t) => (t.trackId === trackId ? { ...t, suppressedUntilTurn: untilTurn } : t));
  const nextState = addComponent(state, itemEntityId, { ...existing, tracks: nextTracks });
  return syncItemLegacyOverlays(nextState, itemEntityId);
}

/**
 * Projects a `LegacyItemSummaryEntry` DTO for `itemEntityId`.
 *
 * @param state Current readonly GameState.
 * @param itemEntityId Legacy item EntityId.
 * @returns Populated `LegacyItemSummaryEntry` or `undefined` if not a legacy item.
 */
export function projectLegacyItemSummary(
  state: Readonly<GameState>,
  itemEntityId: EntityId
): LegacyItemSummaryEntry | undefined {
  const legacy = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (!legacy) return undefined;

  const config = resolveHeirloomScalingConfig(state);
  const tier = resolveHeirloomTier(config, legacy.generationCount, legacy.fameScore);

  return {
    itemEntityId,
    itemName: resolveLegacyItemDisplayName(state, itemEntityId),
    founderName: legacy.founderName,
    generationCount: legacy.generationCount,
    fameScore: legacy.fameScore,
    activeTierId: tier.tierId,
    activeTierLabel: tier.label,
    isDesignatedHeirloom: legacy.isDesignatedHeirloom,
    lineageOwnerNames: legacy.lineageOwnerNames,
    notableDeeds: legacy.notableDeeds,
    ...(legacy.omenText !== undefined ? { omenText: legacy.omenText } : {})
  };
}
