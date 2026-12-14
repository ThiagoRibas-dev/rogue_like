/**
 * Mechanical validation for audit primitive-family and primitive-gap ledgers.
 *
 * This validates audit facts (schema, referenced files, ledger cross-links). It
 * does not validate game behavior or promote catalogue rows to publication.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AuditDomainId } from '../audit-dnd35e-corpus/types.ts';
import { isRecord, isStringArray, readJsonLines } from './jsonl.ts';
import { validateTestEvidence } from './test_references.ts';

const PRIMITIVE_TIERS = ['console', 'cartridge', 'tier3', 'tooling', 'verification'] as const;
const SUPPORT_STATUSES = ['complete', 'partial', 'missing'] as const;
const PRIMITIVE_REVIEW_STATUSES = ['pending', 'complete'] as const;
const GAP_TIERS = ['console', 'cartridge', 'both'] as const;
const SAVE_IMPACTS = ['none', 'additive', 'breaking', 'unknown'] as const;
const UI_EDITOR_IMPACTS = ['none', 'optional', 'required', 'unknown'] as const;
const RUNTIME_FINGERPRINT = /^sha256:[0-9a-f]{64}$/;

/** Validation results from every audit primitive-ledger file. */
export interface PrimitiveLedgerValidation {
  readonly errors: readonly string[];
  readonly knownRuntimeFingerprints: ReadonlySet<string>;
  readonly gapIds: ReadonlySet<string>;
  readonly openGapIds: ReadonlySet<string>;
  readonly primitiveFamilyIds: ReadonlySet<string>;
}

function referenceFilePath(reference: string): string {
  const beforeDescription = reference.split('—', 1)[0]?.trim() ?? '';
  const beforeDoubleColon = beforeDescription.split('::', 1)[0]?.trim() ?? '';
  const beforeSymbol = beforeDoubleColon.split('#', 1)[0]?.trim() ?? '';
  return beforeSymbol.replace(/:\d+(?:-\d+)?$/, '').trim();
}

function referenceExists(reference: string, repositoryRoot: string): boolean {
  const filePath = referenceFilePath(reference);
  return filePath.length > 0 && existsSync(join(repositoryRoot, filePath));
}

function validateStringArray(
  record: Record<string, unknown>,
  field: string,
  label: string,
  requireNonEmpty: boolean,
  errors: string[]
): void {
  const value = record[field];
  if (!isStringArray(value)) {
    errors.push(`${label}: ${field} must be a string array`);
    return;
  }
  if (requireNonEmpty && value.length === 0) errors.push(`${label}: ${field} must not be empty`);
}

function validateReferencedStringArray(
  record: Record<string, unknown>,
  field: string,
  label: string,
  repositoryRoot: string,
  errors: string[]
): void {
  const value = record[field];
  if (!isStringArray(value)) {
    errors.push(`${label}: ${field} must be a string array`);
    return;
  }
  for (const reference of value) {
    if (!referenceExists(reference, repositoryRoot)) {
      errors.push(`${label}: ${field} references a missing path: ${reference}`);
    }
  }
}

/**
 * Collects every canonical domain entry ID currently emitted by the generator.
 *
 * @param auditRoot Audit ledger directory.
 * @param domainIds Domain IDs to inspect.
 * @returns Every domain entry ID available for primitive-gap cross-links.
 */
export function collectDomainEntryIds(auditRoot: string, domainIds: readonly AuditDomainId[]): ReadonlySet<string> {
  const entryIds = new Set<string>();
  for (const domain of domainIds) {
    for (const row of readJsonLines(join(auditRoot, `${domain}.jsonl`))) {
      if (!isRecord(row)) continue;
      const entryId = row['entryId'];
      if (typeof entryId === 'string') entryIds.add(entryId);
    }
  }
  return entryIds;
}

