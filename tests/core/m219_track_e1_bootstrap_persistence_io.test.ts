import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import JSZip from 'jszip';
import { startNewGame } from '../../src/core/bootstrap.ts';
import { startSandboxEncounter } from '../../src/core/bootstrap_sandbox.ts';
import { continueGame, initializeCampaignWorldEntities } from '../../src/core/bootstrap/world_entities_bootstrap.ts';
import {
  deleteEditorWorkspace,
  getInstalledCampaign,
  installCampaign,
  listEditorWorkspaces,
  listInstalledCampaigns,
  loadEditorWorkspace,
  openCampaignDB,
  resetCampaignDBCache,
  saveEditorWorkspace,
  uninstallCampaign
} from '../../src/core/campaign_store.ts';
import {
  getCachedWorldChunkDeltaSync,
  putWorldChunkDeltaSync,
  resetInMemoryChunkStore,
  resolveDefaultChunkScopeKey
} from '../../src/core/chunk_store.ts';
import { loadCampaign } from '../../src/core/loader.ts';
import {
  buildSpritePackBaseUrl,
  getCachedSpritePack,
  getCachedSpritePackCatalog,
  getLastSpritePackCatalogError,
  hydrateCampaignSpritePacks,
  loadSpritePack,
  loadSpritePackCatalog,
  resetSpritePackLoaderCache
} from '../../src/core/loader/sprite_pack_loader.ts';
import { clearModals, hasModalsOpen, pushModal } from '../../src/core/modal_manager.ts';
import {
  cancelPendingSave,
  flushPendingSave,
  hasPendingSave,
  scheduleDebouncedSave
} from '../../src/core/persistence_service.ts';
import { deleteSave, getSaveData, saveGame } from '../../src/core/save.ts';
import { setGameState } from '../../src/core/game-loop.ts';
import { clearScheduler, lockEngine } from '../../src/core/scheduler.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { CampaignEditor } from '../../src/editor/campaign_editor.ts';
import { auditCampaignLinks, getValueAtPath } from '../../src/editor/campaign_link_auditor.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { readCampaignFromZip, writeCampaignToZip } from '../../src/editor/workspace_file_service.ts';
import { generateArea } from '../../src/map/generator.ts';
import { createEmptyWorldChunk } from '../../src/map/world_chunk.ts';
import { clearStreamingPrefetchCache } from '../../src/systems/map/chunk_streaming.ts';
import { CampaignDataSchema, type CampaignData } from '../../src/types/campaign.types.ts';
import { ComponentType } from '../../src/types/components.types.ts';
import { UIMode, type GameState } from '../../src/types/game-state.types.ts';
import type { ValidationError } from '../../src/editor/validator/validator.types.ts';
import { NoLoadableSaveError } from '../../src/utils/save_errors.ts';
import type * as ROT from 'rot-js';
import { buildOpenArenaState, makeRecordingDisplay } from '../_helpers/fixtures.ts';
import { createMemoryIndexedDB, createMemoryStorage } from '../_helpers/mock_browser_storage.ts';

function makeHeadlessDisplay(): ROT.Display {
  const rec = makeRecordingDisplay();
  const options: Record<string, unknown> = { width: 40, height: 24, fontSize: 16, layout: 'rect' };
  const stub = {
    ...(rec.display as unknown as Record<string, unknown>),
    clear: (): void => {
      rec.display.clear();
    },
    setOptions: (next: Record<string, unknown>): void => {
      Object.assign(options, next);
    },
    getOptions: (): Record<string, unknown> => ({ ...options }),
    getContainer: (): HTMLElement | null => null,
    computeSize: (): [number, number] => [40, 24]
  };
  return stub as unknown as ROT.Display;
}

const ORIGINAL_LOCAL_STORAGE = globalThis.localStorage;
const ORIGINAL_SESSION_STORAGE = globalThis.sessionStorage;
const ORIGINAL_INDEXED_DB = globalThis.indexedDB;
const ORIGINAL_FETCH = globalThis.fetch;

