import { ITEM_IDS_A_TO_H } from './system_content_item_ids_a_to_h.ts';
import { ITEM_IDS_I_TO_Z } from './system_content_item_ids_i_to_z.ts';

/** Canonical D&D 3.5e Item IDs loaded from `public/data/rulesets/dnd35e/items/<id>.json`. */
export const ITEM_IDS: ReadonlyArray<string> = [...ITEM_IDS_A_TO_H, ...ITEM_IDS_I_TO_Z];
