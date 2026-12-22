import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { computeRenderRollingStats, computeTurnRollingStats, perfTracker } from '../../../../core/performance.ts';
import { ComponentType } from '../../../../types/components.types.ts';
import {
  type DebugTriggerTraceEvent,
  type DeedWitnessedEvent,
  type GameEvent,
  GameEventType,
  type HookAcquiredEvent,
  type ReactionResolvedEvent,
  type SecretExposedEvent
} from '../../../../types/events.types.ts';
import type { GameState } from '../../../../types/game-state.types.ts';
import { Badge, Chip, StatChip } from '../../primitives/DataDisplay.tsx';
import { TextInput } from '../../primitives/FormControls.tsx';

const MAX_DEBUG_EVENTS = 100;
const ALL_GAME_EVENT_TYPES: ReadonlyArray<GameEventType> = Object.values(GameEventType);

function formatStandardEvent(event: GameEvent): string {
  switch (event.type) {
    case GameEventType.EntityMoved:
      return `[${event.type}] Entity ${event.entityId} to ${event.x},${event.y}`;
    case GameEventType.EntityDamaged:
      return `[${event.type}] Entity ${event.entityId} took ${event.amount} dmg`;
    case GameEventType.EntityDied:
      return `[${event.type}] Entity ${event.victimId} died`;
    case GameEventType.EntityHealed:
      return `[${event.type}] Entity ${event.entityId} healed ${event.amount} hp`;
    case GameEventType.ItemPickedUp:
      return `[${event.type}] Entity ${event.entityId} picked up ${event.itemId}`;
    case GameEventType.ItemDropped:
      return `[${event.type}] Entity ${event.entityId} dropped ${event.itemId}`;
    case GameEventType.TrapTriggered:
      return `[${event.type}] Entity ${event.entityId} triggered ${event.triggerId}`;
    case GameEventType.TileEntered:
      return `[${event.type}] Entity ${event.entityId} entered tile ${event.tileTag} at ${event.x},${event.y}`;
    case GameEventType.DeedWitnessed: {
      const deed = event as DeedWitnessedEvent;
      return `[${event.type}] Actor #${deed.actorId} (${deed.polarity}, sev=${deed.severity}) tags=[${deed.deedTags.join(',')}] witnesses=[${deed.witnessIds.join(',')}]${deed.secretId ? ` secret=${deed.secretId}` : ''}`;
    }
    case GameEventType.SecretExposed: {
      const exposed = event as SecretExposedEvent;
      return `[${event.type}] Secret ${exposed.secretId} on #${exposed.subjectEntityId} exposed by #${exposed.exposerEntityId}`;
    }
    case GameEventType.HookAcquired: {
      const hook = event as HookAcquiredEvent;
      return `[${event.type}] #${hook.holderEntityId} gained ${hook.strength} (${hook.origin}) hook ${hook.hookId} on #${hook.targetEntityId}`;
    }
    default: {
      const { type, ...rest } = event as unknown as Record<string, unknown>;
      return `[${String(type)}] ${JSON.stringify(rest)}`;
    }
  }
}

function eventMatchesQuery(event: GameEvent, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  if (event.type.toLowerCase().includes(normalizedQuery)) return true;
  if (event.type === GameEventType.DebugTriggerTrace) {
    const trace = event as DebugTriggerTraceEvent;
    return (
      trace.triggerId.toLowerCase().includes(normalizedQuery) ||
      trace.triggeringEvent.type.toLowerCase().includes(normalizedQuery) ||
      trace.executedConsequences.some((c) => c.toLowerCase().includes(normalizedQuery))
    );
  }
  if (event.type === GameEventType.ReactionResolved) {
    const trace = event as ReactionResolvedEvent;
    return (
      trace.reactionId.toLowerCase().includes(normalizedQuery) ||
      trace.whyMatched.toLowerCase().includes(normalizedQuery) ||
      String(trace.sourceId).toLowerCase().includes(normalizedQuery)
    );
  }
  return formatStandardEvent(event).toLowerCase().includes(normalizedQuery);
}

/** Props for `<DebugTelemetryTab />`. */
export interface DebugTelemetryTabProps {
  readonly state: Readonly<GameState>;
}

