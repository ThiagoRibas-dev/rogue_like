import type { JSX } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import { buildDefaultCampaignRecord } from '../../../editor/default_record_builder.ts';
import { validateEditorRecordId } from '../../../editor/editor_id_validation.ts';
import { buildReferenceIndex, queryUsages } from '../../../editor/reference_index.ts';
import { splitPath } from '../../../editor/validation_path.ts';
import { getRuleset } from '../../../rulesets/registry.ts';
import type { CampaignData } from '../../../types/campaign.types.ts';
import { VIEW_GROUPS } from '../../editor/editor_config.ts';
import { Button, IconButton } from '../primitives/Button.tsx';
import { Badge } from '../primitives/DataDisplay.tsx';
import { TextInput } from '../primitives/FormControls.tsx';
import { dialogService } from '../primitives/dialog_service.ts';
import { useRovingFocus } from '../primitives/focus_hooks.ts';
import {
  dedupeValidationDiagnostics,
  editorStore,
  escapeJsonPointerSegment,
  resolveCategoryReferenceKind,
  useEditorSelector
} from './editor_store.ts';

type SidebarSortMode = 'id' | 'name';

const MAX_DELETE_PREVIEW_PATHS = 5;

function getRecordDisplayLabel(key: string, rawItem: unknown): string {
  const itemObj =
    rawItem && typeof rawItem === 'object' && !Array.isArray(rawItem) ? (rawItem as Record<string, unknown>) : null;
  return (
    (typeof itemObj?.name === 'string' && itemObj.name) ||
    (typeof itemObj?.title === 'string' && itemObj.title) ||
    (typeof itemObj?.label === 'string' && itemObj.label) ||
    key
  );
}

/**
 * Collapsible, resizable Campaign Editor dictionary sidebar with record counts,
 * ID/Name sorting, per-item validation badges, namespaced ID support (`:`),
 * reference-checked delete warnings, drag-and-drop linking, and Where-Used triggers.
 */
