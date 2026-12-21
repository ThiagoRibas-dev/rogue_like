import type { JSX } from 'preact';
import { z } from 'zod';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import {
  getCampaignSchemaMetaIndexForRuleset,
  resolveCartridgeSchemaForPath
} from '../../../../editor/ruleset_editor_bridge.ts';
import { resolveSchemaFieldMetaForPath } from '../../../../editor/schema_metadata_index.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import { mergeEditorMeta } from '../../../../types/editor_metadata.types.ts';
import { getReferenceOptions } from '../../ui_utils.ts';
import { ZodArrayField, ZodObjectField, ZodTupleField } from './ZodFormContainers.tsx';
import { AddOptionalFieldButton, ZodPrimitiveField } from './ZodFormPrimitives.tsx';
import { ZodRecordEditor } from './ZodRecordEditor.tsx';
import { ZodUnionEditor } from './ZodUnionEditor.tsx';
import { buildDefaultValueForZodSchema, collectFieldErrors, unwrapZodFieldSchema } from './zod_form_helpers.ts';
import { TagChipsField } from '../widgets/TagChipsField.tsx';

const MAX_ZOD_FORM_DEPTH = 8;

/** Props for recursive `<ZodFormRenderer />`. */
export interface ZodFormRendererProps {
  readonly controller: EditorController;
  readonly schema: z.ZodTypeAny;
  readonly value: unknown;
  readonly basePath: string;
  readonly depth?: number | undefined;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
  readonly labelOverride?: string | undefined;
}

/**
 * Recursive Preact form generator dispatching any Zod schema node to typed UI primitives,
 * record dictionary editors, discriminated union selectors, or collapsible object accordions.
 */
