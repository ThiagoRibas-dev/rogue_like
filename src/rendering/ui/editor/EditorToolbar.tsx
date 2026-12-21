import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { setGameState } from '../../../core/game-loop.ts';
import { loadCampaignRegistry } from '../../../core/loader.ts';
import { getSettings, updateSettings } from '../../../core/settings.ts';
import { validateCampaign } from '../../../editor/campaign_validator.ts';
import { getRuleset } from '../../../rulesets/registry.ts';
import { UIMode } from '../../../types/game-state.types.ts';
import { applySettingsToDOM } from '../core/apply_settings.ts';
import { uiStore, useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { Badge } from '../primitives/DataDisplay.tsx';
import { Select, type SelectOption } from '../primitives/FormControls.tsx';
import { Keycap } from '../primitives/Keycap.tsx';
import { MenuDropdown, type MenuDropdownItem } from '../primitives/MenuDropdown.tsx';
import { dialogService, toastService } from '../primitives/dialog_service.ts';
import { dedupeValidationDiagnostics, editorStore, useEditorSelector } from './editor_store.ts';
import { stageEditorPlaytestLaunch } from './playtest_bridge.ts';

const EDITOR_THEME_OPTIONS: ReadonlyArray<SelectOption> = [
  { value: 'auto', label: 'Theme: Auto' },
  { value: 'obsidian-brass', label: 'Obsidian & Brass' },
  { value: 'parchment', label: 'Parchment' },
  { value: 'retro-crt', label: 'Retro CRT' }
];

/** Options controlling validation enforcement when exporting workspace archives. */
export interface ExportWorkspaceOptions {
  /** When `true`, skips shallow & deep validation gates to produce a work-in-progress backup. */
  readonly skipValidation?: boolean | undefined;
}

async function confirmWipExport(title: string, detailMessage: string): Promise<boolean> {
  const proceed = await dialogService.confirm({
    title,
    message: `${detailMessage}\n\nCancel to review and fix errors, or export a WIP backup anyway?`,
    confirmLabel: 'Export WIP Anyway',
    cancelLabel: 'Cancel',
    danger: true
  });
  if (!proceed) {
    editorStore.setValidationDockOpen(true);
  }
  return proceed;
}

/**
 * Triggers campaign validation and exports the workspace to a downloadable ZIP archive.
 * Offers an explicit `"Export WIP Anyway"` escape hatch when validation errors are present,
 * or bypasses validation directly when `options.skipValidation` is `true`.
 */
export async function exportValidatedCampaignZip(options?: ExportWorkspaceOptions): Promise<void> {
  const { controller } = editorStore.getSnapshot();
  if (!controller) return;

  if (options?.skipValidation) {
    await controller.exportZipWorkspace();
    toastService.push('Exported WIP campaign ZIP (validation skipped).', 'warning');
    return;
  }

  const doc = controller.getDocument();
  const shallowErrors = controller.validate();
  const blockingShallow = shallowErrors.filter((e) => e.severity === 'error');
  if (blockingShallow.length > 0) {
    const summary = `Found ${blockingShallow.length} validation error(s) before export.`;
    const exportAnyway = await confirmWipExport('Validation Errors Present', summary);
    if (!exportAnyway) return;
    await controller.exportZipWorkspace();
    toastService.push('Exported WIP campaign ZIP with validation errors.', 'warning');
    return;
  }

  const deepReport = await validateCampaign(doc, { includeFuzzer: false });
  if (deepReport.errors.length > 0) {
    const summary = deepReport.errors
      .slice(0, 12)
      .map((e) => `- [${e.path}] ${e.message}`)
      .join('\n');
    const extra = deepReport.errors.length > 12 ? `\n...and ${deepReport.errors.length - 12} more.` : '';
    const exportAnyway = await confirmWipExport('Deep Validation Failed', `${summary}${extra}`);
    if (!exportAnyway) return;
    await controller.exportZipWorkspace();
    toastService.push('Exported WIP campaign ZIP with deep validation errors.', 'warning');
    return;
  }

  await controller.exportZipWorkspace();
}

/**
 * Triggers campaign validation and exports a sparse layered Mod Patch ZIP diffed against `manifest.baseCampaignId`.
 * Offers an explicit `"Export WIP Anyway"` escape hatch when validation errors are present,
 * or bypasses validation directly when `options.skipValidation` is `true`.
 */
export async function exportValidatedModPatchZip(options?: ExportWorkspaceOptions): Promise<void> {
  const { controller } = editorStore.getSnapshot();
  if (!controller || !controller.exportModPatchZipWorkspace) return;
  const doc = controller.getDocument();
  if (!doc.manifest.baseCampaignId) {
    await dialogService.alert({
      title: 'Base Campaign Required',
      message: 'Select a Base Campaign before exporting a layered Mod Patch ZIP.'
    });
    return;
  }

  if (options?.skipValidation) {
    await controller.exportModPatchZipWorkspace();
    toastService.push('Exported WIP Mod Patch ZIP (validation skipped).', 'warning');
    return;
  }

  const shallowErrors = controller.validate();
  const blockingShallow = shallowErrors.filter((e) => e.severity === 'error');
  if (blockingShallow.length > 0) {
    const summary = `Found ${blockingShallow.length} validation error(s) before Mod Patch export.`;
    const exportAnyway = await confirmWipExport('Validation Errors Present', summary);
    if (!exportAnyway) return;
    await controller.exportModPatchZipWorkspace();
    toastService.push('Exported WIP Mod Patch ZIP with validation errors.', 'warning');
    return;
  }

  const deepReport = await validateCampaign(doc, { includeFuzzer: false });
  if (deepReport.errors.length > 0) {
    const summary = deepReport.errors
      .slice(0, 12)
      .map((e) => `- [${e.path}] ${e.message}`)
      .join('\n');
    const extra = deepReport.errors.length > 12 ? `\n...and ${deepReport.errors.length - 12} more.` : '';
    const exportAnyway = await confirmWipExport('Deep Validation Failed', `${summary}${extra}`);
    if (!exportAnyway) return;
    await controller.exportModPatchZipWorkspace();
    toastService.push('Exported WIP Mod Patch ZIP with deep validation errors.', 'warning');
    return;
  }

  await controller.exportModPatchZipWorkspace();
}

/**
 * Validates the workspace and launches Playtest mode into `sessionStorage`.
 */
export async function launchEditorPlaytest(): Promise<void> {
  const { controller, activeTabId, activeItemId } = editorStore.getSnapshot();
  if (!controller) return;
  const doc = controller.getDocument();

  const shallowErrors = controller.validate();
  if (shallowErrors.some((e) => e.severity === 'error')) {
    await dialogService.alert({
      title: 'Validation Errors Present',
      message: 'Cannot playtest with validation errors. Please fix them first.'
    });
    return;
  }

  const deepReport = await validateCampaign(doc, { includeFuzzer: false });
  if (deepReport.errors.length > 0) {
    await dialogService.alert({
      title: 'Deep Validation Failed',
      message: deepReport.errors.map((e) => `- [${e.path}] ${e.message}`).join('\n')
    });
    return;
  }

  await stageEditorPlaytestLaunch(doc, { activeTabId, activeItemId });
  window.location.reload();
}

/**
 * Prompts for exit if unsaved changes exist, otherwise returns cleanly to MainMenu.
 */
export async function requestExitEditor(): Promise<void> {
  const { controller } = editorStore.getSnapshot();
  const currentGameState = uiStore.getSnapshot().gameState;
  if (!currentGameState) return;

  if (controller?.hasUnsavedChanges()) {
    const confirmed = await dialogService.confirm({
      title: 'Unsaved Changes',
      message: 'You have unsaved changes. Are you sure you want to exit the Campaign Editor?',
      confirmLabel: 'Exit Editor',
      danger: true
    });
    if (!confirmed) return;
  }

  setGameState({ ...currentGameState, uiMode: UIMode.MainMenu });
}

/**
 * Top Campaign Editor toolbar built from Preact primitives, live theme switcher, and `<Keycap>` badges.
 */
export function EditorToolbar(): JSX.Element | null {
  const controller = useEditorSelector((s) => s.controller);
  const errors = useEditorSelector((s) => s.errors);
  const deepReport = useEditorSelector((s) => s.deepReport);
  const dockOpen = useEditorSelector((s) => s.validationDockOpen);
  const docVersion = useEditorSelector((s) => s.documentVersion);
  const settingsVersion = useUiSelector((s) => s.settingsVersion);
  void docVersion;
  void settingsVersion;

  const [busyAction, setBusyAction] = useState<'export' | 'exportMod' | 'playtest' | null>(null);
  const [registryCampaigns, setRegistryCampaigns] = useState<
    ReadonlyArray<{ readonly id: string; readonly name: string }>
  >([]);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Skip relative-URL fetch when running inside Bun/Happy-DOM unit tests where `fetch('/...')` lacks a server origin.
    if (typeof window === 'undefined' || !window.location?.origin || typeof navigator === 'undefined') return;
    if (navigator.userAgent?.includes('HappyDOM')) return;
    let cancelled = false;
    loadCampaignRegistry()
      .then((reg) => {
        if (!cancelled) {
          setRegistryCampaigns(reg.campaigns.map((c) => ({ id: c.id, name: c.name })));
        }
      })
      .catch(() => {
        // Ignore registry fetch failures in offline harnesses
      });
    return (): void => {
      cancelled = true;
    };
  }, []);

  if (!controller) return null;

  const doc = controller.getDocument();
  const activeRuleset = getRuleset(doc.manifest.rulesetId);
  const currentSettings = getSettings();
  const currentThemePref = currentSettings.accessibility.consoleThemePreference ?? 'auto';
  const currentBaseId = doc.manifest.baseCampaignId ?? '';

  const baseCampaignOptions: SelectOption[] = [
    { value: '', label: 'Base: Standalone' },
    ...registryCampaigns
      .filter((c) => c.id !== doc.manifest.id)
      .map((c) => ({ value: c.id, label: `Base: ${c.name} (${c.id})` }))
  ];
  if (currentBaseId && !baseCampaignOptions.some((o) => o.value === currentBaseId)) {
    baseCampaignOptions.push({ value: currentBaseId, label: `Base: ${currentBaseId}` });
  }

  const uniqueIssues = dedupeValidationDiagnostics(errors, deepReport);
  const errorCount = uniqueIssues.filter((e) => e.severity === 'error').length;
  const warnCount = uniqueIssues.filter((e) => e.severity === 'warning').length;

  const handleNewCampaign = async (): Promise<void> => {
    if (controller.hasUnsavedChanges()) {
      const ok = await dialogService.confirm({
        title: 'Discard Unsaved Changes?',
        message: 'You have unsaved changes that will be lost if you start a new workspace.',
        confirmLabel: 'Continue',
        danger: true
      });
      if (!ok) return;
    }
    editorStore.setNewCampaignModalOpen(true);
  };

  const handleImportFile = (file: File | undefined): void => {
    if (!file) return;
    void controller.importZipWorkspace(file);
  };

  const handleExport = async (skipValidation = false): Promise<void> => {
    setBusyAction('export');
    try {
      await exportValidatedCampaignZip({ skipValidation });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportModPatch = async (skipValidation = false): Promise<void> => {
    setBusyAction('exportMod');
    try {
      await exportValidatedModPatchZip({ skipValidation });
    } finally {
      setBusyAction(null);
    }
  };

  const handleBaseCampaignChange = (nextBaseId: string): void => {
    const clean = nextBaseId.trim();
    if (!clean) {
      if (doc.manifest.baseCampaignId !== undefined) {
        controller.applyOperations([{ op: 'remove', path: '/manifest/baseCampaignId' }], false);
      }
      return;
    }
    controller.applyOperations([{ op: 'add', path: '/manifest/baseCampaignId', value: clean }], false);
  };

  const handlePlaytest = async (): Promise<void> => {
    setBusyAction('playtest');
    try {
      await launchEditorPlaytest();
    } finally {
      setBusyAction(null);
    }
  };

  const handleThemeChange = (val: string): void => {
    const settings = getSettings();
    updateSettings({
      accessibility: {
        ...settings.accessibility,
        consoleThemePreference: val as 'auto' | 'parchment' | 'retro-crt' | 'obsidian-brass'
      }
    });
    applySettingsToDOM();
    uiStore.bumpSettingsVersion();
  };

  const fileMenuItems: ReadonlyArray<MenuDropdownItem> = [
    { kind: 'action', id: 'new', label: 'New Campaign', icon: '✨', onSelect: () => void handleNewCampaign() },
    {
      kind: 'action',
      id: 'workspaces',
      label: 'Workspaces',
      icon: '🗂️',
      onSelect: () => editorStore.selectGroup(null)
    },
    {
      kind: 'action',
      id: 'save',
      label: 'Save Now',
      icon: '💾',
      shortcut: <Keycap commandId="editor.save" fallbackLabel="Ctrl+S" />,
      onSelect: () => void controller.saveWorkspace()
    },
    { kind: 'divider', id: 'div_io' },
    {
      kind: 'action',
      id: 'import_zip',
      label: 'Import ZIP...',
      icon: '📂',
      onSelect: () => importInputRef.current?.click()
    },
    {
      kind: 'action',
      id: 'export_zip',
      label: busyAction === 'export' ? 'Validating...' : 'Export ZIP',
      icon: '📦',
      disabled: busyAction !== null,
      onSelect: () => void handleExport(false)
    },
    {
      kind: 'action',
      id: 'export_wip_zip',
      label: 'Export WIP ZIP (Skip Validation)',
      icon: '⚠️',
      danger: true,
      disabled: busyAction !== null,
      onSelect: () => void handleExport(true)
    }
  ];

  const modMenuItems: ReadonlyArray<MenuDropdownItem> = [
    {
      kind: 'action',
      id: 'export_mod',
      label: busyAction === 'exportMod' ? 'Diffing...' : 'Export Mod Patch',
      icon: '🧩',
      disabled: busyAction !== null || !currentBaseId,
      onSelect: () => void handleExportModPatch(false)
    },
    {
      kind: 'action',
      id: 'export_wip_mod',
      label: 'Export WIP Mod Patch',
      icon: '⚠️',
      danger: true,
      disabled: busyAction !== null || !currentBaseId,
      onSelect: () => void handleExportModPatch(true)
    }
  ];

  return (
    <div className="ui-editor-toolbar" role="toolbar" aria-label="Campaign Editor Actions">
      <div className="ui-editor-toolbar__group">
        <span className="ui-editor-toolbar__title">Campaign Editor</span>
        <Badge tone="accent" title={activeRuleset.metadata.name}>
          {activeRuleset.metadata.badgeIcon} {activeRuleset.metadata.shortLabel}
        </Badge>
        <input
          ref={importInputRef}
          type="file"
          accept=".zip"
          className="ui-editor-sr-file"
          onChange={(e) => {
            const input = e.target as HTMLInputElement;
            handleImportFile(input.files?.[0]);
            input.value = '';
          }}
        />
        <MenuDropdown label="File" ariaLabel="File menu" items={fileMenuItems} />
        <MenuDropdown
          label="Mod"
          ariaLabel="Mod patch menu"
          items={modMenuItems}
          headerContent={
            <Select
              value={currentBaseId}
              options={baseCampaignOptions}
              ariaLabel="Base Campaign for Mod Patch"
              className="ui-editor-toolbar__base-select"
              onChange={handleBaseCampaignChange}
            />
          }
        />
      </div>

      <div className="ui-editor-toolbar__group">
        <Button
          size="sm"
          variant="ghost"
          title="Jump to any campaign record, tab, or workbench"
          onClick={() => editorStore.setCommandPaletteOpen(true)}
        >
          Jump <Keycap commandId="editor.command_palette" fallbackLabel="Ctrl+K" />
        </Button>
        <Button size="sm" disabled={!controller.canUndo()} onClick={() => controller.undo()}>
          Undo <Keycap commandId="editor.undo" fallbackLabel="Ctrl+Z" />
        </Button>
        <Button size="sm" disabled={!controller.canRedo()} onClick={() => controller.redo()}>
          Redo <Keycap commandId="editor.redo" fallbackLabel="Ctrl+Y" />
        </Button>
      </div>

      <div className="ui-editor-toolbar__group">
        <Select
          value={currentThemePref}
          options={EDITOR_THEME_OPTIONS}
          ariaLabel="Editor UI Theme"
          className="ui-editor-toolbar__theme"
          onChange={handleThemeChange}
        />
        <Button
          size="sm"
          variant={dockOpen ? 'primary' : 'ghost'}
          ariaPressed={dockOpen}
          onClick={() => editorStore.setValidationDockOpen(!dockOpen)}
          title="Toggle validation diagnostics dock"
        >
          {errorCount === 0 && warnCount === 0 ? (
            <Badge tone="success">OK</Badge>
          ) : (
            <Badge tone={errorCount > 0 ? 'danger' : 'warning'}>
              {errorCount} Err / {warnCount} Warn
            </Badge>
          )}
        </Button>
        <Button size="sm" variant="primary" disabled={busyAction !== null} onClick={() => void handlePlaytest()}>
          {busyAction === 'playtest' ? 'Validating...' : 'Play Test'}{' '}
          <Keycap commandId="editor.playtest" fallbackLabel="F2" />
        </Button>
        <Button size="sm" variant="danger" onClick={() => void requestExitEditor()}>
          Exit
        </Button>
      </div>
    </div>
  );
}
