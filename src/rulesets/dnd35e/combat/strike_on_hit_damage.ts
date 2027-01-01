import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type DamageInstance,
  type FighterComponent,
  type InteractionChain,
  type ItemComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_DAMAGE_MODE_TAG,
  DND35E_FEATURE_TAG,
  DND35E_RULE_KEY,
  DND35E_STATUS_TAG,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { collectItemEnhancementIds, resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { resolveActiveStatusCapabilitySource } from '../capabilities/capability_status_source.ts';
import { getCapabilityUnit } from '../modifiers/capability_units.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import {
  consumeManifestedWeaponPsychicStrikeOnHit,
  resolveManifestedWeaponEssentiaBonusDice
} from '../magic/manifested_weapon.ts';
import { executeStealArcanaOnHit } from '../combat/steal_arcana.ts';
import { resolveActorStealArcanaCapabilities } from '../combat/steal_arcana_state.ts';
import { parseParameterizedFeatId, resolveFeatEffectBundle } from '../effect_bundle.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { getDnD35eActorSkillModifier } from '../skills/trade_social_checks.ts';
import { getDnD35ItemsRegistry } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35SneakAttackRider, DnD35WeaponStrikeRider } from '../types/system/effect_system.types.ts';
import { applyDnD35eAbilityLossToActor } from './ability_loss_helper.ts';
import type { AttackResolutionResult } from './attack_roll.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import {
  resolvePrecisionDamageOnHit,
  resolveSmiteAndChargeContext,
  resolveSneakAttackDiceCount
} from './combat_acf_riders.ts';
import { summarizeConditionEffects } from './maneuvers_conditions.ts';
import { resolveActiveMartialStanceDefinitions } from './maneuver_stance_helpers.ts';
import { applyDeclarativeWeaponStrikeRidersOnHit } from './strike_declarative_rider_apply.ts';
import { buildQueuedWeaponRiderFrame, type StrikeManeuverOverlay } from './strike_on_hit_effects.ts';
import { queueAndProcessStrikeDamage } from './strike_shared_phases.ts';

type SmiteAndChargeContext = ReturnType<typeof resolveSmiteAndChargeContext>;

function evaluateCompoundDiceExpression(expression: string): number {
  const normalized = expression.replace(/\s+/g, '');
  const terms = normalized.split(/(?=[+-])/).filter(Boolean);
  if (terms.length <= 1) {
    return evaluateDiceExpression(normalized).total;
  }
  let total = 0;
  for (const term of terms) {
    if (term.startsWith('+')) {
      total += evaluateDiceExpression(term.slice(1)).total;
    } else if (term.startsWith('-')) {
      total -= evaluateDiceExpression(term.slice(1)).total;
    } else {
      total += evaluateDiceExpression(term).total;
    }
  }
  return total;
}

/**
 * Collects feat, stance, race, equipped weapon, and active spell-status `DnD35WeaponStrikeRider`
 * definitions and resolves cumulative DR bypass tags for an individual strike.
 */
