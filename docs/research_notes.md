# Phase 1 Research Notes — Milestone 227: Authoring UX, Dynamic Navigation Tiering & Visual Workspace Upgrades

**Milestone:** M227 (Phase 63: Self-Adapting Dev Tools, Schema-Driven Editor & Zero-Drift Authoring)
**Status:** Phase 1 Research Pass — User Decisions Locked; Ready for Confirmation
**Reference Docs Consulted:** `AGENTS.md`, `docs/MILESTONES.md` (lines 3002–3008), `docs/ARCHITECTURE.md`, `.dependency-cruiser.cjs`, `src/constants/campaign_manifest.constants.ts`, `src/rendering/editor/editor_config.ts`, `src/rendering/ui/editor/EditorToolbar.tsx`, `src/rendering/ui/editor/EditorActivityBar.tsx`, `src/rendering/ui/editor/EditorSidebar.tsx`, `src/rendering/ui/editor/EditorWorkspace.tsx`, `src/rendering/ui/editor/editor_store.ts`, `src/rendering/ui/editor/playtest_bridge.ts`, `src/core/session/session_dom.ts`, `src/rendering/ui/editor/forms/{ZodFormRenderer,ZodFormPrimitives,ZodFormContainers,ZodRecordEditor,zod_form_helpers}.ts(x)`, `src/editor/{schema_metadata_index,reference_index,default_record_builder,faction_matrix_ops}.ts`, `src/types/{dialogue.types,editor_metadata.types}.ts`, `src/types/campaign/{meta,settlement_demographics,social}.ts`, `src/utils/{fuzzy_match,sprite_pack}.ts`, `src/rendering/sprite_atlas.ts`, `src/rendering/ui/cartridges/dnd35e/CharBuilderSpritePicker.tsx`, `src/rendering/ui/editor/views/{DialogueEditor,AreaEditor,WorldGraph,FactionMatrixEditor,TriggerComposer}.tsx`, `src/rendering/ui/world_graph_canvas.ts`, `src/rendering/ui/primitives/dialog_service.ts`.

---

## 1. Problem Space Overview

Following Milestone 225 (runtime crash fixes, `WhereUsed` deep pointer parity, `check:editor-parity`) and Milestone 226 (Cartridge Editor IoC, typed `rulesetData`/`items`/`rulesetOptions` forms, self-updating Compound Workbenches), three major authoring UX bottlenecks remain in the Campaign Editor Workbench:

1. **Overloaded Navigation, 16-Control Toolbar Chrome & Blocking Export Validation (Task 227.1):**
   - `CAMPAIGN_SCHEMA_REGISTRY` (`src/constants/campaign_manifest.constants.ts`) already classifies all 76 top-level campaign keys by `tier: 'primary' | 'vocabulary'`, `groupId`, and `editorVisibility`. Yet `buildEditorViewGroups()` (`src/rendering/editor/editor_config.ts:129–172`) ignores `tier`, dumping all 37 `actors` registries (22 `primary` + 15 `vocabulary`) into one horizontal tab strip, plus 3 vocabulary registries in `narrative` (`investigationRules`, `triggerPredicates`, `triggerConsequences`) and 3 in `world` (`farmingVerbs`, `husbandryVerbs`, `settlementRoles`).
   - Exact manifest census verified via `CAMPAIGN_SCHEMA_REGISTRY`:
     - `core`: 5 primary + 2 vocabulary (`tagRegistry` editable, `systemContent` readonly) — **User confirmed: keep both in `core`**.
     - `actors`: 22 primary + 15 editable vocabulary → routing non-core vocabularies reduces `actors` from **37 → 22 tabs**.
     - `narrative`: 10 primary + 1 custom (`triggerComposer`) + 3 editable vocabulary (+ 1 hidden `triggerBuckets`) → **14 → 11 tabs**.
     - `world`: 10 primary + 3 editable vocabulary → **13 → 10 tabs**.
     - `vocabularies` (new Activity Bar group): **21 auto-routed editable non-core vocabulary registries** (`15 + 3 + 3`).
   - `EditorToolbar.tsx` packs 16 flat controls side-by-side (`New`, `Workspaces`, `Save`, `Import ZIP`, `Export ZIP`, `Base Campaign` select, `Export Mod Patch`, `Jump`, `Undo`, `Redo`, `Theme`, `Validation`, `Play Test`, `Exit`, etc.).
   - `exportValidatedCampaignZip()` and `exportValidatedModPatchZip()` (`EditorToolbar.tsx:29–80`) call `dialogService.alert(...)` and abort whenever shallow or deep validation finds any error, blocking authors from exporting work-in-progress campaign backups. (**User confirmed: provide BOTH a dedicated File/Mod menu `Export WIP ZIP` / `Export WIP Mod Patch` option AND an `"Export WIP Anyway"` confirmation fallback inside export validation error dialogs.**)

