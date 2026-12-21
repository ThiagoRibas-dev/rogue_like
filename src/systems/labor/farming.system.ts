import {
  BASE_TERRITORY_FERTILITY_CAP,
  CROP_STRAIN_MUTATION_STEP,
  DAILY_DROUGHT_MOISTURE_DECAY,
  DAILY_MOISTURE_DECAY,
  DAILY_RAIN_MOISTURE_GAIN,
  DAILY_WEED_GROWTH_SCALE,
  DEFAULT_BASE_WEED_RATE,
  DELEGATED_WATER_TARGET_OFFSET,
  DELEGATED_WEED_CLEAR_THRESHOLD,
  FALLBACK_PRODUCE_UNIT_PRICE,
  FARMER_BASE_FERTILITY_BONUS,
  FERTILITY_CAP_PER_RANK,
  FERTILITY_PENALTY_EXPONENT,
  HARVEST_MOISTURE_DRAIN,
  INITIAL_SOWN_MOISTURE,
  INITIAL_TILLED_MOISTURE,
  MAX_CROP_STRAIN_QUALITY,
  MAX_WEED_FERTILITY_DRAIN,
  MIN_FERTILITY_GROWTH_MULTIPLIER,
  MIN_MOISTURE_GROWTH_MULTIPLIER,
  MIN_POST_HARVEST_MOISTURE,
  MIN_WEED_GROWTH_MULTIPLIER,
  OFF_SEASON_CROP_GROWTH_MULTIPLIER,
  OPTIMAL_CROP_MOISTURE_THRESHOLD,
  REGROW_RESET_PROGRESS,
  TEND_GROWTH_BOOST,
  TILL_WEED_REDUCTION,
  WATER_ACTION_MOISTURE_RESTORE,
  WEED_GROWTH_PENALTY_WEIGHT
} from '../../constants/settlement.constants.ts';
import { addComponent, getComponent, isPlayerEntity, removeComponent } from '../../core/ecs/ecs_core.ts';
import { spawnItem } from '../../core/ecs/ecs_item_promoter.ts';
import { rng } from '../../core/rng.ts';
import { getTileDefAt, isInMapBounds } from '../../map/map_accessor.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { CropDefinition } from '../../types/campaign/settlement.ts';
import type { CropPlotState, VoxelCoord } from '../../types/colony.types.ts';
import {
  ComponentType,
  type InventoryComponent,
  type ItemComponent,
  type LaborProfileComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveCurrencyConfig, resolveItemBaseValueInBaseUnits } from '../currency.system.ts';
import { getActiveOutdoorWeatherAt } from '../macro/macro_world.system.ts';
import { reportActorActionBlocked } from '../feedback.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { processQuestEvent } from '../quest.system.ts';
import { getTurnsPerDay, readSeasonalCalendar } from '../world_clock.system.ts';
import { addTileDesignation, completeDesignationAt, formatDesignationKey } from './designation.system.ts';
import { ensureColonyState } from './job_blackboard.ts';
import {
  foundOrBindAreaSettlement,
  resolveActorBedQualityMultiplier,
  resolveAreaSettlement,
  updateAreaSettlement
} from './settlement.system.ts';
import { resolveEffectiveSettlementPolicyProfile } from './settlement_policy.system.ts';
import { collectStockpileItemEntities } from './stockpile.system.ts';

import type { FarmingVerbDefinition } from '../../types/campaign/vocabularies.ts';

/** Canonical farming verbs handled by `executeFarmingVerb`. */
export type FarmingVerb = 'till' | 'sow' | 'water' | 'tend' | 'harvest_crop' | 'clear_weed' | string;

/** Set of all built-in farming verbs dispatched from `apply.system.ts`. */
export const FARMING_VERBS: ReadonlySet<string> = new Set<string>([
  'till',
  'sow',
  'water',
  'tend',
  'harvest_crop',
  'clear_weed'
]);

/** Breakdown of a territory's *Elin*-style scalar fertility capacity and active drain. */
export interface AreaFertilitySummary {
  readonly areaId: string;
  readonly baseCap: number;
  readonly farmerCount: number;
  readonly farmerBonus: number;
  readonly policyBonus: number;
  readonly totalCap: number;
  readonly cropDrain: number;
  readonly weedDrain: number;
  readonly totalUsed: number;
  readonly utilizationRatio: number;
  readonly growthPenaltyMultiplier: number;
}

/** Result of executing a manual or delegated farming verb on a spatial tile. */
export interface FarmingVerbResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly harvestedItemIds: ReadonlyArray<EntityId>;
}

/** Result of $O(1)$ analytical crop plot catch-up for an area. */
export interface CropCatchUpResult {
  readonly state: GameState;
  readonly plotsUpdated: number;
  readonly surplusTreasuryUnits: number;
}