export function collectAttackerWeaponStrikeRidersAndBypassTags(params: {
  readonly state?: GameState | undefined;
  readonly attackerId?: EntityId | undefined;
  readonly attackerData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly strike: Pick<
    DnD35ResolvedStrikeProfile,
    | 'weaponEntityId'
    | 'weaponId'
    | 'baseWeaponId'
    | 'isProficient'
    | 'isRanged'
    | 'weaponDamageType'
    | 'isNaturalOrUnarmed'
    | 'bypassTags'
  >;
  readonly extraBypassTags: ReadonlyArray<string> | undefined;
  readonly strikeOverlay?: StrikeManeuverOverlay | undefined;
  readonly sysContent: DnD35SystemContent | null;
}): {
  readonly attackerWeaponRiders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly strikeWeaponTags: ReadonlyArray<string>;
  readonly bypassTags: ReadonlyArray<string>;
  readonly casterLevelByRiderId: Readonly<Record<string, number>>;
} {
  const {
    state,
    attackerId,
    attackerData,
    attackerSelfTags,
    defenderSelfTags,
    strike,
    extraBypassTags,
    strikeOverlay,
    sysContent
  } = params;
  const attackerWeaponRiders: DnD35WeaponStrikeRider[] = [];
  const casterLevelByRiderId: Record<string, number> = {};
  if (strikeOverlay?.weaponStrikeRiders?.length) {
    attackerWeaponRiders.push(...strikeOverlay.weaponStrikeRiders);
  }
  if (state && attackerId !== undefined && sysContent) {
    for (const stanceDef of resolveActiveMartialStanceDefinitions(state, attackerId, sysContent)) {
      if (stanceDef.stanceProfile?.weaponStrikeRiders?.length) {
        attackerWeaponRiders.push(...stanceDef.stanceProfile.weaponStrikeRiders);
      }
    }
  }
  if (sysContent?.feats) {
    const suppressedIds = attackerData.suppressedBundleIds ?? [];
    for (const rawFeatId of attackerData.feats ?? []) {
      const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeatId);
      if (suppressedIds.includes(rawFeatId) || suppressedIds.includes(baseFeatId)) continue;
      const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
      if (!featDef) continue;
      if (featDef.invariantProfile && suppressedIds.includes(featDef.invariantProfile.trackId)) continue;
      if (targetId !== undefined) {
        const resolved = resolveFeatEffectBundle(featDef, targetId);
        if (resolved.weaponStrikeRiders.length > 0) {
          attackerWeaponRiders.push(...resolved.weaponStrikeRiders);
        }
      } else {
        if (featDef.weaponStrikeRiders?.length) {
          attackerWeaponRiders.push(...featDef.weaponStrikeRiders);
        }
        if (featDef.effectBundle?.weaponStrikeRiders?.length) {
          attackerWeaponRiders.push(...featDef.effectBundle.weaponStrikeRiders);
        }
      }
    }
  }
  if (sysContent?.races && attackerData.raceId) {
    const raceDef = sysContent.races[attackerData.raceId];
    for (const bundle of raceDef?.traitBundles ?? []) {
      if (bundle.weaponStrikeRiders?.length) {
        attackerWeaponRiders.push(...bundle.weaponStrikeRiders);
      }
    }
  }
  if (state && strike.weaponEntityId !== undefined) {
    const itemComp = getComponent(state, strike.weaponEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (itemComp) {
      const mergedItems = getDnD35ItemsRegistry(state.campaign);
      const rawDef = mergedItems[itemComp.itemId];
      if (rawDef) {
        const effDef = resolveEffectiveItemDefinition(rawDef, mergedItems, itemComp);
        if (effDef.weaponStrikeRiders?.length) {
          attackerWeaponRiders.push(...effDef.weaponStrikeRiders);
        }
        if (effDef.effectBundle?.weaponStrikeRiders?.length) {
          attackerWeaponRiders.push(...effDef.effectBundle.weaponStrikeRiders);
        }
        const sysEnhs = sysContent?.itemEnhancements ?? {};
        for (const enhId of collectItemEnhancementIds(effDef, itemComp)) {
          const enh = sysEnhs[enhId];
          if (enh?.weaponStrikeRiders?.length) {
            attackerWeaponRiders.push(...enh.weaponStrikeRiders);
          }
          if (enh?.effectBundle?.weaponStrikeRiders?.length) {
            attackerWeaponRiders.push(...enh.effectBundle.weaponStrikeRiders);
          }
        }
      }
    }
  }
  if (state && attackerId !== undefined && sysContent) {
    const statusComp = getComponent(state, attackerId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (statusComp && statusComp.activeEffects.length > 0) {
      const suspended = collectSuspendedStatusSets(statusComp.activeEffects);
      const inAntimagic = isEntityInAntimagicZone(state, attackerId);
      for (const eff of statusComp.activeEffects) {
        if (eff.duration <= 0 && eff.isPermanent !== true) continue;
        const statusDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
        if (isStatusEffectSuspended(eff, statusDef, suspended)) continue;
        const capSrc = resolveActiveStatusCapabilitySource(eff.effectId, sysContent, { sourcePath: eff.sourcePath });
        if (!capSrc) continue;
        if (getCapabilityUnit(capSrc.classification).isSuppressedInAntimagic(inAntimagic)) continue;
        if (capSrc.weaponStrikeRiders.length > 0) {
          attackerWeaponRiders.push(...capSrc.weaponStrikeRiders);
          if (eff.casterLevel !== undefined) {
            for (const r of capSrc.weaponStrikeRiders) {
              casterLevelByRiderId[r.id] = eff.casterLevel;
            }
          }
        }
      }
    }
  }
  const strikeWeaponTags = [
    strike.weaponId ?? '',
    strike.baseWeaponId ?? '',
    strike.weaponId ? `weapon:${strike.weaponId}` : '',
    strike.baseWeaponId ? `weapon:${strike.baseWeaponId}` : '',
    ...(strike.isProficient !== false ? ['proficiency:weapon_proficient'] : []),
    ...(strike.isRanged === true ? ['ranged', 'attack:ranged'] : []),
    `damage_type:${strike.weaponDamageType}`,
    strike.weaponDamageType,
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

  return { attackerWeaponRiders, strikeWeaponTags, bypassTags, casterLevelByRiderId };
}

function collectActiveSneakAttackRiders(
  attackerData: DnD35EntityData,
  suppressedIds: ReadonlyArray<string>,
  sysContent: DnD35SystemContent | null
): ReadonlyArray<DnD35SneakAttackRider> {
  if (!sysContent) return [];
  const riders: DnD35SneakAttackRider[] = [];
  const seen = new Set<string>();
  const pushRider = (r: DnD35SneakAttackRider): void => {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    riders.push(r);
  };
  const selectedFeatures = Array.from(
    new Set([
      ...(attackerData.activeClassFeatures ?? []),
      ...(attackerData.classFeatureSelections ?? []),
      ...(attackerData.rogueSpecialAbilities ?? [])
    ])
  );
  for (const track of attackerData.tracks ?? []) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    for (const fId of selectedFeatures) {
      if (suppressedIds.includes(fId)) continue;
      for (const r of cls.featureDetails[fId]?.sneakAttackRiders ?? []) {
        pushRider(r);
      }
    }
  }
  for (const rawFeat of attackerData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressedIds.includes(rawFeat) || suppressedIds.includes(baseFeatId)) continue;
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    for (const r of featDef.sneakAttackRiders ?? []) pushRider(r);
    for (const r of featDef.effectBundle?.sneakAttackRiders ?? []) pushRider(r);
  }
  return riders;
}

