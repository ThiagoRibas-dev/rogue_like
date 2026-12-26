import { computeAbilityModifier, computeEffectiveAbilityScore, createAbilityScoreState } from './abilities.ts';
import { hydrateRaceAsArchetype } from './archetype/race_hydrator.ts';
import {
  advanceMonsterByHitDice,
  buildAdvancementEntryModifiers,
  resolveAdvancementEntryForHitDice
} from './creature_advancement.ts';
import { resolveWeightedSpellLoadout } from './magic/spell_loadout_resolver.ts';
import { buildHitDieTrackFromClass, computeEffectiveClassCastingLevel } from './progression.ts';
import {
  buildClassAndDomainEffectModifiers,
  collectActiveGrantedAndVirtualFeats
} from './progression/ledger_modifiers.ts';
import {
  buildActorSpellbooksByClass,
  collectActiveClassFeaturesAndPools,
  collectFeatExpandedClassSpells
} from './progression/ledger_features_spells.ts';
import { resolveActiveProgressionTier } from './families/dragon_tier_effects.ts';
import { foldProgressionTierSnapshot } from './families/progression_tier_projection.ts';
import {
  collectRaceIncomingDamageMultipliers,
  collectRaceSlaUnlocks,
  evaluateRacialModifiers,
  resolveRaceAutomaticLanguages
} from './races.ts';
import { buildCreatureTypeAndSubtypeModifiers } from './semantic_tags.ts';
import type { AbilityScoresRecord, DnD35EntityData, StatModifier } from './types/dnd35e.types.ts';
import type {
  DnD35Archetype,
  DnD35ClassDefinition,
  DnD35CreatureTypeEngine,
  DnD35DomainDefinition,
  DnD35FeatDefinition,
  DnD35RaceDefinition,
  DnD35SpellDefinition,
  DnD35SubtypeDefinition,
  DnD35SystemContent
} from './types/dnd35e_system.types.ts';

export * from './archetype/race_hydrator.ts';

/**
 * Helper to construct a 6-Ability Score record from raw base scores (`number | null`).
 *
 * @param raw `{ str, dex, con, int, wis, cha }`.
 * @returns Initialized `AbilityScoresRecord`.
 */
export function buildAbilityScoresRecord(raw: {
  readonly str: number | null;
  readonly dex: number | null;
  readonly con: number | null;
  readonly int: number | null;
  readonly wis: number | null;
  readonly cha: number | null;
}): AbilityScoresRecord {
  return {
    str: createAbilityScoreState(raw.str),
    dex: createAbilityScoreState(raw.dex),
    con: createAbilityScoreState(raw.con),
    int: createAbilityScoreState(raw.int),
    wis: createAbilityScoreState(raw.wis),
    cha: createAbilityScoreState(raw.cha)
  };
}

/**
 * Hydrates a runtime `DnD35EntityData` instance from either a declarative `DnD35Archetype`
 * or a unified `DnD35RaceDefinition` (`races/<id>.json`).
 *
 * @param archetypeOrRace Declarative `DnD35Archetype` or `DnD35RaceDefinition`.
 * @param levelOverride Optional character/monster level override from `FighterComponent`.
 * @param systemContent Optional system content for resolving creatureType/subtype modifiers.
 * @returns Runtime `DnD35EntityData`.
 */
