/**
 * @file D&D 3.5e Magic of Incarnum Engine (`incarnum.ts`):
 * Evaluates HD-by-HD Essentia Capacity, class meldshaping limits (`CON - 10` cap),
 * feat-granted soulmelds (`grantsSoulmeldSelection`), Chakra Binds with physical slot locks vs.
 * virtual non-blocking `totem` bind, dynamic natural-weapon injection, Swift-action Essentia
 * reinvestment, and active soulmeld teleportation (*Blink Shirt*).
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { CONSOLE_EFFECT_ID_PREFIX } from '../../../constants/protocol_keys.constants.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { syncEquipmentSlotOverlayLocks } from '../../../systems/inventory/equipment_slots.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { enterTargetingMode } from '../../../systems/targeting_primitives.ts';
import {
  evaluateTileTraversal,
  displaceEntityStep,
  getEntityMovementModes
} from '../../../systems/movement_displacement.ts';
import { evaluateFootprintOccupancy, getEntitySpatialProfile } from '../../../systems/movement_footprint.ts';
import {
  getEffectiveAllocatedPoints,
  reallocatePoolPoints,
  removePointAllocationPool,
  syncPointAllocationPool
} from '../../../systems/point_allocation.system.ts';
import type { EquipmentSlot } from '../../../types/campaign.types.ts';
import {
  ComponentType,
  type PointAllocationComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import { type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { computeEffectiveAbilityScore } from '../abilities.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { collectEquippedItemDAGContributions } from '../cartridge/dnd35e_equipped_item_dag.ts';
import { DND35E_INCARNUM_KEY, DND35E_RULE_KEY, buildWeaponTag } from '../constants/protocol_keys.constants.ts';
import { evaluateEffectBundle, parseParameterizedFeatId } from '../effect_bundle.ts';
import { computeEffectiveSubsystemClassLevel } from '../progression/prestige_advancement.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { runValidatedAction } from '../../../systems/effects/action_transaction.ts';
import { applyDeclarativeMagicEffects, hasValidDeclarativeMagicTarget } from './alternate_magic_helpers.ts';
import { isEntityInAntimagicZone } from './antimagic_zone.ts';
import { getCapabilityUnit } from '../modifiers/capability_units.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { evaluateSpatialCoverInState } from '../spatial/cover_senses.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData, NaturalWeaponDescriptor, StatModifier } from '../types/dnd35e.types.ts';
import {
  type DnD35ChakraId,
  type DnD35EssentiaReceptacleDescriptor,
  type DnD35RendProfile,
  type DnD35RuleOverrideEntry,
  type DnD35SoulmeldDefinition,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/**
 * Explicit HD-by-HD Essentia Capacity lookup table (*Magic of Incarnum* Table 2-1, p. 19).
 * Scales by Total Character Level (Total HD), NOT class level.
 */
export const ESSENTIA_CAPACITY_BY_HD: Readonly<Record<number, number>> = {
  1: 1,
  2: 1,
  3: 1,
  4: 1,
  5: 1,
  6: 2,
  7: 2,
  8: 2,
  9: 2,
  10: 2,
  11: 2,
  12: 3,
  13: 3,
  14: 3,
  15: 3,
  16: 3,
  17: 3,
  18: 4,
  19: 4,
  20: 4
};

const MAX_NON_EPIC_HD = 20;
const MIN_MELDSHAPING_CON_OFFSET = 10;

/**
 * Declarative Chakra metadata mapping each Magic of Incarnum chakra to its corresponding
 * Tier 1 `EquipmentSlot` (`null` for virtual chakras such as `totem` that never block gear).
 */
export interface ChakraSlotDescriptor {
  readonly chakraId: DnD35ChakraId;
  readonly label: string;
  readonly equipmentSlotType: EquipmentSlot | null;
  readonly locksEquipmentSlot: boolean;
}

export const CHAKRA_SLOT_DEFINITIONS: Readonly<Record<DnD35ChakraId, ChakraSlotDescriptor>> = {
  crown: { chakraId: 'crown', label: 'Crown', equipmentSlotType: 'head', locksEquipmentSlot: true },
  feet: { chakraId: 'feet', label: 'Feet', equipmentSlotType: 'foot', locksEquipmentSlot: true },
  hands: { chakraId: 'hands', label: 'Hands', equipmentSlotType: 'hand', locksEquipmentSlot: true },
  arms: { chakraId: 'arms', label: 'Arms', equipmentSlotType: 'arm', locksEquipmentSlot: true },
  brow: { chakraId: 'brow', label: 'Brow', equipmentSlotType: 'eyes', locksEquipmentSlot: true },
  shoulders: { chakraId: 'shoulders', label: 'Shoulders', equipmentSlotType: 'shoulders', locksEquipmentSlot: true },
  throat: { chakraId: 'throat', label: 'Throat', equipmentSlotType: 'neck', locksEquipmentSlot: true },
  waist: { chakraId: 'waist', label: 'Waist', equipmentSlotType: 'waist', locksEquipmentSlot: true },
  heart: { chakraId: 'heart', label: 'Heart', equipmentSlotType: 'torso', locksEquipmentSlot: true },
  soul: { chakraId: 'soul', label: 'Soul', equipmentSlotType: 'body', locksEquipmentSlot: true },
  totem: { chakraId: 'totem', label: 'Totem', equipmentSlotType: null, locksEquipmentSlot: false }
};

/**
 * Resolves the baseline Essentia Capacity for an actor of `totalHd` (*MoI* Table 2-1).
 */
export function computeEssentiaCapacityForHd(totalHd: number): number {
  const normalized = Math.max(1, Math.floor(totalHd));
  if (normalized <= MAX_NON_EPIC_HD) {
    return ESSENTIA_CAPACITY_BY_HD[normalized] ?? 1;
  }
  return Math.max(4, Math.floor((normalized + 5) / 6));
}

function lookupNumericClassMatrix(matrix: Readonly<Record<string, number>>, classLevel: number): number {
  const direct = matrix[String(classLevel)];
  if (direct !== undefined) return direct;
  let bestLevel = -1;
  let bestVal = 0;
  for (const [lvlStr, val] of Object.entries(matrix)) {
    const lvl = Number(lvlStr);
    if (!Number.isNaN(lvl) && lvl <= classLevel && lvl > bestLevel) {
      bestLevel = lvl;
      bestVal = val;
    }
  }
  return bestVal;
}

/** Computed actor meldshaping allowances, unlocked chakras, and feat-granted soulmelds. */
export interface ActorMeldshapingSummary {
  readonly totalHd: number;
  readonly baseEssentiaCapacity: number;
  readonly totalEssentia: number;
  readonly classShapedLimit: number;
  readonly shapedLimitByClassList: Readonly<Record<string, number>>;
  readonly meldshaperLevelByClassList: Readonly<Record<string, number>>;
  readonly featGrantedSoulmelds: ReadonlyArray<string>;
  readonly maxShapedSoulmelds: number;
  readonly maxChakraBinds: number;
  readonly eligibleClassLists: ReadonlyArray<string>;
  readonly unlockedChakras: ReadonlyArray<DnD35ChakraId>;
  readonly bonusCapacityByChakra: Readonly<Partial<Record<DnD35ChakraId, number>>>;
  readonly extraReceptacles: ReadonlyArray<DnD35EssentiaReceptacleDescriptor>;
}

/**
 * Returns `true` if any modifier in `statModifiers` targets Essentia pool size or Essentia capacity.
 */
export function hasIncarnumModifiers(statModifiers: ReadonlyArray<StatModifier> | undefined): boolean {
  if (!statModifiers || statModifiers.length === 0) return false;
  return statModifiers.some(
    (m) =>
      m.targetStat === DND35E_INCARNUM_KEY.EssentiaPoolStat ||
      m.targetStat === DND35E_INCARNUM_KEY.EssentiaCapacityStat ||
      m.targetStat.startsWith(DND35E_INCARNUM_KEY.EssentiaCapacityPrefix)
  );
}

/**
 * Lightweight guard returning `true` when an actor has active Incarnum state or modifiers
 * that warrant a live `syncActorIncarnumState` pass (e.g., on turn start or status expiry).
 */
export function hasIncarnumStateOrModifiers(
  state: GameState,
  entityId: EntityId,
  explicitData?: DnD35EntityData
): boolean {
  const pointComp = getComponent(state, entityId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;
  if (pointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId] !== undefined) return true;
  const dndData = explicitData ?? getDnD35EntityData(state, entityId);
  if ((dndData.shapedSoulmelds?.length ?? 0) > 0) return true;
  if (hasIncarnumModifiers(dndData.statModifiers)) return true;
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return false;
  if (dndData.raceId && (sysContent.races?.[dndData.raceId]?.essentiaPoolBonus ?? 0) > 0) return true;
  const inAmf = isEntityInAntimagicZone(state, entityId);
  if (inAmf) return false;
  const itemContrib = collectEquippedItemDAGContributions(state, entityId, dndData.suppressedBundleIds ?? [], []);
  return hasIncarnumModifiers(itemContrib.modifiers);
}

