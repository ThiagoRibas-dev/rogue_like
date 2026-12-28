# Milestone 252 Implementation Plan — Permanent Parity Gate & Live-Pipeline Regression Verification

> **Phase 2 Status:** Drafted from confirmed Phase 1 research (`./docs/research_notes.md`) — awaiting explicit User approval before editing codebase files.
> **Scope (`docs/MILESTONES.md`, lines 3199–3205):**
> - **Task 252.1 — CI/Verification Gate & Explicit Allowlist (`scripts/audit-content-parity.ts`, `verify.sh`, `verify.bat`, `package.json`, `docs/dnd35e/content_parity_allowlist.json`)**
> - **Task 252.2 — Live-Pipeline Tests & SSOT Sync (`tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts`, `tests/scripts/audit_content_parity.test.ts`, `docs/SSOT_*.md`, `docs/DECISIONS.md`, `docs/MILESTONES.md`)**

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Component | Reuse Contract | Explicit Non-Goals | Still Right at Code Level? |
| --- | --- | --- | --- |
| **`scripts/audit-content-parity/allowlist.ts`** | Pure Zod schema (`ParityAllowlistSchema`), canonical key builder (`buildParityAllowlistKey`), file loader (`loadParityAllowlist`), and pure gate evaluator (`evaluateParityGate`) accepting any `ParityBaselineJson` + `ParityAllowlist`. Zero filesystem coupling inside `evaluateParityGate` so unit tests can test every failure path deterministically without touching disk. | Do **not** couple to `audit-dev-tools.ts`, `audit-orphan-exports.ts`, or `run-validator.ts`; do **not** support wildcard/regex allowlist patterns; do **not** allow bypassing `tag-or-schema-mismatch`, `missing-reference`, `tier_a_rule_shadow`, or `tier_c_content_ref`. | **Yes.** Clean 180-line pure module cleanly separating gate policy from D&D 3.5e file scanning. |
| **`docs/dnd35e/content_parity_allowlist.json`** | Strictly typed, sorted JSON array of explicit allowlist entries (`key`, `category`, `rationale`, `targetMilestone`). Co-located beside `CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json`. | Never stores `wired` or `intentionally-narrative` (zero-signal) entries; never permits non-`prose-only` classifications; never permits stale keys. | **Yes.** Zero `.ts` edits required to retire an allowlist row when wiring any M238/M239 feature later. |
| **Fail-Closed `DnD35SystemContentSchema` Handling (`ruleset_checks.ts`)** | Emits deterministic `system_content_schema_invalid` (`tag-or-schema-mismatch`, `high`) findings when `DnD35SystemContentSchema.safeParse` fails instead of silently skipping `validateDnD35eSystemContentIntegrity`. | Does **not** replace full campaign Zod validation in `[8/8] run-validator.ts`. | **Yes.** Closes a real fail-open hole in 15 lines. |
| **Cross-Milestone Live-Pipeline Suite (`tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts`)** | Composes real Phase 65 mechanics (M236–M251) on the same live actors via `createLiveDnD35eActor`, `levelUpActorTo`, real item equip/socketing, `executeDnD35eSpellCast`, combat/save/affliction hooks, and `serializeGameState`/`deserializeGameState`. | Zero `src/` test-only exports (`lint:orphans` clean); does **not** re-test isolated unit matrices already covered by `m236`–`m251`. | **Yes.** High-signal regression guard for cross-system composition. |

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Allowlist Key Construction & Gate Evaluation** | **Create (Step 1):** `scripts/audit-content-parity/allowlist.ts` (`buildParityAllowlistKey`, `loadParityAllowlist`, `evaluateParityGate`) | `scripts/audit-content-parity.ts` (`runContentParityAudit`, `runCli`), `scripts/audit-content-parity/report_writer.ts`, `tests/scripts/audit_content_parity.test.ts` | Prevents CLI, Markdown renderer, and tests from computing conflicting blocking/allowlisted counts or drifting on stale-entry checks. |
| **Core Protocol Tag Validation** | **Reuse:** `scripts/shared/protocol_tag_validator.ts` (`validateCoreProtocolTag`) | `scripts/audit-content-parity/tag_and_prose_checks.ts`, `scripts/run-validator.ts` | Zero duplicated tag-prefix logic. |
| **System Content Integrity Validation** | **Extend caller:** `scripts/audit-content-parity/ruleset_checks.ts` wrapping `validateDnD35eSystemContentIntegrity` | `scanDnD35eRuleset` | Prevents malformed system content from silently setting `sys = undefined` and skipping referential integrity checks. |
| **Verification Pipeline Stage Registration** | **Extend:** `package.json` (`lint:parity`), `verify.sh` (`[5d/8]`), `verify.bat` (`[5d/8]`) | Local dev, Linux/macOS CI, Windows CI | Prevents OS script drift between `verify.sh` and `verify.bat` and guarantees fail-fast execution (~1.4s) before `[6/8] bun test`. |
| **SSOT Registry & Docs Generation** | **Reuse:** `scripts/map-codebase.ts` (`bun run map:ssot`) + `scripts/ssot_parity.ts` | Executed at Phase 4 and verified in `[8/8] run-validator.ts` | Zero manual SSOT markdown edits. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Deferred / Narrative Exceptions** | Hardcoding `const DEFERRED_FEATURE_IDS = new Set([...])` inside `ruleset_checks.ts` | Zod-validated `docs/dnd35e/content_parity_allowlist.json` (`ParityAllowlistSchema`) checked by `evaluateParityGate` | **Yes** — zero Tier 3 content IDs in `.ts`; adding wired JSON passes automatically; wiring a deferred entry fails fast until its allowlist row is deleted. |
| **Hard-Fail Classification Guard** | Treating all finding IDs identically in the allowlist | Explicit `ALLOWLISTABLE_CLASSIFICATIONS = new Set(['prose-only'])`; any allowlist entry targeting `tag-or-schema-mismatch` or `missing-reference` fails `disallowedAllowlistEntries`, and all `tier_a_rule_shadow` / `tier_c_content_ref` drift always fails `blockingDrift` | **Yes** — dead tags, invalid core tags, unknown ruleKeys, broken cross-registry refs, and campaign shadow/ref drift can never be silenced. |
| **Committed Report Freshness** | Silent doc drift or noisy mid-edit `--check` failures | `[5d/8] lint:parity` checks live parity + allowlist hygiene + Tier A/C drift; `[6/8] audit_content_parity.test.ts` asserts byte-identical committed `CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json` with an explicit *"run `bun scripts/audit-content-parity.ts`"* hint on mismatch | **Yes** — fast content-only feedback during editing + guaranteed committed-doc freshness in `verify.sh`. |

