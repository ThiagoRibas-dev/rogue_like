import { resolveDragonTierSnapshot, type ResolvedDragonTierSnapshot } from '../families/dragon_tier_effects.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { evaluateBabCurve, evaluateSaveCurve } from '../progression.ts';
import { computeMaxSkillRankCap, SYNERGY_REQUIRED_RANKS } from '../skills.ts';
import {
  type AbilityId,
  ALL_ABILITY_IDS,
  type DnD35Alignment,
  type DnD35EntityData,
  type DnD35SpellSchool
} from '../types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35RaceDefinition,
  DnD35SystemContent,
  DnD35Template
} from '../types/dnd35e_system.types.ts';

/** Standard D&D 3.5e DMG Point-Buy cost table (scores 8 through 18). */
export const POINT_BUY_COST_TABLE: Readonly<Record<number, number>> = {
  8: 0,
  9: 1,
  10: 2,
  11: 3,
  12: 4,
  13: 5,
  14: 6,
  15: 8,
  16: 10,
  17: 13,
  18: 16
};

/** Standard Point-Buy budget presets (`25` Standard, `28` High-Powered, `32` Elite). */
export const POINT_BUY_PRESETS: ReadonlyArray<number> = [25, 28, 32];

/** Standard D&D 3.5e Elite Array ability scores (PCs, Monsters with PC classes, Heroic NPCs). */
export const ELITE_ABILITY_ARRAY: ReadonlyArray<number> = [15, 14, 13, 12, 10, 8];

/** Standard D&D 3.5e Nonelite Array ability scores (creatures with only NPC class levels, DMG p. 110). */
export const NONELITE_ABILITY_ARRAY: ReadonlyArray<number> = [13, 12, 11, 10, 9, 8];

/** Minimum and maximum base ability scores allowed in Point-Buy. */
export const POINT_BUY_MIN_SCORE = 8;
export const POINT_BUY_MAX_SCORE = 18;

/** First-level skill point multiplier (`x4`). */
const FIRST_LEVEL_SKILL_MULTIPLIER = 4;

/** Minimum skill points gained per level regardless of negative INT modifier (`1`). */
const MIN_SKILL_POINTS_PER_LEVEL = 1;

/** Minimum ranks required in a source skill to unlock a +2 synergy bonus (`5`). */
export const SYNERGY_RANK_THRESHOLD = SYNERGY_REQUIRED_RANKS;

/** Maximum allowed length for character name and title/epithet inputs. */
export const MAX_CHARACTER_NAME_LENGTH = 32;

/** Maximum allowed length for optional character title/epithet. */
export const MAX_CHARACTER_TITLE_LENGTH = 32;

/** Maximum selectable mannerism/trait tags per character during creation. */
export const MAX_CHARACTER_MANNERISMS = 4;

/** Extra inventory slot headroom ensured above spawned starting items. */
export const INVENTORY_CAPACITY_HEADROOM = 5;

export {
  buildCustomItemsFromPackage,
  COMMON_ADVENTURER_GEAR_ITEMS,
  computeCustomKitCostCp,
  computeKitTotalWeightLbs,
  FREE_STARTER_OUTFIT_IDS,
  getStarterOutfitIds,
  resolveClassStartingWealthCp,
  rollClassStartingWealthCp,
  STARTING_EQUIPMENT_PACKAGES,
  type StartingEquipmentPackage,
  type StartingEquipSlot,
  type StartingPackageItemEntry
} from './starting_packages.ts';
import type { StartingPackageItemEntry } from './starting_packages.ts';

