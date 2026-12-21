# Phase 2 Implementation Plan — Milestone 226: Schema-Driven Cartridge Editor IoC, Auto-Typed `rulesetData` Forms & Self-Updating Workbenches

**Milestone:** M226 (Phase 63)
**Status:** Phase 2 Plan — Pending Explicit User Approval
**Based On:** `docs/research_notes.md`

---

## 1. Re-Evaluated Generalizations Against Concrete Design

| Primitive / Extension | Concrete Code-Level Re-Evaluation | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| `RulesetContract` editor hooks (`getRulesetDataSchemas?`, `getReferenceOptions?`, `createBlankSlateSeed?`) in `src/types/ruleset.types.ts` | Still the cleanest IoC boundary: all 3 hooks are optional (zero breakage for minimal/mock cartridges), live in Tier-1 `src/types/`, and use Zod types + `CampaignData` already in `src/types/`. | Any Cartridge may optionally return `{ entity?, item?, rulesetOptions? }` Zod schemas, custom reference options for `(doc, kind)`, and a `RulesetBlankSlateSeed`. Console falls back gracefully when omitted. | Cartridges never render UI here (that stays in `ICartridgeUIAdapter`) and never mutate `CampaignData` directly. |
| `src/editor/ruleset_editor_bridge.ts` (New Tier-1 Editor SPOC) | Confirmed necessary: centralizing `resolveCartridgeSchemaForPath`, `getCampaignSchemaMetaIndexForRuleset`, `resolveSystemContentReferenceOptions`, and `resolveEffectiveReferenceOptions` prevents duplicating `getRuleset(doc.manifest?.rulesetId)` calls across `ZodFormRenderer`, `EditorWorkspace`, `ui_utils`, `reference_index`, and `campaign_link_auditor`. | Single entry point for Editor & UI tooling to query Cartridge schemas, cached AST metadata indexes, and merged reference options (core + `systemContent` auto-index + cartridge hook). | Never imported by `src/systems/`, `src/rulesets/`, `src/core/`, or `src/types/` (strictly `src/editor/` + `src/rendering/ui/`). Never executes uncached `.parse()` in hot loops. |
| Split `CoreEditorReferenceKind` vs `EditorReferenceKind` in `src/types/editor_metadata.types.ts` | Confirmed: keeping `CoreEditorReferenceKind` exhaustive preserves TypeScript `assertNever` safety on all 73 Console collections inside `ui_utils.ts`, while `CartridgeEditorReferenceKind` allows `zRef('spell')`, `zRef('feat')`, `zRef('race')`, `zRef('class')`, `zRef('domain')`, `zRef('maneuver')`, `zRef('psionicPower')`, `zRef('soulmeld')`, plus any future `systemContent` registry key. | Core Tier-1 registries use `CoreEditorReferenceKind` (compile-time exhaustive); Tier-2/Tier-3 `systemContent` references use `EditorReferenceKind` resolved dynamically via `ruleset_editor_bridge.ts`. | Do NOT add D&D 3.5e-specific switch cases to `ui_utils.ts` or register read-only `systemContent` kinds in `EDITOR_REFERENCE_TO_CATEGORY`. |
| `<WorkbenchRulesetDefaultBanner />` & `<WorkbenchAdditionalFieldsCard />` in `src/rendering/ui/editor/workbenches/WorkbenchShell.tsx` | Confirmed: eliminates copy-pasted `"Override in Campaign"` banners between `DeityLawWorkbench` and `SettlementWorkbench`, and guarantees zero silent field drift across all 3 Compound Workbenches. | `<WorkbenchAdditionalFieldsCard />` accepts `(controller, shape, record, basePath, curatedKeys, hiddenKeys, workbenchGroup?, errors?)`, computes `remainingKeys` sorted with `workbenchGroup`-matching fields first, and renders them in a collapsible `<details>` card via `<ZodFormRenderer />`. | Does not replace curated workbench layout cards or custom visual widgets (`Schedule24hStripWidget`, mid-pop cash estimators). |

---

