import { TAG_FURNITURE_BED, TAG_SOLID } from '../constants/personality.constants.ts';
import {
  PLACE_TAG_HOME,
  PLACE_TAG_PATROL_ROUTE,
  PLACE_TAG_PREFIX,
  PLACE_TAG_SHOP,
  PLACE_TAG_SHRINE,
  PLACE_TAG_TAVERN,
  PLACE_TAG_WORKPLACE,
  SCHEDULE_ANCHOR_Z_WEIGHT,
  SCHEDULE_SPECIFICITY_BASE,
  SCHEDULE_SPECIFICITY_FESTIVAL_ID,
  ScheduleActivityKind
} from '../constants/schedule.constants.ts';
import { DEFAULT_HOURS_PER_DAY } from '../constants/world_clock.constants.ts';
import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition, getSpatialIndexEpoch } from '../core/ecs/ecs_spatial.ts';
import { getTileIdAt, isInMapBounds, isTileKeyInFov } from '../map/map_accessor.ts';
import type { CampaignData } from '../types/campaign.types.ts';
import type { ScheduleActivityDefinition } from '../types/campaign/vocabularies.ts';
import type { PlaceAnchorEntry, VoxelCoord } from '../types/colony.types.ts';
import {
  type BoundPlaceAnchor,
  ComponentType,
  type LaborProfileComponent,
  type PositionComponent,
  type ScheduleBlockSpec,
  type ScheduleComponent,
  type StructuralComponent,
  type TagsComponent,
  type TemplateComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { resolveMergedVocabulary } from '../utils/vocabulary_registry.ts';
import {
  getAreaPlaceAnchors,
  getCachedPlaceAnchorEpoch,
  resolveCrossAreaPlaceAnchor,
  setAreaPlaceAnchorsInColony
} from './labor/job_blackboard.ts';
import { isAltarOrShrineEntity } from './religion.system.ts';
import { getEffectiveWorldClockConfig, readCalendarContext } from './world_clock.system.ts';

const RELOCATE_BFS_RADIUS_CAP = 5;

/** Optional guards governing offscreen actor relocation via {@link relocateActorToCoord}. */
export interface RelocateActorOptions {
  /** When `true`, rejects any destination footprint tile currently visible inside player FOV. */
  readonly avoidPlayerFov?: boolean | undefined;
}

interface ResolvedBlockCandidate {
  readonly block: ScheduleBlockSpec;
  readonly isCustom: boolean;
  readonly specificity: number;
  readonly orderIndex: number;
}

/** Default built-in schedule activity kinds shipped by Tier 1 Console (`M219`). */
export const DEFAULT_SCHEDULE_ACTIVITY_KINDS: Readonly<Record<string, ScheduleActivityDefinition>> = {
  [ScheduleActivityKind.Sleep]: { id: ScheduleActivityKind.Sleep, label: 'Sleep', defaultPlaceTag: PLACE_TAG_HOME },
  [ScheduleActivityKind.Work]: { id: ScheduleActivityKind.Work, label: 'Work', defaultPlaceTag: PLACE_TAG_WORKPLACE },
  [ScheduleActivityKind.Eat]: { id: ScheduleActivityKind.Eat, label: 'Eat', defaultPlaceTag: PLACE_TAG_TAVERN },
  [ScheduleActivityKind.Socialize]: {
    id: ScheduleActivityKind.Socialize,
    label: 'Socialize',
    defaultPlaceTag: PLACE_TAG_TAVERN
  },
  [ScheduleActivityKind.Leisure]: {
    id: ScheduleActivityKind.Leisure,
    label: 'Leisure',
    defaultPlaceTag: PLACE_TAG_TAVERN
  },
  [ScheduleActivityKind.Worship]: {
    id: ScheduleActivityKind.Worship,
    label: 'Worship',
    defaultPlaceTag: PLACE_TAG_SHRINE
  },
  [ScheduleActivityKind.Patrol]: {
    id: ScheduleActivityKind.Patrol,
    label: 'Patrol',
    defaultPlaceTag: PLACE_TAG_PATROL_ROUTE
  }
};

/**
 * Resolves the merged schedule activity registry (`DEFAULT_SCHEDULE_ACTIVITY_KINDS` + `campaign.scheduleActivityKinds`).
 *
 * @param campaign Optional CampaignData.
 * @returns Merged dictionary of schedule activity definitions.
 */
export function resolveScheduleActivityRegistry(
  campaign?: Readonly<CampaignData>
): Readonly<Record<string, ScheduleActivityDefinition>> {
  return resolveMergedVocabulary(DEFAULT_SCHEDULE_ACTIVITY_KINDS, campaign?.scheduleActivityKinds);
}

/**
 * Returns the canonical fallback `place:*` anchor tag associated with a schedule `activityId`,
 * honoring declarative overrides in `campaign.scheduleActivityKinds`.
 */
export function defaultPlaceTagForActivity(activityId: string, campaign?: Readonly<CampaignData>): string | undefined {
  return resolveScheduleActivityRegistry(campaign)[activityId]?.defaultPlaceTag;
}

/**
 * Evaluates whether diurnal hour `hour` falls inside `[startHour, endHour)` modulo `hoursPerDay`,
 * cleanly handling overnight wrap-around windows such as `[22, 6)`.
 */
export function matchesScheduleHourWindow(
  hour: number,
  startHour: number,
  endHour: number,
  hoursPerDay: number = DEFAULT_HOURS_PER_DAY
): boolean {
  const safeDayHours = Math.max(1, Math.floor(hoursPerDay));
  if (endHour > startHour && endHour - startHour >= safeDayHours) {
    return true;
  }
  const h = ((Math.floor(hour) % safeDayHours) + safeDayHours) % safeDayHours;
  const s = ((Math.floor(startHour) % safeDayHours) + safeDayHours) % safeDayHours;
  const e = ((Math.floor(endHour) % safeDayHours) + safeDayHours) % safeDayHours;
  if (s === e) {
    return h === s;
  }
  if (s < e) {
    return h >= s && h < e;
  }
  return h >= s || h < e;
}

function computeBlockSpecificity(block: Readonly<ScheduleBlockSpec>): number {
  let score = 0;
  if (block.everyHours !== undefined) score += SCHEDULE_SPECIFICITY_BASE;
  if (block.festivalOnly === true) score += SCHEDULE_SPECIFICITY_BASE;
  if (block.festivalIds && block.festivalIds.length > 0) score += SCHEDULE_SPECIFICITY_FESTIVAL_ID;
  if (block.weekdays && block.weekdays.length > 0) score += SCHEDULE_SPECIFICITY_BASE;
  if (block.seasons && block.seasons.length > 0) score += SCHEDULE_SPECIFICITY_BASE;
  if (block.dayPhases && block.dayPhases.length > 0) score += SCHEDULE_SPECIFICITY_BASE;
  return score;
}

function blockConditionSignature(block: Readonly<ScheduleBlockSpec>): string {
  return [
    block.startHour,
    block.endHour,
    block.everyHours ?? '',
    (block.weekdays ?? []).join(','),
    (block.seasons ?? []).join(','),
    (block.dayPhases ?? []).join(','),
    block.festivalOnly ? '1' : '0',
    (block.festivalIds ?? []).join(',')
  ].join('|');
}

/**
 * Merges an actor's referenced `CampaignData.schedules[templateId]` with `schedule.customBlocks`
 * so custom blocks override matching template windows and take priority on ties.
 */
export function resolveActorScheduleBlocks(
  state: Readonly<GameState>,
  schedule: Readonly<ScheduleComponent>
): ReadonlyArray<ScheduleBlockSpec> {
  const templateBlocks = schedule.templateId ? (state.campaign.schedules[schedule.templateId]?.blocks ?? []) : [];
  const customBlocks = schedule.customBlocks ?? [];
  if (customBlocks.length === 0) return templateBlocks;
  if (templateBlocks.length === 0) return customBlocks;

  const customSignatures = new Set(customBlocks.map(blockConditionSignature));
  const merged = templateBlocks.filter((b) => !customSignatures.has(blockConditionSignature(b)));
  return [...merged, ...customBlocks];
}

/**
 * Evaluates the highest-precedence active {@link ScheduleBlockSpec} for `schedule` at `state.globalTurn + turnOffset`,
 * matching diurnal hour windows, optional `everyHours` modulo intervals, day phases, seasons, cyclic weekdays,
 * and declared `rules.calendarFestivals`.
 */
export function resolveActiveScheduleBlock(
  state: GameState,
  schedule: Readonly<ScheduleComponent>,
  turnOffset = 0
): ScheduleBlockSpec | undefined {
  const templateBlocks = schedule.templateId ? (state.campaign.schedules[schedule.templateId]?.blocks ?? []) : [];
  const customBlocks = schedule.customBlocks ?? [];
  if (templateBlocks.length === 0 && customBlocks.length === 0) return undefined;

  const customSignatures = customBlocks.length > 0 ? new Set(customBlocks.map(blockConditionSignature)) : undefined;
  const effectiveTemplateBlocks = customSignatures
    ? templateBlocks.filter((b) => !customSignatures.has(blockConditionSignature(b)))
    : templateBlocks;

  const clockConfig = getEffectiveWorldClockConfig(state);
  const calendar = readCalendarContext(state, turnOffset);
  const safeDayHours = Math.max(1, Math.floor(clockConfig.hoursPerDay));
  const candidates: ResolvedBlockCandidate[] = [];

  const pushIfMatches = (block: ScheduleBlockSpec, isCustom: boolean, orderIndex: number): void => {
    if (!matchesScheduleHourWindow(calendar.clock.hour, block.startHour, block.endHour, safeDayHours)) {
      return;
    }
    if (block.everyHours !== undefined && block.everyHours > 0) {
      const hourOffset = (((calendar.clock.hour - block.startHour) % safeDayHours) + safeDayHours) % safeDayHours;
      if (hourOffset % block.everyHours !== 0) {
        return;
      }
    }
    if (block.dayPhases && block.dayPhases.length > 0 && !block.dayPhases.includes(calendar.clock.phaseId)) {
      return;
    }
    if (block.seasons && block.seasons.length > 0 && !block.seasons.includes(calendar.seasonal.season)) {
      return;
    }
    if (block.weekdays && block.weekdays.length > 0 && !block.weekdays.includes(calendar.weekday)) {
      return;
    }
    if (block.festivalOnly === true && calendar.activeFestivalIds.length === 0) {
      return;
    }
    if (block.festivalIds && block.festivalIds.length > 0) {
      const anyFestival = block.festivalIds.some((id) => calendar.activeFestivalIds.includes(id));
      if (!anyFestival) return;
    }
    candidates.push({
      block,
      isCustom,
      specificity: computeBlockSpecificity(block),
      orderIndex
    });
  };

  effectiveTemplateBlocks.forEach((block, i) => pushIfMatches(block, false, i));
  customBlocks.forEach((block, i) => pushIfMatches(block, true, effectiveTemplateBlocks.length + i));

  if (candidates.length === 0) return undefined;
  const activityRegistry = resolveScheduleActivityRegistry(state.campaign);
  candidates.sort((a, b) => {
    const prioDiff = (b.block.priority ?? 0) - (a.block.priority ?? 0);
    if (prioDiff !== 0) return prioDiff;
    if (a.isCustom !== b.isCustom) return a.isCustom ? -1 : 1;
    const specDiff = b.specificity - a.specificity;
    if (specDiff !== 0) return specDiff;
    const weightA = a.block.weight ?? activityRegistry[a.block.activityId]?.defaultPriorityWeight ?? 0;
    const weightB = b.block.weight ?? activityRegistry[b.block.activityId]?.defaultPriorityWeight ?? 0;
    const weightDiff = weightB - weightA;
    if (weightDiff !== 0) return weightDiff;
    return a.orderIndex - b.orderIndex;
  });

  return candidates[0]?.block;
}

function collectEntityEffectiveTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const templateTags = templateComp ? (state.campaign.entities[templateComp.templateId]?.tags ?? []) : [];
  return [...new Set([...(tagsComp?.tags ?? []), ...templateTags])];
}

