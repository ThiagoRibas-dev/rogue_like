/**
 * Exact test-reference validation for audit primitive ledger evidence.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isStringArray } from './jsonl.ts';

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function testFilePath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/:\d+(?:-\d+)?$/, '')
    .trim();
}

/**
 * Validates `path::exact test title` references and verifies each title exists.
 *
 * @param value Unknown testEvidence field value.
 * @param label Ledger row label used in error messages.
 * @param repositoryRoot Repository root used to resolve test paths.
 * @returns Human-readable validation errors.
 */
export function validateTestEvidence(value: unknown, label: string, repositoryRoot: string): readonly string[] {
  if (!isStringArray(value)) return [`${label}: testEvidence must be a string array`];

  const errors: string[] = [];
  for (const reference of value) {
    const separator = reference.indexOf('::');
    if (separator < 0) {
      errors.push(`${label}: testEvidence must cite a path and exact test title: ${reference}`);
      continue;
    }

    const filePath = testFilePath(reference.slice(0, separator));
    const citation = normalizeWhitespace(reference.slice(separator + 2));
    const noteSeparator = citation.indexOf(' — ');
    const title = noteSeparator >= 0 ? citation.slice(0, noteSeparator) : citation;
    if (filePath.length === 0) errors.push(`${label}: testEvidence path is empty: ${reference}`);
    if (title.length === 0) errors.push(`${label}: testEvidence title is empty: ${reference}`);
    if (filePath.length === 0 || title.length === 0) continue;
    if (!existsSync(join(repositoryRoot, filePath))) {
      errors.push(`${label}: testEvidence references a missing path: ${filePath}`);
      continue;
    }

    const source = normalizeWhitespace(readFileSync(join(repositoryRoot, filePath), 'utf8'));
    if (!source.includes(citation) && !source.includes(title)) {
      errors.push(`${label}: testEvidence title is not an exact test title: ${reference}`);
    }
  }

  return errors;
}
