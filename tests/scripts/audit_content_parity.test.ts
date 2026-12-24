import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runContentParityAudit } from '../../scripts/audit-content-parity.ts';
import { renderParityBaselineJson, renderParityMarkdown } from '../../scripts/audit-content-parity/report_writer.ts';
import { validateCoreProtocolTag } from '../../scripts/shared/protocol_tag_validator.ts';

const REPO_ROOT = resolve(import.meta.dir, '..', '..');

describe('Milestone 235 — Content-Parity Scanner & Baseline Report', () => {
  const audit = runContentParityAudit(REPO_ROOT);

  test('scans all 21 D&D 3.5e subdirectories, 12 top-level files (1,764 JSON files), and all 5 campaigns', () => {
    expect(audit.baseline.schemaVersion).toBe(1);
    expect(audit.baseline.rulesetDirCount).toBe(21);
    expect(audit.baseline.rulesetTopLevelCount).toBe(12);
    expect(audit.baseline.rulesetFilesScanned).toBe(1764);
    expect(audit.baseline.campaignsScanned).toEqual([
      'default',
      'dnd35e-crypt',
      'megacampaign',
      'realms-of-shroudgarde',
      'shroudgarde'
    ]);
    expect(audit.baseline.registrySummaries.length).toBe(33);
  });

  test('routes diseases/ and poisons/ registries to M246 with Rule-21 profile awareness', () => {
    const diseaseSummary = audit.baseline.registrySummaries.find((r) => r.registry === 'diseases');
    const poisonSummary = audit.baseline.registrySummaries.find((r) => r.registry === 'poisons');
    expect(diseaseSummary?.fileCount).toBe(20);
    expect(poisonSummary?.fileCount).toBe(48);

    const filthFeverIssues = audit.baseline.findings.filter(
      (f) => f.registry === 'diseases' && f.entryId === 'filth_fever'
    );
    expect(filthFeverIssues).toEqual([]);
  });

  test('positive calibration: already-fixed Phase 64 entries emit zero stale findings', () => {
    const necklaceIssues = audit.baseline.findings.filter(
      (f) => f.registry === 'items' && f.entryId === 'necklace_of_adaptation'
    );
    const healIssues = audit.baseline.findings.filter((f) => f.registry === 'spells' && f.entryId === 'heal');
    const poisonSpellIssues = audit.baseline.findings.filter((f) => f.registry === 'spells' && f.entryId === 'poison');
    const powerAttackIssues = audit.baseline.findings.filter(
      (f) => f.registry === 'feats' && f.entryId === 'power_attack'
    );
    const destructionIssues = audit.baseline.findings.filter(
      (f) => f.registry === 'domains' && f.entryId === 'destruction'
    );
    const m237Issues = audit.baseline.findings.filter((f) => f.milestone === 'M237');
    expect(necklaceIssues).toEqual([]);
    expect(healIssues).toEqual([]);
    expect(poisonSpellIssues).toEqual([]);
    expect(powerAttackIssues).toEqual([]);
    expect(destructionIssues).toEqual([]);
    expect(m237Issues).toEqual([]);
  });

  test('negative calibration: detects real live prose-only, dead tags, prefix drift, and race save anomalies', () => {
    const crusaderSteely = audit.baseline.findings.find(
      (f) =>
        f.registry === 'classes' &&
        f.entryId === 'crusader' &&
        f.subKey === 'steely_resolve' &&
        f.code === 'prose_only_feature'
    );
    expect(crusaderSteely?.milestone).toBe('M238');
    expect(crusaderSteely?.classification).toBe('prose-only');
    expect(crusaderSteely?.confidence).toBe('high');

    const shadowcasterDeadSense = audit.baseline.findings.find(
      (f) => f.registry === 'classes' && f.entryId === 'shadowcaster' && f.code === 'dead_senses_tag'
    );
    expect(shadowcasterDeadSense?.milestone).toBe('M238');

    const shadowcasterDeadNamespace = audit.baseline.findings.find(
      (f) => f.registry === 'classes' && f.entryId === 'shadowcaster' && f.code === 'dead_tag_no_src_consumer'
    );
    expect(shadowcasterDeadNamespace?.milestone).toBe('M238');

    const assassinImprovedUncanny = audit.baseline.findings.find(
      (f) => f.registry === 'classes' && f.entryId === 'assassin' && f.subKey === 'improved_uncanny_dodge'
    );
    expect(assassinImprovedUncanny?.confidence).toBe('likely-id-wired-in-ts');

    const immunityDrift = audit.baseline.findings.find((f) => f.code === 'immunity_prefix_drift');
    expect(immunityDrift).toBeDefined();

    const dwarfSaveBonus = audit.baseline.findings.find(
      (f) => f.registry === 'races' && f.entryId === 'dwarf' && f.code === 'broad_unconditional_race_save_bonus'
    );
    expect(dwarfSaveBonus?.milestone).toBe('M240');

    const tierADrift = audit.baseline.campaignDrift.filter((d) => d.tier === 'tier_a_rule_shadow');
    expect(tierADrift.length).toBeGreaterThan(0);
    expect(tierADrift.some((d) => d.code === 'shadow_copy_drifts_from_ruleset_base')).toBe(true);
  });

  test('renders byte-identical Markdown and JSON matching committed baseline artifacts', () => {
    const md1 = renderParityMarkdown(audit);
    const md2 = renderParityMarkdown(runContentParityAudit(REPO_ROOT));
    expect(md1).toBe(md2);

    const json1 = renderParityBaselineJson(audit.baseline);
    const json2 = renderParityBaselineJson(runContentParityAudit(REPO_ROOT).baseline);
    expect(json1).toBe(json2);

    const committedMd = readFileSync(join(REPO_ROOT, 'docs', 'dnd35e', 'CONTENT_PARITY_REPORT.md'), 'utf-8');
    const committedJson = readFileSync(join(REPO_ROOT, 'docs', 'dnd35e', 'content_parity_baseline.json'), 'utf-8');
    expect(committedMd).toBe(md1);
    expect(committedJson).toBe(json1);
  });

  test('shared protocol_tag_validator SPOC validates canonical tags and rejects invalid ones', () => {
    expect(validateCoreProtocolTag('trait:darkvision', 'ctx')).toBeUndefined();
    expect(validateCoreProtocolTag('trait:totally_bogus_trait', 'ctx')).toContain('unregistered trait tag');
    expect(validateCoreProtocolTag('bypass:adamantine', 'ctx')).toBeUndefined();
    expect(validateCoreProtocolTag('bypass:unobtainium', 'ctx')).toContain('unregistered DR bypass tag');
  });
});
