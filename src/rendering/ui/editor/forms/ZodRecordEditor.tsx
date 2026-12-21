import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { z } from 'zod';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { validateEditorRecordId } from '../../../../editor/editor_id_validation.ts';
import { getCampaignSchemaMetaIndexForRuleset } from '../../../../editor/ruleset_editor_bridge.ts';
import {
  resolveSchemaFieldMetaForPath,
  resolveSchemaRecordKeyMetaForPath
} from '../../../../editor/schema_metadata_index.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import { CampaignCategorySchemas, type CampaignData } from '../../../../types/campaign.types.ts';
import { EDITOR_REFERENCE_TO_CATEGORY, type EditorFieldMeta } from '../../../../types/editor_metadata.types.ts';
import { Accordion } from '../../primitives/Accordion.tsx';
import { Button, IconButton } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { NumberInput, Select, TextInput } from '../../primitives/FormControls.tsx';
import { COMBOBOX_AUTO_UPGRADE_THRESHOLD, SearchableCombobox } from '../../primitives/SearchableCombobox.tsx';
import { SpriteThumbnail } from '../../primitives/SpriteThumbnail.tsx';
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
  const [pendingKey, setPendingKey] = useState<string>('');
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const doc = controller.getDocument();
  const recordObj = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const entries = Object.entries(recordObj);
  const existingKeyList = Object.keys(recordObj);
  const valueSchema = schema.valueSchema as z.ZodTypeAny;
  const { inner: unwrappedVal, editorMeta: valueMeta } = unwrapZodFieldSchema(valueSchema);
  const isScalarVal =
    unwrappedVal instanceof z.ZodString || unwrappedVal instanceof z.ZodNumber || unwrappedVal instanceof z.ZodBoolean;

  const { editorMeta: keySchemaMeta } = unwrapZodFieldSchema(schema.keySchema as z.ZodTypeAny);
  const keyAstMeta = resolveSchemaRecordKeyMetaForPath(
    getCampaignSchemaMetaIndexForRuleset(doc.manifest?.rulesetId),
    basePath,
    doc
  );
  const keyRefKind = keySchemaMeta?.referenceLookup ?? keyAstMeta?.referenceLookup;
  const rawKeyRefOptions = keyRefKind ? getReferenceOptions('', doc, basePath, keyRefKind) : null;
  const availableKeyOptions = rawKeyRefOptions ? rawKeyRefOptions.filter((opt) => !(opt.value in recordObj)) : null;
  const keyLabelMap = rawKeyRefOptions ? new Map(rawKeyRefOptions.map((opt) => [opt.value, opt.label])) : null;

  const { descendantCount } = collectFieldErrors(errors, basePath);

  const validateCandidateKey = (raw: string, allowSameAs?: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return 'Key cannot be empty.';
    if (allowSameAs !== undefined && trimmed === allowSameAs) return null;
    if (keyRefKind) {
      const existing = allowSameAs !== undefined ? existingKeyList.filter((k) => k !== allowSameAs) : existingKeyList;
      return validateEditorRecordId(trimmed, existing);
    }
    if (trimmed in recordObj) return 'Key already exists in this record.';
    return null;
  };

  const commitNewKey = (rawKey: string): void => {
    const cleanKey = rawKey.trim();
    if (!cleanKey || cleanKey in recordObj) return;
    if (keyRefKind && !rawKeyRefOptions?.some((opt) => opt.value === cleanKey)) {
      if (validateEditorRecordId(cleanKey, existingKeyList) !== null) return;
    }
    const defaultVal = buildDefaultValueForZodSchema(valueSchema);
    if (value === undefined) {
      controller.applyOperations([{ op: 'add', path: basePath, value: { [cleanKey]: defaultVal } }]);
    } else {
      controller.applyOperations([
        { op: 'add', path: `${basePath}/${escapeJsonPointerSegment(cleanKey)}`, value: defaultVal }
      ]);
    }
    setPendingKey('');
  };

  const commitRenameKey = (oldKey: string, nextKey: string): void => {
    const cleanKey = nextKey.trim();
    if (!cleanKey || cleanKey === oldKey || cleanKey in recordObj) {
      setRenamingKey(null);
      return;
    }
    if (keyRefKind && !rawKeyRefOptions?.some((opt) => opt.value === cleanKey)) {
      const otherKeys = existingKeyList.filter((k) => k !== oldKey);
      if (validateEditorRecordId(cleanKey, otherKeys) !== null) return;
    }
    const currentVal = recordObj[oldKey];
    controller.applyOperations([
      { op: 'remove', path: `${basePath}/${escapeJsonPointerSegment(oldKey)}` },
      { op: 'add', path: `${basePath}/${escapeJsonPointerSegment(cleanKey)}`, value: currentVal }
    ]);
    setRenamingKey(null);
  };

  const handleAddKey = async (): Promise<void> => {
    const newKey = await dialogService.prompt({
      title: `Add Entry to ${label}`,
      placeholder: keyRefKind ? `Enter ${keyRefKind} ID` : 'Enter dictionary key',
      confirmLabel: 'Add',
      validator: (raw) => validateCandidateKey(raw)
    });
    if (!newKey) return;
    commitNewKey(newKey);
  };

  const handleRenameKey = async (oldKey: string): Promise<void> => {
    if (keyRefKind && rawKeyRefOptions) {
      setRenamingKey((prev) => (prev === oldKey ? null : oldKey));
      return;
    }
    const nextKey = await dialogService.prompt({
      title: `Rename Key "${oldKey}"`,
      defaultValue: oldKey,
      placeholder: 'Enter new dictionary key',
      confirmLabel: 'Rename',
      validator: (raw) => validateCandidateKey(raw, oldKey)
    });
    if (!nextKey) return;
    commitRenameKey(oldKey, nextKey);
  };

  const handleRemoveKey = async (key: string): Promise<void> => {
    const confirmed = await dialogService.confirm({
      title: 'Remove Key',
      message: `Remove "${key}" from ${label}?`,
      confirmLabel: 'Remove',
      danger: true
    });
    if (!confirmed) return;
    if (renamingKey === key) setRenamingKey(null);
    controller.applyOperations([{ op: 'remove', path: `${basePath}/${escapeJsonPointerSegment(key)}` }]);
  };

  const renderKeySlot = (key: string): JSX.Element => {
    if (renamingKey === key && keyRefKind && rawKeyRefOptions) {
      const currentOpt = rawKeyRefOptions.find((o) => o.value === key) ?? { value: key, label: key };
      const renameOptions = [currentOpt, ...(availableKeyOptions ?? [])];
      return (
        <div className="ui-editor-record__key-picker">
          <SearchableCombobox
            value={key}
            options={renameOptions}
            ariaLabel={`Rename ${keyRefKind} key ${key}`}
            placeholder={`Search ${keyRefKind}...`}
            allowCustomValue
            onChange={(next) => commitRenameKey(key, next)}
          />
          <IconButton ariaLabel={`Cancel renaming ${key}`} title="Cancel rename" onClick={() => setRenamingKey(null)}>
            ✕
          </IconButton>
        </div>
      );
    }
    return (
      <span className="ui-editor-record__key" title={key}>
        {keyLabelMap?.get(key) ?? key}
      </span>
    );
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
                    {renderKeySlot(key)}
                    <div className="ui-editor-record__val">
                      {unwrappedVal instanceof z.ZodNumber ? (
                        <NumberInput
                          value={typeof entryVal === 'number' ? entryVal : 0}
                          ariaLabel={`${label} ${key}`}
                          onChange={(next) =>
                            controller.applyOperations([{ op: 'replace', path: entryPath, value: next }], true)
                          }
                        />
                      ) : unwrappedVal instanceof z.ZodBoolean ? (
                        <input
                          type="checkbox"
                          checked={Boolean(entryVal)}
                          aria-label={`${label} ${key}`}
                          onChange={(e) =>
                            controller.applyOperations(
                              [{ op: 'replace', path: entryPath, value: (e.target as HTMLInputElement).checked }],
                              true
                            )
                          }
                        />
                      ) : mergedOptions ? (
                        <div className="ui-editor-ref-control">
                          {recordRefKind === 'sprite' || mergedOptions.length >= COMBOBOX_AUTO_UPGRADE_THRESHOLD ? (
                            <SearchableCombobox
                              value={strVal}
                              options={mergedOptions}
                              ariaLabel={`${label} ${key}`}
                              onChange={(next) =>
                                controller.applyOperations([{ op: 'replace', path: entryPath, value: next }], true)
                              }
                              renderOptionLeading={
                                recordRefKind === 'sprite'
                                  ? (opt) => (opt.value ? <SpriteThumbnail spriteId={opt.value} sizePx={20} /> : null)
                                  : undefined
                              }
                            />
                          ) : (
                            <Select
                              value={strVal}
                              options={mergedOptions}
                              ariaLabel={`${label} ${key}`}
                              onChange={(next) =>
                                controller.applyOperations([{ op: 'replace', path: entryPath, value: next }], true)
                              }
                            />
                          )}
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
                            controller.applyOperations([{ op: 'replace', path: entryPath, value: next }], true)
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
                    {renderKeySlot(key)}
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
            {keyRefKind && availableKeyOptions ? (
              <div className="ui-editor-record__key-picker" data-key-ref-kind={keyRefKind}>
                <SearchableCombobox
                  value={pendingKey}
                  options={availableKeyOptions}
                  ariaLabel={`Select ${keyRefKind} key for ${label}`}
                  placeholder={`Search ${keyRefKind} to add...`}
                  allowCustomValue
                  onChange={(next) => {
                    if (next) {
                      commitNewKey(next);
                    }
                  }}
                />
                <Button size="sm" variant="secondary" onClick={() => void handleAddKey()}>
                  + Add Key
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => void handleAddKey()}>
                + Add Key
              </Button>
            )}
          </div>
        </div>
      </Accordion>
    </div>
  );
}
