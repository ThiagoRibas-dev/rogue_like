import { afterEach, describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { h, render } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { z } from 'zod';
import {
  CAMPAIGN_SCHEMA_REGISTRY,
  type CampaignCategoryDescriptor
} from '../../src/constants/campaign_manifest.constants.ts';
import { CampaignEditor } from '../../src/editor/campaign_editor.ts';
import {
  buildAddDialogueNodeOps,
  buildDeleteDialogueNodeOps,
  buildDeleteDialogueOptionOps,
  buildRenameDialogueNodeOps,
  buildReorderDialogueOptionOps
} from '../../src/editor/dialogue_tree_ops.ts';
import { validateEditorRecordId } from '../../src/editor/editor_id_validation.ts';
import { buildSetFactionRelationOps } from '../../src/editor/faction_matrix_ops.ts';
import { buildReferenceIndex, queryUsages } from '../../src/editor/reference_index.ts';
import {
  CAMPAIGN_CATEGORY_META,
  isCategoryReadOnly,
  resolveEffectiveEditorGroupId,
  VIEW_GROUPS
} from '../../src/rendering/editor/editor_config.ts';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { EditorSidebar } from '../../src/rendering/ui/editor/EditorSidebar.tsx';
import {
  exportValidatedCampaignZip,
  exportValidatedModPatchZip
} from '../../src/rendering/ui/editor/EditorToolbar.tsx';
import { PlaytestLaunchModal } from '../../src/rendering/ui/editor/PlaytestLaunchModal.tsx';
import { editorStore } from '../../src/rendering/ui/editor/editor_store.ts';
import { ZodFormRenderer } from '../../src/rendering/ui/editor/forms/ZodFormRenderer.tsx';
import { ZodRecordEditor } from '../../src/rendering/ui/editor/forms/ZodRecordEditor.tsx';
import {
  EDITOR_PLAYTEST_SEED_KEY,
  EDITOR_PLAYTEST_SPAWN_KEY,
  stageEditorPlaytestLaunch
} from '../../src/rendering/ui/editor/playtest_bridge.ts';
import { DialogueEditor } from '../../src/rendering/ui/editor/views/DialogueEditor.tsx';
import {
  buildNextBakedTriggerId,
  inferTriggerVariableRefKind,
  resolveTypedTriggerBinding,
  TriggerComposer
} from '../../src/rendering/ui/editor/views/TriggerComposer.tsx';
import {
  COMBOBOX_AUTO_UPGRADE_THRESHOLD,
  filterAndRankComboboxOptions
} from '../../src/rendering/ui/primitives/SearchableCombobox.tsx';
import { dialogService } from '../../src/rendering/ui/primitives/dialog_service.ts';
import {
  computeFitCamera,
  screenToWorld,
  WORLD_GRAPH_MAX_ZOOM,
  WORLD_GRAPH_MIN_ZOOM,
  worldToScreen
} from '../../src/rendering/ui/world_graph_canvas.ts';
import { CampaignDataSchema, type CampaignData } from '../../src/types/campaign.types.ts';
import type { DialogueTree } from '../../src/types/dialogue.types.ts';
import { applyPatch, generateInversePatch } from '../../src/utils/json-patch.ts';
import { loadCampaignFromDisk } from '../_helpers/fixtures.ts';
import { createMemoryStorage } from '../_helpers/mock_browser_storage.ts';

function createTestEditor(campaignId = 'default'): CampaignEditor {
  const doc = structuredClone(loadCampaignFromDisk(campaignId));
  return new CampaignEditor(doc);
}

async function flushUi(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 40));
}

function setupHappyDom(): {
  readonly domWindow: Window;
  readonly container: HTMLElement;
  readonly cleanup: () => Promise<void>;
} {
  const domWindow = new Window({ url: 'http://localhost:3000/' });
  const g = globalThis as Record<string, unknown>;
  const backup = {
    window: g['window'],
    document: g['document'],
    navigator: g['navigator'],
    HTMLElement: g['HTMLElement'],
    sessionStorage: g['sessionStorage'],
    requestAnimationFrame: g['requestAnimationFrame']
  };
  g['window'] = domWindow;
  g['document'] = domWindow.document;
  g['navigator'] = domWindow.navigator;
  g['HTMLElement'] = domWindow.HTMLElement;
  g['sessionStorage'] = domWindow.sessionStorage;
  g['requestAnimationFrame'] = (cb: FrameRequestCallback): number => {
    cb(0);
    return 1;
  };
  domWindow.document.body.innerHTML = '<div id="ui-root"></div>';
  const container = domWindow.document.getElementById('ui-root') as unknown as HTMLElement;

  const cleanup = async (): Promise<void> => {
    render(null, container);
    await flushUi();
    await domWindow.happyDOM.close();
    g['window'] = backup.window;
    g['document'] = backup.document;
    g['navigator'] = backup.navigator;
    g['HTMLElement'] = backup.HTMLElement;
    g['sessionStorage'] = backup.sessionStorage;
    g['requestAnimationFrame'] = backup.requestAnimationFrame;
  };

  return { domWindow, container, cleanup };
}

