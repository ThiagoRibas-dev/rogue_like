import { computeAbilityModifier, computeEffectiveAbilityScore } from './abilities.ts';
import { buildPrerequisiteContextForActor } from './builder/builder_prereq_context.ts';
import { resolveDragonTierSnapshot } from './families/dragon_tier_effects.ts';
import { evaluatePrerequisiteAST } from './prerequisites.ts';
import { buildCreatureTypeAndSubtypeModifiers } from './semantic_tags.ts';
import { DND35E_BREATH_KEY, DND35E_PSIONICS_KEY, DND35E_TRAIT_TAG } from './constants/protocol_keys.constants.ts';
import type {
  AbilityId,
  AbilityScoresRecord,
  DamageReductionRule,
  DnD35ActorPsiLikeAbilityEntry,
  DnD35Alignment,
  DnD35EntityData,
  HitDieTrack,
  StatModifier
} from './types/dnd35e.types.ts';
import {
  DEFAULT_DND35E_RULESET_OPTIONS,
  type DnD35RulesetOptions,
  type DnD35SystemContent,
  type DnD35Template,
  type DnD35TemplateHdMatrixEntry
} from './types/dnd35e_system.types.ts';

/** Undead Hit Die sides (`d12`). */
const UNDEAD_HIT_DIE_SIDES = 12;

/** Mindless Undead fixed Wisdom score (`10`). */
const MINDLESS_UNDEAD_WIS = 10;

/** Mindless Undead fixed Charisma score (`1`). */
const MINDLESS_UNDEAD_CHA = 1;

/** Standard languages unlocked when a Sanctified-style template grants speaking with all creatures. */
const UNIVERSAL_SPEECH_LANGUAGES: ReadonlyArray<string> = [
  'common',
  'celestial',
  'draconic',
  'elven',
  'auran',
  'infernal',
  'abyssal',
  'sylvan',
  'aquan',
  'ignan',
  'terran',
  'undercommon',
  'dwarven',
  'giant',
  'gnoll',
  'gnome',
  'goblin',
  'halfling',
  'orc'
];

function flipAlignmentGoodEvilAxis(
  alignment: DnD35Alignment | undefined,
  goodEvil: 'good' | 'evil',
  preserveLawChaos: boolean
): DnD35Alignment | undefined {
  if (!alignment) return goodEvil === 'good' ? 'NG' : 'NE';
  const lawChaos = alignment.startsWith('L') ? 'L' : alignment.startsWith('C') ? 'C' : 'N';
  if (!preserveLawChaos) {
    return goodEvil === 'good' ? 'NG' : 'NE';
  }
  const suffix = goodEvil === 'good' ? 'G' : 'E';
  return `${lawChaos}${suffix}` as DnD35Alignment;
}
const MIN_TEMPLATE_ADJUSTED_CR = 0.125;

/**
 * Validates whether a creature (`DnD35EntityData`) satisfies all SRD prerequisites
 * (`targetCreatureTypes`, `allowedAlignments`, and declarative `prerequisites` AST) for a template.
 *
 * @param base Base creature `DnD35EntityData`.
 * @param template Template definition.
 * @param sysContent Optional D&D 3.5e system content for caster level & proficiency evaluation.
 * @returns `{ valid: boolean; reason?: string }`.
 */
export function validateTemplatePrerequisites(
  base: DnD35EntityData,
  template: DnD35Template,
  sysContent?: Readonly<DnD35SystemContent>
): { readonly valid: boolean; readonly reason?: string } {
  if (
    template.targetCreatureTypes &&
    template.targetCreatureTypes.length > 0 &&
    base.creatureType &&
    !template.targetCreatureTypes.includes(base.creatureType)
  ) {
    return {
      valid: false,
      reason: `Template "${template.name}" cannot be applied to creature type "${base.creatureType}". Allowed: ${template.targetCreatureTypes.join(', ')}`
    };
  }
  if (
    template.allowedAlignments &&
    template.allowedAlignments.length > 0 &&
    base.alignment !== undefined &&
    !template.allowedAlignments.includes(base.alignment)
  ) {
    return {
      valid: false,
      reason: `Template "${template.name}" requires alignment in: ${template.allowedAlignments.join(', ')}.`
    };
  }
  if (template.prerequisites) {
    const prereqCtx = buildPrerequisiteContextForActor(base, sysContent?.classes ?? {}, sysContent);
    if (!evaluatePrerequisiteAST(template.prerequisites, prereqCtx)) {
      return {
        valid: false,
        reason: `Template "${template.name}" prerequisites not met.`
      };
    }
  }
  return { valid: true };
}

