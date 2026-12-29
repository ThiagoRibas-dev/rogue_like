/**
 * @file Compatibility wrapper delegating True Dragon synthesis to generic `synthesizeRaceFromProgressionTier`.
 */

import type { DnD35Archetype, DnD35CreatureTypeEngine, DnD35RaceDefinition } from '../types/dnd35e_system.types.ts';
import { synthesizeRaceFromProgressionTier } from './tiered_race_synthesizer.ts';

/**
 * Synthesizes a True Dragon `DnD35Archetype` from a unified `DnD35RaceDefinition` and age tier.
 */
export function synthesizeDragonFromRaceTier(
  dragonRace: DnD35RaceDefinition,
  ageCategoryId: string,
  creatureTypeEngine?: DnD35CreatureTypeEngine | undefined
): DnD35Archetype {
  return synthesizeRaceFromProgressionTier(dragonRace, ageCategoryId, creatureTypeEngine);
}

/**
 * Synthesizes a canonical SRD True Dragon Archetype from a unified `races` registry or system content dictionary.
 */
export function synthesizeTrueDragonArchetype(
  familiesOrRaces: Record<string, unknown>,
  varietyId: string,
  ageCategoryId: string
): DnD35Archetype {
  const asRecord = familiesOrRaces as Record<string, unknown>;
  const racesMap =
    (asRecord['races'] as Record<string, DnD35RaceDefinition> | undefined) ??
    (asRecord[`dragon_${varietyId}`] !== undefined ? (asRecord as Record<string, DnD35RaceDefinition>) : undefined);
  const ctMap = asRecord['creatureTypes'] as Record<string, DnD35CreatureTypeEngine> | undefined;

  const dragonRace = racesMap?.[`dragon_${varietyId}`];
  if (dragonRace && (dragonRace.rhdProgression?.tiers.length ?? 0) > 0) {
    return synthesizeRaceFromProgressionTier(dragonRace, ageCategoryId, ctMap?.[dragonRace.creatureType]);
  }
  throw new Error(`Dragon race "dragon_${varietyId}" not found or lacks progression tiers.`);
}
