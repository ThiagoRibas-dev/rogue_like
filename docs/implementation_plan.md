# Phase 2 Implementation Plan — Milestone 227: Authoring UX, Dynamic Navigation Tiering & Visual Workspace Upgrades

**Milestone:** M227 (Phase 63: Self-Adapting Dev Tools, Schema-Driven Editor & Zero-Drift Authoring)
**Status:** Implemented & Audited
**Based On:** `docs/research_notes.md` + User's 4 Confirmed Decisions (Core keeps `tagRegistry`/`systemContent`; WIP export via BOTH File/Mod menus & error-dialog fallback; Combobox auto-upgrade at `>= 20` options + all `sprite` pickers; `AreaEditor` Playtest Launch Options modal).

---

## 1. Re-Evaluated Generalizations Against Concrete Design

| Primitive / Extension | Concrete Code-Level Re-Evaluation | Reuse Contract | Explicit Non-Goals |
| :--- | :--- | :--- | :--- |
| `<SearchableCombobox />` (`src/rendering/ui/primitives/SearchableCombobox.tsx`) | Confirmed cleanly reusable across 4 call sites (`ZodPrimitiveField`, `ZodRecordEditor` key picker, `TriggerComposer` variable picker, `PlaytestLaunchModal`). Pure controlled Preact component with `scoreFuzzyTextMatch` ranking, keyboard navigation (`ArrowDown`/`ArrowUp`/`Enter`/`Escape`), and optional `renderOptionLeading` slot. | Props: `value`, `options: ReadonlyArray<SelectOption>`, `onChange`, `ariaLabel`, `placeholder?`, `disabled?`, `allowCustomValue?`, `renderOptionLeading?: (opt: SelectOption) => JSX.Element \| null`. | Never imports `EditorController`, `CampaignData`, or `editorStore`. No virtualized infinite scroll needed (renders top `MAX_COMBOBOX_VISIBLE_OPTIONS = 80` ranked matches with `"Showing 80 of N — type to filter"` footer). |
| `<SpriteThumbnail />` (`src/rendering/ui/primitives/SpriteThumbnail.tsx`) | Confirmed minimal & zero-duplication: wraps canonical `renderSpriteToDataUrl(spriteId, sizePx)` from `src/rendering/sprite_atlas.ts` with `image-rendering: pixelated` and graceful fallback monogram when atlas isn't loaded (e.g., headless tests or custom packs). | Props: `spriteId: string`, `sizePx?: number` (default `20`), `fallbackText?: string`, `className?: string`. | Never loads or mutates sprite packs; purely synchronous read from the atlas cache. |
| `<MenuDropdown />` (`src/rendering/ui/primitives/MenuDropdown.tsx`) | Confirmed clean fit for `EditorToolbar` (`File ▾`, `Mod ▾`) and future header action menus. Manages open/close via Escape, outside pointer-down, and `role="menu"`/`role="menuitem"` semantics. | Props: `label`, `ariaLabel?`, `items: ReadonlyArray<MenuDropdownItem>` (action items with optional `danger`/`disabled`/`shortcut`, or `'divider'`, or custom header slot via `children`). | Single-level menu only; no nested submenus. |
| `resolveEffectiveEditorGroupId(desc)` (`src/rendering/editor/editor_config.ts`) | Confirmed critical: sharing one helper between `buildCategoryMeta()` and `buildEditorViewGroups()` guarantees `VIEW_GROUPS`, `CAMPAIGN_CATEGORY_META`, `editorStore.navigateToPath()`, and Command Palette jumps never disagree on `'vocabularies'`. | Pure function `(desc: CampaignRegistryDescriptor) => EditorGroupId`: returns `'vocabularies'` iff `desc.tier === 'vocabulary' && desc.groupId !== 'core' && desc.editorVisibility !== 'hidden'`, else `desc.groupId`. | Does not hide or delete any registry; preserves `RulesetContract.getEditorViewGroups` hook untouched. |
| `keyMeta` in `SchemaTrieNode` (`schema_metadata_index.ts` + `reference_index.ts`) | Confirmed high-leverage: extending `SchemaTrieNode` with `keyMeta?: EditorFieldMeta` (separate from `wildcardChild`) lets `z.record(zRef('<kind>'), ...)` drive BOTH `ZodRecordEditor` key pickers AND `buildReferenceIndex` (`WhereUsedDrawer` + `EditorSidebar` delete warnings) from a single Zod annotation! | `resolveSchemaRecordKeyMetaForPath(index, jsonPath, rootDocument)` returns `EditorFieldMeta \| undefined` for the map's key schema at `jsonPath`. | Never merges `keyMeta` into `wildcardChild` (record values keep their own independent schema metadata). |
| `src/editor/dialogue_tree_ops.ts` | Confirmed right granularity (mirrors `src/editor/faction_matrix_ops.ts`): pure RFC 6902 patch builders for add/delete/rename dialogue node, add/delete/reorder dialogue option, and set start node. | All functions return `ReadonlyArray<JsonPatchOp>` (or validation error `{ error: string }`), leaving UI state and undo dispatch to `DialogueEditor.tsx`. | Scoped solely to `DialogueTree`; no generic graph-editing engine. |
| `<PlaytestLaunchModal />` + `stagePlaytestAndLaunch` options | Confirmed cleanest bridge: pre-populates active `area.id` + `generatedArea.startPos`, supports switching to any campaign area + optional seed, stages a cloned payload with non-destructive `startingAreaId` override by default, and only patches `/rules/map/startingAreaId` when the user checks the opt-in box. | Invoked from `AreaEditor` (`"▶ Playtest from Here"`); communicates strictly via `stagePlaytestAndLaunch(doc, options)` and `EditorController.applyOperations`. | Never touches game engine state directly; zero changes needed to `session_dom.ts` because `EDITOR_PLAYTEST_SPAWN_KEY` and `EDITOR_PLAYTEST_SEED_KEY` already work! |

