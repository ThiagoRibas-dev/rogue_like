import { getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type InteractionChain,
  type StatusEffectsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { rollDeterministicDice } from '../../utils/dice.ts';
import { getEffectiveStats } from '../../utils/stats.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import type { ActiveStatusEffectMetadata } from './status_condition_semantics.ts';
import { appendExpiredStatusHistory, commitStatusEffectsComponent } from './status_mutation_helpers.ts';

/** Standard d20 expression used by Console default secondary-stage saving throws. */
const CONSOLE_SECONDARY_SAVE_DICE = '1d20';

/**
 * Evaluates a Console-default secondary stage for a multi-stage status effect (e.g., delayed poison)
 * when the active ruleset cartridge does not implement `resolveStatusSecondaryStage`.
 */
export function resolveConsoleSecondaryStatusStage(
  state: GameState,
  entityId: EntityId,
  active: ActiveStatusEffect,
  def: GameState['campaign']['status'][string]
): { readonly state: GameState; readonly resisted: boolean; readonly damage: number } {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeIds = new Set((statuses?.activeEffects ?? []).map((e) => e.effectId));

  if (def.resistedByStatusIds && def.resistedByStatusIds.some((id) => activeIds.has(id))) {
    const actorName = resolveEntityDisplayName(state, entityId, 'Creature');
    const nextState = addMessage(
      state,
      `${actorName} resists the secondary stage of ${active.displayName ?? def.name}.`,
      MessageLogCategory.System
    );
    return { state: nextState, resisted: true, damage: 0 };
  }

  if (def.secondarySaveDc !== undefined) {
    const stats = getEffectiveStats(state, entityId);
    const saveBonus = Math.floor(stats.defense / 2);
    const roll = rollDeterministicDice(CONSOLE_SECONDARY_SAVE_DICE);
    if (roll + saveBonus >= def.secondarySaveDc) {
      const actorName = resolveEntityDisplayName(state, entityId, 'Creature');
      const nextState = addMessage(
        state,
        `${actorName} saves against the secondary stage of ${active.displayName ?? def.name} (${roll + saveBonus} vs DC ${def.secondarySaveDc}).`,
        MessageLogCategory.System
      );
      return { state: nextState, resisted: true, damage: 0 };
    }
  }

  let damage = 0;
  if (def.secondaryDamageFormula !== undefined && def.secondaryDamageFormula.trim().length > 0) {
    damage = rollDeterministicDice(def.secondaryDamageFormula);
  } else if (def.secondaryDamage !== undefined && def.secondaryDamage > 0) {
    damage = def.secondaryDamage;
  }

  return { state, resisted: false, damage };
}

/** Resolves ruleset-specific or Console-default secondary stage triggers during a turn tick. */
export function evaluateStatusSecondaryStageTick(
  state: GameState,
  entityId: EntityId,
  active: ActiveStatusEffect,
  def: GameState['campaign']['status'][string]
): { readonly state: GameState; readonly damage: number } {
  let nextState = state;
  const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
  if (ruleset.resolveStatusSecondaryStage) {
    const stageRes = ruleset.resolveStatusSecondaryStage(nextState, entityId, active, def);
    nextState = stageRes.state;
    if (stageRes.resisted) {
      return { state: nextState, damage: 0 };
    }
    const secDmg =
      def.secondaryDamageFormula !== undefined && def.secondaryDamageFormula.trim().length > 0
        ? rollDeterministicDice(def.secondaryDamageFormula)
        : (def.secondaryDamage ?? 0);
    return { state: nextState, damage: Math.max(0, secDmg) };
  }
  const stageRes = resolveConsoleSecondaryStatusStage(nextState, entityId, active, def);
  return {
    state: stageRes.state,
    damage: !stageRes.resisted && stageRes.damage > 0 ? stageRes.damage : 0
  };
}

/**
 * Helper to apply a status effect to an entity.
 * Supports `replaceExisting` (recording the replaced entry in `expiredHistory`), `breakOnHitSourceEntityId`,
 * and `modalRequiredStanceTag`.
 */
export function applyStatusEffect(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  duration: number,
  sourceEntityId?: EntityId,
  interaction?: InteractionChain,
  metadata?: ActiveStatusEffectMetadata
): GameState {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects);
  const resolvedBaseId = metadata?.baseStatusId ?? effectId;
  const def = state.campaign.status[resolvedBaseId];
  const hasSecondaryStage = metadata?.progressionState === undefined && def?.secondaryTriggerAfterTurns !== undefined;
  const resolvedSourceId = sourceEntityId ?? interaction?.originatorEntityId;

  let resolvedEffectId = effectId;
  if (metadata?.allowMultipleInstances === true && statuses) {
    const existingIds = new Set(statuses.activeEffects.map((e) => e.effectId));
    if (existingIds.has(resolvedEffectId)) {
      let seq = 2;
      while (existingIds.has(`${effectId}#${seq}`)) {
        seq += 1;
      }
      resolvedEffectId = `${effectId}#${seq}`;
    }
  }

  const nextActive: ActiveStatusEffect = {
    effectId: resolvedEffectId,
    ...(metadata?.baseStatusId !== undefined || resolvedEffectId !== effectId ? { baseStatusId: resolvedBaseId } : {}),
    duration,
    ...(resolvedSourceId !== undefined ? { sourceEntityId: resolvedSourceId } : {}),
    ...(hasSecondaryStage ? { elapsedTurns: 0, secondaryResolved: false } : {}),
    ...(interaction !== undefined ? { interaction } : {}),
    ...(metadata?.displayName !== undefined ? { displayName: metadata.displayName } : {}),
    ...(metadata?.summary !== undefined ? { summary: metadata.summary } : {}),
    ...(metadata?.polarity !== undefined ? { polarity: metadata.polarity } : {}),
    ...(metadata?.color !== undefined ? { color: metadata.color } : {}),
    ...(metadata?.sourcePath !== undefined ? { sourcePath: metadata.sourcePath } : {}),
    ...(metadata?.casterLevel !== undefined ? { casterLevel: metadata.casterLevel } : {}),
    ...(metadata?.linkedConditionId !== undefined ? { linkedConditionId: metadata.linkedConditionId } : {}),
    ...(metadata?.grantedTags !== undefined ? { grantedTags: metadata.grantedTags } : {}),
    ...(metadata?.isPermanent !== undefined ? { isPermanent: metadata.isPermanent } : {}),
    ...(metadata?.breakOnHitSourceEntityId !== undefined
      ? { breakOnHitSourceEntityId: metadata.breakOnHitSourceEntityId }
      : {}),
    ...(metadata?.contingency !== undefined ? { contingency: metadata.contingency } : {}),
    ...(metadata?.dischargePayload !== undefined ? { dischargePayload: metadata.dischargePayload } : {}),
    ...(metadata?.dynamicEnergyResistances !== undefined
      ? { dynamicEnergyResistances: metadata.dynamicEnergyResistances }
      : {}),
    ...(metadata?.energyAbsorptionRemaining !== undefined
      ? { energyAbsorptionRemaining: metadata.energyAbsorptionRemaining }
      : {}),
    ...(metadata?.remainingTurnLevels !== undefined ? { remainingTurnLevels: metadata.remainingTurnLevels } : {}),
    ...(metadata?.modalRequiredStanceTag !== undefined
      ? { modalRequiredStanceTag: metadata.modalRequiredStanceTag }
      : {}),
    ...(metadata?.expireTurningWhenDepleted !== undefined
      ? { expireTurningWhenDepleted: metadata.expireTurningWhenDepleted }
      : {}),
    ...(metadata?.modalSpellId !== undefined ? { modalSpellId: metadata.modalSpellId } : {}),
    ...(metadata?.activeModeId !== undefined ? { activeModeId: metadata.activeModeId } : {}),
    ...(metadata?.grantedBreathModes !== undefined ? { grantedBreathModes: metadata.grantedBreathModes } : {}),
    ...(metadata?.ongoingBurn !== undefined ? { ongoingBurn: metadata.ongoingBurn } : {}),
    ...(metadata?.declaredRollBonus !== undefined ? { declaredRollBonus: metadata.declaredRollBonus } : {}),
    ...(metadata?.progressionState !== undefined ? { progressionState: metadata.progressionState } : {}),
    ...(metadata?.dismissible !== undefined ? { dismissible: metadata.dismissible } : {}),
    ...(metadata?.remainingCharges !== undefined ? { remainingCharges: metadata.remainingCharges } : {}),
    ...(metadata?.maxCharges !== undefined ? { maxCharges: metadata.maxCharges } : {}),
    ...(metadata?.chargeRefreshCycle !== undefined ? { chargeRefreshCycle: metadata.chargeRefreshCycle } : {}),
    ...(metadata?.triggerRelease !== undefined ? { triggerRelease: metadata.triggerRelease } : {}),
    ...(metadata?.sightAnchoredToEntityId !== undefined
      ? { sightAnchoredToEntityId: metadata.sightAnchoredToEntityId }
      : {}),
    ...(metadata?.afterSightLostRounds !== undefined ? { afterSightLostRounds: metadata.afterSightLostRounds } : {}),
    ...(metadata?.sightLostRemainingRounds !== undefined
      ? { sightLostRemainingRounds: metadata.sightLostRemainingRounds }
      : {}),
    ...(metadata?.onExpireConditionId !== undefined ? { onExpireConditionId: metadata.onExpireConditionId } : {}),
    ...(metadata?.onExpireDurationRounds !== undefined
      ? { onExpireDurationRounds: metadata.onExpireDurationRounds }
      : {}),
    ...(metadata?.onExpireSuppressedByTags !== undefined
      ? { onExpireSuppressedByTags: metadata.onExpireSuppressedByTags }
      : {}),
    ...(metadata?.saveReplacementRoll !== undefined ? { saveReplacementRoll: metadata.saveReplacementRoll } : {}),
    ...(metadata?.saveReplacementEffectTagsAny !== undefined
      ? { saveReplacementEffectTagsAny: metadata.saveReplacementEffectTagsAny }
      : {}),
    ...(metadata?.auraAnchor !== undefined ? { auraAnchor: metadata.auraAnchor } : {}),
    ...(metadata?.grantedModifiers !== undefined ? { grantedModifiers: metadata.grantedModifiers } : {}),
    ...(metadata?.ageYearsDelta !== undefined ? { ageYearsDelta: metadata.ageYearsDelta } : {}),
    ...(metadata?.ageStageOffset !== undefined ? { ageStageOffset: metadata.ageStageOffset } : {}),
    ...(metadata?.grantedTempHpAmount !== undefined ? { grantedTempHpAmount: metadata.grantedTempHpAmount } : {}),
    ...(metadata?.abilityDamageAbsorptionRemaining !== undefined
      ? { abilityDamageAbsorptionRemaining: metadata.abilityDamageAbsorptionRemaining }
      : {}),
    ...(metadata?.breaksOnHostileAction !== undefined ? { breaksOnHostileAction: metadata.breaksOnHostileAction } : {}),
    ...(metadata?.decoyPool !== undefined ? { decoyPool: metadata.decoyPool } : {}),
    ...(metadata?.onMovementStepDamage !== undefined ? { onMovementStepDamage: metadata.onMovementStepDamage } : {}),
    ...(metadata?.illusionMask !== undefined ? { illusionMask: metadata.illusionMask } : {})
  };

  let nextState = state;

  if (statuses) {
    const existingIndex =
      metadata?.allowMultipleInstances === true
        ? -1
        : statuses.activeEffects.findIndex((e) => e.effectId === resolvedEffectId);
    const nextEffects = [...statuses.activeEffects];
    let nextHistory = statuses.expiredHistory ?? [];

    if (existingIndex >= 0) {
      const existing = nextEffects[existingIndex]!;
      const nextInteraction = interaction ?? existing.interaction;
      if (metadata?.replaceExisting === true) {
        nextHistory = appendExpiredStatusHistory(nextHistory, [existing], state.globalTurn || 0, 'replaced');
        nextEffects[existingIndex] = {
          ...nextActive,
          ...(nextInteraction !== undefined ? { interaction: nextInteraction } : {})
        };
      } else {
        const newDuration = Math.max(existing.duration, duration);
        nextEffects[existingIndex] = {
          ...existing,
          duration: newDuration,
          ...(resolvedSourceId !== undefined ? { sourceEntityId: resolvedSourceId } : {}),
          ...(hasSecondaryStage ? { elapsedTurns: 0, secondaryResolved: false } : {}),
          ...(nextInteraction !== undefined ? { interaction: nextInteraction } : {}),
          ...(metadata?.baseStatusId !== undefined ? { baseStatusId: metadata.baseStatusId } : {}),
          ...(metadata?.displayName !== undefined ? { displayName: metadata.displayName } : {}),
          ...(metadata?.summary !== undefined ? { summary: metadata.summary } : {}),
          ...(metadata?.polarity !== undefined ? { polarity: metadata.polarity } : {}),
          ...(metadata?.color !== undefined ? { color: metadata.color } : {}),
          ...(metadata?.sourcePath !== undefined ? { sourcePath: metadata.sourcePath } : {}),
          ...(metadata?.casterLevel !== undefined ? { casterLevel: metadata.casterLevel } : {}),
          ...(metadata?.linkedConditionId !== undefined ? { linkedConditionId: metadata.linkedConditionId } : {}),
          ...(metadata?.grantedTags !== undefined ? { grantedTags: metadata.grantedTags } : {}),
          ...(metadata?.isPermanent !== undefined ? { isPermanent: metadata.isPermanent } : {}),
          ...(metadata?.breakOnHitSourceEntityId !== undefined
            ? { breakOnHitSourceEntityId: metadata.breakOnHitSourceEntityId }
            : {}),
          ...(metadata?.contingency !== undefined ? { contingency: metadata.contingency } : {}),
          ...(metadata?.dischargePayload !== undefined ? { dischargePayload: metadata.dischargePayload } : {}),
          ...(metadata?.dynamicEnergyResistances !== undefined
            ? { dynamicEnergyResistances: metadata.dynamicEnergyResistances }
            : {}),
          ...(metadata?.remainingTurnLevels !== undefined ? { remainingTurnLevels: metadata.remainingTurnLevels } : {}),
          ...(metadata?.modalRequiredStanceTag !== undefined
            ? { modalRequiredStanceTag: metadata.modalRequiredStanceTag }
            : {}),
          ...(metadata?.expireTurningWhenDepleted !== undefined
            ? { expireTurningWhenDepleted: metadata.expireTurningWhenDepleted }
            : {}),
          ...(metadata?.modalSpellId !== undefined ? { modalSpellId: metadata.modalSpellId } : {}),
          ...(metadata?.activeModeId !== undefined ? { activeModeId: metadata.activeModeId } : {}),
          ...(metadata?.grantedBreathModes !== undefined ? { grantedBreathModes: metadata.grantedBreathModes } : {}),
          ...(metadata?.ongoingBurn !== undefined ? { ongoingBurn: metadata.ongoingBurn } : {}),
          ...(metadata?.progressionState !== undefined ? { progressionState: metadata.progressionState } : {}),
          ...(metadata?.dismissible !== undefined ? { dismissible: metadata.dismissible } : {}),
          ...(metadata?.remainingCharges !== undefined ? { remainingCharges: metadata.remainingCharges } : {}),
          ...(metadata?.maxCharges !== undefined ? { maxCharges: metadata.maxCharges } : {}),
          ...(metadata?.chargeRefreshCycle !== undefined ? { chargeRefreshCycle: metadata.chargeRefreshCycle } : {}),
          ...(metadata?.triggerRelease !== undefined ? { triggerRelease: metadata.triggerRelease } : {}),
          ...(metadata?.sightAnchoredToEntityId !== undefined
            ? { sightAnchoredToEntityId: metadata.sightAnchoredToEntityId }
            : {}),
          ...(metadata?.afterSightLostRounds !== undefined
            ? { afterSightLostRounds: metadata.afterSightLostRounds }
            : {}),
          ...(metadata?.sightLostRemainingRounds !== undefined
            ? { sightLostRemainingRounds: metadata.sightLostRemainingRounds }
            : {}),
          ...(metadata?.onExpireConditionId !== undefined ? { onExpireConditionId: metadata.onExpireConditionId } : {}),
          ...(metadata?.onExpireDurationRounds !== undefined
            ? { onExpireDurationRounds: metadata.onExpireDurationRounds }
            : {}),
          ...(metadata?.onExpireSuppressedByTags !== undefined
            ? { onExpireSuppressedByTags: metadata.onExpireSuppressedByTags }
            : {}),
          ...(metadata?.saveReplacementRoll !== undefined ? { saveReplacementRoll: metadata.saveReplacementRoll } : {}),
          ...(metadata?.saveReplacementEffectTagsAny !== undefined
            ? { saveReplacementEffectTagsAny: metadata.saveReplacementEffectTagsAny }
            : {}),
          ...(metadata?.auraAnchor !== undefined ? { auraAnchor: metadata.auraAnchor } : {}),
          ...(metadata?.grantedModifiers !== undefined ? { grantedModifiers: metadata.grantedModifiers } : {}),
          ...(metadata?.grantedTempHpAmount !== undefined ? { grantedTempHpAmount: metadata.grantedTempHpAmount } : {}),
          ...(metadata?.abilityDamageAbsorptionRemaining !== undefined
            ? { abilityDamageAbsorptionRemaining: metadata.abilityDamageAbsorptionRemaining }
            : {})
        };
      }
    } else {
      nextEffects.push(nextActive);
    }

    nextState = commitStatusEffectsComponent(nextState, entityId, nextEffects, nextHistory);
  } else {
    nextState = commitStatusEffectsComponent(nextState, entityId, [nextActive], []);
  }

  const isPlayer = isPlayerEntity(state, entityId);

  if (isPlayer && def) {
    nextState = addMessage(nextState, `You are now ${def.name}.`, MessageLogCategory.System);
  }

  return nextState;
}
