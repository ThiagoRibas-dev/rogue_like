import {
  BEAST_TRICK_GATE_MAX_INT,
  COMMAND_GRANULARITY_TIER_LABELS,
  COMMAND_GRANULARITY_TIER_RANK,
  DEFAULT_COMMAND_AUTHORITY_DOMAINS,
  DEFAULT_CONSOLE_COMMAND_AUTHORITY_MATRIX,
  DEFAULT_GAMBIT_VOCABULARY,
  GAMBIT_ACTION_LABELS,
  GAMBIT_CONDITION_LABELS,
  MAX_COMPANION_GAMBIT_SLOTS,
  UNNATURAL_CREATURE_TYPE_TAGS
} from '../constants/command_authority.constants.ts';
import { CanonicalMoodTier, RelationshipAxisKey } from '../constants/personality.constants.ts';
import type { Verb } from '../constants/verbs.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import type { CampaignData } from '../types/campaign.types.ts';
import type { CommandAuthorityDomainDefinition, GambitVocabularyRegistry } from '../types/campaign/vocabularies.ts';
import type {
  CanonicalCommandAuthorityDomain,
  CommandAuthorityDomain,
  CommandAuthorityFactContext,
  CommandAuthorityMatrixConfig,
  CommandAuthorityMatrixRule,
  CommandAuthorityProfile,
  CommandGranularityTier,
  CompanionGambitRule,
  MountCoverMode,
  MountSaddleKind
} from '../types/command_authority.types.ts';
import { resolveMergedVocabulary } from '../utils/vocabulary_registry.ts';
import {
  ComponentType,
  type CompanionStance,
  type ControllerLinkComponent,
  type ControllerLinkRole,
  type FighterComponent,
  type IdentityComponent,
  type MemoryComponent,
  type PositionComponent,
  type SummonControlLossPolicy,
  type TagsComponent,
  type TemplateComponent
} from '../types/components.types.ts';
import type { DialogueOption, DialogueTree } from '../types/dialogue.types.ts';
import { GameEventType, type ApplyResolvedEvent, type GameEvent } from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { ApplyIntent, ApplyIntentTarget } from '../types/intents/interaction.intents.ts';
import { isHostile } from '../utils/faction.ts';
import { reportActorActionBlocked } from './feedback.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { classifyMoodTier } from './psychology/thoughts.system.ts';
import { getDirectedSocialEdge } from './social/social_graph.system.ts';

function reportCompanionBlocked(
  state: GameState,
  controllerId: EntityId,
  headText: string,
  logMessage: string
): GameState {
  if (isPlayerEntity(state, controllerId)) {
    return reportActorActionBlocked(state, controllerId, {
      headText,
      logMessage,
      logCategory: MessageLogCategory.System
    });
  }
  return addMessage(state, logMessage, MessageLogCategory.System);
}

/** Synthetic dialogue tree ID used to present tactical companion command options. */
export const COMPANION_ORDERS_DIALOGUE_ID = '__companion_orders__';

/**
 * Verbs handled by the Console companion command pipeline.
 */
export const COMPANION_VERBS: ReadonlySet<Verb> = new Set<Verb>([
  'command',
  'order_attack',
  'order_defend',
  'order_follow',
  'order_hold',
  'order_target'
]);

const STANCE_LABELS: Readonly<Record<CompanionStance, string>> = {
  aggressive: 'Aggressive (Attack Proactively)',
  defensive: 'Defensive (Guard Master)',
  passive: 'Passive (Follow Only)',
  hold: 'Hold Position'
};

const ALL_STANCES: ReadonlyArray<CompanionStance> = ['aggressive', 'defensive', 'passive', 'hold'];
const ALL_COMPANION_VERBS: ReadonlyArray<Verb> = [
  'command',
  'order_attack',
  'order_defend',
  'order_follow',
  'order_hold',
  'order_target'
];
const COARSE_DELEGATION_STANCES: ReadonlyArray<CompanionStance> = ['aggressive', 'defensive', 'passive'];
const COARSE_DELEGATION_VERBS: ReadonlyArray<Verb> = ['command', 'order_attack', 'order_defend', 'order_follow'];
const DEFAULT_CONSOLE_INT_SCORE = 10;
const NEARBY_HOSTILE_DISENGAGE_CHECK_RADIUS = 8;

/** Patch options accepted by {@link updateControllerLink}. */
export interface ControllerLinkUpdatePatch {
  readonly controllerEntityId?: EntityId | undefined;
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly role?: ControllerLinkRole | undefined;
  readonly assignedZoneId?: string | null | undefined;
  readonly shareInitiative?: boolean | undefined;
  readonly expirationTurn?: number | null | undefined;
  readonly stance?: CompanionStance | undefined;
  readonly commandTargetId?: EntityId | null | undefined;
  readonly followDistance?: number | undefined;
  readonly leashRadius?: number | undefined;
  readonly trainedTricks?: ReadonlyArray<string> | undefined;
  readonly temporaryTricks?:
    | ReadonlyArray<{
        readonly trickId: string;
        readonly expiresAtTurn?: number | undefined;
        readonly sourceId?: string | undefined;
      }>
    | undefined;
  readonly generalPurpose?: string | null | undefined;
  readonly gambits?: ReadonlyArray<CompanionGambitRule> | undefined;
  readonly pushedUntilTurn?: number | null | undefined;
  readonly isMountedByController?: boolean | undefined;
  readonly mountedOnId?: EntityId | null | undefined;
  readonly mountMovedDistanceFtThisRound?: number | undefined;
  readonly mountedCombatNegationUsedThisRound?: boolean | undefined;
  readonly mountSaddleKind?: MountSaddleKind | undefined;
  readonly consecutiveSpurRounds?: number | undefined;
  readonly lastSpurTurn?: number | null | undefined;
  readonly activeMountCoverMode?: MountCoverMode | undefined;
  readonly followsAcrossAreas?: boolean | null | undefined;
  readonly bondStrength?: number | undefined;
  readonly domesticated?: boolean | undefined;
  readonly careNeedIds?: ReadonlyArray<string> | undefined;
  readonly controlPoolKey?: string | null | undefined;
  readonly controlCostHd?: number | null | undefined;
  readonly sourceCastId?: string | null | undefined;
  readonly commandRangeFt?: number | null | undefined;
  readonly onControlLost?: SummonControlLossPolicy | null | undefined;
}

/**
 * Canonical SPOC for safely updating or creating a `ControllerLinkComponent` without dropping
 * `role`, `assignedZoneId`, `trainedTricks`, `generalPurpose`, `gambits`, `pushedUntilTurn`, or mount state.
 * Pass `null` for nullable patch fields (e.g. `commandTargetId: null`) to clear them cleanly under `exactOptionalPropertyTypes`.
 *
 * @param state Current GameState.
 * @param entityId Controlled entity ID.
 * @param patch Fields to update or clear.
 * @returns Updated GameState.
 */
