import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { z } from 'zod';
import { loadRulesetBaseContent, loadRulesetSystemContent } from '../../../../core/loader.ts';
import { buildRulesetSwitchOperations } from '../../../../core/loader/campaign_hydration.ts';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { resolveFieldReferenceKind } from '../../../../editor/reference_index.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import { CampaignCategorySchemas, type CampaignData } from '../../../../types/campaign.types.ts';
import {
  EDITOR_REFERENCE_TO_CATEGORY,
  type EditorFieldMeta,
  type EditorReferenceKind
} from '../../../../types/editor_metadata.types.ts';
import type { RulesetId } from '../../../../types/ruleset.types.ts';
import { Button, IconButton } from '../../primitives/Button.tsx';
import { toastService } from '../../primitives/dialog_service.ts';
import {
  Checkbox,
  FormField,
  NumberInput,
  Select,
  type SelectOption,
  TextInput
} from '../../primitives/FormControls.tsx';
import { COMBOBOX_AUTO_UPGRADE_THRESHOLD, SearchableCombobox } from '../../primitives/SearchableCombobox.tsx';
import { SpriteThumbnail } from '../../primitives/SpriteThumbnail.tsx';
import { getReferenceOptions } from '../../ui_utils.ts';
import { editorStore, escapeJsonPointerSegment, resolveCategoryReferenceKind } from '../editor_store.ts';
import { buildSetFieldValueOp } from './zod_form_helpers.ts';

/** Props for `<ZodPrimitiveField />`. */
export interface ZodPrimitiveFieldProps {
  readonly controller: EditorController;
  readonly schema: z.ZodTypeAny;
  readonly value: unknown;
  readonly basePath: string;
  readonly label: string;
  readonly isOptional: boolean;
  readonly clearAsNull?: boolean | undefined;
  readonly canSetNull?: boolean | undefined;
  readonly exactErrors: ReadonlyArray<ValidationError>;
  readonly editorMeta?: EditorFieldMeta | undefined;
}

function validateValueInline(schema: z.ZodTypeAny, value: unknown): string | null {
  const res = schema.safeParse(value);
  if (res.success) return null;
  return res.error.issues[0]?.message ?? 'Invalid value';
}

function ColorPickerControl({
  label,
  value,
  hint,
  error,
  onChange
}: {
  readonly label: string;
  readonly value: string;
  readonly hint?: string | undefined;
  readonly error?: string | null | undefined;
  readonly onChange: (next: string) => void;
}): JSX.Element {
  const safeHex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff';
  return (
    <FormField label={label} hint={hint} error={error}>
      <div className="ui-editor-color-row">
        <input
          type="color"
          className="ui-editor-color-swatch"
          value={safeHex}
          aria-label={`${label} color picker`}
          onInput={(e) => onChange((e.target as HTMLInputElement).value)}
        />
        <TextInput value={value} ariaLabel={`${label} hex`} onInput={onChange} />
      </div>
    </FormField>
  );
}

function RawJsonFallbackField({
  label,
  value,
  hint,
  onCommit
}: {
  readonly label: string;
  readonly value: unknown;
  readonly hint?: string | undefined;
  readonly onCommit: (next: unknown) => void;
}): JSX.Element {
  const [draft, setDraft] = useState<string>(() => JSON.stringify(value ?? {}, null, 2));
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(JSON.stringify(value ?? {}, null, 2));
    setParseError(null);
  }, [value]);

  const handleBlur = (): void => {
    try {
      const parsed = JSON.parse(draft) as unknown;
      setParseError(null);
      onCommit(parsed);
    } catch {
      setParseError('Invalid JSON syntax — fix formatting before applying.');
    }
  };

  return (
    <FormField label={label} hint={hint} error={parseError}>
      <textarea
        className="ui-input ui-editor-json-textarea"
        value={draft}
        onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)}
        onBlur={handleBlur}
        aria-label={label}
      />
    </FormField>
  );
}

/**
 * Preact primitive field renderer for `ZodString`, `ZodNumber`, `ZodBoolean`, `ZodEnum`,
 * `ZodLiteral`, and untyped `ZodUnknown`/`ZodAny` fallback JSON fields, with sidebar drag-drop reference linking.
 */