---

## 4. Implementation Steps & Concrete Code Snippets

### Step 1 — Create `scripts/audit-content-parity/allowlist.ts` (Canonical Allowlist & Gate SPOC)
Create a pure, Zod-validated allowlist and gate evaluation module with explicit return types, `exactOptionalPropertyTypes` discipline, and JSDoc on every export:

```ts
// scripts/audit-content-parity/allowlist.ts
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { CampaignDriftEntry, ParityBaselineJson, ParityClassification, ParityFinding } from './types.ts';

/** Default repo-relative path to the documented D&D 3.5e parity allowlist JSON. */
export const PARITY_ALLOWLIST_REL_PATH = join('docs', 'dnd35e', 'content_parity_allowlist.json');

/** Classifications permitted to appear in the explicit allowlist (strictly `prose-only`). */
export const ALLOWLISTABLE_CLASSIFICATIONS: ReadonlySet<ParityClassification> = new Set<ParityClassification>([
  'prose-only'
]);

/** Campaign drift tiers that unconditionally fail the permanent parity gate. */
export const BLOCKING_CAMPAIGN_DRIFT_TIERS: ReadonlySet<CampaignDriftEntry['tier']> = new Set<
  CampaignDriftEntry['tier']
>(['tier_a_rule_shadow', 'tier_c_content_ref']);

export const ParityAllowlistCategorySchema = z.enum(['intentionally-narrative', 'deferred-mechanic']);
export type ParityAllowlistCategory = z.infer<typeof ParityAllowlistCategorySchema>;

export const ParityAllowlistEntrySchema = z
  .object({
    key: z.string().min(3),
    category: ParityAllowlistCategorySchema,
    rationale: z.string().min(10),
    targetMilestone: z.string().min(2).optional()
  })
  .strict();
export type ParityAllowlistEntry = z.infer<typeof ParityAllowlistEntrySchema>;

export const ParityAllowlistSchema = z
  .object({
    schemaVersion: z.literal(1),
    entries: z.array(ParityAllowlistEntrySchema)
  })
  .strict();
export type ParityAllowlist = z.infer<typeof ParityAllowlistSchema>;

/** Builds the canonical milestone-agnostic allowlist key for a finding. */
export function buildParityAllowlistKey(
  finding: Pick<ParityFinding, 'registry' | 'entryId' | 'subKey' | 'code'>
): string {
  const target =
    finding.subKey !== undefined && finding.subKey.length > 0
      ? `${finding.registry}/${finding.entryId}.${finding.subKey}`
      : `${finding.registry}/${finding.entryId}`;
  return `${target}#${finding.code}`;
}

