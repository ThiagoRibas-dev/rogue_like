import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { DND35E_TAG_PREFIX, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import type {
  ActorComponent,
  FighterComponent,
  PositionComponent,
  PropertyOverlayComponent,
  StatusEffectsComponent,
  TagsComponent
} from '../../../types/components.types.ts';
import { ComponentType } from '../../../types/components.types.ts';
import type { CardinalFacing } from '../../../types/components/world_components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { ActorSpatialProfile } from '../../../types/ruleset.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveEffectiveSizeCategory } from '../modifiers/ac_breakdown.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { CreatureSizeCategory } from '../types/stats.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import { FEET_PER_GRID_SQUARE, SIZE_METRICS, measureDnD35DistanceFt } from './grid_geometry.ts';

/** Width and height of an entity's occupied footprint measured in 5-ft grid squares. */
export interface FootprintDimensions {
  readonly width: number;
  readonly height: number;
}

/** SRD tactical armor/encumbrance speed scaling numerator (`2/3`). */
const ARMOR_SPEED_NUMERATOR = 2;

/** SRD tactical armor/encumbrance speed scaling denominator (`2/3`). */
const ARMOR_SPEED_DENOMINATOR = 3;

/** Sub-tile visual scale multipliers by D&D 3.5e size category. */
export const SUB_TILE_SCALE_BY_SIZE: Readonly<Record<CreatureSizeCategory, number>> = {
  fine: 0.45,
  diminutive: 0.55,
  tiny: 0.68,
  small: 1.0,
  medium: 1.0,
  large: 1.0,
  huge: 1.0,
  gargantuan: 1.0,
  colossal: 1.0
};

/** Status effect IDs that render an actor helpless for tile-sharing / pass-through purposes. */
const HELPLESS_EFFECT_IDS = new Set<string>(['unconscious', 'paralyzed', 'asleep', 'sleeping', 'helpless']);

/** Self tags that indicate a creature is helpless. */
const HELPLESS_TAGS = new Set<string>([
  'condition:unconscious',
  'condition:paralyzed',
  'condition:asleep',
  'condition:helpless'
]);

/**
 * Resolves an entity's unsqueezed (width, height) footprint in 5-ft grid squares
 * from its effective size category, optional custom footprint overrides, and movement facing.
 *
 * @param effectiveSize Effective size category from Stage 1 of the Stat DAG.
 * @param customFootprint Optional base rectangular footprint override.
 * @param footprintsBySize Optional size-indexed rectangular footprint table.
 * @param facing Optional cardinal facing used to auto-rotate non-square footprints.
 * @returns Resolved unsqueezed width and height in grid squares.
 */
export function resolveEntityBaseFootprintDimensions(
  effectiveSize: CreatureSizeCategory,
  customFootprint?: FootprintDimensions,
  footprintsBySize?: Readonly<Record<string, FootprintDimensions | undefined>>,
  facing?: CardinalFacing
): FootprintDimensions {
  const bySize = footprintsBySize?.[effectiveSize];
  const baseSpan = SIZE_METRICS[effectiveSize].footprintTiles;
  const raw = bySize ?? customFootprint ?? { width: baseSpan, height: baseSpan };
  if (raw.width === raw.height || !facing) {
    return raw;
  }
  const shortSpan = Math.min(raw.width, raw.height);
  const longSpan = Math.max(raw.width, raw.height);
  return facing === 'east' || facing === 'west'
    ? { width: longSpan, height: shortSpan }
    : { width: shortSpan, height: longSpan };
}

/**
 * Returns every occupied `(x, y)` grid square for a rectangular `width x height` footprint.
 *
 * @param anchorX Top-left X coordinate of the footprint.
 * @param anchorY Top-left Y coordinate of the footprint.
 * @param width Footprint width in squares.
 * @param height Footprint height in squares.
 * @returns Array of occupied grid coordinates.
 */
export function computeRectFootprintSquares(
  anchorX: number,
  anchorY: number,
  width: number,
  height: number
): ReadonlyArray<{ readonly x: number; readonly y: number }> {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const squares: Array<{ readonly x: number; readonly y: number }> = [];
  for (let dy = 0; dy < safeH; dy++) {
    for (let dx = 0; dx < safeW; dx++) {
      squares.push({ x: anchorX + dx, y: anchorY + dy });
    }
  }
  return squares;
}

