import {
  DEFAULT_SECONDS_PER_TURN,
  MINUTES_PER_HOUR,
  SECONDS_PER_MINUTE
} from '../../../constants/world_clock.constants.ts';
import { getEntityCurrencyBalance } from '../../../systems/currency.system.ts';
import { executeDowntimeActivity } from '../../../systems/downtime_activity.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import type { KnowledgeItem } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { DND35E_CP_PER_GP } from '../currency.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { resolveActorSkillCheckWithReactions } from './skill_verb_helpers.ts';

const TURNS_PER_MINUTE = SECONDS_PER_MINUTE / DEFAULT_SECONDS_PER_TURN;
const TURNS_PER_HOUR = MINUTES_PER_HOUR * TURNS_PER_MINUTE;

const DECIPHER_STANDARD_DC = 25;
const DECIPHER_EXOTIC_DC = 30;
const DECIPHER_MISHAP_MARGIN = -5;

const FORGERY_MINUTES_PER_D4 = 10;

/** Standard PHB p. 74 Gather Information inquiry DC tiers. */
export type GatherInfoTier = 'general' | 'private' | 'exclusive' | 'secret' | 'unknown';

const GATHER_INFO_DC_BY_TIER: Readonly<Record<GatherInfoTier, number>> = {
  general: 10,
  private: 15,
  exclusive: 20,
  secret: 25,
  unknown: 30
};

/** Common result shape for D&D 3.5e living-world skill tasks. */
export interface LivingWorldSkillResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly checkTotal: number;
  readonly dc: number;
  readonly turnsElapsed: number;
}

/**
 * Resolves a D&D 3.5e **Decipher Script** check (PHB p. 71):
 * DC 20 simple, DC 25 standard unfamiliar script, DC 30 exotic/archaic cipher; failing by 5+ draws a false conclusion.
 */
export function resolveDecipherScriptCheck(
  state: GameState,
  actorId: EntityId,
  options: {
    readonly complexity?: 'simple' | 'standard' | 'exotic' | undefined;
    readonly takeMode?: 'roll' | 'take10' | 'take20' | undefined;
    readonly forcedD20?: number | undefined;
  } = {}
): LivingWorldSkillResult & { readonly falseConclusion: boolean } {
  const complexity = options.complexity ?? 'standard';
  const dc = complexity === 'simple' ? 20 : complexity === 'exotic' ? DECIPHER_EXOTIC_DC : DECIPHER_STANDARD_DC;
  const res = resolveActorSkillCheckWithReactions(
    state,
    actorId,
    'decipher_script',
    dc,
    options.takeMode ?? 'roll',
    ['skill:decipher_script'],
    options.forcedD20
  );
  const falseConclusion = !res.check.success && res.check.totalRoll - dc <= DECIPHER_MISHAP_MARGIN;
  const msg = res.check.success
    ? `[Decipher Script] Interpreted ${complexity} writing (total ${res.check.totalRoll} vs DC ${dc}).`
    : falseConclusion
      ? `[Decipher Script] Misinterpreted ${complexity} writing (total ${res.check.totalRoll} vs DC ${dc}).`
      : `[Decipher Script] Failed to decipher ${complexity} writing (total ${res.check.totalRoll} vs DC ${dc}).`;
  const dt = executeDowntimeActivity(res.state, {
    actorId,
    turnsElapsed: TURNS_PER_MINUTE,
    logMessage: msg
  });
  return {
    state: dt.state,
    success: res.check.success,
    checkTotal: res.check.totalRoll,
    dc,
    turnsElapsed: dt.turnsAdvanced,
    falseConclusion
  };
}

/**
 * Resolves a D&D 3.5e **Forgery** check (PHB p. 74): spends `1d4 x 10` minutes crafting a document
 * and optionally opposes a target examiner's Forgery check (or fixed DC).
 */
