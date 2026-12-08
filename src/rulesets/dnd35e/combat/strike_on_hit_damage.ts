import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type DamageInstance,
  type InteractionChain
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_FEATURE_TAG, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35WeaponStrikeRider } from '../types/system/effect_system.types.ts';
import type { AttackResolutionResult } from './attack_roll.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import {
  resolvePrecisionDamageOnHit,
  resolveSmiteAndChargeContext,
  resolveSneakAttackDiceCount
} from './combat_acf_riders.ts';
import { summarizeConditionEffects } from './maneuvers_conditions.ts';
import { applyDeclarativeWeaponStrikeRidersOnHit } from './strike_declarative_rider_apply.ts';
import { buildQueuedWeaponRiderFrame, type StrikeManeuverOverlay } from './strike_on_hit_effects.ts';

type SmiteAndChargeContext = ReturnType<typeof resolveSmiteAndChargeContext>;

/**
 * Collects feat-based `DnD35WeaponStrikeRider` definitions and resolves cumulative DR bypass tags
 * for an individual strike.
 */
export function collectAttackerWeaponStrikeRidersAndBypassTags(params: {
  readonly attackerData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly extraBypassTags: ReadonlyArray<string> | undefined;
  readonly sysContent: DnD35SystemContent | null;
}): {
  readonly attackerWeaponRiders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly strikeWeaponTags: ReadonlyArray<string>;
  readonly bypassTags: ReadonlyArray<string>;
} {
  const { attackerData, attackerSelfTags, defenderSelfTags, strike, extraBypassTags, sysContent } = params;
  const attackerWeaponRiders: DnD35WeaponStrikeRider[] = [];
  if (sysContent?.feats) {
    for (const rawFeatId of attackerData.feats ?? []) {
      const baseFeatId = rawFeatId.split(':')[0] ?? rawFeatId;
      const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
      if (featDef?.weaponStrikeRiders) {
        attackerWeaponRiders.push(...featDef.weaponStrikeRiders);
      }
    }
  }
  const strikeWeaponTags = [
    strike.weaponId ?? '',
    strike.baseWeaponId ?? '',
    strike.isNaturalOrUnarmed ? 'natural' : 'manufactured'
  ].filter(Boolean);
  const riderBypassTags: string[] = [];
  for (const r of attackerWeaponRiders) {
    if (
      r.kind === 'dr_penetration' &&
      (!r.weaponCondition ||
        matchesEntityTagCondition(r.weaponCondition, defenderSelfTags, strikeWeaponTags, attackerSelfTags))
    ) {
      for (const bTag of r.bypassTags) {
        if (!riderBypassTags.includes(bTag)) riderBypassTags.push(bTag);
      }
    }
  }
  const bypassTags =
    extraBypassTags?.length || riderBypassTags.length
      ? Array.from(new Set([...strike.bypassTags, ...(extraBypassTags ?? []), ...riderBypassTags]))
      : strike.bypassTags;

  return { attackerWeaponRiders, strikeWeaponTags, bypassTags };
}

/**
 * Queues base weapon damage, maneuver extra dice, Sneak Attack/precision damage, weapon elemental riders,
 * and declarative weapon strike riders onto `defenderId`.
 */