2. **Sidebar & Schema Form Ergonomics Gaps (Task 227.2):**
   - `EditorSidebar.tsx` lacks record counts (`shown / total`), sort toggles (`ID` vs `Name`), per-record validation error/warning badges, and reference-checked delete warnings (even though `buildReferenceIndex(doc)` in `src/editor/reference_index.ts:328` is already `WeakMap`-cached!).
   - `EditorSidebar.tsx`'s key validation rejects `:` (`!/^[a-z0-9_-]+$/i`), preventing authors from creating namespaced IDs such as `role:guard`, `act:charity`, or `tier:1` in `tagRegistry` / `conditionFlags`, whereas `src/editor/validation_quick_fixes.ts:173` already accepts `^[a-z0-9_:-]+$`.
   - `ZodFormPrimitives.tsx:225` renders every foreign-key reference picker as a flat native `<Select>` regardless of option count — unusable for 500+ sprites, 100+ spells/feats, or 80+ entities/items. (**User confirmed: auto-upgrade selects with 20+ options PLUS all `sprite` pickers to a searchable fuzzy combobox using canonical `scoreFuzzyTextMatch`.**)
   - `ZodObjectField` (`ZodFormContainers.tsx:63,101–118`) displays an ASCII glyph swatch (`glyph`, `fg`, `bg`), but never previews `spriteId` even though `renderSpriteToDataUrl()` (`src/rendering/sprite_atlas.ts`) already powers `CharBuilderSpritePicker.tsx`.
   - `ZodFormRenderer.tsx` has no `z.ZodTuple` branch, so all 7 tuple fields (`amountRange`, `weightRange`, `rollCountRange` in `src/types/campaign/social.ts:207,234,249`; `tileMap` offsets in `src/types/campaign/meta.ts:926–930`; `followersByLevel` in `src/rulesets/dnd35e/types/dnd35e_system.types.ts:615`) fall through to `<RawJsonFallbackField />`, even though `buildDefaultValueForZodSchema` (`src/editor/default_record_builder.ts:88–91`) ALREADY supports `z.ZodTuple` and `z.ZodLazy`!
   - `ZodRecordEditor.tsx` ignores `schema.keySchema` metadata, and `spawnWeights` / `lootTable` (`src/types/campaign/meta.ts:897–898`) and `occupationWeights` / `cohortTemplateByOccupation` (`src/types/campaign/settlement_demographics.ts:64,69`) type their keys as bare `z.string()`, forcing authors to hand-type foreign IDs instead of picking from entity/item/occupation registries — AND `schema_metadata_index.ts:148–155` & `reference_index.ts` do not yet index record-key foreign references!

