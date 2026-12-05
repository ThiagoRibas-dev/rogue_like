# D&D 3.5e Corpus Catalogue Audit Contract

## Purpose

This contract defines the deterministic structure used to audit canonical compendium and rules entries against the implemented Console and D&D 3.5e cartridge. It separates exhaustive inventory from manual mechanic review and enables safe incremental reruns.

## Scope

### In scope

- Canonical Markdown entries under `docs/dnd35e/corpus/compendium/`, excluding raw source material and generated class-list indexes where applicable.
- Canonical Markdown pages under `docs/dnd35e/corpus/rules/`.
- Implemented Tier 3 registries under `public/data/rulesets/dnd35e/`.
- Campaign actors under `public/data/campaigns/` as reverse-gap evidence only.
- Console and D&D 3.5e cartridge schemas, SPOCs, resolvers, workflows, and tests.

### Out of scope

- Raw source compilations under `docs/dnd35e/corpus/compendium/sources/` as independent content entries.
- Fuzzy/similarity matches as implementation evidence.
- Campaign actors as proof of generic monster/rules parity.
- Game implementation changes during the catalogue audit.
- `docs/implementation_plan.md` modifications.

## Domain partitions

| Domain ID | Canonical source | Primary game surface |
| :--- | :--- | :--- |
| `classes` | `compendium/classes/` | `public/data/rulesets/dnd35e/classes/` |
| `spells` | `compendium/spells/` excluding `sources/` and `_class_lists/` | `public/data/rulesets/dnd35e/spells/` |
| `feats` | `compendium/feats/` | `public/data/rulesets/dnd35e/feats/` |
| `items` | `compendium/items/` | `public/data/rulesets/dnd35e/items/` and item enhancement registries |
| `psionics` | `compendium/psionics/` | `public/data/rulesets/dnd35e/psionic_powers/` |
| `monsters` | `compendium/monsters/` | races, templates, creature types, subtypes, campaign actors |
| `races` | `compendium/races/` | `public/data/rulesets/dnd35e/races/` |
| `deities` | `compendium/deities/` | domains and divine class/domain mechanics |
| `rules` | `rules/` and `compendium/variant-rules/` | rule-specific Console/Cartridge SPOCs and resolvers |

## Stable entry identity

`entryId` is stable across path moves and must not depend solely on the current path.

Format:

```text
<domain>:<normalized-title>[:<source-qualifier>]
```

Rules:

1. Normalize with NFKD, remove combining marks, lowercase, and remove non-alphanumeric characters.
2. Preserve source qualification when mechanically distinct same-title entries exist.
3. When a stable ID cannot be assigned safely, allocate an explicit domain-local slug and record the decision in the lineage record.
4. Duplicate normalized IDs must not silently overwrite one another.

## Required entry record

Each domain ledger is partitioned JSON Lines. Every canonical source entry has one record:

```json
{
  "entryId": "feats:actionpoints",
  "title": "Action Points",
  "domain": "feats",
  "subdomain": "combat",
  "sourcePath": "docs/dnd35e/corpus/compendium/feats/.../Action Points.md",
  "sourceAliases": [],
  "sourceBlob": "git-blob-sha-or-null",
  "sourceQuality": "complete|partial|stub|contaminated|ambiguous|reference",
  "mechanicFamilies": ["action-economy"],
  "gameArtifacts": [],
  "presence": "exact|alias|related|game-only|none|unresolved",
  "readiness": "not-reviewed|verified-implemented|declared-only|authorable-now|composition-required|cartridge-primitive-missing|console-primitive-missing|source-blocked|reference-only",
  "reviewedSourceBlob": null,
  "reviewedRuntimeFingerprint": null,
  "primitiveGapIds": [],
  "evidence": [],
  "confidence": "high|medium|low",
  "limitations": [],
  "reviewStatus": "pending|complete|legacy-unverified"
}
```

## Presence states

| State | Definition |
| :--- | :--- |
| `exact` | Exact normalized title matches a canonical game artifact. |
| `alias` | Matches through an explicitly documented deterministic alias. |
| `related` | A base, family, template, or source-qualified relative exists, but not the exact concept. |
| `game-only` | Implemented artifact has no corresponding source entry. |
| `none` | No defensible artifact match exists. |
| `unresolved` | Source quality or naming prevents a responsible determination. |

## Readiness states

