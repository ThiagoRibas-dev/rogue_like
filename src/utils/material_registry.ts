import { buildConsoleBypassTag } from '../constants/protocol_keys.constants.ts';
import type { MaterialDefinition } from '../types/campaign/meta.ts';
import type { GameState } from '../types/game-state.types.ts';
import { resolveMergedVocabulary } from './vocabulary_registry.ts';

/**
 * Default shipped Tier 1 Console material definitions unifying thermal, durability, structural load,
 * and metallic affinity rules (`campaign.rules.materials` merges over these defaults).
 */
export const DEFAULT_CONSOLE_MATERIALS: Readonly<Record<string, MaterialDefinition>> = {
  wood: {
    id: 'wood',
    name: 'Wood',
    hardness: 5,
    thermalConductivity: 0.15,
    flammable: true,
    isMetal: false,
    structuralLoadCapacity: 8,
    maxSpanTiles: 6,
    repairToolTags: ['repair_tool', 'carpentry_tool'],
    durability: { wearMultiplier: 1.0, baseHpMultiplier: 1.0, repairable: true }
  },
  stone: {
    id: 'stone',
    name: 'Stone',
    hardness: 8,
    thermalConductivity: 0.45,
    meltTempC: 1200,
    isMetal: false,
    structuralLoadCapacity: 14,
    maxSpanTiles: 6,
    repairToolTags: ['repair_tool', 'masonry_tool'],
    durability: { wearMultiplier: 0.85, baseHpMultiplier: 1.25, repairable: true }
  },
  iron: {
    id: 'iron',
    name: 'Iron',
    hardness: 10,
    thermalConductivity: 0.8,
    meltTempC: 1538,
    isMetal: true,
    structuralLoadCapacity: 18,
    maxSpanTiles: 8,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 0.75, baseHpMultiplier: 1.35, repairable: true }
  },
  steel: {
    id: 'steel',
    name: 'Steel',
    hardness: 10,
    thermalConductivity: 0.8,
    meltTempC: 1510,
    isMetal: true,
    structuralLoadCapacity: 20,
    maxSpanTiles: 9,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 0.7, baseHpMultiplier: 1.5, repairable: true }
  },
  leather: {
    id: 'leather',
    name: 'Leather',
    hardness: 2,
    thermalConductivity: 0.12,
    flammable: true,
    isMetal: false,
    repairToolTags: ['repair_tool', 'leatherwork_tool'],
    durability: { wearMultiplier: 1.15, baseHpMultiplier: 0.85, repairable: true }
  },
  cloth: {
    id: 'cloth',
    name: 'Cloth',
    hardness: 0,
    thermalConductivity: 0.08,
    flammable: true,
    isMetal: false,
    repairToolTags: ['repair_tool', 'tailoring_tool'],
    durability: { wearMultiplier: 1.35, baseHpMultiplier: 0.7, repairable: true }
  },
  bone: {
    id: 'bone',
    name: 'Bone',
    hardness: 6,
    thermalConductivity: 0.2,
    isMetal: false,
    structuralLoadCapacity: 9,
    maxSpanTiles: 5,
    repairToolTags: ['repair_tool'],
    durability: { wearMultiplier: 1.0, baseHpMultiplier: 0.95, repairable: true }
  },
  glass: {
    id: 'glass',
    name: 'Glass',
    hardness: 1,
    thermalConductivity: 0.35,
    meltTempC: 1400,
    isMetal: false,
    structuralLoadCapacity: 3,
    maxSpanTiles: 2,
    durability: { wearMultiplier: 1.6, baseHpMultiplier: 0.5, repairable: false }
  },
  mithral: {
    id: 'mithral',
    name: 'Mithral',
    hardness: 15,
    thermalConductivity: 0.85,
    meltTempC: 1700,
    isMetal: true,
    structuralLoadCapacity: 22,
    maxSpanTiles: 10,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 0.5, baseHpMultiplier: 1.6, repairable: true },
    weightMultiplier: 0.5,
    equipmentModifiers: {
      armorCategoryShift: -1,
      maxDexBonusDelta: 2,
      acpReduction: 3,
      asfReductionPercent: 10,
      countsAsMasterwork: true
    }
  },
  adamantine: {
    id: 'adamantine',
    name: 'Adamantine',
    hardness: 20,
    thermalConductivity: 0.9,
    meltTempC: 2000,
    isMetal: true,
    structuralLoadCapacity: 28,
    maxSpanTiles: 12,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 0.25, baseHpMultiplier: 2.0, repairable: true },
    weightMultiplier: 1.0,
    ignoresHardnessBelow: 20,
    bypassTags: [buildConsoleBypassTag('adamantine'), buildConsoleBypassTag('hardness_20')],
    equipmentModifiers: {
      acpReduction: 1,
      armorDrByCategory: { light: 1, medium: 2, heavy: 3 },
      countsAsMasterwork: true
    }
  },
  darkwood: {
    id: 'darkwood',
    name: 'Darkwood',
    hardness: 5,
    thermalConductivity: 0.15,
    flammable: true,
    isMetal: false,
    structuralLoadCapacity: 10,
    maxSpanTiles: 7,
    repairToolTags: ['repair_tool', 'carpentry_tool'],
    durability: { wearMultiplier: 0.85, baseHpMultiplier: 1.1, repairable: true },
    weightMultiplier: 0.5,
    equipmentModifiers: {
      acpReduction: 2,
      countsAsMasterwork: true
    }
  },
  dragonhide: {
    id: 'dragonhide',
    name: 'Dragonhide',
    hardness: 10,
    thermalConductivity: 0.2,
    isMetal: false,
    repairToolTags: ['repair_tool', 'leatherwork_tool'],
    durability: { wearMultiplier: 0.65, baseHpMultiplier: 1.25, repairable: true },
    equipmentModifiers: {
      countsAsMasterwork: true
    }
  },
  cold_iron: {
    id: 'cold_iron',
    name: 'Cold Iron',
    hardness: 10,
    thermalConductivity: 0.8,
    meltTempC: 1538,
    isMetal: true,
    structuralLoadCapacity: 18,
    maxSpanTiles: 8,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 0.75, baseHpMultiplier: 1.35, repairable: true },
    weightMultiplier: 1.0,
    bypassTags: [buildConsoleBypassTag('cold_iron')]
  },
  silver: {
    id: 'silver',
    name: 'Silver',
    hardness: 8,
    thermalConductivity: 0.95,
    meltTempC: 962,
    isMetal: true,
    structuralLoadCapacity: 12,
    maxSpanTiles: 6,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 1.1, baseHpMultiplier: 0.9, repairable: true },
    weightMultiplier: 1.0,
    bypassTags: [buildConsoleBypassTag('silver')],
    aliases: ['alchemical_silver'],
    equipmentModifiers: {
      weaponDamagePenalty: 1
    }
  },
  alchemical_silver: {
    id: 'alchemical_silver',
    name: 'Alchemical Silver',
    hardness: 8,
    thermalConductivity: 0.95,
    meltTempC: 962,
    isMetal: true,
    structuralLoadCapacity: 12,
    maxSpanTiles: 6,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 1.0, baseHpMultiplier: 0.95, repairable: true },
    weightMultiplier: 1.0,
    bypassTags: [buildConsoleBypassTag('silver')],
    equipmentModifiers: {
      weaponDamagePenalty: 1
    }
  },
  bronze: {
    id: 'bronze',
    name: 'Bronze',
    hardness: 9,
    thermalConductivity: 0.75,
    meltTempC: 950,
    isMetal: true,
    structuralLoadCapacity: 16,
    maxSpanTiles: 7,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 0.85, baseHpMultiplier: 1.2, repairable: true }
  },
  copper: {
    id: 'copper',
    name: 'Copper',
    hardness: 6,
    thermalConductivity: 0.9,
    meltTempC: 1085,
    isMetal: true,
    structuralLoadCapacity: 10,
    maxSpanTiles: 5,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 1.15, baseHpMultiplier: 0.85, repairable: true }
  },
  brass: {
    id: 'brass',
    name: 'Brass',
    hardness: 8,
    thermalConductivity: 0.8,
    meltTempC: 930,
    isMetal: true,
    structuralLoadCapacity: 14,
    maxSpanTiles: 6,
    repairToolTags: ['repair_tool', 'smithing_tool'],
    durability: { wearMultiplier: 0.95, baseHpMultiplier: 1.05, repairable: true }
  }
};

