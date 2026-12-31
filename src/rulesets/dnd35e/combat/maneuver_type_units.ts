/**
 * @file Polymorphic Tome of Battle Maneuver Type Units (`MANEUVER_TYPE_UNITS`)
 * implementing Rule #22 `Validate → Execute → Commit` across `stance`, `strike`, `boost`, and `counter`.
 * Composes directly onto `maneuver_strike_unit.ts`, `capability_action_economy.ts`, and `capability_effect_bridge.ts`.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { toggleConsoleStanceGroup } from '../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { expendTacticalDeckCard } from '../../../systems/tactical_deck.system.ts';
import {
  ComponentType,
  type ImmediateReactionTrigger,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { commitCapabilityActionCost, type CapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { executeUnifiedCapabilityEffects } from '../capabilities/capability_effect_bridge.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DnD35ManeuverDefinition } from '../types/dnd35e_system.types.ts';
import { measureFootprintToFootprintDistance3DFt } from '../spatial/grid_geometry.ts';
import { setDnD35EntityData } from '../srd_registry.ts';
import { executeDropBurstBoost, executeJumpBoostMove, executeOverrunBoostCheck } from './maneuver_movement_helpers.ts';
import { resolveMartialStanceCapacity, validateMartialStanceDistinctDiscipline } from './maneuver_stance_helpers.ts';
import {
  blockManeuverInitiation,
  checkInitiationActionCost,
  resolveManeuverRangeFt,
  resolveManeuverSaveAbilityMod,
  resolveManeuverStatBonus,
  resolveOwningDeckAndIl,
  type ManeuverInitiationOptions,
  type ManeuverInitiationResult,
  type ManeuverTypeExecutionContext,
  type ManeuverTypeUnit
} from './maneuver_initiation_helpers.ts';
import { executeStrikeUnit } from './maneuver_strike_unit.ts';

export type { ManeuverInitiationOptions, ManeuverInitiationResult, ManeuverTypeExecutionContext, ManeuverTypeUnit };

function executeStanceUnit(ctx: ManeuverTypeExecutionContext): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent, options } = ctx;
  const costGate = checkInitiationActionCost(ctx, ['maneuver:stance', `discipline:${maneuverDef.discipline}`]);
  if ('result' in costGate) return costGate.result;

  if (!(rawDnd.knownStances ?? []).includes(maneuverDef.id)) {
    return blockManeuverInitiation(state, actorId, 'Unknown Stance', `${maneuverDef.name} is not a known stance.`);
  }

  const actorEval = evaluateDnD35eEntityDAG(state, actorId);
  const capacity = resolveMartialStanceCapacity(
    actorEval?.statModifiers ?? [],
    actorEval?.ruleOverrides ?? [],
    actorEval?.selfTags ?? ctx.selfTags
  );
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const distinctCheck = validateMartialStanceDistinctDiscipline(doctrine, maneuverDef, capacity, sysContent);
  if (!distinctCheck.allowed) {
    return blockManeuverInitiation(state, actorId, 'Same Discipline', distinctCheck.reason);
  }

  let nextState = addComponent(
    state,
    actorId,
    toggleConsoleStanceGroup(
      doctrine,
      DND35E_MANEUVER_KEY.StanceGroupMartial,
      maneuverDef.id,
      false,
      capacity.totalMaxStances
    )
  );
  if (rawDnd.stanceLethalSaveAttempts && rawDnd.stanceLethalSaveAttempts[maneuverDef.id] !== undefined) {
    const nextAttempts: Record<string, number> = { ...rawDnd.stanceLethalSaveAttempts };
    delete nextAttempts[maneuverDef.id];
    if (Object.keys(nextAttempts).length === 0) {
      const { stanceLethalSaveAttempts: _cleared, ...rest } = rawDnd;
      nextState = setDnD35EntityData(nextState, actorId, rest);
    } else {
      nextState = setDnD35EntityData(nextState, actorId, { ...rawDnd, stanceLethalSaveAttempts: nextAttempts });
    }
  }
  nextState = commitCapabilityActionCost(nextState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Initiator');
  nextState = addMessage(nextState, `${actorName} assumes the ${maneuverDef.name} stance.`, MessageLogCategory.System);
  return { state: nextState, success: true };
}

type ScopedTargetResolution =
  | { readonly ok: true; readonly targets: ReadonlyArray<EntityId> }
  | { readonly ok: false; readonly headText: string; readonly reason: string };

function resolveScopedManeuverTargets(
  state: Readonly<GameState>,
  actorId: EntityId,
  maneuverName: string,
  targetScope: 'self' | 'ally' | 'allies_in_radius' | 'enemy' | 'tile',
  rangeFt: number,
  targetEntityId: EntityId | undefined,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined
): ScopedTargetResolution {
  if (targetScope === 'self') return { ok: true, targets: [actorId] };
  const originPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;

  if (targetScope === 'tile') {
    if (!targetPos) {
      return { ok: false, headText: 'No Destination', reason: `${maneuverName}: requires a destination tile.` };
    }
    if (originPos && rangeFt > 0) {
      const distFt = measureFootprintToFootprintDistance3DFt(originPos, targetPos);
      if (distFt > rangeFt) {
        return {
          ok: false,
          headText: 'Out of Range',
          reason: `${maneuverName}: destination is ${distFt} ft away (range ${rangeFt} ft).`
        };
      }
    }
    return { ok: true, targets: [actorId] };
  }

  if (targetScope === 'ally' || targetScope === 'enemy') {
    if (targetEntityId === undefined) {
      return {
        ok: false,
        headText: 'No Target',
        reason: `${maneuverName}: requires a valid ${targetScope} target.`
      };
    }
    if (targetScope === 'ally' && isHostile(state, actorId, targetEntityId)) {
      return {
        ok: false,
        headText: 'Invalid Target',
        reason: `${maneuverName}: target must be an ally.`
      };
    }
    if (targetScope === 'enemy' && !isHostile(state, actorId, targetEntityId)) {
      return {
        ok: false,
        headText: 'Invalid Target',
        reason: `${maneuverName}: target must be hostile.`
      };
    }
    const targetEntityPos = getComponent(state, targetEntityId, ComponentType.Position) as
      PositionComponent | undefined;
    if (originPos && targetEntityPos && rangeFt > 0) {
      const distFt = measureFootprintToFootprintDistance3DFt(originPos, targetEntityPos);
      if (distFt > rangeFt) {
        return {
          ok: false,
          headText: 'Out of Range',
          reason: `${maneuverName}: target is ${distFt} ft away (range ${rangeFt} ft).`
        };
      }
    }
    return { ok: true, targets: [targetEntityId] };
  }

  if (!originPos) return { ok: true, targets: [actorId] };
  const out: EntityId[] = [];
  for (const id of state.entities) {
    const pos = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    const distFt = measureFootprintToFootprintDistance3DFt(originPos, pos);
    if (distFt > rangeFt) continue;
    if (id === actorId || !isHostile(state, actorId, id)) {
      out.push(id);
    }
  }
  return { ok: true, targets: out.length > 0 ? out : [actorId] };
}

function executeBoostUnit(ctx: ManeuverTypeExecutionContext): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent, options } = ctx;
  const boostTags = ['maneuver:boost', `discipline:${maneuverDef.discipline}`];
  const costGate = checkInitiationActionCost(ctx, boostTags);
  if ('result' in costGate) return costGate.result;

  const { deckId, initiatorLevel } = resolveOwningDeckAndIl(state, actorId, maneuverDef.id, rawDnd, sysContent);
  if (!deckId) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Not Granted',
      `${maneuverDef.name} is not currently granted and ready to initiate.`
    );
  }

  const boostProfile = maneuverDef.boostProfile;
  const targetScope = boostProfile?.targetScope ?? 'self';
  const effectiveRangeFt = boostProfile?.rangeFt ?? resolveManeuverRangeFt(maneuverDef, initiatorLevel);
  const targetRes = resolveScopedManeuverTargets(
    state,
    actorId,
    maneuverDef.name,
    targetScope,
    effectiveRangeFt,
    ctx.targetEntityId,
    options?.targetPos
  );
  if (!targetRes.ok) {
    return blockManeuverInitiation(state, actorId, targetRes.headText, targetRes.reason);
  }
  const resolvedTargets = targetRes.targets;
  const statusId = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}`;
  const sourcePath = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}`;
  const pos = (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined) ?? { x: 0, y: 0 };
  const actorEval = evaluateDnD35eEntityDAG(state, actorId);
  const saveDcBonus = resolveManeuverStatBonus(actorEval, 'maneuver_save_dc', boostTags);
  const abilityMod = resolveManeuverSaveAbilityMod(actorEval, maneuverDef.saveDcAbility);
  const totalBab = aggregateProgressionChassis(
    rawDnd.tracks,
    actorEval?.dagResult.effectiveAbilityModifiers.con ?? 0,
    rawDnd.levelAdjustment ?? 0
  ).totalBab;

  const rawBoostDuration = boostProfile?.duration ?? 'end_of_turn';
  const normalizedDuration =
    rawBoostDuration === 'end_of_turn' ? '1 round' : rawBoostDuration === 'encounter' ? '10 minutes' : rawBoostDuration;
  const fallbackDurationRounds = rawBoostDuration === 'encounter' ? 100 : 1;
  const mergedEffectBundle =
    boostProfile?.effectBundle !== undefined
      ? {
          ...boostProfile.effectBundle,
          grantedTags: Array.from(
            new Set([...boostProfile.effectBundle.grantedTags, ...(boostProfile.grantedTags ?? [])])
          )
        }
      : undefined;

  let nextState = state;
  const combinedUnits = maneuverDef.effectUnits ?? [];
  if (combinedUnits.length > 0 || mergedEffectBundle !== undefined) {
    const unifiedRes = executeUnifiedCapabilityEffects({
      state: nextState,
      casterId: actorId,
      casterLevel: initiatorLevel,
      targetPos: options?.targetPos ?? pos,
      targetIds: [...resolvedTargets],
      descriptor: {
        id: maneuverDef.id,
        name: maneuverDef.name,
        sourceOrigin: maneuverDef.sourceOrigin,
        description: maneuverDef.description,
        level: maneuverDef.level,
        school: maneuverDef.discipline,
        ...(maneuverDef.descriptors !== undefined ? { descriptors: maneuverDef.descriptors } : {}),
        classification: maneuverDef.classification,
        actionCost: maneuverDef.actionCost,
        rangeType: targetScope === 'self' ? 'personal' : 'fixed',
        duration: normalizedDuration,
        ...(maneuverDef.saveType !== undefined ? { saveType: maneuverDef.saveType } : {}),
        ...(maneuverDef.saveEffect !== undefined ? { saveEffect: maneuverDef.saveEffect } : {}),
        ...(mergedEffectBundle !== undefined ? { effectBundle: mergedEffectBundle } : {}),
        effectUnits: combinedUnits,
        tags: [...boostTags, ...(maneuverDef.tags ?? [])]
      },
      castId: `${sourcePath}:${state.globalTurn}`,
      effectiveSaveDc: 10 + maneuverDef.level + abilityMod + saveDcBonus,
      casterAbilityMod: abilityMod,
      totalBab,
      sourcePathOverride: sourcePath,
      statusIdOverride: statusId,
      ...(actorEval?.statModifiers !== undefined ? { casterStatModifiers: actorEval.statModifiers } : {}),
      casterSelfTags: actorEval?.selfTags ?? ctx.selfTags,
      ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
      sysContent
    });
    if (!unifiedRes.success) {
      return { state: unifiedRes.state, success: false };
    }
    nextState = unifiedRes.state;
  }

  for (const tid of resolvedTargets) {
    const statusComp = getComponent(nextState, tid, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    const existingIdx = statusComp?.activeEffects.findIndex((eff) => eff.effectId === statusId) ?? -1;
    if (statusComp && existingIdx >= 0) {
      const existingEff = statusComp.activeEffects[existingIdx]!;
      const mergedTags = Array.from(
        new Set([...(existingEff.grantedTags ?? []), ...(boostProfile?.grantedTags ?? [])])
      );
      const mergedSummary =
        boostProfile?.statusSummary && existingEff.summary && !existingEff.summary.includes(boostProfile.statusSummary)
          ? `${boostProfile.statusSummary}; ${existingEff.summary}`
          : (existingEff.summary ?? boostProfile?.statusSummary);
      const updatedEffects = statusComp.activeEffects.map((eff, idx) =>
        idx === existingIdx
          ? {
              ...eff,
              ...(mergedSummary !== undefined ? { summary: mergedSummary } : {}),
              ...(mergedTags.length > 0 ? { grantedTags: mergedTags } : {})
            }
          : eff
      );
      nextState = addComponent(nextState, tid, { ...statusComp, activeEffects: updatedEffects });
    } else {
      nextState = applyStatusEffect(nextState, tid, statusId, fallbackDurationRounds, actorId, undefined, {
        displayName: maneuverDef.name,
        ...(boostProfile?.statusSummary ? { summary: boostProfile.statusSummary } : {}),
        polarity: 'buff',
        sourcePath,
        casterLevel: initiatorLevel,
        ...(boostProfile?.grantedTags?.length ? { grantedTags: boostProfile.grantedTags } : {}),
        replaceExisting: true
      });
    }
  }

  if (boostProfile?.jumpBoostMove !== undefined) {
    nextState = executeJumpBoostMove(
      nextState,
      actorId,
      maneuverDef,
      options?.targetPos,
      options?.forcedPreAttackSkillRoll
    );
  }
  if (boostProfile?.overrunBoostProfile !== undefined) {
    nextState = executeOverrunBoostCheck(nextState, actorId, ctx.targetEntityId, maneuverDef);
  }
  if (boostProfile?.dropBurstEffect !== undefined) {
    nextState = executeDropBurstBoost(nextState, actorId, initiatorLevel, maneuverDef, options?.forcedSaveRoll);
  }

  nextState = expendTacticalDeckCard(nextState, actorId, deckId, maneuverDef.id).state;
  nextState = commitCapabilityActionCost(nextState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Initiator');
  nextState = addMessage(
    nextState,
    `${actorName} initiates ${maneuverDef.name}${costGate.consumedDualBoostLatch ? ' (Dual Boost)' : ''}.`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true };
}

function executeUtilityUnit(ctx: ManeuverTypeExecutionContext): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent, options } = ctx;
  const utilityTags = ['maneuver:utility', `discipline:${maneuverDef.discipline}`];
  const costGate = checkInitiationActionCost(ctx, utilityTags);
  if ('result' in costGate) return costGate.result;

  const { deckId, initiatorLevel } = resolveOwningDeckAndIl(state, actorId, maneuverDef.id, rawDnd, sysContent);
  if (!deckId) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Not Granted',
      `${maneuverDef.name} is not currently granted and ready to initiate.`
    );
  }

  const utilityProfile = maneuverDef.utilityProfile;
  const targetScope = utilityProfile?.targetScope ?? 'self';
  const effectiveRangeFt = utilityProfile?.rangeFt ?? resolveManeuverRangeFt(maneuverDef, initiatorLevel);
  const targetRes = resolveScopedManeuverTargets(
    state,
    actorId,
    maneuverDef.name,
    targetScope,
    effectiveRangeFt,
    ctx.targetEntityId,
    options?.targetPos
  );
  if (!targetRes.ok) {
    return blockManeuverInitiation(state, actorId, targetRes.headText, targetRes.reason);
  }
  const resolvedTargets = targetRes.targets;
  const pos = (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined) ?? { x: 0, y: 0 };
  const actorEval = evaluateDnD35eEntityDAG(state, actorId);
  const saveDcBonus = resolveManeuverStatBonus(actorEval, 'maneuver_save_dc', utilityTags);
  const abilityMod = resolveManeuverSaveAbilityMod(actorEval, maneuverDef.saveDcAbility);
  const totalBab = aggregateProgressionChassis(
    rawDnd.tracks,
    actorEval?.dagResult.effectiveAbilityModifiers.con ?? 0,
    rawDnd.levelAdjustment ?? 0
  ).totalBab;
  const sourcePath = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}`;
  const combinedUnits = maneuverDef.effectUnits ?? [];

  const rawUtilityDuration = utilityProfile?.duration ?? 'instantaneous';
  const normalizedUtilityDuration = rawUtilityDuration === 'end_of_turn' ? '1 round' : rawUtilityDuration;
  let nextState = state;
  if (combinedUnits.length > 0 || utilityProfile?.effectBundle !== undefined) {
    const unifiedRes = executeUnifiedCapabilityEffects({
      state: nextState,
      casterId: actorId,
      casterLevel: initiatorLevel,
      targetPos: options?.targetPos ?? pos,
      targetIds: [...resolvedTargets],
      descriptor: {
        id: maneuverDef.id,
        name: maneuverDef.name,
        sourceOrigin: maneuverDef.sourceOrigin,
        description: maneuverDef.description,
        level: maneuverDef.level,
        school: maneuverDef.discipline,
        ...(maneuverDef.descriptors !== undefined ? { descriptors: maneuverDef.descriptors } : {}),
        classification: maneuverDef.classification,
        actionCost: maneuverDef.actionCost,
        rangeType: targetScope === 'self' ? 'personal' : 'fixed',
        duration: normalizedUtilityDuration,
        ...(maneuverDef.saveType !== undefined ? { saveType: maneuverDef.saveType } : {}),
        ...(maneuverDef.saveEffect !== undefined ? { saveEffect: maneuverDef.saveEffect } : {}),
        ...(utilityProfile?.effectBundle !== undefined ? { effectBundle: utilityProfile.effectBundle } : {}),
        effectUnits: combinedUnits,
        tags: [...utilityTags, ...(maneuverDef.tags ?? [])]
      },
      castId: `${sourcePath}:${state.globalTurn}`,
      effectiveSaveDc: 10 + maneuverDef.level + abilityMod + saveDcBonus,
      casterAbilityMod: abilityMod,
      totalBab,
      sourcePathOverride: sourcePath,
      statusIdOverride: sourcePath,
      ...(actorEval?.statModifiers !== undefined ? { casterStatModifiers: actorEval.statModifiers } : {}),
      casterSelfTags: actorEval?.selfTags ?? ctx.selfTags,
      ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
      sysContent
    });
    if (!unifiedRes.success) {
      return { state: unifiedRes.state, success: false };
    }
    nextState = unifiedRes.state;
  }

  nextState = expendTacticalDeckCard(nextState, actorId, deckId, maneuverDef.id).state;
  nextState = commitCapabilityActionCost(nextState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Initiator');
  nextState = addMessage(nextState, `${actorName} initiates ${maneuverDef.name}.`, MessageLogCategory.System);
  return { state: nextState, success: true };
}

function executeCounterUnit(ctx: ManeuverTypeExecutionContext): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent } = ctx;
  const counterProfile = maneuverDef.counterProfile;
  if (!counterProfile || counterProfile.triggerWindows.length === 0) {
    return blockManeuverInitiation(state, actorId, 'Invalid Counter', `${maneuverDef.name} has no trigger window.`);
  }
  const policyKey = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}`;
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const existing = doctrine?.reactionPolicies?.[policyKey];
  const nextEnabled = !(existing?.enabled === true);
  if (nextEnabled) {
    const { deckId } = resolveOwningDeckAndIl(state, actorId, maneuverDef.id, rawDnd, sysContent);
    if (!deckId) {
      return blockManeuverInitiation(
        state,
        actorId,
        'Not Granted',
        `${maneuverDef.name} is not currently granted and ready to arm.`
      );
    }
  }
  const trigger = (
    existing?.trigger && existing.trigger !== 'off' ? existing.trigger : counterProfile.triggerWindows[0]!
  ) as ImmediateReactionTrigger;
  const nextDoctrine: TacticalDoctrineComponent = {
    ...(doctrine ?? { type: ComponentType.TacticalDoctrine }),
    reactionPolicies: {
      ...(doctrine?.reactionPolicies ?? {}),
      [policyKey]: {
        enabled: nextEnabled,
        trigger: nextEnabled ? trigger : 'off',
        mode: existing?.mode ?? 'auto_pause_prompt',
        ...(existing?.preArmed !== undefined ? { preArmed: existing.preArmed } : {})
      }
    }
  };
  let nextState = addComponent(state, actorId, nextDoctrine);
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Initiator');
  nextState = addMessage(
    nextState,
    nextEnabled
      ? `${actorName} arms Counter reaction: ${maneuverDef.name} (${trigger.replace(/_/g, ' ')}).`
      : `${actorName} disarms Counter reaction: ${maneuverDef.name}.`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true };
}

/** Exhaustive polymorphic registry keyed by `DnD35ManeuverDefinition['maneuverType']`. */
export const MANEUVER_TYPE_UNITS: Readonly<Record<DnD35ManeuverDefinition['maneuverType'], ManeuverTypeUnit>> = {
  stance: { execute: executeStanceUnit },
  boost: { execute: executeBoostUnit },
  strike: { execute: executeStrikeUnit },
  counter: { execute: executeCounterUnit },
  utility: { execute: executeUtilityUnit }
};

/**
 * Enforces the shared `[Su]` Antimagic Field gate before delegating to `MANEUVER_TYPE_UNITS`.
 */
export function dispatchManeuverTypeUnit(ctx: ManeuverTypeExecutionContext): ManeuverInitiationResult {
  if (
    isOriginSuppressedByAntimagic(ctx.maneuverDef.classification) &&
    isEntityInAntimagicZone(ctx.state, ctx.actorId)
  ) {
    return blockManeuverInitiation(
      ctx.state,
      ctx.actorId,
      'Antimagic',
      `Cannot initiate ${ctx.maneuverDef.name} ([Su]): suppressed inside an Antimagic Field.`
    );
  }
  return MANEUVER_TYPE_UNITS[ctx.maneuverDef.maneuverType].execute(ctx);
}
