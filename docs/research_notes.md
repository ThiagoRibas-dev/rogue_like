# Phase 1 Research Notes — Milestone 228: Self-Discovering In-Game Dev Console, Generic ECS Inspector & Automated Tooling Parity Gate

**Milestone:** M228 (Phase 63: Self-Adapting Dev Tools, Schema-Driven Editor & Zero-Drift Authoring)
**Status:** Phase 1 Research Pass — User Decisions Locked; Ready for Confirmation
**Reference Docs Consulted:** `AGENTS.md`, `docs/MILESTONES.md` (lines 3010–3016), `docs/ARCHITECTURE.md`, `.dependency-cruiser.cjs`, `verify.sh`, `package.json`, `src/rendering/ui/modals/DebugOverlay.tsx`, `src/styles/views/modals.css`, `src/rendering/ui/core/ui_store.ts`, `src/rendering/ui/primitives/{Tabs,Accordion,SearchableCombobox,Badge,Keycap,ModalShell,Button,FormControls}.tsx`, `src/types/intents/{debug.intents,intent.enum,intent.union}.ts`, `src/actions/{debug.actions,debug_handlers.actions,action.registry}.ts`, `src/core/{game-loop,presentation_queue}.ts`, `src/core/input/{shortcut_input,command_catalog}.ts`, `src/rulesets/dnd35e/cartridge/{dnd35e_turn_budget,dnd35e_dag_adapter}.ts`, `src/rulesets/dnd35e/modifiers/provenance.ts`, `src/rulesets/dnd35e/magic/rest_recovery.ts`, `src/types/{ruleset.types,editor_metadata.types}.ts`, `src/utils/campaign_defaults.ts`, `src/rendering/ui/editor/forms/{ZodFormRenderer,ZodFormPrimitives,zod_form_helpers}.ts(x)`, `src/rendering/ui/ui_utils.ts`, `src/editor/{campaign_link_auditor,ruleset_editor_bridge,reference_index,schema_metadata_index}.ts`, `src/constants/campaign_manifest.constants.ts`.

---

## 1. Problem Space Overview

Following Milestones 225–227 (editor stability, Cartridge Editor IoC, searchable comboboxes, navigation tiering, and upgraded visual views), three major developer-tooling gaps remain between the rapidly growing ECS/living-world engine and our in-game debugging & anti-drift workflows:

1. **Read-Only Debug Wall, Inline Style Drift & Uncatalogued Debug Commands (Task 228.1):**
   - `src/rendering/ui/modals/DebugOverlay.tsx` (475 lines — already above the 300-line `lint:filelength` threshold!) is a monolithic read-only telemetry dump with **zero interactive controls**, **8 inline `style={{ ... }}` attributes** (lines 200, 202, 208, 214, 232, 235, 246, 249), and zero event-type filtering.
   - Its inspector section (lines 272–373) manually hardcodes only 5 domains (`AI`, `Schedule`, `SocialGraph`, `Religion`, `InvariantTrack`) and only inspects entities under an active cursor tile — leaving dozens of live ECS components (`Fighter`, `CombatStats`, `Inventory`, `Equipment`, `ResourcePool`, `StatusEffects`, `Needs`, `Thoughts`, `Mood`, `Memory`, `DnD35EntityData`, `SettlementMember`, `Lifecycle`, etc.) completely invisible during playtesting.
   - Meanwhile, `Tabs.tsx` line 69 also carries a minor inline style (`style={{ marginLeft: 'var(--ui-space-1)' }}`) on tab badges that should be converted to a `.ui-tabs__badge` class so the rendered Dev Console has **zero** inline `style=` attributes.
   - **Confirmed User Decision 1:** Executing any debug command inside the tabbed Dev Console keeps the overlay open with live toast/banner feedback and immediately refreshed telemetry, event trace, and inspector state.