/**
 * Computes an actor's total meldshaping capacity, Essentia pool size, unlocked chakras,
 * chakra-specific capacity bonuses, and soulmelds unlocked via declarative `grantsSoulmeldSelection` feats.
 * Honors declarative `essentia_pool` `StatModifier`s from spells, statuses, feats, and equipped items.
 */
export function computeActorMeldshapingSummary(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined,
  extraStatModifiers?: ReadonlyArray<StatModifier> | undefined
): ActorMeldshapingSummary {
  const chassis = aggregateProgressionChassis(dndData.tracks, 0, dndData.levelAdjustment ?? 0);
  const totalHd = Math.max(1, chassis.totalHD);
  const baseEssentiaCapacity = computeEssentiaCapacityForHd(totalHd);
  const suppressedIds = dndData.suppressedBundleIds ?? [];

  let totalEssentia = 0;
  let rawClassShapedTotal = 0;
  let maxAbilityCap = 0;
  let maxChakraBinds = 0;
  const eligibleClassLists: string[] = [];
  const shapedLimitByClassList: Record<string, number> = {};
  const meldshaperLevelByClassList: Record<string, number> = {};
  const unlockedChakrasSet = new Set<DnD35ChakraId>();
  const bonusCapacityByChakra: Partial<Record<DnD35ChakraId, number>> = {};
  const extraReceptacles: DnD35EssentiaReceptacleDescriptor[] = [];
  const seenReceptacleIds = new Set<string>();
  const addReceptacle = (rec: DnD35EssentiaReceptacleDescriptor): void => {
    if (seenReceptacleIds.has(rec.receptacleId)) return;
    seenReceptacleIds.add(rec.receptacleId);
    extraReceptacles.push(rec);
  };

  if (dndData.raceId && sysContent?.races?.[dndData.raceId]) {
    const raceDef = sysContent.races[dndData.raceId]!;
    totalEssentia += raceDef.essentiaPoolBonus ?? 0;
    for (const rec of raceDef.essentiaReceptacles ?? []) addReceptacle(rec);
  }

  if (sysContent?.classes) {
    for (const track of dndData.tracks) {
      if (track.levels <= 0) continue;
      const cls = sysContent.classes[track.trackId];
      if (!cls) continue;
      totalEssentia += cls.essentiaPoolBonus ?? 0;
      for (const rec of cls.essentiaReceptacles ?? []) addReceptacle(rec);
      const mp = cls.meldshaperProfile;
      if (!mp) continue;

      if (!eligibleClassLists.includes(mp.meldshaperListId)) {
        eligibleClassLists.push(mp.meldshaperListId);
      }
      const govRaw = dndData.abilityScores?.[mp.governingAbility];
      const govEff = govRaw ? computeEffectiveAbilityScore(govRaw) : 10;
      const abilityCap = govEff === null ? 0 : Math.max(0, govEff - MIN_MELDSHAPING_CON_OFFSET);
      const effLevels = sysContent.classes
        ? computeEffectiveSubsystemClassLevel(dndData.tracks, cls, sysContent.classes, dndData.levelHistory, 'incarnum')
        : track.levels;
      const matrixShaped = lookupNumericClassMatrix(mp.soulmeldsByClassLevel, effLevels);

      totalEssentia += lookupNumericClassMatrix(mp.essentiaByClassLevel, effLevels);
      rawClassShapedTotal += matrixShaped;
      maxAbilityCap = Math.max(maxAbilityCap, abilityCap);
      shapedLimitByClassList[mp.meldshaperListId] =
        (shapedLimitByClassList[mp.meldshaperListId] ?? 0) + matrixShaped;
      meldshaperLevelByClassList[mp.meldshaperListId] = Math.max(
        meldshaperLevelByClassList[mp.meldshaperListId] ?? 0,
        effLevels
      );
      maxChakraBinds += lookupNumericClassMatrix(mp.chakraBindsByClassLevel, effLevels);

      for (const [lvlStr, chList] of Object.entries(mp.unlockedChakrasByClassLevel)) {
        const lvl = Number(lvlStr);
        if (!Number.isNaN(lvl) && lvl <= effLevels) {
          for (const ch of chList) unlockedChakrasSet.add(ch);
        }
      }
      for (const [lvlStr, capMap] of Object.entries(mp.bonusCapacityByChakraAtLevel)) {
        const lvl = Number(lvlStr);
        if (!Number.isNaN(lvl) && lvl <= effLevels) {
          for (const [chKey, bonus] of Object.entries(capMap)) {
            const ch = chKey as DnD35ChakraId;
            if (bonus !== undefined) {
              bonusCapacityByChakra[ch] = Math.max(bonusCapacityByChakra[ch] ?? 0, bonus);
            }
          }
        }
      }
    }
  }

  const featGrantedSoulmelds: string[] = [];
  let bonusShapedFromFeats = 0;
  let featEssentiaNonMeldshaper = 0;
  let featEssentiaMeldshaper = 0;
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeatId);
    if (suppressedIds.includes(rawFeatId) || suppressedIds.includes(baseFeatId)) continue;
    const featDef = sysContent?.feats?.[rawFeatId] ?? sysContent?.feats?.[baseFeatId];
    if (!featDef) continue;
    const baseBonus = featDef.essentiaPoolBonus ?? featDef.effectBundle?.essentiaPoolBonus ?? 0;
    const meldBonus = featDef.essentiaPoolBonusIfMeldshaper ?? featDef.effectBundle?.essentiaPoolBonusIfMeldshaper;
    featEssentiaNonMeldshaper += baseBonus;
    featEssentiaMeldshaper += meldBonus !== undefined ? meldBonus : baseBonus;
    const featRec = featDef.essentiaReceptacle ?? featDef.effectBundle?.essentiaReceptacle;
    if (featRec) addReceptacle(featRec);
    const grant = featDef.grantsSoulmeldSelection;
    if (!grant) continue;
    if (grant.bonusShapedSlot) bonusShapedFromFeats += 1;
    if (targetId && sysContent?.soulmelds?.[targetId] && !featGrantedSoulmelds.includes(targetId)) {
      featGrantedSoulmelds.push(targetId);
    }
  }
  const classShapedLimit = eligibleClassLists.length > 0 ? Math.min(rawClassShapedTotal, maxAbilityCap) : 0;
  const maxShapedSoulmelds = classShapedLimit + bonusShapedFromFeats;
  totalEssentia += maxShapedSoulmelds > 0 ? featEssentiaMeldshaper : featEssentiaNonMeldshaper;

  const combinedStatModifiers: ReadonlyArray<StatModifier> =
    extraStatModifiers && extraStatModifiers.length > 0
      ? [...(dndData.statModifiers ?? []), ...extraStatModifiers]
      : (dndData.statModifiers ?? []);
  const essentiaPoolModDelta = resolveTypedModifiers(
    combinedStatModifiers.filter((m) => m.targetStat === DND35E_INCARNUM_KEY.EssentiaPoolStat)
  );
  totalEssentia = Math.max(0, totalEssentia + essentiaPoolModDelta);

  return {
    totalHd,
    baseEssentiaCapacity,
    totalEssentia,
    classShapedLimit,
    shapedLimitByClassList,
    meldshaperLevelByClassList,
    featGrantedSoulmelds,
    maxShapedSoulmelds,
    maxChakraBinds,
    eligibleClassLists,
    unlockedChakras: Array.from(unlockedChakrasSet),
    bonusCapacityByChakra,
    extraReceptacles
  };
}

/**
 * Resolves the actor's effective meldshaper level for a specific soulmeld (MoI p. 20, p. 40):
 * - Uses the highest meldshaper level among the actor's classes whose class list includes `meldDef`.
 * - Falls back to `floor(totalHd / 2)` (minimum 1) for feat-shaped soulmelds on non-meldshapers.
 */
export function resolveSoulmeldMeldshaperLevel(
  meldDef: DnD35SoulmeldDefinition,
  summary: ActorMeldshapingSummary
): number {
  let best = 0;
  for (const listId of meldDef.classLists) {
    const ml = summary.meldshaperLevelByClassList[listId] ?? 0;
    if (ml > best) best = ml;
  }
  return best > 0 ? best : Math.max(1, Math.floor(summary.totalHd / 2));
}

/**
 * Verifies that a set of shaped soulmeld IDs fits within per-class soulmeld slot quotas
 * (MoI p. 20: multiclass meldshapers track shaped slots per class list, with overlap melds
 * able to occupy a slot from any eligible class list; feat-granted melds do not consume class slots).
 */
