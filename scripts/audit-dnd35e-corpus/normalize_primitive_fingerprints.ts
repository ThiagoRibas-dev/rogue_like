import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPOSITORY_ROOT } from './source_inventory.ts';

interface PrimitiveFamilyRecord {
  readonly runtimeFingerprint: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readStringArray(record: Record<string, unknown>, field: string): readonly string[] {
  const value = record[field];
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') result.push(item);
  }
  return result;
}

function fileFromReference(reference: string): string | null {
  const path = reference.split('#', 1)[0] ?? '';
  return path.endsWith('.ts') || path.endsWith('.tsx') || path.endsWith('.json') ? path : null;
}

function governingFiles(entry: unknown): readonly string[] {
  if (!isRecord(entry)) return [];
  const files = new Set<string>();

  for (const reference of [...readStringArray(entry, 'spoc'), ...readStringArray(entry, 'schemas')]) {
    const file = fileFromReference(reference);
    if (file) files.add(file);
  }

  if (files.size === 0) {
    for (const reference of readStringArray(entry, 'runtimeEntryPoints')) {
      const file = fileFromReference(reference);
      if (file) files.add(file);
    }
  }

  return [...files].sort();
}

function computeFingerprint(files: readonly string[]): string {
  const hash = createHash('sha256');
  for (const file of files) {
    const absolutePath = join(REPOSITORY_ROOT, file);
    if (!existsSync(absolutePath)) throw new Error(`Missing governing primitive file: ${file}`);
    hash.update(file);
    hash.update('\u0000');
    hash.update(readFileSync(absolutePath));
    hash.update('\u0000');
  }
  return `sha256:${hash.digest('hex')}`;
}

/** Recomputes primitive-family fingerprints from the files that actually govern each family. */
export function normalizePrimitiveFamilyFingerprint(entry: unknown): PrimitiveFamilyRecord | null {
  if (!isRecord(entry)) return null;
  return {
    runtimeFingerprint: computeFingerprint(governingFiles(entry))
  };
}
