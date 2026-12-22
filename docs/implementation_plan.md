# Phase 2 Implementation Plan — Milestone 228: Self-Discovering In-Game Dev Console, Generic ECS Inspector & Automated Tooling Parity Gate

**Milestone:** M228 (Phase 63: Self-Adapting Dev Tools, Schema-Driven Editor & Zero-Drift Authoring)
**Status:** Phase 2 Implementation Plan — Ready for User Approval
**Based On:** `docs/research_notes.md` + User's 4 Confirmed Decisions:
1. **Command Execution Behavior:** Dev Console stays open after executing commands with live toast/status feedback and immediately refreshed telemetry, event trace, and inspector state.
2. **Actor & ECS Inspector Scope:** Read-only collapsible ECS component tree (plus ruleset provenance diagnostics) paired with a quick actor action bar.
3. **Quick Spawn Entity Hotkey (`debug.spawn_entity`):** Opens the Dev Console focused directly on the searchable Spawn Entity picker (removing hardcoded `'orc'`; programmatic `DebugSpawnEntity` without `templateId` falls back via `resolveCampaignDefaults`).
4. **`audit-dev-tools` Strictness:** Hard-fail (`exit 1`) all four parity checks in both `verify.sh` and `verify.bat`.

---

## 1. Re-Evaluated Generalizations Against Concrete Design

| Primitive / Extension | Concrete Code-Level Re-Evaluation | Reuse Contract | Explicit Non-Goals |
| :--- | :--- | :--- | :--- |
| **`DEBUG_COMMAND_REGISTRY`** (`src/core/debug_command_registry.ts`) | Confirmed clean Tier-1 SPOC: every `IntentType.Debug*` maps to a declarative descriptor with optional Zod `paramsSchema` (carrying `zRef(...)` metadata), category (`world`, `spawners`, `time`, `actor`, `social`), optional `shortcutCommandId`, optional `isActive(state, actorId)`, and `buildIntent(actorId, params, state)`. Drives both UI auto-generation and `audit-dev-tools` Check 4. | `export interface DebugCommandDescriptor<TParams extends z.ZodRawShape = z.ZodRawShape>` + `export const DEBUG_COMMAND_REGISTRY: ReadonlyArray<DebugCommandDescriptor>`. Pure functions; zero DOM/Preact imports (downward-clean in `src/core/`). | Never merges into gameplay `CommandCatalog` (only references optional `shortcutCommandId`). Never evaluates arbitrary JS strings or mutates `GameState` directly. |
| **`RulesetContract.getDebugActorDiagnostics?` & `restoreActorResourcesForDebug?`** (`src/types/ruleset.types.ts`) | Confirmed strict IoC boundary: Console UI renders `DebugActorDiagnosticsDTO` sections (`headerSummary`, `derivedStats`, `spellbooks`, `provenanceGroups`, `activeRules`, `selfTags`) and `processDebugHealAndRestore` invokes `restoreActorResourcesForDebug?` without a single `rulesetId` check or D&D 3.5e import in Tier 1. | Pure JSON-serializable DTO returned by `getDebugActorDiagnostics?(state: Readonly<GameState>, entityId: EntityId): DebugActorDiagnosticsDTO \| null`; pure immutable state transform returned by `restoreActorResourcesForDebug?(state: GameState, entityId: EntityId): GameState`. | Never leaks mutable DAG cache objects or D&D 3.5e internal types across the boundary. Classic ruleset omits both optional hooks with zero warnings. |
| **Generic Live ECS Tree Renderer** (`src/rendering/ui/modals/debug/DebugActorInspectorTab.tsx`) | Confirmed zero-drift: iterates `Object.entries(state.components.get(selectedEntityId) ?? {})` sorted alphabetically by `ComponentType`, wrapping each component in `<Accordion />` with key-count badge and pretty-printed read-only JSON, plus a compact **Quick Actor Action Bar** above it. | Accepts `{ state, playerId, selectedEntityId, onSelectEntity, onExecuteIntent }`. Automatically inspects every future ECS component without UI edits. | Strictly read-only JSON view (no inline raw-ECS mutation); every mutation dispatches a typed `IntentType.Debug*` intent. |
| **Transient `debugConsoleFocus` slice** (`src/rendering/ui/core/ui_store.ts`) | Confirmed minimal & consistent with `settingsInitialTab` and `helpContextOverride`: lets `shortcut_input.ts` (`debug.spawn_entity`) open `UIMode.Debug` focused on `tab: 'commands', commandId: 'debug_spawn_entity'` without touching serializable `GameState`. | `uiStore.requestDebugConsoleFocus({ tab, commandId?, targetEntityId? })` + `uiStore.clearDebugConsoleFocus()`. | Never persisted in saves or `GameState`. |
| **Schema-Driven Debug Parameter Form** (`src/rendering/ui/modals/debug/DebugCommandCard.tsx`) | Confirmed high-leverage reuse: inspects each field of `descriptor.paramsSchema.shape` via `unwrapZodFieldSchema`, rendering `<SearchableCombobox />` (backed by `getReferenceOptions('', state.campaign, '', refKind)`) for `zRef(...)` fields, `<Select>` for `z.ZodEnum`, `<Input type="number">` for `z.ZodNumber`, `<Checkbox>` for `z.ZodBoolean`, and `<Input>` for `z.ZodString`. | Pure Preact component bound to `DebugCommandDescriptor` + `GameState`; validates params with `paramsSchema.safeParse(raw)` before building & dispatching the intent. | Does NOT import `EditorController` or `editorStore`; scoped strictly to flat parameter objects (no nested recursive editor trees needed for debug commands). |
| **Modular Parity Gate** (`scripts/audit-dev-tools.ts`) | Confirmed clean & testable: exports 4 pure check functions (`auditCampaignRegistryParity`, `auditZodFormCoverage`, `auditZRefParity`, `auditDebugConsoleParity`) plus `runDevToolsAudit()` CLI runner with `import.meta.main` guard so tests can run both positive and negative fixtures directly. | Returns structured `{ checkId, title, ok, summary, violations: ReadonlyArray<string> }` reports; CLI exits `0` iff all 4 pass, else `1`. | Pure static + in-memory schema/source verification (<2s); does not launch headless browsers or replace `scripts/run-validator.ts`. |

