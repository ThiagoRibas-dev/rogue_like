/**
 * @file Typed strategy handlers for D&D 3.5e natural-weapon `OnHitRiderDescriptor` payloads.
 * Eliminates scattered subtype/monster branching by dispatching strictly through declarative rider traits.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { updateSpatialIndex } from '../../../core/ecs/ecs_spatial.ts';
import { applyStructuralDamage } from '../../../systems/durability.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status/status_apply.ts';
import { syncActorAuraAnchoredStatuses } from '../../../systems/status/status_aura_anchor.ts';
import {
  ComponentType,
  type DamageComponent,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type StructuralComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isMaterialMetallic } from '../../../utils/material_registry.ts';
import type { DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_damage_processor.ts';
import { DND35E_IMMUNITY_KEY } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, getDnD35ItemDefinition, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId, DnD35DamageType, OnHitRiderDescriptor } from '../types/dnd35e.types.ts';
import { applyDnD35eAbilityLossToActor } from './ability_loss_helper.ts';
import { executeDnD35eGrappleAction } from './grapple_resolver.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';

/** Safe fallback duration (in rounds) when a condition rider omits both `durationDice` and `durationRounds`. */
const DEFAULT_RIDER_CONDITION_DURATION_ROUNDS = 1;
/** Mind Flayer / Extract default required tentacle hits when not specified on rider (`4`). */
const DEFAULT_EXTRACT_REQUIRED_HITS = 4;
/** Flat lethal damage applied by Extract on creatures immune to instant death or with huge HP pools. */
const EXTRACT_LETHAL_DAMAGE_FALLBACK = 999;

/** Shared context passed to every typed on-hit rider strategy handler. */
export interface OnHitRiderExecutionContext {
  readonly state: GameState;
  readonly attackerId?: EntityId | undefined;
  readonly defenderId: EntityId;
  readonly rider: OnHitRiderDescriptor;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly defenderSelfTags: ReadonlyArray<string>;
}

/** Strategy function signature for applying a single failed/no-save on-hit rider payload. */
export type OnHitRiderStrategyFn = (ctx: OnHitRiderExecutionContext) => GameState;

function grantAttackerTempHp(
  state: GameState,
  attackerId: EntityId | undefined,
  amount: number | undefined
): GameState {
  if (attackerId === undefined || amount === undefined || amount <= 0) return state;
  const attDnd = getDnD35EntityData(state, attackerId);
  const nextTempHp = Math.max(attDnd.tempHp ?? 0, amount);
  if (nextTempHp <= (attDnd.tempHp ?? 0)) return state;
  return setDnD35EntityData(state, attackerId, { ...attDnd, tempHp: nextTempHp });
}

function queueRiderDamage(
  state: GameState,
  attackerId: EntityId | undefined,
  defenderId: EntityId,
  amount: number,
  damageType: DnD35DamageType,
  extraTags: ReadonlyArray<string> = []
): GameState {
  if (amount <= 0) return state;
  const existing = getComponent(state, defenderId, ComponentType.Damage) as DamageComponent | undefined;
  const queued = addComponent(state, defenderId, {
    type: ComponentType.Damage,
    instances: [
      ...(existing?.instances ?? []),
      {
        amount,
        ...(attackerId !== undefined ? { sourceEntityId: attackerId } : {}),
        tags: [damageType, ...extraTags]
      }
    ]
  });
  return processDnD35eDamage(queued);
}

function applyConditionRider(ctx: OnHitRiderExecutionContext): GameState {
  const { rider, defenderId, attackerId } = ctx;
  let nextState = ctx.state;
  const curDefData = getDnD35EntityData(nextState, defenderId);
  const nextCondition: DnD35ConditionId =
    rider.appliedConditionId ?? (rider.type === 'paralysis' ? 'paralyzed' : 'sickened');
  const resolvedDurationRounds =
    rider.durationDice !== undefined
      ? Math.max(1, evaluateDiceExpression(rider.durationDice).total)
      : Math.max(1, rider.durationRounds ?? DEFAULT_RIDER_CONDITION_DURATION_ROUNDS);
  const attackerName =
    attackerId !== undefined ? resolveEntityDisplayName(nextState, attackerId, 'Creature') : 'Creature';

  nextState = setDnD35EntityData(nextState, defenderId, {
    ...curDefData,
    conditions: applyConditionWithEscalation(curDefData.conditions, nextCondition)
  });
  nextState = applyStatusEffect(
    nextState,
    defenderId,
    `on_hit_rider:${rider.riderId}:${nextCondition}`,
    resolvedDurationRounds,
    attackerId,
    undefined,
    {
      displayName: rider.initialEffectDescription,
      summary: `Source: ${attackerName} (${rider.initialEffectDescription})`,
      linkedConditionId: nextCondition,
      replaceExisting: true,
      polarity: 'debuff',
      isPermanent: false
    }
  );
  return grantAttackerTempHp(nextState, attackerId, rider.attackerTempHpGain);
}