| State | Definition |
| :--- | :--- |
| `not-reviewed` | Workflow-only generated placeholder. It must not appear in a published domain catalogue. |
| `verified-implemented` | Correct artifact and runtime path exist with relevant live-pipeline test evidence. |
| `declared-only` | Artifact or mechanical fields exist, but semantic/runtime parity is unverified. |
| `authorable-now` | Existing schemas and resolvers support the mechanic through declarative authoring plus tests. |
| `composition-required` | Existing primitives exist, but new orchestration or lifecycle wiring is required. |
| `cartridge-primitive-missing` | A D&D-specific formula, resolver, progression, or rules hook is absent. |
| `console-primitive-missing` | A reusable engine capability is absent. |
| `source-blocked` | Source is incomplete, contaminated, ambiguous, or insufficiently structured. |
| `reference-only` | Prose, advice, duplicate text, or presentation rather than a separate mechanic. |

## Evidence rules

A readiness claim requires evidence appropriate to its state:

1. **Verified implemented:** exact/alias artifact, canonical runtime entry point, and live-pipeline test reference.
2. **Declared only:** artifact and mechanical declaration, with semantic parity explicitly unverified.
3. **Authorable now:** named schema fields plus named canonical resolver/SPOC plus required verification plan.
4. **Composition required:** named existing primitives plus the missing orchestration/lifecycle step.
5. **Primitive missing:** failed primitive lookup with affected mechanic family and proposed owning tier.
6. **Source blocked:** concrete source defect and the data needed to unblock it.

Same-name presence, a schema literal, a tag, or a runtime `case` alone is never sufficient for `verified-implemented`.

## Primitive-family record

Primitive families are tracked separately and reused across entries:

```json
{
  "familyId": "combat:action-economy",
  "name": "Action economy",
  "tier": "console|cartridge|tier3|tooling|verification",
  "supportStatus": "complete|partial|missing",
  "spoc": [],
  "schemas": [],
  "runtimeEntryPoints": [],
  "testEvidence": [],
  "knownLimits": [],
  "missingCapabilities": [],
  "runtimeFingerprint": "sha256:64-hex-digest",
  "reviewStatus": "pending|complete"
}
```

Rules:

1. `familyId` must be unique within a tier and begins with `console:` or `cartridge:` where those tiers apply.
2. `complete` families must cite non-empty `testEvidence` and must have an empty `missingCapabilities` array.
3. `partial` and `missing` families must name precise `missingCapabilities`; their `testEvidence` may be empty only when no live test exists, and `knownLimits` should state that limitation.
4. `spoc`, `schemas`, `runtimeEntryPoints`, and `testEvidence` elements are individual path references, optionally with `#symbol`, `::test title`, or a leading `path:line` test citation. They must not concatenate multiple paths into one string.
5. `testEvidence` references must cite `path::exact test title`, optionally followed by `—integrator note`. The exact title portion must exist in the cited test file; a note is not a substitute for the exact title.
6. `runtimeFingerprint` is added by the integrator from the files that actually govern the family.

## Gap record

```json
{
  "gapId": "console:persistent-attribute-layer",
  "title": "Persistent attribute-layer lifecycle",
  "tier": "console|cartridge|both",
  "missingCapability": "Precise reusable capability description",
  "affectedFamilies": [],
  "affectedEntryIds": [],
  "existingSpocToExtend": [],
  "schemaOrStateChanges": [],
  "saveCompatibilityImpact": "none|additive|breaking|unknown",
  "uiEditorImpact": "none|optional|required|unknown",
  "requiredTests": [],
  "suggestedBatch": "human-readable batch name"
}
```

`affectedFamilies` is non-empty and references primitive families that declare the missing capability. `affectedEntryIds` may be empty for a primitive-level gap before dependent domain entries are linked; when non-empty, every entry ID must exist in a domain ledger.

## Reverse gap record

A reverse-gap ledger records implemented Tier 3 artifacts with no canonical source candidate. A row is emitted only when an artifact has no `exact`, `alias`, or `related` match in any domain ledger. Similarity is never sufficient for a match.

```json
{
  "artifactId": "longsword",
  "registry": "items",
  "artifactName": "Longsword",
  "artifactPath": "public/data/rulesets/dnd35e/items/longsword.json",
  "presence": "game-only",
  "readiness": "not-reviewed|verified-implemented|declared-only|authorable-now|composition-required|cartridge-primitive-missing|console-primitive-missing|source-blocked|reference-only",
  "reviewStatus": "pending|complete|legacy-unverified",
  "searchedDomainIds": ["classes", "spells", "feats", "items", "psionics", "monsters", "races", "deities", "rules"]
}
```

## Campaign actor evidence record

