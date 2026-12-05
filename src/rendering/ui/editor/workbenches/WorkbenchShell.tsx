import type { ComponentChildren, JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { z } from 'zod';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import { scoreFuzzyTextMatch } from '../../../../utils/fuzzy_match.ts';
import { Button } from '../../primitives/Button.tsx';
import { TextInput } from '../../primitives/FormControls.tsx';
import { editorStore, escapeJsonPointerSegment } from '../editor_store.ts';
import type { WhereUsedTarget } from '../editor_store_helpers.ts';
import { ZodFormRenderer } from '../forms/ZodFormRenderer.tsx';

/** Declarative field descriptor rendered by `<WorkbenchFieldGroup />`. */
export interface WorkbenchFieldSpec<TKey extends string = string> {
  readonly key: TKey;
  readonly label: string;
}

/** Props for `<WorkbenchFieldGroup />`. */
export interface WorkbenchFieldGroupProps<TShape extends Record<string, z.ZodTypeAny>> {
  readonly controller: EditorController;
  readonly shape: TShape;
  readonly record: { readonly [K in keyof TShape]?: unknown | undefined };
  readonly basePath: string;
  readonly fields: ReadonlyArray<WorkbenchFieldSpec<Extract<keyof TShape, string>>>;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
}

/**
 * Renders a declarative list of schema-backed `<ZodFormRenderer />` fields for a Compound Workbench card.
 */
export function WorkbenchFieldGroup<TShape extends Record<string, z.ZodTypeAny>>({
  controller,
  shape,
  record,
  basePath,
  fields,
  errors
}: WorkbenchFieldGroupProps<TShape>): JSX.Element {
  return (
    <>
      {fields.map(({ key, label }) => {
        const fieldSchema = shape[key];
        if (!fieldSchema) return null;
        return (
          <ZodFormRenderer
            key={key}
            controller={controller}
            schema={fieldSchema}
            value={record[key]}
            basePath={`${basePath}/${escapeJsonPointerSegment(key)}`}
            errors={errors}
            labelOverride={label}
          />
        );
      })}
    </>
  );
}

/** Props for `<WorkbenchLinkCard />`. */
export interface WorkbenchLinkCardProps {
  readonly title: string;
  readonly categoryKey: string;
  readonly openAllLabel: string;
  readonly emptyLabel: string;
  readonly entries: ReadonlyArray<readonly [string, { readonly name?: string | undefined }]>;
}

/**
 * Reusable workbench card rendering a list of 1-click navigation rows to a sibling campaign category.
 */
export function WorkbenchLinkCard({
  title,
  categoryKey,
  openAllLabel,
  emptyLabel,
  entries
}: WorkbenchLinkCardProps): JSX.Element {
  return (
    <section className="ui-editor-workbench__card">
      <div className="ui-editor-workbench__card-header">
        <h4>
          {title} ({entries.length})
        </h4>
        <Button size="sm" variant="ghost" onClick={() => editorStore.navigateToPath(`/${categoryKey}`)}>
          {openAllLabel}
        </Button>
      </div>
      <div className="ui-editor-workbench__link-list">
        {entries.length === 0 ? (
          <span className="ui-editor-muted">{emptyLabel}</span>
        ) : (
          entries.map(([entryId, entry]) => (
            <button
              key={entryId}
              type="button"
              className="ui-editor-workbench__link-row"
              onClick={() => editorStore.navigateToPath(`/${categoryKey}/${escapeJsonPointerSegment(entryId)}`)}
            >
              <span>{entry.name || entryId}</span>
              <span className="ui-editor-muted ui-tabular">{entryId} →</span>
            </button>
          ))
        )}
      </div>
    </section>
  );
}

/** Entry row descriptor displayed in a Compound Workbench record list. */
export interface WorkbenchListItem {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string | undefined;
}

/** Props for `<WorkbenchShell />`. */
export interface WorkbenchShellProps {
  readonly title: string;
  readonly description: string;
  readonly items: ReadonlyArray<WorkbenchListItem>;
  readonly selectedId: string | null;
  readonly rawCategoryKey: string;
  readonly whereUsedKind?: string | undefined;
  readonly modeSelector?: ComponentChildren;
  readonly onSelectId: (id: string) => void;
  readonly onCreateNew?: (() => void) | undefined;
  readonly createLabel?: string | undefined;
  readonly children: ComponentChildren;
}

/**
 * Reusable two-column Compound Task Workbench layout pairing a searchable record sidebar
 * with a structured workspace and `"Open Raw Tab →"` jump links into underlying schema tabs.
 */
export function WorkbenchShell({
  title,
  description,
  items,
  selectedId,
  rawCategoryKey,
  whereUsedKind,
  modeSelector,
  onSelectId,
  onCreateNew,
  createLabel = '+ New',
  children
}: WorkbenchShellProps): JSX.Element {
  const [query, setQuery] = useState<string>('');

  const filteredItems = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return items;
    const scored: Array<{ readonly item: WorkbenchListItem; readonly score: number }> = [];
    for (const item of items) {
      const score = scoreFuzzyTextMatch(trimmed, `${item.label} ${item.id} ${item.subtitle ?? ''}`);
      if (score !== null) {
        scored.push({ item, score });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
    return scored.map((s) => s.item);
  }, [items, query]);

  const selectedItem = items.find((i) => i.id === selectedId) ?? null;

  const handleOpenRawTab = (): void => {
    if (selectedItem) {
      editorStore.navigateToPath(`/${rawCategoryKey}/${escapeJsonPointerSegment(selectedItem.id)}`);
    } else {
      editorStore.navigateToPath(`/${rawCategoryKey}`);
    }
  };

  return (
    <div className="ui-editor-workbench" data-workbench-category={rawCategoryKey}>
      <aside className="ui-editor-workbench__sidebar" aria-label={`${title} list`}>
        <div className="ui-editor-workbench__sidebar-header">
          <div>
            <h2 className="ui-editor-workbench__title">{title}</h2>
            <p className="ui-editor-muted">{description}</p>
          </div>
          {modeSelector ? <div className="ui-editor-workbench__modes">{modeSelector}</div> : null}
          <div className="ui-editor-workbench__sidebar-controls">
            <TextInput value={query} placeholder="Filter records…" ariaLabel={`Filter ${title}`} onInput={setQuery} />
            {onCreateNew ? (
              <Button size="sm" variant="primary" onClick={onCreateNew}>
                {createLabel}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="ui-editor-workbench__list" role="listbox" aria-label={`${title} records`}>
          {filteredItems.length === 0 ? (
            <div className="ui-editor-muted ui-editor-workbench__empty">No matching records.</div>
          ) : (
            filteredItems.map((item) => {
              const isSelected = item.id === selectedId;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`ui-editor-workbench__list-item${isSelected ? ' is-selected' : ''}`}
                  data-workbench-item-id={item.id}
                  onClick={() => onSelectId(item.id)}
                >
                  <span className="ui-editor-workbench__list-label">{item.label}</span>
                  <span className="ui-editor-workbench__list-sub">
                    {item.id}
                    {item.subtitle ? ` · ${item.subtitle}` : ''}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className="ui-editor-workbench__main" aria-label={`${title} workspace`}>
        <div className="ui-editor-workbench__main-header">
          <div>
            <h3>
              {selectedItem ? selectedItem.label : title}{' '}
              {selectedItem ? <span className="ui-editor-muted">({selectedItem.id})</span> : null}
            </h3>
          </div>
          <div className="ui-editor-workbench__main-actions">
            {selectedItem && whereUsedKind ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const target: WhereUsedTarget = { kind: whereUsedKind, id: selectedItem.id };
                  editorStore.setWhereUsedTarget(target);
                }}
              >
                Where Used
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={handleOpenRawTab}>
              Open Raw Tab →
            </Button>
          </div>
        </div>

        <div className="ui-editor-workbench__body">{children}</div>
      </section>
    </div>
  );
}
