/**
 * @file Single-point behavioral profile table for packed Tier 1 cellular fluids.
 * Indexed directly by `FluidKindCode` for zero-allocation O(1) lookups in physics & catch-up loops.
 */

import {
  FluidKindCode,
  MAGMA_SOURCE_TEMP_C,
  OIL_IGNITION_TEMP_C,
  WATER_BOIL_TEMP_C,
  WATER_FREEZE_TEMP_C,
  type FluidKind
} from '../constants/world_chunk.constants.ts';

/** Contact fire damage dealt per tick to actors standing in active magma cells. */
const MAGMA_CONTACT_DAMAGE = 10;

/** Horizontal hydrostatic equalization cadence (in turns) for viscous fluids (magma, mud). */
const VISCOUS_FLUID_EQUALIZATION_INTERVAL_TURNS = 2;

/** Contact damage descriptor applied to actors standing in a hazardous fluid cell. */
export interface FluidContactDamageSpec {
  readonly amount: number;
  readonly tags: ReadonlyArray<string>;
}

/** Orthogonal behavioral traits governing cellular flow, thermal anchoring, evaporation, and phase transitions. */
export interface FluidBehaviorProfile {
  readonly kind: FluidKind;
  readonly code: FluidKindCode;
  readonly anchoredSourceTempC?: number | undefined;
  readonly equalizationIntervalTurns: number;
  readonly evaporatesWhenShallow: boolean;
  readonly contactDamage?: FluidContactDamageSpec | undefined;
  readonly freezeTempC?: number | undefined;
  readonly boilTempC?: number | undefined;
  readonly ignitionTempC?: number | undefined;
  readonly solidifiesWithFluid?: FluidKind | undefined;
}

/** Exhaustive behavioral profile table keyed by `FluidKind`. */
export const FLUID_BEHAVIOR_PROFILES: Readonly<Record<FluidKind, FluidBehaviorProfile>> = {
  none: {
    kind: 'none',
    code: FluidKindCode.None,
    equalizationIntervalTurns: 1,
    evaporatesWhenShallow: false
  },
  water: {
    kind: 'water',
    code: FluidKindCode.Water,
    equalizationIntervalTurns: 1,
    evaporatesWhenShallow: true,
    freezeTempC: WATER_FREEZE_TEMP_C,
    boilTempC: WATER_BOIL_TEMP_C,
    solidifiesWithFluid: 'magma'
  },
  magma: {
    kind: 'magma',
    code: FluidKindCode.Magma,
    anchoredSourceTempC: MAGMA_SOURCE_TEMP_C,
    equalizationIntervalTurns: VISCOUS_FLUID_EQUALIZATION_INTERVAL_TURNS,
    evaporatesWhenShallow: false,
    contactDamage: { amount: MAGMA_CONTACT_DAMAGE, tags: ['fire', 'magma'] }
  },
  oil: {
    kind: 'oil',
    code: FluidKindCode.Oil,
    equalizationIntervalTurns: 1,
    evaporatesWhenShallow: true,
    ignitionTempC: OIL_IGNITION_TEMP_C
  },
  mud: {
    kind: 'mud',
    code: FluidKindCode.Mud,
    equalizationIntervalTurns: VISCOUS_FLUID_EQUALIZATION_INTERVAL_TURNS,
    evaporatesWhenShallow: false
  }
};

/** O(1) numeric lookup table indexed directly by `FluidKindCode` (`0..4`). */
export const FLUID_BEHAVIOR_PROFILES_BY_CODE: ReadonlyArray<FluidBehaviorProfile | undefined> = [
  FLUID_BEHAVIOR_PROFILES.none,
  FLUID_BEHAVIOR_PROFILES.water,
  FLUID_BEHAVIOR_PROFILES.magma,
  FLUID_BEHAVIOR_PROFILES.oil,
  FLUID_BEHAVIOR_PROFILES.mud
];

/** Resolves the behavioral profile for a named `FluidKind`. */
export function resolveFluidBehaviorProfile(kind: FluidKind): FluidBehaviorProfile {
  return FLUID_BEHAVIOR_PROFILES[kind];
}

/** Resolves the behavioral profile for a packed numeric `FluidKindCode` in O(1). */
export function resolveFluidBehaviorProfileByCode(code: number): FluidBehaviorProfile | undefined {
  return FLUID_BEHAVIOR_PROFILES_BY_CODE[code];
}
