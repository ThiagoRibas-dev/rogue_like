import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import {
  DEED_TAG,
  DEFAULT_ATTITUDE_FRIENDLY_MAX_OPINION,
  DEFAULT_ATTITUDE_HOSTILE_MAX_OPINION,
  DEFAULT_ATTITUDE_INDIFFERENT_MAX_OPINION,
  DEFAULT_ATTITUDE_UNFRIENDLY_MAX_OPINION,
  DEFAULT_DIPLOMACY_OPINION_STEP_BONUS,
  DND35E_SENTIENT_CONSENT_MIN_INT,
  GRUDGE_FORGIVENESS_OPINION_THRESHOLD,
  GRUDGE_OPINION_PENALTY,
  OPINION_MOD_DIPLOMACY_DECAY_PER_DAY,
  OPINION_MOD_DIPLOMACY_DURATION_TURNS,
  OPINION_MOD_DIPLOMACY_ID,
  OPINION_MOD_DIPLOMACY_LABEL,
  OPINION_MOD_DIPLOMACY_MAX_STACKS,
  SOCIAL_OPINION_MAX,
  SOCIAL_OPINION_MIN,
  STAT_TARGET_GRUDGE_FORGIVENESS_THRESHOLD,
  STAT_TARGET_GRUDGE_OPINION_PENALTY,
  TAG_DEATH_BANISH_NATIVE_PLANE,
  TAG_DEATH_PHYLACTERY,
  TAG_DEATH_SOUL_DESTROYED,
  TAG_PREFIX_AFTERLIFE_PLANE,
  TAG_PREFIX_ATTITUDE_FLOOR
} from '../../../constants/social.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import {
  evaluateBaselineBondExclusivityBreaches,
  evaluateBaselineInterpersonalEligibility,
  isBeastOrNonVerbalCreature
} from '../../../systems/social/exclusivity.ts';
import { reconcileGrudgeIfForgiven } from '../../../systems/social/opinion_calculator.ts';
import { addOpinionModifier, getDiscoveredSocialInsight } from '../../../systems/social/social_graph.system.ts';
import { evaluateDeityRelationPolarity } from '../../../systems/social/tag_affinity.ts';
import { classifyDeityFavorTier, resolveDeityDefinition } from '../../../systems/religion.system.ts';
import type { ExclusivityDimension, InterpersonalEligibilityCategory } from '../../../types/campaign/social.ts';
import {
  type AttitudeTier,
  ComponentType,
  type InvariantTrackComponent,
  type ReligionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type {
  ActorDeathDispositionResult,
  AttitudeProjectionResult,
  BondExclusivityBreach,
  DeedEvaluationPayload,
  GrudgePolicyResult,
  InterpersonalEligibilityResult,
  RulesetInvariantDeedBreach,
  RulesetReligionDeedOutcome,
  SocialInsightAccessResult
} from '../../../types/ruleset.types.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35Alignment, DnD35ConditionId } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import {
  KNOWLEDGE_PUBLIC_BONDS_DC,
  SENSE_MOTIVE_HUNCH_MOTIVES_DC,
  SENSE_MOTIVE_QUADRANT_IMPRESSION_DC,
  SOCIAL_BONDS_KNOWLEDGE_SKILLS
} from './skill_constants.ts';
import { evaluateActorSkillCheck } from './skill_verb_helpers.ts';

const ATTITUDE_RANK: Readonly<Record<AttitudeTier, number>> = {
  hostile: 0,
  unfriendly: 1,
  indifferent: 2,
  neutral: 2,
  friendly: 3,
  helpful: 4
};

const VALID_FLOOR_TIERS: Readonly<Record<string, AttitudeTier>> = {
  hostile: 'hostile',
  unfriendly: 'unfriendly',
  indifferent: 'indifferent',
  friendly: 'friendly',
  helpful: 'helpful'
};

/** Canonical D&D 3.5e Great Wheel Outer Plane destinations keyed by 9-point alignment. */
const ALIGNMENT_AFTERLIFE_PLANES: Readonly<Record<DnD35Alignment, string>> = {
  LG: 'outer_plane:mount_celestia',
  NG: 'outer_plane:elysium',
  CG: 'outer_plane:arborea',
  LN: 'outer_plane:mechanus',
  N: 'outer_plane:outlands',
  CN: 'outer_plane:limbo',
  LE: 'outer_plane:nine_hells',
  NE: 'outer_plane:hades',
  CE: 'outer_plane:abyss'
};

const DEFAULT_MORTAL_AFTERLIFE_PLANE = 'outer_plane:fugue_plane';
const DEFAULT_OUTSIDER_NATIVE_PLANE = 'outer_plane:native';
const PHYLACTERY_REFORMING_DESTINATION = 'phylactery:reforming';

function projectBaseOpinionLadder(opinionScore: number): AttitudeTier {
  if (opinionScore <= DEFAULT_ATTITUDE_HOSTILE_MAX_OPINION) return 'hostile';
  if (opinionScore <= DEFAULT_ATTITUDE_UNFRIENDLY_MAX_OPINION) return 'unfriendly';
  if (opinionScore <= DEFAULT_ATTITUDE_INDIFFERENT_MAX_OPINION) return 'indifferent';
  if (opinionScore <= DEFAULT_ATTITUDE_FRIENDLY_MAX_OPINION) return 'friendly';
  return 'helpful';
}

