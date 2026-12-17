import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { ComponentType, type KnowledgeItem, type MemoryComponent } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { recordCrimeBounty, type RecordCrimeBountyInput } from './crime.system.ts';
import { addEntityCurrency } from './currency.system.ts';
import { applySatiationGain } from './hunger.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { advanceWorldTimeBulk } from './world_time_skip.ts';

/** Input specification for a generic multi-turn downtime activity in Tier-1 Console. */
export interface DowntimeActivitySpec {
  readonly actorId: EntityId;
  readonly turnsElapsed: number;
  readonly currencyDeltaBaseUnits?: number | undefined;
  readonly satiationDelta?: number | undefined;
  readonly grantKnowledge?: KnowledgeItem | undefined;
  readonly crimeOffense?: RecordCrimeBountyInput | undefined;
  readonly logMessage?: string | undefined;
  readonly playerId?: EntityId | undefined;
}

/** Result returned by {@link executeDowntimeActivity}. */
export interface DowntimeActivityResult {
  readonly state: GameState;
  readonly succeeded: boolean;
  readonly turnsAdvanced: number;
  readonly interruptedReason?: string | undefined;
  readonly newCurrencyBalance?: number | undefined;
  readonly bountyRecorded: boolean;
}

/**
 * Executes a ruleset-agnostic downtime activity atomically across Console primitives:
 * validates and applies optional currency cost/reward, advances elapsed world time via
 * `advanceWorldTimeBulk`, applies optional foraging/nourishment satiation gain, stores
 * any discovered `KnowledgeItem` on `MemoryComponent`, and optionally files a witnessed
 * crime bounty before emitting a Chronicle message.
 *
 * @param state Current immutable `GameState`.
 * @param spec Downtime activity parameters (turns, currency, satiation, knowledge, crime, log).
 * @returns Updated state and atomic execution outcome.
 */
export function executeDowntimeActivity(state: GameState, spec: DowntimeActivitySpec): DowntimeActivityResult {
  let nextState = state;
  let newCurrencyBalance: number | undefined;

  if (spec.currencyDeltaBaseUnits !== undefined && spec.currencyDeltaBaseUnits < 0) {
    const debit = addEntityCurrency(nextState, spec.actorId, spec.currencyDeltaBaseUnits);
    if (!debit.success) {
      return {
        state,
        succeeded: false,
        turnsAdvanced: 0,
        bountyRecorded: false
      };
    }
    nextState = debit.state;
    newCurrencyBalance = debit.balance;
  }

  const turnsToAdvance = Math.max(0, Math.floor(spec.turnsElapsed));
  let turnsAdvanced = 0;
  let interruptedReason: string | undefined;
  if (turnsToAdvance > 0) {
    const timeRes = advanceWorldTimeBulk(nextState, turnsToAdvance, spec.playerId);
    nextState = timeRes.state;
    turnsAdvanced = timeRes.turnsAdvanced;
    interruptedReason = timeRes.interruptedReason;
    if (interruptedReason !== undefined) {
      return {
        state: nextState,
        succeeded: false,
        turnsAdvanced,
        interruptedReason,
        ...(newCurrencyBalance !== undefined ? { newCurrencyBalance } : {}),
        bountyRecorded: false
      };
    }
  }

  if (spec.currencyDeltaBaseUnits !== undefined && spec.currencyDeltaBaseUnits > 0) {
    const credit = addEntityCurrency(nextState, spec.actorId, spec.currencyDeltaBaseUnits);
    if (credit.success) {
      nextState = credit.state;
      newCurrencyBalance = credit.balance;
    }
  }

  if (spec.satiationDelta !== undefined && spec.satiationDelta !== 0) {
    nextState = applySatiationGain(nextState, spec.actorId, spec.satiationDelta).state;
  }

  if (spec.grantKnowledge !== undefined) {
    const memory = getComponent(nextState, spec.actorId, ComponentType.Memory) as MemoryComponent | undefined;
    if (memory) {
      nextState = addComponent(nextState, spec.actorId, {
        ...memory,
        knowledge: {
          ...memory.knowledge,
          [spec.grantKnowledge.id]: spec.grantKnowledge
        }
      });
    }
  }

  let bountyRecorded = false;
  if (spec.crimeOffense !== undefined) {
    const crimeRes = recordCrimeBounty(nextState, spec.crimeOffense);
    nextState = crimeRes.state;
    bountyRecorded = crimeRes.recorded;
  }

  if (spec.logMessage !== undefined && spec.logMessage.length > 0) {
    nextState = addMessage(nextState, spec.logMessage, MessageLogCategory.System);
  }

  return {
    state: nextState,
    succeeded: interruptedReason === undefined,
    turnsAdvanced,
    ...(interruptedReason !== undefined ? { interruptedReason } : {}),
    ...(newCurrencyBalance !== undefined ? { newCurrencyBalance } : {}),
    bountyRecorded
  };
}
