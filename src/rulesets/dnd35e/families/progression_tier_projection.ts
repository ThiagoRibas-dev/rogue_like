import type { MovementModes } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import {
  collectActiveAgeShiftFromStatuses,
  collectActiveLifeStageEffects
} from '../../../systems/lifecycle/age_stage.system.ts';
import { DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import { evaluateEffectBundle } from '../effect_bundle.ts';
import { scaleWeaponDamageDice } from '../equipment/weapon_scaling.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import type { AbilityId, CreatureSizeCategory, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import type {
  DnD35BreathWeaponMode,
  DnD35DamageReduction,
  DnD35ProgressionTier,
  DnD35RaceDefinition,
  NaturalWeaponDescriptor
} from '../types/dnd35e_system.types.ts';
import { resolveActiveProgressionTier } from './progression_tier_lookup.ts';

/** Cumulative, carry-forward-resolved view of a race's progression at a single tier (`tiers[0..tierIdx]`). */
export interface FoldedProgressionTier {
  readonly tier: DnD35ProgressionTier;
  readonly tierIdx: number;
  /** Cumulative ability score delta over Tier 0 base (`Σ abilityAdjustmentsStep[0..tierIdx]`). */
  readonly abilityDeltaFromBase: Readonly<Record<AbilityId, number>>;
  /** Total ability adjustment (`raceDef.abilityAdjustments + abilityDeltaFromBase`) for statblock synthesis. */
  readonly abilityAdjustments: Readonly<Record<AbilityId, number>>;
  /** Cumulative natural armor delta over Tier 0 base (`Σ naturalArmorBonusStep[0..tierIdx]`). */
  readonly naturalArmorDeltaFromBase: number;
  /** Total natural armor bonus (`raceDef.naturalArmorBonus + naturalArmorDeltaFromBase`). */
  readonly naturalArmorBonus: number;
  readonly sizeCategory: CreatureSizeCategory;
  readonly hitDice: number;
  readonly cr: number;
  readonly spellResistance?: number | undefined;
  readonly damageReduction?: DnD35DamageReduction | undefined;
  readonly innateCasterLevel?: number | undefined;
  readonly innateCastingClassId?: string | undefined;
  readonly breathDiceCount?: number | undefined;
  readonly frightfulPresence: boolean;
  readonly levelAdjustment: number | null;
  readonly movementModes: MovementModes;
  readonly naturalWeapons: ReadonlyArray<NaturalWeaponDescriptor>;
  readonly weaponBypassTags: ReadonlyArray<string>;
  readonly unlockedModifiers: ReadonlyArray<StatModifier>;
  readonly unlockedFeats: ReadonlyArray<string>;
  readonly unlockedTags: ReadonlyArray<string>;
  readonly unlockedBreathModes: ReadonlyArray<DnD35BreathWeaponMode>;
}

/** Resolved baseline (Horizon 2) and live effective (Horizon 3) progression tiers for an actor. */
export interface EffectiveProgressionTierResult {
  readonly baseline: DnD35ProgressionTier;
  readonly effective: FoldedProgressionTier;
  /** Signed tier-index shift applied by temporary Horizon-3 age effects (`0` when unshifted). */
  readonly offset: number;
}

const FOLD_CACHE = new WeakMap<DnD35RaceDefinition, Map<string, FoldedProgressionTier>>();

/** Standard Dragon natural reach: Bite uses tall reach (`10 ft` Large / `15 ft` Huge), limbs use long reach. */
export function resolveDragonNaturalWeaponWithReach(
  w: NaturalWeaponDescriptor,
  sizeCategory: CreatureSizeCategory
): NaturalWeaponDescriptor {
  if (w.reachFt !== undefined) {
    return w;
  }
  const metrics = SIZE_METRICS[sizeCategory];
  const defaultReach = w.naturalType === 'bite' ? metrics.naturalReachTallFt : metrics.naturalReachLongFt;
  return {
    ...w,
    reachFt: Math.max(5, defaultReach)
  };
}

/**
 * Pure, memoized SPOC folder for stepwise-diff `rhdProgression.tiers`.
 * Folds `tiers[0..targetIdx]`:
 * - Sums `abilityAdjustmentsStep` and `naturalArmorBonusStep`.
 * - Carries forward optional fields (`spellResistance`, `damageReduction`, `innateCasterLevel`,
 *   `innateCastingClassId`, `breathDiceCount`, `frightfulPresence`, `levelAdjustment`, `movementModes`,
 *   and `unlockedNaturalWeapons` merged by `id`) when omitted on subsequent tiers.
 * - Accumulates `unlockedBundles` from all tiers `0..targetIdx` with `sourcePath: race:<id>/tier:<tierId>/...`.
 *
 * @param raceDef Race definition containing `rhdProgression.tiers`.
 * @param tierId Target tier ID (e.g., `'wyrmling'`, `'adult'`, `'large'`).
 * @returns Folded snapshot, or `undefined` if `tierId` does not exist on `raceDef`.
 */