function applyEnergyDrainRider(ctx: OnHitRiderExecutionContext): GameState {
  const { defenderId, attackerId, rider, defenderSelfTags } = ctx;
  let nextState = ctx.state;
  const curDefData = getDnD35EntityData(nextState, defenderId);
  const defImm = ctx.defenderEval.dndData.immunities ?? curDefData.immunities;
  if (
    hasActorImmunity(defImm, defenderSelfTags, DND35E_IMMUNITY_KEY.EnergyDrain) ||
    hasActorImmunity(defImm, defenderSelfTags, DND35E_IMMUNITY_KEY.Negative)
  ) {
    const defName = resolveEntityDisplayName(nextState, defenderId, 'Target');
    return addMessage(
      nextState,
      `${defName} is immune to energy drain (${rider.initialEffectDescription}).`,
      MessageLogCategory.CombatMiss
    );
  }
  const levels = rider.initialDamageDice ? Math.max(1, evaluateDiceExpression(rider.initialDamageDice).total) : 1;
  nextState = setDnD35EntityData(nextState, defenderId, {
    ...curDefData,
    negativeLevels: (curDefData.negativeLevels ?? 0) + levels
  });
  nextState = grantAttackerTempHp(nextState, attackerId, rider.attackerTempHpGain);
  return nextState;
}

function applyAbilityLossRider(ctx: OnHitRiderExecutionContext, kind: 'damage' | 'drain'): GameState {
  const { defenderId, attackerId, rider, defenderSelfTags } = ctx;
  const ability = rider.abilityDamageStat ?? 'str';
  const curDefData = getDnD35EntityData(ctx.state, defenderId);
  const defImm = ctx.defenderEval.dndData.immunities ?? curDefData.immunities;
  if (kind === 'drain' && hasActorImmunity(defImm, defenderSelfTags, DND35E_IMMUNITY_KEY.AbilityDrain)) {
    const defName = resolveEntityDisplayName(ctx.state, defenderId, 'Target');
    return addMessage(
      ctx.state,
      `${defName} is immune to ability drain (${rider.initialEffectDescription}).`,
      MessageLogCategory.CombatMiss
    );
  }
  if (curDefData.abilityScores[ability]?.base === null) {
    return ctx.state;
  }
  const rawAmt = rider.initialDamageDice ? Math.max(0, evaluateDiceExpression(rider.initialDamageDice).total) : 1;
  const amount = Math.max(0, rawAmt + (rider.flatPrimaryBonusDamage ?? 0));
  if (amount <= 0) return ctx.state;
  const lossRes = applyDnD35eAbilityLossToActor(
    ctx.state,
    defenderId,
    [{ ability, kind, amount }],
    attackerId !== undefined ? { killerId: attackerId } : undefined
  );
  let nextState = addMessage(
    lossRes.state,
    `[${rider.initialEffectDescription}] Target suffers ${amount} ${ability.toUpperCase()} ${kind}!`,
    MessageLogCategory.CombatHit
  );
  nextState = grantAttackerTempHp(nextState, attackerId, rider.attackerTempHpGain);
  return nextState;
}

