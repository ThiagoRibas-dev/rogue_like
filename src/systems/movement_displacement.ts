import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { cloneSpatialIndex, getEntitiesAtPosition, patchSpatialIndexInPlace } from '../core/ecs/ecs_spatial.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import type { TileDefinition } from '../types/campaign/world.ts';
import {
  ComponentType,
  type CrossingComponent,
  type MovementModes,
  type PositionComponent,
  type PropertyOverlayComponent,
  type TagsComponent,
  type TemplateComponent,
  type TraitsComponent
} from '../types/components.types.ts';
import type { CardinalFacing } from '../types/components/world_components.types.ts';
import { type GameEvent, GameEventType } from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { InteractionChain } from '../types/interaction_provenance.types.ts';
import type {
  ActorSpatialProfile,
  DisplacementContext,
  DisplacementMode,
  DisplacementResult,
  TilePassabilityTier,
  TileTraversalEvaluation
} from '../types/ruleset.types.ts';
import { CONSOLE_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { FLUID_WADING_DEPTH } from '../constants/world_chunk.constants.ts';
import { resolveCrossingBehaviorProfile } from '../utils/crossing_profiles.ts';
import {
  getFluidByteAt,
  getMapZBounds,
  getTileDefAt,
  getTileIdAt,
  isInMapBounds,
  isMultiZMap
} from '../map/map_accessor.ts';
import { unpackFluidCell } from './physics/fluid_codec.ts';
import { resolveGravityForEntity } from './gravity.system.ts';
import { runActorMovementStep } from './lifecycle.system.ts';
import {
  evaluateFootprintOccupancy,
  type FootprintPlacementResult,
  getEntitySpatialProfile,
  resolveMovementFootprintPlacement
} from './movement_footprint.ts';
import type { VoxelOffset } from '../utils/footprint_geometry.ts';

export type { DisplacementContext, DisplacementMode, DisplacementResult, TilePassabilityTier, TileTraversalEvaluation };

/** Single entity destination entry inside a multi-entity displacement transaction. */
export interface DisplacementTransactionRequest {
  readonly entityId: EntityId;
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ?: number | undefined;
}

/** Policy and provenance metadata accepted by `displaceEntitiesTransaction`. */
export interface DisplacementTransactionContext {
  readonly mode?: DisplacementMode | undefined;
  readonly isForced: boolean;
  readonly provokesAoO?: boolean | undefined;
  readonly isTeleport?: boolean | undefined;
  readonly sourceTag?: string | undefined;
  readonly sourceEntityId?: EntityId | undefined;
  readonly ignoresDifficultTerrainForCharge?: boolean | undefined;
  readonly interaction?: InteractionChain | undefined;
}

/** Default tile registry movement cost baseline representing normal 1x terrain (`100`). */
const NORMAL_TILE_MOVEMENT_COST = 100;

/** Minimum multiplier applied to difficult terrain (`2`). */
const DIFFICULT_TERRAIN_MIN_MULTIPLIER = 2;

const IMMOVABLE_TAG_IDS: ReadonlySet<string> = new Set([CONSOLE_TRAIT_TAG.ImmovableBare, CONSOLE_TRAIT_TAG.Immovable]);

/**
 * Checks whether an entity is immovable via `EntityTemplate.immovable`, `TagsComponent`,
 * `TraitsComponent`, or `PropertyOverlayComponent.grantedTags` (`immovable` / `trait:immovable`).
 *
 * @param state Current readonly GameState.
 * @param entityId Target entity ID.
 * @returns True if the entity resists all forced displacement (`shove`, `Bull Rush`, `forced_push`, `forced_pull`).
 */
export function isEntityImmovable(state: Readonly<GameState>, entityId: EntityId): boolean {
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  if (templateComp && state.campaign.entities[templateComp.templateId]?.immovable === true) {
    return true;
  }
  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  if (tagsComp?.tags.some((t) => IMMOVABLE_TAG_IDS.has(t))) {
    return true;
  }
  const traitsComp = getComponent(state, entityId, ComponentType.Traits) as TraitsComponent | undefined;
  if (traitsComp?.traits.some((t) => IMMOVABLE_TAG_IDS.has(t))) {
    return true;
  }
  const overlay = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (overlay?.grantedTags?.some((t) => IMMOVABLE_TAG_IDS.has(t))) {
    return true;
  }
  return false;
}

function findActiveCrossingAtPosition(
  state: Readonly<GameState> | undefined,
  x: number | undefined,
  y: number | undefined,
  z = 0
): CrossingComponent | undefined {
  if (!state || x === undefined || y === undefined) return undefined;
  const candidates = getEntitiesAtPosition(state as GameState, x, y, z);
  if (candidates.length === 0) return undefined;
  for (const eid of candidates) {
    const crossing = getComponent(state, eid, ComponentType.Crossing) as CrossingComponent | undefined;
    if (crossing) return crossing;
  }
  return undefined;
}

/**
 * Constructs an updated `PositionComponent` preserving multi-tile footprint, facing, squeezing,
 * size-rank, sharing, and sub-tile scale metadata cleanly under `exactOptionalPropertyTypes`.
 */
export function buildUpdatedPositionComponent(
  anchorX: number,
  anchorY: number,
  width: number,
  height: number,
  facing: CardinalFacing | undefined,
  isSqueezing: boolean,
  profile: ActorSpatialProfile,
  existingFacing?: CardinalFacing,
  targetZ = 0,
  footprintCells?: ReadonlyArray<VoxelOffset> | undefined
): PositionComponent {
  const hasCustomFootprint = footprintCells !== undefined && footprintCells.length > 0;
  const effectiveFacing =
    hasCustomFootprint || profile.baseWidth !== profile.baseHeight ? (facing ?? existingFacing) : undefined;
  const isMultiTile = width > 1 || height > 1;
  return {
    type: ComponentType.Position,
    x: anchorX,
    y: anchorY,
    ...(targetZ !== 0 ? { z: targetZ } : {}),
    ...(isMultiTile || isSqueezing ? { footprintWidth: width, footprintHeight: height } : {}),
    ...(hasCustomFootprint ? { footprintCells } : {}),
    ...(effectiveFacing !== undefined ? { facing: effectiveFacing } : {}),
    ...(isSqueezing ? { isSqueezing: true } : {}),
    ...(profile.sizeRankIndex !== 0 ? { sizeRankIndex: profile.sizeRankIndex } : {}),
    ...(profile.canShareTile ? { canShareTile: true } : {}),
    ...(profile.subTileScale !== 1 ? { subTileScale: profile.subTileScale } : {})
  };
}

/**
 * Resolves an entity's active `MovementModes` from Tier 1 `PropertyOverlayComponent` overrides
 * or via `RulesetContract.getEntityMovementModes` without cartridge-specific imports or ID branches.
 *
 * @param state Current immutable GameState.
 * @param entityId The acting entity ID.
 * @returns Active MovementModes or `undefined`.
 */
export function getEntityMovementModes(state: GameState, entityId: EntityId): MovementModes | undefined {
  const overlay = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (overlay?.movementModesOverride) {
    return overlay.movementModesOverride;
  }
  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.getEntityMovementModes) {
    return activeRuleset.getEntityMovementModes(state, entityId);
  }
  return undefined;
}

