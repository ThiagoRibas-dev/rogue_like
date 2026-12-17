/**
 * @file Tier 1 ruleset-agnostic types for the 5-tier Command Authority Matrix (`battle`, `work`, `schedule`, `mount`),
 * Handle Animal / Beast-Training Tricks & General Purposes, Ride Mount Tasks, and Custom-GX / FFXII Companion Gambits.
 */

import type { Verb } from '../constants/verbs.constants.ts';
import type { CompanionStance } from './components/actor_components.types.ts';
import type { EntityId } from './game-state.types.ts';

/** Canonical 5-tier command authority granularity ladder (`§S.1 #5`, `§S.2 #2`). */
export type CommandGranularityTier =
  'none' | 'broad_delegation' | 'schedule_and_policy' | 'tactical_directive' | 'direct_control';

/** Canonical built-in control domains governed by a cartridge's Command Authority Matrix. */
export type CanonicalCommandAuthorityDomain = 'battle' | 'work' | 'schedule' | 'mount';

/** Open control domain identifier (canonical defaults + Tier 3 `commandDomains`). */
export type CommandAuthorityDomain = string;

/** Canonical SRD / Console Handle Animal trick identifiers. */
export type CommandTrickId =
  | 'attack'
  | 'attack_unnatural'
  | 'come'
  | 'defend'
  | 'down'
  | 'fetch'
  | 'guard'
  | 'heel'
  | 'perform'
  | 'seek'
  | 'stay'
  | 'track'
  | 'work';

/** Canonical SRD Handle Animal general purpose training package identifiers. */
export type AnimalGeneralPurposeId =
  'combat_riding' | 'fighting' | 'guarding' | 'heavy_labor' | 'hunting' | 'performance' | 'riding';

/** Canonical SRD Ride mount task identifiers. */
export type MountRideTaskId =
  | 'guide_with_knees'
  | 'stay_in_saddle'
  | 'fight_with_warhorse'
  | 'cover'
  | 'soft_fall'
  | 'leap'
  | 'spur_mount'
  | 'control_mount_in_battle'
  | 'fast_mount_dismount'
  | 'stand_on_mount'
  | 'unconscious_control'
  | 'attack_from_cover'
  | 'unseat_opponent'
  | 'swim_while_mounted_calm'
  | 'swim_while_mounted_rough'
  | 'swim_while_mounted_stormy'
  | 'enter_water_on_land_mount';

/** Saddle category fitted on a mount (`none` = bareback `-5` penalty, `military` = `+2` stay in saddle). */
export type MountSaddleKind = 'none' | 'riding' | 'military';

/** Active mounted cover posture (`cover` blocks rider attacks/spells; `attack_from_cover` DC 60 allows both). */
export type MountCoverMode = 'none' | 'cover' | 'attack_from_cover';

/** Canonical condition predicates for Custom-GX / FFXII-style companion Gambit rules. */
export type CanonicalGambitConditionId =
  | 'always'
  | 'self_hp_below'
  | 'leader_hp_below'
  | 'leader_under_attack'
  | 'enemy_is_caster_or_ranged'
  | 'enemy_hp_below'
  | 'enemy_adjacent';

/** Open condition predicate identifier for companion Gambit rules (canonical defaults + Tier 3 `gambitVocabulary.conditions`). */
export type GambitConditionId = string;

/** Canonical tactical actions executed when a companion Gambit rule triggers. */
export type CanonicalGambitActionId =
  | 'focus_leader_attacker'
  | 'focus_weakest_enemy'
  | 'focus_caster_or_ranged'
  | 'focus_nearest_enemy'
  | 'retreat_to_leader'
  | 'hold_and_defend'
  | 'use_offensive_ability'
  | 'use_support_or_heal';

/** Open tactical action identifier for companion Gambit rules (canonical defaults + Tier 3 `gambitVocabulary.actions`). */
export type GambitActionId = string;

