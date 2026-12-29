import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ResourcePoolComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { combineAbstractMultipliers } from '../math/multipliers.ts';
import {
  DISTRACTED_FLANKED_STATUS_ID,
  removeStatusEffectById,
  syncSpatialFlankingGraph
} from '../spatial/flanking_graph.ts';
import {
  DND35E_FEATURE_TAG,
  DND35E_RULE_KEY,
  DND35E_SCALING_POOL_KEY,
  DND35E_STATUS_TAG,
  DND35E_TAG_PREFIX,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { getPoolActionDescriptor } from './pool_action_descriptors.ts';
import { resolveEffectiveDomainLevel } from '../progression.ts';
import type { AbilityId, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35RuleOverrideEntry, DnD35SmiteProfile, DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Canonical status ID applied when Paladin's Smite Evil pool is armed. */
export const SMITE_EVIL_ACTIVE_STATUS_ID = 'pool_smite_evil_active';

/** Sentinel duration (`99`) for Distracting Attack so it lasts until cleared at attacker's next turn start. */
const DISTRACTING_ATTACK_SENTINEL_DURATION = 99;

/** Minimum distance moved in feet (`10 ft`) qualifying an attack as a Charge / post-move rush. */
export const CHARGE_MOVEMENT_MIN_FT = 10;

/** Whirling Frenzy attack roll penalty across all strikes in the round (`-2`). */
export const WHIRLING_FRENZY_ATTACK_PENALTY = -2;

const WHIRLING_FRENZY_STR_BASE = 4;
const WHIRLING_FRENZY_STR_GREATER = 6;
const WHIRLING_FRENZY_STR_MIGHTY = 8;
const WHIRLING_FRENZY_DODGE_BASE = 2;
const WHIRLING_FRENZY_DODGE_GREATER = 3;
const WHIRLING_FRENZY_DODGE_MIGHTY = 4;

/**
 * Collects independent abstract damage multiplier factors active on a mounted charge:
 * - The weapon's declarative `weaponStats.mountedChargeDamageMultiplier` (e.g., `2` on a lance, PHB p. 118 RAW),
 * - The highest active `SpiritedChargeMultiplier` rule override (e.g., `2` from *Spirited Charge*).
 * Pass the returned array (plus any other strike multiplier factors) into `combineAbstractMultipliers`.
 */
export function collectMountedChargeDamageMultipliers(
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> | undefined,
  selfTags: ReadonlyArray<string>,
  strikeMountedChargeDamageMultiplier?: number
): ReadonlyArray<number> {
  if (!selfTags.includes('mounted:true')) return [];
  const factors: number[] = [];
  if (strikeMountedChargeDamageMultiplier !== undefined && strikeMountedChargeDamageMultiplier > 1) {
    factors.push(strikeMountedChargeDamageMultiplier);
  }
  let bestOverrideMult = 1;
  for (const r of ruleOverrides ?? []) {
    if (r.ruleKey !== DND35E_RULE_KEY.SpiritedChargeMultiplier) continue;
    if (r.condition && !matchesEntityTagCondition(r.condition, undefined, undefined, selfTags)) continue;
    const val = typeof r.value === 'number' ? r.value : r.value === true ? 2 : 1;
    if (val > bestOverrideMult) bestOverrideMult = val;
  }
  if (bestOverrideMult > 1) {
    factors.push(bestOverrideMult);
  }
  return factors;
}

/**
 * Resolves the combined mounted charge damage multiplier using the canonical SRD
 * `combineAbstractMultipliers` combinator (PHB p. 118 & p. 304).
 */
export function resolveMountedChargeDamageMultiplier(
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> | undefined,
  selfTags: ReadonlyArray<string>,
  strikeMountedChargeDamageMultiplier?: number
): number {
  return combineAbstractMultipliers(
    collectMountedChargeDamageMultipliers(ruleOverrides, selfTags, strikeMountedChargeDamageMultiplier)
  );
}

/** Resolved Smite & Charging Smite attack/damage context for a single strike. */
export interface SmiteStrikeContext {
  readonly isSmiteAttempt: boolean;
  readonly isChargingSmiteAttack: boolean;
  readonly smiteTargetWasEvil: boolean;
  readonly smiteTargetMatched: boolean;
  readonly smiteAttackBonus: number;
  readonly smiteDamageBonus: number;
  readonly doubleBonusDamageOnNat20WithoutConfirm: boolean;
  readonly rerollIncorporealMissChance: boolean;
  readonly activeProfile?: DnD35SmiteProfile | undefined;
}

/** Collects all declarative `DnD35SmiteProfile`s from an actor's active class features, domains, feats, and templates. */
export function collectActiveSmiteProfiles(
  attackerData: DnD35EntityData,
  sysContent?: DnD35SystemContent | null
): ReadonlyArray<DnD35SmiteProfile> {
  const collected: DnD35SmiteProfile[] = [];
  const seenIds = new Set<string>();
  const pushProfile = (profile: DnD35SmiteProfile | undefined): void => {
    if (!profile || seenIds.has(profile.smiteId)) return;
    seenIds.add(profile.smiteId);
    collected.push(profile);
  };

  if (sysContent) {
    const activeFeatures = new Set(attackerData.activeClassFeatures ?? []);
    const suppressedIds = attackerData.suppressedBundleIds ?? [];
    const tradedDomains = attackerData.tradedDomainPowers ?? [];
    for (const track of attackerData.tracks ?? []) {
      const cls = sysContent.classes[track.trackId];
      if (!cls) continue;
      for (const [fid, detail] of Object.entries(cls.featureDetails ?? {})) {
        if (activeFeatures.size > 0 && !activeFeatures.has(fid)) continue;
        pushProfile(detail.smiteProfile);
        if (
          getPoolActionDescriptor(detail.resourcePool?.poolAction)?.isSmiteAction &&
          detail.resourcePool?.poolAction?.kind === 'arm_smite'
        ) {
          pushProfile(detail.resourcePool.poolAction.smiteProfile);
        }
      }
    }
    for (const domId of attackerData.domains ?? []) {
      if (tradedDomains.includes(domId) || suppressedIds.includes(domId)) continue;
      const domDef = sysContent.domains[domId];
      const bundle = domDef?.grantedPowerBundle;
      if (bundle && suppressedIds.includes(bundle.bundleId)) continue;
      pushProfile(bundle?.smiteProfile);
      const rp = domDef?.resourcePool ?? bundle?.resourcePool;
      if (getPoolActionDescriptor(rp?.poolAction)?.isSmiteAction && rp?.poolAction?.kind === 'arm_smite') {
        pushProfile(rp.poolAction.smiteProfile);
      }
    }
    for (const featId of attackerData.feats ?? []) {
      const featDef = sysContent.feats[featId];
      if (!featDef) continue;
      pushProfile(featDef.effectBundle?.smiteProfile);
      const featAction = featDef.effectBundle?.resourcePool?.poolAction;
      if (getPoolActionDescriptor(featAction)?.isSmiteAction && featAction?.kind === 'arm_smite') {
        pushProfile(featAction.smiteProfile);
      }
    }
    for (const tplId of attackerData.appliedTemplateIds ?? []) {
      if (suppressedIds.includes(tplId)) continue;
      const tplDef = sysContent.templates?.[tplId];
      if (!tplDef) continue;
      for (const sq of tplDef.specialQualityBundles ?? []) {
        if (suppressedIds.includes(sq.bundleId)) continue;
        pushProfile(sq.smiteProfile);
        if (
          getPoolActionDescriptor(sq.resourcePool?.poolAction)?.isSmiteAction &&
          sq.resourcePool?.poolAction?.kind === 'arm_smite'
        ) {
          pushProfile(sq.resourcePool.poolAction.smiteProfile);
        }
      }
    }
  }

  return collected;
}

/**
 * Resolves any armed declarative Smite (`DnD35SmiteProfile`) and/or Charging Smite (`trait:charging_smite`)
 * context for the current melee strike:
 * - Evaluates `profile.targetCondition` via `matchesEntityTagCondition`.
 * - Grants `+fixedAttackBonus` (if specified) or `+max(0, attackAbilityMod)` to attack and scaling level/HD bonus damage against valid targets.
 * - Supports `doubleBonusDamageOnNat20WithoutConfirm`, `rerollIncorporealMissChance`, and Charge damage multipliers.
 */
export function resolveSmiteAndChargeContext(params: {
  readonly attackerData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerChaMod: number;
  readonly isChargeAttack: boolean;
  readonly abilityModifiers?: Readonly<Record<AbilityId, number>> | undefined;
  readonly sysContent?: DnD35SystemContent | null | undefined;
  readonly ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry> | undefined;
}): SmiteStrikeContext {
  const { attackerData, attackerSelfTags, defenderSelfTags, attackerChaMod, isChargeAttack } = params;
  const profiles = collectActiveSmiteProfiles(attackerData, params.sysContent);
  const activeProfile = profiles.find((p) => attackerSelfTags.includes(`status:${p.armedStatusId}`));

  if (!activeProfile) {
    return {
      isSmiteAttempt: false,
      isChargingSmiteAttack: false,
      smiteTargetWasEvil: false,
      smiteTargetMatched: false,
      smiteAttackBonus: 0,
      smiteDamageBonus: 0,
      doubleBonusDamageOnNat20WithoutConfirm: false,
      rerollIncorporealMissChance: false
    };
  }

  const smiteTargetMatched = activeProfile.targetCondition
    ? matchesEntityTagCondition(activeProfile.targetCondition, defenderSelfTags, undefined, attackerSelfTags)
    : true;
  const hasChargingSmite =
    activeProfile.chargeMultiplierTag !== undefined &&
    (attackerSelfTags.includes(activeProfile.chargeMultiplierTag) ||
      attackerSelfTags.includes(DND35E_FEATURE_TAG.ChargingSmite));
  const isChargingSmiteAttack = isChargeAttack && hasChargingSmite;

  if (!smiteTargetMatched) {
    return {
      isSmiteAttempt: true,
      isChargingSmiteAttack,
      smiteTargetWasEvil: false,
      smiteTargetMatched: false,
      smiteAttackBonus: 0,
      smiteDamageBonus: 0,
      doubleBonusDamageOnNat20WithoutConfirm: activeProfile.doubleBonusDamageOnNat20WithoutConfirm,
      rerollIncorporealMissChance: activeProfile.rerollIncorporealMissChance,
      activeProfile
    };
  }

  let baseDmgBonus = 1;
  if (activeProfile.damageScalingSource === 'scaling_pool') {
    const key = activeProfile.damageScalingId ?? 'smite_evil_damage_level';
    const scalingPoolVal = attackerData.scalingPools?.[key];
    baseDmgBonus = Math.max(1, scalingPoolVal ?? 1);
  } else if (activeProfile.damageScalingSource === 'class_level') {
    const clsId = activeProfile.damageScalingId;
    const clsLevels = clsId
      ? (attackerData.tracks ?? []).filter((t) => t.trackId === clsId).reduce((sum, t) => sum + t.levels, 0)
      : 0;
    baseDmgBonus = Math.max(1, clsLevels);
  } else if (activeProfile.damageScalingSource === 'domain_level') {
    baseDmgBonus = resolveEffectiveDomainLevel(attackerData, params.sysContent, {
      ...(activeProfile.damageScalingId !== undefined ? { domainId: activeProfile.damageScalingId } : {}),
      ...(params.ruleOverrides !== undefined ? { ruleOverrides: params.ruleOverrides } : {})
    });
  } else {
    baseDmgBonus = Math.max(
      1,
      (attackerData.tracks ?? []).reduce((sum, t) => sum + t.levels, 0)
    );
  }
  if (activeProfile.damageMaxCap !== undefined) {
    baseDmgBonus = Math.min(activeProfile.damageMaxCap, baseDmgBonus);
  }

  const abMod =
    params.abilityModifiers?.[activeProfile.attackAbility] ??
    (activeProfile.attackAbility === 'cha' ? attackerChaMod : 0);
  const chargeMult = isChargingSmiteAttack ? (activeProfile.chargeDamageMultiplier ?? 3) : 1;
  const smiteAttackBonus =
    activeProfile.fixedAttackBonus !== undefined ? activeProfile.fixedAttackBonus : Math.max(0, abMod);

  return {
    isSmiteAttempt: true,
    isChargingSmiteAttack,
    smiteTargetWasEvil: smiteTargetMatched,
    smiteTargetMatched: true,
    smiteAttackBonus,
    smiteDamageBonus: baseDmgBonus * chargeMult,
    doubleBonusDamageOnNat20WithoutConfirm: activeProfile.doubleBonusDamageOnNat20WithoutConfirm,
    rerollIncorporealMissChance: activeProfile.rerollIncorporealMissChance,
    activeProfile
  };
}

/**
 * Resolves the actor's Sneak Attack d6 dice count declaratively from `scalingPools.sneak_attack_dice`
 * (falling back to feature tag count when no scalingPool was hydrated).
 */
export function resolveSneakAttackDiceCount(
  attackerData: DnD35EntityData,
  attackerSelfTags: ReadonlyArray<string>,
  statModifiers?: ReadonlyArray<StatModifier>
): number {
  const poolDice = attackerData.scalingPools?.[DND35E_SCALING_POOL_KEY.SneakAttackDice] ?? 0;
  const baseDice =
    poolDice > 0 ? poolDice : attackerSelfTags.filter((t) => t.startsWith(DND35E_FEATURE_TAG.SneakAttackPrefix)).length;
  const modDice = statModifiers
    ? resolveTypedModifiers(
        statModifiers.filter((m) => m.targetStat === DND35E_SCALING_POOL_KEY.SneakAttackDice),
        { selfTags: attackerSelfTags }
      )
    : 0;
  return baseDice + Math.max(0, modDice);
}

/**
 * Resolves Sneak Attack & **Penetrating Strike** (`trait:penetrating_strike`) precision damage dice on hit:
 * - Eligible if `isFlanking` OR (`isTargetDeniedDex` when not negated by Uncanny Dodge).
 * - Normal targets (`!targetImmuneToCrits`): rolls `${sneakAttackDice}d6` precision damage.
 * - Crit-immune targets when **flanked** by an attacker with `trait:penetrating_strike`:
 *   rolls `floor(sneakAttackDice / 2)d6` precision damage (`Dungeonscape p. 13`).
 */
export function resolvePrecisionDamageOnHit(params: {
  readonly sneakAttackDice: number;
  readonly isFlanking: boolean;
  readonly isTargetDeniedDex: boolean;
  readonly targetImmuneToCrits: boolean;
  readonly fortificationNegated: boolean;
  readonly concealmentMissChance: number;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly targetSelfTags?: ReadonlyArray<string> | undefined;
  readonly sacrificedSneakDice?: number | undefined;
}): {
  readonly damage: number;
  readonly diceUsed: number;
  readonly usedPenetratingStrike: boolean;
  readonly sneakAttackQualified: boolean;
} {
  const {
    sneakAttackDice,
    isFlanking,
    isTargetDeniedDex,
    targetImmuneToCrits,
    fortificationNegated,
    concealmentMissChance,
    attackerSelfTags,
    targetSelfTags,
    sacrificedSneakDice
  } = params;

  if (sneakAttackDice <= 0 || concealmentMissChance > 0) {
    return { damage: 0, diceUsed: 0, usedPenetratingStrike: false, sneakAttackQualified: false };
  }

  if (!isFlanking && !isTargetDeniedDex) {
    return { damage: 0, diceUsed: 0, usedPenetratingStrike: false, sneakAttackQualified: false };
  }

  const hasPenetratingStrike =
    attackerSelfTags.includes(DND35E_TRAIT_TAG.PenetratingStrike) ||
    attackerSelfTags.includes(DND35E_FEATURE_TAG.PenetratingStrike);

  const hasCritImmuneBypass =
    targetImmuneToCrits &&
    !fortificationNegated &&
    targetSelfTags !== undefined &&
    targetSelfTags.length > 0 &&
    attackerSelfTags.some((tag) => {
      if (!tag.startsWith(DND35E_TAG_PREFIX.SneakBypassCritImmunePrefix)) return false;
      const bypassTag = tag.slice(DND35E_TAG_PREFIX.SneakBypassCritImmunePrefix.length);
      return targetSelfTags.includes(bypassTag);
    });

  const sacrifice = Math.max(0, Math.floor(sacrificedSneakDice ?? 0));
  if ((targetImmuneToCrits || fortificationNegated) && !hasCritImmuneBypass) {
    if (isFlanking && hasPenetratingStrike) {
      const halfDice = Math.floor(sneakAttackDice / 2);
      if (halfDice <= 0) {
        return { damage: 0, diceUsed: 0, usedPenetratingStrike: false, sneakAttackQualified: false };
      }
      const effectiveDice = Math.max(0, halfDice - sacrifice);
      if (effectiveDice <= 0) {
        return { damage: 0, diceUsed: 0, usedPenetratingStrike: true, sneakAttackQualified: true };
      }
      const roll = evaluateDiceExpression(`${effectiveDice}d6`);
      return {
        damage: Math.max(0, roll.total),
        diceUsed: effectiveDice,
        usedPenetratingStrike: true,
        sneakAttackQualified: true
      };
    }
    return { damage: 0, diceUsed: 0, usedPenetratingStrike: false, sneakAttackQualified: false };
  }

  const effectiveDice = Math.max(0, sneakAttackDice - sacrifice);
  if (effectiveDice <= 0) {
    return { damage: 0, diceUsed: 0, usedPenetratingStrike: false, sneakAttackQualified: true };
  }
  const roll = evaluateDiceExpression(`${effectiveDice}d6`);
  return {
    damage: Math.max(0, roll.total),
    diceUsed: effectiveDice,
    usedPenetratingStrike: false,
    sneakAttackQualified: true
  };
}

/**
 * Applies post-strike state updates for milestone ACFs:
 * 1. Consumes `pool_smite_evil_active` status effect; if Charging Smite missed, refunds 1 `smite_evil` pool charge.
 * 2. Applies `distracted_flanked` to defender on hit when attacker has `trait:distracting_attack`, updating the Relational Flanking Graph.
 * 3. Applies `decisive_strike_aoo_active` to attacker when executing Decisive Strike so AoOs before next turn deal `2x` damage.
 */
export function finalizeStrikeAcfStateUpdates(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly hit: boolean;
  readonly smiteCtx: SmiteStrikeContext;
  readonly isDecisiveStrike: boolean;
}): GameState {
  let runningState = params.state;
  const { attackerId, defenderId, attackerSelfTags, hit, smiteCtx, isDecisiveStrike } = params;

  if (smiteCtx.isSmiteAttempt && smiteCtx.activeProfile) {
    const profile = smiteCtx.activeProfile;
    runningState = removeStatusEffectById(runningState, attackerId, profile.armedStatusId);
    const shouldRefund =
      (smiteCtx.isChargingSmiteAttack || profile.refundOnMissOrInvalidCharge) && (!hit || !smiteCtx.smiteTargetMatched);
    if (shouldRefund) {
      const poolComp = getComponent(runningState, attackerId, ComponentType.ResourcePool) as
        ResourcePoolComponent | undefined;
      const smiteEntry = poolComp?.pools[profile.poolId];
      if (poolComp && smiteEntry && smiteEntry.current < smiteEntry.max) {
        runningState = addComponent(runningState, attackerId, {
          ...poolComp,
          pools: {
            ...poolComp.pools,
            [profile.poolId]: {
              ...smiteEntry,
              current: Math.min(smiteEntry.max, smiteEntry.current + 1)
            }
          }
        });
        runningState = addMessage(
          runningState,
          `[${profile.name}] Strike did not land on a valid target — ${profile.name} attempt is not expended!`,
          MessageLogCategory.System
        );
      }
    }
  }

  if (isDecisiveStrike) {
    runningState = applyStatusEffect(runningState, attackerId, 'decisive_strike_aoo_active', 1, attackerId);
  }

  if (
    hit &&
    (attackerSelfTags.includes(DND35E_TRAIT_TAG.DistractingAttack) ||
      attackerSelfTags.includes(DND35E_FEATURE_TAG.DistractingAttack))
  ) {
    runningState = applyStatusEffect(
      runningState,
      defenderId,
      DISTRACTED_FLANKED_STATUS_ID,
      DISTRACTING_ATTACK_SENTINEL_DURATION,
      attackerId
    );
    runningState = syncSpatialFlankingGraph(runningState);
    runningState = addMessage(
      runningState,
      '[Distracting Attack] Target is off-balance and treated as flanked until your next turn!',
      MessageLogCategory.CombatHit
    );
  }

  return runningState;
}

/**
 * Emits D&D 3.5e `StatModifier`s for active **Whirling Frenzy** (`UA p. 66`) or **Rage** (`PHB p. 25`),
 * scaling with `greater` / `mighty` traits and checking live activation flags (`doctrine.whirlingFrenzy`,
 * `status:pool_whirling_frenzy_active`, or `status:rage_active`).
 */
export function collectRageAndFrenzyModifiers(
  selfTags: ReadonlyArray<string>,
  doctrine?: TacticalDoctrineComponent
): ReadonlyArray<StatModifier> {
  const mods: StatModifier[] = [];
  const whirlingActive =
    doctrine?.whirlingFrenzy === true ||
    selfTags.includes(DND35E_STATUS_TAG.PoolWhirlingFrenzyActive) ||
    selfTags.includes(DND35E_STATUS_TAG.WhirlingFrenzyActive);

  if (whirlingActive) {
    const isMighty =
      selfTags.includes(DND35E_TRAIT_TAG.MightyWhirlingFrenzy) || selfTags.includes(DND35E_TRAIT_TAG.MightyRage);
    const isGreater =
      !isMighty &&
      (selfTags.includes(DND35E_TRAIT_TAG.GreaterWhirlingFrenzy) || selfTags.includes(DND35E_TRAIT_TAG.GreaterRage));
    const strVal = isMighty
      ? WHIRLING_FRENZY_STR_MIGHTY
      : isGreater
        ? WHIRLING_FRENZY_STR_GREATER
        : WHIRLING_FRENZY_STR_BASE;
    const dodgeVal = isMighty
      ? WHIRLING_FRENZY_DODGE_MIGHTY
      : isGreater
        ? WHIRLING_FRENZY_DODGE_GREATER
        : WHIRLING_FRENZY_DODGE_BASE;

    mods.push(
      {
        targetStat: 'str',
        value: strVal,
        bonusType: 'untyped',
        sourceId: 'whirling_frenzy_str',
        sourcePath: 'stance:whirling_frenzy/str',
        origin: 'ex'
      },
      {
        targetStat: 'ac',
        value: dodgeVal,
        bonusType: 'dodge',
        sourceId: 'whirling_frenzy_ac',
        sourcePath: 'stance:whirling_frenzy/ac',
        origin: 'ex'
      },
      {
        targetStat: 'ref',
        value: dodgeVal,
        bonusType: 'dodge',
        sourceId: 'whirling_frenzy_ref',
        sourcePath: 'stance:whirling_frenzy/ref',
        origin: 'ex'
      },
      {
        targetStat: 'attack',
        value: WHIRLING_FRENZY_ATTACK_PENALTY,
        bonusType: 'untyped',
        sourceId: 'whirling_frenzy_attack',
        sourcePath: 'stance:whirling_frenzy/attack',
        origin: 'ex'
      },
      {
        targetStat: 'extra_full_bab_attacks',
        value: 1,
        bonusType: 'untyped',
        sourceId: 'whirling_frenzy_extra_attack',
        sourcePath: 'stance:whirling_frenzy/extra_attack',
        origin: 'ex'
      }
    );
    return mods;
  }

  return mods;
}