export function EditorSidebar(): JSX.Element | null {
  const controller = useEditorSelector((s) => s.controller);
  const activeGroupId = useEditorSelector((s) => s.activeGroupId);
  const activeTabId = useEditorSelector((s) => s.activeTabId);
  const activeItemId = useEditorSelector((s) => s.activeItemId);
  const searchFilter = useEditorSelector((s) => s.searchFilter);
  const sidebarWidth = useEditorSelector((s) => s.sidebarWidth);
  const sidebarCollapsed = useEditorSelector((s) => s.sidebarCollapsed);
  const errors = useEditorSelector((s) => s.errors);
  const deepReport = useEditorSelector((s) => s.deepReport);
  const docVersion = useEditorSelector((s) => s.documentVersion);
  void docVersion;

  const [sortMode, setSortMode] = useState<SidebarSortMode>('id');
  const listRef = useRef<HTMLDivElement>(null);

  const doc = controller?.getDocument();
  const activeGroups = doc ? getRuleset(doc.manifest?.rulesetId).getEditorViewGroups(VIEW_GROUPS) : [];
  const group = activeGroups.find((g) => g.id === activeGroupId);
  const tab = group?.tabs.find((t) => t.id === activeTabId);
  const isVisible = Boolean(
    controller && activeGroupId && activeTabId && tab?.panelType === 'dictionary' && !sidebarCollapsed
  );

  const categoryKey = (tab?.id ?? 'entities') as keyof CampaignData;
  const rawDict = isVisible && doc ? (doc[categoryKey] as Record<string, unknown> | undefined) : undefined;
  const dict = rawDict ?? {};
  const allKeys = Object.keys(dict);
  const term = searchFilter.trim().toLowerCase();

  const issueCountsByRecord = useMemo(() => {
    const counts = new Map<string, { errors: number; warnings: number }>();
    if (!isVisible) return counts;
    const issues = dedupeValidationDiagnostics(errors, deepReport);
    for (const issue of issues) {
      const segs = splitPath(issue.path);
      if (segs[0] !== categoryKey || !segs[1]) continue;
      const entry = counts.get(segs[1]) ?? { errors: 0, warnings: 0 };
      if (issue.severity === 'error') {
        entry.errors += 1;
      } else {
        entry.warnings += 1;
      }
      counts.set(segs[1], entry);
    }
    return counts;
  }, [isVisible, errors, deepReport, categoryKey]);

  const keys = isVisible
    ? allKeys
        .filter((key) => {
          if (!term) return true;
          const label = getRecordDisplayLabel(key, dict[key]).toLowerCase();
          return key.toLowerCase().includes(term) || label.includes(term);
        })
        .sort((a, b) => {
          if (sortMode === 'name') {
            const labelCmp = getRecordDisplayLabel(a, dict[a]).localeCompare(getRecordDisplayLabel(b, dict[b]));
            if (labelCmp !== 0) return labelCmp;
          }
          return a.localeCompare(b);
        })
    : [];

  const selectedIndex = activeItemId ? Math.max(0, keys.indexOf(activeItemId)) : 0;
  const roving = useRovingFocus({
    count: keys.length,
    orientation: 'vertical',
    controlledIndex: activeItemId && keys.includes(activeItemId) ? selectedIndex : undefined,
    onIndexChange: (idx) => {
      const targetKey = keys[idx];
      if (!targetKey) return;
      editorStore.selectItem(targetKey);
      const optionBtns = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]');
      optionBtns?.[idx]?.focus();
    },
    onActivate: (idx) => {
      const targetKey = keys[idx];
      if (targetKey) editorStore.selectItem(targetKey);
    }
  });

  if (!controller || !tab || !isVisible || !doc) {
    return null;
  }

  const refKind = resolveCategoryReferenceKind(categoryKey);

  const handleAdd = async (): Promise<void> => {
    const newId = await dialogService.prompt({
      title: `New ${tab.label} Entry`,
      placeholder: 'Enter a unique ID (e.g. iron_sword or role:guard)',
      confirmLabel: 'Create',
      validator: (val) => validateEditorRecordId(val, Object.keys(dict))
    });
    if (!newId) return;
    const cleanId = newId.trim();
    const entry = buildDefaultCampaignRecord(categoryKey, cleanId);
    if (rawDict === undefined) {
      controller.applyOperations([{ op: 'add', path: `/${categoryKey}`, value: { [cleanId]: entry } }]);
    } else {
      controller.applyOperations([
        { op: 'add', path: `/${categoryKey}/${escapeJsonPointerSegment(cleanId)}`, value: entry }
      ]);
    }
    editorStore.selectItem(cleanId);
  };

  const handleDuplicate = async (key: string): Promise<void> => {
    const newId = await dialogService.prompt({
      title: `Duplicate "${key}"`,
      defaultValue: `${key}_copy`,
      placeholder: 'Enter a unique ID',
      confirmLabel: 'Duplicate',
      validator: (val) => validateEditorRecordId(val, Object.keys(dict))
    });
    if (!newId) return;
    const cleanId = newId.trim();
    const copy = JSON.parse(JSON.stringify(dict[key])) as unknown;
    if (copy && typeof copy === 'object' && !Array.isArray(copy)) {
      const rec = copy as Record<string, unknown>;
      if ('id' in rec) rec.id = cleanId;
      if (typeof rec.name === 'string') rec.name = `${rec.name} (Copy)`;
      if (typeof rec.title === 'string') rec.title = `${rec.title} (Copy)`;
    }
    controller.applyOperations([
      { op: 'add', path: `/${categoryKey}/${escapeJsonPointerSegment(cleanId)}`, value: copy }
    ]);
    editorStore.selectItem(cleanId);
  };

  const handleDelete = async (key: string): Promise<void> => {
    const index = buildReferenceIndex(doc);
    const usages = queryUsages(index, refKind, key);

    let title = 'Delete Entry';
    let message = `Are you sure you want to delete "${key}" from ${tab.label}?`;
    let confirmLabel = 'Delete';

    if (usages.length > 0) {
      const preview = usages
        .slice(0, MAX_DELETE_PREVIEW_PATHS)
        .map((u) => `- ${u.sourcePath}`)
        .join('\n');
      const remainder =
        usages.length > MAX_DELETE_PREVIEW_PATHS ? `\n...and ${usages.length - MAX_DELETE_PREVIEW_PATHS} more.` : '';
      title = `Delete "${key}"? (${usages.length} reference${usages.length === 1 ? '' : 's'})`;
      message = `"${key}" is referenced in ${usages.length} location(s):\n${preview}${remainder}\n\nDeleting it will leave broken references.`;
      confirmLabel = 'Delete Anyway';
    }

    const confirmed = await dialogService.confirm({
      title,
      message,
      confirmLabel,
      danger: true
    });
    if (!confirmed) return;
    controller.applyOperations([{ op: 'remove', path: `/${categoryKey}/${escapeJsonPointerSegment(key)}` }]);
    if (activeItemId === key) {
      editorStore.selectItem(null);
    }
  };

  return (
    <aside className="ui-editor-sidebar" style={{ width: `${sidebarWidth}px` }} aria-label={`${tab.label} Entries`}>
      <div className="ui-editor-sidebar__header">
        <TextInput
          type="search"
          value={searchFilter}
          placeholder={`Filter ${tab.label}...`}
          ariaLabel={`Filter ${tab.label}`}
          onInput={(val) => editorStore.setSearchFilter(val)}
        />
        <Button size="sm" variant="primary" onClick={() => void handleAdd()}>
          + Add
        </Button>
      </div>

      <div className="ui-editor-sidebar__meta-row">
        <span className="ui-editor-sidebar__count" title={`${keys.length} shown of ${allKeys.length} total`}>
          {term ? `${keys.length} / ${allKeys.length}` : `${allKeys.length} item${allKeys.length === 1 ? '' : 's'}`}
        </span>
        <Button
          size="sm"
          variant="ghost"
          ariaLabel={`Sort entries by ${sortMode === 'id' ? 'name' : 'ID'}`}
          title={`Sorted by ${sortMode === 'id' ? 'ID' : 'Name'} — click to toggle`}
          onClick={() => setSortMode((prev) => (prev === 'id' ? 'name' : 'id'))}
        >
          {sortMode === 'id' ? 'Sort: ID ↕' : 'Sort: Name ↕'}
        </Button>
      </div>

      <div
        ref={listRef}
        className="ui-editor-sidebar__list"
        role="listbox"
        aria-label={tab.label}
        onKeyDown={roving.handleKeyDown}
      >
        {keys.length === 0 ? (
          <div className="ui-editor-sidebar__empty">No matching entries.</div>
        ) : (
          keys.map((key, idx) => {
            const rawItem = dict[key];
            const itemObj =
              rawItem && typeof rawItem === 'object' && !Array.isArray(rawItem)
                ? (rawItem as Record<string, unknown>)
                : null;
            const displayLabel = getRecordDisplayLabel(key, rawItem);
            const glyph = (typeof itemObj?.glyph === 'string' && itemObj.glyph) || '•';
            const fg = typeof itemObj?.fg === 'string' ? itemObj.fg : undefined;
            const bg = typeof itemObj?.bg === 'string' ? itemObj.bg : undefined;
            const isActive = activeItemId === key;
            const recordIssues = issueCountsByRecord.get(key);

            return (
              <div
                key={key}
                className={`ui-editor-sidebar__item ${isActive ? 'is-active' : ''}`}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer?.setData('application/x-editor-ref', JSON.stringify({ id: key, category: tab.id }));
                  if (e.dataTransfer) {
                    e.dataTransfer.effectAllowed = 'link';
                  }
                }}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  tabIndex={roving.getTabIndex(idx)}
                  className="ui-editor-sidebar__item-btn"
                  onClick={() => {
                    roving.setActiveIndex(idx);
                    editorStore.selectItem(key);
                  }}
                  title={`${displayLabel} (${key})`}
                >
                  <span
                    className="ui-editor-sidebar__glyph"
                    style={{
                      ...(fg ? { color: fg } : {}),
                      ...(bg ? { backgroundColor: bg } : {})
                    }}
                  >
                    {glyph}
                  </span>
                  <span className="ui-editor-sidebar__name">{displayLabel}</span>
                  {recordIssues && recordIssues.errors > 0 ? (
                    <Badge tone="danger" title={`${recordIssues.errors} error(s)`}>
                      {recordIssues.errors}
                    </Badge>
                  ) : recordIssues && recordIssues.warnings > 0 ? (
                    <Badge tone="warning" title={`${recordIssues.warnings} warning(s)`}>
                      {recordIssues.warnings}
                    </Badge>
                  ) : null}
                </button>
                <div className="ui-editor-sidebar__actions">
                  <IconButton
                    ariaLabel={`Where Used for ${key}`}
                    title="Find Where Used"
                    onClick={() => editorStore.setWhereUsedTarget({ kind: refKind, id: key })}
                  >
                    🔍
                  </IconButton>
                  <IconButton
                    ariaLabel={`Duplicate ${key}`}
                    title="Duplicate"
                    onClick={() => void handleDuplicate(key)}
                  >
                    📋
                  </IconButton>
                  <IconButton
                    ariaLabel={`Delete ${key}`}
                    title="Delete"
                    variant="danger"
                    onClick={() => void handleDelete(key)}
                  >
                    ✕
                  </IconButton>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