const NATURAL_UNDERGROWTH_TILE_TAGS: ReadonlySet<string> = new Set([
  'natural_undergrowth',
  'undergrowth',
  'briars',
  'thorns',
  'brush',
  'thicket',
  'forest_underbrush'
]);
const MAGICAL_TERRAIN_BLOCK_TAGS: ReadonlySet<string> = new Set([
  'magical',
  'magically_manipulated',
  'magical_terrain'
]);
const SNOW_ICE_TILE_TAGS: ReadonlySet<string> = new Set(['snow_ice', 'snow', 'ice', 'deep_snow', 'glacier']);

function isDifficultTerrainIgnoredByModes(
  tileTags: ReadonlyArray<string>,
  ignoreTerrainTags: ReadonlyArray<string>
): boolean {
  for (const ignored of ignoreTerrainTags) {
    if (ignored === 'all') {
      return true;
    }
    if (ignored === 'natural_undergrowth') {
      const isMagical = tileTags.some((t) => MAGICAL_TERRAIN_BLOCK_TAGS.has(t));
      if (!isMagical && tileTags.some((t) => NATURAL_UNDERGROWTH_TILE_TAGS.has(t))) {
        return true;
      }
      continue;
    }
    if (ignored === 'snow_ice') {
      if (tileTags.some((t) => SNOW_ICE_TILE_TAGS.has(t))) {
        return true;
      }
      continue;
    }
    if (tileTags.includes(ignored)) {
      return true;
    }
  }
  return false;
}

/**
 * Classifies a tile into a 3-tier passability result (`unimpeded`, `difficult`, `hazardous`, `solid_obstacle`)
 * under an entity's active `MovementModes`. Declaratively evaluates `isSolidObstacle`, `hazardKind`,
 * `blocksCharge`, `walkable`, `traversableBy`, `movementCost`, legacy terrain tags (`pit`, `chasm`,
 * `water`, `liquid`, `burrowable`), and any live `CrossingComponent` spanning `(x, y)` in `state.spatialIndex`.
 *
 * @param tileDef TileDefinition of the evaluated tile.
 * @param movementModes Active MovementModes of the moving entity.
 * @param state Optional GameState used to inspect `state.spatialIndex` for placed world crossings.
 * @param x Optional grid X coordinate.
 * @param y Optional grid Y coordinate.
 * @returns Structured `TileTraversalEvaluation`.
 */
