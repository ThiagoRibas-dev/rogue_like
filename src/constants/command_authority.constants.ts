/**
 * @file Tier 1 ruleset-agnostic Command Authority constants, default trick/purpose/mount-task tables,
 * Gambit labels, and Console baseline authority matrix.
 */

import type { CommandAuthorityDomainDefinition, GambitVocabularyRegistry } from '../types/campaign/vocabularies.ts';
import type {
  CanonicalCommandAuthorityDomain,
  CommandAuthorityDomain,
  CommandAuthorityMatrixConfig,
  CommandGranularityTier,
  CommandTrickDefinition,
  GambitActionId,
  GambitConditionId,
  GeneralPurposeTrainingPackage,
  MountRideTaskDefinition
} from '../types/command_authority.types.ts';

/**
 * Shipped Console baseline Command Authority domain definitions (`battle`, `work`, `schedule`, `mount`).
 */
export const DEFAULT_COMMAND_AUTHORITY_DOMAINS: Readonly<
  Record<CanonicalCommandAuthorityDomain, CommandAuthorityDomainDefinition>
> = {
  battle: {
    id: 'battle',
    label: 'Battle Tactics',
    description: 'Stances, focus-target directives, and Custom-GX tactical gambits.',
    defaultTier: 'none'
  },
  work: {
    id: 'work',
    label: 'Work & Labor',
    description: 'Homestead job assignments, crafting priorities, and resource hauling.',
    defaultTier: 'none'
  },
  schedule: {
    id: 'schedule',
    label: 'Daily Schedule',
    description: 'Shift timings, rest quarters, and leisure assignments.',
    defaultTier: 'none'
  },
  mount: {
    id: 'mount',
    label: 'Mount & Riding',
    description: 'Saddle guidance, spur checks, and mounted combat maneuvers.',
    defaultTier: 'none'
  }
};

/**
 * Shipped Console baseline Gambit conditions and actions vocabulary.
 */
export const DEFAULT_GAMBIT_VOCABULARY: GambitVocabularyRegistry = {
  conditions: {
    always: { id: 'always', label: 'Always (Fallback)', kind: 'always', evaluatorKind: 'built_in' },
    self_hp_below: {
      id: 'self_hp_below',
      label: 'Self HP < Threshold%',
      kind: 'self_hp_below',
      evaluatorKind: 'self_hp_below',
      defaultThreshold: 35
    },
    leader_hp_below: {
      id: 'leader_hp_below',
      label: 'Leader HP < Threshold%',
      kind: 'leader_hp_below',
      evaluatorKind: 'leader_hp_below',
      defaultThreshold: 35
    },
    leader_under_attack: {
      id: 'leader_under_attack',
      label: 'Leader Under Attack (Enemy Near Leader)',
      kind: 'leader_under_attack',
      evaluatorKind: 'built_in'
    },
    enemy_is_caster_or_ranged: {
      id: 'enemy_is_caster_or_ranged',
      label: 'Enemy: Caster or Ranged Threat',
      kind: 'enemy_is_caster_or_ranged',
      evaluatorKind: 'built_in'
    },
    enemy_hp_below: {
      id: 'enemy_hp_below',
      label: 'Enemy HP < Threshold% (Finish Off)',
      kind: 'enemy_hp_below',
      evaluatorKind: 'enemy_hp_below',
      defaultThreshold: 35
    },
    enemy_adjacent: {
      id: 'enemy_adjacent',
      label: 'Enemy Adjacent (Within Melee Reach)',
      kind: 'enemy_adjacent',
      evaluatorKind: 'built_in'
    }
  },
  actions: {
    focus_nearest_enemy: {
      id: 'focus_nearest_enemy',
      label: 'Attack Nearest Enemy',
      kind: 'focus_nearest_enemy',
      actionMode: 'built_in'
    },
    focus_leader_attacker: {
      id: 'focus_leader_attacker',
      label: 'Intercept Enemy Nearest Leader',
      kind: 'focus_leader_attacker',
      actionMode: 'built_in'
    },
    focus_weakest_enemy: {
      id: 'focus_weakest_enemy',
      label: 'Focus Lowest-HP Enemy',
      kind: 'focus_weakest_enemy',
      actionMode: 'built_in'
    },
    focus_caster_or_ranged: {
      id: 'focus_caster_or_ranged',
      label: 'Hunt Enemy Caster / Archer',
      kind: 'focus_caster_or_ranged',
      actionMode: 'built_in'
    },
    retreat_to_leader: {
      id: 'retreat_to_leader',
      label: 'Fall Back to Leader Side',
      kind: 'retreat_to_leader',
      actionMode: 'retreat_to_leader'
    },
    hold_and_defend: {
      id: 'hold_and_defend',
      label: 'Hold Ground & Guard Adjacent Only',
      kind: 'hold_and_defend',
      actionMode: 'hold_and_defend'
    },
    use_support_or_heal: {
      id: 'use_support_or_heal',
      label: 'Prioritize Support / Recovery Near Leader',
      kind: 'use_support_or_heal',
      actionMode: 'built_in'
    },
    use_offensive_ability: {
      id: 'use_offensive_ability',
      label: 'Unleash Offensive Ability on Primary Threat',
      kind: 'use_offensive_ability',
      actionMode: 'built_in'
    }
  }
};