/** Draft state for the D&D 3.5e Character Creation Wizard. */
export interface CharacterCreationDraft {
  readonly characterName?: string | undefined;
  readonly characterTitle?: string | undefined;
  readonly spriteId?: string | undefined;
  readonly spriteManuallySelected?: boolean | undefined;
  readonly glyphColor?: string | undefined;
  readonly mannerisms?: ReadonlyArray<string> | undefined;
  readonly raceId: string;
  readonly dragonAgeCategoryId?: string | undefined;
  readonly startingRacialHdCount?: number | undefined;
  readonly templateIds?: ReadonlyArray<string> | undefined;
  readonly classId: string;
  readonly alignment: DnD35Alignment;
  readonly abilityMethod: 'point_buy' | 'elite_array' | 'rolled_4d6kh3';
  readonly pointBuyBudget: number;
  readonly baseAbilityScores: Readonly<Record<AbilityId, number>>;
  readonly selectedAcfs: ReadonlyArray<string>;
  readonly domains: ReadonlyArray<string>;
  readonly arcaneSchool?: DnD35SpellSchool | undefined;
  readonly prohibitedSchools: ReadonlyArray<DnD35SpellSchool>;
  readonly favoredEnemyType?: string | undefined;
  readonly combatStyle?: 'archery' | 'two_weapon' | undefined;
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly selectedFeats: ReadonlyArray<string>;
  readonly knownSpells: ReadonlyArray<string>;
  readonly equipmentPackageId: string;
  readonly equipmentMode?: 'preset' | 'custom' | undefined;
  readonly customStartingBudgetCp?: number | undefined;
  readonly customStartingBudgetRolled?: boolean | undefined;
  readonly customStartingBudgetClassId?: string | undefined;
  readonly customEquipmentItems?: ReadonlyArray<StartingPackageItemEntry> | undefined;
  readonly customFreeOutfitId?: string | undefined;
  readonly deityId?: string | undefined;
  readonly deityFavoredWeaponId?: string | undefined;
  readonly familiarId?: string | undefined;
  readonly animalCompanionId?: string | undefined;
  readonly addedDomains?: ReadonlyArray<string> | undefined;
  readonly tradedDomainPowers?: ReadonlyArray<string> | undefined;
  readonly tradedDomainsForDevotion?:
    ReadonlyArray<{ readonly domainId: string; readonly devotionFeatId: string }> | undefined;
  readonly selectedManeuvers?: ReadonlyArray<string> | undefined;
  readonly selectedStances?: ReadonlyArray<string> | undefined;
  readonly readiedManeuvers?: ReadonlyArray<string> | undefined;
  readonly selectedSoulmelds?: ReadonlyArray<string> | undefined;
  readonly primaryAmbitionId?: string | undefined;
}

/** Input payload for advancing an actor by 1 class level in the Level-Up Modal. */
export interface LevelUpChoice {
  readonly classId: string;
  readonly hpMethod: 'average' | 'roll';
  readonly abilityScoreIncrease?: AbilityId | undefined;
  readonly addedSkillRanks: Readonly<Record<string, number>>;
  readonly selectedSkillTricks?: ReadonlyArray<string> | undefined;
  readonly spendSkillPointsForLiteracy?: boolean | undefined;
  readonly selectedFeats: ReadonlyArray<string>;
  readonly selectedAcfs?: ReadonlyArray<string> | undefined;
  readonly learnedSpells?: ReadonlyArray<string> | undefined;
  readonly advancedSpellcastingClassIds?: ReadonlyArray<string> | undefined;
  readonly learnedSpellsByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  readonly combatStyle?: 'archery' | 'two_weapon' | undefined;
  readonly favoredEnemyAdded?: string | undefined;
  readonly favoredEnemyBoosted?: string | undefined;
  readonly rogueSpecialAbility?: string | undefined;
  readonly deityFavoredWeaponId?: string | undefined;
  readonly familiarId?: string | undefined;
  readonly animalCompanionId?: string | undefined;
  readonly addedDomains?: ReadonlyArray<string> | undefined;
  readonly tradedDomainPowers?: ReadonlyArray<string> | undefined;
  readonly tradedDomainsForDevotion?:
    ReadonlyArray<{ readonly domainId: string; readonly devotionFeatId: string }> | undefined;
  readonly selectedManeuvers?: ReadonlyArray<string> | undefined;
  readonly selectedStances?: ReadonlyArray<string> | undefined;
  readonly readiedManeuvers?: ReadonlyArray<string> | undefined;
  readonly swappedManeuver?: { readonly removeId: string; readonly addId: string } | undefined;
  readonly featManeuverClassBindings?: Readonly<Record<string, string>> | undefined;
  readonly selectedSoulmelds?: ReadonlyArray<string> | undefined;
}

