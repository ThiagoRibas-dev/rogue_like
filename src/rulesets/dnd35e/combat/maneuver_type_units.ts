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
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { commitCapabilityActionCost, type CapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { executeUnifiedCapabilityEffects } from '../capabilities/capability_effect_bridge.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import type { DnD35ManeuverDefinition } from '../types/dnd35e_system.types.ts';
import { resolveMartialStanceCapacity, validateMartialStanceDistinctDiscipline } from './maneuver_stance_helpers.ts';
import {
  blockManeuverInitiation,
  checkInitiationActionCost,
  resolveManeuverStatBonus,
  resolveMentalSaveAbilityMod,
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
  nextState = commitCapabilityActionCost(nextState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Initiator');
  nextState = addMessage(nextState, `${actorName} assumes the ${maneuverDef.name} stance.`, MessageLogCategory.System);
  return { state: nextState, success: true };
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
  const statusId = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}`;
  const sourcePath = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}`;
  const pos = (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined) ?? { x: 0, y: 0 };
  const actorEval = evaluateDnD35eEntityDAG(state, actorId);
  const saveDcBonus = resolveManeuverStatBonus(actorEval, 'maneuver_save_dc', boostTags);
  const abilityMod = resolveMentalSaveAbilityMod(actorEval);
  const totalBab = aggregateProgressionChassis(
    rawDnd.tracks,
    actorEval?.dagResult.effectiveAbilityModifiers.con ?? 0,
    rawDnd.levelAdjustment ?? 0
  ).totalBab;

  let nextState = applyStatusEffect(state, actorId, statusId, 1, actorId, undefined, {
    displayName: maneuverDef.name,
    ...(boostProfile?.statusSummary ? { summary: boostProfile.statusSummary } : {}),
    polarity: 'buff',
    sourcePath,
    casterLevel: initiatorLevel,
    ...(boostProfile?.grantedTags?.length ? { grantedTags: boostProfile.grantedTags } : {}),
    replaceExisting: true
  });

  const combinedUnits = maneuverDef.effectUnits ?? [];
  if (combinedUnits.length > 0 || boostProfile?.effectBundle !== undefined) {
    const unifiedRes = executeUnifiedCapabilityEffects({
      state: nextState,
      casterId: actorId,
      casterLevel: initiatorLevel,
      targetPos: options?.targetPos ?? pos,
      targetIds: [actorId],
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
        rangeType: 'personal',
        duration: boostProfile?.duration ?? 'end_of_turn',
        ...(boostProfile?.effectBundle !== undefined ? { effectBundle: boostProfile.effectBundle } : {}),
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
      sysContent
    });
    nextState = unifiedRes.state;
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
  counter: { execute: executeCounterUnit }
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
  switch (ctx.maneuverDef.maneuverType) {
    case 'stance':
      return MANEUVER_TYPE_UNITS.stance.execute(ctx);
    case 'boost':
      return MANEUVER_TYPE_UNITS.boost.execute(ctx);
    case 'strike':
      return MANEUVER_TYPE_UNITS.strike.execute(ctx);
    case 'counter':
      return MANEUVER_TYPE_UNITS.counter.execute(ctx);
    default:
      return assertNever(ctx.maneuverDef.maneuverType);
  }
}
