import { getEffectiveAllocatedPoints } from '../../../systems/point_allocation.system.ts';
import type { PointAllocationComponent } from '../../../types/components.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { computeActorInitiatorLevel } from '../combat/initiator.ts';
import { resolveEffectiveDomainLevel } from '../progression.ts';
import type { DnD35EntityData, HitDieTrack, StatModifier, StatModifierValueFormula } from '../types/dnd35e.types.ts';
import type {
  DnD35ClassLevelStackingOverride,
  DnD35DomainDefinition,
  DnD35RuleOverrideEntry,
  DnD35SpellDefinition,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Runtime live-state metrics supplied when evaluating dynamic `valueFormula` modifiers. */
export interface DynamicFormulaRuntimeContext {
  readonly delayedDamageBufferedAmount?: number | undefined;
  readonly pointAllocations?: PointAllocationComponent | undefined;
  readonly currentTurn?: number | undefined;
  readonly ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry> | undefined;
  readonly readiedManeuverIds?: ReadonlyArray<string> | undefined;
}

/**
 * Evaluates an `ability_modifier` dynamic value formula with optional min-zero clamp,
 * multiplier, and class-level cap (`capByClassLevelId`, e.g. Duelist *Canny Defense*).
 *
 * @param formula Ability modifier formula descriptor.
 * @param abilityModifier Pre-computed ability modifier (e.g. from effective score).
 * @param tracks Actor progression tracks for `capByClassLevelId`.
 * @returns Evaluated numeric modifier shift.
 */
export function evaluateAbilityModifierFormula(
  formula: Extract<StatModifierValueFormula, { readonly kind: 'ability_modifier' }>,
  abilityModifier: number,
  tracks: ReadonlyArray<HitDieTrack>
): number {
  const clamped = formula.minZero ? Math.max(0, abilityModifier) : abilityModifier;
  const scaled = Math.trunc(clamped * (formula.multiplier ?? 1));
  if (!formula.capByClassLevelId) return scaled;
  const classCap = tracks.find((t) => t.trackId === formula.capByClassLevelId)?.levels ?? 0;
  return Math.min(scaled, classCap);
}

function spellMatchesValueFormula(
  spell: DnD35SpellDefinition,
  formula: Extract<StatModifierValueFormula, { readonly kind: 'highest_available_spell_level' }>,
  domainsRegistry: Readonly<Record<string, DnD35DomainDefinition>> | undefined
): boolean {
  if (formula.requiredDomainId) {
    const domId = formula.requiredDomainId;
    const domDef = domainsRegistry?.[domId];
    const inSpellDomainMap = spell.levelByDomain[domId] !== undefined;
    const inDomainSpells = domDef !== undefined && Object.values(domDef.domainSpells ?? {}).includes(spell.id);
    if (!inSpellDomainMap && !inDomainSpells) {
      return false;
    }
  }

  if (formula.requiredDescriptors && formula.requiredDescriptors.length > 0) {
    const hasAllDesc = formula.requiredDescriptors.every((d) => spell.descriptors.includes(d));
    if (!hasAllDesc) return false;
  }

  if (formula.requiredSchools && formula.requiredSchools.length > 0) {
    if (!formula.requiredSchools.includes(spell.school)) return false;
  }

  return true;
}

function resolveHighestDomainSpellLevelUpTo(
  maxSlotLevel: number,
  domainId: string,
  formula: Extract<StatModifierValueFormula, { readonly kind: 'highest_available_spell_level' }>,
  sysContent: DnD35SystemContent
): number {
  let highest = 0;
  const domDef = sysContent.domains?.[domainId];
  const needsSpellDetails =
    (formula.requiredDescriptors !== undefined && formula.requiredDescriptors.length > 0) ||
    (formula.requiredSchools !== undefined && formula.requiredSchools.length > 0);
  for (const [lvlStr, spId] of Object.entries(domDef?.domainSpells ?? {})) {
    const lvl = Number(lvlStr);
    if (Number.isNaN(lvl) || lvl > maxSlotLevel || lvl <= highest) continue;
    const sp = sysContent.spells?.[spId];
    if (sp) {
      if (spellMatchesValueFormula(sp, formula, sysContent.domains)) {
        highest = lvl;
      }
    } else if (!needsSpellDetails && (!formula.requiredDomainId || formula.requiredDomainId === domainId)) {
      // Domain table explicitly declares a spell at this level even if its full spell JSON is not loaded.
      highest = lvl;
    }
  }
  for (const sp of Object.values(sysContent.spells ?? {})) {
    const domLvl = sp.levelByDomain[domainId];
    if (domLvl !== undefined && domLvl <= maxSlotLevel && domLvl > highest) {
      if (spellMatchesValueFormula(sp, formula, sysContent.domains)) {
        highest = domLvl;
      }
    }
  }
  return highest;
}

function resolveHighestSpontaneousConversionSpellLevelUpTo(
  maxSlotLevel: number,
  conversionMode: 'cure_or_inflict' | 'summon_nature_ally',
  formula: Extract<StatModifierValueFormula, { readonly kind: 'highest_available_spell_level' }>,
  sysContent: DnD35SystemContent
): number {
  if (formula.requiredDomainId) return 0;
  let highest = 0;
  for (const sp of Object.values(sysContent.spells ?? {})) {
    const matchesFamily =
      conversionMode === 'cure_or_inflict'
        ? sp.subschool === 'healing' || sp.descriptors.includes('healing')
        : sp.subschool === 'summoning';
    if (!matchesFamily) continue;
    if (!spellMatchesValueFormula(sp, formula, sysContent.domains)) continue;
    if (sp.level <= maxSlotLevel && sp.level > highest) {
      highest = sp.level;
    }
  }
  return highest;
}

function evaluateHighestAvailableSpellLevel(
  formula: Extract<StatModifierValueFormula, { readonly kind: 'highest_available_spell_level' }>,
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent
): number {
  const minLevel = formula.minSpellLevel ?? 1;
  let highest = 0;

  const classRegistry = sysContent.classes ?? {};
  const activeFeatures = dndData.activeClassFeatures ?? [];
  const activeConversionModes = new Set<'cure_or_inflict' | 'domain' | 'summon_nature_ally'>();
  for (const track of dndData.tracks) {
    const cls = classRegistry[track.trackId];
    if (!cls) continue;
    for (const fid of activeFeatures) {
      const mode = cls.featureDetails?.[fid]?.spontaneousConversionMode;
      if (mode) activeConversionModes.add(mode);
    }
  }
  const hasDomainSpontaneousFeature =
    dndData.spontaneousDomainId !== undefined &&
    (activeConversionModes.has('domain') || dndData.spontaneousDomainId.length > 0);

  const checkSpontaneousConversionAtSlotLevel = (slotLevel: number): void => {
    if (slotLevel < minLevel) return;
    if (
      hasDomainSpontaneousFeature &&
      dndData.spontaneousDomainId !== undefined &&
      (!formula.requiredDomainId || formula.requiredDomainId === dndData.spontaneousDomainId)
    ) {
      const domLvl = resolveHighestDomainSpellLevelUpTo(slotLevel, dndData.spontaneousDomainId, formula, sysContent);
      if (domLvl >= minLevel) {
        highest = Math.max(highest, domLvl);
      }
    }
    if (activeConversionModes.has('cure_or_inflict')) {
      const convLvl = resolveHighestSpontaneousConversionSpellLevelUpTo(
        slotLevel,
        'cure_or_inflict',
        formula,
        sysContent
      );
      if (convLvl >= minLevel) highest = Math.max(highest, convLvl);
    }
    if (activeConversionModes.has('summon_nature_ally')) {
      const convLvl = resolveHighestSpontaneousConversionSpellLevelUpTo(
        slotLevel,
        'summon_nature_ally',
        formula,
        sysContent
      );
      if (convLvl >= minLevel) highest = Math.max(highest, convLvl);
    }
  };

  for (const book of Object.values(dndData.spellbooksByClass ?? {})) {
    if (book.castingMode === 'prepared') {
      const preparedSlots = book.preparedSlots ?? [];
      for (const slot of preparedSlots) {
        if (slot.expended || slot.spellLevel < minLevel) continue;
        if (slot.preparedSpellId) {
          const sp = sysContent.spells?.[slot.preparedSpellId];
          if (sp && spellMatchesValueFormula(sp, formula, sysContent.domains)) {
            highest = Math.max(highest, slot.spellLevel);
          }
        }
        if (slot.slotKind === 'general') {
          checkSpontaneousConversionAtSlotLevel(slot.spellLevel);
        }
      }

      if (preparedSlots.length === 0) {
        for (const spId of book.preparedSpellIds ?? []) {
          const sp = sysContent.spells?.[spId];
          if (!sp || !spellMatchesValueFormula(sp, formula, sysContent.domains)) continue;
          const spLvl =
            (formula.requiredDomainId ? sp.levelByDomain[formula.requiredDomainId] : undefined) ??
            sp.levelByClass[book.classId] ??
            sp.level;
          if (spLvl >= minLevel) {
            highest = Math.max(highest, spLvl);
          }
        }
        for (const [lvlStr, count] of Object.entries(book.spellsPerDay ?? {})) {
          const lvl = Number(lvlStr);
          if (!Number.isNaN(lvl) && count > 0) {
            checkSpontaneousConversionAtSlotLevel(lvl);
          }
        }
      }
    } else if (book.castingMode === 'spontaneous') {
      // Find the highest unexpended spontaneous slot level (PHB p. 179: higher slots may cast lower-level known spells).
      let maxRemainingSpontaneousSlotLevel = 0;
      for (const [lvlStr, maxCount] of Object.entries(book.spellsPerDay ?? {})) {
        const lvl = Number(lvlStr);
        if (Number.isNaN(lvl)) continue;
        const remaining = maxCount - (book.spontaneousSlotsUsedByLevel?.[lvlStr] ?? 0);
        if (remaining > 0 && lvl > maxRemainingSpontaneousSlotLevel) {
          maxRemainingSpontaneousSlotLevel = lvl;
        }
      }
      if (maxRemainingSpontaneousSlotLevel < minLevel) continue;
      for (const spId of book.knownSpellIds ?? []) {
        const sp = sysContent.spells?.[spId];
        if (!sp || !spellMatchesValueFormula(sp, formula, sysContent.domains)) continue;
        const spLvl =
          (formula.requiredDomainId ? sp.levelByDomain[formula.requiredDomainId] : undefined) ??
          sp.levelByClass[book.classId] ??
          sp.level;
        if (spLvl >= minLevel && spLvl <= maxRemainingSpontaneousSlotLevel) {
          highest = Math.max(highest, spLvl);
        }
      }
    }
  }

  if (highest < minLevel) {
    return 0;
  }
  return highest * (formula.multiplier ?? 1);
}

/**
 * Resolves dynamic live-state `valueFormula` entries on active `StatModifier`s
 * (such as Reserve Feats inspecting remaining unexpended spell slots) before DAG evaluation.
 *
 * @param modifiers Candidate `StatModifier` entries for an actor.
 * @param dndData Actor's hydrated D&D 3.5e entity data.
 * @param sysContent Loaded D&D 3.5e system content (or `null`/`undefined`).
 * @returns Normalized `StatModifier` array with resolved numeric `value`s.
 */
/**
 * Computes effective class level for dynamic modifier formulas (`level_matrix` and `class_level`),
 * factoring in unsuppressed feat `classLevelStackingOverrides` (e.g. *Song of the White Raven*
 * stacking Crusader/Warblade levels onto Bard for Inspire Courage).
 *
 * @param baseClassId Primary class track ID being evaluated.
 * @param mod StatModifier whose formula is being resolved (checked for scope tag matching).
 * @param dndData Actor's hydrated D&D 3.5e entity data.
 * @param sysContent Loaded D&D 3.5e system content (or `null`/`undefined`).
 * @returns Effective stacked class level.
 */
export function resolveEffectiveStackedClassLevel(
  baseClassId: string,
  mod: StatModifier,
  dndData: DnD35EntityData,
  sysContent?: DnD35SystemContent | null
): number {
  let lvl = dndData.tracks.find((t) => t.trackId === baseClassId)?.levels ?? 0;
  if (!sysContent) {
    return lvl;
  }

  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const activeOverrides: DnD35ClassLevelStackingOverride[] = [];
  if (sysContent.feats && dndData.feats?.length) {
    for (const rawFeatId of dndData.feats) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      if (suppressedIds.includes(rawFeatId) || suppressedIds.includes(baseFeatId)) continue;
      const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
      if (!featDef) continue;
      if (featDef.invariantProfile && suppressedIds.includes(featDef.invariantProfile.trackId)) continue;
      activeOverrides.push(
        ...(featDef.classLevelStackingOverrides ?? []),
        ...(featDef.effectBundle?.classLevelStackingOverrides ?? [])
      );
    }
  }
  if (sysContent.classes) {
    const selectedAcfs = new Set(dndData.selectedAcfs ?? []);
    for (const track of dndData.tracks) {
      if (track.levels <= 0) continue;
      const classDef = sysContent.classes[track.trackId];
      if (!classDef) continue;
      const replacedFeatures = new Set<string>();
      for (const acf of classDef.acfSwaps ?? []) {
        if (selectedAcfs.has(acf.acfId)) {
          replacedFeatures.add(acf.replacesFeature);
          for (const rep of acf.alsoReplacesFeatures) replacedFeatures.add(rep);
        }
      }
      for (const lvlRow of classDef.progression) {
        if (lvlRow.level > track.levels) continue;
        for (const fId of lvlRow.features) {
          if (suppressedIds.includes(fId) || replacedFeatures.has(fId)) continue;
          const detail = classDef.featureDetails[fId];
          if (!detail?.classLevelStackingOverrides?.length) continue;
          if (detail.invariantProfile && suppressedIds.includes(detail.invariantProfile.trackId)) continue;
          activeOverrides.push(...detail.classLevelStackingOverrides);
        }
      }
    }
  }
  if (activeOverrides.length === 0) {
    return lvl;
  }

  const addedTrackIds = new Set<string>([baseClassId]);
  const corpus: ReadonlyArray<string> = [
    mod.targetStat,
    mod.sourceId,
    ...(mod.sourcePath !== undefined ? [mod.sourcePath] : []),
    ...(mod.effectTags ?? [])
  ];

  for (const ov of activeOverrides) {
    if (ov.targetClassId !== baseClassId) continue;
    const scopeMatches =
      ov.targetScopeTagsAny.length === 0 ||
      ov.targetScopeTagsAny.some((tag) => corpus.some((entry) => entry === tag || entry.includes(tag)));
    if (!scopeMatches) continue;

    let addedSum = 0;
    const candidateTracks: Array<{ readonly trackId: string; readonly levels: number }> = [];
    for (const addId of ov.addClassIds) {
      if (addedTrackIds.has(addId)) continue;
      const trackLvl = dndData.tracks.find((t) => t.trackId === addId)?.levels ?? 0;
      if (trackLvl > 0) {
        addedSum += trackLvl;
        candidateTracks.push({ trackId: addId, levels: trackLvl });
      }
    }
    if (addedSum < ov.minSourceClassLevel) continue;
    for (const entry of candidateTracks) {
      addedTrackIds.add(entry.trackId);
      lvl += entry.levels;
    }
  }

  return lvl;
}

