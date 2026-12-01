import {
  PLACE_TAG_HOME,
  PLACE_TAG_PATROL_ROUTE,
  PLACE_TAG_PREFIX,
  PLACE_TAG_SHRINE,
  PLACE_TAG_TAVERN,
  PLACE_TAG_WORKPLACE,
  ScheduleActivityKind
} from '../constants/schedule.constants.ts';
import { DEFAULT_HOURS_PER_DAY } from '../constants/world_clock.constants.ts';
import { addComponent, getComponent, getEntitiesAtPosition } from '../core/ecs.ts';
import { getTileIdAt, isInMapBounds } from '../map/map_accessor.ts';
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
import { getAreaPlaceAnchors, setAreaPlaceAnchorsInColony } from './labor/job_blackboard.ts';
import { isAltarOrShrineEntity } from './religion.system.ts';
import { getEffectiveWorldClockConfig, readCalendarContext } from './world_clock.system.ts';

const RELOCATE_BFS_RADIUS_CAP = 5;

const CARDINAL_AND_DIAGONAL_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1]
];

interface ResolvedBlockCandidate {
  readonly block: ScheduleBlockSpec;
  readonly isCustom: boolean;
  readonly specificity: number;
  readonly orderIndex: number;
}

/**
 * Returns the canonical fallback `place:*` anchor tag associated with a {@link ScheduleActivityKind}.
 */
export function defaultPlaceTagForActivity(activityId: string): string | undefined {
  switch (activityId) {
    case ScheduleActivityKind.Sleep:
      return PLACE_TAG_HOME;
    case ScheduleActivityKind.Work:
      return PLACE_TAG_WORKPLACE;
    case ScheduleActivityKind.Eat:
    case ScheduleActivityKind.Socialize:
    case ScheduleActivityKind.Leisure:
      return PLACE_TAG_TAVERN;
    case ScheduleActivityKind.Worship:
      return PLACE_TAG_SHRINE;
    case ScheduleActivityKind.Patrol:
      return PLACE_TAG_PATROL_ROUTE;
    default:
      return undefined;
  }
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
  if (block.festivalOnly === true) score += 1;
  if (block.festivalIds && block.festivalIds.length > 0) score += 2;
  if (block.weekdays && block.weekdays.length > 0) score += 1;
  if (block.seasons && block.seasons.length > 0) score += 1;
  if (block.dayPhases && block.dayPhases.length > 0) score += 1;
  return score;
}

