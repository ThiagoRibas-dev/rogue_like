/**
 * @file D&D 3.5e DMG p. 106 Leadership Score, Cohort Max Level & Follower Level 1–6 tables,
 * PHB p. 74–75 Handle Animal & p. 80 Ride constants, and D&D 3.5e Command Authority Matrix.
 */

import rawCommandAuthorityJson from '../../../../public/data/rulesets/dnd35e/command_authority.json';
import rawLeadershipJson from '../../../../public/data/rulesets/dnd35e/leadership.json';
import type { CommandAuthorityMatrixConfig } from '../../../types/command_authority.types.ts';

/** Canonical D&D 3.5e `StatModifier` target for Leadership Score adjustments (`'leadership_score'`). */
export const LEADERSHIP_SCORE_MODIFIER_TARGET = 'leadership_score' as const;

/** Canonical D&D 3.5e `RuleOverride` keys granted by the `Leadership` feat (`leadership.json`). */
export const LEADERSHIP_COHORT_RULE_KEY = 'leadership_cohort' as const;
export const LEADERSHIP_FOLLOWERS_RULE_KEY = 'leadership_followers' as const;

/** Minimum character level required to benefit from the D&D 3.5e `Leadership` feat (SRD / DMG p. 106). */
export const MIN_LEADERSHIP_CHARACTER_LEVEL = 6 as const;

/** Cohort maximum ECL offset relative to the master's character level (`masterLevel - 2`, DMG p. 106). */
export const COHORT_MAX_LEVEL_BELOW_MASTER = 2 as const;

/** M208 Fame threshold for DMG p. 106 "Great renown" (`+2` Leadership Score). */
export const LEADERSHIP_GREAT_RENOWN_FAME_THRESHOLD = 60 as const;

/** M208 Fame threshold for notable reputation (`+1` Leadership Score). */
export const LEADERSHIP_NOTABLE_FAME_THRESHOLD = 25 as const;

/** Leadership Score bonus at Great Renown (`+2`). */
export const LEADERSHIP_GREAT_RENOWN_BONUS = 2 as const;

/** Leadership Score bonus at Notable Fame (`+1`). */
export const LEADERSHIP_NOTABLE_FAME_BONUS = 1 as const;

/** M208 Infamy threshold for DMG p. 106 "Cruelty" reputation (`-2` Cohort score, `-1` Follower score). */
export const LEADERSHIP_CRUELTY_INFAMY_THRESHOLD = 50 as const;

/** Cohort Leadership Score penalty when the leader has a reputation for cruelty (`-2`, DMG p. 106). */
export const LEADERSHIP_CRUELTY_COHORT_PENALTY = -2 as const;

/** Follower Leadership Score penalty when the leader has a reputation for cruelty (`-1`, DMG p. 106). */
export const LEADERSHIP_CRUELTY_FOLLOWER_PENALTY = -1 as const;

/** Follower Leadership Score bonus when the leader owns a stronghold / settlement base of operations (`+2`, DMG p. 106). */
export const LEADERSHIP_STRONGHOLD_BONUS = 2 as const;

/** Cohort Leadership Score penalty when the leader already has a familiar, special mount, or animal companion (`-2`, DMG p. 106). */
export const LEADERSHIP_FAMILIAR_OR_COMPANION_COHORT_PENALTY = -2 as const;

/** SRD Handle Animal: Druid/Ranger Link (Ex) circumstance bonus on Handle Animal checks regarding their own animal companion (`+4`). */
export const DRUID_RANGER_COMPANION_LINK_BONUS = 4 as const;

/** SRD Handle Animal: Base DC to handle a known trick (`10`). */
export const HANDLE_ANIMAL_KNOWN_TRICK_BASE_DC = 10 as const;

/** SRD Handle Animal: Base DC to push an animal to perform an unknown trick or overcome instinct (`25`). */
export const HANDLE_ANIMAL_PUSH_BASE_DC = 25 as const;

/** SRD Handle Animal: Base DC to rear a wild animal (`15 + HD`). */
export const HANDLE_ANIMAL_REAR_WILD_BASE_DC = 15 as const;

/** SRD Handle Animal: DC increase when the animal is wounded or has taken nonlethal/ability damage (`+2`). */
export const HANDLE_ANIMAL_WOUNDED_DC_PENALTY = 2 as const;

