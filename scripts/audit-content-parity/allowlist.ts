/**
 * @file Pure Zod-validated content-parity allowlist loader and fail-fast gate evaluator
 * (`M252`). Enforces that only `prose-only` findings may be allowlisted, rejects stale,
 * duplicate, or malformed allowlist entries, and unconditionally fails on
 * `tag-or-schema-mismatch`, `missing-reference`, and Tier A / Tier C campaign drift.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { CampaignDriftEntry, ParityBaselineJson, ParityClassification, ParityFinding } from './types.ts';

/** Default repo-relative path to the documented D&D 3.5e parity allowlist JSON. */
export const PARITY_ALLOWLIST_REL_PATH = join('docs', 'dnd35e', 'content_parity_allowlist.json');

/** Classifications permitted to appear in the explicit allowlist (strictly `prose-only`). */
export const ALLOWLISTABLE_CLASSIFICATIONS: ReadonlySet<ParityClassification> = new Set<ParityClassification>([
  'prose-only'
]);

/** Campaign drift tiers that unconditionally fail the permanent parity gate. */
export const BLOCKING_CAMPAIGN_DRIFT_TIERS: ReadonlySet<CampaignDriftEntry['tier']> = new Set<
  CampaignDriftEntry['tier']
>(['tier_a_rule_shadow', 'tier_c_content_ref']);

/** Allowed categories for an explicit parity allowlist row. */
export const ParityAllowlistCategorySchema = z.enum(['intentionally-narrative', 'deferred-mechanic']);
export type ParityAllowlistCategory = z.infer<typeof ParityAllowlistCategorySchema>;

/** Single explicit allowlist entry pinning one exact finding key. */
export const ParityAllowlistEntrySchema = z
  .object({
    key: z.string().min(3),
    category: ParityAllowlistCategorySchema,
    rationale: z.string().min(10),
    targetMilestone: z.string().min(2).optional()
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.category === 'deferred-mechanic' && entry.targetMilestone === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetMilestone'],
        message: 'Deferred-mechanic allowlist entries must specify a targetMilestone (e.g. "M255.1" or "M256").'
      });
    }
  });
export type ParityAllowlistEntry = z.infer<typeof ParityAllowlistEntrySchema>;

/** Top-level schema for `docs/dnd35e/content_parity_allowlist.json`. */
export const ParityAllowlistSchema = z
  .object({
    schemaVersion: z.literal(1),
    entries: z.array(ParityAllowlistEntrySchema)
  })
  .strict();
export type ParityAllowlist = z.infer<typeof ParityAllowlistSchema>;

/** Result of loading and schema-validating a parity allowlist file from disk. */
export interface AllowlistLoadResult {
  readonly allowlist: ParityAllowlist;
  readonly schemaErrors: ReadonlyArray<string>;
}

/** Paired finding and matching allowlist entry. */
export interface MatchedAllowlistFinding {
  readonly finding: ParityFinding;
  readonly entry: ParityAllowlistEntry;
}

/** Complete deterministic result of evaluating the permanent parity gate. */
export interface ParityGateEvaluation {
  readonly passed: boolean;
  readonly blockingFindings: ReadonlyArray<ParityFinding>;
  readonly allowlistedFindings: ReadonlyArray<MatchedAllowlistFinding>;
  readonly blockingDrift: ReadonlyArray<CampaignDriftEntry>;
  readonly staleAllowlistEntries: ReadonlyArray<ParityAllowlistEntry>;
  readonly duplicateAllowlistKeys: ReadonlyArray<string>;
  readonly disallowedAllowlistMatches: ReadonlyArray<MatchedAllowlistFinding>;
  readonly schemaErrors: ReadonlyArray<string>;
}

/**
 * Builds the canonical milestone-agnostic allowlist key for a parity finding.
 *
 * @param finding Finding metadata containing `registry`, `entryId`, optional `subKey`, and `code`.
 * @returns Stable key in the form `registry/entryId[.subKey]#code`.
 */
export function buildParityAllowlistKey(
  finding: Pick<ParityFinding, 'registry' | 'entryId' | 'subKey' | 'code'>
): string {
  const target =
    finding.subKey !== undefined && finding.subKey.length > 0
      ? `${finding.registry}/${finding.entryId}.${finding.subKey}`
      : `${finding.registry}/${finding.entryId}`;
  return `${target}#${finding.code}`;
}

