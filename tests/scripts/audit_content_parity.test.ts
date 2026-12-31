import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runContentParityAudit } from '../../scripts/audit-content-parity.ts';
import {
  buildParityAllowlistKey,
  evaluateParityGate,
  loadParityAllowlist,
  type ParityAllowlist
} from '../../scripts/audit-content-parity/allowlist.ts';
import { renderParityBaselineJson, renderParityMarkdown } from '../../scripts/audit-content-parity/report_writer.ts';
import { scanDnD35eRuleset } from '../../scripts/audit-content-parity/ruleset_checks.ts';
import { buildSrcConsumerIndex } from '../../scripts/audit-content-parity/src_consumer_index.ts';
import type { CampaignDriftEntry, ParityFinding } from '../../scripts/audit-content-parity/types.ts';
import { validateCoreProtocolTag } from '../../scripts/shared/protocol_tag_validator.ts';

const REPO_ROOT = resolve(import.meta.dir, '..', '..');

function makeSampleFinding(overrides: Partial<ParityFinding> = {}): ParityFinding {
  return {
    id: 'M250|items|sample_item|prose_only_entry',
    milestone: 'M250',
    registry: 'items',
    file: 'rulesets/dnd35e/items/sample_item.json',
    entryId: 'sample_item',
    classification: 'prose-only',
    confidence: 'high',
    remediation: 'json-only',
    code: 'prose_only_entry',
    message: 'Sample finding for gate calibration.',
    ...overrides
  };
}

function makeSampleDrift(overrides: Partial<CampaignDriftEntry> = {}): CampaignDriftEntry {
  return {
    id: 'tier_a|dnd35e|items.json|sample_item',
    tier: 'tier_a_rule_shadow',
    filename: 'items.json',
    rulesetGroup: 'dnd35e',
    campaignsCompared: ['dnd35e-crypt', 'realms-of-shroudgarde'],
    entryId: 'sample_item',
    code: 'shared_entry_mechanical_drift',
    summary: 'Sample mechanical drift.',
    ...overrides
  };
}

describe('Milestone 235 — Content-Parity Scanner & Baseline Report', () => {
  const audit = runContentParityAudit(REPO_ROOT);

  test('scans all 21 D&D 3.5e subdirectories, 12 top-level files (2,245 JSON files), and all 5 campaigns', () => {
    expect(audit.baseline.schemaVersion).toBe(1);
    expect(audit.baseline.rulesetDirCount).toBe(21);
    expect(audit.baseline.rulesetTopLevelCount).toBe(12);
    expect(audit.baseline.rulesetFilesScanned).toBe(2245);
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
    if (committedMd !== md1) {
      throw new Error(
        'docs/dnd35e/CONTENT_PARITY_REPORT.md is stale — run `bun scripts/audit-content-parity.ts` to refresh baseline docs.'
      );
    }
    if (committedJson !== json1) {
      throw new Error(
        'docs/dnd35e/content_parity_baseline.json is stale — run `bun scripts/audit-content-parity.ts` to refresh baseline docs.'
      );
    }
  });

  test('shared protocol_tag_validator SPOC validates canonical tags and rejects invalid ones', () => {
    expect(validateCoreProtocolTag('trait:darkvision', 'ctx')).toBeUndefined();
    expect(validateCoreProtocolTag('trait:totally_bogus_trait', 'ctx')).toContain('unregistered trait tag');
    expect(validateCoreProtocolTag('bypass:adamantine', 'ctx')).toBeUndefined();
    expect(validateCoreProtocolTag('bypass:unobtainium', 'ctx')).toContain('unregistered DR bypass tag');
  });
});