---

## 2. SPOC & Reuse Table (with Step 1 Ordering & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Step 1A:** Reusable UI primitives (`MenuDropdown`, `SpriteThumbnail`, `SearchableCombobox`) | **Create** `src/rendering/ui/primitives/{MenuDropdown,SpriteThumbnail,SearchableCombobox}.tsx`; **Reuse** `scoreFuzzyTextMatch` (`src/utils/fuzzy_match.ts`) & `renderSpriteToDataUrl` (`src/rendering/sprite_atlas.ts`) | `EditorToolbar`, `ZodFormPrimitives`, `ZodFormContainers`, `ZodRecordEditor`, `TriggerComposer`, `PlaytestLaunchModal` | Prevents 4 separate search dropdowns and duplicate canvas thumbnail rendering. |
| **Step 1B:** Canonical record ID validation (`:` support) | **Create** `EDITOR_RECORD_ID_REGEX` & `isValidEditorRecordId` in `src/editor/editor_id_validation.ts` (or export from `validation_quick_fixes.ts` / shared constant) | `EditorSidebar.tsx`, `dialogue_tree_ops.ts`, `validation_quick_fixes.ts` | **Old-Brain Eviction:** Evicts inconsistent `/^[a-z0-9_-]+$/i` regex in `EditorSidebar.tsx` that blocked `role:guard` and `act:charity`. |
| **Step 1C:** Record-key AST metadata & reverse-reference indexing | **Extend** `src/editor/schema_metadata_index.ts` (`keyMeta`, `resolveSchemaRecordKeyMetaForPath`), `src/editor/reference_index.ts`, `src/types/campaign/{meta,settlement_demographics}.ts` | `ZodRecordEditor.tsx`, `WhereUsedDrawer.tsx`, `EditorSidebar.tsx` delete check | Closes `spawnWeights`/`lootTable`/`occupationWeights`/`cohortTemplateByOccupation` blind spot in both forms and `WhereUsed`. |
| **Step 1D:** Pure Dialogue & Faction ops SPOCs | **Create** `src/editor/dialogue_tree_ops.ts`; **Extend** `src/editor/faction_matrix_ops.ts` (`symmetric = true`) | `DialogueEditor.tsx`, `FactionMatrixEditor.tsx` | Prevents inline ad-hoc JSON Patch assembly and missed pointer rewrites on dialogue node rename. |
| **Step 1E:** Playtest launch staging bridge | **Extend** `src/rendering/ui/editor/playtest_bridge.ts` (`stagePlaytestAndLaunch` options) | `EditorToolbar.tsx`, `PlaytestLaunchModal.tsx` (`AreaEditor.tsx`) | Single `sessionStorage` + IndexedDB staging SPOC; zero direct `sessionStorage` writes in views. |
| **Step 2 (Task 227.1):** Manifest-driven nav tiering, toolbar menus & WIP export | **Extend** `campaign_manifest.constants.ts`, `editor_config.ts` (`resolveEffectiveEditorGroupId`), `EditorToolbar.tsx` | `EditorActivityBar`, `EditorWorkspace`, `editorStore`, `RulesetContract.getEditorViewGroups` | Prevents `VIEW_GROUPS` / `CAMPAIGN_CATEGORY_META` drift and removes blocking export dead-ends. |
| **Step 3 (Task 227.2):** Sidebar & Schema Form upgrades | **Extend** `EditorSidebar.tsx`, `ZodFormPrimitives.tsx`, `ZodFormContainers.tsx` (`ZodTupleField`, glyph+sprite header), `ZodFormRenderer.tsx`, `ZodRecordEditor.tsx` | All dictionary registries & all schema forms across Console + Cartridges | Eliminates raw JSON tuple fallbacks, blank record-key prompts, and blind un-checked record deletions. |
| **Step 4 (Task 227.3):** Visual View upgrades | **Extend** `DialogueEditor.tsx`, `AreaEditor.tsx` + `PlaytestLaunchModal.tsx`, `WorldGraph.tsx` + `world_graph_canvas.ts`, `FactionMatrixEditor.tsx`, `TriggerComposer.tsx` | `EditorWorkspace.tsx` custom view router | **Old-Brain Eviction:** Evicts hardcoded `dynamicType` options in `DialogueEditor` and `Date.now()` non-determinism in `TriggerComposer`. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| Routing 21 registries into `Vocabularies` | Hardcoded array of 21 tab keys in `editor_config.ts` | `desc.tier === 'vocabulary' && desc.groupId !== 'core' && desc.editorVisibility !== 'hidden'` on `CAMPAIGN_SCHEMA_REGISTRY` | **YES** — any new non-core vocabulary registry auto-routes. |
| Record-key foreign pickers (`spawnWeights`, `lootTable`, `occupationWeights`, `cohortTemplateByOccupation`) | `if (basePath.endsWith('/spawnWeights'))` inside `ZodRecordEditor.tsx` | `z.record(zRef('entity'), ...)` / `z.record(zRef('item'), ...)` / `z.record(zRef('occupation'), ...)` read generically via `unwrapZodFieldSchema(schema.keySchema)` & `resolveSchemaRecordKeyMetaForPath` | **YES** — any future `z.record(zRef(...), ...)` auto-renders a searchable key picker & indexes usages. |
| Tuple form controls (`amountRange`, `weightRange`, `rollCountRange`, `tileMap`, `followersByLevel`) | Special-case range widget per field name | Generic `z.ZodTuple` branch in `ZodFormRenderer.tsx` → `<ZodTupleField />` iterating `schema.items` | **YES** — any future `z.tuple([...])` renders typed positional fields natively. |
| `DialogueEditor` `dynamicType` dropdown | Hardcoded string literal list in `DialogueEditor.tsx` | Derived dynamically from `unwrapZodFieldSchema(DialogueNodeSchema.shape.dynamicType).inner` (`z.ZodEnum.options`) | **YES** — adding a new `dynamicType` to the Zod schema updates `DialogueEditor` automatically. |
| Combobox upgrade & sprite preview | Manual opt-in flags on individual fields | Automatic threshold constant `COMBOBOX_AUTO_UPGRADE_THRESHOLD = 20` plus `expectedKind === 'sprite'` in `ZodFormPrimitives.tsx` | **YES** — any registry growing past 20 entries upgrades automatically. |
| Trigger variable reference pickers | Hardcoded template-ID switches inside `TriggerComposer.tsx` | Resolve variable kind via `resolveFieldReferenceKind(varName, '')` (plus explicit user-selectable Type Mode `Auto / Reference / String / Number / Boolean` + kind selector) | **YES** — any new trigger template using standard variable names (`entityId`, `itemId`, `areaId`, `statusId`, `factionId`, `questId`, `tag`, etc.) gets instant searchable pickers. |

