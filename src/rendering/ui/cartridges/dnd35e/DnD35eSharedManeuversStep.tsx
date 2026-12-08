/**
 * @file Shared D&D 3.5e Martial Maneuvers & Stances Selection Step (Milestone 196.1).
 * Reused across Level 1 Character Creation (`DnD35eCharBuilderModal`) and Levels 2-20 Level-Up (`DnD35eLevelUpModal`).
 */

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { PrerequisiteEvalContext } from '../../../../rulesets/dnd35e/prerequisites.ts';
import type {
  DnD35ClassDefinition,
  DnD35SystemContent
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildManeuverCatalogState } from './dnd35e_maneuver_step_helpers.ts';
import { ManeuverEntryRow, ManeuverInspectorPane } from './DnD35eManeuverRowAndInspector.tsx';
import { ManeuverFilterBar, ManeuverSwapCard } from './DnD35eManeuverSubpanes.tsx';

/** Props for `<DnD35eSharedManeuversStep />`. */
export interface DnD35eSharedManeuversStepProps {
  readonly sys: DnD35SystemContent;
  readonly classDef?: DnD35ClassDefinition | undefined;
  readonly initiatorLevel: number;
  readonly maneuverSlots: number;
  readonly stanceSlots: number;
  readonly canSwapManeuver: boolean;
  readonly priorKnownManeuvers: ReadonlyArray<string>;
  readonly priorKnownStances: ReadonlyArray<string>;
  readonly selectedManeuvers: ReadonlyArray<string>;
  readonly selectedStances: ReadonlyArray<string>;
  readonly swappedManeuver?: { readonly removeId: string; readonly addId: string } | undefined;
  readonly selectedFeats?: ReadonlyArray<string> | undefined;
  readonly onUpdateSelectedFeats?: ((nextFeats: string[]) => void) | undefined;
  readonly adeptClassOptions?:
    | ReadonlyArray<{ readonly classId: string; readonly className: string; readonly initiatorLevel: number }>
    | undefined;
  readonly featManeuverClassBindings?: Readonly<Record<string, string>> | undefined;
  readonly onUpdateFeatManeuverClassBindings?: ((next: Readonly<Record<string, string>>) => void) | undefined;
  readonly buildPrereqContext: (
    accumulatedManeuvers: ReadonlyArray<string>,
    accumulatedStances: ReadonlyArray<string>
  ) => PrerequisiteEvalContext;
  readonly onUpdateSelections: (next: {
    readonly selectedManeuvers: string[];
    readonly selectedStances: string[];
    readonly swappedManeuver?: { readonly removeId: string; readonly addId: string } | undefined;
  }) => void;
}

/**
 * Shared 2-pane Martial Maneuvers & Stances selector with discipline filter chips, fuzzy search,
 * even-level maneuver swapping, feat-granted maneuver/stance picking (*Martial Study* / *Martial Stance*),
 * and right-pane maneuver inspector.
 */
