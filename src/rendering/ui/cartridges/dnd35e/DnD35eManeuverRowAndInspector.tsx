/**
 * @file Entry row and right-pane inspector components for `<DnD35eSharedManeuversStep />`.
 */

import type { JSX } from 'preact';
import type {
  DnD35ManeuverDefinition,
  DnD35MartialDiscipline
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { Button } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';

export const ALL_MARTIAL_DISCIPLINES: ReadonlyArray<DnD35MartialDiscipline> = [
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

export function formatDisciplineName(id: string): string {
  return id
    .split('_')
    .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function formatActionLabel(cost: string): string {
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

export function ManeuverEntryRow({
  m,
  kind,
  isKnownPrior,
  isSelected,
  isSwappedIn,
  isFeatPicked,
  isInspected,
  meets,
  slotsRemaining,
  canAssignToFeat,
  onInspect,
  onToggle
}: {
  readonly m: DnD35ManeuverDefinition;
  readonly kind: 'stance' | 'maneuver';
  readonly isKnownPrior: boolean;
  readonly isSelected: boolean;
  readonly isSwappedIn: boolean;
  readonly isFeatPicked: boolean;
  readonly isInspected: boolean;
  readonly meets: boolean;
  readonly slotsRemaining: number;
  readonly canAssignToFeat: boolean;
  readonly onInspect: () => void;
  readonly onToggle: () => void;
}): JSX.Element {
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
    isInspected ? 'ui-dnd-list-row--inspected' : ''
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      key={`${kind}_${m.id}`}
      className={rowClasses}
      role="button"
      tabIndex={0}
      onClick={onInspect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onInspect();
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
}

export function ManeuverInspectorPane({
  inspected,
  eligible,
  maxLearnLvl,
  initiatorLevel
}: {
  readonly inspected: DnD35ManeuverDefinition | undefined;
  readonly eligible: boolean;
  readonly maxLearnLvl: number;
  readonly initiatorLevel: number;
}): JSX.Element {
  return (
    <div className="ui-dnd-wizard-pane">
      {inspected ? (
        <div className="ui-dnd-card">
          <div className="ui-dnd-card__title">{inspected.name}</div>
          <div className="ui-dnd-chip-row">
            <Badge tone="neutral">{formatDisciplineName(inspected.discipline)}</Badge>
            <Badge tone="neutral">{`Level ${inspected.level}`}</Badge>
            <Badge tone="neutral">{inspected.maneuverType.toUpperCase()}</Badge>
            <Badge tone="neutral">{formatActionLabel(inspected.actionCost)}</Badge>
          </div>
          <p className="ui-dnd-card__sub">{inspected.description}</p>
          {inspected.strikeProfile ? (
            <div className="ui-dnd-card__sub">
              {`Strike Effects:${inspected.strikeProfile.extraDamageDice ? ` +${inspected.strikeProfile.extraDamageDice} dmg` : ''}${inspected.strikeProfile.bypassesAllDrAndHardness ? ' • Ignores DR & Hardness' : ''}${inspected.strikeProfile.onHitHeal ? ` • Heals ally ${inspected.strikeProfile.onHitHeal.dice ?? inspected.strikeProfile.onHitHeal.flatBonus}` : ''}${inspected.strikeProfile.onHitTargetStatus ? ` • Rider: ${inspected.strikeProfile.onHitTargetStatus.kind.replace(/_/g, ' ')}` : ''}`}
            </div>
          ) : null}
          <div className="ui-dnd-card__sub">
            {eligible
              ? '🟢 Eligible at current Initiator Level & discipline count.'
              : inspected.level > maxLearnLvl
                ? `🔴 Requires Initiator Level ${inspected.level * 2 - 1} (current IL ${initiatorLevel}).`
                : '🔴 Discipline maneuver prerequisite not yet met.'}
          </div>
        </div>
      ) : null}
    </div>
  );
}
