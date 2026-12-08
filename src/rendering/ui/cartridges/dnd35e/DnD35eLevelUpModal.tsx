/**
 * @file D&D 3.5e Interactive Level-Up Advancement Modal (Milestone 164).
 */

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { getPlayerEntityId } from '../../../../core/ecs/ecs_core.ts';
import { setGameState } from '../../../../core/game-loop.ts';
import { markAllDomainsDirty } from '../../../../core/presentation_queue.ts';
import {
  applyLevelUpToActor,
  buildPostLevelUpPrerequisiteContext,
  type LevelUpChoice
} from '../../../../rulesets/dnd35e/character_builder.ts';
import { getDnD35EntityData } from '../../../../rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import type { GameState } from '../../../../types/game-state.types.ts';
import { closeCartridgeModal } from '../../cartridge_ui_registry.ts';
import { Button } from '../../primitives/Button.tsx';
import { ModalShell } from '../../primitives/ModalShell.tsx';
import { Tabs } from '../../primitives/Tabs.tsx';
import { canPlayerLevelUpDnD35e, createDefaultLevelUpDraft, type LevelUpTabId } from './dnd35e_level_up_tabs_vm.ts';
import { computeLevelUpModalViewModel } from './dnd35e_level_up_viewmodel.ts';
import { DnD35eLevelUpClassStep } from './DnD35eLevelUpClassStep.tsx';
import { DnD35eSharedFeatsStep } from './DnD35eSharedFeatsStep.tsx';
import { DnD35eSharedManeuversStep } from './DnD35eSharedManeuversStep.tsx';
import { DnD35eSharedSkillsStep } from './DnD35eSharedSkillsStep.tsx';
import { DnD35eSharedSoulmeldsStep } from './DnD35eSharedSoulmeldsStep.tsx';
import { DnD35eSharedSpellsStep } from './DnD35eSharedSpellsStep.tsx';

export { canPlayerLevelUpDnD35e };

/** Props for `<DnD35eLevelUpModal />`. */
export interface DnD35eLevelUpModalProps {
  readonly state: GameState;
}

/**
 * Declarative Preact D&D 3.5e Level-Up Advancement Modal.
 */
