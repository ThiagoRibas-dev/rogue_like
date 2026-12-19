# M218–M220 Catalogue Currency Review

> **Wave 222E (Task 222.5) Absorption Closure:** The M218–M220 currency backlog documented below is **fully absorbed**. All `224 / 224` primitive families (`182` Console + `42` Cartridge) are `complete` with live fingerprints, `0` open gaps remain, all `9,485 / 9,485` domain rows are `complete` (`0` pending, `0` `legacy-unverified`, `1,159` `verified-implemented`, `0` deities `verified-implemented`), and 3-layer lineage wipe prevention guards future runs. See [`VALIDATION.md`](VALIDATION.md) for current metrics.

Reviewed HEAD: `edde89485` (`fix(lint): enforce prerequisite validator exhaustiveness and modularize M220 files`).

## Verdict

**The canonical content inventory is current, but the runtime catalogue is not fully current with M220.**

- **M218:** complete. All `9,473 / 9,473` canonical entries remain reviewed with `0` pending and unique IDs.
- **M219:** correctly synchronized at the M219 commit. The recorded global fingerprint exactly matches an independent reconstruction from commit `6b8aee217`.
- **M220:** implementations and live tests exist and pass, and `GAP_BACKLOG.md` records the `65` Cartridge gap closures. The machine-readable ledgers, family registry, row readiness/gap citations, reverse-artifact mapping, and publication snapshots were **not** absorbed. They still describe the M219 runtime.

This is partly an explicit deferral, not an accidental claim that the work was finished. `GAP_BACKLOG.md` line 6 says all `151` Cartridge gap IDs are intentionally retained until Milestone 222.5 re-audits and promotes citing rows. That makes the current ledger a documented **M219 snapshot with an M220-aware backlog**, not a current parity catalogue.

## Evidence summary

| Check | Result |
| --- | --- |
| Canonical compendium/rules changes since pre-M218 | **None**; source blobs and canonical inventory remain valid |
| Domain review status | `9,473 / 9,473` complete; `0` pending |
| Catalogue validator | Passes: `9,473` entries, `224` families, `151` registered gap records |
| M219 global fingerprint | `368b9fca…5701`, independently reproduced from `6b8aee217` over `461` runtime files |
| Current global fingerprint | `7006dc87…8b5f`, independently computed over `492` runtime files |
| Recorded global fingerprint | Still `368b9fca…5701`: **stale** |
| Family fingerprints | **68 / 224 stale** (`40` Console + `28` Cartridge) |
| Domain rows with stale runtime lineage | **7,732 / 9,473** |
| Rows citing the old global fingerprint | **1,554** |
| Current full test run | **843 pass / 0 fail / 16,036 assertions / 125 files** |
| M220 test citations in primitive registries | **0** |

Current JUnit evidence: `.staging/test-results-m220-review.xml`.

## 1. Runtime lineage is stale

`audit/inventory.json` still contains the M219 fingerprint. Independently recomputing every family's governing-file fingerprint found:

- `40` stale Console families.
- `28` stale Cartridge families.
- `66` recorded fingerprint values no longer occur in the current family set; `66` new values are absent from the registry.
- `7,732` domain rows no longer match the fingerprint derived from their declared `mechanicFamilies` (or the current global fingerprint for family-less rows).

Affected rows by domain:

| Domain | Rows with stale lineage | Domain total |
| --- | ---: | ---: |
| classes | 360 | 360 |
| spells | 3,292 | 4,654 |
| feats | 1,788 | 1,966 |
| items | 288 | 405 |
| monsters | 975 | 975 |
| psionics | 379 | 430 |
| races | 395 | 395 |
| deities | 38 | 38 |
| rules | 217 | 250 |
| **Total** | **7,732** | **9,473** |

A stale fingerprint does **not** prove that a row's readiness or mechanic is wrong. It means the row requires lineage refresh and, where its governing behavior changed, semantic re-review.

### Why the validator still passes

The validator checks that each cited fingerprint is either the global value in `inventory.json` or a value recorded in a primitive-family record. It does not independently recompute those values against the current runtime. Consequently, a stale registry and stale rows can agree with each other and produce a green result.

**Required tooling improvement:** add a freshness gate that recomputes family fingerprints and the global fingerprint, then compares each complete row with its derived lineage. Otherwise future milestone absorption can silently drift again.

## 2. M220's 65 closed gaps are not reflected in row readiness/citations

The exact `65` IDs come from `GAP_BACKLOG.md` Batches 1 (`15`), 2 (`16`), and 10 (`34`). All `65` remain in `gaps-cartridge.jsonl`, as the backlog explicitly says they should until M222.5. The gap records themselves have no open/closed status or closure evidence, so machine consumers cannot distinguish the `86` open gaps from the `65` retained closed records.

Current row impact:

