import { describe, expect, it } from 'bun:test';
import JSZip from 'jszip';
import {
  CAMPAIGN_AUXILIARY_FILES,
  CAMPAIGN_SCHEMA_REGISTRY,
  getCampaignFileDescriptors
} from '../../src/constants/campaign_manifest.constants.ts';
import {
  EDITOR_PLAYTEST_IDB_SENTINEL,
  EDITOR_PLAYTEST_IDB_WORKSPACE_ID,
  loadCampaign
} from '../../src/core/loader.ts';
import {
  installCampaign,
  loadEditorWorkspace,
  saveEditorWorkspace
} from '../../src/core/campaign_store.ts';
import {
  buildRulesetSwitchOperations,
  dehydrateCampaignForTransfer,
  hydrateCampaignForRuleset,
  stripUnmodifiedRulesetBaseRecords
} from '../../src/core/loader/campaign_hydration.ts';
import { runBalanceSimulations } from '../../src/editor/balance_simulator.ts';
import { CampaignEditor } from '../../src/editor/campaign_editor.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { buildAddFactionOps, buildSetFactionRelationOps } from '../../src/editor/faction_matrix_ops.ts';
import { runAIArena } from '../../src/editor/simulation/ai_arena.ts';
import { buildValidationQuickFixes } from '../../src/editor/validation_quick_fixes.ts';
import {
  getPreservedAuxiliaryFiles,
  readCampaignFromZip,
  writeCampaignToZip
} from '../../src/editor/workspace_file_service.ts';
import { isCategoryReadOnly, VIEW_GROUPS } from '../../src/rendering/editor/editor_config.ts';
import { EditorStore } from '../../src/rendering/ui/editor/editor_store.ts';
import {
  clearEditorPlaytestActive,
  EDITOR_ACTIVE_DOCUMENT_KEY,
  EDITOR_PLAYTEST_CAMPAIGN_ID_KEY,
  EDITOR_PLAYTEST_LAUNCH_KEY,
  stageEditorPlaytestLaunch
} from '../../src/rendering/ui/editor/playtest_bridge.ts';
import { buildDialogueSimMockState } from '../../src/rendering/ui/editor/views/DialogueSimulatorPanel.tsx';
import { evaluateCondition } from '../../src/systems/trigger.system.ts';
import { CampaignDataSchema, type CampaignData } from '../../src/types/campaign.types.ts';
import { GameEventType, type GameEvent } from '../../src/types/events.types.ts';
import { toEntityId } from '../../src/types/game-state.types.ts';
import { resolveCampaignDefaults } from '../../src/utils/campaign_defaults.ts';
import { applyPatch } from '../../src/utils/json-patch.ts';
import { loadCampaignFromDisk } from '../_helpers/fixtures.ts';
import { createMemoryIndexedDB, createMemoryStorage } from '../_helpers/mock_browser_storage.ts';

function createCustomNoFloorCampaign(): CampaignData {
  const base = structuredClone(loadCampaignFromDisk('default'));
  base.manifest.id = 'orbital_station';
  base.manifest.name = 'Orbital Station';
  base.tiles = {
    bulkhead: { id: 'bulkhead', name: 'Bulkhead', glyph: '#', fg: '#888888', bg: '#000000', walkable: false, blocksSight: true },
    deck_plating: { id: 'deck_plating', name: 'Deck Plating', glyph: '.', fg: '#aaaaaa', bg: '#111111', walkable: true, blocksSight: false }
  };
  base.factions = {
    crew: { crew: 'friendly', xenomorph: 'hostile' },
    xenomorph: { crew: 'hostile', xenomorph: 'friendly' }
  };
  base.entities = {
    colonist_hero: {
      id: 'colonist_hero',
      name: 'Colonist Hero',
      glyph: '@',
      fg: '#00ff00',
      bg: '#000000',
      isActor: true,
      tags: ['actor', 'protagonist'],
      fighter: { maxHp: 45, attack: 10, defense: 4 },
      faction: 'crew'
    },
    alien_stalker: {
      id: 'alien_stalker',
      name: 'Alien Stalker',
      glyph: 'X',
      fg: '#ff0000',
      bg: '#000000',
      isActor: true,
      tags: ['actor', 'hostile'],
      roleTags: ['protein'],
      fighter: { maxHp: 20, attack: 6, defense: 2 },
      faction: 'xenomorph'
    }
  };
  base.areas = {
    hangar: {
      id: 'hangar',
      name: 'Hangar',
      generatorType: 'static',
      dangerRating: 1,
      connections: [],
      staticMap: {
        layout: ['#####', '#...#', '#...#', '#####'],
        legend: { '#': 'bulkhead', '.': 'deck_plating' }
      }
    }
  };
  base.rules.map.startingAreaId = 'hangar';
  return base;
}

