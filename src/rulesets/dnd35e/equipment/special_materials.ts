import type { ItemDefinition } from '../../../types/campaign/item.ts';
import type { GameState } from '../../../types/game-state.types.ts';
import { isMaterialMetallic } from '../../../utils/material_registry.ts';
import { buildBypassTag, DR_BYPASS_KEY, MATERIAL_TAG_PREFIX } from '../constants/protocol_keys.constants.ts';
import { classifyDnD35eItemRole } from './item_role.ts';
import { dndFloor } from '../math/multipliers.ts';

/**
 * Canonical D&D 3.5e Special Material types from the Dungeon Master's Guide.
 */
export type SpecialMaterialType = 'mithral' | 'adamantine' | 'silver' | 'cold_iron' | 'darkwood';

/**
 * Armor weight categories used for Mithral category reduction and Adamantine innate DR.
 */
export type ArmorWeightCategory = 'light' | 'medium' | 'heavy' | 'shield';

/**
 * Computed mechanical adjustments granted by a special material (PRIM-5.1 / DMG p. 283-284).
 */
export interface MaterialEquipmentAdjustments {
  readonly effectiveArmorCategory?: ArmorWeightCategory | undefined;
  readonly maxDexBonusDelta: number;
  readonly acpReduction: number;
  readonly asfReductionPercent: number;
  readonly grantedDrAmount: number;
  readonly weaponDamagePenalty: number;
  readonly ignoresHardnessBelow: number;
  readonly weightMultiplier: number;
}

const MITHRAL_MAX_DEX_BONUS_DELTA = 2;
const MITHRAL_ACP_REDUCTION = 3;
const MITHRAL_ASF_REDUCTION_PERCENT = 10;
const DARKWOOD_ACP_REDUCTION = 2;
const HALF_WEIGHT_MULTIPLIER = 0.5;
const FULL_WEIGHT_MULTIPLIER = 1.0;
const ADAMANTINE_HARDNESS_THRESHOLD = 20;
const ADAMANTINE_LIGHT_DR = 1;
const ADAMANTINE_MEDIUM_DR = 2;
const ADAMANTINE_HEAVY_DR = 3;
const SILVER_WEAPON_DAMAGE_PENALTY = 1;

/**
 * Computes the exact mechanical stat adjustments for an item crafted from a Special Material.
 */
export function computeMaterialEquipmentStats(
  material: SpecialMaterialType,
  armorCategory?: ArmorWeightCategory
): MaterialEquipmentAdjustments {
  switch (material) {
    case 'mithral': {
      let effectiveCategory = armorCategory;
      if (armorCategory === 'heavy') {
        effectiveCategory = 'medium';
      } else if (armorCategory === 'medium') {
        effectiveCategory = 'light';
      }
      return {
        ...(effectiveCategory !== undefined ? { effectiveArmorCategory: effectiveCategory } : {}),
        maxDexBonusDelta: MITHRAL_MAX_DEX_BONUS_DELTA,
        acpReduction: MITHRAL_ACP_REDUCTION,
        asfReductionPercent: MITHRAL_ASF_REDUCTION_PERCENT,
        grantedDrAmount: 0,
        weaponDamagePenalty: 0,
        ignoresHardnessBelow: 0,
        weightMultiplier: HALF_WEIGHT_MULTIPLIER
      };
    }

    case 'adamantine': {
      let dr = 0;
      if (armorCategory === 'light') dr = ADAMANTINE_LIGHT_DR;
      else if (armorCategory === 'medium') dr = ADAMANTINE_MEDIUM_DR;
      else if (armorCategory === 'heavy') dr = ADAMANTINE_HEAVY_DR;

      return {
        ...(armorCategory !== undefined ? { effectiveArmorCategory: armorCategory } : {}),
        maxDexBonusDelta: 0,
        acpReduction: 1,
        asfReductionPercent: 0,
        grantedDrAmount: dr,
        weaponDamagePenalty: 0,
        ignoresHardnessBelow: ADAMANTINE_HARDNESS_THRESHOLD,
        weightMultiplier: FULL_WEIGHT_MULTIPLIER
      };
    }

    case 'silver':
      return {
        ...(armorCategory !== undefined ? { effectiveArmorCategory: armorCategory } : {}),
        maxDexBonusDelta: 0,
        acpReduction: 0,
        asfReductionPercent: 0,
        grantedDrAmount: 0,
        weaponDamagePenalty: SILVER_WEAPON_DAMAGE_PENALTY,
        ignoresHardnessBelow: 0,
        weightMultiplier: FULL_WEIGHT_MULTIPLIER
      };

    case 'cold_iron':
      return {
        ...(armorCategory !== undefined ? { effectiveArmorCategory: armorCategory } : {}),
        maxDexBonusDelta: 0,
        acpReduction: 0,
        asfReductionPercent: 0,
        grantedDrAmount: 0,
        weaponDamagePenalty: 0,
        ignoresHardnessBelow: 0,
        weightMultiplier: FULL_WEIGHT_MULTIPLIER
      };

    case 'darkwood':
      return {
        ...(armorCategory !== undefined ? { effectiveArmorCategory: armorCategory } : {}),
        maxDexBonusDelta: 0,
        acpReduction: DARKWOOD_ACP_REDUCTION,
        asfReductionPercent: 0,
        grantedDrAmount: 0,
        weaponDamagePenalty: 0,
        ignoresHardnessBelow: 0,
        weightMultiplier: HALF_WEIGHT_MULTIPLIER
      };
  }
}

