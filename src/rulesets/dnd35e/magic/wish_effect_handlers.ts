/**
 * @file Leaf Wish-like outcome handlers (`wish_effect_handlers.ts` — Gap 27).
 * Extracted from `wish_effect_resolver.ts` for modular per-option resolution.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { applyDnD35eHealingToActor } from '../combat/maneuver_healing.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { restoreSpentDnD35eXp } from '../progression/xp_expenditure.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { AbilityId, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent, DnD35WishOption } from '../types/dnd35e_system.types.ts';
import { executePlanarTransitEffect } from './planar_transit_resolver.ts';
import { resolveDnD35eResurrectionUnit } from './resurrection_resolver.ts';

const MAX_CUMULATIVE_INHERENT_BONUS = 5;

/** Caller parameters forwarded into `resolveWishOptionOutcome`. */
export interface WishHandlerExecutionParams {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly resolvedTargetId: EntityId;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly effectId: string;
  readonly effectName: string;
  readonly option: DnD35WishOption;
  readonly xpRequired: number;
  readonly casterOrManifesterLevel: number;
  readonly sourcePath: string;
  readonly sys: DnD35SystemContent | null | undefined;
  readonly abilityId?: AbilityId | undefined;
  readonly bonusAmount?: number | undefined;
  readonly duplicatedId?: string | undefined;
  readonly duplicatedClassId?: string | undefined;
  readonly linkedTargetIds?: ReadonlyArray<EntityId> | undefined;
  readonly duplicateSpell?:
    | ((s: GameState, spellId: string, classId: string) => { readonly state: GameState; readonly success: boolean })
    | undefined;
  readonly duplicatePower?:
    ((s: GameState, powerId: string) => { readonly state: GameState; readonly success: boolean }) | undefined;
}