export function canFitSoulmeldsWithinClassQuotas(
  meldIds: ReadonlyArray<string>,
  summary: ActorMeldshapingSummary,
  sysContent: DnD35SystemContent
): boolean {
  const nonFeatMelds = meldIds.filter((id) => !summary.featGrantedSoulmelds.includes(id));
  if (nonFeatMelds.length === 0) return true;
  if (nonFeatMelds.length > summary.classShapedLimit) return false;

  const remaining: Record<string, number> = { ...summary.shapedLimitByClassList };
  const assign = (idx: number): boolean => {
    if (idx >= nonFeatMelds.length) return true;
    const meld = sysContent.soulmelds?.[nonFeatMelds[idx]!];
    if (!meld) return false;
    for (const listId of meld.classLists) {
      if ((remaining[listId] ?? 0) > 0) {
        remaining[listId] = (remaining[listId] ?? 0) - 1;
        if (assign(idx + 1)) return true;
        remaining[listId] = (remaining[listId] ?? 0) + 1;
      }
    }
    return false;
  };
  return assign(0);
}

/**
 * Resolves the effective Essentia capacity for a shaped soulmeld, adding any active chakra bind
 * bonus capacity (e.g., Totemist +1 Essentia capacity on Totem chakra bind at level 2+),
 * global `essentia_capacity`, list-scoped `essentia_capacity:list:<classList>`,
 * meld-scoped `essentia_capacity:<meldId>`, and chakra-scoped `essentia_capacity:<chakra>` modifiers.
 */
export function resolveSoulmeldEssentiaCapacity(
  meldId: string,
  summary: ActorMeldshapingSummary,
  boundSoulmelds: Readonly<Record<string, string>> | undefined,
  statModifiers?: ReadonlyArray<StatModifier> | undefined,
  meldClassLists?: ReadonlyArray<string> | undefined
): number {
  let capacity = summary.baseEssentiaCapacity;
  const boundChakrasForMeld: DnD35ChakraId[] = [];
  for (const [chakraStr, boundMeldId] of Object.entries(boundSoulmelds ?? {})) {
    if (boundMeldId !== meldId) continue;
    const chakra = chakraStr as DnD35ChakraId;
    boundChakrasForMeld.push(chakra);
    const bonus = summary.bonusCapacityByChakra[chakra] ?? 0;
    capacity += bonus;
  }
  if (statModifiers && statModifiers.length > 0) {
    capacity += resolveTypedModifiers(
      statModifiers.filter((m) => m.targetStat === DND35E_INCARNUM_KEY.EssentiaCapacityStat)
    );
    const meldScopedTarget = `${DND35E_INCARNUM_KEY.EssentiaCapacityPrefix}${meldId}`;
    capacity += resolveTypedModifiers(statModifiers.filter((m) => m.targetStat === meldScopedTarget));
    if (meldClassLists && meldClassLists.length > 0) {
      let bestListBonus = 0;
      for (const listId of meldClassLists) {
        const listTarget = `${DND35E_INCARNUM_KEY.EssentiaCapacityListPrefix}${listId}`;
        const listBonus = resolveTypedModifiers(statModifiers.filter((m) => m.targetStat === listTarget));
        if (listBonus > bestListBonus) bestListBonus = listBonus;
      }
      capacity += bestListBonus;
    }
    for (const chakra of boundChakrasForMeld) {
      const chakraScopedTarget = `${DND35E_INCARNUM_KEY.EssentiaCapacityPrefix}${chakra}`;
      capacity += resolveTypedModifiers(statModifiers.filter((m) => m.targetStat === chakraScopedTarget));
    }
  }
  return Math.max(0, capacity);
}

function getEffectiveBoundSoulmelds(
  shapedIds: ReadonlyArray<string>,
  rawBounds: Readonly<Record<string, string>> | undefined,
  summary: ActorMeldshapingSummary
): Readonly<Record<string, string>> {
  if (!rawBounds) return {};
  const shapedSet = new Set(shapedIds);
  const unlockedSet = new Set(summary.unlockedChakras);
  const effective: Record<string, string> = {};
  let count = 0;
  for (const [chakraStr, meldId] of Object.entries(rawBounds)) {
    if (count >= summary.maxChakraBinds) break;
    const chakra = chakraStr as DnD35ChakraId;
    if (!unlockedSet.has(chakra) || !shapedSet.has(meldId)) continue;
    effective[chakra] = meldId;
    count += 1;
  }
  return effective;
}

/**
 * Synchronizes an actor's Incarnum state across `DnD35EntityData`, Tier 1 `PointAllocationComponent` (`essentia`),
 * and Tier 1 `EquipmentSlotInstance.lockedByOverlayId` overlays.
 */
export function syncActorIncarnumState(
  state: GameState,
  entityId: EntityId,
  explicitData?: DnD35EntityData,
  explicitSysContent?: DnD35SystemContent | null,
  options?: { readonly applyAllocationLocks?: boolean }
): GameState {
  const sysContent = explicitSysContent ?? getDnD35SystemContent(state.campaign);
  if (!sysContent) return state;

  const dndData = explicitData ?? getDnD35EntityData(state, entityId);
  const inAmf = isEntityInAntimagicZone(state, entityId);
  const equippedItemModifiers = inAmf
    ? []
    : collectEquippedItemDAGContributions(state, entityId, dndData.suppressedBundleIds ?? [], []).modifiers;
  const allStatModifiers: ReadonlyArray<StatModifier> =
    equippedItemModifiers.length > 0
      ? [...(dndData.statModifiers ?? []), ...equippedItemModifiers]
      : (dndData.statModifiers ?? []);
  const summary = computeActorMeldshapingSummary(dndData, sysContent, equippedItemModifiers);

  // Merge user-selected shaped soulmelds with feat-granted soulmelds, honoring per-class quotas & total cap
  const candidateShaped = Array.from(
    new Set([...summary.featGrantedSoulmelds, ...(dndData.shapedSoulmelds ?? [])])
  ).filter((id) => sysContent.soulmelds?.[id] !== undefined);
  const validShaped: string[] = [];
  for (const meldId of candidateShaped) {
    if (validShaped.length >= summary.maxShapedSoulmelds) break;
    if (canFitSoulmeldsWithinClassQuotas([...validShaped, meldId], summary, sysContent)) {
      validShaped.push(meldId);
    }
  }
  const validBounds = getEffectiveBoundSoulmelds(validShaped, dndData.boundSoulmelds, summary);

  const shapedChanged =
    validShaped.length !== (dndData.shapedSoulmelds ?? []).length ||
    validShaped.some((id, idx) => dndData.shapedSoulmelds?.[idx] !== id);
  const prevBoundEntries = Object.entries(dndData.boundSoulmelds ?? {});
  const nextBoundEntries = Object.entries(validBounds);
  const boundsChanged =
    nextBoundEntries.length !== prevBoundEntries.length ||
    nextBoundEntries.some(([ch, id]) => dndData.boundSoulmelds?.[ch] !== id);

  let nextState = state;
  if (shapedChanged || boundsChanged) {
    const updatedData: DnD35EntityData = {
      ...dndData,
      shapedSoulmelds: validShaped,
      boundSoulmelds: validBounds
    };
    nextState = setDnD35EntityData(nextState, entityId, updatedData);
  }

  // Sync Tier 1 PointAllocationComponent ('essentia')
  if (summary.totalEssentia > 0 || validShaped.length > 0 || summary.extraReceptacles.length > 0) {
    const globalCapBonus = resolveTypedModifiers(
      allStatModifiers.filter((m) => m.targetStat === DND35E_INCARNUM_KEY.EssentiaCapacityStat)
    );
    const capacityByReceptacle: Record<string, number> = {};
    for (const meldId of validShaped) {
      capacityByReceptacle[meldId] = resolveSoulmeldEssentiaCapacity(
        meldId,
        summary,
        validBounds,
        allStatModifiers,
        sysContent.soulmelds?.[meldId]?.classLists
      );
    }
    const prevPointComp = getComponent(nextState, entityId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    const prevEssPool = prevPointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId];
    const lockedReceptacleIds: string[] = [];
    for (const rec of summary.extraReceptacles) {
      const scopedRecTarget = `${DND35E_INCARNUM_KEY.EssentiaCapacityPrefix}${rec.receptacleId}`;
      const scopedRecBonus = resolveTypedModifiers(
        allStatModifiers.filter((m) => m.targetStat === scopedRecTarget)
      );
      capacityByReceptacle[rec.receptacleId] = Math.max(
        0,
        summary.baseEssentiaCapacity + rec.capacityBonus + globalCapBonus + scopedRecBonus
      );
      if (
        options?.applyAllocationLocks === true &&
        rec.lockUntilRest &&
        (prevEssPool?.allocations[rec.receptacleId] ?? 0) > 0
      ) {
        lockedReceptacleIds.push(rec.receptacleId);
      }
    }
    nextState = syncPointAllocationPool(nextState, entityId, {
      poolId: DND35E_INCARNUM_KEY.EssentiaPoolId,
      totalPoints: summary.totalEssentia,
      defaultCapacity: Math.max(0, summary.baseEssentiaCapacity + globalCapBonus),
      capacityByReceptacle,
      validReceptacleIds: [...validShaped, ...summary.extraReceptacles.map((r) => r.receptacleId)],
      ...(lockedReceptacleIds.length > 0 ? { lockedReceptacleIds } : {})
    });

    // Honor declarative `perfect_meldshaper_max_essentia` rule overrides from active statuses or features
    if (validShaped.length > 0 && collectActivePerfectMeldshaperRule(nextState, entityId, dndData, sysContent)) {
      const syncedPointComp = getComponent(nextState, entityId, ComponentType.PointAllocation) as
        PointAllocationComponent | undefined;
      const syncedEssPool = syncedPointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId];
      if (syncedPointComp && syncedEssPool) {
        const nextOverrides: Record<string, { readonly points: number; readonly expiresTurn: number }> = {
          ...(syncedEssPool.effectivePointOverrides ?? {})
        };
        const minExpiry = (nextState.globalTurn ?? 0) + 1;
        for (const meldId of validShaped) {
          const cap = capacityByReceptacle[meldId] ?? syncedEssPool.defaultCapacity;
          const prevOv = nextOverrides[meldId];
          nextOverrides[meldId] = {
            points: Math.max(prevOv?.points ?? 0, cap),
            expiresTurn: Math.max(prevOv?.expiresTurn ?? 0, minExpiry)
          };
        }
        nextState = addComponent(nextState, entityId, {
          ...syncedPointComp,
          pools: {
            ...syncedPointComp.pools,
            [DND35E_INCARNUM_KEY.EssentiaPoolId]: {
              ...syncedEssPool,
              effectivePointOverrides: nextOverrides
            }
          }
        });
      }
    }
  } else {
    nextState = removePointAllocationPool(nextState, entityId, DND35E_INCARNUM_KEY.EssentiaPoolId);
  }

  // Sync Tier 1 EquipmentSlotInstance overlay locks for physical chakra binds (skip virtual 'totem' and Split Chakra)
  const latestData = getDnD35EntityData(nextState, entityId);
  const hasSplitChakra = collectActiveSplitChakraRule(latestData, sysContent);
  const desiredLocksBySlotType: Record<string, string> = {};
  if (!hasSplitChakra) {
    for (const [chakraStr, meldId] of Object.entries(validBounds)) {
      const desc = CHAKRA_SLOT_DEFINITIONS[chakraStr as DnD35ChakraId];
      if (desc?.locksEquipmentSlot && desc.equipmentSlotType !== null) {
        desiredLocksBySlotType[desc.equipmentSlotType] =
          `${DND35E_INCARNUM_KEY.OverlayPrefixChakra}${chakraStr}:${meldId}`;
      }
    }
  }
  return syncEquipmentSlotOverlayLocks(
    nextState,
    entityId,
    DND35E_INCARNUM_KEY.OverlayPrefixChakra,
    desiredLocksBySlotType
  );
}