/** Resolves all declarative crops from `campaign.crops`. */
export function resolveCropDefinitions(campaign: Readonly<CampaignData>): Readonly<Record<string, CropDefinition>> {
  return campaign.crops ?? {};
}

/** Finds a crop definition matching a seed item ID. */
export function findCropBySeedItemId(campaign: Readonly<CampaignData>, seedItemId: string): CropDefinition | undefined {
  return Object.values(resolveCropDefinitions(campaign)).find((c) => c.seedItemId === seedItemId);
}

/** Formats the canonical spatial lookup key for a `CropPlotState`. */
export function formatCropPlotKey(areaId: string, x: number, y: number, z = 0): string {
  return formatDesignationKey(areaId, x, y, z);
}

function isActorFarmerResident(state: Readonly<GameState>, entityId: EntityId): boolean {
  const labor = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  if (labor?.occupationId === 'farmer' || (labor?.priorities['farming'] ?? 0) > 0) {
    return true;
  }
  const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  return tags.includes('role:farmer') || tags.includes('occupation:farmer');
}

/**
 * Computes the *Elin*-style scalar territory fertility cap, farmer/bed/policy bonuses,
 * active crop/weed drain, and over-capacity growth penalty for `areaId`.
 */
export function computeAreaFertilitySummary(
  state: Readonly<GameState>,
  areaId: string = state.currentAreaId
): AreaFertilitySummary {
  const settlement = resolveAreaSettlement(state, areaId);
  const policyProfile = resolveEffectiveSettlementPolicyProfile(state, areaId);
  const rank = settlement?.rank ?? 1;
  const baseCap = BASE_TERRITORY_FERTILITY_CAP + Math.max(0, rank - 1) * FERTILITY_CAP_PER_RANK;

  let farmerCount = 0;
  let farmerBonus = 0;
  if (areaId === state.currentAreaId) {
    for (const eid of state.entities) {
      if (!isActorFarmerResident(state, eid)) continue;
      farmerCount += 1;
      const bedMult = resolveActorBedQualityMultiplier(state, eid);
      farmerBonus += Number((FARMER_BASE_FERTILITY_BONUS * bedMult).toFixed(2));
    }
  }

  const policyBonus = policyProfile.fertilityCapBonus;
  const totalCap = Math.max(1, Number((baseCap + farmerBonus + policyBonus).toFixed(2)));

  const crops = resolveCropDefinitions(state.campaign);
  let cropDrain = 0;
  let weedDrain = 0;
  const plots = state.colonyState?.cropPlots ?? {};
  for (const plot of Object.values(plots)) {
    if (plot.areaId !== areaId) continue;
    if (plot.cropId !== undefined) {
      cropDrain += crops[plot.cropId]?.fertilityCost ?? 1;
    }
    if (plot.weedLevel > 0) {
      weedDrain += plot.weedLevel * MAX_WEED_FERTILITY_DRAIN;
    }
  }

  const totalUsed = Number((cropDrain + weedDrain).toFixed(2));
  const utilizationRatio = totalUsed / totalCap;
  const growthPenaltyMultiplier =
    utilizationRatio <= 1
      ? 1.0
      : Math.max(
          MIN_FERTILITY_GROWTH_MULTIPLIER,
          Number((1 / Math.pow(utilizationRatio, FERTILITY_PENALTY_EXPONENT)).toFixed(3))
        );

  return {
    areaId,
    baseCap,
    farmerCount,
    farmerBonus: Number(farmerBonus.toFixed(2)),
    policyBonus,
    totalCap,
    cropDrain: Number(cropDrain.toFixed(2)),
    weedDrain: Number(weedDrain.toFixed(2)),
    totalUsed,
    utilizationRatio: Number(utilizationRatio.toFixed(3)),
    growthPenaltyMultiplier
  };
}

function updatePlotRecord(state: GameState, plot: CropPlotState): GameState {
  const colony = ensureColonyState(state);
  return {
    ...state,
    colonyState: {
      ...colony,
      cropPlots: {
        ...colony.cropPlots,
        [plot.plotKey]: plot
      }
    }
  };
}

function consumeSeedFromActorInventory(
  state: GameState,
  actorId: EntityId,
  cropDef: CropDefinition,
  preferredSeedEntityId?: EntityId
): { readonly state: GameState; readonly consumed: boolean } {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv) return { state, consumed: false };
  let idx = -1;
  if (preferredSeedEntityId !== undefined) {
    const prefIdx = inv.items.indexOf(preferredSeedEntityId);
    if (prefIdx >= 0) {
      const prefComp = getComponent(state, preferredSeedEntityId, ComponentType.Item) as ItemComponent | undefined;
      if (prefComp?.itemId === cropDef.seedItemId) {
        idx = prefIdx;
      }
    }
  }
  if (idx < 0) {
    idx = inv.items.findIndex((itemEntId) => {
      const ic = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
      return ic?.itemId === cropDef.seedItemId;
    });
  }
  if (idx < 0) return { state, consumed: false };
  const consumedEntityId = inv.items[idx]!;
  const nextItems = inv.items.filter((_, i) => i !== idx);
  let nextState = addComponent(state, actorId, { ...inv, items: nextItems });
  nextState = destroyItemEntity(nextState, consumedEntityId);
  return { state: nextState, consumed: true };
}

