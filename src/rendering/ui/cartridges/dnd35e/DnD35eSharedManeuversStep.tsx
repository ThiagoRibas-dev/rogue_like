/**
 * @file Shared D&D 3.5e Martial Maneuvers & Stances Selection Step (Milestone 196.1).
 * Reused across Level 1 Character Creation (`DnD35eCharBuilderModal`) and Levels 2-20 Level-Up (`DnD35eLevelUpModal`).
 */

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { getPlayerEntityId } from '../../../../core/ecs/ecs_core.ts';
import {
  buildCreationDraftPrerequisiteContext,
  type CharacterCreationDraft
} from '../../../../rulesets/dnd35e/character_builder.ts';
import {
  computeMaxLearnableManeuverLevel,
  lookupInitiatorMatrixCount
} from '../../../../rulesets/dnd35e/combat/initiator.ts';
import { parseParameterizedFeatId } from '../../../../rulesets/dnd35e/effect_bundle.ts';
import { evaluatePrerequisiteAST, type PrerequisiteEvalContext } from '../../../../rulesets/dnd35e/prerequisites.ts';
import {
  type DnD35ClassDefinition,
  type DnD35ManeuverDefinition,
  type DnD35MartialDiscipline,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import type { GameState } from '../../../../types/game-state.types.ts';
import { scoreFuzzyTextMatch } from '../../../../utils/fuzzy_match.ts';
import { Button } from '../../primitives/Button.tsx';
import { Badge, Chip } from '../../primitives/DataDisplay.tsx';
import { Select, TextInput } from '../../primitives/FormControls.tsx';

const ALL_MARTIAL_DISCIPLINES: ReadonlyArray<DnD35MartialDiscipline> = [
  'desert_wind',
  'devoted_spirit',
  'diamond_mind',
  'iron_heart',
  'setting_sun',
  'shadow_hand',
  'stone_dragon',
  'tiger_claw',
  'white_raven'
];

function formatDisciplineName(id: string): string {
  return id
    .split('_')
    .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function formatActionLabel(cost: string): string {
  switch (cost) {
    case 'standard':
      return 'Standard Action';
    case 'swift':
      return 'Swift Action';
    case 'immediate':
      return 'Immediate Action';
    case 'full_round':
      return 'Full-Round Action';
    case 'move':
      return 'Move Action';
    default:
      return cost;
  }
}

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

  const initProf = classDef?.initiatorProfile;
  const maxLearnLvl = computeMaxLearnableManeuverLevel(initiatorLevel);

  const featEntries = (selectedFeats ?? [])
    .map((rawFeat, featIdx) => {
      const parsed = parseParameterizedFeatId(rawFeat);
      const featDef = sys.feats[parsed.baseFeatId];
      if (!featDef?.grantsManeuverSelection) return null;
      return {
        featIdx,
        rawFeat,
        baseFeatId: parsed.baseFeatId,
        targetId: parsed.targetId,
        featDef,
        grantKind: featDef.grantsManeuverSelection.kind
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const hasFeatManeuverGrants = featEntries.some((f) => f.grantKind === 'maneuver');
  const hasFeatStanceGrants = featEntries.some((f) => f.grantKind === 'stance');

  const allowedDisciplines: ReadonlyArray<DnD35MartialDiscipline> =
    featEntries.length > 0 ? ALL_MARTIAL_DISCIPLINES : (initProf?.disciplines ?? []);

  const allDisciplineEntries = Object.values(sys.maneuvers ?? {})
    .filter((m) => allowedDisciplines.includes(m.discipline))
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));

  const trimmedQuery = searchQuery.trim();
  const matchesFilters = (m: DnD35ManeuverDefinition): boolean => {
    if (disciplineFilter !== 'all' && m.discipline !== disciplineFilter) return false;
    if (trimmedQuery.length > 0) {
      const candidate = `${m.name} ${m.discipline} ${m.maneuverType} ${m.description}`;
      if (scoreFuzzyTextMatch(trimmedQuery, candidate) === null) return false;
    }
    return true;
  };

  const stanceCandidates = allDisciplineEntries.filter((m) => m.maneuverType === 'stance' && matchesFilters(m));
  const maneuverCandidates = allDisciplineEntries.filter((m) => m.maneuverType !== 'stance' && matchesFilters(m));

  const resolvedInspected =
    (inspectedId && sys.maneuvers?.[inspectedId]) ||
    stanceCandidates[0] ||
    maneuverCandidates[0] ||
    allDisciplineEntries[0];

  const evaluateCandidatePrereqs = (candidate: DnD35ManeuverDefinition): boolean => {
    if (candidate.level > maxLearnLvl) return false;
    if (!candidate.prerequisites) return true;
    const accM = selectedManeuvers.filter((id) => id !== candidate.id);
    const accS = selectedStances.filter((id) => id !== candidate.id);
    const ctx = buildPrereqContext(accM, accS);
    return evaluatePrerequisiteAST(candidate.prerequisites, ctx);
  };

  const eligibleSwapReplacements = allDisciplineEntries.filter(
    (m) =>
      m.maneuverType !== 'stance' &&
      m.level <= maxLearnLvl &&
      (initProf ? initProf.disciplines.includes(m.discipline) : true) &&
      !priorKnownManeuvers.includes(m.id) &&
      !selectedManeuvers.includes(m.id) &&
      evaluateCandidatePrereqs(m)
  );

  const assignFeatGrantTarget = (featIdx: number, baseFeatId: string, nextTargetId: string | null): void => {
    if (!selectedFeats || !onUpdateSelectedFeats) return;
    if (nextTargetId) setInspectedId(nextTargetId);
    const nextFeats = selectedFeats.map((raw, i) =>
      i === featIdx ? (nextTargetId ? `${baseFeatId}:${nextTargetId}` : baseFeatId) : raw
    );
    onUpdateSelectedFeats(nextFeats);
  };

  const toggleStance = (stanceId: string): void => {
    setInspectedId(stanceId);
    if (selectedStances.includes(stanceId)) {
      onUpdateSelections({
        selectedManeuvers: [...selectedManeuvers],
        selectedStances: selectedStances.filter((id) => id !== stanceId),
        ...(swappedManeuver !== undefined ? { swappedManeuver } : {})
      });
      return;
    }
    const existingFeat = featEntries.find((f) => f.grantKind === 'stance' && f.targetId === stanceId);
    if (existingFeat && onUpdateSelectedFeats) {
      assignFeatGrantTarget(existingFeat.featIdx, existingFeat.baseFeatId, null);
      return;
    }
    if (selectedStances.length < stanceSlots) {
      onUpdateSelections({
        selectedManeuvers: [...selectedManeuvers],
        selectedStances: [...selectedStances, stanceId],
        ...(swappedManeuver !== undefined ? { swappedManeuver } : {})
      });
      return;
    }
    const unassignedStanceFeat = featEntries.find((f) => f.grantKind === 'stance' && !f.targetId);
    const fallbackStanceFeat = featEntries.find((f) => f.grantKind === 'stance');
    const stanceFeat = unassignedStanceFeat ?? fallbackStanceFeat;
    if (stanceFeat && onUpdateSelectedFeats) {
      assignFeatGrantTarget(stanceFeat.featIdx, stanceFeat.baseFeatId, stanceId);
    }
  };

  const toggleManeuver = (maneuverId: string): void => {
    setInspectedId(maneuverId);
    if (selectedManeuvers.includes(maneuverId)) {
      onUpdateSelections({
        selectedManeuvers: selectedManeuvers.filter((id) => id !== maneuverId),
        selectedStances: [...selectedStances],
        ...(swappedManeuver !== undefined ? { swappedManeuver } : {})
      });
      return;
    }
    const existingFeat = featEntries.find((f) => f.grantKind === 'maneuver' && f.targetId === maneuverId);
    if (existingFeat && onUpdateSelectedFeats) {
      assignFeatGrantTarget(existingFeat.featIdx, existingFeat.baseFeatId, null);
      return;
    }
    if (selectedManeuvers.length < maneuverSlots) {
      onUpdateSelections({
        selectedManeuvers: [...selectedManeuvers, maneuverId],
        selectedStances: [...selectedStances],
        ...(swappedManeuver !== undefined ? { swappedManeuver } : {})
      });
      return;
    }
    const unassignedManeuverFeat = featEntries.find((f) => f.grantKind === 'maneuver' && !f.targetId);
    const fallbackManeuverFeat = featEntries.find((f) => f.grantKind === 'maneuver');
    const maneuverFeat = unassignedManeuverFeat ?? fallbackManeuverFeat;
    if (maneuverFeat && onUpdateSelectedFeats) {
      assignFeatGrantTarget(maneuverFeat.featIdx, maneuverFeat.baseFeatId, maneuverId);
    }
  };

  const featTargetIds = new Set(featEntries.map((f) => f.targetId).filter((id): id is string => Boolean(id)));

  const renderEntryRow = (
    m: DnD35ManeuverDefinition,
    kind: 'stance' | 'maneuver',
    isKnownPrior: boolean,
    isSelected: boolean,
    slotsRemaining: number,
    canAssignToFeat: boolean,
    onToggle: () => void
  ): JSX.Element => {
    const meets = evaluateCandidatePrereqs(m);
    const isSwappedIn = swappedManeuver?.addId === m.id;
    const isFeatPicked = featTargetIds.has(m.id);
    const canAdd = !isKnownPrior && !isSelected && !isSwappedIn && meets && (slotsRemaining > 0 || canAssignToFeat);
    const statusPrefix = isKnownPrior
      ? '✔ [Known]'
      : isSelected || isFeatPicked
        ? '☑'
        : isSwappedIn
          ? '⇄ [Swap]'
          : meets
            ? '🟢'
            : '🔴';
    const rowClasses = [
      'ui-dnd-list-row',
      isSelected || isFeatPicked ? 'ui-dnd-list-row--selected' : '',
      resolvedInspected?.id === m.id ? 'ui-dnd-list-row--inspected' : ''
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div
        key={`${kind}_${m.id}`}
        className={rowClasses}
        role="button"
        tabIndex={0}
        onClick={() => setInspectedId(m.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setInspectedId(m.id);
          }
        }}
      >
        <div className="ui-dnd-list-row__main">
          <span className="ui-dnd-card__title">{`${statusPrefix} ${m.name}`}</span>
          <span className="ui-dnd-card__sub">
            {`Lv ${m.level} ${formatDisciplineName(m.discipline)} • ${m.maneuverType.toUpperCase()} • ${formatActionLabel(m.actionCost)}`}
          </span>
        </div>
        <div className="ui-dnd-list-row__actions" onClick={(e) => e.stopPropagation()}>
          <Button
            size="sm"
            variant={isSelected ? 'danger' : isFeatPicked ? 'secondary' : 'primary'}
            disabled={!isSelected && !isFeatPicked && !canAdd}
            onClick={onToggle}
          >
            {isSelected ? 'Remove' : isFeatPicked ? 'Clear Feat' : 'Select'}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div className="ui-dnd-wizard-stage">
      <div className="ui-dnd-wizard-pane">
        <div className="ui-dnd-filter-bar">
          <div className="ui-dnd-chip-row">
            <Badge tone="neutral">{`IL ${initiatorLevel} (Max Lv ${maxLearnLvl})`}</Badge>
            {stanceSlots > 0 ? (
              <Badge tone={selectedStances.length >= stanceSlots ? 'success' : 'warning'}>
                {`Stances: ${selectedStances.length} / ${stanceSlots}`}
              </Badge>
            ) : null}
            {maneuverSlots > 0 ? (
              <Badge tone={selectedManeuvers.length >= maneuverSlots ? 'success' : 'warning'}>
                {`Maneuvers: ${selectedManeuvers.length} / ${maneuverSlots}`}
              </Badge>
            ) : null}
            {featEntries.map((fe) => {
              const targetM = fe.targetId ? sys.maneuvers?.[fe.targetId] : undefined;
              const showDeckPicker =
                fe.grantKind === 'maneuver' &&
                fe.targetId !== undefined &&
                (adeptClassOptions?.length ?? 0) >= 2 &&
                onUpdateFeatManeuverClassBindings !== undefined;
              const selectedDeckClassId =
                (fe.targetId && featManeuverClassBindings?.[fe.targetId]) ?? adeptClassOptions?.[0]?.classId ?? '';
              return (
                <div key={`${fe.rawFeat}_${fe.featIdx}`} className="ui-dnd-chip-row">
                  <Badge tone={targetM ? 'success' : 'warning'}>
                    {`${fe.featDef.name}: ${targetM?.name ?? 'Select below'}`}
                  </Badge>
                  {showDeckPicker && fe.targetId ? (
                    <Select
                      ariaLabel={`${targetM?.name ?? fe.targetId} class deck`}
                      value={selectedDeckClassId}
                      options={(adeptClassOptions ?? []).map((opt) => ({
                        value: opt.classId,
                        label: `${opt.className} (IL ${opt.initiatorLevel})`
                      }))}
                      onChange={(nextClassId) => {
                        onUpdateFeatManeuverClassBindings({
                          ...(featManeuverClassBindings ?? {}),
                          [fe.targetId!]: nextClassId
                        });
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>

          <TextInput
            type="search"
            ariaLabel="Search martial maneuvers"
            placeholder="Search maneuvers or stances by name, discipline, or effect..."
            value={searchQuery}
            onInput={setSearchQuery}
          />

          <div className="ui-dnd-chip-row">
            <Chip active={disciplineFilter === 'all'} onClick={() => setDisciplineFilter('all')}>
              All Disciplines
            </Chip>
            {allowedDisciplines.map((disc) => (
              <Chip key={disc} active={disciplineFilter === disc} onClick={() => setDisciplineFilter(disc)}>
                {formatDisciplineName(disc)}
              </Chip>
            ))}
          </div>
        </div>

        {canSwapManeuver && priorKnownManeuvers.length > 0 ? (
          <div className="ui-dnd-card">
            <div className="ui-dnd-card__title">Optional Maneuver Swap (Even Level)</div>
            <div className="ui-dnd-card__row">
              <Select
                ariaLabel="Maneuver to replace"
                value={swappedManeuver?.removeId ?? ''}
                options={[
                  { value: '', label: '— No Swap —' },
                  ...priorKnownManeuvers.map((id) => ({
                    value: id,
                    label: sys.maneuvers?.[id]?.name ?? id
                  }))
                ]}
                onChange={(removeId) => {
                  if (!removeId) {
                    onUpdateSelections({
                      selectedManeuvers: [...selectedManeuvers],
                      selectedStances: [...selectedStances]
                    });
                    return;
                  }
                  const defaultAdd = swappedManeuver?.addId ?? eligibleSwapReplacements[0]?.id;
                  if (defaultAdd) {
                    onUpdateSelections({
                      selectedManeuvers: [...selectedManeuvers],
                      selectedStances: [...selectedStances],
                      swappedManeuver: { removeId, addId: defaultAdd }
                    });
                  }
                }}
              />
              {swappedManeuver ? (
                <Select
                  ariaLabel="Replacement maneuver"
                  value={swappedManeuver.addId}
                  options={eligibleSwapReplacements.map((m) => ({
                    value: m.id,
                    label: `${m.name} (Lv ${m.level})`
                  }))}
                  onChange={(addId) => {
                    onUpdateSelections({
                      selectedManeuvers: [...selectedManeuvers],
                      selectedStances: [...selectedStances],
                      swappedManeuver: { removeId: swappedManeuver.removeId, addId }
                    });
                  }}
                />
              ) : null}
            </div>
          </div>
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
                stanceCandidates.map((m) =>
                  renderEntryRow(
                    m,
                    'stance',
                    priorKnownStances.includes(m.id),
                    selectedStances.includes(m.id),
                    stanceSlots - selectedStances.length,
                    hasFeatStanceGrants,
                    () => toggleStance(m.id)
                  )
                )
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
                maneuverCandidates.map((m) =>
                  renderEntryRow(
                    m,
                    'maneuver',
                    priorKnownManeuvers.includes(m.id),
                    selectedManeuvers.includes(m.id),
                    maneuverSlots - selectedManeuvers.length,
                    hasFeatManeuverGrants,
                    () => toggleManeuver(m.id)
                  )
                )
              )}
            </div>
          </>
        ) : null}
      </div>

      <div className="ui-dnd-wizard-pane">
        {resolvedInspected ? (
          <div className="ui-dnd-card">
            <div className="ui-dnd-card__title">{resolvedInspected.name}</div>
            <div className="ui-dnd-chip-row">
              <Badge tone="neutral">{formatDisciplineName(resolvedInspected.discipline)}</Badge>
              <Badge tone="neutral">{`Level ${resolvedInspected.level}`}</Badge>
              <Badge tone="neutral">{resolvedInspected.maneuverType.toUpperCase()}</Badge>
              <Badge tone="neutral">{formatActionLabel(resolvedInspected.actionCost)}</Badge>
            </div>
            <p className="ui-dnd-card__sub">{resolvedInspected.description}</p>
            {resolvedInspected.strikeProfile ? (
              <div className="ui-dnd-card__sub">
                {`Strike Effects:${resolvedInspected.strikeProfile.extraDamageDice ? ` +${resolvedInspected.strikeProfile.extraDamageDice} dmg` : ''}${resolvedInspected.strikeProfile.bypassesAllDrAndHardness ? ' • Ignores DR & Hardness' : ''}${resolvedInspected.strikeProfile.onHitHeal ? ` • Heals ally ${resolvedInspected.strikeProfile.onHitHeal.dice ?? resolvedInspected.strikeProfile.onHitHeal.flatBonus}` : ''}${resolvedInspected.strikeProfile.onHitTargetStatus ? ` • Rider: ${resolvedInspected.strikeProfile.onHitTargetStatus.kind.replace(/_/g, ' ')}` : ''}`}
              </div>
            ) : null}
            <div className="ui-dnd-card__sub">
              {evaluateCandidatePrereqs(resolvedInspected)
                ? '🟢 Eligible at current Initiator Level & discipline count.'
                : resolvedInspected.level > maxLearnLvl
                  ? `🔴 Requires Initiator Level ${resolvedInspected.level * 2 - 1} (current IL ${initiatorLevel}).`
                  : '🔴 Discipline maneuver prerequisite not yet met.'}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Props for `<CharBuilderManeuversStep />`. */
export interface CharBuilderManeuversStepProps {
  readonly state: GameState;
  readonly draft: CharacterCreationDraft;
  readonly onUpdateDraft: (next: CharacterCreationDraft) => void;
}

/**
 * Character Creation Maneuvers & Stances step wrapper delegating to `<DnD35eSharedManeuversStep />`.
 */
export function CharBuilderManeuversStep({
  state,
  draft,
  onUpdateDraft
}: CharBuilderManeuversStepProps): JSX.Element | null {
  const sys = getDnD35SystemContent(state.campaign);
  const playerId = getPlayerEntityId(state);
  if (!sys || playerId === undefined) return null;

  const cls = sys.classes[draft.classId];
  const initProf = cls?.initiatorProfile;
  const hasManeuverFeat = draft.selectedFeats.some((raw) => {
    const { baseFeatId } = parseParameterizedFeatId(raw);
    return sys.feats[baseFeatId]?.grantsManeuverSelection !== undefined;
  });
  if (!cls || (!initProf && !hasManeuverFeat)) return null;

  const maneuverSlots = initProf ? lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, 1) : 0;
  const stanceSlots = initProf ? lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, 1) : 0;
  const baseCtx = buildCreationDraftPrerequisiteContext(draft, sys, draft.selectedFeats, [], []);

  return (
    <DnD35eSharedManeuversStep
      sys={sys}
      classDef={cls}
      initiatorLevel={baseCtx.initiatorLevel ?? 1}
      maneuverSlots={maneuverSlots}
      stanceSlots={stanceSlots}
      canSwapManeuver={false}
      priorKnownManeuvers={[]}
      priorKnownStances={[]}
      selectedManeuvers={draft.selectedManeuvers ?? []}
      selectedStances={draft.selectedStances ?? []}
      selectedFeats={draft.selectedFeats}
      onUpdateSelectedFeats={(nextFeats) => onUpdateDraft({ ...draft, selectedFeats: nextFeats })}
      buildPrereqContext={(accM, accS) =>
        buildCreationDraftPrerequisiteContext(draft, sys, draft.selectedFeats, accM, accS)
      }
      onUpdateSelections={({ selectedManeuvers, selectedStances }) =>
        onUpdateDraft({
          ...draft,
          selectedManeuvers,
          selectedStances
        })
      }
    />
  );
}
