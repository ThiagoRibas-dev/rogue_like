/**
 * @file Single-point behavioral profile tables for `CompanionStance` and `ControllerLinkRole` (`M254e.2`).
 * Placed in `src/utils/` so `src/core/`, `src/ai/`, `src/systems/`, `src/rulesets/`, and `src/rendering/`
 * all import downward cleanly with zero circular dependencies.
 */

import type { Verb } from '../constants/verbs.constants.ts';
import type { CompanionStance, ControllerLinkRole } from '../types/components.types.ts';

/** Canonical default tactical stance when `ControllerLinkComponent.stance` is omitted. */
export const DEFAULT_COMPANION_STANCE: CompanionStance = 'defensive';

/** Canonical display/dialogue ordering of companion tactical stances. */
export const COMPANION_STANCE_ORDER: ReadonlyArray<CompanionStance> = ['aggressive', 'defensive', 'passive', 'hold'];

/** Target engagement radius policy for a `CompanionStance`. */
export type CompanionTargetEngagementMode = 'none' | 'defend_radius' | 'leash_radius' | 'unrestricted';

/** Orthogonal AI, command, migration, and UI traits for a `CompanionStance`. */
export interface CompanionStanceProfile {
  readonly stance: CompanionStance;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly uiTone: 'danger' | 'info' | 'neutral' | 'warning';
  readonly verb: Extract<Verb, 'order_attack' | 'order_defend' | 'order_follow' | 'order_hold'>;
  readonly dialogueOptionId: string;
  readonly dialogueOptionText: string;
  readonly allowedInCoarseDelegation: boolean;
  readonly initiatesCombat: boolean;
  readonly evaluatesGambits: boolean;
  readonly followsController: boolean;
  readonly followsAcrossAreas: boolean;
  readonly enforcesLeash: boolean;
  readonly restrictsHoldMeleeToReach: boolean;
  readonly allowsMeleeAdvance: boolean;
  readonly targetEngagementMode: CompanionTargetEngagementMode;
  readonly requiresDownTrickToEnterFromCombat: boolean;
  readonly countsAsAggressiveCombatStance: boolean;
  readonly clearsCommandTargetOnEnter: boolean;
  readonly focusTargetPromoteToStance?: CompanionStance | undefined;
}

/** Exhaustive behavioral profile table keyed by `CompanionStance`. */
export const COMPANION_STANCE_PROFILES: Readonly<Record<CompanionStance, CompanionStanceProfile>> = {
  aggressive: {
    stance: 'aggressive',
    shortLabel: 'Aggressive',
    fullLabel: 'Aggressive (Attack Proactively)',
    uiTone: 'danger',
    verb: 'order_attack',
    dialogueOptionId: 'opt_aggressive',
    dialogueOptionText: 'Attack Proactively (Aggressive — hunt nearby enemies)',
    allowedInCoarseDelegation: true,
    initiatesCombat: true,
    evaluatesGambits: true,
    followsController: true,
    followsAcrossAreas: true,
    enforcesLeash: true,
    restrictsHoldMeleeToReach: false,
    allowsMeleeAdvance: true,
    targetEngagementMode: 'leash_radius',
    requiresDownTrickToEnterFromCombat: false,
    countsAsAggressiveCombatStance: true,
    clearsCommandTargetOnEnter: false
  },
  defensive: {
    stance: 'defensive',
    shortLabel: 'Defensive',
    fullLabel: 'Defensive (Guard Master)',
    uiTone: 'info',
    verb: 'order_defend',
    dialogueOptionId: 'opt_defensive',
    dialogueOptionText: 'Defend Me (Defensive — protect me and guard nearby)',
    allowedInCoarseDelegation: true,
    initiatesCombat: true,
    evaluatesGambits: true,
    followsController: true,
    followsAcrossAreas: true,
    enforcesLeash: true,
    restrictsHoldMeleeToReach: false,
    allowsMeleeAdvance: true,
    targetEngagementMode: 'defend_radius',
    requiresDownTrickToEnterFromCombat: false,
    countsAsAggressiveCombatStance: false,
    clearsCommandTargetOnEnter: false
  },
  passive: {
    stance: 'passive',
    shortLabel: 'Passive',
    fullLabel: 'Passive (Follow Only)',
    uiTone: 'neutral',
    verb: 'order_follow',
    dialogueOptionId: 'opt_passive',
    dialogueOptionText: 'Follow Only (Passive — do not initiate combat)',
    allowedInCoarseDelegation: true,
    initiatesCombat: false,
    evaluatesGambits: false,
    followsController: true,
    followsAcrossAreas: true,
    enforcesLeash: true,
    restrictsHoldMeleeToReach: false,
    allowsMeleeAdvance: true,
    targetEngagementMode: 'none',
    requiresDownTrickToEnterFromCombat: true,
    countsAsAggressiveCombatStance: false,
    clearsCommandTargetOnEnter: true,
    focusTargetPromoteToStance: 'defensive'
  },
  hold: {
    stance: 'hold',
    shortLabel: 'Hold Position',
    fullLabel: 'Hold Position',
    uiTone: 'warning',
    verb: 'order_hold',
    dialogueOptionId: 'opt_hold',
    dialogueOptionText: 'Hold Position (Stand ground here and strike adjacent foes)',
    allowedInCoarseDelegation: false,
    initiatesCombat: true,
    evaluatesGambits: true,
    followsController: false,
    followsAcrossAreas: false,
    enforcesLeash: false,
    restrictsHoldMeleeToReach: true,
    allowsMeleeAdvance: false,
    targetEngagementMode: 'unrestricted',
    requiresDownTrickToEnterFromCombat: false,
    countsAsAggressiveCombatStance: false,
    clearsCommandTargetOnEnter: false
  }
};

