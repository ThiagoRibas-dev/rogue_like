import {
  collectActorTacticalDeckPolicies,
  collectKnownManeuverPrereqEntries,
  computeActorInitiatorLevel,
  countKnownManeuversByDiscipline
} from '../combat/initiator.ts';
import { isActivationConditionMet, parseParameterizedFeatId } from '../effect_bundle.ts';
import { resolveDragonTierSnapshot } from '../families/dragon_tier_effects.ts';
import { collectActorPsiLikeAbilities, computeActorManifesterLevel } from '../magic/psionics_scaling.ts';
import { buildFeatCountsAsMap, isActorPsionicCreature, type PrerequisiteEvalContext } from '../prerequisites.ts';
import { buildHitDieTrackFromClass, collectClassFeaturesUpToLevel } from '../progression.ts';
import { collectClassChoiceFeats } from '../progression/ledger_choices.ts';
import { evaluateRacialModifiers } from '../races.ts';
import { resolveActorAgeCategoryProjection } from '../semantic_tags.ts';
import { DND35E_TAG_PREFIX, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import type { AbilityId, DnD35ActorPsiLikeAbilityEntry, HitDieTrack } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveClassOrRacialHdDefinition, type CharacterCreationDraft } from './builder_core.ts';
import {
  collectActorNaturalWeaponIds,
  computeActorSpellcastingPrereqMetrics,
  computeEffectiveSpellResistanceForPrereqs,
  computeMaxSlaCasterLevel,
  countMetamagicAndItemCreationFeats,
  resolveAnatomyHandCount
} from './builder_prereq_helpers.ts';
import { collectActorProficiencies } from './builder_prereq_proficiencies.ts';

/**
 * Builds a complete `PrerequisiteEvalContext` for a 1st-level `CharacterCreationDraft`
 * (including racial traits, class features, domains, weapon/armor proficiencies, and half-caster CL rules).
 *
 * @param draft Current `CharacterCreationDraft`.
 * @param sysContent Loaded D&D 3.5e system content.
 * @param accumulatedFeatsThisStep Feats already chosen in earlier slots during Step 5.
 * @returns Complete `PrerequisiteEvalContext`.
 */
