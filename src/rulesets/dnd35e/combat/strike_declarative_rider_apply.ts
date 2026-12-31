import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { removeAlternateFormPropertyOverlayLayers } from '../../../core/ecs/property_overlay.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  displaceEntityAlongVector,
  evaluateTileTraversal,
  getEntityMovementModes
} from '../../../systems/movement_displacement.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageInstance,
  type EquipmentComponent,
  type FighterComponent,
  type InteractionChain,
  type InventoryComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHandWieldSlot } from '../../../utils/equipment.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_IMMUNITY_KEY, DND35E_RULE_KEY, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35WeaponStrikeRider } from '../types/system/effect_system.types.ts';
import { applyDnD35eAbilityLossToActor } from './ability_loss_helper.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { evaluateDeclarativeWeaponStrikeRiders } from './declarative_strike_riders.ts';
import { evaluateLethalDamageInterception } from './lethal_interception.ts';
import { resolveCombatManeuver } from './maneuvers_conditions.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';
import { queueAndProcessStrikeDamage } from './strike_shared_phases.ts';

interface StatusBundleApplyContext {
  readonly attackerHd: number;
  readonly attackerAbilityMods: Readonly<Record<string, number>>;
  readonly defenderSaveMods: Readonly<Record<'fort' | 'ref' | 'will', number>>;
  readonly damageDealt: number;
  readonly isCriticalConfirmed: boolean;
  readonly critMultiplier: number;
  readonly targetImmuneToCrits: boolean;
  readonly forcedRiderSaveRoll?: number | undefined;
  readonly preAttackSkillRollTotal?: number | undefined;
}

