/**
 * @file Unified Declarative Wish / Miracle / Bend Reality / Reality Revision Resolver (`wish_effect_resolver.ts` — Gap 27).
 * Validates option constraints, duplication caps, partial-success policies, and XP debit before
 * delegating option execution to `wish_effect_handlers.ts`.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { runValidatedAction } from '../../../systems/effects/action_transaction.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { applyDnD35eHealingToActor } from '../combat/maneuver_healing.ts';
import { evaluateAndSpendDnD35eXp } from '../progression/xp_expenditure.ts';
import type { AbilityId } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35SystemContent,
  type DnD35WishLikeDescriptor,
  type DnD35WishOption
} from '../types/dnd35e_system.types.ts';
import { resolveWishOptionOutcome } from './wish_effect_handlers.ts';

/** Caller request parameters selecting a wish-like effect option (`Gap 27`). */
export interface WishEffectRequest {
  readonly optionId?: string | undefined;
  readonly targetEntityId?: EntityId | undefined;
  readonly duplicatedId?: string | undefined;
  readonly duplicatedClassId?: string | undefined;
  readonly abilityId?: AbilityId | undefined;
  readonly bonusAmount?: number | undefined;
  readonly linkedTargetIds?: ReadonlyArray<EntityId> | undefined;
  readonly isFreeXpSource?: boolean | undefined;
}

/** Result returned by `executeWishLikeEffect`. */
export interface WishEffectResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly spentXp: number;
  readonly partial: boolean;
  readonly reason?: string | undefined;
}

function pickOption(desc: DnD35WishLikeDescriptor, optionId?: string): DnD35WishOption | undefined {
  const id = optionId ?? desc.defaultOptionId;
  if (id) {
    const exact = desc.options.find((o) => o.optionId === id);
    if (exact) return exact;
  }
  return desc.options[0];
}

function validateDuplicationRequest(
  state: GameState,
  effectName: string,
  descriptor: DnD35WishLikeDescriptor,
  option: DnD35WishOption,
  request: WishEffectRequest | undefined,
  sys: DnD35SystemContent | null | undefined
): WishEffectResult | undefined {
  if (option.kind !== 'duplicate_spell' && option.kind !== 'duplicate_power') return undefined;
  const dupId = request?.duplicatedId;
  const maxLvl = option.maxSpellOrPowerLevel ?? descriptor.maxDuplicatedLevel;
  const fail = (reason: string, msg?: string): WishEffectResult => ({
    state: msg ? addMessage(state, msg, MessageLogCategory.System) : state,
    success: false,
    spentXp: 0,
    partial: false,
    reason
  });
  if (option.kind === 'duplicate_spell') {
    const sp = dupId ? sys?.spells?.[dupId] : undefined;
    if (!dupId || !sp) return fail(`${effectName}: Unknown duplicated spell.`);
    if (descriptor.forbidDuplicateWishLike && sp.wishDescriptor !== undefined) {
      return fail('Cannot duplicate wish-like effect.', `${effectName} cannot duplicate another wish-like effect.`);
    }
    const minLvl = Math.min(sp.level, ...Object.values(sp.levelByClass));
    if (minLvl > maxLvl) {
      return fail('Exceeds duplication level cap.', `${sp.name} (L${minLvl}) exceeds duplication cap (${maxLvl}).`);
    }
    return undefined;
  }
  const pw = dupId ? sys?.psionicPowers?.[dupId] : undefined;
  if (!dupId || !pw) return fail(`${effectName}: Unknown duplicated power.`);
  if (descriptor.forbidDuplicateWishLike && pw.wishDescriptor !== undefined) {
    return fail('Cannot duplicate wish-like effect.', `${effectName} cannot duplicate another wish-like effect.`);
  }
  if (pw.level > maxLvl) {
    return fail('Exceeds duplication level cap.', `${pw.name} (L${pw.level}) exceeds duplication cap (${maxLvl}).`);
  }
  return undefined;
}

/**
 * Resolves a declarative `DnD35WishLikeDescriptor` option (`duplicate_spell`, `duplicate_power`,
 * `inherent_ability_bonus`, `resurrection`, `planar_transit`, `heal_and_cure`, `grant_stat_bundle`,
 * or `restore_spent_xp`) without any content-ID branching.
 */