/** SRD Handle Animal: DC increase when using Handle Animal on a non-animal creature with INT 1 or 2 (`+5`). */
export const HANDLE_ANIMAL_NON_ANIMAL_LOW_INT_DC_PENALTY = 5 as const;

/** SRD Epic Handle Animal: Base DC to train a Magical Beast (`40 + HD`), Vermin (`50 + HD`), or Other (`60 + HD`). */
export const EPIC_TRAIN_MAGICAL_BEAST_BASE_DC = 40 as const;
export const EPIC_TRAIN_VERMIN_BASE_DC = 50 as const;
export const EPIC_TRAIN_OTHER_CREATURE_BASE_DC = 60 as const;

/** SRD Ride: Penalty when riding bareback without a saddle (`-5`). */
export const RIDE_BAREBACK_PENALTY = -5 as const;

/** SRD Ride: Penalty when riding a creature ill-suited as a mount (`-5`). */
export const RIDE_ILL_SUITED_MOUNT_PENALTY = -5 as const;

/** SRD Ride: Circumstance bonus from a military saddle on checks related to staying in the saddle (`+2`). */
export const RIDE_MILITARY_SADDLE_STAY_BONUS = 2 as const;

/** SRD Ride: Speed increase (in feet) granted for 1 round by a successful `Spur Mount` check (`+10 ft`). */
export const RIDE_SPUR_MOUNT_SPEED_BONUS_FT = 10 as const;

/** SRD Ride: Cover AC bonus granted when hanging alongside mount (`+4`, Cover DC 15). */
export const RIDE_COVER_AC_BONUS = 4 as const;

/** SRD Epic Ride: One-half cover AC bonus granted when attacking/casting from mount cover (`+2`, Attack from Cover DC 60). */
export const RIDE_ATTACK_FROM_COVER_AC_BONUS = 2 as const;

/** Starter tricks pre-trained on a Druid/Ranger class-feature Animal Companion or war-trained steed (`Combat Riding` package). */
export const STARTER_CLASS_COMPANION_TRICKS: ReadonlyArray<'attack' | 'come' | 'defend' | 'down' | 'guard' | 'heel'> = [
  'attack',
  'come',
  'defend',
  'down',
  'guard',
  'heel'
] as const;

/** Single row in the DMG p. 106 Leadership Score -> Cohort Level & Followers by Level (`1..6`) table. */
export interface DmgLeadershipTableEntry {
  readonly score: number;
  readonly cohortLevel: number;
  /** Number of followers of levels `[1st, 2nd, 3rd, 4th, 5th, 6th]`. */
  readonly followersByLevel: readonly [number, number, number, number, number, number];
}

/**
 * Authentic D&D 3.5e DMG p. 106 Leadership Table (`Leadership Score 1..25+`),
 * sourced directly from Tier 3 `public/data/rulesets/dnd35e/leadership.json`
 * (`cartridge:leadership-table-tier3-declarativization`).
 */
export const DMG_LEADERSHIP_TABLE: ReadonlyArray<DmgLeadershipTableEntry> = rawLeadershipJson.rows.map(
  (row): DmgLeadershipTableEntry => ({
    score: row.score,
    cohortLevel: row.cohortLevel,
    followersByLevel: [
      row.followersByLevel[0] ?? 0,
      row.followersByLevel[1] ?? 0,
      row.followersByLevel[2] ?? 0,
      row.followersByLevel[3] ?? 0,
      row.followersByLevel[4] ?? 0,
      row.followersByLevel[5] ?? 0
    ]
  })
);

/**
 * Epic Leadership scaling parameters beyond score 25 (`cartridge:leadership-score-range-extension`),
 * sourced from Tier 3 `public/data/rulesets/dnd35e/leadership.json`.
 */
export const DMG_LEADERSHIP_EPIC_SCALING = rawLeadershipJson.epicScaling;

/**
 * Canonical D&D 3.5e Cartridge Command Authority Matrix (`battle`, `work`, `schedule`, `mount`),
 * sourced directly from Tier 3 `public/data/rulesets/dnd35e/command_authority.json`
 * (`cartridge:command-authority-duplicate-content-source`).
 */
export const DND35E_COMMAND_AUTHORITY_MATRIX: CommandAuthorityMatrixConfig =
  rawCommandAuthorityJson as unknown as CommandAuthorityMatrixConfig;
