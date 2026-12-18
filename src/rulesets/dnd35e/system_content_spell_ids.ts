// Auto-generated spell IDs catalog for D&D 3.5e system content.
import { SPELL_IDS_A_TO_B } from './system_content_spell_ids_a_to_b.ts';
import { SPELL_IDS_C_TO_H } from './system_content_spell_ids_c_to_h.ts';
import { SPELL_IDS_I_TO_Z } from './system_content_spell_ids_i_to_z.ts';

export const SPELL_IDS = [...SPELL_IDS_A_TO_B, ...SPELL_IDS_C_TO_H, ...SPELL_IDS_I_TO_Z] as const;

export type DnD35SpellId = (typeof SPELL_IDS)[number];
