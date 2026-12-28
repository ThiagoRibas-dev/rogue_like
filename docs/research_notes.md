# Milestone 252 Research Notes — Permanent Parity Gate & Live-Pipeline Regression Verification

> **Phase 1 Status:** Confirmed by User (Q1: allowlist all 72 deferred M238/M239 entries with per-entry rationales, add allowlist-cleanup notes to Phase 67 `Tasks 255.1–255.4`, and add **Milestone 256** for remaining non-subsystem deferred class features; Q2: Option A — `[5d/8] lint:parity` gates live content/allowlist/Tier A&C drift while `[6/8] tests/scripts/audit_content_parity.test.ts` enforces committed report/baseline doc freshness with an actionable hint). Ready for Phase 2 (`./docs/implementation_plan.md`).
> **Scope (`docs/MILESTONES.md`, lines 3199–3205):**
> - **Task 252.1 — CI/Verification Gate & Explicit Allowlist (`scripts/audit-content-parity.ts`, `verify.sh`, `verify.bat`):** Support a documented, minimal allowlist for intentionally narrative or explicitly deferred entries; wire `audit-content-parity.ts` into verification so unreviewed prose-only regressions, dead tag strings, and missing cross-registry references fail fast.
> - **Task 252.2 — Live-Pipeline Tests & SSOT Sync (`tests/dnd35e/`, `docs/SSOT_DND35E.md`, `docs/DECISIONS.md`):** Add live-pipeline tests covering the newly wired class/race/spell/item mechanics through real character creation, level-up, equip, and combat/spell entry points; regenerate SSOT maps and pass all verification stages.

---

## 1. Executive Discovery Summary (Live Codebase State)

### A. Current Content-Parity Corpus Baseline (`bun scripts/audit-content-parity.ts --no-write`)
Measured live against HEAD (`eaa2d575`), runtime **~1.40s**:
- **Ruleset files scanned:** **1,843** JSON files across **21** subdirectories + **12** top-level files (`public/data/rulesets/dnd35e/`).
- **Units evaluated:** **2,511** (class `featureDetails` scored individually).
- **Campaigns scanned:** **5** (`default`, `dnd35e-crypt`, `megacampaign`, `realms-of-shroudgarde`, `shroudgarde`).
- **Unit classifications:**
  - `wired`: **2,315**
  - `intentionally-narrative`: **124**
  - `prose-only`: **72**
  - `tag-or-schema-mismatch`: **0**
  - `missing-reference`: **0**
- **Cross-campaign drift:**
  - `Tier A` (`tier_a_rule_shadow` — mechanical shadow-copy drift / redundant shadow copies): **0**
  - `Tier B` (`tier_b_policy` — intentional scenario/policy key-set divergence): **34** (informational only)
  - `Tier C` (`tier_c_content_ref` — dangling campaign `statusId` / `effectId` references): **0**

### B. Exact Composition of the 72 Remaining `prose-only` Findings
Every single remaining finding across the entire 1,843-file repository belongs exclusively to **M238 (45)** and **M239 (27)** — all 14 other Phase 65 milestones (`M236`, `M237`, `M240`–`M251`) are already at **0 findings**:

| Milestone | Findings | Classes & Feature Counts | Status in `docs/MILESTONES.md` |
| --- | ---: | --- | --- |
| **M238** (Non-PHB Base Classes) | **45** | `archivist` (4), `beguiler` (5), `binder` (1), `duskblade` (6), `favoredsoul` (1: `energy_resistance_10`), `incarnate` (4), `jesterbase` (1), `shadowcaster` (1: `fundamentals_of_shadow`), `soulborn` (2), `soulknife` (3), `spellthief` (1: `steal_spell_grace`), `swordsage` (3), `totemist` (2), `truenamer` (7), `warblade` (4) | Explicitly deferred during M238 (`docs/MILESTONES.md:3100`, *"Honestly deferred (no stubs)"*). |
| **M239** (Prestige Classes) | **27** | `arcane_archer` (4), `dragon_disciple` (2), `duelist` (3), `forestreeve` (1), `fortunesfriend` (1), `jobber` (1), `legendarydreadnought` (2), `loremaster` (2), `mamluk` (1), `ronin` (2 incl. `infamy`), `shadowdancer` (5), `skullclanhunter` (2), `urbansavant` (1) | Explicitly deferred during M239 (`docs/MILESTONES.md:3106–3121`, *"Explicitly deferred (no hollow stubs)"*). |
| **All other milestones (`M236`, `M237`, `M240`–`M251`)** | **0** | — | 100% resolved. |