function evaluateLevelMatrix(
  formula: Extract<StatModifierValueFormula, { readonly kind: 'level_matrix' }>,
  mod: StatModifier,
  dndData: DnD35EntityData,
  sysContent?: DnD35SystemContent | null,
  runtimeContext?: DynamicFormulaRuntimeContext
): number {
  let lvl = 0;
  if (formula.source === 'character_level') {
    lvl = Math.max(
      1,
      dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
    );
  } else if (formula.source === 'class_level' && formula.sourceId) {
    lvl = resolveEffectiveStackedClassLevel(formula.sourceId, mod, dndData, sysContent);
  } else if (formula.source === 'scaling_pool' && formula.sourceId) {
    lvl = dndData.scalingPools?.[formula.sourceId] ?? 0;
  } else if (formula.source === 'domain_level') {
    lvl = resolveEffectiveDomainLevel(dndData, sysContent, {
      ...(formula.sourceId !== undefined ? { domainId: formula.sourceId } : {}),
      ...(runtimeContext?.ruleOverrides !== undefined ? { ruleOverrides: runtimeContext.ruleOverrides } : {})
    });
  } else if (formula.source === 'skill_ranks' && formula.sourceId) {
    lvl = Math.max(0, Math.floor(dndData.skillRanks?.[formula.sourceId] ?? 0));
  }
  const direct = formula.valuesByLevel[String(lvl)];
  if (direct !== undefined) return direct;
  let bestKey = -1;
  let bestVal = formula.defaultValue ?? 0;
  for (const [k, v] of Object.entries(formula.valuesByLevel)) {
    const num = Number(k);
    if (!Number.isNaN(num) && num <= lvl && num > bestKey) {
      bestKey = num;
      bestVal = v;
    }
  }
  return bestVal;
}