/**
 * Computes minimum D&D 3.5e distance in feet between any square in footprint A and any square in footprint B.
 * Returns `0` when the two footprints overlap (including Tiny+ creatures sharing an opponent's square).
 */
export function measureFootprintToFootprintDistanceFt(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number
): number {
  const squaresA = computeRectFootprintSquares(ax, ay, aw, ah);
  const squaresB = computeRectFootprintSquares(bx, by, bw, bh);
  let minFt = Infinity;
  for (const sqA of squaresA) {
    for (const sqB of squaresB) {
      const distFt = measureDnD35DistanceFt(sqA.x, sqA.y, sqB.x, sqB.y);
      if (distFt < minFt) {
        minFt = distFt;
      }
      if (minFt === 0) return 0;
    }
  }
  return Number.isFinite(minFt) ? minFt : Infinity;
}

/**
 * Computes minimum D&D 3.5e distance in feet from any occupied square in a footprint to a target square.
 */
export function measureFootprintToTileDistanceFt(
  anchorX: number,
  anchorY: number,
  width: number,
  height: number,
  targetX: number,
  targetY: number
): number {
  return measureFootprintToFootprintDistanceFt(anchorX, anchorY, width, height, targetX, targetY, 1, 1);
}

/**
 * Applies D&D 3.5e tactical speed reduction for Medium/Heavy armor (`2/3` rounded up to nearest `5 ft`)
 * after all speed bonuses/penalties have been accumulated, unless `'trait:unencumbered_speed'` applies.
 *
 * @param unadjustedSpeedFt Total tactical land speed in feet after speed bonuses (`+10 ft` Barbarian, Haste, etc.).
 * @param isMediumOrHeavyArmor Whether the actor is wearing Medium/Heavy armor or carrying Medium/Heavy load.
 * @param hasUnencumberedSpeedTrait Whether the actor retains full speed in Medium/Heavy armor (e.g., Dwarf).
 * @returns Effective tactical land speed in feet, clamped to at least `5 ft`.
 */
export function computeTacticalLandSpeedWithArmor(
  unadjustedSpeedFt: number,
  isMediumOrHeavyArmor: boolean,
  hasUnencumberedSpeedTrait: boolean
): number {
  if (!isMediumOrHeavyArmor || hasUnencumberedSpeedTrait) {
    return Math.max(FEET_PER_GRID_SQUARE, unadjustedSpeedFt);
  }
  const scaledRaw = (unadjustedSpeedFt * ARMOR_SPEED_NUMERATOR) / ARMOR_SPEED_DENOMINATOR;
  const roundedUpToFive = Math.ceil(scaledRaw / FEET_PER_GRID_SQUARE) * FEET_PER_GRID_SQUARE;
  return Math.max(FEET_PER_GRID_SQUARE, roundedUpToFive);
}

/**
 * Resolves the ruleset-agnostic `ActorSpatialProfile` for any entity from live D&D 3.5e state.
 *
 * @param state Current GameState.
 * @param entityId Entity to inspect.
 * @param facingOverride Optional movement facing override for oriented elongated footprints.
 * @returns Resolved `ActorSpatialProfile`.
 */