export function resolveForgeryCheck(
  state: GameState,
  actorId: EntityId,
  options: {
    readonly examinerId?: EntityId | undefined;
    readonly examinerDc?: number | undefined;
    readonly forcedD20?: number | undefined;
    readonly forcedDurationD4?: number | undefined;
  } = {}
): LivingWorldSkillResult & { readonly documentDc: number } {
  const d4 = options.forcedDurationD4 ?? evaluateDiceExpression('1d4').total;
  const turnsElapsed = d4 * FORGERY_MINUTES_PER_D4 * TURNS_PER_MINUTE;
  const forgerCheck = resolveActorSkillCheckWithReactions(
    state,
    actorId,
    'forgery',
    0,
    'roll',
    ['skill:forgery'],
    options.forcedD20
  );
  let dc = options.examinerDc ?? forgerCheck.check.totalRoll;
  let runningState = forgerCheck.state;
  if (options.examinerId !== undefined && options.examinerDc === undefined) {
    const examinerCheck = resolveActorSkillCheckWithReactions(
      runningState,
      options.examinerId,
      'forgery',
      forgerCheck.check.totalRoll,
      'roll',
      ['skill:forgery']
    );
    runningState = examinerCheck.state;
    dc = examinerCheck.check.totalRoll;
  }
  const success = forgerCheck.check.totalRoll >= dc;
  const dt = executeDowntimeActivity(runningState, {
    actorId,
    turnsElapsed,
    logMessage: `[Forgery] Created forged document (roll ${forgerCheck.check.totalRoll} vs DC ${dc}) in ${d4 * FORGERY_MINUTES_PER_D4} min.`
  });
  return {
    state: dt.state,
    success,
    checkTotal: forgerCheck.check.totalRoll,
    dc,
    turnsElapsed,
    documentDc: forgerCheck.check.totalRoll
  };
}

/**
 * Resolves a D&D 3.5e **Gather Information** check (PHB p. 74): spends `1d4 + 1` hours and `1d10` gp
 * mingling to beat tier DC `10 / 15 / 20 / 25 / 30` and unlock an optional `KnowledgeItem`.
 */
export function resolveGatherInformationCheck(
  state: GameState,
  actorId: EntityId,
  options: {
    readonly tier?: GatherInfoTier | undefined;
    readonly grantedKnowledge?: KnowledgeItem | undefined;
    readonly forcedD20?: number | undefined;
    readonly forcedHours?: number | undefined;
    readonly forcedGpCost?: number | undefined;
  } = {}
): LivingWorldSkillResult & { readonly gpSpent: number } {
  const dc = GATHER_INFO_DC_BY_TIER[options.tier ?? 'general'];
  const hours = options.forcedHours ?? evaluateDiceExpression('1d4+1').total;
  const gpCost = options.forcedGpCost ?? evaluateDiceExpression('1d10').total;
  const requiredCp = gpCost * DND35E_CP_PER_GP;
  if (getEntityCurrencyBalance(state, actorId) < requiredCp) {
    return {
      state: addMessage(
        state,
        `[Gather Information] Insufficient funds (${gpCost} gp required for inquiries).`,
        MessageLogCategory.System
      ),
      success: false,
      checkTotal: 0,
      dc,
      turnsElapsed: 0,
      gpSpent: 0
    };
  }
  const turnsElapsed = hours * TURNS_PER_HOUR;

  const preCheck = resolveActorSkillCheckWithReactions(
    state,
    actorId,
    'gather_information',
    dc,
    'roll',
    ['skill:gather_information'],
    options.forcedD20
  );
  const dt = executeDowntimeActivity(preCheck.state, {
    actorId,
    turnsElapsed,
    currencyDeltaBaseUnits: -requiredCp,
    ...(preCheck.check.success && options.grantedKnowledge !== undefined
      ? { grantKnowledge: options.grantedKnowledge }
      : {}),
    logMessage: preCheck.check.success
      ? `[Gather Information] Uncovered ${options.tier ?? 'general'} intelligence (total ${preCheck.check.totalRoll} vs DC ${dc}) for ${gpCost} gp.`
      : `[Gather Information] Spent ${gpCost} gp over ${hours}h with no breakthrough (total ${preCheck.check.totalRoll} vs DC ${dc}).`
  });
  return {
    state: dt.state,
    success: dt.succeeded && preCheck.check.success,
    checkTotal: preCheck.check.totalRoll,
    dc,
    turnsElapsed: dt.turnsAdvanced,
    gpSpent: dt.succeeded ? gpCost : 0
  };
}

const BARDIC_KNOWLEDGE_DEFAULT_DC = 15;
const BARDIC_KNOWLEDGE_SYNERGY_MIN_RANKS = 5;
const BARDIC_KNOWLEDGE_SYNERGY_BONUS = 2;

