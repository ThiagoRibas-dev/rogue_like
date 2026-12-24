import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type InteractionChain,
  type StatusEffectsComponent,
  type StatusProgressionState
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveSpecialAbilitySaveDc } from '../combat/maneuvers_conditions.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { getDnD35EntityData, resolveDnD35eRulesetOptions } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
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
  resolveAfflictionBehaviorProfile,
  resolvePostInitialAfflictionStage
} from './affliction_profile.ts';
import {
  getGrippingDegreeFromQualities,
  hasPoisonQuality,
  resolveEffectivePoisonQualities
} from './affliction_qualities.ts';
import type {
  DnD35AfflictionDefinition,
  DnD35AfflictionMagicClass,
  DnD35AfflictionVector
} from './affliction_schemas.ts';

/** Parameters for exposing an actor to a declarative D&D 3.5e disease, poison, or ravage. */
export interface ExposeActorToAfflictionParams {
  readonly state: GameState;
  readonly targetId: EntityId;
  readonly afflictionId: string;
  readonly sourceEntityId?: EntityId | undefined;
  readonly vectorOverride?: DnD35AfflictionVector | undefined;
  readonly originOverride?: DnD35AfflictionMagicClass | undefined;
  readonly dcOverride?: number | undefined;
  readonly immediateOnset?: boolean | undefined;
  readonly skipInitialSave?: boolean | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly sourcePath?: string | undefined;
  readonly casterLevel?: number | undefined;
  /** When true, applies source actor's `Ability Focus` / special-attack save DC bonuses (innate attacks only). */
  readonly applySourceAbilityFocus?: boolean | undefined;
  /** Optional item-instance or transfer-level Dragon #322 quality overrides merged with `def.qualities`. */
  readonly qualitiesOverride?: ReadonlyArray<string> | undefined;
}

/** Result returned by `exposeActorToAffliction`. */
export interface ExposeActorToAfflictionResult {
  readonly state: GameState;
  readonly exposed: boolean;
  readonly contracted: boolean;
  readonly immuneReason?: string | undefined;
  readonly effectId?: string | undefined;
}

function resolveAfflictionById(
  sysContent: ReturnType<typeof getDnD35SystemContent>,
  afflictionId: string
): DnD35AfflictionDefinition | undefined {
  return sysContent?.poisons?.[afflictionId] ?? sysContent?.diseases?.[afflictionId];
}

function resolveActorSaveVector(
  vector: DnD35AfflictionVector
): 'ingested' | 'inhaled' | 'injury' | 'contact' | undefined {
  if (vector === 'ingested' || vector === 'inhaled' || vector === 'injury' || vector === 'contact') {
    return vector;
  }
  return undefined;
}

function resolveIncubationTurns(state: Readonly<GameState>, def: DnD35AfflictionDefinition): number {
  const inc = def.incubation;
  if (inc.mode === 'immediate') return 0;
  if (inc.turns !== undefined && inc.turns > 0) return inc.turns;
  if (inc.dice) return resolveAfflictionTurns(state, inc.dice, inc.unit);
  return resolveAfflictionTurns(state, 1, inc.unit);
}

/**
 * Canonical Tier 2 SPOC for exposing an actor to a D&D 3.5e disease, poison, or ravage
 * across natural weapons, coated strikes, mishaps, spells (`Contagion`, `Poison`), traps, and fields.
 */
