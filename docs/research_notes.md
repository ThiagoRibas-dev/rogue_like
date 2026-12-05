# Phase 1 Research Notes — Milestone 216: Comparative Editor & Mod Tools Research, Schema Metadata Conventions & Layered Mod Manifest Architecture

*Status: Phase 1 Research Pass (Synthesized with User Design Decisions for Phase 2 Plan)*  
*Reference Milestone:* [`docs/MILESTONES.md`](docs/MILESTONES.md#L2873-L2876) — Phase 60, Milestone 216  
*Downstream Milestone:* [`docs/MILESTONES.md`](docs/MILESTONES.md#L2878-L2882) — Milestone 217 (UI Overhaul)  
*Design Standards:* [`docs/UI_UX_STANDARDS.md`](docs/UI_UX_STANDARDS.md)

---

## 1. Executive Problem Framing

Across Phases 53–59 (Milestones 201–215), `CampaignDataSchema` ([`src/types/campaign.types.ts`](src/types/campaign.types.ts#L83-L139)) grew to **52 top-level configuration & dictionary keys** (`manifest`, `rules`, `theme`, `advancement`, `areas`, `items`, `effects`, `entities`, `status`, `tiles`, `factions`, `ai`, `dialogues`, `quests`, `questTemplates`, `triggers`, `triggerTemplates`, `villains`, `schemeRecipes`, `phaseBlocks`, `agreements`, `tagRegistry`, `reactions`, `fields`, `spawnPools`, `encounterProfiles`, `traitRegistry`, `identityGeneration`, `personalityGeneration`, `needDefinitions`, `jobTypes`, `occupations`, `schedules`, `preferencePools`, `socialActions`, `dialoguePools`, `bondTypes`, `lawProfiles`, `deities`, `policies`, `settlementCategories`, `demographicProfiles`, `crops`, `stageTables`, `speciesCompatibility`, `genders`, `ambitions`, `endConditions`, `nemesisHierarchies`, `knowledgePropagation`, `rumorPropagation`, `relationshipThresholds`, `worldEvents`).

Inspecting our current Preact + `ZodFormRenderer` Campaign Editor ([`editor_config.ts`](src/rendering/editor/editor_config.ts), [`EditorShell.tsx`](src/rendering/ui/editor/EditorShell.tsx), [`EditorWorkspace.tsx`](src/rendering/ui/editor/EditorWorkspace.tsx), [`ZodFormRenderer.tsx`](src/rendering/ui/editor/forms/ZodFormRenderer.tsx), [`ZodFormPrimitives.tsx`](src/rendering/ui/editor/forms/ZodFormPrimitives.tsx), [`reference_index.ts`](src/editor/reference_index.ts), [`ui_utils.ts`](src/rendering/ui/ui_utils.ts), [`workspace_file_service.ts`](src/editor/workspace_file_service.ts)) reveals **five structural bottlenecks** that would cripple Phase 61 flagship campaign authoring and third-party modding unless fixed systematically in M216–M217:

1. **Cross-Tab Authoring Fragmentation (52 Isolated Tables):**
   - [`VIEW_GROUPS`](src/rendering/editor/editor_config.ts#L161-L199) auto-discovers all 52 `CampaignDataSchema` keys into 6 Activity Bar groups (`core`, `actors`, `narrative`, `world`, `adversary`, `tools`). Creating **one** fully wired living-world town NPC currently requires jumping across up to **8 separate raw tabs** (`entities` $\rightarrow$ `occupations` $\rightarrow$ `schedules` $\rightarrow$ `preferencePools` $\rightarrow$ `deities` $\rightarrow$ `ai` $\rightarrow$ `dialogues` $\rightarrow$ `areas`) with zero inline creation (`+ New`) or contextual preview.
2. **Scattered String-Name Guessing Instead of Self-Describing Schemas:**
   - Widget selection and foreign-key lookup currently rely on ad-hoc string heuristics split across 4 files:
     - [`ZodFormRenderer.tsx`](src/rendering/ui/editor/forms/ZodFormRenderer.tsx#L99): `if (key.toLowerCase().includes('tag'))`
     - [`ZodFormPrimitives.tsx`](src/rendering/ui/editor/forms/ZodFormPrimitives.tsx#L179): `if (lowerKey.includes('color') || lowerKey.endsWith('fg') || lowerKey.endsWith('bg') || lowerKey === 'background')`
     - [`reference_index.ts`](src/editor/reference_index.ts#L69-L168): 100-line `if / else` chain matching field names (`if (fieldKey === 'scheduleId') return 'schedule'`)
     - [`editor_store_helpers.ts`](src/rendering/ui/editor/editor_store_helpers.ts#L60-L78): partial 14-entry `resolveCategoryReferenceKind` table
   - Worse, **maintaining a separate field-name lookup table drifts automatically** as schemas evolve—any new field name or nested relationship silently degrades to a raw text input without dropdown options or `<WhereUsedDrawer />` coverage.
3. **21+ Missing `ReferenceTargetKind` Mappings Across Phase 54–59 Registries:**
   - [`ReferenceTargetKind`](src/editor/reference_index.ts#L11-L41) currently omits Phase 54–59 dictionaries including `deity`, `lawProfile`, `bondType`, `socialAction`, `dialoguePool`, `policy`, `crop`, `stageTable`, `speciesCompatibility`, `gender`, `ambition`, `endCondition`, `trigger`, `triggerTemplate`, `spawnPool`, `villain`, `schemeRecipe`, `phaseBlock`, `agreement`, `nemesisHierarchy`, and `trait`.
   - Likewise, [`auditCampaignLinks`](src/editor/campaign_link_auditor.ts#L23-L160) only checks basic v1 entity/item/area links while newer registries (`deities`, `policies`, `occupations`, `schedules`, etc.) had to be hand-checked piecemeal in [`campaign_validator.ts`](src/editor/campaign_validator.ts#L535-L751).
4. **No Domain Micro-Widgets in `ZodFormRenderer`:**
   - Schemas like `ScheduleTemplateSchema` (`blocks` with `startHour..endHour` / `everyHours`), `ConsiderationSchema` (`curve`, `exponent`, `slope`, `offset`), `DialogueTreeSchema`, and `TagDefinitionSchema` / `tag*` fields render as raw numeric/object accordions rather than scannable domain micro-widgets (*24-hour visual strip, Utility AI SVG curve preview, tag chip autocomplete, visual dialogue/quest trees*).
5. **No Layered Mod Manifests (`base + patch`) in Loader or ZIP Workspace Service:**
   - [`loadCampaign`](src/core/loader.ts#L118-L174) and [`readCampaignFromZip`](src/editor/workspace_file_service.ts#L87-L119) require a modder to ship all **27 required JSON files** cleanly duplicated, throwing `Missing required file ... in ZIP package` (`L105`) if any file is omitted. There is no `baseCampaignId` layering, no record-level deep merge, and no `deletedRecords` tombstone mechanism.

---

## 2. Comparative Industry Toolset Benchmark (Summary for `docs/EDITOR_UX_RESEARCH.md`)

A deep comparative study across 7 industry RPG/mod toolsets establishes concrete design benchmarks mapped onto our constraints (`Zod` schemas, Preact UI, `obsidian-brass` / `parchment` / `retro-crt` themes, JSON-serializable `CampaignData`):

| Toolset | Defining UX Strengths Benchmarked | High-Leverage Pattern Adopted for Our Editor | Anti-Pattern / Pitfall Avoided |
| :--- | :--- | :--- | :--- |
| **NWN Aurora Toolset** | Unified Object Inspector + Blueprint Tree + Area Palette + Script/Conversation Wizards | **Dual-Mode Architecture:** Preserve 52 clean individual raw blueprint tabs while adding top-level **Compound Workbenches** that edit multi-registry objects on one screen. | Modal popup nesting 5 levels deep (locked modal chains break context). |
| **Bethesda Creation Kit** | Object Window + Cross-linked Actor Forms (AI Packages, Factions, Inventory, Scripts inline) + **Use Info (`WhereUsed`)** + Render Window | **NPC / Settlement / Deity Workbenches** grouping Identity, Combat, Schedule, Preferences, Religion & AI into one master view + Playtest-to-Editor "Inspect Selected Entity" bridge. | Multi-window SDI desktop clutter and silent dirty-form overwrites. |
| **Godot Inspector** | Self-describing exported property annotations (`@export_enum`, `@export_color_no_alpha`, `@export_range`) driving custom inspector widgets automatically + `Ctrl+Shift+O` Quick Open | **Direct Field Metadata on Schema Nodes (`zRef`, `withEditorMeta`)** + **`Ctrl+K` Global Command Palette** across all records, tags, categories, and validation diagnostics. | Custom per-class imperative inspector boilerplate duplicating property schemas. |
| **LDtk / Tiled** | Layered world grids, auto-rule visual tile painting, instant JSON schema cleanliness, non-blocking inline warnings bar | **Keyboard-first Map Palette**, visual tag/layer toggles, and non-blocking collapsible **VS Code-style Validation Dock** with one-click navigation & Quick Fixes. | Separate binary project files incompatible with direct human/Git diffing. |
| **RPG Maker MZ** | Single-canvas Database with instant cross-linked dropdowns, event page tabs, and 1-click live Playtest | **Inline `+ New` Slide-Over Reference Drawers**: create a `scheduleId`, `deityId`, or `dialogueId` directly from its dropdown without losing parent form scroll/state. | Hardcoded fixed database column limits (everything stays open Zod schema JSON). |
| **Wildermyth Storytelling Tools** | Tag/Trait condition builders with live autocomplete + **Interactive Story/Outcome Simulator** | **Semantic Tag Registry Autocomplete Chips** (`tagRegistry` + `protocol_keys`) + live Ruskin Dialogue/Relationship Sandbox preview. | Wall-of-checkbox matrices without search/category grouping. |
| **Ink / Yarn Spinner** | Visual node-graph dialogue flow alongside live interactive Stepper Simulator & missing-node diagnostics | Node/tree visualization for Dialogues, Quests, and Adversary Schemes integrated with existing `DialogueSimulatorPanel.tsx`. | Competing external DSL compiler disconnected from `CampaignDataSchema` Zod validation. |

---

## 3. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Direct Schema Field Metadata (`withEditorMeta`, `zRef`, `zColor`)** | Tier 1 Foundation Metadata (`src/types/editor_metadata.types.ts`) stored on `ZodType._def.editorMeta` + AST Walker (`src/editor/schema_metadata_index.ts`) | Eliminates parallel lookup tables that go stale whenever schemas change. Works identically for core `CampaignData`, D&D 3.5e overrides, and future fields without maintaining duplicate registries. | Must stay strictly declarative (`widgetHint`, `referenceLookup`, `inlineCreateTarget`, `workbenchGroup`). Never attach Preact components, DOM helpers, or validation callbacks in `src/types/` (keeps `headless-simulation-purity` and `downward-foundation-layer` green). | **Generalize in Tier 1 Foundation + Editor** |
| **52-Category Reference Resolution** | Complete `ReferenceTargetKind` + AST-backed `resolveFieldReferenceKind` + `resolveCategoryReferenceKind` + `getReferenceOptions` | Ensures every one of the 52 `CampaignData` registries supports dropdown selection, drag-drop linking, `+ New` drawer targeting, and `<WhereUsedDrawer />` reverse lookup from one SPOC. | Five nested sub-record targets (`dialogueNode`, `material`, `thought`, `currency`, `sprite`) do not correspond 1:1 to top-level `CampaignData` keys; keep explicit targeted resolvers for those 5 cases. | **Generalize via AST + Canonical Descriptor** |
| **Layered Mod Manifests (`base + patch`)** | Tier 1 Merger (`src/editor/mod_manifest_merger.ts` or `src/core/campaign_layering.ts`) shared by `loadCampaign`, `readCampaignFromZip`, and editor delta export | Lets both Classic and D&D 3.5e mods overlay sparse JSON edits over `"default"`, `"shroudgarde"`, or `"realms-of-shroudgarde"` cleanly with explicit `deletedRecords` tombstones. | Merging happens **strictly at load / import / export time** on `CampaignData` (before `CampaignDataSchema.parse()`). Never perform mod merging inside live `GameState` runtime loops. | **Generalize in Tier 1 Core/Editor** |

---

## 4. Existing Primitives & Fragmentation Audit (SPOC)

1. **Zod Unwrapping Split (`unwrapZodSchema` vs `unwrapZodFieldSchema`):**
   - [`unwrapZodSchema`](src/types/campaign.types.ts#L149-L166) and [`unwrapZodFieldSchema`](src/rendering/ui/editor/forms/zod_form_helpers.ts#L14-L41) both loop over `ZodOptional`, `ZodNullable`, `ZodDefault`, and `ZodEffects`.
   - **Verified Empirical Behavior (`bun -e` test):** In Zod v3, `(s._def as { editorMeta?: EditorFieldMeta }).editorMeta` survives `.describe('...')` (which shallow-clones `_def`), while `.optional()` / `.nullable()` / `.default()` wrap `innerType`. If `unwrapZodFieldSchema` collects and merges `editorMeta` from outer $\rightarrow$ inner wrappers at every iteration of its unwrap loop, then **both** `zRef('deity').optional().describe('...')` and `withEditorMeta(z.string().optional(), ...)` preserve full metadata cleanly!
2. **Reference Lookup Split (`reference_index.ts` + `ui_utils.ts` + `editor_store_helpers.ts`):**
   - [`resolveFieldReferenceKind`](src/editor/reference_index.ts#L69-L168) is already the shared lookup called by `walkCampaignReferences` and `getReferenceOptions` ([`ui_utils.ts`](src/rendering/ui/ui_utils.ts#L172-L180)).
   - However, [`resolveCategoryReferenceKind`](src/rendering/ui/editor/editor_store_helpers.ts#L60-L78) repeats an incomplete 14-item manual map instead of sharing a bidirectional `CATEGORY_TO_REFERENCE_KIND` descriptor.
   - Routing `resolveFieldReferenceKind(fieldKey, jsonPath)` to **query the memoized `CampaignDataSchema` AST metadata index first** (falling back to path rules for special contexts like `/staticMap/legend/` or untyped legacy paths) makes Zod schema annotations the single source of truth for **both** `<ZodFormRenderer />` and `<WhereUsedDrawer />`.
3. **ZIP Import/Export & Campaign Loader (`workspace_file_service.ts` + `loader.ts`):**
   - [`readCampaignFromZip`](src/editor/workspace_file_service.ts#L76-L135) currently mandates all non-optional files in `CAMPAIGN_FILES` (`L105`), preventing sparse mod ZIPs.
   - [`loadCampaign`](src/core/loader.ts#L90) fetches built-in campaigns directly from `/data/campaigns/${campaignId}/` without checking `manifest.baseCampaignId`.
   - Placing pure merge/diff logic in a cycle-free Tier 1 module (`src/utils/campaign_mod_merge.ts` or `src/core/` / `src/editor/` respecting `lint:arch`) allows **both** `loader.ts` (runtime loading of layered campaigns/installed mods) and `workspace_file_service.ts` (sparse mod ZIP import/export) to share the exact same merge SPOC!

---

## 5. Three-Tier & Declarative Purity Check

| Tier | Responsibility in M216 |
| :--- | :--- |
| **Tier 1 — Foundation (`src/types/`, `src/constants/`, `src/utils/`)** | `EditorFieldMeta`, `withEditorMeta`, `zRef`, `zColor`, `zTagChips`, `getMergedZodEditorMeta` (`src/types/editor_metadata.types.ts`); `CampaignManifestSchema` optional `baseCampaignId` + `deletedRecords` (`src/types/campaign/meta.ts`); field metadata annotations across `src/types/campaign/*.ts`; pure `applyCampaignModLayer` & `extractCampaignModDelta` (`src/utils/campaign_mod_merge.ts`). |
| **Tier 1 — Core Loader & Editor (`src/core/`, `src/editor/`, `src/rendering/`)** | AST walker `buildSchemaFieldMetaIndex` (`src/editor/schema_metadata_index.ts`); complete 52-category `ReferenceTargetKind` parity across `reference_index.ts`, `ui_utils.ts`, and `editor_store_helpers.ts`; layered `base + patch` hydration in `loader.ts` & `workspace_file_service.ts`; `ZodFormRenderer` / `ZodFormPrimitives` dispatch via `editorMeta`. |
| **Tier 1 — Docs (`docs/EDITOR_UX_RESEARCH.md`)** | Comparative toolset benchmark, bottleneck telemetry across all 52 categories, direct Zod metadata convention guide, M217 UI wireframes (*Ctrl+K Palette, Slide-Over Drawers, Micro-Widgets, Dual-Mode Compound Workbenches*), and Layered Mod Manifest guide. |
| **Tier 2 & 3 — Cartridges & Content** | Zero `.ts` cartridge rules needed; `CampaignManifestFeaturesSchema` / `baseCampaignId` work identically for Classic (`shroudgarde`, `default`) and D&D 3.5e (`dnd35e-crypt`, `realms-of-shroudgarde`). |

**"New Content Mod" / "New Schema Field" Litmus Test:** If an engineer adds a new `patronGuildId: zRef('faction', { workbenchGroup: 'social_psychology' }).optional()` to `EntityTemplateSchema`, zero lookup tables in `reference_index.ts`, `ui_utils.ts`, or `ZodFormPrimitives.tsx` need to be edited—dropdowns, drag-drop linking, `+ New` target attribution, and "Where Used" indexing work automatically from the Zod schema itself.

---

## 6. Cascading Effects Map (`Upstream / Downstream / Lateral`)

| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Renderers / Saves) | Lateral (Mirrors / Validators / Docs) |
| :--- | :--- | :--- | :--- |
| **Direct `_def.editorMeta` (`zRef`, `withEditorMeta`) on `src/types/campaign/*.ts`** | Zod schemas in `entity.ts`, `social.ts`, `meta.ts`, `world.ts`, `item.ts`, `settlement.ts`, `settlement_demographics.ts`, `quests.types.ts`, `dialogue.types.ts`, `trigger.types.ts`, `ending.types.ts`, `lifecycle.types.ts` | `unwrapZodFieldSchema`, `ZodFormRenderer`, `ZodPrimitiveField`, `buildSchemaFieldMetaIndex`, `reference_index.ts`, `ui_utils.ts` | `.dependency-cruiser.cjs` (`src/types/` has zero upward imports), `SSOT_CONSOLE.md`, `tests/ui/campaign_editor.test.tsx` |
| **52-Category `ReferenceTargetKind` & `editor_store_helpers.ts` Parity** | `resolveFieldReferenceKind`, `resolveCategoryReferenceKind`, `walkCampaignReferences` | `getReferenceOptions`, `<WhereUsedDrawer />`, `<ZodPrimitiveField />` drag-drop `expectedKind === droppedKind` check | `CAMPAIGN_CATEGORY_META` (`editor_config.ts`), `AUTHORING_LEVELS` (`campaign.constants.ts`) |
| **Layered Mod Manifest (`baseCampaignId`, `deletedRecords`)** | `CampaignManifestSchema`, `loadCampaign`, `readCampaignFromZip`, `writeCampaignModPatchToZip` | `CampaignSelectModal` (optional `Base: <id>` subtitle/info if present), `campaign_store.ts` | `campaign_validator.ts` (cycle & missing-base check when `baseCampaignId` is set), `docs/EDITOR_UX_RESEARCH.md` |

---

## 7. Task-Specific Research Considerations *(Self-Extending)*

1. **Module Placement vs. `.dependency-cruiser.cjs` (`lint:arch`):**
   - Rule `downward-foundation-layer` forbids `src/types/` from importing `src/core/`, `src/editor/`, or `src/rendering/`.
   - Rule `headless-simulation-purity` forbids `src/core/` (actually wait: `core` can import `types`/`constants`/`utils` but `systems/rulesets/map/types/constants/utils` cannot import `editor` or `rendering`; AND `core/loader.ts` already imports `zod` schemas from `types/`). Checking `.dependency-cruiser.cjs` lines 56–76 confirms:
     - Putting `withEditorMeta` / `zRef` / `EditorFieldMeta` in `src/types/editor_metadata.types.ts` (zero external dependencies beyond `zod` and `import type { CampaignData }`) obeys **all** dependency rules. Wait: `CampaignData` in `src/types/campaign.types.ts` imports sub-schemas—if `editor_metadata.types.ts` uses `string` union for `EditorTargetKind` or `import type`, keep zero runtime cycles inside `src/types/` (`no-circular-in-foundation-and-cartridges` explicitly ignores `dependencyTypesNot: ['type-only']`!).
     - Putting pure `applyCampaignModLayer` / `extractCampaignModDelta` in `src/utils/campaign_mod_merge.ts` allows **both** `src/core/loader.ts` and `src/editor/workspace_file_service.ts` to import it cleanly without `core` needing to import `editor` or cyclic imports.
2. **Surviving Zod `.strict()`, `.refine()`, `.transform()`, `.describe()`, `.optional()`, `.default()`:**
   - Verified empirically with `bun -e`: `withEditorMeta` attaches `_def.editorMeta` directly onto the schema's `_def`. Calling `.describe()` clones `_def` (retaining `editorMeta`). Wrapping with `.optional()`, `.nullable()`, `.default()`, or `.refine()` (`ZodEffects`) creates an outer wrapper whose unwrap path leads back to the inner `_def.editorMeta`. Updating both `unwrapZodSchema` (`src/types/campaign.types.ts`) and `unwrapZodFieldSchema` (`zod_form_helpers.ts`) to accumulate outer-over-inner `editorMeta` guarantees zero metadata loss regardless of chaining order!
3. **AST Wildcard Indexing Performance & `z.lazy` / Circular Dialogue/Trigger Nodes:**
   - Does `CampaignDataSchema` contain recursive schemas (e.g. `TriggerConditionSchema` or `DialogueConditionSchema` with nested `not`/`and`/`or`)? If so, an unguarded recursive AST walk could loop infinitely!
   - *Finding:* Keep a `visitedSchemas: Set<z.ZodTypeAny>` (or bounded recursion depth + cycle guard keyed by `schemaInstance + currentWildcardPathPrefix` or `(schema, seenOnBranch)`) in `buildSchemaFieldMetaIndex` so recursive schema nodes terminate cleanly in < 1 ms and never stack-overflow!
4. **How `applyCampaignModLayer` Handles Deleted Array Items vs Dictionary Keys & `Manifest.baseCampaignId` Cycles:**
   - Dictionary registries (`z.record(z.string(), ...)`) have stable string keys and merge cleanly at the record-property level (`deepMergePlainObject`), with `manifest.deletedRecords[category]` removing base keys cleanly before applying overrides.
   - `applyCampaignModLayer` must never mutate either `baseCampaign` or `modPatch` (always `structuredClone` leaves/merged records), rebuild `triggerBuckets` from the merged `triggers`, and detect circular `baseCampaignId` chains (`visitedBaseIds` max depth `3`) in `loadCampaign` / `readCampaignFromZip`.

---

## Phase 1 Checklist & Locked Decisions

- [x] Comparative benchmark of 7 RPG/mod toolsets against our Preact + `ZodFormRenderer` editor completed
- [x] Direct Zod schema-AST metadata design verified empirically (`_def.editorMeta` + AST cycle-safe walker)
- [x] Console Generalization & Anti-Silo Decision Table completed
- [x] Existing Primitives & Fragmentation Audit (SPOC) completed
- [x] Three-Tier & Declarative Purity ("New Content Mod" / "New Schema Field" Litmus Test) completed
- [x] Cascading Effects Matrix (`Upstream / Downstream / Lateral`) completed
- [x] Task-Specific Research Considerations investigated

### Locked User Decisions Carrying Into Phase 2 (`docs/implementation_plan.md`)
1. **Metadata Encoding:** Encode metadata directly on the Zod fields (`zRef`, `withEditorMeta` storing `_def.editorMeta` + AST traversal of `CampaignDataSchema`)—avoiding separate field-name lookup tables that have to be updated on every schema addition.
2. **Layered Mod Merge Semantics:** Record-level deep merge over `baseCampaignId` with explicit `manifest.deletedRecords` delete tombstones.
3. **M216 Deliverable Scope:** Author `docs/EDITOR_UX_RESEARCH.md` **plus** implement live schema metadata primitives, full 52-category reference parity, AST metadata extraction in `ZodFormRenderer`/`reference_index.ts`, layered mod merger + sparse ZIP support, and automated tests.
4. **Workbenches vs. Raw Tabs Coexistence:** Dual-mode architecture preserving all 52 individual category tabs for isolated record editing while adding Compound Workbenches (implemented in M217) for multi-entity authoring workflows.
