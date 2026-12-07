import {
  DEFAULT_FALL_DAMAGE_PER_Z,
  DEFAULT_FEET_PER_Z_LEVEL,
  MAX_FALL_DISTANCE_Z
} from '../constants/world_chunk.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getMapZBounds, getTileDefAt, isInMapBounds, isMultiZMap } from '../map/map_accessor.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type MovementModes,
  type PositionComponent,
  type PropertyOverlayComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { queryCrossingAtPosition } from './crossing.system.ts';
import { queryActiveFieldsAtPosition } from './field.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';

/** Resolved effective gravity multiplier and its authoritative provenance layer (`M219`). */
export interface GravityResolution {
  readonly multiplier: number;
  readonly source: 'field' | 'tile' | 'area' | 'default';
}

/**
 * Resolves the effective gravity multiplier at `(x, y, z)`:
 * 1. Overlapping active `FieldComponent.gravityMultiplier` (or its `FieldDefinition.gravityMultiplier`)
 * 2. Underlying `TileDefinition.gravityMultiplier`
 * 3. Current `AreaDefinition.gravityMultiplier`
 * 4. Default standard gravity (`1.0`).
 */
export function resolveGravityAtCoord(state: Readonly<GameState>, x: number, y: number, z = 0): GravityResolution {
  const fields = queryActiveFieldsAtPosition(state as GameState, x, y, z);
  for (const { field } of fields) {
    if (field.gravityMultiplier !== undefined) {
      return { multiplier: Math.max(0, field.gravityMultiplier), source: 'field' };
    }
    const fieldDef = state.campaign.fields[field.fieldType];
    if (fieldDef?.gravityMultiplier !== undefined) {
      return { multiplier: Math.max(0, fieldDef.gravityMultiplier), source: 'field' };
    }
  }

  const tileDef = getTileDefAt(state, x, y, z);
  if (tileDef?.gravityMultiplier !== undefined) {
    return { multiplier: Math.max(0, tileDef.gravityMultiplier), source: 'tile' };
  }

  const areaDef = state.campaign.areas[state.currentAreaId];
  if (areaDef?.gravityMultiplier !== undefined) {
    return { multiplier: Math.max(0, areaDef.gravityMultiplier), source: 'area' };
  }

  return { multiplier: 1, source: 'default' };
}

function resolveGravityMovementModes(state: Readonly<GameState>, entityId: EntityId): MovementModes | undefined {
  const overlay = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (overlay?.movementModesOverride) {
    return overlay.movementModesOverride;
  }
  return getActiveRuleset(state as GameState).getEntityMovementModes?.(state as GameState, entityId);
}

/**
 * Evaluates whether an entity has physical, magical, or zero-G support preventing gravity from pulling it down from `(x, y, z)`.
 *
 * Returns `true` on single-Z maps, at the minimum Z stratum, in zero-G zones (`multiplier <= 0`), when flying,
 * when standing on floor/stairs/ladder/ramp or a `CrossingComponent`, or when hovering directly above an opaque solid ceiling block.
 */