/**
 * Validates all primitive-family and primitive-gap JSONL ledgers.
 *
 * @param auditRoot Audit ledger directory.
 * @param repositoryRoot Repository root used to resolve referenced source paths.
 * @param domainEntryIds Existing canonical domain entry IDs.
 * @returns Validation errors plus primitive fingerprints, gap IDs, and family IDs.
 */
export function validatePrimitiveLedgers(
  auditRoot: string,
  repositoryRoot: string,
  domainEntryIds: ReadonlySet<string>
): PrimitiveLedgerValidation {
  const errors: string[] = [];
  const knownRuntimeFingerprints = new Set<string>();
  const gapIds = new Set<string>();
  const openGapIds = new Set<string>();
  const primitiveFamilyIds = new Set<string>();

  for (const fileName of readdirSync(auditRoot).sort()) {
    if (!fileName.startsWith('primitives-') || !fileName.endsWith('.jsonl')) continue;
    const fileLines = readJsonLines(join(auditRoot, fileName));
    for (let index = 0; index < fileLines.length; index += 1) {
      const parsed = fileLines[index] as unknown;
      const label = `${fileName}[${index}]`;
      if (!isRecord(parsed)) {
        errors.push(`${label}: primitive record must be an object`);
        continue;
      }

      const familyId = parsed['familyId'];
      if (typeof familyId !== 'string' || familyId.length === 0) {
        errors.push(`${label}: familyId must be a non-empty string`);
        continue;
      }
      labelOf(primitiveFamilyIds, familyId, label, errors);
      primitiveFamilyIds.add(familyId);

      const name = parsed['name'];
      if (typeof name !== 'string' || name.length === 0) errors.push(`${label}: name must be non-empty`);

      const tier = parsed['tier'];
      if (typeof tier !== 'string' || !PRIMITIVE_TIERS.includes(tier as (typeof PRIMITIVE_TIERS)[number])) {
        errors.push(`${label}: tier is invalid`);
      }

      const supportStatus = parsed['supportStatus'];
      const supportValue =
        typeof supportStatus === 'string' ? (supportStatus as (typeof SUPPORT_STATUSES)[number]) : null;
      if (supportValue === null || !SUPPORT_STATUSES.includes(supportValue)) {
        errors.push(`${label}: supportStatus is invalid`);
      }

      const reviewStatus = parsed['reviewStatus'];
      if (
        typeof reviewStatus !== 'string' ||
        !PRIMITIVE_REVIEW_STATUSES.includes(reviewStatus as (typeof PRIMITIVE_REVIEW_STATUSES)[number])
      ) {
        errors.push(`${label}: reviewStatus is invalid`);
      }

      validateStringArray(parsed, 'spoc', label, true, errors);
      validateReferencedStringArray(parsed, 'schemas', label, repositoryRoot, errors);
      validateReferencedStringArray(parsed, 'runtimeEntryPoints', label, repositoryRoot, errors);
      errors.push(...validateTestEvidence(parsed['testEvidence'], label, repositoryRoot));
      validateStringArray(parsed, 'knownLimits', label, false, errors);
      validateStringArray(parsed, 'missingCapabilities', label, false, errors);

      if (supportValue !== null && SUPPORT_STATUSES.includes(supportValue)) {
        const testEvidence = parsed['testEvidence'];
        const hasTestEvidence = isStringArray(testEvidence) && testEvidence.length > 0;
        const missingCapabilities = parsed['missingCapabilities'];
        const hasMissingCapabilities = isStringArray(missingCapabilities) && missingCapabilities.length > 0;
        if (supportValue === 'complete' && !hasTestEvidence) {
          errors.push(`${label}: complete families must cite test evidence`);
        }
        if (supportValue !== 'complete' && !hasMissingCapabilities) {
          errors.push(`${label}: ${supportValue} families must name missing capabilities`);
        }
        if (supportValue === 'complete' && hasMissingCapabilities) {
          errors.push(`${label}: complete families must not declare missing capabilities`);
        }
      }

      const runtimeFingerprint = parsed['runtimeFingerprint'];
      if (typeof runtimeFingerprint !== 'string' || !RUNTIME_FINGERPRINT.test(runtimeFingerprint)) {
        errors.push(`${label}: runtimeFingerprint must be a sha256 digest`);
      } else {
        knownRuntimeFingerprints.add(runtimeFingerprint);
      }
    }
  }

  for (const fileName of readdirSync(auditRoot).sort()) {
    if (!fileName.startsWith('gaps-') || !fileName.endsWith('.jsonl')) continue;
    const fileLines = readJsonLines(join(auditRoot, fileName));
    for (let index = 0; index < fileLines.length; index += 1) {
      const parsed = fileLines[index] as unknown;
      const label = `${fileName}[${index}]`;
      if (!isRecord(parsed)) {
        errors.push(`${label}: gap record must be an object`);
        continue;
      }

      const gapId = parsed['gapId'];
      if (typeof gapId !== 'string' || gapId.length === 0) {
        errors.push(`${label}: gapId must be a non-empty string`);
        continue;
      }
      if (gapIds.has(gapId)) {
        errors.push(`${label}: duplicate primitive gap ID: ${gapId}`);
        continue;
      }
      gapIds.add(gapId);
      if (parsed['status'] !== 'closed') openGapIds.add(gapId);

      const title = parsed['title'];
      if (typeof title !== 'string' || title.length === 0) errors.push(`${label}: title must be non-empty`);

      const missingCapability = parsed['missingCapability'];
      if (typeof missingCapability !== 'string' || missingCapability.length === 0) {
        errors.push(`${label}: missingCapability must be non-empty`);
      }

      const tier = parsed['tier'];
      if (typeof tier !== 'string' || !GAP_TIERS.includes(tier as (typeof GAP_TIERS)[number])) {
        errors.push(`${label}: tier is invalid`);
      }

      validateStringArray(parsed, 'affectedFamilies', label, true, errors);
      validateStringArray(parsed, 'affectedEntryIds', label, false, errors);
      validateReferencedStringArray(parsed, 'existingSpocToExtend', label, repositoryRoot, errors);
      validateStringArray(parsed, 'schemaOrStateChanges', label, false, errors);
      validateStringArray(parsed, 'requiredTests', label, true, errors);

      const affectedEntryIds = parsed['affectedEntryIds'];
      if (isStringArray(affectedEntryIds)) {
        for (const entryId of affectedEntryIds) {
          if (!domainEntryIds.has(entryId)) {
            errors.push(`${label}: affected entry ID is not in a domain ledger: ${entryId}`);
          }
        }
      }

      const saveCompatibilityImpact = parsed['saveCompatibilityImpact'];
      if (
        typeof saveCompatibilityImpact !== 'string' ||
        !SAVE_IMPACTS.includes(saveCompatibilityImpact as (typeof SAVE_IMPACTS)[number])
      ) {
        errors.push(`${label}: saveCompatibilityImpact is invalid`);
      }

      const uiEditorImpact = parsed['uiEditorImpact'];
      if (
        typeof uiEditorImpact !== 'string' ||
        !UI_EDITOR_IMPACTS.includes(uiEditorImpact as (typeof UI_EDITOR_IMPACTS)[number])
      ) {
        errors.push(`${label}: uiEditorImpact is invalid`);
      }

      const suggestedBatch = parsed['suggestedBatch'];
      if (typeof suggestedBatch !== 'string' || suggestedBatch.length === 0) {
        errors.push(`${label}: suggestedBatch must be non-empty`);
      }
    }
  }

  return { errors, knownRuntimeFingerprints, gapIds, openGapIds, primitiveFamilyIds };
}

function labelOf(primitiveFamilyIds: ReadonlySet<string>, familyId: string, label: string, errors: string[]): void {
  if (primitiveFamilyIds.has(familyId)) {
    errors.push(`${label}: duplicate primitive family ID: ${familyId}`);
  }
}
