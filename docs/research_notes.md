# Phase 1 Research Notes — Milestone 225: Canonical Campaign Manifest SPOC, Playtest Bridge, Dynamic Defaults & Responsive Validation

**Milestone:** M225 (`Phase 63: Self-Adapting Campaign Editor, Cartridge Tooling & In-Game Dev Console Overhaul`)  
**Scope:** Tasks `225.1` – `225.4` (`CAMPAIGN_SCHEMA_REGISTRY` SPOC, Playtest Bridge hygiene & quota safety, `resolveCampaignDefaults` SPOC + painter/simulator/quick-fix/matrix bug fixes, and debounced/non-blocking validation pipeline).  
**Status:** Phase 1 Research Pass complete — awaiting confirmation alongside `./docs/implementation_plan.md`.

---

## 1. Problem Space & Root-Cause Discovery

Auditing the Campaign Editor (`src/editor/`, `src/rendering/editor/`, `src/rendering/ui/editor/`) against the Console loader (`src/core/loader.ts`), session bootstrap (`src/core/session/session_dom.ts`, `src/core/bootstrap.ts`, `src/core/bootstrap_sandbox.ts`), and all shipped campaigns (`default`, `realms-of-shroudgarde`, `dnd35e-crypt`) revealed **four structural root causes** behind 14 distinct bugs:

1. **Fragmented Campaign File Lists (4 Parallel Copies):**
   - `src/core/loader.ts` maintains **two separate hardcoded lists**: `requiredFilenames`/`optionalFilenames` (lines 298–353, stopping at `demographic_profiles.json` — **silently ignoring 22 M219 JSON files** on standalone disk load!) and `MOD_OPTIONAL_CAMPAIGN_FILES` (lines 33–107, 73 entries).
   - `src/editor/workspace_file_service.ts` maintains a 3rd list (`CAMPAIGN_FILES`, lines 13–92, 74 entries, conflicting on `trigger_templates.json` optionality).
   - `src/rendering/editor/editor_config.ts` maintains a 4th list (`CAMPAIGN_CATEGORY_META`, lines 74–155), exposing transient runtime cache `triggerBuckets` and non-persisted `systemContent` as editable tabs.
   - `src/editor/command_palette_index.ts` manually filters out `triggerBuckets` and `systemContent` (line 87).
   - `src/core/loader.ts:462–469` merges `rulesetBase` (`items`, `effects`, `entities`, `status`) + `systemContent.items` directly into `CampaignData`, whereas `writeCampaignToZip()` dumps those merged dictionaries verbatim (bloating D&D 3.5e ZIPs with hundreds of Tier-2/3 SRD records), and `readCampaignFromZip()` / `loadFromIDB()` / `rulesetId` switches never call `loadRulesetBaseContent()`.
   - Switching `manifest.rulesetId` (`ZodFormPrimitives.tsx:295–303`) only writes `/systemContent` when `Object.keys(sysContent).length > 0`, so switching `dnd35e -> classic` **never removes** stale D&D 3.5e `systemContent`.
   - `public/data/campaigns/*/keybinds.json` exists in all 3 shipped campaigns and is fetched by `src/core/settings.ts:268`, but is unacknowledged by workspace ZIP I/O.

2. **Playtest Bridge Session Leakage, Quota Overflow & Boot Parity:**
   - `playtest_bridge.ts:51–57` serializes the entire `CampaignData` — **including `systemContent`** (3.23 MB raw on disk for `dnd35e`, 4–6+ MB after Zod defaults / UTF-16) — into `sessionStorage['editor_active_document']`, risking `QuotaExceededError` on Chromium/Firefox (5 MB limit).
   - `clearEditorPlaytestActive()` (`playtest_bridge.ts:89–92`) removes `editor_playtest_active` but **never removes `editor_active_document`**. Because `loadCampaignWithChain()` (`loader.ts:236–251`) unconditionally returns `editor_active_document` on `depth === 0`, clicking Play Test once hijacks:
     - `EditorSplash.tsx:73` (`loadCampaign(entry.id)` — opening another bundled campaign loads the stale playtest doc),
     - `CampaignEditor.exportModPatchZipWorkspace()` (`campaign_editor.ts:275` — `loadCampaign(baseCampaignId)` diffs the campaign against *itself*, emitting an empty mod patch!), and
     - Main Menu `startSelectedCampaign()` (returns the stale playtest doc instead of the chosen campaign).
   - `session_dom.ts:357–365` launches playtest with hardcoded `'default'` campaignId and omits `applyCartridgeNewGameHook(newState)`, `applySettingsToDOM()`, and `markAllDomainsDirty()`.
   - `session_dom.ts:373` (`PlaySandboxEncounter` from `DirectorSandbox`) calls `startSandboxEncounter('default', ...)` instead of booting the active editor `CampaignData`.

