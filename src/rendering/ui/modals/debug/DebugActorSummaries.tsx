import type { JSX } from 'preact';
import { BOND_ROLE_TAG_SECRET, SOCIAL_AXIS_EPSILON } from '../../../../constants/social.constants.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import { getActorInvariantTracks } from '../../../../systems/invariant_track.system.ts';
import { classifyDeityFavorTier } from '../../../../systems/religion.system.ts';
import { resolveEffectiveActorAttitude } from '../../../../systems/social/opinion_calculator.ts';
import { evaluateOpinionModifierValue } from '../../../../systems/social/social_graph.system.ts';
import { getTurnsPerDay } from '../../../../systems/world_clock.system.ts';
import {
  type AIComponent,
  ComponentType,
  type ReligionComponent,
  type ScheduleComponent,
  type SocialGraphComponent
} from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import type { DebugActorDiagnosticsDTO } from '../../../../types/ruleset.types.ts';
import { Accordion } from '../../primitives/Accordion.tsx';
import { Badge, StatChip } from '../../primitives/DataDisplay.tsx';

/** Props for `<DebugActorDiagnosticsPanel />`. */
export interface DebugActorDiagnosticsPanelProps {
  readonly diagnostics: DebugActorDiagnosticsDTO;
}

/** Renders ruleset-contributed derived stats, spellbooks, active overrides, provenance, and tags. */
export function DebugActorDiagnosticsPanel({ diagnostics }: DebugActorDiagnosticsPanelProps): JSX.Element {
  return (
    <div className="ui-debug-perf">
      <div className="ui-debug-section-title">{`${diagnostics.rulesetLabel} Diagnostics — ${diagnostics.headerSummary}`}</div>
      <div className="ui-debug-metrics-grid">
        {diagnostics.derivedStats.map((m) => (
          <StatChip key={m.label} label={m.label} value={m.value} />
        ))}
      </div>
      {diagnostics.spellbooks && diagnostics.spellbooks.length > 0 ? (
        <div className="ui-debug-inspector-entry">
          <strong>Spellbooks:</strong>
          {diagnostics.spellbooks.map((sb) => (
            <div key={sb.classId} className="ui-debug-inspector-detail">
              {`↳ ${sb.classId} (CL ${sb.casterLevel}) | prep=${sb.preparedCount} known=${sb.knownCount} | ${sb.slotsSummary.join(' ')}`}
            </div>
          ))}
        </div>
      ) : null}
      {diagnostics.activeRules.length > 0 ? (
        <div className="ui-debug-tags-row">
          {diagnostics.activeRules.map((rule) => (
            <Badge key={rule} tone="warning">
              {rule}
            </Badge>
          ))}
        </div>
      ) : null}
      {diagnostics.provenanceGroups.map((group) => (
        <Accordion
          key={group.groupKey}
          title={`Provenance: ${group.groupKey}`}
          badge={<Badge tone="neutral">{group.entries.length}</Badge>}
        >
          <div className="ui-debug-prov-list">
            {group.entries.map((entry, idx) => (
              <div key={`${entry.sourcePath}_${idx}`}>
                {`${entry.targetStat} ${entry.value >= 0 ? '+' : ''}${entry.value} [${entry.bonusType}] (${entry.sourcePath})`}
              </div>
            ))}
          </div>
        </Accordion>
      ))}
      {diagnostics.selfTags.length > 0 ? (
        <Accordion title="Semantic Self Tags" badge={<Badge tone="info">{diagnostics.selfTags.length}</Badge>}>
          <div className="ui-debug-tags-row">
            {diagnostics.selfTags.map((tag) => (
              <Badge key={tag} tone="neutral">
                {tag}
              </Badge>
            ))}
          </div>
        </Accordion>
      ) : null}
    </div>
  );
}

/** Props for `<DebugActorContextSummary />`. */
export interface DebugActorContextSummaryProps {
  readonly state: Readonly<GameState>;
  readonly activeId: EntityId;
  readonly playerId: EntityId;
}

