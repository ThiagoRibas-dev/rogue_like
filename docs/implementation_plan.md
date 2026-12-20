# Phase 2 Implementation Plan — Task 222.6: Emergent Reproduction Overrides, Dynamic Hybrid Synthesis, Pasture AI & Genealogy Graph

*Milestone reference: `docs/MILESTONES.md` lines 2955–2959 (Wave 222F / Task 222.6).*  
*Confirmed Research: `./docs/research_notes.md` (Phase 1 Gate Passed).*  
*Status: Phase 2 Implementation Plan Pass — awaiting explicit User approval before editing codebase files.*

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

Every Tier-1 Console primitive proposed in Phase 1 has been stress-tested against exact interfaces, Zod schemas, dependency boundaries (`lint:arch`), and hot-loop budgets:

| Primitive | Concrete Code-Level Re-Evaluation | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| **1. Layered `PropertyOverlayComponent` SPOC** (`src/core/ecs/property_overlay.ts`) | **Still strictly essential.** Normalizing single-layer overlays into `layers: PropertyOverlayLayer[]` on write keeps `resolveEffectiveEntityDataWithOverlays` (`wild_shape.ts:318`) and all 6 D&D 3.5e overlay readers working identically while preventing `wild_shape.ts:298`, `shapeshift.ts:231`, and `ecs_lifecycle.ts:123` from wiping permanent `lifecycle:hybrid_blend` layers. | Any subsystem (Wild Shape, Shapeshift, hybrid synthesis, curses, polymorph) adds/replaces layers via `upsertPropertyOverlayLayer` and removes its own layers via `removePropertyOverlayLayersBySource`. `tickControllerLinksAndOverlays` decrements per-layer `durationTurns` and leaves `durationTurns === undefined` permanent layers intact. | Will **not** remove legacy top-level `PropertyOverlayComponent` fields (`overrideSize`, etc.) or break existing saves/fixtures that construct single-layer overlays directly. |
| **2. Layer-3 Runtime Compatibility Providers** (`GameState.runtimeSpeciesCompatibilityRules` + `StatusEffectDefinition` / `ItemDefinition` overrides + Cartridge hook) | **Right abstraction boundary.** Collecting Layer 1 (Ruleset) → Layer 2 (Campaign) → Layer 3 (World/Area runtime rules + Parent active StatusEffects + Parent equipped Items + optional Cartridge hook) in `collectAllSpeciesCompatibilityRules(state, parentAId?, parentBId?)` keeps `reproduction.system.ts` as the single source of truth with zero ruleset leakage. | Runtime providers attach `sourcePath` (revocable via `revokeRuntimeSpeciesCompatibilityRulesByPathPrefix`), optional `areaId`, optional `expiresAtTurn`, `priority` (default `100` vs static `0`), optional `overridesRuleId`, and `bypassOntologyGate`. | Will **not** bypass `fertilityMode === 'off'`, juvenile protection (`isActorJuvenileByLifeCycle`), biological contraception (`fertility/virility <= 0`), or consensual adult-sentient `'romance'`/`'intimacy'` invariants. Will **not** invent a generic global rule-override bus for unrelated systems. |
| **3. Unified Offspring Synthesis (`template` / `raceId`-only / `blend_parents`)** (`gestation_egg.system.ts` + `onDnD35eOffspringSynthesized`) | **Clean Tier-1 / Tier-2 split.** Making `templateId` optional on `OffspringOutcomeEntrySchema` (with `.superRefine`) and routing both `deliverDueGestation` and `hatchIncubatingEgg` through one `spawnOffspringActorFromOutcome` SPOC eliminates duplicated hard template gates (`lines 447 & 539`). Tier 1 handles generic actor shell synthesis, tag unioning, blended name/glyph, and `HusbandryComponent` yield unioning; Tier 2 (`onDnD35eOffspringSynthesized`) handles D&D 3.5e race hydration, template application, ability-score averaging, natural-weapon merging, and permanent `PropertyOverlayLayer` attachment. | Any `OffspringOutcomeEntry` with `templateId`, `raceId`, or `synthesisMode: 'blend_parents'` delivers identically through live birth or egg hatching. | Tier 1 will **not** inspect `DnD35EntityData`, natural weapon dice, or creature-type tables. Dynamic synthesis will **not** mutate `state.campaign.entities` at runtime (keeps campaign templates strictly immutable). |
| **4. Pasture-Zone AI Navigation & Autonomous/Manual Breeding** (`src/ai/pasture_navigation.ts`, `wander.behavior.ts`, `routine.behavior.ts`, `follow.behavior.ts`, `pasture.system.ts`) | **Clean, zero-cycle architecture.** Placing `resolveAssignedPastureForActor` + `buildPastureConstrainedWanderIntent` in `src/ai/pasture_navigation.ts` (reading `ControllerLinkComponent.assignedZoneId` and `state.colonyState?.pastures[zoneId]`) avoids pulling `pasture.system.ts` into AI behaviors while keeping grazing/herding $O(1)$ inside bounds and HPA*-guided when outside bounds. | Any actor with `ControllerLink.assignedZoneId` pointing to a `PastureZone` grazes inside its pasture cells, paths back if displaced, and does not abandon the pasture to follow its controller. Both manual `'breed'` and daily catch-up route through `resolveReproductionAttempt`. | Will **not** run full HPA* scans while the animal is already inside its pasture cells, and will **not** allow multi-day catch-up to exceed `carryingCapacity` or run unbounded rolls. |
| **5. Immutable Genealogy / Heritage Graph** (`GameState.genealogy` + `src/systems/lifecycle/genealogy.system.ts`) | **Ultra-compact & orthogonal.** Storing `GenealogyRecord` (`entityId`, `parentIds`, `birthTurn`, `speciesKey`, optional `raceId`, `bloodlineTags`, optional `displayName`) in `GameState.genealogy` keeps per-actor memory tiny (~120 bytes JSON), survives death/unloading/social severance, and stays 100% additive at `CURRENT_SAVE_SCHEMA_VERSION = 5`. | `finalizeNewbornOffspring` is the single write SPOC (lazily registering Gen-0 founder parents on first birth). Pure cycle-safe BFS queries (`getAncestors`, `getDescendants`, `getBloodRelatives`, `getBloodRelativeDetails`) power spells (*Familicide*), curses, claims, and pedigrees. | Will **not** duplicate full ECS component snapshots (`deceasedActors` owns resurrection archives), and will **not** be pruned by `pruneOrphanEntities`. |

---