3. **Hardcoded Content IDs & Broken Assumptions Across Visual Tools & Simulators:**
   - **Zero** shipped campaigns (`default`, `realms-of-shroudgarde`, `dnd35e-crypt`) or `createBlankSlateCampaign()` define a tile ID named `'floor'` (they use `stone_floor`, etc.). Yet `'floor'` is hardcoded in `AreaStaticPainter.tsx:298` (`Initialize Static Map`), `arena_state_factory.ts:144` (default `AiArena` map), and `balance_simulator.ts:210` (combat/hunger arena), causing invalid tiles / unwalkable grids!
   - `DirectorSandbox.tsx:138`, `fuzzer_mock_state.ts:175`, and `bootstrap_sandbox.ts:86` all look up the player via `e.tags?.includes('actor') && e.roleTags?.includes('protein')`. In the Encounter Director's meal-course metaphor, **`'protein'` tags hostile bruiser monsters** (`orc`, `goblin_brute`, `troll`, etc.) — NOT the player! All three sites accidentally spawn a monster as the player!
   - `balance_simulator.ts:49–50` hardcodes `'player'` and `'orc'`, with no combatant selector in `BalanceLab.tsx`.
   - `AreaEditor.tsx:59` and `AreaStaticPainter.tsx:246` pass `basePath` (JSON Pointer `"/areas/starting_area"`) into `createDisplay(doc, basePath, ...)`, which expects a URL asset prefix (`"/data/campaigns/<id>"`), causing 404s for campaign-local spritesheets.
   - `DialogueSimulatorPanel.tsx:70–85` builds `mockState.components` as `Map<EntityId, Component[]>` (arrays!) instead of `Map<EntityId, ComponentBag>` (objects keyed by `ComponentType`), so `getComponent()` always returns `undefined`.
   - `validation_quick_fixes.ts:43–62, 147–166` allows creating `'factions'` as an asymmetric `{}` stub and attempts `add /<arrayCategory>/<id>` on array-backed categories (`rumorPropagation`, `knowledgePropagation`, `relationshipThresholds`).
   - `FactionMatrixEditor.tsx:136` emits `op: 'replace'` instead of `op: 'add'`, failing if a sparse matrix cell key is absent.

4. **Main-Thread UI Freeze on Edits:**
   - `editor_store.ts:108–113` invokes `validateCampaign(doc)` on every non-coalesced edit (dropdown, checkbox, add/remove). `campaign_validator.ts:974` runs **`validateWithFuzzer(campaign)` (5 runs × 100 turns = 500 simulated turns synchronously on the UI thread!)** inside `validateCampaign()`.
   - `campaign_editor.ts:384–401, 444` runs full `CampaignDataSchema.safeParse(this.doc)` synchronously on *every keystroke*, even during coalesced typing.

---

## 2. Phase 1 Research Checklist

