/**
 * Campaign / ruleset policy governing when attacks can harm non-hostile targets.
 */
export enum FriendlyFirePolicy {
  /** Attacks never harm allies or neutrals unless explicitly targeted directly as single-target attacks. */
  Never = 'never',
  /** Area-of-effect spells, breaths, beams, cones, and explosions harm allies; lines of fire and cleave spare them. */
  AoEOnly = 'aoe_only',
  /** AoEs plus ranged bolts/projectiles intercept allies standing in the line of fire. */
  LineOfFire = 'line_of_fire',
  /** Every delivery kind (AoE, breath, line-of-fire, cleave, melee) can harm allies and neutrals. */
  Always = 'always'
}

/**
 * Mechanical delivery category evaluated by the Friendly-Fire Policy SPOC.
 */
export enum AttackDeliveryKind {
  /** Direct single-target melee strike, touch spell, or explicit single-target ability. */
  SingleTarget = 'single_target',
  /** Area-of-effect spell, burst, beam, cone, explosion, or spatial damage field. */
  AreaEffect = 'area_effect',
  /** Directional breath weapon (cone or line). */
  Breath = 'breath',
  /** Linear bolt, arrow, or thrown projectile traversing intermediate tiles. */
  LineOfFire = 'line_of_fire',
  /** Secondary melee follow-up swing (e.g. Cleave / Great Cleave). */
  Cleave = 'cleave'
}

/**
 * Per-actor or per-AI-profile tactical attitude toward risking ally or self harm.
 */
export enum FriendlyFireDisposition {
  /** Never fires if self, any ally, or any neutral would be harmed. */
  Cautious = 'cautious',
  /** Fires if enemies hit strictly outnumber allies hit by at least the pragmatic ratio (default 2:1) and self is safe. */
  Pragmatic = 'pragmatic',
  /** Ignores allies and neutrals in the blast/line so long as at least one hostile is hit and self is safe. */
  Reckless = 'reckless',
  /** Fires even if self and allies are caught in the blast so long as at least one hostile is hit. */
  Fanatic = 'fanatic'
}

/** Default Console-level friendly-fire policy when neither campaign nor ruleset overrides it. */
export const DEFAULT_CONSOLE_FRIENDLY_FIRE_POLICY = FriendlyFirePolicy.AoEOnly;

/** Default D&D 3.5e RAW friendly-fire policy (AoEs & breath weapons harm allies; lines/cleave spare them). */
export const DND35E_DEFAULT_FRIENDLY_FIRE_POLICY = FriendlyFirePolicy.AoEOnly;

/** Default AI friendly-fire disposition when neither entity template nor AI profile specifies one. */
export const DEFAULT_AI_FRIENDLY_FIRE_DISPOSITION = FriendlyFireDisposition.Cautious;

/** Minimum enemy-to-ally ratio required for `FriendlyFireDisposition.Pragmatic` to fire into mixed groups. */
export const PRAGMATIC_MIN_ENEMIES_PER_ALLY = 2;

/** Semantic deed tag recorded on friendly-fire incidents (consumed by M203 reactions & M204+ social systems). */
export const DEED_TAG_FRIENDLY_FIRE = 'act:friendly_fire';

/** Companion friendly-fire hit count that degrades stance to passive and clears command target. */
export const FF_COMPANION_STANCE_DROP_STRIKES = 2;

/** Companion friendly-fire hit count that severs `ControllerLink` and provokes hostility. */
export const FF_COMPANION_BETRAYAL_STRIKES = 3;

/** Fraction of a companion's max HP dealt in one friendly-fire hit that triggers immediate betrayal. */
export const FF_COMPANION_SEVERE_HP_RATIO = 0.5;

/** Resentment axis delta applied on a companion's first non-severe friendly-fire hit. */
export const FF_STRIKE1_RESENTMENT_DELTA = 15;

