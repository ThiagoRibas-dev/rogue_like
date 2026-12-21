import { z } from 'zod';
import { AUTHORING_LEVELS } from '../../constants/campaign.constants.ts';
import {
  CAMPAIGN_SCHEMA_REGISTRY,
  type CampaignCategoryDescriptor,
  type CampaignEditorGroupId
} from '../../constants/campaign_manifest.constants.ts';
import { type CampaignData, CampaignDataSchema, unwrapZodSchema } from '../../types/campaign.types.ts';
import type { TabDefinition, ViewGroup, ViewPanelType } from '../../types/ruleset.types.ts';

export type { ViewPanelType, TabDefinition, ViewGroup };

/** Canonical Activity Bar group identifiers for the Campaign Editor. */
export type EditorGroupId = CampaignEditorGroupId;

/** Compile-time exhaustive metadata descriptor for each top-level `CampaignData` key. */
export interface CampaignCategoryMeta {
  readonly groupId: EditorGroupId;
  readonly label: string;
  readonly customPanel?: boolean | undefined;
}

/** Static Activity Bar group definitions. */
const EDITOR_GROUP_DEFS: ReadonlyArray<{
  readonly id: EditorGroupId;
  readonly icon: string;
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: 'workbenches',
    icon: '🛠️',
    label: 'Workbenches',
    description: 'Task-oriented multi-registry workbenches for authoring NPCs, settlements, deities, and law profiles.'
  },
  {
    id: 'core',
    icon: '⚙️',
    label: 'Core Config',
    description: "Start here. Define your campaign's identity, game rules, XP progression, and visual theme."
  },
  {
    id: 'actors',
    icon: '🎭',
    label: 'Actors & Inventory',
    description: 'Define status effects, items, entities, AI profiles, and the faction relationship matrix.'
  },
  {
    id: 'narrative',
    icon: '📖',
    label: 'Narrative Engine',
    description: 'Create interactive dialogues, quests, templates, and event-driven trigger scripts.'
  },
  {
    id: 'world',
    icon: '🗺️',
    label: 'World & Encounters',
    description: 'Design tiles, environmental fields, spawn pools, encounter profiles, and procedural map areas.'
  },
  {
    id: 'adversary',
    icon: '♟️',
    label: 'Adversary Director',
    description: 'Setup villains, scheme recipes, agreements, and nemesis hierarchies.'
  },
  {
    id: 'vocabularies',
    icon: '📚',
    label: 'Vocabularies',
    description: 'Domain vocabularies, verb tables, anatomy plans, and AI or trigger building blocks.'
  },
  {
    id: 'tools',
    icon: '🧪',
    label: 'Tools & Lab',
    description: 'Test, balance, and debug your campaign with simulation sandboxes.'
  }
];

/**
 * Single point of control resolving the effective Activity Bar group for a campaign registry.
 * Routes all editable non-core `tier: 'vocabulary'` registries into `'vocabularies'` while
 * keeping Core Config vocabularies (`tagRegistry`, `systemContent`) inside `'core'`.
 *
 * @param desc Manifest descriptor for a top-level `CampaignData` key.
 * @returns Effective `EditorGroupId`.
 */
export function resolveEffectiveEditorGroupId(desc: CampaignCategoryDescriptor): EditorGroupId {
  if (desc.tier === 'vocabulary' && desc.groupId !== 'core' && desc.editorVisibility !== 'hidden') {
    return 'vocabularies';
  }
  return desc.groupId;
}

function buildCategoryMeta(): Readonly<Record<keyof CampaignData, CampaignCategoryMeta>> {
  const out = {} as Record<keyof CampaignData, CampaignCategoryMeta>;
  for (const key of Object.keys(CAMPAIGN_SCHEMA_REGISTRY) as Array<keyof CampaignData>) {
    const desc = CAMPAIGN_SCHEMA_REGISTRY[key];
    out[key] = {
      groupId: resolveEffectiveEditorGroupId(desc),
      label: desc.label,
      ...(desc.customPanel ? { customPanel: true } : {})
    };
  }
  return out;
}

