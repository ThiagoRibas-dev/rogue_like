import { scaleWeaponDamageDice } from './equipment/weapon_scaling.ts';
import { dndFloor } from './math/multipliers.ts';
import { SIZE_METRICS } from './spatial/grid_geometry.ts';
import type { CreatureSizeCategory, StatModifier } from './types/dnd35e.types.ts';
import type {
  DnD35AdvancementHdEntry,
  DnD35Archetype,
  DnD35EffectBundle,
  DnD35SystemContent
} from './types/dnd35e_system.types.ts';

interface SizeStatRow {
  readonly str: number;
  readonly dex: number;
  readonly con: number;
  readonly naturalArmor: number;
}

/** Default HD-to-CR divisor when no `creatureTypes[id].advancementCrDivisor` override is configured. */
const DEFAULT_ADVANCEMENT_CR_DIVISOR = 3;

/**
 * Fallback cumulative size delta benchmarks from Medium (`rankIndex === 0`) used only when
 * an `advancementByHd` entry omits explicit `abilityDeltas` / `naturalArmorDelta`.
 * Based on SRD "Improving Monsters" Table: Changes to Statistics by Size.
 */
const CUMULATIVE_SIZE_OFFSETS: Readonly<Record<CreatureSizeCategory, SizeStatRow>> = {
  fine: { str: -10, dex: 8, con: -4, naturalArmor: 0 },
  diminutive: { str: -8, dex: 6, con: -4, naturalArmor: 0 },
  tiny: { str: -6, dex: 4, con: -2, naturalArmor: 0 },
  small: { str: -4, dex: 2, con: -2, naturalArmor: 0 },
  medium: { str: 0, dex: 0, con: 0, naturalArmor: 0 },
  large: { str: 8, dex: -2, con: 4, naturalArmor: 2 },
  huge: { str: 16, dex: -4, con: 8, naturalArmor: 5 },
  gargantuan: { str: 24, dex: -4, con: 12, naturalArmor: 9 },
  colossal: { str: 32, dex: -4, con: 16, naturalArmor: 14 }
};

/**
 * Resolves the exact or highest lower-or-equal `DnD35AdvancementHdEntry` from an `advancementByHd` matrix
 * for the requested Hit Dice total.
 *
 * @param advancementByHd Map of stringified HD thresholds to advancement entries.
 * @param targetHitDice Current or target Hit Dice count.
 * @returns Matching `DnD35AdvancementHdEntry`, or `undefined` when none exist.
 */
export function resolveAdvancementEntryForHitDice(
  advancementByHd: Readonly<Record<string, DnD35AdvancementHdEntry>> | undefined,
  targetHitDice: number
): DnD35AdvancementHdEntry | undefined {
  if (!advancementByHd || Object.keys(advancementByHd).length === 0) return undefined;
  const clampedTargetHd = Math.max(1, targetHitDice);
  const directEntry = advancementByHd[String(clampedTargetHd)];
  if (directEntry) return directEntry;

  const numericKeys = Object.keys(advancementByHd)
    .map((k) => Number(k))
    .filter((n) => !Number.isNaN(n))
    .sort((a, b) => a - b);
  if (numericKeys.length === 0) return undefined;

  const lowerOrEqualKeys = numericKeys.filter((k) => k <= clampedTargetHd);
  const targetKey = lowerOrEqualKeys.length > 0 ? lowerOrEqualKeys[lowerOrEqualKeys.length - 1] : undefined;
  return targetKey !== undefined ? advancementByHd[String(targetKey)] : undefined;
}

/**
 * Projects explicit `saveBonuses`, `attackBonusDelta`, and `unlockedBundleIds` from a resolved
 * `DnD35AdvancementHdEntry` into Layer B `StatModifier` entries.
 *
 * @param entry Matching HD advancement entry.
 * @param sourcePathPrefix Provenance path prefix for generated modifiers.
 * @param candidateBundles Optional bundle definitions (e.g. race `traitBundles`) matched by `unlockedBundleIds`.
 * @returns Declarative `StatModifier[]`.
 */