export function foldProgressionTierSnapshot(
  raceDef: DnD35RaceDefinition,
  tierId: string
): FoldedProgressionTier | undefined {
  let byTier = FOLD_CACHE.get(raceDef);
  if (byTier) {
    const cached = byTier.get(tierId);
    if (cached) return cached;
  }

  const tiers = raceDef.rhdProgression?.tiers ?? [];
  const targetIdx = tiers.findIndex((t) => t.tierId === tierId);
  if (targetIdx < 0) return undefined;

  let strDelta = 0;
  let dexDelta = 0;
  let conDelta = 0;
  let intDelta = 0;
  let wisDelta = 0;
  let chaDelta = 0;
  let naturalArmorDeltaFromBase = 0;

  let spellResistance: number | undefined;
  let damageReduction: DnD35DamageReduction | undefined;
  let innateCasterLevel: number | undefined;
  let innateCastingClassId: string | undefined;
  let breathDiceCount: number | undefined;
  let frightfulPresence = false;
  let levelAdjustment: number | null = raceDef.levelAdjustment ?? null;

  const baseMove: MovementModes = raceDef.movementModes ?? { land: raceDef.baseLandSpeedFt };
  let land = baseMove.land ?? raceDef.baseLandSpeedFt;
  let fly = baseMove.fly;
  let maneuverability = baseMove.maneuverability;
  let swim = baseMove.swim;
  let burrow = baseMove.burrow;
  let climb = baseMove.climb;

  const weaponMap = new Map<string, NaturalWeaponDescriptor>();
  for (const w of raceDef.naturalWeapons) {
    weaponMap.set(w.id, w);
  }

  const unlockedFeats: string[] = [];
  const unlockedTags: string[] = [];
  const unlockedModifiers: StatModifier[] = [];

  for (let i = 0; i <= targetIdx; i++) {
    const t = tiers[i]!;
    strDelta += t.abilityAdjustmentsStep.str;
    dexDelta += t.abilityAdjustmentsStep.dex;
    conDelta += t.abilityAdjustmentsStep.con;
    intDelta += t.abilityAdjustmentsStep.int;
    wisDelta += t.abilityAdjustmentsStep.wis;
    chaDelta += t.abilityAdjustmentsStep.cha;
    naturalArmorDeltaFromBase += t.naturalArmorBonusStep;

    if (t.spellResistance !== undefined) spellResistance = t.spellResistance;
    if (t.damageReduction !== undefined) damageReduction = t.damageReduction;
    if (t.innateCasterLevel !== undefined) innateCasterLevel = t.innateCasterLevel;
    if (t.innateCastingClassId !== undefined) innateCastingClassId = t.innateCastingClassId;
    if (t.breathDiceCount !== undefined) breathDiceCount = t.breathDiceCount;
    if (t.frightfulPresence !== undefined) frightfulPresence = t.frightfulPresence;
    if (t.levelAdjustment !== undefined) levelAdjustment = t.levelAdjustment;

    if (t.movementModes) {
      if (t.movementModes.land !== undefined) land = t.movementModes.land;
      if (t.movementModes.fly !== undefined) fly = t.movementModes.fly;
      if (t.movementModes.maneuverability !== undefined) maneuverability = t.movementModes.maneuverability;
      if (t.movementModes.swim !== undefined) swim = t.movementModes.swim;
      if (t.movementModes.burrow !== undefined) burrow = t.movementModes.burrow;
      if (t.movementModes.climb !== undefined) climb = t.movementModes.climb;
    }

    for (const unlocked of t.unlockedNaturalWeapons) {
      weaponMap.set(unlocked.id, unlocked);
    }

    for (const bundle of t.unlockedBundles ?? []) {
      const evalRes = evaluateEffectBundle(bundle, `race:${raceDef.id}/tier:${t.tierId}/${bundle.bundleId}`);
      unlockedFeats.push(...evalRes.grantedFeats);
      for (const vf of evalRes.virtualFeatGrants) unlockedFeats.push(vf.featId);
      unlockedTags.push(...evalRes.grantedTags);
      unlockedModifiers.push(...evalRes.statModifiers);
    }
  }

  const targetTier = tiers[targetIdx]!;
  const targetSize = targetTier.sizeCategory;

  const baseWeaponIds = new Set(raceDef.naturalWeapons.map((w) => w.id));
  const scaledWeapons: NaturalWeaponDescriptor[] = [];
  for (const [id, w] of weaponMap.entries()) {
    const isBase = baseWeaponIds.has(id);
    const scaledDice =
      isBase && targetSize !== raceDef.size
        ? scaleWeaponDamageDice(w.damageDice, raceDef.size, targetSize)
        : w.damageDice;
    scaledWeapons.push(resolveDragonNaturalWeaponWithReach({ ...w, damageDice: scaledDice }, targetSize));
  }

  const movementModes: MovementModes = {
    land,
    ...(fly !== undefined ? { fly } : {}),
    ...(maneuverability !== undefined ? { maneuverability } : {}),
    ...(swim !== undefined ? { swim } : {}),
    ...(burrow !== undefined ? { burrow } : {}),
    ...(climb !== undefined ? { climb } : {})
  };

  const baseAdj = raceDef.abilityAdjustments;
  const abilityDeltaFromBase: Readonly<Record<AbilityId, number>> = {
    str: strDelta,
    dex: dexDelta,
    con: conDelta,
    int: intDelta,
    wis: wisDelta,
    cha: chaDelta
  };
  const abilityAdjustments: Readonly<Record<AbilityId, number>> = {
    str: (baseAdj.str ?? 0) + strDelta,
    dex: (baseAdj.dex ?? 0) + dexDelta,
    con: (baseAdj.con ?? 0) + conDelta,
    int: (baseAdj.int ?? 0) + intDelta,
    wis: (baseAdj.wis ?? 0) + wisDelta,
    cha: (baseAdj.cha ?? 0) + chaDelta
  };

  const unlockedBreathModes = (raceDef.breathWeapons ?? []).filter((m) => targetTier.tierIndex >= m.minTierIndex);
  const baseBypass = (raceDef.weaponBypassTags ?? [raceDef.weaponDamageType ?? 'piercing']).filter(
    (tag) => tag !== DR_BYPASS_KEY.Magic
  );
  const weaponBypassTags =
    damageReduction !== undefined ? Array.from(new Set([...baseBypass, DR_BYPASS_KEY.Magic])) : baseBypass;

  const folded: FoldedProgressionTier = {
    tier: targetTier,
    tierIdx: targetIdx,
    abilityDeltaFromBase,
    abilityAdjustments,
    naturalArmorDeltaFromBase,
    naturalArmorBonus: (raceDef.naturalArmorBonus ?? 0) + naturalArmorDeltaFromBase,
    sizeCategory: targetSize,
    hitDice: targetTier.hitDice,
    cr: targetTier.cr,
    ...(spellResistance !== undefined ? { spellResistance } : {}),
    ...(damageReduction !== undefined ? { damageReduction } : {}),
    ...(innateCasterLevel !== undefined ? { innateCasterLevel } : {}),
    ...(innateCastingClassId !== undefined ? { innateCastingClassId } : {}),
    ...(breathDiceCount !== undefined ? { breathDiceCount } : {}),
    frightfulPresence,
    levelAdjustment,
    movementModes,
    naturalWeapons: scaledWeapons,
    weaponBypassTags,
    unlockedModifiers,
    unlockedFeats: Array.from(new Set(unlockedFeats)),
    unlockedTags: Array.from(new Set(unlockedTags)),
    unlockedBreathModes
  };

  if (!byTier) {
    byTier = new Map<string, FoldedProgressionTier>();
    FOLD_CACHE.set(raceDef, byTier);
  }
  byTier.set(tierId, folded);
  return folded;
}

