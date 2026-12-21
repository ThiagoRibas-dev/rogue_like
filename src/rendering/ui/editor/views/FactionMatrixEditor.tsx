import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { validateEditorRecordId } from '../../../../editor/editor_id_validation.ts';
import { buildAddFactionOps, buildSetFactionRelationOps } from '../../../../editor/faction_matrix_ops.ts';
import { type FactionRelation, FactionRelationEnum } from '../../../../types/campaign.types.ts';
import type { PatchOperation } from '../../../../utils/json-patch.ts';
import { Button, IconButton } from '../../primitives/Button.tsx';
import { Checkbox, Select } from '../../primitives/FormControls.tsx';
import { dialogService } from '../../primitives/dialog_service.ts';
import { editorStore, escapeJsonPointerSegment } from '../editor_store.ts';

/** Props for `<FactionMatrixEditor />`. */
export interface FactionMatrixEditorProps {
  readonly controller: EditorController;
  readonly basePath: string;
}

/**
 * 2D Preact Faction Relations Matrix grid styled via semantic `--ui-*` status classes.
 */
export function FactionMatrixEditor({ controller, basePath }: FactionMatrixEditorProps): JSX.Element {
  const [symmetric, setSymmetric] = useState<boolean>(true);
  const doc = controller.getDocument();
  const factionIds = Object.keys(doc.factions);

  const handleAddFaction = async (): Promise<void> => {
    const newId = await dialogService.prompt({
      title: 'New Faction',
      placeholder: 'Enter a unique faction ID',
      confirmLabel: 'Create',
      validator: (val) => validateEditorRecordId(val, factionIds)
    });
    if (!newId) return;
    const ops = buildAddFactionOps(doc, basePath, newId);
    if (ops.length > 0) {
      controller.applyOperations(ops);
    }
  };

  const handleRemoveFaction = async (rowId: string): Promise<void> => {
    const ok = await dialogService.confirm({
      title: 'Remove Faction',
      message: `Completely remove faction "${rowId}" and all matrix entries?`,
      confirmLabel: 'Remove',
      danger: true
    });
    if (!ok) return;

    const ops: PatchOperation[] = [{ op: 'remove', path: `${basePath}/${escapeJsonPointerSegment(rowId)}` }];
    for (const otherId of factionIds) {
      if (otherId !== rowId) {
        ops.push({
          op: 'remove',
          path: `${basePath}/${escapeJsonPointerSegment(otherId)}/${escapeJsonPointerSegment(rowId)}`
        });
      }
    }
    controller.applyOperations(ops);
  };

  const relationOptions = FactionRelationEnum.options.map((opt) => ({
    value: opt,
    label: opt.toUpperCase()
  }));

  return (
    <div className="ui-editor-factions">
      <div className="ui-editor-factions__header">
        <h3>Faction Relations Matrix</h3>
        <div className="ui-editor-row">
          <Checkbox label="Symmetric edits (A ↔ B)" checked={symmetric} onChange={setSymmetric} />
          <Button size="sm" variant="primary" onClick={() => void handleAddFaction()}>
            + Add Faction
          </Button>
        </div>
      </div>

      {factionIds.length === 0 ? (
        <div className="ui-editor-muted">No factions defined.</div>
      ) : (
        <div className="ui-editor-factions__table-wrap">
          <table className="ui-editor-factions__table">
            <thead>
              <tr>
                <th />
                {factionIds.map((id) => (
                  <th key={id}>{id}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {factionIds.map((rowId) => (
                <tr key={rowId}>
                  <th>
                    <div className="ui-editor-factions__row-head">
                      <span>{rowId}</span>
                      <div className="ui-editor-row--tight">
                        <IconButton
                          ariaLabel={`Where Used for faction ${rowId}`}
                          title="Find Where Used"
                          onClick={() => editorStore.setWhereUsedTarget({ kind: 'faction', id: rowId })}
                        >
                          🔍
                        </IconButton>
                        <IconButton
                          ariaLabel={`Remove faction ${rowId}`}
                          variant="danger"
                          onClick={() => void handleRemoveFaction(rowId)}
                        >
                          ✕
                        </IconButton>
                      </div>
                    </div>
                  </th>
                  {factionIds.map((colId) => {
                    if (rowId === colId) {
                      return (
                        <td key={colId} className="ui-editor-factions__diag">
                          —
                        </td>
                      );
                    }
                    const currentRelation = doc.factions[rowId]?.[colId] ?? 'neutral';
                    return (
                      <td key={colId}>
                        <Select
                          className={`ui-editor-rel-select is-${currentRelation}`}
                          value={currentRelation}
                          options={relationOptions}
                          ariaLabel={`Relation ${rowId} to ${colId}`}
                          onChange={(next) =>
                            controller.applyOperations(
                              buildSetFactionRelationOps(basePath, rowId, colId, next as FactionRelation, symmetric)
                            )
                          }
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