2. **Sparse Debug Intents & Hardcoded `'orc'` Spawning (Task 228.2):**
   - Only 5 `IntentType.Debug*` intents exist (`src/types/intents/debug.intents.ts:1–34`): `DebugRevealMap`, `DebugGodMode`, `DebugSpawnEntity`, `DebugFastForwardSchemes`, and `DebugPromote`.
   - `processDebugSpawnEntity()` (`src/actions/debug_handlers.actions.ts:50–94`) hardcodes `spawnEntity(state, 'orc', ...)` on line 83 — crashing or spawning broken fallback entities on any custom campaign that does not define an `'orc'` template!
   - `src/core/input/shortcut_input.ts:83` binds `debug.spawn_entity` (`Alt+E`) directly to `createDebugSpawnEntityAction`, and `DebugFastForwardSchemes` / `DebugPromote` have no UI triggers at all.
   - Developers playtesting 80+ area living-world campaigns (`realms-of-shroudgarde`) and D&D 3.5e campaigns (`dnd35e-crypt`) lack in-game controls for Area/Coord Teleport, World Clock jumps (`+1h`, Dawn, Night, Next Day/Season/Festival), Ring-2 Macro Tick / Weather Front triggers, Item Spawning, Full Heal + Spell Slot/Pool Restore, XP/Level-Up, Currency Grants, Status Apply/Clear, Needs & Mood Reset, Faction Standing, Deity Favor/Penance, Clearing Bounties, and Despawning entities.
   - **Confirmed User Decision 3:** Pressing the `debug.spawn_entity` hotkey outside the console opens the Dev Console focused directly on the searchable **Spawn Entity** command picker (removing hardcoded `'orc'` spawning). Programmatic/headless `DebugSpawnEntity` intents without an explicit `templateId` resolve deterministically via `resolveCampaignDefaults(state.campaign)`.

3. **Zero Ruleset Provenance Inspection & Missing Permanent Anti-Drift Gate (Task 228.3):**
   - D&D 3.5e already has canonical DAG & provenance engines (`evaluateDnD35eEntityDAG`, `buildEffectProvenanceIndex`, `finalizeEightHourRestRecovery`), yet Tier 1 `DebugOverlay` has no IoC hook on `RulesetContract` to inspect derived AC/BAB/Saves, spellbooks, active `RuleOverride`s, or `sourcePath` modifier provenance — nor a cartridge-native resource restore hook.
   - **Confirmed User Decision 2:** The Actor & ECS Inspector renders a read-only, collapsible live ECS component tree for every attached component (plus ruleset provenance diagnostics) paired with a quick actor action bar (Full Heal & Restore, Grant XP, Apply/Clear Status, Reset Needs & Mood, Promote, Teleport To, Despawn).
   - No automated parity script verifies all four drift vectors simultaneously in `verify.sh` and `verify.bat`:
     1. `CampaignDataSchema` ↔ `CAMPAIGN_SCHEMA_REGISTRY` ↔ on-disk campaign JSON keys;
     2. `ZodFormRenderer` AST coverage across Console + Cartridge (`classic` & `dnd35e`) schemas with zero unallowlisted raw-JSON fallbacks;
     3. `zRef` reference kinds ↔ `ui_utils.getReferenceOptions` ↔ `campaign_link_auditor` / `reference_index` / `EDITOR_REFERENCE_TO_CATEGORY` parity;
     4. `IntentType.Debug*` ↔ `DEBUG_COMMAND_REGISTRY` 100% coverage + zero hardcoded campaign content IDs in editor/debug code.
   - **Confirmed User Decision 4:** Hard-fail (`exit 1`) all four checks in `scripts/audit-dev-tools.ts` (`bun run lint:devtools`) wired into both `verify.sh` and `verify.bat`.

---