/** Loyalty axis delta applied on a companion's first non-severe friendly-fire hit. */
export const FF_STRIKE1_LOYALTY_DELTA = -10;

/** Resentment axis delta applied on a companion's second non-severe friendly-fire hit. */
export const FF_STRIKE2_RESENTMENT_DELTA = 25;

/** Loyalty axis delta applied on a companion's second non-severe friendly-fire hit. */
export const FF_STRIKE2_LOYALTY_DELTA = -20;

/** Resentment axis delta applied on companion betrayal / severe friendly-fire hit. */
export const FF_BETRAYAL_RESENTMENT_DELTA = 40;

/** Loyalty axis delta applied on companion betrayal / severe friendly-fire hit. */
export const FF_BETRAYAL_LOYALTY_DELTA = -40;

/** Resentment axis delta applied when hitting a non-companion friendly or neutral NPC. */
export const FF_NON_COMPANION_RESENTMENT_DELTA = 20;

/** Default mood delta for `ThoughtSlot.HitByFriendlyFire`. */
export const FF_THOUGHT_MOOD_DELTA = -12;

/** Default turn duration for `ThoughtSlot.HitByFriendlyFire`. */
export const FF_THOUGHT_DURATION_TURNS = 50;

/** Maximum concurrent stacks for `ThoughtSlot.HitByFriendlyFire`. */
export const FF_THOUGHT_MAX_STACKS = 3;

/** Status effect IDs whose active presence escalates an actor's AI disposition to `Reckless`. */
export const RECKLESS_OVERRIDE_STATUS_IDS: ReadonlySet<string> = new Set(['confused']);

/** Default fallback blast radius (in tiles) when an AoE ability omits an explicit radius. */
export const FF_DEFAULT_AOE_RADIUS_TILES = 2;

/** Minimum ally exposure count (or self-hit) that escalates targeting cursor warning to `'critical'`. */
export const FF_WARNING_CRITICAL_ALLY_COUNT = 2;

/** Diegetic HUD amber accent color for moderate friendly-fire cursor warnings. */
export const FF_WARNING_COLOR_AMBER = '#f59e0b';

/** Diegetic HUD crimson accent color for severe/self friendly-fire cursor warnings. */
export const FF_WARNING_COLOR_CRIMSON = '#ef4444';

/** ASCII/ROT viewport background tint for tiles containing an endangered ally. */
export const FF_WARNING_ASCII_BG = '#7f1d1d';

/** ASCII/ROT viewport foreground tint for endangered ally warning marker. */
export const FF_WARNING_ASCII_FG = '#fef08a';

/** Glyph displayed over endangered allies during targeting mode. */
export const FF_WARNING_MARKER_GLYPH = '!';

/** Overhead floating bark emitted on a companion's first friendly-fire strike. */
export const FF_BARK_STRIKE_1 = 'Watch your fire!';

/** Overhead floating bark emitted when a companion drops stance after repeated friendly fire. */
export const FF_BARK_STRIKE_2 = 'Enough! Watch where you aim!';

/** Overhead floating bark emitted when a companion severs allegiance due to betrayal/lethal friendly fire. */
export const FF_BARK_BETRAYAL = "You've turned on me!";

/** Overhead floating bark emitted when a surviving non-companion friendly/neutral is struck. */
export const FF_BARK_NEUTRAL_HIT = 'Hey! Watch it!';

/** Relationship axis key tracking accumulated resentment toward the player/controller. */
export const FF_RELATIONSHIP_AXIS_RESENTMENT = 'resentment';

/** Relationship axis key tracking loyalty toward the player/controller. */
export const FF_RELATIONSHIP_AXIS_LOYALTY = 'loyalty';

/** Minimum clamped value for relationship axis scores. */
export const FF_RELATIONSHIP_AXIS_MIN = -100;

/** Maximum clamped value for relationship axis scores. */
export const FF_RELATIONSHIP_AXIS_MAX = 100;