/**
 * Computes the total Point-Buy cost of a 6-ability score assignment.
 */
export function calculatePointBuyCost(baseScores: Readonly<Record<AbilityId, number>>): number {
  let total = 0;
  for (const abId of ALL_ABILITY_IDS) {
    const cost = POINT_BUY_COST_TABLE[baseScores[abId]];
    if (cost === undefined) return Number.POSITIVE_INFINITY;
    total += cost;
  }
  return total;
}

/**
 * Rolls 6 ability scores using deterministic `4d6kh3` (roll 4d6, keep highest 3).
 */
export function rollAbilityScores4d6DropLowest(): Readonly<Record<AbilityId, number>> {
  return {
    str: evaluateDiceExpression('4d6kh3').total,
    dex: evaluateDiceExpression('4d6kh3').total,
    con: evaluateDiceExpression('4d6kh3').total,
    int: evaluateDiceExpression('4d6kh3').total,
    wis: evaluateDiceExpression('4d6kh3').total,
    cha: evaluateDiceExpression('4d6kh3').total
  };
}

/**
 * Computes the skill point budget for a single level-up or 1st-level character creation.
 */
export function calculateLevelSkillPointBudget(
  skillPointsPerLevel: number,
  intModifier: number,
  isFirstLevel: boolean,
  extraRaceFirstLevel = 0,
  extraRacePerLevel = 0
): number {
  const basePerLevel = Math.max(MIN_SKILL_POINTS_PER_LEVEL, skillPointsPerLevel + intModifier);
  return isFirstLevel
    ? basePerLevel * FIRST_LEVEL_SKILL_MULTIPLIER + extraRaceFirstLevel
    : basePerLevel + extraRacePerLevel;
}

/**
 * Computes the maximum allowed skill ranks for a skill at a given total Hit Dice.
 */
export function getSkillMaxRanks(totalHd: number, isClassSkill: boolean): number {
  return computeMaxSkillRankCap(totalHd, isClassSkill);
}

/**
 * Computes the total skill points spent for a set of rank additions.
 */
export function calculateSkillAllocationCost(
  addedRanks: Readonly<Record<string, number>>,
  classSkillIds: ReadonlyArray<string>
): number {
  let spent = 0;
  for (const [skillId, delta] of Object.entries(addedRanks)) {
    if (delta <= 0) continue;
    spent += classSkillIds.includes(skillId) ? delta : delta * 2;
  }
  return Math.round(spent * 100) / 100;
}

export {
  type FeatSlotPoolType,
  type FeatSlotDescriptor,
  type LevelUpFeatSlotOptions,
  WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS,
  buildOwnedFeatAcquisitionLevelMap,
  isFeatAllowedInSlot,
  computeFirstLevelFeatSlotBudget,
  computeLevelUpFeatSlots
} from './builder_feats.ts';

/**
 * Computes the effective list of class skill IDs for a class + Cleric domains.
 */
export function getEffectiveClassSkillIds(
  classDef: DnD35ClassDefinition | undefined,
  domainIds: ReadonlyArray<string>,
  sysContent: DnD35SystemContent
): ReadonlyArray<string> {
  if (!classDef) return [];
  const skills = new Set<string>();
  const addSkillWithSubskills = (sId: string): void => {
    skills.add(sId);
    if (sId === 'craft' && sysContent.skills) {
      for (const k of Object.keys(sysContent.skills)) {
        if (k.startsWith('craft_')) skills.add(k);
      }
    }
  };
  for (const s of classDef.classSkills) addSkillWithSubskills(s);
  for (const domId of domainIds) {
    const dom = sysContent.domains[domId];
    if (dom) {
      for (const s of dom.classSkillsAdded) addSkillWithSubskills(s);
    }
  }
  return Array.from(skills);
}