3. **Specialized Visual Views Lag Behind Schema & Scale (Task 227.3):**
   - `DialogueEditor.tsx`: Missing tree-level `startNodeId` & `languageId`, node-level `languageId`, `onKnownNodeId`, `onUnknownNodeId`, `suppressProceduralHub`, node deletion, node ID rename (with atomic reference rewrite across `startNodeId`, `options[].nextNodeId`, `onKnownNodeId`, `onUnknownNodeId`), option deletion, option reordering (`↑`/`↓`), and hardcodes `dynamicType` options instead of deriving them from `DialogueNodeSchema.shape.dynamicType`.
   - `AreaEditor.tsx`: Effect 2 renders 2D tiles, `startPos`, and `portals`, but omits `generatedArea.placedEntities` (even though its 3D preview already passes `generatedArea.placedEntities`!). Also lacks `"← Back to World Graph"` and `"▶ Playtest from Here"`. (**User confirmed: open a lightweight Playtest Launch Options modal pre-filled with the active area, defaulting to non-destructive staged override with an optional unchecked checkbox to update `rules.map.startingAreaId`.**)
   - `WorldGraph.tsx` + `world_graph_canvas.ts`: Already draws directional arrowheads on edges, but has zero zoom/pan camera, zero area search/focus, unreadable overlapping labels on 80+ area campaigns, and continuous simulation jitter without cooling.
   - `FactionMatrixEditor.tsx`: `buildSetFactionRelationOps` (`src/editor/faction_matrix_ops.ts`) hardcodes symmetric mutations (`A→B` and `B→A`), with no asymmetry toggle and no Where-Used (`🔍`) link per faction row.
   - `TriggerComposer.tsx`: Uses `Date.now()` for default `targetId` (violating `AGENTS.md` Rule 6 determinism!), lacks schema/name-driven entity/item/area/status pickers for variable bindings, and relies purely on heuristic `parseVariableValue()` (so numeric strings like `"123"` cannot be forced as `String`).

---

