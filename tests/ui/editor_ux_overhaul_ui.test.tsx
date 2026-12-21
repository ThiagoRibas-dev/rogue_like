import { afterEach, describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { render } from 'preact';
import { inputScopeManager } from '../../src/core/input/input_scope_manager.ts';
import { getComponent } from '../../src/core/ecs/ecs_core.ts';
import { ComponentType } from '../../src/types/components.types.ts';
import { CampaignEditor } from '../../src/editor/campaign_editor.ts';
import { buildInspectTooltip } from '../../src/rendering/inspect_tooltip.ts';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { PresentationDomain } from '../../src/core/presentation_queue.ts';
import { CommandPaletteModal } from '../../src/rendering/ui/editor/CommandPaletteModal.tsx';
import { EditorToolbar } from '../../src/rendering/ui/editor/EditorToolbar.tsx';
import { InlineReferenceDrawer } from '../../src/rendering/ui/editor/InlineReferenceDrawer.tsx';
import { ValidationDock } from '../../src/rendering/ui/editor/ValidationDock.tsx';
import { editorStore } from '../../src/rendering/ui/editor/editor_store.ts';
import { ZodFormRenderer } from '../../src/rendering/ui/editor/forms/ZodFormRenderer.tsx';
import { z } from 'zod';
import {
  EDITOR_ACTIVE_DOCUMENT_KEY,
  EDITOR_PLAYTEST_LAUNCH_KEY,
  EDITOR_PLAYTEST_SEED_KEY,
  EDITOR_PLAYTEST_SPAWN_KEY,
  clearEditorPlaytestActive,
  isEditorPlaytestSession,
  markEditorPlaytestActive,
  stageEditorPlaytestLaunch
} from '../../src/rendering/ui/editor/playtest_bridge.ts';
import { DialogueEditor } from '../../src/rendering/ui/editor/views/DialogueEditor.tsx';
import { QuestTopologyView } from '../../src/rendering/ui/editor/widgets/QuestTopologyView.tsx';
import { Schedule24hStripWidget } from '../../src/rendering/ui/editor/widgets/Schedule24hStripWidget.tsx';
import { SchemeTopologyView } from '../../src/rendering/ui/editor/widgets/SchemeTopologyView.tsx';
import { TagChipsField } from '../../src/rendering/ui/editor/widgets/TagChipsField.tsx';
import { UtilityCurveSvgWidget } from '../../src/rendering/ui/editor/widgets/UtilityCurveSvgWidget.tsx';
import { DeityLawWorkbench } from '../../src/rendering/ui/editor/workbenches/DeityLawWorkbench.tsx';
import { NpcWorkbench } from '../../src/rendering/ui/editor/workbenches/NpcWorkbench.tsx';
import { SettlementWorkbench } from '../../src/rendering/ui/editor/workbenches/SettlementWorkbench.tsx';
import { TacticalScannerCard } from '../../src/rendering/ui/hud/TacticalScannerCard.tsx';
import { ResponseCurveKind } from '../../src/constants/schedule.constants.ts';
import { evaluateResponseCurve } from '../../src/systems/ai.system.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { EntityTemplateSchema } from '../../src/types/campaign/entity.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const DEFAULT_WAIT_TIMEOUT_MS = 1500;
const DEEP_VALIDATION_WAIT_TIMEOUT_MS = 4000;
const DEFAULT_WAIT_POLL_MS = 15;

async function flushPreact(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 110));
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs: number = DEFAULT_WAIT_TIMEOUT_MS,
  pollMs: number = DEFAULT_WAIT_POLL_MS
): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!predicate()) {
    if (performance.now() >= deadline) {
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, pollMs));
  }
}

interface DomGlobalsBackup {
  readonly window: unknown;
  readonly document: unknown;
  readonly navigator: unknown;
  readonly HTMLElement: unknown;
  readonly requestAnimationFrame: unknown;
  readonly sessionStorage: unknown;
}

