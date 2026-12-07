import { buildTelemetryExportPayload } from '../performance.ts';
import { getRenderDebugMetrics } from '../../rendering/render_debug.ts';
import { dialogService } from '../../rendering/ui/primitives/dialog_service.ts';
import { getGameState } from '../game-loop.ts';
import { loadCampaignRegistry } from '../loader.ts';
import { markAllDomainsDirty } from '../presentation_queue.ts';
import { getActiveReplay } from '../replay.ts';
import { getSaveData, setSaveData, validateSaveSchemaVersion } from '../save.ts';
import type { CampaignRegistry } from '../../types/campaign.types.ts';
import type { SerializedGameState } from '../../types/game-state.types.ts';

/** Downloads the current active replay log as a JSON file. */
export function triggerReplayDownload(): void {
  const replay = getActiveReplay();
  if (replay) {
    const blob = new Blob([JSON.stringify(replay, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roguelike_replay_${replay.campaignId}_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  } else {
    void dialogService.alert({
      title: 'No Active Replay',
      message: 'No active replay found!'
    });
  }
}

/** Exports the current performance, subsystem timing, and render debug telemetry snapshot as a JSON file. */
export function triggerTelemetryDownload(): void {
  const state = getGameState();
  const payload = buildTelemetryExportPayload(state, getRenderDebugMetrics());
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `roguelike_telemetry_${state.campaignId}_turn${state.globalTurn}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Exports the current local save game as a downloadable JSON file. */
export function triggerSaveExportDownload(): void {
  const data = getSaveData();
  if (data) {
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roguelike_save_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

/**
 * Validates raw save JSON structure, schema version window, and registered campaign existence
 * prior to persisting into save storage.
 *
 * @param content Raw save JSON string.
 * @param registry Loaded campaign registry.
 * @returns Parsed `SerializedGameState` when valid.
 */
export function validateImportedSavePayload(content: string, registry: CampaignRegistry): SerializedGameState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content) as unknown;
  } catch {
    throw new Error('Save file is not valid JSON.');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Save file root must be a JSON object.');
  }

  const candidate = parsed as Partial<SerializedGameState>;
  if (typeof candidate.campaignId !== 'string' || candidate.campaignId.trim().length === 0) {
    throw new Error('Save file is missing required campaign information.');
  }

  validateSaveSchemaVersion(candidate as SerializedGameState);

  if (!Array.isArray(candidate.entities) || !Array.isArray(candidate.components)) {
    throw new Error('Save file is missing required entity or component tables.');
  }

  const exists = registry.campaigns.some((c) => c.id === candidate.campaignId);
  if (!exists) {
    throw new Error(
      `This save requires campaign "${candidate.campaignId}", which is not installed. Please install it first.`
    );
  }

  return candidate as SerializedGameState;
}

/** Imports a save game JSON file after validating its integrity and campaign existence. */
export async function importSaveFromFile(file: File): Promise<void> {
  try {
    const content = await file.text();
    const registry = await loadCampaignRegistry();
    validateImportedSavePayload(content, registry);

    setSaveData(content);
    markAllDomainsDirty();
    await dialogService.alert({
      title: 'Save Imported',
      message: 'Save game imported successfully!'
    });
  } catch (err) {
    await dialogService.alert({
      title: 'Import Failed',
      message: `Failed to import save: ${(err as Error).message}`
    });
  }
}
