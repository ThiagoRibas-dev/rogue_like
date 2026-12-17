import type { MovementModes, StatusEffectsComponent } from '../../../types/components.types.ts';
import { DND35E_BREATH_KEY } from '../constants/protocol_keys.constants.ts';
import { evaluateEffectBundle } from '../effect_bundle.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import type {
  AbilityScoresRecord,
  CreatureSizeCategory,
  DnD35DamageType,
  DnD35EntityData,
  HitDieTrack,
  StatModifier
} from '../types/dnd35e.types.ts';
import { DnD35DamageTypeSchema } from '../types/system/base_system.types.ts';
import type {
  DnD35BreathWeaponMode,
  DnD35CreatureTypeEngine,
  DnD35ProgressionTier,
  DnD35RaceDefinition,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Canonical pool ID prefix for synthesized Dragon breath weapon modes. */
export const BREATH_WEAPON_POOL_PREFIX = 'breath_weapon:';

/** Resolved breath weapon mode combining racial/age-tier modes and active spell-granted breath modes. */
export interface ResolvedActorBreathMode extends DnD35BreathWeaponMode {
  readonly dcOverride?: number | undefined;
  readonly usagePoolId?: string | undefined;
}

function collectStatusGrantedBreathModes(statusComp?: StatusEffectsComponent): ReadonlyArray<ResolvedActorBreathMode> {
  if (!statusComp) return [];
  const granted: ResolvedActorBreathMode[] = [];
  for (const eff of statusComp.activeEffects) {
    if (eff.duration <= 0 || !eff.grantedBreathModes || eff.grantedBreathModes.length === 0) continue;
    for (const gm of eff.grantedBreathModes) {
      const parsedDamageTypes: DnD35DamageType[] = [];
      for (const dt of gm.damageTypes) {
        const parsed = DnD35DamageTypeSchema.safeParse(dt);
        if (parsed.success) {
          parsedDamageTypes.push(parsed.data);
        }
      }
      granted.push({
        modeId: gm.modeId,
        name: gm.name,
        effectKind: parsedDamageTypes.length > 0 ? 'damage' : 'condition',
        shape: gm.shape,
        baseRangeFt: gm.baseRangeFt,
        damageTypes: parsedDamageTypes,
        dieType: gm.dieType,
        ...(gm.diceCountOverride !== undefined ? { diceCountOverride: gm.diceCountOverride } : {}),
        saveType: gm.saveType,
        saveEffect: gm.saveEffect,
        rechargeDice: gm.rechargeDice ?? '1d4',
        minTierIndex: 1,
        dcBase: 10,
        dcAbility: 'con',
        durationAddTierIndex: false,
        excludesNaturalWeaponIds: [],
        grantedTags: [],
        ...(gm.applyConditionId !== undefined ? { applyConditionId: gm.applyConditionId } : {}),
        ...(gm.conditionDurationDice !== undefined ? { conditionDurationDice: gm.conditionDurationDice } : {}),
        ...(gm.dcOverride !== undefined ? { dcOverride: gm.dcOverride } : {}),
        ...(gm.usagePoolId !== undefined ? { usagePoolId: gm.usagePoolId } : {})
      });
    }
  }
  return granted;
}

function mergeBreathModes(
  racialModes: ReadonlyArray<ResolvedActorBreathMode>,
  statusModes: ReadonlyArray<ResolvedActorBreathMode>
): ReadonlyArray<ResolvedActorBreathMode> {
  if (statusModes.length === 0) return racialModes;
  if (racialModes.length === 0) return statusModes;
  const seen = new Set(racialModes.map((m) => m.modeId));
  const merged = [...racialModes];
  for (const sm of statusModes) {
    if (!seen.has(sm.modeId)) {
      seen.add(sm.modeId);
      merged.push(sm);
    }
  }
  return merged;
}

/**
 * Looks up a creature's declarative breath weapon modes (`race.breathWeapons`, legacy `race.breathWeapon`,
 * and any active spell-granted breath modes in `statusComp`) filtered to modes unlocked at the creature's age tier.
 */
export function resolveActorBreathWeaponModes(
  dndData: Pick<DnD35EntityData, 'raceId' | 'ageCategoryId' | 'tracks' | 'suppressedBundleIds'>,
  sysContent?: DnD35SystemContent | null,
  statusComp?: StatusEffectsComponent
): {
  readonly modes: ReadonlyArray<ResolvedActorBreathMode>;
  readonly currentTierIndex: number;
  readonly tierBreathDiceCount?: number | undefined;
} {
  const statusModes = collectStatusGrantedBreathModes(statusComp);
  if (!dndData.raceId || !sysContent) {
    return { modes: statusModes, currentTierIndex: 1 };
  }
  const raceDef = sysContent.races[dndData.raceId];
  if (!raceDef) {
    return { modes: statusModes, currentTierIndex: 1 };
  }

  const racialHdCount = dndData.tracks
    .filter((t) => t.trackCategory === 'racial_hd' || sysContent.classes[t.trackId] === undefined)
    .reduce((sum, t) => sum + t.levels, 0);

  const tier =
    (dndData.ageCategoryId
      ? raceDef.rhdProgression?.tiers?.find((t) => t.tierId === dndData.ageCategoryId)
      : undefined) ?? resolveHighestDragonTierForHd(raceDef, Math.max(1, racialHdCount));

  const currentTierIndex = tier?.tierIndex ?? 1;
  const tierBreathDiceCount = tier?.breathDiceCount;

  if (dndData.suppressedBundleIds?.includes(DND35E_BREATH_KEY.RacialBreathSuppressedToken)) {
    return { modes: statusModes, currentTierIndex, tierBreathDiceCount };
  }

  if (raceDef.breathWeapons && raceDef.breathWeapons.length > 0) {
    const racialModes = raceDef.breathWeapons.filter((m) => currentTierIndex >= m.minTierIndex);
    return {
      modes: mergeBreathModes(racialModes, statusModes),
      currentTierIndex,
      tierBreathDiceCount
    };
  }

  if (raceDef.breathWeapon) {
    const legacyMode: ResolvedActorBreathMode = {
      modeId: 'primary_breath',
      name: `Breath Weapon (${raceDef.breathWeapon.damageType})`,
      effectKind: 'damage',
      shape: raceDef.breathWeapon.shape,
      baseRangeFt: raceDef.breathWeapon.rangeFtAtMedium,
      damageTypes: [raceDef.breathWeapon.damageType],
      dieType: raceDef.breathWeapon.dieType,
      saveType: raceDef.breathWeapon.saveType,
      saveEffect: 'half',
      rechargeDice: '1d4',
      minTierIndex: 1,
      dcBase: 10,
      dcAbility: 'con',
      durationAddTierIndex: false,
      excludesNaturalWeaponIds: [],
      grantedTags: raceDef.breathWeapon.grantedTags
    };
    return { modes: mergeBreathModes([legacyMode], statusModes), currentTierIndex, tierBreathDiceCount };
  }

  return { modes: statusModes, currentTierIndex, tierBreathDiceCount };
}

/** Looks up a single breath weapon descriptor by poolId (`breath_weapon:<modeId>`). */
export function findActorBreathWeaponPoolDescriptor(
  dndData: Pick<DnD35EntityData, 'raceId' | 'ageCategoryId' | 'tracks' | 'suppressedBundleIds'>,
  poolId: string,
  sysContent?: DnD35SystemContent | null,
  statusComp?: StatusEffectsComponent
): { readonly mode: ResolvedActorBreathMode; readonly tierBreathDiceCount?: number | undefined } | undefined {
  if (!poolId.startsWith(BREATH_WEAPON_POOL_PREFIX)) return undefined;
  const modeId = poolId.slice(BREATH_WEAPON_POOL_PREFIX.length);
  const { modes, tierBreathDiceCount } = resolveActorBreathWeaponModes(dndData, sysContent, statusComp);
  const mode = modes.find((m) => m.modeId === modeId);
  if (!mode) return undefined;
  return { mode, tierBreathDiceCount };
}

/** Standard Dragon natural reach: Bite uses tall reach (`10 ft` Large / `15 ft` Huge), limbs use long reach (`5 ft` Large / `10 ft` Huge). */
export function resolveDragonNaturalWeaponWithReach(
  w: DnD35RaceDefinition['naturalWeapons'][number],
  sizeCategory: CreatureSizeCategory
): DnD35RaceDefinition['naturalWeapons'][number] {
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

/** Resolved progression tier snapshot for a Dragon race at a given age category ID or Racial HD count. */
export interface ResolvedDragonTierSnapshot {
  readonly tier: DnD35ProgressionTier;
  readonly naturalWeapons: ReadonlyArray<DnD35RaceDefinition['naturalWeapons'][number]>;
  readonly naturalArmorBonus: number;
  readonly abilityAdjustments: {
    readonly str: number;
    readonly dex: number;
    readonly con: number;
    readonly int: number;
    readonly wis: number;
    readonly cha: number;
  };
  readonly movementModes: MovementModes;
  readonly levelAdjustment: number;
  readonly unlockedFeats: ReadonlyArray<string>;
  readonly unlockedTags: ReadonlyArray<string>;
  readonly unlockedModifiers: ReadonlyArray<StatModifier>;
  readonly unlockedBreathModes: ReadonlyArray<DnD35BreathWeaponMode>;
}

/**
 * Resolves cumulative True Dragon stats, movement modes, LA, natural weapon reaches,
 * unlocked bundles, and breath weapon modes for a specified age tier (`tierId`).
 *
 * @param dragonRace Base True Dragon `DnD35RaceDefinition`.
 * @param ageCategoryId Age category ID (`wyrmling`..`great_wyrm`).
 * @returns Snapshot or `undefined` if `ageCategoryId` is unknown.
 */
export function resolveDragonTierSnapshot(
  dragonRace: DnD35RaceDefinition,
  ageCategoryId: string
): ResolvedDragonTierSnapshot | undefined {
  const tiers = dragonRace.rhdProgression?.tiers ?? [];
  const tier = tiers.find((t) => t.tierId === ageCategoryId);
  if (!tier) return undefined;

  const baseAdj = dragonRace.abilityAdjustments;
  const abilityAdjustments = {
    str: (baseAdj.str ?? 0) + tier.abilityAdjustmentsDelta.str,
    dex: (baseAdj.dex ?? 0) + tier.abilityAdjustmentsDelta.dex,
    con: (baseAdj.con ?? 0) + tier.abilityAdjustmentsDelta.con,
    int: (baseAdj.int ?? 0) + tier.abilityAdjustmentsDelta.int,
    wis: (baseAdj.wis ?? 0) + tier.abilityAdjustmentsDelta.wis,
    cha: (baseAdj.cha ?? 0) + tier.abilityAdjustmentsDelta.cha
  };

  const weaponMap = new Map<string, DnD35RaceDefinition['naturalWeapons'][number]>();
  for (const w of dragonRace.naturalWeapons) {
    weaponMap.set(w.id, resolveDragonNaturalWeaponWithReach(w, tier.sizeCategory));
  }
  for (const unlocked of tier.unlockedNaturalWeapons) {
    weaponMap.set(unlocked.id, resolveDragonNaturalWeaponWithReach(unlocked, tier.sizeCategory));
  }

  const unlockedFeats: string[] = [];
  const unlockedTags: string[] = [];
  const unlockedModifiers: StatModifier[] = [];
  for (const prevTier of tiers) {
    if (prevTier.tierIndex > tier.tierIndex) continue;
    for (const bundle of prevTier.unlockedBundles ?? []) {
      const evalRes = evaluateEffectBundle(bundle, `race:${dragonRace.id}/tier:${prevTier.tierId}/${bundle.bundleId}`);
      unlockedFeats.push(...evalRes.grantedFeats);
      for (const vf of evalRes.virtualFeatGrants) unlockedFeats.push(vf.featId);
      unlockedTags.push(...evalRes.grantedTags);
      unlockedModifiers.push(...evalRes.statModifiers);
    }
  }

  const baseMove = dragonRace.movementModes ?? { land: dragonRace.baseLandSpeedFt };
  const resolvedFly = tier.movementModes?.fly ?? baseMove.fly;
  const resolvedManeuver = tier.movementModes?.maneuverability ?? baseMove.maneuverability;
  const resolvedSwim = tier.movementModes?.swim ?? baseMove.swim;
  const resolvedBurrow = tier.movementModes?.burrow ?? baseMove.burrow;
  const movementModes: MovementModes = {
    ...(tier.movementModes ?? baseMove),
    land: tier.movementModes?.land ?? baseMove.land ?? dragonRace.baseLandSpeedFt,
    ...(resolvedFly !== undefined ? { fly: resolvedFly } : {}),
    ...(resolvedManeuver !== undefined ? { maneuverability: resolvedManeuver } : {}),
    ...(resolvedSwim !== undefined ? { swim: resolvedSwim } : {}),
    ...(resolvedBurrow !== undefined ? { burrow: resolvedBurrow } : {})
  };

  const levelAdjustment =
    tier.levelAdjustment !== undefined && tier.levelAdjustment !== null
      ? tier.levelAdjustment
      : (dragonRace.levelAdjustment ?? 0);

  const unlockedBreathModes = (dragonRace.breathWeapons ?? []).filter((m) => tier.tierIndex >= m.minTierIndex);

  return {
    tier,
    naturalWeapons: Array.from(weaponMap.values()),
    naturalArmorBonus: (dragonRace.naturalArmorBonus ?? 0) + tier.naturalArmorBonusDelta,
    abilityAdjustments,
    movementModes,
    levelAdjustment,
    unlockedFeats: Array.from(new Set(unlockedFeats)),
    unlockedTags: Array.from(new Set(unlockedTags)),
    unlockedModifiers,
    unlockedBreathModes
  };
}

/**
 * Finds the highest age progression tier unlocked by a Dragon at `racialHdCount` Racial Hit Dice.
 */
export function resolveHighestDragonTierForHd(
  raceDef: DnD35RaceDefinition | undefined,
  racialHdCount: number
): DnD35ProgressionTier | undefined {
  const tiers = raceDef?.rhdProgression?.tiers ?? [];
  if (tiers.length === 0) return undefined;
  let best: DnD35ProgressionTier | undefined;
  for (const t of tiers) {
    if (t.hitDice <= racialHdCount && (!best || t.hitDice > best.hitDice)) {
      best = t;
    }
  }
  return best ?? tiers[0];
}

/**
 * Synchronizes a Dragon entity's progression tier properties (`sizeCategory`, `naturalArmorBonus`,
 * `naturalWeapons` reach/dice, `movementModes`, `levelAdjustment`, tier ability deltas, and tier bundles)
 * when chronological RHD advances into a new age category tier.
 */
export function syncEntityDragonAgeTier(
  dndData: DnD35EntityData,
  raceDef: DnD35RaceDefinition,
  targetTierId: string,
  _ctEngine?: DnD35CreatureTypeEngine
): DnD35EntityData {
  const nextSnap = resolveDragonTierSnapshot(raceDef, targetTierId);
  if (!nextSnap) return dndData;
  if (dndData.ageCategoryId === targetTierId) return dndData;

  const prevSnap = dndData.ageCategoryId ? resolveDragonTierSnapshot(raceDef, dndData.ageCategoryId) : undefined;
  const prevDelta = prevSnap?.abilityAdjustments ?? {
    str: raceDef.abilityAdjustments.str ?? 0,
    dex: raceDef.abilityAdjustments.dex ?? 0,
    con: raceDef.abilityAdjustments.con ?? 0,
    int: raceDef.abilityAdjustments.int ?? 0,
    wis: raceDef.abilityAdjustments.wis ?? 0,
    cha: raceDef.abilityAdjustments.cha ?? 0
  };
  const nextDelta = nextSnap.abilityAdjustments;

  const shiftScore = (cur: AbilityScoresRecord['str'], deltaDiff: number): AbilityScoresRecord['str'] => {
    if (cur.base === null || deltaDiff === 0) return cur;
    return { ...cur, base: Math.max(1, cur.base + deltaDiff) };
  };

  const nextScores: AbilityScoresRecord = {
    str: shiftScore(dndData.abilityScores.str, nextDelta.str - prevDelta.str),
    dex: shiftScore(dndData.abilityScores.dex, nextDelta.dex - prevDelta.dex),
    con: shiftScore(dndData.abilityScores.con, nextDelta.con - prevDelta.con),
    int: shiftScore(dndData.abilityScores.int, nextDelta.int - prevDelta.int),
    wis: shiftScore(dndData.abilityScores.wis, nextDelta.wis - prevDelta.wis),
    cha: shiftScore(dndData.abilityScores.cha, nextDelta.cha - prevDelta.cha)
  };

  const cleanedMods = (dndData.statModifiers ?? []).filter(
    (m) => !(m.sourcePath ?? '').startsWith(`race:${raceDef.id}/tier:`)
  );
  const feats = Array.from(new Set([...dndData.feats, ...nextSnap.unlockedFeats]));
  const prevTierLa = prevSnap?.levelAdjustment ?? raceDef.levelAdjustment ?? 0;
  const laDelta = nextSnap.levelAdjustment - prevTierLa;
  const nextLa = Math.max(0, (dndData.levelAdjustment ?? prevTierLa) + laDelta);
  const prevTierNatArmor = prevSnap?.naturalArmorBonus ?? raceDef.naturalArmorBonus ?? 0;
  const natArmorDelta = nextSnap.naturalArmorBonus - prevTierNatArmor;
  const nextNatArmor = Math.max(0, dndData.naturalArmorBonus + natArmorDelta);

  const nextSr =
    nextSnap.tier.spellResistance !== undefined
      ? Math.max(dndData.spellResistance ?? 0, nextSnap.tier.spellResistance)
      : dndData.spellResistance;
  const nextDr =
    nextSnap.tier.damageReduction !== undefined &&
    (!dndData.damageReduction || nextSnap.tier.damageReduction.amount >= dndData.damageReduction.amount)
      ? nextSnap.tier.damageReduction
      : dndData.damageReduction;

  return {
    ...dndData,
    ageCategoryId: targetTierId,
    sizeCategory: nextSnap.tier.sizeCategory,
    abilityScores: nextScores,
    naturalArmorBonus: nextNatArmor,
    naturalWeapons: [...nextSnap.naturalWeapons],
    movementModes: nextSnap.movementModes,
    levelAdjustment: nextLa,
    ...(nextSr !== undefined ? { spellResistance: nextSr } : {}),
    ...(nextDr !== undefined ? { damageReduction: nextDr } : {}),
    cr: nextSnap.tier.cr,
    feats,
    statModifiers: [...cleanedMods, ...nextSnap.unlockedModifiers]
  };
}

/**
 * Computes effective non-template Racial Hit Die track for a chronological Dragon progression.
 */
export function buildRaceHitDieTrack(
  raceDef: DnD35RaceDefinition,
  ctEngine: DnD35CreatureTypeEngine | undefined,
  hdCount: number
): HitDieTrack {
  return {
    trackId: raceDef.creatureType,
    levels: Math.max(1, hdCount),
    hitDieSides: raceDef.racialHitDice?.hitDieSides ?? ctEngine?.hitDieSides ?? 12,
    babCurve: raceDef.racialHitDice?.babCurve ?? ctEngine?.babCurve ?? 'full',
    fortCurve:
      raceDef.rhdProgression?.saveCurveOverrides?.fortCurve ??
      raceDef.racialHitDice?.fortCurve ??
      ctEngine?.fortCurve ??
      'good',
    refCurve:
      raceDef.rhdProgression?.saveCurveOverrides?.refCurve ??
      raceDef.racialHitDice?.refCurve ??
      ctEngine?.refCurve ??
      'good',
    willCurve:
      raceDef.rhdProgression?.saveCurveOverrides?.willCurve ??
      raceDef.racialHitDice?.willCurve ??
      ctEngine?.willCurve ??
      'good',
    skillPointsPerLevel: raceDef.racialHitDice?.skillPointsPerLevel ?? ctEngine?.skillPointsPerLevel ?? 6,
    trackCategory: 'racial_hd'
  };
}
