import {
  type DnD35ClassDefinition,
  type DnD35FeatDefinition,
  type DnD35ItemDefinition,
  type DnD35SystemContent,
  getLastLoadedDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import type { HitDieTrack } from '../types/dnd35e.types.ts';
import type { ItemDefinition } from '../../../types/campaign.types.ts';
import { DND35E_CREATURE_TYPE_TAG, DND35E_PROFICIENCY_TAG } from '../constants/protocol_keys.constants.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';

/** Canonical summary of weapon, armor, and shield proficiencies for an actor or character draft. */
export interface ActorProficiencySummary {
  readonly proficientWeaponCategories: ReadonlyArray<'simple' | 'martial' | 'exotic'>;
  readonly proficientWeaponIds: ReadonlyArray<string>;
  readonly proficientArmorCategories: ReadonlyArray<'light' | 'medium' | 'heavy'>;
  readonly proficientShieldCategories: ReadonlyArray<'shield' | 'tower'>;
}

function applyProficiencyTagToSets(
  tag: string,
  weaponCategories: Set<'simple' | 'martial' | 'exotic'>,
  weaponIds: Set<string>,
  armorCategories: Set<'light' | 'medium' | 'heavy'>,
  shieldCategories: Set<'shield' | 'tower'>
): void {
  if (!tag.startsWith(DND35E_PROFICIENCY_TAG.Prefix)) return;
  switch (tag) {
    case DND35E_PROFICIENCY_TAG.Simple:
    case DND35E_PROFICIENCY_TAG.WeaponSimple:
      weaponCategories.add('simple');
      return;
    case DND35E_PROFICIENCY_TAG.Martial:
    case DND35E_PROFICIENCY_TAG.WeaponMartial:
      weaponCategories.add('martial');
      return;
    case DND35E_PROFICIENCY_TAG.Exotic:
    case DND35E_PROFICIENCY_TAG.WeaponExotic:
      weaponCategories.add('exotic');
      return;
    case DND35E_PROFICIENCY_TAG.LegacyArmorLight:
    case DND35E_PROFICIENCY_TAG.ArmorLight:
      armorCategories.add('light');
      return;
    case DND35E_PROFICIENCY_TAG.LegacyArmorMedium:
    case DND35E_PROFICIENCY_TAG.ArmorMedium:
      armorCategories.add('medium');
      return;
    case DND35E_PROFICIENCY_TAG.LegacyArmorHeavy:
    case DND35E_PROFICIENCY_TAG.ArmorHeavy:
      armorCategories.add('heavy');
      return;
    case DND35E_PROFICIENCY_TAG.LegacyShields:
    case DND35E_PROFICIENCY_TAG.LegacyShield:
    case DND35E_PROFICIENCY_TAG.ShieldAny:
      shieldCategories.add('shield');
      return;
    case DND35E_PROFICIENCY_TAG.LegacyTowerShield:
    case DND35E_PROFICIENCY_TAG.ShieldTower:
      shieldCategories.add('tower');
      shieldCategories.add('shield');
      return;
    default: {
      const suffix = tag.startsWith(DND35E_PROFICIENCY_TAG.WeaponPrefix)
        ? tag.slice(DND35E_PROFICIENCY_TAG.WeaponPrefix.length)
        : tag.slice(DND35E_PROFICIENCY_TAG.Prefix.length);
      if (suffix.length > 0) weaponIds.add(suffix);
    }
  }
}

function findMatchingProficiencyFeatDef(
  rawFeatId: string,
  featRegistry: Readonly<Record<string, DnD35FeatDefinition>> | undefined
): { readonly featDef: DnD35FeatDefinition; readonly targetSuffix?: string | undefined } | undefined {
  if (!featRegistry) return undefined;
  const colonIdx = rawFeatId.indexOf(':');
  if (colonIdx !== -1) {
    const baseId = rawFeatId.slice(0, colonIdx);
    const featDef = featRegistry[rawFeatId] ?? featRegistry[baseId];
    return featDef ? { featDef, targetSuffix: rawFeatId.slice(colonIdx + 1) } : undefined;
  }
  const direct = featRegistry[rawFeatId];
  if (direct) return { featDef: direct };
  for (const featDef of Object.values(featRegistry)) {
    if (
      featDef.effectBundle?.category === 'proficiency' &&
      featDef.repeatable?.targetCategory === 'weapon' &&
      rawFeatId.startsWith(`${featDef.id}_`)
    ) {
      return { featDef, targetSuffix: rawFeatId.slice(featDef.id.length + 1) };
    }
  }
  return undefined;
}

/**
 * Extracts weapon, armor, and shield proficiency categories and specific weapon IDs for an actor.
 */
export function collectActorProficiencies(
  tracks: ReadonlyArray<HitDieTrack>,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>,
  raceId: string | undefined,
  feats: ReadonlyArray<string>,
  tags: ReadonlyArray<string>,
  domains: ReadonlyArray<string>,
  deityFavoredWeaponId: string | undefined,
  sysContent?: Readonly<DnD35SystemContent>
): {
  readonly proficientWeaponCategories: ReadonlyArray<'simple' | 'martial' | 'exotic'>;
  readonly proficientWeaponIds: ReadonlyArray<string>;
  readonly proficientArmorCategories: ReadonlyArray<'light' | 'medium' | 'heavy'>;
  readonly proficientShieldCategories: ReadonlyArray<'shield' | 'tower'>;
} {
  const weaponCategories = new Set<'simple' | 'martial' | 'exotic'>();
  const weaponIds = new Set<string>();
  const armorCategories = new Set<'light' | 'medium' | 'heavy'>();
  const shieldCategories = new Set<'shield' | 'tower'>();

  for (const track of tracks) {
    if (track.levels <= 0) continue;
    const classDef = classRegistry[track.trackId];
    if (classDef) {
      for (const wp of classDef.proficiencies?.weapons ?? []) {
        if (wp === 'simple' || wp === 'martial' || wp === 'exotic') {
          weaponCategories.add(wp);
        } else {
          weaponIds.add(wp);
        }
      }
      for (const ap of classDef.proficiencies?.armor ?? []) {
        if (ap === 'light' || ap === 'medium' || ap === 'heavy') {
          armorCategories.add(ap);
        } else if (ap === 'shields') {
          shieldCategories.add('shield');
        } else if (ap === 'tower_shields') {
          shieldCategories.add('tower');
        }
      }
      for (const sp of classDef.proficiencies?.shields ?? []) {
        if (sp === 'tower_shields' || sp === 'tower') {
          shieldCategories.add('tower');
          shieldCategories.add('shield');
        } else if (sp !== 'none') {
          shieldCategories.add('shield');
        }
      }
    } else if (track.trackCategory === 'racial_hd' && sysContent) {
      const cTypeDef = sysContent.creatureTypes[track.trackId];
      for (const wp of cTypeDef?.weaponProficiencies ?? []) {
        if (wp === 'simple' || wp === 'martial' || wp === 'exotic') {
          weaponCategories.add(wp);
        } else if (wp !== 'natural') {
          weaponIds.add(wp);
        }
      }
      for (const ap of cTypeDef?.armorProficiencies ?? []) {
        if (ap === 'light' || ap === 'medium' || ap === 'heavy') {
          armorCategories.add(ap);
        } else if (ap === 'shields') {
          shieldCategories.add('shield');
        }
      }
    }
  }

  if (tags.includes(DND35E_CREATURE_TYPE_TAG.Outsider) || tags.includes('outsider')) {
    weaponCategories.add('simple');
    weaponCategories.add('martial');
  }

  const effectiveSys = sysContent ?? getLastLoadedDnD35SystemContent() ?? undefined;
  for (const tag of tags) {
    applyProficiencyTagToSets(tag, weaponCategories, weaponIds, armorCategories, shieldCategories);
  }

  for (const featId of feats) {
    const match = findMatchingProficiencyFeatDef(featId, effectiveSys?.feats);
    if (!match || match.featDef.effectBundle?.category !== 'proficiency') continue;
    if (match.targetSuffix && match.featDef.repeatable?.targetCategory === 'weapon') {
      if (match.targetSuffix === 'all') {
        for (const tag of match.featDef.effectBundle.grantedTags) {
          applyProficiencyTagToSets(tag, weaponCategories, weaponIds, armorCategories, shieldCategories);
        }
      } else {
        weaponIds.add(match.targetSuffix);
      }
      continue;
    }
    if (match.featDef.repeatable?.mode !== 'targeted') {
      for (const tag of match.featDef.effectBundle.grantedTags) {
        applyProficiencyTagToSets(tag, weaponCategories, weaponIds, armorCategories, shieldCategories);
      }
    }
  }

  const grantsDeityWeaponProf = domains.some(
    (domId) => sysContent?.domains[domId]?.grantsDeityFavoredWeaponProficiencyAndFocus === true
  );
  if (grantsDeityWeaponProf && deityFavoredWeaponId) {
    weaponIds.add(deityFavoredWeaponId);
  }

  if (raceId && sysContent?.races[raceId]) {
    const raceDef = sysContent.races[raceId]!;
    if (weaponCategories.has('martial')) {
      for (const famWeaponId of raceDef.weaponFamiliarityIds ?? []) {
        weaponIds.add(famWeaponId);
      }
    }
    for (const bundle of raceDef.traitBundles ?? []) {
      for (const gTag of bundle.grantedTags ?? []) {
        if (gTag.startsWith('proficiency:')) {
          weaponIds.add(gTag.slice('proficiency:'.length));
        }
      }
    }
  }

  if (sysContent) {
    for (const [itemId, rawDef] of Object.entries(sysContent.items)) {
      const itemDef = rawDef.baseItemId ? resolveEffectiveItemDefinition(rawDef, sysContent.items) : rawDef;
      const profCat = itemDef.weaponStats?.proficiencyCategory;
      const isMartial2HEquivalent =
        itemDef.weaponStats?.isExotic1HMartial2H === true && weaponCategories.has('martial');
      let inheritsWeaponId = false;
      let cursor: typeof rawDef | undefined = rawDef;
      const seen = new Set<string>();
      while (cursor?.baseItemId && !seen.has(cursor.baseItemId)) {
        seen.add(cursor.baseItemId);
        if (weaponIds.has(cursor.baseItemId)) {
          inheritsWeaponId = true;
          break;
        }
        cursor = sysContent.items[cursor.baseItemId];
      }
      if ((profCat && weaponCategories.has(profCat)) || isMartial2HEquivalent || inheritsWeaponId) {
        weaponIds.add(itemId);
      }
    }
  }

  if (sysContent) {
    for (const wId of Array.from(weaponIds)) {
      const equivId = sysContent.items[wId]?.weaponStats?.proficiencyEquivalentWeaponId;
      if (equivId) {
        weaponIds.add(equivId);
      }
    }
  }

  return {
    proficientWeaponCategories: Array.from(weaponCategories),
    proficientWeaponIds: Array.from(weaponIds),
    proficientArmorCategories: Array.from(armorCategories),
    proficientShieldCategories: Array.from(shieldCategories)
  };
}

/**
 * Canonical SPOC predicate evaluating whether an actor with `profs` is proficient with `rawItemDef`
 * (resolving `baseItemId` inheritance chains so Masterwork, Cold Iron, Adamantine, and Magic variants
 * inherit proficiency cleanly from their base weapon/armor/shield prototype).
 *
 * @param rawItemDef Candidate item definition (base or variant).
 * @param itemsRegistry Item registry used to resolve `baseItemId` chains.
 * @param profs Actor's resolved proficiency summary.
 * @returns `true` if proficient (or if the item does not require weapon/armor/shield proficiency).
 */
export function isActorProficientWithItem(
  rawItemDef: DnD35ItemDefinition | ItemDefinition,
  itemsRegistry: Readonly<Record<string, DnD35ItemDefinition | ItemDefinition | unknown>>,
  profs: ActorProficiencySummary
): boolean {
  const eff = resolveEffectiveItemDefinition(
    rawItemDef as DnD35ItemDefinition,
    itemsRegistry as Record<string, DnD35ItemDefinition | unknown>
  );

  if (eff.category === 'weapon' || eff.weaponStats !== undefined) {
    const profCat = eff.weaponStats?.proficiencyCategory;
    if (profCat !== undefined && profs.proficientWeaponCategories.includes(profCat)) {
      return true;
    }
    if (eff.weaponStats?.isExotic1HMartial2H === true && profs.proficientWeaponCategories.includes('martial')) {
      return true;
    }

    const candidateIds = new Set<string>([rawItemDef.id, eff.id]);
    let cursor: DnD35ItemDefinition | undefined = rawItemDef as DnD35ItemDefinition;
    const seen = new Set<string>();
    while (cursor?.baseItemId && !seen.has(cursor.baseItemId)) {
      seen.add(cursor.baseItemId);
      candidateIds.add(cursor.baseItemId);
      cursor = itemsRegistry[cursor.baseItemId] as DnD35ItemDefinition | undefined;
    }
    if (eff.weaponStats?.proficiencyEquivalentWeaponId) {
      candidateIds.add(eff.weaponStats.proficiencyEquivalentWeaponId);
    }

    for (const id of candidateIds) {
      if (profs.proficientWeaponIds.includes(id)) {
        return true;
      }
    }
    return false;
  }

  if (eff.category === 'armor' || eff.armorStats !== undefined) {
    const aCat = eff.armorStats?.armorCategory;
    if (aCat === 'light' || aCat === 'medium' || aCat === 'heavy') {
      return profs.proficientArmorCategories.includes(aCat);
    }
    if (aCat === 'tower_shield') {
      return profs.proficientShieldCategories.includes('tower');
    }
    if (aCat === 'shield') {
      const isTower = eff.tags?.includes('tower_shield') ?? false;
      return isTower
        ? profs.proficientShieldCategories.includes('tower')
        : profs.proficientShieldCategories.includes('shield') || profs.proficientShieldCategories.includes('tower');
    }
    return true;
  }

  return true;
}
