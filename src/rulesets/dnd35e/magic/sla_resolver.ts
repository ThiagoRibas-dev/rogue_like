/**
 * @file D&D 3.5e Spell-Like Ability (SLA) & Meta-SLA Execution SPOC (`sla_resolver.ts`).
 * Resolves SLA targeting, Meta-SLA budget validation/consumption (Empower, Quicken, Purify SLA),
 * `sla:<spellId>` daily pool charge deduction, and delegates spell effects directly through
 * `executeDnD35eSpellCast` with `isSpellLikeAbility: true`.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { computeCalendarDayFromState, consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type PositionComponent, type ResourcePoolComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_SLA_KEY } from '../constants/protocol_keys.constants.ts';
import { syncActorResourcePoolsComponent } from '../progression/ledger_resource_pools.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { isEntityInAntimagicZone } from './antimagic_zone.ts';
import {
  collectActorSpellLikeAbilities,
  parseSlaEffectId,
  resolveMetaSlaBudgetRemaining,
  resolveSlaCasterLevel,
  resolveSlaResourcePoolId,
  validateMetaSlaApplication
} from './sla_scaling.ts';
import { computeSpellRangeTiles } from './spell_cast_helpers.ts';
import { executeDnD35eSpellCast } from './spell_cast_resolver.ts';
import { buildDnD35eTargetingSpec, isOffensiveDnD35Spell } from './target_category_filter.ts';

/** Execution options for `executeSpellLikeAbility`. */
export interface ExecuteSlaOptions {
  readonly spellId: string;
  readonly metaFeatIds?: ReadonlyArray<string> | undefined;
  readonly forcedCasterLevel?: number | undefined;
}

/**
 * Initiates activating a Spell-Like Ability (`'sla:<spellId>'` or `'sla:<spellId>|meta=<id1>,<id2>'`).
 * Validates pool charges and Meta-SLA eligibility, executes personal/self-anchored SLAs immediately,
 * and enters interactive `targetingMode` for targeted/AoE SLAs.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor EntityId invoking the SLA.
 * @param effectId Hotbar/Quickcast SLA effect ID.
 * @returns Updated GameState and whether activation or targeting succeeded.
 */
export function initiateSpellLikeAbilityUse(
  state: GameState,
  actorId: EntityId,
  effectId: string
): { readonly state: GameState; readonly success: boolean } {
  const parsed = parseSlaEffectId(effectId);
  if (!parsed) return { state, success: false };

  const sys = getDnD35SystemContent(state.campaign) ?? undefined;
  const spell = sys?.spells?.[parsed.spellId];
  if (!spell) {
    return {
      state: addMessage(state, `Unknown Spell-Like Ability "${parsed.spellId}".`, MessageLogCategory.System),
      success: false
    };
  }

  if (isEntityInAntimagicZone(state, actorId)) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Antimagic',
        logMessage: `${spell.name} (SLA) is suppressed by an antimagic field or cone.`,
        dedupeKey: `${actorId}:sla:${spell.id}:antimagic`
      }),
      success: false
    };
  }

  const dndData = getDnD35EntityData(state, actorId);
  const slaEntry = collectActorSpellLikeAbilities(dndData, sys).find((e) => e.spellId === parsed.spellId);
  if (!slaEntry) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Unavailable',
        logMessage: `${spell.name} is not an active Spell-Like Ability on this actor.`,
        dedupeKey: `${actorId}:sla:${spell.id}:missing`
      }),
      success: false
    };
  }

  const poolId = resolveSlaResourcePoolId(slaEntry);
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const poolEntry = poolComp?.pools[poolId];
  const isUnlimited = poolEntry?.unlimitedUses === true || slaEntry.usesPerDay <= 0;
  const remaining = poolEntry?.current ?? slaEntry.usesPerDay;
  if (!isUnlimited && remaining <= 0) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: '0 Uses',
        logMessage: `${spell.name} (SLA): No daily uses remaining.`,
        dedupeKey: `${actorId}:sla:${spell.id}:empty`
      }),
      success: false
    };
  }

  const slaCl = resolveSlaCasterLevel(slaEntry, dndData, sys);
  const currentDay = computeCalendarDayFromState(state);
  const metaCheck = validateMetaSlaApplication(dndData, spell, slaCl, parsed.metaFeatIds, sys, currentDay);
  if (!metaCheck.valid) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: metaCheck.shortLabel ?? 'Invalid Meta-SLA',
        logMessage: metaCheck.reason ?? `Cannot apply Meta-SLA feats to ${spell.name}.`,
        dedupeKey: `${actorId}:sla:${spell.id}:meta`
      }),
      success: false
    };
  }

  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const isSelfAnchored = spell.effectUnits.some((u) => u.type === 'spatial_field' && u.anchorToCaster);
  const isPersonal = spell.range === 'personal' || spell.targeting?.mode === 'personal' || isSelfAnchored;

  if (isPersonal) {
    const targetPos = pos ? { x: pos.x, y: pos.y, ...(pos.z !== undefined ? { z: pos.z } : {}) } : { x: 0, y: 0, z: 0 };
    return executeSpellLikeAbility(state, actorId, targetPos, {
      spellId: spell.id,
      metaFeatIds: metaCheck.appliedFeatIds
    });
  }

  if (!pos) return { state, success: false };

  const maxRangeTiles = computeSpellRangeTiles(spell.range, slaCl);
  const targetingSpec = buildDnD35eTargetingSpec({
    baseContext: {
      verb: DND35E_SLA_KEY.VerbActivateSla,
      spellId: spell.id,
      spellLevel: spell.level,
      ...(metaCheck.appliedFeatIds.length > 0 ? { metamagicFeatIds: metaCheck.appliedFeatIds } : {})
    },
    aoeShape: spell.aoeShape,
    aoeRadiusFt: spell.aoeRadiusFt,
    maxRangeTiles,
    isOffensive: isOffensiveDnD35Spell(spell, state.campaign.status)
  });

  return {
    state: addMessage(
      {
        ...state,
        targetingMode: {
          active: true,
          x: pos.x,
          y: pos.y,
          ...(pos.z !== undefined ? { z: pos.z } : {}),
          radius: targetingSpec.radiusTiles,
          maxRangeTiles: targetingSpec.maxRangeTiles,
          context: targetingSpec.context
        }
      },
      `${spell.name} (SLA, CL ${slaCl}): Select target within ${maxRangeTiles * FEET_PER_GRID_SQUARE} ft.`,
      MessageLogCategory.System
    ),
    success: true
  };
}