## 2. SPOC & Reuse Table (Including Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Layered `PropertyOverlayComponent` CRUD & Expiration** | **Create (Step 1):** `src/core/ecs/property_overlay.ts` (`normalizePropertyOverlayLayers`, `upsertPropertyOverlayLayer`, `removePropertyOverlayLayersBySource`, `hasPropertyOverlaySource`, `tickEntityPropertyOverlayLayers`) | `ecs_lifecycle.ts:tickControllerLinksAndOverlays`, `wild_shape.ts` (`applyWildShapeForm`, `revertWildShapeForm`, `executeWildShapePoolActivation`), `shapeshift.ts:executeShapeshift`, `lifecycle_resolver.ts` (hybrid blend layer) | **Old-Brain Eviction:** Replaces destructive `addComponent(..., PropertyOverlay)` and `removeComponent(..., PropertyOverlay)` overwrites in `wild_shape.ts:131,298`, `shapeshift.ts:231,235`, and top-level-only expiry wipe in `ecs_lifecycle.ts:120–131`. |
| **Layer-3 Runtime Compatibility Registry & Precedence** | **Extend:** `collectAllSpeciesCompatibilityRules`, `matchReproductionMatrixEntry`, `resolveReproductionAttempt` (`src/systems/lifecycle/reproduction.system.ts`) + **Create:** `registerRuntimeSpeciesCompatibilityRule`, `revokeRuntimeSpeciesCompatibilityRulesByPathPrefix`, `pruneExpiredRuntimeSpeciesCompatibilityRules` | `reproduction.system.ts`, `social_action_executor.ts`, `pasture.system.ts` (`'breed'` + catch-up), `lifecycle.system.ts` / `world_time_skip.ts` (expiry pruning) | Eliminates silent loss of runtime overrides on equal specificity (`strict >`), eliminates double ontology-gate pre-rejection before `bypassOntologyGate` matching, and enforces `sourcePath` provenance (`Rule #19`). |
| **Offspring Spawning (Template, Race-Only, Parent-Blend)** | **Extend:** `gestation_egg.system.ts` — extract `canDeliverOffspringOutcome`, `spawnOffspringActorFromOutcome`, `applyParentBlendConsoleTraits`, and call `recordGenealogyBirth` + pasture auto-enrollment inside `finalizeNewbornOffspring` | Both `deliverDueGestation` (live birth) and `hatchIncubatingEgg` (egg hatch) | **Old-Brain Eviction:** Removes duplicated `state.campaign.entities[templateId]` hard aborts (`gestation_egg.system.ts:447,540`) and guarantees 100% identical synthesis + genealogy recording for both live births and eggs. |
| **Pasture-Constrained AI Movement** | **Create:** `src/ai/pasture_navigation.ts` (`resolveAssignedPastureForActor`, `selectPastureBoundedWanderIntent`, `shouldHoldInAssignedPasture`) | `wander.behavior.ts`, `routine.behavior.ts`, `follow.behavior.ts` (`followBehavior` & `syncShareInitiativeCompanionsOnMove`) | Eliminates copy-pasted pasture-cell lookups across 3 behaviors, fixes `wander.behavior.ts` direct `ROT.RNG` call (`Rule #6`), and prevents `followBehavior` from pulling livestock out of pastures. |
| **Manual & Autonomous Livestock Breeding** | **Extend:** `pasture.system.ts` (`HUSBANDRY_VERBS.add('breed')`, `executeHusbandryVerb`, `getValidHusbandryVerbsForEntity`, `applyPastureHusbandryCatchUp`) | `apply.system.ts:785`, `chunk_catchup.ts:442` (`applyColonyAreaCatchUp`), HUD/context-menu verb discovery | Prevents any livestock-only reproduction shortcut; routes 100% of ranching breeding through `resolveReproductionAttempt` so Layer-3 overrides, fertility modifiers, and hybrid blending work uniformly (`Rule #18`). |
| **Immutable Genealogy Graph & Bloodline Queries** | **Create:** `src/systems/lifecycle/genealogy.system.ts` (`ensureGenealogyFounder`, `recordGenealogyBirth`, `getGenealogyRecord`, `getAncestors`, `getDescendants`, `getBloodRelatives`, `getBloodRelativeDetails`, `collectGenealogyEntityIds`) | `gestation_egg.system.ts:finalizeNewbornOffspring`, `save.ts` (`serializeGameState`, `deserializeGameState`, `computeSafeNextEntityId`) | Prevents ad-hoc parentage lookups via mutable `SocialGraphComponent` bonds or pruned `Households` / capped `deceasedActors`. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Magical / Cursed Crossbreeding Pairings** (Minotaur curse, Cow-Pig ritual, Bloodline curse) | `if (hasStatus(actor, 'minotaur_curse')) spawn('minotaur')` | `SpeciesCompatibilityRuleSchema` gains `priority?: number`, `bypassOntologyGate?: boolean`, `overridesRuleId?: string`; `StatusEffectDefinitionSchema` & `ItemDefinitionSchema` gain `speciesCompatibilityOverrides?: SpeciesCompatibilityRule[]`; `GameState.runtimeSpeciesCompatibilityRules` holds `RuntimeSpeciesCompatibilityRuleEntry[]` (`sourcePath`, `areaId?`, `expiresAtTurn?`). | **YES** — any mod adds an override rule in `status.json`, `items.json`, or a ritual with zero `.ts` edits. |
| **Dynamic Cross-Species Hybrids** (*Cow-Pig*, *Goat-Sheep*, arbitrary parent blends) | Hand-authoring $N^2$ hybrid templates in `entities.json` or branching on `speciesA === 'porcine' && speciesB === 'bovine'` | `OffspringOutcomeEntrySchema` gains `synthesisMode: z.enum(['template', 'blend_parents']).default('template')` + optional `blendConfig` (`nameFormat`, `inheritYields`, `inheritNaturalWeapons`, `inheritTags`, `creatureTypeOverride?`). `templateId` becomes optional when `raceId` or `synthesisMode === 'blend_parents'` is present. | **YES** — any two actors blend automatically when an outcome sets `synthesisMode: 'blend_parents'`. |
| **Race-Only Delivery** (*Minotaur*, *Half-Elf*, etc. without a campaign wrapper template) | Requiring `"templateId": "homestead_farmer"` dummy wrappers in every campaign | `OffspringOutcomeEntrySchema` `.superRefine(...)` validates `Boolean(val.templateId || val.raceId || val.synthesisMode === 'blend_parents')`. Console synthesizes a clean base actor shell when `templateId` is omitted and lets Cartridge `onOffspringSynthesized` hydrate from `races[raceId]`. | **YES** — ruleset compatibility tables work out-of-the-box in any campaign. |
| **Pasture Grazing & Livestock Breeding** | Hardcoding `if (templateId === 'dairy_cow') stayInPasture()` | Driven strictly by `ControllerLinkComponent.assignedZoneId` -> `ColonySimulationState.pastures[zoneId]`, `HusbandryComponent`, `LifeCycleComponent`, and standard `ai.json` `pasture_grazer` profile (`wander`). | **YES** — any custom livestock species gets grazing, `'breed'`, and autonomous catch-up automatically. |
| **Bloodline / Pedigree Provenance** | Hardcoding noble family IDs or scanning `SocialGraphComponent` for `'parent'` bonds | `GenealogyRecord.bloodlineTags` populated declaratively from `outcome.grantedTags` (`bloodline:*` / `heritage:*`) + inherited parent `bloodlineTags` + `species:<key>`, queried purely via `genealogy.system.ts`. | **YES** — any new bloodline tag or lineage spell works with zero `.ts` changes. |

**Canonical Schema & Hot-Loop Verification:**
- Zero alias sprawl (`templateId`, `raceId`, `synthesisMode`, `priority`, `overridesRuleId`, `bypassOntologyGate`, `sourcePath`, `expiresAtTurn`, `areaId`, `speciesCompatibilityOverrides`).
- Zero uncached Zod `.parse()` in turn/AI/DAG/catch-up loops (schemas validate strictly at load/editor boundaries).
- Zero `any`, zero `Map`/`Set` in ECS components or `GameState.genealogy` / `GameState.runtimeSpeciesCompatibilityRules`.