export function updateControllerLink(
  state: GameState,
  entityId: EntityId,
  patch: ControllerLinkUpdatePatch
): GameState {
  const existing = getComponent(state, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const controllerEntityId = patch.controllerEntityId ?? existing?.controllerEntityId;
  if (controllerEntityId === undefined) return state;

  const tags = patch.tags ?? existing?.tags ?? [];
  const role = patch.role !== undefined ? patch.role : existing?.role;
  const assignedZoneId =
    patch.assignedZoneId === null
      ? undefined
      : patch.assignedZoneId !== undefined
        ? patch.assignedZoneId
        : existing?.assignedZoneId;
  const shareInitiative = patch.shareInitiative !== undefined ? patch.shareInitiative : existing?.shareInitiative;
  const expirationTurn =
    patch.expirationTurn === null
      ? undefined
      : patch.expirationTurn !== undefined
        ? patch.expirationTurn
        : existing?.expirationTurn;
  const stance = patch.stance !== undefined ? patch.stance : existing?.stance;
  const commandTargetId =
    patch.commandTargetId === null
      ? undefined
      : patch.commandTargetId !== undefined
        ? patch.commandTargetId
        : existing?.commandTargetId;
  const followDistance = patch.followDistance !== undefined ? patch.followDistance : existing?.followDistance;
  const leashRadius = patch.leashRadius !== undefined ? patch.leashRadius : existing?.leashRadius;
  const trainedTricks = patch.trainedTricks !== undefined ? patch.trainedTricks : existing?.trainedTricks;
  const temporaryTricks = patch.temporaryTricks !== undefined ? patch.temporaryTricks : existing?.temporaryTricks;
  const generalPurpose =
    patch.generalPurpose === null
      ? undefined
      : patch.generalPurpose !== undefined
        ? patch.generalPurpose
        : existing?.generalPurpose;
  const gambits = patch.gambits !== undefined ? patch.gambits : existing?.gambits;
  const pushedUntilTurn =
    patch.pushedUntilTurn === null
      ? undefined
      : patch.pushedUntilTurn !== undefined
        ? patch.pushedUntilTurn
        : existing?.pushedUntilTurn;
  const isMountedByController =
    patch.isMountedByController !== undefined ? patch.isMountedByController : existing?.isMountedByController;
  const mountedOnId =
    patch.mountedOnId === null
      ? undefined
      : patch.mountedOnId !== undefined
        ? patch.mountedOnId
        : existing?.mountedOnId;
  const mountMovedDistanceFtThisRound =
    patch.mountMovedDistanceFtThisRound !== undefined
      ? patch.mountMovedDistanceFtThisRound
      : existing?.mountMovedDistanceFtThisRound;
  const mountedCombatNegationUsedThisRound =
    patch.mountedCombatNegationUsedThisRound !== undefined
      ? patch.mountedCombatNegationUsedThisRound
      : existing?.mountedCombatNegationUsedThisRound;
  const mountSaddleKind = patch.mountSaddleKind !== undefined ? patch.mountSaddleKind : existing?.mountSaddleKind;
  const consecutiveSpurRounds =
    patch.consecutiveSpurRounds !== undefined ? patch.consecutiveSpurRounds : existing?.consecutiveSpurRounds;
  const lastSpurTurn =
    patch.lastSpurTurn === null
      ? undefined
      : patch.lastSpurTurn !== undefined
        ? patch.lastSpurTurn
        : existing?.lastSpurTurn;
  const activeMountCoverMode =
    patch.activeMountCoverMode !== undefined ? patch.activeMountCoverMode : existing?.activeMountCoverMode;
  const followsAcrossAreas =
    patch.followsAcrossAreas === null
      ? undefined
      : patch.followsAcrossAreas !== undefined
        ? patch.followsAcrossAreas
        : existing?.followsAcrossAreas;
  const bondStrength = patch.bondStrength !== undefined ? patch.bondStrength : existing?.bondStrength;
  const domesticated = patch.domesticated !== undefined ? patch.domesticated : existing?.domesticated;
  const careNeedIds = patch.careNeedIds !== undefined ? patch.careNeedIds : existing?.careNeedIds;
  const controlPoolKey =
    patch.controlPoolKey === null
      ? undefined
      : patch.controlPoolKey !== undefined
        ? patch.controlPoolKey
        : existing?.controlPoolKey;
  const controlCostHd =
    patch.controlCostHd === null
      ? undefined
      : patch.controlCostHd !== undefined
        ? patch.controlCostHd
        : existing?.controlCostHd;
  const sourceCastId =
    patch.sourceCastId === null
      ? undefined
      : patch.sourceCastId !== undefined
        ? patch.sourceCastId
        : existing?.sourceCastId;
  const commandRangeFt =
    patch.commandRangeFt === null
      ? undefined
      : patch.commandRangeFt !== undefined
        ? patch.commandRangeFt
        : existing?.commandRangeFt;
  const onControlLost =
    patch.onControlLost === null
      ? undefined
      : patch.onControlLost !== undefined
        ? patch.onControlLost
        : existing?.onControlLost;

  const nextLink: ControllerLinkComponent = {
    type: ComponentType.ControllerLink,
    controllerEntityId,
    tags,
    ...(role !== undefined ? { role } : {}),
    ...(assignedZoneId !== undefined ? { assignedZoneId } : {}),
    ...(shareInitiative !== undefined ? { shareInitiative } : {}),
    ...(expirationTurn !== undefined ? { expirationTurn } : {}),
    ...(stance !== undefined ? { stance } : {}),
    ...(commandTargetId !== undefined ? { commandTargetId } : {}),
    ...(followDistance !== undefined ? { followDistance } : {}),
    ...(leashRadius !== undefined ? { leashRadius } : {}),
    ...(trainedTricks !== undefined ? { trainedTricks } : {}),
    ...(temporaryTricks !== undefined ? { temporaryTricks } : {}),
    ...(generalPurpose !== undefined ? { generalPurpose } : {}),
    ...(gambits !== undefined ? { gambits } : {}),
    ...(pushedUntilTurn !== undefined ? { pushedUntilTurn } : {}),
    ...(isMountedByController !== undefined ? { isMountedByController } : {}),
    ...(mountedOnId !== undefined ? { mountedOnId } : {}),
    ...(mountMovedDistanceFtThisRound !== undefined ? { mountMovedDistanceFtThisRound } : {}),
    ...(mountedCombatNegationUsedThisRound !== undefined ? { mountedCombatNegationUsedThisRound } : {}),
    ...(mountSaddleKind !== undefined ? { mountSaddleKind } : {}),
    ...(consecutiveSpurRounds !== undefined ? { consecutiveSpurRounds } : {}),
    ...(lastSpurTurn !== undefined ? { lastSpurTurn } : {}),
    ...(activeMountCoverMode !== undefined ? { activeMountCoverMode } : {}),
    ...(followsAcrossAreas !== undefined ? { followsAcrossAreas } : {}),
    ...(bondStrength !== undefined ? { bondStrength } : {}),
    ...(domesticated !== undefined ? { domesticated } : {}),
    ...(careNeedIds !== undefined ? { careNeedIds } : {}),
    ...(controlPoolKey !== undefined ? { controlPoolKey } : {}),
    ...(controlCostHd !== undefined ? { controlCostHd } : {}),
    ...(sourceCastId !== undefined ? { sourceCastId } : {}),
    ...(commandRangeFt !== undefined ? { commandRangeFt } : {}),
    ...(onControlLost !== undefined ? { onControlLost } : {})
  };

  return addComponent(state, entityId, nextLink);
}

/**
 * Resolves a human-readable companion or target name for logs and command dialogue headers.
 */
function resolveCompanionOrTargetName(state: Readonly<GameState>, entityId: EntityId): string {
  const identity = getComponent(state, entityId, ComponentType.Identity) as IdentityComponent | undefined;
  if (identity) {
    return `${identity.name} ${identity.title ?? ''}`.trim();
  }
  const template = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  if (template) {
    const def = state.campaign.entities[template.templateId];
    if (def?.name) return def.name;
  }
  return 'Companion';
}

function matchesMatrixRule(
  facts: Readonly<CommandAuthorityFactContext>,
  rule: Readonly<CommandAuthorityMatrixRule>
): boolean {
  if (rule.provenanceTagsAny && rule.provenanceTagsAny.length > 0) {
    const anyMatch = rule.provenanceTagsAny.some((tag) => facts.provenanceTags.includes(tag));
    if (!anyMatch) return false;
  }
  if (rule.provenanceTagsNone && rule.provenanceTagsNone.length > 0) {
    const anyForbidden = rule.provenanceTagsNone.some((tag) => facts.provenanceTags.includes(tag));
    if (anyForbidden) return false;
  }
  if (rule.minInt !== undefined && facts.intScore < rule.minInt) return false;
  if (rule.maxInt !== undefined && facts.intScore > rule.maxInt) return false;
  if (rule.minLoyalty !== undefined && facts.loyalty < rule.minLoyalty) return false;
  if (rule.maxLoyalty !== undefined && facts.loyalty > rule.maxLoyalty) return false;
  if (rule.allowedMoodTiers && rule.allowedMoodTiers.length > 0 && !rule.allowedMoodTiers.includes(facts.moodTier)) {
    return false;
  }
  if (rule.deniedMoodTiers && rule.deniedMoodTiers.length > 0 && rule.deniedMoodTiers.includes(facts.moodTier)) {
    return false;
  }
  if (rule.requiresTrainedTrickIdsAny && rule.requiresTrainedTrickIdsAny.length > 0) {
    const hasAnyTrick = rule.requiresTrainedTrickIdsAny.some((t) => facts.trainedTricks.includes(t));
    const isPushed = facts.pushedUntilTurn !== undefined && facts.pushedUntilTurn > facts.currentTurn;
    if (!hasAnyTrick && !isPushed) return false;
  }
  if (rule.requiresWarTrainedMount === true && !facts.isWarTrainedMount) {
    return false;
  }
  return true;
}

/**
 * Evaluates a declarative {@link CommandAuthorityMatrixConfig} against a normalized {@link CommandAuthorityFactContext}
 * to produce the target's per-domain authority tiers (`battle`, `work`, `schedule`, `mount`) and concrete capabilities.
 *
 * @param facts Normalized actor & relationship fact bag.
 * @param matrix Declarative Command Authority Matrix config.
 * @returns Resolved `CommandAuthorityProfile`.
 */
export function evaluateCommandAuthorityMatrix(
  facts: Readonly<CommandAuthorityFactContext>,
  matrix: Readonly<CommandAuthorityMatrixConfig> = DEFAULT_CONSOLE_COMMAND_AUTHORITY_MATRIX
): CommandAuthorityProfile {
  const isPushedActive = facts.pushedUntilTurn !== undefined && facts.pushedUntilTurn > facts.currentTurn;
  if (!facts.isControlledOrResident || facts.isHostileOrDead || facts.isLivestock) {
    return {
      leaderId: facts.leaderId,
      targetId: facts.targetId,
      overallTier: 'none',
      domains: { battle: 'none', work: 'none', schedule: 'none', mount: 'none' },
      provenanceLabel: facts.isLivestock ? 'Livestock' : 'Uncontrolled',
      intScore: facts.intScore,
      loyalty: facts.loyalty,
      moodTier: facts.moodTier,
      requiresTricks: false,
      isPushedActive,
      isClassAnimalCompanion: facts.isClassAnimalCompanion,
      isWarTrainedMount: facts.isWarTrainedMount,
      ...(facts.generalPurpose !== undefined ? { generalPurpose: facts.generalPurpose } : {}),
      trainedTricks: facts.trainedTricks,
      maxTrickSlots: facts.maxTrickSlots,
      usedTrickSlots: facts.usedTrickSlots,
      bonusTricks: facts.bonusTricks,
      allowedStances: [],
      allowedVerbs: [],
      canFocusTarget: false,
      canAttackUnnaturalCreatures: false,
      canBreakOffCombatWithDown: false,
      canEditGambits: false,
      canAssignBroadWorkRole: false,
      canAssignOccupationAndPriorities: false,
      canAssignHobbyAndBed: false,
      canPushUntrainedOrder: false,
      unconditionalCompliance: false,
      reason: facts.isLivestock
        ? 'Livestock graze in assigned pastures and do not take tactical or resident orders.'
        : 'Not under your command authority.'
    };
  }

  const domains: Record<CanonicalCommandAuthorityDomain, CommandGranularityTier> &
    Record<CommandAuthorityDomain, CommandGranularityTier> = {
    ...matrix.defaultTierByDomain,
    battle: matrix.defaultTierByDomain.battle,
    work: matrix.defaultTierByDomain.work,
    schedule: matrix.defaultTierByDomain.schedule,
    mount: matrix.defaultTierByDomain.mount
  };
  const resolvedDomainSet = new Set<CommandAuthorityDomain>();
  let requiresTricks = facts.intScore <= BEAST_TRICK_GATE_MAX_INT;
  let unconditionalCompliance = false;
  let primaryReason = 'Responds to standard leadership authority.';

  for (const rule of matrix.rules) {
    if (resolvedDomainSet.has(rule.domain)) continue;
    if (!matchesMatrixRule(facts, rule)) continue;
    domains[rule.domain] = rule.tier;
    resolvedDomainSet.add(rule.domain);
    if (rule.requiresTrainedTricks === true) {
      requiresTricks = true;
    }
    if (rule.unconditionalCompliance === true) {
      unconditionalCompliance = true;
    }
    if (rule.domain === 'battle' && rule.reasonTemplate) {
      primaryReason = rule.reasonTemplate;
    } else if (!resolvedDomainSet.has('battle') && rule.reasonTemplate) {
      primaryReason = rule.reasonTemplate;
    }
  }

  // Overall tier reflects the primary battle/work authority rank
  const isResidentOnly =
    facts.provenanceTags.includes('resident') &&
    !facts.provenanceTags.some((t) =>
      [
        'companion',
        'animal_companion',
        'familiar',
        'cohort',
        'leadership:cohort',
        'summon',
        'dominated',
        'rebuked_undead'
      ].includes(t)
    );
  const overallTier: CommandGranularityTier = isResidentOnly
    ? COMMAND_GRANULARITY_TIER_RANK[domains.work] >= COMMAND_GRANULARITY_TIER_RANK[domains.schedule]
      ? domains.work
      : domains.schedule
    : domains.battle;

  const battleRank = COMMAND_GRANULARITY_TIER_RANK[domains.battle];
  const workRank = COMMAND_GRANULARITY_TIER_RANK[domains.work];
  const scheduleRank = COMMAND_GRANULARITY_TIER_RANK[domains.schedule];

  let allowedStances: CompanionStance[] = [];
  let allowedVerbs: Verb[] = [];
  let canFocusTarget = false;
  let canAttackUnnaturalCreatures = true;
  let canBreakOffCombatWithDown = true;
  let canAssignBroadWorkRole = workRank >= COMMAND_GRANULARITY_TIER_RANK.broad_delegation;

  if (battleRank === 0) {
    allowedStances = [];
    allowedVerbs = ['command'];
    canFocusTarget = false;
    canAttackUnnaturalCreatures = false;
    canBreakOffCombatWithDown = false;
  } else if (requiresTricks && !unconditionalCompliance) {
    const stanceSet = new Set<CompanionStance>();
    const verbSet = new Set<Verb>(['command']);
    let trickUnlocksFocus = false;
    let trickUnlocksUnnatural = false;
    let trickHasDown = false;

    if (isPushedActive) {
      ALL_STANCES.forEach((s) => stanceSet.add(s));
      ALL_COMPANION_VERBS.forEach((v) => verbSet.add(v));
      trickUnlocksFocus = true;
      trickUnlocksUnnatural = true;
      trickHasDown = true;
      canAssignBroadWorkRole = true;
    } else {
      for (const trickId of facts.trainedTricks) {
        const def = matrix.tricks[trickId];
        if (!def) continue;
        for (const s of def.unlocksStances ?? []) stanceSet.add(s);
        for (const v of def.unlocksVerbs ?? []) verbSet.add(v);
        if (def.unlocksFocusTarget === true) trickUnlocksFocus = true;
        if (def.unlocksAllCreatureTypes === true) trickUnlocksUnnatural = true;
        if (def.requiresToBreakOffCombat === true) trickHasDown = true;
        if (def.unlocksWorkDelegation === true) canAssignBroadWorkRole = true;
      }
    }

    allowedStances = ALL_STANCES.filter((s) => stanceSet.has(s));
    allowedVerbs = ALL_COMPANION_VERBS.filter((v) => verbSet.has(v));
    canFocusTarget = trickUnlocksFocus;
    canAttackUnnaturalCreatures = trickUnlocksUnnatural;
    canBreakOffCombatWithDown = trickHasDown;
  } else if (battleRank === COMMAND_GRANULARITY_TIER_RANK.broad_delegation) {
    allowedStances = [...COARSE_DELEGATION_STANCES];
    allowedVerbs = [...COARSE_DELEGATION_VERBS];
    canFocusTarget = false;
  } else if (battleRank === COMMAND_GRANULARITY_TIER_RANK.schedule_and_policy) {
    allowedStances = [...ALL_STANCES];
    allowedVerbs = ['command', 'order_attack', 'order_defend', 'order_follow', 'order_hold'];
    canFocusTarget = false;
  } else {
    allowedStances = [...ALL_STANCES];
    allowedVerbs = [...ALL_COMPANION_VERBS];
    canFocusTarget = true;
  }

  const canEditGambits = battleRank >= COMMAND_GRANULARITY_TIER_RANK.tactical_directive && !requiresTricks;
  const canAssignOccupationAndPriorities = workRank >= COMMAND_GRANULARITY_TIER_RANK.schedule_and_policy;
  const canAssignHobbyAndBed = scheduleRank >= COMMAND_GRANULARITY_TIER_RANK.schedule_and_policy;
  const canPushUntrainedOrder = requiresTricks && !unconditionalCompliance && !isPushedActive;

  const provenanceLabel = deriveProvenanceLabel(facts.provenanceTags);

  return {
    leaderId: facts.leaderId,
    targetId: facts.targetId,
    overallTier,
    domains,
    provenanceLabel,
    intScore: facts.intScore,
    loyalty: facts.loyalty,
    moodTier: facts.moodTier,
    requiresTricks,
    isPushedActive,
    isClassAnimalCompanion: facts.isClassAnimalCompanion,
    isWarTrainedMount: facts.isWarTrainedMount,
    ...(facts.generalPurpose !== undefined ? { generalPurpose: facts.generalPurpose } : {}),
    trainedTricks: facts.trainedTricks,
    maxTrickSlots: facts.maxTrickSlots,
    usedTrickSlots: facts.usedTrickSlots,
    bonusTricks: facts.bonusTricks,
    allowedStances,
    allowedVerbs,
    canFocusTarget,
    canAttackUnnaturalCreatures,
    canBreakOffCombatWithDown,
    canEditGambits,
    canAssignBroadWorkRole,
    canAssignOccupationAndPriorities,
    canAssignHobbyAndBed,
    canPushUntrainedOrder,
    unconditionalCompliance,
    reason: primaryReason
  };
}

function deriveProvenanceLabel(tags: ReadonlyArray<string>): string {
  if (tags.includes('dominated')) return 'Dominated';
  if (tags.includes('rebuked_undead')) return 'Commanded Undead';
  if (tags.includes('leadership:cohort') || tags.includes('cohort')) return 'Leadership Cohort';
  if (tags.includes('leadership:follower') || tags.includes('follower')) return 'Leadership Follower';
  if (tags.includes('special_mount')) return 'Special Mount';
  if (tags.includes('familiar')) return 'Familiar';
  if (tags.includes('animal_companion')) return 'Animal Companion';
  if (tags.includes('tamed_beast')) return 'Tamed Beast';
  if (tags.includes('purchased_beast') || tags.includes('domestic_beast')) return 'Trained Beast';
  if (tags.includes('mount')) return 'Mount';
  if (tags.includes('summon')) return 'Summoned Ally';
  if (tags.includes('hireling_contract') || tags.includes('hireling') || tags.includes('retainer'))
    return 'Retainer / Hireling';
  if (tags.includes('resident')) return 'Homestead Resident';
  return 'Companion';
}

function buildConsoleFallbackAuthorityFacts(
  state: Readonly<GameState>,
  leaderId: EntityId,
  targetId: EntityId
): CommandAuthorityFactContext {
  const link = getComponent(state, targetId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const labor = getComponent(state, targetId, ComponentType.LaborProfile);
  const fighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  const death = getComponent(state, targetId, ComponentType.Death);
  const tagsComp = getComponent(state, targetId, ComponentType.Tags) as TagsComponent | undefined;
  const memory = getComponent(state, targetId, ComponentType.Memory) as MemoryComponent | undefined;
  const edgeToLeader = getDirectedSocialEdge(state, targetId, leaderId);

  const isLinkedToLeader = link !== undefined && link.controllerEntityId === leaderId;
  const isResident =
    labor !== undefined ||
    link?.role === 'resident' ||
    (tagsComp?.tags ?? []).some((t) => t === 'role:resident' || t === 'resident');
  const isControlledOrResident = targetId !== leaderId && (isLinkedToLeader || isResident);
  const isHostileOrDead =
    death !== undefined ||
    (fighter !== undefined && fighter.hp <= 0) ||
    isHostile(state as GameState, targetId, leaderId);
  const isLivestock = link?.role === 'livestock';

  const provenanceTags = [
    ...new Set([
      ...(link?.tags ?? []),
      ...(link?.role ? [link.role] : []),
      ...(isResident ? ['resident'] : []),
      ...(tagsComp?.tags ?? [])
    ])
  ];

  const loyalty = edgeToLeader?.axes[RelationshipAxisKey.Loyalty] ?? 20;
  const moodTier =
    memory?.moodTier ?? (memory?.mood !== undefined ? classifyMoodTier(memory.mood) : CanonicalMoodTier.Content);
  const trainedTricks = link?.trainedTricks ?? [];
  const generalPurpose = link?.generalPurpose;
  const isWarTrainedMount =
    generalPurpose === 'combat_riding' ||
    provenanceTags.includes('war_trained') ||
    provenanceTags.includes('special_mount');

  return {
    leaderId,
    targetId,
    isControlledOrResident,
    isHostileOrDead,
    isLivestock,
    isHydratedRulesetActor: false,
    provenanceTags,
    intScore: DEFAULT_CONSOLE_INT_SCORE,
    loyalty,
    moodTier,
    trainedTricks,
    ...(generalPurpose !== undefined ? { generalPurpose } : {}),
    isWarTrainedMount,
    isClassAnimalCompanion: provenanceTags.includes('animal_companion'),
    isDomesticOrFriendlyBeast: true,
    isNonAnimalLowInt: false,
    isWoundedOrImpaired: fighter !== undefined && fighter.hp < fighter.maxHp,
    maxTrickSlots: 30,
    usedTrickSlots: trainedTricks.length,
    bonusTricks: 0,
    ...(link?.pushedUntilTurn !== undefined ? { pushedUntilTurn: link.pushedUntilTurn } : {}),
    currentTurn: state.globalTurn ?? 0
  };
}

function extractCampaignFromArg<T extends object>(
  stateOrCampaign?: Readonly<GameState> | Readonly<T>
): Readonly<T> | undefined {
  if (!stateOrCampaign) return undefined;
  if ('campaign' in stateOrCampaign && 'entities' in stateOrCampaign) {
    return (stateOrCampaign as Readonly<GameState>).campaign as unknown as Readonly<T>;
  }
  return stateOrCampaign as Readonly<T>;
}

/**
 * Merges shipped Console baseline Command Authority domain definitions (`battle`, `work`, `schedule`, `mount`)
 * with optional Campaign JSON `commandDomains`.
 *
 * @param stateOrCampaign Optional GameState or CampaignData containing `commandDomains`.
 * @returns Merged domain definition dictionary.
 */
export function resolveCommandAuthorityDomains(
  stateOrCampaign?: Readonly<GameState> | Readonly<Pick<CampaignData, 'commandDomains'>>
): Readonly<Record<string, CommandAuthorityDomainDefinition>> {
  const campaign = extractCampaignFromArg<Pick<CampaignData, 'commandDomains'>>(stateOrCampaign);
  return resolveMergedVocabulary(DEFAULT_COMMAND_AUTHORITY_DOMAINS, undefined, campaign?.commandDomains);
}

/**
 * Merges shipped Console baseline Gambit conditions and actions with optional Campaign JSON `gambitVocabulary`.
 *
 * @param stateOrCampaign Optional GameState or CampaignData containing `gambitVocabulary`.
 * @returns Merged `GambitVocabularyRegistry`.
 */
export function resolveGambitVocabulary(
  stateOrCampaign?: Readonly<GameState> | Readonly<Pick<CampaignData, 'gambitVocabulary'>>
): GambitVocabularyRegistry {
  const campaign = extractCampaignFromArg<Pick<CampaignData, 'gambitVocabulary'>>(stateOrCampaign);
  return {
    conditions: resolveMergedVocabulary(
      DEFAULT_GAMBIT_VOCABULARY.conditions,
      undefined,
      campaign?.gambitVocabulary?.conditions
    ),
    actions: resolveMergedVocabulary(DEFAULT_GAMBIT_VOCABULARY.actions, undefined, campaign?.gambitVocabulary?.actions)
  };
}

/**
 * Builds an effective `CommandAuthorityMatrixConfig` by merging a base matrix (Console or Cartridge)
 * with campaign-authored `commandDomains` and `commandAuthorityRules`.
 *
 * @param baseMatrix Base Console or Cartridge Command Authority Matrix.
 * @param campaign Optional CampaignData containing `commandDomains` and `commandAuthorityRules`.
 * @returns Merged `CommandAuthorityMatrixConfig`.
 */
export function resolveEffectiveCommandAuthorityMatrix(
  baseMatrix: Readonly<CommandAuthorityMatrixConfig>,
  campaign?: Readonly<Pick<CampaignData, 'commandDomains' | 'commandAuthorityRules'>>
): CommandAuthorityMatrixConfig {
  const customDomains = campaign?.commandDomains;
  const customRules = campaign?.commandAuthorityRules;
  if (!customDomains && (!customRules || customRules.length === 0)) {
    return baseMatrix;
  }

  const defaultTierByDomain: Record<CanonicalCommandAuthorityDomain, CommandGranularityTier> &
    Record<CommandAuthorityDomain, CommandGranularityTier> = {
    ...baseMatrix.defaultTierByDomain
  };
  const domainEmbeddedRules: NonNullable<CampaignData['commandAuthorityRules']> = [];
  if (customDomains) {
    for (const [domainId, def] of Object.entries(customDomains)) {
      defaultTierByDomain[domainId] = def.defaultTier ?? 'none';
      if (def.rules && def.rules.length > 0) {
        domainEmbeddedRules.push(...def.rules);
      }
    }
  }

  const combinedCustomRules = [...(customRules ?? []), ...domainEmbeddedRules];
  const extraRules: CommandAuthorityMatrixRule[] = combinedCustomRules.map((r) => ({
    id: r.id,
    domain: r.domain,
    tier: r.tier,
    ...(r.provenanceTagsAny !== undefined ? { provenanceTagsAny: r.provenanceTagsAny } : {}),
    ...(r.provenanceTagsNone !== undefined ? { provenanceTagsNone: r.provenanceTagsNone } : {}),
    ...(r.minInt !== undefined ? { minInt: r.minInt } : {}),
    ...(r.maxInt !== undefined ? { maxInt: r.maxInt } : {}),
    ...(r.minLoyalty !== undefined ? { minLoyalty: r.minLoyalty } : {}),
    ...(r.maxLoyalty !== undefined ? { maxLoyalty: r.maxLoyalty } : {}),
    ...(r.allowedMoodTiers !== undefined ? { allowedMoodTiers: r.allowedMoodTiers } : {}),
    ...(r.deniedMoodTiers !== undefined ? { deniedMoodTiers: r.deniedMoodTiers } : {}),
    ...(r.requiresTrainedTricks !== undefined ? { requiresTrainedTricks: r.requiresTrainedTricks } : {}),
    ...(r.requiresTrainedTrickIdsAny !== undefined ? { requiresTrainedTrickIdsAny: r.requiresTrainedTrickIdsAny } : {}),
    ...(r.requiresWarTrainedMount !== undefined ? { requiresWarTrainedMount: r.requiresWarTrainedMount } : {}),
    ...(r.unconditionalCompliance !== undefined ? { unconditionalCompliance: r.unconditionalCompliance } : {}),
    ...(r.reasonTemplate !== undefined ? { reasonTemplate: r.reasonTemplate } : {})
  }));

  return {
    ...baseMatrix,
    defaultTierByDomain,
    rules: [...extraRules, ...baseMatrix.rules]
  };
}

function applyDomainGrantedVerbs(
  profile: CommandAuthorityProfile,
  campaign?: Readonly<Pick<CampaignData, 'commandDomains'>>
): CommandAuthorityProfile {
  const customDomains = campaign?.commandDomains;
  if (!customDomains) return profile;
  const extraVerbs = new Set<Verb>(profile.allowedVerbs);
  for (const [domainId, domDef] of Object.entries(customDomains)) {
    if (!domDef.grantedVerbsByMinTier) continue;
    const currentTier = profile.domains[domainId] ?? domDef.defaultTier ?? 'none';
    const currentRank = COMMAND_GRANULARITY_TIER_RANK[currentTier] ?? 0;
    for (const [minTierKey, verbs] of Object.entries(domDef.grantedVerbsByMinTier)) {
      const reqRank = COMMAND_GRANULARITY_TIER_RANK[minTierKey as CommandGranularityTier];
      if (reqRank !== undefined && currentRank >= reqRank) {
        for (const v of verbs) {
          extraVerbs.add(v as Verb);
        }
      }
    }
  }
  if (extraVerbs.size === profile.allowedVerbs.length) return profile;
  return {
    ...profile,
    allowedVerbs: Array.from(extraVerbs)
  };
}

/**
 * Canonical Tier 1 SPOC resolving the full multi-domain {@link CommandAuthorityProfile} (`battle`, `work`, `schedule`, `mount`)
 * that `leaderId` exercises over `targetId`. Delegates to `RulesetContract.resolveCommandAuthorityProfile?` when provided,
 * falling back to the Console matrix evaluator.
 *
 * @param state Current readonly GameState.
 * @param leaderId Controller/leader EntityId (usually the player).
 * @param targetId Target companion/resident/beast EntityId.
 * @returns Resolved `CommandAuthorityProfile`.
 */
export function resolveActorCommandAuthorityProfile(
  state: Readonly<GameState>,
  leaderId: EntityId,
  targetId: EntityId
): CommandAuthorityProfile {
  const ruleset = getActiveRuleset(state);
  if (ruleset.resolveCommandAuthorityProfile) {
    return applyDomainGrantedVerbs(ruleset.resolveCommandAuthorityProfile(state, leaderId, targetId), state.campaign);
  }
  const facts = buildConsoleFallbackAuthorityFacts(state, leaderId, targetId);
  const matrix = resolveEffectiveCommandAuthorityMatrix(DEFAULT_CONSOLE_COMMAND_AUTHORITY_MATRIX, state.campaign);
  return applyDomainGrantedVerbs(evaluateCommandAuthorityMatrix(facts, matrix), state.campaign);
}

/**
 * Canonical Tier 1 SPOC resolving the 5-tier {@link CommandGranularityTier} (`'none' | 'broad_delegation' | 'schedule_and_policy' | 'tactical_directive' | 'direct_control'`)
 * that `leaderId` exercises over `targetId` (`§S.1 #5`, `§S.2 #2`).
 *
 * @param state Current readonly GameState.
 * @param leaderId Controller/leader EntityId.
 * @param targetId Target companion/resident/beast EntityId.
 * @returns Resolved `CommandGranularityTier`.
 */
export function resolveActorCommandAuthority(
  state: Readonly<GameState>,
  leaderId: EntityId,
  targetId: EntityId
): CommandGranularityTier {
  const ruleset = getActiveRuleset(state);
  if (ruleset.resolveCommandAuthority) {
    return ruleset.resolveCommandAuthority(state, leaderId, targetId);
  }
  return resolveActorCommandAuthorityProfile(state, leaderId, targetId).overallTier;
}

/**
 * Checks whether `targetId` is an active companion controlled by `controllerId`.
 * @param state Current GameState.
 * @param controllerId Controller entity ID (usually the player).
 * @param targetId Candidate companion entity ID.
 * @returns True if `targetId` has a `ControllerLinkComponent` pointing to `controllerId` and is alive/non-hostile.
 */
export function isPlayerControlledCompanion(
  state: Readonly<GameState>,
  controllerId: EntityId,
  targetId: EntityId
): boolean {
  if (targetId === controllerId) return false;
  const link = getComponent(state, targetId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (!link || link.controllerEntityId !== controllerId) return false;
  if (link.role === 'livestock') return false;
  if (isHostile(state as GameState, targetId, controllerId)) return false;
  const fighter = getComponent(state, targetId, ComponentType.Fighter);
  if (fighter && fighter.hp <= 0) return false;
  return true;
}

/**
 * Returns all active companions on the current floor controlled by `controllerId`.
 * @param state Current GameState.
 * @param controllerId Controller entity ID.
 * @returns Array of controlled companion EntityIds.
 */
export function getPlayerCompanions(state: Readonly<GameState>, controllerId: EntityId): ReadonlyArray<EntityId> {
  const result: EntityId[] = [];
  for (const entityId of state.entities) {
    if (isPlayerControlledCompanion(state, controllerId, entityId)) {
      result.push(entityId);
    }
  }
  return result;
}

function hasNearbyHostileForCompanion(state: Readonly<GameState>, companionId: EntityId): boolean {
  const pos = getComponent(state, companionId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return false;
  const selfZ = pos.z ?? 0;
  for (const otherId of state.entities) {
    if (otherId === companionId) continue;
    const otherFighter = getComponent(state, otherId, ComponentType.Fighter) as FighterComponent | undefined;
    const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
    if (!otherFighter || otherFighter.hp <= 0 || !otherPos) continue;
    if ((otherPos.z ?? 0) !== selfZ) continue;
    if (!isHostile(state as GameState, companionId, otherId)) continue;
    const dist = Math.max(Math.abs(otherPos.x - pos.x), Math.abs(otherPos.y - pos.y));
    if (dist <= NEARBY_HOSTILE_DISENGAGE_CHECK_RADIUS) {
      return true;
    }
  }
  return false;
}

function isTargetUnnaturalCreature(state: Readonly<GameState>, targetEnemyId: EntityId): boolean {
  const ruleset = getActiveRuleset(state);
  const semanticTags = ruleset.projectActorSemanticTags ? ruleset.projectActorSemanticTags(state, targetEnemyId) : [];
  const tagsComp = getComponent(state, targetEnemyId, ComponentType.Tags) as TagsComponent | undefined;
  const templateComp = getComponent(state, targetEnemyId, ComponentType.Template) as TemplateComponent | undefined;
  const templateTags = templateComp ? (state.campaign.entities[templateComp.templateId]?.tags ?? []) : [];
  const allTags = [...semanticTags, ...(tagsComp?.tags ?? []), ...templateTags];
  return allTags.some((tag) => UNNATURAL_CREATURE_TYPE_TAGS.has(tag));
}

/**
 * Updates a companion's tactical AI stance (`aggressive`, `defensive`, `passive`, `hold`)
 * after verifying the controller's live {@link CommandAuthorityProfile} (`battle` domain + Handle Animal tricks,
 * including the SRD `down` trick requirement to break off from active combat).
 *
 * @param state Current GameState.
 * @param companionId Controlled companion EntityId.
 * @param stance Target tactical stance.
 * @returns Updated GameState.
 */
export function setCompanionStance(state: GameState, companionId: EntityId, stance: CompanionStance): GameState {
  const link = getComponent(state, companionId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (!link) return state;

  const companionName = resolveCompanionOrTargetName(state, companionId);
  const authority = resolveActorCommandAuthorityProfile(state, link.controllerEntityId, companionId);

  if (authority.domains.battle === 'none') {
    return reportCompanionBlocked(
      state,
      link.controllerEntityId,
      'Order Refused',
      `${companionName} refuses your order (${authority.reason})`
    );
  }

  // SRD Down (DC 15) trick check: an INT 1-2 animal in combat without 'down' refuses to back down to passive!
  if (
    stance === 'passive' &&
    authority.requiresTricks &&
    !authority.canBreakOffCombatWithDown &&
    ((link.stance ?? 'defensive') === 'aggressive' ||
      link.commandTargetId !== undefined ||
      hasNearbyHostileForCompanion(state, companionId))
  ) {
    return reportCompanionBlocked(
      state,
      link.controllerEntityId,
      'Needs Down Trick',
      `${companionName} does not know the 'Down' trick and refuses to break off from combat unless Pushed (Handle Animal DC 25)!`
    );
  }

  if (!authority.allowedStances.includes(stance)) {
    const hint = authority.requiresTricks
      ? 'Train the matching Handle Animal trick or Push the animal (DC 25).'
      : `Requires higher Battle command authority (current: ${COMMAND_GRANULARITY_TIER_LABELS[authority.domains.battle]}).`;
    return reportCompanionBlocked(
      state,
      link.controllerEntityId,
      'Stance Locked',
      `${companionName} cannot assume ${STANCE_LABELS[stance]} stance. ${hint}`
    );
  }

  let nextState = updateControllerLink(state, companionId, {
    stance,
    ...(stance === 'passive' ? { commandTargetId: null } : {})
  });
  nextState = addMessage(
    nextState,
    `${companionName} switches to ${STANCE_LABELS[stance]} stance.`,
    MessageLogCategory.System
  );
  return nextState;
}

/**
 * Assigns a focus-fire target (`commandTargetId`) to one specific companion or all active companions
 * controlled by `controllerId`, enforcing live `canFocusTarget` authority and the SRD 2-slot `attack_unnatural`
 * trick rule when targeting undead, aberrations, constructs, oozes, outsiders, or elementals.
 *
 * @param state Current GameState.
 * @param controllerId Controller entity ID (player).
 * @param targetEnemyId Hostile EntityId to focus-fire.
 * @param specificCompanionId Optional specific companion EntityId; when omitted, orders all eligible companions.
 * @returns Updated GameState and success boolean.
 */
export function assignCompanionCommandTarget(
  state: GameState,
  controllerId: EntityId,
  targetEnemyId: EntityId,
  specificCompanionId?: EntityId
): { readonly state: GameState; readonly success: boolean } {
  if (!state.entities.includes(targetEnemyId) || !isHostile(state, controllerId, targetEnemyId)) {
    return {
      state: reportCompanionBlocked(
        state,
        controllerId,
        'No Hostile',
        'There is no hostile target there for your companions.'
      ),
      success: false
    };
  }

  const candidateIds =
    specificCompanionId !== undefined
      ? isPlayerControlledCompanion(state, controllerId, specificCompanionId)
        ? [specificCompanionId]
        : []
      : getPlayerCompanions(state, controllerId);

  if (candidateIds.length === 0) {
    return {
      state: reportCompanionBlocked(state, controllerId, 'No Companions', 'You have no active companions to command.'),
      success: false
    };
  }

  let nextState = state;
  const targetName = resolveCompanionOrTargetName(nextState, targetEnemyId);
  const targetIsUnnatural = isTargetUnnaturalCreature(nextState, targetEnemyId);
  const acceptedNames: string[] = [];

  for (const companionId of candidateIds) {
    const link = getComponent(nextState, companionId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (!link) continue;

    const compName = resolveCompanionOrTargetName(nextState, companionId);
    const authority = resolveActorCommandAuthorityProfile(nextState, controllerId, companionId);

    if (!authority.canFocusTarget) {
      if (specificCompanionId !== undefined) {
        const reason = authority.requiresTricks
          ? `${compName} does not know the 'Attack' or 'Seek' trick required to focus a designated target (Train trick or Push Animal DC 25).`
          : `${compName} requires Tactical Directive authority (or trained Attack trick) to focus specific targets.`;
        nextState = reportCompanionBlocked(nextState, controllerId, 'Order Refused', reason);
      }
      continue;
    }

    if (targetIsUnnatural && authority.requiresTricks && !authority.canAttackUnnaturalCreatures) {
      nextState = reportCompanionBlocked(
        nextState,
        controllerId,
        'Beast Recoils',
        `${compName} recoils from the unnatural creature (${targetName})! Requires 'Attack All Creatures' (2 trick slots) or Push Animal (Handle Animal DC 25).`
      );
      continue;
    }

    const currentStance = link.stance ?? 'defensive';
    const resolvedStance: CompanionStance = currentStance === 'passive' ? 'defensive' : currentStance;

    nextState = updateControllerLink(nextState, companionId, {
      stance: resolvedStance,
      commandTargetId: targetEnemyId
    });
    acceptedNames.push(compName);
  }

  if (acceptedNames.length === 0) {
    return { state: nextState, success: false };
  }

  const orderIssuerText = specificCompanionId !== undefined ? acceptedNames[0]! : acceptedNames.join(', ');
  nextState = addMessage(
    nextState,
    `You order ${orderIssuerText} to focus attacks on ${targetName}!`,
    MessageLogCategory.System
  );

  return { state: nextState, success: true };
}

/**
 * Replaces a companion's ordered Custom-GX / FFXII Gambit rule list (`ControllerLinkComponent.gambits`),
 * enforcing `canEditGambits` (`battle` authority >= `'tactical_directive'`) and `MAX_COMPANION_GAMBIT_SLOTS`.
 *
 * @param state Current GameState.
 * @param leaderId Controller EntityId.
 * @param companionId Target companion EntityId.
 * @param gambits Ordered array of Gambit rules (clamped to `MAX_COMPANION_GAMBIT_SLOTS`).
 * @returns Updated GameState and success flag.
 */
export function setCompanionGambits(
  state: GameState,
  leaderId: EntityId,
  companionId: EntityId,
  gambits: ReadonlyArray<CompanionGambitRule>
): { readonly state: GameState; readonly success: boolean } {
  const authority = resolveActorCommandAuthorityProfile(state, leaderId, companionId);
  const compName = resolveCompanionOrTargetName(state, companionId);
  if (!authority.canEditGambits) {
    return {
      state: reportCompanionBlocked(
        state,
        leaderId,
        'Gambits Locked',
        `${compName} cannot execute Custom-GX Tactical Gambits (requires Tactical Directive battle authority, current: ${COMMAND_GRANULARITY_TIER_LABELS[authority.domains.battle]}).`
      ),
      success: false
    };
  }

  const vocab = resolveGambitVocabulary(state.campaign);
  for (const rule of gambits) {
    if (!vocab.conditions[rule.when]) {
      return {
        state: reportCompanionBlocked(state, leaderId, 'Invalid Gambit', `Unknown Gambit condition "${rule.when}".`),
        success: false
      };
    }
    if (!vocab.actions[rule.then]) {
      return {
        state: reportCompanionBlocked(state, leaderId, 'Invalid Gambit', `Unknown Gambit action "${rule.then}".`),
        success: false
      };
    }
  }

  const clamped = gambits.slice(0, MAX_COMPANION_GAMBIT_SLOTS);
  let nextState = updateControllerLink(state, companionId, { gambits: clamped });
  nextState = addMessage(
    nextState,
    `Updated ${compName}'s Tactical Gambits (${clamped.filter((g) => g.enabled).length} active rule(s)).`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true };
}

/**
 * Appends or updates a single Gambit rule slot on `companionId`.
 *
 * @param state Current GameState.
 * @param leaderId Controller EntityId.
 * @param companionId Target companion EntityId.
 * @param rule Gambit rule to insert or update by `id`.
 * @returns Updated GameState and success flag.
 */
export function upsertCompanionGambitRule(
  state: GameState,
  leaderId: EntityId,
  companionId: EntityId,
  rule: CompanionGambitRule
): { readonly state: GameState; readonly success: boolean } {
  const link = getComponent(state, companionId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (!link) return { state, success: false };
  const existing = link.gambits ?? [];
  const idx = existing.findIndex((g) => g.id === rule.id);
  const nextList =
    idx >= 0
      ? existing.map((g, i) => (i === idx ? rule : g))
      : [...existing, rule].slice(0, MAX_COMPANION_GAMBIT_SLOTS);
  return setCompanionGambits(state, leaderId, companionId, nextList);
}

/**
 * Removes a Gambit rule slot by `ruleId` from `companionId`.
 */
export function removeCompanionGambitRule(
  state: GameState,
  leaderId: EntityId,
  companionId: EntityId,
  ruleId: string
): { readonly state: GameState; readonly success: boolean } {
  const link = getComponent(state, companionId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (!link) return { state, success: false };
  const nextList = (link.gambits ?? []).filter((g) => g.id !== ruleId);
  return setCompanionGambits(state, leaderId, companionId, nextList);
}

/**
 * Dynamically constructs the built-in tactical command dialogue tree (`__companion_orders__`)
 * reflecting the companion's current stance, focus-target assignment, live `CommandAuthorityProfile`,
 * trained tricks, and active Gambit summary.
 *
 * @param state Current GameState.
 * @param companionId Controlled companion EntityId.
 * @returns Synthesized DialogueTree compatible with Dialogue UI and consequences.
 */
export function buildCompanionOrdersDialogueTree(state: GameState, companionId: EntityId): DialogueTree {
  const link = getComponent(state, companionId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const companionName = resolveCompanionOrTargetName(state, companionId);
  const currentStance: CompanionStance = link?.stance ?? 'defensive';
  const leaderId = link?.controllerEntityId ?? companionId;
  const authority = resolveActorCommandAuthorityProfile(state, leaderId, companionId);

  const targetSummary =
    link?.commandTargetId !== undefined
      ? ` Focus Target: ${resolveCompanionOrTargetName(state, link.commandTargetId)}.`
      : '';
  const tierSummary = `Authority: ${COMMAND_GRANULARITY_TIER_LABELS[authority.domains.battle]} (${authority.provenanceLabel}).`;
  const tricksSummary = authority.requiresTricks
    ? ` Tricks (${authority.usedTrickSlots}/${authority.maxTrickSlots}): ${authority.trainedTricks.length > 0 ? authority.trainedTricks.join(', ') : 'None'}${authority.isPushedActive ? ' [PUSHED]' : ''}.`
    : '';
  const activeGambits = (link?.gambits ?? []).filter((g) => g.enabled);
  const gambitSummary =
    authority.canEditGambits && activeGambits.length > 0
      ? ` Active Gambits (${activeGambits.length}): ${activeGambits.map((g) => `${GAMBIT_CONDITION_LABELS[g.when]} -> ${GAMBIT_ACTION_LABELS[g.then]}`).join('; ')}.`
      : '';

  const options: DialogueOption[] = [];

  if (authority.allowedStances.includes('aggressive')) {
    options.push({
      id: 'opt_aggressive',
      text: 'Attack Proactively (Aggressive — hunt nearby enemies)',
      consequences: [{ type: 'set_companion_stance', stance: 'aggressive', targetId: String(companionId) }]
    });
  }
  if (authority.allowedStances.includes('defensive')) {
    options.push({
      id: 'opt_defensive',
      text: 'Defend Me (Defensive — protect me and guard nearby)',
      consequences: [{ type: 'set_companion_stance', stance: 'defensive', targetId: String(companionId) }]
    });
  }
  if (authority.allowedStances.includes('passive')) {
    options.push({
      id: 'opt_passive',
      text: 'Follow Only (Passive — do not initiate combat)',
      consequences: [{ type: 'set_companion_stance', stance: 'passive', targetId: String(companionId) }]
    });
  }
  if (authority.allowedStances.includes('hold')) {
    options.push({
      id: 'opt_hold',
      text: 'Hold Position (Stand ground here and strike adjacent foes)',
      consequences: [{ type: 'set_companion_stance', stance: 'hold', targetId: String(companionId) }]
    });
  }
  if (authority.canFocusTarget) {
    options.push({
      id: 'opt_focus_target',
      text: 'Focus Target... (Designate a specific enemy to attack)',
      consequences: [{ type: 'order_companion_target', targetId: String(companionId) }]
    });
  }

  options.push({
    id: 'opt_open_homestead_board',
    text: '[Open Homestead & Companion Tactics Board]',
    nonVerbal: true,
    consequences: [{ type: 'open_ui_modal', modalMode: 'homestead' }]
  });

  options.push({
    id: 'opt_dismiss',
    text: 'Carry on. (Close)'
  });

  return {
    id: COMPANION_ORDERS_DIALOGUE_ID,
    startNodeId: 'root',
    nodes: {
      root: {
        id: 'root',
        text: `${companionName} awaits your orders. Current stance: ${STANCE_LABELS[currentStance]}.${targetSummary} ${tierSummary}${tricksSummary}${gambitSummary}`,
        options
      }
    }
  };
}

/**
 * Returns valid Console companion command verbs for the context menu on a given target,
 * dynamically filtered by the companion's live {@link CommandAuthorityProfile}.
 *
 * @param state Current GameState.
 * @param sourceEntityId Controller EntityId (player).
 * @param target Context menu target.
 * @returns Array of valid companion command verbs.
 */
export function getValidCompanionVerbsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget
): ReadonlyArray<Verb> {
  if (target.type !== 'entity') {
    return [];
  }

  if (isPlayerControlledCompanion(state, sourceEntityId, target.entityId)) {
    const authority = resolveActorCommandAuthorityProfile(state, sourceEntityId, target.entityId);
    return authority.allowedVerbs;
  }

  if (isHostile(state, sourceEntityId, target.entityId)) {
    const companions = getPlayerCompanions(state, sourceEntityId);
    const anyCanFocus = companions.some(
      (compId) => resolveActorCommandAuthorityProfile(state, sourceEntityId, compId).canFocusTarget
    );
    if (anyCanFocus) {
      return ['order_target'];
    }
  }

  return [];
}

/**
 * Opens targeting mode specifically to select a focus target for a companion.
 * @param state Current GameState.
 * @param controllerId Controller EntityId.
 * @param companionId Optional specific companion EntityId.
 * @returns Updated GameState in aiming/targeting mode.
 */
export function beginCompanionTargetSelection(
  state: GameState,
  controllerId: EntityId,
  companionId?: EntityId
): GameState {
  const pos = getComponent(state, controllerId, ComponentType.Position);
  if (!pos) return state;

  if (companionId !== undefined) {
    const authority = resolveActorCommandAuthorityProfile(state, controllerId, companionId);
    if (!authority.canFocusTarget) {
      const compName = resolveCompanionOrTargetName(state, companionId);
      return addMessage(
        state,
        `${compName} cannot accept Focus Target orders (${authority.requiresTricks ? "requires 'Attack' or 'Seek' trick or Push Animal DC 25" : 'requires Tactical Directive battle authority'}).`,
        MessageLogCategory.System
      );
    }
  }

  const companionLabel =
    companionId !== undefined ? resolveCompanionOrTargetName(state, companionId) : 'your companions';

  return addMessage(
    {
      ...state,
      targetingMode: {
        active: true,
        x: pos.x,
        y: pos.y,
        context: {
          verb: 'order_target',
          ...(companionId !== undefined ? { companionEntityId: companionId } : {})
        }
      }
    },
    `Select a hostile enemy for ${companionLabel} to focus on (click or press Space/Enter).`,
    MessageLogCategory.System
  );
}

/**
 * Resolves quick stance & focus-target verbs (`order_attack`, `order_defend`, `order_follow`,
 * `order_hold`, `order_target`). The `'command'` dialogue verb is handled by `apply.system.ts`.
 * @param state Current GameState.
 * @param intent ApplyIntent carrying a companion verb.
 * @returns Outcome object if the verb is a companion command verb, or `null` otherwise.
 */
export function processCompanionVerbIntent(
  state: GameState,
  intent: ApplyIntent
): { state: GameState; success: boolean; events?: readonly GameEvent[] } | null {
  if (!COMPANION_VERBS.has(intent.verb) || intent.verb === 'command') {
    return null;
  }

  if (intent.target.type !== 'entity') {
    return {
      state: reportCompanionBlocked(state, intent.entityId, 'Invalid Target', 'Select a companion or enemy target.'),
      success: false
    };
  }

  const targetId = intent.target.entityId;
  const resolvedEvent: ApplyResolvedEvent = {
    type: GameEventType.ApplyResolved,
    entityId: intent.entityId,
    verb: intent.verb,
    target: intent.target,
    toolEntityId: intent.toolEntityId
  };

  if (intent.verb === 'order_target') {
    if (isPlayerControlledCompanion(state, intent.entityId, targetId)) {
      return {
        state: beginCompanionTargetSelection(state, intent.entityId, targetId),
        success: false
      };
    }
    if (isHostile(state, intent.entityId, targetId)) {
      const assigned = assignCompanionCommandTarget(state, intent.entityId, targetId);
      return {
        state: assigned.state,
        success: false,
        ...(assigned.success ? { events: [resolvedEvent] } : {})
      };
    }
    return {
      state: reportCompanionBlocked(
        state,
        intent.entityId,
        'Invalid Target',
        'Cannot order companions to attack that target.'
      ),
      success: false
    };
  }

  if (!isPlayerControlledCompanion(state, intent.entityId, targetId)) {
    return {
      state: reportCompanionBlocked(
        state,
        intent.entityId,
        'Not Companion',
        'You can only issue stance orders to your companions.'
      ),
      success: false
    };
  }

  const stanceByVerb: Readonly<
    Record<'order_attack' | 'order_defend' | 'order_follow' | 'order_hold', CompanionStance>
  > = {
    order_attack: 'aggressive',
    order_defend: 'defensive',
    order_follow: 'passive',
    order_hold: 'hold'
  };

  const stance = stanceByVerb[intent.verb as keyof typeof stanceByVerb];
  if (!stance) return null;

  const nextState = setCompanionStance(state, targetId, stance);
  return {
    state: nextState,
    success: false,
    events: [resolvedEvent]
  };
}