export function buildAdvancementEntryModifiers(
  entry: DnD35AdvancementHdEntry | undefined,
  sourcePathPrefix: string,
  candidateBundles?: ReadonlyArray<DnD35EffectBundle>
): ReadonlyArray<StatModifier> {
  if (!entry) return [];
  const mods: StatModifier[] = [];
  const origin = 'ex' as const;

  if (entry.saveBonuses) {
    const saveEntries: ReadonlyArray<readonly [string, number | undefined]> = [
      ['fortitude_save', entry.saveBonuses.fort],
      ['reflex_save', entry.saveBonuses.ref],
      ['will_save', entry.saveBonuses.will]
    ];
    for (const [targetStat, value] of saveEntries) {
      if (value === undefined || value === 0) continue;
      mods.push({
        targetStat,
        value,
        bonusType: 'untyped',
        sourceId: 'hd_advancement',
        sourcePath: `${sourcePathPrefix}:hd_advancement:${targetStat}`,
        origin
      });
    }
  }

  if (entry.attackBonusDelta !== undefined && entry.attackBonusDelta !== 0) {
    mods.push({
      targetStat: 'attack_bonus',
      value: entry.attackBonusDelta,
      bonusType: 'untyped',
      sourceId: 'hd_advancement',
      sourcePath: `${sourcePathPrefix}:hd_advancement:attack_bonus`,
      origin
    });
  }

  if (entry.unlockedBundleIds && entry.unlockedBundleIds.length > 0 && candidateBundles) {
    const unlockedSet = new Set(entry.unlockedBundleIds);
    for (const bundle of candidateBundles) {
      if (!unlockedSet.has(bundle.bundleId)) continue;
      const bundleOrigin: StatModifier['origin'] = bundle.category === 'item' ? 'magical' : 'ex';
      for (const m of bundle.modifiers) {
        mods.push({
          targetStat: m.target,
          value: m.value,
          bonusType: m.type,
          sourceId: bundle.bundleId,
          sourcePath: `${sourcePathPrefix}:hd_advancement:bundle:${bundle.bundleId}:${m.target}`,
          origin: bundleOrigin,
          ...(m.condition !== undefined ? { condition: m.condition } : {}),
          ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
          ...(m.bonusTypeByAlignment !== undefined ? { bonusTypeByAlignment: m.bonusTypeByAlignment } : {})
        });
      }
    }
  }

  return mods;
}

/**
 * Advances a D&D 3.5e Monster Archetype to a target Hit Dice count,
 * applying explicit `advancementByHd` matrix entries (size category, `abilityDeltas`,
 * `naturalArmorDelta`, `footprint`, `naturalWeaponsOverride`, `reachFt`, `crOverride` / `crAdjustment`),
 * +1 per 4 HD milestone ability increases, and `creatureTypes[id].advancementCrDivisor` scaling.
 *
 * @param archetype Baseline `DnD35Archetype` definition.
 * @param targetHitDice New target racial Hit Dice count.
 * @param sysContent Optional loaded D&D 3.5e System Content for reading `creatureTypes[id].advancementCrDivisor`.
 * @returns Advanced `DnD35Archetype`.
 */