## 2. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Tier 1 Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| Ad-hoc debug buttons, forms & hotkey lists | **Declarative `DEBUG_COMMAND_REGISTRY`** (`src/core/debug_command_registry.ts`) | Single source of truth driving Dev Console auto-rendered command cards, Zod parameter validation, optional shortcut `<Keycap />` lookup, and `audit-dev-tools` 100% `IntentType.Debug*` coverage enforcement. Any future debug intent registers once and appears immediately in the Console. | Do NOT merge into the gameplay `CommandCatalog` (which owns global keybind chords & Settings UI); reference optional `shortcutCommandId` by string ID instead. Never store registry objects inside serializable `GameState`. | **GENERALIZE** in Tier 1 Core. |
| Parameter pickers (`entity`, `item`, `area`, `status`, `faction`, `deity`, `currency`) | **Reuse** `<SearchableCombobox />` + `getReferenceOptions()` + `zRef(...)` | Reuses the exact M227 fuzzy combobox and canonical campaign+cartridge reference resolver used by the Campaign Editor, so custom mod templates and ruleset-merged deities/effects appear automatically in-game. | Do NOT import `EditorController` or `editorStore` into the in-game Dev Console; pass live `state.campaign` directly to `getReferenceOptions`. | **REUSE EXISTING SPOC** |
| Live Entity Component Inspector | **Generic ECS Component Tree Renderer** (`DebugActorInspectorTab.tsx`) | Dynamically iterates `Object.entries(state.components.get(entityId))` keyed by `ComponentType`, so every current and future ECS component is inspectable on day one with zero UI edits. | Strictly read-only per confirmed user decision; never mutate `state.components` directly from Preact. All actor mutations route through typed `IntentType.Debug*` actions. | **GENERALIZE** in Tier 1 UI. |
| D&D 3.5e derived stats, spellbooks, `sourcePath` provenance & spell-slot restore | **`RulesetContract.getDebugActorDiagnostics?`** & **`restoreActorResourcesForDebug?`** (`src/types/ruleset.types.ts`) | Preserves strict Tier 1 Console vs. Tier 2 Cartridge IoC separation: Console renders structured `DebugActorDiagnosticsDTO` sections without importing a single D&D 3.5e file or branching on `rulesetId`. | Return pure JSON-serializable display DTOs only (never leak mutable DAG caches or internal calculator instances). Classic ruleset omits both optional hooks cleanly. | **GENERALIZE** via `RulesetContract`. |
| Debug Console focus handoff (`debug.spawn_entity` hotkey → Console Spawn picker) | **Transient `debugConsoleFocus` slice on `uiStore`** (`src/rendering/ui/core/ui_store.ts`) | Mirrors existing `settingsInitialTab` and `helpContextOverride` transient UI slices on `uiStore`, allowing hotkeys or inspector quick-links to open a specific tab/command without polluting serializable `GameState`. | Strictly transient client UI state; cleared immediately upon consumption by `DebugOverlay` and reset on `uiStore.reset()`. | **EXTEND EXISTING SPOC** (`uiStore`). |
| Automated tooling parity audit (`audit-dev-tools.ts`) | **Pure exported check suite + CLI runner** (`scripts/audit-dev-tools.ts`) | Exporting the 4 check functions alongside the CLI entrypoint lets unit tests feed synthetic negative fixtures (missing registry entry, unmapped `zRef`, hardcoded `'orc'`) to prove every gate catches real drift. | Keep strictly static + in-memory schema/source analysis (<2s runtime); do NOT duplicate headless simulation fuzzing (owned by `scripts/run-validator.ts`). | **GENERALIZE** as testable script module. |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Current Call Sites / Files | Fragmentation / Drift Found | Canonical SPOC Strategy |
| :--- | :--- | :--- | :--- |
| Fallback template resolution (replacing hardcoded `'orc'`) | `src/utils/campaign_defaults.ts` (`resolveCampaignDefaults`), `src/actions/debug_handlers.actions.ts:83` | `debug_handlers.actions.ts:83` bypasses `resolveCampaignDefaults` and hardcodes `'orc'`. | **Reuse** `resolveCampaignDefaults(state.campaign).hostileTemplateId` (with fallback to first non-player `Object.keys(state.campaign.entities)`). |
| Cross-area & same-area teleport | `src/systems/map.system.ts` (`processChangeAreaIntent`), `src/systems/movement_displacement.ts` (`executeSpatialDisplacement`) | No debug teleport exists yet; naive `Position` mutation would orphan owned inventory/companions, skip Ring-2 cohort demotion, or corrupt `spatialIndex`. | **Reuse** `processChangeAreaIntent` for cross-area teleport and `executeSpatialDisplacement(..., { mode: 'teleport', isForced: false, provokesAoO: false })` for same-area teleport. |
| World clock advancement (`+1h`, Dawn, Night, Next Day/Season/Festival) | `src/systems/world_time_skip.ts` (`advanceWorldTimeBulk`), `src/systems/world_clock.system.ts` (`computeTurnsUntilPhase`, `readCalendarContext`, `getTurnsPerDay`) | Naive `globalTurn += N` skips hourly regen, crop catch-up, festival/season transitions, and macro world sync. | **Reuse** `advanceWorldTimeBulk`, `computeTurnsUntilPhase`, and `readCalendarContext`. |
| Ring-2 Macro World tick & weather fronts | `src/systems/macro/macro_world.system.ts` (`advanceMacroWorldTicks`, `applyMacroTickBatchToGameState`), `src/systems/macro/settlement_registry.ts` (`buildMacroSimContextWithRuleset`) | No debug hook triggers macro ticks or weather fronts safely with outdoor temperature invalidation. | **Reuse** `buildMacroSimContextWithRuleset` + `advanceMacroWorldTicks` + `applyMacroTickBatchToGameState` and canonical weather field/state mutators. |
| Entity & Item spawning | `src/core/ecs/ecs_spawner.ts` (`spawnEntity`), `src/core/ecs/ecs_item_promoter.ts` (`spawnItem`), `src/core/scheduler.ts` (`addActor`), `src/core/ecs/ecs_core.ts` (`removeEntity` / despawn) | `DebugSpawnEntity` only spawns 1 hardcoded `'orc'`; no item spawner or safe non-player despawner exists. | **Reuse** `spawnEntity` + `addActor`, `spawnItem` (+ inventory attachment when `toInventory: true`), and canonical entity despawn cleanup. |
| Full Heal + Spell Slots + Scaling Resource Pools | `src/core/ecs/ecs_lifecycle.ts` (`refreshActorAndEquipmentResourcePools`), `src/rulesets/dnd35e/magic/rest_recovery.ts` (`finalizeEightHourRestRecovery`) | Restoring only `Fighter.hp = maxHp` leaves D&D 3.5e spell slots, ability damage, fatigue, and `ResourcePool` capacities depleted. | **Reuse** `refreshActorAndEquipmentResourcePools` + **Extend** `RulesetContract.restoreActorResourcesForDebug?` delegating to D&D 3.5e recovery. |
| XP Grant / Currency / Status / Needs & Mood / Religion / Bounties | `ruleset.grantActorXp`, `addEntityCurrency`/`toBaseUnits` (`currency.system.ts`), `applyStatusEffect`/`removeStatusEffect` (`status/`), `satisfyActorNeed`/`recalculateActorMood`/`evaluateEntityPsychologyMood` (`psychology/`), `recordDeityFavorDelta`/`upsertActorReligion` (`religion.system.ts`), `state.bounties` (`crime.system.ts`) | All domain systems already exist with clean pure SPOC functions; zero debug intents currently expose them. | **Route 100%** of new debug actor/social/piety handlers exclusively through these existing SPOCs. |
| `PresentationDomain.Debug` dirtying (**CRITICAL CATCH**) | `src/core/presentation_queue.ts:215–292` (`markDirtyFromStateDiff`) | `PresentationDomain.Debug` is **never** marked dirty after initial load (`!prev`)! State diffs while `uiMode === UIMode.Debug` only refreshed accidentally via `HUD`/`Log`. | **Fix SPOC** in `markDirtyFromStateDiff`: mark `PresentationDomain.Debug` dirty on `uiMode` transitions involving `UIMode.Debug` AND whenever `next.uiMode === UIMode.Debug` and inspected state slices (`components`, `entities`, `map`, `events`, `messages`, `globalTurn`, `currentAreaId`, `bounties`, `socialSecrets`, `socialHooks`, `deceasedActors`, `macroWorld`) change! |
| Exhaustive `IntentType` handling in D&D 3.5e turn budget (**CRITICAL CATCH**) | `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts:382–386, 573–577` | Both switches exhaustively enumerate every `IntentType.Debug*` with `assertNever`. | Update both switches in `dnd35e_turn_budget.ts` (or group via a shared `isDebugIntentType` / explicit case list) to treat all new `IntentType.Debug*` intents as zero-cost immediate debug intents. |

