# Milestone 235 Implementation Plan — Automated Content-Parity Scanner & Baseline Report

> **Phase 2 — Implementation Plan Pass** (`AGENTS.md` §1)
> **Based on confirmed Phase 1 Research:** `docs/research_notes.md`
> **Confirmed User Decisions:**
> - **Q1:** Route both `diseases/` (20) and `poisons/` (48) to **M246** and update `docs/MILESTONES.md` with the verified counts (21 dirs + 12 top-level = 1,762 JSON files; 0 campaign `conditions/` dirs).
> - **Q2:** Extract and share the protocol-tag validation helper from `scripts/run-validator.ts` (zero behavior change to `run-validator.ts`).
> - **Q3:** **Always write both** `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json` on default run (keeping the JSON compact by storing summary counts + actionable non-`wired` findings + campaign drift, omitting clean `wired` rows), plus support `--check` / `--no-write` for non-mutating CI runs (M252) and `--json` for stdout inspection.
> **Status:** Ready for explicit user approval before modifying codebase files.

---

## 1. Architecture & File Layout

All new code lives under `scripts/` (zero runtime `src/` or `public/` changes in M235). Every file stays well under ~250 lines, obeys strict TypeScript (`tsconfig.scripts.json`), uses zero `any`, honors `exactOptionalPropertyTypes: true`, avoids `Math.random()` / `Date.now()`, and has zero dead exports (`knip`).

| File | Action | Responsibility |
| --- | --- | --- |
| `scripts/shared/protocol_tag_validator.ts` | Create | Extracted SPOC from `scripts/run-validator.ts`: `validateCoreProtocolTag`, `scanObjectProtocolTags`. |
| `scripts/run-validator.ts` | Edit | Replace duplicated `checkEnhTag` + `scanProtocolTags` branches with `validateCoreProtocolTag` + `scanObjectProtocolTags` (identical error strings & exit behavior). |
| `scripts/audit-content-parity/types.ts` | Create | Readonly TypeScript interfaces & unions for findings, summaries, drift entries, report, and baseline JSON. |
| `scripts/audit-content-parity/milestone_router.ts` | Create | Deterministic mapper routing all 21 subdirs + 12 top-level files to `M236`–`M251` (with `diseases/` + `poisons/` → `M246`). |
| `scripts/audit-content-parity/src_consumer_index.ts` | Create | Static `src/**/*.ts` literal-tag/feature-ID/ruleKey consumer index + re-export of canonical `protocol_keys.constants.ts` sets. |
| `scripts/audit-content-parity/ruleset_checks.ts` | Create | Loads ruleset content, runs `validateDnD35eSystemContentIntegrity`, extra cross-registry ref checks, extended tag/dead-tag/alias checks, Rule-21-aware affliction check (`resolveAfflictionBehaviorProfile`), and sub-feature prose-only scorer. |
| `scripts/audit-content-parity/campaign_drift.ts` | Create | 3-tier structural drift comparator across all 5 campaigns (grouped by `manifest.rulesetId`, ignoring cosmetic fields) + ref checks for Tier C files. |
| `scripts/audit-content-parity/report_writer.ts` | Create | Pure deterministic emitters for `CONTENT_PARITY_REPORT.md` and `content_parity_baseline.json` (no volatile timestamps). |
| `scripts/audit-content-parity.ts` | Create | CLI entry point + exported `runContentParityAudit()` function; writes both outputs by default, supports `--no-write` / `--check` / `--json`. |
| `docs/MILESTONES.md` | Edit | Sync Phase 65 header, Task 235.1/235.2, M246 (`diseases/` + `poisons/`), and M251 (no campaign `conditions/` dirs). |
| `docs/dnd35e/CONTENT_PARITY_REPORT.md` | Generated | Committed baseline Markdown backlog keyed to M236–M251 + 5-campaign drift matrix. |
| `docs/dnd35e/content_parity_baseline.json` | Generated | Committed structured baseline JSON (summary + actionable findings + drift entries) for M252 regression diffing. |
| `tests/scripts/audit_content_parity.test.ts` | Create | Live-disk smoke & calibration test calling `runContentParityAudit()` directly. |

---

## 2. Phase 2 Checklist

