# Audit validation snapshot

This file records the deterministic validation state for the D&D 3.5e corpus catalogue audit workspace after **P3**, **W15**, and **W14** (runtime baseline **M217**). It is a workspace status snapshot, not a game-parity claim.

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

## Current audit baselines (M217 / Post-P3 & W15)

| Item | Value |
| :--- | ---: |
| Canonical domain entries | 9,473 (`9,473` complete / `0` pending) |
| Unique canonical entry IDs | 9,473 |
| Domain duplicate IDs | 0 |
| Global runtime fingerprint (`inventory.json`) | `f086a6b17783b6e81ecaa0efe657c3f3bfe86efa4196ee855dfbcacf5441c0ea` |
| Primitive families | 224 (`182` Console + `42` Cartridge) |
| Primitive gaps | 269 (`118` Console + `151` Cartridge) |
| Known primitive fingerprints | 221 |
| Reverse game-only artifacts | 311 |
| Campaign actor evidence rows | 802 |

### Readiness distribution (`9,473` entries)

| Readiness | Count |
| :--- | ---: |
| `composition-required` | 5,696 |
| `source-blocked` | 2,210 |
| `cartridge-primitive-missing` | 551 |
| `declared-only` | 418 |
| `authorable-now` | 344 |
| `verified-implemented` | 161 |
| `reference-only` | 56 |
| `console-primitive-missing` | 37 |

### Reverse & campaign classification counts

- Reverse game-only artifacts (`311`): `items` `226`, `races` `28`, `domains` `22`, `spells` `19`, `classes` `7`, `templates` `7`, `feats` `2`, `psionic_powers` `0`.
- Campaign actor evidence (`802`): `campaign-only` `710`, `canonical-and-ruleset` `75`, `ruleset-artifact` `17`, `canonical-source-backed` `0`.

## Primitive & gap validation notes

- All Cartridge and Console primitive-family fingerprints are recomputed from governing SPOC/schema file lists against **M217**.
- `scripts/validate-audit-catalogue.ts` validates schema compliance, unique entry IDs, source/artifact paths, presence rules, pending/completed evidence constraints, primitive gap references, zero-empty `primitiveGapIds` on `*-primitive-missing` rows, reverse-gap isolation, and inventory manifest totals.
- `affectedFamilies` is required for all 269 gap records. After W15 zero-citation review and `affectedEntryIds` synchronization, `3` Cartridge gaps remain zero-citation by design (Tier-3 provenance and schema-hygiene checks) and `100` Console gaps are Console-internal (`18` Console gaps cite affected domain entries).
- Console primitive families are authored in `audit/console-primitives/*.jsonl` and merged deterministically via `scripts/merge-console-primitives.ts` into `primitives-console.jsonl`.
- Console primitive gaps are authored in `audit/console-gaps/*.jsonl` and merged deterministically via `scripts/merge-console-gaps.ts` into `gaps-console.jsonl`.

## Current test & verification status (M217)

- **`bun run scripts/validate-audit-catalogue.ts`**: exit `0` — `9473 domain entries, 9473 unique IDs`, `224` primitive families, `269` primitive gaps, `221` known primitive fingerprints, `311` reverse game-only artifacts, `802` campaign actor evidence records.
- **`bun test`**: **734 pass, 0 fail, 14,667 assertions (`expect()` calls) across 105 files** (re-verified live on M217 runtime).
- **`bun run scripts/run-validator.ts`**: **5 campaigns, 0 errors, 0 warnings**; `1,031` ruleset files on disk (`0` orphans, `100%` key parity); `2` shared sprite packs; `722` source files across SSOT registries & docs (`100%` architectural coverage).
- **`bun run lint:arch`**: exit `0` — `0` dependency violations (`729` modules, `6,555` dependencies cruised).
- **`bun run lint:deadcode`**: exit `0`.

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