export interface AllowlistLoadResult {
  readonly allowlist: ParityAllowlist;
  readonly schemaErrors: ReadonlyArray<string>;
}

export interface ParityGateEvaluation {
  readonly passed: boolean;
  readonly blockingFindings: ReadonlyArray<ParityFinding>;
  readonly allowlistedFindings: ReadonlyArray<{
    readonly finding: ParityFinding;
    readonly entry: ParityAllowlistEntry;
  }>;
  readonly blockingDrift: ReadonlyArray<CampaignDriftEntry>;
  readonly staleAllowlistEntries: ReadonlyArray<ParityAllowlistEntry>;
  readonly duplicateAllowlistKeys: ReadonlyArray<string>;
  readonly disallowedAllowlistMatches: ReadonlyArray<{
    readonly finding: ParityFinding;
    readonly entry: ParityAllowlistEntry;
  }>;
  readonly schemaErrors: ReadonlyArray<string>;
}
```

Key invariants enforced inside `evaluateParityGate(baseline, loadResult)`:
1. Detect any `duplicateAllowlistKeys` inside `allowlist.entries`.
2. For each `finding` in `baseline.findings`:
   - Compute `key = buildParityAllowlistKey(finding)`.
   - Look up `entry = entryByKey.get(key)`.
   - If `entry !== undefined`:
     - Mark `matchedKeys.add(key)`.
     - If `!ALLOWLISTABLE_CLASSIFICATIONS.has(finding.classification)`: record in BOTH `disallowedAllowlistMatches` AND `blockingFindings` (never allows bypassing dead tags or missing references!).
     - Else: record in `allowlistedFindings`.
   - Else: record in `blockingFindings`.
3. Any `entry` in `allowlist.entries` whose `key` is not in `matchedKeys` → push to `staleAllowlistEntries`.
4. Filter `baseline.campaignDrift` where `BLOCKING_CAMPAIGN_DRIFT_TIERS.has(d.tier)` → `blockingDrift`.
5. `passed = schemaErrors.length === 0 && duplicateAllowlistKeys.length === 0 && disallowedAllowlistMatches.length === 0 && staleAllowlistEntries.length === 0 && blockingFindings.length === 0 && blockingDrift.length === 0`.

---

### Step 2 — Close Fail-Open Schema Parse Hole in `scripts/audit-content-parity/ruleset_checks.ts`
Right after line 439 (`const parsedSys = DnD35SystemContentSchema.safeParse(rawSystemContent);`), emit deterministic high-confidence `tag-or-schema-mismatch` findings whenever `!parsedSys.success` so malformed system content can never silently bypass `validateDnD35eSystemContentIntegrity`:

```ts
  if (!parsedSys.success) {
    const sortedIssues = [...parsedSys.error.issues].sort((a, b) => {
      const pA = a.path.join('.');
      const pB = b.path.join('.');
      return pA.localeCompare(pB) || a.message.localeCompare(b.message);
    });
    for (const issue of sortedIssues) {
      const pathStr = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      const topBucket = typeof issue.path[0] === 'string' ? issue.path[0] : 'system_content';
      const entryId = typeof issue.path[1] === 'string' ? issue.path[1] : topBucket;
      findings.push({
        id: buildFindingId('M236', topBucket, entryId, `system_content_schema_invalid:${pathStr}`),
        milestone: 'M236',
        registry: topBucket,
        file: `rulesets/dnd35e/${topBucket}`,
        entryId,
        classification: 'tag-or-schema-mismatch',
        confidence: 'high',
        remediation: 'schema-or-tag-alignment',
        code: 'system_content_schema_invalid',
        message: `DnD35SystemContentSchema validation failed at "${pathStr}": ${issue.message}`,
        evidence: pathStr
      });
    }
  }