---

## 2. SPOC & Reuse Table (with Step 1 Ordering & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Step 1A:** Debug Intents, Ruleset Debug Hooks & Turn-Budget Exhaustiveness | **Extend** `src/types/intents/{intent.enum,debug.intents,intent.union}.ts`, `src/actions/debug.actions.ts`, `src/types/ruleset.types.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts` | All debug handlers, `action.registry.ts`, `DEBUG_COMMAND_REGISTRY`, D&D 3.5e turn budget | Prevents unhandled `IntentType.Debug*` or accidental action-cost consumption in D&D 3.5e. |
| **Step 1B:** `PresentationDomain.Debug` State-Diff Dirtying | **Fix** `markDirtyFromStateDiff` in `src/core/presentation_queue.ts` | `updateState()` (`src/core/game-loop.ts`) → `uiStore.syncFromPresenter` → `DebugOverlay` | Fixes silent staleness when immediate debug intents mutate `bounties`, `events`, `macroWorld`, or non-FOV entities while `UIMode.Debug` stays open. |
| **Step 1C:** Declarative `DEBUG_COMMAND_REGISTRY` & `uiStore` Focus Bridge | **Create** `src/core/debug_command_registry.ts`; **Extend** `src/rendering/ui/core/ui_store.ts` & `src/core/input/shortcut_input.ts` | `DebugCommandsTab`, `DebugCommandCard`, `DebugSocialTab`, `shortcut_input.ts`, `scripts/audit-dev-tools.ts` | **Old-Brain Eviction:** Evicts hardcoded `debug.spawn_entity` → blind `'orc'` spawn in `shortcut_input.ts` & `debug_handlers.actions.ts`. |
| **Step 2 (Task 228.2):** World, Clock, Teleport, Spawner, Actor, Social & Piety Handlers | **Extend** `src/actions/debug_handlers.actions.ts`; **Create** `src/actions/debug_actor_handlers.actions.ts`; **Extend** `src/actions/action.registry.ts`; **Create** `src/rulesets/dnd35e/cartridge/dnd35e_debug_diagnostics.ts` | `dispatchAction` (`action.registry.ts`), `DnD35eRuleset` | Routes 100% through canonical SPOCs: `resolveCampaignDefaults`, `spawnEntity`, `spawnItem`, `processChangeAreaIntent`, `executeSpatialDisplacement`, `advanceWorldTimeBulk`, `advanceMacroWorldTicks`/`applyMacroTickBatchToGameState`, `refreshActorAndEquipmentResourcePools`, `ruleset.restoreActorResourcesForDebug`, `ruleset.grantActorXp`, `addEntityCurrency`, `applyStatusEffect`/`removeStatusEffect`, `satisfyActorNeed`/`recalculateActorMood`, `recordDeityFavorDelta`/`upsertActorReligion`. |
| **Step 3 (Task 228.1 & 228.3 UI):** Tabbed Dev Console & Tokenized CSS | **Refactor** `src/rendering/ui/modals/DebugOverlay.tsx`; **Create** `src/rendering/ui/modals/debug/{DebugTelemetryTab,DebugCommandsTab,DebugCommandCard,DebugActorInspectorTab,DebugSocialTab}.tsx`; **Extend** `src/styles/views/modals.css` (+ `.ui-tabs__badge` in `Tabs.tsx`/`primitives.css`) | `UIMode.Debug` modal mount | **Old-Brain Eviction:** Eliminates all 8 inline `style={{ ... }}` attributes in `DebugOverlay.tsx`, hardcoded 5-component inspector ceiling, and 475-line monolith. |
| **Step 4 (Task 228.3 Gate):** Automated Tooling Parity Gate (`lint:devtools`) | **Create** `scripts/audit-dev-tools.ts`; **Extend** `package.json`, `verify.sh`, `verify.bat` (preserving CRLF) | CI / local verification scripts + unit tests | Locks in permanent zero-drift parity across schemas, `CAMPAIGN_SCHEMA_REGISTRY`, `ZodFormRenderer`, `zRef`, `DEBUG_COMMAND_REGISTRY`, and hardcoded content IDs. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| Dev Console command cards & parameter pickers | Hand-coding 18 bespoke JSX forms in `DebugOverlay.tsx` | `DEBUG_COMMAND_REGISTRY` entries with Zod `paramsSchema` using `zRef('entity' \| 'item' \| 'area' \| 'status' \| 'faction' \| 'deity' \| 'currency')`, rendered by `<DebugCommandCard />` via `getReferenceOptions` + `<SearchableCombobox />` | **YES** — any custom campaign record appears immediately in live searchable pickers. |
| Event trace filter pills | Hardcoded `['All', 'Triggers', 'Reactions', 'Deeds']` array | Dynamic derivation from `Object.values(GameEventType)` with live buffered event counts | **YES** — any new `GameEventType` is filterable automatically. |
| Live ECS Component Inspector | Fixed JSX sections for `AI`/`Schedule`/`Religion`/`SocialGraph` only | Dynamic iteration over `Object.entries(state.components.get(entityId) ?? {})` rendered as `<Accordion />` trees (preserving rich AI/Schedule/Social summary above) | **YES** — any new ECS component renders automatically. |
| D&D 3.5e derived stats, provenance & spell-slot restore | `if (state.campaign.manifest.rulesetId === 'dnd35e')` inside `DebugOverlay` or `debug_actor_handlers.actions.ts` | Optional `RulesetContract.getDebugActorDiagnostics?` & `restoreActorResourcesForDebug?` hooks | **YES** — zero Tier-1 Cartridge coupling; future rulesets plug in cleanly. |
| Automated parity verification | Static allowlists of filenames or intent strings in `audit-dev-tools.ts` | Live reflection over `CampaignDataSchema.shape`, `CAMPAIGN_SCHEMA_REGISTRY`, `resolveCartridgeSchemaForPath`, `CORE_EDITOR_REFERENCE_KINDS`, `Object.values(IntentType)`, and `DEBUG_COMMAND_REGISTRY` | **YES** — adding any new schema field, `zRef`, or `IntentType.Debug*` automatically enters enforcement. |