export function DnD35eSharedManeuversStep({
  sys,
  classDef,
  initiatorLevel,
  maneuverSlots,
  stanceSlots,
  canSwapManeuver,
  priorKnownManeuvers,
  priorKnownStances,
  selectedManeuvers,
  selectedStances,
  swappedManeuver,
  selectedFeats,
  onUpdateSelectedFeats,
  adeptClassOptions,
  featManeuverClassBindings,
  onUpdateFeatManeuverClassBindings,
  buildPrereqContext,
  onUpdateSelections
}: DnD35eSharedManeuversStepProps): JSX.Element {
  const [disciplineFilter, setDisciplineFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [inspectedId, setInspectedId] = useState<string>('');

  const {
    maxLearnLvl,
    featEntries,
    hasFeatManeuverGrants,
    hasFeatStanceGrants,
    allowedDisciplines,
    stanceCandidates,
    maneuverCandidates,
    resolvedInspected,
    evaluateCandidatePrereqs,
    eligibleSwapReplacements,
    featTargetIds
  } = buildManeuverCatalogState({
    sys,
    classDef,
    initiatorLevel,
    priorKnownManeuvers,
    selectedManeuvers,
    selectedStances,
    selectedFeats,
    disciplineFilter,
    searchQuery,
    inspectedId,
    buildPrereqContext
  });

  const assignFeatGrantTarget = (featIdx: number, baseFeatId: string, nextTargetId: string | null): void => {
    if (!selectedFeats || !onUpdateSelectedFeats) return;
    if (nextTargetId) setInspectedId(nextTargetId);
    const nextFeats = selectedFeats.map((raw, i) =>
      i === featIdx ? (nextTargetId ? `${baseFeatId}:${nextTargetId}` : baseFeatId) : raw
    );
    onUpdateSelectedFeats(nextFeats);
  };

  const toggleSelection = (kind: 'stance' | 'maneuver', id: string): void => {
    setInspectedId(id);
    const activeList = kind === 'stance' ? selectedStances : selectedManeuvers;
    const slotLimit = kind === 'stance' ? stanceSlots : maneuverSlots;
    const buildPayload = (
      nextList: string[]
    ): {
      readonly selectedManeuvers: string[];
      readonly selectedStances: string[];
      readonly swappedManeuver?: { readonly removeId: string; readonly addId: string } | undefined;
    } => ({
      selectedManeuvers: kind === 'maneuver' ? nextList : [...selectedManeuvers],
      selectedStances: kind === 'stance' ? nextList : [...selectedStances],
      ...(swappedManeuver !== undefined ? { swappedManeuver } : {})
    });

    if (activeList.includes(id)) {
      onUpdateSelections(buildPayload(activeList.filter((item) => item !== id)));
      return;
    }
    const existingFeat = featEntries.find((f) => f.grantKind === kind && f.targetId === id);
    if (existingFeat && onUpdateSelectedFeats) {
      assignFeatGrantTarget(existingFeat.featIdx, existingFeat.baseFeatId, null);
      return;
    }
    if (activeList.length < slotLimit) {
      onUpdateSelections(buildPayload([...activeList, id]));
      return;
    }
    const featSlot =
      featEntries.find((f) => f.grantKind === kind && !f.targetId) ?? featEntries.find((f) => f.grantKind === kind);
    if (featSlot && onUpdateSelectedFeats) {
      assignFeatGrantTarget(featSlot.featIdx, featSlot.baseFeatId, id);
    }
  };

  return (
    <div className="ui-dnd-wizard-stage">
      <div className="ui-dnd-wizard-pane">
        <ManeuverFilterBar
          sys={sys}
          initiatorLevel={initiatorLevel}
          maxLearnLvl={maxLearnLvl}
          stanceSlots={stanceSlots}
          maneuverSlots={maneuverSlots}
          selectedStancesCount={selectedStances.length}
          selectedManeuversCount={selectedManeuvers.length}
          featEntries={featEntries}
          adeptClassOptions={adeptClassOptions}
          featManeuverClassBindings={featManeuverClassBindings}
          onUpdateFeatManeuverClassBindings={onUpdateFeatManeuverClassBindings}
          searchQuery={searchQuery}
          onSearchInput={setSearchQuery}
          disciplineFilter={disciplineFilter}
          onDisciplineFilter={setDisciplineFilter}
          allowedDisciplines={allowedDisciplines}
        />

        {canSwapManeuver && priorKnownManeuvers.length > 0 ? (
          <ManeuverSwapCard
            sys={sys}
            priorKnownManeuvers={priorKnownManeuvers}
            eligibleSwapReplacements={eligibleSwapReplacements}
            swappedManeuver={swappedManeuver}
            onClearSwap={() =>
              onUpdateSelections({
                selectedManeuvers: [...selectedManeuvers],
                selectedStances: [...selectedStances]
              })
            }
            onSetSwap={(next) =>
              onUpdateSelections({
                selectedManeuvers: [...selectedManeuvers],
                selectedStances: [...selectedStances],
                swappedManeuver: next
              })
            }
          />
        ) : null}

        {stanceSlots > 0 || hasFeatStanceGrants ? (
          <>
            <div className="ui-dnd-subbanner">
              {stanceSlots > 0
                ? `Martial Stances (${selectedStances.length}/${stanceSlots})`
                : 'Martial Stances (Feat Selection)'}
            </div>
            <div className="ui-dnd-card-list">
              {stanceCandidates.length === 0 ? (
                <div className="ui-dnd-card__sub">No stances match the active filter.</div>
              ) : (
                stanceCandidates.map((m) => (
                  <ManeuverEntryRow
                    key={`stance_${m.id}`}
                    m={m}
                    kind="stance"
                    isKnownPrior={priorKnownStances.includes(m.id)}
                    isSelected={selectedStances.includes(m.id)}
                    isSwappedIn={swappedManeuver?.addId === m.id}
                    isFeatPicked={featTargetIds.has(m.id)}
                    isInspected={resolvedInspected?.id === m.id}
                    meets={evaluateCandidatePrereqs(m)}
                    slotsRemaining={stanceSlots - selectedStances.length}
                    canAssignToFeat={hasFeatStanceGrants}
                    onInspect={() => setInspectedId(m.id)}
                    onToggle={() => toggleSelection('stance', m.id)}
                  />
                ))
              )}
            </div>
          </>
        ) : null}

        {maneuverSlots > 0 || hasFeatManeuverGrants ? (
          <>
            <div className="ui-dnd-subbanner">
              {maneuverSlots > 0
                ? `Martial Maneuvers (${selectedManeuvers.length}/${maneuverSlots})`
                : 'Martial Maneuvers (Feat Selection)'}
            </div>
            <div className="ui-dnd-card-list">
              {maneuverCandidates.length === 0 ? (
                <div className="ui-dnd-card__sub">No maneuvers match the active filter.</div>
              ) : (
                maneuverCandidates.map((m) => (
                  <ManeuverEntryRow
                    key={`maneuver_${m.id}`}
                    m={m}
                    kind="maneuver"
                    isKnownPrior={priorKnownManeuvers.includes(m.id)}
                    isSelected={selectedManeuvers.includes(m.id)}
                    isSwappedIn={swappedManeuver?.addId === m.id}
                    isFeatPicked={featTargetIds.has(m.id)}
                    isInspected={resolvedInspected?.id === m.id}
                    meets={evaluateCandidatePrereqs(m)}
                    slotsRemaining={maneuverSlots - selectedManeuvers.length}
                    canAssignToFeat={hasFeatManeuverGrants}
                    onInspect={() => setInspectedId(m.id)}
                    onToggle={() => toggleSelection('maneuver', m.id)}
                  />
                ))
              )}
            </div>
          </>
        ) : null}
      </div>

      <ManeuverInspectorPane
        inspected={resolvedInspected}
        eligible={resolvedInspected ? evaluateCandidatePrereqs(resolvedInspected) : false}
        maxLearnLvl={maxLearnLvl}
        initiatorLevel={initiatorLevel}
      />
    </div>
  );
}
