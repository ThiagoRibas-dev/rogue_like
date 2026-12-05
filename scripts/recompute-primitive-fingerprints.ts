#!/usr/bin/env bun
/**
 * Recompute primitive-family fingerprints in an audit JSONL ledger.
 *
 * Fingerprints are derived from the governing files named by the ledger itself,
 * so a primitive review is invalidated exactly when one of those files changes.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { normalizePrimitiveFamilyFingerprint } from './audit-dnd35e-corpus/normalize_primitive_fingerprints.ts';
import { REPOSITORY_ROOT } from './audit-dnd35e-corpus/source_inventory.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveLedgerPath(inputPath: string): string {
  return isAbsolute(inputPath) ? inputPath : join(REPOSITORY_ROOT, inputPath);
}

function main(): void {
  const inputPath = resolveLedgerPath(process.argv[2] ?? '');
  const lines = readFileSync(inputPath, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0);
  const updatedLines: string[] = [];

  for (const line of lines) {
    const parsed: unknown = JSON.parse(line);
    if (!isRecord(parsed)) throw new Error(`Primitive ledger row is not an object in ${inputPath}`);
    const fingerprint = normalizePrimitiveFamilyFingerprint(parsed);
    if (!fingerprint) throw new Error(`Unable to compute primitive fingerprint in ${inputPath}`);
    updatedLines.push(JSON.stringify({ ...parsed, ...fingerprint }));
  }

  writeFileSync(inputPath, `${updatedLines.join('\n')}\n`, 'utf8');
  console.log(`updated ${updatedLines.length} primitive fingerprints in ${relative(REPOSITORY_ROOT, inputPath)}`);
}

main();