---

## 4. Concrete Step-by-Step Implementation Specification & Integration Snippets

### Step 1A — Debug Intents, Action Creators & `RulesetContract` Hooks
1. **`src/types/intents/intent.enum.ts`:** Add 13 new `IntentType` members:
   ```ts
   DebugSpawnItem = 'DebugSpawnItem',
   DebugTeleport = 'DebugTeleport',
   DebugAdvanceClock = 'DebugAdvanceClock',
   DebugMacroWorldAction = 'DebugMacroWorldAction',
   DebugHealAndRestore = 'DebugHealAndRestore',
   DebugGrantXp = 'DebugGrantXp',
   DebugGrantCurrency = 'DebugGrantCurrency',
   DebugManageStatus = 'DebugManageStatus',
   DebugResetNeedsMood = 'DebugResetNeedsMood',
   DebugAdjustFactionStanding = 'DebugAdjustFactionStanding',
   DebugAdjustPiety = 'DebugAdjustPiety',
   DebugClearBounties = 'DebugClearBounties',
   DebugDespawnEntity = 'DebugDespawnEntity',
   ```
2. **`src/types/intents/debug.intents.ts`:**
   - Extend `DebugSpawnEntityIntent` with optional `{ readonly templateId?: string | undefined; readonly count?: number | undefined; readonly targetX?: number | undefined; readonly targetY?: number | undefined; readonly targetZ?: number | undefined }`.
   - Extend `DebugPromoteIntent` with optional `{ readonly targetEntityId?: EntityId | undefined }`.
   - Define strongly typed interfaces (all `readonly isImmediate: true`, honoring `exactOptionalPropertyTypes: true`) for all 13 new intents:
     - `DebugSpawnItemIntent`: `{ itemId: string; count?: number; toInventory?: boolean }`
     - `DebugTeleportIntent`: `{ areaId: string; x?: number; y?: number; z?: number; targetEntityId?: EntityId }`
     - `DebugAdvanceClockIntent`: `{ mode: 'hours' | 'phase' | 'next_day' | 'next_season' | 'next_festival'; hours?: number; phaseId?: 'dawn' | 'day' | 'dusk' | 'night' }`
     - `DebugMacroWorldActionIntent`: `{ mode: 'macro_tick' | 'spawn_weather' | 'clear_weather'; ticks?: number; weatherKind?: string }`
     - `DebugHealAndRestoreIntent`: `{ targetEntityId?: EntityId }`
     - `DebugGrantXpIntent`: `{ targetEntityId?: EntityId; amount: number; triggerLevelUp?: boolean }`
     - `DebugGrantCurrencyIntent`: `{ targetEntityId?: EntityId; amount: number; denominationId?: string }`
     - `DebugManageStatusIntent`: `{ targetEntityId?: EntityId; action: 'apply' | 'clear' | 'clear_all'; statusId?: string; duration?: number }`
     - `DebugResetNeedsMoodIntent`: `{ targetEntityId?: EntityId }`
     - `DebugAdjustFactionStandingIntent`: `{ targetEntityId?: EntityId; factionId: string; delta: number }`
     - `DebugAdjustPietyIntent`: `{ targetEntityId?: EntityId; deityId?: string; favorDelta?: number; clearPenance?: boolean; clearWrath?: boolean }`
     - `DebugClearBountiesIntent`: `{ targetEntityId?: EntityId; jurisdictionId?: string }`
     - `DebugDespawnEntityIntent`: `{ targetEntityId: EntityId }`
   - Add all 13 intent types to `Intent` union in `src/types/intents/intent.union.ts` and add typed action creators in `src/actions/debug.actions.ts` (using conditional spreads so no explicit `undefined` keys are emitted).
3. **`src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts` (lines 382–386 & 573–577):**
   - Add all 13 new `IntentType.Debug*` cases alongside the existing 5 debug cases in both switches so debug intents always resolve as immediate zero-cost actions.