### [x] 1. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| 4 duplicate campaign file/category lists (`loader.ts`, `workspace_file_service.ts`, `editor_config.ts`, `command_palette_index.ts`) | **Tier-1 `CAMPAIGN_SCHEMA_REGISTRY`** (`src/constants/campaign_manifest.constants.ts`) typed as `Readonly<Record<keyof CampaignData, CampaignCategoryDescriptor>>` | Eliminates permanent drift between disk loader, mod loader, ZIP I/O, editor tabs, and command palette. Adding a new `CampaignData` key enforces 1-line registration via `tsc`. Also carries `tier: 'primary' \| 'vocabulary'` and `storage: 'file' \| 'transient' \| 'ruleset_hydrated'` for M227 & M228 `audit-dev-tools.ts`. | Keep Zod schemas in `src/types/campaign.types.ts` and custom UI component bindings in `EditorWorkspace.tsx` (do not put React/Preact components or runtime functions in `constants/` to obey `.dependency-cruiser.cjs` `downward-foundation-layer`). | **GENERALIZE (Tier 1 Constant SPOC)** |
| Hardcoded `'floor'`, `'orc'`, `'player'`, and broken `basePath` across 7 editor/core/simulator sites | **Tier-1 `resolveCampaignDefaults(doc)`** (`src/utils/campaign_defaults.ts`) | Pure leaf utility legally importable from `core/`, `actions/`, `systems/`, `editor/`, and `rendering/` (zero `headless-simulation-purity` violations). Immediately works for any custom campaign or ruleset (including M228 Dev Console spawner defaults). | Must remain deterministic and pure (no `fetch`, no `Math.random`, no ruleset branching). Never invent fake tile/entity IDs if a campaign is truly empty—return `undefined` when absent and let callers handle empty campaigns cleanly. | **GENERALIZE (Tier 1 Leaf Utility SPOC)** |
| Playtest document staging + `sessionStorage` quota overflow | **Tier-1 `prepareCampaignForTransfer()` + IDB fallback in `playtest_bridge.ts` & `loader.ts`** | Reuses the exact same `stripUnmodifiedRulesetBaseRecords` + `stripTransientThemeHydration` pipeline needed by ZIP export (`workspace_file_service.ts`) and IDB `installCampaign` (`campaign_store.ts`), keeping payloads compact (~300 KB vs 5+ MB) and safe across all rulesets. | Do NOT replace `sessionStorage` entirely with IDB for small docs—existing tests (`m219_track_e1_bootstrap_persistence_io.test.ts:195`) and synchronous `isEditorPlaytestSession()` checks depend on `sessionStorage`. Strip `systemContent`/`triggerBuckets` first, and only spill over to IDB (`__idb:__playtest_staging__`) if payload exceeds a safe char threshold or `setItem` throws `QuotaExceededError`. | **GENERALIZE (Shared Dehydration/Rehydration SPOC + Safe IDB Spillover)** |
| Decoupling synchronous fuzzer from live validation | **`ValidateCampaignOptions { includeFuzzer?: boolean }`** on `validateCampaign(campaign, options)` | Preserves full default behavior (`includeFuzzer: true`) for CLI `scripts/run-validator.ts`, CI, and all 13+ existing tests, while allowing live editor edits (`editor_store.ts`) to run fast structural/link validation (`includeFuzzer: false`) and triggering worker-offloaded Fuzzer QA explicitly via `ValidationDock` / `NarrativeFuzzer`. | Do NOT remove fuzzer validation from `run-validator.ts` or default `validateCampaign(doc)` calls in tests—only opt out during interactive live-edit loops and offer a dedicated `"Run Fuzzer QA"` button in `ValidationDock` (using existing `runFuzzerOffload`). | **GENERALIZE (Options Parameter on Canonical Validator SPOC)** |
| Symmetric Faction Matrix creation/update | **`buildAddFactionOps()` / `buildSetFactionRelationOps()`** pure helper in `src/editor/faction_matrix_ops.ts` (or in `validation_quick_fixes.ts` + `FactionMatrixEditor.tsx`) | Shared between `FactionMatrixEditor` and `ValidationQuickFix` so quick-fixing a missing faction produces a valid symmetric matrix row + column instead of a broken `{}` stub. | Keep tiny & focused on RFC 6902 patch generation; no UI logic inside it. | **GENERALIZE (Small Shared Patch Helper)** |

---

### [x] 2. Existing Primitives & Fragmentation Audit (SPOC)

Grep across `src/`, `tests/`, and `scripts/` confirmed the exact fragmentation sites:

