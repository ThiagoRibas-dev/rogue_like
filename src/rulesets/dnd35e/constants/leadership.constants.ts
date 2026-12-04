/**
 * @file D&D 3.5e DMG p. 106 Leadership Score, Cohort Max Level & Follower Level 1–6 tables,
 * PHB p. 74–75 Handle Animal & p. 80 Ride constants, and D&D 3.5e Command Authority Matrix.
 */

import {
  DEFAULT_ANIMAL_GENERAL_PURPOSES,
  DEFAULT_COMMAND_TRICKS,
  DEFAULT_CONSOLE_COMMAND_AUTHORITY_MATRIX,
  DEFAULT_MOUNT_RIDE_TASKS
} from '../../../constants/command_authority.constants.ts';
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
 * Authentic D&D 3.5e DMG p. 106 Leadership Table (`Leadership Score 1..25+`).
 */
export const DMG_LEADERSHIP_TABLE: ReadonlyArray<DmgLeadershipTableEntry> = [
  { score: 1, cohortLevel: 0, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 2, cohortLevel: 1, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 3, cohortLevel: 2, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 4, cohortLevel: 3, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 5, cohortLevel: 3, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 6, cohortLevel: 4, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 7, cohortLevel: 5, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 8, cohortLevel: 5, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 9, cohortLevel: 6, followersByLevel: [0, 0, 0, 0, 0, 0] },
  { score: 10, cohortLevel: 7, followersByLevel: [5, 0, 0, 0, 0, 0] },
  { score: 11, cohortLevel: 7, followersByLevel: [6, 0, 0, 0, 0, 0] },
  { score: 12, cohortLevel: 8, followersByLevel: [8, 0, 0, 0, 0, 0] },
  { score: 13, cohortLevel: 9, followersByLevel: [10, 1, 0, 0, 0, 0] },
  { score: 14, cohortLevel: 10, followersByLevel: [15, 1, 0, 0, 0, 0] },
  { score: 15, cohortLevel: 10, followersByLevel: [20, 2, 1, 0, 0, 0] },
  { score: 16, cohortLevel: 11, followersByLevel: [25, 2, 1, 0, 0, 0] },
  { score: 17, cohortLevel: 12, followersByLevel: [30, 3, 1, 1, 0, 0] },
  { score: 18, cohortLevel: 12, followersByLevel: [35, 3, 1, 1, 0, 0] },
  { score: 19, cohortLevel: 13, followersByLevel: [40, 4, 2, 1, 1, 0] },
  { score: 20, cohortLevel: 14, followersByLevel: [50, 5, 3, 2, 1, 0] },
  { score: 21, cohortLevel: 15, followersByLevel: [60, 6, 3, 2, 1, 1] },
  { score: 22, cohortLevel: 15, followersByLevel: [75, 7, 4, 2, 2, 1] },
  { score: 23, cohortLevel: 16, followersByLevel: [90, 9, 5, 3, 2, 1] },
  { score: 24, cohortLevel: 17, followersByLevel: [110, 11, 6, 3, 2, 2] },
  { score: 25, cohortLevel: 17, followersByLevel: [135, 13, 7, 4, 2, 2] }
] as const;

/**
 * Canonical D&D 3.5e Cartridge Command Authority Matrix (`battle`, `work`, `schedule`, `mount`).
 */
export const DND35E_COMMAND_AUTHORITY_MATRIX: CommandAuthorityMatrixConfig = {
  ...DEFAULT_CONSOLE_COMMAND_AUTHORITY_MATRIX,
  tricks: DEFAULT_COMMAND_TRICKS,
  generalPurposes: DEFAULT_ANIMAL_GENERAL_PURPOSES,
  mountTasks: DEFAULT_MOUNT_RIDE_TASKS
} as const;
