import { z } from 'zod';
import { buildDefaultValueForZodSchema } from '../../../../editor/default_record_builder.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import {
  type EditorFieldMeta,
  mergeEditorMeta,
  readDirectEditorMeta
} from '../../../../types/editor_metadata.types.ts';

export { buildDefaultValueForZodSchema };

/** Result of unwrapping `ZodOptional`, `ZodNullable`, `ZodDefault`, and `ZodEffects`. */
export interface UnwrappedZodSchema {
  readonly inner: z.ZodTypeAny;
  readonly isOptional: boolean;
  readonly editorMeta?: EditorFieldMeta | undefined;
}

/**
 * Unwraps nested wrapper schemas (`ZodOptional`, `ZodNullable`, `ZodDefault`, `ZodEffects`)
 * while tracking optionality and accumulating merged `EditorFieldMeta` outer-over-inner.
 */
export function unwrapZodFieldSchema(schema: z.ZodTypeAny): UnwrappedZodSchema {
  let inner = schema;
  let isOptional = false;
  let editorMeta = readDirectEditorMeta(inner);

  for (;;) {
    if (inner instanceof z.ZodOptional) {
      isOptional = true;
      inner = (inner as z.ZodOptional<z.ZodTypeAny>).unwrap();
      editorMeta = mergeEditorMeta(editorMeta, readDirectEditorMeta(inner));
      continue;
    }
    if (inner instanceof z.ZodNullable) {
      isOptional = true;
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
    break;
  }

  return editorMeta ? { inner, isOptional, editorMeta } : { inner, isOptional };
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
