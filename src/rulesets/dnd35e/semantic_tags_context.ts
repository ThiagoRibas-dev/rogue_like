import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getTileDefAt } from '../../map/map_accessor.ts';
import { projectActorEnvironmentContextTags } from '../../systems/environment_tags.ts';
import { resolveAreaEnvironmentProfile } from '../../systems/world_clock.system.ts';
import type { AreaEnvironmentType } from '../../types/campaign.types.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type ItemComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { computeActorCarriedWeightLbs, computeEncumbranceState } from './combat/tactical_doctrine.ts';
import { computeMaterialEquipmentStats } from './equipment/special_materials.ts';
import { resolveEffectiveItemDefinition } from './equipment/item_inheritance.ts';
import { resolveTileLightReading, type TileLightReading } from './spatial/cover_senses.ts';
import { DND35E_ARMOR_TAG } from './constants/protocol_keys.constants.ts';
import type { DnD35EntityData } from './types/dnd35e.types.ts';
import type { DnD35ItemDefinition } from './types/dnd35e_system.types.ts';

/** Live situational equipment and encumbrance context for Horizon 3 semantic tag projection. */
export interface SituationalTagContext {
  readonly armorCategory?: 'none' | 'light' | 'medium' | 'heavy' | undefined;
  readonly hasShield?: boolean | undefined;
  readonly isMetalArmorOrShield?: boolean | undefined;
  readonly loadCategory?: 'light' | 'medium' | 'heavy' | 'overloaded' | undefined;
  readonly doctrine?: TacticalDoctrineComponent | undefined;
  readonly activeStatusEffectIds?: ReadonlyArray<string> | undefined;
  readonly activeStatusGrantedTags?: ReadonlyArray<string> | undefined;
  readonly activePoolIds?: ReadonlyArray<string> | undefined;
  readonly environmentType?: AreaEnvironmentType | undefined;
  readonly phaseId?: string | undefined;
  readonly lightReading?: TileLightReading | undefined;
  readonly terrainSurface?: 'solid_ground' | 'airborne' | 'swimming' | undefined;
  readonly environmentContextTags?: ReadonlyArray<string> | undefined;
}

/** Minimum armor bonus threshold heuristic for Heavy Armor when no item tag is present. */
export const HEAVY_ARMOR_BONUS_THRESHOLD = 6;

/** Minimum armor bonus threshold heuristic for Medium Armor when no item tag is present. */
export const MEDIUM_ARMOR_BONUS_THRESHOLD = 4;

/**
 * Resolves an entity's live situational tag context (armor category with Mithral reduction,
 * shield presence, metal composition, and load category) by inspecting live ECS equipment slots.
 *
 * @param state Current GameState.
 * @param entityId Entity ID to inspect.
 * @param dndData Current DnD35EntityData of the actor.
 * @returns SituationalTagContext with resolved categories.
 */
