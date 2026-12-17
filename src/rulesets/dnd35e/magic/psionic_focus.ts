/**
 * @file Leaf XPH Psionic Focus State Economizer (`psionic_focus.ts` — Gap 15).
 * Manages `psionic_focus` pools (`initialCurrent: 0`), permanent `status:psionically_focused`
 * projection, Concentration DC 20 focus gain, expenditure, and zero-PP/sleep focus drop.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect, removeStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ResourcePoolComponent,
  type RulesetDataComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { DND35E_PSIONICS_KEY, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';

function readDnd(state: Readonly<GameState>, entityId: EntityId): DnD35EntityData | undefined {
  const c = getComponent(state as GameState, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  return c?.rulesetId === 'dnd35e' ? (c.payload as unknown as DnD35EntityData) : undefined;
}

function writeDnd(state: GameState, entityId: EntityId, data: DnD35EntityData): GameState {
  return addComponent(state, entityId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: data as unknown as Readonly<Record<string, unknown>>
  });
}

/** Synchronizes `'psionically_focused'` status (`status:psionically_focused`) with `psionic_focus` pool. */
export function syncPsionicFocusStatus(state: GameState, actorId: EntityId): GameState {
  const pools = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const focusCount = pools?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current ?? 0;
  if (focusCount > 0) {
    return applyStatusEffect(state, actorId, DND35E_PSIONICS_KEY.PsionicFocusStatusId, -1, actorId, undefined, {
      displayName: 'Psionically Focused',
      isPermanent: true,
      polarity: 'buff',
      replaceExisting: true,
      grantedTags: [DND35E_PSIONICS_KEY.TagPsionicallyFocused],
      casterLevel: focusCount
    });
  }
  return removeStatusEffect(state, actorId, DND35E_PSIONICS_KEY.PsionicFocusStatusId);
}

/** Attempts to gain 1 Psionic Focus via Concentration check vs DC 20 (requires `power_points >= 1`). */
export function gainPsionicFocus(
  state: GameState,
  actorId: EntityId,
  options?: {
    readonly concentrationDc?: number | undefined;
    readonly forcedRoll?: number | undefined;
    readonly take10?: boolean | undefined;
    readonly skipActionCost?: boolean | undefined;
    readonly actionCost?: 'standard' | 'move' | 'full_round' | 'swift' | 'immediate' | 'free' | 'none' | undefined;
  }
): { readonly state: GameState; readonly success: boolean; readonly totalCheck: number } {
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const ppCurrent = poolComp?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current ?? 0;
  const focusEntry = poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId];
  const dndData = readDnd(state, actorId);
  if (!dndData || !focusEntry || focusEntry.max <= 0) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Not Psionic',
        logMessage: 'Psionic Focus requires a psionic reserve.'
      }),
      success: false,
      totalCheck: 0
    };
  }
  if (ppCurrent < 1) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: '0 Power Points',
        logMessage: 'Cannot gain Psionic Focus with 0 Power Points remaining.'
      }),
      success: false,
      totalCheck: 0
    };
  }
  if (focusEntry.current >= focusEntry.max) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Focus Full',
        logMessage: `Already holding maximum Psionic Focus (${focusEntry.current}/${focusEntry.max}).`
      }),
      success: false,
      totalCheck: 0
    };
  }

  let nextState = state;
  const cost = options?.actionCost ?? focusEntry.actionCost ?? 'full_round';
  if (options?.skipActionCost !== true && dndData.actionBudget) {
    const budgetRes = consumeActionCostFromBudget(dndData.actionBudget, cost);
    if (!budgetRes.allowed) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: budgetRes.shortLabel ?? 'No Action',
          logMessage: budgetRes.reason ?? `Gaining Psionic Focus requires a ${cost} action.`
        }),
        success: false,
        totalCheck: 0
      };
    }
    nextState = writeDnd(nextState, actorId, { ...dndData, actionBudget: budgetRes.budget });
  }

  const conScore = computeEffectiveAbilityScore(dndData.abilityScores.con);
  const conMod = conScore === null ? 0 : computeAbilityModifier(conScore);
  const ranks = dndData.skillRanks['concentration'] ?? 0;
  const modBonus = resolveTypedModifiers(
    (dndData.statModifiers ?? []).filter(
      (m) => m.targetStat === DND35E_STAT_TARGET.SkillConcentration || m.targetStat === DND35E_STAT_TARGET.SkillAll
    )
  );
  const skillMod = ranks + conMod + modBonus;
  const dc = options?.concentrationDc ?? 20;
  const rollRes =
    options?.forcedRoll !== undefined
      ? rollD20(DND35E_STAT_TARGET.SkillCheck, skillMod, options.forcedRoll)
      : options?.take10 === true
        ? { naturalRoll: 10, total: 10 + skillMod }
        : rollD20(DND35E_STAT_TARGET.SkillCheck, skillMod);
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Manifester');
  if (rollRes.total < dc) {
    return {
      state: addMessage(
        nextState,
        `${actorName} fails Concentration (${rollRes.total} vs DC ${dc}) to gain Psionic Focus.`,
        MessageLogCategory.CombatMiss
      ),
      success: false,
      totalCheck: rollRes.total
    };
  }

  const latestPools = getComponent(nextState, actorId, ComponentType.ResourcePool) as ResourcePoolComponent;
  const latestFocus = latestPools.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]!;
  nextState = addComponent(nextState, actorId, {
    ...latestPools,
    pools: {
      ...latestPools.pools,
      [DND35E_PSIONICS_KEY.PsionicFocusPoolId]: {
        ...latestFocus,
        current: Math.min(latestFocus.max, latestFocus.current + 1)
      }
    }
  });
  nextState = syncPsionicFocusStatus(nextState, actorId);
  return {
    state: addMessage(
      nextState,
      `${actorName} attains Psionic Focus (Concentration ${rollRes.total} vs DC ${dc}).`,
      MessageLogCategory.System
    ),
    success: true,
    totalCheck: rollRes.total
  };
}

