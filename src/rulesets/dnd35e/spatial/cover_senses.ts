import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { queryActiveFieldsAtPosition } from '../../../systems/field.system.ts';
import { evaluateDynamicLightAtTile } from '../../../systems/light_emitter.system.ts';
import { resolveAreaEnvironmentProfile } from '../../../systems/world_clock.system.ts';
import {
  ComponentType,
  type FieldComponent,
  type FieldCoverGeometry,
  type FieldCoverTier,
  type FieldObscurementProfile,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { getBresenhamLine3D } from '../../../utils/grid.ts';
import { DND35E_TILE_TAG } from '../constants/protocol_keys.constants.ts';
import { FEET_PER_GRID_SQUARE, measureDnD35Distance3DFt } from './grid_geometry.ts';
import type { CoverState, IlluminationLevel, SensoryProfile } from '../types/dnd35e.types.ts';

/** AC bonus granted by Standard Cover or Soft Cover (`+4`). */
const STANDARD_COVER_AC_BONUS = 4;

/** AC bonus granted by Improved Cover (`+8`). */
const IMPROVED_COVER_AC_BONUS = 8;

/** Reflex save bonus granted by Standard Cover (`+2`). */
const STANDARD_COVER_REFLEX_BONUS = 2;

/** Reflex save bonus granted by Improved Cover (`+4`). */
const IMPROVED_COVER_REFLEX_BONUS = 4;

/** Melee attack bonus granted when Flanking a target (`+2`). */
export const FLANKING_ATTACK_BONUS = 2;

/** Penalty applied to ranged attacks fired into melee without Precise Shot (`-4`). */
export const SHOOTING_INTO_MELEE_PENALTY = -4;

/** Concealment miss chance percentage in shadowy illumination (`20%`). */
export const CONCEALMENT_MISS_CHANCE_PERCENT = 20;

/** Total Concealment miss chance percentage in darkness or against invisible foes (`50%`). */
export const TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT = 50;

/** Distance in feet within which Scent automatically pinpoints a target (`5 ft`). */
const SCENT_PINPOINT_RANGE_FT = 5;

/** Result of evaluating Cover, Soft Cover, and Line of Effect between two squares. */
export interface CoverEvaluationResult {
  readonly coverState: CoverState;
  readonly acBonus: number;
  readonly reflexBonus: number;
  readonly blocksAoO: boolean;
  readonly blocksLineOfEffect: boolean;
}

/**
 * Traces a supercover Bresenham line between `(x1, y1)` and `(x2, y2)` to evaluate
 * Total Cover, Improved Cover, Standard Cover, Soft Cover, and AoO suppression:
 * - Standard Cover (`+4` AC, `+2` Reflex) and Improved Cover (`+8` AC, `+4` Reflex)
 *   **prohibit executing Attacks of Opportunity** against the covered target.
 * - Soft Cover (`+4` AC vs. ranged attacks from intervening creatures) grants no Reflex
 *   save bonus and does NOT block AoOs.
 *
 * @param attackerPos Attacker `{ x, y }` coordinate.
 * @param targetPos Target `{ x, y }` coordinate.
 * @param isWallAt Predicate returning `true` if `(x, y)` blocks Line of Effect.
 * @param hasInterveningCreatureAt Optional predicate returning `true` if a creature occupies `(x, y)`.
 * @param isRangedAttack Whether the evaluation is for a ranged attack (enabling Soft Cover).
 * @returns Complete `CoverEvaluationResult`.
 */
export function evaluateCover(
  attackerPos: { readonly x: number; readonly y: number },
  targetPos: { readonly x: number; readonly y: number },
  isWallAt: (x: number, y: number) => boolean,
  hasInterveningCreatureAt?: (x: number, y: number) => boolean,
  isRangedAttack = false
): CoverEvaluationResult {
  const dx = Math.abs(targetPos.x - attackerPos.x);
  const dy = Math.abs(targetPos.y - attackerPos.y);
  const sx = attackerPos.x < targetPos.x ? 1 : -1;
  const sy = attackerPos.y < targetPos.y ? 1 : -1;

  let x = attackerPos.x;
  let y = attackerPos.y;
  let err = dx - dy;
  let wallBlockedRay = false;
  let cornerWallGrazed = false;
  let creatureInterposed = false;

  while (x !== targetPos.x || y !== targetPos.y) {
    const e2 = err * 2;
    const prevX = x;
    const prevY = y;

    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }

    // Check diagonal corner grazing
    if (x !== prevX && y !== prevY) {
      if (isWallAt(x, prevY) && isWallAt(prevX, y)) {
        wallBlockedRay = true;
        break;
      }
      if (isWallAt(x, prevY) || isWallAt(prevX, y)) {
        cornerWallGrazed = true;
      }
    }

    if (x === targetPos.x && y === targetPos.y) {
      break;
    }

    if (isWallAt(x, y)) {
      wallBlockedRay = true;
      break;
    }

    if (hasInterveningCreatureAt !== undefined && hasInterveningCreatureAt(x, y)) {
      creatureInterposed = true;
    }
  }

  if (wallBlockedRay) {
    return {
      coverState: 'total',
      acBonus: IMPROVED_COVER_AC_BONUS,
      reflexBonus: IMPROVED_COVER_REFLEX_BONUS,
      blocksAoO: true,
      blocksLineOfEffect: true
    };
  }

  if (cornerWallGrazed) {
    return {
      coverState: 'standard',
      acBonus: STANDARD_COVER_AC_BONUS,
      reflexBonus: STANDARD_COVER_REFLEX_BONUS,
      blocksAoO: true,
      blocksLineOfEffect: false
    };
  }

  if (isRangedAttack && creatureInterposed) {
    return {
      coverState: 'soft',
      acBonus: STANDARD_COVER_AC_BONUS,
      reflexBonus: 0,
      blocksAoO: false,
      blocksLineOfEffect: false
    };
  }

  return {
    coverState: 'none',
    acBonus: 0,
    reflexBonus: 0,
    blocksAoO: false,
    blocksLineOfEffect: false
  };
}

