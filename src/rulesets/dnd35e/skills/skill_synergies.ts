import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { buildConditionStatModifiers } from '../combat/condition_registry.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { dndFloor } from '../math/multipliers.ts';
import { appendSourcePath, resolveTypedModifiersWithBreakdown } from '../modifiers.ts';
import { evaluateEffectBundle } from '../srd_registry.ts';
import {
  type AbilityId,
  type AbilityScoresRecord,
  ALL_ABILITY_IDS,
  type DnD35ConditionId,
  type DnD35SkillResolution,
  type StatModifier,
  type StatQueryContext
} from '../types/dnd35e.types.ts';
import type {
  DnD35ConditionDefinition,
  DnD35FeatDefinition,
  DnD35SkillDefinition
} from '../types/dnd35e_system.types.ts';
import {
  CLASS_SKILL_RANK_CAP_OFFSET,
  EPIC_SYNERGY_INITIAL_RANKS,
  EPIC_SYNERGY_INTERVAL_RANKS,
  SYNERGY_BONUS_AMOUNT,
  SYNERGY_REQUIRED_RANKS,
  TAKE_10_VALUE
} from './skill_constants.ts';

/**
 * Computes maximum allowed skill ranks for a class skill (`HD + 3`) vs. cross-class skill (`(HD + 3) / 2`).
 *
 * @param totalHD Entity's total Hit Dice ($\ge 1$).
 * @param isClassSkill True if the skill is a class skill for any of the entity's classes.
 * @returns Maximum rank cap (`number`, allowing `.5` for cross-class).
 */
export function computeMaxSkillRankCap(totalHD: number, isClassSkill: boolean): number {
  const maxClassRanks = Math.max(1, dndFloor(totalHD)) + CLASS_SKILL_RANK_CAP_OFFSET;
  return isClassSkill ? maxClassRanks : maxClassRanks / 2;
}

/**
 * Computes the total untyped Synergy bonus (`+2` per qualifying source skill with $\lfloor \text{ranks} \rfloor \ge 5$).
 *
 * @param synergyFromSkills List of source skill IDs that grant synergy to this check.
 * @param allSkillRanks Entity's skill rank map.
 * @returns Total synergy bonus ($\ge 0$).
 */
export function computeSkillSynergyBonus(
  synergyFromSkills: ReadonlyArray<string>,
  allSkillRanks: Readonly<Record<string, number>>
): number {
  let bonus = 0;
  for (const sourceSkillId of synergyFromSkills) {
    const raw = allSkillRanks[sourceSkillId] ?? 0;
    const whole = dndFloor(raw);
    if (whole >= SYNERGY_REQUIRED_RANKS) {
      bonus += SYNERGY_BONUS_AMOUNT;
      if (whole >= EPIC_SYNERGY_INITIAL_RANKS) {
        bonus += Math.floor((whole - SYNERGY_REQUIRED_RANKS) / EPIC_SYNERGY_INTERVAL_RANKS) * SYNERGY_BONUS_AMOUNT;
      }
    }
  }
  return bonus;
}

/**
 * Finds all skills in a skill registry that receive a synergy bonus from the specified source skill.
 * @param sourceSkillId The source skill providing synergy.
 * @param skillRegistry Loaded skill definitions map.
 * @returns List of target skill IDs that list sourceSkillId in their synergyFromSkills.
 */
export function getSkillsGrantedSynergyBy(
  sourceSkillId: string,
  skillRegistry: Readonly<Record<string, DnD35SkillDefinition>>
): ReadonlyArray<string> {
  const results: string[] = [];
  for (const [targetId, def] of Object.entries(skillRegistry)) {
    if (def.synergyFromSkills.includes(sourceSkillId)) {
      results.push(targetId);
    }
  }
  return results;
}

