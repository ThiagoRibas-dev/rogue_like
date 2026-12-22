import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { createToggleDebugAction } from '../../../actions/core.actions.ts';
import { DEBUG_COMMAND_REGISTRY } from '../../../core/debug_command_registry.ts';
import { getPlayerEntityId } from '../../../core/ecs/ecs_core.ts';
import { queuePlayerIntent } from '../../../core/game-loop.ts';
import { PresentationDomain } from '../../../core/presentation_queue.ts';
import { readCalendarContext } from '../../../systems/world_clock.system.ts';
import { UIMode } from '../../../types/game-state.types.ts';
import { uiStore, useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { Badge } from '../primitives/DataDisplay.tsx';
import { ModalShell } from '../primitives/ModalShell.tsx';
import { type TabItem, Tabs } from '../primitives/Tabs.tsx';
import { DebugActorInspectorTab } from './debug/DebugActorInspectorTab.tsx';
import { DebugCommandsTab } from './debug/DebugCommandsTab.tsx';
import { DebugSocialTab } from './debug/DebugSocialTab.tsx';
import { DebugTelemetryTab } from './debug/DebugTelemetryTab.tsx';

type DebugConsoleTabId = 'telemetry' | 'commands' | 'inspector' | 'social';

/**
 * Self-discovering, tabbed Developer Debug Console (`M228`).
 * Hosts telemetry/event filters, schema-driven command cards, generic ECS inspection, and social/world state.
 */
export function DebugOverlay(): JSX.Element | null {
  const state = useUiSelector((s) => s.gameState);
  const debugVer = useUiSelector((s) => s.domainVersions[PresentationDomain.Debug]);
  const focusRequest = useUiSelector((s) => s.debugConsoleFocus);
  void debugVer;

  const [tabState, setTabState] = useState<DebugConsoleTabId>('telemetry');
  const [focusedCommandId, setFocusedCommandId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!focusRequest) return;
    setTabState(focusRequest.tab);
    setFocusedCommandId(focusRequest.commandId);
    uiStore.clearDebugConsoleFocus();
  }, [focusRequest]);

  if (!state || state.uiMode !== UIMode.Debug) return null;

  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) return null;

  const activeTab: DebugConsoleTabId = focusRequest?.tab ?? tabState;
  const activeFocusedCmd = focusRequest?.commandId ?? focusedCommandId;
  const calendar = readCalendarContext(state);

  const tabs: TabItem[] = [
    {
      id: 'telemetry',
      label: 'Telemetry & Events',
      badge: <Badge tone="neutral">{Math.min(100, state.events.length)}</Badge>
    },
    {
      id: 'commands',
      label: 'Commands',
      badge: <Badge tone="info">{DEBUG_COMMAND_REGISTRY.filter((d) => d.tab === 'commands').length}</Badge>
    },
    { id: 'inspector', label: 'Actor & ECS Inspector', badge: <Badge tone="neutral">{state.entities.length}</Badge> },
    {
      id: 'social',
      label: 'World Social & Crime',
      badge: (
        <Badge tone="neutral">
          {Object.keys(state.bounties ?? {}).length + Object.keys(state.socialSecrets ?? {}).length}
        </Badge>
      )
    }
  ];

  const handleClose = (): void => {
    queuePlayerIntent(createToggleDebugAction(playerId));
  };

  return (
    <ModalShell
      title="Developer Debug Console"
      subtitle="Telemetry, schema-driven commands, live ECS inspection, and world social state"
      size="xl"
      onClose={handleClose}
      footer={
        <div className="ui-debug-header-meta">
          <Badge tone="neutral">{`Area: ${state.currentAreaId}`}</Badge>
          <Badge tone="neutral">{`Turn: ${state.globalTurn}`}</Badge>
          <Badge tone="neutral">{`Day ${calendar.clock.day} ${calendar.clock.phaseId} (${calendar.seasonal.season})`}</Badge>
          <Button variant="primary" size="sm" onClick={handleClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="ui-debug-stack">
        <Tabs
          tabs={tabs}
          activeTabId={activeTab}
          onSelectTab={(id) => {
            setTabState(id as DebugConsoleTabId);
            setFocusedCommandId(undefined);
          }}
          ariaLabel="Developer debug console tabs"
        />

        {activeTab === 'telemetry' ? <DebugTelemetryTab state={state} /> : null}
        {activeTab === 'commands' ? (
          <DebugCommandsTab state={state} playerId={playerId} focusedCommandId={activeFocusedCmd} />
        ) : null}
        {activeTab === 'inspector' ? <DebugActorInspectorTab state={state} playerId={playerId} /> : null}
        {activeTab === 'social' ? (
          <DebugSocialTab state={state} playerId={playerId} focusedCommandId={activeFocusedCmd} />
        ) : null}
      </div>
    </ModalShell>
  );
}