/**
 * Traces a true 3D voxel line between `attackerPos` and `targetPos` across Z-levels to evaluate
 * Total Cover, Standard Cover (floor/parapet edge grazing), Soft Cover, and Line of Effect.
 */
export function evaluateCover3D(
  attackerPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  isWallAt: (x: number, y: number, z: number) => boolean,
  hasInterveningCreatureAt?: (x: number, y: number, z: number) => boolean,
  isRangedAttack = false
): CoverEvaluationResult {
  const az = attackerPos.z ?? 0;
  const tz = targetPos.z ?? 0;
  if (az === tz) {
    return evaluateCover(
      attackerPos,
      targetPos,
      (x, y) => isWallAt(x, y, az),
      hasInterveningCreatureAt ? (x, y) => hasInterveningCreatureAt(x, y, az) : undefined,
      isRangedAttack
    );
  }

  const line = getBresenhamLine3D(attackerPos.x, attackerPos.y, az, targetPos.x, targetPos.y, tz);
  let wallBlockedRay = false;
  let edgeGrazed = false;
  let creatureInterposed = false;

  for (let i = 1; i < line.length - 1; i++) {
    const prev = line[i - 1]!;
    const pt = line[i]!;
    if (isWallAt(pt.x, pt.y, pt.z)) {
      wallBlockedRay = true;
      break;
    }
    if (pt.z !== prev.z && (isWallAt(pt.x, pt.y, prev.z) || isWallAt(prev.x, prev.y, pt.z))) {
      edgeGrazed = true;
    }
    if (hasInterveningCreatureAt && hasInterveningCreatureAt(pt.x, pt.y, pt.z)) {
      creatureInterposed = true;
    }
  }

  if (wallBlockedRay) {
    return {
      coverState: 'total',
      acBonus: IMPROVED_COVER_AC_BONUS,
      reflexBonus: IMPROVED_COVER_REFLEX_BONUS,
      blocksAoO: true,
      blocksLineOfEffect: true
    };
  }
  if (edgeGrazed) {
    return {
      coverState: 'standard',
      acBonus: STANDARD_COVER_AC_BONUS,
      reflexBonus: STANDARD_COVER_REFLEX_BONUS,
      blocksAoO: true,
      blocksLineOfEffect: false
    };
  }
  if (isRangedAttack && creatureInterposed) {
    return {
      coverState: 'soft',
      acBonus: STANDARD_COVER_AC_BONUS,
      reflexBonus: 0,
      blocksAoO: false,
      blocksLineOfEffect: false
    };
  }
  return {
    coverState: 'none',
    acBonus: 0,
    reflexBonus: 0,
    blocksAoO: false,
    blocksLineOfEffect: false
  };
}

