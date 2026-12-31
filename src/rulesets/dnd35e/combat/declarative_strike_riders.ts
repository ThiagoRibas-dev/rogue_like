import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { assertNever } from '../../../utils/assert.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import type { CreatureSizeCategory } from '../types/dnd35e.types.ts';
import type { AbilityId } from '../types/stats.types.ts';
import type { DnD35WeaponStrikeRider } from '../types/system/effect_system.types.ts';

/**
 * Parameters for evaluating declarative weapon strike riders on hit.
 */
export interface EvaluateDeclarativeWeaponStrikeRidersParams {
  readonly riders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly isCriticalConfirmed: boolean;
  readonly critMultiplier?: number | undefined;
  readonly attackerHd: number;
  readonly attackerAbilityMods: Readonly<Record<AbilityId, number>>;
  readonly defenderSaveMods: Readonly<Record<'fort' | 'ref' | 'will', number>>;
  readonly attackerTags?: ReadonlyArray<string> | undefined;
  readonly defenderTags: ReadonlyArray<string>;
  readonly weaponTags: ReadonlyArray<string>;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly attackerSize?: CreatureSizeCategory | undefined;
  readonly defenderSize?: CreatureSizeCategory | undefined;
  readonly priorHitsOnTarget: number;
  readonly currentRound: number;
  readonly forcedSaveRoll?: number;
  readonly casterLevelByRiderId?: Readonly<Record<string, number>> | undefined;
  readonly attackerInitiatorLevel?: number | undefined;
}

/**
 * Pending delayed secondary save entry queued onto a target after initial hit.
 */
export interface QueuedDelayedSecondarySaveRider {
  readonly id: string;
  readonly triggerAtRound: number;
  readonly saveType: 'fort' | 'ref' | 'will';
  readonly saveDc: number;
  readonly onFailConditionId: string;
  readonly onFailDurationRounds: number;
}

/**
 * Pending sustained damage-over-time entry queued onto a target after initial hit.
 */
export interface QueuedSustainedWeaponDamageRider {
  readonly id: string;
  readonly remainingRounds: number;
  readonly damagePerRound: number;
  readonly damageType: string;
}

/**
 * Summary of evaluating all declarative weapon strike riders on a weapon hit.
 */
export interface DeclarativeWeaponStrikeRiderEvaluationResult {
  readonly appliedConditions: ReadonlyArray<{
    readonly conditionId: string;
    readonly durationRounds: number;
  }>;
  readonly appliedAbilityDamages: ReadonlyArray<{
    readonly ability: AbilityId;
    readonly amount: number;
  }>;
  readonly clearAlternateFormStatuses: boolean;
  readonly bonusAlignedDamage: number;
  readonly alignedDamageTypes: ReadonlyArray<string>;
  readonly bonusCritDamage: number;
  readonly bonusCritDamageTypes: ReadonlyArray<string>;
  readonly knockbacks: ReadonlyArray<{
    readonly pushDistanceFt: number;
    readonly provokesAoO: boolean;
    readonly applyProneOnFail?: boolean | undefined;
  }>;
  readonly extraWeaponAttacksGranted: number;
  readonly extraWeaponAttackPenalty: number;
  readonly bypassDrTagsGranted: ReadonlyArray<string>;
  readonly queuedDelayedSaves: ReadonlyArray<QueuedDelayedSecondarySaveRider>;
  readonly queuedSustainedDamage: ReadonlyArray<QueuedSustainedWeaponDamageRider>;
  readonly instantDeathTriggers: ReadonlyArray<{ readonly effectTags: ReadonlyArray<string> }>;
  readonly appliedStatusBundles: ReadonlyArray<
    Extract<DnD35WeaponStrikeRider, { readonly kind: 'apply_status_bundle' }>
  >;
  readonly tripThrows: ReadonlyArray<Extract<DnD35WeaponStrikeRider, { readonly kind: 'opposed_trip_throw' }>>;
}

/**
 * Evaluates all 7 declarative `DnD35WeaponStrikeRider` entries attached to a weapon or feat
 * during a melee/ranged strike without hardcoded weapon or feat ID branches.
 *
 * @param params - Strike context and declarative riders.
 * @returns Evaluated conditions, bonus damage, extra attack grants, DR tags, and queued effects.
 */
