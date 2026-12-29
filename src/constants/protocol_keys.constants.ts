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
  Key: 'key:',
  Bypass: 'bypass:'
} as const;

/** Builds a canonical resistance/DR bypass semantic tag (`bypass:<key>`). */
export function buildConsoleBypassTag(key: string): string {
  return `${CONSOLE_TAG_PREFIX.Bypass}${key}`;
}

/** Universal biological/physical trait tags read by Tier 1 Console systems. */
export const CONSOLE_TRAIT_TAG = {
  WaterBreathing: 'trait:water_breathing',
  Telepathy: 'trait:telepathy',
  Immovable: 'trait:immovable',
  ImmovableBare: 'immovable',
  EatAnyOrganicMatter: 'trait:eat_any_organic_matter',
  NoBreathe: 'trait:no_breathe'
} as const;

/** Settlement context tags emitted by `environment_tags.ts` (Gap 33). */
export const CONSOLE_SETTLEMENT_TAG = {
  InSettlement: 'context:in_settlement'
} as const;

/** Prefixes for settlement semantic tags (`settlement:category:<id>`, etc.). */
export const CONSOLE_SETTLEMENT_TAG_PREFIX = {
  Category: 'settlement:category:',
  MinCategory: 'settlement:min_category:',
  SizeRank: 'settlement:size_rank:'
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
  AboardVessel: 'context:aboard_vessel',
  Maritime: 'context:maritime'
} as const;

/** Canonical depth thresholds (in inches) projected as `surface:<material>:min_<n>in` semantic tags. */
export const SURFACE_DEPTH_THRESHOLDS_INCHES = [1, 3, 6, 12] as const;

/** Canonical status-effect protocol key prefixes recognized by `status-effect.system.ts`. */
export const CONSOLE_STATUS_KEY = {
  SuspendPrefix: 'suspend_status:',
  SuspendTagPrefix: 'suspend_status_tag:',
  SuspendEffectPrefix: 'suspend_status_effect:',
  EffectTagPoisonPrefix: 'effect:poison',
  EffectTagDiseasePrefix: 'effect:disease',
  LockTagPrefix: 'lock:',
  VectorTagPrefix: 'vector:',
  OriginTagPrefix: 'origin:'
} as const;

/** Builds a canonical `suspend_status_tag:<tag>` protocol key. */
export function buildSuspendStatusTagKey(tag: string): string {
  return `${CONSOLE_STATUS_KEY.SuspendTagPrefix}${tag}`;
}

/** Builds a canonical `suspend_status_effect:<effectId>` protocol key. */
export function buildSuspendStatusEffectKey(effectId: string): string {
  return `${CONSOLE_STATUS_KEY.SuspendEffectPrefix}${effectId}`;
}

/** Parses a status suspension protocol key into its strict target channel (`tag` vs `effect`). */
export function parseSuspendStatusKey(
  rawKey: string
): { readonly kind: 'tag' | 'effect'; readonly value: string } | undefined {
  if (rawKey.startsWith(CONSOLE_STATUS_KEY.SuspendEffectPrefix)) {
    const value = rawKey.slice(CONSOLE_STATUS_KEY.SuspendEffectPrefix.length).trim();
    return value.length > 0 ? { kind: 'effect', value } : undefined;
  }
  if (rawKey.startsWith(CONSOLE_STATUS_KEY.SuspendTagPrefix)) {
    const value = rawKey.slice(CONSOLE_STATUS_KEY.SuspendTagPrefix.length).trim();
    return value.length > 0 ? { kind: 'tag', value } : undefined;
  }
  if (rawKey.startsWith(CONSOLE_STATUS_KEY.SuspendPrefix)) {
    const value = rawKey.slice(CONSOLE_STATUS_KEY.SuspendPrefix.length).trim();
    return value.length > 0 ? { kind: 'tag', value } : undefined;
  }
  return undefined;
}

/** Canonical Tier 1 damage-instance classification tags. */
export const CONSOLE_DAMAGE_TAG = {
  DelayedBufferDrain: 'delayed_buffer_drain',
  Starvation: 'starvation',
  SecondaryStatus: 'secondary_status',
  CaveIn: 'cave_in'
} as const;

