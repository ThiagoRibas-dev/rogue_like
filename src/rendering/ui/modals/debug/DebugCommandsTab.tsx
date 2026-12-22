import type { JSX } from 'preact';
import {
  DEBUG_COMMAND_CATEGORY_LABELS,
  DEBUG_COMMAND_REGISTRY,
  type DebugCommandCategory
} from '../../../../core/debug_command_registry.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { DebugCommandCard } from './DebugCommandCard.tsx';

const COMMAND_TAB_CATEGORIES: ReadonlyArray<DebugCommandCategory> = ['world', 'spawners', 'time', 'actor'];

/** Props for `<DebugCommandsTab />`. */
export interface DebugCommandsTabProps {
  readonly state: Readonly<GameState>;
  readonly playerId: EntityId;
  readonly focusedCommandId?: string | undefined;
}

/** Tabbed grid of self-discovered Dev Console command cards grouped by category. */
export function DebugCommandsTab({ state, playerId, focusedCommandId }: DebugCommandsTabProps): JSX.Element {
  return (
    <div className="ui-debug-stack">
      {COMMAND_TAB_CATEGORIES.map((category) => {
        const descriptors = DEBUG_COMMAND_REGISTRY.filter((d) => d.tab === 'commands' && d.category === category);
        if (descriptors.length === 0) return null;
        return (
          <div key={category} className="ui-debug-command-group">
            <div className="ui-debug-section-title">{DEBUG_COMMAND_CATEGORY_LABELS[category]}</div>
            <div className="ui-debug-command-grid">
              {descriptors.map((desc) => (
                <DebugCommandCard
                  key={desc.id}
                  descriptor={desc}
                  state={state}
                  playerId={playerId}
                  focused={focusedCommandId === desc.id}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
