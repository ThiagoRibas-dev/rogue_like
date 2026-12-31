/**
 * @file Single Point of Contact (SPOC) for positive/negative energy affinity inversion.
 * Determines whether an actor is healed by negative energy and harmed by positive energy
 * (e.g., Undead, *Tomb-Tainted Soul*, *Acererak*'s vestige grant).
 */

import { DND35E_CREATURE_TYPE_TAG } from '../constants/protocol_keys.constants.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';

/**
 * Returns `true` when an actor has negative-energy affinity:
 * - healed by `negative` energy damage (e.g. *Inflict*, *Harm*, negative bursts)
 * - harmed by positive-energy `healing` spells with `invertsForUndead: true` (e.g. *Cure*, *Heal*)
 */
export function hasNegativeEnergyAffinity(
  dndData: Pick<DnD35EntityData, 'creatureType'>,
  selfTags: ReadonlyArray<string>
): boolean {
  return (
    dndData.creatureType === 'undead' ||
    selfTags.includes(DND35E_CREATURE_TYPE_TAG.Undead) ||
    selfTags.includes('undead') ||
    selfTags.includes('negative_energy_affinity') ||
    selfTags.includes('healed_by_negative_energy')
  );
}
