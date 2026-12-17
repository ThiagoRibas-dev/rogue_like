# Audit validation snapshot

This file records the deterministic validation state for the D&D 3.5e corpus catalogue audit workspace after **Wave 221C (M221C)** implementation & closure (closing all `36 / 36` remaining open Cartridge gaps across Batches 6, 8, 9, 11 + M220 residuals and resolving Caveat C1 on `cartridge:ride-canonical-task-and-acp-parity`, completing all `153 / 153` registered Cartridge gaps on top of the `118 / 118` Tier-1 Console gaps closed in Milestone 219; runtime baseline **M221C**). It is a workspace status snapshot, not a game-parity claim.

## Commands

```bash
bun run scripts/audit-dnd35e-corpus.ts
bun run scripts/validate-audit-catalogue.ts
bun run scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl
bun run scripts/merge-console-primitives.ts
bun run scripts/merge-console-gaps.ts
bun x tsc --noEmit
bun run lint:arch
bun run lint:deadcode
bun run lint:orphans
bun test
bun run scripts/run-validator.ts
```

## Current audit baselines (Wave 221C / Post-M221C Closure)

| Item | Value |
| :--- | ---: |
| Canonical domain entries | 9,473 (`9,473` complete / `0` pending) |
| Unique canonical entry IDs | 9,473 |
| Domain duplicate IDs | 0 |
| Global runtime fingerprint (`inventory.json`) | `7c3550f1c490538741c6d67b278e9e5bc534f06ac52a5a4a27ff0453ae6f424a` |
| Primitive families | 224 (`182` Console [`177` complete, `5` partial pending console-side M222.5 sync] + `42` Cartridge [`42` complete, `0` partial]) |
| Registered primitive gaps | 153 (`0` open [`0` Console + `0` Cartridge] — all `153` Cartridge records closed across M220 [`65`], M221A [`15`], M221B [`37`], and M221C [`36`] and retained for the M222.5 re-audit; all `118 / 118` Console gaps closed in M219) |
| Known primitive fingerprints | 222 |
| Reverse game-only artifacts | 366 |
| Campaign actor evidence rows | 813 |

### Readiness distribution (`9,473` entries)

| Readiness | Count |
| :--- | ---: |
| `composition-required` | 5,841 |
| `source-blocked` | 2,210 |
| `cartridge-primitive-missing` | 388 |
| `declared-only` | 409 |
| `authorable-now` | 406 |
| `verified-implemented` | 163 |
| `reference-only` | 56 |
| `console-primitive-missing` | 0 |

### Reverse & campaign classification counts

- Reverse game-only artifacts (`366`): `items` `226`, `skills` `55`, `races` `28`, `domains` `22`, `spells` `19`, `classes` `7`, `templates` `7`, `feats` `2`, `psionic_powers` `0`.
- Campaign actor evidence (`813`): `campaign-only` `721`, `canonical-and-ruleset` `75`, `ruleset-artifact` `17`, `canonical-source-backed` `0`.

## Primitive & gap validation notes

- All Cartridge and Console primitive-family fingerprints are recomputed from governing SPOC/schema file lists against the current working tree; `scripts/validate-audit-catalogue.ts` also runs a **freshness gate** (`scripts/validate-audit-catalogue/freshness_gate.ts`) that independently recomputes the global fingerprint and every family fingerprint from disk and rejects any recorded value that is not live, closing the prior blind spot where a self-consistent stale registry could pass validation.
- `scripts/validate-audit-catalogue.ts` validates schema compliance, unique entry IDs, source/artifact paths, presence rules, pending/completed evidence constraints, primitive gap references, zero-empty `primitiveGapIds` on `*-primitive-missing` rows, reverse-gap isolation, inventory manifest totals, and the freshness gate.
- All `118 / 118` Tier-1 Console primitive gaps (`console:*` across Batches 12–16) are closed and verified with verbatim passing live test citations in `audit/console-primitives/*.jsonl`. Only `5` Console families remain `partial`, each strictly blocked on open `cartridge:*` gaps (`actor-life-stage-and-aging`, `command-authority-and-gambit-control`, `gestation-and-egg-incubation`, `settlement-and-homestead-governance`, `social-action-execution`).
- Cartridge gap lifecycle: all `153` records carry `status: "closed"`, `closedInMilestone` (`"M220"` [`65`], `"M221A"` [`15`], `"M221B"` [`37`], or `"M221C"` [`36`]), `closedInBatch`, `closureNote`, and batch-mapped `closureEvidence` titles (`0` open gaps remain). Caveat C1 on `cartridge:ride-canonical-task-and-acp-parity` is resolved (`17` Ride tasks + *PHB* p. 80 footnote-1 RAW ACP parity), and `cartridge:shadow-mystery-binding-resolution` is aligned strictly with *Tome of Magic* RAW (zero Magic Points).
- `affectedFamilies` is required for all registered Cartridge gap records; all `3` zero-citation Cartridge provenance/hygiene gaps were closed in M221B (`0` open zero-citation gaps remain).
- Console primitive families are authored in `audit/console-primitives/*.jsonl` and merged deterministically via `scripts/merge-console-primitives.ts` into `primitives-console.jsonl`.
- Console primitive gaps are authored in `audit/console-gaps/*.jsonl` and merged deterministically via `scripts/merge-console-gaps.ts` into `gaps-console.jsonl` (currently empty: `0` open Console gaps).

