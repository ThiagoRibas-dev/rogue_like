# D&D 3.5e Corpus Catalogue Audit — Agent Handoff

Updated at pause on **2026-12-06** after completing 100% first-review (`9,473 / 9,473`), M214–M217 runtime absorption, P3 clause-by-clause re-verification, `feats-m3-4` gap registration, and bidirectional `affectedEntryIds` synchronization.

Read this first, then `docs/dnd35e/corpus/catalogue/AUDIT_CONTRACT.md`, then the tail of `docs/dnd35e/corpus/catalogue/AUDIT_PROGRESS.md` (chronological log, newest entry last).

---

## 1. Objective & Current Status

> Execute the approved D&D 3.5e corpus catalogue audit plan: establish reliable per-entry lineage, build Console/Cartridge primitive registries, perform incremental full-entry reviews across all canonical compendium and rules domains, generate partitioned catalogue coverage and consolidated primitive-gap artifacts, validate counts/links/evidence/readiness, and keep an on-disk progress file current without modifying `docs/implementation_plan.md`.

- **Goal Reference:** `goal-70377d18-a03c-4188-b60d-22938c6bb410` (call `get_goal` if using goal tracking; do not mark complete until W14–W16 pass).
- **Entry Review Status:** **100% Complete** (`9,473 / 9,473` rows reviewed, `0` pending).
- **What Remains:** Only **W15 (gap backlog consolidation & zero-citation review)**, **W14 (shared catalogue markdown integration & residual M212 spot-checks)**, and **W16 (final validation & publication gate)**.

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

### Religious honesty guardrails (still binding)

- Deity `tagAffinities`, favor-tier boons, prayer interventions, apostasy wrath and whisper snippets are **game-authored additions**, not canonical D&D mechanics.
- **No deity row may be `verified-implemented`** (verified `0` currently).
- Religious-class gaps belong on class/spell/feat rows, **not** deity rows.
- Existing families: `console:religion-clergy-rite-eligibility`, `console:religion-consequence-action-coverage`, `console:religion-deity-tenet-source-unification`.

---

## 3. Repository & Runtime State at Handoff

- **Audited Runtime Baseline:** **M217** (`46d35107c`)
- **Global Runtime Fingerprint (`audit/inventory.json`):** `f086a6b17783b6e81ecaa0efe657c3f3bfe86efa4196ee855dfbcacf5441c0ea`
- **JUnit Test Evidence:** `.staging/test-results-m217.xml` (historical `.staging/test-results-m213.xml` must not be cited for new claims).
- **Clean Validator Output (`bun run scripts/validate-audit-catalogue.ts`, exit `0`):**
  ```
  Audit catalogue validated: 9473 domain entries, 9473 unique IDs
  Primitive families: 224     (182 Console + 42 Cartridge)
  Primitive gaps: 269         (118 Console + 151 Cartridge)
  Known primitive fingerprints: 221
  Reverse game-only artifacts: 311
  Campaign actor evidence records: 802
  ```
- **Untracked Scratch Exclusions (do not commit):** `.staging/` untracked scripts/working files, `.dsh-tmp/`, and legacy `docs/dnd35e/corpus/catalogue/audit/.staging/`.

---

## 4. Current Catalogue & Post-P3 Readiness Numbers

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

**Post-P3 Readiness Breakdown (9,473 entries):**

| Readiness | Count |
| --- | ---: |
| `composition-required` | 5,704 |
| `source-blocked` | 2,210 |
| `cartridge-primitive-missing` | 543 |
| `declared-only` | 418 |
| `authorable-now` | 344 |
| `verified-implemented` | 161 |
| `reference-only` | 56 |
| `console-primitive-missing` | 37 |

Guardrails confirmed: `0` pending rows, `0` deity rows `verified-implemented`, `0` `*-primitive-missing` rows with empty `primitiveGapIds`.

---

## 5. Completed Milestones (Do Not Redo)

- **P0 — M214–M217 Absorption:** Updated moved ECS split anchors, added 4 new Console families (`220` -> `224` total), recomputed all family fingerprints + global runtime fingerprint (`f086a6b1...1c0ea`), and refreshed complete ledger rows.
- **P1 — First-Review Completion:** Finished remaining `feats` (`1,966/1,966`) and `spells` Waves 1–20 (`4,654/4,654`) -> `0` pending across all 9 domains.
- **P2/P3 — Clause-by-Clause Re-Verification:**
  - `spells-m3-3`: `27` fixes applied (`spells-p3-m3-3-fixes.jsonl`).
  - `items` (75 triage-flagged): `59` genuine fixes applied (`items-p3-triage75-fixes.jsonl`, `16` false positives cleared).
  - `classes-m3-2`: `122` fixes applied (`classes-p3-m3-2-fixes.jsonl`).
  - `psionics-m3-2`: `120` fixes applied (`psionics-p3-m3-2-fixes.jsonl`).
  - `rules-m3-1`: all `70` rows verified accurate (`0` fabrications); linked `rules:unearthedtaint` -> `cartridge:taint-subsystem` (`rules-p3-gap-links.jsonl`).
