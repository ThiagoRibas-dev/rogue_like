import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { z } from 'zod';
import type { DebugCommandDescriptor } from '../../../../core/debug_command_registry.ts';
import { getGameState, queuePlayerIntent } from '../../../../core/game-loop.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { unwrapZodFieldSchema } from '../../editor/forms/zod_form_helpers.ts';
import { Button } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { toastService } from '../../primitives/dialog_service.ts';
import { Checkbox, NumberInput, Select, type SelectOption, TextInput } from '../../primitives/FormControls.tsx';
import { Keycap } from '../../primitives/Keycap.tsx';
import { SearchableCombobox } from '../../primitives/SearchableCombobox.tsx';
import { getReferenceOptions } from '../../ui_utils.ts';

function extractZodDefaultAndDescription(schema: z.ZodTypeAny): {
  readonly hasDefault: boolean;
  readonly defaultValue: unknown;
  readonly description?: string | undefined;
} {
  let curr: z.ZodTypeAny = schema;
  let description = curr.description;
  for (;;) {
    if (!description && curr.description) description = curr.description;
    if (curr instanceof z.ZodDefault) {
      return { hasDefault: true, defaultValue: curr._def.defaultValue(), description };
    }
    if (curr instanceof z.ZodOptional || curr instanceof z.ZodNullable) {
      curr = (curr as z.ZodOptional<z.ZodTypeAny>).unwrap();
      continue;
    }
    if (curr instanceof z.ZodEffects) {
      curr = (curr as z.ZodEffects<z.ZodTypeAny>).innerType();
      continue;
    }
    break;
  }
  return { hasDefault: false, defaultValue: undefined, description };
}

function readDefaultValues(schema: z.ZodObject<z.ZodRawShape> | undefined): Record<string, unknown> {
  if (!schema) return {};
  const defaults: Record<string, unknown> = {};
  for (const [key, fieldSchema] of Object.entries(schema.shape as Record<string, z.ZodTypeAny>)) {
    const info = unwrapZodFieldSchema(fieldSchema);
    const meta = extractZodDefaultAndDescription(fieldSchema);
    if (meta.hasDefault) {
      defaults[key] = meta.defaultValue;
    } else if (info.inner instanceof z.ZodBoolean) {
      defaults[key] = false;
    } else if (info.inner instanceof z.ZodEnum) {
      const vals = info.inner.options as ReadonlyArray<string>;
      if (!info.isOptional && vals.length > 0) defaults[key] = vals[0];
    }
  }
  return defaults;
}