function tryConsumeSeedFromAreaStockpile(
  state: GameState,
  areaId: string,
  cropDef: CropDefinition
): { readonly state: GameState; readonly consumed: boolean } {
  const zones = Object.values(state.colonyState?.stockpiles ?? {}).filter(
    (z) => z.areaId === areaId && z.role !== 'shipping'
  );
  for (const zone of zones) {
    for (const itemEntId of collectStockpileItemEntities(state, zone)) {
      const ic = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
      if (ic?.itemId === cropDef.seedItemId) {
        return { state: destroyItemEntity(state, itemEntId), consumed: true };
      }
    }
  }
  return { state, consumed: false };
}

function actorHasAnySeedInInventory(state: Readonly<GameState>, actorId: EntityId): boolean {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv) return false;
  for (const itemEntId of inv.items) {
    const ic = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
    if (ic && findCropBySeedItemId(state.campaign, ic.itemId) !== undefined) {
      return true;
    }
  }
  return false;
}

function actorHasToolWithTag(
  state: Readonly<GameState>,
  actorId: EntityId,
  requiredTag: string,
  toolEntityId?: EntityId
): boolean {
  const hasToolTag = (itemEntId: EntityId): boolean => {
    const tags = (getComponent(state, itemEntId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    if (tags.includes(requiredTag)) return true;
    const ic = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
    const defTags = ic ? state.campaign.items[ic.itemId]?.tags : undefined;
    return defTags?.includes(requiredTag) === true;
  };
  if (toolEntityId !== undefined && hasToolTag(toolEntityId)) return true;
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  return inv?.items.some((id) => hasToolTag(id)) === true;
}

function actorHasFarmingTool(state: Readonly<GameState>, actorId: EntityId, toolEntityId?: EntityId): boolean {
  return actorHasToolWithTag(state, actorId, 'tool:farming', toolEntityId);
}

function isCustomFarmingVerbApplicable(
  state: Readonly<GameState>,
  actorId: EntityId,
  plot: CropPlotState | undefined,
  verbDef: FarmingVerbDefinition,
  toolEntityId?: EntityId
): boolean {
  if (verbDef.requiresTilled === true && (!plot || !plot.tilled)) return false;
  if (verbDef.requiresUntilled === true && plot?.tilled === true) return false;
  if (verbDef.requiresPlanted === true && (!plot || plot.cropId === undefined)) return false;
  if (verbDef.requiresUnplanted === true && plot?.cropId !== undefined) return false;
  if (verbDef.requiresMature === true && (!plot || !plot.isMature)) return false;
  if (verbDef.requiresImmature === true && plot?.isMature === true) return false;
  if (verbDef.requiresWeeds === true && (!plot || plot.weedLevel <= 0)) return false;
  if (
    verbDef.requiresToolTag !== undefined &&
    !actorHasToolWithTag(state, actorId, verbDef.requiresToolTag, toolEntityId)
  ) {
    return false;
  }
  if (verbDef.cooldownTurns !== undefined && verbDef.cooldownTurns > 0) {
    const lastTurn = plot?.verbWatermarks?.[verbDef.id];
    if (lastTurn !== undefined && (state.globalTurn ?? 0) - lastTurn < verbDef.cooldownTurns) {
      return false;
    }
  }
  return true;
}

function appendValidCustomFarmingVerbs(
  state: Readonly<GameState>,
  actorId: EntityId,
  plot: CropPlotState | undefined,
  verbs: FarmingVerb[],
  toolEntityId?: EntityId
): ReadonlyArray<FarmingVerb> {
  for (const verbDef of Object.values(state.campaign.farmingVerbs ?? {})) {
    if (verbs.includes(verbDef.id)) continue;
    if (isCustomFarmingVerbApplicable(state, actorId, plot, verbDef, toolEntityId)) {
      verbs.push(verbDef.id);
    }
  }
  return verbs;
}

/**
 * Projects contextually valid farming verbs for a spatial tile so the UI action menu (`getValidVerbsForTarget`)
 * surfaces both canonical farming operations (`till`, `sow`, `water`, `tend`, `harvest_crop`, `clear_weed`)
 * and declarative `campaign.farmingVerbs`.
 */
export function getValidFarmingVerbsForTile(
  state: Readonly<GameState>,
  actorId: EntityId,
  coord: VoxelCoord,
  toolEntityId?: EntityId
): ReadonlyArray<FarmingVerb> {
  if (
    Object.keys(resolveCropDefinitions(state.campaign)).length === 0 &&
    Object.keys(state.campaign.farmingVerbs ?? {}).length === 0
  ) {
    return [];
  }
  if (!isInMapBounds(state.map, coord.x, coord.y, coord.z)) return [];
  const tileDef = getTileDefAt(state, coord.x, coord.y, coord.z);
  if (!tileDef || !tileDef.walkable) return [];

  const key = formatCropPlotKey(state.currentAreaId, coord.x, coord.y, coord.z);
  const plot = state.colonyState?.cropPlots[key];
  const verbs: FarmingVerb[] = [];

  const toolCrop =
    toolEntityId !== undefined
      ? (() => {
          const ic = getComponent(state, toolEntityId, ComponentType.Item) as ItemComponent | undefined;
          return ic ? findCropBySeedItemId(state.campaign, ic.itemId) : undefined;
        })()
      : undefined;

  if (!plot || !plot.tilled) {
    if (actorHasFarmingTool(state, actorId, toolEntityId)) {
      verbs.push('till');
    }
    if (toolCrop !== undefined) {
      verbs.push('sow');
    }
    return appendValidCustomFarmingVerbs(state, actorId, plot, verbs, toolEntityId);
  }

  if (plot.cropId === undefined) {
    if (toolCrop !== undefined || actorHasAnySeedInInventory(state, actorId)) {
      verbs.push('sow');
    }
    if (plot.weedLevel > 0) {
      verbs.push('clear_weed');
    }
    return appendValidCustomFarmingVerbs(state, actorId, plot, verbs, toolEntityId);
  }

  if (plot.isMature) {
    verbs.push('harvest_crop');
  } else {
    verbs.push('water');
    verbs.push('tend');
  }
  if (plot.weedLevel > 0) {
    verbs.push('clear_weed');
  }
  return appendValidCustomFarmingVerbs(state, actorId, plot, verbs, toolEntityId);
}

function resolveAdjacentStrainBonus(state: Readonly<GameState>, plot: CropPlotState, cropDef: CropDefinition): number {
  const plots = state.colonyState?.cropPlots ?? {};
  let maxNeighborQuality = plot.strainQuality;
  const offsets: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
  ];
  for (const [dx, dy] of offsets) {
    const key = formatCropPlotKey(plot.areaId, plot.x + dx, plot.y + dy, plot.z);
    const neighbor = plots[key];
    if (neighbor && neighbor.cropId === plot.cropId && neighbor.strainQuality > maxNeighborQuality) {
      maxNeighborQuality = neighbor.strainQuality;
    }
  }

  let nextQuality = plot.strainQuality;
  if (maxNeighborQuality > plot.strainQuality) {
    nextQuality = Math.min(MAX_CROP_STRAIN_QUALITY, Number(((plot.strainQuality + maxNeighborQuality) / 2).toFixed(2)));
  }
  if (cropDef.strainMutationChance > 0 && rng.getUniform() < cropDef.strainMutationChance) {
    nextQuality = Math.min(MAX_CROP_STRAIN_QUALITY, Number((nextQuality + CROP_STRAIN_MUTATION_STEP).toFixed(2)));
  }
  return nextQuality;
}

/**
 * Executes a manual or autonomous resident farming verb (`till`, `sow`, `water`, `tend`, `harvest_crop`, `clear_weed`,
 * or a declarative `campaign.farmingVerbs` entry) on a tile coordinate (`§B.5` delegation parity).
 */
export function executeFarmingVerb(
  state: GameState,
  actorId: EntityId,
  verb: FarmingVerb,
  coord: VoxelCoord,
  options?: {
    readonly cropId?: string | undefined;
    readonly consumeSeed?: boolean | undefined;
    readonly toolEntityId?: EntityId | undefined;
  }
): FarmingVerbResult {
  if (!isInMapBounds(state.map, coord.x, coord.y, coord.z)) {
    return { state, success: false, harvestedItemIds: [] };
  }
  const tileDef = getTileDefAt(state, coord.x, coord.y, coord.z);
  if (!tileDef || !tileDef.walkable) {
    return { state, success: false, harvestedItemIds: [] };
  }

  const areaId = state.currentAreaId;
  const key = formatCropPlotKey(areaId, coord.x, coord.y, coord.z);
  const existing = state.colonyState?.cropPlots[key];
  const turn = state.globalTurn ?? 0;

  const customVerbDef = state.campaign.farmingVerbs?.[verb];
  if (customVerbDef && customVerbDef.effectHandler === 'apply_plot_delta') {
    if (!isCustomFarmingVerbApplicable(state, actorId, existing, customVerbDef, options?.toolEntityId)) {
      return { state, success: false, harvestedItemIds: [] };
    }
    const basePlot: CropPlotState = existing ?? {
      plotKey: key,
      areaId,
      x: coord.x,
      y: coord.y,
      z: coord.z,
      tilled: customVerbDef.requiresTilled !== false,
      growthProgress: 0,
      moisture: INITIAL_TILLED_MOISTURE,
      strainQuality: 1.0,
      weedLevel: 0,
      isMature: false,
      lastUpdatedTurn: turn
    };
    const nextMoisture = Math.max(
      0,
      Math.min(1, Number((basePlot.moisture + (customVerbDef.moistureDelta ?? 0)).toFixed(3)))
    );
    const nextWeeds = Math.max(
      0,
      Math.min(1, Number((basePlot.weedLevel + (customVerbDef.weedDelta ?? 0)).toFixed(3)))
    );
    const nextGrowth =
      basePlot.cropId !== undefined
        ? Math.max(0, Math.min(1, Number((basePlot.growthProgress + (customVerbDef.growthDelta ?? 0)).toFixed(3))))
        : basePlot.growthProgress;
    const nextStrain = Math.max(
      0.1,
      Math.min(MAX_CROP_STRAIN_QUALITY, Number((basePlot.strainQuality + (customVerbDef.strainDelta ?? 0)).toFixed(2)))
    );
    const nextPlot: CropPlotState = {
      ...basePlot,
      moisture: nextMoisture,
      weedLevel: nextWeeds,
      growthProgress: nextGrowth,
      strainQuality: nextStrain,
      isMature: basePlot.cropId !== undefined ? nextGrowth >= 1 : basePlot.isMature,
      lastUpdatedTurn: turn,
      verbWatermarks: {
        ...(basePlot.verbWatermarks ?? {}),
        [verb]: turn
      }
    };
    let nextState = updatePlotRecord(state, nextPlot);
    nextState = completeDesignationAt(nextState, areaId, coord.x, coord.y, coord.z);
    nextState = processQuestEvent(nextState, 'work_shift', customVerbDef.questEventTag ?? 'farmhand', 1);
    if (customVerbDef.logMessage) {
      nextState = addMessage(nextState, customVerbDef.logMessage, MessageLogCategory.System);
    }
    return { state: nextState, success: true, harvestedItemIds: [] };
  }

  const effectiveVerb = customVerbDef ? customVerbDef.effectHandler : verb;

  if (effectiveVerb === 'till') {
    const nextPlot: CropPlotState = existing
      ? {
          ...existing,
          tilled: true,
          weedLevel: Math.max(0, existing.weedLevel - TILL_WEED_REDUCTION),
          lastUpdatedTurn: turn
        }
      : {
          plotKey: key,
          areaId,
          x: coord.x,
          y: coord.y,
          z: coord.z,
          tilled: true,
          growthProgress: 0,
          moisture: INITIAL_TILLED_MOISTURE,
          strainQuality: 1.0,
          weedLevel: 0,
          isMature: false,
          lastUpdatedTurn: turn
        };
    let nextState = updatePlotRecord(state, nextPlot);
    nextState = completeDesignationAt(nextState, areaId, coord.x, coord.y, coord.z);
    nextState = processQuestEvent(nextState, 'work_shift', 'farmhand', 1);
    return { state: nextState, success: true, harvestedItemIds: [] };
  }

  if (effectiveVerb === 'sow') {
    const desig = state.colonyState?.designations[key];
    const crops = resolveCropDefinitions(state.campaign);
    let resolvedCropId = options?.cropId ?? desig?.cropId;

    if (!resolvedCropId && options?.toolEntityId !== undefined) {
      const toolComp = getComponent(state, options.toolEntityId, ComponentType.Item) as ItemComponent | undefined;
      if (toolComp) {
        resolvedCropId = findCropBySeedItemId(state.campaign, toolComp.itemId)?.id;
      }
    }

    if (!resolvedCropId) {
      const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
      for (const itemEntId of inv?.items ?? []) {
        const ic = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
        if (!ic) continue;
        const match = findCropBySeedItemId(state.campaign, ic.itemId);
        if (match) {
          resolvedCropId = match.id;
          break;
        }
      }
      if (!resolvedCropId && !isPlayerEntity(state, actorId)) {
        resolvedCropId = Object.keys(crops)[0];
      }
    }

    const cropDef = resolvedCropId ? crops[resolvedCropId] : undefined;
    if (!cropDef) {
      return {
        state: isPlayerEntity(state, actorId)
          ? reportActorActionBlocked(state, actorId, {
              headText: 'No Seeds',
              logMessage: 'No viable crop seeds found to sow here.',
              logCategory: MessageLogCategory.System
            })
          : state,
        success: false,
        harvestedItemIds: []
      };
    }

    let nextState = state;
    if (options?.consumeSeed !== false) {
      let seedRes = consumeSeedFromActorInventory(nextState, actorId, cropDef, options?.toolEntityId);
      if (!seedRes.consumed && !isPlayerEntity(nextState, actorId)) {
        seedRes = tryConsumeSeedFromAreaStockpile(nextState, areaId, cropDef);
      }
      if (!seedRes.consumed) {
        const seedName = state.campaign.items[cropDef.seedItemId]?.name ?? cropDef.seedItemId;
        const msg = `No ${seedName} available to sow.`;
        return {
          state: isPlayerEntity(state, actorId)
            ? reportActorActionBlocked(state, actorId, {
                headText: 'No Seeds',
                logMessage: msg,
                logCategory: MessageLogCategory.System
              })
            : addMessage(state, msg, MessageLogCategory.System),
          success: false,
          harvestedItemIds: []
        };
      }
      nextState = seedRes.state;
    }

    const basePlot: CropPlotState = existing ?? {
      plotKey: key,
      areaId,
      x: coord.x,
      y: coord.y,
      z: coord.z,
      tilled: true,
      growthProgress: 0,
      moisture: INITIAL_SOWN_MOISTURE,
      strainQuality: 1.0,
      weedLevel: 0,
      isMature: false,
      lastUpdatedTurn: turn
    };

    const plantedPlot: CropPlotState = {
      ...basePlot,
      tilled: true,
      cropId: cropDef.id,
      growthProgress: 0,
      isMature: false,
      lastUpdatedTurn: turn
    };
    const propagatedQuality = resolveAdjacentStrainBonus(nextState, plantedPlot, cropDef);
    nextState = updatePlotRecord(nextState, { ...plantedPlot, strainQuality: propagatedQuality });
    nextState = completeDesignationAt(nextState, areaId, coord.x, coord.y, coord.z);
    nextState = processQuestEvent(nextState, 'work_shift', 'farmhand', 1);
    return { state: nextState, success: true, harvestedItemIds: [] };
  }

  if (!existing) {
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'Untilled',
            logMessage: 'The soil must be tilled before tending or harvesting.',
            logCategory: MessageLogCategory.System
          })
        : state,
      success: false,
      harvestedItemIds: []
    };
  }

  if (effectiveVerb === 'water') {
    const nextPlot: CropPlotState = {
      ...existing,
      moisture: Math.min(1, Number((existing.moisture + WATER_ACTION_MOISTURE_RESTORE).toFixed(3))),
      lastUpdatedTurn: turn
    };
    let nextState = updatePlotRecord(state, nextPlot);
    nextState = completeDesignationAt(nextState, areaId, coord.x, coord.y, coord.z);
    nextState = processQuestEvent(nextState, 'work_shift', 'farmhand', 1);
    return { state: nextState, success: true, harvestedItemIds: [] };
  }

  if (effectiveVerb === 'tend') {
    const nextPlot: CropPlotState = {
      ...existing,
      weedLevel: 0,
      growthProgress: existing.cropId
        ? Math.min(1, Number((existing.growthProgress + TEND_GROWTH_BOOST).toFixed(3)))
        : existing.growthProgress,
      isMature: existing.cropId ? existing.growthProgress + TEND_GROWTH_BOOST >= 1 : false,
      lastUpdatedTurn: turn
    };
    let nextState = updatePlotRecord(state, nextPlot);
    nextState = completeDesignationAt(nextState, areaId, coord.x, coord.y, coord.z);
    nextState = processQuestEvent(nextState, 'work_shift', 'farmhand', 1);
    return { state: nextState, success: true, harvestedItemIds: [] };
  }

  if (effectiveVerb === 'clear_weed') {
    const nextPlot: CropPlotState = {
      ...existing,
      weedLevel: 0,
      lastUpdatedTurn: turn
    };
    let nextState = updatePlotRecord(state, nextPlot);
    nextState = completeDesignationAt(nextState, areaId, coord.x, coord.y, coord.z);
    nextState = processQuestEvent(nextState, 'work_shift', 'farmhand', 1);
    return { state: nextState, success: true, harvestedItemIds: [] };
  }

  if (effectiveVerb !== 'harvest_crop') {
    return { state, success: false, harvestedItemIds: [] };
  }
  if (!existing.cropId || !existing.isMature) {
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'Not Ripe',
            logMessage: 'There is no mature crop ready to harvest here.',
            logCategory: MessageLogCategory.System
          })
        : state,
      success: false,
      harvestedItemIds: []
    };
  }
  const cropDef = resolveCropDefinitions(state.campaign)[existing.cropId];
  if (!cropDef) return { state, success: false, harvestedItemIds: [] };

  const yieldCount = Math.max(1, Math.round(cropDef.baseYield * existing.strainQuality));
  let nextState = state;
  const harvestedItemIds: EntityId[] = [];
  for (let i = 0; i < yieldCount; i++) {
    if (nextState.campaign.items[cropDef.harvestItemId]) {
      let itemId: EntityId;
      [nextState, itemId] = spawnItem(nextState, cropDef.harvestItemId, coord.x, coord.y, coord.z);
      harvestedItemIds.push(itemId);
    }
  }

  const nextStrain = resolveAdjacentStrainBonus(nextState, existing, cropDef);
  const postHarvestPlot: CropPlotState = cropDef.regrows
    ? {
        ...existing,
        growthProgress: REGROW_RESET_PROGRESS,
        isMature: false,
        strainQuality: nextStrain,
        lastUpdatedTurn: turn
      }
    : {
        plotKey: existing.plotKey,
        areaId: existing.areaId,
        x: existing.x,
        y: existing.y,
        z: existing.z,
        tilled: true,
        growthProgress: 0,
        moisture: Math.max(MIN_POST_HARVEST_MOISTURE, existing.moisture - HARVEST_MOISTURE_DRAIN),
        strainQuality: nextStrain,
        weedLevel: existing.weedLevel,
        isMature: false,
        lastUpdatedTurn: turn
      };

  nextState = updatePlotRecord(nextState, postHarvestPlot);
  nextState = completeDesignationAt(nextState, areaId, coord.x, coord.y, coord.z);
  nextState = processQuestEvent(nextState, 'gather', cropDef.harvestItemId, yieldCount);
  nextState = processQuestEvent(nextState, 'work_shift', 'harvest', yieldCount);
  nextState = addMessage(
    nextState,
    `Harvested ${yieldCount}x ${cropDef.name} (strain ${nextStrain.toFixed(2)}).`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true, harvestedItemIds };
}