### 2.1 Re-Evaluation of Generalizations Against Concrete Design

| Generalization | Reuse Contract | Explicit Non-Goals | Still Right? |
| --- | --- | --- | --- |
| `scripts/shared/protocol_tag_validator.ts` | Single source of truth for core tag-prefix validation (`trait:`, `armor:`, `load:`, `alignment:`, `lang:`, `bypass:`) and recursive JSON tag walking, returning exact error strings for `run-validator.ts` and raw `(tag, label)` callbacks for `audit-content-parity`. | Does NOT add fatal errors to `run-validator.ts` for `immunity:`, `senses:`, or dead tags during M235. | **Yes** — removes 3x inline duplication immediately and guarantees M235/M252 parity. |
| Modular `scripts/audit-content-parity/*.ts` | Clean split matching `scripts/audit-dnd35e-corpus/`; `runContentParityAudit()` is pure (returns `ParityReport`), while CLI handles flags and disk writes. | Does NOT build a generic plugin framework or alter `src/core/` / `src/rulesets/`. | **Yes** — tiny, testable, zero runtime footprint. |
| Tiered `campaign_drift.ts` | Classifies shared campaign JSON files into Tier A (rule shadow copies — per-ID structural diff), Tier B (world/sim policies — key-count summary), Tier C (campaign-authored content — ref checks only). | Does NOT auto-merge or edit campaign JSONs. | **Yes** — prevents 44/46 hash-diff noise while surfacing real rule drift. |
| Always-written baseline JSON + `--no-write` / `--check` | Default run writes both Markdown + compact JSON (summary + non-`wired` findings + drift). `--check` / `--no-write` skips disk writes (ready for M252 CI). | Does NOT dump clean `wired` rows into JSON (keeps git diffs concise and readable). | **Yes** — strictly better for tracking M236–M251 progress via `git diff`. |

---

### 2.2 SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Core protocol tag validation & JSON walking | **Create (Step 1):** `scripts/shared/protocol_tag_validator.ts` | `scripts/run-validator.ts` (`item_enhancements.json` + modular dirs) & `scripts/audit-content-parity/ruleset_checks.ts` | Eliminates 3x duplicated `if/else` prefix checks and two recursive walkers in `run-validator.ts`. |
| Declared ruleset file registry | **Reuse:** `DND35E_SYSTEM_CONTENT_FILES` + `dnd35e` base content descriptors (`status.json`, `effects.json`) | `scripts/audit-content-parity/ruleset_checks.ts` | Avoids copying the incomplete 10-registry list from `scripts/audit-dnd35e-corpus/registry_index.ts`. |
| Structural & cross-ref integrity | **Reuse:** `validateDnD35eSystemContentIntegrity` (`src/rulesets/dnd35e/dnd35e_validator.ts`) | `scripts/audit-content-parity/ruleset_checks.ts` | Reuses all existing class/feat/skill/spell/domainSpell/race/template/item/affliction checks; only layers missing checks (`deities`, `status`/`effects`/`curesConditions`, `familiars`). |
| Canonical tag sets & prefixes | **Reuse:** `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` & `src/constants/protocol_keys.constants.ts` | `protocol_tag_validator.ts`, `src_consumer_index.ts` | Zero hardcoded tag-member lists in scanner. |
| Affliction behavioral traits (Rule 21) | **Reuse:** `resolveAfflictionBehaviorProfile` (`src/rulesets/dnd35e/afflictions/affliction_profile.ts`) | `ruleset_checks.ts` (`diseases/`, `poisons/` evaluation) | Never false-flags preset-backed diseases/poisons as `prose-only`. |
| Repo root & merge helper | **Reuse:** `mergeSystemContentEntry` (`src/utils/content_bundle.ts`) + `fileURLToPath(import.meta.url)` relative root | `ruleset_checks.ts`, `campaign_drift.ts` | Matches `scripts/run-validator.ts` loading semantics exactly. |

**Step ordering:** Step 1 extracts `scripts/shared/protocol_tag_validator.ts` and updates `scripts/run-validator.ts` **before** building `scripts/audit-content-parity/*` so the new scanner routes through the SPOC from line 1 (old inline walkers in `run-validator.ts` evicted immediately).

