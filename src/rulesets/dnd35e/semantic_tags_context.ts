import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getTileDefAt } from '../../map/map_accessor.ts';
import { projectActorEnvironmentContextTags } from '../../systems/environment_tags.ts';
import { queryActiveFieldsAtPosition } from '../../systems/field.system.ts';
import { resolveAreaEnvironmentProfile } from '../../systems/world_clock.system.ts';
import type { AreaEnvironmentType } from '../../types/campaign.types.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { isHandWieldSlot } from '../../utils/equipment.ts';
import { isHostile } from '../../utils/faction.ts';
import { isMaterialMetallic } from '../../utils/material_registry.ts';
import { computeActorCarriedWeightLbs, computeEncumbranceState } from './combat/tactical_doctrine.ts';
import { resolveEffectiveArmorStats } from './equipment/special_materials.ts';
import { evaluateNonproficiencyPenalty, resolveEffectiveItemDefinition } from './equipment/item_inheritance.ts';
import { resolveTileLightReading, type TileLightReading } from './spatial/cover_senses.ts';
import { FEET_PER_GRID_SQUARE, measureFootprintToFootprintDistance3DFt } from './spatial/grid_geometry.ts';
import {
  DND35E_ARMOR_TAG,
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_RELATION_TAG,
  DND35E_TERRAIN_TAG
} from './constants/protocol_keys.constants.ts';
import { getDnD35ItemsRegistry, getDnD35SystemContent } from './types/dnd35e_system.types.ts';
import type { DnD35EntityData } from './types/dnd35e.types.ts';

/** Baseline movement cost for normal (non-difficult) terrain tiles (`100` = 1x cost). */
const NORMAL_TILE_MOVEMENT_COST = 100;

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
  readonly hasAdjacentAlly?: boolean | undefined;
  readonly inAntimagicField?: boolean | undefined;
  /** Live alive companion entity IDs in the current area (used to verify companion:<id>:active). */
  readonly liveAliveCompanionEntityIds?: ReadonlySet<number> | undefined;
}

/**
 * Checks whether an actor has at least one living non-hostile creature within 5 ft (adjacent footprint).
 *
 * @param state Current read-only GameState.
 * @param entityId Subject entity ID.
 * @returns `true` if at least one living non-hostile actor is within 5 ft 3D footprint distance.
 */
export function hasAdjacentLivingAlly(state: Readonly<GameState>, entityId: EntityId): boolean {
  const actorPos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!actorPos) return false;
  for (const otherId of state.entities) {
    if (otherId === entityId) continue;
    const otherFighter = getComponent(state, otherId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!otherFighter || otherFighter.hp <= 0) continue;
    if (isHostile(state, entityId, otherId)) continue;
    const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
    if (!otherPos) continue;
    const distFt = measureFootprintToFootprintDistance3DFt(actorPos, otherPos);
    if (distFt <= FEET_PER_GRID_SQUARE) {
      return true;
    }
  }
  return false;
}

/**
 * Projects dynamic alignment-comparison relational semantic tags (`relation:alignment_differs`,
 * `relation:alignment_same`) between two actors, defaulting unaligned/unspecified actors to `'N'`.
 *
 * @param actorA Source actor DnD35EntityData or alignment code.
 * @param actorB Target actor DnD35EntityData or alignment code.
 * @returns Relational tag array containing either `relation:alignment_differs` or `relation:alignment_same`.
 */
