import type {
  AbilityId,
  AbilityScoresRecord,
  CreatureSizeCategory,
  HitDieTrack,
  OriginLayer,
  SaveType,
  StatModifier,
  StatQueryContext,
  StatResolutionBreakdown
} from '../types/dnd35e.types.ts';
import { classifyModifierOriginLayer, getModifierSourcePath } from './provenance.ts';

/** Input parameters for the 4-Stage Sub-Stat Topological DAG evaluation. */
export interface DnD35ActorStatDAGInput {
  readonly baseSize: CreatureSizeCategory;
  readonly rawAbilities: AbilityScoresRecord;
  readonly tracks: ReadonlyArray<HitDieTrack>;
  readonly baseNaturalArmor?: number | undefined;
  readonly naturalArmorDelta?: number | undefined;
  readonly stripNaturalArmor?: boolean | undefined;
  readonly armorBonus?: number | undefined;
  readonly shieldBonus?: number | undefined;
  readonly maxDexBonus?: number | undefined;
  readonly baseSpeed?: number | undefined;
  readonly baseMovementSpeeds?:
    Readonly<Partial<Record<'land' | 'fly' | 'swim' | 'climb' | 'burrow', number | undefined>>> | undefined;
  readonly baseMaxHp?: number | undefined;
  readonly babEqualsCharacterLevel?: boolean | undefined;
  readonly isIncorporeal?: boolean | undefined;
  readonly hasUncannyDodge?: boolean | undefined;
  readonly saveAbilityOverrides?: Readonly<Partial<Record<SaveType, AbilityId>>> | undefined;
  readonly allowFlyInMediumArmorOrLoad?: boolean | undefined;
  readonly swimSpeedStepUp?: boolean | undefined;
  readonly halveMovementSpeed?: boolean | undefined;
  readonly movementSpeedMultiplier?: number | undefined;
  readonly movementSpeedFromLandMultipliers?:
    Readonly<Partial<Record<'fly' | 'swim' | 'climb' | 'burrow', number>>> | undefined;
  readonly statModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly context?: StatQueryContext | undefined;
}

/**
 * Partitioned buckets of modifiers for the 4-Stage Topological DAG.
 */
export interface PartitionedDAGModifiers {
  readonly modsByStat: Readonly<Record<string, ReadonlyArray<StatModifier>>>;
  readonly naExtraMods: ReadonlyArray<StatModifier>;
  readonly wornArmorExtraMods: ReadonlyArray<StatModifier>;
  readonly wornShieldExtraMods: ReadonlyArray<StatModifier>;
  readonly rawStandaloneAcMods: ReadonlyArray<StatModifier>;
}

/** Canonical save target-stat alias map normalizing legacy/prefixed keys to `'fort' | 'ref' | 'will' | 'saves'`. */
const SAVE_TARGET_ALIAS_MAP: Readonly<Record<string, string>> = {
  save_fort: 'fort',
  'save:fort': 'fort',
  save_ref: 'ref',
  save_reflex: 'ref',
  'save:ref': 'ref',
  save_will: 'will',
  'save:will': 'will',
  save_all: 'saves',
  saves_all: 'saves',
  save_fear: 'saves',
  'save:all': 'saves',
  saving_throw: 'saves'
};

/** Default effect tags auto-attached to bare `save_fear` modifiers lacking an explicit `effectTagsAny`. */
export const FEAR_SAVE_EFFECT_TAGS: ReadonlyArray<string> = ['fear', 'descriptor:fear'];

/**
 * Normalizes a modifier's `targetStat` save alias (e.g., `save_all`, `save_fort`, `save:will`, `save_fear`)
 * to its canonical DAG bucket key (`'fort'`, `'ref'`, `'will'`, or `'saves'`).
 * Returns `rawStat` unchanged for non-save stat keys.
 *
 * @param rawStat Raw `StatModifier.targetStat` string.
 * @returns Canonicalized save target stat or the original `rawStat`.
 */
export function normalizeSaveTargetStat(rawStat: string): string {
  return SAVE_TARGET_ALIAS_MAP[rawStat] ?? rawStat;
}

/** Canonical non-save stat alias map normalizing ability/AC aliases to their DAG bucket keys. */
const NON_SAVE_ALIAS_MAP: Readonly<Record<string, string>> = {
  'ability:str': 'str',
  'ability:dex': 'dex',
  'ability:con': 'con',
  'ability:int': 'int',
  'ability:wis': 'wis',
  'ability:cha': 'cha',
  ac_deflection: 'ac',
  ac_insight: 'ac'
};

