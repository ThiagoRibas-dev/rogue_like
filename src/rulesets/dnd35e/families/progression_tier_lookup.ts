import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35ProgressionTier, DnD35RaceDefinition } from '../types/dnd35e_system.types.ts';

/** Canonical D&D 3.5e True Dragon age category tier index map (Wyrmling `1` .. Great Wyrm `12`). */
export const DRAGON_AGE_CATEGORY_INDEX_BY_ID: Readonly<Record<string, number>> = {
  wyrmling: 1,
  very_young: 2,
  young: 3,
  juvenile: 4,
  young_adult: 5,
  adult: 6,
  mature_adult: 7,
  old: 8,
  very_old: 9,
  ancient: 10,
  wyrm: 11,
  great_wyrm: 12
};

/**
 * Finds the highest age or size progression tier unlocked by a creature at `racialHdCount` Racial Hit Dice.
 *
 * @param raceDef Race definition containing optional `rhdProgression.tiers`.
 * @param racialHdCount Creature's Racial Hit Dice count.
 * @returns Matching `DnD35ProgressionTier`, or `undefined` when the race defines no progression tiers.
 */
export function resolveHighestDragonTierForHd(
  raceDef: DnD35RaceDefinition | undefined,
  racialHdCount: number
): DnD35ProgressionTier | undefined {
  const tiers = raceDef?.rhdProgression?.tiers ?? [];
  if (tiers.length === 0) return undefined;
  let best: DnD35ProgressionTier | undefined;
  for (const t of tiers) {
    if (t.hitDice <= racialHdCount && (!best || t.hitDice > best.hitDice)) {
      best = t;
    }
  }
  return best ?? tiers[0];
}

/**
 * Canonical SPOC resolver for an actor's active RHD progression tier (`DnD35ProgressionTier`).
 * Prefers explicit `dndData.ageCategoryId` when valid, otherwise resolves the highest unlocked tier
 * matching the creature's Racial Hit Dice count (`rhdProgression.tiers`).
 *
 * @param dndData Actor entity data slice containing `ageCategoryId` and `tracks`.
 * @param raceDef Optional race definition for the actor.
 * @param classesDict Optional class registry used to distinguish racial HD tracks from class tracks.
 * @returns Active `DnD35ProgressionTier`, or `undefined` when the race has no progression tiers.
 */
export function resolveActiveProgressionTier(
  dndData: Pick<DnD35EntityData, 'ageCategoryId' | 'tracks'>,
  raceDef: DnD35RaceDefinition | undefined,
  classesDict?: Readonly<Record<string, unknown>>
): DnD35ProgressionTier | undefined {
  const tiers = raceDef?.rhdProgression?.tiers;
  if (!tiers || tiers.length === 0) return undefined;
  if (dndData.ageCategoryId !== undefined) {
    const explicit = tiers.find((t) => t.tierId === dndData.ageCategoryId);
    if (explicit) return explicit;
  }
  const racialHdCount = (dndData.tracks ?? [])
    .filter(
      (t) =>
        t.trackCategory === 'racial_hd' ||
        t.trackId.startsWith('racial_') ||
        (classesDict !== undefined && classesDict[t.trackId] === undefined)
    )
    .reduce((sum, t) => sum + t.levels, 0);
  return resolveHighestDragonTierForHd(raceDef, Math.max(1, racialHdCount));
}