export function hydrateArchetypeData(
  archetypeOrRace: DnD35Archetype | DnD35RaceDefinition,
  levelOverride?: number,
  systemContent?: Record<string, unknown>
): DnD35EntityData {
  let archetype: DnD35Archetype =
    'archetypeId' in archetypeOrRace ? archetypeOrRace : hydrateRaceAsArchetype(systemContent, archetypeOrRace);

  const racesDict = systemContent?.['races'] as Record<string, DnD35RaceDefinition> | undefined;
  const raceDef: DnD35RaceDefinition | undefined =
    'id' in archetypeOrRace && 'creatureType' in archetypeOrRace
      ? (archetypeOrRace as DnD35RaceDefinition)
      : racesDict?.[archetype.raceId ?? archetype.archetypeId];

  let tracks = archetype.tracks;
  if (levelOverride !== undefined && archetype.tracks.length > 0) {
    const first = archetype.tracks[0]!;
    const overriddenLevels = Math.max(1, levelOverride);
    const classDefs = systemContent?.['classes'] as Record<string, DnD35ClassDefinition> | undefined;
    const firstClassDef = classDefs?.[first.trackId];
    if (firstClassDef) {
      const rebuilt = buildHitDieTrackFromClass(firstClassDef, overriddenLevels);
      tracks = [
        {
          trackId: rebuilt.trackId,
          levels: rebuilt.levels,
          hitDieSides: firstClassDef.hitDieSides,
          babCurve: rebuilt.babCurve,
          fortCurve: rebuilt.fortCurve,
          refCurve: rebuilt.refCurve,
          willCurve: rebuilt.willCurve,
          skillPointsPerLevel: rebuilt.skillPointsPerLevel,
          ...(rebuilt.explicitBab !== undefined ? { explicitBab: rebuilt.explicitBab } : {}),
          ...(rebuilt.explicitFort !== undefined ? { explicitFort: rebuilt.explicitFort } : {}),
          ...(rebuilt.explicitRef !== undefined ? { explicitRef: rebuilt.explicitRef } : {}),
          ...(rebuilt.explicitWill !== undefined ? { explicitWill: rebuilt.explicitWill } : {}),
          ...(rebuilt.trackCategory !== undefined ? { trackCategory: rebuilt.trackCategory } : {})
        },
        ...archetype.tracks.slice(1)
      ];
    } else {
      const baseTotalHd = archetype.tracks.reduce((sum, t) => sum + t.levels, 0);
      if (overriddenLevels > baseTotalHd) {
        archetype = advanceMonsterByHitDice(
          archetype,
          overriddenLevels,
          systemContent as unknown as DnD35SystemContent | undefined
        );
      }
      const advFirst = archetype.tracks[0]!;
      const { explicitBab: _b, explicitFort: _f, explicitRef: _r, explicitWill: _w, ...curveTrack } = advFirst;
      tracks = [{ ...curveTrack, levels: overriddenLevels }, ...archetype.tracks.slice(1)];
    }
  }

  const normalizedDr =
    archetype.damageReduction !== undefined
      ? {
          amount: archetype.damageReduction.amount,
          bypassTags: archetype.damageReduction.bypassTags,
          ...(archetype.damageReduction.requireAllTags !== undefined
            ? { requireAllTags: archetype.damageReduction.requireAllTags }
            : {})
        }
      : undefined;

  const abilityScores = buildAbilityScoresRecord(archetype.abilityScores);
  const chaMod = computeAbilityModifier(computeEffectiveAbilityScore(abilityScores.cha));

  const racialMods = raceDef ? evaluateRacialModifiers(raceDef) : { statModifiers: [], grantedTags: [] };
  const subtypes = Array.from(new Set([...(archetype.subtypes ?? []), ...racialMods.grantedTags]));

  const providerMods = buildCreatureTypeAndSubtypeModifiers(
    archetype.creatureType,
    subtypes,
    chaMod,
    `archetype:${archetype.archetypeId}`,
    systemContent
  );

  let classAndDomainMods: ReadonlyArray<StatModifier> = [];
  let grantedFeats: ReadonlyArray<string> = [];
  let scalingPools: Record<string, number> | undefined;
  let activeClassFeatures: ReadonlyArray<string> | undefined;

  const classesDict = systemContent?.['classes'] as Record<string, DnD35ClassDefinition> | undefined;
  if (
    classesDict &&
    tracks.some((t) => t.trackCategory === 'pc' || t.trackCategory === 'npc' || t.trackCategory === 'prestige')
  ) {
    const domainsDict = (systemContent?.['domains'] as Record<string, DnD35DomainDefinition> | undefined) ?? {};
    const featsDict = systemContent?.['feats'] as Record<string, DnD35FeatDefinition> | undefined;
    const featPoolSummary = collectActiveClassFeaturesAndPools(
      tracks,
      [],
      classesDict,
      false,
      [],
      archetype.feats ?? [],
      featsDict
    );
    classAndDomainMods = buildClassAndDomainEffectModifiers(tracks, [], [], classesDict, domainsDict);
    grantedFeats = collectActiveGrantedAndVirtualFeats(tracks, [], [], classesDict, domainsDict);
    scalingPools = featPoolSummary.scalingPools;
    activeClassFeatures = featPoolSummary.activeFeatureIds;
  }

  const totalHd = Math.max(
    1,
    tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const activeTier = resolveActiveProgressionTier(
    {
      ...(archetype.ageCategoryId !== undefined ? { ageCategoryId: archetype.ageCategoryId } : {}),
      tracks
    },
    raceDef,
    classesDict
  );
  const tierSnap = activeTier && raceDef ? foldProgressionTierSnapshot(raceDef, activeTier.tierId) : undefined;
  const effectiveSubtypes = Array.from(new Set([...subtypes, ...(tierSnap?.unlockedTags ?? [])]));
  const isSynthesizedTierArchetype = archetype.ageCategoryId !== undefined && tierSnap !== undefined;
  const subTier = (val: number | null, delta: number): number | null =>
    val === null ? null : Math.max(1, val - delta);
  const baseAbilityScoresInput = isSynthesizedTierArchetype
    ? {
        str: subTier(archetype.abilityScores.str, tierSnap.abilityDeltaFromBase.str),
        dex: subTier(archetype.abilityScores.dex, tierSnap.abilityDeltaFromBase.dex),
        con: subTier(archetype.abilityScores.con, tierSnap.abilityDeltaFromBase.con),
        int: subTier(archetype.abilityScores.int, tierSnap.abilityDeltaFromBase.int),
        wis: subTier(archetype.abilityScores.wis, tierSnap.abilityDeltaFromBase.wis),
        cha: subTier(archetype.abilityScores.cha, tierSnap.abilityDeltaFromBase.cha)
      }
    : archetype.abilityScores;
  const storedAbilityScores = buildAbilityScoresRecord(baseAbilityScoresInput);
  const storedNaturalArmorBonus = isSynthesizedTierArchetype
    ? Math.max(0, archetype.naturalArmorBonus - tierSnap.naturalArmorDeltaFromBase)
    : archetype.naturalArmorBonus;

  const creatureTypeDef = archetype.creatureType
    ? (systemContent?.['creatureTypes'] as Record<string, DnD35CreatureTypeEngine> | undefined)?.[
        archetype.creatureType
      ]
    : undefined;
  const advancementEntry = resolveAdvancementEntryForHitDice(archetype.advancementByHd, totalHd);
  const candidateBundles = [...(raceDef?.traitBundles ?? []), ...(creatureTypeDef?.traitBundles ?? [])];
  const advancementMods = buildAdvancementEntryModifiers(
    advancementEntry,
    `archetype:${archetype.archetypeId}`,
    candidateBundles
  );
  const spellLikeAbilities = raceDef ? collectRaceSlaUnlocks(raceDef, totalHd, activeTier) : undefined;
  const effectiveNaturalWeapons = (archetype.naturalWeapons ?? []).map((nw) => {
    const ov = advancementEntry?.naturalWeaponsOverride?.find((o) => o.id === nw.id);
    const nextReach = ov?.reachFt ?? advancementEntry?.reachFt ?? nw.reachFt;
    return {
      ...nw,
      ...(ov !== undefined ? { damageDice: ov.damageDice } : {}),
      ...(nextReach !== undefined ? { reachFt: nextReach } : {})
    };
  });

  const mergedFeats = Array.from(new Set([...archetype.feats, ...grantedFeats, ...(tierSnap?.unlockedFeats ?? [])]));
  const combinedModifiers = [
    ...providerMods,
    ...racialMods.statModifiers,
    ...advancementMods,
    ...classAndDomainMods,
    ...(tierSnap?.unlockedModifiers ?? [])
  ];
  const seenModifierPaths = new Set<string>();
  const allStatModifiers: StatModifier[] = [];
  for (const mod of combinedModifiers) {
    const dedupKey = `${mod.sourcePath ?? ''}::${mod.sourceId}::${mod.targetStat}::${mod.bonusType}`;
    if (seenModifierPaths.has(dedupKey)) continue;
    seenModifierPaths.add(dedupKey);
    allStatModifiers.push(mod);
  }
  const subtypesDict = systemContent?.['subtypes'] as Record<string, DnD35SubtypeDefinition> | undefined;
  const incomingDamageMultipliers = collectRaceIncomingDamageMultipliers(raceDef, effectiveSubtypes, subtypesDict);
  const creatureTypeImmunities: string[] = [...(creatureTypeDef?.immunities ?? [])];
  for (const tb of creatureTypeDef?.traitBundles ?? []) {
    creatureTypeImmunities.push(...(tb.immunities ?? []));
  }
  const subtypeImmunities: string[] = [];
  const subtypeVulnerabilities: string[] = [];
  const mergedEnergyResistance: Record<string, number> = { ...archetype.energyResistance };
  const mergeRes = (map: Readonly<Record<string, number>> | undefined): void => {
    if (!map) return;
    for (const [k, v] of Object.entries(map)) {
      mergedEnergyResistance[k] = Math.max(mergedEnergyResistance[k] ?? 0, v);
    }
  };
  if (subtypesDict) {
    for (const subId of effectiveSubtypes) {
      const subDef = subtypesDict[subId];
      if (!subDef) continue;
      subtypeImmunities.push(...(subDef.immunities ?? []));
      subtypeVulnerabilities.push(...(subDef.vulnerabilities ?? []));
      mergeRes(subDef.energyResistances);
      for (const tb of subDef.traitBundles ?? []) {
        subtypeImmunities.push(...(tb.immunities ?? []));
        subtypeVulnerabilities.push(...(tb.vulnerabilities ?? []));
        mergeRes(tb.energyResistances);
      }
    }
  }
  const mergedImmunities = Array.from(
    new Set([...(archetype.immunities ?? []), ...creatureTypeImmunities, ...subtypeImmunities])
  );
  const mergedVulnerabilities = Array.from(new Set([...(archetype.vulnerabilities ?? []), ...subtypeVulnerabilities]));
  const autoLangs = raceDef ? resolveRaceAutomaticLanguages(raceDef, creatureTypeDef) : undefined;
  const resolvedAgeCategoryId = activeTier?.tierId ?? archetype.ageCategoryId;

  const spellsDict = systemContent?.['spells'] as Record<string, DnD35SpellDefinition> | undefined;
  const innateClassId = tierSnap?.innateCastingClassId ?? 'sorcerer';
  const innateCasterLevel = tierSnap?.innateCasterLevel ?? 0;
  const hasCastingTrack = Boolean(
    classesDict &&
    tracks.some((t) => {
      const cd = classesDict[t.trackId];
      return cd !== undefined && cd.castingMode !== 'none' && cd.castingTradition !== 'none';
    })
  );
  let resolvedSpellbooks: DnD35EntityData['spellbooksByClass'] | undefined;
  if (classesDict && spellsDict && (innateCasterLevel > 0 || hasCastingTrack)) {
    const sysTyped = systemContent as unknown as DnD35SystemContent;
    const spellLoadoutSpec = archetype.spellLoadout ?? raceDef?.innateSpellLoadout;
    const firstCastingTrackId = tracks.find((t) => {
      const cd = classesDict[t.trackId];
      return cd !== undefined && cd.castingMode !== 'none' && cd.castingTradition !== 'none';
    })?.trackId;
    const targetLoadoutClassId = innateCasterLevel > 0 ? innateClassId : firstCastingTrackId;
    const targetClassDef = targetLoadoutClassId ? classesDict[targetLoadoutClassId] : undefined;
    let defaultKnownSpellIds: ReadonlyArray<string> | undefined;
    if (targetClassDef && (innateCasterLevel > 0 || spellLoadoutSpec !== undefined)) {
      const classEffectiveCl = computeEffectiveClassCastingLevel(tracks, targetClassDef, classesDict);
      const totalTargetCl = classEffectiveCl + (targetClassDef.id === innateClassId ? innateCasterLevel : 0);
      if (totalTargetCl > 0) {
        const expandedLevels = collectFeatExpandedClassSpells(targetClassDef, mergedFeats, [], sysTyped);
        defaultKnownSpellIds = resolveWeightedSpellLoadout({
          ...(spellLoadoutSpec !== undefined ? { spec: spellLoadoutSpec } : {}),
          classDef: targetClassDef,
          effectiveCasterLevel: totalTargetCl,
          sysContent: sysTyped,
          expandedSpellLevels: expandedLevels
        }).knownSpellIds;
      }
    }
    const innateSpec =
      targetLoadoutClassId !== undefined && (innateCasterLevel > 0 || defaultKnownSpellIds !== undefined)
        ? {
            classId: targetLoadoutClassId,
            casterLevel: targetLoadoutClassId === innateClassId ? innateCasterLevel : 0,
            ...(defaultKnownSpellIds !== undefined ? { defaultKnownSpellIds } : {})
          }
        : undefined;
    const builtBooks = buildActorSpellbooksByClass(
      tracks,
      [],
      [],
      [],
      sysTyped,
      undefined,
      undefined,
      mergedFeats,
      [],
      innateSpec
    );
    if (Object.keys(builtBooks).length > 0) {
      resolvedSpellbooks = builtBooks;
    }
  }
  const resolvedKnownSpells = resolvedSpellbooks
    ? Array.from(new Set(Object.values(resolvedSpellbooks).flatMap((sb) => sb.knownSpellIds)))
    : undefined;

  return {
    archetypeId: archetype.archetypeId,
    ...(raceDef !== undefined ? { raceId: raceDef.id } : {}),
    ...(resolvedAgeCategoryId !== undefined ? { ageCategoryId: resolvedAgeCategoryId } : {}),
    sizeCategory: archetype.sizeCategory,
    abilityScores: storedAbilityScores,
    tracks,
    weaponDice: archetype.weaponDice,
    weaponDamageType: archetype.weaponDamageType,
    weaponCritThreatMin: archetype.weaponCritThreatMin,
    weaponCritMultiplier: archetype.weaponCritMultiplier,
    weaponBypassTags: archetype.weaponBypassTags,
    armorBonus: archetype.armorBonus,
    shieldBonus: archetype.shieldBonus,
    naturalArmorBonus: storedNaturalArmorBonus,
    ...(normalizedDr !== undefined ? { damageReduction: normalizedDr } : {}),
    energyResistance: mergedEnergyResistance,
    immunities: mergedImmunities,
    vulnerabilities: mergedVulnerabilities,
    ...(incomingDamageMultipliers.length > 0 ? { incomingDamageMultipliers } : {}),
    ...(archetype.spellResistance !== undefined ? { spellResistance: archetype.spellResistance } : {}),
    ...(spellLikeAbilities !== undefined ? { spellLikeAbilities } : {}),
    nonlethalDamage: 0,
    tempHp: 0,
    isStable: true,
    conditions: [],
    feats: mergedFeats,
    skillRanks: archetype.skillRanks,
    ...(archetype.creatureType !== undefined ? { creatureType: archetype.creatureType } : {}),
    subtypes: effectiveSubtypes,
    ...(autoLangs && autoLangs.length > 0 ? { languages: [...autoLangs] } : {}),
    levelAdjustment: archetype.levelAdjustment ?? 0,
    ...(scalingPools !== undefined ? { scalingPools } : {}),
    ...(activeClassFeatures !== undefined ? { activeClassFeatures } : {}),
    ...(resolvedSpellbooks !== undefined ? { spellbooksByClass: resolvedSpellbooks } : {}),
    ...(resolvedKnownSpells && resolvedKnownSpells.length > 0 ? { knownSpells: resolvedKnownSpells } : {}),
    ...(archetype.senses !== undefined ? { senses: archetype.senses } : {}),
    ...(archetype.movementModes !== undefined
      ? {
          movementModes: {
            land: archetype.movementModes.land,
            ...(archetype.movementModes.burrow !== undefined ? { burrow: archetype.movementModes.burrow } : {}),
            ...(archetype.movementModes.climb !== undefined ? { climb: archetype.movementModes.climb } : {}),
            ...(archetype.movementModes.fly !== undefined ? { fly: archetype.movementModes.fly } : {}),
            ...(archetype.movementModes.swim !== undefined ? { swim: archetype.movementModes.swim } : {}),
            ...(archetype.movementModes.maneuverability !== undefined
              ? { maneuverability: archetype.movementModes.maneuverability }
              : {})
          }
        }
      : {}),
    anatomyBodyPlan: archetype.anatomyBodyPlan ?? 'humanoid_biped',
    naturalWeapons: effectiveNaturalWeapons,
    hasPounce: archetype.hasPounce ?? false,
    singleActionsOnly: archetype.singleActionsOnly ?? false,
    ...(archetype.isCompletelyFillingSpace !== undefined
      ? { isCompletelyFillingSpace: archetype.isCompletelyFillingSpace }
      : {}),
    ...(archetype.footprint !== undefined ? { footprint: archetype.footprint } : {}),
    ...(archetype.footprintsBySize !== undefined ? { footprintsBySize: archetype.footprintsBySize } : {}),
    statModifiers: allStatModifiers
  };
}

/** Default Player Character archetype preset (Human Level 1 Fighter with Heroic Array). */
export const DEFAULT_PLAYER_ARCHETYPE: DnD35Archetype = {
  archetypeId: 'player',
  sizeCategory: 'medium',
  subtypes: [],
  levelAdjustment: 0,
  abilityScores: { str: 16, dex: 14, con: 14, int: 12, wis: 12, cha: 10 },
  tracks: [
    {
      trackId: 'fighter',
      levels: 1,
      hitDieSides: 10,
      babCurve: 'full',
      fortCurve: 'good',
      refCurve: 'poor',
      willCurve: 'poor',
      skillPointsPerLevel: 2,
      trackCategory: 'pc'
    }
  ],
  weaponDice: '1d8',
  weaponDamageType: 'slashing',
  weaponCritThreatMin: 19,
  weaponCritMultiplier: 2,
  weaponBypassTags: ['slashing'],
  naturalWeapons: [],
  defaultEquipment: [],
  hasPounce: false,
  singleActionsOnly: false,
  advancementByHd: {},
  armorBonus: 4,
  shieldBonus: 2,
  naturalArmorBonus: 0,
  energyResistance: {},
  immunities: [],
  vulnerabilities: [],
  feats: ['power_attack', 'cleave', 'combat_reflexes'],
  skillRanks: { tumble: 4, jump: 4, intimidate: 4, spot: 2 },
  cr: 1
};

/** Default fallback creature archetype preset. */
export const DEFAULT_CREATURE_ARCHETYPE: DnD35Archetype = {
  archetypeId: 'default_creature',
  sizeCategory: 'medium',
  subtypes: [],
  levelAdjustment: 0,
  abilityScores: { str: 14, dex: 12, con: 12, int: 8, wis: 10, cha: 8 },
  tracks: [
    {
      trackId: 'creature',
      levels: 1,
      hitDieSides: 8,
      babCurve: 'three_quarters',
      fortCurve: 'good',
      refCurve: 'poor',
      willCurve: 'poor',
      skillPointsPerLevel: 2,
      trackCategory: 'racial_hd'
    }
  ],
  weaponDice: '1d6',
  weaponDamageType: 'slashing',
  weaponCritThreatMin: 20,
  weaponCritMultiplier: 2,
  weaponBypassTags: ['slashing'],
  naturalWeapons: [],
  defaultEquipment: [],
  hasPounce: false,
  singleActionsOnly: false,
  advancementByHd: {},
  armorBonus: 0,
  shieldBonus: 0,
  naturalArmorBonus: 1,
  energyResistance: {},
  immunities: [],
  vulnerabilities: [],
  feats: [],
  skillRanks: {},
  cr: 1
};

/**
 * Resolves a `DnD35Archetype` by ID from unified `races/<id>.json` (including Dragon age category
 * tiers `dragon_<variety>_<age>` and Elemental size steps `elemental_<element>_<step>`),
 * or falls back to `archetypes` if provided.
 */
export function getDnD35Archetype(
  systemContent: Record<string, unknown> | undefined,
  archetypeId: string
): DnD35Archetype | undefined {
  const archetypes = systemContent?.['archetypes'] as Record<string, DnD35Archetype> | undefined;
  if (archetypes?.[archetypeId]) {
    return archetypes[archetypeId];
  }

  if (archetypeId === 'player') {
    return DEFAULT_PLAYER_ARCHETYPE;
  }
  if (archetypeId === 'default_creature') {
    return DEFAULT_CREATURE_ARCHETYPE;
  }

  const races = systemContent?.['races'] as Record<string, DnD35RaceDefinition> | undefined;
  if (races?.[archetypeId]) {
    return hydrateRaceAsArchetype(systemContent, races[archetypeId]!);
  }

  if (races) {
    for (const race of Object.values(races)) {
      if (!race.rhdProgression?.tiers?.length) continue;
      const prefix = `${race.id}_`;
      if (!archetypeId.startsWith(prefix)) continue;
      const tierId = archetypeId.slice(prefix.length);
      if (race.rhdProgression.tiers.some((t) => t.tierId === tierId)) {
        return hydrateRaceAsArchetype(systemContent, race, { tierId });
      }
    }
  }

  return undefined;
}