/**
 * $O(1)$-per-plot analytical crop growth catch-up using strict monotonic `lastUpdatedTurn` watermarks.
 * Integrates `readSeasonalCalendar`, `getActiveOutdoorWeatherAt`, territory `fertilityCap`, and policy multipliers.
 * When `delegateFarming` & `autoShipping` are active, multi-cycle background surplus harvests are abstracted
 * directly into `SettlementSiteState.treasuryBaseUnits` with zero physical floor entity-spam.
 */
export function applyCropPlotCatchUp(state: GameState, areaId: string = state.currentAreaId): CropCatchUpResult {
  const colony = state.colonyState;
  if (!colony) return { state, plotsUpdated: 0, surplusTreasuryUnits: 0 };

  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = getTurnsPerDay(state);
  const calendar = readSeasonalCalendar(state);
  const policy = resolveEffectiveSettlementPolicyProfile(state, areaId);
  const fertility = computeAreaFertilitySummary(state, areaId);
  const crops = resolveCropDefinitions(state.campaign);

  let plotsUpdated = 0;
  let surplusTreasuryUnits = 0;
  let nextPlots: Record<string, CropPlotState> | undefined;

  for (const [plotKey, plot] of Object.entries(colony.cropPlots)) {
    if (plot.areaId !== areaId) continue;
    const deltaTurns = currentTurn - plot.lastUpdatedTurn;
    if (deltaTurns <= 0) continue;

    const deltaDays = deltaTurns / turnsPerDay;
    const weather = getActiveOutdoorWeatherAt(state, plot.x, plot.y);

    let nextMoisture = plot.moisture;
    if (weather?.kind === 'rain' || weather?.kind === 'storm') {
      nextMoisture = Math.min(1, nextMoisture + deltaDays * DAILY_RAIN_MOISTURE_GAIN);
    } else if (weather?.kind === 'drought' || weather?.kind === 'heatwave') {
      nextMoisture = Math.max(0, nextMoisture - deltaDays * DAILY_DROUGHT_MOISTURE_DECAY);
    } else {
      nextMoisture = Math.max(0, nextMoisture - deltaDays * DAILY_MOISTURE_DECAY);
    }
    if (policy.delegateFarming && nextMoisture < OPTIMAL_CROP_MOISTURE_THRESHOLD) {
      nextMoisture = Math.min(1, OPTIMAL_CROP_MOISTURE_THRESHOLD + DELEGATED_WATER_TARGET_OFFSET);
    }

    const cropDef = plot.cropId !== undefined ? crops[plot.cropId] : undefined;
    const baseWeedRate = (cropDef?.weedChance ?? DEFAULT_BASE_WEED_RATE) * policy.weedGrowthMultiplier;
    const nextWeedLevel = Math.min(
      1,
      Math.max(0, Number((plot.weedLevel + deltaDays * baseWeedRate * DAILY_WEED_GROWTH_SCALE).toFixed(3)))
    );

    let nextGrowth = plot.growthProgress;
    let nextMature = plot.isMature;
    let nextStrain = plot.strainQuality;

    if (cropDef) {
      const inSeason = policy.ignoreSeasonPenalty || cropDef.preferredSeasons.includes(calendar.season);
      const seasonMult = inSeason ? 1.0 : OFF_SEASON_CROP_GROWTH_MULTIPLIER;
      const moistureMult =
        nextMoisture >= cropDef.waterNeed
          ? 1.0
          : Math.max(MIN_MOISTURE_GROWTH_MULTIPLIER, nextMoisture / Math.max(0.01, cropDef.waterNeed));
      const weedMult = Math.max(MIN_WEED_GROWTH_MULTIPLIER, 1 - nextWeedLevel * WEED_GROWTH_PENALTY_WEIGHT);

      const effectiveRate =
        policy.cropGrowthMultiplier * fertility.growthPenaltyMultiplier * seasonMult * moistureMult * weedMult;
      const growthStep = (deltaTurns / Math.max(1, cropDef.growthTurns)) * effectiveRate;
      const totalProgress = plot.growthProgress + growthStep;

      if (totalProgress >= 1) {
        const completedCycles = Math.floor(totalProgress);
        const remainder = totalProgress - completedCycles;

        if (policy.delegateFarming && policy.autoShipping) {
          // Abstract background surplus harvest cycles directly into settlement treasury (zero entity-spam)
          const surplusCycles = completedCycles;
          const harvestDef = state.campaign.items[cropDef.harvestItemId];
          const unitPrice = harvestDef
            ? Math.max(1, resolveItemBaseValueInBaseUnits(harvestDef, resolveCurrencyConfig(state)))
            : FALLBACK_PRODUCE_UNIT_PRICE;
          const yieldPerCycle = Math.max(1, Math.round(cropDef.baseYield * plot.strainQuality));
          surplusTreasuryUnits += surplusCycles * yieldPerCycle * unitPrice;

          nextStrain = resolveAdjacentStrainBonus(state, plot, cropDef);
          nextGrowth = Number(Math.min(0.95, remainder).toFixed(3));
          nextMature = false;
        } else {
          nextGrowth = 1;
          nextMature = true;
        }
      } else {
        nextGrowth = Number(totalProgress.toFixed(3));
        nextMature = false;
      }
    }

    if (!nextPlots) {
      nextPlots = { ...colony.cropPlots };
    }
    nextPlots[plotKey] = {
      ...plot,
      moisture: Number(nextMoisture.toFixed(3)),
      weedLevel: nextWeedLevel,
      growthProgress: nextGrowth,
      strainQuality: nextStrain,
      isMature: nextMature,
      lastUpdatedTurn: currentTurn
    };
    plotsUpdated += 1;
  }

  if (!nextPlots) {
    return { state, plotsUpdated: 0, surplusTreasuryUnits: 0 };
  }

  let nextState: GameState = {
    ...state,
    colonyState: {
      ...colony,
      cropPlots: nextPlots
    }
  };

  if (surplusTreasuryUnits > 0) {
    const bound = foundOrBindAreaSettlement(nextState, { areaId });
    nextState = updateAreaSettlement(bound.state, areaId, (s) => ({
      ...s,
      treasuryBaseUnits: s.treasuryBaseUnits + surplusTreasuryUnits
    }));
  }

  return { state: nextState, plotsUpdated, surplusTreasuryUnits };
}

