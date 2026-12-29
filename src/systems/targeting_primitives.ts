/**
 * @file Acyclic Tier 1 Console targeting and spatial target-selection primitives shared by
 * Console systems (`targeting.system.ts`, `companion_commands.system.ts`) and all ruleset cartridges.
 */

import { getComponent, queryEntities } from '../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { ComponentType, type FighterComponent, type PositionComponent } from '../types/components.types.ts';
import type { EntityId, GameState, TargetingContext } from '../types/game-state.types.ts';
import { isHostile } from '../utils/faction.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';

/** Targeting mode selection criteria when picking a single entity on a tile. */
export type TargetPickMode = 'hostile_first' | 'hostile_only' | 'ally_only' | 'hostile_or_structural';

/** Spatial scope filter for collecting candidate entity targets around a point. */
export type TargetScopeKind = 'self' | 'single_creature' | 'ally' | 'enemy' | 'area' | 'creature' | 'object';

/** Position coordinate tuple with optional elevation `z`. */
export interface TargetGridPosition {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
}

/** Distance measurement callback injected by ruleset cartridges (defaults to Chebyshev grid distance). */
export type TargetDistanceFn = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => number;

/** Configuration passed to `enterTargetingMode`. */
export interface EnterTargetingModeSpec {
  readonly context?: TargetingContext | undefined;
  readonly promptMessage: string;
  readonly maxRangeTiles?: number | undefined;
  readonly radius?: number | undefined;
  readonly initialPos?: TargetGridPosition | undefined;
  /** Value returned as `success` (defaults to `true` for ability handlers; pass `false` when toggling UI mode). */
  readonly returnSuccess?: boolean | undefined;
}

/** Default 3D Chebyshev grid distance in tiles. */
function defaultGridDistance(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz));
}

/**
 * Enters Console `targetingMode` centered on `spec.initialPos` (or `actorId`'s current position),
 * preserving multi-Z elevation (`z`), optional `radius`, and clamped `maxRangeTiles`.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor entering targeting mode.
 * @param spec Targeting mode specification.
 * @returns Updated GameState and configured `success` flag.
 */
export function enterTargetingMode(
  state: GameState,
  actorId: EntityId,
  spec: EnterTargetingModeSpec
): { readonly state: GameState; readonly success: boolean } {
  const pos =
    spec.initialPos ?? (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined);
  if (!pos) {
    return { state, success: false };
  }
  const zVal = pos.z ?? 0;
  const nextState = addMessage(
    {
      ...state,
      targetingMode: {
        active: true,
        x: pos.x,
        y: pos.y,
        ...(zVal !== 0 ? { z: zVal } : {}),
        ...(spec.radius !== undefined ? { radius: spec.radius } : {}),
        ...(spec.maxRangeTiles !== undefined ? { maxRangeTiles: Math.max(1, spec.maxRangeTiles) } : {}),
        ...(spec.context !== undefined ? { context: spec.context } : {})
      }
    },
    spec.promptMessage,
    MessageLogCategory.System
  );
  return { state: nextState, success: spec.returnSuccess ?? true };
}

/**
 * Picks a living (or structural, when requested) entity at `pos` filtered by `mode`.
 *
 * @param state Readonly GameState.
 * @param actorId Acting entity used for self-exclusion and hostility checks.
 * @param pos Target tile coordinates (optional `z`, defaults to `0`).
 * @param mode Filtering precedence (`hostile_first`, `hostile_only`, `ally_only`, `hostile_or_structural`).
 * @returns Matching EntityId, or `undefined` when none match.
 */
export function pickLivingTargetAtPosition(
  state: Readonly<GameState>,
  actorId: EntityId,
  pos: TargetGridPosition,
  mode: TargetPickMode
): EntityId | undefined {
  const mutableState = state as GameState;
  const occupants = getEntitiesAtPosition(mutableState, pos.x, pos.y, pos.z ?? 0);
  if (mode === 'hostile_only') {
    return occupants.find((id) => {
      const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return id !== actorId && f !== undefined && f.hp > 0 && isHostile(mutableState, actorId, id);
    });
  }
  if (mode === 'ally_only') {
    return occupants.find((id) => {
      const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return f !== undefined && f.hp > 0 && (id === actorId || !isHostile(mutableState, actorId, id));
    });
  }
  return (
    occupants.find((id) => {
      const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return id !== actorId && f !== undefined && f.hp > 0 && isHostile(mutableState, actorId, id);
    }) ??
    occupants.find((id) => {
      if (id === actorId) return false;
      const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      if (f !== undefined && f.hp > 0) return true;
      return mode === 'hostile_or_structural' && getComponent(state, id, ComponentType.Structural) !== undefined;
    })
  );
}

/**
 * Collects living targets matching `scope` at `targetPos` (or within `areaRadius` for `'area'` scope).
 *
 * @param state Readonly GameState.
 * @param actorId Acting/casting entity.
 * @param scope Target scope filter.
 * @param targetPos Destination coordinates.
 * @param areaRadius Radius in distance units (`distanceFn` units; default grid tiles).
 * @param distanceFn Optional ruleset-supplied distance metric (e.g., D&D 3.5e 3D feet).
 * @returns Matching EntityId list.
 */
export function collectTargetsInScope(
  state: Readonly<GameState>,
  actorId: EntityId,
  scope: TargetScopeKind,
  targetPos: TargetGridPosition,
  areaRadius: number,
  distanceFn: TargetDistanceFn = defaultGridDistance
): ReadonlyArray<EntityId> {
  if (scope === 'self') return [actorId];
  const tz = targetPos.z ?? 0;
  const mutableState = state as GameState;

  if (areaRadius > 0 && scope === 'area') {
    const out: EntityId[] = [];
    for (const eid of queryEntities(mutableState, [ComponentType.Fighter, ComponentType.Position])) {
      const f = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
      const p = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
      if (!f || f.hp <= 0 || !p || (p.z ?? 0) !== tz) continue;
      if (distanceFn(targetPos.x, targetPos.y, tz, p.x, p.y, p.z ?? 0) <= areaRadius) {
        out.push(eid);
      }
    }
    return out;
  }

  const atTile = getEntitiesAtPosition(mutableState, targetPos.x, targetPos.y, tz);
  const filtered = atTile.filter((eid) => {
    const f = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
    if (!f || f.hp <= 0) return false;
    if (scope === 'enemy') return isHostile(mutableState, actorId, eid);
    if (scope === 'ally') return !isHostile(mutableState, actorId, eid);
    return true;
  });
  return filtered.length > 0 ? filtered : scope === 'ally' ? [actorId] : [];
}