/**
 * Single-pass $O(N)$ bucket partitioning of allModifiers across all DAG stages.
 *
 * @param allModifiers Input StatModifier array.
 * @returns PartitionedDAGModifiers.
 */
export function partitionDAGModifiers(allModifiers: ReadonlyArray<StatModifier>): PartitionedDAGModifiers {
  const modsByStat: Record<string, StatModifier[]> = {};
  const naExtraMods: StatModifier[] = [];
  const wornArmorExtraMods: StatModifier[] = [];
  const wornShieldExtraMods: StatModifier[] = [];
  const rawStandaloneAcMods: StatModifier[] = [];

  for (const rawMod of allModifiers) {
    let m = rawMod;
    if (rawMod.targetStat === 'save_fear' && !rawMod.condition?.effectTagsAny) {
      m = {
        ...rawMod,
        condition: {
          ...(rawMod.condition ?? {}),
          effectTagsAny: FEAR_SAVE_EFFECT_TAGS
        }
      };
    } else if (rawMod.targetStat === 'ac_deflection' && rawMod.bonusType === 'untyped') {
      m = { ...rawMod, bonusType: 'deflection' };
    } else if (rawMod.targetStat === 'ac_insight' && rawMod.bonusType === 'untyped') {
      m = { ...rawMod, bonusType: 'insight' };
    }

    const normalizedSave = normalizeSaveTargetStat(m.targetStat);
    const canonicalStat =
      normalizedSave !== m.targetStat
        ? normalizedSave
        : (NON_SAVE_ALIAS_MAP[m.targetStat] ??
          (m.targetStat.startsWith('skill:') ? m.targetStat.slice(6) : m.targetStat));
    const statBucket = modsByStat[canonicalStat];
    if (statBucket !== undefined) {
      statBucket.push(m);
    } else {
      modsByStat[canonicalStat] = [m];
    }
    if (canonicalStat !== m.targetStat) {
      const rawBucket = modsByStat[m.targetStat];
      if (rawBucket !== undefined) rawBucket.push(m);
      else modsByStat[m.targetStat] = [m];
    }

    if (m.targetStat === 'natural_armor' || m.bonusType === 'natural_armor_enhancement') {
      naExtraMods.push(m);
    }

    if (
      m.targetStat === 'worn_armor_bonus' ||
      (m.targetStat === 'armor' && (m.origin === 'mundane' || m.sourceId === 'armor')) ||
      m.bonusType === 'armor_enhancement'
    ) {
      wornArmorExtraMods.push(m);
    }

    if (
      m.targetStat === 'worn_shield_bonus' ||
      (m.targetStat === 'shield' && (m.origin === 'mundane' || m.sourceId === 'shield')) ||
      m.bonusType === 'shield_enhancement'
    ) {
      wornShieldExtraMods.push(m);
    }

    if (canonicalStat === 'ac') {
      const isCompoundEnhancement =
        m.bonusType === 'armor_enhancement' ||
        m.bonusType === 'shield_enhancement' ||
        m.bonusType === 'natural_armor_enhancement';
      const isMundaneArmor = m.bonusType === 'armor' && (m.origin === 'mundane' || m.sourceId === 'armor');
      const isMundaneShield = m.bonusType === 'shield' && (m.origin === 'mundane' || m.sourceId === 'shield');
      const isNaturalArmor = m.bonusType === 'natural_armor';

      if (!isCompoundEnhancement && !isMundaneArmor && !isMundaneShield && !isNaturalArmor) {
        rawStandaloneAcMods.push(canonicalStat !== m.targetStat ? { ...m, targetStat: 'ac' } : m);
      }
    }
  }

  return {
    modsByStat,
    naExtraMods,
    wornArmorExtraMods,
    wornShieldExtraMods,
    rawStandaloneAcMods
  };
}

/**
 * Emits a Stage 4 synthetic AC modifier representing the resolved Stage 3 compound defense sub-stat
 * (`'natural_armor'`, `'worn_armor_bonus'`, or `'worn_shield_bonus'`), preserving the primary winning
 * `sourcePath` and any `effectTags` (such as `'force'`) from Stage 3 active modifiers.
 *
 * @param breakdown Stage 3 StatResolutionBreakdown.
 * @param bonusType Emitted Stage 4 bonusType.
 * @param sourceId Emitted Stage 4 sourceId.
 * @param fallbackSourcePath Fallback provenance path.
 * @param origin Emitted modifier origin.
 * @returns Synthetic Stage 4 StatModifier.
 */