export function resolveDnD35eActorSpatialProfile(
  state: GameState,
  entityId: EntityId,
  facingOverride?: CardinalFacing
): ActorSpatialProfile {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  const rawTags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const actorComp = getComponent(state, entityId, ComponentType.Actor) as ActorComponent | undefined;

  const isHelplessByStatus = statusComp?.activeEffects.some((eff) => HELPLESS_EFFECT_IDS.has(eff.effectId)) ?? false;
  const isHelplessByTag = rawTags.some((t) => HELPLESS_TAGS.has(t));
  const isHelplessByHp = fighter !== undefined && fighter.hp < 0;
  const isHelpless = isHelplessByStatus || isHelplessByTag || isHelplessByHp;

  const overlay = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  const rawData = getDnD35EntityData(state, entityId);
  if (!rawData) {
    const fallbackIncorporeal =
      rawTags.includes(`${DND35E_TAG_PREFIX.Subtype}incorporeal`) || rawTags.includes(DND35E_TRAIT_TAG.Incorporeal);
    const fallbackFly = (actorComp?.movementModes?.fly ?? 0) > 0 || rawTags.includes('condition:flying');
    return {
      baseWidth: Math.max(1, pos?.footprintWidth ?? 1),
      baseHeight: Math.max(1, pos?.footprintHeight ?? 1),
      sizeRankIndex: SIZE_METRICS.medium.rankIndex,
      naturalReachTiles: 1,
      canShareTile: false,
      subTileScale: 1.0,
      isHelpless,
      isIncorporeal: fallbackIncorporeal,
      isFlying: fallbackFly,
      isCompletelyFillingSpace: rawTags.includes(DND35E_TRAIT_TAG.FillsSpace)
    };
  }

  const effectiveData = resolveEffectiveEntityDataWithOverlays(rawData, overlay);
  const baseStatMods = effectiveData.statModifiers ?? [];
  const hasEquipment = getComponent(state, entityId, ComponentType.Equipment) !== undefined;
  const hasFeatModsAlready = baseStatMods.some((m) => (m.sourcePath ?? '').startsWith(DND35E_TAG_PREFIX.Feat));
  const hasUnhydratedFeats = !hasFeatModsAlready && (effectiveData.feats ?? []).length > 0;
  const evalResult = hasEquipment || hasUnhydratedFeats ? evaluateDnD35eEntityDAG(state, entityId) : undefined;
  const fallbackSize = resolveEffectiveSizeCategory(
    effectiveData.sizeCategory,
    baseStatMods.filter((m) => m.targetStat === 'size')
  ).sizeCategory;
  const effectiveSize: CreatureSizeCategory = evalResult?.dagResult.effectiveSize ?? fallbackSize;
  const sizeMetrics = SIZE_METRICS[effectiveSize];
  const facing = facingOverride ?? pos?.facing;
  const dims = resolveEntityBaseFootprintDimensions(
    effectiveSize,
    effectiveData.footprint,
    effectiveData.footprintsBySize,
    facing
  );

  const combinedTags = new Set<string>([...rawTags, ...(overlay?.grantedTags ?? []), ...(evalResult?.selfTags ?? [])]);
  const isIncorporeal =
    effectiveData.subtypes?.includes('incorporeal') === true ||
    combinedTags.has(`${DND35E_TAG_PREFIX.Subtype}incorporeal`) ||
    combinedTags.has(DND35E_TRAIT_TAG.Incorporeal);
  const isFlying =
    (effectiveData.movementModes?.fly ?? actorComp?.movementModes?.fly ?? 0) > 0 ||
    combinedTags.has('condition:flying');
  const isCompletelyFillingSpace =
    effectiveData.isCompletelyFillingSpace === true || combinedTags.has(DND35E_TRAIT_TAG.FillsSpace);

  return {
    baseWidth: dims.width,
    baseHeight: dims.height,
    sizeRankIndex: sizeMetrics.rankIndex,
    naturalReachTiles: Math.floor(sizeMetrics.naturalReachTallFt / FEET_PER_GRID_SQUARE),
    canShareTile: sizeMetrics.canShareTileWithMedium,
    subTileScale: SUB_TILE_SCALE_BY_SIZE[effectiveSize],
    isHelpless,
    isIncorporeal,
    isFlying,
    isCompletelyFillingSpace
  };
}

/**
 * Synchronizes an actor's `PositionComponent` footprint, size rank, sharing flag, and sub-tile visual scale
 * from its current effective size (updating `spatialIndex` automatically).
 *
 * @param state Current GameState.
 * @param entityId Entity to synchronize.
 * @returns Updated GameState.
 */
