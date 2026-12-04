/**
 * @file Canonical constants for Milestone 213 Personal Ambitions, Universal Item Legacy / Heirlooms,
 * Heir Succession, and Declarative Campaign End-State / `LegacySummaryDTO` Framework.
 */

/** System rumor rule ID used by `gossip.system.ts` to propagate storied item legacy and heirloom legends. */
export const ITEM_LEGACY_RUMOR_RULE_ID = '__item_legacy_rumor__' as const;

/** Prefix used on `ItemOverlayEntry.overlayId` and `sourcePath` for universal item legacy overlays. */
export const ITEM_LEGACY_OVERLAY_PREFIX = 'item_legacy:' as const;

/** Default track ID initialized when an item is consecrated as a generational family heirloom. */
export const DEFAULT_HEIRLOOM_TRACK_ID = 'family_heirloom' as const;

/** Semantic tag projected onto any item entity bearing an active `ItemLegacyComponent`. */
export const LEGACY_ITEM_TAG = 'legacy:item' as const;

/** Semantic tag projected onto any item designated as a generational family heirloom. */
export const HEIRLOOM_TAG = 'heirloom' as const;

/** Semantic tag identifying quest-critical items that always transfer across heir succession. */
export const QUEST_ITEM_TAG = 'quest_item' as const;

/** Default maximum number of designated family heirlooms per household estate. */
export const DEFAULT_MAX_HEIRLOOMS_PER_HOUSEHOLD = 3 as const;

/** Default fame score gained by a legacy item each time it passes to a new generation. */
export const DEFAULT_HEIRLOOM_FAME_PER_GENERATION = 25 as const;

/** Default fame score gained by a legacy item when a notable deed is recorded with it. */
export const DEFAULT_HEIRLOOM_FAME_PER_DEED = 15 as const;

/** Default rumor propagation delay (in turns) when a legacy item or heirloom advances in legend. */
export const DEFAULT_ITEM_LEGACY_RUMOR_DELAY = 2 as const;

/** Default mood boost when an actor fulfills a personal ambition (if not overridden in `rules.psychology`). */
export const DEFAULT_AMBITION_FULFILLED_MOOD_DELTA = 15 as const;

/** Default stress reduction when an actor fulfills a personal ambition. */
export const DEFAULT_AMBITION_FULFILLED_STRESS_DELTA = -10 as const;

/** Default mood penalty when an actor fails a personal ambition. */
export const DEFAULT_AMBITION_FAILED_MOOD_DELTA = -15 as const;

/** Default stress increase when an actor fails a personal ambition. */
export const DEFAULT_AMBITION_FAILED_STRESS_DELTA = 15 as const;

/** Default duration (in turns) for an ambition fulfillment or failure thought. */
export const DEFAULT_AMBITION_THOUGHT_DURATION_TURNS = 200 as const;

/** Default thought slot key emitted on ambition fulfillment. */
export const AMBITION_FULFILLED_THOUGHT_SLOT = 'ambition_fulfilled' as const;

/** Default thought slot key emitted on ambition failure. */
export const AMBITION_FAILED_THOUGHT_SLOT = 'ambition_failed' as const;

/** Maximum number of chronicle highlights surfaced in `LegacySummaryDTO`. */
export const MAX_LEGACY_CHRONICLE_HIGHLIGHTS = 12 as const;

/** Default life stage IDs eligible to inherit control as an active protagonist heir when not overridden in `rules.lifeSim`. */
export const DEFAULT_SUCCESSION_ELIGIBLE_STAGE_IDS: ReadonlyArray<string> = [
  'adult',
  'mature',
  'middle_aged',
  'old',
  'elder',
  'venerable'
];

/** Juvenile life-stage semantic tags that disqualify an actor from immediate heir succession by default. */
export const JUVENILE_STAGE_TAGS: ReadonlySet<string> = new Set([
  'stage:egg',
  'stage:infant',
  'stage:hatchling',
  'stage:child',
  'stage:juvenile',
  'stage:young'
]);

/** Kinship and domestic bond kinds in `SocialGraphComponent` eligible for heir succession lookup. */
export const SUCCESSION_KIN_BOND_KINDS: ReadonlyArray<string> = [
  'child',
  'adopted_child',
  'spouse',
  'partner',
  'sibling',
  'parent',
  'kin'
];

/** Default declarative heirloom scaling tiers used when `rules.lifeSim.heirloomScaling.tiers` is not specified. */
export const DEFAULT_HEIRLOOM_TIER_RULES = [
  {
    tierId: 'keepsake',
    label: 'Keepsake',
    minGeneration: 1,
    minFame: 0,
    bonusMagnitude: 0,
    bonusType: 'sacred',
    targetStats: ['attack_bonus', 'damage_bonus'],
    emitRumor: false
  },
  {
    tierId: 'storied',
    label: 'Storied Heirloom',
    minGeneration: 2,
    minFame: 25,
    bonusMagnitude: 1,
    bonusType: 'sacred',
    targetStats: ['attack_bonus', 'damage_bonus'],
    emitRumor: true
  },
  {
    tierId: 'fabled',
    label: 'Fabled Lineage Relic',
    minGeneration: 3,
    minFame: 50,
    bonusMagnitude: 2,
    bonusType: 'sacred',
    targetStats: ['attack_bonus', 'damage_bonus', 'saving_throws_all'],
    emitRumor: true
  },
  {
    tierId: 'mythic',
    label: 'Mythic Ancestral Legacy',
    minGeneration: 4,
    minFame: 85,
    bonusMagnitude: 3,
    bonusType: 'sacred',
    targetStats: ['attack_bonus', 'damage_bonus', 'saving_throws_all', 'ac'],
    emitRumor: true
  }
] as const;

/** Built-in fallback retirement ending ID used when a player voluntarily retires without a custom `retire` entry in `end_conditions.json`. */
export const DEFAULT_VOLUNTARY_RETIREMENT_ENDING_ID = '__default_voluntary_retirement__' as const;

/** Built-in fallback defeat ending ID used when a player dies with `allowHeirContinuation: true` and no custom `defeat` entry matches. */
export const DEFAULT_DEFEAT_ENDING_ID = '__default_fallen_protagonist__' as const;

/** Canonical Weapons of Legacy hardness bonus granted to consecrated legacy items (`+10` hardness). */
export const DEFAULT_LEGACY_ITEM_HARDNESS_BONUS = 10 as const;

/** Canonical Weapons of Legacy minimum structural maximum hit points (`50` HP). */
export const DEFAULT_LEGACY_ITEM_MIN_MAX_HP = 50 as const;

/** Canonical Weapons of Legacy flat bonus to all attended/unattended item saving throws (`+20`). */
export const DEFAULT_LEGACY_ITEM_FLAT_SAVE_BONUS = 20 as const;

/** Default durability profile applied to consecrated legacy items when not explicitly overridden. */
export const DEFAULT_LEGACY_ITEM_DURABILITY_PROFILE = {
  bonusHardness: DEFAULT_LEGACY_ITEM_HARDNESS_BONUS,
  minHitPoints: DEFAULT_LEGACY_ITEM_MIN_MAX_HP,
  saveBonus: DEFAULT_LEGACY_ITEM_FLAT_SAVE_BONUS,
  bypassLegacyHardness: true
} as const;
