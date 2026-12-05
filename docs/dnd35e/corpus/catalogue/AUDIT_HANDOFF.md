# D&D 3.5e Corpus Catalogue Audit — Agent Handoff

Written at the end of goal round 7 by the outgoing agent. Read this first, then
`docs/dnd35e/corpus/catalogue/AUDIT_CONTRACT.md`, then
`docs/dnd35e/corpus/catalogue/AUDIT_PROGRESS.md` (chronological log, newest entry last).

---

## 1. Objective (unchanged, still active)

> Execute the approved D&D 3.5e corpus catalogue audit plan: establish reliable per-entry lineage, build
> Console/Cartridge primitive registries, perform incremental full-entry reviews across all canonical compendium
> and rules domains in parallel where safe, generate partitioned catalogue coverage and consolidated primitive-gap
> artifacts, validate counts/links/evidence/readiness, and keep an on-disk progress file current without modifying
> `docs/implementation_plan.md`.

Goal id `goal-70377d18-a03c-4188-b60d-22938c6bb410`, revision 13, round 7 of 30, currently **paused/disarmed**.
Call `get_goal` before any goal update. Do not mark complete while entries or final gates remain.

## 2. Hard constraints — do not violate these

| Constraint | Why |
| --- | --- |
| Never modify `docs/implementation_plan.md` | Explicit user constraint; upstream also edits it. |
| Never commit or push without explicit request | AGENTS.md rule 2; when asked, summarize + propose a message and wait for confirmation. |
| Never modify runtime source (`src/`, `public/`, `tests/`) for audit purposes | The audit observes the runtime; it must not change it. All audit output lives in `docs/` + `scripts/`. |
| Canonical readiness must come from actual behavior | Never infer implementation from same-name artifacts, schema fields, tags, registry entries, or runtime `case` branches. |
| No fuzzy/similarity matching as parity evidence | `feats:hurricanebowl` ≠ a different bow feat. |
| No concurrent audit generators | One lane at a time; generators rewrite whole ledgers. |
| Pending rows carry no review lineage | `not-reviewed` rows must have null fingerprint, null source blob, empty evidence/gaps. |

### Religious honesty guardrails (still binding)

- Deity `tagAffinities`, favor-tier boons, prayer interventions, apostasy wrath and whisper snippets are
  **game-authored additions**, not canonical D&D mechanics.
- **No deity row may be `verified-implemented`.**
- Religious-class gaps belong on class/spell/feat rows, **not** deity rows.
- Existing families: `console:religion-clergy-rite-eligibility`,
  `console:religion-consequence-action-coverage`, `console:religion-deity-tenet-source-unification`.

## 3. Repository state at handoff

```
HEAD:   d8257ee8d docs(audit): checkpoint D&D 3.5e corpus catalogue and primitive gap audit
parent: 46d35107c feat(editor): implement Milestone 217 Campaign Editor UX overhaul
branch: main, ahead of origin/main by 1 (commit NOT pushed)
untracked: .staging/ (scratch: lane inputs, JUnit XML, digests), .dsh-tmp/
```

`d8257ee8d` contains 136 files / 22,492 insertions — audit docs and scripts only, no runtime source.

### Audited runtime baseline vs. current HEAD

- The catalogue was last validated clean against **M213** (`1e3df6835`).
- Current HEAD is **M217** (`46d35107c`). The range `1e3df6835..46d35107c` contains:
  `46a2a7cbe` M214 settlement demographics · `e54d69cc8` M214 audit remediations ·
  `67374284e` M215 population bridge · `578152ffb` M215 cohort bridge/showcase ·
  `0043eb318` M216 editor metadata + mod manifests · `ccd599883` docs · `46d35107c` M217 editor UX.
- **The canonical D&D 3.5e corpus source files did not change in that range.** `reviewedSourceBlob` values stay
  valid. Runtime lineage is stale until absorption completes.