export function buildCreationDraftPrerequisiteContext(
  draft: CharacterCreationDraft,
  sysContent: DnD35SystemContent,
  accumulatedFeatsThisStep: ReadonlyArray<string> = [],
  overrideManeuvers?: ReadonlyArray<string>,
  overrideStances?: ReadonlyArray<string>
): PrerequisiteEvalContext {
  const featCountsAsMap = buildFeatCountsAsMap(sysContent.feats);
  const raceDef = sysContent.races[draft.raceId];
  const { classDef } = resolveClassOrRacialHdDefinition(draft.classId, raceDef, sysContent);
  const tierSnap =
    raceDef && draft.dragonAgeCategoryId ? resolveDragonTierSnapshot(raceDef, draft.dragonAgeCategoryId) : undefined;
  const effRaceAdj = tierSnap?.abilityAdjustments ?? raceDef?.abilityAdjustments;

  let tplStr = 0;
  let tplDex = 0;
  let tplCon = 0;
  let tplInt = 0;
  let tplWis = 0;
  let tplCha = 0;
  const tplTags: string[] = [];
  const tplFeats: string[] = [];
  for (const tplId of draft.templateIds ?? []) {
    const tpl = sysContent.templates?.[tplId];
    if (!tpl) continue;
    tplStr += tpl.abilityScoreModifiers.str ?? 0;
    tplDex += tpl.abilityScoreModifiers.dex ?? 0;
    tplCon += tpl.abilityScoreModifiers.con ?? 0;
    tplInt += tpl.abilityScoreModifiers.int ?? 0;
    tplWis += tpl.abilityScoreModifiers.wis ?? 0;
    tplCha += tpl.abilityScoreModifiers.cha ?? 0;
    tplTags.push(...tpl.grantedTags, ...tpl.addSubtypes.map((s) => `subtype:${s}`));
    for (const wp of tpl.grantsWeaponProficiencies ?? []) tplTags.push(`proficiency:${wp}`);
    for (const ap of tpl.grantsArmorProficiencies ?? []) {
      tplTags.push(ap === 'shields' || ap === 'shield' ? 'proficiency:shields' : `proficiency:armor_${ap}`);
    }
    tplFeats.push(...tpl.grantedFeats);
  }

  const abilityScores: Record<AbilityId, number | null> = {
    str: draft.baseAbilityScores.str + (effRaceAdj?.str ?? 0) + tplStr,
    dex: draft.baseAbilityScores.dex + (effRaceAdj?.dex ?? 0) + tplDex,
    con: draft.baseAbilityScores.con + (effRaceAdj?.con ?? 0) + tplCon,
    int: draft.baseAbilityScores.int + (effRaceAdj?.int ?? 0) + tplInt,
    wis: draft.baseAbilityScores.wis + (effRaceAdj?.wis ?? 0) + tplWis,
    cha: draft.baseAbilityScores.cha + (effRaceAdj?.cha ?? 0) + tplCha
  };

  if (!raceDef || !classDef) {
    return {
      abilityScores,
      totalBab: classDef?.progression[0]?.bab ?? 0,
      baseSaves: {
        fort: classDef?.progression[0]?.fortSave ?? 0,
        ref: classDef?.progression[0]?.refSave ?? 0,
        will: classDef?.progression[0]?.willSave ?? 0
      },
      skillRanks: draft.skillRanks,
      feats: accumulatedFeatsThisStep,
      tags: [],
      casterLevel: 0,
      manifesterLevel: 0,
      isPsionicCreature: false,
      ...(draft.affiliations !== undefined ? { affiliations: draft.affiliations } : {}),
      sizeCategory: raceDef?.size ?? 'medium',
      alignment: draft.alignment,
      raceId: draft.raceId
    };
  }

  const simulatedTracks: HitDieTrack[] = [buildHitDieTrackFromClass(classDef, 1)];
  const activeFeatures = collectClassFeaturesUpToLevel(classDef, 1, draft.selectedAcfs);

  const racialEval = evaluateRacialModifiers(raceDef);
  const tags = new Set<string>([
    `size:${tierSnap?.tier.sizeCategory ?? raceDef.size}`,
    raceDef.creatureType,
    `type:${raceDef.creatureType}`,
    ...racialEval.grantedTags,
    ...tplTags
  ]);
  for (const sub of raceDef.subtypes ?? []) {
    tags.add(sub);
    tags.add(`subtype:${sub}`);
  }
  if (classDef.grantsLiteracy !== false) {
    tags.add(DND35E_TRAIT_TAG.Literate);
  }
  const tagSnapshot = Array.from(tags);
  for (const fId of activeFeatures) {
    tags.add(`feature:${fId}`);
    const detail = classDef.featureDetails[fId];
    if (!detail || !isActivationConditionMet(detail.activationCondition, tagSnapshot)) {
      continue;
    }
    for (const gTag of detail.grantedTags ?? []) {
      tags.add(gTag);
    }
  }
  for (const domId of draft.domains) {
    tags.add(`domain:${domId}`);
    const domDef = sysContent.domains[domId];
    for (const gTag of domDef?.grantedPowerBundle?.grantedTags ?? []) {
      tags.add(gTag);
    }
  }
  if ((raceDef.movementModes?.fly ?? 0) > 0) {
    tags.add('movement:fly');
  }
  const activeTags = Array.from(tags);

  const autoGrantedFeats: string[] = [...(raceDef.feats ?? [])];
  for (const bundle of raceDef.traitBundles ?? []) {
    autoGrantedFeats.push(...(bundle.grantedFeats ?? []));
  }
  for (const fId of activeFeatures) {
    const detail = classDef.featureDetails[fId];
    if (detail?.grantedFeats) {
      autoGrantedFeats.push(...detail.grantedFeats);
    }
  }
  for (const domId of draft.domains) {
    const domDef = sysContent.domains[domId];
    if (domDef?.featGrants) {
      autoGrantedFeats.push(...domDef.featGrants);
    }
    if (domDef?.grantedPowerBundle?.grantedFeats) {
      autoGrantedFeats.push(...domDef.grantedPowerBundle.grantedFeats);
    }
  }
  const choiceFeats = collectClassChoiceFeats(
    activeFeatures,
    draft.domains,
    draft.deityFavoredWeaponId,
    draft.combatStyle,
    draft.familiarId,
    [],
    {},
    [],
    sysContent,
    activeTags
  );
  const allFeats = Array.from(new Set([...autoGrantedFeats, ...tplFeats, ...choiceFeats, ...accumulatedFeatsThisStep]));
  const featTagSnapshot = Array.from(tags);
  for (const rawFeatId of allFeats) {
    const parsed = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[parsed.baseFeatId];
    const bundle = featDef?.effectBundle;
    if (!bundle || !isActivationConditionMet(bundle.activationCondition, featTagSnapshot)) {
      continue;
    }
    for (const gTag of bundle.grantedTags ?? []) {
      tags.add(gTag);
    }
  }
  const activeTagsWithFeats = Array.from(tags);

  const profs = collectActorProficiencies(
    simulatedTracks,
    sysContent.classes,
    raceDef.id,
    allFeats,
    activeTagsWithFeats,
    draft.domains,
    draft.deityFavoredWeaponId,
    sysContent
  );

  const castingMetrics = computeActorSpellcastingPrereqMetrics(
    simulatedTracks,
    sysContent.classes,
    undefined,
    undefined,
    draft.domains,
    { classId: classDef.id, spellIds: draft.knownSpells },
    sysContent
  );

  const characterLevel = Math.max(1, (raceDef.rhdProgression?.baseHdCount ?? 0) + 1);
  const ageProj = resolveActorAgeCategoryProjection(
    {
      tracks: simulatedTracks,
      activeClassFeatures: activeFeatures,
      ...(tierSnap?.tier.tierId !== undefined ? { ageCategoryId: tierSnap.tier.tierId } : {})
    },
    sysContent.classes
  );
  if (ageProj.ageCategoryId !== undefined) {
    tags.add(`${DND35E_TAG_PREFIX.AgeCategory}${ageProj.ageCategoryId}`);
  }
  if (ageProj.ageCategoryRank !== undefined) {
    tags.add(`${DND35E_TAG_PREFIX.AgeCategoryRank}${ageProj.ageCategoryRank}`);
  }
  const finalActiveTags = Array.from(tags);
  const maxSlaCasterLevel = computeMaxSlaCasterLevel(
    {
      raceId: raceDef.id,
      tracks: simulatedTracks,
      ...(draft.templateIds !== undefined ? { appliedTemplateIds: draft.templateIds } : {}),
      ...(tierSnap?.tier.tierId !== undefined ? { ageCategoryId: tierSnap.tier.tierId } : {})
    },
    characterLevel,
    sysContent
  );

  const handCount = resolveAnatomyHandCount(raceDef.anatomyBodyPlan);
  let naturalAttackCount = 0;
  for (const nw of raceDef.naturalWeapons ?? []) {
    naturalAttackCount += nw.count ?? 1;
  }

  const draftPlaList: DnD35ActorPsiLikeAbilityEntry[] = [];
  const pushUnlockedPlas = (
    unlocks:
      | Readonly<
          Record<
            string,
            ReadonlyArray<{
              readonly powerId: string;
              readonly usesPerDay: number;
              readonly manifesterLevelSource: DnD35ActorPsiLikeAbilityEntry['manifesterLevelSource'];
              readonly scalingAbility: AbilityId;
            }>
          >
        >
      | undefined,
    sourceId: string
  ): void => {
    for (const [hdStr, grants] of Object.entries(unlocks ?? {})) {
      const minHd = Number(hdStr);
      if (Number.isNaN(minHd) || characterLevel < minHd) continue;
      for (const grant of grants) {
        draftPlaList.push({
          powerId: grant.powerId,
          usesPerDay: grant.usesPerDay,
          manifesterLevelSource: grant.manifesterLevelSource,
          scalingAbility: grant.scalingAbility,
          sourceId
        });
      }
    }
  };
  pushUnlockedPlas(raceDef.plaUnlocksByHd, raceDef.id);
  for (const tplId of draft.templateIds ?? []) {
    const tpl = sysContent.templates?.[tplId];
    if (tpl) pushUnlockedPlas(tpl.plaUnlocksByHd, tpl.templateId);
  }
  const simulatedActorForPsionics = {
    tracks: simulatedTracks,
    feats: allFeats,
    ...(draftPlaList.length > 0 ? { psiLikeAbilities: draftPlaList } : {})
  };
  const effectiveDraftPlas = collectActorPsiLikeAbilities(simulatedActorForPsionics, sysContent);
  const simulatedManifesterLevel = computeActorManifesterLevel(simulatedActorForPsionics, sysContent);

  return {
    abilityScores,
    totalBab: classDef.progression[0]?.bab ?? 0,
    baseSaves: {
      fort: classDef.progression[0]?.fortSave ?? 0,
      ref: classDef.progression[0]?.refSave ?? 0,
      will: classDef.progression[0]?.willSave ?? 0
    },
    skillRanks: draft.skillRanks,
    feats: allFeats,
    tags: finalActiveTags,
    casterLevel: castingMetrics.casterLevel,
    sizeCategory: raceDef.size,
    alignment: draft.alignment,
    raceId: raceDef.id,
    maxArcaneSpellLevel: castingMetrics.maxArcaneSpellLevel,
    maxDivineSpellLevel: castingMetrics.maxDivineSpellLevel,
    maxPreparedArcaneSpellLevel: castingMetrics.maxPreparedArcaneSpellLevel,
    maxSpontaneousArcaneSpellLevel: castingMetrics.maxSpontaneousArcaneSpellLevel,
    maxPreparedDivineSpellLevel: castingMetrics.maxPreparedDivineSpellLevel,
    maxSpontaneousDivineSpellLevel: castingMetrics.maxSpontaneousDivineSpellLevel,
    classLevels: { [classDef.id]: 1 },
    characterLevel,
    proficientWeaponCategories: profs.proficientWeaponCategories,
    proficientWeaponIds: profs.proficientWeaponIds,
    proficientArmorCategories: profs.proficientArmorCategories,
    proficientShieldCategories: profs.proficientShieldCategories,
    naturalAttackCount,
    naturalWeaponIds: collectActorNaturalWeaponIds(raceDef.naturalWeapons),
    handCount,
    naturalArmorBonus: raceDef.naturalArmorBonus ?? 0,
    flySpeedFt: raceDef.movementModes?.fly ?? 0,
    maxSlaCasterLevel,
    metamagicOrItemCreationFeatCount: countMetamagicAndItemCreationFeats(allFeats, sysContent),
    spellCountBySchool: castingMetrics.spellCountBySchool,
    maxSpellLevelBySchool: castingMetrics.maxSpellLevelBySchool,
    ...(draft.arcaneSchool !== undefined ? { arcaneSchool: draft.arcaneSchool } : {}),
    initiatorLevel: computeActorInitiatorLevel({ tracks: simulatedTracks, feats: allFeats }, sysContent),
    manifesterLevel: simulatedManifesterLevel,
    isPsionicCreature: isActorPsionicCreature({
      manifesterLevel: simulatedManifesterLevel,
      psiLikeAbilityCount: effectiveDraftPlas.length,
      tags: finalActiveTags
    }),
    ...(draft.affiliations !== undefined ? { affiliations: draft.affiliations } : {}),
    knownManeuverCountByDiscipline: countKnownManeuversByDiscipline(
      {
        knownManeuvers: overrideManeuvers ?? draft.selectedManeuvers ?? [],
        knownStances: overrideStances ?? draft.selectedStances ?? [],
        feats: allFeats
      },
      sysContent.maneuvers,
      sysContent.feats
    ),
    knownManeuverEntries: collectKnownManeuverPrereqEntries(
      {
        knownManeuvers: overrideManeuvers ?? draft.selectedManeuvers ?? [],
        knownStances: overrideStances ?? draft.selectedStances ?? [],
        feats: allFeats
      },
      sysContent.maneuvers,
      sysContent.feats
    ),
    tacticalDeckPolicies: collectActorTacticalDeckPolicies(simulatedTracks, sysContent.classes),
    effectiveSpellResistance: computeEffectiveSpellResistanceForPrereqs({
      selfTags: finalActiveTags,
      raceDef,
      dragonTierSpellResistance: tierSnap?.tier.spellResistance,
      templateIds: draft.templateIds,
      featIds: allFeats,
      characterLevel,
      sysContent
    }),
    ...(ageProj.ageCategoryId !== undefined ? { ageCategoryId: ageProj.ageCategoryId } : {}),
    ...(ageProj.ageCategoryRank !== undefined ? { ageCategoryRank: ageProj.ageCategoryRank } : {}),
    ...(featCountsAsMap !== undefined ? { featCountsAsMap } : {})
  };
}