export function evaluateTileTraversal(
  tileDef: TileDefinition | undefined,
  movementModes?: MovementModes | undefined,
  state?: Readonly<GameState>,
  x?: number,
  y?: number,
  z = 0
): TileTraversalEvaluation {
  if (!tileDef) {
    return {
      passability: 'solid_obstacle',
      moveCostMultiplier: 1,
      triggersSolidCollision: true,
      blocksCharge: true
    };
  }

  const tags = tileDef.tags ?? [];
  const traversableBy = tileDef.traversableBy ?? [];
  const canFly = movementModes?.fly !== undefined && movementModes.fly > 0;
  const canSwim = movementModes?.swim !== undefined && movementModes.swim > 0;
  const canBurrow = movementModes?.burrow !== undefined && movementModes.burrow > 0;

  // Open-air voxel handling: flight passes unimpeded; solid roof directly below acts as walkable rooftop; otherwise chasm drop hazard
  if (tileDef.isOpenAir === true) {
    if (canFly) {
      return {
        passability: 'unimpeded',
        moveCostMultiplier: 1,
        triggersSolidCollision: false,
        blocksCharge: false
      };
    }
    if (
      tileDef.hasFloorSupport === true ||
      (state !== undefined &&
        x !== undefined &&
        y !== undefined &&
        isMultiZMap(state.map) &&
        z > getMapZBounds(state.map).minZ &&
        (() => {
          const below = getTileDefAt(state, x, y, z - 1);
          return below !== undefined && below.isOpenAir !== true && !below.walkable && below.hazardKind === undefined;
        })())
    ) {
      return {
        passability: 'unimpeded',
        moveCostMultiplier: 1,
        triggersSolidCollision: false,
        blocksCharge: false
      };
    }
  }

  if (tileDef.walkable) {
    const baseCost = tileDef.movementCost ?? NORMAL_TILE_MOVEMENT_COST;
    const isShallowWaterOrBog =
      tileDef.hazardKind === 'shallow_water' ||
      tileDef.hazardKind === 'bog' ||
      tags.includes('shallow_water') ||
      tags.includes('bog');
    const cellularFluid =
      state !== undefined && x !== undefined && y !== undefined
        ? unpackFluidCell(getFluidByteAt(state.map, x, y, z))
        : { kind: 'none' as const, depth: 0 };
    const isCellularWading = !canFly && !canSwim && cellularFluid.depth >= FLUID_WADING_DEPTH;
    const isDifficultRaw =
      !canFly &&
      (baseCost > NORMAL_TILE_MOVEMENT_COST ||
        tileDef.blocksCharge === true ||
        tags.includes('difficult') ||
        isShallowWaterOrBog ||
        isCellularWading);
    const ignoreTerrainTags = movementModes?.ignoreDifficultTerrainTags;
    const terrainIgnored =
      isDifficultRaw &&
      ignoreTerrainTags !== undefined &&
      ignoreTerrainTags.length > 0 &&
      isDifficultTerrainIgnoredByModes(tags, ignoreTerrainTags);
    const isDifficult = isDifficultRaw && !terrainIgnored;
    const multiplier = isDifficult
      ? Math.max(DIFFICULT_TERRAIN_MIN_MULTIPLIER, Math.round(baseCost / NORMAL_TILE_MOVEMENT_COST))
      : 1;
    const passability: TilePassabilityTier = isDifficult ? 'difficult' : 'unimpeded';
    return {
      passability,
      moveCostMultiplier: multiplier,
      triggersSolidCollision: false,
      blocksCharge: terrainIgnored ? false : (tileDef.blocksCharge ?? isDifficult),
      ...(tileDef.hazardKind !== undefined ? { hazardKind: tileDef.hazardKind } : {})
    };
  }

  // World-owned crossing entity (`bridge`, `rope_line`, `ladder_span`, `frozen_surface`) overrides underlying hazards
  const activeCrossing = findActiveCrossingAtPosition(state, x, y, z);
  if (activeCrossing && tileDef.isSolidObstacle !== true) {
    const crossingProfile = resolveCrossingBehaviorProfile(activeCrossing.crossingKind);
    const crossingCostMultiplier =
      activeCrossing.traversalCost !== undefined &&
      Number.isFinite(activeCrossing.traversalCost) &&
      activeCrossing.traversalCost > 0
        ? activeCrossing.traversalCost > 10
          ? activeCrossing.traversalCost / NORMAL_TILE_MOVEMENT_COST
          : activeCrossing.traversalCost
        : crossingProfile.defaultTraversalCost;
    if (!crossingProfile.blocksCharge && crossingCostMultiplier <= 1) {
      return {
        passability: 'unimpeded',
        moveCostMultiplier: 1,
        triggersSolidCollision: false,
        blocksCharge: false
      };
    }
    return {
      passability: crossingCostMultiplier > 1 ? 'difficult' : 'unimpeded',
      moveCostMultiplier: Math.max(1, crossingCostMultiplier),
      triggersSolidCollision: false,
      blocksCharge: crossingCostMultiplier > 1 || crossingProfile.blocksCharge
    };
  }

  if (tileDef.isOpenAir === true) {
    return {
      passability: 'hazardous',
      moveCostMultiplier: 1,
      triggersSolidCollision: false,
      blocksCharge: true,
      hazardKind: tileDef.hazardKind ?? 'chasm'
    };
  }

  const isChasmOrPit =
    tileDef.hazardKind === 'pit' || tileDef.hazardKind === 'chasm' || tags.includes('pit') || tags.includes('chasm');
  const isWater =
    tileDef.hazardKind === 'water' ||
    tileDef.hazardKind === 'deep_water' ||
    tags.includes('water') ||
    tags.includes('liquid');
  const isBurrowable = tags.includes('burrowable') || traversableBy.includes('burrow');

  if ((isChasmOrPit || traversableBy.includes('fly')) && canFly) {
    return {
      passability: 'unimpeded',
      moveCostMultiplier: 1,
      triggersSolidCollision: false,
      blocksCharge: tileDef.blocksCharge ?? false,
      ...(tileDef.hazardKind !== undefined ? { hazardKind: tileDef.hazardKind } : {})
    };
  }

  if ((isWater || traversableBy.includes('swim')) && canSwim) {
    return {
      passability: 'unimpeded',
      moveCostMultiplier: 1,
      triggersSolidCollision: false,
      blocksCharge: tileDef.blocksCharge ?? false,
      ...(tileDef.hazardKind !== undefined ? { hazardKind: tileDef.hazardKind } : {})
    };
  }

  if (isBurrowable && canBurrow) {
    return {
      passability: 'unimpeded',
      moveCostMultiplier: 1,
      triggersSolidCollision: false,
      blocksCharge: tileDef.blocksCharge ?? false
    };
  }

  if (tileDef.isSolidObstacle === true) {
    return {
      passability: 'solid_obstacle',
      moveCostMultiplier: 1,
      triggersSolidCollision: true,
      blocksCharge: true,
      ...(tileDef.hazardKind !== undefined ? { hazardKind: tileDef.hazardKind } : {})
    };
  }

  const inferredHazardKind =
    tileDef.hazardKind ?? (isChasmOrPit ? (tags.includes('pit') ? 'pit' : 'chasm') : isWater ? 'water' : undefined);
  if (inferredHazardKind !== undefined && !tags.includes('wall') && !tags.includes('solid')) {
    return {
      passability: 'hazardous',
      moveCostMultiplier: 1,
      triggersSolidCollision: false,
      blocksCharge: true,
      hazardKind: inferredHazardKind
    };
  }

  return {
    passability: 'solid_obstacle',
    moveCostMultiplier: 1,
    triggersSolidCollision: true,
    blocksCharge: true
  };
}