---

## 4. Concrete Step-by-Step Implementation Specification & Integration Snippets

### Step 1A — Reusable Tier-1 UI Primitives
1. **`src/rendering/ui/primitives/SpriteThumbnail.tsx`:**
   ```ts
   export interface SpriteThumbnailProps {
     readonly spriteId: string;
     readonly sizePx?: number | undefined;
     readonly fallbackText?: string | undefined;
     readonly className?: string | undefined;
   }
   ```
   - Calls `renderSpriteToDataUrl(spriteId, sizePx)` synchronously. If non-null, renders `<img src={dataUrl} width={sizePx} height={sizePx} className="ui-sprite-thumb__img" alt="" />`; otherwise renders a compact `<span className="ui-sprite-thumb__fallback">` with `fallbackText ?? spriteId.slice(0, 2).toUpperCase()`.
2. **`src/rendering/ui/primitives/SearchableCombobox.tsx`:**
   - Named constants: `COMBOBOX_AUTO_UPGRADE_THRESHOLD = 20`, `MAX_COMBOBOX_VISIBLE_OPTIONS = 80`.
   - Export pure helper `filterAndRankComboboxOptions(options, query)`:
     - When `query.trim() === ''`, preserves input order.
     - Otherwise scores each option via `scoreFuzzyTextMatch(trimmed, `${opt.label} ${opt.value}`)` (plus value match), filters non-null, and sorts descending by score (stable tie-break by label length then lexicographic value).
   - Component renders:
     - Closed/Trigger button displaying optional `renderOptionLeading(selectedOpt)`, selected label, clear/chevron affordance (`role="combobox"`, `aria-expanded`, `aria-controls`).
     - Popover with auto-focused `<input type="search">` + keyboard-navigable `<div role="listbox">` (`ArrowDown`, `ArrowUp`, `Home`, `End`, `Enter`, `Escape`, click outside to close), capped at `MAX_COMBOBOX_VISIBLE_OPTIONS` with subtle overflow count caption.
3. **`src/rendering/ui/primitives/MenuDropdown.tsx`:**
   ```ts
   export type MenuDropdownItem =
     | { readonly kind: 'divider'; readonly id: string }
     | {
         readonly kind: 'action';
         readonly id: string;
         readonly label: string;
         readonly icon?: string | undefined;
         readonly shortcut?: string | undefined;
         readonly danger?: boolean | undefined;
         readonly disabled?: boolean | undefined;
         readonly onSelect: () => void;
       };
   ```
   - Supports optional `headerContent?: JSX.Element` (used by `Mod ▾` menu to embed the `Base Campaign` selector right above `Export Mod Patch` & `Export WIP Mod Patch`).

### Step 1B — Canonical Record ID Validator
- Export `EDITOR_RECORD_ID_REGEX = /^[a-z0-9_:-]+$/i` and `validateEditorRecordId(rawId: string, existingKeys?: ReadonlySet<string>): string | null` from a lightweight helper (`src/editor/editor_id_validation.ts`, zero upward deps).
- Rejects empty strings, leading/trailing whitespace, `/`, `~` (RFC 6901 pointer-unsafe), or characters outside `[a-z0-9_:-]`; explicitly **accepts `:`** (`role:guard`, `act:charity`, `tier:1`).
- Reuse in `EditorSidebar.tsx`, `dialogue_tree_ops.ts`, and `validation_quick_fixes.ts`.

