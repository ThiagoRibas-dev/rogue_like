/**
 * @file Single-point pure behavioral profile resolver for Tier 1 `FieldDefinition` entries.
 * Reads strictly from declared `tags` and explicit schema fields — zero ID substring sniffing.
 */

import { COLD_FIELD_SOURCE_TEMP_C, FIRE_FIELD_SOURCE_TEMP_C } from '../constants/world_chunk.constants.ts';
import type { FieldDefinition, FieldStepHazard } from '../types/campaign/world.ts';

/** Orthogonal behavioral traits projected from a `FieldDefinition`. */
export interface FieldBehaviorProfile {
  readonly tags: ReadonlySet<string>;
  readonly isFireOrHeat: boolean;
  readonly isColdOrIce: boolean;
  readonly isOilOrFlammable: boolean;
  readonly isWaterOrLiquid: boolean;
  readonly isElectricity: boolean;
  readonly providesCampLight: boolean;
  readonly incineratesCorpse: boolean;
  readonly thermalEmitterTempC?: number | undefined;
  readonly stepHazard?: FieldStepHazard | undefined;
}

const EMPTY_FIELD_BEHAVIOR_PROFILE: FieldBehaviorProfile = {
  tags: new Set<string>(),
  isFireOrHeat: false,
  isColdOrIce: false,
  isOilOrFlammable: false,
  isWaterOrLiquid: false,
  isElectricity: false,
  providesCampLight: false,
  incineratesCorpse: false
};

/**
 * Projects a pure {@link FieldBehaviorProfile} strictly from a `FieldDefinition`'s declared
 * `tags` and explicit properties (zero field-ID substring fallbacks).
 *
 * @param def Campaign `FieldDefinition`, if declared.
 * @returns Resolved orthogonal behavioral profile.
 */
export function resolveFieldBehaviorProfile(def: FieldDefinition | undefined): FieldBehaviorProfile {
  if (!def) return EMPTY_FIELD_BEHAVIOR_PROFILE;

  const tags = new Set<string>(def.tags ?? []);
  const isFireOrHeat = tags.has('fire') || tags.has('heat') || tags.has('lava');
  const isColdOrIce = tags.has('cold') || tags.has('ice') || tags.has('frost');
  const isOilOrFlammable = tags.has('oil') || tags.has('flammable');
  const isWaterOrLiquid = tags.has('water') || tags.has('liquid');
  const isElectricity = tags.has('electricity') || tags.has('lightning');
  const providesCampLight = tags.has('camp_light') || tags.has('campfire') || isFireOrHeat;
  const incineratesCorpse = tags.has('incinerates_corpse') || isFireOrHeat;
  const thermalEmitterTempC = isFireOrHeat
    ? FIRE_FIELD_SOURCE_TEMP_C
    : isColdOrIce
      ? COLD_FIELD_SOURCE_TEMP_C
      : undefined;

  return {
    tags,
    isFireOrHeat,
    isColdOrIce,
    isOilOrFlammable,
    isWaterOrLiquid,
    isElectricity,
    providesCampLight,
    incineratesCorpse,
    ...(thermalEmitterTempC !== undefined ? { thermalEmitterTempC } : {}),
    ...(def.stepHazard !== undefined ? { stepHazard: def.stepHazard } : {})
  };
}

/**
 * Collects canonical chemistry tags for a field definition (its `id`, declared `tags`,
 * and implied family tags such as `'liquid'` for oil/water).
 */
export function collectFieldChemistryTags(fieldType: string, def: FieldDefinition | undefined): ReadonlyArray<string> {
  const profile = resolveFieldBehaviorProfile(def);
  const out = new Set<string>([fieldType, ...profile.tags]);
  if (profile.isFireOrHeat) out.add('fire');
  if (profile.isColdOrIce) out.add('cold');
  if (profile.isOilOrFlammable) out.add('oil');
  if (profile.isWaterOrLiquid) out.add('liquid');
  if (profile.isElectricity) out.add('electricity');
  return Array.from(out);
}

/**
 * Finds the first declared field ID in `fields` whose {@link FieldBehaviorProfile} satisfies `predicate`.
 */
export function findFieldIdByBehavior(
  fields: Readonly<Record<string, FieldDefinition>>,
  predicate: (profile: FieldBehaviorProfile, def: FieldDefinition) => boolean
): string | undefined {
  for (const def of Object.values(fields)) {
    if (predicate(resolveFieldBehaviorProfile(def), def)) {
      return def.id;
    }
  }
  return undefined;
}

/**
 * Finds the first declared fire/heat field ID in `fields`.
 */
export function findFireFieldId(fields: Readonly<Record<string, FieldDefinition>>): string | undefined {
  return findFieldIdByBehavior(fields, (profile) => profile.isFireOrHeat);
}