---

## 4. Cascading Effects & Dependency Check (`lint:arch`, Save v5, Validator, Default Campaign)

### Downward Dependency Verification (`main → core → systems → map/rendering → types/constants/utils`)
- **`src/core/ecs/property_overlay.ts`** imports only `types/components.types.ts`, `types/game-state.types.ts`, and `./ecs_core.ts` (zero upward imports).
- **`src/systems/lifecycle/genealogy.system.ts`** imports only `types/*`, `constants/*`, and `core/ecs/ecs_core.ts` / `core/ecs/ecs_display.ts`.
- **`src/systems/lifecycle/gestation_egg.system.ts`** imports `./genealogy.system.ts` and `./age_stage.system.ts` — does **NOT** import `src/systems/labor/pasture.system.ts`! Auto-enrolling newborn livestock into the carrier's `PastureZone` updates `state.colonyState.pastures[zoneId]` and attaches `ControllerLinkComponent` directly, preserving strict acyclic dependencies (`systems/labor → systems/lifecycle`, never reverse!).
- **`src/systems/labor/pasture.system.ts`** imports `resolveReproductionAttempt` and `collectAllSpeciesCompatibilityRules` / `matchReproductionMatrixEntry` from `../lifecycle/reproduction.system.ts` (matching its existing import of `../lifecycle/age_stage.system.ts`).
- **`src/ai/pasture_navigation.ts`** imports `core/ecs/ecs_core.ts`, `core/rng.ts`, `ai/pathfinding_hpa.ts`, `systems/lifecycle.system.ts` (`canActorPerformIntent`, `hasActorActedThisTurn`), and `types/*` — matching `wander.behavior.ts` and `follow.behavior.ts` with zero cycles!

### Save Schema & Validator Parity
- **`src/core/save.ts` (`CURRENT_SAVE_SCHEMA_VERSION = 5`):**
  - Add optional `genealogy?: Readonly<Record<string, GenealogyRecord>>` and `runtimeSpeciesCompatibilityRules?: ReadonlyArray<RuntimeSpeciesCompatibilityRuleEntry>` to `GameState` and `SerializedGameState`.
  - `serializeGameState` / `deserializeGameState` round-trip both fields when non-empty.
  - `pruneOrphanEntities` does **NOT** prune `genealogy` (explicitly survives death & area unloading!); it DOES prune expired `runtimeSpeciesCompatibilityRules` (`expiresAtTurn <= globalTurn`).
  - `computeSafeNextEntityId` scans `sState.genealogy` (`recordId(rec.entityId)` + `rec.parentIds`) so newly created IDs never collide with historical genealogy IDs.
  - `collectLifeCycleRefsFromComponents` (`save.ts:280`) continues working unchanged (it tracks `partnerEntityId` and `parentEntityIds`; optional `outcome.templateId` does not affect entity-ID collection).
- **Editor / Validator (`src/editor/campaign_validator.ts`, `src/rulesets/dnd35e/dnd35e_validator.ts`):**
  - Verify `OffspringOutcomeEntrySchema` with optional `templateId` validates cleanly under `zRef('entity').optional()` (when omitted, no broken entity-ref warning is emitted; when provided, `zRef('entity')` still catches invalid entity IDs!).
- **Default Campaign Showcase (`public/data/campaigns/default/`):**
  - `ai.json`: Add `pasture_grazer` profile (`followsControllerAcrossAreas: false`, `behaviors: [{ behaviorId: 'wander' }]`).
  - `entities.json`: Attach `ai: { profileId: 'pasture_grazer', wanders: true }` to `dairy_cow`, `wool_sheep`, `barn_chicken`, `farm_goat`, `farm_pig`, `farm_horse`; add a breeding-pair showcase (e.g., `homestead_bull` or `genderId: "male"` boar/bull companion) and a showcase relic/curse demonstrating Layer-3 `speciesCompatibilityOverrides` + `synthesisMode: 'blend_parents'` (e.g., `chimera_charm` in `items.json` and `chimeric_blessing` in `status.json`).

---

## 5. Step-by-Step Implementation Plan (with Exact Code Snippets & Diffs)

### Step 1 — Tier-1 Layered `PropertyOverlayComponent` SPOC & Wild Shape / Shapeshift Hardening
1. **Create `/src/core/ecs/property_overlay.ts`:**
   - Pure, immutable, JSON-serializable layer operations:
     ```ts
     export function extractPropertyOverlayLayers(
       overlay: Readonly<PropertyOverlayComponent>
     ): ReadonlyArray<PropertyOverlayLayer>;

     export function composePropertyOverlayComponent(
       layers: ReadonlyArray<PropertyOverlayLayer>
     ): PropertyOverlayComponent | undefined;

     export function upsertPropertyOverlayLayer(
       state: GameState,
       entityId: EntityId,
       layer: PropertyOverlayLayer
     ): GameState;

     export function removePropertyOverlayLayersBySource(
       state: GameState,
       entityId: EntityId,
       sourcePrefix: string
     ): GameState;

     export function hasPropertyOverlaySource(
       state: Readonly<GameState>,
       entityId: EntityId,
       sourcePrefix: string
     ): boolean;

     export function tickEntityPropertyOverlayLayers(
       state: GameState,
       entityId: EntityId,
       elapsedTurns: number
     ): { readonly state: GameState; readonly expiredAnySuppressedLayer: boolean };
     ```
   - `extractPropertyOverlayLayers` converts legacy top-level-only overlays (when `overlay.layers` is absent/empty) into a 1-element layer list preserving `source`, `priority`, `durationTurns`, and all override fields, while keeping existing `overlay.layers` intact.
   - `composePropertyOverlayComponent` sorts layers ascending by `priority` (so higher priority overrides lower priority in `resolveEffectiveEntityDataWithOverlays`), sets top-level `source` / `priority` from the highest-priority layer for backward compatibility with single-layer readers, omits top-level `durationTurns` when multi-layered (per-layer durations live on `layers[i].durationTurns`), and sets `layers: sortedLayers`.
2. **Update `/src/core/ecs/ecs_lifecycle.ts` (`tickControllerLinksAndOverlays` lines 118–131):**
   - Replace the top-level `overlay.durationTurns` wipe with `tickEntityPropertyOverlayLayers(nextState, entityId, elapsedTurns)`. Restore suppressed equipment slots only when an expiring layer carried `suppressedSlots` (or when all layers expire and suppressed slots remain).