/**
 * Computes the union of all class skill IDs across every class the actor has ever taken.
 */
export function getActorEverClassSkillIds(
  dndData: DnD35EntityData | undefined,
  advancingClassId: string,
  domainIds: ReadonlyArray<string>,
  sysContent: DnD35SystemContent
): ReadonlyArray<string> {
  const skills = new Set<string>();
  const addSkillWithSubskills = (sId: string): void => {
    skills.add(sId);
    if (sId === 'craft' && sysContent.skills) {
      for (const k of Object.keys(sysContent.skills)) {
        if (k.startsWith('craft_')) skills.add(k);
      }
    }
  };
  const addFromClass = (cId: string): void => {
    const cDef = sysContent.classes[cId];
    if (cDef) {
      for (const sId of cDef.classSkills) addSkillWithSubskills(sId);
      return;
    }
    const raceDef = dndData?.raceId ? sysContent.races[dndData.raceId] : undefined;
    if (
      raceDef &&
      (cId === 'racial_hd' || cId === raceDef.creatureType || cId === `racial:${raceDef.id}` || cId === raceDef.id)
    ) {
      const ctEngine = sysContent.creatureTypes[raceDef.creatureType];
      for (const sId of ctEngine?.classSkills ?? []) addSkillWithSubskills(sId);
      for (const sId of raceDef.classSkills ?? []) addSkillWithSubskills(sId);
    }
  };
  if (dndData) {
    for (const track of dndData.tracks) {
      if (track.levels > 0) addFromClass(track.trackId);
    }
    for (const rec of dndData.levelHistory ?? []) addFromClass(rec.classId);
  }
  addFromClass(advancingClassId);
  for (const domId of domainIds) {
    const dom = sysContent.domains[domId];
    if (dom) {
      for (const s of dom.classSkillsAdded) addSkillWithSubskills(s);
    }
  }
  for (const s of dndData?.grantedClassSkills ?? []) addSkillWithSubskills(s);
  return Array.from(skills);
}

/**
 * Validates Wizard Specialist School and Prohibited School choices per D&D 3.5e PHB p. 57.
 */
export function validateSpecialistSchoolSelection(
  school: DnD35SpellSchool,
  prohibited: ReadonlyArray<DnD35SpellSchool>
): { readonly valid: boolean; readonly reason?: string } {
  if (school === 'universal') {
    return prohibited.length === 0
      ? { valid: true }
      : { valid: false, reason: 'Generalist (Universal) wizards do not select prohibited schools.' };
  }
  if (prohibited.includes(school)) {
    return { valid: false, reason: 'Cannot prohibit your own specialty school.' };
  }
  if (prohibited.includes('divination') || prohibited.includes('universal')) {
    return { valid: false, reason: 'Divination and Universal cannot be chosen as prohibited schools.' };
  }
  const requiredCount = school === 'divination' ? 1 : 2;
  const uniqueCount = new Set(prohibited).size;
  if (uniqueCount !== requiredCount) {
    return {
      valid: false,
      reason: `${school} specialization requires exactly ${requiredCount} prohibited school(s).`
    };
  }
  return { valid: true };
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

/** Live starting ECL & trait summary for a `CharacterCreationDraft`. */
export interface CreationDraftEclSummary {
  readonly startingRacialHd: number;
  readonly classHd: number;
  readonly totalHd: number;
  readonly raceLa: number;
  readonly templateLa: number;
  readonly totalLa: number;
  readonly ecl: number;
  readonly tierSnapshot?: ResolvedDragonTierSnapshot | undefined;
  readonly appliedTemplates: ReadonlyArray<DnD35Template>;
  readonly combinedAbilityAdjustments: Readonly<Record<AbilityId, number>>;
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