4. **`src/types/ruleset.types.ts`:**
   ```ts
   export interface DebugDiagnosticsMetric {
     readonly label: string;
     readonly value: string;
   }

   export interface DebugDiagnosticsSpellbookSummary {
     readonly classId: string;
     readonly casterLevel: number;
     readonly slotsSummary: ReadonlyArray<string>;
     readonly preparedCount?: number | undefined;
     readonly knownCount?: number | undefined;
   }

   export interface DebugDiagnosticsProvenanceEntry {
     readonly targetStat: string;
     readonly bonusType: string;
     readonly value: number;
     readonly sourcePath: string;
   }

   export interface DebugDiagnosticsProvenanceGroup {
     readonly groupKey: string;
     readonly entries: ReadonlyArray<DebugDiagnosticsProvenanceEntry>;
   }

   export interface DebugActorDiagnosticsDTO {
     readonly rulesetLabel: string;
     readonly headerSummary: string;
     readonly derivedStats: ReadonlyArray<DebugDiagnosticsMetric>;
     readonly spellbooks?: ReadonlyArray<DebugDiagnosticsSpellbookSummary> | undefined;
     readonly provenanceGroups: ReadonlyArray<DebugDiagnosticsProvenanceGroup>;
     readonly activeRules: ReadonlyArray<string>;
     readonly selfTags: ReadonlyArray<string>;
   }
   ```
   - Add optional hooks on `RulesetContract`:
     ```ts
     getDebugActorDiagnostics?(state: Readonly<GameState>, entityId: EntityId): DebugActorDiagnosticsDTO | null;
     restoreActorResourcesForDebug?(state: GameState, entityId: EntityId): GameState;
     ```

### Step 1B — `PresentationDomain.Debug` State-Diff Dirtying (`src/core/presentation_queue.ts`)
- Inside `markDirtyFromStateDiff(prev, next)`:
  1. In the `if (prev.uiMode !== next.uiMode)` block: add `if (prev.uiMode === UIMode.Debug || next.uiMode === UIMode.Debug) { this.markDirty(PresentationDomain.Debug); }`.
  2. Add a targeted `if (next.uiMode === UIMode.Debug)` block marking `PresentationDomain.Debug` dirty whenever any inspected slice changed (`components`, `entities`, `map`, `events`, `messages`, `globalTurn`, `currentAreaId`, `bounties`, `socialSecrets`, `socialHooks`, `deceasedActors`, `macroWorld`).

### Step 1C — `DEBUG_COMMAND_REGISTRY` & `uiStore` Focus Bridge
1. **`src/core/debug_command_registry.ts`:**
   - Export `DebugCommandCategory = 'world' | 'spawners' | 'time' | 'actor' | 'social'`, `DebugConsoleTabId = 'telemetry' | 'commands' | 'inspector' | 'social'`, `DebugCommandDescriptor`, `DEBUG_COMMAND_REGISTRY`, and lookup helper `getDebugCommandById(id)`.
   - Register all **18** `IntentType.Debug*` commands (`DebugRevealMap`, `DebugGodMode`, `DebugSpawnEntity`, `DebugSpawnItem`, `DebugTeleport`, `DebugAdvanceClock`, `DebugMacroWorldAction`, `DebugFastForwardSchemes`, `DebugHealAndRestore`, `DebugGrantXp`, `DebugGrantCurrency`, `DebugManageStatus`, `DebugResetNeedsMood`, `DebugPromote`, `DebugDespawnEntity`, `DebugAdjustFactionStanding`, `DebugAdjustPiety`, `DebugClearBounties`) with declarative Zod `paramsSchema` (using `zRef('entity' | 'item' | 'area' | 'status' | 'faction' | 'deity' | 'currency')`), `shortcutCommandId` where bound (`'debug.reveal_map'`, `'debug.god_mode'`, `'debug.spawn_entity'`), and live `isActive?(state, actorId)` callbacks for toggle commands (`DebugRevealMap` → `state.map.isFullyExplored === true`, `DebugGodMode` → `getComponent(state, actorId, ComponentType.GodMode) !== undefined`).
2. **`src/rendering/ui/core/ui_store.ts`:**
   - Add `DebugConsoleFocusRequest = { readonly tab: DebugConsoleTabId; readonly commandId?: string | undefined; readonly targetEntityId?: EntityId | undefined }` and `debugConsoleFocus: DebugConsoleFocusRequest | null` to `UIStoreSnapshot`, plus `requestDebugConsoleFocus(req)` and `clearDebugConsoleFocus()`.
3. **`src/core/input/shortcut_input.ts` & `src/core/input/command_catalog.ts`:**
   - In `handleGameShortcutKey`: intercept `debug.spawn_entity` (when `getDebugModeEnabled()` is true) before `SHORTCUT_BINDINGS`: call `uiStore.requestDebugConsoleFocus({ tab: 'commands', commandId: 'debug_spawn_entity' })`, and if `getGameState().uiMode !== UIMode.Debug`, dispatch `createToggleDebugAction(playerEntityId)`.
   - Update `debug.spawn_entity` description in `command_catalog.ts` to `"Open Dev Console focused on the Spawn Entity picker."`.

