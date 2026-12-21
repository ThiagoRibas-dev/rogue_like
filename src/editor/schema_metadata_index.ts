import { z } from 'zod';
import { CampaignDataSchema } from '../types/campaign.types.ts';
import { type EditorFieldMeta, mergeEditorMeta, readDirectEditorMeta } from '../types/editor_metadata.types.ts';

/** Internal trie node representing a structural AST location inside a Zod schema. */
interface SchemaTrieNode {
  meta?: EditorFieldMeta | undefined;
  keyMeta?: EditorFieldMeta | undefined;
  ambiguousReferenceLookup: boolean;
  readonly children: Map<string, SchemaTrieNode>;
  wildcardChild?: SchemaTrieNode | undefined;
  discriminatorKey?: string | undefined;
  discriminatedBranches?: Map<string, SchemaTrieNode> | undefined;
}

/**
 * Cycle-safe, `WeakMap`-cached AST metadata index built directly from a root Zod schema
 * (typically `CampaignDataSchema`).
 */
export interface SchemaMetadataIndex {
  readonly root: SchemaTrieNode;
  readonly pathMeta: ReadonlyMap<string, EditorFieldMeta>;
}

const schemaIndexCache = new WeakMap<object, SchemaMetadataIndex>();

function createTrieNode(): SchemaTrieNode {
  return {
    ambiguousReferenceLookup: false,
    children: new Map<string, SchemaTrieNode>()
  };
}

function unwrapWithMeta(schema: z.ZodTypeAny): {
  readonly inner: z.ZodTypeAny;
  readonly meta: EditorFieldMeta | undefined;
} {
  let curr: z.ZodTypeAny = schema;
  let merged: EditorFieldMeta | undefined = readDirectEditorMeta(curr);

  while (
    curr instanceof z.ZodOptional ||
    curr instanceof z.ZodNullable ||
    curr instanceof z.ZodDefault ||
    curr instanceof z.ZodEffects
  ) {
    if (curr instanceof z.ZodDefault) {
      curr = curr.removeDefault();
    } else if (curr instanceof z.ZodEffects) {
      curr = curr.innerType();
    } else {
      curr = (curr as z.ZodOptional<z.ZodTypeAny>).unwrap();
    }
    merged = mergeEditorMeta(merged, readDirectEditorMeta(curr));
  }

  return { inner: curr, meta: merged };
}

function sanitizeMeta(node: SchemaTrieNode): EditorFieldMeta | undefined {
  if (!node.meta) return undefined;
  if (!node.ambiguousReferenceLookup) return node.meta;
  const { referenceLookup: _dropped, ...rest } = node.meta;
  if (!rest.inlineCreateTarget && !rest.widgetHint && !rest.workbenchGroup) {
    return undefined;
  }
  return rest;
}

function applyIncomingMeta(node: SchemaTrieNode, incoming: EditorFieldMeta | undefined): void {
  if (!incoming) return;
  if (
    node.meta?.referenceLookup &&
    incoming.referenceLookup &&
    node.meta.referenceLookup !== incoming.referenceLookup
  ) {
    node.ambiguousReferenceLookup = true;
  }
  node.meta = mergeEditorMeta(node.meta, incoming);
}

function mergeBranchIntoNode(target: SchemaTrieNode, branch: SchemaTrieNode, markMissingRefConflicts: boolean): void {
  applyIncomingMeta(target, branch.meta);
  if (branch.keyMeta) {
    target.keyMeta = mergeEditorMeta(target.keyMeta, branch.keyMeta);
  }
  if (branch.ambiguousReferenceLookup) {
    target.ambiguousReferenceLookup = true;
  }

  for (const [key, branchChild] of branch.children.entries()) {
    const existing = target.children.get(key);
    if (!existing) {
      const clone = createTrieNode();
      target.children.set(key, clone);
      mergeBranchIntoNode(clone, branchChild, false);
      continue;
    }

    if (markMissingRefConflicts) {
      const existingRef = existing.ambiguousReferenceLookup ? undefined : existing.meta?.referenceLookup;
      const incomingRef = branchChild.ambiguousReferenceLookup ? undefined : branchChild.meta?.referenceLookup;
      if (existingRef !== incomingRef && (existingRef !== undefined || incomingRef !== undefined)) {
        existing.ambiguousReferenceLookup = true;
      }
    }
    mergeBranchIntoNode(existing, branchChild, markMissingRefConflicts);
  }

  if (branch.wildcardChild) {
    if (!target.wildcardChild) {
      target.wildcardChild = createTrieNode();
    }
    mergeBranchIntoNode(target.wildcardChild, branch.wildcardChild, markMissingRefConflicts);
  }
}

