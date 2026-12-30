/**
 * @file View-model builder and advancement eligibility helpers for `<DnD35eLevelUpModal />`.
 */

import { computeAbilityModifier } from '../../../../rulesets/dnd35e/abilities.ts';
import {
  buildOwnedFeatAcquisitionLevelMap,
  buildPostLevelUpPrerequisiteContext,
  buildPrerequisiteContextForActor,
  calculateLevelSkillPointBudget,
  calculateSkillAllocationCost,
  computeLevelUpFeatSlots,
  type FeatSlotDescriptor,
  getActorEverClassSkillIds,
  getEffectiveClassSkillIds,
  type LevelUpChoice,
  resolveClassOrRacialHdDefinition
} from '../../../../rulesets/dnd35e/character_builder.ts';
import {
  computeClassInitiatorLevel,
  lookupInitiatorMatrixCount
} from '../../../../rulesets/dnd35e/combat/initiator.ts';
import type { PrerequisiteEvalContext } from '../../../../rulesets/dnd35e/prerequisites.ts';
import {
  aggregateProgressionChassis,
  buildHitDieTrackFromClass,
  type getEligiblePrestigeAdvancementSlots
} from '../../../../rulesets/dnd35e/progression.ts';
import {
  type AbilityId,
  ALL_ABILITY_IDS,
  type DnD35EntityData,
  type PrestigeAdvancementSlotKey
} from '../../../../rulesets/dnd35e/types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35SystemContent
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { computeLevelUpSpellTabs, type SpellTabDescriptor } from '../../dnd35e_level_up_tabs.ts';
import type { TabItem } from '../../primitives/Tabs.tsx';
import { buildLevelUpTabsMetaAndValidation, type LevelUpTabId } from './dnd35e_level_up_tabs_vm.ts';

export type { LevelUpTabId };

type PrestigeSlotDescriptor = ReturnType<typeof getEligiblePrestigeAdvancementSlots>[number];

/** Derived view-model for `<DnD35eLevelUpModal />`. */
export interface LevelUpModalViewModel {
  readonly prereqCtx: PrerequisiteEvalContext;
  readonly postPrereqCtx: PrerequisiteEvalContext;
  readonly activeCls: DnD35ClassDefinition;
  readonly nextClassLevel: number;
  readonly nextCharLevel: number;
  readonly totalLa: number;
  readonly nextEcl: number;
  readonly skillBudget: number;
  readonly literacyCost: number;
  readonly activeLevelClassSkillIds: ReadonlyArray<string>;
  readonly everClassSkillIds: ReadonlyArray<string>;
  readonly featSlots: ReadonlyArray<FeatSlotDescriptor>;
  readonly totalFeatSlots: number;
  readonly featSummaryLabel: string;
  readonly prestigeSlots: ReadonlyArray<PrestigeSlotDescriptor>;
  readonly effectivePrestigeTargets: Readonly<Partial<Record<PrestigeAdvancementSlotKey, string>>>;
  readonly spellTabs: ReadonlyArray<SpellTabDescriptor>;
  readonly activeSpellTab: SpellTabDescriptor | undefined;
  readonly effectiveDraft: LevelUpChoice;
  readonly maneuverSlots: number;
  readonly stanceSlots: number;
  readonly canSwapManeuver: boolean;
  readonly adeptClassOptions: ReadonlyArray<{
    readonly classId: string;
    readonly className: string;
    readonly initiatorLevel: number;
  }>;
  readonly meldLimitNext: number;
  readonly priorShaped: ReadonlyArray<string>;
  readonly tabsMeta: ReadonlyArray<{ readonly id: LevelUpTabId; readonly label: string }>;
  readonly resolvedTab: LevelUpTabId;
  readonly activeTabIndex: number;
  readonly currentTabCheck: { readonly valid: boolean; readonly reason?: string };
  readonly canNavigateToTab: (targetIdx: number) => boolean;
  readonly tabItems: TabItem[];
  readonly abilityModifiers: Readonly<Record<AbilityId, number>>;
  readonly miscSkillBonuses: Readonly<Record<string, number>>;
  readonly allTabsValid: boolean;
}

/**
 * Computes all derived progression budgets, tabs, validation states, and step props for `<DnD35eLevelUpModal />`.
 */
