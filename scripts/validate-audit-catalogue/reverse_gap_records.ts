/**
 * Validation for game-only reverse-gap records.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, isStringArray, readJsonLines } from './jsonl.ts';
import { DOMAIN_IDS } from './domain_entries.ts';
import { AUDIT_ROOT, REPOSITORY_ROOT } from './paths.ts';

/**
 * Validates reverse gaps against live canonical domain artifacts and manifest counts.
 * @param globalRuntimeFingerprint Current whole-audit runtime fingerprint retained for signature symmetry.
 * @returns Human-readable validation errors.
 */
export function validateReverseGaps(globalRuntimeFingerprint: string): readonly string[] {
  void globalRuntimeFingerprint;
  const errors: string[] = [];
  const sourceMatchKeys = new Set<string>();
  const reversePath = join(AUDIT_ROOT, 'reverse-gaps.jsonl');
  const reverseGaps = readJsonLines(reversePath);

  for (const domain of DOMAIN_IDS) {
    for (const parsed of readJsonLines(join(AUDIT_ROOT, `${domain}.jsonl`))) {
      if (!isRecord(parsed) || !isStringArray(parsed['gameArtifacts'])) continue;
      for (const artifact of parsed['gameArtifacts']) {
        if (!isRecord(artifact)) continue;
        const registry = artifact['registry'];
        const artifactId = artifact['artifactId'];
        if (typeof registry === 'string' && typeof artifactId === 'string') {
          sourceMatchKeys.add(`${registry}:${artifactId}`);
        }
      }
    }
  }

  const seenKeys = new Set<string>();
  for (const parsed of reverseGaps) {
    if (!isRecord(parsed)) {
      errors.push('reverse gap is not an object');
      continue;
    }
    const registry = parsed['registry'];
    const artifactId = parsed['artifactId'];
    const artifactName = parsed['artifactName'];
    const artifactPath = parsed['artifactPath'];
    const presence = parsed['presence'];
    const readiness = parsed['readiness'];
    const reviewStatus = parsed['reviewStatus'];
    const searchedDomainIds = parsed['searchedDomainIds'];

    if (typeof registry !== 'string' || registry.length === 0) errors.push('reverse gap registry is invalid');
    if (typeof artifactId !== 'string' || artifactId.length === 0) errors.push('reverse gap artifactId is invalid');
    if (typeof artifactName !== 'string' || artifactName.length === 0)
      errors.push('reverse gap artifactName is invalid');
    if (typeof artifactPath !== 'string' || !existsSync(join(REPOSITORY_ROOT, artifactPath))) {
      errors.push(`reverse gap artifactPath does not exist: ${String(artifactPath)}`);
    }
    if (presence !== 'game-only') errors.push('reverse gap presence must be game-only');
    if (readiness !== 'not-reviewed') errors.push('reverse gap readiness must be not-reviewed until reviewed');
    if (reviewStatus !== 'pending') errors.push('reverse gap reviewStatus must be pending until reviewed');
    if (!isStringArray(searchedDomainIds)) errors.push('reverse gap searchedDomainIds must be a string array');

    if (typeof registry === 'string' && typeof artifactId === 'string') {
      const key = `${registry}:${artifactId}`;
      if (seenKeys.has(key)) errors.push(`duplicate reverse gap artifact: ${key}`);
      seenKeys.add(key);
      if (sourceMatchKeys.has(key)) errors.push(`reverse gap has a source match: ${key}`);
    }
  }

  const manifest = JSON.parse(readFileSync(join(AUDIT_ROOT, 'inventory.json'), 'utf8')) as unknown;
  if (!isRecord(manifest) || typeof manifest['totalReverseGameOnlyArtifacts'] !== 'number') {
    errors.push('inventory manifest is missing totalReverseGameOnlyArtifacts');
  } else if (manifest['totalReverseGameOnlyArtifacts'] !== reverseGaps.length) {
    errors.push('inventory manifest reverse gap count does not match reverse-gaps.jsonl');
  }

  return errors;
}
