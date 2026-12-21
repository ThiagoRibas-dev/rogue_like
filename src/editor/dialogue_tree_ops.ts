/**
 * @file Pure RFC 6902 patch builders for DialogueTree CRUD, atomic node ID renaming,
 * and option deletion/reordering. Mirrors `faction_matrix_ops.ts` SPOC pattern.
 */

import type { DialogueNode, DialogueOption, DialogueTree } from '../types/dialogue.types.ts';
import type { PatchOperation } from '../utils/json-patch.ts';
import { validateEditorRecordId } from './editor_id_validation.ts';

function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

/** Result returned by pure dialogue tree patch builders. */
export type DialogueOpsResult =
  | { readonly ok: true; readonly ops: ReadonlyArray<PatchOperation>; readonly focusNodeId?: string | undefined }
  | { readonly ok: false; readonly error: string };

/**
 * Builds patch operations creating a new dialogue node with a validated unique ID.
 */
export function buildAddDialogueNodeOps(
  dialoguePath: string,
  tree: DialogueTree,
  rawNodeId: string
): DialogueOpsResult {
  const newId = rawNodeId.trim();
  const err = validateEditorRecordId(newId, Object.keys(tree.nodes));
  if (err) return { ok: false, error: err };

  const newNode: DialogueNode = {
    id: newId,
    text: 'New dialogue response.',
    options: []
  };
  return {
    ok: true,
    focusNodeId: newId,
    ops: [{ op: 'add', path: `${dialoguePath}/nodes/${escapePointerSegment(newId)}`, value: newNode }]
  };
}

/**
 * Builds atomic RFC 6902 patch operations renaming a dialogue node and rewriting every reference
 * (`startNodeId`, `onKnownNodeId`, `onUnknownNodeId`, and every `options[].nextNodeId`) across the tree.
 */
export function buildRenameDialogueNodeOps(
  dialoguePath: string,
  tree: DialogueTree,
  oldNodeId: string,
  rawNewNodeId: string
): DialogueOpsResult {
  const newNodeId = rawNewNodeId.trim();
  const sourceNode = tree.nodes[oldNodeId];
  if (!sourceNode) {
    return { ok: false, error: `Source node "${oldNodeId}" was not found.` };
  }
  if (newNodeId === oldNodeId) {
    return { ok: true, ops: [], focusNodeId: oldNodeId };
  }
  const err = validateEditorRecordId(newNodeId, Object.keys(tree.nodes));
  if (err) return { ok: false, error: err };

  const ops: PatchOperation[] = [];
  const escapedOld = escapePointerSegment(oldNodeId);
  const escapedNew = escapePointerSegment(newNodeId);

  const clonedNode: DialogueNode = {
    ...structuredClone(sourceNode),
    id: newNodeId
  };

  ops.push({ op: 'remove', path: `${dialoguePath}/nodes/${escapedOld}` });
  ops.push({ op: 'add', path: `${dialoguePath}/nodes/${escapedNew}`, value: clonedNode });

  if (tree.startNodeId === oldNodeId) {
    ops.push({ op: 'replace', path: `${dialoguePath}/startNodeId`, value: newNodeId });
  }

  for (const [nodeKey, node] of Object.entries(tree.nodes)) {
    const targetNodePath =
      nodeKey === oldNodeId
        ? `${dialoguePath}/nodes/${escapedNew}`
        : `${dialoguePath}/nodes/${escapePointerSegment(nodeKey)}`;

    if (node.onKnownNodeId === oldNodeId) {
      ops.push({ op: 'replace', path: `${targetNodePath}/onKnownNodeId`, value: newNodeId });
    }
    if (node.onUnknownNodeId === oldNodeId) {
      ops.push({ op: 'replace', path: `${targetNodePath}/onUnknownNodeId`, value: newNodeId });
    }
    node.options.forEach((opt, idx) => {
      if (opt.nextNodeId === oldNodeId) {
        ops.push({ op: 'replace', path: `${targetNodePath}/options/${idx}/nextNodeId`, value: newNodeId });
      }
    });
  }

  return { ok: true, ops, focusNodeId: newNodeId };
}

/**
 * Builds patch operations deleting a dialogue node, guarding against deleting the last remaining node,
 * reassigning `startNodeId` if needed, and clearing any dangling node pointers across sibling nodes.
 */
export function buildDeleteDialogueNodeOps(
  dialoguePath: string,
  tree: DialogueTree,
  nodeId: string
): DialogueOpsResult {
  const allKeys = Object.keys(tree.nodes);
  if (!tree.nodes[nodeId]) {
    return { ok: false, error: `Node "${nodeId}" does not exist.` };
  }
  const remainingKeys = allKeys.filter((k) => k !== nodeId);
  if (remainingKeys.length === 0) {
    return { ok: false, error: 'A dialogue tree must retain at least one node.' };
  }

  const fallbackNodeId = remainingKeys[0]!;
  const ops: PatchOperation[] = [{ op: 'remove', path: `${dialoguePath}/nodes/${escapePointerSegment(nodeId)}` }];

  if (tree.startNodeId === nodeId) {
    ops.push({ op: 'replace', path: `${dialoguePath}/startNodeId`, value: fallbackNodeId });
  }

  for (const key of remainingKeys) {
    const node = tree.nodes[key];
    if (!node) continue;
    const nodePath = `${dialoguePath}/nodes/${escapePointerSegment(key)}`;
    if (node.onKnownNodeId === nodeId) {
      ops.push({ op: 'remove', path: `${nodePath}/onKnownNodeId` });
    }
    if (node.onUnknownNodeId === nodeId) {
      ops.push({ op: 'remove', path: `${nodePath}/onUnknownNodeId` });
    }
    node.options.forEach((opt, idx) => {
      if (opt.nextNodeId === nodeId) {
        ops.push({ op: 'remove', path: `${nodePath}/options/${idx}/nextNodeId` });
      }
    });
  }

  return { ok: true, ops, focusNodeId: fallbackNodeId };
}

/**
 * Builds patch operations deleting a single option from a dialogue node.
 */
export function buildDeleteDialogueOptionOps(
  dialoguePath: string,
  nodeId: string,
  optionIndex: number
): PatchOperation[] {
  if (optionIndex < 0) return [];
  return [{ op: 'remove', path: `${dialoguePath}/nodes/${escapePointerSegment(nodeId)}/options/${optionIndex}` }];
}

/**
 * Builds patch operations reordering an option within a dialogue node's `options` array.
 */
export function buildReorderDialogueOptionOps(
  dialoguePath: string,
  nodeId: string,
  options: ReadonlyArray<DialogueOption>,
  fromIndex: number,
  toIndex: number
): PatchOperation[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= options.length ||
    toIndex >= options.length
  ) {
    return [];
  }
  const moved = options[fromIndex];
  const nodeOptionsPath = `${dialoguePath}/nodes/${escapePointerSegment(nodeId)}/options`;
  return [
    { op: 'remove', path: `${nodeOptionsPath}/${fromIndex}` },
    { op: 'add', path: `${nodeOptionsPath}/${toIndex}`, value: moved }
  ];
}
