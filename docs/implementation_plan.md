# Phase 2 Implementation Plan — Milestone 225: Canonical Campaign Manifest SPOC, Playtest Bridge, Dynamic Defaults & Responsive Validation

**Milestone:** M225 (`Tasks 225.1 – 225.4`)  
**Prerequisite Research:** `./docs/research_notes.md`  
**Status:** Ready for User Review & Approval — **zero codebase files modified yet**.

---

## 1. Phase 2 Plan Checklist & Architectural Audits

### [x] 1. Re-Evaluate Generalizations Against Concrete Design

1. **`CAMPAIGN_SCHEMA_REGISTRY` (`src/constants/campaign_manifest.constants.ts`):**
   - **Reuse Contract:** Single TypeScript-exhaustive `Readonly<Record<keyof CampaignData, CampaignCategoryDescriptor>>` owning `filename`, `storage` (`'file' | 'transient' | 'ruleset_hydrated'`), `optional`, `emptyFallback` (`'object' | 'array'`), `groupId`, `tier` (`'primary' | 'vocabulary'`), `label`, `customPanel`, and `editorVisibility` (`'editable' | 'readonly' | 'hidden'`), plus `CAMPAIGN_AUXILIARY_FILES = ['keybinds.json'] as const`.
   - **Explicit Non-Goals:** Does NOT hold Zod schemas, React components, or runtime fetchers (keeps `src/constants/` strictly downward-pure under `.dependency-cruiser.cjs`).
   - **Re-Evaluation:** Confirmed ideal at code level — shrinks `loader.ts` by ~160 lines, eliminates `MOD_OPTIONAL_CAMPAIGN_FILES` + hardcoded `requiredFilenames`/`optionalFilenames`, derives `CAMPAIGN_FILES` automatically in `workspace_file_service.ts`, and prepares `tier: 'vocabulary'` cleanly for M227 and `audit-dev-tools.ts` for M228.

2. **`campaign_hydration.ts` (`src/core/loader/campaign_hydration.ts`):**
   - **Reuse Contract:** Canonical SPOC for (a) `hydrateCampaignForRuleset(doc, options?)` (normalizes optional registries, rebuilds `triggerBuckets`, hydrates `loadRulesetBaseContent` + `loadRulesetSystemContent`, hydrates sprite packs), (b) `stripUnmodifiedRulesetBaseRecords(doc, rulesetBase, systemContentItems)` (pure deep-equality stripping via `deepEqualJson`), and (c) `dehydrateCampaignForTransfer(doc, options?)` (strips `theme` transient hydration, `triggerBuckets`, `systemContent`, and optional unmodified ruleset base records for ZIP export, IDB save, and playtest staging).
   - **Explicit Non-Goals:** Does NOT perform ZIP compression or `sessionStorage` I/O directly.

3. **`resolveCampaignDefaults(doc)` & `resolveCampaignAssetBasePath(doc)` (`src/utils/campaign_defaults.ts`):**
   - **Reuse Contract:** Pure leaf utility in `src/utils/` (importable everywhere without violating `headless-simulation-purity`). Deterministically resolves:
     - `defaultWalkableTileId`: first tile in `doc.tiles` with `walkable !== false` (preferring one whose id/tags suggest floor/ground, else first walkable tile, else first tile key).
     - `defaultWallTileId`: first tile in `doc.tiles` with `walkable === false`.
     - `defaultPlayerTemplateId`: `'player'` if present in `doc.entities`, else first actor with tag `'player'`/`'protagonist'` or faction `'player'`, else first actor NOT tagged `'protein'`/`'hostile'`, else first actor.
     - `defaultHostileTemplateId`: first actor hostile to the player's faction (via `doc.factions`), else first actor with `roleTags?.includes('protein')`, else first non-player actor.
     - `assetBasePath`: `${import.meta.env?.BASE_URL ?? '/'}data/campaigns/${doc.manifest.id || doc.manifest.baseCampaignId || 'default'}`.
   - **Explicit Non-Goals:** Never falls back to nonexistent literal IDs like `'floor'` or `'orc'` when the campaign has real tiles/entities.

4. **Shared Faction Matrix Patch Helper (`src/editor/faction_matrix_ops.ts`):**
   - **Reuse Contract:** Pure RFC 6902 patch builders `buildAddFactionOps(doc, basePath, newId)` (symmetric row + column) and `buildSetFactionRelationOps(basePath, rowId, colId, relation)` (uses `op: 'add'` so sparse/missing cells work). Consumed by both `FactionMatrixEditor.tsx` and `validation_quick_fixes.ts`.