function humanizeFieldLabel(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

/** Props for `<DebugCommandCard />`. */
export interface DebugCommandCardProps {
  readonly descriptor: DebugCommandDescriptor;
  readonly state: Readonly<GameState>;
  readonly playerId: EntityId;
  readonly focused?: boolean | undefined;
}

/**
 * Schema-driven Dev Console command card rendering `SearchableCombobox` for `zRef(...)` fields,
 * typed inputs for primitives/enums, hotkey `<Keycap />`, active state badge, and live execution feedback.
 */
export function DebugCommandCard({ descriptor, state, playerId, focused = false }: DebugCommandCardProps): JSX.Element {
  const [values, setValues] = useState<Record<string, unknown>>(() => readDefaultValues(descriptor.paramsSchema));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const active = descriptor.isActive ? descriptor.isActive(state, playerId) : false;

  const fields = useMemo(() => {
    if (!descriptor.paramsSchema) return [];
    return Object.entries(descriptor.paramsSchema.shape as Record<string, z.ZodTypeAny>).map(([key, schema]) => ({
      key,
      description: extractZodDefaultAndDescription(schema).description,
      unwrapped: unwrapZodFieldSchema(schema)
    }));
  }, [descriptor.paramsSchema]);

  const setField = (key: string, nextVal: unknown): void => {
    setValues((prev) => {
      if (nextVal === undefined || nextVal === '') {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return { ...prev, [key]: nextVal };
    });
    setErrorMsg(null);
  };

  const handleRun = (): void => {
    let payload: Record<string, unknown> = values;
    if (descriptor.paramsSchema) {
      const parsed = descriptor.paramsSchema.safeParse(values);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        setErrorMsg(first ? `${first.path.join('.')}: ${first.message}` : 'Invalid command parameters.');
        return;
      }
      payload = parsed.data as Record<string, unknown>;
    }
    setErrorMsg(null);
    let prevLastMsg: { readonly text: string } | undefined;
    try {
      const msgs = getGameState().messages;
      prevLastMsg = msgs[msgs.length - 1];
    } catch {
      prevLastMsg = undefined;
    }
    queuePlayerIntent(descriptor.buildIntent(playerId, payload));
    try {
      const nextMsgs = getGameState().messages;
      const latestMsg = nextMsgs[nextMsgs.length - 1];
      if (latestMsg && latestMsg !== prevLastMsg) {
        const clean = latestMsg.text.replace(/^\[DEBUG\]\s*/i, '').trim();
        const isWarning =
          /failed|refus|unknown|could not|invalid|no walkable|no campaign|missing|not found|not initialized|cannot/i.test(
            clean
          );
        toastService.push(`${descriptor.label}: ${clean}`, isWarning ? 'warning' : 'info');
        return;
      }
    } catch {
      // Fallback when executed outside initialized global loop
    }
    toastService.push(`Dispatched ${descriptor.label}`, 'info');
  };

  return (
    <section
      className={focused ? 'ui-debug-command-card ui-debug-command-card--focused' : 'ui-debug-command-card'}
      data-command-id={descriptor.id}
      aria-label={descriptor.label}
    >
      <div className="ui-debug-command-card__header">
        <div>
          <div className="ui-debug-command-card__title">{descriptor.label}</div>
          <div className="ui-debug-command-card__desc">{descriptor.description}</div>
        </div>
        <div className="ui-debug-command-card__badges">
          {descriptor.shortcutCommandId ? <Keycap commandId={descriptor.shortcutCommandId} /> : null}
          {descriptor.isActive ? (
            <Badge tone={active ? 'success' : 'neutral'}>{active ? 'ACTIVE' : 'OFF'}</Badge>
          ) : null}
        </div>
      </div>

      {fields.length > 0 ? (
        <div className="ui-debug-command-card__fields">
          {fields.map(({ key, description, unwrapped }) => {
            const label = description ?? humanizeFieldLabel(key);
            const refKind = unwrapped.editorMeta?.referenceLookup;
            const rawVal = values[key];

            if (refKind) {
              const refOptions: SelectOption[] = getReferenceOptions('', state.campaign, '', refKind) ?? [];
              return (
                <div key={key}>
                  <div className="ui-debug-command-card__desc">{label}</div>
                  <SearchableCombobox
                    value={typeof rawVal === 'string' ? rawVal : ''}
                    options={refOptions}
                    onChange={(next) => setField(key, next)}
                    ariaLabel={`${descriptor.label}: ${label}`}
                    placeholder={`Select ${label}...`}
                    allowCustomValue
                  />
                </div>
              );
            }

            if (unwrapped.inner instanceof z.ZodEnum) {
              const opts: SelectOption[] = (unwrapped.inner.options as ReadonlyArray<string>).map((v) => ({
                value: v,
                label: v
              }));
              return (
                <div key={key}>
                  <div className="ui-debug-command-card__desc">{label}</div>
                  <Select
                    value={typeof rawVal === 'string' ? rawVal : ''}
                    options={unwrapped.isOptional ? [{ value: '', label: '(default)' }, ...opts] : opts}
                    onChange={(next) => setField(key, next)}
                    ariaLabel={`${descriptor.label}: ${label}`}
                  />
                </div>
              );
            }

            if (unwrapped.inner instanceof z.ZodBoolean) {
              return (
                <Checkbox
                  key={key}
                  checked={rawVal === true}
                  onChange={(checked) => setField(key, checked)}
                  label={label}
                />
              );
            }

            if (unwrapped.inner instanceof z.ZodNumber) {
              if (unwrapped.isOptional) {
                return (
                  <div key={key}>
                    <div className="ui-debug-command-card__desc">{label}</div>
                    <TextInput
                      value={typeof rawVal === 'number' ? String(rawVal) : ''}
                      onInput={(str) => {
                        const trimmed = str.trim();
                        if (!trimmed) {
                          setField(key, undefined);
                          return;
                        }
                        const num = Number(trimmed);
                        if (Number.isFinite(num)) setField(key, num);
                      }}
                      placeholder="optional"
                      ariaLabel={`${descriptor.label}: ${label}`}
                    />
                  </div>
                );
              }
              return (
                <div key={key}>
                  <div className="ui-debug-command-card__desc">{label}</div>
                  <NumberInput
                    value={typeof rawVal === 'number' ? rawVal : 0}
                    onChange={(num) => setField(key, num)}
                    ariaLabel={`${descriptor.label}: ${label}`}
                  />
                </div>
              );
            }

            return (
              <div key={key}>
                <div className="ui-debug-command-card__desc">{label}</div>
                <TextInput
                  value={typeof rawVal === 'string' ? rawVal : ''}
                  onInput={(next) => setField(key, next)}
                  placeholder={unwrapped.isOptional ? 'optional' : undefined}
                  ariaLabel={`${descriptor.label}: ${label}`}
                />
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="ui-debug-command-card__footer">
        <span className="ui-debug-command-card__error">{errorMsg ?? ''}</span>
        <Button variant="primary" size="sm" onClick={handleRun}>
          Run
        </Button>
      </div>
    </section>
  );
}
