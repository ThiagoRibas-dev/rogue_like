/**
 * @file Milestone 235 / 252 CLI entry point: Automated D&D 3.5e Content-Parity Scanner, Baseline Report & Permanent CI Gate.
 *
 * Usage:
 *   bun scripts/audit-content-parity.ts             # Scan & write report MD + baseline JSON
 *   bun scripts/audit-content-parity.ts --no-write  # Read-only scan (prints summary only)
 *   bun scripts/audit-content-parity.ts --check     # Read-only CI gate (exits non-zero on unallowlisted findings, Tier A/C drift, or stale/invalid allowlist)
 *   bun scripts/audit-content-parity.ts --json      # Print baseline JSON to stdout
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildParityAllowlistKey,
  evaluateParityGate,
  loadParityAllowlist,
  PARITY_ALLOWLIST_REL_PATH,
  type ParityGateEvaluation
} from './audit-content-parity/allowlist.ts';
import { scanCampaignDrift } from './audit-content-parity/campaign_drift.ts';
import { renderParityBaselineJson, renderParityMarkdown } from './audit-content-parity/report_writer.ts';
import { scanDnD35eRuleset } from './audit-content-parity/ruleset_checks.ts';
import { buildSrcConsumerIndex } from './audit-content-parity/src_consumer_index.ts';
import {
  PARITY_MILESTONE_IDS,
  type ParityAuditResult,
  type ParityClassification,
  type ParityFinding,
  type ParityMilestoneId,
  type ParityRemediationKind
} from './audit-content-parity/types.ts';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT_ROOT = resolve(SCRIPT_DIR, '..');
const REPORT_MD_REL = join('docs', 'dnd35e', 'CONTENT_PARITY_REPORT.md');
const BASELINE_JSON_REL = join('docs', 'dnd35e', 'content_parity_baseline.json');

function sortFindingsDeterministically(findings: ReadonlyArray<ParityFinding>): ReadonlyArray<ParityFinding> {
  const deduped = new Map<string, ParityFinding>();
  for (const f of findings) {
    if (!deduped.has(f.id)) {
      deduped.set(f.id, f);
    }
  }
  return Array.from(deduped.values()).sort((a, b) => {
    if (a.milestone !== b.milestone) return a.milestone.localeCompare(b.milestone);
    if (a.remediation !== b.remediation) return a.remediation.localeCompare(b.remediation);
    if (a.registry !== b.registry) return a.registry.localeCompare(b.registry);
    if (a.entryId !== b.entryId) return a.entryId.localeCompare(b.entryId);
    const subA = a.subKey ?? '';
    const subB = b.subKey ?? '';
    if (subA !== subB) return subA.localeCompare(subB);
    return a.id.localeCompare(b.id);
  });
}

/**
 * Runs the complete read-only content-parity audit against on-disk ruleset and campaign files.
 *
 * @param projectRoot Optional repository root override (defaults to workspace root).
 * @returns Deterministic `ParityAuditResult` containing baseline JSON and campaign summaries.
 */
export function runContentParityAudit(projectRoot: string = DEFAULT_PROJECT_ROOT): ParityAuditResult {
  const srcIndex = buildSrcConsumerIndex(projectRoot);
  const rulesetScan = scanDnD35eRuleset(projectRoot, srcIndex);
  const driftScan = scanCampaignDrift(projectRoot, {
    baseStatusMap: rulesetScan.baseStatusMap,
    baseEffectsMap: rulesetScan.baseEffectsMap,
    baseItemsMap: rulesetScan.baseItemsMap,
    knownConditionAndStatusIds: rulesetScan.knownConditionAndStatusIds,
    knownItemIds: rulesetScan.knownItemIds,
    knownEffectIds: rulesetScan.knownEffectIds
  });

  const findings = sortFindingsDeterministically(rulesetScan.findings);
  const sortedDrift = [...driftScan.driftEntries].sort((a, b) => a.id.localeCompare(b.id));

  const totalsByClassification: Record<ParityClassification, number> = {
    wired: 0,
    'prose-only': 0,
    'tag-or-schema-mismatch': 0,
    'missing-reference': 0,
    'intentionally-narrative': 0
  };
  for (const reg of rulesetScan.registrySummaries) {
    totalsByClassification.wired += reg.countsByClassification.wired;
    totalsByClassification['prose-only'] += reg.countsByClassification['prose-only'];
    totalsByClassification['tag-or-schema-mismatch'] += reg.countsByClassification['tag-or-schema-mismatch'];
    totalsByClassification['missing-reference'] += reg.countsByClassification['missing-reference'];
    totalsByClassification['intentionally-narrative'] += reg.countsByClassification['intentionally-narrative'];
  }

  const totalsByMilestone = {} as Record<ParityMilestoneId, number>;
  for (const mId of PARITY_MILESTONE_IDS) {
    totalsByMilestone[mId] = 0;
  }
  const totalsByRemediation: Record<ParityRemediationKind, number> = {
    'json-only': 0,
    'engine-primitive-gap': 0,
    'schema-or-tag-alignment': 0,
    'cross-campaign-drift': 0,
    'manual-review': 0
  };
  for (const f of findings) {
    totalsByMilestone[f.milestone] += 1;
    totalsByRemediation[f.remediation] += 1;
  }

  const allowlistLoad = loadParityAllowlist(projectRoot);
  const gate = evaluateParityGate({ findings, campaignDrift: sortedDrift }, allowlistLoad);

  return {
    baseline: {
      schemaVersion: 1,
      rulesetFilesScanned: rulesetScan.rulesetFilesScanned,
      rulesetDirCount: rulesetScan.rulesetDirCount,
      rulesetTopLevelCount: rulesetScan.rulesetTopLevelCount,
      unitsEvaluated: rulesetScan.unitsEvaluated,
      campaignsScanned: driftScan.campaigns.map((c) => c.campaignId),
      totalsByClassification,
      totalsByMilestone,
      totalsByRemediation,
      allowlistedFindingsCount: gate.allowlistedFindings.length,
      blockingFindingsCount: gate.blockingFindings.length,
      blockingCampaignDriftCount: gate.blockingDrift.length,
      registrySummaries: rulesetScan.registrySummaries,
      findings,
      campaignDrift: sortedDrift
    },
    campaigns: driftScan.campaigns,
    gate
  };
}