5. **Options-Driven `validateCampaign(campaign, options)`:**
   - **Reuse Contract:** `ValidateCampaignOptions { readonly includeFuzzer?: boolean }` defaulting to `{ includeFuzzer: true }`. Live editor auto-validation passes `{ includeFuzzer: false }` with 200ms debounce; `ValidationDock` adds a `"Run Fuzzer QA"` button executing worker-offloaded `runFuzzerOffload()`.

---

### [x] 2. SPOC & Reuse Table (Including Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented (Old-Brain Evicted) |
| --- | --- | --- | --- |
| Campaign file list, optionality, storage tier & editor visibility | **Create** `src/constants/campaign_manifest.constants.ts` (`CAMPAIGN_SCHEMA_REGISTRY`) | `loader.ts`, `workspace_file_service.ts`, `editor_config.ts`, `command_palette_index.ts` | **Evicts** `MOD_OPTIONAL_CAMPAIGN_FILES`, hardcoded `requiredFilenames`/`optionalFilenames` in `loader.ts`, manual `CAMPAIGN_FILES` array in `workspace_file_service.ts`, and duplicate `CAMPAIGN_CATEGORY_META` table in `editor_config.ts`. |
| Ruleset base + `systemContent` + sprite-pack hydration & transfer dehydration | **Create** `src/core/loader/campaign_hydration.ts` + **Export** `deepEqualJson` from `src/utils/campaign_mod_merge.ts` | `loader.ts`, `workspace_file_service.ts` (read & write ZIP), `campaign_editor.ts` (`loadFromIDB`), `playtest_bridge.ts`, `ZodFormPrimitives.tsx` (`rulesetId` switch) | **Evicts** `hydrateImportedCampaign` (incomplete), stale `systemContent` leak on `dnd35e -> classic`, ZIP ruleset-base bloat, and missing IDB normalization. |
| Default tile / player / hostile / asset path lookup | **Create** `src/utils/campaign_defaults.ts` | `AreaEditor.tsx`, `AreaStaticPainter.tsx`, `arena_state_factory.ts`, `balance_simulator.ts`, `BalanceLab.tsx`, `DirectorSandbox.tsx`, `fuzzer_mock_state.ts`, `bootstrap_sandbox.ts` | **Evicts** all hardcoded `'floor'`, `'orc'`, `'player'`, `'protein'`-as-player bugs, and JSON Pointer `basePath` bugs. |
| Symmetric Faction Matrix RFC 6902 patch generation | **Create** `src/editor/faction_matrix_ops.ts` | `FactionMatrixEditor.tsx`, `validation_quick_fixes.ts` | **Evicts** asymmetric `{}` faction quick-fix stubs and fragile `op: 'replace'` cell updates. |
| Playtest staging, cleanup & override gating | **Extend** `src/rendering/ui/editor/playtest_bridge.ts` + `LoadCampaignOptions` in `src/core/loader.ts` | `session_dom.ts`, `EditorToolbar.tsx`, `EditorSplash.tsx`, `campaign_editor.ts`, `workspace_file_service.ts`, `AreaPlaytestMenu.tsx`, `NarrativeFuzzer.tsx` | **Evicts** permanent `editor_active_document` session hijack, `sessionStorage` quota overflow, and missing cartridge new-game hook on playtest. |
| Interactive vs. full campaign validation | **Extend** `validateCampaign(doc, options?)` in `src/editor/campaign_validator.ts` + debounced scheduler in `campaign_editor.ts` & `editor_store.ts` | `editor_store.ts`, `EditorToolbar.tsx`, `ValidationDock.tsx` | **Evicts** 500-turn synchronous main-thread fuzzer freeze during editing and per-keystroke full Zod re-parse lag. |

---

### [x] 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Loading 22 M219 optional JSON files on standalone disk load | Appending 22 more string literals + positional destructuring to `loader.ts` | Iterate `getCampaignFileDescriptors()` from `CAMPAIGN_SCHEMA_REGISTRY` dynamically | Yes |
| Hiding `triggerBuckets` and marking `systemContent` read-only | Special-case `if (key === 'triggerBuckets')` checks in `editor_config.ts` and `command_palette_index.ts` | `storage` + `editorVisibility` metadata on `CAMPAIGN_SCHEMA_REGISTRY` | Yes |
| Finding default floor tile & combatants for painters/simulators | Hardcoding `'floor'` / `'orc'` / `'player'` or `if (rulesetId === 'dnd35e')` | Inspect live `doc.tiles` (`walkable`), `doc.entities` (`isActor`, tags, faction), `doc.factions` | Yes |
| Stripping ruleset base records on ZIP export | Hardcoding SRD item/entity ID prefixes | Structural `deepEqualJson` diff against `getRuleset(rulesetId).getBaseContentFiles()` + `systemContent.items` | Yes |
| Detecting HTML fallback on missing optional JSON files | Catching JSON `SyntaxError` and logging noisy `console.warn` | Guard `res.headers?.get('content-type')?.includes('html')` cleanly in `parseOptionalResponse` | Yes |

