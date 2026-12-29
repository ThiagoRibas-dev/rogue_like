/**
 * @file Acyclic Tier 2 leaf SPOC classifying D&D 3.5e items by role (weapon / armor / shield / consumable / accessory).
 */

/** Canonical D&D 3.5e item role classification used by DAG, equipment, spells, invariants, and UI projection. */
export interface DnD35ItemRoleClassification {
  readonly isWeapon: boolean;
  readonly isArmor: boolean;
  readonly isShield: boolean;
  readonly isArmorOrShield: boolean;
  readonly isConsumable: boolean;
  readonly uiCategory: 'weapon' | 'armor' | 'consumable' | 'accessory';
}

/**
 * Classifies a D&D 3.5e item definition (and optional equipment slot ID) into canonical roles.
 *
 * @param def Optional item definition or lightweight structural subset.
 * @param slot Optional equipped slot identifier (`'main_hand'`, `'off_hand'`, `'torso'`, etc.).
 * @returns Canonical `DnD35ItemRoleClassification`.
 */
export function classifyDnD35eItemRole(
  def:
    | {
        readonly category?: string | undefined;
        readonly armorStats?:
          { readonly armorCategory?: string | undefined; readonly armorBonus?: number | undefined } | undefined;
        readonly weaponStats?: unknown;
      }
    | undefined,
  slot?: string | undefined
): DnD35ItemRoleClassification {
  const armorCat = def?.armorStats?.armorCategory;
  const isShield = armorCat === 'shield' || armorCat === 'tower_shield';
  const isArmor =
    (armorCat !== undefined && !isShield) || def?.category === 'armor' || slot === 'torso' || slot === 'body';
  const isArmorOrShield = isArmor || isShield || def?.armorStats !== undefined;
  const isWeapon =
    def?.weaponStats !== undefined ||
    def?.category === 'weapon' ||
    slot === 'main_hand' ||
    slot === 'two_handed' ||
    (slot === 'off_hand' && !isShield);
  const isConsumable = def?.category === 'consumable';
  const uiCategory: DnD35ItemRoleClassification['uiCategory'] = isWeapon
    ? 'weapon'
    : isArmorOrShield
      ? 'armor'
      : isConsumable
        ? 'consumable'
        : 'accessory';

  return {
    isWeapon,
    isArmor,
    isShield,
    isArmorOrShield,
    isConsumable,
    uiCategory
  };
}
