import type { JSX } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { z } from 'zod';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import {
  buildAddDialogueNodeOps,
  buildDeleteDialogueNodeOps,
  buildDeleteDialogueOptionOps,
  buildRenameDialogueNodeOps,
  buildReorderDialogueOptionOps
} from '../../../../editor/dialogue_tree_ops.ts';
import { validateEditorRecordId } from '../../../../editor/editor_id_validation.ts';
import {
  computeLayeredTopologyLayout,
  type TopologyEdgeInput,
  type TopologyNodeInput
} from '../../../../editor/topology_layout.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import { DialogueNodeSchema, DialogueOptionSchema, type DialogueTree } from '../../../../types/dialogue.types.ts';
import type { PatchOperation } from '../../../../utils/json-patch.ts';
import { Button, IconButton } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { Checkbox, FormField, Select, type SelectOption } from '../../primitives/FormControls.tsx';
import { ModalShell } from '../../primitives/ModalShell.tsx';
import { SearchableCombobox } from '../../primitives/SearchableCombobox.tsx';
import { dialogService } from '../../primitives/dialog_service.ts';
import { getReferenceOptions } from '../../ui_utils.ts';
import { escapeJsonPointerSegment } from '../editor_store.ts';
import { ZodFormRenderer } from '../forms/ZodFormRenderer.tsx';
import { unwrapZodFieldSchema } from '../forms/zod_form_helpers.ts';
import { TopologyGraphSvg } from '../widgets/TopologyGraphSvg.tsx';
import { DialogueSimulatorPanel } from './DialogueSimulatorPanel.tsx';

/** Props for `<DialogueEditor />`. */
export interface DialogueEditorProps {
  readonly controller: EditorController;
  readonly tree: DialogueTree;
  readonly basePath: string;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
}

const DYNAMIC_TYPE_OPTIONS: ReadonlyArray<SelectOption> = (() => {
  const inner = unwrapZodFieldSchema(DialogueNodeSchema.shape.dynamicType).inner;
  const schemaValues: ReadonlyArray<string> =
    inner instanceof z.ZodEnum ? (inner.options as ReadonlyArray<string>) : [];
  return [
    { value: 'none', label: 'None (Static)' },
    ...schemaValues.map((val) => ({ value: val, label: `Type: ${val}` }))
  ];
})();

function buildOptionalFieldOps(path: string, currentVal: unknown, nextVal: unknown): PatchOperation[] {
  if (nextVal === undefined || nextVal === '' || nextVal === false) {
    return currentVal !== undefined ? [{ op: 'remove', path }] : [];
  }
  if (currentVal === nextVal) return [];
  return [{ op: currentVal !== undefined ? 'replace' : 'add', path, value: nextVal }];
}

/**
 * Specialized Dialogue Tree Preact editor providing full node/option CRUD, atomic node ID
 * rename refactoring, tree & node language/hub controls, schema-derived `dynamicType`,
 * `<ModalShell>` option trigger editing, and `<DialogueSimulatorPanel />`.
 */