/**
 * Applies special material physics and rules modifications to an item definition.
 */
export function applyMaterialPhysics(baseItem: ItemDefinition, material: SpecialMaterialType): ItemDefinition {
  const existingTags = baseItem.tags ?? [];
  const nextTags = Array.from(new Set([...existingTags, material, `${MATERIAL_TAG_PREFIX}${material}`]));
  let nextWeight = baseItem.weight;
  const nextEquippable = baseItem.equippable ? { ...baseItem.equippable } : undefined;

  switch (material) {
    case 'mithral':
      nextWeight = Math.max(1, dndFloor(baseItem.weight * HALF_WEIGHT_MULTIPLIER));
      nextTags.push('mithral_acp_reduce:3', 'mithral_max_dex_add:2', 'mithral_asf_reduce:10');
      break;

    case 'adamantine':
      nextTags.push(buildBypassTag(DR_BYPASS_KEY.Adamantine), buildBypassTag(DR_BYPASS_KEY.Hardness20));
      break;

    case 'silver':
      nextTags.push(buildBypassTag(DR_BYPASS_KEY.Silver));
      if (baseItem.category === 'weapon') {
        nextTags.push('weapon_damage_penalty:1');
      }
      break;

    case 'cold_iron':
      nextTags.push(buildBypassTag(DR_BYPASS_KEY.ColdIron));
      break;

    case 'darkwood':
      nextWeight = Math.max(1, dndFloor(baseItem.weight * HALF_WEIGHT_MULTIPLIER));
      nextTags.push('darkwood_acp_reduce:2');
      break;
  }

  return {
    ...baseItem,
    weight: nextWeight,
    tags: nextTags,
    ...(nextEquippable !== undefined ? { equippable: nextEquippable } : {})
  };
}

/** Input slice accepted by {@link resolveEffectiveArmorStats}. */
export interface EffectiveArmorStatsInput {
  readonly armorStats?:
    | {
        readonly armorCategory: 'light' | 'medium' | 'heavy' | 'shield' | 'tower_shield';
        readonly armorBonus: number;
        readonly maxDexBonus?: number | null | undefined;
        readonly armorCheckPenalty?: number | undefined;
        readonly arcaneSpellFailure?: number | undefined;
        readonly isMetal?: boolean | undefined;
      }
    | undefined;
  readonly specialMaterial?: string | undefined;
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly magicalProperties?:
    | {
        readonly enhancementBonus?: number | undefined;
        readonly isMasterwork?: boolean | undefined;
      }
    | undefined;
}