function setupHappyDom(): {
  readonly domWindow: Window;
  readonly container: HTMLElement;
  readonly cleanup: () => Promise<void>;
} {
  const domWindow = new Window({ url: 'http://localhost:3000/' });
  const g = globalThis as Record<string, unknown>;
  const backup: DomGlobalsBackup = {
    window: g['window'],
    document: g['document'],
    navigator: g['navigator'],
    HTMLElement: g['HTMLElement'],
    requestAnimationFrame: g['requestAnimationFrame'],
    sessionStorage: g['sessionStorage']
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

  domWindow.document.body.innerHTML = '<div id="app"><div id="ui-root"></div></div>';
  const container = domWindow.document.getElementById('ui-root') as unknown as HTMLElement;

  const cleanup = async (): Promise<void> => {
    render(null, container);
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
    await domWindow.happyDOM.close();
    g['window'] = backup.window;
    g['document'] = backup.document;
    g['navigator'] = backup.navigator;
    g['HTMLElement'] = backup.HTMLElement;
    g['requestAnimationFrame'] = backup.requestAnimationFrame;
    g['sessionStorage'] = backup.sessionStorage;
  };

  return { domWindow, container, cleanup };
}

afterEach(() => {
  editorStore.reset();
  uiStore.reset();
  inputScopeManager.setEditorHook(null);
  inputScopeManager.setPlaytestReturnHook(null);
});

describe('Milestone 217 — Campaign Editor UX Overhaul UI Integration', () => {
  it('opens Ctrl+K Command Palette, filters workbenches/records, and jumps on click', async () => {
    const { domWindow, container, cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('shroudgarde');
      const editor = new CampaignEditor(structuredClone(doc));
      editorStore.bindController(editor);
      editorStore.setCommandPaletteOpen(true);

      render(<CommandPaletteModal />, container);
      await waitFor(() => container.querySelector<HTMLInputElement>('.ui-editor-palette__input') !== null);
      const input = container.querySelector<HTMLInputElement>('.ui-editor-palette__input');
      expect(input).not.toBeNull();

      input!.value = 'Deity & Law';
      input!.dispatchEvent(new domWindow.InputEvent('input', { bubbles: true, data: 'Deity & Law' }));
      await waitFor(() => {
        const candidate = container.querySelector<HTMLButtonElement>('.ui-editor-palette__item');
        return candidate?.textContent?.includes('Deity & Law Workbench') ?? false;
      });

      const firstItem = container.querySelector<HTMLButtonElement>('.ui-editor-palette__item');
      expect(firstItem?.textContent).toContain('Deity & Law Workbench');
      firstItem!.click();

      expect(editorStore.getSnapshot().commandPaletteOpen).toBe(false);
      expect(editorStore.getSnapshot().activeTabId).toBe('workbench_deity_law');
    } finally {
      await cleanup();
    }
  });

  it('filters ValidationDock issues and applies a 1-click undoable Quick Fix', async () => {
    const { container, cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('default');
      const editor = new CampaignEditor(structuredClone(doc));
      const firstEntityId = Object.keys(doc.entities)[0]!;
      editor.applyOperations([{ op: 'add', path: `/entities/${firstEntityId}/scheduleId`, value: 'missing_sched_ui' }]);
      editorStore.bindController(editor);
      await waitFor(() => editorStore.getSnapshot().deepReport !== null, DEEP_VALIDATION_WAIT_TIMEOUT_MS);
      editorStore.setValidationDockOpen(true);

      render(<ValidationDock />, container);
      await waitFor(() =>
        Array.from(container.querySelectorAll<HTMLButtonElement>('.ui-editor-validation-dock__quick-fixes button')).some(
          (b) => b.textContent?.includes('Create schedule')
        )
      );
      const fixButtons = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.ui-editor-validation-dock__quick-fixes button')
      );
      const createBtn = fixButtons.find((b) => b.textContent?.includes('Create schedule'));
      expect(createBtn).toBeDefined();

      createBtn!.click();
      expect(editor.getDocument().schedules['missing_sched_ui']).toBeDefined();

      editor.undo();
      expect(editor.getDocument().schedules['missing_sched_ui']).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it('creates and links a referenced schedule via InlineReferenceDrawer in one atomic undoable batch', async () => {
    const { domWindow, container, cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('default');
      const editor = new CampaignEditor(structuredClone(doc));
      const firstEntityId = Object.keys(doc.entities)[0]!;
      editorStore.bindController(editor);

      render(
        <div>
          <ZodFormRenderer
            controller={editor}
            schema={EntityTemplateSchema.shape.scheduleId}
            value={editor.getDocument().entities[firstEntityId]?.scheduleId ?? ''}
            basePath={`/entities/${firstEntityId}/scheduleId`}
          />
          <InlineReferenceDrawer />
        </div>,
        container
      );
      await waitFor(() =>
        Array.from(container.querySelectorAll<HTMLButtonElement>('button')).some((b) => b.textContent?.includes('+ New'))
      );

      const newBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('+ New')
      );
      expect(newBtn).toBeDefined();
      newBtn!.click();
      expect(editorStore.getSnapshot().inlineDrawer).not.toBeNull();
      await waitFor(
        () => container.querySelector<HTMLInputElement>('.ui-editor-inline-drawer input[aria-label="New Record ID"]') !== null
      );

      const drawer = container.querySelector('.ui-editor-inline-drawer');
      expect(drawer).not.toBeNull();
      const idInput = drawer!.querySelector<HTMLInputElement>('input[aria-label="New Record ID"]');
      expect(idInput).not.toBeNull();
      idInput!.value = 'inline_guard_shift';
      idInput!.dispatchEvent(new domWindow.InputEvent('input', { bubbles: true, data: 'inline_guard_shift' }));
      await flushPreact();

      const saveBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Create & Link')
      );
      expect(saveBtn).toBeDefined();
      saveBtn!.click();

      expect(editor.getDocument().schedules['inline_guard_shift']).toBeDefined();
      expect(editor.getDocument().schedules['inline_guard_shift']?.name).toBe('Inline Guard Shift');
      expect(editor.getDocument().entities[firstEntityId]?.scheduleId).toBe('inline_guard_shift');

      // Single undo reverts BOTH the new schedule and the entity reference link
      editor.undo();
      expect(editor.getDocument().schedules['inline_guard_shift']).toBeUndefined();
      expect(editor.getDocument().entities[firstEntityId]?.scheduleId).not.toBe('inline_guard_shift');
    } finally {
      await cleanup();
    }
  });

  it('renders Schedule24hStripWidget wrap-around, UtilityCurveSvgWidget math parity, TagChipsField, and TopologyGraphSvg', async () => {
    const { container, cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('shroudgarde');
      const editor = new CampaignEditor(structuredClone(doc));
      const addedTags: string[][] = [];

      render(
        <div>
          <Schedule24hStripWidget
            blocks={[
              { startHour: 22, endHour: 6, activityId: 'sleep', label: 'Night Rest' },
              { startHour: 8, endHour: 16, activityId: 'work', label: 'Forge Shift' }
            ]}
          />
          <UtilityCurveSvgWidget
            consideration={{
              curve: ResponseCurveKind.Logistic,
              slope: 6,
              midpoint: 0.5,
              weight: 1.5
            }}
          />
          <TagChipsField
            label="Test Tags"
            value={['humanoid']}
            doc={doc}
            onChange={(next) => addedTags.push(next)}
          />
        </div>,
        container
      );

      // Midnight wrap-around block (22..6) splits into 2 wrapped segments + 1 daytime segment = 3 segments
      const wrappedSegs = container.querySelectorAll('[data-schedule-wrapped="true"]');
      expect(wrappedSegs.length).toBe(2);
      expect(container.querySelector('.ui-editor-schedule-strip__meta')?.textContent).toContain('16/24h covered');

      // UtilityCurveSvgWidget matches evaluateResponseCurve(0.5)
      const expectedMid = evaluateResponseCurve(0.5, {
        curve: ResponseCurveKind.Logistic,
        slope: 6,
        midpoint: 0.5
      });
      expect(container.querySelector('.ui-editor-curve-widget__readout')?.textContent).toContain(
        `f(.5)=${expectedMid.toFixed(2)}`
      );

      // TagChipsField add via Enter
      const tagInput = container.querySelector<HTMLInputElement>('.ui-editor-tag-chips__input');
      tagInput!.value = 'custom_m217_tag';
      tagInput!.dispatchEvent(new window.Event('input', { bubbles: true }));
      tagInput!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(addedTags.some((arr) => arr.includes('custom_m217_tag'))).toBe(true);

      // Dialogue, Quest, and Scheme topology views render clickable SVG nodes
      const firstDialogueId = Object.keys(doc.dialogues)[0];
      const firstQuestId = Object.keys(doc.quests)[0];
      render(
        <div>
          {firstDialogueId ? (
            <DialogueEditor
              controller={editor}
              tree={doc.dialogues[firstDialogueId]!}
              basePath={`/dialogues/${firstDialogueId}`}
            />
          ) : null}
          {firstQuestId ? (
            <QuestTopologyView quest={doc.quests[firstQuestId]!} basePath={`/quests/${firstQuestId}`} doc={doc} />
          ) : null}
          <SchemeTopologyView
            scheme={{ id: 'test_scheme', villainArchetypeId: Object.keys(doc.villains)[0] ?? 'v1', phaseLength: 3 }}
            basePath="/schemeRecipes/test_scheme"
            doc={doc}
          />
        </div>,
        container
      );
      expect(container.querySelectorAll('[data-widget="topology-graph-svg"]').length).toBeGreaterThanOrEqual(2);
      expect(container.querySelectorAll('[data-topology-node-id]').length).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  });

  it('mounts NPC, Settlement, and Deity & Law Compound Workbenches on real shroudgarde data with raw tab jump links', async () => {
    const { container, cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('shroudgarde');
      const editor = new CampaignEditor(structuredClone(doc));
      editorStore.bindController(editor);

      render(<NpcWorkbench controller={editor} />, container);
      expect(container.querySelector('[data-workbench-category="entities"]')).not.toBeNull();
      expect(container.querySelector('[data-widget="schedule-24h-strip"]')).not.toBeNull();

      render(<SettlementWorkbench controller={editor} />, container);
      expect(container.querySelector('[data-workbench-category="demographicProfiles"]')).not.toBeNull();

      render(<DeityLawWorkbench controller={editor} />, container);
      expect(container.querySelector('[data-workbench-category="deities"]')).not.toBeNull();

      const openRawBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Open Raw Tab')
      );
      expect(openRawBtn).toBeDefined();
      openRawBtn!.click();
      expect(editorStore.getSnapshot().activeTabId).toBe('deities');
    } finally {
      await cleanup();
    }
  });

  it('gates TacticalScannerCard Edit in Editor button strictly to active playtest sessions and bridges back to NPC Workbench', async () => {
    const { container, cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('shroudgarde');
      const npcTemplateId = Object.keys(doc.entities).find((id) => id !== 'player')!;
      expect(npcTemplateId).toBeDefined();
      const arena = buildOpenArenaState(doc);
      const [withNpc, npcId] = spawnEntity(arena.state, npcTemplateId, 6, 5);
      const state = {
        ...withNpc,
        inspectMode: { active: true, x: 6, y: 5, z: 0 }
      };
      const tmpl = getComponent(state, npcId, ComponentType.Template);
      expect(tmpl).toBeDefined();
      const dto = buildInspectTooltip(state, 0, 0, 20, 20);
      expect(dto.active).toBe(true);
      expect(dto.entityTemplateId).toBe(tmpl!.templateId);

      uiStore.syncFromPresenter(state, false, new Set([PresentationDomain.HUD]));
      uiStore.setInspectTooltip(dto);

      // Normal gameplay: Edit in Editor button MUST NOT appear
      clearEditorPlaytestActive();
      render(<TacticalScannerCard isHudFocused={false} />, container);
      expect(container.querySelector('.ui-scanner-playtest-bridge')).toBeNull();

      // Active playtest session: Edit in Editor button appears and transitions to workbench_npc
      sessionStorage.setItem(EDITOR_ACTIVE_DOCUMENT_KEY, JSON.stringify(doc));
      markEditorPlaytestActive();
      expect(isEditorPlaytestSession()).toBe(true);

      render(<TacticalScannerCard isHudFocused={false} />, container);
      const editBtn = container.querySelector<HTMLButtonElement>('.ui-scanner-playtest-bridge button');
      expect(editBtn).not.toBeNull();
      editBtn!.click();

      expect(isEditorPlaytestSession()).toBe(false);
      expect(editorStore.getSnapshot().activeTabId).toBe('workbench_npc');
      expect(editorStore.getSnapshot().activeItemId).toBe(tmpl.templateId);
    } finally {
      await cleanup();
    }
  });

  it('updates manifest.baseCampaignId and enables Export Mod Patch button in EditorToolbar', async () => {
    const { container, cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('shroudgarde');
      const editor = new CampaignEditor(structuredClone(doc));
      editorStore.bindController(editor);

      render(<EditorToolbar />, container);
      const openModMenu = async (): Promise<void> => {
        const modTrigger = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
          (b) => b.getAttribute('aria-label') === 'Mod patch menu' || b.textContent?.trim().startsWith('Mod')
        );
        expect(modTrigger).toBeDefined();
        modTrigger!.click();
        await flushPreact();
      };
      const findExportModBtn = (): HTMLButtonElement | undefined =>
        Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"], button')).find((b) =>
          b.textContent?.includes('Export Mod Patch')
        );

      await openModMenu();
      const exportModBtn = findExportModBtn();
      expect(exportModBtn).toBeDefined();
      expect(exportModBtn!.disabled).toBe(true);

      editor.applyOperations([{ op: 'add', path: '/manifest/baseCampaignId', value: 'default' }]);
      render(<EditorToolbar />, container);
      await flushPreact();
      const enabledBtn = findExportModBtn();
      expect(enabledBtn).toBeDefined();
      expect(enabledBtn!.disabled).toBe(false);
      expect(editor.getDocument().manifest.baseCampaignId).toBe('default');
    } finally {
      await cleanup();
    }
  });

  it('does not route array-of-objects schemas with "tag" in their key to TagChipsField', async () => {
    const { container, cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('default');
      const editor = new CampaignEditor(structuredClone(doc));
      const objectTagSchema = z.array(z.object({ tag: z.string(), weight: z.number() }));

      render(
        <ZodFormRenderer
          controller={editor}
          schema={objectTagSchema}
          value={[{ tag: 'fire', weight: 2 }]}
          basePath="/deities/test_deity/tagAffinities"
        />,
        container
      );

      expect(container.querySelector('.ui-editor-tag-chips')).toBeNull();
      expect(container.querySelector('.ui-editor-array')).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('stageEditorPlaytestLaunch strips transient sprite-pack hydration and persists launch flags', async () => {
    const { cleanup } = setupHappyDom();
    try {
      const doc = loadCampaignFromDisk('default');
      const hydratedDoc = {
        ...doc,
        theme: {
          ...(doc.theme ?? {}),
          loadedSpritePacks: {
            test_pack: { manifest: { id: 'test_pack', name: 'Test', tileSize: 16, sheets: {} }, sheets: {} }
          }
        }
      } as unknown as typeof doc;

      await stageEditorPlaytestLaunch(hydratedDoc, {
        seed: '4242',
        spawnOverride: { areaId: 'town', x: 3, y: 4, z: 0 }
      });

      expect(sessionStorage.getItem(EDITOR_PLAYTEST_LAUNCH_KEY)).toBe('true');
      expect(sessionStorage.getItem(EDITOR_PLAYTEST_SEED_KEY)).toBe('4242');
      expect(sessionStorage.getItem(EDITOR_PLAYTEST_SPAWN_KEY)).toBe(
        JSON.stringify({ areaId: 'town', x: 3, y: 4, z: 0 })
      );

      const stored = JSON.parse(sessionStorage.getItem(EDITOR_ACTIVE_DOCUMENT_KEY) ?? '{}') as {
        theme?: Record<string, unknown>;
      };
      expect(stored.theme?.['loadedSpritePacks']).toBeUndefined();
    } finally {
      await cleanup();
    }
  });
});
