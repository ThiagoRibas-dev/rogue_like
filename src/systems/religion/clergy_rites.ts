/**
 * @file Canonical Tier 1 Console Clergy Rite Eligibility & Atonement Execution SPOC.
 * Consolidates officiant qualification (`rules.religion.clergyEligibility`, semantic tags,
 * `IdentityComponent.role`, `LaborProfileComponent.occupationId`, and `RulesetContract.canActorOfficiateRite`)
 * with patron compatibility checks so direct calls, dialogue offers, and trigger consequences agree.
 */

import {
  DEED_TAG,
  DEITY_FAVOR_ANATHEMA_THRESHOLD,
  DEITY_FAVOR_CHOSEN_THRESHOLD,
  DEITY_FAVOR_DISFAVORED_THRESHOLD,
  DEITY_FAVOR_FAVORED_THRESHOLD
} from '../../constants/social.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type IdentityComponent,
  type LaborProfileComponent,
  type ReligionComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { atoneInvariantTrack, getActorInvariantTracks } from '../invariant_track.system.ts';
import { reportActorActionBlocked } from '../feedback.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { evaluateWitnessedDeed } from '../reputation.system.ts';
import { evaluateDeityRelationPolarity } from '../social/tag_affinity.ts';
import { resolveDeityDefinition } from './deity_registry.ts';

/** Qualitative diegetic tier describing an actor's standing with their patron deity. */
export type DeityFavorTier = 'anathema' | 'disfavored' | 'neutral' | 'favored' | 'chosen';

/** Default favor bonus awarded on altar prayer or clerical atonement (`5`). */
export const DEFAULT_ALTAR_PRAYER_FAVOR_BONUS = 5;

const DEFAULT_CLERGY_ROLE_TAGS: ReadonlyArray<string> = ['clergy', 'priest', 'acolyte', 'temple', 'temple_service'];
const DEFAULT_CLERGY_OCCUPATION_IDS: ReadonlyArray<string> = ['clergy', 'priest', 'cleric', 'acolyte'];

/** Structured result returned by {@link canActorOfficiateRite}. */
export interface RiteOfficiantEligibilityResult {
  readonly eligible: boolean;
  readonly clergyQualified: boolean;
  readonly patronCompatible: boolean;
  readonly reason?: string | undefined;
}

/**
 * Classifies an actor's `ReligionComponent` into a qualitative diegetic favor tier (`anathema`..`chosen`)
 * without exposing raw favor or penance integers to player-facing UI.
 */
export function classifyDeityFavorTier(religion: ReligionComponent | undefined): DeityFavorTier {
  if (!religion) return 'neutral';
  if (religion.favorScore <= DEITY_FAVOR_ANATHEMA_THRESHOLD) return 'anathema';
  if (religion.penanceDebt > 0 || religion.favorScore <= DEITY_FAVOR_DISFAVORED_THRESHOLD) return 'disfavored';
  if (religion.favorScore >= DEITY_FAVOR_CHOSEN_THRESHOLD) return 'chosen';
  if (religion.favorScore >= DEITY_FAVOR_FAVORED_THRESHOLD) return 'favored';
  return 'neutral';
}

/**
 * Canonical Tier 1 SPOC determining whether `officiantId` has ordained clergy authority and patron
 * compatibility to officiate a sacred rite (such as Atonement) for a follower of `targetDeityId`.
 * Consults `RulesetContract.canActorOfficiateRite?`, `campaign.rules.religion.clergyEligibility`,
 * entity/template tags, `IdentityComponent.role`, and `LaborProfileComponent.occupationId`.
 */
