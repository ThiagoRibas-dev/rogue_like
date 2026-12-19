import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  buildCommandPaletteItems,
  type CommandPaletteItem,
  type CommandPaletteItemKind,
  filterCommandPaletteItems,
  type PaletteTabDescriptor
} from '../../../editor/command_palette_index.ts';
import { getRuleset } from '../../../rulesets/registry.ts';
import { VIEW_GROUPS } from '../../editor/editor_config.ts';
import { IconButton } from '../primitives/Button.tsx';
import { Keycap } from '../primitives/Keycap.tsx';
import { dedupeValidationDiagnostics, editorStore, type EditorTabId, useEditorSelector } from './editor_store.ts';

type PaletteFilter = 'all' | CommandPaletteItemKind;

const PALETTE_FILTERS: ReadonlyArray<{ readonly id: PaletteFilter; readonly label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'workbench', label: 'Workbenches' },
  { id: 'record', label: 'Records' },
  { id: 'category', label: 'Categories' },
  { id: 'tag', label: 'Tags' },
  { id: 'issue', label: 'Issues' }
];

const KIND_LABELS: Readonly<Record<CommandPaletteItemKind, string>> = {
  workbench: 'Workbench',
  category: 'Category',
  record: 'Record',
  tag: 'Tag',
  issue: 'Issue'
};

/**
 * Global `Ctrl+K` Command Palette providing instant fuzzy keyboard navigation across
 * Workbenches, all 53 schema categories, individual record IDs/names, tags, and validation issues.
 */
export function CommandPaletteModal(): JSX.Element | null {
  const isOpen = useEditorSelector((s) => s.commandPaletteOpen);
  const controller = useEditorSelector((s) => s.controller);
  const errors = useEditorSelector((s) => s.errors);
  const deepReport = useEditorSelector((s) => s.deepReport);
  const docVersion = useEditorSelector((s) => s.documentVersion);
  void docVersion;

  const [query, setQuery] = useState<string>('');
  const [filterKind, setFilterKind] = useState<PaletteFilter>('all');
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef<boolean>(isOpen);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setQuery('');
      setFilterKind('all');
      setSelectedIndex(0);
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  const doc = controller?.getDocument();
  const dedupedIssues = useMemo(() => dedupeValidationDiagnostics(errors, deepReport), [errors, deepReport]);

  const allItems = useMemo(() => {
    if (!doc || !isOpen) return [];
    const activeGroups = getRuleset(doc.manifest?.rulesetId).getEditorViewGroups(VIEW_GROUPS);
    const tabs: PaletteTabDescriptor[] = [];
    for (const group of activeGroups) {
      for (const tab of group.tabs) {
        tabs.push({
          id: tab.id,
          label: tab.label,
          groupLabel: group.label,
          isWorkbench: group.id === 'workbenches'
        });
      }
    }
    return buildCommandPaletteItems(doc, dedupedIssues, tabs);
  }, [doc, dedupedIssues, isOpen]);

  const results = useMemo(() => filterCommandPaletteItems(allItems, query, filterKind), [allItems, query, filterKind]);

  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, filterKind]);

  useEffect(() => {
    if (!isOpen) return;
    const selectedEl = listRef.current?.querySelector<HTMLElement>('.ui-editor-palette__item.is-selected');
    selectedEl?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedIndex, isOpen]);

  if (!isOpen || !controller) return null;

  const executeItem = (item: CommandPaletteItem): void => {
    editorStore.setCommandPaletteOpen(false);
    switch (item.action.type) {
      case 'select_tab':
        editorStore.selectTab(item.action.tabId as EditorTabId);
        return;
      case 'navigate_path':
        editorStore.navigateToPath(item.action.path);
        return;
      case 'where_used':
        editorStore.setWhereUsedTarget({ kind: item.action.kind, id: item.action.id });
        return;
    }
  };

  const handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      editorStore.setCommandPaletteOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % results.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[selectedIndex];
      if (target) executeItem(target);
    }
  };

  return (
    <div
      className="ui-editor-palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Campaign Editor Command Palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) editorStore.setCommandPaletteOpen(false);
      }}
    >
      <div className="ui-editor-palette" onKeyDown={handleKeyDown}>
        <div className="ui-editor-palette__input-row">
          <input
            ref={inputRef}
            type="search"
            className="ui-input ui-editor-palette__input"
            value={query}
            placeholder="Jump to workbench, category, record ID, tag, or validation issue..."
            aria-label="Search campaign editor"
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          />
          <Keycap fallbackLabel="Esc" />
          <IconButton ariaLabel="Close command palette" onClick={() => editorStore.setCommandPaletteOpen(false)}>
            ✕
          </IconButton>
        </div>

        <div className="ui-editor-palette__filters">
          <div className="ui-editor-segmented" role="tablist" aria-label="Filter command palette results">
            {PALETTE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filterKind === f.id}
                className={`ui-editor-segmented__btn${filterKind === f.id ? ' is-active' : ''}`}
                onClick={() => setFilterKind(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <span className="ui-editor-palette__count ui-tabular">
            {results.length} result{results.length === 1 ? '' : 's'}
          </span>
        </div>

        <ul ref={listRef} className="ui-editor-palette__list" role="listbox" aria-label="Command palette matches">
          {results.length === 0 ? (
            <li className="ui-editor-palette__empty">No matching workbenches, records, tags, or issues.</li>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <li key={item.id} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    className={`ui-editor-palette__item ${isSelected ? 'is-selected' : ''} ${
                      item.severity ? `is-${item.severity}` : ''
                    }`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => executeItem(item)}
                  >
                    <span className="ui-editor-palette__item-title">{item.title}</span>
                    <span className="ui-editor-palette__item-meta">
                      {KIND_LABELS[item.kind]} · {item.subtitle}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
