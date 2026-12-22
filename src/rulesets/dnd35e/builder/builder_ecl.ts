import { resolveDragonTierSnapshot } from '../families/dragon_tier_effects.ts';
import { evaluateBabCurve, evaluateSaveCurve } from '../progression.ts';
import { type AbilityId, ALL_ABILITY_IDS } from '../types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35RaceDefinition,
  DnD35SystemContent,
  DnD35Template
} from '../types/dnd35e_system.types.ts';
import type { CharacterCreationDraft, CreationDraftEclSummary } from './builder_types.ts';

/**
 * Canonical SPOC helper returning `true` when `raceDef` genuinely grants Racial Hit Dice
 * or defines a multi-tier RHD progression ladder (e.g. True Dragons, Giants, Monstrous Humanoids).
 *
 * @param raceDef Candidate D&D 3.5e race definition.
 * @returns `true` if the race has Racial Hit Dice or progression tiers.
 */
export function hasRaceRacialHitDice(raceDef: DnD35RaceDefinition | undefined): boolean {
  if (!raceDef) return false;
  if (raceDef.racialHitDice !== undefined && raceDef.racialHitDice.count > 0) return true;
  const prog = raceDef.rhdProgression;
  if (!prog) return false;
  return prog.baseHdCount > 0 || prog.tiers.length > 0;
}

/**
 * Resolves a class definition OR synthesizes an ephemeral Racial HD class definition
 * when advancing creature hit dice (`'racial_hd'`, `<creatureType>`, or `'racial:<raceId>'`).
 */
export function resolveClassOrRacialHdDefinition(
  classId: string,
  raceDef: DnD35RaceDefinition | undefined,
  sysContent: DnD35SystemContent
): { readonly classDef: DnD35ClassDefinition | undefined; readonly isRacialHd: boolean } {
  const realClass = sysContent.classes[classId];
  if (realClass) {
    return { classDef: realClass, isRacialHd: false };
  }
  if (!raceDef) {
    return { classDef: undefined, isRacialHd: false };
  }
  const matchesRacial =
    classId === 'racial_hd' ||
    classId === raceDef.creatureType ||
    classId === `racial:${raceDef.id}` ||
    classId === raceDef.id;
  if (!matchesRacial) {
    return { classDef: undefined, isRacialHd: false };
  }
  const ctEngine = sysContent.creatureTypes[raceDef.creatureType];
  const mergedClassSkills = Array.from(new Set([...(ctEngine?.classSkills ?? []), ...(raceDef.classSkills ?? [])]));
  const babCurve = raceDef.racialHitDice?.babCurve ?? ctEngine?.babCurve ?? 'three_quarters';
  const fortCurve =
    raceDef.rhdProgression?.saveCurveOverrides?.fortCurve ??
    raceDef.racialHitDice?.fortCurve ??
    ctEngine?.fortCurve ??
    'poor';
  const refCurve =
    raceDef.rhdProgression?.saveCurveOverrides?.refCurve ??
    raceDef.racialHitDice?.refCurve ??
    ctEngine?.refCurve ??
    'poor';
  const willCurve =
    raceDef.rhdProgression?.saveCurveOverrides?.willCurve ??
    raceDef.racialHitDice?.willCurve ??
    ctEngine?.willCurve ??
    'poor';
  const maxRhdLevels = 60;
  const rhdProgression = Array.from({ length: maxRhdLevels }, (_, idx) => {
    const lvl = idx + 1;
    return {
      level: lvl,
      bab: evaluateBabCurve(babCurve, lvl),
      fortSave: evaluateSaveCurve(fortCurve, lvl),
      refSave: evaluateSaveCurve(refCurve, lvl),
      willSave: evaluateSaveCurve(willCurve, lvl),
      features: []
    };
  });
  const virtualClass: DnD35ClassDefinition = {
    id: raceDef.creatureType,
    name: `${raceDef.name} (${ctEngine?.name ?? raceDef.creatureType} HD)`,
    sourceOrigin: raceDef.sourceOrigin,
    hitDieSides: raceDef.racialHitDice?.hitDieSides ?? ctEngine?.hitDieSides ?? 8,
    skillPointsPerLevel: raceDef.racialHitDice?.skillPointsPerLevel ?? ctEngine?.skillPointsPerLevel ?? 2,
    classSkills: mergedClassSkills,
    maxLevel: maxRhdLevels,
    isPrestige: false,
    isNpcClass: false,
    castingMode: 'none',
    castingTradition: 'none',
    spellListAliasIds: [],
    forbidOpposedAlignmentSpells: false,
    disallowTrueNeutralForNonNeutralDeity: false,
    grantsLiteracy: true,
    proficiencies: {
      weapons: ctEngine?.weaponProficiencies ?? ['natural'],
      armor: ctEngine?.armorProficiencies ?? [],
      shields: []
    },
    progression: rhdProgression,
    acfSwaps: [],
    featureDetails: {}
  };
  return { classDef: virtualClass, isRacialHd: true };
}