/**
 * Builds passive/conditional StatModifiers unlocked by skill rank thresholds (e.g. 5+ ranks in Tumble
 * granting +1 dodge AC when fighting defensively or using total defense).
 *
 * @param allSkillRanks Entity's skill rank map.
 * @param skillRegistry Loaded D&D 3.5e skill definitions.
 * @returns Array of unlocked `StatModifier` entries with `sourcePath: "skill:<id>/threshold:<minRanks>/<modId>"`.
 */
export function buildSkillRankThresholdModifiers(
  allSkillRanks: Readonly<Record<string, number>>,
  skillRegistry: Readonly<Record<string, DnD35SkillDefinition>>
): ReadonlyArray<StatModifier> {
  const modifiers: StatModifier[] = [];
  for (const [skillId, rawRanks] of Object.entries(allSkillRanks)) {
    const wholeRanks = dndFloor(Math.max(0, rawRanks));
    if (wholeRanks < 1) continue;
    const skillDef = skillRegistry[skillId];
    if (!skillDef || skillDef.rankThresholdModifiers.length === 0) continue;
    for (const entry of skillDef.rankThresholdModifiers) {
      if (wholeRanks < entry.minRanks) continue;
      const rootPath = appendSourcePath(`skill:${skillDef.id}`, `threshold:${entry.minRanks}`);
      for (const mod of entry.modifiers) {
        modifiers.push({
          targetStat: mod.target,
          value: mod.value,
          bonusType: mod.type,
          sourceId: `skill:${skillDef.id}:${mod.id}`,
          sourcePath: appendSourcePath(rootPath, mod.id),
          origin: 'ex',
          ...(mod.condition !== undefined ? { condition: mod.condition } : {})
        });
      }
      if (entry.effectBundle) {
        const evalResult = evaluateEffectBundle(entry.effectBundle, rootPath);
        modifiers.push(...evalResult.statModifiers);
      }
    }
  }
  return modifiers;
}

/**
 * Result of evaluating unlocked skill rank threshold effects across all skills.
 */
export interface SkillRankThresholdEffectsResult {
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly grantedTags: ReadonlyArray<string>;
}

/**
 * Evaluates all unlocked passive stat modifiers and semantic tags granted by skill rank thresholds
 * (e.g., 5 ranks in Balance granting "trait:balance_uncanny_flat_footed", 5 ranks in Tumble granting "trait:tumble_acrobatic_defense").
 *
 * @param allSkillRanks Entity's skill rank map.
 * @param skillRegistry Loaded D&D 3.5e skill definitions.
 * @returns Combined modifiers and grantedTags.
 */
export function evaluateSkillRankThresholdEffects(
  allSkillRanks: Readonly<Record<string, number>>,
  skillRegistry: Readonly<Record<string, DnD35SkillDefinition>>
): SkillRankThresholdEffectsResult {
  const statModifiers = buildSkillRankThresholdModifiers(allSkillRanks, skillRegistry);
  const grantedTags = new Set<string>();

  for (const [skillId, rawRanks] of Object.entries(allSkillRanks)) {
    const wholeRanks = dndFloor(Math.max(0, rawRanks));
    if (wholeRanks < 1) continue;
    const skillDef = skillRegistry[skillId];
    if (!skillDef) continue;

    for (const entry of skillDef.rankThresholdModifiers) {
      if (wholeRanks < entry.minRanks) continue;
      for (const tag of entry.grantedTags ?? []) {
        grantedTags.add(tag);
      }
      if (entry.effectBundle) {
        const rootPath = appendSourcePath(`skill:${skillDef.id}`, `threshold:${entry.minRanks}`);
        const evalResult = evaluateEffectBundle(entry.effectBundle, rootPath);
        for (const tag of evalResult.grantedTags) {
          grantedTags.add(tag);
        }
      }
    }
  }

  return {
    statModifiers,
    grantedTags: Array.from(grantedTags)
  };
}

