/**
 * @file Declarative Item-Overlay Contact & Strike Trigger Resolver (`resolveItemOverlayContactTriggers`).
 * Discharges `ItemOverlayEntry.triggerDescriptor` payloads (e.g. *Sacred Item*) on weapon strikes
 * or armor/shield contact, rolling damage, saving throw riders, condition application, and
 * shapechanger reversion.
 */

import { CONSOLE_EFFECT_TAG } from '../../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type InteractionChain,
  type ItemComponent,
  type ItemOverlayTriggerDescriptor,
  type PropertyOverlayComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { buildBypassTag, DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { applyMagicPsionicDamageMitigation } from '../magic/resistance_resolver.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';

const DEFAULT_TRIGGER_SAVE_DC = 14;
const DEFAULT_FALLBACK_CONDITION_DURATION = 1;

/** Outcome returned after evaluating contact triggers on a single imbued item instance. */
export interface ItemOverlayContactResult {
  readonly state: GameState;
  readonly triggeredCount: number;
  readonly bonusDamage: number;
  readonly riderText: string;
}

function matchesTriggerTarget(
  trigger: ItemOverlayTriggerDescriptor,
  contactingSelfTags: ReadonlyArray<string>,
  holderSelfTags: ReadonlyArray<string>,
  itemEffectTags: ReadonlyArray<string>
): boolean {
  if (trigger.targetCondition) {
    return matchesEntityTagCondition(trigger.targetCondition, holderSelfTags, itemEffectTags, contactingSelfTags);
  }
  if (trigger.targetTagsAny.length === 0) return true;
  return trigger.targetTagsAny.some((tag) => contactingSelfTags.includes(tag));
}

function evaluateSimpleDurationRounds(formula: string | undefined, casterLevel: number): number {
  if (!formula) return DEFAULT_FALLBACK_CONDITION_DURATION;
  const trimmed = formula.trim().toLowerCase();
  if (trimmed === 'cl' || trimmed === '1/level') return Math.max(1, casterLevel);
  const diceMatch = /^\d+d\d+(?:[+-]\d+)?$/i.exec(trimmed);
  if (diceMatch) return Math.max(1, evaluateDiceExpression(trimmed).total);
  const num = Number.parseInt(trimmed, 10);
  return Number.isNaN(num) ? DEFAULT_FALLBACK_CONDITION_DURATION : Math.max(1, num);
}

/**
 * Resolves all active `triggerDescriptor` overlays on `itemEntityId` when `contactingEntityId`
 * is struck by a weapon or strikes armor/shield worn by `holderId`.
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Item entity ID carrying one or more `itemOverlays`.
 * @param holderId Wielder or wearer of the imbued item.
 * @param contactingEntityId Opposing actor touching/struck by the imbued item.
 * @param contactingSelfTags Pre-projected semantic tags of `contactingEntityId`.
 * @param holderSelfTags Optional pre-projected semantic tags of `holderId`.
 * @param interaction Optional interaction chain for damage provenance.
 * @returns Updated `GameState`, number of triggers discharged, total bonus damage queued, and log rider text.
 */
export function resolveItemOverlayContactTriggers(
  state: GameState,
  itemEntityId: EntityId,
  holderId: EntityId,
  contactingEntityId: EntityId,
  contactingSelfTags: ReadonlyArray<string>,
  holderSelfTags: ReadonlyArray<string> = [],
  interaction?: InteractionChain
): ItemOverlayContactResult {
  const initialItem = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!initialItem?.itemOverlays || initialItem.itemOverlays.length === 0) {
    return { state, triggeredCount: 0, bonusDamage: 0, riderText: '' };
  }

  let runningState = state;
  let triggeredCount = 0;
  let bonusDamage = 0;
  let riderText = '';
  const itemsRegistry = getDnD35ItemsRegistry(runningState.campaign);
  const sysContent = getDnD35SystemContent(runningState.campaign);
  const rawDef = itemsRegistry[initialItem.itemId];
  const effDef = rawDef ? resolveEffectiveItemDefinition(rawDef, itemsRegistry, initialItem) : undefined;
  const itemDisplayName = resolveEntityDisplayName(runningState, itemEntityId, effDef?.name ?? 'Imbued Item');
  const contactingName = resolveEntityDisplayName(runningState, contactingEntityId, 'Target');
  const baseEffectTags = effDef?.tags ?? [];

  const updatedOverlays = [...initialItem.itemOverlays];
  const indicesToRemove = new Set<number>();

  for (let i = 0; i < updatedOverlays.length; i++) {
    const overlay = updatedOverlays[i]!;
    const trig = overlay.triggerDescriptor;
    if (!trig || trig.charges <= 0) continue;

    const itemTags = Array.from(new Set([...baseEffectTags, ...(overlay.grantedTags ?? [])]));
    if (!matchesTriggerTarget(trig, contactingSelfTags, holderSelfTags, itemTags)) {
      continue;
    }

    triggeredCount += 1;
    const rawRolled = trig.damageDice ? Math.max(1, evaluateDiceExpression(trig.damageDice).total) : 0;
    const dmgType = trig.damageType ?? 'positive';
    if (rawRolled > 0) {
      const mitigatedAmount = applyMagicPsionicDamageMitigation(runningState, contactingEntityId, rawRolled);
      if (mitigatedAmount > 0) {
        const existingDmg = getComponent(runningState, contactingEntityId, ComponentType.Damage) as
          DamageComponent | undefined;
        runningState = addComponent(runningState, contactingEntityId, {
          type: ComponentType.Damage,
          instances: [
            ...(existingDmg?.instances ?? []),
            {
              amount: mitigatedAmount,
              sourceEntityId: holderId,
              tags: [CONSOLE_EFFECT_TAG.Spell, dmgType, buildBypassTag(DR_BYPASS_KEY.All)],
              ...(interaction !== undefined ? { interaction } : {})
            }
          ]
        });
        bonusDamage += mitigatedAmount;
        riderText += ` + ${mitigatedAmount} ${dmgType} (${overlay.sourceId.replace(/_/g, ' ')})`;
      }
    }

    let appliedCondId: string | undefined;
    let appliedDuration = DEFAULT_FALLBACK_CONDITION_DURATION;
    if (trig.saveType) {
      const contactDag = evaluateDnD35eEntityDAG(runningState, contactingEntityId);
      const saveBonus = contactDag?.dagResult.saves[trig.saveType] ?? 0;
      const saveRes = resolveActorSavingThrow({
        state: runningState,
        entityId: contactingEntityId,
        saveType: trig.saveType,
        saveModifier: saveBonus,
        dc: trig.saveDc ?? DEFAULT_TRIGGER_SAVE_DC,
        effectId: overlay.sourceId,
        effectTags: itemTags,
        sourceEntityId: holderId
      });
      runningState = saveRes.state;
      if (saveRes.success) {
        if (trig.onSavedConditionId) {
          appliedCondId = trig.onSavedConditionId;
          appliedDuration = trig.onSavedDurationRounds ?? DEFAULT_FALLBACK_CONDITION_DURATION;
        }
      } else if (trig.onFailedSaveConditionId) {
        appliedCondId = trig.onFailedSaveConditionId;
        appliedDuration = trig.onFailedSaveDurationRounds ?? DEFAULT_FALLBACK_CONDITION_DURATION;
      }
    } else if (trig.onFailedSaveConditionId) {
      appliedCondId = trig.onFailedSaveConditionId;
      appliedDuration = trig.onFailedSaveDurationRounds ?? DEFAULT_FALLBACK_CONDITION_DURATION;
    }

    if (appliedCondId !== undefined) {
      const contactDnd = getDnD35EntityData(runningState, contactingEntityId);
      const nextConds = applyConditionWithEscalation(
        contactDnd.conditions ?? [],
        appliedCondId as DnD35ConditionId,
        sysContent?.conditionEffects
      );
      runningState = setDnD35EntityData(runningState, contactingEntityId, {
        ...contactDnd,
        conditions: nextConds
      });
      runningState = applyStatusEffect(
        runningState,
        contactingEntityId,
        `item_trigger:${overlay.sourceId}:${appliedCondId}`,
        appliedDuration,
        holderId,
        undefined,
        {
          displayName: `${appliedCondId} (${itemDisplayName})`,
          sourcePath: overlay.sourcePath,
          casterLevel: overlay.powerLevel ?? 1,
          linkedConditionId: appliedCondId,
          polarity: 'debuff',
          replaceExisting: true
        }
      );
      riderText += ` [${appliedCondId}]`;
    }

    if (trig.revertsShapechanger) {
      const propOverlay = getComponent(runningState, contactingEntityId, ComponentType.PropertyOverlay) as
        PropertyOverlayComponent | undefined;
      if (propOverlay) {
        runningState = removeComponent(runningState, contactingEntityId, ComponentType.PropertyOverlay);
        riderText += ' [Form Reverted]';
      }
    }

    runningState = addMessage(
      runningState,
      `${itemDisplayName}'s ${overlay.sourceId.replace(/_/g, ' ')} discharges against ${contactingName}${rawRolled > 0 ? ` for ${rawRolled} ${dmgType} damage` : ''}${appliedCondId ? ` (${appliedCondId})` : ''}!`,
      MessageLogCategory.CombatHit
    );

    const nextCharges = trig.charges - 1;
    if (nextCharges <= 0) {
      indicesToRemove.add(i);
    } else {
      updatedOverlays[i] = {
        ...overlay,
        triggerDescriptor: {
          ...trig,
          charges: nextCharges
        }
      };
    }
  }

  if (triggeredCount > 0) {
    const survivingOverlays = updatedOverlays.filter((_, idx) => !indicesToRemove.has(idx));
    const latestItem = getComponent(runningState, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (latestItem) {
      if (survivingOverlays.length === 0) {
        const { itemOverlays: _cleared, ...restItem } = latestItem;
        runningState = addComponent(runningState, itemEntityId, restItem);
      } else {
        runningState = addComponent(runningState, itemEntityId, { ...latestItem, itemOverlays: survivingOverlays });
      }
    }
  }

  return {
    state: runningState,
    triggeredCount,
    bonusDamage,
    riderText
  };
}

export { evaluateSimpleDurationRounds };
