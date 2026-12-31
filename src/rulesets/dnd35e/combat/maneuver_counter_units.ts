/**
 * @file Rule #22 `Validate → Execute → Commit` Martial Counter evaluators for save- and
 * attack-window reactions, Counter Stance free swaps, and deferred prompt replay.
 * Composes directly onto `MARTIAL_COUNTER_UNITS` (`maneuver_counter_registry.ts`).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import {
  isPlayerOrCompanionReactor,
  raisePendingReactionPrompt,
  resolveReactionPolicyMode
} from '../../../systems/combat/reaction_prompt.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  ComponentType,
  type PositionComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState, PendingReactionDeferredContext } from '../../../types/game-state.types.ts';
import { buildDnD35ReactionOption } from '../types/dnd35e_reaction.types.ts';
import { isEntityCurrentlyOnTurn } from '../cartridge/action_budget_hydration.ts';
import { DND35E_MANEUVER_KEY, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import type { DnD35ActionBudget, SaveType, StatModifier } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35CounterTriggerWindow,
  type DnD35ManeuverDefinition,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { computeClassInitiatorLevel } from './initiator.ts';
import {
  collectMartialCounterReactorContext,
  commitMartialCounterState,
  isActorDeadOrIncapacitatedForCounter,
  matchesCounterWindow
} from './maneuver_counter_context.ts';
import {
  MARTIAL_COUNTER_UNITS,
  type MartialCounterEvaluationResult,
  type MartialCounterExecuteResult,
  type MartialCounterExecutionHooks,
  type MartialCounterUnitContext
} from './maneuver_counter_registry.ts';
import { validateImmediateOrSwiftAction } from './reaction_orchestrator.ts';

export type { MartialCounterEvaluationResult, MartialCounterExecutionHooks };

interface CounterEvalCommonParams {
  readonly state: GameState;
  readonly forcedNaturalRoll?: number | undefined;
  readonly switchToStanceId?: string | undefined;
  readonly allowAutoPausePrompt?: boolean | undefined;
  readonly deferredContext?: PendingReactionDeferredContext | undefined;
  readonly hooks?: MartialCounterExecutionHooks | undefined;
}

const EMPTY_COUNTER_RESULT = (state: GameState): MartialCounterEvaluationResult => ({
  state,
  triggered: false,
  promptedForReaction: false,
  saveBonus: 0,
  defenderTeleportedOutOfReach: false,
  attackNegated: false
});

function buildCommittedCounterResult(params: {
  readonly execRes: MartialCounterExecuteResult;
  readonly reactorId: EntityId;
  readonly nextBudget: DnD35ActionBudget | undefined;
  readonly consumedFreeCounterLatch?: boolean | undefined;
  readonly deckId: string;
  readonly maneuverDef: DnD35ManeuverDefinition;
  readonly policyKey: string;
  readonly switchToStanceId: string | undefined;
  readonly sysContent: DnD35SystemContent;
}): MartialCounterEvaluationResult {
  const { execRes, maneuverDef } = params;
  return {
    state: commitMartialCounterState({ ...params, state: execRes.state }),
    triggered: true,
    promptedForReaction: false,
    triggeredManeuverName: maneuverDef.name,
    saveBonus: execRes.saveBonus ?? 0,
    ...(execRes.replacementSaveTotal !== undefined ? { replacementSaveTotal: execRes.replacementSaveTotal } : {}),
    ...(execRes.replacementSaveNaturalRoll !== undefined
      ? { replacementSaveNaturalRoll: execRes.replacementSaveNaturalRoll }
      : {}),
    ...(execRes.replacementAllowAutoFailOnOne !== undefined
      ? { replacementAllowAutoFailOnOne: execRes.replacementAllowAutoFailOnOne }
      : {}),
    ...(execRes.defenseAcFloor !== undefined ? { defenseAcFloor: execRes.defenseAcFloor } : {}),
    ...(execRes.allyAcBonus !== undefined ? { allyAcBonus: execRes.allyAcBonus } : {}),
    ...(execRes.selfAcBonus !== undefined ? { selfAcBonus: execRes.selfAcBonus } : {}),
    ...(execRes.attackerAttackBonus !== undefined ? { attackerAttackBonus: execRes.attackerAttackBonus } : {}),
    ...(execRes.aooProvokeCounterActive === true ? { aooProvokeCounterActive: true } : {}),
    defenderTeleportedOutOfReach: execRes.defenderTeleportedOutOfReach === true,
    attackNegated: execRes.attackNegated === true
  };
}

function createUnitContext(
  params: CounterEvalCommonParams & {
    readonly reactorId: EntityId;
    readonly saveType?: SaveType | undefined;
    readonly attackerId?: EntityId | undefined;
    readonly vacatedTile?: { readonly x: number; readonly y: number } | undefined;
  },
  maneuverDef: DnD35ManeuverDefinition,
  counterProfile: NonNullable<DnD35ManeuverDefinition['counterProfile']>,
  initiatorLevel: number,
  selfTags: ReadonlyArray<string>,
  statModifiers: ReadonlyArray<StatModifier>,
  isOnTurn: boolean
): MartialCounterUnitContext {
  return {
    state: params.state,
    reactorId: params.reactorId,
    maneuverDef,
    counterProfile,
    initiatorLevel,
    selfTags,
    statModifiers,
    isOnTurn,
    ...(params.saveType !== undefined ? { saveType: params.saveType } : {}),
    ...(params.attackerId !== undefined ? { attackerId: params.attackerId } : {}),
    ...(params.vacatedTile !== undefined ? { vacatedTile: params.vacatedTile } : {}),
    ...(params.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: params.forcedNaturalRoll } : {}),
    ...(params.hooks !== undefined ? { hooks: params.hooks } : {})
  };
}

function evaluateCounterWindow(
  params: CounterEvalCommonParams & {
    readonly reactorId: EntityId;
    readonly triggerWindow: DnD35CounterTriggerWindow;
    readonly saveType?: SaveType | undefined;
    readonly attackerId?: EntityId | undefined;
    readonly vacatedTile?: { readonly x: number; readonly y: number } | undefined;
  }
): MartialCounterEvaluationResult {
  const baseNoop = EMPTY_COUNTER_RESULT(params.state);
  const sysContent = getDnD35SystemContent(params.state.campaign);
  const doctrine = getComponent(params.state, params.reactorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const deckComp = getComponent(params.state, params.reactorId, ComponentType.TacticalDeck) as
    TacticalDeckComponent | undefined;
  if (!sysContent || !doctrine?.reactionPolicies || !deckComp) return baseNoop;

  const reactorCtx = collectMartialCounterReactorContext(params.state, params.reactorId, sysContent);
  if (isActorDeadOrIncapacitatedForCounter(params.state, params.reactorId, reactorCtx.selfTags)) return baseNoop;
  const freeCountersPerRound = Math.max(
    0,
    resolveTypedModifiers(
      reactorCtx.statModifiers.filter((m) => m.targetStat === DND35E_STAT_TARGET.FreeCountersPerRound),
      { selfTags: reactorCtx.selfTags }
    )
  );
  const isOnTurn = isEntityCurrentlyOnTurn(params.state, params.reactorId);
  const immCheck = validateImmediateOrSwiftAction(params.state, params.reactorId, 'immediate', {
    isOnTurn,
    enforceMode: 'always',
    isMartialCounter: true,
    freeCountersPerRound
  });
  if (!immCheck.allowed) return baseNoop;

  const inAntimagic = isEntityInAntimagicZone(params.state, params.reactorId);

  for (const [policyKey, policy] of Object.entries(doctrine.reactionPolicies)) {
    if (!policy.enabled || !matchesCounterWindow([policy.trigger as DnD35CounterTriggerWindow], params.triggerWindow)) {
      continue;
    }
    const { eligible, mode } = resolveReactionPolicyMode(policy, 'auto_trigger');
    if (!eligible) continue;

    const maneuverId = policyKey.startsWith(DND35E_MANEUVER_KEY.EffectPrefixManeuver)
      ? policyKey.slice(DND35E_MANEUVER_KEY.EffectPrefixManeuver.length)
      : policyKey;
    const maneuverDef = sysContent.maneuvers?.[maneuverId];
    const counterProfile = maneuverDef?.counterProfile;
    if (!maneuverDef || maneuverDef.maneuverType !== 'counter' || !counterProfile) continue;
    if (counterProfile.allyRangeFt !== undefined || counterProfile.allyAcBonusMode !== undefined) continue;
    if (!matchesCounterWindow(counterProfile.triggerWindows, params.triggerWindow)) continue;
    if (counterProfile.counterKind === 'reroll_attack_or_save' && counterProfile.rerollRollKind !== undefined) {
      continue;
    }
    if (inAntimagic && isOriginSuppressedByAntimagic(maneuverDef.classification)) continue;
    if (
      maneuverDef.initiationCondition &&
      !matchesEntityTagCondition(maneuverDef.initiationCondition, undefined, undefined, reactorCtx.selfTags)
    ) {
      continue;
    }
    const owningDeck = Object.values(deckComp.decks).find((d) => d.grantedIds.includes(maneuverId));
    if (!owningDeck) continue;

    const il = computeClassInitiatorLevel(
      reactorCtx.rawDnd.tracks,
      owningDeck.ownerSourceId ?? 'martial_study',
      sysContent
    );
    const unit = MARTIAL_COUNTER_UNITS[counterProfile.counterKind];
    const unitCtx = createUnitContext(
      params,
      maneuverDef,
      counterProfile,
      il,
      reactorCtx.selfTags,
      reactorCtx.statModifiers,
      isOnTurn
    );
    if (!unit.canTrigger(unitCtx)) continue;

    if (
      mode === 'auto_pause_prompt' &&
      params.allowAutoPausePrompt !== false &&
      params.deferredContext !== undefined &&
      isPlayerOrCompanionReactor(params.state, params.reactorId) &&
      !params.state.pendingReactionPrompt
    ) {
      const defName = resolveEntityDisplayName(params.state, params.reactorId, 'Initiator');
      const opt = buildDnD35ReactionOption(
        {
          optionId: `maneuver:${params.reactorId}:${maneuverId}`,
          reactionKey: policyKey,
          label: `Initiate ${maneuverDef.name}`,
          detail: `Immediate Counter — ${maneuverDef.description}`,
          actionCost: 'immediate',
          reactorId: params.reactorId
        },
        {
          kind: 'maneuver_counter',
          maneuverId,
          ...(params.switchToStanceId !== undefined ? { switchToStanceId: params.switchToStanceId } : {})
        }
      );
      const paused = raisePendingReactionPrompt(params.state, {
        reactorId: params.reactorId,
        trigger: params.triggerWindow,
        title: `Counter Opportunity (${defName})`,
        summary: `Initiate ${maneuverDef.name}?`,
        options: [opt],
        deferredContext: params.deferredContext,
        logDetail: `Initiate ${maneuverDef.name}?`
      });
      return { ...baseNoop, state: paused, promptedForReaction: true };
    }

    const execRes = unit.execute(unitCtx);
    if (!execRes.success) continue;
    return buildCommittedCounterResult({
      execRes,
      reactorId: params.reactorId,
      nextBudget: immCheck.nextBudget,
      consumedFreeCounterLatch: immCheck.consumedFreeCounterLatch,
      deckId: owningDeck.deckId,
      maneuverDef,
      policyKey,
      switchToStanceId: params.switchToStanceId,
      sysContent
    });
  }
  return baseNoop;
}

/** Evaluates armed martial Counter maneuvers on a saving-throw trigger window. */
export function evaluateSaveMartialCounters(
  params: CounterEvalCommonParams & { readonly entityId: EntityId; readonly saveType: SaveType }
): MartialCounterEvaluationResult {
  const triggerWindow: DnD35CounterTriggerWindow =
    params.saveType === 'will' ? 'on_will_save' : params.saveType === 'fort' ? 'on_fort_save' : 'on_ref_save';
  return evaluateCounterWindow({ ...params, reactorId: params.entityId, triggerWindow });
}