function computeTemplateSrPrAndPlaAtHd(
  template: DnD35Template,
  effectiveTotalHd: number,
  initialSr: number | undefined,
  initialPr: number | undefined,
  plaMap: Map<string, DnD35ActorPsiLikeAbilityEntry>
): {
  readonly spellResistance: number | undefined;
  readonly powerResistance: number | undefined;
} {
  let spellResistance = initialSr;
  if (template.spellResistanceFormula) {
    const rawSr = template.spellResistanceFormula.base + template.spellResistanceFormula.perHitDie * effectiveTotalHd;
    const cappedSr =
      template.spellResistanceFormula.max !== undefined ? Math.min(template.spellResistanceFormula.max, rawSr) : rawSr;
    spellResistance = Math.max(spellResistance ?? 0, cappedSr);
  } else if (template.spellResistanceBonus !== undefined) {
    spellResistance = Math.max(spellResistance ?? 0, template.spellResistanceBonus);
  }

  let powerResistance = initialPr;
  if (template.powerResistanceFormula) {
    let rawPr = template.powerResistanceFormula.base + template.powerResistanceFormula.perHitDie * effectiveTotalHd;
    if (template.powerResistanceFormula.min !== undefined) {
      rawPr = Math.max(template.powerResistanceFormula.min, rawPr);
    }
    if (template.powerResistanceFormula.max !== undefined) {
      rawPr = Math.min(template.powerResistanceFormula.max, rawPr);
    }
    powerResistance = Math.max(powerResistance ?? 0, rawPr);
  } else if (template.powerResistanceBonus !== undefined) {
    powerResistance = Math.max(powerResistance ?? 0, template.powerResistanceBonus);
  }

  for (const [hdStr, grants] of Object.entries(template.plaUnlocksByHd ?? {})) {
    const minHd = Number(hdStr);
    if (Number.isNaN(minHd) || effectiveTotalHd < minHd) continue;
    for (const grant of grants) {
      const prev = plaMap.get(grant.powerId);
      plaMap.set(grant.powerId, {
        powerId: grant.powerId,
        usesPerDay: Math.max(prev?.usesPerDay ?? 0, grant.usesPerDay),
        manifesterLevelSource: grant.manifesterLevelSource,
        scalingAbility: grant.scalingAbility,
        sourceId: template.templateId
      });
    }
  }

  return { spellResistance, powerResistance };
}

/**
 * Resolves the explicit HD matrix entry for a template at a given effective Hit Dice total.
 * If not directly present, falls back to the highest key <= effectiveTotalHd,
 * or the lowest key if all keys are > effectiveTotalHd.
 *
 * @param template Template definition containing hdScalingByHd matrix.
 * @param effectiveTotalHd Total Hit Dice of the creature.
 * @returns Matched DnD35TemplateHdMatrixEntry or undefined if no matrix is defined.
 */
export function resolveTemplateHdMatrixEntry(
  template: DnD35Template,
  effectiveTotalHd: number
): DnD35TemplateHdMatrixEntry | undefined {
  const matrix = template.hdScalingByHd;
  if (!matrix || Object.keys(matrix).length === 0) {
    return undefined;
  }
  const directMatch = matrix[String(effectiveTotalHd)];
  if (directMatch) {
    return directMatch;
  }
  const numericKeys = Object.keys(matrix)
    .map((k) => Number(k))
    .filter((n) => !Number.isNaN(n))
    .sort((a, b) => a - b);
  if (numericKeys.length === 0) {
    return undefined;
  }
  const lowerOrEqualKeys = numericKeys.filter((k) => k <= effectiveTotalHd);
  const targetKey = lowerOrEqualKeys.length > 0 ? lowerOrEqualKeys[lowerOrEqualKeys.length - 1] : numericKeys[0];
  return matrix[String(targetKey)];
}