- **Verified `ronin.infamy` anomaly (`feature_id_wired_no_json`):** `src/` references the word `infamy` in Tier-1 reputation (`src/systems/reputation.system.ts`, `ending_predicates.ts`, `leadership_score.ts`) for the global renown axis (`fame`/`infamy`/`wanted`), **not** for the Ronin class feature (*"-4 penalty on Charisma-based checks with lawful authority"*). `ronin.infamy` is genuinely an explicitly deferred M239 feature, not a TS-wired feature.

### C. Current Gate Gaps in `scripts/audit-content-parity.ts`
1. **Fail-Open CLI (`--check`):** `scripts/audit-content-parity.ts:140` currently treats `--check` solely as an alias for `--no-write` and **always exits `0`**, even if findings or Tier A/C drift exist.
2. **Not Wired Into Verification:** Neither `package.json`, `verify.sh`, nor `verify.bat` invokes `scripts/audit-content-parity.ts`.
3. **No Explicit Allowlist or Stale-Entry Guard:** There is no Zod-validated allowlist schema, no allowlist file, no enforcement preventing non-`prose-only` errors from being allowlisted, and no stale-allowlist-entry check (unlike `scripts/audit-dev-tools.ts:317–325`, which fails immediately whenever an allowlist entry becomes stale).
4. **Silent Schema-Parse Fail-Open Hole (`ruleset_checks.ts:439–440`):**
   - `const parsedSys = DnD35SystemContentSchema.safeParse(rawSystemContent);`
   - When `parsedSys.success === false`, `sys` silently becomes `undefined`, skipping `validateDnD35eSystemContentIntegrity(sys)`, deity domain/weapon checks, and familiar race checks **without emitting any finding**! In a permanent fail-fast gate, a `DnD35SystemContentSchema` parse failure must emit explicit high-confidence `tag-or-schema-mismatch` finding(s) so malformed system content cannot bypass cross-registry checks.

---