```

---

### Step 3 — Author `docs/dnd35e/content_parity_allowlist.json` (72 Documented Deferred Entries)
Populate `docs/dnd35e/content_parity_allowlist.json` with all **72** explicitly deferred M238 (45) and M239 (27) class features, deterministically sorted by `key`, each with:
- `key`: exact `buildParityAllowlistKey` value (e.g., `"classes/archivist.dark_knowledge_dread_secret#prose_only_feature"`, `"classes/ronin.infamy#feature_id_wired_no_json"`)
- `category`: `"deferred-mechanic"`
- `rationale`: concise per-feature explanation of the uncovered mechanic deferred without hollow stubs
- `targetMilestone`: mapped directly to its Phase 67 destination (`"M255.1"` for ToB `swordsage`/`warblade`, `"M255.2"` for ToM `binder`/`shadowcaster`/`truenamer`, `"M255.3"` for Incarnum/Psionics `incarnate`/`soulborn`/`soulknife`/`totemist`, `"M255.4"` for spell-backed `duskblade.arcane_attunement`/`shadowdancer.shadow_illusion`/`loremaster.true_lore`, and `"M256"` for the remaining non-subsystem M238/M239 base & prestige class features).

---

### Step 4 — Wire Allowlist & Fail-Fast Gate into `types.ts`, `report_writer.ts`, and `scripts/audit-content-parity.ts`
1. **`scripts/audit-content-parity/types.ts`:**
   - Extend `ParityBaselineJson` additively with deterministic gate summary fields (keeping `schemaVersion: 1` and preserving all existing fields):
     ```ts
     readonly allowlistedFindingsCount: number;
     readonly blockingFindingsCount: number;
     readonly blockingCampaignDriftCount: number;
     ```
   - Extend `ParityAuditResult` with `readonly gate: ParityGateEvaluation;` (non-serialized in-memory audit summary + full diagnostics for CLI & tests).
2. **`scripts/audit-content-parity/report_writer.ts`:**
   - Update Executive Summary in `CONTENT_PARITY_REPORT.md` to show:
     - `Actionable findings (raw): 72 (72 allowlisted deferred/narrative, 0 unallowlisted blocking)`
     - `Blocking campaign drift (Tier A + Tier C): 0`
   - Annotate allowlisted rows cleanly in the findings table (or add a concise `## 6. Explicit Allowlist Summary` table listing count by `targetMilestone` and `category` referencing `docs/dnd35e/content_parity_allowlist.json`) so deferred backlog stays 100% transparent without cluttering the report.