## 2. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| Reference pickers across Forms, Record keys, Trigger variables & Playtest modal | `<SearchableCombobox />` in `src/rendering/ui/primitives/SearchableCombobox.tsx` powered by `scoreFuzzyTextMatch` | Eliminates 4 ad-hoc search pickers; provides unified fuzzy ranking, ARIA combobox keyboard nav, unresolved-value preservation, and optional `renderOptionLeading` slot (for sprite thumbnails). | Keep strictly a controlled Tier-1 UI primitive (props: `value`, `options`, `onChange`, `renderOptionLeading?`); zero `EditorController` or `CampaignData` coupling. | **GENERALIZE** as Tier-1 UI primitive. |
| Sprite thumbnail rendering (Combobox sprite options + Entity/Item/Tile header swatch) | `<SpriteThumbnail />` in `src/rendering/ui/primitives/SpriteThumbnail.tsx` wrapping `renderSpriteToDataUrl` | Single presentational SPOC reusing `src/rendering/sprite_atlas.ts` (already used by `CharBuilderSpritePicker`), with consistent pixelated rendering and clean fallback when atlas isn't loaded. | Do NOT trigger async atlas loading inside the thumbnail; accept `spriteId`, `sizePx`, and optional `fallbackText`. | **GENERALIZE** as Tier-1 UI primitive. |
| Toolbar dropdown menus (`File ▾`, `Mod ▾`) | `<MenuDropdown />` in `src/rendering/ui/primitives/MenuDropdown.tsx` | Clean accessible menu primitive (Escape, outside click, ARIA `menu`/`menuitem`, dividers, danger tone) reusable across editor & workbench headers. | Single-level menu only — no cascading submenus or virtualized popovers. | **GENERALIZE** as Tier-1 UI primitive. |
| Manifest-driven navigation tiering (`vocabularies` group) | `resolveEffectiveEditorGroupId(desc)` SPOC in `src/rendering/editor/editor_config.ts` + `'vocabularies'` in `CampaignEditorGroupId` | Any future `tier: 'vocabulary'` registry added to `CAMPAIGN_SCHEMA_REGISTRY` automatically routes into `Vocabularies` (while `core` keeps `tagRegistry` & `systemContent`), and BOTH `VIEW_GROUPS` and `CAMPAIGN_CATEGORY_META` stay 100% synchronized. | Do NOT remove `RulesetContract.getEditorViewGroups` hook; keep cartridge override compatibility intact. | **GENERALIZE** in manifest & `editor_config.ts`. |
| Record-key `zRef` metadata indexing (`spawnWeights`, `lootTable`, `occupationWeights`, `cohortTemplateByOccupation`) | `keyMeta?: EditorFieldMeta` on `SchemaTrieNode` + `resolveSchemaRecordKeyMetaForPath()` in `schema_metadata_index.ts` + key-ref indexing in `reference_index.ts` | Any `z.record(zRef('<kind>'), ...)` schema automatically gets (1) searchable key picker in `ZodRecordEditor`, AND (2) reverse-reference tracking in `WhereUsedDrawer` and `EditorSidebar` delete warnings! | Keep `keyMeta` strictly separate from `wildcardChild` (value metadata) so numeric values (`spawnWeights: Record<entityId, number>`) are never mistaken for entity refs. | **GENERALIZE** in `schema_metadata_index.ts` & `reference_index.ts`. |
| Dialogue tree CRUD & node-ID rename refactor | Pure patch builders in `src/editor/dialogue_tree_ops.ts` | Mirrors `src/editor/faction_matrix_ops.ts`: pure, deterministic, unit-testable RFC 6902 patch generators keeping `DialogueEditor.tsx` thin and guaranteeing atomic pointer rewrites on rename. | Scoped strictly to `DialogueTree` structures; not a generic graph-patch abstraction. | **EXTRACT** pure Editor SPOC helper. |
| Playtest Launch Options modal | `<PlaytestLaunchModal />` in `src/rendering/ui/editor/PlaytestLaunchModal.tsx` + extended `stagePlaytestAndLaunch` options | Shared cleanly by `AreaEditor` (`"Playtest from Here"`) and `EditorToolbar`, reusing `EDITOR_PLAYTEST_SPAWN_KEY` & `EDITOR_PLAYTEST_SEED_KEY` already consumed by `session_dom.ts`. | Do NOT couple to game engine runtime; communicate exclusively through `playtest_bridge.ts` staged payload and `sessionStorage` keys. | **SCOPE** to Editor playtest bridge. |
| WorldGraph zoom/pan camera | Pure transform helpers (`screenToWorld`, `worldToScreen`, `computeFitCamera`) alongside `world_graph_canvas.ts` | Keeps camera math and hit-testing 100% pure and unit-testable without building an over-engineered generic 2D scene graph. | Local to `world_graph_canvas.ts` / `WorldGraph.tsx`. | **KEEP LOCAL** with pure math helpers. |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Current Call Sites / Files | Fragmentation / Drift Found | Canonical SPOC Strategy |
| :--- | :--- | :--- | :--- |
| Fuzzy text matching | `src/utils/fuzzy_match.ts` (`scoreFuzzyTextMatch`), used by `command_palette_index.ts`, `VerbMenuPopover.tsx`, `DnD35eSharedFeatsStep.tsx`, `DnD35eSharedSkillsStep.tsx`, `dnd35e_maneuver_step_helpers.ts` | `EditorSidebar.tsx` and `CharBuilderSpritePicker.tsx` use naive `.includes()`; `ZodFormPrimitives` has no search at all. | **Reuse** `scoreFuzzyTextMatch` inside `<SearchableCombobox />` and `WorldGraph` area search. |
| Sprite data-URL thumbnail rendering | `src/rendering/sprite_atlas.ts` (`renderSpriteToDataUrl`), currently called only by `CharBuilderSpritePicker.tsx:163` | Editor `ZodObjectField` and `spriteId` pickers have no thumbnail preview at all. | **Reuse** `renderSpriteToDataUrl` inside new `<SpriteThumbnail />` primitive used by `<SearchableCombobox />` and `ZodObjectField`. |
| Editor group resolution | `src/rendering/editor/editor_config.ts` (`buildCategoryMeta` line 70 & `buildEditorViewGroups` line 129) | Two separate loops read `desc.groupId` directly — changing only `VIEW_GROUPS` without `CAMPAIGN_CATEGORY_META` would break `editorStore.navigateToPath()` & Command Palette group switching! | **Create** `resolveEffectiveEditorGroupId(desc)` SPOC in `editor_config.ts` and route both `buildCategoryMeta` and `buildEditorViewGroups` through it. |
| Record ID validation regex | `EditorSidebar.tsx` uses `/^[a-z0-9_-]+$/i`; `validation_quick_fixes.ts:173` uses `/^[a-z0-9_:-]+$/i` | Fragmented regexes reject `:` in Sidebar while accepting `:` in Quick Fixes (breaking `role:guard`, `act:charity`). | **Extract** canonical `EDITOR_RECORD_ID_REGEX` / `isValidEditorRecordId` helper (allowing `:`) and reuse in `EditorSidebar.tsx`, `DialogueEditor` rename, and `validation_quick_fixes.ts`. |
| Reverse-reference usage lookup | `src/editor/reference_index.ts` (`buildReferenceIndex`, `queryUsages`), used by `WhereUsedDrawer.tsx`, tests | Unused by `EditorSidebar` delete and `FactionMatrixEditor` rows; does not index `z.record(zRef(...), ...)` keys. | **Extend** `reference_index.ts` to index `keyMeta` record keys, and **reuse** `buildReferenceIndex` + `queryUsages` on `EditorSidebar` delete & `FactionMatrixEditor` Where-Used. |
| Faction relation edits | `src/editor/faction_matrix_ops.ts` (`buildSetFactionRelationOps`), called by `FactionMatrixEditor.tsx` | Always emits reciprocal `col→row` ops; no way to author asymmetric hostility/admiration. | **Extend** `buildSetFactionRelationOps(..., symmetric = true)` in place (backward-compatible default!). |
| Playtest launch staging | `src/rendering/ui/editor/playtest_bridge.ts` (`stagePlaytestAndLaunch`), `src/core/session/session_dom.ts:327–373` | `session_dom.ts` already consumes `EDITOR_PLAYTEST_SPAWN_KEY` & `EDITOR_PLAYTEST_SEED_KEY`, but `stagePlaytestAndLaunch` does not expose `startingAreaId` / `spawnOverride` / `seed` parameters! | **Extend** `stagePlaytestAndLaunch(doc, options?)` to accept `{ startingAreaId?, spawnOverride?, seed? }` so both Toolbar and `PlaytestLaunchModal` share one bridge. |
| Export validation & ZIP download | `src/rendering/ui/editor/EditorToolbar.tsx:29–80` (`exportValidatedCampaignZip`, `exportValidatedModPatchZip`) | Aborts on validation error via `dialogService.alert` with zero WIP escape hatch. | **Extend** both functions with `{ skipValidation?: boolean }` option + `dialogService.confirm({ confirmLabel: 'Export WIP Anyway', danger: true })` fallback. |

