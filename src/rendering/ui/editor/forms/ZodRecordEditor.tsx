import type { JSX } from 'preact';
import { z } from 'zod';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { getCampaignSchemaMetaIndexForRuleset } from '../../../../editor/ruleset_editor_bridge.ts';
import { resolveSchemaFieldMetaForPath } from '../../../../editor/schema_metadata_index.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import { CampaignCategorySchemas, type CampaignData } from '../../../../types/campaign.types.ts';
import { EDITOR_REFERENCE_TO_CATEGORY, type EditorFieldMeta } from '../../../../types/editor_metadata.types.ts';
import { Accordion } from '../../primitives/Accordion.tsx';
import { Button, IconButton } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { NumberInput, Select, TextInput } from '../../primitives/FormControls.tsx';
import { dialogService } from '../../primitives/dialog_service.ts';
import { getReferenceOptions } from '../../ui_utils.ts';
import { editorStore, escapeJsonPointerSegment } from '../editor_store.ts';
import { ZodFormRenderer } from './ZodFormRenderer.tsx';
import { buildDefaultValueForZodSchema, collectFieldErrors, unwrapZodFieldSchema } from './zod_form_helpers.ts';

/** Props for `<ZodRecordEditor />`. */
export interface ZodRecordEditorProps {
  readonly controller: EditorController;
  readonly schema: z.ZodRecord<z.ZodTypeAny, z.ZodTypeAny>;
  readonly value: Record<string, unknown> | undefined;
  readonly basePath: string;
  readonly label: string;
  readonly isOptional: boolean;
  readonly clearAsNull?: boolean | undefined;
  readonly depth?: number | undefined;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
  readonly editorMeta?: EditorFieldMeta | undefined;
}

/**
 * First-class Preact dictionary editor for any `z.ZodRecord<K, V>` field
 * (`legend`, `entityLegend`, `weightModifiers`, `subBiomes`, `systemContent`, etc.)
 * with full add, rename, and delete support for both scalar and nested object entries.
 */
