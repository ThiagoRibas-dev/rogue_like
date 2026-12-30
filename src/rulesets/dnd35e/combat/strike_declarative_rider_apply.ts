import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { removeAlternateFormPropertyOverlayLayers } from '../../../core/ecs/property_overlay.ts';
import { displaceEntityAlongVector } from '../../../systems/movement_displacement.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageInstance,
  type FighterComponent,
  type InteractionChain,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_IMMUNITY_KEY } from '../constants/protocol_keys.constants.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35WeaponStrikeRider } from '../types/system/effect_system.types.ts';
import { applyDnD35eAbilityLossToActor } from './ability_loss_helper.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { evaluateDeclarativeWeaponStrikeRiders } from './declarative_strike_riders.ts';
import { resolveCombatManeuver } from './maneuvers_conditions.ts';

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
  readonly forcedRiderSaveRoll: number | undefined;
  readonly newInstances: DamageInstance[];
  readonly casterLevelByRiderId?: Readonly<Record<string, number>> | undefined;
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
    }
  }

  for (const bundle of riderEval.appliedStatusBundles) {
    const recipientId = bundle.target === 'attacker' ? attackerId : defenderId;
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
      ...(bundle.excludeSourceActorFromTargetGrants ? { excludeSourceEntityId: attackerId } : {})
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
    const { temporaryDamageReductions: _prevTempDr, ...recDndBase } = recDnd;
    void _prevTempDr;
    const nextRecDnd = {
      ...recDndBase,
      ...(addedMods.length > 0 || existingModsFiltered.length !== (recDnd.statModifiers ?? []).length
        ? { statModifiers: [...existingModsFiltered, ...addedMods] }
        : {}),
      ...(nextTempDr.length > 0 ? { temporaryDamageReductions: nextTempDr } : {})
    };
    runningState = setDnD35EntityData(runningState, recipientId, nextRecDnd);
    runningState = applyStatusEffect(
      runningState,
      recipientId,
      bundle.statusId,
      bundle.durationRounds,
      attackerId,
      undefined,
      {
        displayName: bundle.displayName ?? bundle.statusId,
        sourcePath,
        polarity: bundle.polarity,
        replaceExisting: true,
        ...(bundle.grantedTags.length > 0 ? { grantedTags: bundle.grantedTags } : {})
      }
    );
    riderText += ` [${(bundle.displayName ?? bundle.statusId).toUpperCase()}]`;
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
      if (trip.throwDistanceFt > 0) {
        const atkPos = getComponent(runningState, attackerId, ComponentType.Position) as PositionComponent | undefined;
        const defPos = getComponent(runningState, defenderId, ComponentType.Position) as PositionComponent | undefined;
        if (atkPos && defPos) {
          const dx = Math.sign(defPos.x - atkPos.x);
          const dy = Math.sign(defPos.y - atkPos.y);
          if (dx !== 0 || dy !== 0) {
            const steps = Math.max(1, Math.floor(trip.throwDistanceFt / FEET_PER_GRID_SQUARE));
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
          }
        }
      }
    }
  }

  return { state: runningState, bonusDamage, riderText };
}
