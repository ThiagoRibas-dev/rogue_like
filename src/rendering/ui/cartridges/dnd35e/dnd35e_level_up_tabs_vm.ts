/**
 * @file Tab metadata and validation builder helpers for `<DnD35eLevelUpModal />`.
 */

import { getComponent } from '../../../../core/ecs/ecs_core.ts';
import { type LevelUpChoice, validateLevelUpStep } from '../../../../rulesets/dnd35e/character_builder.ts';
import { aggregateProgressionChassis, computeXpThresholdForLevel } from '../../../../rulesets/dnd35e/progression.ts';
import { getDnD35EntityData } from '../../../../rulesets/dnd35e/srd_registry.ts';
import type { DnD35EntityData } from '../../../../rulesets/dnd35e/types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35SystemContent
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { ComponentType, type FighterComponent } from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import type { SpellTabDescriptor } from '../../dnd35e_level_up_tabs.ts';
import type { TabItem } from '../../primitives/Tabs.tsx';

export type LevelUpTabId = 'class' | 'skills' | 'feats' | 'maneuvers' | 'soulmelds' | `spells:${string}`;

/** Creates the initial draft state for the D&D 3.5e Level-Up modal. */
export function createDefaultLevelUpDraft(defaultClassId: string): LevelUpChoice {
  return {
    classId: defaultClassId,
    hpMethod: 'average',
    addedSkillRanks: {},
    selectedFeats: [],
    learnedSpells: [],
    advancedSpellcastingClassIds: [],
    learnedSpellsByClass: {}
  };
}

/**
 * Checks whether the player actor has enough XP to advance to the next character level.
 */
export function canPlayerLevelUpDnD35e(state: GameState, playerId: EntityId): boolean {
  if (state.campaign.manifest.rulesetId !== 'dnd35e') return false;
  const fighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return false;
  const dndData = getDnD35EntityData(state, playerId);
  const chassis = aggregateProgressionChassis(dndData.tracks, 0, dndData.levelAdjustment ?? 0);
  const nextThreshold = computeXpThresholdForLevel(chassis.ecl + 1);
  return fighter.xp >= nextThreshold;
}

export interface LevelUpTabsProjection {
  readonly tabsMeta: ReadonlyArray<{ readonly id: LevelUpTabId; readonly label: string }>;
  readonly resolvedTab: LevelUpTabId;
  readonly activeTabIndex: number;
  readonly currentTabCheck: { readonly valid: boolean; readonly reason?: string };
  readonly canNavigateToTab: (targetIdx: number) => boolean;
  readonly tabItems: TabItem[];
  readonly allTabsValid: boolean;
  readonly activeSpellTab: SpellTabDescriptor | undefined;
}

/** Builds ordered wizard tab descriptors, locks, and step validation summaries for Level-Up. */
export function buildLevelUpTabsMetaAndValidation(params: {
  readonly dndData: DnD35EntityData;
  readonly effectiveDraft: LevelUpChoice;
  readonly activeCls: DnD35ClassDefinition;
  readonly activeTab: LevelUpTabId;
  readonly nextCharLevel: number;
  readonly skillRemaining: number;
  readonly skillBudget: number;
  readonly totalFeatSlots: number;
  readonly showManeuversTab: boolean;
  readonly maneuverSlots: number;
  readonly stanceSlots: number;
  readonly featManeuverGrantCount: number;
  readonly showSoulmeldsTab: boolean;
  readonly priorShapedCount: number;
  readonly meldLimitNext: number;
  readonly spellTabs: ReadonlyArray<SpellTabDescriptor>;
  readonly sys: DnD35SystemContent;
}): LevelUpTabsProjection {
  const {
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
    priorShapedCount,
    meldLimitNext,
    spellTabs,
    sys
  } = params;

  const tabsMeta: Array<{ readonly id: LevelUpTabId; readonly label: string }> = [
    { id: 'class', label: `1. Class & HP (HD ${nextCharLevel})` },
    { id: 'skills', label: `2. Skills (${skillRemaining}/${skillBudget} pts)` }
  ];
  if (totalFeatSlots > 0) {
    tabsMeta.push({ id: 'feats', label: `3. Feats (${effectiveDraft.selectedFeats.length}/${totalFeatSlots})` });
  }
  if (showManeuversTab) {
    const pickedFeatManeuvers = effectiveDraft.selectedFeats.filter((rawFeat) => {
      const baseId = rawFeat.includes(':') ? rawFeat.split(':')[0]! : rawFeat;
      const targetId = rawFeat.includes(':') ? rawFeat.split(':')[1] : undefined;
      return sys.feats[baseId]?.grantsManeuverSelection !== undefined && Boolean(targetId);
    }).length;
    const pickedTotal =
      (effectiveDraft.selectedManeuvers?.length ?? 0) +
      (effectiveDraft.selectedStances?.length ?? 0) +
      pickedFeatManeuvers;
    const quotaTotal = maneuverSlots + stanceSlots + featManeuverGrantCount;
    tabsMeta.push({ id: 'maneuvers', label: `${tabsMeta.length + 1}. Maneuvers (${pickedTotal}/${quotaTotal})` });
  }
  if (showSoulmeldsTab) {
    tabsMeta.push({
      id: 'soulmelds',
      label: `${tabsMeta.length + 1}. Soulmelds (${priorShapedCount + (effectiveDraft.selectedSoulmelds?.length ?? 0)}/${meldLimitNext})`
    });
  }
  spellTabs.forEach((st) => {
    const pickedCount =
      effectiveDraft.learnedSpellsByClass?.[st.classId]?.length ??
      (st.classId === activeCls.id ? (effectiveDraft.learnedSpells ?? []).length : 0);
    tabsMeta.push({ id: st.tabId, label: `${tabsMeta.length + 1}. ${st.className} Spells (${pickedCount})` });
  });

  const resolvedTab: LevelUpTabId = tabsMeta.some((t) => t.id === activeTab) ? activeTab : 'class';
  const activeTabIndex = tabsMeta.findIndex((t) => t.id === resolvedTab);
  const currentTabCheck = validateLevelUpStep(dndData, effectiveDraft, resolvedTab, sys);

  const canNavigateToTab = (targetIdx: number): boolean => {
    if (targetIdx <= activeTabIndex) return true;
    for (let i = 0; i < targetIdx; i++) {
      const tb = tabsMeta[i];
      if (tb && !validateLevelUpStep(dndData, effectiveDraft, tb.id, sys).valid) return false;
    }
    return true;
  };

  const tabItems: TabItem[] = tabsMeta.map((t, idx) => {
    const valid = validateLevelUpStep(dndData, effectiveDraft, t.id, sys).valid;
    return { id: t.id, label: t.label, badge: valid ? '✓' : '!', disabled: !canNavigateToTab(idx) };
  });

  const allTabsValid = tabsMeta.every((tb) => validateLevelUpStep(dndData, effectiveDraft, tb.id, sys).valid);
  const activeSpellTab = resolvedTab.startsWith('spells:')
    ? spellTabs.find((st) => st.classId === resolvedTab.slice('spells:'.length))
    : undefined;

  return {
    tabsMeta,
    resolvedTab,
    activeTabIndex,
    currentTabCheck,
    canNavigateToTab,
    tabItems,
    allTabsValid,
    activeSpellTab
  };
}