3. **`scripts/audit-content-parity.ts`:**
   - Load `docs/dnd35e/content_parity_allowlist.json` via `loadParityAllowlist(projectRoot)` inside `runContentParityAudit(projectRoot, options?)` and evaluate `const gate = evaluateParityGate(baseline, allowlistResult)`.
   - Upgrade `--check` CLI behavior to **fail fast with `process.exit(1)`** whenever `!result.gate.passed`, printing clear grouped diagnostics for:
     - Allowlist schema errors / duplicate keys / disallowed non-`prose-only` allowlist attempts
     - Stale allowlist entries (telling the author which keys to delete from `docs/dnd35e/content_parity_allowlist.json`)
     - Unallowlisted blocking findings (exact key, file, classification, message, and remediation hint)
     - Blocking Tier A / Tier C cross-campaign drift
   - Print a clean `[OK] Content parity gate passed (0 blocking findings, 0 Tier A/C drift, 72 allowlisted, 0 stale allowlist entries).` on pass!

---

### Step 5 — Wire `lint:parity` into `package.json`, `verify.sh`, and `verify.bat`
1. **`package.json` (`scripts`):**
   ```json
   "lint:devtools": "bun scripts/audit-dev-tools.ts",
   "lint:parity": "bun scripts/audit-content-parity.ts --check",
   ```
2. **`verify.sh` (right after `[5c/8]`):**
   ```bash
   # [5d/8] Running content parity gate...
   echo ""
   echo "[5d/8] Running content parity gate..."
   T1=$(node -e "console.log(Date.now())")
   bun run lint:parity
   T2=$(node -e "console.log(Date.now())")
   node -e "console.log('\x1b[36m=> Content parity gate completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"
   ```
3. **`verify.bat` (exact 1:1 mirror right after `[5c/8]`):**
   ```bat
   echo.
   echo [5d/8] Running content parity gate...
   for /f %%a in ('powershell -NoProfile -Command "(Get-Date).Ticks"') do set T1=%%a
   call bun run lint:parity
   if %errorlevel% neq 0 (
       echo.
       echo [ERROR] Content parity gate failed!
       exit /b %errorlevel%
   )
   for /f %%a in ('powershell -NoProfile -Command "(Get-Date).Ticks"') do set T2=%%a
   powershell -NoProfile -Command "Write-Host ('=> Content parity gate completed in {0:N2} seconds' -f (([long]%T2% - [long]%T1%) / 10000000)) -ForegroundColor Cyan"
   ```

---

