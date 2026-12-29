/**
 * @file Acyclic Tier 2 scaling range calculator SPOC for spells, psionic powers, and alternate magic.
 */

import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';

/** Canonical D&D 3.5e range band identifiers. */
export type DnD35RangeBand = 'personal' | 'touch' | 'close' | 'medium' | 'long' | 'fixed_ft' | 'unlimited' | 'self';

const CLOSE_BASE_FT = 25;
const CLOSE_PER_TWO_LEVELS_FT = 5;
const MEDIUM_BASE_FT = 100;
const MEDIUM_PER_LEVEL_FT = 10;
const LONG_BASE_FT = 400;
const LONG_PER_LEVEL_FT = 40;
const DEFAULT_FIXED_FT = 30;

/**
 * Computes effective range in feet for a D&D 3.5e range band at `casterOrManifesterLevel`.
 *
 * @param rangeType Range band identifier.
 * @param casterOrManifesterLevel Effective CL or ML (clamped to `>= 0` or `>= 1` per formula).
 * @param fixedRangeFt Explicit range in feet for `'fixed_ft'` bands.
 * @returns Range in feet (`0` for `'personal'` / `'self'`).
 */
export function computeScalingRangeFt(
  rangeType: DnD35RangeBand | string,
  casterOrManifesterLevel: number,
  fixedRangeFt?: number | undefined
): number {
  const lvl = Math.max(1, casterOrManifesterLevel);
  switch (rangeType) {
    case 'personal':
    case 'self':
      return 0;
    case 'touch':
      return FEET_PER_GRID_SQUARE;
    case 'close':
      return CLOSE_BASE_FT + Math.floor(lvl / 2) * CLOSE_PER_TWO_LEVELS_FT;
    case 'medium':
      return MEDIUM_BASE_FT + lvl * MEDIUM_PER_LEVEL_FT;
    case 'long':
    case 'unlimited':
      return LONG_BASE_FT + lvl * LONG_PER_LEVEL_FT;
    case 'fixed_ft':
      return fixedRangeFt ?? DEFAULT_FIXED_FT;
    default:
      return fixedRangeFt ?? CLOSE_BASE_FT;
  }
}

/**
 * Computes effective range in 5-ft grid tiles (`0` for personal/self, minimum `1` otherwise).
 *
 * @param rangeType Range band identifier.
 * @param casterOrManifesterLevel Effective CL or ML.
 * @param fixedRangeFt Explicit range in feet for `'fixed_ft'` bands.
 * @param rangeMultiplier Optional metamagic range multiplier (default `1`).
 * @returns Range in grid squares.
 */
export function computeScalingRangeTiles(
  rangeType: DnD35RangeBand | string,
  casterOrManifesterLevel: number,
  fixedRangeFt?: number | undefined,
  rangeMultiplier = 1
): number {
  if (rangeType === 'personal' || rangeType === 'self') return 0;
  if (rangeType === 'touch') return 1;
  const ft = computeScalingRangeFt(rangeType, casterOrManifesterLevel, fixedRangeFt);
  return Math.max(1, Math.floor((ft * rangeMultiplier) / FEET_PER_GRID_SQUARE));
}