- **408** rows cite at least one M220-closed gap.
- Their readiness distribution is `225` `cartridge-primitive-missing`, `166` `composition-required`, and `17` `declared-only`.
- **205** `cartridge-primitive-missing` rows cite **only** M220-closed gaps. These are the highest-priority re-review candidates; they must not remain blocked solely by capabilities now declared implemented.
- **20** `cartridge-primitive-missing` rows cite a mixture of closed and still-open gaps. Their gap lists and evidence need reconciliation, but their blocked readiness may remain valid.

Directly affected rows by domain:

| Domain | Rows citing closed gaps | Blocked only by closed gaps | Mixed closed + open blockers |
| --- | ---: | ---: | ---: |
| classes | 21 | 6 | 1 |
| spells | 88 | 47 | 9 |
| feats | 161 | 120 | 9 |
| items | 17 | 14 | 0 |
| psionics | 75 | 7 | 1 |
| rules | 46 | 11 | 0 |
| **Total** | **408** | **205** | **20** |

These counts are the direct closed-gap citation set, not a guarantee that only these rows need semantic review. New M220 artifact/pipeline coverage can affect additional rows.

No readiness should be promoted mechanically. Each candidate still needs its canonical clauses checked against the current implementation and exact live test evidence.

## 3. Primitive-family records have not absorbed M220

- **28** `partial` families still declare at least one M220-closed gap in `missingCapabilities`.
- Six of those families have no remaining declared open gap and are candidates for `supportStatus: complete` after code/test verification:
  - `combat:full-attack-routines`
  - `combat:special-attacks-breath`
  - `magic:spell-aoe`
  - `skills:handle-animal-training`
  - `skills:leadership-and-command-authority`
  - `skills:ride-and-mount-handling`
- The other 22 still declare at least one genuinely open gap and may remain partial after reconciliation.
- No primitive-family `testEvidence` entry cites either M220 test suite. The suites and passing tests exist, but the registry has not captured them.

### New runtime modules absent from every family record

M220 added **31** runtime `.ts` files after the M219 sync; **none** is named by any primitive family's SPOC, schema, or runtime-entry-point references:

- Builder: 4 files (`builder_ecl.ts`, `builder_levelup_commit_helpers.ts`, `builder_levelup_record.ts`, `builder_types.ts`).
- Cartridge adapters: 3 files (`dnd35e_damage_processor.ts`, `dnd35e_melee_helpers.ts`, `dnd35e_ranged_adapter.ts`).
- Combat/riders: 8 files (`combat_exchange_roll_phase.ts`, `declarative_strike_riders.ts`, `floor_hazard_item_utils.ts`, `strike_declarative_rider_apply.ts`, `strike_on_hit_damage.ts`, `strike_on_hit_effects.ts`, `weapon_coating_on_hit.ts`, `weapon_coating_resolver.ts`).
- Companions/Leadership/Ride: 10 files under `src/rulesets/dnd35e/companions/`.
- Progression ledger: 2 files (`ledger_companion_and_mods.ts`, `ledger_history_accumulator.ts`).
- Console status decomposition: 4 files under `src/systems/status/`.

These should be mapped into the appropriate existing families as governing files/SPOCs; they do not imply 31 new primitive families. Another **12** modified M220 runtime paths are also absent from every family record and need the same ownership check.

### New Tier-3 artifacts absent from the catalogue

The following M220 registries are absent from all domain `gameArtifacts`, all primitive-family references, and `reverse-gaps.jsonl`:

- `public/data/rulesets/dnd35e/command_authority.json`
- `public/data/rulesets/dnd35e/familiars.json`
- `public/data/rulesets/dnd35e/leadership.json`

Their canonical/game-authored classification and their effect on relevant class/feat/rule rows need review. The current reverse-artifact total (`311`) is therefore still an M219 snapshot, not proof that the new files are uncovered game-only content.

## 4. Documentation drift

### M220-aware

- `audit/GAP_BACKLOG.md`: correctly states **86 open Cartridge gaps**, with 65 retained-but-closed records, and explicitly defers row promotion to M222.5.

### Still M219-era

- `catalogue/README.md`: declares the M219 baseline and says **151 open** Cartridge gaps rather than 86 open + 65 retained closed.
- `catalogue/RULES_AND_PRIMITIVES.md`: also says **151 open** gaps.
- `audit/VALIDATION.md`: explicitly M219; records the old global fingerprint, **151 open** gaps, and **836 pass / 123 files**. Current verified status is **843 pass / 125 files**.
- `audit/inventory.json`: M219 global fingerprint.
- All nine domain ledgers and both primitive registries: no M220 absorption.
- The original progress log was archived at M218 as `docs/archive/2026-12-06/AUDIT_PROGRESS.md`; there is no live M220 absorption entry.

### Milestone text is not a safe SPOC source

Several M220 task descriptions name pre-remediation symbols that are not present in current source. Examples:

