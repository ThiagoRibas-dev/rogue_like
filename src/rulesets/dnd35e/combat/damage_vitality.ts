import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { rng } from '../../../core/rng.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import { ComponentType, type StatusEffectsComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import {
  DND35E_DAMAGE_MODE_TAG,
  DND35E_ENERGY_BYPASS_TAG,
  DND35E_IMMUNITY_KEY,
  DR_BYPASS_KEY,
  hasBypassTag,
  normalizeBypassTag
} from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { dndFloor } from '../math/multipliers.ts';
import type {
  DamageReductionRule,
  DnD35DamageType,
  DnD35EntityData,
  SaveType,
  VitalityStatus
} from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35IncomingDamageMultiplier } from '../types/system/effect_system.types.ts';

/** HP threshold at which a living creature dies in D&D 3.5e (`-10`). */
export const DND35E_DEATH_HP_THRESHOLD = -10;

/** Single-hit lethal damage threshold that triggers a DC 15 Massive Damage Fortitude save (`50`). */
export const MASSIVE_DAMAGE_THRESHOLD = 50;

/** Vulnerability damage multiplier (`1.5x`, floored). */
const VULNERABILITY_MULTIPLIER = 1.5;

/** Stabilization percentage chance per round when Dying (`10%`). */
const DYING_STABILIZATION_PERCENT = 10;

/** Hardness threshold ignored by Adamantine weapons (`< 20`). */
const ADAMANTINE_BYPASS_HARDNESS_MAX = 20;

/** Physical weapon damage types subject to Damage Reduction (`DR`). */
export const PHYSICAL_DAMAGE_TYPES: ReadonlyArray<DnD35DamageType> = ['bludgeoning', 'piercing', 'slashing'];

/**
 * Checks whether an incoming physical attack's bypass tags satisfy a defender's
 * `DamageReductionRule` (`DR X / bypassTags`).
 * Note: `DR X / -` (`bypassTags.length === 0` or `['-']`) is unbypassable.
 *
 * @param rule Defender's `DamageReductionRule`.
 * @param attackBypassTags Tags carried by the incoming attack (e.g. `['bludgeoning', 'magic']`).
 * @returns True if the attack bypasses DR completely.
 */
export function doesAttackBypassDR(rule: DamageReductionRule, attackBypassTags: ReadonlyArray<string>): boolean {
  if (hasBypassTag(attackBypassTags, DR_BYPASS_KEY.All)) {
    return true;
  }
  if (rule.bypassTags.length === 0 || rule.bypassTags.includes(DR_BYPASS_KEY.None)) {
    return false;
  }
  const normalizedAttackTags = new Set(attackBypassTags.map(normalizeBypassTag));
  if (rule.requireAllTags === true) {
    return rule.bypassTags.every((t) => normalizedAttackTags.has(normalizeBypassTag(t)));
  }
  return rule.bypassTags.some((t) => normalizedAttackTags.has(normalizeBypassTag(t)));
}

/**
 * Resolves an actor's effective highest Damage Reduction across permanent `damageReduction`
 * and active `temporaryDamageReductions`.
 *
 * @param dndData Effective actor ruleset data.
 * @returns Highest active `DamageReductionRule` or `undefined` if none apply.
 */
export function resolveEffectiveDamageReductionWithSource(dndData: {
  readonly damageReduction?: DamageReductionRule | undefined;
  readonly temporaryDamageReductions?:
    | ReadonlyArray<{
        readonly sourcePath?: string | undefined;
        readonly amount: number;
        readonly bypassTags: ReadonlyArray<string>;
        readonly requireAllTags?: boolean | undefined;
        readonly remainingAbsorb?: number | undefined;
      }>
    | undefined;
}): { readonly rule: DamageReductionRule; readonly sourcePath?: string | undefined } | undefined {
  let best: { readonly rule: DamageReductionRule; readonly sourcePath?: string | undefined } | undefined =
    dndData.damageReduction ? { rule: dndData.damageReduction } : undefined;
  for (const temp of dndData.temporaryDamageReductions ?? []) {
    if (temp.amount <= 0) continue;
    if (temp.remainingAbsorb !== undefined && temp.remainingAbsorb <= 0) continue;
    const cappedAmount = temp.remainingAbsorb !== undefined ? Math.min(temp.amount, temp.remainingAbsorb) : temp.amount;
    if (!best || cappedAmount >= best.rule.amount) {
      best = {
        rule: {
          amount: cappedAmount,
          bypassTags: temp.bypassTags,
          ...(temp.requireAllTags !== undefined ? { requireAllTags: temp.requireAllTags } : {})
        },
        ...(temp.sourcePath !== undefined ? { sourcePath: temp.sourcePath } : {})
      };
    }
  }
  return best;
}

