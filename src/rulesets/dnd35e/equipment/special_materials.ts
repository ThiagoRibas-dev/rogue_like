import type { ItemDefinition } from '../../../types/campaign/item.ts';
import type { GameState } from '../../../types/game-state.types.ts';
import {
  isMaterialMetallic,
  resolveMaterialDefinition,
  resolveMaterialRegistry
} from '../../../utils/material_registry.ts';
import { MATERIAL_TAG_PREFIX } from '../constants/protocol_keys.constants.ts';
import { classifyDnD35eItemRole } from './item_role.ts';
import { dndFloor } from '../math/multipliers.ts';

/**
 * Open special material identifier (resolved via `DEFAULT_CONSOLE_MATERIALS` + `campaign.rules.materials`).
 */
export type SpecialMaterialType = string;

/** Canonical SRD special material identifiers kept as typed constants. */
export const KNOWN_SRD_SPECIAL_MATERIALS = ['mithral', 'adamantine', 'silver', 'cold_iron', 'darkwood'] as const;

/**
 * Armor weight categories used for category shifts and innate DR lookup.
 */
export type ArmorWeightCategory = 'light' | 'medium' | 'heavy' | 'shield';

const ARMOR_WEIGHT_ORDER: ReadonlyArray<ArmorWeightCategory> = ['light', 'medium', 'heavy'];

/**
 * Computed mechanical adjustments granted by a special material (DMG p. 283-284 + custom campaign materials).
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
  readonly countsAsMasterwork: boolean;
  readonly bypassTags: ReadonlyArray<string>;
}

const DEFAULT_WEIGHT_MULTIPLIER = 1.0;

function shiftArmorCategory(
  armorCategory: ArmorWeightCategory | undefined,
  shift: number | undefined
): ArmorWeightCategory | undefined {
  if (armorCategory === undefined || armorCategory === 'shield' || !shift) {
    return armorCategory;
  }
  const idx = ARMOR_WEIGHT_ORDER.indexOf(armorCategory);
  if (idx < 0) return armorCategory;
  const nextIdx = Math.max(0, Math.min(ARMOR_WEIGHT_ORDER.length - 1, idx + shift));
  return ARMOR_WEIGHT_ORDER[nextIdx];
}

/**
 * Resolves all unique special material IDs carried on an item via `specialMaterial`,
 * `material:<id>` tags, or bare tags matching registered material IDs/aliases.
 */
export function resolveItemSpecialMaterialIds(
  itemDef: { readonly specialMaterial?: string | undefined },
  tags: ReadonlyArray<string>,
  state?: Readonly<GameState>
): ReadonlyArray<string> {
  const registry = state ? resolveMaterialRegistry(state) : undefined;
  const found = new Set<string>();

  const tryAdd = (raw: string | undefined): void => {
    if (!raw) return;
    const clean = raw.trim().toLowerCase();
    if (clean.length === 0 || clean === 'mundane' || clean === 'masterwork') return;
    const resolved = resolveMaterialDefinition(state, clean);
    if (resolved) {
      found.add(resolved.id);
    } else if (!registry && clean.length > 0) {
      found.add(clean);
    }
  };

  tryAdd(itemDef.specialMaterial);
  for (const rawTag of tags) {
    const lower = rawTag.trim().toLowerCase();
    if (lower.startsWith(MATERIAL_TAG_PREFIX)) {
      tryAdd(lower.slice(MATERIAL_TAG_PREFIX.length));
      continue;
    }
    if (
      resolveMaterialDefinition(state, lower)?.equipmentModifiers ||
      resolveMaterialDefinition(state, lower)?.bypassTags
    ) {
      tryAdd(lower);
    }
  }

  return Array.from(found);
}

/**
 * Computes the exact mechanical stat adjustments for an item crafted from a Special Material
 * directly from `DEFAULT_CONSOLE_MATERIALS` + `campaign.rules.materials` (zero hardcoded switches).
 */