export function canActorOfficiateRite(
  state: Readonly<GameState>,
  officiantId: EntityId,
  targetDeityId?: string
): RiteOfficiantEligibilityResult {
  const rulesetOutcome = getActiveRuleset(state as GameState)?.canActorOfficiateRite?.(
    state,
    officiantId,
    targetDeityId
  );

  const cfg = state.campaign?.rules?.religion?.clergyEligibility;
  const roleTags = cfg?.requiredRoleTags ?? DEFAULT_CLERGY_ROLE_TAGS;
  const occupationIds = cfg?.requiredOccupationIds ?? DEFAULT_CLERGY_OCCUPATION_IDS;
  const requiredEntityTags = cfg?.requiredEntityTags ?? [];

  const actorTags = (getComponent(state, officiantId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const templateComp = getComponent(state, officiantId, ComponentType.Template) as TemplateComponent | undefined;
  const templateTags = templateComp ? (state.campaign?.entities?.[templateComp.templateId]?.tags ?? []) : [];
  const allTags = new Set<string>([...actorTags, ...templateTags]);

  const identity = getComponent(state, officiantId, ComponentType.Identity) as IdentityComponent | undefined;
  const labor = getComponent(state, officiantId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  const officiantRel = getComponent(state, officiantId, ComponentType.Religion) as ReligionComponent | undefined;

  let clergyQualified = false;
  let clergyFailureReason: string | undefined;

  if (rulesetOutcome !== undefined) {
    clergyQualified = rulesetOutcome.eligible;
    if (!clergyQualified) {
      clergyFailureReason =
        rulesetOutcome.reason ?? 'Only an ordained priest or consecrated clergy member may administer this rite.';
    }
  } else {
    const matchesRoleTag =
      roleTags.some((tag) => allTags.has(tag)) || (identity?.role !== undefined && roleTags.includes(identity.role));
    const matchesOccupation = labor?.occupationId !== undefined && occupationIds.includes(labor.occupationId);
    const hasExplicitRoleOrOccConfig =
      cfg === undefined || cfg.requiredRoleTags !== undefined || cfg.requiredOccupationIds !== undefined;
    const matchesEntityTag = requiredEntityTags.length === 0 || requiredEntityTags.some((tag) => allTags.has(tag));

    if (!matchesEntityTag) {
      clergyQualified = false;
      clergyFailureReason = 'Officiant lacks the consecrated entity standing required for this rite.';
    } else if (!hasExplicitRoleOrOccConfig) {
      // Campaign specified only requiredEntityTags -> matching requiredEntityTags qualifies directly.
      clergyQualified = true;
    } else {
      clergyQualified = matchesRoleTag || matchesOccupation;
      if (!clergyQualified) {
        clergyFailureReason =
          '"Only an ordained priest or consecrated clergy member may administer the Rite of Atonement."';
      }
    }

    if (clergyQualified && cfg?.minPatronFavor !== undefined) {
      const favor = officiantRel?.favorScore ?? 0;
      const penance = officiantRel?.penanceDebt ?? 0;
      if (favor < cfg.minPatronFavor || penance > 0) {
        clergyQualified = false;
        clergyFailureReason = 'The officiant lacks the divine standing required to channel this rite.';
      }
    }
  }

  let patronCompatible = true;
  let patronFailureReason: string | undefined;
  if (targetDeityId && officiantRel?.deityOrPatronId && officiantRel.deityOrPatronId !== targetDeityId) {
    const officiantDeity = resolveDeityDefinition(state, officiantRel.deityOrPatronId);
    const polarity = officiantDeity
      ? evaluateDeityRelationPolarity(officiantDeity, [`deity:${targetDeityId}`]).polarity
      : ('neutral' as const);
    if (polarity !== 'allied') {
      patronCompatible = false;
      patronFailureReason = `"I cannot absolve an initiate of ${targetDeityId}; seek a priest of your own faith or an allied temple."`;
    }
  }

  const eligible = clergyQualified && patronCompatible;
  const reason = !clergyQualified ? clergyFailureReason : !patronCompatible ? patronFailureReason : undefined;

  return {
    eligible,
    clergyQualified,
    patronCompatible,
    ...(reason !== undefined ? { reason } : {})
  };
}

/**
 * Returns `true` when `entityId` qualifies as clergy under {@link canActorOfficiateRite} (`Rule #21`).
 */
export function isActorClergy(state: Readonly<GameState>, entityId: EntityId): boolean {
  return canActorOfficiateRite(state, entityId).clergyQualified;
}

/**
 * Executes a formal Clergy Atonement Rite (`perform_atonement` consequence / `[Undergo Rite of Atonement]`)
 * performed by `clergyEntityId` for `penitentEntityId` (`M209`/`M219`):
 * - Enforces {@link canActorOfficiateRite} (ordained clergy qualification + same/allied patron compatibility).
 * - Restores all violated `atoneable: true` `InvariantTrackEntry` records (`atoneInvariantTrack`).
 * - Clears `penanceDebt` and `taboosViolated`, and lifts `anathema` favorScore above disfavored threshold.
 */
export function performClergyAtonementRite(
  state: GameState,
  clergyEntityId: EntityId,
  penitentEntityId: EntityId
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly restoredTrackIds: ReadonlyArray<string>;
  readonly message: string;
} {
  const clergyRel = getComponent(state, clergyEntityId, ComponentType.Religion) as ReligionComponent | undefined;
  const penitentRel = getComponent(state, penitentEntityId, ComponentType.Religion) as ReligionComponent | undefined;

  const eligibility = canActorOfficiateRite(state, clergyEntityId, penitentRel?.deityOrPatronId);
  if (!eligibility.eligible) {
    const msg =
      eligibility.reason ??
      '"Only an ordained priest of your faith or an allied temple may administer the Rite of Atonement."';
    const feedbackActorId = isPlayerEntity(state, penitentEntityId)
      ? penitentEntityId
      : isPlayerEntity(state, clergyEntityId)
        ? clergyEntityId
        : undefined;
    return {
      state:
        feedbackActorId !== undefined
          ? reportActorActionBlocked(state, feedbackActorId, {
              headText: 'Rite Refused',
              logMessage: msg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(state, msg, MessageLogCategory.System),
      success: false,
      restoredTrackIds: [],
      message: msg
    };
  }

  let nextState = state;
  let clearedPenance = false;

  if (penitentRel) {
    const liftedFavor =
      penitentRel.favorScore < 0
        ? Math.max(penitentRel.favorScore + DEFAULT_ALTAR_PRAYER_FAVOR_BONUS, DEITY_FAVOR_DISFAVORED_THRESHOLD + 5)
        : penitentRel.favorScore + DEFAULT_ALTAR_PRAYER_FAVOR_BONUS;
    clearedPenance = penitentRel.penanceDebt > 0 || penitentRel.favorScore <= DEITY_FAVOR_ANATHEMA_THRESHOLD;
    nextState = addComponent(nextState, penitentEntityId, {
      ...penitentRel,
      favorScore: liftedFavor,
      penanceDebt: 0,
      taboosViolated: []
    });
  }

  const tracks = getActorInvariantTracks(nextState, penitentEntityId);
  const restoredTrackIds: string[] = [];
  for (const track of tracks) {
    if (track.status === 'violated' && track.atoneable) {
      if (track.lockedUntilTurn !== undefined) {
        const comp = getComponent(nextState, penitentEntityId, ComponentType.InvariantTrack);
        if (comp) {
          nextState = addComponent(nextState, penitentEntityId, {
            ...comp,
            tracks: comp.tracks.map((t) => {
              if (t.trackId !== track.trackId) return t;
              const { lockedUntilTurn: _lu, ...rest } = t;
              return rest;
            })
          });
        }
      }
      const res = atoneInvariantTrack(nextState, penitentEntityId, track.trackId);
      nextState = res.state;
      if (res.restored) {
        const currentEntry = getActorInvariantTracks(nextState, penitentEntityId).find(
          (t) => t.trackId === track.trackId
        );
        if (currentEntry?.status === 'active') {
          restoredTrackIds.push(track.trackId);
        }
      }
    }
  }

  if (!clearedPenance && restoredTrackIds.length === 0) {
    const stillViolated = getActorInvariantTracks(nextState, penitentEntityId).find((t) => t.status === 'violated');
    const msg = stillViolated
      ? `"The rite cannot restore your ${stillViolated.label} while its condition remains broken (${stillViolated.violationReason ?? 'unresolved breach'})."`
      : '"Your soul bears no penance or broken vow requiring absolution."';
    const feedbackActorId = isPlayerEntity(nextState, penitentEntityId)
      ? penitentEntityId
      : isPlayerEntity(nextState, clergyEntityId)
        ? clergyEntityId
        : undefined;
    return {
      state:
        feedbackActorId !== undefined
          ? reportActorActionBlocked(nextState, feedbackActorId, {
              headText: stillViolated ? 'Vow Broken' : 'No Penance',
              logMessage: msg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(nextState, msg, MessageLogCategory.System),
      success: false,
      restoredTrackIds: [],
      message: msg
    };
  }

  nextState = evaluateWitnessedDeed(nextState, {
    actorId: penitentEntityId,
    targetEntityId: clergyEntityId,
    deedTags: [DEED_TAG.Atonement],
    severity: 25,
    polarity: 'positive',
    requireLoSWitnesses: false
  }).state;

  const clergyName = resolveEntityDisplayName(nextState, clergyEntityId, 'The priest');
  const deityLabel =
    resolveDeityDefinition(nextState, penitentRel?.deityOrPatronId ?? clergyRel?.deityOrPatronId)?.name ??
    penitentRel?.deityOrPatronId ??
    clergyRel?.deityOrPatronId ??
    'the divine';
  const msg = `${clergyName} completes the Rite of Atonement in the name of ${deityLabel}. Your sacred grace is restored.`;
  nextState = addMessage(nextState, msg, MessageLogCategory.System);

  return {
    state: nextState,
    success: true,
    restoredTrackIds,
    message: msg
  };
}
