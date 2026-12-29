/**
 * @file Acyclic Tier 2 leaf SPOC resolving a class's canonical spell acquisition mode.
 * Shared across `progression/`, `magic/`, and `builder/` without circular imports.
 */

import type { DnD35ClassDefinition } from '../types/dnd35e_system.types.ts';

/** Canonical D&D 3.5e class spell acquisition mode. */
export type DnD35SpellAcquisitionMode =
  'none' | 'spellbook_scribed' | 'spontaneous_known' | 'prayerbook_full_list' | 'spontaneous_full_list';

/**
 * Resolves the canonical spell acquisition mode for a class definition.
 *
 * @param classDef Optional class definition.
 * @returns Canonical `DnD35SpellAcquisitionMode`.
 */
export function resolveClassSpellAcquisitionMode(
  classDef: Pick<DnD35ClassDefinition, 'castingMode' | 'castingTradition' | 'spellAcquisitionMode'> | undefined
): DnD35SpellAcquisitionMode {
  if (!classDef || classDef.castingMode === 'none' || classDef.castingTradition === 'none') {
    return 'none';
  }
  if (classDef.spellAcquisitionMode && classDef.spellAcquisitionMode !== 'none') {
    return classDef.spellAcquisitionMode;
  }
  if (classDef.castingTradition === 'divine' && classDef.castingMode === 'prepared') {
    return 'prayerbook_full_list';
  }
  if (classDef.castingMode === 'spontaneous') {
    return 'spontaneous_known';
  }
  return 'spellbook_scribed';
}