/** Evaluates armed martial Counter maneuvers on an incoming attack/adjacent-move trigger window. */
export function evaluateAttackMartialCounters(
  params: CounterEvalCommonParams & {
    readonly defenderId: EntityId;
    readonly attackerId: EntityId;
    readonly triggerWindow:
      | 'before_melee_attack'
      | 'after_melee_hit'
      | 'before_any_attack'
      | 'after_any_attack'
      | 'on_enemy_charge_attack'
      | 'before_incoming_aoo'
      | 'on_enemy_adjacent_move'
      | 'on_enemy_provokes_aoo';
    readonly vacatedTile?: { readonly x: number; readonly y: number } | undefined;
  }
): MartialCounterEvaluationResult {
  return evaluateCounterWindow({ ...params, reactorId: params.defenderId });
}

/** Commits a deferred `PendingReactionOption` (`kind: 'maneuver_counter'`). */
export function executeDeferredMartialCounterOption(
  params: CounterEvalCommonParams & {
    readonly reactorId: EntityId;
    readonly maneuverId: string;
    readonly policyKey: string;
    readonly saveType?: SaveType | undefined;
    readonly attackerId?: EntityId | undefined;
  }
): MartialCounterEvaluationResult {
  const baseNoop = EMPTY_COUNTER_RESULT(params.state);
  const sysContent = getDnD35SystemContent(params.state.campaign);
  const maneuverDef = sysContent?.maneuvers?.[params.maneuverId];
  const counterProfile = maneuverDef?.counterProfile;
  const deckComp = getComponent(params.state, params.reactorId, ComponentType.TacticalDeck) as
    TacticalDeckComponent | undefined;
  const owningDeck = deckComp
    ? Object.values(deckComp.decks).find((d) => d.grantedIds.includes(params.maneuverId))
    : undefined;
  if (!sysContent || !maneuverDef || !counterProfile || !owningDeck) return baseNoop;

  const reactorCtx = collectMartialCounterReactorContext(params.state, params.reactorId, sysContent);
  if (isActorDeadOrIncapacitatedForCounter(params.state, params.reactorId, reactorCtx.selfTags)) return baseNoop;
  const freeCountersPerRound = Math.max(
    0,
    resolveTypedModifiers(
      reactorCtx.statModifiers.filter((m) => m.targetStat === DND35E_STAT_TARGET.FreeCountersPerRound),
      { selfTags: reactorCtx.selfTags }
    )
  );
  const isOnTurn = isEntityCurrentlyOnTurn(params.state, params.reactorId);
  const immCheck = validateImmediateOrSwiftAction(params.state, params.reactorId, 'immediate', {
    isOnTurn,
    enforceMode: 'always',
    isMartialCounter: true,
    freeCountersPerRound
  });
  if (!immCheck.allowed) return baseNoop;

  if (
    isEntityInAntimagicZone(params.state, params.reactorId) &&
    isOriginSuppressedByAntimagic(maneuverDef.classification)
  ) {
    return baseNoop;
  }
  const il = computeClassInitiatorLevel(
    reactorCtx.rawDnd.tracks,
    owningDeck.ownerSourceId ?? 'martial_study',
    sysContent
  );
  const unit = MARTIAL_COUNTER_UNITS[counterProfile.counterKind];
  const unitCtx = createUnitContext(
    params,
    maneuverDef,
    counterProfile,
    il,
    reactorCtx.selfTags,
    reactorCtx.statModifiers,
    isOnTurn
  );
  if (!unit.canTrigger(unitCtx)) return baseNoop;
  const execRes = unit.execute(unitCtx);
  if (!execRes.success) return baseNoop;

  return buildCommittedCounterResult({
    execRes,
    reactorId: params.reactorId,
    nextBudget: immCheck.nextBudget,
    consumedFreeCounterLatch: immCheck.consumedFreeCounterLatch,
    deckId: owningDeck.deckId,
    maneuverDef,
    policyKey: params.policyKey,
    switchToStanceId: params.switchToStanceId,
    sysContent
  });
}

