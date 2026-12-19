import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CampaignEditor } from '../../../editor/campaign_editor.ts';
import { buildDefaultCampaignRecord, formatReadableNameFromId } from '../../../editor/default_record_builder.ts';
import { type CampaignData, CampaignCategorySchemas } from '../../../types/campaign.types.ts';
import type { PatchOperation } from '../../../utils/json-patch.ts';
import { Button, IconButton } from '../primitives/Button.tsx';
import { FormField, TextInput } from '../primitives/FormControls.tsx';
import { toastService } from '../primitives/dialog_service.ts';
import { editorStore, escapeJsonPointerSegment, useEditorSelector } from './editor_store.ts';
import { ZodFormRenderer } from './forms/ZodFormRenderer.tsx';

function suggestUniqueRecordId(existingDict: Readonly<Record<string, unknown>>, baseSlug: string): string {
  const cleanBase = baseSlug.replace(/[^a-z0-9_-]/gi, '_').toLowerCase() || 'new_entry';
  if (!(cleanBase in existingDict)) return cleanBase;
  let n = 2;
  while (`${cleanBase}_${n}` in existingDict) {
    n += 1;
  }
  return `${cleanBase}_${n}`;
}

function createScratchCampaign(
  sourceDoc: CampaignData,
  categoryKey: keyof CampaignData,
  draftId: string,
  draftEntry: unknown
): CampaignData {
  const cloned = structuredClone(sourceDoc);
  const rawCategory = (cloned as unknown as Record<string, unknown>)[categoryKey];
  const nextCategory =
    rawCategory && typeof rawCategory === 'object' && !Array.isArray(rawCategory)
      ? { ...(rawCategory as Record<string, unknown>), [draftId]: draftEntry }
      : { [draftId]: draftEntry };
  (cloned as unknown as Record<string, unknown>)[categoryKey] = nextCategory;
  return cloned;
}

/**
 * Right-hand slide-over reference creation drawer triggered from any `inlineCreateTarget` field.
 * Isolates edits in a scratch `CampaignEditor` and commits both the new referenced record and the
 * parent field link in a single atomic undoable patch batch on Save.
 */