/** Active tactical `FieldComponent` entry carrying declarative `coverGeometry` (`B3.12`). */
export interface ActiveCoverFieldEntry {
  readonly entityId: EntityId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radiusFt: number;
  readonly field: FieldComponent;
  readonly coverGeometry: FieldCoverGeometry;
}

const COVER_TIER_RANK: Readonly<Record<FieldCoverTier, number>> = {
  none: 0,
  soft: 1,
  standard: 2,
  improved: 3,
  total: 4
};

function resolveCoverResultFromTier(tier: CoverState, forceBlocksLoE: boolean): CoverEvaluationResult {
  switch (tier) {
    case 'total':
      return {
        coverState: 'total',
        acBonus: IMPROVED_COVER_AC_BONUS,
        reflexBonus: IMPROVED_COVER_REFLEX_BONUS,
        blocksAoO: true,
        blocksLineOfEffect: true
      };
    case 'improved':
      return {
        coverState: 'improved',
        acBonus: IMPROVED_COVER_AC_BONUS,
        reflexBonus: IMPROVED_COVER_REFLEX_BONUS,
        blocksAoO: true,
        blocksLineOfEffect: forceBlocksLoE
      };
    case 'standard':
      return {
        coverState: 'standard',
        acBonus: STANDARD_COVER_AC_BONUS,
        reflexBonus: STANDARD_COVER_REFLEX_BONUS,
        blocksAoO: true,
        blocksLineOfEffect: forceBlocksLoE
      };
    case 'soft':
      return {
        coverState: 'soft',
        acBonus: STANDARD_COVER_AC_BONUS,
        reflexBonus: 0,
        blocksAoO: false,
        blocksLineOfEffect: forceBlocksLoE
      };
    case 'none':
      return {
        coverState: 'none',
        acBonus: 0,
        reflexBonus: 0,
        blocksAoO: false,
        blocksLineOfEffect: forceBlocksLoE
      };
  }
}

/**
 * Collects all active `FieldComponent` entities on the map carrying declarative `coverGeometry` (`B3.12`).
 */
export function collectActiveCoverFields(state: GameState): ReadonlyArray<ActiveCoverFieldEntry> {
  const entries: ActiveCoverFieldEntry[] = [];
  for (const entityId of state.entities) {
    const field = getComponent(state, entityId, ComponentType.Field) as FieldComponent | undefined;
    if (!field?.coverGeometry) continue;
    const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    entries.push({
      entityId,
      x: pos.x,
      y: pos.y,
      z: pos.z ?? 0,
      radiusFt: field.radiusFt ?? 0,
      field,
      coverGeometry: field.coverGeometry
    });
  }
  return entries;
}

function doesCoverFieldInterceptTile(
  entry: ActiveCoverFieldEntry,
  x: number,
  y: number,
  z: number | undefined,
  attackerId: EntityId | undefined
): boolean {
  if (
    entry.coverGeometry.directedAgainstEntityId !== undefined &&
    entry.coverGeometry.directedAgainstEntityId !== attackerId
  ) {
    return false;
  }
  if (z !== undefined) {
    const heightVoxels =
      entry.coverGeometry.heightFt !== undefined
        ? Math.max(0, Math.floor(entry.coverGeometry.heightFt / FEET_PER_GRID_SQUARE))
        : 0;
    if (z < entry.z || z > entry.z + heightVoxels) {
      return false;
    }
  }
  const radiusTiles = Math.floor(entry.radiusFt / FEET_PER_GRID_SQUARE);
  if (radiusTiles <= 0) {
    return entry.x === x && entry.y === y;
  }
  return Math.max(Math.abs(entry.x - x), Math.abs(entry.y - y)) <= radiusTiles;
}