export function buildAlignmentRelationalTags(
  actorA: Pick<DnD35EntityData, 'alignment'> | string | undefined,
  actorB: Pick<DnD35EntityData, 'alignment'> | string | undefined
): ReadonlyArray<string> {
  const alignA = (typeof actorA === 'string' ? actorA : actorA?.alignment)?.trim().toUpperCase() || 'N';
  const alignB = (typeof actorB === 'string' ? actorB : actorB?.alignment)?.trim().toUpperCase() || 'N';
  return alignA !== alignB ? [DND35E_RELATION_TAG.AlignmentDiffers] : [DND35E_RELATION_TAG.AlignmentSame];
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

  const itemsRegistry = getDnD35ItemsRegistry(state.campaign);
  if (equipment && Array.isArray(equipment.slots)) {
    for (const slot of equipment.slots) {
      if (slot.equippedItem === null || slot.suppressed === true) continue;
      const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
      const rawItemDef = itemComp ? itemsRegistry[itemComp.itemId] : undefined;
      if (!rawItemDef) continue;
      const itemDef = resolveEffectiveItemDefinition(rawItemDef, itemsRegistry, itemComp);

      const itemTags = itemDef.tags ?? [];
      const effectiveArmor = resolveEffectiveArmorStats(itemDef, { state });
      if (effectiveArmor) {
        if (effectiveArmor.isMetal) {
          isMetalArmorOrShield = true;
        }
        if (effectiveArmor.armorCategory === 'shield' || effectiveArmor.armorCategory === 'tower_shield') {
          hasShield = true;
        } else {
          const effectiveCat = effectiveArmor.effectiveCategory;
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

      const isFallbackShield =
        (slot.slotType === 'off_hand' || itemTags.includes('shield')) &&
        ((itemDef.equippable?.defenseBonus ?? 0) > 0 || itemTags.includes('shield'));
      if (isFallbackShield) {
        hasShield = true;
      }
      const isFallbackArmorSlot =
        slot.slotType === 'torso' ||
        slot.slotType === 'body' ||
        itemDef.category === 'armor' ||
        itemTags.includes('armor') ||
        itemTags.includes(DND35E_ARMOR_TAG.Light) ||
        itemTags.includes(DND35E_ARMOR_TAG.Medium) ||
        itemTags.includes(DND35E_ARMOR_TAG.Heavy) ||
        itemTags.includes('light_armor') ||
        itemTags.includes('medium_armor') ||
        itemTags.includes('heavy_armor');
      if (
        (isFallbackShield || isFallbackArmorSlot) &&
        isMaterialMetallic(state, itemComp?.specialMaterial ?? itemDef.specialMaterial, itemTags, false)
      ) {
        isMetalArmorOrShield = true;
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
          const fallbackStats = resolveEffectiveArmorStats(
            {
              ...itemDef,
              armorStats: {
                armorCategory: rawCat,
                armorBonus: defBonus,
                maxDexBonus: null,
                armorCheckPenalty: 0,
                arcaneSpellFailure: 0
              }
            },
            { state }
          );
          const effectiveCat = fallbackStats?.effectiveCategory ?? rawCat;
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

  const environmentContextTags = [...projectActorEnvironmentContextTags(state, entityId)];
  if (pos) {
    const tileDef = getTileDefAt(state, pos.x, pos.y, pos.z ?? 0);
    if (
      tileDef !== undefined &&
      ((tileDef.movementCost ?? NORMAL_TILE_MOVEMENT_COST) > NORMAL_TILE_MOVEMENT_COST ||
        tileDef.blocksCharge === true ||
        tileDef.tags?.includes('difficult') === true) &&
      !environmentContextTags.includes(DND35E_TERRAIN_TAG.Difficult)
    ) {
      environmentContextTags.push(DND35E_TERRAIN_TAG.Difficult);
    }
    const activeFields = queryActiveFieldsAtPosition(state, pos.x, pos.y, pos.z ?? 0);
    if (
      activeFields.some((f) => f.field.slipperyBalanceDc !== undefined) &&
      !environmentContextTags.includes(DND35E_COMBAT_EFFECT_TAG.SelfBalancing)
    ) {
      environmentContextTags.push(DND35E_COMBAT_EFFECT_TAG.SelfBalancing);
    }
  }
  const hasAdjacentAlly = hasAdjacentLivingAlly(state, entityId);

  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const pushSituationalSelfTag = (tag: string): void => {
    if (!activeStatusGrantedTags.includes(tag)) activeStatusGrantedTags.push(tag);
  };
  if (fighter && fighter.maxHp > 0 && fighter.hp <= Math.floor(fighter.maxHp / 2)) {
    pushSituationalSelfTag('self:below_half_hp');
  }
  if ((dndData.actionBudget?.distanceMovedThisRoundFt ?? 0) >= 10) {
    pushSituationalSelfTag('self:moved_10ft_this_turn');
  }
  if ((dndData.actionBudget?.distanceMovedThisRoundFt ?? 0) >= 15) {
    pushSituationalSelfTag('self:moved_15ft_this_turn');
  }
  if (equipment?.slots?.some((s) => isHandWieldSlot(s) && s.equippedItem === null && s.suppressed !== true)) {
    pushSituationalSelfTag('wielding:free_hand');
  }
  if (dndData.actionBudget?.droppedFoeThisTurn === true) {
    pushSituationalSelfTag('self:dropped_foe_this_turn');
  }
  if (state.activeTurnEntityId === entityId) {
    pushSituationalSelfTag('self:on_turn');
  }
  const mainHandSlot = equipment?.slots?.find(
    (s) => isHandWieldSlot(s) && s.equippedItem !== null && s.suppressed !== true
  );
  if (mainHandSlot?.equippedItem !== null && mainHandSlot?.equippedItem !== undefined) {
    const mhItem = getComponent(state, mainHandSlot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    const rawMhDef = mhItem ? itemsRegistry[mhItem.itemId] : undefined;
    const mhDef = rawMhDef ? resolveEffectiveItemDefinition(rawMhDef, itemsRegistry, mhItem) : undefined;
    if (mhDef && (mhDef.weaponStats !== undefined || mhDef.category === 'weapon')) {
      const sysContent = getDnD35SystemContent(state.campaign);
      const handedness = mhDef.weaponStats?.effort ?? 'one_handed';
      const nonprofPenalty = evaluateNonproficiencyPenalty(
        mhDef.id,
        mhDef.baseItemId,
        mhDef.weaponStats?.isExotic1HMartial2H,
        handedness,
        dndData,
        [],
        mhDef.weaponStats?.proficiencyCategory,
        sysContent?.classes,
        sysContent?.feats
      );
      if (nonprofPenalty === 0) {
        pushSituationalSelfTag('weapon:proficient');
      }
    }
  }

  let liveAliveCompanionEntityIds: Set<number> | undefined;
  if ((dndData.companions?.length ?? 0) > 0) {
    liveAliveCompanionEntityIds = new Set<number>();
    for (const comp of dndData.companions ?? []) {
      if (comp.entityId === undefined) continue;
      const cid = comp.entityId as EntityId;
      const cFighter = getComponent(state, cid, ComponentType.Fighter) as FighterComponent | undefined;
      const cDead = getComponent(state, cid, ComponentType.Death) !== undefined;
      if (state.entities.includes(cid) && cFighter !== undefined && cFighter.hp > 0 && !cDead) {
        liveAliveCompanionEntityIds.add(comp.entityId);
      }
    }
  }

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
    ...(activePoolIds.length > 0 ? { activePoolIds } : {}),
    ...(hasAdjacentAlly ? { hasAdjacentAlly: true } : {}),
    ...(inAntimagicField ? { inAntimagicField: true } : {}),
    ...(liveAliveCompanionEntityIds !== undefined ? { liveAliveCompanionEntityIds } : {})
  };
}