export function evaluateDeclarativeWeaponStrikeRiders(
  params: EvaluateDeclarativeWeaponStrikeRidersParams
): DeclarativeWeaponStrikeRiderEvaluationResult {
  const appliedConditions: Array<{ readonly conditionId: string; readonly durationRounds: number }> = [];
  const appliedAbilityDamages: Array<{ readonly ability: AbilityId; readonly amount: number }> = [];
  let clearAlternateFormStatuses = false;
  let bonusAlignedDamage = 0;
  const alignedDamageTypes: string[] = [];
  let bonusCritDamage = 0;
  const bonusCritDamageTypes: string[] = [];
  const knockbacks: Array<{
    readonly pushDistanceFt: number;
    readonly provokesAoO: boolean;
    readonly applyProneOnFail?: boolean | undefined;
  }> = [];
  let extraWeaponAttacksGranted = 0;
  let extraWeaponAttackPenalty = 0;
  const bypassDrTagsGranted: string[] = [];
  const queuedDelayedSaves: QueuedDelayedSecondarySaveRider[] = [];
  const queuedSustainedDamage: QueuedSustainedWeaponDamageRider[] = [];
  const instantDeathTriggers: Array<{ readonly effectTags: ReadonlyArray<string> }> = [];
  const appliedStatusBundles: Array<Extract<DnD35WeaponStrikeRider, { readonly kind: 'apply_status_bundle' }>> = [];
  const tripThrows: Array<Extract<DnD35WeaponStrikeRider, { readonly kind: 'opposed_trip_throw' }>> = [];

  const totalHitsAfterThis = params.priorHitsOnTarget + 1;

  for (let i = 0; i < params.riders.length; i++) {
    const rider = params.riders[i];
    if (!rider) continue;

    switch (rider.kind) {
      case 'crit_gated_save': {
        if (rider.requireCritical !== false && !params.isCriticalConfirmed) break;
        if (
          rider.weaponCondition &&
          !matchesEntityTagCondition(rider.weaponCondition, params.defenderTags, params.weaponTags, params.attackerTags)
        ) {
          break;
        }
        if (
          rider.targetCondition &&
          !matchesEntityTagCondition(rider.targetCondition, params.defenderTags, params.weaponTags, params.attackerTags)
        ) {
          break;
        }
        const abilityMod = rider.dcAbility !== undefined ? (params.attackerAbilityMods[rider.dcAbility] ?? 0) : 0;
        const halfHd = rider.dcHalfHd === true ? Math.floor(params.attackerHd / 2) : 0;
        const saveDc = rider.dcBase + abilityMod + halfHd;
        const saveRes = rollD20('save', params.defenderSaveMods[rider.saveType] ?? 0, params.forcedSaveRoll);
        if (saveRes.total < saveDc) {
          if (rider.conditionId !== undefined) {
            appliedConditions.push({
              conditionId: rider.conditionId,
              durationRounds: rider.durationRounds ?? 1
            });
          }
          if (rider.abilityDamageStat !== undefined && rider.abilityDamageDice !== undefined) {
            const abDmg = Math.max(0, evaluateDiceExpression(rider.abilityDamageDice).total);
            if (abDmg > 0) {
              appliedAbilityDamages.push({ ability: rider.abilityDamageStat, amount: abDmg });
            }
          }
          if (rider.clearAlternateFormStatuses === true) {
            clearAlternateFormStatuses = true;
          }
          if (rider.instantDeath === true) {
            const effTags = rider.effectTags ?? ['death_effects'];
            const immune =
              params.defenderTags.includes('type:undead') ||
              params.defenderTags.includes('type:construct') ||
              params.defenderTags.includes('immunity:death_effects') ||
              params.defenderTags.includes('immune:death') ||
              effTags.some((t) => params.defenderTags.includes(`immunity:${t}`));
            if (!immune) {
              instantDeathTriggers.push({ effectTags: effTags });
            }
          }
        }
        break;
      }
      case 'delayed_secondary_save': {
        queuedDelayedSaves.push({
          id: `delayed_save_${params.currentRound}_${i}`,
          triggerAtRound: params.currentRound + rider.delayRounds,
          saveType: rider.saveType,
          saveDc: rider.dc,
          onFailConditionId: rider.conditionId ?? 'poisoned',
          onFailDurationRounds: 1
        });
        break;
      }
      case 'encounter_hit_milestone': {
        if (totalHitsAfterThis >= rider.hitThreshold && rider.conditionId !== undefined) {
          appliedConditions.push({
            conditionId: rider.conditionId,
            durationRounds: rider.durationRounds ?? 1
          });
        }
        break;
      }
      case 'aligned_damage': {
        if (
          rider.weaponCondition &&
          !matchesEntityTagCondition(rider.weaponCondition, params.defenderTags, params.weaponTags, params.attackerTags)
        ) {
          break;
        }
        const matchesTags =
          rider.requiredTargetTagsAny.length === 0 ||
          rider.requiredTargetTagsAny.some((t: string) => params.defenderTags.includes(t));
        if (matchesTags) {
          let rollTotal = evaluateDiceExpression(rider.damageDice).total;
          if (rider.flatBonusPerCasterLevelMultiplier !== undefined) {
            const cl = params.casterLevelByRiderId?.[rider.id] ?? params.attackerInitiatorLevel ?? params.attackerHd;
            const flatScaled = Math.floor(cl * rider.flatBonusPerCasterLevelMultiplier);
            rollTotal += rider.flatBonusMaxCap !== undefined ? Math.min(rider.flatBonusMaxCap, flatScaled) : flatScaled;
          }
          bonusAlignedDamage += rollTotal;
          alignedDamageTypes.push(rider.alignmentTag ?? rider.damageType);
        }
        break;
      }
      case 'per_weapon_extra_attack': {
        extraWeaponAttacksGranted += rider.extraAttacks;
        extraWeaponAttackPenalty = Math.min(extraWeaponAttackPenalty, rider.attackPenaltyAll);
        break;
      }
      case 'sustained_damage': {
        const tickTotal = evaluateDiceExpression(rider.damageDice).total;
        queuedSustainedDamage.push({
          id: `sustained_dmg_${params.currentRound}_${i}`,
          remainingRounds: 1,
          damagePerRound: tickTotal,
          damageType: rider.damageType
        });
        break;
      }
      case 'dr_penetration': {
        for (const tag of rider.bypassTags) {
          if (!bypassDrTagsGranted.includes(tag)) {
            bypassDrTagsGranted.push(tag);
          }
        }
        break;
      }
      case 'crit_bonus_dice': {
        if (!params.isCriticalConfirmed) break;
        if (
          rider.weaponCondition &&
          !matchesEntityTagCondition(rider.weaponCondition, params.defenderTags, params.weaponTags, params.attackerTags)
        ) {
          break;
        }
        const steps = Math.max(0, (params.critMultiplier ?? 2) - 1);
        for (let stepIdx = 0; stepIdx < steps; stepIdx++) {
          bonusCritDamage += Math.max(0, evaluateDiceExpression(rider.dicePerMultiplierStep).total);
        }
        if (rider.damageType !== undefined && !bonusCritDamageTypes.includes(rider.damageType)) {
          bonusCritDamageTypes.push(rider.damageType);
        }
        break;
      }
      case 'knockback_on_hit': {
        const strikeEffTags = params.effectTags ?? [];
        if (rider.effectTagsAny.length > 0 && !rider.effectTagsAny.some((t) => strikeEffTags.includes(t))) {
          break;
        }
        if (
          rider.attackerCondition &&
          !matchesEntityTagCondition(rider.attackerCondition, params.defenderTags, strikeEffTags, params.attackerTags)
        ) {
          break;
        }
        const atkRank = SIZE_METRICS[params.attackerSize ?? 'medium'].rankIndex;
        const defRank = SIZE_METRICS[params.defenderSize ?? 'medium'].rankIndex;
        if (rider.maxTargetRelativeSizeDelta !== undefined && defRank - atkRank > rider.maxTargetRelativeSizeDelta) {
          break;
        }
        const abMod = rider.dcAbility !== undefined ? (params.attackerAbilityMods[rider.dcAbility] ?? 0) : 0;
        const halfHd = rider.dcHalfHd === true ? Math.floor(params.attackerHd / 2) : 0;
        const sizeDeltaBonus = (rider.relativeSizeSaveMod ?? 0) * (atkRank - defRank);
        const saveDc = rider.dcBase + abMod + halfHd + sizeDeltaBonus;
        const saveRes = rollD20('save', params.defenderSaveMods[rider.saveType] ?? 0, params.forcedSaveRoll);
        if (saveRes.total < saveDc) {
          const pushDistanceFt =
            rider.pushDistanceDice !== undefined
              ? Math.max(5, evaluateDiceExpression(rider.pushDistanceDice).total * 5)
              : rider.pushDistanceFt;
          knockbacks.push({
            pushDistanceFt,
            provokesAoO: rider.provokesAoO,
            ...(rider.applyProneOnFail ? { applyProneOnFail: true } : {})
          });
        }
        break;
      }
      case 'apply_status_bundle': {
        if (
          rider.weaponCondition &&
          !matchesEntityTagCondition(rider.weaponCondition, params.defenderTags, params.weaponTags, params.attackerTags)
        ) {
          break;
        }
        if (
          rider.attackerCondition &&
          !matchesEntityTagCondition(
            rider.attackerCondition,
            params.defenderTags,
            params.effectTags ?? params.weaponTags,
            params.attackerTags
          )
        ) {
          break;
        }
        if (
          rider.targetCondition &&
          !matchesEntityTagCondition(
            rider.targetCondition,
            params.defenderTags,
            params.effectTags ?? params.weaponTags,
            params.attackerTags
          )
        ) {
          break;
        }
        appliedStatusBundles.push(rider);
        break;
      }
      case 'opposed_trip_throw': {
        if (
          rider.weaponCondition &&
          !matchesEntityTagCondition(rider.weaponCondition, params.defenderTags, params.weaponTags, params.attackerTags)
        ) {
          break;
        }
        tripThrows.push(rider);
        break;
      }
      case 'opposed_disarm':
      case 'ability_damage':
      case 'save_or_die_or_bonus_damage':
        // Executed directly with live ECS state and saving throws inside `strike_declarative_rider_apply.ts`.
        break;
      default:
        return assertNever(rider);
    }
  }

  return {
    appliedConditions,
    appliedAbilityDamages,
    clearAlternateFormStatuses,
    bonusAlignedDamage,
    alignedDamageTypes,
    bonusCritDamage,
    bonusCritDamageTypes,
    knockbacks,
    extraWeaponAttacksGranted,
    extraWeaponAttackPenalty,
    bypassDrTagsGranted,
    queuedDelayedSaves,
    queuedSustainedDamage,
    instantDeathTriggers,
    appliedStatusBundles,
    tripThrows
  };
}