/**
 * Resolves the behavioral profile for a `CompanionStance` (defaulting to `'defensive'`).
 *
 * @param stance Optional companion stance.
 * @returns Matching `CompanionStanceProfile`.
 */
export function resolveCompanionStanceProfile(stance?: CompanionStance): CompanionStanceProfile {
  return (
    (stance !== undefined ? COMPANION_STANCE_PROFILES[stance] : undefined) ??
    COMPANION_STANCE_PROFILES[DEFAULT_COMPANION_STANCE]
  );
}

/**
 * Resolves the `CompanionStance` mapped to a quick companion command verb (`order_attack`, etc.).
 *
 * @param verb Interaction verb.
 * @returns Matching `CompanionStance`, or `undefined` if `verb` is not a stance-order verb.
 */
export function resolveCompanionStanceByVerb(verb: string): CompanionStance | undefined {
  for (const stance of COMPANION_STANCE_ORDER) {
    if (COMPANION_STANCE_PROFILES[stance].verb === verb) {
      return stance;
    }
  }
  return undefined;
}

/** Orthogonal behavioral traits for a `ControllerLinkRole`. */
export interface ControllerLinkRoleProfile {
  readonly role?: ControllerLinkRole | undefined;
  readonly isLivestock: boolean;
  readonly isSettlementResidentRole: boolean;
  readonly isTacticalCompanionEligible: boolean;
  readonly eligibleForSettlementRoster: boolean;
  readonly autoEnrollsOffspringInPasture: boolean;
  readonly countsAsDomesticLivestockBeast: boolean;
  readonly defaultStance: CompanionStance;
  readonly defaultFollowsAcrossAreas: boolean;
  readonly defaultTags: ReadonlyArray<string>;
}

const UNASSIGNED_CONTROLLER_ROLE_PROFILE: ControllerLinkRoleProfile = {
  role: undefined,
  isLivestock: false,
  isSettlementResidentRole: false,
  isTacticalCompanionEligible: true,
  eligibleForSettlementRoster: true,
  autoEnrollsOffspringInPasture: false,
  countsAsDomesticLivestockBeast: false,
  defaultStance: 'defensive',
  defaultFollowsAcrossAreas: true,
  defaultTags: []
};