## 2. SPOC & Reuse Table (with Step 1 Ordering & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Step 1A:** Cartridge Editor IoC types & `EditorReferenceKind` split | **Extend** `src/types/ruleset.types.ts` & `src/types/editor_metadata.types.ts` | `classic_ruleset.ts`, `dnd35e_ruleset.ts`, `ruleset_editor_bridge.ts`, `ui_utils.ts`, `dnd35e/types/system/*` | Prevents ad-hoc `rulesetId === 'dnd35e'` checks and hardcoded cartridge switch arms. |
| **Step 1B:** Dynamic Cartridge schema, cached AST index & reference option resolution | **Create** `src/editor/ruleset_editor_bridge.ts` | `ui_utils.ts`, `ZodFormRenderer.tsx`, `EditorWorkspace.tsx`, `reference_index.ts`, `campaign_link_auditor.ts`, `default_record_builder.ts` | **Old-Brain Eviction:** Evicts manual `case 'archetype'`/`case 'skill'` switches in `ui_utils.ts` and hardcoded `effId.startsWith('spell:')` check in `campaign_link_auditor.ts`. |
| **Step 1C:** `z.ZodLazy` + `isNullable` unwrapping & cycle-safe default builder | **Extend** `src/rendering/ui/editor/forms/zod_form_helpers.ts`, `ZodFormPrimitives.tsx`, `src/editor/default_record_builder.ts` | `ZodFormRenderer.tsx`, `ZodPrimitiveField`, `ZodObjectField`, `SettlementWorkbench.tsx` | Prevents `ZodLazy` (`DnD35ModifierTagConditionSchema`) from falling back to raw JSON or infinite-looping, and prevents clearing `maxDexBonus` / nonability scores from emitting invalid `undefined`. |
| **Step 1D:** Shared Workbench override banner & auto-fallback field card | **Extend** `src/rendering/ui/editor/workbenches/WorkbenchShell.tsx` | `SettlementWorkbench.tsx`, `DeityLawWorkbench.tsx`, `NpcWorkbench.tsx` | **Old-Brain Eviction:** Evicts duplicated inline `"Override in Campaign"` block in `DeityLawWorkbench.tsx` and prevents future schema fields from vanishing from workbenches. |
| **Step 2:** Blank-slate campaign seeding | **Extend** `src/editor/blank_slate_campaign.ts` + `classic_ruleset.ts` + `dnd35e_ruleset.ts` | `NewCampaignModal.tsx`, `campaign_editor.ts`, tests | **Old-Brain Eviction:** Completely removes `import { DND35E_DEFAULT_FRIENDLY_FIRE_POLICY }` and `const isDnD = rulesetId === 'dnd35e'` from `blank_slate_campaign.ts`. |
| **Step 3:** D&D 3.5e typed `rulesetData`, `item`, & `rulesetOptions` schemas | **Create** `src/rulesets/dnd35e/types/system/entity_ruleset_data.types.ts`; **Extend** `item_system.types.ts`, `base_system.types.ts`, `dnd35e_ruleset.ts`, `src/types/campaign/social.ts` | `dnd35eRulesetContract.getRulesetDataSchemas()`, `dnd35eRulesetContract.getReferenceOptions()`, `ZodFormRenderer`, `buildReferenceIndex` | Reuses existing `RawAbilityScoresSchema`, `SizeCategorySchema`, `DnD35DamageReductionSchema`, `NaturalWeaponDescriptorSchema`, `DnD35SensoryProfileSchema`, `DnD35MovementModesSchema` — zero duplicate schema definitions. |
| **Step 4:** Merged ruleset defaults & expanded curated sections in Workbenches | **Reuse** `resolveMergedDemographicProfilesForCampaign` & `resolveMergedSettlementCategoriesForCampaign` (`src/systems/macro/settlement_registry.ts`); **Extend** `SettlementWorkbench.tsx`, `DeityLawWorkbench.tsx`, `NpcWorkbench.tsx` | `EditorWorkspace.tsx` workbench view routing | Eliminates empty D&D 3.5e `SettlementWorkbench` lists and exposes `rules.macroWorld`, full canonical `DeityDefinitionSchema` fields, and full `EntityTemplateSchema` cards. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Populating dropdowns for D&D 3.5e `spell`, `feat`, `race`, `class`, `domain`, `maneuver`, `psionicPower`, `soulmeld` | Adding 8+ manual `case` branches inside `src/rendering/ui/ui_utils.ts` | `zRef('spell')` / `zRefArray('feat')` on Cartridge Zod schemas + generic `doc.systemContent` dictionary auto-indexer in `ruleset_editor_bridge.ts` | **YES** — any new dictionary in `doc.systemContent` auto-resolves without editing Tier-1 `.ts` files. |
| Offering & validating `spell:<id>` in item effect dropdowns | Hardcoding `if (rulesetId === 'dnd35e') ...` inside `ui_utils.ts` and `campaign_link_auditor.ts` | `dnd35eRulesetContract.getReferenceOptions(doc, 'effect')` returns `spell:<id>` entries; both `ui_utils.ts` and `campaign_link_auditor.ts` query `resolveEffectiveReferenceOptions(doc, 'effect')` | **YES** — any cartridge can contribute prefixed or composite reference options declaratively. |
| Rendering typed forms for `entity.rulesetData`, `rules.rulesetOptions`, and D&D 3.5e item fields | Writing bespoke `DnD35EntityForm.tsx` / `DnD35ItemForm.tsx` React components | `dnd35eRulesetContract.getRulesetDataSchemas()` returns annotated Zod schemas rendered generically by `<ZodFormRenderer />` | **YES** — adding a field to a Cartridge Zod schema auto-renders it in the editor with zero UI code edits. |
| Surfacing new fields in Compound Workbenches | Manually updating `IDENTITY_FIELDS` arrays every milestone | `<WorkbenchAdditionalFieldsCard />` introspects `Object.keys(schema.shape)` minus curated/hidden keys and sorts `workbenchGroup`-matching fields first | **YES** — new schema fields automatically appear in their workbench immediately. |
| `DeityLawWorkbench` divine boons & wrath fields | Inventing non-existent `favorThresholds` / `blessingStatusId` keys | Curate real canonical `DeityDefinitionSchema` fields (`allowedAlignments`, `domains` via `zRefArray('domain')`, `oneStepAlignmentRule`, `homePlane`, `favorTierBoons`, `altarTakeover`, `prayerInterventions`, `apostasyWrath`, `whisperSnippets`) | **YES** — 100% canonical schema parity, zero alias drift. |

---

## 4. Concrete Step-by-Step Implementation Specification & Integration Snippets

### Step 1A — Extend Tier-1 Contracts & Metadata Types
1. **`src/types/editor_metadata.types.ts`:**
   - Rename current 73-member union to `CoreEditorReferenceKind` (exported) and define:
     ```ts
     /** Open Cartridge / `systemContent` reference kind (e.g. `'spell'`, `'feat'`, `'race'`, `'class'`, `'domain'`, `'maneuver'`, `'psionicPower'`, `'soulmeld'`). */
     export type CartridgeEditorReferenceKind = string & {};

     /** Canonical foreign-key reference target kind recognized across Console & Cartridge schemas. */
     export type EditorReferenceKind = CoreEditorReferenceKind | CartridgeEditorReferenceKind;
     ```
   - Export a runtime `CORE_EDITOR_REFERENCE_KINDS: ReadonlySet<string>` (or `isCoreEditorReferenceKind(kind: string): kind is CoreEditorReferenceKind`) so `ui_utils.ts` routes core kinds through its exhaustive `switch` (`assertNever`) and delegates non-core kinds cleanly to `ruleset_editor_bridge.ts`.
   - Keep `CATEGORY_TO_EDITOR_REFERENCE` typed as `Readonly<Record<string, CoreEditorReferenceKind>>` and `EDITOR_REFERENCE_TO_CATEGORY` typed as `Readonly<Partial<Record<string, string>>>` so indexing by any `EditorReferenceKind` works safely without type casts.