/**
 * Ticks queued delayed secondary save riders at `currentRound`, resolving saves that have
 * reached `triggerAtRound` (`cartridge:delayed-secondary-save-rider`).
 *
 * @param queuedSaves - Currently pending delayed secondary save entries.
 * @param currentRound - Current combat round number.
 * @param defenderSaveMods - Defender save modifiers (`fort`, `ref`, `will`).
 * @param forcedSaveRoll - Optional deterministic d20 roll override.
 * @returns Remaining queued saves and newly triggered failed-save conditions.
 */
export function tickDelayedSecondarySaveRiders(
  queuedSaves: ReadonlyArray<QueuedDelayedSecondarySaveRider>,
  currentRound: number,
  defenderSaveMods: Readonly<Record<'fort' | 'ref' | 'will', number>>,
  forcedSaveRoll?: number
): {
  readonly remainingQueuedSaves: ReadonlyArray<QueuedDelayedSecondarySaveRider>;
  readonly triggeredConditions: ReadonlyArray<{
    readonly conditionId: string;
    readonly durationRounds: number;
  }>;
} {
  const remainingQueuedSaves: QueuedDelayedSecondarySaveRider[] = [];
  const triggeredConditions: Array<{ readonly conditionId: string; readonly durationRounds: number }> = [];

  for (const entry of queuedSaves) {
    if (currentRound < entry.triggerAtRound) {
      remainingQueuedSaves.push(entry);
      continue;
    }
    const saveRes = rollD20('save', defenderSaveMods[entry.saveType] ?? 0, forcedSaveRoll);
    if (saveRes.total < entry.saveDc) {
      triggeredConditions.push({
        conditionId: entry.onFailConditionId,
        durationRounds: entry.onFailDurationRounds
      });
    }
  }

  return {
    remainingQueuedSaves,
    triggeredConditions
  };
}