## 2. Console Generalization & Anti-Silo Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Parity Allowlist & Gate Evaluator (`scripts/audit-content-parity/allowlist.ts`)** | Reusable Zod-validated allowlist + gate evaluator (`evaluateParityGate`) cleanly decoupled from D&D 3.5e file scanning | Separates pure gate policy (hard-fail classifications, allowlist matching, stale-entry detection, duplicate-ID detection, Tier A/C drift gating) from D&D 3.5e-specific scanning (`ruleset_checks.ts`). Easy to unit-test deterministically in isolation without copying 1,843 JSON files, and directly reusable if a second ruleset cartridge adds a content-parity scanner later. | Do **not** build a generic multi-script meta-framework trying to merge `audit-dev-tools.ts`, `audit-orphan-exports.ts`, `run-validator.ts`, and `audit-content-parity.ts` into one god-runner — each script checks a distinct domain (Zod forms/refs, TS AST exports, campaign schemas, ruleset parity) with its own error shape and CLI contract. | **Generalize cleanly within `scripts/audit-content-parity/`** (pure `allowlist.ts` + `gate.ts` module); do **not** merge unrelated audit scripts. |
| **Allowlist Storage Format (`docs/dnd35e/content_parity_allowlist.json`)** | Declarative JSON file validated by a strict Zod schema (`ParityAllowlistSchema`) | Keeps all allowlisted entries human-auditable, diff-friendly in PRs, and co-located with `CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json` (zero TS edits needed when retiring an allowlist entry after wiring a deferred feature). Mirrors the JSON-first discipline of `docs/ssot/ssot_*.json`. | Do **not** allow freeform wildcards (`*` globs) or allowlisting of `missing-reference`, `tag-or-schema-mismatch`, `tier_a_rule_shadow`, or `tier_c_content_ref`. Every allowlist entry must name one exact finding and carry a non-empty `rationale` + explicit `category` (`'intentionally-narrative' \| 'deferred-mechanic'`). | **Adopt strict JSON allowlist + Zod schema**; ban wildcards and hard-forbid non-`prose-only` allowlisting. |
| **End-to-End Phase 65 Live-Pipeline Suite (`tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts`)** | Shared authentic test harness exercising real builder, progression, equip, spell, combat, affliction, and save/load APIs | Verifies cross-milestone interactions (M236–M251) working *together* on the same actor/state rather than isolated per-milestone tests, including serialization round-trip integrity (`serializeGameState` / `deserializeGameState`). | Do **not** add runtime code to `src/` just for tests (`lint:orphans` + `AGENTS.md` Rule 14) and do **not** duplicate unit-level edge-case matrices already covered in `m236`–`m251` suites. Keep test helpers local to `tests/`. | **Create focused cross-milestone live-pipeline regression test suite** with zero `src/` test-only exports. |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

Grep & file inspection across `scripts/`, `verify.sh`, `verify.bat`, `package.json`, and `src/rulesets/dnd35e/`:

| Operation / Concern | Existing Canonical SPOC | Current Usage & Findings | M252 Action |
| --- | --- | --- | --- |
| **Core Protocol Tag Validation** (`trait:`, `armor:`, `load:`, `alignment:`, `lang:`, `bypass:`) | `scripts/shared/protocol_tag_validator.ts` (`validateCoreProtocolTag`) | Already shared by both `scripts/run-validator.ts` and `scripts/audit-content-parity/tag_and_prose_checks.ts`. Zero duplication. | **Reuse as-is.** |
| **D&D 3.5e Cross-Registry Referential Integrity** | `src/rulesets/dnd35e/dnd35e_validator.ts` (`validateDnD35eSystemContentIntegrity`) | Already invoked by `scripts/audit-content-parity/ruleset_checks.ts:467`, **except** silently skipped when `DnD35SystemContentSchema.safeParse` fails (`line 439`). | **Extend `ruleset_checks.ts`** to emit `system_content_schema_invalid` (`tag-or-schema-mismatch`) findings whenever `parsedSys.success === false`. |
| **Stale Allowlist Enforcement Pattern** | `scripts/audit-dev-tools.ts:317–325` (`matchedAllowlist` diff check) | Proven repo convention in `[5c/8] lint:devtools`: every allowlisted item must match at least one live target or the check fails. | **Mirror identical stale-entry contract** in `scripts/audit-content-parity/` (`staleAllowlistEntries`). |
| **Verification Pipeline & Script Entry Points** | `package.json` (`lint:orphans`, `lint:devtools`), `verify.sh` (`[5b/8]`, `[5c/8]`), `verify.bat` (`[5b/8]`, `[5c/8]`) | Both `verify.sh` and `verify.bat` stay 1:1 mirrored; `[5c/8]` fails fast before `[6/8] bun test` and `[7/8] build`. | **Add `lint:parity`** (`bun scripts/audit-content-parity.ts --check`) in `package.json` and wire **`[5d/8]`** identically into both `verify.sh` and `verify.bat`. |
| **SSOT Registry Validation & Markdown Generation** | `scripts/ssot_parity.ts` (`validateSsotRegistries`), `scripts/map-codebase.ts` (`bun run map:ssot`) | `ssot_parity.ts` validates `src/` files only (`docs/ssot/ssot_{console,dnd35e,classic}.json` → `docs/SSOT_*.md`). Already runs inside `[8/8] run-validator.ts`. | **Run `bun run map:ssot`** and verify 0 SSOT parity errors across all 3 registries/docs. |
| **Deterministic Baseline Report & Drift Verification** | `scripts/audit-content-parity.ts`, `report_writer.ts`, `tests/scripts/audit_content_parity.test.ts` | `audit_content_parity.test.ts` already asserts byte-identical match between live scanner output and committed `CONTENT_PARITY_REPORT.md` + `content_parity_baseline.json`. | **Extend** `report_writer.ts`, `types.ts`, and `audit_content_parity.test.ts` to surface allowlisted vs. blocking counts and add negative/positive gate calibration tests. |

