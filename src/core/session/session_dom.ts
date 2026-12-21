import * as ROT from 'rot-js';
import { createToggleSettingsAction } from '../../actions/core.actions.ts';
import { readCampaignFromZip } from '../../editor/workspace_file_service.ts';
import { syncDisplayLayout } from '../../rendering/display.ts';
import { invalidateViewportSnapshot } from '../../rendering/presenter.ts';
import { applyCartridgeNewGameHook } from '../../rendering/ui/cartridge_ui_registry.ts';
import { applySettingsToDOM } from '../../rendering/ui/core/apply_settings.ts';
import { uiStore } from '../../rendering/ui/core/ui_store.ts';
import {
  clearEditorPlaytestActive,
  EDITOR_PLAYTEST_CAMPAIGN_ID_KEY,
  EDITOR_PLAYTEST_LAUNCH_KEY,
  EDITOR_PLAYTEST_SEED_KEY,
  EDITOR_PLAYTEST_SPAWN_KEY,
  markEditorPlaytestActive
} from '../../rendering/ui/editor/playtest_bridge.ts';
import { dialogService } from '../../rendering/ui/primitives/dialog_service.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import { type EntityId, UIMode } from '../../types/game-state.types.ts';
import type { RulesetId } from '../../types/ruleset.types.ts';
import { continueGame, startNewGame } from '../bootstrap.ts';
import { startSandboxEncounter } from '../bootstrap_sandbox.ts';
import { getInstalledCampaign, installCampaign, uninstallCampaign } from '../campaign_store.ts';
import { getPlayerEntityId } from '../ecs/ecs_core.ts';
import { getGameState, queuePlayerIntent, setGameState } from '../game-loop.ts';
import { loadCampaignRegistry } from '../loader.ts';
import { markAllDomainsDirty } from '../presentation_queue.ts';
import { initRNG } from '../rng.ts';
import { CampaignNotFoundError, getSaveData, hasSaveGame, IncompatibleSaveVersionError } from '../save.ts';
import { NoLoadableSaveError } from '../../utils/save_errors.ts';
import { clearScheduler } from '../scheduler.ts';

/** Encapsulated menu session selection accessor pair for test isolation (`M219`). */
export interface SessionSelectionController {
  readonly getSelectedRulesetId: () => RulesetId;
  readonly setSelectedRulesetId: (id: RulesetId) => void;
  readonly getSelectedCampaignId: () => string | null;
  readonly setSelectedCampaignId: (id: string | null) => void;
  readonly reset: () => void;
}

/**
 * Constructs an isolated ruleset/campaign selection controller that mirrors updates into `uiStore`.
 */
export function createSessionSelectionController(
  initialRulesetId: RulesetId = 'classic',
  initialCampaignId: string | null = null
): SessionSelectionController {
  let rulesetId: RulesetId = initialRulesetId;
  let campaignId: string | null = initialCampaignId;
  return {
    getSelectedRulesetId: (): RulesetId => rulesetId,
    setSelectedRulesetId: (id: RulesetId): void => {
      rulesetId = id;
      uiStore.updateMenuSelection({ selectedRulesetId: id });
    },
    getSelectedCampaignId: (): string | null => campaignId,
    setSelectedCampaignId: (id: string | null): void => {
      campaignId = id;
      uiStore.updateMenuSelection({ selectedCampaignId: id });
    },
    reset: (): void => {
      rulesetId = initialRulesetId;
      campaignId = initialCampaignId;
      uiStore.updateMenuSelection({ selectedRulesetId: rulesetId, selectedCampaignId: campaignId });
    }
  };
}

let activeSessionSelection: SessionSelectionController = createSessionSelectionController();
let boundDisplay: ROT.Display | null = null;

/** Replaces the active session selection controller (primarily for isolated tests) and returns a restorer. */
export function useSessionSelectionController(controller: SessionSelectionController): () => void {
  const prev = activeSessionSelection;
  activeSessionSelection = controller;
  uiStore.updateMenuSelection({
    selectedRulesetId: controller.getSelectedRulesetId(),
    selectedCampaignId: controller.getSelectedCampaignId()
  });
  return (): void => {
    activeSessionSelection = prev;
  };
}

/** Resets active ruleset and campaign menu selections back to defaults. */
export function resetSessionSelection(): void {
  activeSessionSelection.reset();
}

/** Returns the currently selected ruleset ID. */
export function getSelectedRulesetId(): RulesetId {
  return activeSessionSelection.getSelectedRulesetId();
}

/** Returns the currently selected campaign ID (or null). */
export function getSelectedCampaignId(): string | null {
  return activeSessionSelection.getSelectedCampaignId();
}

/** Sets the currently selected ruleset ID in both session state and `uiStore`. */
export function setSelectedRulesetId(id: RulesetId): void {
  activeSessionSelection.setSelectedRulesetId(id);
}

/** Sets the currently selected campaign ID in both session state and `uiStore`. */
export function setSelectedCampaignId(id: string | null): void {
  activeSessionSelection.setSelectedCampaignId(id);
}