### Step 2 — Debug Action Handlers & D&D 3.5e Diagnostics Adapter (Task 228.2)
1. **`src/actions/debug_handlers.actions.ts` (World, Clock, Teleport & Spawner Handlers — kept `< 280` lines):**
   - `processDebugRevealMap`, `processDebugGodMode` (preserved).
   - `processDebugSpawnEntity(state, intent)`: resolves `templateId = intent.templateId ?? resolveCampaignDefaults(state.campaign).hostileTemplateId ?? Object.keys(state.campaign.entities).find((id) => id !== 'player')`, validates existence in `state.campaign.entities`, spawns `clampedCount` (`1..20`) entities on requested `(targetX, targetY, targetZ)` or nearest walkable unoccupied ring around `intent.entityId` via `spawnEntity` + `addActor`. Zero hardcoded `'orc'`!
   - `processDebugSpawnItem(state, intent)`: validates `intent.itemId` in `state.campaign.items`, spawns `clampedCount` (`1..20`) via `spawnItem`; if `intent.toInventory !== false`, appends to `InventoryComponent.items` (creating or cloning immutably); otherwise places on tile via `PositionComponent` + `spatialIndex` helper.
   - `processDebugTeleport(state, intent)`:
     - Cross-area (`intent.areaId !== state.currentAreaId`): validates `state.campaign.areas[intent.areaId]`, routes through `processChangeAreaIntent(state, { type: IntentType.ChangeArea, entityId: targetId, targetAreaId: intent.areaId, targetX: intent.x, targetY: intent.y, targetZ: intent.z })`.
     - Same-area: computes target tile (using `intent.x/y/z` if provided, or nearest walkable unoccupied tile from target/player) and routes through `executeSpatialDisplacement(state, targetId, dest, { mode: 'teleport', isForced: false, provokesAoO: false })` + sets `fovNeedsUpdate: true`.
   - `processDebugAdvanceClock(state, intent)`: computes `turnsDelta` from `mode`:
     - `'hours'`: `Math.max(1, Math.min(240, intent.hours ?? 1)) * turnsPerHour`
     - `'phase'`: `computeTurnsUntilPhase(state, intent.phaseId ?? 'dawn')`
     - `'next_day'`: remaining turns until next day boundary via `readCalendarContext(state)`
     - `'next_season'`: remaining turns until next season boundary via `readCalendarContext(state)`
     - `'next_festival'`: turns until next configured festival day in calendar config (or informative message if campaign has no festivals)
     - Executes via `advanceWorldTimeBulk(state, turnsDelta, { reason: 'debug_clock' })`.
   - `processDebugMacroWorldAction(state, intent)`:
     - `'macro_tick'`: calls `buildMacroSimContextWithRuleset(state)` + `advanceMacroWorldTicks(...)` + `applyMacroTickBatchToGameState(...)` for `ticks` (`1..30`).
     - `'spawn_weather'` / `'clear_weather'`: creates/clears active regional weather front in `state.macroWorld` / area weather state and invalidates outdoor temperature cache cleanly.
   - `processDebugFastForwardSchemes(state, intentFF)` (preserved).
2. **`src/actions/debug_actor_handlers.actions.ts` (Actor, Social, Crime & Piety Handlers — kept `< 280` lines):**
   - `processDebugHealAndRestore(state, intent)`: restores `Fighter.hp = maxHp`, clears nonlethal damage if present, calls `refreshActorAndEquipmentResourcePools(nextState, targetId)`, and invokes `ruleset.restoreActorResourcesForDebug?.(nextState, targetId)`.
   - `processDebugGrantXp(state, intent)`: invokes `ruleset.grantActorXp(state, targetId, amount)` (when `triggerLevelUp` is true and amount is 0, computes XP needed for next threshold or grants a positive debug delta).
   - `processDebugGrantCurrency(state, intent)`: resolves denomination via `intent.denominationId` and `toBaseUnits`, applies via `addEntityCurrency(state, targetId, baseUnits)`.
   - `processDebugManageStatus(state, intent)`: routes `'apply'` through `applyStatusEffect(state, targetId, intent.statusId, intent.duration ?? 20)`, `'clear'` through `removeStatusEffect(state, targetId, intent.statusId)`, and `'clear_all'` removing every active status via `removeStatusEffect`.
   - `processDebugResetNeedsMood(state, intent)`: maximizes every active need via `satisfyActorNeed`, clears negative timed thoughts & active mental breaks, and recomputes mood via `recalculateActorMood` / `evaluateEntityPsychologyMood`.
   - `processDebugPromote(state, intent)`: uses `intent.targetEntityId` when provided (falling back to nearest non-player actor) and routes through `promoteEntity`.
   - `processDebugDespawnEntity(state, intent)`: refuses `isPlayerEntity(state, intent.targetEntityId)` with clear system message; otherwise cleanly removes entity from `entities`, `components`, `spatialIndex`, and scheduler (`removeActor`).
   - `processDebugAdjustFactionStanding(state, intent)`: updates `MemoryComponent.factionStandings[intent.factionId]` immutably (clamped to canonical standing bounds).
   - `processDebugAdjustPiety(state, intent)`: attaches/switches deity via `upsertActorReligion` when `deityId` specified, applies `recordDeityFavorDelta` when `favorDelta` non-zero, and clears `penanceDebt` / `wrathUntilTurnByDeity` when `clearPenance` / `clearWrath` toggled.
   - `processDebugClearBounties(state, intent)`: removes matching entries from `state.bounties` (filtered by `targetEntityId` and optional `jurisdictionId`).
3. **`src/actions/action.registry.ts`:** Wire all 13 new `IntentType.Debug*` cases + updated `DebugSpawnEntity` / `DebugPromote` signatures cleanly into `dispatchAction`.
4. **`src/rulesets/dnd35e/cartridge/dnd35e_debug_diagnostics.ts`:**
   - `getDnD35eDebugActorDiagnostics(state, entityId)`: runs `evaluateDnD35eEntityDAG(state, entityId)` and `buildEffectProvenanceIndex(dag.activeModifiers)` to project `headerSummary` (race, classes/levels, ECL, alignment), `derivedStats` (HP, AC/Touch/Flat-Footed, BAB, Fort/Ref/Will, Speed, STR/DEX/CON/INT/WIS/CHA), `spellbooks` (slots remaining/max per spell level), `provenanceGroups` (grouped by top-level `sourcePath` prefix, capped cleanly), `activeRules` (`ruleOverrides`), and `selfTags`.
   - `restoreDnD35eActorResourcesForDebug(state, entityId)`: delegates to `finalizeEightHourRestRecovery` + full spell-slot/pool recharge and clears ability damage/drain/fatigue cleanly.
   - Wire both hooks onto `DnD35eRuleset` in `src/rulesets/dnd35e/cartridge/dnd35e_ruleset.ts`.

