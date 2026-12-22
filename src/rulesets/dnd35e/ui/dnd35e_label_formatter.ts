/**
 * @file Canonical Tier 2 D&D 3.5e human-readable label formatters for parameterized feats,
 * targets, class features, and domains (preventing raw slug leaks like `weapon_focus:longsword`).
 */

import { parseParameterizedFeatId } from '../effect_bundle.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Converts an underscore/hyphen slug (`martial_weapon_proficiency`) into readable Title Case. */
export function formatSlugTitleCase(raw: string): string {
  return raw
    .trim()
    .split(/[_\-\s]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Resolves a human-readable display name for a parameterized feat/feature target slug
 * (e.g. `longsword`, `knowledge_arcana`, `evocation`, `bite`, `breath_weapon`).
 *
 * @param targetId Raw target identifier after `:`.
 * @param sys Optional loaded D&D 3.5e system content registries.
 * @returns Human-readable target label.
 */
export function formatDnD35eTargetLabel(targetId: string, sys?: DnD35SystemContent): string {
  const trimmed = targetId.trim();
  if (trimmed.length === 0) return '';
  if (sys) {
    const itemName = sys.items?.[trimmed]?.name;
    if (itemName) return itemName;
    const skillName = sys.skills?.[trimmed]?.name;
    if (skillName) return skillName;
    const featName = sys.feats?.[trimmed]?.name;
    if (featName) return featName;
    const maneuverName = sys.maneuvers?.[trimmed]?.name;
    if (maneuverName) return maneuverName;
    const soulmeldName = sys.soulmelds?.[trimmed]?.name;
    if (soulmeldName) return soulmeldName;
    const className = sys.classes?.[trimmed]?.name;
    if (className) return className;
    const domainName = sys.domains?.[trimmed]?.name;
    if (domainName) return domainName;
    const raceName = sys.races?.[trimmed]?.name;
    if (raceName) return raceName;
  }
  return formatSlugTitleCase(trimmed);
}

/**
 * Formats a raw or parameterized D&D 3.5e feat ID (`weapon_focus:longsword`) into a clean display label
 * (`Weapon Focus (Longsword)`) and optional description from `sys.feats`.
 *
 * @param rawFeatId Raw feat ID (optionally parameterized with `:target`).
 * @param sys Optional loaded D&D 3.5e system content registries.
 * @returns Formatted `{ name, description }`.
 */
export function formatDnD35eFeatLabel(
  rawFeatId: string,
  sys?: DnD35SystemContent
): { readonly name: string; readonly description?: string | undefined } {
  const directDef = sys?.feats?.[rawFeatId];
  if (directDef) {
    return {
      name: directDef.name,
      ...(directDef.description ? { description: directDef.description } : {})
    };
  }
  const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeatId);
  const baseDef = sys?.feats?.[baseFeatId];
  const baseName = baseDef?.name ?? formatSlugTitleCase(baseFeatId);
  const formattedName = targetId ? `${baseName} (${formatDnD35eTargetLabel(targetId, sys)})` : baseName;
  return {
    name: formattedName,
    ...(baseDef?.description ? { description: baseDef.description } : {})
  };
}

/**
 * Formats a raw or parameterized D&D 3.5e class feature ID into a human-readable label,
 * checking `classDef.featureDetails` across the actor's classes (or all classes in `sys`) first.
 *
 * @param rawFeatureId Raw class feature ID.
 * @param sys Optional loaded D&D 3.5e system content registries.
 * @param actorClassIds Optional class track IDs to search first for feature metadata.
 * @returns Formatted `{ name, description }`.
 */
export function formatDnD35eClassFeatureLabel(
  rawFeatureId: string,
  sys?: DnD35SystemContent,
  actorClassIds?: ReadonlyArray<string>
): { readonly name: string; readonly description?: string | undefined } {
  const { baseFeatId: baseFeatureId, targetId } = parseParameterizedFeatId(rawFeatureId);
  const lookupIds = targetId ? [rawFeatureId, baseFeatureId] : [rawFeatureId];

  if (sys?.classes) {
    const preferredClasses = actorClassIds
      ? actorClassIds.map((cid) => sys.classes[cid]).filter((c): c is NonNullable<typeof c> => c !== undefined)
      : [];
    const searchOrder =
      preferredClasses.length > 0 ? [...preferredClasses, ...Object.values(sys.classes)] : Object.values(sys.classes);
    for (const cls of searchOrder) {
      for (const candidateId of lookupIds) {
        const detail = cls.featureDetails?.[candidateId];
        if (detail?.name) {
          const name =
            targetId && candidateId === baseFeatureId
              ? `${detail.name} (${formatDnD35eTargetLabel(targetId, sys)})`
              : detail.name;
          return {
            name,
            ...(detail.description ? { description: detail.description } : {})
          };
        }
      }
    }
  }

  const baseName = formatSlugTitleCase(baseFeatureId);
  return {
    name: targetId ? `${baseName} (${formatDnD35eTargetLabel(targetId, sys)})` : baseName
  };
}

/**
 * Formats a Cleric/Deity domain ID (`war`, `healing`) into a clean display label (`Domain: War`).
 *
 * @param domainId Raw domain identifier.
 * @param sys Optional loaded D&D 3.5e system content registries.
 * @returns Formatted domain label.
 */
export function formatDnD35eDomainLabel(domainId: string, sys?: DnD35SystemContent): string {
  const name = sys?.domains?.[domainId]?.name ?? formatSlugTitleCase(domainId);
  return `Domain: ${name}`;
}