export function executeWishLikeEffect(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly effectId: string;
  readonly effectName: string;
  readonly descriptor: DnD35WishLikeDescriptor;
  readonly casterOrManifesterLevel: number;
  readonly sourcePath: string;
  readonly request?: WishEffectRequest | undefined;
  readonly duplicateSpell?:
    | ((s: GameState, spellId: string, classId: string) => { readonly state: GameState; readonly success: boolean })
    | undefined;
  readonly duplicatePower?:
    ((s: GameState, powerId: string) => { readonly state: GameState; readonly success: boolean }) | undefined;
}): WishEffectResult {
  const { state, casterId, targetPos, effectName, descriptor, casterOrManifesterLevel, sourcePath, request } = params;
  const sys = getDnD35SystemContent(state.campaign);
  const option = pickOption(descriptor, request?.optionId);
  if (!option) {
    return {
      state,
      success: false,
      spentXp: 0,
      partial: false,
      reason: `${effectName}: No matching wish option defined.`
    };
  }

  const resolvedTargetId =
    request?.targetEntityId ??
    getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetPos.z ?? 0).find((id) =>
      getComponent(state, id, ComponentType.Fighter)
    ) ??
    casterId;
  const xpRequired =
    descriptor.isFreeXpSource || request?.isFreeXpSource ? 0 : Math.max(descriptor.baseXpCost, option.xpCost);

  if (xpRequired > 0) {
    const dryXp = evaluateAndSpendDnD35eXp(state, casterId, xpRequired, effectName, { dryRun: true });
    if (!dryXp.ok) {
      if (descriptor.partialSuccessPolicy === 'best_effort_partial' && option.kind === 'heal_and_cure') {
        const partialHeal = Math.max(1, Math.floor((option.flatHeal ?? 20) / 2));
        const pRes = applyDnD35eHealingToActor(state, resolvedTargetId, partialHeal, { sourceKind: 'spell' });
        return {
          state: addMessage(
            pRes.state,
            `${effectName} delivers a partial blessing (insufficient XP for full effect).`,
            MessageLogCategory.System
          ),
          success: true,
          spentXp: 0,
          partial: true
        };
      }
      return {
        state: addMessage(state, dryXp.reason ?? `${effectName}: Insufficient XP.`, MessageLogCategory.System),
        success: false,
        spentXp: 0,
        partial: false,
        reason: dryXp.reason
      };
    }
  }

  let failureReason: string | undefined;
  let spentXpOut = 0;
  let partialOut = false;

  const tx = runValidatedAction({
    state,
    validate: (cleanState) => {
      const dupValidation = validateDuplicationRequest(cleanState, effectName, descriptor, option, request, sys);
      if (dupValidation) {
        failureReason = dupValidation.reason;
        return { ok: false, state: dupValidation.state };
      }
      return { ok: true, plan: option };
    },
    execute: (cleanState, validOption) => {
      const outcome = resolveWishOptionOutcome({
        state: cleanState,
        casterId,
        resolvedTargetId,
        targetPos,
        effectId: params.effectId,
        effectName,
        option: validOption,
        xpRequired,
        casterOrManifesterLevel,
        sourcePath,
        sys,
        ...(request?.abilityId !== undefined ? { abilityId: request.abilityId } : {}),
        ...(request?.bonusAmount !== undefined ? { bonusAmount: request.bonusAmount } : {}),
        ...(request?.duplicatedId !== undefined ? { duplicatedId: request.duplicatedId } : {}),
        ...(request?.duplicatedClassId !== undefined ? { duplicatedClassId: request.duplicatedClassId } : {}),
        ...(request?.linkedTargetIds !== undefined ? { linkedTargetIds: request.linkedTargetIds } : {}),
        ...(params.duplicateSpell !== undefined ? { duplicateSpell: params.duplicateSpell } : {}),
        ...(params.duplicatePower !== undefined ? { duplicatePower: params.duplicatePower } : {})
      });
      if (!outcome.success) {
        failureReason = outcome.reason;
      } else {
        spentXpOut = outcome.spentXp;
        partialOut = outcome.partial;
      }
      return outcome;
    },
    commit: (executedState) =>
      xpRequired > 0
        ? evaluateAndSpendDnD35eXp(executedState, casterId, xpRequired, effectName, { dryRun: false }).state
        : executedState
  });

  return {
    state: tx.state,
    success: tx.success,
    spentXp: tx.success ? spentXpOut : 0,
    partial: tx.success ? partialOut : false,
    ...(failureReason !== undefined ? { reason: failureReason } : {})
  };
}