3. **Update `/src/rulesets/dnd35e/wild_shape.ts` & `/src/rulesets/dnd35e/shapeshift.ts`:**
   - `applyWildShapeForm`: build a `PropertyOverlayLayer` (`layerId: 'wild_shape'`, `source: 'wild_shape:' + form.id`, `priority: 200`, `durationTurns`, `suppressedSlots: ...`) and attach via `upsertPropertyOverlayLayer` (first clearing any prior `wild_shape:` layer via `removePropertyOverlayLayersBySource`).
   - `executeWildShapePoolActivation`: check `hasPropertyOverlaySource(state, actorId, 'wild_shape:')` instead of `existingOverlay?.source.startsWith('wild_shape:')`.
   - `revertWildShapeForm`: call `removePropertyOverlayLayersBySource(nextState, entityId, 'wild_shape:')` instead of `removeComponent(..., PropertyOverlay)`!
   - `shapeshift.ts`: use `upsertPropertyOverlayLayer` / `removePropertyOverlayLayersBySource(SHAPESHIFT_OVERLAY_SOURCE)` instead of direct `addComponent`/`removeComponent`.
   - `resolveEffectiveEntityDataWithOverlays` (`wild_shape.ts:327`): when `overlay.layers && overlay.layers.length > 0`, apply ONLY `overlay.layers` sorted by `priority` (don't double-apply top-level legacy fields when `layers` already holds the normalized stack — preserving exact behavior for legacy overlays that have `layers === undefined`!).

### Step 2 — Canonical Types, Schemas & Constants
1. **Update `/src/constants/lifecycle.constants.ts`:**
   - Add named constants (zero magic literals, Rule #13):
     - `DEFAULT_STATIC_COMPATIBILITY_PRIORITY = 0`
     - `DEFAULT_RUNTIME_COMPATIBILITY_PRIORITY = 100`
     - `HYBRID_BLEND_OVERLAY_LAYER_ID = 'lifecycle:hybrid_blend' as const`
     - `HYBRID_BLEND_OVERLAY_SOURCE = 'lifecycle:hybrid_blend' as const`
     - `HYBRID_BLEND_OVERLAY_PRIORITY = 20` (sits below temporary polymorph/Wild Shape priority `200`, so a hybrid can still Wild Shape and cleanly revert back to its hybrid baseline!)
     - `TAG_LIFECYCLE_HYBRID = 'lifecycle:hybrid' as const`
     - `TAG_PREFIX_BLOODLINE = 'bloodline:' as const`
     - `TAG_PREFIX_HERITAGE = 'heritage:' as const`
     - `MAX_HYBRID_NATURAL_WEAPONS = 4`
     - `DEFAULT_PASTURE_BREEDING_INTERVAL_DAYS = 1`
     - `MAX_PASTURE_CATCHUP_BREEDING_PASSES = 3`
     - `DEFAULT_MANUAL_BREED_SEARCH_RADIUS = 3`
2. **Update `/src/types/lifecycle.types.ts`:**
   - Add `OffspringSynthesisModeSchema = z.enum(['template', 'blend_parents'])`.
   - Add `OffspringBlendConfigSchema`:
     ```ts
     export const OffspringBlendConfigSchema = z.object({
       nameFormat: z.enum(['hyphenated', 'carrier_first', 'custom']).default('hyphenated'),
       customName: z.string().min(1).optional(),
       inheritNaturalWeapons: z.boolean().default(true),
       inheritYields: z.boolean().default(true),
       inheritSpeciesTags: z.boolean().default(true),
       creatureTypeOverride: z.string().min(1).optional()
     });
     ```
   - Update `OffspringOutcomeEntrySchema`:
     - `templateId: zRef('entity', { inlineCreateTarget: 'entity' }).min(1).optional()`
     - `synthesisMode: OffspringSynthesisModeSchema.default('template')`
     - `blendConfig: OffspringBlendConfigSchema.optional()`
     - Add `.superRefine((val, ctx) => { if (!val.templateId && !val.raceId && val.synthesisMode !== 'blend_parents') { ctx.addIssue(...); } })`.
   - Update `SpeciesCompatibilityRuleSchema`:
     - `priority: z.number().int().default(0)`
     - `bypassOntologyGate: z.boolean().default(false)`
     - `overridesRuleId: z.string().min(1).optional()`
   - Add `RuntimeSpeciesCompatibilityRuleEntry` interface:
     ```ts
     export interface RuntimeSpeciesCompatibilityRuleEntry {
       readonly sourcePath: string;
       readonly rule: SpeciesCompatibilityRule;
       readonly areaId?: string | undefined;
       readonly expiresAtTurn?: number | undefined;
       readonly bypassOntologyGate?: boolean | undefined;
       readonly priority?: number | undefined;
       readonly overridesRuleId?: string | undefined;
     }
     ```
   - Update `GestationOutcomeSnapshot`:
     - `readonly templateId?: string | undefined;`
     - `readonly synthesisMode?: OffspringSynthesisMode | undefined;`
     - `readonly blendConfig?: OffspringBlendConfig | undefined;`
   - Add `GenealogyRecord` & `BloodRelativeDetail` interfaces:
     ```ts
     export interface GenealogyRecord {
       readonly entityId: EntityId;
       readonly parentIds: ReadonlyArray<EntityId>;
       readonly birthTurn: number;
       readonly speciesKey: string;
       readonly raceId?: string | undefined;
       readonly bloodlineTags: ReadonlyArray<string>;
       readonly displayName?: string | undefined;
     }

     export interface BloodRelativeDetail {
       readonly entityId: EntityId;
       readonly upwardSteps: number;
       readonly downwardSteps: number;
       readonly degree: number;
     }
     ```
3. **Update `/src/types/campaign/entity.ts` (`StatusEffectDefinitionSchema`) & `/src/types/campaign/item.ts` (`ItemDefinitionSchema`):**
   - Add optional `speciesCompatibilityOverrides: z.array(SpeciesCompatibilityRuleSchema).optional()` to both schemas.
4. **Update `/src/types/colony.types.ts` (`PastureZone`):**
   - Add optional `readonly lastBreedingAttemptDay?: number | undefined;`.
5. **Update `/src/types/game-state.types.ts` (`GameState` & `SerializedGameState`):**
   - Add optional:
     - `readonly runtimeSpeciesCompatibilityRules?: ReadonlyArray<RuntimeSpeciesCompatibilityRuleEntry> | undefined;`
     - `readonly genealogy?: Readonly<Record<string, GenealogyRecord>> | undefined;`
6. **Update `/src/types/ruleset.types.ts` (`RulesetContract`):**
   - Add optional `resolveRuntimeSpeciesCompatibilityRules?(state: Readonly<GameState>, parentAId?: EntityId, parentBId?: EntityId): ReadonlyArray<RuntimeSpeciesCompatibilityRuleEntry>;`
   - Extend `resolveReproductionParams?(state: Readonly<GameState>, parentAId: EntityId, parentBId: EntityId, options?: Readonly<RulesetReproductionParamOptions>): RulesetReproductionParams;` where `RulesetReproductionParamOptions = { readonly bypassOntologyGate?: boolean | undefined }`.

### Step 3 — Layer-3 Runtime Compatibility Map & Ontology-Gate Ordering
1. **Update `/src/systems/social/exclusivity.ts` (`evaluateBaselineInterpersonalEligibility`):**
   - Line 407: change `(lifeSim?.intimacyMode === 'off' || lifeSim?.fertilityMode === 'off')` to `lifeSim?.fertilityMode === 'off'` so livestock ranching & supernatural rituals remain governed by `fertilityMode` even if humanoid romance/intimacy is disabled.
   - Add optional 5th parameter `options?: Readonly<{ readonly bypassOntologyGate?: boolean | undefined }>` to `evaluateBaselineInterpersonalEligibility` and `evaluateActorInterpersonalEligibility` (and `RulesetContract.evaluateInterpersonalEligibility?`). When `category === 'reproduction' && options?.bypassOntologyGate === true`, skip ONLY the creature-ontology checks (`initiatorIsBeast !== targetIsBeast` and `NON_REPRODUCTIVE_TAGS`) while keeping `fertilityMode === 'off'`, dead/incapacitated checks, and `isActorJuvenileByLifeCycle` strictly enforced!
2. **Update `/src/rulesets/dnd35e/skills/attitude_projection.ts` (`evaluateDnD35eInterpersonalEligibility`):**
   - Accept optional `options?: Readonly<{ readonly bypassOntologyGate?: boolean | undefined }>`: when `category === 'reproduction' && options?.bypassOntologyGate === true`, skip `DND35E_NON_REPRODUCTIVE_CREATURE_TYPES` and pass `options` down to `evaluateBaselineInterpersonalEligibility`.
3. **Update `/src/systems/lifecycle/reproduction.system.ts`:**
   - Export `registerRuntimeSpeciesCompatibilityRule(state, entry)`, `revokeRuntimeSpeciesCompatibilityRulesByPathPrefix(state, sourcePathPrefix)`, and `pruneExpiredRuntimeSpeciesCompatibilityRules(state, currentTurn?)`.
   - Extend `collectAllSpeciesCompatibilityRules(state, parentAId?, parentBId?)` to merge:
     - Layer 1: `ruleset.resolveSpeciesCompatibilityRules?.(state)` (effective `priority = rule.priority ?? 0`)
     - Layer 2: `Object.values(state.campaign.speciesCompatibility)` (effective `priority = rule.priority ?? 0`, replaces Layer 1 on matching `rule.id`)
     - Layer 3: active `state.runtimeSpeciesCompatibilityRules` (filtered by `!areaId || areaId === state.currentAreaId` and `expiresAtTurn === undefined || currentTurn < expiresAtTurn`), active `StatusEffectsComponent` overrides from `parentAId`/`parentBId`, equipped `EquipmentComponent` item overrides from `parentAId`/`parentBId`, and optional `ruleset.resolveRuntimeSpeciesCompatibilityRules?.(state, parentAId, parentBId)`. Each Layer-3 rule defaults to `priority = entry.priority ?? rule.priority ?? DEFAULT_RUNTIME_COMPATIBILITY_PRIORITY` (`100`) and applies `overridesRuleId` replacement if specified.
   - Update `matchReproductionMatrixEntry` to compare `(effectivePriority, specificity)` lexicographically (and prefer later Layer-3 rule on exact `(priority, specificity)` tie).
   - Reorder `resolveReproductionAttempt`:
     1. Check `parentAId === parentBId`, `fertilityMode === 'off'`, `narrative_only` guard, living actors, and `canReproduce !== false` (juvenile guard).
     2. Gather `speciesKeyA/B`, `tagsA/B`, `genderA/B` (using lightweight baseline + Cartridge `resolveReproductionParams(state, parentAId, parentBId, { bypassOntologyGate: true })` ONLY for species/tag extraction, OR splitting species/tag resolution from eligibility check so `matchReproductionMatrixEntry` runs FIRST!).
     3. Run `matchReproductionMatrixEntry` against Layer 1 + 2 + 3 rules (passing `parentAId`, `parentBId` so actor status/artifact overrides apply!).
     4. Determine `const allowOntologyBypass = matched?.rule.bypassOntologyGate === true;`
     5. Run `evaluateActorInterpersonalEligibility(state, parentAId, parentBId, 'reproduction', { bypassOntologyGate: allowOntologyBypass })` and `ruleset.resolveReproductionParams(state, parentAId, parentBId, { bypassOntologyGate: allowOntologyBypass })`.
     6. Enforce contraception (`effectiveFertility <= 0 || effectiveVirility <= 0`), carrier not already gestating, conception roll, and snapshot `GestationOutcomeSnapshot` (including optional `templateId`, `synthesisMode`, `blendConfig`).
4. **Hook expiration pruning** into `src/systems/lifecycle.system.ts` (`tickControllerLinksAndOverlays` cadence) and `src/systems/world_time_skip.ts` via `pruneExpiredRuntimeSpeciesCompatibilityRules(nextState)`.

### Step 4 — Immutable Genealogy Graph (`src/systems/lifecycle/genealogy.system.ts`)
1. **Create `/src/systems/lifecycle/genealogy.system.ts`:**
   - Pure, immutable, JSON-serializable operations over `GameState.genealogy`:
     - `extractActorBloodlineTags(state, entityId, extraTags?)`: collects `bloodline:*`, `heritage:*`, and `species:*` tags (deduplicated, sorted for determinism).
     - `ensureGenealogyFounder(state, entityId, fallbackBirthTurn?)`: if `state.genealogy?.[String(entityId)]` is absent, records a Gen-0 founder entry (`parentIds: []`, `birthTurn`, `speciesKey`, optional `raceId`, `bloodlineTags`, `displayName`) from live entity components or `deceasedActors` archive.
     - `recordGenealogyBirth(state, offspringId, parentIds, meta)`: ensures every parent in `parentIds` has a founder record (preserving parent lineage even if the parent later dies/unloads!), computes unioned inherited `bloodline:*`/`heritage:*` tags + offspring's own tags, and writes the immutable `GenealogyRecord` into `GameState.genealogy[String(offspringId)]`.
     - `getGenealogyRecord(state, entityId)`: O(1) lookup.
     - `getAncestors(state, entityId, maxGenerations?)`: cycle-safe BFS walking `parentIds` upward, returning deduplicated `ReadonlyArray<EntityId>` (excluding self).
     - `getDescendants(state, entityId, maxGenerations?)`: builds a local adjacency map from `state.genealogy` (`parentId -> childIds[]`), runs cycle-safe BFS downward, returning deduplicated `ReadonlyArray<EntityId>` (excluding self).
     - `getBloodRelativeDetails(state, entityId, maxGenerations?)`: computes upward ancestor distances (`self` at depth 0, ancestors up to `maxGenerations`), then BFS-traverses descendants from every reachable ancestor (respecting `downwardSteps <= maxGenerations` when bounded; full connected component via undirected parent/child BFS when unbounded), returning minimal-degree `ReadonlyArray<BloodRelativeDetail>` (`{ entityId, upwardSteps, downwardSteps, degree }`, excluding self).
     - `getBloodRelatives(state, entityId, maxGenerations?)`: thin projection returning `details.map((d) => d.entityId)`.
     - `collectGenealogyEntityIds(genealogy, onId)`: feeds `save.ts:computeSafeNextEntityId`.

### Step 5 — Dynamic Parent-Blending Offspring Synthesis & Race-Based Delivery
1. **Update `/src/systems/lifecycle/gestation_egg.system.ts`:**
   - Add `canDeliverOffspringOutcome(state, outcome, parentEntityIds)`:
     - Returns `true` if:
       - `outcome.templateId !== undefined && state.campaign.entities[outcome.templateId] !== undefined`, OR
       - `outcome.synthesisMode === 'blend_parents'` (can always synthesize from parents or fallback base actor shell!), OR
       - `outcome.raceId !== undefined` (race-only delivery via base actor shell + Cartridge hydration!).
   - Add `spawnSyntheticOffspringShell(state, outcome, parentEntityIds, coord)` (Tier-1 generic base actor creation via `withEcsBatch` — zero `campaign.entities` mutation!):
     - Resolves primary/carrier parent (if alive/present) for sensible default glyph/color/speed/faction/AI profile (e.g., inheriting `pasture_grazer` if either parent is livestock!), or falls back to clean actor defaults (`speed: 100`, `Fighter` `maxHp: 10`, `glyph: 'c'`, `fg: '#f8fafc'`, `bg: 'transparent'`).
     - Attaches `Position`, `Renderable`, `Actor`, `Fighter`, `Tags`, `Identity` (synthesized hybrid display name e.g. `"Cow-Pig"` / `"Bovine-Porcine Hybrid"` when `synthesisMode === 'blend_parents'`, or capitalized `raceId` when race-only), `Inventory`, `AI` (inherited from primary parent if present), and `Template` (only if `outcome.templateId` exists in `campaign.entities`).
   - Add `applyParentBlendConsoleTraits(state, offspringId, parentEntityIds, outcome, birthTurn)`:
     - Unions `species:*` tags from both parents + adds `TAG_LIFECYCLE_HYBRID` (`'lifecycle:hybrid'`).
     - If either parent has a `HusbandryComponent` / `HusbandryProfile` and `blendConfig?.inheritYields !== false`: merges both parents' `yields` (deduplicated by `verb`), unions `feedTags`, averages `feedIntervalTurns` & `forageConsumptionPerDay`, and attaches a blended `HusbandryComponent` + stores `blendedHusbandryProfile` (or optional `yieldOverrides` on `HusbandryComponent` so `resolveActorHusbandryProfile` recognizes blended hybrid yields without editing `campaign.entities`!).
       - *Key detail:* Adding optional `readonly customProfile?: HusbandryProfile | undefined` on `HusbandryComponent` makes blended yields (`milk` from cow + omnivore feed tags from pig!) persist 100% cleanly across save/load and `applyPastureHusbandryCatchUp` with ZERO mutation of `campaign.entities`!
   - Update `finalizeNewbornOffspring`:
     - If `outcome.synthesisMode === 'blend_parents'`, invoke `applyParentBlendConsoleTraits` before `ruleset.onOffspringSynthesized`.
     - If carrier parent has `ControllerLink.assignedZoneId` matching an existing `PastureZone` in `state.colonyState?.pastures`, automatically attach a livestock `ControllerLink` (`controllerEntityId`, `role: 'livestock'`, `assignedZoneId`, `followsAcrossAreas: false`) and append `offspringId` to `pasture.assignedEntityIds`.
     - After `ruleset.onOffspringSynthesized` (so Cartridge `raceId`, `bloodline:*` tags, and hybrid display name are finalized!), call `recordGenealogyBirth(nextState, offspringId, parentEntityIds, { birthTurn, speciesKey, raceId, extraBloodlineTags })`.
   - Update both `deliverDueGestation` and `hatchIncubatingEgg` to use `canDeliverOffspringOutcome` + `spawnOffspringActorFromOutcome`.
2. **Update `/src/rulesets/dnd35e/lifecycle_resolver.ts` (`onDnD35eOffspringSynthesized`):**
   - When `context.outcome.synthesisMode === 'blend_parents'`:
     - Collect effective `DnD35EntityData` of both parents (`resolveEffectiveEntityDataWithOverlays` on each live parent, falling back to `getDnD35EntityData`).
     - Blend base ability scores (deterministic integer average `Math.floor((scoreA + scoreB) / 2)` for non-null scores; preserve non-null if one is null), compute midpoint/larger size category, choose `creatureType` (`blendConfig.creatureTypeOverride ?? (typeA === typeB ? typeA : 'magical_beast')`), union & deduplicate `naturalWeapons` (capped at `MAX_HYBRID_NATURAL_WEAPONS`), union movement modes (taking max speed per mode), and union `subtypes`.
     - Hydrate the offspring's base `DnD35EntityData` with the blended baseline AND attach a permanent `PropertyOverlayLayer` via `upsertPropertyOverlayLayer(nextState, offspringId, { layerId: HYBRID_BLEND_OVERLAY_LAYER_ID, source: HYBRID_BLEND_OVERLAY_SOURCE, priority: HYBRID_BLEND_OVERLAY_PRIORITY, sizeCategoryOverride, creatureTypeOverride, movementModesOverride, naturalWeaponsOverride, grantedTags: [TAG_LIFECYCLE_HYBRID, ...unionedSpeciesTags] })` so the overlay system and `resolveEffectiveEntityDataWithOverlays` project the hybrid traits non-destructively (and survive Wild Shape / Shapeshift!).
   - When `targetRaceId !== undefined` and `synthesisMode !== 'blend_parents'` (race-only delivery, e.g., `minotaur`):
     - Hydrate full `DnD35EntityData` from `getDnD35Race(sysContentRaw, targetRaceId)` and sync `FighterComponent.maxHp`/`hp`, `RenderableComponent` / `IdentityComponent.name` (if spawned from synthetic shell), and `syncDnD35eActorSpatialFootprint` (so a Large Minotaur gets its proper `2x2` footprint!).

### Step 6 — Pasture-Zone AI & Autonomous / Manual Livestock Breeding
1. **Create `/src/ai/pasture_navigation.ts`:**
   - `resolveAssignedPastureForActor(state, entityId)`: checks `ControllerLinkComponent.assignedZoneId` (falling back to `HusbandryComponent.pastureId`) and returns the `PastureZone` if it exists in `state.currentAreaId` and has `cells.length > 0`.
   - `isCoordInPasture(pos, pasture)`: fast cell check (`c.x === pos.x && c.y === pos.y && c.z === (pos.z ?? 0)`).
   - `selectPastureBoundedWanderIntent(state, entityId)`:
     - If actor is **outside** its assigned pasture: find the nearest pasture cell and return a `MoveIntent` via `computeHpaStepForActor` (returning the animal smoothly into the pen!).
     - If actor is **inside** its assigned pasture: filter adjacent 8-way directions to tiles that remain inside `pasture.cells`, pick one deterministically with `rng.getItem(...)`, and verify `canActorPerformIntent`. If no adjacent pasture cell is open, return `null` (graze in place).
2. **Update `/src/ai/wander.behavior.ts`:**
   - Replace `ROT.RNG.getItem` with `rng.getItem` from `../core/rng.ts` (`AGENTS.md` Rule #6).
   - If `resolveAssignedPastureForActor(state, entityId)` is defined, delegate directly to `selectPastureBoundedWanderIntent(state, entityId)`.
3. **Update `/src/ai/routine.behavior.ts`:**
   - At the start of `selectRoutineActionWithState` (after schedule check, or even if a pastured animal has an idle/graze/default block or no schedule anchor): if `resolveAssignedPastureForActor(state, entityId)` is defined and the animal is outside its pasture (or in `Leisure`/`Patrol`/fallback wander), delegate to `selectPastureBoundedWanderIntent` so scheduled livestock stay herded inside their pasture!
4. **Update `/src/ai/follow.behavior.ts`:**
   - In `followBehavior` (`line 60`): `if (!link || link.stance === 'hold' || link.assignedZoneId !== undefined) return null;`
   - In `syncShareInitiativeCompanionsOnMove` (`line 142`): skip companions with `link.assignedZoneId !== undefined`.
5. **Update `/src/systems/labor/pasture.system.ts`:**
   - Add `'breed'` to `HUSBANDRY_VERBS`.
   - Update `resolveActorHusbandryProfile` to check `husbandry.customProfile` first (for `blend_parents` hybrids with merged yields!).
   - Add `findCompatiblePastureMate(state, animalEntityId, explicitPartnerId?)`:
     - If `explicitPartnerId` is provided, validate it is alive and not `animalEntityId`.
     - Otherwise, search living non-gestating actors in the same `PastureZone` (or within `DEFAULT_MANUAL_BREED_SEARCH_RADIUS` if unassigned) whose species/gender match any active compatibility rule (including Layer-3 overrides!) via `matchReproductionMatrixEntry`, preferring the closest compatible mate.
   - Update `getValidHusbandryVerbsForEntity`: include `'breed'` whenever `animalEntityId` is a non-gestating living livestock animal with at least one compatible mate via `findCompatiblePastureMate` and `fertilityMode !== 'off'`.
   - Update `executeHusbandryVerb`:
     - Accept optional 6th parameter `partnerEntityId?: EntityId` (preserving 100% backward compatibility with 5-arg callers).
     - Handle `verb === 'breed'`: resolve mate via `findCompatiblePastureMate`, invoke `resolveReproductionAttempt(state, animalEntityId, mateId)` (forwarding `allowNarrativeTrigger: true` only when explicitly commanded in `narrative_only` mode if desired, or keeping standard `resolveReproductionAttempt` semantics — let's keep standard `resolveReproductionAttempt` semantics so `'narrative_only'` obeys campaign rules unless explicitly triggered), emit clear rancher feedback message, and return `{ state, success: result.conceived, producedItemIds: [] }` (or `success: true` when an attempt occurred with outcome logged — specifically `success: result.conceived` so callers know whether conception succeeded, with log message on both conception and no-conception!).
   - Update `applyPastureHusbandryCatchUp`:
     - After updating forage and livestock feeding/yields, iterate each `PastureZone` in `areaId` (when `areaId === nextState.currentAreaId`):
       - Compute `currentDay = computeCalendarDayFromState(nextState)`.
       - Check `lastBreedingDay = pasture.lastBreedingAttemptDay ?? Math.floor(pasture.lastUpdatedTurn / turnsPerDay)`.
       - If `currentDay <= lastBreedingDay`, skip (strictly idempotent on repeated calls at the same day/turn!).
       - Count `livingAssigned` + `pendingGestations` (assigned actors whose `LifeCycleComponent.gestation !== undefined`).
       - If `livingAssigned.length + pendingGestations < pasture.carryingCapacity`:
         - Run up to `Math.min(currentDay - lastBreedingDay, MAX_PASTURE_CATCHUP_BREEDING_PASSES)` bounded passes over eligible, fed, non-gestating adult pairs in `livingAssigned` (stopping immediately when capacity + pending gestations hits `carryingCapacity`), invoking `resolveReproductionAttempt` per compatible pair!
       - Stamp `lastBreedingAttemptDay: currentDay` onto `pasture` so repeated calls at the same day are strictly $O(1)$ no-ops.

### Step 7 — Save Serialization Parity & Default Campaign Showcase
1. **Update `/src/core/save.ts`:**
   - Persist `genealogy` and non-expired `runtimeSpeciesCompatibilityRules` in `serializeGameState` and restore them in `deserializeGameState`.
   - Prune expired `runtimeSpeciesCompatibilityRules` (NOT `genealogy`) inside `pruneOrphanEntities`.
   - Call `collectGenealogyEntityIds(sState.genealogy, recordId)` inside `computeSafeNextEntityId`.
2. **Update `/public/data/campaigns/default/`:**
   - `ai.json`: add `pasture_grazer`.
   - `entities.json`: attach `pasture_grazer` AI to livestock templates (`dairy_cow`, `wool_sheep`, `barn_chicken`, `farm_goat`, `farm_pig`, `farm_horse`), and add `homestead_bull` (male `bovine`) + `farm_boar` (male `porcine`) so default homestead pastures can demonstrate both purebred and chimeric crossbreeding.
   - `items.json` / `status.json`: add a showcase relic/status (`chimera_charm` / `chimeric_blessing`) with a declarative Layer-3 `speciesCompatibilityOverrides` rule (`porcine + bovine -> synthesisMode: 'blend_parents'`, `bypassOntologyGate: false`, and a mythical `human + bovine -> raceId: 'minotaur'` curse example with `bypassOntologyGate: true`).

### Step 8 — Authentic Live-Pipeline Verification Suite & SSOT Regeneration
- Create `/src/tests/task_222_6_emergent_reproduction.test.ts` exercising **real gameplay pipelines** (zero synthetic `DnD35EntityData` shortcut blobs!).
- Update `docs/ssot/ssot_console.json`, run `bun scripts/map-codebase.ts`, update `docs/MILESTONES.md` & `docs/ARCHITECTURE.md`, and run all 8 stages of `./verify.sh`.

---

## 6. Authentic Live-Pipeline Test Strategy

Every integration test in `/src/tests/task_222_6_emergent_reproduction.test.ts` runs against real loaded `default` campaign + D&D 3.5e ruleset data (`loadCampaign` / `createInitialGameState` / `spawnEntity` / `applyCharacterCreationToPlayer` / real `equip` / real `assignEntityToPasture` / real `processAITurn` / real `serializeGameState` + `deserializeGameState`):

1. **Layer-3 Runtime Compatibility Overrides & `sourcePath` Revocation:**
   - Register a world/area curse (`sourcePath: 'ritual:minos_curse'`, `bypassOntologyGate: true`, `speciesA: 'human'`, `speciesB: 'bovine'`, `outcomes: [{ raceId: 'minotaur' }]`) → verify `resolveReproductionAttempt` succeeds (even across sentient+beast gate!) and `deliverDueGestation` spawns a live D&D 3.5e `minotaur` directly via `raceId` with **no** `campaign.entities['minotaur']` template and proper Large footprint.
   - Verify `revokeRuntimeSpeciesCompatibilityRulesByPathPrefix(state, 'ritual:minos_curse')` immediately restores baseline rejection.
   - Verify a higher-priority Layer-3 bloodline curse overriding `human_same` beats the static `human_same` rule on identical specificity, and expires cleanly at `expiresAtTurn`.
   - Verify safety invariants: `bypassOntologyGate: true` NEVER bypasses `fertilityMode === 'off'`, juvenile stage (`canReproduce: false`), or active contraception (`fertility: -100` modifier).
   - Verify equipped artifact (`ItemDefinition.speciesCompatibilityOverrides`) and active status effect (`StatusEffectDefinition.speciesCompatibilityOverrides`) inject rules automatically when carried/active on either parent.
2. **Dynamic Parent-Blending (`synthesisMode: 'blend_parents'`) & Wild Shape Survival:**
   - Breed a live `farm_pig` (male, `species:porcine`) + `dairy_cow` (female, `species:bovine`) under a Layer-3 `synthesisMode: 'blend_parents'` rule → advance turns → `deliverDueGestation` produces a living `"Cow-Pig"` hybrid with:
     - Unioned `species:bovine` + `species:porcine` + `lifecycle:hybrid` tags,
     - Inherited `milk` husbandry yield (`HusbandryComponent.customProfile`) + omnivore feed tags,
     - Blended D&D 3.5e ability scores / natural weapons / permanent `PropertyOverlayLayer` (`source: 'lifecycle:hybrid_blend'`).
   - Apply `applyWildShapeForm` followed by `revertWildShapeForm` (and tick timed overlays via `tickControllerLinksAndOverlays`) on the hybrid → assert the permanent `lifecycle:hybrid_blend` layer survives intact!
3. **Pasture-Zone AI, Manual `'breed'` Verb & Bounded Autonomous Catch-Up:**
   - Assign `dairy_cow` + `homestead_bull` to a `PastureZone` (`carryingCapacity: 3`).
   - Run 20 turns of `processAITurn` (`wander` + `follow` checks): verify animals inside the pasture stay strictly within `pasture.cells`, a displaced animal paths back into `pasture.cells`, and neither animal abandons the pasture to follow the player.
   - Execute manual `executeHusbandryVerb(state, playerId, 'breed', cowId)` → verify auto-mate discovery conceives a calf; verify newborn calf auto-enrolls into the same `PastureZone`.
   - Advance 30 days via `applyPastureHusbandryCatchUp` → verify autonomous breeding respects `carryingCapacity` (never overflows past cap) and is strictly idempotent on repeated catch-up calls at the same turn.
4. **Immutable Genealogy Graph & Save/Load Round-Trip:**
   - Build a 3-generation family tree (Gen-0 founders → Gen-1 siblings → Gen-2 cousins) through real `deliverDueGestation` / `hatchIncubatingEgg`.
   - Kill & remove a Gen-0 founder and sever all `SocialGraphComponent` bonds → verify `GameState.genealogy` still retains the founder and full DAG.
   - Verify `getAncestors`, `getDescendants`, `getBloodRelatives` (unbounded and `maxGenerations: 1` vs `2`), and `getBloodRelativeDetails` (accurate `upwardSteps`, `downwardSteps`, `degree`) — plus cycle-safe termination on diamond pedigrees.
   - Round-trip through `serializeGameState` → `JSON.stringify` → `JSON.parse` → `deserializeGameState` → verify `genealogy`, `runtimeSpeciesCompatibilityRules`, hybrid `PropertyOverlayComponent`, and `nextEntityId > maxGenealogyEntityId` survive intact.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

- **P1. `resolveEffectiveEntityDataWithOverlays` Double-Application Trap (`wild_shape.ts:327`):**
  - Currently `wild_shape.ts:327` constructs `layersToApply = [topLevelAsLayer, ...(overlay.layers ?? [])]`. If `composePropertyOverlayComponent` puts every layer inside `overlay.layers` AND copies top-level fields onto `overlay`, `wild_shape.ts:327` would apply the highest-priority layer **twice** (doubling any `statModifiers`)!
  - **Resolution:** In `composePropertyOverlayComponent`, keep only `type`, `source`, `priority`, and `layers` on multi-layer/normalized overlays (or update `resolveEffectiveEntityDataWithOverlays` to check `if (overlay.layers && overlay.layers.length > 0) return sorted(overlay.layers)` — using the top-level fields ONLY when `overlay.layers` is undefined/empty). Doing BOTH guarantees zero double-application and 100% compatibility with legacy single-layer overlays!
- **P2. `resolveReproductionAttempt` Species Extraction Before Ontology Rejection:**
  - `resolveDnD35eReproductionParams` currently runs `evaluateDnD35eInterpersonalEligibility` *before* returning `tagsA`/`tagsB` and `fertility`/`virility` (`lifecycle_resolver.ts:285`). If we call `resolveReproductionParams` only after matching, `matchReproductionMatrixEntry` wouldn't yet have Cartridge-projected `speciesKeyA`/`tagsA` (like `type:humanoid` or `dragon_red`).
  - **Resolution:** Pass `{ bypassOntologyGate: true }` only when pre-resolving species/tags, OR cleaner: inside `resolveDnD35eReproductionParams`, compute `speciesKeyA/B` and `tagsA/B` first, and check `evaluateDnD35eInterpersonalEligibility(..., { bypassOntologyGate: options?.bypassOntologyGate })` only when `options?.skipEligibilityCheck !== true`! Even simpler: in `resolveReproductionAttempt`, call `resolveReproductionParams(..., { bypassOntologyGate: true })` to get `speciesKeyA/B`, `tagsA/B`, `fertility/virility`, then run `matchReproductionMatrixEntry` to discover `allowOntologyBypass = matched?.rule.bypassOntologyGate === true`, and THEN run the single canonical `evaluateActorInterpersonalEligibility(state, parentAId, parentBId, 'reproduction', { bypassOntologyGate: allowOntologyBypass })`! Zero duplicate eligibility runs and 100% accurate Cartridge species/tag matching!
- **P3. Livestock Auto-Enrollment Without `lifecycle → labor` Import Cycle:**
  - `pasture.system.ts` already imports `systems/lifecycle/age_stage.system.ts`, so `gestation_egg.system.ts` cannot import `pasture.system.ts`.
  - **Resolution:** Inside `finalizeNewbornOffspring`, inspect the carrier's `ControllerLinkComponent.assignedZoneId` and `state.colonyState?.pastures[zoneId]` directly (types-only imports from `types/colony.types.ts` and `types/components.types.ts`). Append `offspringId` to `pasture.assignedEntityIds` and attach `ControllerLinkComponent` via `addComponent`. Zero cycle!
- **P4. `blend_parents` Offspring When One Parent Dies Before Birth/Hatch:**
  - A father (or mother of an incubating egg) may die or leave the area between conception and delivery (`deliverDueGestation` / `hatchIncubatingEgg`)!
  - **Resolution:** During conception (in `resolveReproductionAttempt`) and egg-laying (`deliverDueGestation`), capture a compact `parentSnapshots` summary onto `GestationOutcomeSnapshot` (each parent's `speciesKey`, `raceId`, `displayName`, `speciesTags`, `bloodlineTags`, and optional `husbandryProfile`)! That way, even if a parent dies, unloads, or is evicted from `deceasedActors` before the egg hatches 30 days later, `blend_parents` AND `recordGenealogyBirth` STILL have both parents' species, tags, yields, and bloodline heritage!
- **P5. Backward Compatibility With Existing `species_compatibility.json` & M222 Tests:**
  - Every existing `SpeciesCompatibilityRule` omits `priority`, `bypassOntologyGate`, `overridesRuleId`, and `synthesisMode`. Zod `.default(...)` (`priority: 0`, `bypassOntologyGate: false`, `synthesisMode: 'template'`) guarantees 100% zero breakage for all existing JSON registries, campaigns, editor forms, and existing M222 tests.

---

### Phase 2 Implementation Plan Checklist Verification (`AGENTS.md` §1)
- [x] **Re-Evaluate Generalizations Against Concrete Design** completed (reuse contracts & explicit non-goals).
- [x] **SPOC & Reuse Table** completed (Step 1 SPOCs scheduled first + Old-Brain Eviction mapped).
- [x] **Declarative Purity & Canonical Schema Audit** completed ("New Content Mod" Litmus Test passed for all 5 behaviors).
- [x] **Cascading Effects & Dependency Check** completed (`lint:arch`, save v5, validator, default campaign).
- [x] **Authentic Live-Pipeline Test Strategy** completed (real creation/spawn/equip/pasture/AI/save pipelines).
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (P1–P5) identified and explicitly resolved.