function canModeTraverseEvaluation(
  evalRes: TileTraversalEvaluation,
  context: DisplacementContext,
  tileDef: TileDefinition | undefined
): boolean {
  switch (evalRes.passability) {
    case 'unimpeded':
      return true;
    case 'difficult':
      if (context.mode === 'charge_step') {
        return context.ignoresDifficultTerrainForCharge === true && tileDef?.blocksCharge !== true;
      }
      return true;
    case 'hazardous':
      return context.mode === 'forced_push' || context.mode === 'forced_pull';
    case 'solid_obstacle':
      return false;
  }
}

function evaluateFootprintMaxTier(
  state: GameState,
  entityId: EntityId,
  anchorX: number,
  anchorY: number,
  width: number,
  height: number,
  movementModes: MovementModes | undefined,
  context: DisplacementContext,
  targetZ = 0,
  footprintCells?: ReadonlyArray<VoxelOffset> | undefined
): {
  readonly allowed: boolean;
  readonly enteredHazard: boolean;
  readonly stopReason: DisplacementResult['stopReason'];
  readonly collidedTileId: string | undefined;
} {
  let enteredHazard = false;
  let blockedReason: DisplacementResult['stopReason'] | undefined;
  let collidedTileId: string | undefined;
  const ruleset = getActiveRuleset(state);

  const sampleCells: Array<{ readonly tx: number; readonly ty: number; readonly tz: number }> = [];
  if (footprintCells !== undefined && footprintCells.length > 0) {
    for (const c of footprintCells) {
      sampleCells.push({ tx: anchorX + c.dx, ty: anchorY + c.dy, tz: targetZ + (c.dz ?? 0) });
    }
  } else {
    for (let oy = 0; oy < height; oy++) {
      for (let ox = 0; ox < width; ox++) {
        sampleCells.push({ tx: anchorX + ox, ty: anchorY + oy, tz: targetZ });
      }
    }
  }

  for (const { tx, ty, tz } of sampleCells) {
    if (!isInMapBounds(state.map, tx, ty, tz)) {
      return { allowed: false, enteredHazard: false, stopReason: 'out_of_bounds', collidedTileId: undefined };
    }
    const tileId = getTileIdAt(state.map, tx, ty, tz);
    const tileDef = tileId ? state.campaign.tiles[tileId] : undefined;
    const evalRes = evaluateTileTraversal(tileDef, movementModes, state, tx, ty, tz);
    if (evalRes.passability === 'hazardous') {
      enteredHazard = true;
    }
    if (!canModeTraverseEvaluation(evalRes, context, tileDef)) {
      if (evalRes.passability === 'solid_obstacle') {
        if (
          tileDef !== undefined &&
          ruleset.canActorPassSolidObstacle?.(state, entityId, tileDef, tx, ty, tz) === true
        ) {
          continue;
        }
        return {
          allowed: false,
          enteredHazard: false,
          stopReason: 'solid_obstacle',
          collidedTileId: tileId
        };
      }
      if (evalRes.passability === 'difficult') {
        blockedReason = blockedReason ?? 'difficult_terrain_blocked';
        collidedTileId = collidedTileId ?? tileId;
      } else {
        blockedReason = blockedReason ?? 'hazard_halted';
        collidedTileId = collidedTileId ?? tileId;
      }
    }
  }

  if (blockedReason !== undefined) {
    return { allowed: false, enteredHazard, stopReason: blockedReason, collidedTileId };
  }

  return { allowed: true, enteredHazard, stopReason: 'completed', collidedTileId: undefined };
}