1. **Campaign File & Category Manifest (4 fragmented copies):**
   - `src/core/loader.ts:16–107` (`REQUIRED_BASE_CAMPAIGN_KEYS`, `MOD_OPTIONAL_CAMPAIGN_FILES`)
   - `src/core/loader.ts:298–353` (`requiredFilenames`, `optionalFilenames` — missing 22 files!)
   - `src/editor/workspace_file_service.ts:13–92` (`CAMPAIGN_FILES` — `triggerTemplates` required instead of optional)
   - `src/rendering/editor/editor_config.ts:74–155` (`CAMPAIGN_CATEGORY_META` — leaks `triggerBuckets` & editable `systemContent`)
   - **Consolidation:** Create `src/constants/campaign_manifest.constants.ts` (`CAMPAIGN_SCHEMA_REGISTRY`) and route all 4 consumers (plus `command_palette_index.ts` and `normalizeInstalledCampaignData`) through it. Export `CAMPAIGN_FILES` from `workspace_file_service.ts` as a derived projection so `tests/world/settlement_demographics_cohorts.test.ts:460` stays green.

2. **Campaign Ruleset Hydration & Dehydration (3 fragmented paths):**
   - `src/core/loader.ts:450–469` (disk load: merges `loadRulesetBaseContent` + `loadRulesetSystemContent`)
   - `src/editor/workspace_file_service.ts:94–107` (ZIP import: calls `loadRulesetSystemContent` ONLY — misses `loadRulesetBaseContent`!)
   - `src/editor/campaign_editor.ts:156–168` (`loadFromIDB`: calls `hydrateCampaignSpritePacks` ONLY — misses `normalizeInstalledCampaignData`, `loadRulesetBaseContent`, and `loadRulesetSystemContent`!)
   - `src/rendering/ui/editor/forms/ZodFormPrimitives.tsx:295–303` (`rulesetId` change: calls `loadRulesetSystemContent` only, never clears old `systemContent`, never loads `loadRulesetBaseContent`)
   - **Consolidation:** Create one canonical SPOC `hydrateCampaignForRuleset(campaign, options)` and `dehydrateCampaignForPersistence(campaign, rulesetBase?, systemContentItems?)` in `src/core/loader/campaign_hydration.ts` (reusing `deepEqualJson` exported from `src/utils/campaign_mod_merge.ts` and `stripTransientThemeHydration` from `src/utils/sprite_pack.ts`).

3. **Walkable Floor Tile & Default Player/Hostile/Asset Lookup (7 fragmented hardcoded sites):**
   - `AreaStaticPainter.tsx:298` (`'floor'`), `arena_state_factory.ts:144` (`'floor'`), `balance_simulator.ts:210` (`'floor'`)
   - `DirectorSandbox.tsx:138` (`roleTags?.includes('protein')`), `fuzzer_mock_state.ts:175` (`roleTags?.includes('protein')`), `bootstrap_sandbox.ts:86` (`roleTags?.includes('protein')`), `balance_simulator.ts:49–50` (`'player'`, `'orc'`)
   - `AreaEditor.tsx:59` & `AreaStaticPainter.tsx:246` (`basePath` JSON Pointer passed as URL prefix)
   - **Consolidation:** Create `src/utils/campaign_defaults.ts` (`resolveCampaignDefaults(doc)`, `resolveCampaignAssetBasePath(doc)`). Route all 9 sites through it.

4. **Playtest Session Lifecycle (5 call sites):**
   - `playtest_bridge.ts` (`stageEditorPlaytestLaunch`, `clearEditorPlaytestActive`, `returnToEditorFromPlaytest`)
   - `loader.ts:236–251` (`loadCampaignWithChain` reading `editor_active_document`)
   - `session_dom.ts:209–214, 249–253, 289–292, 325–376`
   - `EditorSplash.tsx:73` & `campaign_editor.ts:275` & `workspace_file_service.ts:177`
   - **Consolidation:** Centralize playtest staging/reading/clearing in `playtest_bridge.ts` + explicit `LoadCampaignOptions { ignoreEditorSessionOverride?: boolean }` in `loader.ts`.