function mergeActiveFieldCoverAlongRay(
  state: GameState,
  attackerPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  baseResult: CoverEvaluationResult,
  options:
    | {
        readonly attackerId?: EntityId | undefined;
        readonly check3D?: boolean | undefined;
      }
    | undefined
): CoverEvaluationResult {
  if (baseResult.blocksLineOfEffect && baseResult.coverState === 'total') {
    return baseResult;
  }
  const coverFields = collectActiveCoverFields(state);
  if (coverFields.length === 0) {
    return baseResult;
  }

  let bestTier: CoverState = baseResult.coverState;
  let blocksLoE = baseResult.blocksLineOfEffect;
  const az = attackerPos.z ?? 0;
  const tz = targetPos.z ?? 0;
  const ray = getBresenhamLine3D(attackerPos.x, attackerPos.y, az, targetPos.x, targetPos.y, tz);

  for (let i = 1; i < ray.length; i++) {
    const pt = ray[i]!;
    const isTargetEndpoint = pt.x === targetPos.x && pt.y === targetPos.y && (!options?.check3D || pt.z === tz);
    for (const entry of coverFields) {
      if (isTargetEndpoint && entry.coverGeometry.directedAgainstEntityId === undefined) {
        continue;
      }
      if (!doesCoverFieldInterceptTile(entry, pt.x, pt.y, options?.check3D ? pt.z : undefined, options?.attackerId)) {
        continue;
      }
      if ((COVER_TIER_RANK[entry.coverGeometry.coverTier] ?? 0) > (COVER_TIER_RANK[bestTier] ?? 0)) {
        bestTier = entry.coverGeometry.coverTier;
      }
      if (entry.coverGeometry.blocksLoE === true || entry.field.blocksLoE === true) {
        blocksLoE = true;
      }
    }
  }

  return resolveCoverResultFromTier(bestTier, blocksLoE);
}

/**
 * State-aware SPOC cover evaluator combining wall geometry (`evaluateCover`) with active
 * `FieldComponent.coverGeometry` fields along the ray (`B3.12`).
 */
export function evaluateSpatialCoverInState(
  state: GameState,
  attackerPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: {
    readonly isWallAt?: ((x: number, y: number) => boolean) | undefined;
    readonly hasInterveningCreatureAt?: ((x: number, y: number) => boolean) | undefined;
    readonly isRangedAttack?: boolean | undefined;
    readonly attackerId?: EntityId | undefined;
  }
): CoverEvaluationResult {
  const wallFn =
    options?.isWallAt ??
    ((x: number, y: number): boolean =>
      !isInMapBounds(state.map, x, y) || !(getTileDefAt(state, x, y)?.transparent ?? false));
  const baseResult = evaluateCover(
    attackerPos,
    targetPos,
    wallFn,
    options?.hasInterveningCreatureAt,
    options?.isRangedAttack ?? false
  );
  return mergeActiveFieldCoverAlongRay(state, attackerPos, targetPos, baseResult, {
    attackerId: options?.attackerId,
    check3D: false
  });
}

/**
 * State-aware 3D SPOC cover evaluator combining voxel wall geometry (`evaluateCover3D`) with active
 * `FieldComponent.coverGeometry` fields along the 3D ray (`B3.12`).
 */
export function evaluateSpatialCover3DInState(
  state: GameState,
  attackerPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: {
    readonly isWallAt?: ((x: number, y: number, z: number) => boolean) | undefined;
    readonly hasInterveningCreatureAt?: ((x: number, y: number, z: number) => boolean) | undefined;
    readonly isRangedAttack?: boolean | undefined;
    readonly attackerId?: EntityId | undefined;
  }
): CoverEvaluationResult {
  const wallFn =
    options?.isWallAt ??
    ((x: number, y: number, z: number): boolean =>
      !isInMapBounds(state.map, x, y, z) || !(getTileDefAt(state, x, y, z)?.transparent ?? false));
  const baseResult = evaluateCover3D(
    attackerPos,
    targetPos,
    wallFn,
    options?.hasInterveningCreatureAt,
    options?.isRangedAttack ?? false
  );
  return mergeActiveFieldCoverAlongRay(state, attackerPos, targetPos, baseResult, {
    attackerId: options?.attackerId,
    check3D: true
  });
}

/**
 * Checks whether an attacker and at least one threatening ally flank a defender by
 * occupying opposite sides or opposite corners across the defender's center coordinate.
 *
 * @param attackerPos Attacker `{ x, y }` tile coordinate.
 * @param threateningAllyPositions Array of `{ x, y }` coordinates of allies who actively threaten the defender.
 * @param defenderPos Defender `{ x, y }` tile coordinate.
 * @param defenderImmuneToFlanking True if defender has All-Around Vision or un-outflanked Improved Uncanny Dodge.
 * @returns True if the attacker receives the `+2` Flanking bonus.
 */