function findMatchingStealArcanaRider(
  riders: ReadonlyArray<DnD35SneakAttackRider>,
  state: Readonly<GameState>,
  attackerData: DnD35EntityData,
  defenderId: EntityId,
  defenderData: DnD35EntityData,
  availableSneakDice: number,
  sysContent: DnD35SystemContent | null
): DnD35SneakAttackRider | undefined {
  const defStatus = getComponent(state, defenderId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const caps = resolveActorStealArcanaCapabilities(attackerData, sysContent);
  for (const r of riders) {
    if (!r.stealArcanaKind || !caps.domains.has(r.stealArcanaKind) || r.sacrificedSneakDice > availableSneakDice)
      continue;
    if (r.stealArcanaKind === 'spell' && Object.keys(defenderData.spellbooksByClass ?? {}).length > 0) return r;
    if (
      r.stealArcanaKind === 'power' &&
      Object.values(defenderData.knownPsionicPowersByClass ?? {}).some((l) => l.length > 0)
    )
      return r;
    if (
      r.stealArcanaKind === 'spell_effect' &&
      defStatus?.activeEffects.some((e) => e.polarity === 'buff' && e.duration > 0)
    )
      return r;
    if (
      r.stealArcanaKind === 'energy_resistance' &&
      Object.values(defenderData.energyResistance ?? {}).some((v) => v > 0)
    )
      return r;
  }
  return undefined;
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
  readonly currentDefenderHp?: number | undefined;
  readonly rollResult: AttackResolutionResult;
  readonly smiteCtx: SmiteAndChargeContext;
  readonly isFlanking: boolean;
  readonly attackerUnseenByDefender?: boolean | undefined;
  readonly concealmentMissChance: number;
  readonly targetImmuneToCrits: boolean;
  readonly strikeOverlay: StrikeManeuverOverlay | undefined;
  readonly attackerWeaponRiders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly strikeWeaponTags: ReadonlyArray<string>;
  readonly casterLevelByRiderId?: Readonly<Record<string, number>> | undefined;
  readonly forcedRiderSaveRoll: number | undefined;
  readonly psionicStrikeBonusDice?: string | undefined;
  readonly psionicStrikeDamageType?: string | undefined;
  readonly psionicConDamageOnHit?: number | undefined;
  readonly incomingDamageMultiplier?: number | undefined;
  readonly dualD20BonusTriggered?: boolean | undefined;
  readonly dualD20ChoiceBonus?:
    | {
        readonly bonusDice: string;
        readonly damageType: string;
      }
    | undefined;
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
    forcedRiderSaveRoll,
    psionicStrikeBonusDice,
    psionicStrikeDamageType,
    psionicConDamageOnHit,
    incomingDamageMultiplier
  } = params;

  let runningState = params.state;
  const sysContent = getDnD35SystemContent(runningState.campaign);
  let activeBoostConvertedDamageType: string | undefined;
  if (!strikeOverlay?.convertsAllWeaponDamageType && sysContent) {
    const statusComp = getComponent(runningState, attackerId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (statusComp && statusComp.activeEffects.length > 0) {
      const suspended = collectSuspendedStatusSets(statusComp.activeEffects);
      const inAntimagic = isEntityInAntimagicZone(runningState, attackerId);
      for (const eff of statusComp.activeEffects) {
        if (eff.duration <= 0 && eff.isPermanent !== true) continue;
        const statusDef = runningState.campaign.status[eff.baseStatusId ?? eff.effectId];
        if (isStatusEffectSuspended(eff, statusDef, suspended)) continue;
        const capSrc = resolveActiveStatusCapabilitySource(eff.effectId, sysContent, { sourcePath: eff.sourcePath });
        if (!capSrc || !capSrc.convertsAllWeaponDamageType) continue;
        if (getCapabilityUnit(capSrc.classification).isSuppressedInAntimagic(inAntimagic)) continue;
        activeBoostConvertedDamageType = capSrc.convertsAllWeaponDamageType;
        break;
      }
    }
  }
  const effectiveConvertedDamageType = strikeOverlay?.convertsAllWeaponDamageType ?? activeBoostConvertedDamageType;

  const nat20SmiteBonus =
    smiteCtx.doubleBonusDamageOnNat20WithoutConfirm &&
    rollResult.naturalAttackRoll === 20 &&
    !rollResult.isCriticalConfirmed
      ? smiteCtx.smiteDamageBonus
      : 0;
  let effectiveBaseDamage = rollResult.totalDamage;
  let effectiveWeaponDamageType = weaponDamageType;
  if (effectiveConvertedDamageType) {
    effectiveWeaponDamageType = effectiveConvertedDamageType;
  }
  if (strikeOverlay?.skillReplacesDamage) {
    const sk = strikeOverlay.skillReplacesDamage;
    const skMod = getDnD35eActorSkillModifier(runningState, attackerId, sk.skillId);
    const skRoll = rollD20('skill_check', skMod, strikeOverlay.forcedSaveRoll);
    effectiveBaseDamage = Math.max(1, Math.floor(skRoll.total * sk.multiplier + sk.flatBonus));
    if (sk.damageType) effectiveWeaponDamageType = sk.damageType;
  }
  const multipliedBaseDamage = effectiveBaseDamage * strikeDmgMult + nat20SmiteBonus;
  const newInstances: DamageInstance[] = [];
  const isUnarmedStrike =
    strike.weaponId === 'unarmed_strike' ||
    strike.baseWeaponId === 'unarmed_strike' ||
    strike.naturalWeaponId === 'unarmed_strike' ||
    strike.naturalWeaponId === 'unarmed';
  const dealsLethalUnarmed = (attackerEval.ruleOverrides ?? []).some(
    (r) =>
      (r.ruleKey === DND35E_RULE_KEY.UnarmedStrikeLethal || r.ruleKey === DND35E_RULE_KEY.UnarmedStrikeArmed) &&
      r.value === true
  );
  const unarmedNonlethalTags = isUnarmedStrike && !dealsLethalUnarmed ? [DND35E_DAMAGE_MODE_TAG.Nonlethal] : [];
  const replacedPhysicalDamageTags: ReadonlySet<string> = new Set(['bludgeoning', 'piercing', 'slashing']);
  const convertedBaseBypassTags =
    effectiveConvertedDamageType !== undefined && !replacedPhysicalDamageTags.has(effectiveConvertedDamageType)
      ? bypassTags.filter((t) => !replacedPhysicalDamageTags.has(t))
      : bypassTags;

  const noHpDamage = strike.dealsNoHpDamage === true || strikeOverlay?.dealsNoHpDamage === true;
  if (!(noHpDamage && multipliedBaseDamage === 0)) {
    newInstances.push({
      amount: multipliedBaseDamage,
      sourceEntityId: attackerId,
      tags: [
        'melee',
        strike.isEnergyAttack || effectiveConvertedDamageType ? 'energy' : 'physical',
        effectiveWeaponDamageType,
        ...convertedBaseBypassTags,
        ...unarmedNonlethalTags
      ],
      interaction: hitChain
    });
  }

  let riderText = smiteCtx.smiteDamageBonus > 0 ? ` [Smite +${smiteCtx.smiteDamageBonus}]` : '';
  let totalRiderDamage = 0;

  if (params.dualD20BonusTriggered === true && params.dualD20ChoiceBonus) {
    const dualBonusDmg = Math.max(0, evaluateDiceExpression(params.dualD20ChoiceBonus.bonusDice).total);
    if (dualBonusDmg > 0) {
      const dualDmgType = params.dualD20ChoiceBonus.damageType;
      const isEnergy = ['fire', 'cold', 'electricity', 'acid', 'sonic'].includes(dualDmgType);
      newInstances.push({
        amount: dualBonusDmg,
        sourceEntityId: attackerId,
        tags: ['melee', isEnergy ? 'energy' : 'physical', dualDmgType, ...convertedBaseBypassTags],
        interaction: hitChain
      });
      totalRiderDamage += dualBonusDmg;
      riderText += ` + ${dualBonusDmg} ${dualDmgType}`;
    }
  }

  if (psionicStrikeBonusDice) {
    const psiExtra = Math.max(0, evaluateDiceExpression(psionicStrikeBonusDice).total);
    if (psiExtra > 0) {
      newInstances.push({
        amount: psiExtra,
        sourceEntityId: attackerId,
        tags: ['psionic', psionicStrikeDamageType ?? 'untyped', ...bypassTags],
        interaction: hitChain
      });
      totalRiderDamage += psiExtra;
      riderText += ` + ${psiExtra} (Psionic Weapon)`;
    }
  }
  if (psionicConDamageOnHit !== undefined && psionicConDamageOnHit > 0) {
    const conLoss = applyDnD35eAbilityLossToActor(
      runningState,
      defenderId,
      [{ ability: 'con', kind: 'damage', amount: psionicConDamageOnHit }],
      { killerId: attackerId }
    );
    runningState = conLoss.state;
    const appliedCon = conLoss.applied.reduce((sum, entry) => sum + entry.amount, 0);
    if (appliedCon > 0) {
      riderText += ` [Wounding Attack: ${appliedCon} CON dmg]`;
    }
  }

  const effectiveDamageCategoryTag = strike.isEnergyAttack || effectiveConvertedDamageType ? 'energy' : 'physical';

  if (strikeOverlay?.extraDamageDice) {
    const maneuverExtra = Math.max(0, evaluateCompoundDiceExpression(strikeOverlay.extraDamageDice));
    if (maneuverExtra > 0) {
      newInstances.push({
        amount: maneuverExtra,
        sourceEntityId: attackerId,
        tags: ['melee', effectiveDamageCategoryTag, effectiveWeaponDamageType, ...convertedBaseBypassTags],
        interaction: hitChain
      });
      totalRiderDamage += maneuverExtra;
      riderText += ` + ${maneuverExtra} (${strikeOverlay.maneuverName})`;
    }
  }
  if (strikeOverlay?.extraFlatDamage !== undefined && strikeOverlay.extraFlatDamage > 0) {
    const flatBonus = strikeOverlay.extraFlatDamage;
    newInstances.push({
      amount: flatBonus,
      sourceEntityId: attackerId,
      tags: [
        'melee',
        effectiveDamageCategoryTag,
        effectiveWeaponDamageType,
        'maneuver:strike',
        ...convertedBaseBypassTags
      ],
      interaction: hitChain
    });
    totalRiderDamage += flatBonus;
    riderText += ` + ${flatBonus} (Maneuver Mastery)`;
  }
  if (strikeOverlay?.woundedTargetBonusDice) {
    const defFighter = getComponent(runningState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
    const effectiveDefHp = params.currentDefenderHp ?? defFighter?.hp;
    if (defFighter && defFighter.maxHp > 0 && effectiveDefHp !== undefined && effectiveDefHp < defFighter.maxHp) {
      const hpRatio = Math.max(0, effectiveDefHp) / defFighter.maxHp;
      const wb = strikeOverlay.woundedTargetBonusDice;
      const chosenDice =
        hpRatio <= 0.25 && wb.belowQuarterHpDice !== undefined
          ? wb.belowQuarterHpDice
          : hpRatio <= 0.5 && wb.belowHalfHpDice !== undefined
            ? wb.belowHalfHpDice
            : wb.woundedDice;
      const woundedExtra = Math.max(0, evaluateDiceExpression(chosenDice).total);
      if (woundedExtra > 0) {
        newInstances.push({
          amount: woundedExtra,
          sourceEntityId: attackerId,
          tags: [
            'melee',
            effectiveDamageCategoryTag,
            effectiveWeaponDamageType,
            'maneuver:strike',
            ...convertedBaseBypassTags
          ],
          interaction: hitChain
        });
        totalRiderDamage += woundedExtra;
        riderText += ` + ${woundedExtra} (Wounded Bonus)`;
      }
    }
  }

  const defenderCond = summarizeConditionEffects(defenderData.conditions ?? []);
  const defenderHasUncanny =
    defenderSelfTags.includes(DND35E_FEATURE_TAG.UncannyDodge) ||
    defenderSelfTags.includes(DND35E_FEATURE_TAG.ImprovedUncannyDodge);
  const nonFlatFootedDeniedDex = (defenderData.conditions ?? []).some(
    (c) => c === 'blinded' || c === 'stunned' || c === 'helpless' || c === 'paralyzed' || c === 'unconscious'
  );
  const attackerInvisibleFallback =
    attackerSelfTags.includes(DND35E_TRAIT_TAG.Invisible) ||
    attackerSelfTags.includes(DND35E_STATUS_TAG.ConditionInvisible) ||
    attackerSelfTags.includes(DND35E_STATUS_TAG.Invisible);
  const effectiveAttackerUnseen = params.attackerUnseenByDefender ?? attackerInvisibleFallback;
  const isTargetDeniedDex =
    (effectiveAttackerUnseen && !defenderHasUncanny) ||
    nonFlatFootedDeniedDex ||
    (defenderCond.losesDexToAC && !defenderHasUncanny);

  const sneakDiceCount = resolveSneakAttackDiceCount(attackerData, attackerSelfTags, attackerEval.statModifiers);
  const allSneakRiders = collectActiveSneakAttackRiders(
    attackerData,
    attackerData.suppressedBundleIds ?? [],
    sysContent
  );
  const zeroSacrificeRiders = allSneakRiders.filter((r) => r.sacrificedSneakDice === 0);
  const stealRider = findMatchingStealArcanaRider(
    allSneakRiders,
    runningState,
    attackerData,
    defenderId,
    defenderData,
    sneakDiceCount,
    sysContent
  );

  const sneakRes = resolvePrecisionDamageOnHit({
    sneakAttackDice: sneakDiceCount,
    isFlanking,
    isTargetDeniedDex,
    targetImmuneToCrits,
    fortificationNegated: rollResult.precisionNegated === true,
    concealmentMissChance,
    attackerSelfTags,
    targetSelfTags: defenderSelfTags,
    ...(stealRider !== undefined ? { sacrificedSneakDice: stealRider.sacrificedSneakDice } : {})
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

  if (sneakRes.sneakAttackQualified && stealRider) {
    const stealRes = executeStealArcanaOnHit(runningState, attackerId, defenderId, stealRider, sysContent);
    runningState = stealRes.state;
    if (stealRes.stolen) {
      riderText += ` [${stealRider.name}: ${stealRes.stolen.spellOrPowerId ?? stealRes.stolen.kind}]`;
    }
  }

  if (zeroSacrificeRiders.length > 0 && (isFlanking || isTargetDeniedDex) && sneakDiceCount > 0) {
    let riderLabel = '';
    for (const saRider of zeroSacrificeRiders) {
      const qualified =
        sneakRes.diceUsed > 0 ||
        (targetImmuneToCrits &&
          saRider.appliesToSneakImmuneWithTag !== undefined &&
          attackerSelfTags.includes(saRider.appliesToSneakImmuneWithTag));
      if (!qualified) continue;
      if (saRider.abilityDamageStat && saRider.abilityDamageAmount && saRider.abilityDamageAmount > 0) {
        const lossRes = applyDnD35eAbilityLossToActor(
          runningState,
          defenderId,
          [{ ability: saRider.abilityDamageStat, kind: 'damage', amount: saRider.abilityDamageAmount }],
          { killerId: attackerId }
        );
        runningState = lossRes.state;
        const appliedAmount = lossRes.applied.reduce((sum, entry) => sum + entry.amount, 0);
        if (appliedAmount > 0) {
          riderLabel += ` [${saRider.name}: ${appliedAmount} ${saRider.abilityDamageStat.toUpperCase()} dmg]`;
        }
      }
    }
    riderText += riderLabel;
  }

  if (
    attackerData.manifestedWeapon &&
    (strike.baseWeaponId === 'mind_blade' ||
      strike.weaponId === 'mind_blade' ||
      strike.baseWeaponId === attackerData.manifestedWeapon.profileId ||
      strike.weaponId === attackerData.manifestedWeapon.formId)
  ) {
    if (attackerData.manifestedWeapon.psychicStrikeCharged && attackerData.manifestedWeapon.psychicStrikeDice > 0) {
      const psRes = consumeManifestedWeaponPsychicStrikeOnHit(runningState, attackerId, defenderSelfTags);
      runningState = psRes.state;
      if (psRes.abilityDamageTarget !== undefined && psRes.diceUsed > 0) {
        runningState = applyDnD35eAbilityLossToActor(runningState, defenderId, [
          {
            ability: psRes.abilityDamageTarget,
            amount: psRes.diceUsed,
            kind: 'damage'
          }
        ]).state;
      } else if (psRes.bonusDamage > 0) {
        newInstances.push({
          amount: psRes.bonusDamage,
          sourceEntityId: attackerId,
          tags: ['melee', 'mind_affecting', 'psychic'],
          interaction: hitChain
        });
        totalRiderDamage += psRes.bonusDamage;
        riderText += ` + ${psRes.bonusDamage} Psychic Strike (${psRes.diceUsed}d8)`;
      }
    }
    const essDice = resolveManifestedWeaponEssentiaBonusDice(attackerEval.statModifiers ?? [], attackerSelfTags);
    if (essDice > 0) {
      const essDmg = Math.max(0, evaluateDiceExpression(`${essDice}d6`).total);
      if (essDmg > 0) {
        newInstances.push({
          amount: essDmg,
          sourceEntityId: attackerId,
          tags: ['melee', 'mind_affecting', weaponDamageType, ...bypassTags],
          interaction: hitChain
        });
        totalRiderDamage += essDmg;
        riderText += ` + ${essDmg} Psycarnum (${essDice}d6)`;
      }
    }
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
    const strikeEffectTags = strikeOverlay
      ? ['maneuver:strike', ...(strikeOverlay.disciplineId ? [`discipline:${strikeOverlay.disciplineId}`] : [])]
      : undefined;
    const declRes = applyDeclarativeWeaponStrikeRidersOnHit({
      state: runningState,
      attackerId,
      defenderId,
      attackerData,
      attackerEval,
      defenderEval,
      defenderSelfTags,
      strikeWeaponTags,
      ...(strikeEffectTags !== undefined ? { effectTags: strikeEffectTags } : {}),
      critMultiplier: strike.critMultiplier,
      bypassTags,
      hitChain,
      attackerWeaponRiders,
      isCriticalConfirmed: rollResult.isCriticalConfirmed,
      targetImmuneToCrits,
      forcedRiderSaveRoll,
      newInstances,
      ...(params.casterLevelByRiderId !== undefined ? { casterLevelByRiderId: params.casterLevelByRiderId } : {}),
      ...(strikeOverlay?.preAttackSkillRollTotal !== undefined
        ? { preAttackSkillRollTotal: strikeOverlay.preAttackSkillRollTotal }
        : {}),
      ...(strikeOverlay?.preAttackSkillSucceeded !== undefined
        ? { preAttackSkillSucceeded: strikeOverlay.preAttackSkillSucceeded }
        : {})
    });
    runningState = declRes.state;
    totalRiderDamage += declRes.bonusDamage;
    riderText += declRes.riderText;
  }

  runningState = queueAndProcessStrikeDamage({
    state: runningState,
    attackerId,
    defenderId,
    entries: newInstances.map((inst) => ({
      baseAmount: inst.amount,
      ...(incomingDamageMultiplier !== undefined ? { incomingDamageMultiplier } : {}),
      tags: inst.tags,
      ...(inst.interaction !== undefined ? { interaction: inst.interaction } : {})
    })),
    processImmediately: false
  }).state;

  return { state: runningState, multipliedBaseDamage, totalRiderDamage, riderText };
}
