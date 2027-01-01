import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import type { TacticalDoctrineComponent, WeaponGripMode } from '../../../types/components.types.ts';
import type { EntityId } from '../../../types/game-state.types.ts';
import {
  buildNaturalLimbMagicTag,
  buildNaturalLimbTag,
  buildWeaponTag,
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_MARTIAL_STANCE_TAG,
  DND35E_NATURAL_LIMB_KEY,
  DND35E_RULE_KEY,
  DND35E_STAT_TARGET,
  DND35E_STATUS_TAG,
  DND35E_TAG_PREFIX,
  DND35E_TRAIT_TAG,
  DND35E_WIELDING_TAG,
  DR_BYPASS_KEY
} from '../constants/protocol_keys.constants.ts';
import { collectWeaponDisciplineTags } from './initiator.ts';
import type { ResolvedActorWeapons } from '../equipment_physics.ts';
import type { DnD35DamageType, DnD35RuleOverrideEntry, DnD35WeaponDamageRider } from '../types/dnd35e_system.types.ts';
import type { DnD35TacticalOption } from '../types/system/effect_system.types.ts';
import { type AttackRollParams, computeHandednessStrDamage } from './attack_roll.ts';
import {
  buildFullAttackSequence,
  type CombatRuleOverrides,
  type NaturalWeaponLimbEntry
} from './full_attack_sequence.ts';
import { resolveTypedModifiers, resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import type {
  AbilityId,
  DnD35EntityData,
  OnHitRiderDescriptor,
  StatModifier,
  StatResolutionBreakdown
} from '../types/dnd35e.types.ts';
import { computeExpandedCritThreatMin, scaleWeaponDamageDice } from '../equipment_physics.ts';
import {
  computeStrikeDoctrineDamageBonus,
  evaluateTacticalDoctrineModifiers,
  type TacticalDialDescriptor
} from './tactical_doctrine.ts';

const WHIRLING_FRENZY_FALLBACK_ATK_PENALTY = -2;
const DECISIVE_STRIKE_DAMAGE_MULTIPLIER = 2;

/**
 * Resolved profile for an individual attack strike within an actor's attack routine.
 */
export interface DnD35ResolvedStrikeProfile {
  readonly index: number;
  readonly label: string;
  readonly attackSource: 'manufactured_primary' | 'manufactured_offhand' | 'natural_primary' | 'natural_secondary';
  readonly handedness: AttackRollParams['handedness'];
  readonly isNaturalOrUnarmed: boolean;
  readonly attackBonus: number;
  readonly weaponDice: string;
  readonly weaponDamageType: DnD35DamageType;
  readonly strDamageBonus: number;
  readonly doctrineDamageBonus: number;
  readonly flatDamageBonus: number;
  readonly critThreatMin: number;
  readonly critMultiplier: number;
  readonly bypassTags: ReadonlyArray<string>;
  readonly damageRiders?: ReadonlyArray<DnD35WeaponDamageRider> | undefined;
  readonly onHitRiders?: ReadonlyArray<OnHitRiderDescriptor> | undefined;
  readonly critThreatBreakdown?: StatResolutionBreakdown | undefined;
  readonly weaponId?: string | undefined;
  readonly baseWeaponId?: string | undefined;
  readonly weaponEntityId?: EntityId | undefined;
  readonly weaponSlotId?: string | undefined;
  readonly reachFt?: number | undefined;
  readonly strikesAdjacent?: boolean | undefined;
  readonly mountedChargeDamageMultiplier?: number | undefined;
  readonly naturalWeaponId?: string | undefined;
  readonly damageMultiplier?: number | undefined;
  readonly isTouchAttack?: boolean | undefined;
  readonly dealsNoHpDamage?: boolean | undefined;
  readonly isEnergyAttack?: boolean | undefined;
  readonly isProficient?: boolean | undefined;
  readonly isRanged?: boolean | undefined;
  readonly rangeIncrementFt?: number | undefined;
  readonly volleyPoolId?: string | undefined;
  readonly autoHit?: boolean | undefined;
}

/**
 * Full resolved attack routine for an actor synthesized by Stage 4 of the Topological Stat DAG.
 */
export interface DnD35ResolvedAttackRoutine {
  readonly isPureNaturalRoutine: boolean;
  readonly gripMode: WeaponGripMode;
  readonly occupiedLimbGroupIds: ReadonlyArray<string>;
  readonly strikes: ReadonlyArray<DnD35ResolvedStrikeProfile>;
}

/**
 * Stage 4 Stat DAG routine synthesizer: Combines resolved manufactured weapons, grip mode,
 * occupied limbs, and demoted natural weapons into a complete ordered attack routine with
 * per-strike attack bonuses, STR damage, and Power Attack multipliers.
 */
export function resolveActorAttackRoutine(params: {
  readonly resolvedWeapons: ResolvedActorWeapons;
  readonly naturalWeapons?: ReadonlyArray<NaturalWeaponLimbEntry> | undefined;
  readonly totalBab: number;
  readonly baseAttackModifier: number;
  readonly strModifier: number;
  readonly dexModifier?: number | undefined;
  readonly hasWeaponFinesse?: boolean | undefined;
  readonly doctrine?: TacticalDoctrineComponent | undefined;
  readonly flatDamageBonus: number;
  readonly hasTwoWeaponFightingFeat?: boolean | undefined;
  readonly hasMultiattackFeat?: boolean | undefined;
  readonly overrides?: CombatRuleOverrides | undefined;
  readonly statModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly selfTags?: ReadonlyArray<string> | undefined;
  readonly targetTags?: ReadonlyArray<string> | undefined;
  readonly deityFavoredWeaponId?: string | undefined;
  readonly abilityModifiers?: Readonly<Record<AbilityId, number>> | undefined;
  readonly ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry> | undefined;
  readonly defaultNaturalReachFt?: number | undefined;
  readonly ephemeralWeapon?: DnD35EntityData['ephemeralWeapon'] | undefined;
  readonly manifestedWeapon?: DnD35EntityData['manifestedWeapon'] | undefined;
  readonly tacticalDials?: ReadonlyArray<TacticalDialDescriptor> | undefined;
  readonly tacticalOptions?: ReadonlyArray<DnD35TacticalOption> | undefined;
}): DnD35ResolvedAttackRoutine {
  const primary = params.resolvedWeapons.primaryWeapon;
  const offHands = params.resolvedWeapons.offHandWeapons;
  const excludedNatIds = params.ephemeralWeapon?.excludesNaturalWeaponIds ?? [];
  const filteredNaturals = (params.naturalWeapons ?? []).filter((nw) => !excludedNatIds.includes(nw.id));
  const hasImprovedUnarmed =
    (params.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.UnarmedStrikeArmed && r.value === true) ??
      false) ||
    (params.selfTags?.includes(DND35E_TRAIT_TAG.UnarmedStrikeArmed) ?? false);
  const isPureNaturalRoutine =
    !primary.isArmed &&
    !params.ephemeralWeapon &&
    !params.manifestedWeapon &&
    !hasImprovedUnarmed &&
    filteredNaturals.length > 0;
  const finesseDelta =
    params.hasWeaponFinesse === true && params.dexModifier !== undefined
      ? Math.max(0, params.dexModifier - params.strModifier)
      : 0;

  const hasManifestedOffHand =
    offHands.length === 0 &&
    Boolean(params.manifestedWeapon?.dualWieldMode && !primary.isArmed && !params.ephemeralWeapon);
  const hasOffHand = offHands.length > 0 || hasManifestedOffHand;
  const offHandIsLight = hasManifestedOffHand
    ? true
    : offHands.length > 0 && offHands.every((w) => w.handedness === 'light');
  const offHandWeaponIds = hasManifestedOffHand
    ? [params.manifestedWeapon!.formId]
    : offHands.map((w) => w.weaponItemId);

  let doctrineAtkPenalty = 0;
  if (params.doctrine) {
    const doctrineEval = evaluateTacticalDoctrineModifiers(
      params.doctrine,
      params.totalBab,
      primary.handedness,
      0,
      params.tacticalDials,
      params.selfTags,
      params.tacticalOptions
    );
    doctrineAtkPenalty = doctrineEval.attackPenalty;
  }

  const whirlingActive =
    params.doctrine?.whirlingFrenzy === true ||
    (params.selfTags?.includes(DND35E_STATUS_TAG.PoolWhirlingFrenzyActive) ?? false) ||
    (params.selfTags?.includes(DND35E_STATUS_TAG.WhirlingFrenzyActive) ?? false);
  const extraFullBabMods = (params.statModifiers ?? []).filter((m) => m.targetStat === 'extra_full_bab_attacks');
  const hasWhirlingAtkMod = (params.statModifiers ?? []).some((m) => m.sourceId === 'whirling_frenzy_attack');
  const hasWhirlingExtraMod = extraFullBabMods.some((m) => m.sourceId === 'whirling_frenzy_extra_attack');
  const whirlingFallbackPenalty = whirlingActive && !hasWhirlingAtkMod ? WHIRLING_FRENZY_FALLBACK_ATK_PENALTY : 0;
  const whirlingFallbackExtra = whirlingActive && !hasWhirlingExtraMod ? 1 : 0;

  const primaryEffectTags: string[] = [];
  if (primary.weaponItemId) {
    primaryEffectTags.push(`weapon:${primary.weaponItemId}`);
    if (primary.baseWeaponId) {
      primaryEffectTags.push(`weapon:${primary.baseWeaponId}`);
    }
  }
  if (!primary.isArmed && !params.ephemeralWeapon && params.manifestedWeapon) {
    for (const mwTag of params.manifestedWeapon.weaponTags) {
      if (!primaryEffectTags.includes(mwTag)) primaryEffectTags.push(mwTag);
    }
    if (params.manifestedWeapon.attackMode === 'ranged' || params.manifestedWeapon.attackMode === 'ranged_touch') {
      primaryEffectTags.push(
        DND35E_COMBAT_EFFECT_TAG.Ranged,
        DND35E_COMBAT_EFFECT_TAG.AttackRanged,
        DND35E_COMBAT_EFFECT_TAG.WeaponRanged
      );
    }
  }
  if (primary.isRanged === true) {
    primaryEffectTags.push(DND35E_COMBAT_EFFECT_TAG.Ranged, DND35E_COMBAT_EFFECT_TAG.AttackRanged);
  }
  const extraFullBabFromMods = resolveTypedModifiers(extraFullBabMods, {
    selfTags: params.selfTags,
    targetTags: params.targetTags,
    ...(primaryEffectTags.length > 0 ? { effectTags: primaryEffectTags } : {})
  });
  const extraPerWeaponMods = (params.statModifiers ?? []).filter(
    (m) => m.targetStat === DND35E_STAT_TARGET.ExtraPerWeaponFullBabAttacks
  );
  const extraPerWeaponCount =
    extraPerWeaponMods.length > 0
      ? Math.max(
          0,
          resolveTypedModifiers(extraPerWeaponMods, {
            selfTags: params.selfTags,
            targetTags: params.targetTags,
            ...(primaryEffectTags.length > 0 ? { effectTags: primaryEffectTags } : {})
          })
        )
      : 0;
  const extraPrimaryFullBabAttacks = Math.max(
    0,
    (params.overrides?.extraPrimaryFullBabAttacks ?? 0) +
      extraFullBabFromMods +
      extraPerWeaponCount +
      whirlingFallbackExtra
  );
  const extraOffHandFullBabAttacks = Math.max(
    0,
    (params.overrides?.extraOffHandFullBabAttacks ?? 0) + (hasOffHand ? extraPerWeaponCount : 0)
  );

  const seq = buildFullAttackSequence({
    totalBab: params.totalBab,
    baseAttackModifier: params.baseAttackModifier + doctrineAtkPenalty + whirlingFallbackPenalty,
    isPureNaturalRoutine,
    hasOffHandWeapon: hasOffHand,
    offHandIsLight,
    hasTwoWeaponFightingFeat: params.hasTwoWeaponFightingFeat,
    hasMultiattackFeat: params.hasMultiattackFeat,
    overrides: {
      ...params.overrides,
      extraPrimaryFullBabAttacks,
      extraOffHandFullBabAttacks
    },
    weaponId: primary.weaponItemId,
    offHandWeaponId: offHands[0]?.weaponItemId,
    offHandWeaponIds,
    naturalWeaponLimbs: filteredNaturals,
    occupiedLimbGroupIds: params.resolvedWeapons.occupiedLimbGroupIds
  });

  const maxEphemeralAttacks = params.ephemeralWeapon?.maxAttacks;
  let ephemeralPrimaryUsed = 0;

  const strikes: DnD35ResolvedStrikeProfile[] = [];
  let offHandCounter = 0;
  const naturalLimbOccurrenceById = new Map<string, number>();

  for (let i = 0; i < seq.entries.length; i++) {
    const entry = seq.entries[i]!;
    if (
      params.ephemeralWeapon &&
      entry.attackSource === 'manufactured_primary' &&
      maxEphemeralAttacks !== undefined &&
      ephemeralPrimaryUsed >= maxEphemeralAttacks
    ) {
      continue;
    }
    if (params.ephemeralWeapon && entry.attackSource === 'manufactured_primary') {
      ephemeralPrimaryUsed++;
    }
    const isManufactured =
      entry.attackSource === 'manufactured_primary' || entry.attackSource === 'manufactured_offhand';
    const offWeapon =
      entry.attackSource === 'manufactured_offhand'
        ? (offHands[offHandCounter % Math.max(1, offHands.length)] ??
          offHands.find((w) => w.weaponItemId === entry.weaponId) ??
          primary)
        : undefined;

    const isEphemeralStrike = params.ephemeralWeapon !== undefined && entry.attackSource === 'manufactured_primary';
    const effectiveEphemeral = isEphemeralStrike ? params.ephemeralWeapon : undefined;
    const activeManifested =
      !effectiveEphemeral &&
      !primary.isArmed &&
      params.manifestedWeapon &&
      (entry.attackSource === 'manufactured_primary' ||
        (params.manifestedWeapon.dualWieldMode && entry.attackSource === 'manufactured_offhand'))
        ? params.manifestedWeapon
        : undefined;
    const isManifestedRanged =
      activeManifested !== undefined &&
      (activeManifested.attackMode === 'ranged' || activeManifested.attackMode === 'ranged_touch');

    const strikeWeaponId = effectiveEphemeral
      ? effectiveEphemeral.sourceId
      : activeManifested
        ? activeManifested.formId
        : isManufactured
          ? entry.attackSource === 'manufactured_primary'
            ? primary.weaponItemId
            : (offWeapon?.weaponItemId ?? entry.weaponId)
          : entry.naturalWeaponId;

    const strikeBaseWeaponId = effectiveEphemeral
      ? effectiveEphemeral.sourceId
      : activeManifested
        ? activeManifested.profileId
        : isManufactured
          ? entry.attackSource === 'manufactured_primary'
            ? (primary.baseWeaponId ?? primary.weaponItemId)
            : (offWeapon?.baseWeaponId ?? offWeapon?.weaponItemId ?? entry.weaponId)
          : entry.naturalWeaponId;

    let naturalLimbKey: string | undefined;
    if (!isManufactured && entry.naturalWeaponId !== undefined) {
      const idx = naturalLimbOccurrenceById.get(entry.naturalWeaponId) ?? 0;
      naturalLimbOccurrenceById.set(entry.naturalWeaponId, idx + 1);
      naturalLimbKey = `${entry.naturalWeaponId}#${idx}`;
    } else if (
      isManufactured &&
      entry.attackSource === 'manufactured_primary' &&
      !primary.isArmed &&
      !effectiveEphemeral &&
      !activeManifested
    ) {
      naturalLimbKey = `${DND35E_NATURAL_LIMB_KEY.UnarmedStrike}#0`;
    }

    const isFavoredWeaponStrike =
      params.deityFavoredWeaponId !== undefined &&
      (strikeBaseWeaponId === params.deityFavoredWeaponId || strikeWeaponId === params.deityFavoredWeaponId);

    const rawWeaponDisciplines = isManufactured
      ? collectWeaponDisciplineTags(undefined, strikeBaseWeaponId, strikeWeaponId)
      : strikeBaseWeaponId === 'unarmed_strike' || strikeBaseWeaponId === 'claw'
        ? collectWeaponDisciplineTags(undefined, strikeBaseWeaponId, strikeWeaponId)
        : [];
    const weaponDisciplineTags = rawWeaponDisciplines.map(
      (d) => `${DND35E_MARTIAL_STANCE_TAG.WieldingDisciplinePrefix}${d}`
    );
    const hasWeaponFocusOnStrike =
      (strikeBaseWeaponId !== undefined &&
        params.selfTags?.includes(`feat:weapon_focus:${strikeBaseWeaponId}`) === true) ||
      (strikeWeaponId !== undefined && params.selfTags?.includes(`feat:weapon_focus:${strikeWeaponId}`) === true) ||
      rawWeaponDisciplines.some((d) => params.selfTags?.includes(`discipline_focus:weapon_focus:${d}`) === true);
    const activeWpnForProf =
      entry.attackSource === 'manufactured_offhand' ? (offWeapon ?? primary) : isManufactured ? primary : undefined;
    const isProficientWithStrike = !isManufactured || (activeWpnForProf?.nonproficiencyPenalty ?? 0) === 0;

    const strikeEffectTags: string[] = Array.from(
      new Set([
        ...(strikeBaseWeaponId !== undefined ? [buildWeaponTag(strikeBaseWeaponId)] : []),
        ...(strikeWeaponId !== undefined && strikeWeaponId !== strikeBaseWeaponId
          ? [buildWeaponTag(strikeWeaponId)]
          : []),
        ...(activeManifested ? activeManifested.weaponTags : []),
        ...(hasWeaponFocusOnStrike ? ['attack:weapon_focus'] : []),
        ...(isProficientWithStrike ? ['proficiency:weapon_proficient'] : []),
        ...weaponDisciplineTags,
        ...(isFavoredWeaponStrike ? [DND35E_WIELDING_TAG.DeityFavoredWeapon] : []),
        ...(naturalLimbKey !== undefined
          ? [
              buildNaturalLimbTag(naturalLimbKey),
              buildNaturalLimbTag(naturalLimbKey.split('#')[0]!),
              DND35E_NATURAL_LIMB_KEY.TagAll
            ]
          : []),
        `attack_source:${entry.attackSource}`,
        isManufactured && (primary.isArmed || activeManifested !== undefined)
          ? 'weapon_group:manufactured'
          : 'weapon_group:natural',
        ...(!isManufactured ? ['weapon:natural'] : []),
        ...(isManufactured && (!primary.isArmed || primary.proficiencyCategory === 'simple') && !activeManifested
          ? ['weapon:simple']
          : []),
        ...(isManifestedRanged || (isManufactured && activeWpnForProf?.isRanged === true)
          ? [
              DND35E_COMBAT_EFFECT_TAG.Ranged,
              DND35E_COMBAT_EFFECT_TAG.AttackRanged,
              DND35E_COMBAT_EFFECT_TAG.WeaponRanged
            ]
          : ['weapon:melee'])
      ])
    );

    let hasAtkOverride = false;
    let atkOverridePriority = -Infinity;
    let atkOverrideMod = params.strModifier;
    let hasDmgOverride = false;
    let dmgOverridePriority = -Infinity;
    let dmgAbilityOverrideMod = params.strModifier;
    if (params.ruleOverrides && params.abilityModifiers) {
      for (const ro of params.ruleOverrides) {
        if (typeof ro.value !== 'string') continue;
        if (
          ro.condition &&
          !matchesEntityTagCondition(ro.condition, params.targetTags, strikeEffectTags, params.selfTags)
        ) {
          continue;
        }
        const abMod = params.abilityModifiers[ro.value as AbilityId];
        if (abMod === undefined) continue;
        const prio = ro.priority ?? 0;
        if (ro.ruleKey === DND35E_RULE_KEY.AttackAbilityOverride && (!hasAtkOverride || prio >= atkOverridePriority)) {
          hasAtkOverride = true;
          atkOverridePriority = prio;
          atkOverrideMod = abMod;
        } else if (
          ro.ruleKey === DND35E_RULE_KEY.DamageAbilityOverride &&
          (!hasDmgOverride || prio >= dmgOverridePriority)
        ) {
          hasDmgOverride = true;
          dmgOverridePriority = prio;
          dmgAbilityOverrideMod = abMod;
        }
      }
    }
    const atkAbilityOverrideDelta = hasAtkOverride ? atkOverrideMod - params.strModifier : 0;

    const strikeCandidateMods = params.statModifiers ?? [];
    let strikeAttackMod = 0;
    let strikeDamageMod = 0;
    let critThreatExpansionSteps = 0;
    let critThreatBreakdown: StatResolutionBreakdown | undefined;
    let strikeDrPenetration = 0;
    let chargePowerAttackMultiplierBonus = 0;
    let strikeNaturalReachBonus = 0;
    const isCharging =
      params.selfTags?.includes('condition:charging') === true || params.selfTags?.includes('stance:charge') === true;

    if (strikeCandidateMods.length > 0) {
      const strikeCtx = { selfTags: params.selfTags, targetTags: params.targetTags, effectTags: strikeEffectTags };
      const atkBreakdown = resolveTypedModifiersWithBreakdown(
        strikeCandidateMods.filter((m) => m.targetStat === 'strike_attack'),
        strikeCtx
      );
      strikeAttackMod = atkBreakdown.total;

      const dmgBreakdown = resolveTypedModifiersWithBreakdown(
        strikeCandidateMods.filter((m) => m.targetStat === 'strike_damage'),
        strikeCtx
      );
      strikeDamageMod = dmgBreakdown.total;

      critThreatBreakdown = resolveTypedModifiersWithBreakdown(
        strikeCandidateMods.filter((m) => m.targetStat === 'crit_threat_doubling'),
        strikeCtx
      );
      critThreatExpansionSteps = critThreatBreakdown.total;

      const drPenMods = strikeCandidateMods.filter((m) => m.targetStat === 'strike_dr_penetration');
      if (drPenMods.length > 0) {
        strikeDrPenetration = Math.max(0, resolveTypedModifiersWithBreakdown(drPenMods, strikeCtx).total);
      }

      if (isCharging) {
        const paMultMods = strikeCandidateMods.filter((m) => m.targetStat === 'charge_power_attack_multiplier_bonus');
        if (paMultMods.length > 0) {
          chargePowerAttackMultiplierBonus = Math.max(
            0,
            resolveTypedModifiersWithBreakdown(paMultMods, strikeCtx).total
          );
        }
      }

      if (!isManufactured) {
        const natReachMods = strikeCandidateMods.filter((m) => m.targetStat === 'natural_weapon_reach');
        if (natReachMods.length > 0) {
          strikeNaturalReachBonus = Math.max(0, resolveTypedModifiersWithBreakdown(natReachMods, strikeCtx).total);
        }
      }
    }

    if (entry.attackSource === 'manufactured_primary' || entry.attackSource === 'manufactured_offhand') {
      const isOffHand = entry.attackSource === 'manufactured_offhand';
      const wpn = isOffHand ? (offWeapon ?? primary) : primary;
      if (isOffHand) offHandCounter++;

      const strikeHandedness: AttackRollParams['handedness'] = isOffHand ? 'off_hand' : wpn.handedness;
      const isNaturalOrUnarmed = !wpn.isArmed;
      let bonusDexDamage = 0;
      if (params.ruleOverrides && params.dexModifier !== undefined && params.dexModifier > 0) {
        const hasDexBonusDmg = params.ruleOverrides.some(
          (ro) =>
            ro.ruleKey === DND35E_RULE_KEY.WeaponDamageAbilityDex &&
            ro.value === true &&
            (!ro.condition ||
              matchesEntityTagCondition(ro.condition, params.targetTags, strikeEffectTags, params.selfTags))
        );
        if (hasDexBonusDmg) bonusDexDamage = params.dexModifier;
      }
      const hasOffhandFullStr =
        isOffHand &&
        params.ruleOverrides?.some(
          (ro) =>
            ro.ruleKey === DND35E_RULE_KEY.OffhandFullStrDamage &&
            ro.value === true &&
            (!ro.condition ||
              matchesEntityTagCondition(ro.condition, params.targetTags, strikeEffectTags, params.selfTags))
        ) === true;
      const effectiveDamageAbilityMod =
        activeManifested?.damageAbilityOverride !== undefined &&
        !hasDmgOverride &&
        params.abilityModifiers?.[activeManifested.damageAbilityOverride] !== undefined
          ? params.abilityModifiers[activeManifested.damageAbilityOverride]!
          : dmgAbilityOverrideMod;
      const strDmg =
        activeManifested?.attackMode === 'ranged_touch' && !hasDmgOverride
          ? 0
          : activeManifested?.damageAbilityOverride !== undefined && !hasDmgOverride
            ? computeHandednessStrDamage(effectiveDamageAbilityMod, 'one_handed')
            : hasOffhandFullStr
              ? computeHandednessStrDamage(effectiveDamageAbilityMod, 'one_handed')
              : !isOffHand && wpn.cannotTwoHandStr && strikeHandedness === 'two_handed'
                ? computeHandednessStrDamage(effectiveDamageAbilityMod, 'one_handed')
                : computeHandednessStrDamage(effectiveDamageAbilityMod, strikeHandedness);
      const doctrineDmg =
        isEphemeralStrike || isManifestedRanged
          ? 0
          : computeStrikeDoctrineDamageBonus(
              params.doctrine,
              params.totalBab,
              strikeHandedness,
              isNaturalOrUnarmed,
              wpn.cannotTwoHandStr,
              params.tacticalDials,
              params.selfTags,
              chargePowerAttackMultiplierBonus
            );
      const wpnFinesseBonus =
        !isManifestedRanged && (wpn.isFinesseEligible === true || wpn.handedness === 'light' || isNaturalOrUnarmed)
          ? finesseDelta
          : 0;
      const rangedDexDelta =
        isManifestedRanged && params.dexModifier !== undefined ? params.dexModifier - params.strModifier : 0;
      const effectiveAbilityBonusDelta = hasAtkOverride
        ? isManifestedRanged
          ? atkAbilityOverrideDelta
          : Math.max(wpnFinesseBonus, atkAbilityOverrideDelta)
        : isManifestedRanged
          ? rangedDexDelta
          : wpnFinesseBonus;
      const critMin =
        critThreatExpansionSteps > 0
          ? computeExpandedCritThreatMin(wpn.baseCritThreatMin ?? wpn.critThreatMin, critThreatExpansionSteps)
          : wpn.critThreatMin;

      const hasMagicWeaponTag =
        params.selfTags?.includes(DND35E_WIELDING_TAG.MagicWeapon) === true ||
        (naturalLimbKey !== undefined &&
          (params.selfTags?.includes(buildNaturalLimbMagicTag(naturalLimbKey)) === true ||
            params.selfTags?.includes(buildNaturalLimbMagicTag(naturalLimbKey.split('#')[0]!)) === true ||
            params.selfTags?.includes(DND35E_NATURAL_LIMB_KEY.MagicAll) === true));
      const extraWeaponBypassTags = (params.selfTags ?? [])
        .filter((t) => t.startsWith(DND35E_TAG_PREFIX.WeaponBypassPrefix))
        .map((t) => t.slice(DND35E_TAG_PREFIX.WeaponBypassPrefix.length));
      const extraUnarmedBypassTags = !wpn.isArmed
        ? (params.selfTags ?? [])
            .filter((t) => t.startsWith(DND35E_TAG_PREFIX.UnarmedBypassPrefix))
            .map((t) => t.slice(DND35E_TAG_PREFIX.UnarmedBypassPrefix.length))
        : [];
      const hasIgnoreAllDr =
        params.ruleOverrides?.some(
          (ro) =>
            ro.ruleKey === DND35E_RULE_KEY.IgnoreAllDr &&
            ro.value === true &&
            (!ro.condition ||
              matchesEntityTagCondition(ro.condition, params.targetTags, strikeEffectTags, params.selfTags))
        ) === true;
      const drReduceTag = strikeDrPenetration > 0 ? [`dr_reduce:${strikeDrPenetration}`] : [];
      const bypassAllDrTag = hasIgnoreAllDr ? [DR_BYPASS_KEY.All] : [];
      const strikeBypassTags =
        hasMagicWeaponTag ||
        extraWeaponBypassTags.length > 0 ||
        extraUnarmedBypassTags.length > 0 ||
        drReduceTag.length > 0 ||
        bypassAllDrTag.length > 0
          ? Array.from(
              new Set([
                ...wpn.bypassTags,
                ...(hasMagicWeaponTag ? [DR_BYPASS_KEY.Magic] : []),
                ...extraWeaponBypassTags,
                ...extraUnarmedBypassTags,
                ...drReduceTag,
                ...bypassAllDrTag
              ])
            )
          : wpn.bypassTags;

      const resolvedUnarmedDice = (() => {
        if (wpn.isArmed || !params.ruleOverrides) return wpn.weaponDice;
        let bestDice: string | undefined;
        let bestAvg = -1;
        for (const ro of params.ruleOverrides) {
          if (ro.ruleKey !== 'unarmed_base_medium_dice' || typeof ro.value !== 'string') continue;
          const m = /^(\d+)d(\d+)$/.exec(ro.value);
          const avg = m ? Number(m[1]) * ((Number(m[2]) + 1) / 2) : 0;
          if (avg > bestAvg) {
            bestAvg = avg;
            bestDice = ro.value;
          }
        }
        return bestDice ? scaleWeaponDamageDice(bestDice, 'medium', wpn.weaponSize) : wpn.weaponDice;
      })();
      const manifestedMagicTag = activeManifested && activeManifested.enhancementBonus > 0 ? [DR_BYPASS_KEY.Magic] : [];

      const unarmedDamageTypeOverride =
        !wpn.isArmed && params.selfTags
          ? (params.selfTags
              .find((t) => t.startsWith(DND35E_TAG_PREFIX.UnarmedDamageType))
              ?.slice(DND35E_TAG_PREFIX.UnarmedDamageType.length) as DnD35DamageType | undefined)
          : undefined;
      const resolvedWeaponDamageType: DnD35DamageType = effectiveEphemeral
        ? ((effectiveEphemeral.damageTypes[0] ?? 'untyped') as DnD35DamageType)
        : activeManifested
          ? activeManifested.damageType
          : (unarmedDamageTypeOverride ?? wpn.weaponDamageType);
      const resolvedStrikeBypassTags =
        unarmedDamageTypeOverride !== undefined && !strikeBypassTags.includes(unarmedDamageTypeOverride)
          ? [...strikeBypassTags, unarmedDamageTypeOverride]
          : strikeBypassTags;

      const isGrappled = params.selfTags?.includes('condition:grappled') === true;
      const ignoresGrapplePenalty =
        params.ruleOverrides?.some(
          (ro) => ro.ruleKey === DND35E_RULE_KEY.IgnoreGrappledAttackPenalty && ro.value === true
        ) === true;
      const grappledPenalty = isGrappled && !ignoresGrapplePenalty ? -4 : 0;

      const resolvedReachFt = activeManifested?.maxReachFt ?? wpn.reachFt;
      const resolvedIsRanged =
        isManifestedRanged || (wpn.isRanged === true && !effectiveEphemeral && !activeManifested);
      const resolvedIsTouch =
        effectiveEphemeral?.isTouchAttack === true || activeManifested?.attackMode === 'ranged_touch';

      strikes.push({
        index: strikes.length,
        label: effectiveEphemeral ? effectiveEphemeral.name : activeManifested ? activeManifested.name : wpn.weaponName,
        attackSource: entry.attackSource,
        handedness: strikeHandedness,
        isNaturalOrUnarmed: isEphemeralStrike || activeManifested ? false : isNaturalOrUnarmed,
        attackBonus:
          entry.attackBonus +
          (effectiveEphemeral
            ? 0
            : activeManifested
              ? activeManifested.enhancementBonus
              : wpn.attackBonus + wpn.sizeAttackPenalty + wpn.nonproficiencyPenalty) +
          effectiveAbilityBonusDelta +
          strikeAttackMod +
          grappledPenalty,
        weaponDice: effectiveEphemeral
          ? effectiveEphemeral.damageDice
          : activeManifested
            ? activeManifested.damageDice
            : resolvedUnarmedDice,
        weaponDamageType: resolvedWeaponDamageType,
        strDamageBonus: effectiveEphemeral && !effectiveEphemeral.addStrToDamage ? 0 : strDmg,
        doctrineDamageBonus: effectiveEphemeral ? 0 : doctrineDmg,
        flatDamageBonus:
          params.flatDamageBonus +
          (effectiveEphemeral ? 0 : activeManifested ? activeManifested.enhancementBonus : wpn.damageBonus) +
          strikeDamageMod +
          bonusDexDamage,
        critThreatMin: effectiveEphemeral ? 20 : activeManifested ? activeManifested.critThreatMin : critMin,
        critMultiplier: effectiveEphemeral
          ? 2
          : activeManifested
            ? activeManifested.critMultiplier
            : wpn.critMultiplier,
        bypassTags: effectiveEphemeral
          ? [...effectiveEphemeral.damageTypes]
          : activeManifested
            ? Array.from(new Set([activeManifested.damageType, ...manifestedMagicTag]))
            : resolvedStrikeBypassTags,
        damageRiders: effectiveEphemeral || activeManifested ? undefined : wpn.damageRiders,
        critThreatBreakdown,
        weaponId: effectiveEphemeral
          ? effectiveEphemeral.sourceId
          : activeManifested
            ? activeManifested.formId
            : wpn.weaponItemId,
        baseWeaponId: effectiveEphemeral
          ? effectiveEphemeral.sourceId
          : activeManifested
            ? activeManifested.profileId
            : (wpn.baseWeaponId ?? wpn.weaponItemId),
        ...(wpn.itemEntityId !== undefined && !effectiveEphemeral && !activeManifested
          ? { weaponEntityId: wpn.itemEntityId }
          : {}),
        ...(wpn.slotId !== undefined && !effectiveEphemeral && !activeManifested ? { weaponSlotId: wpn.slotId } : {}),
        ...(resolvedReachFt !== undefined ? { reachFt: resolvedReachFt } : {}),
        ...(wpn.strikesAdjacent !== undefined && !activeManifested ? { strikesAdjacent: wpn.strikesAdjacent } : {}),
        ...(wpn.mountedChargeDamageMultiplier !== undefined
          ? { mountedChargeDamageMultiplier: wpn.mountedChargeDamageMultiplier }
          : {}),
        ...(resolvedIsTouch ? { isTouchAttack: true } : {}),
        ...(effectiveEphemeral || activeManifested?.attackMode === 'ranged_touch' ? { isEnergyAttack: true } : {}),
        isProficient: isProficientWithStrike,
        ...(resolvedIsRanged ? { isRanged: true } : {}),
        ...(activeManifested?.rangeIncrementFt !== undefined
          ? { rangeIncrementFt: activeManifested.rangeIncrementFt }
          : {})
      });
    } else {
      const isPrimary = entry.attackSource === 'natural_primary';
      const natLimb = filteredNaturals.find((nw) => nw.id === entry.naturalWeaponId);
      const isSole = isPrimary && filteredNaturals.length === 1 && (filteredNaturals[0]?.count ?? 0) === 1;
      const strikeHandedness: AttackRollParams['handedness'] = isPrimary
        ? isSole
          ? 'primary_natural_sole'
          : 'one_handed'
        : 'off_hand';
      const strDmg = computeHandednessStrDamage(dmgAbilityOverrideMod, strikeHandedness);
      const natEffectiveAbilityDelta = hasAtkOverride ? Math.max(finesseDelta, atkAbilityOverrideDelta) : finesseDelta;
      const doctrineDmg = computeStrikeDoctrineDamageBonus(
        params.doctrine,
        params.totalBab,
        strikeHandedness,
        true,
        undefined,
        params.tacticalDials,
        params.selfTags,
        chargePowerAttackMultiplierBonus
      );
      const baseCrit = natLimb?.critThreatMin ?? 20;
      const critMin =
        critThreatExpansionSteps > 0 ? computeExpandedCritThreatMin(baseCrit, critThreatExpansionSteps) : baseCrit;

      const hasMagicNaturalTag =
        params.selfTags?.includes('natural_weapon:magic') === true ||
        params.selfTags?.includes(DND35E_WIELDING_TAG.MagicWeapon) === true ||
        params.selfTags?.includes(DND35E_NATURAL_LIMB_KEY.MagicAll) === true ||
        (naturalLimbKey !== undefined &&
          (params.selfTags?.includes(buildNaturalLimbMagicTag(naturalLimbKey)) === true ||
            params.selfTags?.includes(buildNaturalLimbMagicTag(naturalLimbKey.split('#')[0]!)) === true));
      const isNonlivingNatural =
        params.selfTags?.includes(`${DND35E_TAG_PREFIX.Type}undead`) === true ||
        params.selfTags?.includes(`${DND35E_TAG_PREFIX.Type}construct`) === true;
      const extraNatBypassTags = (params.selfTags ?? [])
        .filter((t) => t.startsWith(DND35E_TAG_PREFIX.WeaponBypassPrefix))
        .map((t) => t.slice(DND35E_TAG_PREFIX.WeaponBypassPrefix.length))
        .filter((k) => !(k === DR_BYPASS_KEY.BrilliantEnergy && isNonlivingNatural));
      const natBypass =
        hasMagicNaturalTag || extraNatBypassTags.length > 0
          ? Array.from(
              new Set([
                natLimb?.damageType ?? 'slashing',
                ...(hasMagicNaturalTag ? [DR_BYPASS_KEY.Magic] : []),
                ...extraNatBypassTags
              ])
            )
          : [natLimb?.damageType ?? 'slashing'];

      strikes.push({
        index: strikes.length,
        label:
          natLimb?.name ?? entry.naturalWeaponId ?? (isPrimary ? 'Primary Natural Attack' : 'Secondary Natural Attack'),
        attackSource: entry.attackSource,
        handedness: strikeHandedness,
        isNaturalOrUnarmed: true,
        attackBonus: entry.attackBonus + natEffectiveAbilityDelta + strikeAttackMod,
        weaponDice: natLimb?.dice ?? '1d4',
        weaponDamageType: natLimb?.damageType ?? 'slashing',
        strDamageBonus: strDmg,
        doctrineDamageBonus: doctrineDmg,
        flatDamageBonus: params.flatDamageBonus + strikeDamageMod,
        critThreatMin: critMin,
        critMultiplier: natLimb?.critMultiplier ?? 2,
        bypassTags: natBypass,
        ...(natLimb?.riders !== undefined ? { onHitRiders: natLimb.riders } : {}),
        critThreatBreakdown,
        naturalWeaponId: entry.naturalWeaponId,
        reachFt: (natLimb?.reachFt ?? params.defaultNaturalReachFt ?? 5) + strikeNaturalReachBonus,
        strikesAdjacent: true,
        isProficient: true,
        ...(natLimb?.autoHit !== undefined ? { autoHit: natLimb.autoHit } : {}),
        ...(natLimb?.isTouchAttack !== undefined ? { isTouchAttack: natLimb.isTouchAttack } : {}),
        ...(natLimb?.dealsNoHpDamage !== undefined ? { dealsNoHpDamage: natLimb.dealsNoHpDamage } : {}),
        ...(natLimb?.isRanged !== undefined ? { isRanged: natLimb.isRanged } : {}),
        ...(natLimb?.rangeIncrementFt !== undefined ? { rangeIncrementFt: natLimb.rangeIncrementFt } : {}),
        ...(natLimb?.volleyPoolId !== undefined ? { volleyPoolId: natLimb.volleyPoolId } : {})
      });
    }
  }

  const extraNatAttackMods = (params.statModifiers ?? []).filter((m) => m.targetStat === 'extra_natural_attacks');
  if (extraNatAttackMods.length > 0 && filteredNaturals.length > 0) {
    const extraNatCount = Math.max(
      0,
      resolveTypedModifiers(extraNatAttackMods, {
        selfTags: params.selfTags,
        targetTags: params.targetTags
      })
    );
    const countByNaturalId: Record<string, number> = {};
    for (const nw of filteredNaturals) {
      countByNaturalId[nw.id] = (countByNaturalId[nw.id] ?? 0) + nw.count;
    }
    const pairedNaturalId = filteredNaturals.find((nw) => (countByNaturalId[nw.id] ?? 0) >= 2)?.id;
    const templateStrike = pairedNaturalId ? strikes.find((s) => s.naturalWeaponId === pairedNaturalId) : undefined;
    if (extraNatCount > 0 && templateStrike) {
      for (let extraIdx = 1; extraIdx <= extraNatCount; extraIdx++) {
        strikes.push({
          ...templateStrike,
          index: strikes.length,
          label: `${templateStrike.label} (Rapidstrike #${extraIdx})`,
          attackBonus: templateStrike.attackBonus - extraIdx * 5
        });
      }
    }
  }

  if (params.doctrine?.decisiveStrike === true && params.doctrine.totalDefense !== true && strikes.length > 0) {
    const primaryStrike = strikes[0]!;
    return {
      isPureNaturalRoutine,
      gripMode: params.resolvedWeapons.gripMode,
      occupiedLimbGroupIds: params.resolvedWeapons.occupiedLimbGroupIds,
      strikes: [
        {
          ...primaryStrike,
          index: 0,
          label: `${primaryStrike.label} [Decisive Strike 2x]`,
          damageMultiplier: DECISIVE_STRIKE_DAMAGE_MULTIPLIER
        }
      ]
    };
  }

  return {
    isPureNaturalRoutine,
    gripMode: params.resolvedWeapons.gripMode,
    occupiedLimbGroupIds: params.resolvedWeapons.occupiedLimbGroupIds,
    strikes
  };
}