---

## 4. Three-Tier & Declarative Purity Check

- **Tier 1 (Console / Verification Tooling — `scripts/audit-content-parity/`, `verify.sh`, `verify.bat`, `package.json`):** Generic allowlist schema (`ParityAllowlistSchema`), pure gate evaluator (`evaluateParityGate`), and CLI exit-code enforcement (`--check`). Zero Tier 3 content IDs hardcoded in TypeScript (all deferred IDs live exclusively in declarative JSON `docs/dnd35e/content_parity_allowlist.json`!).
- **Tier 2 (Ruleset Cartridge — `src/rulesets/dnd35e/`):** Unchanged runtime engine (unless live-pipeline cross-milestone testing in Task 252.2 uncovers a real engine defect, in which case we fix it cleanly through the canonical Tier 2 SPOC).
- **Tier 3 (System Content & Allowlist Data — `docs/dnd35e/content_parity_allowlist.json`):** Pure JSON registry of explicitly reviewed entries with category + rationale.

### "New Content Mod" Litmus Test
> *"If a campaign or ruleset author adds a brand-new JSON entry tomorrow (spell, feat, class feature, item, disease, poison, status, campaign override) without editing any `.ts` file, what happens?"*
1. **Properly wired JSON:** Passes `bun run lint:parity` automatically with zero `.ts` or allowlist edits.
2. **Unreviewed prose-only JSON:** **Fails fast** at `[5d/8]` with exact finding ID, file path, matched prose signals, and actionable remediation hint.
3. **Dead tag / invalid core tag / unknown `ruleKey` / `immunity:` drift / schema parse error:** **Fails fast** at `[5d/8]` and **cannot** be silenced via the allowlist.
4. **Missing cross-registry reference / Tier A shadow drift / Tier C dangling campaign ref:** **Fails fast** at `[5d/8]` and **cannot** be silenced via the allowlist.
5. **Author later wires an allowlisted deferred feature in JSON:** **Fails fast** on the now-stale allowlist entry, forcing immediate cleanup of the allowlist so technical debt shrinks monotonically!

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| **Add `docs/dnd35e/content_parity_allowlist.json` + Zod schema + `evaluateParityGate`** | `scripts/audit-content-parity.ts` (`runContentParityAudit`), `tests/scripts/audit_content_parity.test.ts` | `CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json` (must stay deterministic & schema-coherent); `knip` (`scripts/**/*.ts` are entries); `tsc -p tsconfig.scripts.json` (`lint:scripts`) | Future Phase 66/67 content milestones: wiring any M238/M239 feature automatically flags its stale allowlist row for deletion. |
| **Make `--check` exit non-zero on blocking findings / Tier A/C drift / stale or invalid allowlist** | `package.json` (`lint:parity`), `verify.sh` (`[5d/8]`), `verify.bat` (`[5d/8]`) | Every future `./verify.sh` / `.\verify.bat` run (+~1.4s total runtime) fails fast before `[6/8]` tests if unreviewed content regressions exist. | `AGENTS.md` / `docs/DECISIONS.md` / `docs/MILESTONES.md` documentation of the permanent gate. |
| **Emit finding on `DnD35SystemContentSchema.safeParse` failure in `ruleset_checks.ts`** | `scanDnD35eRuleset` callers (`audit-content-parity.ts`, unit tests) | Ensures broken system content JSON cannot silently bypass `validateDnD35eSystemContentIntegrity` inside `--check`. | Complements `[8/8] run-validator.ts` earlier in the pipeline (`[5d/8]`). |
| **Add cross-milestone live-pipeline test (`tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts`)** | Imports only live public/engine entry points (`applyCharacterCreationToPlayer`, `applyLevelUpToActor`, `executeDnD35eSpellCast`, `resolveDnD35eMeleeAttack`, `serializeGameState`, etc.) | `[6/8] bun test` and `[5b/8] lint:orphans` (zero new `src/` test-only exports) | Validates Phase 65 end-to-end coherence across M236–M251; exposes any latent cross-system interaction bug. |
| **Regenerate SSOT maps & record ADR (`docs/SSOT_*.md`, `docs/DECISIONS.md`, `docs/MILESTONES.md`)** | `bun run map:ssot` (`scripts/map-codebase.ts`) | `[8/8] run-validator.ts` (`validateSsotRegistries` 0 errors) | Keeps `docs/SSOT_DND35E.md`, `docs/SSOT_CONSOLE.md`, `docs/DECISIONS.md`, and `docs/MILESTONES.md` synchronized at Phase 65 closeout. |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

