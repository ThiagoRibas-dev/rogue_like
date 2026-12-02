/** Default standing penalty applied when an actor commits a witnessed non-lethal attack on a non-hostile faction member. */
export const DEFAULT_ATTACK_STANDING_PENALTY = 5;

/** Default standing penalty applied when an actor commits a witnessed kill of a non-hostile faction member. */
export const DEFAULT_KILL_STANDING_PENALTY = 25;

/** Default standing threshold at or below which a faction treats an actor as hostile. */
export const DEFAULT_STANDING_HOSTILE_THRESHOLD = -50;

/** Default standing threshold at or above which a faction treats an actor as friendly. */
export const DEFAULT_STANDING_FRIENDLY_THRESHOLD = 50;

/** Default Chebyshev radius (tiles) within which awake non-hostile actors can witness a crime. */
export const DEFAULT_WITNESS_RADIUS_TILES = 10;

/** Default suspicion added to an active `IdentityMaskComponent` when a disguised actor commits a witnessed attack. */
export const DEFAULT_DISGUISE_ATTACK_SUSPICION_GAIN = 50;

/** Default suspicion added to an active `IdentityMaskComponent` when a disguised actor commits a witnessed kill. */
export const DEFAULT_DISGUISE_KILL_SUSPICION_GAIN = 100;

/** Default allied-faction standing ripple multiplier (`0` = disabled unless opted in via `rules.reputation`). */
export const DEFAULT_ALLIED_FACTION_RIPPLE_RATIO = 0;

/** Lower bound clamping per-faction standing values. */
export const MIN_FACTION_STANDING = -1000;

/** Upper bound clamping per-faction standing values. */
export const MAX_FACTION_STANDING = 1000;

/** Minimum/maximum bounds for actor-level non-canceling Fame and Infamy renown counters. */
export const MIN_RENOWN_SCORE = 0;
export const MAX_RENOWN_SCORE = 1000;

/** Fame tier classification thresholds (`obscure` -> `known` -> `renowned` -> `legendary`). */
export const FAME_TIER_KNOWN_THRESHOLD = 25;
export const FAME_TIER_RENOWNED_THRESHOLD = 75;
export const FAME_TIER_LEGENDARY_THRESHOLD = 150;

/** Infamy tier classification thresholds (`clean` -> `shady` -> `feared` -> `notorious`). */
export const INFAMY_TIER_SHADY_THRESHOLD = 25;
export const INFAMY_TIER_FEARED_THRESHOLD = 75;
export const INFAMY_TIER_NOTORIOUS_THRESHOLD = 150;

/** Wanted tier classification thresholds based on jurisdiction total fine units. */
export const WANTED_TIER_PETTY_THRESHOLD = 1;
export const WANTED_TIER_WANTED_THRESHOLD = 100;
export const WANTED_TIER_NOTORIOUS_THRESHOLD = 500;
export const WANTED_TIER_MARKED_FOR_CAPTURE_THRESHOLD = 1000;

/** Default Crime / Bounty / Guard settlement baseline rates (overridden by `LawProfileDefinition`). */
export const DEFAULT_BRIBE_MULTIPLIER = 0.65;
export const DEFAULT_BRIBE_BASE_DC = 15;
export const DEFAULT_BRIBE_CRITICAL_FAILURE_MARGIN = 5;
export const DEFAULT_JAIL_TURNS_PER_FINE_UNIT = 4;
export const DEFAULT_MIN_JAIL_TURNS = 120;
export const DEFAULT_BOUNTY_CAP_UNITS = 10000;
export const DEFAULT_OFFENSE_FINE_UNITS = 50;
export const DEFAULT_OFFENSE_INFAMY_GAIN = 10;

/** Contextual opinion/axis consequences when a bribe attempt fails (`resolveGuardBountySettlement`). */
export const OPINION_MOD_BRIBE_ATTEMPT_ID = 'attempted_bribe' as const;
export const OPINION_MOD_BRIBE_ATTEMPT_LABEL = 'Attempted bribery';
export const OPINION_MOD_BRIBE_BASE_PENALTY = -10;
export const OPINION_MOD_BRIBE_CRITICAL_PENALTY = -25;
export const OPINION_MOD_BRIBE_DECAY_PER_DAY = 4;
export const OPINION_MOD_BRIBE_DURATION_TURNS = 600;
export const BRIBE_RESENTMENT_DELTA = 10;
export const BRIBE_CRITICAL_RESENTMENT_DELTA = 20;
export const BRIBE_HONESTY_PENALTY_FACTOR = 0.4;

/** Skill modifier bonus triple configured per qualitative renown/wanted tier. */
export interface RenownTierSkillBonus {
  readonly diplomacy: number;
  readonly gatherInformation: number;
  readonly intimidate: number;
}

/** Declarative lookup table mapping qualitative Fame/Infamy/Wanted tiers to circumstance skill bonuses. */
export interface RenownSkillModifierTable {
  readonly fame?: Readonly<Record<string, RenownTierSkillBonus>> | undefined;
  readonly infamy?: Readonly<Record<string, RenownTierSkillBonus>> | undefined;
  readonly wanted?: Readonly<Record<string, RenownTierSkillBonus>> | undefined;
}

/** Default Console fallback skill circumstance modifiers for Fame, Infamy, and Wanted tiers. */
export const DEFAULT_RENOWN_SKILL_MODIFIERS: RenownSkillModifierTable = {
  fame: {
    known: { diplomacy: 1, gatherInformation: 1, intimidate: 0 },
    renowned: { diplomacy: 2, gatherInformation: 2, intimidate: 0 },
    legendary: { diplomacy: 3, gatherInformation: 3, intimidate: 0 }
  },
  infamy: {
    shady: { diplomacy: 0, gatherInformation: 0, intimidate: 1 },
    feared: { diplomacy: -1, gatherInformation: 0, intimidate: 2 },
    notorious: { diplomacy: -2, gatherInformation: 0, intimidate: 3 }
  },
  wanted: {
    marked_for_capture: { diplomacy: -1, gatherInformation: -1, intimidate: 0 }
  }
};