function printGateFailures(gate: ParityGateEvaluation): void {
  console.error(`[ERROR] Content parity gate failed (${PARITY_ALLOWLIST_REL_PATH}):`);
  for (const err of gate.schemaErrors) {
    console.error(`  - [allowlist_schema] ${err}`);
  }
  for (const key of gate.duplicateAllowlistKeys) {
    console.error(`  - [allowlist_duplicate] Duplicate allowlist key "${key}".`);
  }
  for (const match of gate.disallowedAllowlistMatches) {
    console.error(
      `  - [allowlist_disallowed] "${match.entry.key}" (${match.finding.classification}) cannot be allowlisted — fix the underlying error.`
    );
  }
  for (const stale of gate.staleAllowlistEntries) {
    console.error(
      `  - [allowlist_stale] Stale allowlist entry "${stale.key}" no longer matches any finding — remove it from ${PARITY_ALLOWLIST_REL_PATH}.`
    );
  }
  for (const finding of gate.blockingFindings) {
    const key = buildParityAllowlistKey(finding);
    console.error(`  - [${finding.classification}] ${key}: ${finding.message} (${finding.file})`);
  }
  for (const drift of gate.blockingDrift) {
    console.error(`  - [${drift.tier}] ${drift.id}: ${drift.summary}`);
  }
}

function runCli(): void {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log(
      [
        'Usage: bun scripts/audit-content-parity.ts [options]',
        '  (default)     Scan ruleset + campaigns and write CONTENT_PARITY_REPORT.md + content_parity_baseline.json',
        '  --no-write    Read-only scan without updating docs/dnd35e/ files',
        '  --check       Read-only CI gate (exits non-zero on unallowlisted findings, Tier A/C drift, or stale/invalid allowlist)',
        '  --json        Print baseline JSON to stdout'
      ].join('\n')
    );
    return;
  }

  const isCheckMode = args.has('--check');
  const shouldWrite = !args.has('--no-write') && !isCheckMode;
  const result = runContentParityAudit(DEFAULT_PROJECT_ROOT);
  const md = renderParityMarkdown(result);
  const json = renderParityBaselineJson(result.baseline);

  if (shouldWrite) {
    const mdPath = join(DEFAULT_PROJECT_ROOT, REPORT_MD_REL);
    const jsonPath = join(DEFAULT_PROJECT_ROOT, BASELINE_JSON_REL);
    mkdirSync(dirname(mdPath), { recursive: true });
    writeFileSync(mdPath, md, 'utf-8');
    writeFileSync(jsonPath, json, 'utf-8');
  }

  if (args.has('--json')) {
    process.stdout.write(json);
    if (isCheckMode && !result.gate.passed) {
      process.exit(1);
    }
    return;
  }

  const b = result.baseline;
  console.log(
    `Content Parity Audit: ${b.rulesetFilesScanned} files (${b.rulesetDirCount} dirs + ${b.rulesetTopLevelCount} top-level), ${b.unitsEvaluated} units evaluated.`
  );
  console.log(
    `Classifications: wired=${b.totalsByClassification.wired}, prose-only=${b.totalsByClassification['prose-only']}, tag-or-schema=${b.totalsByClassification['tag-or-schema-mismatch']}, missing-ref=${b.totalsByClassification['missing-reference']}, narrative=${b.totalsByClassification['intentionally-narrative']}`
  );
  console.log(
    `Actionable findings: ${b.findings.length} (allowlisted=${b.allowlistedFindingsCount}, blocking=${b.blockingFindingsCount}) | Campaign drift: ${b.campaignDrift.length} (blocking Tier A/C=${b.blockingCampaignDriftCount})`
  );
  if (shouldWrite) {
    console.log(`Wrote ${REPORT_MD_REL} and ${BASELINE_JSON_REL}`);
  }
  if (isCheckMode) {
    if (!result.gate.passed) {
      printGateFailures(result.gate);
      process.exit(1);
    }
    console.log(
      `[OK] Content parity gate passed (0 blocking findings, 0 Tier A/C drift, ${b.allowlistedFindingsCount} allowlisted, 0 stale allowlist entries).`
    );
  }
}

const isDirectEntry =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  runCli();
}
