/**
 * Deterministic lane generator, runtime absorption digest builder, and
 * completed-row lineage refresher for the D&D 3.5e corpus catalogue audit.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePrimitiveFamilyFingerprint } from './normalize_primitive_fingerprints.ts';
import { REPOSITORY_ROOT } from './source_inventory.ts';
import type { AuditDomainId, AuditInventorySummary, AuditSourceEntry } from './types.ts';

export const AUDIT_ROOT = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus/catalogue/audit');
export const STAGING_ROOT = join(REPOSITORY_ROOT, '.staging');
export const LANES_ROOT = join(STAGING_ROOT, 'lanes');

const DOMAIN_ORDER: readonly AuditDomainId[] = [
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

export interface PrimitiveFamilyRow {
  readonly familyId: string;
  readonly tier: 'console' | 'cartridge';
  readonly spoc: readonly string[];
  readonly runtimeEntryPoints: readonly string[];
  readonly schemas: readonly string[];
  readonly runtimeFingerprint: string;
}

export interface AnchorDiagnostic {
  readonly ownerId: string;
  readonly field: string;
  readonly reference: string;
  readonly reason: 'missing-file' | 'missing-symbol';
}

export interface FamilyChangeRecord {
  readonly familyId: string;
  readonly tier: 'console' | 'cartridge';
  readonly recordedFingerprint: string;
  readonly liveFingerprint: string;
}

export interface SubLaneDescriptor {
  readonly laneId: string;
  readonly domain: AuditDomainId;
  readonly rowCount: number;
  readonly firstEntryId: string;
  readonly lastEntryId: string;
  readonly inputPath: string;
  readonly patchPath: string;
}

function readJsonLines<T>(path: string): readonly T[] {
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, 'utf8').trim();
  if (raw.length === 0) return [];
  return raw.split('\n').map((line) => JSON.parse(line) as T);
}

function writeJsonLines(path: string, rows: readonly unknown[]): void {
  const content = rows.map((row) => JSON.stringify(row)).join('\n');
  writeFileSync(path, content.length > 0 ? `${content}\n` : '', 'utf8');
}

/** Computes the global runtime SHA-256 fingerprint across audited TypeScript roots. */
export function computeGlobalRuntimeFingerprint(): string {
  const hash = createHash('sha256');
  const roots = ['src/core', 'src/systems', 'src/rulesets/dnd35e', 'src/types', 'src/constants'];
  const files: string[] = [];

  const visit = (relativePath: string): void => {
    const absolutePath = join(REPOSITORY_ROOT, relativePath);
    let stats: ReturnType<typeof statSync>;
    try {
      stats = statSync(absolutePath);
    } catch {
      return;
    }
    if (stats.isDirectory()) {
      for (const name of readdirSync(absolutePath).sort()) visit(`${relativePath}/${name}`);
      return;
    }
    if (stats.isFile() && relativePath.endsWith('.ts')) files.push(relativePath);
  };

  for (const root of roots) visit(root);
  for (const path of files.sort()) {
    hash.update(path);
    hash.update('\0');
    hash.update(readFileSync(join(REPOSITORY_ROOT, path)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** Loads all registered Console and Cartridge primitive families and their live fingerprints. */
export function loadPrimitiveFamilyMap(): ReadonlyMap<string, PrimitiveFamilyRow> {
  const consoleRows = readJsonLines<PrimitiveFamilyRow>(join(AUDIT_ROOT, 'primitives-console.jsonl'));
  const cartridgeRows = readJsonLines<PrimitiveFamilyRow>(join(AUDIT_ROOT, 'primitives-cartridge.jsonl'));
  const map = new Map<string, PrimitiveFamilyRow>();
  for (const row of [...consoleRows, ...cartridgeRows]) {
    map.set(row.familyId, row);
  }
  return map;
}

function toStringList(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return [];
}

/** Audits file#symbol references across primitive and gap registries against current working tree. */
export function auditRegistryAnchors(): readonly AnchorDiagnostic[] {
  const diagnostics: AnchorDiagnostic[] = [];
  const checkRef = (ownerId: string, field: string, ref: string): void => {
    const cleaned = (ref.split(/\s+[—–-]\s+/, 1)[0] ?? ref).trim();
    const hashIdx = cleaned.indexOf('#');
    const relPath = (hashIdx >= 0 ? cleaned.slice(0, hashIdx) : cleaned).trim();
    const symbol = hashIdx >= 0 ? cleaned.slice(hashIdx + 1).trim() : '';
    if (relPath.length === 0) return;
    const absPath = join(REPOSITORY_ROOT, relPath);
    if (!existsSync(absPath)) {
      diagnostics.push({ ownerId, field, reference: ref, reason: 'missing-file' });
      return;
    }
    if (symbol.length > 0 && !symbol.includes(' ')) {
      const content = readFileSync(absPath, 'utf8');
      if (!content.includes(symbol)) {
        diagnostics.push({ ownerId, field, reference: ref, reason: 'missing-symbol' });
      }
    }
  };

  for (const file of ['primitives-console.jsonl', 'primitives-cartridge.jsonl']) {
    for (const row of readJsonLines<PrimitiveFamilyRow>(join(AUDIT_ROOT, file))) {
      for (const ref of toStringList(row.spoc)) checkRef(row.familyId, 'spoc', ref);
      for (const ref of toStringList(row.runtimeEntryPoints)) checkRef(row.familyId, 'runtimeEntryPoints', ref);
      for (const ref of toStringList(row.schemas)) checkRef(row.familyId, 'schemas', ref);
    }
  }
  for (const file of ['gaps-console.jsonl', 'gaps-cartridge.jsonl']) {
    for (const row of readJsonLines<{ readonly gapId: string; readonly existingSpocToExtend: unknown }>(
      join(AUDIT_ROOT, file)
    )) {
      for (const ref of toStringList(row.existingSpocToExtend)) checkRef(row.gapId, 'existingSpocToExtend', ref);
    }
  }
  return diagnostics;
}

/** Computes which primitive families have changed fingerprints between recorded JSONL and live working tree. */
export function detectChangedPrimitiveFamilies(): readonly FamilyChangeRecord[] {
  const changes: FamilyChangeRecord[] = [];
  const families = loadPrimitiveFamilyMap();
  for (const row of families.values()) {
    const normalized = normalizePrimitiveFamilyFingerprint(row);
    const live = normalized ? normalized.runtimeFingerprint : row.runtimeFingerprint;
    if (live !== row.runtimeFingerprint) {
      changes.push({
        familyId: row.familyId,
        tier: row.tier,
        recordedFingerprint: row.runtimeFingerprint,
        liveFingerprint: live
      });
    }
  }
  return changes;
}

/** Refreshes `reviewedRuntimeFingerprint` on completed ledger rows and updates `inventory.json`. */
export function refreshCompletedRowLineage(): { readonly updatedRowCount: number; readonly runtimeFingerprint: string } {
  const globalFp = computeGlobalRuntimeFingerprint();
  const families = loadPrimitiveFamilyMap();
  let updatedRowCount = 0;

  for (const domain of DOMAIN_ORDER) {
    const ledgerPath = join(AUDIT_ROOT, `${domain}.jsonl`);
    const rows = readJsonLines<AuditSourceEntry>(ledgerPath);
    const updatedRows = rows.map((row): AuditSourceEntry => {
      if (row.reviewStatus !== 'complete' || row.readiness === 'not-reviewed') return row;
      const familyFps = [...new Set(row.mechanicFamilies)]
        .map((id) => families.get(id)?.runtimeFingerprint)
        .filter((fp): fp is string => typeof fp === 'string' && fp.length > 0)
        .sort();
      const targetFp = familyFps.length > 0 ? familyFps.join(',') : globalFp;
      if (row.reviewedRuntimeFingerprint === targetFp) return row;
      updatedRowCount += 1;
      return {
        ...row,
        reviewedRuntimeFingerprint: targetFp
      };
    });
    writeJsonLines(ledgerPath, updatedRows);
  }

  const inventoryPath = join(AUDIT_ROOT, 'inventory.json');
  const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8')) as AuditInventorySummary;
  const refreshedInventory: AuditInventorySummary = {
    ...inventory,
    runtimeFingerprint: globalFp
  };
  writeFileSync(inventoryPath, `${JSON.stringify(refreshedInventory, null, 2)}\n`, 'utf8');

  return { updatedRowCount, runtimeFingerprint: globalFp };
}