### Step 6 — Refresh Baseline Artifacts & Expand `tests/scripts/audit_content_parity.test.ts`
1. Run `bun scripts/audit-content-parity.ts` to regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json`.
2. Update `tests/scripts/audit_content_parity.test.ts`:
   - Keep all existing M235 calibration assertions AND add an explicit remediation message on committed doc mismatch:
     ```ts
     if (committedMd !== md1) {
       throw new Error(
         'docs/dnd35e/CONTENT_PARITY_REPORT.md is stale — run `bun scripts/audit-content-parity.ts` to refresh baseline docs.'
       );
     }
     ```
   - Add **M252 Permanent Parity Gate test block**:
     - Live repo gate passes (`audit.gate.passed === true`, `blockingFindings.length === 0`, `blockingDrift.length === 0`, `staleAllowlistEntries.length === 0`, `allowlistedFindings.length === 72`).
     - CLI smoke test: `Bun.spawnSync(['bun', 'scripts/audit-content-parity.ts', '--check'])` exits `0`.
     - Negative unit tests on `evaluateParityGate`:
       1. Unallowlisted `prose-only` finding → fails (`passed: false`, in `blockingFindings`).
       2. `tag-or-schema-mismatch` (`dead_tag_no_src_consumer` / `invalid_core_tag` / `system_content_schema_invalid`) → **fails even when its key is added to the allowlist** (`disallowedAllowlistMatches.length === 1`).
       3. `missing-reference` (`missing_domain_ref`) → **fails even when its key is added to the allowlist** (`disallowedAllowlistMatches.length === 1`).
       4. `tier_a_rule_shadow` and `tier_c_content_ref` campaign drift → fails (`blockingDrift.length === 2`), while `tier_b_policy` alone passes.
       5. Stale allowlist entry (not present in findings) → fails (`staleAllowlistEntries.length === 1`).
       6. Duplicate allowlist keys and malformed allowlist JSON (`loadParityAllowlist` on bad schema) → fails.
     - End-to-end negative temp-workspace fixture test proving `scanDnD35eRuleset` emits `system_content_schema_invalid` instead of silently skipping when system content JSON violates `DnD35SystemContentSchema`.

---

### Step 7 — Add Authentic Cross-Milestone Live-Pipeline Regression Suite (`tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts`)
Compose M236–M251 end-to-end through real entry points (zero synthetic `DnD35EntityData` blobs):
1. **Test 1 — Real Dwarf Cleric Lifecycle (`M236` + `M237` + `M240` + `M243/M244` + `M246` + `M247` + `M249` + `M250` + `M251`):**
   - Create Dwarf Cleric via `createLiveDnD35eActor` (`applyCharacterCreationToPlayer`) with M236 wired Domains (`strength`, `good`) and level chronologically to L7 via `levelUpActorTo` (`applyLevelUpToActor`).
   - Equip real M250 items (`mithral_shirt`, `belt_of_dwarvenkind`, `longsword` with `holy` enhancement + socketed `crystal_of_return_least` + carried `everburning_torch`) and verify live `resolveEffectiveArmorStats` Mithral `-10%` ASF, Quick Draw free-draw flag, light emission, and M240 Dwarf scoped `+2` save vs spells/poison (without leaking onto mundane traps!).
   - Cast live M247–M249 spells (`protection_from_evil`, `keen_edge`, `align_weapon`, `haste`) through `executeDnD35eSpellCast`; verify mental-control suspension (`charmed`/`dominated`), doubled crit threat (`19-20` → `17-20`), `bypass:good`, and `haste` speed cap (`+30 ft` capped by base speed) + M251 `limping` `0.5x` multiplier & `divine_blessing` `+1` attack/AC/saves bridge.
   - Expose to live M246 affliction (`filth_fever`), verify live saving throw & cure via `remove_disease`/`heal`, then round-trip the entire state through `serializeGameState` / `deserializeGameState` and assert identical recomputed DAG stats, active overlays, wards, and light emitters!
2. **Test 2 — Real Multiclass Non-PHB / Prestige Hero vs. True Dragon (`M238` + `M239` + `M242/M242b` + `M245` + `M248` + `M250`):**
   - Create and chronologically level a live Drow / Human martial-caster (`crusader` with M245 ToB Level 1 stance `leading_the_charge` + `duelist` or `wizard` casting M248 `mirror_image` & throwing M250 `alchemists_fire` via `processProjectileThrow`).
   - Spawn a live M242/M242b True Dragon (`dragon_red` with reversible age-category progression), verify live age-shift projection (`ActiveStatusEffect.ageYearsDelta`), Frightful Presence aura, `Mirror Image` decoy interception on live attack, and `Alchemist's Fire` splash + `burning` status application.
3. **Test 3 — Shipped Campaign Live Hydration & Cross-Campaign Alignment (`M251` across `dnd35e-crypt`, `realms-of-shroudgarde`, and `default`):**
   - Hydrate `dnd35e-crypt`, `realms-of-shroudgarde`, and `default` from disk via `loadCampaignFromDisk`, verify canonical SRD items (`chainmail` `isMaterialMetallic === true`), `burning` / `regeneration` statuses, `limping` / `snared` `movementSpeedMultiplier: 0.5` across both D&D 3.5e and Classic engines, and zero `Tier A` / `Tier C` drift.

---