- Zero new aliases added to `CampaignDataSchema`; zero uncached Zod `.parse()` added to hot loops.

---

### [x] 4. Cascading Effects & Dependency Check

- **`.dependency-cruiser.cjs` compliance:**
  - `src/constants/campaign_manifest.constants.ts` imports `type { CampaignData }` (type-only) and `type { EditorGroupId }` / union literals — 0 upward imports (`downward-foundation-layer` clean).
  - `src/utils/campaign_defaults.ts` imports only `type { CampaignData }` — 0 upward imports (`headless-simulation-purity` clean).
  - `src/core/loader/campaign_hydration.ts` lives in `src/core/loader/` and imports downward to `constants/`, `utils/`, `types/`, and sibling `system_content_loader.ts` / `sprite_pack_loader.ts` — 0 cycles.
  - `src/editor/faction_matrix_ops.ts` lives in `src/editor/` and imports only `type { CampaignData }` & `type { PatchOperation }`.
- **File length (`<= 300` lines):** Every new file will be `< 220` lines; `loader.ts` shrinks substantially (`559 -> ~340` lines).
- **Save schema & SSOT parity:** No `GameState` save schema breaking changes. Update `docs/ssot/ssot_console.json` and regenerate `docs/SSOT_CONSOLE.md` via `bun scripts/map-codebase.ts` after adding the 4 new `.ts` files.
- **Backward compatibility of existing tests:**
  - `tests/core/m219_track_e1_bootstrap_persistence_io.test.ts:195`: `loadCampaign('installed-only-camp')` still honors `sessionStorage['editor_active_document']` with `0` fetches for `'classic'` when `ignoreEditorSessionOverride` is not set.
  - `tests/world/settlement_demographics_cohorts.test.ts:460`: `CAMPAIGN_FILES` remains exported from `workspace_file_service.ts` (derived from `CAMPAIGN_SCHEMA_REGISTRY`).
  - `tests/editor/editor_ux_overhaul.test.ts` & `tests/ui/editor_ux_overhaul_ui.test.tsx`: `controller.validate()` stays synchronous on explicit calls and non-coalesced `applyOperations`.

---

### [x] 5. Authentic Live-Pipeline Test Strategy

We will add a dedicated live-pipeline regression suite `tests/editor/m225_editor_stability_and_parity.test.ts` (plus targeted UI assertions in `tests/ui/` if needed) exercising real code paths without synthetic shortcuts:
1. **Canonical Manifest & Standalone Disk Load Parity (`Task 225.1`):**
   - Assert every key of `CampaignDataSchema.shape` is present in `CAMPAIGN_SCHEMA_REGISTRY` with unique filenames across `storage === 'file'`.
   - Mock `fetch` serving a standalone campaign containing one of the previously ignored 22 files (e.g. `farming_verbs.json`, `world_events.json`, `languages.json`, `investigation_rules.json`) + `keybinds.json`, call real `loadCampaign()`, and verify all 22 registries load and validate (and HTML 200 fallbacks produce zero warnings and empty defaults).
   - Round-trip a D&D 3.5e-like campaign with ruleset base records + one campaign-overridden base record through `writeCampaignToZip()` -> inspect raw ZIP entries (confirm unmodified base records stripped, campaign override preserved, `triggerBuckets`/`systemContent` omitted) -> `readCampaignFromZip()` (confirm base records + `systemContent` re-hydrated cleanly).
   - Verify `triggerBuckets` is absent from `VIEW_GROUPS` and `systemContent` is flagged read-only.
   - Verify `CampaignEditor.loadFromIDB()` normalizes legacy drafts missing M219/M224 optional keys.