/** Renders AI utility snapshot, schedule, religion, invariant tracks, and social opinion/edges for an actor. */
export function DebugActorContextSummary({
  state,
  activeId,
  playerId
}: DebugActorContextSummaryProps): JSX.Element | null {
  const compMap = state.components.get(activeId) ?? {};
  const ai = compMap[ComponentType.AI] as AIComponent | undefined;
  const schedule = compMap[ComponentType.Schedule] as ScheduleComponent | undefined;
  const religion = compMap[ComponentType.Religion] as ReligionComponent | undefined;
  const socialGraph = compMap[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
  const invariants = getActorInvariantTracks(state, activeId);
  const hasSocialContext =
    socialGraph !== undefined ||
    compMap[ComponentType.Memory] !== undefined ||
    compMap[ComponentType.Attitude] !== undefined;

  if (!ai && !schedule && !religion && invariants.length === 0 && !(hasSocialContext && activeId !== playerId)) {
    return null;
  }

  const turnsPerDay = getTurnsPerDay(state);
  const currentTurn = state.globalTurn ?? 0;

  return (
    <div className="ui-debug-perf">
      <div className="ui-debug-section-title">{`AI, Schedule & Social Summary — ${resolveEntityDisplayName(state, activeId, `Entity #${activeId}`)} (#${activeId})`}</div>
      {schedule ? (
        <div className="ui-debug-inspector-detail">
          {`↳ Schedule[${schedule.templateId ?? 'custom'}]: ${schedule.currentActivityId ?? 'none'}${schedule.currentBlockLabel ? ` (${schedule.currentBlockLabel})` : ''}`}
        </div>
      ) : null}
      {religion ? (
        <div className="ui-debug-inspector-detail">
          {`↳ Religion: ${religion.deityOrPatronId} | Favor=${religion.favorScore} (${classifyDeityFavorTier(religion)}) | Penance=${religion.penanceDebt}`}
        </div>
      ) : null}
      {invariants.map((track) => (
        <div key={`inv_${track.trackId}`} className="ui-debug-inspector-detail">
          {`↳ Invariant [${track.trackId}] (${track.label}): ${track.status.toUpperCase()}`}
        </div>
      ))}
      {ai?.lastUtilitySnapshot ? (
        <div className="ui-debug-inspector-detail">
          {`↳ Utility@T${ai.lastUtilitySnapshot.turn}: chose "${ai.lastUtilitySnapshot.chosenBehaviorId}"`}
        </div>
      ) : null}
      {hasSocialContext && activeId !== playerId
        ? (() => {
            const effective = resolveEffectiveActorAttitude(state, activeId, playerId);
            const breakdownSummary = effective.opinion.breakdown
              .map((b) => `${b.label}: ${b.value >= 0 ? '+' : ''}${b.value}`)
              .join(', ');
            const edges = Object.values(socialGraph?.edges ?? {});
            return (
              <div className="ui-debug-inspector-detail">
                <div>
                  {`↳ Social vs Player: Attitude=${effective.attitude} (base=${effective.baseAttitude})${effective.magicFloorApplied ? ` [FLOOR:${effective.magicFloorLabel ?? effective.magicFloorApplied}]` : ''}${effective.hasGrudge ? ' [GRUDGE]' : ''} | Opinion=${effective.opinion.total} (ungrudged=${effective.opinion.ungrudgedTotal}) | Quadrant=${effective.opinion.quadrant}`}
                </div>
                {breakdownSummary ? (
                  <div className="ui-debug-inspector-candidate">{`• Breakdown: ${breakdownSummary}`}</div>
                ) : null}
                {edges.map((edge) => {
                  const targetLabel = edge.targetMemorial
                    ? `${edge.targetMemorial.displayName} [DECEASED T${edge.targetMemorial.diedAtTurn}, ${edge.targetMemorial.disposition ?? 'mortal_death'}${edge.targetMemorial.afterlifeDestinationId ? ` -> ${edge.targetMemorial.afterlifeDestinationId}` : ''}${edge.targetMemorial.killerEntityId !== undefined ? `, killer #${edge.targetMemorial.killerEntityId}` : ''}]`
                    : `${resolveEntityDisplayName(state, edge.targetEntityId)} (#${edge.targetEntityId})`;
                  const axisSummary = Object.entries(edge.axes)
                    .filter(([, v]) => Math.abs(v) > SOCIAL_AXIS_EPSILON)
                    .map(([k, v]) => `${k}=${v >= 0 ? '+' : ''}${v}`)
                    .join(', ');
                  const modSummary = edge.opinionModifiers
                    .map(
                      (m) =>
                        `${m.label}(${Math.round(evaluateOpinionModifierValue(m, currentTurn, turnsPerDay) * 10) / 10 >= 0 ? '+' : ''}${Math.round(evaluateOpinionModifierValue(m, currentTurn, turnsPerDay) * 10) / 10}, x${m.stackCount})`
                    )
                    .join(', ');
                  const bondSummary = edge.bonds
                    .map(
                      (b) =>
                        `${b.bondKind}${(b.roleTags ?? []).includes(BOND_ROLE_TAG_SECRET) ? '[SECRET]' : ''}(${b.strength})`
                    )
                    .join(', ');
                  return (
                    <div key={`soc_edge_${activeId}_${edge.targetEntityId}`} className="ui-debug-inspector-candidate">
                      {`• Edge -> ${targetLabel}${axisSummary ? ` | Axes: ${axisSummary}` : ''}${bondSummary ? ` | Bonds: ${bondSummary}` : ''}${modSummary ? ` | Mods: ${modSummary}` : ''}`}
                    </div>
                  );
                })}
              </div>
            );
          })()
        : null}
    </div>
  );
}