/**
 * Compile-time exhaustive category metadata derived directly from `CAMPAIGN_SCHEMA_REGISTRY`.
 */
export const CAMPAIGN_CATEGORY_META: Readonly<Record<keyof CampaignData, CampaignCategoryMeta>> = buildCategoryMeta();

/**
 * Returns `true` when the given `CampaignData` key is displayed read-only inside the editor.
 *
 * @param key Top-level `CampaignData` key.
 * @returns `true` for ruleset-hydrated reference views like `systemContent`.
 */
export function isCategoryReadOnly(key: keyof CampaignData): boolean {
  return CAMPAIGN_SCHEMA_REGISTRY[key].editorVisibility === 'readonly';
}

/**
 * Resolves the editor panel mode for a top-level `CampaignData` category directly
 * from `CampaignDataSchema.shape` (`z.ZodRecord` -> `'dictionary'`, otherwise `'singleton'`,
 * or `'custom'` when flagged in `CAMPAIGN_SCHEMA_REGISTRY`).
 *
 * @param key Top-level `CampaignData` key.
 * @returns Resolved `ViewPanelType`.
 */
export function resolveCategoryPanelType(key: keyof CampaignData): ViewPanelType {
  const desc = CAMPAIGN_SCHEMA_REGISTRY[key];
  if (desc.customPanel || desc.editorVisibility === 'readonly') {
    return 'custom';
  }
  const raw = unwrapZodSchema(CampaignDataSchema.shape[key]);
  return raw instanceof z.ZodRecord ? 'dictionary' : 'singleton';
}

/**
 * Returns the authoring level (`Static`, `Blueprint`, or `Dynamic`) for a campaign category.
 *
 * @param key Top-level `CampaignData` key.
 * @returns Authoring level badge string.
 */
export function getCategoryAuthoringLevel(key: keyof CampaignData): 'Static' | 'Blueprint' | 'Dynamic' {
  return AUTHORING_LEVELS[key] ?? 'Static';
}

/**
 * Builds the Campaign Editor Activity Bar groups automatically from `CAMPAIGN_SCHEMA_REGISTRY`,
 * omitting hidden transient keys (`triggerBuckets`) and appending custom workbenches/labs.
 */
function buildEditorViewGroups(): ViewGroup[] {
  const tabsByGroup = new Map<EditorGroupId, TabDefinition[]>();
  for (const def of EDITOR_GROUP_DEFS) {
    tabsByGroup.set(def.id, []);
  }

  for (const key of Object.keys(CampaignDataSchema.shape) as Array<keyof CampaignData>) {
    const desc = CAMPAIGN_SCHEMA_REGISTRY[key];
    if (desc.editorVisibility === 'hidden') continue;
    const effectiveGroupId = resolveEffectiveEditorGroupId(desc);
    const targetList = tabsByGroup.get(effectiveGroupId) ?? tabsByGroup.get('core');
    targetList?.push({
      id: key,
      label: desc.label,
      panelType: resolveCategoryPanelType(key)
    });
  }

  tabsByGroup
    .get('workbenches')
    ?.push(
      { id: 'workbench_npc', label: 'NPC Workbench', panelType: 'custom' },
      { id: 'workbench_settlement', label: 'Settlement Workbench', panelType: 'custom' },
      { id: 'workbench_deity_law', label: 'Deity & Law Workbench', panelType: 'custom' }
    );

  tabsByGroup.get('narrative')?.push({
    id: 'triggerComposer',
    label: '⚡ Trigger Composer',
    panelType: 'custom'
  });
  tabsByGroup.get('tools')?.push({
    id: 'simulation',
    label: 'Simulation Lab',
    panelType: 'custom'
  });

  return EDITOR_GROUP_DEFS.map((def) => ({
    id: def.id,
    icon: def.icon,
    label: def.label,
    description: def.description,
    tabs: tabsByGroup.get(def.id) ?? []
  }));
}

/** Auto-discovered Campaign Editor Activity Bar view groups derived from `CAMPAIGN_SCHEMA_REGISTRY`. */
export const VIEW_GROUPS: ViewGroup[] = buildEditorViewGroups();