export function ZodFormRenderer({
  controller,
  schema,
  value,
  basePath,
  depth = 0,
  errors,
  labelOverride
}: ZodFormRendererProps): JSX.Element {
  const doc = controller.getDocument();
  const rulesetId = doc.manifest?.rulesetId;
  const effectiveSchema = resolveCartridgeSchemaForPath(basePath, schema, rulesetId);
  const {
    inner,
    isOptional,
    isNullable,
    isExplicitlyOptional,
    editorMeta: schemaMeta
  } = unwrapZodFieldSchema(effectiveSchema);
  const clearAsNull = isNullable && !isExplicitlyOptional;
  const canSetNull = isNullable && isExplicitlyOptional;
  const astMeta = resolveSchemaFieldMetaForPath(getCampaignSchemaMetaIndexForRuleset(rulesetId), basePath, doc);
  const editorMeta = mergeEditorMeta(schemaMeta, astMeta);
  const key = basePath.split('/').pop() || 'Field';
  const label = labelOverride ?? (inner.description || effectiveSchema.description || key);
  const hasValue = value !== undefined && value !== null;

  if (depth > MAX_ZOD_FORM_DEPTH) {
    return (
      <div className="ui-editor-field-row" data-field-path={basePath}>
        <span className="ui-editor-muted">
          {label}: maximum nesting depth reached (edit raw JSON to inspect deeper levels).
        </span>
      </div>
    );
  }

  if (isOptional && !hasValue) {
    const isNullVal = value === null;
    return (
      <div
        data-field-path={basePath}
        data-widget-hint={editorMeta?.widgetHint}
        data-inline-create-target={editorMeta?.inlineCreateTarget}
        data-workbench-group={editorMeta?.workbenchGroup}
      >
        <AddOptionalFieldButton
          label={isNullVal || clearAsNull ? `${label} (currently null)` : label}
          onClick={() =>
            controller.applyOperations([{ op: 'add', path: basePath, value: buildDefaultValueForZodSchema(inner) }])
          }
          onSetNull={
            canSetNull && !isNullVal
              ? () => controller.applyOperations([{ op: 'add', path: basePath, value: null }])
              : undefined
          }
          onRemoveNull={
            canSetNull && isNullVal ? () => controller.applyOperations([{ op: 'remove', path: basePath }]) : undefined
          }
        />
      </div>
    );
  }

  if (inner instanceof z.ZodObject) {
    return (
      <ZodObjectField
        controller={controller}
        schema={inner}
        value={value}
        basePath={basePath}
        label={label}
        isOptional={isOptional}
        clearAsNull={clearAsNull}
        depth={depth}
        errors={errors}
        editorMeta={editorMeta}
      />
    );
  }

  if (inner instanceof z.ZodRecord) {
    return (
      <ZodRecordEditor
        controller={controller}
        schema={inner as z.ZodRecord<z.ZodTypeAny, z.ZodTypeAny>}
        value={value as Record<string, unknown> | undefined}
        basePath={basePath}
        label={label}
        isOptional={isOptional}
        clearAsNull={clearAsNull}
        depth={depth}
        errors={errors}
        editorMeta={editorMeta}
      />
    );
  }

  if (inner instanceof z.ZodDiscriminatedUnion || inner instanceof z.ZodUnion) {
    return (
      <ZodUnionEditor
        controller={controller}
        schema={
          inner as
            | z.ZodDiscriminatedUnion<string, ReadonlyArray<z.ZodDiscriminatedUnionOption<string>>>
            | z.ZodUnion<[z.ZodTypeAny, ...z.ZodTypeAny[]]>
        }
        value={value}
        basePath={basePath}
        label={label}
        isOptional={isOptional}
        clearAsNull={clearAsNull}
        depth={depth}
        errors={errors}
      />
    );
  }

  if (inner instanceof z.ZodArray) {
    const elementInner = unwrapZodFieldSchema(inner.element).inner;
    const isStringArray = elementInner instanceof z.ZodString;
    if (isStringArray && (editorMeta?.widgetHint === 'tag_chips' || key.toLowerCase().includes('tag'))) {
      const options = getReferenceOptions(key, doc, basePath, editorMeta?.referenceLookup ?? 'tag') ?? [];
      const { exact } = collectFieldErrors(errors, basePath);
      const firstIssue = exact[0];
      return (
        <div
          data-field-path={basePath}
          data-widget-hint={editorMeta?.widgetHint ?? 'tag_chips'}
          data-workbench-group={editorMeta?.workbenchGroup}
        >
          <TagChipsField
            label={label}
            value={Array.isArray(value) ? (value as string[]) : []}
            doc={doc}
            extraOptions={options}
            hint={firstIssue?.fixSuggestion ? `💡 Fix: ${firstIssue.fixSuggestion}` : undefined}
            error={firstIssue?.message}
            onChange={(next) => controller.applyOperations([{ op: 'add', path: basePath, value: next }], true)}
          />
        </div>
      );
    }

    return (
      <ZodArrayField
        controller={controller}
        schema={inner as z.ZodArray<z.ZodTypeAny>}
        value={Array.isArray(value) ? value : undefined}
        basePath={basePath}
        label={label}
        isOptional={isOptional}
        clearAsNull={clearAsNull}
        depth={depth}
        errors={errors}
        editorMeta={editorMeta}
      />
    );
  }

  if (inner instanceof z.ZodTuple) {
    return (
      <ZodTupleField
        controller={controller}
        schema={inner as z.ZodTuple<[z.ZodTypeAny, ...z.ZodTypeAny[]] | [], z.ZodTypeAny | null>}
        value={Array.isArray(value) ? value : undefined}
        basePath={basePath}
        label={label}
        isOptional={isOptional}
        clearAsNull={clearAsNull}
        depth={depth}
        errors={errors}
        editorMeta={editorMeta}
      />
    );
  }

  const { exact } = collectFieldErrors(errors, basePath);

  return (
    <ZodPrimitiveField
      controller={controller}
      schema={inner}
      value={hasValue ? value : undefined}
      basePath={basePath}
      label={label}
      isOptional={isOptional}
      clearAsNull={clearAsNull}
      canSetNull={canSetNull}
      exactErrors={exact}
      editorMeta={editorMeta}
    />
  );
}