/**
 * Resolves an actor's live effective progression tier by starting from the Horizon-2 baseline
 * (`resolveActiveProgressionTier`) and applying any temporary, reversible Horizon-3 age-shift
 * status effects (`ageStageOffset` and `ageYearsDelta` mapped via matching `LifeCycleComponent` stage IDs),
 * clamped strictly to `[0, tiers.length - 1]`. Never mutates `GameState` or `levelHistory`.
 */
export function resolveEffectiveProgressionTier(
  state: Readonly<GameState>,
  entityId: EntityId,
  dndData: Pick<DnD35EntityData, 'ageCategoryId' | 'tracks'>,
  raceDef: DnD35RaceDefinition | undefined,
  classesDict?: Readonly<Record<string, unknown>>
): EffectiveProgressionTierResult | undefined {
  const tiers = raceDef?.rhdProgression?.tiers;
  if (!raceDef || !tiers || tiers.length === 0) return undefined;

  const baseline = resolveActiveProgressionTier(dndData, raceDef, classesDict);
  if (!baseline) return undefined;

  const baseIdx = Math.max(
    0,
    tiers.findIndex((t) => t.tierId === baseline.tierId)
  );

  const lifeProj = collectActiveLifeStageEffects(state, entityId);
  let offset = 0;
  if (
    lifeProj !== undefined &&
    lifeProj.stageOffsetFromChronological !== undefined &&
    lifeProj.stageOffsetFromChronological !== 0 &&
    tiers.some((t) => t.tierId === lifeProj.stageId)
  ) {
    offset = lifeProj.stageOffsetFromChronological;
  } else {
    const statusShift = collectActiveAgeShiftFromStatuses(state, entityId);
    offset = statusShift.ageStageOffset;
  }

  const clampedIdx = Math.max(0, Math.min(tiers.length - 1, baseIdx + offset));
  const effectiveTier = tiers[clampedIdx]!;
  const effective = foldProgressionTierSnapshot(raceDef, effectiveTier.tierId);
  if (!effective) return undefined;

  return {
    baseline,
    effective,
    offset: clampedIdx - baseIdx
  };
}