---

## 4. Three-Tier & Declarative Purity Check

### Tier Mapping
- **Tier 1 — Core Console (`src/types/`, `src/core/`, `src/actions/`, `src/rendering/ui/`, `src/styles/`, `scripts/`):**
  - `src/types/intents/{intent.enum,debug.intents,intent.union}.ts`: New ruleset-agnostic `IntentType.Debug*` intents.
  - `src/types/ruleset.types.ts`: `DebugActorDiagnosticsDTO` + optional `getDebugActorDiagnostics?` and `restoreActorResourcesForDebug?` on `RulesetContract`.
  - `src/core/debug_command_registry.ts`: Declarative `DEBUG_COMMAND_REGISTRY` with Zod `paramsSchema` + `zRef(...)` metadata.
  - `src/core/presentation_queue.ts`: `PresentationDomain.Debug` dirtying inside `markDirtyFromStateDiff`.
  - `src/core/input/shortcut_input.ts` & `src/core/input/command_catalog.ts`: `debug.spawn_entity` opens Dev Console focused on Spawn Entity picker.
  - `src/actions/debug.actions.ts`, `src/actions/debug_handlers.actions.ts`, `src/actions/debug_actor_handlers.actions.ts`, `src/actions/action.registry.ts`: Pure immutable handlers routing exclusively to canonical SPOCs.
  - `src/rendering/ui/core/ui_store.ts`: Transient `debugConsoleFocus` slice.
  - `src/rendering/ui/modals/DebugOverlay.tsx` + `src/rendering/ui/modals/debug/{DebugTelemetryTab,DebugCommandsTab,DebugCommandCard,DebugActorInspectorTab,DebugSocialTab}.tsx` + `src/styles/views/modals.css`: Tabbed Dev Console UI with zero inline styles, zero `rulesetId` branching, and zero D&D 3.5e imports.
  - `scripts/audit-dev-tools.ts`: Hard-failing 4-check parity gate (`lint:devtools`).