export function isEntitySupportedAt(
  state: Readonly<GameState>,
  entityId: EntityId,
  x: number,
  y: number,
  z: number
): boolean {
  if (!isMultiZMap(state.map)) return true;
  const { minZ } = getMapZBounds(state.map);
  if (z <= minZ) return true;

  const gravity = resolveGravityAtCoord(state, x, y, z);
  if (gravity.multiplier <= 0) {
    return true;
  }

  const modes = resolveGravityMovementModes(state, entityId);
  if (modes?.fly !== undefined && modes.fly > 0) {
    return true;
  }

  if (queryCrossingAtPosition(state, x, y, z) !== undefined) {
    return true;
  }

  const tileDef = getTileDefAt(state, x, y, z);
  if (tileDef) {
    if (tileDef.hasFloorSupport === true) return true;
    if (
      tileDef.verticalLink === 'stairs_up' ||
      tileDef.verticalLink === 'stairs_down' ||
      tileDef.verticalLink === 'stairs_both' ||
      tileDef.verticalLink === 'ladder' ||
      tileDef.verticalLink === 'ramp'
    ) {
      return true;
    }
    if (tileDef.isClimbable === true) {
      return true;
    }
    if (
      tileDef.isOpenAir !== true &&
      tileDef.walkable === true &&
      tileDef.hazardKind !== 'pit' &&
      tileDef.hazardKind !== 'chasm'
    ) {
      return true;
    }
  }

  // If the current cell is open air, check whether the cell immediately below is an opaque solid ceiling block
  if (tileDef?.isOpenAir === true && isInMapBounds(state.map, x, y, z - 1)) {
    const belowDef = getTileDefAt(state, x, y, z - 1);
    if (belowDef && belowDef.isOpenAir !== true && !belowDef.walkable && belowDef.hazardKind === undefined) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves vertical gravity drop for an entity if its current `(x, y, z)` cell lacks support.
 * Honors per-zone gravity (`multiplier <= 0` hovers cleanly; `< 1` reduces fall damage; `> 1` amplifies fall damage),
 * drops step-by-step down through unsupported air/pit cells until landing on a supported Z level
 * (or bedrock `minZ`), then delegates impact resolution to `RulesetContract.onEntityFallLanded`
 * with a gravity-scaled generic Console damage fallback.
 */
export function resolveGravityForEntity(
  state: GameState,
  entityId: EntityId
): { readonly state: GameState; readonly fellLevels: number; readonly finalZ: number } {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return { state, fellLevels: 0, finalZ: 0 };

  const startZ = pos.z ?? 0;
  if (!isMultiZMap(state.map)) {
    return { state, fellLevels: 0, finalZ: startZ };
  }

  const startGravity = resolveGravityAtCoord(state, pos.x, pos.y, startZ);
  if (startGravity.multiplier <= 0) {
    return { state, fellLevels: 0, finalZ: startZ };
  }

  const { minZ } = getMapZBounds(state.map);
  let targetZ = startZ;
  let fellLevels = 0;

  while (
    targetZ > minZ &&
    fellLevels < MAX_FALL_DISTANCE_Z &&
    !isEntitySupportedAt(state, entityId, pos.x, pos.y, targetZ)
  ) {
    const nextZ = targetZ - 1;
    if (!isInMapBounds(state.map, pos.x, pos.y, nextZ)) break;
    const belowDef = getTileDefAt(state, pos.x, pos.y, nextZ);
    // Cannot fall inside an unwalkable solid rock cell (top face already handled by isEntitySupportedAt, guard anyway)
    if (belowDef && belowDef.isOpenAir !== true && !belowDef.walkable && belowDef.hazardKind === undefined) {
      break;
    }
    targetZ = nextZ;
    fellLevels += 1;
  }

  if (fellLevels === 0) {
    return { state, fellLevels: 0, finalZ: startZ };
  }

  const { z: _prevZ, ...restPos } = pos;
  const updatedPos: PositionComponent = {
    ...restPos,
    ...(targetZ !== 0 ? { z: targetZ } : {})
  };
  let nextState = addComponent(state, entityId, updatedPos);
  if (isPlayerEntity(nextState, entityId)) {
    nextState = { ...nextState, fovNeedsUpdate: true };
  }

  const landingGravity = resolveGravityAtCoord(nextState, pos.x, pos.y, targetZ);
  const effectiveMultiplier = landingGravity.source !== 'default' ? landingGravity.multiplier : startGravity.multiplier;

  const activeRuleset = getActiveRuleset(nextState);
  if (activeRuleset.onEntityFallLanded) {
    const scaledLevels = Math.max(0, Math.round(fellLevels * effectiveMultiplier));
    if (scaledLevels > 0) {
      nextState = activeRuleset.onEntityFallLanded(nextState, entityId, scaledLevels, pos.x, pos.y, targetZ);
    }
    return { state: nextState, fellLevels, finalZ: targetZ };
  }

  // Generic Console fallback damage when active ruleset does not supply custom fall math
  const feetPerZ = nextState.campaign.rules.map.feetPerZLevel ?? DEFAULT_FEET_PER_Z_LEVEL;
  const fallFeet = fellLevels * feetPerZ;
  const name = resolveEntityDisplayName(nextState, entityId, 'Someone');
  nextState = addMessage(nextState, `${name} falls ${fallFeet} ft!`, MessageLogCategory.CombatHit);

  const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter) {
    const damageAmount = Math.max(0, Math.round(fellLevels * DEFAULT_FALL_DAMAGE_PER_Z * effectiveMultiplier));
    if (damageAmount > 0) {
      const existingDamage = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
      const instance = {
        amount: damageAmount,
        tags: ['falling', 'bludgeoning'] as const
      };
      nextState = addComponent(nextState, entityId, {
        type: ComponentType.Damage,
        instances: existingDamage ? [...existingDamage.instances, instance] : [instance]
      });
    }
  }

  return { state: nextState, fellLevels, finalZ: targetZ };
}