describe('Milestone 252 — Permanent Content-Parity Gate & Allowlist', () => {
  test('live repository passes the permanent gate with 0 blocking findings, 56 allowlisted, 0 stale', () => {
    const audit = runContentParityAudit(REPO_ROOT);
    expect(audit.gate.passed).toBe(true);
    expect(audit.gate.schemaErrors).toEqual([]);
    expect(audit.gate.duplicateAllowlistKeys).toEqual([]);
    expect(audit.gate.disallowedAllowlistMatches).toEqual([]);
    expect(audit.gate.staleAllowlistEntries).toEqual([]);
    expect(audit.gate.blockingFindings).toEqual([]);
    expect(audit.gate.blockingDrift).toEqual([]);
    expect(audit.gate.allowlistedFindings.length).toBe(56);
    expect(audit.baseline.allowlistedFindingsCount).toBe(56);
    expect(audit.baseline.blockingFindingsCount).toBe(0);
    expect(audit.baseline.blockingCampaignDriftCount).toBe(0);

    const cliProc = Bun.spawnSync(['bun', 'scripts/audit-content-parity.ts', '--check'], {
      cwd: REPO_ROOT,
      stdout: 'pipe',
      stderr: 'pipe'
    });
    expect(cliProc.exitCode).toBe(0);
    expect(cliProc.stdout.toString()).toContain('[OK] Content parity gate passed');
  });

  test('fails fast on unallowlisted prose-only finding and allows it only when explicitly listed', () => {
    const finding = makeSampleFinding();
    const emptyAllowlist: ParityAllowlist = { schemaVersion: 1, entries: [] };
    const failed = evaluateParityGate({ findings: [finding], campaignDrift: [] }, { allowlist: emptyAllowlist, schemaErrors: [] });
    expect(failed.passed).toBe(false);
    expect(failed.blockingFindings).toEqual([finding]);

    const key = buildParityAllowlistKey(finding);
    const listedAllowlist: ParityAllowlist = {
      schemaVersion: 1,
      entries: [
        {
          key,
          category: 'deferred-mechanic',
          rationale: 'Intentionally deferred for calibration unit test.',
          targetMilestone: 'M256'
        }
      ]
    };
    const passed = evaluateParityGate({ findings: [finding], campaignDrift: [] }, { allowlist: listedAllowlist, schemaErrors: [] });
    expect(passed.passed).toBe(true);
    expect(passed.allowlistedFindings.length).toBe(1);
    expect(passed.blockingFindings).toEqual([]);
  });

  test('never permits allowlisting tag-or-schema-mismatch or missing-reference findings', () => {
    const deadTag = makeSampleFinding({
      classification: 'tag-or-schema-mismatch',
      code: 'dead_tag_no_src_consumer'
    });
    const missingRef = makeSampleFinding({
      id: 'M236|deities|sample_deity|missing_domain_ref:bogus',
      milestone: 'M236',
      registry: 'deities',
      entryId: 'sample_deity',
      classification: 'missing-reference',
      code: 'missing_domain_ref'
    });
    const allowlist: ParityAllowlist = {
      schemaVersion: 1,
      entries: [
        { key: buildParityAllowlistKey(deadTag), category: 'deferred-mechanic', rationale: 'Attempted disallowed bypass for dead tag.' },
        { key: buildParityAllowlistKey(missingRef), category: 'deferred-mechanic', rationale: 'Attempted disallowed bypass for missing ref.' }
      ]
    };
    const res = evaluateParityGate({ findings: [deadTag, missingRef], campaignDrift: [] }, { allowlist, schemaErrors: [] });
    expect(res.passed).toBe(false);
    expect(res.disallowedAllowlistMatches.length).toBe(2);
    expect(res.blockingFindings.length).toBe(2);
    expect(res.allowlistedFindings).toEqual([]);
  });

  test('fails on Tier A / Tier C drift while ignoring informational Tier B policy divergence', () => {
    const empty = { allowlist: { schemaVersion: 1 as const, entries: [] }, schemaErrors: [] };
    const tierB = makeSampleDrift({ id: 'tier_b|dnd35e|rules.json', tier: 'tier_b_policy', code: 'policy_keyset_divergence' });
    expect(evaluateParityGate({ findings: [], campaignDrift: [tierB] }, empty).passed).toBe(true);

    const tierA = makeSampleDrift({ tier: 'tier_a_rule_shadow' });
    const tierC = makeSampleDrift({ id: 'tier_c|dnd35e-crypt|fields.json|f1', tier: 'tier_c_content_ref', code: 'dangling_field_status_ref' });
    const failed = evaluateParityGate({ findings: [], campaignDrift: [tierA, tierB, tierC] }, empty);
    expect(failed.passed).toBe(false);
    expect(failed.blockingDrift.length).toBe(2);
  });

  test('fails on stale allowlist entries, duplicate keys, missing file, and invalid JSON schema', () => {
    const matchedFinding = makeSampleFinding({
      registry: 'classes',
      entryId: 'foo',
      subKey: 'bar',
      code: 'prose_only_feature',
      classification: 'prose-only'
    });
    const allowlistWithStaleAndDup: ParityAllowlist = {
      schemaVersion: 1,
      entries: [
        { key: 'classes/foo.bar#prose_only_feature', category: 'deferred-mechanic', rationale: 'Matches active finding; duplicated below.', targetMilestone: 'M256' },
        { key: 'classes/foo.bar#prose_only_feature', category: 'deferred-mechanic', rationale: 'Duplicate entry must fail gate.', targetMilestone: 'M256' },
        { key: 'classes/foo.stale#prose_only_feature', category: 'deferred-mechanic', rationale: 'Already wired elsewhere so now stale.', targetMilestone: 'M256' },
        { key: 'classes/foo.stale#prose_only_feature', category: 'deferred-mechanic', rationale: 'Duplicate unmatched entry must only appear once in staleAllowlistEntries.', targetMilestone: 'M256' }
      ]
    };
    const res = evaluateParityGate({ findings: [matchedFinding], campaignDrift: [] }, { allowlist: allowlistWithStaleAndDup, schemaErrors: [] });
    expect(res.passed).toBe(false);
    expect(res.staleAllowlistEntries.map((e) => e.key)).toEqual(['classes/foo.stale#prose_only_feature']);
    expect(res.duplicateAllowlistKeys).toEqual(['classes/foo.bar#prose_only_feature', 'classes/foo.stale#prose_only_feature']);

    const tmpRoot = mkdtempSync(join(tmpdir(), 'parity-allowlist-test-'));
    try {
      const missing = loadParityAllowlist(tmpRoot);
      expect(missing.schemaErrors.length).toBe(1);

      const badDir = join(tmpRoot, 'docs', 'dnd35e');
      mkdirSync(badDir, { recursive: true });
      writeFileSync(join(badDir, 'content_parity_allowlist.json'), JSON.stringify({ schemaVersion: 1, entries: [{ key: 'x', category: 'bad', rationale: 'short' }] }), 'utf-8');
      const invalid = loadParityAllowlist(tmpRoot);
      expect(invalid.schemaErrors.length).toBeGreaterThan(0);

      writeFileSync(
        join(badDir, 'content_parity_allowlist.json'),
        JSON.stringify({
          schemaVersion: 1,
          entries: [{ key: 'classes/foo.bar#prose_only_feature', category: 'deferred-mechanic', rationale: 'Missing targetMilestone must fail schema validation.' }]
        }),
        'utf-8'
      );
      const missingTarget = loadParityAllowlist(tmpRoot);
      expect(missingTarget.schemaErrors.some((e) => e.includes('targetMilestone'))).toBe(true);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('fails closed with system_content_schema_invalid when DnD35SystemContentSchema fails parsing', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'parity-schema-fail-'));
    try {
      const rulesetRoot = join(tmpRoot, 'public', 'data', 'rulesets', 'dnd35e');
      const domainsDir = join(rulesetRoot, 'domains');
      mkdirSync(domainsDir, { recursive: true });
      writeFileSync(
        join(domainsDir, 'air.json'),
        JSON.stringify({ air: { id: 'air', wrongField: 123 } }),
        'utf-8'
      );
      const srcIndex = buildSrcConsumerIndex(REPO_ROOT);
      const scan = scanDnD35eRuleset(tmpRoot, srcIndex);
      const schemaFailures = scan.findings.filter((f) => f.code === 'system_content_schema_invalid');
      expect(schemaFailures.length).toBeGreaterThan(0);
      expect(schemaFailures[0]?.classification).toBe('tag-or-schema-mismatch');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
