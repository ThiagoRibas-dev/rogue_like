import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import {
  createDebugDespawnEntityAction,
  createDebugGrantCurrencyAction,
  createDebugGrantXpAction,
  createDebugHealAndRestoreAction,
  createDebugManageStatusAction,
  createDebugPromoteAction,
  createDebugResetNeedsMoodAction
} from '../../../../actions/debug.actions.ts';
import { getComponent } from '../../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../../../core/ecs/ecs_spatial.ts';
import { getGameState, queuePlayerIntent } from '../../../../core/game-loop.ts';
import { getRuleset } from '../../../../rulesets/registry.ts';
import { ComponentType, type FieldComponent } from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { Accordion } from '../../primitives/Accordion.tsx';
import { Button } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { toastService } from '../../primitives/dialog_service.ts';
import type { SelectOption } from '../../primitives/FormControls.tsx';
import { SearchableCombobox } from '../../primitives/SearchableCombobox.tsx';
import { DebugActorContextSummary, DebugActorDiagnosticsPanel } from './DebugActorSummaries.tsx';

const DEBUG_WARNING_PATTERN =
  /failed|refus|unknown|could not|invalid|no walkable|no campaign|missing|not found|cannot/i;
const QUICK_ACTION_GRANT_AMOUNT = 1000;

function getCursorCoords(state: Readonly<GameState>): { x: number; y: number; z: number } | null {
  if (state.inspectMode?.active) {
    return { x: state.inspectMode.x, y: state.inspectMode.y, z: state.inspectMode.z ?? 0 };
  }
  if (state.targetingMode?.active) {
    return { x: state.targetingMode.x, y: state.targetingMode.y, z: state.targetingMode.z ?? 0 };
  }
  return null;
}

/** Props for `<DebugActorInspectorTab />`. */
export interface DebugActorInspectorTabProps {
  readonly state: Readonly<GameState>;
  readonly playerId: EntityId;
}