export function InlineReferenceDrawer(): JSX.Element | null {
  const controller = useEditorSelector((s) => s.controller);
  const request = useEditorSelector((s) => s.inlineDrawer);

  const scratchSession = useMemo<{
    readonly scratch: CampaignEditor;
    readonly initialId: string;
    readonly initialReadableName: string;
  } | null>(() => {
    if (!controller || !request) return null;
    const doc = controller.getDocument();
    const rawDict = (doc as unknown as Record<string, unknown>)[request.targetCategory];
    const existingDict =
      rawDict && typeof rawDict === 'object' && !Array.isArray(rawDict) ? (rawDict as Record<string, unknown>) : {};
    const initialId = suggestUniqueRecordId(existingDict, request.suggestedId ?? `new_${request.targetKind}`);
    const draftEntry = buildDefaultCampaignRecord(request.targetCategory, initialId);
    const scratch = new CampaignEditor(createScratchCampaign(doc, request.targetCategory, initialId, draftEntry));
    return { scratch, initialId, initialReadableName: formatReadableNameFromId(initialId) };
  }, [controller, request]);

  const scratchController = scratchSession?.scratch ?? null;
  const [draftIdOverride, setDraftIdOverride] = useState<string | null>(null);
  const [idError, setIdError] = useState<string | null>(null);
  const [scratchVersion, setScratchVersion] = useState<number>(0);

  const prevScratchRef = useRef<typeof scratchSession>(scratchSession);

  useEffect(() => {
    const prev = prevScratchRef.current;
    prevScratchRef.current = scratchSession;
    if (prev !== null && prev !== scratchSession) {
      setDraftIdOverride(null);
      setIdError(null);
    }
    if (!scratchSession) return;
    return scratchSession.scratch.onChange(() => {
      setScratchVersion((v) => v + 1);
    });
  }, [scratchSession]);

  void scratchVersion;

  if (!controller || !request || !scratchController || !scratchSession) return null;

  const recordId = draftIdOverride ?? scratchSession.initialId;
  const parentDoc = controller.getDocument();
  const rawParentDict = (parentDoc as unknown as Record<string, unknown>)[request.targetCategory];
  const existingParentDict =
    rawParentDict && typeof rawParentDict === 'object' && !Array.isArray(rawParentDict)
      ? (rawParentDict as Record<string, unknown>)
      : {};

  const scratchCategory = (scratchController.getDocument() as unknown as Record<string, unknown>)[
    request.targetCategory
  ] as Record<string, unknown> | undefined;
  const activeKey = scratchSession.initialId;
  const draftValue = scratchCategory?.[activeKey] ?? buildDefaultCampaignRecord(request.targetCategory, recordId);

  const validateId = (candidate: string): string | null => {
    const trimmed = candidate.trim();
    if (!trimmed) return 'Record ID is required.';
    if (!/^[a-z0-9_-]+$/i.test(trimmed)) return 'ID must use letters, numbers, dashes, or underscores.';
    if (trimmed in existingParentDict) return `"${trimmed}" already exists in ${request.targetCategory}.`;
    return null;
  };

  const handleSave = (): void => {
    const cleanId = recordId.trim();
    const err = validateId(cleanId);
    if (err) {
      setIdError(err);
      return;
    }

    const finalEntry = structuredClone(draftValue);
    if (finalEntry && typeof finalEntry === 'object' && !Array.isArray(finalEntry)) {
      const rec = finalEntry as Record<string, unknown>;
      if ('id' in rec) rec['id'] = cleanId;
      const finalReadable = formatReadableNameFromId(cleanId);
      for (const labelKey of ['name', 'title', 'label'] as const) {
        if (labelKey in rec && rec[labelKey] === scratchSession.initialReadableName) {
          rec[labelKey] = finalReadable;
        }
      }
    }

    const ops: PatchOperation[] = [];
    if (rawParentDict === undefined) {
      ops.push({ op: 'add', path: `/${request.targetCategory}`, value: { [cleanId]: finalEntry } });
    } else {
      ops.push({
        op: 'add',
        path: `/${request.targetCategory}/${escapeJsonPointerSegment(cleanId)}`,
        value: finalEntry
      });
    }
    ops.push({ op: 'add', path: request.parentFieldPath, value: cleanId });

    controller.applyOperations(ops, false);
    toastService.push(`Created ${request.targetKind} "${cleanId}" and linked to ${request.parentLabel}.`, 'success');
    editorStore.closeInlineDrawer();
  };

  const draftPointer = `/${request.targetCategory}/${escapeJsonPointerSegment(activeKey)}`;

  return (
    <aside
      className="ui-editor-inline-drawer"
      aria-label={`Create new ${request.targetKind}`}
      data-inline-drawer-category={request.targetCategory}
    >
      <div className="ui-editor-inline-drawer__header">
        <div>
          <h3>New {request.targetKind}</h3>
          <div className="ui-editor-muted">
            {request.targetCategory} · Linking to {request.parentLabel}
          </div>
        </div>
        <IconButton ariaLabel="Close inline creation drawer" onClick={() => editorStore.closeInlineDrawer()}>
          ✕
        </IconButton>
      </div>

      <div className="ui-editor-inline-drawer__body">
        <FormField label="New Record ID" error={idError}>
          <TextInput
            value={recordId}
            ariaLabel="New Record ID"
            placeholder={`e.g. new_${request.targetKind}`}
            onInput={(val) => {
              setDraftIdOverride(val);
              setIdError(validateId(val));
            }}
          />
        </FormField>

        <ZodFormRenderer
          controller={scratchController}
          schema={CampaignCategorySchemas[request.targetCategory]}
          value={draftValue}
          basePath={draftPointer}
          labelOverride={`${request.targetKind} Properties`}
        />
      </div>

      <div className="ui-editor-inline-drawer__footer">
        <Button size="sm" variant="ghost" onClick={() => editorStore.closeInlineDrawer()}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={idError !== null} onClick={handleSave}>
          Create &amp; Link
        </Button>
      </div>
    </aside>
  );
}