export function resolveEffectiveDamageReduction(dndData: {
  readonly damageReduction?: DamageReductionRule | undefined;
  readonly temporaryDamageReductions?:
    | ReadonlyArray<{
        readonly sourcePath?: string | undefined;
        readonly amount: number;
        readonly bypassTags: ReadonlyArray<string>;
        readonly requireAllTags?: boolean | undefined;
        readonly remainingAbsorb?: number | undefined;
      }>
    | undefined;
}): DamageReductionRule | undefined {
  return resolveEffectiveDamageReductionWithSource(dndData)?.rule;
}

/**
 * Collects all active `DnD35IncomingDamageMultiplier` rules on `entityId`, merging
 * permanent/template multipliers (`dndData.incomingDamageMultipliers`) with multipliers
 * carried by active, non-suspended spell status effects (`spellDef.effectBundle.incomingDamageMultipliers`
 * and matching `stat_bundle` units), filtering out any rule whose `selfTagsAll` requirement
 * is not satisfied by `selfTags`.
 *
 * @param state Current immutable GameState.
 * @param entityId Subject actor entity ID.
 * @param dndData Actor's `DnD35EntityData`.
 * @param selfTags Active semantic tags projected for the actor.
 * @param sysContent Optional loaded D&D 3.5e system content (resolved from `state.campaign` if omitted).
 * @returns Active incoming damage multiplier rules satisfied by the actor's current tags/stances.
 */
