import { deleteEditorWorkspace, saveEditorWorkspace } from '../../../core/campaign_store.ts';
import { setGameState } from '../../../core/game-loop.ts';
import {
  EDITOR_PLAYTEST_IDB_SENTINEL,
  EDITOR_PLAYTEST_IDB_WORKSPACE_ID,
  normalizeInstalledCampaignData
} from '../../../core/loader.ts';
import { dehydrateCampaignForTransfer } from '../../../core/loader/campaign_hydration.ts';
import { markAllDomainsDirty } from '../../../core/presentation_queue.ts';
import { clearScheduler } from '../../../core/scheduler.ts';
import { CampaignEditor } from '../../../editor/campaign_editor.ts';
import type { CampaignData } from '../../../types/campaign.types.ts';
import { UIMode } from '../../../types/game-state.types.ts';
import { applySettingsToDOM } from '../core/apply_settings.ts';
import { uiStore } from '../core/ui_store.ts';
import { editorStore } from './editor_store.ts';

/** SessionStorage key marking that the current live gameplay run was launched from Campaign Editor Playtest. */
export const EDITOR_PLAYTEST_ACTIVE_KEY = 'editor_playtest_active';
/** SessionStorage key requesting a fresh playtest boot on reload. */
export const EDITOR_PLAYTEST_LAUNCH_KEY = 'editor_playtest';
/** SessionStorage key holding the active editor campaign document (or IDB sentinel) during playtesting. */
export const EDITOR_ACTIVE_DOCUMENT_KEY = 'editor_active_document';
/** SessionStorage key holding the staged playtest campaign's `manifest.id`. */
export const EDITOR_PLAYTEST_CAMPAIGN_ID_KEY = 'editor_playtest_campaign_id';
/** SessionStorage key holding an optional deterministic playtest RNG seed. */
export const EDITOR_PLAYTEST_SEED_KEY = 'editor_playtest_seed';
/** SessionStorage key holding an optional spawn coordinate override for static map playtesting. */
export const EDITOR_PLAYTEST_SPAWN_KEY = 'editor_playtest_spawn';

const MAX_SESSION_STORAGE_CHARS = 3_500_000;

/** Optional launch parameters passed when staging a Campaign Editor Playtest reload. */
export interface PlaytestLaunchOptions {
  readonly activeTabId?: string | null | undefined;
  readonly activeItemId?: string | null | undefined;
  readonly startingAreaId?: string | undefined;
  readonly seed?: string | undefined;
  readonly spawnOverride?: {
    readonly areaId: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
  };
}

/** Optional entity/area target passed when jumping from Playtest back into Campaign Editor. */
export interface PlaytestInspectTarget {
  readonly templateId?: string | undefined;
  readonly areaId?: string | undefined;
  readonly preferWorkbench?: boolean | undefined;
}

async function spillPlaytestDocToIdb(compactDoc: CampaignData): Promise<void> {
  try {
    await saveEditorWorkspace(EDITOR_PLAYTEST_IDB_WORKSPACE_ID, compactDoc);
    sessionStorage.setItem(EDITOR_ACTIVE_DOCUMENT_KEY, EDITOR_PLAYTEST_IDB_SENTINEL);
  } catch (err) {
    console.error('Failed to persist oversized playtest document to IndexedDB:', err);
    throw err;
  }
}

/**
 * Stages a dehydrated copy of the active campaign document (stripping transient sprite-pack
 * hydration, `triggerBuckets`, and `systemContent`) into `sessionStorage`, automatically spilling
 * over into IndexedDB (`__idb:__playtest_staging__`) if the serialized payload exceeds quota.
 * Callers MUST await the returned promise before triggering a page reload.
 *
 * @param doc Active CampaignData document from the editor controller.
 * @param options Optional selection, non-destructive starting area override, deterministic seed, or spawn override metadata.
 */
export async function stageEditorPlaytestLaunch(doc: CampaignData, options?: PlaytestLaunchOptions): Promise<void> {
  if (typeof sessionStorage === 'undefined') return;
  const rawCompact = dehydrateCampaignForTransfer(doc, { keepSystemContent: false });
  const compactDoc: CampaignData = options?.startingAreaId
    ? {
        ...rawCompact,
        rules: {
          ...rawCompact.rules,
          map: {
            ...rawCompact.rules.map,
            startingAreaId: options.startingAreaId
          }
        }
      }
    : rawCompact;
  const serialized = JSON.stringify(compactDoc);

  if (serialized.length > MAX_SESSION_STORAGE_CHARS) {
    await spillPlaytestDocToIdb(compactDoc);
  } else {
    try {
      sessionStorage.setItem(EDITOR_ACTIVE_DOCUMENT_KEY, serialized);
    } catch {
      await spillPlaytestDocToIdb(compactDoc);
    }
  }

  sessionStorage.setItem(EDITOR_PLAYTEST_CAMPAIGN_ID_KEY, doc.manifest.id || 'default');

  if (options && 'activeTabId' in options) {
    if (options.activeTabId) {
      sessionStorage.setItem('editor_active_category', options.activeTabId);
    } else {
      sessionStorage.removeItem('editor_active_category');
    }
  }
  if (options && 'activeItemId' in options) {
    if (options.activeItemId) {
      sessionStorage.setItem('editor_active_item', options.activeItemId);
    } else {
      sessionStorage.removeItem('editor_active_item');
    }
  }
  if (options?.seed) {
    sessionStorage.setItem(EDITOR_PLAYTEST_SEED_KEY, options.seed);
  } else {
    sessionStorage.removeItem(EDITOR_PLAYTEST_SEED_KEY);
  }
  if (options?.spawnOverride) {
    sessionStorage.setItem(EDITOR_PLAYTEST_SPAWN_KEY, JSON.stringify(options.spawnOverride));
  } else {
    sessionStorage.removeItem(EDITOR_PLAYTEST_SPAWN_KEY);
  }
  sessionStorage.setItem(EDITOR_PLAYTEST_LAUNCH_KEY, 'true');
}

