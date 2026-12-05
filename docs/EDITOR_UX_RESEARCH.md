# Campaign Editor & Mod Tooling UX Research & Architecture Blueprint (Phase 60)

*Reference Milestones:* [`docs/MILESTONES.md`](docs/MILESTONES.md#L2869-L2883) — Milestones 216 & 217  
*Design Constitution:* [`docs/UI_UX_STANDARDS.md`](docs/UI_UX_STANDARDS.md)  
*Phase 1 & Phase 2 Docs:* [`docs/research_notes.md`](docs/research_notes.md), [`docs/implementation_plan.md`](docs/implementation_plan.md)

---

## 1. Executive Baseline & Codebase Bottleneck Audit

Between Milestones 100 and 215, our Campaign Editor (`src/rendering/editor/editor_config.ts`, `src/rendering/ui/editor/`) scaled via auto-discovery over `CampaignDataSchema` (`src/types/campaign.types.ts`) from ~18 JSON files to **53 persistent top-level configuration & dictionary registries** (covering **54 canonical `EditorReferenceKind` targets**) mapped across 6 Activity Bar groups (`core`, `actors`, `narrative`, `world`, `adversary`, `tools`).

### Measured Authoring Friction in the Current Preact + `ZodFormRenderer` Pipeline

| Friction Area | Current Codebase State | Quantitative / UX Impact |
| :--- | :--- | :--- |
| **1. Cross-Tab Context Switching** | `VIEW_GROUPS` isolates every schema category into a separate horizontal tab (`EditorWorkspace.tsx`). | Authoring **one** living town NPC (*Entity + Occupation + Schedule + AI Profile + Preference Pool + Deity + Dialogue + Area placement*) requires **8 tab switches** across 4 Activity Bar groups. |
| **2. Missing Reference Lookups (21+ Unwired Categories)** | `ReferenceTargetKind` (`src/editor/reference_index.ts`) covers only 30 targets (`entity`, `item`, `area`, etc.) and relies on a manual 100-line `if (fieldKey === ...)` ladder. `editor_store_helpers.ts` maps only 14 keys. | Phase 54–59 fields (`deityId`, `lawProfileId`, `bondType`, `policyId`, `cropId`, `stageTableId`, `ambitionId`, `linkedEndConditionId`, `primaryJobTypeId`, `hobbies`) render as raw error-prone `<TextInput>` boxes or fail `<WhereUsedDrawer />` reverse indexing. |
| **3. Scattered String Heuristics for Widgets** | `ZodFormRenderer.tsx:99` checks `key.toLowerCase().includes('tag')`; `ZodFormPrimitives.tsx:179` checks `lowerKey.includes('color') \|\| lowerKey.endsWith('fg')`. | Schema authors cannot declare domain micro-widgets (*24-hour schedule timeline, Utility AI curve preview, slider, tag autocomplete chips*) directly on schema nodes without hacking key names. |
| **4. No Inline Record Creation** | Encountering an empty dropdown (`scheduleId`, `dialogueId`, `ai.profileId`, `deityId`) forces abandoning the parent entity, switching tabs, clicking `+ Add`, filling out a new record, and navigating back. | Breaks author flow state and doubles creation latency per world entity. |
| **5. Full-Clone Modding Overhead** | `loadCampaign` (`src/core/loader.ts`) and `readCampaignFromZip` (`src/editor/workspace_file_service.ts`) require all 27 non-optional JSON files (`CAMPAIGN_FILES`). | Changing a single NPC or adding 3 items forces cloning 52 JSON files (~1,000+ KB), causing severe merge drift across campaign updates. |

---

## 2. Comparative Benchmark Across 7 Industry RPG & Mod Toolsets

Each benchmark toolset was evaluated strictly for **workflow ergonomics**, **data-driven compatibility** with Zod JSON schemas, and **fit inside our Compact Preact Console UI** (`[data-ui-density="compact"]`, `obsidian-brass` / `parchment` / `retro-crt`):

| Toolset | Core Authoring Paradigm | High-Leverage Pattern Adopted | Deliberate Exclusion / Anti-Pattern Avoided |
| :--- | :--- | :--- | :--- |
| **Neverwinter Nights (NWN) Aurora Toolset** | Blueprint Tree + Object Inspector Properties + Conversation/Area wizards in one shell | **Dual-Mode Organization:** Keep all 52 raw category tables intact for isolated record edits & bulk inspection while elevating **Compound Task Workbenches** for multi-registry creation. | Deeply nested blocking modal dialogs (5+ stacked modals hiding parent context). |
| **Bethesda Creation Kit** | Cross-linked Actor form (Stats, AI Packages, Inventory, Factions inline), **Use Info** (`WhereUsed`), and live cell preview | **Composite Actor/Settlement Workbenches** surfacing linked `Schedule`, `AI`, `Preferences`, `Dialogue`, and `Occupation` on one screen + **Playtest-to-Editor Entity Inspect Bridge**. | Multi-window SDI desktop clutter and silent cross-record auto-commits without Undo stacks. |
| **Godot Inspector** | Field-level metadata annotations (`@export_enum`, `@export_color_no_alpha`, `@export_range`) driving inspector controls + `Ctrl+Shift+O` Quick Open | **Direct Schema-AST Field Metadata (`zRef`, `zColor`, `zTagArray`, `withEditorMeta`)** stored on Zod `_def` + **`Ctrl+K` Global Command Palette** across records, tags, categories, and errors. | Imperative custom per-class inspector subclasses duplicating schema shape definitions. |
| **LDtk / Tiled** | Clean human-diffable JSON, keyboard-first palette, live non-blocking rule/layer warnings dock | Persistent collapsible **Bottom Validation Problems Dock** with click-to-jump path focusing + 1-click Quick Fixes + clean JSON Patch Undo/Redo. | Custom binary/proprietary map blobs that resist Git diffs and Zod validation. |
| **RPG Maker MZ** | Single-pane relational database, instant cross-ID pickers, quick 1-button playtest launch | **Inline `+ New` Slide-Over Reference Drawers**: create a `Schedule`, `Dialogue`, `AIProfile`, or `Deity` inline from its reference field without leaving or resetting the parent form. | Fixed rigid table columns that prevent modular composition. |
| **Wildermyth Storytelling Tools** | Tag/aspect condition builders with live autocomplete + interactive deterministic outcome preview | **Tag Registry + Protocol-Key Autocomplete Chips** (`tagRegistry`) + live Ruskin dialogue / preference preview panels inside `SimulationLab` and Dialogue views. | Flat 100-item checkbox walls for large `tagRegistry` sets without text search/grouping. |
| **Ink / Yarn Spinner** | Visual node topology + integrated step-through runtime tester + unreachable-node diagnostics | **Graph/Tree Micro-Views** for branching `DialogueTree`, multi-stage `Quest`, and `SchemeRecipe` flows integrated cleanly with `DialogueSimulatorPanel.tsx`. | Competing external DSL compilers detached from JSON schemas. |

---

## 3. Direct Zod Schema-AST Metadata Convention (Zero Lookup Tables)

To ensure editor capabilities **never drift** from `CampaignDataSchema` (`AGENTS.md` SPOC & Declarative Purity), metadata is encoded **directly on Zod field schemas** in `src/types/` via `src/types/editor_metadata.types.ts`—requiring **zero separate manual field-name tables** to maintain as schemas evolve.

### Architecture Invariants
1. **Pure Foundation Types (`lint:arch` Safe):** `src/types/editor_metadata.types.ts` imports only `zod`—never `src/editor/`, `src/core/`, or `src/rendering/`.
2. **Zod `_def.editorMeta` Persistence:**
   - `withEditorMeta(schema, meta)` clones the schema wrapper and writes `{ ...existingMeta, ...meta }` into `_def.editorMeta`.
   - Empirically verified on Zod v3 (`zod@3.23.8`): `.describe()` copies `{ ..._def }` automatically, preserving `editorMeta`.
   - `unwrapZodFieldSchema` (`src/rendering/ui/editor/forms/zod_form_helpers.ts`) and `unwrapZodSchema` (`src/types/campaign.types.ts`) accumulate outer-over-inner metadata across `ZodOptional`, `ZodNullable`, `ZodDefault`, and `ZodEffects` in any wrapping order.
3. **Ergonomic Authoring Helpers:**
   - `zRef('deity', { inlineCreateTarget: 'deity', workbenchGroup: 'deity_law_workbench' })`: Annotates a foreign-key string (`referenceLookup: 'deity'`, optional singular `EditorReferenceKind` `inlineCreateTarget`, and optional `EditorWorkbenchGroup`: `'npc_workbench' | 'settlement_workbench' | 'deity_law_workbench' | 'narrative_workbench'`).
   - `zRefArray('trait', { workbenchGroup: 'npc_workbench' })`: Annotates an array of foreign-key strings (`array` and `element` both carry `referenceLookup: 'trait'`).
   - `zTagArray({ workbenchGroup: 'settlement_workbench' })`: Annotates `string[]` semantic tags (`widgetHint: 'tag_chips'`, `referenceLookup: 'tag'`).
   - `zColor()`: Annotates hex color fields (`widgetHint: 'color_picker'`).
4. **AST Wildcard Indexing (`src/editor/schema_metadata_index.ts`):**
   - Recursively walks `CampaignDataSchema` once on demand (cached in a `WeakMap` and cycle-guarded across `ZodObject`, `ZodRecord`, `ZodArray`, `ZodTuple`, `ZodUnion`, `ZodDiscriminatedUnion`, and `ZodLazy`), indexing concrete & wildcard paths (e.g. `/entities/*/occupationId`, `/areas/*/connections/*/targetAreaId`).
   - Both `<ZodFormRenderer />` (during UI rendering) and `reference_index.ts` (during `<WhereUsedDrawer />` indexing & drag-drop validation) query this single AST-derived index.

---

## 4. Milestone 217 UX Blueprint (UI Layouts & Keyboard Flows)

Milestone 216 establishes the metadata & mod-layer engine below; **Milestone 217** implements these concrete UI views in strict accordance with `docs/UI_UX_STANDARDS.md`:

### A. Dual-Mode Workspace Layout (`Workbenches` + 52 Raw Tabs)

```
┌─────────────────────────────────────────────────────────────────────────────────────┐
│ EditorToolbar: [Workspace v] [Ctrl+K Jump] [Import Mod/ZIP] [Export Delta/ZIP] [Play]│
├──┬────────────────────────┬─────────────────────────────────────────────────────────┤
│🛠️│ Mode / Record Picker   │ [🛠️ NPC Workbench]  │ Raw Tab: entities/blacksmith     │
│⚙️│                        │ ────────────────────┴────────────────────────────────── │
│🎭│ Search...              │ ┌─ Identity & Appearance ─┐ ┌─ Routine & Labor (M217) ─┐│
│📖│ • town_blacksmith      │ │ Name, Glyph, Color,     │ │ Occupation [bar:smith v] ││
│🗺️│ • innkeeper_brenna     │ │ Sprite, Alignment, Tags │ │ Schedule   [daily_smith]││
│♟️│ • village_elder        │ │ [deityId v] [+ New]     │ │ [24h Visual Strip 0..24] ││
│🧪│                        │ └─────────────────────────┘ └──────────────────────────┘│
│  │ [+ New Archetype]      │ ┌─ Social & Preferences ──┐ ┌─ AI & Dialogue ──────────┐│
│  │                        │ │ PreferencePool [+ New]  │ │ AI Profile  [craftsman v]││
│  │                        │ │ Bonds / Taboos Chips    │ │ Dialogue    [smith_dlg v]││
│  │                        │ └─────────────────────────┘ └──────────────────────────┘│
├──┴────────────────────────┴─────────────────────────────────────────────────────────┤
│ Problems Dock (Ctrl+`): [ERROR] /entities/guard/deityId Missing 'moradin' [QuickFix] │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