- Baseline test run at new HEAD: **730 pass / 4 fail / 14,667 assertions / 105 files** in 88.5s
  (`bun test --parallel --no-isolate`). All 4 failures are **timeouts under parallel load**, not assertion
  failures:
  - `Phase 26 (M118 & M119): Console Slot/Modal Host API... > registers D&D 3.5e UI Adapter into Console
    Cartridge UI Registry and manages LIFO CartridgeModals`
  - `Edge Transition Indicators & Cellular/DLA Border Portal Placement > cellular maps place cardinal
    placementSide portals near their respective map edges with separation across 10 seeds`
  - `Phase 54 / Milestone 205: Procedural Dialogue Hub... > 1. Unified executeSocialAction SPOC: gift tag
    affinity matching, encounter momentum gating, URR patience depletion & hourly recovery`
  - `SSOT Responsibility Registries Parity > validateSsotRegistries returns 0 errors on current codebase`
- JUnit: `.staging/test-results-m217.xml` (M213's `.staging/test-results-m213.xml` is now **historical** — never
  cite it for new runtime claims).

## 4. Current catalogue numbers

| Domain | Complete | Total | Pending |
| --- | --- | --- | --- |
| classes | 360 | 360 | 0 |
| deities | 38 | 38 | 0 |
| feats | 1,700 | 1,966 | **266** |
| items | 405 | 405 | 0 |
| monsters | 975 | 975 | 0 |
| psionics | 430 | 430 | 0 |
| races | 395 | 395 | 0 |
| rules | 250 | 250 | 0 |
| spells | 819 | 4,654 | **3,835** |
| **Total** | **5,372** | **9,473** | **4,101** |

Registries: **220 families** (178 Console `primitives-console.jsonl` + 42 Cartridge `primitives-cartridge.jsonl`),
**267 gaps** (118 Console `gaps-console.jsonl` + 149 Cartridge `gaps-cartridge.jsonl`), 311 reverse game-only
artifacts, 802 campaign actor evidence records.

Global runtime fingerprint currently recorded in `audit/inventory.json`:
`35bcf002067311aea196cea11fe3f8a54f2b3afe1d0170b655e53fe0642baae5` — **M213-era, needs recompute**.

Last clean validator output (M213 baseline):

```
Audit catalogue validated: 9473 domain entries, 9473 unique IDs
Primitive families: 220
Primitive gaps: 267
Known primitive fingerprints: 217
Reverse game-only artifacts: 311
Campaign actor evidence records: 802
```

## 5. What is unfinished, in priority order

### P0 — Absorb M214–M217 (blocking everything else)

A background analysis agent was launched to write `.staging/m214-m217-family-change-digest.md` and **failed
before producing it**. That analysis must be redone. It must establish, from the actual code (not commit
titles):

1. Which SPOC anchors moved. `src/core/ecs.ts` was **deleted** and split into
   `src/core/ecs/ecs_spatial.ts`, `ecs_display.ts`, `ecs_ownership.ts`, `ecs_chunk_storage.ts`,
   `ecs_world_relocation.ts`, `ecs_world_removal.ts`, `ecs_world_traversal.ts`, `ecs_world_limbo.ts`;
   `ecs_core.ts`, `ecs_lifecycle.ts` and `ecs_world_storage.ts` shrank substantially.
   `src/systems/social/social_graph.system.ts` lost ~183 lines; `src/systems/rivalry/query.ts` lost ~156.
2. New surfaces: `src/systems/macro/macro_demographics.ts` (+638), `src/systems/macro/settlement_registry.ts`
   (+276), `src/systems/macro/population_bridge.ts`, `cohort_demotion_helpers.ts`,
   `cohort_identity_synth.ts`, `src/types/campaign/settlement_demographics.ts`, `src/utils/dice.ts`,
   `src/editor/campaign_validator.ts`, `src/editor/reference_index.ts` (M216), editor UX (M217).
3. New test titles in `tests/core/ecs_world_storage.test.ts` (752 lines) and
   `tests/world/settlement_demographics_cohorts.test.ts` (402 lines) — including the
   `Phase 59 M214: Settlement Categories, Demographic Profiles, Trade Caps & Wild Ecology >` suite.
4. Which registered gaps appear closed (check code + both gap ledgers before naming a gap ID).
5. Whether any genuinely new primitive family deserves registration.

Then execute, **in this order**:

```
1. edit audit/console-primitives/*.jsonl + audit/console-gaps/*.jsonl  (partition sources only!)
2. bun run scripts/merge-console-primitives.ts
3. bun run scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-console.jsonl
   bun run scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl
4. bun run scripts/merge-console-gaps.ts
5. update the global runtime fingerprint in audit/inventory.json
6. refresh complete rows (skip pending rows) + rebuild/normalize lane inputs
7. exact prose-aware family/gap reconciliation
8. bun run scripts/validate-audit-catalogue.ts  → must be zero errors
```