/** Numeric rank ordering for the 5-tier `CommandGranularityTier` ladder (`0..4`). */
export const COMMAND_GRANULARITY_TIER_RANK: Readonly<Record<CommandGranularityTier, number>> = {
  none: 0,
  broad_delegation: 1,
  schedule_and_policy: 2,
  tactical_directive: 3,
  direct_control: 4
} as const;

/** Human-readable display labels for each `CommandGranularityTier`. */
export const COMMAND_GRANULARITY_TIER_LABELS: Readonly<Record<CommandGranularityTier, string>> = {
  none: 'None (Refuses Orders)',
  broad_delegation: 'Tier 1: Broad Delegation',
  schedule_and_policy: 'Tier 2: Schedule & Policy',
  tactical_directive: 'Tier 3: Tactical Directive',
  direct_control: 'Tier 4: Direct Control'
} as const;

/** Human-readable display labels for each `CommandAuthorityDomain`. */
export const COMMAND_AUTHORITY_DOMAIN_LABELS: Readonly<Record<CommandAuthorityDomain, string>> = {
  battle: 'Battle',
  work: 'Work',
  schedule: 'Schedule',
  mount: 'Mount'
} as const;

/** Maximum number of Custom-GX / FFXII Gambit rules per companion (`ControllerLinkComponent.gambits`). */
export const MAX_COMPANION_GAMBIT_SLOTS = 5 as const;

/** Default HP percentage threshold for `self_hp_below`, `leader_hp_below`, and `enemy_hp_below` gambits. */
export const DEFAULT_GAMBIT_HP_THRESHOLD_PERCENT = 50 as const;

/** Duration (in turns) that a successful `Push Animal` check unlocks untrained commands for an encounter. */
export const PUSH_ANIMAL_DURATION_TURNS = 10 as const;

/** Number of base trick slots per point of Intelligence for `INT 1–2` beasts (`3 * INT`). */
export const TRICK_SLOTS_PER_INT_POINT = 3 as const;

/** Intelligence threshold at or below which beast commands require trained tricks (`INT 1–2`). */
export const BEAST_TRICK_GATE_MAX_INT = 2 as const;

/** Minimum Intelligence for general schedule/occupation comprehension (`INT >= 3`). */
export const MIN_SENTIENT_SCHEDULE_INT = 3 as const;

/** Minimum Intelligence for autonomous tactical gambit comprehension (`INT >= 6`). */
export const MIN_TACTICAL_DIRECTIVE_INT = 6 as const;