/** Multiplier combining map mutation epoch with spatial index epoch for O(1) place-anchor cache validation. */
const PLACE_ANCHOR_MAP_EPOCH_STRIDE = 1_000_000;

/**
 * Computes the combined epoch key `(mapMutationEpoch, spatialIndexEpoch)` governing active-area place-anchor caching.
 * Any tile mutation OR entity spawn/move/removal changes this epoch and forces a fresh anchor scan.
 */
export function computeAreaPlaceAnchorEpoch(state: Readonly<GameState>): number {
  return (state.map.mapMutationEpoch ?? 0) * PLACE_ANCHOR_MAP_EPOCH_STRIDE + getSpatialIndexEpoch(state.spatialIndex);
}

/**
 * Indexes all discoverable `place:*` anchor entities (and inferred shrine/shop/bed fixtures)
 * in the active map into `state.colonyState.placeAnchorsByArea[areaId]` (and `placeAnchors[areaId]`).
 * Reuses cached anchors in O(1) when `(areaId, anchorEpoch)` matches unless `forceRebuild` is true.
 */
export function syncAreaPlaceAnchors(
  state: GameState,
  areaIdOverride?: string,
  options?: { readonly forceRebuild?: boolean | undefined }
): GameState {
  const areaId = areaIdOverride ?? state.currentAreaId;
  const anchorEpoch = computeAreaPlaceAnchorEpoch(state);
  if (
    options?.forceRebuild !== true &&
    areaId === state.currentAreaId &&
    getCachedPlaceAnchorEpoch(state, areaId) === anchorEpoch &&
    state.colonyState?.placeAnchorsByArea?.[areaId] !== undefined
  ) {
    return state;
  }
  const buckets = new Map<string, { explicit: PlaceAnchorEntry[]; fallback: PlaceAnchorEntry[] }>();

  const pushEntry = (tag: string, entry: PlaceAnchorEntry, explicit: boolean): void => {
    let bucket = buckets.get(tag);
    if (!bucket) {
      bucket = { explicit: [], fallback: [] };
      buckets.set(tag, bucket);
    }
    if (explicit) {
      bucket.explicit.push(entry);
    } else {
      bucket.fallback.push(entry);
    }
  };

  for (const entityId of state.entities) {
    const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    const tags = collectEntityEffectiveTags(state, entityId);
    const z = pos.z ?? 0;
    const baseEntry: PlaceAnchorEntry = {
      entityId,
      x: pos.x,
      y: pos.y,
      z,
      tags
    };

    const explicitPlaceTags = tags.filter((tag) => tag.startsWith(PLACE_TAG_PREFIX));
    for (const pTag of explicitPlaceTags) {
      pushEntry(pTag, baseEntry, true);
    }

    if (isAltarOrShrineEntity(state, entityId) && !explicitPlaceTags.includes(PLACE_TAG_SHRINE)) {
      pushEntry(PLACE_TAG_SHRINE, baseEntry, false);
    }
    const isShop = getComponent(state, entityId, ComponentType.Shop) !== undefined;
    if (isShop && !explicitPlaceTags.includes(PLACE_TAG_SHOP)) {
      pushEntry(PLACE_TAG_SHOP, baseEntry, false);
    }
    if (
      (isShop || state.colonyState?.workshops[String(entityId)] !== undefined) &&
      !explicitPlaceTags.includes(PLACE_TAG_WORKPLACE)
    ) {
      pushEntry(PLACE_TAG_WORKPLACE, baseEntry, false);
    }
    if (tags.includes(TAG_FURNITURE_BED) && !explicitPlaceTags.includes(PLACE_TAG_HOME)) {
      pushEntry(PLACE_TAG_HOME, baseEntry, false);
    }
  }

  const byPlaceTag: Record<string, ReadonlyArray<PlaceAnchorEntry>> = {};
  for (const [tag, bucket] of buckets.entries()) {
    byPlaceTag[tag] = [...bucket.explicit, ...bucket.fallback];
  }

  return setAreaPlaceAnchorsInColony(state, areaId, byPlaceTag, anchorEpoch);
}

