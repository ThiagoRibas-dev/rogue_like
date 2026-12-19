import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AuditReadiness, AuditSourceEntry, AuditSourceQuality } from './types.ts';

const SOURCE_QUALITIES: readonly AuditSourceQuality[] = [
  'complete',
  'partial',
  'stub',
  'contaminated',
  'ambiguous',
  'reference'
];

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

const CONFIDENCES: readonly ('high' | 'medium' | 'low')[] = ['high', 'medium', 'low'];
const REVIEW_STATUSES: readonly ('pending' | 'complete' | 'legacy-unverified')[] = [
  'pending',
  'complete',
  'legacy-unverified'
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads all primitive-family fingerprints currently available to the audit. */
export function loadKnownRuntimeFingerprints(primitiveLedgerRoot: string): ReadonlySet<string> {
  const fingerprints = new Set<string>();
  if (!existsSync(primitiveLedgerRoot)) return fingerprints;

  for (const fileName of readdirSync(primitiveLedgerRoot).sort()) {
    if (!fileName.startsWith('primitives-') || !fileName.endsWith('.jsonl')) continue;
    for (const line of readFileSync(join(primitiveLedgerRoot, fileName), 'utf8').split('\n')) {
      if (line.length === 0) continue;
      const parsed: unknown = JSON.parse(line);
      if (!isRecord(parsed)) continue;
      const fingerprint = parsed['runtimeFingerprint'];
      if (typeof fingerprint === 'string' && fingerprint.startsWith('sha256:')) fingerprints.add(fingerprint);
    }
  }
  return fingerprints;
}

function parseRuntimeFingerprintList(value: string): readonly string[] {
  const fingerprints = value
    .split(',')
    .map((fingerprint) => fingerprint.trim())
    .filter((fingerprint) => fingerprint.length > 0);
  return [...new Set(fingerprints)].sort();
}

function isStringArrayInRecord(record: Record<string, unknown>, field: string): boolean {
  const value = record[field];
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isAuditEntryLike(value: unknown): value is AuditSourceEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value['entryId'] === 'string' &&
    typeof value['sourcePath'] === 'string' &&
    (typeof value['sourceBlob'] === 'string' || value['sourceBlob'] === null) &&
    typeof value['sourceQuality'] === 'string' &&
    SOURCE_QUALITIES.includes(value['sourceQuality'] as AuditSourceQuality) &&
    typeof value['readiness'] === 'string' &&
    READINESSES.includes(value['readiness'] as AuditReadiness) &&
    (typeof value['reviewedSourceBlob'] === 'string' || value['reviewedSourceBlob'] === null) &&
    (typeof value['reviewedRuntimeFingerprint'] === 'string' || value['reviewedRuntimeFingerprint'] === null) &&
    typeof value['confidence'] === 'string' &&
    CONFIDENCES.includes(value['confidence'] as 'high' | 'medium' | 'low') &&
    typeof value['reviewStatus'] === 'string' &&
    REVIEW_STATUSES.includes(value['reviewStatus'] as 'pending' | 'complete' | 'legacy-unverified') &&
    isStringArrayInRecord(value, 'mechanicFamilies') &&
    isStringArrayInRecord(value, 'primitiveGapIds') &&
    isStringArrayInRecord(value, 'evidence')
  );
}

/**
 * Reads a previous generated ledger and indexes well-formed rows by stable entry ID.
 *
 * @param path Ledger path to read if it exists.
 * @returns Map of stable entry IDs to prior entry records.
 */
export function loadPreviousAuditRecords(path: string): ReadonlyMap<string, AuditSourceEntry> {
  const records = new Map<string, AuditSourceEntry>();
  if (!existsSync(path)) return records;

  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.length === 0) continue;
    const parsed: unknown = JSON.parse(line);
    if (!isAuditEntryLike(parsed)) continue;
    records.set(parsed.entryId, parsed);
  }
  return records;
}

function resetReviewState(current: AuditSourceEntry): AuditSourceEntry {
  return {
    ...current,
    mechanicFamilies: [],
    primitiveGapIds: [],
    evidence: [],
    readiness: 'not-reviewed',
    reviewedSourceBlob: null,
    reviewedRuntimeFingerprint: null,
    confidence: 'low',
    reviewStatus: 'pending'
  };
}