### Step 3 — Tabbed Dev Console UI & CSS Token Migration (Task 228.1 & 228.3)
- Split `src/rendering/ui/modals/DebugOverlay.tsx` (`< 180` lines) into a slim shell hosting:
  - Header summary strip (Area ID, World Clock/Season/Turn badges, Active Ruleset badge, God Mode / Map Revealed active indicators).
  - `<Tabs />` with 4 tabs:
    1. `telemetry` — **`DebugTelemetryTab.tsx`** (`< 200` lines): Rolling Perf Telemetry cards + dynamic `GameEventType` filter pills (`All` + every `Object.values(GameEventType)` with live event count badges, toggling active event-type filters) + substring search box + styled event trace ledger (triggers, reactions, deeds, standard events).
    2. `commands` — **`DebugCommandsTab.tsx`** (`< 160` lines) + **`DebugCommandCard.tsx`** (`< 220` lines): Categorized cards (`World & Map`, `Spawners`, `Time & Weather`, `Progression & Vitals`) auto-generated from `DEBUG_COMMAND_REGISTRY`. Displays live `<Keycap />` shortcut badge (when `shortcutCommandId` is set), active toggle `<Badge>` (`isActive`), schema-driven controls (`<SearchableCombobox />` for `zRef(...)`, `<Select>` for enums, `<Input>` for numbers/strings, `<Checkbox>` for booleans), and **Execute** button that validates via `paramsSchema.safeParse`, dispatches `queuePlayerIntent(intent)`, pushes a concise `toastService` confirmation, and keeps `UIMode.Debug` open! Consumes `debugConsoleFocus` to auto-switch tabs & focus the target command (`debug_spawn_entity`).
    3. `inspector` — **`DebugActorInspectorTab.tsx`** (`< 240` lines): Entity target selector (`Player`, cursor tile entities, plus `<SearchableCombobox />` over all active entities in the current area), **Quick Actor Action Bar** (`Full Heal & Restore`, `Grant +1000 XP`, `Reset Needs & Mood`, `Promote`, `Teleport Player To`, `Despawn` disabled for player), optional **Ruleset Diagnostics & Provenance** `<Accordion />` (calling `getRuleset(state.campaign.manifest.rulesetId).getDebugActorDiagnostics?.(state, selectedId)`), preserved rich AI/Schedule/Social summary for the selected actor, and **Generic Live ECS Component Tree** iterating every `[componentType, compValue]` on `state.components.get(selectedId)` inside collapsible `<Accordion />` sections with key-count `<Badge>` and formatted `<pre className="ui-debug-json">`.
    4. `social` — **`DebugSocialTab.tsx`** (`< 220` lines): Auto-rendered command cards for `category === 'social'` (`Adjust Faction Standing`, `Adjust Deity Piety / Penance`, `Clear Bounties`) paired with the live readouts for Player Renown/Piety/Invariants, Bounties & Warrants, Secrets Registry, Hooks Registry, Deceased/Afterlife Soul Archive, and cursor spatial fields.
- **Zero Inline Styles:** Move all 8 inline `style={{ ... }}` attributes out of `DebugOverlay` (and `Tabs.tsx:69` → `.ui-tabs__badge`) into semantic `.ui-debug-*` rules in `src/styles/views/modals.css` using strictly `--ui-*` CSS variables.

### Step 4 — Automated Tooling Parity Gate (`scripts/audit-dev-tools.ts`, Task 228.3)
- Create `scripts/audit-dev-tools.ts` (type-checked by `tsconfig.scripts.json`) exporting 4 pure check functions + CLI runner:
  1. **Check 1 — Campaign Schema ↔ Registry ↔ Disk Parity (`auditCampaignRegistryParity`):**
     - Verifies 100% key equality between `Object.keys(CampaignDataSchema.shape)` and `CAMPAIGN_SCHEMA_REGISTRY`.
     - Scans every campaign directory under `public/data/campaigns/*/` and verifies every on-disk `.json` file (excluding `manifest.json` metadata/known non-registry files if mapped) corresponds to a registered `CAMPAIGN_SCHEMA_REGISTRY` `file` / key without silent orphans.
  2. **Check 2 — `ZodFormRenderer` AST Coverage (`auditZodFormCoverage`):**
     - Walks every top-level `CampaignDataSchema` schema under BOTH `classic` and `dnd35e` (applying `resolveCartridgeSchemaForPath(path, schema, rulesetId)` at every node, unwrapping `ZodOptional`/`ZodNullable`/`ZodDefault`/`ZodEffects`/`ZodLazy` with cycle-safe `visited: Set<z.ZodTypeAny>`).
     - Verifies every leaf/container node resolves to a natively supported renderer (`ZodObject`, `ZodRecord`, `ZodDiscriminatedUnion`, `ZodUnion`, `ZodArray`, `ZodTuple`, `ZodString`, `ZodNumber`, `ZodBoolean`, `ZodEnum`, `ZodNativeEnum`, `ZodLiteral`).
     - Enforces a minimal, explicitly documented allowlist solely for intentionally freeform extension bags (`directorHints`, `rulesetOptions` under `classic`, `entity.rulesetData` under `classic`, opaque `item` extension keys under `classic`, and `systemContent` generic schema). Also asserts no stale allowlist entry exists!
  3. **Check 3 — `zRef` Dropdown, Indexer & Link-Auditor Parity (`auditZRefParity`):**
     - Extracts every `referenceLookup` kind from `CampaignDataSchema` + D&D 3.5e Cartridge schemas (including `keyMeta` on `z.ZodRecord`).
     - Loads real `default` (`classic`) and `dnd35e-crypt` (`dnd35e`) campaigns and verifies `getReferenceOptions('', doc, '', kind) !== null` for every single discovered kind.
     - Verifies bidirectional consistency between `CATEGORY_TO_EDITOR_REFERENCE`, `EDITOR_REFERENCE_TO_CATEGORY`, and `CAMPAIGN_SCHEMA_REGISTRY`, ensuring zero unhandled `zRef` kinds.
  4. **Check 4 — Debug Command Registry & Hardcoded Content-ID Guard (`auditDebugConsoleParity`):**
     - Verifies 100% bijective coverage between `Object.values(IntentType).filter((t) => t.startsWith('Debug'))` and `DEBUG_COMMAND_REGISTRY.map((c) => c.intentType)` (zero unregistered debug intents, zero duplicate descriptors).
     - Scans editor & debug runtime modules (`src/editor/`, `src/rendering/ui/editor/`, `src/rendering/ui/modals/DebugOverlay.tsx`, `src/rendering/ui/modals/debug/`, `src/actions/debug*.ts`, `src/core/debug_command_registry.ts`) for hardcoded campaign content-ID spawn/lookup literals (such as `'orc'`, `'goblin'`, `'health_potion'`, `'longsword'`) inside call expressions / template defaults, ignoring comments and type-only declarations.
