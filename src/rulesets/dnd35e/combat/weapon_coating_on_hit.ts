import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type CoatingComponent,
  type DamageComponent,
  type EquipmentComponent,
  type InteractionChain
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { exposeActorToAffliction } from '../afflictions/affliction_exposure.ts';
import { resolveAfflictionBehaviorProfile } from '../afflictions/affliction_profile.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/**
 * Evaluates and consumes 1 charge from an active `CoatingComponent` on the striking weapon entity
 * when a melee strike hits `defenderId`.
 * - When `strikingWeaponEntityId` is provided (or when the strike is natural/unarmed without a weapon entity),
 *   only that exact weapon entity's coating is inspected and decremented.
 * - For legacy direct callers that omit `strikingWeaponEntityId`, falls back to the first equipped coated item.
 *
 * @param state Current immutable GameState.
 * @param attackerId Attacker EntityId.
 * @param defenderId Defender EntityId.
 * @param defenderSelfTags Defender semantic tags.
 * @param strikingWeaponEntityId Optional EntityId of the specific weapon that delivered the strike.
 * @param interaction Optional InteractionChain for the strike.
 * @returns Updated GameState, extra coating damage dealt, and log suffix.
 */
export function applyAndConsumeWeaponCoatingOnHit(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  defenderSelfTags: ReadonlyArray<string>,
  strikingWeaponEntityId?: EntityId | null,
  interaction?: InteractionChain,
  forcedSaveRoll?: number
): {
  readonly state: GameState;
  readonly bonusDamage: number;
  readonly riderText: string;
} {
  let coatedWeaponId: EntityId | undefined;
  let coating: CoatingComponent | undefined;

  if (strikingWeaponEntityId !== undefined) {
    if (strikingWeaponEntityId === null) {
      return { state, bonusDamage: 0, riderText: '' };
    }
    const c = getComponent(state, strikingWeaponEntityId, ComponentType.Coating) as CoatingComponent | undefined;
    if (c && c.charges > 0) {
      coatedWeaponId = strikingWeaponEntityId;
      coating = c;
    }
  } else {
    const equip = getComponent(state, attackerId, ComponentType.Equipment) as EquipmentComponent | undefined;
    if (!equip) return { state, bonusDamage: 0, riderText: '' };
    for (const slot of equip.slots) {
      if (slot.equippedItem === null) continue;
      const c = getComponent(state, slot.equippedItem, ComponentType.Coating) as CoatingComponent | undefined;
      if (c && c.charges > 0) {
        coatedWeaponId = slot.equippedItem;
        coating = c;
        break;
      }
    }
  }

  if (coatedWeaponId === undefined || !coating) {
    return { state, bonusDamage: 0, riderText: '' };
  }

  let nextState = state;
  let bonusDamage = 0;
  let riderText = '';

  const baseChain =
    interaction ??
    coating.interaction ??
    createInteractionChain(attackerId, {
      kind: 'strike',
      attackerId,
      defenderId,
      strikeIndex: 0,
      attackSource: 'manufactured_primary'
    });
  const coatingChain = appendInteractionFrame(baseChain, {
    kind: 'item',
    itemEntityId: coatedWeaponId,
    itemId: coating.coatingItemId ?? 'coated_weapon',
    role: 'weapon'
  });

  const matchesTargetCondition =
    coating.targetConditionTag === undefined || defenderSelfTags.includes(coating.targetConditionTag);

  if (coating.bonusDamageDice && matchesTargetCondition) {
    bonusDamage = Math.max(1, evaluateDiceExpression(coating.bonusDamageDice).total);
    const dmgType = coating.bonusDamageType ?? 'fire';
    const existingDmg = getComponent(nextState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
    const instances = existingDmg ? [...existingDmg.instances] : [];
    instances.push({
      amount: bonusDamage,
      sourceEntityId: attackerId,
      tags: ['coating', dmgType],
      interaction: appendInteractionFrame(coatingChain, {
        kind: 'effect',
        effectId: coating.statusId,
        effectKind: 'coating',
        sourcePath: `item:${coating.coatingItemId ?? 'coating'}`
      })
    });
    nextState = addComponent(nextState, defenderId, {
      type: ComponentType.Damage,
      instances
    });
    riderText = ` + ${bonusDamage} ${dmgType} (coating)`;
  }

  if (coating.poisonId !== undefined || coating.statusId === 'poison') {
    const poisons = getDnD35SystemContent(nextState.campaign)?.poisons;
    const resolvedPoisonId =
      coating.poisonId ??
      Object.values(poisons ?? {}).find((p) => {
        const prof = resolveAfflictionBehaviorProfile(p);
        return prof.baseStatusId === 'poison' && prof.craftableAsToxin && p.deliveryVectors.includes('injury');
      })?.id;
    if (resolvedPoisonId !== undefined) {
      const expRes = exposeActorToAffliction({
        state: nextState,
        targetId: defenderId,
        afflictionId: resolvedPoisonId,
        sourceEntityId: attackerId,
        ...(coating.dcOverride !== undefined ? { dcOverride: coating.dcOverride } : {}),
        ...(coating.qualities !== undefined && coating.qualities.length > 0
          ? { qualitiesOverride: coating.qualities }
          : {}),
        ...(forcedSaveRoll !== undefined ? { forcedSaveRoll } : {}),
        interaction: coatingChain,
        sourcePath: `item:${coating.coatingItemId ?? 'coating'}`
      });
      nextState = expRes.state;
      if (expRes.contracted) {
        riderText += ` [${coating.poisonId ?? resolvedPoisonId}]`;
      }
    } else if (nextState.campaign.status['poison']) {
      nextState = applyStatusEffect(nextState, defenderId, 'poison', 3, attackerId, coatingChain);
      riderText += ' [Poisoned]';
    }
  } else if (coating.statusId === 'burning' && nextState.campaign.status['burning']) {
    nextState = applyStatusEffect(nextState, defenderId, 'burning', 2, attackerId, coatingChain);
  }

  const remainingCharges = coating.charges - 1;
  if (remainingCharges <= 0) {
    nextState = removeComponent(nextState, coatedWeaponId, ComponentType.Coating);
  } else {
    nextState = addComponent(nextState, coatedWeaponId, {
      ...coating,
      charges: remainingCharges
    });
  }

  return {
    state: nextState,
    bonusDamage,
    riderText
  };
}