- **Tier 2 — Ruleset Cartridges (`src/rulesets/dnd35e/`):**
  - `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts`: Exhaustive `IntentType.Debug*` zero-cost immediate cases.
  - `src/rulesets/dnd35e/cartridge/dnd35e_debug_diagnostics.ts`: Implements `getDnD35eDebugActorDiagnostics(state, entityId)` (via `evaluateDnD35eEntityDAG` + `buildEffectProvenanceIndex`) and `restoreDnD35eActorResourcesForDebug(state, entityId)` (via `finalizeEightHourRestRecovery`), wired into `DnD35eRuleset`.
  - Classic ruleset (`src/rulesets/classic/`) omits both optional hooks and works out of the box with zero warnings.
- **Tier 3 — System Content (`public/data/`):**
  - Zero campaign JSON schema breaks; every existing campaign (`default`, `realms-of-shroudgarde`, `dnd35e-crypt`, `classic-test`, etc.) validates cleanly with 0 errors and populates Dev Console pickers dynamically.

### "New Content Mod" Litmus Test
1. *If a campaign author creates a brand-new entity, item, area, status, faction, or deity in JSON tomorrow, must they edit `.ts` code to spawn/teleport/apply it in the Dev Console?*
   - **No.** `DEBUG_COMMAND_REGISTRY` declares `zRef('entity' | 'item' | 'area' | 'status' | 'faction' | 'deity')` parameters that query `getReferenceOptions(..., state.campaign)` live at render time.
