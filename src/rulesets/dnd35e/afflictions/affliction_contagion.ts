import { DND35E_POISON_QUALITY } from '../constants/protocol_keys.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { resolveDnD35eRulesetOptions } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { exposeActorToAffliction } from './affliction_exposure.ts';
import { resolveEffectivePoisonQualities } from './affliction_qualities.ts';
import type { DnD35AfflictionVector } from './affliction_schemas.ts';

/** Canonical contact interaction kinds that trigger contagious poison or disease transfer. */
export type ContagiousContactKind = 'unarmed_or_natural' | 'grapple' | 'touch_spell' | 'heal_skill';

interface PendingTransfer {
  readonly effectId: string;
  readonly payloadId: string;
  readonly vector: DnD35AfflictionVector;
  readonly activeDc?: number | undefined;
  readonly strippedQualities?: ReadonlyArray<string> | undefined;
  readonly displayName: string;
  readonly sourceTag: string;
}

function resolveDiseaseContactVector(
  vectors: ReadonlyArray<DnD35AfflictionVector>,
  contactKind: ContagiousContactKind
): DnD35AfflictionVector | null {
  if (vectors.length === 0 || vectors.includes('contact')) return 'contact';
  if (contactKind === 'unarmed_or_natural' && vectors.includes('injury')) return 'injury';
  return null;
}

function transferFromCarrierToRecipient(
  state: GameState,
  carrierId: EntityId,
  recipientId: EntityId,
  contactKind: ContagiousContactKind
): { readonly state: GameState; readonly transferredCount: number } {
  if (carrierId === recipientId) {
    return { state, transferredCount: 0 };
  }

  const statuses = getComponent(state, carrierId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, transferredCount: 0 };
  }

  const sysContent = getDnD35SystemContent(state.campaign);
  const enableDiseaseContagion = resolveDnD35eRulesetOptions(state.campaign).enableDiseaseContagion === true;
  const pendingTransfers: PendingTransfer[] = [];
  let carrierModified = false;

  const updatedEffects: ActiveStatusEffect[] = statuses.activeEffects.map((eff) => {
    const prog = eff.progressionState;
    if (!prog || prog.stage === 'recovered') return eff;

    // Path A: Dragon #322 single-touch contagious poison charges.
    if ((prog.contagiousChargesRemaining ?? 0) > 0) {
      const merged = resolveEffectivePoisonQualities(prog.qualities);
      const strippedQualities = merged.filter((q) => q !== DND35E_POISON_QUALITY.Contagious);
      const activeDc = prog.overrideDc !== undefined ? prog.overrideDc + (prog.dcEscalationOffset ?? 0) : undefined;
      pendingTransfers.push({
        effectId: eff.effectId,
        payloadId: prog.payloadId,
        vector: 'contact',
        ...(activeDc !== undefined ? { activeDc } : {}),
        strippedQualities,
        displayName: eff.displayName ?? prog.payloadId,
        sourceTag: `contagious:${prog.payloadId}`
      });
      carrierModified = true;
      return {
        ...eff,
        progressionState: {
          ...prog,
          contagiousChargesRemaining: 0
        }
      };
    }

    // Path B: Declarative stage-gated contagious diseases (alwaysActive or opt-in enableDiseaseContagion).
    const def = sysContent?.diseases?.[prog.payloadId] ?? sysContent?.poisons?.[prog.payloadId];
    const contagiousCfg = def?.contagious;
    if (!def || !contagiousCfg?.enabled) return eff;
    if (contagiousCfg.alwaysActive !== true && !enableDiseaseContagion) return eff;
    if (contagiousCfg.transferMode === 'single_touch' && prog.contagiousChargesRemaining === 0) return eff;

    const matchedVector = resolveDiseaseContactVector(contagiousCfg.vectors, contactKind);
    if (matchedVector === null) return eff;

    if (prog.asymptomaticCarrier === true) {
      if (contagiousCfg.contagiousWhileAsymptomatic === false) return eff;
    } else {
      if (prog.stageIndex < contagiousCfg.minStageIndex) return eff;
      if (contagiousCfg.maxStageIndex !== undefined && prog.stageIndex > contagiousCfg.maxStageIndex) return eff;
      if (prog.stage === 'incubating' && contagiousCfg.minStageIndex > 0) return eff;
    }

    const baseDc = prog.overrideDc ?? def.defaultDc;
    const activeDc = baseDc + (prog.dcEscalationOffset ?? 0) + contagiousCfg.dcOffset;
    const isSingleTouch = contagiousCfg.transferMode === 'single_touch';
    const strippedQualities = isSingleTouch
      ? resolveEffectivePoisonQualities(prog.qualities).filter((q) => q !== DND35E_POISON_QUALITY.Contagious)
      : undefined;

    pendingTransfers.push({
      effectId: eff.effectId,
      payloadId: prog.payloadId,
      vector: matchedVector,
      activeDc,
      ...(strippedQualities !== undefined ? { strippedQualities } : {}),
      displayName: eff.displayName ?? def.name,
      sourceTag: `contagion:${prog.payloadId}`
    });

    if (isSingleTouch) {
      carrierModified = true;
      return {
        ...eff,
        progressionState: {
          ...prog,
          contagiousChargesRemaining: 0
        }
      };
    }

    return eff;
  });

  if (pendingTransfers.length === 0) {
    return { state, transferredCount: 0 };
  }

  let runningState = carrierModified
    ? addComponent(state, carrierId, {
        ...statuses,
        activeEffects: updatedEffects
      })
    : state;

  const carrierName = resolveEntityDisplayName(runningState, carrierId, 'Creature');
  const recipientName = resolveEntityDisplayName(runningState, recipientId, 'Creature');
  let transferredCount = 0;

  for (const transfer of pendingTransfers) {
    runningState = addMessage(
      runningState,
      `[Contagious] ${transfer.displayName} transfers from ${carrierName} to ${recipientName} via ${contactKind.replace(/_/g, ' ')}!`,
      MessageLogCategory.CombatHit
    );
    const expRes = exposeActorToAffliction({
      state: runningState,
      targetId: recipientId,
      afflictionId: transfer.payloadId,
      sourceEntityId: carrierId,
      vectorOverride: transfer.vector,
      ...(transfer.activeDc !== undefined ? { dcOverride: transfer.activeDc } : {}),
      ...(transfer.strippedQualities !== undefined ? { qualitiesOverride: transfer.strippedQualities } : {}),
      sourcePath: transfer.sourceTag
    });
    runningState = expRes.state;
    if (expRes.exposed) {
      transferredCount += 1;
    }
  }

  return { state: runningState, transferredCount };
}

