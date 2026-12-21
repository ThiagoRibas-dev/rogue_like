import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { z } from 'zod';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { collapsePath, expandAncestors, isPathExpanded } from '../../../../editor/validation_navigator.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import type { UtilityConsideration } from '../../../../types/campaign/entity.ts';
import type { SchemeRecipe } from '../../../../types/campaign/social.ts';
import type { ScheduleBlockSpec } from '../../../../types/components/actor_components.types.ts';
import type { EditorFieldMeta } from '../../../../types/editor_metadata.types.ts';
import type { Quest } from '../../../../types/quests.types.ts';
import { Accordion } from '../../primitives/Accordion.tsx';
import { Button, IconButton } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { SpriteThumbnail } from '../../primitives/SpriteThumbnail.tsx';
import { QuestTopologyView } from '../widgets/QuestTopologyView.tsx';
import { Schedule24hStripWidget } from '../widgets/Schedule24hStripWidget.tsx';
import { SchemeTopologyView } from '../widgets/SchemeTopologyView.tsx';
import { UtilityCurveSvgWidget } from '../widgets/UtilityCurveSvgWidget.tsx';
import { ZodFormRenderer } from './ZodFormRenderer.tsx';
import { buildDefaultValueForZodSchema, collectFieldErrors } from './zod_form_helpers.ts';

/** Runtime-only transient schema properties managed by loaders, hidden from manual editor forms. */
const HIDDEN_TRANSIENT_FORM_KEYS = new Set<string>(['loadedSpritePacks', 'srcBasePath']);

/** Props for `<ZodObjectField />`. */
export interface ZodObjectFieldProps {
  readonly controller: EditorController;
  readonly schema: z.ZodObject<z.ZodRawShape>;
  readonly value: unknown;
  readonly basePath: string;
  readonly label: string;
  readonly isOptional: boolean;
  readonly clearAsNull?: boolean | undefined;
  readonly depth?: number | undefined;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
  readonly editorMeta?: EditorFieldMeta | undefined;
}

/**
 * Collapsible Preact `<Accordion />` object form syncing expansion state with `validation_navigator.ts`.
 */