export function collectActorIncomingDamageMultipliers(
  state: Readonly<GameState>,
  entityId: EntityId,
  dndData: Readonly<DnD35EntityData>,
  selfTags: ReadonlyArray<string>,
  sysContent?: Readonly<DnD35SystemContent>
): ReadonlyArray<DnD35IncomingDamageMultiplier> {
  const selfTagSet = new Set<string>(selfTags);
  const resolvedSys = sysContent ?? getDnD35SystemContent(state.campaign) ?? undefined;
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;

  // Enrich selfTagSet with active non-suspended status tags & modal spell stance tags so callers
  // outside `dnd35e_dag_adapter` (such as `saving_throw_resolver`) evaluate `selfTagsAll` identically.
  const activeNonSuspendedEffects =
    statusComp && statusComp.activeEffects.length > 0
      ? (() => {
          const suspendedStatusSets = collectSuspendedStatusSets(statusComp.activeEffects);
          return statusComp.activeEffects.filter((eff) => {
            if (eff.duration <= 0 && eff.isPermanent !== true) return false;
            const sDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
            return !isStatusEffectSuspended(eff, sDef, suspendedStatusSets);
          });
        })()
      : [];

  for (const eff of activeNonSuspendedEffects) {
    for (const tag of eff.grantedTags ?? []) {
      selfTagSet.add(tag);
    }
    if (eff.modalSpellId && eff.activeModeId && resolvedSys?.spells) {
      const modalSpell = resolvedSys.spells[eff.modalSpellId];
      const modalAbilities = [
        ...(modalSpell?.effectBundle?.activatedAbilities ?? []),
        ...(modalSpell?.effectUnits ?? []).flatMap((u) =>
          u.type === 'stat_bundle' ? u.effectBundle.activatedAbilities : []
        )
      ];
      const activeAbility = modalAbilities.find((a) => a.abilityId === eff.activeModeId);
      if (activeAbility?.toggleGroup) {
        selfTagSet.add(`stance:${activeAbility.toggleGroup}:${activeAbility.abilityId}`);
      }
      if (activeAbility?.grantsSelfTag) {
        selfTagSet.add(activeAbility.grantsSelfTag);
      }
    }
  }

  const results: DnD35IncomingDamageMultiplier[] = [];
  const pushIfMatching = (rule: DnD35IncomingDamageMultiplier): void => {
    if (rule.selfTagsAll && rule.selfTagsAll.length > 0) {
      if (!rule.selfTagsAll.every((tag) => selfTagSet.has(tag))) return;
    }
    results.push(rule);
  };

  for (const baseRule of dndData.incomingDamageMultipliers ?? []) {
    pushIfMatching({
      effectTagsAny: [...baseRule.effectTagsAny],
      ...(baseRule.effectTagsAll !== undefined ? { effectTagsAll: [...baseRule.effectTagsAll] } : {}),
      ...(baseRule.effectTagsNone !== undefined ? { effectTagsNone: [...baseRule.effectTagsNone] } : {}),
      ...(baseRule.selfTagsAll !== undefined ? { selfTagsAll: [...baseRule.selfTagsAll] } : {}),
      multiplier: baseRule.multiplier,
      ...(baseRule.zeroOnSuccessfulRefHalf !== undefined
        ? { zeroOnSuccessfulRefHalf: baseRule.zeroOnSuccessfulRefHalf }
        : {})
    });
  }

  if (resolvedSys?.spells && activeNonSuspendedEffects.length > 0) {
    const seenSpellIds = new Set<string>();
    const enrichedSelfTags = Array.from(selfTagSet);
    for (const eff of activeNonSuspendedEffects) {
      const bareSpellId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
      const firstSegSpellId = bareSpellId.includes(':') ? bareSpellId.split(':')[0]! : bareSpellId;
      const spellDef =
        resolvedSys.spells[eff.effectId] ??
        resolvedSys.spells[bareSpellId] ??
        resolvedSys.spells[firstSegSpellId] ??
        (eff.modalSpellId !== undefined ? resolvedSys.spells[eff.modalSpellId] : undefined);
      if (!spellDef || seenSpellIds.has(spellDef.id)) continue;
      seenSpellIds.add(spellDef.id);

      for (const rule of spellDef.effectBundle?.incomingDamageMultipliers ?? []) {
        pushIfMatching(rule);
      }
      for (const unit of spellDef.effectUnits ?? []) {
        if (unit.type !== 'stat_bundle') continue;
        if (
          unit.condition &&
          !matchesEntityTagCondition(unit.condition, enrichedSelfTags, undefined, enrichedSelfTags)
        ) {
          continue;
        }
        for (const rule of unit.effectBundle.incomingDamageMultipliers ?? []) {
          pushIfMatching(rule);
        }
      }
    }
  }

  return results;
}

/**
 * Returns `true` when any active incoming damage multiplier rule sets `zeroOnSuccessfulRefHalf: true`
 * (PHB *Fire Shield* p. 230 RAW) and matches the incoming effect's semantic tags.
 * Normalizes `descriptor:<elem>` and `damage_type:<elem>` tags to bare `<elem>` tokens for matching.
 *
 * @param multipliers Active incoming damage multiplier rules (pre-filtered by bearer stances/self-tags).
 * @param effectTags Semantic tags carried by the incoming effect (e.g. `['cold', 'descriptor:cold', 'spell']`).
 * @returns True if a successful Reflex save for half damage reduces damage to `0`.
 */
export function hasZeroDamageOnSuccessfulRefHalf(
  multipliers: ReadonlyArray<{
    readonly effectTagsAny: ReadonlyArray<string>;
    readonly effectTagsAll?: ReadonlyArray<string> | undefined;
    readonly effectTagsNone?: ReadonlyArray<string> | undefined;
    readonly zeroOnSuccessfulRefHalf?: boolean | undefined;
  }>,
  effectTags: ReadonlyArray<string>
): boolean {
  if (multipliers.length === 0 || effectTags.length === 0) return false;
  const tagSet = new Set<string>(effectTags);
  for (const tag of effectTags) {
    if (tag.startsWith('descriptor:')) {
      tagSet.add(tag.slice('descriptor:'.length));
    } else if (tag.startsWith('damage_type:')) {
      tagSet.add(tag.slice('damage_type:'.length));
    }
  }
  for (const rule of multipliers) {
    if (rule.zeroOnSuccessfulRefHalf !== true) continue;
    const matchesAny = rule.effectTagsAny.some((tag) => tagSet.has(tag));
    if (!matchesAny) continue;
    const matchesAll = !rule.effectTagsAll || rule.effectTagsAll.every((tag) => tagSet.has(tag));
    if (!matchesAll) continue;
    const matchesNone = !rule.effectTagsNone || rule.effectTagsNone.every((tag) => !tagSet.has(tag));
    if (!matchesNone) continue;
    return true;
  }
  return false;
}