function collectActivePerfectMeldshaperRule(
  state: GameState,
  entityId: EntityId,
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent
): boolean {
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (
    statusComp?.activeEffects.some(
      (eff) => eff.duration > 0 && eff.grantedTags?.includes(DND35E_RULE_KEY.PerfectMeldshaperMaxEssentia) === true
    )
  ) {
    return true;
  }
  const suppressed = dndData.suppressedBundleIds ?? [];
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    if (suppressed.includes(rawFeatId) || suppressed.includes(baseFeatId)) continue;
    const featDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseFeatId];
    const overrides = [...(featDef?.ruleOverrides ?? []), ...(featDef?.effectBundle?.ruleOverrides ?? [])];
    if (overrides.some((r) => r.ruleKey === DND35E_RULE_KEY.PerfectMeldshaperMaxEssentia && r.value === true)) {
      return true;
    }
  }
  return false;
}

function collectActiveSplitChakraRule(dndData: DnD35EntityData, sysContent: DnD35SystemContent): boolean {
  const suppressed = dndData.suppressedBundleIds ?? [];
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    if (suppressed.includes(rawFeatId) || suppressed.includes(baseFeatId)) continue;
    const featDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseFeatId];
    const overrides = [...(featDef?.ruleOverrides ?? []), ...(featDef?.effectBundle?.ruleOverrides ?? [])];
    if (overrides.some((r) => r.ruleKey === DND35E_RULE_KEY.SplitChakra && r.value === true)) {
      return true;
    }
  }
  return false;
}

/** Result of mutating an actor's shaped or bound soulmelds. */
export interface SoulmeldMutationResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly reason?: string | undefined;
}

/**
 * Shapes (or adds to active shaped set) `soulmeldId` on `entityId`, checking eligibility & cap.
 */
export function shapeActorSoulmeld(state: GameState, entityId: EntityId, soulmeldId: string): SoulmeldMutationResult {
  const sysContent = getDnD35SystemContent(state.campaign);
  const meldDef = sysContent?.soulmelds?.[soulmeldId];
  if (!sysContent || !meldDef) {
    return { state, success: false, reason: `Unknown soulmeld "${soulmeldId}".` };
  }

  const dndData = getDnD35EntityData(state, entityId);
  const summary = computeActorMeldshapingSummary(dndData, sysContent);
  const isFeatGranted = summary.featGrantedSoulmelds.includes(soulmeldId);
  const isInClassList = meldDef.classLists.some((c) => summary.eligibleClassLists.includes(c));
  if (!isFeatGranted && !isInClassList) {
    return {
      state,
      success: false,
      reason: `${meldDef.name} is not on any active meldshaping class list.`
    };
  }

  const currentShaped = dndData.shapedSoulmelds ?? [];
  if (currentShaped.includes(soulmeldId)) {
    return { state, success: true };
  }
  if (currentShaped.length >= summary.maxShapedSoulmelds) {
    return {
      state,
      success: false,
      reason: `Cannot shape ${meldDef.name}: maximum of ${summary.maxShapedSoulmelds} shaped soulmeld(s) already reached.`
    };
  }
  if (!canFitSoulmeldsWithinClassQuotas([...currentShaped, soulmeldId], summary, sysContent)) {
    return {
      state,
      success: false,
      reason: `Cannot shape ${meldDef.name}: no remaining class soulmeld slots for ${meldDef.classLists.join('/')}.`
    };
  }

  const nextData: DnD35EntityData = {
    ...dndData,
    shapedSoulmelds: [...currentShaped, soulmeldId]
  };
  let nextState = setDnD35EntityData(state, entityId, nextData);
  nextState = syncActorIncarnumState(nextState, entityId, nextData, sysContent);
  return { state: nextState, success: true };
}

/**
 * Unshapes `soulmeldId` (and unbinds it if currently bound to any chakra).
 */
export function unshapeActorSoulmeld(state: GameState, entityId: EntityId, soulmeldId: string): SoulmeldMutationResult {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, entityId);
  const currentShaped = dndData.shapedSoulmelds ?? [];
  if (!currentShaped.includes(soulmeldId)) {
    return { state, success: false, reason: `Soulmeld "${soulmeldId}" is not currently shaped.` };
  }
  const summary = computeActorMeldshapingSummary(dndData, sysContent);
  if (summary.featGrantedSoulmelds.includes(soulmeldId)) {
    return {
      state,
      success: false,
      reason: `Soulmeld "${soulmeldId}" is permanently shaped via feat selection.`
    };
  }

  const nextShaped = currentShaped.filter((id) => id !== soulmeldId);
  const nextBounds: Record<string, string> = {};
  for (const [ch, id] of Object.entries(dndData.boundSoulmelds ?? {})) {
    if (id !== soulmeldId) nextBounds[ch] = id;
  }
  const nextData: DnD35EntityData = { ...dndData, shapedSoulmelds: nextShaped, boundSoulmelds: nextBounds };
  let nextState = setDnD35EntityData(state, entityId, nextData);
  nextState = syncActorIncarnumState(nextState, entityId, nextData, sysContent);
  return { state: nextState, success: true };
}

/**
 * Binds an already-shaped soulmeld to an unlocked chakra bind slot.
 */
