# Wave 222E (Task 222.5) — Research Notes (Phase 1: Pass 2 — Confirmed Decisions & Lineage Safeguards)

**Milestone / Task:** Wave 222E (Task 222.5 — `docs/MILESTONES.md:2954`)  
**Title:** Full Corpus Re-Audit, Readiness Promotion, Lineage Wipe Prevention & Final Verification  
**Sequencing Confirmed:** Execute Wave 222E now; **Task 222.6** (*Emergent Reproduction Overrides, Dynamic Hybrid Synthesis, Pasture AI & Genealogy Graph*) follows immediately after Wave 222E (before M223).  
**Status:** Phase 1 Research Pass 2 — Incorporating User Architectural Decisions, Ready for Gate-1 Final Confirmation (`AGENTS.md` §1)

---

## 1. Executive Summary & Live Workspace Audit

A read-only diagnostic pass over `scripts/audit-dnd35e-corpus/`, `scripts/validate-audit-catalogue/`, `docs/dnd35e/corpus/catalogue/audit/`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, and git baseline `f18b4e8` (pre-Wave 222D) established the exact state of the D&D 3.5e corpus audit workspace after Waves **222A, 222B, 222C-1, 222C-2, 222C-3, and 222D**:

| Surface | Pre-222D Baseline (`f18b4e8`) | Current Disk State (`9095155`) | Root Cause / Action Planned for Wave 222E |
| :--- | :--- | :--- | :--- |
| **Canonical Domain Entries** | `9,473` (`0` pending) | `9,485` (`+12` new Wave 222D monster `.md` files; **`1,566` pending**) | Forensic comparison against `f18b4e8` proved **100% (`1,481 / 1,481`)** of unintended wipes were `wipedGlobal` (`wipedFamily = 0`): rows with `mechanicFamilies: []` (`source-blocked`, `reference-only`, and `9` `rules` rows) fell back to `globalRuntimeFingerprint` and were destructively reset by `applyAuditReviewLineage` when `audit-dnd35e-corpus.ts` ran after `.ts` edits. The remaining `85` pending rows are the `73` genuinely backfilled `stub → complete` monster `.md` pages + `12` newly added monster `.md` pages. |
| **Lineage Wipe Prevention (NEW — 3-Layer Safeguard)** | Destructive `resetReviewState` on any runtime drift; no pre-flight staleness check | Failed twice across waves | Implement permanent 3-layer safeguard across `review_lineage.ts`, `audit-dnd35e-corpus.ts`, `lane_generator.ts`, and `validate-audit-catalogue.ts` (see §3 below), plus assign real `mechanicFamilies` to the `9` `rules` rows currently carrying `[]`. |
| **Primitive Families (`224` total)** | `182` Console (`177` complete, `5` partial) + `42` Cartridge (`42` complete) | **`83` stale fingerprints** (`42` Console + `41` Cartridge); `5` Console families still `partial` | All `5` `partial` Console families cite strictly `closed` Cartridge gaps (`M221A/B/C`). Promote all `5` in `console-primitives/*.jsonl` → `merge-console-primitives.ts` + recompute `primitives-cartridge.jsonl` → **`224 / 224` complete** with live fingerprints. |
| **Primitive Gaps (`153` Cartridge, `0` Console)** | `153` closed, `0` open | **3 broken symbol anchors** in `gaps-cartridge.jsonl` | `companions.ts#upsertLinkedServantActor` moved to `companions/companion_spawning.ts#upsertLinkedServantActor` (`auditRegistryAnchors()` → `3` diagnostics). Fix all `3` anchors → `0` diagnostics. |
| **Registry Index (`registry_index.ts`)** | `366` reverse game-only artifacts | `426` simulated reverse game-only artifacts | Fix **3 structural indexer defects**: (1) `RULES_SKILL_TITLE_PREFIX = 'skill:'` never matches after `normalizeAuditTitle` strips `:` (leaving all `55` skills in `reverse-gaps.jsonl` and all `39` `rules:skill*` rows with `presence: 'none'`); (2) `item_enhancements.json` (`38` enhancements) is unindexed because `readRegistryObjects` only walks directories; (3) missing deterministic aliases for `1` class (`Jester (base)`), `10` spells (inverted/slash titles), `8` Ring pages, `4` Metamagic Rod pages, and `Spell Resistance` (`13/15/17/19`). |
| **Promotion & Reclassification Scope (Confirmed)** | `409` `declared-only`, `406` `authorable-now`, `388` `cartridge-primitive-missing`, `5,841` `composition-required`, `2,210` `source-blocked` | Verified across `16` live `m222*.test.ts` suites | Promote **`996` verified entries** to `verified-implemented` (`390` `declared-only`, `386` `authorable-now`, `90` shipped `cartridge-primitive-missing`, `45` Wave 222C-3 newly authored feats from `composition-required`, `85` backfilled `complete` monsters); reclassify **`298` unshipped `cartridge-primitive-missing`** → `composition-required` (`primitiveGapIds: []`, yielding `0` `cartridge-primitive-missing` matching `0` open gaps); reclassify **`2` DMG item rule excerpts** (`Light Generation`, `Multiple Different Abilities`) → `reference-only`; keep **`0` deities** `verified-implemented`. |
| **Engineering & SSOT Docs** | Last synced at M221C (`821` source files) | `src/systems/downtime_activity.system.ts` missing from `docs/ARCHITECTURE.md`; `VALIDATION.md`, `REVERSE_GAPS.md`, `RULES_AND_PRIMITIVES.md`, `DECISIONS.md` stale | Sync all catalogue markdown docs, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (`Decision 29`), `docs/SSOT_*.md`, `ai-prompt-kit`, and `docs/MILESTONES.md`. |