export function resolveEntitySituationalTagContext(
  state: GameState,
  entityId: EntityId,
  dndData: DnD35EntityData,
  options?: { readonly inAntimagicField?: boolean | undefined }
): SituationalTagContext {
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  let armorCategory: 'none' | 'light' | 'medium' | 'heavy' | undefined;
  let hasShield = dndData.shieldBonus > 0;
  let isMetalArmorOrShield = false;

  if (equipment && Array.isArray(equipment.slots)) {
    for (const slot of equipment.slots) {
      if (slot.equippedItem === null || slot.suppressed === true) continue;
      const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
      const rawItemDef = itemComp
        ? (state.campaign.items[itemComp.itemId] as DnD35ItemDefinition | undefined)
        : undefined;
      if (!rawItemDef) continue;
      const itemDef = resolveEffectiveItemDefinition(rawItemDef, state.campaign.items, itemComp);

      const itemTags = itemDef.tags ?? [];
      const armorStats = itemDef.armorStats;
      const isMithral =
        itemDef.specialMaterial === 'mithral' || itemTags.includes('mithral') || itemTags.includes('material:mithral');

      if (armorStats) {
        if (armorStats.isMetal && itemDef.specialMaterial !== 'darkwood') {
          isMetalArmorOrShield = true;
        }
        if (armorStats.armorCategory === 'shield' || armorStats.armorCategory === 'tower_shield') {
          hasShield = true;
        } else {
          const effectiveCat = isMithral
            ? (computeMaterialEquipmentStats('mithral', armorStats.armorCategory).effectiveArmorCategory ??
              armorStats.armorCategory)
            : armorStats.armorCategory;
          if (effectiveCat === 'heavy') {
            armorCategory = 'heavy';
          } else if (effectiveCat === 'medium' && armorCategory !== 'heavy') {
            armorCategory = 'medium';
          } else if (effectiveCat === 'light' && !armorCategory) {
            armorCategory = 'light';
          }
        }
        continue;
      }

      if (itemTags.includes('metal') || itemTags.includes('armor_material:metal')) {
        isMetalArmorOrShield = true;
      }
      if (slot.slotType === 'off_hand' || itemTags.includes('shield')) {
        if ((itemDef.equippable?.defenseBonus ?? 0) > 0 || itemTags.includes('shield')) {
          hasShield = true;
        }
      }
      if (slot.slotType === 'torso' || slot.slotType === 'body' || (itemDef.equippable?.defenseBonus ?? 0) > 0) {
        const defBonus = itemDef.equippable?.defenseBonus ?? 0;
        let rawCat: 'light' | 'medium' | 'heavy' | undefined;
        if (
          itemTags.includes(DND35E_ARMOR_TAG.Heavy) ||
          itemTags.includes('heavy_armor') ||
          defBonus >= HEAVY_ARMOR_BONUS_THRESHOLD
        ) {
          rawCat = 'heavy';
        } else if (
          itemTags.includes(DND35E_ARMOR_TAG.Medium) ||
          itemTags.includes('medium_armor') ||
          defBonus >= MEDIUM_ARMOR_BONUS_THRESHOLD
        ) {
          rawCat = 'medium';
        } else if (defBonus >= 1 || itemTags.includes(DND35E_ARMOR_TAG.Light) || itemTags.includes('light_armor')) {
          rawCat = 'light';
        }
        if (rawCat) {
          const effectiveCat = isMithral
            ? ((computeMaterialEquipmentStats('mithral', rawCat).effectiveArmorCategory as
                'light' | 'medium' | 'heavy') ?? rawCat)
            : rawCat;
          if (effectiveCat === 'heavy') armorCategory = 'heavy';
          else if (effectiveCat === 'medium' && armorCategory !== 'heavy') armorCategory = 'medium';
          else if (effectiveCat === 'light' && !armorCategory) armorCategory = 'light';
        }
      }
    }
  }

  if (!armorCategory) {
    armorCategory =
      dndData.armorBonus >= HEAVY_ARMOR_BONUS_THRESHOLD
        ? 'heavy'
        : dndData.armorBonus >= MEDIUM_ARMOR_BONUS_THRESHOLD
          ? 'medium'
          : dndData.armorBonus >= 1
            ? 'light'
            : 'none';
  }

  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeStatusEffectIds = statuses
    ? statuses.activeEffects.filter((e) => e.duration > 0 || e.isPermanent === true).map((e) => e.effectId)
    : [];
  const inAntimagicField = options?.inAntimagicField === true;
  const activeStatusGrantedTags: string[] = [];
  for (const eff of statuses?.activeEffects ?? []) {
    if (eff.duration <= 0 && eff.isPermanent !== true) continue;
    if (
      inAntimagicField &&
      (eff.sourcePath?.startsWith('spell:') ||
        eff.sourcePath?.startsWith('psionic:') ||
        eff.effectId.startsWith('spell:') ||
        eff.effectId.startsWith('psionic:'))
    ) {
      continue;
    }
    for (const gTag of eff.grantedTags ?? []) {
      if (!activeStatusGrantedTags.includes(gTag)) activeStatusGrantedTags.push(gTag);
    }
  }
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (pos?.isSqueezing === true && !activeStatusEffectIds.includes('squeezing')) {
    activeStatusEffectIds.push('squeezing');
  }

  const envProfile = resolveAreaEnvironmentProfile(state);
  const lightReading: TileLightReading = pos
    ? resolveTileLightReading(state, pos.x, pos.y)
    : {
        level: envProfile.illumination,
        isBright: envProfile.illumination === 'bright',
        isSunlight: envProfile.illumination === 'bright' && envProfile.isNaturalSunlight
      };

  const carriedWeightLb = computeActorCarriedWeightLbs(state, entityId);
  const baseStrScore = dndData.abilityScores?.str?.base ?? 10;
  const loadCategory = computeEncumbranceState(
    baseStrScore,
    dndData.sizeCategory,
    carriedWeightLb,
    undefined,
    dndData.anatomyBodyPlan === 'quadruped'
  ).loadTier;

  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const activePoolIds = poolComp
    ? Object.entries(poolComp.pools)
        .filter(([, entry]) => entry.current > 0)
        .map(([poolId]) => poolId)
    : [];

  let terrainSurface: SituationalTagContext['terrainSurface'] = 'solid_ground';
  if ((pos?.z ?? 0) > 0) {
    terrainSurface = 'airborne';
  } else if (pos) {
    const tileDef = getTileDefAt(state, pos.x, pos.y, pos.z ?? 0);
    if (
      tileDef?.hazardKind === 'deep_water' ||
      tileDef?.tags?.includes('deep_water') ||
      tileDef?.tags?.includes('swimming')
    ) {
      terrainSurface = 'swimming';
    }
  }

  const environmentContextTags = projectActorEnvironmentContextTags(state, entityId);

  return {
    armorCategory,
    hasShield,
    isMetalArmorOrShield,
    loadCategory,
    environmentType: envProfile.environmentType,
    phaseId: envProfile.clock.phaseId,
    lightReading,
    terrainSurface,
    ...(environmentContextTags.length > 0 ? { environmentContextTags } : {}),
    ...(doctrine !== undefined ? { doctrine } : {}),
    ...(activeStatusEffectIds.length > 0 ? { activeStatusEffectIds } : {}),
    ...(activeStatusGrantedTags.length > 0 ? { activeStatusGrantedTags } : {}),
    ...(activePoolIds.length > 0 ? { activePoolIds } : {})
  };
}