### B. Five Signature M217 Interaction Flows
1. **Global `Ctrl+K` Command Palette:** Instant fuzzy search across all 52 dictionary categories, individual record IDs/names, `tagRegistry` keys, workbench views, and active validation errors/warnings. Pressing `Enter` executes `editorStore.navigateToPath(...)` cleanly.
2. **Collapsible Problems Dock & One-Click Quick Fixes:** Upgrades `ValidationDock.tsx` with severity tabs (`All | Errors | Warnings`), path search, and automated quick-fix actions derived from `campaign_validator.ts` (`Create missing target record`, `Remove stale tag`, `Set valid fallback area`).
3. **Inline `+ New` Slide-Over Reference Drawers:** Any field annotated with `inlineCreateTarget` (e.g. `scheduleId`, `dialogueId`, `aiProfileId`, `lawProfileId`, `deityId`, `occupationId`) renders an inline `+ New` trigger beside its `<Select>`. Saving the drawer commits the new dictionary entry via `controller.applyOperations` **and** binds its ID to the parent field in one atomic undoable patch batch without leaving the parent scroll position.
4. **Inline Domain Micro-Widgets (`widgetHint` Dispatch):**
   - `schedule_24h_strip`: Interactive 0–23h color-coded timeline bar inside `ScheduleTemplateSchema` & NPC Workbench, clicking blocks selects them cleanly.
   - `utility_curve_svg`: Live SVG plot of `linear / logistic / quadratic / exponential / step` (`ResponseCurveKind`) right beside `UtilityConsiderationSchema` inputs.
   - `tag_chips`: Searchable autocomplete token chips sourced live from `tagRegistry` & canonical protocol prefixes.
   - Graph/tree renderers for `DialogueTreeSchema`, `QuestSchema`, and `SchemeRecipeSchema` flows.
