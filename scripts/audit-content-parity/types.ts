/**
 * @file Readonly type definitions for the Milestone 235 content-parity scanner,
 * Markdown report emitter, and structured baseline JSON.
 */

import type { ParityGateEvaluation } from './allowlist.ts';

/** Phase 65 cleanup milestone buckets keyed to M236–M251. */
export type ParityMilestoneId =
  | 'M236'
  | 'M237'
  | 'M238'
  | 'M239'
  | 'M240'
  | 'M241'
  | 'M242'
  | 'M243'
  | 'M244'
  | 'M245'
  | 'M246'
  | 'M247'
  | 'M248'
  | 'M249'
  | 'M250'
  | 'M251';

/** Ordered list of all Phase 65 cleanup milestones. */
export const PARITY_MILESTONE_IDS: ReadonlyArray<ParityMilestoneId> = [
  'M236',
  'M237',
  'M238',
  'M239',
  'M240',
  'M241',
  'M242',
  'M243',
  'M244',
  'M245',
  'M246',
  'M247',
  'M248',
  'M249',
  'M250',
  'M251'
];

/** Human-readable titles for each Phase 65 milestone bucket. */
export const PARITY_MILESTONE_TITLES: Readonly<Record<ParityMilestoneId, string>> = {
  M236: 'Foundation Taxonomy, Domains, Deities & Ruleset Tables',
  M237: 'Core 11 PHB Classes Parity',
  M238: 'Non-PHB Base Classes Parity',
  M239: 'Prestige Classes Parity',
  M240: 'Humanoid Races Parity',
  M241: 'Non-Dragon Monster Races Parity',
  M242: 'True Dragon Races Parity',
  M243: 'Feats Parity — Part 1: A–L',
  M244: 'Feats Parity — Part 2: M–Z',
  M245: 'Skills, Skill Tricks & Alternate Subsystems Parity',
  M246: 'Spells (Conj/Necro/Univ), Conditions, Diseases & Poisons',
  M247: 'Spells — Abjuration & Divination',
  M248: 'Spells — Evocation, Enchantment & Illusion',
  M249: 'Spells — Transmutation',
  M250: 'Items, Item Enhancements & Crafting Rules',
  M251: 'Ruleset Status/Effects & All 5 Campaigns Alignment'
};

/** Five canonical classifications specified in Milestone 235. */
export type ParityClassification =
  | 'wired'
  | 'prose-only'
  | 'tag-or-schema-mismatch'
  | 'missing-reference'
  | 'intentionally-narrative';

/** Ordered list of all parity classifications. */
export const PARITY_CLASSIFICATIONS: ReadonlyArray<ParityClassification> = [
  'wired',
  'prose-only',
  'tag-or-schema-mismatch',
  'missing-reference',
  'intentionally-narrative'
];

/** Heuristic confidence level distinguishing confirmed issues from ID-projected features. */
export type ParityConfidence = 'high' | 'medium' | 'likely-id-wired-in-ts';

/** Triage category separating pure JSON fixes from engine primitive gaps and drift. */
export type ParityRemediationKind =
  | 'json-only'
  | 'engine-primitive-gap'
  | 'schema-or-tag-alignment'
  | 'cross-campaign-drift'
  | 'manual-review';

/** Ordered list of remediation triage categories. */
export const PARITY_REMEDIATION_KINDS: ReadonlyArray<ParityRemediationKind> = [
  'json-only',
  'engine-primitive-gap',
  'schema-or-tag-alignment',
  'cross-campaign-drift',
  'manual-review'
];

/** Single actionable finding emitted by the parity scanner. */
export interface ParityFinding {
  readonly id: string;
  readonly milestone: ParityMilestoneId;
  readonly registry: string;
  readonly file: string;
  readonly entryId: string;
  readonly subKey?: string;
  readonly classification: ParityClassification;
  readonly confidence: ParityConfidence;
  readonly remediation: ParityRemediationKind;
  readonly code: string;
  readonly message: string;
  readonly evidence?: string;
}

/** Per-registry summary metrics across all scanned ruleset units. */
export interface RegistrySummary {
  readonly registry: string;
  readonly fileCount: number;
  readonly unitsScanned: number;
  readonly countsByClassification: Readonly<Record<ParityClassification, number>>;
}

/** Three-tier classification for cross-campaign drift inspection. */
export type CampaignDriftTier = 'tier_a_rule_shadow' | 'tier_b_policy' | 'tier_c_content_ref';

/** Single cross-campaign divergence or dangling-reference record. */
export interface CampaignDriftEntry {
  readonly id: string;
  readonly tier: CampaignDriftTier;
  readonly filename: string;
  readonly rulesetGroup: string;
  readonly campaignsCompared: ReadonlyArray<string>;
  readonly entryId?: string;
  readonly code: string;
  readonly summary: string;
  readonly details?: string;
}

/** Compact deterministic JSON baseline emitted alongside `CONTENT_PARITY_REPORT.md`. */
export interface ParityBaselineJson {
  readonly schemaVersion: 1;
  readonly rulesetFilesScanned: number;
  readonly rulesetDirCount: number;
  readonly rulesetTopLevelCount: number;
  readonly unitsEvaluated: number;
  readonly campaignsScanned: ReadonlyArray<string>;
  readonly totalsByClassification: Readonly<Record<ParityClassification, number>>;
  readonly totalsByMilestone: Readonly<Record<ParityMilestoneId, number>>;
  readonly totalsByRemediation: Readonly<Record<ParityRemediationKind, number>>;
  readonly allowlistedFindingsCount: number;
  readonly blockingFindingsCount: number;
  readonly blockingCampaignDriftCount: number;
  readonly registrySummaries: ReadonlyArray<RegistrySummary>;
  readonly findings: ReadonlyArray<ParityFinding>;
  readonly campaignDrift: ReadonlyArray<CampaignDriftEntry>;
}

/** Campaign metadata summary included in the audit result. */
export interface CampaignMetaSummary {
  readonly campaignId: string;
  readonly rulesetId: string;
  readonly jsonFileCount: number;
  readonly hasConditionsDir: boolean;
}

/** Full in-memory output of `runContentParityAudit`. */
export interface ParityAuditResult {
  readonly baseline: ParityBaselineJson;
  readonly campaigns: ReadonlyArray<CampaignMetaSummary>;
  readonly gate: ParityGateEvaluation;
}
