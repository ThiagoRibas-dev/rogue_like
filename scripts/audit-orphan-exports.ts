/**
 * @file Automated Orphan & Test-Only Runtime Export Auditor (`M221A`).
 * Walks `src/`, `tests/`, and `scripts/` using the TypeScript AST to classify exported
 * runtime functions into live runtime exports, test-only runtime orphans, and completely
 * dead exports while resolving re-export chains transitively and honoring `@public-api`
 * and `@test-helper` JSDoc annotations.
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/** Single exported runtime symbol record produced by `auditOrphanExports`. */
export interface OrphanExportEntry {
  readonly file: string;
  readonly name: string;
  readonly line: number;
}

/** Structured audit summary returned by `auditOrphanExports`. */
export interface OrphanExportAuditReport {
  readonly totalRuntimeExports: number;
  readonly liveExportsCount: number;
  readonly testOnlyExports: ReadonlyArray<OrphanExportEntry>;
  readonly deadExports: ReadonlyArray<OrphanExportEntry>;
}

interface ExportDeclarationRecord {
  readonly file: string;
  readonly name: string;
  readonly line: number;
  readonly exempt: boolean;
}

interface ReExportEdge {
  readonly fromFile: string;
  readonly exportedName: string;
  readonly targetFile: string;
  readonly importedName: string;
}

const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules', 'dist', '.git', '.vite', 'coverage']);

const RUNTIME_ENTRY_FILES: ReadonlySet<string> = new Set([
  'src/main.ts',
  'src/workers/world_sim.worker.ts',
  'src/workers/chunk_gen.worker.ts'
]);

function toPosixRelative(rootDir: string, absPath: string): string {
  return path.relative(rootDir, absPath).split(path.sep).join('/');
}

function walkTsFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const results: string[] = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      results.push(full);
    }
  }
  return results;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function hasExemptJsDocTag(sourceFile: ts.SourceFile, node: ts.Node): boolean {
  const fullText = sourceFile.getFullText();
  const leadingRanges = ts.getLeadingCommentRanges(fullText, node.getFullStart()) ?? [];
  for (const range of leadingRanges) {
    const comment = fullText.slice(range.pos, range.end);
    if (comment.includes('@public-api') || comment.includes('@test-helper')) {
      return true;
    }
  }
  return false;
}

function resolveRelativeModule(rootDir: string, importerAbs: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  const baseDir = path.dirname(importerAbs);
  const rawTarget = path.resolve(baseDir, specifier);
  const candidates = [
    rawTarget,
    `${rawTarget}.ts`,
    `${rawTarget}.tsx`,
    rawTarget.replace(/\.js$/, '.ts'),
    rawTarget.replace(/\.jsx$/, '.tsx'),
    path.join(rawTarget, 'index.ts'),
    path.join(rawTarget, 'index.tsx')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
      return toPosixRelative(rootDir, cand);
    }
  }
  return undefined;
}

function isRuntimeFunctionInitializer(init: ts.Expression | undefined): boolean {
  if (!init) return false;
  let unwrapped: ts.Expression = init;
  while (ts.isParenthesizedExpression(unwrapped) || ts.isAsExpression(unwrapped) || ts.isSatisfiesExpression(unwrapped)) {
    unwrapped = unwrapped.expression;
  }
  return ts.isArrowFunction(unwrapped) || ts.isFunctionExpression(unwrapped);
}

function collectReferencedIdentifiers(rootNode: ts.Node): Set<string> {
  const refs = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node)) return;
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const isNonValueName =
        parent !== undefined &&
        ((ts.isPropertyAccessExpression(parent) && parent.name === node) ||
          (ts.isPropertyAssignment(parent) && parent.name === node) ||
          (ts.isMethodDeclaration(parent) && parent.name === node) ||
          (ts.isParameter(parent) && parent.name === node) ||
          (ts.isVariableDeclaration(parent) && parent.name === node) ||
          (ts.isFunctionDeclaration(parent) && parent.name === node) ||
          (ts.isBindingElement(parent) && parent.name === node && parent.propertyName !== undefined) ||
          (ts.isLabeledStatement(parent) && parent.label === node));
      if (!isNonValueName) {
        refs.add(node.text);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(rootNode, visit);
  return refs;
}

