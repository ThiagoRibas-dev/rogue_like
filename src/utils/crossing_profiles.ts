/**
 * @file Single-point behavioral profile table for Tier 1 `CrossingKind` entities.
 * Placed in `src/utils/` so `src/map/`, `src/systems/`, and `src/rulesets/` all import downward cleanly.
 */

import type { CrossingKind } from '../types/components.types.ts';

/** Orthogonal render, traversal, chemistry, expiry, and rigging traits for a `CrossingKind`. */
export interface CrossingBehaviorProfile {
  readonly kind: CrossingKind;
  readonly glyph: string;
  readonly fg: string;
  readonly bg: string;
  readonly defaultTraversalCost: number;
  readonly blocksCharge: boolean;
  readonly extraChemistryTags: ReadonlyArray<string>;
  readonly extinguishableByChemistry: boolean;
  readonly expiryMessage: string;
  readonly defaultMaxRigRangeTiles: number;
  readonly requiresAnchorCheck: boolean;
}

/** Exhaustive behavioral profile table keyed by `CrossingKind`. */
export const CROSSING_BEHAVIOR_PROFILES: Readonly<Record<CrossingKind, CrossingBehaviorProfile>> = {
  bridge: {
    kind: 'bridge',
    glyph: '=',
    fg: '#d35400',
    bg: '#3e2723',
    defaultTraversalCost: 1,
    blocksCharge: false,
    extraChemistryTags: [],
    extinguishableByChemistry: false,
    expiryMessage: 'The temporary bridge collapses and gives way!',
    defaultMaxRigRangeTiles: 4,
    requiresAnchorCheck: true
  },
  rope_line: {
    kind: 'rope_line',
    glyph: '-',
    fg: '#f39c12',
    bg: 'transparent',
    defaultTraversalCost: 2,
    blocksCharge: true,
    extraChemistryTags: [],
    extinguishableByChemistry: false,
    expiryMessage: 'The rope line snaps and gives way!',
    defaultMaxRigRangeTiles: 4,
    requiresAnchorCheck: true
  },
  ladder_span: {
    kind: 'ladder_span',
    glyph: 'H',
    fg: '#e67e22',
    bg: 'transparent',
    defaultTraversalCost: 2,
    blocksCharge: true,
    extraChemistryTags: [],
    extinguishableByChemistry: false,
    expiryMessage: 'The ladder span shifts and gives way!',
    defaultMaxRigRangeTiles: 2,
    requiresAnchorCheck: false
  },
  frozen_surface: {
    kind: 'frozen_surface',
    glyph: '~',
    fg: '#a8e6cf',
    bg: '#1b4f72',
    defaultTraversalCost: 2,
    blocksCharge: true,
    extraChemistryTags: ['ice'],
    extinguishableByChemistry: true,
    expiryMessage: 'The frozen ice sheet thaws and gives way!',
    defaultMaxRigRangeTiles: 4,
    requiresAnchorCheck: false
  }
};

/** Resolves the behavioral profile for a `CrossingKind`. */
export function resolveCrossingBehaviorProfile(kind: CrossingKind): CrossingBehaviorProfile {
  return CROSSING_BEHAVIOR_PROFILES[kind];
}