### Step 1C — Key-Level `zRef` Annotations, AST Indexing & Reverse-Reference Indexing
1. **`src/types/campaign/meta.ts` (lines 897–898):**
   ```ts
   spawnWeights: z.record(zRef('entity'), z.number().int().nonnegative()),
   lootTable: z.record(zRef('item'), z.number().int().nonnegative()),
   ```
2. **`src/types/campaign/settlement_demographics.ts` (lines 64, 69–74):**
   ```ts
   occupationWeights: z.record(zRef('occupation').min(1), z.number().nonnegative()),
   cohortTemplateByOccupation: z
     .record(
       zRef('occupation').min(1),
       zRef('entity', { inlineCreateTarget: 'entity', workbenchGroup: 'settlement_workbench' }).min(1)
     )
     .optional(),
   ```
3. **`src/editor/schema_metadata_index.ts`:**
   - Add `keyMeta?: EditorFieldMeta | undefined` to `SchemaTrieNode` (propagated cleanly in `mergeBranchIntoNode`).
   - Inside `indexSchemaIntoNode` for `inner instanceof z.ZodRecord`:
     ```ts
     const { meta: keyMeta } = unwrapWithMeta(inner.keySchema as z.ZodTypeAny);
     if (keyMeta) {
       node.keyMeta = mergeEditorMeta(node.keyMeta, keyMeta);
     }
     ```
   - Export `resolveSchemaRecordKeyMetaForPath(index, jsonPath, rootDocument): EditorFieldMeta | undefined` using the exact same trie traversal as `resolveSchemaFieldMetaForPath` and returning `node?.keyMeta`.
4. **`src/editor/reference_index.ts`:**
   - Inside `walkCampaignReferences` when traversing a plain object at `currentPath`:
     - Query `resolveSchemaRecordKeyMetaForPath(metaIndex, currentPath, rootDoc)?.referenceLookup` (with `metaIndex` resolved once per `buildReferenceIndex(data)` call and passed down for O(1) lookup!).
     - If a `keyRefKind` exists, for each `k` in `Object.keys(rec)`, emit `emitStringRef(usages, keyRefKind, k, currentPath, `${currentPath}/${k}`)`.

### Step 1D — Pure Dialogue & Faction Ops SPOCs
1. **`src/editor/dialogue_tree_ops.ts`:**
   - `buildAddDialogueNodeOps(dialoguePath: string, tree: DialogueTree, rawNodeId: string): { ops: JsonPatchOp[]; nodeId: string } | { error: string }`
   - `buildRenameDialogueNodeOps(dialoguePath: string, tree: DialogueTree, oldNodeId: string, newNodeId: string): { ops: JsonPatchOp[] } | { error: string }`
     - Atomically removes `nodes/<old>`, adds `nodes/<new>` with `id: newNodeId`, rewrites `startNodeId` if `=== oldNodeId`, and rewrites `onKnownNodeId`, `onUnknownNodeId`, and every `options[i].nextNodeId` matching `oldNodeId` across all nodes (using `escapeJsonPointerSegment`!).
   - `buildDeleteDialogueNodeOps(dialoguePath: string, tree: DialogueTree, nodeId: string): { ops: JsonPatchOp[]; fallbackNodeId: string } | { error: string }`
     - Guards against deleting the last remaining node (`Object.keys(tree.nodes).length <= 1`), removes `nodes/<nodeId>`, updates `startNodeId` to `fallbackNodeId` if needed, and removes/clears any `onKnownNodeId`, `onUnknownNodeId`, or `options[i].nextNodeId` pointing to `nodeId`.
   - `buildDeleteDialogueOptionOps(dialoguePath: string, nodeId: string, optionIndex: number): JsonPatchOp[]`
   - `buildReorderDialogueOptionOps(dialoguePath: string, nodeId: string, options: ReadonlyArray<DialogueOption>, fromIdx: number, toIdx: number): JsonPatchOp[]`
2. **`src/editor/faction_matrix_ops.ts`:**
   - Extend `buildSetFactionRelationOps(doc, rowId, colId, nextScore, symmetric = true)`:
     - Always updates `rowId → colId`; only emits reciprocal `colId → rowId` ops when `symmetric === true && rowId !== colId`.

### Step 1E — Playtest Launch Staging Bridge (`src/rendering/ui/editor/playtest_bridge.ts`)
- Extend `stagePlaytestAndLaunch`:
  ```ts
  export interface PlaytestLaunchOptions {
    readonly startingAreaId?: string | undefined;
    readonly spawnOverride?: { readonly areaId: string; readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
    readonly seed?: number | undefined;
  }

  export async function stagePlaytestAndLaunch(
    doc: CampaignData,
    options?: PlaytestLaunchOptions
  ): Promise<void>
  ```