/**
 * Scans `src/`, `tests/`, and `scripts/` under `rootDir` to identify exported runtime
 * functions that are only imported by tests (`testOnlyExports`) or never imported anywhere
 * (`deadExports`).
 *
 * @param rootDir Workspace root directory containing `src/` and optionally `tests/` and `scripts/`.
 * @returns Structured `OrphanExportAuditReport`.
 */
export function auditOrphanExports(rootDir: string = process.cwd()): OrphanExportAuditReport {
  const srcAbs = path.join(rootDir, 'src');
  const testsAbs = path.join(rootDir, 'tests');
  const scriptsAbs = path.join(rootDir, 'scripts');

  const srcFiles = walkTsFiles(srcAbs);
  const testFiles = walkTsFiles(testsAbs);
  const scriptFiles = walkTsFiles(scriptsAbs);

  const exportsByKey = new Map<string, ExportDeclarationRecord>();
  const reExports: ReExportEdge[] = [];
  const starReExports = new Map<string, string[]>();
  const directSrcImports = new Map<string, Set<string>>();
  const directTestOrScriptImports = new Map<string, Set<string>>();
  const namespaceImportsInSrc = new Set<string>();
  const namespaceImportsInTests = new Set<string>();
  const intraFileRefs = new Map<string, Set<string>>();
  const topLevelSideEffectRefs = new Map<string, Set<string>>();

  const recordImport = (
    targetMap: Map<string, Set<string>>,
    targetFile: string,
    symbolName: string
  ): void => {
    let set = targetMap.get(targetFile);
    if (!set) {
      set = new Set<string>();
      targetMap.set(targetFile, set);
    }
    set.add(symbolName);
  };

  const scanFile = (absPath: string, bucket: 'src' | 'test_or_script'): void => {
    const relPath = toPosixRelative(rootDir, absPath);
    const text = fs.readFileSync(absPath, 'utf8');
    const scriptKind = absPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(absPath, text, ts.ScriptTarget.Latest, true, scriptKind);

    const isEntryFile = RUNTIME_ENTRY_FILES.has(relPath);

    for (const stmt of sf.statements) {
      // 1. Collect declared runtime function exports and intra-file reference edges in src/
      if (bucket === 'src') {
        if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
          const name = stmt.name.text;
          intraFileRefs.set(`${relPath}::${name}`, collectReferencedIdentifiers(stmt.body));
          if (!isEntryFile && hasExportModifier(stmt)) {
            const line = sf.getLineAndCharacterOfPosition(stmt.name.getStart(sf)).line + 1;
            exportsByKey.set(`${relPath}::${name}`, {
              file: relPath,
              name,
              line,
              exempt: hasExemptJsDocTag(sf, stmt)
            });
          }
        } else if (ts.isVariableStatement(stmt)) {
          const isExported = hasExportModifier(stmt);
          const exempt = isExported && hasExemptJsDocTag(sf, stmt);
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name) && decl.initializer) {
              const name = decl.name.text;
              intraFileRefs.set(`${relPath}::${name}`, collectReferencedIdentifiers(decl.initializer));
              if (!isEntryFile && isExported && isRuntimeFunctionInitializer(decl.initializer)) {
                const line = sf.getLineAndCharacterOfPosition(decl.name.getStart(sf)).line + 1;
                exportsByKey.set(`${relPath}::${name}`, { file: relPath, name, line, exempt });
              }
            }
          }
        } else if (ts.isExpressionStatement(stmt)) {
          const refs = collectReferencedIdentifiers(stmt);
          if (refs.size > 0) {
            let set = topLevelSideEffectRefs.get(relPath);
            if (!set) {
              set = new Set<string>();
              topLevelSideEffectRefs.set(relPath, set);
            }
            for (const r of refs) set.add(r);
          }
        }
      }

      // 2. Collect imports
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        if (stmt.importClause?.isTypeOnly) continue;
        const resolved = resolveRelativeModule(rootDir, absPath, stmt.moduleSpecifier.text);
        if (!resolved) continue;
        const importMap = bucket === 'src' ? directSrcImports : directTestOrScriptImports;
        const nsSet = bucket === 'src' ? namespaceImportsInSrc : namespaceImportsInTests;

        const clause = stmt.importClause;
        if (!clause) continue;
        if (clause.name) {
          recordImport(importMap, resolved, 'default');
        }
        const bindings = clause.namedBindings;
        if (!bindings) continue;
        if (ts.isNamespaceImport(bindings)) {
          nsSet.add(resolved);
        } else if (ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            if (el.isTypeOnly) continue;
            const importedName = el.propertyName ? el.propertyName.text : el.name.text;
            recordImport(importMap, resolved, importedName);
          }
        }
      }

      // 3. Collect re-exports (`export { a, b as c } from './x'` and `export * from './x'`)
      if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        if (stmt.isTypeOnly) continue;
        const resolved = resolveRelativeModule(rootDir, absPath, stmt.moduleSpecifier.text);
        if (!resolved) continue;
        if (!stmt.exportClause) {
          const list = starReExports.get(relPath) ?? [];
          list.push(resolved);
          starReExports.set(relPath, list);
        } else if (ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            if (el.isTypeOnly) continue;
            const importedName = el.propertyName ? el.propertyName.text : el.name.text;
            const exportedName = el.name.text;
            reExports.push({
              fromFile: relPath,
              exportedName,
              targetFile: resolved,
              importedName
            });
          }
        }
      }
    }
  };

  for (const f of srcFiles) scanFile(f, 'src');
  for (const f of testFiles) scanFile(f, 'test_or_script');
  for (const f of scriptFiles) scanFile(f, 'test_or_script');

  // Propagate imports transitively across re-export edges (`hub -> origin`)
  const propagateImports = (
    importMap: Map<string, Set<string>>,
    nsSet: Set<string>
  ): void => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const edge of reExports) {
        const hubSymbols = importMap.get(edge.fromFile);
        const hubImported =
          nsSet.has(edge.fromFile) || (hubSymbols !== undefined && hubSymbols.has(edge.exportedName));
        if (hubImported) {
          let targetSet = importMap.get(edge.targetFile);
          if (!targetSet) {
            targetSet = new Set<string>();
            importMap.set(edge.targetFile, targetSet);
          }
          if (!targetSet.has(edge.importedName)) {
            targetSet.add(edge.importedName);
            changed = true;
          }
        }
      }
      for (const [hubFile, targets] of starReExports.entries()) {
        if (nsSet.has(hubFile)) {
          for (const target of targets) {
            if (!nsSet.has(target)) {
              nsSet.add(target);
              changed = true;
            }
          }
        }
        const hubSymbols = importMap.get(hubFile);
        if (hubSymbols) {
          for (const target of targets) {
            let targetSet = importMap.get(target);
            if (!targetSet) {
              targetSet = new Set<string>();
              importMap.set(target, targetSet);
            }
            for (const sym of hubSymbols) {
              if (!targetSet.has(sym)) {
                targetSet.add(sym);
                changed = true;
              }
            }
          }
        }
      }
    }
  };

  propagateImports(directSrcImports, namespaceImportsInSrc);
  propagateImports(directTestOrScriptImports, namespaceImportsInTests);

  // Propagate liveness across intra-file call chains from live src/ symbols (e.g., live export -> helper export)
  const liveSrcKeys = new Set<string>();
  const queue: string[] = [];
  const enqueueLive = (file: string, name: string): void => {
    const key = `${file}::${name}`;
    if (liveSrcKeys.has(key)) return;
    liveSrcKeys.add(key);
    queue.push(key);
  };

  for (const [file, syms] of directSrcImports.entries()) {
    for (const sym of syms) {
      enqueueLive(file, sym);
    }
    const sideEffects = topLevelSideEffectRefs.get(file);
    if (sideEffects) {
      for (const sym of sideEffects) enqueueLive(file, sym);
    }
  }
  for (const file of namespaceImportsInSrc) {
    for (const key of intraFileRefs.keys()) {
      if (key.startsWith(`${file}::`)) {
        enqueueLive(file, key.slice(file.length + 2));
      }
    }
  }
  for (const entryFile of RUNTIME_ENTRY_FILES) {
    for (const key of intraFileRefs.keys()) {
      if (key.startsWith(`${entryFile}::`)) {
        enqueueLive(entryFile, key.slice(entryFile.length + 2));
      }
    }
    const sideEffects = topLevelSideEffectRefs.get(entryFile);
    if (sideEffects) {
      for (const sym of sideEffects) enqueueLive(entryFile, sym);
    }
  }

  while (queue.length > 0) {
    const currentKey = queue.pop()!;
    const refs = intraFileRefs.get(currentKey);
    if (!refs) continue;
    const sepIdx = currentKey.lastIndexOf('::');
    const file = currentKey.slice(0, sepIdx);
    for (const refName of refs) {
      const targetKey = `${file}::${refName}`;
      if (intraFileRefs.has(targetKey) || exportsByKey.has(targetKey)) {
        enqueueLive(file, refName);
      }
    }
  }

  const testOnlyExports: OrphanExportEntry[] = [];
  const deadExports: OrphanExportEntry[] = [];
  let totalRuntimeExports = 0;
  let liveExportsCount = 0;

  const sortedRecords = Array.from(exportsByKey.values()).sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.name.localeCompare(b.name)
  );

  for (const rec of sortedRecords) {
    if (rec.exempt) continue;
    totalRuntimeExports += 1;

    const usedInSrc =
      namespaceImportsInSrc.has(rec.file) || liveSrcKeys.has(`${rec.file}::${rec.name}`);
    if (usedInSrc) {
      liveExportsCount += 1;
      continue;
    }

    const usedInTestsOrScripts =
      namespaceImportsInTests.has(rec.file) || (directTestOrScriptImports.get(rec.file)?.has(rec.name) ?? false);
    if (usedInTestsOrScripts) {
      testOnlyExports.push({ file: rec.file, name: rec.name, line: rec.line });
    } else {
      deadExports.push({ file: rec.file, name: rec.name, line: rec.line });
    }
  }

  return {
    totalRuntimeExports,
    liveExportsCount,
    testOnlyExports,
    deadExports
  };
}

if (import.meta.main) {
  const strict = process.argv.includes('--strict');
  const report = auditOrphanExports(process.cwd());
  console.log(
    `[audit-orphan-exports] Runtime function exports: ${report.totalRuntimeExports} total | ${report.liveExportsCount} live | ${report.testOnlyExports.length} test-only | ${report.deadExports.length} dead`
  );
  if (report.testOnlyExports.length > 0 && process.argv.includes('--verbose')) {
    console.log('\nTest-only runtime exports:');
    for (const entry of report.testOnlyExports) {
      console.log(`  - ${entry.file}:${entry.line} (${entry.name})`);
    }
  }
  if (report.deadExports.length > 0 && process.argv.includes('--verbose')) {
    console.log('\nDead runtime exports:');
    for (const entry of report.deadExports) {
      console.log(`  - ${entry.file}:${entry.line} (${entry.name})`);
    }
  }
  if (strict && (report.testOnlyExports.length > 0 || report.deadExports.length > 0)) {
    process.exit(1);
  }
}
