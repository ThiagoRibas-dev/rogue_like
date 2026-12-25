/**
 * @file Declarative D&D 3.5e Regeneration SPOC helper.
 * Collects active `DnD35RegenerationProfile` entries from race/tier/subtype/template/feat bundles,
 * suppressing supernatural (`su`) regeneration inside antimagic zones, and evaluates lethal bypass tags.
 */

import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { collectActorEffectBundles } from '../effect_bundle.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35RegenerationProfile, DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Damage tags that are never converted to nonlethal by Regeneration (SRD: starvation, suffocation, death effects, drain, extract). */
const UNCONVERTIBLE_DAMAGE_TAGS: ReadonlySet<string> = new Set([
  'starvation',
  'suffocation',
  'thirst',
  'death',
  'death_effect',
  'ability_drain',
  'extract'
]);

/**
 * Collects all currently active `DnD35RegenerationProfile` entries on an actor.
 * Supernatural (`category: 'su'`) regeneration is suppressed while inside an antimagic zone.
 *
 * @param state Current immutable GameState (for antimagic zone checks).
 * @param entityId Subject actor entity ID.
 * @param dndData Actor's `DnD35EntityData`.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Active regeneration profiles.
 */
export function collectActorRegenerationProfiles(
  state: Readonly<GameState>,
  entityId: EntityId,
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined
): ReadonlyArray<DnD35RegenerationProfile> {
  if (!sysContent) return [];
  const rawProfiles: DnD35RegenerationProfile[] = [];
  for (const { bundle } of collectActorEffectBundles(dndData, sysContent)) {
    if (bundle.regeneration) {
      rawProfiles.push(bundle.regeneration);
    }
  }

  if (rawProfiles.length === 0) return [];
  const hasSu = rawProfiles.some((p) => p.category === 'su');
  if (!hasSu) return rawProfiles;
  const inAmf = isEntityInAntimagicZone(state, entityId);
  return inAmf ? rawProfiles.filter((p) => p.category !== 'su') : rawProfiles;
}

/**
 * Returns `true` if incoming damage tags bypass the given regeneration profile and deal lethal HP damage.
 *
 * @param profile Active regeneration profile.
 * @param damageTags Semantic tags attached to the incoming damage instance.
 * @param resolvedDamageType Resolved canonical damage type string (e.g. `'fire'`, `'acid'`, `'slashing'`).
 * @returns True if damage deals normal lethal damage; false if regeneration converts it to nonlethal.
 */
export function doesDamageBypassRegeneration(
  profile: DnD35RegenerationProfile,
  damageTags: ReadonlyArray<string>,
  resolvedDamageType: string
): boolean {
  if (resolvedDamageType === 'untyped' && damageTags.includes('untyped')) return true;
  for (const tag of damageTags) {
    if (UNCONVERTIBLE_DAMAGE_TAGS.has(tag)) return true;
  }
  const tagSet = new Set<string>([...damageTags, resolvedDamageType]);
  if (profile.requireAllBypassTags) {
    return profile.lethalBypassDamageTagsAny.every((req) => tagSet.has(req));
  }
  return profile.lethalBypassDamageTagsAny.some((req) => tagSet.has(req));
}

/**
 * Determines whether incoming damage is converted to nonlethal across all active regeneration profiles.
 * A damage instance is converted only if at least one active regeneration profile applies AND none of them
 * are bypassed by the incoming damage tags.
 *
 * @param profiles Active regeneration profiles on the defender.
 * @param damageTags Tags on the damage instance.
 * @param resolvedDamageType Resolved damage type.
 * @returns True if damage should be redirected to `nonlethalDamage`.
 */
export function shouldConvertDamageToNonlethal(
  profiles: ReadonlyArray<DnD35RegenerationProfile>,
  damageTags: ReadonlyArray<string>,
  resolvedDamageType: string
): boolean {
  if (profiles.length === 0) return false;
  return profiles.every((p) => !doesDamageBypassRegeneration(p, damageTags, resolvedDamageType));
}
