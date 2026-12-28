import type { ItemComponent } from '../../../types/components.types.ts';
import { DND35E_PROFICIENCY_TAG } from '../constants/protocol_keys.constants.ts';
import type { DnD35DamageType, DnD35EntityData } from '../types/dnd35e.types.ts';
import {
  type DnD35ClassDefinition,
  type DnD35FeatDefinition,
  type DnD35ItemDefinition,
  type DnD35ItemEnhancement,
  getLastLoadedDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import type { SpecialMaterialType } from './special_materials.ts';

const NONPROFICIENCY_ATTACK_PENALTY = -4;
const CRIT_THREAT_CEILING = 21;
const MIN_CRIT_THREAT_ROLL = 2;

const INHERENTLY_MASTERWORK_MATERIALS: ReadonlySet<string> = new Set([
  'masterwork',
  'mithral',
  'adamantine',
  'darkwood'
]);

/** Collects deduplicated enhancement IDs from an item definition (`enhancements`, `magicalProperties.enhancements`) and runtime `ItemComponent`. */
export function collectItemEnhancementIds(
  itemDef: DnD35ItemDefinition,
  itemComp?: ItemComponent
): ReadonlyArray<string> {
  return Array.from(
    new Set([
      ...(itemDef.enhancements ?? []),
      ...(itemDef.magicalProperties?.enhancements ?? []),
      ...(itemComp?.enhancements ?? [])
    ])
  );
}

/** Returns true if an item is masterwork or higher (permanent enhancement >= +1, masterwork flag/tag, or inherently masterwork material). */
export function isItemMasterworkOrHigher(itemDef: DnD35ItemDefinition, itemComp?: ItemComponent): boolean {
  const permEnh = itemComp?.enhancementBonus ?? itemDef.magicalProperties?.enhancementBonus ?? 0;
  if (permEnh > 0) return true;
  if (itemDef.magicalProperties?.isMasterwork === true) return true;
  const mat = itemComp?.specialMaterial ?? itemDef.specialMaterial;
  if (mat !== undefined && INHERENTLY_MASTERWORK_MATERIALS.has(mat)) return true;
  return (itemDef.tags ?? []).includes('masterwork');
}

/** Resolves the effective physical damage type of a weapon definition + tags. */
export function resolveWeaponDamageType(
  itemDef: DnD35ItemDefinition,
  itemTags: ReadonlyArray<string> = itemDef.tags ?? []
): DnD35DamageType {
  if (itemDef.weaponStats?.damageType) return itemDef.weaponStats.damageType;
  if (itemTags.includes('bludgeoning')) return 'bludgeoning';
  if (itemTags.includes('piercing')) return 'piercing';
  return 'slashing';
}

/** Checks whether a declarative item enhancement is compatible with a weapon's damage type. */
export function isEnhancementCompatibleWithDamageType(
  enhancement: DnD35ItemEnhancement | undefined,
  damageType: DnD35DamageType
): boolean {
  if (!enhancement?.requiredDamageTypes || enhancement.requiredDamageTypes.length === 0) {
    return true;
  }
  return enhancement.requiredDamageTypes.includes(damageType);
}

/**
 * Resolves permanent vs. temporary overlay enhancement bonuses on an item instance.
 * Per MIC rules, Augment Crystal socket tiers check strictly `permanentBonus`,
 * whereas combat AC/attack/damage/DR resolution uses `effectiveBonus = max(permanentBonus, overlayTempBonus)`.
 *
 * @param itemDef Resolved item definition.
 * @param itemComp Optional runtime `ItemComponent` instance.
 * @returns `{ permanentBonus, overlayTempBonus, effectiveBonus }`.
 */
export function resolveEffectiveItemEnhancementBonus(
  itemDef: DnD35ItemDefinition,
  itemComp?: ItemComponent
): { readonly permanentBonus: number; readonly overlayTempBonus: number; readonly effectiveBonus: number } {
  const permanentBonus = Math.max(0, itemComp?.enhancementBonus ?? itemDef.magicalProperties?.enhancementBonus ?? 0);
  let overlayTempBonus = 0;
  for (const overlay of itemComp?.itemOverlays ?? []) {
    if (overlay.bonusMagnitude !== undefined && overlay.bonusMagnitude > overlayTempBonus) {
      overlayTempBonus = overlay.bonusMagnitude;
    }
  }
  return {
    permanentBonus,
    overlayTempBonus,
    effectiveBonus: Math.max(permanentBonus, overlayTempBonus)
  };
}

/**
 * Doubles a weapon's critical threat range (e.g. 20 -> 19, 19 -> 17, 18 -> 15) for Keen or Improved Critical.
 * Per SRD rules, Keen and Improved Critical do not stack with each other.
 */
export function computeExpandedCritThreatMin(baseCritThreatMin: number, expandThreatRange: boolean | number): number {
  const expansionSteps = typeof expandThreatRange === 'boolean' ? (expandThreatRange ? 1 : 0) : expandThreatRange;
  if (expansionSteps <= 0) return baseCritThreatMin;
  const span = Math.max(1, CRIT_THREAT_CEILING - baseCritThreatMin);
  return Math.max(MIN_CRIT_THREAT_ROLL, CRIT_THREAT_CEILING - span * (1 + expansionSteps));
}

/**
 * Returns all canonical base weapons from system content (category: 'weapon', no baseItemId),
 * sorted alphabetically by display name.
 */
export function getCanonicalBaseWeapons(sys: {
  readonly items: Record<string, DnD35ItemDefinition>;
}): ReadonlyArray<DnD35ItemDefinition> {
  return Object.values(sys.items)
    .filter((item) => item.category === 'weapon' && !item.baseItemId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Resolves an item definition by recursively merging base item templates (via `baseItemId`)
 * and instance overrides on `ItemComponent`.
 */
export function resolveEffectiveItemDefinition(
  rawItemDef: DnD35ItemDefinition,
  itemsRegistry: Record<string, DnD35ItemDefinition | unknown>,
  itemComp?: ItemComponent,
  visited: Set<string> = new Set<string>()
): DnD35ItemDefinition {
  if (visited.has(rawItemDef.id)) {
    return rawItemDef;
  }
  visited.add(rawItemDef.id);

  let effective = rawItemDef;
  if (rawItemDef.baseItemId && rawItemDef.baseItemId !== rawItemDef.id) {
    const baseDef = itemsRegistry[rawItemDef.baseItemId] as DnD35ItemDefinition | undefined;
    if (baseDef) {
      const resolvedBase = resolveEffectiveItemDefinition(baseDef, itemsRegistry, undefined, visited);
      const mergedTags = Array.from(new Set([...(resolvedBase.tags ?? []), ...(rawItemDef.tags ?? [])]));
      const mergedEnhancements = Array.from(
        new Set([
          ...(resolvedBase.magicalProperties?.enhancements ?? []),
          ...(rawItemDef.magicalProperties?.enhancements ?? [])
        ])
      );
      const enhBonus =
        rawItemDef.magicalProperties?.enhancementBonus ?? resolvedBase.magicalProperties?.enhancementBonus ?? 0;
      const isMasterwork =
        enhBonus > 0 ||
        rawItemDef.magicalProperties?.isMasterwork === true ||
        resolvedBase.magicalProperties?.isMasterwork === true;
      const isKeen =
        rawItemDef.magicalProperties?.keen === true ||
        resolvedBase.magicalProperties?.keen === true ||
        mergedEnhancements.includes('keen');

      effective = {
        ...resolvedBase,
        ...rawItemDef,
        baseItemId: resolvedBase.baseItemId ?? resolvedBase.id,
        name: rawItemDef.name ?? resolvedBase.name,
        description: rawItemDef.description ?? resolvedBase.description,
        specialMaterial: rawItemDef.specialMaterial ?? resolvedBase.specialMaterial,
        weaponStats: rawItemDef.weaponStats
          ? { ...(resolvedBase.weaponStats ?? {}), ...rawItemDef.weaponStats }
          : resolvedBase.weaponStats,
        armorStats: rawItemDef.armorStats
          ? { ...(resolvedBase.armorStats ?? {}), ...rawItemDef.armorStats }
          : resolvedBase.armorStats,
        equippable: rawItemDef.equippable
          ? { ...(resolvedBase.equippable ?? {}), ...rawItemDef.equippable }
          : resolvedBase.equippable,
        consumable: rawItemDef.consumable
          ? { ...(resolvedBase.consumable ?? {}), ...rawItemDef.consumable }
          : resolvedBase.consumable,
        tags: mergedTags,
        magicalProperties: {
          ...(resolvedBase.magicalProperties ?? {}),
          ...(rawItemDef.magicalProperties ?? {}),
          enhancementBonus: enhBonus,
          enhancements: mergedEnhancements,
          isMasterwork,
          keen: isKeen
        }
      };
    }
  }

  if (itemComp) {
    const compEnhancements = itemComp.enhancements ?? [];
    const mergedEnhancements = Array.from(
      new Set([...(effective.magicalProperties?.enhancements ?? []), ...compEnhancements])
    );
    const enhBonus = itemComp.enhancementBonus ?? effective.magicalProperties?.enhancementBonus ?? 0;
    const isMasterwork = enhBonus > 0 || effective.magicalProperties?.isMasterwork === true;
    const isKeen = effective.magicalProperties?.keen === true || mergedEnhancements.includes('keen');
    const compMat = itemComp.specialMaterial as SpecialMaterialType | undefined;

    effective = {
      ...effective,
      name: itemComp.customName ?? effective.name,
      description: itemComp.customDescription ?? effective.description,
      specialMaterial: compMat ?? effective.specialMaterial,
      magicalProperties: {
        ...(effective.magicalProperties ?? {}),
        enhancementBonus: enhBonus,
        enhancements: mergedEnhancements,
        isMasterwork,
        keen: isKeen
      }
    };

    if (itemComp.shapedAsItemId && itemComp.shapedAsItemId !== rawItemDef.id && !visited.has(itemComp.shapedAsItemId)) {
      const targetRaw = itemsRegistry[itemComp.shapedAsItemId] as DnD35ItemDefinition | undefined;
      if (targetRaw) {
        const shapedDef = resolveEffectiveItemDefinition(targetRaw, itemsRegistry, undefined, visited);
        const mergedTags = Array.from(new Set([...(effective.tags ?? []), ...(shapedDef.tags ?? [])]));
        effective = {
          ...effective,
          category: shapedDef.category,
          name: itemComp.customName ?? `${effective.name} (${shapedDef.name})`,
          tags: mergedTags,
          ...(shapedDef.weaponStats !== undefined ? { weaponStats: shapedDef.weaponStats } : {}),
          ...(shapedDef.armorStats !== undefined ? { armorStats: shapedDef.armorStats } : {}),
          ...(shapedDef.equippable !== undefined ? { equippable: shapedDef.equippable } : {}),
          ...(shapedDef.crossingRecipe !== undefined ? { crossingRecipe: shapedDef.crossingRecipe } : {}),
          ...(shapedDef.lightSource !== undefined ? { lightSource: shapedDef.lightSource } : {}),
          ...(shapedDef.probeReachFt !== undefined ? { probeReachFt: shapedDef.probeReachFt } : {}),
          ...(shapedDef.deployment !== undefined ? { deployment: shapedDef.deployment } : {}),
          ...(shapedDef.throwable !== undefined ? { throwable: shapedDef.throwable } : {})
        };
      }
    }
  }

  return effective;
}

function hasDeclarativeWeaponProficiencyFromFeats(
  feats: ReadonlyArray<string>,
  effectiveCategory: 'simple' | 'martial' | 'exotic',
  weaponIdsToCheck: ReadonlyArray<string>,
  featRegistry?: Readonly<Record<string, DnD35FeatDefinition>>
): boolean {
  const effectiveFeats = featRegistry ?? getLastLoadedDnD35SystemContent()?.feats;
  if (!effectiveFeats) return false;

  const filterAllows = (filter: 'simple' | 'martial' | 'exotic' | undefined): boolean => {
    if (filter === undefined) return true;
    if (effectiveCategory === 'exotic') return filter === 'exotic';
    if (effectiveCategory === 'martial') return filter === 'martial' || filter === 'exotic';
    return true;
  };

  for (const rawFeat of feats) {
    const colonIdx = rawFeat.indexOf(':');
    const baseId = colonIdx !== -1 ? rawFeat.slice(0, colonIdx) : rawFeat;
    let featDef = effectiveFeats[rawFeat] ?? effectiveFeats[baseId];
    let targetSuffix = colonIdx !== -1 ? rawFeat.slice(colonIdx + 1) : undefined;
    if (!featDef) {
      for (const candidate of Object.values(effectiveFeats)) {
        if (
          candidate.effectBundle?.category === 'proficiency' &&
          candidate.repeatable?.targetCategory === 'weapon' &&
          rawFeat.startsWith(`${candidate.id}_`)
        ) {
          featDef = candidate;
          targetSuffix = rawFeat.slice(candidate.id.length + 1);
          break;
        }
      }
    }
    if (!featDef || featDef.effectBundle?.category !== 'proficiency') continue;
    if (targetSuffix !== undefined && featDef.repeatable?.targetCategory === 'weapon') {
      if (
        (targetSuffix === 'all' || weaponIdsToCheck.includes(targetSuffix)) &&
        filterAllows(featDef.repeatable.weaponProficiencyFilter)
      ) {
        return true;
      }
      continue;
    }
    const gTags = featDef.effectBundle.grantedTags;
    if (effectiveCategory === 'exotic') {
      if (gTags.includes(DND35E_PROFICIENCY_TAG.WeaponExotic) || gTags.includes(DND35E_PROFICIENCY_TAG.Exotic))
        return true;
    } else if (effectiveCategory === 'martial') {
      if (gTags.includes(DND35E_PROFICIENCY_TAG.WeaponMartial) || gTags.includes(DND35E_PROFICIENCY_TAG.Martial))
        return true;
    } else if (
      gTags.includes(DND35E_PROFICIENCY_TAG.WeaponSimple) ||
      gTags.includes(DND35E_PROFICIENCY_TAG.Simple) ||
      gTags.includes(DND35E_PROFICIENCY_TAG.WeaponMartial) ||
      gTags.includes(DND35E_PROFICIENCY_TAG.Martial)
    ) {
      return true;
    }
    if (
      weaponIdsToCheck.some(
        (wId) =>
          gTags.includes(`${DND35E_PROFICIENCY_TAG.Prefix}${wId}`) ||
          gTags.includes(`${DND35E_PROFICIENCY_TAG.WeaponPrefix}${wId}`)
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates the nonproficiency attack penalty (`0` or `-4`) for a weapon based on its
 * resolved grip handedness and the actor's proficiencies/racial familiarity.
 */
export function evaluateNonproficiencyPenalty(
  weaponItemId: string | undefined,
  baseWeaponId: string | undefined,
  isExotic1HMartial2H: boolean | undefined,
  finalHandedness: 'light' | 'one_handed' | 'two_handed',
  dndData: Partial<DnD35EntityData> | undefined,
  familiaritySubtypes: ReadonlyArray<string> = [],
  proficiencyCategory?: 'simple' | 'martial' | 'exotic',
  classesRegistry?: Readonly<Record<string, DnD35ClassDefinition>>,
  featRegistry?: Readonly<Record<string, DnD35FeatDefinition>>
): number {
  const feats = dndData?.feats ?? [];
  const itemRegistry = getLastLoadedDnD35SystemContent()?.items;
  const rawWeaponIds = [...(weaponItemId ? [weaponItemId] : []), ...(baseWeaponId ? [baseWeaponId] : [])];
  const equivalentIds = rawWeaponIds
    .map((wId) => itemRegistry?.[wId]?.weaponStats?.proficiencyEquivalentWeaponId)
    .filter((id): id is string => id !== undefined);
  const weaponIdsToCheck = Array.from(new Set([...rawWeaponIds, ...equivalentIds]));
  const isDeityWeapon =
    dndData?.deityFavoredWeaponId !== undefined && weaponIdsToCheck.includes(dndData.deityFavoredWeaponId);

  if (isDeityWeapon) {
    return 0;
  }

  let effectiveCategory: 'simple' | 'martial' | 'exotic' =
    isExotic1HMartial2H === true && finalHandedness === 'two_handed'
      ? 'martial'
      : (proficiencyCategory ?? (isExotic1HMartial2H === true ? 'exotic' : 'simple'));

  if (effectiveCategory === 'exotic' && familiaritySubtypes.length > 0) {
    const actorSubtypes = new Set<string>([...(dndData?.raceId ? [dndData.raceId] : []), ...(dndData?.subtypes ?? [])]);
    if (familiaritySubtypes.some((sub) => actorSubtypes.has(sub))) {
      effectiveCategory = 'martial';
    }
  }

  const profTags = dndData?.grantedProficiencyTags ?? [];
  const hasExplicitProficiencyTag =
    (effectiveCategory === 'simple' &&
      (profTags.includes(DND35E_PROFICIENCY_TAG.Simple) ||
        profTags.includes(DND35E_PROFICIENCY_TAG.WeaponSimple) ||
        profTags.includes(DND35E_PROFICIENCY_TAG.Martial) ||
        profTags.includes(DND35E_PROFICIENCY_TAG.WeaponMartial))) ||
    (effectiveCategory === 'martial' &&
      (profTags.includes(DND35E_PROFICIENCY_TAG.Martial) || profTags.includes(DND35E_PROFICIENCY_TAG.WeaponMartial))) ||
    (effectiveCategory === 'exotic' &&
      (profTags.includes(DND35E_PROFICIENCY_TAG.Exotic) || profTags.includes(DND35E_PROFICIENCY_TAG.WeaponExotic))) ||
    weaponIdsToCheck.some(
      (wId) =>
        profTags.includes(`${DND35E_PROFICIENCY_TAG.Prefix}${wId}`) ||
        profTags.includes(`${DND35E_PROFICIENCY_TAG.WeaponPrefix}${wId}`) ||
        feats.includes(`${DND35E_PROFICIENCY_TAG.WeaponPrefix}${wId}`) ||
        feats.includes(`${DND35E_PROFICIENCY_TAG.Prefix}${wId}`)
    );
  if (hasExplicitProficiencyTag) {
    return 0;
  }

  if (hasDeclarativeWeaponProficiencyFromFeats(feats, effectiveCategory, weaponIdsToCheck, featRegistry)) {
    return 0;
  }

  if (effectiveCategory === 'exotic') {
    return NONPROFICIENCY_ATTACK_PENALTY;
  }

  // Simple or Martial proficiency check when classesRegistry and class tracks are present
  const classTracks = (dndData?.tracks ?? []).filter(
    (t) => t.levels > 0 && t.trackCategory !== 'racial_hd' && classesRegistry?.[t.trackId] !== undefined
  );
  if (!classesRegistry || classTracks.length === 0) {
    return 0;
  }

  for (const track of classTracks) {
    const classDef = classesRegistry[track.trackId];
    const classProfs = classDef?.proficiencies?.weapons ?? [];
    if (
      classProfs.includes(effectiveCategory) ||
      (effectiveCategory === 'simple' && classProfs.includes('martial')) ||
      weaponIdsToCheck.some((wId) => classProfs.includes(wId))
    ) {
      return 0;
    }
  }

  return NONPROFICIENCY_ATTACK_PENALTY;
}