export function isFlankingTarget(
  attackerPos: { readonly x: number; readonly y: number },
  threateningAllyPositions: ReadonlyArray<{ readonly x: number; readonly y: number }>,
  defenderPos: { readonly x: number; readonly y: number },
  defenderImmuneToFlanking = false
): boolean {
  if (defenderImmuneToFlanking) {
    return false;
  }

  const vxA = Math.sign(attackerPos.x - defenderPos.x);
  const vyA = Math.sign(attackerPos.y - defenderPos.y);
  if (vxA === 0 && vyA === 0) {
    return false;
  }

  for (const ally of threateningAllyPositions) {
    const vxB = Math.sign(ally.x - defenderPos.x);
    const vyB = Math.sign(ally.y - defenderPos.y);
    if (vxB === -vxA && vyB === -vyA) {
      return true;
    }
  }
  return false;
}

/** Default close-range distance threshold in feet (`5 ft`) for fog/foliage obscurement scaling. */
const DEFAULT_OBSCUREMENT_CLOSE_RANGE_FT = 5;

/** Spatial obscurement reading split strictly between natural physical obscurement and magical visual obscurement. */
export interface SpatialObscurementReading {
  readonly naturalPhysicalPercent: number;
  readonly magicalVisualPercent: number;
}

/**
 * Resolves a single-point default `FieldObscurementProfile` for a map tile from explicit
 * `obscurementProfile` metadata or canonical foliage/undergrowth/smoke tile tags (`AGENTS.md` Rule 21).
 */
function resolveTileObscurementProfile(
  state: GameState,
  x: number,
  y: number,
  z: number
): FieldObscurementProfile | undefined {
  if (!isInMapBounds(state.map, x, y, z)) return undefined;
  const tileDef = getTileDefAt(state, x, y, z);
  if (!tileDef) return undefined;
  if (tileDef.obscurementProfile) return tileDef.obscurementProfile;
  const tags = tileDef.tags ?? [];
  if (tags.length === 0) return undefined;
  if (tags.some((t) => DND35E_TILE_TAG.DenseObscurementFoliage.includes(t))) {
    return {
      kind: 'natural_physical',
      closeRangeFt: DEFAULT_OBSCUREMENT_CLOSE_RANGE_FT,
      closeRangeConcealmentPercent: CONCEALMENT_MISS_CHANCE_PERCENT,
      distantConcealmentPercent: TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT
    };
  }
  if (tags.some((t) => DND35E_TILE_TAG.LightObscurementFoliage.includes(t))) {
    return {
      kind: 'natural_physical',
      closeRangeFt: DEFAULT_OBSCUREMENT_CLOSE_RANGE_FT,
      closeRangeConcealmentPercent: CONCEALMENT_MISS_CHANCE_PERCENT,
      distantConcealmentPercent: CONCEALMENT_MISS_CHANCE_PERCENT
    };
  }
  return undefined;
}

/**
 * Traces the 3D line of sight between `observerPos` and `targetPos` (including both endpoints)
 * to collect spatial visual obscurement from active `FieldComponent.obscurementProfile` clouds
 * and foliage/undergrowth/smoke terrain tiles.
 * Strictly separates conjured/real `natural_physical` obscurement from `magical_visual` obscurement.
 */
export function evaluateSpatialObscurementAlongRay(
  state: GameState,
  observerPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  distanceFt: number
): SpatialObscurementReading {
  const az = observerPos.z ?? 0;
  const tz = targetPos.z ?? 0;
  const ray = getBresenhamLine3D(observerPos.x, observerPos.y, az, targetPos.x, targetPos.y, tz);

  let naturalPhysicalPercent = 0;
  let magicalVisualPercent = 0;

  const applyProfile = (profile: FieldObscurementProfile): void => {
    const closeThreshold = profile.closeRangeFt ?? DEFAULT_OBSCUREMENT_CLOSE_RANGE_FT;
    const pct = distanceFt <= closeThreshold ? profile.closeRangeConcealmentPercent : profile.distantConcealmentPercent;
    if (profile.kind === 'magical_visual') {
      if (pct > magicalVisualPercent) magicalVisualPercent = pct;
    } else {
      if (pct > naturalPhysicalPercent) naturalPhysicalPercent = pct;
    }
  };

  for (const pt of ray) {
    const tileProfile = resolveTileObscurementProfile(state, pt.x, pt.y, pt.z);
    if (tileProfile) {
      applyProfile(tileProfile);
    }
    const activeFields = queryActiveFieldsAtPosition(state, pt.x, pt.y);
    for (const entry of activeFields) {
      const fPos = getComponent(state, entry.entityId, ComponentType.Position) as PositionComponent | undefined;
      if (fPos && (fPos.z ?? 0) !== pt.z) continue;
      if (entry.field.obscurementProfile) {
        applyProfile(entry.field.obscurementProfile);
      }
    }
  }

  return { naturalPhysicalPercent, magicalVisualPercent };
}