export function applyOnHitDamageAndDeclarativeRiders(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly strikeDmgMult: number;
  readonly weaponDamageType: string;
  readonly bypassTags: ReadonlyArray<string>;
  readonly hitChain: InteractionChain;
  readonly attackerData: DnD35EntityData;
  readonly defenderData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly rollResult: AttackResolutionResult;
  readonly smiteCtx: SmiteAndChargeContext;
  readonly isFlanking: boolean;
  readonly concealmentMissChance: number;
  readonly targetImmuneToCrits: boolean;
  readonly strikeOverlay: StrikeManeuverOverlay | undefined;
  readonly attackerWeaponRiders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly strikeWeaponTags: ReadonlyArray<string>;
  readonly forcedRiderSaveRoll: number | undefined;
}): {
  readonly state: GameState;
  readonly multipliedBaseDamage: number;
  readonly totalRiderDamage: number;
  readonly riderText: string;
} {
  const {
    attackerId,
    defenderId,
    strike,
    strikeDmgMult,
    weaponDamageType,
    bypassTags,
    hitChain,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    rollResult,
    smiteCtx,
    isFlanking,
    concealmentMissChance,
    targetImmuneToCrits,
    strikeOverlay,
    attackerWeaponRiders,
    strikeWeaponTags,
    forcedRiderSaveRoll
  } = params;

  let runningState = params.state;
  const existingDamage = getComponent(runningState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
  const nat20SmiteBonus =
    smiteCtx.doubleBonusDamageOnNat20WithoutConfirm &&
    rollResult.naturalAttackRoll === 20 &&
    !rollResult.isCriticalConfirmed
      ? smiteCtx.smiteDamageBonus
      : 0;
  const multipliedBaseDamage = rollResult.totalDamage * strikeDmgMult + nat20SmiteBonus;
  const newInstances: DamageInstance[] = [
    {
      amount: multipliedBaseDamage,
      sourceEntityId: attackerId,
      tags: ['melee', strike.isEnergyAttack ? 'touch' : 'physical', weaponDamageType, ...bypassTags],
      interaction: hitChain
    }
  ];

  let riderText = smiteCtx.smiteDamageBonus > 0 ? ` [Smite +${smiteCtx.smiteDamageBonus}]` : '';
  let totalRiderDamage = 0;

  if (strikeOverlay?.extraDamageDice) {
    const maneuverExtra = Math.max(0, evaluateDiceExpression(strikeOverlay.extraDamageDice).total);
    if (maneuverExtra > 0) {
      newInstances.push({
        amount: maneuverExtra,
        sourceEntityId: attackerId,
        tags: ['melee', 'physical', weaponDamageType, ...bypassTags],
        interaction: hitChain
      });
      totalRiderDamage += maneuverExtra;
      riderText += ` + ${maneuverExtra} (${strikeOverlay.maneuverName})`;
    }
  }

  const defenderCond = summarizeConditionEffects(defenderData.conditions ?? []);
  const defenderHasUncanny =
    defenderSelfTags.includes(DND35E_FEATURE_TAG.UncannyDodge) ||
    defenderSelfTags.includes(DND35E_FEATURE_TAG.ImprovedUncannyDodge);
  const nonFlatFootedDeniedDex = (defenderData.conditions ?? []).some(
    (c) => c === 'blinded' || c === 'stunned' || c === 'helpless' || c === 'paralyzed' || c === 'unconscious'
  );
  const isTargetDeniedDex =
    attackerSelfTags.includes(DND35E_TRAIT_TAG.Invisible) ||
    nonFlatFootedDeniedDex ||
    (defenderCond.losesDexToAC && !defenderHasUncanny);

  const sneakRes = resolvePrecisionDamageOnHit({
    sneakAttackDice: resolveSneakAttackDiceCount(attackerData, attackerSelfTags),
    isFlanking,
    isTargetDeniedDex,
    targetImmuneToCrits,
    fortificationNegated: rollResult.precisionNegated === true,
    concealmentMissChance,
    attackerSelfTags
  });
  if (sneakRes.damage > 0) {
    newInstances.push({
      amount: sneakRes.damage,
      sourceEntityId: attackerId,
      tags: ['melee', 'physical', 'precision', weaponDamageType, ...bypassTags],
      interaction: hitChain
    });
    totalRiderDamage += sneakRes.damage;
    riderText += ` + ${sneakRes.damage} ${sneakRes.usedPenetratingStrike ? 'Penetrating' : 'Sneak'} (${sneakRes.diceUsed}d6)`;
  }

  if (strike.damageRiders && strike.damageRiders.length > 0) {
    for (const rider of strike.damageRiders) {
      if (
        rider.condition &&
        !matchesEntityTagCondition(rider.condition, defenderSelfTags, ['melee', rider.damageType], attackerSelfTags)
      ) {
        continue;
      }
      if (rider.trigger !== 'on_hit' && !(rider.trigger === 'on_crit' && rollResult.isCriticalConfirmed)) continue;
      const diceExpr =
        rider.trigger === 'on_crit' && rider.diceByCritMultiplier
          ? (rider.diceByCritMultiplier[String(strike.critMultiplier)] ?? rider.diceByCritMultiplier['2'] ?? rider.dice)
          : rider.dice;
      const riderAmount = diceExpr ? Math.max(0, evaluateDiceExpression(diceExpr).total) : 0;
      if (riderAmount > 0) {
        const isEnergy = ['fire', 'cold', 'electricity', 'acid', 'sonic'].includes(rider.damageType);
        newInstances.push({
          amount: riderAmount,
          sourceEntityId: attackerId,
          tags: ['melee', isEnergy ? 'energy' : 'physical', rider.damageType, ...bypassTags],
          interaction: buildQueuedWeaponRiderFrame(hitChain, rider.id, strike.weaponEntityId)
        });
        totalRiderDamage += riderAmount;
        riderText += ` + ${riderAmount} ${rider.damageType}`;
      }
    }
  }

  if (attackerWeaponRiders.length > 0) {
    const declRes = applyDeclarativeWeaponStrikeRidersOnHit({
      state: runningState,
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
      isCriticalConfirmed: rollResult.isCriticalConfirmed,
      forcedRiderSaveRoll,
      newInstances
    });
    runningState = declRes.state;
    totalRiderDamage += declRes.bonusDamage;
    riderText += declRes.riderText;
  }

  runningState = addComponent(runningState, defenderId, {
    type: ComponentType.Damage,
    instances: existingDamage ? [...existingDamage.instances, ...newInstances] : newInstances
  });

  return { state: runningState, multipliedBaseDamage, totalRiderDamage, riderText };
}