/** Single ordered `When -> Then` Gambit slot attached to `ControllerLinkComponent.gambits`. */
export interface CompanionGambitRule {
  readonly id: string;
  readonly enabled: boolean;
  readonly when: GambitConditionId;
  /** Optional percentage threshold (e.g. `25` or `50` for `*_hp_below`). */
  readonly threshold?: number | undefined;
  readonly then: GambitActionId;
}

/** Declarative Handle Animal / beast-training trick metadata mapping a trick to unlocked commands. */
export interface CommandTrickDefinition {
  readonly id: string;
  readonly name: string;
  readonly trainDc: number;
  readonly handleDc: number;
  readonly pushDc: number;
  /** Number of trick slots consumed (`attack_unnatural` consumes `2`; standard tricks consume `1`). */
  readonly slotCost: number;
  readonly description: string;
  /** Optional mechanical trait tag required on the creature (e.g., `'trait:scent'` for `'track'`). */
  readonly requiresTrait?: string | undefined;
  readonly unlocksStances?: ReadonlyArray<CompanionStance> | undefined;
  readonly unlocksVerbs?: ReadonlyArray<Verb> | undefined;
  readonly unlocksFocusTarget?: boolean | undefined;
  readonly unlocksAllCreatureTypes?: boolean | undefined;
  readonly requiresToBreakOffCombat?: boolean | undefined;
  readonly unlocksWorkDelegation?: boolean | undefined;
}

/** Declarative Handle Animal General Purpose training package definition. */
export interface GeneralPurposeTrainingPackage {
  readonly id: string;
  readonly name: string;
  readonly trainDc: number;
  readonly trainingWeeks: number;
  readonly trickIds: ReadonlyArray<string>;
  readonly minIntRequired: number;
  readonly description: string;
  readonly upgradeFromPurposeId?: string | undefined;
  readonly upgradeWeeks?: number | undefined;
  readonly grantsWarTrainedMount?: boolean | undefined;
  readonly unlocksWorkDelegation?: boolean | undefined;
}

/** Declarative Ride mount task definition. */
export interface MountRideTaskDefinition {
  readonly id: MountRideTaskId;
  readonly name: string;
  readonly dc: number;
  readonly actionCost: 'free' | 'move' | 'standard' | 'none';
  readonly description: string;
  readonly bypassedIfWarTrained?: boolean | undefined;
  readonly requiresWarTrained?: boolean | undefined;
  readonly epic?: boolean | undefined;
  readonly appliesArmorCheckPenalty?: boolean | undefined;
  readonly militarySaddleBonus?: number | undefined;
  readonly capsByMountSkillId?: string | undefined;
  readonly setsMountCoverMode?: MountCoverMode | undefined;
  readonly togglesMountedState?: boolean | undefined;
  readonly onFailFallbackActionCost?: 'free' | 'move' | 'none' | undefined;
  readonly onFailFallDamageSides?: number | undefined;
  readonly spurSpeedBonusFt?: number | undefined;
  readonly spurExponentialDamage?: boolean | undefined;
  readonly maxMountSizeStepsAboveRider?: number | undefined;
}

/** Declarative rule row inside a Cartridge or Campaign `CommandAuthorityMatrixConfig`. */
export interface CommandAuthorityMatrixRule {
  readonly id: string;
  readonly domain: CommandAuthorityDomain;
  readonly tier: CommandGranularityTier;
  readonly provenanceTagsAny?: ReadonlyArray<string> | undefined;
  readonly provenanceTagsNone?: ReadonlyArray<string> | undefined;
  readonly minInt?: number | undefined;
  readonly maxInt?: number | undefined;
  readonly minLoyalty?: number | undefined;
  readonly maxLoyalty?: number | undefined;
  readonly allowedMoodTiers?: ReadonlyArray<string> | undefined;
  readonly deniedMoodTiers?: ReadonlyArray<string> | undefined;
  readonly requiresTrainedTricks?: boolean | undefined;
  readonly requiresTrainedTrickIdsAny?: ReadonlyArray<string> | undefined;
  readonly requiresWarTrainedMount?: boolean | undefined;
  readonly unconditionalCompliance?: boolean | undefined;
  readonly reasonTemplate?: string | undefined;
}