describe('Milestone 225 — Self-Adapting Campaign Editor Stability & Parity', () => {
  it('CAMPAIGN_SCHEMA_REGISTRY exhaustively covers CampaignDataSchema with unique disk filenames', () => {
    const schemaKeys = Object.keys(CampaignDataSchema.shape).sort();
    const manifestKeys = Object.keys(CAMPAIGN_SCHEMA_REGISTRY).sort();
    expect(manifestKeys).toEqual(schemaKeys);

    const files = getCampaignFileDescriptors();
    const seenFilenames = new Set<string>();
    for (const desc of files) {
      expect(seenFilenames.has(desc.filename)).toBe(false);
      seenFilenames.add(desc.filename);
    }

    expect(CAMPAIGN_AUXILIARY_FILES).toContain('keybinds.json');
    expect(VIEW_GROUPS.flatMap((g) => g.tabs).some((t) => t.id === 'triggerBuckets')).toBe(false);
    expect(isCategoryReadOnly('systemContent')).toBe(true);
  });

  it('loads all optional M219 registries on standalone disk load and ignores HTML fallbacks quietly', async () => {
    const diskDoc = loadCampaignFromDisk('default');
    const customFarming = {
      water_crop: {
        id: 'water_crop',
        label: 'Water Crop',
        actionCost: 'standard',
        reachTiles: 1,
        effectHandler: 'water'
      }
    };
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.endsWith('/farming_verbs.json')) {
        return new Response(JSON.stringify(customFarming), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      const desc = getCampaignFileDescriptors().find((d) => url.endsWith(`/${d.filename}`));
      if (desc) {
        if (desc.optional) {
          return new Response('<html><body>SPA fallback</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' }
          });
        }
        return new Response(JSON.stringify(diskDoc[desc.key] ?? {}), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    try {
      const loaded = await loadCampaign('custom-standalone', { ignoreEditorSessionOverride: true });
      expect(loaded.farmingVerbs?.['water_crop']?.label).toBe('Water Crop');
      expect(loaded.languages).toEqual({});
      expect(loaded.investigationRules).toEqual({});
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('strips unmodified ruleset base records on ZIP export while preserving overrides and keybinds.json', async () => {
    const doc = structuredClone(loadCampaignFromDisk('default'));
    const rulesetBase = {
      items: {
        srd_torch: {
          id: 'srd_torch',
          name: 'SRD Torch',
          glyph: 't',
          fg: '#ffaa00',
          bg: '#000000',
          tags: ['light']
        },
        srd_override_sword: {
          id: 'srd_override_sword',
          name: 'Original Sword',
          glyph: '/',
          fg: '#cccccc',
          bg: '#000000',
          tags: ['weapon']
        }
      },
      effects: {},
      entities: {},
      status: {}
    };

    const mutatedDoc = {
      ...doc,
      items: {
        ...doc.items,
        ...rulesetBase.items,
        srd_override_sword: { ...rulesetBase.items.srd_override_sword, name: 'Campaign Custom Sword' }
      },
      systemContent: { classes: { fighter: { id: 'fighter' } } }
    } as CampaignData;

    const stripped = stripUnmodifiedRulesetBaseRecords(mutatedDoc, rulesetBase);
    expect(stripped.items['srd_torch']).toBeUndefined();
    expect(stripped.items['srd_override_sword']?.name).toBe('Campaign Custom Sword');

    const exportedBlob = await writeCampaignToZip(mutatedDoc, { rulesetBase });
    const rawZip = await JSZip.loadAsync(exportedBlob);
    const itemsRaw = JSON.parse(await rawZip.file('items.json')!.async('string')) as Record<string, unknown>;
    expect(itemsRaw['srd_torch']).toBeUndefined();
    expect(itemsRaw['srd_override_sword']).toBeDefined();
    expect(rawZip.file('system_content.json')).toBeNull();
    expect(rawZip.file('trigger_buckets.json')).toBeNull();

    // Inject auxiliary keybinds.json and confirm preservation even after immutable CampaignEditor edits
    rawZip.file('keybinds.json', JSON.stringify({ moveNorth: ['KeyW'] }));
    const importedBlob = await rawZip.generateAsync({ type: 'blob' });
    const reimported = await readCampaignFromZip(importedBlob);
    const preservedAux = getPreservedAuxiliaryFiles(reimported);
    expect(preservedAux?.['keybinds.json']).toBe(JSON.stringify({ moveNorth: ['KeyW'] }));

    const editedDoc = applyPatch(reimported, [{ op: 'replace', path: '/manifest/name', value: 'Edited Campaign' }]);
    const reexportedBlob = await writeCampaignToZip(editedDoc, {
      rulesetBase,
      ...(preservedAux ? { auxiliaryFiles: preservedAux } : {})
    });
    const reexportedZip = await JSZip.loadAsync(reexportedBlob);
    expect(reexportedZip.file('keybinds.json')).not.toBeNull();
    expect(await reexportedZip.file('keybinds.json')!.async('string')).toBe(JSON.stringify({ moveNorth: ['KeyW'] }));

    const hydrated = await hydrateCampaignForRuleset(reimported, {
      normalize: true,
      hydrateSprites: false,
      rulesetBase,
      systemContent: { classes: { fighter: { id: 'fighter' } } }
    });
    expect(hydrated.items['srd_torch']).toBeDefined();
    expect(hydrated.items['srd_override_sword']?.name).toBe('Campaign Custom Sword');
  });

  it('dehydrates playtest payloads, spills to IDB on quota error, clears override keys, and honors ignoreEditorSessionOverride', async () => {
    const origSessionStorage = globalThis.sessionStorage;
    const origLocalStorage = globalThis.localStorage;
    const origIndexedDB = globalThis.indexedDB;
    const origWindow = globalThis.window;
    const sessionMem = createMemoryStorage();
    const localMem = createMemoryStorage();
    const idbMem = createMemoryIndexedDB();
    Object.defineProperty(globalThis, 'sessionStorage', { value: sessionMem.storage, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: localMem.storage, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'indexedDB', { value: idbMem.indexedDB, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: sessionMem.storage, localStorage: localMem.storage, indexedDB: idbMem.indexedDB },
      configurable: true,
      writable: true
    });
    try {
      const doc = structuredClone(loadCampaignFromDisk('default'));
      doc.systemContent = { huge: { a: { id: 'a' } } };
      const compact = dehydrateCampaignForTransfer(doc, { keepSystemContent: false });
      expect(compact.systemContent).toBeUndefined();
      expect(compact.triggerBuckets).toBeUndefined();

      await stageEditorPlaytestLaunch(doc, { seed: '99' });
      expect(sessionStorage.getItem(EDITOR_PLAYTEST_LAUNCH_KEY)).toBe('true');
      expect(sessionStorage.getItem(EDITOR_PLAYTEST_CAMPAIGN_ID_KEY)).toBe(doc.manifest.id);
      const stored = JSON.parse(sessionStorage.getItem(EDITOR_ACTIVE_DOCUMENT_KEY) ?? '{}') as CampaignData;
      expect(stored.systemContent).toBeUndefined();

      // Simulate QuotaExceededError -> awaited IDB sentinel spillover actually persists before returning
      const origSetItem = sessionStorage.setItem.bind(sessionStorage);
      sessionStorage.setItem = ((key: string, value: string): void => {
        if (key === EDITOR_ACTIVE_DOCUMENT_KEY && value !== EDITOR_PLAYTEST_IDB_SENTINEL) {
          throw new Error('QuotaExceededError');
        }
        origSetItem(key, value);
      }) as typeof sessionStorage.setItem;
      try {
        await stageEditorPlaytestLaunch(doc);
        expect(sessionStorage.getItem(EDITOR_ACTIVE_DOCUMENT_KEY)).toBe(EDITOR_PLAYTEST_IDB_SENTINEL);
        const persistedInIdb = await loadEditorWorkspace(EDITOR_PLAYTEST_IDB_WORKSPACE_ID);
        expect(persistedInIdb?.manifest.id).toBe(doc.manifest.id);
      } finally {
        sessionStorage.setItem = origSetItem;
      }

      clearEditorPlaytestActive();
      expect(sessionStorage.getItem(EDITOR_ACTIVE_DOCUMENT_KEY)).toBeNull();
      expect(sessionStorage.getItem(EDITOR_PLAYTEST_CAMPAIGN_ID_KEY)).toBeNull();

      // Verify ignoreEditorSessionOverride bypasses active editor session override
      const overrideDoc = structuredClone(doc);
      overrideDoc.manifest.id = 'override_id';
      sessionStorage.setItem(EDITOR_ACTIVE_DOCUMENT_KEY, JSON.stringify(overrideDoc));
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input);
        if (url.includes('real-disk-camp/manifest.json')) {
          return new Response(JSON.stringify({ ...doc.manifest, id: 'real-disk-camp' }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
        const desc = getCampaignFileDescriptors().find((d) => url.endsWith(`/${d.filename}`));
        if (desc) {
          if (desc.optional) {
            return new Response('', { status: 404 });
          }
          return new Response(JSON.stringify(doc[desc.key] ?? {}), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
        return new Response('{}', { status: 404 });
      }) as unknown as typeof fetch;
      try {
        const bypassed = await loadCampaign('real-disk-camp', { ignoreEditorSessionOverride: true });
        expect(bypassed.manifest.id).toBe('real-disk-camp');
      } finally {
        globalThis.fetch = origFetch;
      }
    } finally {
      Object.defineProperty(globalThis, 'sessionStorage', { value: origSessionStorage, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'localStorage', { value: origLocalStorage, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'indexedDB', { value: origIndexedDB, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    }
  });

  it('resolves dynamic defaults without floor/orc/protein bugs and runs arenas + balance sim on custom campaigns', () => {
    const customDoc = createCustomNoFloorCampaign();
    const defaults = resolveCampaignDefaults(customDoc);
    expect(defaults.walkableTileId).toBe('deck_plating');
    expect(defaults.wallTileId).toBe('bulkhead');
    expect(defaults.playerTemplateId).toBe('colonist_hero');
    expect(defaults.hostileTemplateId).toBe('alien_stalker');

    const arenaRes = runAIArena('colonist_hero', 'alien_stalker', customDoc, 20);
    expect(arenaRes.telemetry.turnsElapsed).toBeGreaterThan(0);

    const balanceRes = runBalanceSimulations(customDoc, 2);
    expect(balanceRes.combat.avgTurns).toBeGreaterThan(0);
    expect(balanceRes.hunger.avgTurnsToStarve).toBeGreaterThan(0);
  });

  it('evaluates DialogueSimulatorPanel mock state with valid ComponentBag records and builds symmetric faction quick-fixes', () => {
    const doc = createCustomNoFloorCampaign();
    const mockState = buildDialogueSimMockState(doc, ['knows_secret'], ['artifact_lore'], { crew: 50 });
    const dummyEvent = { type: GameEventType.EntityMoved } as unknown as GameEvent;

    expect(
      evaluateCondition(mockState, dummyEvent, {
        type: 'has_fact',
        target: 'knows_secret',
        _npcEntityId: toEntityId(2),
        entityId: toEntityId(2),
        _playerEntityId: toEntityId(1)
      })
    ).toBe(true);

    expect(
      evaluateCondition(mockState, dummyEvent, {
        type: 'has_fact',
        target: 'missing_fact',
        _npcEntityId: toEntityId(2),
        entityId: toEntityId(2),
        _playerEntityId: toEntityId(1)
      })
    ).toBe(false);

    expect(
      evaluateCondition(mockState, dummyEvent, {
        type: 'has_knowledge',
        knowledgeId: 'artifact_lore',
        _npcEntityId: toEntityId(2),
        entityId: toEntityId(2),
        _playerEntityId: toEntityId(1)
      })
    ).toBe(true);

    expect(
      evaluateCondition(mockState, dummyEvent, {
        type: 'faction_standing',
        target: 'crew',
        operator: '>=',
        value: 50,
        _npcEntityId: toEntityId(2),
        entityId: toEntityId(2),
        _playerEntityId: toEntityId(1)
      })
    ).toBe(true);

    const addOps = buildAddFactionOps(doc, '/factions', 'merchants');
    const updated = applyPatch(doc, addOps);
    expect(updated.factions['merchants']?.['crew']).toBe('neutral');
    expect(updated.factions['crew']?.['merchants']).toBe('neutral');

    const relOps = buildSetFactionRelationOps('/factions', 'crew', 'merchants', 'friendly');
    const updatedRel = applyPatch(updated, relOps);
    expect(updatedRel.factions['crew']?.['merchants']).toBe('friendly');
    expect(updatedRel.factions['merchants']?.['crew']).toBe('friendly');

    const factionFixes = buildValidationQuickFixes(doc, {
      path: '/lawProfiles/station_law/factionId',
      message: 'Law profile "station_law" references unknown factionId "syndicate".',
      severity: 'error'
    });
    expect(factionFixes.length).toBeGreaterThan(0);
    // Reject array categories like rumorPropagation in quick-fix generator
    const arrayCategoryFixes = buildValidationQuickFixes(doc, {
      path: '/rumorPropagation/0/sourceId',
      message: 'Rumor rule references unknown factionId "missing_faction".',
      severity: 'error'
    });
    expect(arrayCategoryFixes.every((fix) => !fix.ops.some((op) => op.path.startsWith('/rumorPropagation/')))).toBe(
      true
    );
  });

  it('debounces coalesced CampaignEditor validation and emits isCoalesced=false on settle so deep validation runs', async () => {
    const doc = loadCampaignFromDisk('default');
    const fastReport = await validateCampaign(doc, { includeFuzzer: false });
    expect(fastReport.errors.some((e) => e.path.startsWith('fuzzer.'))).toBe(false);

    const editor = new CampaignEditor(structuredClone(doc));
    const events: Array<{ isCoalesced: boolean; errorCount: number }> = [];
    editor.onChange((_d, errs, isCoalesced) => {
      events.push({ isCoalesced, errorCount: errs.length });
    });
    events.length = 0;

    // Two coalesced keystrokes: both immediately emit isCoalesced=true without synchronous validation
    editor.applyOperations([{ op: 'replace', path: '/rules/map/startingAreaId', value: 'nonexistent_a' }], true);
    editor.applyOperations([{ op: 'replace', path: '/rules/map/startingAreaId', value: 'nonexistent_ab' }], true);
    expect(editor.getDocument().rules.map.startingAreaId).toBe('nonexistent_ab');
    expect(events.length).toBe(2);
    expect(events.every((e) => e.isCoalesced)).toBe(true);

    // Wait past VALIDATION_DEBOUNCE_MS (250ms) -> settle fires with isCoalesced=false and fresh errors
    await new Promise<void>((resolve) => setTimeout(resolve, 320));
    expect(events.length).toBe(3);
    expect(events[2]?.isCoalesced).toBe(false);
    expect((events[2]?.errorCount ?? 0) > 0).toBe(true);
    editor.dispose();
  });

  it('applies rulesetId switch atomically in one undoable transaction without deleting /items on Undo', () => {
    const doc = structuredClone(loadCampaignFromDisk('default'));
    doc.manifest.rulesetId = 'classic';
    delete doc.systemContent;
    const initialItemCount = Object.keys(doc.items).length;

    const editor = new CampaignEditor(doc);
    const oldBase = { items: {}, entities: {}, status: {}, effects: {} };
    const newBase = {
      items: {
        dnd_longsword: {
          id: 'dnd_longsword',
          name: 'Longsword',
          glyph: '/',
          fg: '#cccccc',
          bg: '#000000',
          tags: ['weapon']
        }
      },
      entities: {},
      status: {},
      effects: {}
    };
    const newSys = { classes: { fighter: { id: 'fighter', name: 'Fighter' } } };

    const ops = buildRulesetSwitchOperations(editor.getDocument(), 'dnd35e', oldBase, {}, newBase, newSys);
    editor.applyOperations(ops, false);

    expect(editor.getDocument().manifest.rulesetId).toBe('dnd35e');
    expect(editor.getDocument().items['dnd_longsword']).toBeDefined();
    expect(editor.getDocument().systemContent).toEqual(newSys);

    // Single Undo must revert BOTH manifest.rulesetId AND items/systemContent cleanly
    editor.undo();
    expect(editor.getDocument().manifest.rulesetId).toBe('classic');
    expect(editor.getDocument().items['dnd_longsword']).toBeUndefined();
    expect(Object.keys(editor.getDocument().items).length).toBe(initialItemCount);
    expect(editor.getDocument().systemContent).toBeUndefined();
    editor.dispose();
  });

  it('normalizes legacy IDB drafts on loadFromIDB, hydrates stripped installed campaigns, and disposes replaced controllers', async () => {
    const origIndexedDB = globalThis.indexedDB;
    const origWindow = globalThis.window;
    const origSessionStorage = globalThis.sessionStorage;
    const sessionMem = createMemoryStorage();
    const idbMem = createMemoryIndexedDB();
    Object.defineProperty(globalThis, 'indexedDB', { value: idbMem.indexedDB, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: sessionMem.storage, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', {
      value: { indexedDB: idbMem.indexedDB, sessionStorage: sessionMem.storage },
      configurable: true,
      writable: true
    });

    try {
      const legacyDoc = structuredClone(loadCampaignFromDisk('default')) as unknown as Record<string, unknown>;
      delete legacyDoc['farmingVerbs'];
      delete legacyDoc['languages'];
      await saveEditorWorkspace('ws_legacy_draft', legacyDoc as unknown as CampaignData);

      const editor = new CampaignEditor(structuredClone(loadCampaignFromDisk('default')));
      await editor.loadFromIDB('ws_legacy_draft');
      expect(editor.getDocument().farmingVerbs).toEqual({});
      expect(editor.getDocument().languages).toEqual({});
      editor.dispose();

      // Verify installed campaign without systemContent gets normalized & hydrated on loadCampaign
      const installedDoc = structuredClone(loadCampaignFromDisk('default'));
      installedDoc.manifest.id = 'installed-stripped-classic';
      delete installedDoc.theme.spritePacks;
      delete (installedDoc as unknown as Record<string, unknown>)['farmingVerbs'];
      await installCampaign(installedDoc);
      const loadedInstalled = await loadCampaign('installed-stripped-classic', { ignoreEditorSessionOverride: true });
      expect(loadedInstalled.manifest.id).toBe('installed-stripped-classic');
      expect(loadedInstalled.farmingVerbs).toEqual({});

      // Verify EditorStore disposes previously bound controller on rebind and reset
      const store = new EditorStore();
      let disposedCount = 0;
      const firstEditor = new CampaignEditor(structuredClone(loadCampaignFromDisk('default')));
      const origDispose = firstEditor.dispose.bind(firstEditor);
      firstEditor.dispose = (): void => {
        disposedCount += 1;
        origDispose();
      };
      const secondEditor = new CampaignEditor(structuredClone(loadCampaignFromDisk('default')));
      store.bindController(firstEditor);
      store.bindController(secondEditor);
      expect(disposedCount).toBe(1);
      expect(store.getSnapshot().isRunningFuzzer).toBe(false);
      store.reset();
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { value: origIndexedDB, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'sessionStorage', {
        value: origSessionStorage,
        configurable: true,
        writable: true
      });
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    }
  });
});