- Clones `doc` (`structuredClone(doc)`) when `options?.startingAreaId` is set and sets `payload.rules.map.startingAreaId = options.startingAreaId` in the staged snapshot without mutating `doc`.
- Writes `EDITOR_PLAYTEST_SPAWN_KEY` if `options?.spawnOverride` is supplied, and `EDITOR_PLAYTEST_SEED_KEY` if `options?.seed` is a finite number (clearing stale keys otherwise).

### Step 2 — Task 227.1: Navigation Tiering, Toolbar Declutter & WIP Export Escape Hatch
1. **`src/constants/campaign_manifest.constants.ts`:**
   - Extend `CampaignEditorGroupId` union with `'vocabularies'`.
2. **`src/rendering/editor/editor_config.ts`:**
   - Add `{ id: 'vocabularies', icon: '📚', label: 'Vocabularies', description: 'Low-frequency domain vocabularies, verb tables, anatomy plans, and AI/trigger building blocks.' }` to `EDITOR_GROUP_DEFS` (right before `'tools'`).
   - Add `resolveEffectiveEditorGroupId(desc)`:
     ```ts
     export function resolveEffectiveEditorGroupId(desc: CampaignRegistryDescriptor): EditorGroupId {
       if (desc.tier === 'vocabulary' && desc.groupId !== 'core' && desc.editorVisibility !== 'hidden') {
         return 'vocabularies';
       }
       return desc.groupId;
     }
     ```
   - Route both `buildCategoryMeta()` and `buildEditorViewGroups()` through `resolveEffectiveEditorGroupId(desc)`.
3. **`src/rendering/ui/editor/EditorToolbar.tsx`:**
   - Extend `exportValidatedCampaignZip(options?: { readonly skipValidation?: boolean })` and `exportValidatedModPatchZip(options?: { readonly skipValidation?: boolean })`:
     - When `options?.skipValidation === true`: skip validation gates, export immediately, and show warning toast (`"Exported WIP campaign ZIP (validation skipped)."`).
     - When standard export encounters shallow or deep validation errors: open `dialogService.confirm({ title: 'Validation Errors Present', message: `${summary}\n\nCancel to fix errors, or export a WIP backup anyway?`, confirmLabel: 'Export WIP Anyway', cancelLabel: 'Cancel', danger: true })`. If confirmed, complete the ZIP export and push warning toast; if cancelled, open the Validation panel so the user sees the errors.
   - Streamline toolbar chrome from 16 flat controls into:
     - **File ▾** (`<MenuDropdown />`): `New Campaign`, `Workspaces`, `Save Now`, divider, `Import ZIP`, `Export ZIP`, `Export WIP ZIP (Skip Validation)`.
     - **Mod ▾** (`<MenuDropdown />`): `Base Campaign` `<Select>` in `headerContent`, `Export Mod Patch`, `Export WIP Mod Patch`.
     - Direct high-frequency controls: `Jump (Ctrl+K)`, `Undo`, `Redo`, `Theme`, `Validation OK/Err` pill, `Play Test`, `Exit`.

### Step 3 — Task 227.2: Sidebar & Schema Form Ergonomics
1. **`src/rendering/ui/editor/EditorSidebar.tsx`:**
   - Header controls: record count badge (`${filteredEntries.length} / ${entries.length}`), compact Sort toggle (`ID` ↔ `Name`), filter input.
   - Validation badges per row: subscribe to `editorStore` `errors` + `deepReport`, aggregate error/warning counts per top-level record ID (`/category/<id>...`) in a `useMemo` map, and render compact `<Badge tone="danger|warn">` on affected rows.
   - ID creation: validate via canonical `validateEditorRecordId(trimmed, existingKeys)` (accepting `:`).
   - Reference-checked Delete: on Delete click, call `buildReferenceIndex(doc)` (already `WeakMap`-cached!) + `queryUsages(index, refKind, id)`. If `usages.length > 0`, show a detailed `dialogService.confirm({ title: \`Delete "\${id}"? (\${usages.length} references)\`, message: \`Referenced by \${usages.length} location(s):\\n\${samplePaths}\\n\\nDeleting will leave broken references.\`, confirmLabel: 'Delete Anyway', danger: true })`; otherwise show normal delete confirmation.
2. **`src/rendering/ui/editor/forms/ZodFormPrimitives.tsx`:**
   - When `refOptions` is resolved:
     - Upgrade `<Select>` to `<SearchableCombobox />` whenever `expectedKind === 'sprite' || mergedOptions.length >= COMBOBOX_AUTO_UPGRADE_THRESHOLD`.
     - When `expectedKind === 'sprite'`, pass `renderOptionLeading={(opt) => opt.value ? <SpriteThumbnail spriteId={opt.value} sizePx={20} /> : null}` so every dropdown item and selected value renders a live pixel-art thumbnail!
     - Keep `↗` Jump button (`canJumpTarget`), `+ New` inline-create drawer button (`canInlineCreate`), and HTML5 drag-drop linking intact around both `<Select>` and `<SearchableCombobox />`.