export function bindActorSoulmeldToChakra(
  state: GameState,
  entityId: EntityId,
  soulmeldId: string,
  chakraId: DnD35ChakraId
): SoulmeldMutationResult {
  const sysContent = getDnD35SystemContent(state.campaign);
  const meldDef = sysContent?.soulmelds?.[soulmeldId];
  if (!sysContent || !meldDef) {
    return { state, success: false, reason: `Unknown soulmeld "${soulmeldId}".` };
  }

  const dndData = getDnD35EntityData(state, entityId);
  const summary = computeActorMeldshapingSummary(dndData, sysContent);
  if ((dndData.rapidShapedSoulmeldIds ?? []).includes(soulmeldId)) {
    return {
      state,
      success: false,
      reason: `${meldDef.name} was reshaped mid-day via Rapid Meldshaping and cannot be bound to a chakra until you rest.`
    };
  }
  if (!(dndData.shapedSoulmelds ?? []).includes(soulmeldId)) {
    return { state, success: false, reason: `Shape ${meldDef.name} before binding it to ${chakraId}.` };
  }
  if (!meldDef.chakras.includes(chakraId)) {
    return { state, success: false, reason: `${meldDef.name} cannot be bound to the ${chakraId} chakra.` };
  }
  if (!summary.unlockedChakras.includes(chakraId)) {
    return { state, success: false, reason: `The ${chakraId} chakra is not unlocked yet.` };
  }

  const nextBounds: Record<string, string> = {};
  for (const [ch, id] of Object.entries(dndData.boundSoulmelds ?? {})) {
    if (id !== soulmeldId && ch !== chakraId) {
      nextBounds[ch] = id;
    }
  }
  if (Object.keys(nextBounds).length >= summary.maxChakraBinds) {
    return {
      state,
      success: false,
      reason: `Cannot bind ${meldDef.name}: maximum chakra bind limit (${summary.maxChakraBinds}) already in use.`
    };
  }
  nextBounds[chakraId] = soulmeldId;

  const nextData: DnD35EntityData = { ...dndData, boundSoulmelds: nextBounds };
  let nextState = setDnD35EntityData(state, entityId, nextData);
  nextState = syncActorIncarnumState(nextState, entityId, nextData, sysContent);
  return { state: nextState, success: true };
}

/**
 * Unbinds whichever soulmeld is currently bound to `chakraId`.
 */
export function unbindActorChakra(
  state: GameState,
  entityId: EntityId,
  chakraId: DnD35ChakraId
): SoulmeldMutationResult {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, entityId);
  const current = dndData.boundSoulmelds ?? {};
  if (current[chakraId] === undefined) {
    return { state, success: false, reason: `No soulmeld is bound to the ${chakraId} chakra.` };
  }
  const nextBounds: Record<string, string> = {};
  for (const [ch, id] of Object.entries(current)) {
    if (ch !== chakraId) nextBounds[ch] = id;
  }
  const nextData: DnD35EntityData = { ...dndData, boundSoulmelds: nextBounds };
  let nextState = setDnD35EntityData(state, entityId, nextData);
  nextState = syncActorIncarnumState(nextState, entityId, nextData, sysContent);
  return { state: nextState, success: true };
}

/**
 * Atomically reshapes an existing shaped soulmeld into a new eligible soulmeld (`Gap 12`, *Rapid Meldshaping*).
 * Validates both unshape and target shape legality BEFORE consuming actions or marking the new meld
 * non-bindable until next 8h rest.
 */
export function executeSoulmeldReshape(
  state: GameState,
  entityId: EntityId,
  unshapeMeldId: string,
  shapeMeldId: string,
  options?: {
    readonly actionCost?: 'full_round' | 'standard' | 'move' | 'swift' | undefined;
    readonly blocksChakraBindUntilRest?: boolean | undefined;
    readonly consumeAction?: boolean | undefined;
  }
): SoulmeldMutationResult {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, entityId);
  const summary = computeActorMeldshapingSummary(dndData, sysContent);
  const shaped = dndData.shapedSoulmelds ?? [];

  if (!shaped.includes(unshapeMeldId)) {
    return { state, success: false, reason: `Cannot reshape: "${unshapeMeldId}" is not currently shaped.` };
  }
  if (summary.featGrantedSoulmelds.includes(unshapeMeldId)) {
    return { state, success: false, reason: `Cannot reshape permanently feat-shaped soulmeld "${unshapeMeldId}".` };
  }
  const targetMeld = sysContent?.soulmelds?.[shapeMeldId];
  if (!sysContent || !targetMeld) {
    return { state, success: false, reason: `Unknown target soulmeld "${shapeMeldId}".` };
  }
  if (shaped.includes(shapeMeldId)) {
    return { state, success: false, reason: `${targetMeld.name} is already shaped.` };
  }
  const isFeatGranted = summary.featGrantedSoulmelds.includes(shapeMeldId);
  const isInClassList = targetMeld.classLists.some((c) => summary.eligibleClassLists.includes(c));
  if (!isFeatGranted && !isInClassList) {
    return { state, success: false, reason: `${targetMeld.name} is not on any active meldshaping class list.` };
  }

  let nextBudget = dndData.actionBudget;
  if (options?.consumeAction !== false && nextBudget) {
    const costRes = consumeActionCostFromBudget(nextBudget, options?.actionCost ?? 'full_round');
    if (!costRes.allowed) {
      return { state, success: false, reason: costRes.reason ?? 'Insufficient action to reshape soulmeld.' };
    }
    nextBudget = costRes.budget;
  }

  const nextShaped = [...shaped.filter((id) => id !== unshapeMeldId), shapeMeldId];
  if (!canFitSoulmeldsWithinClassQuotas(nextShaped, summary, sysContent)) {
    return {
      state,
      success: false,
      reason: `Cannot reshape into ${targetMeld.name}: per-class soulmeld slot quota for ${targetMeld.classLists.join('/')} would be exceeded.`
    };
  }
  const nextBounds: Record<string, string> = {};
  for (const [ch, id] of Object.entries(dndData.boundSoulmelds ?? {})) {
    if (id !== unshapeMeldId) nextBounds[ch] = id;
  }
  const nextRapid =
    options?.blocksChakraBindUntilRest !== false
      ? Array.from(new Set([...(dndData.rapidShapedSoulmeldIds ?? []), shapeMeldId]))
      : dndData.rapidShapedSoulmeldIds;

  const nextData: DnD35EntityData = {
    ...dndData,
    shapedSoulmelds: nextShaped,
    boundSoulmelds: nextBounds,
    ...(nextRapid !== undefined ? { rapidShapedSoulmeldIds: nextRapid } : {}),
    ...(nextBudget !== undefined ? { actionBudget: nextBudget } : {})
  };
  let nextState = setDnD35EntityData(state, entityId, nextData);
  nextState = syncActorIncarnumState(nextState, entityId, nextData, sysContent);
  return {
    state: addMessage(
      nextState,
      `Reshaped soulmeld "${unshapeMeldId}" into ${targetMeld.name}.`,
      MessageLogCategory.System
    ),
    success: true
  };
}

/**
 * Atomically unbinds any soulmeld currently bound to `chakraId` and binds `targetMeldId`
 * to `chakraId` instead (e.g., Totemist *Rebind Totem Soulmeld*).
 * Follows strict Validate -> Execute -> Commit ordering before mutating state or consuming actions.
 */