export function ZodObjectField({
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
}: ZodObjectFieldProps): JSX.Element {
  const isTopLevel = basePath.split('/').filter(Boolean).length <= 2;
  const [, setLocalTick] = useState<number>(0);

  const safeObj = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const shape = schema.shape as Record<string, z.ZodTypeAny>;
  const { descendantCount, exact } = collectFieldErrors(errors, basePath);
  const totalIssues = descendantCount + exact.length;
  const expanded = isTopLevel ? true : isPathExpanded(basePath);

  const hasGlyphSwatch = 'glyph' in shape && 'fg' in shape && 'bg' in shape;
  const spriteIdVal = typeof safeObj.spriteId === 'string' && safeObj.spriteId.length > 0 ? safeObj.spriteId : null;
  const hasVisualSwatch = hasGlyphSwatch || spriteIdVal !== null;

  return (
    <div
      className="ui-editor-object"
      data-field-path={basePath}
      data-widget-hint={editorMeta?.widgetHint}
      data-inline-create-target={editorMeta?.inlineCreateTarget}
      data-workbench-group={editorMeta?.workbenchGroup}
    >
      <Accordion
        title={label}
        expanded={expanded}
        onToggle={(nextExpanded) => {
          if (nextExpanded) {
            expandAncestors(basePath);
          } else {
            collapsePath(basePath);
          }
          setLocalTick((t) => t + 1);
        }}
        badge={totalIssues > 0 ? <Badge tone="danger">{totalIssues}</Badge> : undefined}
        actions={
          isOptional ? (
            <IconButton
              ariaLabel={clearAsNull ? `Clear nullable object ${label}` : `Remove optional object ${label}`}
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
        {hasVisualSwatch ? (
          <div className="ui-editor-glyph-preview">
            {hasGlyphSwatch ? (
              <div
                className="ui-editor-glyph-preview__swatch"
                style={{
                  color: typeof safeObj.fg === 'string' ? safeObj.fg : '#ffffff',
                  backgroundColor: typeof safeObj.bg === 'string' ? safeObj.bg : '#000000'
                }}
              >
                {(typeof safeObj.glyph === 'string' && safeObj.glyph) || '?'}
              </div>
            ) : null}
            {spriteIdVal ? <SpriteThumbnail spriteId={spriteIdVal} sizePx={28} /> : null}
            <span className="ui-editor-glyph-preview__name">
              {(typeof safeObj.name === 'string' && safeObj.name) ||
                (typeof safeObj.id === 'string' && safeObj.id) ||
                ''}
            </span>
          </div>
        ) : null}

        {editorMeta?.widgetHint === 'utility_curve_svg' ? (
          <UtilityCurveSvgWidget consideration={safeObj as Partial<UtilityConsideration>} />
        ) : null}

        {editorMeta?.widgetHint === 'quest_graph' ? (
          <QuestTopologyView quest={safeObj as Partial<Quest>} basePath={basePath} doc={controller.getDocument()} />
        ) : null}

        {editorMeta?.widgetHint === 'scheme_graph' ? (
          <SchemeTopologyView
            scheme={safeObj as Partial<SchemeRecipe>}
            basePath={basePath}
            doc={controller.getDocument()}
          />
        ) : null}

        <div className="ui-editor-object__fields">
          {Object.entries(shape).map(([key, propSchema]) => {
            if (HIDDEN_TRANSIENT_FORM_KEYS.has(key)) return null;
            return (
              <ZodFormRenderer
                key={key}
                controller={controller}
                schema={propSchema}
                value={safeObj[key]}
                basePath={`${basePath}/${key}`}
                depth={depth + 1}
                errors={errors}
              />
            );
          })}
        </div>
      </Accordion>
    </div>
  );
}

/** Props for `<ZodArrayField />`. */
export interface ZodArrayFieldProps {
  readonly controller: EditorController;
  readonly schema: z.ZodArray<z.ZodTypeAny>;
  readonly value: ReadonlyArray<unknown> | undefined;
  readonly basePath: string;
  readonly label: string;
  readonly isOptional: boolean;
  readonly clearAsNull?: boolean | undefined;
  readonly depth?: number | undefined;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
  readonly editorMeta?: EditorFieldMeta | undefined;
}

/**
 * Reorderable Preact array editor with both HTML5 drag/drop and accessible Up/Down reorder buttons.
 */
export function ZodArrayField({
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
}: ZodArrayFieldProps): JSX.Element {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const safeArr = Array.isArray(value) ? value : [];

  const moveItem = (fromIndex: number, toIndex: number): void => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= safeArr.length) return;
    const moved = safeArr[fromIndex];
    controller.applyOperations([
      { op: 'remove', path: `${basePath}/${fromIndex}` },
      { op: 'add', path: `${basePath}/${toIndex}`, value: moved }
    ]);
  };

  const handleAdd = (): void => {
    const defaultItem = buildDefaultValueForZodSchema(schema.element);
    if (!Array.isArray(value)) {
      controller.applyOperations([{ op: 'add', path: basePath, value: [defaultItem] }]);
      return;
    }
    controller.applyOperations([{ op: 'add', path: `${basePath}/${safeArr.length}`, value: defaultItem }]);
  };

  return (
    <fieldset
      className="ui-editor-array"
      data-field-path={basePath}
      data-widget-hint={editorMeta?.widgetHint}
      data-inline-create-target={editorMeta?.inlineCreateTarget}
      data-workbench-group={editorMeta?.workbenchGroup}
    >
      <legend className="ui-editor-array__legend">
        <span>
          {label} ({safeArr.length})
        </span>
        {isOptional ? (
          <IconButton
            ariaLabel={clearAsNull ? `Clear nullable list ${label}` : `Remove list ${label}`}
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
      </legend>

      {editorMeta?.widgetHint === 'schedule_24h_strip' ? (
        <Schedule24hStripWidget
          blocks={safeArr as ReadonlyArray<Partial<ScheduleBlockSpec>>}
          basePath={basePath}
          title={`${label} (24h Strip)`}
        />
      ) : null}

      <div className="ui-editor-array__items">
        {safeArr.map((item, idx) => (
          <div
            key={`${basePath}_${idx}`}
            className="ui-editor-array__row"
            data-field-path={`${basePath}/${idx}`}
            draggable
            onDragStart={() => setDragIndex(idx)}
            onDragEnd={() => setDragIndex(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (dragIndex !== null) {
                moveItem(dragIndex, idx);
                setDragIndex(null);
              }
            }}
          >
            <span className="ui-editor-array__handle" title="Drag to reorder">
              ⠿
            </span>
            <div className="ui-editor-array__item-body">
              <ZodFormRenderer
                controller={controller}
                schema={schema.element}
                value={item}
                basePath={`${basePath}/${idx}`}
                depth={depth + 1}
                errors={errors}
                labelOverride={`Item #${idx + 1}`}
              />
            </div>
            <div className="ui-editor-array__row-actions">
              <IconButton
                ariaLabel={`Move item ${idx + 1} up`}
                disabled={idx === 0}
                onClick={() => moveItem(idx, idx - 1)}
              >
                ↑
              </IconButton>
              <IconButton
                ariaLabel={`Move item ${idx + 1} down`}
                disabled={idx === safeArr.length - 1}
                onClick={() => moveItem(idx, idx + 1)}
              >
                ↓
              </IconButton>
              <IconButton
                ariaLabel={`Remove item ${idx + 1}`}
                variant="danger"
                onClick={() => controller.applyOperations([{ op: 'remove', path: `${basePath}/${idx}` }])}
              >
                ✕
              </IconButton>
            </div>
          </div>
        ))}
      </div>

      <Button size="sm" variant="secondary" onClick={handleAdd}>
        + Add Item
      </Button>
    </fieldset>
  );
}

/** Props for `<ZodTupleField />`. */
export interface ZodTupleFieldProps {
  readonly controller: EditorController;
  readonly schema: z.ZodTuple<[z.ZodTypeAny, ...z.ZodTypeAny[]] | [], z.ZodTypeAny | null>;
  readonly value: ReadonlyArray<unknown> | undefined;
  readonly basePath: string;
  readonly label: string;
  readonly isOptional: boolean;
  readonly clearAsNull?: boolean | undefined;
  readonly depth?: number | undefined;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
  readonly editorMeta?: EditorFieldMeta | undefined;
}

/**
 * Positional tuple editor rendering typed child controls for every element of a `z.ZodTuple`
 * (eliminating raw JSON fallbacks on ranges, coordinate pairs, and level curves).
 */
export function ZodTupleField({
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
}: ZodTupleFieldProps): JSX.Element {
  const itemSchemas = schema.items as ReadonlyArray<z.ZodTypeAny>;
  const safeTuple = Array.isArray(value) ? value : [];
  const needsTupleInit = !Array.isArray(value) || value.length < itemSchemas.length;

  const effectiveController: EditorController = needsTupleInit
    ? new Proxy(controller, {
        get(target, prop) {
          if (prop === 'applyOperations') {
            return (ops: Parameters<EditorController['applyOperations']>[0], coalesce?: boolean): void => {
              const normalized = itemSchemas.map((itemSchema, idx) =>
                idx < safeTuple.length ? safeTuple[idx] : buildDefaultValueForZodSchema(itemSchema)
              );
              const initOp = {
                op: (Array.isArray(value) ? 'replace' : 'add') as 'replace' | 'add',
                path: basePath,
                value: normalized
              };
              const fixedOps = ops.map((op) => {
                if (op.op === 'add' && op.path.startsWith(`${basePath}/`)) {
                  const tail = op.path.slice(basePath.length + 1);
                  if (/^\d+$/.test(tail) && Number(tail) < normalized.length) {
                    return { ...op, op: 'replace' as const };
                  }
                }
                return op;
              });
              target.applyOperations([initOp, ...fixedOps], coalesce);
            };
          }
          const val: unknown = Reflect.get(target, prop, target);
          return typeof val === 'function' ? (val as (...args: unknown[]) => unknown).bind(target) : val;
        }
      })
    : controller;

  return (
    <fieldset
      className="ui-editor-tuple"
      data-field-path={basePath}
      data-widget-hint={editorMeta?.widgetHint}
      data-workbench-group={editorMeta?.workbenchGroup}
    >
      <legend className="ui-editor-array__legend">
        <span>{label}</span>
        {isOptional ? (
          <IconButton
            ariaLabel={clearAsNull ? `Clear nullable tuple ${label}` : `Remove tuple ${label}`}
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
      </legend>
      <div className="ui-editor-tuple__items">
        {itemSchemas.map((itemSchema, idx) => {
          const fallbackVal = buildDefaultValueForZodSchema(itemSchema);
          const itemVal = idx < safeTuple.length ? safeTuple[idx] : fallbackVal;
          return (
            <div key={`${basePath}_${idx}`} className="ui-editor-tuple__cell">
              <ZodFormRenderer
                controller={effectiveController}
                schema={itemSchema}
                value={itemVal}
                basePath={`${basePath}/${idx}`}
                depth={depth + 1}
                errors={errors}
                labelOverride={`[${idx}]`}
              />
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
