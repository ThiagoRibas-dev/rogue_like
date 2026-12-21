import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { EditorController } from '../../../editor/campaign_editor.ts';
import { Button } from '../primitives/Button.tsx';
import { Checkbox, FormField, TextInput } from '../primitives/FormControls.tsx';
import { ModalShell } from '../primitives/ModalShell.tsx';
import { SearchableCombobox } from '../primitives/SearchableCombobox.tsx';
import { dialogService } from '../primitives/dialog_service.ts';
import { getReferenceOptions } from '../ui_utils.ts';
import { editorStore } from './editor_store.ts';
import { stageEditorPlaytestLaunch } from './playtest_bridge.ts';

/** Props for `<PlaytestLaunchModal />`. */
export interface PlaytestLaunchModalProps {
  /** Active campaign editor controller. */
  readonly controller: EditorController;
  /** Default starting area ID pre-selected when opening the modal. */
  readonly initialAreaId: string;
  /** Optional exact spawn coordinate previewed in `AreaEditor` when launching into `initialAreaId`. */
  readonly initialSpawnPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  /** Invoked when the modal closes or cancels. */
  readonly onClose: () => void;
  /** Optional test/host hook replacing `window.location.reload()` after staging playtest state. */
  readonly onAfterStage?: (() => void) | undefined;
}

/**
 * Lightweight playtest launch dialog allowing authors to pick a starting area (defaulting to a
 * non-destructive staged override) with an explicit opt-in checkbox to update the campaign's
 * permanent `rules.map.startingAreaId`.
 */
export function PlaytestLaunchModal({
  controller,
  initialAreaId,
  initialSpawnPos,
  onClose,
  onAfterStage
}: PlaytestLaunchModalProps): JSX.Element {
  const doc = controller.getDocument();
  const areaOptions = getReferenceOptions('startingAreaId', doc, '/rules/map/startingAreaId') ?? [];

  const [selectedAreaId, setSelectedAreaId] = useState<string>(initialAreaId);
  const [seedInput, setSeedInput] = useState<string>('');
  const [persistAsDefault, setPersistAsDefault] = useState<boolean>(false);
  const [launching, setLaunching] = useState<boolean>(false);

  const usingExactSpawn = Boolean(initialSpawnPos && selectedAreaId === initialAreaId);

  const handleLaunch = async (): Promise<void> => {
    const cleanAreaId = selectedAreaId.trim();
    if (!cleanAreaId || !doc.areas[cleanAreaId]) {
      await dialogService.alert({
        title: 'Invalid Starting Area',
        message: 'Please select an existing campaign area before launching playtest.'
      });
      return;
    }

    const cleanSeed = seedInput.trim();
    if (cleanSeed && !Number.isFinite(Number(cleanSeed))) {
      await dialogService.alert({
        title: 'Invalid Seed',
        message: 'Optional seed must be a numeric value.'
      });
      return;
    }

    setLaunching(true);
    try {
      if (persistAsDefault && doc.rules.map.startingAreaId !== cleanAreaId) {
        controller.applyOperations(
          [
            {
              op: doc.rules.map.startingAreaId !== undefined ? 'replace' : 'add',
              path: '/rules/map/startingAreaId',
              value: cleanAreaId
            }
          ],
          false
        );
      }

      const { activeTabId, activeItemId } = editorStore.getSnapshot();
      const latestDoc = controller.getDocument();

      await stageEditorPlaytestLaunch(latestDoc, {
        activeTabId,
        activeItemId,
        startingAreaId: cleanAreaId,
        ...(cleanSeed ? { seed: cleanSeed } : {}),
        ...(usingExactSpawn && initialSpawnPos
          ? {
              spawnOverride: {
                areaId: cleanAreaId,
                x: initialSpawnPos.x,
                y: initialSpawnPos.y,
                z: initialSpawnPos.z ?? 0
              }
            }
          : {})
      });

      onClose();
      if (onAfterStage) {
        onAfterStage();
      } else {
        window.location.reload();
      }
    } finally {
      setLaunching(false);
    }
  };

  return (
    <ModalShell
      title="Playtest Launch Options"
      size="md"
      onClose={onClose}
      footer={
        <div className="ui-editor-row">
          <Button size="sm" variant="secondary" disabled={launching} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" disabled={launching} onClick={() => void handleLaunch()}>
            {launching ? 'Staging...' : 'Launch Playtest'}
          </Button>
        </div>
      }
    >
      <div className="ui-editor-form-stack">
        <FormField
          label="Starting Area"
          hint={
            usingExactSpawn && initialSpawnPos
              ? `Uses previewed spawn position (${initialSpawnPos.x}, ${initialSpawnPos.y}, Z=${initialSpawnPos.z ?? 0}).`
              : 'Overrides the playtest start area non-destructively unless saved as default below.'
          }
        >
          <SearchableCombobox
            value={selectedAreaId}
            options={areaOptions}
            ariaLabel="Playtest Starting Area"
            placeholder="Search campaign areas..."
            onChange={setSelectedAreaId}
          />
        </FormField>

        <FormField label="Optional RNG Seed" hint="Leave blank to use the campaign's default random seed.">
          <TextInput
            value={seedInput}
            ariaLabel="Playtest Seed Override"
            placeholder="e.g. 1337"
            onInput={setSeedInput}
          />
        </FormField>

        <Checkbox
          label="Also update campaign's default startingAreaId"
          checked={persistAsDefault}
          onChange={setPersistAsDefault}
        />
      </div>
    </ModalShell>
  );
}