/** Finds the active player entity ID in the current game state. */
export function getPlayerId(): EntityId | undefined {
  return getPlayerEntityId(getGameState());
}

/** Synchronizes the selected ruleset state into `uiStore` for `<RulesetSelectModal />`. */
export function refreshRulesetList(): void {
  uiStore.updateMenuSelection({ selectedRulesetId: getSelectedRulesetId() });
}

/** Uninstalls a user-installed campaign after confirmation via `dialogService`. */
export async function uninstallSelectedCampaign(campaignId: string): Promise<void> {
  let confirmMsg = 'Are you sure you want to uninstall this campaign?';
  if (hasSaveGame()) {
    const saveStr = getSaveData();
    if (saveStr && saveStr.includes(`"campaignId":"${campaignId}"`)) {
      confirmMsg = 'Uninstalling this campaign will orphan your current save file. Continue?';
    }
  }
  const confirmed = await dialogService.confirm({
    title: 'Uninstall Campaign',
    message: confirmMsg,
    confirmLabel: 'Uninstall',
    danger: true
  });
  if (!confirmed) return;

  try {
    await uninstallCampaign(campaignId);
    setSelectedCampaignId(null);
    await refreshCampaignList();
  } catch (err) {
    await dialogService.alert({
      title: 'Uninstall Failed',
      message: `Failed to uninstall campaign: ${(err as Error).message}`
    });
  }
}

/** Installs a campaign `.zip` archive via `dialogService` prompts and refreshes the campaign registry. */
export async function installCampaignFromFile(file: File): Promise<void> {
  try {
    const campaignData = await readCampaignFromZip(file);
    const existing = await getInstalledCampaign(campaignData.manifest.id);
    if (existing) {
      const overwrite = await dialogService.confirm({
        title: 'Overwrite Campaign',
        message: `Campaign "${campaignData.manifest.name}" is already installed. Overwrite?`,
        confirmLabel: 'Overwrite'
      });
      if (!overwrite) return;
    }
    await installCampaign(campaignData);
    await refreshCampaignList();
    setSelectedCampaignId(campaignData.manifest.id);
    await dialogService.alert({
      title: 'Campaign Installed',
      message: `Campaign "${campaignData.manifest.name}" installed successfully!`
    });
  } catch (err) {
    await dialogService.alert({
      title: 'Install Failed',
      message: `Failed to install campaign: ${(err as Error).message}`
    });
  }
}

/** Refreshes the campaign list filtered by the selected ruleset inside `uiStore`. */
export async function refreshCampaignList(): Promise<void> {
  const registry = await loadCampaignRegistry();
  const currentRulesetId = getSelectedRulesetId();
  const filteredCampaigns = registry.campaigns.filter((c) => (c.rulesetId ?? 'classic') === currentRulesetId);
  const firstId = filteredCampaigns[0]?.id ?? null;
  setSelectedCampaignId(firstId);
  uiStore.updateMenuSelection({
    availableCampaigns: filteredCampaigns,
    selectedCampaignId: firstId
  });
}

/** Navigates to the Ruleset Selection screen. */
export function openRulesetSelectMenu(): void {
  refreshRulesetList();
  setGameState({ ...getGameState(), uiMode: UIMode.RulesetSelect });
  applySettingsToDOM();
  markAllDomainsDirty();
}

/** Navigates to the Campaign Selection screen for the selected ruleset. */
export async function openCampaignSelectMenu(rulesetId?: RulesetId): Promise<void> {
  if (rulesetId) {
    setSelectedRulesetId(rulesetId);
  }
  await refreshCampaignList();
  setGameState({ ...getGameState(), uiMode: UIMode.CampaignSelect });
  applySettingsToDOM();
  markAllDomainsDirty();
}

/** Returns to the Main Menu screen. */
export function returnToMainMenu(): void {
  clearEditorPlaytestActive();
  setGameState({ ...getGameState(), uiMode: UIMode.MainMenu });
  applySettingsToDOM();
  markAllDomainsDirty();
}

/** Enters the Campaign Editor / Dev Tools workspace. */
export function openEditorMode(): void {
  clearScheduler();
  setGameState({ ...getGameState(), uiMode: UIMode.Editor });
  applySettingsToDOM();
  markAllDomainsDirty();
}

/** Opens the Settings modal (optionally activating a specific tab such as `'keybinds'`). */
export function openSettingsModal(initialTab: string | null = null): void {
  uiStore.setSettingsInitialTab(initialTab);
  const pId = getPlayerId();
  if (pId && getGameState().uiMode === UIMode.Game) {
    queuePlayerIntent(createToggleSettingsAction(pId));
  } else {
    setGameState({ ...getGameState(), uiMode: UIMode.Settings });
  }
  markAllDomainsDirty();
}

/** Closes the Settings modal back to gameplay or Main Menu. */
export function closeSettingsModal(): void {
  const pId = getPlayerId();
  if (pId && getGameState().entities.length > 0) {
    queuePlayerIntent(createToggleSettingsAction(pId));
  } else {
    setGameState({ ...getGameState(), uiMode: UIMode.MainMenu });
  }
  applySettingsToDOM();
  markAllDomainsDirty();
}

