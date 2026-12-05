/**
 * Merges Console primitive-family partition JSONL files into the audit registry.
 *
 * Partition files are the work product of bounded Console primitive lanes. The
 * merged ledger is deterministic, sorted by family ID, and receives its runtime
 * fingerprint from the actual governing source files.
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { normalizePrimitiveFamilyFingerprint } from './audit-dnd35e-corpus/normalize_primitive_fingerprints.ts';
import { REPOSITORY_ROOT } from './audit-dnd35e-corpus/source_inventory.ts';

const PARTITION_ROOT = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus/catalogue/audit/console-primitives');
const OUTPUT_PATH = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus/catalogue/audit/primitives-console.jsonl');

const REQUIRED_FIELDS = [
  'familyId',
  'name',
  'tier',
  'supportStatus',
  'spoc',
  'schemas',
  'runtimeEntryPoints',
  'testEvidence',
  'knownLimits',
  'missingCapabilities',
  'reviewStatus'
] as const;

const STRING_ARRAY_FIELDS = [
  'spoc',
  'schemas',
  'runtimeEntryPoints',
  'testEvidence',
  'knownLimits',
  'missingCapabilities'
] as const;

const SUPPORT_STATUSES = ['complete', 'partial', 'missing'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function validatePartitionRow(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${label}: record must be an object`);

  for (const field of REQUIRED_FIELDS) {
    if (!(field in value)) throw new Error(`${label}: missing required field ${field}`);
  }
  for (const field of Object.keys(value)) {
    if (!REQUIRED_FIELDS.includes(field as (typeof REQUIRED_FIELDS)[number])) {
      throw new Error(`${label}: unexpected field ${field}`);
    }
  }

  for (const field of STRING_ARRAY_FIELDS) {
    if (!isStringArray(value[field])) throw new Error(`${label}: ${field} must be a string array`);
  }

  const familyId = value['familyId'];
  if (typeof familyId !== 'string' || !familyId.startsWith('console:')) {
    throw new Error(`${label}: familyId must start with console:`);
  }

  if (value['tier'] !== 'console') throw new Error(`${label}: tier must be console`);
  if (value['reviewStatus'] !== 'complete') throw new Error(`${label}: reviewStatus must be complete`);

  const supportStatus = value['supportStatus'];
  if (
    typeof supportStatus !== 'string' ||
    !SUPPORT_STATUSES.includes(supportStatus as (typeof SUPPORT_STATUSES)[number])
  ) {
    throw new Error(`${label}: supportStatus is invalid`);
  }

  const missingCapabilities = value['missingCapabilities'];
  if (isStringArray(missingCapabilities) && missingCapabilities.length > 0) {
    if (supportStatus === 'complete') {
      throw new Error(`${label}: complete families must not list missing capabilities`);
    }
  } else if (supportStatus !== 'complete') {
    throw new Error(`${label}: ${supportStatus} families must list missing capabilities`);
  }

  const testEvidence = value['testEvidence'];
  if (isStringArray(testEvidence) && testEvidence.length === 0 && supportStatus === 'complete') {
    throw new Error(`${label}: complete families must cite test evidence`);
  }

  return value;
}

function mergePartitionRows(): Map<string, Record<string, unknown>> {
  const rows = new Map<string, Record<string, unknown>>();
  const fileNames = readdirSync(PARTITION_ROOT)
    .filter((fileName) => fileName.endsWith('.jsonl'))
    .sort();

  if (fileNames.length === 0) {
    throw new Error(`No Console primitive partition JSONL files found in ${PARTITION_ROOT}`);
  }

  for (const fileName of fileNames) {
    const path = join(PARTITION_ROOT, fileName);
    const lines = readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => line.length > 0);
    if (lines.length === 0) throw new Error(`${fileName}: partition file is empty`);

    for (let index = 0; index < lines.length; index += 1) {
      const label = `${fileName}[${index}]`;
      let parsed: unknown;
      try {
        parsed = JSON.parse(lines[index] as string) as unknown;
      } catch (error: unknown) {
        throw new Error(`${label}: invalid JSON (${String(error)})`);
      }
      const row = validatePartitionRow(parsed, label);
      const familyId = row['familyId'];
      if (typeof familyId !== 'string') throw new Error(`${label}: familyId is invalid`);
      if (rows.has(familyId)) throw new Error(`${label}: duplicate family ID ${familyId}`);
      rows.set(familyId, row);
    }
  }

  return rows;
}

function main(): void {
  const partitionRows = mergePartitionRows();
  const mergedRows: string[] = [];

  for (const familyId of [...partitionRows.keys()].sort()) {
    const row = partitionRows.get(familyId) as Record<string, unknown>;
    const fingerprint = normalizePrimitiveFamilyFingerprint(row);
    if (fingerprint === null) throw new Error(`Unable to compute fingerprint for ${familyId}`);

    const mergedRow: Record<string, unknown> = {
      ...row,
      runtimeFingerprint: fingerprint.runtimeFingerprint
    };
    mergedRows.push(JSON.stringify(mergedRow));
  }

  writeFileSync(OUTPUT_PATH, `${mergedRows.join('\n')}\n`, 'utf8');
  console.log(`Merged ${partitionRows.size} Console primitive families into ${relative(REPOSITORY_ROOT, OUTPUT_PATH)}`);
}

main();