- **M212–M217 Religion/Durability Diff Check:** Verified directly via `git diff` that `object_durability_resolver.ts` / `dnd35e_ruleset.ts` only added `ItemLegacyDurabilityProfile` & `resolveLegacySummaryLines`, and `religion.system.ts` / `invariant_enforcement.ts` had only 1-line ECS import splits (zero religion behavior change).
- **`feats-m3-4` 7-Capability Audit & Gap Registration:** Verified 5 of 7 capabilities already covered/N/A; registered the 2 remaining Cartridge gaps (`cartridge:wild-shape-use-feat-expenditure` and `cartridge:attack-take10-and-iterative-gating`) in `audit/gaps-cartridge.jsonl` + `audit/primitives-cartridge.jsonl`, linked via `feats-p3-gap-links.jsonl` (`feats:oakenresilience`, `feats:wolverinesrage`, `feats:weaponsupremacy`).
- **Bidirectional `affectedEntryIds` Sync:** Synchronized `68` Cartridge gaps and `16` Console gaps (`console-gaps-{a,b,c,d,f}.jsonl`, re-merged into `gaps-console.jsonl`) against all 9 domain ledgers.

---

## 6. Remaining Work in Priority Order

### Priority 1 — W15: Gap Consolidation & Zero-Citation Review

- All `269` gaps are synced to the ledgers; **`120` gaps currently have `affectedEntryIds: []`** (`101` Console-internal/architectural gaps + `19` Cartridge gaps).
- Inspect the `19` zero-citation Cartridge gaps (and verify the `101` Console gaps are genuinely Console-internal rather than missed domain citations), checking mounted, leadership, companion, taming, and religious rows before considering any gap obsolete or prunable.
- If any domain rows need gap linkage updates, patch via `scripts/apply-audit-lane-patch.ts`, then re-run `.staging/sync-gap-affected-entries.ts` and `bun run scripts/merge-console-gaps.ts`.
- Consolidate/regenerate `docs/dnd35e/corpus/catalogue/audit/GAP_BACKLOG.md` so all `269` gaps (including newly registered M214–M217 & `feats-m3-4` gaps) are grouped into dependency-ordered implementation batches.

### Priority 2 — W14: Shared Catalogue Integration & Residual M212 Spot-Checks

- Inspect the unexamined M212 surfaces and confirm whether artifact matches for `skills/handle_animal.json`, `skills/ride.json`, `feats/leadership.json` need refreshing:
  - `src/rulesets/dnd35e/skills/attitude_projection.ts`, `exclusivity.ts`
  - `src/systems/dialogue.system.ts`, `physics/chunk_catchup.ts`, `trigger/systemic.ts`, `simulation_cadence.ts`, `death.system.ts`
  - Campaign `stage_tables.json`