### P1 — Resume first-review lanes

83 lanes / 4,101 rows remain. Lane index: `.staging/lanes/first-review-index.json` (87 sub-lanes of ≤50 rows:
10 feat lanes, 77 spell lanes). Protocol: `.staging/lanes/FIRST_REVIEW_BRIEF.md` (must be updated to point at
`.staging/test-results-m217.xml`).

- Feats: `feats-f02-01` .. `feats-f02-04`, `feats-f03-01` .. `feats-f03-02`.
- Spells: `spells-f01-01`..`04` through `spells-f19-01`..`04`, plus `spells-f20-01`.
- The `feats-f02-01` foreground attempt **failed and wrote no patch**; those rows are still unreviewed.
- **Execution mode that works:** foreground, one 50-row lane at a time, agent flushes every 10 rows.
  Parallel background launches repeatedly failed silently. A solo background lane did once succeed — unreliable.
- Lane inputs must be rebuilt/normalized to the new fingerprints **before** running (inputs carry
  `newFingerprint`, which is currently the M213 value).

### P2 — Wave-3 inputs to rebase and run

`.staging/lanes/classes-m3-2.input.jsonl` (160), `rules-m3-1` (70), `psionics-m3-2` (213), `spells-m3-3` (79).
Refreshed to M213 once; they need re-normalization after the fingerprint recompute.

### P3 — Register still-unregistered capabilities (from `feats-m3-4`)

- feat-granted tactical-maneuver conditional riders
- divination/scrying-attempt awareness event hook
- feat-carried in-flight projectile attack-roll alteration
- feat-carried area widening with its own cost/limit
- incoming-effect-tag-scoped save modifiers
- wild-shape-use expenditure hook
- treat-d20-as-10 and iterative full-attack gating

### P4 — Final gap-linkage pass

Mounted, leadership, companion, taming and religious rows. Earlier mechanical `affectedEntryIds` reconciliation
may have discarded valid curated-but-uncited IDs — re-check before removing anything.

### P5 — Remaining integrity work

- Clause-by-clause verification of previously reviewed windows; **75 item rows** remain flagged for manual
  verification.
- Inspect unexamined M212 surfaces: `skills/attitude_projection.ts`, `skills/exclusivity.ts`,
  `systems/dialogue.system.ts`, `systems/physics/chunk_catchup.ts`, `systems/trigger/systemic.ts`,
  `systems/simulation_cadence.ts`, `systems/death.system.ts`, and the incomplete campaign `stage_tables.json`.
- Inspect M213 **religion** impact rather than assuming it is unchanged.
- Regenerate artifact matches for `skills/handle_animal.json`, `skills/ride.json`, `feats/leadership.json` only
  after lineage stabilizes.
- Record newly found source defects in `audit/VALIDATION.md` (mojibake/corruption cases already known:
  Lendys's empty Favored Weapon cell, dangling race `.html` links, Cocoon page contamination, Blight Fire
  duplicate description, Create Barrier of Naachtith typos, Brainspider U+FFFD, Animate City attribution).
- Refresh shared docs near publication: `README.md`, `GAME_CONTENT.md`, `RULES_CORPUS.md`,
  `RULES_AND_PRIMITIVES.md`, `CLASSES.md`, `SPELLS.md`, `MONSTERS.md`, domain matrices, `VALIDATION.md`,
  `GAP_BACKLOG.md`.
- Final W16 validation + regression + build + format + typecheck + lint/deadcode + parity gates.

## 6. Mechanics you must get right

### Review patch format

Exactly nine fields, **in this order**, one JSON object per row:
`entryId`, `mechanicFamilies`, `readiness`, `reviewedSourceBlob`, `reviewedRuntimeFingerprint`,
`primitiveGapIds`, `evidence`, `confidence`, `reviewStatus`.

- `reviewedSourceBlob` = input row's `sourceBlob`; `reviewedRuntimeFingerprint` = input row's `newFingerprint`.
- `reviewStatus` = `complete`. `confidence` ∈ `high`/`medium`/`low`.
- `mechanicFamilies` must use **only registered family IDs** from the two primitive registries.
- `primitiveGapIds` ⊂ registered gap IDs (both ledgers). Never invent an ID — report the missing capability in
  the lane's final message instead.