/**
 * Resolves a D&D 3.5e **Bardic Knowledge** check (PHB p. 28):
 * `1d20 + bardic_knowledge_level + INT modifier + (+2 synergy if 5+ ranks in Knowledge (history)) + typed skill:bardic_knowledge modifiers`.
 *
 * @param state Current GameState.
 * @param actorId Actor attempting the Bardic Knowledge check.
 * @param options Optional DC (default `15`) and deterministic `forcedD20`.
 * @returns Check outcome including `eligible` flag and total resolved `modifier`.
 */
export function resolveBardicKnowledgeCheck(
  state: GameState,
  actorId: EntityId,
  options: {
    readonly dc?: number | undefined;
    readonly forcedD20?: number | undefined;
  } = {}
): LivingWorldSkillResult & { readonly eligible: boolean; readonly modifier: number } {
  const dc = options.dc ?? BARDIC_KNOWLEDGE_DEFAULT_DC;
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const bkLevel = dag?.dndData.scalingPools?.['bardic_knowledge_level'] ?? 0;
  const eligible = dag !== undefined && (dag.selfTags.includes(DND35E_TRAIT_TAG.BardicKnowledge) || bkLevel > 0);
  if (!eligible || !dag) {
    return {
      state: addMessage(
        state,
        '[Bardic Knowledge] Character lacks the Bardic Knowledge ability.',
        MessageLogCategory.System
      ),
      success: false,
      checkTotal: 0,
      dc,
      turnsElapsed: 0,
      eligible: false,
      modifier: 0
    };
  }
  const intMod = dag.dagResult.effectiveAbilityModifiers.int;
  const historyRanks = Math.max(
    dag.dndData.skillRanks['knowledge_history'] ?? 0,
    dag.dndData.skillRanks['knowledge:history'] ?? 0
  );
  const synergyBonus = historyRanks >= BARDIC_KNOWLEDGE_SYNERGY_MIN_RANKS ? BARDIC_KNOWLEDGE_SYNERGY_BONUS : 0;
  const extraMods = resolveTypedModifiers(
    (dag.statModifiers ?? []).filter((m) => m.targetStat === 'skill:bardic_knowledge'),
    { selfTags: dag.selfTags }
  );
  const modifier = bkLevel + intMod + synergyBonus + extraMods;
  const rolled = rollD20('skill_check', modifier, options.forcedD20);
  const success = rolled.total >= dc;
  const nextState = addMessage(
    state,
    `[Bardic Knowledge] ${success ? 'Recalled lore' : 'Failed to recall lore'} (1d20=${rolled.naturalRoll} + ${modifier} = ${rolled.total} vs DC ${dc}).`,
    MessageLogCategory.System
  );
  return {
    state: nextState,
    success,
    checkTotal: rolled.total,
    dc,
    turnsElapsed: 0,
    eligible: true,
    modifier
  };
}

/**
 * Resolves a Heroes-of-Battle Tactical Advantage Knowledge check (passing `'skill_context:tactical_advantage'`),
 * allowing situational feats such as *Veteran Knowledge* (`+5` on Knowledge (history)) to apply.
 */
export function resolveTacticalAdvantageKnowledgeCheck(
  state: GameState,
  actorId: EntityId,
  options: {
    readonly skillId?: string | undefined;
    readonly dc?: number | undefined;
    readonly takeMode?: 'roll' | 'take10' | 'take20' | undefined;
    readonly forcedD20?: number | undefined;
  } = {}
): LivingWorldSkillResult & { readonly modifier: number } {
  const skillId = options.skillId ?? 'knowledge_history';
  const dc = options.dc ?? BARDIC_KNOWLEDGE_DEFAULT_DC;
  const res = resolveActorSkillCheckWithReactions(
    state,
    actorId,
    skillId,
    dc,
    options.takeMode ?? 'roll',
    ['skill_context:tactical_advantage', `skill:${skillId}`],
    options.forcedD20
  );
  const nextState = addMessage(
    res.state,
    res.check.success
      ? `[Tactical Advantage] Identified battlefield advantage with ${skillId} (total ${res.check.totalRoll} vs DC ${dc}).`
      : `[Tactical Advantage] Failed tactical ${skillId} check (total ${res.check.totalRoll} vs DC ${dc}).`,
    MessageLogCategory.System
  );
  return {
    state: nextState,
    success: res.check.success,
    checkTotal: res.check.totalRoll,
    dc,
    turnsElapsed: 0,
    modifier: res.check.totalModifier
  };
}
