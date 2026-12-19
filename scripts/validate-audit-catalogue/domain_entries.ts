/**
 * Schema and lineage validation for canonical domain ledger rows.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { AuditDomainId, AuditPresence, AuditReadiness, AuditSourceQuality } from '../audit-dnd35e-corpus/types.ts';
import { isRecord, isStringArray } from './jsonl.ts';
import { REPOSITORY_ROOT } from './paths.ts';

/** Ordered canonical audit domain IDs. */
export const DOMAIN_IDS: readonly AuditDomainId[] = [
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

const SOURCE_QUALITIES: readonly AuditSourceQuality[] = [
  'complete',
  'partial',
  'stub',
  'contaminated',
  'ambiguous',
  'reference'
];

const PRESENCES: readonly AuditPresence[] = ['exact', 'alias', 'related', 'game-only', 'none', 'unresolved'];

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
const PRIMITIVE_GAP_READINESSES: readonly AuditReadiness[] = [
  'cartridge-primitive-missing',
  'console-primitive-missing'
];

/**
 * Checks whether a recorded runtime fingerprint lineage is live.
 * @param value Recorded comma-separated fingerprint lineage.
 * @param globalRuntimeFingerprint Current whole-audit runtime fingerprint.
 * @param knownRuntimeFingerprints Current known primitive-family fingerprints.
 * @returns True when the lineage contains the global fingerprint or only live fingerprints.
 */
function isRuntimeFingerprintLineageValid(
  value: string,
  globalRuntimeFingerprint: string,
  knownRuntimeFingerprints: ReadonlySet<string>
): boolean {
  const fingerprints = value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return (
    fingerprints.length > 0 &&
    fingerprints.every(
      (fingerprint) => fingerprint === globalRuntimeFingerprint || knownRuntimeFingerprints.has(fingerprint)
    )
  );
}

/**
 * Validates one canonical domain ledger row.
 * @param record Unknown parsed JSONL row.
 * @param domain Domain ID that governs the ledger file.
 * @param globalRuntimeFingerprint Current whole-audit runtime fingerprint.
 * @param knownRuntimeFingerprints Current known primitive-family fingerprints.
 * @param gapIds Known primitive gap IDs.
 * @param openGapIds Currently open primitive gap IDs.
 * @returns Human-readable validation errors.
 */
export function validateSourceEntry(
  record: unknown,
  domain: AuditDomainId,
  globalRuntimeFingerprint: string,
  knownRuntimeFingerprints: ReadonlySet<string>,
  gapIds: ReadonlySet<string>,
  openGapIds: ReadonlySet<string> = gapIds
): readonly string[] {
  const errors: string[] = [];
  if (!isRecord(record)) return ['record is not an object'];

  const entryId = record['entryId'];
  const title = record['title'];
  const subdomain = record['subdomain'];
  const sourcePath = record['sourcePath'];
  const sourceAnchor = record['sourceAnchor'];
  const sourceBlob = record['sourceBlob'];
  const sourceQuality = record['sourceQuality'];
  const sourceAliases = record['sourceAliases'];
  const sourceQualifier = record['sourceQualifier'];
  const sourceProvenance = record['sourceProvenance'];
  const limitations = record['limitations'];
  const mechanicFamilies = record['mechanicFamilies'];
  const gameArtifacts = record['gameArtifacts'];
  const presence = record['presence'];
  const readiness = record['readiness'];
  const reviewedSourceBlob = record['reviewedSourceBlob'];
  const reviewedRuntimeFingerprint = record['reviewedRuntimeFingerprint'];
  const primitiveGapIds = record['primitiveGapIds'];
  const evidence = record['evidence'];
  const evidenceList = isStringArray(evidence) ? evidence : [];
  const primitiveGapIdList = isStringArray(primitiveGapIds) ? primitiveGapIds : [];
  const confidence = record['confidence'];
  const reviewStatus = record['reviewStatus'];

  if (typeof entryId !== 'string' || !entryId.startsWith(`${domain}:`))
    errors.push('entryId must start with the domain prefix');
  if (typeof title !== 'string' || title.length === 0) errors.push('title must be a non-empty string');
  if (typeof subdomain !== 'string' || subdomain.length === 0) errors.push('subdomain must be a non-empty string');
  if (typeof sourcePath !== 'string' || !existsSync(join(REPOSITORY_ROOT, sourcePath))) {
    errors.push(`sourcePath does not exist: ${String(sourcePath)}`);
  }
  if (sourceAnchor !== null && typeof sourceAnchor !== 'string') errors.push('sourceAnchor must be a string or null');
  if (sourceBlob !== null && typeof sourceBlob !== 'string') errors.push('sourceBlob must be a string or null');
  if (sourceQualifier !== null && typeof sourceQualifier !== 'string')
    errors.push('sourceQualifier must be a string or null');
  if (sourceProvenance !== null && typeof sourceProvenance !== 'string')
    errors.push('sourceProvenance must be a string or null');
  if (typeof sourceQuality !== 'string' || !SOURCE_QUALITIES.includes(sourceQuality as AuditSourceQuality))
    errors.push('sourceQuality is invalid');
  if (!isStringArray(sourceAliases)) errors.push('sourceAliases must be a string array');
  if (!isStringArray(limitations)) errors.push('limitations must be a string array');
  if (!isStringArray(mechanicFamilies)) errors.push('mechanicFamilies must be a string array');
  if (!isStringArray(evidence)) errors.push('evidence must be a string array');
  if (!isStringArray(primitiveGapIds)) errors.push('primitiveGapIds must be a string array');
  if (typeof readiness !== 'string' || !READINESSES.includes(readiness as AuditReadiness))
    errors.push('readiness is invalid');
  if (typeof confidence !== 'string' || !CONFIDENCES.includes(confidence as 'high' | 'medium' | 'low'))
    errors.push('confidence is invalid');
  if (
    typeof reviewStatus !== 'string' ||
    !REVIEW_STATUSES.includes(reviewStatus as 'pending' | 'complete' | 'legacy-unverified')
  )
    errors.push('reviewStatus is invalid');

  if (!Array.isArray(gameArtifacts)) {
    errors.push('gameArtifacts must be an array');
  } else {
    for (const artifact of gameArtifacts) {
      if (!isRecord(artifact)) {
        errors.push('gameArtifact is not an object');
        continue;
      }
      const registry = artifact['registry'];
      const artifactId = artifact['artifactId'];
      const artifactName = artifact['artifactName'];
      const artifactPath = artifact['artifactPath'];
      const matchKind = artifact['matchKind'];
      if (typeof registry !== 'string' || registry.length === 0) errors.push('gameArtifact.registry is invalid');
      if (typeof artifactId !== 'string' || artifactId.length === 0) errors.push('gameArtifact.artifactId is invalid');
      if (typeof artifactName !== 'string' || artifactName.length === 0)
        errors.push('gameArtifact.artifactName is invalid');
      if (typeof artifactPath !== 'string' || !existsSync(join(REPOSITORY_ROOT, artifactPath))) {
        errors.push(`gameArtifact.artifactPath does not exist: ${String(artifactPath)}`);
      }
      if (matchKind !== 'exact' && matchKind !== 'alias' && matchKind !== 'related')
        errors.push('gameArtifact.matchKind is invalid');
    }
  }

  const artifactMatches = Array.isArray(gameArtifacts) ? gameArtifacts : [];
  if (typeof presence !== 'string' || !PRESENCES.includes(presence as AuditPresence)) {
    errors.push('presence is invalid');
  } else if (presence === 'game-only') {
    errors.push('canonical domain rows must not use game-only presence');
  } else if (
    presence === 'exact' &&
    !artifactMatches.some((artifact) => isRecord(artifact) && artifact['matchKind'] === 'exact')
  ) {
    errors.push('presence exact requires an exact artifact match');
  } else if (
    presence === 'alias' &&
    !artifactMatches.some((artifact) => isRecord(artifact) && artifact['matchKind'] === 'alias')
  ) {
    errors.push('presence alias requires an alias artifact match');
  } else if (
    presence === 'related' &&
    !artifactMatches.some((artifact) => isRecord(artifact) && artifact['matchKind'] === 'related')
  ) {
    errors.push('presence related requires a related artifact match');
  } else if ((presence === 'none' || presence === 'unresolved') && artifactMatches.length > 0) {
    errors.push(`${presence} presence must not carry artifact matches`);
  }

  if (reviewStatus === 'pending') {
    if (readiness !== 'not-reviewed') errors.push('pending rows must be not-reviewed');
    if (confidence !== 'low') errors.push('pending rows must use low confidence');
    if (evidenceList.length > 0) errors.push('pending rows must not claim evidence');
    if (primitiveGapIdList.length > 0) errors.push('pending rows must not claim gap dependencies');
    if (reviewedSourceBlob !== null || reviewedRuntimeFingerprint !== null)
      errors.push('pending rows must not carry review lineage');
  }

  if (reviewStatus === 'complete') {
    if (readiness === 'not-reviewed') errors.push('complete rows must have a readiness claim');
    if (evidenceList.length === 0) errors.push('complete rows must cite evidence');
    if (reviewedSourceBlob !== sourceBlob) errors.push('complete rows must record the current source blob');
    if (
      typeof reviewedRuntimeFingerprint !== 'string' ||
      !isRuntimeFingerprintLineageValid(reviewedRuntimeFingerprint, globalRuntimeFingerprint, knownRuntimeFingerprints)
    ) {
      errors.push('complete rows must cite a live runtime fingerprint');
    }
    if (PRIMITIVE_GAP_READINESSES.includes(readiness as AuditReadiness)) {
      if (primitiveGapIdList.length === 0) {
        errors.push('primitive-missing rows must cite primitive gap IDs');
      } else if (!primitiveGapIdList.some((gapId) => openGapIds.has(gapId))) {
        errors.push('primitive-missing rows must cite at least one open primitive gap ID');
      }
    }
  }

  if (reviewStatus === 'legacy-unverified' && readiness === 'not-reviewed') {
    errors.push('legacy-unverified rows must carry their unverified assessment');
  }

  for (const gapId of primitiveGapIdList) {
    if (!gapIds.has(gapId)) errors.push(`unknown primitive gap ID: ${gapId}`);
  }

  return errors;
}