/** Evaluates armed ally-protecting martial counters (`counterProfile.allyRangeFt !== undefined`). */
export function evaluateAllyMartialCounter(
  params: CounterEvalCommonParams & {
    readonly allyId: EntityId;
    readonly defenderId: EntityId;
    readonly attackerId: EntityId;
    readonly triggerWindow: 'before_melee_attack' | 'before_any_attack';
  }
): MartialCounterEvaluationResult {
  const baseNoop = EMPTY_COUNTER_RESULT(params.state);
  const sysContent = getDnD35SystemContent(params.state.campaign);
  const doctrine = getComponent(params.state, params.allyId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const deckComp = getComponent(params.state, params.allyId, ComponentType.TacticalDeck) as
    TacticalDeckComponent | undefined;
  if (!sysContent || !doctrine?.reactionPolicies || !deckComp) return baseNoop;

  const allyPos = getComponent(params.state, params.allyId, ComponentType.Position) as PositionComponent | undefined;
  const defPos = getComponent(params.state, params.defenderId, ComponentType.Position) as PositionComponent | undefined;
  const reactorCtx = collectMartialCounterReactorContext(params.state, params.allyId, sysContent);
  if (isActorDeadOrIncapacitatedForCounter(params.state, params.allyId, reactorCtx.selfTags)) return baseNoop;
  const freeCountersPerRound = Math.max(
    0,
    resolveTypedModifiers(
      reactorCtx.statModifiers.filter((m) => m.targetStat === DND35E_STAT_TARGET.FreeCountersPerRound),
      { selfTags: reactorCtx.selfTags }
    )
  );
  const isOnTurn = isEntityCurrentlyOnTurn(params.state, params.allyId);
  const immCheck = validateImmediateOrSwiftAction(params.state, params.allyId, 'immediate', {
    isOnTurn,
    enforceMode: 'always',
    isMartialCounter: true,
    freeCountersPerRound
  });
  if (!immCheck.allowed) return baseNoop;

  const inAntimagic = isEntityInAntimagicZone(params.state, params.allyId);
  for (const [policyKey, policy] of Object.entries(doctrine.reactionPolicies)) {
    if (!policy.enabled || !matchesCounterWindow([policy.trigger as DnD35CounterTriggerWindow], params.triggerWindow)) {
      continue;
    }
    const { eligible, mode } = resolveReactionPolicyMode(policy, 'auto_trigger');
    if (!eligible) continue;
    const maneuverId = policyKey.startsWith(DND35E_MANEUVER_KEY.EffectPrefixManeuver)
      ? policyKey.slice(DND35E_MANEUVER_KEY.EffectPrefixManeuver.length)
      : policyKey;
    const maneuverDef = sysContent.maneuvers?.[maneuverId];
    const counterProfile = maneuverDef?.counterProfile;
    if (!maneuverDef || maneuverDef.maneuverType !== 'counter' || !counterProfile) continue;
    if (counterProfile.allyRangeFt === undefined) continue;
    if (!matchesCounterWindow(counterProfile.triggerWindows, params.triggerWindow)) continue;
    if (inAntimagic && isOriginSuppressedByAntimagic(maneuverDef.classification)) continue;
    if (allyPos && defPos) {
      const distFt = measureFootprintToFootprintDistanceFt(
        allyPos.x,
        allyPos.y,
        allyPos.footprintWidth ?? 1,
        allyPos.footprintHeight ?? 1,
        defPos.x,
        defPos.y,
        defPos.footprintWidth ?? 1,
        defPos.footprintHeight ?? 1
      );
      if (distFt > counterProfile.allyRangeFt) continue;
    }
    const owningDeck = Object.values(deckComp.decks).find((d) => d.grantedIds.includes(maneuverId));
    if (!owningDeck) continue;
    const il = computeClassInitiatorLevel(
      reactorCtx.rawDnd.tracks,
      owningDeck.ownerSourceId ?? 'martial_study',
      sysContent
    );
    const unit = MARTIAL_COUNTER_UNITS[counterProfile.counterKind];
    const unitCtx = createUnitContext(
      { ...params, reactorId: params.allyId },
      maneuverDef,
      counterProfile,
      il,
      reactorCtx.selfTags,
      reactorCtx.statModifiers,
      isOnTurn
    );
    if (!unit.canTrigger(unitCtx)) continue;
    if (
      mode === 'auto_pause_prompt' &&
      params.allowAutoPausePrompt !== false &&
      params.deferredContext !== undefined &&
      isPlayerOrCompanionReactor(params.state, params.allyId) &&
      !params.state.pendingReactionPrompt
    ) {
      const allyName = resolveEntityDisplayName(params.state, params.allyId, 'Ally');
      const defName = resolveEntityDisplayName(params.state, params.defenderId, 'Ally');
      const opt = buildDnD35ReactionOption(
        {
          optionId: `maneuver:${params.allyId}:${maneuverId}`,
          reactionKey: policyKey,
          label: `Initiate ${maneuverDef.name}`,
          detail: `Immediate Counter — Protect ${defName} with ${maneuverDef.name}`,
          actionCost: 'immediate',
          reactorId: params.allyId
        },
        {
          kind: 'maneuver_counter',
          maneuverId,
          ...(params.switchToStanceId !== undefined ? { switchToStanceId: params.switchToStanceId } : {})
        }
      );
      const paused = raisePendingReactionPrompt(params.state, {
        reactorId: params.allyId,
        trigger: params.triggerWindow,
        title: `Ally Counter Opportunity (${allyName})`,
        summary: `Protect ${defName} with ${maneuverDef.name}?`,
        options: [opt],
        deferredContext: params.deferredContext,
        logDetail: `Protect ${defName} with ${maneuverDef.name}?`
      });
      return { ...baseNoop, state: paused, promptedForReaction: true };
    }
    const execRes = unit.execute(unitCtx);
    if (!execRes.success) continue;
    return buildCommittedCounterResult({
      execRes,
      reactorId: params.allyId,
      nextBudget: immCheck.nextBudget,
      consumedFreeCounterLatch: immCheck.consumedFreeCounterLatch,
      deckId: owningDeck.deckId,
      maneuverDef,
      policyKey,
      switchToStanceId: params.switchToStanceId,
      sysContent
    });
  }
  return baseNoop;
}