function applyStatusBundleRider(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  bundle: Extract<DnD35WeaponStrikeRider, { readonly kind: 'apply_status_bundle' }>,
  ctx?: StatusBundleApplyContext
): { readonly state: GameState; readonly riderText: string } {
  let runningState = state;
  const recipientId = bundle.target === 'attacker' ? attackerId : defenderId;
  const anchorEntityId = bundle.target === 'attacker' ? defenderId : attackerId;
  const immunityStatusId = `immune_rider:${bundle.id}`;
  if (bundle.immuneIfCritImmune === true && ctx?.targetImmuneToCrits === true && bundle.target === 'defender') {
    return { state: runningState, riderText: '' };
  }
  if (bundle.oncePerEncounterPerTarget === true) {
    const recStatuses = getComponent(runningState, recipientId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const alreadyImmune =
      recStatuses?.activeEffects.some(
        (e) => e.effectId === immunityStatusId && (e.duration > 0 || e.isPermanent === true)
      ) ?? false;
    if (alreadyImmune) {
      return { state: runningState, riderText: '' };
    }
  }

  if (bundle.saveType !== undefined && ctx !== undefined) {
    let saveDc = bundle.dcBase;
    if (bundle.saveDcMode === 'damage_dealt') {
      saveDc = Math.max(1, ctx.damageDealt);
    } else if (bundle.saveDcMode === 'pre_attack_skill_roll' && ctx.preAttackSkillRollTotal !== undefined) {
      saveDc = ctx.preAttackSkillRollTotal;
    } else {
      const abMod = bundle.dcAbility !== undefined ? (ctx.attackerAbilityMods[bundle.dcAbility] ?? 0) : 0;
      const halfHd = bundle.dcHalfHd ? Math.floor(ctx.attackerHd / 2) : 0;
      saveDc = bundle.dcBase + abMod + halfHd;
    }
    const saveRes = resolveActorSavingThrow({
      state: runningState,
      entityId: recipientId,
      saveType: bundle.saveType,
      saveModifier: ctx.defenderSaveMods[bundle.saveType] ?? 0,
      dc: saveDc,
      saveEffect: 'negates',
      sourceEntityId: attackerId,
      ...(ctx.forcedRiderSaveRoll !== undefined ? { forcedNaturalRoll: ctx.forcedRiderSaveRoll } : {})
    });
    runningState = saveRes.state;
    if (saveRes.success) {
      return { state: runningState, riderText: '' };
    }
  }

  const excludeSourceId = bundle.target === 'attacker' ? defenderId : attackerId;
  const sourcePath = `rider:${bundle.id}/${bundle.statusId}`;
  const recDnd = getDnD35EntityData(runningState, recipientId);
  const addedMods: StatModifier[] = bundle.modifiers.map((m) => ({
    targetStat: m.target,
    value: m.value,
    ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
    bonusType: m.type,
    sourceId: `${bundle.statusId}:${m.id}`,
    sourcePath,
    origin: 'ex',
    ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
    ...(m.condition !== undefined ? { condition: m.condition } : {}),
    ...(bundle.excludeSourceActorFromTargetGrants ? { excludeSourceEntityId: excludeSourceId } : {})
  }));
  const existingModsFiltered = (recDnd.statModifiers ?? []).filter((m) => m.sourcePath !== sourcePath);
  const existingTempDrFiltered = (recDnd.temporaryDamageReductions ?? []).filter((d) => d.sourcePath !== sourcePath);
  const nextTempDr = bundle.damageReduction
    ? [
        ...existingTempDrFiltered,
        {
          sourcePath,
          amount: bundle.damageReduction.amount,
          bypassTags: bundle.damageReduction.bypassTags,
          ...(bundle.damageReduction.requireAllTags !== undefined
            ? { requireAllTags: bundle.damageReduction.requireAllTags }
            : {})
        }
      ]
    : existingTempDrFiltered;
  const nextConds =
    bundle.linkedConditionId !== undefined
      ? applyConditionWithEscalation(
          recDnd.conditions ?? [],
          bundle.linkedConditionId as DnD35ConditionId,
          getDnD35SystemContent(runningState.campaign)?.conditionEffects
        )
      : recDnd.conditions;
  const { temporaryDamageReductions: _prevTempDr, ...recDndBase } = recDnd;
  void _prevTempDr;
  const nextRecDnd = {
    ...recDndBase,
    conditions: nextConds,
    ...(addedMods.length > 0 || existingModsFiltered.length !== (recDnd.statModifiers ?? []).length
      ? { statModifiers: [...existingModsFiltered, ...addedMods] }
      : {}),
    ...(nextTempDr.length > 0 ? { temporaryDamageReductions: nextTempDr } : {})
  };
  runningState = setDnD35EntityData(runningState, recipientId, nextRecDnd);

  if (bundle.suppressTargetAoOImmediately === true && bundle.target === 'defender') {
    const defDndNow = getDnD35EntityData(runningState, defenderId);
    if (defDndNow.actionBudget) {
      runningState = setDnD35EntityData(runningState, defenderId, {
        ...defDndNow,
        actionBudget: { ...defDndNow.actionBudget, aooRemaining: 0, unlimitedAoO: false }
      });
    }
  }

  const effectiveGrantedTags = [...bundle.grantedTags];
  if (
    bundle.ruleOverrides.some(
      (ro) => ro.ruleKey === DND35E_RULE_KEY.ProvokesAooOnAttackOtherThanSource && ro.value === true
    ) &&
    !effectiveGrantedTags.includes(DND35E_RULE_KEY.ProvokesAooOnAttackOtherThanSource)
  ) {
    effectiveGrantedTags.push(DND35E_RULE_KEY.ProvokesAooOnAttackOtherThanSource);
  }
  const durationRounds =
    bundle.durationEqualsCritMultiplierOnCrit === true && ctx?.isCriticalConfirmed === true
      ? Math.max(1, ctx.critMultiplier)
      : bundle.durationRounds;

  runningState = applyStatusEffect(runningState, recipientId, bundle.statusId, durationRounds, attackerId, undefined, {
    displayName: bundle.displayName ?? bundle.statusId,
    sourcePath,
    polarity: bundle.polarity,
    replaceExisting: true,
    ...(effectiveGrantedTags.length > 0 ? { grantedTags: effectiveGrantedTags } : {}),
    ...(bundle.linkedConditionId !== undefined ? { linkedConditionId: bundle.linkedConditionId } : {}),
    ...(bundle.clearOnFullHp === true ? { clearOnFullHp: true } : {}),
    ...(bundle.sharedSquareWithAttacker === true ? { sharedSquareAnchorEntityId: anchorEntityId } : {}),
    ...(bundle.ongoingDamageDice !== undefined
      ? {
          ongoingBurn: {
            damageDice: bundle.ongoingDamageDice,
            damageType: bundle.ongoingDamageType ?? 'fire'
          }
        }
      : {})
  });
  if (bundle.fallIfFlyingSpeedZero === true && bundle.target === 'defender') {
    const postEval = evaluateDnD35eEntityDAG(runningState, recipientId);
    const flySpeed = postEval?.dndData.movementModes?.fly ?? 0;
    const isAirborne = postEval?.selfTags.includes('movement:flying') === true || flySpeed > 0;
    if (isAirborne && (postEval?.dagResult.derivedMovementSpeedsFt?.fly ?? postEval?.dagResult.speed ?? 0) <= 0) {
      const defNow = getDnD35EntityData(runningState, recipientId);
      if (!hasActorImmunity(defNow.immunities ?? [], postEval?.selfTags ?? [], DND35E_IMMUNITY_KEY.Prone)) {
        runningState = setDnD35EntityData(runningState, recipientId, {
          ...defNow,
          conditions: applyConditionWithEscalation(
            defNow.conditions ?? [],
            'prone',
            getDnD35SystemContent(runningState.campaign)?.conditionEffects
          )
        });
      }
      runningState = addMessage(runningState, 'Target plummets out of the air!', MessageLogCategory.CombatHit);
    }
  }
  if (bundle.oncePerEncounterPerTarget === true) {
    runningState = applyStatusEffect(runningState, recipientId, immunityStatusId, 100, attackerId, undefined, {
      displayName: `Rider Immunity (${bundle.id})`,
      polarity: 'debuff',
      isPermanent: false,
      replaceExisting: true
    });
  }
  return { state: runningState, riderText: ` [${(bundle.displayName ?? bundle.statusId).toUpperCase()}]` };
}

/**
 * Evaluates and applies declarative `apply_status_bundle` weapon strike riders flagged with
 * `triggerOnMiss: true` when a strike misses.
 */
export function applyMissOnlyDeclarativeWeaponRiders(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly strikeWeaponTags: ReadonlyArray<string>;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly attackerWeaponRiders: ReadonlyArray<DnD35WeaponStrikeRider>;
}): GameState {
  let runningState = params.state;
  const effTags = params.effectTags ?? params.strikeWeaponTags;
  for (const rider of params.attackerWeaponRiders) {
    if (rider.kind !== 'apply_status_bundle' || rider.triggerOnMiss !== true) continue;
    if (
      rider.weaponCondition &&
      !matchesEntityTagCondition(
        rider.weaponCondition,
        params.defenderSelfTags,
        params.strikeWeaponTags,
        params.attackerSelfTags
      )
    ) {
      continue;
    }
    if (
      rider.attackerCondition &&
      !matchesEntityTagCondition(rider.attackerCondition, params.defenderSelfTags, effTags, params.attackerSelfTags)
    ) {
      continue;
    }
    if (
      rider.targetCondition &&
      !matchesEntityTagCondition(rider.targetCondition, params.defenderSelfTags, effTags, params.attackerSelfTags)
    ) {
      continue;
    }
    const applied = applyStatusBundleRider(runningState, params.attackerId, params.defenderId, rider);
    runningState = applied.state;
  }
  return runningState;
}