export function computeMaterialEquipmentStats(
  material: SpecialMaterialType,
  armorCategory?: ArmorWeightCategory,
  state?: Readonly<GameState>
): MaterialEquipmentAdjustments {
  const matDef = resolveMaterialDefinition(state, material);
  const eq = matDef?.equipmentModifiers;
  const effectiveCategory = shiftArmorCategory(armorCategory, eq?.armorCategoryShift);
  const grantedDrAmount =
    armorCategory && armorCategory !== 'shield' ? (eq?.armorDrByCategory?.[armorCategory] ?? 0) : 0;

  return {
    ...(effectiveCategory !== undefined ? { effectiveArmorCategory: effectiveCategory } : {}),
    maxDexBonusDelta: eq?.maxDexBonusDelta ?? 0,
    acpReduction: eq?.acpReduction ?? 0,
    asfReductionPercent: eq?.asfReductionPercent ?? 0,
    grantedDrAmount,
    weaponDamagePenalty: eq?.weaponDamagePenalty ?? 0,
    ignoresHardnessBelow: matDef?.ignoresHardnessBelow ?? 0,
    weightMultiplier: matDef?.weightMultiplier ?? DEFAULT_WEIGHT_MULTIPLIER,
    countsAsMasterwork: eq?.countsAsMasterwork === true,
    bypassTags: matDef?.bypassTags ?? []
  };
}

/**
 * Applies special material physics and rules modifications to an item definition
 * strictly from `MaterialDefinition` traits (works identically for SRD and custom campaign materials).
 */
export function applyMaterialPhysics(
  baseItem: ItemDefinition,
  material: SpecialMaterialType,
  state?: Readonly<GameState>
): ItemDefinition {
  const matDef = resolveMaterialDefinition(state, material);
  const canonicalId = matDef?.id ?? material;
  const adj = computeMaterialEquipmentStats(canonicalId, undefined, state);
  const existingTags = baseItem.tags ?? [];
  const nextTags = new Set<string>([...existingTags, canonicalId, `${MATERIAL_TAG_PREFIX}${canonicalId}`]);

  const nextWeight =
    adj.weightMultiplier !== 1.0 ? Math.max(1, dndFloor(baseItem.weight * adj.weightMultiplier)) : baseItem.weight;

  if (adj.acpReduction > 0) {
    nextTags.add(`${canonicalId}_acp_reduce:${adj.acpReduction}`);
  }
  if (adj.maxDexBonusDelta > 0) {
    nextTags.add(`${canonicalId}_max_dex_add:${adj.maxDexBonusDelta}`);
  }
  if (adj.asfReductionPercent > 0) {
    nextTags.add(`${canonicalId}_asf_reduce:${adj.asfReductionPercent}`);
  }
  for (const bypassTag of adj.bypassTags) {
    nextTags.add(bypassTag);
  }
  if (adj.ignoresHardnessBelow > 0) {
    nextTags.add(`bypass:hardness_${adj.ignoresHardnessBelow}`);
  }
  if (baseItem.category === 'weapon' && adj.weaponDamagePenalty > 0) {
    nextTags.add(`weapon_damage_penalty:${adj.weaponDamagePenalty}`);
  }

  return {
    ...baseItem,
    weight: nextWeight,
    tags: Array.from(nextTags),
    ...(baseItem.equippable !== undefined ? { equippable: { ...baseItem.equippable } } : {})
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
 * Canonical SPOC resolving effective armor/shield statistics (category shift, Max Dex, ACP, ASF,
 * and material DR) from raw base `armorStats` plus data-driven `MaterialDefinition` traits and masterwork status.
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

  const materialIds = resolveItemSpecialMaterialIds({ specialMaterial: rawMat }, tags, options?.state);
  let effectiveCategory: EffectiveArmorStats['effectiveCategory'] = armorStats.armorCategory;
  let maxDexDelta = 0;
  let acpReduction = 0;
  let asfReduction = 0;
  let grantedDrAmount = 0;
  let appliedMaterialWithEquipMods = false;

  for (const matId of materialIds) {
    const adj = computeMaterialEquipmentStats(matId, weightCat, options?.state);
    if (!isShield && adj.effectiveArmorCategory !== undefined && adj.effectiveArmorCategory !== weightCat) {
      effectiveCategory = adj.effectiveArmorCategory;
    }
    maxDexDelta += adj.maxDexBonusDelta;
    acpReduction = Math.max(acpReduction, adj.acpReduction);
    asfReduction = Math.max(asfReduction, adj.asfReductionPercent);
    if (!isShield) {
      grantedDrAmount = Math.max(grantedDrAmount, adj.grantedDrAmount);
    }
    if (adj.acpReduction > 0 || adj.maxDexBonusDelta > 0 || adj.asfReductionPercent > 0 || adj.countsAsMasterwork) {
      appliedMaterialWithEquipMods = true;
    }
  }

  if (!appliedMaterialWithEquipMods && isMasterwork) {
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
    adamantineDrAmount: grantedDrAmount,
    isMetal
  };
}