2. **`src/types/ruleset.types.ts`:**
   - Add pure Tier-1 interfaces & optional `RulesetContract` hooks:
     ```ts
     /** Optional Cartridge-supplied Zod schemas overlaid by the Campaign Editor & Reference Indexer. */
     export interface RulesetEditorSchemas {
       /** Schema substituted for `/entities/<id>/rulesetData` (typically partial + `.passthrough()`). */
       readonly entity?: z.ZodTypeAny | undefined;
       /** Schema substituted for `/items/<id>` (extending `ItemDefinitionSchema` with Cartridge item stats). */
       readonly item?: z.ZodTypeAny | undefined;
       /** Schema substituted for `/rules/rulesetOptions`. */
       readonly rulesetOptions?: z.ZodTypeAny | undefined;
     }

     /** Optional Cartridge-supplied starter seed consumed by `createBlankSlateCampaign()`. */
     export interface RulesetBlankSlateSeed {
       readonly defaultCampaignId: string;
       readonly defaultCampaignName: string;
       readonly defaultDescription: string;
       readonly playerOverrides: Partial<EntityTemplate>;
       readonly starterEntities: Readonly<Record<string, EntityTemplate>>;
       readonly starterSpawnWeights: Readonly<Record<string, number>>;
       readonly friendlyFirePolicy?: FriendlyFirePolicy | undefined;
       readonly rulesetOptions?: Readonly<Record<string, unknown>> | undefined;
     }
     ```
   - Add optional methods on `RulesetContract`:
     ```ts
     /** Optional Cartridge Zod schemas overlaid onto `rulesetData`, `items`, and `rulesetOptions` in the Campaign Editor. */
     getRulesetDataSchemas?(): RulesetEditorSchemas;
     /** Optional Cartridge reference lookup provider for `systemContent` or prefixed refs (e.g. `spell:<id>` for `'effect'`). */
     getReferenceOptions?(doc: CampaignData, kind: EditorReferenceKind): ReadonlyArray<string> | null;
     /** Optional Cartridge starter seed for `createBlankSlateCampaign()`. */
     createBlankSlateSeed?(): RulesetBlankSlateSeed;
     ```

### Step 1B — Create Canonical Editor Bridge SPOC (`src/editor/ruleset_editor_bridge.ts`)
- Pure Tier-1 Editor module importing `getRuleset` from `../rulesets/registry.ts` (zero concrete cartridge imports; compliant with `.dependency-cruiser.cjs`):
  1. **`getRulesetEditorSchemas(rulesetId: string | undefined): RulesetEditorSchemas | undefined`** — safely calls `getRuleset(rulesetId).getRulesetDataSchemas?.()` with fallback to `undefined` if unknown rulesetId.
  2. **`resolveCartridgeSchemaForPath(basePath: string, fallbackSchema: z.ZodTypeAny, rulesetId: string | undefined): z.ZodTypeAny`**:
     - Matches `/entities/<id>/rulesetData` → returns `schemas.entity ?? fallbackSchema`
     - Matches `/rules/rulesetOptions` → returns `schemas.rulesetOptions ?? fallbackSchema`
     - Matches `/items/<id>` (root item object) → returns `schemas.item ?? fallbackSchema`
     - Matches `/items/<id>/<field>` (when `schemas.item` is a `z.ZodObject` and `<field>` exists in `schemas.item.shape`) → returns `schemas.item.shape[field] ?? fallbackSchema`
     - Otherwise returns `fallbackSchema`.
  3. **`getCampaignSchemaMetaIndexForRuleset(rulesetId: string | undefined): SchemaMetadataIndex`**:
     - Cached in a module-level `Map<string, SchemaMetadataIndex>` (keyed by `rulesetId ?? '__core__'`).
     - If the ruleset provides `entity`, `item`, or `rulesetOptions` schemas, constructs an overlaid `z.ZodObject` view (extending `CampaignDataSchema` with `entities: z.record(EntityTemplateSchema.extend({ rulesetData: schemas.entity.optional() }))`, `items: z.record(schemas.item)`, `rules: RulesConfigSchema.extend({ rulesetOptions: schemas.rulesetOptions.optional() })` — ONLY for AST metadata indexing via `buildSchemaFieldMetaIndex`, never mutating `CampaignDataSchema`!) and caches the resulting `SchemaMetadataIndex`!
     - Because `buildSchemaFieldMetaIndex` runs ONCE per `rulesetId` and caches the trie, there is ZERO per-render or per-turn overhead.
  4. **`resolveSystemContentDictionaryKeys(doc: CampaignData, kind: string): ReadonlyArray<string> | null`**:
     - Inspects `doc.systemContent` dynamically (zero hardcoded dictionary names!):
       - Checks exact match (`systemContent[kind]`), plural `+s` (`spell` → `spells`, `feat` → `feats`, `race` → `races`, `domain` → `domains`, `maneuver` → `maneuvers`, `psionicPower` → `psionicPowers`, `soulmeld` → `soulmelds`, `archetype` → `archetypes`, `skill` → `skills`, `template` → `templates`, `creatureType` → `creatureTypes`, `subtype` → `subtypes`, `itemEnhancement` → `itemEnhancements`), `+es` (`class` → `classes`), and `y` → `ies` (`shadowMystery` → `shadowMysteries`), plus normalized case-insensitive singular/plural fallback over `Object.keys(doc.systemContent)`.
       - If the matched value is a plain record object (or array of `{ id: string }`), returns its sorted IDs!
  5. **`resolveCartridgeReferenceOptions(doc: CampaignData, kind: EditorReferenceKind): ReadonlyArray<string> | null`**:
     - Calls `getRuleset(doc.manifest?.rulesetId).getReferenceOptions?.(doc, kind)` AND `resolveSystemContentDictionaryKeys(doc, kind)`, deduplicating and sorting results cleanly.