---

## 4. Three-Tier & Declarative Purity Check

### Tier Mapping
- **Tier 1 — Core Console (`src/constants/`, `src/types/`, `src/editor/`, `src/rendering/editor/`, `src/rendering/ui/`):**
  - `src/constants/campaign_manifest.constants.ts`: Add `'vocabularies'` to `CampaignEditorGroupId` (no ruleset branching).
  - `src/types/campaign/{meta,settlement_demographics}.ts`: Annotate `spawnWeights` (`zRef('entity')`), `lootTable` (`zRef('item')`), `occupationWeights` (`zRef('occupation')`), and `cohortTemplateByOccupation` (`zRef('occupation')`) key schemas declaratively.
  - `src/editor/{schema_metadata_index,reference_index,dialogue_tree_ops,faction_matrix_ops}.ts`: Pure ruleset-agnostic schema AST key indexing, reverse-reference lookup, and JSON-Patch builders.
  - `src/rendering/editor/editor_config.ts`: Manifest-driven `resolveEffectiveEditorGroupId` routing non-core `tier: 'vocabulary'` registries into `'vocabularies'`.
  - `src/rendering/ui/primitives/{MenuDropdown,SpriteThumbnail,SearchableCombobox}.tsx`: Pure controlled Tier-1 UI primitives.
  - `src/rendering/ui/editor/`: Toolbar, Sidebar, Forms (`ZodFormRenderer`, `ZodFormPrimitives`, `ZodFormContainers`, `ZodRecordEditor`), Playtest modal (`PlaytestLaunchModal`), and Visual Views (`DialogueEditor`, `AreaEditor`, `WorldGraph`, `FactionMatrixEditor`, `TriggerComposer`). Zero `rulesetId` branches, zero content-ID branches!