export function rebindActorChakraSoulmeld(
  state: GameState,
  entityId: EntityId,
  chakraId: DnD35ChakraId,
  targetMeldId: string,
  options?: {
    readonly actionCost?: 'full_round' | 'standard' | 'move' | 'swift' | undefined;
    readonly consumeAction?: boolean | undefined;
  }
): SoulmeldMutationResult {
  const sysContent = getDnD35SystemContent(state.campaign);
  const targetMeld = sysContent?.soulmelds?.[targetMeldId];
  if (!sysContent || !targetMeld) {
    return { state, success: false, reason: `Unknown soulmeld "${targetMeldId}".` };
  }

  const dndData = getDnD35EntityData(state, entityId);
  const summary = computeActorMeldshapingSummary(dndData, sysContent);
  if ((dndData.rapidShapedSoulmeldIds ?? []).includes(targetMeldId)) {
    return {
      state,
      success: false,
      reason: `${targetMeld.name} was reshaped mid-day via Rapid Meldshaping and cannot be bound until you rest.`
    };
  }
  if (!(dndData.shapedSoulmelds ?? []).includes(targetMeldId)) {
    return { state, success: false, reason: `Shape ${targetMeld.name} before binding it to ${chakraId}.` };
  }
  if (!targetMeld.chakras.includes(chakraId)) {
    return { state, success: false, reason: `${targetMeld.name} cannot be bound to the ${chakraId} chakra.` };
  }
  if (!summary.unlockedChakras.includes(chakraId)) {
    return { state, success: false, reason: `The ${chakraId} chakra is not unlocked yet.` };
  }
  const currentBound = dndData.boundSoulmelds?.[chakraId];
  if (currentBound === targetMeldId) {
    return { state, success: false, reason: `${targetMeld.name} is already bound to the ${chakraId} chakra.` };
  }

  const actionCost = options?.actionCost ?? 'full_round';
  const consumeAction = options?.consumeAction !== false;
  let committedBudget = dndData.actionBudget;
  if (consumeAction && dndData.actionBudget) {
    const budgetCheck = consumeActionCostFromBudget(dndData.actionBudget, actionCost);
    if (!budgetCheck.allowed) {
      return { state, success: false, reason: `Not enough action budget (${actionCost}) to rebind ${chakraId}.` };
    }
    committedBudget = budgetCheck.budget;
  }

  const nextBounds: Record<string, string> = {};
  for (const [ch, id] of Object.entries(dndData.boundSoulmelds ?? {})) {
    if (ch !== chakraId && id !== targetMeldId) {
      nextBounds[ch] = id;
    }
  }
  if (Object.keys(nextBounds).length >= summary.maxChakraBinds) {
    return {
      state,
      success: false,
      reason: `Cannot rebind ${targetMeld.name}: maximum chakra bind limit (${summary.maxChakraBinds}) already in use.`
    };
  }
  nextBounds[chakraId] = targetMeldId;

  const nextData: DnD35EntityData = {
    ...dndData,
    boundSoulmelds: nextBounds,
    ...(committedBudget !== undefined ? { actionBudget: committedBudget } : {})
  };
  let nextState = setDnD35EntityData(state, entityId, nextData);
  nextState = syncActorIncarnumState(nextState, entityId, nextData, sysContent);
  return {
    state: addMessage(
      nextState,
      `Rebound ${chakraId} chakra${currentBound ? ` from "${currentBound}"` : ''} to ${targetMeld.name}.`,
      MessageLogCategory.System
    ),
    success: true
  };
}

/**
 * Convenience SPOC for Totemist *Rebind Totem Soulmeld* delegating to `rebindActorChakraSoulmeld`.
 */
export function rebindTotemSoulmeld(
  state: GameState,
  entityId: EntityId,
  targetMeldId: string,
  options?: {
    readonly actionCost?: 'full_round' | 'standard' | 'move' | 'swift' | undefined;
    readonly consumeAction?: boolean | undefined;
  }
): SoulmeldMutationResult {
  return rebindActorChakraSoulmeld(state, entityId, 'totem', targetMeldId, options);
}

/** Aggregated active DAG contributions emitted by shaped and chakra-bound soulmelds. */
export interface ActorIncarnumDAGContributions {
  readonly modifiers: ReadonlyArray<StatModifier>;
  readonly grantedTags: ReadonlyArray<string>;
  readonly ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>;
  readonly immunities: ReadonlyArray<string>;
  readonly grantedNaturalWeapons: ReadonlyArray<NaturalWeaponDescriptor>;
  readonly rendProfiles: ReadonlyArray<DnD35RendProfile>;
}

/**
 * Evaluates shaped soulmeld bundles and active chakra-bind effects (modifiers, tags,
 * immunities, rule overrides, rend profiles, and dynamically injected natural weapons like *Girallon Arms* claws).
 */
export function collectActorIncarnumDAGContributions(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined,
  activeSelfTags: ReadonlyArray<string>
): ActorIncarnumDAGContributions {
  const shapedIds = dndData.shapedSoulmelds ?? [];
  const summary = computeActorMeldshapingSummary(dndData, sysContent);
  if (!sysContent || (shapedIds.length === 0 && summary.extraReceptacles.length === 0)) {
    return {
      modifiers: [],
      grantedTags: [],
      ruleOverrides: [],
      immunities: [],
      grantedNaturalWeapons: [],
      rendProfiles: []
    };
  }
  const validBounds = getEffectiveBoundSoulmelds(shapedIds, dndData.boundSoulmelds, summary);
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const modifiers: StatModifier[] = [];
  const grantedTags: string[] = [];
  const ruleOverrides: DnD35RuleOverrideEntry[] = [];
  const immunities: string[] = [];
  const grantedNaturalWeapons: NaturalWeaponDescriptor[] = [];
  const rendProfiles: DnD35RendProfile[] = [];

  for (const rec of summary.extraReceptacles) {
    for (const m of rec.perPointModifiers) {
      modifiers.push({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        bonusType: m.type,
        sourceId: `${rec.receptacleId}:${m.id}`,
        sourcePath: `incarnum:${rec.receptacleId}/${m.id}`,
        origin: 'su',
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      });
    }
    grantedTags.push(...rec.perPointTags);
  }

  for (const meldId of shapedIds) {
    const meld = sysContent.soulmelds?.[meldId];
    if (!meld) continue;
    const meldRoot = `${DND35E_INCARNUM_KEY.EffectPrefixSoulmeld}${meldId}`;
    if (meld.shapedBundle) {
      const evaluated = evaluateEffectBundle(meld.shapedBundle, meldRoot, suppressedIds, activeSelfTags);
      modifiers.push(...evaluated.statModifiers);
      grantedTags.push(...evaluated.grantedTags);
      ruleOverrides.push(...evaluated.ruleOverrides);
      immunities.push(...evaluated.immunities);
    }
  }

  for (const [chakraStr, meldId] of Object.entries(validBounds)) {
    const meld = sysContent.soulmelds?.[meldId];
    if (!meld) continue;
    const meldRoot = `${DND35E_INCARNUM_KEY.EffectPrefixSoulmeld}${meldId}`;
    const bindRoot = `${meldRoot}/chakra:${chakraStr}`;
    if (suppressedIds.includes(meldId) || suppressedIds.includes(meldRoot) || suppressedIds.includes(bindRoot)) {
      continue;
    }
    const bindEffect = meld.boundEffectsByChakra?.[chakraStr as DnD35ChakraId];
    if (!bindEffect) continue;

    for (const m of bindEffect.modifiers) {
      modifiers.push({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        ...(m.capByActorMetric !== undefined ? { capByActorMetric: m.capByActorMetric } : {}),
        ...(m.sameSourceStackKey !== undefined ? { sameSourceStackKey: m.sameSourceStackKey } : {}),
        ...(m.stackWithSameTypeGroup !== undefined ? { stackWithSameTypeGroup: m.stackWithSameTypeGroup } : {}),
        ...(m.targetPoolTag !== undefined ? { targetPoolTag: m.targetPoolTag } : {}),
        bonusType: m.type,
        sourceId: `${bindRoot}:${m.id}`,
        sourcePath: `${bindRoot}/${m.id}`,
        origin: 'su',
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      });
    }
    grantedTags.push(...bindEffect.grantedTags);
    ruleOverrides.push(...bindEffect.ruleOverrides);
    immunities.push(...bindEffect.immunities);
    for (const nw of bindEffect.grantedNaturalWeapons) {
      grantedNaturalWeapons.push(nw);
      grantedTags.push(buildWeaponTag(nw.id));
    }
    if (bindEffect.rendProfile) {
      rendProfiles.push(bindEffect.rendProfile);
    }
  }

  return {
    modifiers,
    grantedTags: Array.from(new Set(grantedTags)),
    ruleOverrides,
    immunities: Array.from(new Set(immunities)),
    grantedNaturalWeapons,
    rendProfiles
  };
}

/**
 * Reinvests an actor's Essentia across active shaped soulmelds as a **Swift Action**
 * (`consumeActionCostFromBudget(budget, 'swift')` + Tier 1 `reallocatePoolPoints`).
 */