2. *If an engine developer adds a new `ComponentType` or `GameEventType` tomorrow, must they edit `DebugOverlay`?*
   - **No.** `DebugActorInspectorTab` iterates `Object.entries(state.components.get(entityId))` dynamically, and `DebugTelemetryTab` derives event filter pills from `Object.values(GameEventType)`.
3. *If a developer adds a new `IntentType.Debug*` tomorrow and forgets to register it in `DEBUG_COMMAND_REGISTRY`, will CI catch it?*
   - **Yes.** `scripts/audit-dev-tools.ts` Check 4 reflects `Object.values(IntentType).filter((v) => v.startsWith('Debug'))` directly against `DEBUG_COMMAND_REGISTRY` and exits `1` on any mismatch.
4. *If a future ruleset cartridge (e.g., Pathfinder/OSR) wants custom stat/provenance inspection and resource restoration in the Dev Console, must Tier 1 Console UI be edited?*
   - **No.** It implements `RulesetContract.getDebugActorDiagnostics?` and `restoreActorResourcesForDebug?`.

---

## 5. Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| Add 13 new `IntentType.Debug*` enum members & interfaces (`debug.intents.ts`, `intent.enum.ts`, `intent.union.ts`, `debug.actions.ts`) | `DEBUG_COMMAND_REGISTRY`, `DebugCommandsTab`, `DebugActorInspectorTab`, `DebugSocialTab`, tests | `src/actions/action.registry.ts` (exhaustive switch), `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts` (2 exhaustive switches at lines 382 & 573!) | `scripts/audit-dev-tools.ts` Check 4 (`IntentType.Debug*` ↔ `DEBUG_COMMAND_REGISTRY` 100% parity) |
| Change `debug.spawn_entity` hotkey (`shortcut_input.ts`) to request Spawn Entity focus & open `UIMode.Debug` | `uiStore.requestDebugConsoleFocus`, `command_catalog.ts` description | `DebugOverlay` consumes `debugConsoleFocus`, switches to **Commands & World**, expands/focuses `debug_spawn_entity` | `tests/` checking `debug.spawn_entity` shortcut behavior; `HelpModal.tsx:327` wording stays accurate |
| Fix `PresentationDomain.Debug` dirtying in `src/core/presentation_queue.ts` | `updateState()` in `src/core/game-loop.ts` | `uiStore.syncFromPresenter` immediately updates `domainVersions[PresentationDomain.Debug]`, refreshing open `DebugOverlay` after every immediate debug intent | `tests/` verifying `markDirtyFromStateDiff` (`presentation_queue` tests) — zero extra dirtying when `uiMode !== UIMode.Debug`! |
| Add `DebugActorDiagnosticsDTO`, `getDebugActorDiagnostics?`, `restoreActorResourcesForDebug?` on `RulesetContract` | `src/types/ruleset.types.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_debug_diagnostics.ts`, `dnd35e_ruleset.ts` | `DebugActorInspectorTab.tsx`, `processDebugHealAndRestore` | `ClassicRuleset` (omits optional hooks cleanly); `docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json` & regenerated `docs/SSOT_*.md` |
| Remove inline `style={{ ... }}` from `DebugOverlay.tsx` (and `Tabs.tsx:69`) into `modals.css` | `src/styles/views/modals.css` (and `primitives.css` for `.ui-tabs__badge`) | All console themes (`obsidian-brass`, `parchment`, `retro-crt`, `auto`) style Dev Console cleanly via `--ui-*` tokens | Happy-DOM test asserts zero `style=` attributes across all 4 Dev Console tabs |
| Add `scripts/audit-dev-tools.ts` & `"lint:devtools"` in `package.json`, `verify.sh`, `verify.bat` | `tsconfig.scripts.json`, `package.json`, `verify.sh`, `verify.bat` (preserve CRLF!) | Every future `verify.sh` / `verify.bat` run hard-fails on schema/registry/form/`zRef`/debug drift | `bun run lint:scripts` type-checks `scripts/audit-dev-tools.ts` cleanly |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