describe('Milestone 219 — Track E1: Bootstrap, Persistence, Campaign I/O & Editor Coverage', () => {
  let localMem = createMemoryStorage();
  let sessionMem = createMemoryStorage();
  let idbMem = createMemoryIndexedDB();

  beforeEach(() => {
    localMem = createMemoryStorage();
    sessionMem = createMemoryStorage();
    idbMem = createMemoryIndexedDB();
    Object.defineProperty(globalThis, 'localStorage', { value: localMem.storage, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: sessionMem.storage,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'indexedDB', { value: idbMem.indexedDB, configurable: true, writable: true });
    resetCampaignDBCache();
    resetSpritePackLoaderCache();
    cancelPendingSave();
    clearModals();
    clearScheduler();
    clearStreamingPrefetchCache();
    resetInMemoryChunkStore();
  });

  afterEach(() => {
    cancelPendingSave();
    lockEngine();
    clearScheduler();
    clearModals();
    clearStreamingPrefetchCache();
    resetCampaignDBCache();
    resetSpritePackLoaderCache();
    Object.defineProperty(globalThis, 'localStorage', {
      value: ORIGINAL_LOCAL_STORAGE,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: ORIGINAL_SESSION_STORAGE,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      value: ORIGINAL_INDEXED_DB,
      configurable: true,
      writable: true
    });
    globalThis.fetch = ORIGINAL_FETCH;
  });

  test('console:campaign-store-test-harness round-trips installed campaigns and editor workspaces and surfaces DB open failures', async () => {
    const db = await openCampaignDB();
    expect(db).toBeDefined();

    const campaign = createBlankSlateCampaign('classic');
    const customCampaign: CampaignData = {
      ...campaign,
      manifest: { ...campaign.manifest, id: 'harness-camp', name: 'Harness Campaign' }
    };

    await installCampaign(customCampaign);
    const listed = await listInstalledCampaigns();
    expect(listed.some((c) => c.id === 'harness-camp')).toBe(true);
    const loaded = await getInstalledCampaign('harness-camp');
    expect(loaded?.manifest.name).toBe('Harness Campaign');

    await saveEditorWorkspace('ws_alpha', customCampaign);
    const workspaces = await listEditorWorkspaces();
    expect(workspaces.some((w) => w.id === 'ws_alpha')).toBe(true);
    const loadedWs = await loadEditorWorkspace('ws_alpha');
    expect(loadedWs?.manifest.id).toBe('harness-camp');

    await deleteEditorWorkspace('ws_alpha');
    expect(await loadEditorWorkspace('ws_alpha')).toBeUndefined();

    await uninstallCampaign('harness-camp');
    expect(await getInstalledCampaign('harness-camp')).toBeUndefined();

    // Reset clears stores and simulated DB open failure surfaces a typed Error
    idbMem.reset();
    resetCampaignDBCache();
    idbMem.setFailOpenError(new Error('Simulated IndexedDB open failure'));
    await expect(openCampaignDB()).rejects.toThrow('Simulated IndexedDB open failure');
  });

  test('console:campaign-loader-fetch-path-tests skips static fetch when installed, supports editor override, and rejects invalid campaigns', async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async (): Promise<Response> => {
      fetchCalls += 1;
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const valid = createBlankSlateCampaign('classic');
    const installed: CampaignData = {
      ...valid,
      manifest: { ...valid.manifest, id: 'installed-only-camp', name: 'Installed Only' }
    };
    await installCampaign(installed);

    // 1. Installed campaign loads directly without hitting fetch (zero speculative 404 invariant)
    const fromStore = await loadCampaign('installed-only-camp');
    expect(fromStore.manifest.name).toBe('Installed Only');
    expect(fetchCalls).toBe(0);

    // 2. Editor active document override in sessionStorage takes precedence
    const editorOverride: CampaignData = {
      ...installed,
      manifest: { ...installed.manifest, name: 'Editor Override Name' }
    };
    sessionMem.storage.setItem('editor_active_document', JSON.stringify(editorOverride));
    const fromEditor = await loadCampaign('installed-only-camp');
    expect(fromEditor.manifest.name).toBe('Editor Override Name');
    expect(fetchCalls).toBe(0);
    sessionMem.storage.removeItem('editor_active_document');

    // 3. Schema-invalid installed campaign is strictly rejected instead of silently normalized
    const invalidCampaign = {
      ...installed,
      manifest: { ...installed.manifest, id: 'broken-installed-camp', name: '' },
      rules: null
    } as unknown as CampaignData;
    await installCampaign(invalidCampaign);
    await expect(loadCampaign('broken-installed-camp')).rejects.toThrow(/Failed to validate installed campaign/i);
  });

  test('console:sprite-pack-loader-fetch-tests validates/caches catalog, diagnoses fetch/schema failures, and hydrates campaign packs', async () => {
    expect(buildSpritePackBaseUrl(undefined, '/app')).toBe('/app/data/sprite_packs');
    expect(buildSpritePackBaseUrl('retro_8x8', '/app/')).toBe('/app/data/sprite_packs/retro_8x8');

    const catalogPayload = {
      packs: [
        {
          id: 'retro_8x8',
          name: 'Retro 8x8',
          tileWidth: 8,
          tileHeight: 8
        }
      ]
    };
    const packPayload = {
      id: 'retro_8x8',
      name: 'Retro 8x8',
      spriteSheets: {
        main: {
          src: 'main.png',
          tileWidth: 8,
          tileHeight: 8,
          tileMap: {
            hero: [0, 0]
          }
        }
      }
    };

    let catalogFetches = 0;
    let packFetches = 0;
    globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.endsWith('/catalog.json')) {
        catalogFetches += 1;
        return new Response(JSON.stringify(catalogPayload), { status: 200 });
      }
      if (url.endsWith('/retro_8x8/pack.json')) {
        packFetches += 1;
        return new Response(JSON.stringify(packPayload), { status: 200 });
      }
      return new Response('Not found', { status: 404, statusText: 'Not Found' });
    }) as unknown as typeof fetch;

    const firstCatalog = await loadSpritePackCatalog();
    expect(firstCatalog.packs).toHaveLength(1);
    expect(getLastSpritePackCatalogError()).toBeUndefined();
    expect(getCachedSpritePackCatalog()?.packs[0]?.id).toBe('retro_8x8');

    // Second call reuses cache without refetching
    const secondCatalog = await loadSpritePackCatalog();
    expect(secondCatalog.packs).toHaveLength(1);
    expect(catalogFetches).toBe(1);

    // Hydration attaches declared sprite pack to campaign.theme.loadedSpritePacks
    const base = createBlankSlateCampaign('classic');
    const campaignWithPacks: CampaignData = {
      ...base,
      theme: {
        ...base.theme,
        spritePacks: ['retro_8x8']
      }
    };
    const hydrated = await hydrateCampaignSpritePacks(campaignWithPacks);
    expect(hydrated.theme.loadedSpritePacks?.['retro_8x8']?.id).toBe('retro_8x8');
    expect(getCachedSpritePack('retro_8x8')?.name).toBe('Retro 8x8');
    expect(packFetches).toBe(1);

    // Fetch failure and invalid catalog are diagnosable via getLastSpritePackCatalogError + strict mode
    resetSpritePackLoaderCache();
    globalThis.fetch = (async (): Promise<Response> => {
      return new Response('Server Error', { status: 503, statusText: 'Service Unavailable' });
    }) as unknown as typeof fetch;
    const failedRes = await loadSpritePackCatalog();
    expect(failedRes.packs).toHaveLength(0);
    expect(getLastSpritePackCatalogError()?.message).toContain('503');
    await expect(loadSpritePackCatalog({ strict: true })).rejects.toThrow('503');

    resetSpritePackLoaderCache();
    globalThis.fetch = (async (): Promise<Response> => {
      return new Response(JSON.stringify({ packs: 'not-an-array' }), { status: 200 });
    }) as unknown as typeof fetch;
    await expect(loadSpritePackCatalog({ strict: true })).rejects.toThrow(/Invalid sprite pack catalog/i);
    expect(getLastSpritePackCatalogError()?.message).toContain('Invalid sprite pack catalog');
    await expect(loadSpritePack('missing_pack')).rejects.toThrow(/Invalid sprite pack|Failed to load/i);
  });

  test('console:debounced-persistence-unit-tests coalesces bursts, suppresses sandbox/non-game saves, and flushes on unload', async () => {
    const campaign = createBlankSlateCampaign('classic');
    const { state } = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 2, playerY: 2 });

    // Burst of 3 Game-mode updates coalesces into 1 write with the newest state
    localMem.clearTracking();
    scheduleDebouncedSave({ ...state, globalTurn: 1 }, 15);
    scheduleDebouncedSave({ ...state, globalTurn: 2 }, 15);
    scheduleDebouncedSave({ ...state, globalTurn: 3 }, 15);
    expect(hasPendingSave()).toBe(true);
    expect(localMem.writes).toHaveLength(0);

    await new Promise<void>((resolve) => setTimeout(resolve, 40));
    expect(hasPendingSave()).toBe(false);
    expect(localMem.writes).toHaveLength(1);
    expect(getSaveData()).toContain('"globalTurn":3');

    // Sandbox and non-Game UIMode states are suppressed
    localMem.clearTracking();
    scheduleDebouncedSave({ ...state, isSandbox: true, globalTurn: 10 }, 10);
    expect(hasPendingSave()).toBe(false);
    scheduleDebouncedSave({ ...state, uiMode: UIMode.MainMenu, globalTurn: 11 }, 10);
    expect(hasPendingSave()).toBe(false);

    // Unload flush writes immediately without waiting for timer
    scheduleDebouncedSave({ ...state, globalTurn: 42 }, 5000);
    expect(hasPendingSave()).toBe(true);
    flushPendingSave();
    expect(hasPendingSave()).toBe(false);
    expect(localMem.writes).toHaveLength(1);
    expect(getSaveData()).toContain('"globalTurn":42');
  });

  test('console:new-game-bootstrap-tests & console:world-entities-init-tests initialize world entities, continueGame, and reject missing saves cleanly', async () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      manifest: { ...base.manifest, id: 'boot-camp', name: 'Bootstrap Campaign' },
      factions: {
        ...base.factions,
        guild_alpha: {
          player: 'neutral'
        }
      }
    };
    await installCampaign(campaign);

    const worldInit = initializeCampaignWorldEntities(campaign, 1);
    expect(worldInit.factionEntityIds['guild_alpha']).toBeDefined();
    expect(worldInit.areaEntityIds[campaign.rules.map.startingAreaId]).toBeDefined();
    const factionRecord = worldInit.initialPersistentEntities.get(worldInit.factionEntityIds['guild_alpha']!);
    expect(factionRecord?.components[ComponentType.Identity]).toBeDefined();
    expect(factionRecord?.components[ComponentType.Tags]).toBeDefined();
    expect(factionRecord?.components[ComponentType.Memory]).toBeDefined();

    // Open a modal prior to startNewGame to verify bootstrap clears modals
    pushModal(UIMode.Inventory);
    expect(hasModalsOpen()).toBe(true);

    const { state: seedState } = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 2, playerY: 2 });
    const display = makeHeadlessDisplay();
    let capturedState: GameState | null = null;
    await startNewGame(
      'boot-camp',
      seedState,
      display,
      (s) => {
        capturedState = s;
        setGameState(s);
      },
      1337
    );
    lockEngine();

    expect(capturedState).not.toBeNull();
    expect(hasModalsOpen()).toBe(false);
    expect(capturedState!.uiMode).toBe(UIMode.Game);
    expect(capturedState!.entities.length).toBeGreaterThan(0);
    expect(capturedState!.factionEntityIds['guild_alpha']).toBeDefined();
    expect(capturedState!.areaEntityIds[campaign.rules.map.startingAreaId]).toBeDefined();

    // Save the started session and restore through continueGame
    saveGame(capturedState!);
    let continuedState: GameState | null = null;
    await continueGame((s) => {
      continuedState = s;
      setGameState(s);
    });
    lockEngine();

    expect(continuedState).not.toBeNull();
    expect(continuedState!.campaignId).toBe('boot-camp');
    expect(continuedState!.entities.length).toBe(capturedState!.entities.length);

    // continueGame with no loadable save raises NoLoadableSaveError instead of silent no-op
    deleteSave();
    await expect(
      continueGame(() => {
        throw new Error('Should not invoke setGlobalState when no save exists');
      })
    ).rejects.toBeInstanceOf(NoLoadableSaveError);
  });

  test('console:sandbox-bootstrap-tests sets isSandbox without writing a save and clears chunk store + prefetch cache between runs', async () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      manifest: { ...base.manifest, id: 'sandbox-camp', name: 'Sandbox Campaign' }
    };
    await installCampaign(campaign);

    const { state: seedState } = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 2, playerY: 2 });
    const generatedArea = generateArea(campaign, campaign.rules.map.startingAreaId);
    const display = makeHeadlessDisplay();

    // Seed a stale chunk record in chunk_store under the sandbox scope before launching
    const scopeKey = resolveDefaultChunkScopeKey('sandbox-camp');
    const areaId = campaign.rules.map.startingAreaId;
    putWorldChunkDeltaSync(scopeKey, areaId, createEmptyWorldChunk(0, 0, 0));
    expect(getCachedWorldChunkDeltaSync(scopeKey, areaId, 0, 0, 0)).toBeDefined();

    localMem.clearTracking();
    let sandboxState: GameState | null = null;
    await startSandboxEncounter('sandbox-camp', seedState, display, generatedArea, (s) => {
      sandboxState = s;
      setGameState(s);
    });
    lockEngine();

    expect(sandboxState).not.toBeNull();
    expect(sandboxState!.isSandbox).toBe(true);
    expect(sandboxState!.entities.length).toBeGreaterThan(0);
    expect(localMem.writes).toHaveLength(0);
    expect(getCachedWorldChunkDeltaSync(scopeKey, areaId, 0, 0, 0)).toBeUndefined();
  });

  test('console:campaign-zip-import-export-test-coverage round-trips ZIPs and rejects truncated archives or unknown schemaVersion', async () => {
    const base = createBlankSlateCampaign('classic');
    const zipBlob = await writeCampaignToZip(base);
    const roundTripped = await readCampaignFromZip(zipBlob);
    expect(roundTripped.manifest.id).toBe(base.manifest.id);
    expect(roundTripped.manifest.schemaVersion).toBe(base.manifest.schemaVersion);
    expect(Object.keys(roundTripped.entities).sort()).toEqual(Object.keys(base.entities).sort());

    // Truncated / corrupt ZIP fails with diagnostic
    const truncated = new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])]);
    await expect(readCampaignFromZip(truncated)).rejects.toThrow(/Failed to parse ZIP archive/i);

    // Unknown future manifest schemaVersion is rejected with a diagnostic
    const badZip = new JSZip();
    badZip.file(
      'manifest.json',
      JSON.stringify({
        ...base.manifest,
        schemaVersion: 999
      })
    );
    const badBlob = await badZip.generateAsync({ type: 'blob' });
    await expect(readCampaignFromZip(badBlob)).rejects.toThrow(/Unsupported campaign manifest schemaVersion/i);
  });

  test('console:blank-slate-campaign-validation-test-coverage parses under CampaignDataSchema and stays zero-error across ZIP and editor round-trip', async () => {
    const blank = createBlankSlateCampaign('classic');
    const parsed = CampaignDataSchema.safeParse(blank);
    expect(parsed.success).toBe(true);
    const report = await validateCampaign(blank);
    expect(report.errors.filter((e) => e.severity === 'error')).toHaveLength(0);

    const zipBlob = await writeCampaignToZip(blank);
    const reimported = await readCampaignFromZip(zipBlob);
    const editor = new CampaignEditor(reimported);
    const postRoundTripErrors = editor.validate().filter((e) => e.severity === 'error');
    expect(postRoundTripErrors).toHaveLength(0);
  });

  test('console:campaign-link-auditor-test-coverage & console:editor-undo-redo-test-coverage detect dangling refs and restore exact state across undo/redo', () => {
    const blank = createBlankSlateCampaign('classic');
    const startingAreaId = blank.rules.map.startingAreaId;
    const editor = new CampaignEditor(structuredClone(blank));

    expect(editor.canUndo()).toBe(false);
    expect(editor.canRedo()).toBe(false);

    // Introduce a dangling reference inside rules.map.startingAreaId -> auditor catches it
    editor.applyOperations([{ op: 'replace', path: '/rules/map/startingAreaId', value: 'missing_area_xyz' }]);
    expect(editor.canUndo()).toBe(true);
    expect(editor.canRedo()).toBe(false);

    const brokenVal = getValueAtPath(editor.getDocument(), '/rules/map/startingAreaId');
    expect(brokenVal).toBe('missing_area_xyz');

    const audited: ValidationError[] = [];
    auditCampaignLinks(editor.getDocument(), audited);
    expect(audited.some((e) => e.path.includes('startingAreaId') || e.message.includes('missing_area_xyz'))).toBe(true);

    // Second edit: rename campaign manifest
    editor.applyOperations([{ op: 'replace', path: '/manifest/name', value: 'Renamed Draft' }]);
    expect(editor.getDocument().manifest.name).toBe('Renamed Draft');

    // Undo back to step 1, then step 0 (original valid document)
    editor.undo();
    expect(editor.getDocument().manifest.name).toBe(blank.manifest.name);
    expect(editor.canRedo()).toBe(true);

    editor.undo();
    expect(editor.getDocument().rules.map.startingAreaId).toBe(startingAreaId);
    expect(editor.canUndo()).toBe(false);

    // After restoring reference via undo, both link auditor and editor.validate() agree there is no broken startingAreaId
    const postUndoAudit: ValidationError[] = [];
    auditCampaignLinks(editor.getDocument(), postUndoAudit);
    expect(postUndoAudit.some((e) => e.message.includes('missing_area_xyz'))).toBe(false);
    expect(editor.validate().filter((e) => e.severity === 'error')).toHaveLength(0);

    // Redo reapplies both edits cleanly
    editor.redo();
    expect(editor.getDocument().rules.map.startingAreaId).toBe('missing_area_xyz');
    editor.redo();
    expect(editor.getDocument().manifest.name).toBe('Renamed Draft');
    expect(editor.canRedo()).toBe(false);
  });
});
