import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { DND35E_DEATH_HP_THRESHOLD } from '../combat/damage_vitality.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { FLANKING_ATTACK_BONUS } from '../spatial/cover_senses.ts';
import {
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_ENERGY_RESISTANCE_STAT_PREFIX,
  DND35E_STAT_TARGET,
  DND35E_SUBTYPE_TAG
} from '../constants/protocol_keys.constants.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';

/** SRD Haste maximum speed multiplier (capped at 2x normal speed). */
const HASTE_SPEED_CAP_MULTIPLIER = 2;

/** SRD penalty (`-4`) applied to attack rolls and AC while squeezing in a narrow space. */
const SQUEEZING_ATTACK_AND_AC_PENALTY = -4;

/** SRD max HP penalty (`-5`) per active negative level (PHB p. 308). */
const HP_PENALTY_PER_NEGATIVE_LEVEL = 5;
import {
  type AbilityId,
  type AbilityScoreState,
  type ACBreakdownDTO,
  ALL_ABILITY_IDS,
  type DnD35AbilityResolution,
  type DnD35ResolvedActorStats,
  type DnD35SaveResolution,
  type SaveType,
  type StatModifier,
  type StatQueryContext,
  type StatResolutionBreakdown
} from '../types/dnd35e.types.ts';
import { buildSizeEffectProviderModifiers, resolveEffectiveSizeCategory } from './ac_breakdown.ts';
import {
  buildStage3CompoundEmittedModifier,
  type DnD35ActorStatDAGInput,
  partitionDAGModifiers,
  refineStage4AcBreakdownOriginLayers
} from './dag_helpers.ts';
import { DND35E_BASE_AC, SIZE_AC_AND_ATTACK_MODIFIERS } from './provenance.ts';
import { resolveTypedModifiers, resolveTypedModifiersWithBreakdown } from './stacking_engine.ts';

/**
 * Evaluates an actor across the complete 4-Stage Topological Sub-Stat DAG:
 * 1. Stage 1 (`'size'`): Resolves Effective Size category and emits Size Effect Provider modifiers.
 * 2. Stage 2 (`'str'`..`'cha'`): Resolves typed ability score modifiers, computing effective ability scores and ability mods.
 * 3. Stage 3 (Compound Defenses): Resolves `'natural_armor'`, `'worn_armor_bonus'`, `'worn_shield_bonus'` sub-stats.
 * 4. Stage 4 (Combat Stats): Injects CHA Incorporeal Deflection, computes AC triplet, attack, damage, saves, and HP.
 *
 * @param input Complete actor DAG input parameters.
 * @returns Full `DnD35ResolvedActorStats` structure.
 */