### Consideration 1 — Root Cause of Stale Open `DebugOverlay` (`PresentationDomain.Debug` Missing from `markDirtyFromStateDiff`)
- **Finding:** Reading `src/core/presentation_queue.ts:215–292` revealed that `PresentationDomain.Debug` is **never marked dirty** in `markDirtyFromStateDiff(prev, next)`. Because immediate debug intents return `success: false` and may mutate `bounties`, `events`, `macroWorld`, `socialSecrets`, `socialHooks`, `deceasedActors`, or non-FOV NPC components, keeping `DebugOverlay` open after command execution would show stale data unless `PresentationDomain.Debug` is explicitly dirtied.
- **Resolution:** Update `markDirtyFromStateDiff` so that:
  1. Transitioning into or out of `UIMode.Debug` marks `PresentationDomain.Debug` dirty; and
  2. While `next.uiMode === UIMode.Debug`, any reference change in `components`, `entities`, `map`, `events`, `messages`, `globalTurn`, `currentAreaId`, `bounties`, `socialSecrets`, `socialHooks`, `deceasedActors`, or `macroWorld` marks `PresentationDomain.Debug` dirty (zero overhead during normal gameplay when `uiMode !== UIMode.Debug`).

### Consideration 2 — `dnd35e_turn_budget.ts` Has Two Exhaustive `IntentType` Switches
- **Finding:** Grepping `IntentType.DebugGodMode` revealed `src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts` lines 382–386 and 573–577 exhaustively list every `IntentType.Debug*` case (terminating in `assertNever`).
- **Resolution:** Add all 13 new `IntentType.Debug*` enum members to both switches in `dnd35e_turn_budget.ts` as zero-cost immediate debug actions so TypeScript strict compilation and D&D 3.5e turn-budget resolution stay 100% exhaustive.

### Consideration 3 — `ZodFormRenderer` Already Unwraps `z.ZodLazy`; `audit-dev-tools.ts` Needs Cycle-Safe AST Walking & Minimal Explicit Allowlist
- **Finding:** Reading `src/rendering/ui/editor/forms/zod_form_helpers.ts:63–69` confirmed `unwrapZodFieldSchema` **already** unwraps `z.ZodLazy` with a `seen` `Set<z.ZodTypeAny>` cycle guard! The real work for Check 2 of `scripts/audit-dev-tools.ts` is to mirror `ZodFormRenderer.tsx` + `ZodFormPrimitives.tsx` dispatch logic faithfully across BOTH `classic` and `dnd35e` (via `resolveCartridgeSchemaForPath`), tracking recursive cycle visits with a `WeakSet`/`Set` per recursion path, and explicitly allowlisting ONLY genuinely freeform/opaque cross-ruleset extension bags (`item.ts` opaque slots under `classic`, `entity.ts` `rulesetData` under `classic` & `directorHints`, `meta.ts` `rulesetOptions` under `classic`, `system_content.ts` `GenericSystemContentSchema`).
- **Resolution:** Document every allowlisted path with its architectural rationale inside `scripts/audit-dev-tools.ts`, assert that **zero** allowlisted paths exist in `dnd35e` where a typed cartridge schema overrides them (proving M226 typed schemas stay active), and fail hard (`exit 1`) on any unallowlisted `z.ZodUnknown` / `z.ZodAny` / unsupported Zod type!

