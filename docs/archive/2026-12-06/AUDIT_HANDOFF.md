# D&D 3.5e Corpus Catalogue Audit — Agent Handoff

Updated on **2026-12-10** after executing the full **M220 catalogue absorption** (the
recommended absorption order in `docs/dnd35e/corpus/catalogue/audit/M218_M220_CATALOGUE_STATUS.md`),
which followed the 2026-12-06 state of 100% first-review, M214–M217 absorption, P3
clause-by-clause re-verification, and W14–W16 publication.

Read this first, then `docs/archive/2026-12-06/AUDIT_CONTRACT.md`, then the tail of
`docs/archive/2026-12-06/AUDIT_PROGRESS.md` (chronological log, newest entry last), then the
standalone execution record `docs/archive/2026-12-06/m220-catalogue-absorption.md`.

---

## 1. Objective & Current Status

> Execute the approved D&D 3.5e corpus catalogue audit plan: establish reliable per-entry lineage, build Console/Cartridge primitive registries, perform incremental full-entry reviews across all canonical compendium and rules domains, generate partitioned catalogue coverage and consolidated primitive-gap artifacts, validate counts/links/evidence/readiness, and keep an on-disk progress file current without modifying `docs/implementation_plan.md`.

- **Entry Review Status:** **100% Complete** (`9,473 / 9,473` rows reviewed, `0` pending).
- **Runtime Baseline:** **M220** (working tree advanced to commit `b5ea44fa1`; M220 catalogue commit `edde89485`).
- **Catalogue state:** M220 absorption complete — primitive registries, gap lifecycle, row
  lineage, reverse artifacts, and all publication snapshots are current with M220.
- **What Remains:** the **M222.5 re-audit** (worklist below), the post-M220 console-family
  reference/test-evidence enrichment for the `19` families owning files touched by the
  non-catalogue console commits, and routine re-verification after future runtime changes.

---

## 2. Hard Constraints — Do Not Violate These

| Constraint | Why |
| --- | --- |
| Never modify `docs/implementation_plan.md` | Explicit user constraint; upstream also edits it. |
| Never commit or push without explicit request | AGENTS.md rule 2; when asked, summarize + propose a commit message and wait for confirmation. |
| Never modify runtime source (`src/`, `public/`, `tests/`) for audit purposes | The audit observes the runtime; it must not change it. All audit output lives in `docs/` + `scripts/`. |
| Canonical readiness must come from actual behavior | Never infer implementation from same-name artifacts, schema fields, tags, registry entries, or runtime `case` branches. |
| No fuzzy/similarity matching as parity evidence | `feats:hurricanebowl` ≠ a different bow feat. |
| No concurrent audit generators | One lane at a time; generators rewrite whole ledgers. |
| Pending rows carry no review lineage | `not-reviewed` rows must have null fingerprint, null source blob, empty evidence/gaps (currently `0` rows). |
| `presence` is a canonical-source relation, never an implementation claim | `reference-only` / `declared-only` rows must not be promoted to `authorable-now` on artifact presence alone (M220 spells review demoted `3` rows for exactly this). |

### Religious honesty guardrails (still binding)

- Deity `tagAffinities`, favor-tier boons, prayer interventions, apostasy wrath and whisper snippets are **game-authored additions**, not canonical D&D mechanics.
- **No deity row may be `verified-implemented`** (verified `0` currently).
- Religious-class gaps belong on class/spell/feat rows, **not** deity rows.
- Existing families: `console:religion-clergy-rite-eligibility`, `console:religion-consequence-action-coverage`, `console:religion-deity-tenet-source-unification`.

---

## 3. Repository & Runtime State at Handoff

- **Audited Runtime Baseline:** **M220**
- **Global Runtime Fingerprint (`audit/inventory.json`):** `00c6ca76a34b1ad9e5dae0f9d2e94c2ea2400182d7bb3c36c7a5c470a39d3c78`
- **Clean Validator Output (`bun run scripts/validate-audit-catalogue.ts`, exit `0`):**
  ```
  Audit catalogue validated: 9473 domain entries, 9473 unique IDs
  Primitive families: 224          (182 Console [177 complete / 5 partial] + 42 Cartridge [7 complete / 35 partial])
  Primitive gaps: 153 total (88 open, 65 closed)
  Known primitive fingerprints: 222
  Reverse game-only artifacts: 311
  Campaign actor evidence records: 802
  ```
- **Live verification:** `bun test` **847 pass / 0 fail / 16,070 expect() calls / 126 files**; `bun x tsc --noEmit`, `bun run lint:arch` (`785` modules, `0` violations) and `bun run lint:deadcode` all exit `0`.
- **Campaign validator (resolved external finding, not catalogue-caused):** at absorption time `bun run scripts/run-validator.ts` reported `1` parity error for `ai-prompt-kit` (`default-campaign/triggers.json` mirror stale after the non-catalogue commit `3e8612264` changed `public/data/campaigns/*/triggers.json` without regenerating the gitignored mirror). The parallel workstream regenerated it via the new `bun run generate:prompt-kit` alias, and the validator now reports **5 campaigns, 0 errors, 0 warnings**.
- **Untracked Scratch Exclusions (do not commit):** `.staging/` working files, `.dsh-tmp/`, and legacy `docs/dnd35e/corpus/catalogue/audit/.staging/`.

