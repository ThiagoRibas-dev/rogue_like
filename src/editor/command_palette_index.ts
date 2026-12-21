import { z } from 'zod';
import { CAMPAIGN_SCHEMA_REGISTRY } from '../constants/campaign_manifest.constants.ts';
import { type CampaignData, CampaignDataSchema, unwrapZodSchema } from '../types/campaign.types.ts';
import { scoreFuzzyTextMatch } from '../utils/fuzzy_match.ts';
import { toFormPathString } from './validation_path.ts';
import type { ValidationError } from './validator/validator.types.ts';

/** Category bucket for Command Palette items. */
export type CommandPaletteItemKind = 'workbench' | 'category' | 'record' | 'tag' | 'issue';

/** Action executed when activating a Command Palette result. */
export type CommandPaletteAction =
  | { readonly type: 'select_tab'; readonly tabId: string }
  | { readonly type: 'navigate_path'; readonly path: string }
  | { readonly type: 'where_used'; readonly kind: string; readonly id: string };

/** Searchable entry projected into the `Ctrl+K` Command Palette. */
export interface CommandPaletteItem {
  readonly id: string;
  readonly kind: CommandPaletteItemKind;
  readonly title: string;
  readonly subtitle: string;
  readonly searchText: string;
  readonly severity?: 'error' | 'warning' | 'info' | undefined;
  readonly action: CommandPaletteAction;
}

/** Optional workbench/tab descriptor passed by UI shell into the palette indexer. */
export interface PaletteTabDescriptor {
  readonly id: string;
  readonly label: string;
  readonly groupLabel: string;
  readonly isWorkbench?: boolean | undefined;
}

const DEFAULT_WORKBENCH_ENTRIES: ReadonlyArray<PaletteTabDescriptor> = [
  { id: 'workbench_npc', label: 'NPC Workbench', groupLabel: 'Workbenches', isWorkbench: true },
  { id: 'workbench_settlement', label: 'Settlement Workbench', groupLabel: 'Workbenches', isWorkbench: true },
  { id: 'workbench_deity_law', label: 'Deity & Law Workbench', groupLabel: 'Workbenches', isWorkbench: true }
];

const MAX_COMMAND_PALETTE_RESULTS = 60;

function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function readRecordDisplayLabel(value: unknown, fallbackId: string): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallbackId;
  const obj = value as Record<string, unknown>;
  if (typeof obj['name'] === 'string' && obj['name'].trim().length > 0) return obj['name'];
  if (typeof obj['title'] === 'string' && obj['title'].trim().length > 0) return obj['title'];
  return fallbackId;
}

/**
 * Builds the flat, deterministic catalog of searchable items for the Campaign Editor's
 * global `Ctrl+K` Command Palette across Workbenches, Schema Categories, Records, Tags, and Validation Issues.
 *
 * @param doc Active campaign document.
 * @param issues Deduplicated validation errors and warnings.
 * @param tabs Optional active ViewGroup tab descriptors (defaults to schema keys + 3 workbenches).
 * @returns Ordered catalog of `CommandPaletteItem` entries.
 */