---

### 2.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Registry discovery & milestone routing | Hardcoding only 19 dirs or switching on specific content IDs | Iterates `DND35E_SYSTEM_CONTENT_FILES` + base descriptors + on-disk scan; routes via `milestone_router.ts` registry/type/school table with explicit fallback for unknown future dirs | **Yes** — new JSON files & new registries surface automatically. |
| Tag validity & dead-tag detection | Maintaining a separate hardcoded list of known tags in `scripts/` | Derives canonical sets from `protocol_keys.constants.ts` + static literal-tag consumer index scanned directly from `src/**/*.ts` | **Yes** — adding a tag constant or consumer in `src/` updates parity results automatically. |
| Affliction wiring check | Switching on `def.kind === 'disease' \| 'poison' \| ...` | Calls `resolveAfflictionBehaviorProfile(def)` + inspects declarative effect fields (`initialEffects`, `periodicEffects`, `abilityDeltas`, `targetingAndBypass`) | **Yes** — honors Rule 21 and JSON `behaviorProfile` overrides. |
| Prose-only detection | Hardcoding known broken IDs (`if (id === 'still_mind')`) | Scores weighted mechanical prose patterns against structural backing fields (`modifiers`, `ruleOverrides`, `grantedTags`, `immunities`, `effectUnits`, `activatedAbilities`, `resourcePool`, `riders`, `slaUnlocks`, etc.) + `likely-id-wired-in-ts` cross-check | **Yes** — catches newly authored prose-only entries automatically. |
| Campaign drift classification | Hardcoding per-campaign byte diffs | 3-tier filename table (`TIER_A_RULE_SHADOW_FILES`, `TIER_B_POLICY_FILES`, `TIER_C_CONTENT_FILES`) + cosmetic-field ignore set (`fg`, `bg`, `spriteId`, `x`, `y`, `color`) | **Yes** — adding a 6th campaign directory works automatically. |

---

### 2.4 Exact Interface & Integration Snippets

**1. `scripts/shared/protocol_tag_validator.ts`:**
```ts
import {
  BYPASS_TAG_PREFIX,
  normalizeBypassTag,
  VALID_DND35E_ALIGNMENT_TAGS,
  VALID_DND35E_ARMOR_TAGS,
  VALID_DND35E_LOAD_TAGS,
  VALID_DND35E_TRAIT_TAGS,
  VALID_DR_BYPASS_KEYS
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { isValidConsoleLangTag } from '../../src/constants/protocol_keys.constants.ts';

/** Validates a single core protocol tag; returns an exact error message matching `run-validator.ts`, or `undefined`. */
export function validateCoreProtocolTag(tag: string, label: string): string | undefined {
  if (tag.startsWith('trait:') && !VALID_DND35E_TRAIT_TAGS.has(tag)) {
    return `${label} uses unregistered trait tag "${tag}".`;
  }
  if (tag.startsWith('armor:') && !VALID_DND35E_ARMOR_TAGS.has(tag)) {
    return `${label} uses unregistered armor tag "${tag}".`;
  }
  if (tag.startsWith('load:') && !VALID_DND35E_LOAD_TAGS.has(tag)) {
    return `${label} uses unregistered load tag "${tag}".`;
  }
  if (tag.startsWith('alignment:') && !VALID_DND35E_ALIGNMENT_TAGS.has(tag)) {
    return `${label} uses unregistered alignment tag "${tag}".`;
  }
  if (tag.startsWith('lang:') && !isValidConsoleLangTag(tag)) {
    return `${label} uses invalid lang tag "${tag}".`;
  }
  if (tag.startsWith(BYPASS_TAG_PREFIX) && !VALID_DR_BYPASS_KEYS.has(normalizeBypassTag(tag))) {
    return `${label} uses unregistered DR bypass tag "${tag}".`;
  }
  return undefined;
}

/** Recursively walks JSON values and invokes `onTag` for every string leaf with its dot-path label. */
export function scanObjectProtocolTags(
  obj: unknown,
  contextLabel: string,
  onTag: (tag: string, label: string) => void
): void { /* flat array/object traversal */ }
```