3. **`src/rendering/ui/editor/forms/ZodFormContainers.tsx` & `ZodFormRenderer.tsx`:**
   - In `ZodObjectField`: when `hasGlyphSwatch` OR `'spriteId' in shape`, render `<SpriteThumbnail spriteId={safeObj.spriteId} sizePx={28} />` right alongside the ASCII glyph swatch whenever `typeof safeObj.spriteId === 'string' && safeObj.spriteId.length > 0`.
   - Add `<ZodTupleField />` in `ZodFormContainers.tsx` and dispatch `inner instanceof z.ZodTuple` in `ZodFormRenderer.tsx` (before falling through to `ZodPrimitiveField`), rendering each positional element `schema.items[i]` via `<ZodFormRenderer basePath={`${basePath}/${i}`} labelOverride={`[${i}]`} ... />` in a compact horizontal row (auto-initializing missing tuple array defaults via `buildDefaultValueForZodSchema`).
   - Verify `z.ZodLazy` unwrap & `MAX_ZOD_FORM_DEPTH = 8` guard work cleanly inside tuples, arrays, and records.
4. **`src/rendering/ui/editor/forms/ZodRecordEditor.tsx`:**
   - Resolve `keyRefKind` via `unwrapZodFieldSchema(schema.keySchema).editorMeta?.referenceLookup ?? resolveSchemaRecordKeyMetaForPath(getCampaignSchemaMetaIndexForRuleset(rulesetId), basePath, doc)?.referenceLookup`.
   - When `keyRefKind` is present:
     - Replace the raw `"Add Key"` text prompt with an inline `<SearchableCombobox />` populated by `getReferenceOptions('', doc, basePath, keyRefKind)` (excluding already-present keys, plus `+ Add` button, and allowing custom key entry if needed).
     - Show resolved display labels alongside keys in existing rows and allow renaming keys via the same reference picker.

### Step 4 — Task 227.3: Rich Visual View Upgrades
1. **`src/rendering/ui/editor/views/DialogueEditor.tsx`:**
   - Tree header bar: `startNodeId` `<Select>` (from `Object.keys(tree.nodes)`), `languageId` `<SearchableCombobox />` / `<Select>` (`getReferenceOptions('languageId', doc, ...)`), `+ Add Node` button.
   - Node inspector toolbar: `Set as Start` button (or `★ Start` badge), `Rename ID` (opens prompt → `buildRenameDialogueNodeOps`), `Delete Node` (disabled when only 1 node → `buildDeleteDialogueNodeOps`).
   - Node metadata fields: `languageId`, `onKnownNodeId`, `onUnknownNodeId` (populated from node IDs), `suppressProceduralHub` (`<Checkbox>`), and schema-driven `dynamicType` derived from `DialogueNodeSchema.shape.dynamicType` (plus `injectRumorId` picker when `dynamicType === 'inject_rumor'`).
   - Option cards: Move Up (`↑`), Move Down (`↓`), and Delete (`✕`) icon buttons routed through `buildReorderDialogueOptionOps` & `buildDeleteDialogueOptionOps`.
2. **`src/rendering/ui/editor/views/AreaEditor.tsx` + `src/rendering/ui/editor/PlaytestLaunchModal.tsx`:**
   - Header actions: `"← Back to World Graph"` (calls `editorStore.selectItem(null)`) and `"▶ Playtest from Here"` (opens `<PlaytestLaunchModal />` pre-filled with `area.id` and `generatedArea.startPos`).
   - 2D Preview canvas: after rendering tiles, `startPos`, and `portals`, render `generatedArea.placedEntities` using each entity's template (`doc.entities[pe.templateId]`) glyph & `fg` color over a high-contrast dark circular/rounded badge so entities are immediately legible, plus toggleable `"Show Entities"` checkbox (checked by default) and count badge.
   - `<PlaytestLaunchModal />`: Searchable `Starting Area` combobox (`getReferenceOptions('startingAreaId', doc, '/rules/map/startingAreaId')`), read-only spawn indicator when using active area's `startPos`, optional numeric `Seed` input, unchecked checkbox `"Also update campaign's default startingAreaId"`, and `"Launch Playtest"` primary button.
3. **`src/rendering/ui/editor/views/WorldGraph.tsx` + `src/rendering/ui/world_graph_canvas.ts`:**
   - Pure camera helpers exported for unit tests: `WORLD_GRAPH_MIN_ZOOM = 0.25`, `WORLD_GRAPH_MAX_ZOOM = 2.5`, `screenToWorld(sx, sy, camera)`, `worldToScreen(wx, wy, camera)`, `computeFitCamera(nodes, width, height, padding)`.
   - Canvas interaction: cursor-anchored mouse-wheel zoom, drag-on-empty-space pan, drag-on-node reposition (in world coords), simulation energy cooling (stops ticking when settled; re-heats on drag/layout reset).
   - Rendering polish: directional portal arrowheads (already present, upgraded with camera-scaled stroke & clean curved offset for bidirectional links), pill-backed legible labels with zoom-aware LOD (always visible for hovered, selected, search-matched, and starting area; gracefully culled for crowded unselected nodes below zoom `0.55`), and highlight halo for search matches.
   - Toolbar overlay in `WorldGraph.tsx`: Area Search input (`scoreFuzzyTextMatch`, showing match count + Enter/click to pan & center on match), `Zoom −`, zoom `%` readout, `Zoom +`, `Fit All`, `Reset Layout`.
4. **`src/rendering/ui/editor/views/FactionMatrixEditor.tsx`:**
   - Header toggle: `<Checkbox label="Symmetric edits (A ↔ B)" checked={symmetric} onChange={setSymmetric} />` (default `true`), passed to `buildSetFactionRelationOps(doc, rowId, colId, score, symmetric)`.
   - Each faction row header adds a compact `🔍` `<IconButton>` calling `editorStore.setWhereUsedTarget({ kind: 'faction', id: rowId })`.