/** Parameters for resolving a complete actor skill breakdown map in a single pass. */
export interface ResolveActorSkillsSnapshotParams {
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly effectiveAbilityModifiers: Readonly<Record<AbilityId, number>>;
  readonly isConNonability?: boolean | undefined;
  readonly statModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly conditions?: ReadonlyArray<string> | undefined;
  readonly armorCheckPenalty?: number | undefined;
  readonly minSkillRanksFloor?: number | undefined;
  readonly ruleOverrides?: ReadonlyArray<{ readonly ruleKey: string; readonly value: unknown }> | undefined;
  readonly skillRankFloors?: Readonly<Record<string, number>> | undefined;
  readonly skillRegistry?: Readonly<Record<string, DnD35SkillDefinition>> | undefined;
  readonly conditionRegistry?: Readonly<Record<string, DnD35ConditionDefinition>> | undefined;
  readonly context?: StatQueryContext | undefined;
}

/**
 * Shared SPOC helper computing effective Armor Check Penalty applied to `skillId`,
 * honoring declarative `ignore_acp_skills` rule overrides (e.g. *Armored Stealth*).
 */
export function resolveEffectiveSkillAcp(
  skillId: string,
  armorCheckPenalty: number,
  acpMultiplier: number,
  ruleOverrides?: ReadonlyArray<{ readonly ruleKey: string; readonly value: unknown }>
): number {
  if (acpMultiplier <= 0 || armorCheckPenalty === 0) return 0;
  if (ruleOverrides) {
    for (const ro of ruleOverrides) {
      if (ro.ruleKey !== DND35E_RULE_KEY.IgnoreAcpSkills) continue;
      if (ro.value === skillId || ro.value === '*' || ro.value === true) return 0;
    }
  }
  return -Math.abs(armorCheckPenalty) * acpMultiplier;
}

/**
 * Shared SPOC helper determining whether `skillId` may be attempted untrained despite `trainedOnly: true`,
 * honoring declarative `allow_untrained_skill_prefixes` rule overrides (e.g. *Rite of Waking*).
 */
export function isSkillUntrainedAllowed(
  skillId: string,
  trainedOnly: boolean,
  wholeRanks: number,
  ruleOverrides?: ReadonlyArray<{ readonly ruleKey: string; readonly value: unknown }>
): boolean {
  if (!trainedOnly || wholeRanks >= 1) return true;
  if (!ruleOverrides) return false;
  for (const ro of ruleOverrides) {
    if (ro.ruleKey !== DND35E_RULE_KEY.AllowUntrainedSkillPrefixes || typeof ro.value !== 'string') continue;
    if (skillId.startsWith(ro.value) || ro.value === '*') return true;
  }
  return false;
}

/**
 * Shared SPOC helper resolving effective whole ranks for `skillId`, taking the max of raw ranks,
 * global `minSkillRanksFloor` (e.g. Bardic Knack), and per-skill `skillRankFloors` (e.g. *Eternal Knowledge*).
 */
export function resolveEffectiveSkillRankFloor(
  skillId: string,
  rawRanks: number,
  minSkillRanksFloor?: number,
  skillRankFloors?: Readonly<Record<string, number>>
): number {
  let effective = rawRanks;
  if (minSkillRanksFloor !== undefined && minSkillRanksFloor > 0) {
    effective = Math.max(effective, minSkillRanksFloor);
  }
  const perSkillFloor = skillRankFloors?.[skillId];
  if (perSkillFloor !== undefined && perSkillFloor > 0) {
    effective = Math.max(effective, perSkillFloor);
  }
  return dndFloor(Math.max(0, effective));
}

/**
 * Resolves the canonical `DnD35SkillResolution` breakdown for every skill in `skillRegistry`
 * (plus any custom rank keys in `skillRanks`), incorporating Stage 2 `effectiveAbilityModifiers`,
 * Undead `CON: null -> CHA` concentration substitution, Bardic Knack rank floors, 5-rank/epic synergies,
 * equipped `armorCheckPenalty` (`acpMultiplier`), declarative Condition skill penalties, and 18-type bonus stacking.
 */