/** Loyalty threshold below which non-dominated allies refuse all commands (`loyalty <= -40`). */
export const BROKEN_LOYALTY_THRESHOLD = -40 as const;

/** Loyalty threshold below which non-dominated allies degrade to `broad_delegation` (`loyalty < -10`). */
export const STRAINED_LOYALTY_THRESHOLD = -10 as const;

/** High loyalty threshold enabling `tactical_directive` for sentient companions (`loyalty >= 30`). */
export const HIGH_LOYALTY_TACTICAL_THRESHOLD = 30 as const;

/** Supreme devotion loyalty threshold enabling `direct_control` on cohorts/familiars (`loyalty >= 80`). */
export const SUPREME_DEVOTION_LOYALTY_THRESHOLD = 80 as const;

/** Canonical creatures considered unnatural for standard 1-slot `attack` trick (require `attack_unnatural` or `Push Animal`). */
export const UNNATURAL_CREATURE_TYPE_TAGS: ReadonlySet<string> = new Set<string>([
  'type:undead',
  'type:aberration',
  'type:construct',
  'type:ooze',
  'type:outsider',
  'type:elemental'
]);

/** Human-readable labels for `GambitConditionId`. */
export const GAMBIT_CONDITION_LABELS: Readonly<Record<GambitConditionId, string>> = {
  always: 'Always',
  self_hp_below: 'Self HP < Threshold %',
  leader_hp_below: 'Leader HP < Threshold %',
  leader_under_attack: 'Enemy Threatening Leader',
  enemy_is_caster_or_ranged: 'Enemy is Caster or Ranged',
  enemy_hp_below: 'Enemy HP < Threshold %',
  enemy_adjacent: 'Enemy Adjacent to Self'
} as const;

/** Human-readable labels for `GambitActionId`. */
export const GAMBIT_ACTION_LABELS: Readonly<Record<GambitActionId, string>> = {
  focus_leader_attacker: 'Peel & Attack Leader Threat',
  focus_weakest_enemy: 'Focus Weakest Enemy',
  focus_caster_or_ranged: 'Focus Enemy Caster / Ranged',
  focus_nearest_enemy: 'Focus Nearest Enemy',
  retreat_to_leader: 'Fall Back to Leader',
  hold_and_defend: 'Hold Position & Defend',
  use_offensive_ability: 'Unleash Offensive Ability / Breath',
  use_support_or_heal: 'Guard / Support Leader'
} as const;

