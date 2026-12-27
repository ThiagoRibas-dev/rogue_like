/**
 * @file Canonical Tier 2 D&D 3.5e antimagic suppression SPOC.
 * Unifies radial `antimagic_field` spatial fields and directional `antimagicCone` emitters
 * (such as the Beholder's 150-ft central eye cone) under one pure geometric check.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { has3DLineOfSight } from '../../../map/fov_3d.ts';
import {
  ComponentType,
  type FieldComponent,
  type FighterComponent,
  type PositionComponent,
  type RulesetDataComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { collectActorEffectBundles } from '../effect_bundle.ts';
import { FEET_PER_GRID_SQUARE, measureFootprintToFootprintDistanceFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import {
  type DnD35AntimagicConeProfile,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Canonical Tier 1 spatial field identifier for *Antimagic Field*. */
export const ANTIMAGIC_FIELD_TYPE = 'antimagic_field';

/** Degrees-to-radians conversion factor. */
const DEG_TO_RAD = Math.PI / 180;

/** Active directional antimagic cone projected by an actor in the world. */
export interface ActiveAntimagicConeSnapshot {
  readonly emitterId: EntityId;
  readonly profile: DnD35AntimagicConeProfile;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly originFootprintW: number;
  readonly originFootprintH: number;
  readonly dirX: number;
  readonly dirY: number;
}

interface CachedStateCones {
  readonly entitiesRef: GameState['entities'];
  readonly campaignRef: GameState['campaign'];
  readonly cones: ReadonlyArray<ActiveAntimagicConeSnapshot>;
}

const stateAntimagicConesCache = new WeakMap<GameState['components'], CachedStateCones>();
const actorProfilesByCampaignCache = new WeakMap<
  object,
  WeakMap<RulesetDataComponent, ReadonlyArray<DnD35AntimagicConeProfile>>
>();

/**
 * Collects all active `DnD35AntimagicConeProfile` entries from an actor's race,
 * progression tiers, subtypes, templates, and feats.
 * @param dndData Actor's `DnD35EntityData`.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Array of active antimagic cone profiles.
 */
export function collectActorAntimagicConeProfiles(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined
): ReadonlyArray<DnD35AntimagicConeProfile> {
  if (!sysContent) return [];
  const out: DnD35AntimagicConeProfile[] = [];
  const seen = new Set<string>();
  for (const { bundle } of collectActorEffectBundles(dndData, sysContent)) {
    const profile = bundle.antimagicCone;
    if (!profile || seen.has(profile.coneId)) continue;
    seen.add(profile.coneId);
    out.push(profile);
  }
  return out;
}

/**
 * Sets or toggles an actor's directional antimagic cone facing vector on `DnD35EntityData`.
 * Normalizes `(dirX, dirY)`; if both are zero, preserves `(1, 0)`.
 * @param state Current immutable GameState.
 * @param entityId Emitter entity ID.
 * @param active Whether the cone is currently open/active.
 * @param dirX Facing X component.
 * @param dirY Facing Y component.
 * @returns Updated GameState.
 */
export function setActorAntimagicConeFacing(
  state: GameState,
  entityId: EntityId,
  active: boolean,
  dirX: number,
  dirY: number
): GameState {
  const dndData = getDnD35EntityData(state, entityId);
  const mag = Math.hypot(dirX, dirY);
  const normX = mag > 1e-6 ? dirX / mag : 1;
  const normY = mag > 1e-6 ? dirY / mag : 0;
  return setDnD35EntityData(state, entityId, {
    ...dndData,
    antimagicConeState: { active, dirX: normX, dirY: normY }
  });
}