---

## 4. Current Catalogue & Post-M220 Readiness Numbers

| Domain | Complete | Total | Pending |
| --- | ---: | ---: | ---: |
| classes | 360 | 360 | 0 |
| deities | 38 | 38 | 0 |
| feats | 1,966 | 1,966 | 0 |
| items | 405 | 405 | 0 |
| monsters | 975 | 975 | 0 |
| psionics | 430 | 430 | 0 |
| races | 395 | 395 | 0 |
| rules | 250 | 250 | 0 |
| spells | 4,654 | 4,654 | 0 |
| **Total** | **9,473** | **9,473** | **0** |

**Post-M220 Readiness Breakdown (9,473 entries)** — counts shift as further absorption
patches land; recompute from the ledgers before citing:

| Readiness | Count |
| --- | ---: |
| `composition-required` | 5,841 |
| `source-blocked` | 2,210 |
| `cartridge-primitive-missing` | 388 |
| `declared-only` | 409 |
| `authorable-now` | 406 |
| `verified-implemented` | 163 |
| `reference-only` | 56 |
| `console-primitive-missing` | 0 |

Guardrails confirmed: `0` pending rows, `0` deity rows `verified-implemented`, `0` `*-primitive-missing` rows with empty `primitiveGapIds`.

---

## 5. Completed Milestones (Do Not Redo)

- **P0/P1/P2/P3, M212–M217, W15/W14/W16** (2026-12-06 state) — see `AUDIT_PROGRESS.md`.
- **M220 Family-Change Digest:** `.staging/m220-family-digest.json` (M220 commit vs parent: `84` changed paths, `69` touched families, `65` gap closures, `68 / 224` stale family fingerprints).
- **M220 Primitive & Registry Merge:** `31` cartridge families updated via spec application; `6` families promoted to `supportStatus: "complete"`; console durability files merged; cartridge fingerprints recomputed; global fingerprint `00c6ca76…39d3c78`; `families-summary.txt` regenerated.
- **M220 Gap Lifecycle:** `gaps-cartridge.jsonl` carries `status` (`88` open / `65` closed-in-M220) with `closedInMilestone`, `closedInBatch`, `closureNote`, batch-mapped `closureEvidence`; `2` gaps registered during row re-review; `cartridge:ride-canonical-task-and-acp-parity` carries a `closureCaveat`.
- **M220 Semantic Row Re-Review:** all `408` rows citing closed gaps re-reviewed across six lanes with nine-field, append-only-evidence patches; `0` promotions to `verified-implemented`; closed citations retained only where the entry's own clause is still unimplemented.
- **M220 Runtime Lineage:** `refreshCompletedRowLineage()` refreshed all completed rows across the `9` domain ledgers + `inventory.json`.
- **M220 Validator Freshness Gate:** `scripts/validate-audit-catalogue/freshness_gate.ts` recomputes the global and every family fingerprint from disk and rejects non-live recorded values.
- **M220 Snapshot Refresh:** `README.md`, `RULES_AND_PRIMITIVES.md`, `GAP_BACKLOG.md`, `REVERSE_GAPS.md`, `VALIDATION.md`, `families-summary.txt`, plus the M220 absorption entry in the archive.

---

## 6. Remaining Work in Priority Order

### Priority 1 — M222.5 re-audit (gap lifecycle closure ledger)

- Re-verify `cartridge:ride-canonical-task-and-acp-parity` against its `closureCaveat`
  (three canonical Ride tasks + uniform ACP parity still unimplemented).
- Promote or re-cite the retained closed-gap citations listed in the M222.5 worklist of
  `m220-catalogue-absorption.md` (rules `41` + `7` + `2`, classes pilot withholdings,
  psionics `75`, spells `animaltrick`, items `10` + `3`).
- Schedule the two newly registered gaps (`cartridge:item-granted-special-attack-execution`,
  `cartridge:ammunition-breakage-lifecycle`) into a `GAP_BACKLOG.md` batch.

### Priority 2 — Post-M220 console-family enrichment (optional)

- The `19` console families owning files changed by commits `3e8612264` / `22d3fd4d1`
  (pacing cooldown, GameEventType wiring, delayed-damage, inventory, movement/displacement,
  trigger/systemic, DebugOverlay) received merged fingerprint refreshes but not
  reference/test-evidence enrichment for those changes. Extend when the next runtime wave
  is absorbed.

### Priority 3 — Routine re-verification after future runtime changes

- Run `bun run scripts/validate-audit-catalogue.ts` (must exit `0` with `0` errors; the
  freshness gate now catches stale registry values).
- Confirm zero broken canonical links, zero unsupported readiness claims, and zero changes
  to `src/`, `public/`, `tests/`, or `docs/implementation_plan.md`.