/** Full declarative matrix mapping actor/relationship facts to per-domain `CommandGranularityTier`s. */
export interface CommandAuthorityMatrixConfig {
  readonly defaultTierByDomain: Readonly<
    Record<CanonicalCommandAuthorityDomain, CommandGranularityTier> &
      Record<CommandAuthorityDomain, CommandGranularityTier>
  >;
  readonly rules: ReadonlyArray<CommandAuthorityMatrixRule>;
  readonly tricks: Readonly<Record<string, CommandTrickDefinition>>;
  readonly generalPurposes: Readonly<Record<string, GeneralPurposeTrainingPackage>>;
  readonly mountTasks: Readonly<Record<string, MountRideTaskDefinition>>;
}

/** Normalized actor & relationship fact bag fed into `evaluateCommandAuthorityMatrix`. */
export interface CommandAuthorityFactContext {
  readonly leaderId: EntityId;
  readonly targetId: EntityId;
  readonly isControlledOrResident: boolean;
  readonly isHostileOrDead: boolean;
  readonly isLivestock: boolean;
  readonly isHydratedRulesetActor: boolean;
  readonly provenanceTags: ReadonlyArray<string>;
  readonly intScore: number;
  readonly loyalty: number;
  readonly moodTier: string;
  readonly trainedTricks: ReadonlyArray<string>;
  readonly generalPurpose?: string | undefined;
  readonly isWarTrainedMount: boolean;
  readonly isClassAnimalCompanion: boolean;
  readonly isDomesticOrFriendlyBeast: boolean;
  readonly isNonAnimalLowInt: boolean;
  readonly isWoundedOrImpaired: boolean;
  readonly maxTrickSlots: number;
  readonly usedTrickSlots: number;
  readonly bonusTricks: number;
  readonly pushedUntilTurn?: number | undefined;
  readonly currentTurn: number;
}

/** Resolved per-domain command authority and concrete capability profile for a target actor. */
export interface CommandAuthorityProfile {
  readonly leaderId: EntityId;
  readonly targetId: EntityId;
  readonly overallTier: CommandGranularityTier;
  readonly domains: Readonly<
    Record<CanonicalCommandAuthorityDomain, CommandGranularityTier> &
      Record<CommandAuthorityDomain, CommandGranularityTier>
  >;
  readonly provenanceLabel: string;
  readonly intScore: number;
  readonly loyalty: number;
  readonly moodTier: string;
  readonly requiresTricks: boolean;
  readonly isPushedActive: boolean;
  readonly isClassAnimalCompanion: boolean;
  readonly isWarTrainedMount: boolean;
  readonly generalPurpose?: string | undefined;
  readonly trainedTricks: ReadonlyArray<string>;
  readonly maxTrickSlots: number;
  readonly usedTrickSlots: number;
  readonly bonusTricks: number;
  readonly allowedStances: ReadonlyArray<CompanionStance>;
  readonly allowedVerbs: ReadonlyArray<Verb>;
  readonly canFocusTarget: boolean;
  readonly canAttackUnnaturalCreatures: boolean;
  readonly canBreakOffCombatWithDown: boolean;
  readonly canEditGambits: boolean;
  readonly canAssignBroadWorkRole: boolean;
  readonly canAssignOccupationAndPriorities: boolean;
  readonly canAssignHobbyAndBed: boolean;
  readonly canPushUntrainedOrder: boolean;
  readonly unconditionalCompliance: boolean;
  readonly reason: string;
}

/** Cartridge-projected leadership summary displayed in the Homestead Board & Character Sheet. */
export interface UILeaderAuthoritySummary {
  readonly hasLeadershipCapability: boolean;
  readonly title: string;
  readonly scoreLabel: string;
  readonly scoreValue: number;
  readonly breakdownLines: ReadonlyArray<string>;
  readonly cohortMaxEcl: number;
  readonly activeCohortCount: number;
  readonly followerCapsByLevel: ReadonlyArray<{ readonly level: number; readonly maxCount: number }>;
  readonly activeFollowerCount: number;
}
