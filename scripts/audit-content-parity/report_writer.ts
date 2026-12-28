/**
 * @file Deterministic Markdown and baseline JSON renderers for Milestone 235
 * (`docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json`).
 * Emits zero volatile timestamps so consecutive runs produce byte-identical output.
 */

import {
  PARITY_CLASSIFICATIONS,
  PARITY_MILESTONE_IDS,
  PARITY_MILESTONE_TITLES,
  PARITY_REMEDIATION_KINDS,
  type CampaignDriftEntry,
  type ParityAuditResult,
  type ParityBaselineJson,
  type ParityFinding,
  type ParityRemediationKind
} from './types.ts';

const REMEDIATION_LABELS: Readonly<Record<ParityRemediationKind, string>> = {
  'engine-primitive-gap': 'Engine Primitive Gaps',
  'schema-or-tag-alignment': 'Schema & Tag Alignment',
  'json-only': 'Pure JSON Fixes',
  'cross-campaign-drift': 'Cross-Campaign Drift',
  'manual-review': 'Manual Review / ID-Wired Verification'
};

function escapeCell(raw: string): string {
  return raw.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function renderFindingsTable(findings: ReadonlyArray<ParityFinding>): string[] {
  const lines: string[] = [
    '| Entry | Classification | Confidence | Code | Details |',
    '| --- | --- | --- | --- | --- |'
  ];
  for (const f of findings) {
    const target = f.subKey ? `\`${f.registry}/${f.entryId}.${f.subKey}\`` : `\`${f.registry}/${f.entryId}\``;
    const msg = f.evidence ? `${escapeCell(f.message)} *(evidence: \`${escapeCell(f.evidence.slice(0, 80))}\`)*` : escapeCell(f.message);
    lines.push(`| ${target} | \`${f.classification}\` | \`${f.confidence}\` | \`${f.code}\` | ${msg} |`);
  }
  return lines;
}

function renderDriftTable(entries: ReadonlyArray<CampaignDriftEntry>): string[] {
  if (entries.length === 0) {
    return ['_None detected._'];
  }
  const lines: string[] = [
    '| Ruleset Group | File | Entry | Code | Summary |',
    '| --- | --- | --- | --- | --- |'
  ];
  for (const e of entries) {
    const entryLabel = e.entryId ? `\`${e.entryId}\`` : '_(file)_';
    lines.push(
      `| \`${e.rulesetGroup}\` | \`${e.filename}\` | ${entryLabel} | \`${e.code}\` | ${escapeCell(e.summary)} |`
    );
  }
  return lines;
}

/**
 * Renders the human-readable deterministic Markdown backlog report (`CONTENT_PARITY_REPORT.md`).
 *
 * @param result Full parity audit output.
 * @returns Deterministic Markdown document string with trailing newline.
 */
export function renderParityMarkdown(result: ParityAuditResult): string {
  const { baseline, campaigns } = result;
  const lines: string[] = [];

  lines.push('# D&D 3.5e Content-Parity Baseline Report (Milestone 235)');
  lines.push('');
  lines.push(
    '> Generated deterministically by `bun scripts/audit-content-parity.ts`. Companion machine-readable baseline: `docs/dnd35e/content_parity_baseline.json`.'
  );
  lines.push('');

  // 1. Executive Summary
  lines.push('## 1. Executive Summary');
  lines.push('');
  lines.push(
    `- **Ruleset files scanned:** **${baseline.rulesetFilesScanned}** JSON files across **${baseline.rulesetDirCount}** subdirectories + **${baseline.rulesetTopLevelCount}** top-level files (\`public/data/rulesets/dnd35e/\`).`
  );
  lines.push(`- **Units evaluated:** **${baseline.unitsEvaluated}** (class \`featureDetails\` entries scored individually).`);
  lines.push(
    `- **Actionable findings (raw):** **${baseline.findings.length}** (**${baseline.allowlistedFindingsCount}** allowlisted deferred/narrative, **${baseline.blockingFindingsCount}** unallowlisted blocking)`
  );
  lines.push(
    `- **Campaigns scanned:** **${baseline.campaignsScanned.length}** (${baseline.campaignsScanned.map((c) => `\`${c}\``).join(', ')}) — **${baseline.campaignDrift.length}** drift records across Tiers A–C (**${baseline.blockingCampaignDriftCount}** blocking Tier A + Tier C).`
  );
  lines.push('');

  lines.push('### Classification Totals (Unit-Level)');
  lines.push('');
  lines.push('| Classification | Units |');
  lines.push('| --- | ---: |');
  for (const cls of PARITY_CLASSIFICATIONS) {
    lines.push(`| \`${cls}\` | ${baseline.totalsByClassification[cls]} |`);
  }
  lines.push('');

  lines.push('### Actionable Findings by Remediation Triage');
  lines.push('');
  lines.push('| Remediation Triage | Findings |');
  lines.push('| --- | ---: |');
  for (const rem of PARITY_REMEDIATION_KINDS) {
    lines.push(`| ${REMEDIATION_LABELS[rem]} (\`${rem}\`) | ${baseline.totalsByRemediation[rem]} |`);
  }
  lines.push('');

  // 2. Registry Coverage Breakdown
  lines.push('## 2. Ruleset Registry Coverage (`public/data/rulesets/dnd35e/`)');
  lines.push('');
  lines.push(
    '| Registry / File | Files | Units | `wired` | `prose-only` | `tag-or-schema-mismatch` | `missing-reference` | `intentionally-narrative` |'
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of baseline.registrySummaries) {
    const c = r.countsByClassification;
    lines.push(
      `| \`${r.registry}\` | ${r.fileCount} | ${r.unitsScanned} | ${c.wired} | ${c['prose-only']} | ${c['tag-or-schema-mismatch']} | ${c['missing-reference']} | ${c['intentionally-narrative']} |`
    );
  }
  lines.push('');

  // 3. Milestone Summary Table
  lines.push('## 3. Phase 65 Milestone Backlog Overview (`M236`–`M251`)');
  lines.push('');
  lines.push(
    '| Milestone | Scope | Total Findings | Engine Gaps | Schema / Tags | Pure JSON | Manual Review |'
  );
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const mId of PARITY_MILESTONE_IDS) {
    const mFindings = baseline.findings.filter((f) => f.milestone === mId);
    const countRem = (kind: ParityRemediationKind): number => mFindings.filter((f) => f.remediation === kind).length;
    lines.push(
      `| **${mId}** | ${PARITY_MILESTONE_TITLES[mId]} | ${mFindings.length} | ${countRem('engine-primitive-gap')} | ${countRem('schema-or-tag-alignment')} | ${countRem('json-only')} | ${countRem('manual-review')} |`
    );
  }
  lines.push('');

  // 4. Grouped Backlog by Milestone
  lines.push('## 4. Prioritized Backlog by Milestone (`M236`–`M251`)');
  lines.push('');
  for (const mId of PARITY_MILESTONE_IDS) {
    const mFindings = baseline.findings.filter((f) => f.milestone === mId);
    lines.push(`### ${mId} — ${PARITY_MILESTONE_TITLES[mId]} (${mFindings.length} findings)`);
    lines.push('');
    if (mFindings.length === 0) {
      lines.push('_0 automated findings — perform manual SRD spot-check during milestone audit._');
      lines.push('');
      continue;
    }

    const triageOrder: ReadonlyArray<ParityRemediationKind> = [
      'engine-primitive-gap',
      'schema-or-tag-alignment',
      'json-only',
      'manual-review'
    ];
    for (const rem of triageOrder) {
      const bucket = mFindings.filter((f) => f.remediation === rem);
      if (bucket.length === 0) continue;
      lines.push(`#### ${REMEDIATION_LABELS[rem]} (${bucket.length})`);
      lines.push('');
      if (bucket.length > 25) {
        lines.push(`<details><summary>Show all ${bucket.length} ${REMEDIATION_LABELS[rem].toLowerCase()} findings</summary>`);
        lines.push('');
        lines.push(...renderFindingsTable(bucket));
        lines.push('');
        lines.push('</details>');
      } else {
        lines.push(...renderFindingsTable(bucket));
      }
      lines.push('');
    }
  }

  // 5. Cross-Campaign Drift Diff
  lines.push('## 5. Cross-Campaign Drift Diff (All 5 Campaigns — M251)');
  lines.push('');
  lines.push('### Campaign Inventory');
  lines.push('');
  lines.push('| Campaign | `rulesetId` | Top-Level JSON Files | Has `conditions/` Dir |');
  lines.push('| --- | --- | ---: | --- |');
  for (const c of campaigns) {
    lines.push(`| \`${c.campaignId}\` | \`${c.rulesetId}\` | ${c.jsonFileCount} | ${c.hasConditionsDir ? 'yes' : 'no'} |`);
  }
  lines.push('');

  const tierA = baseline.campaignDrift.filter((d) => d.tier === 'tier_a_rule_shadow');
  const tierB = baseline.campaignDrift.filter((d) => d.tier === 'tier_b_policy');
  const tierC = baseline.campaignDrift.filter((d) => d.tier === 'tier_c_content_ref');

  lines.push(`### Tier A — Rule-Bearing Shadow-Copy Mechanical Drift (${tierA.length})`);
  lines.push('');
  lines.push(
    '_Compares mechanical fields (ignoring cosmetic `fg`/`bg`/`spriteId`/`description`/`message`) across campaigns sharing the same `rulesetId`, plus `dnd35e` campaign shadow copies vs. `public/data/rulesets/dnd35e/{status,effects,items}.json`._'
  );
  lines.push('');
  lines.push(...renderDriftTable(tierA));
  lines.push('');

  lines.push(`### Tier B — World & Simulation Policy Key-Set Divergence (${tierB.length})`);
  lines.push('');
  lines.push(...renderDriftTable(tierB));
  lines.push('');

  lines.push(`### Tier C — Campaign Content Dangling References (${tierC.length})`);
  lines.push('');
  lines.push(...renderDriftTable(tierC));
  lines.push('');

  // 6. Explicit Allowlist Summary (M252)
  lines.push('## 6. Explicit Allowlist Summary (`M252`)');
  lines.push('');
  lines.push(
    '> Authoritative allowlist file: `docs/dnd35e/content_parity_allowlist.json` (enforced by `bun run lint:parity`). Only `prose-only` entries may be allowlisted; stale entries fail verification immediately.'
  );
  lines.push('');
  if (result.gate.allowlistedFindings.length === 0) {
    lines.push('_No allowlisted findings active._');
    lines.push('');
  } else {
    const byTarget = new Map<string, number>();
    for (const match of result.gate.allowlistedFindings) {
      const target = match.entry.targetMilestone ?? 'unassigned';
      byTarget.set(target, (byTarget.get(target) ?? 0) + 1);
    }
    lines.push('| Target Milestone | Allowlisted Deferred Entries |');
    lines.push('| --- | ---: |');
    for (const [target, count] of Array.from(byTarget.entries()).sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`| \`${target}\` | ${count} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Renders the compact deterministic baseline JSON (`content_parity_baseline.json`).
 *
 * @param baseline Structured baseline payload.
 * @returns Pretty-printed JSON string with trailing newline.
 */
export function renderParityBaselineJson(baseline: ParityBaselineJson): string {
  return `${JSON.stringify(baseline, null, 2)}\n`;
}
