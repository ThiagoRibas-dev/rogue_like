import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AUDIT_ROOT, detectChangedPrimitiveFamilies } from '../../scripts/audit-dnd35e-corpus/lane_generator.ts';
import { buildArtifactIndex, findArtifactMatches } from '../../scripts/audit-dnd35e-corpus/registry_index.ts';
import { applyAuditReviewLineage } from '../../scripts/audit-dnd35e-corpus/review_lineage.ts';
import type { AuditSourceEntry } from '../../scripts/audit-dnd35e-corpus/types.ts';
import { validateSourceEntry } from '../../scripts/validate-audit-catalogue/domain_entries.ts';
import { validateReverseGaps } from '../../scripts/validate-audit-catalogue/reverse_gap_records.ts';

function makeEntry(overrides: Partial<AuditSourceEntry> = {}): AuditSourceEntry {
  return {
    entryId: 'feats:samplefeat',
    title: 'Sample Feat',
    domain: 'feats',
    subdomain: 'general',
    sourcePath: 'README.md',
    sourceAnchor: null,
    sourceBlob: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    sourceQuality: 'complete',
    sourceAliases: [],
    sourceQualifier: null,
    sourceProvenance: null,
    limitations: [],
    mechanicFamilies: ['rules:prerequisites'],
    gameArtifacts: [],
    presence: 'none',
    readiness: 'not-reviewed',
    reviewedSourceBlob: null,
    reviewedRuntimeFingerprint: null,
    primitiveGapIds: [],
    evidence: [],
    confidence: 'low',
    reviewStatus: 'pending',
    ...overrides
  };
}

