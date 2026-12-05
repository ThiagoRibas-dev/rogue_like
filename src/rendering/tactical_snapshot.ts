/**
 * @file Pure tactical viewport projector computing unit health bars, hostility badges,
 * status pips, torchlight FOV center, and path preview DTOs for the 60Hz presenter.
 */

import { AttackDeliveryKind, FF_WARNING_CRITICAL_ALLY_COUNT } from '../constants/friendly_fire.constants.ts';
import { getComponent, getPlayerEntityId } from '../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { getHoverState } from '../core/hover_state.ts';
import { MAX_UNIT_STATUS_PIPS } from '../constants/ui.constants.ts';
import { evaluateTargetingModeFriendlyFire } from '../systems/combat/friendly_fire.ts';
import {
  ComponentType,
  type FighterComponent,
  type IdentityComponent,
  type PositionComponent,
  type RenderableComponent,
  type StatusEffectsComponent,
  type StatusEffectPolarity
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { getFactionRelation } from '../utils/faction.ts';
import { getBresenhamLine } from '../utils/grid.ts';
import { getTileAt, getTileDefAt, isInMapBounds, toMapTileKey } from '../map/map_accessor.ts';
import { MAX_RENDER_DEPTH_LAYERS } from '../constants/world_chunk.constants.ts';
import { resolveActiveViewZ } from './camera.ts';
import { getEffectiveStats } from '../utils/stats.ts';
import type {
  TacticalAttitude,
  TacticalCursorDTO,
  TacticalFriendlyFireWarningDTO,
  TacticalPathStepDTO,
  TacticalUnitBadgeDTO,
  TacticalViewportDTO
} from './viewport_snapshot.types.ts';

/**
 * Resolves the tactical attitude of a target entity relative to the player.
 *
 * @param state The current GameState.
 * @param playerEntityId The player's EntityId, if present.
 * @param targetEntityId The entity being evaluated.
 * @returns The resolved TacticalAttitude.
 */
function resolveUnitAttitude(
  state: GameState,
  playerEntityId: EntityId | undefined,
  targetEntityId: EntityId
): TacticalAttitude {
  if (playerEntityId !== undefined && targetEntityId === playerEntityId) {
    return 'player';
  }
  if (playerEntityId === undefined) {
    return 'neutral';
  }
  return getFactionRelation(state, playerEntityId, targetEntityId);
}

/**
 * Builds the pure TacticalViewportDTO for the current viewport frame.
 *
 * @param state The current immutable GameState.
 * @param cameraX Viewport camera X offset in world coordinates.
 * @param cameraY Viewport camera Y offset in world coordinates.
 * @param viewportW Viewport width in grid cells.
 * @param viewportH Viewport height in grid cells.
 * @param visibleIndices Set of currently visible 1D tile indices.
 * @returns Immutable TacticalViewportDTO.
 */
export function buildTacticalViewportData(
  state: GameState,
  cameraX: number,
  cameraY: number,
  viewportW: number,
  viewportH: number,
  visibleIndices: ReadonlySet<number>
): TacticalViewportDTO {
  const playerEntityId = getPlayerEntityId(state);
  const playerPos =
    playerEntityId !== undefined
      ? (getComponent(state, playerEntityId, ComponentType.Position) as PositionComponent | undefined)
      : undefined;

  let playerVx: number | null = null;
  let playerVy: number | null = null;
  if (playerPos !== undefined) {
    const vx = playerPos.x - cameraX;
    const vy = playerPos.y - cameraY;
    if (vx >= 0 && vx < viewportW && vy >= 0 && vy < viewportH) {
      playerVx = vx;
      playerVy = vy;
    }
  }

  const viewZ = resolveActiveViewZ(state);

  const visibleCells: Array<{ readonly vx: number; readonly vy: number }> = [];
  for (let vy = 0; vy < viewportH; vy++) {
    for (let vx = 0; vx < viewportW; vx++) {
      const mapX = vx + cameraX;
      const mapY = vy + cameraY;
      if (!isInMapBounds(state.map, mapX, mapY, viewZ)) continue;
      const tileIdx = toMapTileKey(state.map, mapX, mapY, viewZ);
      if (state.map.isFullyExplored || visibleIndices.has(tileIdx)) {
        visibleCells.push({ vx, vy });
      }
    }
  }

  const unitBadges: TacticalUnitBadgeDTO[] = [];

  const occupiedCellCounts = new Map<string, number>();
  for (const entityId of state.entities) {
    const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
    const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!pos || !fighter) continue;
    const posZ = pos.z ?? 0;
    const fw = Math.max(1, pos.footprintWidth ?? 1);
    const fh = Math.max(1, pos.footprintHeight ?? 1);
    for (let dy = 0; dy < fh; dy++) {
      for (let dx = 0; dx < fw; dx++) {
        const key = `${pos.x + dx},${pos.y + dy},${posZ}`;
        occupiedCellCounts.set(key, (occupiedCellCounts.get(key) ?? 0) + 1);
      }
    }
  }

  for (const entityId of state.entities) {
    const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
    const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!pos || !fighter) continue;
    const posZ = pos.z ?? 0;
    if (posZ > viewZ || viewZ - posZ > MAX_RENDER_DEPTH_LAYERS) continue;
    if (posZ < viewZ) {
      let hasOpenAirColumn = true;
      for (let probeZ = posZ + 1; probeZ <= viewZ; probeZ++) {
        if (getTileDefAt(state, pos.x, pos.y, probeZ)?.isOpenAir !== true) {
          hasOpenAirColumn = false;
          break;
        }
      }
      if (!hasOpenAirColumn) continue;
    }

    const fw = Math.max(1, pos.footprintWidth ?? 1);
    const fh = Math.max(1, pos.footprintHeight ?? 1);
    const vx = pos.x - cameraX;
    const vy = pos.y - cameraY;

    if (vx + fw <= 0 || vx >= viewportW || vy + fh <= 0 || vy >= viewportH) continue;

    let anyVisible = state.map.isFullyExplored;
    let isSharedTile = false;
    for (let dy = 0; dy < fh; dy++) {
      for (let dx = 0; dx < fw; dx++) {
        const sx = pos.x + dx;
        const sy = pos.y + dy;
        if (isInMapBounds(state.map, sx, sy, posZ)) {
          const tileIdx = toMapTileKey(state.map, sx, sy, posZ);
          if (visibleIndices.has(tileIdx)) {
            anyVisible = true;
          }
        }
        if ((occupiedCellCounts.get(`${sx},${sy},${posZ}`) ?? 0) > 1) {
          isSharedTile = true;
        }
      }
    }
    if (!anyVisible) continue;

    const stats = getEffectiveStats(state, entityId);
    const maxHp = Math.max(1, stats.maxHp);
    const hpRatio = Math.max(0, Math.min(1, fighter.hp / maxHp));
    const attitude = resolveUnitAttitude(state, playerEntityId, entityId);

    const PIP_COLORS: Readonly<Record<StatusEffectPolarity, string>> = {
      buff: '#2ed573',
      debuff: '#ff4757',
      mixed: '#a855f7',
      neutral: '#f1c40f'
    };
    const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    const statusColors: string[] = [];
    if (statusComp) {
      for (const effect of statusComp.activeEffects) {
        if (statusColors.length >= MAX_UNIT_STATUS_PIPS) break;
        const def = state.campaign.status[effect.effectId];
        const polarityColor = effect.polarity ? PIP_COLORS[effect.polarity] : undefined;
        statusColors.push(effect.color ?? def?.color ?? polarityColor ?? '#f1c40f');
      }
    }

    const renderable = getComponent(state, entityId, ComponentType.Renderable) as RenderableComponent | undefined;
    const identity = getComponent(state, entityId, ComponentType.Identity) as IdentityComponent | undefined;

    unitBadges.push({
      vx,
      vy,
      ...(fw > 1 ? { footprintW: fw } : {}),
      ...(fh > 1 ? { footprintH: fh } : {}),
      ...(pos.isSqueezing === true ? { isSqueezing: true } : {}),
      ...(pos.subTileScale !== undefined && pos.subTileScale !== 1 ? { subTileScale: pos.subTileScale } : {}),
      ...(isSharedTile ? { isSharedTile: true } : {}),
      ...(renderable?.glyph !== undefined ? { glyph: renderable.glyph } : {}),
      ...(identity?.colorOverride !== undefined || renderable?.fg !== undefined
        ? { fg: identity?.colorOverride ?? renderable?.fg }
        : {}),
      ...(renderable?.spriteId !== undefined ? { spriteId: renderable.spriteId } : {}),
      hpRatio,
      attitude,
      statusColors
    });
  }

  const cursor = buildTacticalCursorData(state, playerEntityId, playerPos, cameraX, cameraY, viewportW, viewportH);

  return {
    playerVx,
    playerVy,
    fovRadius: state.campaign.rules.map.fovRadius,
    visibleCells,
    unitBadges,
    cursor
  };
}