function blockConditionSignature(block: Readonly<ScheduleBlockSpec>): string {
  return [
    block.startHour,
    block.endHour,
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
 * matching diurnal hour windows, day phases, seasons, cyclic weekdays, and declared `rules.calendarFestivals`.
 */
export function resolveActiveScheduleBlock(
  state: GameState,
  schedule: Readonly<ScheduleComponent>,
  turnOffset = 0
): ScheduleBlockSpec | undefined {
  const templateBlocks = schedule.templateId ? (state.campaign.schedules[schedule.templateId]?.blocks ?? []) : [];
  const customBlocks = schedule.customBlocks ?? [];
  if (templateBlocks.length === 0 && customBlocks.length === 0) return undefined;

  const clockConfig = getEffectiveWorldClockConfig(state);
  const calendar = readCalendarContext(state, turnOffset);
  const candidates: ResolvedBlockCandidate[] = [];

  const pushIfMatches = (block: ScheduleBlockSpec, isCustom: boolean, orderIndex: number): void => {
    if (!matchesScheduleHourWindow(calendar.clock.hour, block.startHour, block.endHour, clockConfig.hoursPerDay)) {
      return;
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

  templateBlocks.forEach((block, i) => pushIfMatches(block, false, i));
  customBlocks.forEach((block, i) => pushIfMatches(block, true, templateBlocks.length + i));

  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => {
    const prioDiff = (b.block.priority ?? 0) - (a.block.priority ?? 0);
    if (prioDiff !== 0) return prioDiff;
    if (a.isCustom !== b.isCustom) return a.isCustom ? -1 : 1;
    const specDiff = b.specificity - a.specificity;
    if (specDiff !== 0) return specDiff;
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

/**
 * Indexes all discoverable `place:*` anchor entities (and inferred shrine/shop/bed fixtures)
 * in the active map into `state.colonyState.placeAnchors[areaId]`.
 */
export function syncAreaPlaceAnchors(state: GameState, areaIdOverride?: string): GameState {
  const areaId = areaIdOverride ?? state.currentAreaId;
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
    if (
      getComponent(state, entityId, ComponentType.Inventory) !== undefined &&
      getComponent(state, entityId, ComponentType.Position) === undefined
    ) {
      continue;
    }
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
    if (
      (getComponent(state, entityId, ComponentType.Shop) !== undefined ||
        state.colonyState?.workshops[String(entityId)] !== undefined) &&
      !explicitPlaceTags.includes(PLACE_TAG_WORKPLACE)
    ) {
      pushEntry(PLACE_TAG_WORKPLACE, baseEntry, false);
    }
    if (tags.includes('furniture:bed') && !explicitPlaceTags.includes(PLACE_TAG_HOME)) {
      pushEntry(PLACE_TAG_HOME, baseEntry, false);
    }
  }

  const byPlaceTag: Record<string, ReadonlyArray<PlaceAnchorEntry>> = {};
  for (const [tag, bucket] of buckets.entries()) {
    byPlaceTag[tag] = [...bucket.explicit, ...bucket.fallback];
  }

  return setAreaPlaceAnchorsInColony(state, areaId, byPlaceTag);
}

function manhattanOrChebDistance3D(a: VoxelCoord, b: VoxelCoord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) + Math.abs((a.z ?? 0) - (b.z ?? 0)) * 20;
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
    const tag = block.placeTag ?? defaultPlaceTagForActivity(block.activityId);
    if (tag) desiredTags.add(tag);
  }

  const nextBound: Record<string, BoundPlaceAnchor> = { ...schedule.boundPlaces };
  let changed = false;

  for (const tag of desiredTags) {
    const existing = nextBound[tag];
    if (existing && existing.areaId === areaId) continue;

    const candidates = getAreaPlaceAnchors(state, areaId, tag);
    const chosen = findNearestPlaceAnchor(candidates, refCoord);
    if (chosen) {
      nextBound[tag] = toBoundPlaceAnchor(areaId, chosen);
      changed = true;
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
  fallbackPlaceTags?: ReadonlyArray<string>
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
  const activityDefault = block ? defaultPlaceTagForActivity(block.activityId) : undefined;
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

  return undefined;
}

function isWalkableFreePlacementTile(
  state: Readonly<GameState>,
  entityId: EntityId,
  x: number,
  y: number,
  z: number
): boolean {
  if (!isInMapBounds(state.map, x, y, z)) return false;
  const tileId = getTileIdAt(state.map, x, y, z);
  const tileDef = tileId ? state.campaign.tiles[tileId] : undefined;
  if (!tileDef || tileDef.walkable === false) return false;

  const atTile = getEntitiesAtPosition(state, x, y, z);
  for (const otherId of atTile) {
    if (otherId === entityId) continue;
    if (getComponent(state, otherId, ComponentType.Actor) !== undefined) return false;
    const tags = getComponent(state, otherId, ComponentType.Tags) as TagsComponent | undefined;
    if (tags?.tags.includes('solid')) return false;
    const structural = getComponent(state, otherId, ComponentType.Structural) as StructuralComponent | undefined;
    if (structural && structural.isDoor === true && structural.isOpen !== true && structural.ruined !== true) {
      return false;
    }
  }
  return true;
}

/**
 * Relocates `entityId` cleanly onto `targetCoord` (or the nearest free walkable neighbor tile)
 * while atomically keeping `GameState.spatialIndex` synchronized via `addComponent`.
 */
export function relocateActorToCoord(state: GameState, entityId: EntityId, targetCoord: VoxelCoord): GameState {
  const currentPos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!currentPos) return state;

  const tz = targetCoord.z ?? currentPos.z ?? 0;
  if (currentPos.x === targetCoord.x && currentPos.y === targetCoord.y && (currentPos.z ?? 0) === tz) {
    return state;
  }

  let chosen: VoxelCoord | undefined;
  for (let radius = 0; radius <= RELOCATE_BFS_RADIUS_CAP && !chosen; radius++) {
    if (radius === 0) {
      if (isWalkableFreePlacementTile(state, entityId, targetCoord.x, targetCoord.y, tz)) {
        chosen = { x: targetCoord.x, y: targetCoord.y, z: tz };
      }
      continue;
    }
    for (let dy = -radius; dy <= radius && !chosen; dy++) {
      for (let dx = -radius; dx <= radius && !chosen; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const cx = targetCoord.x + dx;
        const cy = targetCoord.y + dy;
        if (isWalkableFreePlacementTile(state, entityId, cx, cy, tz)) {
          chosen = { x: cx, y: cy, z: tz };
        }
      }
    }
  }

  if (!chosen) {
    for (const [dx, dy] of CARDINAL_AND_DIAGONAL_OFFSETS) {
      const cx = targetCoord.x + dx;
      const cy = targetCoord.y + dy;
      if (isInMapBounds(state.map, cx, cy, tz)) {
        const tileId = getTileIdAt(state.map, cx, cy, tz);
        if (tileId && state.campaign.tiles[tileId]?.walkable !== false) {
          chosen = { x: cx, y: cy, z: tz };
          break;
        }
      }
    }
  }

  if (!chosen) return state;

  const nextPos: PositionComponent = {
    type: ComponentType.Position,
    x: chosen.x,
    y: chosen.y,
    ...((chosen.z ?? 0) !== 0 ? { z: chosen.z } : {})
  };
  return addComponent(state, entityId, nextPos);
}
