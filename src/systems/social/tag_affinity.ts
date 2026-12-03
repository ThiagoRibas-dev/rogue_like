/**
 * @file Shared Tier 1 Console tag-affinity & taboo scoring SPOC (`Rule #23`).
 * Reused across NPC gift evaluation (`social_action_executor.ts`), *Elona/Elin* altar offerings
 * (`religion.system.ts`), inter-faith relation polarity, and indirect clergy/devout opinion projection.
 */

import {
  DEITY_RELATION_ALLIED_MIN,
  DEITY_RELATION_RIVAL_MAX,
  GIFT_DISLIKED_AFFINITY_THRESHOLD,
  GIFT_LIKED_AFFINITY_THRESHOLD,
  GIFT_LOVED_AFFINITY_THRESHOLD,
  TAG_AFFINITY_ABHORRED_MAX,
  TAG_AFFINITY_SACRED_MIN
} from '../../constants/social.constants.ts';

/** Graduated 6-tier item/offering tag affinity classification shared across gifts and altar offerings. */
export type ItemTagAffinityTier = 'sacred' | 'loved' | 'liked' | 'neutral' | 'disliked' | 'abhorred';
/** Alias for {@link ItemTagAffinityTier}. */
export type ItemAffinityTier = ItemTagAffinityTier;

/** Structured evaluation result returned by {@link evaluateItemTagAffinity}. */
export interface ItemTagAffinityResult {
  readonly tier: ItemTagAffinityTier;
  readonly peakScore: number;
  readonly matchedTabooTag?: string | undefined;
  readonly matchedTabooTags: ReadonlyArray<string>;
  readonly strongestTag?: string | undefined;
}

/** Inter-patron or patron-to-entity relation polarity derived from shared `tagAffinities` and `tabooTags`. */
export type RelationPolarity = 'allied' | 'neutral' | 'rival';

/**
 * Collects canonical item affinity tags (`tags`, `category:<cat>`, `<cat>`, `item:<id>`, `<id>`).
 */
export function collectItemAffinityTags(
  itemId: string,
  category?: string,
  extraTags: ReadonlyArray<string> = []
): ReadonlyArray<string> {
  const tags = new Set<string>([
    ...extraTags,
    `item:${itemId}`,
    itemId,
    ...(category ? [`category:${category}`, category] : [])
  ]);
  return Array.from(tags);
}

/**
 * Evaluates a candidate item's semantic tags against any `tagAffinities` (`-100..+100`) and `tabooTags`
 * profile (whether from an NPC's `PreferencesComponent` or a patron's `DeityDefinition`).
 *
 * @param tagAffinities Record mapping semantic tags to `-100..+100` affinity weights.
 * @param tabooTags Hard taboo tags that immediately classify matching items as `'abhorred'`.
 * @param itemTags Semantic tags present on the item (`tags`, `category:<cat>`, `item:<id>`, `material:<mat>`).
 * @returns Structured {@link ItemTagAffinityResult}.
 */
