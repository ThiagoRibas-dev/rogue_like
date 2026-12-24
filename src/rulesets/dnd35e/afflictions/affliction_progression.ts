import { addComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import type { ActiveStatusEffect, StatusProgressionState } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { StatusEffectDefinition } from '../../../types/campaign/entity.ts';
import type { StatusProgressionTickResult } from '../../../types/ruleset.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { applyConditionWithEscalation } from '../combat/condition_registry.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { ComponentType } from '../../../types/components.types.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35ConditionId } from '../types/system/base_system.types.ts';
import { checkActorAfflictionImmunity } from './affliction_immunity.ts';
import {
  applyAfflictionStagePayload,
  resolveAfflictionIntervalTurns,
  resolveAfflictionTurns,
  resolveContextualAfflictionSaveBonus
} from './affliction_payload.ts';
import { DND35E_POISON_QUALITY } from '../constants/protocol_keys.constants.ts';
import {
  buildAfflictionEffectTags,
  evaluateAfflictionRecoveryStrategy,
  resolvePostInitialAfflictionStage
} from './affliction_profile.ts';
import {
  getGrippingDegreeFromQualities,
  hasPoisonQuality,
  resolveEffectivePoisonQualities
} from './affliction_qualities.ts';
import type { DnD35AfflictionMagicClass, DnD35AfflictionVector } from './affliction_schemas.ts';

/**
 * Resolves a scheduled stage transition on `activeEffect.progressionState` when Console
 * advances its `turnsUntilNextCheck` down to `0` (supporting disease onset, 1-minute secondary
 * poison saves, daily recovery saves, Dragon #322 mounting DC, and Treat Poison/Disease `+4` bonus).
 */
export function resolveDnD35eAfflictionStage(
  state: GameState,
  entityId: EntityId,
  activeEffect: ActiveStatusEffect,
  _statusDef: StatusEffectDefinition | undefined,
  options?: { readonly forcedSaveRoll?: number | undefined }
): StatusProgressionTickResult {
  const prog = activeEffect.progressionState;
  if (!prog) {
    return { state, outcome: 'resolved_cured' };
  }

  let runningState = state;
  const sysContent = getDnD35SystemContent(runningState.campaign);

  // Generic delayed condition saving throw (e.g. weapon strike delayed paralysis riders).
  if (prog.kind === 'delayed_condition_save' && prog.delayedCondition !== undefined) {
    const targetName = resolveEntityDisplayName(runningState, entityId, 'Creature');
    const dc = prog.overrideDc ?? 15;
    const dag = evaluateDnD35eEntityDAG(runningState, entityId);
    const saveMod = dag?.dagResult.saves[prog.delayedCondition.saveType] ?? 0;
    const saveRes = resolveActorSavingThrow({
      state: runningState,
      entityId,
      saveType: prog.delayedCondition.saveType,
      saveModifier: saveMod,
      dc,
      saveEffect: 'negates',
      effectId: `delayed_save:${prog.payloadId}`,
      ...(activeEffect.sourceEntityId !== undefined ? { sourceEntityId: activeEffect.sourceEntityId } : {}),
      ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
    });
    runningState = saveRes.state;
    if (!saveRes.success) {
      const curDnd = getDnD35EntityData(runningState, entityId);
      const condId = prog.delayedCondition.conditionId as DnD35ConditionId;
      runningState = setDnD35EntityData(runningState, entityId, {
        ...curDnd,
        conditions: applyConditionWithEscalation(curDnd.conditions, condId, sysContent?.conditionEffects)
      });
      runningState = addMessage(
        runningState,
        `${targetName} fails delayed ${prog.delayedCondition.saveType.toUpperCase()} save (DC ${dc}) and becomes ${condId.replace(/_/g, ' ')}!`,
        MessageLogCategory.CombatHit
      );
      return {
        state: runningState,
        outcome: 'resolved_cured',
        interruptReason: `Failed delayed save (${condId.replace(/_/g, ' ')})!`
      };
    }
    return { state: runningState, outcome: 'resolved_cured' };
  }

  const def = sysContent?.poisons?.[prog.payloadId] ?? sysContent?.diseases?.[prog.payloadId];
  if (!def) {
    return { state: runningState, outcome: 'resolved_cured' };
  }

  const targetName = resolveEntityDisplayName(runningState, entityId, 'Creature');
  const vector = (prog.deliveryVector ?? def.deliveryVectors[0] ?? 'injury') as DnD35AfflictionVector;
  const inAntimagicField = def.targetingAndBypass.antimagic === true;
  const dag = evaluateDnD35eEntityDAG(
    runningState,
    entityId,
    inAntimagicField ? { inAntimagicField: true } : undefined
  );
  const dndData = dag?.dndData ?? getDnD35EntityData(runningState, entityId);

  const effectiveOrigin = (prog.origin ?? def.magicClass) as DnD35AfflictionMagicClass;
  const immCheck = checkActorAfflictionImmunity({
    affliction: def,
    vector,
    targetSelfTags: dag?.selfTags ?? [],
    targetImmunities: dndData.immunities,
    targetAbilityScores: dndData.abilityScores,
    originOverride: effectiveOrigin
  });
  if (immCheck.immune) {
    runningState = addMessage(
      runningState,
      `[${def.name}] ${targetName} became immune and shakes off ${def.name}.`,
      MessageLogCategory.System
    );
    return { state: runningState, outcome: 'resolved_cured' };
  }

  const mergedQualities = resolveEffectivePoisonQualities(def.qualities, prog.qualities);
  const grippingDegree = prog.grippingDegree ?? getGrippingDegreeFromQualities(mergedQualities);
  const hasRepeating = hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.Repeating);
  const hasDailyQuality = hasRepeating || grippingDegree > 0;
  const dailyTurns = resolveAfflictionTurns(runningState, 1, 'day');

  const intervalTurns =
    prog.intervalTurns ??
    resolveAfflictionIntervalTurns(
      runningState,
      def.periodicEffects.intervalDiceOrFixed,
      def.periodicEffects.intervalTurns
    );
  const baseDc = prog.overrideDc ?? def.defaultDc;
  const effectiveDc = baseDc + (prog.dcEscalationOffset ?? 0);

  // Asymptomatic carriers harbor the disease indefinitely with no symptoms or passive self-cure until diagnosed and cured.
  if (prog.asymptomaticCarrier === true) {
    return {
      state: runningState,
      outcome: 'continue',
      nextProgressionState: {
        ...prog,
        turnsUntilNextCheck: intervalTurns,
        intervalTurns,
        suppressPeriodicDamage: true,
        lastCheckTurn: runningState.globalTurn || 0
      }
    };
  }

  // Ward-Delayed Initial Exposure -> Full RAW Initial Save + Initial Effect once Delay Poison/Disease ends
  if (prog.stage === 'initial_pending') {
    const effectTags = [...buildAfflictionEffectTags(def, effectiveOrigin, vector)];
    const deliveryVector =
      vector === 'ingested' || vector === 'inhaled' || vector === 'injury' || vector === 'contact' ? vector : undefined;
    const initSaveBonus = resolveContextualAfflictionSaveBonus({
      state: runningState,
      targetId: entityId,
      saveType: def.saveType,
      effectTags,
      ...(inAntimagicField ? { inAntimagicField: true } : {}),
      treatmentBonus: prog.treatmentSaveBonus
    });
    const initSaveRes = resolveActorSavingThrow({
      state: runningState,
      entityId,
      saveType: def.saveType,
      saveModifier: initSaveBonus,
      dc: effectiveDc,
      saveEffect: 'negates',
      effectId: `affliction:${def.id}:initial`,
      effectTags,
      ...(deliveryVector !== undefined ? { deliveryVector } : {}),
      conditionalEffectModsAlreadyApplied: true,
      ...(activeEffect.sourceEntityId !== undefined ? { sourceEntityId: activeEffect.sourceEntityId } : {}),
      ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
    });
    runningState = initSaveRes.state;
    if (initSaveRes.success) {
      runningState = addMessage(
        runningState,
        `[${def.saveType.toUpperCase()} Save vs ${def.name} (DC ${effectiveDc}): d20(${initSaveRes.naturalRoll}) + ${initSaveBonus} = ${initSaveRes.total} — SAVED!]`,
        MessageLogCategory.CombatMiss
      );
      return { state: runningState, outcome: 'resolved_cured' };
    }
    runningState = addMessage(
      runningState,
      `[${def.saveType.toUpperCase()} Save vs ${def.name} (DC ${effectiveDc}): d20(${initSaveRes.naturalRoll}) + ${initSaveBonus} = ${initSaveRes.total} — FAILED!]`,
      MessageLogCategory.CombatHit
    );

    const consumedInitTreatment =
      prog.treatmentSaveBonus && prog.treatmentSaveBonus.remainingUses > 1
        ? { ...prog.treatmentSaveBonus, remainingUses: prog.treatmentSaveBonus.remainingUses - 1 }
        : undefined;
    const { treatmentSaveBonus: _consumedInitBonus, ...progRest } = prog;

    if (def.initialEffects) {
      const initPayloadRes = applyAfflictionStagePayload({
        state: runningState,
        targetId: entityId,
        sourceEntityId: activeEffect.sourceEntityId,
        affliction: def,
        payload: def.initialEffects,
        effectiveDc,
        sysContent,
        interaction: activeEffect.interaction,
        qualities: mergedQualities
      });
      runningState = initPayloadRes.state;
      if (initPayloadRes.summaryParts.length > 0) {
        runningState = addMessage(
          runningState,
          `[${def.name} Initial] ${targetName} suffers ${initPayloadRes.summaryParts.join(', ')}!`,
          MessageLogCategory.CombatHit
        );
      }
      const maxStages = prog.maxStages ?? def.periodicEffects.maxStages;
      if (maxStages === 1 && !hasDailyQuality) {
        return {
          state: runningState,
          outcome: 'resolved_cured',
          interruptReason: `${def.name} took effect after ward expired!`
        };
      }
      const nextTurns =
        def.incubation.mode !== 'immediate'
          ? def.incubation.turns !== undefined && def.incubation.turns > 0
            ? def.incubation.turns
            : def.incubation.dice
              ? resolveAfflictionTurns(runningState, def.incubation.dice, def.incubation.unit)
              : resolveAfflictionTurns(runningState, 1, def.incubation.unit)
          : intervalTurns;
      const initEscalation = hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.Mounting)
        ? Math.min(baseDc, (prog.dcEscalationOffset ?? 0) + 2)
        : prog.dcEscalationOffset;
      const initReqSaves = hasDailyQuality
        ? hasRepeating
          ? Math.max(2, grippingDegree)
          : grippingDegree
        : prog.recoverySavesRequired;
      return {
        state: runningState,
        outcome: 'continue',
        nextProgressionState: {
          ...progRest,
          stage: resolvePostInitialAfflictionStage(def),
          stageIndex: 1,
          turnsUntilNextCheck: Math.max(1, nextTurns),
          intervalTurns,
          ...(initReqSaves !== undefined ? { recoverySavesRequired: initReqSaves } : {}),
          ...(initEscalation !== undefined ? { dcEscalationOffset: initEscalation } : {}),
          ...(consumedInitTreatment !== undefined ? { treatmentSaveBonus: consumedInitTreatment } : {}),
          lastCheckTurn: runningState.globalTurn || 0,
          lastOutcome: 'failed'
        },
        interruptReason: `${def.name} took effect after ward expired!`
      };
    }

    if (def.incubation.mode !== 'immediate') {
      const incTurns =
        def.incubation.turns !== undefined && def.incubation.turns > 0
          ? def.incubation.turns
          : def.incubation.dice
            ? resolveAfflictionTurns(runningState, def.incubation.dice, def.incubation.unit)
            : resolveAfflictionTurns(runningState, 1, def.incubation.unit);
      return {
        state: runningState,
        outcome: 'continue',
        nextProgressionState: {
          ...progRest,
          stage: 'incubating',
          stageIndex: 0,
          turnsUntilNextCheck: Math.max(1, incTurns),
          intervalTurns,
          ...(consumedInitTreatment !== undefined ? { treatmentSaveBonus: consumedInitTreatment } : {}),
          lastCheckTurn: runningState.globalTurn || 0,
          lastOutcome: 'failed'
        },
        interruptReason: `${def.name} took hold after ward expired!`
      };
    }

    const onsetPayloadRes = applyAfflictionStagePayload({
      state: runningState,
      targetId: entityId,
      sourceEntityId: activeEffect.sourceEntityId,
      affliction: def,
      payload: def.periodicEffects.payload,
      effectiveDc,
      sysContent,
      interaction: activeEffect.interaction,
      qualities: mergedQualities
    });
    runningState = onsetPayloadRes.state;
    return {
      state: runningState,
      outcome: 'continue',
      nextProgressionState: {
        ...progRest,
        stage: 'repeating',
        stageIndex: 1,
        turnsUntilNextCheck: intervalTurns,
        intervalTurns,
        ...(consumedInitTreatment !== undefined ? { treatmentSaveBonus: consumedInitTreatment } : {}),
        lastCheckTurn: runningState.globalTurn || 0,
        lastOutcome: 'onset'
      },
      interruptReason: `${def.name} onset struck after ward expired!`
    };
  }

  // Disease Incubation -> Automatic Onset (RAW: no saving throw when incubation ends!)
  if (prog.stage === 'incubating' && !def.periodicEffects.saveOnTrigger) {
    const onsetRes = applyAfflictionStagePayload({
      state: runningState,
      targetId: entityId,
      sourceEntityId: activeEffect.sourceEntityId,
      affliction: def,
      payload: def.periodicEffects.payload,
      effectiveDc,
      sysContent,
      interaction: activeEffect.interaction,
      qualities: mergedQualities
    });
    runningState = onsetRes.state;
    const summaryText = onsetRes.summaryParts.length > 0 ? `: ${onsetRes.summaryParts.join(', ')}` : '';
    runningState = addMessage(
      runningState,
      `[Disease Onset] ${targetName} breaks out with ${def.name}${summaryText}!`,
      MessageLogCategory.CombatHit
    );
    const nextProg: StatusProgressionState = {
      ...prog,
      stage: 'repeating',
      stageIndex: prog.stageIndex + 1,
      turnsUntilNextCheck: intervalTurns,
      intervalTurns,
      isHiddenUntilOnset: false,
      diagnosed: true,
      lastCheckTurn: runningState.globalTurn || 0,
      lastOutcome: 'onset'
    };
    return {
      state: runningState,
      outcome: 'continue',
      nextProgressionState: nextProg,
      interruptReason: `${def.name} symptoms have begun!`
    };
  }

  // Secondary or Periodic Saving Throw Stage
  const effectTags = [...buildAfflictionEffectTags(def, effectiveOrigin, vector)];
  const deliveryVector =
    vector === 'ingested' || vector === 'inhaled' || vector === 'injury' || vector === 'contact' ? vector : undefined;

  const saveBonus = resolveContextualAfflictionSaveBonus({
    state: runningState,
    targetId: entityId,
    saveType: def.saveType,
    effectTags,
    ...(inAntimagicField ? { inAntimagicField: true } : {}),
    treatmentBonus: prog.treatmentSaveBonus
  });
  const consumedTreatment =
    prog.treatmentSaveBonus && prog.treatmentSaveBonus.remainingUses > 1
      ? { ...prog.treatmentSaveBonus, remainingUses: prog.treatmentSaveBonus.remainingUses - 1 }
      : undefined;

  const saveRes = resolveActorSavingThrow({
    state: runningState,
    entityId,
    saveType: def.saveType,
    saveModifier: saveBonus,
    dc: effectiveDc,
    saveEffect: 'negates',
    effectId: `affliction:${def.id}:stage_${prog.stageIndex}`,
    effectTags,
    ...(deliveryVector !== undefined ? { deliveryVector } : {}),
    conditionalEffectModsAlreadyApplied: true,
    ...(activeEffect.sourceEntityId !== undefined ? { sourceEntityId: activeEffect.sourceEntityId } : {}),
    ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
  });
  runningState = saveRes.state;

  const nextStageIndex = prog.stageIndex + 1;
  const maxStages = prog.maxStages ?? def.periodicEffects.maxStages;

  if (saveRes.success) {
    runningState = addMessage(
      runningState,
      `[${def.saveType.toUpperCase()} Save vs ${def.name} (DC ${effectiveDc}): d20(${saveRes.naturalRoll}) + ${saveBonus} = ${saveRes.total} — SAVED!]`,
      MessageLogCategory.CombatMiss
    );

    const { treatmentSaveBonus: _consumedBonus, ...progRest } = prog;

    // Repeating or gripping poisons enter the daily check loop after the 1-minute secondary stage resolves.
    if (prog.stage === 'secondary_pending' && hasDailyQuality) {
      const nextReqSaves = hasRepeating ? Math.max(2, grippingDegree) : grippingDegree;
      return {
        state: runningState,
        outcome: 'continue',
        nextProgressionState: {
          ...progRest,
          stage: 'repeating',
          stageIndex: nextStageIndex,
          turnsUntilNextCheck: dailyTurns,
          intervalTurns: dailyTurns,
          consecutiveSuccesses: 0,
          recoverySavesRequired: nextReqSaves,
          suppressPeriodicDamage: !hasRepeating,
          ...(mergedQualities.length > 0 ? { qualities: mergedQualities } : {}),
          ...(grippingDegree > 0 ? { grippingDegree } : {}),
          ...(consumedTreatment !== undefined ? { treatmentSaveBonus: consumedTreatment } : {}),
          lastCheckTurn: runningState.globalTurn || 0,
          lastOutcome: 'saved'
        }
      };
    }

    const nextConsec = prog.consecutiveSuccesses + 1;
    const nextTotal = prog.totalSuccesses + 1;
    const reqSaves = hasDailyQuality
      ? hasRepeating
        ? Math.max(2, grippingDegree)
        : grippingDegree
      : (prog.recoverySavesRequired ?? def.recovery.savesRequired);

    const recovered = hasDailyQuality
      ? reqSaves > 0 && nextConsec >= reqSaves
      : evaluateAfflictionRecoveryStrategy(def.recovery.mode, {
          nextConsecutiveSuccesses: nextConsec,
          nextTotalSuccesses: nextTotal,
          savesRequired: reqSaves,
          nextStageIndex,
          ...(maxStages !== undefined ? { maxStages } : {})
        });

    if (recovered) {
      return { state: runningState, outcome: 'resolved_cured' };
    }

    const nextProg: StatusProgressionState = {
      ...progRest,
      stage: 'repeating',
      stageIndex: nextStageIndex,
      turnsUntilNextCheck: hasDailyQuality ? dailyTurns : intervalTurns,
      intervalTurns: hasDailyQuality ? dailyTurns : intervalTurns,
      consecutiveSuccesses: nextConsec,
      totalSuccesses: nextTotal,
      ...(prog.stage === 'incubating' ? { isHiddenUntilOnset: false, diagnosed: true } : {}),
      ...(mergedQualities.length > 0 ? { qualities: mergedQualities } : {}),
      ...(consumedTreatment !== undefined ? { treatmentSaveBonus: consumedTreatment } : {}),
      lastCheckTurn: runningState.globalTurn || 0,
      lastOutcome: 'saved'
    };
    return {
      state: runningState,
      outcome: 'continue',
      nextProgressionState: nextProg
    };
  }

  // Save Failed -> apply periodic/secondary payload unless suppressed (e.g., gripping-only daily check)
  runningState = addMessage(
    runningState,
    `[${def.saveType.toUpperCase()} Save vs ${def.name} (DC ${effectiveDc}): d20(${saveRes.naturalRoll}) + ${saveBonus} = ${saveRes.total} — FAILED!]`,
    MessageLogCategory.CombatHit
  );

  const skipDamage = prog.suppressPeriodicDamage === true;
  if (!skipDamage) {
    const stageRes = applyAfflictionStagePayload({
      state: runningState,
      targetId: entityId,
      sourceEntityId: activeEffect.sourceEntityId,
      affliction: def,
      payload: def.periodicEffects.payload,
      effectiveDc,
      sysContent,
      interaction: activeEffect.interaction,
      qualities: mergedQualities
    });
    runningState = stageRes.state;
    if (stageRes.summaryParts.length > 0) {
      runningState = addMessage(
        runningState,
        `[${def.name} Stage ${nextStageIndex}] ${targetName} suffers ${stageRes.summaryParts.join(', ')}!`,
        MessageLogCategory.CombatHit
      );
    }

    // Handle special 0-score / death hooks (e.g., Mummy Rot -> dust / Ghoul Fever -> ghoul tag note)
    if (stageRes.collapseState === 'dead' && def.onZeroScoreOrDeath) {
      if (def.onZeroScoreOrDeath.spawnRaceId) {
        runningState = addMessage(
          runningState,
          `${targetName} succumbs to ${def.name} (${def.onZeroScoreOrDeath.spawnRaceId})!`,
          MessageLogCategory.System
        );
      }
      if (def.onZeroScoreOrDeath.permanentConditionId) {
        const latestDnd = getDnD35EntityData(runningState, entityId);
        runningState = setDnD35EntityData(runningState, entityId, {
          ...latestDnd,
          conditions: [...latestDnd.conditions, def.onZeroScoreOrDeath.permanentConditionId]
        });
        if (def.onZeroScoreOrDeath.permanentConditionId === 'dead') {
          runningState = addComponent(runningState, entityId, { type: ComponentType.Death });
        }
      }
    }
  }

  // Classic 2-stage poisons conclude after secondary damage resolves unless gripping or repeating is active.
  if (
    !hasDailyQuality &&
    maxStages !== undefined &&
    nextStageIndex >= maxStages &&
    def.recovery.mode !== 'magic_only'
  ) {
    return {
      state: runningState,
      outcome: 'resolved_cured',
      interruptReason: `${def.name} dealt secondary effects!`
    };
  }

  const isMounting = hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.Mounting);
  const nextEscalation = isMounting ? Math.min(baseDc, (prog.dcEscalationOffset ?? 0) + 2) : prog.dcEscalationOffset;
  const shouldEnterDailyLoop = hasDailyQuality && prog.stage === 'secondary_pending';
  const nextIntervalTurns = hasDailyQuality ? dailyTurns : intervalTurns;
  const nextReqSaves = hasDailyQuality
    ? hasRepeating
      ? Math.max(2, grippingDegree)
      : grippingDegree
    : prog.recoverySavesRequired;
  const nextSuppressDamage = shouldEnterDailyLoop ? !hasRepeating : prog.suppressPeriodicDamage;

  const { treatmentSaveBonus: _consumedBonus, ...progRest } = prog;
  const nextProg: StatusProgressionState = {
    ...progRest,
    stage: 'repeating',
    stageIndex: nextStageIndex,
    turnsUntilNextCheck: nextIntervalTurns,
    intervalTurns: nextIntervalTurns,
    consecutiveSuccesses: 0,
    ...(nextReqSaves !== undefined ? { recoverySavesRequired: nextReqSaves } : {}),
    ...(nextSuppressDamage !== undefined ? { suppressPeriodicDamage: nextSuppressDamage } : {}),
    ...(mergedQualities.length > 0 ? { qualities: mergedQualities } : {}),
    ...(grippingDegree > 0 ? { grippingDegree } : {}),
    isHiddenUntilOnset: false,
    diagnosed: true,
    ...(nextEscalation !== undefined ? { dcEscalationOffset: nextEscalation } : {}),
    ...(consumedTreatment !== undefined ? { treatmentSaveBonus: consumedTreatment } : {}),
    lastCheckTurn: runningState.globalTurn || 0,
    lastOutcome: 'failed'
  };

  return {
    state: runningState,
    outcome: 'continue',
    nextProgressionState: nextProg,
    interruptReason: skipDamage ? `${def.name} grip continues!` : `${def.name} dealt stage effects!`
  };
}