/**
 * Canonical SPOC helper computing a `CharacterCreationDraft`'s Racial HD, Class HD,
 * Race + Template Level Adjustment, Starting ECL, active Dragon Age Tier, and combined ability adjustments.
 */
export function computeCreationDraftEclSummary(
  draft: CharacterCreationDraft,
  sysContent: DnD35SystemContent
): CreationDraftEclSummary {
  const raceDef = sysContent.races[draft.raceId];
  const tiers = raceDef?.rhdProgression?.tiers ?? [];
  const defaultTierId = tiers[0]?.tierId;
  const resolvedTierId =
    draft.dragonAgeCategoryId && tiers.some((t) => t.tierId === draft.dragonAgeCategoryId)
      ? draft.dragonAgeCategoryId
      : defaultTierId;
  const tierSnapshot = raceDef && resolvedTierId ? resolveDragonTierSnapshot(raceDef, resolvedTierId) : undefined;

  const startingRacialHd =
    draft.startingRacialHdCount !== undefined
      ? Math.max(1, draft.startingRacialHdCount)
      : (tierSnapshot?.tier.hitDice ?? raceDef?.rhdProgression?.baseHdCount ?? 0);
  const { isRacialHd } = resolveClassOrRacialHdDefinition(draft.classId, raceDef, sysContent);
  const classHd = !raceDef || isRacialHd ? 0 : 1;
  const totalHd = Math.max(1, startingRacialHd + classHd);

  const raceLa = tierSnapshot?.tier.levelAdjustment ?? raceDef?.levelAdjustment ?? 0;
  const appliedTemplates: DnD35Template[] = [];
  const seenTplIds = new Set<string>();
  for (const tplId of draft.templateIds ?? []) {
    if (seenTplIds.has(tplId)) continue;
    const tpl = sysContent.templates?.[tplId];
    if (!tpl) continue;
    const allowedTypes = tpl.targetCreatureTypes ?? [];
    if (raceDef && allowedTypes.length > 0 && !allowedTypes.includes(raceDef.creatureType)) {
      continue;
    }
    seenTplIds.add(tplId);
    appliedTemplates.push(tpl);
  }
  const templateLa = appliedTemplates.reduce((sum, tpl) => sum + (tpl.levelAdjustmentDelta ?? 0), 0);
  const totalLa = raceLa + templateLa;

  const combinedAbilityAdjustments: Record<AbilityId, number> = {
    str: 0,
    dex: 0,
    con: 0,
    int: 0,
    wis: 0,
    cha: 0
  };
  const baseSource = tierSnapshot?.abilityAdjustments ?? raceDef?.abilityAdjustments;
  for (const ab of ALL_ABILITY_IDS) {
    let totalAdj = baseSource?.[ab] ?? 0;
    for (const tpl of appliedTemplates) {
      totalAdj += tpl.abilityScoreModifiers?.[ab] ?? 0;
    }
    combinedAbilityAdjustments[ab] = totalAdj;
  }

  return {
    startingRacialHd,
    classHd,
    totalHd,
    raceLa,
    templateLa,
    totalLa,
    ecl: totalHd + totalLa,
    ...(tierSnapshot !== undefined ? { tierSnapshot } : {}),
    appliedTemplates,
    combinedAbilityAdjustments
  };
}