### Step 8 — SSOT Sync, ADR (`docs/DECISIONS.md`) & Milestone Tracking (`docs/MILESTONES.md`)
1. Run `bun run map:ssot` (`scripts/map-codebase.ts`) to ensure `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`, and `docs/SSOT_CLASSIC.md` are 100% synced and pass `validateSsotRegistries` with 0 errors.
2. Append **Decision 35** to `docs/DECISIONS.md` documenting the Permanent Content-Parity Gate (`lint:parity`, `[5d/8]`), strict `prose-only`-only allowlist policy, stale-entry enforcement, fail-closed `DnD35SystemContentSchema` check, and Phase 65 cross-milestone live-pipeline verification.
3. Update `docs/MILESTONES.md`:
   - Mark **Milestone 252** (`Task 252.1` and `Task 252.2`) complete with concise audit summary.
   - Add allowlist-cleanup reminders to **Phase 67 `Tasks 255.1–255.4`** referencing `docs/dnd35e/content_parity_allowlist.json`.
   - Add **Milestone 256 — Deferred Non-PHB & Prestige Class Features Parity** under Phase 67 listing the remaining deferred M238/M239 class features and noting that retiring each entry must also prune its row from `docs/dnd35e/content_parity_allowlist.json` (enforced automatically by `[5d/8] lint:parity`).

---

## 5. Cascading Effects & Dependency Verification

- **Downward Dependencies (`lint:arch`):** Zero changes under `src/` planned (pure `scripts/`, `tests/`, `docs/`, `verify.sh`, `verify.bat`, `package.json`), so `dependency-cruiser` (`src/`) cannot gain any cycle.
- **Script Type-Checking (`lint:scripts`):** Must run `bun run lint:scripts` (`tsc -p tsconfig.scripts.json --noEmit`) in addition to full `bash ./verify.sh` to guarantee zero strict TS errors in `scripts/audit-content-parity/`.
- **Dead Code (`knip`) & Orphan Exports (`lint:orphans`):** `knip.json` treats `scripts/**/*.ts` as entry points; we will keep all exports in `scripts/audit-content-parity/allowlist.ts` actively used by `audit-content-parity.ts` and `tests/scripts/audit_content_parity.test.ts` so `knip` stays 100% clean.
- **Existing Tests (`tests/scripts/audit_content_parity.test.ts`):** All existing M235 assertions stay green while gaining M252 gate assertions.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Allowlist Key Stability (`buildParityAllowlistKey`):** Using `${registry}/${entryId}${subKey ? '.' + subKey : ''}#${code}` decouples allowlist rows from historical Phase 65 milestone buckets (`M238`/`M239`) while still pinning the exact finding `code` (including `ronin.infamy#feature_id_wired_no_json`). If a future refactor changes `ronin.infamy`'s code or wires it, the gate catches the stale key immediately.
2. **Fail-Closed Allowlist File Absence:** If `docs/dnd35e/content_parity_allowlist.json` is deleted or contains invalid JSON, `loadParityAllowlist` returns a non-empty `schemaErrors` list rather than silently defaulting to an empty allowlist (only an explicitly passed `allowlistPath: undefined` or unit-test helper may omit a file on disk).
3. **Deterministic Ordering in `content_parity_allowlist.json` & `CONTENT_PARITY_REPORT.md`:** `content_parity_allowlist.json` entries are sorted lexicographically by `key`, and `evaluateParityGate` preserves deterministic sorting across all output arrays (`blockingFindings`, `allowlistedFindings`, `staleAllowlistEntries`, `blockingDrift`) so consecutive runs are byte-identical.
4. **Windows & Linux Verification Parity:** Both `verify.sh` and `verify.bat` receive identical `[5d/8]` stage labels, timing output, and non-zero exit propagation.
5. **Zero Flaky RNG in Live-Pipeline Regression Tests:** `tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts` seeds `initRNG(...)` deterministically per test and checks deterministic invariants (exact modifiers, tags, flags, DR bypass, save/load equality) rather than probabilistic roll luck.

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Generalizations Against Concrete Design:** Completed (§1).
- [x] **SPOC & Reuse Table:** Completed with Step 1 creating `scripts/audit-content-parity/allowlist.ts` (§2).
- [x] **Declarative Purity & Canonical Schema Audit:** Completed with Zod schemas & litmus test (§3).
- [x] **Cascading Effects & Dependency Check:** Completed (§5).
- [x] **Authentic Live-Pipeline Test Strategy:** Completed (§4 Steps 6–7).
- [x] **Task-Specific Planning Considerations *(Self-Extending)*:** 5 edge cases identified and resolved (§6).
