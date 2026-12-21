import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { z } from 'zod';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import type { CampaignData } from '../../../../types/campaign.types.ts';
import { type EditorWorkbenchGroup, readMergedZodEditorMeta } from '../../../../types/editor_metadata.types.ts';
import { scoreFuzzyTextMatch } from '../../../../utils/fuzzy_match.ts';
import type { PatchOperation } from '../../../../utils/json-patch.ts';
import { Button } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { TextInput } from '../../primitives/FormControls.tsx';
import { editorStore, escapeJsonPointerSegment } from '../editor_store.ts';
import type { WhereUsedTarget } from '../editor_store_helpers.ts';
import { ZodFormRenderer } from '../forms/ZodFormRenderer.tsx';
import { collectFieldErrors } from '../forms/zod_form_helpers.ts';

/**
 * Builds JSON Patch operations to add an entry into a top-level campaign dictionary category,
 * initializing the parent dictionary (`/{categoryKey}: {}`) first when it is currently absent
 * so `applyPatch` never fails on optional categories in blank-slate or minimal campaigns.
 *
 * @param doc Current campaign document.
 * @param categoryKey Top-level dictionary property on `CampaignData` (e.g. `'deities'`, `'demographicProfiles'`).
 * @param entryPath Escaped JSON Pointer path for the new entry (e.g. `'/deities/solaris'`).
 * @param value Record value to insert at `entryPath`.
 * @returns Ordered JSON Patch operations safe to pass to `controller.applyOperations`.
 */
export function buildSafeCategoryEntryAddOps(
  doc: CampaignData,
  categoryKey: keyof CampaignData,
  entryPath: string,
  value: unknown
): PatchOperation[] {
  const ops: PatchOperation[] = [];
  if (doc[categoryKey] === undefined || doc[categoryKey] === null) {
    ops.push({ op: 'add', path: `/${String(categoryKey)}`, value: {} });
  }
  ops.push({ op: 'add', path: entryPath, value });
  return ops;
}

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

/** Props for `<WorkbenchRulesetDefaultBanner />`. */
export interface WorkbenchRulesetDefaultBannerProps {
  readonly title: string;
  readonly rulesetId: string;
  readonly description: string;
  readonly summaryRows: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly onOverride: () => void;
}

/**
 * Shared Compound Workbench card displayed when inspecting an inherited ruleset-default record,
 * offering a 1-click `"Override in Campaign"` clone action.
 */
export function WorkbenchRulesetDefaultBanner({
  title,
  rulesetId,
  description,
  summaryRows,
  onOverride
}: WorkbenchRulesetDefaultBannerProps): JSX.Element {
  return (
    <section className="ui-editor-workbench__card" data-ruleset-default-banner="true">
      <div className="ui-editor-workbench__card-header">
        <h4>{title} (Ruleset Default)</h4>
        <Button size="sm" variant="primary" onClick={onOverride}>
          Override in Campaign
        </Button>
      </div>
      <p className="ui-editor-muted">
        Inherited from active ruleset ({rulesetId}). {description}
      </p>
      <div className="ui-stack-sm">
        {summaryRows.map((row) => (
          <div key={row.label}>
            <strong>{row.label}:</strong> {row.value}
          </div>
        ))}
      </div>
    </section>
  );
}

const DEFAULT_ADDITIONAL_HIDDEN_KEYS = new Set<string>(['id']);

/** Props for `<WorkbenchAdditionalFieldsCard />`. */
export interface WorkbenchAdditionalFieldsCardProps<TShape extends Record<string, z.ZodTypeAny>> {
  readonly controller: EditorController;
  readonly shape: TShape;
  readonly record: { readonly [K in keyof TShape]?: unknown | undefined };
  readonly basePath: string;
  readonly curatedKeys: ReadonlySet<string>;
  readonly hiddenKeys?: ReadonlySet<string> | undefined;
  readonly workbenchGroup?: EditorWorkbenchGroup | undefined;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
  readonly title?: string | undefined;
}

/**
 * Self-updating fallback accordion rendering any schema fields (`Object.keys(shape) - curatedKeys - hiddenKeys`)
 * not explicitly placed in curated workbench cards, prioritizing fields tagged with `workbenchGroup`.
 * Auto-expands whenever any fallback field carries a validation error.
 */