## Current test & verification status (Wave 221C Closure)

- **`bun run scripts/validate-audit-catalogue.ts`**: exit `0` — `9473 domain entries, 9473 unique IDs`, `224` primitive families (`42 / 42` Cartridge families `complete` with `0` unresolved capabilities), `153` registered primitive gaps (`0` open — `0` Console + `0` Cartridge — and `153` Cartridge closed across M220 [`65`], M221A [`15`], M221B [`37`], and M221C [`36`] and retained), `222` known primitive fingerprints, `366` reverse game-only artifacts, `813` campaign actor evidence records, with the freshness gate confirming every recorded fingerprint is live.
- **`bun test --timeout 15000 --parallel --no-isolate`**: **924 pass, 0 fail across 142 files** (verified live on the post-M221C + handler-inversion tree; default 5000ms `./verify.sh` timeout hit 9 cold-load timeouts under heavy parallel load with 0 assertion failures).
- **`bun run scripts/run-validator.ts`**: **5 campaigns, 0 errors, 0 warnings**; `1,153` ruleset files on disk (`0` orphans, `100%` key parity); `48` `ai-prompt-kit` mirror files; `821` source files across SSOT registries & docs (`100%` architectural coverage).
- **`bun run lint:arch`**: exit `0` — `0` dependency violations (`831` modules, `7,759` dependencies).
- **`bun run lint:deadcode`**: exit `0`.
- **`bun run build`**: exit `0` (`862` modules transformed).
- **`bun x tsc --noEmit`**: exit `0`.

## Publication guardrails

- Every domain row is reviewed (`0` pending / `not-reviewed` rows).
- No deity row may be `verified-implemented` (`0` deity rows `verified-implemented`).
- Every `cartridge-primitive-missing` and `console-primitive-missing` row carries non-empty `primitiveGapIds` (`0` empty violations).

---

## Source-defect registry (corpus pages, not runtime)

Defects confirmed during clause-by-clause review. They are properties of the canonical extracted corpus pages recorded here so downstream consumers do not mistake extraction corruption for runtime gaps.

| Entry / Scope | Page(s) | Defect |
| :--- | :--- | :--- |
| `deities:lendys` | `compendium/deities/Lendys` (`DEITIES.md` / aggregate) | Favored Weapon cell is empty on the page; row records the deity without inventing a favored weapon. |
| All 12 canonical race links (`races:*`) | `compendium/races/*.html` links | Legacy `.html` subrace links referenced from the race index do not exist on disk in the corpus; `374 / 395` rows remain `source-blocked` where no `.md` description exists. |
| `spells:cocoon` | `compendium/spells/C/Cocoon.md` line 21 | Page appends an unrelated *"Coin of the Realm [Dragon Magazine 302 49]"* cantrip block; the *Cocoon* mechanic itself is intact (`sourceQuality: complete`). |
| `spells:blightfire` | `compendium/spells/B/Blight Fire.md` lines 12, 18 | Page duplicates its description block twice. |
| `spells:createbarrierofnaachtith` | `compendium/spells/C/Create Barrier of Naachtith.md` line 18 | OCR typos: *"Strength cheek"*, *"2 total of 200"*, *"the harrier is destroyed"* (read as *Strength check*, *a total of 200*, *the barrier is destroyed*). |
| `spells:brainspider` | `compendium/spells/B/Brainspider.md` | Page text contains U+FFFD replacement-character corruption; Description body is otherwise readable (lines 15–30). |
| `spells:animatecity` | `compendium/spells/A/Animate City.md` lines 3, 23–27 | Canonical page attributes the spell to *Races of Destiny* 164 (earlier ledger evidence misattributed *Book of Vile Darkness* 85; corrected). |
| All `monsters:*` (`975` rows) | `compendium/monsters/**/*.md` | Every monster file is a sparse `<= 30`-line stub containing title, CR/source table, and generic prose, lacking full stat blocks and special-ability rules (`975 / 975` `source-blocked`). |
| Waves 19–20 & late-alphabet spell extraction defects (`spells:*`) | `compendium/spells/{S,T,U,V,W,Y,Z}/*.md` | Displaced/overwritten spell bodies (`weathersense` -> *Weave's Bounty*, `whentwobecomeone` -> *Whipstrike*, `whipstrike` -> *Whirling Blade*, `woodwose` -> *Wood Rot*), misstated/truncated headers (`whirlwindofteeth`, `whispersoftheland`, `whispersoftwilight`, `wallofsouls`, `zoneofdeception`, `zoneofpeace`), numeric U+FFFD (`warpdestiny`), garbled title/bleed (`youcancastspellsforwhichsandsoftime`), and missing-header / `Not specified` stubs (`wingsofairgreater`, `wallofchains`..`willingsacrifice`). |
