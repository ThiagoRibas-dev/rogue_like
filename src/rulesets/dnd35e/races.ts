import { buildCreatureTypeAndSubtypeModifiers } from './semantic_tags.ts';
import { DND35E_PSIONICS_KEY, DND35E_TRAIT_TAG } from './constants/protocol_keys.constants.ts';
import { resolveDragonTierSnapshot } from './families/dragon_tier_effects.ts';
import { evaluateEffectBundle } from './effect_bundle.ts';
import type {
  DnD35ActorPsiLikeAbilityEntry,
  DnD35ActorSpellLikeAbilityEntry,
  DnD35EntityData,
  HitDieTrack,
  StatModifier
} from './types/dnd35e.types.ts';
import type {
  DnD35CreatureTypeEngine,
  DnD35ProgressionTier,
  DnD35RaceDefinition,
  DnD35SubtypeDefinition
} from './types/dnd35e_system.types.ts';

/**
 * Result of applying an SRD 3.5e Race Definition to an actor's chassis.
 */
export interface AppliedRaceResult {
  readonly entityData: DnD35EntityData;
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly ecl: number;
}

/**
 * Merges daily usage counts for SLA/PLA grants where `0` denotes unlimited At-Will usage.
 * If either previous or incoming count is `0`, At-Will (`0`) wins; otherwise keeps the higher limit.
 *
 * @param prev Existing `usesPerDay`, if any.
 * @param next Incoming `usesPerDay`.
 * @returns Merged `usesPerDay` count (`0` = At-Will).
 */
export function mergeSlaUsesPerDay(prev: number | undefined, next: number): number {
  if (prev === undefined) return next;
  if (prev === 0 || next === 0) return 0;
  return Math.max(prev, next);
}

/**
 * Resolves automatic languages for a race definition: respects explicit `race.automaticLanguages`
 * when declared, suppresses default `'common'` for mindless or non-vocal creature types, and keeps
 * `['common']` fallback for vocal intelligent humanoids.
 */
export function resolveRaceAutomaticLanguages(
  race: Pick<DnD35RaceDefinition, 'automaticLanguages'>,
  creatureTypeEngine?: Pick<DnD35CreatureTypeEngine, 'hasIntelligenceScore' | 'nonVocalEvenWhenIntelligent'>
): ReadonlyArray<string> {
  if (race.automaticLanguages !== undefined) {
    return race.automaticLanguages;
  }
  if (creatureTypeEngine?.hasIntelligenceScore === false || creatureTypeEngine?.nonVocalEvenWhenIntelligent === true) {
    return [];
  }
  return ['common'];
}

/** Collects tag-scoped incoming damage multipliers declared across race and active subtypes. */
export function collectRaceIncomingDamageMultipliers(
  race: Pick<DnD35RaceDefinition, 'incomingDamageMultipliers'> | undefined,
  subtypes: ReadonlyArray<string>,
  subtypesRegistry?: Readonly<Record<string, DnD35SubtypeDefinition>>
): ReadonlyArray<{ readonly effectTagsAny: ReadonlyArray<string>; readonly multiplier: number }> {
  const out: Array<{ readonly effectTagsAny: ReadonlyArray<string>; readonly multiplier: number }> = [
    ...(race?.incomingDamageMultipliers ?? [])
  ];
  if (subtypesRegistry) {
    for (const subId of subtypes) {
      const subDef = subtypesRegistry[subId];
      if (!subDef?.incomingDamageMultipliers?.length) continue;
      out.push(...subDef.incomingDamageMultipliers);
    }
  }
  return out;
}

/** Minimum intelligence score for sentient playable characters (`3`). */
const MIN_SENTIENT_INT = 3;

/** Default semantic tags emitted by special attack descriptors when omitted in JSON. */
const DEFAULT_SPECIAL_ATTACK_TAGS: ReadonlyArray<string> = [DND35E_TRAIT_TAG.SpecialAttack];

/** Default semantic tags emitted by racial breathWeapon descriptors when omitted in JSON. */
const DEFAULT_BREATH_WEAPON_TAGS: ReadonlyArray<string> = [
  DND35E_TRAIT_TAG.SpecialAttack,
  'special_attack:breath_weapon'
];