- **Tier 2 — Ruleset Cartridges (`src/rulesets/classic/`, `src/rulesets/dnd35e/`):**
  - Zero mandatory changes needed! Existing `getEditorViewGroups(baseGroups)` implementations pass through `VIEW_GROUPS` dynamically (`tests/ui/campaign_editor.test.tsx:118–121`), and D&D 3.5e's `followersByLevel` (`z.tuple([...])` in `dnd35e_system.types.ts:615`) automatically gains native tuple editing from Tier-1 `ZodTupleField`!
- **Tier 3 — System Content (`public/data/`):**
  - Zero breaking JSON schema changes; all existing campaigns (`default`, `realms-of-shroudgarde`, `dnd35e-crypt`) remain 100% valid.

### "New Content Mod" Litmus Test
1. *If a developer adds a new `tier: 'vocabulary'` registry to `CAMPAIGN_SCHEMA_REGISTRY` tomorrow, do they have to edit `editor_config.ts`?*
   - **No.** `resolveEffectiveEditorGroupId(desc)` routes it into `'vocabularies'` automatically.
2. *If a schema author adds `z.record(zRef('faction'), z.number())` or `z.tuple([z.number(), z.string()])` tomorrow, do they have to edit any editor `.tsx` file?*
   - **No.** `ZodRecordEditor` inspects `schema.keySchema` / `keyMeta`, `reference_index` indexes its keys for `WhereUsed` & delete warnings, and `ZodTupleField` renders positional typed controls automatically.
3. *If a developer adds a new `dynamicType` enum variant to `DialogueNodeSchema`, does `DialogueEditor.tsx` need editing?*
   - **No.** `DialogueEditor.tsx` reads options directly from `DialogueNodeSchema.shape.dynamicType`.
4. *If a campaign author adds 25+ custom factions or sprites, do they have to configure comboboxes manually?*
   - **No.** `ZodPrimitiveField` automatically upgrades any reference select with `>= 20` options (and every `sprite` picker) to `<SearchableCombobox />`.

---

## 5. Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| Add `'vocabularies'` to `CampaignEditorGroupId` & route 21 non-core vocabulary registries via `resolveEffectiveEditorGroupId` | `src/constants/campaign_manifest.constants.ts`, `src/rendering/editor/editor_config.ts` | `EditorActivityBar`, `VIEW_GROUPS`, `CAMPAIGN_CATEGORY_META`, `editorStore.navigateToPath()`, Command Palette jumps, `RulesetContract.getEditorViewGroups` | `tests/ui/campaign_editor.test.tsx`, `tests/core/ruleset_contract.test.ts`, `tests/editor/m225_editor_stability_and_parity.test.ts` (verify zero hardcoded group counts or old `groupId` assertions!) |
| Add `keyMeta` to `SchemaTrieNode` & annotate `z.record(zRef(...), ...)` on `spawnWeights`, `lootTable`, `occupationWeights`, `cohortTemplateByOccupation` | `meta.ts`, `settlement_demographics.ts`, `schema_metadata_index.ts` | `ZodRecordEditor.tsx` (`+ Add Key` & Rename pickers), `reference_index.ts` (`WhereUsedDrawer` + `EditorSidebar` delete warnings) | `tests/editor/mod_manifest_and_schema_meta.test.ts` (`collectMissingMetaAudit` & reference indexing tests) |
| Add `<SearchableCombobox />` auto-upgrade (`>= 20` options or `sprite`) in `ZodFormPrimitives.tsx` | `scoreFuzzyTextMatch`, `renderSpriteToDataUrl`, `getReferenceOptions` | `ZodPrimitiveField`, `ZodRecordEditor`, `TriggerComposer`, `PlaytestLaunchModal`; must preserve `↗` Jump, `+ New` inline-create drawer, HTML5 drag-drop linking, and unresolved-value display | Existing SSR/DOM form tests checking `<select>` vs combobox markup on small (<20) vs large (>=20) lists |
| Add `ZodTupleField` to `ZodFormContainers.tsx` & `ZodFormRenderer.tsx` | `social.ts`, `meta.ts`, `dnd35e_system.types.ts` tuple schemas | Eliminates `<RawJsonFallbackField />` for `amountRange`, `weightRange`, `rollCountRange`, `tileMap`, `followersByLevel` | `default_record_builder.ts` (already supports `z.ZodTuple`!) |
| Allow `:` in `EditorSidebar` record IDs (`^[a-z0-9_:-]+$`) | `EditorSidebar.tsx`, `dialogue_tree_ops.ts`, `validation_quick_fixes.ts` | JSON Pointer paths (`:` is legal unescaped in RFC 6901 JSON Pointer; `/` and `~` remain disallowed) | Tag namespacing (`role:guard`, `act:charity`) works cleanly across sidebar, validation, and `WhereUsed` |
| Extend `stagePlaytestAndLaunch` & add `PlaytestLaunchModal` | `AreaEditor.tsx` (`"Playtest from Here"`), `EditorToolbar.tsx` | `session_dom.ts` (`EDITOR_PLAYTEST_SPAWN_KEY`, `EDITOR_PLAYTEST_SEED_KEY`), optional undoable patch to `/rules/map/startingAreaId` | Playtest exit banner and `editor_playtest` session restore remain untouched |
| Replace `Date.now()` in `TriggerComposer.tsx` | Deterministic sequential ID generator scanning `doc.triggers` | Reproducible trigger IDs across tests and repeated authoring | Fixes pre-existing `AGENTS.md` Rule 6 violation |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

