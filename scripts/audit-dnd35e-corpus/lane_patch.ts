import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { AuditReadiness, AuditSourceEntry } from './types.ts';

const READINESSES: readonly AuditReadiness[] = [
  'not-reviewed',
  'verified-implemented',
  'declared-only',
  'authorable-now',
  'composition-required',
  'cartridge-primitive-missing',
  'console-primitive-missing',
  'source-blocked',
  'reference-only'
];

type ReviewPatch = Pick<
  AuditSourceEntry,
  | 'mechanicFamilies'
  | 'readiness'
  | 'reviewedSourceBlob'
  | 'reviewedRuntimeFingerprint'
  | 'primitiveGapIds'
  | 'evidence'
  | 'confidence'
  | 'reviewStatus'
>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isAuditReadiness(value: unknown): value is AuditReadiness {
  return typeof value === 'string' && READINESSES.includes(value as AuditReadiness);
}

function readJsonLines(path: string): readonly unknown[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line): unknown => JSON.parse(line));
}

/**
 * Parses a partial review patch row.
 *
 * @param value Parsed JSONL row.
 * @returns A narrow review patch, or `null` when the row is not well formed.
 */
export function parseReviewPatch(value: unknown): { entryId: string; patch: ReviewPatch } | null {
  if (!isRecord(value)) return null;
  const entryId = value['entryId'];
  if (typeof entryId !== 'string' || entryId.length === 0) return null;

  const mechanicFamilies = value['mechanicFamilies'];
  const primitiveGapIds = value['primitiveGapIds'];
  const evidence = value['evidence'];
  const readiness = value['readiness'];
  const reviewedSourceBlob = value['reviewedSourceBlob'];
  const reviewedRuntimeFingerprint = value['reviewedRuntimeFingerprint'];
  const confidence = value['confidence'];
  const reviewStatus = value['reviewStatus'];

  if (!isStringArray(mechanicFamilies)) return null;
  if (!isStringArray(primitiveGapIds)) return null;
  if (!isStringArray(evidence)) return null;
  if (!isAuditReadiness(readiness)) return null;
  if (typeof reviewedSourceBlob !== 'string' && reviewedSourceBlob !== null) return null;
  if (typeof reviewedRuntimeFingerprint !== 'string' && reviewedRuntimeFingerprint !== null) return null;
  if (confidence !== 'high' && confidence !== 'medium' && confidence !== 'low') return null;
  if (reviewStatus !== 'complete' && reviewStatus !== 'legacy-unverified' && reviewStatus !== 'pending') return null;

  return {
    entryId,
    patch: {
      mechanicFamilies,
      readiness,
      reviewedSourceBlob,
      reviewedRuntimeFingerprint,
      primitiveGapIds,
      evidence,
      confidence,
      reviewStatus
    }
  };
}

/**
 * Applies review-only fields from patch records onto a generated domain ledger.
 *
 * Generated source, lineage, and artifact fields are never modified by a review lane.
 *
 * @param ledgerPath Domain ledger path to update in place.
 * @param patchPath Patch JSONL path carrying review-only rows.
 * @returns Number of rows updated.
 */
export function applyReviewPatch(ledgerPath: string, patchPath: string): number {
  if (!existsSync(patchPath)) return 0;
  const rows = readJsonLines(ledgerPath);
  if (rows.length === 0) throw new Error(`Cannot apply review patch to missing or empty ledger: ${ledgerPath}`);

  const rowMap = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (!isRecord(row) || typeof row['entryId'] !== 'string') {
      throw new Error(`Invalid ledger row in ${ledgerPath}`);
    }
    rowMap.set(row['entryId'], row);
  }

  let updatedCount = 0;
  const appliedPatchIds = new Set<string>();
  for (const patchRow of readJsonLines(patchPath)) {
    const parsed = parseReviewPatch(patchRow);
    if (!parsed) throw new Error(`Invalid review patch row for ledger ${ledgerPath}`);
    if (appliedPatchIds.has(parsed.entryId)) {
      throw new Error(`Duplicate review patch entry ID: ${parsed.entryId}`);
    }
    const existing = rowMap.get(parsed.entryId);
    if (!existing) throw new Error(`Review patch references unknown entry ID: ${parsed.entryId}`);
    if (existing['sourceBlob'] !== parsed.patch.reviewedSourceBlob) {
      throw new Error(`Review patch source blob mismatch for ${parsed.entryId}`);
    }
    appliedPatchIds.add(parsed.entryId);
    Object.assign(existing, parsed.patch);
    updatedCount += 1;
  }

  const orderedIds = rows
    .map((row) => (isRecord(row) && typeof row['entryId'] === 'string' ? row['entryId'] : ''))
    .sort();
  const content = orderedIds.map((entryId) => JSON.stringify(rowMap.get(entryId))).join('\n');
  writeFileSync(ledgerPath, content.length > 0 ? `${content}\n` : '', 'utf8');
  return updatedCount;
}