function manhattanOrChebDistance3D(a: VoxelCoord, b: VoxelCoord): number {
  return (
    Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) + Math.abs((a.z ?? 0) - (b.z ?? 0)) * SCHEDULE_ANCHOR_Z_WEIGHT
  );
}

function findNearestPlaceAnchor(
  anchors: ReadonlyArray<PlaceAnchorEntry>,
  refPos: VoxelCoord
): PlaceAnchorEntry | undefined {
  if (anchors.length === 0) return undefined;
  let best = anchors[0]!;
  let bestDist = manhattanOrChebDistance3D(refPos, best);
  for (let i = 1; i < anchors.length; i++) {
    const candidate = anchors[i]!;
    const dist = manhattanOrChebDistance3D(refPos, candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

function toBoundPlaceAnchor(areaId: string, anchor: PlaceAnchorEntry): BoundPlaceAnchor {
  return {
    areaId,
    x: anchor.x,
    y: anchor.y,
    z: anchor.z,
    ...(anchor.entityId !== undefined ? { entityId: anchor.entityId } : {})
  };
}

/**
 * Binds relevant `place:*` tags on an actor's {@link ScheduleComponent} to concrete anchors
 * in the current area (using explicit `placeAnchors` entries or `originHint` fallback for `place:home`).
 */
export function bindActorSchedulePlaces(state: GameState, entityId: EntityId, originHint?: VoxelCoord): GameState {
  const schedule = getComponent(state, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
  if (!schedule) return state;

  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  const refCoord: VoxelCoord = originHint ?? {
    x: pos?.x ?? 0,
    y: pos?.y ?? 0,
    z: pos?.z ?? 0
  };
  const areaId = state.currentAreaId;
  const labor = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const occupationId =
    labor?.occupationId ?? (templateComp ? state.campaign.entities[templateComp.templateId]?.occupationId : undefined);
  const occupationPlaceTag = occupationId ? state.campaign.occupations[occupationId]?.placeTag : undefined;

  const desiredTags = new Set<string>([PLACE_TAG_HOME, PLACE_TAG_WORKPLACE, PLACE_TAG_TAVERN, PLACE_TAG_SHRINE]);
  if (occupationPlaceTag) {
    desiredTags.add(occupationPlaceTag);
  }
  for (const block of resolveActorScheduleBlocks(state, schedule)) {
    const tag = block.placeTag ?? defaultPlaceTagForActivity(block.activityId, state.campaign);
    if (tag) desiredTags.add(tag);
  }

  const nextBound: Record<string, BoundPlaceAnchor> = { ...schedule.boundPlaces };
  let changed = false;

  for (const tag of desiredTags) {
    const existing = nextBound[tag];
    if (existing && existing.areaId === areaId && existing.entityId !== undefined) continue;

    const candidates = getAreaPlaceAnchors(state, areaId, tag);
    const chosen = findNearestPlaceAnchor(candidates, refCoord);
    if (chosen) {
      const bound = toBoundPlaceAnchor(areaId, chosen);
      if (
        !existing ||
        existing.areaId !== bound.areaId ||
        existing.x !== bound.x ||
        existing.y !== bound.y ||
        existing.z !== bound.z ||
        existing.entityId !== bound.entityId
      ) {
        nextBound[tag] = bound;
        changed = true;
      }
    } else if (tag === PLACE_TAG_HOME && existing === undefined && (pos !== undefined || originHint !== undefined)) {
      nextBound[tag] = {
        areaId,
        x: refCoord.x,
        y: refCoord.y,
        z: refCoord.z ?? 0
      };
      changed = true;
    }
  }

  if (!changed) return state;
  return addComponent(state, entityId, {
    ...schedule,
    boundPlaces: nextBound
  });
}

/**
 * Resolves the concrete spatial target anchor for a schedule block or candidate place tags,
 * consulting `ScheduleComponent.boundPlaces` first (validating `areaId`) and falling back
 * to `colonyState.placeAnchors[state.currentAreaId]`.
 */
export function resolveScheduleTargetAnchor(
  state: Readonly<GameState>,
  entityId: EntityId,
  block?: Readonly<ScheduleBlockSpec>,
  fallbackPlaceTags?: ReadonlyArray<string>,
  options?: { readonly allowCrossArea?: boolean | undefined }
): BoundPlaceAnchor | undefined {
  const schedule = getComponent(state, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  const refCoord: VoxelCoord = {
    x: pos?.x ?? 0,
    y: pos?.y ?? 0,
    z: pos?.z ?? 0
  };
  const areaId = state.currentAreaId;
  const labor = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const occupationId =
    labor?.occupationId ?? (templateComp ? state.campaign.entities[templateComp.templateId]?.occupationId : undefined);
  const occupationPlaceTag = occupationId ? state.campaign.occupations[occupationId]?.placeTag : undefined;

  const candidateTags: string[] = [];
  if (block?.placeTag) candidateTags.push(block.placeTag);
  if (block?.activityId === ScheduleActivityKind.Work && occupationPlaceTag) {
    candidateTags.push(occupationPlaceTag);
  }
  const activityDefault = block ? defaultPlaceTagForActivity(block.activityId, state.campaign) : undefined;
  if (activityDefault) candidateTags.push(activityDefault);
  if (fallbackPlaceTags) candidateTags.push(...fallbackPlaceTags);

  const patrolIndex = schedule?.patrolWaypointIndex ?? 0;

  for (const tag of candidateTags) {
    if (tag === PLACE_TAG_PATROL_ROUTE) {
      const patrolList = getAreaPlaceAnchors(state, areaId, tag);
      if (patrolList.length > 0) {
        const entry = patrolList[Math.abs(patrolIndex) % patrolList.length]!;
        return toBoundPlaceAnchor(areaId, entry);
      }
    }

    const bound = schedule?.boundPlaces[tag];
    if (bound && bound.areaId === areaId) {
      return bound;
    }

    const areaAnchors = getAreaPlaceAnchors(state, areaId, tag);
    const nearest = findNearestPlaceAnchor(areaAnchors, refCoord);
    if (nearest) {
      return toBoundPlaceAnchor(areaId, nearest);
    }
  }

  if (options?.allowCrossArea === true) {
    for (const tag of candidateTags) {
      const crossArea = resolveCrossAreaPlaceAnchor(state, tag, areaId);
      if (crossArea) {
        return toBoundPlaceAnchor(crossArea.areaId, crossArea.entry);
      }
    }
  }

  return undefined;
}

function isWalkableFreePlacementTile(
  state: Readonly<GameState>,
  entityId: EntityId,
  x: number,
  y: number,
  z: number,
  avoidPlayerFov: boolean
): boolean {
  if (!isInMapBounds(state.map, x, y, z)) return false;
  if (avoidPlayerFov && isTileKeyInFov(state, x, y, z)) return false;

  const tileId = getTileIdAt(state.map, x, y, z);
  const tileDef = tileId ? state.campaign.tiles[tileId] : undefined;
  if (!tileDef || tileDef.walkable === false) return false;

  const atTile = getEntitiesAtPosition(state, x, y, z);
  for (const otherId of atTile) {
    if (otherId === entityId) continue;
    if (getComponent(state, otherId, ComponentType.Actor) !== undefined) return false;
    const tags = getComponent(state, otherId, ComponentType.Tags) as TagsComponent | undefined;
    if (tags?.tags.includes(TAG_SOLID)) return false;
    const structural = getComponent(state, otherId, ComponentType.Structural) as StructuralComponent | undefined;
    if (structural && structural.isDoor === true && structural.isOpen !== true && structural.ruined !== true) {
      return false;
    }
  }
  return true;
}

function isFootprintFreeAt(
  state: Readonly<GameState>,
  entityId: EntityId,
  originX: number,
  originY: number,
  z: number,
  footprintWidth: number,
  footprintHeight: number,
  avoidPlayerFov: boolean
): boolean {
  for (let fy = 0; fy < footprintHeight; fy++) {
    for (let fx = 0; fx < footprintWidth; fx++) {
      if (!isWalkableFreePlacementTile(state, entityId, originX + fx, originY + fy, z, avoidPlayerFov)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Relocates `entityId` cleanly onto `targetCoord` (or the nearest safe unoccupied walkable neighbor tile
 * that fits the actor's full spatial footprint and optional FOV guard) while preserving `PositionComponent`
 * metadata (`footprintWidth`, `footprintHeight`, `facing`) and keeping `GameState.spatialIndex` synchronized.
 */
export function relocateActorToCoord(
  state: GameState,
  entityId: EntityId,
  targetCoord: VoxelCoord,
  options?: RelocateActorOptions
): GameState {
  const currentPos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!currentPos) return state;

  const tz = targetCoord.z ?? currentPos.z ?? 0;
  if (currentPos.x === targetCoord.x && currentPos.y === targetCoord.y && (currentPos.z ?? 0) === tz) {
    return state;
  }

  const footprintWidth = Math.max(1, currentPos.footprintWidth ?? 1);
  const footprintHeight = Math.max(1, currentPos.footprintHeight ?? 1);
  const avoidPlayerFov = options?.avoidPlayerFov === true;

  let chosen: VoxelCoord | undefined;
  for (let radius = 0; radius <= RELOCATE_BFS_RADIUS_CAP && !chosen; radius++) {
    if (radius === 0) {
      if (
        isFootprintFreeAt(
          state,
          entityId,
          targetCoord.x,
          targetCoord.y,
          tz,
          footprintWidth,
          footprintHeight,
          avoidPlayerFov
        )
      ) {
        chosen = { x: targetCoord.x, y: targetCoord.y, z: tz };
      }
      continue;
    }
    for (let dy = -radius; dy <= radius && !chosen; dy++) {
      for (let dx = -radius; dx <= radius && !chosen; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const cx = targetCoord.x + dx;
        const cy = targetCoord.y + dy;
        if (isFootprintFreeAt(state, entityId, cx, cy, tz, footprintWidth, footprintHeight, avoidPlayerFov)) {
          chosen = { x: cx, y: cy, z: tz };
        }
      }
    }
  }

  if (!chosen) return state;

  const { z: _oldZ, ...restPos } = currentPos;
  const nextPos: PositionComponent = {
    ...restPos,
    x: chosen.x,
    y: chosen.y,
    ...((chosen.z ?? 0) !== 0 ? { z: chosen.z } : {})
  };
  return addComponent(state, entityId, nextPos);
}