/**
 * Mitigates an incoming damage instance through D&D 3.5e Immunity, Vulnerability (`+50%`),
 * Damage Reduction (`DR`), Energy Resistance, and Object Hardness:
 * - **Crucial SRD Rule**: If `DR` reduces physical damage to `0`, `suppressSecondaryInjuryRiders`
 *   is set to `true` (automatically preventing poison, disease, or stun riders on that hit).
 *
 * @param options Incoming damage and defender mitigation profile.
 * @returns `{ finalDamage: number, drAbsorbed: number, resistanceAbsorbed: number, suppressSecondaryInjuryRiders: boolean }`.
 */
export function mitigateIncomingDamage(options: {
  readonly rawDamage: number;
  readonly damageType: DnD35DamageType;
  readonly attackBypassTags: ReadonlyArray<string>;
  readonly damageReduction?: DamageReductionRule;
  readonly energyResistance?: Readonly<Record<string, number>>;
  readonly energyResistanceCap?: number | undefined;
  readonly energyAbsorptionAvailable?: number | undefined;
  readonly immunities?: ReadonlyArray<string>;
  readonly vulnerabilities?: ReadonlyArray<string>;
  readonly defenderSelfTags?: ReadonlyArray<string> | undefined;
  readonly incomingDamageMultipliers?:
    | ReadonlyArray<{
        readonly effectTagsAny: ReadonlyArray<string>;
        readonly effectTagsAll?: ReadonlyArray<string> | undefined;
        readonly effectTagsNone?: ReadonlyArray<string> | undefined;
        readonly selfTagsAll?: ReadonlyArray<string> | undefined;
        readonly multiplier: number;
        readonly zeroOnSuccessfulRefHalf?: boolean | undefined;
      }>
    | undefined;
  readonly objectHardness?: number;
}): {
  readonly finalDamage: number;
  readonly drAbsorbed: number;
  readonly resistanceAbsorbed: number;
  readonly absorptionAbsorbed: number;
  readonly suppressSecondaryInjuryRiders: boolean;
} {
  if (options.rawDamage <= 0) {
    return {
      finalDamage: 0,
      drAbsorbed: 0,
      resistanceAbsorbed: 0,
      absorptionAbsorbed: 0,
      suppressSecondaryInjuryRiders: true
    };
  }

  const isNonlethalAttack =
    options.attackBypassTags.includes(DND35E_IMMUNITY_KEY.Nonlethal) ||
    options.attackBypassTags.includes(DND35E_DAMAGE_MODE_TAG.Nonlethal);
  if (isNonlethalAttack && options.immunities?.includes(DND35E_IMMUNITY_KEY.Nonlethal) === true) {
    return {
      finalDamage: 0,
      drAbsorbed: 0,
      resistanceAbsorbed: options.rawDamage,
      absorptionAbsorbed: 0,
      suppressSecondaryInjuryRiders: true
    };
  }

  if (options.immunities?.includes(options.damageType) === true) {
    if (options.attackBypassTags.includes(DND35E_ENERGY_BYPASS_TAG.EnergyImmunityHalf)) {
      const halfDamage = dndFloor(options.rawDamage / 2);
      return {
        finalDamage: halfDamage,
        drAbsorbed: 0,
        resistanceAbsorbed: options.rawDamage - halfDamage,
        absorptionAbsorbed: 0,
        suppressSecondaryInjuryRiders: halfDamage <= 0
      };
    }
    return {
      finalDamage: 0,
      drAbsorbed: 0,
      resistanceAbsorbed: options.rawDamage,
      absorptionAbsorbed: 0,
      suppressSecondaryInjuryRiders: true
    };
  }

  let workingDamage = options.rawDamage;
  if (options.vulnerabilities?.includes(options.damageType) === true) {
    workingDamage = dndFloor(workingDamage * VULNERABILITY_MULTIPLIER);
  }
  const isPhysical = PHYSICAL_DAMAGE_TYPES.includes(options.damageType);
  const effectiveAttackTags = new Set<string>([
    ...options.attackBypassTags,
    options.damageType,
    ...(isPhysical ? ['physical'] : [])
  ]);
  const defenderSelfTagSet =
    options.defenderSelfTags !== undefined ? new Set<string>(options.defenderSelfTags) : undefined;
  for (const multRule of options.incomingDamageMultipliers ?? []) {
    if (defenderSelfTagSet !== undefined && multRule.selfTagsAll && multRule.selfTagsAll.length > 0) {
      if (!multRule.selfTagsAll.every((tag) => defenderSelfTagSet.has(tag))) continue;
    }
    const matchesAny = multRule.effectTagsAny.some((tag) => effectiveAttackTags.has(tag));
    if (!matchesAny) continue;
    const matchesAll = !multRule.effectTagsAll || multRule.effectTagsAll.every((tag) => effectiveAttackTags.has(tag));
    if (!matchesAll) continue;
    const matchesNone =
      !multRule.effectTagsNone || multRule.effectTagsNone.every((tag) => !effectiveAttackTags.has(tag));
    if (!matchesNone) continue;
    workingDamage = dndFloor(workingDamage * multRule.multiplier);
    if (workingDamage <= 0) {
      return {
        finalDamage: 0,
        drAbsorbed: 0,
        resistanceAbsorbed: options.rawDamage,
        absorptionAbsorbed: 0,
        suppressSecondaryInjuryRiders: true
      };
    }
  }

  let drAbsorbed = 0;
  let suppressSecondaryInjuryRiders = false;

  const DR_REDUCE_TAG_PREFIX = 'dr_reduce:';
  let drReductionAmount = 0;
  for (const tag of options.attackBypassTags) {
    if (!tag.startsWith(DR_REDUCE_TAG_PREFIX)) continue;
    const parsed = Number(tag.slice(DR_REDUCE_TAG_PREFIX.length));
    if (!Number.isNaN(parsed) && parsed > 0) {
      drReductionAmount += parsed;
    }
  }

  if (isPhysical && options.damageReduction !== undefined && options.damageReduction.amount > 0) {
    const bypassed = doesAttackBypassDR(options.damageReduction, options.attackBypassTags);
    if (!bypassed) {
      const effectiveDrAmount = Math.max(0, options.damageReduction.amount - drReductionAmount);
      drAbsorbed = Math.min(workingDamage, effectiveDrAmount);
      workingDamage -= drAbsorbed;
      if (workingDamage <= 0) {
        suppressSecondaryInjuryRiders = true;
      }
    }
  }

  let absorptionAbsorbed = 0;
  let resistanceAbsorbed = 0;
  const rawResistAmount = options.energyResistance?.[options.damageType] ?? 0;
  const resistAmount =
    options.energyResistanceCap !== undefined
      ? Math.min(rawResistAmount, Math.max(0, options.energyResistanceCap))
      : rawResistAmount;
  const bypassesEnergyResist = options.attackBypassTags.includes(DND35E_ENERGY_BYPASS_TAG.EnergyResistance);
  if (!isPhysical && !bypassesEnergyResist) {
    if (options.energyAbsorptionAvailable !== undefined && options.energyAbsorptionAvailable > 0 && workingDamage > 0) {
      absorptionAbsorbed = Math.min(workingDamage, options.energyAbsorptionAvailable);
      workingDamage -= absorptionAbsorbed;
    }
    if (resistAmount > 0 && workingDamage > 0) {
      resistanceAbsorbed = Math.min(workingDamage, resistAmount);
      workingDamage -= resistanceAbsorbed;
    }
  }

  if (options.objectHardness !== undefined && options.objectHardness > 0) {
    const bypassAllHardness = hasBypassTag(options.attackBypassTags, DR_BYPASS_KEY.All);
    const adamantineBypass =
      (hasBypassTag(options.attackBypassTags, DR_BYPASS_KEY.Adamantine) ||
        hasBypassTag(options.attackBypassTags, DR_BYPASS_KEY.Hardness20)) &&
      options.objectHardness < ADAMANTINE_BYPASS_HARDNESS_MAX;
    if (!bypassAllHardness && !adamantineBypass) {
      const effectiveHardness = Math.max(0, options.objectHardness - drReductionAmount);
      workingDamage = Math.max(0, workingDamage - effectiveHardness);
    }
  }

  return {
    finalDamage: Math.max(0, workingDamage),
    drAbsorbed,
    resistanceAbsorbed,
    absorptionAbsorbed,
    suppressSecondaryInjuryRiders
  };
}