- **Wire SPOC consumers:**
  - `src/rendering/ui/ui_utils.ts`:
    - `resolveOptionsByKind(kind, doc)`:
      - If `isCoreEditorReferenceKind(kind)`: resolve via exhaustive `switch (kind)` (removing manual `doc.systemContent` pokes from `'archetype'` & `'skill'` — instead delegating `'archetype'` & `'skill'` to `resolveCartridgeReferenceOptions(doc, kind)`!), and for core kinds like `'effect'`, merge any extra options returned by `getRuleset(doc.manifest?.rulesetId).getReferenceOptions?.(doc, kind)` (deduplicated + sorted).
      - Else (non-core Cartridge kind like `'spell'`, `'feat'`, `'race'`, `'class'`, `'domain'`, `'maneuver'`, `'psionicPower'`, `'soulmeld'`): return `resolveCartridgeReferenceOptions(doc, kind) ?? []`.
  - `src/editor/campaign_link_auditor.ts`:
    - Replace hardcoded `isValidItemEffectRef` `spell:` prefix check with a `Set<string>` built once per audit from `Object.keys(data.effects)` merged with `resolveCartridgeReferenceOptions(data, 'effect')`.
  - `src/editor/reference_index.ts`:
    - `buildReferenceIndex(doc)` passes `getCampaignSchemaMetaIndexForRuleset(doc.manifest?.rulesetId)` instead of bare `getCampaignSchemaMetaIndex()`, so `WhereUsedDrawer` automatically indexes references inside D&D 3.5e `rulesetData`, `items`, and `rulesetOptions`!
    - `resolveFieldReferenceKind(fieldName, fullPath, doc)` also uses `getCampaignSchemaMetaIndexForRuleset(doc?.manifest?.rulesetId)`.

### Step 1C — Form Renderer `ZodLazy`, `isNullable`, and Cartridge Schema Wiring
1. **`src/rendering/ui/editor/forms/zod_form_helpers.ts`:**
   - Extend `UnwrappedZodSchema` with `readonly isNullable: boolean` (true when a `ZodNullable` wrapper was unwrapped without an outer `ZodOptional`, so clearing sets `null` instead of deleting the key).
   - Unwrap `z.ZodLazy` inside `unwrapZodFieldSchema` (with a `seen = new Set<z.ZodTypeAny>()` safety guard so self-referential schemas never spin).
2. **`src/editor/default_record_builder.ts`:**
   - Handle `z.ZodLazy` inside `buildDefaultValueForZodSchema` with a `depth` guard (`maxDepth = 4`) so recursive `DnD35ModifierTagConditionSchema` produces `{}` instead of stack overflow.
3. **`src/rendering/ui/editor/forms/ZodFormRenderer.tsx` & `ZodFormPrimitives.tsx` & `EditorWorkspace.tsx`:**
   - In `ZodFormRenderer.tsx`:
     - Substitute `const effectiveSchema = resolveCartridgeSchemaForPath(basePath, schema, doc.manifest?.rulesetId);` BEFORE `unwrapZodFieldSchema`.
     - Resolve AST meta via `getCampaignSchemaMetaIndexForRuleset(doc.manifest?.rulesetId)`.
     - Pass `isNullable` to `ZodPrimitiveField` (and `ZodObjectField` / `ZodArrayField` when needed) so clicking `✕` on a required nullable field (`RawAbilityScoresSchema.con`, `maxDexBonus`) dispatches `{ op: 'add', path: basePath, value: null }` rather than `{ op: 'remove', path: basePath }`.
     - Add recursion depth guard (`depth?: number`, max `8`) on `<ZodFormRenderer />` so deeply nested `anyOf`/`allOf` recursive `DnD35ModifierTagCondition` structures safely show a compact fallback notice rather than infinite rendering.
   - In `EditorWorkspace.tsx`:
     - When resolving `itemSchema` for `activeCategory === 'items'`, pass `resolveCartridgeSchemaForPath(\`/items/\${activeItemId}\`, baseItemSchema, doc.manifest?.rulesetId)` so top-level D&D 3.5e item fields (`weaponStats`, `armorStats`, `specialMaterial`, `magicalProperties`, `enhancements`, `effectBundle`, `socketDescriptor`, `relicGate`, `metamagicRodDescriptor`, etc.) appear directly in the Item editor!

### Step 1D — Shared Self-Updating Workbench Primitives (`WorkbenchShell.tsx`)
1. **`<WorkbenchRulesetDefaultBanner />`** in `src/rendering/ui/editor/workbenches/WorkbenchShell.tsx`:
   - Props: `{ title, rulesetId, description, summaryRows: ReadonlyArray<{ label: string; value: string }>, onOverride: () => void }`.
   - Renders the clean `"<Name> (Ruleset Default)"` card with primary `"Override in Campaign"` button, shared by both `DeityLawWorkbench` and `SettlementWorkbench`.
2. **`<WorkbenchAdditionalFieldsCard />`** in `src/rendering/ui/editor/workbenches/WorkbenchShell.tsx`:
   - Props: `{ controller, shape, record, basePath, curatedKeys: ReadonlySet<string>, hiddenKeys?: ReadonlySet<string>, workbenchGroup?: EditorWorkbenchGroup, errors?, title? }`.
   - Computes `additionalKeys = Object.keys(shape).filter(k => !curatedKeys.has(k) && !hiddenKeys.has(k))`.
   - Sorts keys whose `readMergedZodEditorMeta(shape[k])?.workbenchGroup === workbenchGroup` first (then alphabetical/schema order), counts how many are currently populated (`record[k] !== undefined`) and how many have validation errors, and renders a collapsible `<details className="ui-editor-workbench__card ui-editor-workbench__additional">` (auto-open when descendant validation errors exist!) containing `<WorkbenchFieldGroup />` for all remaining keys.
   - Returns `null` when `additionalKeys.length === 0`.