function isPointInsideConeSnapshot(
  state: Readonly<GameState>,
  cone: ActiveAntimagicConeSnapshot,
  targetX: number,
  targetY: number,
  targetZ: number,
  targetFootprintW: number,
  targetFootprintH: number
): boolean {
  const horizDistFt = measureFootprintToFootprintDistanceFt(
    cone.originX,
    cone.originY,
    cone.originFootprintW,
    cone.originFootprintH,
    targetX,
    targetY,
    targetFootprintW,
    targetFootprintH
  );
  const dzFt = Math.abs(targetZ - cone.originZ) * FEET_PER_GRID_SQUARE;
  const distFt = Math.max(horizDistFt, dzFt);
  if (distFt <= 0 || distFt > cone.profile.rangeFt) return false;

  const originCenterX = cone.originX + (cone.originFootprintW - 1) / 2;
  const originCenterY = cone.originY + (cone.originFootprintH - 1) / 2;
  const targetCenterX = targetX + (targetFootprintW - 1) / 2;
  const targetCenterY = targetY + (targetFootprintH - 1) / 2;
  const dx = targetCenterX - originCenterX;
  const dy = targetCenterY - originCenterY;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-6) return false;
  const dot = (dx / len) * cone.dirX + (dy / len) * cone.dirY;
  const cosLimit = Math.cos(cone.profile.halfAngleDeg * DEG_TO_RAD);
  if (dot < cosLimit - 1e-6) return false;

  return has3DLineOfSight(state, cone.originX, cone.originY, cone.originZ, targetX, targetY, targetZ);
}

/**
 * Collects all currently active directional antimagic cones across conscious actors in `state`.
 * Memoized per immutable `state.components` reference and per-actor `RulesetDataComponent` to keep
 * hot-loop DAG cache lookups fast.
 *
 * @param state Readonly GameState.
 * @returns Active antimagic cone snapshots.
 */
export function collectActorAntimagicCones(state: Readonly<GameState>): ReadonlyArray<ActiveAntimagicConeSnapshot> {
  const cachedState = stateAntimagicConesCache.get(state.components);
  if (
    cachedState !== undefined &&
    cachedState.entitiesRef === state.entities &&
    cachedState.campaignRef === state.campaign
  ) {
    return cachedState.cones;
  }

  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return [];

  let perActorProfiles = actorProfilesByCampaignCache.get(state.campaign);
  if (!perActorProfiles) {
    perActorProfiles = new WeakMap<RulesetDataComponent, ReadonlyArray<DnD35AntimagicConeProfile>>();
    actorProfilesByCampaignCache.set(state.campaign, perActorProfiles);
  }

  const cones: ActiveAntimagicConeSnapshot[] = [];
  for (const id of state.entities) {
    const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter || fighter.hp <= 0) continue;
    const pos = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    const rulesetComp = getComponent(state, id, ComponentType.RulesetData) as RulesetDataComponent | undefined;
    if (!rulesetComp || rulesetComp.rulesetId !== 'dnd35e') continue;

    let profiles = perActorProfiles.get(rulesetComp);
    let dndData: DnD35EntityData | undefined;
    if (profiles === undefined) {
      dndData = getDnD35EntityData(state as GameState, id);
      profiles = collectActorAntimagicConeProfiles(dndData, sysContent);
      perActorProfiles.set(rulesetComp, profiles);
    }
    if (profiles.length === 0) continue;

    const resolvedDnd = dndData ?? getDnD35EntityData(state as GameState, id);
    const coneState = resolvedDnd.antimagicConeState;
    if (coneState?.active === false) continue;
    const rawX = coneState?.dirX ?? 1;
    const rawY = coneState?.dirY ?? 0;
    const mag = Math.hypot(rawX, rawY);
    const dirX = mag > 1e-6 ? rawX / mag : 1;
    const dirY = mag > 1e-6 ? rawY / mag : 0;
    for (const profile of profiles) {
      cones.push({
        emitterId: id,
        profile,
        originX: pos.x,
        originY: pos.y,
        originZ: pos.z ?? 0,
        originFootprintW: pos.footprintWidth ?? 1,
        originFootprintH: pos.footprintHeight ?? 1,
        dirX,
        dirY
      });
    }
  }

  stateAntimagicConesCache.set(state.components, {
    entitiesRef: state.entities,
    campaignRef: state.campaign,
    cones
  });
  return cones;
}

