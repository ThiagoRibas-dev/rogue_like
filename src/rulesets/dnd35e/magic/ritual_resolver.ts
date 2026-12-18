/**
 * @file Performed Ritual Lifecycle & Blood-Bond Vengeance Engine (`ritual_resolver.ts` — Gap 14).
 * Resolves skill-gated, GP/XP-funded party rituals, 24-hour durations from `getTurnsPerDay`,
 * cooperative XP pools, and blood-bond vengeance buffs triggered when a bonded partner dies.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addEntityCurrency } from '../../../systems/currency.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import { advanceWorldTimeBulk } from '../../../systems/world_time_skip.ts';
import { ComponentType, type RulesetDataComponent } from '../../../types/components.types.ts';
import { type EntityId, type GameState, toEntityId } from '../../../types/game-state.types.ts';
import { DND35E_CP_PER_GP } from '../currency.ts';
import { DND35E_RITUAL_TAG } from '../constants/protocol_keys.constants.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { evaluateAndSpendCooperativeDnD35eXp } from '../progression/xp_expenditure.ts';
import type { DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35RitualProfile } from '../types/dnd35e_system.types.ts';

function readDndData(state: Readonly<GameState>, entityId: EntityId): DnD35EntityData | undefined {
  const comp = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  return comp && comp.rulesetId === 'dnd35e' ? (comp.payload as unknown as DnD35EntityData) : undefined;
}

function writeDndData(state: GameState, entityId: EntityId, data: DnD35EntityData): GameState {
  return addComponent(state, entityId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: data as unknown as Readonly<Record<string, unknown>>
  });
}

/** Result of executing a declarative ritual via `executeDeclarativeRitual`. */
export interface RitualExecutionResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly durationTurns: number;
  readonly reason?: string | undefined;
}

/**
 * Validates skill-rank, GP, and cooperative XP gates, advances ritual time, applies 24-hour/timed
 * status buffs (`getTurnsPerDay`), and binds mutual `activeRitualBonds` across blood-bond partners.
 */