export function reallocateActorEssentia(
  state: GameState,
  entityId: EntityId,
  requestedAllocations: Readonly<Record<string, number>>
): { readonly state: GameState; readonly success: boolean } {
  let syncedState = syncActorIncarnumState(state, entityId);
  const dndData = getDnD35EntityData(syncedState, entityId);
  const budget = dndData.actionBudget;
  if (budget) {
    const pointComp = getComponent(syncedState, entityId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    if (pointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId]?.reallocatedThisRound === true) {
      return {
        state: reportActorActionBlocked(syncedState, entityId, {
          headText: 'Already Reallocated',
          logMessage: 'Essentia can only be reallocated once per round.',
          dedupeKey: `${entityId}:essentia:reallocated`
        }),
        success: false
      };
    }
    const costRes = consumeActionCostFromBudget(budget, 'swift');
    if (!costRes.allowed) {
      return {
        state: reportActorActionBlocked(syncedState, entityId, {
          headText: costRes.shortLabel ?? 'No Swift Action',
          logMessage: costRes.reason ?? 'No Swift Action remaining to reallocate Essentia.',
          dedupeKey: `${entityId}:essentia:action`
        }),
        success: false
      };
    }
    const res = reallocatePoolPoints(syncedState, entityId, DND35E_INCARNUM_KEY.EssentiaPoolId, requestedAllocations);
    if (!res.success) {
      return {
        state: reportActorActionBlocked(syncedState, entityId, {
          headText: 'Invalid Essentia',
          logMessage: res.reason ?? 'Unable to reallocate Essentia.',
          dedupeKey: `${entityId}:essentia:invalid`
        }),
        success: false
      };
    }
    syncedState = setDnD35EntityData(res.state, entityId, {
      ...getDnD35EntityData(res.state, entityId),
      actionBudget: costRes.budget
    });
    syncedState = syncActorIncarnumState(syncedState, entityId, undefined, undefined, { applyAllocationLocks: true });
    return {
      state: addMessage(syncedState, 'Essentia reinvested across shaped soulmelds.', MessageLogCategory.System),
      success: true
    };
  }

  const res = reallocatePoolPoints(syncedState, entityId, DND35E_INCARNUM_KEY.EssentiaPoolId, requestedAllocations);
  if (!res.success) {
    return {
      state: reportActorActionBlocked(syncedState, entityId, {
        headText: 'Invalid Essentia',
        logMessage: res.reason ?? 'Unable to reallocate Essentia.',
        dedupeKey: `${entityId}:essentia:invalid`
      }),
      success: false
    };
  }
  const lockedState = syncActorIncarnumState(res.state, entityId, undefined, undefined, { applyAllocationLocks: true });
  return {
    state: addMessage(lockedState, 'Essentia reinvested across shaped soulmelds.', MessageLogCategory.System),
    success: true
  };
}

/** Resolves effective range, action cost, and definition for a soulmeld teleport ability (e.g., *Blink Shirt*). */
export function resolveSoulmeldTeleportProfile(
  dndData: DnD35EntityData,
  pointComp: PointAllocationComponent | undefined,
  meldDef: DnD35SoulmeldDefinition,
  currentTurn?: number
):
  | {
      readonly actionCost: NonNullable<DnD35SoulmeldDefinition['teleportAbility']>['actionCost'];
      readonly maxRangeFt: number;
      readonly maxRangeTiles: number;
      readonly endsTurnAfterUse: boolean;
      readonly requiresLineOfEffect: boolean;
    }
  | undefined {
  const tp = meldDef.teleportAbility;
  if (!tp) return undefined;

  let actionCost = tp.actionCost;
  for (const [chakraStr, boundMeldId] of Object.entries(dndData.boundSoulmelds ?? {})) {
    if (boundMeldId !== meldDef.id) continue;
    const overrideCost = meldDef.boundEffectsByChakra?.[chakraStr as DnD35ChakraId]?.activatedAbilityActionCostOverride;
    if (overrideCost !== undefined) {
      actionCost = overrideCost;
    }
  }

  const investedEssentia = getEffectiveAllocatedPoints(
    pointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId],
    meldDef.id,
    currentTurn
  );
  const maxRangeFt = tp.teleportProfile.baseRangeFt + investedEssentia * tp.teleportProfile.rangeFtPerPoint;
  const maxRangeTiles = Math.max(1, Math.floor(maxRangeFt / FEET_PER_GRID_SQUARE));

  return {
    actionCost,
    maxRangeFt,
    maxRangeTiles,
    endsTurnAfterUse: tp.teleportProfile.endsTurnAfterUse,
    requiresLineOfEffect: tp.teleportProfile.requiresLineOfEffect
  };
}

/**
 * Initiates interactive tile targeting for a soulmeld's teleportation ability (e.g., *Blink Shirt*).
 */
export function initiateSoulmeldTeleportTargeting(
  state: GameState,
  entityId: EntityId,
  meldId: string
): { readonly state: GameState; readonly success: boolean } {
  const sysContent = getDnD35SystemContent(state.campaign);
  const meldDef = sysContent?.soulmelds?.[meldId];
  if (!meldDef?.teleportAbility) {
    return {
      state: addMessage(state, `Unknown soulmeld ability "${meldId}".`, MessageLogCategory.System),
      success: false
    };
  }

  const dndData = getDnD35EntityData(state, entityId);
  if (!(dndData.shapedSoulmelds ?? []).includes(meldId)) {
    return {
      state: addMessage(state, `${meldDef.name} is not currently shaped.`, MessageLogCategory.System),
      success: false
    };
  }

  const pointComp = getComponent(state, entityId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;
  const resolved = resolveSoulmeldTeleportProfile(dndData, pointComp, meldDef);
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!resolved || !pos) {
    return { state, success: false };
  }

  if (dndData.actionBudget) {
    const costRes = consumeActionCostFromBudget(dndData.actionBudget, resolved.actionCost);
    if (!costRes.allowed) {
      return {
        state: reportActorActionBlocked(state, entityId, {
          headText: costRes.shortLabel ?? 'No Action',
          logMessage: `Cannot activate ${meldDef.name}: requires a ${resolved.actionCost} action.`,
          dedupeKey: `${entityId}:soulmeld:${meldId}:action`
        }),
        success: false
      };
    }
  }

  return enterTargetingMode(state, entityId, {
    initialPos: pos,
    maxRangeTiles: resolved.maxRangeTiles,
    context: { verb: DND35E_INCARNUM_KEY.VerbSoulmeldTeleport, spellId: meldId },
    promptMessage: `${meldDef.name}: Select teleport destination within ${resolved.maxRangeFt} ft.`
  });
}

function isValidSoulmeldTeleportDestination(
  state: GameState,
  actorId: EntityId,
  actorPos: PositionComponent,
  targetX: number,
  targetY: number,
  maxRangeTiles: number,
  requiresLoE: boolean
): boolean {
  if (!isInMapBounds(state.map, targetX, targetY)) return false;
  const distTiles = Math.max(Math.abs(targetX - actorPos.x), Math.abs(targetY - actorPos.y));
  if (distTiles < 1 || distTiles > maxRangeTiles) return false;

  const movementModes = getEntityMovementModes(state, actorId);
  const profile = getEntitySpatialProfile(state, actorId, actorPos.facing);
  for (let oy = 0; oy < profile.baseHeight; oy++) {
    for (let ox = 0; ox < profile.baseWidth; ox++) {
      const cx = targetX + ox;
      const cy = targetY + oy;
      if (!isInMapBounds(state.map, cx, cy)) return false;
      const traversal = evaluateTileTraversal(getTileDefAt(state, cx, cy), movementModes, state, cx, cy);
      if (traversal.passability !== 'unimpeded' && traversal.passability !== 'difficult') return false;
    }
  }

  const occ = evaluateFootprintOccupancy({
    state,
    moverId: actorId,
    moverPos: actorPos,
    targetX,
    targetY,
    targetW: profile.baseWidth,
    targetH: profile.baseHeight
  });
  if (occ.blocked) return false;

  if (requiresLoE) {
    const isWallAt = (x: number, y: number): boolean =>
      !isInMapBounds(state.map, x, y) || !(getTileDefAt(state, x, y)?.transparent ?? false);
    if (
      evaluateSpatialCoverInState(state, actorPos, { x: targetX, y: targetY }, { isWallAt, attackerId: actorId })
        .blocksLineOfEffect
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Executes a short-range soulmeld teleportation (e.g., *Blink Shirt*) to `(targetX, targetY)`,
 * consuming its declarative action cost (`standard` when shaped, `move` when Totem-bound) and
 * ending remaining turn actions when `endsTurnAfterUse` is true (*MoI* p. 60).
 */
export function executeSoulmeldTeleport(
  state: GameState,
  actorId: EntityId,
  meldId: string,
  targetX: number,
  targetY: number
): { readonly state: GameState; readonly success: boolean } {
  const sysContent = getDnD35SystemContent(state.campaign);
  const meldDef = sysContent?.soulmelds?.[meldId];
  if (!meldDef?.teleportAbility) {
    return { state, success: false };
  }

  const dndData = getDnD35EntityData(state, actorId);
  if (!(dndData.shapedSoulmelds ?? []).includes(meldId)) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Not Shaped',
        logMessage: `${meldDef.name} is not currently shaped.`,
        dedupeKey: `${actorId}:soulmeld:${meldId}:unshaped`
      }),
      success: false
    };
  }

  const pointComp = getComponent(state, actorId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
  const resolved = resolveSoulmeldTeleportProfile(dndData, pointComp, meldDef);
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!resolved || !actorPos) return { state, success: false };

  const budget = dndData.actionBudget;
  if (budget) {
    const costRes = consumeActionCostFromBudget(budget, resolved.actionCost);
    if (!costRes.allowed) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: costRes.shortLabel ?? 'No Action',
          logMessage: costRes.reason ?? `No ${resolved.actionCost} action remaining.`,
          dedupeKey: `${actorId}:soulmeld:${meldId}:action`
        }),
        success: false
      };
    }
  }

  if (
    !isValidSoulmeldTeleportDestination(
      state,
      actorId,
      actorPos,
      targetX,
      targetY,
      resolved.maxRangeTiles,
      resolved.requiresLineOfEffect
    )
  ) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Invalid Destination',
        logMessage: `${meldDef.name}: Destination must be an unoccupied, passable square within ${resolved.maxRangeFt} ft.`,
        dedupeKey: `${actorId}:soulmeld:${meldId}:dest`
      }),
      success: false
    };
  }

  const disp = displaceEntityStep({
    state,
    entityId: actorId,
    targetX,
    targetY,
    context: {
      mode: 'teleport',
      isForced: false,
      provokesAoO: false,
      sourceEntityId: actorId
    }
  });
  if (!disp.moved) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Blocked',
        logMessage: `${meldDef.name}: Destination is blocked.`,
        dedupeKey: `${actorId}:soulmeld:${meldId}:blocked`
      }),
      success: false
    };
  }

  let nextState = disp.state;
  const latestData = getDnD35EntityData(nextState, actorId);
  if (latestData.actionBudget) {
    const costRes = consumeActionCostFromBudget(latestData.actionBudget, resolved.actionCost);
    let nextBudget = costRes.budget;
    if (resolved.endsTurnAfterUse) {
      nextBudget = {
        ...nextBudget,
        standardRemaining: 0,
        moveRemaining: 0,
        swiftRemaining: 0,
        movementRemainingFt: 0,
        fiveFootStepAvailable: false,
        canMoveFurtherThisRound: false,
        hasActedThisRound: true
      };
    }
    nextState = setDnD35EntityData(nextState, actorId, { ...latestData, actionBudget: nextBudget });
  }

  const distFt = Math.max(Math.abs(targetX - actorPos.x), Math.abs(targetY - actorPos.y)) * FEET_PER_GRID_SQUARE;
  return {
    state: addMessage(
      nextState,
      `${meldDef.name} teleports ${distFt} ft to (${targetX}, ${targetY}).`,
      MessageLogCategory.System
    ),
    success: true
  };
}

