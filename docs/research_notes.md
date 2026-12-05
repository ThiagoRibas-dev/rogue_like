# Phase 1 — Research Notes: Milestone 217 (Campaign Editor UX Overhaul)

*Target Milestone:* [`docs/MILESTONES.md`](MILESTONES.md#L2878-L2883) — Milestone 217  
*Preceding Foundation:* Milestone 216 ([`docs/EDITOR_UX_RESEARCH.md`](EDITOR_UX_RESEARCH.md))  
*Design Constitution:* [`docs/UI_UX_STANDARDS.md`](UI_UX_STANDARDS.md)  
*Confirmed User Choices:*
1. **Workbenches Navigation:** Dedicated `🛠️ Workbenches` Activity Bar group at top of Activity Bar (`NPC Workbench`, `Settlement Workbench`, `Deity & Law Workbench`), paired with `"Open Raw Tab →"` jump links.
2. **Visual Graph/Tree Views (Dialogues, Quests, Schemes):** Deterministic auto-layout SVG topology map with click-to-edit selection (zero persisted x/y coordinates).
3. **Playtest-to-Editor Inspect Bridge:** `"Edit in Editor"` button inside the Inspect tooltip (`TacticalScannerCard`) plus a Playtest HUD shortcut (`Shift+F2` / banner button).
4. **Mod Override Export UX:** Explicit `Base Campaign` selector + `"Export Mod Patch"` ZIP button in `EditorToolbar`.

---

## 1. Codebase Discovery & Bottleneck Baseline

Milestone 216 completed the underlying metadata and mod-layer engine (`_def.editorMeta`, `schema_metadata_index.ts`, 100% `EditorReferenceKind` parity, `campaign_mod_merge.ts`, sparse loader/ZIP). Milestone 217 brings those capabilities into the interactive Preact Campaign Editor UI.

### Current Codebase State Audit
- **Shell & Routing (`EditorShell.tsx`, `EditorActivityBar.tsx`, `EditorWorkspace.tsx`, `editor_config.ts`):**
  - 6 Activity Bar groups (`core`, `actors`, `narrative`, `world`, `adversary`, `tools`) hosting 53 auto-discovered `CampaignDataSchema` categories (`actors` alone has 22 horizontal tabs).
  - `EditorStore` (`editor_store.ts`) manages `activeGroupId`, `activeTabId`, `activeItemId`, `validationDockOpen`, `whereUsedTarget`, `newCampaignModalOpen`, and `navigateToPath`.
- **Keyboard Dispatcher (`command_catalog.ts`, `input_scope_manager.ts`):**
  - Already registers `editor.undo`, `editor.redo`, `editor.save`, `editor.playtest` under scope `'editor'`. Missing `editor.command_palette` (`Ctrl+K` / `Cmd+K`), `editor.toggle_problems` (`Ctrl+\``), and `playtest.return_to_editor` (`Shift+F2`).
- **Validation Dock (`ValidationDock.tsx`):**
  - Lists deduplicated issues with click-to-jump (`navigateToPath`), but lacks severity filter tabs (`All | Errors | Warnings`), text filter, and executable one-click Quick Fixes (`PatchOperation[]`).
- **Forms & Widgets (`ZodFormRenderer.tsx`, `ZodFormPrimitives.tsx`, `ZodFormContainers.tsx`):**
  - Already resolve `editorMeta` (`widgetHint`, `inlineCreateTarget`, `workbenchGroup`, `referenceLookup`) and emit `data-*` attributes, but currently:
    - `inlineCreateTarget` has no `+ New` slide-over drawer trigger yet.
    - `schedule_24h_strip`, `utility_curve_svg`, `dialogue_graph`, `quest_graph`, `scheme_graph` have no rendered micro-widget components yet.
    - `tag_chips` still renders a flat unbounded checkbox grid (`MultiSelectTagsField`) without search or protocol-key suggestions.
- **Playtest Loop (`EditorToolbar.tsx`, `session_dom.ts`, `inspect_tooltip.ts`, `TacticalScannerCard.tsx`):**
  - Launching playtest writes `editor_active_document` and `editor_playtest = 'true'` to `sessionStorage`, then `session_dom.ts` removes `editor_playtest` immediately on boot—meaning the live HUD cannot currently tell it is inside an active playtest session, and `InspectTooltipDTO` does not carry `entityTemplateId` or `areaId`.
- **Mod Layering UI (`EditorToolbar.tsx`, `campaign_editor.ts`):**
  - `writeCampaignModPatchToZip` exists in `workspace_file_service.ts`, but `EditorController` / `EditorToolbar` only expose full-campaign `Export ZIP` and have no `Base Campaign` picker.

---

## 2. Console Generalization & Anti-Silo Trade-Off Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Dialogue / Quest / Scheme Visual Graphs** | Generic pure `computeLayeredTopologyLayout` (`src/editor/topology_layout.ts`) + `<TopologyGraphSvg />` renderer (`src/rendering/ui/editor/widgets/TopologyGraphSvg.tsx`) | Dialogues, Quests, and Schemes all need deterministic layered DAG/tree layout, unreachable-node flagging, cycle detection, and click-to-focus SVG rendering. One shared pure layout engine + SVG component avoids 3 bespoke graph engines. | Do NOT merge with `WorldGraph.tsx` (which is a 2D force-directed + 3D Three.js atlas over spatial portals with canvas physics). Keep `<TopologyGraphSvg />` strictly stateless auto-layout SVG (zero persisted x/y coordinates, zero canvas drag physics). | **Generalize** as shared pure layout + SVG primitive with 3 thin domain adapters. |
| **Inline `+ New` Reference Creation** | Generic `<InlineReferenceDrawer />` driven strictly by `editorMeta.inlineCreateTarget` + `EDITOR_REFERENCE_TO_CATEGORY` + `CampaignCategorySchemas` | Works automatically for all 50+ dictionary categories (`schedule`, `dialogue`, `ai`, `lawProfile`, `deity`, `occupation`, `item`, `entity`, `area`, etc.) without per-entity modal boilerplate. Commits new entry + parent field update in 1 atomic undoable patch. | Limit nesting to depth 1 (opening a second drawer inside a drawer replaces or warns rather than stacking infinite modal drawers, avoiding NWN Aurora modal-stack hell). | **Generalize** as a single metadata-driven slide-over drawer. |
| **Default Record Synthesis** | Canonical `buildDefaultCampaignRecord(categoryKey, newId)` SPOC (`src/editor/default_record_builder.ts`) | Currently `EditorSidebar.tsx` has a private `buildDefaultDictionaryEntry` while `zod_form_helpers.ts` has `buildDefaultValueForZodSchema`. Sidebar `+ Add`, Inline `+ New` Drawer, Validation Quick Fixes, and Workbenches all need valid default entries. | Do NOT bake campaign-specific lore defaults; derive strictly from `CampaignCategorySchemas[categoryKey]` Zod defaults/shapes plus `id`/`name`/`title` hydration. | **Consolidate** into one canonical SPOC. |
| **Validation Quick Fixes** | Pure `buildValidationQuickFixes(doc, issue)` SPOC (`src/editor/validation_quick_fixes.ts`) returning structured `{ label, ops: PatchOperation[] }` | Keeps quick-fix logic pure, deterministic, undoable through `controller.applyOperations`, and directly unit-testable without DOM mounting. Works identically in `ValidationDock` and `Ctrl+K` Command Palette. | Only emit safe, unambiguous deterministic fixes (create missing stub record, remove stale tag, register missing tag, set fallback `startingAreaId`, clear self-referential `baseCampaignId`, drop invalid `deletedRecords` key). Never guess complex narrative prose or silently delete user records. | **Generalize** as pure patch generator consumed by Dock & Palette. |
| **Compound Task Workbenches** | Shared `<WorkbenchShell />` layout primitive (`RecordPicker + LinkedSectionCards + OpenRawLink`) hosting 3 focused views (`NpcWorkbench`, `SettlementWorkbench`, `DeityLawWorkbench`) | Eliminates duplicate 2-pane picker + section-header + raw-jump plumbing across all 3 workbenches while keeping each workbench's linked cross-registry projection crisp and focused. | Do NOT try to auto-generate entire multi-registry workbench layouts purely from `workbenchGroup` tags alone—each workbench needs intentional domain grouping (e.g., showing live 24h schedule strip next to occupation on an NPC), while delegating all actual field controls back to `<ZodFormRenderer />`! | **Hybrid:** Shared `<WorkbenchShell />` + 3 thin declarative domain views delegating forms to `<ZodFormRenderer />`. |
| **Playtest-to-Editor Bridge** | Pure `playtest_bridge.ts` session helper + optional `entityTemplateId` / `areaId` on `InspectTooltipDTO` | Works identically for Classic and D&D 3.5e campaigns (zero ruleset branching) and reuses existing `sessionStorage` playtest flow and `editorStore.navigateToPath`. | Never leak `entityTemplateId` or editor buttons into normal non-playtest gameplay (`isEditorPlaytestSession()` strictly gates UI visibility; diegetic gameplay stays 100% pure). | **Generalize** at Console level, strictly playtest-gated. |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

| Recurring Operation | Existing Canonical SPOC / Fragmented Sites | Milestone 217 Action |
| :--- | :--- | :--- |
| **Fuzzy Search Scoring** | `scoreFuzzyTextMatch` in `src/utils/fuzzy_match.ts` | **Reuse** directly in `command_palette_index.ts` and `TagChipsField.tsx` (zero duplicate fuzzy matchers). |
| **Utility AI Curve Math** | `evaluateResponseCurve` in `src/systems/ai.system.ts:93` | **Reuse** directly in `<UtilityCurveSvgWidget />` (100% runtime parity, allowed by `lint:arch`). |
| **Schema Field Metadata & Reference Targets** | `resolveSchemaFieldMetaForPath` (`src/editor/schema_metadata_index.ts`), `EDITOR_REFERENCE_TO_CATEGORY` (`src/types/editor_metadata.types.ts`), `buildReferenceIndex` (`src/editor/reference_index.ts`) | **Reuse** directly across `InlineReferenceDrawer`, `ZodFormRenderer` micro-widgets, `CommandPalette`, `ValidationQuickFixes`, and Workbenches. |
| **Default Dictionary Entry Creation** | **Fragmented (2 sites):** `buildDefaultDictionaryEntry` in `EditorSidebar.tsx:18` and `buildDefaultValueForZodSchema` in `zod_form_helpers.ts` | **Consolidate** into `src/editor/default_record_builder.ts` (`buildDefaultCampaignRecord`) and route `EditorSidebar`, `InlineReferenceDrawer`, `ValidationQuickFixes`, and Workbenches through it. |
| **Mod Patch ZIP Export & Base Registry** | `writeCampaignModPatchToZip` (`src/editor/workspace_file_service.ts`), `loadCampaignRegistry` & `loadCampaign` (`src/core/loader.ts`) | **Reuse** via new `exportModPatchZipWorkspace()` method on `EditorController` / `CampaignEditor`. |
| **Global Keyboard Shortcuts** | `commandRegistry` (`command_catalog.ts`) + `inputScopeManager` (`input_scope_manager.ts`) | **Extend** with `editor.command_palette` (`Ctrl+K`), `editor.toggle_problems` (`Ctrl+\``), and `playtest.return_to_editor` (`Shift+F2`)—zero rogue `window.addEventListener('keydown')` listeners! |
| **Validation Path Normalization & Dedupe** | `toFormPathString` (`validation_path.ts`), `dedupeValidationDiagnostics` (`editor_store_helpers.ts`) | **Reuse** in `ValidationDock`, `ValidationQuickFixes`, and `CommandPalette`. |

---

## 4. Three-Tier & Declarative Purity Check

- **Tier 1 (Console):** All Milestone 217 components live in `src/editor/`, `src/rendering/editor/`, `src/rendering/ui/editor/`, `src/rendering/ui/hud/`, `src/core/input/`, and `src/styles/views/editor.css`. Zero ruleset-specific (`dnd35e` / `classic`) branches anywhere.
- **Tier 2 (Cartridge):** No changes needed—`getEditorViewGroups(VIEW_GROUPS)` on `RulesetContract` automatically carries the new `'workbenches'` group cleanly across all rulesets.
- **Tier 3 (Campaign JSON):** Zero schema-breaking changes; all new features operate on existing Milestone 216 `_def.editorMeta` annotations (`widgetHint`, `inlineCreateTarget`, `workbenchGroup`) and `manifest.baseCampaignId`.
- **"New Content Mod" Litmus Test:**
  - *If a campaign author adds a new campaign record, tag, schedule, deity, or mod layer tomorrow, do they edit any `.ts` file?* **No.** Command Palette, Tag Chips, Inline Drawers, Schedule Strip, Utility Curve SVG, Topology Maps, Quick Fixes, and Mod Patch Export all project live from `CampaignData` and `CampaignDataSchema` metadata.

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| Add `'workbenches'` group & `workbench_*` tabs to `VIEW_GROUPS` and `EditorTabId` | `editor_config.ts`, `editor_store_helpers.ts`, `editor_store.ts` | `EditorActivityBar.tsx`, `EditorSidebar.tsx` (custom panel hides raw sidebar), `EditorWorkspace.tsx`, `RulesetContract.getEditorViewGroups` | `tests/ui/campaign_editor.test.tsx` (verify `auto-discovers 100% of CampaignDataSchema keys` still passes and `activeGroups[0]` behavior in tests that call `bindController`) |
| Add `editor.command_palette`, `editor.toggle_problems`, `playtest.return_to_editor` commands | `command_catalog.ts`, `input_scope_manager.ts`, `EditorInputHook` | `EditorShell.tsx`, `HudRoot.tsx`, `HelpModal.tsx` (`F1` Help auto-lists new commands), Settings `KeybindMatrix` | Existing keyboard/command tests (`tests/core/input*`, `tests/ui/campaign_editor.test.tsx`—verify 0 keybind collisions across `modern` and `classic_vi`) |
| Extend `InspectTooltipDTO` with optional `entityTemplateId` / `areaId` | `viewport_snapshot.types.ts`, `inspect_tooltip.ts` | `TacticalScannerCard.tsx`, `playtest_bridge.ts` | Ensure `exactOptionalPropertyTypes` spreads optional keys cleanly and normal gameplay HUD renders identically when not playtesting |
| Persist `editor_playtest_active` in `sessionStorage` | `EditorToolbar.tsx`, `AreaStaticPainter.tsx`, `NarrativeFuzzer.tsx`, `session_dom.ts` | `HudRoot.tsx`, `TacticalScannerCard.tsx`, `playtest_bridge.ts`, `MainMenu` (clear flag on normal New Game / Load Game) | Returning from playtest into `UIMode.Editor` must re-bind `CampaignEditor` on `editorStore` from `editor_active_document` without losing unsaved edits |
| Inline `+ New` Slide-Over Drawer (`InlineReferenceDrawer.tsx`) | `ZodFormPrimitives.tsx`, `ZodRecordEditor.tsx`, `editor_store.ts` | `EditorShell.tsx`, `CampaignEditor.applyOperations` (single atomic undo step) | Must honor `Escape` close before triggering Editor Exit prompt! |
| Domain Micro-Widgets in `ZodFormRenderer` / `ZodFormContainers` / `ZodFormPrimitives` | `editorMeta.widgetHint` (`schedule_24h_strip`, `utility_curve_svg`, `tag_chips`, `quest_graph`, `scheme_graph`, `dialogue_graph`) | `ZodFormRenderer.tsx`, `ZodFormContainers.tsx`, `ZodFormPrimitives.tsx`, `DialogueEditor.tsx`, `NpcWorkbench.tsx` | Keep `data-field-path` and `data-widget-hint` attributes intact so existing Milestone 216 tests & `navigateToPath` continue passing |
| `exportModPatchZipWorkspace()` + Base Campaign picker in `EditorToolbar` | `campaign_editor.ts`, `EditorToolbar.tsx`, `loadCampaignRegistry`, `loadCampaign` | `writeCampaignModPatchToZip` (`workspace_file_service.ts`) | Handle async base campaign loading errors gracefully via `dialogService.alert` |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

- [x] **1. `Escape` Priority with Overlays Inside `UIMode.Editor`:** Currently `EditorShell`'s `onEscape` calls `requestExitEditor()`, which pops an Exit confirm dialog. When `CommandPalette` or `InlineReferenceDrawer` is open, pressing `Escape` MUST close the topmost editor overlay first (LIFO: `CommandPalette` -> `InlineReferenceDrawer` -> `WhereUsedDrawer` -> `ValidationDock` -> `requestExitEditor`) rather than prompting to exit the editor!
- [x] **2. `Ctrl+K` & `Ctrl+\`` While Typing in Form Inputs (`TextInputGuard`):** In `command_catalog.ts`, `editor.command_palette` and `editor.toggle_problems` MUST set `allowInTextInput: true` and `preventDefault: true` so authors can hit `Ctrl+K` even while focused inside a `<TextInput>` or `<Select>`, matching VS Code / Godot behavior.
- [x] **3. Playtest-to-Editor Return Without Reloading or Losing Document State:** In a real browser session, `launchEditorPlaytest()` reloads the page with `editor_active_document` in `sessionStorage`, so when playtest starts `editorStore.getSnapshot().controller` is `null`! Therefore `returnToEditorFromPlaytest()` must read `editor_active_document` from `sessionStorage`, instantiate `new CampaignEditor(parsedDoc)`, bind it to `editorStore`, call `editorStore.navigateToPath(...)` (or open `workbench_npc` with `activeItemId = templateId`), and switch `gameState.uiMode` to `UIMode.Editor` seamlessly—zero reload flicker and zero lost edits!
- [x] **4. `Schedule24hStripWidget` Wrap-Around & Overlap Rendering:** `ScheduleBlockSchema` allows `startHour > endHour` (e.g., `startHour: 22, endHour: 6` for night sleep/watch). The 24-hour strip MUST split wrap-around blocks cleanly into two visual segments (`[22..24]` and `[0..6]`) and display uncovered gap hours distinctly without crashing on `startHour === endHour` or `endHour > 24`.
- [x] **5. Default Group Selection Backward Compatibility in Tests:** Adding `'workbenches'` at index 0 of `VIEW_GROUPS` means `editorStore.bindController(ctrl)` with empty `sessionStorage` selects `'workbenches'` / `'workbench_npc'` first! Let's check existing tests in `tests/ui/campaign_editor.test.tsx`: all tab-specific assertions call `editorStore.selectTab(...)` or `editorStore.navigateToPath(...)` explicitly, so index-0 `'workbenches'` is 100% compatible and gives new authors immediate access to the Workbenches hub!

---

## Research Checklist Status
- [x] Console Generalization & Anti-Silo Trade-Off Check
- [x] Existing Primitives & Fragmentation Audit (SPOC)
- [x] Three-Tier & Declarative Purity Check
- [x] Cascading Effects Matrix (`Upstream / Downstream / Lateral`)
- [x] Task-Specific Research Considerations (5 items)