/**
 * Evaluates observer perception and visual Concealment miss-chance % (`0%`, `20%`, or `50%`)
 * across five orthogonal visual channels (`invisibility`, `natural_darkness`, `magical_darkness`,
 * `magical_concealment`, and `natural_physical_obscurement`), honoring `observerBlinded`,
 * observer-side piercing senses (`blindsight`, `trueSeeing`, `seeInvisibility`, `darkvision`,
 * `seeInDarkness`, `lowLightVision`, `pierceMagicalConcealment`, `pierceNaturalConcealment`),
 * and target-side suppression (`suppressTargetInvisibility`, `suppressTargetMagicalConcealment`,
 * `suppressTargetDarknessConcealment`, `targetDusted`).
 *
 * Non-visual miss chance (e.g., *Incorporeal* 50%) is intentionally excluded and resolved separately.
 */
export function evaluateConcealmentAndSenses(
  illumination: IlluminationLevel,
  observerPos: {
    readonly x: number;
    readonly y: number;
    readonly z?: number | undefined;
    readonly footprintWidth?: number | undefined;
    readonly footprintHeight?: number | undefined;
  },
  targetPos: {
    readonly x: number;
    readonly y: number;
    readonly z?: number | undefined;
    readonly footprintWidth?: number | undefined;
    readonly footprintHeight?: number | undefined;
  },
  senses: SensoryProfile,
  options?: {
    readonly observerBlinded?: boolean;
    readonly targetInvisible?: boolean;
    readonly targetBlurred?: boolean;
    readonly targetGrounded?: boolean;
    readonly targetDusted?: boolean;
    /** @deprecated Alias for `suppressTargetInvisibility`. */
    readonly invisibilityConcealmentNegated?: boolean;
    readonly suppressTargetInvisibility?: boolean;
    readonly suppressTargetMagicalConcealment?: boolean;
    readonly suppressTargetDarknessConcealment?: boolean;
    readonly pierceMagicalConcealment?: boolean;
    readonly pierceNaturalConcealment?: boolean;
    readonly targetMagicalConcealmentPercent?: number;
    readonly targetNaturalConcealmentPercent?: number;
    readonly isMagicalDarkness?: boolean;
  }
): {
  readonly visible: boolean;
  readonly pinpointed: boolean;
  readonly missChancePercent: 0 | 20 | 50;
  readonly blocksAoO: boolean;
} {
  const obsW = Math.max(1, observerPos.footprintWidth ?? 1);
  const obsH = Math.max(1, observerPos.footprintHeight ?? 1);
  const tgtW = Math.max(1, targetPos.footprintWidth ?? 1);
  const tgtH = Math.max(1, targetPos.footprintHeight ?? 1);
  const obsZ = observerPos.z ?? 0;
  const tgtZ = targetPos.z ?? 0;
  let distanceFt = Infinity;
  for (let ody = 0; ody < obsH; ody++) {
    for (let odx = 0; odx < obsW; odx++) {
      for (let tdy = 0; tdy < tgtH; tdy++) {
        for (let tdx = 0; tdx < tgtW; tdx++) {
          const d = measureDnD35Distance3DFt(
            observerPos.x + odx,
            observerPos.y + ody,
            obsZ,
            targetPos.x + tdx,
            targetPos.y + tdy,
            tgtZ
          );
          if (d < distanceFt) distanceFt = d;
        }
      }
    }
  }

  // Non-visual Blindsight within range negates Blinded and ALL visual concealment (including fog & magical concealment).
  if (senses.blindsightRangeFt >= distanceFt && distanceFt > 0) {
    return {
      visible: true,
      pinpointed: true,
      missChancePercent: 0,
      blocksAoO: false
    };
  }

  const pinpointedByExtraSense =
    senses.blindsenseRangeFt >= distanceFt ||
    (senses.tremorsenseRangeFt >= distanceFt && options?.targetGrounded !== false) ||
    (senses.scentRangeFt >= distanceFt && distanceFt <= SCENT_PINPOINT_RANGE_FT);

  // Blinded observer without Blindsight suffers Total Concealment (50%) regardless of visual senses or target outlining.
  if (options?.observerBlinded === true) {
    return {
      visible: false,
      pinpointed: pinpointedByExtraSense,
      missChancePercent: TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT,
      blocksAoO: true
    };
  }

  const trueSeeingActive = (senses.trueSeeingRangeFt ?? 0) >= distanceFt && distanceFt >= 0;
  const pierceMagical = options?.pierceMagicalConcealment === true;
  const pierceNatural = options?.pierceNaturalConcealment === true;
  const targetInvisSuppressed =
    options?.suppressTargetInvisibility === true || options?.invisibilityConcealmentNegated === true;
  const targetMagicalSuppressed = options?.suppressTargetMagicalConcealment === true;
  const targetDarknessSuppressed = options?.suppressTargetDarknessConcealment === true;

  // Channel 1: Invisibility
  let invisibilityMiss = 0;
  if (options?.targetInvisible === true) {
    const invisPierced = senses.seeInvisibility === true || trueSeeingActive || pierceMagical || targetInvisSuppressed;
    if (!invisPierced) {
      invisibilityMiss =
        options.targetDusted === true ? CONCEALMENT_MISS_CHANCE_PERCENT : TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT;
    }
  }

  // Channel 2 & 3: Natural Darkness / Shadowy vs. Magical Darkness
  let darknessMiss = 0;
  const isMagicalDarkness = options?.isMagicalDarkness === true;
  if (isMagicalDarkness) {
    const seesMagicalDark =
      trueSeeingActive || (senses.seeInDarkness === true && senses.darkvisionRangeFt >= distanceFt);
    if (!seesMagicalDark) {
      if (illumination === 'darkness') {
        darknessMiss = TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT;
      } else if (illumination === 'shadowy') {
        darknessMiss = CONCEALMENT_MISS_CHANCE_PERCENT;
      }
    }
  } else {
    const seesNaturalDark = senses.darkvisionRangeFt >= distanceFt || trueSeeingActive || targetDarknessSuppressed;
    const seesShadowy = senses.lowLightVision || seesNaturalDark;
    if (illumination === 'darkness' && !seesNaturalDark) {
      darknessMiss = TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT;
    } else if (illumination === 'shadowy' && !seesShadowy) {
      darknessMiss = CONCEALMENT_MISS_CHANCE_PERCENT;
    }
  }

  // Channel 4: Magical / Glamer Concealment (Blur, Displacement, Shadow-stuff, magical visual fog)
  const rawMagicalConcealment = Math.max(
    options?.targetBlurred === true ? CONCEALMENT_MISS_CHANCE_PERCENT : 0,
    options?.targetMagicalConcealmentPercent ?? 0
  );
  const magicalConcealmentMiss =
    rawMagicalConcealment > 0 && !trueSeeingActive && !pierceMagical && !targetMagicalSuppressed
      ? rawMagicalConcealment
      : 0;

  // Channel 5: Natural Physical Obscurement (conjured fog/mist, foliage/undergrowth/smoke tiles, physical terrain)
  // NEVER pierced by True Seeing, See Invisibility, Glitterdust, Faerie Fire, or Pierce Magical Concealment.
  const rawNaturalConcealment = options?.targetNaturalConcealmentPercent ?? 0;
  const naturalConcealmentMiss = rawNaturalConcealment > 0 && !pierceNatural ? rawNaturalConcealment : 0;

  const rawMax = Math.max(invisibilityMiss, darknessMiss, magicalConcealmentMiss, naturalConcealmentMiss);
  const missChance: 0 | 20 | 50 =
    rawMax >= TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT
      ? TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT
      : rawMax > 0
        ? CONCEALMENT_MISS_CHANCE_PERCENT
        : 0;

  const visible = missChance < TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT;

  return {
    visible,
    pinpointed: visible || pinpointedByExtraSense,
    missChancePercent: missChance,
    blocksAoO: missChance === TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT
  };
}

