/**
 * Validation for campaign actor evidence records.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, isStringArray, readJsonLines } from './jsonl.ts';
import { AUDIT_ROOT, REPOSITORY_ROOT } from './paths.ts';

/**
 * Validates campaign actor evidence rows and their manifest count.
 * @param knownEntryIds Canonical domain entry IDs available for citation.
 * @returns Human-readable validation errors.
 */
export function validateCampaignActorEvidence(knownEntryIds: ReadonlySet<string>): readonly string[] {
  const errors: string[] = [];
  const rows = readJsonLines(join(AUDIT_ROOT, 'campaign-actor-evidence.jsonl'));
  const seenKeys = new Set<string>();

  for (const parsed of rows) {
    if (!isRecord(parsed)) {
      errors.push('campaign actor evidence row is not an object');
      continue;
    }
    const campaignId = parsed['campaignId'];
    const actorId = parsed['actorId'];
    const actorName = parsed['actorName'];
    const sourcePath = parsed['sourcePath'];
    const rulesetRegistryMatches = parsed['rulesetRegistryMatches'];
    const canonicalSourceEntryIds = parsed['canonicalSourceEntryIds'];
    const classification = parsed['classification'];

    if (typeof campaignId !== 'string' || campaignId.length === 0) errors.push('campaign actor campaignId is invalid');
    if (typeof actorId !== 'string' || actorId.length === 0) errors.push('campaign actor artifactId is invalid');
    if (typeof actorName !== 'string' || actorName.length === 0) errors.push('campaign actor artifactName is invalid');
    if (typeof sourcePath !== 'string' || !existsSync(join(REPOSITORY_ROOT, sourcePath))) {
      errors.push(`campaign actor sourcePath does not exist: ${String(sourcePath)}`);
    }
    if (!Array.isArray(rulesetRegistryMatches)) errors.push('campaign actor rulesetRegistryMatches must be an array');
    if (!isStringArray(canonicalSourceEntryIds))
      errors.push('campaign actor canonicalSourceEntryIds must be a string array');

    for (const entryId of isStringArray(canonicalSourceEntryIds) ? canonicalSourceEntryIds : []) {
      if (!knownEntryIds.has(entryId)) errors.push(`campaign actor cites unknown entry ID: ${entryId}`);
    }

    const hasRulesetMatch = Array.isArray(rulesetRegistryMatches) && rulesetRegistryMatches.length > 0;
    const hasCanonicalMatch = isStringArray(canonicalSourceEntryIds) && canonicalSourceEntryIds.length > 0;
    const classifications = [
      'canonical-and-ruleset',
      'ruleset-artifact',
      'canonical-source-backed',
      'campaign-only'
    ] as const;
    if (
      typeof classification !== 'string' ||
      !classifications.includes(classification as (typeof classifications)[number])
    ) {
      errors.push('campaign actor classification is invalid');
    } else if (classification === 'canonical-and-ruleset' && !(hasRulesetMatch && hasCanonicalMatch)) {
      errors.push('campaign actor classification requires both ruleset and canonical matches');
    } else if (classification === 'ruleset-artifact' && !(hasRulesetMatch && !hasCanonicalMatch)) {
      errors.push('campaign actor classification requires only ruleset matches');
    } else if (classification === 'canonical-source-backed' && !(!hasRulesetMatch && hasCanonicalMatch)) {
      errors.push('campaign actor classification requires only canonical matches');
    } else if (classification === 'campaign-only' && (hasRulesetMatch || hasCanonicalMatch)) {
      errors.push('campaign-only classification must not carry matches');
    }

    if (typeof campaignId === 'string' && typeof actorId === 'string') {
      const key = `${campaignId}:${actorId}`;
      if (seenKeys.has(key)) errors.push(`duplicate campaign actor evidence row: ${key}`);
      seenKeys.add(key);
    }
  }

  const manifest = JSON.parse(readFileSync(join(AUDIT_ROOT, 'inventory.json'), 'utf8')) as unknown;
  if (!isRecord(manifest) || typeof manifest['totalCampaignActorEvidenceRecords'] !== 'number') {
    errors.push('inventory manifest is missing totalCampaignActorEvidenceRecords');
  } else if (manifest['totalCampaignActorEvidenceRecords'] !== rows.length) {
    errors.push('inventory manifest campaign actor evidence count does not match campaign-actor-evidence.jsonl');
  }

  return errors;
}