/**
 * Helper to parse `reallocate_points:<poolId>` or JSON allocations payload encoded in `effectId`.
 * Supports `'reallocate_points:essentia'` or `'reallocate_points:essentia={"incarnate_avatar":2}'`.
 */
export function parseReallocatePointsEffectId(
  effectId: string
): { readonly poolId: string; readonly allocations: Readonly<Record<string, number>> } | undefined {
  if (!effectId.startsWith(CONSOLE_EFFECT_ID_PREFIX.ReallocatePoints)) return undefined;
  const rest = effectId.slice(CONSOLE_EFFECT_ID_PREFIX.ReallocatePoints.length);
  const eqIdx = rest.indexOf('=');
  if (eqIdx === -1) {
    return { poolId: rest, allocations: {} };
  }
  const poolId = rest.slice(0, eqIdx);
  const rawJson = rest.slice(eqIdx + 1);
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    const allocations: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number') allocations[k] = v;
    }
    return { poolId, allocations };
  } catch {
    return undefined;
  }
}

/**
 * Executes an active ability granted by a shaped or chakra-bound soulmeld, routing through
 * `applyDeclarativeMagicEffects` (`capability_effect_bridge.ts`) with Antimagic gating,
 * Rule #22 Validate → Execute → Commit, and meldshaper save DC (`10 + investedEssentia + Con mod`).
 */
export function executeSoulmeldGrantedAbility(
  state: GameState,
  actorId: EntityId,
  soulmeldId: string,
  abilityId: string,
  targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: { readonly forcedSaveRoll?: number | undefined }
): { readonly state: GameState; readonly success: boolean } {
  const sys = getDnD35SystemContent(state.campaign);
  const soulmeld = sys?.soulmelds?.[soulmeldId];
  const ability = soulmeld?.grantedAbilities?.find((a) => a.abilityId === abilityId);
  if (!soulmeld || !ability) return { state, success: false };

  return runValidatedAction({
    state,
    validate: (cleanState) => {
      const dndData = getDnD35EntityData(cleanState, actorId);
      if (!(dndData.shapedSoulmelds ?? []).includes(soulmeldId)) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Not Shaped',
            logMessage: `${ability.name}: ${soulmeld.name} is not currently shaped.`
          })
        };
      }
      if (ability.requiresBoundChakra !== undefined) {
        const boundId = dndData.boundSoulmelds?.[ability.requiresBoundChakra];
        if (boundId !== soulmeldId) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, actorId, {
              headText: 'Not Bound',
              logMessage: `${ability.name}: Requires ${soulmeld.name} bound to ${ability.requiresBoundChakra} chakra.`
            })
          };
        }
      }
      if (
        getCapabilityUnit(ability.abilityType).isSuppressedInAntimagic(isEntityInAntimagicZone(cleanState, actorId))
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Antimagic',
            logMessage: `${ability.name}: Suppressed by an Antimagic Field.`
          })
        };
      }
      if (dndData.actionBudget) {
        const res = consumeActionCostFromBudget(dndData.actionBudget, ability.actionCost);
        if (!res.allowed) return { ok: false, state: cleanState };
      }
      const actorPos = getComponent(cleanState, actorId, ComponentType.Position) as PositionComponent | undefined;
      const resolvedPos =
        targetPos ?? (actorPos ? { x: actorPos.x, y: actorPos.y, z: actorPos.z ?? 0 } : { x: 0, y: 0, z: 0 });
      const resolvedScope: 'self' | 'ally' | 'enemy' | 'single_creature' | 'area' =
        ability.targetScope === 'area_allies' ||
        ability.targetScope === 'area_enemies' ||
        ability.targetScope === 'area_all'
          ? 'area'
          : ability.targetScope;
      if (
        !hasValidDeclarativeMagicTarget({
          state: cleanState,
          casterId: actorId,
          targetScope: resolvedScope,
          targetPos: resolvedPos,
          areaRadiusFt: ability.areaRadiusFt,
          units: ability.spellEffectUnits
        })
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'No Target',
            logMessage: `${ability.name}: No valid target at destination.`
          })
        };
      }
      return { ok: true, plan: { resolvedPos } };
    },
    execute: (cleanState, plan) => {
      const dndData = getDnD35EntityData(cleanState, actorId);
      const summary = computeActorMeldshapingSummary(dndData, sys);
      const conEff = computeEffectiveAbilityScore(dndData.abilityScores.con);
      const conMod = conEff === null ? 0 : Math.floor((conEff - 10) / 2);
      const allocComp = getComponent(cleanState, actorId, ComponentType.PointAllocation) as
        PointAllocationComponent | undefined;
      const invested = getEffectiveAllocatedPoints(
        allocComp?.pools?.[DND35E_INCARNUM_KEY.EssentiaPoolId],
        soulmeldId,
        cleanState.globalTurn
      );
      const resolvedScope: 'self' | 'ally' | 'enemy' | 'single_creature' | 'area' =
        ability.targetScope === 'area_allies' ||
        ability.targetScope === 'area_enemies' ||
        ability.targetScope === 'area_all'
          ? 'area'
          : ability.targetScope;
      const dispatched = applyDeclarativeMagicEffects({
        state: cleanState,
        casterId: actorId,
        effectId: `${soulmeldId}_${abilityId}`,
        displayName: ability.name,
        level: Math.max(1, invested),
        classification: ability.abilityType,
        duration: ability.duration,
        targetPos: plan.resolvedPos,
        targetScope: resolvedScope,
        areaRadiusFt: ability.areaRadiusFt,
        saveType: ability.saveType,
        saveEffect: ability.saveEffect,
        saveDc: 10 + invested + conMod,
        casterLevel: resolveSoulmeldMeldshaperLevel(soulmeld, summary),
        casterAbilityMod: conMod,
        allowsSpellResistance: ability.allowsSpellResistance,
        units: ability.spellEffectUnits,
        effectBundle: ability.effectBundle,
        sysContent: sys ?? undefined,
        sourcePathOverride: `${DND35E_INCARNUM_KEY.EffectPrefixSoulmeld}${soulmeldId}/${abilityId}`,
        ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {})
      });
      return {
        state: dispatched.state,
        success: !dispatched.noValidTarget
      };
    },
    commit: (executedState) => {
      const latest = getDnD35EntityData(executedState, actorId);
      const nextBudget = latest.actionBudget
        ? consumeActionCostFromBudget(latest.actionBudget, ability.actionCost).budget
        : undefined;
      return nextBudget !== undefined
        ? setDnD35EntityData(executedState, actorId, { ...latest, actionBudget: nextBudget })
        : executedState;
    }
  });
}