/** Tile illumination + sunlight/daylight descriptor reading returned by `resolveTileLightReading`. */
export interface TileLightReading {
  readonly level: IlluminationLevel;
  readonly isBright: boolean;
  readonly isSunlight: boolean;
  readonly isMagicalDarkness?: boolean | undefined;
}

/** Sunlight/daylight field descriptors recognized by Light Sensitivity mechanics. */
const SUNLIGHT_FIELD_DESCRIPTORS: ReadonlySet<string> = new Set(['sunlight', 'daylight', 'field_daylight']);

/**
 * Selects the winning active `illuminationOverride` descriptor at `(x, y)` after applying
 * `yieldsToDescriptors` and spell-level priority rules.
 */
function resolveWinningFieldIlluminationOverride(
  state: GameState,
  x: number,
  y: number
):
  | {
      readonly fieldType: string;
      readonly spellId: string | undefined;
      readonly level: IlluminationLevel;
      readonly descriptors: ReadonlyArray<string>;
    }
  | undefined {
  const activeFields = queryActiveFieldsAtPosition(state, x, y);
  const overrides = activeFields
    .map((f) => ({
      fieldType: f.field.fieldType,
      spellId: f.field.spellId,
      override: f.field.illuminationOverride
    }))
    .filter(
      (
        entry
      ): entry is {
        fieldType: string;
        spellId: string | undefined;
        override: NonNullable<typeof entry.override>;
      } => entry.override !== undefined
    );

  if (overrides.length === 0) return undefined;

  const allActiveDescriptors = new Set<string>();
  for (const entry of overrides) {
    allActiveDescriptors.add(entry.fieldType);
    if (entry.spellId) allActiveDescriptors.add(entry.spellId);
    for (const d of entry.override.descriptors ?? []) {
      allActiveDescriptors.add(d);
    }
  }

  const nonYielding = overrides.filter((entry) => {
    const yieldsTo = entry.override.yieldsToDescriptors ?? [];
    return !yieldsTo.some((yTag) => allActiveDescriptors.has(yTag));
  });

  const candidates = nonYielding.length > 0 ? nonYielding : overrides;
  let winner = candidates[0]!;
  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i]!;
    if (candidate.override.spellLevel >= winner.override.spellLevel) {
      winner = candidate;
    }
  }

  return {
    fieldType: winner.fieldType,
    spellId: winner.spellId,
    level: winner.override.level,
    descriptors: winner.override.descriptors ?? []
  };
}