export function WorkbenchAdditionalFieldsCard<TShape extends Record<string, z.ZodTypeAny>>({
  controller,
  shape,
  record,
  basePath,
  curatedKeys,
  hiddenKeys = DEFAULT_ADDITIONAL_HIDDEN_KEYS,
  workbenchGroup,
  errors,
  title = 'Additional Schema Fields'
}: WorkbenchAdditionalFieldsCardProps<TShape>): JSX.Element | null {
  const additionalKeys = useMemo<ReadonlyArray<Extract<keyof TShape, string>>>(() => {
    const keys = Object.keys(shape).filter((k) => !curatedKeys.has(k) && !hiddenKeys.has(k)) as Array<
      Extract<keyof TShape, string>
    >;
    keys.sort((a, b) => {
      const aSchema = shape[a];
      const bSchema = shape[b];
      const aGroupMatch =
        workbenchGroup && aSchema ? readMergedZodEditorMeta(aSchema)?.workbenchGroup === workbenchGroup : false;
      const bGroupMatch =
        workbenchGroup && bSchema ? readMergedZodEditorMeta(bSchema)?.workbenchGroup === workbenchGroup : false;
      if (aGroupMatch !== bGroupMatch) return aGroupMatch ? -1 : 1;
      return a.localeCompare(b);
    });
    return keys;
  }, [shape, curatedKeys, hiddenKeys, workbenchGroup]);

  const { populatedCount, issueCount } = useMemo(() => {
    let populated = 0;
    let issues = 0;
    for (const k of additionalKeys) {
      if (record[k] !== undefined && record[k] !== null) {
        populated += 1;
      }
      const fieldPath = `${basePath}/${escapeJsonPointerSegment(k)}`;
      const collected = collectFieldErrors(errors, fieldPath);
      issues += collected.exact.length + collected.descendantCount;
    }
    return { populatedCount: populated, issueCount: issues };
  }, [additionalKeys, record, basePath, errors]);

  const [accordionState, setAccordionState] = useState<{ readonly forBasePath: string; readonly open: boolean }>(
    () => ({
      forBasePath: basePath,
      open: issueCount > 0
    })
  );
  const prevIssueCountRef = useRef<number>(issueCount);

  const isBasePathSwitch = accordionState.forBasePath !== basePath;
  const isOpen = isBasePathSwitch ? issueCount > 0 : accordionState.open;

  useEffect(() => {
    if (isBasePathSwitch) {
      prevIssueCountRef.current = issueCount;
      setAccordionState((prev) =>
        prev.forBasePath === basePath ? prev : { forBasePath: basePath, open: issueCount > 0 }
      );
      return;
    }
    if (prevIssueCountRef.current === 0 && issueCount > 0) {
      setAccordionState((prev) => (prev.open ? prev : { forBasePath: basePath, open: true }));
    }
    prevIssueCountRef.current = issueCount;
  }, [basePath, issueCount, isBasePathSwitch]);

  if (additionalKeys.length === 0) return null;

  const fieldSpecs: ReadonlyArray<WorkbenchFieldSpec<Extract<keyof TShape, string>>> = additionalKeys.map((key) => {
    const fieldSchema = shape[key];
    const label = fieldSchema?.description || key;
    return { key, label };
  });

  return (
    <details
      className="ui-editor-workbench__card ui-editor-workbench__additional"
      data-workbench-additional="true"
      open={isOpen}
      onToggle={(evt) => {
        const nextOpen = (evt.currentTarget as HTMLDetailsElement).open;
        setAccordionState((prev) =>
          prev.forBasePath === basePath && prev.open === nextOpen ? prev : { forBasePath: basePath, open: nextOpen }
        );
      }}
    >
      <summary className="ui-editor-workbench__additional-summary">
        <span className="ui-editor-workbench__additional-title">
          {title} ({additionalKeys.length})
        </span>
        <span className="ui-editor-workbench__additional-badges">
          {populatedCount > 0 ? <Badge tone="info">{populatedCount} set</Badge> : null}
          {issueCount > 0 ? <Badge tone="danger">{issueCount} issues</Badge> : null}
        </span>
      </summary>
      {isOpen ? (
        <div className="ui-editor-workbench__additional-body">
          <WorkbenchFieldGroup
            controller={controller}
            shape={shape}
            record={record}
            basePath={basePath}
            fields={fieldSpecs}
            errors={errors}
          />
        </div>
      ) : null}
    </details>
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