---

## 2. Phase 1 Checklist

### 2.1 Console Generalization & Anti-Silo Trade-Off Check

Wave 222E modifies **audit tooling, catalogue ledgers, and documentation** (zero gameplay runtime changes in `src/`). The generalization check therefore evaluates the audit/validation SPOCs under `scripts/audit-dnd35e-corpus/` and `scripts/validate-audit-catalogue/`:

| Feature / Silo | Candidate Tooling Primitive | Why Generalize (Reuse & Maintenance Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Preventing Repeated Review-Lineage Wipes** (`1,481` rows wiped twice across waves whenever `.ts` files changed before running `audit-dnd35e-corpus.ts`) | **3-Layer Lineage Safeguard** across `review_lineage.ts`, `audit-dnd35e-corpus.ts`, `lane_generator.ts`, and `validate-audit-catalogue.ts` (source-scoped carry-forward for `source-blocked`/`reference-only`, fail-closed primitive staleness pre-flight, and non-destructive `legacy-unverified` demotion on runtime drift). | Permanently eliminates accidental loss of human-reviewed audit rows across every future milestone while keeping strict freshness enforcement (`validate-audit-catalogue.ts` still fails on `legacy-unverified > 0` or stale fingerprints). Reuses the existing `'legacy-unverified'` status already defined in `AuditSourceEntry` and `domain_entries.ts`. | Never auto-carry forward rows whose **`sourceBlob`** or **`sourceQuality`** changed (genuine source-doc edits MUST still reset to `pending`/`not-reviewed`), and never allow `legacy-unverified` rows to pass `validate-audit-catalogue.ts` without `--allow-pending`. | **GENERALIZE IN AUDIT SPOCs (Wave 222E)** |
| **Closed-Gap Consistency Enforcement** (`cartridge-primitive-missing` rows citing only closed gaps) | Extend `validateSourceEntry` in `scripts/validate-audit-catalogue/domain_entries.ts` to accept `openGapIds` and require `*-primitive-missing` rows to cite at least one **open** gap ID. | Makes it mechanically impossible for `0` open gaps to silently coexist with stale `cartridge-primitive-missing` / `console-primitive-missing` rows after future closure waves. | Keep `gapIds` (including closed gaps) valid for historical gap references; enforce `openGapIds` strictly on rows claiming `*-primitive-missing` readiness. | **EXTEND VALIDATOR SPOC (Wave 222E)** |
| **Single-File JSON Dictionary Indexing** (`item_enhancements.json` omitted because `readRegistryObjects` only scans directories) | Extend `RegistryDefinition` + `readRegistryObjects` in `scripts/audit-dnd35e-corpus/registry_index.ts` to support both directory registries and single-file `.json` dictionary registries (`statSync(root).isFile()`). | Immediately indexes all `38` entries in `public/data/rulesets/dnd35e/item_enhancements.json` without a bespoke enhancement loader and supports future single-file domain registries cleanly. | Do **not** index internal rules tables (`crafting_rules.json`, `leadership.json`, `command_authority.json`) that lack 1:1 canonical corpus rows—only domain-mapped registries (`items` ↔ `item_enhancements`). | **GENERALIZE IN `registry_index.ts` (Wave 222E)** |
| **Skill Title Prefix Normalization Bug** (`RULES_SKILL_TITLE_PREFIX = 'skill:'` never fires after `normalizeAuditTitle` strips `:`) | Fix `rulesSkillTitleVariants` in `scripts/audit-dnd35e-corpus/registry_index.ts` to match raw `title` (`/^\s*skill:\s*(.+)$/i`) before `normalizeAuditTitle`. | Fixes all `39` `rules:skill*` rows and removes `~39` false-positive skills from `reverse-gaps.jsonl` in 4 lines while remaining strictly exact (zero fuzzy matching). | Never broaden beyond `domain === 'rules'` and explicit `Skill:` titles. | **FIX EXISTING SPOC IN `registry_index.ts` (Wave 222E)** |
| **Curated Promotion Patching** | Reuse `scripts/audit-dnd35e-corpus/lane_patch.ts#applyReviewPatch` + `lane_generator.ts#refreshCompletedRowLineage`. | Enforces exact `sourceBlob` matching, forbids mutating generated source/artifact fields, rejects duplicate/unknown `entryId`s, and emits deterministic sorted JSONL. | Do **not** build an automatic blind promoter that marks every `presence !== 'none'` row `verified-implemented`—every promotion must cite explicit live-pipeline test evidence and honor the zero-deity guardrail. | **REUSE `lane_patch.ts` + `lane_generator.ts` (Wave 222E)** |

---

### 2.2 Existing Primitives & Fragmentation Audit (SPOC)

1. **Console Primitive Partition Merger:** `scripts/merge-console-primitives.ts` — merges `audit/console-primitives/*.jsonl` → `primitives-console.jsonl` with live fingerprints. *(Always edit partition files, never `primitives-console.jsonl` directly.)*
2. **Console Gap Partition Merger:** `scripts/merge-console-gaps.ts` — merges `audit/console-gaps/*.jsonl` → `gaps-console.jsonl` (`0` rows).
3. **Cartridge Primitive Fingerprint Recomputer:** `scripts/recompute-primitive-fingerprints.ts` — recomputes `runtimeFingerprint` in `primitives-cartridge.jsonl` from governing `spoc` + `schemas` files.
4. **Lineage Refresher & Anchor Auditor:** `scripts/audit-dnd35e-corpus/lane_generator.ts` — `auditRegistryAnchors()`, `detectChangedPrimitiveFamilies()`, `refreshCompletedRowLineage()`. *(Note: extend `refreshCompletedRowLineage()` to also support explicitly refreshing `'legacy-unverified'` rows only when called during an intentional refresh, OR keep it strictly on `'complete'` rows while `lane_patch.ts` re-completes reviewed rows.)*
5. **Corpus Inventory Generator:** `scripts/audit-dnd35e-corpus.ts` — re-extracts all 9 domains, applies `registry_index.ts` + `applyAuditReviewLineage`, regenerates `reverse-gaps.jsonl`, `campaign-actor-evidence.jsonl`, and `inventory.json`.
6. **Review Lineage Policy:** `scripts/audit-dnd35e-corpus/review_lineage.ts` — single owner of `applyAuditReviewLineage`.
7. **Review Patch Applicator:** `scripts/apply-audit-lane-patch.ts` (`lane_patch.ts#applyReviewPatch`).
8. **Catalogue Validator & Freshness Gate:** `scripts/validate-audit-catalogue.ts` + `domain_entries.ts` + `primitive_records.ts` + `freshness_gate.ts` + `test_references.ts`.
9. **SSOT & Prompt-Kit Regenerators:** `scripts/map-codebase.ts`, `scripts/ssot_parity.ts`, `scripts/generate-ai-prompt-kit.ts`, `scripts/run-validator.ts`.

---

### 2.3 Three-Tier & Declarative Purity Check

| Layer | Wave 222E Touches | "New Content Mod" Litmus Test |
| :--- | :--- | :--- |
| **Tier 1 — Core Console (`src/core/`, `src/systems/`, `src/types/`)** | **None.** Zero gameplay runtime edits in Wave 222E. | N/A |
| **Tier 2 — Ruleset Cartridge (`src/rulesets/dnd35e/`)** | **None.** Zero cartridge gameplay edits in Wave 222E. | N/A |
| **Tier 3 — System Content (`public/data/rulesets/dnd35e/`)** | **None.** All Tier-3 content was authored and live-tested in Waves 222A–222D. | N/A |
| **Audit Tooling & Docs (`scripts/`, `docs/`)** | `registry_index.ts`, `review_lineage.ts`, `audit-dnd35e-corpus.ts`, `validate-audit-catalogue.ts`, `domain_entries.ts`, `console-primitives/*.jsonl`, `primitives-*.jsonl`, `gaps-cartridge.jsonl`, `audit/*.jsonl`, `inventory.json`, and synced markdown docs. | Adding a new enhancement to `item_enhancements.json` or a new skill to `skills/` automatically indexes into the corpus audit with zero `.ts` edits once `registry_index.ts` is fixed; running `audit-dnd35e-corpus.ts` after `.ts` edits can no longer wipe human reviews. |

---

### 2.4 Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned Change | Upstream (Callers, Inputs, Fixtures, Tests) | Downstream (Validators, Serializers, Gates, Audits) | Lateral (Sibling Docs, SSOT, Prompt Kit, CI) |
| :--- | :--- | :--- | :--- |
| **3-Layer Lineage Wipe Prevention (`review_lineage.ts`, `audit-dnd35e-corpus.ts`, `validate-audit-catalogue.ts`)** | `scripts/audit-dnd35e-corpus.ts`, `scripts/prepare-audit-lanes.ts`, `scripts/validate-audit-catalogue.ts`. | `audit-dnd35e-corpus.ts` fails closed if primitive fingerprints are stale (`--allow-stale-primitives` opt-in); `source-blocked`/`reference-only` rows auto-carry across `.ts` edits when `sourceBlob` & `sourceQuality` are unchanged; runtime-stale rows demote non-destructively to `'legacy-unverified'`; `validate-audit-catalogue.ts` rejects `legacyUnverifiedRows > 0` (unless `--allow-pending`). | Add unit tests for `applyAuditReviewLineage` + closed-gap validation to prevent regressions! |
| **Require Open Gap IDs on `*-primitive-missing` Rows (`domain_entries.ts`)** | `scripts/validate-audit-catalogue.ts` passes `primitiveLedger.openGapIds` into `validateSourceEntry`. | Rejects any `cartridge-primitive-missing` / `console-primitive-missing` row whose cited `primitiveGapIds` are all `closed`. | Directly aligns with reclassifying the `298` unshipped rows → `composition-required` (`0` `cartridge-primitive-missing`, `0` open gaps). |
| **Fix `registry_index.ts` (`Skill:` prefix, `item_enhancements.json`, deterministic aliases)** | `scripts/audit-dnd35e-corpus.ts`, `reverse_gaps.ts`, `campaign_actor_evidence.ts`, `tests/dnd35e/m222d_bestiary_swarm_livestock.test.ts` (imports `buildArtifactIndex` / `findArtifactMatches`). | Updates `gameArtifacts` & `presence` on affected rows in `classes.jsonl`, `spells.jsonl`, `items.jsonl`, `rules.jsonl`; shrinks `reverse-gaps.jsonl` substantially (`skills`, `spells`, `classes`, `items`). | Verify `m222d_bestiary_swarm_livestock.test.ts` stays green; update `REVERSE_GAPS.md` and `VALIDATION.md`. |
| **Promote `5` `partial` Console families in `console-primitives/*.jsonl` + recompute `224` fingerprints + fix `3` `#upsertLinkedServantActor` anchors** | `scripts/merge-console-primitives.ts`, `scripts/recompute-primitive-fingerprints.ts`, `gaps-cartridge.jsonl`. | `224 / 224` primitive families `complete`, `0` stale fingerprints, `0` `auditRegistryAnchors()` diagnostics. | Update `VALIDATION.md`, `RULES_AND_PRIMITIVES.md`, `M218_M220_CATALOGUE_STATUS.md`, `GAP_BACKLOG.md`. |
| **Restore `f18b4e8` lineage + apply Wave 222E promotions (`996` → `verified-implemented`, `298` → `composition-required`, `2` → `reference-only`, `9` `rules` `mechanicFamilies`)** | All `9` `audit/*.jsonl` ledgers + `inventory.json`. | Drops `pending` from `1,566` → `0`; `legacy-unverified: 0`; `cartridge-primitive-missing: 0`; `verified-implemented` grows `163 → 1,159`; `0` deities `verified-implemented`. | Sync `VALIDATION.md`, `RULES_AND_PRIMITIVES.md`, `M218_M220_CATALOGUE_STATUS.md`, `MILESTONES.md`. |
| **Sync `ARCHITECTURE.md`, `DECISIONS.md`, `SSOT_*.md`, `ai-prompt-kit`** | `bun scripts/map-codebase.ts`, `bun run generate:prompt-kit`. | `ssot_parity.ts` + `run-validator.ts` confirm `100%` SSOT & prompt-kit parity; full 8-stage `./verify.sh`. | All architecture freshness invariants restored (`src/systems/downtime_activity.system.ts` added to `ARCHITECTURE.md`). |

---

## 3. Root Cause & Permanent 3-Layer Prevention of Lineage Wipes

Forensic diffing of `f18b4e8` against current disk ledgers proved **100% (`1,481 / 1,481`)** of unintended wipes came from `wipedGlobal` (`wipedFamily = 0`):

| Domain | Kept | `wipedGlobal` (`mechanicFamilies: []`) | `wipedFamily` | `wipedQual` (`stub → complete`) | New `.md` Files |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `spells` | `4,492` | `162` (`source-blocked`) | `0` | `0` | `0` |
| `feats` | `1,964` | `2` (`source-blocked`) | `0` | `0` | `0` |
| `items` | `400` | `5` (`reference-only`) | `0` | `0` | `0` |
| `monsters` | `0` | `902` (`source-blocked`) | `0` | `73` (Wave 222D backfills) | `12` (Wave 222D new) |
| `races` | `12` | `383` (`source-blocked` / `reference-only`) | `0` | `0` | `0` |
| `rules` | `223` | `27` (`18` `source-blocked`/`reference-only` + `9` others) | `0` | `0` | `0` |
| **Total** | **`7,091`** | **`1,481` (100% preventable)** | **`0`** | **`73` (legitimate)** | **`12` (legitimate)** |

### Permanent 3-Layer Fix

1. **Layer 1 — Source-Scoped Carry-Forward (`scripts/audit-dnd35e-corpus/review_lineage.ts`):**
   - For `previous.readiness === 'source-blocked' || previous.readiness === 'reference-only'` where `previous.sourceBlob === current.sourceBlob` and `previous.sourceQuality === current.sourceQuality`, changing a `.ts` file cannot unblock a missing/stub `.md` page or convert a glossary/rule excerpt into a gameplay object. `applyAuditReviewLineage` automatically carries the review forward and stamps `reviewedRuntimeFingerprint = globalRuntimeFingerprint`.
   - Assign real governing `mechanicFamilies` to the `9` non-`source-blocked`/non-`reference-only` `rules` rows that currently have `[]` (`rules:dice`, `rules:roundingfractions`, `rules:thecoremechanic`, `rules:vitalstatistics`, `rules:toolspointbuycalc`, `rules:epicobstacles`, `rules:objects`, `rules:planes`, `rules:treasure`), so **zero** runtime-dependent rows across all `9,485` entries depend on `globalRuntimeFingerprint`.
2. **Layer 2 — Fail-Closed Primitive Staleness Pre-Flight (`scripts/audit-dnd35e-corpus.ts`):**
   - Before modifying any domain ledger, call `detectChangedPrimitiveFamilies()`.
   - If any primitive family fingerprint on disk is stale relative to the live working tree, exit `1` with an actionable error listing the count of stale Console/Cartridge families and the exact refresh commands (`merge-console-primitives.ts`, `recompute-primitive-fingerprints.ts`, `refreshCompletedRowLineage`), overridable only with an explicit `--allow-stale-primitives` flag.
3. **Layer 3 — Non-Destructive Runtime Drift (`review_lineage.ts` + `validate-audit-catalogue.ts`):**
   - When **`sourceBlob`** or **`sourceQuality`** changes (like the `73` backfilled monster `.md` pages), reset to `reviewStatus: 'pending'` / `readiness: 'not-reviewed'` (the source canon itself changed and requires review).
   - When **only** **`reviewedRuntimeFingerprint`** goes stale while `sourceBlob` and `sourceQuality` are unchanged, demote `reviewStatus` to **`'legacy-unverified'`** while **preserving** `readiness`, `mechanicFamilies`, `primitiveGapIds`, `evidence`, `confidence`, and `reviewedSourceBlob` — never destroying prior manual review work.
   - Update `scripts/validate-audit-catalogue.ts` to count `legacyUnverifiedRows` and fail validation whenever `legacyUnverifiedRows > 0` (unless `--allow-pending`), so stale reviews can neither be silently lost nor silently pass validation.

---

## 4. Confirmed Quantitative Breakdown of Wave 222E Promotions & Reclassifications

| Bucket | Count | Target Readiness | Evidence / Guardrail |
| :--- | ---: | :--- | :--- |
| `declared-only` (non-deity: `219` spells, `103` feats, `20` items, `12` classes, `12` races, `14` rules, `10` psionics) | **`390`** | `verified-implemented` | `m222a_declared_*`, `m222a_primitives_skills_conditions`, `m222b_declared_*` |
| `authorable-now` (non-deity, non-snippet: `175` spells, `107` feats, `61` items, `22` classes, `19` psionics, `2` UA race rules) | **`386`** | `verified-implemented` | `m222c_authorable_*`, `m222c2_authorable_*`, `m222c3_*` |
| `cartridge-primitive-missing` shipped (`75` feats, `7` psionics, `3` classes, `3` spells, `2` items) | **`90`** | `verified-implemented` | `m222b_shipped_m220_m221c_parity`, `m222c2_authorable_feats`, `m222c_authorable_psionics` |
| `composition-required` newly authored in Wave 222C-3 (`45` Epic/Luck/Warblade/Incarnum/Sudden/prereq feats) | **`45`** | `verified-implemented` | `m222c3_{base_classes,prestige_classes_epic}`, `m222b_declared_feats` |
| Backfilled `complete` monsters (`73` in-place + `12` new `.md`, `85 / 85` artifact-matched) | **`85`** | `verified-implemented` | `m222d_bestiary_swarm_livestock`, `bestiary_races_templates` |
| **Total Promoted to `verified-implemented`** | **`+996`** | **`163 → 1,159`** | All backed by live-pipeline `tests/dnd35e/` suites |
| Unshipped `cartridge-primitive-missing` (`4` classes, `133` spells, `99` feats, `32` items, `18` psionics, `12` rules — all cited gaps `100%` closed) | **`298`** | **`composition-required`** (`primitiveGapIds: []`) | Confirmed Option A: eliminates `0` open gaps vs. `298` missing contradiction (`cartridge-primitive-missing: 0`) |
| DMG non-item rule excerpts (`items:lightgeneration`, `items:multipledifferentabilities`) | **`2`** | **`reference-only`** | Confirmed: DMG weapon-glow probability & multi-ability pricing rule notes |
| Sparse monster stubs (`902` rows: `28` with live artifacts, `874` without) | **`902`** | **`source-blocked`** (unchanged) | Preserves corpus epistemic honesty until full statblocks are backfilled |
| Deities (`19` `declared-only`, `18` `authorable-now`, `1` `source-blocked`) | **`38`** | **Unchanged (`0` `verified-implemented`)** | Strict publication guardrail; deferred to M223 |

---

## 5. Task-Specific Research Considerations *(Self-Extending Checklist)*

- [x] **T1 — Recovering `1,481` unintentionally wiped rows from `f18b4e8` + permanent 3-layer lineage safeguard:** Verified `100%` were `wipedGlobal`; designed Layers 1–3 (`source-blocked`/`reference-only` source-scoped carry-forward, fail-closed primitive staleness pre-flight, non-destructive `'legacy-unverified'` demotion + validator enforcement) and identified all `9` remaining `rules` rows needing explicit `mechanicFamilies`.
- [x] **T2 — Reclassifying `298` unshipped `cartridge-primitive-missing` rows & enforcing open-gap validation:** Confirmed Option A (`→ composition-required`, `primitiveGapIds: []`, preserving historical closed gap IDs in `evidence`) + extending `domain_entries.ts` so `*-primitive-missing` requires at least one open gap ID.
- [x] **T3 — Fixing `3` `registry_index.ts` defects (`Skill:` colon bug, `item_enhancements.json`, deterministic aliases):** Confirmed exact fix paths (`rulesSkillTitleVariants` on raw `title`, single-file JSON support in `readRegistryObjects`, deterministic aliases for `Jester (base)`, `10` spells, `8` Rings, `4` Metamagic Rods, `Spell Resistance 13–19`). Confirmed `m222d_bestiary_swarm_livestock.test.ts` is the only test importing `registry_index.ts`.
- [x] **T4 — `45` Wave 222C-3 feats, `2` DMG item snippets & zero-deity guardrail:** Confirmed all `45` newly matched feats, confirmed `Light_Generation.md` & `Multiple_Different_Abilities.md` are DMG rules snippets (`→ reference-only`), confirmed `0 / 38` deities promoted.
- [x] **T5 — Anchor hygiene, `5` Console families, docs & `./verify.sh` parity:** Confirmed `3` stale `#upsertLinkedServantActor` anchors in `gaps-cartridge.jsonl`, `5` `partial` Console families ready for `complete` (`224 / 224` total), missing `src/systems/downtime_activity.system.ts` in `docs/ARCHITECTURE.md`, and `Decision 29` summary needed in `docs/DECISIONS.md`.

---

## 6. Gate-1 Ready Status

All Gate-1 decisions are resolved and recorded above:
1. **Wave 222E now** (Task 222.6 next).
2. **Permanent 3-layer lineage wipe prevention** included in Wave 222E.
3. **Unshipped `298` `cartridge-primitive-missing` rows** reclassified to `composition-required` (`cartridge-primitive-missing: 0`) + validator enforces open-gap citations.
4. **`registry_index.ts` fixes + `45` Wave 222C-3 feats + `2` DMG item snippets (`reference-only`) + `0` deities promoted** confirmed.

*Awaiting User confirmation of Pass 2 before writing Phase 2 (`./docs/implementation_plan.md`).*
