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
import { DND35E_CP_PER_GP } from '../currency.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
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
