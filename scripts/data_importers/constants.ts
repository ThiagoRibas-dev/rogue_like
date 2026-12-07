import { loadImporterTranslationTable } from './table_loader.ts';

const nethackTable = loadImporterTranslationTable('nethack');
const incursionTable = loadImporterTranslationTable('incursion');

/** Color mappings for NetHack (loaded declaratively from `tables/nethack.json`). */
export const NETHACK_COLOR_MAP: Record<string, string> = nethackTable.colors;

/** Glyph mappings for NetHack Monster Classes (loaded declaratively from `tables/nethack.json`). */
export const NETHACK_GLYPH_MAP: Record<string, string> = nethackTable.glyphs;

/** NetHack materials to engine tags (loaded declaratively from `tables/nethack.json`). */
export const NETHACK_MATERIAL_MAP: Record<string, string[]> = nethackTable.materials;

/** NetHack flags to engine tags (loaded declaratively from `tables/nethack.json`). */
export const NETHACK_FLAG_MAP: Record<string, string[]> = nethackTable.flags;

/** Color mappings for Incursion (loaded declaratively from `tables/incursion.json`). */
export const INCURSION_COLOR_MAP: Record<string, string> = incursionTable.colors;

/** Incursion flags to engine tags (loaded declaratively from `tables/incursion.json`). */
export const INCURSION_FLAG_MAP: Record<string, string[]> = incursionTable.flags;

/** Incursion materials to tags (loaded declaratively from `tables/incursion.json`). */
export const INCURSION_MATERIAL_MAP: Record<string, string[]> = incursionTable.materials;