describe('Milestone 227 — Authoring UX, Navigation Tiering & Visual Workspaces', () => {
  afterEach(() => {
    editorStore.reset();
    while (uiStore.getSnapshot().dialogs.length > 0) {
      dialogService.dismissActive();
    }
  });

  it('routes non-core editable vocabulary registries into vocabularies group and keeps Core Config vocabularies in core', () => {
    const groupIds = VIEW_GROUPS.map((g) => g.id);
    expect(groupIds).toContain('vocabularies');

    const tagDesc = CAMPAIGN_SCHEMA_REGISTRY.tagRegistry;
    const sysDesc = CAMPAIGN_SCHEMA_REGISTRY.systemContent;
    expect(resolveEffectiveEditorGroupId(tagDesc)).toBe('core');
    expect(resolveEffectiveEditorGroupId(sysDesc)).toBe('core');
    expect(CAMPAIGN_CATEGORY_META.tagRegistry.groupId).toBe('core');
    expect(CAMPAIGN_CATEGORY_META.systemContent.groupId).toBe('core');
    expect(isCategoryReadOnly('systemContent')).toBe(true);

    const vocabGroup = VIEW_GROUPS.find((g) => g.id === 'vocabularies');
    const actorsGroup = VIEW_GROUPS.find((g) => g.id === 'actors');
    expect(vocabGroup).toBeDefined();
    expect(actorsGroup).toBeDefined();

    const expectedVocabKeys = (Object.entries(CAMPAIGN_SCHEMA_REGISTRY) as Array<[keyof CampaignData, CampaignCategoryDescriptor]>)
      .filter(([, desc]) => desc.tier === 'vocabulary' && desc.groupId !== 'core' && desc.editorVisibility !== 'hidden')
      .map(([key]) => key);
    expect(expectedVocabKeys.length).toBe(21);
    expect(vocabGroup!.tabs.map((t) => t.id).sort()).toEqual([...expectedVocabKeys].sort());

    expect(actorsGroup!.tabs.length).toBe(22);
    for (const tab of actorsGroup!.tabs) {
      if (tab.id in CAMPAIGN_SCHEMA_REGISTRY) {
        const desc = CAMPAIGN_SCHEMA_REGISTRY[tab.id as keyof CampaignData];
        expect(desc.tier).not.toBe('vocabulary');
      }
    }

    const allTabIds = VIEW_GROUPS.flatMap((g) => g.tabs.map((t) => t.id));
    expect(allTabIds).not.toContain('triggerBuckets');

    for (const campaignId of ['default', 'dnd35e_showcase'] as const) {
      const editor = createTestEditor(campaignId);
      const doc = editor.getDocument();
      for (const [key, desc] of Object.entries(CAMPAIGN_SCHEMA_REGISTRY) as Array<
        [keyof CampaignData, CampaignCategoryDescriptor]
      >) {
        if (desc.editorVisibility === 'hidden') continue;
        expect(CAMPAIGN_CATEGORY_META[key].groupId).toBe(resolveEffectiveEditorGroupId(desc));
      }
      expect(doc.manifest.id).toBeTruthy();
    }
  });

  it('offers Export WIP Anyway confirmation on validation errors and supports direct skipValidation bypass', async () => {
    const editor = createTestEditor();
    let exportedCount = 0;
    let modExportedCount = 0;

    editor.exportZipWorkspace = async () => {
      exportedCount += 1;
    };
    editor.exportModPatchZipWorkspace = async () => {
      modExportedCount += 1;
    };

    editorStore.bindController(editor);

    // Direct bypass skips validation even when document has errors.
    editor.applyOperations([{ op: 'add', path: '/rules/map/startingAreaId', value: 'missing_area_xyz' }]);
    await exportValidatedCampaignZip({ skipValidation: true });
    expect(exportedCount).toBe(1);

    // Cancel path opens validation dock and aborts export.
    const cancelPromise = exportValidatedCampaignZip();
    const cancelDialog = await new Promise<(typeof uiStore extends { getSnapshot(): { dialogs: ReadonlyArray<infer D> } } ? D : never) | undefined>((resolve) => {
      queueMicrotask(() => resolve(uiStore.getSnapshot().dialogs[0]));
    });
    expect(cancelDialog?.confirmLabel).toBe('Export WIP Anyway');
    dialogService.resolveConfirm(false);
    await cancelPromise;
    expect(exportedCount).toBe(1);
    expect(editorStore.getSnapshot().validationDockOpen).toBe(true);

    // Confirm path exports WIP ZIP despite validation errors.
    editorStore.setValidationDockOpen(false);
    const confirmPromise = exportValidatedCampaignZip();
    const confirmDialog = await new Promise<(typeof uiStore extends { getSnapshot(): { dialogs: ReadonlyArray<infer D> } } ? D : never) | undefined>((resolve) => {
      queueMicrotask(() => resolve(uiStore.getSnapshot().dialogs[0]));
    });
    expect(confirmDialog?.confirmLabel).toBe('Export WIP Anyway');
    dialogService.resolveConfirm(true);
    await confirmPromise;
    expect(exportedCount).toBe(2);

    // Mod patch WIP export honors skipValidation when baseCampaignId is set.
    editor.applyOperations([{ op: 'add', path: '/manifest/baseCampaignId', value: 'default' }]);
    await exportValidatedModPatchZip({ skipValidation: true });
    expect(modExportedCount).toBe(1);
  });

  it('validates colon-namespaced record IDs and rejects JSON Pointer delimiters and whitespace', () => {
    expect(validateEditorRecordId('role:guard')).toBeNull();
    expect(validateEditorRecordId('act:charity')).toBeNull();
    expect(validateEditorRecordId('tier:1')).toBeNull();
    expect(validateEditorRecordId('valid_id-9')).toBeNull();

    expect(validateEditorRecordId('')).not.toBeNull();
    expect(validateEditorRecordId('   ')).not.toBeNull();
    expect(validateEditorRecordId('bad/id')).not.toBeNull();
    expect(validateEditorRecordId('bad~id')).not.toBeNull();
    expect(validateEditorRecordId('bad id')).not.toBeNull();
    expect(validateEditorRecordId('role:guard', new Set(['role:guard']))).not.toBeNull();
  });

  it('indexes record-key foreign references via CampaignDataSchema AST keyMeta', () => {
    const doc = structuredClone(loadCampaignFromDisk('default'));
    const entityId = Object.keys(doc.entities)[0]!;
    const itemId = Object.keys(doc.items)[0]!;
    const occId = Object.keys(doc.occupationTemplates ?? {})[0] ?? 'baker';

    doc.rules.spawning.spawnWeights[entityId] = 5;
    doc.rules.spawning.lootTable[itemId] = 3;
    doc.demographicProfiles = {
      ...(doc.demographicProfiles ?? {}),
      m227_test_profile: {
        id: 'm227_test_profile',
        name: 'Test Profile',
        occupationWeights: { [occId]: 10 },
        cohortTemplateByOccupation: { [occId]: entityId }
      }
    };

    const refIndex = buildReferenceIndex(doc);
    const entityUsages = queryUsages(refIndex, 'entity', entityId);
    const itemUsages = queryUsages(refIndex, 'item', itemId);
    const occUsages = queryUsages(refIndex, 'occupation', occId);

    expect(entityUsages.some((u) => u.sourcePath === `/rules/spawning/spawnWeights/${entityId}`)).toBe(true);
    expect(itemUsages.some((u) => u.sourcePath === `/rules/spawning/lootTable/${itemId}`)).toBe(true);
    expect(
      occUsages.some((u) => u.sourcePath === `/demographicProfiles/m227_test_profile/occupationWeights/${occId}`)
    ).toBe(true);
    expect(
      occUsages.some(
        (u) => u.sourcePath === `/demographicProfiles/m227_test_profile/cohortTemplateByOccupation/${occId}`
      )
    ).toBe(true);
  });

  it('renders ZodTuple as positional inputs, auto-upgrades sprite and large reference fields to SearchableCombobox, and marks ZodRecord keyRefKind', () => {
    const editor = createTestEditor();
    const doc = editor.getDocument();

    const tupleSchema = z.tuple([z.number(), z.number()]);
    const tupleHtml = renderToString(
      h(ZodFormRenderer, {
        controller: editor,
        schema: tupleSchema,
        value: [2, 6],
        basePath: '/items/test/amountRange'
      })
    );
    expect(tupleHtml).toContain('ui-editor-tuple__cell');
    expect(tupleHtml).not.toContain('ui-editor-json-textarea');

    // Ensure >= COMBOBOX_AUTO_UPGRADE_THRESHOLD entities so entity reference upgrades to combobox.
    const sampleEntId = Object.keys(doc.entities)[0]!;
    const templateEnt = doc.entities[sampleEntId]!;
    const extraOps = [];
    for (let i = 0; i < COMBOBOX_AUTO_UPGRADE_THRESHOLD + 2; i++) {
      const id = `m227_bulk_ent_${i}`;
      if (!(id in doc.entities)) {
        extraOps.push({ op: 'add' as const, path: `/entities/${id}`, value: { ...templateEnt, id, name: `Bulk ${i}` } });
      }
    }
    if (extraOps.length > 0) editor.applyOperations(extraOps);

    const spriteFieldHtml = renderToString(
      h(ZodFormRenderer, {
        controller: editor,
        schema: z.string().optional(),
        value: '',
        basePath: `/entities/${sampleEntId}/spriteId`
      })
    );
    expect(spriteFieldHtml).toContain('data-combobox-field=');

    const spawnWeightsSchema = CampaignDataSchema.shape.rules.shape.spawning.shape.spawnWeights;
    const recordHtml = renderToString(
      h(ZodRecordEditor, {
        controller: editor,
        schema: spawnWeightsSchema,
        value: editor.getDocument().rules.spawning.spawnWeights,
        basePath: '/rules/spawning/spawnWeights',
        label: 'Spawn Weights',
        isOptional: false
      })
    );
    expect(recordHtml).toContain('data-key-ref-kind="entity"');
    expect(recordHtml).toContain('data-combobox-field=');
  });

  it('ranks exact and prefix matches above substring and subsequence matches in filterAndRankComboboxOptions', () => {
    const options = [
      { value: 'iron_sword_plus', label: 'A Great Long Iron Sword' },
      { value: 'sword_of_fire', label: 'Sword of Fire' },
      { value: 'sw_rd', label: 'Shrewd Ward' },
      { value: 'sword', label: 'Sword' }
    ];
    const ranked = filterAndRankComboboxOptions(options, 'sword');
    expect(ranked[0]?.value).toBe('sword');
    expect(ranked[1]?.value).toBe('sword_of_fire');
    expect(ranked.map((o) => o.value)).toContain('iron_sword_plus');
    expect(ranked.map((o) => o.value)).not.toContain('sw_rd');
  });

  it('executes dialogue_tree_ops CRUD, atomic node rename with Undo round-trip, and safe deletion', () => {
    const initialTree: DialogueTree = {
      id: 'm227_tree',
      startNodeId: 'greet',
      nodes: {
        greet: {
          id: 'greet',
          text: 'Hello',
          onKnownNodeId: 'secret',
          onUnknownNodeId: 'fallback',
          options: [
            { text: 'Ask secret', nextNodeId: 'secret' },
            { text: 'Leave' }
          ]
        },
        secret: {
          id: 'secret',
          text: 'Secret line',
          options: [{ text: 'Back', nextNodeId: 'greet' }]
        },
        fallback: {
          id: 'fallback',
          text: 'Fallback line',
          options: []
        }
      }
    };

    const addRes = buildAddDialogueNodeOps('/dialogues/m227_tree', initialTree, 'topic:rumor');
    expect(addRes.ok).toBe(true);
    const addedTree = applyPatch({ dialogues: { m227_tree: initialTree } }, addRes.ok ? addRes.ops : []).dialogues
      .m227_tree;
    expect(addedTree.nodes['topic:rumor']).toBeDefined();

    const renameRes = buildRenameDialogueNodeOps('/dialogues/m227_tree', addedTree, 'secret', 'secret_vault');
    expect(renameRes.ok).toBe(true);
    const renameOps = renameRes.ok ? renameRes.ops : [];
    const docAfterAdd = { dialogues: { m227_tree: addedTree } };
    const inverseRenameOps = generateInversePatch(docAfterAdd, renameOps);
    const renamedTree = applyPatch(docAfterAdd, renameOps).dialogues.m227_tree;

    expect(renamedTree.nodes.secret).toBeUndefined();
    expect(renamedTree.nodes.secret_vault?.id).toBe('secret_vault');
    expect(renamedTree.nodes.greet?.onKnownNodeId).toBe('secret_vault');
    expect(renamedTree.nodes.greet?.options[0]?.nextNodeId).toBe('secret_vault');

    // Undo restores exact prior pointers and keys.
    const undoneTree = applyPatch({ dialogues: { m227_tree: renamedTree } }, inverseRenameOps).dialogues.m227_tree;
    expect(undoneTree.nodes.secret?.id).toBe('secret');
    expect(undoneTree.nodes.greet?.onKnownNodeId).toBe('secret');
    expect(undoneTree.nodes.greet?.options[0]?.nextNodeId).toBe('secret');

    // Reorder & delete option.
    const reorderOps = buildReorderDialogueOptionOps(
      '/dialogues/m227_tree',
      'greet',
      renamedTree.nodes.greet!.options,
      0,
      1
    );
    const reorderedTree = applyPatch({ dialogues: { m227_tree: renamedTree } }, reorderOps).dialogues.m227_tree;
    expect(reorderedTree.nodes.greet!.options[0]?.text).toBe('Leave');

    const delOptOps = buildDeleteDialogueOptionOps('/dialogues/m227_tree', 'greet', 0);
    const afterOptDel = applyPatch({ dialogues: { m227_tree: reorderedTree } }, delOptOps).dialogues.m227_tree;
    expect(afterOptDel.nodes.greet!.options.length).toBe(1);

    // Deleting start node reassigns startNodeId and clears dangling pointers.
    const delStartRes = buildDeleteDialogueNodeOps('/dialogues/m227_tree', afterOptDel, 'greet');
    expect(delStartRes.ok).toBe(true);
    const afterStartDel = applyPatch({ dialogues: { m227_tree: afterOptDel } }, delStartRes.ok ? delStartRes.ops : [])
      .dialogues.m227_tree;
    expect(afterStartDel.startNodeId).not.toBe('greet');
    expect(afterStartDel.nodes.secret_vault?.options[0]?.nextNodeId).toBeUndefined();

    // Guard against deleting last remaining node.
    const singleTree: DialogueTree = {
      id: 'solo',
      startNodeId: 'only',
      nodes: { only: { id: 'only', text: 'Alone', options: [] } }
    };
    const lastNodeDel = buildDeleteDialogueNodeOps('/dialogues/solo', singleTree, 'only');
    expect(lastNodeDel.ok).toBe(false);
  });

  it('renders DialogueEditor tree/node controls including languageId, hub overrides, and schema-derived dynamicType', () => {
    const editor = createTestEditor();
    const treeId = Object.keys(editor.getDocument().dialogues)[0]!;
    const tree = editor.getDocument().dialogues[treeId]!;
    const html = renderToString(
      h(DialogueEditor, {
        controller: editor,
        tree,
        basePath: `/dialogues/${treeId}`
      })
    );
    expect(html).toContain('Start Node');
    expect(html).toContain('Node Language');
    expect(html).toContain('On Known Language → Node');
    expect(html).toContain('On Unknown Language → Node');
    expect(html).toContain('Suppress Procedural [Social &amp; Personal...] Hub');
    expect(html).toContain('Type: trade');
  });

  it('stages playtest startingAreaId override non-destructively and clears stale seed/spawn keys', async () => {
    const { storage } = createMemoryStorage();
    const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', { value: storage, configurable: true, writable: true });
    try {
      const editor = createTestEditor();
      const doc = editor.getDocument();
      const areaIds = Object.keys(doc.areas);
      const originalStart = doc.rules.map.startingAreaId;
      const altArea = areaIds.find((id) => id !== originalStart) ?? originalStart;

      storage.setItem(EDITOR_PLAYTEST_SEED_KEY, 'stale-seed');
      storage.setItem(EDITOR_PLAYTEST_SPAWN_KEY, JSON.stringify({ areaId: 'old', x: 1, y: 2, z: 0 }));

      await stageEditorPlaytestLaunch(doc, { startingAreaId: altArea });
      expect(doc.rules.map.startingAreaId).toBe(originalStart);
      expect(storage.getItem(EDITOR_PLAYTEST_SEED_KEY)).toBeNull();
      expect(storage.getItem(EDITOR_PLAYTEST_SPAWN_KEY)).toBeNull();
    } finally {
      if (prevSessionStorage) {
        Object.defineProperty(globalThis, 'sessionStorage', prevSessionStorage);
      } else {
        delete (globalThis as Record<string, unknown>)['sessionStorage'];
      }
    }
  });

  it('round-trips world_graph_canvas screen/world coordinates and fits 80+ nodes inside viewport', () => {
    const zooms = [WORLD_GRAPH_MIN_ZOOM, 1, WORLD_GRAPH_MAX_ZOOM];
    for (const zoom of zooms) {
      const cam = { panX: 120, panY: -85, zoom };
      const worldPt = { x: 342.5, y: -119.25 };
      const screenPt = worldToScreen(worldPt.x, worldPt.y, cam);
      const back = screenToWorld(screenPt.x, screenPt.y, cam);
      expect(Math.abs(back.x - worldPt.x)).toBeLessThan(1e-6);
      expect(Math.abs(back.y - worldPt.y)).toBeLessThan(1e-6);
    }

    const nodes = Array.from({ length: 85 }, (_, idx) => ({
      x: (idx % 10) * 180,
      y: Math.floor(idx / 10) * 160,
      radius: 20
    }));
    const viewportW = 1000;
    const viewportH = 700;
    const fitCam = computeFitCamera(nodes, viewportW, viewportH, 40);
    expect(fitCam.zoom).toBeGreaterThanOrEqual(WORLD_GRAPH_MIN_ZOOM);
    expect(fitCam.zoom).toBeLessThanOrEqual(WORLD_GRAPH_MAX_ZOOM);
    for (const n of nodes) {
      const sp = worldToScreen(n.x, n.y, fitCam);
      expect(sp.x).toBeGreaterThanOrEqual(0);
      expect(sp.x).toBeLessThanOrEqual(viewportW);
      expect(sp.y).toBeGreaterThanOrEqual(0);
      expect(sp.y).toBeLessThanOrEqual(viewportH);
    }
  });

  it('supports symmetric and asymmetric edits in buildSetFactionRelationOps', () => {
    const symOps = buildSetFactionRelationOps('/factions', 'guild', 'thieves', 'hostile', true);
    expect(symOps.some((op) => op.path === '/factions/guild/thieves' && op.value === 'hostile')).toBe(true);
    expect(symOps.some((op) => op.path === '/factions/thieves/guild' && op.value === 'hostile')).toBe(true);

    const asymOps = buildSetFactionRelationOps('/factions', 'guild', 'thieves', 'allied', false);
    expect(asymOps).toEqual([{ op: 'add', path: '/factions/guild/thieves', value: 'allied' }]);
  });

  it('provides deterministic baked IDs, explicit typed binding resolution, and variable refKind inference in TriggerComposer', () => {
    const id1 = buildNextBakedTriggerId({}, 'QuestHook');
    const id2 = buildNextBakedTriggerId({ [id1]: {} }, 'QuestHook');
    expect(id1).toBe('trigger_baked_questhook_1');
    expect(id2).toBe('trigger_baked_questhook_2');

    expect(resolveTypedTriggerBinding({ rawValue: '123', mode: 'string', refKind: 'entity' })).toBe('123');
    expect(resolveTypedTriggerBinding({ rawValue: '123', mode: 'number', refKind: 'entity' })).toBe(123);
    expect(resolveTypedTriggerBinding({ rawValue: 'true', mode: 'boolean', refKind: 'entity' })).toBe(true);
    expect(resolveTypedTriggerBinding({ rawValue: 'false', mode: 'auto', refKind: 'entity' })).toBe(false);
    expect(resolveTypedTriggerBinding({ rawValue: '42', mode: 'auto', refKind: 'entity' })).toBe(42);
    expect(resolveTypedTriggerBinding({ rawValue: '42', mode: 'ref', refKind: 'entity' })).toBe('42');

    expect(inferTriggerVariableRefKind('$ENTITY_ID')).toBe('entity');
    expect(inferTriggerVariableRefKind('$ITEM_ID')).toBe('item');
    expect(inferTriggerVariableRefKind('$AREA_ID')).toBe('area');
    expect(inferTriggerVariableRefKind('$STATUS_ID')).toBe('status');
    expect(inferTriggerVariableRefKind('$FACTION_ID')).toBe('faction');
    expect(inferTriggerVariableRefKind('$QUEST_ID')).toBe('quest');
    expect(inferTriggerVariableRefKind('$DIALOGUE_ID')).toBe('dialogue');
    expect(inferTriggerVariableRefKind('$TAG')).toBe('tag');
  });

  it('inverts RFC 6902 add operations overwriting existing object keys to replace for clean Undo', () => {
    const initial = { rules: { startingAreaId: 'town_square' }, extra: {} as Record<string, string> };
    const overwriteOps = [{ op: 'add' as const, path: '/rules/startingAreaId', value: 'dungeon_1' }];
    const invOverwrite = generateInversePatch(initial, overwriteOps);
    expect(invOverwrite).toEqual([{ op: 'replace', path: '/rules/startingAreaId', value: 'town_square' }]);
    const mutated = applyPatch(initial, overwriteOps);
    expect(mutated.rules.startingAreaId).toBe('dungeon_1');
    const restored = applyPatch(mutated, invOverwrite);
    expect(restored.rules.startingAreaId).toBe('town_square');

    const freshOps = [{ op: 'add' as const, path: '/extra/freshKey', value: 'abc' }];
    const invFresh = generateInversePatch(initial, freshOps);
    expect(invFresh).toEqual([{ op: 'remove', path: '/extra/freshKey' }]);
    const restoredFresh = applyPatch(applyPatch(initial, freshOps), invFresh);
    expect('freshKey' in restoredFresh.extra).toBe(false);
  });

  it('edits existing and unset ZodTuple fields without splicing tuple length and supports clean Undo', async () => {
    const { container, domWindow, cleanup } = setupHappyDom();
    try {
      const editor = createTestEditor();
      const tupleSchema = z.tuple([z.number(), z.number()]);

      // Case 1: Editing an existing tuple [2, 6] replaces element 0 without splicing length to 3.
      editor.applyOperations([{ op: 'add', path: '/manifest/testTuple', value: [2, 6] }]);
      render(
        h(ZodFormRenderer, {
          controller: editor,
          schema: tupleSchema,
          value: (editor.getDocument().manifest as unknown as Record<string, unknown>)['testTuple'],
          basePath: '/manifest/testTuple'
        }),
        container
      );
      await flushUi();

      const inputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
      expect(inputs.length).toBe(2);
      inputs[0]!.value = '9';
      inputs[0]!.dispatchEvent(new domWindow.Event('input', { bubbles: true }) as unknown as Event);
      await flushUi();

      const updatedTuple = (editor.getDocument().manifest as unknown as Record<string, unknown>)['testTuple'];
      expect(updatedTuple).toEqual([9, 6]);
      editor.undo();
      expect((editor.getDocument().manifest as unknown as Record<string, unknown>)['testTuple']).toEqual([2, 6]);

      // Case 2: Editing an unset tuple initializes full tuple atomically and undoes cleanly.
      render(
        h(ZodFormRenderer, {
          controller: editor,
          schema: tupleSchema,
          value: undefined,
          basePath: '/manifest/unsetTuple'
        }),
        container
      );
      await flushUi();

      const unsetInputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
      expect(unsetInputs.length).toBe(2);
      unsetInputs[1]!.value = '12';
      unsetInputs[1]!.dispatchEvent(new domWindow.Event('input', { bubbles: true }) as unknown as Event);
      await flushUi();

      expect((editor.getDocument().manifest as unknown as Record<string, unknown>)['unsetTuple']).toEqual([0, 12]);
      editor.undo();
      expect((editor.getDocument().manifest as unknown as Record<string, unknown>)['unsetTuple']).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it('guards unset optional clears and preserves Undo on startNodeId edits in DialogueEditor', async () => {
    const { container, domWindow, cleanup } = setupHappyDom();
    try {
      const editor = createTestEditor();
      const treeId = 'm227_dom_tree';
      const tree: DialogueTree = {
        id: treeId,
        startNodeId: 'greet',
        nodes: {
          greet: { id: 'greet', text: 'Hello', options: [] },
          farewell: { id: 'farewell', text: 'Bye', options: [] }
        }
      };
      editor.applyOperations([{ op: 'add', path: `/dialogues/${treeId}`, value: tree }]);

      render(
        h(DialogueEditor, {
          controller: editor,
          tree: editor.getDocument().dialogues[treeId]!,
          basePath: `/dialogues/${treeId}`
        }),
        container
      );
      await flushUi();

      // Re-selecting empty on an already-unset optional Select must not throw.
      const onKnownSelect = container.querySelector<HTMLSelectElement>('select[aria-label="On known node for greet"]');
      expect(onKnownSelect).not.toBeNull();
      onKnownSelect!.value = '';
      expect(() => {
        onKnownSelect!.dispatchEvent(new domWindow.Event('change', { bubbles: true }) as unknown as Event);
      }).not.toThrow();

      // Changing startNodeId and undoing restores 'greet' instead of removing startNodeId.
      const startSelect = container.querySelector<HTMLSelectElement>('select[aria-label="Dialogue startNodeId"]');
      expect(startSelect).not.toBeNull();
      startSelect!.value = 'farewell';
      startSelect!.dispatchEvent(new domWindow.Event('change', { bubbles: true }) as unknown as Event);
      await flushUi();
      expect(editor.getDocument().dialogues[treeId]?.startNodeId).toBe('farewell');

      editor.undo();
      expect(editor.getDocument().dialogues[treeId]?.startNodeId).toBe('greet');
    } finally {
      await cleanup();
    }
  });

  it('persists startingAreaId when opted-in inside PlaytestLaunchModal and undoes cleanly', async () => {
    const { container, cleanup } = setupHappyDom();
    try {
      const editor = createTestEditor();
      const doc = editor.getDocument();
      const originalStart = doc.rules.map.startingAreaId;
      const altArea = Object.keys(doc.areas).find((id) => id !== originalStart) ?? originalStart;
      expect(altArea).not.toBe(originalStart);

      editorStore.bindController(editor);
      let staged = false;
      let closed = false;

      render(
        h(PlaytestLaunchModal, {
          controller: editor,
          initialAreaId: altArea,
          onClose: () => {
            closed = true;
          },
          onAfterStage: () => {
            staged = true;
          }
        }),
        container
      );
      await flushUi();

      const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
      expect(checkbox).not.toBeNull();
      checkbox!.click();
      await flushUi();

      const launchBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Launch Playtest')
      );
      expect(launchBtn).toBeDefined();
      launchBtn!.click();
      await flushUi();

      expect(staged).toBe(true);
      expect(closed).toBe(true);
      expect(editor.getDocument().rules.map.startingAreaId).toBe(altArea);

      editor.undo();
      expect(editor.getDocument().rules.map.startingAreaId).toBe(originalStart);
    } finally {
      await cleanup();
    }
  });

  it('shows per-item validation badges and reference-checked delete warnings in EditorSidebar', async () => {
    const { container, cleanup } = setupHappyDom();
    try {
      const editor = createTestEditor();
      const doc = editor.getDocument();
      const targetAreaId = doc.rules.map.startingAreaId;

      editorStore.bindController(editor);
      editorStore.selectGroup('world');
      editorStore.selectTab('areas');
      // Introduce a genuine schema validation error on the starting area.
      editor.applyOperations([{ op: 'replace', path: `/areas/${targetAreaId}/generatorType`, value: 'invalid_gen_xyz' }]);

      render(h(EditorSidebar, {}), container);
      await flushUi();

      const errorBadge = container.querySelector('.ui-badge--danger');
      expect(errorBadge).not.toBeNull();
      expect(Number(errorBadge?.textContent?.trim())).toBeGreaterThanOrEqual(1);

      const deleteBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="Delete ${targetAreaId}"]`);
      expect(deleteBtn).not.toBeNull();
      deleteBtn!.click();
      await flushUi();

      const confirmDialog = uiStore.getSnapshot().dialogs[0];
      expect(confirmDialog?.kind).toBe('confirm');
      expect(confirmDialog?.message).toContain('/rules/map/startingAreaId');
      dialogService.resolveConfirm(false);
      await flushUi();
      expect(editor.getDocument().areas[targetAreaId]).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it('accepts colon-namespaced trigger IDs via validateEditorRecordId in TriggerComposer', async () => {
    const { container, domWindow, cleanup } = setupHappyDom();
    try {
      const editor = createTestEditor();
      const doc = editor.getDocument();
      const firstTplId = Object.keys(doc.triggerTemplates ?? {})[0];
      if (!firstTplId) {
        editor.applyOperations([
          {
            op: 'add',
            path: '/triggerTemplates/m227_tpl',
            value: {
              id: 'm227_tpl',
              name: 'M227 Test Template',
              event: 'onTurn',
              conditions: [],
              consequences: []
            }
          }
        ]);
      }

      render(h(TriggerComposer, { controller: editor }), container);
      await flushUi();

      const idInput = container.querySelector<HTMLInputElement>('input[aria-label="Target Trigger ID"]');
      expect(idInput).not.toBeNull();
      idInput!.value = 'quest:intro_1';
      idInput!.dispatchEvent(new domWindow.Event('input', { bubbles: true }) as unknown as Event);
      await flushUi();

      expect(container.textContent).not.toContain('Use only letters, numbers, underscores, hyphens, or colons');
      expect(container.textContent).not.toContain('lowercase alphanumeric');
    } finally {
      await cleanup();
    }
  });
});
