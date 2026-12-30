/**
 * @file Tier 2 Unified Capability Action-Economy Gate (`capability_action_economy.ts`).
 * Single Rule #22 `Validate → Execute → Commit` action-budget gate shared across Spells,
 * Psionic Powers, Martial Maneuvers, and Deck Recovery Actions — including declarative
 * `dual_boost_extra_swift_boost` latch validation and atomic consumption.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { removeStatusEffect } from '../../../systems/status-effect.system.ts';
import { ComponentType, type StatusEffectsComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { collectClassFeaturesUpToLevel } from '../progression.ts';
import {
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides
} from '../progression/ledger_modifiers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Declarative capability action costs validated by `validateCapabilityActionCost`. */
export type CapabilityActionCost = Parameters<typeof consumeActionCostFromBudget>[1];

/** Result returned by non-mutating `validateCapabilityActionCost`. */
export type CapabilityActionCostValidation =
  | { readonly allowed: true; readonly consumedDualBoostLatch: boolean }
  | { readonly allowed: false; readonly shortLabel: string; readonly reason: string };

function hasActiveDualBoostLatch(
  state: Readonly<GameState>,
  actorId: EntityId,
  sysContent: DnD35SystemContent | undefined
): boolean {
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp) return false;
  const dualBoostStatus = statusComp.activeEffects.find(
    (eff) =>
      eff.effectId === DND35E_MANEUVER_KEY.StatusDualBoostActive && (eff.duration > 0 || eff.isPermanent === true)
  );
  if (!dualBoostStatus) return false;

  const dndData = getDnD35EntityData(state, actorId);
  if (sysContent) {
    const classOverrides = collectActiveClassAndDomainRuleOverrides(
      dndData.tracks,
      dndData.selectedAcfs ?? [],
      dndData.domains ?? [],
      sysContent.classes,
      sysContent.domains,
      dndData.suppressedBundleIds ?? []
    );
    const featOverrides = collectActiveFeatRuleOverrides(
      dndData.feats ?? [],
      sysContent.feats,
      dndData.suppressedBundleIds ?? []
    );
    for (const ro of [...classOverrides, ...featOverrides]) {
      if (ro.ruleKey === DND35E_MANEUVER_KEY.RuleDualBoostExtraSwiftBoost && ro.value === true) {
        return true;
      }
    }
    for (const track of dndData.tracks) {
      if (track.levels <= 0) continue;
      const cls = sysContent.classes?.[track.trackId];
      if (!cls) continue;
      const unlockedFeatureIds = collectClassFeaturesUpToLevel(cls, track.levels, dndData.selectedAcfs ?? []);
      for (const featureId of unlockedFeatureIds) {
        if (dndData.suppressedBundleIds?.includes(featureId)) continue;
        const detail = cls.featureDetails?.[featureId];
        if (!detail) continue;
        const pa = detail.resourcePool?.poolAction;
        if (
          pa?.kind === 'status_buff' &&
          pa.statusId === DND35E_MANEUVER_KEY.StatusDualBoostActive &&
          pa.ruleOverrides.some(
            (r) => r.ruleKey === DND35E_MANEUVER_KEY.RuleDualBoostExtraSwiftBoost && r.value === true
          )
        ) {
          return true;
        }
      }
    }
  }
  return dualBoostStatus.grantedTags?.includes(DND35E_MANEUVER_KEY.RuleDualBoostExtraSwiftBoost) ?? false;
}

/**
 * Rule #22 Read-Only Validation Phase: verifies that `actorId` can afford `actionCost` without mutating
 * state, honoring declarative `dual_boost_extra_swift_boost` when initiating a second swift Boost maneuver.
 *
 * @param state Clean pre-execution `GameState`.
 * @param actorId Actor paying the action cost.
 * @param actionCost Action economy pip required.
 * @param options Optional skip flag, semantic `effectTags`, and `sysContent`.
 * @returns Validation decision + whether the extra swift Boost latch (`dual_boost_active`) will be consumed on commit.
 */
export function validateCapabilityActionCost(
  state: GameState,
  actorId: EntityId,
  actionCost: CapabilityActionCost,
  options?: {
    readonly skipActionBudgetCheck?: boolean | undefined;
    readonly effectTags?: ReadonlyArray<string> | undefined;
    readonly sysContent?: DnD35SystemContent | undefined;
  }
): CapabilityActionCostValidation {
  if (options?.skipActionBudgetCheck === true || actionCost === 'free' || actionCost === 'none') {
    return { allowed: true, consumedDualBoostLatch: false };
  }

  const dndData = getDnD35EntityData(state, actorId);
  const budget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, actorId);
  const check = consumeActionCostFromBudget(budget, actionCost, { allowFiveFootStepBeforeFullRound: true });
  if (check.allowed) {
    return { allowed: true, consumedDualBoostLatch: false };
  }

  if (
    (actionCost === 'swift' || actionCost === 'immediate') &&
    options?.effectTags?.includes('maneuver:boost') === true &&
    hasActiveDualBoostLatch(state, actorId, options.sysContent)
  ) {
    return { allowed: true, consumedDualBoostLatch: true };
  }

  return {
    allowed: false,
    shortLabel: check.shortLabel ?? 'No Action',
    reason: check.reason ?? `No ${actionCost} action remaining this round.`
  };
}

/**
 * Rule #22 Commit Phase: deducts `actionCost` from `actorId`'s round `DnD35ActionBudget` (or consumes the
 * active `dual_boost_active` latch when waived via `Dual Boost`) strictly after execution succeeds.
 *
 * @param state Post-execution `GameState`.
 * @param actorId Actor committing the action cost.
 * @param actionCost Action economy pip to spend.
 * @param options Optional skip flag and `consumedDualBoostLatch` flag from `validateCapabilityActionCost`.
 * @returns Updated `GameState`.
 */
export function commitCapabilityActionCost(
  state: GameState,
  actorId: EntityId,
  actionCost: CapabilityActionCost,
  options?: {
    readonly skipActionBudgetCheck?: boolean | undefined;
    readonly consumedDualBoostLatch?: boolean | undefined;
  }
): GameState {
  if (options?.skipActionBudgetCheck === true || actionCost === 'free' || actionCost === 'none') {
    return state;
  }

  if (options?.consumedDualBoostLatch === true) {
    let nextState = removeStatusEffect(state, actorId, DND35E_MANEUVER_KEY.StatusDualBoostActive);
    const liveDnd = getDnD35EntityData(nextState, actorId);
    if (liveDnd.actionBudget && liveDnd.actionBudget.hasActedThisRound !== true) {
      nextState = setDnD35EntityData(nextState, actorId, {
        ...liveDnd,
        actionBudget: { ...liveDnd.actionBudget, hasActedThisRound: true }
      });
    }
    return nextState;
  }

  const liveDnd = getDnD35EntityData(state, actorId);
  const liveBudget = liveDnd.actionBudget ?? hydrateEntityRoundActionBudget(state, actorId);
  const commitRes = consumeActionCostFromBudget(liveBudget, actionCost, { allowFiveFootStepBeforeFullRound: true });
  return setDnD35EntityData(state, actorId, {
    ...liveDnd,
    actionBudget: commitRes.allowed ? commitRes.budget : liveBudget
  });
}