function extractAttitudeFloorFromTags(tags: ReadonlyArray<string> | undefined): AttitudeTier | undefined {
  if (!tags || tags.length === 0) return undefined;
  let best: AttitudeTier | undefined;
  for (const tag of tags) {
    if (!tag.startsWith(TAG_PREFIX_ATTITUDE_FLOOR)) continue;
    const candidate = VALID_FLOOR_TIERS[tag.slice(TAG_PREFIX_ATTITUDE_FLOOR.length)];
    if (!candidate) continue;
    if (best === undefined || ATTITUDE_RANK[candidate] > ATTITUDE_RANK[best]) {
      best = candidate;
    }
  }
  return best;
}

/**
 * Projects a D&D 3.5e 5-step Attitude tier from a numeric directed opinion score and evaluates
 * non-destructive magical/status attitude floors (`attitudeFloor` on declarative condition JSONs
 * or `attitude_floor:<tier>` granted tags on active status effects).
 *
 * @param state Current readonly GameState.
 * @param observerId Actor whose attitude is being projected.
 * @param targetId Subject actor being evaluated.
 * @param opinionScore Clamped directed opinion score (`-100..+100`).
 * @returns Effective Attitude, unlifted base Attitude, and optional active magic floor metadata.
 */
export function projectDnD35eAttitudeFromOpinion(
  state: Readonly<GameState>,
  observerId: EntityId,
  targetId: EntityId,
  opinionScore: number
): AttitudeProjectionResult {
  const baseAttitude = projectBaseOpinionLadder(opinionScore);
  const sysContent = getDnD35SystemContent(state.campaign);
  const conditionCatalog = sysContent?.conditionEffects;

  let bestFloor: AttitudeTier | undefined;
  let bestFloorLabel: string | undefined;

  const considerFloor = (floor: AttitudeTier | undefined, label: string): void => {
    if (!floor) return;
    if (bestFloor === undefined || ATTITUDE_RANK[floor] > ATTITUDE_RANK[bestFloor]) {
      bestFloor = floor;
      bestFloorLabel = label;
    }
  };

  const statusComp = getComponent(state, observerId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const suspendedLinkedConditions = new Set<string>();
  const activeUnsuspendedLinkedConditions = new Set<string>();
  if (statusComp) {
    const suspendedSets = collectSuspendedStatusSets(statusComp.activeEffects);
    for (const effect of statusComp.activeEffects) {
      const sDef = state.campaign.status[effect.baseStatusId ?? effect.effectId];
      if (isStatusEffectSuspended(effect, sDef, suspendedSets)) {
        if (effect.linkedConditionId) {
          suspendedLinkedConditions.add(effect.linkedConditionId);
        }
        continue;
      }
      if (effect.linkedConditionId) {
        activeUnsuspendedLinkedConditions.add(effect.linkedConditionId);
      }
      const lookupId = effect.linkedConditionId ?? effect.effectId;
      const condDef = conditionCatalog?.[lookupId];
      const sourceOnly = condDef?.attitudeAppliesToSourceOnly === true;
      if (sourceOnly && effect.sourceEntityId !== targetId) {
        continue;
      }

      const label = effect.displayName ?? condDef?.name ?? effect.effectId;
      if (condDef?.attitudeFloor) {
        considerFloor(condDef.attitudeFloor, label);
      }
      if (condDef?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.MindControlled && r.value === true)) {
        considerFloor('helpful', label);
      }
      considerFloor(extractAttitudeFloorFromTags(condDef?.grantedTags), label);
      considerFloor(extractAttitudeFloorFromTags(effect.grantedTags), label);
    }
  }

  // Also check bare conditions stored in DnD35EntityData.conditions (only universal non-source-only floors).
  if (conditionCatalog) {
    const dndData = getDnD35EntityData(state as GameState, observerId);
    for (const condId of dndData.conditions) {
      if (suspendedLinkedConditions.has(condId) && !activeUnsuspendedLinkedConditions.has(condId)) continue;
      const condDef = conditionCatalog[condId];
      if (!condDef || condDef.attitudeAppliesToSourceOnly === true) continue;
      if (condDef.attitudeFloor) {
        considerFloor(condDef.attitudeFloor, condDef.name);
      }
      considerFloor(extractAttitudeFloorFromTags(condDef.grantedTags), condDef.name);
    }
  }

  if (bestFloor !== undefined && ATTITUDE_RANK[bestFloor] > ATTITUDE_RANK[baseAttitude]) {
    return {
      effectiveAttitude: bestFloor,
      baseAttitude,
      magicFloorApplied: bestFloor,
      ...(bestFloorLabel !== undefined ? { magicFloorLabel: bestFloorLabel } : {})
    };
  }

  return {
    effectiveAttitude: baseAttitude,
    baseAttitude
  };
}

/**
 * Evaluates Cartridge-specific social insight access for `observerId` inspecting `subjectId`:
 * - Persisted discoveries (`SocialGraphComponent.discoveredInsights`) always remain unlocked.
 * - Passive Take-10 `sense_motive` unlocks quadrant impression at DC 15 and PHB "Hunch" key motives at DC 20.
 * - Passive Take-10 trained `knowledge_local` / `knowledge_nobility` / `knowledge_history` unlocks
 *   public third-party bonds at DC 15 (never revealing `'secret'` bonds).
 *
 * @param state Current readonly GameState.
 * @param observerId Inspecting actor EntityId (typically the player).
 * @param subjectId Inspected subject EntityId.
 * @returns Structured `SocialInsightAccessResult`.
 */
