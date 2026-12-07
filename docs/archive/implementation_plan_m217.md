# Phase 2 — Implementation Plan: Milestone 217 (Campaign Editor UX Overhaul)

*Target Milestone:* [`docs/MILESTONES.md`](MILESTONES.md#L2878-L2883) — Milestone 217  
*Research Baseline:* [`docs/research_notes.md`](research_notes.md) & [`docs/EDITOR_UX_RESEARCH.md`](EDITOR_UX_RESEARCH.md)  
*Design Constitution:* [`docs/UI_UX_STANDARDS.md`](UI_UX_STANDARDS.md)

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Generalized Primitive | Concrete Reuse Contract | Explicit Non-Goals | Still Valid at Code Level? |
| :--- | :--- | :--- | :--- |
| **`buildDefaultCampaignRecord` (`src/editor/default_record_builder.ts`)** | `buildDefaultCampaignRecord(categoryKey: keyof CampaignData, newId: string): unknown` synthesizes a schema-valid entry from `CampaignCategorySchemas[categoryKey]` via `buildDefaultValueForZodSchema` + `id`/`name`/`title` hydration. | No campaign-specific flavor prose or random values; strictly deterministic. | **Yes** — unifies 4 callers (`EditorSidebar`, `InlineReferenceDrawer`, `ValidationQuickFixes`, Workbenches). |
| **`computeLayeredTopologyLayout` (`src/editor/topology_layout.ts`) + `<TopologyGraphSvg />`** | Accepts `{ nodes: TopologyNode[], edges: TopologyEdge[], startNodeId?: string }` and returns deterministic BFS-layered `(x, y)` coordinates, curved SVG paths, cycle flags, and unreachable node IDs. | No persisted x/y coordinates in JSON, no force-directed physics (stays in `WorldGraph.tsx`), no free-form node dragging. | **Yes** — cleanly serves Dialogue trees, Quest objective/reward/next-quest chains, and Villain Scheme phase blueprints. |
| **`<InlineReferenceDrawer />` (`src/rendering/ui/editor/InlineReferenceDrawer.tsx`)** | Accepts `InlineDrawerRequest { targetKind, targetCategory, parentFieldPath, existingId? }` from `editorStore`, edits a draft record using `<ZodFormRenderer />` backed by a scratch `CampaignEditor`, and commits `[add/replace target, update parentPath]` in **one atomic `controller.applyOperations` batch**. | Max depth 1 (no nested drawer-inside-drawer stack). | **Yes** — guarantees 1-step Undo and zero parent scroll loss across all 50+ reference categories. |
| **`buildCommandPaletteEntries` (`src/editor/command_palette_index.ts`)** | Pure function indexing Workbenches, Categories, Records, Tags, and Validation Issues, ranked deterministically by `scoreFuzzyTextMatch`. | No DOM dependencies; 100% unit-testable in headless Bun tests. | **Yes** — zero UI coupling, sub-millisecond filtering over large campaigns. |
| **`buildValidationQuickFixes` (`src/editor/validation_quick_fixes.ts`)** | Pure function mapping `(doc, ValidationError)` to `ReadonlyArray<ValidationQuickFix>` (`{ label, ops: PatchOperation[] }`). | Never emits destructive guesses or silently deletes non-stale records. | **Yes** — shared by `ValidationDock` and `CommandPalette`. |
| **`<WorkbenchShell />` + 3 Domain Workbenches** | Shared 2-pane record picker + section grid + `"Open Raw Tab →"` header chrome; 3 focused domain views (`NpcWorkbench`, `SettlementWorkbench`, `DeityLawWorkbench`) delegating field edits to `<ZodFormRenderer />` & domain micro-widgets. | Does not replace the 53 raw schema tabs; strictly complements them under the dedicated `🛠️ Workbenches` Activity Bar group. | **Yes** — eliminates cross-tab hunting while preserving 100% schema fidelity. |

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Default dictionary entry creation** | **Create (Step 1):** `buildDefaultCampaignRecord` (`src/editor/default_record_builder.ts`) | `EditorSidebar.tsx`, `InlineReferenceDrawer.tsx`, `validation_quick_fixes.ts`, `WorkbenchShell.tsx` | Evicts private `buildDefaultDictionaryEntry` in `EditorSidebar.tsx` |
| **Fuzzy search ranking** | **Reuse:** `scoreFuzzyTextMatch` (`src/utils/fuzzy_match.ts`) | `command_palette_index.ts`, `TagChipsField.tsx` | Prevents bespoke `.includes()` / fuzzy scoring clones |
| **Utility AI curve evaluation** | **Reuse:** `evaluateResponseCurve` (`src/systems/ai.system.ts`) | `UtilityCurveSvgWidget.tsx` | Guarantees 0% math drift between editor SVG preview and runtime AI |
| **AST schema metadata & ref maps** | **Reuse:** `resolveSchemaFieldMetaForPath`, `EDITOR_REFERENCE_TO_CATEGORY`, `buildReferenceIndex` | `ZodFormRenderer`, `ZodFormPrimitives`, `InlineReferenceDrawer`, `command_palette_index.ts`, `validation_quick_fixes.ts`, Workbenches | Zero hardcoded category/FK lookup tables |
| **Layered SVG topology layout** | **Create (Step 1):** `computeLayeredTopologyLayout` (`src/editor/topology_layout.ts`) + `<TopologyGraphSvg />` | `DialogueEditor.tsx`, `QuestTopologyView.tsx`, `SchemeTopologyView.tsx` | Prevents 3 separate ad-hoc SVG coordinate calculators |
| **Playtest-to-Editor return flow** | **Create (Step 1):** `playtest_bridge.ts` (`isEditorPlaytestSession`, `markEditorPlaytestActive`, `clearEditorPlaytestActive`, `returnToEditorFromPlaytest`) | `EditorToolbar.tsx`, `AreaStaticPainter.tsx`, `NarrativeFuzzer.tsx`, `session_dom.ts`, `TacticalScannerCard.tsx`, `HudRoot.tsx`, `input_scope_manager.ts` | Prevents scattered raw `sessionStorage` key writes/reads |
| **Mod Patch ZIP export** | **Extend:** `EditorController.exportModPatchZipWorkspace()` (`src/editor/campaign_editor.ts`) calling `writeCampaignModPatchToZip` | `EditorToolbar.tsx` | Prevents toolbar from duplicating download/blob/validation boilerplate |
| **Editor keyboard shortcuts** | **Extend:** `command_catalog.ts` + `input_scope_manager.ts` | `EditorShell.tsx` (`Ctrl+K`, `Ctrl+\``, LIFO `Escape`), `HudRoot.tsx` (`Shift+F2`) | Zero rogue `window.addEventListener('keydown')` shortcuts |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Micro-widget dispatch** | `if (basePath.includes('/schedules/') \|\| key === 'considerations')` | Dispatch strictly on `editorMeta?.widgetHint` (`schedule_24h_strip`, `utility_curve_svg`, `tag_chips`, `quest_graph`, `scheme_graph`, `dialogue_graph`) | **Yes** |
| **Inline `+ New` trigger** | Hardcoded list `if (key === 'scheduleId' \|\| key === 'dialogueId')` | Render `+ New` whenever `editorMeta?.inlineCreateTarget` resolves to a valid dictionary via `EDITOR_REFERENCE_TO_CATEGORY` | **Yes** |
| **Tag autocomplete options** | Hardcoded static string array of tags | Merge live `doc.tagRegistry` keys + canonical protocol-key prefixes (`src/constants/protocol_keys.constants.ts`) | **Yes** |
| **Command Palette entries** | Hardcoded tab/category menu | Project dynamically from `VIEW_GROUPS`, `CampaignData`, `doc.tagRegistry`, `buildReferenceIndex`, and `dedupeValidationDiagnostics` | **Yes** |
| **Validation Quick Fixes** | Per-campaign hardcoded repairs | Inspect `ValidationError` path + `resolveSchemaFieldMetaForPath` + `EDITOR_REFERENCE_TO_CATEGORY` to emit generic RFC 6902 patches | **Yes** |
| **Playtest Inspect target** | Reading DOM text from tooltip header | Carry canonical `entityTemplateId` & `areaId` on `InspectTooltipDTO` projected from ECS `Identity`/spawn provenance | **Yes** |

---

## 4. Architecture & Concrete Implementation Steps

### Step 1: Canonical Pure Editor Engines & Bridges (Headless SPOCs)
1. **`src/editor/default_record_builder.ts`:**
   - Extract `buildDefaultValueForZodSchema` (re-exporting from `zod_form_helpers.ts` for backward compatibility) and export `buildDefaultCampaignRecord(categoryKey: keyof CampaignData, newId: string): unknown`.
   - Route `EditorSidebar.tsx` through `buildDefaultCampaignRecord`.
2. **`src/editor/topology_layout.ts`:**
   - Pure deterministic layered DAG layout:
     ```ts
     export interface TopologyNodeInput {
       readonly id: string;
       readonly label: string;
       readonly subtitle?: string | undefined;
       readonly tone?: 'start' | 'default' | 'accent' | 'warn' | 'muted' | undefined;
       readonly targetPath?: string | undefined;
     }
     export interface TopologyEdgeInput {
       readonly from: string;
       readonly to: string;
       readonly label?: string | undefined;
     }
     export interface LayeredTopologyResult {
       readonly width: number;
       readonly height: number;
       readonly nodes: ReadonlyArray<PositionedTopologyNode>;
       readonly edges: ReadonlyArray<PositionedTopologyEdge>;
       readonly unreachableNodeIds: ReadonlyArray<string>;
       readonly hasCycle: boolean;
     }
     ```
3. **`src/editor/command_palette_index.ts`:**
   - Export `CommandPaletteItem` (`kind: 'workbench' | 'category' | 'record' | 'tag' | 'issue'`, `id`, `title`, `subtitle`, `keywords`, `action`), `buildCommandPaletteItems(doc, issues)`, and `filterCommandPaletteItems(items, query)` powered by `scoreFuzzyTextMatch`.
4. **`src/editor/validation_quick_fixes.ts`:**
   - Export `ValidationQuickFix { readonly id: string; readonly label: string; readonly ops: ReadonlyArray<PatchOperation> }` and `buildValidationQuickFixes(doc: CampaignData, issue: ValidationError): ReadonlyArray<ValidationQuickFix>`.
   - Handle:
     - Unknown/missing referenced record on a path whose AST metadata (`resolveSchemaFieldMetaForPath`) or `resolveFieldReferenceKind` maps via `EDITOR_REFERENCE_TO_CATEGORY` -> `"Create <kind> '<missingId>'"`.
     - Unregistered tag -> `"Register tag '<tag>'"` (adds entry to `/tagRegistry/<tag>`) and `"Remove tag '<tag>'"` (removes array element at issue path if valid array index).
     - Invalid `/rules/map/startingAreaId` -> `"Set starting area to '<firstAreaId>'"`.
     - Self-referential `/manifest/baseCampaignId` -> `"Clear baseCampaignId"`.
     - Invalid `/manifest/deletedRecords/<cat>` -> `"Remove invalid deletedRecords.<cat>"`.
5. **Playtest Bridge & `InspectTooltipDTO` (`src/rendering/viewport_snapshot.types.ts`, `src/rendering/inspect_tooltip.ts`, `src/rendering/ui/editor/playtest_bridge.ts`, `src/core/session/session_dom.ts`):**
   - Add optional `entityTemplateId?: string | undefined` and `areaId?: string | undefined` to `InspectTooltipDTO`.
   - In `inspect_tooltip.ts`, attach `entityTemplateId` (from `Renderable`/`Identity`/template ID component if present on the top inspected entity, verified against `state.campaign.entities`) and `areaId: state.currentAreaId`.
   - Create `src/rendering/ui/editor/playtest_bridge.ts` with `markEditorPlaytestActive`, `isEditorPlaytestSession`, `clearEditorPlaytestActive`, and `returnToEditorFromPlaytest(target?)`.
   - Update `session_dom.ts` to mark `editor_playtest_active = 'true'` when launching a playtest session (and clear it on non-playtest `startNewGame` / `loadGame`).
6. **Keyboard Commands (`src/core/input/command_catalog.ts`, `src/core/input/input_scope_manager.ts`):**
   - Add `editor.command_palette` (`Ctrl+K` / `Cmd+K`, `allowInTextInput: true`), `editor.toggle_problems` (`Ctrl+\``, `allowInTextInput: true`), and `playtest.return_to_editor` (`Shift+F2`, scope `'world_gameplay'`, `allowInTextInput: false`).
   - Extend `EditorInputHook` with `onCommandPalette?: () => void` and `onToggleProblems?: () => void`, plus a `playtestReturnHook?: () => void` (or handle in `HudRoot` / `InputScopeManager`).

### Step 2: Store, Command Palette, Upgraded Problems Dock & Inline Reference Drawer
1. **Extend `editor_config.ts` & `editor_store_helpers.ts` / `editor_store.ts`:**
   - Add `'workbenches'` (`icon: '🛠️'`, `label: 'Workbenches'`) as the first group in `EDITOR_GROUP_DEFS` with 3 custom tabs:
     - `workbench_npc` (`NPC Workbench`, `panelType: 'custom'`)
     - `workbench_settlement` (`Settlement Workbench`, `panelType: 'custom'`)
     - `workbench_deity_law` (`Deity & Law Workbench`, `panelType: 'custom'`)
   - Extend `EditorTabId` with `'workbench_npc' | 'workbench_settlement' | 'workbench_deity_law'`.
   - Extend `EditorStoreSnapshot` with:
     - `commandPaletteOpen: boolean`
     - `inlineDrawer: InlineDrawerRequest | null`
   - Update `EditorShell.tsx` `onEscape` for strict LIFO dismissal (`commandPaletteOpen` -> `inlineDrawer` -> `whereUsedTarget` -> `validationDockOpen` -> `requestExitEditor`).
2. **`src/rendering/ui/editor/CommandPaletteModal.tsx`:**
   - Keyboard-first modal (`ArrowUp`/`ArrowDown`, `Enter`, `Escape`) displaying unboxed metadata (`Category · Record ID`) with category/type quick filter tabs (`All | Workbenches | Records | Tags | Issues`) and instant jump.
3. **Upgrade `src/rendering/ui/editor/ValidationDock.tsx`:**
   - Add segmented severity filter buttons (`All`, `Errors`, `Warnings`), path/message search input, and inline `"Fix: ..."` buttons from `buildValidationQuickFixes` executing `controller.applyOperations(fix.ops, false)`.
4. **`src/rendering/ui/editor/InlineReferenceDrawer.tsx`:**
   - Slide-over right drawer for creating (or quick-editing) any `inlineCreateTarget` record using `<ZodFormRenderer />` backed by a scratch `CampaignEditor` seeded with `buildDefaultCampaignRecord`.
   - Save commits both the new record (`/${targetCategory}/${newId}`) and parent link (`parentFieldPath -> newId`) in a single atomic `controller.applyOperations` call!
   - Wire inline `+ New` (and `↗` jump) buttons beside reference `<Select />` in `ZodFormPrimitives.tsx` (and scalar `ZodRecordEditor.tsx` when `inlineCreateTarget` is present).

### Step 3: Domain Micro-Widgets (`widgetHint` Dispatch) & SVG Topology Maps
1. **`src/rendering/ui/editor/widgets/Schedule24hStripWidget.tsx`:**
   - 24-hour (`00..24`) interactive horizontal strip with tabular hour ticks, wrap-around block splitting (`22..6`), uncovered gap indicators, and click-to-focus block index (`onSelectBlock(index)`).
   - Dispatched in `ZodArrayField` when `editorMeta?.widgetHint === 'schedule_24h_strip'`.
2. **`src/rendering/ui/editor/widgets/UtilityCurveSvgWidget.tsx`:**
   - Live SVG response curve plot sampling `evaluateResponseCurve` across `[0, 1]` with axis ticks, tabular midpoint/threshold readout, and inversion indicator.
   - Dispatched in `ZodObjectField` when `editorMeta?.widgetHint === 'utility_curve_svg'`.
3. **`src/rendering/ui/editor/widgets/TagChipsField.tsx`:**
   - Replaces flat `MultiSelectTagsField` checkbox wall in `ZodFormRenderer.tsx` / `ZodFormPrimitives.tsx` with searchable autocomplete tag chips (`scoreFuzzyTextMatch`) drawing from `doc.tagRegistry` + canonical protocol-key prefixes (`PROTOCOL_KEY_PREFIXES` / `TAG_PREFIX_SUGGESTIONS`), allowing Enter-to-add and click-`✕`-to-remove.
4. **`src/rendering/ui/editor/widgets/TopologyGraphSvg.tsx` & Domain Views:**
   - Shared interactive SVG topology map (`viewBox`, crisp hairline nodes, cubic edges with arrow markers, unreachable-node warning indicator, click-to-select callback).
   - Wire into:
     - `DialogueEditor.tsx` (`dialogue_graph`: visual branching tree above/beside node cards; clicking a node highlights & scrolls to `[data-field-path]`).
     - `QuestTopologyView.tsx` (rendered inside `ZodObjectField` when `editorMeta?.widgetHint === 'quest_graph'`, showing Objectives → Gate → Rewards → `nextQuestId` with click-to-jump).
     - `SchemeTopologyView.tsx` (rendered inside `ZodObjectField` when `editorMeta?.widgetHint === 'scheme_graph'`, showing Villain → Phase Slots → matching `phaseBlocks` → Area mutations with click-to-jump).

### Step 4: Compound Task Workbenches, Playtest HUD Bridge & Mod Patch Toolbar
1. **`src/rendering/ui/editor/workbenches/WorkbenchShell.tsx`:**
   - Shared 2-column workbench layout (searchable left record picker + `+ New` button + right structured section grid with `"Open Raw Tab →"` jump buttons).
2. **`src/rendering/ui/editor/workbenches/NpcWorkbench.tsx`:**
   - Authoring an NPC across linked registries in one screen: Entity Identity & Appearance (glyph swatch, tags, faction) + Routine & Labor (`occupationId`, linked Occupation card, `defaultScheduleTemplateId` + live `<Schedule24hStripWidget />`) + AI & Dialogue (`aiProfileId` + `dialogueId` with inline `+ New` drawers) + Social & Faith (`preferencePoolId`, `deityId`).
3. **`src/rendering/ui/editor/workbenches/SettlementWorkbench.tsx`:**
   - Authoring a Settlement across linked registries: Demographic Profile (`speciesWeights`, `occupationWeights`, `cohortTemplateByOccupation`) + Settlement Categories (`gpLimitInBaseUnits`, population bounds, `readyCashFormulaDivisor`) + Crops (`seedItemId`, harvest yields) + Civic Policies.
4. **`src/rendering/ui/editor/workbenches/DeityLawWorkbench.tsx`:**
   - Authoring Religion & Justice side-by-side: Deity (`allowedAlignments`, `favoredWeaponId`, `avatarTemplateId`, `tabooTags`, edicts/anathemas) + Law Profiles (offenses, fines, enforcement faction/tags) with live cross-reference jump links.
5. **Playtest HUD Bridge (`TacticalScannerCard.tsx` + `HudRoot.tsx`):**
   - In `<TacticalScannerCard />`, when `isEditorPlaytestSession()` is true and `inspectTooltip.entityTemplateId` exists, render an `"Edit in Editor"` button calling `returnToEditorFromPlaytest({ templateId })`.
   - In `<HudRoot />`, when `isEditorPlaytestSession()` is true, render a compact top-center Playtest return button (`Return to Editor · Shift+F2`) and bind `Shift+F2` (`playtest.return_to_editor`).
6. **Mod Override Toolbar (`campaign_editor.ts` + `EditorToolbar.tsx`):**
   - Add `exportModPatchZipWorkspace()` to `EditorController` / `CampaignEditor`: resolves `doc.manifest.baseCampaignId` via `loadCampaign(baseId)`, calls `writeCampaignModPatchToZip(baseDoc, doc)`, and downloads `${id}_mod_patch.zip`.
   - Add `Ctrl+K` quick-jump button, `Base Campaign` `<Select />` (loaded from `loadCampaignRegistry()`), and `"Export Mod Patch"` button to `EditorToolbar.tsx`.
7. **Styling (`src/styles/views/editor.css`):**
   - Add compact, semantic `--ui-*` styles for Command Palette, Slide-Over Drawer, 24h Schedule Strip, Utility Curve SVG, Tag Chips, Topology SVG, Workbenches, and Playtest Return strip across `obsidian-brass`, `parchment`, and `retro-crt`.

---

## 5. Cascading Effects & Dependency Check
- All new `src/editor/*.ts` pure helpers import only `src/types/`, `src/constants/`, `src/utils/`, and sibling `src/editor/` modules (strictly passing `lint:arch`).
- `UtilityCurveSvgWidget.tsx` (`src/rendering/ui/editor/widgets/`) imports `evaluateResponseCurve` from `src/systems/ai.system.ts` (allowed by `.dependency-cruiser.cjs`; zero reverse imports from `systems` to `rendering`).
- No barrel (`index.ts`) files created.
- Every new file will be registered in `docs/ssot/ssot_console.json` and regenerated via `bun scripts/map-codebase.ts`.

---

## 6. Authentic Live-Pipeline Test Strategy
1. **Pure Logic Tests (`tests/editor/editor_ux_overhaul.test.ts`):**
   - `buildDefaultCampaignRecord`: generates schema-valid defaults across representative categories (`schedules`, `deities`, `dialogues`, `entities`, `items`, `lawProfiles`, `crops`).
   - `buildCommandPaletteItems` & `filterCommandPaletteItems`: finds records, tags, workbenches, and validation issues on real `shroudgarde` campaign.
   - `buildValidationQuickFixes`: produces valid RFC 6902 patches for broken entity/item/deity refs, unregistered tags, invalid `startingAreaId`, and invalid `deletedRecords`; applying fixes via `CampaignEditor.applyOperations` resolves the validation error and cleanly undoes via `controller.undo()`.
   - `computeLayeredTopologyLayout`: handles branching trees, cycles, and unreachable nodes deterministically.
2. **Preact UI Integration Tests (`tests/ui/editor_ux_overhaul_ui.test.tsx` + `tests/ui/campaign_editor.test.tsx`):**
   - `Ctrl+K` opens `<CommandPaletteModal />`, filters on real `shroudgarde` data, and `Enter` navigates to the selected record/workbench.
   - `<ValidationDock />` filters by severity and executes a 1-click Quick Fix mutating the real `CampaignEditor` document.
   - Inline `+ New` button on a `zRef(..., { inlineCreateTarget })` field opens `<InlineReferenceDrawer />`, saves a brand-new record, binds the parent field in **one atomic undo step**, and `controller.undo()` reverts both cleanly.
   - Micro-widgets render and interact cleanly: `<Schedule24hStripWidget />` (including wrap-around `22..6`), `<UtilityCurveSvgWidget />` (matching `evaluateResponseCurve`), `<TagChipsField />` (autocomplete add + remove), and `<TopologyGraphSvg />` inside `DialogueEditor` / `Quest` / `Scheme`.
   - All 3 Compound Workbenches (`NpcWorkbench`, `SettlementWorkbench`, `DeityLawWorkbench`) mount under `🛠️ Workbenches`, project linked `shroudgarde` records, and mutate real document fields.
   - Playtest-to-Editor bridge: inspecting a real spawned `shroudgarde` NPC populates `InspectTooltipDTO.entityTemplateId`, renders `"Edit in Editor"` in `<TacticalScannerCard />` strictly when `editor_playtest_active === 'true'`, and clicking it rehydrates `editorStore` into `UIMode.Editor` focused on that NPC.
   - `EditorToolbar` Base Campaign selector updates `manifest.baseCampaignId` and `"Export Mod Patch"` invokes `exportModPatchZipWorkspace()`.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

- [x] **1. Scratch Controller Isolation Inside `<InlineReferenceDrawer />`:** While the author fills out a new Schedule or Deity in the slide-over drawer, edits MUST NOT push intermediate patches onto the main `CampaignEditor` undo stack. Using a lightweight local `CampaignEditor` scratch document and committing `[add target, update parentField]` on Save guarantees clean 1-step Undo and zero dirty state on Cancel/Escape!
- [x] **2. Entity Template ID Provenance on Spawned Actors:** Need to verify how `ecs_spawner.ts` stores template ID on spawned entities (e.g., `Identity.templateId` or `EntityTemplateId` component or `Renderable` metadata) before wiring `inspect_tooltip.ts` so `entityTemplateId` works for both static placed NPCs and M215 promoted cohort NPCs!
- [x] **3. Command Palette Keyboard Scope & Focus Trapping:** While `CommandPaletteModal` is open, `ArrowUp`/`ArrowDown`/`Enter` must navigate palette results rather than sidebar/map, and `Escape` must close only the palette (handled cleanly inside `EditorShell`'s LIFO `onEscape` and the modal's input `onKeyDown`).
- [x] **4. `EditorSidebar` Visibility for Workbenches:** Because `workbench_npc`, `workbench_settlement`, and `workbench_deity_law` declare `panelType: 'custom'`, `EditorSidebar` already hides automatically (`tab?.panelType === 'dictionary'`), letting each Workbench own its full split layout without double sidebars!
- [x] **5. Zero Keybind Collisions Across `modern` and `classic_vi`:** `Ctrl+K` and `Ctrl+\`` live strictly in `'editor'` scope (never colliding with gameplay `k`), and `Shift+F2` is unused across both presets (`F1` Help, `F2` Editor Playtest, `F6` HUD Focus).

---

## Planning Checklist Status
- [x] Re-Evaluated Generalizations Against Concrete Design
- [x] SPOC & Reuse Table
- [x] Declarative Purity & Canonical Schema Audit
- [x] Cascading Effects & Dependency Check
- [x] Authentic Live-Pipeline Test Strategy
- [x] Task-Specific Planning Considerations (5 items)
