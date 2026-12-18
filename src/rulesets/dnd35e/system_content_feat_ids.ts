import { FEAT_IDS_A_TO_G } from './system_content_feat_ids_a_to_g.ts';
import { FEAT_IDS_H_TO_Q } from './system_content_feat_ids_h_to_q.ts';
import { FEAT_IDS_R_TO_Z } from './system_content_feat_ids_r_to_z.ts';

/** Canonical D&D 3.5e Feat IDs loaded from `public/data/rulesets/dnd35e/feats/<id>.json`. */
export const FEAT_IDS: ReadonlyArray<string> = [...FEAT_IDS_A_TO_G, ...FEAT_IDS_H_TO_Q, ...FEAT_IDS_R_TO_Z];