export function buildCommandPaletteItems(
  doc: CampaignData,
  issues: ReadonlyArray<ValidationError>,
  tabs?: ReadonlyArray<PaletteTabDescriptor>
): ReadonlyArray<CommandPaletteItem> {
  const items: CommandPaletteItem[] = [];
  const seenTabIds = new Set<string>();

  const tabSource = tabs && tabs.length > 0 ? tabs : DEFAULT_WORKBENCH_ENTRIES;
  for (const tab of tabSource) {
    seenTabIds.add(tab.id);
    const kind: CommandPaletteItemKind = tab.isWorkbench ? 'workbench' : 'category';
    items.push({
      id: `tab:${tab.id}`,
      kind,
      title: tab.label,
      subtitle: `${tab.groupLabel} · ${tab.id}`,
      searchText: `${tab.label} ${tab.id} ${tab.groupLabel}`,
      action: { type: 'select_tab', tabId: tab.id }
    });
  }

  for (const [categoryKey, fieldSchema] of Object.entries(CampaignDataSchema.shape)) {
    const desc = CAMPAIGN_SCHEMA_REGISTRY[categoryKey as keyof CampaignData];
    if (!desc || desc.editorVisibility === 'hidden') continue;
    if (!seenTabIds.has(categoryKey)) {
      items.push({
        id: `cat:${categoryKey}`,
        kind: 'category',
        title: desc.label,
        subtitle: desc.editorVisibility === 'readonly' ? 'Read-Only Reference' : 'Category',
        searchText: `${desc.label} ${categoryKey}`,
        action: { type: 'select_tab', tabId: categoryKey }
      });
    }
    if (desc.editorVisibility === 'readonly') continue;

    const unwrapped = unwrapZodSchema(fieldSchema);
    if (!(unwrapped instanceof z.ZodRecord)) continue;

    const rawDict = (doc as unknown as Record<string, unknown>)[categoryKey];
    if (!rawDict || typeof rawDict !== 'object' || Array.isArray(rawDict)) continue;

    for (const [recordId, recordVal] of Object.entries(rawDict as Record<string, unknown>)) {
      if (categoryKey === 'tagRegistry') {
        const tagObj =
          recordVal && typeof recordVal === 'object' && !Array.isArray(recordVal)
            ? (recordVal as Record<string, unknown>)
            : null;
        const cat = typeof tagObj?.['category'] === 'string' ? tagObj['category'] : 'tag';
        items.push({
          id: `tag:${recordId}`,
          kind: 'tag',
          title: recordId,
          subtitle: `Tag · ${cat} · Where Used`,
          searchText: `tag ${recordId} ${cat}`,
          action: { type: 'where_used', kind: 'tag', id: recordId }
        });
      }

      const display = readRecordDisplayLabel(recordVal, recordId);
      const pointerPath = `/${categoryKey}/${escapePointerSegment(recordId)}`;
      items.push({
        id: `rec:${categoryKey}:${recordId}`,
        kind: 'record',
        title: display === recordId ? recordId : `${display} (${recordId})`,
        subtitle: `${categoryKey} · ${recordId}`,
        searchText: `${display} ${recordId} ${categoryKey}`,
        action: { type: 'navigate_path', path: pointerPath }
      });
    }
  }

  issues.forEach((issue, idx) => {
    const canonicalPath = toFormPathString(issue.path);
    items.push({
      id: `issue:${idx}:${canonicalPath}`,
      kind: 'issue',
      title: issue.message,
      subtitle: `${issue.severity.toUpperCase()} · ${canonicalPath || '/'}`,
      searchText: `${issue.severity} ${canonicalPath} ${issue.message}`,
      severity: issue.severity,
      action: { type: 'navigate_path', path: canonicalPath }
    });
  });

  return items;
}

const KIND_PRIORITY: Readonly<Record<CommandPaletteItemKind, number>> = {
  workbench: 0,
  issue: 1,
  category: 2,
  record: 3,
  tag: 4
};

/**
 * Filters and ranks Command Palette items using canonical `scoreFuzzyTextMatch`,
 * optionally narrowed by kind filter (`all | workbench | category | record | tag | issue`).
 *
 * @param items Full catalog built by `buildCommandPaletteItems`.
 * @param query User search string.
 * @param kindFilter Optional kind filter (`'all'` by default).
 * @param limit Maximum results returned (defaults to 60).
 * @returns Ranked subset of matching items.
 */
export function filterCommandPaletteItems(
  items: ReadonlyArray<CommandPaletteItem>,
  query: string,
  kindFilter: CommandPaletteItemKind | 'all' = 'all',
  limit: number = MAX_COMMAND_PALETTE_RESULTS
): ReadonlyArray<CommandPaletteItem> {
  const scoped = kindFilter === 'all' ? items : items.filter((item) => item.kind === kindFilter);
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [...scoped].sort((a, b) => KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind]).slice(0, limit);
  }

  const scored: Array<{ readonly item: CommandPaletteItem; readonly score: number }> = [];
  for (const item of scoped) {
    const titleScore = scoreFuzzyTextMatch(trimmed, item.title);
    const fullScore = scoreFuzzyTextMatch(trimmed, item.searchText);
    const best =
      titleScore !== null && fullScore !== null
        ? Math.max(titleScore + 15, fullScore)
        : titleScore !== null
          ? titleScore + 15
          : fullScore;
    if (best !== null) {
      scored.push({ item, score: best });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return KIND_PRIORITY[a.item.kind] - KIND_PRIORITY[b.item.kind];
  });

  return scored.slice(0, limit).map((s) => s.item);
}