export function exposeActorToAffliction(params: ExposeActorToAfflictionParams): ExposeActorToAfflictionResult {
  let runningState = params.state;
  const sysContent = getDnD35SystemContent(runningState.campaign);
  const def = resolveAfflictionById(sysContent, params.afflictionId);
  if (!def) {
    return { state: runningState, exposed: false, contracted: false };
  }

  const vector = params.vectorOverride ?? def.deliveryVectors[0]!;
  const inAntimagicField = def.targetingAndBypass.antimagic === true;
  const targetDag = evaluateDnD35eEntityDAG(
    runningState,
    params.targetId,
    inAntimagicField ? { inAntimagicField: true } : undefined
  );
  const targetDnd = targetDag?.dndData ?? getDnD35EntityData(runningState, params.targetId);
  const targetSelfTags = targetDag?.selfTags ?? [];
  const targetImmunities = targetDag?.dndData.immunities ?? targetDnd.immunities;
  const targetName = resolveEntityDisplayName(runningState, params.targetId, 'Creature');

  const effectiveOrigin = params.originOverride ?? def.magicClass;
  const immCheck = checkActorAfflictionImmunity({
    affliction: def,
    vector,
    targetSelfTags,
    targetImmunities,
    targetAbilityScores: targetDnd.abilityScores,
    originOverride: effectiveOrigin
  });
  if (immCheck.immune) {
    runningState = addMessage(
      runningState,
      `[${def.name}] ${targetName} is unaffected (${immCheck.reason ?? 'immune'}).`,
      MessageLogCategory.CombatMiss
    );
    return {
      state: runningState,
      exposed: false,
      contracted: false,
      ...(immCheck.reason !== undefined ? { immuneReason: immCheck.reason } : {})
    };
  }

  const profile = resolveAfflictionBehaviorProfile(def);

  // Unique-per-id afflictions (diseases, exalted afflictions) do not stack duplicate infections while active.
  const existingStatuses = getComponent(runningState, params.targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (profile.stackingMode === 'unique_per_id') {
    const alreadyInfected = (existingStatuses?.activeEffects ?? []).some(
      (e) => e.progressionState?.payloadId === def.id && e.progressionState.stage !== 'recovered'
    );
    if (alreadyInfected) {
      return { state: runningState, exposed: true, contracted: false };
    }
  }

  let effectiveDc = params.dcOverride ?? def.defaultDc;
  if (params.applySourceAbilityFocus === true && params.sourceEntityId !== undefined) {
    const srcDag = evaluateDnD35eEntityDAG(runningState, params.sourceEntityId);
    const srcMods =
      srcDag?.statModifiers ?? getDnD35EntityData(runningState, params.sourceEntityId).statModifiers ?? [];
    effectiveDc = resolveSpecialAbilitySaveDc(effectiveDc, def.kind, srcMods, srcDag?.selfTags ?? []);
    effectiveDc = Math.max(
      effectiveDc,
      resolveSpecialAbilitySaveDc(params.dcOverride ?? def.defaultDc, def.id, srcMods, srcDag?.selfTags ?? [])
    );
  }

  const effectTags = [...buildAfflictionEffectTags(def, effectiveOrigin, vector)];
  const deliveryVector = resolveActorSaveVector(vector);
  let initialNaturalRoll: number | undefined;

  if (params.skipInitialSave !== true && !immCheck.suspendedByWard) {
    const saveMod = resolveContextualAfflictionSaveBonus({
      state: runningState,
      targetId: params.targetId,
      saveType: def.saveType,
      effectTags,
      ...(inAntimagicField ? { inAntimagicField: true } : {})
    });
    const saveRes = resolveActorSavingThrow({
      state: runningState,
      entityId: params.targetId,
      saveType: def.saveType,
      saveModifier: saveMod,
      dc: effectiveDc,
      saveEffect: 'negates',
      effectId: `affliction:${def.id}`,
      effectTags,
      ...(deliveryVector !== undefined ? { deliveryVector } : {}),
      conditionalEffectModsAlreadyApplied: true,
      ...(params.sourceEntityId !== undefined ? { sourceEntityId: params.sourceEntityId } : {}),
      ...(params.forcedSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedSaveRoll } : {})
    });
    runningState = saveRes.state;
    initialNaturalRoll = saveRes.naturalRoll;
    if (saveRes.success) {
      runningState = addMessage(
        runningState,
        `[${def.saveType.toUpperCase()} Save vs ${def.name} (DC ${effectiveDc}): d20(${saveRes.naturalRoll}) + ${saveMod} = ${saveRes.total} — SAVED!]`,
        MessageLogCategory.CombatMiss
      );
      return { state: runningState, exposed: true, contracted: false };
    }
    runningState = addMessage(
      runningState,
      `[${def.saveType.toUpperCase()} Save vs ${def.name} (DC ${effectiveDc}): d20(${saveRes.naturalRoll}) + ${saveMod} = ${saveRes.total} — FAILED!]`,
      MessageLogCategory.CombatHit
    );
  }

  const mergedQualities = resolveEffectivePoisonQualities(def.qualities, params.qualitiesOverride);
  const grippingDegree = getGrippingDegreeFromQualities(mergedQualities);
  const hasContagious = hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.Contagious);

  const intervalTurns = resolveAfflictionIntervalTurns(
    runningState,
    def.periodicEffects.intervalDiceOrFixed,
    def.periodicEffects.intervalTurns
  );
  const rulesetOpts = resolveDnD35eRulesetOptions(runningState.campaign);
  const becomesAsymptomaticCarrier =
    !immCheck.suspendedByWard &&
    initialNaturalRoll === 1 &&
    rulesetOpts.enableAsymptomaticCarrierOnNat1 === true &&
    profile.asymptomaticCarrierEligible &&
    def.contagious?.enabled === true;
  const usesIncubation =
    !becomesAsymptomaticCarrier &&
    params.immediateOnset !== true &&
    def.incubation.mode !== 'immediate' &&
    def.initialEffects === undefined;

  let nextStage: StatusProgressionState['stage'] = 'secondary_pending';
  let turnsUntilNextCheck = 0;

  if (immCheck.suspendedByWard) {
    // Under RAW Delay Poison / Delay Disease, the entire affliction (including initial save and initial damage)
    // is suspended until the ward expires, then resolves on the first unsuspended turn.
    nextStage = 'initial_pending';
    turnsUntilNextCheck = 1;
  } else if (becomesAsymptomaticCarrier) {
    nextStage = 'repeating';
    turnsUntilNextCheck = intervalTurns;
  } else if (usesIncubation) {
    nextStage = 'incubating';
    turnsUntilNextCheck = resolveIncubationTurns(runningState, def);
  } else {
    if (def.initialEffects) {
      const initialRes = applyAfflictionStagePayload({
        state: runningState,
        targetId: params.targetId,
        sourceEntityId: params.sourceEntityId,
        affliction: def,
        payload: def.initialEffects,
        effectiveDc,
        sysContent,
        interaction: params.interaction,
        qualities: mergedQualities
      });
      runningState = initialRes.state;
      if (initialRes.summaryParts.length > 0) {
        runningState = addMessage(
          runningState,
          `[${def.name} Initial] ${targetName} suffers ${initialRes.summaryParts.join(', ')}!`,
          MessageLogCategory.CombatHit
        );
      }
    } else if (params.immediateOnset === true) {
      // Spells like Contagion bypass incubation and strike immediately with onset payload.
      const onsetRes = applyAfflictionStagePayload({
        state: runningState,
        targetId: params.targetId,
        sourceEntityId: params.sourceEntityId,
        affliction: def,
        payload: def.periodicEffects.payload,
        effectiveDc,
        sysContent,
        interaction: params.interaction,
        qualities: mergedQualities
      });
      runningState = onsetRes.state;
      if (onsetRes.summaryParts.length > 0) {
        runningState = addMessage(
          runningState,
          `[${def.name} Onset] ${targetName} suffers ${onsetRes.summaryParts.join(', ')}!`,
          MessageLogCategory.CombatHit
        );
      }
    }

    if (
      def.periodicEffects.maxStages === 1 &&
      grippingDegree === 0 &&
      !hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.Repeating)
    ) {
      return { state: runningState, exposed: true, contracted: true };
    }

    if (params.immediateOnset === true) {
      turnsUntilNextCheck = intervalTurns;
      nextStage = 'repeating';
    } else if (def.incubation.mode !== 'immediate') {
      turnsUntilNextCheck = resolveIncubationTurns(runningState, def);
      nextStage = resolvePostInitialAfflictionStage(def);
    } else {
      turnsUntilNextCheck = intervalTurns;
      nextStage = 'repeating';
    }
  }

  const isBlindIncubation =
    nextStage === 'incubating' && profile.concealableDuringIncubation && rulesetOpts.hiddenDiseaseIncubation === true;

  const hasRepeating = hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.Repeating);
  const isMounting = hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.Mounting);
  const initialMountingOffset =
    isMounting && !immCheck.suspendedByWard && nextStage !== 'incubating' ? Math.min(effectiveDc, 2) : undefined;
  const resolvedRecoverySaves = hasRepeating
    ? Math.max(2, grippingDegree)
    : grippingDegree > 0
      ? grippingDegree
      : def.recovery.savesRequired;

  const progressionState: StatusProgressionState = {
    kind: def.kind,
    payloadId: def.id,
    stage: nextStage,
    stageIndex: usesIncubation || nextStage === 'initial_pending' ? 0 : 1,
    turnsUntilNextCheck: Math.max(1, turnsUntilNextCheck),
    intervalTurns,
    consecutiveSuccesses: 0,
    totalSuccesses: 0,
    ...(resolvedRecoverySaves > 0 ? { recoverySavesRequired: resolvedRecoverySaves } : {}),
    ...(def.periodicEffects.maxStages !== undefined ? { maxStages: def.periodicEffects.maxStages } : {}),
    overrideDc: effectiveDc,
    ...(initialMountingOffset !== undefined ? { dcEscalationOffset: initialMountingOffset } : {}),
    origin: effectiveOrigin,
    deliveryVector: vector,
    ...(def.cureRequirements.requiredLockTagsFirst.length > 0
      ? { lockedByTags: [...def.cureRequirements.requiredLockTagsFirst] }
      : {}),
    ...(becomesAsymptomaticCarrier
      ? {
          asymptomaticCarrier: true,
          suppressPeriodicDamage: true,
          isHiddenUntilOnset: true,
          diagnosed: false
        }
      : isBlindIncubation
        ? { isHiddenUntilOnset: true, diagnosed: false }
        : { diagnosed: true }),
    interruptsTimeSkip: !becomesAsymptomaticCarrier,
    lastCheckTurn: runningState.globalTurn || 0,
    lastOutcome: 'failed',
    ...(mergedQualities.length > 0 ? { qualities: mergedQualities } : {}),
    ...(grippingDegree > 0 ? { grippingDegree } : {}),
    ...(hasContagious ? { contagiousChargesRemaining: 1 } : {})
  };

  const baseStatusId = profile.baseStatusId;
  const rawKey = `${profile.keyPrefix}:${def.id}`;
  const blocksNaturalHeal =
    def.initialEffects?.preventNaturalAbilityHealing === true ||
    def.periodicEffects.payload.preventNaturalAbilityHealing === true ||
    grippingDegree > 0;
  const blocksMagicalHeal =
    def.initialEffects?.preventMagicalAbilityHealing === true ||
    def.periodicEffects.payload.preventMagicalAbilityHealing === true ||
    inAntimagicField;
  const grantedTags = Array.from(
    new Set([
      ...effectTags,
      ...def.cureRequirements.requiredLockTagsFirst,
      ...(blocksNaturalHeal ? ['prevent_natural_ability_healing'] : []),
      ...(blocksMagicalHeal ? ['prevent_magical_ability_healing'] : []),
      ...(inAntimagicField ? ['antimagic'] : [])
    ])
  );

  // Use deterministic collision-free instance keys for independently stacking afflictions so doses track separate timers.
  const stacksIndependently = profile.stackingMode === 'stack_independent';
  let effectKey = rawKey;
  if (stacksIndependently) {
    const existingIds = new Set((existingStatuses?.activeEffects ?? []).map((e) => e.effectId));
    if (existingIds.has(effectKey)) {
      let seq = 2;
      while (existingIds.has(`${rawKey}#${seq}`)) {
        seq += 1;
      }
      effectKey = `${rawKey}#${seq}`;
    }
  }

  runningState = applyStatusEffect(
    runningState,
    params.targetId,
    effectKey,
    Math.max(10, turnsUntilNextCheck + intervalTurns),
    params.sourceEntityId,
    params.interaction,
    {
      baseStatusId,
      displayName: def.name,
      summary: def.description,
      polarity: 'debuff',
      ...(params.sourcePath !== undefined ? { sourcePath: params.sourcePath } : { sourcePath: `affliction:${def.id}` }),
      ...(params.casterLevel !== undefined ? { casterLevel: params.casterLevel } : {}),
      grantedTags,
      isPermanent: true,
      replaceExisting: !stacksIndependently,
      allowMultipleInstances: stacksIndependently,
      progressionState
    }
  );

  if (immCheck.suspendedByWard) {
    runningState = addMessage(
      runningState,
      `[${def.name}] Held at bay by active protective ward until it expires.`,
      MessageLogCategory.System
    );
  } else if (nextStage === 'incubating' && !isBlindIncubation) {
    runningState = addMessage(
      runningState,
      `${targetName} contracts ${def.name} (incubating).`,
      MessageLogCategory.CombatHit
    );
  }

  return {
    state: runningState,
    exposed: true,
    contracted: true,
    effectId: effectKey
  };
}
