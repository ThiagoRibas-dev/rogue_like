# D&D 3.5e Corpus Catalogue Audit Progress

> Live execution tracker for the incremental full-entry compendium/rules catalogue audit.
> Update this file after every completed work unit. `docs/implementation_plan.md` is explicitly out of scope and must not be modified.

## Objective

Audit every canonical compendium and rules entry, determine its current implementation/readiness state, identify missing Console/Cartridge/Tier 3 primitives, and regenerate the catalogue with accurate evidence while making future audits incremental through source and runtime lineage.

## Guardrails

- Inventory every canonical entry, including unchanged entries.
- Manually review every new, changed, or legacy-unverified entry.
- Reuse unchanged assessments only when source lineage and relevant runtime/primitive lineage are both valid.
- Never infer implemented parity from a same-named artifact, schema field, tag, or runtime case alone.
- Keep canonical source extracts separate from raw `sources/` material.
- Route recurring mechanics through canonical SPOCs; do not propose parallel pipelines.
- Do not modify `docs/implementation_plan.md`.
- Do not commit or push unless explicitly requested.

## Status vocabulary

| Status | Meaning |
| :--- | :--- |
| Not started | Workstream has not begun. |
| In progress | Workstream is actively being researched or generated. |
| Blocked | Work cannot proceed; blocker and owner are recorded. |
| Complete | Workstream outputs and validation gates are satisfied. |

## Workstream tracker

| ID | Workstream | Status | Owner | Output | Acceptance gate | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| W0 | Audit contract, entry schema, stable IDs | Complete | Integrator | Audit ledger schema and contract | Every canonical source has one deterministic disposition | `AUDIT_CONTRACT.md` created; stable IDs, evidence rules, cache invalidation, tier ownership, and parallel boundaries defined |
| W1 | Canonical inventory and source-quality profile | Complete | Inventory lane | Domain inventories and raw-source exclusions | Counts reconcile with filesystem | Deterministic generator and domain-specific classifiers implemented; race/deity aggregate boundaries corrected; registry matching is domain-scoped |
| W2 | Git/source lineage bootstrap | Complete | Lineage lane | Source hashes, aliases, changed/new/retired classifications | Every canonical source has auditable lineage | Git blob parser fixed to unquoted NUL output; 9,473 records now carry tracked Git blob lineage; stable IDs use content-derived source qualifiers/provenance, not paths |
| W3 | Console primitive registry | Complete | Primitive lane | Console primitive families and gaps | Each family names SPOC, state/schema, runtime entry points, evidence, limits | 182 Console primitive families merged and validated across partition sources; 118 Console primitive gaps merged into `gaps-console.jsonl` with bidirectional `affectedEntryIds` synced across `console-gaps/*.jsonl`; backlog consolidation remains W15 |
| W4 | Cartridge primitive registry | Complete | Primitive lane | Cartridge primitive families and gaps | Each family names SPOC, schema, runtime entry points, evidence, limits | 42 families and 151 cartridge gaps validated with live SPOCs and normalized fingerprints (including `cartridge:wild-shape-use-feat-expenditure` and `cartridge:attack-take10-and-iterative-gating`) |
| W5 | Rules-domain audit | Complete | Rules lane | Per-entry rule assessments and catalogue partitions | Every new/changed/legacy-unverified rule reviewed | All 250 rules entries complete (`0` pending) |
| W6 | Feat-domain audit | Complete | Feats lanes A-I | Per-entry feat assessments and catalogue partitions | Every new/changed/legacy-unverified feat reviewed | All 1,966 feat entries complete (`0` pending after `feats-f02-01..f03-02`) |
| W7 | Item-domain audit | Complete | Items lanes A/B1/B2/B2a | Per-entry item assessments and catalogue partitions | Every new/changed/legacy-unverified item reviewed | All 405 item rows applied; parity claims were not inferred from same-name artifacts |
| W8 | Psionic-domain audit | Complete | Psionics lane | Per-entry power assessments and catalogue partitions | Every new/changed/legacy-unverified power reviewed | All 430 psionic power rows complete (`0` pending) |
| W9 | Spell-domain audit | Complete | Spells lane | Per-entry spell assessments and catalogue partitions | Every new/changed/legacy-unverified spell reviewed | All 4,654 / 4,654 spells complete (0 pending; Waves 1–20 applied plus P3 `spells-m3-3` clause-verification fixes) |
| W10 | Class/race/deity-domain audits | Complete | Content lane | Per-entry class/race/deity assessments | Every new/changed/legacy-unverified entry reviewed | Classes (`360/360`), Races (`395/395`), and Deities (`38/38`) complete (`0` pending) |
| W11 | Monster/template-domain audit | Complete | Creature lanes A-E | Source-quality and per-entry monster/template assessments | Sparse stubs remain source blocked | All 975 monster/template rows applied as source-blocked; no implementation parity was claimed |
| W12 | Variant/divine/epic/DM-aid/environment/skills audits | Complete | Rules lane | Remaining domain assessments | Every new/changed/legacy-unverified entry reviewed | All remaining canonical rules/compendium domains covered across rules (`250/250`), classes (`360/360`), races (`395/395`), deities (`38/38`), feats (`1,966/1,966`), items (`405/405`), psionics (`430/430`), monsters (`975/975`), and spells (`4,654/4,654`) — `9,473 / 9,473` complete (`0` pending) |
| W13 | Reverse game/campaign gaps | Complete | Integrator | Refreshed reverse catalogue | Reverse counts reconcile with live registries | Deterministic `reverse-gaps.jsonl` and `REVERSE_GAPS.md` validate 311 game-only artifacts; campaign-actor evidence records 802 actors with exact ID matching only |
| W14 | Shared catalogue integration | Complete | Integrator | README, GAME_CONTENT, RULES_CORPUS, RULES_AND_PRIMITIVES, domain indexes | Counts, links, evidence, and readiness all validate | Refreshed all 8 shared catalogue docs (`README.md`, `GAME_CONTENT.md`, `RULES_CORPUS.md`, `RULES_AND_PRIMITIVES.md`, `CLASSES.md`, `MONSTERS.md`, `SPELLS.md`, `audit/VALIDATION.md`) to M217/post-W15 ground truth, completed residual M212 runtime surface/stage-table spot-checks, verified live `23/23` spell effect unit dispatch, and verified all local markdown links |
| W15 | Primitive-gap consolidation and implementation batches | Complete | Integrator | Gap register and grouped implementation-ready backlog | Every gap names tier, SPOC, dependents, tests | Audited all `120` zero-citation gaps (`19` Cartridge + `101` Console), applied 3 W15 lane patches (`w15-gap-links-{feats,rules,classes}.jsonl`), synced bidirectional `affectedEntryIds`, merged `gaps-console.jsonl` (`118`), and published `audit/GAP_BACKLOG.md` covering all `269` gaps (`151` Cartridge in Batches 1–11 + `118` Console in Batches 12–16) |
| W16 | Final validation | Complete | Integrator | Validation report | Zero broken canonical links; zero unsupported readiness claims | `validate-audit-catalogue.ts` exits `0`, all 9 domain ledger invariants hold (`0` pending, `0` deity `verified-implemented`, `0` empty `primitiveGapIds` on missing-primitive rows), and all local markdown links across refreshed docs + `GAP_BACKLOG.md` resolve (`0` broken) |

## Wave plan

| Wave | Parallel lanes | Entry condition | Exit condition |
| :--- | :--- | :--- | :--- |
| 0 | Inventory, lineage, audit contract | Plan approved | Counts and dispositions reconcile |
| 1 | Console registry, Cartridge registry, rules pilot, feat pilot | W0-W2 stable | Pilot rubric and schemas calibrated |
| 2 | Feats, items, psionics, spells, core rules | Pilot accepted | Independent domain partitions complete |
| 3 | Classes/races/deities and remaining rules | Required Wave 2 mappings stable | Dependent domain assessments complete |
| 4 | Monsters/templates | Source-quality classification complete | Creature assessments complete |
| 5 | Reverse gaps, shared integration, gap consolidation | Domain lanes complete | Final catalogue validates |

## Readiness rubric

| Readiness | Definition |
| :--- | :--- |
| Not reviewed | Workflow-only generated placeholder; must not appear in a published domain catalogue. |
| Verified implemented | Correct artifact and runtime path exist with relevant live-pipeline test evidence. |
| Declared only | Artifact or mechanical fields exist, but semantic/runtime parity is unverified. |
| Authorable now | Existing schemas and resolvers support the mechanic through declarative authoring plus tests. |
| Composition required | Existing primitives exist, but new orchestration or lifecycle wiring is required. |
| Cartridge primitive missing | A D&D-specific formula, resolver, progression, or rules hook is absent. |
| Console primitive missing | A reusable engine capability is absent. |
| Source blocked | Source is incomplete, contaminated, ambiguous, or insufficiently structured. |
| Reference only / N/A | Prose, advice, duplicate text, or presentation rather than a separate mechanic. |

## Cache invalidation rules

| Condition | Required action |
| :--- | :--- |
| No previous audit record | Full per-entry review |
| Source blob changed | Full per-entry review |
| Path changed, blob unchanged | Update aliases; reuse review |
| Source quality/completeness changed | Full per-entry review |
| Game artifact changed | Refresh match and mechanical evidence; targeted review when needed |
| Relevant Console/Cartridge primitive changed | Invalidate affected mechanic family |
| Source and relevant runtime fingerprints unchanged | Reuse assessment; refresh generated counts, links, and matches |

## Shared-file ownership

| Artifact | Owner during parallel audit |
| :--- | :--- |
| `README.md` | Integrator |
| `GAME_CONTENT.md` | Integrator |
| `RULES_CORPUS.md` | Integrator |
| `RULES_AND_PRIMITIVES.md` | Integrator |
| Domain catalogue partitions | Respective domain lane |
| Primitive-family records | Respective primitive lane |
| `AUDIT_PROGRESS.md` | Integrator |

## Progress log

### 2026-12-02 — Execution initialized

- Approved scope: canonical compendium + rules corpus; campaign data is evidence/reverse-gap material, not a separate source corpus.
- Audit depth: incremental full-entry review with source/runtime invalidation.
- Execution order: staged parallel waves with a single shared-file integrator.
- Guardrail: `docs/implementation_plan.md` must remain untouched.
- W0 complete: created `AUDIT_CONTRACT.md` with domain partitions, stable entry IDs, JSONL record schemas, evidence/readiness rules, primitive/gap records, lineage invalidation, tier ownership, parallel ownership, and domain completion gates.
- W1 in progress: preliminary deterministic inventory generated (9,084 provisional source-file records). Preliminary counts exposed boundary and classifier corrections required before publication: `_source/` aggregates and overview READMEs must be excluded; Git blob parsing must be fixed; aggregate race/deity files need entry-level expansion; domain-specific quality profiles are required; variant rules belong to the `rules` subdivision.
- Research record complete: created `AUDIT_RESEARCH.md` with the existing-primitives/fragmentation audit, SPOC reuse table, three-tier placement heuristic, declarative-purity/anti-hardcoding audit, Cascading Effects Matrix, lineage bootstrap conclusion, and validation design. `docs/implementation_plan.md` remains deliberately untouched because another agent owns it.
- W1/W2 implementation pass: added `scripts/audit-dnd35e-corpus.ts` plus focused source-inventory, registry-index, and schema modules. Corrected Git `ls-files -s` blob parsing, replaced generic source quality with domain-specific profiles, excluded raw/class-list/`_source`/navigation material, expanded aggregate race and deity entries, and retained only canonical individual feat files.
- First regenerated ledger validation: 9,448 unique entry IDs with no collisions; 9,447 entries have tracked Git blob lineage. Provisional domain entry counts are classes 360, spells 4,654, feats 1,966, items 405, psionics 430, monsters 975, races 395, deities 13 (parser correction pending to 38), rules 250. These remain unpublished review workspaces.
- Reconciled source boundary: the spell count excludes `spells/README.md`; the old catalogue count of 4,655 included that navigation README. The race aggregate contains 382 names in “By Subraces” and 347 in “By Book,” with a 395-name union. The deity table of contents and rank headers agree on 38 named deity records.
- Aggregate feat reconciliation: 40 source-book aggregate pages contain 1,833 headings; every heading already has a canonical individual feat file, so no aggregate-only feat option is being counted.
- Next: correct race/deity aggregate parsing, align generated record fields with `AUDIT_CONTRACT.md`, split the extractor to remain under the project’s file-size convention, regenerate and reconcile the W1/W2 baseline, then build W3/W4 primitive registries.

### 2026-12-02 — W1/W2 baseline corrected and validated

- Canonical inventory now produces **9,473 entries**: classes 360, spells 4,654, feats 1,966, items 405, psionics 430, monsters 975, races 395, deities 38, rules 250.
- Race extraction now records the 395-name union of `RACES (By Subraces)` and `RACES (By Book)` instead of skipping legacy `.html` bullets; missing linked descriptions are recorded as source-quality limitations, not silently dropped.
- Deity extraction now produces 38 named records after accepting both source spellings (`Diety` and `Deity`), `Demigod`, and `Demon Lord`.
- Generated entry records now carry `sourceAliases`, `sourceQualifier`, `sourceProvenance`, and `limitations` as required by `AUDIT_CONTRACT.md`; stale `variant-rules.jsonl` was removed because variant rules are a `rules` subdivision.
- Artifact lookup is domain-scoped: `psionics` can no longer match a same-named feat, and `rules`/`deities` without a direct live registry are assessed as `unresolved` rather than false `none`/`exact` matches.
- Duplicate feat variants are qualified from content (`sourceQualifier` plus `sourceProvenance`), for example Monster Manual III and Monster Manual IIII/Craft Construct no longer collapse into one ID; the generator now fails on duplicate IDs and duplicate unqualified titles.
- Git lineage uses `git ls-files -s -z`, so non-ASCII tracked paths such as `Déjà_Vu.md` receive blob IDs; validation reports 0 blobless records.
- Invalid item matching was removed: 398 unrelated item rows had falsely resolved to the Amulet of Mighty Fists family. Item matching is now exact or explicit documented alias only.
- Baseline validation passed: 9,473 rows, 9,473 unique IDs, 0 duplicate IDs, 0 schema gaps, and inventory totals exactly match row counts.
- Existing `primitives-cartridge.jsonl` contains 37 unique Cartridge primitive-family records and is being retained for W4 review; it is not a domain ledger and is excluded from domain count validation.
- Current artifact candidate counts are deterministic matching only, not readiness parity claims: spells 272 exact/3 alias, feats 176 exact, psionics 16 exact, races 1 exact/14 alias, classes 24 exact, monsters 64 exact, items 6 exact/2 alias.
- Next: build W3 Console primitive registry and reconcile W4 Cartridge records against contract evidence before launching readiness lanes.

### 2026-12-02 — W4 Cartridge primitive lane complete and validated

- W4 emitted 37 Cartridge primitive-family records: 18 complete and 19 partial support states, with 20 implementation-ready cartridge gaps.
- Every cited primitive SPOC, schema path, test title, dependent entry, primitive-to-gap reference, and runtime fingerprint was mechanically validated. Corrections were made during validation:
  - `getIterativeBABSequence` corrected to the live exported `getIterativeBabSequence`.
  - `DnD35ImmediateSpellReactionSchema` moved from the cited `effect_system.types.ts` to its actual `spell_system.types.ts` owning file.
  - One trade-price test title corrected from paraphrase to the exact live test title.
  - Stale rest recovery reference corrected from nonexistent `resolveRestRecovery` to `applyEightHourRestToActor`.
- Primitive-family fingerprints were recomputed from the governing SPOC/schema files. The contract now defines the normalized derivation: sorted unique `.ts`/`.json` paths from `spoc` and `schemas`, falling back to `runtimeEntryPoints`, hashed as path + NUL + content + NUL with a `sha256:` prefix.
- Five highest-priority cartridge gaps: ranged attack/range/ammunition pipeline, D&D action taxonomy orchestrator, psionic live-pipeline verification and PLA augmentation selection, concentration maintenance damage integration, and spell material/focus inventory enforcement.
- `gaps-cartridge.jsonl` contains 20 gap records with concrete affected families, affected entry IDs, existing SPOCs to extend, schema/state changes, required live tests, save/UI impact, and suggested implementation batches.

### 2026-12-02 — Titles, race/item aliases, and deterministic reverse gaps added

- Domain ledgers now carry the canonical `title`; the contract and generator were updated, then all 9,473 rows revalidated with 0 schema gaps, 0 blobless rows, and 0 duplicate IDs.
- Added 13 explicit plural-form race aliases such as `Ogres` → `ogre` and `Hill Giants` → `hill_giant`; no fuzzy matching was introduced. This distinction is a deterministic alias, not an inferred same-name match.
- Added deterministic item related-family matching for enhancement/packaging qualifiers such as `+1 Longsword` and `Acid (Flask)`. This is `related`, never `exact`.
- Added a deterministic reverse-gap ledger: every live registry artifact with zero exact/alias/related source matches is emitted as `game-only`, and every row keeps registry namespacing so duplicate IDs across registries are not collapsed.
- Current reverse-gap baseline: 311 game-only artifacts — items 226, races 28, domains 22, spells 19, classes 7, templates 7, feats 2. Campaign-actor evidence and catalogue publication remain separate W13 work.
- `inventory.json` now reports both `totalCanonicalEntries: 9473` and `totalReverseGameOnlyArtifacts: 311`; reverse-gap rows all validate against existing artifact paths and have no domain-ledger match.
- Next: complete W3 Console primitive records, then begin per-entry readiness audits with the audited primitive/gap registers as evidence.

### 2026-12-02 — Review lineage and reusable audit validation added

- The generator now preserves completed manual reviews across deterministic regeneration. A row is reused only when its source quality, current source blob, and reviewed runtime lineage are valid.
- `reviewedRuntimeFingerprint` is interpreted as either the current whole-audit runtime fingerprint or a sorted, comma-separated list of governing primitive-family fingerprints. The contract was updated and the generator loads `primitives-*.jsonl` fingerprints before merging.
- Pending rows remain strictly placeholder rows: `not-reviewed`, low confidence, no evidence, no gap dependencies, and no review lineage. A source quality or blob change, or a stale/unknown fingerprint, resets the row instead of carrying an unsupported claim forward.
- Added `scripts/validate-audit-catalogue.ts`. It validates unique IDs, schema, source/artifact paths, presence rules, pending/completed evidence constraints, primitive gap references, reverse-gap isolation, and inventory manifest totals.
- Current validation passes: 9,473 domain entries, 9,473 unique IDs, 37 known primitive fingerprints, and 311 reverse game-only artifacts.

### 2026-12-02 — Campaign actor reverse-gap evidence added

- Inventory manifest includes `totalCampaignActorEvidenceRecords: 802`.
- Classification is deterministic and exact-ID-only: `campaign-only` 710, `canonical-and-ruleset` 75, `ruleset-artifact` 17, `canonical-source-backed` 0.
- Per-campaign actor counts: megacampaign 677, realms-of-shroudgarde 57, shroudgarde 32, default 18, dnd35e-crypt 18.
- These actors are evidence only; they are not used to prove generic monster or rules parity.

### 2026-12-02 — Cartridge gaps consolidated into implementation batches

- Created `audit/GAP_BACKLOG.md` with 7 dependency-ordered Cartridge batches: live attack-routine completion, spellcasting/concentration completion, creature advancement/template matrices, actor maintenance/condition integration, semantic completeness/live evidence, psionic runtime completion, and declarative purity remediation.
- The backlog includes all 20 validated gap IDs exactly once, with a coverage check against `gaps-cartridge.jsonl`.
- Each batch states shared SPOC reuse, dependency order, and completion gates; every gap still retains its implementation-ready register fields (existing SPOC, schema/state changes, save/UI impact, required tests, affected entries).

### 2026-12-02 — Parallel domain-lane patch workflow and regression baseline

- Added a review-patch path to avoid multiple domain lanes writing the same generated ledger concurrently.
- A lane patch is review-only: `entryId`, `mechanicFamilies`, `readiness`, `reviewedSourceBlob`, `reviewedRuntimeFingerprint`, `primitiveGapIds`, `evidence`, `confidence`, and `reviewStatus`.
- Added `scripts/apply-audit-lane-patch.ts`; the applier refuses unknown entry IDs and malformed source-blob lineage rather than silently applying invalid claims.
- The contract now documents domain-lane patch ownership and the generated-field immutability rule.
- Full regression baseline: `bun test` passes with 663 tests, 0 failures, and 11,527 assertions.

### 2026-12-02 — Reverse gap catalogue completed

- Validated 311 registry-namespaced live artifacts with zero canonical source matches across all domain ledgers.
- Registry totals: items 226, races 28, domains 22, spells 19, classes 7, templates 7, feats 2, psionic powers 0.
- Created `audit/REVERSE_GAPS.md` as the human-readable reverse catalogue and linked the exhaustive JSONL ledgers.
- Race and plural source-name reconciliation was preserved; no fuzzy matching was introduced.
- Campaign-actor evidence was included as evidence only: 802 actors, with classification counts 710 campaign-only, 75 canonical-and-ruleset, 17 ruleset-artifact, and 0 canonical-source-backed.
- Added `audit/VALIDATION.md` to record deterministic validation commands and current audit baselines.