/**
 * Loads and Zod-validates the content-parity allowlist file from disk.
 * Fails closed (non-empty `schemaErrors`) when the file is missing, unreadable, or invalid.
 *
 * @param projectRoot Absolute path to the repository root.
 * @param allowlistRelPath Optional relative override path (defaults to `PARITY_ALLOWLIST_REL_PATH`).
 * @returns Parsed allowlist (empty fallback on error) plus any schema/IO error messages.
 */
export function loadParityAllowlist(
  projectRoot: string,
  allowlistRelPath: string = PARITY_ALLOWLIST_REL_PATH
): AllowlistLoadResult {
  const fullPath = join(projectRoot, allowlistRelPath);
  if (!existsSync(fullPath)) {
    return {
      allowlist: { schemaVersion: 1, entries: [] },
      schemaErrors: [`Allowlist file not found at "${allowlistRelPath}".`]
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(fullPath, 'utf-8')) as unknown;
  } catch (err) {
    return {
      allowlist: { schemaVersion: 1, entries: [] },
      schemaErrors: [`Failed to parse "${allowlistRelPath}" as JSON: ${(err as Error).message}`]
    };
  }

  const parsed = ParityAllowlistSchema.safeParse(raw);
  if (!parsed.success) {
    const errors = parsed.error.issues
      .map((issue) => {
        const pathLabel = issue.path.length > 0 ? issue.path.join('.') : '<root>';
        return `Allowlist schema error at "${pathLabel}": ${issue.message}`;
      })
      .sort();
    return {
      allowlist: { schemaVersion: 1, entries: [] },
      schemaErrors: errors
    };
  }

  return {
    allowlist: parsed.data,
    schemaErrors: []
  };
}

/**
 * Purely evaluates whether a parity audit baseline satisfies all permanent gate rules.
 *
 * @param baseline Deterministic baseline produced by `runContentParityAudit`.
 * @param loadResult Schema-validated allowlist load output.
 * @returns Complete gate evaluation including blocking findings, drift, stale keys, and pass/fail status.
 */
export function evaluateParityGate(
  baseline: Pick<ParityBaselineJson, 'findings' | 'campaignDrift'>,
  loadResult: AllowlistLoadResult
): ParityGateEvaluation {
  const entryByKey = new Map<string, ParityAllowlistEntry>();
  const duplicateKeySet = new Set<string>();

  for (const entry of loadResult.allowlist.entries) {
    if (entryByKey.has(entry.key)) {
      duplicateKeySet.add(entry.key);
      continue;
    }
    entryByKey.set(entry.key, entry);
  }

  const matchedKeys = new Set<string>();
  const blockingFindings: ParityFinding[] = [];
  const allowlistedFindings: MatchedAllowlistFinding[] = [];
  const disallowedAllowlistMatches: MatchedAllowlistFinding[] = [];

  for (const finding of baseline.findings) {
    const key = buildParityAllowlistKey(finding);
    const entry = entryByKey.get(key);
    if (entry === undefined) {
      blockingFindings.push(finding);
      continue;
    }

    matchedKeys.add(key);
    if (!ALLOWLISTABLE_CLASSIFICATIONS.has(finding.classification)) {
      disallowedAllowlistMatches.push({ finding, entry });
      blockingFindings.push(finding);
      continue;
    }

    allowlistedFindings.push({ finding, entry });
  }

  const staleAllowlistEntries = Array.from(entryByKey.values())
    .filter((entry) => !matchedKeys.has(entry.key))
    .sort((a, b) => a.key.localeCompare(b.key));

  const duplicateAllowlistKeys = Array.from(duplicateKeySet).sort((a, b) => a.localeCompare(b));

  const blockingDrift = baseline.campaignDrift
    .filter((d) => BLOCKING_CAMPAIGN_DRIFT_TIERS.has(d.tier))
    .sort((a, b) => a.id.localeCompare(b.id));

  const passed =
    loadResult.schemaErrors.length === 0 &&
    duplicateAllowlistKeys.length === 0 &&
    disallowedAllowlistMatches.length === 0 &&
    staleAllowlistEntries.length === 0 &&
    blockingFindings.length === 0 &&
    blockingDrift.length === 0;

  return {
    passed,
    blockingFindings,
    allowlistedFindings,
    blockingDrift,
    staleAllowlistEntries,
    duplicateAllowlistKeys,
    disallowedAllowlistMatches,
    schemaErrors: loadResult.schemaErrors
  };
}
