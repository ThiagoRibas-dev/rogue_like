import { z } from 'zod';
import { buildDefaultValueForZodSchema } from '../../../../editor/default_record_builder.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import {
  type EditorFieldMeta,
  mergeEditorMeta,
  readDirectEditorMeta
} from '../../../../types/editor_metadata.types.ts';

import type { PatchOperation } from '../../../../utils/json-patch.ts';

export { buildDefaultValueForZodSchema };

/** Result of unwrapping `ZodOptional`, `ZodNullable`, `ZodDefault`, `ZodEffects`, and `ZodLazy`. */
export interface UnwrappedZodSchema {
  readonly inner: z.ZodTypeAny;
  readonly isOptional: boolean;
  readonly isNullable: boolean;
  readonly isExplicitlyOptional: boolean;
  readonly editorMeta?: EditorFieldMeta | undefined;
}

/**
 * Unwraps nested wrapper schemas (`ZodOptional`, `ZodNullable`, `ZodDefault`, `ZodEffects`, `ZodLazy`)
 * while tracking optionality/nullability separately and accumulating merged `EditorFieldMeta` outer-over-inner.
 */
export function unwrapZodFieldSchema(schema: z.ZodTypeAny): UnwrappedZodSchema {
  let inner = schema;
  let isOptional = false;
  let isNullable = false;
  let isExplicitlyOptional = false;
  let editorMeta = readDirectEditorMeta(inner);
  const seen = new Set<z.ZodTypeAny>();

  for (;;) {
    if (seen.has(inner)) break;
    seen.add(inner);

    if (inner instanceof z.ZodOptional) {
      isOptional = true;
      isExplicitlyOptional = true;
      inner = (inner as z.ZodOptional<z.ZodTypeAny>).unwrap();
      editorMeta = mergeEditorMeta(editorMeta, readDirectEditorMeta(inner));
      continue;
    }
    if (inner instanceof z.ZodNullable) {
      isOptional = true;
      isNullable = true;
      inner = (inner as z.ZodNullable<z.ZodTypeAny>).unwrap();
      editorMeta = mergeEditorMeta(editorMeta, readDirectEditorMeta(inner));
      continue;
    }
    if (inner instanceof z.ZodDefault) {
      inner = (inner as z.ZodDefault<z.ZodTypeAny>).removeDefault();
      editorMeta = mergeEditorMeta(editorMeta, readDirectEditorMeta(inner));
      continue;
    }
    if (inner instanceof z.ZodEffects) {
      inner = (inner as z.ZodEffects<z.ZodTypeAny>).innerType();
      editorMeta = mergeEditorMeta(editorMeta, readDirectEditorMeta(inner));
      continue;
    }
    if (inner instanceof z.ZodLazy) {
      const next = (inner as z.ZodLazy<z.ZodTypeAny>).schema;
      if (seen.has(next)) break;
      inner = next;
      editorMeta = mergeEditorMeta(editorMeta, readDirectEditorMeta(inner));
      continue;
    }
    break;
  }

  return editorMeta
    ? { inner, isOptional, isNullable, isExplicitlyOptional, editorMeta }
    : { inner, isOptional, isNullable, isExplicitlyOptional };
}

/**
 * Filters validation errors matching exact path or strict descendant paths.
 */
export function collectFieldErrors(
  errors: ReadonlyArray<ValidationError> | undefined,
  basePath: string
): { readonly exact: ReadonlyArray<ValidationError>; readonly descendantCount: number } {
  if (!errors || errors.length === 0) {
    return { exact: [], descendantCount: 0 };
  }
  const exact: ValidationError[] = [];
  let descendantCount = 0;
  const prefix = `${basePath}/`;
  for (const err of errors) {
    if (err.path === basePath) {
      exact.push(err);
    } else if (err.path.startsWith(prefix)) {
      descendantCount += 1;
    }
  }
  return { exact, descendantCount };
}

/**
 * Builds an RFC 6902 patch operation setting `nextVal` at `basePath` against `doc`.
 * Emits `op: 'replace'` whenever targeting an existing array index or existing object key,
 * preventing RFC 6902 array `op: 'add'` splice corruption on `ZodTupleField` and primitive `ZodArrayField`.
 */
export function buildSetFieldValueOp(doc: unknown, basePath: string, nextVal: unknown): PatchOperation {
  const segments = basePath
    .split('/')
    .filter((s, i) => i > 0 || s !== '')
    .map((seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (segments.length === 0) {
    return { op: 'add', path: basePath, value: nextVal };
  }

  let parent: unknown = doc;
  for (let i = 0; i < segments.length - 1; i++) {
    if (parent === null || typeof parent !== 'object') {
      parent = undefined;
      break;
    }
    parent = (parent as Record<string, unknown>)[segments[i]!];
  }

  const targetKey = segments[segments.length - 1]!;
  if (Array.isArray(parent)) {
    const idx = Number.parseInt(targetKey, 10);
    if (Number.isInteger(idx) && idx >= 0 && idx < parent.length) {
      return { op: 'replace', path: basePath, value: nextVal };
    }
    return { op: 'add', path: basePath, value: nextVal };
  }

  if (parent !== null && typeof parent === 'object' && Object.prototype.hasOwnProperty.call(parent, targetKey)) {
    return { op: 'replace', path: basePath, value: nextVal };
  }
  return { op: 'add', path: basePath, value: nextVal };
}
