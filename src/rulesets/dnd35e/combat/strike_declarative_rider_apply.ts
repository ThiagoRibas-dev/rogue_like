import { getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { ComponentType, type DamageInstance, type InteractionChain } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35WeaponStrikeRider } from '../types/system/effect_system.types.ts';
import { evaluateDeclarativeWeaponStrikeRiders } from './declarative_strike_riders.ts';

/**
 * Evaluates declarative weapon strike riders (`aligned_damage`, conditions, delayed saves, sustained burns),
 * increments `encounterHitCountsByTarget`, appends bonus aligned damage instances, and applies queued statuses.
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
  readonly bypassTags: ReadonlyArray<string>;
  readonly hitChain: InteractionChain;
  readonly attackerWeaponRiders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly isCriticalConfirmed: boolean;
  readonly forcedRiderSaveRoll: number | undefined;
  readonly newInstances: DamageInstance[];
}): { readonly state: GameState; readonly bonusDamage: number; readonly riderText: string } {
  const {
    attackerId,
    defenderId,
    attackerData,
    attackerEval,
    defenderEval,
    defenderSelfTags,
    strikeWeaponTags,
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
    attackerHd: attackerHdTotal,
    attackerAbilityMods: attackerEval.dagResult.effectiveAbilityModifiers,
    defenderSaveMods: defenderEval.dagResult.saves,
    attackerTags: attackerEval.selfTags,
    defenderTags: defenderSelfTags,
    weaponTags: strikeWeaponTags,
    priorHitsOnTarget,
    currentRound: runningState.globalTurn ?? 1,
    ...(forcedRiderSaveRoll !== undefined ? { forcedSaveRoll: forcedRiderSaveRoll } : {})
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
    newInstances.push({
      amount: riderEval.bonusAlignedDamage,
      sourceEntityId: attackerId,
      tags: ['melee', dmgTag, ...bypassTags],
      interaction: hitChain
    });
    bonusDamage += riderEval.bonusAlignedDamage;
    riderText += ` + ${riderEval.bonusAlignedDamage} ${dmgTag}`;
  }

  if (riderEval.appliedConditions.length > 0 || riderEval.appliedAbilityDamages.length > 0) {
    const curDefNow = getDnD35EntityData(runningState, defenderId);
    const nextDefConds = [...(curDefNow.conditions ?? [])];
    for (const cond of riderEval.appliedConditions) {
      const condId = cond.conditionId as DnD35ConditionId;
      if (!nextDefConds.includes(condId)) nextDefConds.push(condId);
      riderText += ` [${cond.conditionId.toUpperCase()}]`;
    }
    let nextAbilities = curDefNow.abilityScores;
    if (riderEval.appliedAbilityDamages.length > 0 && nextAbilities) {
      const mutableAbilities = { ...nextAbilities };
      for (const abDmg of riderEval.appliedAbilityDamages) {
        const curScore = mutableAbilities[abDmg.ability];
        if (curScore && curScore.base !== null) {
          mutableAbilities[abDmg.ability] = { ...curScore, damage: curScore.damage + abDmg.amount };
          riderText += ` [-${abDmg.amount} ${abDmg.ability.toUpperCase()}]`;
        }
      }
      nextAbilities = mutableAbilities;
    }
    runningState = setDnD35EntityData(runningState, defenderId, {
      ...curDefNow,
      conditions: nextDefConds,
      abilityScores: nextAbilities
    });
  }

  if (riderEval.clearAlternateFormStatuses) {
    const existingOverlay = getComponent(runningState, defenderId, ComponentType.PropertyOverlay);
    if (existingOverlay !== undefined) {
      runningState = removeComponent(runningState, defenderId, ComponentType.PropertyOverlay);
      riderText += ' [REVERTED FORM]';
    }
  }

  for (const qSave of riderEval.queuedDelayedSaves) {
    runningState = applyStatusEffect(runningState, defenderId, qSave.id, 10, attackerId, undefined, {
      displayName: `Delayed Save (${qSave.onFailConditionId})`,
      polarity: 'debuff',
      pendingSecondarySave: {
        triggerAtRoundOffset: Math.max(1, qSave.triggerAtRound - (runningState.globalTurn ?? 1)),
        saveType: qSave.saveType,
        dc: qSave.saveDc,
        conditionId: qSave.onFailConditionId
      }
    });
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

  return { state: runningState, bonusDamage, riderText };
}