export function syncDnD35eActorSpatialFootprint(state: GameState, entityId: EntityId): GameState {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return state;

  const profile = resolveDnD35eActorSpatialProfile(state, entityId, pos.facing);
  const baseWidth = profile.baseWidth;
  const baseHeight = profile.baseHeight;
  const canSqueezeNow = baseWidth >= 2 || baseHeight >= 2;
  const keepSqueezed = pos.isSqueezing === true && canSqueezeNow;

  const nextWidth = keepSqueezed
    ? Math.max(Math.ceil(baseWidth / 2), Math.min(pos.footprintWidth ?? baseWidth, baseWidth))
    : baseWidth;
  const nextHeight = keepSqueezed
    ? Math.max(Math.ceil(baseHeight / 2), Math.min(pos.footprintHeight ?? baseHeight, baseHeight))
    : baseHeight;
  const isSqueezing = keepSqueezed && (nextWidth < baseWidth || nextHeight < baseHeight);

  if (
    (pos.footprintWidth ?? 1) === nextWidth &&
    (pos.footprintHeight ?? 1) === nextHeight &&
    Boolean(pos.isSqueezing) === isSqueezing &&
    (pos.sizeRankIndex ?? 0) === profile.sizeRankIndex &&
    Boolean(pos.canShareTile) === profile.canShareTile &&
    (pos.subTileScale ?? 1) === profile.subTileScale
  ) {
    return state;
  }

  const isMultiTile = nextWidth > 1 || nextHeight > 1;
  const nextPos: PositionComponent = {
    type: ComponentType.Position,
    x: pos.x,
    y: pos.y,
    ...(isMultiTile ? { footprintWidth: nextWidth, footprintHeight: nextHeight } : {}),
    ...(baseWidth !== baseHeight && pos.facing !== undefined ? { facing: pos.facing } : {}),
    ...(isSqueezing ? { isSqueezing: true } : {}),
    ...(profile.sizeRankIndex !== 0 ? { sizeRankIndex: profile.sizeRankIndex } : {}),
    ...(profile.canShareTile ? { canShareTile: true } : {}),
    ...(profile.subTileScale !== 1 ? { subTileScale: profile.subTileScale } : {})
  };

  return addComponent(state, entityId, nextPos);
}

/** Resolved melee reach envelope in feet for an actor (natural reach + weapon reach band). */
export interface ActorMeleeReachBand {
  readonly naturalReachFt: number;
  readonly maxReachFt: number;
  readonly strikesAdjacent: boolean;
}

/**
 * Canonical SPOC resolver for an actor's melee reach band (`naturalReachFt`, weapon-extended `maxReachFt`,
 * and whether adjacent 5-ft squares can be threatened/struck).
 *
 * @param state Current `GameState`.
 * @param actorId Actor `EntityId`.
 * @param precomputedEval Optional pre-evaluated DAG result to avoid redundant evaluation.
 * @param options Optional flags (`primaryStrikeOnly` for Charge primary strike reach band).
 * @returns Resolved `ActorMeleeReachBand`.
 */
export function resolveActorMeleeReachBand(
  state: Readonly<GameState>,
  actorId: EntityId,
  precomputedEval?: ReturnType<typeof evaluateDnD35eEntityDAG>,
  options?: { readonly primaryStrikeOnly?: boolean | undefined }
): ActorMeleeReachBand {
  const evalRes = precomputedEval ?? evaluateDnD35eEntityDAG(state as GameState, actorId);
  const dndData = evalRes?.dndData ?? getDnD35EntityData(state as GameState, actorId);
  const effectiveSize: CreatureSizeCategory = evalRes?.dagResult.effectiveSize ?? dndData.sizeCategory ?? 'medium';
  const metrics = SIZE_METRICS[effectiveSize] ?? SIZE_METRICS.medium;
  const isLongAnatomy = dndData.anatomyBodyPlan === 'quadruped' || dndData.anatomyBodyPlan === 'serpentine';
  const baseNaturalReachFt = isLongAnatomy ? metrics.naturalReachLongFt : metrics.naturalReachTallFt;
  const allModifiers = evalRes?.statModifiers ?? dndData.statModifiers ?? [];
  const naturalReachBonusFt = resolveTypedModifiers(
    allModifiers.filter((m) => m.targetStat === 'natural_weapon_reach'),
    { selfTags: evalRes?.selfTags ?? [] }
  );
  const naturalReachFt = Math.max(0, baseNaturalReachFt + naturalReachBonusFt);

  const strikes = evalRes?.attackRoutine.strikes ?? [];
  if (strikes.length === 0) {
    return { naturalReachFt, maxReachFt: naturalReachFt, strikesAdjacent: true };
  }
  if (options?.primaryStrikeOnly) {
    const primary = strikes[0]!;
    const maxReachFt =
      naturalReachFt === 0
        ? primary.strikesAdjacent === false
          ? FEET_PER_GRID_SQUARE
          : 0
        : Math.max(naturalReachFt, primary.reachFt ?? naturalReachFt);
    return {
      naturalReachFt,
      maxReachFt,
      strikesAdjacent: primary.strikesAdjacent ?? true
    };
  }
  let maxReachFt = naturalReachFt;
  let strikesAdjacent = false;
  for (const s of strikes) {
    const sReach =
      naturalReachFt === 0
        ? s.strikesAdjacent === false
          ? FEET_PER_GRID_SQUARE
          : 0
        : Math.max(naturalReachFt, s.reachFt ?? naturalReachFt);
    if (sReach > maxReachFt) maxReachFt = sReach;
    if (s.strikesAdjacent !== false) strikesAdjacent = true;
  }
  return { naturalReachFt, maxReachFt, strikesAdjacent };
}

