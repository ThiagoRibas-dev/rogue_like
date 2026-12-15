import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditOrphanExports } from '../../scripts/audit-orphan-exports.ts';

describe('Automated Orphan & Test-Only Runtime Export Auditor (scripts/audit-orphan-exports.ts)', () => {
  test('distinguishes live runtime exports, test-only runtime orphans, and completely dead exports', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orphan-audit-'));
    try {
      const srcDir = path.join(tmpRoot, 'src');
      const testsDir = path.join(tmpRoot, 'tests');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.mkdirSync(testsDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'math.ts'),
        [
          'export function liveHelper(x: number): number { return x + 1; }',
          'export function testOnlyOrphan(x: number): number { return x * 2; }',
          'export function completelyDead(x: number): number { return x - 1; }'
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(srcDir, 'consumer.ts'),
        ['import { liveHelper } from "./math.ts";', 'export const VALUE = liveHelper(41);'].join('\n')
      );
      fs.writeFileSync(
        path.join(testsDir, 'math.test.ts'),
        ['import { testOnlyOrphan } from "../src/math.ts";', 'console.log(testOnlyOrphan(5));'].join('\n')
      );

      const report = auditOrphanExports(tmpRoot);
      expect(report.totalRuntimeExports).toBe(3);
      expect(report.testOnlyExports.map((e) => e.name)).toEqual(['testOnlyOrphan']);
      expect(report.deadExports.map((e) => e.name)).toEqual(['completelyDead']);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('treats exported helpers invoked intra-file by live exports as live without masking dead chains', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orphan-intra-'));
    try {
      const srcDir = path.join(tmpRoot, 'src');
      const testsDir = path.join(tmpRoot, 'tests');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.mkdirSync(testsDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'resolver.ts'),
        [
          'export function innerLiveHelper(x: number): number { return x + 10; }',
          'function privateBridge(x: number): number { return innerLiveHelper(x); }',
          'export function outerLiveEntry(x: number): number { return privateBridge(x); }',
          'export function innerDeadHelper(x: number): number { return x - 10; }',
          'export function outerDeadEntry(x: number): number { return innerDeadHelper(x); }'
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(srcDir, 'caller.ts'),
        ['import { outerLiveEntry } from "./resolver.ts";', 'export const RESULT = outerLiveEntry(5);'].join('\n')
      );
      fs.writeFileSync(
        path.join(testsDir, 'resolver.test.ts'),
        ['import { innerLiveHelper } from "../src/resolver.ts";', 'console.log(innerLiveHelper(1));'].join('\n')
      );

      const report = auditOrphanExports(tmpRoot);
      expect(report.totalRuntimeExports).toBe(4);
      expect(report.liveExportsCount).toBe(2);
      expect(report.testOnlyExports).toEqual([]);
      expect(report.deadExports.map((e) => e.name)).toEqual(['innerDeadHelper', 'outerDeadEntry']);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