### 2026-12-02 — Production build and parity validation pass

- `bun run build` completed successfully. The only build output warning is the Vite advisory about chunks larger than 500 kB after minification; it did not fail the build.
- `bun run scripts/run-validator.ts` completed successfully: 5 campaigns, 0 errors, 0 warnings; 1,031 ruleset files, 655 SSOT source files, shared sprite packs, ai-prompt-kit mirror, and ruleset disk parity all passed.
- `bun run lint:deadcode` completed successfully with exit code 0.

### 2026-12-02 — W3 Console workflow completed; persisted-registry re-emission started

- The broad W3 Console workflow completed with 12 partitions, but its final returned JSON exceeded the readable output limit, so it could not be integrated wholesale.
- Console primitive lanes now write partition JSONL files directly under `docs/dnd35e/corpus/catalogue/audit/console-primitives/`: core, spatial, actor, simulation, and interface/tooling.
- The audit validator now mechanically validates every `primitives-*.jsonl` and `gaps-*.jsonl` family/gap record: required enum fields, string arrays, referenced source/test paths, duplicate IDs, runtime fingerprint shape, supported complete families requiring test evidence, and gap affected entry IDs existing in domain ledgers.
- Existing Cartridge validation still passes: 9,473 domain rows, 9,473 unique IDs, 311 reverse game-only artifacts, 802 campaign actor evidence records, 37 known primitive fingerprints.

### 2026-12-02 — Console partitions validating incrementally

- Current Console partition state: 14 JSONL files, 83 unique `console:` primitive families; support states are 26 complete and 57 partial.
- All current partition rows satisfy the contract field set, tier/review status, complete/missing capability invariants, duplicate-ID checks, and real-path checks for `spoc`, `schemas`, `runtimeEntryPoints`, and `testEvidence`.
- The primitive-family fingerprint derivation now includes `.tsx` sources, so Console UI primitives can be fingerprinted; Cartridge fingerprints were recomputed and validated with unchanged game source.
- Final `primitives-console.jsonl` will be produced only after every partition lane finishes, using `scripts/merge-console-primitives.ts`.

### 2026-12-02 — Console primitive ledger merged

- All Console partition lanes finished. Final merge produced `primitives-console.jsonl` with 164 unique `console:` primitive families: 71 complete and 93 partial.
- The merged Console ledger passed full validation; primitive families are now 201 (37 Cartridge + 164 Console), with 198 live primitive fingerprints validated.
- Audit-owned scripts were formatted with Prettier; they had fallen outside the package `format:check` glob. Type checking and catalogue validation passed unchanged afterward.
- Console gap lanes are authoring `gaps-console.jsonl` under the new `audit/console-gaps/` partition contract; `scripts/merge-console-gaps.ts` is in place and type-checked.

### 2026-12-02 — Exact primitive test-reference validation

- `scripts/validate-audit-catalogue/test_references.ts` now mechanically requires every primitive `testEvidence` entry to cite `path::exact test title`, optionally followed by an integrator note.
- The validator verifies the exact title (and, when present, the note-separated title portion) exists in the cited test file. Existing Cartridge ledger rows pass after allowing the note form.
- Console simulation partitions completed with 45 families; remaining four actor/spatial title mismatches were routed back to their owning lanes.
- Strict script typing was audited with `bun run lint:scripts`; all audit-owned modules (`scripts/audit-dnd35e-corpus*`, `scripts/validate-audit-catalogue.ts`, `scripts/apply-audit-lane-patch.ts`) now pass, while remaining unrelated pre-existing data-importer failures are outside this corpus work.
- After those script fixes, the generator and validator were re-run with unchanged baselines: 9,473 domain rows, 9,473 unique IDs, 311 reverse game-only artifacts, 802 campaign actor evidence records, and 37 known primitive fingerprints.
- W5 readiness review started with review-only lane patches:
  - `rules-actions`: 35-row bounded pilot.
  - `rules-combat-movement`: 45-row scoped lane.
  - `rules-magic-divine`: 22-row scoped lane.
  - `rules-basics-environment`: 24-row scoped lane.
- Lanes must produce only review fields, preserve source-runtime lineage, and omit rows they cannot responsibly review rather than fabricate readiness claims.

### 2026-12-02 — Rules action pilot applied and validated

- The bounded `rules:actions` lane produced a 35-row review-only patch; no shared ledger was edited until the patch validated.
- Lane evidence was normalized to the contract’s string-array `evidence` field without changing evidence text.
- Applied with `scripts/apply-audit-lane-patch.ts`; validation passed.
- Action-row readiness: `composition-required` 19, `cartridge-primitive-missing` 10, `reference-only` 4, `verified-implemented` 2; `reviewStatus` is `complete` for all 35.
- Verified rows cite exact live test titles; no `verified-implemented` row lacks a concrete exact test title.
- Remaining rules rows: 215 `not-reviewed`.
- Full regression still passes after applying the patch: `bun test` — 663 tests, 0 failures, 11,527 assertions.
- Fingerprint integrity correction: recomputing Cartridge primitive fingerprints exposed 11 stale family fingerprints recorded in W4. The governing game source files were unchanged, so the 11 affected `rules:actions` lineage values were normalized to the recomputed fingerprints and the patch artifact was normalized with them; evidence, readiness, and confidence were preserved. Validation then passed.

### 2026-12-02 — Audit validator split

- `scripts/validate-audit-catalogue.ts` is now orchestration only.
- Focused modules added under `scripts/validate-audit-catalogue/`: `paths.ts`, `jsonl.ts`, `domain_entries.ts`, `campaign_actor_records.ts`, and `reverse_gap_records.ts`.
- The refactor preserved validation semantics; `bun x tsc --noEmit`, script type checks, and `bun run scripts/validate-audit-catalogue.ts` all passed with the previous audit totals.

### 2026-12-02 — Rules magic/divine/material lane applied

- The 22-row `rules:magic/divine/creatures/conditions/equipment` lane validated and was applied through `scripts/apply-audit-lane-patch.ts`.
- Readiness for that lane: `verified-implemented` 5, `composition-required` 8, `declared-only` 5, `reference-only` 2, `source-blocked` 2.
- The lane explicitly avoided over-claiming `verified-implemented` for trade economics: `src/utils/trade.ts#BASE_SELL_TO_SHOP_MULTIPLIER` is `0.25`, so the SRD half-price sale rule is not satisfied.
- Domain cumulative totals: 57 of 250 rules rows complete; remaining `not-reviewed` 193; domain readiness now includes 7 verified rows and 2 `source-blocked` rows.
- Cross-lane blocker recorded: no live concentration maintenance state exists, so `cartridge:concentration-maintenance-damage-pipeline` blocks the broader magic lane.

### 2026-12-02 — Rules basics/environment and special-abilities lanes applied

- `rules-basics-environment` lane: 24 rows validated and applied. Readiness: `verified-implemented` 6, `composition-required` 15, `reference-only` 3. The lane initially used ad-hoc `mechanicFamilies` slugs; it was corrected to real `primitives-cartridge.jsonl` family IDs with exact current fingerprints or the global fingerprint only for rows with no governing cartridge family.
- `rules-special-abilities` lane: 35 rows validated and applied. Readiness: `verified-implemented` 5, `composition-required` 28, `declared-only` 2. Every row cites a governing cartridge family and exact current fingerprints.
- Cumulative rules-domain totals after these two lanes: 116 of 250 rows complete; 134 rows pending across `combat/movement`, `skills`, `variant-rules`, and `dm_aids`.
- Cross-domain correction identified: the special-abilities lane found two Cartridge primitive records whose test-evidence/limits appeared stale versus live code (`magic:psionic-manifestation` and `combat:special-attacks-breath`), because live psionic and dragon breath tests exist. They were then corrected in the following section.

### 2026-12-02 — Stale Cartridge primitive records corrected

- `magic:psionic-manifestation` was `partial` with an empty `testEvidence` and a false “no live test” limitation. It now cites the live `executePsionicPower` tests in `tests/dnd35e/magic/psionics_engine_and_ui.test.tsx`, has no missing capability, and is `complete`.
- `combat:special-attacks-breath` had a false “no live breath test” limitation. It now cites the live dragon breath SPOC test and retains the real blocker `cartridge:generic-special-attack-effect-units`; support remains `partial`.
- The exact-title validator caught and forced correction of the breath test title. All Cartridge fingerprints were recomputed, and `bun run scripts/validate-audit-catalogue.ts` passed.

### 2026-12-02 — Rules combat/movement/injury-and-death/root lane applied

