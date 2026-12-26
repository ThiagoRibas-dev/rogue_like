import type { DnD35Archetype, DnD35RaceDefinition } from '../types/dnd35e_system.types.ts';
import { foldProgressionTierSnapshot } from './progression_tier_projection.ts';

/**
 * Synthesizes an Elemental `DnD35Archetype` directly from a unified `DnD35RaceDefinition` (`elemental_<element>`)
 * and one of its 6 `rhdProgression.tiers` (`small`, `medium`, `large`, `huge`, `greater`, `elder`)
 * using the canonical `foldProgressionTierSnapshot` SPOC.
 *
 * @param elementalRace Unified Elemental race definition (`elemental_air`, `elemental_earth`, etc.).
 * @param stepId Step tier ID (`small` through `elder`).
 * @returns Synthesized `DnD35Archetype`.
 */
export function synthesizeElementalFromRaceTier(elementalRace: DnD35RaceDefinition, stepId: string): DnD35Archetype {
  const snap = foldProgressionTierSnapshot(elementalRace, stepId);
  if (!snap) {
    throw new Error(`Unknown elemental step "${stepId}" on race "${elementalRace.id}".`);
  }

  const { tier } = snap;
  const baseScores = elementalRace.defaultAbilityScores ?? {
    str: 10 + (elementalRace.abilityAdjustments.str ?? 0),
    dex: 10 + (elementalRace.abilityAdjustments.dex ?? 0),
    con: 10 + (elementalRace.abilityAdjustments.con ?? 0),
    int: 10 + (elementalRace.abilityAdjustments.int ?? 0),
    wis: 10 + (elementalRace.abilityAdjustments.wis ?? 0),
    cha: 10 + (elementalRace.abilityAdjustments.cha ?? 0)
  };

  const scaledScores = {
    str: (baseScores.str ?? 10) + snap.abilityDeltaFromBase.str,
    dex: Math.max(1, (baseScores.dex ?? 10) + snap.abilityDeltaFromBase.dex),
    con: (baseScores.con ?? 10) + snap.abilityDeltaFromBase.con,
    int: (baseScores.int ?? 4) + snap.abilityDeltaFromBase.int,
    wis: (baseScores.wis ?? 11) + snap.abilityDeltaFromBase.wis,
    cha: (baseScores.cha ?? 11) + snap.abilityDeltaFromBase.cha
  };

  const fortCurve = elementalRace.rhdProgression?.saveCurveOverrides?.fortCurve ?? 'poor';
  const refCurve = elementalRace.rhdProgression?.saveCurveOverrides?.refCurve ?? 'good';
  const willCurve = elementalRace.rhdProgression?.saveCurveOverrides?.willCurve ?? 'poor';
  const slamWeapon = snap.naturalWeapons[0] ?? elementalRace.naturalWeapons[0]!;

  return {
    archetypeId: `${elementalRace.id}_${stepId}`,
    raceId: elementalRace.id,
    ageCategoryId: tier.tierId,
    sizeCategory: snap.sizeCategory,
    abilityScores: scaledScores,
    tracks: [
      {
        trackId: 'racial_elemental',
        levels: snap.hitDice,
        hitDieSides: 8,
        babCurve: 'three_quarters',
        fortCurve,
        refCurve,
        willCurve,
        skillPointsPerLevel: 2,
        trackCategory: 'racial_hd'
      }
    ],
    weaponDice: slamWeapon.damageDice,
    weaponDamageType: 'bludgeoning',
    weaponCritThreatMin: 20,
    weaponCritMultiplier: 2,
    weaponBypassTags: ['bludgeoning'],
    armorBonus: 0,
    shieldBonus: 0,
    naturalArmorBonus: snap.naturalArmorBonus,
    ...(snap.damageReduction !== undefined ? { damageReduction: snap.damageReduction } : {}),
    energyResistance: elementalRace.energyResistances ?? {},
    immunities: elementalRace.immunities,
    vulnerabilities: elementalRace.vulnerabilities,
    feats: elementalRace.feats.length > 0 ? elementalRace.feats : ['dodge', 'improved_initiative'],
    skillRanks: { listen: snap.hitDice, spot: snap.hitDice },
    creatureType: 'elemental',
    subtypes: elementalRace.subtypes,
    levelAdjustment: 0,
    senses: elementalRace.senses ?? {
      lowLightVision: false,
      darkvisionRangeFt: 60,
      blindsenseRangeFt: 0,
      blindsightRangeFt: 0,
      tremorsenseRangeFt: 0,
      scentRangeFt: 0
    },
    naturalWeapons: [...snap.naturalWeapons],
    hasPounce: false,
    singleActionsOnly: false,
    advancementByHd: {},
    defaultEquipment: elementalRace.defaultEquipment ?? [],
    cr: snap.cr
  };
}

/**
 * Synthesizes an SRD Elemental Archetype from a unified `races` registry (`Record<string, DnD35RaceDefinition>`)
 * or system content dictionary.
 *
 * @param familiesOrRaces Either `Record<string, DnD35RaceDefinition>` or `{ races: ... }`.
 * @param elementId Elemental type ('air' | 'earth' | 'fire' | 'water').
 * @param stepId Size/power step ('small' through 'elder').
 * @returns Synthesized `DnD35Archetype`.
 */
export function synthesizeElementalArchetype(
  familiesOrRaces: Record<string, unknown>,
  elementId: 'air' | 'earth' | 'fire' | 'water',
  stepId: string
): DnD35Archetype {
  const asRecord = familiesOrRaces as Record<string, unknown>;
  const racesMap =
    (asRecord['races'] as Record<string, DnD35RaceDefinition> | undefined) ??
    (asRecord[`elemental_${elementId}`] !== undefined ? (asRecord as Record<string, DnD35RaceDefinition>) : undefined);

  const elementalRace = racesMap?.[`elemental_${elementId}`];
  if (elementalRace && (elementalRace.rhdProgression?.tiers.length ?? 0) > 0) {
    return synthesizeElementalFromRaceTier(elementalRace, stepId);
  }
  throw new Error(`Elemental race "elemental_${elementId}" not found or lacks progression tiers.`);
}