/** Canonical SRD Handle Animal Tricks (12 tricks + 2-slot `attack_unnatural` upgrade). */
export const DEFAULT_COMMAND_TRICKS: Readonly<Record<string, CommandTrickDefinition>> = {
  attack: {
    id: 'attack',
    name: 'Attack (Natural Foes)',
    trainDc: 20,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description:
      'Attacks apparent enemies (humanoids, monstrous humanoids, giants, or animals) and permits pointing to a specific natural target.',
    unlocksStances: ['aggressive'],
    unlocksVerbs: ['order_attack', 'order_target'],
    unlocksFocusTarget: true
  },
  attack_unnatural: {
    id: 'attack_unnatural',
    name: 'Attack All Creatures (Incl. Undead & Aberrations)',
    trainDc: 20,
    handleDc: 10,
    pushDc: 25,
    slotCost: 2,
    description:
      'Counts as two tricks. Trains the animal to overcome its instinctual dread and attack unnatural creatures such as undead, aberrations, constructs, and oozes.',
    unlocksStances: ['aggressive'],
    unlocksVerbs: ['order_attack', 'order_target'],
    unlocksFocusTarget: true,
    unlocksAllCreatureTypes: true
  },
  come: {
    id: 'come',
    name: 'Come',
    trainDc: 15,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Comes to you on command, even if it normally would not do so.',
    unlocksStances: ['passive'],
    unlocksVerbs: ['order_follow']
  },
  defend: {
    id: 'defend',
    name: 'Defend',
    trainDc: 20,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Defends you (or is ready to defend you if no threat is present) without a specific command.',
    unlocksStances: ['defensive'],
    unlocksVerbs: ['order_defend']
  },
  down: {
    id: 'down',
    name: 'Down (Break Off Combat)',
    trainDc: 15,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description:
      'Breaks off from combat or backs down on command. Without this trick, an animal in combat continues fighting until its foe is defeated or it must flee.',
    unlocksStances: ['passive'],
    unlocksVerbs: ['order_follow'],
    requiresToBreakOffCombat: true
  },
  fetch: {
    id: 'fetch',
    name: 'Fetch',
    trainDc: 15,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Retrieves a designated object or nearby item.',
    unlocksWorkDelegation: true
  },
  guard: {
    id: 'guard',
    name: 'Guard',
    trainDc: 20,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Stays in place and prevents unauthorized creatures from approaching.',
    unlocksStances: ['hold', 'defensive'],
    unlocksVerbs: ['order_hold', 'order_defend'],
    unlocksWorkDelegation: true
  },
  heel: {
    id: 'heel',
    name: 'Heel',
    trainDc: 15,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Follows you closely, even into perilous places where it normally would not go.',
    unlocksStances: ['passive'],
    unlocksVerbs: ['order_follow']
  },
  perform: {
    id: 'perform',
    name: 'Perform',
    trainDc: 15,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Performs simple benign tricks on cue (sitting up, rolling over, roaring, or barking).'
  },
  seek: {
    id: 'seek',
    name: 'Seek',
    trainDc: 15,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Moves into an area and searches for anything obviously alive or animate.',
    unlocksStances: ['aggressive'],
    unlocksVerbs: ['order_attack', 'order_target'],
    unlocksFocusTarget: true
  },
  stay: {
    id: 'stay',
    name: 'Stay',
    trainDc: 15,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Stays in place waiting for your return, defending itself if attacked.',
    unlocksStances: ['hold'],
    unlocksVerbs: ['order_hold']
  },
  track: {
    id: 'track',
    name: 'Track',
    trainDc: 20,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    requiresTrait: 'trait:scent',
    description: 'Tracks a presented scent trail (requires the Scent ability).',
    unlocksVerbs: ['order_target'],
    unlocksFocusTarget: true
  },
  work: {
    id: 'work',
    name: 'Work (Heavy Labor)',
    trainDc: 15,
    handleDc: 10,
    pushDc: 25,
    slotCost: 1,
    description: 'Pulls or pushes a medium or heavy load for agricultural or hauling labor.',
    unlocksWorkDelegation: true
  }
} as const;