export function resolveActorSkillsSnapshot(
  params: ResolveActorSkillsSnapshotParams
): Readonly<Record<string, DnD35SkillResolution>> {
  const {
    skillRanks,
    effectiveAbilityModifiers,
    isConNonability = false,
    statModifiers = [],
    conditions = [],
    armorCheckPenalty = 0,
    minSkillRanksFloor,
    ruleOverrides,
    skillRankFloors,
    skillRegistry = {},
    conditionRegistry,
    context
  } = params;

  const isAllSkillsTarget = (targetStat: string): boolean =>
    targetStat === 'skills' ||
    targetStat === 'skill_all' ||
    targetStat === 'all_skills' ||
    targetStat === 'skill_check';
  const isSpecificSkillTarget = (targetStat: string, skillId: string): boolean =>
    targetStat === `skill:${skillId}` || targetStat === `skill_${skillId}`;

  const hasProjectedConditionMods = statModifiers.some((m) => {
    const sp = m.sourcePath ?? '';
    return sp.startsWith('condition:') && !sp.startsWith('condition:negative_level');
  });
  const conditionSkillMods = hasProjectedConditionMods
    ? []
    : buildConditionStatModifiers(conditions as ReadonlyArray<DnD35ConditionId>, conditionRegistry).filter(
        (m) => isAllSkillsTarget(m.targetStat) || m.targetStat.startsWith('skill:') || m.targetStat.startsWith('skill_')
      );
  const existingSourceIds = new Set(statModifiers.map((m) => m.sourceId));
  const missingConditionMods = conditionSkillMods.filter((m) => !existingSourceIds.has(m.sourceId));

  const sharedSkillMods = [
    ...statModifiers.filter((m) => isAllSkillsTarget(m.targetStat)),
    ...missingConditionMods.filter((m) => isAllSkillsTarget(m.targetStat))
  ];
  const allSkillIds = new Set<string>([...Object.keys(skillRegistry), ...Object.keys(skillRanks)]);
  const resolved: Record<string, DnD35SkillResolution> = {};

  for (const skillId of allSkillIds) {
    const def = skillRegistry[skillId];
    const rawRanks = skillRanks[skillId] ?? 0;
    const effectiveRanks = resolveEffectiveSkillRankFloor(skillId, rawRanks, minSkillRanksFloor, skillRankFloors);
    const baseKeyAbility: AbilityId = def?.keyAbility ?? 'int';
    const keyAbility: AbilityId = skillId === 'concentration' && isConNonability ? 'cha' : baseKeyAbility;
    const keyAbilityModifier = effectiveAbilityModifiers[keyAbility] ?? 0;
    const synergyBonus = computeSkillSynergyBonus(def?.synergyFromSkills ?? [], skillRanks);
    const acpMultiplier = def?.acpMultiplier ?? 0;
    const acpApplied = resolveEffectiveSkillAcp(skillId, armorCheckPenalty, acpMultiplier, ruleOverrides);

    const specificMods = statModifiers.filter((m) => isSpecificSkillTarget(m.targetStat, skillId));
    const specificCondMods = missingConditionMods.filter((m) => isSpecificSkillTarget(m.targetStat, skillId));
    const combinedMods: StatModifier[] = [...specificMods, ...specificCondMods, ...sharedSkillMods];

    const modifierBreakdown = resolveTypedModifiersWithBreakdown(combinedMods, context);
    const miscModifier = synergyBonus + modifierBreakdown.total + acpApplied;
    const totalModifier = effectiveRanks + keyAbilityModifier + miscModifier;

    resolved[skillId] = {
      skillId,
      rawRanks,
      effectiveRanks,
      trained: effectiveRanks >= 1,
      keyAbility,
      keyAbilityModifier,
      synergyBonus,
      acpApplied,
      modifierBreakdown,
      miscModifier,
      totalModifier,
      totalBonus: totalModifier
    };
  }

  return resolved;
}

