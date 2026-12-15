/**
 * @file Tier 1 Dead-Soul Dialogue & Willingness Bridge (`M221A.2`).
 * Evaluates an archived deceased soul's willingness to accept resurrection from
 * `GameState.deceasedActors`, synthesizes M205 `DialogueTree`s for *Speak with Dead*
 * (`corpse_commune`) and reluctant-soul resurrection negotiation (`resurrection_negotiation`),
 * and resolves corpse Q&A and soul persuasion consequences without spawning ghost entities.
 */

import { DECEASED_SOUL_DIALOGUE_ID, DECEASED_SOUL_ROOT_NODE_ID } from '../../constants/social.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { rng } from '../../core/rng.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  type AmbitionComponent,
  type Component,
  ComponentType,
  type MemoryComponent,
  type ReligionComponent,
  type SocialGraphComponent
} from '../../types/components.types.ts';
import type { DialogueOption, DialogueTree } from '../../types/dialogue.types.ts';
import {
  type DeceasedActorArchiveRecord,
  type DeceasedSoulDialogueContext,
  type EntityId,
  type GameState,
  UIMode
} from '../../types/game-state.types.ts';
import { getDeceasedActorRecord } from '../deceased_archive.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { resolveDeityDefinition } from '../religion.system.ts';
import { evaluateDeityRelationPolarity } from './tag_affinity.ts';

/** Willingness tier of an archived soul when called back by a resurrection spell. */
export type DeceasedSoulWillingnessDisposition = 'willing' | 'hesitant' | 'refused';

/** Structured soul willingness evaluation returned by `evaluateDeceasedSoulWillingness`. */
export interface DeceasedSoulWillingnessEvaluation {
  readonly disposition: DeceasedSoulWillingnessDisposition;
  readonly score: number;
  readonly negotiationDc: number;
  readonly reasons: ReadonlyArray<string>;
}

const BASE_WILLINGNESS_SCORE = 20;
const KILLER_PENALTY = 60;
const GRUDGE_PENALTY = 40;
const SAME_DEITY_BONUS = 20;
const ALLIED_DEITY_BONUS = 15;
const RIVAL_DEITY_PENALTY = 35;
const BOND_BONUS = 20;
const UNFINISHED_AMBITION_BONUS = 15;
const WILLING_THRESHOLD = 10;
const HESITANT_THRESHOLD = -30;
const BASE_NEGOTIATION_DC = 15;
const MIN_NEGOTIATION_DC = 10;
const MAX_NEGOTIATION_DC = 30;
const D20_MIN = 1;
const D20_MAX = 20;
const NEGOTIATION_SHARED_FAITH_BONUS = 4;
const NEGOTIATION_UNFINISHED_BUSINESS_BONUS = 4;
const NEGOTIATION_ATONEMENT_PLEA_BONUS = 2;

const CORPSE_QUESTION_PROMPTS: ReadonlyArray<{
  readonly optionId: string;
  readonly questionId: string;
  readonly label: string;
}> = [
  { optionId: 'ask_who_killed_you', questionId: 'who_killed_you', label: 'Who slew you, and how did you fall?' },
  { optionId: 'ask_last_memory', questionId: 'last_memory', label: 'What do you remember from your final moments?' },
  {
    optionId: 'ask_unfinished_business',
    questionId: 'unfinished_business',
    label: 'What unfinished purpose or warning do you leave behind?'
  }
];

function readArchivedComponent(
  record: Readonly<DeceasedActorArchiveRecord>,
  compType: ComponentType
): Component | undefined {
  return record.archivedComponents[compType];
}

/**
 * Evaluates an archived deceased soul's willingness to accept resurrection from `casterId` using
 * archived `SocialGraph`, `Religion`, `Memory`, `Ambition`, and killer provenance (`M221A`).
 *
 * @param state Readonly GameState.
 * @param casterId Entity ID of the caster calling the soul back.
 * @param deceasedEntityId Original Entity ID of the archived deceased actor.
 * @returns Structured willingness disposition (`'willing' | 'hesitant' | 'refused'`), score, DC, and diegetic reasons.
 */
