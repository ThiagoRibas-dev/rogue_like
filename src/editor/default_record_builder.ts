import { z } from 'zod';
import { type CampaignData, CampaignCategorySchemas, unwrapZodSchema } from '../types/campaign.types.ts';

const MAX_DEFAULT_RECURSION_DEPTH = 4;

/**
 * Builds a deterministic, schema-valid default value for any Zod schema node when instantiating
 * optional fields, array items, dictionary entries, or discriminated-union variants.
 *
 * @param schema Zod schema node to synthesize a default value for.
 * @param depth Internal recursion depth guard for self-referential `z.lazy()` schemas.
 * @returns Schema-conforming JSON-serializable default value.
 */
export function buildDefaultValueForZodSchema(schema: z.ZodTypeAny, depth = 0): unknown {
  if (depth > MAX_DEFAULT_RECURSION_DEPTH) {
    return {};
  }
  let current: z.ZodTypeAny = schema;
  const seen = new Set<z.ZodTypeAny>();
  for (;;) {
    if (seen.has(current)) return {};
    seen.add(current);
    if (current instanceof z.ZodDefault) {
      return structuredClone((current as z.ZodDefault<z.ZodTypeAny>)._def.defaultValue());
    }
    if (current instanceof z.ZodOptional) {
      current = (current as z.ZodOptional<z.ZodTypeAny>).unwrap();
      continue;
    }
    if (current instanceof z.ZodNullable) {
      current = (current as z.ZodNullable<z.ZodTypeAny>).unwrap();
      continue;
    }
    if (current instanceof z.ZodEffects) {
      current = (current as z.ZodEffects<z.ZodTypeAny>).innerType();
      continue;
    }
    if (current instanceof z.ZodLazy) {
      if (depth >= MAX_DEFAULT_RECURSION_DEPTH) return {};
      current = (current as z.ZodLazy<z.ZodTypeAny>).schema;
      continue;
    }
    break;
  }

  const inner = current;

  if (inner instanceof z.ZodLiteral) return inner.value;
  if (inner instanceof z.ZodString) {
    const checks = (
      inner._def as { readonly checks?: ReadonlyArray<{ readonly kind: string; readonly value?: number }> }
    ).checks;
    const minCheck = checks?.find((c) => c.kind === 'min' || c.kind === 'length');
    if (minCheck && typeof minCheck.value === 'number' && minCheck.value > 0) {
      return minCheck.value === 1 ? 'a' : 'default'.padEnd(minCheck.value, '_').slice(0, Math.max(minCheck.value, 7));
    }
    return '';
  }
  if (inner instanceof z.ZodNumber) {
    const checks = (
      inner._def as {
        readonly checks?: ReadonlyArray<{
          readonly kind: string;
          readonly value?: number;
          readonly inclusive?: boolean;
        }>;
      }
    ).checks;
    const minCheck = checks?.find((c) => c.kind === 'min');
    if (minCheck && typeof minCheck.value === 'number') {
      return minCheck.inclusive === false ? minCheck.value + 1 : Math.max(0, minCheck.value);
    }
    return 0;
  }
  if (inner instanceof z.ZodBoolean) return false;
  if (inner instanceof z.ZodArray) return [];
  if (inner instanceof z.ZodRecord) return {};
  if (inner instanceof z.ZodEnum) {
    const opts = inner.options as ReadonlyArray<string | number>;
    return opts[0] ?? '';
  }
  if (inner instanceof z.ZodNativeEnum) {
    const vals = Object.values(inner._def.values as Record<string, string | number>).filter(
      (v) => typeof v === 'string' || typeof v === 'number'
    );
    return vals[0] ?? '';
  }
  if (inner instanceof z.ZodTuple) {
    const items = inner.items as ReadonlyArray<z.ZodTypeAny>;
    return items.map((item) => buildDefaultValueForZodSchema(item, depth + 1));
  }
  if (inner instanceof z.ZodDiscriminatedUnion) {
    const options = Array.from(inner.optionsMap.values()) as ReadonlyArray<z.ZodTypeAny>;
    return options[0] ? buildDefaultValueForZodSchema(options[0], depth + 1) : {};
  }
  if (inner instanceof z.ZodUnion) {
    const options = inner.options as ReadonlyArray<z.ZodTypeAny>;
    return options[0] ? buildDefaultValueForZodSchema(options[0], depth + 1) : {};
  }
  if (inner instanceof z.ZodObject) {
    const out: Record<string, unknown> = {};
    const shape = inner.shape as Record<string, z.ZodTypeAny>;
    for (const [k, prop] of Object.entries(shape)) {
      if (prop instanceof z.ZodDefault) {
        out[k] = buildDefaultValueForZodSchema(prop, depth + 1);
        continue;
      }
      if (prop instanceof z.ZodOptional) {
        continue;
      }
      if (prop instanceof z.ZodNullable) {
        out[k] = null;
        continue;
      }
      out[k] = buildDefaultValueForZodSchema(prop, depth + 1);
    }
    return out;
  }

  return {};
}