const SOURCE_ONLY_READINESSES: ReadonlySet<AuditReadiness> = new Set<AuditReadiness>([
  'source-blocked',
  'reference-only'
]);

function markRuntimeStaleReview(current: AuditSourceEntry, previous: AuditSourceEntry): AuditSourceEntry {
  return {
    ...current,
    mechanicFamilies: previous.mechanicFamilies,
    primitiveGapIds: previous.primitiveGapIds,
    evidence: previous.evidence,
    readiness: previous.readiness,
    reviewedSourceBlob: previous.reviewedSourceBlob,
    reviewedRuntimeFingerprint: previous.reviewedRuntimeFingerprint,
    confidence: previous.confidence,
    reviewStatus: 'legacy-unverified'
  };
}

/**
 * Reuses a prior manual review when source quality and source blob are unchanged.
 *
 * - Layer 1: `source-blocked` and `reference-only` reviews with no governing `mechanicFamilies`
 *   depend strictly on `sourceBlob` + `sourceQuality`, so they auto-carry to the live global fingerprint.
 * - Source invalidation: changes to `sourceQuality` or `sourceBlob` force a clean reset to `'pending'`.
 * - Layer 3: runtime-only drift (unchanged source, stale primitive/global fingerprint) demotes
 *   non-destructively to `'legacy-unverified'` while preserving all recorded review metadata.
 *
 * @param current Newly generated entry record.
 * @param previous Prior ledger record for the same stable entry ID.
 * @param globalRuntimeFingerprint Current whole-audit runtime fingerprint.
 * @param knownRuntimeFingerprints Current primitive-family fingerprints.
 * @returns Current record with reused, auto-carried, legacy-unverified, or reset review fields.
 */
export function applyAuditReviewLineage(
  current: AuditSourceEntry,
  previous: AuditSourceEntry | undefined,
  globalRuntimeFingerprint: string,
  knownRuntimeFingerprints: ReadonlySet<string>
): AuditSourceEntry {
  if (!previous || (previous.reviewStatus !== 'complete' && previous.reviewStatus !== 'legacy-unverified')) {
    return resetReviewState(current);
  }
  if (previous.sourceQuality !== current.sourceQuality) return resetReviewState(current);
  if (previous.reviewedSourceBlob !== current.sourceBlob) return resetReviewState(current);
  if (previous.readiness === 'not-reviewed') return resetReviewState(current);
  if (previous.reviewedRuntimeFingerprint === null) return resetReviewState(current);

  if (SOURCE_ONLY_READINESSES.has(previous.readiness) && previous.mechanicFamilies.length === 0) {
    return {
      ...current,
      mechanicFamilies: previous.mechanicFamilies,
      primitiveGapIds: previous.primitiveGapIds,
      evidence: previous.evidence,
      readiness: previous.readiness,
      reviewedSourceBlob: previous.reviewedSourceBlob,
      reviewedRuntimeFingerprint: globalRuntimeFingerprint,
      confidence: previous.confidence,
      reviewStatus: 'complete'
    };
  }

  const recordedFingerprints =
    previous.reviewedRuntimeFingerprint === globalRuntimeFingerprint
      ? [globalRuntimeFingerprint]
      : parseRuntimeFingerprintList(previous.reviewedRuntimeFingerprint);
  const hasLiveRuntimeLineage =
    recordedFingerprints.length > 0 &&
    recordedFingerprints.every(
      (fingerprint) => fingerprint === globalRuntimeFingerprint || knownRuntimeFingerprints.has(fingerprint)
    );
  if (!hasLiveRuntimeLineage) return markRuntimeStaleReview(current, previous);

  return {
    ...current,
    mechanicFamilies: previous.mechanicFamilies,
    primitiveGapIds: previous.primitiveGapIds,
    evidence: previous.evidence,
    readiness: previous.readiness,
    reviewedSourceBlob: previous.reviewedSourceBlob,
    reviewedRuntimeFingerprint: previous.reviewedRuntimeFingerprint,
    confidence: previous.confidence,
    reviewStatus: previous.reviewStatus === 'legacy-unverified' ? 'legacy-unverified' : 'complete'
  };
}