- **Verification Pipeline Wiring:**
  - `package.json`: add `"lint:devtools": "bun scripts/audit-dev-tools.ts"`.
  - `verify.sh`: add Stage `[5c/8] Running developer tooling parity audit...` (`bun run lint:devtools`) so it hard-fails on any drift.
  - `verify.bat`: add matching `bun run lint:devtools` stage with `if errorlevel 1 exit /b 1`, preserving Windows CRLF line endings!

---

## 5. Cascading Effects & Dependency Check

- **`.dependency-cruiser.cjs` (`lint:arch`):**
  - `src/core/debug_command_registry.ts` imports only `zod`, `src/types/`, `src/actions/debug.actions.ts`, and `src/core/ecs/ecs_core.ts` (valid downward/core imports; zero UI or cartridge imports).
  - `src/actions/debug_actor_handlers.actions.ts` imports only `src/types/`, `src/core/`, `src/systems/`, and `src/rulesets/ruleset_registry.ts` (identical dependency profile to `debug_handlers.actions.ts`).
  - `src/rendering/ui/modals/debug/*.tsx` import only `preact`, `src/core/`, `src/actions/`, `src/systems/`, `src/types/`, `src/rulesets/ruleset_registry.ts`, `src/rendering/ui/primitives/`, and `src/rendering/ui/ui_utils.ts` (zero `EditorController`, zero `editorStore`, zero D&D 3.5e cartridge imports!).
  - `src/rulesets/dnd35e/cartridge/dnd35e_debug_diagnostics.ts` stays strictly inside `src/rulesets/dnd35e/`.
- **Script Type-Checking (`bun run lint:scripts`):**
  - Verify `tsconfig.scripts.json` covers `scripts/audit-dev-tools.ts` with 0 errors and zero `any`.
- **SSOT, Docs & Primitive Fingerprints (Phase 4):**
  - Update `docs/ssot/ssot_console.json` (new files: `debug_command_registry.ts`, `debug_actor_handlers.actions.ts`, `DebugTelemetryTab.tsx`, `DebugCommandsTab.tsx`, `DebugCommandCard.tsx`, `DebugActorInspectorTab.tsx`, `DebugSocialTab.tsx`) and `docs/ssot/ssot_dnd35e.json` (`dnd35e_debug_diagnostics.ts`).
  - Run `bun scripts/map-codebase.ts` to regenerate `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md` with 0 parity errors.
  - Recompute primitive fingerprints if any catalogued primitive source file was touched (`bun run scripts/recompute-primitive-fingerprints.ts ...`).
  - Mark Milestone 228 complete in `docs/MILESTONES.md` and pass all verification stages of `bash verify.sh` + `bun run lint:scripts`.

---

## 6. Authentic Live-Pipeline Test Strategy

Create **`tests/editor/m228_dev_console_and_tooling_parity.test.ts`** (splitting into a companion UI test file if needed to stay clean and readable):

1. **Headless Live-Pipeline Debug Mutator Tests (on real loaded `default` & `dnd35e-crypt` campaigns):**
   - `DebugSpawnEntity`: explicit `templateId` + `count: 2` spawns 2 real actors hydrated by `onEntitySpawned`; omitted `templateId` resolves via `resolveCampaignDefaults` with zero `'orc'` hardcoding (also verified on a synthetic campaign lacking `'orc'`).
   - `DebugSpawnItem`: `toInventory: true` promotes & adds to player inventory; `toInventory: false` drops on player/adjacent tile with `PositionComponent`.
   - `DebugTeleport`: same-area teleport updates `Position` + `spatialIndex` via `executeSpatialDisplacement`; cross-area teleport transitions `currentAreaId` cleanly via `processChangeAreaIntent` while preserving player inventory.
   - `DebugAdvanceClock`: `+1h`, `phase: 'dawn'`, `next_day`, and `next_season` advance `globalTurn` via `advanceWorldTimeBulk` with calendar progression.
   - `DebugMacroWorldAction`: `macro_tick` advances Ring-2 macro world cleanly without crashes; `spawn_weather` / `clear_weather` toggles regional weather.
   - `DebugHealAndRestore` (D&D 3.5e live caster): damages HP, expends spell slots & resource pool charges, dispatches `DebugHealAndRestore` → verifies full HP, restored spell slots, and restored pools via `DnD35eRuleset.restoreActorResourcesForDebug`.
   - `DebugGrantXp`, `DebugGrantCurrency`, `DebugManageStatus` (`apply` / `clear` / `clear_all`), `DebugResetNeedsMood`, `DebugPromote`, `DebugAdjustFactionStanding`, `DebugAdjustPiety` (favor + penance/wrath clear), `DebugClearBounties`, `DebugDespawnEntity` (removes NPC cleanly, refuses to despawn player!).
   - `PresentationDomain.Debug` dirtying: `markDirtyFromStateDiff` marks `PresentationDomain.Debug` dirty on `UIMode.Debug` transitions and mutations while open, and does NOT dirty `Debug` during normal gameplay turns (`UIMode.Game`).