function buildTileEnteredEvents(
  state: GameState,
  entityId: EntityId,
  x: number,
  y: number,
  z = 0
): ReadonlyArray<GameEvent> {
  if (!isInMapBounds(state.map, x, y, z)) return [];
  const tileId = getTileIdAt(state.map, x, y, z);
  if (!tileId) return [];
  const tileTags = state.campaign.tiles[tileId]?.tags ?? [tileId];
  return tileTags.map((tag) => ({
    type: GameEventType.TileEntered as const,
    entityId,
    x,
    y,
    tileTag: tag
  }));
}

/**
 * Executes a single atomic spatial displacement step to `(targetX, targetY, targetZ)`:
 * 1. Validates tile passability policy against `context.mode`.
 * 2. Resolves multi-tile footprint placement, hard-corner diagonals, squeezing, and occupancy.
 * 3. Commits updated `PositionComponent` atomically, flags `fovNeedsUpdate` for player,
 *    invokes `runActorMovementStep(..., context)`, and emits `TileEntered` events.
 *
 * @param params Structured displacement request parameters.
 * @returns `DisplacementResult` detailing final position, stop reason, and emitted events.
 */
export function displaceEntityStep(params: {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ?: number | undefined;
  readonly context: DisplacementContext;
  readonly precomputedPlacement?: FootprintPlacementResult | undefined;
  readonly skipOccupancyCheck?: boolean | undefined;
}): DisplacementResult {
  const { state, entityId, targetX, targetY, context, precomputedPlacement, skipOccupancyCheck } = params;
  const fromPos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  const resolvedZ = params.targetZ ?? fromPos?.z ?? 0;
  if (!fromPos) {
    return {
      state,
      moved: false,
      anchorMoved: false,
      stepsMoved: 0,
      finalPos: { x: targetX, y: targetY },
      stopReason: 'out_of_bounds',
      events: []
    };
  }

  if (context.isForced && isEntityImmovable(state, entityId)) {
    return {
      state,
      moved: false,
      anchorMoved: false,
      stepsMoved: 0,
      finalPos: { x: fromPos.x, y: fromPos.y },
      stopReason: 'solid_obstacle',
      events: []
    };
  }

  if (!isInMapBounds(state.map, targetX, targetY, resolvedZ)) {
    return {
      state,
      moved: false,
      anchorMoved: false,
      stepsMoved: 0,
      finalPos: { x: fromPos.x, y: fromPos.y },
      stopReason: 'out_of_bounds',
      events: []
    };
  }

  const movementModes = getEntityMovementModes(state, entityId);
  const dx = targetX - fromPos.x;
  const dy = targetY - fromPos.y;
  const isAdjacentStep = Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && (dx !== 0 || dy !== 0);

  let anchorX = targetX;
  let anchorY = targetY;
  let width = Math.max(1, fromPos.footprintWidth ?? 1);
  let height = Math.max(1, fromPos.footprintHeight ?? 1);
  let facing = fromPos.facing;
  let isSqueezing = fromPos.isSqueezing === true;
  let profile = getEntitySpatialProfile(state, entityId, fromPos.facing);
  let activeFootprintCells: ReadonlyArray<VoxelOffset> | undefined = fromPos.footprintCells;
  let enteredHazard = false;

  const activeRuleset = getActiveRuleset(state);
  if (precomputedPlacement === undefined && (context.mode === 'teleport' || !isAdjacentStep)) {
    width = profile.baseWidth;
    height = profile.baseHeight;
    isSqueezing = false;
    const tierCheck = evaluateFootprintMaxTier(
      state,
      entityId,
      anchorX,
      anchorY,
      width,
      height,
      movementModes,
      context,
      resolvedZ,
      activeFootprintCells
    );
    if (!tierCheck.allowed) {
      return {
        state,
        moved: false,
        anchorMoved: false,
        stepsMoved: 0,
        finalPos: { x: fromPos.x, y: fromPos.y },
        stopReason: tierCheck.stopReason,
        ...(tierCheck.collidedTileId !== undefined ? { collidedTileId: tierCheck.collidedTileId } : {}),
        events: []
      };
    }
    enteredHazard = tierCheck.enteredHazard;
  } else {
    const placement =
      precomputedPlacement ??
      resolveMovementFootprintPlacement({
        state,
        entityId,
        fromPos,
        dx,
        dy,
        targetZ: resolvedZ,
        canTraverse: (tileDef, tx, ty) =>
          canModeTraverseEvaluation(
            evaluateTileTraversal(tileDef, movementModes, state, tx, ty, resolvedZ),
            context,
            tileDef
          ) ||
          (tileDef !== undefined &&
            activeRuleset.canActorPassSolidObstacle?.(state, entityId, tileDef, tx, ty, resolvedZ) === true)
      });

    if (!placement.valid) {
      const tierCheck = evaluateFootprintMaxTier(
        state,
        entityId,
        targetX,
        targetY,
        profile.baseWidth,
        profile.baseHeight,
        movementModes,
        context,
        resolvedZ,
        placement.footprintCells ?? activeFootprintCells
      );
      const stopReason: DisplacementResult['stopReason'] =
        tierCheck.stopReason === 'completed' ? 'solid_obstacle' : tierCheck.stopReason;
      return {
        state,
        moved: false,
        anchorMoved: false,
        stepsMoved: 0,
        finalPos: { x: fromPos.x, y: fromPos.y },
        stopReason,
        ...(tierCheck.collidedTileId !== undefined ? { collidedTileId: tierCheck.collidedTileId } : {}),
        events: []
      };
    }

    anchorX = placement.anchorX;
    anchorY = placement.anchorY;
    width = placement.width;
    height = placement.height;
    facing = placement.facing;
    isSqueezing = placement.isSqueezing;
    profile = placement.profile ?? profile;
    activeFootprintCells = placement.footprintCells ?? activeFootprintCells;

    const postTierCheck = evaluateFootprintMaxTier(
      state,
      entityId,
      anchorX,
      anchorY,
      width,
      height,
      movementModes,
      context,
      resolvedZ,
      activeFootprintCells
    );
    if (!postTierCheck.allowed) {
      return {
        state,
        moved: false,
        anchorMoved: false,
        stepsMoved: 0,
        finalPos: { x: fromPos.x, y: fromPos.y },
        stopReason: postTierCheck.stopReason,
        ...(postTierCheck.collidedTileId !== undefined ? { collidedTileId: postTierCheck.collidedTileId } : {}),
        events: []
      };
    }
    enteredHazard = postTierCheck.enteredHazard;
  }

  if (skipOccupancyCheck !== true) {
    const occupancy = evaluateFootprintOccupancy({
      state,
      moverId: entityId,
      moverPos: fromPos,
      targetX: anchorX,
      targetY: anchorY,
      targetW: width,
      targetH: height,
      targetZ: resolvedZ,
      ...(activeFootprintCells !== undefined ? { targetFootprintCells: activeFootprintCells } : {})
    });
    if (occupancy.blocked) {
      const blockerId = occupancy.meleeTargetId ?? occupancy.solidBlockerId ?? occupancy.swapCandidateId;
      return {
        state,
        moved: false,
        anchorMoved: false,
        stepsMoved: 0,
        finalPos: { x: fromPos.x, y: fromPos.y },
        stopReason: 'entity_blocker',
        ...(blockerId !== undefined ? { collidedEntityId: blockerId } : {}),
        events: []
      };
    }
  }

  const nextPos = buildUpdatedPositionComponent(
    anchorX,
    anchorY,
    width,
    height,
    facing,
    isSqueezing,
    profile,
    fromPos.facing,
    resolvedZ,
    activeFootprintCells
  );

  const prevWidth = Math.max(1, fromPos.footprintWidth ?? 1);
  const prevHeight = Math.max(1, fromPos.footprintHeight ?? 1);
  const prevSqueezing = fromPos.isSqueezing === true;
  const anchorMoved = anchorX !== fromPos.x || anchorY !== fromPos.y || resolvedZ !== (fromPos.z ?? 0);
  const placementCommitted =
    anchorMoved ||
    width !== prevWidth ||
    height !== prevHeight ||
    nextPos.facing !== fromPos.facing ||
    isSqueezing !== prevSqueezing;

  let nextState = addComponent(state, entityId, nextPos);
  if (isPlayerEntity(nextState, entityId)) {
    nextState = { ...nextState, fovNeedsUpdate: true };
  }
  nextState = runActorMovementStep(
    nextState,
    entityId,
    { x: fromPos.x, y: fromPos.y },
    { x: anchorX, y: anchorY },
    context
  );
  const tileEvents = buildTileEnteredEvents(nextState, entityId, anchorX, anchorY, resolvedZ);
  const rawEvents: ReadonlyArray<GameEvent> = anchorMoved
    ? [{ type: GameEventType.EntityMoved as const, entityId, x: anchorX, y: anchorY }, ...tileEvents]
    : tileEvents;
  const events = rawEvents.map((evt) =>
    context.interaction !== undefined ? { ...evt, interaction: context.interaction } : evt
  );

  if (placementCommitted && isMultiZMap(nextState.map)) {
    const gravRes = resolveGravityForEntity(nextState, entityId);
    nextState = gravRes.state;
    if (gravRes.fellLevels > 0) {
      enteredHazard = true;
    }
  }

  return {
    state: nextState,
    moved: placementCommitted,
    anchorMoved,
    stepsMoved: placementCommitted ? 1 : 0,
    finalPos: { x: anchorX, y: anchorY },
    stopReason: enteredHazard ? 'hazard_halted' : 'completed',
    events
  };
}