### Step 2 — Evict `rulesetId === 'dnd35e'` from `blank_slate_campaign.ts`
1. **`src/rulesets/classic/classic_ruleset.ts`:**
   - Implement `createBlankSlateSeed(): RulesetBlankSlateSeed`:
     - `defaultCampaignId: 'my-classic-campaign'`, `defaultCampaignName: 'My Classic Campaign'`, `defaultDescription: 'A brand-new Classic roguelike campaign.'`
     - `playerOverrides`: classic `equipmentSlots: ['head', 'torso', 'hand']`, `fighter: { maxHp: 30, attack: 6, defense: 2, xpReward: 0 }`
     - `starterEntities`: `{ goblin: { ... } }`, `starterSpawnWeights: { goblin: 1 }`
2. **`src/rulesets/dnd35e/dnd35e_ruleset.ts`:**
   - Implement `createBlankSlateSeed(): RulesetBlankSlateSeed`:
     - `defaultCampaignId: 'my-dnd35e-campaign'`, `defaultCampaignName: 'My D&D 3.5e Campaign'`, `defaultDescription: 'A brand-new D&D 3.5e campaign.'`
     - `playerOverrides`: `archetypeId: 'player'`, `bodyPlanId: 'humanoid_biped'`, D&D 3.5e 13-slot layout (`['head', 'neck', 'torso', 'waist', 'back', 'arm', 'arm', 'hand', 'hand', 'finger', 'finger', 'leg', 'foot']`), `fighter: { maxHp: 30, attack: 6, defense: 2, xpReward: 0 }`
     - `starterEntities`: `{ skeleton: { ..., archetypeId: 'skeleton' } }`, `starterSpawnWeights: { skeleton: 1 }`
     - `friendlyFirePolicy: DND35E_DEFAULT_FRIENDLY_FIRE_POLICY`
     - `rulesetOptions: { ...DEFAULT_DND35E_RULESET_OPTIONS }`
3. **`src/editor/blank_slate_campaign.ts`:**
   - Delete `import { DND35E_DEFAULT_FRIENDLY_FIRE_POLICY }` and `const isDnD = rulesetId === 'dnd35e'`.
   - Call `const seed = getRuleset(rulesetId).createBlankSlateSeed?.() ?? DEFAULT_CONSOLE_BLANK_SLATE_SEED;` and assemble the blank-slate `CampaignData` purely from `seed` + user options (`id`, `name`, `rulesetId`, `startingAreaId`, `mapWidth`, `mapHeight`).

### Step 3 — Annotate D&D 3.5e Schemas & Wire Cartridge Editor Hooks
1. **Create `src/rulesets/dnd35e/types/system/entity_ruleset_data.types.ts`:**
   - Define `DnD35EntityClassLevelAuthoringSchema = z.object({ classId: zRef('class'), levels: z.number().int().positive() })`.
   - Define `DnD35EntityTemplateRulesetDataSchema = z.object({ ... }).passthrough()` with all fields `.optional()`, reusing existing schemas from `base_system.types.ts` and annotating every reference with `zRef`/`zRefArray`/`zTagArray`:
     - **Authoring Shorthand:** `classLevels: z.array(DnD35EntityClassLevelAuthoringSchema).optional()`, `templates: zRefArray('template').optional()`, `targetHitDice: z.number().int().positive().optional()`
     - **Identity & Physiology:** `raceId: zRef('race').optional()`, `deityId: zRef('deity').optional()`, `alignment: DnD35AlignmentSchema.optional()`, `sizeCategory: SizeCategorySchema.optional()`, `creatureType: zRef('creatureType').optional()`, `subtypes: zRefArray('subtype').optional()`, `appliedTemplateIds: zRefArray('template').optional()`, `ageCategoryId: z.string().optional()`, `anatomyBodyPlan: zRef('anatomyBodyPlan').optional()`, `languages: zRefArray('language').optional()`
     - **Abilities & Progression:** `abilityScores: RawAbilityScoresSchema.partial().optional()`, `cr: z.number().nonnegative().optional()`, `levelAdjustment: z.number().int().nonnegative().optional()`, `naturalArmorBonus: z.number().int().nonnegative().optional()`
     - **Feats, Skills & Domains:** `feats: zRefArray('feat').optional()`, `skillRanks: z.record(z.string(), z.number().nonnegative()).optional()`, `domains: zRefArray('domain').optional()`
     - **Spells, Maneuvers, Psionics & Incarnum:** `knownSpells: z.record(z.string(), zRefArray('spell')).optional()`, `preparedSpells: z.record(z.string(), zRefArray('spell')).optional()`, `knownManeuvers: zRefArray('maneuver').optional()`, `knownStances: zRefArray('maneuver').optional()`, `readiedManeuvers: zRefArray('maneuver').optional()`, `knownPsionicPowersByClass: z.record(z.string(), zRefArray('psionicPower')).optional()`, `shapedSoulmelds: zRefArray('soulmeld').optional()`
     - **Defenses, Attacks & Senses:** `spellResistance: z.number().int().nonnegative().optional()`, `powerResistance: z.number().int().nonnegative().optional()`, `damageReduction: z.array(DnD35DamageReductionSchema).optional()`, `energyResistance: z.record(z.string(), z.number().int().nonnegative()).optional()`, `immunities: zTagArray().optional()`, `vulnerabilities: zTagArray().optional()`, `naturalWeapons: z.array(NaturalWeaponDescriptorSchema).optional()`, `senses: DnD35SensoryProfileSchema.partial().optional()`, `movementModes: DnD35MovementModesSchema.partial().optional()`
