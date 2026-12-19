#!/usr/bin/env bun
/**
 * Generate deterministic D&D 3.5e corpus catalogue audit inventories.
 *
 * The generated records are review workspaces, not implementation claims. Each
 * canonical source option receives one row with source lineage, source quality,
 * deterministic artifact candidates, and a `not-reviewed` readiness placeholder.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildArtifactIndex,
  domainHasDirectArtifactRegistry,
  findArtifactMatches
} from './audit-dnd35e-corpus/registry_index.ts';
import { buildReverseGapLedger } from './audit-dnd35e-corpus/reverse_gaps.ts';
import { buildCampaignActorEvidence } from './audit-dnd35e-corpus/campaign_actor_evidence.ts';
import {
  applyAuditReviewLineage,
  loadKnownRuntimeFingerprints,
  loadPreviousAuditRecords
} from './audit-dnd35e-corpus/review_lineage.ts';
import { detectChangedPrimitiveFamilies } from './audit-dnd35e-corpus/lane_generator.ts';
import {
  extractDomainEntries,
  normalizeAuditTitle,
  readDomainSourceDocuments,
  REPOSITORY_ROOT
} from './audit-dnd35e-corpus/source_inventory.ts';
import type { ExtractedSourceEntry } from './audit-dnd35e-corpus/source_inventory.ts';
import type {
  AuditDomainId,
  AuditInventorySummary,
  AuditPresence,
  AuditSourceEntry,
  AuditSourceQuality
} from './audit-dnd35e-corpus/types.ts';

const OUTPUT_ROOT = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus/catalogue/audit');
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

function runGit(args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  }).trim();
}

/** Maps tracked repository paths to their current Git blob IDs. */
function buildGitBlobMap(): ReadonlyMap<string, string> {
  const output = runGit(['ls-files', '-s', '-z', '--', 'docs/dnd35e/corpus']);
  const map = new Map<string, string>();
  for (const line of output.split('\0')) {
    const match = /^(\d{6}) ([0-9a-f]{40}) \d+\t(.+)$/.exec(line);
    if (!match) continue;
    const blob = match[2];
    const path = match[3];
    if (blob && path) map.set(path, blob);
  }
  return map;
}