/** Resolved effective armor/shield statistics after applying special material and masterwork adjustments once. */
export interface EffectiveArmorStats {
  readonly armorCategory: 'light' | 'medium' | 'heavy' | 'shield' | 'tower_shield';
  readonly effectiveCategory: 'light' | 'medium' | 'heavy' | 'shield' | 'tower_shield';
  readonly armorBonus: number;
  readonly maxDexBonus: number | null;
  readonly armorCheckPenalty: number;
  readonly arcaneSpellFailure: number;
  readonly adamantineDrAmount: number;
  readonly isMetal: boolean;
}

/**
 * Canonical SPOC resolving effective armor/shield statistics (category downgrade, Max Dex, ACP, ASF,
 * and Adamantine DR) from raw base `armorStats` plus special material and masterwork status.
 * Never mutates the input item definition.
 */
export function resolveEffectiveArmorStats(
  itemDef: EffectiveArmorStatsInput,
  options?: {
    readonly permanentEnhancementBonus?: number | undefined;
    readonly materialOverride?: string | undefined;
    readonly state?: Readonly<GameState> | undefined;
  }
): EffectiveArmorStats | undefined {
  const armorStats = itemDef.armorStats;
  if (!armorStats) return undefined;

  const tags = itemDef.tags ?? [];
  const rawMat = options?.materialOverride ?? itemDef.specialMaterial;
  const isMithral = rawMat === 'mithral' || tags.includes('mithral') || tags.includes('material:mithral');
  const isAdamantine = rawMat === 'adamantine' || tags.includes('adamantine') || tags.includes('material:adamantine');
  const isDarkwood = rawMat === 'darkwood' || tags.includes('darkwood') || tags.includes('material:darkwood');
  const permanentEnh = options?.permanentEnhancementBonus ?? itemDef.magicalProperties?.enhancementBonus ?? 0;
  const isMasterwork =
    permanentEnh > 0 ||
    itemDef.magicalProperties?.isMasterwork === true ||
    rawMat === 'masterwork' ||
    tags.includes('masterwork');

  const isShield = classifyDnD35eItemRole({ armorStats }).isShield;
  const weightCat: ArmorWeightCategory = isShield
    ? 'shield'
    : armorStats.armorCategory === 'light' ||
        armorStats.armorCategory === 'medium' ||
        armorStats.armorCategory === 'heavy'
      ? armorStats.armorCategory
      : 'shield';

  let effectiveCategory: EffectiveArmorStats['effectiveCategory'] = armorStats.armorCategory;
  let maxDexDelta = 0;
  let acpReduction = 0;
  let asfReduction = 0;
  let adamantineDrAmount = 0;

  if (isMithral) {
    const adj = computeMaterialEquipmentStats('mithral', weightCat);
    if (!isShield && adj.effectiveArmorCategory !== undefined) {
      effectiveCategory = adj.effectiveArmorCategory;
    }
    maxDexDelta = adj.maxDexBonusDelta;
    acpReduction = adj.acpReduction;
    asfReduction = adj.asfReductionPercent;
  } else if (isAdamantine) {
    const adj = computeMaterialEquipmentStats('adamantine', weightCat);
    acpReduction = adj.acpReduction;
    adamantineDrAmount = isShield ? 0 : adj.grantedDrAmount;
  } else if (isDarkwood) {
    acpReduction = computeMaterialEquipmentStats('darkwood', weightCat).acpReduction;
  } else if (isMasterwork) {
    acpReduction = 1;
  }

  const maxDexBonus =
    armorStats.maxDexBonus !== null && armorStats.maxDexBonus !== undefined
      ? armorStats.maxDexBonus + maxDexDelta
      : null;
  const rawAcp = armorStats.armorCheckPenalty ?? 0;
  const armorCheckPenalty = rawAcp < 0 ? Math.min(0, rawAcp + acpReduction) : rawAcp;
  const rawAsf = armorStats.arcaneSpellFailure ?? 0;
  const arcaneSpellFailure = Math.max(0, rawAsf - asfReduction);
  const isMetal = isMaterialMetallic(options?.state, rawMat, tags, armorStats.isMetal === true);

  return {
    armorCategory: armorStats.armorCategory,
    effectiveCategory,
    armorBonus: armorStats.armorBonus,
    maxDexBonus,
    armorCheckPenalty,
    arcaneSpellFailure,
    adamantineDrAmount,
    isMetal
  };
}