### Consideration 1 — `CAMPAIGN_CATEGORY_META` vs. `VIEW_GROUPS` Navigation Sync (**CRITICAL CATCH**)
- **Finding:** `editorStore.navigateToPath('/languages/common')` and Command Palette jumps resolve the target Activity Bar group via `CAMPAIGN_CATEGORY_META[category].groupId` (`src/rendering/editor/editor_config.ts:70–86`), NOT just `VIEW_GROUPS`.
- **Resolution:** Route BOTH `buildCategoryMeta()` and `buildEditorViewGroups()` through a single `resolveEffectiveEditorGroupId(desc)` SPOC so navigating to any vocabulary registry (`languages`, `commandDomains`, `farmingVerbs`, etc.) activates the `'vocabularies'` Activity Bar group seamlessly.

### Consideration 2 — Record-Key Foreign References Were Invisible to `WhereUsed` & Delete Checks
- **Finding:** Inspecting `src/editor/schema_metadata_index.ts:148–155` and `src/editor/reference_index.ts:247–290` showed that `z.ZodRecord` only walked `valueSchema` (into `wildcardChild`) and `walkCampaignReferences()` only inspected string *values*, completely ignoring map *keys*. As a result, deleting an entity referenced only in `rules.spawning.spawnWeights` or an item referenced only in `rules.spawning.lootTable` reported 0 usages!
- **Resolution:** Extend `SchemaTrieNode` with an optional `keyMeta?: EditorFieldMeta` populated from `unwrapWithMeta(inner.keySchema)`, export `resolveSchemaRecordKeyMetaForPath(index, jsonPath, rootDocument)`, and emit key references inside `walkCampaignReferences()` when `keyMeta?.referenceLookup` is present. This simultaneously powers `ZodRecordEditor` key pickers AND closes the reverse-reference blind spot in `WhereUsedDrawer` and `EditorSidebar` delete warnings!

