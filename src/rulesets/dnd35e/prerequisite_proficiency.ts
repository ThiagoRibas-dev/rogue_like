import { DND35E_PROFICIENCY_TAG } from './constants/protocol_keys.constants.ts';
import type { PrerequisiteEvalContext, PrerequisiteNode } from './prerequisite_types.ts';
import {
  type DnD35FeatDefinition,
  type DnD35ItemDefinition,
  getLastLoadedDnD35SystemContent
} from './types/dnd35e_system.types.ts';

/** Targets for weapon feats that are universally proficient per D&D 3.5e SRD. */
const AUTO_PROFICIENT_WEAPON_TARGETS: ReadonlySet<string> = new Set([
  'unarmed_strike',
  'grapple',
  'ray',
  'bite',
  'claw',
  'slam',
  'gore',
  'sting',
  'tail_slap',
  'tentacle',
  'hoof',
  'wing',
  'talon',
  'pincers',
  'spikes'
]);

function getEquivalentWeaponId(
  weaponId: string,
  itemRegistry?: Readonly<Record<string, DnD35ItemDefinition>>
): string | undefined {
  const registry = itemRegistry ?? getLastLoadedDnD35SystemContent()?.items;
  return registry?.[weaponId]?.weaponStats?.proficiencyEquivalentWeaponId;
}

function collectProficiencyTagsFromFeats(
  feats: ReadonlyArray<string>,
  featRegistry: Readonly<Record<string, DnD35FeatDefinition>> | undefined
): ReadonlyArray<string> {
  if (!featRegistry) return [];
  const tags: string[] = [];
  for (const rawFeatId of feats) {
    const colonIdx = rawFeatId.indexOf(':');
    const baseId = colonIdx !== -1 ? rawFeatId.slice(0, colonIdx) : rawFeatId;
    const featDef = featRegistry[rawFeatId] ?? featRegistry[baseId];
    if (!featDef || featDef.effectBundle?.category !== 'proficiency') continue;
    const targetSuffix = colonIdx !== -1 ? rawFeatId.slice(colonIdx + 1) : undefined;
    if (targetSuffix !== undefined && featDef.repeatable?.targetCategory === 'weapon') {
      if (targetSuffix === 'all') {
        tags.push(...featDef.effectBundle.grantedTags);
      } else {
        tags.push(
          `${DND35E_PROFICIENCY_TAG.Prefix}${targetSuffix}`,
          `${DND35E_PROFICIENCY_TAG.WeaponPrefix}${targetSuffix}`
        );
      }
      continue;
    }
    if (featDef.repeatable?.mode !== 'targeted') {
      tags.push(...featDef.effectBundle.grantedTags);
    }
  }
  return tags;
}