/** Canonical SRD Handle Animal General Purpose training packages (7 packages). */
export const DEFAULT_ANIMAL_GENERAL_PURPOSES: Readonly<Record<string, GeneralPurposeTrainingPackage>> = {
  combat_riding: {
    id: 'combat_riding',
    name: 'Combat Riding',
    trainDc: 20,
    trainingWeeks: 6,
    trickIds: ['attack', 'come', 'defend', 'down', 'guard', 'heel'],
    minIntRequired: 2,
    description:
      'Trained to bear a rider into battle (attack, come, defend, down, guard, heel). Can also be upgraded from Riding in 3 weeks (DC 20).',
    upgradeFromPurposeId: 'riding',
    upgradeWeeks: 3,
    grantsWarTrainedMount: true
  },
  fighting: {
    id: 'fighting',
    name: 'Fighting',
    trainDc: 20,
    trainingWeeks: 3,
    trickIds: ['attack', 'down', 'stay'],
    minIntRequired: 1,
    description: 'Trained to engage in direct combat (attack, down, stay).'
  },
  guarding: {
    id: 'guarding',
    name: 'Guarding',
    trainDc: 20,
    trainingWeeks: 4,
    trickIds: ['attack', 'defend', 'down', 'guard'],
    minIntRequired: 2,
    description: 'Trained to guard a master or territory (attack, defend, down, guard).',
    unlocksWorkDelegation: true
  },
  heavy_labor: {
    id: 'heavy_labor',
    name: 'Heavy Labor',
    trainDc: 15,
    trainingWeeks: 2,
    trickIds: ['come', 'work'],
    minIntRequired: 1,
    description: 'Trained for hauling, plowing, and heavy burden work (come, work).',
    unlocksWorkDelegation: true
  },
  hunting: {
    id: 'hunting',
    name: 'Hunting',
    trainDc: 20,
    trainingWeeks: 6,
    trickIds: ['attack', 'down', 'fetch', 'heel', 'seek', 'track'],
    minIntRequired: 2,
    description: 'Trained for stalking and flushing quarry (attack, down, fetch, heel, seek, track).'
  },
  performance: {
    id: 'performance',
    name: 'Performance',
    trainDc: 15,
    trainingWeeks: 5,
    trickIds: ['come', 'fetch', 'heel', 'perform', 'stay'],
    minIntRequired: 2,
    description: 'Trained for exhibitions and stage tricks (come, fetch, heel, perform, stay).'
  },
  riding: {
    id: 'riding',
    name: 'Riding',
    trainDc: 15,
    trainingWeeks: 3,
    trickIds: ['come', 'heel', 'stay'],
    minIntRequired: 1,
    description: 'Trained to bear a rider outside combat (come, heel, stay). Requires Ride DC 20 to control in battle.'
  }
} as const;

/** Canonical SRD Ride mount tasks (12 tasks). */
export const DEFAULT_MOUNT_RIDE_TASKS: Readonly<Record<string, MountRideTaskDefinition>> = {
  guide_with_knees: {
    id: 'guide_with_knees',
    name: 'Guide with Knees',
    dc: 5,
    actionCost: 'free',
    description: 'Steer mount with your knees so both hands remain free in combat.'
  },
  stay_in_saddle: {
    id: 'stay_in_saddle',
    name: 'Stay in Saddle',
    dc: 5,
    actionCost: 'none',
    militarySaddleBonus: 2,
    description: 'Avoid falling when your mount rears, bolts, or when you take damage (+2 with military saddle).'
  },
  fight_with_warhorse: {
    id: 'fight_with_warhorse',
    name: 'Fight with Warhorse',
    dc: 10,
    actionCost: 'free',
    requiresWarTrained: true,
    description: 'Direct your war-trained mount to attack in battle while also making your own attacks normally.'
  },
  cover: {
    id: 'cover',
    name: 'Cover',
    dc: 15,
    actionCost: 'none',
    setsMountCoverMode: 'cover',
    description: 'Drop down and hang alongside your mount for cover (+4 AC; cannot attack or cast spells).'
  },
  soft_fall: {
    id: 'soft_fall',
    name: 'Soft Fall',
    dc: 15,
    actionCost: 'none',
    onFailFallDamageSides: 6,
    description: 'Negate 1d6 falling damage when your mount falls or is killed.'
  },
  leap: {
    id: 'leap',
    name: 'Leap',
    dc: 15,
    actionCost: 'none',
    capsByMountSkillId: 'jump',
    description: 'Urge mount to leap obstacles using the lower of your Ride modifier or the mount’s Jump modifier.'
  },
  spur_mount: {
    id: 'spur_mount',
    name: 'Spur Mount',
    dc: 15,
    actionCost: 'move',
    spurSpeedBonusFt: 10,
    spurExponentialDamage: true,
    description:
      'Increase mount speed by +10 ft for 1 round, dealing 1 HP damage on round 1 and doubling each consecutive round (2, 4, 8...).'
  },
  control_mount_in_battle: {
    id: 'control_mount_in_battle',
    name: 'Control Mount in Battle',
    dc: 20,
    actionCost: 'move',
    bypassedIfWarTrained: true,
    description:
      'Control a mount not trained for combat riding while in battle (move action; on failure, you can do nothing else this round).'
  },
  fast_mount_dismount: {
    id: 'fast_mount_dismount',
    name: 'Fast Mount or Dismount',
    dc: 20,
    actionCost: 'free',
    appliesArmorCheckPenalty: true,
    maxMountSizeStepsAboveRider: 1,
    togglesMountedState: true,
    onFailFallbackActionCost: 'move',
    description:
      'Mount or dismount a steed up to 1 size category larger as a free action (falls back to a move action on failure).'
  },
  stand_on_mount: {
    id: 'stand_on_mount',
    name: 'Stand on Mount (Epic)',
    dc: 40,
    actionCost: 'free',
    epic: true,
    description: 'Stand upon your mount’s back during movement and combat with no penalties.'
  },
  unconscious_control: {
    id: 'unconscious_control',
    name: 'Unconscious Control (Epic)',
    dc: 50,
    actionCost: 'free',
    bypassedIfWarTrained: true,
    epic: true,
    onFailFallbackActionCost: 'move',
    description: 'Control a non-war mount in combat as a free action instead of a move action.'
  },
  attack_from_cover: {
    id: 'attack_from_cover',
    name: 'Attack from Cover (Epic)',
    dc: 60,
    actionCost: 'none',
    epic: true,
    setsMountCoverMode: 'attack_from_cover',
    description: 'Hang alongside your mount for cover while still attacking and casting spells without penalty.'
  }
} as const;