export function evaluateDnD35eSocialInsightAccess(
  state: Readonly<GameState>,
  observerId: EntityId,
  subjectId: EntityId
): SocialInsightAccessResult {
  const persisted = getDiscoveredSocialInsight(state, observerId, subjectId);

  const { check: senseCheck } = evaluateActorSkillCheck(
    state as GameState,
    observerId,
    'sense_motive',
    SENSE_MOTIVE_QUADRANT_IMPRESSION_DC,
    'take10'
  );

  const canSeeQuadrantImpression =
    persisted?.knownImpression === true ||
    (senseCheck.allowed && senseCheck.totalRoll >= SENSE_MOTIVE_QUADRANT_IMPRESSION_DC);
  const canSeeKeyMotives =
    persisted?.knownMotives === true || (senseCheck.allowed && senseCheck.totalRoll >= SENSE_MOTIVE_HUNCH_MOTIVES_DC);

  let canSeePublicThirdPartyBonds = false;
  for (const skillId of SOCIAL_BONDS_KNOWLEDGE_SKILLS) {
    const { check: knowledgeCheck } = evaluateActorSkillCheck(
      state as GameState,
      observerId,
      skillId,
      KNOWLEDGE_PUBLIC_BONDS_DC,
      'take10'
    );
    if (knowledgeCheck.allowed && knowledgeCheck.totalRoll >= KNOWLEDGE_PUBLIC_BONDS_DC) {
      canSeePublicThirdPartyBonds = true;
      break;
    }
  }

  return {
    canSeeDisposition: true,
    canSeeQuadrantImpression,
    canSeeKeyMotives,
    canSeePublicThirdPartyBonds,
    discoveredThirdPartyTargetIds: persisted?.discoveredThirdPartyTargetIds ?? []
  };
}

/**
 * Resolves a dying actor's metaphysical death disposition, afterlife destination, corpse-spawning,
 * and standard resurrection eligibility under D&D 3.5e rules using purely declarative tags,
 * `ReligionComponent.deityId`, and `DnD35EntityData` (`creatureType`, `subtypes`, `alignment`).
 *
 * @param state Current readonly GameState.
 * @param victimId Dying actor EntityId.
 * @returns Structured `ActorDeathDispositionResult`.
 */
export function resolveDnD35eActorDeathDisposition(
  state: Readonly<GameState>,
  victimId: EntityId
): ActorDeathDispositionResult {
  const tagsComp = getComponent(state, victimId, ComponentType.Tags) as TagsComponent | undefined;
  const tags = tagsComp?.tags ?? [];
  const name = resolveEntityDisplayName(state, victimId, 'The creature');

  if (tags.includes('summoned') || tags.includes(TAG_DEATH_BANISH_NATIVE_PLANE)) {
    return {
      disposition: 'banished_native_plane',
      resurrectable: false,
      spawnsCorpse: false,
      shouldArchive: false,
      deathMessage: `${name} dissolves and is banished back to its native plane.`
    };
  }

  if (tags.includes(TAG_DEATH_SOUL_DESTROYED)) {
    return {
      disposition: 'soul_destroyed',
      resurrectable: false,
      spawnsCorpse: false,
      shouldArchive: true,
      deathMessage: `${name}'s soul is annihilated beyond mortal reach.`
    };
  }

  if (tags.includes(TAG_DEATH_PHYLACTERY)) {
    return {
      disposition: 'phylactery_reforming',
      afterlifeDestinationId: PHYLACTERY_REFORMING_DESTINATION,
      resurrectable: false,
      spawnsCorpse: true,
      shouldArchive: true,
      deathMessage: `${name}'s essence flees toward a hidden phylactery!`
    };
  }

  const explicitPlaneTag = tags.find((t) => t.startsWith(TAG_PREFIX_AFTERLIFE_PLANE));
  const explicitPlane =
    explicitPlaneTag !== undefined ? explicitPlaneTag.slice(TAG_PREFIX_AFTERLIFE_PLANE.length) : undefined;
  const explicitlyResurrectable = tags.includes('resurrectable');

  const dndData = getDnD35EntityData(state as GameState, victimId);
  const creatureType = dndData.creatureType;
  const subtypes = dndData.subtypes ?? [];

  if ((creatureType === 'construct' || creatureType === 'undead') && !explicitlyResurrectable) {
    return {
      disposition: 'mortal_death',
      resurrectable: false,
      spawnsCorpse: true
    };
  }

  if (creatureType === 'outsider' && !subtypes.includes('native') && !explicitlyResurrectable) {
    return {
      disposition: 'afterlife',
      afterlifeDestinationId: explicitPlane ?? DEFAULT_OUTSIDER_NATIVE_PLANE,
      resurrectable: false,
      spawnsCorpse: true
    };
  }

  const religion = getComponent(state, victimId, ComponentType.Religion) as ReligionComponent | undefined;
  const alignmentPlane =
    dndData.alignment !== undefined
      ? (ALIGNMENT_AFTERLIFE_PLANES[dndData.alignment] ?? DEFAULT_MORTAL_AFTERLIFE_PLANE)
      : DEFAULT_MORTAL_AFTERLIFE_PLANE;
  const afterlifeDestinationId =
    explicitPlane ?? (religion?.deityOrPatronId ? `deity:${religion.deityOrPatronId}` : alignmentPlane);

  return {
    disposition: 'afterlife',
    afterlifeDestinationId,
    resurrectable: true,
    spawnsCorpse: true
  };
}