### Consideration 4 — Same-Area vs. Cross-Area Debug Teleport & Safe Non-Player Despawn
- **Finding:** Cross-area transitions must migrate carried inventory/companions and demote Ring-2 cohorts via `processChangeAreaIntent` (`src/systems/map.system.ts`), whereas same-area teleport must update `spatialIndex` and footprint occupancy via `executeSpatialDisplacement(..., { mode: 'teleport', isForced: false, provokesAoO: false })` (`src/systems/movement_displacement.ts`). Meanwhile, `DebugDespawnEntity` must refuse to despawn the player entity (`isPlayerEntity(state, targetId)`) and cleanly unregister from `spatialIndex`, `entities`, `components`, and scheduler (`removeActor`).
- **Resolution:** Route cross-area `DebugTeleport` through `processChangeAreaIntent` (followed by optional `(x, y, z)` displacement onto the nearest walkable unoccupied tile if exact coords were provided), same-area `DebugTeleport` through `executeSpatialDisplacement` (auto-searching nearest walkable tile if `(x, y)` omitted or blocked), and guard `DebugDespawnEntity` against player deletion.

### Consideration 5 — `zRef` Parity Scope Across `ui_utils.ts`, `reference_index.ts`, and `campaign_link_auditor.ts`
- **Finding:** `src/types/editor_metadata.types.ts` defines 73 `CORE_EDITOR_REFERENCE_KINDS` plus open Cartridge reference kinds (`spell`, `feat`, `race`, `class`, `domain`, etc.). `ui_utils.ts` (`getReferenceOptions`) handles core kinds via an exhaustive switch and delegates cartridge kinds via `getCartridgeReferenceOptions`. `campaign_link_auditor.ts` validates links using `EDITOR_REFERENCE_TO_CATEGORY` plus ruleset hooks.
- **Resolution:** Check 3 of `scripts/audit-dev-tools.ts` walks the full AST of `CampaignDataSchema` plus D&D 3.5e Cartridge schemas to collect every `referenceLookup` kind used in any `zRef(...)` / `zRefArray(...)` / `keyMeta`, then verifies against BOTH real loaded `default` (`classic`) and `dnd35e-crypt` (`dnd35e`) campaigns that:
  1. `getReferenceOptions('', campaign, '', kind)` returns a non-null array (never silently returns `null` for an unhandled kind);
  2. Every key in `CATEGORY_TO_EDITOR_REFERENCE` round-trips consistently with `EDITOR_REFERENCE_TO_CATEGORY` and `CAMPAIGN_SCHEMA_REGISTRY`;
  3. Every `zRef` kind pointing to a top-level campaign collection is covered by `reference_index` and `campaign_link_auditor` without silent drops.

### Consideration 6 — File-Length Discipline (`<= 300` Lines), `Tabs.tsx:69` Inline Style, & `verify.bat` CRLF
- **Finding:** `DebugOverlay.tsx` is currently 475 lines (exceeding `lint:filelength`), `Tabs.tsx:69` has 1 inline `style={{ marginLeft: 'var(--ui-space-1)' }}`, and `verify.bat` uses Windows CRLF line endings.
- **Resolution:** Split the Dev Console into 6 lean modules (each `< 250` lines: `DebugOverlay.tsx` shell + `DebugTelemetryTab.tsx`, `DebugCommandsTab.tsx`, `DebugCommandCard.tsx`, `DebugActorInspectorTab.tsx`, `DebugSocialTab.tsx`), split debug action handlers cleanly across `debug_handlers.actions.ts` (world/clock/spawner) and `debug_actor_handlers.actions.ts` (actor/social/piety), migrate `Tabs.tsx:69` to `.ui-tabs__badge`, and preserve CRLF endings when adding `lint:devtools` to `verify.bat`.

---

## Phase 1 Research Checklist Sign-Off
- [x] **Console Generalization & Anti-Silo Trade-Off Check** (Section 2 — Decision Table with explicit boundaries & exclusions)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (Section 3 — Verified call sites, root-cause catches & consolidation strategies)
- [x] **Three-Tier & Declarative Purity Check** (Section 4 — Tier 1/2/3 mapping + 4 "New Content Mod" Litmus Tests)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (Section 5 — Full Cascading Effects Matrix including `dnd35e_turn_budget.ts` & `presentation_queue.ts`)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (Section 6 — 6 concrete domain-verified findings & resolutions)