- `rules-combat-movement.jsonl` (45 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `verified-implemented` 18, `composition-required` 20, `reference-only` 6, `declared-only` 1.
- Deterministic negative findings retained by that lane include: no initiative ordering, attacks of opportunity filtered but never executed, massive-damage threshold dead, temporary HP not read by damage, nonlethal damage has no writer, cover bonuses inert, and rest healing bypassing the healing SPOC.
- Its note that `combat:special-attacks-breath` had empty test evidence was based on a stale snapshot; that primitive record already cites the live dragon breath SPOC test and still retains `cartridge:generic-special-attack-effect-units`.

### 2026-12-02 — Rules DM Aids lane applied

- `rules-dm-aids.jsonl` (10 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `verified-implemented` 1, `reference-only` 8, `source-blocked` 1.
- `rules:toolspointbuycalc` is verified with explicit medium-confidence limitations; `rules:toolsencountercalc` is source-blocked because its canonical page is front-matter only.
- Cumulative rules-domain totals after these two lanes: 171 of 250 rows complete; 79 rows pending (`skills` 41, `variant-rules` 38).

### 2026-12-02 — Console gap partitions normalized to canonical enum

- Console gap partition lanes A and B are complete (34 + 34 rows). A third partition lane is authoring the remaining IDs.
- The lane task spec incorrectly allowed `uiEditorImpact: additive`; the canonical contract allows only `none | optional | required | unknown`.
- Partition A's 19 `additive` rows and partition B's 5 `additive` rows were normalized to `optional` before merge.
- The active partition lane was steered to use the canonical `uiEditorImpact` enum.
- `scripts/merge-console-gaps.ts` was strengthened so each gap record's `affectedFamilies` must equal the exact primitive families that declare that missing capability. A dry-run over partitions A/B validated 68/68 records with 0 errors and confirmed 35 remaining Console gap IDs still unassigned.
- Partition C completed with the remaining 35 gaps. All 103 Console gap records were merged into `gaps-console.jsonl`; validation initially failed only because the gap validator incorrectly required non-empty `affectedEntryIds` for primitive-level gaps. The contract, validator, and merge semantics now allow empty `affectedEntryIds` when `affectedFamilies` is non-empty and every domain-linkable entry is absent. Validation then passed: 201 primitive families, 122 primitive gaps, 198 validated fingerprints.
- The 103 Console gaps were relabelled from lane partition names into four semantic implementation batches and appended to `GAP_BACKLOG.md` as Batches 10–13: 19 declarative config/schema gaps, 39 simulation/lifecycle gaps, 2 UI/tooling/persistence gaps, and 43 live test/verification gaps. All 103 Console gap IDs are listed in the backlog.

### 2026-12-03 — Cartridge psionic live-pipeline blocker removed

- The live psionic manifestation tests recorded in `magic:psionic-manifestation` invalidate the old `cartridge:psionic-live-pipeline-verification` gap.
- `magic:psionic-augmentation` retains only `cartridge:psionic-pla-augmentation-selection`; its stale live-pipeline limitation was removed.
- `gaps-cartridge.jsonl` now has 19 records; `GAP_BACKLOG.md` Batch 6 now covers explicit PLA augmentation selection plus live evidence for that path.
- A new mechanical check rejects `complete` primitive families that still declare missing capabilities.

### 2026-12-03 — Cartridge complete-family contract violations corrected

- `skills:skill-checks` and `live:cartridge-hooks` were recorded as `complete` while still naming missing capabilities. They are now `partial`.
- `live:cartridge-hooks` retains `cartridge:divine-pool-live-turning-verification`; its psionic live-pipeline blocker was removed because psionics now has live evidence.
- The bug that let these rows pass: validation required complete families to cite evidence and partial families to name missing capabilities, but did not reject complete families with missing capabilities. That check is now implemented and the catalogue still validates.
- Current totals: 201 primitive families, 122 primitive gaps, 198 validated fingerprints.

### 2026-12-03 — Race domain lanes applied

- `races-a.jsonl` (197 rows) and `races-b.jsonl` (198 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Race readiness: `source-blocked` 374, `declared-only` 12, `reference-only` 9; no `verified-implemented` rows.
- Both lanes recorded that the canonical corpus has only the aggregate `races.md` index and no linked legacy race description `.html` files, so no race-specific mechanics are available to verify. The 12 declared-only rows are live artifact declarations with parity explicitly unverified.

### 2026-12-03 — Variant-rules lane applied

- `rules-variant-rules.jsonl` (38 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 33, `reference-only` 3, `authorable-now` 2; no `verified-implemented` rows.
- Several pages contain live sub-variants, but none of the full pages could be `verified-implemented`: the action-point pool is live but the UA die ladder and point-spend consumer diverge; `Whirling Frenzy` and `Spontaneous Domain Casting` are live-tested while the other class variants are absent; Fame/Infamy renown is a different numeric model from the UA reputation table.
- Only one cartridge gap was cited: `cartridge:spell-material-focus-enforcement`.
- Cumulative rules-domain totals after this lane: 209 of 250 rows complete; 41 `skills` rows remain pending.

### 2026-12-03 — Deity lane applied

- `deities.jsonl` patch (38 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `declared-only` 19, `authorable-now` 19; no `verified-implemented` rows.
- The declared-only rows all carry DnD deity artifacts whose domain lists diverge from `gods.md`, especially omitted non-PHB source domains and added domains not in the source. The authorable-now rows are missing Tier 3 deity artifacts entirely and need no runtime change.
- All 38 rows cite `divine:turning-domain-powers` and `progression:resource-pools-class-features` with their exact sorted fingerprint pair and no primitive gaps.

### 2026-12-03 — Psionics lane B failed and was relaunched

- The second psionics child finished with an empty closing message and emitted no `psionics-b.jsonl` patch file.
- It was immediately relaunched for the same assigned slice (lexicographic indexes 215..429); no psionics rows have been applied yet.

### 2026-12-03 — Action-point spend primitive gap added

- The variant-rules lane found that `action_points` is hydrated and `rollActionPointBonus` exists, but no production caller spends an action point on a d20 roll and no source-aligned one-per-round guard is live.
- The Cartridge `combat:action-economy` family now records `cartridge:action-point-spend-live-pipeline`; the new gap record captures the missing generic spend pipeline and the `unearthed_arcana` tier-ladder/guards needed by `rules:unearthedcombat`.
- `rules:unearthedcombat` is now `cartridge-primitive-missing` and cites that new gap; its reproducible review-only patch was saved as `lane-patches/rules-unearthedcombat-action-points.jsonl`.
- `GAP_BACKLOG.md` Batch 1 now includes the action-point spend pipeline, and validation passes with 123 total primitive gaps.

### 2026-12-03 — Current domain coverage snapshot

| Domain | Rows | Complete | Pending | Current readiness notes |
| :--- | ---: | ---: | ---: | :--- |
| Rules | 250 | 209 | 41 | `skills` is the only pending subdomain; action-point correction is applied. |
| Races | 395 | 395 | 0 | 374 `source-blocked`, 12 `declared-only`, 9 `reference-only`; race-source defect is the blocker. |
| Deities | 38 | 38 | 0 | 19 `declared-only`, 19 `authorable-now`; domain artifacts diverge from source or are absent. |
| Items | 405 | 0 | 405 | Two bounded lanes are running. |
| Psionics | 430 | 430 | 0 | Both lanes applied; verified rows are backed by live psionic-pipeline tests. |
| Spells | 4,654 | 0 | 4,654 | First bounded lane launched. |
| Feats | 1,966 | 1,165 | 801 | Lanes A-E applied; four further disjoint feats partitions are running for the next 801 pending rows |
| Classes | 360 | 55 | 305 | Base-class lane applied; first pending-class lane is running. |
| Monsters | 975 | 975 | 0 | All lanes applied; every canonical monster page is a sparse extracted stat-block stub |

### 2026-12-03 — Psionics lane A applied and primitive-gap corrections

- `psionics-a.jsonl` (215 rows) applied through `scripts/apply-audit-lane-patch.ts`; initial validation failed because ten `primitive-missing` rows carried no gap IDs.
- The four Console-gated rows now cite `console:declarative-breath-configuration` or `console:multi-entity-displacement-transaction`; `crisisofbreath` no longer cites an unrelated Cartridge gap.
- Four Cartridge gaps were added because the lane evidence named missing laws rather than existing action-taxonomy work: `cartridge:psionic-xp-cost-economy`, `cartridge:wish-like-effect-resolution`, `cartridge:psionic-permanence-trigger-release-economy`, and `cartridge:psionic-interplanar-resolution`.
- `magic:psionic-manifestation` and `magic:spell-targeting` are now `partial` because those psionic systems have no current resolver owner; validation passes.
- Psionics readiness after lane A: 215/430 rows complete, 215 pending. The reproducible row-level correction patch is saved as `lane-patches/psionics-a-gap-corrections.jsonl`.

### 2026-12-03 — Base-class lane applied and alternate-class gaps added

- `classes-base.jsonl` (55 rows) applied; validation initially failed for `binder`, `shadowcaster`, and `truenamer`.
- Their deterministic “no vestige / mystery / utterance” findings are now backed by Cartridge gaps: `cartridge:pact-magic-vestige-binding-resolution`, `cartridge:shadow-mystery-binding-resolution`, and `cartridge:truename-utterance-recitation-resolution`.
- `GAP_BACKLOG.md` now has Cartridge Batch 8 for alternate class magic primitives and Cartridge Batch 9 for psionic XP, plane, permanence, and wish-like resolution. The reproducible row-level correction patch is saved as `lane-patches/classes-alternate-magic-corrections.jsonl`.
- Console gap batches were renumbered to 10–13 so all Cartridge batches stay ahead of them.

### 2026-12-03 — Gap-register totals update

- Cartridge primitive families: 37 total, `partial 23`, `complete 14`.
- Cartridge gaps: 27 records; Console gaps: 103 records; total primitive gaps: 130.
- Catalogue validation still passes with 9,473 domain entries, 9,473 unique IDs, 201 primitive families, 130 gaps, and 198 validated fingerprints.

### 2026-12-03 — Rules/skills lane failed and was resumed

- The rules/skills child failed before finishing; it left 41 rows on disk but lines 16–41 are invalid JSON and some rows are missing required evidence/fingerprint values.
- The existing invalid patch has not been applied. The same lane was resumed with a stricter rewrite instruction: all 41 rows must parse, carry all 9 required fields, preserve exact source blobs/evidence/fingerprints, and report final readiness counts.
- Rules-domain completion remains 209/250 until the repaired 41-row skills patch is applied.

### 2026-12-03 — Monsters lane A applied

- `monsters-a.jsonl` (233 rows, indexes 0..232) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `source-blocked` 233, `confidence: high` 233; no `verified-implemented` rows and no primitive-gap citations.
- The lane confirmed that every canonical monster page in its slice is a sparse statblock stub with no ability scores, AC, HP, attacks, saves, skills, feats, or special qualities.
- Ten same-name game artifacts in the slice were recorded as context-only evidence, not parity claims, matching the `races:aasimar` precedent and the W11 gate.
- Monster coverage: 233/975 complete; 742 rows remain.

### 2026-12-03 — Psionic domain lanes completed

- `psionics-a.jsonl` (215 rows) and `psionics-b.jsonl` (215 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 357, `cartridge-primitive-missing` 25, `authorable-now` 26, `declared-only` 10, `verified-implemented` 6, `console-primitive-missing` 5, `reference-only` 1.
- Verified rows all cite the live psionic pipeline tests in `tests/dnd35e/magic/psionics_engine_and_ui.test.tsx`.
- The addendum confirms 41 rows were kept coherent after late gap creation: their `mechanicFamilies`, RUNTIME evidence, and `reviewedRuntimeFingerprint` were resynchronized to the final gaps.
- Schema findings recorded for future primitive batching: psionic `areaShape` lacks line/cylinder/point-of-origin forms, PR formulas cannot express `base + manifester level` in the current field shape, `vigor` temporary HP, nonlethal damage flags, and undead-inversion healing are absent, and the manifesting-time enum rejects long preparation times.
- Generator classification findings are recorded rather than treated as review blockers: replacement-character corruption is cosmetic mojibake, and missing `**Field:**` metadata is a bold-vs-plain Markdown artifact.

### 2026-12-03 — Monsters lane B applied

- `monsters-b.jsonl` (233 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `source-blocked` 233; no primitive families or gaps cited because the canonical pages are sparse statblock stubs with no mechanics to compare.
- The lane preserved the same-name artifact trap: 21 exact-presence rows recorded artifact declarations as context-only evidence, never as implementation parity.
- Monster coverage: 466/975 complete; 509 rows remain.

### 2026-12-03 — Rules/skills lane failed again; staged rewrite started

- The rules/skills child failed a second time while writing the full 41-row patch, after completing its research but before emitting a valid file.
- It was resumed with a staged instruction: write only rows 0..20 first, then append rows 21..40 in a later turn. This reduces the output size per turn and avoids repeating the failed full-file emit.
- The invalid patch remains unapplied. Rules-domain completion remains 209/250.

### 2026-12-03 — Feats lane failed and was relaunched

- The first feats lane failed before finishing and left no `feats-a.jsonl` patch file.
- It was immediately relaunched for the same 233-row assignment with the instruction to write in sequential chunks if needed and to report only after all 233 rows pass a final JSON parse check.
- Feat-domain coverage remains 0/1966.

### 2026-12-03 — Items lane A applied

- `items-a.jsonl` (203 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness after the resistance-gap correction: `composition-required` 120, `cartridge-primitive-missing` 18, `authorable-now` 33, `declared-only` 15, `reference-only` 9, `verified-implemented` 7, `console-primitive-missing` 1.
- Live-verified rows are backed by exact-titled equipment tests; same-name artifacts and alias artifacts remained `declared-only` because no test compares them to the canonical item page.
- Recorded findings include the `fortification_moderate = 75` value deviation from the SRD, the `darkvisionFt` schema-key mismatch on `goggles_of_night.json`, and the item-DAG energy-resistance projection hole.

### 2026-12-03 — Equipped-item energy resistance gap added

- Items lane A found that `energyResistances` are read for spell/status bundles but never projected from equipped items, leaving all armor energy-resistance/Cube/Frost Brand rows `composition-required` with no registered gap.
- `cartridge:equipped-item-energy-resistance-dag-projection` was added; `inventory:equipment` and `state:stat-dag-projection` are now `partial`.
- The 15 affected item rows are corrected to `cartridge-primitive-missing` in the final ledger; the reproducible patch is saved as `lane-patches/items-energy-resistance-corrections.jsonl`.
- Gap-register totals: 28 Cartridge gaps, 103 Console gaps, 131 total primitive gaps.

### 2026-12-03 — Monsters lane C applied

- `monsters-c.jsonl` (233 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `source-blocked` 233; no primitive families or gaps cited because all assigned pages remain sparse statblock stubs with no mechanics.
- The 15 exact-artifact rows in the slice were recorded as context-only evidence; several have no titled test reference at all, which the lane captured explicitly.
- Monster coverage: 699/975 complete; 276 rows remain.

### 2026-12-03 — Rules/skills lane restarted as small chunks

- The repeated full/stage-1 skills runs kept failing while writing large JSON rows.
- The old partial `rules-skills.jsonl` is still invalid and remains unapplied.
- Skills review has been restarted as independent 10-row chunk lanes under `lane-patches/rules-skills-00-09.jsonl`, `rules-skills-10-19.jsonl`, etc. Each chunk uses the same 9-field review-only contract and exact source/blob/fingerprint rules.
- Rules-domain completion remains 209/250 until all chunks are applied.

### 2026-12-03 — Spells lane A applied

- `spells-a.jsonl` (233 rows) applied through `scripts/apply-audit-lane-patch.ts`.
- Readiness: `composition-required` 105, `authorable-now` 73, `cartridge-primitive-missing` 22, `source-blocked` 20, `declared-only` 11, `console-primitive-missing` 1, `reference-only` 1; no verified-implemented rows.
- The lane honestly used `Schema-load test:` and `Effect-unit test:` prefixes rather than claiming live-pipeline parity from schema/effect-only tests.
- Validation initially rejected all 233 rows because the lane stripped the `sha256:` prefix from cited-family fingerprints. A deterministic correction patch recomputed each row from its cited `mechanicFamilies` in canonical `sha256:` form; validation then passed.
- Spell coverage: 233/4654 complete.

### 2026-12-03 — Monsters lane D applied

- `monsters-d.jsonl` (233 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `source-blocked` 233; no primitive families or gaps cited because all assigned pages remain sparse statblock stubs with no mechanics.
- Monster coverage: 932/975 complete; 43 pending rows remain.

### 2026-12-03 — Pending-class lane A applied

- `classes-pending-a.jsonl` (233 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness in the applied slice: `composition-required` 199, `authorable-now` 12, `declared-only` 10, `verified-implemented` 9, `cartridge-primitive-missing` 2, `source-blocked` 1.
- Verified rows cite live multiclass/builder tests; the 10 exact-artifact classes without live builder coverage stayed `declared-only`.
- Combined class-domain readiness after application: `composition-required` 235, `authorable-now` 26, `declared-only` 11, `verified-implemented` 10, `cartridge-primitive-missing` 5, `source-blocked` 1; 72 class rows remain pending.

### 2026-12-03 — Monster domain completed

- `monsters-e.jsonl` (43 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `source-blocked` 43; no primitive families or gaps cited because all assigned pages remain sparse statblock stubs with no mechanics to compare.
- The final exact-presence rows (`wolf`, `wraith`, `zombie`) were recorded as context-only evidence; their generated artifacts do not compare against the canonical stub.
- Monster coverage: 975/975 complete; all 975 canonical monster/template rows are `source-blocked`.

### 2026-12-03 — Skills chunk 10-19 applied

- `rules-skills-10-19.jsonl` (10 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 8, `declared-only` 2.
- The chunk separated live partial skill paths from missing canonical clauses and cited genuine gaps only where they were the blocker.
- The stale invalid `rules-skills.jsonl` patch artifact was removed after switching to chunked lanes.
- Rules-domain coverage: 219/250 complete; 31 skills rows remain.

### 2026-12-03 — Skills chunk 0-9 applied

- `rules-skills-00-09.jsonl` (10 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `verified-implemented` 6, `composition-required` 3, `declared-only` 1.
- Live skill paths were accepted only when exact-titled live tests exercised the real resolver/verb; absent paths remained composition-required or declared-only.
- Rules-domain coverage: 229/250 complete; 21 skills rows remain in active or final chunks.

### 2026-12-03 — Items lane B failed and was split

- The original items lane B failed before finishing and left no `items-b.jsonl` patch file.
- The remaining 202 item rows were relaunched as two smaller partitions:
  - `items-b-1.jsonl` for pending-only indexes 0..100.
  - `items-b-2.jsonl` for pending-only indexes 101..201.
- Item-domain coverage remains 203/405.

### 2026-12-03 — Final standalone skills row applied

- `rules-skills-40.jsonl` (`rules:useskill`) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required`, high confidence.
- The lane found 83 declared Tier 3 skill action costs, but the live intent affordability pipeline still hardcharges every skill use as a standard action; the row cites `cartridge:action-taxonomy-orchestrator`.
- Rules-domain coverage: 230/250 complete at the time the row was applied; the later 20-29 chunk subsequently reduced the remaining count to 10.

### 2026-12-03 — Skills chunk 20-29 applied

- `rules-skills-20-29.jsonl` (10 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 7, `declared-only` 3; no primitive gaps cited because no assigned row was primitive-missing.
- Recorded findings include the absent `psicraft` Tier 3 declaration, the Ride artifact's contradictory armor-check-penalty value, and the Sleight of Hand artifact's extra/missing canonical modifiers.
- Rules-domain coverage: 240/250 complete; 10 skills rows remain in the running final chunk.

### 2026-12-03 — Rules/skills domain completed

- `rules-skills-30-39.jsonl` (10 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 6, `verified-implemented` 3, `declared-only` 1.
- Final skills findings recorded: Speak Language lacks language-knowledge runtime, Use Psionic Device has no declaration/runtime/test, and survival is declared-only with no runtime consumers.
- The parallel skills chunks completed the domain after replacing the earlier failed single-patch approach.
- Final rules-domain readiness: `composition-required` 147, `verified-implemented` 46, `reference-only` 26, `declared-only` 15, `cartridge-primitive-missing` 11, `source-blocked` 3, `authorable-now` 2.
- Rules coverage: 250/250 complete.

### 2026-12-03 — Spells lane B failed and was relaunched

- The first spells lane B run failed near completion and left no `spells-b.jsonl` patch file.
- It was relaunched for the same pending-only index 0..232 assignment with an explicit sequential-chunk fallback and a stricter live-pipeline evidence rule.
- Spell-domain coverage remains 233/4654.

### 2026-12-03 — Class domain completed

- `classes-pending-b.jsonl` (72 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 293, `authorable-now` 30, `cartridge-primitive-missing` 12, `declared-only` 12, `verified-implemented` 12, `source-blocked` 1.
- The two final live-verified rows are Sorcerer and Wizard; both cite the same live multiclass spellbook test through the real builder path.
- The lane preserved several honest corrections: Fraz-Urb'luu alter reality duplicates wish, not miracle; the sorcerer/wizard artifacts omit the canonical `Profession (Wis)` skill; and shadowdancer remains declared-only because its live coverage is registry-load only.
- Class coverage: 360/360 complete.

### 2026-12-03 — Feats lane A applied

- `feats-a.jsonl` (233 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 185, `authorable-now` 16, `source-blocked` 12, `declared-only` 11, `verified-implemented` 5, `cartridge-primitive-missing` 3, `reference-only` 1.
- The lane corrected several hallucinated path/symbol references before finalizing; all remaining test titles and cited paths were independently resolved.
- Nineteen source-corruption rows were handled explicitly: twelve are `source-blocked` because a replacement character destroys a load-bearing value; the others disclose the corruption without upgrading on same-name artifact presence.
- Feat coverage: 233/1966 complete.

### 2026-12-03 — Items partition B2 failed and was split

- The original `items-b-2.jsonl` lane failed before finishing and left no patch file.
- Its assignment (pending-only indexes 101..201) was split into:
  - `items-b-2a.jsonl` for pending-only indexes 101..150.
  - `items-b-2b.jsonl` for pending-only indexes 151..201.
- Item-domain coverage remains 203/405.

### 2026-12-03 — Items partition B1 applied

- `items-b-1.jsonl` (101 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 73, `cartridge-primitive-missing` 7, `authorable-now` 11, `verified-implemented` 4, `declared-only` 2, `console-primitive-missing` 3, `reference-only` 1.
- Item-domain readiness after application: `composition-required` 193, `authorable-now` 44, `cartridge-primitive-missing` 25, `declared-only` 17, `verified-implemented` 11, `reference-only` 10, `console-primitive-missing` 4.
- The lane preserved several concrete divergences rather than upgrading on artifact presence, including the mithral-chain-shirt value divergence and the missing equipped-item projection for damage reduction, spell resistance, and senses.
- Item coverage: 304/405 complete; 101 rows remain in the split B2 partitions.

### 2026-12-03 — Spells lane B applied

- `spells-b.jsonl` (233 rows) was received in bare-hex fingerprint form. A deterministic correction patch recomputed each cited-family fingerprint in canonical `sha256:` form before application.
- Readiness: `composition-required` 104, `source-blocked` 39, `authorable-now` 39, `cartridge-primitive-missing` 29, `console-primitive-missing` 9, `declared-only` 13; no verified-implemented or reference-only rows.
- The lane explicitly avoided parity claims from schema-load/effect-unit tests and labeled artifact-backed spell rows as unverified.
- Spell coverage: 466/4654 complete.

### 2026-12-03 — Items partition B2a failed and was split

- The original `items-b-2a.jsonl` lane failed before finishing and left no patch file.
- Its 50-row assignment was split; the first retry covers pending-only indexes 101..125 in `items-b-2a-1.jsonl`.
- The remaining B2/B2a rows are covered by the running `items-b-2b` lane and the upcoming `items-b-2a-2` lane.

### 2026-12-03 — Items B2 pending-index remapping corrected

- Applying `items-b-1` changed the item ledger from 202 pending rows to 101 pending rows, invalidating the original B2 index offsets (101..201).
- Corrected mapping:
  - `items-b-2a-1`: current pending-only indexes 0..24.
  - `items-b-2a-2`: current pending-only indexes 25..49.
  - `items-b-2b`: current pending-only indexes 50..100.
- The running `items-b-2b` lane was steered to the corrected 50..100 window so the remaining item lanes do not overlap.

### 2026-12-03 — Items partition B2b corrected and applied

- `items-b-2b.jsonl` was recomputed under the corrected current pending-only index window 50..100 after the B2 index remapping.
- Readiness: `composition-required` 37, `authorable-now` 5, `reference-only` 3, `cartridge-primitive-missing` 4, `declared-only` 1, `verified-implemented` 1.
- Integrator correction: two no-family rows had the global fingerprint prefixed as `sha256:95835e6c...`; they were restored to the exact `inventory.json` global fingerprint before application.
- The lane explicitly avoided parity where `wild` had only mock-equipment coverage and recorded the hunger-path limitation on `items:sustenance`.
- Item coverage: 355/405 complete; 50 rows remain in the B2a chunks.

### 2026-12-03 — Feats partition D applied

- `feats-d.jsonl` (233 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 188, `authorable-now` 20, `declared-only` 15, `cartridge-primitive-missing` 7, `verified-implemented` 3.
- The three verified rows use exact-titled live-pipeline tests; pact-magic, shadow-mystery, and truename blockers were routed to their matching cartridge gaps.
- Feat-domain readiness after application: `composition-required` 373, `authorable-now` 36, `declared-only` 26, `source-blocked` 12, `cartridge-primitive-missing` 10, `verified-implemented` 8, `reference-only` 1.
- Feat coverage: 466/1966 complete.

### 2026-12-03 — Feats partitions B/C/D/E completed the A-E wave

- Feats partitions B, C, D, and E were all applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Feat-domain readiness is now `composition-required` 959, `declared-only` 68, `authorable-now` 62, `cartridge-primitive-missing` 32, `verified-implemented` 25, `source-blocked` 17, `reference-only` 2.
- The running B2a-2 item lane was steered to anchor to the 50-row pending list before B2a-1 application, avoiding an empty index window.
- Feat coverage: 1165/1966 complete.

### 2026-12-03 — Items partition B2a-1 applied

- `items-b-2a-1.jsonl` (25 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 12, `authorable-now` 8, `cartridge-primitive-missing` 3, `declared-only` 2.
- The final 25 item rows remain in `items-b-2a-2.jsonl`, anchored to `items:sizealteration` through `items:strandofprayerbeads`.
- Item coverage: 380/405 complete.

### 2026-12-03 — Item domain completed

- `items-b-2a-2.jsonl` (25 rows) applied through `scripts/apply-audit-lane-patch.ts`; validation passed.
- Readiness: `composition-required` 13, `cartridge-primitive-missing` 5, `authorable-now` 4, `reference-only` 2, `verified-implemented` 1.
- The single verified row (`items:speed`) cites the live M123 equipment/DAG/attack-routine test.
- Final item-domain readiness: `composition-required` 255, `authorable-now` 61, `cartridge-primitive-missing` 37, `declared-only` 20, `reference-only` 15, `verified-implemented` 13, `console-primitive-missing` 4.
- Item coverage: 405/405 complete.

### 2026-12-03 — Feats partition F failed and was split

- The first `feats-f` lane finished without producing `feats-f.jsonl`.
- Its 233-row assignment was split into three smaller partitions:
  - `feats-f-1.jsonl` for current pending-only indexes 0..79.
  - `feats-f-2.jsonl` for current pending-only indexes 80..156.
  - `feats-f-3.jsonl` for current pending-only indexes 157..232.
- Feat-domain coverage remains 1165/1966.

### 2026-12-03 — Spells partition C failed and was split

- The first `spells-c` lane failed before finishing and left no `spells-c.jsonl` patch file.
- It was relaunched as a smaller first partition, `spells-c-1.jsonl`, covering current pending-only indexes 0..119.
- The remainder of the original C window will be launched after the smaller partition completes.
- Spell-domain coverage remains 466/4654.

### 2026-12-04 — Upstream pull 446aa402f..d35425c08 absorbed; religion primitives registered

- The upstream tree moved from `446aa402f` (M209 religion loop) to `d35425c08` (M210 settlement/homestead
  economy, M211 command authority, Leadership / Handle Animal / Ride, gambits, homestead UI).
  The pull touched 121 files, 70 of them runtime sources.
- Verified that the religion runtime was NOT changed by the pull: `src/systems/religion.system.ts`,
  `src/systems/social/tag_affinity.ts`, `src/systems/invariant_track.system.ts`,
  `src/rulesets/dnd35e/combat/invariant_enforcement.ts`, `src/rulesets/dnd35e/combat/invariant_scaling.ts`,
  `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/builder/builder_validation.ts`
  and `src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts` are byte-identical, so every M209 finding
  still holds. `src/rulesets/dnd35e/magic/spell_cast_resolver.ts` moved by 12 lines but keeps the divine
  opposed-descriptor block (now at lines 152-172).
- New Console family registered: `console:religion-worship-and-patronage` (partial) with four console gaps:
  `console:religion-consequence-action-coverage`, `console:religion-clergy-rite-eligibility`,
  `console:religion-material-affinity-rule-declarativization`, `console:religion-deity-tenet-source-unification`.
  The pull widened the first gap: `ConsequenceAction` now also declares `open_dialogue`,
  `toggle_settlement_policy`, `assign_settlement_role`, `claim_settlement_treasury`, `complete_civic_shift`
  and `open_ui_modal`, all of which the religion dispatcher still drops silently.
- New Cartridge family registered: `divine:religious-class-patron-enforcement` (partial) with eight missing
  capabilities and seven new cartridge gaps:
  `cartridge:religious-class-level-progression-gating`,
  `cartridge:religious-class-opposed-alignment-casting-restriction`,
  `cartridge:religious-class-neutrality-alignment-clause`,
  `cartridge:religious-class-violation-suppression-scope`,
  `cartridge:religious-class-scaling-pool-revocation`,
  `cartridge:religious-class-cohort-alignment-gate`,
  `cartridge:unimplemented-invariant-watched-rules`.
  The shared `cartridge:declarative-content-id-branch-removal` row was widened to the new family and to
  `classes:druid`.
- New M210/M211 primitive families registered (the pull's new primitives were otherwise unclaimed):
  Console `console:command-authority-and-gambit-control`,
  `console:settlement-and-homestead-governance`, `console:farming-and-livestock-husbandry`,
  `console:settlement-economy-and-stockpiles`; Cartridge `skills:leadership-and-command-authority`,
  `skills:handle-animal-training`, `skills:ride-and-mount-handling`.
  New gaps: `console:command-authority-domain-taxonomy-extensibility`,
  `console:companion-gambit-vocabulary-extensibility`, `console:settlement-role-vocabulary-extensibility`,
  `console:farming-verb-vocabulary-extensibility`, `console:husbandry-verb-vocabulary-extensibility`,
  `console:settlement-economy-policy-authorability`, `cartridge:command-authority-duplicate-content-source`,
  `cartridge:handle-animal-class-agnostic-bonus`, `cartridge:leadership-cohort-recruitment-lifecycle`,
  `cartridge:leadership-table-tier3-declarativization`, `cartridge:ride-mount-task-content-branching`.
- Ledger state after merge: 169 Console primitive families, 41 Cartridge primitive families,
  113 Console gaps, 40 Cartridge gaps.

### 2026-12-04 — Runtime lineage invalidated by the upstream pull

- The pull changed the governing files of 151 of 203 primitive families, so every dependent reviewed row
  lost valid runtime lineage under the contract rule "Runtime fingerprint changes invalidate the affected
  family and its dependent entries".
- Full test suite re-run on the pulled tree: 676 pass, 0 fail, 11790 assertions across 97 files
  (`.staging/test-results.xml`).
- A per-family old-to-new fingerprint map was computed from git history
  (`.staging/family-fingerprint-map.json`) so lineage can be refreshed only against families that really changed.
- 3214 completed rows across nine domain ledgers are affected; they were grouped into 16 re-review lanes
  (`.staging/lanes/`) by domain, each with the exact diff surface of its governing files and a precomputed
  refreshed fingerprint. Lanes are running under `.staging/lanes/<lane>.patch.jsonl`.

### 2026-12-04 — Re-review lanes 1 (deities, feats A-C, items, psionics A) applied

- Applied lane patches: `deities-L01` (38), `feats-L01` (250), `feats-L02` (250), `feats-L03` (250),
  `items-L01` (238), `psionics-L01` (250) — 1276 rows refreshed to current runtime lineage.
- Readiness corrections found by the lanes:
  - `deities:lendys` `authorable-now` → `source-blocked`: the canonical gods.md Favored Weapon cell is empty
    while `DnD35DeityDefinitionSchema.favoredWeaponId` is required, so no canonical record can be completed
    from this corpus. This is a source-data defect, not a primitive gap.
  - `feats:dragoncohort` `verified-implemented` → `composition-required`: the artifact, the
    `evaluateCohortEligibilityForMaster` entry point, and the live test prove the feat-specific -3 ECL and
    the binding of an already supplied cohort, but neither artifact nor runtime selects or recruits the
    canonical Table 3-14 dragon cohort.
  - The deities lane also corrected material canonical-evidence errors (Bahamut's missing Protection domain,
    Erythnul's missing War domain, Obad-Hai's missing Plant and Water domains, Olidammara's noncanonical Mind
    claim) and recorded the explicit cleric-eligibility clauses for Astilabor, Bahamut, and Tiamat.
- The deities lane confirmed that no deity row may claim `verified-implemented`: the M209 registry test
  resolves all 19 artifacts but its visible per-deity assertions cover only Pelor, Nerull, Heironeous, and
  Hextor, and the favor-tier boons, prayer interventions, apostasy wrath, whisper snippets, and tag affinities
  in those artifacts are game-authored additions rather than canonical D&D deity mechanics.

### 2026-12-04 — New primitive gaps registered from the re-review findings

Twelve cartridge gaps and two console gaps were added, each declared by the primitive family that owns the
missing capability, so the catalogue records what the new M210/M211 code still cannot express:

- Cartridge: `cartridge:leadership-score-range-extension`,
  `cartridge:leadership-follower-capacity-modifiers`,
  `cartridge:handle-animal-trick-capacity-modifiers`,
  `cartridge:feat-specific-handle-animal-target-override`,
  `cartridge:ride-mount-eligibility-predicates`,
  `cartridge:mounted-combat-reactive-negation`,
  `cartridge:exalted-companion-effective-level-selection`,
  `cartridge:mount-companion-acquisition-lifecycle`,
  `cartridge:familiar-and-psicrystal-acquisition-content`,
  `cartridge:crew-and-vessel-command-orchestration`,
  `cartridge:wild-empathy-animal-target-taxonomy`,
  `cartridge:companion-attack-event-coupling`.
- Console: `console:item-activation-use-budget-calendar`,
  `console:item-triggered-actor-composition-path`, both declared by `console:item-effect-application`.
- Ledger state after the merges: 169 Console primitive families, 41 Cartridge primitive families,
  115 Console gaps, 52 Cartridge gaps.

---

## 2026-12-05 — Upstream M212 absorbed (commit 4c046194f)

### Runtime absorbed

The upstream pull added milestone M212 (actor life cycle and aging, gestation/egg incubation, a multi-gender
reproduction matrix with Tier 3 species compatibility, unified taming with Wild Empathy, households/kinship
estates, and campaign gender definitions) plus the classic-ruleset parity projection for the new stage tables.

- New Console primitives registered: `console:actor-life-stage-and-aging` (`src/systems/lifecycle/age_stage.system.ts`),
  `console:gestation-and-egg-incubation` (`gestation_egg.system.ts`),
  `console:reproduction-and-fertility` (`reproduction.system.ts`),
  `console:household-and-kinship-estate` (`src/systems/social/household.system.ts`).
- New cartridge primitive registered: `creatures:lifecycle-species-compatibility-and-taming`
  (`src/rulesets/dnd35e/lifecycle_resolver.ts`, wiring `RulesetContract.resolveLifeStageTable`,
  `resolveSpeciesCompatibilityRules`, `resolveReproductionParams`, `onOffspringSynthesized`,
  `resolveTamingCheck`, `hasActiveRuleOverride`, `resolveActorEffectiveTags`).
- New Tier 3 content: `public/data/rulesets/dnd35e/stage_tables.json` (15 tables) and
  `species_compatibility.json` (11 rules), plus `public/data/campaigns/default/` showcase copies.
- New live tests: `tests/social/lifecycle_reproduction_taming.test.ts` (8 tests). Full suite re-run on
  4c046194f: **684 pass, 0 fail, 11,952 assertions, 98 files** (`.staging/test-results-m212.xml`).
  Adding that junit exposed and repaired stale test citations in 44 ledger cells across `classes`, `feats`,
  `items`, `psionics` and `rules`: moved test paths (`friendly_fire_spoc` moved to `tests/combat/`,
  `psionics_engine_and_ui` renamed `.tsx`, the Lliira Blessing regression moved into
  `reactive_and_spell_audit_regressions.test.ts`), truncated titles (cartridge pyramid layers, smoke tests,
  breath SPOC, sensory counters), a mangled `::` inside a poison citation, and straight-vs-curly apostrophes.
  Every repaired citation now matches a verbatim title that passed in the new suite.
- New whole-audit runtime fingerprint: `69e46375b6d49a7621f3583518dc2bc6e1251d35be0d0bb6316587237e881a20`
  (428 `.ts` files under the fingerprint roots; the previous value `95835e6c8df3e14d9cef568d2860577500eb26782e7cbbe56cca73c4d1ef4b62`
  was pre-M210). `docs/dnd35e/corpus/catalogue/audit/inventory.json` was updated to the new value and every
  cartridge/console family fingerprint was recomputed (124 of 210 families changed).

### M212 lineage analysis (verified, not assumed)

- 124 primitive families changed fingerprint. 92 changed only through additive `src/types/*` surface
  (new optional fields and two new registries) — verified by diff inspection: the only removals in those type
  files are doc-comment rewrites and trailing-comma restructurings, so no existing field changed meaning.
- 32 families changed through files with real behavioural edits and were re-reviewed row by row
  (`.staging/m212-family-change-digest.md` records the verified change for each family; 1,927 rows cite at
  least one of those families and are being re-reviewed in the wave-3 lanes).
- Verified canonical facts recorded for the re-review:
  - The seven PHB aging tables are exactly canonical (`docs/dnd35e/corpus/rules/basics/vital-statistics.md`,
    Table: Aging Effects) for human/dwarf/elf/gnome/half-elf/half-orc/halfling; the campaign `human` copy
    differs only in its `label` string.
  - Wild Empathy canonical text (`compendium/classes/druid.md`, `ranger.md`) is a Diplomacy-style *attitude*
    improvement within 30 feet taking 1 minute, d20 + class level + Charisma modifier, with –4 for a magical
    beast of Intelligence 1–2. The runtime now supplies the arithmetic and the class-feature tags but grants a
    bond-strength gain instead of an attitude shift, has no 30-foot/1-minute gate, and adds a +2 Handle Animal
    synergy the canonical Handle Animal page does not state (the canonical syn bonus is on Ride checks).
  - Wild Empathy class-feature artifacts for druid, ranger and totemist all grant the feature at level 1 with a
    `wild_empathy_effective_level` scaling pool, matching the canonical progression tables.
  - Religion behaviour was NOT changed by the pull: `src/systems/religion.system.ts`, `tag_affinity.ts`,
    `invariant_track.system.ts`, `invariant_enforcement.ts` and `invariant_scaling.ts` are byte-identical.
    `attitude_projection.ts` changed only reproduction eligibility (beast-party parity, initiator-side
    non-reproductive check) and the `narrative_only` literal.

### New primitive gaps registered from the M212 re-review

- Cartridge: `cartridge:wild-empathy-canonical-outcome-and-timing`,
  `cartridge:ride-canonical-task-and-acp-parity`, `cartridge:mounted-combat-lifecycle`,
  `cartridge:mounted-cover-reflex-bonus`, `cartridge:rally-check-and-command-range-resolver`,
  `cartridge:teamwork-benefit-membership-resolver`, `cartridge:mount-movement-mode-declarative-state`,
  `cartridge:carrying-capacity-and-plane-gravity-modifiers`, `cartridge:feat-to-scaling-pool-contribution`.
- Ledger state after these merges: 173 Console primitive families, 42 Cartridge primitive families,
  115 Console gaps, 71 Cartridge gaps (counts as of this writing; the wave-3 lanes may add more).
- Governance fixes applied while registering these gaps: `cartridge-families` that declare missing
  capabilities are now `partial`, five `existingSpocToExtend` references pointed at files that do not exist
  in the current tree (retargeted to the real SPOCs), `rules:wildempathy` was replaced by the four class rows
  that actually carry the canonical Wild Empathy content, and one inexact test title was corrected.

### Applied patches

`rules-m212` (2 rows) and `feats-L05` (250 rows) were applied. Readiness corrections recorded:
`rules:skillride` composition-required is retained with the three new mounted/Ride gaps; `feats:mountedcasting`,
`feats:mountedcombat`, `feats:mountedmobility`, `feats:naturalleader` and `feats:practicedcohort` became
`cartridge-primitive-missing`; `feats:naturalbond` gained `cartridge:feat-to-scaling-pool-contribution`.

### Still running

Wave-3 lanes (`*-m3-*`) are re-reviewing the 1,927 rows that cite a semantically-changed family; the
`classes-L01`, `spells-L01/L02`, `psionics-L02` and `feats-L04/L06` lanes from the M210/M211 wave are also in
flight. The `classes.jsonl` validator complaints (100 rows citing pre-M210 fingerprints from the earlier
`lane-patches/` batch) will clear when `classes-L01` is applied.

---

## 2026-12-05 — Fabricated canonical evidence found in the feats ledger (integrity finding)

While re-reviewing the alphabetical `W` window of the feats catalogue, lane `feats-L06` found that the recorded
`evidence` for six rows states mechanics that **do not exist on the canonical source page at all**. Independent
verification of the same four rows against `docs/dnd35e/corpus/compendium/` confirms the finding:

| entry | ledger claim (invented) | actual canonical mechanic |
| --- | --- | --- |
| `feats:wanderersdiplomacy` | "Diplomacy to hitch a ride, get directions or obtain information … failing by 5 or more produces a wrong story" | PHB II p. 77: three abilities — *Canny Merchant* (Diplomacy DC 10 + (item gp cost − community gp limit)/1,000), *Intuitive Communication* (Sense Motive, 1d20 minutes, DC 20/30), *Social Agility* (Bluff as Diplomacy, standard action, 1 minute then one grade more hostile for 10 minutes) |
| `feats:waterdevotion` | "spend a turn attempt to summon a Small water elemental (as summon monster I) … turn or rebuke elementals at -4" | Complete Champion Water Devotion: once per day, a standard action pours a full waterskin and summons a water elemental sized by character level (Small 1-5, Medium 6-10, Large 11-15, Huge 16-20) that follows your commands for 1 minute; stackable, and each expended turn/rebuke use adds one daily use |
| `feats:winterschampion` | "wolf animal companion gains cold immunity, +3 Hide in snow, extra 1d8 cold damage" | Frostburn p. 94: adds the 1st-4th level Cold and Winter domain spells to the paladin spell list (no 5th+ spells, no domain granted powers, not available to cleric levels) |
| `feats:wintersmount` | "special mount gains +6 Con checks, -6 Fortitude, aura of fear immunity" | Frostburn p. 94: special mount gains the cold subtype, immunity to cold, vulnerability to fire (+50%), and a +2 racial Constitution bonus |

All four rows carry `composition-required`/`cartridge-primitive-missing` readiness, so the readiness is
unaffected — but the recorded evidence misstates the canonical source and must not be published. The
`feats-L06` lane patch corrects them and two further rows (`feats:zoneofanimation`).

**Scope of the remaining check.** A word-overlap triage of every recorded "source mechanic" claim against its
`sourcePath` page (`.staging/invented-evidence-triage.json`) flags 76 candidate rows, 75 of them in
`items.jsonl`. The flag is a triage signal, not proof: items pages contain cross-referenced sibling item
names, so the heuristic over-fires there, and spot checks of `items:candleoftruth`, `items:robeofthearchmagi`
and `items:elixiroffirebreath` showed accurate claims with small drifted clauses. The catalogue therefore needs
a dedicated per-row canonical-evidence integrity pass over the already-applied windows of `feats`, `items`,
`rules`, `classes` and `psionics` before publication; those lanes are queued behind the wave-3 re-review.

### Lineage sweep completed for the additive families

The M212 fingerprint sweep is now applied mechanically for every row whose governing families changed only
through the additive `src/types/*` surface (1,795 rows: monsters 975, races 383, feats 262, psionics 142,
feats/items/rules the rest), each carrying an evidence note that names the verified additive change and states
that the mechanic, readiness, gaps, confidence and prior evidence are unchanged. The 310 remaining stale
fingerprint rows all cite a semantically-changed family and are covered by the wave-3 re-review lanes; the
`feats` cases the validator still reports are exactly those rows, not unrefreshed lineages.

The catalogue validator caps its printed output at 100 errors, so the error count reported by a single run
understates the true total; the sweep above was computed directly against the live family fingerprints rather
than from the validator output.

---

## 2026-12-05 — Wave-3 integrity findings: fabricated evidence is systematic, not isolated

The wave-3 re-review confirmed that the fabricated-evidence defect found in the `feats` alphabetical `W` window is
**not an isolated lane artifact**. Re-reading the canonical page clause-by-clause across the applied windows found
eleven further incorrect or invented source-mechanic claims in `feats`, including two pure fabrications of the same
kind as `feats:wanderersdiplomacy`:

| entry | ledger claim (invented or wrong) | actual canonical mechanic |
| --- | --- | --- |
| `feats:favoredofthecompanions` | "defending a helpless ally", "roll 1d6 and add it as a luck bonus" | BoED: once per day, a flat +1 luck bonus on any one roll or check while performing an act of good |
| `feats:elvenspelllore` | "adds its choice of one 0- through 2nd-level arcane spell to its sorcerer spells known" | PHB II: +2 bonus on caster level checks for dispel magic/greater dispel magic, plus the ability to alter the damage type of one chosen spellbook spell each time it is prepared |
| `feats:enlargeutterance` | "Truespeak DC 10 higher than normal" | DC 5 higher than normal (the DC 10 step belongs to Empower Utterance) |
| `feats:enhancedpowersigils` | "+2 at 9th level and +3 at 13th level" ladder | "the bonuses granted by each of your power sigils improve by 1" |
| `feats:expandedsoulmeldcapacity` | "essentia capacity of class and meldshaper level" | the chosen soulmeld's essentia capacity increases by 1 up to a maximum of the character's Constitution bonus |
| `feats:farshot` | "minimum +50 feet after rounding down" | projectile weapon range increment increases by one-half (x1.5); thrown weapon range increment is doubled |
| `feats:favoredpowerattack` | "+50% bonus damage with a light or two-handed weapon" | against a favored enemy, subtract N from attack rolls and add twice N to damage attacks, or three times N with a two-handed weapon |
| `feats:favoredvestige` | effective binder level 2 higher | +1 while using the chosen vestige's granted abilities |
| `feats:favoredvestigefocus` | "+2 while all other vestiges' save DCs decrease by 2" | the DC of each supernatural ability granted by the favored vestige increases by 1 |
| `feats:feylegacy` | "requiring sorcerous feats" | nonlawful alignment, Fey Heritage, character level 9th |
| `feats:enlargespell` | runtime claim of 1.5 range multiplier with no declared slot cost | the artifact declares `rangeMultiplier: 2` and `slotLevelAdjustment: 1`; canonical is +100% range and one slot level higher |

All eleven corrections are now in `feats.jsonl`; no readiness changed, because every row was already
`composition-required`/`declared-only` and the defect was in the recorded canonical text. `feats:farshot`'s
confidence was raised to `high` once its clean canonical page confirmed the corrected claim.

Consequence for the remaining lanes: every already-applied window must receive a clause-by-clause canonical
verification pass before publication. The lanes are now instructed to do this as part of each wave-3 review, and
the never-reviewed `spells` (3,635 rows) and `feats` (466 rows) windows are first reviews where the same rule
applies to evidence they write.

---

## 2026-12-05 — Wave-3 integrity findings in `spells` (row-level mixups found)

Wave-3 lane `spells-m3-1` re-read all 200 canonical pages clause by clause and found six rows whose recorded
source mechanic describes a **different spell entirely**, plus 35 rows whose recorded spell level disagreed with the
canonical `**Level:**` header, two wrong school/source claims and one stale runtime symbol. All are corrected in
`spells.jsonl` with canonical citations:

- `spells:ambersarcophagus` — recorded as a 4th-level transmutation that "lets the subject survive without aging,
  breathing or needing food" and "can be freed only by dispelling". Canonical (`compendium/spells/A/Amber
  Sarcophagus.md`) is a 7th-level Book of Exalted Deeds **Evocation** creating a hardness 5 / 10 hp-per-caster-level
  (max 200) shell that holds the subject "in stasis … protected against all attacks, including purely mental ones".
  The aging/breath/food wording belongs to Sepia Snake Sigil.
- `spells:awaken` — recorded "1d4 hit dice plus +1 attack per hit die, 5 HD cap"; canonical grants +2 HD, 3d6
  Intelligence, +1d3 Charisma, a Will save at DC 10 + current or future HD, and 250 XP.
- `spells:awakenbeast` — recorded as awakening an animal/magical beast with a 5 HD cap and 2d6 Int/1d3 Cha; canonical
  (Dragon Magazine 304, 9th level) targets one construct with the brain of a humanoid dead under 8 hours, 3d6
  Int/Wis/Cha, 5,000 XP.
- `spells:awakenguilt` — recorded 1d6 nonlethal per level (max 10d6) + 1d4 rounds shaken, 2nd level; canonical
  (Ravenloft) is 3rd level, Mental Shock for 1d6 minutes with a guilt-capability immunity predicate and a
  weeks-per-caster-level alignment relapse. (The nonlethal damage line belongs to Awaken Sin.)
- `spells:awakensin` — recorded a 1st-level illusion; canonical is a 3rd-level Enchantment (Compulsion) [fear, good,
  mind-affecting] from Spell Compendium p. 21.
- `spells:awakensand` — recorded an 8th-level [earth] spell on a 5-foot cube for 1 hour/level; canonical is druid 6,
  24 hours, 15-ft. area, DC 18 Will, 500 XP, Huge animated object statistics.
- `spells:amanuensis` (cantrip, not 2nd level) and `spells:auraofcoldlesser` (3rd-level Frostburn Transmutation, not a
  0-level Complete Mage Evocation) corrected, and `spells:absorbmind`'s runtime citation corrected from the
  non-existent `DnD35SpellCostsSchema` to the declaring `DnD35SpellCasterCostSchema`.
- 35 rows had their spell level corrected to the canonical value; 9 rows whose canonical page lists several class
  levels were deliberately left unchanged rather than guessing a single number (`adeptspirit`, `airywater`,
  `allianceundone`, `anesthesia`, `animalform`, `animaltrick`, `auraofevasion`, `avoidplanareffects`,
  `awakenundead`).

**Orchestration correction.** Applying the wave-3 patch silently dropped `divine:religious-class-patron-enforcement`
and `cartridge:declarative-content-id-branch-removal` from eight cleric rows (`spells:bane`, `baneofthearchrivel`,
`banishdragonmark`, `banishundeath`, `bannerofthesaint`, `barrierofdeflection`, `bastionofgood`,
`battlefieldillumination`), because lane `spells-L02` had added that family *after* the wave-3 lane inputs were
built, so the input no longer carried it. The families and gaps are restored on those rows with an evidence note
explaining that M212 did not change religion behaviour, so the M210/M211 finding still stands.

Conclusion: the corruption is not restricted to one alphabetical window or one domain. Before publication, every
applied window of every domain needs a clause-by-clause canonical verification pass, and the never-reviewed
`spells` windows must be first-reviewed under the same rule.

---

## 2026-12-05 — Wave-3 findings in `spells`/`classes`/`psionics`, and the gap backlog consolidation

### Integrity: the corruption rate is systemic

Re-reading the canonical pages in the wave-3 lanes found **27 more incorrect evidence records in a single 200-row
`spells` window**, including fourteen rows whose recorded source mechanic describes an entirely different spell
than the row's own `sourcePath` page (for example `spells:bonespear` documented as the Ghostwalk wielded spear
while its own page is the Diablo II auto-attacking spear, and `spells:breathofbattle` documented as a
maneuver-training buff while its own page is the Rokugan damage-resistance abjuration). In every case the ledger
row's `sourceBlob` still matches its page, so the *evidence* was wrong, not the page. All are corrected with
canonical citations in `spells.jsonl`. `classes-m3-1` and `psionics-L02` reported no further fabrications but
corrected several stale runtime citations (for example `DnD35SpellCostsSchema` to the declaring
`DnD35SpellCasterCostSchema`, and three dead file paths in the psionics lane).

### Wave-3 verdicts so far

- `spells-m3-1` (200 rows): 0 readiness changes, 0 confidence changes; 27 evidence corrections.
- `spells-m3-2` (200 rows): 0 readiness changes; 27 evidence corrections (14 full rewrites, 13 clause-level).
- `classes-m3-1` (200 rows): 0 readiness changes; 1 gap-set addition (`classes:druid` gains
  `cartridge:wild-empathy-canonical-outcome-and-timing`, whose `affectedEntryIds` now also lists `classes:ranger`
  and `classes:epicranger`).
- `feats-m3-1`/`m3-2` (400 rows): 0 readiness changes; 12 evidence corrections and one confidence raise.
- `psionics-L02` (138 rows): 0 readiness changes; stale mechanics text and one malformed live-test reference
  corrected (`psionics_engine_and_ui.test.tsx::3. Auto-augmented Phrenic PLAs scale with ML = Total HD and reject
  manual augmentation above ML`).

### Newly registered cartridge gaps (80 total now)

The lanes reported genuinely missing capabilities rather than inventing gap IDs, and those capabilities are now
registered with a `suggestedBatch` so they are implementation-ready:

- Settlement vocabulary: `cartridge:settlement-community-size-eligibility`.
- Spell-side composition: `cartridge:spell-granted-arbitrary-trick-execution`,
  `cartridge:spell-created-cover-geometry-and-total-cover-thresholds`,
  `cartridge:spell-specific-summon-control-budget`, `cartridge:spell-xp-cost-and-penance-assignment`.
- Feat-side composition: `cartridge:feat-granted-class-domain-spell-list-expansion`,
  `cartridge:feat-level-summon-activation-and-use-pools`,
  `cartridge:rebuke-driven-corpse-animation-composition`,
  `cartridge:feat-to-linked-mount-modifier-projection`,
  `cartridge:feat-granted-social-action-with-settlement-lookup`.
- Leadership/religious lifecycle: `cartridge:leadership-cohort-binding-enforcement`,
  `cartridge:feat-benefit-patron-favor-revocation-restoration`.
- Companion/aging: `cartridge:monster-empathy-and-monstrous-companion-lifecycle`,
  `cartridge:class-level-age-category-projection`.

Each new gap record carries a `saveCompatibilityImpact` from the closed vocabulary (`none`/`additive`/`breaking`/
`unknown`), a `uiEditorImpact` from (`none`/`optional`/`required`/`unknown`), and an `existingSpocToExtend` whose
every path was verified to exist on disk before it was written.

---

## 2026-12-05 — M213 pull absorbed (`4c046194f..1e3df6835`)

The new upstream pull adds world-storage traversal, ambitions, item legacy, heir succession, campaign end
conditions and legacy-aware object durability. The canonical corpus did not change, so all source blobs remain
valid. A fresh live suite was run at the new HEAD: **690 pass / 0 fail / 12,095 assertions / 99 files**, recorded
in `.staging/test-results-m213.xml`.

### Registry and lineage work

- Registered five new Console primitive families in the partition sources (not merely in the generated merge
  output): `console:ambition-track-and-progress`, `console:campaign-end-conditions-and-epilogue`,
  `console:heir-succession-and-continuation`, `console:item-legacy-consecration-and-deeds`, and
  `console:world-storage-eviction-and-heir-traversal`. The registry is now **178 Console + 42 Cartridge families**.
- Restored the four M212 Console families into `console-primitives/simulation-world-macro.jsonl` after discovering
  that `merge-console-primitives.ts` regenerates from partition files and had dropped hand-added merge-output rows.
  This partition-source rule now governs all future registry additions.
- Recomputed every family fingerprint at HEAD and updated the global runtime fingerprint to
  `35bcf002067311aea196cea11fe3f8a54f2b3afe1d0170b655e53fe0642baae5` (437 runtime `.ts` files).
- Classified the pull from the actual diff hunks. Fifteen rows cite families with genuinely relevant behaviour
  changes and were sent to `semantic-m213-1`; all other complete rows were refreshed with an additive-surface note
  naming the exact new optional overlay, legacy-summary, save/type and registry surfaces. No readiness was changed
  by the additive refresh.
- Fixed four invalid `existingSpocToExtend` paths in the cartridge gap ledger to verified files and symbols
  (`action_economy_reactions.ts#filterAndOrderAoOReactors`,
  `cartridge/dnd35e_spawn_hydrator.ts#onDnD35eEntitySpawned`,
  `types/system/effect_system.types.ts#DnD35DeclarativeModifierSchema`, and
  `combat/maneuver_healing.ts#applyDnD35eHealingToActor`).

### Correction to the refresh process

The first additive sweep accidentally refreshed never-reviewed rows, giving pending rows evidence and lineage.
All 4,301 pending rows were immediately restored to the generator's pending state (`readiness: not-reviewed`,
null review lineage, empty evidence/gaps, low confidence), and the refresh script now skips every non-complete row.
The subsequent validator run has exactly **15 errors**, all the intentional semantic-lane rows awaiting their
patch; there are no schema, reverse-link, source-blob or gap-ID errors.

### First-review build-out

Built 23 self-contained first-review inputs for the remaining **4,301 rows** (466 feats + 3,835 spells), refreshed
all supplied fingerprints to M213, and updated the shared brief to use the M213 digest and 690-test JUnit evidence.
The first seven lanes are now running in parallel. Still queued for later slots: the uncompleted M212 semantic
lanes `classes-m3-2` (160), `rules-m3-1` (70), and `psionics-m3-2` (213).

---

## 2026-12-05 — Semantic lane applied and registry contract reconciled

- Applied the 15-row `semantic-m213-1` patch (3 items + 12 spells rows, split per domain for the patch tool).
  Readiness stands unchanged on every row, with ten evidence corrections recorded against the canonical pages
  (wrong source attribution on Animate City, withdrawn "collapses when emptied" / "1-inch cube" on Instant
  Fortress, withdrawn labor clauses on Lyre of Building, withdrawn newborn-statistics on Clone,Brainspider
  description restored with a U+FFFD source defect noted, HD-gate withdrawals on both barrier spells, completion
  of Spirit Idol's preservation/Dolurrh/XP clauses, and the Cocoon page-contamination flag).
- Registered `console:natural-healing-rate-and-bleed-wounds` (Console tier, owned by
  `console:resource-pool-lifecycle`) after confirming no healing-rate or bleed/wound surface exists in the
  runtime, and linked it to `items:periaptofwoundclosure`. Console gaps: 116.
- Reconciled the gap↔family declaration contract across both registries: added 31 missing prose-form
  declarations to their owning families (cartridge-direct for Tier-2 families, partition files for Console
  families), moved the misregistered `cartridge:class-level-age-category-projection` declaration off
  `creatures:lifecycle-species-compatibility-and-taming` onto `console:actor-life-stage-and-aging` +
  `progression:class-levels`, registered `cartridge:wild-empathy-animal-target-taxonomy` on
  `skills:skill-checks`, and dropped four dangling family references
  (`combat:attacks-of-opportunity`, `progression:feats-grants`, `progression:experience-and-xp-costs`,
  `spatial:cover-concealment-detection`) that pointed at no ledger family. The declaration set now exactly
  equals every gap's `affectedFamilies` in both registries.
- Fixed the `console:structural-durability-maintenance` schema reference to its defining module
  (`src/types/components/world_components.types.ts#StructuralComponent`) and refreshed the two affected item rows.
- Validator status: **9,473 entries validated clean; 220 families; 200 gaps**.
- First-review delegation: 200-row and 50-row parallel batches failed without output, while a solo background
  lane and foreground probes both ran. Remaining lanes are being relaunched one at a time; no patch was lost
  because failed agents wrote nothing.

---

## 2026-12-05 — First-review wave 1 (feats P–R, 100 rows) and gap backlog expansion

Delegation finding: **parallel background lanes fail silently; foreground lanes complete reliably.** All
subsequent lanes run one at a time in the foreground.

- Applied `feats-f01-01-probe` (10 rows) and `feats-f01-02` (50 rows) and the 40 non-overlapping rows of
  `feats-f01-01`. First reviews now cover feats `psicrystalaffinity` → `reflectarrows`.
- Headline row verdicts: `feats:quickenspell` is the lane's first `verified-implemented` (metamagic descriptor →
  swift-pip action budget); `quickdraw` and the four Quicken SLA rows are `declared-only` (their ruleOverride
  keys have zero consumers); 38 psionic/incarnum rows are `cartridge-primitive-missing`.
- Registered **33 cartridge gaps** covering the lanes' verified blockers (psionic focus economy, metapsionic PP
  fees, monster SLA activation pipeline, soulknife/mind-blade chassis, taint, luck rerolls, Spring Attack flow,
  soulmeld reshape, per-weapon extra attacks, Stunning Fist economy, natural-weapon reach, voluntary SR
  set-aside, charge profiles, wand CL override, signed breath cooldown, and 11 more), each with
  `affectedFamilies` derived from the affected rows' own families and mirrored declarations on those families.
- Fixed four unverifiable SPOC anchors to real files/exports (`cover_senses.ts#evaluateConcealmentAndSenses`,
  `footprint_resolver.ts#measureFootprintToFootprintDistanceFt`, `dnd35e_spatial_3d.ts`,
  `condition_registry.ts` + `pool_ability_resolver.ts`).
- Ledger status: feats 1,600/1,966 complete; catalogue validates clean with **220 families / 244 gaps**.

---

## 2026-12-05 — First-review wave 2 (feats R–S, 150 rows) and registry-integrity hardening

- Applied `feats-f01-03` (50) and `feats-f01-04` (50) plus the `feats-f01-01-probe` overlap reconciliation.
  Two more rows verified: `feats:selfsufficient` and `feats:shapesoulmeld`; three `authorable-now`
  (scorpionsresolve, shadowbornwarrior, shadowheritage). Feats ledger: **1,700/1,966 complete**.
- Registered 23 more gaps (15 from f01-04's verified blockers + 8 from f01-03's), including aligned-weapon
  damage riders, encounter-state on-hit riders, metamagic descriptor extensions, elevation/fall movement
  riders, ritual/item construction, sense overlays, vessel/terrain context tags, metabreath shape swap,
  companion-bond mirroring and break-object actions. **267 registered gaps.**
- Integrity hardening from the lanes' output:
  - Removed two nonexistent governing-file references (`src/core/ecs.ts`) from `console:ecs-core-store` and
    `console:entity-spawn-lifecycle`, which had silently blocked the Console merge.
  - Remapped 63 lane-invented family citations on 50 feat rows to registered families (e.g. `magic:metamagic`
    → `magic:metamagic-concentration-dispel`, `divine:turning-channel` → `divine:turning-domain-powers`);
    zero orphan citations remain across all nine ledgers.
  - Restored 266 pending feat rows that an integrator script had accidentally stamped with lineage, and
    re-added two console gaps (`console:terrain-surface-layer-tags`, `console:vessel-location-context-tags`)
    through their partition file after the merge dropped direct-to-merged additions.
- Validator: **9,473 entries clean; 220 families; 267 gaps**.

---

## 2026-12-05 — Audit checkpoint committed; upstream M214–M217 absorption started

- **Checkpoint commit** captures the audit contract, research notes, progress log, reproducible audit tooling and
  the current catalogue artifacts. No runtime source file was modified by the audit.
- Upstream moved past the audited baseline: `1e3df6835..46d35107c` (M214 settlement demographics, M215
  population/cohort bridge, M216 editor metadata and mod manifests, M217 editor UX) is now HEAD. The canonical
  D&D 3.5e corpus source files did **not** change in this range, so `reviewedSourceBlob` values stay valid, but
  runtime lineage is stale until absorption completes.
- Baseline test run at the new HEAD (`bun test --parallel --no-isolate`): **730 pass / 4 fail / 14,667 assertions
  / 105 files** in 88.5s. All four failures are timeouts under parallel load (tactical UI adapter registry,
  cellular border portal placement, unified `executeSocialAction` SPOC, SSOT registry parity), not assertion
  failures; JUnit evidence written to `.staging/test-results-m217.xml`.
- Absorption work now in progress: re-anchor SPOCs against the ECS core/world-storage split
  (`src/core/ecs.ts` deleted; `ecs_spatial`, `ecs_display`, `ecs_ownership`, `ecs_chunk_storage`,
  `ecs_world_relocation`, `ecs_world_removal`, `ecs_world_traversal`, `ecs_world_limbo` added), evaluate the new
  macro-demographics/settlement-registry primitives, then recompute family and global fingerprints and refresh
  complete rows before resuming `feats-f02-01`.
- The attempted `feats-f02-01` foreground lane failed and produced no patch; those rows remain unreviewed.
- Open totals at checkpoint: **5,372/9,473 entries complete, 4,101 pending** (feats 266 pending, spells 3,835
  pending); 220 families, 267 gaps, 311 reverse game-only artifacts, 802 campaign actor evidence records.

---

## 2026-12-06 — Feats domain completed (1,966/1,966) & Spells waves 1–3 applied (1,419/4,654)

### Feats domain completion
- Applied `feats-f02-01` through `feats-f02-04` (200 rows) and `feats-f03-01` through `feats-f03-02` (66 rows) after refreshing all fingerprints to live M217 HEAD values via `scripts/prepare-audit-lanes.ts`.
- The **Feats domain is now 100% complete (1,966 / 1,966 complete, 0 pending)**.
- Headline verdicts in final feat lanes:
  - `feats:twoweaponfighting` verified-implemented against live strike evaluation and `-2/-2` penalty proof in `tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts`.
  - `feats:snatch`, `feats:snatcharrows`, `feats:two_weapon_defense`: `declared-only` (unconsumed `ruleKey`s with zero consumers in `src/`).
  - `feats:tunnelfighting:general-races-of-stone`, `feats:twoweaponpounce`: `source-blocked` due to encoding corruption destroying negative numerical modifiers.

### Spells lanes applied (spells-f01-01 through spells-f03-04, 600 rows)
- Generated, verified, and applied 12 sub-lanes across major waves 1–3: `spells-f01-01` through `spells-f01-04`, `spells-f02-01` through `spells-f02-04`, and `spells-f03-01` through `spells-f03-04`.
- **Spells domain coverage advanced from 819 complete (3,835 pending) to 1,419 complete (3,235 pending)**.
- Live-pipeline verified rows:
  - `spells:divinefavor`: verified live in `tests/ui/active_buffs_duration_ui.test.ts` (luck bonus to attack and weapon damage rolls scaling with CL, stacking in DAG and turn expiration).
  - `spells:divineinsight`: verified live in `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` (discharged insight bonus on skill check).
  - `spells:dragonbreath`: verified live in `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` (quickcast/hotbar breath mode hydration, energy damage, cooldown).
  - `spells:elation`: verified live in `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` (ally morale stat/speed buff delivery, living-only target gating).
- Honest defect findings:
  - `divinepower`: `declared-only` because `bab_equals_character_level` has zero runtime consumers in `src/`.
  - `dominateanimal`, `eaglessplendor`, `earthquake`: `declared-only` (Tier 3 artifacts exist, but lack live-pipeline execution tests).
  - `eldersign`: `source-blocked` due to corrupted `Target/Effect/Area: 0`.
  - `earthbind`: `source-blocked` due to draconic spell-table dump displacing description (while `earthbindundeniablegravity` is clean `composition-required`).
  - `drown`: `source-blocked` due to omitted Level line.
  - `dreamimage`: `source-blocked` due to description section containing `Dream Lock, Mass` text instead of Dream Image.
  - `divinepresence`, `dolor`, `dominatepersonmass`, `dominatepersonorghost`, `dominatethemind`, `doorofdecay`, `dragonmarkedweapongreater`, `dragonmarkshield`, `dragonmarkwhipgreater`, `dragonwise`, `dreadedformoftheeyetyrant`, `drownmass`, `duelward`, `dweomervortex`, `earthenbarrier`, `echoofthewhirlwind`, `ectoplasmicweb`: `source-blocked` due to missing descriptions and/or range dashes.

### Catalogue status snapshot
- 8 of 9 canonical domains are now **100% complete**:
  - Classes: 360 / 360 (0 pending)
  - Feats: 1,966 / 1,966 (0 pending)
  - Items: 405 / 405 (0 pending)
  - Psionics: 430 / 430 (0 pending)
  - Monsters: 975 / 975 (0 pending)
  - Races: 395 / 395 (0 pending)
  - Deities: 38 / 38 (0 pending)
  - Rules: 250 / 250 (0 pending)
  - Spells: 1,419 / 4,654 (3,235 pending)
- **Total Catalogue**: **6,238 / 9,473 complete (65.8%)**, 3,235 pending rows across 65 queued sub-lanes.
- All validation checks pass cleanly with 0 errors (`bun run scripts/validate-audit-catalogue.ts`).

---

## 2026-12-06 — Spells waves 4 & 5 applied (1,819/4,654) — Overall Catalogue reaches 70.1% (6,638/9,473)

### Spells lanes applied (spells-f04-01 through spells-f05-04, 400 rows)
- Generated, verified, and applied 8 sub-lanes across major waves 4 and 5: `spells-f04-01` through `spells-f04-04` (200 rows) and `spells-f05-01` through `spells-f05-04` (200 rows).
- **Spells domain coverage advanced from 1,419 complete (3,235 pending) to 1,819 complete (2,835 pending)**.
- **Overall catalogue coverage advanced from 6,238 / 9,473 (65.8%) to 6,638 / 9,473 (70.1%)**.
- Live-pipeline verified rows:
  - `spells:enlargeperson`: verified live in `tests/ui/active_buffs_duration_ui.test.ts` lines 289–320 (`applyResolvedSpellEffectsToTarget` verifying footprintWidth expansion from 1 to 2, status effect duration tracking, and turn advancement decay).
  - `spells:featherfall`: verified live in `tests/dnd35e/combat/mechanics_3d.test.ts` lines 141–154 (`resolveDnD35eFallLanded` with `feather_fall_active` verifying complete negation of 4-level / 20-ft fall damage).
  - `spells:fly`: verified live in `tests/dnd35e/combat/mechanics_3d.test.ts` lines 99–119 (`resolveDnD35eMovementModes` verifying flight speed, hovering support over open air at (3,2,1), and expiration drop to ground elevation z=0 during status-effect tick processing).
  - `spells:fireball`: verified live in `tests/combat/friendly_fire_spoc.test.ts` lines 300–332 (`executeDnD35eSpellCast` damage calculation, AoE target enumeration, Reflex save resolution, friendly fire policy, and Judicious Spell metamagic filtering) and `tests/dnd35e/combat/incursion_tactical_enhancements.test.ts` lines 388–416 (counterspell opportunity interrupt).
- Declared-only artifacts:
  - `elementalswarm`, `endureelements`, `energydrain`, `enervation`, `entangle`, `entropicshield`, `evardsblacktentacles`, `expeditiousretreat`, `falsevision`, `fear`, `feeblemind`, `findthepath`, `fingerofdeath`, `fireseeds`, `fireshield`, `firestorm`, `flamestrike`, `fleshtostone`, `fogcloud`, `forcecage`, `foresight`: Tier 3 artifacts exist in `public/data/rulesets/dnd35e/spells/` but lack live-pipeline execution tests.
- Defect & Source Integrity Flags (source-blocked):
  - Severe compendium index contamination: `fimbulwinter` and `focusingchant` are completely displaced by raw Frostburn and Complete Adventurer spell index table dumps; `enhancedshifting` description is corrupted with the text of Enlarge Person and Greater Enlarge Person; `falsepeacebond` is contaminated with text from False Sending and False Strike.
  - Missing Level headers: `etherealmount`, `facet`, `feastofchampions`, `flashfreeze` omit the Level line completely.
  - Miniatures Handbook extraction defect: `fireshieldlegions` lacks Duration, Saving Throw, Spell Resistance, and description body.
  - Range dashes and/or missing metadata: `electricvengeancegreater`, `elementalchariotgreater`, `energizedshield`, `enervationvariant`, `essenceofearthii`, `etherealjauntvariant`, `etherealnessvariant`, `extraabilitygreater`, `faithhealingwand`, `familiarityofplacegreater`, `fantasticmachinegreater`, `findingthecenter`, `firewall`, `flamestrikevariant`, `forbid`, `forceofnaturegreater`.
  - Missing range specification: `energysurge`, `energysurgegreater`, `enlargepersonmass`, `expeditiousretreatswift`.
  - Replacement-character corruption and/or blank headers: `energyimmunity`, `enervatingbreath`, `fangsofthevampireking`, `favorablesacrifice`, `findthegap`, `flightofthedragon`.
  - Missing descriptions: `elementalbody`, `embraceofkenrojijin`, `embracethewild`, `endlessdepths`, `endlessseas`, `energizeprojectiles`, `energybuffer`, `enhancewildshape`, `essenceofall`, `essenceoftheraptor`, `exorcism`, `exposethedead`, `extendshifting`, `extendtentacles`, `extraability`, `extractdrug`, `eyeofthebeholder`, `eyesoftheundead`, `fiendform`, `fiendishclarity`, `fiendishquickening`, `fieryeyes`, `findgate`, `findplanarpaths`, `firebreath`, `firedance`, `firestride`, `firewings`, `fistofstone`, `flameboundsymbol`, `flamewhips`, `flashofinsight`, `flawlessnavigation`, `flayingtendrils`, `fleetingfame`, `flesharmor`, `flylikeanarrow`, `flymass`, `footpadsgrace`, `foragingcharm`, `forestfold`, `formofthethreefoldbeast`, `fortifydragonmark`.

### Current domain coverage snapshot
- Classes: 360 / 360 (100%, 0 pending)
- Feats: 1,966 / 1,966 (100%, 0 pending)
- Items: 405 / 405 (100%, 0 pending)
- Psionics: 430 / 430 (100%, 0 pending)
- Monsters: 975 / 975 (100%, 0 pending)
- Races: 395 / 395 (100%, 0 pending)
- Deities: 38 / 38 (100%, 0 pending)
- Rules: 250 / 250 (100%, 0 pending)
- Spells: 1,819 / 4,654 (39.1%, 2,835 pending)
- **Total Catalogue**: **6,638 / 9,473 complete (70.1%)**, 2,835 pending rows across 57 queued sub-lanes starting at `spells-f06-01`.
- Catalogue validation passes cleanly with 0 errors (`bun run scripts/validate-audit-catalogue.ts`).

---

## 2026-12-06 — Spells wave 6 applied (2,019/4,654) — Overall Catalogue reaches 72.2% (6,838/9,473)

### Spells lanes applied (spells-f06-01 through spells-f06-04, 200 rows)
- Generated, verified, and applied 4 sub-lanes across Wave 6: `spells-f06-01` through `spells-f06-04` (200 rows: `fortifyfamiliar` through `harmonicchorus`).
- **Spells domain coverage advanced from 1,819 complete (2,835 pending) to 2,019 complete (2,635 pending, 43.4%)**.
- **Overall catalogue coverage advanced from 6,638 / 9,473 (70.1%) to 6,838 / 9,473 (72.2%)**.
- Live-pipeline verified rows:
  - `spells:fortunatefate`: verified live in `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts` lines 718–739 (`executeDnD35eSpellCast` for `fortunate_fate`, active effect with contingency trigger on lethal damage threshold) and `tests/dnd35e/combat/reactive_interception.test.tsx` lines 270–308.
  - `spells:glitterdust`: verified live in `tests/ui/active_buffs_duration_ui.test.ts` lines 363–394 (`applyResolvedSpellEffectsToTarget` applying `blinded` condition, active effect projection `Glitterdust` debuff with 3 rounds duration, and inspect tooltip `Glitterdust (3r)`).
  - `spells:grease`: verified live in `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` lines 481–498 (`spatial_field` with `slipperyBalanceDc === 15` and `resolveSlipperyFloorStepHazard` resolving slip and fall prone) and `tests/combat/terrain_fields_hazards.test.ts` line 439.
  - `spells:handofthefaithfulhandoftorm`: verified live in `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts` lines 688–715 (`executeDnD35eSpellCast` for `hand_of_the_faithful`, turn start triggers inside 10-ft ward, stunning enemies while sparing allies/deity worshippers).
- Declared-only artifacts:
  - `foxscunning`, `freedomofmovement`, `gaseousform`, `ghoultouch`, `globeofinvulnerability`, `guidance`, `harm`: Tier 3 artifacts exist in `public/data/rulesets/dnd35e/spells/` (`trait:freedom_of_movement` is tested via Vow of Poverty in `tests/dnd35e/morality_vows/vows_sanctified_invariants.test.tsx` line 257, but no spellcasting execution tests exist for `executeDnD35eSpellCast`), so they remain `declared-only`.
- Defect & Source Integrity Flags (source-blocked):
  - Index cross-reference heading: `greaterspellname` (`Greater (Spell Name)` from PHB p. 237 carries no stat block or spell effect text).
  - Corrupted / mismatched body text: `gatevariant` header lists `Gate variant (Warcraft 157)`, `School: Unknown`, blank Spell Resistance, `"No description available."`, and inline Duration text belonging to `"Gather the clouds"`.
  - Missing Level headers and/or range dashes: `frameteleport`, `frostburn`, `geasmasslesser`, `ghoultouchvariant`, `glyphofturning`, `guardiantrumpet`, `haboob`.
  - Replacement-character encoding corruption (`\uFFFD`): `friendlyface`, `fusesand`, `ghostlytail`, `ghoulgauntlet`, `ghoullight`, `gnomeblight`.

### Current domain coverage snapshot
- Classes: 360 / 360 (100%, 0 pending)
- Feats: 1,966 / 1,966 (100%, 0 pending)
- Items: 405 / 405 (100%, 0 pending)
- Psionics: 430 / 430 (100%, 0 pending)
- Monsters: 975 / 975 (100%, 0 pending)
- Races: 395 / 395 (100%, 0 pending)
- Deities: 38 / 38 (100%, 0 pending)
- Rules: 250 / 250 (100%, 0 pending)
- Spells: 2,019 / 4,654 (43.4%, 2,635 pending)
- **Total Catalogue**: **6,838 / 9,473 complete (72.2%)**, 2,635 pending rows across 53 queued sub-lanes in `.staging/lanes/`.
- Catalogue validation passes cleanly with 0 errors (`bun run scripts/validate-audit-catalogue.ts`).

---

## 2026-12-06 — Spells wave 7 applied (2,219/4,654) — Overall Catalogue reaches 74.3% (7,038/9,473)

### Spells lanes applied (spells-f07-01 through spells-f07-04, 200 rows)
- Generated, verified, and applied 4 sub-lanes across Wave 7: `spells-f07-01` through `spells-f07-04` (200 rows: `harmonicvoid` through `imprisonmind`).
- **Spells domain coverage advanced from 2,019 complete (2,635 pending) to 2,219 complete (2,435 pending, 47.7%)**.
- **Overall catalogue coverage advanced from 6,838 / 9,473 (72.2%) to 7,038 / 9,473 (74.3%)**.
- Live-pipeline verified rows:
  - `spells:haste`: verified live in `tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts` lines 761–771 (haste spell bundle emitting `extra_full_bab_attacks` haste modifier and dodge save modifier), `tests/core/unified_round_clock.test.ts` lines 126–215 (hasted movement energy cost and active effect round duration ticking), and `tests/combat/durability_spellbooks_ecology.test.ts` lines 299–352.
  - `spells:holdperson`: verified live in `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts` lines 145–195 (`executeDnD35eSpellCast` for `hold_person`, spell turning interception, and turning resonance) and `tests/dnd35e/combat/reactive_and_spell_audit_regressions.test.ts` lines 584–615.
  - `spells:holystar`: verified live in `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts` lines 341–425 (`executeDnD35eSpellCast` for `holy_star`, stance group toggling across `cover`/`turning`/`fire_bolt` modes, spell turning reflection, and `fire_bolt` aimed ranged touch attack).
  - `spells:holyword`: verified live in `tests/dnd35e/character_builder/core_rules_metamagic_tricks.test.ts` lines 306–331 (`executeDnD35eSpellCast` for `holy_word` verifying HD-tiered deafened, blinded, paralyzed, and instant death thresholds while sparing good allies).
  - `spells:iceslick`: verified live in `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` lines 481–498 (`executeDnD35eSpellCast` for `ice_slick` creating `frozen_surface` field with `slipperyBalanceDc === 10` and `resolveSlipperyFloorStepHazard` knocking target prone).
- Declared-only artifacts:
  - `heal`, `healmass`, `heatmetal`, `heroesfeast`, `holdanimal`, `holyaura`, `holysmite`, `horridwilting`, `icestorm`, `identify`, `implosion`: Tier 3 artifacts exist in `public/data/rulesets/dnd35e/spells/`, but lack live-pipeline spellcasting execution tests.
- Defect & Source Integrity Flags (source-blocked):
  - Severe compendium table contamination: `heraldscall` is missing Level, lists School Unknown and Range `-`, and its Target/Description fields are contaminated with Complete Adventurer bard spell index entries (Iron Silence, Sonic Weapon, Allegro, Dirge of Discord).
  - Corrupted core spell stat blocks / encoding: `holdmonster` (corrupted Range `-`, Duration `Instantaneous`, Saving Throw `None`, blank Spell Resistance despite `hold_monster.json` existing in repo); `imbuewithspellability` (replacement-character corruption `\uFFFD` in HD table despite `imbue_with_spell_ability.json` existing in repo); `holytransformationlesser` (blank Spell Resistance and `"No description available."` with text dumped inside Duration header despite `lesser_holy_transformation.json` existing in repo).
  - Missing Level headers, range dashes, and/or zero description text: `heartofair`, `hellfirestorm`, `holdpersonorghost`, `holyfireshield`, `holytransformation`, `humanoidessence`, `humanoidessencegreater`, `icepatch`, `icetrap`, `identifytransgressor`, `illusionpurge`, and the 8 Rokugan shugenja variants `importunekamiii` through `importunekamiviii` + `importunekamiix`.
  - Malformed headers with `"No description available."` (body fused into Duration line): `hastemass`, `hawkeye`, `healinglorecall`, `heartofearth`, `heartoffire`, `heartofthewaterdragon`, `heartofwater`, `heightenvenom`, `hidefromtheeye`, `hidelife`, `holyfire`, `hurriedsteps`, `icegauntlet`, `iconicmanifestation`.
  - Replacement-character encoding corruption (`\uFFFD`): `hoardlife`, `hunterseye`, `icecastle`, `iceship`, `impedesunsbrilliance`.

### Current domain coverage snapshot
- Classes: 360 / 360 (100%, 0 pending)
- Feats: 1,966 / 1,966 (100%, 0 pending)
- Items: 405 / 405 (100%, 0 pending)
- Psionics: 430 / 430 (100%, 0 pending)
- Monsters: 975 / 975 (100%, 0 pending)
- Races: 395 / 395 (100%, 0 pending)
- Deities: 38 / 38 (100%, 0 pending)
- Rules: 250 / 250 (100%, 0 pending)
- Spells: 2,219 / 4,654 (47.7%, 2,435 pending)
- **Total Catalogue**: **7,038 / 9,473 complete (74.3%)**, 2,435 pending rows across 49 queued sub-lanes starting at `spells-f08-01`.
- Catalogue validation passes cleanly with 0 errors (`bun run scripts/validate-audit-catalogue.ts`).

---

## 2026-12-06 — P0 Completed: M214–M217 Runtime Absorption & Registry Synchronization

- **Anchor & SPOC Re-Anchoring (`83 -> 0` diagnostics):** Fixed all 83 stale `file#symbol` anchor references across Console partitions (`console-primitives/*.jsonl`, `console-gaps/*.jsonl`) and Cartridge ledgers (`primitives-cartridge.jsonl`, `gaps-cartridge.jsonl`), updating ECS split exports (`ecs_core.ts`/`ecs_lifecycle.ts`/`ecs_world_storage.ts` -> `ecs_spatial.ts`, `ecs_display.ts`, `ecs_ownership.ts`, `ecs_world_limbo.ts`, `ecs_world_traversal.ts`, `ecs_world_relocation.ts`, `ecs_world_removal.ts`), M213/M216 type relocations (`meta.ts`, `world-chunk.types.ts`, `actor_components.types.ts`, `item_components.types.ts`, `friendly_fire.constants.ts`, `personality.constants.ts`, `reputation.system.ts`, `blank_slate_campaign.ts`, `companions.ts`, `dnd35e_system.types.ts`), and Cartridge gap `existingSpocToExtend` targets.
- **Registered 4 New M214–M217 Console Primitive Families (`220 -> 224`):**
  - `console:settlement-demographics-and-wild-ecology` (`simulation-world-macro.jsonl`, M214) — verified in `tests/world/settlement_demographics_cohorts.test.ts`
  - `console:cohort-population-bridge` (`simulation-world-macro.jsonl`, M215) — verified in `tests/integration/promote_demote_shroudgarde.test.ts`
  - `console:layered-mod-manifests-and-schema-meta` (`tooling-editor-forms.jsonl`, M216) — verified in `tests/editor/mod_manifest_and_schema_meta.test.ts`
  - `console:editor-ux-palette-quickfixes-topology` (`tooling-editor-forms.jsonl`, M217) — verified in `tests/editor/editor_ux_overhaul.test.ts` and `tests/ui/editor_ux_overhaul_ui.test.tsx`
- **Fingerprint & Lineage Synchronization:** Ran `merge-console-primitives.ts` (`182` Console families), `recompute-primitive-fingerprints.ts` (`182` Console + `42` Cartridge), `merge-console-gaps.ts` (`118` Console gaps), and `prepare-audit-lanes.ts --refresh`:
  - Live global runtime fingerprint updated in `audit/inventory.json` to `f086a6b17783b6e81ecaa0efe657c3f3bfe86efa4196ee855dfbcacf5441c0ea`.
  - Refreshed `6,882` completed rows across ledgers cleanly while keeping all `2,435` pending spell rows unstamped (`null` review lineage).
  - `.staging/m214-m217-family-change-digest.md` now reports **0 stale family fingerprints** and **0 anchor diagnostics**.
- **M214–M215 Overlap & Baseline JUnit Check:**
  - Verified `feats:leadership` (`companions.ts#bindCohortEntityToMaster` still checks `masterLevel - 2` without Leadership feat / `DMG_LEADERSHIP_TABLE` `cohortLevel`), `feats:wanderersdiplomacy`, and `spells:animatecity` (M214 added `SettlementCategoryDefinition` trade caps/cohorts, while semantic settlement-size predicates and spell prerequisite fields remain open).
  - Sequential `bun test --no-isolate --reporter=junit --reporter-outfile=.staging/test-results-m217.xml` ran `734` tests (`733 pass`, `1` 15s AST-scan timeout on `SSOT Responsibility Registries Parity`).
  - `bun run scripts/validate-audit-catalogue.ts` passed with **0 errors** (`9,473` domain entries, `224` families, `267` gaps).

---

## 2026-12-06 — Spells First Review Wave 8 (`spells-f08-01` .. `spells-f08-04`, 200 rows)

- **Lanes Completed:** `spells-f08-01` (50), `spells-f08-02` (50), `spells-f08-03` (50), `spells-f08-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 8 Readiness Distribution (200 rows):**
  - `composition-required`: `136` (`f08-01`: 30, `f08-02`: 35, `f08-03`: 31, `f08-04`: 40)
  - `source-blocked`: `55` (`f08-01`: 17, `f08-02`: 15, `f08-03`: 14, `f08-04`: 9)
  - `declared-only`: `6` (`incendiarycloud`, `inflictlightwounds`, `invisibility`, `invisibilitypurge`, `ironbody`, `keenedge` — existing Tier 3 artifacts lacking full live `executeDnD35eSpellCast` execution coverage)
  - `cartridge-primitive-missing`: `3` (`incarnateconstruct`, `jadeaura`, `jadestrike` — linked to registered gaps `cartridge:template-eligibility-matrix`, `cartridge:spell-xp-cost-and-penance-assignment`, `cartridge:taint-subsystem`, `cartridge:aoe-emanation-support`)
- **Notable Source Defects Flagged:**
  - `lavamissile`: canonical `Lava Missile.md` body is overwritten by *Lava Splash* (Cylinder 20-ft radius, `"Lava splash acts as a cure moderate wounds spell to firenewts"`), despite `public/data/rulesets/dnd35e/spells/lava_missile.json` + live test in `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` implementing the real spell; kept `source-blocked` until canonical doc is corrected.
  - `inflictcriticalwounds`, `inflictminorwounds`, `inflictmoderatewounds`, `inflictseriouswounds` (and Mass variants): Core Spells extract omits inherited Components/Casting Time/Range/Target/Duration headers (`Not specified in source.`), kept `source-blocked`.
- **Catalogue State & Validation:**
  - Spells: `2,419 / 4,654 (52.0%, 2,235 pending)` across 45 remaining sub-lanes (`spells-f09-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`7,238 / 9,473` complete (`76.4%`)**.
  - `bun run scripts/validate-audit-catalogue.ts` passed with **0 errors** (`9473 domain entries, 9473 unique IDs, 224 primitive families, 267 primitive gaps`).

---

## 2026-12-06 — Spells First Review Wave 9 (`spells-f09-01` .. `spells-f09-04`, 200 rows)

- **Lanes Completed:** `spells-f09-01` (50), `spells-f09-02` (50), `spells-f09-03` (50), `spells-f09-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 9 Readiness Distribution (200 rows):**
  - `composition-required`: `122` (`f09-01`: 37, `f09-02`: 30, `f09-03`: 29, `f09-04`: 26)
  - `source-blocked`: `64` (`f09-01`: 8, `f09-02`: 18, `f09-03`: 14, `f09-04`: 24)
  - `declared-only`: `6` (`f09-01`: 3, `f09-02`: 1, `f09-03`: 2)
  - `verified-implemented`: `6` (`magearmor` via `tests/dnd35e/magic/spell_casting.test.ts`; `magehand` via `tests/dnd35e/magic/magic_items_and_spell_parity.test.ts`; `magicfang` and `magicvestment` via `tests/dnd35e/combat/items_sockets_crafting.test.ts`; `magicmissile` via `tests/dnd35e/magic/spell_casting.test.ts`; `magicweapon` via `tests/ui/active_buffs_duration_ui.test.ts`)
  - `cartridge-primitive-missing`: `2` (`f09-01`: 2)
- **Catalogue State:**
  - Spells: `2,619 / 4,654` (`56.3%`, `2,035` pending) across `41` remaining sub-lanes (`spells-f10-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`7,438 / 9,473` complete (`78.5%`)**.

---

## 2026-12-06 — Spells First Review Wave 10 (`spells-f10-01` .. `spells-f10-04`, 200 rows)

- **Lanes Completed:** `spells-f10-01` (50), `spells-f10-02` (50), `spells-f10-03` (50), `spells-f10-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 10 Readiness Distribution (200 rows):**
  - `composition-required`: `139` (`f10-01`: 36, `f10-02`: 32, `f10-03`: 39, `f10-04`: 32)
  - `source-blocked`: `44` (`f10-01`: 9, `f10-02`: 15, `f10-03`: 8, `f10-04`: 12)
  - `declared-only`: `10` (`f10-01`: 3, `f10-02`: 3, `f10-03`: 1, `f10-04`: 3 — `melfsacidarrow`, `meteorswarm`, `mindblank`, `miracle`, `mirrorimage`, `momentofprescience`, `mordenkainensdisjunction`, `neutralizepoison`, `nondetection`, `obscuringmist`; zero live-pipeline tests in `tests/`)
  - `cartridge-primitive-missing`: `7` (`f10-01`: 2, `f10-03`: 2, `f10-04`: 3 — `mindspin`, `mineralizewarrior`, `nardemonbind`, `necrotictermination`, `nodegenesis`, `obsidianarmor`, `oniwarding`)
- **Notable Source Defects Flagged:**
  - `minorglobeofinvulnerability`: `School: Unknown` and body overwritten by *Minor Image* (+ trailing *Minor Reflection* / *Misdirection*).
  - `mountgreater`: merges 1-sentence mount line in Level header while Range/Target/Duration/Description belong to *Mountain Stance* / *Mountain's Wrath*.
  - `negativeenergyprotection`: `School: Unknown`, Target `One scythe`, and body overwritten by rebuke/bolster burst + *Nerull's Scythe* / *Nerveskitter*.
  - `naturesfavor`, `nightstalkerstransformation`: `School: Unknown`, omitted Level, Range `-`, and Complete Adventurer spell index dumps.
  - `mislead`: lists `- **School:** Unknown` in canonical `Mislead.md` (existing `mislead.json` noted, canonical entry held `source-blocked`).
- **Catalogue State:**
  - Spells: `2,819 / 4,654` (`60.6%`, `1,835` pending) across `37` remaining sub-lanes (`spells-f11-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`7,638 / 9,473` complete (`80.6%`)**.
  - Checkpoint validation: `bun run scripts/validate-audit-catalogue.ts` passed with **0 errors** (`9473 domain entries, 9473 unique IDs, 224 primitive families, 267 primitive gaps`).

---

## 2026-12-06 — Spells First Review Wave 11 (`spells-f11-01` .. `spells-f11-04`, 200 rows)

- **Lanes Completed:** `spells-f11-01` (50), `spells-f11-02` (50), `spells-f11-03` (50), `spells-f11-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 11 Readiness Distribution (200 rows):**
  - `composition-required`: `117` (`f11-01`: 33, `f11-02`: 30, `f11-03`: 30, `f11-04`: 24)
  - `source-blocked`: `63` (`f11-01`: 15, `f11-02`: 16, `f11-03`: 15, `f11-04`: 17)
  - `declared-only`: `10` (`f11-01`: 2, `f11-02`: 1, `f11-03`: 2, `f11-04`: 5 — `orderswrath`, `owlswisdom`, `phantasmalkiller`, `phasedoor`, `plantgrowth`, `polarray`, `polymorphanyobject`, `powerwordblind`, `powerwordkill`, `powerwordstun`; zero live spell-cast execution tests in `tests/`)
  - `cartridge-primitive-missing`: `8` (`f11-02`: 2, `f11-03`: 3, `f11-04`: 3 — `peaceofthekami`, `permanency`, `plagueofundead`, `planarallylesser`, `planarfamiliar`, `portalreformat`, `possession`, `powersurge`)
  - `verified-implemented`: `2` (`passwall` via `tests/world/terrain_sculpting.test.ts`; `prayer` via `tests/ui/active_buffs_duration_ui.test.ts` and `tests/dnd35e/character_builder/core_rules_metamagic_tricks.test.ts`)
- **Notable Source Defects Flagged:**
  - `orbofsoundlesserlessersonicorb`: completely overwritten by *Order's Wrath* (`Level: Law 4`, `Target: 30-ft cube`).
  - `ottilukesfreezingsphere`, `ottilukesresilientsphere`, `ottilukestelekineticsphere`, `perinarch`, `pox`: SRD Website index-table dumps (`School: Illusion` / `Unknown` or wrong-spell paste).
  - `perfectpitch`, `plantbody`, `polymorphother`: Description replaced with *Perfect Summons*, *Plant Growth*, and quill/spines text respectively.
  - Races of the Dragon `powerword*` batch (`deafen`, `disable`, `fatigue`, `maladroit`, `nauseate`, `pain`, `petrify`, `sicken`, `weaken`): Level contaminated with RotD spell index tables and/or mojibake `\uFFFD` + omitted HP-duration tables.
- **Catalogue State:**
  - Spells: `3,019 / 4,654` (`64.9%`, `1,635` pending) across `33` remaining sub-lanes (`spells-f12-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`7,838 / 9,473` complete (`82.7%`)**.




## 2026-12-06 — Spells First Review Wave 12 (`spells-f12-01` .. `spells-f12-04`, 200 rows)

- **Lanes Completed:** `spells-f12-01` (50), `spells-f12-02` (50), `spells-f12-03` (50), `spells-f12-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 12 Readiness Distribution (200 rows):**
  - `composition-required`: `151` (`f12-01`: 36, `f12-02`: 38, `f12-03`: 43, `f12-04`: 34)
  - `source-blocked`: `32` (`f12-01`: 11, `f12-02`: 6, `f12-03`: 3, `f12-04`: 12)
  - `declared-only`: `10` (`f12-01`: 3, `f12-02`: 1, `f12-03`: 3, `f12-04`: 3 — `produceflame`, `protectionfromenergy`, `protectionfromevil`, `protectionfromspells`, `raisedead`, `rayofenfeeblement`, `rayoffrost`, `readmagic`, `reducepersonreduce`, `regenerate`)
  - `cartridge-primitive-missing`: `5` (`f12-02`: 4, `f12-03`: 1 — `protectionfromtaint`, `protectionfromtime`, `purityoftheseventhunders`, `questforthepearl`, `raisevolcano`)
  - `verified-implemented`: `2` (`protectiveinterposition` via `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts:310-330`; `recitation` via `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts:221-231` and `l20_triel_remi_myn_benchmark.test.tsx:748-770`)
- **Notable Source Defects Flagged:**
  - Wrong-spell body/header overwrites: `prisonofearth` (Level truncated + Description overwritten by *Probe Thoughts*), `psychicpoison` (Description replaced with *Psychic Turmoil* + `SR: ??`), `regenerateseriouswounds` (entire body/headers replaced by *Regroup*), `reignofchaos` (Target stolen from *Reincarnate*), `precipitatecompletebreach` (animal Target line), `prismaticdeluge` (`Magical eye` Target), `prismaticray` (`10ft-radius sphere` Target), `protege` (CAdv index dump).
  - Stripped / mojibake / stub rows: `prismaticsphere` (`Instantaneous` / `None` / `No`), `prismaticspray`, `probethoughts`, `raptorssight` (`\uFFFD` mojibake), `protectionfromchaos`/`good`/`law`, `rarysinterplanartelepathicbond`, `reducepersonmass` (`Not specified in source.`), plus stripped-header stubs (`projectmultipleimages`, `pryingeyesgreater`, `psychicturmoilgreater`, `quickstep`, `ragemass`, `rayofdepletion`, `reanimate`, `reavingdispel`, `reducepersongreater`, `reflectivedisguisemass`, `reflectpaingreater`, `regalprocession`, `regeneratecircle`, `regeneratecriticalwounds`, `regeneratemoderatewounds`).
- **Catalogue State:**
  - Spells: `3,219 / 4,654` (`69.2%`, `1,435` pending).
  - **Total Catalogue:** **`8,038 / 9,473` complete (`84.9%`)**.

## 2026-12-06 — Spells First Review Wave 13 (`spells-f13-01` .. `spells-f13-04`, 200 rows)

- **Lanes Completed:** `spells-f13-01` (50), `spells-f13-02` (50), `spells-f13-03` (50), `spells-f13-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 13 Readiness Distribution (200 rows):**
  - `composition-required`: `141` (`f13-01`: 31, `f13-02`: 32, `f13-03`: 41, `f13-04`: 37)
  - `source-blocked`: `37` (`f13-01`: 11, `f13-02`: 14, `f13-03`: 3, `f13-04`: 9)
  - `declared-only`: `12` (`f13-01`: 7, `f13-02`: 1, `f13-03`: 1, `f13-04`: 3 — `removeblindnessdeafness`, `removecurse`, `removedisease`, `repelwood`, `repulsion`, `resistance`, `resistenergy`, `righteousmight`, `sanctuary`, `scorchingray`, `screen`, `searinglight`)
  - `cartridge-primitive-missing`: `7` (`f13-01`: 1, `f13-02`: 1, `f13-03`: 4, `f13-04`: 1 — `resisttaint`, `reversedeath`, `riseagain`, `ritualofrenaming`, `riversravages`, `sacrificeofmasks`, `scrambletrueposition`)
  - `verified-implemented`: `3` (`restorationlesser` matched to `lesser_restoration.json` via `tests/dnd35e/character_builder/core_rules_metamagic_tricks.test.ts:342-353`; `righteouswrathofthefaithful` via `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts:248-275`; `sacreditem` via `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts:474-530`)
- **Notable Source Defects Flagged:**
  - Wrong-spell body/header overwrites & splices: `repaircriticaldamagemass` (embeds/overwrites with *Repair Light Damage*), `repairseriousdamagemass` (replaced by *Repel Metal or Stone*), `restorenature` (Target stolen from *Restore Soul's Treasure*), `retributivestrike` (Description replaced with truncated *Return of the Fallen Lord* + 3 spells), `rheumatism` (`Target: You`), `righteousfury` (replaced Level with SC/MH spell index dump), `ruinedearth` (`Target: One weapon touched`), `sandtrap` (spliced aging table + *Sandform* + *Sandflow*), `sealofisis` (Target stolen from *Seal Portal*).
  - Stripped / mojibake / stub rows: `restoration` (wrong CT/Save, `Range: -`, missing Target, `"No description available."` despite `restoration.json`), `restorationgreater`, `restorationmass` (`\uFFFD` + `Not specified`), `returningweapon`, `scholarstouch`, `scintillatingscales` (`\uFFFD`), `repaircriticaldamage`/`minor`/`moderate`/`serious`, `revitalizelegacygreater`/`lesser`, `scryinggreater` (`Not specified`), plus missing-header/school stubs (`repairlightdamagemass`, `repairmoderatedamagemass`, `resistancegreater`, `resistenergymassresistelementsmass`, `resurgencemass`, `resurrection`, `returntothesaddle`, `revealthedarkness`, `reveille`, `sacredcircle` `0ft-radius`, `sanctuarymass`, `sandstorm`, `scapegoat`, `screenofheat` `0`, `scrytrap`).
- **Catalogue State:**
  - Spells: `3,419 / 4,654` (`73.5%`, `1,235` pending across `25` remaining sub-lanes `spells-f14-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`8,238 / 9,473` complete (`87.0%`)**.
  - **Wave 13 Validation Checkpoint:** `bun run scripts/validate-audit-catalogue.ts` exited `0` (`9473 domain entries, 9473 unique IDs`, `224` primitive families, `267` primitive gaps, `221` known primitive fingerprints, `311` reverse game-only artifacts, `802` campaign actor evidence records).

## 2026-12-06 — Spells First Review Wave 14 (`spells-f14-01` .. `spells-f14-04`, 200 rows)

- **Lanes Completed:** `spells-f14-01` (50), `spells-f14-02` (50), `spells-f14-03` (50), `spells-f14-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 14 Readiness Distribution (200 rows):**
  - `composition-required`: `154` (`f14-01`: 44, `f14-02`: 37, `f14-03`: 32, `f14-04`: 41)
  - `source-blocked`: `26` (`f14-01`: 5, `f14-02`: 9, `f14-03`: 8, `f14-04`: 4)
  - `declared-only`: `14` (`f14-01`: 1, `f14-02`: 3, `f14-03`: 7, `f14-04`: 3 — `seeinvisibility`, `shambler`, `shapechange`, `shatter`, `shield`, `shieldoffaith`, `shieldoflaw`, `shieldother`, `shillelagh`, `shockinggrasp`, `silence`, `sleep`, `sleetstorm`, `slow`)
  - `cartridge-primitive-missing`: `4` (`f14-02`: 1, `f14-03`: 2, `f14-04`: 1 — `shapeshiftingthetwelveblackscrolls`, `shroudoftheshadowdragon`, `shunthedarkchaos`, `simulacrum`)
  - `verified-implemented`: `2` (`shiveringtouch` matched to `shivering_touch.json` via `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts:518-533`; `slayliving` matched to `slay_living.json` via `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts:373-379`)
- **Notable Source Defects Flagged:**
  - Wrong-spell / index-dump / splice defects: `secretweapon` (Cityscape index dump + overwritten by *Leomund's Spacious Carriage* / *Summon Pest Swarm* / *Detect Weaponry*), `sentinel` (Target stolen from *Sentinel's Watch* despite tree target), `severlegacy` (Weapons of Legacy index dump + concatenated Duration), `shardstorm` (Target stolen from *Share Animal's Mind*), `sharkbolt` (`Target: You` + untitled *Shatterfloor* splice), `sharptooth` (overwritten with unrelated Abjuration/antimagic ray text), `shiftingsanction` (Target stolen from *Shillelagh*), `shiningsands` (Components overwritten with *Shivering Touch*), `shootingstar` (Target stolen from *Shosuro's Touch*), `skyrift` (Target stolen from *Slapping Hand*).
  - Broken stubs & missing headers: `serpentstorm` (`Target: 0`), `shades`, `shadowconjurationgreater`, `shadowevocationgreater`, `shadowguardians`, `shadowimage`, `shadowtentaclegreater`, `shatterfloor`, `shieldoffaithmass`, `shieldofheironeous`, `shimmermantle`, `shockandawe`, `signofsealinggreater`, `sirensong`, `slidegreater` (`Not specified in source.` across 6 headers), `slipsand`.
- **Catalogue State:**
  - Spells: `3,619 / 4,654` (`77.8%`, `1,035` pending across `21` remaining sub-lanes `spells-f15-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`8,438 / 9,473` complete (`89.1%`)**.

## 2026-12-06 — Spells First Review Wave 15 (`spells-f15-01` .. `spells-f15-04`, 200 rows)

- **Lanes Completed:** `spells-f15-01` (50), `spells-f15-02` (50), `spells-f15-03` (50), `spells-f15-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 15 Readiness Distribution (200 rows):**
  - `composition-required`: `150` (`f15-01`: 37, `f15-02`: 38, `f15-03`: 35, `f15-04`: 40)
  - `source-blocked`: `30` (`f15-01`: 10, `f15-02`: 5, `f15-03`: 10, `f15-04`: 5)
  - `declared-only`: `10` (`f15-01`: 2, `f15-02`: 4, `f15-03`: 3, `f15-04`: 1 — `softenearthandstone`, `solidfog`, `soundburst`, `speakwithanimals`, `speakwithdead`, `speakwithplants`, `spellimmunity`, `spellresistance`, `spikestones`, `spiritualweapon`)
  - `cartridge-primitive-missing`: `8` (`f15-02`: 3, `f15-03`: 1, `f15-04`: 4 — `soulsword`, `soultrap`, `spellengine`, `spellscatter`, `spiritualhorde`, `spurnthesupernatural`, `stanceofthemountain`, `starfilledsteel`)
  - `verified-implemented`: `2` (`snowshoes` matched to `snowshoes.json` via `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts:278-287`; `spellturning` matched to `spell_turning.json` via `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts:129-194`)
- **Notable Source Defects Flagged:**
  - Wrong-spell / index-dump / overwrite defects: `snakeshield` (Description overwritten by *Snake's Swiftness* + *Snake's Swiftness, Legion's*), `snatchport` (`Target` truncated + Description overwritten by *Snilloc's Snowball* / *Sniper's Eye* / *Sniper's Shot*), `sniperseye`, `snipersshot`, `spectralweapon` (`School: Unknown` + Complete Adventurer spell-index dumps), `songbird` (Description overwritten by *Sonic Blast* + *Sonic Rumble*), `spectralrazor` (overwritten by *Spectral Weapon*), `spiderform` (FRCS/SC body in Duration conflicts with DotU body + `\uFFFD`), `spiderformgreater` (DotU index dump + `Magical Backlash`), `spiritjaws` (overwritten by *Spiritual Cavalry*), `spiritwalk` (Description overwritten by *Spiritjaws* / *Spirit Worm* / *Spiritual Advisor* / *Spiritual Cavalry*).
  - Broken stubs & missing headers: `smallstronghold` (`Range: ?`), `snakesswiftnesslegions` (5x `Not specified`), `sonicorblesser` (6x `Not specified`), `sonicwave`, `soullink`, `spitpoison` (`School: Unknown`), `soulanchor` (missing `Level:`), `speaktoallies`, `spectralhandgreater`, `spellsnaregreater`, `spellsonglesser`, `spikes`, `spiritally`, `spiritallygreater`, `spiritallylesser`, `spiritbinding`, `spiritbindinggreater`, `spiritofflame`, `spiritualadvisor` (missing-header / empty `No description available.` stubs).
- **Catalogue State:**
  - Spells: `3,819 / 4,654` (`82.1%`, `835` pending across `17` remaining sub-lanes `spells-f16-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`8,638 / 9,473` complete (`91.2%`)**.

## 2026-12-06 — Spells First Review Wave 16 (`spells-f16-01` .. `spells-f16-04`, 200 rows)

- **Lanes Completed:** `spells-f16-01` (50), `spells-f16-02` (50), `spells-f16-03` (50), `spells-f16-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 16 Readiness Distribution (200 rows):**
  - `composition-required`: `158` (`f16-01`: 41, `f16-02`: 40, `f16-03`: 45, `f16-04`: 32)
  - `source-blocked`: `31` (`f16-01`: 6, `f16-02`: 7, `f16-03`: 3, `f16-04`: 15)
  - `declared-only`: `5` (`f16-01`: 1, `f16-02`: 2, `f16-04`: 2 — `stinkingcloud`, `stoneskin`, `stonetoflesh`, `summonmonsteriii`, `sunbeam`)
  - `cartridge-primitive-missing`: `4` (`f16-01`: 1, `f16-03`: 2, `f16-04`: 1 — `stenchoftaintkunisecretspell`, `summonbindcreature`, `summongaregosunobakemono`, `summonswampspirits`)
  - `verified-implemented`: `2` (`stoneshape` matched to `stone_shape.json` via `tests/world/terrain_sculpting.test.ts:158-161`; `sublimerevelry` matched to `sublime_revelry.json` via `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts:336-355`, `reactive_and_spell_audit_regressions.test.ts:889`, `l20_triel_remi_myn_benchmark.test.tsx:1115`)
- **Notable Source Defects Flagged:**
  - Wrong-spell / overwrite defects: `staythehand` (`\uFFFD4` numeric penalty corruption), `stonemetamorphosisgreater` (Level 1 + overwritten by *Stone Missiles*), `stormtower` (Target `One ship` stolen from *Stormrunner's Ward* + spliced *Stormrage*), `sunbolt` (Target `You` stolen from *Sun Father's Face*), `superiorspellname` (`School: Unknown` + unresolved template title).
  - Stripped / `Not specified` / missing-header stubs: `starsofselune`, `stasisclone`, `stealvitality`, `stoneshapegreater`, `stonygrasp`, `stormrage`, `stormshield`, `stormslave`, `stormvoice`, `stunningbreathgreater` (6x `Not specified`), `suggestionmass` (5x `Not specified`), `summonamphibianally`, `summonclockworkmenderswarm`, `summonmonstervariant`, `summonnaturesallyii`..`summonnaturesallyviii` (6x `Not specified` across 8 rows), `summonunseeliemonster`, `summonwurmii`, `summonwurmiii`, `suppresslycanthropy`.
- **Catalogue State:**
  - Spells: `4,019 / 4,654` (`86.4%`, `635` pending across `13` remaining sub-lanes `spells-f17-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`8,838 / 9,473` complete (`93.3%`)**.

## 2026-12-06 — Wave 16 Validation Checkpoint (`task-16098`)

- `bun run scripts/validate-audit-catalogue.ts` exited `0`:
  - `9473` domain entries (`9473` unique IDs)
  - `224` primitive families
  - `267` primitive gaps
  - `221` known primitive fingerprints
  - `311` reverse game-only artifacts
  - `802` campaign actor evidence records

## 2026-12-06 — Spells First Review Wave 17 (`spells-f17-01` .. `spells-f17-04`, 200 rows)

- **Lanes Completed:** `spells-f17-01` (50), `spells-f17-02` (50), `spells-f17-03` (50), `spells-f17-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 17 Readiness Distribution (200 rows):**
  - `composition-required`: `155` (`f17-01`: 42, `f17-02`: 33, `f17-03`: 40, `f17-04`: 40)
  - `source-blocked`: `33` (`f17-01`: 7, `f17-02`: 12, `f17-03`: 7, `f17-04`: 7)
  - `cartridge-primitive-missing`: `10` (`f17-01`: 1 XP, `f17-02`: 3 Taint + 1 XP, `f17-03`: 2 XP + 2 Taint, `f17-04`: 1 Taint — `susurrusofthecity`, `taintedaura`, `taintstrike`, `tainttheblood`, `teleportthroughtime`, `theironcitadelthetwelveblackscrolls`, `tidalwave`, `timeheal`, `tombofjade`, `touchofdespairthetwelveblackscrolls`)
  - `declared-only`: `2` (`teleportgreater` matched to `public/data/rulesets/dnd35e/spells/greater_teleport.json`; `tongues` matched to `public/data/rulesets/dnd35e/spells/tongues.json` without a live cast test)
  - `verified-implemented`: `0`
- **Notable Source Defects Flagged:**
  - Overwrites / stolen headers: `synostodweomer` (overwritten by *Taatiir's Tearing Talons*), `tacticalteleportation` (`Target: Two small stones` stolen from *Tadaka's Gift*), `tenaciousdispelling` (`Target: 3-ft-diameter disk of force` stolen from *Tenser's Floating Disk*), `thirdeye` (`School: Unknown` + thorn retaliation text), `thunderlance` (Duration/Description overwritten by *Thunderswarm*), `tigerstooth` (`Range` & `Target` scrambled), `torment` (`Range: Personal`/`Target: You`/`Duration: As dolor` mismatched with description), `torrentialrain` (`Target: One living creature`), `torrentoftears` (Description overwritten by *Torture*), `touchofblipdoolpoolp` (Save/SR/Description overwritten by *Touch of Agony*/*Chaos*), `touchoffulengthetwelveblackscrolls` (Description completely overwritten by *Touch of Idiocy*), `touchofthestyx` (Description overwritten by *Touch of Years*).
  - Stripped / missing-header stubs: `surefoot`, `surefootedstridemass`, `swimmass`, `swordandhammer`, `swordandhammergreater`, `swordofdarkness`, `symbol`, `symbolsymbolofspellloss`, `talons`, `tauntdragon`, `telepathicaura`, `telepathicstrike`, `teleportwithouterror`, `temporaljolt`, `temporalspheremobile`, `temporalsphereselective`, `terracottalion`, `terror`, `thaw`, `thornskin`, `toweringoak`.
- **Catalogue State:**
  - Spells: `4,219 / 4,654` (`90.7%`, `435` pending across `9` remaining sub-lanes `spells-f18-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`9,038 / 9,473` complete (`95.4%`)**.

## 2026-12-06 — Spells First Review Wave 18 (`spells-f18-01` .. `spells-f18-04`, 200 rows)

- **Lanes Completed:** `spells-f18-01` (50), `spells-f18-02` (50), `spells-f18-03` (50), `spells-f18-04` (50) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 18 Readiness Distribution (200 rows):**
  - `composition-required`: `152` (`f18-01`: 36, `f18-02`: 41, `f18-03`: 36, `f18-04`: 39)
  - `source-blocked`: `27` (`f18-01`: 5, `f18-02`: 6, `f18-03`: 11, `f18-04`: 5)
  - `cartridge-primitive-missing`: `14` (`f18-01`: 8 Truename/XP/ItemCraft, `f18-02`: 2 XP/Taint, `f18-04`: 4 XP/Taint — `transference`, `travelthepathsofthemind`, `truecreation`, `truenamebinding`, `truenamebindinggreater`, `truenamebindinglesser`, `truenamedispel`, `trueprayerofthefaithful`, `truereincarnate`, `twistedspirit`, `viledeath`, `virtuemanifest`, `vision`, `voiceoflies`)
  - `verified-implemented`: `4` (`transmuterocktomud` matched to `transmute_rock_to_mud.json` via `tests/world/terrain_sculpting.test.ts:180-184`; `valiantsteed` matched to `valiant_steed.json` via `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts:579-610` & `l20_triel_remi_myn_benchmark.test.tsx:1198-1205`; `vigormasslesser` matched to `mass_lesser_vigor.json` via `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts:318-327` & `l20_triel_remi_myn_benchmark.test.tsx:782-790`; `visionsofthefuture` matched to `visions_of_the_future.json` via `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts:751-766`, `reactive_and_spell_audit_regressions.test.ts:238,382`, & `reactive_interception.test.tsx:418-488`)
  - `declared-only`: `3` (`truestrike` -> `true_strike.json`, `vampirictouch` -> `vampiric_touch.json`, `virtue` -> `virtue.json`; zero execution tests)
- **Notable Source Defects Flagged:**
  - Overwrites / stolen headers / OCR numeric corruption: `tremor` (`Target: You` missing AoE radius), `tripvine` (`\uFFFD2` numeric penalty corruption), `trollshape` (Divination / *Alter Fortune*/*Animalistic Power*/*As the Frost* overwrite), `turnanathema` (Description overwritten by *Twilight Luck*), `unforgettableterror` (`Range: -`, `Ranged` merged into Casting Time, `146 minutes` corruption), `unmovableobject` (overwritten by *Unname*), `unname` (overwritten by *Detect Vestige*/*Vestigewrack*/*Bane of the Archrival*), `unspeakableoath` (Target/Description overwritten by *Untiring Form*), `vestigewrack` (`Target: Dancer's allies` stolen from *Victory Dance*).
  - Stripped / missing-header / `Not specified` stubs: `transportswag`, `tremorsense`, `trueseeingmass`, `undeniablegravitylegions` (5x `Not specified`), `unearthheresy`, `unhallow`, `unholystorm` (`Range: -` + incomplete header), `unlivingidentity`, `unnerve`, `unravelingii`..`unravelingv`, `unseenstrike`, `unstoppableenergy`, `valiantspiritmass` (5x `Not specified`), `vigor`, `vigorgreatermonstrousregeneration`, `vigorouscircle`, `visageofthedeitygreater`.
- **Catalogue State:**
  - Spells: `4,419 / 4,654` (`94.9%`, `235` pending across `5` remaining sub-lanes `spells-f19-01` .. `spells-f20-01`).
  - **Total Catalogue:** **`9,238 / 9,473` complete (`97.5%`)**.

---

## 2026-12-06 — Spells Waves 19 & 20 (`spells-f19-01` .. `spells-f20-01`, 235 rows) & 100% Domain Validation Checkpoint

- **Lanes Completed:** `spells-f19-01` (50), `spells-f19-02` (50), `spells-f19-03` (50), `spells-f19-04` (50), `spells-f20-01` (35) — sequential apply via `apply-audit-lane-patch.ts`.
- **Wave 19 Readiness Distribution (200 rows):**
  - `composition-required`: `168` (`f19-01`: 42, `f19-02`: 41, `f19-03`: 40, `f19-04`: 45)
  - `source-blocked`: `28` (`f19-01`: 8, `f19-02`: 8, `f19-03`: 9, `f19-04`: 3)
  - `cartridge-primitive-missing`: `3` (`watersoflife` (`cartridge:spell-xp-cost-and-penance-assignment`), `wish` (`cartridge:spell-xp-cost-and-penance-assignment`, `cartridge:wish-like-effect-resolution`), `wordofgenesis` (`cartridge:truename-utterance-recitation-resolution`, `cartridge:spell-xp-cost-and-penance-assignment`))
  - `declared-only`: `1` (`web` — `public/data/rulesets/dnd35e/spells/web.json` in `system_content_spell_ids.ts:297`, zero live spell-cast execution tests in `tests/`)
- **Wave 20 Readiness Distribution (35 rows):**
  - `composition-required`: `28`
  - `cartridge-primitive-missing`: `4` (`wordsofthekami` (`cartridge:taint-subsystem`), `wrenchportal` (`cartridge:spell-xp-cost-and-penance-assignment`), `writteninblood` (`cartridge:taint-subsystem`), `zealotpact` (`cartridge:spell-xp-cost-and-penance-assignment`))
  - `source-blocked`: `3` (`youcancastspellsforwhichsandsoftime` missing aging/erosion table + garbled title + trailing `Sandstone` bleed, `zoneofdeception` `School: Unknown` / omitted Level / Range `-`, `zoneofpeace` missing Range `-` + overwritten `Instantaneous` / `None` Save)
- **Notable Source Defects Flagged in Waves 19–20:**
  - Displaced/overwritten descriptions: `weathersense` (overwritten by *Weave's Bounty*), `whentwobecomeone` (Save/SR and Description replaced by *Whipstrike*), `whipstrike` (overwritten by *Whirling Blade*), `woodwose` (overwritten by *Wood Rot*), `whirlwindofteeth` (`Target/Effect/Area` misstates `Living creature touched`), `whispersoftheland` (`Target/Effect/Area: 0` truncation), `whispersoftwilight` (`-4 competence penalty on ????????`), `warpdestiny` (numeric U+FFFD `4 penalty`), `wallofsouls` (`Components: 1 action` dropping V/S/M), `wingsofairgreater` (6x `Not specified`), and missing-header/school stubs (`wallofchains`, `wallofchaos`, `wallofdeadlychains`, `wallofevil`, `wallofgreaterdispelmagic`, `walloflaw`, `walloftentacles`, `warcry`, `warcrywarcry`, `wardoftheelementsii`..`v`, `waveofdestruction`, `wickedpermanency`, `wildlands`, `wildpack`, `willingsacrifice`, `zoneofdeception`).
- **Validation Checkpoint & Catalogue State:**
  - `bun run scripts/validate-audit-catalogue.ts` passed with exit `0`: **`9473 domain entries, 9473 unique IDs`, `224` primitive families, `267` primitive gaps, `221` known primitive fingerprints, `311` reverse game-only artifacts, `802` campaign actor evidence records**.
  - **All 9 Domains Complete (100%):** `classes` (`360/360`), `deities` (`38/38`), `feats` (`1,966/1,966`), `items` (`405/405`), `monsters` (`975/975`), `psionics` (`430/430`), `races` (`395/395`), `rules` (`250/250`), `spells` (`4,654/4,654`) -> **`9,473 / 9,473` complete (`100.0%`, `0` pending)**, transitioning to P3 high-scrutiny / gap linkage & P4/P5 final audit gates.

---

### 2026-12-06 — P3 Clause-by-Clause Re-Verification, `feats-m3-4` Gap Registration, Gap Sync & Pause Handoff

- **P3 Clause-Verification Patches Applied:**
  - `spells-p3-m3-3-fixes.jsonl` -> `audit/spells.jsonl` (`27` rows: 15 newly flagged `source-blocked` with `gaps: []`, 5 mechanical fixes, 7 minor fixes)
  - `items-p3-triage75-fixes.jsonl` -> `audit/items.jsonl` (`59` rows: `16` false positives cleared; `golemmanual`, `cloakofdisplacementmajor`, `anarchic`, `chameleonpower` corrected `authorable-now` -> `composition-required`)
  - `classes-p3-m3-2-fixes.jsonl` -> `audit/classes.jsonl` (`122` rows: `mole` & `primeunderdarkguide` -> `source-blocked`; `mourner`, `occultslayer`, `oppressor`, `shugenja`, `swornslayer`, `wujen` -> `composition-required`; `skullclanhunter` -> `authorable-now`; `samurai` & `tattooedmonk` bogus gaps/families stripped)
  - `psionics-p3-m3-2-fixes.jsonl` -> `audit/psionics.jsonl` (`120` rows: 12 powers corrected to `composition-required`, `concealingamorphagreater` / `ectoplasmiccocoonmass` / `energyadaptationspecified` stripped of bogus `action-taxonomy-orchestrator` gap, `crystalstorm` linked `cartridge:ranged-weapon-attack-pipeline`, `skate` stripped of `magic:psionic-augmentation`)
  - `rules-m3-1`: all `70` rows verified accurate (`0` fabrications); linked `rules:unearthedtaint` -> `cartridge:taint-subsystem` (`rules-p3-gap-links.jsonl`, `1` row).
- **M212–M217 Runtime/Religion Diff Verification (`git diff`):**
  - `object_durability_resolver.ts` / `dnd35e_ruleset.ts` only added `ItemLegacyDurabilityProfile` (*Weapons of Legacy* durability) & `resolveLegacySummaryLines`.
  - `src/systems/religion.system.ts` & `src/rulesets/dnd35e/combat/invariant_enforcement.ts` had only 1-line ECS import splits (`ecs.ts` -> `ecs_core.ts` + `ecs_display.ts`); zero religion behavior change.
- **`feats-m3-4` 7-Capability Audit & Gap Registration:**
  - Verified 5 of 7 capabilities were already covered (`tactical riders`, `area widening`, `incoming-tag saves` for spells & toxins, `projectile alteration`, and `scrying awareness` with 0 scrying-awareness feats in `feats-m3-4`).
  - Registered the 2 remaining Cartridge gaps in `audit/gaps-cartridge.jsonl` and declared `missingCapabilities` in `audit/primitives-cartridge.jsonl`:
    - `cartridge:wild-shape-use-feat-expenditure` -> linked to `feats:oakenresilience`, `feats:wolverinesrage` (`progression:resource-pools-class-features`)
    - `cartridge:attack-take10-and-iterative-gating` -> linked to `feats:weaponsupremacy` (`combat:attack-resolution`, `combat:full-attack-routines`)
  - Applied via `feats-p3-gap-links.jsonl` (`3` rows).
- **Bidirectional `affectedEntryIds` Sync (W15):**
  - Executed `.staging/sync-gap-affected-entries.ts`: synchronized `68` Cartridge gaps in `gaps-cartridge.jsonl` and `16` Console gaps across `console-gaps-{a,b,c,d,f}.jsonl`, then re-merged `118` Console gaps into `gaps-console.jsonl`.
  - Remaining `120` empty `affectedEntryIds` match the exact `120` zero-citation gaps (`101` Console-internal + `19` Cartridge).
- **Post-P3 Validation & Readiness State (`bun run scripts/validate-audit-catalogue.ts`, exit `0`):**
  - **`9473 domain entries, 9473 unique IDs`**, **`224` primitive families** (`182` Console + `42` Cartridge), **`269` primitive gaps** (`118` Console + `151` Cartridge), **`221` known primitive fingerprints**, **`311` reverse game-only artifacts**, **`802` campaign actor evidence records**.
  - **Readiness totals:** `composition-required` `5,704` · `source-blocked` `2,210` · `cartridge-primitive-missing` `543` · `declared-only` `418` · `authorable-now` `344` · `verified-implemented` `161` · `reference-only` `56` · `console-primitive-missing` `37` (`0` pending, `0` deity `verified-implemented`).
- **Pause Handoff:** Updated `docs/dnd35e/corpus/catalogue/AUDIT_HANDOFF.md` for clean resume on W15 (zero-citation review & `GAP_BACKLOG.md`), W14 (shared catalogue markdown refresh & residual M212 surface checks), and W16 (final publication gate).

---

### 2026-12-06 — W15 Gap Consolidation, W14 Shared Catalogue Integration & W16 Final Publication Gate

- **W15 (Zero-Citation Gap Audit & `GAP_BACKLOG.md` Consolidation):**
  - Audited all `120` zero-citation gaps (`19` Cartridge + `101` Console) and applied 3 W15 domain linkage patches (`audit/lane-patches/w15-gap-links-feats.jsonl`, `w15-gap-links-rules.jsonl`, `w15-gap-links-classes.jsonl`), linking newly connected entries and confirming remaining zero-citation gaps as internal Console/engine/rules-infrastructure or reverse gaps.
  - Synchronized bidirectional `affectedEntryIds` on `audit/gaps-cartridge.jsonl` (`151` gaps) and `audit/console-gaps/*.jsonl`, and re-merged `audit/gaps-console.jsonl` (`118` gaps).
  - Regenerated `docs/dnd35e/corpus/catalogue/audit/GAP_BACKLOG.md` cleanly covering all **`269` gaps** (`151` Cartridge gaps organized into Batches 1–11 + `118` Console gaps organized into Batches 12–16) with `0` missing, `0` duplicate, and intact markdown formatting.
- **W14 (Residual M212 Surface Spot-Checks, Live M217 Baseline Verification & Shared Catalogue Refresh):**
  - Spot-checked residual M212 runtime and registry surfaces (`src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/systems/social/exclusivity.ts`, `src/systems/dialogue.system.ts`, `src/systems/physics/chunk_catchup.ts`, `src/systems/trigger/systemic.ts`, `src/core/simulation_cadence.ts`, `src/systems/death.system.ts`, `public/data/campaigns/default/stage_tables.json`, `public/data/rulesets/dnd35e/stage_tables.json`, `handle_animal.json`, `ride.json`, `feats/leadership.json`) and confirmed all are accurately reflected in the registries and domain rows.
  - Verified live M217 runtime and test metrics: `DnD35SpellEffectUnitSchema` (`23/23` effect units dispatched in `spell_cast_effects.ts` / `spell_cast_units.ts`), `bun test` (**734 pass, 0 fail, 14,667 assertions across 105 files**), `bun run lint:arch` (exit `0`, **0 violations** across `729` modules / `6,555` dependencies), `bun run lint:deadcode` (exit `0`), and `bun run scripts/run-validator.ts` (exit `0`, **5 campaigns, 0 errors, 0 warnings**, `1,031` ruleset files, `722` SSOT source files).
  - Refreshed all 8 shared catalogue documents to post-P3/W15/M217 truth: `README.md`, `GAME_CONTENT.md`, `RULES_CORPUS.md` (removed broken `../rules/psionics/` link), `RULES_AND_PRIMITIVES.md`, `CLASSES.md`, `MONSTERS.md`, `SPELLS.md`, and `audit/VALIDATION.md` (including all 9 documented canonical source defects).
- **W16 (Final Validation & Sign-off):**
  - Verified **all local markdown links** across the 8 refreshed docs + `GAP_BACKLOG.md` (`0` broken links).
  - Verified **all 9 domain ledger invariants** (`9,473 / 9,473` complete, `0` pending, `0` deity `verified-implemented`, `0` missing-primitive rows with empty `primitiveGapIds`):
    - Readiness: `composition-required` `5,696` · `source-blocked` `2,210` · `cartridge-primitive-missing` `551` · `declared-only` `418` · `authorable-now` `344` · `verified-implemented` `161` · `reference-only` `56` · `console-primitive-missing` `37`.
    - Presence: `none` `8,587` · `exact` `559` · `unresolved` `288` · `alias` `32` · `related` `7`.
  - `bun run scripts/validate-audit-catalogue.ts` exited **`0`**: `9,473` domain entries (`9,473` unique IDs), `224` primitive families (`182` Console + `42` Cartridge), `269` primitive gaps (`118` Console + `151` Cartridge), `221` known primitive fingerprints, `311` reverse game-only artifacts, `802` campaign actor evidence records.
  - Confirmed `src/`, `public/`, `tests/`, and `docs/implementation_plan.md` remain untouched. All workstreams **W0–W16** are **Complete**.

---

### 2026-12-10 — M220 Catalogue Absorption (Recommended Absorption Order, Steps 1–8)

- **Step 1 (Family-change digest):** `.staging/m220-family-digest.json` compared the M220 commit (`edde89485`) against its parent — `84` changed paths, `69` touched families, `65` gap closures (Batches 1/2/10), `68 / 224` stale family fingerprints, `7,732` rows with stale lineage; the `3` new Tier-3 artifacts (`command_authority.json`, `leadership.json`, `ride.json`) reviewed and documented in `REVERSE_GAPS.md` (canonical-derived; reverse count unchanged at `311`).
- **Steps 2–3 (Primitive & registry merge):** `31` cartridge families updated via spec application (`46` SPOC, `27` schema, `56` runtime-entry-point, `85` verbatim test-evidence, `10` known-limit additions, `173` + `41` falsified limit removals); `6` families promoted to `supportStatus: "complete"`; console durability files merged via `scripts/merge-console-primitives.ts`; cartridge fingerprints recomputed; global fingerprint now `sha256:00c6ca76…39d3c78`; `families-summary.txt` regenerated (`224` lines).
- **Step 4 (Gap lifecycle & reverse artifacts):** all `153` cartridge gap records carry `status` (`88` open / `65` closed-in-M220) with `closedInMilestone`, `closedInBatch`, `closureNote`, batch-mapped `closureEvidence` for closed records; `2` gaps registered during row re-review (`cartridge:item-granted-special-attack-execution`, `cartridge:ammunition-breakage-lifecycle`); `cartridge:ride-canonical-task-and-acp-parity` carries a `closureCaveat` (three canonical Ride tasks + uniform ACP still unimplemented) flagged for M222.5.
- **Step 5 (Semantic re-review, `408` rows):** six lanes (rules `46`, classes `21`, psionics `75`, items `17`, spells `88`, feats `161`) each emitted nine-field append-only-evidence patches citing code symbols and verbatim M220 live test titles; **`0` promotions to `verified-implemented`**, `0` deity promotions, closed-gap citations retained only where the entry's own clause remains unimplemented (worklist in `m220-catalogue-absorption.md`).
- **Step 6 (Runtime lineage):** `refreshCompletedRowLineage()` rewrote `reviewedRuntimeFingerprint` on every completed row across all `9` domain ledgers + `inventory.json`; `0` stale rows.
- **Step 7 (Snapshots):** `README.md`, `RULES_AND_PRIMITIVES.md`, `audit/GAP_BACKLOG.md`, `audit/REVERSE_GAPS.md`, `audit/VALIDATION.md`, `audit/families-summary.txt` regenerated against M220 baselines.
- **Step 8 (Validator freshness gate + full verification):** new `scripts/validate-audit-catalogue/freshness_gate.ts` recomputes the global and every family fingerprint from disk and rejects non-live recorded values; validator exit `0` (`9,473` entries, `224` families, `153` gaps [`88` open], `222` known fingerprints, `311` reverse, `802` campaign records); `bun test` **847 pass / 0 fail / 16,070 assertions / 126 files**.
- **Runtime changes outside M220:** working tree advanced from `edde89485` to `b5ea44fa1` (pacing cooldown + GameEventType wiring, prettier, docs) before the digest and merges — all fingerprints and the freshness gate are measured against the current tree; the `19` console families owning those files received merged fingerprint refreshes, with reference/test-evidence enrichment deferred to the next post-M220 pass.
- **External verification finding (not caused by this absorption; since resolved):** at absorption time `bun run scripts/run-validator.ts` reported `1` parity error outside the catalogue — `docs/ai-prompt-kit/default-campaign/triggers.json` was stale relative to `public/data/campaigns/default/triggers.json`, a consequence of the non-catalogue console commit `3e8612264` (changed `public/data/campaigns/*/triggers.json` without regenerating the gitignored `docs/ai-prompt-kit/` mirror). The parallel workstream regenerated it via the new `bun run generate:prompt-kit` alias and the validator now reports **5 campaigns, 0 errors, 0 warnings**. `bun x tsc --noEmit`, `bun run lint:arch` (`785` modules, `0` violations) and `bun run lint:deadcode` all exit `0`.
- **Feats-Lane Wrap-Up (lane B applied, lane A integrator-executed):** `.staging/m220-review-feats-b.json` (81 patches: `59` promotions — `10` `authorable-now` + `49` `composition-required` — `15` retained closed citations). Lane A's delegated run stalled twice and its replacement was stopped, so the integrator executed lane A directly from the verified gap truth table (`.staging/apply-lanea-review.py`): `80` patches (`7` `authorable-now`, `72` `composition-required`, `1` retained `declared-only`, `10` retained closed citations). Final feats domain: `composition-required` `1,507` · `cartridge-primitive-missing` `174` · `authorable-now` `107` · `declared-only` `103` · `verified-implemented` `43` · `source-blocked` `29` · `reference-only` `3`.
- **Final Post-Absorption Readiness (recomputed from the 9 domain ledgers):** `composition-required` `5,841` · `source-blocked` `2,210` · `cartridge-primitive-missing` `388` · `declared-only` `409` · `authorable-now` `406` · `verified-implemented` `163` · `reference-only` `56` (sum `9,473`; `0` deity `verified-implemented`; validator exit `0`).