/**
 * Displaces an entity step-by-step along a sequence of unit grid deltas or a constant direction vector,
 * halting cleanly on solid obstacles (`solid_obstacle`), entity collisions (`entity_blocker`),
 * hazards (`hazard_halted`, stopping inside the hazard when forced), or difficult terrain (`difficult_terrain_blocked`).
 *
 * @param params Multi-step displacement parameters (`stepDeltas` or `dx, dy, maxSteps`).
 * @returns Aggregate `DisplacementResult` after all executed steps.
 */
export function displaceEntityAlongVector(params: {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly maxSteps: number;
  readonly dx?: number | undefined;
  readonly dy?: number | undefined;
  readonly stepDeltas?: ReadonlyArray<{ readonly dx: number; readonly dy: number }> | undefined;
  readonly context: DisplacementContext;
}): DisplacementResult {
  const { entityId, maxSteps, context, stepDeltas } = params;
  const dirX = Math.sign(params.dx ?? 0);
  const dirY = Math.sign(params.dy ?? 0);

  let runningState = params.state;
  const allEvents: GameEvent[] = [];
  let stepsMoved = 0;

  const initialPos = getComponent(runningState, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!initialPos) {
    return {
      state: runningState,
      moved: false,
      stepsMoved: 0,
      finalPos: { x: 0, y: 0 },
      stopReason: 'out_of_bounds',
      events: []
    };
  }

  let currentX = initialPos.x;
  let currentY = initialPos.y;
  let stopReason: DisplacementResult['stopReason'] = 'completed';
  let collidedTileId: string | undefined;
  let collidedEntityId: EntityId | undefined;

  const totalIterations = stepDeltas ? stepDeltas.length : Math.max(0, maxSteps);
  for (let i = 0; i < totalIterations; i++) {
    const step = stepDeltas ? stepDeltas[i]! : { dx: dirX, dy: dirY };
    if (step.dx === 0 && step.dy === 0) break;

    const livePos = getComponent(runningState, entityId, ComponentType.Position) as PositionComponent | undefined;
    if (!livePos) break;

    const stepRes = displaceEntityStep({
      state: runningState,
      entityId,
      targetX: livePos.x + step.dx,
      targetY: livePos.y + step.dy,
      context
    });

    runningState = stepRes.state;
    if (stepRes.events.length > 0) {
      allEvents.push(...stepRes.events);
    }

    if (!stepRes.moved) {
      stopReason = stepRes.stopReason;
      collidedTileId = stepRes.collidedTileId;
      collidedEntityId = stepRes.collidedEntityId;
      break;
    }

    stepsMoved += 1;
    currentX = stepRes.finalPos.x;
    currentY = stepRes.finalPos.y;

    if (stepRes.stopReason === 'hazard_halted') {
      stopReason = 'hazard_halted';
      break;
    }
  }

  return {
    state: runningState,
    moved: stepsMoved > 0,
    anchorMoved: currentX !== initialPos.x || currentY !== initialPos.y,
    stepsMoved,
    finalPos: { x: currentX, y: currentY },
    stopReason,
    ...(collidedTileId !== undefined ? { collidedTileId } : {}),
    ...(collidedEntityId !== undefined ? { collidedEntityId } : {}),
    events: allEvents
  };
}