/** Canonical namespace prefixes separating actor-owned and item-owned resource pool keys. */
export const CONSOLE_RESOURCE_POOL_PREFIX = {
  Actor: 'actor:',
  Item: 'item:'
} as const;

/** Formats a namespaced actor resource pool key (`actor:<poolId>`). */
export function formatActorResourcePoolKey(poolId: string): string {
  return poolId.startsWith(CONSOLE_RESOURCE_POOL_PREFIX.Actor)
    ? poolId
    : `${CONSOLE_RESOURCE_POOL_PREFIX.Actor}${poolId}`;
}

/** Formats a namespaced item resource pool key (`item:<itemEntityId>:<poolId>`). */
export function formatItemResourcePoolKey(itemEntityId: number, poolId: string): string {
  return `${CONSOLE_RESOURCE_POOL_PREFIX.Item}${itemEntityId}:${poolId}`;
}

/** Parses a resource pool key into `{ scope: 'actor' | 'item', poolId, itemEntityId? }`. */
export function parseResourcePoolKey(key: string): {
  readonly scope: 'actor' | 'item';
  readonly poolId: string;
  readonly itemEntityId?: number | undefined;
} {
  if (key.startsWith(CONSOLE_RESOURCE_POOL_PREFIX.Item)) {
    const rest = key.slice(CONSOLE_RESOURCE_POOL_PREFIX.Item.length);
    const colonIdx = rest.indexOf(':');
    if (colonIdx > 0) {
      const parsedId = Number(rest.slice(0, colonIdx));
      const poolId = rest.slice(colonIdx + 1);
      if (Number.isInteger(parsedId) && parsedId >= 0 && poolId.length > 0) {
        return { scope: 'item', poolId, itemEntityId: parsedId };
      }
    }
  }
  if (key.startsWith(CONSOLE_RESOURCE_POOL_PREFIX.Actor)) {
    return {
      scope: 'actor',
      poolId: key.slice(CONSOLE_RESOURCE_POOL_PREFIX.Actor.length)
    };
  }
  return { scope: 'actor', poolId: key };
}

/** Canonical overlay lock ownership prefixes registered in `equipment_slots.ts`. */
export const CONSOLE_OVERLAY_OWNER_PREFIX = {
  Polymorph: 'polymorph',
  Chakra: 'chakra',
  Status: 'status',
  Equipment: 'equipment'
} as const;

/** Bounded FIFO history cap for expired status effect records per actor. */
export const MAX_EXPIRED_STATUS_HISTORY = 20 as const;

/** Coarse spatial bucket edge dimension (in tiles) for radius acceleration queries. */
export const SPATIAL_BUCKET_SIZE = 8 as const;

/** Generic Tier 1 item concealment semantic tags evaluated by crime confiscation & customs inspection. */
export const CONSOLE_CONCEALMENT_TAG = {
  Invisible: 'invisible',
  Visual: 'concealed:visual',
  Physical: 'concealed:physical',
  Extradimensional: 'concealed:extradimensional',
  Absolute: 'concealed:absolute'
} as const;

/** Union of canonical Tier 1 item concealment semantic tags. */
export type ConsoleConcealmentTag = (typeof CONSOLE_CONCEALMENT_TAG)[keyof typeof CONSOLE_CONCEALMENT_TAG];

/** Generic Tier 1 sense-piercing semantic tags checked on inspectors/guards against concealed items. */
export const CONSOLE_INSPECTION_SENSE_TAG = {
  SeeInvisibility: 'senses:see_invisibility',
  DetectMagic: 'senses:detect_magic',
  TrueSeeing: 'senses:true_seeing'
} as const;

/** Union of canonical Tier 1 inspection sense-piercing tags. */
export type ConsoleInspectionSenseTag =
  (typeof CONSOLE_INSPECTION_SENSE_TAG)[keyof typeof CONSOLE_INSPECTION_SENSE_TAG];

/** Default baseline Console turn energy cost when no ruleset cost override applies. */
export const DEFAULT_CONSOLE_ACTION_ENERGY = 100 as const;