- Refresh all shared catalogue markdown docs (currently dated Dec 2) to the final post-P3/W15 counts:
  - `docs/dnd35e/corpus/catalogue/README.md`
  - `docs/dnd35e/corpus/catalogue/GAME_CONTENT.md`
  - `docs/dnd35e/corpus/catalogue/RULES_CORPUS.md`
  - `docs/dnd35e/corpus/catalogue/RULES_AND_PRIMITIVES.md`
  - `docs/dnd35e/corpus/catalogue/CLASSES.md`, `MONSTERS.md`, `SPELLS.md`
  - `docs/dnd35e/corpus/catalogue/audit/VALIDATION.md` (record known canonical source defects: Lendys's empty Favored Weapon cell, dangling race `.html` links, Cocoon page contamination, Blight Fire duplicate description, Create Barrier of Naachtith typos, Brainspider U+FFFD, Animate City attribution, sparse monster stubs, and Waves 19–20 displaced spell texts).

### Priority 3 — W16: Final Validation & Publication Gate

- Run `bun run scripts/validate-audit-catalogue.ts` (must exit `0` with `0` errors).
- Confirm zero broken canonical links, zero unsupported readiness claims, and zero changes to `src/`, `public/`, `tests/`, or `docs/implementation_plan.md`.
- Mark `W14`, `W15`, and `W16` as `Complete` in `docs/dnd35e/corpus/catalogue/AUDIT_PROGRESS.md` and present the final audit summary.

---

## 7. Mechanics, Traps & Key Files

### Review Patch Format & Applier
- Exactly nine fields in order: `entryId`, `mechanicFamilies`, `readiness`, `reviewedSourceBlob`, `reviewedRuntimeFingerprint`, `primitiveGapIds`, `evidence`, `confidence`, `reviewStatus`.
- Apply sequentially via `bun run scripts/apply-audit-lane-patch.ts docs/dnd35e/corpus/catalogue/audit/<domain>.jsonl <patch.jsonl>` (note argument order: ledger first, patch second).

### Registry Durability — Console Partition Rule
- `audit/console-primitives/*.jsonl` → merged via `bun run scripts/merge-console-primitives.ts` into `primitives-console.jsonl`.
- `audit/console-gaps/*.jsonl` → merged via `bun run scripts/merge-console-gaps.ts` into `gaps-console.jsonl`.
- **Never edit the merged Console outputs directly** — merges overwrite them from partitions. Merge primitives **before** merging gaps.
- `primitives-cartridge.jsonl` and `gaps-cartridge.jsonl` are maintained directly.

### Gap & Validator Contract
- Every `affectedFamilies` entry on a gap must have a matching `"<gapId> — <description>"` entry in that family's `missingCapabilities`.
- `existingSpocToExtend` paths and `#symbol` exports must exist on disk.
- `scripts/validate-audit-catalogue.ts` prints only the first `100` errors (`errors.slice(0, 100)`); currently at `0` errors.
- Treat every pre-existing claim skeptically if touching a row: verify canonical source clause-by-clause and runtime behavior/tests before asserting parity.

### Key Files

| Path | Role |
| --- | --- |
| `docs/dnd35e/corpus/catalogue/AUDIT_CONTRACT.md` | Authoritative patch/lineage/evidence/gap contract. |
| `docs/dnd35e/corpus/catalogue/AUDIT_PROGRESS.md` | Workstream tracker & chronological log. **Keep current.** |
| `docs/dnd35e/corpus/catalogue/audit/` | Domain ledgers (`*.jsonl`), registries, `GAP_BACKLOG.md`, `REVERSE_GAPS.md`, `VALIDATION.md`. |
| `docs/dnd35e/corpus/catalogue/audit/console-primitives/` | Console primitive partition sources. |
| `docs/dnd35e/corpus/catalogue/audit/console-gaps/` | Console gap partition sources. |
| `docs/dnd35e/corpus/catalogue/audit/lane-patches/` | Applied lane/P3 patches kept for provenance. |
| `scripts/validate-audit-catalogue.ts` | Main catalogue integrity validator (exit `0`). |
| `scripts/apply-audit-lane-patch.ts` | Nine-field patch applier. |
| `scripts/merge-console-primitives.ts` / `merge-console-gaps.ts` | Console partition merges. |
| `.staging/sync-gap-affected-entries.ts` | Synchronizes `affectedEntryIds` on all gaps from the 9 domain ledgers. |
| `.staging/test-results-m217.xml` | Current M217 JUnit test evidence. |

---

## 8. Immediate Next Actions (First Hour)

1. Run `git log --oneline -3` and `git status -sb`, then inspect the tail of `docs/dnd35e/corpus/catalogue/AUDIT_PROGRESS.md`.
2. Enumerate the `19` zero-citation Cartridge gaps (and spot-check the `101` zero-citation Console gaps) against `feats`/`classes`/`spells`/`items`/`rules` (especially mounted, leadership, companion, taming, and religious rows) and sync if any new links are added.
3. Update `docs/dnd35e/corpus/catalogue/audit/GAP_BACKLOG.md` so all `269` gaps map into dependency-ordered implementation batches (**W15**).
4. Complete the M212 residual surface spot-checks and refresh the shared markdown docs (`README.md`, `GAME_CONTENT.md`, `RULES_CORPUS.md`, `RULES_AND_PRIMITIVES.md`, `CLASSES.md`, `MONSTERS.md`, `SPELLS.md`, `audit/VALIDATION.md`) (**W14**).
5. Run `bun run scripts/validate-audit-catalogue.ts` (`0` errors), mark `W14`–`W16` `Complete` in `AUDIT_PROGRESS.md`, and present the final report (**W16**).
