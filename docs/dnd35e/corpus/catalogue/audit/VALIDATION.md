# Audit validation snapshot

This file records the deterministic validation state for the D&D 3.5e corpus catalogue audit workspace after the **Milestone 220 catalogue absorption** (absorbing the `65` Cartridge gap closures, family-record, row-lineage, and snapshot updates for the M220 runtime; all `118 / 118` Tier-1 Console gaps remain closed from Milestone 219; runtime baseline **M220**). It is a workspace status snapshot, not a game-parity claim.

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
bun test
bun run scripts/run-validator.ts
```

## Current audit baselines (M220 Absorption / Post-M220)

| Item | Value |
| :--- | ---: |
| Canonical domain entries | 9,473 (`9,473` complete / `0` pending) |
| Unique canonical entry IDs | 9,473 |
| Domain duplicate IDs | 0 |
| Global runtime fingerprint (`inventory.json`) | `00c6ca76a34b1ad9e5dae0f9d2e94c2ea2400182d7bb3c36c7a5c470a39d3c78` |
| Primitive families | 224 (`182` Console [`177` complete, `5` partial cartridge-blocked] + `42` Cartridge [`7` complete, `35` partial after the M220 absorption promoted `6` families to complete]) |
| Registered primitive gaps | 153 (`88` open [`0` Console + `88` Cartridge, including `2` gaps registered during the M220 absorption] + `65` Cartridge records closed in M220 and retained for the M222.5 re-audit; all `118 / 118` Console gaps closed in M219) |
| Known primitive fingerprints | 222 |
| Reverse game-only artifacts | 311 |
| Campaign actor evidence rows | 802 |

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

- Reverse game-only artifacts (`311`): `items` `226`, `races` `28`, `domains` `22`, `spells` `19`, `classes` `7`, `templates` `7`, `feats` `2`, `psionic_powers` `0`.
- Campaign actor evidence (`802`): `campaign-only` `710`, `canonical-and-ruleset` `75`, `ruleset-artifact` `17`, `canonical-source-backed` `0`.

## Primitive & gap validation notes

- All Cartridge and Console primitive-family fingerprints are recomputed from governing SPOC/schema file lists against the current working tree; `scripts/validate-audit-catalogue.ts` also runs a **freshness gate** (`scripts/validate-audit-catalogue/freshness_gate.ts`) that independently recomputes the global fingerprint and every family fingerprint from disk and rejects any recorded value that is not live, closing the prior blind spot where a self-consistent stale registry could pass validation.
- `scripts/validate-audit-catalogue.ts` validates schema compliance, unique entry IDs, source/artifact paths, presence rules, pending/completed evidence constraints, primitive gap references, zero-empty `primitiveGapIds` on `*-primitive-missing` rows, reverse-gap isolation, inventory manifest totals, and the freshness gate.
- All `118 / 118` Tier-1 Console primitive gaps (`console:*` across Batches 12–16) are closed and verified with verbatim passing live test citations in `audit/console-primitives/*.jsonl`. Only `5` Console families remain `partial`, each strictly blocked on open `cartridge:*` gaps (`actor-life-stage-and-aging`, `command-authority-and-gambit-control`, `gestation-and-egg-incubation`, `settlement-and-homestead-governance`, `social-action-execution`).
- M220 gap lifecycle: the `65` closed records carry `status: "closed"`, `closedInMilestone: "M220"`, `closedInBatch`, `closureNote`, and batch-mapped `closureEvidence` titles; the `88` open records carry `status: "open"`. `cartridge:ride-canonical-task-and-acp-parity` additionally carries a `closureCaveat` documenting that three canonical Ride tasks and uniform ACP parity remain unimplemented despite the batch closure.
- `affectedFamilies` is required for all registered Cartridge gap records; `3` Cartridge gaps remain zero-citation by design (Tier-3 provenance and schema-hygiene checks).
- Console primitive families are authored in `audit/console-primitives/*.jsonl` and merged deterministically via `scripts/merge-console-primitives.ts` into `primitives-console.jsonl`.
- Console primitive gaps are authored in `audit/console-gaps/*.jsonl` and merged deterministically via `scripts/merge-console-gaps.ts` into `gaps-console.jsonl` (currently empty: `0` open Console gaps).

## Current test & verification status (M220 Absorption)

- **`bun run scripts/validate-audit-catalogue.ts`**: exit `0` — `9473 domain entries, 9473 unique IDs`, `224` primitive families (Console `177` complete / `5` partial; Cartridge `7` complete / `35` partial), `153` registered primitive gaps (`88` open — `0` Console + `88` Cartridge including `2` registered during the M220 absorption — + `65` Cartridge closed in M220 and retained), `222` known primitive fingerprints, `311` reverse game-only artifacts, `802` campaign actor evidence records, with the freshness gate confirming every recorded fingerprint is live.
- **`bun test`**: **847 pass, 0 fail, 16,070 expect() calls across 126 files** (re-verified live on the M220 working tree).
- **`bun run scripts/run-validator.ts`**: **5 campaigns, 0 errors, 0 warnings**; `1,031` ruleset files on disk (`0` orphans, `100%` key parity); `775` source files across SSOT registries & docs (`100%` architectural coverage). Note: at absorption time this validator reported one stale `ai-prompt-kit/default-campaign/triggers.json` parity error left by the non-catalogue console commit `3e8612264` (which changed `public/data/campaigns/*/triggers.json` without regenerating the mirror); the parallel workstream has since regenerated the mirror through the new `bun run generate:prompt-kit` alias, so the validator is now fully clean.
- **`bun run lint:arch`**: exit `0` — `0` dependency violations (`785` modules, `7,064` dependencies cruised).
- **`bun run lint:deadcode`**: exit `0`.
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
