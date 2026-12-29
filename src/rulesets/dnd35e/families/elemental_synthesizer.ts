/**
 * @file Compatibility wrapper delegating Elemental synthesis to generic `synthesizeRaceFromProgressionTier`.
 */

import type { DnD35Archetype, DnD35CreatureTypeEngine, DnD35RaceDefinition } from '../types/dnd35e_system.types.ts';
import { synthesizeRaceFromProgressionTier } from './tiered_race_synthesizer.ts';

/**
 * Synthesizes an Elemental `DnD35Archetype` from a unified `DnD35RaceDefinition` and size step tier.
 */
export function synthesizeElementalFromRaceTier(
  elementalRace: DnD35RaceDefinition,
  stepId: string,
  creatureTypeEngine?: DnD35CreatureTypeEngine | undefined
): DnD35Archetype {
  return synthesizeRaceFromProgressionTier(elementalRace, stepId, creatureTypeEngine);
}

/**
 * Synthesizes an SRD Elemental Archetype from a unified `races` registry or system content dictionary.
 */
export function synthesizeElementalArchetype(
  familiesOrRaces: Record<string, unknown>,
  elementId: 'air' | 'earth' | 'fire' | 'water',
  stepId: string
): DnD35Archetype {
  const asRecord = familiesOrRaces as Record<string, unknown>;
  const racesMap =
    (asRecord['races'] as Record<string, DnD35RaceDefinition> | undefined) ??
    (asRecord[`elemental_${elementId}`] !== undefined ? (asRecord as Record<string, DnD35RaceDefinition>) : undefined);
  const ctMap = asRecord['creatureTypes'] as Record<string, DnD35CreatureTypeEngine> | undefined;

  const elementalRace = racesMap?.[`elemental_${elementId}`];
  if (elementalRace && (elementalRace.rhdProgression?.tiers.length ?? 0) > 0) {
    return synthesizeRaceFromProgressionTier(elementalRace, stepId, ctMap?.[elementalRace.creatureType]);
  }
  throw new Error(`Elemental race "elemental_${elementId}" not found or lacks progression tiers.`);
}