Campaign actors are reverse-gap evidence only; they never prove generic monster or rules parity. A row is emitted for each `isActor: true` entity in each campaign `entities.json`.

```json
{
  "campaignId": "default",
  "actorId": "orc_shaman",
  "actorName": "Orc Shaman",
  "sourcePath": "public/data/campaigns/default/entities.json",
  "rulesetRegistryMatches": [],
  "canonicalSourceEntryIds": [],
  "classification": "campaign-only|canonical-and-ruleset|ruleset-artifact|canonical-source-backed"
}
```

Rules:

1. `rulesetRegistryMatches` are exact live-registry IDs only.
2. `canonicalSourceEntryIds` are domain-ledger rows that already contain an exact game-artifact ID match for the actor ID.
3. `classification` is derived, never fuzzy: `canonical-and-ruleset` requires both matches, `ruleset-artifact` requires only live-registry matches, `canonical-source-backed` requires only canonical source rows, and `campaign-only` has neither.

## Domain-lane review patch

Domain lanes may submit review-only patches rather than editing the generated domain ledger directly. A patch row contains `entryId` plus only these fields:

```text
mechanicFamilies
readiness
reviewedSourceBlob
reviewedRuntimeFingerprint
primitiveGapIds
evidence
confidence
reviewStatus
```

Rules:

1. A patch must reference an existing canonical domain-entry ID.
2. `reviewedSourceBlob` must equal the current generated `sourceBlob`.
3. Patch application must not mutate generated source, lineage, or artifact-candidate fields.
4. The integrator applies patches with `scripts/apply-audit-lane-patch.ts`.
5. A patched row must satisfy the evidence rules for its claimed readiness state.

## Lineage and cache invalidation

- `sourceBlob` is the Git blob ID of the canonical source file when tracked.
- `reviewedSourceBlob` is the blob ID against which the manual assessment was performed.
- `reviewedRuntimeFingerprint` is either the current whole-audit runtime fingerprint when no governing primitive family exists, or a sorted, comma-separated list of governing primitive-family `runtimeFingerprint` values.
- A completed row is reused only when its recorded source blob and every recorded runtime fingerprint still exist in the current primitive ledger or match the current whole-audit runtime fingerprint.
- Primitive-family `runtimeFingerprint` is the SHA-256 over the sorted unique `.ts`, `.tsx`, and `.json` file paths in `spoc` and `schemas`, falling back to `runtimeEntryPoints` when both are empty. Each path contributes `path`, NUL, current file bytes, and NUL; the digest is prefixed with `sha256:`.
- Path-only moves preserve the review when source blob is unchanged.
- Source blob or source-quality changes require full review.
- Runtime fingerprint changes invalidate the affected family and its dependent entries.
- Legacy rows without hashes are `legacy-unverified` until their source and runtime lineage are reconstructed.

## Tier ownership

| Tier | Owns |
| :--- | :--- |
| Console | Reusable lifecycle, spatial, temporal, targeting, inventory, resource, trigger, field, transformation, persistence, and generic UI/tooling capabilities. |
| Cartridge | D&D-specific formulas and resolution: BAB, saves, psionic augmentation, metamagic, turning, spell effects, class progression, and related laws. |
| Tier 3 | Concrete classes, spells, feats, items, powers, races, creatures, and other content JSON. |
| Tooling | Editor, catalogue generation, migration, and authoring support. |
| Verification | Unit, integration, migration, and live-pipeline evidence. |

## Parallel ownership

- Domain lanes write only their domain ledger and catalogue partitions.
- Primitive lanes write only their mechanic-family records.
- Primitive lanes may emit partition JSONL files under `audit/<tier>-primitives/`; the integrator merges them into `<tier>-primitives.jsonl` deterministically.
- Gap lanes may emit partition JSONL files under `audit/console-gaps/`; the integrator merges them into `gaps-console.jsonl` deterministically. A partition gap record uses the same schema as the final gap ledger.
- One integrator updates shared catalogue indexes and generated summaries.
- Generators do not run concurrently against the same output.
- No audit lane modifies `docs/implementation_plan.md`.

## Domain completion gate

A domain is complete when:

1. Every canonical source entry has exactly one ledger record.
2. Every new, changed, or legacy-unverified entry received the required review.
3. Every unchanged reused review has valid source and runtime lineage.
4. Every readiness claim names evidence appropriate to the claim.
5. Every missing primitive is recorded with an owning tier and dependent entries.
6. Counts, source exclusions, and generated partitions reconcile.
7. Catalogue links resolve.
8. Shared indexes were regenerated by the integrator.