- Append to prior evidence; never overwrite.

Apply with `bun run scripts/apply-audit-lane-patch.ts <patch.jsonl> <domain>`. It enforces matching source blobs
and forbids duplicate IDs, and writes only the nine review fields.

### Readiness vocabulary

`not-reviewed` · `verified-implemented` · `declared-only` · `authorable-now` · `composition-required` ·
`cartridge-primitive-missing` · `console-primitive-missing` · `source-blocked` · `reference-only`

`verified-implemented` requires **all three**: an exact/alias artifact, a named canonical runtime entry point,
and a live-pipeline test reference `path::exact test title`.

### Fingerprints

- Family fingerprint: SHA-256 over sorted governing `.ts/.tsx/.json` files named by the family's `spoc` +
  `schemas`, falling back to `runtimeEntryPoints`; hash covers path + NUL + bytes + NUL; prefixed `sha256:`.
- Global fingerprint: SHA-256 over sorted `.ts` files under `src/core`, `src/systems`, `src/rulesets/dnd35e`,
  `src/types`, `src/constants` (437 files at M213).
- A row's `reviewedRuntimeFingerprint` is the sorted, comma-joined list of its families' current fingerprints,
  or the global fingerprint when the row has no families. **Every listed fingerprint must currently be live**
  (a family fingerprint or the global one) or the validator fails with
  `complete rows must cite a live runtime fingerprint`.
- When a family's fingerprint changes, refresh every complete row citing it. **Never stamp pending rows.**

### Gap contract

- `affectedFamilies` must be non-empty and equal the families that declare the gap.
- Family `missingCapabilities` uses prose form: `"<gapId> — <description>"`. Gap-ID reconciliation must strip
  the prose suffix before comparing.
- `tier` ∈ `console` | `cartridge`; `saveCompatibilityImpact` ∈ `none|additive|breaking|unknown`;
  `uiEditorImpact` ∈ `none|optional|required|unknown`.
- `existingSpocToExtend` paths must exist on disk. Known-good examples:
  `src/rulesets/dnd35e/semantic_tags.ts` (+ `src/types/ruleset.types.ts`) for terrain/vessel context,
  `src/rulesets/dnd35e/action_economy.ts` (NOT `.../combat/action_economy.ts`),
  `src/rulesets/dnd35e/modifiers/dynamic_formulas.ts` (NOT `.../magic/dynamic_formulas.ts`).

### Registry durability — the single most common trap

- `audit/console-primitives/*.jsonl` → merged by `merge-console-primitives.ts` into `primitives-console.jsonl`.
- `audit/console-gaps/*.jsonl` → merged by `merge-console-gaps.ts` into `gaps-console.jsonl`.
- **Direct edits to the merged outputs are silently destroyed by the next merge.** Always edit partitions.
- `gaps-cartridge.jsonl` and `primitives-cartridge.jsonl` are hand-maintained and durable.
- Merge primitives **before** merging gaps; the gap merge reads the merged primitive registry.

### Validator gotchas

- The validator prints only the **first 100 errors** (`errors.slice(0, 100)`) — not a complete breakdown.
  To enumerate everything, copy the validator temporarily and remove the cap.
- JUnit citations must be HTML-unescaped and compared exactly, accounting for ` — `, ` – `, ` - ` and
  apostrophe variants.

## 7. Integrity repairs already applied (do not redo, do not regress)

- Removed bogus `src/core/ecs.ts` governing refs from `console:ecs-core-store` and
  `console:entity-spawn-lifecycle` (the file is now genuinely deleted upstream — re-check every family that
  referenced it).
- Remapped **63 lane-invented family citations** across 50 feat rows to registered families
  (e.g. `magic:metamagic` → `magic:metamagic-concentration-dispel`, `divine:turning-channel` →
  `divine:turning-domain-powers`, `movement:*` → `spatial:movement-reach`, `conditions:*` →
  `combat:conditions`). Zero orphan citations remain. **Lanes still invent family IDs — check every patch
  before applying.**
- Restored **266 pending feat rows** that an integrator had accidentally stamped with lineage.
- Re-added `console:terrain-surface-layer-tags` and `console:vessel-location-context-tags` through
  `audit/console-gaps/console-gaps-f.jsonl` after the merge dropped them.