/** Marks the browser session as an active Campaign Editor playtest run. */
export function markEditorPlaytestActive(): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.setItem(EDITOR_PLAYTEST_ACTIVE_KEY, 'true');
}

/**
 * Clears all active Campaign Editor playtest markers and removes `editor_active_document`
 * so subsequent normal campaign loads never remain hijacked by a stale playtest snapshot.
 */
export function clearEditorPlaytestActive(): void {
  if (typeof sessionStorage === 'undefined') return;
  const wasIdbStaged = sessionStorage.getItem(EDITOR_ACTIVE_DOCUMENT_KEY) === EDITOR_PLAYTEST_IDB_SENTINEL;
  sessionStorage.removeItem(EDITOR_PLAYTEST_ACTIVE_KEY);
  sessionStorage.removeItem(EDITOR_ACTIVE_DOCUMENT_KEY);
  sessionStorage.removeItem(EDITOR_PLAYTEST_LAUNCH_KEY);
  sessionStorage.removeItem(EDITOR_PLAYTEST_SEED_KEY);
  sessionStorage.removeItem(EDITOR_PLAYTEST_SPAWN_KEY);
  sessionStorage.removeItem(EDITOR_PLAYTEST_CAMPAIGN_ID_KEY);
  if (wasIdbStaged) {
    void deleteEditorWorkspace(EDITOR_PLAYTEST_IDB_WORKSPACE_ID).catch(() => {});
  }
}

/** Returns true when the current gameplay session is an active Campaign Editor Playtest run. */
export function isEditorPlaytestSession(): boolean {
  if (typeof sessionStorage === 'undefined') return false;
  return (
    sessionStorage.getItem(EDITOR_PLAYTEST_ACTIVE_KEY) === 'true' &&
    sessionStorage.getItem(EDITOR_ACTIVE_DOCUMENT_KEY) !== null
  );
}

/**
 * Transitions directly from an active Playtest run back into `UIMode.Editor`, halting the active
 * turn scheduler, rehydrating `editorStore` from the live hydrated `gameState.campaign` (or
 * `editor_active_document` fallback), clearing playtest override keys, focusing any inspected
 * entity/area, and syncing DOM/presenter state.
 *
 * @param target Optional inspected entity template ID or area ID to focus immediately.
 * @returns True if the transition succeeded, false if no active campaign state exists.
 */
export function returnToEditorFromPlaytest(target?: PlaytestInspectTarget): boolean {
  const currentGameState = uiStore.getSnapshot().gameState;
  if (!currentGameState) return false;

  let controller = editorStore.getSnapshot().controller;
  if (!controller) {
    let doc: CampaignData = currentGameState.campaign;
    if (typeof sessionStorage !== 'undefined') {
      const rawDoc = sessionStorage.getItem(EDITOR_ACTIVE_DOCUMENT_KEY);
      if (rawDoc && rawDoc !== EDITOR_PLAYTEST_IDB_SENTINEL) {
        try {
          const parsed = normalizeInstalledCampaignData(JSON.parse(rawDoc) as CampaignData);
          doc = {
            ...parsed,
            theme: currentGameState.campaign.theme,
            ...(currentGameState.campaign.systemContent
              ? { systemContent: currentGameState.campaign.systemContent }
              : {})
          };
        } catch {
          doc = currentGameState.campaign;
        }
      }
    }
    controller = new CampaignEditor(doc);
    editorStore.bindController(controller);
  }

  clearEditorPlaytestActive();
  clearScheduler();

  const doc = controller.getDocument();
  const templateId = target?.templateId;
  const areaId = target?.areaId;

  if (templateId && doc.entities[templateId]) {
    if (target?.preferWorkbench !== false) {
      editorStore.selectTab('workbench_npc');
      editorStore.selectItem(templateId);
    } else {
      editorStore.navigateToPath(`/entities/${templateId}`);
    }
  } else if (areaId && doc.areas[areaId]) {
    editorStore.navigateToPath(`/areas/${areaId}`);
  }

  setGameState({ ...currentGameState, uiMode: UIMode.Editor });
  applySettingsToDOM();
  markAllDomainsDirty();
  return true;
}