/**
 * Converts a snake_case or kebab-case identifier into a human-readable Title Case display name.
 *
 * @param id Record identifier slug (e.g. `town_blacksmith`).
 * @returns Title-cased label (e.g. `Town Blacksmith`).
 */
export function formatReadableNameFromId(id: string): string {
  const words = id
    .split(/[_-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0);
  if (words.length === 0) return 'New Entry';
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function isSyntheticPlaceholderString(val: unknown): boolean {
  return typeof val !== 'string' || val === '' || val === 'a' || val.startsWith('default');
}

function hydrateNonEmptyStringDefaults(
  shape: Readonly<Record<string, z.ZodTypeAny>>,
  entry: Record<string, unknown>,
  newId: string,
  readableName: string
): void {
  if ('id' in shape) entry['id'] = newId;
  if ('name' in shape && isSyntheticPlaceholderString(entry['name'])) entry['name'] = readableName;
  if ('title' in shape && isSyntheticPlaceholderString(entry['title'])) entry['title'] = readableName;
  if ('label' in shape && isSyntheticPlaceholderString(entry['label'])) entry['label'] = readableName;
  if ('glyph' in shape && isSyntheticPlaceholderString(entry['glyph'])) entry['glyph'] = '?';
  if ('fg' in shape && isSyntheticPlaceholderString(entry['fg'])) entry['fg'] = '#e6b84c';
  if ('bg' in shape && isSyntheticPlaceholderString(entry['bg'])) entry['bg'] = 'transparent';
  if ('color' in shape && isSyntheticPlaceholderString(entry['color'])) entry['color'] = '#94a3b8';
  if ('category' in shape && isSyntheticPlaceholderString(entry['category'])) entry['category'] = 'general';
  if ('description' in shape && isSyntheticPlaceholderString(entry['description'])) {
    entry['description'] = `${readableName} description.`;
  }
}

function hydrateCategorySpecificMinimums(categoryKey: keyof CampaignData, entry: Record<string, unknown>): void {
  if (categoryKey === 'schedules') {
    const blocks = entry['blocks'];
    if (!Array.isArray(blocks) || blocks.length === 0) {
      entry['blocks'] = [
        { startHour: 6, endHour: 18, activityId: 'work', label: 'Day Shift' },
        { startHour: 18, endHour: 6, activityId: 'rest', label: 'Night Rest' }
      ];
    }
  } else if (categoryKey === 'dialogues') {
    if (isSyntheticPlaceholderString(entry['startNodeId'])) {
      entry['startNodeId'] = 'start';
    }
    const nodes = entry['nodes'];
    if (!nodes || typeof nodes !== 'object' || Object.keys(nodes as Record<string, unknown>).length === 0) {
      entry['nodes'] = {
        start: { id: 'start', text: 'Greetings, traveler.', options: [] }
      };
    }
  } else if (categoryKey === 'deities') {
    const alignments = entry['allowedAlignments'];
    if (!Array.isArray(alignments) || alignments.length === 0) {
      entry['allowedAlignments'] = ['NG'];
    }
  } else if (categoryKey === 'crops') {
    if (typeof entry['growthTurns'] !== 'number' || entry['growthTurns'] <= 0) {
      entry['growthTurns'] = 240;
    }
  }
}

/**
 * Canonical SPOC synthesizing a schema-valid default campaign dictionary record for any
 * `CampaignCategorySchemas` key. Reused by Sidebar `+ Add`, Inline `+ New` Slide-Over Drawers,
 * Validation Quick Fixes, and Compound Workbenches.
 *
 * @param categoryKey Top-level `CampaignData` dictionary category key.
 * @param newId Unique record identifier to assign.
 * @returns Newly constructed record conforming as closely as possible to its Zod schema.
 */
export function buildDefaultCampaignRecord(categoryKey: keyof CampaignData, newId: string): unknown {
  const itemSchema = unwrapZodSchema(CampaignCategorySchemas[categoryKey]);
  if (itemSchema instanceof z.ZodArray) {
    return [];
  }
  if (itemSchema instanceof z.ZodRecord) {
    return {};
  }
  const readableName = formatReadableNameFromId(newId);
  const rawDefault = buildDefaultValueForZodSchema(itemSchema);
  if (itemSchema instanceof z.ZodObject && rawDefault && typeof rawDefault === 'object' && !Array.isArray(rawDefault)) {
    const entry = rawDefault as Record<string, unknown>;
    const shape = itemSchema.shape as Record<string, z.ZodTypeAny>;
    hydrateNonEmptyStringDefaults(shape, entry, newId, readableName);
    hydrateCategorySpecificMinimums(categoryKey, entry);
    return entry;
  }
  return { id: newId, name: readableName };
}
