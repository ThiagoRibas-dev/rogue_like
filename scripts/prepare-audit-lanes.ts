#!/usr/bin/env bun
/**
 * CLI tool to generate deterministic `.staging/` audit lanes, emit the
 * M214-M217 runtime absorption digest, and refresh completed-row lineage.
 *
 * Usage:
 *   bun run scripts/prepare-audit-lanes.ts              # emit digest + pending lane slices
 *   bun run scripts/prepare-audit-lanes.ts --refresh    # refresh complete-row lineage + emit digest + lanes
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AUDIT_ROOT,
  auditRegistryAnchors,
  computeGlobalRuntimeFingerprint,
  detectChangedPrimitiveFamilies,
  LANES_ROOT,
  loadPrimitiveFamilyMap,
  refreshCompletedRowLineage,
  STAGING_ROOT
} from './audit-dnd35e-corpus/lane_generator.ts';
import type { SubLaneDescriptor } from './audit-dnd35e-corpus/lane_generator.ts';
import type { AuditDomainId, AuditSourceEntry } from './audit-dnd35e-corpus/types.ts';

const DOMAIN_ORDER: readonly AuditDomainId[] = [
  'classes',
  'spells',
  'feats',
  'items',
  'psionics',
  'monsters',
  'races',
  'deities',
  'rules'
];

const MAJOR_BLOCK_SIZE = 200;
const SUB_LANE_SIZE = 50;

function readDomainRows(domain: AuditDomainId): readonly AuditSourceEntry[] {
  const path = join(AUDIT_ROOT, `${domain}.jsonl`);
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, 'utf8').trim();
  if (raw.length === 0) return [];
  return raw.split('\n').map((line) => JSON.parse(line) as AuditSourceEntry);
}

function writeJsonLines(path: string, rows: readonly unknown[]): void {
  const content = rows.map((row) => JSON.stringify(row)).join('\n');
  writeFileSync(path, content.length > 0 ? `${content}\n` : '', 'utf8');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function findNextSubLaneGlobalIndex(domain: AuditDomainId): number {
  const patchesDir = join(AUDIT_ROOT, 'lane-patches');
  if (!existsSync(patchesDir)) return 0;
  const files = readdirSync(patchesDir);
  const pattern = new RegExp(`^${domain}-f(\\d{2})-(\\d{2})\\.jsonl$`);
  let maxGlobal = -1;
  for (const f of files) {
    const match = f.match(pattern);
    if (match) {
      const major = parseInt(match[1]!, 10);
      const sub = parseInt(match[2]!, 10);
      const globalIdx = (major - 1) * 4 + (sub - 1);
      if (globalIdx > maxGlobal) maxGlobal = globalIdx;
    }
  }
  return maxGlobal + 1;
}

/** Partition pending rows of a domain into 200-row blocks (`f01..fNN`) and 50-row sub-lanes (`-01..-04`). */
function emitDomainPendingLanes(
  domain: AuditDomainId,
  pendingRows: readonly AuditSourceEntry[]
): readonly SubLaneDescriptor[] {
  const descriptors: SubLaneDescriptor[] = [];
  const startGlobalSubLane = findNextSubLaneGlobalIndex(domain);

  for (let offset = 0; offset < pendingRows.length; offset += SUB_LANE_SIZE) {
    const globalSubIdx = startGlobalSubLane + Math.floor(offset / SUB_LANE_SIZE);
    const majorIndex = 1 + Math.floor(globalSubIdx / 4);
    const subIndex = 1 + (globalSubIdx % 4);
    const subRows = pendingRows.slice(offset, offset + SUB_LANE_SIZE);
    if (subRows.length === 0) continue;

    const laneId = `${domain}-f${pad2(majorIndex)}-${pad2(subIndex)}`;
    const inputRelPath = `.staging/lanes/${laneId}.input.jsonl`;
    const patchRelPath = `docs/dnd35e/corpus/catalogue/audit/lane-patches/${laneId}.jsonl`;
    writeJsonLines(join(LANES_ROOT, `${laneId}.input.jsonl`), subRows);

    descriptors.push({
      laneId,
      domain,
      rowCount: subRows.length,
      firstEntryId: subRows[0]!.entryId,
      lastEntryId: subRows[subRows.length - 1]!.entryId,
      inputPath: inputRelPath,
      patchPath: patchRelPath
    });
  }
  return descriptors;
}

