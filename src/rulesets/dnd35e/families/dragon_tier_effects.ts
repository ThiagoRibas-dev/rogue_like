import type { MovementModes, StatusEffectsComponent } from '../../../types/components.types.ts';
import { DND35E_BREATH_KEY } from '../constants/protocol_keys.constants.ts';
import type { DnD35DamageType, DnD35EntityData, HitDieTrack, StatModifier } from '../types/dnd35e.types.ts';
import { DnD35DamageTypeSchema } from '../types/system/base_system.types.ts';
import type {
  DnD35BreathWeaponMode,
  DnD35CreatureTypeEngine,
  DnD35ProgressionTier,
  DnD35RaceDefinition,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { resolveActiveProgressionTier, resolveHighestDragonTierForHd } from './progression_tier_lookup.ts';
import { foldProgressionTierSnapshot, resolveDragonNaturalWeaponWithReach } from './progression_tier_projection.ts';

export { resolveActiveProgressionTier, resolveDragonNaturalWeaponWithReach, resolveHighestDragonTierForHd };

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
        effectTags: [],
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
 * Looks up a creature's declarative breath weapon modes (`race.breathWeapons[]`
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

  const tier = resolveActiveProgressionTier(dndData, raceDef, sysContent.classes);
  const folded = tier ? foldProgressionTierSnapshot(raceDef, tier.tierId) : undefined;
  const currentTierIndex = folded?.tier.tierIndex ?? tier?.tierIndex ?? 1;
  const tierBreathDiceCount = folded?.breathDiceCount ?? tier?.breathDiceCount;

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
  readonly weaponBypassTags: ReadonlyArray<string>;
}

/**
 * Resolves cumulative True Dragon stats via canonical `foldProgressionTierSnapshot` SPOC.
 *
 * @param dragonRace Base True Dragon `DnD35RaceDefinition`.
 * @param ageCategoryId Age category ID (`wyrmling`..`great_wyrm`).
 * @returns Snapshot or `undefined` if `ageCategoryId` is unknown.
 */
export function resolveDragonTierSnapshot(
  dragonRace: DnD35RaceDefinition,
  ageCategoryId: string
): ResolvedDragonTierSnapshot | undefined {
  const folded = foldProgressionTierSnapshot(dragonRace, ageCategoryId);
  if (!folded) return undefined;
  return {
    tier: folded.tier,
    naturalWeapons: folded.naturalWeapons,
    naturalArmorBonus: folded.naturalArmorBonus,
    abilityAdjustments: folded.abilityAdjustments,
    movementModes: folded.movementModes,
    levelAdjustment: folded.levelAdjustment ?? dragonRace.levelAdjustment ?? 0,
    unlockedFeats: folded.unlockedFeats,
    unlockedTags: folded.unlockedTags,
    unlockedModifiers: folded.unlockedModifiers,
    unlockedBreathModes: folded.unlockedBreathModes,
    weaponBypassTags: folded.weaponBypassTags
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