export function DnD35eLevelUpModal({ state }: DnD35eLevelUpModalProps): JSX.Element | null {
  const sys = getDnD35SystemContent(state.campaign);
  const playerId = getPlayerEntityId(state);
  if (!sys || playerId === undefined) return null;

  const dndData = getDnD35EntityData(state, playerId);
  const initialClassId = dndData.tracks[0]?.trackId ?? 'fighter';

  const [activeTab, setActiveTab] = useState<LevelUpTabId>('class');
  const [draft, setDraft] = useState<LevelUpChoice>(() => createDefaultLevelUpDraft(initialClassId));

  const vm = computeLevelUpModalViewModel(dndData, draft, activeTab, sys);
  const { effectiveDraft, resolvedTab, activeTabIndex, tabsMeta, currentTabCheck } = vm;

  const handleClose = (): void => {
    setGameState(closeCartridgeModal(state));
    markAllDomainsDirty();
  };

  const footer = (
    <div className="ui-dnd-wizard-footer">
      <Button variant="secondary" onClick={handleClose}>
        Cancel
      </Button>
      <div className="ui-dnd-list-row__actions">
        {activeTabIndex > 0 ? (
          <Button
            variant="secondary"
            onClick={() => {
              const prev = tabsMeta[activeTabIndex - 1];
              if (prev) setActiveTab(prev.id);
            }}
          >
            ← Previous
          </Button>
        ) : null}
        {activeTabIndex < tabsMeta.length - 1 ? (
          <Button
            variant="primary"
            disabled={!currentTabCheck.valid}
            onClick={() => {
              const next = tabsMeta[activeTabIndex + 1];
              if (next && currentTabCheck.valid) setActiveTab(next.id);
            }}
          >
            Next →
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={!vm.allTabsValid}
            onClick={() => {
              if (!vm.allTabsValid) return;
              const result = applyLevelUpToActor(state, playerId, effectiveDraft);
              setGameState(closeCartridgeModal(result.state));
              markAllDomainsDirty();
            }}
          >
            ✔ Complete Level-Up
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <ModalShell
      title={
        vm.totalLa > 0
          ? `⭐ Level Up Advancement (HD ${vm.nextCharLevel} • ECL ${vm.nextEcl})`
          : `⭐ Level Up Advancement (Hit Die ${vm.nextCharLevel})`
      }
      subtitle={
        vm.totalLa > 0
          ? `ECL Breakdown: ${vm.nextCharLevel} HD + ${vm.totalLa} LA = ECL ${vm.nextEcl}${vm.totalFeatSlots > 0 ? ' • New Feat Slot Earned' : ''}`
          : vm.totalFeatSlots > 0
            ? 'Choose advancing class track, skill ranks, feats, and new spells'
            : 'Choose advancing class track, skill ranks, and new spells'
      }
      size="xl"
      scrollMode="panes"
      onClose={handleClose}
      footer={footer}
    >
      <div className="ui-dnd-sheet-body">
        <Tabs
          tabs={vm.tabItems}
          activeTabId={resolvedTab}
          ariaLabel="Level up stages"
          onSelectTab={(tabId) => {
            const targetIdx = tabsMeta.findIndex((t) => t.id === tabId);
            if (targetIdx >= 0 && vm.canNavigateToTab(targetIdx)) {
              setActiveTab(tabId as LevelUpTabId);
            }
          }}
        />

        {resolvedTab === 'class' ? (
          <DnD35eLevelUpClassStep
            dndData={dndData}
            prereqCtx={vm.prereqCtx}
            activeCls={vm.activeCls}
            nextClassLevel={vm.nextClassLevel}
            newTotalHd={vm.nextCharLevel}
            prestigeSlots={vm.prestigeSlots}
            effectivePrestigeTargets={vm.effectivePrestigeTargets}
            draft={effectiveDraft}
            sys={sys}
            onUpdateDraft={setDraft}
          />
        ) : resolvedTab === 'skills' ? (
          <DnD35eSharedSkillsStep
            sys={sys}
            totalHd={vm.nextCharLevel}
            budget={Math.max(0, vm.skillBudget - vm.literacyCost)}
            activeLevelClassSkillIds={vm.activeLevelClassSkillIds}
            everClassSkillIds={vm.everClassSkillIds}
            priorSkillRanks={dndData.skillRanks}
            addedSkillRanks={effectiveDraft.addedSkillRanks}
            abilityModifiers={vm.abilityModifiers}
            miscSkillBonuses={vm.miscSkillBonuses}
            onUpdateAddedRanks={(nextAdded) => setDraft({ ...effectiveDraft, addedSkillRanks: nextAdded })}
          />
        ) : resolvedTab === 'feats' ? (
          <DnD35eSharedFeatsStep
            sys={sys}
            slotSummaryLabel={vm.featSummaryLabel}
            totalSlots={vm.totalFeatSlots}
            slots={vm.featSlots}
            alreadyOwnedFeatIds={dndData.feats}
            selectedFeatIds={effectiveDraft.selectedFeats}
            prereqCtx={vm.postPrereqCtx}
            onUpdateSelectedFeats={(nextFeats) => setDraft({ ...effectiveDraft, selectedFeats: nextFeats })}
          />
        ) : resolvedTab === 'maneuvers' ? (
          <DnD35eSharedManeuversStep
            sys={sys}
            classDef={vm.activeCls}
            initiatorLevel={vm.postPrereqCtx.initiatorLevel ?? 1}
            maneuverSlots={vm.maneuverSlots}
            stanceSlots={vm.stanceSlots}
            canSwapManeuver={vm.canSwapManeuver}
            priorKnownManeuvers={dndData.knownManeuvers ?? []}
            priorKnownStances={dndData.knownStances ?? []}
            selectedManeuvers={effectiveDraft.selectedManeuvers ?? []}
            selectedStances={effectiveDraft.selectedStances ?? []}
            swappedManeuver={effectiveDraft.swappedManeuver}
            selectedFeats={effectiveDraft.selectedFeats}
            onUpdateSelectedFeats={(nextFeats) => setDraft({ ...effectiveDraft, selectedFeats: nextFeats })}
            adeptClassOptions={vm.adeptClassOptions}
            featManeuverClassBindings={
              effectiveDraft.featManeuverClassBindings ?? dndData.featManeuverClassBindings ?? {}
            }
            onUpdateFeatManeuverClassBindings={(nextBindings) =>
              setDraft({ ...effectiveDraft, featManeuverClassBindings: nextBindings })
            }
            buildPrereqContext={(accM, accS) =>
              buildPostLevelUpPrerequisiteContext(
                dndData,
                effectiveDraft,
                vm.activeCls,
                sys,
                effectiveDraft.selectedFeats,
                accM,
                accS
              )
            }
            onUpdateSelections={({ selectedManeuvers, selectedStances, swappedManeuver }) => {
              const { swappedManeuver: _oldSwap, ...restDraft } = effectiveDraft;
              setDraft({
                ...restDraft,
                selectedManeuvers,
                selectedStances,
                ...(swappedManeuver !== undefined ? { swappedManeuver } : {})
              });
            }}
          />
        ) : resolvedTab === 'soulmelds' ? (
          <DnD35eSharedSoulmeldsStep
            sys={sys}
            classDef={vm.activeCls}
            maxShapedLimit={vm.meldLimitNext}
            priorShapedSoulmelds={vm.priorShaped}
            selectedSoulmelds={effectiveDraft.selectedSoulmelds ?? []}
            onUpdateSelectedSoulmelds={(next) => setDraft({ ...effectiveDraft, selectedSoulmelds: next })}
          />
        ) : vm.activeSpellTab ? (
          <DnD35eSharedSpellsStep
            sys={sys}
            classId={vm.activeSpellTab.classId}
            className={vm.activeSpellTab.className}
            budget={vm.activeSpellTab.budget}
            priorKnownSpells={
              dndData.spellbooksByClass?.[vm.activeSpellTab.classId]?.knownSpellIds ??
              (vm.activeSpellTab.classId === dndData.tracks[0]?.trackId ? (dndData.knownSpells ?? []) : [])
            }
            selectedSpells={
              effectiveDraft.learnedSpellsByClass?.[vm.activeSpellTab.classId] ??
              (vm.activeSpellTab.classId === vm.activeCls.id ? (effectiveDraft.learnedSpells ?? []) : [])
            }
            prohibitedSchools={dndData.prohibitedSchools ?? []}
            domains={dndData.domains ?? []}
            alignment={dndData.alignment}
            onUpdateSelectedSpells={(nextSpells) => {
              const nextByClass = {
                ...(effectiveDraft.learnedSpellsByClass ?? {}),
                [vm.activeSpellTab!.classId]: nextSpells
              };
              setDraft({
                ...effectiveDraft,
                learnedSpells:
                  vm.activeSpellTab!.classId === vm.activeCls.id ? nextSpells : (effectiveDraft.learnedSpells ?? []),
                learnedSpellsByClass: nextByClass
              });
            }}
          />
        ) : null}

        {!currentTabCheck.valid && currentTabCheck.reason ? (
          <div className="ui-dnd-banner ui-dnd-banner--warning">
            {`⚠ Required before proceeding: ${currentTabCheck.reason}`}
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
}