/**
 * Evaluates declarative weapon strike riders (`aligned_damage`, `crit_bonus_dice`, `knockback_on_hit`,
 * conditions, delayed saves, sustained burns), increments `encounterHitCountsByTarget`, appends bonus
 * damage instances, and applies queued statuses / displacement.
 */
export function applyDeclarativeWeaponStrikeRidersOnHit(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly attackerData: DnD35EntityData;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly strikeWeaponTags: ReadonlyArray<string>;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly critMultiplier?: number | undefined;
  readonly bypassTags: ReadonlyArray<string>;
  readonly hitChain: InteractionChain;
  readonly attackerWeaponRiders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly isCriticalConfirmed: boolean;
  readonly targetImmuneToCrits?: boolean | undefined;
  readonly forcedRiderSaveRoll: number | undefined;
  readonly newInstances: DamageInstance[];
  readonly casterLevelByRiderId?: Readonly<Record<string, number>> | undefined;
  readonly preAttackSkillRollTotal?: number | undefined;
  readonly preAttackSkillSucceeded?: boolean | undefined;
}): { readonly state: GameState; readonly bonusDamage: number; readonly riderText: string } {
  const {
    attackerId,
    defenderId,
    attackerData,
    attackerEval,
    defenderEval,
    defenderSelfTags,
    strikeWeaponTags,
    effectTags,
    critMultiplier,
    bypassTags,
    hitChain,
    attackerWeaponRiders,
    isCriticalConfirmed,
    forcedRiderSaveRoll,
    newInstances
  } = params;

  let runningState = params.state;
  let bonusDamage = 0;
  let riderText = '';

  const attackerHdTotal = Math.max(
    1,
    attackerData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const priorHitsOnTarget = attackerData.encounterHitCountsByTarget?.[String(defenderId)] ?? 0;
  const riderEval = evaluateDeclarativeWeaponStrikeRiders({
    riders: attackerWeaponRiders,
    isCriticalConfirmed,
    ...(critMultiplier !== undefined ? { critMultiplier } : {}),
    attackerHd: attackerHdTotal,
    attackerAbilityMods: attackerEval.dagResult.effectiveAbilityModifiers,
    defenderSaveMods: defenderEval.dagResult.saves,
    attackerTags: attackerEval.selfTags,
    defenderTags: defenderSelfTags,
    weaponTags: strikeWeaponTags,
    ...(effectTags !== undefined ? { effectTags } : {}),
    attackerSize: attackerEval.dagResult.effectiveSize,
    defenderSize: defenderEval.dagResult.effectiveSize,
    priorHitsOnTarget,
    currentRound: runningState.globalTurn ?? 1,
    ...(forcedRiderSaveRoll !== undefined ? { forcedSaveRoll: forcedRiderSaveRoll } : {}),
    ...(params.casterLevelByRiderId !== undefined ? { casterLevelByRiderId: params.casterLevelByRiderId } : {})
  });

  const curAtkNow = getDnD35EntityData(runningState, attackerId);
  runningState = setDnD35EntityData(runningState, attackerId, {
    ...curAtkNow,
    encounterHitCountsByTarget: {
      ...(curAtkNow.encounterHitCountsByTarget ?? {}),
      [String(defenderId)]: priorHitsOnTarget + 1
    }
  });

  if (riderEval.bonusAlignedDamage > 0) {
    const dmgTag = riderEval.alignedDamageTypes[0] ?? 'untyped';
    const isEnergy = ['fire', 'cold', 'electricity', 'acid', 'sonic'].includes(dmgTag);
    newInstances.push({
      amount: riderEval.bonusAlignedDamage,
      sourceEntityId: attackerId,
      tags: ['melee', ...(isEnergy ? ['energy'] : []), dmgTag, ...bypassTags],
      interaction: hitChain
    });
    bonusDamage += riderEval.bonusAlignedDamage;
    riderText += ` + ${riderEval.bonusAlignedDamage} ${dmgTag}`;
  }

  if (riderEval.bonusCritDamage > 0) {
    const critDmgTag = riderEval.bonusCritDamageTypes[0] ?? 'crit_bonus';
    newInstances.push({
      amount: riderEval.bonusCritDamage,
      sourceEntityId: attackerId,
      tags: ['melee', 'physical', critDmgTag, 'crit_bonus', ...bypassTags],
      interaction: hitChain
    });
    bonusDamage += riderEval.bonusCritDamage;
    riderText += ` + ${riderEval.bonusCritDamage} crit`;
  }

  if (riderEval.appliedConditions.length > 0) {
    const curDefNow = getDnD35EntityData(runningState, defenderId);
    const nextDefConds = [...(curDefNow.conditions ?? [])];
    for (const cond of riderEval.appliedConditions) {
      const condId = cond.conditionId as DnD35ConditionId;
      if (!nextDefConds.includes(condId)) nextDefConds.push(condId);
      riderText += ` [${cond.conditionId.toUpperCase()}]`;
    }
    runningState = setDnD35EntityData(runningState, defenderId, {
      ...curDefNow,
      conditions: nextDefConds
    });
  }
  for (const abDmg of riderEval.appliedAbilityDamages) {
    const lossRes = applyDnD35eAbilityLossToActor(
      runningState,
      defenderId,
      [{ ability: abDmg.ability, kind: 'damage', amount: abDmg.amount }],
      { killerId: attackerId }
    );
    runningState = lossRes.state;
    const appliedAmount = lossRes.applied.reduce((sum, entry) => sum + entry.amount, 0);
    if (appliedAmount > 0) {
      riderText += ` [-${appliedAmount} ${abDmg.ability.toUpperCase()}]`;
    }
  }

  if (riderEval.clearAlternateFormStatuses) {
    const revertRes = removeAlternateFormPropertyOverlayLayers(runningState, defenderId);
    if (revertRes.removedAny) {
      runningState = revertRes.state;
      riderText += ' [REVERTED FORM]';
    }
  }

  if (
    riderEval.instantDeathTriggers.length > 0 &&
    getComponent(runningState, defenderId, ComponentType.Death) === undefined
  ) {
    const defFighter = getComponent(runningState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
    if (defFighter) {
      const deathFloor = defFighter.deathThresholdHp ?? -10;
      runningState = addComponent(runningState, defenderId, {
        ...defFighter,
        hp: Math.min(defFighter.hp, deathFloor),
        vitalityState: 'dead'
      });
    }
    runningState = addComponent(runningState, defenderId, {
      type: ComponentType.Death,
      killerId: attackerId,
      causeOfDeath: 'instant_death'
    });
    riderText += ' [INSTANT DEATH]';
  }

  for (const qSave of riderEval.queuedDelayedSaves) {
    const delayTurns = Math.max(1, qSave.triggerAtRound - (runningState.globalTurn ?? 1));
    runningState = applyStatusEffect(
      runningState,
      defenderId,
      qSave.id,
      Math.max(10, delayTurns + 1),
      attackerId,
      undefined,
      {
        displayName: `Delayed Save (${qSave.onFailConditionId})`,
        polarity: 'debuff',
        progressionState: {
          kind: 'delayed_condition_save',
          payloadId: qSave.id,
          stage: 'secondary_pending',
          stageIndex: 1,
          turnsUntilNextCheck: delayTurns,
          consecutiveSuccesses: 0,
          totalSuccesses: 0,
          maxStages: 1,
          overrideDc: qSave.saveDc,
          interruptsTimeSkip: true,
          delayedCondition: {
            saveType: qSave.saveType,
            conditionId: qSave.onFailConditionId
          }
        }
      }
    );
  }

  for (const qBurn of riderEval.queuedSustainedDamage) {
    runningState = applyStatusEffect(runningState, defenderId, qBurn.id, qBurn.remainingRounds, attackerId, undefined, {
      displayName: `Ongoing ${qBurn.damageType}`,
      polarity: 'debuff',
      ongoingBurn: {
        damageDice: String(qBurn.damagePerRound),
        damageType: qBurn.damageType
      }
    });
  }

  if (riderEval.knockbacks.length > 0 && getComponent(runningState, defenderId, ComponentType.Death) === undefined) {
    for (const kb of riderEval.knockbacks) {
      const atkPos = getComponent(runningState, attackerId, ComponentType.Position) as PositionComponent | undefined;
      const defPos = getComponent(runningState, defenderId, ComponentType.Position) as PositionComponent | undefined;
      if (!atkPos || !defPos) break;
      const dx = Math.sign(defPos.x - atkPos.x);
      const dy = Math.sign(defPos.y - atkPos.y);
      if (dx === 0 && dy === 0) break;
      const steps = Math.max(1, Math.floor(kb.pushDistanceFt / FEET_PER_GRID_SQUARE));
      const pushRes = displaceEntityAlongVector({
        state: runningState,
        entityId: defenderId,
        maxSteps: steps,
        dx,
        dy,
        context: {
          mode: 'forced_push',
          isForced: true,
          provokesAoO: kb.provokesAoO,
          sourceEntityId: attackerId
        }
      });
      runningState = pushRes.state;
      if (pushRes.stepsMoved > 0) {
        riderText += ` [KNOCKBACK ${pushRes.stepsMoved * FEET_PER_GRID_SQUARE}ft]`;
      }
      if (kb.applyProneOnFail === true) {
        const defNow = getDnD35EntityData(runningState, defenderId);
        if (!hasActorImmunity(defNow.immunities ?? [], defenderSelfTags, DND35E_IMMUNITY_KEY.Prone)) {
          runningState = setDnD35EntityData(runningState, defenderId, {
            ...defNow,
            conditions: applyConditionWithEscalation(
              defNow.conditions ?? [],
              'prone',
              getDnD35SystemContent(runningState.campaign)?.conditionEffects
            )
          });
          riderText += ' [PRONE]';
        }
      }
    }
  }

  const damageDealtSoFar = newInstances.reduce((sum, inst) => sum + inst.amount, 0);
  const bundleCtx: StatusBundleApplyContext = {
    attackerHd: attackerHdTotal,
    attackerAbilityMods: attackerEval.dagResult.effectiveAbilityModifiers,
    defenderSaveMods: defenderEval.dagResult.saves,
    damageDealt: damageDealtSoFar,
    isCriticalConfirmed,
    critMultiplier: critMultiplier ?? 2,
    targetImmuneToCrits: params.targetImmuneToCrits === true,
    ...(forcedRiderSaveRoll !== undefined ? { forcedRiderSaveRoll } : {}),
    ...(params.preAttackSkillRollTotal !== undefined ? { preAttackSkillRollTotal: params.preAttackSkillRollTotal } : {})
  };
  for (const bundle of riderEval.appliedStatusBundles) {
    if (bundle.triggerOnMiss === true) continue;
    const applied = applyStatusBundleRider(runningState, attackerId, defenderId, bundle, bundleCtx);
    runningState = applied.state;
    riderText += applied.riderText;
  }

  for (const rider of attackerWeaponRiders) {
    if (rider.kind === 'ability_damage') {
      if (getComponent(runningState, defenderId, ComponentType.Death) !== undefined) break;
      if (
        rider.weaponCondition &&
        !matchesEntityTagCondition(rider.weaponCondition, defenderSelfTags, strikeWeaponTags, attackerEval.selfTags)
      ) {
        continue;
      }
      if (
        rider.targetCondition &&
        !matchesEntityTagCondition(
          rider.targetCondition,
          defenderSelfTags,
          effectTags ?? strikeWeaponTags,
          attackerEval.selfTags
        )
      ) {
        continue;
      }
      let saveSucceeded = false;
      if (rider.saveType !== 'none') {
        const abMod =
          rider.dcAbility !== undefined ? (attackerEval.dagResult.effectiveAbilityModifiers[rider.dcAbility] ?? 0) : 0;
        const halfHd = rider.dcHalfHd ? Math.floor(attackerHdTotal / 2) : 0;
        const saveRes = resolveActorSavingThrow({
          state: runningState,
          entityId: defenderId,
          saveType: rider.saveType,
          saveModifier: defenderEval.dagResult.saves[rider.saveType] ?? 0,
          dc: rider.dcBase + abMod + halfHd,
          saveEffect: rider.saveEffect === 'half' ? 'half' : 'negates',
          sourceEntityId: attackerId,
          ...(forcedRiderSaveRoll !== undefined ? { forcedNaturalRoll: forcedRiderSaveRoll } : {})
        });
        runningState = saveRes.state;
        saveSucceeded = saveRes.success;
        if (saveSucceeded && rider.saveEffect === 'negates') continue;
      }
      const rawAmt = Math.max(0, evaluateDiceExpression(rider.damageDice).total);
      const finalAmt = saveSucceeded && rider.saveEffect === 'half' ? Math.floor(rawAmt / 2) : rawAmt;
      if (finalAmt > 0) {
        const lossRes = applyDnD35eAbilityLossToActor(
          runningState,
          defenderId,
          [{ ability: rider.ability, kind: 'damage', amount: finalAmt }],
          { killerId: attackerId }
        );
        runningState = lossRes.state;
        const appliedAmount = lossRes.applied.reduce((sum, entry) => sum + entry.amount, 0);
        if (appliedAmount > 0) {
          riderText += ` [-${appliedAmount} ${rider.ability.toUpperCase()}]`;
          if (rider.speedPenaltyFt !== undefined && rider.speedPenaltyFt > 0) {
            const spStatusId = rider.speedPenaltyStatusId ?? `rider_speed_penalty:${rider.id}`;
            const spPath = `rider:${rider.id}/${spStatusId}`;
            const defNow = getDnD35EntityData(runningState, defenderId);
            const filteredMods = (defNow.statModifiers ?? []).filter((m) => m.sourcePath !== spPath);
            runningState = setDnD35EntityData(runningState, defenderId, {
              ...defNow,
              statModifiers: [
                ...filteredMods,
                {
                  targetStat: DND35E_STAT_TARGET.SpeedAll,
                  value: -rider.speedPenaltyFt,
                  bonusType: 'untyped',
                  sourceId: spStatusId,
                  sourcePath: spPath,
                  origin: 'ex'
                }
              ]
            });
            runningState = applyStatusEffect(
              runningState,
              defenderId,
              spStatusId,
              rider.speedPenaltyDurationRounds,
              attackerId,
              undefined,
              {
                displayName: `Hamstrung (-${rider.speedPenaltyFt} ft speed)`,
                sourcePath: spPath,
                polarity: 'debuff',
                replaceExisting: true,
                clearOnFullHp: true
              }
            );
            riderText += ` [-${rider.speedPenaltyFt}ft SPD]`;
          }
        }
      }
      continue;
    }

    if (rider.kind === 'save_or_die_or_bonus_damage') {
      if (getComponent(runningState, defenderId, ComponentType.Death) !== undefined) break;
      if (rider.immuneIfCritImmune && params.targetImmuneToCrits === true) continue;
      if (rider.requirePreAttackSkillSuccess && params.preAttackSkillSucceeded !== true) continue;
      if (
        rider.weaponCondition &&
        !matchesEntityTagCondition(rider.weaponCondition, defenderSelfTags, strikeWeaponTags, attackerEval.selfTags)
      ) {
        continue;
      }
      const abMod =
        rider.dcAbility !== undefined ? (attackerEval.dagResult.effectiveAbilityModifiers[rider.dcAbility] ?? 0) : 0;
      const halfHd = rider.dcHalfHd ? Math.floor(attackerHdTotal / 2) : 0;
      const saveRes = resolveActorSavingThrow({
        state: runningState,
        entityId: defenderId,
        saveType: rider.saveType,
        saveModifier: defenderEval.dagResult.saves[rider.saveType] ?? 0,
        dc: rider.dcBase + abMod + halfHd,
        saveEffect: 'negates',
        sourceEntityId: attackerId,
        ...(forcedRiderSaveRoll !== undefined ? { forcedNaturalRoll: forcedRiderSaveRoll } : {})
      });
      runningState = saveRes.state;
      if (!saveRes.success) {
        const defDnd = getDnD35EntityData(runningState, defenderId);
        const deathImmune =
          defenderSelfTags.includes('type:undead') ||
          defenderSelfTags.includes('type:construct') ||
          hasActorImmunity(defDnd.immunities ?? [], defenderSelfTags, DND35E_IMMUNITY_KEY.DeathEffects);
        if (!deathImmune) {
          const defFighter = getComponent(runningState, defenderId, ComponentType.Fighter) as
            FighterComponent | undefined;
          const deathFloor = defFighter?.deathThresholdHp ?? -10;
          const intercept = evaluateLethalDamageInterception({
            state: runningState,
            entityId: defenderId,
            newHp: deathFloor,
            ...(defFighter !== undefined ? { previousHp: defFighter.hp } : {}),
            incomingDamage: defFighter ? Math.max(10, defFighter.hp - deathFloor) : 10,
            killerId: attackerId,
            interaction: hitChain,
            defenderDag: defenderEval
          });
          runningState = intercept.state;
          if (!intercept.deathPrevented) {
            const postFighter = getComponent(runningState, defenderId, ComponentType.Fighter) as
              FighterComponent | undefined;
            if (postFighter) {
              runningState = addComponent(runningState, defenderId, {
                ...postFighter,
                hp: Math.min(postFighter.hp, deathFloor),
                vitalityState: 'dead'
              });
            }
            runningState = addComponent(runningState, defenderId, {
              type: ComponentType.Death,
              killerId: attackerId,
              causeOfDeath: 'instant_death'
            });
            riderText += ' [INSTANT DEATH]';
          } else {
            riderText += ' [DEATH INTERCEPTED]';
          }
          continue;
        }
      }
      const extraDmg = Math.max(0, evaluateDiceExpression(rider.saveSuccessExtraDamageDice).total);
      if (extraDmg > 0) {
        const dmgTag = rider.damageType ?? 'untyped';
        newInstances.push({
          amount: extraDmg,
          sourceEntityId: attackerId,
          tags: ['melee', dmgTag, ...bypassTags],
          interaction: hitChain
        });
        bonusDamage += extraDmg;
        riderText += ` + ${extraDmg} ${dmgTag}`;
      }
      continue;
    }
  }

  const damageDealt = newInstances.reduce((sum, inst) => sum + inst.amount, 0);
  for (const rider of attackerWeaponRiders) {
    if (rider.kind !== 'opposed_disarm') continue;
    if (getComponent(runningState, defenderId, ComponentType.Death) !== undefined) break;
    if (rider.requireDamageDealt && damageDealt <= 0) continue;
    if (
      rider.weaponCondition &&
      !matchesEntityTagCondition(rider.weaponCondition, defenderSelfTags, strikeWeaponTags, attackerEval.selfTags)
    ) {
      continue;
    }
    const atkAbilityMods = attackerEval.dagResult.effectiveAbilityModifiers;
    const defAbilityMods = defenderEval.dagResult.effectiveAbilityModifiers;
    const disarmRes = resolveCombatManeuver({
      maneuver: 'disarm',
      attackerSize: attackerEval.dagResult.effectiveSize,
      defenderSize: defenderEval.dagResult.effectiveSize,
      attackerBab: attackerEval.dagResult.effectiveBab ?? 0,
      defenderBab: defenderEval.dagResult.effectiveBab ?? 0,
      attackerStrMod: atkAbilityMods.str,
      defenderStrOrDexMod: Math.max(defAbilityMods.str, defAbilityMods.dex),
      attackerTouchAttackBonus: attackerEval.dagResult.attackBonus,
      defenderTouchAC: defenderEval.dagResult.acBreakdown.touchAC,
      hasImprovedManeuverFeat: !rider.provokesAoO,
      overrides: {
        bypassesTouchAttack: true,
        provokesAoO: rider.provokesAoO,
        opposedBonus: rider.checkBonus,
        ...(rider.noCounterDisarm ? { canBeCounterTripped: false } : {})
      },
      attackerStatModifiers: attackerEval.statModifiers,
      defenderStatModifiers: defenderEval.statModifiers,
      attackerSelfTags: attackerEval.selfTags,
      defenderSelfTags,
      attackerRuleOverrides: attackerEval.ruleOverrides,
      ...(forcedRiderSaveRoll !== undefined ? { forcedOpposedRolls: { rollA: forcedRiderSaveRoll, rollB: 1 } } : {})
    });
    if (!disarmRes.opposedSuccess) continue;
    const defEq = getComponent(runningState, defenderId, ComponentType.Equipment) as EquipmentComponent | undefined;
    if (!defEq) continue;
    const mainHandIdx = defEq.slots.findIndex((s) => isHandWieldSlot(s) && s.equippedItem !== null);
    if (mainHandIdx < 0) continue;
    const disarmedItemId = defEq.slots[mainHandIdx]!.equippedItem;
    if (disarmedItemId === null) continue;
    const nextSlots = defEq.slots.map((s, idx) => (idx === mainHandIdx ? { ...s, equippedItem: null } : s));
    runningState = addComponent(runningState, defenderId, { ...defEq, slots: nextSlots });
    const defInv = getComponent(runningState, defenderId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (defInv) {
      if (!defInv.items.includes(disarmedItemId)) {
        runningState = addComponent(runningState, defenderId, {
          ...defInv,
          items: [...defInv.items, disarmedItemId]
        });
      }
    } else {
      runningState = addComponent(runningState, defenderId, {
        type: ComponentType.Inventory,
        items: [disarmedItemId],
        baseCapacity: 20
      });
    }
    runningState = addMessage(runningState, 'Defender is disarmed!', MessageLogCategory.CombatHit);
    riderText += ' [DISARMED]';
  }

  for (const trip of riderEval.tripThrows) {
    if (getComponent(runningState, defenderId, ComponentType.Death) !== undefined) break;
    const defDndNow = getDnD35EntityData(runningState, defenderId);
    const atkAbilityMods = attackerEval.dagResult.effectiveAbilityModifiers;
    const defAbilityMods = defenderEval.dagResult.effectiveAbilityModifiers;
    const atkStrOrDex = trip.allowDexForCheck ? Math.max(atkAbilityMods.str, atkAbilityMods.dex) : atkAbilityMods.str;
    const defStrOrDex = Math.max(defAbilityMods.str, defAbilityMods.dex);
    const tripRes = resolveCombatManeuver({
      maneuver: 'trip',
      attackerSize: attackerEval.dagResult.effectiveSize,
      defenderSize: defenderEval.dagResult.effectiveSize,
      attackerBab: attackerEval.dagResult.effectiveBab ?? 0,
      defenderBab: defenderEval.dagResult.effectiveBab ?? 0,
      attackerStrMod: atkStrOrDex,
      defenderStrOrDexMod: defStrOrDex,
      attackerTouchAttackBonus: attackerEval.dagResult.attackBonus,
      defenderTouchAC: defenderEval.dagResult.acBreakdown.touchAC,
      hasImprovedManeuverFeat: !trip.provokesAoO,
      overrides: {
        bypassesTouchAttack: true,
        provokesAoO: trip.provokesAoO,
        opposedBonus: trip.checkBonus,
        canBeCounterTripped: false
      },
      attackerStatModifiers: attackerEval.statModifiers,
      defenderStatModifiers: defenderEval.statModifiers,
      attackerSelfTags: attackerEval.selfTags,
      defenderSelfTags,
      attackerRuleOverrides: attackerEval.ruleOverrides,
      ...(forcedRiderSaveRoll !== undefined ? { forcedOpposedRolls: { rollA: forcedRiderSaveRoll, rollB: 1 } } : {})
    });
    if (tripRes.opposedSuccess) {
      const margin = Math.max(0, tripRes.attackerTotal - tripRes.defenderTotal);
      const marginSteps = Math.floor(margin / 5);

      let throwDmg = 0;
      if (trip.throwDamageDice !== undefined) {
        throwDmg += Math.max(0, evaluateDiceExpression(trip.throwDamageDice).total);
      }
      if (trip.extraDamageDicePerMarginStep !== undefined && marginSteps > 0) {
        for (let ms = 0; ms < marginSteps; ms++) {
          throwDmg += Math.max(0, evaluateDiceExpression(trip.extraDamageDicePerMarginStep).total);
        }
      }
      if (throwDmg > 0) {
        newInstances.push({
          amount: throwDmg,
          sourceEntityId: attackerId,
          tags: ['melee', 'physical', 'bludgeoning', ...bypassTags],
          interaction: hitChain
        });
        bonusDamage += throwDmg;
        riderText += ` + ${throwDmg} throw`;
      }

      if (
        trip.applyProne &&
        !hasActorImmunity(defDndNow.immunities ?? [], defenderSelfTags, DND35E_IMMUNITY_KEY.Prone)
      ) {
        const nextConds = applyConditionWithEscalation(
          defDndNow.conditions ?? [],
          'prone',
          getDnD35SystemContent(runningState.campaign)?.conditionEffects
        );
        runningState = setDnD35EntityData(runningState, defenderId, {
          ...defDndNow,
          conditions: nextConds
        });
        riderText += ' [PRONE]';
      }

      const effectiveThrowDistanceFt = trip.throwDistanceFt + (trip.extraDistanceFtPerMarginStep ?? 0) * marginSteps;
      if (effectiveThrowDistanceFt > 0) {
        const atkPos = getComponent(runningState, attackerId, ComponentType.Position) as PositionComponent | undefined;
        const defPos = getComponent(runningState, defenderId, ComponentType.Position) as PositionComponent | undefined;
        if (atkPos && defPos) {
          const dx = Math.sign(defPos.x - atkPos.x);
          const dy = Math.sign(defPos.y - atkPos.y);
          if (dx !== 0 || dy !== 0) {
            const steps = Math.max(1, Math.floor(effectiveThrowDistanceFt / FEET_PER_GRID_SQUARE));
            const needsCustomRay =
              trip.ignoreOccupiedSquaresOnThrow ||
              trip.lineCollisionDamageDice !== undefined ||
              trip.secondaryTargetCollision !== undefined;

            if (!needsCustomRay) {
              const throwRes = displaceEntityAlongVector({
                state: runningState,
                entityId: defenderId,
                maxSteps: steps,
                dx,
                dy,
                context: {
                  mode: 'forced_push',
                  isForced: true,
                  provokesAoO: false,
                  sourceEntityId: attackerId
                }
              });
              runningState = throwRes.state;
              if (throwRes.stepsMoved > 0) {
                riderText += ` [THROWN ${throwRes.stepsMoved * FEET_PER_GRID_SQUARE}ft]`;
              }
            } else {
              const findLivingOccupantAt = (tx: number, ty: number, tz: number): EntityId | undefined => {
                for (const eid of runningState.entities) {
                  if (eid === defenderId || eid === attackerId) continue;
                  if (getComponent(runningState, eid, ComponentType.Death) !== undefined) continue;
                  const f = getComponent(runningState, eid, ComponentType.Fighter) as FighterComponent | undefined;
                  if (!f || f.hp <= 0) continue;
                  const p = getComponent(runningState, eid, ComponentType.Position) as PositionComponent | undefined;
                  if (!p || (p.z ?? 0) !== tz) continue;
                  if (p.x === tx && p.y === ty) return eid;
                }
                return undefined;
              };
              const defZ = defPos.z ?? 0;
              const defModes = getEntityMovementModes(runningState, defenderId);
              const hitAlongLine = new Set<EntityId>();
              let lastOpenX = defPos.x;
              let lastOpenY = defPos.y;
              let farthestPassableX = defPos.x;
              let farthestPassableY = defPos.y;
              let stepsWalked = 0;
              let secondaryCollisionId: EntityId | undefined;

              for (let s = 1; s <= steps; s++) {
                const tx = defPos.x + dx * s;
                const ty = defPos.y + dy * s;
                if (!isInMapBounds(runningState.map, tx, ty)) break;
                const tileDef = getTileDefAt(runningState, tx, ty, defZ);
                const trav = evaluateTileTraversal(tileDef, defModes, runningState, tx, ty);
                if (trav.passability === 'solid_obstacle') break;

                const occupantId = findLivingOccupantAt(tx, ty, defZ);
                if (occupantId !== undefined) {
                  if (trip.lineCollisionDamageDice !== undefined && !hitAlongLine.has(occupantId)) {
                    hitAlongLine.add(occupantId);
                    const lineDmg = Math.max(0, evaluateDiceExpression(trip.lineCollisionDamageDice).total);
                    if (lineDmg > 0) {
                      runningState = queueAndProcessStrikeDamage({
                        state: runningState,
                        attackerId,
                        defenderId: occupantId,
                        entries: [{ baseAmount: lineDmg, tags: ['melee', 'physical', 'bludgeoning', 'collision'] }],
                        processImmediately: false
                      }).state;
                    }
                  }
                  if (!trip.ignoreOccupiedSquaresOnThrow) {
                    if (trip.secondaryTargetCollision !== undefined) {
                      secondaryCollisionId = occupantId;
                    }
                    break;
                  }
                  farthestPassableX = tx;
                  farthestPassableY = ty;
                  stepsWalked = s;
                  if (s === steps && trip.secondaryTargetCollision !== undefined) {
                    secondaryCollisionId = occupantId;
                  }
                  continue;
                }

                lastOpenX = tx;
                lastOpenY = ty;
                farthestPassableX = tx;
                farthestPassableY = ty;
                stepsWalked = s;
              }

              let landX = lastOpenX;
              let landY = lastOpenY;
              if (
                trip.ignoreOccupiedSquaresOnThrow &&
                (farthestPassableX !== lastOpenX || farthestPassableY !== lastOpenY)
              ) {
                const occAtEnd = findLivingOccupantAt(farthestPassableX, farthestPassableY, defZ);
                if (occAtEnd === undefined) {
                  landX = farthestPassableX;
                  landY = farthestPassableY;
                }
              }

              if (secondaryCollisionId !== undefined && trip.secondaryTargetCollision !== undefined) {
                const sec = trip.secondaryTargetCollision;
                const secEval = evaluateDnD35eEntityDAG(runningState, secondaryCollisionId);
                const secDc = 10 + Math.floor(attackerHdTotal / 2) + (atkAbilityMods[sec.saveDcAbility] ?? 0);
                const secSave = resolveActorSavingThrow({
                  state: runningState,
                  entityId: secondaryCollisionId,
                  saveType: sec.saveType,
                  saveModifier: secEval?.dagResult.saves[sec.saveType] ?? 0,
                  dc: secDc,
                  saveEffect: 'half',
                  sourceEntityId: attackerId,
                  ...(forcedRiderSaveRoll !== undefined ? { forcedNaturalRoll: forcedRiderSaveRoll } : {})
                });
                runningState = secSave.state;
                const rawSecDmg = Math.max(0, evaluateDiceExpression(sec.damageDice).total);
                const secDmg = secSave.success ? Math.floor(rawSecDmg / 2) : rawSecDmg;
                if (secDmg > 0) {
                  runningState = queueAndProcessStrikeDamage({
                    state: runningState,
                    attackerId,
                    defenderId: secondaryCollisionId,
                    entries: [{ baseAmount: secDmg, tags: ['melee', 'physical', 'bludgeoning', 'collision'] }],
                    processImmediately: false
                  }).state;
                }
                if (!secSave.success && sec.applyProneOnFail) {
                  const secDnd = getDnD35EntityData(runningState, secondaryCollisionId);
                  if (!hasActorImmunity(secDnd.immunities ?? [], secEval?.selfTags ?? [], DND35E_IMMUNITY_KEY.Prone)) {
                    const nextSecConds = applyConditionWithEscalation(
                      secDnd.conditions ?? [],
                      'prone',
                      getDnD35SystemContent(runningState.campaign)?.conditionEffects
                    );
                    runningState = setDnD35EntityData(runningState, secondaryCollisionId, {
                      ...secDnd,
                      conditions: nextSecConds
                    });
                  }
                }
                riderText += ` [COLLISION ${secDmg}]`;
              }

              if (landX !== defPos.x || landY !== defPos.y) {
                runningState = addComponent(runningState, defenderId, {
                  ...defPos,
                  x: landX,
                  y: landY
                });
                riderText += ` [THROWN ${stepsWalked * FEET_PER_GRID_SQUARE}ft]`;
              }
            }
          }
        }
      }
    }
  }

  return { state: runningState, bonusDamage, riderText };
}
