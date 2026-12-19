#!/usr/bin/env bun
/**
 * Validates the deterministic D&D 3.5e corpus catalogue audit workspace.
 *
 * This validates audit facts (schema, counts, lineage, constraints). It does not
 * validate game behavior or promote catalogue rows to publication.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectDomainEntryIds, validatePrimitiveLedgers } from './validate-audit-catalogue/primitive_records.ts';
import { DOMAIN_IDS, validateSourceEntry } from './validate-audit-catalogue/domain_entries.ts';
import { validateCampaignActorEvidence } from './validate-audit-catalogue/campaign_actor_records.ts';
import { validateReverseGaps } from './validate-audit-catalogue/reverse_gap_records.ts';
import { validateFreshnessGate } from './validate-audit-catalogue/freshness_gate.ts';
import { isRecord, readJsonLines } from './validate-audit-catalogue/jsonl.ts';
import { AUDIT_ROOT, REPOSITORY_ROOT } from './validate-audit-catalogue/paths.ts';

function readAuditManifest(): Record<string, unknown> {
  const parsed = JSON.parse(readFileSync(join(AUDIT_ROOT, 'inventory.json'), 'utf8')) as unknown;
  if (!isRecord(parsed)) throw new Error('audit manifest does not contain a runtime fingerprint');
  return parsed;
}

function main(): void {
  const allowPending = process.argv.includes('--allow-pending');
  const errors: string[] = [];
  const manifest = readAuditManifest();
  const runtimeFingerprint = manifest['runtimeFingerprint'];
  if (typeof runtimeFingerprint !== 'string') throw new Error('audit manifest does not contain a runtime fingerprint');
  const globalRuntimeFingerprint = runtimeFingerprint;

  const domainEntryIds = collectDomainEntryIds(AUDIT_ROOT, DOMAIN_IDS);
  const primitiveLedger = validatePrimitiveLedgers(AUDIT_ROOT, REPOSITORY_ROOT, domainEntryIds);
  errors.push(...primitiveLedger.errors);
  const knownRuntimeFingerprints = primitiveLedger.knownRuntimeFingerprints;
  const gapIds = primitiveLedger.gapIds;
  const openGapIds = primitiveLedger.openGapIds;
  const entryIds = new Set<string>();
  let totalRows = 0;
  let completeRows = 0;
  let pendingRows = 0;
  let legacyUnverifiedRows = 0;

  for (const domain of DOMAIN_IDS) {
    const rows = readJsonLines(join(AUDIT_ROOT, `${domain}.jsonl`));
    totalRows += rows.length;
    rows.forEach((row, index): void => {
      const rowErrors = validateSourceEntry(
        row,
        domain,
        globalRuntimeFingerprint,
        knownRuntimeFingerprints,
        gapIds,
        openGapIds
      );
      for (const error of rowErrors) errors.push(`${domain}.jsonl[${index}]: ${error}`);
      if (isRecord(row)) {
        if (row['reviewStatus'] === 'complete') completeRows += 1;
        if (row['reviewStatus'] === 'pending' || row['readiness'] === 'not-reviewed') pendingRows += 1;
        if (row['reviewStatus'] === 'legacy-unverified') legacyUnverifiedRows += 1;
        if (typeof row['entryId'] === 'string') {
          if (entryIds.has(row['entryId'])) errors.push(`duplicate entryId: ${row['entryId']}`);
          entryIds.add(row['entryId']);
        }
      }
    });
  }

  if (!allowPending && pendingRows > 0) {
    errors.push(`${pendingRows} domain row(s) are pending/not-reviewed (pass --allow-pending only during initial intake)`);
  }
  if (!allowPending && legacyUnverifiedRows > 0) {
    errors.push(
      `${legacyUnverifiedRows} domain row(s) are legacy-unverified due to runtime drift (re-verify or refresh lineage)`
    );
  }

  errors.push(...validateCampaignActorEvidence(entryIds));
  errors.push(...validateReverseGaps(globalRuntimeFingerprint));
  errors.push(...validateFreshnessGate());

  const manifestTotal = typeof manifest['totalCanonicalEntries'] === 'number' ? manifest['totalCanonicalEntries'] : -1;
  if (manifestTotal !== totalRows)
    errors.push(`inventory manifest entry total ${manifestTotal} does not match ledger rows ${totalRows}`);

  if (errors.length > 0) {
    console.error(`Audit catalogue validation failed with ${errors.length} error(s):`);
    for (const error of errors.slice(0, 100)) console.error(`- ${error}`);
    if (errors.length > 100) {
      const categories = new Map<string, number>();
      for (const error of errors) {
        const key = error
          .replace(/\[\d+\]:/, ':')
          .split(':')
          .slice(0, 2)
          .join(':');
        categories.set(key, (categories.get(key) ?? 0) + 1);
      }
      console.error(`- ... and ${errors.length - 100} more error(s), summarized by owner:`);
      for (const [category, count] of [...categories.entries()].sort((left, right) => right[1] - left[1]))
        console.error(`  ${count}x ${category}`);
    }
    process.exit(1);
  }

  console.log(`Audit catalogue validated: ${totalRows} domain entries, ${entryIds.size} unique IDs`);
  console.log(`Review status: ${completeRows} complete, ${pendingRows} pending, ${legacyUnverifiedRows} legacy-unverified`);
  console.log(`Primitive families: ${primitiveLedger.primitiveFamilyIds.size}`);
  console.log(`Primitive gaps: ${gapIds.size} total (${primitiveLedger.openGapIds.size} open, ${gapIds.size - primitiveLedger.openGapIds.size} closed)`);
  console.log(`Known primitive fingerprints: ${knownRuntimeFingerprints.size}`);
  console.log(`Reverse game-only artifacts: ${readJsonLines(join(AUDIT_ROOT, 'reverse-gaps.jsonl')).length}`);
  console.log(
    `Campaign actor evidence records: ${readJsonLines(join(AUDIT_ROOT, 'campaign-actor-evidence.jsonl')).length}`
  );
}

main();
