import type { JSX } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { z } from 'zod';
import { ALL_COMPOSER_PLACEHOLDERS } from '../../../../constants/trigger.constants.ts';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { validateEditorRecordId } from '../../../../editor/editor_id_validation.ts';
import { resolveFieldReferenceKind } from '../../../../editor/reference_index.ts';
import { compileTrigger } from '../../../../systems/trigger-composer.system.ts';
import type { EditorReferenceKind } from '../../../../types/editor_metadata.types.ts';
import type { GameState } from '../../../../types/game-state.types.ts';
import type { TriggerDefinition } from '../../../../types/trigger.types.ts';
import { Accordion } from '../../primitives/Accordion.tsx';
import { Button } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { Checkbox, FormField, Select, type SelectOption, TextInput } from '../../primitives/FormControls.tsx';
import { SearchableCombobox } from '../../primitives/SearchableCombobox.tsx';
import { dialogService, toastService } from '../../primitives/dialog_service.ts';
import { getReferenceOptions } from '../../ui_utils.ts';
import { editorStore, escapeJsonPointerSegment } from '../editor_store.ts';

/** Explicit value interpretation mode for Trigger Composer variable bindings. */
export type TriggerBindingMode = 'auto' | 'ref' | 'string' | 'number' | 'boolean';

/** Single variable binding entry tracking raw value, explicit type mode, and reference kind. */
export interface TriggerVariableBinding {
  readonly rawValue: string;
  readonly mode: TriggerBindingMode;
  readonly refKind: EditorReferenceKind;
}

const BINDING_MODE_OPTIONS: ReadonlyArray<SelectOption> = [
  { value: 'auto', label: 'Auto' },
  { value: 'ref', label: 'Reference' },
  { value: 'string', label: 'String' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Boolean' }
];

const COMPOSER_REF_KIND_OPTIONS: ReadonlyArray<SelectOption> = [
  { value: 'entity', label: 'Entity' },
  { value: 'item', label: 'Item' },
  { value: 'area', label: 'Area' },
  { value: 'status', label: 'Status' },
  { value: 'faction', label: 'Faction' },
  { value: 'quest', label: 'Quest' },
  { value: 'dialogue', label: 'Dialogue' },
  { value: 'tag', label: 'Tag' }
];

const KNOWN_COMPOSER_REF_KINDS = new Set<string>(COMPOSER_REF_KIND_OPTIONS.map((o) => o.value));

function getTemplateVariables(template: unknown): string[] {
  const vars = new Set<string>();
  if (template && typeof template === 'object' && 'expectedVariables' in template) {
    const expected = (template as Record<string, unknown>).expectedVariables;
    if (Array.isArray(expected)) {
      for (const v of expected) {
        if (typeof v === 'string' && v) vars.add(v);
      }
    }
  }
  if (template) {
    const serialized = JSON.stringify(template);
    const regex = /\$[A-Z0-9_]+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(serialized)) !== null) {
      vars.add(match[0]);
    }
  }
  return Array.from(vars);
}

/**
 * Generates a deterministic unused baked trigger ID (zero `Date.now()`).
 *
 * @param existingTriggers Current campaign `triggers` dictionary.
 * @param templateId Selected trigger template ID.
 * @returns Unique deterministic trigger ID (`trigger_baked_<templateId>_<n>`).
 */
export function buildNextBakedTriggerId(
  existingTriggers: Readonly<Record<string, unknown>> | undefined,
  templateId: string
): string {
  const cleanTemplate = (templateId || 'custom').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const dict = existingTriggers ?? {};
  let index = 1;
  while (Object.prototype.hasOwnProperty.call(dict, `trigger_baked_${cleanTemplate}_${index}`)) {
    index += 1;
  }
  return `trigger_baked_${cleanTemplate}_${index}`;
}

/**
 * Infers the most likely reference kind for a template placeholder name (e.g. `$ENTITY_ID` -> `'entity'`).
 */
export function inferTriggerVariableRefKind(varName: string): EditorReferenceKind | null {
  const cleaned = varName.replace(/^\$/, '').toLowerCase();
  const camel = cleaned.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
  const resolved = resolveFieldReferenceKind(camel, '');
  if (resolved && KNOWN_COMPOSER_REF_KINDS.has(resolved)) return resolved;
  if (
    cleaned.includes('entity') ||
    cleaned.includes('npc') ||
    cleaned.includes('actor') ||
    cleaned.includes('monster')
  ) {
    return 'entity';
  }
  if (cleaned.includes('item') || cleaned.includes('weapon') || cleaned.includes('loot')) return 'item';
  if (cleaned.includes('area') || cleaned.includes('room') || cleaned.includes('zone')) return 'area';
  if (cleaned.includes('status') || cleaned.includes('buff') || cleaned.includes('debuff')) return 'status';
  if (cleaned.includes('faction')) return 'faction';
  if (cleaned.includes('quest')) return 'quest';
  if (cleaned.includes('dialogue') || cleaned.includes('dialog')) return 'dialogue';
  if (cleaned.includes('tag')) return 'tag';
  return null;
}

