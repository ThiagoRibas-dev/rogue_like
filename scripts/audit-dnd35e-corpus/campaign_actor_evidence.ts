import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AuditArtifactIndex, AuditArtifactMatch, AuditSourceEntry, CampaignActorEvidenceRecord } from './types.ts';

const CAMPAIGN_ROOT = 'public/data/campaigns';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCampaignEntityRecords(
  repositoryRoot: string
): readonly { campaignId: string; actorId: string; actorName: string; sourcePath: string }[] {
  const campaignRootPath = join(repositoryRoot, CAMPAIGN_ROOT);
  if (!existsSync(campaignRootPath)) return [];

  const actors: { campaignId: string; actorId: string; actorName: string; sourcePath: string }[] = [];
  for (const campaignId of readdirSync(campaignRootPath).sort()) {
    const sourcePath = join(CAMPAIGN_ROOT, campaignId, 'entities.json');
    const absolutePath = join(repositoryRoot, sourcePath);
    if (!existsSync(absolutePath)) continue;

    const parsed: unknown = JSON.parse(readFileSync(absolutePath, 'utf8'));
    if (!isRecord(parsed)) continue;
    for (const [key, value] of Object.entries(parsed).sort(([left], [right]) => left.localeCompare(right))) {
      if (!isRecord(value) || value['isActor'] !== true) continue;
      const actorId = typeof value['id'] === 'string' ? value['id'] : key;
      const actorName = typeof value['name'] === 'string' ? value['name'] : actorId;
      actors.push({ campaignId, actorId, actorName, sourcePath });
    }
  }
  return actors;
}

function collectRegistryMatches(artifactIndex: AuditArtifactIndex, actorId: string): readonly AuditArtifactMatch[] {
  const matches: AuditArtifactMatch[] = [];
  for (const artifacts of artifactIndex.byRegistry.values()) {
    for (const artifact of artifacts) {
      if (artifact.artifactId === actorId) matches.push(artifact);
    }
  }
  return matches.sort((left, right) =>
    left.registry === right.registry
      ? left.artifactId.localeCompare(right.artifactId)
      : left.registry.localeCompare(right.registry)
  );
}

function collectCanonicalSourceEntryIds(auditEntries: readonly AuditSourceEntry[], actorId: string): readonly string[] {
  const entryIds = new Set<string>();
  for (const entry of auditEntries) {
    if (entry.gameArtifacts.some((artifact) => artifact.artifactId === actorId)) entryIds.add(entry.entryId);
  }
  return [...entryIds].sort();
}

/**
 * Builds campaign-actor reverse-gap evidence rows.
 *
 * Campaign actors are evidence only. A row never proves generic monster or rules
 * parity; it records exact ruleset-registry and canonical-source candidates by ID.
 *
 * @param repositoryRoot Repository root used for campaign discovery.
 * @param artifactIndex Domain-scoped live registry artifact index.
 * @param auditEntries All generated canonical source-entry ledger records.
 * @returns Deterministically sorted campaign-actor evidence rows.
 */
export function buildCampaignActorEvidence(
  repositoryRoot: string,
  artifactIndex: AuditArtifactIndex,
  auditEntries: readonly AuditSourceEntry[]
): readonly CampaignActorEvidenceRecord[] {
  const actors = readCampaignEntityRecords(repositoryRoot);
  return actors.map((actor) => {
    const rulesetRegistryMatches = collectRegistryMatches(artifactIndex, actor.actorId);
    const canonicalSourceEntryIds = collectCanonicalSourceEntryIds(auditEntries, actor.actorId);
    const classification =
      rulesetRegistryMatches.length > 0 && canonicalSourceEntryIds.length > 0
        ? 'canonical-and-ruleset'
        : rulesetRegistryMatches.length > 0
          ? 'ruleset-artifact'
          : canonicalSourceEntryIds.length > 0
            ? 'canonical-source-backed'
            : 'campaign-only';
    return {
      campaignId: actor.campaignId,
      actorId: actor.actorId,
      actorName: actor.actorName,
      sourcePath: actor.sourcePath,
      rulesetRegistryMatches,
      canonicalSourceEntryIds,
      classification
    };
  });
}