/**
 * Evaluates Knowledge Devotion and similar skill-check-scaled combat bonus feats
 * (`skillCheckCombatBonus` descriptor paired with skill `studiedCreatureTags`).
 * Reads the actor's canonical `resolvedSkills` snapshot (or computes it via `resolveActorSkillsSnapshot`)
 * and emits tag-conditioned `StatModifier`s against `skillDef.studiedCreatureTags`.
 */
export function buildKnowledgeDevotionModifiers(
  actorFeats: ReadonlyArray<string>,
  skillRanks: Readonly<Record<string, number>>,
  abilityScores: AbilityScoresRecord,
  featRegistry: Readonly<Record<string, DnD35FeatDefinition>>,
  skillRegistry: Readonly<Record<string, DnD35SkillDefinition>>,
  suppressedBundleIds: ReadonlyArray<string> = [],
  resolvedSkills?: Readonly<Record<string, DnD35SkillResolution>> | undefined,
  statModifiers?: ReadonlyArray<StatModifier> | undefined
): ReadonlyArray<StatModifier> {
  let skillsMap = resolvedSkills;
  if (!skillsMap) {
    const effMods = {} as Record<AbilityId, number>;
    for (const abId of ALL_ABILITY_IDS) {
      const state = abilityScores[abId];
      const modTotal = (statModifiers ?? [])
        .filter((m) => m.targetStat === abId || m.targetStat === `ability:${abId}`)
        .reduce((sum, m) => sum + m.value, 0);
      effMods[abId] = computeAbilityModifier(computeEffectiveAbilityScore(state, modTotal));
    }
    skillsMap = resolveActorSkillsSnapshot({
      skillRanks,
      effectiveAbilityModifiers: effMods,
      isConNonability: abilityScores.con.base === null,
      statModifiers,
      skillRegistry
    });
  }

  const modifiers: StatModifier[] = [];
  for (const rawFeatId of actorFeats) {
    const baseId = rawFeatId.includes(':') ? rawFeatId.split(':')[0]! : rawFeatId;
    if (suppressedBundleIds.includes(rawFeatId) || suppressedBundleIds.includes(baseId)) continue;
    const featDef = featRegistry[rawFeatId] ?? featRegistry[baseId];
    const cfg = featDef?.skillCheckCombatBonus;
    if (!featDef || !cfg || cfg.tiers.length === 0) continue;

    for (const skillDef of Object.values(skillRegistry)) {
      if (!skillDef.id.startsWith(cfg.skillPrefix) || skillDef.studiedCreatureTags.length === 0) continue;
      const investedRanks = dndFloor(Math.max(0, skillRanks[skillDef.id] ?? 0));
      if (investedRanks < 1) continue;

      const resolvedSkill = skillsMap[skillDef.id];
      const skillTotalMod = resolvedSkill?.totalModifier ?? investedRanks;
      const checkTotal = (cfg.baselineTake10 ? TAKE_10_VALUE : 0) + skillTotalMod;

      const tier =
        cfg.tiers.find(
          (t) =>
            (t.minCheck === undefined || checkTotal >= t.minCheck) &&
            (t.maxCheck === undefined || checkTotal <= t.maxCheck)
        ) ?? cfg.tiers[0];
      if (!tier || tier.bonus === 0) continue;

      for (const target of cfg.targets) {
        modifiers.push({
          targetStat: target as StatModifier['targetStat'],
          value: tier.bonus,
          bonusType: cfg.bonusType,
          sourceId: `feat:${featDef.id}:${skillDef.id}:${target}`,
          sourcePath: appendSourcePath(`feat:${featDef.id}`, `skill:${skillDef.id}/${target}`),
          origin: 'ex',
          condition: { targetTagsAny: skillDef.studiedCreatureTags }
        });
      }
    }
  }
  return modifiers;
}