---

## 7. Mechanics, Traps & Key Files

### Review Patch Format & Applier
- Exactly nine fields in order: `entryId`, `mechanicFamilies`, `readiness`, `reviewedSourceBlob`, `reviewedRuntimeFingerprint`, `primitiveGapIds`, `evidence`, `confidence`, `reviewStatus`.
- Production applier for canonical lane patches: `bun run scripts/apply-audit-lane-patch.ts docs/dnd35e/corpus/catalogue/audit/<domain>.jsonl <patch.jsonl>` (ledger first, patch second).
- M220 absorption applier (kept in `.staging/`, gitignored): `bun .staging/apply-review-patches.ts [--dry] <patch.json>` — validates the nine-field shape, rejects `null` values for preserved fields, rejects `*-primitive-missing` patches with empty gap lists, warns on non-append evidence and added gap IDs, then `bun .staging/refresh-lineage.ts` rewrites row lineage.

### Registry Durability — Console Partition Rule
- `audit/console-primitives/*.jsonl` → merged via `bun run scripts/merge-console-primitives.ts` into `primitives-console.jsonl`.
- `audit/console-gaps/*.jsonl` → merged via `bun run scripts/merge-console-gaps.ts` into `gaps-console.jsonl`.
- **Never edit the merged Console outputs directly** — merges overwrite them from partitions. Merge primitives **before** merging gaps.
- `primitives-cartridge.jsonl` and `gaps-cartridge.jsonl` are maintained directly; cartridge fingerprints are recomputed by `bun run scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl`.

### Gap & Validator Contract
- Every `affectedFamilies` entry on a gap must have a matching `"<gapId> — <description>"` entry in that family's `missingCapabilities`.
- `existingSpocToExtend` paths and `#symbol` exports must exist on disk.
- Gap records: open records carry `status: "open"`; closed records carry `status: "closed"` plus `closedInMilestone`, `closedInBatch`, `closureNote`, `closureEvidence`; `closureCaveat` is tolerated for disputed closures.
- Validator error printing is capped at `100` with an error-category summary printed above it; grep the category summary or the full log for `is stale` when the freshness gate complains.
- Treat every pre-existing claim skeptically if touching a row: verify canonical source clause-by-clause and runtime behavior/tests before asserting parity.

### Key Files

| Path | Role |
| --- | --- |
| `docs/archive/2026-12-06/AUDIT_CONTRACT.md` | Authoritative patch/lineage/evidence/gap contract. |
| `docs/archive/2026-12-06/AUDIT_PROGRESS.md` | Workstream tracker & chronological log. **Keep current.** |
| `docs/archive/2026-12-06/m220-catalogue-absorption.md` | M220 absorption execution record + M222.5 worklist. |
| `docs/dnd35e/corpus/catalogue/audit/M218_M220_CATALOGUE_STATUS.md` | M218–M220 currency review + execution status. |
| `docs/dnd35e/corpus/catalogue/audit/` | Domain ledgers (`*.jsonl`), registries, `GAP_BACKLOG.md`, `REVERSE_GAPS.md`, `VALIDATION.md`. |
| `docs/dnd35e/corpus/catalogue/audit/console-primitives/` | Console primitive partition sources. |
| `docs/dnd35e/corpus/catalogue/audit/console-gaps/` | Console gap partition sources. |
| `docs/dnd35e/corpus/catalogue/audit/lane-patches/` | Applied lane/P3 patches kept for provenance. |
| `scripts/validate-audit-catalogue.ts` + `scripts/validate-audit-catalogue/` | Main catalogue integrity validator (exit `0`) incl. `freshness_gate.ts`. |
| `scripts/apply-audit-lane-patch.ts` | Nine-field patch applier. |
| `scripts/merge-console-primitives.ts` / `merge-console-gaps.ts` | Console partition merges. |
| `.staging/sync-gap-affected-entries.ts` | Synchronizes `affectedEntryIds` on all gaps from the 9 domain ledgers. |
| `.staging/apply-review-patches.ts` / `refresh-lineage.ts` | M220 absorption applier + lineage refresher. |

---

## 8. Immediate Next Actions (First Hour)

1. Run `git log --oneline -3` and `git status -sb`, then inspect the tail of `docs/archive/2026-12-06/AUDIT_PROGRESS.md` and the execution state in `M218_M220_CATALOGUE_STATUS.md`.
2. Recompute the readiness distribution directly from the nine domain ledgers (the table in section 4 is a snapshot, not a generator) before citing counts.
3. Work the M222.5 priorities in section 6, applying any row patches via `apply-audit-lane-patch.ts` and re-running the catalogue validator; expect the freshness gate to stay at `0` stale values.
4. When asked to commit, summarize the working-tree changes and propose a commit message for review; the durable infrastructure (`freshness_gate.ts`, `primitive_records.ts` open-gap counting, the validator category summary) belongs in the catalogue-infrastructure portion of the proposal.