2. **Annotate `src/rulesets/dnd35e/types/system/item_system.types.ts`:**
   - `DnD35WeaponStatsSchema.proficiencyEquivalentWeaponId` → `zRef('item').optional()`
   - `DnD35WeaponStatsSchema.familiaritySubtypes` → `zRefArray('subtype').default([])`
   - `DnD35MetamagicRodDescriptorSchema.metamagicFeatId` → `zRef('feat')`
   - `DnD35RelicGateSchema.deityId` → `zRef('deity').optional()`, `requiredFeatId` → `zRef('feat').default('true_believer')`
   - `DnD35MagicalPropertiesSchema.baneCreatureType` → `zRef('creatureType').optional()`, `enhancements` → `zRefArray('itemEnhancement').default([])`, `onHitEffectIds` → `zRefArray('effect').optional()`
   - `DnD35ItemDefinitionSchema.enhancements` → `zRefArray('itemEnhancement').default([])`
3. **Annotate `src/rulesets/dnd35e/types/system/base_system.types.ts`:**
   - Add clear `.describe(...)` labels to `DnD35RulesetOptionsSchema` fields so `/rules/rulesetOptions` renders crisp human-readable labels in `ZodFormRenderer`.
4. **Annotate `src/types/campaign/social.ts`:**
   - `DeityDefinitionSchema.domains`: change `z.array(z.string().min(1)).default([])` to `zRefArray('domain', { workbenchGroup: 'deity_law_workbench' }).default([])` so Deity domain pickers automatically list all D&D 3.5e domains and track `WhereUsed` references!
5. **Wire `src/rulesets/dnd35e/dnd35e_ruleset.ts`:**
   - Implement `getRulesetDataSchemas()`: returns `{ entity: DnD35EntityTemplateRulesetDataSchema, item: DnD35ItemDefinitionSchema, rulesetOptions: DnD35RulesetOptionsSchema }`.
   - Implement `getReferenceOptions(doc, kind)`:
     - When `kind === 'effect'`: inspects `doc.systemContent?.spells` and returns `Object.keys(spells).map(id => \`spell:\${id}\`).sort()`.
     - Returns `null` for standard `systemContent` kinds (handled automatically by the generic `systemContent` auto-indexer in `ruleset_editor_bridge.ts`).

### Step 4 — Upgrade Compound Workbenches (Self-Updating + Merged Defaults)
1. **`src/rendering/ui/editor/workbenches/SettlementWorkbench.tsx`:**
   - Add 3rd mode tab: `'macroWorld'` (`Macro World & Sites`) alongside `'demographicProfiles'` and `'settlementCategories'`.
   - Use `resolveMergedDemographicProfilesForCampaign(doc)` and `resolveMergedSettlementCategoriesForCampaign(doc)` so D&D 3.5e defaults appear immediately with `[Ruleset]` badges and `<WorkbenchRulesetDefaultBanner />` one-click `"Override in Campaign"` cloning into `/demographicProfiles/<id>` or `/settlementCategories/<id>`.
   - In `'macroWorld'` mode: if `doc.rules.macroWorld` is undefined, show `"Enable Macro World Config"` button; when defined, render curated cards for **Authored Sites & Civilized Factions** (`authoredSites`, `civilizedFactionIds`), **World Defaults** (`enabled`, `worldSeed`, `defaultSettlementCategoryId`, `defaultDemographicProfileId`), PLUS `<WorkbenchAdditionalFieldsCard />` covering all remaining `MacroWorldConfigSchema` fields.
   - Attach `<WorkbenchAdditionalFieldsCard />` to both `'demographicProfiles'` (`DemographicProfileDefinitionSchema`) and `'settlementCategories'` (`SettlementCategoryDefinitionSchema`) modes with `workbenchGroup="settlement_workbench"`.
2. **`src/rendering/ui/editor/workbenches/DeityLawWorkbench.tsx`:**
   - Replace inline ruleset-default card with shared `<WorkbenchRulesetDefaultBanner />`.
   - Expand curated Deity cards to cover all canonical `DeityDefinitionSchema` domains:
     - **Divine Identity & Portfolio:** `name`, `title`, `patronKind`, `description`, `symbol`, `portfolio`, `deityAlignment`, `oneStepAlignmentRule`, `homePlane`, `allowedAlignments`, `domains`, `favoredWeaponId`, `avatarTemplateId`
     - **Offerings, Taboos & Edicts:** `tabooTags`, `tagAffinities`, `acceptUnmatchedOfferings`, `offeringValueWeight`, `deedReactionRules`
     - **Divine Boons, Prayer & Wrath:** `favorTierBoons`, `altarTakeover`, `prayerInterventions`, `apostasyWrath`, `whisperSnippets`
   - Attach `<WorkbenchAdditionalFieldsCard />` to both `'deities'` and `'lawProfiles'` modes with `workbenchGroup="deity_law_workbench"` (hiddenKeys: `new Set(['id'])`).
3. **`src/rendering/ui/editor/workbenches/NpcWorkbench.tsx`:**
   - Expand curated cards across logical authoring groups:
     - **Identity & Appearance:** `name`, `glyph`, `spriteId`, `fg`, `bg`, `isActor`, `speed`, `faction`, `attitude`, `languages`, `primaryLanguage`, `tags`
     - **Routine, Occupation & Labor:** `Schedule24hStripWidget` + `occupationId`, `primaryJobTypeId`, `scheduleId`, `scheduleOverrides`, `laborPriorities`
     - **Combat, Ruleset & Gear:** `archetypeId`, `fighter`, `rulesetData`, `bodyPlanId`, `equipmentSlots`, `defaultEquipment`, `inventoryConfig`, `lootDrops`, `currencyDrop`
     - **Commerce & Services:** `shop`, `services`
     - **AI, Dialogue & Social:** `ai`, `dialogueId`, `traits`, `preferencePoolId`, `ambitionIds`, `preferences`, `deedReactionRules`, `needs`
     - **Husbandry & Lifecycle:** `husbandryProfile`, `lifeCycle`, `tamingProfile`
   - Attach `<WorkbenchAdditionalFieldsCard />` with `shape={EntityTemplateSchema.shape}`, `curatedKeys`, `hiddenKeys={new Set(['id'])}`, `workbenchGroup="npc_workbench"` — so every remaining & future `EntityTemplateSchema` field (`equipmentSlotInstances`, `movementModes`, `resourcePools`, `memory`, `enablePsychology`, `hobbyId`, `crCost`, `roleTags`, `encounterTags`, `corpseDecayTurns`, `directorHints`, etc.) is immediately editable!
   - Note: because `NpcWorkbench` renders `rulesetData` via `<WorkbenchFieldGroup />` → `<ZodFormRenderer />`, and `ZodFormRenderer` resolves `resolveCartridgeSchemaForPath('/entities/<id>/rulesetData', ...)`, `NpcWorkbench` gets full typed D&D 3.5e `rulesetData` forms **for free**!