/**
 * Executes a multi-entity spatial displacement transaction (such as swaps or coordinated teleports)
 * atomically with all-or-nothing rollback. Participating entities temporarily vacate their squares
 * during transaction staging so mutual swaps never self-block, while any external wall, bounds,
 * immovability, or non-participating entity obstacle rolls back all entities and `spatialIndex` state.
 *
 * @param params Transaction requests and shared displacement context.
 * @returns Aggregate `DisplacementResult` containing either committed state or untouched rollback state.
 */
export function displaceEntitiesTransaction(params: {
  readonly state: GameState;
  readonly requests: ReadonlyArray<DisplacementTransactionRequest>;
  readonly context: DisplacementTransactionContext;
}): DisplacementResult {
  const { state, requests, context } = params;
  if (requests.length === 0) {
    return {
      state,
      moved: false,
      anchorMoved: false,
      stepsMoved: 0,
      finalPos: { x: 0, y: 0 },
      stopReason: 'completed',
      events: []
    };
  }

  const origPositions: Array<{ readonly req: DisplacementTransactionRequest; readonly pos: PositionComponent }> = [];
  for (const req of requests) {
    const pos = getComponent(state, req.entityId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) {
      return {
        state,
        moved: false,
        anchorMoved: false,
        stepsMoved: 0,
        finalPos: { x: req.targetX, y: req.targetY },
        stopReason: 'out_of_bounds',
        events: []
      };
    }
    origPositions.push({ req, pos });
  }

  const resolvedContext: DisplacementContext = {
    mode: context.mode ?? (context.isTeleport === true ? 'teleport' : 'swap'),
    isForced: context.isForced,
    provokesAoO: context.provokesAoO ?? false,
    ...(context.sourceEntityId !== undefined ? { sourceEntityId: context.sourceEntityId } : {}),
    ...(context.ignoresDifficultTerrainForCharge !== undefined
      ? { ignoresDifficultTerrainForCharge: context.ignoresDifficultTerrainForCharge }
      : {}),
    ...(context.interaction !== undefined ? { interaction: context.interaction } : {})
  };

  // Clear participating entities from a working spatialIndex copy so valid swaps never block each other.
  const workingIndex = cloneSpatialIndex(state.spatialIndex);
  const copiedKeys = new Set<string>();
  for (const { req, pos } of origPositions) {
    patchSpatialIndexInPlace(workingIndex, copiedKeys, req.entityId, pos, undefined);
  }

  let workingState: GameState = { ...state, spatialIndex: workingIndex };
  const allEvents: GameEvent[] = [];
  let stepsMoved = 0;
  let anyHazard = false;
  let lastFinalPos: { readonly x: number; readonly y: number } = {
    x: origPositions[0]!.pos.x,
    y: origPositions[0]!.pos.y
  };

  for (const { req, pos } of origPositions) {
    const stepRes = displaceEntityStep({
      state: workingState,
      entityId: req.entityId,
      targetX: req.targetX,
      targetY: req.targetY,
      ...(req.targetZ !== undefined ? { targetZ: req.targetZ } : {}),
      context: resolvedContext
    });

    const isSuccess = stepRes.stopReason === 'completed' || (stepRes.moved && stepRes.stopReason === 'hazard_halted');
    if (!isSuccess) {
      return {
        state,
        moved: false,
        anchorMoved: false,
        stepsMoved: 0,
        finalPos: { x: pos.x, y: pos.y },
        stopReason: stepRes.stopReason,
        ...(stepRes.collidedTileId !== undefined ? { collidedTileId: stepRes.collidedTileId } : {}),
        ...(stepRes.collidedEntityId !== undefined ? { collidedEntityId: stepRes.collidedEntityId } : {}),
        events: []
      };
    }

    workingState = stepRes.state;
    // If an entity's footprint did not change, ensure it stays indexed after our upfront staging removal.
    const committedPos = getComponent(workingState, req.entityId, ComponentType.Position) as
      PositionComponent | undefined;
    if (
      committedPos &&
      !getEntitiesAtPosition(workingState, committedPos.x, committedPos.y, committedPos.z ?? 0).includes(req.entityId)
    ) {
      const reindexed = cloneSpatialIndex(workingState.spatialIndex);
      patchSpatialIndexInPlace(reindexed, new Set<string>(), req.entityId, undefined, committedPos);
      workingState = { ...workingState, spatialIndex: reindexed };
    }

    if (stepRes.stopReason === 'hazard_halted') {
      anyHazard = true;
    }
    stepsMoved += stepRes.stepsMoved;
    lastFinalPos = stepRes.finalPos;
    if (stepRes.events.length > 0) {
      allEvents.push(...stepRes.events);
    }
  }

  return {
    state: workingState,
    moved: stepsMoved > 0,
    anchorMoved: stepsMoved > 0,
    stepsMoved,
    finalPos: lastFinalPos,
    stopReason: anyHazard ? 'hazard_halted' : 'completed',
    events: allEvents
  };
}