- `resolveDnD35TacticalActionCost` / `executeDnD35TacticalAction` vs. current `executeDnD35eCanonicalAction`.
- `resolveDnD35RangedAttack` vs. current `resolveDnD35eRangedAttack` in `cartridge/dnd35e_ranged_adapter.ts`.
- `resolveShareSpellCastOnCompanions` vs. current `mirrorSpellOrEffectAcrossCompanionBond`.

Use current source exports and exact test titles during absorption; do not copy these names from `MILESTONES.md` into registry anchors.

## 5. What is healthy and should not be reopened blindly

- Canonical sources did not change; there is no source-inventory rebuild emergency.
- All entries remain reviewed and schema-valid.
- M219's global fingerprint exactly matches its commit, supporting the claim that the M219 synchronization was real.
- M219 Console closure remains represented as `0` Console gap records and `0` `console-primitive-missing` rows.
- M220 implementation modules and both live test suites exist.
- The full current suite passes: **843 / 843 tests** across **125 files**.
- The backlog's remaining **86** Cartridge gaps agree with Milestone 221's scope.

A fingerprint refresh alone is insufficient: it would make the ledger look current without reviewing M220 semantics. Conversely, the stale lineage does not justify reverting M220 gap closures or reopening all entries.

## Recommended absorption order

1. **Build an M220 family-change digest from current code**, not milestone prose. Map the 31 new modules and 12 unreferenced modified paths to owning families; classify the three new Tier-3 registries.
2. **Update primitive-family records** (Console changes in partition sources): SPOCs, schemas, runtime entry points, exact M220 test evidence, known limits, `missingCapabilities`, and support status. Do not automatically mark the six candidate families complete without verification.
3. **Recompute both family registries and the global fingerprint**, then merge Console primitives/gaps in the established order.
4. **Semantically re-review affected entries**, starting with the 205 rows blocked only by closed gaps and the 20 mixed-blocker rows; then process the other 183 rows citing closed gaps and any newly artifact-backed rows. Preserve prior evidence and append M220 findings.
5. **Refresh runtime lineage** for all affected complete rows after semantic reviews; do not perform a blanket readiness rewrite.
6. **Reconcile gap lifecycle and reverse artifacts.** Either add explicit closed status/closure evidence to retained gap records or archive closed records into a durable history registry while keeping the open registry unambiguous.
7. **Refresh published snapshots**: `README.md`, `RULES_AND_PRIMITIVES.md`, `VALIDATION.md`, domain matrices, `REVERSE_GAPS.md`, and a new progress/absorption entry.
8. **Add a validator freshness gate**, then run catalogue validation, the campaign validator, typecheck/lint/deadcode/architecture checks, and the full test suite.

M222.5 already schedules the broader promotion pass. If that deferral is retained, the catalogue should continue to be labeled explicitly as an **M219 runtime snapshot**, and the human-facing "151 open" statements should still be corrected now to avoid misleading M221 planning.

## Execution status (2026-12-10)

The recommended absorption order above has now been executed in full; the standalone
execution record is [`docs/archive/2026-12-06/m220-catalogue-absorption.md`](../../../../archive/2026-12-06/m220-catalogue-absorption.md).

| Step | Outcome |
| :--- | :--- |
| 1. Family-change digest | `.staging/m220-family-digest.json` — `84` changed paths, `69` touched families, `65` closures, `68 / 224` stale fingerprints |
| 2. Primitive-family records | `31` cartridge families updated; `6` promoted to `complete` (`177` complete / `5` partial Console; `7` complete / `35` partial Cartridge) |
| 3. Registries + global fingerprint | Cartridge refreshed, console re-merged, global fingerprint `sha256:00c6ca76…39d3c78` |
| 4. Gap reconciliation + reverse artifacts | `88` open + `65` closed records carry explicit lifecycle fields; `2` gaps registered during re-review; `REVERSE_GAPS.md` notes the `3` reviewed Tier-3 artifacts (`311` artifacts unchanged) |
| 5. Semantically re-review `408` rows | `46` rules + `21` classes + `75` psionics + `17` items + `88` spells + `161` feats re-reviewed; `0` promotions to `verified-implemented`; closed citations retained only where the entry's own clause is still unimplemented |
| 6. Runtime lineage | `refreshCompletedRowLineage()` refreshed all completed rows; `0` stale |
| 7. Snapshots | `README.md`, `RULES_AND_PRIMITIVES.md`, `GAP_BACKLOG.md`, `REVERSE_GAPS.md`, `VALIDATION.md`, `families-summary.txt` regenerated |
| 8. Validator freshness gate + full verification | Freshness gate active; validator `0` errors; `bun test` 847 pass / 0 fail / 16,070 assertions / 126 files |

The M222.5 re-audit worklist (deliberate citation retentions, the `ride-canonical-task-and-acp-parity`
closure caveat, and the two newly registered gaps) is recorded in the execution report above.