4. **Styles (`src/styles/views/editor.css`):**
   - Add minimal styling for `.ui-editor-workbench__additional` (`<details>` summary header + badge count) matching existing `.ui-editor-workbench__card` tokens.

---

## 5. Cascading Effects & Dependency Check

- **`.dependency-cruiser.cjs` (`lint:arch`):**
  - `src/types/ruleset.types.ts` imports `EditorReferenceKind` from `./editor_metadata.types.ts` (both inside `src/types/`, zero cycles because `editor_metadata.types.ts` only imports `zod`).
  - `src/rulesets/dnd35e/types/system/{entity_ruleset_data,item_system,base_system}.types.ts` import `zRef`/`zRefArray`/`zTagArray` from `../../../../types/editor_metadata.types.ts` (valid downward import into `src/types/`).
  - `src/editor/ruleset_editor_bridge.ts` imports `getRuleset` from `../rulesets/registry.ts` (valid; editor is permitted to read ruleset registry, and rulesets never import editor).
  - `src/editor/blank_slate_campaign.ts` drops its direct `dnd35e` import and uses only `getRuleset` from `../rulesets/registry.ts`.
  - `src/rendering/ui/editor/workbenches/SettlementWorkbench.tsx` imports `resolveMergedDemographicProfilesForCampaign` & `resolveMergedSettlementCategoriesForCampaign` from `../../../../systems/macro/settlement_registry.ts` (exact same valid downward pattern as `DeityLawWorkbench.tsx` importing `resolveMergedDeitiesForCampaign`).
- **Existing Tests & Parity Gates:**
  - Verify `tests/editor/mod_manifest_and_schema_meta.test.ts` (especially `collectMissingMetaAudit(CampaignDataSchema)` and `CATEGORY_TO_EDITOR_REFERENCE` loop) passes with 0 regressions.
  - Verify `tests/editor/editor_ux_overhaul.test.ts` and `tests/editor/m225_editor_stability_and_parity.test.ts` pass.
  - Verify `npm run check:editor-parity` and all 8 stages of `./verify.sh` pass.
- **SSOT & Docs Sync (Phase 4):**
  - Register `src/editor/ruleset_editor_bridge.ts` and `src/rulesets/dnd35e/types/system/entity_ruleset_data.types.ts` in `docs/ssot/ssot_console.json` / `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`.
  - Update `docs/MILESTONES.md` (mark M226 complete) and `docs/ARCHITECTURE.md` (document Cartridge Editor IoC hooks).

---

## 6. Authentic Live-Pipeline Test Strategy

Create **`tests/editor/m226_cartridge_editor_ioc.test.ts`** exercising real end-to-end pipelines (no synthetic shortcut blobs):

1. **Blank-Slate Cartridge IoC (`createBlankSlateCampaign` + `validateCampaign`):**
   - Generate blank-slate campaigns for both `'classic'` and `'dnd35e'`.
   - Assert `'classic'` gets 3 classic slots (`['head', 'torso', 'hand']`) and `goblin`; `'dnd35e'` gets 13 humanoid slots + `bodyPlanId: 'humanoid_biped'`, `skeleton`, `DND35E_DEFAULT_FRIENDLY_FIRE_POLICY`, and `DEFAULT_DND35E_RULESET_OPTIONS`.
   - Run real `validateCampaign()` on both — assert 0 errors.
2. **Dynamic `systemContent` Auto-Indexing & `spell:<id>` Effect Parity:**
   - Load real hydrated `'realms-of-shroudgarde'` (D&D 3.5e) campaign via `loadCampaignFromDisk('realms-of-shroudgarde')` (with hydrated `systemContent` via `loadDnD35SystemContent` / real loader helper).
   - Assert `getReferenceOptions('', doc, '', 'spell')`, `'feat'`, `'race'`, `'class'`, `'domain'`, `'maneuver'`, `'psionicPower'`, `'soulmeld'` all return populated SRD IDs dynamically.
   - Inject a synthetic custom `doc.systemContent.invocations = { eldritch_blast: { id: 'eldritch_blast' } }` (testing the "New Content Mod" litmus test!) and assert `getReferenceOptions('', doc, '', 'invocation')` immediately returns `['eldritch_blast']` with zero `.ts` changes.
   - Assert `getReferenceOptions('effectId', doc, '/items/wand/effectId', 'effect')` includes `spell:<id>` entries AND matches `auditCampaignLinks(doc)` with 0 false broken-link errors for an item referencing `spell:<validId>`.
3. **Auto-Rendered Typed D&D 3.5e `rulesetData`, `items`, & `rulesetOptions` Forms + `WhereUsed` Parity:**
   - Instantiate real `EditorController` on a real D&D 3.5e campaign and render `<ZodFormRenderer />` via `preact-render-to-string` for:
     - `/entities/<id>/rulesetData` (asserts typed fields like `classLevels`, `raceId`, `feats`, `domains`, `knownSpells`, `abilityScores` render as structured controls/selects, NOT a raw key/value `ZodRecordEditor`).
     - `/rules/rulesetOptions` (asserts `actionPointsMode`, `psionicsMagicTransparency`, `craftingTimeMode`, etc. render as typed dropdowns/checkboxes).
     - `/items/<id>` (asserts `weaponStats`, `armorStats`, `specialMaterial`, `magicalProperties` render as typed sub-forms; and clearing nullable `maxDexBonus` emits `null` rather than failing validation).
   - Verify `DnD35EntityTemplateRulesetDataSchema.safeParse(...)` passes on every real entity `rulesetData` in `realms-of-shroudgarde`, `dnd35e-crypt`, and `default` campaigns without stripping unknown keys!
   - Run `buildReferenceIndex(doc)` on a D&D 3.5e campaign where an entity's `rulesetData.raceId` / `rulesetData.feats` / `rulesetData.deityId` references real IDs and assert `queryUsages(refIndex, 'deity', ...)` & `queryUsages(refIndex, 'feat', ...)` find those nested `rulesetData` pointers!