/** Launches a new game session for the selected campaign. */
export function startSelectedCampaign(campaignIdOverride?: string): void {
  const targetId = campaignIdOverride ?? getSelectedCampaignId();
  if (!targetId || !boundDisplay) return;
  clearEditorPlaytestActive();
  const display = boundDisplay;
  uiStore.updateMenuSelection({ isStartingCampaign: true });
  uiStore.setLoadingOverlay({
    visible: true,
    title: 'Forging World...',
    progress: 0.05,
    message: 'Preparing world...'
  });
  setTimeout(() => {
    startNewGame(
      targetId,
      getGameState(),
      display,
      (newState) => {
        setGameState(applyCartridgeNewGameHook(newState));
        applySettingsToDOM();
        markAllDomainsDirty();
      },
      undefined,
      undefined,
      (progress) => {
        uiStore.setLoadingOverlay({
          visible: true,
          title: 'Forging World History...',
          progress: progress.progress,
          message: progress.message
        });
      }
    ).finally(() => {
      uiStore.setLoadingOverlay({ visible: false, progress: 0, message: '' });
      uiStore.updateMenuSelection({ isStartingCampaign: false });
    });
  }, 50);
}

/** Continues an existing saved game session. */
export function continueSavedGame(): void {
  if (!boundDisplay) return;
  clearEditorPlaytestActive();
  const display = boundDisplay;
  continueGame((newState) => {
    syncDisplayLayout(display, newState);
    setGameState(newState);
    applySettingsToDOM();
    invalidateViewportSnapshot();
    markAllDomainsDirty();
  }).catch((err) => {
    if (err instanceof IncompatibleSaveVersionError) {
      void dialogService.alert({
        title: 'Incompatible Save Version',
        message: `${err.message}\n\nPlease start a new game to create a fresh save.`
      });
    } else if (err instanceof NoLoadableSaveError) {
      void dialogService.alert({
        title: 'No Saved Game',
        message: err.message
      });
    } else if (err instanceof CampaignNotFoundError) {
      void dialogService.alert({
        title: 'Load Save Failed',
        message: `Failed to load save game: ${err.message}\n\nPlease reinstall the missing campaign or start a new game.`
      });
    } else {
      throw err;
    }
  });
}

/** Binds the active ROT.Display reference and Campaign Editor playtest / sandbox session hooks. */
export function bindDOMControls(display: ROT.Display): void {
  boundDisplay = display;

  if (sessionStorage.getItem(EDITOR_PLAYTEST_LAUNCH_KEY) === 'true') {
    sessionStorage.removeItem(EDITOR_PLAYTEST_LAUNCH_KEY);
    markEditorPlaytestActive();
    const playtestSeed = sessionStorage.getItem(EDITOR_PLAYTEST_SEED_KEY);
    if (playtestSeed) {
      sessionStorage.removeItem(EDITOR_PLAYTEST_SEED_KEY);
      initRNG(Number(playtestSeed));
    }
    const spawnOverrideRaw = sessionStorage.getItem(EDITOR_PLAYTEST_SPAWN_KEY);
    let spawnOverride: { areaId: string; x: number; y: number; z?: number } | undefined;
    if (spawnOverrideRaw) {
      try {
        const parsed = JSON.parse(spawnOverrideRaw) as {
          areaId?: unknown;
          x?: unknown;
          y?: unknown;
          z?: unknown;
        };
        if (typeof parsed.areaId === 'string' && typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          spawnOverride = {
            areaId: parsed.areaId,
            x: parsed.x,
            y: parsed.y,
            ...(typeof parsed.z === 'number' ? { z: parsed.z } : {})
          };
        }
      } catch {
        // Ignore invalid spawn override
      }
      sessionStorage.removeItem(EDITOR_PLAYTEST_SPAWN_KEY);
    }
    const stagedCampaignId = sessionStorage.getItem(EDITOR_PLAYTEST_CAMPAIGN_ID_KEY)?.trim() || 'default';
    setTimeout(() => {
      startNewGame(
        stagedCampaignId,
        getGameState(),
        display,
        (newState) => {
          setGameState(applyCartridgeNewGameHook(newState));
          applySettingsToDOM();
          markAllDomainsDirty();
        },
        undefined,
        spawnOverride
      ).catch(console.error);
    }, 50);
  }

  window.addEventListener('PlaySandboxEncounter', (e: Event) => {
    const customEvent = e as CustomEvent<{
      generatedArea?: Parameters<typeof startSandboxEncounter>[3];
      campaign?: CampaignData;
    }>;
    const generatedArea = customEvent.detail?.generatedArea;
    if (!generatedArea) return;
    const preloadedCampaign = customEvent.detail?.campaign;
    const campaignId = preloadedCampaign?.manifest.id || 'default';
    clearScheduler();
    startSandboxEncounter(
      campaignId,
      getGameState(),
      display,
      generatedArea,
      (newState) => {
        setGameState(newState);
        applySettingsToDOM();
        markAllDomainsDirty();
      },
      preloadedCampaign
    ).catch(console.error);
  });
}