/**
 * Evaluates all declarative racial mechanics on a `DnD35RaceDefinition` (trait bundles,
 * tag-conditional modifiers, and racial save bonuses), returning resolved `StatModifier`s
 * with hierarchical `sourcePath` provenance and any granted tags.
 *
 * @param race SRD Race definition.
 * @param suppressedBundles Optional list of suppressed effect bundle IDs.
 * @returns Object with generated `statModifiers` and `grantedTags`.
 */
export function evaluateRacialModifiers(
  race: DnD35RaceDefinition,
  suppressedBundles: ReadonlyArray<string> = []
): {
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly grantedTags: ReadonlyArray<string>;
} {
  const statModifiers: StatModifier[] = [];
  const grantedTags: string[] = [];
  const raceRootPath = `race:${race.id}`;

  if (race.unencumberedSpeedInHeavyArmor) {
    grantedTags.push(DND35E_TRAIT_TAG.UnencumberedSpeed);
  }

  for (const bw of race.breathWeapons ?? []) {
    grantedTags.push(...(bw.grantedTags ?? DEFAULT_BREATH_WEAPON_TAGS));
    if (!grantedTags.includes(DND35E_TRAIT_TAG.SpecialAttack)) {
      grantedTags.push(DND35E_TRAIT_TAG.SpecialAttack);
    }
    if (!grantedTags.includes('special_attack:breath_weapon')) {
      grantedTags.push('special_attack:breath_weapon');
    }
  }

  for (const nw of race.naturalWeapons ?? []) {
    for (const rider of nw.riders ?? []) {
      grantedTags.push(...(rider.grantedTags ?? DEFAULT_SPECIAL_ATTACK_TAGS));
      grantedTags.push(`special_attack:${rider.type}`);
      grantedTags.push(`special_attack:${rider.riderId}`);
    }
  }

  for (const bundle of race.traitBundles ?? []) {
    const evalRes = evaluateEffectBundle(bundle, raceRootPath, suppressedBundles);
    if (!evalRes.isActive) continue;
    statModifiers.push(...evalRes.statModifiers);
    grantedTags.push(...evalRes.grantedTags);
  }

  for (const cm of race.conditionalModifiers ?? []) {
    statModifiers.push({
      targetStat: cm.target,
      value: cm.value,
      bonusType: cm.type,
      sourceId: `race:${race.id}:${cm.id}`,
      sourcePath: `${raceRootPath}/trait:${cm.id}`,
      origin: 'ex',
      condition: cm.condition
    });
  }

  if (race.saveBonuses) {
    for (const saveKey of ['fort', 'ref', 'will'] as const) {
      const val = race.saveBonuses[saveKey];
      if (val !== undefined) {
        statModifiers.push({
          targetStat: `save_${saveKey}`,
          value: val,
          bonusType: 'racial',
          sourceId: `race:${race.id}:save_${saveKey}`,
          sourcePath: `${raceRootPath}/save:${saveKey}`,
          origin: 'ex'
        });
      }
    }
  }

  return { statModifiers, grantedTags };
}

/**
 * Applies an SRD 3.5e Race Definition to a base actor entity data record,
 * returning updated ability scores, size, speed, senses, SR, racial HD tracks,
 * `traitBundles`, and tag-conditional `StatModifier[]` (e.g., Dwarf +4 dodge AC vs Giants, +1 attack vs Orcs).
 *
 * @param base Base entity data chassis.
 * @param race SRD Race definition.
 * @param creatureTypeEngine Optional Creature Type RHD engine definition (`creatureTypes[race.creatureType]`).
 * @returns AppliedRaceResult with updated DnD35EntityData, StatModifiers, and ECL.
 */