function applyImprovedGrabRider(ctx: OnHitRiderExecutionContext): GameState {
  const { attackerId, defenderId, rider, attackerEval, defenderEval } = ctx;
  if (attackerId === undefined) return ctx.state;
  const attackerRank = SIZE_METRICS[attackerEval.dagResult.effectiveSize].rankIndex;
  const defenderRank = SIZE_METRICS[defenderEval.dagResult.effectiveSize].rankIndex;
  const maxDelta = rider.maxTargetSizeDelta ?? 0;
  if (defenderRank > attackerRank + maxDelta) {
    return ctx.state;
  }

  let nextState = ctx.state;
  const grappleRes = executeDnD35eGrappleAction({
    state: nextState,
    attackerId,
    defenderId,
    bypassesTouchAttack: true,
    ...(rider.singleLimbPenalty !== undefined ? { singleLimbImprovedGrab: rider.singleLimbPenalty } : {})
  });
  nextState = grappleRes.state;
  if (!grappleRes.success) return nextState;

  if (rider.constrictDamageDice) {
    const strMod = Math.max(0, attackerEval.dagResult.effectiveAbilityModifiers.str);
    const constrictDmg = Math.max(1, evaluateDiceExpression(rider.constrictDamageDice).total + strMod);
    const dmgType: DnD35DamageType = rider.constrictDamageType ?? 'bludgeoning';
    const defName = resolveEntityDisplayName(nextState, defenderId, 'Target');
    nextState = queueRiderDamage(nextState, attackerId, defenderId, constrictDmg, dmgType, ['constrict', 'grapple']);
    nextState = addMessage(
      nextState,
      `[Constrict] ${defName} takes ${constrictDmg} ${dmgType} constriction damage!`,
      MessageLogCategory.CombatHit
    );
  }

  if (rider.extractOnFullAttach) {
    const attDnd = getDnD35EntityData(nextState, attackerId);
    const prevTarget = attDnd.attachedTentacleTargetId;
    const nextCount = prevTarget === defenderId ? (attDnd.attachedTentacleCount ?? 0) + 1 : 1;
    const required = rider.extractRequiredHits ?? DEFAULT_EXTRACT_REQUIRED_HITS;
    nextState = setDnD35EntityData(nextState, attackerId, {
      ...attDnd,
      attachedTentacleTargetId: defenderId,
      attachedTentacleCount: nextCount
    });
    if (nextCount >= required) {
      const defDnd = getDnD35EntityData(nextState, defenderId);
      const isLivingBrainTarget =
        defDnd.creatureType !== 'undead' && defDnd.creatureType !== 'construct' && defDnd.creatureType !== 'ooze';
      if (isLivingBrainTarget) {
        const defName = resolveEntityDisplayName(nextState, defenderId, 'Target');
        const attName = resolveEntityDisplayName(nextState, attackerId, 'Creature');
        const defFighter = getComponent(nextState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
        const extractDmg = Math.max(EXTRACT_LETHAL_DAMAGE_FALLBACK, (defFighter?.hp ?? 0) + 20);
        nextState = queueRiderDamage(nextState, attackerId, defenderId, extractDmg, 'untyped', [
          'extract',
          'death_effect'
        ]);
        nextState = addMessage(
          nextState,
          `[Extract] ${attName} attaches all ${required} tentacles and extracts ${defName}'s brain!`,
          MessageLogCategory.CombatHit
        );
      }
    }
  }

  return nextState;
}

function isItemMetallic(
  state: Readonly<GameState>,
  itemComp: ItemComponent,
  structural: StructuralComponent | undefined
): boolean {
  const def = getDnD35ItemDefinition(state.campaign, itemComp.itemId);
  const overlayTags = (itemComp.itemOverlays ?? []).flatMap((o) => o.grantedTags ?? []);
  const combinedTags = [...(def?.tags ?? []), ...overlayTags];
  const effectiveMaterial = itemComp.specialMaterial ?? def?.specialMaterial ?? structural?.materialTag;
  return isMaterialMetallic(state, effectiveMaterial, combinedTags, def?.armorStats?.isMetal === true);
}

function isItemMagical(state: Readonly<GameState>, itemComp: ItemComponent): boolean {
  const def = getDnD35ItemDefinition(state.campaign, itemComp.itemId);
  if ((itemComp.enhancementBonus ?? 0) > 0) return true;
  const tags = [...(def?.tags ?? []), ...(itemComp.itemOverlays ?? []).flatMap((o) => o.grantedTags ?? [])];
  if (tags.some((t) => t === 'magic' || t === 'magical' || t.startsWith('magic:'))) return true;
  if ((itemComp.enhancements?.length ?? 0) > 0 || (def?.enhancements?.length ?? 0) > 0) return true;
  return false;
}

/** Target metallic item resolved for a `rust_equipment` on-hit rider. */
export interface RustTargetMetalItem {
  readonly slotId: string;
  readonly itemEntityId: EntityId;
  readonly itemName: string;
  readonly isMagical: boolean;
}

/**
 * Finds the first non-ruined equipped metallic item on `defenderId` vulnerable to `rust_equipment`,
 * along with whether it is magical (SRD: nonmagical ferrous metal auto-corrodes; magic items get a Ref save).
 *
 * @param state Readonly GameState.
 * @param defenderId Target actor entity ID.
 * @returns Resolved metallic equipment target, or `undefined` if none equipped.
 */
export function findEquippedRustTargetMetalItem(
  state: Readonly<GameState>,
  defenderId: EntityId
): RustTargetMetalItem | undefined {
  const equip = getComponent(state, defenderId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equip) return undefined;

  for (const slot of equip.slots) {
    if (slot.equippedItem === null) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const structural = getComponent(state, slot.equippedItem, ComponentType.Structural) as
      StructuralComponent | undefined;
    if (structural?.ruined === true) continue;
    if (!isItemMetallic(state, itemComp, structural)) continue;
    const itemName = getDnD35ItemDefinition(state.campaign, itemComp.itemId)?.name ?? 'metal item';
    return {
      slotId: slot.id,
      itemEntityId: slot.equippedItem,
      itemName,
      isMagical: isItemMagical(state, itemComp)
    };
  }
  return undefined;
}

function applyRustEquipmentRider(ctx: OnHitRiderExecutionContext): GameState {
  const { defenderId, rider } = ctx;
  let nextState = ctx.state;
  const target = findEquippedRustTargetMetalItem(nextState, defenderId);
  if (!target) return nextState;

  const { itemEntityId, itemName, slotId } = target;
  let structural = getComponent(nextState, itemEntityId, ComponentType.Structural) as StructuralComponent | undefined;
  if (!structural) {
    structural = {
      type: ComponentType.Structural,
      materialTag: 'steel',
      hardness: 10,
      hp: 10,
      maxHp: 10,
      breakDc: 20,
      objectSize: 'small'
    };
    nextState = addComponent(nextState, itemEntityId, structural);
  }
  nextState = applyStructuralDamage(nextState, itemEntityId, Math.max(1, structural.hp)).state;

  const equip = getComponent(nextState, defenderId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equip) {
    nextState = addComponent(nextState, defenderId, {
      ...equip,
      slots: equip.slots.map((s) => (s.id === slotId ? { ...s, equippedItem: null } : s))
    });
  }

  // Keep ruined scrap owned in defender's Inventory (or drop at defender's feet) so it never becomes an orphan entity.
  const inv = getComponent(nextState, defenderId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv) {
    if (!inv.items.includes(itemEntityId)) {
      nextState = addComponent(nextState, defenderId, { ...inv, items: [...inv.items, itemEntityId] });
    }
  } else {
    const defPos = getComponent(nextState, defenderId, ComponentType.Position) as PositionComponent | undefined;
    if (defPos) {
      nextState = addComponent(nextState, itemEntityId, {
        type: ComponentType.Position,
        x: defPos.x,
        y: defPos.y,
        ...(defPos.z !== undefined ? { z: defPos.z } : {})
      });
      nextState = updateSpatialIndex(nextState);
    }
  }

  const defName = resolveEntityDisplayName(nextState, defenderId, 'Target');
  return addMessage(
    nextState,
    `[${rider.initialEffectDescription}] ${defName}'s ${itemName} corrodes into ruined scrap!`,
    MessageLogCategory.CombatHit
  );
}

function applyEngulfRider(ctx: OnHitRiderExecutionContext): GameState {
  const { attackerId, defenderId, rider } = ctx;
  let nextState = ctx.state;
  if (attackerId !== undefined) {
    const attPos = getComponent(nextState, attackerId, ComponentType.Position) as PositionComponent | undefined;
    const defPos = getComponent(nextState, defenderId, ComponentType.Position) as PositionComponent | undefined;
    if (attPos && defPos) {
      nextState = addComponent(nextState, defenderId, {
        ...defPos,
        x: attPos.x,
        y: attPos.y,
        ...(attPos.z !== undefined ? { z: attPos.z } : {})
      });
      nextState = updateSpatialIndex(nextState);
      nextState = syncActorAuraAnchoredStatuses(nextState, defenderId);
    }
  }
  const curDefData = getDnD35EntityData(nextState, defenderId);
  const pinnedCond: DnD35ConditionId = 'pinned';
  const nextConditions = applyConditionWithEscalation(curDefData.conditions, pinnedCond);
  nextState = setDnD35EntityData(nextState, defenderId, {
    ...curDefData,
    conditions: rider.engulfConditionId
      ? applyConditionWithEscalation(nextConditions, rider.engulfConditionId)
      : nextConditions
  });
  const durRounds =
    rider.durationDice !== undefined
      ? Math.max(1, evaluateDiceExpression(rider.durationDice).total)
      : Math.max(1, rider.durationRounds ?? DEFAULT_RIDER_CONDITION_DURATION_ROUNDS);
  nextState = applyStatusEffect(nextState, defenderId, `engulf:${rider.riderId}`, durRounds, attackerId, undefined, {
    displayName: rider.initialEffectDescription,
    linkedConditionId: pinnedCond,
    replaceExisting: true,
    polarity: 'debuff',
    isPermanent: false
  });
  if (rider.engulfDamageDice) {
    const dmg = Math.max(1, evaluateDiceExpression(rider.engulfDamageDice).total);
    const dmgType: DnD35DamageType = rider.engulfDamageType ?? 'acid';
    nextState = queueRiderDamage(nextState, attackerId, defenderId, dmg, dmgType, ['engulf']);
    const defName = resolveEntityDisplayName(nextState, defenderId, 'Target');
    nextState = addMessage(
      nextState,
      `[Engulf] ${defName} is engulfed and takes ${dmg} ${dmgType} damage!`,
      MessageLogCategory.CombatHit
    );
  }
  return nextState;
}

/** Exhaustive typed strategy map for `OnHitRiderDescriptor['type']`. */
export const ON_HIT_RIDER_STRATEGIES: Readonly<Record<OnHitRiderDescriptor['type'], OnHitRiderStrategyFn>> = {
  poison: applyConditionRider,
  disease: applyConditionRider,
  curse: applyConditionRider,
  paralysis: applyConditionRider,
  ravage: applyConditionRider,
  condition: applyConditionRider,
  energy_drain: applyEnergyDrainRider,
  ability_damage: (ctx) => applyAbilityLossRider(ctx, 'damage'),
  ability_drain: (ctx) => applyAbilityLossRider(ctx, 'drain'),
  improved_grab: applyImprovedGrabRider,
  rust_equipment: applyRustEquipmentRider,
  engulf: applyEngulfRider
};

/** Pre-save eligibility and save-bypass result for a single on-hit rider. */
export interface OnHitRiderPreSaveResult {
  /** True when the rider has no valid target/precondition and should be skipped entirely. */
  readonly skip: boolean;
  /** True when the rider applies without allowing its configured saving throw. */
  readonly skipSave: boolean;
}

/** Pre-save hook signature for an on-hit rider strategy. */
export type OnHitRiderPreSaveCheckFn = (
  rider: OnHitRiderDescriptor,
  state: GameState,
  defenderId: EntityId
) => OnHitRiderPreSaveResult;

const DEFAULT_PRE_SAVE_RESULT: OnHitRiderPreSaveResult = { skip: false, skipSave: false };

/** Declarative pre-save precondition hooks keyed by `OnHitRiderDescriptor['type']`. */
export const ON_HIT_RIDER_PRE_SAVE_CHECKS: Partial<
  Readonly<Record<OnHitRiderDescriptor['type'], OnHitRiderPreSaveCheckFn>>
> = {
  rust_equipment: (_rider, state, defenderId) => {
    const rustTarget = findEquippedRustTargetMetalItem(state, defenderId);
    if (!rustTarget) {
      return { skip: true, skipSave: false };
    }
    // SRD 3.5e Rust Monster: nonmagical ferrous metal corrodes automatically; magical items get a Ref save.
    return { skip: false, skipSave: !rustTarget.isMagical };
  }
};

/**
 * Evaluates pre-save preconditions for an `OnHitRiderDescriptor` by dispatching through
 * `ON_HIT_RIDER_PRE_SAVE_CHECKS` (zero inline `rider.type ===` branching).
 */
export function evaluateOnHitRiderPreSave(
  rider: OnHitRiderDescriptor,
  state: GameState,
  defenderId: EntityId
): OnHitRiderPreSaveResult {
  const preSaveHook = ON_HIT_RIDER_PRE_SAVE_CHECKS[rider.type];
  return preSaveHook ? preSaveHook(rider, state, defenderId) : DEFAULT_PRE_SAVE_RESULT;
}