export function evaluateItemTagAffinity(
  tagAffinities: Readonly<Record<string, number>>,
  tabooTags: ReadonlyArray<string>,
  itemTags: ReadonlyArray<string>
): ItemTagAffinityResult {
  const matchedTabooTags = itemTags.filter((tag) => tabooTags.includes(tag));
  if (matchedTabooTags.length > 0) {
    const firstTaboo = matchedTabooTags[0]!;
    return {
      tier: 'abhorred',
      peakScore: -100,
      matchedTabooTag: firstTaboo,
      matchedTabooTags,
      strongestTag: firstTaboo
    };
  }

  let bestScore: number | undefined;
  let bestTag: string | undefined;
  let worstScore: number | undefined;
  let worstTag: string | undefined;

  for (const tag of itemTags) {
    const val = tagAffinities[tag];
    if (val === undefined) continue;
    if (bestScore === undefined || val > bestScore) {
      bestScore = val;
      bestTag = tag;
    }
    if (worstScore === undefined || val < worstScore) {
      worstScore = val;
      worstTag = tag;
    }
  }

  if (worstScore !== undefined && worstScore <= TAG_AFFINITY_ABHORRED_MAX) {
    return {
      tier: 'abhorred',
      peakScore: worstScore,
      matchedTabooTags: worstTag ? [worstTag] : [],
      ...(worstTag !== undefined ? { matchedTabooTag: worstTag, strongestTag: worstTag } : {})
    };
  }
  if (worstScore !== undefined && worstScore <= GIFT_DISLIKED_AFFINITY_THRESHOLD) {
    return {
      tier: 'disliked',
      peakScore: worstScore,
      matchedTabooTags: [],
      ...(worstTag !== undefined ? { strongestTag: worstTag } : {})
    };
  }
  if (bestScore !== undefined && bestScore >= TAG_AFFINITY_SACRED_MIN) {
    return {
      tier: 'sacred',
      peakScore: bestScore,
      matchedTabooTags: [],
      ...(bestTag !== undefined ? { strongestTag: bestTag } : {})
    };
  }
  if (bestScore !== undefined && bestScore >= GIFT_LOVED_AFFINITY_THRESHOLD) {
    return {
      tier: 'loved',
      peakScore: bestScore,
      matchedTabooTags: [],
      ...(bestTag !== undefined ? { strongestTag: bestTag } : {})
    };
  }
  if (bestScore !== undefined && bestScore >= GIFT_LIKED_AFFINITY_THRESHOLD) {
    return {
      tier: 'liked',
      peakScore: bestScore,
      matchedTabooTags: [],
      ...(bestTag !== undefined ? { strongestTag: bestTag } : {})
    };
  }

  return {
    tier: 'neutral',
    peakScore: bestScore ?? worstScore ?? 0,
    matchedTabooTags: [],
    ...(bestTag !== undefined ? { strongestTag: bestTag } : {})
  };
}

/**
 * Evaluates a deity/patron's relation polarity (`'allied' | 'neutral' | 'rival'`) toward an entity,
 * faction, race, creature type, or other deity described by `targetTags`, using the patron's shared
 * `tagAffinities` and `tabooTags`.
 *
 * @param profile Object holding `tagAffinities` and `tabooTags`.
 * @param targetTags Semantic tags describing the target (e.g. `['deity:heironeous']`, `['type:undead']`), or a bare deity ID string.
 * @returns Resolved `polarity`, `score`, and optional `matchedTag`.
 */
export function evaluateDeityRelationPolarity(
  profile:
    | {
        readonly tagAffinities: Readonly<Record<string, number>>;
        readonly tabooTags: ReadonlyArray<string>;
      }
    | undefined,
  targetTags: ReadonlyArray<string> | string
): { readonly polarity: RelationPolarity; readonly score: number; readonly matchedTag?: string | undefined } {
  if (!profile) {
    return { polarity: 'neutral', score: 0 };
  }
  const normalizedTags: ReadonlyArray<string> =
    typeof targetTags === 'string'
      ? [targetTags.startsWith('deity:') ? targetTags : `deity:${targetTags}`, targetTags]
      : targetTags;

  for (const tag of normalizedTags) {
    if (profile.tabooTags.includes(tag)) {
      return { polarity: 'rival', score: -100, matchedTag: tag };
    }
  }

  let bestScore = 0;
  let bestTag: string | undefined;
  let worstScore = 0;
  let worstTag: string | undefined;
  for (const tag of normalizedTags) {
    const val = profile.tagAffinities[tag];
    if (val === undefined) continue;
    if (val > bestScore) {
      bestScore = val;
      bestTag = tag;
    }
    if (val < worstScore) {
      worstScore = val;
      worstTag = tag;
    }
  }

  if (worstScore <= DEITY_RELATION_RIVAL_MAX) {
    return { polarity: 'rival', score: worstScore, ...(worstTag !== undefined ? { matchedTag: worstTag } : {}) };
  }
  if (bestScore >= DEITY_RELATION_ALLIED_MIN) {
    return { polarity: 'allied', score: bestScore, ...(bestTag !== undefined ? { matchedTag: bestTag } : {}) };
  }
  const matchedTag = bestScore !== 0 ? bestTag : worstTag;
  return {
    polarity: 'neutral',
    score: bestScore !== 0 ? bestScore : worstScore,
    ...(matchedTag !== undefined ? { matchedTag } : {})
  };
}