5. **Validation Call Sites:**
   - `editor_store.ts:98, 102–114, 117–134` (live edit triggers — currently synchronous schema parse on every keystroke + fuzzer on every non-coalesced edit)
   - `EditorToolbar.tsx:42, 78, 107` (pre-export / pre-playtest checks)
   - `ValidationDock.tsx:95` (manual "Re-run Check")
   - `scripts/run-validator.ts:509` and 13+ test files (must keep `includeFuzzer: true` default!)

---

### [x] 3. Three-Tier & Declarative Purity Check

- **Tier 1 Console (`src/constants/`, `src/utils/`, `src/core/`, `src/editor/`, `src/rendering/`):**
  - `CAMPAIGN_SCHEMA_REGISTRY` is 100% ruleset-agnostic metadata keyed by `keyof CampaignData`.
  - `resolveCampaignDefaults(doc)` uses zero content-ID hardcoding — it inspects `tile.walkable`, `entity.isActor`, `entity.id === 'player'` / player-faction / non-hostile actor heuristics, and `doc.manifest.id` / `doc.manifest.baseCampaignId`.
  - `hydrateCampaignForRuleset` delegates ruleset content discovery strictly through `getRuleset(rulesetId).getBaseContentFiles()` and `getSystemContentFiles()` — zero `if (rulesetId === 'dnd35e')` branches!
- **Tier 2 Cartridge (`src/rulesets/*`):** Untouched in M225 (Cartridge editor schema hooks land in M226).
- **Tier 3 Content (`public/data/*`):** Untouched in M225, except all 22 M219 optional campaign JSON files now properly load from standalone campaign directories when authored.
- **"New Content Mod" Litmus Test:** *"If a campaign author creates a brand-new sci-fi campaign tomorrow with tiles `deck_plating` / `bulkhead` and entities `marine` / `xenomorph` (no `'floor'`, no `'orc'`, no `'player'`) and adds a `farming_verbs.json` file, do they have to edit any `.ts` file?"*
  - **Before M225:** Fails in 6 places (`loader.ts` ignores `farming_verbs.json`, `AreaStaticPainter` & `AiArena` & `BalanceLab` fail on `'floor'`/`'orc'`, `DirectorSandbox` & `NarrativeFuzzer` spawn a `'protein'` enemy as the player).
  - **After M225:** Passes 100% with zero `.ts` edits.

---

