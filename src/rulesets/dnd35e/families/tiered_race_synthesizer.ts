/**
 * @file Generic data-driven tiered RHD race synthesizer (`AGENTS.md` Rule #21).
 * Replaces hardcoded dragon/elemental synthesizer duplication and `tierKind ===` stage-table ternaries
 * with metadata sourced from `creatureTypes[race.creatureType]` and `race.rhdProgression`.
 */

import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import type { CreatureSizeCategory } from '../types/dnd35e.types.ts';
import type {
  DnD35Archetype,
  DnD35CreatureTypeEngine,
  DnD35RaceDefinition,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { foldProgressionTierSnapshot } from './progression_tier_projection.ts';

/** Default baseline ability score when a race omits `defaultAbilityScores`. */
const DEFAULT_BASE_ABILITY_SCORE = 10;

/** Default Racial Hit Die sides when neither race nor creature type specifies one (`d8`). */
const DEFAULT_TIERED_HIT_DIE_SIDES = 8;

/** Default skill points per Racial Hit Die when neither race nor creature type specifies one (`2`). */
const DEFAULT_TIERED_SKILL_POINTS_PER_LEVEL = 2;

/** Generic fallback senses when neither race nor creature-type `traitBundles` declares senses. */
const DEFAULT_TIERED_SENSES: NonNullable<DnD35Archetype['senses']> = {
  lowLightVision: false,
  darkvisionRangeFt: 60,
  blindsenseRangeFt: 0,
  blindsightRangeFt: 0,
  tremorsenseRangeFt: 0,
  scentRangeFt: 0
};

/**
 * Resolves the default life-stage table ID for a race from `race.stageTableId`, then
 * `creatureTypes[race.creatureType]?.defaultStageTableId`, then `race.id`.
 *
 * @param raceDef Race definition (or `undefined`).
 * @param sysContent Loaded D&D 3.5e system content (or `undefined`).
 * @param fallbackRaceId Optional race ID string fallback when `raceDef` is absent.
 * @returns Candidate stage-table ID, or `undefined`.
 */
export function resolveRaceDefaultStageTableId(
  raceDef: Pick<DnD35RaceDefinition, 'id' | 'creatureType' | 'stageTableId'> | undefined,
  sysContent: Readonly<Record<string, unknown>> | Pick<DnD35SystemContent, 'creatureTypes'> | null | undefined,
  fallbackRaceId?: string | undefined
): string | undefined {
  if (raceDef?.stageTableId !== undefined) return raceDef.stageTableId;
  const ctMap = sysContent?.['creatureTypes'] as
    Readonly<Record<string, { readonly defaultStageTableId?: string | undefined } | undefined>> | undefined;
  const ctDefault = raceDef ? ctMap?.[raceDef.creatureType]?.defaultStageTableId : undefined;
  if (ctDefault !== undefined) return ctDefault;
  return raceDef?.id ?? fallbackRaceId;
}

/**
 * Synthesizes a `DnD35Archetype` from any tiered RHD `DnD35RaceDefinition` and one of its
 * `rhdProgression.tiers` entries, reading Hit Die size, BAB/save curves, subtype save overrides,
 * senses, and skill points per HD from `creatureTypes[race.creatureType]` (with explicit race overrides
 * taking precedence).
 *
 * @param raceDef Unified tiered race definition.
 * @param tierId Progression tier ID (e.g. `'wyrmling'`, `'elder'`).
 * @param creatureTypeEngine Optional creature-type engine entry providing RHD chassis defaults.
 * @returns Synthesized `DnD35Archetype`.
 */
export function synthesizeRaceFromProgressionTier(
  raceDef: DnD35RaceDefinition,
  tierId: string,
  creatureTypeEngine?: DnD35CreatureTypeEngine | undefined
): DnD35Archetype {
  const snap = foldProgressionTierSnapshot(raceDef, tierId);
  if (!snap) {
    throw new Error(`Unknown progression tier "${tierId}" on race "${raceDef.id}".`);
  }

  const { tier } = snap;
  const targetSize: CreatureSizeCategory = snap.sizeCategory;
  const sizeRank = SIZE_METRICS[targetSize].rankIndex;
  const totalHd = snap.hitDice;
  const cType = raceDef.creatureType;

  const baseScores = raceDef.defaultAbilityScores ?? {
    str: DEFAULT_BASE_ABILITY_SCORE + (raceDef.abilityAdjustments.str ?? 0),
    dex: DEFAULT_BASE_ABILITY_SCORE + (raceDef.abilityAdjustments.dex ?? 0),
    con: DEFAULT_BASE_ABILITY_SCORE + (raceDef.abilityAdjustments.con ?? 0),
    int: DEFAULT_BASE_ABILITY_SCORE + (raceDef.abilityAdjustments.int ?? 0),
    wis: DEFAULT_BASE_ABILITY_SCORE + (raceDef.abilityAdjustments.wis ?? 0),
    cha: DEFAULT_BASE_ABILITY_SCORE + (raceDef.abilityAdjustments.cha ?? 0)
  };

  const abilityScores = {
    str: (baseScores.str ?? DEFAULT_BASE_ABILITY_SCORE) + snap.abilityDeltaFromBase.str,
    dex: Math.max(1, (baseScores.dex ?? DEFAULT_BASE_ABILITY_SCORE) + snap.abilityDeltaFromBase.dex),
    con: (baseScores.con ?? DEFAULT_BASE_ABILITY_SCORE) + snap.abilityDeltaFromBase.con,
    int: (baseScores.int ?? DEFAULT_BASE_ABILITY_SCORE) + snap.abilityDeltaFromBase.int,
    wis: (baseScores.wis ?? DEFAULT_BASE_ABILITY_SCORE) + snap.abilityDeltaFromBase.wis,
    cha: (baseScores.cha ?? DEFAULT_BASE_ABILITY_SCORE) + snap.abilityDeltaFromBase.cha
  };

  let subtypeSaves:
    | { readonly fortCurve: 'good' | 'poor'; readonly refCurve: 'good' | 'poor'; readonly willCurve: 'good' | 'poor' }
    | undefined;
  if (creatureTypeEngine?.goodSaveBySubtype) {
    for (const sub of raceDef.subtypes) {
      const match = creatureTypeEngine.goodSaveBySubtype[sub];
      if (match) {
        subtypeSaves = match;
        break;
      }
    }
  }

  const hitDieSides =
    raceDef.racialHitDice?.hitDieSides ?? creatureTypeEngine?.hitDieSides ?? DEFAULT_TIERED_HIT_DIE_SIDES;
  const babCurve = raceDef.racialHitDice?.babCurve ?? creatureTypeEngine?.babCurve ?? 'three_quarters';
  const fortCurve =
    raceDef.rhdProgression?.saveCurveOverrides?.fortCurve ??
    subtypeSaves?.fortCurve ??
    raceDef.racialHitDice?.fortCurve ??
    creatureTypeEngine?.fortCurve ??
    'poor';
  const refCurve =
    raceDef.rhdProgression?.saveCurveOverrides?.refCurve ??
    subtypeSaves?.refCurve ??
    raceDef.racialHitDice?.refCurve ??
    creatureTypeEngine?.refCurve ??
    'poor';
  const willCurve =
    raceDef.rhdProgression?.saveCurveOverrides?.willCurve ??
    subtypeSaves?.willCurve ??
    raceDef.racialHitDice?.willCurve ??
    creatureTypeEngine?.willCurve ??
    'poor';
  const skillPointsPerLevel =
    raceDef.racialHitDice?.skillPointsPerLevel ??
    creatureTypeEngine?.skillPointsPerLevel ??
    DEFAULT_TIERED_SKILL_POINTS_PER_LEVEL;

  const primaryWeapon =
    snap.naturalWeapons.find((w) => w.naturalType === 'bite') ?? snap.naturalWeapons[0] ?? raceDef.naturalWeapons[0];
  const ctGrantedSenses = creatureTypeEngine?.traitBundles?.find((b) => b.grantedSenses !== undefined)?.grantedSenses;
  const resolvedSenses = raceDef.senses ?? ctGrantedSenses ?? DEFAULT_TIERED_SENSES;
  const skillRanks: Record<string, number> = {
    listen: totalHd,
    spot: totalHd,
    ...(creatureTypeEngine?.classSkills?.includes('search') ? { search: totalHd } : {})
  };
  const hasExplicitMovement =
    snap.movementModes.fly !== undefined ||
    snap.movementModes.burrow !== undefined ||
    snap.movementModes.swim !== undefined ||
    snap.movementModes.climb !== undefined;

  return {
    archetypeId: `${raceDef.id}_${tierId}`,
    raceId: raceDef.id,
    ageCategoryId: tier.tierId,
    ...(raceDef.innateSpellLoadout !== undefined ? { spellLoadout: raceDef.innateSpellLoadout } : {}),
    sizeCategory: targetSize,
    abilityScores,
    tracks: [
      {
        trackId: `racial_${cType}`,
        levels: totalHd,
        hitDieSides,
        babCurve,
        fortCurve,
        refCurve,
        willCurve,
        skillPointsPerLevel,
        trackCategory: 'racial_hd'
      }
    ],
    weaponDice: primaryWeapon?.damageDice ?? '1d8',
    weaponDamageType: primaryWeapon?.damageType ?? 'bludgeoning',
    weaponCritThreatMin: primaryWeapon?.critThreatMin ?? 20,
    weaponCritMultiplier: primaryWeapon?.critMultiplier ?? 2,
    weaponBypassTags:
      snap.weaponBypassTags.length > 0 ? [...snap.weaponBypassTags] : [primaryWeapon?.damageType ?? 'bludgeoning'],
    armorBonus: 0,
    shieldBonus: 0,
    naturalArmorBonus: snap.naturalArmorBonus,
    ...(snap.damageReduction !== undefined ? { damageReduction: snap.damageReduction } : {}),
    energyResistance: raceDef.energyResistances ?? {},
    immunities: raceDef.immunities,
    vulnerabilities: raceDef.vulnerabilities,
    ...(snap.spellResistance !== undefined ? { spellResistance: snap.spellResistance } : {}),
    feats: Array.from(new Set([...raceDef.feats, ...snap.unlockedFeats])),
    skillRanks,
    creatureType: cType,
    subtypes: Array.from(new Set([...raceDef.subtypes, ...snap.unlockedTags])),
    levelAdjustment: snap.levelAdjustment ?? raceDef.levelAdjustment ?? 0,
    senses: resolvedSenses,
    ...(hasExplicitMovement
      ? {
          movementModes: {
            ...snap.movementModes,
            ...(snap.movementModes.fly !== undefined
              ? {
                  maneuverability:
                    snap.movementModes.maneuverability ??
                    (sizeRank >= SIZE_METRICS.gargantuan.rankIndex ? 'clumsy' : 'poor')
                }
              : {})
          }
        }
      : {}),
    naturalWeapons: [...snap.naturalWeapons],
    hasPounce: false,
    singleActionsOnly: false,
    advancementByHd: {},
    defaultEquipment: raceDef.defaultEquipment ?? [],
    cr: snap.cr
  };
}