export function buildStage3CompoundEmittedModifier(
  breakdown: StatResolutionBreakdown,
  bonusType: 'natural_armor' | 'armor' | 'shield',
  sourceId: 'natural_armor_substat' | 'worn_armor_substat' | 'worn_shield_substat',
  fallbackSourcePath: string,
  origin: 'ex' | 'mundane'
): StatModifier {
  const primaryWinner =
    breakdown.activeModifiers.find((m) => m.bonusType === 'form_override') ??
    breakdown.activeModifiers.find((m) => m.bonusType === 'base') ??
    breakdown.activeModifiers[0];

  const resolvedSourcePath = primaryWinner !== undefined ? getModifierSourcePath(primaryWinner) : fallbackSourcePath;

  const collectedEffectTags = new Set<string>();
  for (const activeMod of breakdown.activeModifiers) {
    if (activeMod.effectTags !== undefined) {
      for (const tag of activeMod.effectTags) {
        collectedEffectTags.add(tag);
      }
    }
  }

  return {
    targetStat: 'ac',
    value: breakdown.total,
    bonusType,
    sourceId,
    sourcePath: resolvedSourcePath,
    origin,
    ...(collectedEffectTags.size > 0 ? { effectTags: Array.from(collectedEffectTags) } : {})
  };
}

/**
 * Refines a Stage 4 AC `StatResolutionBreakdown` by replacing any active Stage 3 compound sub-stat
 * modifier's single-bucket `OriginLayer` entry with its multi-layer Stage 3 `byOriginLayer` breakdown.
 *
 * @param resolution Stage 4 AC resolution breakdown.
 * @param substatBreakdowns Stage 3 compound sub-stat breakdowns.
 * @returns Refined StatResolutionBreakdown.
 */
export function refineStage4AcBreakdownOriginLayers(
  resolution: StatResolutionBreakdown,
  substatBreakdowns: Readonly<Record<string, StatResolutionBreakdown>>
): StatResolutionBreakdown {
  let needsRefinement = false;
  for (const mod of resolution.activeModifiers) {
    if (substatBreakdowns[mod.sourceId] !== undefined) {
      needsRefinement = true;
      break;
    }
  }
  if (!needsRefinement) {
    return resolution;
  }

  const nextByOriginLayer: Record<OriginLayer, number> = {
    ...resolution.byOriginLayer
  };

  for (const mod of resolution.activeModifiers) {
    const subBreakdown = substatBreakdowns[mod.sourceId];
    if (subBreakdown !== undefined) {
      const assignedLayer = classifyModifierOriginLayer(mod);
      nextByOriginLayer[assignedLayer] -= mod.value;
      for (const [layerKey, amount] of Object.entries(subBreakdown.byOriginLayer)) {
        nextByOriginLayer[layerKey as OriginLayer] += amount;
      }
    }
  }

  return {
    ...resolution,
    byOriginLayer: nextByOriginLayer
  };
}

/** SRD Haste maximum speed multiplier (enhancement bonus capped at doubling normal speed). */
export const HASTE_SPEED_CAP_MULTIPLIER = 2;

/**
 * Computes the effective additive speed bonus from a resolved speed breakdown, enforcing the SRD
 * Haste enhancement cap (`<= normalSpeed`) whenever `hasteActive` is true.
 *
 * @param baseSpeed Actor baseline speed (in energy units or tactical feet).
 * @param speedBreakdown Resolved typed modifier breakdown across speed target aliases.
 * @param hasteActive Whether the actor currently has `effect:haste_active`.
 * @returns Effective additive speed bonus after Haste enhancement capping.
 */
export function computeHasteCappedSpeedBonus(
  baseSpeed: number,
  speedBreakdown: StatResolutionBreakdown,
  hasteActive: boolean
): number {
  let bonus = speedBreakdown.total;
  if (!hasteActive || bonus <= 0) {
    return bonus;
  }
  const nonEnhancementBonus = speedBreakdown.activeModifiers
    .filter((m) => m.bonusType !== 'enhancement')
    .reduce((sum, m) => sum + m.value, 0);
  const normalSpeed = Math.max(0, baseSpeed + nonEnhancementBonus);
  const maxHasteGain = Math.max(0, normalSpeed * (HASTE_SPEED_CAP_MULTIPLIER - 1));
  const enhancementOverCap = speedBreakdown.activeModifiers
    .filter((m) => m.bonusType === 'enhancement' && m.value > maxHasteGain)
    .reduce((maxExcess, m) => Math.max(maxExcess, m.value - maxHasteGain), 0);
  if (enhancementOverCap > 0) {
    bonus -= enhancementOverCap;
  }
  return bonus;
}