### Consideration 1 — Disposition of the 72 Remaining M238 & M239 Findings
- **Investigation:** All 72 remaining findings across the 1,843-file corpus are the exact M238 (45 non-PHB base class features) and M239 (27 prestige class features) features that were explicitly audited and documented as *"deferred (no hollow stubs)"* during M238 and M239. Zero other milestones have any findings.
- **Question for User Confirmation:** Should Milestone 252 record all **72** explicitly deferred M238/M239 entries in `docs/dnd35e/content_parity_allowlist.json` under `category: 'deferred-mechanic'` (with per-entry rationale and deferred scope note, leaving **0** unallowlisted blocking findings and preserving our no-hollow-stubs discipline), **OR** would you like to wire any specific subset of them before locking the allowlist?
  - *Recommendation:* Allowlist all 72 cleanly with individual `deferred-mechanic` rationales in `content_parity_allowlist.json`. Milestone 252's mandate is locking in the permanent gate and verifying Phase 65 live pipelines (not re-opening M238/M239 new-engine-primitive work), and stale-entry enforcement guarantees that the moment any deferred feature is implemented in a future milestone, the gate forces removing its allowlist row.

### Consideration 2 — Strict Allowlist Policy (What Can vs. Cannot Be Allowlisted)
- **Investigation:** Allowing arbitrary finding IDs in an allowlist would let dead tags or broken references hide behind an exception.
- **Proposed Hard Rules:**
  1. **Allowlistable ONLY:** `classification === 'prose-only'` (with required `category: 'intentionally-narrative' | 'deferred-mechanic'` and non-empty `rationale` >= 10 chars).
  2. **NEVER Allowlistable (Always Hard-Fail):**
     - `tag-or-schema-mismatch` (dead tags, invalid core tags, unknown `ruleKey`, `immunity:` prefix drift, `DnD35SystemContentSchema` parse failures)
     - `missing-reference` (unknown domains, weapons, conditions, statuses, races, templates, feats, spells, afflictions)
     - `tier_a_rule_shadow` (mechanical shadow-copy drift or redundant shadow copies across campaigns)
     - `tier_c_content_ref` (dangling `statusId`/`effectId` references in campaign `fields.json`, `items.json`, `effects.json`, `reactions.json`)
  3. **Strict Hygiene Failures (Always Hard-Fail):**
     - **Stale allowlist entries** (an allowlisted ID that no longer appears in live findings)
     - **Duplicate allowlist IDs** or **invalid allowlist JSON schema**
     - **Misclassified allowlist entries** (an allowlisted ID pointing to a non-`prose-only` finding)
  4. **Informational Only (Never Fail):** `tier_b_policy` campaign drift (34 intentional scenario/policy key-set divergences across campaigns) and `intentionally-narrative` unit counts (124 units with zero mechanical-prose signals).

