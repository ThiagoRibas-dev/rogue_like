/**
 * @file Canonical Tier-1 Console structural material hardness and HP-per-inch lookup registry (`M219`).
 * Eliminates inline material table duplication between `ecs_item_promoter.ts` and `ecs_spawner.ts`.
 */

/** Default structural hardness ratings by material identifier. */
export const DEFAULT_MATERIAL_HARDNESS: Readonly<Record<string, number>> = {
  paper: 0,
  cloth: 0,
  rope: 0,
  glass: 1,
  ice: 0,
  leather: 2,
  hide: 2,
  wood: 5,
  darkwood: 5,
  stone: 8,
  iron: 10,
  steel: 10,
  cold_iron: 10,
  alchemical_silver: 8,
  silver: 8,
  mithral: 15,
  adamantine: 20
};

/** Default structural hit points per inch of thickness by material identifier. */
export const DEFAULT_MATERIAL_HP_PER_INCH: Readonly<Record<string, number>> = {
  paper: 2,
  cloth: 2,
  rope: 2,
  glass: 1,
  ice: 3,
  leather: 5,
  hide: 5,
  wood: 10,
  darkwood: 10,
  stone: 15,
  iron: 30,
  steel: 30,
  cold_iron: 30,
  alchemical_silver: 10,
  silver: 10,
  mithral: 30,
  adamantine: 40
};

/** Fallback hardness when an unrecognized material ID is specified without override. */
export const FALLBACK_MATERIAL_HARDNESS = 5 as const;

/** Fallback HP per inch when an unrecognized material ID is specified without override. */
export const FALLBACK_MATERIAL_HP_PER_INCH = 10 as const;

/**
 * Resolves canonical structural hardness and max HP for an item or entity material declaration.
 *
 * @param materialId Material identifier (e.g. `'wood'`, `'mithral'`, `'adamantine'`).
 * @param thicknessInches Thickness in inches.
 * @param hardnessOverride Optional explicit hardness override.
 * @param maxHpOverride Optional explicit max HP override.
 * @returns Resolved `{ hardness, maxHp }`.
 */
export function resolveStructuralMaterialDurability(
  materialId: string,
  thicknessInches: number,
  hardnessOverride?: number,
  maxHpOverride?: number
): { readonly hardness: number; readonly maxHp: number } {
  const hpPerInch = DEFAULT_MATERIAL_HP_PER_INCH[materialId] ?? FALLBACK_MATERIAL_HP_PER_INCH;
  const maxHp = maxHpOverride ?? Math.max(1, Math.round(thicknessInches * hpPerInch));
  const hardness = hardnessOverride ?? DEFAULT_MATERIAL_HARDNESS[materialId] ?? FALLBACK_MATERIAL_HARDNESS;
  return { hardness, maxHp };
}
