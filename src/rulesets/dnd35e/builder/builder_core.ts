import { evaluateDiceExpression } from '../math/dice.ts';
import { computeMaxSkillRankCap } from '../skills.ts';
import { type AbilityId, ALL_ABILITY_IDS, type DnD35EntityData, type DnD35SpellSchool } from '../types/dnd35e.types.ts';
import type { DnD35ClassDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { POINT_BUY_COST_TABLE } from './builder_types.ts';

export {
  ELITE_ABILITY_ARRAY,
  INVENTORY_CAPACITY_HEADROOM,
  MAX_CHARACTER_MANNERISMS,
  MAX_CHARACTER_NAME_LENGTH,
  MAX_CHARACTER_TITLE_LENGTH,
  NONELITE_ABILITY_ARRAY,
  POINT_BUY_COST_TABLE,
  POINT_BUY_MAX_SCORE,
  POINT_BUY_MIN_SCORE,
  POINT_BUY_PRESETS,
  SYNERGY_RANK_THRESHOLD,
  type CharacterCreationDraft,
  type CreationDraftEclSummary,
  type LevelUpChoice
} from './builder_types.ts';

export { computeCreationDraftEclSummary, resolveClassOrRacialHdDefinition } from './builder_ecl.ts';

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

export {
  type FeatSlotPoolType,
  type FeatSlotDescriptor,
  type LevelUpFeatSlotOptions,
  buildOwnedFeatAcquisitionLevelMap,
  isFeatAllowedInSlot,
  computeFirstLevelFeatSlotBudget,
  computeLevelUpFeatSlots
} from './builder_feats.ts';

/** First-level skill point multiplier (`x4`). */
const FIRST_LEVEL_SKILL_MULTIPLIER = 4;

/** Minimum skill points gained per level regardless of negative INT modifier (`1`). */
const MIN_SKILL_POINTS_PER_LEVEL = 1;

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
 * Sums immediate `bonus_skill_points` modifiers granted by feats selected at the current creation
 * or level-up step (e.g., *Open Minded* granting +5 skill points immediately).
 */
export function computeSelectedFeatsBonusSkillPoints(
  selectedFeatIds: ReadonlyArray<string>,
  sysContent: Pick<DnD35SystemContent, 'feats'>
): number {
  let bonus = 0;
  for (const rawId of selectedFeatIds) {
    const baseId = rawId.includes(':') ? rawId.slice(0, rawId.indexOf(':')) : rawId;
    const feat = sysContent.feats[rawId] ?? sysContent.feats[baseId];
    if (!feat) continue;
    for (const mod of [...feat.modifiers, ...(feat.effectBundle?.modifiers ?? [])]) {
      if (mod.target === 'bonus_skill_points' && mod.value > 0) {
        bonus += mod.value;
      }
    }
  }
  return bonus;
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

/**
 * Computes the effective list of class skill IDs for a class, Cleric domains, and selected feats.
 */
export function getEffectiveClassSkillIds(
  classDef: DnD35ClassDefinition | undefined,
  domainIds: ReadonlyArray<string>,
  sysContent: DnD35SystemContent,
  featIds?: ReadonlyArray<string>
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
  for (const rawFeatId of featIds ?? []) {
    const parsed = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[parsed.baseFeatId];
    for (const s of featDef?.effectBundle?.classSkillsAdded ?? []) addSkillWithSubskills(s);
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