describe('Audit Catalogue Lineage & Indexer SPOCs (Wave 222E)', () => {
  const oldGlobalFp = '1111111111111111111111111111111111111111111111111111111111111111';
  const newGlobalFp = '2222222222222222222222222222222222222222222222222222222222222222';
  const oldFamilyFp = 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const newFamilyFp = 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

  test('Layer 1: source-blocked and reference-only rows with empty mechanicFamilies auto-carry on runtime drift', () => {
    for (const readiness of ['source-blocked', 'reference-only'] as const) {
      const previous = makeEntry({
        entryId: 'monsters:stub',
        domain: 'monsters',
        sourceQuality: readiness === 'source-blocked' ? 'stub' : 'reference',
        mechanicFamilies: [],
        readiness,
        reviewedSourceBlob: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        reviewedRuntimeFingerprint: oldGlobalFp,
        evidence: ['Source review confirmed'],
        confidence: 'high',
        reviewStatus: 'complete'
      });
      const current = makeEntry({
        entryId: 'monsters:stub',
        domain: 'monsters',
        sourceQuality: previous.sourceQuality,
        mechanicFamilies: []
      });

      const merged = applyAuditReviewLineage(current, previous, newGlobalFp, new Set([newFamilyFp]));
      expect(merged.reviewStatus).toBe('complete');
      expect(merged.readiness).toBe(readiness);
      expect(merged.reviewedRuntimeFingerprint).toBe(newGlobalFp);
      expect(merged.evidence).toEqual(['Source review confirmed']);
    }
  });

  test('Layer 3: runtime-stale rows with unchanged source demote non-destructively to legacy-unverified', () => {
    const previous = makeEntry({
      mechanicFamilies: ['rules:prerequisites'],
      primitiveGapIds: ['cartridge:sample-gap'],
      readiness: 'composition-required',
      reviewedSourceBlob: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      reviewedRuntimeFingerprint: oldFamilyFp,
      evidence: ['Prior review evidence'],
      confidence: 'medium',
      reviewStatus: 'complete'
    });
    const current = makeEntry({ mechanicFamilies: [] });

    const merged = applyAuditReviewLineage(current, previous, newGlobalFp, new Set([newFamilyFp]));
    expect(merged.reviewStatus).toBe('legacy-unverified');
    expect(merged.readiness).toBe('composition-required');
    expect(merged.mechanicFamilies).toEqual(['rules:prerequisites']);
    expect(merged.primitiveGapIds).toEqual(['cartridge:sample-gap']);
    expect(merged.evidence).toEqual(['Prior review evidence']);
    expect(merged.confidence).toBe('medium');
    expect(merged.reviewedRuntimeFingerprint).toBe(oldFamilyFp);
  });

  test('Source invalidation: changed sourceBlob or sourceQuality resets review cleanly to pending', () => {
    const previous = makeEntry({
      readiness: 'verified-implemented',
      reviewedSourceBlob: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      reviewedRuntimeFingerprint: newFamilyFp,
      evidence: ['Verified previously'],
      confidence: 'high',
      reviewStatus: 'complete'
    });

    const blobChanged = applyAuditReviewLineage(
      makeEntry({ sourceBlob: 'cccccccccccccccccccccccccccccccccccccccc' }),
      previous,
      newGlobalFp,
      new Set([newFamilyFp])
    );
    expect(blobChanged.reviewStatus).toBe('pending');
    expect(blobChanged.readiness).toBe('not-reviewed');
    expect(blobChanged.evidence).toEqual([]);

    const qualityChanged = applyAuditReviewLineage(
      makeEntry({ sourceQuality: 'partial' }),
      previous,
      newGlobalFp,
      new Set([newFamilyFp])
    );
    expect(qualityChanged.reviewStatus).toBe('pending');
    expect(qualityChanged.readiness).toBe('not-reviewed');
    expect(qualityChanged.evidence).toEqual([]);
  });

  test('validateSourceEntry enforces open-gap citations on complete primitive-missing rows', () => {
    const closedOnlyRow = makeEntry({
      readiness: 'cartridge-primitive-missing',
      primitiveGapIds: ['cartridge:closed-gap'],
      reviewedSourceBlob: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      reviewedRuntimeFingerprint: newFamilyFp,
      evidence: ['Cited closed gap'],
      confidence: 'high',
      reviewStatus: 'complete'
    });
    const gapIds = new Set(['cartridge:closed-gap', 'cartridge:open-gap']);
    const openGapIds = new Set(['cartridge:open-gap']);

    const closedErrors = validateSourceEntry(
      closedOnlyRow,
      'feats',
      newGlobalFp,
      new Set([newFamilyFp]),
      gapIds,
      openGapIds
    );
    expect(closedErrors).toContain('primitive-missing rows must cite at least one open primitive gap ID');

    const openRow = makeEntry({
      ...closedOnlyRow,
      primitiveGapIds: ['cartridge:closed-gap', 'cartridge:open-gap']
    });
    const openErrors = validateSourceEntry(
      openRow,
      'feats',
      newGlobalFp,
      new Set([newFamilyFp]),
      gapIds,
      openGapIds
    );
    expect(openErrors).toEqual([]);
  });

  test('registry_index resolves Skill: prefix, item_enhancements.json, and deterministic Wave 222E aliases', () => {
    const index = buildArtifactIndex();

    const skillMatches = findArtifactMatches('rules', 'Skill: Decipher Script', index);
    expect(skillMatches.some((match) => match.registry === 'skills' && match.artifactId === 'decipher_script')).toBe(
      true
    );

    const enhancementMatches = findArtifactMatches('items', 'Axiomatic', index);
    expect(
      enhancementMatches.some((match) => match.registry === 'item_enhancements' && match.artifactId === 'axiomatic')
    ).toBe(true);

    const classMatches = findArtifactMatches('classes', 'Jester (base)', index);
    expect(classMatches.some((match) => match.registry === 'classes' && match.artifactId === 'jesterbase')).toBe(true);

    const ringMatches = findArtifactMatches('items', 'Blinking', index);
    expect(ringMatches.some((match) => match.registry === 'items' && match.artifactId === 'ring_of_blinking')).toBe(
      true
    );

    const spellMatches = findArtifactMatches('spells', 'Cure Critical Wounds, Mass', index);
    expect(
      spellMatches.some((match) => match.registry === 'spells' && match.artifactId === 'cure_critical_wounds_mass')
    ).toBe(true);

    const fortificationMatches = findArtifactMatches('items', 'Fortification', index);
    expect(
      fortificationMatches.some(
        (match) => match.registry === 'item_enhancements' && match.artifactId === 'fortification_light'
      )
    ).toBe(true);
    expect(
      fortificationMatches.some(
        (match) => match.registry === 'item_enhancements' && match.artifactId === 'fortification_heavy'
      )
    ).toBe(true);

    const protectionMatches = findArtifactMatches('items', 'Protection', index);
    expect(
      protectionMatches.some((match) => match.registry === 'items' && match.artifactId === 'ring_of_protection_plus1')
    ).toBe(true);

    const extendRodMatches = findArtifactMatches('items', 'Metamagic, Extend', index);
    expect(
      extendRodMatches.some(
        (match) => match.registry === 'items' && match.artifactId === 'rod_of_metamagic_extend_lesser'
      )
    ).toBe(true);
  });

  test('Layer 2 & reverse-gap disjointness: live primitive families are fresh and reverse-gaps.jsonl validates cleanly', () => {
    expect(detectChangedPrimitiveFamilies()).toEqual([]);

    const inventory = JSON.parse(readFileSync(join(AUDIT_ROOT, 'inventory.json'), 'utf8')) as {
      readonly runtimeFingerprint: string;
    };
    expect(validateReverseGaps(inventory.runtimeFingerprint)).toEqual([]);
  });
});