export function applyRaceToActorChassis(
  base: DnD35EntityData,
  race: DnD35RaceDefinition,
  creatureTypeEngine?: DnD35CreatureTypeEngine,
  options?: {
    readonly tierId?: string | undefined;
    readonly startingRacialHdCount?: number | undefined;
    readonly subtypesRegistry?: Readonly<Record<string, DnD35SubtypeDefinition>> | undefined;
  }
): AppliedRaceResult {
  const tierSnap = options?.tierId ? resolveDragonTierSnapshot(race, options.tierId) : undefined;
  // Horizon 1 immutability: bake ONLY Tier 0 race.abilityAdjustments into abilityScores.base;
  // active progression tier deltas are projected non-destructively in the DAG.
  const effectiveAdj = {
    str: race.abilityAdjustments.str,
    dex: race.abilityAdjustments.dex,
    con: race.abilityAdjustments.con,
    int: race.abilityAdjustments.int,
    wis: race.abilityAdjustments.wis,
    cha: race.abilityAdjustments.cha
  };
  const nextScores: Record<
    string,
    { base: number | null; inherentBonus: number; damage: number; drain: number; tempPenalty: number }
  > = {};
  const stats = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

  for (const s of stats) {
    const current = base.abilityScores[s];
    const rawAdj = effectiveAdj[s];
    if (
      rawAdj === null ||
      (s === 'con' && creatureTypeEngine?.hasConstitutionScore === false) ||
      (s === 'int' && creatureTypeEngine?.hasIntelligenceScore === false)
    ) {
      nextScores[s] = {
        base: null,
        inherentBonus: 0,
        damage: 0,
        drain: 0,
        tempPenalty: 0
      };
      continue;
    }

    const adjustment = rawAdj ?? 0;
    if (current.base === null) {
      nextScores[s] = { ...current };
    } else {
      let finalBase = current.base + adjustment;
      if (s === 'int') {
        finalBase = Math.max(MIN_SENTIENT_INT, finalBase);
      } else {
        finalBase = Math.max(1, finalBase);
      }
      nextScores[s] = {
        ...current,
        base: finalBase
      };
    }
  }

  // Racial Hit Dice tracks (e.g. Bugbear 3d8 Humanoid, Ogre 4d8 Giant)
  let nextTracks: ReadonlyArray<HitDieTrack> = base.tracks;
  const rhdCount =
    options?.startingRacialHdCount !== undefined
      ? Math.max(0, options.startingRacialHdCount)
      : (tierSnap?.tier.hitDice ?? race.rhdProgression?.baseHdCount ?? race.racialHitDice?.count ?? 0);
  let racialHdCount = 0;

  if (rhdCount > 0) {
    racialHdCount = rhdCount;
    const hitDieSides = race.racialHitDice?.hitDieSides ?? creatureTypeEngine?.hitDieSides ?? 8;
    const babCurve = race.racialHitDice?.babCurve ?? creatureTypeEngine?.babCurve ?? 'three_quarters';
    let fortCurve =
      race.rhdProgression?.saveCurveOverrides?.fortCurve ??
      race.racialHitDice?.fortCurve ??
      creatureTypeEngine?.fortCurve ??
      'good';
    let refCurve =
      race.rhdProgression?.saveCurveOverrides?.refCurve ??
      race.racialHitDice?.refCurve ??
      creatureTypeEngine?.refCurve ??
      'poor';
    let willCurve =
      race.rhdProgression?.saveCurveOverrides?.willCurve ??
      race.racialHitDice?.willCurve ??
      creatureTypeEngine?.willCurve ??
      'poor';

    if (creatureTypeEngine?.goodSaveBySubtype) {
      for (const sub of race.subtypes) {
        const subSaves = creatureTypeEngine.goodSaveBySubtype[sub];
        if (subSaves) {
          fortCurve = subSaves.fortCurve;
          refCurve = subSaves.refCurve;
          willCurve = subSaves.willCurve;
          break;
        }
      }
    }

    const skillPointsPerLevel = race.racialHitDice?.skillPointsPerLevel ?? creatureTypeEngine?.skillPointsPerLevel ?? 2;

    const racialTrack: HitDieTrack = {
      trackId: `racial_${race.id}`,
      levels: rhdCount,
      hitDieSides,
      babCurve,
      fortCurve,
      refCurve,
      willCurve,
      skillPointsPerLevel,
      trackCategory: 'racial_hd'
    };
    nextTracks = [
      racialTrack,
      ...base.tracks.filter((t) => !t.trackId.startsWith('racial_') && t.trackCategory !== 'racial_hd')
    ];
  }

  const classHdCount = base.tracks
    .filter((t) => !t.trackId.startsWith('racial_') && t.trackCategory !== 'racial_hd')
    .reduce((sum, t) => sum + t.levels, 0);
  const totalHd = Math.max(1, racialHdCount + classHdCount);

  // Spell Resistance Formula: base + perHitDie * totalHd (e.g. Drow / Svirfneblin 11 + HD)
  let spellResistance = base.spellResistance ?? race.spellResistance;
  if (race.spellResistanceFormula) {
    const computedSr = race.spellResistanceFormula.base + race.spellResistanceFormula.perHitDie * totalHd;
    spellResistance = Math.max(spellResistance ?? 0, computedSr);
  }

  let powerResistance = base.powerResistance ?? race.powerResistance;
  if (race.powerResistanceFormula) {
    let computedPr = race.powerResistanceFormula.base + race.powerResistanceFormula.perHitDie * totalHd;
    if (race.powerResistanceFormula.min !== undefined) {
      computedPr = Math.max(race.powerResistanceFormula.min, computedPr);
    }
    if (race.powerResistanceFormula.max !== undefined) {
      computedPr = Math.min(race.powerResistanceFormula.max, computedPr);
    }
    powerResistance = Math.max(powerResistance ?? 0, computedPr);
  }

  const plaMap = new Map<string, DnD35ActorPsiLikeAbilityEntry>();
  for (const prevPla of base.psiLikeAbilities ?? []) {
    plaMap.set(prevPla.powerId, prevPla);
  }
  for (const [hdStr, grants] of Object.entries(race.plaUnlocksByHd ?? {})) {
    const minHd = Number(hdStr);
    if (Number.isNaN(minHd) || totalHd < minHd) continue;
    for (const grant of grants) {
      const prev = plaMap.get(grant.powerId);
      plaMap.set(grant.powerId, {
        powerId: grant.powerId,
        usesPerDay: mergeSlaUsesPerDay(prev?.usesPerDay, grant.usesPerDay),
        manifesterLevelSource: grant.manifesterLevelSource,
        scalingAbility: grant.scalingAbility,
        sourceId: race.id
      });
    }
  }
  const psiLikeAbilities = plaMap.size > 0 ? Array.from(plaMap.values()) : base.psiLikeAbilities;
  const spellLikeAbilities = collectRaceSlaUnlocks(race, totalHd, tierSnap?.tier, base.spellLikeAbilities);

  // Sensory Profile
  const darkvisionRangeFt = Math.max(
    base.senses?.darkvisionRangeFt ?? 0,
    race.senses?.darkvisionRangeFt ?? 0,
    race.darkvisionFt ?? 0
  );
  const lowLightVision =
    (base.senses?.lowLightVision ?? false) || (race.senses?.lowLightVision ?? false) || (race.lowLightVision ?? false);
  const senses = {
    lowLightVision,
    darkvisionRangeFt,
    blindsenseRangeFt: Math.max(base.senses?.blindsenseRangeFt ?? 0, race.senses?.blindsenseRangeFt ?? 0),
    blindsightRangeFt: Math.max(base.senses?.blindsightRangeFt ?? 0, race.senses?.blindsightRangeFt ?? 0),
    tremorsenseRangeFt: Math.max(base.senses?.tremorsenseRangeFt ?? 0, race.senses?.tremorsenseRangeFt ?? 0),
    scentRangeFt: Math.max(base.senses?.scentRangeFt ?? 0, race.senses?.scentRangeFt ?? 0)
  };

  const effectiveSize = tierSnap?.tier.sizeCategory ?? race.size;
  const effectiveLa = tierSnap?.levelAdjustment ?? race.levelAdjustment ?? 0;
  const effectiveMove: DnD35EntityData['movementModes'] = tierSnap?.movementModes ?? {
    ...base.movementModes,
    ...(race.movementModes ?? {}),
    land: race.movementModes?.land ?? race.baseLandSpeedFt
  };

  // Natural Armor (Tier 0 base only — progression tier NA delta is projected non-destructively in the DAG)
  const naturalArmorBonus = Math.max(base.naturalArmorBonus, race.naturalArmorBonus ?? 0);

  // Energy Resistances
  const energyResistance: Record<string, number> = { ...base.energyResistance };
  if (race.energyResistances) {
    for (const [key, val] of Object.entries(race.energyResistances)) {
      energyResistance[key] = Math.max(energyResistance[key] ?? 0, val);
    }
  }

  // Subtypes & Racial Effect Providers
  const raceRootPath = `race:${race.id}`;
  const suppressedBundles = base.suppressedBundleIds ?? [];
  const racialMods = evaluateRacialModifiers(race, suppressedBundles);
  const subtypes = Array.from(new Set([...(base.subtypes ?? []), ...race.subtypes, ...racialMods.grantedTags]));

  const chaScore = nextScores['cha']?.base;
  const chaMod = chaScore !== null && chaScore !== undefined ? Math.floor((chaScore - 10) / 2) : 0;
  const creatureTypeMods = buildCreatureTypeAndSubtypeModifiers(race.creatureType, subtypes, chaMod, raceRootPath);

  const statModifiers: StatModifier[] = [
    ...(base.statModifiers ?? []),
    ...racialMods.statModifiers,
    ...creatureTypeMods,
    ...((race.powerPointsBonus ?? 0) > 0
      ? [
          {
            targetStat: `${DND35E_PSIONICS_KEY.PowerPointsPoolId}_per_day`,
            value: race.powerPointsBonus,
            bonusType: 'untyped' as const,
            sourceId: `race:${race.id}:power_points`,
            sourcePath: `${raceRootPath}/trait:power_points`,
            origin: 'ex' as const
          }
        ]
      : [])
  ];

  const legacyClasslessFeats = race.defaultClassLevels && race.defaultClassLevels.length > 0 ? [] : (race.feats ?? []);
  const racialBonusFeats = [...legacyClasslessFeats, ...(race.racialBonusFeats ?? [])];
  const feats = Array.from(new Set([...(base.feats ?? []), ...racialBonusFeats, ...(tierSnap?.unlockedFeats ?? [])]));
  const finalStatModifiers = [...statModifiers, ...(tierSnap?.unlockedModifiers ?? [])];

  const ecl = totalHd + effectiveLa;
  const raceAutoLangs = resolveRaceAutomaticLanguages(race, creatureTypeEngine);
  const mergedLanguages =
    (base.languages?.length ?? 0) > 0 || raceAutoLangs.length > 0
      ? Array.from(new Set([...(base.languages ?? []), ...raceAutoLangs]))
      : undefined;

  const tierSpellRes = tierSnap?.tier.spellResistance ?? spellResistance;
  const tierDr = tierSnap?.tier.damageReduction ?? race.damageReduction;
  const effectiveNaturalWeapons =
    tierSnap && tierSnap.naturalWeapons.length > 0
      ? [...tierSnap.naturalWeapons]
      : race.naturalWeapons.length > 0
        ? race.naturalWeapons
        : base.naturalWeapons;

  const allSubtypes = Array.from(new Set([...subtypes, ...(tierSnap?.unlockedTags ?? [])]));
  const immunitySet = new Set<string>([
    ...(base.immunities ?? []),
    ...(race.immunities ?? []),
    ...(creatureTypeEngine?.immunities ?? [])
  ]);
  const vulnerabilitySet = new Set<string>([...(base.vulnerabilities ?? []), ...(race.vulnerabilities ?? [])]);
  if (options?.subtypesRegistry) {
    for (const subId of allSubtypes) {
      const subDef = options.subtypesRegistry[subId];
      if (!subDef) continue;
      for (const imm of subDef.immunities ?? []) immunitySet.add(imm);
      for (const vuln of subDef.vulnerabilities ?? []) vulnerabilitySet.add(vuln);
      for (const [elem, val] of Object.entries(subDef.energyResistances ?? {})) {
        energyResistance[elem] = Math.max(energyResistance[elem] ?? 0, val);
      }
      for (const tb of subDef.traitBundles ?? []) {
        for (const imm of tb.immunities ?? []) immunitySet.add(imm);
        for (const vuln of tb.vulnerabilities ?? []) vulnerabilitySet.add(vuln);
        for (const [elem, val] of Object.entries(tb.energyResistances ?? {})) {
          energyResistance[elem] = Math.max(energyResistance[elem] ?? 0, val);
        }
      }
    }
  }
  const mergedImmunities = Array.from(immunitySet);
  const mergedVulnerabilities = Array.from(vulnerabilitySet);
  const mergedMultipliers = collectRaceIncomingDamageMultipliers(race, allSubtypes, options?.subtypesRegistry);

  const updatedEntityData: DnD35EntityData = {
    ...base,
    raceId: race.id,
    creatureType: race.creatureType,
    subtypes: allSubtypes,
    ...(mergedImmunities.length > 0 ? { immunities: mergedImmunities } : {}),
    ...(mergedVulnerabilities.length > 0 ? { vulnerabilities: mergedVulnerabilities } : {}),
    ...(mergedMultipliers.length > 0 ? { incomingDamageMultipliers: mergedMultipliers } : {}),
    ...(tierSnap !== undefined ? { ageCategoryId: tierSnap.tier.tierId } : {}),
    ...(mergedLanguages !== undefined ? { languages: mergedLanguages } : {}),
    sizeCategory: effectiveSize,
    abilityScores: nextScores as unknown as DnD35EntityData['abilityScores'],
    tracks: nextTracks,
    naturalArmorBonus,
    energyResistance,
    ...(tierDr !== undefined ? { damageReduction: tierDr } : {}),
    ...(tierSpellRes !== undefined ? { spellResistance: tierSpellRes } : {}),
    ...(powerResistance !== undefined ? { powerResistance } : {}),
    ...(psiLikeAbilities !== undefined ? { psiLikeAbilities } : {}),
    ...(spellLikeAbilities !== undefined ? { spellLikeAbilities } : {}),
    senses,
    movementModes: effectiveMove,
    levelAdjustment: effectiveLa,
    anatomyBodyPlan: race.anatomyBodyPlan ?? base.anatomyBodyPlan ?? 'humanoid_biped',
    naturalWeapons: effectiveNaturalWeapons,
    hasPounce: race.hasPounce || base.hasPounce,
    feats,
    ...(tierSnap?.tier.cr !== undefined ? { cr: tierSnap.tier.cr } : race.cr !== undefined ? { cr: race.cr } : {}),
    statModifiers: finalStatModifiers
  };

  return {
    entityData: updatedEntityData,
    statModifiers: finalStatModifiers,
    ecl
  };
}