/**
 * Emits colony tile designations (`water`, `clear_weed`, `harvest_crop`) for `areaId` when the
 * settlement's active policies enable `delegateFarming`.
 */
export function emitDelegatedFarmingDesignations(state: GameState, areaId: string = state.currentAreaId): GameState {
  if (areaId !== state.currentAreaId) return state;
  const policy = resolveEffectiveSettlementPolicyProfile(state, areaId);
  if (!policy.delegateFarming) return state;

  const plots = state.colonyState?.cropPlots ?? {};
  let nextState = state;
  for (const plot of Object.values(plots)) {
    if (plot.areaId !== areaId) continue;
    const desigKey = formatDesignationKey(areaId, plot.x, plot.y, plot.z);
    if (nextState.colonyState?.designations[desigKey]) continue;

    if (plot.isMature && plot.cropId) {
      nextState = addTileDesignation(nextState, { kind: 'harvest_crop', x: plot.x, y: plot.y, z: plot.z }).state;
    } else if (plot.weedLevel >= DELEGATED_WEED_CLEAR_THRESHOLD) {
      nextState = addTileDesignation(nextState, { kind: 'clear_weed', x: plot.x, y: plot.y, z: plot.z }).state;
    } else if (plot.cropId && plot.moisture < OPTIMAL_CROP_MOISTURE_THRESHOLD) {
      nextState = addTileDesignation(nextState, { kind: 'water', x: plot.x, y: plot.y, z: plot.z }).state;
    }
  }
  return nextState;
}

/** Removes an unpositioned temporary item cleanly when consumed by farming/shipping systems. */
export function destroyItemEntity(state: GameState, itemEntityId: EntityId): GameState {
  let nextState = removeComponent(state, itemEntityId, ComponentType.Position);
  const nextComponents = new Map(nextState.components);
  nextComponents.delete(itemEntityId);
  nextState = {
    ...nextState,
    entities: nextState.entities.filter((e) => e !== itemEntityId),
    components: nextComponents
  };
  return nextState;
}