/** Transient/lethal D&D 3.5e conditions cleared when an archived deceased actor is restored to life. */
const RESURRECTION_CLEARED_DND35_CONDITIONS: ReadonlySet<DnD35ConditionId> = new Set<DnD35ConditionId>([
  'asleep',
  'calmed',
  'charmed',
  'confused',
  'dazed',
  'dominated',
  'fascinated',
  'grappled',
  'helpless',
  'nauseated',
  'panicked',
  'paralyzed',
  'pinned',
  'prone',
  'staggered',
  'stunned',
  'unconscious'
]);

/**
 * Resolves D&D 3.5e Cartridge grudge policy overrides for `observerId -> targetId` by evaluating
 * declarative `StatModifier`s targeting `'grudge_opinion_penalty'` and `'grudge_forgiveness_threshold'`
 * on top of the campaign's `rules.social` defaults (zero hardcoded content-ID branching per Rule #21).
 *
 * @param state Current readonly GameState.
 * @param observerId Observer actor EntityId.
 * @param _targetId Target actor EntityId.
 * @returns Optional `GrudgePolicyResult` overrides.
 */
export function resolveDnD35eGrudgePolicy(
  state: Readonly<GameState>,
  observerId: EntityId,
  _targetId: EntityId
): GrudgePolicyResult {
  const dndData = getDnD35EntityData(state as GameState, observerId);
  const modifiers = dndData.statModifiers;
  if (!modifiers || modifiers.length === 0) {
    return {};
  }

  const penaltyMods = modifiers.filter((m) => m.targetStat === STAT_TARGET_GRUDGE_OPINION_PENALTY);
  const forgivenessMods = modifiers.filter((m) => m.targetStat === STAT_TARGET_GRUDGE_FORGIVENESS_THRESHOLD);
  if (penaltyMods.length === 0 && forgivenessMods.length === 0) {
    return {};
  }

  const selfTags = (getComponent(state, observerId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const rules = state.campaign?.rules?.social;

  let opinionPenalty: number | undefined;
  if (penaltyMods.length > 0) {
    const basePenalty = rules?.grudgeOpinionPenalty ?? GRUDGE_OPINION_PENALTY;
    const penaltyDelta = resolveTypedModifiersWithBreakdown(penaltyMods, { selfTags }).total;
    opinionPenalty = Math.max(SOCIAL_OPINION_MIN, Math.min(0, Math.round(basePenalty + penaltyDelta)));
  }

  let forgivenessThreshold: number | undefined;
  if (forgivenessMods.length > 0) {
    const baseThreshold = rules?.grudgeForgivenessThreshold ?? GRUDGE_FORGIVENESS_OPINION_THRESHOLD;
    const thresholdDelta = resolveTypedModifiersWithBreakdown(forgivenessMods, { selfTags }).total;
    forgivenessThreshold = Math.max(0, Math.min(SOCIAL_OPINION_MAX, Math.round(baseThreshold + thresholdDelta)));
  }

  return {
    ...(opinionPenalty !== undefined ? { opinionPenalty } : {}),
    ...(forgivenessThreshold !== undefined ? { forgivenessThreshold } : {})
  };
}

/**
 * Sanitizes D&D 3.5e ruleset state (`conditions`, `nonlethalDamage`, and transient spell states)
 * when an archived actor is restored to life via `restoreDeceasedActorToWorld`, preventing
 * resurrected creatures from waking up paralyzed, unconscious, dying, or carrying stale concentration,
 * SR suppression, pending spell echoes, imbued touch charges, or planar phase overlays.
 *
 * @param state Current immutable GameState with `entityId` newly re-hydrated.
 * @param entityId Resurrected actor EntityId.
 * @returns Sanitized GameState.
 */
export function sanitizeDnD35eResurrectedActor(state: GameState, entityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, entityId);
  const cleanedConditions = dndData.conditions.filter((cond) => !RESURRECTION_CLEARED_DND35_CONDITIONS.has(cond));
  const needsConditionUpdate = cleanedConditions.length !== dndData.conditions.length;
  const needsNonlethalReset = (dndData.nonlethalDamage ?? 0) !== 0;
  const hasTransientSpellState =
    dndData.activeConcentration !== undefined ||
    dndData.srSuppressedUntilTurn !== undefined ||
    (dndData.pendingSpellEchoes !== undefined && dndData.pendingSpellEchoes.length > 0) ||
    dndData.imbuedTouchSpell !== undefined ||
    dndData.planarPhase !== undefined ||
    dndData.planarPhaseExpiresTurn !== undefined ||
    dndData.planarCordAnchor !== undefined ||
    dndData.pendingPlanarGestation !== undefined;

  if (!needsConditionUpdate && !needsNonlethalReset && !hasTransientSpellState) return state;

  const {
    activeConcentration: _clearedConcentration,
    srSuppressedUntilTurn: _clearedSrSuppressed,
    pendingSpellEchoes: _clearedEchoes,
    imbuedTouchSpell: _clearedTouch,
    planarPhase: _clearedPlanarPhase,
    planarPhaseExpiresTurn: _clearedPlanarExpiry,
    planarCordAnchor: _clearedCordAnchor,
    pendingPlanarGestation: _clearedGestation,
    ...restDnd
  } = dndData;

  return setDnD35EntityData(state, entityId, {
    ...restDnd,
    conditions: cleanedConditions,
    nonlethalDamage: 0
  });
}

/**
 * SPOC helper applying a D&D 3.5e Diplomacy attitude shift from `speakerId` onto `npcId`:
 * records a decaying `'diplomacy_persuasion'` `OpinionModifierEntry` in `SocialGraphComponent`,
 * runs `reconcileGrudgeIfForgiven` so genuine diplomatic goodwill can clear personal grudges,
 * and syncs `AttitudeComponent` when `speakerId` is the player.
 *
 * @param state Current immutable GameState.
 * @param npcId Persuaded NPC EntityId.
 * @param speakerId Persuading actor EntityId.
 * @param previousAttitude Attitude tier before the Diplomacy check.
 * @param newAttitude Resulting attitude tier after `resolveDiplomacyCheck`.
 * @returns Updated GameState.
 */
export function applyDnD35eDiplomacyAttitudeShift(
  state: GameState,
  npcId: EntityId,
  speakerId: EntityId,
  previousAttitude: AttitudeTier,
  newAttitude: AttitudeTier
): GameState {
  const stepDelta = ATTITUDE_RANK[newAttitude] - ATTITUDE_RANK[previousAttitude];
  const isSpeakerPlayer = isPlayerEntity(state, speakerId);
  let nextState = state;

  if (stepDelta > 0) {
    const stepBonus =
      nextState.campaign.rules.social?.diplomacyOpinionStepBonus ?? DEFAULT_DIPLOMACY_OPINION_STEP_BONUS;
    nextState = addOpinionModifier(nextState, npcId, speakerId, {
      modifierId: OPINION_MOD_DIPLOMACY_ID,
      label: OPINION_MOD_DIPLOMACY_LABEL,
      value: stepDelta * stepBonus,
      decayPerDay: OPINION_MOD_DIPLOMACY_DECAY_PER_DAY,
      durationTurns: OPINION_MOD_DIPLOMACY_DURATION_TURNS,
      maxStacks: OPINION_MOD_DIPLOMACY_MAX_STACKS,
      ...(isSpeakerPlayer ? { sourceTags: ['attitude_synced'] } : {})
    });
    nextState = reconcileGrudgeIfForgiven(nextState, npcId, speakerId);
  }

  if (isSpeakerPlayer) {
    nextState = addComponent(nextState, npcId, {
      type: ComponentType.Attitude,
      attitude: newAttitude
    });
  }

  return nextState;
}

const DND35E_NON_REPRODUCTIVE_CREATURE_TYPES: ReadonlySet<string> = new Set<string>([
  'undead',
  'construct',
  'ooze',
  'elemental'
]);

const DND35E_TAMEABLE_CREATURE_TYPES: ReadonlySet<string> = new Set<string>([
  'animal',
  'magical_beast',
  'vermin',
  'plant'
]);

/**
 * Evaluates D&D 3.5e Cartridge interpersonal eligibility for `initiatorId -> targetId` across
 * `'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming'`:
 * - Mindless creatures (`INT === null`) or non-sentient creatures (`INT < 3`) cannot enter `'romance'`
 *   or `'intimacy'` (sentient consent invariant).
 * - `'taming'` is restricted to beasts / non-speaking fauna (`animal`, `magical_beast`, `vermin`, `plant`,
 *   or Console beast tags).
 * - `'reproduction'` excludes non-biological creature types (`undead`, `construct`, `ooze`, `elemental`)
 *   unless `rules.lifeSim.fertilityMode === 'narrative_only'`.
 *
 * @param state Current readonly GameState.
 * @param initiatorId Initiating actor EntityId.
 * @param targetId Target actor EntityId.
 * @param category Eligibility category being evaluated.
 * @returns Structured `InterpersonalEligibilityResult`.
 */
export function evaluateDnD35eInterpersonalEligibility(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId,
  category: InterpersonalEligibilityCategory,
  options?: Readonly<{ readonly bypassOntologyGate?: boolean | undefined }>
): InterpersonalEligibilityResult {
  const targetDnd = getDnD35EntityData(state as GameState, targetId);
  const initiatorDnd = getDnD35EntityData(state as GameState, initiatorId);
  const targetType = targetDnd.creatureType;
  const targetInt = targetDnd.abilityScores?.int?.base;
  const initiatorInt = initiatorDnd.abilityScores?.int?.base;
  const targetName = resolveEntityDisplayName(state, targetId, 'Target');

  if (category === 'taming') {
    const generalCheck = evaluateBaselineInterpersonalEligibility(state, initiatorId, targetId, 'general');
    if (
      !generalCheck.allowed &&
      generalCheck.reason !== 'Mindless creatures cannot engage in interpersonal relationships.'
    ) {
      return generalCheck;
    }
    const isTameableType =
      (targetType !== undefined && DND35E_TAMEABLE_CREATURE_TYPES.has(targetType)) ||
      isBeastOrNonVerbalCreature(state, targetId);
    if (!isTameableType) {
      return {
        allowed: false,
        reason: `${targetName} is not a beast or wild creature that can be soothed or tamed.`
      };
    }
    return { allowed: true };
  }

  if (category === 'romance' || category === 'intimacy') {
    const targetNonSentient =
      targetInt === null ||
      (targetInt !== undefined && targetInt < DND35E_SENTIENT_CONSENT_MIN_INT) ||
      targetType === 'animal' ||
      targetType === 'vermin' ||
      targetType === 'ooze';
    if (targetNonSentient) {
      return {
        allowed: false,
        reason: `${targetName} lacks sentient sapience (INT >= ${DND35E_SENTIENT_CONSENT_MIN_INT}) for romantic or intimate consent.`
      };
    }
    const initiatorNonSentient =
      initiatorInt === null || (initiatorInt !== undefined && initiatorInt < DND35E_SENTIENT_CONSENT_MIN_INT);
    if (initiatorNonSentient) {
      return {
        allowed: false,
        reason: `Initiator lacks sentient sapience (INT >= ${DND35E_SENTIENT_CONSENT_MIN_INT}) for romantic or intimate consent.`
      };
    }
  }

  if (category === 'reproduction' && options?.bypassOntologyGate !== true) {
    const fertilityMode = state.campaign?.rules?.lifeSim?.fertilityMode ?? 'biological_simulation';
    const initiatorType = initiatorDnd.creatureType;
    if (fertilityMode !== 'narrative_only') {
      if (targetType !== undefined && DND35E_NON_REPRODUCTIVE_CREATURE_TYPES.has(targetType)) {
        return {
          allowed: false,
          reason: `${targetName} (${targetType}) cannot reproduce biologically.`
        };
      }
      if (initiatorType !== undefined && DND35E_NON_REPRODUCTIVE_CREATURE_TYPES.has(initiatorType)) {
        const initiatorName = resolveEntityDisplayName(state, initiatorId, 'Parent');
        return {
          allowed: false,
          reason: `${initiatorName} (${initiatorType}) cannot reproduce biologically.`
        };
      }
    }
  }

  return evaluateBaselineInterpersonalEligibility(state, initiatorId, targetId, category, options);
}

/**
 * Evaluates D&D 3.5e Cartridge bond exclusivity breaches by delegating to the declarative
 * multi-dimensional exclusivity evaluator (`evaluateBaselineBondExclusivityBreaches`).
 *
 * @param state Current readonly GameState.
 * @param actorId Actor initiating or accepting the romantic/intimate action.
 * @param candidatePartnerId New partner EntityId.
 * @param dimension Exclusivity dimension (`'emotional' | 'physical'`).
 * @returns Readonly array of detected `BondExclusivityBreach` entries.
 */
export function evaluateDnD35eBondExclusivityBreach(
  state: Readonly<GameState>,
  actorId: EntityId,
  candidatePartnerId: EntityId,
  dimension: ExclusivityDimension
): ReadonlyArray<BondExclusivityBreach> {
  return evaluateBaselineBondExclusivityBreaches(state, actorId, candidatePartnerId, dimension);
}

const DND35E_EVIL_DEED_TAGS: ReadonlyArray<string> = [
  DEED_TAG.EvilAct,
  DEED_TAG.Murder,
  DEED_TAG.HarmInnocent,
  DEED_TAG.KillNonHostile
];
const DND35E_LAWFUL_TABOO_DEED_TAGS: ReadonlyArray<string> = [DEED_TAG.OathBreach, DEED_TAG.Theft];
const DND35E_GOOD_VIRTUE_DEED_TAGS: ReadonlyArray<string> = [
  DEED_TAG.Charity,
  DEED_TAG.Mercy,
  DEED_TAG.ProtectInnocent,
  DEED_TAG.Heroism
];
const DND35E_SACRED_OATH_BREACH_TAGS: ReadonlyArray<string> = [
  DEED_TAG.EvilAct,
  DEED_TAG.Murder,
  DEED_TAG.HarmInnocent,
  DEED_TAG.Desecration,
  DEED_TAG.OathBreach
];
const DND35E_LETHAL_VOW_DEED_TAGS: ReadonlyArray<string> = [
  DEED_TAG.Murder,
  DEED_TAG.KillNonHostile,
  DEED_TAG.HarmInnocent
];

const DND35E_DESECRATION_PENANCE = 15;
const DND35E_ALIGNMENT_TABOO_FAVOR_PENALTY = -15;
const DND35E_LAWFUL_TABOO_PENANCE = 10;
const DND35E_LAWFUL_TABOO_FAVOR_PENALTY = -10;
const DND35E_EVIL_MERCY_FAVOR_PENALTY = -8;
const DND35E_DEED_SEVERITY_TO_FAVOR_DIVISOR = 5;
const DND35E_MIN_GOOD_FAVOR_GAIN = 5;
const DND35E_ATONEMENT_FAVOR_GAIN = 10;
const DND35E_MIN_EVIL_TABOO_PENANCE = 10;

/**
 * Evaluates a committed deed against D&D 3.5e alignment-axis religious ethos (Good/Evil/Lawful/Chaotic)
 * without hardcoding specific deity IDs (`Rule #21`).
 *
 * @param state Current readonly GameState.
 * @param deed Normalized deed evaluation payload.
 * @returns Religious outcome or `null` if the actor's faith is unaffected.
 */
export function evaluateDnD35eDeedAgainstReligion(
  state: Readonly<GameState>,
  deed: DeedEvaluationPayload
): RulesetReligionDeedOutcome | null {
  const religion = getComponent(state, deed.actorId, ComponentType.Religion) as ReligionComponent | undefined;
  if (!religion || deed.deedTags.length === 0) return null;

  const deedTagSet = new Set(deed.deedTags);
  if (deedTagSet.has(DEED_TAG.Desecration)) {
    const actorDeity = resolveDeityDefinition(state, religion.deityOrPatronId);
    const isRivalShrineReconsecration =
      actorDeity !== undefined &&
      deed.targetTags !== undefined &&
      deed.targetTags.some((t) => t.startsWith('deity:')) &&
      evaluateDeityRelationPolarity(actorDeity, deed.targetTags).polarity === 'rival';
    if (!isRivalShrineReconsecration) {
      return {
        favorDelta: DND35E_ALIGNMENT_TABOO_FAVOR_PENALTY,
        violatedTabooId: DEED_TAG.Desecration,
        penanceAdded: DND35E_DESECRATION_PENANCE
      };
    }
  }

  const dndData = getDnD35EntityData(state as GameState, deed.actorId);
  const alignment = dndData.alignment ?? 'N';
  const isGood = alignment.endsWith('G');
  const isEvil = alignment.endsWith('E');
  const isLawful = alignment.startsWith('L');

  if (isGood) {
    const matchedEvil = DND35E_EVIL_DEED_TAGS.find((tag) => deedTagSet.has(tag));
    if (matchedEvil) {
      return {
        favorDelta: DND35E_ALIGNMENT_TABOO_FAVOR_PENALTY,
        violatedTabooId: matchedEvil,
        penanceAdded: Math.max(
          DND35E_MIN_EVIL_TABOO_PENANCE,
          Math.round(deed.severity / DND35E_DEED_SEVERITY_TO_FAVOR_DIVISOR)
        )
      };
    }
  }

  if (isLawful) {
    const matchedUnlawful = DND35E_LAWFUL_TABOO_DEED_TAGS.find((tag) => deedTagSet.has(tag));
    if (matchedUnlawful) {
      return {
        favorDelta: DND35E_LAWFUL_TABOO_FAVOR_PENALTY,
        violatedTabooId: matchedUnlawful,
        penanceAdded: DND35E_LAWFUL_TABOO_PENANCE
      };
    }
  }

  if (isEvil && (deedTagSet.has(DEED_TAG.Charity) || deedTagSet.has(DEED_TAG.Mercy))) {
    return { favorDelta: DND35E_EVIL_MERCY_FAVOR_PENALTY };
  }

  if (deedTagSet.has(DEED_TAG.Atonement)) {
    return { favorDelta: DND35E_ATONEMENT_FAVOR_GAIN };
  }

  if (isGood && deed.polarity === 'positive' && DND35E_GOOD_VIRTUE_DEED_TAGS.some((tag) => deedTagSet.has(tag))) {
    return {
      favorDelta: Math.max(
        DND35E_MIN_GOOD_FAVOR_GAIN,
        Math.round(deed.severity / DND35E_DEED_SEVERITY_TO_FAVOR_DIVISOR)
      )
    };
  }

  return null;
}

const DND35E_DISHONORABLE_OR_EVIL_DEED_TAGS: ReadonlyArray<string> = [
  DEED_TAG.EvilAct,
  DEED_TAG.Murder,
  DEED_TAG.HarmInnocent,
  DEED_TAG.KillNonHostile,
  DEED_TAG.Torture,
  DEED_TAG.Slavery,
  DEED_TAG.Betrayal,
  DEED_TAG.PoisonUse,
  DEED_TAG.OathBreach,
  DEED_TAG.Theft,
  DEED_TAG.Desecration
];

function collectOpposedAlignmentDescriptorsForTagSet(alignment: string | undefined): ReadonlyArray<string> {
  if (!alignment || alignment === 'N') return [];
  const opposed: string[] = [];
  if (alignment.startsWith('L')) opposed.push('chaotic', 'chaos', 'descriptor:chaotic', 'descriptor:chaos');
  if (alignment.startsWith('C')) opposed.push('lawful', 'law', 'descriptor:lawful', 'descriptor:law');
  if (alignment.endsWith('G')) opposed.push('evil', 'descriptor:evil');
  if (alignment.endsWith('E')) opposed.push('good', 'descriptor:good');
  return opposed;
}

/**
 * Evaluates a committed deed against active D&D 3.5e `InvariantTrackComponent` watches
 * (`watchedRules` such as `'no_lethal_harm_on_living'`, `'no_lethal_harm_on_humanoids_or_helpless'`,
 * `'no_dishonorable_or_evil_acts'`, `'no_nature_desecration'`, `'deity_not_anathema'`,
 * declarative `forbiddenDeedTags`/`forbiddenEffectTags`, and Good-only `allowedAlignments`)
 * using purely declarative metadata (`Rule #21`).
 *
 * @param state Current readonly GameState.
 * @param deed Normalized deed evaluation payload.
 * @returns List of newly detected invariant breaches.
 */
export function evaluateDnD35eDeedAgainstInvariants(
  state: Readonly<GameState>,
  deed: DeedEvaluationPayload
): ReadonlyArray<RulesetInvariantDeedBreach> {
  const invComp = getComponent(state, deed.actorId, ComponentType.InvariantTrack) as
    InvariantTrackComponent | undefined;
  if (!invComp || invComp.tracks.length === 0) return [];

  const deedTagSet = new Set(deed.deedTags);
  const effectTagSet = new Set(deed.effectTags ?? []);
  const actorDnd = getDnD35EntityData(state as GameState, deed.actorId);
  const religion = getComponent(state, deed.actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const sysContent = getDnD35SystemContent(state.campaign);
  const effectiveDeityId = religion?.deityOrPatronId ?? actorDnd.deityId;
  const deityDef = effectiveDeityId ? sysContent?.deities?.[effectiveDeityId] : undefined;

  const isRivalShrineReconsecration =
    deedTagSet.has(DEED_TAG.Desecration) &&
    deityDef !== undefined &&
    deed.targetTags !== undefined &&
    deed.targetTags.some((t) => t.startsWith('deity:')) &&
    evaluateDeityRelationPolarity(deityDef, deed.targetTags).polarity === 'rival';
  const effectiveBreachCheckTags = isRivalShrineReconsecration
    ? deed.deedTags.filter((t) => t !== DEED_TAG.Desecration)
    : deed.deedTags;
  const isLethalDeed =
    deed.isKill === true || DND35E_LETHAL_VOW_DEED_TAGS.some((tag) => effectiveBreachCheckTags.includes(tag));
  const isSacredBreachDeed = DND35E_SACRED_OATH_BREACH_TAGS.some((tag) => effectiveBreachCheckTags.includes(tag));
  const isDishonorableOrEvilDeed =
    effectTagSet.has('evil') ||
    effectTagSet.has('descriptor:evil') ||
    DND35E_DISHONORABLE_OR_EVIL_DEED_TAGS.some((tag) => effectiveBreachCheckTags.includes(tag));

  const targetDnd =
    deed.targetEntityId !== undefined ? getDnD35EntityData(state as GameState, deed.targetEntityId) : undefined;
  const targetIsNonLiving = targetDnd?.creatureType === 'undead' || targetDnd?.creatureType === 'construct';
  const targetIsHumanoidOrHelpless =
    targetDnd === undefined ||
    targetDnd.creatureType === 'humanoid' ||
    targetDnd.creatureType === 'monstrous_humanoid' ||
    targetDnd.conditions.includes('helpless') ||
    deedTagSet.has(DEED_TAG.HarmInnocent) ||
    deedTagSet.has(DEED_TAG.Murder);

  const breaches: RulesetInvariantDeedBreach[] = [];
  for (const track of invComp.tracks) {
    if (track.status !== 'active' && track.violationScope !== 'temporary') continue;
    const rules = track.watchedRules ?? [];

    const matchedForbiddenDeed = (track.forbiddenDeedTags ?? []).find((t) => deedTagSet.has(t));
    if (matchedForbiddenDeed) {
      breaches.push({
        trackId: track.trackId,
        reason: `Committed forbidden deed (${matchedForbiddenDeed}) violating ${track.label}`
      });
      continue;
    }

    const matchedForbiddenEffect = (track.forbiddenEffectTags ?? []).find((t) => effectTagSet.has(t));
    if (matchedForbiddenEffect) {
      breaches.push({
        trackId: track.trackId,
        reason: `Used forbidden effect (${matchedForbiddenEffect}) violating ${track.label}`
      });
      continue;
    }

    if (isLethalDeed && rules.includes('no_lethal_harm_on_living') && !targetIsNonLiving) {
      breaches.push({
        trackId: track.trackId,
        reason: 'Committed lethal violence against a living creature forbidden by vow'
      });
      continue;
    }

    if (isLethalDeed && rules.includes('no_lethal_harm_on_humanoids_or_helpless') && targetIsHumanoidOrHelpless) {
      breaches.push({
        trackId: track.trackId,
        reason: 'Committed lethal violence against a humanoid or helpless creature forbidden by vow'
      });
      continue;
    }

    if (rules.includes('no_dishonorable_or_evil_acts') && isDishonorableOrEvilDeed) {
      breaches.push({
        trackId: track.trackId,
        reason: 'Committed a dishonorable or evil act violating the Paladin Code of Conduct'
      });
      continue;
    }

    if (rules.includes('no_nature_desecration') && deedTagSet.has(DEED_TAG.DesecrateNature)) {
      breaches.push({
        trackId: track.trackId,
        reason: 'Committed a gross desecration of nature violating the Druidic Oath'
      });
      continue;
    }

    if (rules.includes('no_abandoning_allies') && deedTagSet.has(DEED_TAG.AbandonAlly)) {
      breaches.push({
        trackId: track.trackId,
        reason: `Abandoned an ally in violation of ${track.label}`
      });
      continue;
    }

    if (
      rules.includes('deity_not_anathema') &&
      religion !== undefined &&
      (classifyDeityFavorTier(religion) === 'anathema' || religion.favorScore <= -20 || religion.penanceDebt > 0)
    ) {
      breaches.push({
        trackId: track.trackId,
        reason: `Violated tenets of patron ${deityDef?.name ?? religion.deityOrPatronId}`
      });
      continue;
    }

    if (rules.includes('deity_alignment_within_one_step') && effectTagSet.size > 0) {
      const opposedTags = new Set<string>([
        ...collectOpposedAlignmentDescriptorsForTagSet(actorDnd.alignment),
        ...collectOpposedAlignmentDescriptorsForTagSet(deityDef?.deityAlignment)
      ]);
      const matchedOpposed = Array.from(opposedTags).find((t) => effectTagSet.has(t));
      if (matchedOpposed) {
        breaches.push({
          trackId: track.trackId,
          reason: `Invoked effect with opposed alignment descriptor (${matchedOpposed})`
        });
        continue;
      }
    }

    const allowedAlignments = track.allowedAlignments ?? [];
    const requiresGoodConduct = allowedAlignments.length > 0 && allowedAlignments.every((a) => a.endsWith('G'));
    if (requiresGoodConduct && isSacredBreachDeed) {
      breaches.push({
        trackId: track.trackId,
        reason: 'Committed a grievous evil or oath-breaking deed incompatible with sacred code'
      });
    }
  }

  return breaches;
}