5. **`src/rendering/ui/editor/views/TriggerComposer.tsx`:**
   - Replace `Date.now()` default target ID with deterministic `buildNextBakedTriggerId(doc.triggers, selectedTemplateId)` scanning existing keys (`${templateId}_baked_1`, `_2`, ...).
   - Per-variable binding state tracks `{ rawValue: string; mode: 'auto' | 'ref' | 'string' | 'number' | 'boolean'; refKind: EditorReferenceKind }`:
     - Auto-infers initial `refKind` via `resolveFieldReferenceKind(varName, '')` (e.g., `entityId` → `'entity'`, `itemId` → `'item'`, `areaId` → `'area'`, `statusId` → `'status'`, `factionId` → `'faction'`, `questId` → `'quest'`, `dialogueId` → `'dialogue'`, `tag` → `'tag'`) and defaults `mode` to `'ref'` whenever a `refKind` is inferred!
     - When `mode === 'ref'`, renders a compact kind selector (`entity`, `item`, `area`, `status`, `faction`, `quest`, `dialogue`, `tag`) + `<SearchableCombobox />` populated via `getReferenceOptions('', doc, '', refKind)`.
     - When `mode === 'string'`, forces raw string value (never coercing `"123"` to a number!); `'number'` parses finite number; `'boolean'` renders `<Checkbox>`; `'auto'` preserves legacy smart parsing.

---

## 5. Cascading Effects & Dependency Check

- **`.dependency-cruiser.cjs` (`lint:arch`):**
  - `src/rendering/ui/primitives/{MenuDropdown,SpriteThumbnail,SearchableCombobox}.tsx` import only `preact`, `src/utils/fuzzy_match.ts`, and `src/rendering/sprite_atlas.ts` (all valid downward imports inside `rendering/` & `utils/`; zero upward imports into `editor/` or `core/`).
  - `src/editor/dialogue_tree_ops.ts` & `src/editor/editor_id_validation.ts` import only `src/types/` (pure downward, zero UI/DOM imports).
  - `src/rendering/ui/editor/PlaytestLaunchModal.tsx` imports `playtest_bridge.ts`, `primitives/`, and `ui_utils.ts` (strictly inside `src/rendering/ui/`).
- **Existing Test Parity Verification:**
  - Verify `tests/ui/campaign_editor.test.tsx` (100% `CampaignDataSchema` coverage across `VIEW_GROUPS`, `classic` & `dnd35e` ruleset parity), `tests/core/ruleset_contract.test.ts`, `tests/editor/m225_editor_stability_and_parity.test.ts`, `tests/editor/m226_cartridge_editor_ioc.test.ts`, and `tests/editor/mod_manifest_and_schema_meta.test.ts` all pass without regression.