export function ZodPrimitiveField({
  controller,
  schema,
  value,
  basePath,
  label,
  isOptional,
  clearAsNull = false,
  canSetNull = false,
  exactErrors,
  editorMeta
}: ZodPrimitiveFieldProps): JSX.Element {
  const [inlineErr, setInlineErr] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const key = basePath.split('/').pop() || 'Field';
  const doc = controller.getDocument();

  const firstIssue = exactErrors[0];
  const combinedError = firstIssue?.message ?? inlineErr;
  const combinedHint = firstIssue?.fixSuggestion ? `💡 Fix: ${firstIssue.fixSuggestion}` : undefined;

  const commitValue = (nextVal: unknown, coalesce = true): void => {
    setInlineErr(validateValueInline(schema, nextVal));
    controller.applyOperations([buildSetFieldValueOp(controller.getDocument(), basePath, nextVal)], coalesce);
  };

  let control: JSX.Element;

  if (schema instanceof z.ZodString) {
    const strVal = typeof value === 'string' ? value : '';
    const lowerKey = key.toLowerCase();
    const isColorField =
      editorMeta?.widgetHint === 'color_picker' ||
      lowerKey.includes('color') ||
      lowerKey.endsWith('fg') ||
      lowerKey.endsWith('bg') ||
      lowerKey === 'background';
    if (isColorField) {
      control = (
        <ColorPickerControl
          label={label}
          value={strVal}
          hint={combinedHint}
          error={combinedError}
          onChange={(next) => commitValue(next)}
        />
      );
    } else {
      const refOptions = getReferenceOptions(key, doc, basePath, editorMeta?.referenceLookup);
      if (refOptions) {
        const expectedKind = editorMeta?.referenceLookup ?? resolveFieldReferenceKind(key, basePath, doc);
        const hasCurrent = refOptions.some((o) => o.value === strVal);
        const mergedOptions = hasCurrent
          ? refOptions
          : [{ value: strVal, label: strVal ? `${strVal} (Unresolved)` : '— Select —' }, ...refOptions];
        const inlineCreateKind: EditorReferenceKind | undefined = editorMeta?.inlineCreateTarget;
        const inlineCategory = inlineCreateKind ? EDITOR_REFERENCE_TO_CATEGORY[inlineCreateKind] : undefined;
        const canInlineCreate =
          inlineCreateKind !== undefined &&
          inlineCategory !== undefined &&
          inlineCategory in CampaignCategorySchemas &&
          editorStore.getSnapshot().inlineDrawer === null;
        const jumpCategory = expectedKind ? EDITOR_REFERENCE_TO_CATEGORY[expectedKind] : undefined;
        const rawJumpDict = jumpCategory ? (doc as unknown as Record<string, unknown>)[jumpCategory] : undefined;
        const canJumpTarget =
          Boolean(strVal) &&
          jumpCategory !== undefined &&
          rawJumpDict !== undefined &&
          rawJumpDict !== null &&
          typeof rawJumpDict === 'object' &&
          !Array.isArray(rawJumpDict) &&
          strVal in (rawJumpDict as Record<string, unknown>);
        control = (
          <div
            className={`ui-editor-drop-target ${isDragOver ? 'is-drag-over' : ''}`}
            onDragOver={(e) => {
              if (!e.dataTransfer?.types.includes('application/x-editor-ref')) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'link';
              if (!isDragOver) setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              setIsDragOver(false);
              const raw = e.dataTransfer?.getData('application/x-editor-ref');
              if (!raw) return;
              e.preventDefault();
              try {
                const payload = JSON.parse(raw) as { readonly id?: unknown; readonly category?: unknown };
                if (typeof payload.id !== 'string' || typeof payload.category !== 'string') return;
                const droppedKind = resolveCategoryReferenceKind(payload.category);
                if (expectedKind && droppedKind !== expectedKind) return;
                commitValue(payload.id, false);
              } catch {
                // Ignore malformed drag payload
              }
            }}
          >
            <FormField label={label} hint={combinedHint} error={combinedError}>
              <div className="ui-editor-ref-control">
                {expectedKind === 'sprite' || mergedOptions.length >= COMBOBOX_AUTO_UPGRADE_THRESHOLD ? (
                  <SearchableCombobox
                    value={strVal}
                    options={mergedOptions}
                    ariaLabel={label}
                    onChange={(next) => commitValue(next)}
                    renderOptionLeading={
                      expectedKind === 'sprite'
                        ? (opt) => (opt.value ? <SpriteThumbnail spriteId={opt.value} sizePx={20} /> : null)
                        : undefined
                    }
                  />
                ) : (
                  <Select
                    value={strVal}
                    options={mergedOptions}
                    ariaLabel={label}
                    onChange={(next) => commitValue(next)}
                  />
                )}
                {canJumpTarget && jumpCategory ? (
                  <IconButton
                    ariaLabel={`Open ${label} target ${strVal}`}
                    title={`Open ${strVal} in ${jumpCategory}`}
                    onClick={() => editorStore.navigateToPath(`/${jumpCategory}/${escapeJsonPointerSegment(strVal)}`)}
                  >
                    ↗
                  </IconButton>
                ) : null}
                {canInlineCreate ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      editorStore.openInlineDrawer({
                        targetKind: inlineCreateKind,
                        targetCategory: inlineCategory as keyof CampaignData,
                        parentFieldPath: basePath,
                        parentLabel: label
                      })
                    }
                  >
                    + New
                  </Button>
                ) : null}
              </div>
            </FormField>
          </div>
        );
      } else {
        control = (
          <FormField label={label} hint={combinedHint} error={combinedError}>
            <TextInput value={strVal} ariaLabel={label} onInput={(next) => commitValue(next)} />
          </FormField>
        );
      }
    }
  } else if (schema instanceof z.ZodNumber) {
    const numVal = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    control = (
      <FormField label={label} hint={combinedHint} error={combinedError}>
        <NumberInput value={numVal} ariaLabel={label} onChange={(next) => commitValue(next)} />
      </FormField>
    );
  } else if (schema instanceof z.ZodBoolean) {
    control = (
      <FormField label="" hint={combinedHint} error={combinedError}>
        <Checkbox label={label} checked={Boolean(value)} onChange={(next) => commitValue(next)} />
      </FormField>
    );
  } else if (schema instanceof z.ZodEnum || schema instanceof z.ZodNativeEnum) {
    const rawValues: ReadonlyArray<string | number> =
      schema instanceof z.ZodEnum
        ? (schema.options as ReadonlyArray<string | number>)
        : Object.values(schema._def.values as Record<string, string | number>).filter(
            (v) => typeof v === 'string' || typeof v === 'number'
          );
    const enumOpts: SelectOption[] = Array.from(new Set(rawValues.map((opt) => String(opt)))).map((opt) => ({
      value: opt,
      label: opt
    }));
    const curStr = typeof value === 'string' || typeof value === 'number' ? String(value) : (enumOpts[0]?.value ?? '');
    control = (
      <FormField label={label} hint={combinedHint} error={combinedError}>
        <Select
          value={curStr}
          options={enumOpts}
          ariaLabel={label}
          onChange={(next) => {
            const prevRulesetId: RulesetId = doc.manifest.rulesetId ?? 'classic';
            if (basePath === '/manifest/rulesetId' && next !== prevRulesetId) {
              const nextRulesetId = next as RulesetId;
              void Promise.all([
                loadRulesetBaseContent(prevRulesetId),
                loadRulesetSystemContent(prevRulesetId),
                loadRulesetBaseContent(nextRulesetId),
                loadRulesetSystemContent(nextRulesetId)
              ])
                .then(([oldBase, oldSys, newBase, newSys]) => {
                  const currentDoc = controller.getDocument();
                  if ((currentDoc.manifest.rulesetId ?? 'classic') !== prevRulesetId) return;
                  const ops = buildRulesetSwitchOperations(currentDoc, nextRulesetId, oldBase, oldSys, newBase, newSys);
                  controller.applyOperations(ops, false);
                })
                .catch((err) => {
                  console.error('Failed to switch campaign ruleset:', err);
                  toastService.push(
                    `Failed to load ruleset "${nextRulesetId}" content. Ruleset was not changed.`,
                    'danger'
                  );
                });
              return;
            }
            commitValue(next, false);
          }}
        />
      </FormField>
    );
  } else if (schema instanceof z.ZodLiteral) {
    control = (
      <FormField label={label} hint={combinedHint} error={combinedError}>
        <TextInput value={String(schema.value)} disabled ariaLabel={label} onInput={() => {}} />
      </FormField>
    );
  } else {
    control = (
      <RawJsonFallbackField
        label={label}
        value={value}
        hint={combinedHint}
        onCommit={(parsed) => commitValue(parsed, false)}
      />
    );
  }

  return (
    <div
      className="ui-editor-field-row"
      data-field-path={basePath}
      data-widget-hint={editorMeta?.widgetHint}
      data-inline-create-target={editorMeta?.inlineCreateTarget}
      data-workbench-group={editorMeta?.workbenchGroup}
    >
      <div className="ui-editor-field-row__main">{control}</div>
      {canSetNull ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => controller.applyOperations([{ op: 'add', path: basePath, value: null }])}
        >
          Set null
        </Button>
      ) : null}
      {isOptional ? (
        <IconButton
          ariaLabel={clearAsNull ? `Clear nullable field ${label}` : `Remove optional field ${label}`}
          title={clearAsNull ? 'Clear to null' : 'Remove Optional Field'}
          variant="danger"
          onClick={() =>
            controller.applyOperations([
              clearAsNull ? { op: 'add', path: basePath, value: null } : { op: 'remove', path: basePath }
            ])
          }
        >
          ✕
        </IconButton>
      ) : null}
    </div>
  );
}

/** Button rendered when an optional schema field currently has `undefined`/`null` value. */
export function AddOptionalFieldButton({
  label,
  onClick,
  onSetNull,
  onRemoveNull
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly onSetNull?: (() => void) | undefined;
  readonly onRemoveNull?: (() => void) | undefined;
}): JSX.Element {
  return (
    <div className="ui-editor-optional-add">
      <Button size="sm" variant="secondary" onClick={onClick}>
        + Add {label}
      </Button>
      {onSetNull ? (
        <Button size="sm" variant="ghost" onClick={onSetNull}>
          Set null
        </Button>
      ) : null}
      {onRemoveNull ? (
        <IconButton
          ariaLabel={`Remove null override for ${label}`}
          title="Remove override"
          variant="danger"
          onClick={onRemoveNull}
        >
          ✕
        </IconButton>
      ) : null}
    </div>
  );
}