export function advanceMonsterByHitDice(
  archetype: DnD35Archetype,
  targetHitDice: number,
  sysContent?: Readonly<DnD35SystemContent>
): DnD35Archetype {
  const currentHd = archetype.tracks.reduce((sum, t) => sum + t.levels, 0);
  const clampedTargetHd = Math.max(1, targetHitDice);
  const additionalHd = Math.max(0, clampedTargetHd - currentHd);

  // 1. Determine explicit advancement matrix entry (exact HD or highest checkpoint <= targetHitDice)
  const matchedEntry = resolveAdvancementEntryForHitDice(archetype.advancementByHd, clampedTargetHd);
  const targetSize: CreatureSizeCategory = matchedEntry?.sizeCategory ?? archetype.sizeCategory;
  const rangeCrAdjustment = matchedEntry?.crAdjustment ?? 0;

  // 2. Compute ability score and natural armor deltas (prefer explicit matrix deltas over cumulative table fallback)
  const currentSizeOffsets = CUMULATIVE_SIZE_OFFSETS[archetype.sizeCategory];
  const targetSizeOffsets = CUMULATIVE_SIZE_OFFSETS[targetSize];

  const deltaStr = matchedEntry?.abilityDeltas?.str ?? targetSizeOffsets.str - currentSizeOffsets.str;
  const deltaDex = matchedEntry?.abilityDeltas?.dex ?? targetSizeOffsets.dex - currentSizeOffsets.dex;
  const deltaCon = matchedEntry?.abilityDeltas?.con ?? targetSizeOffsets.con - currentSizeOffsets.con;
  const deltaInt = matchedEntry?.abilityDeltas?.int ?? 0;
  const deltaWis = matchedEntry?.abilityDeltas?.wis ?? 0;
  const deltaCha = matchedEntry?.abilityDeltas?.cha ?? 0;
  const deltaNatArmor =
    matchedEntry?.naturalArmorDelta ?? targetSizeOffsets.naturalArmor - currentSizeOffsets.naturalArmor;

  // 3. Adjust Ability Scores (size/matrix deltas + +1 per 4th Hit Die milestone to highest ability score)
  const earnedHdAbilityIncreases = Math.max(0, dndFloor(clampedTargetHd / 4) - dndFloor(currentHd / 4));
  const rawAdjusted: Record<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha', number | null> = {
    str: archetype.abilityScores.str !== null ? Math.max(1, archetype.abilityScores.str + deltaStr) : null,
    dex: archetype.abilityScores.dex !== null ? Math.max(1, archetype.abilityScores.dex + deltaDex) : null,
    con: archetype.abilityScores.con !== null ? Math.max(1, archetype.abilityScores.con + deltaCon) : null,
    int: archetype.abilityScores.int !== null ? Math.max(1, archetype.abilityScores.int + deltaInt) : null,
    wis: archetype.abilityScores.wis !== null ? Math.max(1, archetype.abilityScores.wis + deltaWis) : null,
    cha: archetype.abilityScores.cha !== null ? Math.max(1, archetype.abilityScores.cha + deltaCha) : null
  };

  if (earnedHdAbilityIncreases > 0) {
    const statOrder: ReadonlyArray<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'> = [
      'str',
      'dex',
      'con',
      'int',
      'wis',
      'cha'
    ];
    let highestStat: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' | null = null;
    let highestVal = -1;
    for (const key of statOrder) {
      const val = rawAdjusted[key];
      if (val !== null && val > highestVal) {
        highestVal = val;
        highestStat = key;
      }
    }
    if (highestStat !== null && rawAdjusted[highestStat] !== null) {
      rawAdjusted[highestStat] = rawAdjusted[highestStat]! + earnedHdAbilityIncreases;
    }
  }

  // 4. Scale Natural Armor
  const nextNaturalArmor = Math.max(0, archetype.naturalArmorBonus + deltaNatArmor);

  // 5. Scale Weapon & Natural Attack Dice + apply reachFt / naturalWeaponsOverride
  const nextWeaponDice = scaleWeaponDamageDice(archetype.weaponDice, archetype.sizeCategory, targetSize);
  const overrideMap = new Map((matchedEntry?.naturalWeaponsOverride ?? []).map((ov) => [ov.id, ov] as const));
  const nextNaturalWeapons = archetype.naturalWeapons.map((nw) => {
    const ov = overrideMap.get(nw.id);
    const scaledDice = ov?.damageDice ?? scaleWeaponDamageDice(nw.damageDice, archetype.sizeCategory, targetSize);
    const nextReach = ov?.reachFt ?? matchedEntry?.reachFt ?? nw.reachFt;
    return {
      ...nw,
      damageDice: scaledDice,
      ...(nextReach !== undefined ? { reachFt: nextReach } : {})
    };
  });

  // 6. Update Hit Die Track
  const firstTrack = archetype.tracks[0];
  const nextTracks = firstTrack
    ? [
        {
          ...firstTrack,
          levels: clampedTargetHd
        },
        ...archetype.tracks.slice(1)
      ]
    : archetype.tracks;

  // 7. CR calculation: explicit crOverride wins, else base + size step + creatureType divisor HD scaling + crAdjustment
  const baseCr = archetype.cr ?? 1;
  const sizeStepUp = Math.max(0, SIZE_METRICS[targetSize].rankIndex - SIZE_METRICS[archetype.sizeCategory].rankIndex);
  const ctEngine = archetype.creatureType ? sysContent?.creatureTypes?.[archetype.creatureType] : undefined;
  const hdCrDivisor = ctEngine?.advancementCrDivisor ?? DEFAULT_ADVANCEMENT_CR_DIVISOR;
  const hdCrBonus = dndFloor(additionalHd / Math.max(1, hdCrDivisor));
  const computedCr =
    matchedEntry?.crOverride !== undefined
      ? matchedEntry.crOverride
      : baseCr + sizeStepUp + hdCrBonus + rangeCrAdjustment;

  const nextFootprint = matchedEntry?.footprint ?? archetype.footprint;

  return {
    ...archetype,
    sizeCategory: targetSize,
    abilityScores: rawAdjusted,
    tracks: nextTracks,
    naturalArmorBonus: nextNaturalArmor,
    weaponDice: nextWeaponDice,
    naturalWeapons: nextNaturalWeapons,
    ...(nextFootprint !== undefined ? { footprint: nextFootprint } : {}),
    cr: computedCr
  };
}