export function executeDeclarativeRitual(
  state: GameState,
  leaderId: EntityId,
  profile: DnD35RitualProfile,
  options?: {
    readonly participantIds?: ReadonlyArray<EntityId> | undefined;
    readonly cooperativeXpContributors?:
      ReadonlyArray<{ readonly entityId: EntityId; readonly xpShare: number }> | undefined;
    readonly advanceTime?: boolean | undefined;
  }
): RitualExecutionResult {
  const leaderData = readDndData(state, leaderId);
  if (!leaderData) return { state, success: false, durationTurns: 0, reason: 'Leader lacks actor data.' };

  for (const [skillId, minRanks] of Object.entries(profile.minSkillRanks)) {
    const have = Math.floor(leaderData.skillRanks?.[skillId] ?? 0);
    if (have < minRanks) {
      return {
        state: addMessage(
          state,
          `${profile.name}: Requires ${minRanks} ranks in ${skillId} (have ${have}).`,
          MessageLogCategory.System
        ),
        success: false,
        durationTurns: 0,
        reason: `Requires ${minRanks} ranks in ${skillId}.`
      };
    }
  }

  const participants = Array.from(new Set([leaderId, ...(options?.participantIds ?? [])]));
  if (profile.requiresBloodBondPartners && participants.length < 2) {
    return {
      state: addMessage(state, `${profile.name}: Requires at least 2 bonded participants.`, MessageLogCategory.System),
      success: false,
      durationTurns: 0,
      reason: 'Requires at least 2 bonded participants.'
    };
  }

  const xpContributors = options?.cooperativeXpContributors ?? [{ entityId: leaderId, xpShare: profile.xpCost }];
  const xpSum = xpContributors.reduce((s, c) => s + Math.max(0, Math.floor(c.xpShare)), 0);
  if (xpSum < profile.xpCost) {
    return { state, success: false, durationTurns: 0, reason: `Insufficient ritual XP (${xpSum}/${profile.xpCost}).` };
  }
  if (xpContributors.length > 1 && !profile.cooperativeXpAllowed) {
    return { state, success: false, durationTurns: 0, reason: `${profile.name} does not permit cooperative XP.` };
  }

  const xpDry = evaluateAndSpendCooperativeDnD35eXp(state, xpContributors, profile.name, { dryRun: true });
  if (!xpDry.ok) {
    return {
      state: addMessage(state, xpDry.reason ?? 'Insufficient XP.', MessageLogCategory.System),
      success: false,
      durationTurns: 0,
      reason: xpDry.reason
    };
  }

  let nextState = state;
  if (profile.gpCost > 0) {
    const gpRes = addEntityCurrency(nextState, leaderId, -Math.round(profile.gpCost * DND35E_CP_PER_GP));
    if (!gpRes.success) {
      return {
        state: addMessage(
          state,
          `${profile.name}: Insufficient gold (${profile.gpCost} gp).`,
          MessageLogCategory.System
        ),
        success: false,
        durationTurns: 0,
        reason: 'Insufficient gold.'
      };
    }
    nextState = gpRes.state;
  }
  nextState = evaluateAndSpendCooperativeDnD35eXp(nextState, xpContributors, profile.name, { dryRun: false }).state;

  const turnsPerDay = getTurnsPerDay(nextState);
  if (options?.advanceTime !== false && profile.castTimeMinutes > 0) {
    const castTurns = Math.max(1, Math.round((profile.castTimeMinutes / (24 * 60)) * turnsPerDay));
    nextState = advanceWorldTimeBulk(nextState, castTurns, leaderId).state;
  }

  const durationTurns = Math.max(1, Math.round(turnsPerDay * (profile.durationHours / 24)));
  const expiresAtTurn = nextState.globalTurn + durationTurns;
  const sourcePath = `ritual:${profile.ritualId}`;

  for (const pid of participants) {
    const pData = readDndData(nextState, pid);
    if (!pData) continue;
    const mods: StatModifier[] = profile.grantedModifiers.map((m) => ({
      targetStat: m.target,
      value: m.value,
      bonusType: m.type,
      sourceId: `${profile.ritualId}:${m.id}`,
      sourcePath: `${sourcePath}/${m.id}`,
      origin: 'su',
      ...(m.condition !== undefined ? { condition: m.condition } : {})
    }));
    const cleanedMods = revokeModifiersByPathPrefix(pData.statModifiers ?? [], sourcePath);
    const partnerIds = participants.filter((id) => id !== pid);
    const bondRecord = profile.requiresBloodBondPartners
      ? {
          ritualId: profile.ritualId,
          partnerIds,
          expiresAtTurn,
          ...(profile.vengeanceOnPartnerDeath
            ? {
                vengeanceStatusId: profile.vengeanceOnPartnerDeath.statusId,
                vengeanceDurationRounds: profile.vengeanceOnPartnerDeath.durationRounds,
                vengeanceModifiers: profile.vengeanceOnPartnerDeath.modifiers.map((m) => ({
                  targetStat: m.target,
                  value: m.value,
                  bonusType: m.type,
                  sourceId: `${profile.ritualId}:vengeance:${m.id}`,
                  sourcePath: `${sourcePath}/vengeance/${m.id}`,
                  origin: 'su' as const
                }))
              }
            : {})
        }
      : undefined;

    const existingBonds = (pData.activeRitualBonds ?? []).filter(
      (b) => b.ritualId !== profile.ritualId && b.expiresAtTurn > nextState.globalTurn
    );
    nextState = writeDndData(nextState, pid, {
      ...pData,
      statModifiers: [...cleanedMods, ...mods],
      ...(bondRecord ? { activeRitualBonds: [...existingBonds, bondRecord] } : {})
    });
    nextState = applyStatusEffect(nextState, pid, profile.statusId, durationTurns, leaderId, undefined, {
      displayName: profile.name,
      sourcePath,
      polarity: 'buff',
      replaceExisting: true,
      grantedTags: [
        ...profile.grantedTags,
        ...(profile.requiresBloodBondPartners ? [`${DND35E_RITUAL_TAG.BloodBondPrefix}${profile.ritualId}`] : [])
      ]
    });
  }

  return {
    state: addMessage(
      nextState,
      `${profile.name} completed for ${participants.length} participant(s) (${profile.durationHours}h).`,
      MessageLogCategory.System
    ),
    success: true,
    durationTurns
  };
}

/**
 * Triggers Blood Bond vengeance buffs on surviving ritual partners when `deceasedEntityId` dies.
 */
export function triggerRitualPartnerDeathReactions(state: GameState, deceasedEntityId: EntityId): GameState {
  const deadData = readDndData(state, deceasedEntityId);
  if (!deadData?.activeRitualBonds || deadData.activeRitualBonds.length === 0) return state;

  let nextState = state;
  for (const bond of deadData.activeRitualBonds) {
    if (bond.expiresAtTurn <= nextState.globalTurn || !bond.vengeanceStatusId) continue;
    const vPath = `ritual:${bond.ritualId}/vengeance`;
    for (const rawPartnerId of bond.partnerIds) {
      const partnerId = toEntityId(rawPartnerId);
      const pData = readDndData(nextState, partnerId);
      if (!pData) continue;
      const cleaned = revokeModifiersByPathPrefix(pData.statModifiers ?? [], vPath);
      nextState = writeDndData(nextState, partnerId, {
        ...pData,
        statModifiers: [...cleaned, ...(bond.vengeanceModifiers ?? [])]
      });
      nextState = applyStatusEffect(
        nextState,
        partnerId,
        bond.vengeanceStatusId,
        bond.vengeanceDurationRounds ?? 10,
        deceasedEntityId,
        undefined,
        { displayName: 'Blood Bond Vengeance', sourcePath: vPath, polarity: 'buff', replaceExisting: true }
      );
      nextState = addMessage(
        nextState,
        `Blood Bond Vengeance awakens as a bonded partner falls!`,
        MessageLogCategory.CombatHit
      );
    }
  }
  return nextState;
}