### [x] 4. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| **1. `CAMPAIGN_SCHEMA_REGISTRY` SPOC** | `CampaignDataSchema` (`src/types/campaign.types.ts`) — adding any new key enforces compile-time registration in `campaign_manifest.constants.ts`. | `loader.ts` (standalone + mod), `workspace_file_service.ts` (`CAMPAIGN_FILES` derived export), `editor_config.ts` (`VIEW_GROUPS` hides `triggerBuckets`, marks `systemContent` read-only), `command_palette_index.ts`, `normalizeInstalledCampaignData()`. | `tests/world/settlement_demographics_cohorts.test.ts:460` (checks `CAMPAIGN_FILES` uniqueness/coverage), `tests/ui/campaign_editor.test.tsx`, `docs/SSOT_CONSOLE.md`. |
| **2. Ruleset Base Strip on ZIP Export + Re-Hydrate on Import/IDB/Switch** | `loadRulesetBaseContent`, `loadRulesetSystemContent`, `deepEqualJson` (needs export from `campaign_mod_merge.ts`). | `writeCampaignToZip`, `readCampaignFromZip`, `CampaignEditor.loadFromIDB`, `ZodFormPrimitives.tsx` (`rulesetId` switch), `installCampaign` / `normalizeInstalledCampaignData`. | Headless tests without mocked `fetch` (must degrade gracefully when `fetchOptionalJson` returns `{}`!). Existing `tests/editor/mod_manifest_and_schema_meta.test.ts`. |
| **3. Playtest Bridge Staging + Clear + `LoadCampaignOptions`** | `EditorToolbar.launchEditorPlaytest`, `AreaPlaytestMenu`, `NarrativeFuzzer.handleReplay`, `DirectorSandbox.handlePlayEncounter`. | `loader.ts` (`loadCampaignWithChain`), `session_dom.ts` (`bindDOMControls`, `returnToMainMenu`, `startSelectedCampaign`, `continueSavedGame`, `PlaySandboxEncounter`), `bootstrap.ts` (`startNewGame` accepting optional `campaignOverride` or staged doc), `bootstrap_sandbox.ts` (`startSandboxEncounter` accepting optional `campaignOverride`), `EditorSplash.tsx`, `campaign_editor.ts:275`. | `tests/core/m219_track_e1_bootstrap_persistence_io.test.ts:195` (MUST keep `loadCampaign('installed-only-camp')` reading explicit `editor_active_document` with `fetchCalls === 0`!), `tests/editor/editor_ux_overhaul.test.ts`, `tests/ui/editor_ux_overhaul_ui.test.tsx`. |
| **4. `resolveCampaignDefaults(doc)` + Asset `basePath` + Simulator/Painter Fixes** | `CampaignData` (`tiles`, `entities`, `factions`, `manifest`). | `AreaEditor`, `AreaStaticPainter`, `arena_state_factory.ts`, `balance_simulator.ts`, `BalanceLab.tsx`, `DirectorSandbox.tsx`, `fuzzer_mock_state.ts`, `bootstrap_sandbox.ts`. | `tests/core/m219_track_e1_bootstrap_persistence_io.test.ts:421` (`startSandboxEncounter`), `tests/ui/campaign_editor.test.tsx`. |
| **5. `DialogueSimulatorPanel`, `ValidationQuickFix`, `FactionMatrixEditor`** | `DialogueTree`, `ValidationError`, `CampaignData.factions`. | `ValidationDock.tsx` (applies quick-fix ops), `DialogueEditor.tsx` (renders simulator panel). | `tests/editor/editor_ux_overhaul.test.ts` (tests `buildValidationQuickFixes`), `tests/ui/editor_ux_overhaul_ui.test.tsx`. |
| **6. Debounced Validation + `includeFuzzer: false` in Live Editor** | `CampaignEditor.applyOperations` / `emitChange`, `editorStore.bindController` / `runDeepValidation`. | `EditorToolbar.tsx`, `ValidationDock.tsx` (adds `"Run Fuzzer QA"` button / status), `EditorWorkspace.tsx` (receives `errors` + `deepReport`). | Existing synchronous tests calling `controller.applyOperations(...)` then immediately inspecting `editorStore.getSnapshot().errors` or `controller.validate()`! (See Task-Specific Consideration #2 below.) |

---

### [x] 5. Task-Specific Research Considerations *(Self-Extending)*

1. **Zero-Fetch Invariant in `tests/core/m219_track_e1_bootstrap_persistence_io.test.ts:185–200`:**
   - *Investigation:* When `editor_active_document` is set in `sessionStorage` with a `'classic'` campaign (whose `getBaseContentFiles()` and `getSystemContentFiles()` return `[]`), `loadCampaign()` must NOT issue any `fetch()` calls.
   - *Finding:* `loadRulesetBaseContent('classic')` and `loadRulesetSystemContent('classic')` already return empty objects immediately when `descriptors.length === 0` without calling `fetch()`! So re-hydrating stripped `systemContent`/ruleset base records on `editor_active_document` read will perform **0 fetches** for `'classic'` and only fetch ruleset files for `'dnd35e'` (when `systemContent` was stripped by `stageEditorPlaytestLaunch`).
2. **Test Determinism When Debouncing Validation in `CampaignEditor` / `EditorStore`:**
   - *Investigation:* Existing UI tests (`tests/ui/campaign_editor.test.tsx`, `tests/ui/editor_ux_overhaul_ui.test.tsx`) call `controller.applyOperations(...)` and assert updated `editorStore` state or `controller.validate()` synchronously without waiting 250ms timers!
   - *Finding:*
     - `controller.validate()` itself remains synchronous when called explicitly (e.g., on export, playtest, or test assertions).
     - Inside `CampaignEditor.emitChange(isCoalesced)`: on **coalesced keystrokes** (`isCoalesced === true`), defer `validate()` via a debounced timer (e.g., `250ms`) while immediately notifying listeners with the previous cached `errors` (so typing is 0ms lag and UI stays reactive); on **non-coalesced commits** (`isCoalesced === false`, such as undo/redo, add/delete, quick-fix, select change, or `flushCoalescedEdit()`), cancel any pending debounce timer and validate synchronously!
     - Inside `EditorStore`: debounce `runDeepValidation(doc, controller, { includeFuzzer: false })` by `200ms` (with a `flushDeepValidation()` / explicit immediate mode for `Re-run Check` and tests), AND set `includeFuzzer: false` for live automatic deep validation so 500-turn fuzzing NEVER runs on the main thread during editing! Add a `"Run Fuzzer QA"` button in `ValidationDock` that invokes `runFuzzerOffload()` in the Web Worker (falling back cleanly to async microtask if Worker unavailable).
3. **Standalone Disk Load Speculative 404 Noise for 22 Optional Files:**
   - *Investigation:* Adding 22 more optional JSON files to standalone `loadCampaign()` means `fetch()` will request them for campaigns that don't define them (returning 404s handled cleanly by `parseOptionalResponse`, just like the existing 25 optional files in `loader.ts:327–353` and all 73 files in `loadSparseDiskMod`).
   - *Finding:* Also check `content-type` for `html` fallback (Vite SPA dev server returns `index.html` with HTTP `200 OK` on missing static files in some configs!). Notice `loadSparseDiskMod` (`loader.ts:193–194`) already checks `if (contentType.includes('html')) return undefined`, whereas `parseOptionalResponse` (`loader.ts:126–134`) only checked `res.ok` and relied on `res.json()` throwing a `SyntaxError` + `console.warn`! Adding the `contentType.includes('html')` guard to `parseOptionalResponse` eliminates noisy parse warnings on missing optional JSON files in Vite dev mode!
4. **Campaign Asset `basePath` When Editing an Imported ZIP or Blank-Slate Campaign:**
   - *Investigation:* `AreaEditor` and `AreaStaticPainter` previously passed JSON Pointer `"/areas/starting_area"` as `basePath` to `createDisplay(doc, basePath, ...)`. What is the right `basePath` when the campaign is a bundled campaign (`default`, `realms-of-shroudgarde`) vs. a layered mod (`baseCampaignId: 'default'`) vs. a brand-new blank campaign?
   - *Finding:* `resolveCampaignAssetBasePath(doc)` should compute `${import.meta.env?.BASE_URL ?? '/'}data/campaigns/${doc.manifest.id || doc.manifest.baseCampaignId || 'default'}` (noting that shared sprite packs like `dcss` / `32rogues` already carry `srcBasePath` via `hydrateCampaignSpritePacks`, so `basePath` is only used for campaign-local relative spritesheets).
5. **Playtest Campaign ID & `startSandboxEncounter` Direct Document Boot:**
   - *Investigation:* `startNewGame` (`bootstrap.ts:47–63`) and `startSandboxEncounter` (`bootstrap_sandbox.ts:29–36`) both currently require a `campaignId` string and call `loadCampaign(campaignId)`.
   - *Finding:* Adding an optional `preloadedCampaign?: CampaignData` parameter (or `options` argument) to `startSandboxEncounter` allows `PlaySandboxEncounter` from `DirectorSandbox` to pass `controller.getDocument()` directly — zero sessionStorage pollution and instant launch of the exact unsaved editor campaign! For `startNewGame` during full Playtest reload, reading the staged `manifest.id` (falling back to `'default'`) AND passing `applyCartridgeNewGameHook(newState)` + `applySettingsToDOM()` + `markAllDomainsDirty()` makes playtesting match real New Game boot 100%.

---

*Phase 1 Research complete. Proceed to `./docs/implementation_plan.md` for exact file changes, schemas, SPOC contracts, snippets, and test plan.*
