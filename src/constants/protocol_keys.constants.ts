/**
 * @file Canonical Tier 1 Core Console protocol key registries (`as const`) and typed key builders.
 * Contains ONLY engine-level protocol prefixes and universal trait/type/language keys — never Tier 3 content IDs.
 */

/** Canonical prefixes for `UseAbilityIntent.effectId` and hotbar ability payloads. */
export const CONSOLE_EFFECT_ID_PREFIX = {
  Pool: 'pool:',
  ItemAbility: 'item_ability:',
  Action: 'action:',
  ReallocatePoints: 'reallocate_points:'
} as const;

/** Union of canonical Console `effectId` prefixes. */
export type ConsoleEffectIdPrefix = (typeof CONSOLE_EFFECT_ID_PREFIX)[keyof typeof CONSOLE_EFFECT_ID_PREFIX];

/** Canonical generic Console action effect IDs. */
export const CONSOLE_ACTION_EFFECT_ID = {
  Charge: 'action:charge'
} as const;

/** Union of canonical generic Console action effect IDs. */
export type ConsoleActionEffectId = (typeof CONSOLE_ACTION_EFFECT_ID)[keyof typeof CONSOLE_ACTION_EFFECT_ID];

/** Canonical semantic tag namespace prefixes recognized by Tier 1 Console systems. */
export const CONSOLE_TAG_PREFIX = {
  Trait: 'trait:',
  Type: 'type:',
  Lang: 'lang:',
  Deity: 'deity:',
  Slot: 'slot:',
  Status: 'status:',
  Key: 'key:'
} as const;

/** Universal biological/physical trait tags read by Tier 1 Console systems. */
export const CONSOLE_TRAIT_TAG = {
  WaterBreathing: 'trait:water_breathing',
  Telepathy: 'trait:telepathy',
  Immovable: 'trait:immovable',
  ImmovableBare: 'immovable'
} as const;

/** Union of canonical Tier 1 biological/physical trait tags. */
export type ConsoleTraitTag = (typeof CONSOLE_TRAIT_TAG)[keyof typeof CONSOLE_TRAIT_TAG];

/** Universal creature-type tags read by Tier 1 Console systems (breath, corpse generation). */
export const CONSOLE_CREATURE_TYPE_TAG = {
  Undead: 'type:undead',
  Construct: 'type:construct',
  Elemental: 'type:elemental'
} as const;

/** Union of canonical Tier 1 creature-type tags. */
export type ConsoleCreatureTypeTag = (typeof CONSOLE_CREATURE_TYPE_TAG)[keyof typeof CONSOLE_CREATURE_TYPE_TAG];

/** Universal creature-subtype tags read by Tier 1 Console systems (e.g. incorporeal corpse suppression). */
export const CONSOLE_SUBTYPE_TAG = {
  Incorporeal: 'subtype:incorporeal'
} as const;

/** Union of canonical Tier 1 creature-subtype tags. */
export type ConsoleSubtypeTag = (typeof CONSOLE_SUBTYPE_TAG)[keyof typeof CONSOLE_SUBTYPE_TAG];

/** Universal language comprehension protocol tags read by `language.system.ts`. */
export const CONSOLE_LANG_TAG = {
  SpeakAll: 'lang:speak_all',
  ComprehendAll: 'lang:comprehend_all',
  SpeakCreatureTypePrefix: 'lang:speak_creature_type:'
} as const;

/** Union of canonical Tier 1 language comprehension tags. */
export type ConsoleLangTag = (typeof CONSOLE_LANG_TAG)[keyof typeof CONSOLE_LANG_TAG];

/**
 * Checks whether a `lang:*` protocol tag is a valid Tier 1 language comprehension protocol tag.
 * @param tag Raw tag string starting with `lang:`.
 * @returns True if `tag` matches `lang:speak_all`, `lang:comprehend_all`, or `lang:speak_creature_type:<non-empty>`.
 */
export function isValidConsoleLangTag(tag: string): boolean {
  if (tag === CONSOLE_LANG_TAG.SpeakAll || tag === CONSOLE_LANG_TAG.ComprehendAll) return true;
  if (tag.startsWith(CONSOLE_LANG_TAG.SpeakCreatureTypePrefix)) {
    return tag.slice(CONSOLE_LANG_TAG.SpeakCreatureTypePrefix.length).trim().length > 0;
  }
  return false;
}

