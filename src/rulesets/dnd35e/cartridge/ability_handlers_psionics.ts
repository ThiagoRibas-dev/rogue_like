/**
 * @file SLA & Psionics `UseAbility` handlers implementing `DnD35eUseAbilityHandler`.
 * Guarantees Metapsionic Quicken (`actionOverride`) and XP/Focus/SLA preflight parity across
 * affordability checks, targeting confirmation, energy-cost accounting, and execution.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { ComponentType, type ResourcePoolComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_PSIONICS_KEY, DND35E_SLA_KEY } from '../constants/protocol_keys.constants.ts';
import { summarizeMetapsionics } from '../magic/metapsionic_resolver.ts';
import { executePsionicPower, initiatePsionicAbilityUse } from '../magic/psionics_resolver.ts';
import {
  type ParsedPsionicEffectId,
  parsePsionicEffectId,
  resolvePsionicPowerScale
} from '../magic/psionics_scaling.ts';
import { executeSpellLikeAbility, initiateSpellLikeAbilityUse } from '../magic/sla_resolver.ts';
import {
  collectActorSpellLikeAbilities,
  getSlaCalendarDay,
  normalizeSpellCastingTimeToActionCost,
  type ParsedSlaEffectId,
  parseSlaEffectId,
  resolveSlaCasterLevel,
  resolveSlaResourcePoolId,
  validateMetaSlaApplication
} from '../magic/sla_scaling.ts';
import { evaluateAndSpendDnD35eXp } from '../progression/xp_expenditure.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35eUseAbilityHandler, DnD35UseAbilityActionCost } from './ability_handler.types.ts';

function resolveTargetedPsionicActionCost(
  state: Readonly<GameState>,
  actorId: EntityId,
  powerId: string | undefined,
  metapsionicFeatIds: ReadonlyArray<string> | undefined
): DnD35UseAbilityActionCost {
  const sys = getDnD35SystemContent(state.campaign);
  const powerDef = powerId ? sys?.psionicPowers?.[powerId] : undefined;
  if (!powerDef) return 'standard';
  if (!metapsionicFeatIds || metapsionicFeatIds.length === 0) return powerDef.manifestingTime;
  const dndData = getDnD35EntityData(state as GameState, actorId);
  return (
    summarizeMetapsionics(dndData, sys, metapsionicFeatIds, powerDef.discipline).actionOverride ??
    powerDef.manifestingTime
  );
}

/** SLA handler (`sla:<spellId>[|meta=<ids>]`). */
export const slaUseAbilityHandler: DnD35eUseAbilityHandler<ParsedSlaEffectId> = {
  id: 'sla',
  parse: parseSlaEffectId,
  targetingVerbs: [DND35E_SLA_KEY.VerbActivateSla],
  resolveCostAndPreflight(state, actorId, parsed) {
    const sys = getDnD35SystemContent(state.campaign) ?? undefined;
    const spellDef = sys?.spells?.[parsed.spellId];
    if (!spellDef) {
      return {
        allowed: false,
        actionCost: 'standard',
        headText: 'Unknown SLA',
        reason: `Unknown Spell-Like Ability "${parsed.spellId}".`
      };
    }
    const dndData = getDnD35EntityData(state as GameState, actorId);
    const slaEntry = collectActorSpellLikeAbilities(dndData, sys).find((e) => e.spellId === parsed.spellId);
    if (!slaEntry) {
      return {
        allowed: false,
        actionCost: 'standard',
        headText: 'Unavailable',
        reason: `${spellDef.name} is not an active Spell-Like Ability on this actor.`
      };
    }
    const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    const remaining = poolComp?.pools[resolveSlaResourcePoolId(slaEntry)]?.current ?? slaEntry.usesPerDay;
    if (remaining <= 0) {
      return {
        allowed: false,
        actionCost: 'standard',
        headText: '0 Uses',
        reason: `${spellDef.name} (SLA): No daily uses remaining.`
      };
    }
    const slaCl = resolveSlaCasterLevel(slaEntry, dndData, sys);
    const metaCheck = validateMetaSlaApplication(
      dndData,
      spellDef,
      slaCl,
      parsed.metaFeatIds,
      sys,
      getSlaCalendarDay(state as GameState)
    );
    if (!metaCheck.valid) {
      return {
        allowed: false,
        actionCost: 'standard',
        headText: metaCheck.shortLabel ?? 'Invalid Meta-SLA',
        reason: metaCheck.reason ?? `Cannot apply Meta-SLA feats to ${spellDef.name}.`
      };
    }
    return {
      allowed: true,
      actionCost: normalizeSpellCastingTimeToActionCost(metaCheck.actionOverride ?? spellDef.castingTime)
    };
  },
  execute: (state, actorId, parsed) =>
    initiateSpellLikeAbilityUse(
      state,
      actorId,
      parsed.metaFeatIds.length > 0
        ? `${DND35E_SLA_KEY.EffectPrefix}${parsed.spellId}|meta=${parsed.metaFeatIds.join(',')}`
        : `${DND35E_SLA_KEY.EffectPrefix}${parsed.spellId}`
    ),
  resolveTargetedActionCost(state, actorId, context) {
    const sys = getDnD35SystemContent(state.campaign) ?? undefined;
    const spellDef = context.spellId ? sys?.spells?.[context.spellId] : undefined;
    if (!spellDef) return { allowed: true, actionCost: 'standard' };
    const dndData = getDnD35EntityData(state as GameState, actorId);
    const slaEntry = collectActorSpellLikeAbilities(dndData, sys).find((e) => e.spellId === context.spellId);
    const slaCl = slaEntry ? resolveSlaCasterLevel(slaEntry, dndData, sys) : 1;
    const metaCheck = validateMetaSlaApplication(
      dndData,
      spellDef,
      slaCl,
      context.metamagicFeatIds ?? [],
      sys,
      getSlaCalendarDay(state as GameState)
    );
    return {
      allowed: true,
      actionCost: normalizeSpellCastingTimeToActionCost(metaCheck.actionOverride ?? spellDef.castingTime)
    };
  },
  executeTargeted: (state, actorId, targetPos, context) =>
    context.spellId
      ? executeSpellLikeAbility(state, actorId, targetPos, {
          spellId: context.spellId,
          ...(context.metamagicFeatIds !== undefined ? { metaFeatIds: context.metamagicFeatIds } : {})
        })
      : { state, success: false }
};