- **SSOT & Docs Sync (Phase 4):**
  - Register new modules (`src/editor/dialogue_tree_ops.ts`, `src/editor/editor_id_validation.ts`, `src/rendering/ui/primitives/{MenuDropdown,SpriteThumbnail,SearchableCombobox}.tsx`, `src/rendering/ui/editor/PlaytestLaunchModal.tsx`) in `docs/ssot/ssot_console.json` and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`.
  - Update `docs/MILESTONES.md` (mark M227 complete) and run all 8 stages of `./verify.sh`.

---

## 6. Authentic Live-Pipeline Test Strategy

Create **`tests/editor/m227_authoring_ux_and_visual_views.test.ts`** exercising real campaign documents, real `EditorController`, real `buildReferenceIndex`, and real SSR/DOM rendering (`preact-render-to-string`):

1. **Task 227.1 — Navigation Tiering & WIP Export:**
   - Assert `VIEW_GROUPS` includes `'vocabularies'`, keeps `'tagRegistry'` and `'systemContent'` inside `'core'`, moves all 21 non-core editable vocabulary registries into `'vocabularies'` (reducing `'actors'` from 37 → 22), keeps `'triggerBuckets'` hidden, and matches `CAMPAIGN_CATEGORY_META[k].groupId` for every visible key (`VIEW_GROUPS` ↔ `CAMPAIGN_CATEGORY_META` 100% parity across both `classic` and `dnd35e`).
   - Test `exportValidatedCampaignZip` / `exportValidatedModPatchZip` on a real campaign doc with a deliberate validation error: assert error dialog offers `"Export WIP Anyway"` confirm fallback, cancelling aborts export, confirming completes export, and `{ skipValidation: true }` exports immediately without error dialogs.
2. **Task 227.2 — Sidebar, Searchable Combobox, Sprite Thumbnails, Tuples & Key-Level `zRef`:**
   - Verify `validateEditorRecordId` accepts `role:guard`, `act:charity`, `tier:1` and rejects `/` or empty strings.
   - Verify `buildReferenceIndex(doc)` indexes record-key foreign references in `rules.spawning.spawnWeights` (entities), `rules.spawning.lootTable` (items), `occupationWeights` (occupations), and `cohortTemplateByOccupation` (occupations) via real `CampaignDataSchema` AST metadata, and `queryUsages()` finds them for both `WhereUsed` and `EditorSidebar` delete warnings!
   - Render `<ZodFormRenderer />` against real `EditorController` for:
     - A `z.tuple([z.number(), z.number()])` field (`amountRange`) → renders typed positional number inputs (zero `<textarea class="ui-editor-json-textarea">` fallback!).
     - A `spriteId` field & a `>= 20`-option reference field → auto-upgrades to `<SearchableCombobox />` with `filterAndRankComboboxOptions` fuzzy ranking.
     - A `z.record(zRef('entity'), z.number())` (`rules/spawning/spawnWeights`) → `<ZodRecordEditor />` resolves key reference kind `'entity'` automatically.
3. **Task 227.3 — Rich Visual Views:**
   - `dialogue_tree_ops`: Exercise real `EditorController` applying add node, rename node (verifying `startNodeId`, `onKnownNodeId`, `onUnknownNodeId`, and `options[].nextNodeId` all rewrite atomically, and Undo restores original state cleanly!), reorder options, delete option, delete node (including last-node guard & startNodeId fallback).
   - `DialogueEditor` SSR: Renders tree `startNodeId`/`languageId`, node `onKnownNodeId`/`onUnknownNodeId`/`suppressProceduralHub`, and schema-derived `dynamicType` options.
   - `AreaEditor` + `PlaytestLaunchModal` + `stagePlaytestAndLaunch`: Launching with `"Also update campaign's default startingAreaId"` unchecked does NOT mutate `controller.getDocument().rules.map.startingAreaId` while staging the override; checking it applies a real undoable JSON patch updating `rules.map.startingAreaId`.
   - `WorldGraph` camera math: Round-trip `screenToWorld(worldToScreen(p, cam), cam)` across zoom levels `[0.25, 1.0, 2.5]` and verify `computeFitCamera` bounds 80+ nodes inside viewport.
   - `FactionMatrixEditor`: Verify `buildSetFactionRelationOps(..., true)` mutates both `A→B` and `B→A`, while `buildSetFactionRelationOps(..., false)` mutates ONLY `A→B`.
   - `TriggerComposer`: Verify `buildNextBakedTriggerId` is 100% deterministic (zero `Date.now()`), explicit `mode: 'string'` preserves `"123"` as string `"123"`, and `resolveFieldReferenceKind('entityId', '')` projects real campaign entity IDs.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **Test Suite Sensitivity to `<Select>` vs `<SearchableCombobox />` Auto-Upgrade:**
   - *Risk:* Existing tests in `tests/editor/` might query `<select>` markup on small reference lists (<20 entries).
   - *Resolution:* Keep the exact user-confirmed threshold `COMBOBOX_AUTO_UPGRADE_THRESHOLD = 20` (plus `expectedKind === 'sprite'`), so small reference lists keep native `<select>` and large/sprite pickers upgrade cleanly, and annotate `<SearchableCombobox />` with `data-combobox-field={ariaLabel}` for clean test assertions.
2. **Preventing `EditorSidebar` Typing Lag on Large Campaigns:**
   - *Risk:* Calling `buildReferenceIndex(doc)` eagerly for every row in `EditorSidebar` could run during rapid filter typing.
   - *Resolution:* Compute `buildReferenceIndex(doc)` lazily inside the Delete button click handler only (and it is already `WeakMap`-cached by `doc` reference!). Per-row validation counts use a single `O(E)` `useMemo` scan over `errors` + `deepReport`.
3. **Key-Level `zRef` Compatibility with `collectMissingMetaAudit`:**
   - *Risk:* `tests/editor/mod_manifest_and_schema_meta.test.ts` audits schema metadata coverage; adding `keyMeta` to `SchemaTrieNode` must not distort `pathMeta` or cause false `ambiguousReferenceLookup` flags on record values.
   - *Resolution:* Store `keyMeta` on a dedicated `SchemaTrieNode.keyMeta` property completely isolated from `node.meta` and `node.wildcardChild`.
4. **WorldGraph Pointer Hit-Testing & Wheel Event Cleanup:**
   - *Risk:* Passive wheel listeners prevent `e.preventDefault()`, causing the whole editor page to scroll while zooming the graph.
   - *Resolution:* Attach wheel listener with `{ passive: false }` in `WorldGraphCanvasController` and clean it up in `dispose()`, calling `e.preventDefault()` only when cursor is inside the canvas.
5. **Backward Compatibility of `buildSetFactionRelationOps` & `stagePlaytestAndLaunch`:**
   - *Risk:* Existing unit tests call `buildSetFactionRelationOps(doc, a, b, score)` (4 args) and `stagePlaytestAndLaunch(doc)` (1 arg).
   - *Resolution:* Make `symmetric = true` and `options?: PlaytestLaunchOptions` strictly optional trailing parameters with exact existing default behavior!

---

## Phase 2 Checklist Sign-Off
- [x] **Re-Evaluated Generalizations Against Concrete Design** (Section 1)
- [x] **SPOC & Reuse Table + Step 1 Ordering + Old-Brain Eviction** (Section 2)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 3)
- [x] **Concrete Step-by-Step Implementation Specification & Integration Snippets** (Section 4)
- [x] **Cascading Effects & Dependency Check** (Section 5)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 6)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 7 — 5 concrete edge cases resolved)
