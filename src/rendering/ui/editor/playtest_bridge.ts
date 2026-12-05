import { setGameState } from '../../../core/game-loop.ts';
import { normalizeInstalledCampaignData } from '../../../core/loader.ts';
import { markAllDomainsDirty } from '../../../core/presentation_queue.ts';
import { clearScheduler } from '../../../core/scheduler.ts';
import { CampaignEditor } from '../../../editor/campaign_editor.ts';
import type { CampaignData } from '../../../types/campaign.types.ts';
import { UIMode } from '../../../types/game-state.types.ts';
import { stripTransientThemeHydration } from '../../../utils/sprite_pack.ts';
import { applySettingsToDOM } from '../core/apply_settings.ts';
import { uiStore } from '../core/ui_store.ts';
import { editorStore } from './editor_store.ts';

/** SessionStorage key marking that the current live gameplay run was launched from Campaign Editor Playtest. */
export const EDITOR_PLAYTEST_ACTIVE_KEY = 'editor_playtest_active';
/** SessionStorage key requesting a fresh playtest boot on reload. */
export const EDITOR_PLAYTEST_LAUNCH_KEY = 'editor_playtest';
/** SessionStorage key holding the active editor campaign document during playtesting. */
export const EDITOR_ACTIVE_DOCUMENT_KEY = 'editor_active_document';
/** SessionStorage key holding an optional deterministic playtest RNG seed. */
export const EDITOR_PLAYTEST_SEED_KEY = 'editor_playtest_seed';
/** SessionStorage key holding an optional spawn coordinate override for static map playtesting. */
export const EDITOR_PLAYTEST_SPAWN_KEY = 'editor_playtest_spawn';

/** Optional launch parameters passed when staging a Campaign Editor Playtest reload. */
export interface PlaytestLaunchOptions {
  readonly activeTabId?: string | null | undefined;
  readonly activeItemId?: string | null | undefined;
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

/**
 * Stages the active campaign document (stripping transient sprite-pack hydration) and optional
 * seed/spawn/selection keys into `sessionStorage` before reloading into Playtest mode.
 *
 * @param doc Active CampaignData document from the editor controller.
 * @param options Optional selection, deterministic seed, or spawn override metadata.
 */
export function stageEditorPlaytestLaunch(doc: CampaignData, options?: PlaytestLaunchOptions): void {
  if (typeof sessionStorage === 'undefined') return;
  const serializableDoc: CampaignData = {
    ...doc,
    theme: stripTransientThemeHydration(doc.theme)
  };
  sessionStorage.setItem(EDITOR_ACTIVE_DOCUMENT_KEY, JSON.stringify(serializableDoc));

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
  }
  if (options?.spawnOverride) {
    sessionStorage.setItem(EDITOR_PLAYTEST_SPAWN_KEY, JSON.stringify(options.spawnOverride));
  }
  sessionStorage.setItem(EDITOR_PLAYTEST_LAUNCH_KEY, 'true');
}

/** Marks the browser session as an active Campaign Editor playtest run. */
export function markEditorPlaytestActive(): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.setItem(EDITOR_PLAYTEST_ACTIVE_KEY, 'true');
}

/** Clears the active Campaign Editor playtest marker (e.g. returning to Main Menu or normal gameplay). */
export function clearEditorPlaytestActive(): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.removeItem(EDITOR_PLAYTEST_ACTIVE_KEY);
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
 * turn scheduler, rehydrating `editorStore` from `editor_active_document` (or live `gameState.campaign`),
 * focusing the inspected entity inside the NPC Workbench (or raw `areas` tab), and syncing DOM/presenter state.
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
      if (rawDoc) {
        try {
          const parsed = normalizeInstalledCampaignData(JSON.parse(rawDoc) as CampaignData);
          doc = {
            ...parsed,
            theme: currentGameState.campaign.theme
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