/** Psionics & Psi-Like Ability handler (`psionic:<id>` / `pla:<id>`). */
export const psionicUseAbilityHandler: DnD35eUseAbilityHandler<ParsedPsionicEffectId> = {
  id: 'psionics',
  parse: parsePsionicEffectId,
  targetingVerbs: [DND35E_PSIONICS_KEY.VerbManifestPower, DND35E_PSIONICS_KEY.VerbActivatePla],
  resolveCostAndPreflight(state, actorId, parsed) {
    const sys = getDnD35SystemContent(state.campaign);
    const powerDef = sys?.psionicPowers?.[parsed.powerId];
    if (!powerDef) {
      return {
        allowed: false,
        actionCost: 'standard',
        headText: 'Unknown Power',
        reason: `Unknown psionic power "${parsed.powerId}".`
      };
    }
    const dndData = getDnD35EntityData(state as GameState, actorId);
    const isPla = parsed.mode === 'pla';
    const metaSum = summarizeMetapsionics(dndData, sys, parsed.metapsionicFeatIds, powerDef.discipline);
    if (!metaSum.valid) {
      return {
        allowed: false,
        actionCost: powerDef.manifestingTime,
        headText: 'Invalid Metapsionic',
        reason: `${powerDef.name}: ${metaSum.reason ?? 'Invalid metapsionic selection.'}`
      };
    }
    const actionCost = metaSum.actionOverride ?? powerDef.manifestingTime;
    const scaled = resolvePsionicPowerScale(dndData, powerDef, {
      isPsiLikeAbility: isPla,
      metapsionicPpFee: metaSum.ppFee,
      ...(parsed.explicitAugmentPp !== undefined ? { requestedAugmentPp: parsed.explicitAugmentPp } : {})
    });
    if (scaled.exceedsManifesterCap) {
      const capMsg = `${powerDef.name}: Total expenditure (${powerDef.basePpCost + (parsed.explicitAugmentPp ?? 0) + metaSum.ppFee} PP) exceeds Manifester Level cap (${scaled.manifesterLevel}).`;
      return { allowed: false, actionCost, headText: 'Exceeds ML Cap', reason: capMsg };
    }
    const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    if (
      metaSum.focusCost > 0 &&
      (poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current ?? 0) < metaSum.focusCost
    ) {
      return {
        allowed: false,
        actionCost,
        headText: 'No Psionic Focus',
        reason: `${powerDef.name}: Metapsionic feats require ${metaSum.focusCost} Psionic Focus.`
      };
    }
    if (!isPla && powerDef.xpCost > 0) {
      const xpDry = evaluateAndSpendDnD35eXp(state as GameState, actorId, powerDef.xpCost, powerDef.name, {
        dryRun: true
      });
      if (!xpDry.ok) {
        return {
          allowed: false,
          actionCost,
          headText: 'Insufficient XP',
          reason: xpDry.reason ?? `${powerDef.name}: Requires ${powerDef.xpCost} XP above level floor.`
        };
      }
    }
    const poolId = isPla
      ? `${DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix}${powerDef.id}`
      : DND35E_PSIONICS_KEY.PowerPointsPoolId;
    const chargeCost = isPla ? 1 : scaled.ppSpentFromPool;
    const currentPool = poolComp?.pools[poolId]?.current ?? 0;
    if (currentPool < chargeCost) {
      return {
        allowed: false,
        actionCost,
        headText: isPla ? '0 Uses' : 'No Power Points',
        reason: isPla
          ? `${powerDef.name}: No daily Psi-Like Ability uses remaining.`
          : `${powerDef.name}: Insufficient Power Points (requires ${chargeCost} PP, have ${currentPool}).`
      };
    }
    return { allowed: true, actionCost };
  },
  execute(state, actorId, parsed) {
    const prefix =
      parsed.mode === 'pla' ? DND35E_PSIONICS_KEY.EffectPrefixPla : DND35E_PSIONICS_KEY.EffectPrefixPsionic;
    const augSuffix = parsed.explicitAugmentPp !== undefined ? `=${parsed.explicitAugmentPp}` : '';
    const metaSuffix =
      parsed.metapsionicFeatIds && parsed.metapsionicFeatIds.length > 0
        ? `${DND35E_PSIONICS_KEY.EffectMetaDelimiter}${parsed.metapsionicFeatIds.join(',')}`
        : '';
    return initiatePsionicAbilityUse(state, actorId, `${prefix}${parsed.powerId}${augSuffix}${metaSuffix}`);
  },
  resolveTargetedActionCost: (state, actorId, context) => ({
    allowed: true,
    actionCost: resolveTargetedPsionicActionCost(state, actorId, context.spellId, context.metapsionicFeatIds)
  }),
  executeTargeted: (state, actorId, targetPos, context) =>
    context.spellId
      ? executePsionicPower(
          state,
          actorId,
          { x: targetPos.x, y: targetPos.y, ...(targetPos.z !== undefined ? { z: targetPos.z } : {}) },
          {
            powerId: context.spellId,
            isPsiLikeAbility: context.verb === DND35E_PSIONICS_KEY.VerbActivatePla,
            ...(context.requestedAugmentPp !== undefined ? { requestedAugmentPp: context.requestedAugmentPp } : {}),
            ...(context.metapsionicFeatIds !== undefined ? { metapsionicFeatIds: context.metapsionicFeatIds } : {})
          }
        )
      : { state, success: false }
};