### Consideration 3 — Allowlist Key Format & Report/Baseline Transparency
- **Investigation:** `ParityFinding.id` is deterministic and structured as `${milestone}|${registry}|${entryId}|${subKey}|${code}` (e.g., `M238|classes|soulborn|incarnum_defense|prose_only_feature`).
  - *Trade-off:* Keying the allowlist directly by exact `findingId` is zero-ambiguity (matches `content_parity_baseline.json` 1:1 and immediately catches if a finding's `code` changes, e.g., from `prose_only_feature` to `invalid_core_tag`). However, if `milestone_router.ts` ever re-routes an entry, `id` changes (which is actually desirable — it triggers a stale-entry review!).
  - *Alternative:* Key by `${registry}/${entryId}` (+ optional `.${subKey}`) + `code` (milestone-agnostic).
  - *Recommendation:* Key by **canonical tuple `(registry, entryId, subKey?, code)`** (or stable milestone-free target key `classes/soulborn.incarnum_defense#prose_only_feature`, derived by one SPOC helper `buildParityAllowlistKey(finding)`), because Phase 65 milestone IDs (`M236`–`M251`) are historical cleanup buckets, whereas `(registry, entryId, subKey, code)` stays clean and readable for all future post-Phase-65 content!
- **Report Transparency (`CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json`):**
  - Keep `schemaVersion` bumped cleanly (or add optional/additive `allowlistedFindingsCount`, `blockingFindingsCount`, `allowlistedFindingIds`, `staleAllowlistKeys` fields — keeping `findings` honest so the report clearly distinguishes **72 allowlisted deferred entries** vs. **0 unallowlisted blocking findings**!).
  - Wait: keeping `findings` in `content_parity_baseline.json` with an `allowlisted?: { category, rationale }` or separate summary table in `CONTENT_PARITY_REPORT.md` makes the backlog 100% visible (nothing swept under the rug) while making `blockingFindingsCount === 0` immediately scannable!

### Consideration 4 — `--check` Gate Behavior vs. Committed Report/Baseline Freshness
- **Investigation:** `tests/scripts/audit_content_parity.test.ts:100–113` already asserts that `CONTENT_PARITY_REPORT.md` and `content_parity_baseline.json` are byte-identical to `runContentParityAudit(REPO_ROOT)`.
- **Question:** Should `bun scripts/audit-content-parity.ts --check` (stage `[5d/8]`) strictly enforce **live content parity** (blocking findings, Tier A/C drift, allowlist validity/staleness) while leaving committed-report byte-identity in `[6/8] tests/scripts/audit_content_parity.test.ts`, OR should `--check` also fail if `CONTENT_PARITY_REPORT.md` / `content_parity_baseline.json` are out of date?
  - *Analysis:* If `--check` gates **live content parity** (0 blocking findings, 0 Tier A/C drift, 0 stale/invalid allowlist entries) AND optionally accepts `--check-docs` (or checks baseline freshness too), wait — during normal editing, if someone wires a new spell (`wired: +1`), `CONTENT_PARITY_REPORT.md` unit totals change by `+1`. Having `audit_content_parity.test.ts` catch stale report docs in `[6/8]` (with a clear hint: *"run `bun scripts/audit-content-parity.ts` to refresh baseline docs"*) keeps `[5d/8] lint:parity` focused purely on **content/allowlist regressions** (and fast/clean for single-purpose CI checks), OR `--check` can check both in one place.
  - *Recommendation:* Keep `--check` focused on **live content parity + allowlist hygiene + Tier A/C drift** (zero false noise when adding valid new wired content before regenerating docs), while `tests/scripts/audit_content_parity.test.ts` continues enforcing deterministic committed-report freshness in `[6/8]`!

### Consideration 5 — Authentic Cross-Milestone Live-Pipeline Test Coverage (Task 252.2)
- **Audit of existing Phase 65 suites (`m236`–`m251`, 17 files):** Each individual milestone already has strong live-pipeline tests for its own scope. The genuine uncovered surface is **multi-milestone composition + full lifecycle round-tripping** plus **permanent gate negative/positive calibration**:
  1. **Cross-Milestone Hero & Encounter Composition (`tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts`):**
     - **Scenario A (Builder → Chronological Level-Up → Equip → Buff → Combat → Save/Load):** Construct a real Dwarf Cleric (`applyCharacterCreationToPlayer` + chronological `applyLevelUpToActor` with M236 wired Domains + M240 scoped saves/immunities + M243/M244 feats + M250 Mithral armor / `Crystal of Return` / `Holy` weapon / `Belt of Dwarvenkind`), cast M247–M249 spells (`Protection from Evil`, `Keen Edge`, `Align Weapon`, `Haste`) through `executeDnD35eSpellCast`, resolve live combat & saving throws against an evil undead/fiend, apply an M246 disease/poison + M251 `limping`/`divine_blessing` status, verify every stacked modifier/ward/multiplier projects accurately, then round-trip through `serializeGameState` / `deserializeGameState` and re-verify identical DAG & combat invariants!
     - **Scenario B (Multiclass Non-PHB/Prestige + ToB Stance + Dragon/Monster Live Interaction):** Real creation + chronological level-up of a Martial/Prestige hero (`Crusader`/`Duelist` or `Shadowdancer` with M245 ToB stance + M248 `Mirror Image` / `Blur` + M250 alchemical splash weapon) engaging a live M242 True Dragon (reversible age-category progression + Frightful Presence aura + breath weapon) through live combat/spell/save entry points.
     - **Scenario C (Real Campaign Hydration Across Shipped Campaigns):** Verify `dnd35e-crypt` and `realms-of-shroudgarde` hydrate canonical SRD items/statuses/effects cleanly with zero shadow drift and functional live status multipliers + reactions.
  2. **Permanent Parity Gate Calibration (`tests/scripts/audit_content_parity.test.ts`):**
     - Negative tests proving `evaluateParityGate` + temp-dir fixture runs **hard-fail** on: (a) unallowlisted `prose-only` entry, (b) `dead_tag_no_src_consumer` / `invalid_core_tag` (even if placed in allowlist!), (c) `missing-reference` (even if placed in allowlist!), (d) `Tier A` / `Tier C` campaign drift, (e) stale allowlist entry, (f) duplicate/malformed allowlist entry, and (g) `DnD35SystemContentSchema` parse failure.
     - Positive test proving the real repository passes `evaluateParityGate` with **0 blocking findings**, **72 allowlisted deferred entries**, **0 stale allowlist entries**, **0 Tier A/C drift**, and **exit code 0** from `bun scripts/audit-content-parity.ts --check`.

---

## Phase 1 Research Checklist

- [x] **Console Generalization & Anti-Silo Trade-Off Check:** Completed with Decision Table (§2).
- [x] **Existing Primitives & Fragmentation Audit (SPOC):** Completed across `scripts/`, `verify.sh`, `verify.bat`, `package.json`, and `dnd35e_validator.ts` (§3).
- [x] **Three-Tier & Declarative Purity Check:** Completed with "New Content Mod" Litmus Test (§4).
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`):** Completed with Matrix (§5).
- [x] **Task-Specific Research Considerations *(Self-Extending)*:** Added and investigated 5 M252-specific considerations (§6).