/** Rolling performance telemetry, world counts, and dynamically filtered event trace ledger. */
export function DebugTelemetryTab({ state }: DebugTelemetryTabProps): JSX.Element {
  const [selectedType, setSelectedType] = useState<'all' | GameEventType>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const activeFields = useMemo(
    () => state.entities.filter((id) => state.components.get(id)?.[ComponentType.Field] !== undefined).length,
    [state.entities, state.components]
  );

  const recentEvents = useMemo(() => state.events.slice(-MAX_DEBUG_EVENTS), [state.events]);

  const countsByType = useMemo(() => {
    const counts = new Map<GameEventType, number>();
    for (const ev of recentEvents) {
      counts.set(ev.type, (counts.get(ev.type) ?? 0) + 1);
    }
    return counts;
  }, [recentEvents]);

  const filteredEvents = useMemo(() => {
    const norm = searchQuery.trim().toLowerCase();
    return recentEvents.filter((ev) => {
      if (selectedType !== 'all' && ev.type !== selectedType) return false;
      return eventMatchesQuery(ev, norm);
    });
  }, [recentEvents, selectedType, searchQuery]);

  const turnStats = computeTurnRollingStats();
  const renderStats = computeRenderRollingStats();
  const tb = perfTracker.lastTurnBreakdown;
  const rb = perfTracker.lastRenderBreakdown;

  return (
    <div className="ui-debug-stack">
      <div className="ui-debug-perf">
        <div className="ui-debug-section-title">PERF TELEMETRY (Rolling / Peak)</div>
        <div>
          {`Turn: ${perfTracker.lastTurnTimeMs.toFixed(2)} ms (avg ${turnStats.avgTotalMs.toFixed(2)} | peak ${perfTracker.maxTurnTimeMs.toFixed(2)} | slow ${perfTracker.slowTurnCount}/${perfTracker.turnCount})`}
        </div>
        <div className="ui-debug-subline">
          {`↳ Dispatch ${tb.dispatchActionMs.toFixed(2)} | Stab ${tb.stabilizationMs.toFixed(2)} | Cadence ${tb.cadenceAndLedgerMs.toFixed(2)} | FOV ${tb.fovAndExploreMs.toFixed(2)} ms`}
        </div>
        <div>
          {`Render: ${perfTracker.lastRenderTimeMs.toFixed(2)} ms (avg ${renderStats.avgTotalMs.toFixed(2)} | peak ${perfTracker.maxRenderTimeMs.toFixed(2)} | slow ${perfTracker.slowRenderFrameCount}/${perfTracker.renderFrameCount})`}
        </div>
        <div className="ui-debug-subline">
          {`↳ Snap ${rb.snapshotBuildMs.toFixed(2)} | Draw ${rb.canvasDrawMs.toFixed(2)} (${rb.drawCalls} calls) | Ovl ${rb.overlaysMs.toFixed(2)} | HUD ${rb.hudDomainMs.toFixed(2)} | Mod ${rb.modalsDomainMs.toFixed(2)} ms`}
        </div>
        <div>
          {`AI: ${perfTracker.lastAITimeMs.toFixed(2)} ms (peak ${perfTracker.maxAITimeMs.toFixed(2)} | calls ${perfTracker.aiCallCount} | yields ${perfTracker.schedulerSliceYields})`}
        </div>
        <div className="ui-debug-metrics-grid">
          <StatChip label="Entities" value={state.entities.length} />
          <StatChip label="Fields" value={activeFields} />
          <StatChip label="Hover Δ" value={perfTracker.hoverTileChanges} />
          <StatChip label="Events" value={recentEvents.length} />
        </div>
      </div>

      <div className="ui-debug-filters">
        <div className="ui-debug-toolbar">
          <div className="ui-debug-picker-grow">
            <TextInput
              type="search"
              value={searchQuery}
              onInput={setSearchQuery}
              placeholder="Filter event trace by ID, tag, or message..."
              ariaLabel="Filter event trace"
            />
          </div>
          <Badge tone="info">{`${filteredEvents.length} / ${recentEvents.length}`}</Badge>
        </div>

        <div className="ui-debug-filter-pills" role="group" aria-label="Filter events by GameEventType">
          <Chip active={selectedType === 'all'} onClick={() => setSelectedType('all')}>
            {`All (${recentEvents.length})`}
          </Chip>
          {ALL_GAME_EVENT_TYPES.map((eventType) => {
            const count = countsByType.get(eventType) ?? 0;
            return (
              <Chip key={eventType} active={selectedType === eventType} onClick={() => setSelectedType(eventType)}>
                {`${eventType} (${count})`}
              </Chip>
            );
          })}
        </div>
      </div>

      <div className="ui-debug-events" aria-label="Recent game event trace">
        {filteredEvents.length === 0 ? (
          <div className="ui-debug-subline">No buffered events match the active filter.</div>
        ) : (
          filteredEvents.map((event, idx) => {
            if (event.type === GameEventType.DebugTriggerTrace) {
              const trace = event as DebugTriggerTraceEvent;
              return (
                <div key={`evt_${idx}`} className="ui-debug-event" data-kind="trigger">
                  <div>{`TRIGGER [${trace.triggerId}] executed`}</div>
                  <div className="ui-debug-event-detail">{`↳ Caused by: ${trace.triggeringEvent.type}`}</div>
                  <div className="ui-debug-event-success">{`↳ Fired: [${trace.executedConsequences.join(', ')}]`}</div>
                </div>
              );
            }
            if (event.type === GameEventType.ReactionResolved) {
              const trace = event as ReactionResolvedEvent;
              return (
                <div key={`evt_${idx}`} className="ui-debug-event" data-kind="reaction">
                  <div>{`REACTION [${trace.reactionId}] resolved`}</div>
                  <div className="ui-debug-event-detail">{`↳ Match: ${trace.whyMatched}`}</div>
                  <div className="ui-debug-event-detail">{`↳ Source: ${trace.sourceId} | Target: ${JSON.stringify(trace.target)}`}</div>
                </div>
              );
            }
            return (
              <div key={`evt_${idx}`} className="ui-debug-event">
                {formatStandardEvent(event)}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