/**
 * Evaluates a creature's `VitalityStatus` given its current HP, nonlethal damage,
 * stability flag, whether `CON === null` (Undead/Constructs), and its resolved `deathHpThreshold`.
 * - Undead and Constructs (`conIsNull === true`) are destroyed immediately at `0 HP`.
 * - Living creatures are `disabled` at `0 HP`, `dying`/`stable` while `deathHpThreshold < currentHp < 0`,
 *   and `dead` at `<= deathHpThreshold` (baseline `-10`, modifiable via `'death_hp_threshold'` StatModifiers).
 * - When `hp > 0`, `nonlethalDamage === hp` causes `staggered`, and `nonlethalDamage > hp` causes `unconscious` (`disabled` / knocked out).
 *
 * @param currentHp Current hit points.
 * @param nonlethalDamage Current nonlethal damage total.
 * @param isStable Whether a dying creature has stabilized.
 * @param conIsNull True if the entity has `CON: null` (Undead/Construct).
 * @param deathHpThreshold Effective death HP threshold (defaults to `DND35E_DEATH_HP_THRESHOLD`).
 * @returns Resolved `VitalityStatus` and whether the entity is unconscious.
 */
export function evaluateVitalityStatus(
  currentHp: number,
  nonlethalDamage: number,
  isStable: boolean,
  conIsNull = false,
  deathHpThreshold = DND35E_DEATH_HP_THRESHOLD,
  options?: {
    readonly suppressDeathThreshold?: boolean | undefined;
    readonly hasDiehard?: boolean | undefined;
    readonly consciousWhileStableNegativeHp?: boolean | undefined;
  }
): {
  readonly status: VitalityStatus;
  readonly isUnconscious: boolean;
  readonly triggersMassiveDamageCheck: boolean;
} {
  const suppressDeath = options?.suppressDeathThreshold === true;
  const hasDiehard = options?.hasDiehard === true;
  const isConsciousWhileStable = options?.consciousWhileStableNegativeHp === true;

  if (conIsNull) {
    if (currentHp <= 0 && suppressDeath) {
      return {
        status: hasDiehard ? 'disabled' : 'dying',
        isUnconscious: !hasDiehard,
        triggersMassiveDamageCheck: false
      };
    }
    return {
      status: currentHp <= 0 ? 'dead' : 'healthy',
      isUnconscious: currentHp <= 0,
      triggersMassiveDamageCheck: false
    };
  }

  if (currentHp <= deathHpThreshold) {
    if (suppressDeath) {
      return {
        status: hasDiehard ? 'disabled' : 'dying',
        isUnconscious: !hasDiehard,
        triggersMassiveDamageCheck: false
      };
    }
    return { status: 'dead', isUnconscious: true, triggersMassiveDamageCheck: false };
  }
  if (currentHp < 0) {
    if (hasDiehard || (isStable && isConsciousWhileStable)) {
      return { status: 'disabled', isUnconscious: false, triggersMassiveDamageCheck: false };
    }
    return {
      status: isStable ? 'stable' : 'dying',
      isUnconscious: true,
      triggersMassiveDamageCheck: false
    };
  }
  if (currentHp === 0) {
    return { status: 'disabled', isUnconscious: false, triggersMassiveDamageCheck: false };
  }
  if (nonlethalDamage > currentHp) {
    return { status: 'disabled', isUnconscious: true, triggersMassiveDamageCheck: false };
  }
  if (nonlethalDamage === currentHp) {
    return { status: 'staggered', isUnconscious: false, triggersMassiveDamageCheck: false };
  }
  return { status: 'healthy', isUnconscious: false, triggersMassiveDamageCheck: false };
}