2. **Playtest Bridge Isolation & Quota Safety (`Task 225.2`):**
   - Stage a large D&D 3.5e `CampaignData` (with hefty `systemContent`) via `stageEditorPlaytestLaunch()`, verify `sessionStorage['editor_active_document']` omits `systemContent` and `triggerBuckets`, and test automatic IndexedDB spillover when `sessionStorage.setItem` throws `QuotaExceededError`.
   - Verify `clearEditorPlaytestActive()` clears `editor_active_document` and all playtest keys.
   - Verify `loadCampaign('other-camp', { ignoreEditorSessionOverride: true })` bypasses `editor_active_document` even while active (preventing `EditorSplash` and `exportModPatchZipWorkspace` self-diffing bugs).
   - Verify `startSandboxEncounter` accepts a preloaded `CampaignData` directly without fetching `'default'`.
3. **Dynamic Defaults, Painters, Simulators & Quick-Fixes (`Task 225.3`):**
   - Construct a custom campaign with tiles `{ deck_plating (walkable), bulkhead (solid) }` and entities `{ colonist_hero, alien_stalker (roleTags: ['protein']) }` (NO `'floor'`, NO `'orc'`, NO `'player'`).
   - Run `resolveCampaignDefaults(doc)` -> verify `deck_plating`, `bulkhead`, `colonist_hero`, `alien_stalker`.
   - Run real `runAIArena('colonist_hero', 'alien_stalker', doc, 20)` and `runBalanceSimulations(doc, 3)` -> verify actors spawn on `deck_plating`, move, and engage cleanly without crashing or getting stuck.
   - Verify `DialogueSimulatorPanel` condition evaluation helper builds a real `ComponentBag` (`{ [ComponentType.Memory]: ... }`) so `evaluateCondition()` actually returns `true` for matching facts/standings and `false` for non-matching ones.
   - Verify `buildValidationQuickFixes()` creates symmetric faction rows+columns for missing factions, and refuses to emit broken `/rumorPropagation/<id>` ops on array categories.
4. **Responsive Validation Pipeline (`Task 225.4`):**
   - Verify `validateCampaign(doc, { includeFuzzer: false })` runs structural/link/reachability/ruleset validation without invoking the 500-turn fuzzer, while default `validateCampaign(doc)` preserves fuzzer checks.
   - Verify coalesced edits in `CampaignEditor.applyOperations(ops, true)` defer full `CampaignDataSchema.safeParse` until debounce flush, whereas non-coalesced edits validate immediately.

---