/**
 * Pure melee band check (`distFt <= maxReachFt`, plus adjacent 5-ft dead-zone check for pure reach weapons).
 *
 * @param distFt Distance in feet between attacker and target footprints.
 * @param band Resolved `ActorMeleeReachBand`.
 * @returns `true` if `distFt` falls within the legal melee strike/threat band.
 */
export function isWithinMeleeReachBand(distFt: number, band: ActorMeleeReachBand): boolean {
  if (band.maxReachFt <= 0) return distFt === 0;
  if (distFt > band.maxReachFt) return false;
  if (!band.strikesAdjacent && distFt <= FEET_PER_GRID_SQUARE) return false;
  return true;
}

/**
 * Canonical 3D footprint-to-footprint melee reach check between `attackerId` and `targetId`.
 *
 * @param state Current `GameState`.
 * @param attackerId Attacking or threatening entity ID.
 * @param targetId Target entity ID.
 * @param precomputedAttackerEval Optional pre-evaluated attacker DAG result.
 * @param options Optional flags (`primaryStrikeOnly` or explicit `targetPosOverride` for move-step checks).
 * @returns Reach check result `{ inReach, distanceFt, band }`.
 */
export function isTargetWithinMeleeReach(
  state: Readonly<GameState>,
  attackerId: EntityId,
  targetId: EntityId,
  precomputedAttackerEval?: ReturnType<typeof evaluateDnD35eEntityDAG>,
  options?: {
    readonly primaryStrikeOnly?: boolean | undefined;
    readonly strikeReachFtOverride?: number | undefined;
    readonly strikesAdjacentOverride?: boolean | undefined;
    readonly targetPosOverride?:
      { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  }
): { readonly inReach: boolean; readonly distanceFt: number; readonly band: ActorMeleeReachBand } {
  const band: ActorMeleeReachBand =
    options?.strikeReachFtOverride !== undefined
      ? {
          naturalReachFt: options.strikeReachFtOverride,
          maxReachFt: options.strikeReachFtOverride,
          strikesAdjacent: options.strikesAdjacentOverride ?? true
        }
      : resolveActorMeleeReachBand(state, attackerId, precomputedAttackerEval, {
          primaryStrikeOnly: options?.primaryStrikeOnly
        });
  const atkPos = getComponent(state as GameState, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const tgtPos = getComponent(state as GameState, targetId, ComponentType.Position) as PositionComponent | undefined;
  const targetX = options?.targetPosOverride?.x ?? tgtPos?.x;
  const targetY = options?.targetPosOverride?.y ?? tgtPos?.y;
  const targetZ = options?.targetPosOverride?.z ?? tgtPos?.z ?? 0;
  if (!atkPos || targetX === undefined || targetY === undefined) {
    return { inReach: false, distanceFt: Infinity, band };
  }
  const hDistFt = measureFootprintToFootprintDistanceFt(
    atkPos.x,
    atkPos.y,
    atkPos.footprintWidth ?? 1,
    atkPos.footprintHeight ?? 1,
    targetX,
    targetY,
    tgtPos?.footprintWidth ?? 1,
    tgtPos?.footprintHeight ?? 1
  );
  const feetPerZ = state.campaign.rules.map.feetPerZLevel ?? FEET_PER_GRID_SQUARE;
  const dzFt = Math.abs((atkPos.z ?? 0) - targetZ) * feetPerZ;
  const distanceFt = Math.max(hDistFt, dzFt);
  return { inReach: isWithinMeleeReachBand(distanceFt, band), distanceFt, band };
}
