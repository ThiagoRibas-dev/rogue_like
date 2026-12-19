# Audit validation snapshot

This file records the deterministic validation state for the D&D 3.5e corpus catalogue audit workspace after **Wave 222E (Task 222.5)** — full corpus re-audit, readiness promotion, 3-layer lineage wipe prevention, and final verification (building on Waves 222A–222D content/primitive intake and the `153 / 153` closed Cartridge gaps + `118 / 118` closed Console gaps). It is a workspace status snapshot, not a universal semantic-parity claim.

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

## Current audit baselines (Wave 222E / Task 222.5 Closure)

| Item | Value |
| :--- | ---: |
| Canonical domain entries | 9,485 (`9,485` complete / `0` pending / `0` `legacy-unverified`) |
| Unique canonical entry IDs | 9,485 |
| Domain duplicate IDs | 0 |
| Global runtime fingerprint (`inventory.json`) | `6c9d12bcd7916459f984437af79b7caddd4bed0702d8a0f47b141b81559d098a` |
| Primitive families | 224 (`182` Console [`182` complete, `0` partial] + `42` Cartridge [`42` complete, `0` partial]) |
| Registered primitive gaps | 153 (`0` open [`0` Console + `0` Cartridge] — all `153` Cartridge records closed across M220 [`65`], M221A [`15`], M221B [`37`], and M221C [`36`]; all `118 / 118` Console gaps closed in M219) |
| Known primitive fingerprints | 222 |
| Reverse game-only artifacts | 356 |
| Campaign actor evidence rows | 816 |

### Readiness distribution (`9,485` entries)

| Readiness | Count |
| :--- | ---: |
| `composition-required` | 6,094 |
| `source-blocked` | 2,137 |
| `verified-implemented` | 1,159 |
| `reference-only` | 58 |
| `declared-only` | 19 (all deities) |
| `authorable-now` | 18 (all deities) |
| `cartridge-primitive-missing` | 0 |
| `console-primitive-missing` | 0 |
| `not-reviewed` | 0 |

### Reverse & campaign classification counts

- Reverse game-only artifacts (`356`): `items` `221`, `races` `69`, `domains` `22`, `skills` `18`, `classes` `7`, `templates` `7`, `item_enhancements` `5`, `spells` `5`, `feats` `2`, `psionic_powers` `0`.
- Campaign actor evidence (`816`): `campaign-only` `713`, `canonical-and-ruleset` `100`, `ruleset-artifact` `3`, `canonical-source-backed` `0`.

## Primitive & gap validation notes

- All `224 / 224` Cartridge and Console primitive-family fingerprints are live and recomputed from governing SPOC/schema file lists (`0` stale families, `0` anchor diagnostics in `auditRegistryAnchors()`).
- **3-layer lineage wipe prevention (Wave 222E):** (1) `source-blocked` and `reference-only` rows with empty `mechanicFamilies` auto-carry to the live global fingerprint when `sourceBlob` & `sourceQuality` are unchanged (`review_lineage.ts`); (2) `audit-dnd35e-corpus.ts` fails closed via `detectChangedPrimitiveFamilies()` unless `--allow-stale-primitives` is explicitly passed; (3) runtime-only drift demotes non-destructively to `'legacy-unverified'`, and `validate-audit-catalogue.ts` fails whenever `legacyUnverifiedRows > 0`.
- **Open-gap & reverse-gap enforcement (Wave 222E):** `validateSourceEntry` requires complete `*-primitive-missing` rows to cite at least one **open** gap ID (`openGapIds`), and `reverse_gap_records.ts` now properly enforces reverse-gap disjointness across object arrays (`Array.isArray(parsed['gameArtifacts'])`).
- **Deterministic indexer fixes (Wave 222E):** `registry_index.ts` matches `Skill:` on raw titles before normalization, indexes single-file `public/data/rulesets/dnd35e/item_enhancements.json` (`38` enhancements: `33` matched, `5` reverse-gap), and adds deterministic aliases for `classes` (`jesterbase`), `spells` (`17` inverted/slash canonical titles), rings, metamagic rods, Fortification, and Spell Resistance enhancement tiers.
- All `5` previously `partial` Console families (`console:social-action-execution`, `console:command-authority-and-gambit-control`, `console:settlement-and-homestead-governance`, `console:actor-life-stage-and-aging`, `console:gestation-and-egg-incubation`) are now `complete` with verbatim M221A/B/C test citations (`182 / 182` Console complete, `0` Console gaps).
- All `153 / 153` Cartridge gaps carry `status: "closed"` with verbatim `closureEvidence`; the `298` unshipped `cartridge-primitive-missing` rows were reclassified to `composition-required` (`primitiveGapIds: []`, closed gap IDs preserved in `evidence`), and the `90` shipped rows were promoted to `verified-implemented`.
- Console primitive families are authored in `audit/console-primitives/*.jsonl` and merged deterministically via `scripts/merge-console-primitives.ts` into `primitives-console.jsonl`; Console gaps merge via `scripts/merge-console-gaps.ts` (`0` gaps).

## Publication guardrails

- Every domain row is reviewed (`0` pending / `not-reviewed` rows, `0` `legacy-unverified` rows).
- No deity row may be `verified-implemented` (`0` deity rows `verified-implemented`; `19` `declared-only`, `18` `authorable-now`, `1` `source-blocked`).
- Every `cartridge-primitive-missing` and `console-primitive-missing` row cites at least one open gap ID (`0` rows, `0` violations).
- All `9` non-reference `rules` rows previously lacking `mechanicFamilies` (`rules:dice`, `rules:roundingfractions`, `rules:thecoremechanic`, `rules:vitalstatistics`, `rules:toolspointbuycalc`, `rules:epicobstacles`, `rules:objects`, `rules:planes`, `rules:treasure`) now cite governing Console/Cartridge family IDs.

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
| `monsters:*` (`902 / 987` stubs) | `compendium/monsters/**/*.md` | `902` monster files remain sparse `<= 30`-line stubs lacking full stat blocks and special-ability rules (`902` `source-blocked`). Wave 222D backfilled `85` complete canonical SRD statblocks (`73` in-place + `12` new `.md`), all `85 / 85` matched and promoted to `verified-implemented` in Wave 222E. |
| `items:lightgeneration`, `items:multipledifferentabilities` | `compendium/items/magic-items/*.md` | DMG magic-item creation guideline snippets, not inventory item entries; reclassified to `reference-only` in Wave 222E. |
| Waves 19–20 & late-alphabet spell extraction defects (`spells:*`) | `compendium/spells/{S,T,U,V,W,Y,Z}/*.md` | Displaced/overwritten spell bodies (`weathersense` -> *Weave's Bounty*, `whentwobecomeone` -> *Whipstrike*, `whipstrike` -> *Whirling Blade*, `woodwose` -> *Wood Rot*), misstated/truncated headers (`whirlwindofteeth`, `whispersoftheland`, `whispersoftwilight`, `wallofsouls`, `zoneofdeception`, `zoneofpeace`), numeric U+FFFD (`warpdestiny`), garbled title/bleed (`youcancastspellsforwhichsandsoftime`), and missing-header / `Not specified` stubs (`wingsofairgreater`, `wallofchains`..`willingsacrifice`). |