export function computeLevelUpModalViewModel(
  dndData: DnD35EntityData,
  draft: LevelUpChoice,
  activeTab: LevelUpTabId,
  sys: DnD35SystemContent
): LevelUpModalViewModel {
  const prereqCtx = buildPrerequisiteContextForActor(dndData, sys.classes, sys);
  const raceDef = dndData.raceId ? sys.races[dndData.raceId] : undefined;
  const currentChassis = aggregateProgressionChassis(dndData.tracks, 0, dndData.levelAdjustment ?? 0);
  const nextCharLevel = currentChassis.totalHD + 1;
  const totalLa = dndData.levelAdjustment ?? 0;
  const nextEcl = nextCharLevel + totalLa;

  const activeCls =
    resolveClassOrRacialHdDefinition(draft.classId, raceDef, sys).classDef ??
    sys.classes[draft.classId] ??
    Object.values(sys.classes)[0]!;
  const existingTrack = dndData.tracks.find((t) => t.trackId === activeCls.id);
  const nextClassLevel = (existingTrack ? existingTrack.levels : 0) + 1;
  const intScore = (dndData.abilityScores.int.base ?? 10) + (draft.abilityScoreIncrease === 'int' ? 1 : 0);
  const intMod = computeAbilityModifier(intScore);
  const skillBudget = calculateLevelSkillPointBudget(
    activeCls.skillPointsPerLevel,
    intMod,
    false,
    0,
    raceDef?.extraSkillPointsPerLevel ?? 0
  );
  const activeLevelClassSkillIds = Array.from(
    new Set([
      ...getEffectiveClassSkillIds(activeCls, dndData.domains ?? [], sys),
      ...(dndData.grantedClassSkills ?? [])
    ])
  );
  const everClassSkillIds = getActorEverClassSkillIds(dndData, activeCls.id, dndData.domains ?? [], sys);
  const literacyCost = draft.spendSkillPointsForLiteracy === true ? 2 : 0;
  const skillSpent = calculateSkillAllocationCost(draft.addedSkillRanks, activeLevelClassSkillIds) + literacyCost;
  const skillRemaining = Math.max(0, Math.round((skillBudget - skillSpent) * 100) / 100);

  const activeAcfs = [...(dndData.selectedAcfs ?? []), ...(draft.selectedAcfs ?? [])];
  const ownedFeatAcquisitionLevels = buildOwnedFeatAcquisitionLevelMap(dndData);
  const featSlots = computeLevelUpFeatSlots(activeCls, nextClassLevel, nextCharLevel, activeAcfs, 0, {
    featRegistry: sys.feats,
    ownedFeatAcquisitionLevels,
    currentSelectedFeats: draft.selectedFeats,
    suppressedIds: dndData.suppressedBundleIds
  });
  const totalFeatSlots = featSlots.length;

  const { prestigeSlots, effectivePrestigeTargets, spellTabs } = computeLevelUpSpellTabs(
    dndData,
    activeCls,
    nextClassLevel,
    intMod,
    draft,
    sys
  );
  const hasMissingPrestigeTarget = Object.entries(effectivePrestigeTargets).some(
    ([slotKey, targetId]) =>
      targetId !== undefined && draft.advancedPrestigeTargets?.[slotKey as PrestigeAdvancementSlotKey] !== targetId
  );
  const effectiveDraft: LevelUpChoice = hasMissingPrestigeTarget
    ? { ...draft, advancedPrestigeTargets: effectivePrestigeTargets }
    : draft;

  const initProf = activeCls.initiatorProfile;
  const prevClassLvl = existingTrack ? existingTrack.levels : 0;
  const maneuverSlots = initProf
    ? Math.max(
        0,
        lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, nextClassLevel) -
          (prevClassLvl > 0 ? lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, prevClassLvl) : 0)
      )
    : 0;
  const stanceSlots = initProf
    ? Math.max(
        0,
        lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, nextClassLevel) -
          (prevClassLvl > 0 ? lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, prevClassLvl) : 0)
      )
    : 0;
  const canSwapManeuver =
    initProf !== undefined &&
    initProf.swapManeuverAtLevels.includes(nextClassLevel) &&
    (dndData.knownManeuvers?.length ?? 0) > 0;
  const featManeuverGrantCount = effectiveDraft.selectedFeats.filter((rawFeat) => {
    const baseId = rawFeat.includes(':') ? rawFeat.split(':')[0]! : rawFeat;
    return sys.feats[baseId]?.grantsManeuverSelection !== undefined;
  }).length;
  const projectedTracksForIl = dndData.tracks.some((t) => t.trackId === activeCls.id)
    ? dndData.tracks.map((t) => (t.trackId === activeCls.id ? { ...t, levels: t.levels + 1 } : t))
    : [...dndData.tracks, buildHitDieTrackFromClass(activeCls, 1)];
  const adeptClassOptions = projectedTracksForIl
    .filter((t) => sys.classes[t.trackId]?.initiatorProfile !== undefined)
    .map((t) => ({
      classId: t.trackId,
      className: sys.classes[t.trackId]!.name,
      initiatorLevel: computeClassInitiatorLevel(projectedTracksForIl, t.trackId, sys)
    }));

  const showManeuversTab =
    (initProf !== undefined && (maneuverSlots > 0 || stanceSlots > 0 || canSwapManeuver)) || featManeuverGrantCount > 0;
  const meldProf = activeCls.meldshaperProfile;
  const govScoreMeld = meldProf
    ? (dndData.abilityScores[meldProf.governingAbility].base ?? 10) +
      (effectiveDraft.abilityScoreIncrease === meldProf.governingAbility ? 1 : 0)
    : 10;
  const meldLimitNext = meldProf
    ? Math.min(meldProf.soulmeldsByClassLevel[String(nextClassLevel)] ?? 0, Math.max(0, govScoreMeld - 10))
    : 0;
  const priorShaped = dndData.shapedSoulmelds ?? [];
  const showSoulmeldsTab = meldProf !== undefined && meldLimitNext > priorShaped.length;

  const tabsProjection = buildLevelUpTabsMetaAndValidation({
    dndData,
    effectiveDraft,
    activeCls,
    activeTab,
    nextCharLevel,
    skillRemaining,
    skillBudget,
    totalFeatSlots,
    showManeuversTab,
    maneuverSlots,
    stanceSlots,
    featManeuverGrantCount,
    showSoulmeldsTab,
    priorShapedCount: priorShaped.length,
    meldLimitNext,
    spellTabs,
    sys
  });

  const abilityModifiers = {} as Record<AbilityId, number>;
  for (const k of ALL_ABILITY_IDS) {
    abilityModifiers[k] = computeAbilityModifier(
      (dndData.abilityScores[k].base ?? 10) + (effectiveDraft.abilityScoreIncrease === k ? 1 : 0)
    );
  }
  const miscSkillBonuses: Record<string, number> = {};
  for (const mod of dndData.statModifiers ?? []) {
    if (mod.targetStat.startsWith('skill:')) {
      const skId = mod.targetStat.slice('skill:'.length);
      miscSkillBonuses[skId] = (miscSkillBonuses[skId] ?? 0) + mod.value;
    }
  }

  const postPrereqCtx = buildPostLevelUpPrerequisiteContext(
    dndData,
    effectiveDraft,
    activeCls,
    sys,
    effectiveDraft.selectedFeats,
    effectiveDraft.selectedManeuvers ?? [],
    effectiveDraft.selectedStances ?? []
  );
  const featSummaryLabel =
    totalFeatSlots > 0
      ? `Feats Selected: ${effectiveDraft.selectedFeats.length} / ${totalFeatSlots} (${featSlots.map((s) => s.label).join(' + ')})`
      : 'No new feat slots earned at this Hit Die (General feats gained at HD 3, 6, 9, 12, 15, 18)';

  return {
    prereqCtx,
    postPrereqCtx,
    activeCls,
    nextClassLevel,
    nextCharLevel,
    totalLa,
    nextEcl,
    skillBudget,
    literacyCost,
    activeLevelClassSkillIds,
    everClassSkillIds,
    featSlots,
    totalFeatSlots,
    featSummaryLabel,
    prestigeSlots,
    effectivePrestigeTargets,
    spellTabs,
    effectiveDraft,
    maneuverSlots,
    stanceSlots,
    canSwapManeuver,
    adeptClassOptions,
    meldLimitNext,
    priorShaped,
    abilityModifiers,
    miscSkillBonuses,
    ...tabsProjection
  };
}