/**
 * Resolves the full merged material registry (`DEFAULT_CONSOLE_MATERIALS < campaign.rules.materials`).
 */
export function resolveMaterialRegistry(state: Readonly<GameState>): Readonly<Record<string, MaterialDefinition>> {
  return resolveMergedVocabulary(DEFAULT_CONSOLE_MATERIALS, undefined, state.campaign.rules.materials);
}

function mergeMaterialDefinitions(defaultMat: MaterialDefinition, campaignMat: MaterialDefinition): MaterialDefinition {
  const mergedDurability =
    defaultMat.durability || campaignMat.durability
      ? {
          ...(defaultMat.durability ?? {}),
          ...(campaignMat.durability ?? {})
        }
      : undefined;
  const mergedEquipMods =
    defaultMat.equipmentModifiers || campaignMat.equipmentModifiers
      ? {
          ...(defaultMat.equipmentModifiers ?? {}),
          ...(campaignMat.equipmentModifiers ?? {}),
          ...(defaultMat.equipmentModifiers?.armorDrByCategory || campaignMat.equipmentModifiers?.armorDrByCategory
            ? {
                armorDrByCategory: {
                  ...(defaultMat.equipmentModifiers?.armorDrByCategory ?? {}),
                  ...(campaignMat.equipmentModifiers?.armorDrByCategory ?? {})
                }
              }
            : {})
        }
      : undefined;
  const mergedBypassTags =
    defaultMat.bypassTags || campaignMat.bypassTags
      ? Array.from(new Set([...(defaultMat.bypassTags ?? []), ...(campaignMat.bypassTags ?? [])]))
      : undefined;
  return {
    ...defaultMat,
    ...campaignMat,
    ...(mergedDurability !== undefined ? { durability: mergedDurability } : {}),
    ...(mergedEquipMods !== undefined ? { equipmentModifiers: mergedEquipMods } : {}),
    ...(mergedBypassTags !== undefined ? { bypassTags: mergedBypassTags } : {})
  };
}