/** Generic effect classification tags emitted by Tier 1 spatial/effect resolvers. */
export const CONSOLE_EFFECT_TAG = {
  Spell: 'spell',
  Supernatural: 'supernatural',
  Magic: 'magic',
  Aoe: 'aoe'
} as const;

/**
 * Builds a `pool:<poolId>` ability effect ID.
 * @param poolId Resource pool identifier.
 * @returns Canonical `pool:<poolId>` effect ID.
 */
export function buildPoolEffectId(poolId: string): string {
  return `${CONSOLE_EFFECT_ID_PREFIX.Pool}${poolId}`;
}

/**
 * Builds an `item_ability:<itemEntityId>:<abilityId>` ability effect ID.
 * @param itemEntityId Equipped/carried item entity ID.
 * @param abilityId Item ability identifier.
 * @returns Canonical `item_ability:<itemEntityId>:<abilityId>` effect ID.
 */
export function buildItemAbilityEffectId(itemEntityId: number, abilityId: string): string {
  return `${CONSOLE_EFFECT_ID_PREFIX.ItemAbility}${itemEntityId}:${abilityId}`;
}

/**
 * Parses an `item_ability:<itemEntityId>:<abilityId>` effect ID, returning `undefined` if malformed.
 * @param effectId Effect identifier string.
 * @returns Parsed `{ itemEntityId, abilityId }` or `undefined`.
 */
export function parseItemAbilityEffectId(
  effectId: string
): { readonly itemEntityId: number; readonly abilityId: string } | undefined {
  if (!effectId.startsWith(CONSOLE_EFFECT_ID_PREFIX.ItemAbility)) return undefined;
  const rest = effectId.slice(CONSOLE_EFFECT_ID_PREFIX.ItemAbility.length);
  const colonIdx = rest.indexOf(':');
  if (colonIdx <= 0) return undefined;
  const parsedId = Number(rest.slice(0, colonIdx));
  const abilityId = rest.slice(colonIdx + 1);
  if (!Number.isInteger(parsedId) || parsedId < 0 || abilityId.length === 0) return undefined;
  return { itemEntityId: parsedId, abilityId };
}

/**
 * Builds a `lang:speak_creature_type:<creatureType>` comprehension tag.
 * @param creatureType Canonical creature type ID.
 * @returns Canonical language comprehension tag.
 */
export function buildSpeakCreatureTypeTag(creatureType: string): string {
  return `${CONSOLE_LANG_TAG.SpeakCreatureTypePrefix}${creatureType}`;
}

/** Universal natural-healing and bleed-negation trait tags recognized by Tier 1 vitality systems. */
export const CONSOLE_VITALITY_TAG = {
  NegateBleed: 'trait:negate_bleed',
  DoubleNaturalHealing: 'trait:double_natural_healing'
} as const;

/** Canonical custom stat keys recognized by Tier 1 natural-healing and bleed resolvers. */
export const CONSOLE_VITALITY_STAT_KEY = {
  NaturalHealingPerRound: 'natural_healing_per_round',
  NaturalHealingMultiplier: 'natural_healing_multiplier',
  NegateBleed: 'negate_bleed'
} as const;

/** Canonical semantic tag namespace prefixes for terrain surface layers and vessel context. */
export const CONSOLE_ENVIRONMENT_TAG_PREFIX = {
  Surface: 'surface:',
  SurfaceDepthIn: 'surface_depth_in:',
  SurfaceDepthAtLeast: 'surface_depth_at_least:',
  VesselType: 'vessel_type:',
  VesselId: 'vessel:'
} as const;

/** Canonical vessel location context semantic tags. */
export const CONSOLE_VESSEL_TAG = {
  AboardVessel: 'context:aboard_vessel'
} as const;

/** Canonical depth thresholds (in inches) projected as `surface:<material>:min_<n>in` semantic tags. */
export const SURFACE_DEPTH_THRESHOLDS_INCHES = [1, 3, 6, 12] as const;
