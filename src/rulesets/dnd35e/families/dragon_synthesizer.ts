import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import type { CreatureSizeCategory } from '../types/dnd35e.types.ts';
import type { DnD35Archetype, DnD35RaceDefinition } from '../types/dnd35e_system.types.ts';
import { foldProgressionTierSnapshot } from './progression_tier_projection.ts';

/** Fallback feats granted when a dragon race omits explicit racial feats. */
const DEFAULT_DRAGON_FEATS: ReadonlyArray<string> = ['hover', 'flyby_attack', 'power_attack', 'cleave'];

/**
 * Synthesizes a True Dragon `DnD35Archetype` directly from a unified `DnD35RaceDefinition` (`dragon_<variety>`)
 * and one of its 12 `rhdProgression.tiers` (`wyrmling`..`great_wyrm`), unlocking the tier's
 * creature-specific `unlockedNaturalWeapons` and scaled natural attack dice/bypass tags.
 *
 * @param dragonRace Unified Dragon race definition (`dragon_red`, `dragon_gold`, etc.).
 * @param ageCategoryId Age category tier ID (`wyrmling` through `great_wyrm`).
 * @returns Synthesized `DnD35Archetype`.
 */
export function synthesizeDragonFromRaceTier(dragonRace: DnD35RaceDefinition, ageCategoryId: string): DnD35Archetype {
  const snap = foldProgressionTierSnapshot(dragonRace, ageCategoryId);
  if (!snap) {
    throw new Error(`Unknown dragon age category "${ageCategoryId}" on race "${dragonRace.id}".`);
  }

  const { tier } = snap;
  const targetSize: CreatureSizeCategory = snap.sizeCategory;
  const sizeRank = SIZE_METRICS[targetSize].rankIndex;
  const totalHd = snap.hitDice;

  const baseScores = dragonRace.defaultAbilityScores ?? {
    str: 10 + (dragonRace.abilityAdjustments.str ?? 0),
    dex: 10 + (dragonRace.abilityAdjustments.dex ?? 0),
    con: 10 + (dragonRace.abilityAdjustments.con ?? 0),
    int: 10 + (dragonRace.abilityAdjustments.int ?? 0),
    wis: 10 + (dragonRace.abilityAdjustments.wis ?? 0),
    cha: 10 + (dragonRace.abilityAdjustments.cha ?? 0)
  };

  const abilityScores = {
    str: (baseScores.str ?? 10) + snap.abilityDeltaFromBase.str,
    dex: Math.max(1, (baseScores.dex ?? 10) + snap.abilityDeltaFromBase.dex),
    con: (baseScores.con ?? 10) + snap.abilityDeltaFromBase.con,
    int: (baseScores.int ?? 10) + snap.abilityDeltaFromBase.int,
    wis: (baseScores.wis ?? 10) + snap.abilityDeltaFromBase.wis,
    cha: (baseScores.cha ?? 10) + snap.abilityDeltaFromBase.cha
  };

  const primaryBite = snap.naturalWeapons.find((w) => w.naturalType === 'bite') ?? snap.naturalWeapons[0];
  const varietyShortId = dragonRace.id.replace(/^dragon_/, '');
  const baseFeats = dragonRace.feats.length > 0 ? dragonRace.feats : DEFAULT_DRAGON_FEATS;

  return {
    archetypeId: `dragon_${varietyShortId}_${ageCategoryId}`,
    raceId: dragonRace.id,
    ageCategoryId: tier.tierId,
    ...(dragonRace.innateSpellLoadout !== undefined ? { spellLoadout: dragonRace.innateSpellLoadout } : {}),
    sizeCategory: targetSize,
    abilityScores,
    tracks: [
      {
        trackId: 'racial_dragon',
        levels: totalHd,
        hitDieSides: 12,
        babCurve: 'full',
        fortCurve: 'good',
        refCurve: 'good',
        willCurve: 'good',
        skillPointsPerLevel: 6,
        trackCategory: 'racial_hd'
      }
    ],
    weaponDice: primaryBite?.damageDice ?? '1d8',
    weaponDamageType: primaryBite?.damageType ?? 'piercing',
    weaponCritThreatMin: primaryBite?.critThreatMin ?? 20,
    weaponCritMultiplier: primaryBite?.critMultiplier ?? 2,
    weaponBypassTags: [...snap.weaponBypassTags],
    armorBonus: 0,
    shieldBonus: 0,
    naturalArmorBonus: snap.naturalArmorBonus,
    ...(snap.damageReduction !== undefined ? { damageReduction: snap.damageReduction } : {}),
    energyResistance: dragonRace.energyResistances ?? {},
    immunities: dragonRace.immunities,
    vulnerabilities: dragonRace.vulnerabilities,
    ...(snap.spellResistance !== undefined ? { spellResistance: snap.spellResistance } : {}),
    feats: Array.from(new Set([...baseFeats, ...snap.unlockedFeats])),
    skillRanks: { search: totalHd, spot: totalHd, listen: totalHd },
    creatureType: 'dragon',
    subtypes: Array.from(new Set([...dragonRace.subtypes, ...snap.unlockedTags])),
    levelAdjustment: snap.levelAdjustment ?? dragonRace.levelAdjustment ?? 0,
    senses: dragonRace.senses ?? {
      lowLightVision: true,
      darkvisionRangeFt: 120,
      blindsenseRangeFt: 60,
      blindsightRangeFt: 0,
      tremorsenseRangeFt: 0,
      scentRangeFt: 0
    },
    movementModes: {
      ...snap.movementModes,
      maneuverability:
        snap.movementModes.maneuverability ?? (sizeRank >= SIZE_METRICS.gargantuan.rankIndex ? 'clumsy' : 'poor')
    },
    naturalWeapons: [...snap.naturalWeapons],
    hasPounce: false,
    singleActionsOnly: false,
    advancementByHd: {},
    defaultEquipment: dragonRace.defaultEquipment ?? [],
    cr: tier.cr
  };
}

/**
 * Synthesizes a canonical SRD True Dragon Archetype from a unified `races` registry (`Record<string, DnD35RaceDefinition>`)
 * or system content dictionary.
 *
 * @param familiesOrRaces Either `Record<string, DnD35RaceDefinition>` or `{ races: ... }`.
 * @param varietyId Dragon variety ID ('red', 'black', 'blue', 'green', 'white', 'gold', 'silver', 'brass', 'bronze', 'copper').
 * @param ageCategoryId Age category ID ('wyrmling' through 'great_wyrm').
 * @returns Synthesized DnD35Archetype.
 */
export function synthesizeTrueDragonArchetype(
  familiesOrRaces: Record<string, unknown>,
  varietyId: string,
  ageCategoryId: string
): DnD35Archetype {
  const asRecord = familiesOrRaces as Record<string, unknown>;
  const racesMap =
    (asRecord['races'] as Record<string, DnD35RaceDefinition> | undefined) ??
    (asRecord[`dragon_${varietyId}`] !== undefined ? (asRecord as Record<string, DnD35RaceDefinition>) : undefined);

  const dragonRace = racesMap?.[`dragon_${varietyId}`];
  if (dragonRace && (dragonRace.rhdProgression?.tiers.length ?? 0) > 0) {
    return synthesizeDragonFromRaceTier(dragonRace, ageCategoryId);
  }
  throw new Error(`Dragon race "dragon_${varietyId}" not found or lacks progression tiers.`);
}
