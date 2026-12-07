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
    durability: { wearMultiplier: 0.5, baseHpMultiplier: 1.6, repairable: true }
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
    durability: { wearMultiplier: 0.25, baseHpMultiplier: 2.0, repairable: true }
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
    durability: { wearMultiplier: 0.85, baseHpMultiplier: 1.1, repairable: true }
  },
  dragonhide: {
    id: 'dragonhide',
    name: 'Dragonhide',
    hardness: 10,
    thermalConductivity: 0.2,
    isMetal: false,
    repairToolTags: ['repair_tool', 'leatherwork_tool'],
    durability: { wearMultiplier: 0.65, baseHpMultiplier: 1.25, repairable: true }
  }
};

/**
 * Resolves the full merged material registry (`DEFAULT_CONSOLE_MATERIALS < campaign.rules.materials`).
 */
export function resolveMaterialRegistry(state: Readonly<GameState>): Readonly<Record<string, MaterialDefinition>> {
  return resolveMergedVocabulary(DEFAULT_CONSOLE_MATERIALS, undefined, state.campaign.rules.materials);
}

/**
 * Resolves a single {@link MaterialDefinition} by ID across shipped Console defaults and campaign overrides.
 */
export function resolveMaterialDefinition(
  state: Readonly<GameState>,
  materialId: string | undefined
): MaterialDefinition | undefined {
  if (!materialId) return undefined;
  const normalized = materialId.trim();
  if (normalized.length === 0) return undefined;
  const campaignMat = state.campaign.rules.materials?.[normalized];
  const defaultMat = DEFAULT_CONSOLE_MATERIALS[normalized];
  if (campaignMat && defaultMat) {
    return {
      ...defaultMat,
      ...campaignMat,
      ...(defaultMat.durability || campaignMat.durability
        ? {
            durability: {
              ...(defaultMat.durability ?? {}),
              ...(campaignMat.durability ?? {})
            }
          }
        : {})
    };
  }
  return campaignMat ?? defaultMat;
}

/**
 * Deterministically checks whether an item/material should be treated as metallic using declarative
 * `MaterialDefinition.isMetal` and semantic tags (`'material:metal'` / `'material:non_metal'`),
 * replacing legacy hardcoded `NON_METAL_SPECIAL_MATERIALS` checks.
 */
export function isMaterialMetallic(
  state: Readonly<GameState>,
  materialId: string | undefined,
  itemTags?: ReadonlyArray<string>,
  fallbackArmorIsMetal?: boolean
): boolean {
  if (materialId) {
    const def = resolveMaterialDefinition(state, materialId);
    if (def?.isMetal !== undefined) {
      return def.isMetal;
    }
  }
  if (itemTags?.includes('material:non_metal')) return false;
  if (itemTags?.includes('material:metal') || itemTags?.includes('metal')) return true;
  return fallbackArmorIsMetal === true;
}
