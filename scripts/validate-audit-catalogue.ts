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
import { isRecord, readJsonLines } from './validate-audit-catalogue/jsonl.ts';
import { AUDIT_ROOT, REPOSITORY_ROOT } from './validate-audit-catalogue/paths.ts';

function readAuditManifest(): Record<string, unknown> {
  const parsed = JSON.parse(readFileSync(join(AUDIT_ROOT, 'inventory.json'), 'utf8')) as unknown;
  if (!isRecord(parsed)) throw new Error('audit manifest does not contain a runtime fingerprint');
  return parsed;
}

function main(): void {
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
  const entryIds = new Set<string>();
  let totalRows = 0;

  for (const domain of DOMAIN_IDS) {
    const rows = readJsonLines(join(AUDIT_ROOT, `${domain}.jsonl`));
    totalRows += rows.length;
    rows.forEach((row, index): void => {
      const rowErrors = validateSourceEntry(row, domain, globalRuntimeFingerprint, knownRuntimeFingerprints, gapIds);
      for (const error of rowErrors) errors.push(`${domain}.jsonl[${index}]: ${error}`);
      if (isRecord(row) && typeof row['entryId'] === 'string') {
        if (entryIds.has(row['entryId'])) errors.push(`duplicate entryId: ${row['entryId']}`);
        entryIds.add(row['entryId']);
      }
    });
  }

  errors.push(...validateCampaignActorEvidence(entryIds));
  errors.push(...validateReverseGaps(globalRuntimeFingerprint));

  const manifestTotal = typeof manifest['totalCanonicalEntries'] === 'number' ? manifest['totalCanonicalEntries'] : -1;
  if (manifestTotal !== totalRows)
    errors.push(`inventory manifest entry total ${manifestTotal} does not match ledger rows ${totalRows}`);

  if (errors.length > 0) {
    console.error(`Audit catalogue validation failed with ${errors.length} error(s):`);
    for (const error of errors.slice(0, 100)) console.error(`- ${error}`);
    process.exit(1);
  }

  console.log(`Audit catalogue validated: ${totalRows} domain entries, ${entryIds.size} unique IDs`);
  console.log(`Primitive families: ${primitiveLedger.primitiveFamilyIds.size}`);
  console.log(`Primitive gaps: ${gapIds.size}`);
  console.log(`Known primitive fingerprints: ${knownRuntimeFingerprints.size}`);
  console.log(`Reverse game-only artifacts: ${readJsonLines(join(AUDIT_ROOT, 'reverse-gaps.jsonl')).length}`);
  console.log(
    `Campaign actor evidence records: ${readJsonLines(join(AUDIT_ROOT, 'campaign-actor-evidence.jsonl')).length}`
  );
}

main();