export function DialogueEditor({ controller, tree, basePath, errors }: DialogueEditorProps): JSX.Element {
  const [editingOption, setEditingOption] = useState<{ readonly nodeId: string; readonly optIdx: number } | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(tree.startNodeId ?? null);

  useEffect(() => {
    setSelectedNodeId(tree.startNodeId ?? null);
    setEditingOption(null);
  }, [basePath, tree.startNodeId]);

  const doc = controller.getDocument();
  const nodes = tree.nodes || {};
  const nodeKeys = Object.keys(nodes);
  const nodeIdOptions: SelectOption[] = nodeKeys.map((id) => ({ value: id, label: id }));
  const optionalNodeIdOptions: SelectOption[] = [{ value: '', label: '— None —' }, ...nodeIdOptions];
  const rumorOptions = getReferenceOptions('injectRumorId', doc) ?? [];
  const languageOptions: SelectOption[] = [
    { value: '', label: '— Default Language —' },
    ...(getReferenceOptions('languageId', doc, `${basePath}/languageId`, 'language') ?? [])
  ];

  const topologyLayout = useMemo(() => {
    const graphNodes: TopologyNodeInput[] = [];
    const graphEdges: TopologyEdgeInput[] = [];
    let hasEndSink = false;
    const END_SINK_ID = '__dialogue_end__';

    for (const [nodeId, node] of Object.entries(nodes)) {
      const safeNodeKey = escapeJsonPointerSegment(nodeId);
      const isStart = nodeId === tree.startNodeId;
      graphNodes.push({
        id: nodeId,
        label: nodeId,
        subtitle: node.dynamicType
          ? `${node.dynamicType} · ${node.options.length} opts`
          : `${node.options.length} options`,
        tone: isStart ? 'start' : 'default',
        targetPath: `${basePath}/nodes/${safeNodeKey}`
      });

      for (const opt of node.options) {
        if (opt.nextNodeId && opt.nextNodeId in nodes) {
          graphEdges.push({ from: nodeId, to: opt.nextNodeId, label: opt.text });
        } else if (!opt.nextNodeId) {
          hasEndSink = true;
          graphEdges.push({ from: nodeId, to: END_SINK_ID, label: opt.text, dashed: true });
        }
      }
    }

    if (hasEndSink) {
      graphNodes.push({
        id: END_SINK_ID,
        label: 'END',
        subtitle: 'exit dialogue',
        tone: 'muted'
      });
    }

    return computeLayeredTopologyLayout({
      nodes: graphNodes,
      edges: graphEdges,
      startNodeId: tree.startNodeId
    });
  }, [nodes, tree.startNodeId, basePath]);

  const handleAddNode = async (): Promise<void> => {
    const newNodeId = await dialogService.prompt({
      title: 'New Dialogue Node',
      placeholder: 'Enter Node ID',
      confirmLabel: 'Create',
      validator: (val) => validateEditorRecordId(val, nodeKeys)
    });
    if (!newNodeId) return;
    const res = buildAddDialogueNodeOps(basePath, tree, newNodeId);
    if (!res.ok) {
      await dialogService.alert({ title: 'Cannot Add Node', message: res.error });
      return;
    }
    controller.applyOperations([...res.ops], false);
    if (res.focusNodeId) setSelectedNodeId(res.focusNodeId);
  };

  const handleRenameNode = async (oldNodeId: string): Promise<void> => {
    const nextId = await dialogService.prompt({
      title: `Rename Node "${oldNodeId}"`,
      defaultValue: oldNodeId,
      placeholder: 'Enter new unique node ID',
      confirmLabel: 'Rename',
      validator: (val) => {
        const clean = val.trim();
        if (clean === oldNodeId) return null;
        return validateEditorRecordId(clean, nodeKeys);
      }
    });
    if (!nextId) return;
    const res = buildRenameDialogueNodeOps(basePath, tree, oldNodeId, nextId);
    if (!res.ok) {
      await dialogService.alert({ title: 'Cannot Rename Node', message: res.error });
      return;
    }
    if (res.ops.length > 0) {
      controller.applyOperations([...res.ops], false);
      if (res.focusNodeId) setSelectedNodeId(res.focusNodeId);
    }
  };

  const handleDeleteNode = async (nodeId: string): Promise<void> => {
    if (nodeKeys.length <= 1) {
      await dialogService.alert({
        title: 'Cannot Delete Node',
        message: 'A dialogue tree must retain at least one node.'
      });
      return;
    }
    const confirmed = await dialogService.confirm({
      title: `Delete Node "${nodeId}"?`,
      message: `This will remove "${nodeId}" and clear any option or fallback links pointing to it.`,
      confirmLabel: 'Delete Node',
      danger: true
    });
    if (!confirmed) return;
    const res = buildDeleteDialogueNodeOps(basePath, tree, nodeId);
    if (!res.ok) {
      await dialogService.alert({ title: 'Cannot Delete Node', message: res.error });
      return;
    }
    controller.applyOperations([...res.ops], false);
    if (editingOption?.nodeId === nodeId) setEditingOption(null);
    if (selectedNodeId === nodeId && res.focusNodeId) setSelectedNodeId(res.focusNodeId);
  };

  const handleAddOption = async (nodeId: string, optionCount: number): Promise<void> => {
    const newOptId = await dialogService.prompt({
      title: `New Option in "${nodeId}"`,
      placeholder: 'Enter Option ID',
      confirmLabel: 'Add Option',
      validator: (val) => validateEditorRecordId(val)
    });
    if (!newOptId) return;
    const cleanId = newOptId.trim();
    controller.applyOperations([
      {
        op: 'add',
        path: `${basePath}/nodes/${escapeJsonPointerSegment(nodeId)}/options/${optionCount}`,
        value: { id: cleanId, text: 'New Option', conditions: [], consequences: [] }
      }
    ]);
  };

  const modalOption =
    editingOption && nodes[editingOption.nodeId]?.options[editingOption.optIdx]
      ? nodes[editingOption.nodeId]!.options[editingOption.optIdx]
      : null;

  return (
    <div className="ui-editor-split">
      <div className="ui-editor-split__left">
        <div className="ui-editor-row--between">
          <h3>Dialogue: {tree.id}</h3>
          <Button size="sm" variant="primary" onClick={() => void handleAddNode()}>
            + Add Node
          </Button>
        </div>

        <div className="ui-editor-dialogue-meta">
          <FormField label="Start Node">
            <Select
              value={tree.startNodeId}
              ariaLabel="Dialogue startNodeId"
              options={nodeIdOptions}
              onChange={(val) =>
                controller.applyOperations(
                  [
                    {
                      op: tree.startNodeId !== undefined ? 'replace' : 'add',
                      path: `${basePath}/startNodeId`,
                      value: val
                    }
                  ],
                  false
                )
              }
            />
          </FormField>
          <FormField label="Default Language">
            <SearchableCombobox
              value={tree.languageId ?? ''}
              ariaLabel="Dialogue languageId"
              options={languageOptions}
              onChange={(val) => {
                const ops = buildOptionalFieldOps(`${basePath}/languageId`, tree.languageId, val);
                if (ops.length > 0) controller.applyOperations(ops, false);
              }}
            />
          </FormField>
        </div>

        <TopologyGraphSvg
          layout={topologyLayout}
          title="Dialogue Branching Topology"
          selectedNodeId={selectedNodeId}
          emptyMessage="Add dialogue nodes to visualize branching paths."
          onSelectNode={(node) => {
            if (!node.targetPath) return;
            setSelectedNodeId(node.id);
            if (typeof document !== 'undefined') {
              const el = document.querySelector<HTMLElement>(`[data-field-path="${node.targetPath}"]`);
              el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
              const focusable = el?.querySelector<HTMLElement>('textarea, input, select, button');
              focusable?.focus?.();
            }
          }}
        />

        <div className="ui-editor-node-list">
          {Object.entries(nodes).map(([nodeId, node]) => {
            const safeNodeKey = escapeJsonPointerSegment(nodeId);
            const nodePath = `${basePath}/nodes/${safeNodeKey}`;
            const dynamicType = node.dynamicType ?? 'none';
            const isStart = nodeId === tree.startNodeId;

            return (
              <div
                key={nodeId}
                className={`ui-editor-node-card${selectedNodeId === nodeId ? ' is-selected' : ''}`}
                data-field-path={nodePath}
              >
                <div className="ui-editor-node-card__header">
                  <strong>
                    Node: {nodeId} {isStart ? <Badge tone="success">START</Badge> : null}
                  </strong>
                  <div className="ui-editor-row">
                    {!isStart ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          controller.applyOperations(
                            [
                              {
                                op: tree.startNodeId !== undefined ? 'replace' : 'add',
                                path: `${basePath}/startNodeId`,
                                value: nodeId
                              }
                            ],
                            false
                          )
                        }
                      >
                        Set as Start
                      </Button>
                    ) : null}
                    <IconButton
                      ariaLabel={`Rename node ${nodeId}`}
                      title="Rename node & rewrite links"
                      onClick={() => void handleRenameNode(nodeId)}
                    >
                      ✎
                    </IconButton>
                    <IconButton
                      ariaLabel={`Delete node ${nodeId}`}
                      title="Delete node"
                      variant="danger"
                      disabled={nodeKeys.length <= 1}
                      onClick={() => void handleDeleteNode(nodeId)}
                    >
                      ✕
                    </IconButton>
                  </div>
                </div>

                <FormField label="Dialogue Text">
                  <textarea
                    className="ui-input ui-editor-textarea-sm"
                    value={node.text}
                    aria-label={`Dialogue text for ${nodeId}`}
                    onInput={(e) =>
                      controller.applyOperations(
                        [{ op: 'replace', path: `${nodePath}/text`, value: (e.target as HTMLTextAreaElement).value }],
                        true
                      )
                    }
                  />
                </FormField>

                <FormField label="Dynamic Type">
                  <Select
                    value={dynamicType}
                    ariaLabel={`Dynamic type for ${nodeId}`}
                    options={DYNAMIC_TYPE_OPTIONS}
                    onChange={(val) => {
                      const ops: PatchOperation[] = [];
                      if (val === 'none') {
                        if (node.dynamicType !== undefined) ops.push({ op: 'remove', path: `${nodePath}/dynamicType` });
                        if (node.injectRumorId !== undefined)
                          ops.push({ op: 'remove', path: `${nodePath}/injectRumorId` });
                      } else {
                        ops.push({
                          op: node.dynamicType !== undefined ? 'replace' : 'add',
                          path: `${nodePath}/dynamicType`,
                          value: val
                        });
                        if (val !== 'inject_rumor' && node.injectRumorId !== undefined) {
                          ops.push({ op: 'remove', path: `${nodePath}/injectRumorId` });
                        }
                      }
                      if (ops.length > 0) controller.applyOperations(ops);
                    }}
                  />
                </FormField>

                {node.dynamicType === 'inject_rumor' ? (
                  <FormField label="Inject Rumor ID">
                    <Select
                      value={node.injectRumorId ?? ''}
                      ariaLabel={`Inject rumor for ${nodeId}`}
                      options={[{ value: '', label: '-- Select a Rumor --' }, ...rumorOptions]}
                      onChange={(val) => {
                        const ops = buildOptionalFieldOps(`${nodePath}/injectRumorId`, node.injectRumorId, val);
                        if (ops.length > 0) controller.applyOperations(ops);
                      }}
                    />
                  </FormField>
                ) : null}

                <div className="ui-editor-node-meta-grid">
                  <FormField label="Node Language">
                    <SearchableCombobox
                      value={node.languageId ?? ''}
                      ariaLabel={`Language for ${nodeId}`}
                      options={languageOptions}
                      onChange={(val) => {
                        const ops = buildOptionalFieldOps(`${nodePath}/languageId`, node.languageId, val);
                        if (ops.length > 0) controller.applyOperations(ops, false);
                      }}
                    />
                  </FormField>
                  <FormField label="On Known Language → Node">
                    <Select
                      value={node.onKnownNodeId ?? ''}
                      ariaLabel={`On known node for ${nodeId}`}
                      options={optionalNodeIdOptions}
                      onChange={(val) => {
                        const ops = buildOptionalFieldOps(`${nodePath}/onKnownNodeId`, node.onKnownNodeId, val);
                        if (ops.length > 0) controller.applyOperations(ops, false);
                      }}
                    />
                  </FormField>
                  <FormField label="On Unknown Language → Node">
                    <Select
                      value={node.onUnknownNodeId ?? ''}
                      ariaLabel={`On unknown node for ${nodeId}`}
                      options={optionalNodeIdOptions}
                      onChange={(val) => {
                        const ops = buildOptionalFieldOps(`${nodePath}/onUnknownNodeId`, node.onUnknownNodeId, val);
                        if (ops.length > 0) controller.applyOperations(ops, false);
                      }}
                    />
                  </FormField>
                </div>

                <Checkbox
                  label="Suppress Procedural [Social & Personal...] Hub"
                  checked={Boolean(node.suppressProceduralHub)}
                  onChange={(checked) => {
                    const ops = buildOptionalFieldOps(
                      `${nodePath}/suppressProceduralHub`,
                      node.suppressProceduralHub,
                      checked
                    );
                    if (ops.length > 0) controller.applyOperations(ops, false);
                  }}
                />

                <div className="ui-editor-node-card__options">
                  {node.options.map((opt, optIdx) => (
                    <div key={`${nodeId}_opt_${optIdx}`} className="ui-editor-node-card__opt-row">
                      <span>
                        <strong>&gt;</strong> {opt.text}{' '}
                        <em className="ui-editor-muted">(-&gt; {opt.nextNodeId || 'END'})</em>
                      </span>
                      <div className="ui-editor-row">
                        <IconButton
                          ariaLabel={`Move option ${optIdx + 1} up`}
                          disabled={optIdx === 0}
                          onClick={() =>
                            controller.applyOperations(
                              buildReorderDialogueOptionOps(basePath, nodeId, node.options, optIdx, optIdx - 1),
                              false
                            )
                          }
                        >
                          ↑
                        </IconButton>
                        <IconButton
                          ariaLabel={`Move option ${optIdx + 1} down`}
                          disabled={optIdx === node.options.length - 1}
                          onClick={() =>
                            controller.applyOperations(
                              buildReorderDialogueOptionOps(basePath, nodeId, node.options, optIdx, optIdx + 1),
                              false
                            )
                          }
                        >
                          ↓
                        </IconButton>
                        <Button size="sm" onClick={() => setEditingOption({ nodeId, optIdx })}>
                          Edit Triggers
                        </Button>
                        <IconButton
                          ariaLabel={`Delete option ${optIdx + 1}`}
                          variant="danger"
                          onClick={() => {
                            if (editingOption?.nodeId === nodeId && editingOption.optIdx === optIdx) {
                              setEditingOption(null);
                            }
                            controller.applyOperations(buildDeleteDialogueOptionOps(basePath, nodeId, optIdx), false);
                          }}
                        >
                          ✕
                        </IconButton>
                      </div>
                    </div>
                  ))}
                  <div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleAddOption(nodeId, node.options.length)}
                    >
                      + Add Option
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="ui-editor-split__right">
        <DialogueSimulatorPanel controller={controller} tree={tree} basePath={basePath} errors={errors} />
      </div>

      {editingOption && modalOption ? (
        <ModalShell
          title={`Edit Option Triggers (${editingOption.nodeId} #${editingOption.optIdx + 1})`}
          size="lg"
          onClose={() => setEditingOption(null)}
          footer={
            <Button variant="primary" onClick={() => setEditingOption(null)}>
              Done
            </Button>
          }
        >
          <ZodFormRenderer
            controller={controller}
            schema={DialogueOptionSchema}
            value={modalOption}
            basePath={`${basePath}/nodes/${escapeJsonPointerSegment(editingOption.nodeId)}/options/${editingOption.optIdx}`}
            errors={errors}
          />
        </ModalShell>
      ) : null}
    </div>
  );
}