/**
 * Rolls the per-round `10%` stabilization check for a Dying creature (`deathHpThreshold < currentHp < 0`).
 * On failure, the creature loses `1 HP` (potentially reaching `deathHpThreshold` and dying).
 *
 * @param currentHp Current negative HP.
 * @param forcedPercentRoll Optional deterministic `1..100` roll override.
 * @param deathHpThreshold Effective death HP threshold (defaults to `DND35E_DEATH_HP_THRESHOLD`).
 * @returns `{ nextHp: number, isStable: boolean, isDead: boolean }`.
 */
export function rollDyingStabilization(
  currentHp: number,
  forcedPercentRoll?: number,
  deathHpThreshold = DND35E_DEATH_HP_THRESHOLD
): {
  readonly nextHp: number;
  readonly isStable: boolean;
  readonly isDead: boolean;
} {
  const roll = forcedPercentRoll !== undefined ? forcedPercentRoll : Math.floor(rng.getUniform() * 100) + 1;
  if (roll <= DYING_STABILIZATION_PERCENT) {
    return {
      nextHp: currentHp,
      isStable: true,
      isDead: false
    };
  }

  const nextHp = currentHp - 1;
  return {
    nextHp,
    isStable: false,
    isDead: nextHp <= deathHpThreshold
  };
}