function indexSchemaIntoNode(schema: z.ZodTypeAny, node: SchemaTrieNode, activeStack: Set<z.ZodTypeAny>): void {
  const { inner, meta } = unwrapWithMeta(schema);
  if (activeStack.has(schema) || activeStack.has(inner)) return;
  activeStack.add(schema);
  activeStack.add(inner);

  applyIncomingMeta(node, meta);

  const cleanup = (): void => {
    activeStack.delete(schema);
    activeStack.delete(inner);
  };

  if (inner instanceof z.ZodLazy) {
    const resolved = (inner._def as { readonly getter: () => z.ZodTypeAny }).getter();
    indexSchemaIntoNode(resolved, node, activeStack);
    cleanup();
    return;
  }

  if (inner instanceof z.ZodObject) {
    const shape = inner.shape as Record<string, z.ZodTypeAny>;
    for (const [key, propSchema] of Object.entries(shape)) {
      let child = node.children.get(key);
      if (!child) {
        child = createTrieNode();
        node.children.set(key, child);
      }
      indexSchemaIntoNode(propSchema, child, activeStack);
    }
    cleanup();
    return;
  }

  if (inner instanceof z.ZodRecord) {
    const { meta: keyMeta } = unwrapWithMeta(inner.keySchema as z.ZodTypeAny);
    if (keyMeta) {
      node.keyMeta = mergeEditorMeta(node.keyMeta, keyMeta);
    }
    if (!node.wildcardChild) {
      node.wildcardChild = createTrieNode();
    }
    indexSchemaIntoNode(inner.valueSchema as z.ZodTypeAny, node.wildcardChild, activeStack);
    cleanup();
    return;
  }

  if (inner instanceof z.ZodArray) {
    if (!node.wildcardChild) {
      node.wildcardChild = createTrieNode();
    }
    indexSchemaIntoNode(inner.element as z.ZodTypeAny, node.wildcardChild, activeStack);
    cleanup();
    return;
  }

  if (inner instanceof z.ZodDiscriminatedUnion) {
    const discKey = inner.discriminator;
    const branches = new Map<string, SchemaTrieNode>();
    node.discriminatorKey = discKey;
    node.discriminatedBranches = branches;

    for (const [discValue, optionSchema] of inner.optionsMap.entries()) {
      const branchNode = createTrieNode();
      indexSchemaIntoNode(optionSchema as z.ZodTypeAny, branchNode, activeStack);
      branches.set(String(discValue), branchNode);
      mergeBranchIntoNode(node, branchNode, true);
    }
    cleanup();
    return;
  }

  if (inner instanceof z.ZodUnion) {
    const options = inner.options as ReadonlyArray<z.ZodTypeAny>;
    for (const optionSchema of options) {
      const branchNode = createTrieNode();
      indexSchemaIntoNode(optionSchema, branchNode, activeStack);
      mergeBranchIntoNode(node, branchNode, true);
    }
    cleanup();
    return;
  }

  if (inner instanceof z.ZodTuple) {
    const items = inner.items as ReadonlyArray<z.ZodTypeAny>;
    for (const itemSchema of items) {
      if (!node.wildcardChild) {
        node.wildcardChild = createTrieNode();
      }
      indexSchemaIntoNode(itemSchema, node.wildcardChild, activeStack);
    }
  }

  cleanup();
}

function collectPathMeta(node: SchemaTrieNode, prefix: string, out: Map<string, EditorFieldMeta>): void {
  const cleanMeta = sanitizeMeta(node);
  if (cleanMeta && prefix) {
    out.set(prefix, cleanMeta);
  }
  for (const [key, child] of node.children.entries()) {
    collectPathMeta(child, `${prefix}/${key}`, out);
  }
  if (node.wildcardChild) {
    collectPathMeta(node.wildcardChild, `${prefix}/*`, out);
  }
}

/**
 * Builds (or retrieves from `WeakMap` cache) the structural AST metadata index for a Zod schema.
 * Cycle-safe via per-branch recursion stack tracking.
 *
 * @param rootSchema Root Zod schema (e.g. `CampaignDataSchema`).
 * @returns Cached or newly constructed `SchemaMetadataIndex`.
 */