/** Generic live ECS inspector with quick actor actions and optional ruleset diagnostics/provenance. */
export function DebugActorInspectorTab({ state, playerId }: DebugActorInspectorTabProps): JSX.Element {
  const cursor = getCursorCoords(state);
  const cursorEntities = useMemo(
    () => (cursor ? getEntitiesAtPosition(state, cursor.x, cursor.y, cursor.z) : []),
    [state, cursor]
  );

  const [selectedId, setSelectedId] = useState<EntityId>(() => {
    const firstCursorActor = cursorEntities.find((id) => getComponent(state, id, ComponentType.Actor) !== undefined);
    return firstCursorActor ?? cursorEntities[0] ?? playerId;
  });

  const activeId: EntityId = state.entities.includes(selectedId) ? selectedId : playerId;
  const entityOptions = useMemo<SelectOption[]>(
    () =>
      state.entities.map((id) => {
        const tag = id === playerId ? ' [PLAYER]' : '';
        return { value: String(id), label: `#${id} ${resolveEntityDisplayName(state, id, `Entity #${id}`)}${tag}` };
      }),
    [state, playerId]
  );

  const compMap = state.components.get(activeId) ?? {};
  const componentKeys = Object.keys(compMap).sort((a, b) => a.localeCompare(b));
  const fieldsAtCursor = cursor
    ? (cursorEntities
        .map((id) => getComponent(state, id, ComponentType.Field) as FieldComponent | undefined)
        .filter(Boolean) as FieldComponent[])
    : [];

  const ruleset = getRuleset(state.campaign.manifest.rulesetId);
  const diagnostics = ruleset.getDebugActorDiagnostics ? ruleset.getDebugActorDiagnostics(state, activeId) : null;

  const fire = (label: string, fn: () => void, resetSelectionAfter = false): void => {
    let prevLastMsg: { readonly text: string } | undefined;
    try {
      const msgs = getGameState().messages;
      prevLastMsg = msgs[msgs.length - 1];
    } catch {
      prevLastMsg = undefined;
    }
    fn();
    try {
      const nextState = getGameState();
      if (resetSelectionAfter && !nextState.entities.includes(activeId)) {
        setSelectedId(playerId);
      }
      const latestMsg = nextState.messages[nextState.messages.length - 1];
      if (latestMsg && latestMsg !== prevLastMsg) {
        const clean = latestMsg.text.replace(/^\[DEBUG\]\s*/i, '').trim();
        const tone = DEBUG_WARNING_PATTERN.test(clean) ? 'warning' : 'info';
        toastService.push(`${label} (#${activeId}): ${clean}`, tone);
        return;
      }
    } catch {
      // Fallback when running without global game state initialized
    }
    toastService.push(`${label} (#${activeId})`, 'info');
  };

  return (
    <div className="ui-debug-stack">
      <div className="ui-debug-toolbar">
        <div className="ui-debug-picker-grow">
          <div className="ui-debug-command-card__desc">Inspected Entity</div>
          <SearchableCombobox
            value={String(activeId)}
            options={entityOptions}
            onChange={(val) => {
              const parsed = Number(val);
              if (Number.isInteger(parsed) && state.entities.includes(parsed as EntityId)) {
                setSelectedId(parsed as EntityId);
              }
            }}
            ariaLabel="Select entity to inspect"
            placeholder="Search entity ID or name..."
          />
        </div>
        <Button size="sm" variant="secondary" onClick={() => setSelectedId(playerId)}>
          Player
        </Button>
        {cursorEntities.length > 0 ? (
          <Button size="sm" variant="secondary" onClick={() => setSelectedId(cursorEntities[0]!)}>
            {`Cursor (${cursorEntities[0]})`}
          </Button>
        ) : null}
      </div>

      <div className="ui-debug-action-bar" role="group" aria-label="Quick actor debug actions">
        <Button
          size="sm"
          variant="primary"
          onClick={() =>
            fire('Heal & Restore', () => queuePlayerIntent(createDebugHealAndRestoreAction(playerId, activeId)))
          }
        >
          Heal & Restore
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            fire('+1000 XP', () =>
              queuePlayerIntent(
                createDebugGrantXpAction(playerId, QUICK_ACTION_GRANT_AMOUNT, { targetEntityId: activeId })
              )
            )
          }
        >
          +1000 XP
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            fire('+1000 Currency', () =>
              queuePlayerIntent(
                createDebugGrantCurrencyAction(playerId, QUICK_ACTION_GRANT_AMOUNT, { targetEntityId: activeId })
              )
            )
          }
        >
          +1000 Gold/Units
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            fire('Clear Statuses', () =>
              queuePlayerIntent(createDebugManageStatusAction(playerId, 'clear_all', { targetEntityId: activeId }))
            )
          }
        >
          Clear Statuses
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            fire('Reset Needs', () => queuePlayerIntent(createDebugResetNeedsMoodAction(playerId, activeId)))
          }
        >
          Reset Needs
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={activeId === playerId}
          onClick={() => fire('Promote', () => queuePlayerIntent(createDebugPromoteAction(playerId, activeId)))}
        >
          Promote
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={activeId === playerId}
          onClick={() =>
            fire('Despawn', () => queuePlayerIntent(createDebugDespawnEntityAction(playerId, activeId)), true)
          }
        >
          Despawn
        </Button>
      </div>

      {diagnostics ? <DebugActorDiagnosticsPanel diagnostics={diagnostics} /> : null}
      <DebugActorContextSummary state={state} activeId={activeId} playerId={playerId} />

      {cursor && fieldsAtCursor.length > 0 ? (
        <div className="ui-debug-perf">
          <strong>{`Fields at ${cursor.x},${cursor.y},${cursor.z}:`}</strong>
          {fieldsAtCursor.map((f, idx) => (
            <div key={`fld_${idx}`}>{`[${f.fieldType}] Intensity: ${f.intensity}, Duration: ${f.duration}`}</div>
          ))}
        </div>
      ) : null}

      <div className="ui-debug-stack">
        <div className="ui-debug-section-title">{`Attached ECS Components (${componentKeys.length})`}</div>
        {componentKeys.map((compType) => (
          <Accordion key={compType} title={compType} badge={<Badge tone="neutral">ECS</Badge>}>
            <pre className="ui-debug-tree-json">{JSON.stringify(compMap[compType], null, 2)}</pre>
          </Accordion>
        ))}
      </div>
    </div>
  );
}
