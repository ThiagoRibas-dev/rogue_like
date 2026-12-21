import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createApplyAction } from '../../../actions/interaction.actions.ts';
import {
  resolveVerbPresentation,
  VERB_CATEGORY_LABELS,
  VERB_CATEGORY_ORDER,
  type VerbCategory,
  type VerbLabelLookupSources
} from '../../../constants/verbs.constants.ts';
import { getPlayerEntityId } from '../../../core/ecs/ecs_core.ts';
import { queuePlayerIntent, setGameState } from '../../../core/game-loop.ts';
import { getHoverState, setContextMenuAnchor } from '../../../core/hover_state.ts';
import { markAllDomainsDirty } from '../../../core/presentation_queue.ts';
import { UIMode } from '../../../types/game-state.types.ts';
import type { VerbOption } from '../../../types/intents/interaction.intents.ts';
import { scoreFuzzyTextMatch } from '../../../utils/fuzzy_match.ts';
import { resolveEntityDisplayName } from '../../inspect_tooltip.ts';
import { useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { useFocusTrap } from '../primitives/focus_hooks.ts';
import { Keycap } from '../primitives/Keycap.tsx';

const POPOVER_WIDTH_PX = 272;
const POPOVER_HEIGHT_PX = 380;
const VIEWPORT_PAD_PX = 12;
const MAX_NUMERIC_QUICK_PICK = 9;

interface VerbRenderEntry {
  readonly option: VerbOption;
  readonly label: string;
  readonly category: VerbCategory;
  readonly order: number;
  readonly flatIndex: number;
}

interface VerbCategoryGroup {
  readonly category: VerbCategory;
  readonly title: string;
  readonly items: ReadonlyArray<VerbRenderEntry>;
}

/**
 * Computes a deterministic fuzzy match score for an interaction verb label against `query`,
 * returning `null` if the characters of `query` do not appear in order inside `verb`.
 */
export function scoreFuzzyVerbMatch(query: string, verb: string): number | null {
  return scoreFuzzyTextMatch(query, verb);
}

/**
 * Filters a target's verb options strictly to valid applicable actions and ranks them
 * against a fuzzy search query string across both raw verb ID and human display label.
 */
export function filterFuzzyVerbOptions(
  options: ReadonlyArray<VerbOption>,
  query: string,
  lookupSources?: VerbLabelLookupSources
): ReadonlyArray<VerbOption> {
  const validOnly = options.filter((opt) => opt.valid);
  const trimmed = query.trim();
  if (trimmed.length === 0) return validOnly;

  const scored: Array<{ readonly option: VerbOption; readonly score: number; readonly index: number }> = [];
  for (let i = 0; i < validOnly.length; i++) {
    const option = validOnly[i]!;
    const idScore = scoreFuzzyVerbMatch(trimmed, option.verb);
    const label = resolveVerbPresentation(option.verb, lookupSources).label;
    const labelScore = scoreFuzzyVerbMatch(trimmed, label);
    const best = idScore !== null && labelScore !== null ? Math.max(idScore, labelScore) : (labelScore ?? idScore);
    if (best !== null) {
      scored.push({ option, score: best, index: i });
    }
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  return scored.map((entry) => entry.option);
}

function buildGroupedEntries(
  validOptions: ReadonlyArray<VerbOption>,
  lookupSources: VerbLabelLookupSources | undefined,
  isSearching: boolean
): { readonly groups: ReadonlyArray<VerbCategoryGroup>; readonly flat: ReadonlyArray<VerbRenderEntry> } {
  const withMeta = validOptions.map((option) => {
    const meta = resolveVerbPresentation(option.verb, lookupSources);
    return { option, label: meta.label, category: meta.category, order: meta.order };
  });

  if (isSearching) {
    const flat: VerbRenderEntry[] = withMeta.map((entry, idx) => ({ ...entry, flatIndex: idx }));
    return {
      groups: flat.length > 0 ? [{ category: 'world', title: 'Matching Actions', items: flat }] : [],
      flat
    };
  }

  const byCategory = new Map<VerbCategory, Array<Omit<VerbRenderEntry, 'flatIndex'>>>();
  for (const item of withMeta) {
    const list = byCategory.get(item.category);
    if (list) {
      list.push(item);
    } else {
      byCategory.set(item.category, [item]);
    }
  }

  const groups: VerbCategoryGroup[] = [];
  const flat: VerbRenderEntry[] = [];
  for (const category of VERB_CATEGORY_ORDER) {
    const bucket = byCategory.get(category);
    if (!bucket || bucket.length === 0) continue;
    const items: VerbRenderEntry[] = bucket.map((entry) => {
      const renderEntry: VerbRenderEntry = { ...entry, flatIndex: flat.length };
      flat.push(renderEntry);
      return renderEntry;
    });
    groups.push({ category, title: VERB_CATEGORY_LABELS[category], items });
  }
  return { groups, flat };
}

/**
 * Context Interaction Verb Popover rendering valid-only actions grouped by category
 * with human-readable labels, `1–9` numeric quick-pick badges, list-first keyboard focus
 * (`/` or letter jumps to fuzzy search), Arrow Up/Down navigation, and Escape dismissal.
 */
export function VerbMenuPopover(): JSX.Element | null {
  const gameState = useUiSelector((s) => s.gameState);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  const isOpen = gameState?.uiMode === UIMode.VerbMenu && Boolean(gameState.verbMenu);
  const verbMenuTarget = gameState?.verbMenu?.target;
  useFocusTrap(popoverRef, isOpen, { restoreFocus: true, initialFocusRef: listRef });

  const lookupSources: VerbLabelLookupSources | undefined = gameState?.campaign;
  const isSearching = searchQuery.trim().length > 0;

  const validOptions = useMemo(
    () =>
      gameState?.verbMenu ? filterFuzzyVerbOptions(gameState.verbMenu.verbOptions, searchQuery, lookupSources) : [],
    [gameState?.verbMenu, searchQuery, lookupSources]
  );

  const { groups, flat } = useMemo(
    () => buildGroupedEntries(validOptions, lookupSources, isSearching),
    [validOptions, lookupSources, isSearching]
  );

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setSelectedIndex(0);
    // Focus the list container first so bare 1–9 quick-picks, arrows, and Enter work immediately.
    listRef.current?.focus();
    const frameId = requestAnimationFrame(() => {
      listRef.current?.focus();
    });
    return (): void => cancelAnimationFrame(frameId);
  }, [isOpen, verbMenuTarget]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [searchQuery]);

  const highlightedIndex = flat.length > 0 ? Math.max(0, Math.min(selectedIndex, flat.length - 1)) : -1;

  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) return;
    const highlighted = listRef.current?.querySelector<HTMLElement>('[data-highlighted="true"]');
    highlighted?.scrollIntoView?.({ block: 'nearest' });
  }, [highlightedIndex, isOpen]);

  const closeMenu = (): void => {
    if (!gameState) return;
    setContextMenuAnchor(null);
    setGameState({ ...gameState, uiMode: UIMode.Game, verbMenu: undefined });
    markAllDomainsDirty();
  };

  const executeOption = (option: VerbOption | undefined): void => {
    if (!gameState?.verbMenu || !option?.valid) return;
    const playerEntityId = getPlayerEntityId(gameState);
    if (playerEntityId === undefined) return;
    const { target, toolEntityId } = gameState.verbMenu;
    setContextMenuAnchor(null);
    setGameState({ ...gameState, uiMode: UIMode.Game, verbMenu: undefined });
    queuePlayerIntent(createApplyAction(playerEntityId, option.verb, target, toolEntityId));
    markAllDomainsDirty();
  };

  const handleNavigationKeyDown = (event: KeyboardEvent): void => {
    const searchFocused = typeof document !== 'undefined' && document.activeElement === searchInputRef.current;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (searchQuery.length > 0) {
        setSearchQuery('');
        listRef.current?.focus();
        return;
      }
      closeMenu();
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      if (flat.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % flat.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (flat.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + flat.length) % flat.length);
      }
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (highlightedIndex >= 0) {
        executeOption(flat[highlightedIndex]?.option);
      }
      return;
    }

    if (!searchFocused && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const digit = Number.parseInt(event.key, 10);
      if (digit >= 1 && digit <= MAX_NUMERIC_QUICK_PICK && digit <= flat.length) {
        event.preventDefault();
        event.stopPropagation();
        executeOption(flat[digit - 1]?.option);
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        event.stopPropagation();
        searchInputRef.current?.focus();
        return;
      }

      if (event.key.length === 1 && /[a-zA-Z]/.test(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        setSearchQuery((prev) => prev + event.key);
        searchInputRef.current?.focus();
      }
    }
  };

  if (!isOpen || !gameState?.verbMenu) {
    return null;
  }

  const { target } = gameState.verbMenu;
  let targetName = 'Target';
  if (target.type === 'entity') targetName = resolveEntityDisplayName(gameState, target.entityId);
  else if (target.type === 'item') targetName = resolveEntityDisplayName(gameState, target.itemEntityId);
  else if (target.type === 'tile') targetName = `Tile (${target.x}, ${target.y})`;
  else if (target.type === 'self') targetName = 'Self Actions';

  const anchor = getHoverState().contextMenuAnchor;
  const posStyle: Record<string, string> =
    anchor !== null
      ? {
          left: `${Math.max(VIEWPORT_PAD_PX, Math.min(window.innerWidth - POPOVER_WIDTH_PX - VIEWPORT_PAD_PX, anchor.x + 8))}px`,
          top: `${Math.max(VIEWPORT_PAD_PX, Math.min(window.innerHeight - POPOVER_HEIGHT_PX - VIEWPORT_PAD_PX, anchor.y + 8))}px`
        }
      : {
          left: '50%',
          top: '50%',
          transform: 'translate(-50%, -50%)'
        };

  return (
    <div
      ref={popoverRef}
      className="ui-verb-popover"
      style={posStyle}
      role="dialog"
      aria-label={`Actions for ${targetName}`}
      onKeyDown={handleNavigationKeyDown}
    >
      <div className="ui-verb-popover__header">{targetName}</div>
      <div className="ui-verb-popover__search-wrap">
        <input
          ref={searchInputRef}
          type="text"
          className="ui-input ui-verb-popover__search"
          value={searchQuery}
          placeholder="Press / or type to filter..."
          aria-label="Filter interaction actions"
          onInput={(e): void => setSearchQuery(e.currentTarget.value)}
        />
      </div>
      <div ref={listRef} className="ui-verb-popover__list" role="listbox" aria-label="Available actions" tabIndex={-1}>
        {flat.length === 0 ? (
          <div className="ui-field__hint" style={{ padding: '8px' }}>
            {isSearching ? 'No matching actions' : 'No actions available'}
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.category} role="group" aria-label={group.title}>
              <div
                className="ui-field__hint"
                style={{
                  padding: '4px 8px 2px',
                  fontSize: '10px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  opacity: 0.78
                }}
              >
                {group.title}
              </div>
              {group.items.map((entry) => {
                const isHighlighted = entry.flatIndex === highlightedIndex;
                const quickKey = entry.flatIndex < MAX_NUMERIC_QUICK_PICK ? String(entry.flatIndex + 1) : undefined;
                return (
                  <button
                    key={entry.option.verb}
                    type="button"
                    role="option"
                    aria-selected={isHighlighted}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                    data-verb={entry.option.verb}
                    className="ui-verb-popover__item"
                    tabIndex={-1}
                    onMouseEnter={(): void => setSelectedIndex(entry.flatIndex)}
                    onClick={(): void => executeOption(entry.option)}
                  >
                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        gap: '8px'
                      }}
                    >
                      <span>{entry.label}</span>
                      {quickKey !== undefined ? <Keycap fallbackLabel={quickKey} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
      <div className="ui-verb-popover__footer">
        <Button variant="ghost" size="sm" tabIndex={-1} onClick={closeMenu}>
          Cancel <Keycap commandId="system.escape_or_pause" fallbackLabel="Esc" />
        </Button>
      </div>
    </div>
  );
}
