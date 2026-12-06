# D&D 3.5e Corpus Audit — First-Review Sub-Lane Brief

- **Live Global Runtime Fingerprint:** `f086a6b17783b6e81ecaa0efe657c3f3bfe86efa4196ee855dfbcacf5441c0ea`
- **Total Pending Rows Queued:** `2435` across `49` sub-lanes (max 50 rows/lane)
- **Family Fingerprints Lookup:** `.staging/lanes/family-fingerprints.json`
- **Baseline Test Evidence:** `.staging/test-results-m217.xml`

## Required 9-Field Patch Contract (`AuditLanePatchRecord`)
Every line in `docs/dnd35e/corpus/catalogue/audit/lane-patches/<lane-id>.jsonl` must be a JSON object with:
1. `entryId`: exact canonical entry ID from `<lane-id>.input.jsonl`
2. `mechanicFamilies`: array of registered family IDs from `primitives-console.jsonl` / `primitives-cartridge.jsonl`
3. `readiness`: one of `verified-implemented`, `declared-only`, `partial-with-gaps`, `authorable-now`, `cartridge-primitive-missing`, `console-primitive-missing`, `cross-tier-blocked`, `source-blocked`
4. `reviewedSourceBlob`: exact `sourceBlob` from the input row
5. `reviewedRuntimeFingerprint`: sorted comma-joined `runtimeFingerprint` values of `mechanicFamilies` (or global fingerprint if `mechanicFamilies` is empty)
6. `primitiveGapIds`: registered `console:*` / `cartridge:*` gap IDs (required when readiness is `partial-with-gaps`, `cartridge-primitive-missing`, `console-primitive-missing`, or `cross-tier-blocked`)
7. `evidence`: non-empty array of concrete source-to-runtime parity notes
8. `confidence`: `high` | `medium` | `low`
9. `reviewStatus`: `"complete"`

## Applying & Validating a Lane Patch
```bash
bun run scripts/apply-audit-lane-patch.ts docs/dnd35e/corpus/catalogue/audit/<domain>.jsonl docs/dnd35e/corpus/catalogue/audit/lane-patches/<lane-id>.jsonl
bun run scripts/validate-audit-catalogue.ts
```