/**
 * Checks whether `targetId` lies inside `emitterId`'s active directional antimagic cone
 * (e.g., whether a Beholder's own Eye Ray aimed at `targetId` fizzles in its central eye cone).
 * @param state Readonly GameState.
 * @param emitterId Cone emitter entity ID.
 * @param targetId Target entity ID.
 * @returns True if `emitterId` projects an active blocking cone that encloses `targetId`.
 */
export function isTargetInsideEmitterAntimagicCone(
  state: Readonly<GameState>,
  emitterId: EntityId,
  targetId: EntityId
): boolean {
  if (emitterId === targetId) return false;
  const targetPos = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
  if (!targetPos) return false;
  const cones = collectActorAntimagicCones(state);
  for (const cone of cones) {
    if (cone.emitterId !== emitterId || !cone.profile.blocksSelfMagicInCone) continue;
    if (
      isPointInsideConeSnapshot(
        state,
        cone,
        targetPos.x,
        targetPos.y,
        targetPos.z ?? 0,
        targetPos.footprintWidth ?? 1,
        targetPos.footprintHeight ?? 1
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a spatial footprint at `pos` is inside any radial `antimagic_field` spatial field
 * OR any active directional `antimagicCone` projected by a conscious actor (optionally excluding `excludeEmitterId`).
 * @param state Readonly GameState.
 * @param pos World position (with optional footprint dimensions).
 * @param excludeEmitterId Optional cone emitter entity ID to exclude (e.g., an actor testing its own square).
 * @returns True if magic/supernatural/spell-like effects are suppressed at `pos`.
 */
export function isPositionInAntimagicZone(
  state: Readonly<GameState>,
  pos: {
    readonly x: number;
    readonly y: number;
    readonly z?: number | undefined;
    readonly footprintWidth?: number | undefined;
    readonly footprintHeight?: number | undefined;
  },
  excludeEmitterId?: EntityId
): boolean {
  const z = pos.z ?? 0;
  const fw = pos.footprintWidth ?? 1;
  const fh = pos.footprintHeight ?? 1;

  for (const fieldEntId of state.entities) {
    const field = getComponent(state, fieldEntId, ComponentType.Field) as FieldComponent | undefined;
    if (!field || field.fieldType !== ANTIMAGIC_FIELD_TYPE) continue;
    const fPos = getComponent(state, fieldEntId, ComponentType.Position) as PositionComponent | undefined;
    if (!fPos) continue;
    const radiusFt = field.radiusFt ?? FEET_PER_GRID_SQUARE;
    const distFt = measureFootprintToFootprintDistanceFt(
      fPos.x,
      fPos.y,
      fPos.footprintWidth ?? 1,
      fPos.footprintHeight ?? 1,
      pos.x,
      pos.y,
      fw,
      fh
    );
    if (distFt <= radiusFt) {
      return true;
    }
  }

  const cones = collectActorAntimagicCones(state);
  for (const cone of cones) {
    if (excludeEmitterId !== undefined && cone.emitterId === excludeEmitterId) continue;
    if (isPointInsideConeSnapshot(state, cone, pos.x, pos.y, z, fw, fh)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether `entityId` is currently inside any radial `antimagic_field` spatial field
 * OR any active directional `antimagicCone` projected by a conscious actor.
 * @param state Readonly GameState.
 * @param entityId Subject entity ID.
 * @returns True if magic/supernatural/spell-like effects are suppressed on `entityId`.
 */
export function isEntityInAntimagicZone(state: Readonly<GameState>, entityId: EntityId): boolean {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return false;
  return isPositionInAntimagicZone(state, pos, entityId);
}