4. **Self-Updating Compound Workbenches:**
   - Render `<SettlementWorkbench />`, `<DeityLawWorkbench />`, and `<NpcWorkbench />` against real D&D 3.5e campaign documents via `EditorController` + `preact-render-to-string`:
     - Assert `SettlementWorkbench` displays merged ruleset demographic profiles & settlement tiers with `[Ruleset]` badges and `"Override in Campaign"`, supports overriding into campaign JSON, and exposes `rules.macroWorld` (`authoredSites`, `civilizedFactionIds`).
     - Assert `DeityLawWorkbench` renders curated `allowedAlignments`, `domains`, `favorTierBoons`, `prayerInterventions`, `apostasyWrath`, and `whisperSnippets`.
     - Assert `NpcWorkbench` renders curated `spriteId`, `rulesetData`, `shop`, `services`, `husbandryProfile`, `lifeCycle`, and `<WorkbenchAdditionalFieldsCard />` containing uncurated fields.
     - Verify dynamically that when a synthetic extra field is added to a test schema passed to `<WorkbenchAdditionalFieldsCard />`, it automatically renders without any workbench code changes!

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **Preserving Unmodeled/Future Keys in `entity.rulesetData` & `DnD35ItemDefinitionSchema`:**
   - *Risk:* If `ZodObjectField` only renders keys in `schema.shape`, a campaign entity containing an unrecognized mod key in `rulesetData` wouldn't be visible, or Zod `.parse()` might strip it.
   - *Resolution:* Mark `DnD35EntityTemplateRulesetDataSchema` with `.passthrough()` so validation never strips unknown keys, and in `ZodObjectField` (if extra keys exist in `value` that are not in `schema.shape`), preserve them untouched on partial edits (`controller.applyOperations` patches individual `/path/key` pointers, never clobbering sibling keys!).
2. **Preventing Infinite Recursion on `z.ZodLazy` (`DnD35ModifierTagConditionSchema`):**
   - *Risk:* `DnD35ModifierTagConditionSchema` contains `anyOf: z.array(DnD35ModifierTagConditionSchema)` and `allOf: z.array(DnD35ModifierTagConditionSchema)`. Unwrapping `z.ZodLazy` blindly inside `buildDefaultValueForZodSchema` or `ZodFormRenderer` could trigger infinite recursion.
   - *Resolution:* Guard `unwrapZodFieldSchema` with a `seen` `Set`, cap `buildDefaultValueForZodSchema` recursion depth at `4` (returning `{}` for nested objects beyond depth), and cap `<ZodFormRenderer />` nesting depth at `8` (and remember `anyOf`/`allOf` are `.optional()`, so they render as `+ Add anyOf` buttons until explicitly clicked!).
3. **Hydration Timing of `doc.systemContent` in the Editor:**
   - *Risk:* Blank-slate D&D 3.5e campaigns created via `createBlankSlateCampaign({ rulesetId: 'dnd35e' })` start with `systemContent: undefined` until `hydrateCampaignSystemContent` runs (or when editing an unhydrated campaign in unit tests).
   - *Resolution:* `resolveSystemContentDictionaryKeys` safely returns `null` / `[]` when `doc.systemContent` is absent (never throwing), and in `NewCampaignModal.tsx` / `EditorController` verify whether blank-slate D&D 3.5e campaigns hydrate `systemContent` on creation (if not already hydrated, trigger existing `hydrateCampaignSystemContent` or document fallback so dropdowns populate immediately on new D&D 3.5e campaigns!).
4. **`ItemDefinitionSchema` vs. `DnD35ItemDefinitionSchema` `sourceOrigin` / Default-Field Noise:**
   - *Risk:* `DnD35ItemDefinitionSchema` adds `.default([])` on `enhancements`, `conditionalPoolBonuses`, `specialAttacks`, `weaponStrikeRiders`, `preferredWeaponDisciplineTags`. In `ZodFormRenderer`, fields with `.default([])` have `isOptional: false`, which renders empty array sections cleanly without mutating the underlying JSON until the user clicks `+ Add`.
   - *Resolution:* Verify `ZodArrayField` renders compact collapsed/empty states for `undefined` default arrays without emitting dirty patches on mount (already true — `ZodFormRenderer` only calls `controller.applyOperations` on explicit user interaction!).
5. **Nullable Non-Optional Fields (`RawAbilityScoresSchema` & `maxDexBonus`):**
   - *Risk:* Clearing a `null`-capable field (`con: 10` → undead nonability `null`, or `maxDexBonus: 2` → unlimited `null`) via `{ op: 'remove' }` produces `undefined`, failing Zod validation on `z.number().int().nullable()`.
   - *Resolution:* Propagate `isNullable` from `unwrapZodFieldSchema` into `ZodPrimitiveField`; when `isNullable && !isOptional`, the clear button emits `{ op: 'add', path: basePath, value: null }` and displays `(null / none)` placeholder cleanly.

---

## Phase 2 Checklist Sign-Off
- [x] **Re-Evaluated Generalizations Against Concrete Design** (Section 1)
- [x] **SPOC & Reuse Table + Step 1 Ordering + Old-Brain Eviction** (Section 2)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 3)
- [x] **Concrete Step-by-Step Implementation Specification & Integration Snippets** (Section 4)
- [x] **Cascading Effects & Dependency Check** (Section 5)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 6)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 7 — 5 edge cases resolved)