export function ZodRecordEditor({
  controller,
  schema,
  value,
  basePath,
  label,
  isOptional,
  clearAsNull = false,
  depth = 0,
  errors,
  editorMeta
}: ZodRecordEditorProps): JSX.Element {
  const recordObj = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const entries = Object.entries(recordObj);
  const valueSchema = schema.valueSchema as z.ZodTypeAny;
  const { inner: unwrappedVal, editorMeta: valueMeta } = unwrapZodFieldSchema(valueSchema);
  const isScalarVal =
    unwrappedVal instanceof z.ZodString || unwrappedVal instanceof z.ZodNumber || unwrappedVal instanceof z.ZodBoolean;

  const { descendantCount } = collectFieldErrors(errors, basePath);

  const handleAddKey = async (): Promise<void> => {
    const newKey = await dialogService.prompt({
      title: `Add Entry to ${label}`,
      placeholder: 'Enter dictionary key',
      confirmLabel: 'Add',
      validator: (raw) => {
        const trimmed = raw.trim();
        if (!trimmed) return 'Key cannot be empty.';
        if (trimmed in recordObj) return 'Key already exists in this record.';
        return null;
      }
    });
    if (!newKey) return;
    const cleanKey = newKey.trim();
    const defaultVal = buildDefaultValueForZodSchema(valueSchema);

    if (value === undefined) {
      controller.applyOperations([{ op: 'add', path: basePath, value: { [cleanKey]: defaultVal } }]);
    } else {
      controller.applyOperations([
        { op: 'add', path: `${basePath}/${escapeJsonPointerSegment(cleanKey)}`, value: defaultVal }
      ]);
    }
  };

  const handleRenameKey = async (oldKey: string): Promise<void> => {
    const nextKey = await dialogService.prompt({
      title: `Rename Key "${oldKey}"`,
      defaultValue: oldKey,
      placeholder: 'Enter new dictionary key',
      confirmLabel: 'Rename',
      validator: (raw) => {
        const trimmed = raw.trim();
        if (!trimmed) return 'Key cannot be empty.';
        if (trimmed !== oldKey && trimmed in recordObj) return 'Key already exists in this record.';
        return null;
      }
    });
    if (!nextKey) return;
    const cleanKey = nextKey.trim();
    if (cleanKey === oldKey) return;

    const currentVal = recordObj[oldKey];
    controller.applyOperations([
      { op: 'remove', path: `${basePath}/${escapeJsonPointerSegment(oldKey)}` },
      { op: 'add', path: `${basePath}/${escapeJsonPointerSegment(cleanKey)}`, value: currentVal }
    ]);
  };

  const handleRemoveKey = async (key: string): Promise<void> => {
    const confirmed = await dialogService.confirm({
      title: 'Remove Key',
      message: `Remove "${key}" from ${label}?`,
      confirmLabel: 'Remove',
      danger: true
    });
    if (!confirmed) return;
    controller.applyOperations([{ op: 'remove', path: `${basePath}/${escapeJsonPointerSegment(key)}` }]);
  };

  return (
    <div
      className="ui-editor-record"
      data-field-path={basePath}
      data-widget-hint={editorMeta?.widgetHint}
      data-inline-create-target={editorMeta?.inlineCreateTarget}
      data-workbench-group={editorMeta?.workbenchGroup}
    >
      <Accordion
        title={`${label} (${entries.length})`}
        defaultExpanded={entries.length <= 8}
        badge={descendantCount > 0 ? <Badge tone="danger">{descendantCount}</Badge> : undefined}
        actions={
          isOptional ? (
            <IconButton
              ariaLabel={clearAsNull ? `Clear nullable record ${label}` : `Remove optional record ${label}`}
              variant="danger"
              onClick={() =>
                controller.applyOperations([
                  clearAsNull ? { op: 'add', path: basePath, value: null } : { op: 'remove', path: basePath }
                ])
              }
            >
              ✕
            </IconButton>
          ) : undefined
        }
      >
        <div className="ui-editor-record__entries">
          {entries.length === 0 ? (
            <div className="ui-editor-muted">No entries yet.</div>
          ) : (
            entries.map(([key, entryVal]) => {
              const entryPath = `${basePath}/${escapeJsonPointerSegment(key)}`;
              if (isScalarVal) {
                const strVal = typeof entryVal === 'string' ? entryVal : String(entryVal ?? '');
                const doc = controller.getDocument();
                const entryAstMeta =
                  unwrappedVal instanceof z.ZodString
                    ? resolveSchemaFieldMetaForPath(
                        getCampaignSchemaMetaIndexForRuleset(doc.manifest?.rulesetId),
                        entryPath,
                        doc
                      )
                    : undefined;
                const recordRefKind =
                  valueMeta?.referenceLookup ??
                  entryAstMeta?.referenceLookup ??
                  (entryPath.includes('/staticMap/legend/')
                    ? 'tile'
                    : entryPath.includes('/staticMap/entityLegend/')
                      ? 'entity'
                      : undefined);
                const refOptions =
                  unwrappedVal instanceof z.ZodString && recordRefKind
                    ? getReferenceOptions('', doc, entryPath, recordRefKind)
                    : null;
                const mergedOptions =
                  refOptions && !refOptions.some((o) => o.value === strVal)
                    ? [{ value: strVal, label: strVal ? `${strVal} (Unresolved)` : '— Select —' }, ...refOptions]
                    : refOptions;
                const inlineCreateKind = valueMeta?.inlineCreateTarget ?? entryAstMeta?.inlineCreateTarget;
                const inlineCategory = inlineCreateKind ? EDITOR_REFERENCE_TO_CATEGORY[inlineCreateKind] : undefined;
                const canInlineCreate =
                  inlineCreateKind !== undefined &&
                  inlineCategory !== undefined &&
                  inlineCategory in CampaignCategorySchemas &&
                  editorStore.getSnapshot().inlineDrawer === null;
                return (
                  <div key={key} className="ui-editor-record__row" data-field-path={entryPath}>
                    <span className="ui-editor-record__key" title={key}>
                      {key}
                    </span>
                    <div className="ui-editor-record__val">
                      {unwrappedVal instanceof z.ZodNumber ? (
                        <NumberInput
                          value={typeof entryVal === 'number' ? entryVal : 0}
                          ariaLabel={`${label} ${key}`}
                          onChange={(next) =>
                            controller.applyOperations([{ op: 'add', path: entryPath, value: next }], true)
                          }
                        />
                      ) : unwrappedVal instanceof z.ZodBoolean ? (
                        <input
                          type="checkbox"
                          checked={Boolean(entryVal)}
                          aria-label={`${label} ${key}`}
                          onChange={(e) =>
                            controller.applyOperations(
                              [{ op: 'add', path: entryPath, value: (e.target as HTMLInputElement).checked }],
                              true
                            )
                          }
                        />
                      ) : mergedOptions ? (
                        <div className="ui-editor-ref-control">
                          <Select
                            value={strVal}
                            options={mergedOptions}
                            ariaLabel={`${label} ${key}`}
                            onChange={(next) =>
                              controller.applyOperations([{ op: 'add', path: entryPath, value: next }], true)
                            }
                          />
                          {canInlineCreate ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                editorStore.openInlineDrawer({
                                  targetKind: inlineCreateKind,
                                  targetCategory: inlineCategory as keyof CampaignData,
                                  parentFieldPath: entryPath,
                                  parentLabel: `${label} [${key}]`
                                })
                              }
                            >
                              + New
                            </Button>
                          ) : null}
                        </div>
                      ) : (
                        <TextInput
                          value={strVal}
                          ariaLabel={`${label} ${key}`}
                          onInput={(next) =>
                            controller.applyOperations([{ op: 'add', path: entryPath, value: next }], true)
                          }
                        />
                      )}
                    </div>
                    <div className="ui-editor-record__actions">
                      <IconButton
                        ariaLabel={`Rename key ${key}`}
                        title="Rename key"
                        onClick={() => void handleRenameKey(key)}
                      >
                        ✎
                      </IconButton>
                      <IconButton
                        ariaLabel={`Delete key ${key}`}
                        title="Delete key"
                        variant="danger"
                        onClick={() => void handleRemoveKey(key)}
                      >
                        ✕
                      </IconButton>
                    </div>
                  </div>
                );
              }

              return (
                <div key={key} className="ui-editor-record__nested" data-field-path={entryPath}>
                  <div className="ui-editor-record__nested-header">
                    <span className="ui-editor-record__key" title={key}>
                      {key}
                    </span>
                    <div className="ui-editor-record__actions">
                      <IconButton
                        ariaLabel={`Rename key ${key}`}
                        title="Rename key"
                        onClick={() => void handleRenameKey(key)}
                      >
                        ✎
                      </IconButton>
                      <IconButton
                        ariaLabel={`Delete key ${key}`}
                        title="Delete key"
                        variant="danger"
                        onClick={() => void handleRemoveKey(key)}
                      >
                        ✕
                      </IconButton>
                    </div>
                  </div>
                  <ZodFormRenderer
                    controller={controller}
                    schema={valueSchema}
                    value={entryVal}
                    basePath={entryPath}
                    depth={depth + 1}
                    errors={errors}
                    labelOverride={key}
                  />
                </div>
              );
            })
          )}
          <div className="ui-editor-record__footer">
            <Button size="sm" variant="secondary" onClick={() => void handleAddKey()}>
              + Add Key
            </Button>
          </div>
        </div>
      </Accordion>
    </div>
  );
}
