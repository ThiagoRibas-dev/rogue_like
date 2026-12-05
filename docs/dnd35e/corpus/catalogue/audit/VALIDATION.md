# Audit validation snapshot

This file records the deterministic validation state for the D&D 3.5e corpus catalogue audit workspace. It is a workspace status snapshot, not a game-parity claim.

## Commands

```bash
bun run scripts/audit-dnd35e-corpus.ts
bun run scripts/validate-audit-catalogue.ts
bun run scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl
bun run scripts/merge-console-primitives.ts
bun run scripts/merge-console-gaps.ts
bun x tsc --noEmit
bun run lint:arch
bun test
```

## Current audit baselines

| Item | Value |
| :--- | ---: |
| Canonical domain entries | 9,473 |
| Unique canonical entry IDs | 9,473 |
| Domain duplicate IDs | 0 |
| Reverse game-only artifacts | 311 |
| Campaign actor evidence rows | 802 |
| Primitive families | 201 |
| Primitive gaps | 130 |
| Validated primitive fingerprints | 198 |

Current classification counts:

- Reverse artifacts: items 226, races 28, domains 22, spells 19, classes 7, templates 7, feats 2, psionic powers 0.
- Campaign actor evidence: `campaign-only` 710, `canonical-and-ruleset` 75, `ruleset-artifact` 17, `canonical-source-backed` 0.

## Primitive validation notes

- All Cartridge primitive-family fingerprints are recomputed from governing SPOC/schema file lists.
- Every Cartridge gap record references existing affected entries, existing SPOCs, and implementation-ready fields.
- `scripts/validate-audit-catalogue.ts` checks primitive-family and gap ledgers mechanically: enum fields, required string arrays, referenced source/test paths, duplicate IDs, runtime fingerprint shape, supported complete families requiring test evidence, and gap affected entry IDs existing in domain ledgers.
- `affectedFamilies` is required for gap records; `affectedEntryIds` may be empty for primitive-level Console gaps before dependent domain entries are linked.
- `scripts/validate-audit-catalogue.ts` checks that reviewed rows do not cite stale or unknown runtime fingerprints.
- Console primitive families are emitted as partition JSONL under `audit/console-primitives/`; `scripts/merge-console-primitives.ts` merges them into `primitives-console.jsonl` with deterministic sorting and recomputed runtime fingerprints.
- Console primitive gaps are emitted as partition JSONL under `audit/console-gaps/`; `scripts/merge-console-gaps.ts` merges them into `gaps-console.jsonl` with deterministic sorting, duplicate-gap rejection, and affected-family/path validation.

## Test status

The latest full regression run passed:

`bun test` — 663 tests, 0 failures, 11,527 assertions.

The latest campaign/ruleset/SSOT parity run passed:

`bun run scripts/run-validator.ts` — 5 campaigns, 0 errors, 0 warnings; 1,031 ruleset files, 655 SSOT-registered source files, and ruleset disk/parity checks all passed.

The latest dead-code/unused-export check passed:

`bun run lint:deadcode` — exit code 0.

## Publication guardrail

A domain row is publishable only when it has a readiness state other than `not-reviewed`, valid evidence, and reviewed source/runtime lineage that still validates. Pending rows remain review-workspace placeholders.
---

## Source-defect registry (corpus pages, not runtime)

Defects confirmed during clause-by-clause review. They are properties of the canonical corpus pages, recorded
here so downstream consumers do not treat them as runtime gaps. None blocks a row's readiness unless noted.

| Entry | Page | Defect |
| --- | --- | --- |
| `deities:lendys` | `compendium/deities/...` | Favored Weapon cell is empty on the page; the row records the deity without a favored-weapon mechanic rather than inventing one. |
| all 12 canonical races | `compendium/races/*.html` links | The race index entries are bullets pointing at legacy `.html` pages that do not exist in the corpus; content lives in the `.md` sources instead. |
| `spells:cocoon` | `compendium/spells/C/Cocoon.md` line 21 | Page appends an unrelated "Coin of the Realm [Dragon Magazine 302 49]" cantrip text; row records `sourceQuality: complete` with no limitation flag. Mechanic itself is intact. |
| `spells:blightfire` | `compendium/spells/B/Blight Fire.md` lines 12, 18 | Page duplicates its description block twice. |
| `spells:createbarrierofnaachtith` | `Create Barrier of Naachtith.md` line 18 | Page typos: "Strength cheek", "2 total of 200", "the harrier is destroyed" (read as Strength check, total of 200, barrier is destroyed). |
| `spells:brainspider` | `compendium/spells/B/Brainspider.md` | Page text contains U+FFFD replacement-character corruption; the Description is otherwise present (lines 15-30). |
| `spells:animatecity` | `compendium/spells/A/Animate City.md` lines 3, 23-27 | Page attributes the spell to Races of Destiny 164; earlier ledger evidence wrongly said Book of Vile Darkness 85 (ledger defect, now corrected). |

## Current test status (M213, commit `1e3df6835`)

`bun test` — **690 tests, 0 failures, 12,095 assertions, 99 files** (recorded in
`.staging/test-results-m213.xml`). All live test citations in the audit ledger must come from that file.