/** Exhaustive behavioral profile table keyed by `ControllerLinkRole`. */
export const CONTROLLER_LINK_ROLE_PROFILES: Readonly<Record<ControllerLinkRole, ControllerLinkRoleProfile>> = {
  companion: {
    role: 'companion',
    isLivestock: false,
    isSettlementResidentRole: false,
    isTacticalCompanionEligible: true,
    eligibleForSettlementRoster: true,
    autoEnrollsOffspringInPasture: false,
    countsAsDomesticLivestockBeast: false,
    defaultStance: 'defensive',
    defaultFollowsAcrossAreas: true,
    defaultTags: ['companion']
  },
  livestock: {
    role: 'livestock',
    isLivestock: true,
    isSettlementResidentRole: false,
    isTacticalCompanionEligible: false,
    eligibleForSettlementRoster: false,
    autoEnrollsOffspringInPasture: true,
    countsAsDomesticLivestockBeast: true,
    defaultStance: 'passive',
    defaultFollowsAcrossAreas: false,
    defaultTags: ['livestock']
  },
  resident: {
    role: 'resident',
    isLivestock: false,
    isSettlementResidentRole: true,
    isTacticalCompanionEligible: true,
    eligibleForSettlementRoster: true,
    autoEnrollsOffspringInPasture: false,
    countsAsDomesticLivestockBeast: false,
    defaultStance: 'defensive',
    defaultFollowsAcrossAreas: false,
    defaultTags: ['resident']
  },
  retainer: {
    role: 'retainer',
    isLivestock: false,
    isSettlementResidentRole: false,
    isTacticalCompanionEligible: true,
    eligibleForSettlementRoster: true,
    autoEnrollsOffspringInPasture: false,
    countsAsDomesticLivestockBeast: false,
    defaultStance: 'defensive',
    defaultFollowsAcrossAreas: true,
    defaultTags: ['retainer']
  },
  mount: {
    role: 'mount',
    isLivestock: false,
    isSettlementResidentRole: false,
    isTacticalCompanionEligible: true,
    eligibleForSettlementRoster: true,
    autoEnrollsOffspringInPasture: false,
    countsAsDomesticLivestockBeast: false,
    defaultStance: 'defensive',
    defaultFollowsAcrossAreas: true,
    defaultTags: ['mount']
  },
  guard: {
    role: 'guard',
    isLivestock: false,
    isSettlementResidentRole: false,
    isTacticalCompanionEligible: true,
    eligibleForSettlementRoster: true,
    autoEnrollsOffspringInPasture: false,
    countsAsDomesticLivestockBeast: false,
    defaultStance: 'defensive',
    defaultFollowsAcrossAreas: false,
    defaultTags: ['guard']
  },
  laborer: {
    role: 'laborer',
    isLivestock: false,
    isSettlementResidentRole: false,
    isTacticalCompanionEligible: true,
    eligibleForSettlementRoster: true,
    autoEnrollsOffspringInPasture: false,
    countsAsDomesticLivestockBeast: false,
    defaultStance: 'passive',
    defaultFollowsAcrossAreas: false,
    defaultTags: ['laborer']
  },
  pet: {
    role: 'pet',
    isLivestock: false,
    isSettlementResidentRole: false,
    isTacticalCompanionEligible: true,
    eligibleForSettlementRoster: true,
    autoEnrollsOffspringInPasture: false,
    countsAsDomesticLivestockBeast: false,
    defaultStance: 'passive',
    defaultFollowsAcrossAreas: true,
    defaultTags: ['pet']
  }
};

/**
 * Resolves the behavioral profile for a `ControllerLinkRole` (or unassigned default when omitted).
 *
 * @param role Optional `ControllerLinkRole`.
 * @returns Matching `ControllerLinkRoleProfile`.
 */
export function resolveControllerLinkRoleProfile(role?: ControllerLinkRole): ControllerLinkRoleProfile {
  if (role === undefined) return UNASSIGNED_CONTROLLER_ROLE_PROFILE;
  return CONTROLLER_LINK_ROLE_PROFILES[role] ?? UNASSIGNED_CONTROLLER_ROLE_PROFILE;
}