export function evaluateDeceasedSoulWillingness(
  state: Readonly<GameState>,
  casterId: EntityId,
  deceasedEntityId: EntityId
): DeceasedSoulWillingnessEvaluation {
  const record = getDeceasedActorRecord(state, deceasedEntityId);
  if (!record) {
    return {
      disposition: 'refused',
      score: -100,
      negotiationDc: MAX_NEGOTIATION_DC,
      reasons: ['No soul answers the call.']
    };
  }

  let score = BASE_WILLINGNESS_SCORE;
  const reasons: string[] = [];

  if (record.killerEntityId === casterId) {
    score -= KILLER_PENALTY;
    reasons.push('You were the one who slew them.');
  }

  const archivedGraph = readArchivedComponent(record, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  const edgeToCaster = archivedGraph?.edges[String(casterId)];
  if (edgeToCaster) {
    const affection = edgeToCaster.axes['affection'] ?? 0;
    const loyalty = edgeToCaster.axes['loyalty'] ?? 0;
    const resentment = edgeToCaster.axes['resentment'] ?? 0;
    const modSum = edgeToCaster.opinionModifiers.reduce((acc, m) => acc + m.value * m.stackCount, 0);
    const edgeScore = Math.round(affection * 0.5 + loyalty * 0.4 - resentment * 0.6 + modSum * 0.5);
    score += edgeScore;
    if (edgeToCaster.bonds.length > 0) {
      score += BOND_BONUS;
      reasons.push(`Shares a lasting bond with you (${edgeToCaster.bonds[0]!.bondKind}).`);
    }
    if (edgeScore <= -20) {
      reasons.push('Harbors deep hostility or resentment toward you.');
    } else if (edgeScore >= 20) {
      reasons.push('Trusts you as a steadfast ally.');
    }
  }

  const archivedMemory = readArchivedComponent(record, ComponentType.Memory) as MemoryComponent | undefined;
  if (archivedMemory?.grudges.includes(String(casterId))) {
    score -= GRUDGE_PENALTY;
    reasons.push('Carries an unresolved personal grudge against you.');
  }

  const archivedReligion = readArchivedComponent(record, ComponentType.Religion) as ReligionComponent | undefined;
  const casterReligion = getComponent(state, casterId, ComponentType.Religion) as ReligionComponent | undefined;
  if (archivedReligion && casterReligion) {
    if (archivedReligion.deityOrPatronId === casterReligion.deityOrPatronId) {
      score += SAME_DEITY_BONUS;
      reasons.push('Shares your patron deity.');
    } else {
      const soulDeity = resolveDeityDefinition(state, archivedReligion.deityOrPatronId);
      const polarity = soulDeity
        ? evaluateDeityRelationPolarity(soulDeity, [`deity:${casterReligion.deityOrPatronId}`]).polarity
        : 'neutral';
      if (polarity === 'rival') {
        score -= RIVAL_DEITY_PENALTY;
        reasons.push('Your patron deity is a sworn rival of theirs.');
      } else if (polarity === 'allied') {
        score += ALLIED_DEITY_BONUS;
        reasons.push('Your patron deities stand in alliance.');
      }
    }
  }

  const archivedAmbition = readArchivedComponent(record, ComponentType.Ambition) as AmbitionComponent | undefined;
  if (archivedAmbition && (archivedAmbition.activeAmbitionIds.length > 0 || archivedAmbition.primaryAmbitionId)) {
    score += UNFINISHED_AMBITION_BONUS;
    reasons.push('Still yearns to fulfill unfinished business among the living.');
  }

  const disposition: DeceasedSoulWillingnessDisposition =
    score >= WILLING_THRESHOLD ? 'willing' : score >= HESITANT_THRESHOLD ? 'hesitant' : 'refused';
  const negotiationDc = Math.max(
    MIN_NEGOTIATION_DC,
    Math.min(MAX_NEGOTIATION_DC, BASE_NEGOTIATION_DC + Math.round((WILLING_THRESHOLD - score) / 5))
  );

  return {
    disposition,
    score,
    negotiationDc,
    reasons
  };
}

/**
 * Synthesizes an M205 `DialogueTree` for an active deceased soul dialogue (`corpse_commune`
 * or `resurrection_negotiation`), without spawning any temporary ghost entity on the map.
 *
 * @param state Readonly GameState.
 * @param deceasedEntityId Archived deceased actor EntityId.
 * @param context Transient `DeceasedSoulDialogueContext`.
 * @returns Synthesized `DialogueTree`.
 */
export function buildDeceasedSoulDialogueTree(
  state: Readonly<GameState>,
  deceasedEntityId: EntityId,
  context: DeceasedSoulDialogueContext
): DialogueTree {
  const record = getDeceasedActorRecord(state, deceasedEntityId);
  const soulName = record?.displayName ?? `Fallen Soul #${deceasedEntityId}`;

  if (context.mode === 'corpse_commune') {
    const remaining = Math.max(0, context.questionsRemaining ?? 0);
    const asked = new Set<string>(context.askedQuestionIds ?? []);
    const options: DialogueOption[] = [];

    if (remaining > 0) {
      for (const prompt of CORPSE_QUESTION_PROMPTS) {
        if (asked.has(prompt.questionId)) continue;
        options.push({
          id: prompt.optionId,
          text: `${prompt.label} (${remaining} remaining)`,
          nextNodeId: DECEASED_SOUL_ROOT_NODE_ID,
          consequences: [{ type: 'ask_deceased_corpse_question', questionId: prompt.questionId }]
        });
      }
    }

    options.push({
      id: 'end_commune',
      text: 'Let the corpse return to silence.'
    });

    return {
      id: DECEASED_SOUL_DIALOGUE_ID,
      startNodeId: DECEASED_SOUL_ROOT_NODE_ID,
      nodes: {
        [DECEASED_SOUL_ROOT_NODE_ID]: {
          id: DECEASED_SOUL_ROOT_NODE_ID,
          text:
            remaining > 0
              ? `A pale semblance of memory stirs within ${soulName}'s remains. It can answer ${remaining} more question(s).`
              : `${soulName}'s remains grow cold and silent; the spell's questions are spent.`,
          suppressProceduralHub: true,
          options
        }
      }
    };
  }

  const willingness = evaluateDeceasedSoulWillingness(state, context.casterEntityId, deceasedEntityId);
  const reasonLine = willingness.reasons.length > 0 ? ` (${willingness.reasons.join(' ')})` : '';
  const options: DialogueOption[] = [];

  if (!context.negotiationAttempted && willingness.disposition === 'hesitant') {
    options.push(
      {
        id: 'negotiate_diplomacy',
        text: `Plead earnestly for ${soulName} to return (DC ${willingness.negotiationDc}).`,
        nextNodeId: DECEASED_SOUL_ROOT_NODE_ID,
        consequences: [{ type: 'negotiate_deceased_resurrection', approach: 'diplomacy' }]
      },
      {
        id: 'negotiate_shared_faith',
        text: 'Invoke shared faith and sacred duty.',
        nextNodeId: DECEASED_SOUL_ROOT_NODE_ID,
        consequences: [{ type: 'negotiate_deceased_resurrection', approach: 'shared_faith' }]
      },
      {
        id: 'negotiate_unfinished_business',
        text: 'Remind the soul of unfinished business among the living.',
        nextNodeId: DECEASED_SOUL_ROOT_NODE_ID,
        consequences: [{ type: 'negotiate_deceased_resurrection', approach: 'unfinished_business' }]
      },
      {
        id: 'negotiate_atonement_plea',
        text: 'Swear atonement and ask forgiveness.',
        nextNodeId: DECEASED_SOUL_ROOT_NODE_ID,
        consequences: [{ type: 'negotiate_deceased_resurrection', approach: 'atonement_plea' }]
      }
    );
  }

  options.push({
    id: 'release_soul_call',
    text: 'Release the call and leave the soul in peace.'
  });

  const introText =
    willingness.disposition === 'refused'
      ? `${soulName}'s spirit recoils from your summons and refuses to return.${reasonLine}`
      : `${soulName}'s spirit lingers at the threshold of death, hesitant to accept your call.${reasonLine}`;

  return {
    id: DECEASED_SOUL_DIALOGUE_ID,
    startNodeId: DECEASED_SOUL_ROOT_NODE_ID,
    nodes: {
      [DECEASED_SOUL_ROOT_NODE_ID]: {
        id: DECEASED_SOUL_ROOT_NODE_ID,
        text: introText,
        suppressProceduralHub: true,
        options
      }
    }
  };
}

/**
 * Opens `UIMode.Dialogue` bound to `DECEASED_SOUL_DIALOGUE_ID` for an archived deceased actor.
 *
 * @param state Current immutable GameState.
 * @param deceasedEntityId Archived deceased actor EntityId.
 * @param context Transient `DeceasedSoulDialogueContext`.
 * @returns Updated GameState and success flag.
 */
export function startDeceasedSoulDialogue(
  state: GameState,
  deceasedEntityId: EntityId,
  context: DeceasedSoulDialogueContext
): { readonly state: GameState; readonly started: boolean } {
  const record = getDeceasedActorRecord(state, deceasedEntityId);
  if (!record) {
    return { state, started: false };
  }

  const nextState: GameState = {
    ...state,
    uiMode: UIMode.Dialogue,
    activeDialogue: {
      treeId: DECEASED_SOUL_DIALOGUE_ID,
      currentNodeId: DECEASED_SOUL_ROOT_NODE_ID,
      npcEntityId: deceasedEntityId,
      deceasedSoulContext: context
    }
  };
  return { state: nextState, started: true };
}

/**
 * Processes a `ask_deceased_corpse_question` consequence during a *Speak with Dead* dialogue,
 * decrementing `questionsRemaining`, recording the asked question, and updating `textOverride`.
 *
 * @param state Current GameState inside `UIMode.Dialogue`.
 * @param questionId Canonical corpse question key.
 * @returns Updated GameState.
 */
export function answerDeceasedCorpseQuestion(state: GameState, questionId: string): GameState {
  const active = state.activeDialogue;
  const ctx = active?.deceasedSoulContext;
  if (!active || !ctx || ctx.mode !== 'corpse_commune') return state;

  const remaining = Math.max(0, ctx.questionsRemaining ?? 0);
  if (remaining <= 0) return state;

  const record = getDeceasedActorRecord(state, active.npcEntityId);
  const soulName = record?.displayName ?? `The corpse`;

  let answerText: string;
  if (questionId === 'who_killed_you') {
    const killerName =
      record?.killerEntityId !== undefined
        ? resolveEntityDisplayName(state, record.killerEntityId, `Entity #${record.killerEntityId}`)
        : 'an unseen foe';
    const cause = record?.causeOfDeath ?? 'mortal wounds';
    answerText = `${soulName}'s hollow voice whispers: "I fell to ${killerName} (${cause})."`;
  } else if (questionId === 'last_memory') {
    const archivedMem = record
      ? (readArchivedComponent(record, ComponentType.Memory) as MemoryComponent | undefined)
      : undefined;
    const latestFact =
      archivedMem && archivedMem.facts.length > 0
        ? archivedMem.facts[archivedMem.facts.length - 1]
        : archivedMem && archivedMem.grudges.length > 0
          ? archivedMem.grudges[0]
          : undefined;
    answerText = latestFact
      ? `${soulName} murmurs: "${latestFact}"`
      : `${soulName} whispers only of cold steel and fading light in ${record?.deathAreaId ?? 'this place'}.`;
  } else {
    const archivedAmb = record
      ? (readArchivedComponent(record, ComponentType.Ambition) as AmbitionComponent | undefined)
      : undefined;
    const unfinishedGoal = archivedAmb?.primaryAmbitionId ?? archivedAmb?.activeAmbitionIds[0];
    answerText = unfinishedGoal
      ? `${soulName} rasps: "My purpose remains unfinished: ${unfinishedGoal}."`
      : `${soulName} offers a cryptic silence; nothing further binds the body's imprint.`;
  }

  const nextRemaining = Math.max(0, remaining - 1);
  const nextAsked = Array.from(new Set([...(ctx.askedQuestionIds ?? []), questionId]));
  const nextCtx: DeceasedSoulDialogueContext = {
    ...ctx,
    questionsRemaining: nextRemaining,
    askedQuestionIds: nextAsked
  };

  let nextState: GameState = {
    ...state,
    activeDialogue: {
      ...active,
      textOverride: answerText,
      deceasedSoulContext: nextCtx
    }
  };
  nextState = addMessage(nextState, answerText, MessageLogCategory.System);
  return nextState;
}

/**
 * Processes a `negotiate_deceased_resurrection` consequence during a reluctant-soul dialogue.
 * On success, closes the dialogue and invokes `RulesetContract.onDeceasedSoulAcceptedResurrection`.
 *
 * @param state Current GameState inside `UIMode.Dialogue`.
 * @param approach Persuasion approach selected by the caster.
 * @returns Updated GameState.
 */
export function resolveDeceasedResurrectionNegotiation(
  state: GameState,
  approach: 'diplomacy' | 'shared_faith' | 'unfinished_business' | 'atonement_plea'
): GameState {
  const active = state.activeDialogue;
  const ctx = active?.deceasedSoulContext;
  if (!active || !ctx || ctx.mode !== 'resurrection_negotiation') return state;

  const deceasedId = active.npcEntityId;
  const record = getDeceasedActorRecord(state, deceasedId);
  const soulName = record?.displayName ?? `Soul #${deceasedId}`;
  const willingness = evaluateDeceasedSoulWillingness(state, ctx.casterEntityId, deceasedId);

  let approachBonus = 0;
  if (approach === 'shared_faith') {
    const casterRel = getComponent(state, ctx.casterEntityId, ComponentType.Religion) as ReligionComponent | undefined;
    const soulRel = record
      ? (readArchivedComponent(record, ComponentType.Religion) as ReligionComponent | undefined)
      : undefined;
    if (casterRel && soulRel && casterRel.deityOrPatronId === soulRel.deityOrPatronId) {
      approachBonus += NEGOTIATION_SHARED_FAITH_BONUS;
    }
  } else if (approach === 'unfinished_business') {
    const soulAmb = record
      ? (readArchivedComponent(record, ComponentType.Ambition) as AmbitionComponent | undefined)
      : undefined;
    if (soulAmb && (soulAmb.activeAmbitionIds.length > 0 || soulAmb.primaryAmbitionId)) {
      approachBonus += NEGOTIATION_UNFINISHED_BUSINESS_BONUS;
    }
  } else if (approach === 'atonement_plea' && record?.killerEntityId === ctx.casterEntityId) {
    approachBonus += NEGOTIATION_ATONEMENT_PLEA_BONUS;
  }

  const roll = rng.getUniformInt(D20_MIN, D20_MAX);
  const total = roll + approachBonus;

  if (willingness.disposition !== 'refused' && total >= willingness.negotiationDc) {
    const { activeDialogue: _closed, ...restState } = state;
    let nextState: GameState = {
      ...restState,
      uiMode: UIMode.Game
    };
    nextState = addMessage(
      nextState,
      `${soulName}'s spirit accepts your plea and returns to life!`,
      MessageLogCategory.System
    );
    const ruleset = getActiveRuleset(nextState);
    if (ruleset?.onDeceasedSoulAcceptedResurrection) {
      nextState = ruleset.onDeceasedSoulAcceptedResurrection(nextState, {
        casterEntityId: ctx.casterEntityId,
        deceasedEntityId: deceasedId,
        spellId: ctx.spellId,
        casterLevel: ctx.casterLevel,
        ...(ctx.targetPos !== undefined ? { targetPos: ctx.targetPos } : {})
      });
    }
    return nextState;
  }

  const refusalText = `${soulName}'s spirit rejects your plea (check ${total} vs DC ${willingness.negotiationDc}) and fades back into the afterlife.`;
  let nextState: GameState = {
    ...state,
    activeDialogue: {
      ...active,
      textOverride: refusalText,
      deceasedSoulContext: {
        ...ctx,
        negotiationAttempted: true
      }
    }
  };
  nextState = addMessage(nextState, refusalText, MessageLogCategory.System);
  return nextState;
}