export function evaluateDnD35ActorStatDAG(input: DnD35ActorStatDAGInput): DnD35ResolvedActorStats {
  const allModifiers = input.statModifiers ?? [];
  const baseContext = input.context ?? {};
  const { modsByStat, naExtraMods, wornArmorExtraMods, wornShieldExtraMods, rawStandaloneAcMods } =
    partitionDAGModifiers(allModifiers);

  // STAGE 1: Size Sub-Stat & Effect Provider
  const sizeModifiers = modsByStat['size'] ?? [];
  const sizeResult = resolveEffectiveSizeCategory(input.baseSize, sizeModifiers, baseContext);
  const sizeEffectModifiers = buildSizeEffectProviderModifiers(sizeResult.sizeCategory, sizeResult.winningSourcePath);

  const existingSelfTags = (baseContext.selfTags ?? []).filter((t) => !t.startsWith('size:'));
  const stageSelfTagSet = new Set<string>(existingSelfTags);
  stageSelfTagSet.add(`size:${sizeResult.sizeCategory}`);
  if (input.isIncorporeal === true) {
    stageSelfTagSet.add('incorporeal');
    stageSelfTagSet.add('subtype:incorporeal');
  }
  const stageSelfTags: ReadonlyArray<string> = Array.from(stageSelfTagSet);
  const stageContext: StatQueryContext = {
    ...baseContext,
    selfTags: stageSelfTags
  };

  // STAGE 2: Ability Score Sub-Stats
  const effectiveAbilitiesPartial: Record<AbilityId, AbilityScoreState> = {
    str: input.rawAbilities.str,
    dex: input.rawAbilities.dex,
    con: input.rawAbilities.con,
    int: input.rawAbilities.int,
    wis: input.rawAbilities.wis,
    cha: input.rawAbilities.cha
  };
  const effectiveAbilityModifiersPartial: Record<AbilityId, number> = {
    str: 0,
    dex: 0,
    con: 0,
    int: 0,
    wis: 0,
    cha: 0
  };
  const abilityBreakdownsPartial = {} as Record<AbilityId, DnD35AbilityResolution>;

  for (const abId of ALL_ABILITY_IDS) {
    const rawState = input.rawAbilities[abId];
    const abilityMods = modsByStat[abId] ?? [];
    const modifierBreakdown = resolveTypedModifiersWithBreakdown(abilityMods, stageContext);
    const effScore = computeEffectiveAbilityScore(rawState, modifierBreakdown.total);
    const effMod = computeAbilityModifier(effScore);

    effectiveAbilitiesPartial[abId] = {
      base: effScore,
      inherentBonus: 0,
      damage: 0,
      drain: 0,
      tempPenalty: 0
    };
    effectiveAbilityModifiersPartial[abId] = effMod;
    abilityBreakdownsPartial[abId] = {
      abilityId: abId,
      rawState,
      modifierBreakdown,
      effectiveScore: effScore,
      effectiveModifier: effMod
    };
  }

  // STAGE 3: Compound Defense Sub-Stats
  const stage4EmittedMods: StatModifier[] = [];

  const naMods: StatModifier[] = [];
  if (input.baseNaturalArmor && input.baseNaturalArmor > 0 && !input.stripNaturalArmor) {
    naMods.push({
      targetStat: 'natural_armor',
      value: input.baseNaturalArmor,
      bonusType: 'base',
      sourceId: 'race_natural_armor',
      sourcePath: 'race:base/natural_armor',
      origin: 'ex'
    });
  }
  if (input.naturalArmorDelta && input.naturalArmorDelta !== 0 && !input.stripNaturalArmor) {
    naMods.push({
      targetStat: 'natural_armor',
      value: input.naturalArmorDelta,
      bonusType: 'untyped',
      sourceId: 'template_natural_armor_delta',
      sourcePath: 'template:delta/natural_armor',
      origin: 'ex'
    });
  }
  for (const m of naExtraMods) {
    naMods.push(m);
  }
  const naturalArmorBreakdown = resolveTypedModifiersWithBreakdown(naMods, stageContext);
  if (naturalArmorBreakdown.total !== 0 && !input.stripNaturalArmor) {
    stage4EmittedMods.push(
      buildStage3CompoundEmittedModifier(
        naturalArmorBreakdown,
        'natural_armor',
        'natural_armor_substat',
        'race:base/natural_armor',
        'ex'
      )
    );
  }

  const wornArmorMods: StatModifier[] = [];
  if (input.armorBonus && input.armorBonus > 0) {
    wornArmorMods.push({
      targetStat: 'worn_armor_bonus',
      value: input.armorBonus,
      bonusType: 'base',
      sourceId: 'physical_armor',
      sourcePath: 'item:armor/base_armor',
      origin: 'mundane'
    });
  }
  for (const m of wornArmorExtraMods) {
    wornArmorMods.push(m);
  }
  const wornArmorBreakdown = resolveTypedModifiersWithBreakdown(wornArmorMods, stageContext);
  if (wornArmorBreakdown.total !== 0) {
    stage4EmittedMods.push(
      buildStage3CompoundEmittedModifier(
        wornArmorBreakdown,
        'armor',
        'worn_armor_substat',
        'item:armor/base_armor',
        'mundane'
      )
    );
  }

  const wornShieldMods: StatModifier[] = [];
  if (input.shieldBonus && input.shieldBonus > 0) {
    wornShieldMods.push({
      targetStat: 'worn_shield_bonus',
      value: input.shieldBonus,
      bonusType: 'base',
      sourceId: 'physical_shield',
      sourcePath: 'item:shield/base_shield',
      origin: 'mundane'
    });
  }
  for (const m of wornShieldExtraMods) {
    wornShieldMods.push(m);
  }
  const wornShieldBreakdown = resolveTypedModifiersWithBreakdown(wornShieldMods, stageContext);
  if (wornShieldBreakdown.total !== 0) {
    stage4EmittedMods.push(
      buildStage3CompoundEmittedModifier(
        wornShieldBreakdown,
        'shield',
        'worn_shield_substat',
        'item:shield/base_shield',
        'mundane'
      )
    );
  }

  // STAGE 4: Terminal Combat Stats
  const chaDeflection = Math.max(1, effectiveAbilityModifiersPartial.cha);
  let hasIncorporealDeflectionMod = false;
  const standaloneAcModifiers: StatModifier[] = rawStandaloneAcMods.map((m) => {
    if (m.sourceId === 'subtype:incorporeal:deflection_ac' || m.sourceId === 'incorporeal_cha_deflection') {
      hasIncorporealDeflectionMod = true;
      return {
        ...m,
        value: chaDeflection
      };
    }
    return m;
  });

  if (
    (input.isIncorporeal === true || stageSelfTagSet.has(DND35E_SUBTYPE_TAG.Incorporeal)) &&
    !hasIncorporealDeflectionMod
  ) {
    stage4EmittedMods.push({
      targetStat: 'ac',
      value: chaDeflection,
      bonusType: 'deflection',
      sourceId: 'incorporeal_cha_deflection',
      sourcePath: `${DND35E_SUBTYPE_TAG.Incorporeal}/deflection_ac`,
      origin: 'su'
    });
  }

  const sizeAcMod = sizeEffectModifiers.filter((m) => m.targetStat === 'ac');
  const squeezingPenalty = stageSelfTagSet.has('condition:squeezing');
  const squeezingAcMods: ReadonlyArray<StatModifier> = squeezingPenalty
    ? [
        {
          targetStat: 'ac',
          value: SQUEEZING_ATTACK_AND_AC_PENALTY,
          bonusType: 'untyped',
          sourceId: 'condition:squeezing:ac',
          sourcePath: 'condition:squeezing/ac'
        }
      ]
    : [];
  const allAcModifiers: StatModifier[] = [
    ...standaloneAcModifiers,
    ...stage4EmittedMods,
    ...sizeAcMod,
    ...squeezingAcMods
  ];

  const hasUncannyDodge = input.hasUncannyDodge === true;
  const effectiveMaxDex = input.maxDexBonus ?? stageContext.maxDexBonus;
  const effectiveDexMod =
    effectiveMaxDex !== undefined
      ? Math.min(effectiveAbilityModifiersPartial.dex, effectiveMaxDex)
      : effectiveAbilityModifiersPartial.dex;
  const flatFootedDex = hasUncannyDodge ? effectiveDexMod : Math.min(0, effectiveDexMod);
  const sizeContribution = SIZE_AC_AND_ATTACK_MODIFIERS[sizeResult.sizeCategory];

  const substatBreakdowns: Readonly<Record<string, StatResolutionBreakdown>> = {
    natural_armor_substat: naturalArmorBreakdown,
    worn_armor_substat: wornArmorBreakdown,
    worn_shield_substat: wornShieldBreakdown
  };

  const rawAcResolution = resolveTypedModifiersWithBreakdown(allAcModifiers, stageContext);
  const isAgainstIncorporealTouch =
    stageContext.againstIncorporealTouch === true ||
    stageContext.effectTags?.includes('attack:incorporeal_touch') === true;
  const rawTouchAcResolution = resolveTypedModifiersWithBreakdown(allAcModifiers, {
    ...stageContext,
    ignoreArmorAndNatural: true,
    ...(isAgainstIncorporealTouch ? { againstIncorporealTouch: true } : {})
  });
  const rawFlatFootedAcResolution = resolveTypedModifiersWithBreakdown(allAcModifiers, {
    ...stageContext,
    ignorePositiveDexAndDodge: !hasUncannyDodge
  });

  const acResolution = refineStage4AcBreakdownOriginLayers(rawAcResolution, substatBreakdowns);
  const touchAcResolution = refineStage4AcBreakdownOriginLayers(rawTouchAcResolution, substatBreakdowns);
  const flatFootedAcResolution = refineStage4AcBreakdownOriginLayers(rawFlatFootedAcResolution, substatBreakdowns);
  const footAcResolution = resolveTypedModifiersWithBreakdown(
    allAcModifiers.filter((m) => m.bonusType !== 'armor' && m.bonusType !== 'shield' && m.bonusType !== 'deflection'),
    stageContext
  );

  const acBreakdown: ACBreakdownDTO = {
    fullAC: DND35E_BASE_AC + effectiveDexMod + acResolution.total,
    touchAC: DND35E_BASE_AC + effectiveDexMod + touchAcResolution.total,
    flatFootedAC: DND35E_BASE_AC + flatFootedDex + flatFootedAcResolution.total,
    footAC: DND35E_BASE_AC + effectiveDexMod + footAcResolution.total,
    baseAC: DND35E_BASE_AC,
    dexContribution: effectiveDexMod,
    sizeContribution,
    modifierTotal: acResolution.total
  };

  const conMod = effectiveAbilityModifiersPartial.con;
  const chassis = aggregateProgressionChassis(input.tracks, conMod);
  const strMod = effectiveAbilityModifiersPartial.str;
  const dexMod = effectiveAbilityModifiersPartial.dex;

  const passiveNegativeLevels = Math.max(
    0,
    Math.floor(resolveTypedModifiers(modsByStat['negative_levels'] ?? [], stageContext))
  );
  const passiveNegSaveMods: ReadonlyArray<StatModifier> =
    passiveNegativeLevels > 0
      ? [
          {
            targetStat: 'save_all',
            value: -passiveNegativeLevels,
            bonusType: 'untyped',
            sourceId: 'condition:negative_level:passive:saves',
            sourcePath: 'condition:negative_level/passive/saves'
          }
        ]
      : [];

  const sharedSaveMods = [...(modsByStat['saves'] ?? []), ...(modsByStat['save_all'] ?? []), ...passiveNegSaveMods];
  const fortBreakdown = resolveTypedModifiersWithBreakdown(
    [...(modsByStat['fort'] ?? []), ...sharedSaveMods],
    stageContext
  );
  const refBreakdown = resolveTypedModifiersWithBreakdown(
    [...(modsByStat['ref'] ?? []), ...sharedSaveMods],
    stageContext
  );
  const willBreakdown = resolveTypedModifiersWithBreakdown(
    [...(modsByStat['will'] ?? []), ...sharedSaveMods],
    stageContext
  );

  const fortAbilityId = input.saveAbilityOverrides?.fort ?? 'con';
  const refAbilityId = input.saveAbilityOverrides?.ref ?? 'dex';
  const willAbilityId = input.saveAbilityOverrides?.will ?? 'wis';
  const fortAbilityMod = effectiveAbilityModifiersPartial[fortAbilityId];
  const refAbilityMod = effectiveAbilityModifiersPartial[refAbilityId];
  const willAbilityMod = effectiveAbilityModifiersPartial[willAbilityId];

  const saves: Record<SaveType, number> = {
    fort: chassis.baseSaves.fort + fortAbilityMod + fortBreakdown.total,
    ref: chassis.baseSaves.ref + refAbilityMod + refBreakdown.total,
    will: chassis.baseSaves.will + willAbilityMod + willBreakdown.total
  };
  const saveBreakdowns: Record<SaveType, DnD35SaveResolution> = {
    fort: {
      saveType: 'fort',
      baseSave: chassis.baseSaves.fort,
      abilityId: fortAbilityId,
      abilityModifier: fortAbilityMod,
      modifierBreakdown: fortBreakdown,
      total: saves.fort
    },
    ref: {
      saveType: 'ref',
      baseSave: chassis.baseSaves.ref,
      abilityId: refAbilityId,
      abilityModifier: refAbilityMod,
      modifierBreakdown: refBreakdown,
      total: saves.ref
    },
    will: {
      saveType: 'will',
      baseSave: chassis.baseSaves.will,
      abilityId: willAbilityId,
      abilityModifier: willAbilityMod,
      modifierBreakdown: willBreakdown,
      total: saves.will
    }
  };

  const attackMods: StatModifier[] = [...(modsByStat['attack'] ?? [])];
  if (passiveNegativeLevels > 0) {
    attackMods.push({
      targetStat: 'attack',
      value: -passiveNegativeLevels,
      bonusType: 'untyped',
      sourceId: 'condition:negative_level:passive:attack',
      sourcePath: 'condition:negative_level/passive/attack'
    });
  }
  if (stageSelfTagSet.has('condition:squeezing')) {
    attackMods.push({
      targetStat: 'attack',
      value: SQUEEZING_ATTACK_AND_AC_PENALTY,
      bonusType: 'untyped',
      sourceId: 'condition:squeezing:attack',
      sourcePath: 'condition:squeezing/attack'
    });
  }
  const sizeAtkMod = SIZE_METRICS[sizeResult.sizeCategory].attackAndAcModifier;
  const effectiveTotalBab = input.babEqualsCharacterLevel
    ? Math.max(chassis.totalBab, chassis.totalHD)
    : chassis.totalBab;
  const attackBonus = effectiveTotalBab + strMod + sizeAtkMod + resolveTypedModifiers(attackMods, stageContext);

  const damageMods = modsByStat['damage'] ?? [];
  const damageBonus = strMod + resolveTypedModifiers(damageMods, stageContext);

  const conIsNull = input.rawAbilities.con.base === null;
  const maxHpMods: StatModifier[] = [...(modsByStat['max_hp'] ?? [])];
  if (passiveNegativeLevels > 0) {
    maxHpMods.push({
      targetStat: 'max_hp',
      value: -passiveNegativeLevels * HP_PENALTY_PER_NEGATIVE_LEVEL,
      bonusType: 'untyped',
      sourceId: 'condition:negative_level:passive:max_hp',
      sourcePath: 'condition:negative_level/passive/max_hp'
    });
  }
  const maxHpBonus = resolveTypedModifiers(maxHpMods, stageContext);
  const usesProvidedBaseMaxHp = input.baseMaxHp !== undefined && input.baseMaxHp > 0;
  const baseHp = usesProvidedBaseMaxHp ? input.baseMaxHp : chassis.maxHp;
  let conHpDelta = 0;
  if (usesProvidedBaseMaxHp && !conIsNull && chassis.totalHD > 0) {
    const rawConMod = computeAbilityModifier(computeEffectiveAbilityScore(input.rawAbilities.con, 0));
    conHpDelta = (conMod - rawConMod) * chassis.totalHD;
  }
  const maxHp = Math.max(1, baseHp + conHpDelta + maxHpBonus);
  const deathThresholdMods = [
    ...(modsByStat['death_hp_threshold'] ?? []),
    ...(modsByStat['negative_hp_threshold'] ?? [])
  ];
  const rawDeathThresholdMod = resolveTypedModifiers(deathThresholdMods, stageContext);
  const deathHpThreshold = conIsNull ? 0 : DND35E_DEATH_HP_THRESHOLD - Math.abs(rawDeathThresholdMod);

  const speedMods = [
    ...(modsByStat['speed'] ?? []),
    ...(modsByStat['land_speed'] ?? []),
    ...(modsByStat['speed:land'] ?? [])
  ];
  const speedBreakdown = resolveTypedModifiersWithBreakdown(speedMods, stageContext);
  const baseMovement = input.baseMovementSpeeds ?? {};
  const rawBaseSpeed = input.baseSpeed ?? baseMovement.land ?? 30;
  const rawBaseLandSpeed = baseMovement.land ?? input.baseSpeed ?? 30;
  const hasteActive = stageContext.selfTags?.includes(DND35E_COMBAT_EFFECT_TAG.HasteActive) === true;

  const computeEffectiveLandSpeed = (baseVal: number): number => {
    let bonus = speedBreakdown.total;
    if (hasteActive && bonus > 0) {
      const nonEnhancementBonus = speedBreakdown.activeModifiers
        .filter((m) => m.bonusType !== 'enhancement')
        .reduce((sum, m) => sum + m.value, 0);
      const normalSpeed = Math.max(0, baseVal + nonEnhancementBonus);
      const maxHasteGain = Math.max(0, normalSpeed * (HASTE_SPEED_CAP_MULTIPLIER - 1));
      const enhancementOverCap = speedBreakdown.activeModifiers
        .filter((m) => m.bonusType === 'enhancement' && m.value > maxHasteGain)
        .reduce((maxExcess, m) => Math.max(maxExcess, m.value - maxHasteGain), 0);
      if (enhancementOverCap > 0) {
        bonus -= enhancementOverCap;
      }
    }
    const rawTotal = Math.max(0, baseVal + bonus);
    return input.halveMovementSpeed === true ? Math.max(5, Math.floor(rawTotal / 10) * 5) : rawTotal;
  };

  const speed = computeEffectiveLandSpeed(rawBaseSpeed);
  const landSpeedFt = computeEffectiveLandSpeed(rawBaseLandSpeed);

  const flyModTotal = resolveTypedModifiers(
    [...(modsByStat['speed:fly'] ?? []), ...(modsByStat['fly_speed'] ?? [])],
    stageContext
  );
  const swimModTotal = resolveTypedModifiers(
    [...(modsByStat['speed:swim'] ?? []), ...(modsByStat['swim_speed'] ?? [])],
    stageContext
  );
  const climbModTotal = resolveTypedModifiers(
    [...(modsByStat['speed:climb'] ?? []), ...(modsByStat['climb_speed'] ?? [])],
    stageContext
  );
  const burrowModTotal = resolveTypedModifiers(
    [...(modsByStat['speed:burrow'] ?? []), ...(modsByStat['burrow_speed'] ?? [])],
    stageContext
  );
  const selfTags = stageContext.selfTags ?? [];
  const hasHeavyArmorOrLoad = selfTags.includes('armor:heavy') || selfTags.includes('load:heavy');
  const hasMediumArmorOrLoad = selfTags.includes('armor:medium') || selfTags.includes('load:medium');
  const flyBlockedByArmorOrLoad =
    hasHeavyArmorOrLoad || (hasMediumArmorOrLoad && input.allowFlyInMediumArmorOrLoad !== true);
  const mults = input.movementSpeedFromLandMultipliers;
  const computeModeSpeed = (mode: 'fly' | 'swim' | 'climb' | 'burrow', modTotal: number): number | undefined => {
    const modeMult =
      mode === 'swim' ? Math.max(mults?.swim ?? 0, input.swimSpeedStepUp === true ? 0.5 : 0) : (mults?.[mode] ?? 0);
    const derivedFromLand = modeMult > 0 ? Math.floor(landSpeedFt * modeMult) : undefined;
    const baseMode = baseMovement[mode];
    const hasBaseOrDerived = baseMode !== undefined || derivedFromLand !== undefined;
    if (!hasBaseOrDerived && modTotal <= 0) return undefined;
    const effectiveBase = Math.max(baseMode ?? 0, derivedFromLand ?? 0);
    return Math.max(0, effectiveBase + modTotal);
  };
  const rawFlySpeed = computeModeSpeed('fly', flyModTotal);
  const effectiveFlySpeed = rawFlySpeed !== undefined ? (flyBlockedByArmorOrLoad ? 0 : rawFlySpeed) : undefined;
  const effectiveSwimSpeed = computeModeSpeed('swim', swimModTotal);
  const effectiveClimbSpeed = computeModeSpeed('climb', climbModTotal);
  const effectiveBurrowSpeed = computeModeSpeed('burrow', burrowModTotal);
  const derivedMovementSpeedsFt: Readonly<Partial<Record<'land' | 'fly' | 'swim' | 'climb' | 'burrow', number>>> = {
    land: landSpeedFt,
    ...(effectiveFlySpeed !== undefined ? { fly: effectiveFlySpeed } : {}),
    ...(effectiveSwimSpeed !== undefined ? { swim: effectiveSwimSpeed } : {}),
    ...(effectiveClimbSpeed !== undefined ? { climb: effectiveClimbSpeed } : {}),
    ...(effectiveBurrowSpeed !== undefined ? { burrow: effectiveBurrowSpeed } : {})
  };

  const fortificationMods = modsByStat['fortification'] ?? [];
  const rawFortification = resolveTypedModifiers(fortificationMods, stageContext);
  const fortificationPercent = Math.min(100, Math.max(0, rawFortification));

  const magicalConcealmentMods = [
    ...(modsByStat[DND35E_STAT_TARGET.MagicalConcealment] ?? []),
    ...(modsByStat['miss_chance'] ?? []),
    ...(modsByStat['concealment'] ?? [])
  ];
  const magicalConcealmentPercent = Math.min(
    100,
    Math.max(0, resolveTypedModifiers(magicalConcealmentMods, stageContext))
  );
  const naturalConcealmentMods = modsByStat[DND35E_STAT_TARGET.NaturalConcealment] ?? [];
  const naturalConcealmentPercent = Math.min(
    100,
    Math.max(0, resolveTypedModifiers(naturalConcealmentMods, stageContext))
  );
  const nonVisualMissChanceMods = modsByStat[DND35E_STAT_TARGET.NonVisualMissChance] ?? [];
  const nonVisualMissChancePercent = Math.min(
    100,
    Math.max(0, resolveTypedModifiers(nonVisualMissChanceMods, stageContext))
  );
  const outgoingMissChanceMods = modsByStat[DND35E_STAT_TARGET.OutgoingMissChance] ?? [];
  const outgoingMissChancePercent = Math.min(
    100,
    Math.max(0, resolveTypedModifiers(outgoingMissChanceMods, stageContext))
  );
  const concealmentMissChancePercent = Math.max(magicalConcealmentPercent, naturalConcealmentPercent);

  const flankingMods = [...(modsByStat['flanking_attack_bonus'] ?? []), ...(modsByStat['flanking_bonus'] ?? [])];
  const flankingBonus = FLANKING_ATTACK_BONUS + resolveTypedModifiers(flankingMods, stageContext);

  const initiativeMods = modsByStat['initiative'] ?? [];
  const initiativeBonus = dexMod + resolveTypedModifiers(initiativeMods, stageContext);

  const energyResistances: Record<string, number> = {};
  for (const [statKey, mods] of Object.entries(modsByStat)) {
    if (!statKey.startsWith(DND35E_ENERGY_RESISTANCE_STAT_PREFIX)) continue;
    const element = statKey.slice(DND35E_ENERGY_RESISTANCE_STAT_PREFIX.length);
    if (!element) continue;
    const resolvedVal = resolveTypedModifiers(mods, stageContext);
    if (resolvedVal > 0) {
      energyResistances[element] = resolvedVal;
    }
  }

  return {
    effectiveSize: sizeResult.sizeCategory,
    sizeRankIndex: sizeResult.rankIndex,
    sizeWinningSourcePath: sizeResult.winningSourcePath,
    effectiveAbilities: effectiveAbilitiesPartial,
    effectiveAbilityModifiers: effectiveAbilityModifiersPartial,
    abilityBreakdowns: abilityBreakdownsPartial,
    naturalArmorBreakdown,
    wornArmorBreakdown,
    wornShieldBreakdown,
    acBreakdown,
    acResolution,
    touchAcResolution,
    flatFootedAcResolution,
    attackBonus,
    effectiveBab: effectiveTotalBab,
    damageBonus,
    maxHp,
    deathHpThreshold,
    saves,
    saveBreakdowns,
    speed,
    derivedMovementSpeedsFt,
    flankingBonus,
    initiativeBonus,
    initiative: initiativeBonus,
    ...(Object.keys(energyResistances).length > 0 ? { energyResistances } : {}),
    ...(fortificationPercent > 0 ? { fortificationPercent } : {}),
    ...(concealmentMissChancePercent > 0 ? { concealmentMissChancePercent } : {}),
    ...(magicalConcealmentPercent > 0 ? { magicalConcealmentPercent } : {}),
    ...(naturalConcealmentPercent > 0 ? { naturalConcealmentPercent } : {}),
    ...(nonVisualMissChancePercent > 0 ? { nonVisualMissChancePercent } : {}),
    ...(outgoingMissChancePercent > 0 ? { outgoingMissChancePercent } : {})
  };
}