/**
 * Collects unlocked Spell-Like Abilities (`race.slaUnlocksByTier`) for the actor's
 * current Hit Dice or RHD progression tier and merges them with any pre-existing SLAs.
 *
 * @param race Race definition holding `slaUnlocksByTier`.
 * @param totalHd Actor's total Hit Dice.
 * @param activeTier Optional active RHD tier (e.g., Dragon age category).
 * @param existingSlas Optional pre-existing SLAs to merge with.
 * @returns Merged `DnD35ActorSpellLikeAbilityEntry[]`, or `existingSlas` when empty.
 */
export function collectRaceSlaUnlocks(
  race: DnD35RaceDefinition,
  totalHd: number,
  activeTier?: Pick<DnD35ProgressionTier, 'tierId' | 'tierIndex'>,
  existingSlas?: ReadonlyArray<DnD35ActorSpellLikeAbilityEntry>
): ReadonlyArray<DnD35ActorSpellLikeAbilityEntry> | undefined {
  const slaMap = new Map<string, DnD35ActorSpellLikeAbilityEntry>();
  for (const prevSla of existingSlas ?? []) {
    slaMap.set(prevSla.spellId, prevSla);
  }
  for (const [tierKey, grants] of Object.entries(race.slaUnlocksByTier ?? {})) {
    const numericKey = Number(tierKey);
    const isNumeric = !Number.isNaN(numericKey);
    const matches =
      tierKey === 'all' ||
      (activeTier !== undefined &&
        (tierKey === activeTier.tierId || (isNumeric && numericKey <= activeTier.tierIndex))) ||
      (activeTier === undefined && isNumeric && numericKey <= totalHd);
    if (!matches) continue;
    for (const grant of grants) {
      const prev = slaMap.get(grant.spellId);
      const resolvedFormula: DnD35ActorSpellLikeAbilityEntry['casterLevelFormula'] =
        grant.casterLevelFormula ?? (grant.casterLevel !== undefined ? 'fixed' : 'total_hd');
      const resolvedSharedPoolId = grant.sharedPoolId ?? prev?.sharedPoolId;
      slaMap.set(grant.spellId, {
        spellId: grant.spellId,
        usesPerDay: mergeSlaUsesPerDay(prev?.usesPerDay, grant.usesPerDay),
        ...(resolvedSharedPoolId !== undefined ? { sharedPoolId: resolvedSharedPoolId } : {}),
        casterLevelFormula: resolvedFormula,
        ...(grant.casterLevel !== undefined
          ? { fixedCasterLevel: grant.casterLevel }
          : prev?.fixedCasterLevel !== undefined
            ? { fixedCasterLevel: prev.fixedCasterLevel }
            : {}),
        scalingAbility: grant.scalingAbility,
        sourceId: race.id
      });
    }
  }
  return slaMap.size > 0 ? Array.from(slaMap.values()) : existingSlas;
}