export function buildSchemaFieldMetaIndex(rootSchema: z.ZodTypeAny): SchemaMetadataIndex {
  const cached = schemaIndexCache.get(rootSchema);
  if (cached) return cached;

  const root = createTrieNode();
  const activeStack = new Set<z.ZodTypeAny>();
  indexSchemaIntoNode(rootSchema, root, activeStack);

  const pathMeta = new Map<string, EditorFieldMeta>();
  collectPathMeta(root, '', pathMeta);

  const built: SchemaMetadataIndex = { root, pathMeta };
  schemaIndexCache.set(rootSchema, built);
  return built;
}

/**
 * Returns the cached AST `SchemaMetadataIndex` for `CampaignDataSchema`.
 *
 * @returns Singleton cached `SchemaMetadataIndex` for campaign documents.
 */
export function getCampaignSchemaMetaIndex(): SchemaMetadataIndex {
  return buildSchemaFieldMetaIndex(CampaignDataSchema);
}

function stepRuntimeValue(currentValue: unknown, segment: string): unknown {
  if (currentValue === null || currentValue === undefined) return undefined;
  if (Array.isArray(currentValue)) {
    const idx = Number(segment);
    if (!Number.isInteger(idx) || idx < 0 || idx >= currentValue.length) return undefined;
    return currentValue[idx];
  }
  if (typeof currentValue === 'object') {
    return (currentValue as Record<string, unknown>)[segment];
  }
  return undefined;
}

function resolveNodeForPath(
  index: SchemaMetadataIndex,
  jsonPath: string,
  rootDocument?: unknown
): SchemaTrieNode | undefined {
  const segments = jsonPath.split('/').filter(Boolean);
  if (segments.length === 0) {
    return index.root;
  }

  let node: SchemaTrieNode | undefined = index.root;
  let runtimeVal: unknown = rootDocument;

  for (const segment of segments) {
    if (!node) return undefined;

    if (
      node.discriminatorKey &&
      node.discriminatedBranches &&
      runtimeVal &&
      typeof runtimeVal === 'object' &&
      !Array.isArray(runtimeVal)
    ) {
      const discVal = (runtimeVal as Record<string, unknown>)[node.discriminatorKey];
      if (typeof discVal === 'string') {
        const branchNode = node.discriminatedBranches.get(discVal);
        if (branchNode) {
          node = branchNode;
        }
      }
    }

    const nextNode: SchemaTrieNode | undefined = node.children.get(segment) ?? node.wildcardChild;
    node = nextNode;
    runtimeVal = stepRuntimeValue(runtimeVal, segment);
  }

  return node;
}

/**
 * Resolves declarative `EditorFieldMeta` for a concrete JSON pointer path (e.g.
 * `/deities/helm/avatarTemplateId`, `/demographicProfiles/village/cohortTemplateByOccupation/farmer`,
 * or `/triggers/t1/conditions/0/target`) by traversing the schema AST trie.
 *
 * @param index Prebuilt AST metadata index.
 * @param jsonPath Concrete JSON pointer path (slash-separated).
 * @param rootDocument Optional live document enabling discriminated-union branch disambiguation.
 * @returns Merged `EditorFieldMeta` at the target path, or `undefined` if none is annotated.
 */
export function resolveSchemaFieldMetaForPath(
  index: SchemaMetadataIndex,
  jsonPath: string,
  rootDocument?: unknown
): EditorFieldMeta | undefined {
  const node = resolveNodeForPath(index, jsonPath, rootDocument);
  return node ? sanitizeMeta(node) : undefined;
}

/**
 * Resolves declarative `EditorFieldMeta` attached to the *key* schema of a `z.ZodRecord`
 * at `jsonPath` (e.g. `/rules/spawning/spawnWeights` -> `{ referenceLookup: 'entity' }`).
 * Kept isolated from `wildcardChild` value metadata so numeric values are never treated as refs.
 *
 * @param index Prebuilt AST metadata index.
 * @param jsonPath Concrete JSON pointer path pointing to the record map object.
 * @param rootDocument Optional live document enabling discriminated-union branch disambiguation.
 * @returns Key-level `EditorFieldMeta` if annotated, or `undefined`.
 */
export function resolveSchemaRecordKeyMetaForPath(
  index: SchemaMetadataIndex,
  jsonPath: string,
  rootDocument?: unknown
): EditorFieldMeta | undefined {
  const node = resolveNodeForPath(index, jsonPath, rootDocument);
  return node?.keyMeta;
}