/**
 * Projects the active targeting, inspect, or mouse-hover cursor and its path preview.
 */
function buildTacticalCursorData(
  state: GameState,
  playerEntityId: EntityId | undefined,
  playerPos: PositionComponent | undefined,
  cameraX: number,
  cameraY: number,
  viewportW: number,
  viewportH: number
): TacticalCursorDTO | null {
  let targetX: number | undefined;
  let targetY: number | undefined;
  let targetZ = (playerPos?.z ?? 0) + (state.cameraZOffset ?? 0);

  if (state.targetingMode?.active) {
    targetX = state.targetingMode.x;
    targetY = state.targetingMode.y;
    targetZ = state.targetingMode.z ?? 0;
  } else if (state.inspectMode?.active) {
    targetX = state.inspectMode.x;
    targetY = state.inspectMode.y;
    targetZ = state.inspectMode.z ?? 0;
  } else {
    const hovered = getHoverState().hoveredTile;
    if (hovered !== null) {
      targetX = hovered.x;
      targetY = hovered.y;
    }
  }

  if (targetX === undefined || targetY === undefined) return null;
  if (!isInMapBounds(state.map, targetX, targetY, targetZ)) return null;

  const vx = targetX - cameraX;
  const vy = targetY - cameraY;
  if (vx < 0 || vx >= viewportW || vy < 0 || vy >= viewportH) return null;

  const tile = getTileAt(state.map, targetX, targetY, targetZ);
  const tileIdx = toMapTileKey(state.map, targetX, targetY, targetZ);
  const isExplored = tile !== undefined && (state.map.isFullyExplored || tile.explored);
  if (!isExplored) return null;

  let attitude: TacticalAttitude | 'terrain' = 'terrain';
  const isVisible = state.map.isFullyExplored || state.cachedFov.has(tileIdx);
  if (isVisible) {
    const entitiesAt = getEntitiesAtPosition(state, targetX, targetY, targetZ);
    const actorId = entitiesAt.find((id) => getComponent(state, id, ComponentType.Fighter) !== undefined);
    if (actorId !== undefined) {
      attitude = resolveUnitAttitude(state, playerEntityId, actorId);
    }
  }

  const pathSteps: TacticalPathStepDTO[] = [];
  if (playerPos !== undefined && (playerPos.x !== targetX || playerPos.y !== targetY)) {
    const line = getBresenhamLine(playerPos.x, playerPos.y, targetX, targetY);
    let encounteredBlock = false;
    for (let i = 1; i < line.length; i++) {
      const pt = line[i];
      if (!pt) continue;
      const stepVx = pt.x - cameraX;
      const stepVy = pt.y - cameraY;
      if (stepVx < 0 || stepVx >= viewportW || stepVy < 0 || stepVy >= viewportH) continue;

      const stepTile = getTileAt(state.map, pt.x, pt.y);
      const stepDef = getTileDefAt(state, pt.x, pt.y);
      const walkable = Boolean(stepTile && (state.map.isFullyExplored || stepTile.explored) && stepDef?.walkable);
      if (!walkable) {
        encounteredBlock = true;
      }
      pathSteps.push({
        vx: stepVx,
        vy: stepVy,
        blocked: encounteredBlock
      });
    }
  }

  let friendlyFireWarning: TacticalFriendlyFireWarningDTO | undefined;
  if (state.targetingMode?.active) {
    const exposure = evaluateTargetingModeFriendlyFire(state);
    if (exposure && (exposure.allyIds.length > 0 || exposure.neutralIds.length > 0 || exposure.hitsSelf)) {
      const endangeredIds: EntityId[] = [...exposure.allyIds, ...exposure.neutralIds];
      if (exposure.hitsSelf && playerEntityId !== undefined) {
        endangeredIds.push(playerEntityId);
      }
      const activeViewZ = resolveActiveViewZ(state);
      const affectedCoords: Array<{ readonly vx: number; readonly vy: number }> = [];
      for (const id of endangeredIds) {
        const ep = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
        if (!ep || (ep.z ?? 0) !== activeViewZ) continue;
        const fw = Math.max(1, ep.footprintWidth ?? 1);
        const fh = Math.max(1, ep.footprintHeight ?? 1);
        for (let oy = 0; oy < fh; oy++) {
          for (let ox = 0; ox < fw; ox++) {
            const evx = ep.x + ox - cameraX;
            const evy = ep.y + oy - cameraY;
            if (evx >= 0 && evx < viewportW && evy >= 0 && evy < viewportH) {
              affectedCoords.push({ vx: evx, vy: evy });
            }
          }
        }
      }
      const allyCount = exposure.allyIds.length;
      const neutralCount = exposure.neutralIds.length;
      const severity: 'warn' | 'critical' =
        exposure.hitsSelf || allyCount >= FF_WARNING_CRITICAL_ALLY_COUNT ? 'critical' : 'warn';
      const contextLabel = exposure.deliveryKind === AttackDeliveryKind.LineOfFire ? 'IN LINE' : 'IN BLAST';
      const parts: string[] = [];
      if (allyCount > 0) parts.push(`${allyCount} ${allyCount === 1 ? 'ALLY' : 'ALLIES'}`);
      if (neutralCount > 0) parts.push(`${neutralCount} ${neutralCount === 1 ? 'NEUTRAL' : 'NEUTRALS'}`);
      if (exposure.hitsSelf) parts.push('SELF');
      friendlyFireWarning = {
        allyCount,
        neutralCount,
        hitsSelf: exposure.hitsSelf,
        severity,
        label: `! ${parts.join(' + ')} ${contextLabel}`,
        affectedCoords
      };
    }
  }

  return {
    vx,
    vy,
    attitude,
    pathSteps,
    ...(friendlyFireWarning !== undefined ? { friendlyFireWarning } : {})
  };
}