### Consideration 3 — `PlaytestLaunchModal` Non-Destructive Override When Launching Into Another Area
- **Finding:** `src/core/session/session_dom.ts:335–370` reads `EDITOR_PLAYTEST_SPAWN_KEY` ONLY when `{ areaId, x, y }` are ALL present (`typeof parsed.areaId === 'string' && typeof parsed.x === 'number' && typeof parsed.y === 'number'`). If the user opens `PlaytestLaunchModal` from `AreaEditor` (active area `A`) and leaves `A` selected, we have exact `generatedArea.startPos` (`{ x, y }`). What if the user switches the modal's Starting Area dropdown to a *different* area `B` whose `generatedArea` wasn't generated on screen?
- **Resolution:** In `stagePlaytestAndLaunch(doc, options)`, when `options.startingAreaId` is supplied:
  1. Clone the staged payload (`structuredClone(doc)`) and set `stagedDoc.rules.map.startingAreaId = options.startingAreaId` in the staged IndexedDB playtest snapshot (completely non-destructive to the live `EditorController` document!).
  2. When exact `spawnOverride` (`{ areaId, x, y }`) is also supplied for the active area, ALSO write `EDITOR_PLAYTEST_SPAWN_KEY` so the player spawns at the exact previewed `startPos`.
  3. ONLY if the user explicitly checks `"Also update campaign's default startingAreaId"`, apply a real undoable JSON patch `{ op: 'add', path: '/rules/map/startingAreaId', value: selectedAreaId }` to `EditorController` before staging.

### Consideration 4 — `DialogueEditor` Node Rename Atomicity & Dangling-Link Integrity
- **Finding:** `DialogueTreeSchema` (`src/types/dialogue.types.ts`) references node IDs in **four** places: `tree.startNodeId`, `node.onKnownNodeId`, `node.onUnknownNodeId`, and `option.nextNodeId` (plus `node.id` and the map key `tree.nodes[oldId]`). A naive rename that only moves `nodes[oldId]` → `nodes[newId]` breaks incoming links across every sibling node.
- **Resolution:** Build a dedicated pure SPOC `buildRenameDialogueNodeOps(dialoguePath, tree, oldNodeId, newNodeId)` in `src/editor/dialogue_tree_ops.ts` that validates uniqueness & key format (`^[a-z0-9_:-]+$`), moves the node with updated `.id`, rewrites `startNodeId` if matching, and scans all nodes rewriting `onKnownNodeId`, `onUnknownNodeId`, and every `options[i].nextNodeId` in a single atomic undoable `controller.applyOperations(ops, false)` transaction! Similarly, `buildDeleteDialogueNodeOps` guards against deleting the last node, reassigns `startNodeId` if the deleted node was start, and clears dangling `nextNodeId`/`onKnownNodeId`/`onUnknownNodeId` references.

### Consideration 5 — `WorldGraph` Scale, DPI & Simulation Settling for 80+ Area Campaigns
- **Finding:** `src/rendering/ui/world_graph_canvas.ts` currently runs a `requestAnimationFrame` force loop in fixed `[0..width, 0..height]` screen coordinates with zero zoom/pan, rendering raw 11px text labels on every node without background pills or overlap damping. On 80+ areas (`realms-of-shroudgarde`), nodes pack tightly, labels collide into unreadable soup, and continuous low-energy jitter wastes CPU.
- **Resolution:** Introduce explicit camera state `{ panX, panY, zoom }` (`zoom` clamped `[0.25, 2.5]`) with pure `screenToWorld`/`worldToScreen`/`computeFitCamera` helpers, cursor-anchored wheel zoom, empty-canvas drag panning, simulation velocity damping that pauses physics once total kinetic energy drops below threshold (resuming automatically on drag/resize/add), pill-backed node labels with zoom-aware LOD (always showing hovered, selected, search-matched, and start-area labels; hiding distant minor labels only when zoomed far out), and an inline fuzzy area search bar (`scoreFuzzyTextMatch`) that highlights matches and centers the camera on selection.

---

## Phase 1 Research Checklist Sign-Off
- [x] **Console Generalization & Anti-Silo Trade-Off Check** (Section 2 — Decision Table with explicit boundaries & exclusions)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (Section 3 — Verified call sites & SPOC consolidation strategies)
- [x] **Three-Tier & Declarative Purity Check** (Section 4 — Tier 1/2/3 mapping + 4 "New Content Mod" Litmus Tests)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (Section 5 — Full Cascading Effects Matrix)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (Section 6 — 5 concrete domain-verified findings & resolutions)