function hasTargetedWeaponProficiencyFromFeats(
  feats: ReadonlyArray<string>,
  targetWeaponId: string,
  equivWeaponId: string | undefined,
  featRegistry: Readonly<Record<string, DnD35FeatDefinition>> | undefined,
  weaponCategory: 'simple' | 'martial' | 'exotic' | undefined
): boolean {
  if (!featRegistry) return false;
  const weaponMatches = (suffix: string): boolean =>
    suffix === targetWeaponId || (equivWeaponId !== undefined && suffix === equivWeaponId);
  const categoryAllowed = (filter: 'simple' | 'martial' | 'exotic' | undefined): boolean => {
    if (filter === undefined || weaponCategory === undefined) return true;
    if (weaponCategory === 'exotic') return filter === 'exotic';
    if (weaponCategory === 'martial') return filter === 'martial' || filter === 'exotic';
    return true;
  };
  for (const rawFeatId of feats) {
    const colonIdx = rawFeatId.indexOf(':');
    if (colonIdx !== -1) {
      const baseId = rawFeatId.slice(0, colonIdx);
      const suffix = rawFeatId.slice(colonIdx + 1);
      const featDef = featRegistry[baseId];
      if (
        featDef?.effectBundle?.category === 'proficiency' &&
        featDef.repeatable?.targetCategory === 'weapon' &&
        weaponMatches(suffix) &&
        categoryAllowed(featDef.repeatable.weaponProficiencyFilter)
      ) {
        return true;
      }
      continue;
    }
    for (const featDef of Object.values(featRegistry)) {
      if (
        featDef.effectBundle?.category === 'proficiency' &&
        featDef.repeatable?.targetCategory === 'weapon' &&
        rawFeatId.startsWith(`${featDef.id}_`)
      ) {
        const suffix = rawFeatId.slice(featDef.id.length + 1);
        if (weaponMatches(suffix) && categoryAllowed(featDef.repeatable.weaponProficiencyFilter)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Checks whether `feats` contains `baseFeatId` parameterized for `targetId`
 * (including declarative `proficiencyEquivalentWeaponId` equivalence).
 */
export function hasTargetedFeatInList(feats: ReadonlyArray<string>, baseFeatId: string, targetId: string): boolean {
  if (feats.includes(`${baseFeatId}:${targetId}`) || feats.includes(`${baseFeatId}_${targetId}`)) {
    return true;
  }
  const equivWeaponId = getEquivalentWeaponId(targetId);
  if (equivWeaponId !== undefined) {
    return feats.includes(`${baseFeatId}:${equivWeaponId}`) || feats.includes(`${baseFeatId}_${equivWeaponId}`);
  }
  return false;
}

/**
 * Evaluates a `has_proficiency` node against `PrerequisiteEvalContext`.
 */
export function evaluateProficiencyPrerequisite(
  node: Extract<PrerequisiteNode, { readonly type: 'has_proficiency' }>,
  context: PrerequisiteEvalContext
): boolean {
  const categories = context.proficientWeaponCategories ?? [];
  const weaponIds = context.proficientWeaponIds ?? [];
  const armorCats = context.proficientArmorCategories ?? [];
  const shieldCats = context.proficientShieldCategories ?? [];
  const sys = getLastLoadedDnD35SystemContent();
  const profTags = new Set<string>([...context.tags, ...collectProficiencyTagsFromFeats(context.feats, sys?.feats)]);

  switch (node.scope) {
    case 'martial_all':
      return (
        categories.includes('martial') ||
        profTags.has(DND35E_PROFICIENCY_TAG.Martial) ||
        profTags.has(DND35E_PROFICIENCY_TAG.WeaponMartial)
      );
    case 'simple_all':
      return (
        categories.includes('simple') ||
        profTags.has(DND35E_PROFICIENCY_TAG.Simple) ||
        profTags.has(DND35E_PROFICIENCY_TAG.WeaponSimple)
      );
    case 'armor_light':
      return (
        armorCats.includes('light') ||
        profTags.has(DND35E_PROFICIENCY_TAG.LegacyArmorLight) ||
        profTags.has(DND35E_PROFICIENCY_TAG.ArmorLight)
      );
    case 'armor_medium':
      return (
        armorCats.includes('medium') ||
        profTags.has(DND35E_PROFICIENCY_TAG.LegacyArmorMedium) ||
        profTags.has(DND35E_PROFICIENCY_TAG.ArmorMedium)
      );
    case 'armor_heavy':
      return (
        armorCats.includes('heavy') ||
        profTags.has(DND35E_PROFICIENCY_TAG.LegacyArmorHeavy) ||
        profTags.has(DND35E_PROFICIENCY_TAG.ArmorHeavy)
      );
    case 'shield':
      return (
        shieldCats.includes('shield') ||
        profTags.has(DND35E_PROFICIENCY_TAG.LegacyShields) ||
        profTags.has(DND35E_PROFICIENCY_TAG.ShieldAny) ||
        profTags.has(DND35E_PROFICIENCY_TAG.LegacyShield)
      );
    case 'tower_shield':
      return (
        shieldCats.includes('tower') ||
        profTags.has(DND35E_PROFICIENCY_TAG.LegacyTowerShield) ||
        profTags.has(DND35E_PROFICIENCY_TAG.ShieldTower)
      );
    case 'selected_weapon':
    case 'weapon': {
      const targetWeaponId = node.weaponId ?? context.targetId;
      if (targetWeaponId === undefined) {
        if (context.proficientWeaponCategories === undefined && context.proficientWeaponIds === undefined) {
          return true;
        }
        return categories.length > 0 || weaponIds.length > 0;
      }
      if (AUTO_PROFICIENT_WEAPON_TARGETS.has(targetWeaponId)) return true;
      if (weaponIds.includes(targetWeaponId)) return true;
      const equivWeaponId = getEquivalentWeaponId(targetWeaponId, sys?.items);
      if (equivWeaponId !== undefined && weaponIds.includes(equivWeaponId)) return true;
      const weaponCategory = sys?.items?.[targetWeaponId]?.weaponStats?.proficiencyCategory;
      if (
        profTags.has(`${DND35E_PROFICIENCY_TAG.Prefix}${targetWeaponId}`) ||
        profTags.has(`${DND35E_PROFICIENCY_TAG.WeaponPrefix}${targetWeaponId}`) ||
        (equivWeaponId !== undefined &&
          (profTags.has(`${DND35E_PROFICIENCY_TAG.Prefix}${equivWeaponId}`) ||
            profTags.has(`${DND35E_PROFICIENCY_TAG.WeaponPrefix}${equivWeaponId}`))) ||
        hasTargetedWeaponProficiencyFromFeats(context.feats, targetWeaponId, equivWeaponId, sys?.feats, weaponCategory)
      ) {
        return true;
      }
      if (weaponCategory === 'simple') {
        return (
          categories.includes('simple') ||
          categories.includes('martial') ||
          profTags.has(DND35E_PROFICIENCY_TAG.Simple) ||
          profTags.has(DND35E_PROFICIENCY_TAG.WeaponSimple) ||
          (context.proficientWeaponCategories === undefined && context.proficientWeaponIds === undefined)
        );
      }
      if (weaponCategory === 'martial') {
        return (
          categories.includes('martial') ||
          profTags.has(DND35E_PROFICIENCY_TAG.Martial) ||
          profTags.has(DND35E_PROFICIENCY_TAG.WeaponMartial) ||
          (context.proficientWeaponCategories === undefined && context.proficientWeaponIds === undefined)
        );
      }
      if (weaponCategory === 'exotic') {
        return (
          categories.includes('exotic') ||
          profTags.has(DND35E_PROFICIENCY_TAG.Exotic) ||
          profTags.has(DND35E_PROFICIENCY_TAG.WeaponExotic)
        );
      }
      return categories.includes('exotic');
    }
  }
}