5. **Playtest-to-Editor Entity Inspect Bridge:** During `editor_playtest` sessions, pressing "Inspect in Editor" / selecting an entity captures `(templateId, areaId)` into `sessionStorage` and launches back into the Editor focused directly on that entity inside the NPC Workbench or raw `entities` tab.

---

## 5. Layered Mod Manifest Architecture (`base + patch` + Delete Tombstones)

To enable clean campaign modding and Phase 61 modular content overlays without duplicating 52 files:

### Manifest Extensions (`CampaignManifestSchema`)
```json
{
  "id": "shroudgarde-expanded-smithies",
  "name": "Shroudgarde: Master Smiths",
  "baseCampaignId": "shroudgarde",
  "version": "1.0.0",
  "deletedRecords": {
    "items": ["broken_hoe"]
  }
}
```

### Deterministic Merge Algorithm (`applyCampaignModLayer`)
1. **Base Resolution & Cycle Guard:** `loadCampaign` and `readCampaignFromZip` detect `manifest.baseCampaignId`, enforce a visited-ID chain check (`MAX_MOD_LAYER_DEPTH = 3`), and load the base `CampaignData`.
2. **Collection Tombstone Application:** For each `[category, deletedIds]` in `manifest.deletedRecords` where `isDeletableCampaignCategory(category)` is `true` (excluding non-collection singletons like `manifest`, `rules`, `theme`, `worldEvents`), remove those IDs from the cloned base collection before applying mod additions/overrides.
3. **RFC 7396 Record-Level Deep Merge (`deepMergeRecord`):** For each dictionary category (`entities`, `items`, `areas`, `deities`, `schedules`, etc.) present in the sparse patch:
   - Unmodified base keys remain untouched.
   - Brand-new mod keys insert cleanly via `structuredClone`.
   - Overridden existing keys run recursive plain-object deep merge (`deepMergeRecord`): nested objects (`entity.ai`, `entity.fighter`, `rules.lifeSim`) merge field-by-field; explicit `null` property values delete optional keys from the base object; primitive values overwrite; arrays (`tags`, `behaviors`) replace cleanly.
4. **Singleton Deep Merge (`rules`, `theme`):** Partial overrides (including `null` optional-key removals) merge deeply over base `rules` / `theme`.
5. **Sparse Mod Delta Export (`extractCampaignModDelta`):** Compares `modifiedCampaign` vs `baseCampaign` to emit a minimal ZIP containing only `manifest.json` (with `baseCampaignId` & `deletedRecords`) plus modified JSON dictionary deltas (with `null` tombstones for removed optional nested keys).