/** Dispatches a validated `DnD35WishOption` after XP debit. */
export function resolveWishOptionOutcome(params: WishHandlerExecutionParams): {
  readonly state: GameState;
  readonly success: boolean;
  readonly spentXp: number;
  readonly partial: boolean;
  readonly reason?: string | undefined;
} {
  let nextState = params.state;
  const { casterId, resolvedTargetId, targetPos, effectName, option, xpRequired, sourcePath, sys } = params;

  switch (option.kind) {
    case 'duplicate_spell': {
      const dupRes = params.duplicateSpell?.(nextState, params.duplicatedId!, params.duplicatedClassId ?? 'wizard');
      if (!dupRes?.success) {
        return {
          state: nextState,
          success: false,
          spentXp: xpRequired,
          partial: false,
          reason: 'Spell duplication failed.'
        };
      }
      return { state: dupRes.state, success: true, spentXp: xpRequired, partial: false };
    }
    case 'duplicate_power': {
      const dupRes = params.duplicatePower?.(nextState, params.duplicatedId!);
      if (!dupRes?.success) {
        return {
          state: nextState,
          success: false,
          spentXp: xpRequired,
          partial: false,
          reason: 'Power duplication failed.'
        };
      }
      return { state: dupRes.state, success: true, spentXp: xpRequired, partial: false };
    }
    case 'inherent_ability_bonus': {
      const abId = params.abilityId ?? 'str';
      const tgtDnd = getDnD35EntityData(nextState, resolvedTargetId);
      const ab = tgtDnd.abilityScores[abId];
      if (!ab || ab.base === null) {
        return {
          state: nextState,
          success: false,
          spentXp: xpRequired,
          partial: false,
          reason: 'Target lacks that ability score.'
        };
      }
      const cap = Math.min(MAX_CUMULATIVE_INHERENT_BONUS, option.inherentCapTotal);
      const nextInherent = Math.min(cap, ab.inherentBonus + Math.max(1, params.bonusAmount ?? 1));
      nextState = setDnD35EntityData(nextState, resolvedTargetId, {
        ...tgtDnd,
        abilityScores: { ...tgtDnd.abilityScores, [abId]: { ...ab, inherentBonus: nextInherent } }
      });
      return {
        state: addMessage(
          nextState,
          `${effectName} elevates ${abId.toUpperCase()} inherent bonus to +${nextInherent}.`,
          MessageLogCategory.System
        ),
        success: true,
        spentXp: xpRequired,
        partial: false
      };
    }
    case 'resurrection': {
      const dummySpell = sys?.spells?.[params.effectId] ?? Object.values(sys?.spells ?? {})[0];
      if (!dummySpell) return { state: nextState, success: false, spentXp: xpRequired, partial: false };
      nextState = resolveDnD35eResurrectionUnit({
        state: nextState,
        casterId,
        casterLevel: params.casterOrManifesterLevel,
        targetPos,
        targetEntityId: resolvedTargetId,
        spell: dummySpell,
        unit: {
          unitId: `${params.effectId}_revive`,
          targetRole: 'primary_target',
          type: 'resurrection',
          maxDeadYearsPerCl: 10,
          requiresIntactCorpse: false,
          requiresAnyRemains: false,
          levelLoss: 0,
          level1ConLoss: 0,
          restoredHpPolicy: 'full',
          excludedCreatureTypes: ['construct', 'undead'],
          excludedCausesOfDeath: ['old_age'],
          allowNonNativeOutsiders: true,
          bypassWillingnessCheck: false
        }
      });
      return { state: nextState, success: true, spentXp: xpRequired, partial: false };
    }
    case 'planar_transit': {
      const transitDesc = option.planarTransit ?? {
        transitKind: 'long_range_teleport',
        endsCasterTurnAfterTransit: false,
        createSilverCord: false,
        gestationDays: 0,
        linkedWillingMaxTargets: 4
      };
      const tr = executePlanarTransitEffect({
        state: nextState,
        casterId,
        targetId: resolvedTargetId,
        targetPos,
        effectId: params.effectId,
        effectName,
        descriptor: transitDesc,
        casterOrManifesterLevel: params.casterOrManifesterLevel,
        sourcePath,
        ...(params.linkedTargetIds !== undefined ? { linkedTargetIds: params.linkedTargetIds } : {})
      });
      return { state: tr.state, success: tr.success, spentXp: xpRequired, partial: false };
    }
    case 'heal_and_cure': {
      const fighter = getComponent(nextState, resolvedTargetId, ComponentType.Fighter) as FighterComponent | undefined;
      const healAmt = option.flatHeal ?? Math.max(10, fighter?.maxHp ?? 50);
      nextState = applyDnD35eHealingToActor(nextState, resolvedTargetId, healAmt, {
        sourceKind: 'spell',
        spellSubschool: 'healing'
      }).state;
      if (option.cureConditionIds.length > 0) {
        const curDnd = getDnD35EntityData(nextState, resolvedTargetId);
        const cureSet = new Set(option.cureConditionIds);
        nextState = setDnD35EntityData(nextState, resolvedTargetId, {
          ...curDnd,
          conditions: curDnd.conditions.filter((c) => !cureSet.has(c))
        });
      }
      return {
        state: addMessage(
          nextState,
          `${effectName} restores ${healAmt} HP and purges afflictions.`,
          MessageLogCategory.System
        ),
        success: true,
        spentXp: xpRequired,
        partial: false
      };
    }
    case 'grant_stat_bundle': {
      const tgtDnd = getDnD35EntityData(nextState, resolvedTargetId);
      const mods: StatModifier[] = option.grantedModifiers.map((m) => ({
        targetStat: m.target,
        value: m.value,
        bonusType: m.type,
        sourceId: `${params.effectId}:${m.id}`,
        sourcePath: `${sourcePath}/${m.id}`,
        origin: 'su'
      }));
      nextState = setDnD35EntityData(nextState, resolvedTargetId, {
        ...tgtDnd,
        statModifiers: [...revokeModifiersByPathPrefix(tgtDnd.statModifiers ?? [], sourcePath), ...mods]
      });
      nextState = applyStatusEffect(
        nextState,
        resolvedTargetId,
        `wish_${params.effectId}`,
        Math.max(1, option.durationRounds ?? 10),
        casterId,
        undefined,
        {
          displayName: effectName,
          sourcePath,
          polarity: 'buff',
          replaceExisting: true
        }
      );
      return { state: nextState, success: true, spentXp: xpRequired, partial: false };
    }
    case 'restore_spent_xp': {
      const r = restoreSpentDnD35eXp(nextState, resolvedTargetId, params.bonusAmount ?? xpRequired, effectName);
      return { state: r.state, success: r.restoredXp > 0, spentXp: xpRequired, partial: false };
    }
    default:
      return assertNever(option.kind);
  }
}