/**
 * Resolves the effective `IlluminationLevel` (`'bright' | 'shadowy' | 'darkness'`) AND whether the tile
 * carries bright sunlight or *Daylight*-caliber radiance (`isSunlight`).
 */
export function resolveTileLightReading(
  state: GameState,
  x: number,
  y: number,
  ambientOverride?: IlluminationLevel,
  z = 0
): TileLightReading {
  const envProfile = resolveAreaEnvironmentProfile(state);
  const baselineLevel = ambientOverride ?? envProfile.illumination;
  const winner = resolveWinningFieldIlluminationOverride(state, x, y);
  let level: IlluminationLevel = winner?.level ?? baselineLevel;

  // Dynamic LightEmitterComponent sources brighten non-magical darkness/shadowy tiles symmetrically in 3D
  const hasMagicalDarknessOverride = winner !== undefined && winner.level !== 'bright';
  if (!hasMagicalDarknessOverride && level !== 'bright') {
    const dynamicLevel = evaluateDynamicLightAtTile(state, x, y, z);
    if (dynamicLevel === 'bright') {
      level = 'bright';
    } else if (dynamicLevel === 'shadowy' && level === 'darkness') {
      level = 'shadowy';
    }
  }

  const isBright = level === 'bright';

  const fieldGrantsSunlight =
    winner !== undefined &&
    (SUNLIGHT_FIELD_DESCRIPTORS.has(winner.fieldType) ||
      (winner.spellId !== undefined && SUNLIGHT_FIELD_DESCRIPTORS.has(winner.spellId)) ||
      winner.descriptors.some((d) => SUNLIGHT_FIELD_DESCRIPTORS.has(d)));

  const naturalSunlightActive = ambientOverride === undefined && envProfile.isNaturalSunlight;
  const isSunlight = isBright && (fieldGrantsSunlight || (winner === undefined && naturalSunlightActive));

  const isMagicalDarkness = hasMagicalDarknessOverride && level === 'darkness';
  return { level, isBright, isSunlight, ...(isMagicalDarkness ? { isMagicalDarkness: true } : {}) };
}

/**
 * Resolves the effective `IlluminationLevel` (`'bright' | 'shadowy' | 'darkness'`) at `(x, y, z)`
 * by comparing active `FieldComponent.illuminationOverride` descriptors against `ambientIllumination`
 * (or the current area's environment & World Clock profile when `ambientIllumination` is omitted).
 */
export function resolveEffectiveTileIllumination(
  state: GameState,
  x: number,
  y: number,
  ambientIllumination?: IlluminationLevel,
  z = 0
): IlluminationLevel {
  return resolveTileLightReading(state, x, y, ambientIllumination, z).level;
}