/**
 * Resolves a single {@link MaterialDefinition} by ID or declared alias across shipped Console
 * defaults and campaign overrides.
 */
export function resolveMaterialDefinition(
  state: Readonly<GameState> | undefined,
  materialId: string | undefined
): MaterialDefinition | undefined {
  if (!materialId) return undefined;
  const normalized = materialId.trim().toLowerCase();
  if (normalized.length === 0) return undefined;
  const campaignMaterials = state?.campaign.rules.materials;
  let campaignMat = campaignMaterials?.[normalized];
  let defaultMat = DEFAULT_CONSOLE_MATERIALS[normalized];
  if (!campaignMat && campaignMaterials) {
    for (const mat of Object.values(campaignMaterials)) {
      if (mat.aliases?.some((a) => a.trim().toLowerCase() === normalized)) {
        campaignMat = mat;
        break;
      }
    }
  }
  if (!defaultMat) {
    for (const mat of Object.values(DEFAULT_CONSOLE_MATERIALS)) {
      if (mat.aliases?.some((a) => a.trim().toLowerCase() === normalized)) {
        defaultMat = mat;
        break;
      }
    }
  }
  if (campaignMat && defaultMat) {
    return mergeMaterialDefinitions(defaultMat, campaignMat);
  }
  return campaignMat ?? defaultMat;
}

/**
 * Deterministically checks whether an item/material should be treated as metallic using declarative
 * `MaterialDefinition.isMetal` (`DEFAULT_CONSOLE_MATERIALS` + `campaign.rules.materials`) and semantic
 * tags (`'material:<id>'`, `'material:metal'` / `'material:non_metal'`, `'metal'`), falling back to
 * legacy `armorStats.isMetal` only when neither an explicit material ID nor material tags resolve it.
 *
 * Precedence:
 * 1. Explicit `materialId` matching a registered material or `'metal'` / `'non_metal'`.
 * 2. Explicit `'material:non_metal'` / `'non_metal'` tag (unconditional non-metal override).
 * 3. Prefixed `'material:<id>'` tags (metallic wins if both metal & non-metal prefixed parts exist).
 * 4. Specific bare registered material tags (metallic wins if both metal & non-metal bare parts exist;
 *    non-metal specific material tag overrides generic `'metal'` / legacy `fallbackArmorIsMetal`).
 * 5. Generic metal tags (`'material:metal'`, `'metal'`, `'metallic'`, `'armor_material:metal'`).
 * 6. Legacy `fallbackArmorIsMetal`.
 */
export function isMaterialMetallic(
  state: Readonly<GameState> | undefined,
  materialId: string | undefined,
  itemTags?: ReadonlyArray<string>,
  fallbackArmorIsMetal?: boolean
): boolean {
  if (materialId) {
    const cleanId = materialId
      .trim()
      .toLowerCase()
      .replace(/^material:/, '');
    if (cleanId === 'non_metal') return false;
    if (cleanId === 'metal' || cleanId === 'metallic') return true;
    const def = resolveMaterialDefinition(state, cleanId);
    if (def?.isMetal !== undefined) {
      return def.isMetal;
    }
  }
  if (itemTags && itemTags.length > 0) {
    let hasPrefixedPositive = false;
    let hasPrefixedNegative = false;
    let hasSpecificPositive = false;
    let hasSpecificNegative = false;
    let hasGenericPositive = false;

    for (const rawTag of itemTags) {
      const lower = rawTag.trim().toLowerCase();
      if (lower === 'material:non_metal' || lower === 'non_metal') {
        return false;
      }
      if (lower === 'material:metal' || lower === 'metal' || lower === 'metallic' || lower === 'armor_material:metal') {
        hasGenericPositive = true;
        continue;
      }
      const isPrefixed = lower.startsWith('material:');
      const cleanToken = isPrefixed ? lower.slice('material:'.length) : lower;
      const matDef = resolveMaterialDefinition(state, cleanToken);
      if (matDef?.isMetal === false) {
        if (isPrefixed) {
          hasPrefixedNegative = true;
        } else {
          hasSpecificNegative = true;
        }
      } else if (matDef?.isMetal === true) {
        if (isPrefixed) {
          hasPrefixedPositive = true;
        } else {
          hasSpecificPositive = true;
        }
      }
    }

    if (hasPrefixedPositive) return true;
    if (hasPrefixedNegative) return false;
    if (hasSpecificPositive) return true;
    if (hasSpecificNegative) return false;
    if (hasGenericPositive) return true;
  }
  return fallbackArmorIsMetal === true;
}