export function resolveDynamicModifierValues(
  modifiers: ReadonlyArray<StatModifier>,
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined,
  runtimeContext?: DynamicFormulaRuntimeContext
): ReadonlyArray<StatModifier> {
  if (!modifiers.some((m) => m.valueFormula !== undefined)) {
    return modifiers;
  }

  return modifiers.map((mod) => {
    if (!mod.valueFormula) return mod;
    switch (mod.valueFormula.kind) {
      case 'highest_available_spell_level': {
        if (!sysContent) return mod;
        const computed = evaluateHighestAvailableSpellLevel(mod.valueFormula, dndData, sysContent);
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'level_matrix': {
        const computed = evaluateLevelMatrix(mod.valueFormula, mod, dndData, sysContent, runtimeContext);
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'domain_level': {
        const domainLvl = resolveEffectiveDomainLevel(dndData, sysContent, {
          ...(mod.valueFormula.domainId !== undefined ? { domainId: mod.valueFormula.domainId } : {}),
          ...(runtimeContext?.ruleOverrides !== undefined ? { ruleOverrides: runtimeContext.ruleOverrides } : {})
        });
        let computed = Math.trunc(domainLvl * (mod.valueFormula.multiplier ?? 1) + (mod.valueFormula.flatOffset ?? 0));
        if (mod.valueFormula.min !== undefined) {
          computed = Math.max(mod.valueFormula.min, computed);
        }
        if (mod.valueFormula.maxCap !== undefined) {
          computed = Math.min(mod.valueFormula.maxCap, computed);
        }
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'delayed_damage_buffer_tier': {
        const buffered = Math.max(0, runtimeContext?.delayedDamageBufferedAmount ?? 0);
        const computed =
          buffered <= 0
            ? 0
            : Math.min(
                mod.valueFormula.maxBonus,
                mod.valueFormula.minNonZero + Math.floor(buffered / mod.valueFormula.step)
              );
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'ability_modifier': {
        const rawScore = dndData.abilityScores?.[mod.valueFormula.ability];
        const effScore = rawScore ? computeEffectiveAbilityScore(rawScore) : null;
        const abMod = computeAbilityModifier(effScore);
        const computed = evaluateAbilityModifierFormula(mod.valueFormula, abMod, dndData.tracks);
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'total_hd': {
        const totalHd = Math.max(
          1,
          dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
        );
        const computed = Math.trunc(totalHd * (mod.valueFormula.multiplier ?? 1) + (mod.valueFormula.flatOffset ?? 0));
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'allocated_points': {
        const pts = getEffectiveAllocatedPoints(
          runtimeContext?.pointAllocations?.pools[mod.valueFormula.poolId],
          mod.valueFormula.receptacleId,
          runtimeContext?.currentTurn
        );
        const computed = pts * (mod.valueFormula.multiplier ?? 1) + (mod.valueFormula.flatOffset ?? 0);
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'feat_count': {
        const formula = mod.valueFormula;
        let matchedCount = 0;
        for (const rawFeatId of dndData.feats ?? []) {
          const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
          const featDef = sysContent?.feats?.[rawFeatId] ?? sysContent?.feats?.[baseFeatId];
          if (!featDef) continue;
          if (formula.featCategory !== undefined && featDef.featCategory !== formula.featCategory) continue;
          const tags = featDef.effectBundle?.grantedTags ?? [];
          if (formula.tagsAny !== undefined && formula.tagsAny.length > 0) {
            if (!formula.tagsAny.some((t) => tags.includes(t))) continue;
          }
          if (formula.tagsAll !== undefined && formula.tagsAll.length > 0) {
            if (!formula.tagsAll.every((t) => tags.includes(t))) continue;
          }
          matchedCount += 1;
        }
        let computed = matchedCount * (formula.multiplier ?? 1) + (formula.flatOffset ?? 0);
        if (formula.maxCap !== undefined) {
          computed = Math.min(formula.maxCap, computed);
        }
        if (formula.perLevelCap === true) {
          const totalHd = Math.max(
            1,
            dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
          );
          computed = Math.min(totalHd, computed);
        }
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'taint_score': {
        const formula = mod.valueFormula;
        const cScore = Math.max(0, dndData.taint?.corruption ?? 0);
        const dScore = Math.max(0, dndData.taint?.depravity ?? 0);
        const rawScore =
          formula.axis === 'corruption' ? cScore : formula.axis === 'depravity' ? dScore : Math.max(cScore, dScore);
        let computed = rawScore * (formula.multiplier ?? 1) + (formula.flatOffset ?? 0);
        if (formula.maxCap !== undefined) {
          computed = Math.min(formula.maxCap, computed);
        }
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'class_level': {
        const formula = mod.valueFormula;
        const effectiveClassId =
          formula.classId ??
          [...dndData.tracks].filter((t) => t.trackCategory !== 'racial_hd').sort((a, b) => b.levels - a.levels)[0]
            ?.trackId;
        const lvl = effectiveClassId
          ? resolveEffectiveStackedClassLevel(effectiveClassId, mod, dndData, sysContent)
          : 0;
        let computed = Math.trunc(lvl * (formula.multiplier ?? 1) + (formula.flatOffset ?? 0));
        if (formula.min !== undefined) {
          computed = Math.max(formula.min, computed);
        }
        if (formula.maxCap !== undefined) {
          computed = Math.min(formula.maxCap, computed);
        }
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'initiator_level': {
        const formula = mod.valueFormula;
        const il = computeActorInitiatorLevel(dndData, sysContent ?? undefined);
        let computed = Math.trunc(il * (formula.multiplier ?? 1) + (formula.flatOffset ?? 0));
        if (formula.min !== undefined) {
          computed = Math.max(formula.min, computed);
        }
        if (formula.maxCap !== undefined) {
          computed = Math.min(formula.maxCap, computed);
        }
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      case 'distinct_readied_maneuver_disciplines': {
        const formula = mod.valueFormula;
        const candidateIds = new Set<string>(
          runtimeContext?.readiedManeuverIds ?? [
            ...(dndData.readiedManeuvers ?? []),
            ...Object.values(dndData.readiedManeuversByClass ?? {}).flat()
          ]
        );
        const disciplines = new Set<string>();
        for (const mId of candidateIds) {
          const disc = sysContent?.maneuvers?.[mId]?.discipline;
          if (disc) {
            disciplines.add(disc);
          }
        }
        let computed = Math.trunc(disciplines.size * (formula.multiplier ?? 1) + (formula.flatOffset ?? 0));
        if (formula.min !== undefined) {
          computed = Math.max(formula.min, computed);
        }
        if (formula.maxCap !== undefined) {
          computed = Math.min(formula.maxCap, computed);
        }
        return computed === mod.value ? mod : { ...mod, value: computed };
      }
      default:
        return assertNever(mod.valueFormula);
    }
  });
}
