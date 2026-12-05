# Phase 2 Implementation Plan — Milestone 216: Comparative Editor & Mod Tools Research, Direct Schema Metadata & Layered Mod Manifests

*Status: Phase 2 Implementation Plan (Awaiting Explicit User Approval Before Coding)*  
*Reference Milestone:* [`docs/MILESTONES.md`](docs/MILESTONES.md#L2873-L2876) — Phase 60, Milestone 216  
*Confirmed Research:* [`docs/research_notes.md`](docs/research_notes.md)

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

Re-testing each confirmed Phase 1 generalization against concrete TypeScript types, `.dependency-cruiser.cjs` (`lint:arch`) rules, Zod v3 wrapper internals, and runtime boundaries:

1. **Direct Zod Field Metadata (`EditorFieldMeta`, `withEditorMeta`, `zRef`, `zColor`, `zTagChips` in `src/types/editor_metadata.types.ts`)**
   - **Still Right at Code Level:** Storing declarative metadata directly on `ZodType._def.editorMeta` and traversing `CampaignDataSchema` via `buildSchemaFieldMetaIndex` eliminates manual duplicate lookup tables. Any field in `src/types/campaign/*.ts` annotated with `zRef('deity')` or `withEditorMeta(..., { widgetHint: 'schedule_24h_strip' })` automatically carries its metadata through `.describe()`, `.optional()`, `.nullable()`, `.default()`, and `.refine()` (`ZodEffects`).
   - **Reuse Contract:** Used by `<ZodFormRenderer />`, `<ZodPrimitiveField />`, `reference_index.ts`, `ui_utils.ts`, and future M217 drawers/workbenches (`+ New` slide-over drawer target, domain micro-widget selection, workbench grouping).
   - **Explicit Non-Goals:** Zero DOM callbacks, Preact elements, or upward imports from `src/editor/` or `src/rendering/` inside `src/types/`; no JSON serialization inside Zod `.describe()` strings.

2. **AST-Driven Reference Indexing & 52-Category Parity (`src/editor/schema_metadata_index.ts`, `src/editor/reference_index.ts`, `src/rendering/ui/ui_utils.ts`)**
   - **Still Right at Code Level:** Compiling a `WeakMap`-cached wildcard JSON-pointer index from `CampaignDataSchema` allows `resolveFieldReferenceKind(fieldKey, jsonPath)` to resolve schema-annotated references in $O(1)$ path lookup, while expanding `ReferenceTargetKind` to cover all 52 `CampaignData` categories (`deity`, `lawProfile`, `bondType`, `policy`, `crop`, `socialAction`, `dialoguePool`, `stageTable`, `speciesCompatibility`, `gender`, `ambition`, `endCondition`, `trigger`, `triggerTemplate`, `spawnPool`, `villain`, `schemeRecipe`, `phaseBlock`, `agreement`, `nemesisHierarchy`, `trait`, etc.).
   - **Reuse Contract:** Single shared bidirectional mapping `CATEGORY_TO_REFERENCE_KIND` + `REFERENCE_KIND_TO_CATEGORY` consumed by `resolveCategoryReferenceKind` (`editor_store_helpers.ts`), `getReferenceOptions` (`ui_utils.ts`), and `buildReferenceIndex` (`reference_index.ts`).
   - **Explicit Non-Goals:** Do not remove path-context fallbacks where a single string/tuple schema depends on runtime map/legend structure (e.g., `/staticMap/legend/*` $\rightarrow$ `tile`, `/proceduralPalette/*`, `/quests/*/objectives/*/targetId` switched by `objective.type`).

3. **Layered Mod Manifest (`base + patch` Record-Level Deep Merge + Tombstones in `src/utils/campaign_mod_merge.ts`)**
   - **Still Right at Code Level:** Putting pure `applyCampaignModLayer`, `extractCampaignModDelta`, and `hasCampaignLayerMetadata` inside `src/utils/campaign_mod_merge.ts` keeps `lint:arch` strictly downward—both `src/core/loader.ts` (fetching built-in or installed layered campaigns) and `src/editor/workspace_file_service.ts` (importing sparse mod ZIPs & exporting sparse delta ZIPs) reuse the exact same merge/diff SPOC.
   - **Reuse Contract:** Enforces immutability (`structuredClone`), record-level deep plain-object merging (arrays replace cleanly, plain objects recurse), `manifest.deletedRecords` tombstone removal, `triggerBuckets` reconstruction, and circular `baseCampaignId` protection (`maxDepth = 3`).
   - **Explicit Non-Goals:** Never run mod merging inside turn/simulation loops or modify `GameState` directly.

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Schema Field Editor Metadata** | **Create** `src/types/editor_metadata.types.ts` (`withEditorMeta`, `zRef`, `zColor`, `zTagChips`, `readDirectEditorMeta`) | All `src/types/campaign/*.ts` schema files + `unwrapZodFieldSchema` (`zod_form_helpers.ts`) | Scattered `lowerKey.includes('color')`, `key.toLowerCase().includes('tag')`, hardcoded field-name ladders |
| **Schema AST Metadata Index** | **Create** `src/editor/schema_metadata_index.ts` (`buildSchemaFieldMetaIndex`, `resolveSchemaFieldMetaForPath`) | `reference_index.ts`, `ui_utils.ts`, `ZodFormRenderer.tsx`, `ZodFormPrimitives.tsx` | Separate manually maintained field-to-widget or field-to-category maps that drift from schemas |
| **52-Category Reference Resolution** | **Extend** `src/editor/reference_index.ts` (`CATEGORY_TO_REFERENCE_KIND`, `resolveFieldReferenceKind`), `ui_utils.ts`, `editor_store_helpers.ts` | `<WhereUsedDrawer />`, `<ZodPrimitiveField />`, drag-drop target validation | Partial 14-item manual map in `editor_store_helpers.ts` & missing dropdowns for 21+ registries |
| **Layered Mod Merge & Delta Diff** | **Create** `src/utils/campaign_mod_merge.ts` (`applyCampaignModLayer`, `extractCampaignModDelta`) | `src/core/loader.ts`, `src/editor/workspace_file_service.ts`, M217 Mod Packing UI | Duplicated merge logic between runtime campaign loading and ZIP import/export |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Foreign-Key Reference Dropdowns & Inline `+ New` Targets** | Expanding a manual `if (fieldKey === ...)` ladder on every milestone | `zRef('deity')` / `withEditorMeta(..., { referenceLookup, inlineCreateTarget })` encoded directly on Zod fields + AST wildcard extraction | **Yes** — any new Zod reference field renders its live dropdown & `+ New` metadata with zero helper tables updated |
| **Specialized Domain Form Widgets** | Hardcoding path strings like `if (basePath.endsWith('/blocks'))` inside Preact renderers | `withEditorMeta(ScheduleBlockSchema, { widgetHint: 'schedule_24h_strip', workbenchGroup: 'routine_labor' })` read via `unwrapZodFieldSchema` | **Yes** — `<ZodFormRenderer />` dispatches purely off `editorMeta.widgetHint` |
| **Layered Mod Overrides & Deletions** | Writing imperative migration scripts or cloning 52 full JSON files per mod | `manifest.baseCampaignId` + `manifest.deletedRecords` + sparse delta JSON dictionaries merged by `applyCampaignModLayer` | **Yes** — modders author pure sparse JSON overlays & tombstone arrays |
| **Workbench Grouping** | Hardcoding list of field paths in React component props | `workbenchGroup` tagged directly on `EntityTemplateSchema`, `DeityDefinitionSchema`, `SettlementCategoryDefinitionSchema`, etc. | **Yes** — M217 workbenches project grouped fields declaratively |

---

## 4. Concrete Implementation Blueprint (Steps 1–6)

### Step 1 — Comparative Research & UX Architecture Doc (`docs/EDITOR_UX_RESEARCH.md`)

Author [`docs/EDITOR_UX_RESEARCH.md`](docs/EDITOR_UX_RESEARCH.md) as the canonical Phase 60 design reference covering:
1. **Current Codebase Audit & Telemetry:** Exact breakdown of our 52 `CampaignData` categories across `editor_config.ts` (`VIEW_GROUPS`), `ZodFormRenderer`, `reference_index.ts` (identifying all missing reference kinds and cross-tab click counts—e.g., 8 tabs to author 1 living NPC).
2. **Comparative Toolset Benchmark (7 Toolsets):** Concrete feature-by-feature synthesis of *NWN Aurora Toolset*, *Bethesda Creation Kit*, *Godot Inspector*, *LDtk / Tiled*, *RPG Maker MZ*, *Wildermyth Storytelling Tools*, and *Ink / Yarn Spinner* with explicit adopt vs. avoid decisions.
3. **Direct Zod Field Metadata Spec:** Authoring conventions and API contracts for `withEditorMeta`, `zRef`, `zColor`, `zTagChips`, `EditorWidgetHint`, and `EditorWorkbenchGroup` stored directly on `ZodType._def`.
4. **Milestone 217 UX Blueprint & ASCII Layouts:**
   - **Global `Ctrl+K` Command Palette & Collapsible Bottom Problems Drawer** (click-to-jump + 1-click Quick Fixes).
   - **Inline `+ New` Slide-Over Reference Drawers** preserving parent editor context.
   - **Domain Micro-Widgets** inside `ZodFormRenderer` (*24h Visual Schedule Strip*, *Utility AI SVG Response Curve Preview*, *Semantic Tag Autocomplete Chips*, *Dialogue/Quest/Scheme Node Graphs*).
   - **Dual-Mode Compound Task Workbenches** (*NPC Workbench*, *Settlement & Economy Workbench*, *Deity & Law Workbench*) coexisting cleanly beside the 52 raw schema category tabs, plus the **Playtest-to-Editor "Inspect Selected Entity" Bridge**.
5. **Layered Mod Manifest (`base + patch`) Specification:** Record-level deep merge rules, `manifest.baseCampaignId` inheritance, `manifest.deletedRecords` tombstones, sparse ZIP package format, and cycle/validation guardrails.

### Step 2 — Direct Zod Metadata Primitives & Schema Annotations (`src/types/`)

1. **Create [`src/types/editor_metadata.types.ts`](src/types/editor_metadata.types.ts):**
   - Define `EditorReferenceKind` (typed union of all canonical reference targets covering all 52 categories + sub-records), `EditorWidgetHint`, `EditorWorkbenchGroup`, and `EditorFieldMeta`:
     ```ts
     export type EditorWidgetHint =
       | 'color_picker'
       | 'tag_chips'
       | 'schedule_24h_strip'
       | 'utility_curve_svg'
       | 'dialogue_node_graph'
       | 'quest_stage_graph'
       | 'scheme_phase_timeline'
       | 'slider_0_100'
       | 'code_json';

     export type EditorWorkbenchGroup =
       | 'identity'
       | 'stats_combat'
       | 'routine_labor'
       | 'social_psychology'
       | 'religion_law'
       | 'narrative_dialogue'
       | 'settlement_economy'
       | 'ecology_spawns';

     export interface EditorFieldMeta {
       readonly widgetHint?: EditorWidgetHint | undefined;
       readonly referenceLookup?: EditorReferenceKind | undefined;
       readonly inlineCreateTarget?: string | undefined;
       readonly workbenchGroup?: EditorWorkbenchGroup | undefined;
     }
     ```
   - Export `EDITOR_REFERENCE_TO_CATEGORY` and `CATEGORY_TO_EDITOR_REFERENCE` canonical bidirectional maps covering every dictionary category (`entities` $\leftrightarrow$ `'entity'`, `deities` $\leftrightarrow$ `'deity'`, `lawProfiles` $\leftrightarrow$ `'lawProfile'`, `bondTypes` $\leftrightarrow$ `'bondType'`, `policies` $\leftrightarrow$ `'policy'`, `crops` $\leftrightarrow$ `'crop'`, `socialActions` $\leftrightarrow$ `'socialAction'`, `dialoguePools` $\leftrightarrow$ `'dialoguePool'`, `stageTables` $\leftrightarrow$ `'stageTable'`, `speciesCompatibility` $\leftrightarrow$ `'speciesCompatibility'`, `genders` $\leftrightarrow$ `'gender'`, `ambitions` $\leftrightarrow$ `'ambition'`, `endConditions` $\leftrightarrow$ `'endCondition'`, `settlementCategories` $\leftrightarrow$ `'settlementCategory'`, `demographicProfiles` $\leftrightarrow$ `'demographicProfile'`, `needDefinitions` $\leftrightarrow$ `'need'`, `jobTypes` $\leftrightarrow$ `'jobType'`, `occupations` $\leftrightarrow$ `'occupation'`, `schedules` $\leftrightarrow$ `'schedule'`, `preferencePools` $\leftrightarrow$ `'preferencePool'`, etc.).
   - Implement `withEditorMeta<T extends z.ZodTypeAny>(schema: T, meta: EditorFieldMeta): T` storing `{ ...existingMeta, ...meta }` on a cloned `(schema as { _def: Record<string, unknown> })._def.editorMeta` (so `.describe()`, `.optional()`, `.nullable()`, `.default()`, and `.refine()` keep it intact without mutating shared base Zod singletons).
   - Implement ergonomic schema builders:
     - `zRef(kind: EditorReferenceKind, extra?: Omit<EditorFieldMeta, 'referenceLookup'>)`: creates `withEditorMeta(z.string().min(1), { referenceLookup: kind, ...(inlineCategory ? { inlineCreateTarget: inlineCategory } : {}), ...extra })`.
     - `zRefArray(kind: EditorReferenceKind, extra?: Omit<EditorFieldMeta, 'referenceLookup'>)`: creates `z.array(zRef(kind, extra))`.
     - `zTagArray(extra?: Omit<EditorFieldMeta, 'referenceLookup' | 'widgetHint'>)`: creates `withEditorMeta(z.array(zRef('tag')), { widgetHint: 'tag_chips', referenceLookup: 'tag', ...extra })`.
     - `zColor(extra?: Omit<EditorFieldMeta, 'widgetHint'>)`: creates `withEditorMeta(z.string(), { widgetHint: 'color_picker', ...extra })`.
   - Export `readDirectEditorMeta(schema)` and `readMergedZodEditorMeta(schema)` merging outer-over-inner `_def.editorMeta` across `ZodOptional`, `ZodNullable`, `ZodDefault`, and `ZodEffects`.
2. **Update `unwrapZodSchema` ([`src/types/campaign.types.ts`](src/types/campaign.types.ts#L149-L166))** & **`CampaignManifestSchema` ([`src/types/campaign/meta.ts`](src/types/campaign/meta.ts#L50-L63)):**
   - Add optional `baseCampaignId: z.string().regex(/^[a-z0-9-]+$/).optional()` and `deletedRecords: z.record(z.string(), z.array(z.string().min(1))).optional()` to `CampaignManifestSchema` + `baseCampaignId` optional projection on `CampaignRegistryEntrySchema`.
3. **Annotate Core Campaign Schemas Directly With `zRef` / `zColor` / `zTagArray` / `withEditorMeta` (`src/types/campaign/*.ts`, `dialogue.types.ts`, `quests.types.ts`, `trigger.types.ts`, `lifecycle.types.ts`, `ending.types.ts`):**
   - Annotate Phase 53–59 and core foreign-key & micro-widget fields directly at their schema definitions:
     - `EntityTemplateSchema`: `spriteId` (`zRef('sprite')`), `fg`/`bg` (`zColor()`), `ai.profileId` (`zRef('ai')`), `faction` (`zRef('faction')`), `dialogueId` (`zRef('dialogue')`), `tags`/`traits`/`roleTags`/`encounterTags` (`zTagArray` / `zRefArray('trait')`), `archetypeId` (`zRef('archetype')`), `defaultOccupationId`/`occupationId` (`zRef('occupation')`), `deityId` (`zRef('deity')`), `scheduleId` (`zRef('schedule')`), `preferencePoolId` (`zRef('preferencePool')`), `shop.inventory` (`zRefArray('item')`), `services[].effectId` (`zRef('effect')`), `husbandryProfile.yields[].itemId` (`zRef('item')`), `workbenchGroup` annotations.
     - `AreaDefinitionSchema`: `settlementCategoryId` (`zRef('settlementCategory')`), `demographicProfileId` (`zRef('demographicProfile')`), `lawProfileId` (`zRef('lawProfile')`), `connections[].targetAreaId` (`zRef('area')`), `encounterProfileId` (`zRef('encounterProfile')`), `placedEntities[].templateId` (`zRef('entity')`).
     - `ScheduleTemplateSchema` & `ConsiderationSchema`: attach `widgetHint: 'schedule_24h_strip'` on `ScheduleTemplateSchema.shape.blocks` (and `ScheduleTemplateSchema`) and `widgetHint: 'utility_curve_svg'` on `ConsiderationSchema`, `needId: zRef('need')`.
     - `DeityDefinitionSchema` (`avatarTemplateId`, `favoredWeaponId`, `domains`, `whisperSnippets`), `LawProfileDefinitionSchema` (`factionId`, `areaIds`), `DemographicProfileDefinitionSchema` (`cohortTemplateByOccupation` value schema `zRef('entity')`, `fallbackTemplateId`), `CropDefinitionSchema` (`seedItemId`, `harvestItemId`), `SocialActionDefinitionSchema`, `AmbitionDefinitionSchema`, `EndConditionDefinitionSchema`, `SchemeRecipeSchema` (`villainArchetypeId`), `DialogueTreeSchema`, `QuestSchema`, `TriggerDefinitionSchema` (`eventType: zRef('eventType')`, `tags`).

### Step 3 — Schema AST Metadata Index & 52-Category Reference Parity

1. **Create [`src/editor/schema_metadata_index.ts`](src/editor/schema_metadata_index.ts):**
   - Implements `buildSchemaFieldMetaIndex(rootSchema: z.ZodTypeAny): SchemaFieldMetaIndex` (cached via `WeakMap<z.ZodTypeAny, SchemaFieldMetaIndex>`), recursively traversing `ZodObject`, `ZodRecord` (using `*` wildcard key segment), `ZodArray` (using `*` wildcard element segment), `ZodUnion`, `ZodDiscriminatedUnion`, and `ZodTuple`—with a `branchSeen: WeakSet<z.ZodTypeAny>` cycle guard for recursive condition ASTs.
   - Implements `resolveSchemaFieldMetaForPath(index, jsonPath): EditorFieldMeta | undefined`, matching concrete paths like `/entities/town_guard/deityId` or `/areas/courtyard/connections/0/targetAreaId` against compiled wildcard patterns (`/entities/*/deityId`, `/areas/*/connections/*/targetAreaId`).
2. **Update [`src/editor/reference_index.ts`](src/editor/reference_index.ts):**
   - Export `ReferenceTargetKind = EditorReferenceKind` (covering all 52 categories + 5 special sub-targets).
   - Simplify `resolveFieldReferenceKind(fieldKey, jsonPath)` to:
     1. Check compound structural path rules first (`/staticMap/legend/`, `/staticMap/entityLegend/`, `/proceduralPalette/`, `/biomePalette/`, `/lootTable/`).
     2. Query `resolveSchemaFieldMetaForPath(getCampaignSchemaMetaIndex(), jsonPath)?.referenceLookup` (AST-driven!).
     3. Preserve narrow legacy field-name fallback only for dynamic `z.record(z.string(), z.unknown())` sub-fields where the leaf isn't typed in the AST.
   - Ensure `walkCampaignReferences` inspects every dictionary record key/value cleanly (including `z.record` values like `cohortTemplateByOccupation` where the value leaf carries `zRef('entity')`!).
3. **Update [`src/rendering/ui/editor/editor_store_helpers.ts`](src/rendering/ui/editor/editor_store_helpers.ts) & [`src/rendering/ui/ui_utils.ts`](src/rendering/ui/ui_utils.ts):**
   - Route `resolveCategoryReferenceKind` directly through `CATEGORY_TO_EDITOR_REFERENCE[categoryKey] ?? categoryKey` (`O(1)` 100% parity across all dictionary categories).
   - Expand `resolveOptionsByKind` in `ui_utils.ts` with exhaustive cases (`default: return assertNever(kind)`) covering all newly added `ReferenceTargetKind` entries (`deity`, `lawProfile`, `bondType`, `policy`, `crop`, `socialAction`, `dialoguePool`, `stageTable`, `speciesCompatibility`, `gender`, `ambition`, `endCondition`, `trigger`, `triggerTemplate`, `spawnPool`, `villain`, `schemeRecipe`, `phaseBlock`, `agreement`, `nemesisHierarchy`, `trait`).

### Step 4 — Upgrade Form Helpers & Renderers to Consume `EditorFieldMeta` (`src/rendering/ui/editor/forms/`)

1. **[`zod_form_helpers.ts`](src/rendering/ui/editor/forms/zod_form_helpers.ts):**
   - Update `unwrapZodFieldSchema(schema)` to return `{ inner, isOptional, editorMeta }` where `editorMeta` merges all outer and inner `_def.editorMeta` layers cleanly.
2. **[`ZodFormRenderer.tsx`](src/rendering/ui/editor/forms/ZodFormRenderer.tsx) & [`ZodFormPrimitives.tsx`](src/rendering/ui/editor/forms/ZodFormPrimitives.tsx):**
   - Pass `editorMeta` into `ZodPrimitiveField` and container renderers.
   - Dispatch `widgetHint === 'tag_chips'` (with fallback for legacy `*tag*` arrays) to `<MultiSelectTagsField />`, `widgetHint === 'color_picker'` (with legacy `*color*`/`fg`/`bg` fallback) to `<ColorPickerControl />`, and pass `referenceLookup` + `inlineCreateTarget` through cleanly so `<ZodPrimitiveField />` attaches `data-widget-hint` / `data-inline-create-target` attributes ready for M217's `+ New` slide-over drawers and custom micro-widgets.
   - Route `getReferenceOptions(key, doc, basePath, editorMeta?.referenceLookup)` in `ZodPrimitiveField` so schema-annotated fields resolve their `<Select>` dropdowns directly from `editorMeta` with zero string heuristics!

### Step 5 — Layered Mod Manifest Merger (`base + patch` + Delete Tombstones)

1. **Create [`src/utils/campaign_mod_merge.ts`](src/utils/campaign_mod_merge.ts):**
   - Implement `mergeCampaignRecordsDeep(baseVal, patchVal)`: recursive immutable merge for plain objects (array values replace the base array cleanly, primitives overwrite, undefined keys keep base).
   - Implement `applyCampaignModLayer(baseCampaign: CampaignData, modPatch: Partial<CampaignData> & { readonly manifest: CampaignManifest }): CampaignData`:
     - Clones `baseCampaign` categories, deletes any IDs in `modPatch.manifest.deletedRecords?.[categoryKey]`, deep-merges each patched record over its base counterpart (or adds new records verbatim), deep-merges `rules` and `theme` singletons, rebuilds `triggerBuckets`, and validates the merged document with `CampaignDataSchema`.
   - Implement `extractCampaignModDelta(baseCampaign: CampaignData, modifiedCampaign: CampaignData): Partial<CampaignData> & { readonly manifest: CampaignManifest }`:
     - Computes sparse modified/added keys (via structural diff) and populates `manifest.deletedRecords` for any base dictionary IDs removed in `modifiedCampaign`, stripping empty unchanged categories.
2. **Wire [`src/core/loader.ts`](src/core/loader.ts), [`src/editor/workspace_file_service.ts`](src/editor/workspace_file_service.ts), & [`src/editor/campaign_validator.ts`](src/editor/campaign_validator.ts):**
   - **`loader.ts`:** Add cycle-guarded `resolveLayeredCampaignData(manifest, patchData, fetchBaseById)` supporting up to depth `3` (`MAX_MOD_LAYER_DEPTH = 3`) so built-in or sparse installed mods declaring `manifest.baseCampaignId` merge automatically on load.
   - **`workspace_file_service.ts`:**
     - Add `readCampaignModOrFullFromZip(file, resolveBaseCampaign?)` / update `readCampaignFromZip(file, resolveBaseCampaign?)`: if `manifest.json` inside the ZIP specifies `baseCampaignId`, parse only the present sparse JSON files as a `Partial<CampaignData>` patch (instead of throwing `Missing required file ...`), fetch base campaign via `resolveBaseCampaign(baseId)` (defaulting to `loadCampaign(baseId)` when available), and merge via `applyCampaignModLayer`.
     - Add `writeCampaignModPatchToZip(baseCampaign: CampaignData, modifiedCampaign: CampaignData): Promise<Blob>` exporting only `manifest.json` (with `baseCampaignId` & `deletedRecords`) plus non-empty sparse override JSON files!
   - **`campaign_validator.ts`:** Validate `manifest.baseCampaignId !== manifest.id`, check deleted-record key validity when inspecting a mod manifest, and add cross-reference checks for `deities` (`avatarTemplateId`), `occupations`, and `policies` via `auditCampaignLinks` / validator helpers.

### Step 6 — Verification, SSOT Docs & Live-Pipeline Integration Tests

1. **Tests (`tests/ui/campaign_editor.test.tsx` & `tests/editor/mod_manifest_and_schema_meta.test.ts`):**
   - Test `zRef` / `withEditorMeta` survival across `.optional()`, `.nullable()`, `.default()`, and `.describe()` in both wrapper orders.
   - Test AST index `buildSchemaFieldMetaIndex(CampaignDataSchema)` and verify 100% 52-category parity (`resolveCategoryReferenceKind`, `getReferenceOptions`, `buildReferenceIndex` `<WhereUsedDrawer />`) for newly wired fields (`deityId`, `lawProfileId`, `seedItemId`, `cohortTemplateByOccupation`, `settlementCategoryId`, `demographicProfileId`).
   - Render `<ZodFormRenderer />` on `DemographicProfileDefinitionSchema`, `EntityTemplateSchema`, and `CropDefinitionSchema` to verify real `<Select>` option hydration from AST metadata.
   - Test **live `shroudgarde` layered mod round-trip**: create a sparse mod over live `shroudgarde` overriding `constable_derek` (adding custom `title` & tags cleanly via record-level deep merge while keeping all unpatched fields from base `shroudgarde`), adding a new item `silver_badge`, and deleting one base item via `manifest.deletedRecords`; export via `writeCampaignModPatchToZip` (verifying untouched categories like `tiles.json` and `quests.json` are absent from the ZIP); re-import via `readCampaignFromZip`; run `validateCampaign` (`0` errors); and spawn `constable_derek` in `buildGameState` confirming the merged properties exist live in ECS!
2. **Documentation & SSOT Parity:**
   - Update [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DECISIONS.md`](docs/DECISIONS.md), and [`docs/MILESTONES.md`](docs/MILESTONES.md) (check off Milestone 216).
   - Regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts` and verify all 8 stages of `bash ./verify.sh`.

---

## 5. Task-Specific Planning Considerations *(Self-Extending)*

1. **`readCampaignFromZip` Signature Backward Compatibility:** Existing callers (`campaign_editor.ts:24` / tests) invoke `readCampaignFromZip(file)` with 1 argument.
   - *Resolution*: Keep the 2nd parameter optional (`resolveBaseCampaign?: (baseCampaignId: string) => Promise<CampaignData>`), defaulting to `loadCampaign` in browser/runtime contexts—zero breaking changes to existing callers.
2. **Avoiding Cyclic Type/Value Imports Between `campaign.types.ts` and Sub-Domain Schemas:** Sub-domain files (`meta.ts`, `social.ts`, `entity.ts`) import into `campaign.types.ts`. If `editor_metadata.types.ts` imported `CampaignData` dynamically as a value, `.dependency-cruiser.cjs` would flag a circular dependency in `src/types/`.
   - *Resolution*: `src/types/editor_metadata.types.ts` imports **zero** files from `src/types/campaign*.ts`—it defines `EDITOR_REFERENCE_TO_CATEGORY` as `as const` literal maps, keeping it a pure leaf module with zero cycles.
3. **Preventing Infinite Recursion in `buildSchemaFieldMetaIndex`:** `TriggerConditionSchema`, `ConsequenceActionSchema`, and `DialogueConditionSchema` may use `z.lazy(...)` or nested unions.
   - *Resolution*: Track `ancestors: Set<z.ZodTypeAny>` per recursion branch (and handle `ZodLazy` safely by peeking `_def.getter()` once per branch) so recursive schemas terminate cleanly without skipping sibling branches.
4. **Ensuring `exhaustive switch` Parity on `resolveOptionsByKind` (`ui_utils.ts`):** Adding 21 new keys to `EditorReferenceKind` must not break TypeScript's exhaustive switch or omit dropdown choices in any editor form.
   - *Resolution*: Use `default: return assertNever(kind)` inside `resolveOptionsByKind` (`src/rendering/ui/ui_utils.ts`) so TypeScript guarantees every single reference kind resolves to real live campaign options at compile time.