/**
 * Canonical SPOC syncing HD-scaled SR, PR, DR, energy resistances, and `plaUnlocksByHd` across all applied templates
 * whenever total Hit Dice change (creation, level-up, permanent level drain).
 */
export function syncAppliedTemplatesForTotalHd(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent
): DnD35EntityData {
  const appliedIds = dndData.appliedTemplateIds ?? [];
  if (appliedIds.length === 0) return dndData;

  const effectiveTotalHd = Math.max(
    1,
    dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const raceDef = dndData.raceId ? sysContent.races[dndData.raceId] : undefined;
  const tierSnap =
    raceDef && dndData.ageCategoryId ? resolveDragonTierSnapshot(raceDef, dndData.ageCategoryId) : undefined;
  let spellResistance = tierSnap?.tier.spellResistance ?? raceDef?.spellResistance;
  let powerResistance = raceDef?.powerResistance;

  let damageReduction: DamageReductionRule | undefined =
    tierSnap?.tier.damageReduction ?? raceDef?.damageReduction ?? dndData.damageReduction;
  const energyResistance: Record<string, number> = {
    ...(raceDef?.energyResistances ?? dndData.energyResistance ?? {})
  };

  const appliedSet = new Set(appliedIds);
  const plaMap = new Map<string, DnD35ActorPsiLikeAbilityEntry>();
  for (const prevPla of dndData.psiLikeAbilities ?? []) {
    if (prevPla.sourceId !== undefined && appliedSet.has(prevPla.sourceId)) continue;
    plaMap.set(prevPla.powerId, prevPla);
  }

  for (const tplId of appliedIds) {
    const tpl = sysContent.templates?.[tplId];
    if (!tpl) continue;
    const res = computeTemplateSrPrAndPlaAtHd(tpl, effectiveTotalHd, spellResistance, powerResistance, plaMap);
    spellResistance = res.spellResistance;
    powerResistance = res.powerResistance;

    if (tpl.damageReduction) {
      if (!damageReduction || tpl.damageReduction.amount >= damageReduction.amount) {
        damageReduction = {
          amount: tpl.damageReduction.amount,
          bypassTags: tpl.damageReduction.bypassTags,
          ...(tpl.damageReduction.requireAllTags !== undefined
            ? { requireAllTags: tpl.damageReduction.requireAllTags }
            : {})
        };
      }
    }
    for (const [key, val] of Object.entries(tpl.energyResistances ?? {})) {
      energyResistance[key] = Math.max(energyResistance[key] ?? 0, val);
    }

    const matrixEntry = resolveTemplateHdMatrixEntry(tpl, effectiveTotalHd);
    if (matrixEntry) {
      if (matrixEntry.damageReduction) {
        if (!damageReduction || matrixEntry.damageReduction.amount >= damageReduction.amount) {
          damageReduction = {
            amount: matrixEntry.damageReduction.amount,
            bypassTags: matrixEntry.damageReduction.bypassTags,
            ...(matrixEntry.damageReduction.requireAllTags !== undefined
              ? { requireAllTags: matrixEntry.damageReduction.requireAllTags }
              : {})
          };
        }
      }
      for (const [key, val] of Object.entries(matrixEntry.energyResistances ?? {})) {
        energyResistance[key] = Math.max(energyResistance[key] ?? 0, typeof val === 'number' ? val : 0);
      }
    }
  }

  const nextPlas = plaMap.size > 0 ? Array.from(plaMap.values()) : undefined;
  const {
    spellResistance: _oldSr,
    powerResistance: _oldPr,
    psiLikeAbilities: _oldPlas,
    damageReduction: _oldDr,
    energyResistance: _oldEr,
    ...rest
  } = dndData;
  return {
    ...rest,
    energyResistance,
    ...(damageReduction !== undefined ? { damageReduction } : {}),
    ...(spellResistance !== undefined ? { spellResistance } : {}),
    ...(powerResistance !== undefined ? { powerResistance } : {}),
    ...(nextPlas !== undefined ? { psiLikeAbilities: nextPlas } : {})
  };
}

/**
 * Applies an inherited or acquired creature template to an existing D&D 3.5e actor chassis,
 * producing a new immutable DnD35EntityData with all transformations applied.
 *
 * @param base Base entity data chassis.
 * @param template Template definition containing creature type shifts, stat deltas, and traits.
 * @param options Optional settings (`enforcePrerequisites`, `sysContent`).
 * @returns Transformed DnD35EntityData.
 */
export function applyCreatureTemplate(
  base: DnD35EntityData,
  template: DnD35Template,
  options?: {
    readonly enforcePrerequisites?: boolean;
    readonly sysContent?: Readonly<DnD35SystemContent>;
    readonly effectiveTotalHdOverride?: number | undefined;
    readonly rulesetOptions?: Pick<DnD35RulesetOptions, 'sanctifiedStripAbilitiesPolicy'> | undefined;
  }
): DnD35EntityData {
  if (
    template.targetCreatureTypes &&
    template.targetCreatureTypes.length > 0 &&
    base.creatureType &&
    !template.targetCreatureTypes.includes(base.creatureType)
  ) {
    throw new Error(
      `Template "${template.name}" cannot be applied to creature type "${base.creatureType}". Allowed: ${template.targetCreatureTypes.join(', ')}`
    );
  }
  if (options?.enforcePrerequisites) {
    const check = validateTemplatePrerequisites(base, template, options.sysContent);
    if (!check.valid) {
      throw new Error(check.reason ?? `Template "${template.name}" prerequisites not met.`);
    }
  }

  let creatureType = template.resultCreatureType ?? base.creatureType;
  if (template.convertTypeMap && base.creatureType && template.convertTypeMap[base.creatureType]) {
    creatureType = template.convertTypeMap[base.creatureType]!;
  }
  const grantedTags = template.grantedTags ?? [];
  const stripSubtypeSet = new Set(template.stripSubtypes ?? []);
  const existingSubtypes = (base.subtypes ?? []).filter((st) => !stripSubtypeSet.has(st));
  const mergedSubtypes = Array.from(new Set([...existingSubtypes, ...template.addSubtypes, ...grantedTags]));
  const nextAlignment = template.flipAlignmentAxis
    ? flipAlignmentGoodEvilAxis(
        base.alignment,
        template.flipAlignmentAxis.goodEvil,
        template.flipAlignmentAxis.preserveLawChaos
      )
    : base.alignment;
  const stripTemplateSet = new Set(template.stripTemplates ?? []);
  const nextAppliedTemplates = Array.from(
    new Set([...(base.appliedTemplateIds ?? []).filter((tid) => !stripTemplateSet.has(tid)), template.templateId])
  );
  const sizeCategory = template.sizeCategoryChange ?? base.sizeCategory;

  const isMindlessTemplate = template.grantedTags.includes('mindless');
  const nextScores: Record<
    string,
    { base: number | null; inherentBonus: number; damage: number; drain: number; tempPenalty: number }
  > = {};
  const stats: ReadonlyArray<AbilityId> = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

  const abilityMods = template.abilityScoreModifiers ?? {};
  for (const s of stats) {
    const current = base.abilityScores[s];
    const delta = abilityMods[s] ?? 0;

    if (creatureType === 'undead' && s === 'con') {
      nextScores[s] = { base: null, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 };
      continue;
    }

    if (isMindlessTemplate && s === 'int') {
      nextScores[s] = { base: null, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 };
      continue;
    }

    if (isMindlessTemplate && s === 'wis') {
      nextScores[s] = { ...current, base: MINDLESS_UNDEAD_WIS };
      continue;
    }

    if (isMindlessTemplate && s === 'cha') {
      nextScores[s] = { ...current, base: MINDLESS_UNDEAD_CHA };
      continue;
    }

    if (current.base === null) {
      nextScores[s] = { ...current };
    } else {
      let finalBase = current.base + delta;
      if (s === 'int' && template.minimumIntelligence !== undefined) {
        finalBase = Math.max(template.minimumIntelligence, finalBase);
      } else {
        finalBase = Math.max(1, finalBase);
      }
      nextScores[s] = { ...current, base: finalBase };
    }
  }

  const allClassIds: ReadonlyArray<string> = [
    'barbarian',
    'bard',
    'cleric',
    'druid',
    'fighter',
    'monk',
    'paladin',
    'ranger',
    'rogue',
    'sorcerer',
    'wizard',
    'warrior',
    'expert',
    'adept',
    'aristocrat',
    'commoner',
    'arcane_archer',
    'assassin',
    'blackguard',
    'dragon_disciple',
    'duelist',
    'dwarven_defender',
    'eldritch_knight',
    'loremaster',
    'mystic_theurge',
    'shadowdancer'
  ];
  const isClassTrack = (t: HitDieTrack): boolean =>
    t.trackCategory === 'pc' ||
    t.trackCategory === 'npc' ||
    t.trackCategory === 'prestige' ||
    allClassIds.includes(t.trackId);

  const racialTracks = base.tracks.filter((t) => !isClassTrack(t));
  const baseRacialLevels =
    racialTracks.length > 0
      ? Math.max(
          1,
          racialTracks.reduce((sum, t) => sum + t.levels, 0)
        )
      : 1;
  let nextTracks: ReadonlyArray<HitDieTrack> = base.tracks;
  const shouldStripClassLevels = template.stripClassLevels === true;

  if (shouldStripClassLevels) {
    const hdMult = template.hdMultiplier ?? 1;
    const bonusHd = template.bonusHitDice ?? 0;
    const undeadHd = Math.max(1, Math.floor(baseRacialLevels * hdMult) + bonusHd);
    nextTracks = [
      {
        trackId: 'undead',
        levels: undeadHd,
        hitDieSides: template.hitDieOverride ?? UNDEAD_HIT_DIE_SIDES,
        babCurve: 'half',
        fortCurve: 'poor',
        refCurve: 'poor',
        willCurve: 'good',
        skillPointsPerLevel: 0,
        trackCategory: 'racial_hd'
      }
    ];
  } else if (creatureType === 'undead') {
    nextTracks = base.tracks.map((track) => ({
      ...track,
      hitDieSides: template.hitDieOverride ?? UNDEAD_HIT_DIE_SIDES
    }));
  }

  const effectiveTotalHd =
    options?.effectiveTotalHdOverride !== undefined
      ? Math.max(1, options.effectiveTotalHdOverride)
      : nextTracks.reduce((sum, t) => sum + t.levels, 0);

  let naturalArmorBonus = base.naturalArmorBonus;
  if (template.stripNaturalArmor) {
    naturalArmorBonus = 0;
  }
  if (template.sizeTieredNaturalArmor && template.sizeTieredNaturalArmor[sizeCategory] !== undefined) {
    naturalArmorBonus = Math.max(naturalArmorBonus, template.sizeTieredNaturalArmor[sizeCategory]!);
  } else {
    naturalArmorBonus = Math.max(0, naturalArmorBonus + (template.naturalArmorBonusDelta ?? 0));
  }

  let damageReduction = base.damageReduction;
  if (damageReduction && template.flipDrBypass) {
    damageReduction = {
      ...damageReduction,
      bypassTags: damageReduction.bypassTags.map((tag) =>
        tag === template.flipDrBypass!.from ? template.flipDrBypass!.to : tag
      )
    };
  }
  if (template.damageReduction) {
    if (!damageReduction || template.damageReduction.amount >= damageReduction.amount) {
      damageReduction = template.damageReduction;
    }
  }

  const energyResistance: Record<string, number> = { ...base.energyResistance };
  const baseTemplateResistances = template.energyResistances ?? {};
  for (const [key, val] of Object.entries(baseTemplateResistances)) {
    energyResistance[key] = Math.max(energyResistance[key] ?? 0, val);
  }

  let tierCrAdjustment = 0;
  const matrixEntry = resolveTemplateHdMatrixEntry(template, effectiveTotalHd);
  if (matrixEntry) {
    if (matrixEntry.damageReduction) {
      if (!damageReduction || matrixEntry.damageReduction.amount >= damageReduction.amount) {
        damageReduction = matrixEntry.damageReduction;
      }
    }
    const matrixResistances = matrixEntry.energyResistances ?? {};
    for (const [key, val] of Object.entries(matrixResistances)) {
      energyResistance[key] = Math.max(energyResistance[key] ?? 0, typeof val === 'number' ? val : 0);
    }
    if (matrixEntry.crAdjustment !== undefined) {
      tierCrAdjustment = matrixEntry.crAdjustment;
    }
  }

  const immunities = Array.from(new Set([...(base.immunities ?? []), ...(template.immunities ?? [])]));

  const plaMap = new Map<string, DnD35ActorPsiLikeAbilityEntry>();
  for (const prevPla of base.psiLikeAbilities ?? []) {
    plaMap.set(prevPla.powerId, prevPla);
  }
  const { spellResistance, powerResistance } = computeTemplateSrPrAndPlaAtHd(
    template,
    effectiveTotalHd,
    base.spellResistance,
    base.powerResistance,
    plaMap
  );
  const psiLikeAbilities = plaMap.size > 0 ? Array.from(plaMap.values()) : base.psiLikeAbilities;

  const stripFeatCategorySet = new Set(template.stripFeatCategories ?? []);
  const filteredBaseFeats = (base.feats ?? []).filter((fid) => {
    if (stripFeatCategorySet.size === 0 || !options?.sysContent?.feats) return true;
    const cat = options.sysContent.feats[fid]?.featCategory;
    return !cat || !stripFeatCategorySet.has(cat);
  });
  const feats = Array.from(new Set([...filteredBaseFeats, ...(template.grantedFeats ?? [])]));
  const languages = template.grantsAllLanguages
    ? Array.from(new Set([...(base.languages ?? []), ...UNIVERSAL_SPEECH_LANGUAGES]))
    : base.languages;
  const naturalWeapons = template.grantedNaturalWeapons
    ? [...(base.naturalWeapons ?? []), ...template.grantedNaturalWeapons]
    : base.naturalWeapons;
  const levelAdjustment = (base.levelAdjustment ?? 0) + (template.levelAdjustmentDelta ?? 0);

  const isSingleActionsOnly =
    grantedTags.includes('single_actions_only') || grantedTags.includes(DND35E_TRAIT_TAG.SingleActionsOnly);
  const singleActionsOnly = isSingleActionsOnly ? true : (base.singleActionsOnly ?? false);

  const rawStripPolicy = template.stripSpecialAttacksPolicy ?? 'none';
  const effectiveStripPolicy =
    rawStripPolicy === 'campaign_option'
      ? (options?.rulesetOptions?.sanctifiedStripAbilitiesPolicy ??
        DEFAULT_DND35E_RULESET_OPTIONS.sanctifiedStripAbilitiesPolicy)
      : rawStripPolicy;

  const isPreExistingRacialOrTemplateSuSp = (m: StatModifier): boolean => {
    const sp = m.sourcePath ?? '';
    const isFromRaceOrTpl = sp.startsWith('race:') || sp.startsWith('template:');
    return isFromRaceOrTpl && (m.origin === 'su' || m.origin === 'sp');
  };

  const filteredBaseModifiers = (base.statModifiers ?? []).filter((m) => {
    if (effectiveStripPolicy === 'none' || !isPreExistingRacialOrTemplateSuSp(m)) return true;
    if (effectiveStripPolicy === 'all_su_and_sla') return false;
    if (effectiveStripPolicy === 'preserve_breath_weapon') {
      return (m.sourcePath ?? '').includes('breath') || m.sourceId.includes('breath');
    }
    if (effectiveStripPolicy === 'evil_only') {
      const hasEvilMarker =
        (m.sourcePath ?? '').includes('evil') ||
        m.sourceId.includes('evil') ||
        (m.effectTags?.includes('evil') ?? false);
      return !hasEvilMarker;
    }
    return true;
  });

  const nextSuppressedBundleIds = Array.from(
    new Set([
      ...(base.suppressedBundleIds ?? []),
      ...(effectiveStripPolicy === 'all_su_and_sla' ? [DND35E_BREATH_KEY.RacialBreathSuppressedToken] : [])
    ])
  );

  const resolvedAbilityScores = nextScores as unknown as AbilityScoresRecord;
  const chaMod = computeAbilityModifier(computeEffectiveAbilityScore(resolvedAbilityScores.cha));
  const templateRootPath = `template:${template.templateId}`;
  const providerMods = buildCreatureTypeAndSubtypeModifiers(creatureType, mergedSubtypes, chaMod, templateRootPath);
  const nextStatModifiers: StatModifier[] = [...filteredBaseModifiers, ...providerMods];

  if (template.deflectionBonusFromChaMinOne && !mergedSubtypes.includes('incorporeal')) {
    nextStatModifiers.push({
      targetStat: 'ac',
      value: Math.max(1, chaMod),
      bonusType: 'deflection',
      sourceId: `template:${template.templateId}:deflection_ac`,
      sourcePath: `${templateRootPath}/trait:deflection_ac`,
      origin: 'su'
    });
  }

  if ((template.powerPointsBonus ?? 0) > 0) {
    nextStatModifiers.push({
      targetStat: `${DND35E_PSIONICS_KEY.PowerPointsPoolId}_per_day`,
      value: template.powerPointsBonus,
      bonusType: 'untyped',
      sourceId: `template:${template.templateId}:power_points`,
      sourcePath: `${templateRootPath}/trait:power_points`,
      origin: 'su'
    });
  }

  const totalCrDelta = (template.crAdjustment ?? 0) + tierCrAdjustment;
  const adjustedCr = base.cr !== undefined ? Math.max(MIN_TEMPLATE_ADJUSTED_CR, base.cr + totalCrDelta) : undefined;

  const proficiencyTags: string[] = [...(base.grantedProficiencyTags ?? [])];
  for (const wp of template.grantsWeaponProficiencies ?? []) {
    const tag = `proficiency:${wp}`;
    if (!proficiencyTags.includes(tag)) proficiencyTags.push(tag);
  }
  for (const ap of template.grantsArmorProficiencies ?? []) {
    const tag =
      ap === 'shields' || ap === 'shield'
        ? 'proficiency:shields'
        : ap === 'tower_shields' || ap === 'tower_shield'
          ? 'proficiency:tower_shield'
          : `proficiency:armor_${ap}`;
    if (!proficiencyTags.includes(tag)) proficiencyTags.push(tag);
  }

  return {
    ...base,
    ...(nextAlignment !== undefined ? { alignment: nextAlignment } : {}),
    creatureType,
    subtypes: mergedSubtypes,
    ...(languages !== undefined ? { languages } : {}),
    ...(proficiencyTags.length > 0 ? { grantedProficiencyTags: proficiencyTags } : {}),
    sizeCategory,
    appliedTemplateIds: nextAppliedTemplates,
    ...(nextSuppressedBundleIds.length > 0 ? { suppressedBundleIds: nextSuppressedBundleIds } : {}),
    abilityScores: resolvedAbilityScores,
    tracks: nextTracks,
    naturalArmorBonus,
    damageReduction,
    energyResistance,
    immunities,
    spellResistance,
    ...(powerResistance !== undefined ? { powerResistance } : {}),
    ...(psiLikeAbilities !== undefined ? { psiLikeAbilities } : {}),
    feats,
    naturalWeapons,
    levelAdjustment,
    singleActionsOnly,
    ...(adjustedCr !== undefined ? { cr: adjustedCr } : {}),
    statModifiers: nextStatModifiers
  };
}

/** Alias for applying an inherited template (`PRIM-1.5`). */
export const applyInheritedTemplate = applyCreatureTemplate;

/** Alias for applying an acquired template (`PRIM-1.6`). */
export const applyAcquiredTemplate = applyCreatureTemplate;
