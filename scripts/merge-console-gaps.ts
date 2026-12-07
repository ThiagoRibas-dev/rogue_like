/**
 * Merges Console primitive-gap partition JSONL files into the audit registry.
 *
 * Partition files are the work product of bounded Console gap lanes. The merged
 * ledger is deterministic, sorted by gap ID, and is validated before it is
 * written.
 */

import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPOSITORY_ROOT } from './audit-dnd35e-corpus/source_inventory.ts';
import { isRecord, readJsonLines } from './validate-audit-catalogue/jsonl.ts';

const PARTITION_ROOT = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus/catalogue/audit/console-gaps');
const PRIMITIVES_PATH = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus/catalogue/audit/primitives-console.jsonl');
const OUTPUT_PATH = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl');

const GAP_FIELDS = [
  'gapId',
  'title',
  'tier',
  'missingCapability',
  'affectedFamilies',
  'affectedEntryIds',
  'existingSpocToExtend',
  'schemaOrStateChanges',
  'saveCompatibilityImpact',
  'uiEditorImpact',
  'requiredTests',
  'suggestedBatch'
] as const;
const SAVE_IMPACTS = ['none', 'additive', 'breaking', 'unknown'] as const;
const UI_EDITOR_IMPACTS = ['none', 'optional', 'required', 'unknown'] as const;

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function assertion(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function referenceFilePath(reference: string): string {
  const beforeDescription = reference.split('—', 1)[0]?.trim() ?? '';
  const beforeDoubleColon = beforeDescription.split('::', 1)[0]?.trim() ?? '';
  const beforeSymbol = beforeDoubleColon.split('#', 1)[0]?.trim() ?? '';
  return beforeSymbol.replace(/:\d+(?:-\d+)?$/, '').trim();
}

function gapIdFromMissingCapability(missingCapability: string): string {
  return missingCapability.split('—', 1)[0]?.trim() ?? '';
}

function validatePartitionRow(
  value: unknown,
  label: string,
  expectedFamiliesByGapId: ReadonlyMap<string, ReadonlySet<string>>
): void {
  if (!isRecord(value)) throw new Error(`${label}: gap record must be an object`);
  const record = value;
  for (const field of GAP_FIELDS) {
    assertion(field in record, `${label}: missing field ${field}`);
  }
  const extraFields = Object.keys(record).filter((field) => !GAP_FIELDS.includes(field as (typeof GAP_FIELDS)[number]));
  assertion(extraFields.length === 0, `${label}: unexpected fields ${extraFields.join(', ')}`);

  const gapId = record['gapId'];
  const title = record['title'];
  const tier = record['tier'];
  const missingCapability = record['missingCapability'];
  const affectedFamilies = record['affectedFamilies'];
  const affectedEntryIds = record['affectedEntryIds'];
  const existingSpocToExtend = record['existingSpocToExtend'];
  const schemaOrStateChanges = record['schemaOrStateChanges'];
  const requiredTests = record['requiredTests'];
  const suggestedBatch = record['suggestedBatch'];
  const saveCompatibilityImpact = record['saveCompatibilityImpact'];
  const uiEditorImpact = record['uiEditorImpact'];

  assertion(typeof gapId === 'string' && gapId.startsWith('console:'), `${label}: gapId must start with console:`);
  assertion(typeof title === 'string' && title.length > 0, `${label}: title must be non-empty`);
  assertion(tier === 'console', `${label}: tier must be console`);
  assertion(
    typeof missingCapability === 'string' && missingCapability.length > 0,
    `${label}: missingCapability must be non-empty`
  );
  assertion(
    typeof suggestedBatch === 'string' && suggestedBatch.length > 0,
    `${label}: suggestedBatch must be non-empty`
  );
  assertion(
    SAVE_IMPACTS.includes(saveCompatibilityImpact as (typeof SAVE_IMPACTS)[number]),
    `${label}: saveCompatibilityImpact is invalid`
  );
  assertion(
    UI_EDITOR_IMPACTS.includes(uiEditorImpact as (typeof UI_EDITOR_IMPACTS)[number]),
    `${label}: uiEditorImpact is invalid`
  );

  const expectedFamilies = expectedFamiliesByGapId.get(gapId);
  if (expectedFamilies === undefined || expectedFamilies.size === 0) {
    throw new Error(`${label}: gapId is not a Console primitive missing capability`);
  }

  if (!isStringArray(affectedFamilies)) throw new Error(`${label}: affectedFamilies must be a string array`);
  assertion(affectedFamilies.length > 0, `${label}: affectedFamilies must not be empty`);
  const actualFamilies = new Set(affectedFamilies);
  assertion(
    actualFamilies.size === affectedFamilies.length,
    `${label}: affectedFamilies contains duplicate family IDs`
  );
  assertion(
    actualFamilies.size === expectedFamilies.size &&
      affectedFamilies.every((familyId) => expectedFamilies.has(familyId)),
    `${label}: affectedFamilies must equal the primitive-ledger families that declare this gap`
  );

  const stringArrayFields = { affectedEntryIds, existingSpocToExtend, schemaOrStateChanges, requiredTests };
  for (const [fieldName, value] of Object.entries(stringArrayFields)) {
    if (!isStringArray(value)) throw new Error(`${label}: ${fieldName} must be a string array`);
    assertion(
      value.every((item) => item.trim().length > 0),
      `${label}: ${fieldName} must not contain empty strings`
    );
  }

  for (const reference of existingSpocToExtend) {
    const filePath = referenceFilePath(reference);
    assertion(
      filePath.length > 0 && existsSync(join(REPOSITORY_ROOT, filePath)),
      `${label}: existingSpocToExtend references a missing path: ${reference}`
    );
  }
}

function main(): void {
  const primitiveFamilies = readJsonLines(PRIMITIVES_PATH);
  const expectedFamiliesByGapId = new Map<string, Set<string>>();
  for (const primitive of primitiveFamilies) {
    if (!isRecord(primitive)) throw new Error('primitive-console.jsonl contains a non-object row');
    const familyId = primitive['familyId'];
    const missingCapabilities = primitive['missingCapabilities'];
    if (typeof familyId !== 'string' || !isStringArray(missingCapabilities)) continue;
    for (const missingCapability of missingCapabilities) {
      const gapId = gapIdFromMissingCapability(missingCapability);
      if (!gapId.startsWith('console:')) continue;
      const existing = expectedFamiliesByGapId.get(gapId);
      if (existing === undefined) {
        expectedFamiliesByGapId.set(gapId, new Set([familyId]));
      } else {
        existing.add(familyId);
      }
    }
  }

  const partitionFiles = readdirSync(PARTITION_ROOT)
    .filter((fileName) => fileName.endsWith('.jsonl'))
    .sort();
  assertion(partitionFiles.length > 0, `no Console gap partition files found in ${PARTITION_ROOT}`);

  const merged: Record<string, unknown>[] = [];
  const seenGapIds = new Set<string>();
  for (const fileName of partitionFiles) {
    const rows = readJsonLines(join(PARTITION_ROOT, fileName));
    rows.forEach((row, index): void => {
      const label = `${fileName}[${index}]`;
      validatePartitionRow(row, label, expectedFamiliesByGapId);
      const gapId = isRecord(row) && typeof row['gapId'] === 'string' ? row['gapId'] : '';
      assertion(!seenGapIds.has(gapId), `${label}: duplicate gapId ${gapId}`);
      seenGapIds.add(gapId);
      merged.push(row);
    });
  }

  merged.sort((left, right) => String(left['gapId']).localeCompare(String(right['gapId'])));
  const jsonl = merged.map((row) => JSON.stringify(row)).join('\n');
  writeFileSync(OUTPUT_PATH, merged.length === 0 ? '' : `${jsonl}\n`, 'utf8');
  console.log(
    `Merged ${merged.length} Console primitive gaps into docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl`
  );
}

main();