/**
 * Default Tier 1 Console Command Authority Matrix used by rulesets that do not supply a custom matrix
 * (or as the base matrix when a campaign does not override `rules.commandAuthorityMatrix`).
 */
export const DEFAULT_CONSOLE_COMMAND_AUTHORITY_MATRIX: CommandAuthorityMatrixConfig = {
  defaultTierByDomain: {
    battle: 'schedule_and_policy',
    work: 'schedule_and_policy',
    schedule: 'schedule_and_policy',
    mount: 'none'
  },
  tricks: DEFAULT_COMMAND_TRICKS,
  generalPurposes: DEFAULT_ANIMAL_GENERAL_PURPOSES,
  mountTasks: DEFAULT_MOUNT_RIDE_TASKS,
  rules: [
    // 1. Absolute mental/supernatural domination or mindless bound constructs/undead -> direct_control
    {
      id: 'domination_battle',
      domain: 'battle',
      tier: 'direct_control',
      provenanceTagsAny: ['dominated', 'rebuked_undead', 'commanded_construct', 'direct_control'],
      unconditionalCompliance: true,
      reasonTemplate: 'Bound under unconditional supernatural or mental command.'
    },
    {
      id: 'domination_work',
      domain: 'work',
      tier: 'direct_control',
      provenanceTagsAny: ['dominated', 'rebuked_undead', 'commanded_construct', 'direct_control'],
      unconditionalCompliance: true,
      reasonTemplate: 'Bound under unconditional supernatural or mental command.'
    },
    {
      id: 'domination_schedule',
      domain: 'schedule',
      tier: 'direct_control',
      provenanceTagsAny: ['dominated', 'rebuked_undead', 'commanded_construct', 'direct_control'],
      unconditionalCompliance: true,
      reasonTemplate: 'Bound under unconditional supernatural or mental command.'
    },
    // 2. Broken morale / severe disloyalty -> none
    {
      id: 'broken_mood_battle',
      domain: 'battle',
      tier: 'none',
      allowedMoodTiers: ['catatonic'],
      reasonTemplate: 'Catatonic mental break — unresponsive to tactical orders.'
    },
    {
      id: 'broken_loyalty_battle',
      domain: 'battle',
      tier: 'none',
      maxLoyalty: BROKEN_LOYALTY_THRESHOLD,
      reasonTemplate: 'Deeply disloyal — refuses combat orders.'
    },
    {
      id: 'broken_mood_work',
      domain: 'work',
      tier: 'none',
      allowedMoodTiers: ['catatonic'],
      reasonTemplate: 'Catatonic mental break — unable to perform assigned labor.'
    },
    {
      id: 'broken_loyalty_work',
      domain: 'work',
      tier: 'none',
      maxLoyalty: BROKEN_LOYALTY_THRESHOLD,
      reasonTemplate: 'Deeply disloyal — refuses labor assignments.'
    },
    {
      id: 'broken_mood_schedule',
      domain: 'schedule',
      tier: 'none',
      allowedMoodTiers: ['catatonic'],
      reasonTemplate: 'Catatonic mental break — ignores schedule and room assignments.'
    },
    {
      id: 'broken_loyalty_schedule',
      domain: 'schedule',
      tier: 'none',
      maxLoyalty: BROKEN_LOYALTY_THRESHOLD,
      reasonTemplate: 'Deeply disloyal — refuses schedule and room assignments.'
    },
    // 3. Strained morale / low loyalty -> broad_delegation ceiling
    {
      id: 'strained_mood_battle',
      domain: 'battle',
      tier: 'broad_delegation',
      allowedMoodTiers: ['breaking'],
      reasonTemplate: 'On the verge of a mental break — only accepts coarse posture orders.'
    },
    {
      id: 'strained_loyalty_battle',
      domain: 'battle',
      tier: 'broad_delegation',
      maxLoyalty: STRAINED_LOYALTY_THRESHOLD,
      reasonTemplate: 'Wavering loyalty — only accepts coarse posture orders.'
    },
    {
      id: 'strained_mood_work',
      domain: 'work',
      tier: 'broad_delegation',
      allowedMoodTiers: ['breaking'],
      reasonTemplate: 'On the verge of a mental break — only accepts broad settlement delegation.'
    },
    {
      id: 'strained_loyalty_work',
      domain: 'work',
      tier: 'broad_delegation',
      maxLoyalty: STRAINED_LOYALTY_THRESHOLD,
      reasonTemplate: 'Wavering loyalty — only accepts broad settlement delegation.'
    },
    {
      id: 'strained_mood_schedule',
      domain: 'schedule',
      tier: 'broad_delegation',
      allowedMoodTiers: ['breaking'],
      reasonTemplate: 'On the verge of a mental break — refuses hobby and room micromanagement.'
    },
    {
      id: 'strained_loyalty_schedule',
      domain: 'schedule',
      tier: 'broad_delegation',
      maxLoyalty: STRAINED_LOYALTY_THRESHOLD,
      reasonTemplate: 'Wavering loyalty — refuses hobby and room micromanagement.'
    },
    // 4. INT 1-2 Beasts (Digimon World / Handle Animal trick-gated ceiling)
    {
      id: 'low_int_beast_battle',
      domain: 'battle',
      tier: 'broad_delegation',
      maxInt: BEAST_TRICK_GATE_MAX_INT,
      requiresTrainedTricks: true,
      reasonTemplate: 'Beast intelligence (INT 1–2) — only executes trained Handle Animal tricks or Pushed orders.'
    },
    {
      id: 'low_int_beast_work_trained',
      domain: 'work',
      tier: 'broad_delegation',
      maxInt: BEAST_TRICK_GATE_MAX_INT,
      requiresTrainedTrickIdsAny: ['work', 'guard', 'fetch'],
      reasonTemplate: 'Beast intelligence (INT 1–2) trained for labor/guarding — supports broad delegation.'
    },
    {
      id: 'low_int_beast_work_untrained',
      domain: 'work',
      tier: 'none',
      maxInt: BEAST_TRICK_GATE_MAX_INT,
      reasonTemplate: 'Beast intelligence (INT 1–2) without Work/Guard training — cannot be assigned labor.'
    },
    {
      id: 'low_int_beast_schedule',
      domain: 'schedule',
      tier: 'none',
      maxInt: BEAST_TRICK_GATE_MAX_INT,
      reasonTemplate: 'Beast intelligence (INT 1–2) — uses pastures/kennels rather than humanoid schedules or hobbies.'
    },
    // 5. Mount domain rules (War-Trained vs Non-War Mount)
    {
      id: 'mount_war_trained',
      domain: 'mount',
      tier: 'tactical_directive',
      provenanceTagsAny: ['mount', 'special_mount', 'war_trained'],
      requiresWarTrainedMount: true,
      reasonTemplate: 'War-trained mount (Combat Riding) — controlled freely in battle; unlocks Fight with Warhorse.'
    },
    {
      id: 'mount_riding_only',
      domain: 'mount',
      tier: 'broad_delegation',
      provenanceTagsAny: ['mount'],
      reasonTemplate: 'Non-war mount — requires Ride DC 20 (Control Mount in Battle) to direct during combat.'
    },
    // 6. Supreme devotion cohorts/familiars -> direct_control
    {
      id: 'devoted_cohort_battle',
      domain: 'battle',
      tier: 'direct_control',
      provenanceTagsAny: ['cohort', 'leadership:cohort', 'familiar', 'special_mount'],
      minInt: MIN_TACTICAL_DIRECTIVE_INT,
      minLoyalty: SUPREME_DEVOTION_LOYALTY_THRESHOLD,
      allowedMoodTiers: ['happy', 'ecstatic'],
      unconditionalCompliance: true,
      reasonTemplate: 'Devoted bond (Loyalty 80+) — obeys tactical directives and gambits with unwavering precision.'
    },
    // 7. Cohorts, Familiars, Special Mounts, Summons & High-Loyalty Intelligent Companions -> tactical_directive
    {
      id: 'cohort_familiar_tactical_battle',
      domain: 'battle',
      tier: 'tactical_directive',
      provenanceTagsAny: ['cohort', 'leadership:cohort', 'familiar', 'special_mount', 'summon', 'party_member'],
      minInt: MIN_TACTICAL_DIRECTIVE_INT,
      reasonTemplate: 'Intelligent tactical ally (INT 6+) — executes focus targets and Custom-GX Gambit rules.'
    },
    {
      id: 'loyal_companion_tactical_battle',
      domain: 'battle',
      tier: 'tactical_directive',
      provenanceTagsAny: ['companion', 'animal_companion', 'retainer'],
      minInt: MIN_SENTIENT_SCHEDULE_INT,
      minLoyalty: HIGH_LOYALTY_TACTICAL_THRESHOLD,
      reasonTemplate: 'Loyal sentient companion — executes focus targets and Custom-GX Gambit rules.'
    },
    {
      id: 'unhydrated_console_companion_battle',
      domain: 'battle',
      tier: 'tactical_directive',
      provenanceTagsAny: ['animal_companion', 'companion'],
      minInt: MIN_TACTICAL_DIRECTIVE_INT,
      reasonTemplate: 'Bonded companion — executes tactical stances, focus targets, and Gambits.'
    },
    // 8. Standard Residents, Followers, Hirelings & Retainers -> schedule_and_policy
    {
      id: 'sentient_resident_work',
      domain: 'work',
      tier: 'schedule_and_policy',
      minInt: MIN_SENTIENT_SCHEDULE_INT,
      reasonTemplate: 'Willing resident/follower — accepts occupation, shop/inn delegation, and labor priority orders.'
    },
    {
      id: 'sentient_resident_schedule',
      domain: 'schedule',
      tier: 'schedule_and_policy',
      minInt: MIN_SENTIENT_SCHEDULE_INT,
      reasonTemplate: 'Willing resident/follower — accepts hobby and home bed/room assignments.'
    },
    {
      id: 'sentient_follower_battle',
      domain: 'battle',
      tier: 'schedule_and_policy',
      minInt: MIN_SENTIENT_SCHEDULE_INT,
      reasonTemplate:
        'Standard follower/hireling — obeys all 4 combat stances; requires higher loyalty/cohort status for Gambits.'
    }
  ]
} as const;
