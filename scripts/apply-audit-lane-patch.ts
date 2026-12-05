#!/usr/bin/env bun
/**
 * Applies a domain-lane review patch to a generated audit ledger.
 *
 * Usage:
 *   bun run scripts/apply-audit-lane-patch.ts <ledger.jsonl> <patch.jsonl>
 */

import { applyReviewPatch } from './audit-dnd35e-corpus/lane_patch.ts';

function main(): void {
  const ledgerPath = process.argv[2];
  const patchPath = process.argv[3];
  if (!ledgerPath || !patchPath) {
    throw new Error('Usage: bun run scripts/apply-audit-lane-patch.ts <ledger.jsonl> <patch.jsonl>');
  }
  const updatedCount = applyReviewPatch(ledgerPath, patchPath);
  console.log(`Applied review patch: ${updatedCount} rows updated in ${ledgerPath}`);
}

main();