### [x] 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Preserving `keybinds.json` Across ZIP Import/Export Without Polluting `CampaignDataSchema`:**
   - *Design:* Keep `keybinds.json` out of `CampaignDataSchema` (avoiding schema bloat and duplicate UI since `Settings > Keybinds` owns editing). In `workspace_file_service.ts`, if an imported ZIP contains `keybinds.json`, store it in a WeakMap keyed by the `CampaignData` object (`preservedKeybindsByDoc`) and re-emit it on `writeCampaignToZip()` (or write `{}` if absent? No — only re-emit when present so minimal/existing ZIP tests don't see unexpected extra files, and list `'keybinds.json'` in `CAMPAIGN_AUXILIARY_FILES`).
2. **Switching `manifest.rulesetId` (`dnd35e -> classic` and `classic -> dnd35e`) Cleanly:**
   - *Design:* When `ZodFormPrimitives.tsx` detects `basePath.endsWith('rulesetId')`, call a controller helper `refreshRulesetContent(nextRulesetId)` (or apply atomic ops) that:
     1. Strips unmodified old ruleset base records (using previous `rulesetId`).
     2. Loads `loadRulesetBaseContent(nextRulesetId)` and `loadRulesetSystemContent(nextRulesetId)`.
     3. Applies ops updating `items`/`effects`/`entities`/`status` with new base records (preserving campaign overrides) and either sets `/systemContent` (if non-empty) OR removes `/systemContent` (if empty, e.g. switching to `classic`).
3. **Playtest `session_dom.ts` Boot Sequencing with `manifest.id` & Cartridge Hooks:**
   - *Design:* During playtest launch in `bindDOMControls`, read the staged campaign's `manifest.id` (falling back to `'default'`) so `campaignId` and `basePath` match the real campaign, and pass the identical post-boot callback used by `startSelectedCampaign`:
     ```ts
     (newState) => {
       setGameState(applyCartridgeNewGameHook(newState));
       applySettingsToDOM();
       markAllDomainsDirty();
     }
     ```
     Wait: what if the user is testing a `spawnOverride` (e.g., "Playtest from Here" in `AreaStaticPainter`) on a D&D 3.5e campaign? `applyCartridgeNewGameHook` opens the D&D 3.5e character builder modal on new game — which is authentic! (And if `spawnOverride` is set, once creation completes, the player spawns at the requested area/x/y/z!)
4. **Preventing Race Conditions on Debounced `CampaignEditor` Validation:**
   - *Design:* In `CampaignEditor`, track `pendingValidationTimer: ReturnType<typeof setTimeout> | null` and `cachedErrors: ReadonlyArray<ValidationError>`.
     - On `applyOperations(ops, true)` (coalesced): update `this.doc`, notify listeners with `this.cachedErrors` (`isCoalesced = true`), and schedule a `250ms` timer that runs `this.cachedErrors = this.validate()` and re-notifies listeners (`isCoalesced = true`).
     - On `applyOperations(ops, false)`, `undo()`, `redo()`, `resetDocument()`, `loadFromIDB()`, `importZipWorkspace()`, or explicit `validate()`: cancel any pending timer immediately and compute fresh `this.cachedErrors = this.validate()`.
     - Add a `dispose()` method (optional on `EditorController`) to clear timers cleanly on controller swap/test teardown.
5. **Extracting `DialogueSimulatorPanel` State Builder for Clean Testing & Zero `as unknown` Fragility:**
   - *Design:* Extract a pure `buildDialogueSimMockState(doc, facts, knowledgeIds, factionStandings)` helper building a proper `Map<EntityId, ComponentBag>` (`{ [ComponentType.Player]: { type: ComponentType.Player } }`, `{ [ComponentType.Memory]: { ... } }`) plus `entities: [1, 2]`, `events: []`, `globalTurn: 0`, so both `DialogueSimulatorPanel` and unit tests exercise exact `evaluateCondition()` semantics.

---

## 2. Step-by-Step Implementation Blueprint & Concrete Integration Snippets

### Step 1 — Create Canonical Foundation SPOCs (Order: Constants -> Utils -> Loader Hydration -> Editor Ops)

#### 1A. `src/constants/campaign_manifest.constants.ts` (New, ~160 lines)
```ts
import type { CampaignData } from '../types/campaign.types.ts';

export type CampaignCategoryStorage = 'file' | 'transient' | 'ruleset_hydrated';
export type CampaignCategoryTier = 'primary' | 'vocabulary';
export type CampaignCategoryVisibility = 'editable' | 'readonly' | 'hidden';
export type CampaignEditorGroupId =
  | 'workbenches'
  | 'core'
  | 'actors'
  | 'narrative'
  | 'world'
  | 'adversary'
  | 'tools';

export interface CampaignCategoryDescriptor {
  readonly storage: CampaignCategoryStorage;
  readonly filename?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly emptyFallback?: 'object' | 'array' | undefined;
  readonly groupId: CampaignEditorGroupId;
  readonly tier: CampaignCategoryTier;
  readonly label: string;
  readonly customPanel?: boolean | undefined;
  readonly editorVisibility: CampaignCategoryVisibility;
}

/** Auxiliary non-CampaignData files allowed inside campaign directories (e.g. loaded by settings.ts). */
export const CAMPAIGN_AUXILIARY_FILES = ['keybinds.json'] as const;

export const CAMPAIGN_SCHEMA_REGISTRY: Readonly<Record<keyof CampaignData, CampaignCategoryDescriptor>> = {
  manifest: { storage: 'file', filename: 'manifest.json', groupId: 'core', tier: 'primary', label: 'Manifest', editorVisibility: 'editable' },
  rules: { storage: 'file', filename: 'rules.json', groupId: 'core', tier: 'primary', label: 'Rules & Simulation', editorVisibility: 'editable' },
  // ... all 76 keys of CampaignData exhaustively typed ...
  triggerTemplates: { storage: 'file', filename: 'trigger_templates.json', optional: true, emptyFallback: 'object', groupId: 'narrative', tier: 'primary', label: 'Trigger Templates', editorVisibility: 'editable' },
  triggerBuckets: { storage: 'transient', groupId: 'narrative', tier: 'vocabulary', label: 'Trigger Buckets', editorVisibility: 'hidden' },
  systemContent: { storage: 'ruleset_hydrated', groupId: 'core', tier: 'vocabulary', label: 'Ruleset Reference (Read-Only)', editorVisibility: 'readonly' }
  // ... all 22 M219 files marked storage: 'file', optional: true, emptyFallback: 'object' (or 'array') ...
};

export interface CampaignFileDescriptor {
  readonly key: keyof CampaignData;
  readonly filename: string;
  readonly optional: boolean;
  readonly emptyFallback: 'object' | 'array';
}

export function getCampaignFileDescriptors(): ReadonlyArray<CampaignFileDescriptor> { /* derived from CAMPAIGN_SCHEMA_REGISTRY */ }
```

#### 1B. Export `deepEqualJson` in `src/utils/campaign_mod_merge.ts`
- Change `function deepEqualJson(a: unknown, b: unknown): boolean` (line 83) to `export function deepEqualJson(...)` with JSDoc so `campaign_hydration.ts` reuses it without duplicating structural equality logic.

#### 1C. `src/utils/campaign_defaults.ts` (New, ~110 lines)
```ts
import type { CampaignData } from '../types/campaign.types.ts';

export interface CampaignDefaults {
  readonly walkableTileId: string | undefined;
  readonly wallTileId: string | undefined;
  readonly playerTemplateId: string | undefined;
  readonly hostileTemplateId: string | undefined;
  readonly assetBasePath: string;
}

export function resolveCampaignAssetBasePath(doc: Readonly<CampaignData>): string {
  const basePrefix = import.meta.env?.BASE_URL ?? '/';
  const folderId = doc.manifest?.id?.trim() || doc.manifest?.baseCampaignId?.trim() || 'default';
  return `${basePrefix}data/campaigns/${folderId}`;
}

export function resolveCampaignDefaults(doc: Readonly<CampaignData>): CampaignDefaults {
  // 1. Walkable / Wall tiles from doc.tiles (never hardcode 'floor')
  // 2. Player template: 'player' if present -> actor with 'player'/'protagonist' tag or faction === 'player'
  //    -> first actor NOT tagged 'protein' -> first actor
  // 3. Hostile template: actor whose faction is 'hostile' to player's faction -> actor with roleTags 'protein'
  //    -> first non-player actor
}
```

#### 1D. `src/core/loader/campaign_hydration.ts` (New, ~140 lines)
```ts
export function stripUnmodifiedRulesetBaseRecords(
  doc: Readonly<CampaignData>,
  rulesetBase: RulesetBaseBuckets,
  systemContentItems?: Record<string, unknown>
): CampaignData { /* strips items/effects/entities/status entries deepEqualJson to base */ }

export function dehydrateCampaignForTransfer(
  doc: Readonly<CampaignData>,
  options?: {
    readonly rulesetBase?: RulesetBaseBuckets;
    readonly systemContentItems?: Record<string, unknown>;
    readonly keepSystemContent?: boolean;
  }
): CampaignData { /* strips theme hydration, triggerBuckets, systemContent (unless keepSystemContent), and unmodified base records */ }

export async function hydrateCampaignForRuleset(
  rawDoc: CampaignData,
  options?: { readonly normalize?: boolean; readonly hydrateSprites?: boolean }
): Promise<CampaignData> {
  // 1. Normalize optional registries & rebuild triggerBuckets (derived dynamically from CAMPAIGN_SCHEMA_REGISTRY!)
  // 2. Load rulesetBase + systemContent (graceful fallback on headless fetch failure)
  // 3. Merge { ...rulesetBase[k], ...doc[k] } so campaign overrides win
  // 4. Hydrate sprite packs if hydrateSprites !== false
}
```

#### 1E. `src/editor/faction_matrix_ops.ts` (New, ~60 lines)
- Exports `buildAddFactionOps(doc, basePath, newId)` and `buildSetFactionRelationOps(basePath, rowId, colId, relation)` (`op: 'add'`).

---

### Step 2 — Unify `loader.ts`, `workspace_file_service.ts`, `editor_config.ts`, `command_palette_index.ts`, `campaign_editor.ts`, `ZodFormPrimitives.tsx` (Task 225.1)

1. **`src/core/loader.ts`:**
   - Replace `MOD_OPTIONAL_CAMPAIGN_FILES`, `requiredFilenames`, `optionalFilenames`, and positional `Promise.all` destructuring with a single loop over `getCampaignFileDescriptors()`!
   - Guard `parseOptionalResponse()` against `contentType.includes('html')`.
   - Derive `normalizeInstalledCampaignData()` optional backfills dynamically from `getOptionalCampaignFileDescriptors()` (`emptyFallback === 'array' ? [] : {}`), automatically covering all 22 M219 optional registries too!
   - Add `export interface LoadCampaignOptions { readonly ignoreEditorSessionOverride?: boolean }`, update `loadCampaign(campaignId, options?)`, and support `__idb:__playtest_staging__` spillover + ruleset re-hydration when `editor_active_document` has stripped `systemContent` (zero fetches for `'classic'`).
2. **`src/editor/workspace_file_service.ts`:**
   - Derive `export const CAMPAIGN_FILES = getCampaignFileDescriptors();`.
   - Update `readCampaignFromZip()` to pass `{ ignoreEditorSessionOverride: true }` when resolving `baseCampaignId`, preserve optional `keybinds.json` in a `WeakMap<CampaignData, string>`, and hydrate via `hydrateCampaignForRuleset()` (loading both `loadRulesetBaseContent` and `loadRulesetSystemContent`).
   - Update `writeCampaignToZip()` to call `stripUnmodifiedRulesetBaseRecords()` before writing entries (with optional `rulesetBase` override for deterministic testing) and re-emit preserved `keybinds.json` if present.
3. **`src/rendering/editor/editor_config.ts` & `EditorWorkspace.tsx` & `command_palette_index.ts`:**
   - Derive `CAMPAIGN_CATEGORY_META` / `buildEditorViewGroups()` directly from `CAMPAIGN_SCHEMA_REGISTRY`, skipping `editorVisibility === 'hidden'` (`triggerBuckets`).
   - In `EditorWorkspace.tsx`, when `resolvedTab.id === 'systemContent'` (`editorVisibility === 'readonly'`), render a clear read-only Ruleset Reference panel (banner explaining it is loaded from the active ruleset + collapsible read-only summary/JSON viewer) instead of an editable `ZodFormRenderer`.
4. **`src/editor/campaign_editor.ts` & `ZodFormPrimitives.tsx`:**
   - Update `loadFromIDB()` to call `hydrateCampaignForRuleset(newDoc, { normalize: true, hydrateSprites: true })`.
   - Update `exportModPatchZipWorkspace()` to call `loadCampaign(baseCampaignId, { ignoreEditorSessionOverride: true })`.
   - Update `ZodFormPrimitives.tsx` `rulesetId` switch to strip unmodified old base records, hydrate new base + `systemContent`, and remove `/systemContent` when switching to a ruleset with empty `systemContent` (e.g., `classic`).

---

### Step 3 — Fix Playtest Bridge & Sandbox Boot Parity (Task 225.2)

1. **`src/rendering/ui/editor/playtest_bridge.ts`:**
   - `stageEditorPlaytestLaunch(doc, options)`: dehydrate via `dehydrateCampaignForTransfer(doc)` (stripping `systemContent`, `triggerBuckets`, transient theme hydration). Attempt `sessionStorage.setItem(EDITOR_ACTIVE_DOCUMENT_KEY, json)`; on `QuotaExceededError` (or payload `> 3_500_000` chars), persist via `saveEditorWorkspace('__playtest_staging__', compactDoc)` and write sentinel `'__idb:__playtest_staging__'` into `EDITOR_ACTIVE_DOCUMENT_KEY`. Also store `EDITOR_PLAYTEST_CAMPAIGN_ID_KEY` (`doc.manifest.id`).
   - `clearEditorPlaytestActive()`: remove `EDITOR_PLAYTEST_ACTIVE_KEY`, `EDITOR_ACTIVE_DOCUMENT_KEY`, `EDITOR_PLAYTEST_LAUNCH_KEY`, `EDITOR_PLAYTEST_SEED_KEY`, `EDITOR_PLAYTEST_SPAWN_KEY`, `EDITOR_PLAYTEST_CAMPAIGN_ID_KEY`.
   - `returnToEditorFromPlaytest()`: read `currentGameState.campaign` (which is already hydrated!) and re-bind cleanly before calling `clearEditorPlaytestActive()`.
2. **`src/core/session/session_dom.ts`, `src/core/bootstrap_sandbox.ts`, `src/rendering/ui/editor/labs/DirectorSandbox.tsx`, `src/rendering/ui/editor/EditorSplash.tsx`:**
   - In `session_dom.ts`: on playtest boot, use staged `campaignId` (fallback `'default'`) and run `setGameState(applyCartridgeNewGameHook(newState))`, `applySettingsToDOM()`, `markAllDomainsDirty()`.
   - In `DirectorSandbox.tsx`: include `campaign: controller.getDocument()` in `PlaySandboxEncounter` event detail.
   - In `bootstrap_sandbox.ts`: accept optional `preloadedCampaign?: CampaignData` on `startSandboxEncounter(...)` (falling back to `loadCampaign(campaignId)` when omitted so existing callers/tests work identically) and replace the `'protein'` player lookup with `resolveCampaignDefaults(newCampaign).playerTemplateId`.
   - In `EditorSplash.tsx:73`: call `loadCampaign(entry.id, { ignoreEditorSessionOverride: true })`.

---

### Step 4 — Fix Visual Painters, Simulators, Quick-Fixes & Faction Matrix (Task 225.3)

1. **`AreaEditor.tsx:59` & `AreaStaticPainter.tsx:246, 298`:**
   - Replace `createDisplay(doc, basePath, ...)` with `createDisplay(doc, resolveCampaignAssetBasePath(doc), ...)`.
   - Replace `legend: { ' ': 'floor' }` with `legend: { ' ': resolveCampaignDefaults(doc).walkableTileId ?? 'stone_floor' }`.
2. **`arena_state_factory.ts:144` & `balance_simulator.ts:49–50, 210` & `BalanceLab.tsx`:**
   - Replace hardcoded `'floor'` in default arena tile grids with `resolveCampaignDefaults(campaign).walkableTileId ?? 'stone_floor'`.
   - Add optional `options?: { readonly playerTemplateId?: string; readonly enemyTemplateId?: string }` to `runBalanceSimulations(campaign, runs, options?)`, defaulting via `resolveCampaignDefaults(campaign)` (never hardcoded `'player'`/`'orc'`), and add Combatant A / Enemy dropdowns to `BalanceLab.tsx`.
3. **`DirectorSandbox.tsx:138` & `fuzzer_mock_state.ts:175`:**
   - Replace `roleTags?.includes('protein')` player lookup with `resolveCampaignDefaults(doc).playerTemplateId`.
4. **`DialogueSimulatorPanel.tsx:68–85`:**
   - Extract `buildDialogueSimMockState()` creating valid `Map<EntityId, ComponentBag>` objects (`{ [ComponentType.Player]: { type: ComponentType.Player } }` and `{ [ComponentType.Memory]: { type: ComponentType.Memory, ... } }`).
5. **`validation_quick_fixes.ts` & `FactionMatrixEditor.tsx`:**
   - Route `'factions'` quick-fix creation through `buildAddFactionOps(doc, '/factions', missingId)`.
   - Guard `resolveCreatableCategory` / `buildCreateRecordOps`: inspect `unwrapZodSchema(CampaignDataSchema.shape[targetCategory]) instanceof z.ZodRecord` so array-backed categories (`rumorPropagation`, `knowledgePropagation`, `relationshipThresholds`) never receive invalid `/<array>/<id>` object-key ops!
   - Update `FactionMatrixEditor.tsx` to use `buildAddFactionOps` and `buildSetFactionRelationOps` (`op: 'add'`).

---

### Step 5 — Responsive Validation Pipeline & Worker Fuzzer Separation (Task 225.4)

1. **`src/editor/campaign_validator.ts`:**
   - Add `export interface ValidateCampaignOptions { readonly includeFuzzer?: boolean | undefined }`.
   - Update `validateCampaign(campaign: Readonly<CampaignData>, options?: ValidateCampaignOptions)` to skip `validateWithFuzzer(campaign)` only when `options?.includeFuzzer === false` (default remains `true`).
2. **`src/editor/campaign_editor.ts`:**
   - Cache `lastErrors` and debounce `validate()` (`250ms`) on coalesced edits (`isCoalesced === true`), canceling pending timers and validating synchronously on non-coalesced commits and explicit `validate()` calls.
3. **`src/rendering/ui/editor/editor_store.ts` & `ValidationDock.tsx`:**
   - In `editor_store.ts`, debounce automatic `runDeepValidation(updatedDoc, controller, { includeFuzzer: false })` by `200ms` (with immediate execution on `bindController` and manual `Re-run Check`).
   - Add a `"Run Fuzzer QA"` action in `ValidationDock.tsx` invoking `runFuzzerOffload(doc, { runs: 5, maxTurns: 100, stopOnFirstError: false })` in the Web Worker and merging fuzzer diagnostics into `deepReport` without ever freezing the UI thread.
4. **Tests & SSOT / Docs Sync:**
   - Add `tests/editor/m225_editor_stability_and_parity.test.ts`.
   - Update `docs/ssot/ssot_console.json`, run `bun scripts/map-codebase.ts`, and run full `./verify.sh` (all 8 stages).

---

*STOPPING HERE per `AGENTS.md` Phase 2 Gate: Please review `./docs/research_notes.md` and `./docs/implementation_plan.md` and let me know if you approve or want any adjustments before I begin coding Milestone 225.*
