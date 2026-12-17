/**
 * @file D&D 3.5e Canonical XP Expenditure & Level-Floor SPOC (`B3.2`).
 * Enforces the SRD rule (PHB p. 174 / DMG p. 282) that spending XP for costly spells,
 * rituals, or item crafting can never reduce a character below the minimum XP required
 * for their current character level.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { aggregateProgressionChassis, computeXpThresholdForLevel } from '../progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';

/** Structured result of cooperative N-contributor XP validation and expenditure (`Gap 14`). */
export interface DnD35CooperativeXpExpenditureResult {
  readonly state: GameState;
  readonly ok: boolean;
  readonly totalSpentXp: number;
  readonly failedEntityId?: EntityId | undefined;
  readonly reason?: string | undefined;
}

/** Structured result of validating or spending XP against an actor's current-level XP floor. */
export interface DnD35XpExpenditureResult {
  readonly state: GameState;
  readonly ok: boolean;
  readonly currentXp: number;
  readonly levelFloorXp: number;
  readonly spentXp: number;
  readonly reason?: string | undefined;
}

/**
 * Resolves the minimum XP floor for `actorId`'s current effective character level (ECL)
 * so XP costs cannot cause a level drop.
 *
 * @param state Readonly GameState.
 * @param actorId Actor entity ID.
 * @returns Minimum XP threshold required to maintain the actor's current level.
 */
function resolveDnD35eActorXpLevelFloor(state: Readonly<GameState>, actorId: EntityId): number {
  const dndData = getDnD35EntityData(state, actorId);
  const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  const chassis = aggregateProgressionChassis(dndData.tracks, 0, dndData.levelAdjustment ?? 0);
  const effectiveLevel = Math.max(1, chassis.ecl > 0 ? chassis.ecl : (fighter?.level ?? 1));
  return computeXpThresholdForLevel(effectiveLevel);
}

/**
 * Validates and (when `options.dryRun !== true`) atomically deducts `xpCost` from `actorId`'s
 * `FighterComponent.xp`, refusing any expenditure that would drop XP below the actor's
 * current-level XP floor.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor paying the XP cost.
 * @param xpCost Non-negative integer XP cost.
 * @param reasonLabel Human-readable action/spell/craft label for messages.
 * @param options Optional `{ dryRun?: boolean }` flag.
 * @returns Structured `DnD35XpExpenditureResult`.
 */
export function evaluateAndSpendDnD35eXp(
  state: GameState,
  actorId: EntityId,
  xpCost: number,
  reasonLabel: string,
  options?: { readonly dryRun?: boolean | undefined }
): DnD35XpExpenditureResult {
  const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  const currentXp = fighter?.xp ?? 0;
  const levelFloorXp = resolveDnD35eActorXpLevelFloor(state, actorId);

  if (xpCost <= 0) {
    return {
      state,
      ok: true,
      currentXp,
      levelFloorXp,
      spentXp: 0
    };
  }

  if (!fighter) {
    return {
      state,
      ok: false,
      currentXp,
      levelFloorXp,
      spentXp: 0,
      reason: `${reasonLabel} requires ${xpCost} XP, but actor has no XP progression.`
    };
  }

  const spendableXp = Math.max(0, currentXp - levelFloorXp);
  if (currentXp - xpCost < levelFloorXp) {
    return {
      state,
      ok: false,
      currentXp,
      levelFloorXp,
      spentXp: 0,
      reason: `${reasonLabel} requires ${xpCost} XP above your level floor (${spendableXp} spare XP available).`
    };
  }

  if (options?.dryRun === true) {
    return {
      state,
      ok: true,
      currentXp,
      levelFloorXp,
      spentXp: xpCost
    };
  }

  let nextState = addComponent(state, actorId, {
    ...fighter,
    xp: currentXp - xpCost
  });
  const updatedDnd = getDnD35EntityData(nextState, actorId);
  const prevSummary = updatedDnd.xpExpenditureSummary ?? { totalSpentXp: 0, restorableSpentXp: 0 };
  nextState = setDnD35EntityData(nextState, actorId, {
    ...updatedDnd,
    xpExpenditureSummary: {
      totalSpentXp: prevSummary.totalSpentXp + xpCost,
      restorableSpentXp: prevSummary.restorableSpentXp + xpCost
    }
  });
  nextState = addMessage(nextState, `${reasonLabel} expends ${xpCost} XP.`, MessageLogCategory.System);

  return {
    state: nextState,
    ok: true,
    currentXp,
    levelFloorXp,
    spentXp: xpCost
  };
}

/**
 * Validates all N contributors via dry-run against each contributor's level XP floor FIRST;
 * if any contributor fails, aborts cleanly without deducting XP from anyone (`Gap 14`).
 */
export function evaluateAndSpendCooperativeDnD35eXp(
  state: GameState,
  contributors: ReadonlyArray<{ readonly entityId: EntityId; readonly xpShare: number }>,
  reasonLabel: string,
  options?: { readonly dryRun?: boolean | undefined }
): DnD35CooperativeXpExpenditureResult {
  let plannedTotal = 0;
  for (const contrib of contributors) {
    const share = Math.max(0, Math.floor(contrib.xpShare));
    const check = evaluateAndSpendDnD35eXp(state, contrib.entityId, share, reasonLabel, { dryRun: true });
    if (!check.ok) {
      return {
        state,
        ok: false,
        totalSpentXp: 0,
        failedEntityId: contrib.entityId,
        reason: check.reason
      };
    }
    plannedTotal += share;
  }

  if (options?.dryRun === true || plannedTotal <= 0) {
    return { state, ok: true, totalSpentXp: plannedTotal };
  }

  let nextState = state;
  for (const contrib of contributors) {
    const share = Math.max(0, Math.floor(contrib.xpShare));
    if (share <= 0) continue;
    nextState = evaluateAndSpendDnD35eXp(nextState, contrib.entityId, share, reasonLabel, { dryRun: false }).state;
  }
  return { state: nextState, ok: true, totalSpentXp: plannedTotal };
}

/**
 * Restores previously spent XP (capped by `xpExpenditureSummary.restorableSpentXp`), strictly isolated
 * from HP healing and level drain recovery (`Gap 24`, wired in `221C-C`).
 * @public-api
 */
export function restoreSpentDnD35eXp(
  state: GameState,
  actorId: EntityId,
  maxRestoreXp: number,
  reasonLabel: string
): { readonly state: GameState; readonly restoredXp: number } {
  const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  const dndData = getDnD35EntityData(state, actorId);
  const summary = dndData.xpExpenditureSummary;
  if (!fighter || !summary || summary.restorableSpentXp <= 0 || maxRestoreXp <= 0) {
    return { state, restoredXp: 0 };
  }
  const restoredXp = Math.min(Math.floor(maxRestoreXp), summary.restorableSpentXp);
  let nextState = addComponent(state, actorId, { ...fighter, xp: fighter.xp + restoredXp });
  nextState = setDnD35EntityData(nextState, actorId, {
    ...dndData,
    xpExpenditureSummary: {
      ...summary,
      restorableSpentXp: Math.max(0, summary.restorableSpentXp - restoredXp)
    }
  });
  nextState = addMessage(nextState, `${reasonLabel} restores ${restoredXp} spent XP.`, MessageLogCategory.System);
  return { state: nextState, restoredXp };
}