- Filled empty `mechanicFamilies` on 56 completed feat rows.

## 8. Evidence discipline — the recurring failure mode

Earlier waves found **fabricated evidence** in the feats ledger, systematically rather than in one place: notes
describing options that were not on the row's own canonical page. Rows also described different options from
their page. Treat every pre-existing claim as unverified:

1. Read the canonical page named by `sourcePath` clause by clause. Record what is actually on it.
2. Then check the runtime. Then decide readiness.
3. Only then record gaps.
4. A matching `sourceBlob` validates the page **version**, not the truth of previously recorded evidence.
5. Never assert a mechanic you did not read on the page or in the runtime.

## 9. Key files

| Path | Role |
| --- | --- |
| `docs/dnd35e/corpus/catalogue/AUDIT_CONTRACT.md` | Authoritative patch/lineage/evidence/gap rules. Read first. |
| `docs/dnd35e/corpus/catalogue/AUDIT_PROGRESS.md` | Chronological log; newest entry last. **Keep current.** |
| `docs/dnd35e/corpus/catalogue/AUDIT_RESEARCH.md` | Research notes. |
| `docs/dnd35e/corpus/catalogue/audit/` | Ledgers, registries, `GAP_BACKLOG.md`, `REVERSE_GAPS.md`, `VALIDATION.md`. |
| `docs/dnd35e/corpus/catalogue/audit/console-primitives/` | **Partition source** — edit here, not the merged file. |
| `docs/dnd35e/corpus/catalogue/audit/console-gaps/` | **Partition source** — edit here, not the merged file. |
| `docs/dnd35e/corpus/catalogue/audit/lane-patches/` | Applied historical patches; keep for provenance. |
| `scripts/audit-dnd35e-corpus/` | Inventory, lineage normalization, registry index, reverse gaps, actor evidence. |
| `scripts/validate-audit-catalogue/` | Validator modules. |
| `scripts/apply-audit-lane-patch.ts` | Lane patch applier (nine-field, source-blob checked). |
| `scripts/merge-console-primitives.ts` / `merge-console-gaps.ts` | Partition → merged registry merges. |
| `scripts/recompute-primitive-fingerprints.ts` | Family fingerprint recompute (takes a ledger path). |
| `.staging/lanes/FIRST_REVIEW_BRIEF.md` | First-review protocol. **Update the JUnit path to m217.** |
| `.staging/lanes/first-review-index.json` | 87 sub-lanes of ≤50 rows. |
| `.staging/m212-family-change-digest.md`, `.staging/m213-family-change-digest.md` | Verified prior change tables. |
| `.staging/AUDIT_SESSION_SCRATCHPAD.md` | Outgoing agent's working notes. |
| `.staging/test-results-m217.xml` | Current JUnit evidence. |

## 10. Immediate next actions (first hour for the incoming agent)

1. `git log --oneline -3` and `git status -sb` — confirm `d8257ee8d` is HEAD and nothing is dirty except
   `.staging/` and `.dsh-tmp/`.
2. Read `AUDIT_CONTRACT.md` §evidence/§readiness/§gap semantics, then the last two entries of
   `AUDIT_PROGRESS.md`.
3. Re-run the M214–M217 analysis that failed, and write `.staging/m214-m217-family-change-digest.md`.
   Foreground, self-contained; report moved SPOCs, new surfaces, new test titles, closable gaps, candidate
   new families, and rows/families needing semantic re-review.
4. Sweep **both** primitive registries and **both** gap ledgers for SPOC paths that no longer exist or no
   longer export the anchored symbol (the ECS split moved a lot). Fix in partition sources.
5. Recompute family fingerprints (both registries), merge, update the global fingerprint, refresh complete
   rows, rebuild lane inputs, reconcile, and validate to **zero errors**.
6. Only then relaunch `feats-f02-01` in the foreground.
7. Append a dated section to `AUDIT_PROGRESS.md` after each meaningful step.

## 11. Communication expectations

- Keep `AUDIT_PROGRESS.md` current as you go — it is the durable record; chat context is not.
- Report per-lane: rows patched, readiness distribution, evidence corrections with canonical citations,
  readiness changes, and every genuinely missing capability not covered by a registered gap.
- State plainly when the catalogue is **not** synchronized (e.g. fingerprints stale) rather than implying
  validation passed.