/** Computes a deterministic fingerprint for the runtime directories governing the audit. */
function computeRuntimeFingerprint(): string {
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

function makeStableEntryId(domain: AuditDomainId, extracted: ExtractedSourceEntry, duplicateNumber: number): string {
  const normalizedTitle = normalizeAuditTitle(extracted.title);
  if (duplicateNumber <= 1) return `${domain}:${normalizedTitle}`;
  const baseQualifier = extracted.sourceQualifier ?? extracted.sourceProvenance ?? extracted.sourceAnchor;
  if (!baseQualifier) {
    throw new Error(`Duplicate unqualified audit title: ${domain}:${normalizedTitle} (${extracted.sourcePath})`);
  }
  const provenance = extracted.sourceProvenance;
  const sourceQualifier = provenance && provenance !== baseQualifier ? `${baseQualifier}-${provenance}` : baseQualifier;
  return `${domain}:${normalizedTitle}:${sourceQualifier}`;
}

function countBy<T extends string>(values: readonly T[]): Readonly<Record<T, number>> {
  const counts = Object.fromEntries(values.map((value) => [value, 0])) as Record<T, number>;
  for (const value of values) counts[value] += 1;
  return counts;
}

function writeJsonLines(path: string, records: readonly unknown[]): void {
  const content = records.map((record) => JSON.stringify(record)).join('\n');
  writeFileSync(path, content.length > 0 ? `${content}\n` : '', 'utf8');
}

function assertFreshPrimitiveRegistries(): void {
  if (process.argv.includes('--allow-stale-primitives')) return;
  const stale = detectChangedPrimitiveFamilies();
  if (stale.length === 0) return;
  const staleConsole = stale.filter((entry) => entry.tier === 'console').length;
  const staleCartridge = stale.filter((entry) => entry.tier === 'cartridge').length;
  throw new Error(
    `Refusing to overwrite domain ledgers while ${stale.length} primitive family fingerprint(s) are stale ` +
      `(${staleConsole} Console, ${staleCartridge} Cartridge).\n` +
      `Refresh primitive registries first:\n` +
      `  1. bun run scripts/merge-console-primitives.ts\n` +
      `  2. bun run scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl\n` +
      `  3. Refresh completed row lineage (refreshCompletedRowLineage)\n` +
      `Or pass --allow-stale-primitives to run explicitly (runtime-stale rows will be preserved as legacy-unverified).`
  );
}

function main(): void {
  assertFreshPrimitiveRegistries();
  mkdirSync(OUTPUT_ROOT, { recursive: true });
  const blobMap = buildGitBlobMap();
  const artifactIndex = buildArtifactIndex();
  const runtimeFingerprint = computeRuntimeFingerprint();
  const knownRuntimeFingerprints = loadKnownRuntimeFingerprints(OUTPUT_ROOT);
  const summaries: AuditInventorySummary[] = [];
  const allAuditRecords: AuditSourceEntry[] = [];

  for (const domain of DOMAIN_ORDER) {
    const { documents, excludedDocuments } = readDomainSourceDocuments(domain);
    const extractedEntries = extractDomainEntries(domain, documents);
    const ledgerPath = join(OUTPUT_ROOT, `${domain}.jsonl`);
    const previousRecords = loadPreviousAuditRecords(ledgerPath);
    const titleCounts = new Map<string, number>();
    const records: AuditSourceEntry[] = [];

    for (const extracted of extractedEntries) {
      const normalizedTitle = normalizeAuditTitle(extracted.title);
      const duplicateNumber = (titleCounts.get(normalizedTitle) ?? 0) + 1;
      titleCounts.set(normalizedTitle, duplicateNumber);
      const gameArtifacts = findArtifactMatches(domain, extracted.title, artifactIndex);
      const presence: AuditPresence =
        gameArtifacts.length === 0
          ? domainHasDirectArtifactRegistry(domain)
            ? 'none'
            : 'unresolved'
          : gameArtifacts.some((artifact) => artifact.matchKind === 'exact')
            ? 'exact'
            : gameArtifacts.some((artifact) => artifact.matchKind === 'alias')
              ? 'alias'
              : 'related';
      const sourceBlob = blobMap.get(extracted.sourcePath) ?? null;

      records.push({
        entryId: makeStableEntryId(domain, extracted, duplicateNumber),
        title: extracted.title,
        domain,
        subdomain:
          extracted.sourcePath
            .replace(/^docs\/dnd35e\/corpus\/(?:compendium\/[^/]+|rules)\//, '')
            .split('/')
            .slice(0, -1)
            .join('/') || 'root',
        sourcePath: extracted.sourcePath,
        sourceAnchor: extracted.sourceAnchor,
        sourceBlob,
        sourceQuality: extracted.sourceQuality,
        sourceAliases: extracted.sourceAliases,
        sourceQualifier: extracted.sourceQualifier,
        sourceProvenance: extracted.sourceProvenance,
        limitations: extracted.limitations,
        mechanicFamilies: [],
        gameArtifacts,
        presence,
        readiness: 'not-reviewed',
        reviewedSourceBlob: null,
        reviewedRuntimeFingerprint: null,
        primitiveGapIds: [],
        evidence: [],
        confidence: 'low',
        reviewStatus: 'pending'
      });
    }

    const reviewedRecords = records.map((record) =>
      applyAuditReviewLineage(record, previousRecords.get(record.entryId), runtimeFingerprint, knownRuntimeFingerprints)
    );
    const idCounts = new Map<string, number>();
    for (const record of reviewedRecords) idCounts.set(record.entryId, (idCounts.get(record.entryId) ?? 0) + 1);
    for (const [entryId, count] of idCounts) {
      if (count > 1) throw new Error(`Duplicate stable audit ID emitted for ${domain}:${entryId} (${count} records)`);
    }

    writeJsonLines(ledgerPath, reviewedRecords);
    const sourceQuality = countBy<AuditSourceQuality>(reviewedRecords.map((record) => record.sourceQuality));
    const presence = countBy<AuditPresence>(reviewedRecords.map((record) => record.presence));
    const expandedSourcePaths = new Set(
      extractedEntries.filter((entry) => entry.sourceAnchor !== null).map((entry) => entry.sourcePath)
    );
    const canonicalSourceDocuments = [...new Set(extractedEntries.map((entry) => entry.sourcePath))].filter(
      (sourcePath) => !expandedSourcePaths.has(sourcePath)
    ).length;
    const referenceOnlySourceDocuments = documents.filter((document) => {
      const documentEntries = extractedEntries.filter((entry) => entry.sourcePath === document.sourcePath);
      return (
        documentEntries.length > 0 &&
        documentEntries.every((entry) => entry.sourceQuality === 'reference' && entry.sourceAnchor === null)
      );
    }).length;
    summaries.push({
      domain,
      sourceDocuments: documents.length,
      canonicalSourceDocuments,
      canonicalEntries: reviewedRecords.length,
      aggregateExpandedEntries: extractedEntries.filter((entry) => entry.sourceAnchor !== null).length,
      aggregateOnlyDocuments: expandedSourcePaths.size,
      referenceOnlySourceDocuments,
      excludedDocuments,
      bytes: documents.reduce((total, document) => total + Buffer.byteLength(document.text), 0),
      subdivisions: Object.fromEntries(
        [...new Set(reviewedRecords.map((record) => record.subdomain))].sort().map((subdomainName) => {
          const entryCount = reviewedRecords.filter((record) => record.subdomain === subdomainName).length;
          return [subdomainName, entryCount];
        })
      ),
      sourceQuality,
      presence
    });
    allAuditRecords.push(...reviewedRecords);
    console.log(`${domain}: ${reviewedRecords.length} entries from ${documents.length} documents`);
  }

  const reverseGaps = buildReverseGapLedger(artifactIndex, allAuditRecords, DOMAIN_ORDER);
  writeJsonLines(join(OUTPUT_ROOT, 'reverse-gaps.jsonl'), reverseGaps);

  const campaignActorEvidence = buildCampaignActorEvidence(REPOSITORY_ROOT, artifactIndex, allAuditRecords);
  writeJsonLines(join(OUTPUT_ROOT, 'campaign-actor-evidence.jsonl'), campaignActorEvidence);

  const manifest = {
    schemaVersion: 2,
    generatedBy: 'scripts/audit-dnd35e-corpus.ts',
    sourceRoot: 'docs/dnd35e/corpus',
    rawSourcePolicy:
      'Raw sources, class-list indexes, _source aggregates, and overview READMEs are excluded from canonical option rows.',
    domains: summaries,
    totalCanonicalEntries: summaries.reduce((total, summary) => total + summary.canonicalEntries, 0),
    totalReverseGameOnlyArtifacts: reverseGaps.length,
    totalCampaignActorEvidenceRecords: campaignActorEvidence.length,
    runtimeFingerprint
  };
  writeFileSync(join(OUTPUT_ROOT, 'inventory.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`total: ${manifest.totalCanonicalEntries}`);
  console.log(`reverse-gaps: ${reverseGaps.length} game-only artifacts`);
  console.log(`campaign-actor-evidence: ${campaignActorEvidence.length} actors`);
}

main();