/**
 * Resolves a `Fortitude`, `Reflex`, or `Will` Saving Throw with natural 1 / 20 automatic
 * failure/success bounds and `Evasion` / `Improved Evasion` damage scaling.
 *
 * @param options Save parameters.
 * @returns `{ success: boolean, naturalRoll: number, total: number, damageMultiplier: 0 | 0.5 | 1 }`.
 */
export function resolveSavingThrow(options: {
  readonly saveType: SaveType;
  readonly baseSave: number;
  readonly abilityModifier: number;
  readonly miscBonus?: number;
  readonly dc: number;
  readonly isReflexHalfDamageEffect?: boolean;
  readonly evasionTier?: 'none' | 'evasion' | 'improved_evasion';
  readonly isFortOrWillPartialEffect?: boolean;
  readonly hasMettle?: boolean;
  readonly forcedNaturalRoll?: number;
}): {
  readonly success: boolean;
  readonly naturalRoll: number;
  readonly total: number;
  readonly damageMultiplier: 0 | 0.5 | 1;
} {
  const totalMod = options.baseSave + options.abilityModifier + (options.miscBonus ?? 0);
  const d20 = rollD20('save', totalMod, options.forcedNaturalRoll);
  const success = !d20.isAutoFailure && (d20.isAutoSuccess || d20.total >= options.dc);

  const evasion = options.evasionTier ?? 'none';
  let damageMultiplier: 0 | 0.5 | 1 = success ? 0.5 : 1;

  if (options.saveType === 'ref' && options.isReflexHalfDamageEffect === true) {
    if (success) {
      damageMultiplier = evasion === 'none' ? 0.5 : 0;
    } else {
      damageMultiplier = evasion === 'improved_evasion' ? 0.5 : 1;
    }
  } else if (
    (options.saveType === 'fort' || options.saveType === 'will') &&
    options.isFortOrWillPartialEffect === true
  ) {
    damageMultiplier = success ? (options.hasMettle === true ? 0 : 0.5) : 1;
  } else {
    damageMultiplier = success ? 0 : 1;
  }

  return {
    success,
    naturalRoll: d20.naturalRoll,
    total: d20.total,
    damageMultiplier
  };
}

/**
 * Absorbs incoming damage into D&D 3.5e Temporary Hit Points before real Hit Points are reduced
 * (SRD Injury & Death: temporary hit points are lost first, leaving real HP intact).
 *
 * @param currentTempHp Actor's current Temporary Hit Points pool.
 * @param incomingDamage Post-mitigation incoming damage points.
 * @returns Absorbed temporary HP amount, remaining `tempHp`, and overflow damage to real HP.
 */
export function absorbDamageIntoTempHp(
  currentTempHp: number,
  incomingDamage: number
): {
  readonly absorbed: number;
  readonly remainingTempHp: number;
  readonly overflowDamage: number;
} {
  const safeTemp = Math.max(0, Math.floor(currentTempHp));
  const safeDmg = Math.max(0, Math.floor(incomingDamage));
  const absorbed = Math.min(safeTemp, safeDmg);
  return {
    absorbed,
    remainingTempHp: safeTemp - absorbed,
    overflowDamage: safeDmg - absorbed
  };
}