**2. `scripts/audit-content-parity/types.ts` (key shapes):**
```ts
export type ParityClassification =
  | 'wired'
  | 'prose-only'
  | 'tag-or-schema-mismatch'
  | 'missing-reference'
  | 'intentionally-narrative';

export type ParityConfidence = 'high' | 'medium' | 'likely-id-wired-in-ts';

export type ParityRemediationKind =
  | 'json-only'
  | 'engine-primitive-gap'
  | 'schema-or-tag-alignment'
  | 'cross-campaign-drift'
  | 'manual-review';

export interface ParityFinding {
  readonly id: string;            // deterministic stable key: `${milestone}|${registry}|${entryId}|${subKey}|${code}`
  readonly milestone: ParityMilestoneId;
  readonly registry: string;
  readonly file: string;          // posix relative path under public/data/
  readonly entryId: string;
  readonly subKey?: string;
  readonly classification: ParityClassification;
  readonly confidence: ParityConfidence;
  readonly remediation: ParityRemediationKind;
  readonly code: string;
  readonly message: string;
  readonly evidence?: string;
}

export interface ParityBaselineJson {
  readonly schemaVersion: 1;
  readonly rulesetFilesScanned: number;
  readonly rulesetDirCount: number;
  readonly rulesetTopLevelCount: number;
  readonly campaignsScanned: ReadonlyArray<string>;
  readonly totalsByClassification: Readonly<Record<ParityClassification, number>>;
  readonly totalsByMilestone: Readonly<Record<ParityMilestoneId, number>>;
  readonly totalsByRemediation: Readonly<Record<ParityRemediationKind, number>>;
  readonly registrySummaries: ReadonlyArray<RegistrySummary>;
  readonly findings: ReadonlyArray<ParityFinding>;          // non-'wired' only (lean git diff)
  readonly campaignDrift: ReadonlyArray<CampaignDriftEntry>;
}
```

**3. `scripts/run-validator.ts` integration:**
- Replace `checkEnhTag` (lines 603–623) and inline `scanProtocolTags` (lines 701–745) with:
  ```ts
  scanObjectProtocolTags(grantedTags, `Ruleset "${rulesetId}" file "item_enhancements.json" (${enhId}.grantedTags)`, (tag, label) => {
    const issue = validateCoreProtocolTag(tag, label);
    if (issue) errors.push(issue);
  });
  ```
  and similarly for `inner` in modular subdirs, keeping the exact wording ``Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}) uses ...``.

---

### 2.5 Cascading Effects & Dependency Check

- **Upstream:** Only imports existing pure modules (`protocol_keys.constants.ts`, `system_content_files.ts`, `dnd35e_validator.ts`, `affliction_profile.ts`, `content_bundle.ts`, `dnd35e_system.types.ts`). Zero circular dependencies.
- **Downstream:** `scripts/run-validator.ts` behavior stays identical (verified via `bun run validate:campaigns`). No `src/` files change, so `docs/SSOT_*.md` and runtime bundles stay untouched.
- **Tooling gates verified:** `tsc -p tsconfig.scripts.json --noEmit` (`lint:scripts`), `knip` (`lint:deadcode` — every export in `scripts/audit-content-parity/*` and `scripts/shared/*` is consumed), `bun test`, `bun run validate:campaigns`, full `./verify.sh`.
- **Lateral:** `docs/MILESTONES.md` updated for Phase 65 inventory & M246/M251 accuracy; `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json` committed as M236–M251's single source of truth.

---

### 2.6 Authentic Live-Pipeline Test Strategy

`tests/scripts/audit_content_parity.test.ts` calls the real `runContentParityAudit()` entry point against real on-disk `public/data/rulesets/dnd35e/` and `public/data/campaigns/` (no synthetic mock registries):
1. Asserts exact inventory coverage: **21 directories + 12 top-level files = 1,762 files** and all **5 campaigns** scanned with zero parse crashes.
2. Asserts **byte-for-byte determinism**: running `renderParityMarkdown` + `renderParityBaselineJson` twice produces identical strings (no volatile timestamps or unstable set ordering).
3. **Positive calibration:** verifies already-fixed entries (`items/necklace_of_adaptation.json`, `spells/heal.json`, `spells/poison.json`, `diseases/filth_fever.json`) do NOT emit stale false-positive defects.
4. **Negative calibration (real live defects):** verifies detection of:
   - `domains/destruction.json` → `prose-only` granted power
   - `classes/shadowcaster.json` → dead/unrecognized `senses:*` / `sustaining_shadow:*` tags
   - `classes/monk.json` → `evasion` flagged `likely-id-wired-in-ts` vs. `still_mind` flagged `prose-only`
   - `immunity:` vs. `immune:` prefix alias drift on class/feature tags
   - `races/dwarf.json` → broad unconditional `saveBonuses` warning
   - `campaignDrift` contains entries for Tier A files (`status.json`, `effects.json`, `fields.json`, `items.json`)
