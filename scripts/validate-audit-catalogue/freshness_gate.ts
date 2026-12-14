/**
 * Freshness gate that independently recomputes runtime fingerprints from the
 * working tree so a self-consistent but stale registry cannot pass validation.
 *
 * The mechanical ledger checks only compare a row's cited fingerprint against
 * the values recorded in the registries and `inventory.json`. That check passes
 * whenever the recorded values are mutually consistent, even when every one of
 * them describes a superseded runtime. This gate closes that hole by
 * recomputing:
 *
 * 1. The global audit fingerprint over the audited TypeScript roots.
 * 2. Every primitive-family fingerprint from that family's governing
 *    `spoc` + `schemas` files (falling back to `runtimeEntryPoints`).
 *
 * A ledger whose recorded fingerprints do not match the current working tree
 * fails validation with the exact owners that drifted.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeGlobalRuntimeFingerprint } from '../audit-dnd35e-corpus/lane_generator.ts';
import { normalizePrimitiveFamilyFingerprint } from '../audit-dnd35e-corpus/normalize_primitive_fingerprints.ts';
import { AUDIT_ROOT } from './paths.ts';
import { isRecord, readJsonLines } from './jsonl.ts';

/** Imperative-family ledgers whose recorded fingerprints must be live. */
const PRIMITIVE_LEDGERS: readonly string[] = ['primitives-cartridge.jsonl', 'primitives-console.jsonl'];

/**
 * Validates that recorded audit fingerprints match a fresh recomputation.
 *
 * @returns Human-readable errors for every stale recorded fingerprint.
 */
export function validateFreshnessGate(): readonly string[] {
  const errors: string[] = [];

  const liveGlobalFingerprint = computeGlobalRuntimeFingerprint();
  const inventoryPath = join(AUDIT_ROOT, 'inventory.json');
  let recordedGlobalFingerprint: unknown;
  try {
    const parsed = JSON.parse(readFileSync(inventoryPath, 'utf8')) as unknown;
    recordedGlobalFingerprint = isRecord(parsed) ? parsed['runtimeFingerprint'] : undefined;
  } catch {
    errors.push('inventory manifest is unreadable');
  }
  if (recordedGlobalFingerprint !== liveGlobalFingerprint)
    errors.push(
      `inventory manifest runtime fingerprint is stale: recorded ${String(recordedGlobalFingerprint)}, live sha256:${liveGlobalFingerprint}`
    );

  for (const ledger of PRIMITIVE_LEDGERS) {
    const rows = readJsonLines(join(AUDIT_ROOT, ledger));
    for (const row of rows) {
      if (!isRecord(row)) continue;
      const familyId = typeof row['familyId'] === 'string' ? (row['familyId'] as string) : '<unknown family>';
      const refreshed = normalizePrimitiveFamilyFingerprint(row);
      if (refreshed === null) {
        errors.push(`${familyId}: unable to recompute fingerprint`);
        continue;
      }
      if (row['runtimeFingerprint'] !== refreshed.runtimeFingerprint)
        errors.push(
          `${familyId}: recorded runtime fingerprint is stale: recorded ${String(row['runtimeFingerprint'])}, live ${refreshed.runtimeFingerprint}`
        );
    }
  }

  return errors;
}