2. **Preact Happy-DOM Dev Console UI & Hotkey Tests:**
   - Render `<DebugOverlay />` against live `uiStore` + `GameState` (both `default` and `dnd35e-crypt`).
   - Assert switching across all 4 tabs works and **zero** `style=` attributes exist in the rendered Dev Console DOM across every tab.
   - Assert dynamic `GameEventType` filter pills filter buffered events live.
   - Execute a parameterized command from **Commands & World** (e.g., Spawn Entity or Advance Clock) and verify `uiMode` stays `UIMode.Debug`, feedback toast fires, and refreshed state renders live.
   - Trigger `debug.spawn_entity` shortcut via `handleGameShortcutKey` → verify `uiStore.getSnapshot().debugConsoleFocus` targets `debug_spawn_entity` and opens `UIMode.Debug`.
   - Select a live D&D 3.5e entity in **Actor & ECS Inspector** → verify generic ECS `<Accordion />` sections dynamically render attached components (including an arbitrary component attached at test time) AND render the D&D 3.5e derived stats + `sourcePath` provenance section.
3. **Automated Tooling Parity Gate Tests (Positive + Negative Fixtures):**
   - Run all 4 exported checks from `scripts/audit-dev-tools.ts` against the live repo → assert 100% pass (`ok: true`, `violations.length === 0`).
   - Run each check against synthetic negative fixtures (extra unregistered `IntentType.Debug*`, missing `CAMPAIGN_SCHEMA_REGISTRY` key, unallowlisted `z.unknown()` schema node, unmapped `zRef('nonexistent_kind')`, hardcoded `'orc'` literal in scanned source) → assert every single check fails deterministically with actionable violation messages!

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **`Tabs.tsx:69` Inline Style Trap:**
   - *Risk:* `DebugOverlay` itself has zero inline styles, yet `<Tabs />` currently renders `<span style={{ marginLeft: 'var(--ui-space-1)' }}>{tab.badge}</span>` at `src/rendering/ui/primitives/Tabs.tsx:69`, which would trip a DOM test asserting zero `style=` attributes inside the Dev Console.
   - *Resolution:* Replace that single inline style with `className="ui-tabs__badge"` in `src/styles/primitives.css` (zero visual change, cleaner CSS hygiene across the whole app).
2. **Existing Shortcut / Keybind Tests Expecting Immediate Spawn on `debug.spawn_entity`:**
   - *Risk:* An existing test in `tests/` might press the `debug.spawn_entity` key and expect `IntentType.DebugSpawnEntity` directly instead of opening `UIMode.Debug` focused on Spawn Entity.
   - *Resolution:* Grep `tests/` for `debug.spawn_entity` / `debug_spawn_entity` / `DebugSpawnEntity` before editing `shortcut_input.ts` and update any affected shortcut assertion cleanly to match Confirmed Decision 3.
3. **Preventing Infinite Recursion or Stale Allowlists in `auditZodFormCoverage`:**
   - *Risk:* Cyclic `z.ZodLazy` schemas (`PrerequisiteNodeSchema`, `DnD35ModifierTagConditionSchema`) could cause stack overflow during AST traversal, or allowlists could silently rot when future schemas get typed.
   - *Resolution:* Track an active-ancestor `Set<z.ZodTypeAny>` along each traversal branch (breaking cycles cleanly), AND fail if any allowlist entry is never encountered during the audit (preventing stale allowlist rot).
4. **Orphan Export & Dead-Code Discipline (`lint:deadcode` / `lint:orphans`):**
   - *Risk:* Exporting helper functions in `scripts/audit-dev-tools.ts` or `src/actions/debug.actions.ts` that aren't imported from `src/` can trigger `lint:orphans` or `knip`.
   - *Resolution:* Keep `src/` exports strictly consumed by `DEBUG_COMMAND_REGISTRY` / UI / `action.registry.ts`, and verify `bun run lint:deadcode` + `bun run lint:orphans` pass with 0 warnings.
5. **Preserving `verify.bat` Windows CRLF Line Endings:**
   - *Risk:* Editing `verify.bat` with LF endings creates noisy full-file git diffs on Windows/Git normalization.
   - *Resolution:* Write the `lint:devtools` insertion into `verify.bat` preserving `\r\n` CRLF line endings and confirm with `git diff verify.bat`.

---

## Phase 2 Checklist Sign-Off
- [x] **Re-Evaluated Generalizations Against Concrete Design** (Section 1 — Reuse Contracts & Explicit Non-Goals)
- [x] **SPOC & Reuse Table + Step 1 Ordering + Old-Brain Eviction** (Section 2)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 3)
- [x] **Concrete Step-by-Step Implementation Specification & Integration Snippets** (Section 4)
- [x] **Cascading Effects & Dependency Check** (Section 5 — `.dependency-cruiser.cjs`, `dnd35e_turn_budget.ts`, `presentation_queue.ts`, SSOT, `lint:scripts`)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 6 — Headless + Preact Happy-DOM + Negative-Fixture Audit Tests)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 7 — 5 concrete edge cases resolved)