function writeFirstReviewBrief(globalFp: string, totalLanes: number, totalPendingRows: number): void {
  const lines: readonly string[] = [
    '# D&D 3.5e Corpus Audit — First-Review Sub-Lane Brief',
    '',
    `- **Live Global Runtime Fingerprint:** \`${globalFp}\``,
    `- **Total Pending Rows Queued:** \`${totalPendingRows}\` across \`${totalLanes}\` sub-lanes (max 50 rows/lane)`,
    '- **Family Fingerprints Lookup:** `.staging/lanes/family-fingerprints.json`',
    '- **Baseline Test Evidence:** `.staging/test-results-m217.xml`',
    '',
    '## Required 9-Field Patch Contract (`AuditLanePatchRecord`)',
    'Every line in `docs/dnd35e/corpus/catalogue/audit/lane-patches/<lane-id>.jsonl` must be a JSON object with:',
    '1. `entryId`: exact canonical entry ID from `<lane-id>.input.jsonl`',
    '2. `mechanicFamilies`: array of registered family IDs from `primitives-console.jsonl` / `primitives-cartridge.jsonl`',
    '3. `readiness`: one of `verified-implemented`, `declared-only`, `partial-with-gaps`, `authorable-now`, `cartridge-primitive-missing`, `console-primitive-missing`, `cross-tier-blocked`, `source-blocked`',
    '4. `reviewedSourceBlob`: exact `sourceBlob` from the input row',
    '5. `reviewedRuntimeFingerprint`: sorted comma-joined `runtimeFingerprint` values of `mechanicFamilies` (or global fingerprint if `mechanicFamilies` is empty)',
    '6. `primitiveGapIds`: registered `console:*` / `cartridge:*` gap IDs (required when readiness is `partial-with-gaps`, `cartridge-primitive-missing`, `console-primitive-missing`, or `cross-tier-blocked`)',
    '7. `evidence`: non-empty array of concrete source-to-runtime parity notes',
    '8. `confidence`: `high` | `medium` | `low`',
    '9. `reviewStatus`: `"complete"`',
    '',
    '## Applying & Validating a Lane Patch',
    '```bash',
    'bun run scripts/apply-audit-lane-patch.ts docs/dnd35e/corpus/catalogue/audit/<domain>.jsonl docs/dnd35e/corpus/catalogue/audit/lane-patches/<lane-id>.jsonl',
    'bun run scripts/validate-audit-catalogue.ts',
    '```'
  ];
  writeFileSync(join(LANES_ROOT, 'FIRST_REVIEW_BRIEF.md'), `${lines.join('\n')}\n`, 'utf8');
}

function main(): void {
  mkdirSync(STAGING_ROOT, { recursive: true });
  mkdirSync(LANES_ROOT, { recursive: true });

  const shouldRefresh = process.argv.includes('--refresh');
  if (shouldRefresh) {
    const refreshResult = refreshCompletedRowLineage();
    console.log(
      `Refreshed completed-row lineage (${refreshResult.updatedRowCount} rows updated; globalFp=${refreshResult.runtimeFingerprint}).`
    );
  }

  const globalFp = computeGlobalRuntimeFingerprint();
  const families = loadPrimitiveFamilyMap();
  const changedFamilies = detectChangedPrimitiveFamilies();
  const anchorDiagnostics = auditRegistryAnchors();

  const familyFpObj: Record<string, string> = {};
  for (const [id, row] of [...families.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    familyFpObj[id] = row.runtimeFingerprint;
  }
  writeFileSync(join(LANES_ROOT, 'family-fingerprints.json'), `${JSON.stringify(familyFpObj, null, 2)}\n`, 'utf8');

  const domainStats: string[] = [];
  const allDescriptors: SubLaneDescriptor[] = [];

  for (const domain of DOMAIN_ORDER) {
    const rows = readDomainRows(domain);
    const pending = rows.filter((r) => r.reviewStatus !== 'complete' || r.readiness === 'not-reviewed');
    const completeCount = rows.length - pending.length;
    domainStats.push(`| \`${domain}\` | ${rows.length} | ${completeCount} | ${pending.length} |`);

    if (pending.length > 0) {
      allDescriptors.push(...emitDomainPendingLanes(domain, pending));
    }
  }

  const totalPending = allDescriptors.reduce((acc, d) => acc + d.rowCount, 0);
  writeFileSync(
    join(LANES_ROOT, 'first-review-index.json'),
    `${JSON.stringify({ globalRuntimeFingerprint: globalFp, totalPending, lanes: allDescriptors }, null, 2)}\n`,
    'utf8'
  );
  writeFirstReviewBrief(globalFp, allDescriptors.length, totalPending);

  const digestLines: string[] = [
    '# M214–M217 Runtime Absorption & Pending Lane Digest',
    '',
    `- **Live Global Runtime Fingerprint:** \`${globalFp}\``,
    `- **Registered Primitive Families:** \`${families.size}\``,
    `- **Families with Stale Recorded Fingerprints:** \`${changedFamilies.length}\``,
    `- **Anchor Diagnostics (Missing Files / Moved Symbols):** \`${anchorDiagnostics.length}\``,
    `- **Generated Pending Sub-Lanes:** \`${allDescriptors.length}\` covering \`${totalPending}\` pending rows`,
    '',
    '## Domain Ledger Status',
    '| Domain | Total | Complete | Pending |',
    '| :--- | ---: | ---: | ---: |',
    ...domainStats,
    '',
    '## Anchor Diagnostics (`file#symbol` Verification)',
    ...(anchorDiagnostics.length === 0
      ? ['- All `spoc`, `runtimeEntryPoints`, `schemas`, and `existingSpocToExtend` anchors verified clean.']
      : anchorDiagnostics.map((d) => `- \`${d.ownerId}\` (\`${d.field}\`): \`${d.reference}\` -> **${d.reason}**`)),
    '',
    '## Primitive Families Changed vs. Recorded Ledger Fingerprints',
    ...(changedFamilies.length === 0
      ? ['- All 220 primitive family fingerprints match the current working tree.']
      : changedFamilies.map(
          (c) => `- \`${c.familyId}\` (${c.tier}): \`${c.recordedFingerprint.slice(0, 12)}...\` -> \`${c.liveFingerprint.slice(0, 12)}...\``
        ))
  ];
  writeFileSync(join(STAGING_ROOT, 'm214-m217-family-change-digest.md'), `${digestLines.join('\n')}\n`, 'utf8');

  console.log(
    `Generated ${allDescriptors.length} sub-lanes (${totalPending} pending rows), family-fingerprints.json, and m214-m217-family-change-digest.md in .staging/.`
  );
}

main();
