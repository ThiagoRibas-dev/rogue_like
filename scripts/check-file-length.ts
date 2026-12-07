import fs from 'node:fs';
import path from 'node:path';

/** Maximum recommended line count per file before triggering a warning (AGENTS.md Rule 8). */
const MAX_RECOMMENDED_LINES = 300;

/** Root source directory to analyze. */
const SRC_DIR = path.resolve(process.cwd(), 'src');

/** ANSI terminal color codes for styled output. */
const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m'
} as const;

export interface FileLengthReport {
  readonly filePath: string;
  readonly relativePath: string;
  readonly lines: number;
}

export interface FileLengthCheckResult {
  readonly scannedFiles: ReadonlyArray<FileLengthReport>;
  readonly warnings: ReadonlyArray<FileLengthReport>;
}

/**
 * Recursively collects all TypeScript source files under a directory, ignoring declaration files.
 *
 * @param dir Target directory.
 * @returns Array of absolute file paths.
 */
export function collectTsFiles(dir: string): ReadonlyArray<string> {
  const results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (
      entry.isFile() &&
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.d.ts')
    ) {
      results.push(fullPath);
    }
  }

  return results;
}

/**
 * Analyzes file lengths for all TypeScript source files in `targetDir` and prints a warning report.
 *
 * @param targetDir Root directory to scan (defaults to `src/`).
 * @param maxLines Maximum recommended lines per file (defaults to `300`).
 * @returns Structured report of scanned files and files exceeding `maxLines`.
 */
export function runFileLengthCheck(
  targetDir: string = SRC_DIR,
  maxLines: number = MAX_RECOMMENDED_LINES
): FileLengthCheckResult {
  const files = collectTsFiles(targetDir);
  const reports: FileLengthReport[] = [];

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf-8');
    const lines = content.split('\n').length;
    reports.push({
      filePath: file,
      relativePath: path.relative(process.cwd(), file),
      lines
    });
  }

  const warnings = reports.filter((r) => r.lines > maxLines);
  warnings.sort((a, b) => b.lines - a.lines);

  console.log(`\n${ANSI.bold}${ANSI.cyan}====================================${ANSI.reset}`);
  console.log(`${ANSI.bold}File Length Check (AGENTS.md Rule 8: target <= ${maxLines} lines)${ANSI.reset}`);
  console.log(`${ANSI.cyan}====================================${ANSI.reset}`);
  console.log(`Scanned ${ANSI.bold}${files.length}${ANSI.reset} TypeScript files under ${ANSI.gray}src/${ANSI.reset}`);

  if (warnings.length === 0) {
    console.log(`\n${ANSI.green}✔ All TypeScript files in src/ are under ${maxLines} lines!${ANSI.reset}\n`);
  } else {
    console.log(
      `\n${ANSI.yellow}⚠ Found ${warnings.length} file(s) exceeding ${maxLines} lines:${ANSI.reset}`
    );
    for (const w of warnings) {
      console.log(`  ${ANSI.yellow}•${ANSI.reset} ${w.relativePath} ${ANSI.gray}(${w.lines} lines)${ANSI.reset}`);
    }
    console.log(
      `\n${ANSI.gray}Note: This is an advisory check to encourage modularity. Existing files will be incrementally decomposed.${ANSI.reset}\n`
    );
  }

  return {
    scannedFiles: reports,
    warnings
  };
}

if (import.meta.main) {
  runFileLengthCheck();
}
