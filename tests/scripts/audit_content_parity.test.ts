import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runContentParityAudit } from '../../scripts/audit-content-parity.ts';
import { renderParityBaselineJson, renderParityMarkdown } from '../../scripts/audit-content-parity/report_writer.ts';
import { validateCoreProtocolTag } from '../../scripts/shared/protocol_tag_validator.ts';

const REPO_ROOT = resolve(import.meta.dir, '..', '..');

describe('Milestone 235 — Content-Parity Scanner & Baseline Report', () => {
  const audit = runContentParityAudit(REPO_ROOT);

  test('scans all 21 D&D 3.5e subdirectories, 12 top-level files (1,843 JSON files), and all 5 campaigns', () => {
    expect(audit.baseline.schemaVersion).toBe(1);
    expect(audit.baseline.rulesetDirCount).toBe(21);
    expect(audit.baseline.rulesetTopLevelCount).toBe(12);
    expect(audit.baseline.rulesetFilesScanned).toBe(1843);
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
    expect(poisonSummary?.fileCount).toBe(49);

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
    const m240Issues = audit.baseline.findings.filter((f) => f.milestone === 'M240');
    const m241Issues = audit.baseline.findings.filter((f) => f.milestone === 'M241');
    const m245Issues = audit.baseline.findings.filter((f) => f.milestone === 'M245');
    const m250Issues = audit.baseline.findings.filter((f) => f.milestone === 'M250');
    const m251Issues = audit.baseline.findings.filter((f) => f.milestone === 'M251');
    expect(necklaceIssues).toEqual([]);
    expect(healIssues).toEqual([]);
    expect(poisonSpellIssues).toEqual([]);
    expect(powerAttackIssues).toEqual([]);
    expect(destructionIssues).toEqual([]);
    expect(m237Issues).toEqual([]);
    expect(m240Issues).toEqual([]);
    expect(m241Issues).toEqual([]);
    expect(m245Issues).toEqual([]);
    expect(m250Issues).toEqual([]);
    expect(m251Issues).toEqual([]);
  });

  test('negative calibration: detects real live prose-only, dead tags, prefix drift, and campaign drift anomalies', () => {
    const soulbornIncarnumDefense = audit.baseline.findings.find(
      (f) =>
        f.registry === 'classes' &&
        f.entryId === 'soulborn' &&
        f.subKey === 'incarnum_defense' &&
        f.code === 'prose_only_feature'
    );
    expect(soulbornIncarnumDefense?.milestone).toBe('M238');
    expect(soulbornIncarnumDefense?.classification).toBe('prose-only');
    expect(soulbornIncarnumDefense?.confidence).toBe('high');

    const deadTags = audit.baseline.findings.filter((f) => f.code === 'dead_tag_no_src_consumer');
    expect(deadTags).toEqual([]);

    const roninInfamyLikelyWired = audit.baseline.findings.find(
      (f) => f.registry === 'classes' && f.entryId === 'ronin' && f.subKey === 'infamy'
    );
    expect(roninInfamyLikelyWired?.confidence).toBe('likely-id-wired-in-ts');

    const unrecognizedImmunity = audit.baseline.findings.filter((f) => f.code === 'unrecognized_immunity_token');
    expect(unrecognizedImmunity).toEqual([]);

    const tierADrift = audit.baseline.campaignDrift.filter((d) => d.tier === 'tier_a_rule_shadow');
    const tierCDrift = audit.baseline.campaignDrift.filter((d) => d.tier === 'tier_c_content_ref');
    expect(tierADrift).toEqual([]);
    expect(tierCDrift).toEqual([]);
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
