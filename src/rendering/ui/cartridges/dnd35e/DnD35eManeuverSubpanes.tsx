/**
 * @file Shared subpanes (filter bar and swap card) for `<DnD35eSharedManeuversStep />`.
 */

import type { JSX } from 'preact';
import type {
  DnD35FeatDefinition,
  DnD35ManeuverDefinition,
  DnD35MartialDiscipline,
  DnD35SystemContent
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { Badge, Chip } from '../../primitives/DataDisplay.tsx';
import { Select, TextInput } from '../../primitives/FormControls.tsx';
import { formatDisciplineName } from './DnD35eManeuverRowAndInspector.tsx';

export interface FeatManeuverGrantEntry {
  readonly featIdx: number;
  readonly rawFeat: string;
  readonly baseFeatId: string;
  readonly targetId: string | undefined;
  readonly featDef: DnD35FeatDefinition;
  readonly grantKind: 'maneuver' | 'stance';
}

export function ManeuverFilterBar({
  sys,
  initiatorLevel,
  maxLearnLvl,
  stanceSlots,
  maneuverSlots,
  selectedStancesCount,
  selectedManeuversCount,
  featEntries,
  adeptClassOptions,
  featManeuverClassBindings,
  onUpdateFeatManeuverClassBindings,
  searchQuery,
  onSearchInput,
  disciplineFilter,
  onDisciplineFilter,
  allowedDisciplines
}: {
  readonly sys: DnD35SystemContent;
  readonly initiatorLevel: number;
  readonly maxLearnLvl: number;
  readonly stanceSlots: number;
  readonly maneuverSlots: number;
  readonly selectedStancesCount: number;
  readonly selectedManeuversCount: number;
  readonly featEntries: ReadonlyArray<FeatManeuverGrantEntry>;
  readonly adeptClassOptions?:
    | ReadonlyArray<{ readonly classId: string; readonly className: string; readonly initiatorLevel: number }>
    | undefined;
  readonly featManeuverClassBindings?: Readonly<Record<string, string>> | undefined;
  readonly onUpdateFeatManeuverClassBindings?: ((next: Readonly<Record<string, string>>) => void) | undefined;
  readonly searchQuery: string;
  readonly onSearchInput: (value: string) => void;
  readonly disciplineFilter: string;
  readonly onDisciplineFilter: (value: string) => void;
  readonly allowedDisciplines: ReadonlyArray<DnD35MartialDiscipline>;
}): JSX.Element {
  return (
    <div className="ui-dnd-filter-bar">
      <div className="ui-dnd-chip-row">
        <Badge tone="neutral">{`IL ${initiatorLevel} (Max Lv ${maxLearnLvl})`}</Badge>
        {stanceSlots > 0 ? (
          <Badge tone={selectedStancesCount >= stanceSlots ? 'success' : 'warning'}>
            {`Stances: ${selectedStancesCount} / ${stanceSlots}`}
          </Badge>
        ) : null}
        {maneuverSlots > 0 ? (
          <Badge tone={selectedManeuversCount >= maneuverSlots ? 'success' : 'warning'}>
            {`Maneuvers: ${selectedManeuversCount} / ${maneuverSlots}`}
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
        onInput={onSearchInput}
      />

      <div className="ui-dnd-chip-row">
        <Chip active={disciplineFilter === 'all'} onClick={() => onDisciplineFilter('all')}>
          All Disciplines
        </Chip>
        {allowedDisciplines.map((disc) => (
          <Chip key={disc} active={disciplineFilter === disc} onClick={() => onDisciplineFilter(disc)}>
            {formatDisciplineName(disc)}
          </Chip>
        ))}
      </div>
    </div>
  );
}

export function ManeuverSwapCard({
  sys,
  priorKnownManeuvers,
  eligibleSwapReplacements,
  swappedManeuver,
  onClearSwap,
  onSetSwap
}: {
  readonly sys: DnD35SystemContent;
  readonly priorKnownManeuvers: ReadonlyArray<string>;
  readonly eligibleSwapReplacements: ReadonlyArray<DnD35ManeuverDefinition>;
  readonly swappedManeuver?: { readonly removeId: string; readonly addId: string } | undefined;
  readonly onClearSwap: () => void;
  readonly onSetSwap: (next: { readonly removeId: string; readonly addId: string }) => void;
}): JSX.Element {
  return (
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
              onClearSwap();
              return;
            }
            const defaultAdd = swappedManeuver?.addId ?? eligibleSwapReplacements[0]?.id;
            if (defaultAdd) {
              onSetSwap({ removeId, addId: defaultAdd });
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
            onChange={(addId) => onSetSwap({ removeId: swappedManeuver.removeId, addId })}
          />
        ) : null}
      </div>
    </div>
  );
}
