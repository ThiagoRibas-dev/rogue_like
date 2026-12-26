/**
 * @file Pure leaf constants for D&D 3.5e Tome of Battle martial disciplines.
 * Extracted from `combat/initiator.ts` so `effect_bundle.ts` and ledger modules can
 * reference discipline key skills and preferred weapons without circular imports.
 */

import type { DnD35MartialDiscipline } from '../types/dnd35e_system.types.ts';

/** Canonical Tome of Battle mapping from martial discipline ID to its associated Key Skill ID. */
export const DISCIPLINE_KEY_SKILL_MAP: Readonly<Record<DnD35MartialDiscipline, string>> = {
  desert_wind: 'tumble',
  devoted_spirit: 'intimidate',
  diamond_mind: 'concentration',
  iron_heart: 'balance',
  setting_sun: 'sense_motive',
  shadow_hand: 'hide',
  stone_dragon: 'balance',
  tiger_claw: 'jump',
  white_raven: 'diplomacy'
};

/** Canonical Tome of Battle mapping from martial discipline ID to its preferred weapon IDs. */
export const DISCIPLINE_PREFERRED_WEAPONS_MAP: Readonly<Record<DnD35MartialDiscipline, ReadonlyArray<string>>> = {
  desert_wind: ['scimitar', 'light_mace', 'light_pick', 'spear', 'falchion'],
  devoted_spirit: ['falchion', 'greatclub', 'longsword', 'maul'],
  diamond_mind: ['rapier', 'shortspear', 'trident', 'bastard_sword', 'katana'],
  iron_heart: ['bastard_sword', 'dwarven_waraxe', 'longsword', 'two_bladed_sword'],
  setting_sun: ['short_sword', 'quarterstaff', 'nunchaku', 'unarmed_strike'],
  shadow_hand: ['dagger', 'short_sword', 'sai', 'siangham', 'unarmed_strike', 'spiked_chain'],
  stone_dragon: ['greatsword', 'greataxe', 'heavy_mace', 'unarmed_strike'],
  tiger_claw: ['kukri', 'kama', 'handaxe', 'greataxe', 'claw', 'unarmed_strike'],
  white_raven: ['battleaxe', 'greatsword', 'halberd', 'longsword', 'warhammer']
};
