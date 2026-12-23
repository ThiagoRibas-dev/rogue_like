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
import { exposeActorToAffliction } from './affliction_exposure.ts';
import { resolveEffectivePoisonQualities } from './affliction_qualities.ts';

/** Canonical contact interaction kinds that trigger Dragon #322 `contagious` 1-touch transfer. */
export type ContagiousContactKind = 'unarmed_or_natural' | 'grapple' | 'touch_spell' | 'heal_skill';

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

  const pendingTransfers: Array<{
    readonly effectId: string;
    readonly payloadId: string;
    readonly activeDc?: number | undefined;
    readonly strippedQualities: ReadonlyArray<string>;
    readonly displayName: string;
  }> = [];

  const updatedEffects: ActiveStatusEffect[] = statuses.activeEffects.map((eff) => {
    const prog = eff.progressionState;
    if (!prog || prog.stage === 'recovered') return eff;
    if ((prog.contagiousChargesRemaining ?? 0) <= 0) return eff;

    const merged = resolveEffectivePoisonQualities(prog.qualities);
    const strippedQualities = merged.filter((q) => q !== DND35E_POISON_QUALITY.Contagious);
    const activeDc = prog.overrideDc !== undefined ? prog.overrideDc + (prog.dcEscalationOffset ?? 0) : undefined;
    pendingTransfers.push({
      effectId: eff.effectId,
      payloadId: prog.payloadId,
      ...(activeDc !== undefined ? { activeDc } : {}),
      strippedQualities,
      displayName: eff.displayName ?? prog.payloadId
    });
    return {
      ...eff,
      progressionState: {
        ...prog,
        contagiousChargesRemaining: 0
      }
    };
  });

  if (pendingTransfers.length === 0) {
    return { state, transferredCount: 0 };
  }

  let runningState = addComponent(state, carrierId, {
    ...statuses,
    activeEffects: updatedEffects
  });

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
      vectorOverride: 'contact',
      ...(transfer.activeDc !== undefined ? { dcOverride: transfer.activeDc } : {}),
      qualitiesOverride: transfer.strippedQualities,
      sourcePath: `contagious:${transfer.payloadId}`
    });
    runningState = expRes.state;
    if (expRes.exposed) {
      transferredCount += 1;
    }
  }

  return { state: runningState, transferredCount };
}

/**
 * Canonical Tier 2 SPOC for Dragon #322 `contagious` 1-touch contact poison transfer.
 * Decrements `contagiousChargesRemaining` to `0` on the carrier and strips `'contagious'` from
 * the transferred quality list to strictly prevent recursive epidemics.
 */
export function triggerContagiousPoisonContactTransfer(params: {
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
 * Applies Dragon #322 `contagious` 1-touch contact transfer during a live grapple interaction
 * (bidirectional so either grappler may pass a contagious poison to the other).
 */
export function applyGrappleContagiousContactTransfer(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId
): { readonly state: GameState; readonly transferredCount: number } {
  return triggerContagiousPoisonContactTransfer({
    state,
    carrierId: attackerId,
    recipientId: defenderId,
    contactKind: 'grapple',
    bidirectional: true
  });
}
