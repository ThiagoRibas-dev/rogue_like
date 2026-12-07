/**
 * @file Tier 1 Core Console SPOC projecting terrain surface-layer and vessel-context
 * semantic tags (`surface:*`, `surface:<material>:min_<n>in`, `context:aboard_vessel`, `vessel_type:*`).
 */

import {
  CONSOLE_ENVIRONMENT_TAG_PREFIX,
  CONSOLE_VESSEL_TAG,
  SURFACE_DEPTH_THRESHOLDS_INCHES
} from '../constants/protocol_keys.constants.ts';
import { getComponent } from '../core/ecs/ecs_core.ts';
import { getTileDefAt } from '../map/map_accessor.ts';
import type { SurfaceLayerConfig, VesselContextConfig } from '../types/campaign/world.ts';
import { ComponentType, type PositionComponent, type TagsComponent } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';

/**
 * Resolves the active `SurfaceLayerConfig` beneath `entityId` when standing on the ground plane (`z <= 0`).
 *
 * @param state Current immutable or readonly `GameState`.
 * @param entityId Subject actor entity ID.
 * @returns Tile `SurfaceLayerConfig`, or `undefined` when airborne (`z > 0`) or lacking surface metadata.
 */
export function resolveActorSurfaceLayerContext(
  state: Readonly<GameState>,
  entityId: EntityId
): SurfaceLayerConfig | undefined {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return undefined;
  const z = pos.z ?? 0;
  if (z > 0) return undefined;
  return getTileDefAt(state, pos.x, pos.y, z)?.surfaceLayer;
}

/**
 * Resolves the `VesselContextConfig` for `areaIdOverride ?? state.currentAreaId`.
 *
 * @param state Current readonly `GameState`.
 * @param areaIdOverride Optional area ID overriding `state.currentAreaId`.
 * @returns Configured `VesselContextConfig` or `undefined`.
 */
export function resolveAreaVesselContext(
  state: Readonly<GameState>,
  areaIdOverride?: string
): VesselContextConfig | undefined {
  const area = state.campaign.areas[areaIdOverride ?? state.currentAreaId];
  return area?.vesselContext;
}

/**
 * Projects deterministic semantic tags from a tile `SurfaceLayerConfig`.
 * Emits `surface:<material>`, `surface_depth_in:<floorDepth>`, and threshold tags
 * (`surface_depth_at_least:<n>in`, `surface:<material>:min_<n>in`) for authored minimum depths.
 *
 * @param surfaceLayer Optional surface-layer metadata from a `TileDefinition`.
 * @returns Deduplicated array of surface-layer semantic tags.
 */
export function projectSurfaceLayerTags(surfaceLayer: SurfaceLayerConfig | undefined): ReadonlyArray<string> {
  if (!surfaceLayer) return [];
  const material = surfaceLayer.material.trim().toLowerCase();
  if (material.length === 0) return [];

  const depthInches = Math.max(0, surfaceLayer.depthInches);
  const wholeInches = Math.floor(depthInches);
  const tags = new Set<string>();
  tags.add(`${CONSOLE_ENVIRONMENT_TAG_PREFIX.Surface}${material}`);
  tags.add(`${CONSOLE_ENVIRONMENT_TAG_PREFIX.SurfaceDepthIn}${wholeInches}`);

  for (const threshold of SURFACE_DEPTH_THRESHOLDS_INCHES) {
    if (depthInches >= threshold) {
      tags.add(`${CONSOLE_ENVIRONMENT_TAG_PREFIX.SurfaceDepthAtLeast}${threshold}in`);
      tags.add(`${CONSOLE_ENVIRONMENT_TAG_PREFIX.Surface}${material}:min_${threshold}in`);
    }
  }

  return Array.from(tags);
}

/**
 * Projects deterministic semantic tags from an area `VesselContextConfig`.
 * Emits `context:aboard_vessel` plus optional `vessel_type:<type>` and `vessel:<id>` when `aboardVessel` is true.
 *
 * @param vesselContext Optional vessel location metadata from an `AreaDefinition`.
 * @returns Deduplicated array of vessel-context semantic tags.
 */
export function projectVesselContextTags(vesselContext: VesselContextConfig | undefined): ReadonlyArray<string> {
  if (!vesselContext || vesselContext.aboardVessel !== true) return [];

  const tags = new Set<string>([CONSOLE_VESSEL_TAG.AboardVessel]);
  const vesselType = vesselContext.vesselType?.trim().toLowerCase();
  if (vesselType && vesselType.length > 0) {
    tags.add(`${CONSOLE_ENVIRONMENT_TAG_PREFIX.VesselType}${vesselType}`);
  }
  const vesselId = vesselContext.vesselId?.trim().toLowerCase();
  if (vesselId && vesselId.length > 0) {
    tags.add(`${CONSOLE_ENVIRONMENT_TAG_PREFIX.VesselId}${vesselId}`);
  }

  return Array.from(tags);
}

/**
 * Projects all Tier 1 terrain surface-layer and vessel-context semantic tags for an entity at its current position.
 *
 * @param state Current readonly `GameState`.
 * @param entityId Subject actor entity ID.
 * @returns Deduplicated array of environment context tags.
 */
export function projectActorEnvironmentContextTags(
  state: Readonly<GameState>,
  entityId: EntityId
): ReadonlyArray<string> {
  const surfaceTags = projectSurfaceLayerTags(resolveActorSurfaceLayerContext(state, entityId));
  const vesselTags = projectVesselContextTags(resolveAreaVesselContext(state));
  if (surfaceTags.length === 0) return vesselTags;
  if (vesselTags.length === 0) return surfaceTags;
  return Array.from(new Set([...surfaceTags, ...vesselTags]));
}

/**
 * Collects Tier 1 Console semantic tags (`TagsComponent` + terrain surface layers + vessel context) for an actor.
 *
 * @param state Current readonly `GameState`.
 * @param entityId Subject actor entity ID.
 * @returns Deduplicated array of Console semantic tags.
 */
export function collectConsoleActorSemanticTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  const baseTags = tagsComp?.tags ?? [];
  const envTags = projectActorEnvironmentContextTags(state, entityId);
  if (envTags.length === 0) return [...baseTags];
  if (baseTags.length === 0) return envTags;
  return Array.from(new Set([...baseTags, ...envTags]));
}