/**
 * Canonical Tier 2 SPOC for contagious affliction transfer across both Dragon #322 single-touch
 * poisons and declarative stage-gated contagious diseases (`alwaysActive` or opt-in
 * `enableDiseaseContagion`).
 */
export function triggerContagiousAfflictionContactTransfer(params: {
  readonly state: GameState;
  readonly carrierId: EntityId;
  readonly recipientId: EntityId;
  readonly contactKind: ContagiousContactKind;
  readonly bidirectional?: boolean | undefined;
}): { readonly state: GameState; readonly transferredCount: number } {
  let runningState = params.state;
  let totalTransferred = 0;

  const forward = transferFromCarrierToRecipient(
    runningState,
    params.carrierId,
    params.recipientId,
    params.contactKind
  );
  runningState = forward.state;
  totalTransferred += forward.transferredCount;

  if (params.bidirectional === true && params.carrierId !== params.recipientId) {
    const reverse = transferFromCarrierToRecipient(
      runningState,
      params.recipientId,
      params.carrierId,
      params.contactKind
    );
    runningState = reverse.state;
    totalTransferred += reverse.transferredCount;
  }

  return { state: runningState, transferredCount: totalTransferred };
}

/**
 * Wrapper preserving the Dragon #322 `contagious` contact transfer API while delegating to
 * the unified `triggerContagiousAfflictionContactTransfer` SPOC.
 */
export function triggerContagiousPoisonContactTransfer(params: {
  readonly state: GameState;
  readonly carrierId: EntityId;
  readonly recipientId: EntityId;
  readonly contactKind: ContagiousContactKind;
  readonly bidirectional?: boolean | undefined;
}): { readonly state: GameState; readonly transferredCount: number } {
  return triggerContagiousAfflictionContactTransfer(params);
}

/**
 * Applies bidirectional contagious contact transfer during a live grapple interaction.
 */
export function applyGrappleContagiousContactTransfer(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId
): { readonly state: GameState; readonly transferredCount: number } {
  return triggerContagiousAfflictionContactTransfer({
    state,
    carrierId: attackerId,
    recipientId: defenderId,
    contactKind: 'grapple',
    bidirectional: true
  });
}