/** Atomically expends `count` Psionic Focus charge(s) and synchronizes `status:psionically_focused`. */
export function expendPsionicFocus(
  state: GameState,
  actorId: EntityId,
  count = 1
): { readonly state: GameState; readonly success: boolean } {
  if (count <= 0) return { state, success: true };
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const entry = poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId];
  if (!poolComp || !entry || entry.current < count) return { state, success: false };
  const nextState = addComponent(state, actorId, {
    ...poolComp,
    pools: {
      ...poolComp.pools,
      [DND35E_PSIONICS_KEY.PsionicFocusPoolId]: { ...entry, current: Math.max(0, entry.current - count) }
    }
  });
  return { state: syncPsionicFocusStatus(nextState, actorId), success: true };
}

/** Clears Psionic Focus if `power_points <= 0` or unconditionally when sleeping/unconscious. */
export function clearPsionicFocusOnZeroPpOrSleep(
  state: GameState,
  actorId: EntityId,
  reason: 'zero_pp_check' | 'sleep' | 'unconscious' = 'zero_pp_check'
): GameState {
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const ppCurrent = poolComp?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current ?? 0;
  const focus = poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId];
  if (!poolComp || !focus || focus.current <= 0) return syncPsionicFocusStatus(state, actorId);
  if (reason === 'zero_pp_check' && ppCurrent > 0) return state;

  let nextState = addComponent(state, actorId, {
    ...poolComp,
    pools: { ...poolComp.pools, [DND35E_PSIONICS_KEY.PsionicFocusPoolId]: { ...focus, current: 0 } }
  });
  nextState = syncPsionicFocusStatus(nextState, actorId);
  return addMessage(
    nextState,
    `${resolveEntityDisplayName(nextState, actorId, 'Manifester')} loses Psionic Focus (${reason === 'zero_pp_check' ? '0 Power Points remaining' : reason}).`,
    MessageLogCategory.System
  );
}