5. **No `run-validator.ts` regression:** verified by running `bun run validate:campaigns` inside `./verify.sh`.

---

### 2.7 Task-Specific Planning Considerations *(Self-Extending)*

1. **Compound `+` tags (e.g., `"effect:poison+vector:inhaled"` in `necklace_of_adaptation.json`):**
   - *Resolution:* Split tag strings on `+` before checking prefixes/consumer index so compound immunity tags validate each atomic part rather than false-flagging `"effect:poison+vector:inhaled"` as an unknown tag.
2. **Non-protocol colon strings inside JSON (`description`, `sourceOrigin`, `spriteId`, `tagAffinities`, `sourcePath`, `levelByAccessTag`, `customStatModifiers.targetStat`):**
   - *Resolution:* Only run protocol-tag / dead-tag validation on **tag-bearing fields** (`grantedTags`, `tags`, `immunities`, `vulnerabilities`, `selfTags*`, `targetTags*`, `effectTags*`, `requiredTargetTags*`, `bypassImmunityTags`, `condition.*Tags*`, `suspendWardTags`) — NOT on `description`, `name`, `message`, `whisperSnippets`, `tagAffinities` keys, or `id` strings! (Meanwhile `run-validator.ts`'s extracted `validateCoreProtocolTag` preserves its exact existing behavior on `inner`.)
3. **Dual-purpose `curesConditions` / `cureStatusIds` vocabularies (`"diseased"` vs `"disease"`, `"poisoned"` vs `"poison"`):**
   - *Resolution:* Check `curesConditions` / `cureStatusIds` against `conditions/` IDs ∪ `status.json` IDs ∪ canonical `status_tag` aliases (e.g., `diseased`, `poisoned`, `unconscious`, `asleep`), marking exact mismatches clearly without flooding on valid status-group tokens.
4. **Windows/POSIX path stability in committed report & baseline JSON:**
   - *Resolution:* Normalize all relative paths with `/` (`replace(/\\/g, '/')`) before sorting and emitting so running on Windows or Linux produces identical `CONTENT_PARITY_REPORT.md` and `content_parity_baseline.json` diffs.
5. **Knip & `run-validator.ts` import graph:**
   - *Resolution:* Keep `scripts/shared/protocol_tag_validator.ts` importing ONLY `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` and `src/constants/protocol_keys.constants.ts` (zero heavy runtime/DOM imports), and ensure every export in `scripts/audit-content-parity/*` is imported and used by `scripts/audit-content-parity.ts` or its siblings.

---

## 3. Execution Order

1. Create `scripts/shared/protocol_tag_validator.ts` and refactor `scripts/run-validator.ts` to use it (preserve identical messages).
2. Create `scripts/audit-content-parity/{types,milestone_router,src_consumer_index,ruleset_checks,campaign_drift,report_writer}.ts`.
3. Create `scripts/audit-content-parity.ts` (always writes Markdown + baseline JSON by default; supports `--check` / `--no-write` / `--json`).
4. Update `docs/MILESTONES.md` (Phase 65 counts, M246 `diseases/` + `poisons/`, M251 note).
5. Run `bun scripts/audit-content-parity.ts` to generate `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json`; inspect sample output for noise/false-positive tuning (max 1 calibration pass if needed).
6. Add `tests/scripts/audit_content_parity.test.ts`.
7. Run `./verify.sh` (all 8 stages) and report results + Phase 4 checklist summary.

---

*Awaiting explicit user approval of `./docs/implementation_plan.md` before modifying codebase files.*
