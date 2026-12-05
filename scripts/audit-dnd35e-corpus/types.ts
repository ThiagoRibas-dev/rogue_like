export type AuditDomainId =
  'classes' | 'spells' | 'feats' | 'items' | 'psionics' | 'monsters' | 'races' | 'deities' | 'rules';

export type AuditSourceQuality = 'complete' | 'partial' | 'stub' | 'contaminated' | 'ambiguous' | 'reference';

export type AuditPresence = 'exact' | 'alias' | 'related' | 'game-only' | 'none' | 'unresolved';

export type AuditReadiness =
  | 'not-reviewed'
  | 'verified-implemented'
  | 'declared-only'
  | 'authorable-now'
  | 'composition-required'
  | 'cartridge-primitive-missing'
  | 'console-primitive-missing'
  | 'source-blocked'
  | 'reference-only';

export interface AuditArtifactMatch {
  readonly registry: string;
  readonly artifactId: string;
  readonly artifactName: string;
  readonly artifactPath: string;
  readonly matchKind: 'exact' | 'alias' | 'related';
}

export interface AuditSourceEntry {
  readonly entryId: string;
  readonly title: string;
  readonly domain: AuditDomainId;
  readonly subdomain: string;
  readonly sourcePath: string;
  readonly sourceAnchor: string | null;
  readonly sourceBlob: string | null;
  readonly sourceQuality: AuditSourceQuality;
  readonly sourceAliases: readonly string[];
  readonly sourceQualifier: string | null;
  readonly sourceProvenance: string | null;
  readonly limitations: readonly string[];
  readonly mechanicFamilies: readonly string[];
  readonly gameArtifacts: readonly AuditArtifactMatch[];
  readonly presence: AuditPresence;
  readonly readiness: AuditReadiness;
  readonly reviewedSourceBlob: string | null;
  readonly reviewedRuntimeFingerprint: string | null;
  readonly primitiveGapIds: readonly string[];
  readonly evidence: readonly string[];
  readonly confidence: 'high' | 'medium' | 'low';
  readonly reviewStatus: 'pending' | 'complete' | 'legacy-unverified';
}

export interface AuditInventorySummary {
  readonly domain: AuditDomainId;
  readonly sourceDocuments: number;
  readonly canonicalSourceDocuments: number;
  readonly canonicalEntries: number;
  readonly aggregateExpandedEntries: number;
  readonly aggregateOnlyDocuments: number;
  readonly referenceOnlySourceDocuments: number;
  readonly excludedDocuments: number;
  readonly bytes: number;
  readonly subdivisions: Readonly<Record<string, number>>;
  readonly sourceQuality: Readonly<Record<AuditSourceQuality, number>>;
  readonly presence: Readonly<Record<AuditPresence, number>>;
}

export interface AuditArtifactIndex {
  readonly exactByDomain: ReadonlyMap<AuditDomainId, ReadonlyMap<string, readonly AuditArtifactMatch[]>>;
  readonly byRegistry: ReadonlyMap<string, readonly AuditArtifactMatch[]>;
}

export interface ReverseGapRecord {
  readonly artifactId: string;
  readonly registry: string;
  readonly artifactName: string;
  readonly artifactPath: string;
  readonly presence: 'game-only';
  readonly readiness: 'not-reviewed';
  readonly reviewStatus: 'pending';
  readonly searchedDomainIds: readonly AuditDomainId[];
}

export interface CampaignActorEvidenceRecord {
  readonly campaignId: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly sourcePath: string;
  readonly rulesetRegistryMatches: readonly AuditArtifactMatch[];
  readonly canonicalSourceEntryIds: readonly string[];
  readonly classification: 'canonical-and-ruleset' | 'ruleset-artifact' | 'canonical-source-backed' | 'campaign-only';
}