/**
 * Converts a typed `TriggerVariableBinding` into its concrete compiled JSON literal.
 */
export function resolveTypedTriggerBinding(binding: TriggerVariableBinding): string | number | boolean {
  const raw = binding.rawValue;
  switch (binding.mode) {
    case 'string':
    case 'ref':
      return raw;
    case 'boolean':
      return raw === 'true';
    case 'number': {
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    case 'auto':
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      if (raw.trim() !== '' && !Number.isNaN(Number(raw))) return Number(raw);
      return raw;
  }
}

function buildDefaultBindingForVar(varName: string): TriggerVariableBinding {
  const inferred = inferTriggerVariableRefKind(varName);
  if (inferred) {
    return { rawValue: '', mode: 'ref', refKind: inferred };
  }
  return { rawValue: '', mode: 'auto', refKind: 'entity' };
}

/** Props for `<TriggerComposer />`. */
export interface TriggerComposerProps {
  readonly controller: EditorController;
}

/**
 * Interactive Trigger Composer compiling reusable `triggerTemplates` into validated triggers
 * with deterministic baked IDs, explicit value-type modes, and searchable reference pickers.
 */
export function TriggerComposer({ controller }: TriggerComposerProps): JSX.Element {
  const doc = controller.getDocument();
  const templates = doc.triggerTemplates ?? {};
  const templateIds = Object.keys(templates);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(() => templateIds[0] ?? '');
  const [bindingsState, setBindingsState] = useState<Record<string, TriggerVariableBinding>>({});
  const [targetId, setTargetId] = useState<string>(() =>
    buildNextBakedTriggerId(doc.triggers, templateIds[0] ?? 'custom')
  );

  useEffect(() => {
    if (templateIds.length > 0 && !templates[selectedTemplateId]) {
      setSelectedTemplateId(templateIds[0]!);
    }
  }, [templateIds, selectedTemplateId, templates]);

  const templateVars = useMemo(() => {
    return getTemplateVariables(templates[selectedTemplateId]);
  }, [templates, selectedTemplateId]);

  const getBinding = (varName: string): TriggerVariableBinding => {
    return bindingsState[varName] ?? buildDefaultBindingForVar(varName);
  };

  const updateBinding = (varName: string, patch: Partial<TriggerVariableBinding>): void => {
    setBindingsState((prev) => {
      const current = prev[varName] ?? buildDefaultBindingForVar(varName);
      return { ...prev, [varName]: { ...current, ...patch } };
    });
  };

  const compilation = useMemo(():
    { readonly ok: true; readonly compiled: TriggerDefinition } | { readonly ok: false; readonly error: string } => {
    const cleanId = targetId.trim();
    const idError = validateEditorRecordId(cleanId);
    if (idError) return { ok: false, error: idError };
    if (!templates[selectedTemplateId]) {
      return { ok: false, error: 'No trigger template selected.' };
    }
    try {
      const typedBindings: Record<string, string | number | boolean> = {};
      for (const v of templateVars) {
        typedBindings[v] = resolveTypedTriggerBinding(bindingsState[v] ?? buildDefaultBindingForVar(v));
      }
      const dummyState = { campaign: { triggerTemplates: templates } } as unknown as GameState;
      const compiled = compileTrigger(selectedTemplateId, typedBindings, dummyState, cleanId);
      return { ok: true, compiled };
    } catch (err: unknown) {
      if (err instanceof z.ZodError) {
        return {
          ok: false,
          error: err.issues.map((i) => `• [${i.path.join('.')}] ${i.message}`).join('\n')
        };
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }, [selectedTemplateId, targetId, templateVars, bindingsState, templates]);

  if (templateIds.length === 0) {
    return (
      <div className="ui-editor-placeholder">
        <h3>No Trigger Templates Found</h3>
        <p className="ui-editor-muted">Add templates in triggerTemplates to enable the Trigger Composer.</p>
      </div>
    );
  }

  const handleBake = async (): Promise<void> => {
    if (!compilation.ok) return;
    const cleanId = targetId.trim();
    if (doc.triggers?.[cleanId]) {
      const ok = await dialogService.confirm({
        title: 'Overwrite Existing Trigger?',
        message: `A trigger with ID "${cleanId}" already exists. Overwrite it?`,
        confirmLabel: 'Overwrite',
        danger: true
      });
      if (!ok) return;
    }

    const op = doc.triggers && Object.prototype.hasOwnProperty.call(doc.triggers, cleanId) ? 'replace' : 'add';
    controller.applyOperations([
      { op, path: `/triggers/${escapeJsonPointerSegment(cleanId)}`, value: compilation.compiled }
    ]);
    toastService.push(`Trigger "${cleanId}" baked to campaign.`, 'success');
    editorStore.selectTab('triggers');
    editorStore.selectItem(cleanId);
  };

  return (
    <div className="ui-editor-split">
      <div className="ui-editor-split__left">
        <FormField label="1. Choose a Trigger Template">
          <Select
            value={selectedTemplateId}
            ariaLabel="Trigger template"
            options={templateIds.map((id) => ({ value: id, label: id }))}
            onChange={(next) => {
              setSelectedTemplateId(next);
              setTargetId(buildNextBakedTriggerId(doc.triggers, next));
            }}
          />
        </FormField>

        <Accordion title="Standard System Placeholders" defaultExpanded={false}>
          <ul className="ui-editor-placeholder-list">
            {ALL_COMPOSER_PLACEHOLDERS.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Accordion>

        <div className="ui-editor-section-box">
          <h4>2. Variables & Bindings</h4>
          {templateVars.length === 0 ? (
            <p className="ui-editor-muted">No placeholders found in this template.</p>
          ) : (
            templateVars.map((v) => {
              const binding = getBinding(v);
              const refOptions =
                binding.mode === 'ref' ? (getReferenceOptions('', doc, '', binding.refKind) ?? []) : [];
              return (
                <div key={v} className="ui-editor-trigger-var-row">
                  <div className="ui-editor-trigger-var-row__head">
                    <strong>{v}</strong>
                    <div className="ui-editor-row--tight">
                      <Select
                        value={binding.mode}
                        ariaLabel={`Type mode for ${v}`}
                        options={BINDING_MODE_OPTIONS}
                        onChange={(next) => {
                          const nextMode = next as TriggerBindingMode;
                          if (nextMode === 'boolean' && binding.rawValue !== 'true' && binding.rawValue !== 'false') {
                            updateBinding(v, { mode: nextMode, rawValue: 'false' });
                          } else {
                            updateBinding(v, { mode: nextMode });
                          }
                        }}
                      />
                      {binding.mode === 'ref' ? (
                        <Select
                          value={binding.refKind}
                          ariaLabel={`Reference kind for ${v}`}
                          options={COMPOSER_REF_KIND_OPTIONS}
                          onChange={(next) => updateBinding(v, { refKind: next as EditorReferenceKind, rawValue: '' })}
                        />
                      ) : null}
                    </div>
                  </div>
                  {binding.mode === 'ref' ? (
                    <SearchableCombobox
                      value={binding.rawValue}
                      options={refOptions}
                      ariaLabel={`Binding ${v}`}
                      placeholder={`Search ${binding.refKind}...`}
                      allowCustomValue
                      onChange={(next) => updateBinding(v, { rawValue: next })}
                    />
                  ) : binding.mode === 'boolean' ? (
                    <Checkbox
                      label={binding.rawValue === 'true' ? 'true' : 'false'}
                      checked={binding.rawValue === 'true'}
                      onChange={(checked) => updateBinding(v, { rawValue: checked ? 'true' : 'false' })}
                    />
                  ) : (
                    <TextInput
                      value={binding.rawValue}
                      ariaLabel={`Binding ${v}`}
                      placeholder={binding.mode === 'number' ? 'e.g. 42' : 'Value...'}
                      onInput={(next) => updateBinding(v, { rawValue: next })}
                    />
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="ui-editor-section-box">
          <h4>3. Output Configuration</h4>
          <FormField
            label="Target Trigger ID"
            hint="Use letters, numbers, underscores, hyphens, or colons (e.g. quest:intro_1)."
          >
            <TextInput value={targetId} ariaLabel="Target Trigger ID" onInput={setTargetId} />
          </FormField>
          <Button variant="primary" disabled={!compilation.ok} onClick={() => void handleBake()}>
            Bake Trigger to Campaign
          </Button>
        </div>
      </div>

      <div className="ui-editor-split__right">
        <div className={`ui-editor-status-banner ${compilation.ok ? 'is-valid' : 'is-invalid'}`}>
          {compilation.ok ? (
            <>
              <Badge tone="success">VALID TRIGGER</Badge>
              <span>Adheres to TriggerDefinitionSchema</span>
            </>
          ) : (
            <div>
              <Badge tone="danger">INVALID TRIGGER</Badge>
              <pre className="ui-editor-pre">{compilation.error}</pre>
            </div>
          )}
        </div>

        <pre className="ui-editor-json-preview">
          {compilation.ok ? JSON.stringify(compilation.compiled, null, 2) : 'Compilation failed.'}
        </pre>
      </div>
    </div>
  );
}
