import type { AuditArtifactIndex, AuditDomainId, AuditSourceEntry, ReverseGapRecord } from './types.ts';

function artifactKey(registry: string, artifactId: string): string {
  return `${registry}:${artifactId}`;
}

function sourceMatchesByArtifact(
  auditEntries: readonly AuditSourceEntry[]
): ReadonlyMap<string, readonly AuditDomainId[]> {
  const matches = new Map<string, AuditDomainId[]>();

  for (const entry of auditEntries) {
    for (const artifact of entry.gameArtifacts) {
      const key = artifactKey(artifact.registry, artifact.artifactId);
      const domains = matches.get(key) ?? [];
      if (!domains.includes(entry.domain)) domains.push(entry.domain);
      matches.set(key, domains);
    }
  }

  return matches;
}

/**
 * Builds reverse-gap rows for implemented artifacts with no canonical source entry.
 *
 * A row is emitted only when an artifact has no exact, alias, or related candidate
 * in any domain ledger. Similarity is never used as a match.
 *
 * @param artifactIndex Domain-scoped live registry artifact index.
 * @param auditEntries All generated canonical source-entry ledger records.
 * @param searchedDomainIds Audit domains included in the reverse-source search.
 * @returns Deterministically sorted reverse-gap rows.
 */
export function buildReverseGapLedger(
  artifactIndex: AuditArtifactIndex,
  auditEntries: readonly AuditSourceEntry[],
  searchedDomainIds: readonly AuditDomainId[]
): readonly ReverseGapRecord[] {
  const sourceMatches = sourceMatchesByArtifact(auditEntries);
  const reverseGaps: ReverseGapRecord[] = [];

  for (const [registry, artifacts] of artifactIndex.byRegistry) {
    for (const artifact of artifacts) {
      const key = artifactKey(registry, artifact.artifactId);
      if (sourceMatches.has(key)) continue;
      reverseGaps.push({
        artifactId: artifact.artifactId,
        registry,
        artifactName: artifact.artifactName,
        artifactPath: artifact.artifactPath,
        presence: 'game-only',
        readiness: 'not-reviewed',
        reviewStatus: 'pending',
        searchedDomainIds
      });
    }
  }

  return reverseGaps.sort((left, right) => {
    if (left.registry !== right.registry) return left.registry.localeCompare(right.registry);
    if (left.artifactName !== right.artifactName) return left.artifactName.localeCompare(right.artifactName);
    return left.artifactId.localeCompare(right.artifactId);
  });
}