/**
 * Executes a Spell-Like Ability against `targetPos`, validating `sla:<spellId>` pool charges
 * and optional Meta-SLA feats (`Empower`, `Quicken`, `Purify Spell-Like Ability`), delegating
 * resolution to `executeDnD35eSpellCast`, and deducting 1 SLA charge + Meta-SLA daily uses on success.
 *
 * @param state Current immutable GameState.
 * @param casterId Actor EntityId invoking the SLA.
 * @param targetPos Target tile coordinate.
 * @param options Execution options (`spellId`, `metaFeatIds`, `forcedCasterLevel`).
 * @returns Updated GameState and whether execution consumed the SLA charge and action.
 */
export function executeSpellLikeAbility(
  state: GameState,
  casterId: EntityId,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options: ExecuteSlaOptions
): { readonly state: GameState; readonly success: boolean } {
  const sys = getDnD35SystemContent(state.campaign) ?? undefined;
  const spell = sys?.spells?.[options.spellId];
  if (!spell) {
    return {
      state: addMessage(state, `Unknown Spell-Like Ability "${options.spellId}".`, MessageLogCategory.System),
      success: false
    };
  }

  if (isEntityInAntimagicZone(state, casterId)) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'Antimagic',
        logMessage: `${spell.name} (SLA) is suppressed by an antimagic field or cone.`,
        dedupeKey: `${casterId}:sla:${spell.id}:antimagic`
      }),
      success: false
    };
  }

  const dndData = getDnD35EntityData(state, casterId);
  const slaEntry = collectActorSpellLikeAbilities(dndData, sys).find((e) => e.spellId === options.spellId);
  if (!slaEntry) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'Unavailable',
        logMessage: `${spell.name} is not an active Spell-Like Ability on this actor.`,
        dedupeKey: `${casterId}:sla:${spell.id}:missing`
      }),
      success: false
    };
  }

  const poolId = resolveSlaResourcePoolId(slaEntry);
  const poolComp = getComponent(state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const poolEntry = poolComp?.pools[poolId];
  const isUnlimited = poolEntry?.unlimitedUses === true || slaEntry.usesPerDay <= 0;
  if (!isUnlimited && poolEntry !== undefined && poolEntry.current <= 0) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: '0 Uses',
        logMessage: `${spell.name} (SLA): No daily uses remaining.`,
        dedupeKey: `${casterId}:sla:${spell.id}:empty`
      }),
      success: false
    };
  }

  const slaCl = Math.max(1, options.forcedCasterLevel ?? resolveSlaCasterLevel(slaEntry, dndData, sys));
  const currentDay = computeCalendarDayFromState(state);
  const metaCheck = validateMetaSlaApplication(dndData, spell, slaCl, options.metaFeatIds ?? [], sys, currentDay);
  if (!metaCheck.valid) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: metaCheck.shortLabel ?? 'Invalid Meta-SLA',
        logMessage: metaCheck.reason ?? `Cannot apply Meta-SLA feats to ${spell.name}.`,
        dedupeKey: `${casterId}:sla:${spell.id}:meta`
      }),
      success: false
    };
  }

  const matchingTempSla = (dndData.temporaryGrantedSlas ?? []).find(
    (entry) => entry.spellId === spell.id && entry.usesRemaining > 0
  );

  const castRes = executeDnD35eSpellCast(state, casterId, targetPos, {
    classId: '__sla__',
    spellId: spell.id,
    spellLevel: spell.level,
    isSpellLikeAbility: true,
    bypassSlotSpend: true,
    casterLevelOverride: slaCl,
    slaSaveAbilityId: slaEntry.scalingAbility,
    ...(matchingTempSla?.saveDc !== undefined ? { fixedSaveDcOverride: matchingTempSla.saveDc } : {}),
    ...(metaCheck.actionOverride !== undefined ? { actionTimeOverride: metaCheck.actionOverride } : {}),
    ...(metaCheck.damageMultiplier !== undefined ? { metaDamageMultiplier: metaCheck.damageMultiplier } : {}),
    ...(metaCheck.alignmentDamageProfile !== undefined
      ? { metaAlignmentDamageProfile: metaCheck.alignmentDamageProfile }
      : {})
  });

  if (!castRes.success) {
    return castRes;
  }

  let runningState = castRes.state;
  const postPoolComp = getComponent(runningState, casterId, ComponentType.ResourcePool) as
    ResourcePoolComponent | undefined;
  const postPoolEntry = postPoolComp?.pools[poolId];
  if (postPoolEntry !== undefined && postPoolEntry.unlimitedUses !== true) {
    runningState = consumeResourcePool(runningState, casterId, poolId, 1).state;
  }

  const postDndForTemp = getDnD35EntityData(runningState, casterId);
  const existingTempSlas = postDndForTemp.temporaryGrantedSlas ?? [];
  const tempMatchIdx = existingTempSlas.findIndex((entry) => entry.spellId === spell.id && entry.usesRemaining > 0);
  if (tempMatchIdx >= 0) {
    const nextTempSlas = existingTempSlas.flatMap((entry, idx) => {
      if (idx !== tempMatchIdx) return [entry];
      const nextRemaining = entry.usesRemaining - 1;
      return nextRemaining > 0 ? [{ ...entry, usesRemaining: nextRemaining }] : [];
    });
    const { temporaryGrantedSlas: _prevTemp, ...restPostDnd } = postDndForTemp;
    const updatedPostDnd =
      nextTempSlas.length > 0 ? { ...restPostDnd, temporaryGrantedSlas: nextTempSlas } : restPostDnd;
    runningState = setDnD35EntityData(runningState, casterId, updatedPostDnd);
    if (sys) {
      runningState = syncActorResourcePoolsComponent(runningState, casterId, updatedPostDnd, sys);
    }
  }

  if (metaCheck.appliedFeatIds.length > 0) {
    const postDnd = getDnD35EntityData(runningState, casterId);
    const dayRolledOver = postDnd.metaSlaLastRefreshedDay !== undefined && currentDay > postDnd.metaSlaLastRefreshedDay;
    const nextMap: Record<string, number> = dayRolledOver ? {} : { ...(postDnd.metaSlaUsesRemainingByKey ?? {}) };
    for (const featId of metaCheck.appliedFeatIds) {
      const desc = sys?.feats?.[featId]?.metaSlaDescriptor;
      if (!desc) continue;
      const curRem = resolveMetaSlaBudgetRemaining(postDnd, featId, spell.id, desc, currentDay);
      nextMap[`${featId}:${spell.id}`] = Math.max(0, curRem - 1);
    }
    runningState = setDnD35EntityData(runningState, casterId, {
      ...postDnd,
      metaSlaUsesRemainingByKey: nextMap,
      metaSlaLastRefreshedDay: currentDay
    });
  }

  return { state: runningState, success: true };
}
