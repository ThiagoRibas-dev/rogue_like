import { describe, expect, it } from 'bun:test';
import { CampaignEditor } from '../../src/editor/campaign_editor.ts';
import { buildCommandPaletteItems, filterCommandPaletteItems } from '../../src/editor/command_palette_index.ts';
import { buildDefaultCampaignRecord } from '../../src/editor/default_record_builder.ts';
import { computeLayeredTopologyLayout } from '../../src/editor/topology_layout.ts';
import { buildValidationQuickFixes } from '../../src/editor/validation_quick_fixes.ts';
import { CampaignCategorySchemas } from '../../src/types/campaign.types.ts';
import { loadCampaignFromDisk } from '../_helpers/fixtures.ts';

describe('Milestone 217 — Headless Editor UX Overhaul Engines', () => {
  it('buildDefaultCampaignRecord produces schema-valid records across core categories', () => {
    const categories = [
      'entities',
      'schedules',
      'occupations',
      'dialogues',
      'quests',
      'deities',
      'lawProfiles',
      'demographicProfiles',
      'settlementCategories',
      'tagRegistry'
    ] as const;

    for (const cat of categories) {
      const record = buildDefaultCampaignRecord(cat, `sample_${cat}`);
      const parsed = CampaignCategorySchemas[cat].safeParse(record);
      expect(parsed.success).toBe(true);
    }
  });

  it('indexes workbenches, records, tags, and issues for Ctrl+K Command Palette with deterministic fuzzy ranking', () => {
    const doc = loadCampaignFromDisk('shroudgarde');
    const items = buildCommandPaletteItems(doc, [
      { path: '/entities/hero/scheduleId', message: 'Missing schedule "broken_sched"', severity: 'error' }
    ]);

    expect(items.some((i) => i.kind === 'workbench' && i.id === 'tab:workbench_npc')).toBe(true);
    expect(items.some((i) => i.kind === 'record')).toBe(true);
    expect(items.some((i) => i.kind === 'tag')).toBe(true);
    expect(items.some((i) => i.kind === 'issue')).toBe(true);

    const npcWorkbenchHits = filterCommandPaletteItems(items, 'npc workbench', 'workbench');
    expect(npcWorkbenchHits[0]?.id).toBe('tab:workbench_npc');

    const issueHits = filterCommandPaletteItems(items, 'broken_sched', 'issue');
    expect(issueHits.length).toBe(1);
    expect(issueHits[0]?.action.type).toBe('navigate_path');
  });

  it('derives working, single-step undoable Quick Fixes for missing refs, unregistered tags, startingAreaId, and self-baseCampaignId', () => {
    const doc = loadCampaignFromDisk('default');
    const editor = new CampaignEditor(structuredClone(doc));
    const firstEntityId = Object.keys(doc.entities)[0]!;

    // 1. Missing schedule reference -> Create missing schedule
    editor.applyOperations([{ op: 'add', path: `/entities/${firstEntityId}/scheduleId`, value: 'ghost_shift' }]);
    const refFixes = buildValidationQuickFixes(editor.getDocument(), {
      path: `/entities/${firstEntityId}/scheduleId`,
      message: 'Schedule "ghost_shift" does not exist.',
      severity: 'error'
    });
    const createFix = refFixes.find((f) => f.label.includes('Create schedule'));
    expect(createFix).toBeDefined();
    editor.applyOperations([...createFix!.ops], false);
    expect(editor.getDocument().schedules['ghost_shift']).toBeDefined();
    editor.undo();
    expect(editor.getDocument().schedules['ghost_shift']).toBeUndefined();

    // 2. Unregistered tag -> Register in tagRegistry
    editor.applyOperations([{ op: 'add', path: `/entities/${firstEntityId}/tags`, value: ['unregistered_test_tag'] }]);
    const tagFixes = buildValidationQuickFixes(editor.getDocument(), {
      path: `/entities/${firstEntityId}/tags/0`,
      message: 'Tag "unregistered_test_tag" is not in tagRegistry.',
      severity: 'warning'
    });
    const regFix = tagFixes.find((f) => f.label.includes('Register tag'));
    expect(regFix).toBeDefined();
    editor.applyOperations([...regFix!.ops], false);
    expect(editor.getDocument().tagRegistry['unregistered_test_tag']).toBeDefined();
    editor.undo();
    expect(editor.getDocument().tagRegistry['unregistered_test_tag']).toBeUndefined();

    // 3. Invalid startingAreaId -> Reset to valid area
    const firstAreaId = Object.keys(doc.areas)[0]!;
    editor.applyOperations([{ op: 'replace', path: '/rules/map/startingAreaId', value: 'nonexistent_area' }]);
    const areaFixes = buildValidationQuickFixes(editor.getDocument(), {
      path: '/rules/map/startingAreaId',
      message: 'startingAreaId "nonexistent_area" not found.',
      severity: 'error'
    });
    expect(areaFixes.length).toBeGreaterThan(0);
    editor.applyOperations([...areaFixes[0]!.ops], false);
    expect(editor.getDocument().rules.map.startingAreaId).toBe(firstAreaId);

    // 4. Self-referential baseCampaignId -> Remove baseCampaignId
    editor.applyOperations([{ op: 'add', path: '/manifest/baseCampaignId', value: doc.manifest.id }]);
    const selfBaseFixes = buildValidationQuickFixes(editor.getDocument(), {
      path: '/manifest/baseCampaignId',
      message: 'baseCampaignId cannot equal manifest.id',
      severity: 'error'
    });
    expect(selfBaseFixes.length).toBe(1);
    editor.applyOperations([...selfBaseFixes[0]!.ops], false);
    expect(editor.getDocument().manifest.baseCampaignId).toBeUndefined();
  });

  it('computes deterministic layered SVG topology layouts detecting cycles and unreachable nodes', () => {
    const layout = computeLayeredTopologyLayout({
      startNodeId: 'root',
      nodes: [
        { id: 'root', label: 'Start', tone: 'start' },
        { id: 'branch_a', label: 'Branch A' },
        { id: 'branch_b', label: 'Branch B' },
        { id: 'orphan', label: 'Orphan Node' }
      ],
      edges: [
        { from: 'root', to: 'branch_a', label: 'Ask' },
        { from: 'root', to: 'branch_b', label: 'Trade' },
        { from: 'branch_a', to: 'root', label: 'Back' }
      ]
    });

    expect(layout.hasCycle).toBe(true);
    expect(layout.unreachableNodeIds).toEqual(['orphan']);
    expect(layout.nodes.find((n) => n.id === 'root')?.layer).toBe(0);
    expect(layout.nodes.find((n) => n.id === 'branch_a')?.layer).toBe(1);
    expect(layout.nodes.find((n) => n.id === 'orphan')?.reachable).toBe(false);
    expect(layout.edges.some((e) => e.isBackEdge)).toBe(true);

    // Deterministic repeatability
    const layout2 = computeLayeredTopologyLayout({
      startNodeId: 'root',
      nodes: [
        { id: 'root', label: 'Start', tone: 'start' },
        { id: 'branch_a', label: 'Branch A' },
        { id: 'branch_b', label: 'Branch B' },
        { id: 'orphan', label: 'Orphan Node' }
      ],
      edges: [
        { from: 'root', to: 'branch_a', label: 'Ask' },
        { from: 'root', to: 'branch_b', label: 'Trade' },
        { from: 'branch_a', to: 'root', label: 'Back' }
      ]
    });
    expect(layout2).toEqual(layout);
  });

  it('hydrates human-readable names/glyphs instead of synthetic "a" placeholders and avoids nonexistent crop FKs', () => {
    const npc = buildDefaultCampaignRecord('entities', 'town_blacksmith') as Record<string, unknown>;
    expect(npc['name']).toBe('Town Blacksmith');
    expect(npc['glyph']).toBe('?');

    const deity = buildDefaultCampaignRecord('deities', 'sun_patron') as Record<string, unknown>;
    expect(deity['name']).toBe('Sun Patron');

    const crop = buildDefaultCampaignRecord('crops', 'winter_barley') as Record<string, unknown>;
    expect(crop['name']).toBe('Winter Barley');
    expect(crop['seedItemId']).not.toBe('seed_item');
    expect(CampaignCategorySchemas.crops.safeParse(crop).success).toBe(true);
  });

  it('extracts the referenced target token from multi-quote validation messages', () => {
    const doc = loadCampaignFromDisk('default');
    const firstEntityId = Object.keys(doc.entities)[0]!;
    const fixes = buildValidationQuickFixes(doc, {
      path: `/entities/${firstEntityId}/scheduleId`,
      message: `Entity "${firstEntityId}" references unknown schedule "night_patrol_shift".`,
      severity: 'error'
    });
    const createFix = fixes.find((f) => f.label.includes('Create schedule'));
    expect(createFix).toBeDefined();
    expect(createFix!.label).toContain('night_patrol_shift');
    expect(createFix!.ops[0]?.path).toBe('/schedules/night_patrol_shift');
  });
});
