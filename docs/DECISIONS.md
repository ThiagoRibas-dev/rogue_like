# Decision Log — Roguelike Project

This document records architectural decisions whose rationale is **non-obvious or counter-intuitive** — things a developer might get wrong without the explanation. Routine design rationale is documented inline in [ARCHITECTURE.md](./ARCHITECTURE.md).

---

### Event Routing Buckets

- **Decision**: Rather than global event listeners or `O(N)` queries every frame, we use cached inverted indexes (buckets) stored on related components (e.g., `QuestLogComponent.activeTriggers`).
- **Rationale**: Turns `O(Quests × Objectives)` operations into `O(1)` lookups during high-frequency combat events, isolating cost to the moment a quest is granted or completed.

### Global Overrides vs O(N) Iteration

- **Decision**: For state alterations affecting an entire collection identically (e.g., revealing the full map, global buffs), we add a boolean flag to the parent object (e.g., `GameMap.isFullyExplored`) rather than iterating and mutating every child.
- **Rationale**: Rebuilding large immutable arrays (4,000+ tiles) is cheap but causes massive memory allocation spikes triggering GC pauses. Global flags avoid allocation entirely and scale to massive maps.

### Limbo Packaging for Hierarchical Data

- **Decision**: When moving an entity off-map (to `persistentEntities` / Limbo), we use a recursive `moveToLimbo` utility instead of just moving the parent actor.
- **Rationale**: ECS strictly enforces flat data structures; an actor's `InventoryComponent` stores foreign keys (`EntityId`s) rather than nested item objects. If we moved the actor to Limbo but left the item entities in the active state, those items would be garbage collected when the area resets, creating orphaned keys and crashing the game when the actor returns. Recursive packaging forces the engine to respect logical ownership despite the flat ECS architecture.

### Player Knowledge vs Physical Properties (ECS Domain Modeling)

- **Decision**: Player memory (e.g., whether an item type is "Identified") is stored as a global set on `GameState`, not as an `identified: boolean` on individual `ItemComponent` instances.
- **Rationale**: An ECS component should represent a localized physical property. Using a "Scroll of Identify" with instance flags would require mutating every item across all active and inactive areas — an `O(N)` operation breaking inactive floor encapsulation. A global set enables instant `O(1)` checks without entity mutation.

### Data-Driven Polymorphism over Routing Logic

- **Decision**: Avoid centralized routing logic (massive `switch`/`if-else` trees) that determines behavior by type. Instead, encode meta-properties directly into data shapes (e.g., `isImmediate: true` on an Intent interface).
- **Rationale**: Respects the Open-Closed Principle — new data types can be added without modifying core engine loops.

### Token Pools over O(N) Verification (The "Bag" Pattern)

- **Decision**: When enforcing global limits (e.g., "max 1 Unique Boss", "only 3 Elite Guards per level"), initialize a stateful pool of tokens representing allowed spawns. Spawning pops a token from the pool.
- **Rationale**: Pre-structuring data avoids expensive runtime loops. If a token isn't in the bag, it physically cannot be drawn — providing 100% reliable limit enforcement. Handles both Uniques (N=1) and Extinction mechanics (N=50) with identical logic.

### Encounter Director Reachability & Pathing Overheads

- **Decision**: During procedural generation, the Encounter Director skips `ROT.Path.AStar` verification for randomly placed entities blocking paths.
- **Rationale**: Running AStar on every candidate spawn creates immense computational overhead and latency spikes during area transitions. We rely on statistical improbability of random placement creating perfect soft-locks. Will revisit if this becomes a persistent gameplay issue.

### Campaign Editor Modularity via Reactive State

- **Decision**: The Campaign Editor UI (`src/rendering/editor_ui.ts`) was split into domain-specific view controllers (`editor_sidebar`, `editor_toolbar`, `editor_workspace`), all coordinated by a reactive, UI-only singleton `editorState`.
- **Rationale**: Passing `GameState` down through deeply nested UI components while tracking transient UI state (like active tabs or sidebar width) created massive prop-drilling and circular dependencies. A reactive singleton handles the UI state cleanly while allowing independent view modules to subscribe and re-render without complex messaging.

---

### V2 Engine Decoupling: Message Queues, Pure Dumb Canvas Renderer & Reference Project Takeaways

- **Decision**: Decouple simulation ticks from presentation frames and persistence using explicit message/event queues (`InputCommandQueue` and `PresentationEventQueue`), extract a pure `ViewportSnapshot` projector so `src/rendering/renderer.ts` becomes a zero-ECS "Pure Dumb Canvas Renderer" with dirty-cell diffing, debounce `localStorage` persistence out of `updateState()`, and sequence structural refactoring (Phase 10: M69–M71) before V2 Engine decoupling (Phase 11: M72–M76).
- **Rationale (Root Bottleneck Analysis)**:
  - Auditing `scheduler.ts`, `game-loop.ts`, and `renderer.ts` revealed that acting and rendering were synchronously coupled on every individual actor sub-step: inside `scheduler.ts`'s `while` loop, every NPC turn called `updateState()`, which immediately executed `saveGame()` (`JSON.stringify` + synchronous `localStorage.setItem`), `render()` (full `display.clear()` + per-tile ECS queries and string allocations), and all 17 DOM UI panels. With 50 NPCs acting in one turn or RTwP frame, the engine performed 50–100 full Canvas redraws, DOM rebuilds, and JSON serializations inside a single 16.6ms browser frame.
  - Jumping straight to a full-engine Web Worker before decoupling the tick/render loop or extracting a `ViewportSnapshot` would break the 17 DOM UI panels in `src/rendering/ui/` and `input_handler.ts` (which synchronously query `GameState`) and crash on `window.localStorage` calls inside `game-loop.ts`.
- **Lessons & Architecture Takeaways from Evaluated Reference Projects**:
  1. **[slashman/jsrl](https://github.com/slashman/jsrl) (Santiago Zapata's TypeScript Roguelike Starter)**:
     - _What We Learned_: Demonstrates clean **Display Adapter Decoupling**—the simulation/turn loop knows nothing about `unicodetiles.js` or `PixiJS`; it projects a flat viewport state to a minimal display driver.
     - _How We Apply It_: We split `src/rendering/viewport_snapshot.ts` (`buildViewportSnapshot(state): ViewportSnapshot`) from `src/rendering/renderer.ts`. `renderer.ts` imports zero ECS or `GameState` types and only draws incoming `ViewportSnapshot` frames using dirty-cell diffing instead of `display.clear()`.
  2. **[FlameNeon/pixi.js](https://github.com/FlameNeon/pixi.js/) (PixiJS WebGL 2D Batch Renderer)**:
     - _What We Learned_: Packs thousands of sprite quads from a texture atlas into GPU vertex buffers for 1–2 draw call rendering. However, for an 80×45 grid (3,600 cells), Canvas2D (`ROT.Display`) takes < 1ms when drawn once per `requestAnimationFrame` with dirty-cell tracking.
     - _How We Apply It_: By making `renderer.ts` consume a pure `ViewportSnapshot`, we eliminate the 50× per-frame redraw bottleneck immediately while guaranteeing that a WebGL2/PixiJS batch backend can be swapped in later for zoomed-out 250×150+ mega-views without touching simulation code.
  3. **[ajschlosser/Tile](https://github.com/ajschlosser/Tile) (OOP HTML5 Canvas Tile Engine)**:
     - _What We Learned_: Represents each tile as a stateful JS object instance with attached methods (`obj.x()`, `actions: ['move']`) evaluated during the render/game loop.
     - _How We Apply It_: Treated as an explicit **anti-pattern** for large worlds—per-tile object instances and method closures create severe GC pressure and violate ECS data purity. We preserve flat typed/struct arrays (`state.map.tiles` and integer coordinate indexing `y * width + x`) everywhere.
  4. **_Caves of Qud_ & _Dwarf Fortress_ Living-World Scaling**:
     - _What We Learned_: Large living worlds scale along two axes: (a) **60Hz Presentation Decoupling** (simulation mutates state and queues events; rendering runs at most once per `requestAnimationFrame`), and (b) **Tiered World Simulation** (full tile-level FOV/A*/ECS runs only in the active zone, while frozen zones use deterministic delta catch-up on wake and global schemes/factions/rumors tick on a coarse macro-clock).
     - _How We Apply It_: Combine a 4ms frame-budgeted cooperative scheduler (`scheduler.ts`), stage-sliced `function*` procedural generation with `ROT.RNG.getState()` guards across yields, tiered simulation cadences, and optional Worker offload over the clean `ViewportSnapshot` / message-queue seam.

---

### Milestone 73: Pure Dumb Canvas Renderer, ViewportSnapshot & Dirty-Cell Invariants

- **Decision: Pure Dumb Canvas Renderer (`src/rendering/renderer.ts`) and Snapshot Projector (`src/rendering/viewport_snapshot.ts`)**:
  - Completely decoupled the ROT.js canvas renderer from ECS entities and `GameState`.
  - `src/rendering/renderer.ts` now imports **zero** simulation or ECS types (`ecs.ts`, `components.types.ts`, `game-state.types.ts`). It accepts only `(display: ROT.Display, snapshot: ViewportSnapshot, prevSnapshot?: ViewportSnapshot)`.
  - All projection logic (reading spatial indexes, resolving z-indices, entity stacking, camera clamping, FOV cache lookups, inspect formatting, and visual effects coordinates) is isolated in `buildViewportSnapshot(state, viewportW, viewportH): ViewportSnapshot`.
- **Decision: Cell-Level Dirty Diffing over Full-Frame Clears**:
  - Instead of executing `display.clear()` and re-drawing every cell (up to 2,500+ cells) on every map-dirty frame, `render()` performs a flat 1D diff (`cellEquals(snapshot.cells[i], prevSnapshot.cells[i])`) and draws only changed cells via `drawCell()`.
  - **Ghosting Prevention & ROT.js Backend Invariant**: Verified in `rot-js` display backend (`Rect` and `Tile`) that `draw(data, clearBefore)` executes with `clearBefore: true`, clearing the cell bounding box with background color or `clearRect` prior to rendering glyphs or composite sprites. Differential dirty-cell updates therefore do not accumulate visual artifacts or ghosting.
  - Full redraw sweeps via `invalidateViewportSnapshot()` are explicitly triggered only upon area transitions, campaign switches, and zoom level changes.
- **Decision: View Layer Decomposition (<250 LOC rule)**:
  - Decomposed DOM manipulation out of `renderer.ts`:
    - `src/rendering/ui/inspect_view.ui.ts`: Manages `#inspect-tooltip`, `#inspect-panel`, and `#inspect-content` DOM elements.
    - `src/rendering/ui/vfx_overlay.ui.ts`: Manages `#effects-overlay` floating combat text and `#fog-overlay` 2D canvas.
  - `src/rendering/presenter.ts` coordinates dispatching the computed `ViewportSnapshot` to `render()`, `renderInspectView()`, and `renderVFXAndFogOverlay()`.

---

### Milestone 74: Cooperative Frame-Budgeted Scheduler, Tiered Simulation & Worker Offload

- **Decision: Cooperative Frame-Budgeted Turn Loop (`FRAME_BUDGET_MS = 4`) & Bounded RTwP Drain**:
  - Slices `runTurnBasedLoop()` execution when elapsed execution exceeds 4ms (`FRAME_BUDGET_MS`), scheduling resumption via `setTimeout(..., 0)` while holding `isTurnProcessing = true` and `engine.lock()`.
  - _Rationale_: During turn storms (50+ active entities acting, chained triggers, or complex AI pathfinding), a synchronous turn loop monopolizes the JavaScript thread for 50–100ms, causing noticeable UI stutter and dropped input events. Yielding at 4ms leaves 12ms of the 16.6ms frame budget for browser rendering, styles, and garbage collection, preserving responsive 60Hz presentation.
  - Holding `isTurnProcessing = true` prevents re-entrant turn scheduling or race conditions in the input queue during intermediate asynchronous yields.
  - For RTwP mode, clamped accumulated time (`MAX_ACCUMULATED_RTWP_TIME = 1000ms`) and capped iterations (`MAX_RTWP_DRAIN_ITERATIONS = 10`) prevent the "spiral of death" where lag induces more catch-up steps, creating an unrecoverable browser freeze.

- **Decision: Tiered Simulation Cadence (Micro / Local Narrative / Macro)**:
  - Decoupled world simulation systems into three tiers (`src/core/simulation_cadence.ts`):
    - **Tier 1 (Micro)**: Runs every turn for immediate combat, FOV, movement, and reactions in the active area.
    - **Tier 2 (Local Narrative)**: Runs every 10 turns (`LOCAL_NARRATIVE_TICK_INTERVAL`) for NPC dialogue delays, rumor decay, and thought bubble updates.
    - **Tier 3 (Macro)**: Runs on coarse intervals for rivalries (25 turns), schemes (50 turns), and world events (100 turns).
  - _Rationale_: Running macro social simulations and deep rumor propagation on every sub-turn actor step was an unnecessary `O(N)` cost. Coarse ticking reduces idle turn calculation overhead by >80% with zero perceptible change in gameplay responsiveness.

- **Decision: Area Wake Delta Catch-Up vs Continuous Off-Screen Ticking**:
  - Stored `lastVisitedTurn` on `AreaData`. When re-entering a dormant area, `deltaTurns = Math.max(0, currentTurn - lastVisitedTurn)` is computed.
  - _Rationale_: Simulating unvisited or dormant areas turn-by-turn requires loading their ECS graphs and running pathfinding and FOV for hundreds of off-screen entities. Instead, dormant areas sleep in cold storage. Upon waking, timers (like respawn thresholds) and entity states are advanced by `deltaTurns` in a single constant-time step.

- **Decision: PRNG Determinism Isolation Across Generator Yields**:
  - In async generator pipelines (`generator_async.ts`), the procedural generation yields `GenerationProgress` payloads between major stages (`resolvePalette`, `carveBaseGeometry`, `carveRoomsAndPortals`, `applyBiomesAndCull`, `computeHotPathDijkstra`).
  - _Rationale_: To allow the UI to paint loading bars between generation stages without compromising seed reproducibility, `ROT.RNG.getState()` is captured before each `yield` and restored with `ROT.RNG.setState()` upon resumption. This prevents asynchronous browser events (such as UI clicks or event timers) from polluting or advancing the global PRNG state. Yielding inside synchronous ROT.js digger/cellular callbacks is strictly forbidden to preserve library internal state integrity.

- **Decision: Pure Serializable Web Worker DTO Boundary with Fallback**:
  - Offloaded long-running workloads (narrative fuzzing in `fuzzer.worker.ts` and area generation in `map.worker.ts`) to dedicated Web Workers via `src/worker/worker_bridge.ts`.
  - _Rationale_: Web Workers operate in an isolated thread with no DOM or shared memory. All request/response contracts (`src/types/worker.types.ts`) are pure serializable JSON DTOs (e.g., converting `Set` collections in `DirectorContext` into plain arrays). If `Worker` is unavailable or throws during initialization, `worker_bridge.ts` transparently falls back to main-thread async generators, guaranteeing compatibility across all test environments and browser sandboxes.

### Milestone 75: RTwP Auto-Pause, Modal Stack, Verb Illumination & Filter Chips

- **Transient modal stack over persisted nesting.** Modal LIFO state and the auto-pause sighting set live in module memory, never in `GameState`. Persisting them would force a `SerializedGameState` change and save migration for state that is meaningless across sessions; `uiMode` already round-trips and is normalized on load, so the stack is rebuilt (cleared) rather than restored.
- **`detrimental` as a schema flag, not a damage heuristic.** Detrimentality cannot be inferred from `perTurnDamage`: `weakness` (attack penalty), `stun` (skipped turns), and `confusion` (randomized movement) are all hostile and deal no damage. An explicit `z.boolean().default(false)` on `StatusEffectDefinitionSchema` is data-driven per Rule 12, is backward compatible for existing JSON, and surfaces an editor checkbox automatically because `zod_form_renderer.ts` unwraps `ZodDefault`.
- **`EntitySpotted` emitted from `core`, not `systems`.** The only place FOV is refreshed is `updateExploredTiles()` in `src/systems/map.system.ts`, but the systems layer must stay event-free and the dedupe set cannot live in `GameState` under the transient policy. `map.system.ts` therefore exposes the pure query `getVisibleHostileEntityIds()`, and `src/core/auto_pause_signals.ts` owns event construction plus the transient sighting set.
- **FOV refresh moved ahead of the event drain.** `applyIntentWithCost()` now calls `updateExploredTiles()` before draining `state.events`. Previously the update happened in `processTurn()` _after_ the drain, which would have surfaced `EntitySpotted` a turn late and polluted the next tick's ledger. The other three call sites (area transition, new game, sandbox) stay put because they run outside the turn event lifecycle.
- **Pause baseline instead of a recomputed pause flag.** The previous toggle intents derived `paused` as `nextUiMode !== UIMode.Game`, which force-resumed a manually paused RTwP game whenever a modal closed. Capturing the pause state at the moment the outermost modal opens fixes that class of bug and makes nesting coherent.
- **Verb illumination lists all verbs.** The menu already received only _valid_ verbs, so highlighting "valid" would have been a no-op. Listing every verb with applicable ones illuminated is the only formulation that removes trial-and-error, and it keeps keyboard selection aligned by numbering only the illuminated entries.

### Milestone 76: Campaign Creator & Developer Tooling UX

- **Global reverse-reference indexer over area-only panel.** References between templates, dialogues, items, and areas form a unified campaign graph. Confining "Where Used" queries to a third pane in `area_editor.ts` would isolate item and dialogue authors from reverse lookup. Creating `src/editor/reference_index.ts` as a shared inverted index cached via `WeakMap<CampaignData, ReferenceIndex>` provides instant O(1) usage lookups across all tabs while respecting Golden Rule 5 ("Never Duplicate Reference-Resolution Logic").
- **Persistent collapsible validation dock over hover popup.** Replacing the hover popup in `editor_toolbar.ts` with a bottom dock (`src/rendering/ui/validation_panel.ui.ts`) solves the fundamental UX issue where moving the mouse into the popup closes it. A persistent dock allows developers to view errors while editing inputs, eliminates legacy `innerHTML` usage per Golden Rule 7, and enables single-click jump-to-error navigation.
- **Read-time validator path normalization over validator rewrites.** Sub-validators historically emit paths in three conflicting notations (slash-leading, dotted, and bracketed array index), while form engines expect slash-leading paths. Normalizing paths at ingestion via `src/editor/validation_path.ts` (`toFormPath`) immediately fixes the silent inline-error rendering bug in `zod_form_renderer.ts` without breaking existing validator unit tests.
- **Module-level expanded paths set for accordion persistence.** Because form changes re-render the workspace by replacing container children, storing accordion open/close state directly on native DOM `<details>` elements causes annoying snap-backs on every keystroke. Storing open states in an in-memory `Set<string>` keyed by form `basePath` preserves user UI state across re-renders and allows programmatic ancestor expansion during jump-to-error navigation.
- **Static-map-only contextual tile spawning with walkability verification.** "Playtest from Here" right-click spawning is strictly scoped to static map canvases where coordinates map to fixed tile layouts. Spawning verifies `walkable` status from tile definitions to prevent trapping the player inside geometry. The spawn coordinates and area ID pass via `sessionStorage['editor_playtest_spawn']` to `startNewGame()` without polluting persistent save files.
- **Strict touch scope for DOM security cleanup (Golden Rule 7).** Only components created or modified in Milestone 76 (the new validation dock, accordion headers, where-used drawer, and tile context menu) are converted to strict `document.createElement` / `textContent` patterns. Untouched legacy area canvas controls remain intact to minimize regression blast radius in accordance with Golden Rule 13.

### Milestone 77: Tactical Floating HUD, Canvas Telemetry & RimWorld/DF/Ultima UX Overhaul

- **Zero-Vertical-Obstruction Full-Viewport Canvas with Side Stacks.** Replaced top and bottom full-width bars with a `100vw × 100vh` map stage and two pointer-transparent side columns (`#hud-left-stack`, `#hud-right-stack`) whose child `.hud-card` elements capture pointer events and fold individually or globally via `[Tab]`. This maximizes vertical map visibility while keeping tactical telemetry and commands immediately accessible.
- **Pure Tactical DTO Projection (`tactical_snapshot.ts`) & `#effects-overlay` Mounting.** To preserve `renderer.ts` as a pure dumb renderer with zero ECS imports (Milestone 73) and preserve `tests/canvas_mount.test.ts` (which asserts `#game-canvas-wrapper`'s direct `<canvas>` children in `mountDisplayWithFogOverlay`), all unit health ratios, faction attitudes (`getFactionRelation`), status pips, torchlight FOV center, and Bresenham path previews are projected into `ViewportSnapshot.tactical` by `src/rendering/tactical_snapshot.ts` and drawn onto `<canvas id="tactical-overlay">` inside `#effects-overlay` by `src/rendering/ui/tactical_overlay.ui.ts`.
- **Transient Pointer Hover & Context Menu Anchor (`src/core/hover_state.ts`).** Mouse hover coordinates `(x, y)` and right-click screen anchors `(clientX, clientY)` live in a dedicated transient view-state module outside `GameState`, marking `PresentationDomain.Map` and `PresentationDomain.HUD` dirty only when the hovered tile coordinate changes. This prevents mouse movement from triggering save serialization or polluting deterministic replays.
- **Runtime 2D Pixel-Art Sprite Synthesis (`src/rendering/procedural_sprites.ts`).** Added `renderMode: 'auto' | 'sprites' | 'ascii'` to `VisualFeedbackSettings`. Keeping default `'auto'` preserves native sprite sheets on `default` and ASCII mode on `megacampaign`/`shroudgarde`, while `buildProceduralSpriteAtlas()` synthesizes deterministic 32×32 pixel-art tiles and entity silhouettes in memory when the user toggles 2D Tiles mode on an ASCII campaign.

---

### Phase 13 & Beyond: Pluggable Ruleset Cartridge Architecture (`RulesetContract`), `classic` Extraction & Branching Strategy

- **Context**: Using the tactical roguelike engine built across Milestones 1–81 as a foundation for multiple distinct tabletop RPG rulesets—starting with **D&D 3.5e (`dnd35e`)** alongside the original lightweight roguelike ruleset (**`classic`**), and eventually other systems (`PF2e`, `BRP/d100`, `GURPS`, `OSR`, etc.).
- **Rejected Approach 1 — The Monolithic "Uber-Component" Super-Game**:
  - Attempting to merge all RPG rulesets into a single shared `CombatStatsComponent` / `ActorComponent` and a universal JSON meta-language causes two fatal problems:
    1. **ECS & Schema Pollution**: Under `exactOptionalPropertyTypes: true` and strict Zod schemas, combining D&D 3.5e (`bab`, `fort/ref/will`, `spellResistance`, Vancian slots) with d100 or dice-pool systems forces dozens of optional fields onto shared components or litters every system with `if (state.ruleset === 'dnd35e')` branches.
    2. **The Inner-Platform Effect**: Trying to invent a generic JSON scripting language capable of expressing Vancian preparation, 5-tier action economies, 3-action traits, and dice-pool drain without TypeScript code results in an untyped, slow, unmaintainable meta-language inside JSON.
- **Rejected Approach 2 — Permanent Diverging Git Forks per Ruleset**:
  - Treating `master` as a one-time template and maintaining permanent diverged forks (`DND35`, `GURPS`, etc.) makes cross-porting Core Engine improvements (FOV, `SpatialIndex` multi-tile footprints, Bresenham cover raycasting, RTwP scheduler, WebGL/Canvas rendering, dialogue/schemes, Campaign Editor tooling) prohibitively expensive as `GameState` diverges in each fork.
- **Selected Architecture — Shared Console Engine + Pluggable Ruleset Cartridges (`src/rulesets/`)**:
  1. **Domain-Driven `RulesetContract` Dependency Injection**:
     - Roughly 75–80% of the codebase (`src/core/`, `src/map/`, `src/systems/` world simulation, `src/rendering/`) is ruleset-agnostic ("The Console").
     - Roughly 20–25% (character stats, dice/check resolution, action economy, combat/damage mitigation, progression, ability/spell activation, character sheet UI, and ruleset-specific Campaign Editor forms) is ruleset-bound ("The Cartridge").
     - The Core Engine interacts with the active ruleset exclusively through a runtime-injected `RulesetContract` interface (`src/rulesets/ruleset.types.ts`, `src/rulesets/registry.ts`), avoiding ruleset `switch` trees in core loops.
  2. **Per-Ruleset Schemas, Components & Namespaces (No "Inner-Platform" Tax)**:
     - Each ruleset cartridge (`src/rulesets/classic/`, `src/rulesets/dnd35e/`) owns its own internal Zod schemas, ECS component slices, combat/magic resolvers, and UI views (`CharacterSheet`, HUD gauges, Editor tabs).
     - We follow the **Rule of Three**: rather than over-engineering speculative universal abstractions up front, we extract the minimal `RulesetContract` boundary needed for `classic` and `dnd35e`, refining the contract only when concrete patterns repeat across cartridges.
  3. **Rule of thumb for `dnd35e` vs. `d20` Naming**:
     - The D&D 3.5e cartridge is explicitly namespaced as `dnd35e` (`src/rulesets/dnd35e/`) rather than `d20`, because `d20` is an umbrella family encompassing mechanically incompatible systems (D&D 3.5e, D&D 4e, D&D 5e, Pathfinder 1e/2e, Shadow of the Demon Lord).
  4. **Shared Core Spatial Upgrades vs. Cartridge Mechanics**:
     - Spatial capabilities needed by tactical rulesets—such as $N\times N$ multi-tile footprints (`Large` $2\times 2$ through `Colossal` $6\times 6$), multi-entity tile occupancy (`Tiny` and smaller), threatened reach rings, and corner-to-corner Bresenham cover raycasting—are implemented in the shared Core Engine (`src/map/`, `src/core/`) with backward-compatible defaults (`1x1` footprint for `classic`), enriching the engine for all rulesets.
  5. **End-User & Campaign Hierarchy (`New Game -> Ruleset Selection -> Campaign Selection`)**:
     - Every campaign manifest (`campaign.json`) declares a required `rulesetId` (defaulting to `"classic"` for legacy campaigns).
     - The Title Screen flow transitions from `New Game -> Campaign Selection` to **`New Game -> Ruleset Selection -> Campaign Selection`**, and the Campaign Editor scopes its entity/item/ability forms and validators to the campaign's bound `rulesetId`.
  6. **Git Branching & Merge Workflow**:
     - **Phase 13 (`Milestones 82–84`: Pluggable Ruleset Cartridge Architecture & `classic` Extraction)** is executed directly on the **`master` branch** so the cartridge contract, `src/rulesets/classic/` extraction, and `Ruleset -> Campaign` selection flow become the canonical trunk architecture with zero regressions.
     - **Individual Ruleset Cartridges (starting with Phases 14–20 / `Milestones 85–99` for `dnd35e`)** are developed on dedicated ruleset branches (e.g., `DND35`) inside their isolated cartridge namespace (`src/rulesets/dnd35e/` and `public/campaigns/dnd35e_*/`), and **merged back into `master`** once the ruleset cartridge is complete and verified.

  7. **Three-Tier Separation: Rules Engine vs. System Content (`public/data/rulesets/<rulesetId>/`) vs. Campaign Content (`public/data/campaigns/<campaignId>/`) (Milestone 100)**:
     - _Problem_: If classes, feats, skills, spells, and SRD monster statblocks are hardcoded in TypeScript inside `src/rulesets/<rulesetId>/`, they violate the Data-Driven JSON mandate (`AGENTS.md` §5); conversely, if they are only stored inside a single campaign folder (`public/data/campaigns/dnd35e-crypt/`), every new D&D 3.5e campaign would have to copy-paste the entire Player's Handbook and Monster Manual.
     - _Decision_: Split ruleset architecture into three explicit tiers:
       1. **Rules Engine (`src/rulesets/<rulesetId>/` in TypeScript)**: Pure mechanical formulas and state machines (BAB/Save curves, 18-type bonus stacking, d20 vs AC, Vancian slot rules, AoO LIFO stack) with zero hardcoded classes, monsters, feats, or items.
       2. **System Content (`public/data/rulesets/<rulesetId>/` in JSON)**: Ruleset-wide "Core Rulebooks" (`archetypes.json`, `classes.json`, `skills.json`, `feats.json`, `spells.json`, plus optional base `items.json` / `entities.json`) built declaratively from Engine building blocks.
       3. **Campaign Content (`public/data/campaigns/<campaignId>/` in JSON)**: Adventure-specific maps, spawns, loot tables, quests, factions, schemes, dialogues, and campaign-specific overrides merged on top of System Content (`{ ...systemContent, ...campaignContent }`) at load time.

  8. **Cartridge Ownership of System Content Schemas vs. Shared Campaign Schemas (Milestone 100 Refinement)**:
     - _Problem_: Placing D&D 3.5e-specific schemas (`SystemClassDefinitionSchema`, `SystemSkillDefinitionSchema`, `SystemFeatDefinitionSchema`, `SystemSpellDefinitionSchema`) in `src/types/campaign/system_content.ts` and embedding them directly into `CampaignDataSchema` leaked D&D-specific assumptions (e.g. BAB curves, save curves, spell resistance, feat trees) into the global shared campaign model. Other rulesets (like `classic`, `brp_d100`, or `gurps`) have completely different system concepts; forcing them to conform to D&D schemas or populate dummy `{}` files for feats/spells violates the cartridge abstraction boundary established in Phase 13.
     - _Decision_:
       1. Keep shared `CampaignDataSchema.systemContent` as an opaque/generic ruleset dictionary (`z.record(z.string(), z.unknown()).optional()`), exactly like `RulesetDataComponent.payload`.
       2. Move all D&D 3.5e-specific system schemas into `src/rulesets/dnd35e/types/dnd35e_system.types.ts`.
       3. Extend `RulesetContract` with `getSystemContentFiles()` and `parseSystemContent()`, enabling each cartridge to declare its own system files and validate them against its own internal schemas.
       4. Remove dummy `feats.json` and `spells.json` from `public/data/rulesets/classic/`, keeping each cartridge's system content directory faithful to what that ruleset actually defines.

  9. **Campaign Editor Ruleset Parity & Tooling Integration (Milestone 101)**:
     - _Context_: In Phase 13 & 20, the runtime game client transitioned from a flat campaign selection to a 2-tier `Ruleset -> Campaign` hierarchy (`New Game -> Ruleset Selection -> Campaign Selection`). However, the top-tier Campaign Creator (`src/editor/` and `src/rendering/editor/`) was still anchored to the original single-ruleset assumption: clicking "New" presented a binary prompt between a clone of `default` or a blank slate (both hardcoding `rulesetId: 'classic'`), the workspace welcome screen only listed local IndexedDB workspaces with no mechanism to open disk campaigns, ViewGroups were resolved against a static array ignoring ruleset-specific view tabs, and entity forms required manually typing `archetypeId` without auto-complete or validation against the ruleset's `archetypes.json`.
     - _Decision_:
       1. **Ruleset-Aware Creation Modal**: Replace the binary prompt with an interactive modal querying `getAllRulesets()`, presenting ruleset choices (`🐉 D&D 3.5e` or `⚔️ Classic`) and contextual starting templates (`Blank Slate` seeded with appropriate archetypes, or cloning bundled campaigns like `dnd35e-crypt` or `default`).
       2. **Dual-Source Splash Screen**: Upgrade the workspace empty state to display both saved browser IndexedDB workspaces and disk-bundled campaigns grouped by ruleset via `loadCampaignRegistry()`, providing 1-click loading into the editor.
       3. **Dynamic ViewGroup Resolution**: Standardize sidebar and workspace panel lookups to call `getRuleset(doc.manifest?.rulesetId).getEditorViewGroups(VIEW_GROUPS)` in sync with the Activity Bar.
       4. **System Archetype Reference Resolution**: Enhance `getReferenceOptions()` in `ui_utils.ts` to inspect `doc.systemContent.archetypes`, rendering `archetypeId` as a dropdown tagged with `[ARCHETYPE]`.
       5. **Automated Tier 2 System Content Re-Hydration**: Export `loadRulesetSystemContent(rulesetId)` from `src/core/loader.ts` and invoke it automatically when creating blank campaigns, importing ZIP packages, or mutating `manifest.rulesetId` in the Manifest form, ensuring the editor's live document is always validated against its bound ruleset.

   10. **Generic Console Systems over Cartridge Silos (Console Reuse First)**:
       - _Context_: When introducing complex ruleset mechanics (e.g., conditional combat bonuses like dwarf +1 vs. orcs, +4 dodge AC vs. giants, bane weapons, favored enemies, alignment smiting, or elemental save modifiers), developers face a choice: either write siloed, D&D-specific lookup switches inside the cartridge (`src/rulesets/dnd35e/`), or generalize/leverage existing Core Engine ("Console") infrastructure.
       - _Decision_: **Always evaluate Console reuse first.** Before writing ruleset-specific pipelines:
         1. **Audit & Evolve Existing Console Utilities**: Inspect `src/systems/`, `src/types/`, and `src/core/` (e.g., `TagsComponent`, `TraitsComponent`, `EquipmentSlotInstance`, `reaction.system.ts:getEntityMatcherData`, `evaluateTargetMatcher`, spatial index raycasters, trigger-consequence buses). If a Console primitive already satisfies the requirement, reuse it as-is; if it needs enhancement (such as adding limb-group IDs or melding/suppression flags to `EquipmentSlotInstance`), evolve it at the Console level or extend it at the Cartridge level rather than treating existing Console structs as frozen or duplicating them.
         2. **Evaluate Generic Extension vs. Cartridge Silo vs. Cartridge Facade**:
            - _Console Extension (Preferred)_: Extending generic primitives (such as tag-based matching: `targetTagsAll`, `targetTagsAny`, `effectTagsAny` on modifiers, layered property overlays, or anatomical slot arrays) empowers *all* present and future rulesets (`classic`, `dnd35e`, `brp_d100`, `gurps`), eliminates redundant entity query code, and maintains data-driven moddability via tags (`AGENTS.md` §5).
            - _Cartridge Silo (Restricted)_: Confined strictly to pure mathematical rules unique to that specific tabletop ruleset (e.g., 18-type bonus stacking rules, Vancian prepared slot states, 1-2-1-2 diagonal distance).
            - _Thin Cartridge Components & Service/Repository Facades (Allowed)_: It is completely valid to define Cartridge-level domain components (e.g., `WildShapeOverlayComponent`) or stateless service/repository adapters that provide clean domain interfaces over shared Console and Cartridge functions—provided components remain plain serializable ECS data interfaces (`AGENTS.md` §4) with minimal siloed logic of their own.
         3. **Record Tradeoff Rationale**: Explicitly record why the generic, evolved, or facade path was chosen in research notes and implementation plans.

   11. **Baseline Mechanics + Declarative Overrides & Modifiers (Eliminating Feat/Ability Spaghetti)**:
       - _Context_: In complex RPGs like D&D 3.5e, hundreds of feats, class features, and monster abilities alter baseline rules (e.g., *Multiattack* reducing secondary natural weapon penalties from `-5` to `-2`, *Two-Weapon Fighting / Improved / Greater* altering off-hand penalties and attack counts, *Improved Trip* suppressing the AoO and granting a free follow-up melee attack, *Weapon Finesse* substituting DEX for STR on attack rolls). Hardcoding `hasFeat(...)` booleans into `attack_resolver.ts` or `maneuvers_conditions.ts` creates brittle code soup and violates the 3-tier boundary (`src/rulesets/` vs. `public/data/rulesets/`).
       - _Decision_:
         1. **Cartridge Implements Pure Baselines**: The Cartridge defines the baseline rule parameterized by resolved actor properties (e.g., baseline secondary natural attack penalty = `-5`; baseline manufactured + natural full-attack treats all natural weapons as secondary; baseline Trip provokes an AoO and performs an opposed check).
         2. **System Content Supplies Modifiers & Rule Overrides**: Feats, traits, and items in `public/data/rulesets/<id>/*.json` modify those baseline parameters through two composable mechanisms:
            - **Value Modifiers**: Additive/replacement modifiers targeting baseline parameters (e.g., `Multiattack` adds `+3` or overrides `secondary_natural_penalty` to `-2`; `Two-Weapon Fighting` modifies `twf_primary_penalty` and `twf_offhand_penalty`).
            - **Behavioral Rule Overrides**: Declarative flags/hooks keyed by maneuver or action ID (e.g., `maneuver:trip` override `{ provokesAoO: false, checkBonus: 4, grantFollowupMeleeOnSuccess: true }` for *Improved Trip*, or `{ statSubstitution: { attackStat: 'dex' } }` for *Weapon Finesse*).

   12. **Universal Actor Symmetry, Layered Property Overlays, Anatomical Slot Topologies & Parametric Creature Families**:
       - _Context_: D&D 3.5e is fundamentally symmetrical: there is no mechanical distinction between a "monster", an "NPC", and a "player character". Spells and maneuvers never target "monsters only"—they key off Creature Type, Size, Hit Dice, Ability Scores, Anatomy, and Attitude (which Diplomacy interacts with). Furthermore, actors can have wildly different anatomies (a humanoid with 2 arms/2 legs, a dog with 4 legs and 0 hands, a Marilith with 6 arms/hands and a serpentine tail with 0 feet), undergo non-destructive transformations (*Fiendish* template, *Zombie* acquired template, *Wild Shape*, *Polymorph*, *Enlarge Person*), and advance along structured racial/family progression tracks (the 15 SRD Creature Type Racial HD engines, Monster Size/HD advancement tables, True Dragon 12-Age-Category matrices, Elemental size ladders).
       - _Decision_:
         1. **Single Symmetrical Actor Model**: Every actor is built from the exact same ECS components and ruleset building blocks: Base Race / Racial Hit Dice (`HitDieTrack[]`), Class levels (`HitDieTrack[]`), Skills, Feats, Natural & Manufactured Weapons, `TagsComponent`, `FactionComponent`, and `AttitudeComponent`.
         2. **Console-Level Layered Property/Stat Overlays with Thin Cartridge Facades**: Transformations (*Templates*, *Polymorph / Wild Shape*, *Size shifts*, *Temporary Effects*) are modeled as an ordered stack of **Overlay Layers** evaluated at the Console/Cartridge projection boundary (`Base Chassis -> Inherited/Acquired Templates -> Form/Polymorph Overlay -> Equipment & Active Status Modifiers`). Thin domain components like `WildShapeOverlayComponent` can wrap and configure these Console and Cartridge overlay functions without mutating or destroying underlying actor state.
         3. **Evolving Anatomical Equipment Slot Topologies (`EquipmentSlotInstance[]`)**: Rather than a hardcoded struct of human body keys, `EquipmentComponent.slots` models an actor's actual anatomy as an array of slot instances (`{ id: 'arm_1'..'arm_6', slotType: 'arm', equippedItem }`), extended at the Console/Cartridge level as needed (e.g., `limbGroupId` linking a weapon hand to a limb's natural claw attack, or `suppressed`/`melded` flags during Wild Shape or two-handed occupation). Multi-limbed creatures (e.g., a 6-armed Marilith wielding 6 swords or wearing 3 pairs of bracers) and non-humanoid actors (e.g., quadrupeds with no hand slots) are represented natively by their anatomical slot array, and foreign-key traversal (`save_manager.ts`, floor transitions) simply iterates `equipment.slots.map(s => s.equippedItem)`.
         4. **Decomposing Creature Families into Parametric Progression Tracks**: Rather than authoring monolithic, copy-pasted statblocks for every age category or size variant, SRD creature families are reverse-engineered into composable progression tracks: (a) the 15 Creature Type Racial HD engines (`d4..d12`, BAB rate, good saves, skill multipliers, automatic type traits), (b) Monster Advancement by HD and Size step delta tables, and (c) parametric family matrices (True Dragon 12-Age-Category progression across 10 Chromatic/Metallic varieties, Elemental 6-tier size progressions, Golem/Outsider chassis).

   13. **Unified Effect Providers, Self-Tag Conditions & Hierarchical Provenance (`sourcePath`) (Phase 22 Refinement)**:
       - _Context_: Many tabletop mechanics depend on the intersection of an actor's own structural building blocks (e.g., Construct Bonus HP depends on both `type:construct` and `size:<category>`; Incorporeal Deflection AC depends on `subtype:incorporeal`; Dwarf heavy armor speed retention depends on `trait:unencumbered_speed`). Hardcoding `if (dndData.creatureType === 'construct')` inside `computeDnD35eEffectiveStats` scatters domain rules into the stat calculator, while spawning separate ECS entities for every size/type/trait complicates foreign-key ownership. Furthermore, because an "Effect Bundle" (such as a *Ghost* template, a *Shapechange* spell, or a magic item) can grant nested sub-bundles (such as `subtype:incorporeal` or `type:construct`), a flat `sourceId` string loses the causal chain needed when the root effect expires, is dispelled, or is inspected in the UI.
       - _Decision_:
         1. **Everything That Emits Effects Is a Declarative Effect Provider**: Every structural building block (`Size`, `CreatureType`, `Subtype`, `Race`, `Template`, `Class`, `Feat`, `Condition`, `Load/Armor`, `TacticalStance`) projects semantic self-tags (`size:large`, `type:construct`, `subtype:incorporeal`) and emits declarative `StatModifier`s conditioned on `selfTagsAll` / `selfTagsAny` / `selfTagsNone` alongside `targetTags*` and `effectTags*` in `matchesEntityTagCondition` (`src/systems/reaction.system.ts`).
         2. **Slash-Delimited Hierarchical `sourcePath`**: Every `StatModifier` carries a `sourcePath?: string` recording its full causal lineage from root to leaf (e.g., `"archetype:iron_golem/type:construct/trait:construct_bonus_hp"`, `"template:ghost/subtype:incorporeal/deflection_ac"`, `"race:dwarf/trait:dodge_vs_giants"`), constructed via `appendSourcePath(parentPath, segment)`.
         3. **Subtree Revocation & $O(1)$ Provenance Indexing**: `revokeModifiersByPathPrefix(modifiers, pathPrefix)` cleanly strips any root or intermediate provider and all of its transitive descendants in a single filter pass, while `buildEffectProvenanceIndex(modifiers)` constructs `{ byPathPrefix, byNode, byTargetStat }` maps for instant runtime queries and UI stat breakdown breadcrumbs.



    14. **4-Stage Topological Sub-Stat DAG, Orthogonal OriginLayer Classification & Winner/Shadowed Provenance Breakdown**:
        - _Context_: In complex D&D 3.5e stat resolution, certain modifiers feed into intermediate sub-stats before contributing to terminal combat numbers (e.g. Size affects AC, Attack, Grapple, Hide, and Construct Bonus HP; Ability Score buffs/damage affect HP, AC, saves, Incorporeal CHA Deflection, and damage; and compound defenses like Natural Armor or Worn Armor resolve base + form override + untyped deltas + enhancement bonuses as a single unit). Flattening everything into a single-pass `resolveTypedModifiers` call leads to compounding bugs (e.g. Padded Armor `+1` + `+2` enhancement vs *Mage Armor* `+4` computing `max(1, 4) + 2 = 6` instead of `max(1 + 2, 4) = 4`, or stripping *Mage Armor* on incorporeal touch attacks).
        - _Decision_:
          1. **4-Stage Topological Sub-Stat DAG (`evaluateDnD35ActorStatDAG`)**:
             - Single-pass $O(N)$ bucket partitioning groups `StatModifier`s by `targetStat` upfront.
             - **Stage 1 (`'size'`)**: Resolves Effective Size from base size + `form_override` (emitted by `resolveEffectiveEntityDataWithOverlays` in `wild_shape.ts`) + non-stacking `size_step` deltas (`[-4..+4]`), dynamically updates `'size:<category>'` in `stageContext.selfTags` (so downstream Construct Bonus HP and size-conditional traits react to Stage 1 size shifts), and emits Size Effect Provider `StatModifier`s with hierarchical `sourcePath`s.
             - **Stage 2 (`'str'..'cha'`)**: Evaluates typed ability modifiers per ability score, feeding `typedBonusNet` into `computeEffectiveAbilityScore` and updating `effectiveAbilities` before downstream consumption.
             - **Stage 3 (Compound Defenses)**: Evaluates `'natural_armor'`, `'worn_armor_bonus'`, and `'worn_shield_bonus'` sub-stats (`base/form_override + untyped + max(enhancement)`), propagating surviving `effectTags` into Stage 4 and refining `acResolution.byOriginLayer` across constituent Stage 3 modifiers (`refineStage4AcBreakdownOriginLayers`) so multi-layer compound defenses preserve their exact `'racial'`, `'progression'`, `'form'`, `'equipment'`, and `'temporary'` attribution.
             - **Stage 4 (Combat Stats & Target-Conditional Queries)**: Synchronizes dynamic CHA Incorporeal Deflection (`Math.max(1, chaMod)` on `subtype:incorporeal:deflection_ac`), resolves AC triplet (`fullAC`, `touchAC`, `flatFootedAC`) with `maxDexBonus` capping and single-pass breakdown deduplication, and computes attack, damage, saves, and max HP. Combat resolvers (`resolveDnD35eMeleeAttack`) evaluate both attacker and defender via `evaluateDnD35eEntityDAG` with mutual `targetTags` so target-conditional modifiers across all 4 stages resolve uniformly.
          2. **Orthogonal `OriginLayer` Classification**:
             - Classifies modifiers into `'base' | 'racial' | 'progression' | 'form' | 'equipment' | 'temporary' | 'environment'` derived from `sourcePath` root segment.
             - Does NOT alter D&D 3.5e `BonusType` stacking rules; enables bulk layer suppression (e.g., suppressing `'equipment'` when gear melds in Wild Shape) and detailed UI breakdown columns.
          3. **Diagnostic Winner, Shadowed & Suppressed Provenance Breakdown**:
             - `resolveTypedModifiersWithBreakdown` returns `{ total, activeModifiers, shadowedModifiers, suppressedModifiers, byOriginLayer }`, tracking exact loser-to-winner `shadowedBySourcePath` pairings, exclusion reasons (`'antimagic' | 'touch_attack' | 'flat_footed' | 'tag_condition' | 'origin_suppressed'`), and exempting `[Force]` armor effects against incorporeal touch attacks.

    15. **Modular Multi-File System Content Registries (`classes/`, `races/`, `spells/`, `templates/`, `archetypes/`, `feats/`)**:
        - _Context_: Complete D&D 3.5e definitions (classes with levels 1–20 progression tables, 51 bestiary archetypes, 17 races, 13 templates, 11 feats, 5 spells, and 22 domains) require thousands of lines of JSON. Storing all definitions inside single monolithic `.json` files violates `AGENTS.md` §8 (~250 lines per file), impedes git diff review, and makes modding/extending individual entries cumbersome.
        - _Decision_:
          1. **Modular Subdirectories & Per-Entry Files**: Each major system content category lives in a dedicated subdirectory under `public/data/rulesets/dnd35e/`:
             - `classes/`: 21 files (`barbarian.json` through `shadowdancer.json`)
             - `races/`: 17 files (`human.json`, `dwarf.json`, `goblin.json`, etc.)
             - `spells/`: 5 files (`magic_missile.json`, `fireball.json`, etc.)
             - `templates/`: 13 files (`celestial.json`, `lich.json`, `vampire.json`, etc.)
             - `archetypes/`: 51 files (`player.json`, `skeleton.json`, `beholder.json`, etc.)
             - `feats/`: 11 files (`power_attack.json`, `cleave.json`, etc.)
             - Accompanied by root entry-point files (`classes.json`, `races.json`, `spells.json`, `templates.json`, `archetypes.json`, `feats.json`) initialized to `{}` for backward compatibility.
          2. **Multi-Descriptor Shallow Merging in Loaders**: `DND35E_SYSTEM_CONTENT_FILES` (`src/rulesets/dnd35e/system_content_files.ts`) declares each individual file under its shared `key` (`'classes'`, `'races'`, `'spells'`, `'templates'`, `'archetypes'`, `'feats'`). At load time, `src/core/loader.ts`, `tests/helpers.ts`, and `scripts/run-validator.ts` shallow-merge all descriptors with matching keys into `rawSystemContent[desc.key]`.
          3. **Unified In-Memory Schema & Zero Cross-Ruleset Leakage**: Downstream consumers (`DnD35SystemContentSchema`, `srd_registry.ts`, Character Builder UI, Campaign Validator) continue to read unified dictionaries (`systemContent.races`, `systemContent.archetypes`, etc.), while rulesets that return `[]` from `getSystemContentFiles()` (such as `classic`) remain 100% isolated and unaffected.
          4. **Character Builder Facade via `src/rulesets/registry.ts` & Modular Step Views**: To enforce `.dependency-cruiser.cjs` (`no-direct-cartridge-imports-outside-registry`) and ESLint's 300-line file limit (`AGENTS.md` §8), the pure Character Creation & Level-Up engine (`src/rulesets/dnd35e/character_builder.ts`) is re-exported through `src/rulesets/registry.ts`, and the 7-Step Character Creation Wizard UI is decomposed into `src/rendering/ui/dnd35e_char_builder.ui.ts` (Steps 1–3 + modal shell) and `src/rendering/ui/dnd35e_char_builder_steps.ui.ts` (Steps 4–7), alongside `src/rendering/ui/dnd35e_level_up.ui.ts`.

    16. **Rulebook-Faithful Class Header + Level-by-Level Progression Table (`progression: ReadonlyArray<DnD35ClassLevelRow>`) & Chronological Actor Level Ledger (`levelHistory`)**:
        - _Context_: In tabletop D&D 3.5e, character classes and prestige classes are authored as a level-invariant **Class Header** (`hitDieSides`, `skillPointsPerLevel`, `classSkills`, `castingMode`, `castingTradition`, `proficiencies`, `featureDetails`, `acfSwaps`) followed by an explicit **Class Progression Table** (*Table: The Cleric*, *Table: The Ordained Champion*) detailing levels 1–20 (or 1–10) with exact Base Attack Bonus, Base Saving Throws, Features (*Special* column), Bonus Feats, and Spells per Day. Attempting to model classes with disparate level-keyed dictionaries (`featuresByLevel`, `spellsPerDayTable`, `spellsKnownTable`, `bonusFeatLevels`, `advancesExistingSpellcasting`) and continuous curves (`babCurve`, `fortCurve`, `refCurve`, `willCurve`) made inspecting "what does level 3 of this class look like" cumbersome, obscured Cleric domain bonus slots (`1+1`), and complicated multiclass tracking. Furthermore, characters often interleave classes across their career (`Fighter 1..4 -> Rogue 1..2 -> Fighter 5`) and may suffer Permanent Level Drain (e.g., from undead or energy drain attacks) where the most recent levels must be rolled back deterministically.
        - _Decision_:
          1. **Rulebook-Faithful Class Header + Level Table**: Every class in `public/data/rulesets/dnd35e/classes/<classId>.json` and `classes.json` defines level-invariant metadata in its header and an explicit `progression: ReadonlyArray<DnD35ClassLevelRow>` array (`level: 1..maxLevel`). Each `DnD35ClassLevelRow` is a self-contained snapshot specifying `{ level, bab, fortSave, refSave, willSave, features, bonusFeatSlot?, spellsPerDay?, domainSpellSlots?, spellsKnown?, advancesSpellcasting?, scalingValues? }`.
          2. **Dual-Chassis Aggregation (Monster Curves vs. Class Tables)**: Monster Racial Hit Dice (`creature_types.json`, `archetypes.json`) scale across arbitrary HD ranges (`1..60+`) and retain formulaic progression curves (`babCurve`, `fortCurve`, `refCurve`, `willCurve`) on `HitDieTrack`. Character class tracks, by contrast, carry `explicitBab`, `explicitFort`, `explicitRef`, and `explicitWill` populated directly from `classDef.progression[classLevel - 1]` via `buildHitDieTrackFromClass(classDef, level)`. `aggregateProgressionChassis` uses the explicit table values when present and evaluates the curve otherwise, ensuring zero divergence from printed rulebooks.
          3. **Direct Snapshot & Delta Helpers**: `getClassLevelRow(classDef, level)` provides an instant $O(1)$ query for what any class level looks like, `collectClassFeaturesUpToLevel` resolves cumulative features and ACF swaps up to that level, and `computeEffectiveClassCastingLevel` aggregates caster levels across base and prestige classes using the exact rows where `advancesSpellcasting` matches the casting tradition.
          4. **Chronological Actor Level Ledger (`levelHistory`)**: Every character creation and level-up records an entry in `DnD35EntityData.levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>`, capturing `{ characterLevel, classId, classLevel, hpRolled, abilityScoreIncrease?, addedSkillRanks, selectedFeats, selectedAcfs, learnedSpells }`.
          5. **Permanent Level Drain & Negative Levels Engine**:
             - **Permanent Level Drain (`applyPermanentLevelDrainToActor(state, entityId, levelsDrained)`)**: Pops the last $N$ records from `levelHistory` in strict LIFO order and calls `rebuildActorStateFromLevelHistory` to deterministically recompute `tracks`, `maxHp` (including retroactive Constitution changes), `abilityScores`, `skillRanks`, `feats`, `selectedAcfs`, `knownSpells`, and Unified Effect Provider `statModifiers`.
             - **Temporary Negative Levels (`applyNegativeLevelsToActor(state, entityId, count)`)**: Injects Unified Effect Provider `StatModifier`s (`-1` attack, `-1` saves, `-5` HP per negative level) with `sourcePath: "condition:negative_level"`.
          6. **Permanent Architectural Standard**: This level-by-level progression table structure and chronological ledger are established as canonical standards for all class progressions in the engine and must not be reverted to curve-only class representations.

    17. **Pluggable Ruleset Cartridge Validators (`RulesetContract.validateCampaignRuleset`) & Disk Parity Enforcement**:
        - _Context_: In a multi-ruleset engine, different RPG tabletop systems require fundamentally different schemas and structural invariants (e.g. Classic has linear XP tables and direct ATK/DEF bounds; D&D 3.5e has multi-file classes with levels 1..20 progression tables, ACFs, 22 Cleric Domains, Prerequisite ASTs, and 15 Creature Type engines; future systems like *Shadow of the Demon Lord* will have Paths, Boons/Banes, and Insanity). Hardcoding ruleset-specific checks in the core engine validator violates Tier 1/Tier 2 separation and couples unrelated tabletop systems. Furthermore, decomposing system content into modular per-entry files (`archetypes/`, `classes/`, `feats/`, `races/`, `spells/`, `templates/`) introduces the risk of orphan files or mismatched identifiers.
        - _Decision_:
          1. **Tier 1 Base Console Validator (`src/editor/campaign_validator.ts`)**: Stays 100% agnostic to any specific RPG tabletop system, validating shared campaign structures (maps, quests, triggers, dialogues, entities, reachability, and fuzzer smoke tests) and delegating to `ruleset.validateCampaignRuleset?.(campaign)`.
          2. **Tier 2 Cartridge Validators**: Each ruleset implements its own dedicated validator via the `RulesetContract` hook:
             - **`checkClassicRuleset` (`src/rulesets/classic/classic_validator.ts`)**: Enforces empty `systemContent` (zero foreign ruleset leakage), strictly increasing XP `requiredXp` across advancement levels, and positive baseline fighter HP.
             - **`checkDnD35eRuleset` (`src/rulesets/dnd35e/dnd35e_validator.ts`)**: Enforces full `DnD35SystemContentSchema` validation, outer-key vs. inner-ID parity across all 9 registries, class progression table continuity (`1..maxLevel`) and monotonicity, ACF swap validity, race favored-class/creature-type references, template conversion targets, Prerequisite AST `race_in` references, and campaign `archetypeId` resolution.
          3. **Tier 3 Disk-to-Descriptor Parity (`scripts/run-validator.ts`)**: Automated CLI check running during every `verify.sh` build, asserting a strict 1:1 match between files on disk in `public/data/rulesets/<id>/<category>/` and descriptors in `getSystemContentFiles()` (failing if orphan files exist on disk), and asserting `filename stem === outer key === inner ID`.

    18. **Universal `DnD35EffectBundleSchema`, Unified Race + RHD Progression (`races/<id>.json`), and First-Class SRD NPC Classes**:
        - _Context_:
          1. Previously, playable races (`races/`) and monster statblocks (`archetypes/` + `dragon_families.json`) lived in separate registries with different schemas, even though D&D 3.5e treats every creature symmetrically as a Race Chassis + Racial Hit Dice (`rhdProgression`) + optional Class Levels. Furthermore, size-gated natural weapons on True Dragons (`wings`, `tail_slap`, `crush`, `tail_sweep`) are a property of the Dragon's age-category progression tiers rather than a global rule on all wing or tail attacks.
          2. Cleric Domains, Creature Types, Subtypes, and Skills were stored in monolithic root JSON files, and Domain granted powers were represented as loose modifier arrays rather than named, atomic bundles—making it impossible for class features or prestige classes (like *Ordained Champion*) to trade or suppress a domain's granted power as a single unit.
          3. Feats, class features, racial traits, and domain powers span passive bonuses, conditional bonuses, virtual feat grants that bypass prerequisites (Ranger Combat Style), variable combat dials (Power Attack), and activated/spell-like abilities.
        - _Decision_:
          1. **Universal `DnD35EffectBundleSchema`**: Defined a single composable mechanical bundle schema shared across Feats, Class Features, ACFs, Domain Granted Powers, Racial Traits, Creature Types, Subtypes, and Templates. Each bundle has a stable `bundleId`, `category` (`'ex' | 'su' | 'sp' | 'trait'`), `usageMode` (`'passive' | 'activated' | 'toggle' | 'variable_dial' | 'spell_like' | 'triggered'`), optional `activationCondition` self-tag predicates, `modifiers`, `ruleOverrides`, `grantedFeats` / `virtualFeatGrants` (`ignorePrerequisites: boolean`), `classSkillsAdded`, `senses`, `immunities`, `vulnerabilities`, and `activatedAbilities`. Suppressing a `bundleId` in `DnD35EntityData.suppressedBundleIds` atomically disables all modifiers and feat grants from that bundle.
          2. **Unified `races/<id>.json` with `rhdProgression` Separation**: Consolidated all 75 playable races, monster races, 10 True Dragon varieties, and 4 Elementals into `public/data/rulesets/dnd35e/races/<id>.json`. Intrinsic racial traits live on the Race Chassis, while Racial Hit Dice (`baseHdCount`, `saveCurveOverrides`, `advancementByHd`, and multi-step `tiers` with creature-specific `unlockedNaturalWeapons`) live in `rhdProgression`.
          3. **5 SRD NPC Classes (`warrior`, `expert`, `adept`, `aristocrat`, `commoner`)**: Modeled as full 20-level classes (`isNpcClass: true`, `trackCategory: 'npc'`) selectable by both NPCs/monsters and PCs, supporting fractional NPC CR scaling (`computeNpcClassCrContribution`), the Nonelite Ability Array (`[13, 12, 11, 10, 9, 8]`), 1-HD humanoid replacement (`baseHdCount: 0`), and `stripClassLevels: true` on *Skeleton* and *Zombie* templates.

    19. **Canonical Attack Sequence & Equipped Weapon Resolution, Declarative Tactical Doctrines, Decoupled Level-Up & Multi-Mode Floor Traversal (Milestone 112.6)**:
        - _Context_:
          1. Melee attack resolution previously relied on flat weapon stats on `DnD35EntityData` rather than actual items in `EquipmentComponent.slots`. Furthermore, full-round attack sequences were not integrated into the live melee dispatch loop, risking divergence between single strikes and full attacks.
          2. In D&D 3.5e, a character can make a Full Attack if they haven't moved or took only a 5-foot step (`distanceMovedThisRoundFt <= 5`), whereas moving $> 5$ ft permits only a single Standard Attack.
          3. Character creation selected starting equipment packages, but never materialized physical item entities into `InventoryComponent` or equipped them into `EquipmentComponent.slots`.
          4. Leveling up: `grantDnD35eXp` previously automatically bumped `tracks` and HP upon crossing an XP threshold, bypassing the player's interactive level-up choices in the UI and risking divergence from `levelHistory`.
          5. Tactical stances/doctrines (Power Attack, Combat Expertise) used hardcoded feat string checks in Cartridge code instead of declarative schemas.
          6. Moving onto chasms or liquids blocked all actors, preventing flying or swimming creatures from traversing non-solid hazards.
        - _Decision_:
          1. **SSOT Weapon Resolution & Attack Sequencing**: `resolveEquippedWeaponProfile` inspects `EquipmentComponent.slots`, resolves item entities, calculates size scaling, material properties, and returns structured profiles. If unarmed, SRD Unarmed Strike stats scale by creature size (`1d3` Medium, `1d2` Small, `1d4` Large, bludgeoning, 20/x2). `resolveDnD35eMeleeAttack` queries `distanceMovedThisRoundFt <= 5` to trigger `buildFullAttackSequence` (iteratives + off-hand + natural attacks) or a single standard attack.
          2. **Starting Equipment Physical Materialization**: `applyCharacterCreationToPlayer` generates item entities with proper components and equips weapons/shields/armor into `EquipmentComponent.slots`.
          3. **Decoupled Interactive Level-Up Progression**: `grantDnD35eXp` strictly updates XP points and alerts the player. Only `applyLevelUpToActor` mutates level, tracks, and appends to `levelHistory`.
          4. **Declarative Tactical Dial Descriptors**: `evaluateTacticalDoctrineModifiers` evaluates declarative `TacticalDialDescriptor`s on active bundles.
          5. **Multi-Mode Floor Traversal**: `canTraverseTile(tileDef, movementModes)` checks `traversableBy` / hazard tags against `movementModes`, allowing flying and swimming actors to traverse chasms and water.

    20. **Stage 4 Topological Stat DAG Attack Routine & Two-Stage Effort/Grip Handedness Pipeline (Milestone 112.7)**:
        - _Context_:
          1. In D&D 3.5e, weapon "handedness" is not a static property on an item—it is a two-stage function of (a) the weapon's inherent effort designation (`light`, `one_handed`, `two_handed`), the weapon's size (`weaponSize`), and the wielder's current size (`effectiveSize`), followed by (b) the wielder's chosen grip (`one_handed` vs. `two_handed` when a free hand is available, or `double_weapon_twf` on a double weapon) and weapon-specific rules (Rapier `cannot_two_hand_str`, Light weapons gaining no two-handed bonus, Bastard Sword / Dwarven Waraxe 1H-exotic vs. 2H-martial).
          2. Furthermore, when an actor mixes manufactured weapons, multiple limbs ($2..6+$ arms), and natural weapons, any natural weapon on an occupied limb is suppressed while all remaining natural weapons (even normally primary ones like `Bite` or `Gore`) are demoted to secondary (`-5`, or `-2` with *Multiattack*, and $0.5\times \text{STR}$), and Power Attack damage scales per strike ($2\times$ two-handed, $1\times$ one-handed/natural/unarmed, $0\times$ light/off-hand manufactured).
          3. Computing this only at attack time inside `resolveDnD35eMeleeAttack` would leave the Character Sheet, HUD, Paper Doll, and AoO threat checks out of sync and could miss dynamic Stage 1 (`effectiveSize` from *Enlarge Person* / *Polymorph*) or Stage 2 (`effectiveAbilityModifiers.str`) changes.
        - _Decision_:
          1. **Persistent Flags vs. Stage 4 DAG Computation**: Persistent stance choices (`gripMode: 'one_handed' | 'two_handed' | 'double_weapon_twf'`) live on `TacticalDoctrineComponent` alongside `EquipmentComponent.slots` (`limbGroupId`). The complete `attackRoutine: DnD35ResolvedAttackRoutine` is computed in **Stage 4 of `evaluateDnD35eEntityDAG`**, consuming Stage 1's `effectiveSize` and Stage 2's `effectiveAbilityModifiers`.
          2. **Exact 3-Step Effort Ladder (`evaluateWeaponWieldingProfile`)**: $\text{Index}_{\text{eff}} = \text{Index}_{\text{base}} + (\text{Rank}(\text{WeaponSize}) - \text{Rank}(\text{WielderSize})) \in [0, 2]$, rejecting out-of-bounds shifts ($<0$ or $>2$) and applying $-2 \times |\Delta\text{Size}|$ attack penalties.
          3. **Per-Strike Pre-Computed `DnD35ResolvedStrikeProfile`**: Every strike in `attackRoutine.strikes` carries its pre-computed `attackBonus`, `weaponDice`, `strDamageBonus`, `doctrineDamageBonus` (per-strike Power Attack scaling), and `flatDamageBonus`, making `resolveDnD35eMeleeAttack` and UI views thin, unified consumers of the DAG.

    21. **Programmatic Single Source of Truth (SSOT) Responsibility Registries, Parity Validator & Continuous Documentation Sync (Milestone 112.8)**:
        - _Context_: In a large codebase (284+ TypeScript files across Core Console and D&D 3.5e Cartridge), features risk split-brain scenarios where responsibilities are duplicated, conflicting implementations arise, or legacy code paths remain active alongside new systems. Furthermore, markdown documentation easily drifts out of sync with code additions, renames, and deletions.
        - _Decision_:
          1. **Machine-Readable SSOT Registries**: All source code responsibilities are maintained in structured JSON registries (`docs/ssot/ssot_console.json` for Tier 1 Console/Engine files and `docs/ssot/ssot_dnd35e.json` for Tier 2 D&D 3.5e Cartridge files). Each entry defines its architectural tier, domain, responsibility, canonical entry points, ownership boundaries (includes/excludes), and forbidden anti-patterns.
          2. **Automated Markdown Projection**: `scripts/map-codebase.ts` programmatically renders `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md` from the JSON registries, eliminating manual documentation drift.
          3. **Continuous Parity Verification**: `validateSsotRegistries` in `scripts/ssot_parity.ts` enforces 100% file coverage, disjoint partitioning, live TypeScript export validation (verifying every canonical entry point actually exists in the file's exports), and markdown synchronization. This is permanently wired into `scripts/run-validator.ts` and verified via `tests/ssot_registry_parity.test.ts`.
          4. **Process Integration in AGENTS.md**: Step 4 of the Kickoff Flow mandates checking `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md` and providing an SSOT Ownership & Old-Brain Eviction Table when replacing legacy logic. Step 11 of After Writing Code mandates updating the SSOT registries, regenerating markdown maps, and ensuring 0 parity errors.

---

### Milestone 112.9: Declarative Multiclassing, 3-Horizon Stat Pipeline & Per-Class Spellbooks

- **Decision: 3-Horizon Stat Computation Boundary**:
  - Structured the character stat and feature evaluation pipeline into three explicit computation horizons (`src/rulesets/dnd35e/level_ledger.ts` & `src/rulesets/dnd35e/progression.ts`):
    - **Horizon 1 (Level History Ledger)**: Calculates permanent, immutable choices made at each Hit Die step (`levelHistory`: HD gain, class chosen, ability score increases, permanent skill point investments based on INT modifier at time of gain).
    - **Horizon 2 (Aggregated Progression Layers)**: Rebuilds structural progression aggregates from level history (`tracks`, `feats`, `skillRanks`, `scalingPools`, `spellbooksByClass`, and base save/BAB tracks). Crucially, conditional stat modifiers (e.g. `condition: 'self:armor:heavy'`) are preserved in component state rather than dropped during aggregation.
    - **Horizon 3 (Live Equipment & Tag Projection)**: Projects situational semantic tags (`armor:heavy`, `load:heavy`, `trait:literate`, `trait:unencumbered_speed`) dynamically from active inventory and encumbrance without invalidating or re-evaluating `levelHistory`.
  - *Rationale*: Rebuilding the entire character DAG from scratch on every equipment change or buff update causes unnecessary re-calculation of permanent skill point budgets and breaks temporary effect tracking. Separating permanent history (Horizon 1), aggregated structure (Horizon 2), and live situational tags (Horizon 3) enforces strict data isolation and performance efficiency.

- **Decision: Zero Hardcoded Class Behavior (Declarative JSON Schema Driven)**:
  - Extended `ClassDefinition` schema (`src/rulesets/dnd35e/types/dnd35e_system.types.ts`) with declarative parameters: `grantsLiteracy`, `spellAcquisitionMode` (`known_and_prepared`, `prayerbook_prepared`, `spontaneous_known`), `upgradeOnDuplicateFeatureId`, `scalingPoolContribution`, and `grantedTags`.
  - Class-specific exceptions (e.g. Barbarian illiteracy, Cleric/Paladin Turn Undead stacking pools, Rogue/Barbarian Uncanny Dodge duplicate feature promotions to Improved Uncanny Dodge) are declared entirely in class JSONs (`public/data/rulesets/dnd35e/classes/*.json`) without hardcoded `if (classId === 'barbarian')` or `if (hasFeat('multiattack'))` branches in baseline engine loops.
  - *Rationale*: Preserves Rule 16 & Rule 17 of `AGENTS.md` (Leverage Generic Console Systems and Baseline Rules + Declarative Overrides). Any custom homebrew or modded class can define literacy rules, spellbook styles, or scaling pool contributions using standard JSON attributes without modifying TypeScript engine code.

- **Decision: Per-Class Spellbook State Isolation**:
  - Isolated spellcasting state by class using `spellbooksByClass: Record<string, SpellbookState>` and `learnedSpellsByClass: Record<string, string[]>` on `Dnd35eProgressionComponent`.
  - Step validation (`validateCharacterCreationStep` & `validateLevelUpStep`) automatically bypasses manual spell steps for `prayerbook_prepared` casters (Clerics, Paladins, Druids) while spawning dynamic per-class spell tabs for Arcane casters (Wizards, Bards, Sorcerers).
  - *Rationale*: Multiclass spellcasters in D&D 3.5e keep distinct spell lists, caster levels, and preparation slots per class. Mixing learned spells into a single unified array creates ambiguous spell DC calculations and breaks preparation UI gating.

---

### Milestone 117: Mid- & High-Level Spells (4th–9th Level) & 100% 22-Domain Grimoire Coverage

- **Decision: Modular High-Level Spell Effect Units (`energy_drain`, `save_or_die`, `summon`, `form_overlay`)**:
  - Expanded `DnD35SpellEffectUnitSchema` with 4 discriminated union variants:
    - `energy_drain`: Models negative levels with scaling duration or permanence.
    - `save_or_die`: Models thresholded/conditioned kill, banish, stun, and petrify effects with target HP/HD brackets (`minTargetCurrentHp`, `maxTargetCurrentHp`, `minTargetHitDice`, `maxTargetHitDice`) and on-save partial damage fallbacks.
    - `summon`: References canonical races (`sys.races`) and optional templates (`sys.templates`) in `summonPool` arrays with count dice and CL scaling.
    - `form_overlay`: Parameterizes polymorph, baleful polymorph, and shapechange transformations with allowed creature types and ability grants.
  - *Rationale*: Adheres to ECS data purity and Rule 18 (Universal Actor Symmetry). Avoids custom hardcoded spell mechanics by expressing complex 4th–9th level spell behaviors as data-driven effect units evaluated uniformly by `evaluateSpellEffectUnitsForTarget`.

- **Decision: Declarative Augment Summoning & Effective Caster Level Modifiers (Zero Feat Spaghetti)**:
  - Eliminated any potential `if (hasFeat('augment_summoning'))` branching in spell resolvers. Instead:
    - `augment_summoning.json` emits `modifiers` targeting `"summoned_creature:str"` and `"summoned_creature:con"` gated by `condition: { effectTagsAny: ["subschool:summoning", "summoning"] }`.
    - `materializeSummonedCreatureModifiers` in `spell_modifiers.ts` generically scans active caster `StatModifier[]` targeting `"summoned_creature:<stat>"`, validates against the spell's projected `effectTags`, strips the prefix, and stamps hierarchical `sourcePath` provenance (`"spell:<id>:<castId>/unit:<unitId>/<casterMod.sourcePath>"`).
    - `resolveSpellEffectiveCasterLevel` evaluates any active caster `StatModifier[]` targeting `"caster_level"` against spell effect tags (e.g. Good/Healing domain +1 CL).
  - *Rationale*: Preserves Rule 17 & Rule 19 of `AGENTS.md`. New feats, items, or domains that enhance summoned creatures or boost caster level for specific descriptors/schools require zero code changes.

- **Decision: 100% Referential Coverage Across All 22 Cleric Domains**:
  - Expanded the modular spell catalog from 98 to 289 spell definitions, ensuring every domain spell slot (`domainSpells["1".."9"]`) across all 22 Cleric Domains references a valid, canonical spell file in `public/data/rulesets/dnd35e/spells/<id>.json`.
  - Enforced disk and registry parity via `system_content_spell_ids.ts` and automated validation in `class_race_validator.ts` and `tests/dnd35e_m117_spells.test.ts`.
  - *Rationale*: Eliminates broken domain lookups or missing prayerbook spells in character creation, level-up, and domain preparation loops.

---

### Phase 26 (Milestones 118 & 119): Console UI Slot & Modal Host API vs. Hardcoded Cartridge `UIMode`s

- **Decision: Generic Console UI Slot & Modal Host API (`src/rendering/ui/cartridge_ui_registry.ts`, `UIMode.CartridgeModal`, `IntentType.ToggleCartridgeModal`)**:
  - Evicted ruleset-specific `UIMode` enum members (`UIMode.CharCreation`, `UIMode.LevelUp`) and eliminated direct D&D 3.5e UI imports from Tier 1 Console files (`game-state.types.ts`, `presenter.ts`, `session_dom.ts`, `session_controller.ts`, `input_handler.ts`, `hud_alerts.ui.ts`).
  - Introduced `UIMode.CartridgeModal = 'cartridge_modal'` paired with `activeCartridgeModalId?: string | undefined` on `GameState` and `ModalFrame`, backed by a declarative `CartridgeUIAdapter` registry (`cartridge_ui_registry.ts`).
  - Wired all D&D 3.5e UI surfaces (`'char_creation'`, `'level_up'`, `'character_sheet'`, `'spellbook'`, the HUD Tactical Doctrine Bar, and the `'Level Up Available!'` alert ribbon) through `src/rendering/ui/dnd35e_ui_adapter.ts`.
  - *Rationale*: Hardcoding `UIMode.Spellbook`, `UIMode.CharacterSheet`, `UIMode.CharCreation`, or `UIMode.LevelUp` in Tier 1 Console enums and `presenter.ts` violates `AGENTS.md` Rule 16 (Three-Tier Placement Heuristic). A Console-level UI Host API lets any Cartridge register arbitrary modals, hotkeys, dock commands, HUD slots, and alert ribbons while keeping the Console 100% ruleset-agnostic and centrally managing LIFO ESC stack behavior, RTwP auto-pause restoration, and `PresentationDomain` dirty-flag gating.

---

### Milestone 121: Feature-Driven Class Progression, ACF Reactivity & Tagged Companion Stat DAG

- **Decision: 100% Feature-Driven Class Choice Gating over Class-ID & Level Constants**:
  - Evicted all hardcoded class-ID checks (`classId === 'cleric' | 'wizard' | 'druid' | 'ranger' | 'rogue'`) and magic progression constants (`RANGER_COMBAT_STYLE_LEVEL`, `RANGER_IMPROVED_COMBAT_STYLE_LEVEL`, `RANGER_COMBAT_STYLE_MASTERY_LEVEL`, `RANGER_ANIMAL_COMPANION_MIN_LEVEL`, `RANGER_FAVORED_ENEMY_UPGRADE_LEVELS`, `ROGUE_SPECIAL_ABILITY_LEVELS`, `CLERIC_REQUIRED_DOMAIN_COUNT`) across `character_builder.ts`, `builder_validation.ts`, `builder_levelup_validation.ts`, `ledger_choices.ts`, and the Character Builder / Level-Up UI views.
  - All class option UI panels, validation requirements, and virtual feat grants now inspect active class features (`collectClassFeaturesUpToLevel(classDef, level, selectedAcfs)`) and `scalingPoolContribution` transitions (`animal_companion_effective_level`, `familiar_master_effective_level`).
  - *Rationale*: Hardcoding `classId === 'wizard'` or `level === 2` prevented Sorcerers from selecting a Familiar at creation, failed to suppress the Familiar requirement when a Wizard selected the *Abrupt Jaunt* ACF (`wizard_abrupt_jaunt_1` replacing `summon_familiar`), and prevented modded or prestige classes from reusing Domains, Combat Styles, Favored Enemies, or Special Ability pools.

- **Decision: Tag-Driven `companions` Array & 4-Stage Topological Stat DAG Evaluation for Servants**:
  - Unified servant definitions under `companions: ReadonlyArray<DnD35CompanionEntry>` where each entry carries `tags: ReadonlyArray<string>` (`['animal_companion']`, `['familiar']`, or merged `['animal_companion', 'familiar']`).
  - Refactored `syncActorCompanionsAndFamiliars` in `src/rulesets/dnd35e/companions.ts` to stack advancement bonuses per tag onto the servant's `DnD35EntityData` and evaluate its combat stats (`maxHp`, `attackBonus`, `acBreakdown.fullAC`, `saves`, `effectiveAbilityModifiers`) through `evaluateDnD35ActorStatDAG`.
  - *Rationale*: Separate `animalCompanionId` and `familiarId` spawners duplicated entity creation logic, bypassed size/DEX/CON DAG calculation, and could not represent prestige class dual-role servants (such as an Arcane Hierophant's *Companion Familiar*) where a single creature receives both Druid Animal Companion and Wizard Arcane Familiar progression simultaneously.

---

### Hot-Path Schema Validation Ban, `WeakMap` Registry Memoization & Sub-Domain Telemetry

- **Decision: Ban Uncached Zod `.parse()` / `.safeParse()` in Turn & Render Hot Paths; Memoize Static System Content via `WeakMap` While Keeping Derived Entity DAGs 100% Stateless**:
  - Added `WeakMap<object, DnD35SystemContent | null>` memoization to `getDnD35SystemContent` and `parseDnD35SystemContent` (`src/rulesets/dnd35e/types/dnd35e_system.types.ts`) keyed on `campaign.systemContent`, while keeping `evaluateDnD35eEntityDAG` (`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`) 100% stateless.
  - Expanded `src/core/performance.ts` to record per-subsystem turn timings (`dispatchActionMs`, `stabilizationMs`, `fieldsAndInvestigationMs`, `cadenceAndLedgerMs`, `fovAndExploreMs`, `autoPauseMs`) and per-domain render timings (`snapshotBuildMs`, `canvasDrawMs`, `overlaysMs`, `hudDomainMs`, `logDomainMs`, `inventoryDomainMs`, `modalsDomainMs`, `debugDomainMs`), exported via the Settings menu **Download Telemetry** button.
  - *Rationale (Lessons Learned from Turn-446 Telemetry Profile & Cache Coherency Audit)*:
    - Profiling `dnd35e-crypt` (`dungeon_1`, 33 active actors) via exported JSON telemetry revealed that `canvasDrawMs` was only `0.07ms`, while `dispatchActionMs` on every successful `Move` was **~35ms**, `snapshotBuildMs` was **~35ms**, and `hudDomainMs` was **~98ms** (`avgTotalMs: 126.6ms` per frame).
    - Every 33ms multiple traced directly to `getDnD35SystemContent(state.campaign)` calling `DnD35SystemContentSchema.safeParse(campaign.systemContent)` from scratch on every stat query — re-validating all **752 modular SRD JSON definitions** (feats, spells, classes, items, archetypes, races, domains, skills, templates, creature types, subtypes) once per actor move, once in `buildViewportSnapshot`, and three times per `PresentationDomain.HUD` update!
    - Worse, because each AI monster's `Move` took ~35ms, every single AI actor exceeded the scheduler's `4ms` `FRAME_BUDGET_MS` (`schedulerSliceYields: 627`), forcing `runTurnBasedLoop` to yield via `setTimeout(..., 0)` after **every individual AI monster** and triggering a full 135ms `requestAnimationFrame` render frame between each of the ~15 AI actors ($\approx 2.5\text{ seconds}$ per player step).
    - Memoizing `getDnD35SystemContent` by `campaign.systemContent` object identity in a `WeakMap` turns a 34ms O(N) schema validation into an O(1) reference lookup ($<0.001\text{ms}$), allowing all 15 AI actors to finish inside a single $<2\text{ms}$ scheduler slice. Because `campaign.systemContent` is static rulebook data during gameplay and `applyPatch` deep-clones the document on every Campaign Editor edit, keying on `campaign.systemContent` has zero risk of cache desynchronization. Conversely, we intentionally do **not** cache derived `evaluateDnD35eEntityDAG` results (~0.04ms pure arithmetic) so actor stats, equipment, overlays, and stances are always computed fresh from live `GameState` (`AGENTS.md` §9).
    - Inspecting `renderDebugMetrics.missingSprites` in the same telemetry export also surfaced unresolved portal entity `spriteId`s (`stairs_up` / `stairs_down`), which were fixed by resolving `state.campaign.tiles[stairTileKey]?.spriteId` in `bootstrap.ts` and `map_generation_spawner.ts`.

---

### RTwP Area Transition Lifecycle & Scheduler Actor Queue Invalidation

- **Decision: Use `resetSchedulerActors()` on Area Transitions Instead of `clearScheduler()`**:
  - In `src/systems/map.system.ts` (`transitionArea()`), replaced `clearScheduler()` with `resetSchedulerActors()`.
  - Added `resetSchedulerActors()` to `src/core/scheduler.ts` to clear queues, remove actors, and reset accumulated time while strictly preserving `isEngineLocked = false` and keeping `rtwpLoopId` alive.
  - *Rationale*: `clearScheduler()` was designed for tearing down an active run upon game over or main-menu exit; it sets `isEngineLocked = true` and invokes `cancelAnimationFrame(rtwpLoopId)`. When a player transitioned between dungeon floors in RTwP mode, `clearScheduler()` silently killed the animation frame loop and permanently locked the engine. Toggling to Turn-Based mode temporarily cleared the lock because `runTurnBasedLoop()` resets `isEngineLocked = false`. `resetSchedulerActors()` flushes stale actors from the departing floor without severing the active RTwP animation frame ticker.

---

### Declarative Tactical Dials & Universal Ability Projection (Evicting Hardcoded Stance Feat Checks)

- **Decision: Derive Combat Stance and Dial Steppers Declaratively from Owned Feats / Abilities (`variableDial`)**:
  - Eliminated hardcoded feat-ID checks (`if (feats.has('power_attack'))`, `if (feats.has('combat_expertise'))`) in `src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts`.
  - Tactical steppers and dials are now projected exclusively through `extractActorTacticalDials(feats, sysFeats, suppressedBundleIds)`. Baseline universal combat modes (*Fighting Defensively*, *Total Defense*, *1H/2H Grip Mode*) are declared universally on every combatant without hardcoded UI branching.
  - Fixed `builder_hydrator_creation.ts` so `DEFAULT_PLAYER_ARCHETYPE` archetype feats (`power_attack`, `cleave`, `combat_reflexes`) are explicitly overridden with `feats: []` during fresh character creation, preventing newly rolled characters from inheriting unselected martial feats.
  - *Rationale*: Hardcoding feat IDs in the UI layer violates Tier 1 Console vs. Tier 2 Cartridge inversion of control (`AGENTS.md` §7, Rule 17). It forced every character to display Power Attack and Combat Expertise steppers even without prerequisites, and broke modded or homebrew feats that introduce custom variable dials (e.g., *Deadly Aim*, *Combat Rhythm*). By driving steppers entirely from `featDef.activatedAbilities[].variableDial` or `featDef.effectBundle.activatedAbilities[].variableDial`, the UI dynamically adapts to any variable dial ability.

---

### Multi-Step Action Economy in Turn-Based Mode & Dedicated End-Turn Intent

- **Decision: Preserve Turn Ownership Across 5-ft Movement Steps and Action Budgets; Provide Dedicated `[END TURN]` Action**:
  - In `src/core/loop/intent_cost_resolver.ts`, wired `DnD35ActionBudget` tracking into Turn-Based intent execution for D&D 3.5e.
  - When the player executes a successful 5-ft step (`IntentType.Move`), the engine invokes `consumeMovementStepFt(budget, 5, actorSpeedFt)`. If remaining movement or unspent standard actions persist, `energyCost` is returned as `0`, allowing the player to continue maneuvering and acting within their turn.
  - Standard attack actions consume the standard action budget and deduct standard movement from the round allocation.
  - Once the round budget is completely exhausted (`budget.isExhausted()`), or when the player clicks the `⌛ END TURN` button (rendered in `.crpg-action-pips-strip` in `src/rendering/ui/console_hotbar.ui.ts`, which queues `createWaitAction(playerId)`), `energyCost` is assigned as `100`, cleanly passing the turn to the next actor in the scheduler queue.
  - *Rationale*: Returning `energyCost = 100` unconditionally on any single grid move forced a 30-ft speed character to forfeit their entire round after taking a single 5-ft step. Bridging `DnD35ActionBudget` with `intent_cost_resolver.ts` aligns tactical turn-based play with tabletop rules, while the dedicated `[END TURN]` button allows players to conserve or forfeit surplus movement at will.

---

### Top-Row Hotbar Shortcut Routing & Numpad Isolation

- **Decision: Key Hotbar Slots to Top-Row Number Keys (`Digit1`..`Digit0`, `Minus`, `Equal`) While Isolating Numpad (`Numpad1`..`Numpad9`) for Movement**:
  - In `src/core/input/shortcut_input.ts`, added `resolveTopRowHotbarSlotIndex(event)` checking `event.code` (`Digit1` through `Digit0`, `Minus`, `Equal`) and ensuring `!event.code.startsWith('Numpad')`.
  - Updated `isAction(event, action)` in `src/core/settings.ts` so top-row `Digit2`, `Digit4`, `Digit6`, `Digit8` are never consumed by single-digit numpad cardinal movement bindings (`"2"`, `"4"`, `"6"`, `"8"`).
  - *Rationale*: Using `event.key === '1'` indiscriminately triggered hotbar slot 1 when pressing `Numpad1` (Southwest movement in traditional roguelike keymaps), while conversely blocking players from using top-row number keys for quickslot ability activation. Checking `event.code` decouples top-row hotbar firing from 8-directional numpad navigation.

---

### Event-Cursor State Stabilization & Immediate Intent Bypass

- **Decision: Process Global Triggers with Advancing Event Cursor (`startIndex` / `nextEventIndex`) Across Stabilization Iterations & Bypass Stabilization for Immediate UI Actions**:
  - In `src/systems/trigger.system.ts`, updated `processGlobalTriggers(state: GameState, startIndex = 0): ProcessGlobalTriggersResult` to accept an event start cursor and return `{ state, nextEventIndex }`.
  - In `src/core/state_stabilizer.ts`, `resolveStateStabilization()` maintains `processedEventIndex` across its iterative loop (`MAX_STABILIZATION_ITERATIONS`), only evaluating newly queued events emitted by damage or consequence callbacks.
  - In `src/core/loop/intent_cost_resolver.ts`, added an early return for `isImmediate` UI actions (such as modal toggles, settings, ledger) that produce `energyCost === 0` and emit no gameplay events.
  - *Rationale*: Previously, `resolveStateStabilization()` repeatedly invoked `processGlobalTriggers(nextState)` from `eventIndex = 0` on every loop iteration. Because `state.events` is preserved across stabilization iterations (and only drained into telemetry at the end of the turn), any iteration that triggered secondary stabilization re-scanned already-processed events from index 0. This recursively generated debug traces and triggered consequences, quickly blowing past `MAX_TRIGGER_LOOPS = 500` and crashing with `TriggerRunawayError: Infinite loop detected in global triggers.` Advancing `processedEventIndex` guarantees that every event is evaluated at most once per trigger cycle, while bypassing stabilization on immediate UI intents eliminates superfluous simulation cycles on keystrokes that only toggle DOM views.

---

### Composable Armament Inheritance, First-Class Item Enhancements & Base Weapon Tag Matching (Milestone 123)

- **Decision: Separate Base Armament Templates (`baseItemId`) from First-Class Item Enhancements (`item_enhancements.json`) and Project Canonical `weapon:<baseWeaponId>` Tags**:
  - Added `baseItemId?: string` and `enhancements?: string[]` to `ItemDefinitionSchema` (Tier 1) and serializable instance overrides (`customName`, `customDescription`, `specialMaterial`, `enhancementBonus`, `enhancements`) to `ItemComponent`.
  - Created `public/data/rulesets/dnd35e/item_enhancements.json` registering first-class weapon and armor enhancements (*Flaming*, *Flaming Burst*, *Frost*, *Icy Burst*, *Shock*, *Shocking Burst*, *Keen*, *Ghost Touch*, *Holy*, *Unholy*, *Speed*, *Animated*, *Fortification*).
  - Implemented `resolveEffectiveItemDefinition()` to recursively merge physical base item chassis data with variant presets and runtime ECS component overrides.
  - In `attack_routine.ts`, strikes emit both `weapon:<baseWeaponId>` and `weapon:<itemId>` in `strikeEffectTags`.
  - Added `getCanonicalBaseWeapons()` to filter out variants for the War Domain deity favored weapon selector and Feat target picker, and enforced strict `targetId` checking in `evaluatePrerequisiteAST`.
  - *Rationale*: Duplicating full `weaponStats` across magic variants (`flaming_longsword_plus1.json`, `longsword_plus1.json`, `masterwork_longsword.json`) severed their connection to the base weapon. Striking with a `+1 Longsword` emitted `weapon:longsword_plus1`, breaking *Weapon Focus (Longsword)*, *Weapon Specialization*, *Improved Critical*, and Cleric *War Domain* favored deity weapons as soon as the player upgraded gear. Treating enhancements as first-class objects composed onto a base chassis restores canonical SRD behavior and allows custom or dynamic weapon creation (like *Holy Avenger*) without copy-pasting statblocks.

---

### Zero Content-ID Branching (`AGENTS.md` Rule 21), Declarative Special Attack Tagging & Two-Handed Martial Equivalence

- **Decision: Ban Tier 3 Content-ID and Bespoke-Property Branching Across UI Projectors, Tag Projectors & Prerequisite Builders (`AGENTS.md` Rule 21 + "New Content Mod" Litmus Test)**:
  - Hardened `AGENTS.md` with **Golden Rule 21** and a mandatory **Declarative Purity & Anti-Hardcoding Audit Table** in Step 4/Step 6 so no `.ts` projector, builder, or UI helper branches on specific feat IDs (`rapid_reload`), domain IDs (`sun`), weapon IDs (`bastard_sword`), or bespoke sub-objects (`raceDef.breathWeapon !== undefined`).
  - Extended `DnD35FeatRepeatableSchema` with `targetCategory: 'natural_weapon'`, `weaponProficiencyFilter: 'simple' | 'martial' | 'exotic'`, and `allowedTargets: string[]` so *Ability Focus*, *Exotic Weapon Proficiency*, *Martial Weapon Proficiency*, *Rapid Reload*, and *Improved Natural Attack* configure their dropdown pools and `effectTagsAll` bindings strictly from JSON.
  - Added declarative `grantedTags` (`"trait:special_attack"`, `"feature:turn_or_rebuke"`) on `breathWeapon`, `OnHitRiderDescriptor`, `templates/half_dragon_*.json`, `domains/sun.json`, and class `featureDetails`, harvested generically in `races.ts` and `semantic_tags.ts`, and resolved `+2` special ability save DCs via `resolveSpecialAbilitySaveDc`.
  - Derived `Weapon Focus` eligibility for `isExotic1HMartial2H` weapons (`bastard_sword`, `dwarven_waraxe`) directly from `sysContent.items` inside `collectActorProficiencies`, removed the `martial_weapon_proficiency:<id>` exotic leak in `item_inheritance.ts`, fixed Branch 4 two-handed nonproficiency checks in `equipment_physics.ts`, and modeled *Improved Natural Attack* as a `StatModifier` (`natural_damage_size_step: 1`) stepped via `stepDamageDiceLadder` in `buildActorNaturalWeaponLimbs`.
  - *Rationale*: Rule 17 previously forbade `if (hasFeat(...))` in combat resolvers, leaving an audit gap in UI pickers, tag projectors, and prerequisite builders. Enforcing the "New Content Mod" Litmus Test guarantees campaign authors can add new weapons, feats, domains, templates, or monsters purely in JSON without modifying TypeScript engine or cartridge files.

---

### Live On-Hit Rider Combat Pipeline, Owned-Target `$selected` Gating & Legacy Rule 21 Eviction (Milestone 132)

- **Decision: Thread `OnHitRiderDescriptor`s Live Into Strike Resolution, Gate Targeted Feats via `$selected` & `naturalWeaponIds`, and Evict Remaining Legacy Content-ID Branches**:
  - Threaded `NaturalWeaponDescriptor.riders` through `NaturalWeaponLimbEntry.riders` and `DnD35ResolvedStrikeProfile.onHitRiders` into Phase 3 of `executeCombatStrikeExchange` (`combat_exchange_pipeline.ts`), routing `'injury'` gating through `mitigateIncomingDamage` + `shouldTriggerOnHitRider`, immunity / nonability checks, and dynamic `resolveSpecialAbilitySaveDc` (`StatModifier` `special_ability_save_dc`).
  - Added `$selected` tag interpolation (`"tag": "special_attack:$selected"`) and `PrerequisiteEvalContext.naturalWeaponIds` to `prerequisites.ts` so *Ability Focus* and *Improved Natural Attack* validate and filter their UI target `<select>` dropdowns strictly against capabilities actually possessed by the actor (`special_attack:<id>` and owned `naturalWeaponIds`).
  - Replaced legacy content-ID branches in `effect_bundle.ts` (strictly `targetCategory` + `baseBundle.category === 'proficiency'`), `builder_prereq_proficiencies.ts` (`DnD35WeaponStatsSchema.proficiencyEquivalentWeaponId` + `DnD35DomainDefinitionSchema.grantsDeityFavoredWeaponProficiencyAndFocus`), `ledger_choices.ts` (`DnD35ClassFeatureDetailSchema.combatStyleFeatByChoice`), and `semantic_tags.ts` (pure `isActivationConditionMet` evaluation).
  - *Rationale*: Having `OnHitRiderDescriptor` only in schema without live strike execution left monster poison/paralysis/energy drain dormant in combat; lacking per-target ownership gating allowed characters with one special attack or natural weapon to select feats targeting unrelated abilities/limbs. Completing these pipelines while purging remaining legacy branches brings the entire feat/proficiency/combat stack into full Rule 21 compliance.

---

### Entity-Agnostic Console Turn Model, Scheduler Continuation & Per-Entity Action Budgets (Milestone 133)

- **Decision 1: Track Intra-Turn Continuation Explicitly in `scheduler.ts` (`activeContinuationActor`) Rather Than Passing `0` to `ROT.Scheduler.Action.setDuration`**:
  - Calling `ROT.Scheduler.Action.setDuration(0)` falls back to `this._duration || this._defaultDuration` (`0 || 1`), silently advancing scheduler time by `1` tick and letting other Turn-0 actors (`key = 1`) preempt a mid-round actor.
  - `src/core/scheduler.ts` now tracks `currentScheduleActor` and latches `activeContinuationActor` whenever `setTurnDuration(duration <= 0)` is called, clearing both references on `initEngine`, `removeActor`, `resetSchedulerActors`, and `clearScheduler`.
  - *Rationale*: Zero-cost intra-turn actions (`energyCost === 0`, e.g. 5-ft grid steps or Swift actions within a 6-second round) must keep the acting entity's turn latched so `turnStartProcessedForActor` (`status-effect.system.ts`, AI cooldowns) executes strictly once per round without Turn-0 priority inversion.

- **Decision 2: Isolate Console Turn Boundaries from Cartridge Action Models & Hydrate Per-Entity Budgets Dynamically**:
  - Removed the `if (!isPlayer)` fractional energy bypass from `resolveDnD35eActionEnergyCost` and unified `turnStartProcessedForActor` in `game-loop.ts`, keeping `isPlayer` scoped solely to intent supply (`inputQueue` vs. `processAITurn`).
  - Added `hydrateEntityRoundActionBudget` (`dnd35e_lifecycle_adapter.ts`) to initialize each entity's `DnD35ActionBudget` at turn start from its traits (`singleActionsOnly`, `trait:single_actions_only`), conditions (`nauseated`, `staggered`, `flat_footed`), vitality status, off-turn immediate reactions, and Layer B `StatModifier`s (`extra_standard_actions`, `extra_move_actions`, `extra_swift_actions`, `extra_aoo`).
  - Replaced legacy `template.templateId === 'skeleton' | 'zombie'` branches in `templates.ts` with declarative `grantedTags.includes('mindless')`, `stripClassLevels`, `hdMultiplier`, and `'single_actions_only'`.
  - *Rationale*: Console should own no inherent action economy; cartridges define the general round/AP rules and entities own their action resources. Treating NPCs identically to the player eliminates the "Move 25 ft + Full-Attack" exploit, fixes per-step status effect ticks on moving enemies, and unlocks heterogeneous creature economies (Zombies, Chokers, Haste, future 3-Action/AP rulesets).

- **Decision 3: Distinguish Active Movement Pools (`hasActorMovementInProgress`) from Generic Action Commitment (`hasActorActedThisTurn`) in AI Gating**:
  - Exposed `canActorPerformIntent`, `hasActorActedThisTurn`, and `hasActorMovementInProgress` via `RulesetContract` and `lifecycle.system.ts`.
  - `huntBehavior` checks `canActorPerformIntent(MeleeAttack) || hasActorMovementInProgress(state, entityId)` before stepping toward targets at `distance > 1`, while `wanderBehavior` aborts when `hasActorActedThisTurn` is true.
  - *Rationale*: Checking `hasActorActedThisTurn` alone in `huntBehavior` cannot distinguish a ranged archer/caster who spent its Standard action (`movementRemainingFt === 0`, `hasActedThisRound === true` — who must hold position) from a melee hunter/zombie mid-way through a started Move or Double Move (`movementRemainingFt >= 5` — who must keep stepping into melee). Separating `hasActorMovementInProgress` solves both cases cleanly across all rulesets.

---

### Standardized 3-Tab Character Sheet, Direct Terminology & Reactive Inventory Integration (Milestone 134)

- **Decision 1: Direct Terminology & Balanced 3-Column Layout (`1fr : 1fr : 1fr`) on Tab 1**:
  - Replaced fragmented, verbose headers (such as "Pen and Paper Skills" or "Tactical Overview") with standardized, direct labels: `SKILLS`, `ATTACKS & MANEUVERS`, `PAPERDOLL & EQUIPMENT`, `ACTIVE ABILITIES & POOLS`, and `LEVEL PROGRESSION`.
  - Set Tab 1 (`Character`) to 3 equal-width columns (`repeat(3, minmax(0, 1fr))`) to accommodate Identity/Vitals/Defenses/Conditions/Skills in Column 1, Attacks/Maneuvers/Abilities/Stances in Column 2, and Paper Doll/Equipment/Backpack in Column 3 without vertical cramping or horizontal scrollbars.
  - *Rationale*: D&D 3.5e character state is dense; previously, players had to flip between separate tabs to inspect skills, equipment, or active traits. Consolidating the core adventuring snapshot onto a single screen provides instant situational awareness during exploration and combat.

- **Decision 2: Seamless Tier 1 Console Widget Embedding Without Cartridge Leakage (Rule 16)**:
  - Tab 1 Column 3 directly embeds the Tier 1 `console_inventory.ui.ts` widget (Paper Doll + Backpack grid + sort/filter toolbar + inspect card).
  - The Cartridge adapter constructs a generic `UIInventoryModel` and attaches standard `ConsoleInventoryCallbacks` (`onEquipItem`, `onUnequipItem`, `onUseItem`, `onHoverItem`, `onSelectWeaponSet`).
  - *Rationale*: Violating Rule 16 by duplicating paper doll or backpack logic inside the Cartridge would create split-brain inventory bugs and maintenance drift. Reusing the Console widget preserves clean architectural boundaries while ensuring full feature parity (12 slots, 4 weapon sets, sorting, filtering, hover inspection).

- **Decision 3: Dismiss Modal Before Dispatching Active Ability Intents (`closeCartridgeModal` + `UseAbility`)**:
  - When clicking `[Use]` on an active ability in Column 2 (e.g. *Turn Undead*, *Smite Evil*), the UI immediately closes the cartridge modal using `closeCartridgeModal(liveState)` before dispatching `queueIntent({ type: IntentType.UseAbility, ... })`.
  - *Rationale*: Targeted abilities require map interaction (such as reticle aiming or spatial targeting overlay). If the full-screen modal remained open, the player would not see the targeting reticle or map changes. Closing the modal synchronously clears the overlay and puts the player immediately into targeting mode.

---

### Declarative ACF `featureDetails` Binding, Spontaneous Conversion & Rule 21 Compliance (Milestone 135)

- **Decision 1: Bind All Base Class ACF Swaps to Declarative `featureDetails` Across Class JSONs**:
  - Populated complete `featureDetails` for all 10 existing Alternate Class Features across `barbarian.json`, `cleric.json`, `fighter.json`, `monk.json`, `paladin.json`, `ranger.json`, `rogue.json`, and `wizard.json`, plus Druid spontaneous summoning in `druid.json`.
  - Configured Wolf Totem Barbarian with `grantedFeats: ["improved_trip"]` so `collectActiveGrantedAndVirtualFeats` awards Improved Trip without requiring Combat Expertise prerequisites.
  - Configured Specialist Conjurer Abrupt Jaunt with `resourcePool` (`poolId: 'abrupt_jaunt'`, `maxBase: 0`, `abilityModStat: 'int'`, `refreshCycle: 'rest_8h'`), Whirling Frenzy with `resourcePool` (`poolId: 'whirling_frenzy'`, `maxBase: 1`, `refreshCycle: 'rest_8h'`), and Fighter Dungeon Crasher with competence modifiers (`save_trap: 2`, `ac_trap: 2`).
  - *Rationale*: Previously, selecting an ACF added its ID to `activeClassFeatures`, but because `featureDetails` entries were missing in the class JSON files, downstream systems (`buildActorResourcePoolsComponent`, `collectActiveGrantedAndVirtualFeats`, `resolveTypedModifiersWithBreakdown`) resolved `undefined`. Declaring them in JSON restores pure ECS data-driven hydration across all classes.

- **Decision 2: Rule 21 Declarative `spontaneousConversionMode` on `DnD35ClassFeatureDetailSchema`**:
  - Added `spontaneousConversionMode?: 'cure_or_inflict' | 'domain' | 'summon_nature_ally'` to `DnD35ClassFeatureDetailSchema` and exported `resolveActiveSpontaneousConversionModes`.
  - In `spellbook_slots.ts`, completely evicted the hardcoded `a === 'cleric_domain_spontaneity_1' || a === 'domain_spontaneity'` content-ID check in `getSpontaneousConversionTargets`.
  - *Rationale*: Hardcoding class-specific feature IDs violated Rule 21 ("New Content Mod" Litmus Test). With `spontaneousConversionMode`, any class, ACF, or prestige class added by a campaign mod author can grant spontaneous casting of cure/inflict spells, domain spells, or summon nature's ally purely through JSON configuration without modifying TypeScript logic.

- **Decision 3: Cross-Reference Validation Hardening for ACF `grantedFeature` in `class_race_validator.ts`**:
  - Extended the system content integrity validator to verify that every `grantedFeature` specified in `classDef.acfSwaps` exists either in `classDef.featureDetails` or in `sys.feats` (for direct feat grants).
  - *Rationale*: ACFs operate by substituting feature IDs at level milestones. If a campaign or ruleset author creates an ACF swap pointing to an unindexed feature ID, the error would fail silently at runtime. Catching missing `featureDetails` at build/test time prevents silent gameplay regressions.

- **Decision 4: Dynamic Tag Projection for Pounce and Special Attacks in `semantic_tags.ts`**:
  - Projected `special_attack:pounce` and `trait:special_attack` whenever `dndData.hasPounce === true` OR `dndData.activeClassFeatures?.includes('pounce') === true`.
  - *Rationale*: Both monster templates/archetypes (setting `hasPounce: true`) and base class ACFs (Lion Spirit Totem adding `pounce` to `activeClassFeatures`) share the identical underlying combat capability. Projecting canonical semantic tags ensures downstream attack resolvers, prerequisite validators, and UI projectors treat PCs and monsters symmetrically per Rule 18.

---

### Relational Flanking Graph, Immediate Reaction Policies & Active ACF Combat Pipeline (Milestone 136)

- **Decision 1: Explicit Relational Flanking Graph (`flankingRelations`) & Synchronized `'flanking'` / `'flanked'` Statuses (`src/rulesets/dnd35e/spatial/flanking_graph.ts`)**:
  - Replaced the isolated ad-hoc flanking loop in `combat_exchange_phases.ts` with `evaluateEntityFlankingTarget` and `syncSpatialFlankingGraph`, persisting `flankingTargetIds` / `flankedByEntityIds` on `DnD35EntityData.flankingRelations` and synchronizing `'flanking'` and `'flanked'` status effects whenever actors step, teleport (`Abrupt Jaunt`), get Bull-Rushed, suffer `distracted_flanked`, or start a turn.
  - *Rationale*: Treating flanking purely as a transient strike-time boolean prevents abilities, AI, status bars, and team-based effects from inspecting who flanks whom, and fails to compose with geometry overrides (`trait:offset_flanking`, `trait:flank_alone`), target debuffs (`status:distracted_flanked`), and defender immunities (`improved_uncanny_dodge`, `trait:all_around_vision`).

- **Decision 2: Configurable Off-Turn Reaction Policies (`TacticalDoctrineComponent.reactionPolicies`) & Two-Step `Abrupt Jaunt` Targeting (`src/rulesets/dnd35e/combat/immediate_reactions.ts`)**:
  - Extended `TacticalDoctrineComponent` with `reactionPolicies?: Readonly<Record<string, ImmediateReactionPolicy>>` supporting `'off' | 'before_melee_attack' | 'before_any_attack' | 'on_enemy_adjacent_move'`, alongside interactive UI toggles/cyclers in the Attacks Tab and hotbar stance bar.
  - Routed on-turn `pool:abrupt_jaunt` activation through a zero-cost `targetingMode` initiation (`maxRangeTiles: 2`, `context: { verb: 'abrupt_jaunt' }`) confirmed via `FireAimedIntent`, reserving Swift/Immediate budget checks strictly for immediate-action intents in `canDnD35eActorPerformIntent` so Standard-action NPC abilities stay properly gated.
  - *Rationale*: Off-turn Immediate Actions in a roguelike cannot interrupt gameplay with blocking popups on every enemy step or swing without breaking flow; declarative per-ability reaction policies preserve crisp turn-based/RTwP pacing while giving Conjurers and Monks full tactical agency.

- **Decision 3: Modular Combat ACF Engines Under the 300-Line Ceiling (`bull_rush_resolver.ts`, `combat_acf_riders.ts`, `attack_routine.ts`)**:
  - Isolated spatial Bull Rush push-back + Dungeon Crasher Tier 1/2 wall-slam math (`4d6 + 2*STR` at L2, `8d6 + 3*STR` at L6) into `bull_rush_resolver.ts`, and Sneak Attack / Penetrating Strike / Charging Smite / Distracting Attack / Whirling Frenzy modifier evaluation into `combat_acf_riders.ts`.
  - Allowed non-integer scaling pool `offset` (`z.number().default(0)` in `DnD35ScalingPoolContributionSchema`) so Rogue's odd-level `sneak_attack_1d6` (`0.5 * level + 0.5`) hydrates cleanly into `scalingPools.sneak_attack_dice`.
  - *Rationale*: Keeping new combat riders modular respects the 300-line ESLint threshold, obeys Rule 21 data-driven scaling pools/tags, and composes cleanly into the 5-phase `executeCombatStrikeExchange` pipeline.

---

### Multi-Feature ACF Swaps, Form Overlays & Runtime ACF Hooks (Milestone 137)

- **Decision 1: Declarative `alsoReplacesFeatures` Array on `DnD35AcfSwapSchema`**:
  - Extended `DnD35AcfSwapSchema` with `alsoReplacesFeatures: z.array(z.string()).default([])`, resolved by `resolveActiveClassFeatures` and cross-checked in `class_race_validator.ts`.
  - *Rationale*: ACFs like *Druidic Avenger* (`UA p. 51`) trade multiple base features (`animal_companion` and `wild_empathy`) for a single feature package. Adding `alsoReplacesFeatures` preserves backwards compatibility with single-feature `replacesFeature` swaps while modeling multi-feature trades cleanly in JSON.

- **Decision 2: Druid *Shapeshift* via Console `PropertyOverlayComponent.statModifiers` / `naturalWeaponsOverride` & `TacticalDoctrineComponent` Stance Groups**:
  - Extended `PropertyOverlayComponent` / `PropertyOverlayLayer` with `statModifiers` and `naturalWeaponsOverride` so `resolveEffectiveEntityDataWithOverlays` projects typed enhancement/competence bonuses (`+4`/`+2`/`+8` `enhancement` to STR and Natural Armor, `+2` `competence` to Reflex in Aerial Form) and form-specific natural weapons (Bite, Talon, Bite + Claws) without overwriting base ability scores (`statOverrides`), and hydrates the round `actionBudget` on TurnBased swift-action invocation.
  - *Rationale*: Reusing `PropertyOverlayComponent` with typed `statModifiers` ensures non-destructive, priority-layered transformations that obey D&D 3.5e enhancement stacking rules rather than replacing base scores like Wild Shape's `statOverrides`.

- **Decision 3: Declarative Runtime Hooks for *Metamagic Specialist*, *Bardic Knack*, *Healing Hymn*, and Cleric *Spontaneous Domain Casting* (*PHB II* p. 37)**:
  - *Spontaneous Domain Casting* (*PHB II* p. 37): Distinguished the Level 1 Cleric ACF (*Spontaneous Domain Casting*, replacing standard *Cure*/*Inflict* conversion with free spontaneous conversion into a single chosen domain `spontaneousDomainId ?? domains[0]` and allowing *Cure*/*Inflict* preparation in `domain` spell slots via `canPrepareSpellInDomainSlot`) from the *Complete Divine* `[Divine]` feat *Domain Spontaneity*.
  - *Metamagic Specialist*: `consumeSpellActionBudget` accepts `bypassSpontaneousMetamagicTimeIncrease` gated on `trait:metamagic_specialist` + remaining `metamagic_specialist` pool charges (`3 + INT mod`), preserving Move actions on spontaneous metamagic casts.
  - *Bardic Knack*: `resolveSkillCheck` and `computePassiveSkillModifier` support `minSkillRanksFloor = max(1, floor(bardLevel / 2))` via `getBardicKnackFloor` (reading `scalingPools.bardic_knack_level` first per Rule 19 Layer C), enabling untrained checks in `trainedOnly` skills and reflecting effective ranks on the character sheet.
  - *Healing Hymn*: Activating `bardic_music` / `healing_hymn` with `healing_hymn` applies `healing_hymn_active`, and `resolveHealingHymnBonus` grants `+Perform ranks` to `healing` spell units cast within `30 ft` of a non-hostile active performer before save halving and undead positive-energy inversion.

---

### Incursion Tactical Mechanics, Composable Target Filtering & Single-Pass Skill Snapshots (Milestone 138)

- **Decision 1: Host Single-Pass `resolveActorSkillsSnapshot` on `DnD35EntityDAGResult` (`src/rulesets/dnd35e/skills/skill_synergies.ts`, `dnd35e_dag_adapter.ts`)**:
  - Consolidated skill check totals, ranks, ability modifiers, 5-rank synergies, ACP, active condition modifiers, Bardic Knack floors, and *Knowledge Devotion* bonuses onto a single `skillsSnapshot` computed during DAG evaluation, replacing duplicated per-caller calculations across Character Sheet tabs, active skill verbs, and combat resolvers.
  - *Rationale*: Recomputing skill totals ad-hoc inside DOM renderers and dungeon verbs risked drift (especially for conditional synergies, `dazzled` penalties, and *Bardic Knack* rank floors) and repeated O(50 skills) scans. Centralizing `resolveActorSkillsSnapshot` guarantees identical numbers across HUD/Dossier display and live d20 rolls.

- **Decision 2: Composable `TargetCategoryFilter` & Budget-Gated Reactive Counterspelling (`target_category_filter.ts`, `counterspell_interrupt.ts`)**:
  - Introduced declarative target category predicates (`self`, `ally`, `enemy`, `door`, `trap`) shared by spatial metamagic (*Judicious Spell*, *Reach Spell*) and AI AoE targeting (`spell.behavior.ts`), alongside immediate-action-budget-gated off-turn counterspelling (`counterspell_interrupt.ts`, *Improved Counterspell*), *Knowledge Devotion* tag-scoped combat bonuses, and `Disable Device >= DC + 5` trap ownership inversion.
  - *Rationale*: Hardcoding ally/enemy checks per spell or AI routine fails on summons, shifting factions, and metamagic overrides. Composing `target_category_filter.ts` lets both AI heuristics and AoE metamagic feats share identical spatial safety semantics, while binding counterspelling to `DnD35ActionBudget` prevents unlimited off-turn interrupts.

---

### Multi-Tile Creature Footprints, Dynamic `spatialIndex` Sync & SRD Squeezing (Milestone 139)

- **Decision 1: Synchronize Multi-Tile Footprints Live in `GameState.spatialIndex` (`movement_footprint.ts`, `footprint_resolver.ts`)**:
  - Separated Tier 1 $W \times H$ grid occupancy and cardinal facing rotation (`movement_footprint.ts`) from Tier 2 D&D 3.5e size/custom footprint derivation (`footprint_resolver.ts`, `footprint` / `footprintsBySize` / `isCompletelyFillingSpace` on races), synchronizing every occupied tile into `spatialIndex` on spawn, size shifts, and *Wild Shape*/*Shapeshift* changes.
  - *Rationale*: Representing Large+ or elongated monsters (`giant_centipede`) as single-tile anchors with radius hacks breaks corridor bottlenecks, diagonal hard-corner rules, flanking geometry, and AoE intersection. Maintaining true occupied cell arrays in `spatialIndex` keeps movement collision, FOV targeting, and scaled canvas rendering strictly consistent.

- **Decision 2: Tiered Pass-Through Physics, SRD Squeezing Penalties & Sub-Zero Healing (`movement.system.ts`, `dag_resolver.ts`, `damage_vitality.ts`)**:
  - Kept friendly/helpless/size-differential (`>= 3` steps)/Tiny `0-ft` reach square pass-through rules in Tier 1 `movement.system.ts`, while projecting squeezing penalties (`-4` Atk / `-4` AC, `2x`/`4x` step cost) and armor speed scaling (`30 -> 20`, `20 -> 15`, `trait:unencumbered_speed`) through Tier 2 DAG/action budget layers; permitted healing living actors below `0 HP` down to `deathHpThreshold`.
  - *Rationale*: Preserves clean Tier 1/Tier 2 boundary isolation (`AGENTS.md` Rule 16) while enforcing authentic D&D 3.5e corridor squeezing and rescuing dying (`-1..-9 HP`) creatures cleanly via positive-energy healing.

---

### World Clock, Area Environment, Declarative `conditionEffects`, SRD Hunger & Light Mechanics (Milestone 140)

- **Decision 1: Declarative `conditionEffects` Registry (`conditions/*.json`) over Hardcoded `switch` Statements**:
  - Replaced the 19-case hardcoded `switch` inside `summarizeConditionEffects` (`maneuvers_conditions.ts`) and the Fear check inside `skill_synergies.ts` with `DnD35ConditionDefinitionSchema` entries in `public/data/rulesets/dnd35e/conditions/<id>.json`.
  - *Rationale*: Enables `dazzled` (`-1` Attack, `-1` Spot, `-1` Search) and Fear/Fatigue escalation chains to remain 100% data-driven without adding skill-ID lists or condition-ID switches in TypeScript (Rules 17 & 21).

- **Decision 2: Player Turn Start World-Turn Increment (`lifecycle.system.ts`) Instead of Energy-Gated Increment**:
  - Moved `globalTurn` advancement, `tickControllerLinksAndOverlays`, and Tier 2/3 cadence from `intent_cost_resolver.ts` (`didGlobalTurnAdvance`) to Player Turn Start inside `runActorTurnStart` (triggered once per player turn in both Turn-Based and RTwP).
  - *Rationale*: Ensures 1 player turn equals 1 6-second world turn symmetrically in both modes without being distorted by Haste, Slow, or intra-turn zero-cost actions.

- **Decision 3: Explicit `AreaDefinition.environmentType` + Configurable `rules.worldClock` & SRD Hunger**:
  - Avoided tag-guessing (which misclassifies underground fortress areas carrying `"camp"` director tags) in favor of explicit `environmentType` (`'outdoors' | 'indoors' | 'underground'`, omitting defaults to `'indoors'`/`'bright'` for legacy compatibility), paired with `rules.hunger.satiationLossPerStandardTurn` (`0.035` default = 1 daily ration of `500` satiation / 24h; `apple` = `125`), lazy respawn CR escalation across elapsed cycles, and bulk rest/wait cadence replay with `"While you rested:"` message digests.
  - *Future Milestone Note*: Quest deadlines and expiration timers are slated for a future milestone integrating directly with `advanceWorldTimeBulk`.

---

### Telemetry-Driven Turn & Render Loop Performance Optimization (Milestone 141)

- **Decision 1: Cross-State, Budget-Resilient `evaluateDnD35eEntityDAG` Memoization Keyed by `CampaignData` (`dnd35e_dag_adapter.ts`)**:
  - Replaced `WeakMap<GameState, ...>` in `evaluateDnD35eEntityDAG` with `campaignEntityDagCache` (`WeakMap<object, Map<EntityId, CachedEntityDAGEntry>>`) keyed by `state.campaign`, caching per-entity DAG results across immutable `GameState` updates via component reference signatures, equipped item refs, active `Field` snapshots, environment profile, and structural `DnD35EntityData` checks (`isSameStructuralDndData` ignoring transient `actionBudget` and `flankingRelations`).
  - *Rationale*: Live telemetry (`dnd35e-crypt`, turns `4906 -> 4912`) showed that per-`GameState` caching suffered a 100% miss rate whenever any unrelated actor moved or expended 5 ft of movement. Returning `{ ...cached.result, dndData: mergeTransientDndData(...) }` eliminates redundant 4-stage DAG recomputations during multi-step movement and NPC turns while guaranteeing callers always receive fresh `actionBudget` and `flankingRelations`.

- **Decision 2: Spatial Reach Pre-Filtering & Movement-Step Fast-Skip for `syncSpatialFlankingGraph` (`flanking_graph.ts`, `dnd35e_lifecycle_adapter.ts`)**:
  - Deferred `resolveEntitySituationalTagContext` + `projectDnD35ActorSemanticTags` in `syncSpatialFlankingGraph` into a lazy `tagsCache` invoked only for hostile pairs within `maxReachFt`, and guarded step-level calls in `onDnD35eActorMovementStep` behind `hasRelevantFlankingNeighborForStep` (`MAX_FLANKING_STEP_CHECK_RADIUS_TILES = 12` = 60 ft or existing `flankingRelations`).
  - *Rationale*: Eagerly projecting semantic tags for 28+ living actors on every 5-ft step and every turn start caused non-combat exploration `Move` actions to consume `10–33ms` per tick.

- **Decision 3: Direct Intra-Turn Settlement, Viewport/Player-Scoped Dirty Domains & Debounced Step Persistence (`game-loop.ts`, `presentation_queue.ts`, `presenter.ts`)**:
  - Added `settleRemainingActorTurn` in `game-loop.ts` so AI actors finishing an intra-turn action with `intent: null` clear `actionBudget` without dispatching a duplicate `applyIntentWithCost(Wait)` pass; removed synchronous per-step `saveCheckpoint(nextState)` (already debounced by `updateState` and checkpointed on area transitions/game-over).
  - Updated `markDirtyFromStateDiff` (`classifyPresentationComponentDiff`) so off-screen NPC component mutations no longer mark `Entities`, `HUD`, or `Inventory` dirty, and gated `renderMenus` in `presenter.ts` to `state.uiMode !== UIMode.Game`.
  - *Rationale*: Eliminates duplicate turn-end stabilization passes, `500+` redundant HUD/DOM redraws across 6 player rounds, and synchronous `localStorage` JSON serialization stalls on every 5-ft tile step.

---

### Display Name Fallback, Perception-Gated Turn Ribbon, Rest Safety & Theme Contrast Tokens

- **Decision 1: Reactive `resolveEntityDisplayName` Cascade (`Name -> ID -> Icon`) in Core ECS (`src/core/ecs/ecs_core.ts`)**:
  - Centralized all entity, item, field, and portal log/UI naming onto `resolveEntityDisplayName(state, entityId, fallback)` following the strict hierarchy: `Identity.name` (+ optional `title`) -> identified/unidentified `Item` name or `itemId` -> `Field` name or `fieldType` -> `Template` name or `templateId` -> `'Adventurer'` (player fallback) -> `Renderable.glyph` -> domain fallback. Added a persistent `characterName` field in D&D 3.5e Character Creation (`builder_core.ts`, `dnd35e_char_builder.ui.ts`) hydrating `IdentityComponent`.
  - *Rationale*: Eliminated scattered glyph-only fallbacks (`"@ dies!"`, `"@ hits g"`) while keeping display labels strictly reactive to identification state and character naming without mutating template data.

- **Decision 2: Perception-Gated RimWorld Turn & RTwP Readiness Ribbon (`src/core/scheduler.ts`, `src/rendering/ui/hud_alerts.ui.ts`)**:
  - Exposed read-only `getActiveTurnActorId()` and `getActorRemainingScheduleTime(entityId)` on `scheduler.ts` plus HUD dirty notifications across yielded turn-loop slices. In `TurnBased` mode, non-player acting entities show their resolved name (and click-to-focus) **only** when `isActorPerceivedByPlayer()` confirms a visible footprint tile and absence of `'invisible'` status/condition; otherwise the ribbon displays `Turn: ???` with click focus disabled. In `RTwP` mode, the ribbon projects `⏸ Tactical Pause`, `⏳ Recovering: X.Xs`, or `🟢 Ready`.
  - *Rationale*: Communicates turn ownership and cooldown wait times immediately so players know when AI cascades are resolving without leaking hidden or invisible actor identities or positions.

- **Decision 3: Declarative Party Rest Safety, Full 8-Hour Recovery, 15-Minute Open-Slot Prep & Hourly Nonlethal Healing (`dnd35e_rest_actions.ts`, `dnd35e_spellbook_actions.ts`, `aoe_rest.ts`, `world_clock.system.ts`)**:
  - Gated 8-hour rest (also reachable from the HUD Command Dock via `t` for non-casters) and spell preparation behind `evaluateActorRestSafety` (checking visible hostiles, active `perTurnDamage > 0` status effects on player or companions, hazardous floor fields, and starvation) with mid-skip interruption in `advanceWorldTimeBulk` / `advanceWorldTimeBulkAsync`.
  - Delegated rest slot recovery to `resolveSpellbookEightHourRest` (enforcing the 8-hour `castTimestampTurn` recent-casting rule), refreshed all resource pool cycles (`refreshCycle === 'rest_8h' | 'short_rest' | 'encounter' | 'round'`) after ability damage healing, applied recovery symmetrically to companions, and dispatched hourly `onWorldHourElapsed` (`ROUNDS_PER_HOUR = 600`) for natural nonlethal healing on living (`con.effectiveScore !== null`) creatures alongside magical healing nonlethal reduction (`spell_cast_effects.ts`).

- **Decision 4: Parchment & Retro-CRT Contrast Token Parity (`console_prototype.css`, `modals.css`, `dnd35e_inspector.ui.ts`, `dnd35e_char_builder_skills.ui.ts`)**:
  - Defined missing `--crpg-text`, `--crpg-border-subtle`, `--crpg-bg-card-hover`, and semantic `--crpg-chip-*` tokens in both `[data-console-theme='parchment']` and `[data-console-theme='retro-crt']`, darkened Parchment gold/green/dim ink colors for legibility on `#dcd2be` parchment, and styled `.dnd35-fullscreen-modal .modal-close-btn` for crisp `×` button contrast.

---

### Shared Sprite Packs, DCSS CC0 Primary Atlas, Per-`spriteId` Fallback & In-Game Attributions

- **Decision 1: Make `dcss` (`CC0 1.0`, 6,185 Sprites) the Primary Shared Pack and Layer `32rogues` as Secondary Fallback (`public/data/sprite_packs/dcss/`, `scripts/pack-dcss-sprites.ts`)**:
  - Packed all `6,029` `32×32` PNGs from `Dungeon Crawl Stone Soup Full/` plus `156` `32×32` spell icons from `crawl-tiles Oct-5-2010/spells/` into 9 categorized atlases (`dungeon`, `monsters`, `items`, `actors`, `effects`, `spells`, `misc`, `gui`, `player_layers`), with **118 canonical aliases** covering all campaign & SRD legacy IDs (`tile_*`, `actor_*`, `monster_*`, `item_*`, plus open-door/chest/coin swaps) and upgraded 75 generic D&D 3.5e SRD item `spriteId`s to distinct DCSS icons.
  - Expanded `32rogues` (`scripts/generate_sprite_mappings.ts`) to include `animals`, `animated_tiles`, `autotiles`, and `items_palette_swaps` (fixing two upstream row typos in `rogues.txt` and `animals.txt` caught by the new PNG bounds validator) and configured `default`, `dnd35e-crypt`, and `realms-of-shroudgarde` with `dcss` primary + `32rogues` fallback.
  - *Rationale*: `dcss` provides broad D&D/fantasy item, spell, and monster variety under permissive `CC0 1.0` licensing, while preserving `32rogues` cleanly as a selectable style & fallback pack without breaking any existing campaign or reaction swap.

- **Decision 2: Reverse-Stack `theme.spritePacks` Inside `resolveThemeSpriteSheets` for Per-`spriteId` Fallback & Support Live Settings Pack Overrides (`src/utils/sprite_pack.ts`, `src/rendering/ui/settings_attributions.ts`)**:
  - Instead of clobbering identically named sheet keys (`tiles`, `monsters`, `items`) across packs, `resolveThemeSpriteSheets` composites fallback packs underneath higher-priority packs with `<packId>__<sheetId>` scoping when shadowed so `compositeAtlas` overwrites per `spriteId` rather than erasing entire sheets, while campaign `theme.spriteSheets` overrides still apply last.
  - Added `public/data/sprite_packs/catalog.json`, `preferredSpritePack` in `PlayerSettings`, on-demand `hydrateCampaignSpritePacksForTheme` in `display.ts`, a data-driven Tileset Pack `<select>` + **Credits & Attributions** panel in Settings (`settings_attributions.ts`), and `CREDITS.md` documenting Seth Boyles' `32rogues` terms (`Copyright 2024 Seth Boyles`, no NFT/AI-ML/redistribution), DCSS contributors, `RLTiles`, and `ROT.js`.
  - *Rationale*: Lets players switch visual packs cleanly in Settings while guaranteeing any pack missing extended sprites falls back gracefully to `dcss`, and honors Rule 21 by keeping all pack names and attributions data-driven in JSON.

- **Decision 3: Archive `rltiles-pack` (`64×64` Isometric) Under `docs/archive/rltiles-pack/`**:
  - *Rationale*: Visual inspection showed `rltiles-pack` terrain uses 45-degree isometric diamond geometry that leaves transparent corner wedges when downscaled onto an orthogonal `32×32` `ROT.Display` grid, whereas its standalone creature/feature descendants are already redrawn natively at `32×32` inside `dcss`. Archiving it preserves assets and `RLTiles` attribution cleanly for future isometric camera work without degrading the orthogonal renderer.

---

### SSOT Integrity Audit, Console Primitive Extraction, Old-Brain Eviction & Rule 21 Purity

- **Decision 1: Evict Unused Legacy Paper Doll & CSS (`equipment.ui.ts`, `inventory.ui.ts`, `inventory.css`, `#inventory-overlay`)**:
  - Removed the superseded `#inventory-overlay` DOM/CSS/presenter fallback because every active cartridge delegates to `console_inventory.ui.ts` widgets via `cartridge_ui_registry.ts`, eliminating split-brain paper-doll code (`SLOT_META` duplication).

- **Decision 2: Extract Ruleset-Agnostic Rest/Stance Primitives to Console & Evacuate Pure D&D Reducers from `src/rendering/ui/` (`rest.system.ts`, `stance.system.ts`, `rest_recovery.ts`, `spellbook_actions.ts`)**:
  - Extracted `evaluateActorRestSafety`, `finalizeBulkTimeEventsAndRespawn`, and `executeWaitUntilPhase` into Tier 1 `src/systems/rest.system.ts` and moved `updateActorTacticalDoctrine` into `src/systems/stance.system.ts` so future cartridges can build custom rest/camp/doctrine mechanics atop shared engine primitives.
  - Moved D&D 3.5e 8-hour rest recovery (`rest_recovery.ts`) and Vancian slot preparation/clearing (`spellbook_actions.ts`) out of `src/rendering/ui/` into `src/rulesets/dnd35e/magic/`, leaving only thin DOM/loading-overlay dispatchers in `src/rendering/ui/`.

- **Decision 3: Eliminate Remaining Rule 21 Hardcoded Content-ID Branches & Duplicate Declarations**:
  - Replaced hardcoded tile/class/feat ID checks (`'stone_wall'` -> `!tileDef.transparent && tileDef.glyph !== ' '`; `'wizard'` -> `supportsArcaneSchoolSpecialization` in `wizard.json`; `'cleric'`/`'druid'` -> `resolveActiveSpontaneousConversionModes`; `'warlock'`/`'innate'` -> `castingMode === 'innate'`; `'warrior'`/`'shapeshift'` fallbacks -> schema-driven properties).
  - Removed duplicate declarations uncovered by unique SSOT ownership enforcement (`createEntity` in `fuzzer_mock_state.ts`, `GeneratedArea` in `generator.ts`, `AIBehaviorEntry`/`AIProfile` in `ai.types.ts`, duplicate modal wrappers in `dnd35e_ui_registration.ts`, `applyPermanentLevelDrain` alias collision, and hand-typed descriptor copies in `dnd35e.types.ts`).

- **Decision 4: 3-Way SSOT Partition (`ssot_classic.json`), `tier2_types` & Hard-Error Unique `canonicalEntryPoints` (`scripts/ssot_parity.ts`)**:
  - Partitioned Classic cartridge files into `docs/ssot/ssot_classic.json` + `docs/SSOT_CLASSIC.md`, added `tier2_types` for cartridge schema files, normalized fragmented domain labels, deduplicated all 182 re-export overlaps across files, and added hard-error checks for duplicate `canonicalEntryPoints` and tier-to-registry mismatches.

---

### M150–M156 Architectural Audit, Multi-Hop `InteractionChain` Provenance & Rule 21 Schema Completion

- **Decision 1: First-Class Multi-Hop `InteractionChain` Provenance (`src/types/interaction_provenance.types.ts`, `src/systems/interaction_provenance.system.ts`)**:
  - Introduced a serializable `InteractionChain` (`originatorEntityId`, `frames: ReadonlyArray<InteractionFrame>`) threaded across `BaseIntent`, `BaseGameEvent`, `ActiveStatusEffect`, `CoatingComponent`, `DamageInstance`, `DeathComponent`, `FieldComponent`, `CrossingComponent`, and `DisplacementContext`, with an optional `RulesetContract.beforeInteractionFrame` interception hook.
  - *Rationale*: Enables indirect multi-hop gameplay chains (weapon coating -> strike -> status/field transmutation -> kill) to retain full causal lineage and credit XP, grudges, and event telemetry to the originating actor without ad-hoc parent pointers.

- **Decision 2: Single Pit-Entry Fall Invariant, Transactional Field Transmutations & Shared Bulk Local Elapsed-Time Tick (`terrain_traversal_resolver.ts`, `field.system.ts`, `world_time_skip.ts`)**:
  - Separated movement-entry pit falls (`isTurnStart: false`, dealing `1d6/10ft` + `prone`) from turn-start pit occupancy (`isTurnStart: true`, attempting `Climb` without re-applying fall damage), committed `spawnField` transmutations in a single transaction so raw and transmuted fields never coexist on the same tile, and routed `advanceWorldTimeBulk` through shared local elapsed-time tick helpers (`advanceActorStatusEffectsByTurns`, `advanceActorBreathByTurns`, `advanceActorLightEmittersByTurns`, `advanceCrossingsByTurns`, `advanceAIAlertnessDecayByTurns`, `advanceFieldsByTurns`).
  - *Rationale*: Prevents double pit-fall damage across movement + turn start, duplicate raw + transmuted field ticks, and frozen local status/breath/light/crossing timers during bulk rest or study skips.

- **Decision 3: Declarative Item/Status/Condition Schemas Over Rule 21 Content-ID Branching (`item.ts`, `entity.ts`, `status.json`, `conditions/*.json`)**:
  - Replaced hardcoded item/status/condition ID branches across coatings (`ItemCoatingMetadataSchema`), tactical deployment (`ItemDeploymentMetadataSchema`), crossing recipes (`ItemCrossingRecipeSchema`), structural objects (`EntityStructuralConfigSchema`, `ItemStructuralConfigSchema`), wand spell-trigger lists (`zappable.spellId`), status save modifiers (`StatusEffectDefinitionSchema.saveModifiers` projected into the Stat DAG), and charge blockers (`ruleOverrides: [{ ruleKey: "blocks_charge", value: true }]`).
  - *Rationale*: Satisfies the "New Content Mod" Litmus Test (Rule 21) so campaign authors can define new coatings, deployable hazards, crossings, wands, status save buffs, and charge-blocking conditions purely in JSON.

- **Decision 4: 5-Step `getFactionRelation` Disguise Precedence (`src/utils/faction.ts`)**:
  - Enforced strict 5-step relational precedence when evaluating `IdentityMaskComponent`: (1) never overwrite the subject's own faction with the subject's disguise mask; (2) personal grudges override the target's disguise; (3) actual `'friendly'` allies remain `'friendly'` even when the target wears a hostile faction disguise; (4) an unblown target disguise (`suspicion < maxSuspicion`) spoofs the target's faction to suppress baseline hostility; (5) baseline faction relation matrix.
  - *Rationale*: Prevents a disguised player from treating enemies of their disguised faction as non-hostile or being attacked by their own party companions.

---

### Preact UI Architecture, Semantic Tokens, Scoped Input & Active Effect Lifecycle (Phase 43, Milestones 157–168)

- **Decision 1: Dual-Root `#game-canvas-wrapper` vs. Preact `#ui-root` Over Monolithic DOM Templates (`AppUiRoot.tsx`, `ui_store.ts`, `presenter.ts`)**:
  - Separated the high-frequency Vanilla TS ROT.js Canvas2D stage (`renderer.ts`, `viewport_snapshot.ts`, `tactical_overlay.ui.ts`, `vfx_overlay.ui.ts`) inside `#game-canvas-wrapper` from all Preact gameplay UI (`#ui-root`), bridging them strictly via per-`PresentationDomain` monotonic counters in `UIStore` (`useUiSelector`) and evicting 49 imperative DOM `.ui.ts` views, 17 static modal HTML overlays, and all `.innerHTML` / native `alert()`/`confirm()`/`prompt()` calls.
  - *Rationale*: Prevents VDOM reconciliation overhead from impacting 60Hz canvas blits while eliminating stale DOM listener leaks, modal backdrop desyncs, and duplicate HUD/sheet data projections.

- **Decision 2: Unified `--ui-*` Token Layer & `InputScopeManager` Priority Chain (`tokens.css`, `input_scope_manager.ts`, `command_registry.ts`)**:
  - Replaced scattered `--crpg-*` / `--console-*` skin stylesheets with a single `--ui-*` semantic token layer (`obsidian-brass`, `parchment`, `retro-crt`, `[data-ui-density="compact"]`), paired with one global `InputScopeManager` priority chain (`rebind_capture > dialog_overlay > help_overlay > text_input > active_modal > hud_focus > world_gameplay`) guarded by `TextInputGuard`.
  - *Rationale*: Lets future Phase 44 Preact Campaign Editor workspaces reuse the identical primitive kit (`src/rendering/ui/primitives/`) at compact density and guarantees keybinds never hijack active text inputs or fight browser function keys (`F1`, `F6`).

- **Decision 3: Provenance-Linked `ActiveStatusEffect` Timers & Ruleset-Parameterized Clock Formatting (`status-effect.system.ts`, `spell_duration.ts`, `world_clock.system.ts`)**:
  - Attached optional `sourcePath`, `casterLevel`, `linkedConditionId`, `grantedTags`, `polarity`, and `isPermanent` metadata to `ActiveStatusEffect`, routed expiration through `RulesetContract.onStatusEffectExpired`, excluded `actionBudget`/`flankingRelations`/pure duration ticks from `campaignEntityDagCache` invalidation, and sourced turn units (`'r'`/`'round'` vs. `'t'`/`'turn'`) via `getEffectiveWorldClockConfig(state)`.
  - *Rationale*: Keeps timed buffs, dispels, and status countdowns leak-free across both 6-second D&D 3.5e tactical rounds and ruleset-agnostic Console turns without stalling bulk rests (`advanceWorldTimeBulk`).

---

### High-Throughput ECS Hot-Path, SoA `WorldChunk` Plane & Streaming Overworld (Phase 45, Milestones 173–175)

- **Decision 1: Footprint-Scoped Incremental `spatialIndex` & Opt-In `withEcsBatch` (`ecs_core.ts`, `ecs_batch.ts`)**:
  - Replaced full-floor $O(N)$ `updateSpatialIndex` calls on every `Position` mutation, `removeEntity`, and `moveToLimbo` with incremental footprint-scoped bucket patching (`patchSpatialIndexForEntity` / `patchSpatialIndexInPlace`), alongside opt-in `withEcsBatch` transactions for bulk spawners and chunk transitions.
  - *Rationale*: Preserves strict reference equality on untouched entity component records (critical for `PresentationEventQueue` and `campaignEntityDagCache`) while removing $O(N^2)$ `Map` cloning and index rebuild stalls across 2,000+ entities.

- **Decision 2: Flyweight `WorldChunk` `TypedArray` SoA Buffers & `MapAccessor` Compatibility Facade (`world_chunk.ts`, `tile_palette.ts`, `map_accessor.ts`)**:
  - Rather than forcing all legacy finite `digger`/`cellular`/`static` maps off `GameMap.tiles` immediately, unified both `GameMap.tiles` and chunked `WorldChunk` `TypedArray` SoA planes (`tileType: Uint16Array`, `materialId: Uint16Array`, `fluid: Uint8Array`, `temperature: Int16Array`, `flags: Uint8Array`, `regionId: Uint16Array`, `dirtyFlags`, `lastSimulatedTurn`) behind `MapAccessor` and signed 26-bit world packing (`packWorldCoord` / `unpackWorldCoord`).
  - *Rationale*: Zero regressions across 46+ finite dungeon consumers, eliminates bounded `y * width + x` negative/streaming overflow, and establishes compact SoA memory layouts ready for multi-Z slabs and cellular physics.

- **Decision 3: Delta-Only IndexedDB `WORLD_CHUNKS_STORE` Persistence & Batched Transferable Prefetching (`chunk_store.ts`, `chunk_streaming.ts`, `map.worker.ts`)**:
  - Streamed Ring 0/1 procedural chunks deterministically (`streaming_overworld`), offloaded Ring 1 prefetching as single `generate_chunk_batch` transferable `ArrayBuffer` jobs in `map.worker.ts`, and saved **only** mutated (`CHUNK_DIRTY_PERSIST`) chunks in IndexedDB (`WORLD_CHUNKS_STORE`, with headless memory fallback) while leaving `localStorage` `SerializedGameState` free of bulk terrain blobs.
  - *Rationale*: Avoids `localStorage` 5 MB quota exhaustion on unbounded worlds and keeps save/load latency proportional strictly to player-altered chunks.

---

### True Multi-Z Voxel Space, 3D Vision, HPA\* Pathfinding & Z-Aware Cartridges (Phase 46, Milestones 176–179)

- **Decision 1: Optional `PositionComponent.z = 0` Default & Uniform `"x,y,z"` `spatialIndex` (`world_components.types.ts`, `ecs_core.ts`, `gravity.system.ts`)**:
  - Extended `PositionComponent` with optional `z` (defaulting to `0` everywhere) and standardized `"x,y,z"` `spatialIndex` keys, packed 3D chunk coordinates (`packWorldCoord3D`), stacked static `zLevels`, ramp/stair transitions, and deterministic unsupported-tile gravity (`resolveGravityForEntity`).
  - *Rationale*: Legacy 2D campaigns require zero schema migration while all actors, items, portals, lights, and multi-tile footprints inhabit one unified 3D coordinate space.

- **Decision 2: Bounded 3D Shadowcasting (`computeFOV3D`) & Depth-Dimmed Z-Peeking (`fov_3d.ts`, `viewport_snapshot.ts`)**:
  - Kept fast 2D Precise Shadowcasting when vertical spans are flat and traced multi-stratum `computeFOV3D` / `has3DLineOfSight` within `MAX_FOV_Z_RANGE` across `open_air` chasms/balconies (`blocksVerticalLoS: false`), rendering up to `MAX_RENDER_DEPTH_LAYERS = 3` depth-tinted lower Z strata alongside non-moving `AdjustCameraZIntent` camera peeking.
  - *Rationale*: Preserves sub-millisecond 2D performance on flat floors while making overhangs, balconies, chasms, and flying actors tactically readable without moving the camera anchor away from the player.

- **Decision 3: Per-Chunk `RegionGrid` HPA\*, Shared LRU Flow Fields & Z-Aware `RulesetContract` Hooks (`region_graph.ts`, `pathfinding_hpa.ts`, `flow_field.ts`, `dnd35e_spatial_3d.ts`)**:
  - Flood-filled contiguous chunk pockets into `Uint16Array` `regionId`s connected via horizontal boundary and vertical `stairs`/`ramp`/`ladder` portals (`RegionGrid`) for $O(1)$ reachability checks and cross-Z HPA\* routing, cached shared multi-agent 3D Dijkstra flow fields (`DEFAULT_FLOW_FIELD_RADIUS = 24`) invalidated by `CHUNK_DIRTY_REGION`, and isolated tabletop 3D math (D&D 3.5e 3D `1-2-1-2` distance, `+1` High Ground, 3D cover, spherical `computeAoEAffectedSquares3D`, *Fly*, *Feather Fall*, *Climb*) behind optional `RulesetContract` hooks.
  - *Rationale*: Eliminates cross-floor full-voxel A\* stalls on unreachable targets and keeps Console pathfinding/physics free of tabletop geometry rules (Rule 16).

---

### Active-Chunk Cellular Physics, Terrain Sculpting & Colony Labor Substrate (Phase 47, Milestones 180–183)

- **Decision 1: Dirty-Bitset Cellular Fluids/Heat & Closed-Form Sleep Catch-Up Over Whole-Map Ticking (`fluid_physics.ts`, `temperature_physics.ts`, `chunk_catchup.ts`)**:
  - Restricted cellular liquid equalization (water/magma/oil depths `1/7..7/7`, hydrostatic threshold `>= 2` to prevent infinite `1/7` sloshing) and ambient heat diffusion strictly to loaded chunks with active `CHUNK_DIRTY_FLUID` / `CHUNK_DIRTY_TEMP` bits (shared cleanly with finite maps via sparse `FinitePhysicsOverlay`), and replaced dormant chunk ticking with closed-form $O(N)$ `catchUpChunkPhysics` derived from `lastSimulatedTurn`.
  - *Rationale*: Settled chunks cost zero per-turn CPU while skipped hours/days still burn out fires, equalize temperatures, and settle fluids consistently on wake.

- **Decision 2: Voxel Terrain Sculpting + Bounded-Span Cave-In BFS (`construction.system.ts`, `structural_support.ts`)**:
  - Unified runtime mining, chopping, smoothing, and material-consuming blueprint construction on live `tileId`/`materialIndex` mutations (`CHUNK_DIRTY_* | CHUNK_DIRTY_REGION`), triggering cave-in collapse BFS only up to `MAX_SUPPORT_SPAN_TILES = 6` tiles and adding declarative `terrain_sculpt`/`fluid_spawn` spell units (*Stone Shape*, *Passwall*, *Transmute Rock to Mud*, *Create Water*).
  - *Rationale*: Bounded BFS keeps collapses local and fast in $O(1)$ chunk neighborhoods while letting both colony workers and Vancian spells reshape identical voxel physics layers.

- **Decision 3: Universal `NeedsComponent` Psychology & Standard-Intent Colony Labor Blackboard (`needs.system.ts`, `thoughts.system.ts`, `job_blackboard.ts`, `labor.behavior.ts`)**:
  - Built 6 universal needs (`nourishment`, `rest`, `shelter`, `comfort`, `social`, `safety`) bridged to `HungerComponent` and decaying `MemoryComponent` `Thought`s (feeding Layer B morale modifiers and `ai.system.ts` mental breaks), alongside spatial designations, tag-filtered stockpiles, workshop crafting bills, and atomic `JobReservationToken` leases (`GameState.colonyState`, auto-released on death/eviction) executed by `laborBehavior` via standard `ActionIntent` moves and `Apply` verbs.
  - *Rationale*: Expressing colony labor through normal `ActionIntent` moves/verbs keeps Adventure Mode companions, NPC villages, and Fortress colonists running on one unified Turn-Based/RTwP scheduler instead of split-brain simulation loops.

---

### Ring 2 Parallel Macro-World Simulation, Offline Legends Worldgen & Site Materialization (Phase 48, Milestones 184–186)

- **Decision 1: Isolated Mulberry32 `createMacroRng` & Monotonic Turn-Boundary Worker Sync (`worldgen_continent.ts`, `world_sim.worker.ts`, `macro_world_sync.ts`)**:
  - Isolated Ring 2 macro-world ticks inside `advanceMacroWorldTicks` using stateless-call Mulberry32 (`createMacroRng`) rather than touching main-thread `ROT.RNG`, running asynchronously in persistent `world_sim.worker.ts` (with deterministic inline fallback when `Worker` is unavailable), deriving season/year from shared campaign `worldClock` settings (`MacroSimCampaignContext`), and committing `MacroTickDeltaBatch`es monotonically at turn boundaries and bulk time skips.
  - *Rationale*: Ensures Ring 0 tactical combat determinism (`src/core/rng.ts`) is completely immune to async worker timing while keeping UI frame times unaffected by continental trade, raiding, weather fronts, and rumor generation.

- **Decision 2: Off-Thread Multi-Century Legends Worldgen & Living Legend Hydration (`legends_worldgen.worker.ts`, `legends_simulator.ts`, `bootstrap.ts`)**:
  - Generated continental heightmaps/climates/biomes/rivers/roads and simulated `historyYears` off-thread in `legends_worldgen.worker.ts` (streaming decade progress to `LoadingOverlay` during `startNewGame`), emitting eras, dynasties, living & slain figures, forged relics, and historical ledger chronicles seeded into `persistentEntities` (with `FactionComponent`, combatant hydration where available, `ChronicleComponent` scars, and `MemoryComponent` history) on Turn 1.
  - *Rationale*: Heavy multi-century generation stays non-blocking at campaign startup, and living legends participate symmetrically in the same ECS/Nemesis/Gossip ecosystem rather than living in read-only lore text.

- **Decision 3: Idempotent `materializedDeltaIds` Stamping Across Streaming Chunks & `macroSiteId` Finite Areas (`site_materializer.ts`, `LegendsModal.tsx`)**:
  - Unified macro-delta materialization (`materializeMacroSitesForChunk` on chunk wake, `materializeMacroSitesForArea` on area load) using persistent `materializedDeltaIds` stamps, tag-based `smoke` field lookup (no hardcoded field IDs per Rule 21), priority-tiered survivor selection, and accessible 5-tab Preact observability (`<LegendsModal />`, `UIMode.Legends`, `Shift+H`, Command Dock `🗺️ Legends`, Ledger/Dossier cross-links).
  - *Rationale*: Guarantees revisiting an area or re-streaming an evicted chunk never double-spawns ruins, fires, relics, or merchants, while honoring Principle #1 ("Prioritize Observability") with a full interactive browser into world history.

---

### Unified Tier 1 Faction Reputation Loop & Declarative Thought Catalog

- **Decision 1: Tier 1 Witnessed Reputation Resolver Over Ruleset-Siloed Combat Penalties (`reputation.system.ts`, `state_stabilizer.ts`, `death.system.ts`)**:
  - Replaced `classic_combat.ts`'s melee-only `ATTACK_FACTION_STANDING_PENALTY` hack with a ruleset-agnostic Tier 1 resolver (`processReputationOnDamageEvents` and `processReputationOnKill`) configured by `rules.reputation` (`ReputationConfigSchema`). Attacks and kills against non-hostile (`friendly`/`neutral`) faction members evaluate 3D LoS witnesses (`findCrimeWitnesses`), escalate active `IdentityMaskComponent` disguise suspicion before blaming the true identity, deduct attacker `factionStandings` symmetrically (`player` or NPC), optionally ripple across allied factions, and append `grudges` onto living witnesses.
  - *Rationale*: Ensures `classic`, `dnd35e`, spells, projectiles, traps, and multi-hop `InteractionChain` kills drive identical emergent reputation consequences without double-penalizing lethal blows or punishing combat against baseline hostile monsters.

- **Decision 2: Reconciled Layer 2/3 Standing Reads & Standing-Derived Hostility (`utils/faction.ts`, `trade.ts`, `social.system.ts`, `FactionsModal.tsx`)**:
  - Standardized `MemoryComponent.factionStandings[factionId]` as each actor's Layer 2 reputation with that faction, updated `trade.ts` and `social.system.ts` to combine Layer 2 + Layer 3 personal standing via `getEffectiveStandingBetween`, and wired `getFactionRelation` to turn `'hostile'` at `<= hostileStandingThreshold` (`-50`) and `'friendly'` at `>= friendlyStandingThreshold` (`+50`) while preserving disguise masking (pierced only by personal `grudges`).
  - *Rationale*: Bridges quest rewards, combat crimes, `FactionsModal`, shop prices, persuasion contests, and guard hostility into one cohesive closed loop without breaking existing `relationship_thresholds.json` rules.

- **Decision 3: Idempotent `resolveConfiguredThought` Catalog Across Tier 1 Thought Emitters (`thoughts.system.ts`, `site_materializer.ts`, `needs.system.ts`, `workshop.system.ts`)**:
  - Replaced hardcoded `'site_raid_trauma'`, `'crafted_item'`, and 5 need thought literals with `resolveConfiguredThought(campaign, slotKey, fallbackSummary, overrides)` backed by `PsychologyRulesConfigSchema.thoughtDefinitions`, `MacroSiteDelta.thoughtOverride`, and fallback entries in `DEFAULT_THOUGHT_DEFINITIONS`.
  - *Rationale*: Enforces Rule 21 ("New Content Mod" Litmus Test) across every Tier 1 psychology emitter with 100% backward compatibility.

---

### Campaign Editor Rewrite on Preact Primitives & Schema Auto-Discovery (Phase 44, Milestones 169–172)

- **Decision 1: Auto-Discovered `CampaignDataSchema` Categories & Exhaustive `CAMPAIGN_CATEGORY_META` (`campaign.types.ts`, `editor_config.ts`)**:
  - Replaced manual `CampaignCategorySchemas` and manual `VIEW_GROUPS` tab arrays with schema introspection over `CampaignDataSchema.shape` paired with a compile-time exhaustive `Record<keyof CampaignData, CampaignCategoryMeta>` map (`z.ZodRecord -> 'dictionary'`, non-record -> `'singleton'`, explicit `customPanel` overrides for specialized editors).
  - *Rationale*: Eliminates silent drift whenever new campaign categories are added—TypeScript fails compilation until group/label metadata is supplied, and the editor immediately renders full forms for every new category.

- **Decision 2: Bidirectional `resolveFieldReferenceKind` Over Duplicated Switch Tables (`reference_index.ts`, `ui_utils.ts`, `WhereUsedDrawer.tsx`)**:
  - Unified field-name and path foreign-key matching in `resolveFieldReferenceKind` inside `reference_index.ts`, shared by both inverted `"Where Used"` indexing and `getReferenceOptions` form `<Select />` pickers, while clearing legacy `knip.json` ignores.
  - *Rationale*: Prevents dropdown pickers and reverse-reference diagnostics from drifting out of sync when schemas introduce new reference fields.

- **Decision 3: First-Class `ZodRecordEditor`, `ZodUnionEditor`, and Single `#ui-root` Hosting (`AppUiRoot.tsx`, `EditorShell.tsx`, `ZodFormRenderer.tsx`)**:
  - Replaced raw JSON `<textarea>` fallbacks for `z.ZodRecord` / `z.ZodUnion` / `z.ZodDiscriminatedUnion` with structured Preact editors honoring `z.ZodDefault`, eliminated `#editor-layout` and all 29 legacy imperative `.ts` editor modules plus `modal.ui.ts`, and unified editor styling under `src/styles/views/editor.css` (`--ui-*` semantic tokens + `data-ui-density="compact"`).
  - *Rationale*: Removes leaked document key/mouse handlers, brings the editor under `InputScopeManager` (`TextInputGuard`) and `dialogService`, and shares all 3 console themes automatically.

---

### Language Comprehension, Scoped Procedural Doors, Immovable Guardians & 3-Tier Keybind Governance (Phase 50, Milestones 190–192)

- **Decision 1: Console Phonetic Cipher + Cartridge Declarative Tag Comprehension (`language.system.ts`, `language_comprehension.ts`)**:
  - Placed deterministic language-profiled phonetic cipher generation (`obfuscateDialogueText`) and baseline language matching in Tier 1 Console (`language.system.ts`), while routing creature-type rules (animals, plants, vermin, oozes, mindless/dead undead) and tabletop spell tags (`lang:comprehend_all`, `lang:speak_all`, `lang:speak_creature_type:<type>`, `trait:telepathy`) through `RulesetContract.evaluateLanguageComprehension`.
  - *Rationale*: Keeps foreign dialogue unreadable/garbled across every ruleset without spoiling meaning, while adhering strictly to Rule 21 (any future spell or item emitting `lang:*` tags unlocks speech without modifying TypeScript).

- **Decision 2: Digger-Scoped Door Framing & Declarative `immovable` Flag (`generator_stages.ts`, `movement_displacement.ts`, `apply.system.ts`)**:
  - Applied opposing-wall-frame and orthogonal-spacing validation exclusively inside `ROT.Map.Digger`'s `r.getDoors()` loop rather than global entity-placement validation, and added `EntityTemplate.immovable` + `trait:immovable` checked by `isEntityImmovable` while routing D&D 3.5e hostile `shove` to stationary Bull Rush knockback.
  - *Rationale*: Fixes ugly double/freestanding procedural dungeon doors without breaking side-by-side magical portals or *Gate* spells, and lets guardians resist shoves declaratively.

- **Decision 3: 3-Tier Command Taxonomy, Default-Off `debugModeEnabled` & Non-Breaking `keybindRevision = 3` (`settings.ts`, `command_catalog.ts`, `keybind_migration.ts`)**:
  - Retained `settingsVersion = 2` while bumping `keybindRevision = 3` so existing v2 schema assertions stay intact while `upgradePrePhase50CommandBindings` migrates untouched legacy stock bindings (`R` -> `F`/`dnd35e:rest_8h`, `T` -> `R`, `V` -> `K` for Investigation and `V` for Verb Menu, `J` for Factions, `Alt+*` for Debug) without overwriting custom user rebinds, and gated all Debug shortcuts/UI behind `debugModeEnabled: false`.
  - *Rationale*: Prevents accidental map spoilers (`R` revealing the whole map instead of aiming or resting), preserves player customizations across upgrades, and cleanly separates Primary combat/movement keys from Secondary panels and Tertiary/Debug commands.

---

### Level-20 Benchmark Core Primitives & Campaign Ruleset Knobs (Phase 51 Phase A, Milestone 193)

- **Decision 1: Tier 1 Boundary Preservation for `RulesConfig.rulesetOptions` (`meta.ts`, `base_system.types.ts`, `srd_registry.ts`)**:
  - Exposed an optional `rulesetOptions?: Record<string, unknown>` bag on Tier 1 `RulesConfigSchema` while validating concrete D&D 3.5e defaults (`DnD35RulesetOptionsSchema` via `resolveDnD35eRulesetOptions`) strictly in Tier 2 (`srd_registry.ts`) with memoized lookup.
  - *Rationale*: Lets campaigns override ambiguous 3.5e rulings (`actionPointsMode`, `allowRelaxedDomainTradeOrder`, `stackSameSourceResourceBonus`, `turningPoolBoostDistribution`, `sanctifiedStripAbilitiesPolicy`, `psionicsMagicTransparency`, `craftingTimeMode`) declaratively without creating a forbidden Tier 1 -> Tier 2 dependency.

- **Decision 2: BoED `exalted` AC Competition & Touch AC Rules in the Stacking Engine (`stats.types.ts`, `stacking_engine.ts`, `provenance.ts`)**:
  - Added `'exalted'` and `'perfection'` to `BonusType`, routed `'exalted'` AC bonuses through compound armor competition (non-stacking with `armor` / `armor_enhancement`), stripped `'exalted'` on normal Touch AC, and preserved it against Incorporeal Touch and *brilliant energy* attacks.
  - *Rationale*: Implements Book of Exalted Deeds armor-like exalted bonuses (*Vow of Poverty*, *Exalted Armor*) uniformly across all callers of `resolveTypedModifiersWithBreakdown`.

- **Decision 3: Declarative Metamagic Substitution, HD-Capped CL & Live `valueFormula` (`spell_modifiers.ts`, `dynamic_formulas.ts`, `skills.ts`)**:
  - Modeled *Practiced Spellcaster* via two-phase CL calculation (`capByActorMetric: 'total_hd'` before uncapped bonuses), *Persistent Spell* via `24_hours` (`getTurnsPerDay`), *Divine Metamagic* via `resourceSubstitutedMetamagic`, *Metamagic Rods* via `metamagicRodDescriptor` with 8-hour rest recharge, Reserve Feats via pure `resolveDynamicModifierValues`, and Skill Tricks (*Collector of Stories*) via `pool_active:<poolId>` tags paired with `StatQueryContext` propagation into `resolveSkillCheck`.
  - *Rationale*: Satisfies Rule 21 ("New Content Mod" Litmus Test) so any new Reserve Feat, Metamagic feat/rod, or Skill Trick can be authored purely in Tier 3 JSON.

---

### Item Composition, Sockets, MIC Slot-Combining & Crafting Workbench (Phase 51 Phase B, Milestone 194)

- **Decision 1: Ruleset-Agnostic Tier 1 `ItemComponent` Primitives & Recursive Socket Ownership (`item_components.types.ts`, `ecs_lifecycle.ts`, `save.ts`)**:
  - Placed `attachedSockets`, `combinedEffects`, `itemOverlays`, and `attunedSinceDay` on Tier 1 `ItemComponent` using generic serializable payloads, reusing existing Console `LightEmitterComponent` and `ResourcePoolComponent` rather than domain-specific `glows`/`dailyCharges` flags, and extended `collectOwnedEntityIds` / `pruneOrphanEntities` / `tickEntityItemOverlays` so socketed child entities traverse Limbo and Save/Load safely.
  - *Rationale*: Preserves strict Console/Cartridge boundaries (`AGENTS.md` Rule #16) while giving any RPG cartridge composable sockets, layered effects, timed item buffs, and attunement tracking.

- **Decision 2: Tier 2 Item Metadata Preservation Over Tier 1 Zod Stripping (`srd_registry.ts`, `dnd35e_system.types.ts`)**:
  - Updated `getDnD35ItemDefinition` and `getDnD35ItemsRegistry` to merge `{ ...sysDef, ...campDef }` so campaign-level JSON overrides (such as `dnd35e-crypt`'s `short_sword` `attackBonus: 3`) win on shared Tier 1 keys while preserving Tier 2 D&D 3.5e fields (`socketDescriptor`, `relicGate`, `conditionalPoolBonuses`, `metamagicRodDescriptor`, `retrieveAction`) that `CampaignDataSchema` strips from `campaign.items`.
  - *Rationale*: Prevents silent metadata loss in ruleset modules and preserves campaign customization precedence simultaneously.

- **Decision 3: Permanent vs. Overlay Enhancement Separation & MIC Table 6–11 Slot Affinities (`item_inheritance.ts`, `crafting_rules.json`, `spell_cast_effects.ts`)**:
  - Separated `resolveEffectiveItemEnhancementBonus` into `permanentBonus` (used for Augment Crystal socket eligibility and ACP/hardness) vs. `effectiveBonus = max(permanentBonus, overlayTempBonus)` (used for combat AC, attack/damage, and weapon DR bypass), and drove MIC zero-surcharge slot combining from Tier 3 `crafting_rules.json`.
  - *Rationale*: Enforces MIC p. 221 / SRD item-spell interactions (*Magic Vestment*, *Greater Magic Weapon*, Augment Crystals) and keeps both DMG `+50%` and MIC `×1.0` rules cleanly data-driven.

- **Decision 4: Ruleset-Agnostic Tier 1 Sub-Target Picker & Class-Wide `allMatchingOption` Over Hardcoded Natural-Weapon Switches (Milestone 194.1 — `SubTargetPickerModal.tsx`, `targeting.system.ts`, `spell_subtarget.ts`, `attack_routine.ts`)**:
  - Introduced generic Tier 1 `SubTargetRef` (`'item' | 'natural_limb' | 'all_matching' | 'batch'`), `RulesetContract.collectSubTargetCandidates`, and `RulesetContract.onActorGearChanged`, paired with a class-agnostic `allMatchingOption` descriptor on Tier 2 `'item_overlay'` units rather than a single-purpose `allowAllNaturalWeaponsBonus` flag.
  - *Rationale*: Supports arbitrary `N`-armed creatures (Mariliths), multi-limbed natural-attack creatures (Dragons with Bite/Claws/Wings/Tail), and future class-wide item/limb effects cleanly without modal friction on single-candidate or AI casts, while preserving strict Tier 1 vs. Tier 2 separation.

- **Decision 5: `as const` Protocol Key Registries & Normalized DR Bypass Vocabulary (Milestone 194.2 — `src/constants/protocol_keys.constants.ts`, `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`, `damage_vitality.ts`, `scripts/run-validator.ts`)**:
  - Chose `as const` key registries + derived string-literal union types + typed builders (`buildItemAbilityEffectId`, `normalizeBypassTag`, `hasBypassTag`, `buildNaturalLimbMagicTag`) across Tier 1 and Tier 2 over TypeScript `enum`s (`AGENTS.md` §5), and normalized `'bypass:*'`/`'material:*'` weapon/material tags against bare monster DR keys inside `doesAttackBypassDR` and `mitigateIncomingDamage` (with `DR_BYPASS_KEY.All` overcoming `DR X/-` per SRD Spells/Supernatural rules).
  - *Rationale*: Eliminates split-brain string mismatches (`'bypass:magic'` vs `'magic'`) and silent DR/hardness bypass failures while keeping JSON-parsed Zod data directly assignable and free of Tier 3 content IDs.

- **Decision 6: Tag-Unified `DnD35SmiteProfile`, Declarative `poolAction` Dispatch & `level_matrix` over Feature Branches (Milestone 195 — `pool_ability_resolver.ts`, `combat_acf_riders.ts`, `dynamic_formulas.ts`, `channel_spell.ts`)**:
  - Modeled coexisting turning pools (*Destroy Undead* vs. *Turn Undead*), all Smite variants (*Paladin*, *Ordained Champion*, *KotR Smite Undead*), *Law Devotion*'s attack/AC modal stance reallocation + `1..20` scaling matrix, *Divine Bulwark* slot-sacrificing DR overlays (`temporaryDamageReductions`), and *Channel Spell* weapon-stored `storedSpellPayload` discharges purely through Zod-validated descriptors and semantic tags without branching on Tier 3 feat, domain, or class IDs (`AGENTS.md` Rule #21).
  - *Rationale*: Ensures campaign authors can add new turning alternatives, devotions, smites, or weapon-channeling PrCs strictly in JSON while inheriting `actionBudget` consumption and HUD projection automatically.

- **Decision 7: Quasi-Familiar HD/Save Scaling via `effectiveTotalHdOverride` & `next_dawn` Respawn Policies (`companions.ts`, `templates.ts`, `harrier_orders.ts`)**:
  - Extended `applyCreatureTemplate` with `effectiveTotalHdOverride` so Master-HD-scaled companions reuse Celestial template tier tables cleanly while keeping their own `1 RHD` track, combined with `inheritMasterBaseSaves`, `half_master_max_hp`, and WorldClock `next_dawn` respawn markers synchronized on turn start, hour elapsed, and 8-hour rest.
  - *Rationale*: Preserves Universal Actor Symmetry (`AGENTS.md` Rule #18) for creatures like Remi without duplicating template scaling or companion statblock pipelines.

- **Decision 8: Source-Side `passiveAura` Formula Resolution, Unified "Available to Cast" Reserve Feats & Authentic Live-Pipeline Testing (Milestone 195.1 — `dnd35e_dag_adapter.ts`, `dynamic_formulas.ts`, `AGENTS.md`)**:
  - Pre-resolve `valueFormula` entries on `passiveAura` modifiers against the aura emitter's `DnD35EntityData` and strip `valueFormula` before pushing onto recipient DAG inputs so recipient level-matrix evaluation never overwrites emitter scaling (*Empower Leader*, *Aura of Discipline*).
  - Unified `highest_available_spell_level` in `dynamic_formulas.ts` around true D&D 3.5e *"available to cast"* semantics — counting prepared slots, spontaneous domain/cure/summon conversion of general slots (including unhydrated `spellsPerDay` and domain spell tables), and spontaneous casters using higher-level unexpended slots to cast lower-level known spells (`PHB p. 179`), cleanly separating the *Holy Warrior [Reserve]* feat from Ordained Champion L5's *Holy Warrior (Su)* Swift buff.
  - Codified Golden Rule #22 in `AGENTS.md`: integration and milestone suites must construct actors via real character creation and level-by-level progression and invoke live Console/Cartridge entry points rather than synthetic shortcut fixtures.
  - *Rationale*: Prevents hidden live-pipeline disconnects (e.g., two-pass companion upgrades, HUD fuel visibility, Dispel Magic prefix matching, stance allocation) from being masked by synthetic test fixtures.

- **Decision 9: Tier 1 `TacticalDeck` & `DelayedDamageBuffer`, Turn-End Lifecycle Hook & Acyclic `maneuver_healing.ts` (Milestone 196 — `tactical_deck.system.ts`, `delayed_damage.system.ts`, `lifecycle.system.ts`, `initiator.ts`, `maneuver_healing.ts`, `maneuver_resolver.ts`)**:
  - Separated generic card-hand cycling (`TacticalDeckComponent`) and delayed-damage buffering (`DelayedDamageBufferComponent`, tracking `pendingDrainAmount`, self-turn `deferredNextTurnAmount`, and `'hp_first' | 'buffer_first'` heal priority toggles) into Tier 1 Console systems driven by a new `RulesetContract.onActorTurnEnd` lifecycle hook (`runActorTurnEnd` in `addActorRoundEnergyElapsed`), while keeping Tier 2 initiator math (`initiator.ts`), acyclic buffer-aware healing (`maneuver_healing.ts`), and strike initiation (`maneuver_resolver.ts`) cleanly layered without circular `depcruise` edges.
  - Modeled Crusader maneuvers, *Martial Spirit* stance, *Extra Granted Maneuver*, *Martial Study*, and *Martial Stance* through declarative Zod profiles (`maneuver_system.types.ts`) and fixed-point level-up prerequisite validation that prevents a maneuver from satisfying its own discipline count while letting a co-selected 1st-level stance unlock 1st-level maneuvers (`Tome of Battle` p. 39, 43).
  - *Rationale*: Enables future *Book of Nine Swords* classes (*Warblade*, *Swordsage*), card-based RPG cartridges, and delayed-damage mitigation mechanics to reuse Console infrastructure identically without polluting combat or healing pipelines with D&D-specific branches.

- **Decision 10: Single-Point-of-Contact (SPOC) Primitives & Zero Parallel Pipelines (Milestone 196.1 — `AGENTS.md` Rule #23, `footprint_resolver.ts`, `dnd35e_combat_adapter.ts`, `saving_throw_resolver.ts`, `delayed_damage.system.ts`, `action_economy.ts`, `initiator.ts`)**:
  - Codified Golden Rule #23 in `AGENTS.md` (with mandatory Research Fragmentation Audits and Plan SPOC Tables) and consolidated 6 recurring gameplay operations onto single canonical owners: (1) melee reach & threat bands in `footprint_resolver.ts` (`resolveActorMeleeReachBand` / `isTargetWithinMeleeReach`, handling Tiny 0-ft reach & reach-weapon dead zones across all 7 callers), (2) melee strike orchestration in `resolveDnD35eMeleeAttack` (extended with `forceSingleStrike`, `strikeOverlay`, `allowStructuralTarget`, `enforceReach` so Martial Strikes inherit *Total Defense*, *Abrupt Jaunt*, *Invisible Fist*, and reach enforcement without forking a parallel strike pipeline), (3) acyclic actor saving throws in `saving_throw_resolver.ts` (`resolveActorSavingThrow` without importing `dnd35e_dag_adapter.ts`, unifying Evasion/Mettle/*Zealous Surge* across all 6 save callers), (4) delayed-buffer healing in `applyHealingWithDelayedBuffer` driven by `DelayedDamageBufferComponent.healPriority`, (5) action affordability in `canAffordActionCost`, and (6) shared maneuver/stance/feat validation in `initiator.ts` across Character Creation, Level-Up, and `<DnD35eSharedManeuversStep />`.
  - *Rationale*: Auditing Milestone 196 exposed systemic duplication where new features bypassed reach, Total Defense, defensive reactions, or failed-save rerolls because lower-level primitives were called inline across multiple files. Establishing one SPOC orchestrator per cross-cutting operation guarantees every future ability, maneuver, or spell automatically inherits all defensive/spatial/economy invariants.

---

### Incarnum, Psionics, Invariant Tracks, Playable Dragons & Phase E Audit Remediation (Phase 51 Phase E, Milestones 197.1–197.8)

- **Decision 11: Tier 1 `PointAllocationComponent`, `PR ↔ SR` Transparency SPOC & Generic Reaction/Psionics Protocol Keys (Milestones 197.1–197.4, 197.8 — `point_allocation.system.ts`, `magic/incarnum.ts`, `magic/resistance_resolver.ts`, `magic/psionics_resolver.ts`, `combat/immediate_reactions.ts`, `protocol_keys.constants.ts`)**:
  - Modeled Essentia reallocation via a ruleset-agnostic Tier 1 `PointAllocationComponent` paired with slot-locking `EquipmentSlotInstance.lockedByOverlayId` overlays, while unifying `PR ↔ SR` resolution inside `magic/resistance_resolver.ts` (`psionicsMagicTransparency`) and replacing legacy feature-named keys (`'abrupt_jaunt'`, `'intellect_fortress_active'`, `'tower_of_iron_will_pr:'`) with canonical `DND35E_REACTION_KEY` and `DND35E_PSIONICS_KEY` protocol constants.
  - *Rationale*: Preserves Console/Cartridge boundaries (Rule #16) and eliminates content-ID branching (Rule #21) so future psionic powers, chakra binds, or immediate reactions compose cleanly through shared trigger windows and `suppressedBundleIds` / `stackWithSameTypeGroup` filters.

- **Decision 12: Tier 1 `InvariantTrackComponent`, Live DAG Enforcement & Campaign-Configurable `stripSpecialAttacksPolicy` (Milestones 197.5, 197.8 — `invariant_track.system.ts`, `invariant_enforcement.ts`, `invariant_scaling.ts`, `dnd35e_active_effects.ts`, `templates.ts`, `sanctified_creature.json`)**:
  - Separated generic invariant watching (`InvariantTrackComponent` with `replaceExisting: true` violation statuses) into Tier 1 while keeping BoED Vow mechanics (*Vow of Poverty*, *Nonviolence*, *Peace*, *Aura of Calm*, *Touch of Golden Ice* initial + `onDnD35eStatusEffectExpired` secondary saves, *Ex-Righteous Cohort* independent-breach preservation) in Tier 2, routing all saves through live `evaluateDnD35eEntityDAG` + `resolveActorSavingThrow` and always merging unbaked feat `save_dc` modifiers in `resolveActorSaveDcBonusFromModifiers`.
  - Added declarative `stripSpecialAttacksPolicy` on `DnD35TemplateDefinition` (`'campaign_option'` on `sanctified_creature.json`), resolving against `DnD35RulesetOptions.sanctifiedStripAbilitiesPolicy` (defaulting to RAW `'all_su_and_sla'` via `DND35E_BREATH_KEY.RacialBreathSuppressedToken`, with `'preserve_breath_weapon'` available as a campaign toggle).
  - *Rationale*: Enforces exact Book of Exalted Deeds RAW by default while honoring table-configurable rulings without hardcoding `'sanctified_creature'` or `'stigmata'` IDs in TypeScript (renaming `poolAction.kind` to generic `'con_sacrifice_touch_heal'`).

- **Decision 13: Directional Multi-Mode Breath SPOC, Generic `activeMetaBreathFeatIds` & Exact Ability-Damage Scaling (Milestones 197.6–197.8 — `breath_weapon_resolver.ts`, `dragon_tier_effects.ts`, `pool_ability_resolver.ts`, `dnd35e_quickcast_model.ts`, `dnd35e_ui_hotbar.ts`)**:
  - Replaced single-feat `entanglingExhalationActive` state with generic `activeMetaBreathFeatIds?: ReadonlyArray<string>`, routed directional `'cone'`/`'line'` breath AoE through canonical `computeAoEAffectedSquares` (starting from the front edge of multi-tile dragon footprints), extracted `computeBreathAbilityDamageCount` (`Math.ceil(tierIndex / divisor)`) shared by both resolver and Quickcast UI, restricted *Entangling Exhalation* strictly to damaging breath modes (RotD p. 101), preserved stronger non-dragon SR/DR in `syncEntityDragonAgeTier`, and guarded breath cooldown before `consumeActionAndCharges` so recharging breaths never waste Standard Actions.
  - *Rationale*: Guarantees Rule #23 SPOC parity between combat resolution and Quickcast previews, supports stacking/future meta-breath feats declaratively, and ensures spatial cone/line targeting respects dragon facing and footprint geometry.

---

### Reactive Interception UX, Track 6 Spells & Level-20 Benchmark Architecture (Phase 51 Phase F, Milestones 198.1–198.4)

- **Decision 14: Ruleset-Agnostic `PendingReactionPrompt`, Pre-Death Interception SPOC & Live-DAG Active Spell Projection (Milestones 198.1–198.3 — `PendingReactionPromptModal.tsx`, `combat/lethal_interception.ts`, `magic/pending_reaction_resolver.ts`, `magic/spell_turning.ts`, `combat/item_overlay_triggers.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_lifecycle_adapter.ts`, `families/dragon_tier_effects.ts`)**:
  - Placed `GameState.pendingReactionPrompt` and `'reaction_opportunity'` RTwP auto-pause in Tier 1 Console (`PendingReactionPromptModal.tsx`) while keeping D&D 3.5e pre-death interception (*Fortunate Fate* / *Delay Death* / *Diehard*), `Spell Turning` level pools (*Spell Turning* / *Holy Star*), item-overlay combat triggers (*Sacred Item*), relational deity tags (*Recitation* / *Hand of the Faithful*), and active-spell DAG projections (`immunities`, CL-scaled `energyResistances`, `fast_healing`, `halves_weapon_damage`, spell-granted breath modes, `slipperyBalanceDc`) cleanly declarative in Tier 2/3.
  - *Rationale*: Supports both Turn-Based modal prompts and RTwP auto-pause interrupts uniformly without freezing the core game loop or branching on Tier 3 spell IDs (Rules #16, #21, #23).

- **Decision 15: DMG Entry-Only Prestige Class Prerequisite Enforcement & Merged Registry Metamagic Rod Lookup (Milestone 198.4 — `builder_hydrator_levelup.ts`, `builder_levelup_validation.ts`, `DnD35eLevelUpClassStep.tsx`, `magic/spell_cast_helpers.ts`, `tests/phase51_phaseF4_l20_benchmark.test.tsx`)**:
  - Surfaced by the authentic Level-20 Triel Fitheaben live-pipeline benchmark: (1) Enforced `classDef.prerequisites` strictly on initial class entry (`nextClassLevel === 1` / `curLevel === 0` in UI) per DMG p. 176 RAW (while continuing to enforce `allowedAlignments` at every level), allowing builds such as *Ordained Champion* that qualify via War Domain's *Weapon Focus* at Level 1 and immediately trade War Domain's granted power via *Combat Feats* to advance legitimately to Levels 2–5; (2) Fixed `planMetamagicSubstitutions` to look up `metamagicRodEntityId` definitions via `getDnD35ItemDefinition` + `getDnD35ItemsRegistry` instead of `state.campaign.items` alone so Tier 2 ruleset metamagic rods work in any campaign.
  - *Rationale*: Validates Rule #22's mandate for authentic end-to-end live-pipeline benchmarks—both subtle engine bugs were invisible to isolated unit tests and caught immediately by level-by-level L1–L20 progression and real inventory casting.

---

### Save Versioning, Psychology SPOC Consolidation & Open Life-Sim Registries (Phase 53, Milestone 201)

- **Decision 16: Optional Top-Level Campaign Registries + Declarative Facet/Need/WorkRate Maps + `evaluateStatModifierTotal` Boundary (`save.ts`, `psychology_facets.ts`, `needs.system.ts`, `job_registry.ts`, `preferences.system.ts`, `dnd35e_ruleset.ts`)**:
  - Added `need_definitions.json`, `job_types.json`, `occupations.json`, and `preference_pools.json` as optional top-level `CampaignDataSchema` dictionaries (defaulting to `{}`, merged over canonical seed defaults in `needs.system.ts` and `job_registry.ts`) paired with per-campaign `rules.psychology` (`facetBindings`, `valueTagBindings`, `socialTraitModifiers`, `needDefinitions`) and `rules.workRate` (`WorkRateConfigSchema`), defaulting `stepRoundingMode` to `'round'` for backwards-compatible single-step crafting while permitting `'fractional_2dp'` per campaign.
  - Widened `Verb` to `KnownVerb | (string & NonNullable<unknown>)` in `verbs.constants.ts` so open `JobTypeDefinition.applyVerb` values work without TypeScript casts or `@typescript-eslint/ban-types` errors, deleted split-brain `personality.system.ts:recordThought`, and added `RulesetContract.evaluateStatModifierTotal` (`'work_rate_multiplier'`) so D&D 3.5e buffs scale work speed cleanly across Tier 1/Tier 2 boundaries.
  - *Rationale*: Eliminates pre-existing `Rule #21` & `Rule #23` psychology/labor debt before layering Milestone 202+ Utility AI, schedules, social graphs, and settlements, while keeping all existing campaigns and pre-M201 v0 saves cleanly backward-compatible via `migrateSerializedGameState`.

---

### Sparse Pairwise Social Graph, Declarative Grudge Interop, Deceased Soul Archive & Strict Save Schema v2 (Phase 54, Milestone 204)

- **Decision 17: Sparse Pairwise `SocialGraphComponent`, Strict Save Schema v2, Declarative Cartridge-Moldable Grudge ↔ Attitude Interoperability & Normalized `deceasedActors` Archive (`social_graph.system.ts`, `opinion_calculator.ts`, `deceased_archive.system.ts`, `attitude_projection.ts`, `faction.ts`, `save.ts`)**:
  - Permanently evicted player-only `MemoryComponent.relationshipAxes` and bumped `CURRENT_SAVE_SCHEMA_VERSION = 2` / `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2` (`IncompatibleSaveVersionError` surfaced via UI alert) so breaking schema evolutions fail cleanly instead of accumulating dead compatibility shims.
  - Modeled Grudge ↔ Attitude two-way interoperability (`resolveEffectiveGrudgePolicy`, `applyGrudgeAttitudeStep`, `reconcileGrudgeIfForgiven`) declaratively across Console defaults → `campaign.rules.social` → Cartridge `RulesetContract.resolveGrudgePolicy?` (in D&D 3.5e, parameterized via `StatModifier`s targeting `'grudge_opinion_penalty'` and `'grudge_forgiveness_threshold'`), projecting the ungrudged opinion once and stepping down via the configured step map so grudges never double-penalize friendly/indifferent actors, while routing `getFactionRelation`/`isHostile`, FOV hostile scans, auto-pause spotting, `TradeModal`, and Diplomacy (`applyDnD35eDiplomacyAttitudeShift`) through `resolveEffectiveActorAttitude`.
  - Archived notable/bonded/unique/religious dead actors once in normalized `GameState.deceasedActors` (stripping transient `StatusEffects`, stamping lightweight `targetMemorial` snapshots across active, dormant, persistent, evicted streaming chunks, and archived souls) with `RulesetContract.resolveActorDeathDisposition` (afterlife routing) and `RulesetContract.onActorResurrected` (condition/nonlethal hygiene), plus exact-EntityId `restoreDeceasedActorToWorld` and `computeSafeNextEntityId` collision protection.
  - *Rationale*: Enables emergent asymmetric NPC-to-NPC social webs, non-destructive enchantment overlays (*Charm/Dominate*), lore-authentic D&D 3.5e afterlife/resurrection, and Cartridge-gated diegetic investigation without raw stat leaks or content-ID branching (Rules #16, #18, #21, #23).

- **Decision 18: Two-Stage Composable Procedural Dialogue Engine, Quoted-Speech Ciphering, Multi-Dimensional Exclusivity & Hierarchical Bond Synergies (Phase 54, Milestone 205 — `social_action_executor.ts`, `procedural_dialogue.ts`, `dialogue.system.ts`, `exclusivity.ts`, `privacy.ts`, `bond_synergies.ts`, `language.system.ts`)**:
  - Split procedural dialogue into a **Stage 1 Topology Synthesizer** (`dialogue.system.ts`: generating `__procedural_hub__` for any living non-hostile actor, injecting `[Social & Personal...]` into authored static quest trees unless `suppressProceduralHub: true`, and providing non-verbal beast interactions that unlock full dialogue under *Speak with Animals / Plants*) and a **Stage 2 Ruskin Fuzzy Pattern Matcher & Slot-Grammar Composer** (`procedural_dialogue.ts`: scoring `DialogueSnippetRule`s over the 11-building-block `DialogueContextFactBag` and consolidating ambient barks and topic deflections under one SPOC), while selectively ciphering only quoted speech (`"..."`) via `obfuscateQuotedSpeechOnly` so third-person body-language cues remain readable in English.
  - Modeled bond exclusivity declaratively on `BondTypeDefinition.exclusivityClauses` (`bond_types.json`) split by `dimension` (`'emotional' | 'physical'`) and 6 `allowedScope` modes (`'none' | 'strict_dyad' | 'within_household' | 'within_clan_or_faction' | 'within_culture' | 'rank_asymmetric'`, never assuming monogamy by default), paired with 3D Line-of-Sight witness privacy (`isPrivateLocation` via `has3DLineOfSight`) and Layer B tactical bond `StatModifier`s carrying hierarchical `sourcePath: "bond:<bondKind>/<targetId>/<synergyId>"`.
  - *Rationale*: Eliminates hardcoded social verb switches and static `"They have nothing to say."` dead-ends (`Rules #21, #23`), supports polyamorous, clan-based, or rank-asymmetric cultural relationship structures declaratively without hardcoded monogamy assumptions, and connects interpersonal bonds directly to tactical combat math via standard Layer B provenance (`Rule #19`).

- **Decision 19: Unified `evaluateWitnessedDeed` SPOC, Decoupled Relational Pricing Channels (Option 1 + 2), Configurable Hook Timers & Strict Save Schema v3 (Phase 54, Milestone 206 — `reputation.system.ts`, `secrets_hooks.system.ts`, `opinion_calculator.ts`, `classic_ruleset.ts`, `religion.system.ts`, `invariant_track.system.ts`, `save.ts`)**:
  - Consolidated crime witnesses, cross-faction kin/bond harm vengeance, personal taboos/value clashes, religion favor/taboos, vow/oath invariant watches, and scandal secret/gossip generation into one canonical `evaluateWitnessedDeed` SPOC (with internal deity/vow checks running even when unwitnessed or disguised, and `applyReputationCrime` delegating directly to it).
  - Kept `src/utils/trade.ts` strictly decoupled from `secrets_hooks.system.ts` and `religion.system.ts`: passive hook pressure writes `fear`/`resentment` (`blackmail`) or `debt` (`favor`/`oath`/`debt`) on `SocialGraphComponent`, active leverage flows via `call_in_hook` (`sessionMarkupModifier`) and inline `useHookId` social check bonuses, and shared-deity piety flows once through `computeDirectedOpinion` → `resolveEffectiveActorAttitude` → D&D 3.5e & Classic `evaluateTradePriceModifier`.
  - Parameterized hook expiration (`rules.social.weakHookDurationDays`, default `4` days) and reuse cooldown (`rules.social.strongHookCooldownDays`, default `2` days) declaratively, and bumped `CURRENT_SAVE_SCHEMA_VERSION = 3` / `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 3` with zero backwards-compatibility shims.
  - *Rationale*: Prevents `utils/trade.ts` from becoming a god-module with circular system dependencies (`lint:arch`), avoids duplicating standing/piety/hook pricing logic across subsystems (`Rule #23`), and keeps every player-facing feedback channel strictly diegetic (`§S.1 #11`) while preserving full observability in `DebugOverlay.tsx`.

---

### Declarative Schema Metadata & Layered Mod Tooling (Phase 60, Milestone 216)

- **Decision 20: Direct Zod `_def.editorMeta` Annotations + Cycle-Safe `WeakMap` AST Indexer + Record-Level Mod Deep Merge (`editor_metadata.types.ts`, `schema_metadata_index.ts`, `campaign_mod_merge.ts`, `reference_index.ts`, `ZodRecordEditor.tsx`, `loader.ts`, `workspace_file_service.ts`)**:
  - Chose direct immutable `_def.editorMeta` cloning on Zod schema fields (`withEditorMeta`, `zRef`, `zRefArray`, `zTagArray`, `zColor`) paired with an automatic AST trie indexer (`getCampaignSchemaMetaIndex`) instead of maintaining a parallel sidecar path-lookup dictionary that drifts whenever schemas evolve. Added a targeted category-parity & FK/tag/color AST drift guard in `tests/editor/mod_manifest_and_schema_meta.test.ts` rather than noisy boilerplate metadata on every primitive number/boolean field.
  - Designed layered mods (`manifest.baseCampaignId` + `manifest.deletedRecords`) around record-level deep merge (`applyCampaignModLayer` / `extractCampaignModDelta`, capped at `MAX_MOD_LAYER_DEPTH = 3` with cycle checks) and sparse JSON reading (`loadSparseDiskMod`, `readCampaignFromZip`, `writeCampaignModPatchToZip`) so mod packages never materialize missing optional JSON files as empty `{}`/`[]` over base data.
  - *Rationale*: Keeps schema fields self-describing as the single source of truth for dropdowns, tag chips, color pickers, and upcoming M217 inline drawers/Compound Workbenches while allowing compact, non-destructive mod patches over built-in campaigns.

---

### Tier-1 Console Extensibility, Open Vocabularies & Strict Chunk/Archive Versioning (Milestone 219 Wave 219A)

- **Decision 21: Strict Version Rejection on Unversioned Chunk Envelopes & Deceased Archives (`save.ts`, `world_chunk.ts`, `deceased_archive.system.ts`, `save_errors.ts`)**:
  - Stamped explicit `streamingWorldSchemaVersion` (`CURRENT_STREAMING_WORLD_SCHEMA_VERSION`) and `archiveSchemaVersion` (`CURRENT_ARCHIVE_SCHEMA_VERSION`) on persisted envelopes and replaced the hardcoded 7-component exclusion `Set` with an exhaustive `Record<ComponentType, 'archive' | 'omit_transient'>` policy (`COMPONENT_ARCHIVE_POLICY`), strictly rejecting unversioned or out-of-range payloads via `IncompatibleSaveVersionError` and schema-validated component checks on `restoreDeceasedActorToWorld`.
  - *Rationale*: Eliminates silent structural corruption and stale legacy coercion while ensuring TypeScript fails compilation whenever any future `ComponentType` lacks an explicit archival policy.

- **Decision 22: Acyclic Consequence Execution, Ordained Clergy Gate & Precedence-Merged Open Vocabularies (`vocabularies.ts`, `vocabulary_registry.ts`, `consequence_executor.ts`, `clergy_rites.ts`, `environment_tags.ts`, `activation_budget.ts`, `healing.system.ts`)**:
  - Extracted raw `executeConsequenceAction` into `src/systems/trigger/consequence_executor.ts` and `canActorOfficiateRite` / `performClergyAtonementRite` into `src/systems/religion/clergy_rites.ts` so `religion.system.ts`, `dialogue.system.ts`, and `trigger.system.ts` execute one unified consequence/clergy flow without circular dependencies (`lint:arch` clean).
  - Replaced closed TypeScript unions and duplicated tables with `resolveMergedVocabulary` (`defaults < cartridge < campaign`) across command authority domains, companion gambits, farming verbs, husbandry verbs, settlement roles/economy policies, and stances/doctrine; introduced calendar-driven `ActivationBudgetState` + `spawn_actor_link`, `WoundComponent` natural healing/bleed ticks, and `surface:*` / `context:aboard_vessel` environment tag projection.
  - *Rationale*: Satisfies `Rule #21` ("New Content Mod" Litmus Test) and `Rule #23` (SPOC parity) across living-world, religion, and item subsystems with zero hardcoded IDs.

- **Decision 23: Atomic Multi-Entity Displacement, Dying/Stabilization State, `WeakMap` Incoming Social Index & Topological Trigger Ordering (`movement_displacement.ts`, `death.system.ts`, `inventory.system.ts`, `social_graph.system.ts`, `trigger_ordering.ts`)**:
  - Added atomic `displaceEntitiesTransaction` (ignoring mutual swapped/transposed footprints inside `withEcsBatchState`), Tier-1 `VitalityState` (`'alive' | 'dying' | 'stable' | 'dead'`) + enriched `EntityDiedEvent` (`causeOfDeath`, `xpGranted`, `interaction`) single-pass handoff, unified `evaluateInventoryCapacity` count + encumbrance parity across pickup/shop/HUD, an immutable-keyed `WeakMap` O(1) `getIncomingSocialEdges` index spanning all world storage buckets, deterministic Kahn topological + priority trigger sorting (`sortTriggersByDependencyOrder`), and full `43 / 43` Batch 16 automated Console verification suites.
  - *Rationale*: Closes all canonical D&D 3.5e corpus-blocking Tier-1 Console gaps and verifies bootstrap, ECS persistence, reactive triggers, schemes, input scopes, session controllers, and UI primitives via genuine end-to-end tests.

---

### Tier-1 Console Wave 219B Closure — Unified Geometry, Material, Invalidation & Deterministic Cache SPOCs (Milestone 219 Wave 219B)

- **Decision 24: Deterministic Per-Index Spatial Epochs, `WeakMap`-Scoped Derived Caches, Unified Material/Footprint/Invalidation SPOCs & Console-Owned Delayed-Damage Drain (`ecs_spatial.ts`, `footprint_geometry.ts`, `material_registry.ts`, `map_invalidation.ts`, `cache_invalidation.ts`, `movement_cost.ts`, `friendly_fire.ts`, `lifecycle.system.ts`, `save.ts`)**:
  - Replaced process-global spatial counters with pure per-index deterministic epoch progression (`cloneSpatialIndex`, `getSpatialIndexEpoch`, `bumpSpatialIndexEpoch` initialized at `0` per fresh index) and reset transient `placeAnchorEpochsByArea: {}` on serialization so equal-seed save snapshots remain byte-identical across independent runs. Scoped `areaExposureIndexCache` by `WeakMap<spatialIndex>` plus invalidation version counters so distinct runs never share stale fighter-cell buckets while `mutateMapTile` and `invalidateDerivedWorldCaches` evict entries immediately without circular module imports.
  - Consolidated four material silos (`religion.system.ts` metal affinity, `durability.system.ts` wear/repair tools, `structural_support.ts` span/load, `material_palette.ts` bidirectional parity) onto `resolveMaterialDefinition` / `isMaterialMetallic`; unified arbitrary `footprintCells` and multi-tile `CrossingComponent.spanCells` onto `src/utils/footprint_geometry.ts`; routed terrain traversal costs, cost-weighted `RegionGraph`, movement-mode-aware Dial's-bucket `FlowField`, and footprint-smoothed `planPath3D` through `src/systems/movement_cost.ts`; moved delayed damage turn-end drain into Console `runActorTurnEnd` (evicting duplicate D&D 3.5e Steely Resolve drain); and exposed all 12 new open `CampaignData` registries across loader, ZIP I/O, editor config, and `EditorReferenceKind`.
  - *Rationale*: Closes the final `51 / 51` Tier-1 Console gaps (`118 / 118` total across M219, reducing `console-primitive-missing` domain entries from `37` to `0`) while preventing cross-run cache bleed, circular imports, and duplicate ruleset logic (`Rules #16, #21, #23`).

---

### Documentation Strategy: Two Master Documents with Shared Cadence Spec (2025)

- **Decision**: Adopted a two-master-document strategy for high-level architecture documentation:
  1. **`ARCHITECTURE.md`** — Engineering reference (how the engine works, implementation patterns, subsystem inventory, extension points, turn lifecycle)
  2. **`EMERGENT_SYSTEMS_INTERACTION.md`** — Gameplay/design reference (how systems couple to produce emergence, interaction graph, multi-hop chains, event catalog)
  3. **`SIMULATION_CADENCE.md`** — Single canonical specification for the three-tier simulation cadence (referenced by both master docs)
- **Rationale**: The codebase had outpaced its documentation. Both ARCHITECTURE.md and EMERGENT_SYSTEMS_INTERACTION.md had overlapping cadence descriptions and shared a blind spot (~15 implemented subsystems documented in neither). Rather than creating 15+ subsystem mirror docs (maintenance burden), we:
  - Extracted the cadence spec to a single shared file
  - Added a **Console Subsystems Inventory** table to ARCHITECTURE.md (every file in `src/systems/` — all 147 top-level and subdirectory modules — with purpose, backbone, components, constants)
  - Added an **Extension Points Registry** (all `registerX` functions + declarative JSON schemas)
  - Added a **Turn Lifecycle Phase Catalog** (canonical phases from `lifecycle.system.ts`)
  - Added a **Cross-Reference Index** linking to EMERGENT.md
  - Added an **Interaction Graph → ARCHITECTURE.md Cross-Reference** to EMERGENT.md
  - Added an **Event Type Catalog** (all `GameEventType` values with emitters/consumers/payloads)
  - Added **ARCHITECTURE.md reference column** to the Direct Coupling Matrix
- **Verification**: Four CI-ready freshness checks ensure the new tables stay in sync with code:
  1. Every file in `src/systems/` appears in ARCHITECTURE.md Subsystems Inventory (and every documented path exists on disk)
  2. Every genuine `registerX` function appears in ARCHITECTURE.md Extension Points Registry
  3. Every `GameEventType` appears in EMERGENT.md Event Type Catalog
  4. Zero cadence logic in master docs — only references to `SIMULATION_CADENCE.md`

- **Audit (2025)**: A post-update audit against source found and fixed 16 defects across the four documents — two duplicate section-number collisions (§4.5 and the pre-existing §8.3), an inherited wrong rivalry interval (`% 50` vs. the actual `% 25`), an Event Type Catalog missing 19 of 47 enum members with 5 inaccurate payload descriptions, an Extension Points Registry missing the `registerRuleset`/`registerCartridgeUI` cartridge entry points, and a Subsystems Inventory missing 21 subdirectory modules (including all of `physics/`). All four freshness checks now pass with zero missing, zero phantom, and zero unresolved cross-references.

### Emergence Validity Standard: The Author-Independence Test (2025)

- **Decision**: `EMERGENT_SYSTEMS_INTERACTION.md` now opens its design sections with a four-condition test for whether a coupling counts as genuinely emergent — **C1 author independence** (no author declared the connection), **C2 indirection** (systems couple through a shared substrate rather than calling each other), **C3 unexpected composition**, **C4 local coherence**. C1 is the measurable gate.
- **Measured result**: the authored-consequence surface is effectively empty — **9 `TriggerDefinition`s across all five shipped campaigns**, all one-condition/one-consequence demo or `fail_safe_*` regression scaffolding, with the full `pacing` / `foreshadowing` / `fallbackConsequences` / `TriggerTemplateSchema` machinery implemented but unused. Every cross-system consequence in the running game is therefore engine-generic, placing the architecture in the *Dwarf Fortress* regime (no authored plot protection).
- **Rationale**: "Coupling" and "emergence" were being conflated. The previous documentation listed *direct call-site* contracts and *mechanism traces* as evidence of emergent gameplay, which cannot distinguish a live capability from a dormant one. The test makes the distinction explicit and re-measurable, and lets the doc annotate dormant machinery (e.g. the `pacing.system.ts` / `trigger.system.ts` rows) instead of implying it is live.
- **Durable consequence**: any future change that **authors content into `TriggerDefinition`s will begin eroding the C1 surface**. That tradeoff should be an explicit decision, not an accident of adding a quest. The benchmark section of the doc, and the ranked gap list that follows it, exist to make the cost legible.
- **Also adopted**: `EMERGENT_SYSTEMS_INTERACTION.md` now carries a cross-game benchmark (*Dwarf Fortress* folklore tested precondition-by-precondition against source) and a shortlist of emergent behaviors this architecture specifically enables that *Dwarf Fortress* cannot, since its primitives differ. These are design arguments, not engineering descriptions, and are marked with honest reachability (`Ready` / `Content` / `Primitive`).

---

### Cartridge Combat, Action-Economy, Unified Maneuver Picker & Companion/Command Spine (Phase 61, Milestone 220)

- **Decision 25: Declarative Action/Attack/Rider Spine, Unified `DnD35eSharedManeuversStep` Feat Picker (`grantsManeuverSelection`), Multiclass Initiator Level & Tier-3 Command/Leadership/Familiar JSON Unification (`action_economy.ts`, `attack_roll.ts`, `charge_resolver.ts`, `combat_exchange_pipeline.ts`, `initiator.ts`, `DnD35eSharedManeuversStep.tsx`, `command_authority.ts`, `companions.ts`, `leadership_resolver.ts`, `handle_animal_resolver.ts`, `ride_mount_resolver.ts`)**:
  - Consolidated 65 Cartridge primitive gaps (`GAP_BACKLOG` Batches 1, 2, and 10) into existing Tier-2 SPOCs without spawning parallel combat pipelines or branching on Tier-3 content IDs (`Rules #16, #17, #21, #23`): unified 12 tactical actions in `action_economy.ts`, ranged increments/ammo/recovery in `attack_roll.ts`, 90° pivot charge paths (`charge_max_turns`) and Spring Attack in `charge_resolver.ts`, 7 declarative weapon strike riders (`critGatedOnHit`, `delayedSecondarySave`, `encounterStateOnHit`, `alignedDamageRider`, `extraAttacks`, `sustainedDamageRider`, `drPenetration`) in `combat_exchange_pipeline.ts`, and `derivedMovementSpeedsFt` + `min_movement_speed` AST evaluation in `dag_resolver.ts` / `prerequisites.ts` while preserving `input.baseSpeed` for `dagResult.speed`.
  - Replaced the inline `<Select>` dropdown for maneuver/stance-granting feats (*Martial Study*, *Martial Stance*) with declarative `grantsManeuverSelection` routing into the shared `DnD35eSharedManeuversStep` tab in both Character Creation and Level-Up, enforcing *Tome of Battle* p. 39 per-class Initiator Level (`classLevel + floor((totalHD - classLevel) / 2)`) and per-class recovery deck binding (`knownManeuversByClass`, `readiedManeuversByClass`, `featManeuverClassBindings`).
  - Evicted duplicate TypeScript tables (`DND35E_COMMAND_AUTHORITY_MATRIX`, `DMG_LEADERSHIP_TABLE`) into canonical Tier-3 JSON (`public/data/rulesets/dnd35e/{command_authority,leadership,familiars}.json`), replaced `if (taskId === ...)` branches in `ride_mount_resolver.ts` with declarative `MountRideTaskDefinition` fields, and generalized cohort recruitment via `cohortGrantProfile` across *Leadership*, *Dragon Cohort*, and class-feature *Thralls*.
  - *Rationale*: Closes 65 Cartridge gaps across Batches 1, 2, and 10 with 100% declarative schema purity and live-pipeline verification (`m220_combat_movement_riders.test.ts` & `m220_maneuvers_companions_command.test.ts`).

---

### Magic Integrity, Corpse Decay Priority Ladder, Dead-Soul Dialogue & Orphan Auditing (Phase 61, Milestone 221 Wave 221A)

- **Decision 26: 7-Layer Corpse Decay Override Ladder, Ghost-Free `GameState.deceasedActors` Dialogue Bridge, Canonical `summonPool` Schema (No Legacy `creatureId` Fallback) & AST Orphan-Export Auditing (`corpse.system.ts`, `deceased_soul_dialogue.ts`, `resurrection_resolver.ts`, `spell_system.types.ts`, `scripts/audit-orphan-exports.ts`)**:
  - **7-Layer Corpse Decay Priority Ladder (`resolveCorpseDecayTurns`)**: Replaced the single global corpse decay constant with a deterministic 7-layer override ladder (`campaign default -> biome/climate -> creature type -> subtype -> template -> race/species -> entity/tag override`) with `-1` meaning permanent non-decaying remains. *Rationale*: Allows constructs, undead, elementals, frozen biomes, or story-critical remains to persist or crumble differently without ruleset-specific branching inside Tier-1 `corpse.system.ts`.
  - **Ghost-Free Dead-Soul Dialogue Bridge (`deceased_soul_dialogue.ts`)**: *Speak with Dead* (`corpse_commune`) and reluctant-soul resurrection persuasion (`resurrection_negotiation`) synthesize M205 `DialogueTree`s directly from `GameState.deceasedActors[entityId]` without spawning temporary ghost entities into the ECS world. *Rationale*: Keeps dead souls cleanly isolated from combat, AI, FOV, and spatial indexing while reusing the exact canonical M205 dialogue UI and consequence dispatcher.
  - **Evicting Legacy `creatureId` on Summon Units**: Removed optional `creatureId` from `summon` effect units and `summonPool` entries, upgrading `summon_monster_iii.json` and `animate_dead.json` directly to canonical `summonPool[].raceId` + `templateId`/`controlBudget`. *Rationale*: Avoids dead fallback branches and silent spawn aborts in an active pre-release codebase.
  - **Stage `5b/8` Orphan-Export Auditing (`scripts/audit-orphan-exports.ts`)**: Added an AST-based runtime export auditor (`bun run lint:orphans`) wired into both `verify.sh` and `verify.bat` that follows re-export hubs and intra-file call chains from live `src/` symbols to surface test-only and dead runtime exports. *Rationale*: Catches unwired "test-only islands" early before they accumulate across waves.

---

### Creature Advancement, Maintenance DAG, Universal Roll Interventions, Divine Invariants & Lifecycle Provenance (Phase 61, Milestone 221 Wave 221B)

- **Decision 27: Epistemic Lifecycle Provenance (`LifecycleProvenanceSchema` vs. `ContentSourceOriginSchema`), Universal Roll-Intervention SPOC (`roll_intervention.ts`), SLA/Meta-SLA Pipeline (`sla_scaling.ts`/`sla_resolver.ts`), Dual-Scope Invariant Revocation & Escalation, and Single-Pass Condition/Healing/Item DAG (`src/types/campaign/meta.ts`, `src/rulesets/dnd35e/dnd35e_validator.ts`, `src/rulesets/dnd35e/lifecycle_resolver.ts`, `src/rulesets/dnd35e/combat/roll_intervention.ts`, `src/rulesets/dnd35e/magic/{sla_scaling,sla_resolver}.ts`, `src/rulesets/dnd35e/combat/{maneuver_healing,condition_registry,invariant_enforcement,invariant_scaling,pool_ability_resolver}.ts`, `src/rulesets/dnd35e/cartridge/{dnd35e_dag_adapter,dnd35e_equipped_item_dag}.ts`, `src/systems/invariant_track.system.ts`)**:
  - **ADR — Epistemic Lifecycle Provenance (`LifecycleProvenanceSchema` Orthogonal to `ContentSourceOriginSchema`)**:
    - *Context*: Life-stage aging thresholds (`public/data/rulesets/dnd35e/stage_tables.json`) and inter-species crossbreeding / reproduction parameters (`public/data/rulesets/dnd35e/species_compatibility.json`) mix strict published D&D 3.5e rules (e.g., *PHB* Table 6–5 racial aging thresholds) with simulation-only biological defaults invented so the living-world lifecycle engine (`M212`) can model infancy, childhood, gestation, and hybrid fertility cleanly without claiming tabletop canon.
    - *Decision*: Introduced `LifecycleProvenanceSchema` (`'canonical' | 'simulation_assumption' | 'homebrew'`) paired with optional `sourceReference: string` on life-stage tables and species compatibility rows, enforced at load/validation time by `validateDnD35eSystemContentIntegrity` (`src/rulesets/dnd35e/dnd35e_validator.ts`), which rejects any `'canonical'` row missing a non-empty `sourceReference`.
    - *Why Orthogonal to `ContentSourceOriginSchema` (`'srd' | 'non_srd' | 'homebrew'`)*: `ContentSourceOriginSchema` tracks **legal / publication / copyright origin** (SRD vs. non-SRD splatbook vs. user homebrew), whereas `LifecycleProvenanceSchema` tracks **epistemic rules-fidelity** (published tabletop rule with verifiable citation vs. engine-authored simulation heuristic vs. campaign homebrew). Conflating the two would either misclassify simulation defaults as `homebrew` (blurring built-in engine defaults with user mods) or mislabel them as `srd` (falsely claiming tabletop canon for invented biology parameters). Keeping both fields distinct preserves UI transparency, corpus audit honesty, and clean mod overrides (`Rule #16`, `Rule #21`).
  - **Universal Roll-Intervention SPOC (`roll_intervention.ts`)**: Centralized all d20 rerolls, declared pre-roll luck bonuses (`LuckDomain` / `ProtectedDestiny` / `ScoundrelsLuck` / `BetterLuckyThanGood`), trigger-condition scoping (`on_fail_only`, `on_natural_1_only`, `any_roll`), and anti-recursion (`allowReroll: false`) into one Cartridge SPOC consumed across melee/ranged attacks (`combat_exchange_roll_phase.ts`), saving throws (`saving_throw_resolver.ts`), and skill checks (`skill_verb_helpers.ts`) instead of creating per-feat or per-domain reroll forks.
  - **Explicit Per-HD Advancement, Declarative Template Eligibility & Monster SLA/Meta-SLA Pipeline (`creature_advancement.ts`, `archetype_resolver.ts`, `templates.ts`, `sla_scaling.ts`, `sla_resolver.ts`)**: Replaced bucketed HD ranges with explicit per-HD advancement matrices (`Rule #18`), declarative template eligibility matrices (type/subtype/alignment/HD/mutually-exclusive gates), class-level age-category projection, and a dedicated SLA/Meta-SLA (`Quicken SLA`, `Empower SLA`) execution pipeline wired into `DnD35eQuickcastOverlay` and `dnd35e_quickcast_model.ts`.
  - **Dual-Scope Invariant Revocation, Deed Escalation & Patron Favor (`invariant_track.system.ts`, `invariant_enforcement.ts`, `invariant_scaling.ts`, `attitude_projection.ts`)**: Separated `'temporary'` (e.g., Druid wearing metal armor — suppresses only `suppressFeatureCategories: ['su', 'sp']` for the named class while leaving `'ex'` features like *Nature Sense* intact, and auto-recovers upon removal) from `'full'` violation (code breach / opposed-alignment spell / forbidden deed requiring *Atonement*), ensuring an actor in a `'temporary'` lockout still escalates to `'full'` if they commit a forbidden deed, and wiring patron-favor revocation/restoration for deity-bound feats and scaling pools.
  - **Single-Pass Maintenance, Condition & Equipped-Item DAG (`maneuver_healing.ts`, `rest_recovery.ts`, `condition_registry.ts`, `dnd35e_equipped_item_dag.ts`, `dnd35e_dag_adapter.ts`, `pool_ability_resolver.ts`)**: Unified natural rest and healing through one SPOC with healing-subschool denial (`healing_subschool_denied`) and ability-modifier self-heal formulas (`Wholeness of Body`), projected equipped-item energy resistance and condition modifiers (including SRD `-2` saves on *Shaken/Frightened/Panicked/Sickened* and `-2` damage on *Sickened*) into the Stat DAG exactly once with zero double-counting, generalized feat-to-scaling-pool contributions (`repeatable`, `owned_feat_count`, `actionCostOverride`, Wild Shape feat expenditure, cross-feat `variableDialAdjustments`), and added alignment-conditional/single-ally buffs, reserve-gated saves/conditions, and Bardic Performance eligibility/duration modifiers.
  - *Rationale*: Closes all `37 / 37` Cartridge primitive gaps across `GAP_BACKLOG` Batches 4 (`6`), 5 (`18`), and 7 (`13`) with 100% declarative Tier-3 schemas and 5 authentic live-pipeline verification suites (`17 / 17` tests passing).

---

### Completion Wave 221C: Alternate Class Magic, Psionics, Subsystems, Settlement Economy & Purity Sweep (Phase 61, Milestone 221C)

- **Decision 28: Tome-of-Magic RAW Shadow Magic, PHB p. 80 Footnote-1 Ride ACP Parity, Option 3 `sourcePath` Domain Provenance, and Modular Tier-2 Subsystem Architecture (`src/rulesets/dnd35e/magic/{pact_magic,shadow_magic,truename_magic,psionic_focus,effect_lifecycle_resolver,wish_effect_resolver,taint,ritual_resolver}.ts`, `src/rulesets/dnd35e/combat/{tactical_options,steal_arcana}.ts`, `src/rulesets/dnd35e/equipment/item_construction.ts`)**:
  - **ADR 28A — *Tome of Magic* RAW Alignment for Shadow Magic (`cartridge:shadow-mystery-binding-resolution`)**: Corrected prior inaccurate audit notes/OCR that referenced a non-existent "Magic Points column" and "working-mystery *Sustaining Shadow* follow-up" to match *Tome of Magic* (`Shadowcaster.md`) RAW: dual MAD (`Int >= 10 + level` cast gate, `Cha` Save DC), Spell (`1/day`, ASF/AoO) → SLA (`2/day`, zero ASF) → Su (`3/day`, zero SR/AoO/dispel) escalation, duplicate mystery relearning increasing daily uses without inflating `floor(distinctPaths / 2)` bonus feats, and biological *Sustaining Shadow* tags/immunities (zero Magic Points).
  - **ADR 28B — PHB p. 80 Footnote-1 RAW Ride ACP Parity (`cartridge:ride-canonical-task-and-acp-parity`)**: Completed the remaining 3 Ride tasks (`Unseat an Opponent`, `Swim while Mounted` variants, `Enter Water on a Land Mount`) and kept Armor Check Penalty applied exclusively to `fast_mount_dismount` (`acpApplied` check preventing double-ACP), matching *PHB* p. 80 footnote 1 RAW.
  - **ADR 28C — Option 3 (`sourcePath` Provenance) for Permanent & Temporary Domains**: Domain provenance routes via slash-delimited `sourcePath` prefixes (`class:/feat:/status:`) rather than fixed `domainSource` flags, allowing temporary domain grants (feats, items, statuses) to integrate symmetrically with Cleric class domains.
  - **ADR 28D — Inverted `IntentType.UseAbility` & Targeting-Verb Dispatch Registry + Acyclic Leaf Hydration (`src/rulesets/dnd35e/cartridge/{ability_dispatch_registry,ability_handler.types,action_budget_hydration,ability_handlers_*}.ts`)**: Eliminated duplicated multi-branch `if/else` chains across `dnd35e_turn_budget.ts` (energy cost + TurnBased affordability) and `dnd35e_ruleset.ts` (`resolveUseAbility` + `resolveAimedAction`) via an ordered registry of `DnD35eUseAbilityHandler` descriptors and a cycle-free leaf `action_budget_hydration.ts` module, while splitting oversized Wave 221C files (`pact_magic_dag.ts`, `metapsionic_resolver.ts`, `wish_effect_handlers.ts`, `steal_arcana_state.ts`, `taint_summary.ts`) strictly under 300 lines.
  - **Rationale**: Closes the final `36 / 36` open Cartridge primitive gaps plus Caveat C1 (`0` open Cartridge gaps, `0` open Console gaps across `224` primitive families) with modular `<300L` resolvers, single-registration `UseAbility` extensibility, and full live-pipeline tests.

---

### Milestone 222: Tier-3 Content Intake, SRD Bestiary/Husbandry & 3-Layer Audit Lineage Protection (Phase 61, Waves 222A–222E)

- **Decision 29: Declarative Content-Scale Parity, Universal Husbandry/Swarm Primitives & 3-Layer Audit-Lineage Wipe Prevention (`scripts/audit-dnd35e-corpus/{review_lineage,registry_index}.ts`, `scripts/audit-dnd35e-corpus.ts`, `scripts/validate-audit-catalogue/{domain_entries,reverse_gap_records}.ts`, `scripts/validate-audit-catalogue.ts`)**:
  - **Tier-1/Tier-2 Declarative Parity (Waves 222A–222D):** Expanded the D&D 3.5e Tier-3 registries (`1,661` ruleset files: `367` feats, `481` spells, `42` psionic powers, `308` items, `38` enhancements, `58` classes, `175` races, `48` conditions, `21` subtypes including `swarm`, `55` skills, `22` domains, `16` templates) using pure declarative fields (`incomingDamageMultipliers`, `resolveActorHusbandryProfile?`, tag-gated husbandry yields, Epic BAB/Save thresholds, dual-ability casting, full-list/aliased spellbooks) with zero content-ID branches and `85` backfilled canonical SRD monster statblocks.
  - **3-Layer Audit-Lineage Wipe Prevention (Wave 222E):** After repeated wipes where running `audit-dnd35e-corpus.ts` against stale primitive fingerprints reset `1,481` unchanged `mechanicFamilies: []` rows via `globalRuntimeFingerprint` fallback:
    1. *Layer 1 (`review_lineage.ts`):* `source-blocked` and `reference-only` reviews with empty `mechanicFamilies` depend solely on `sourceBlob` + `sourceQuality` and auto-carry forward to the live `globalRuntimeFingerprint`.
    2. *Layer 2 (`audit-dnd35e-corpus.ts`):* Pre-flight guard calls `detectChangedPrimitiveFamilies()` and fails closed on stale primitive registries unless `--allow-stale-primitives` is explicitly passed.
    3. *Layer 3 (`review_lineage.ts` + `validate-audit-catalogue.ts`):* Runtime-only drift (unchanged source, stale fingerprint) demotes non-destructively to `'legacy-unverified'` preserving all recorded review fields, and strict validation fails whenever `legacyUnverifiedRows > 0`.
  - **Open-Gap, Reverse-Gap & Deterministic Indexer Fixes (Wave 222E):** `validateSourceEntry` now requires complete `*-primitive-missing` rows to cite at least one **open** gap (`openGapIds`); fixed dead-code `isStringArray` → `Array.isArray` on `gameArtifacts` in `reverse_gap_records.ts`; updated `registry_index.ts` to match `Skill:` on raw titles before normalization, index single-file `item_enhancements.json`, and map deterministic aliases for `classes` (`jesterbase`), `spells` (`17` inverted/slash titles), rings, metamagic rods, and Spell Resistance enhancement tiers.
  - **Rationale:** Permanently eliminates silent review-lineage loss, keeps all `224 / 224` primitive families `complete` with `0` open gaps and `9,485 / 9,485` domain rows `complete` (`1,159` `verified-implemented`, `0` `cartridge-primitive-missing`, `0` deities `verified-implemented`), and makes future corpus re-audits fail-closed and deterministic.

---

### Task 222.6: Emergent Reproduction Overrides, Dynamic Hybrid Synthesis, Pasture AI & Genealogy DAG (Phase 61)

- **Decision 30: Layer-3 Runtime `speciesCompatibilityOverrides`, Multi-Layer `PropertyOverlayComponent.layers`, Dynamic `blend_parents` Synthesis, Pasture-Zone AI & Immutable Biological Genealogy DAG (`src/core/ecs/property_overlay.ts`, `src/ai/pasture_navigation.ts`, `src/systems/lifecycle/{reproduction,gestation_egg,genealogy}.system.ts`, `src/systems/labor/pasture.system.ts`, `src/rulesets/dnd35e/lifecycle_resolver.ts`, `src/core/save.ts`)**:
  - **Layer-3 Runtime Compatibility Providers & Strict Safety Invariants:** Extended the 2-layer reproduction matrix (`ruleset -> campaign`) with a 3rd runtime layer (`GameState.runtimeSpeciesCompatibilityRules` with `sourcePath` revocation, `areaId` scoping, `expiresAtTurn`, `priority`, and `overridesRuleId`, plus active `StatusEffectDefinition` and equipped `ItemDefinition` `speciesCompatibilityOverrides`). A declarative `bypassOntologyGate: true` flag permits mythic/cursed cross-ontology unions (e.g., *Curse of the Labyrinth* human + bovine → Minotaur) while keeping campaign `fertilityMode === 'off'`, juvenile `canReproduce === false`, additive contraception (`fertility/virility <= 0`), and sentient-consent romance/intimacy invariants strictly non-overridable.
  - **Multi-Layer `PropertyOverlayComponent.layers` SPOC (`property_overlay.ts`):** Generalized `PropertyOverlayComponent` to support priority-ordered permanent and timed `PropertyOverlayLayer` stacks with backward-compatible top-level mirroring. All transformation and form-reversion callers (`wild_shape.ts`, `shapeshift.ts`, `spell_cast_effects.ts`, `strike_declarative_rider_apply.ts`, `item_overlay_triggers.ts`, `pool_ability_resolver.ts`, `ecs_lifecycle.ts`) route through this SPOC so permanent `lifecycle:hybrid_blend` layers survive Wild Shape, Polymorph, and shapechanger-reversion effects.
  - **Race-Only Delivery & `blend_parents` Dynamic Hybrid Synthesis:** `gestation_egg.system.ts` synthesizes race-only offspring (zero campaign entity template required, aligning anatomical `EquipmentComponent` slots and spatial footprint via the active ruleset) and `synthesisMode: 'blend_parents'` hybrids (blending Tier-1 display name, species tags, and `HusbandryComponent.customProfile`, plus Tier-2 D&D 3.5e size, ability scores, natural weapons, senses, movement modes, and permanent hybrid overlay). Fixed `dnd35e_spawn_hydrator.ts` and `ecs_spawner_equipment.ts` to resolve `template.rulesetData.raceId` when `archetypeId` is omitted.
  - **Pasture-Zone Bounded AI & Bounded Catch-Up Breeding:** Shared `pasture_navigation.ts` constrains `wander`, `routine`, and `follow` behaviors inside `PastureZone.cells` (navigating displaced animals back home), adds the manual `breed` husbandry verb, auto-enrolls newborns into the carrier's pasture, and runs idempotent, carrying-capacity-capped catch-up breeding in `applyPastureHusbandryCatchUp`.
  - **Immutable Biological Genealogy DAG (`GameState.genealogy`, Save v5):** Persists biological parentage independently of `SocialGraphComponent` so lineage queries (`getAncestors`, `getDescendants`, LCA-based `getBloodRelativeDetails`) survive death, entity removal, and severed bonds, with `computeSafeNextEntityId` advancing past archived genealogy IDs.
  - **Rationale:** Completes emergent biology, homestead ranching, and generational lineage without breaking Tier-1/Tier-2 separation, save safety, or campaign content invariants.

### Milestone 223: Flagship Unified D&D 3.5e Living-World Campaign (`realms-of-shroudgarde`)

- **Decision 31: Acyclic `deity_registry.ts` Leaf SPOC, 3-Level `contrabandItemTags` with Concealment/Sense-Piercing Bypass, Dual Creature-or-Item Spell Sub-Targeting & Authored Worldgen Sites (`src/systems/religion/deity_registry.ts`, `src/systems/crime.system.ts`, `src/utils/trade.ts`, `src/systems/labor/settlement.system.ts`, `src/rulesets/dnd35e/magic/`, `src/map/worldgen_continent.ts`)**:
  - **Acyclic Deity Registry Leaf (`deity_registry.ts`):** Extracted `resolveDeityDefinition`, `resolveMergedDeitiesForCampaign`, and `resolveAllDeities` into a cycle-free leaf under `src/systems/religion/` backed by `RulesetContract.resolveAllDeities?` (reading `campaign.manifest.rulesetId`), preventing cycles between `religion.system.ts` and `clergy_rites.ts`. Editor pickers (`ui_utils.ts`) and `DeityLawWorkbench.tsx` project the merged registry (with read-only ruleset summary + `"Override in Campaign"`).
  - **3-Level Contraband & Generic Concealment/Sense Bypass:** Added `LawProfileDefinition.contrabandItemTags` enforced across L1 (`confiscateJurisdictionItems` / `inspectActorForContraband`), L2 (`evaluateMerchantBuybackEligibility`, bypassing merchants tagged `black_market` / `role:fence`), and L3 (`inspect_contraband` trigger/dialogue consequence). `collectEffectiveItemTags` respects `PropertyOverlayComponent.suppressedTags`, and generic `concealed:*` tags (`visual`, `physical`, `extradimensional`, `absolute`) evade inspections unless pierced by matching `senses:*` tags (`see_invisibility`, `detect_magic`, `true_seeing`).
  - **Dual Creature-or-Item Spell Sub-Targeting (`allowCreatureTarget`):** Extended `SubTargetRef` with `{ kind: 'entity'; entityId }`, `DnD35SubTargetFilter` with `'item'`, and `item_overlay` units with `allowCreatureTarget?: boolean` so spells like *Invisibility* (`public/data/rulesets/dnd35e/spells/invisibility.json`, using canonical `effectUnits` + `targetRole: "primary_target"`) let players target either the creature or a carried item (`concealed:visual`) without applying creature invisibility to the carrier.
  - **Unified Settlement Resolution & Authored Worldgen Sites:** Added `resolveActorPrimarySettlement` (explicit → owned → household home → current → first) shared by ending predicates and legacy chronicles, plus `macroWorld.civilizedFactionIds` (excluded from auto-raiders) and `macroWorld.authoredSites` for deterministic biome-aware placement of flagship cultural hubs.

### Milestone 224: Final Controls, Keybind & Diegetic UX Coherence Audit (Phase 62)

- **Decision 32: Unified Verb Metadata, Keybind Revision 4, Tier-1 `diegetic_descriptors.ts` SPOC & Player-Guarded Blocked-Action Feedback (`src/constants/verbs.constants.ts`, `src/core/input/{command_catalog,keybind_migration,input_scope_manager,modal_input}.ts`, `src/rendering/diegetic_descriptors.ts`, `src/rendering/ui/hud/VerbMenuPopover.tsx`, `src/systems/`, `public/data/campaigns/*/keybinds.json`)**:
  - **Centralized Verb Presentation & List-First `VerbMenuPopover`:** Consolidated all 67 `KnownVerb` IDs under `VERB_METADATA` (`resolveVerbPresentation`, `sortVerbsForDisplay`) with campaign custom-verb overrides, keeping `getVerbOptionsForTarget`, `handleVerbMenuKey`, and `<VerbMenuPopover />` synchronized on category grouping, `1–9` quick-pick `<Keycap />` badges, list-first focus (`/` or letter filters, `Escape` clears non-empty filter before closing via `initialFocusRef: listRef`), and dynamic Cancel bindings.
  - **Keybind Revision 4 & Unified Modal Scopes:** Bumped `CURRENT_KEYBIND_REVISION = 4` (migrating untouched `panel.homestead` `[o, p]` → `[o]`, fixing `classic_vi` backfill, adding `clearCommandBindings`), normalized stock campaign `keybinds.json` files to `{}`, evicted legacy `shortcut?: ActionType` paths from `modal_input.ts` in favor of `commandId`, registered `UIMode.CampaignEnding` in `InputScopeManager`, removed unused `CampaignEndingHook.onConfirmPrimary`, migrated `HomesteadModal` tabs onto `<Tabs />`, and replaced stale hardcoded key labels (`Backspace`, `[`/`]`, `[U]`, `O/P`) with dynamic lookups.
  - **Diegetic Descriptors SPOC & Debug-Gated Numerics:** Introduced `src/rendering/diegetic_descriptors.ts` aligned to canonical social/command-authority/personality/fertility thresholds (`DEITY_FAVOR_*`, `BROKEN_LOYALTY_THRESHOLD`, `STRAINED_LOYALTY_THRESHOLD`, `HIGH_LOYALTY_TACTICAL_THRESHOLD`, `SUPREME_DEVOTION_LOYALTY_THRESHOLD`, `STRESS_CORE_MEMORY_THRESHOLD`, `FERTILITY_STRAINED_GROWTH_THRESHOLD`), keeping raw multipliers, fame scores, loyalty, stress, and favor numbers gated behind `getDebugModeEnabled()` across `inspect_tooltip.ts`, `FactionsModal`, `NemesisDossierModal`, `HomesteadModal`, and `CampaignEndingModal`.
  - **Player-Guarded Blocked-Action Rollout & Non-Vacuous UX Tests:** Routed player-initiated blocked/invalid/unready actions across `apply.system.ts`, `gameplay_input.ts`, `social_action_executor.ts`, `religion.system.ts`, `clergy_rites.ts`, `companion_commands.system.ts`, `settlement.system.ts`, `farming.system.ts`, `pasture.system.ts`, `construction.system.ts`, `corpse.system.ts`, `light_emitter.system.ts`, `disguise.system.ts`, and `resurrection_resolver.ts` through `reportActorActionBlocked` while keeping background AI silent. Rewrote vacuous assertions in `tests/ui/controls_ux_hygiene.test.tsx` to exercise real live-pipeline fixtures and full Debug OFF/ON + keybind conflict matrices.

---

### Phase 64 Pass 1: Unified Multi-Stage Affliction Primitives & D&D 3.5e Disease/Poison Engine (Milestones 229–232)

- **Decision 33: Additive Tier-1 `StatusProgressionState` (Zero `AfflictionComponent` Split), $O(\text{stages})$ Jump Cap, Canonical `applyDnD35eAbilityLossToActor` SPOC & Unified `diseases/` / `poisons/` Registries (`src/types/components/actor_components.types.ts`, `src/systems/status/{status_tick,status_mutation_helpers}.ts`, `src/rulesets/dnd35e/afflictions/*`, `src/rulesets/dnd35e/combat/ability_loss_helper.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts`)**:
  - **Evolve `StatusEffectsComponent` Over Parallel Components:** Placed `StatusProgressionState` directly on `ActiveStatusEffect` with `O(stages)` jump-cap time advancement (`getNextStatusProgressionJumpCap`), `suspend_status_tag:` ward freezes, and tag-based `purgeStatusEffectsMatchingTag` / `applyTreatmentToStatusEffects` delegating to `RulesetContract.resolveStatusProgressionStage` and `RulesetContract.tryPurgeStatusEffect`, rather than inventing a parallel `AfflictionComponent` that would duplicate status expiration, `expiredHistory`, buff/debuff HUD projection, and world-time-skip synchronization.
  - **Evict Bespoke Ravage & Rider Silos:** Consolidated ability-score damage/drain and `0`-score collapse checks (`paralyzed`, `unconscious`, `dead`) inside `applyDnD35eAbilityLossToActor` and retired `resolveExpiredRavageSecondarySave` plus `durationRounds: 10` bestiary placeholders by routing natural attacks, weapon coatings, *Contagion*, *Poison*, and *Golden Ice Ravage* through `exposeActorToAffliction` and `resolveDnD35eAfflictionStage`.
  - **Curse-Locked Cleansing, `Ex`/`Su`/`Sp` Origin Immunity & Optional Blind Incubation:** Modeled *Mummy Rot* curse ordering cleanly via `lockedByTags: ['lock:curse']` cleared by `Remove Curse`/`Break Enchantment` (`purgeKind: 'curse_unlock'`) before `Remove Disease`/`Heal`, enforced `disease:nonmagical` (`Ex` vs. `Su`/`Sp`) and compound `effect:poison+vector:inhaled` immunity tokens in `checkActorAfflictionImmunity`, and suppressed incubating UI projection via `hiddenDiseaseIncubation` (`isHiddenUntilOnset && !diagnosed`) until onset or `Treat Disease` diagnosis (`applyMedicalTreatmentCheckToActor`).
  - **Rationale:** Guarantees single-pass status/save/immunity fidelity (`Rules #16, #21, #23`), supports multi-day incubations without $O(\text{turns})$ time-skip lag, and provides clear diegetic affliction stage/countdown telemetry without breaking existing saves.

---

### Milestone 250: Validate → Execute → Commit Ordering for Fallible Actions & Resource Expenditure

- **Decision 34: Prefer `Validate → Execute → Commit` Over Mutate-Then-Rollback for Fallible Actions & Resource Usage (`AGENTS.md` Rule #22, `src/rulesets/dnd35e/equipment/item_activation.ts`, `src/rulesets/dnd35e/magic/sla_resolver.ts`, `src/rulesets/dnd35e/equipment/item_utility_resolvers.ts`)**:
  - **Context:** During the Milestone 250 audit, `activateEquippedItemAbility` was found to deduct actor action budgets, hydrate/spend item `ResourcePoolComponent` charges, and attach item overlays *before* invoking fallible `executeDnD35eSpellCast`, leaking spent resources whenever the spell cast failed (e.g., invalid target, out of range, antimagic). Rolling back to the initial `state` would avoid the leak, but would also discard the blocked-action feedback and log messages emitted by the failed sub-resolver.
  - **Decision:** Standardize all fallible state-mutating action pipelines on a strict three-phase **Validate → Execute → Commit** pattern (matching `executeSpellLikeAbility` in `sla_resolver.ts`):
    1. **Validate (Read-Only):** Verify all preconditions (possession, target resolution, action budget availability, resource pool sufficiency, ownership/range) against clean `state` without mutating it.
    2. **Execute (Fallible Steps on Clean State):** Invoke fallible sub-resolvers (`executeDnD35eSpellCast`, checks, etc.) against clean `state`; on `!result.success`, return the sub-resolver's failure result directly so exact floating-text / combat-log diagnostics are preserved with zero partial state mutations.
    3. **Commit (Costs & Side Effects):** Deduct charges/pools, commit action budgets, attach overlays, and fire non-fallible side effects only after all fallible steps succeed.
  - **Rationale:** Prevents partial-mutation leaks and double-consumption bugs, preserves user-facing blocked-action diagnostics without manual error-message copying, and keeps immutable state transitions flat and easy to audit.

---

### Milestone 252: Permanent Content-Parity Gate, Strict Allowlist & Phase 65 Regression Lock

- **Decision 35: Permanent `[5d/8] lint:parity` Gate, Strict `prose-only`-Only Allowlist & Live Baseline Drift Tests (`scripts/audit-content-parity/allowlist.ts`, `scripts/audit-content-parity/ruleset_checks.ts`, `scripts/audit-content-parity.ts`, `docs/dnd35e/content_parity_allowlist.json`, `verify.sh`, `verify.bat`, `tests/scripts/audit_content_parity.test.ts`, `tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts`)**:
  - **Fail-Fast Permanent Parity Gate (`[5d/8] lint:parity`):** Added `"lint:parity": "bun scripts/audit-content-parity.ts --check"` as stage `[5d/8]` in both `verify.sh` and `verify.bat`. Any unallowlisted finding, `tag-or-schema-mismatch`, `missing-reference`, Tier A (`tier_a_rule_shadow`) or Tier C (`tier_c_content_ref`) campaign drift, malformed/missing allowlist, duplicate allowlist key, or stale allowlist entry unconditionally fails the gate with exit code `1`. Informational Tier B (`tier_b_policy`) divergences remain non-blocking.
  - **Strict `prose-only`-Only Explicit Allowlist:** Validated via `ParityAllowlistSchema` (`schemaVersion: 1`, milestone-agnostic keys `registry/entryId[.subKey]#code`). Only `prose-only` findings may be allowlisted; attempts to allowlist `tag-or-schema-mismatch` or `missing-reference` findings are rejected at gate evaluation time. All 72 explicitly deferred M238/M239 features are cataloged under `category: "deferred-mechanic"` with per-entry rationales and `targetMilestone` mapped to Phase 67 (`M255.1`: 7, `M255.2`: 9, `M255.3`: 11, `M255.4`: 3, `M256`: 42).
  - **Fail-Closed `DnD35SystemContentSchema` Check:** Closed a silent skip in `scripts/audit-content-parity/ruleset_checks.ts` where invalid system content skipped `validateDnD35eSystemContentIntegrity` without emitting a finding; schema failures now emit deterministic `system_content_schema_invalid` (`tag-or-schema-mismatch`, `high`) findings.
  - **Artifact Freshness vs. Gate Separation (Q2 Option A):** `[5d/8] lint:parity` evaluates live repository parity, allowlist hygiene, and Tier A/C drift, while `[6/8]` `tests/scripts/audit_content_parity.test.ts` enforces byte-identity of committed `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json` with an explicit hint to run `bun scripts/audit-content-parity.ts`.
  - **Cross-Milestone Live-Pipeline Regression Lock:** Added `tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts` composing M236/M237/M240/M242b/M245/M246/M247/M248/M249/M250/M251 through real actor creation, chronological level-up, equipment socketing, spellcasting, affliction exposure/cure, dragon aging, decoy interception, splash impact, shipped campaign hydration, and JSON save/load round-trips.
  - **Rationale:** Locks Phase 65 content parity in permanently so newly authored JSON cannot silently ship prose-only, dead tags, or broken references while forcing Phase 67 milestones to actively retire deferred allowlist rows as mechanics land.

---

### Milestone 253: Phase 66 Behavioral-Trait Audit Boundaries, `M254a–254f` Numbering & Additive Psionics `effectUnits`

- **Decision 36: Keep M253 Audit-Only, Number Phase 66 Refactors `M254a–254f`, Include Additive `power.effectUnits` in `M254b` (Option B), and Maintain Explicit "Keep As-Is" Guardrails (`docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`, `docs/MILESTONES.md`)**:
  - **Audit-Only M253:** Auditing 350+ files uncovered 10 live bugs (`B1`–`B10`) alongside high-leverage taxonomy scatter (`poolAction.kind`, `social_action_executor.ts`, `apply.system.ts`, `CAPABILITY_RULES`, fields/fluids/crossings/hazards/materials, companion stances/roles, combat maneuvers, immediate reactions). Rather than mixing an architectural audit with a multi-subsystem hotfix commit, all fixes are assigned cleanly to their owning `M254*` milestone with dedicated live-pipeline regression tests.
  - **Allowlist-Preserving `M254a–254f` Numbering:** Using lettered sub-milestones preserves exact `M255.1`–`M255.4` and `M256` target IDs across all 72 entries in `docs/dnd35e/content_parity_allowlist.json` with zero allowlist churn.
  - **Additive `power.effectUnits` Delegation in `M254b` (Option B):** Rather than deferring psionic `effectUnits` dispatch into `M255.3`, `M254b` adds optional `power.effectUnits?: DnD35SpellEffectUnit[]` delegating to `applyResolvedSpellEffectsToTarget` (preserving existing flat fields for full backward compatibility) so Phase 67 `M255.3` can focus purely on official XPH catalog authoring.
  - **Permanent Horizon Separation & "Keep As-Is" Guardrails:** Passive DAG Auras (`dnd35e_passive_aura_helper.ts`), Save-Gated Proximity Auras (`proximity_aura_resolver.ts`), and Tile-Field Spell Auras (`dnd35e_lifecycle_adapter.ts`) remain permanently separate because they operate on distinct evaluation horizons (sharing only footprint-distance + AMF helpers). Clean single-point discriminated unions, FSMs, and already-declarative engines (e.g., `action.registry.ts`, `trigger.system.ts`, `consequence_executor.ts`, `QUEST_REWARD_APPLIERS`, `ON_HIT_RIDER_STRATEGIES`, `afflictions/*`, `modifiers/`, `spatial/`, `companions/`, `crime`, `reputation`, `nemesis`, `scheme`, `macro`) are explicitly excluded from unnecessary indirection.

---

### Milestone 254b: Console Targeting/Transaction Primitives, Polymorphic Pool Action & Capability Units, Magic Rule #22 & Generic Tiered Race Synthesis

- **Decision 37: Compose Tier 2 Actions on Tier 1 Console Targeting/Transaction Primitives (`enterTargetingMode`, `pickLivingTargetAtPosition`, `collectTargetsInScope`, `runValidatedAction`), Replace `poolAction.kind` & `CAPABILITY_RULES` Scatter with Self-Contained Polymorphic Units, Enforce Two-Zone Magic Rule #22, and Wire Additive `power.effectUnits` (`src/systems/targeting_primitives.ts`, `src/systems/effects/action_transaction.ts`, `src/rulesets/dnd35e/combat/pool_actions/*`, `src/rulesets/dnd35e/modifiers/capability_units.ts`, `src/rulesets/dnd35e/magic/*`, `src/rulesets/dnd35e/families/tiered_race_synthesizer.ts`)**:
  - **Tier 1 Console Primitives First (Rule #16):** Extracted `enterTargetingMode`, `pickLivingTargetAtPosition`, and `collectTargetsInScope` into `src/systems/targeting_primitives.ts`, `runValidatedAction` into `src/systems/effects/action_transaction.ts`, and read-only `canConsumeResourcePool` into `src/core/ecs/ecs_lifecycle.ts` so Tier 2 pool, spell, psionic, and alt-magic resolvers compose directly on reusable Console primitives rather than duplicating targeting or transaction plumbing.
  - **Polymorphic `PoolActionUnit` & `CapabilityUnit` Registries (Rule #21):** Decomposed `pool_ability_resolver.ts` into `pool_action_descriptors.ts` (`POOL_ACTION_DESCRIPTORS` metadata) + exhaustive `POOL_ACTION_UNITS` (`pool_actions/{pool_action_unit.types,pool_units_combat,pool_units_buffs_healing,pool_units_subsystems,pool_action_registry}.ts`), and promoted `CAPABILITY_RULES` into self-contained `CAPABILITY_UNITS` (`modifiers/capability_units.ts`), fixing the `pact_magic.ts` `'ex' -> 'sp'` antimagic bug and eliminating scattered `poolAction.kind` and origin branches.
  - **Two-Zone Magic & Pool Rule #22 (`B5`, `B6`, `B10`):** Applied strict `Validate → Execute → Commit` via `runValidatedAction` across pool abilities (`B5`) and magic/psionics/wish pipelines (`B6`) while honoring official D&D 3.5e Zone 1 (pre-attempt failure/no-target spends 0 resources) vs. Zone 2 (committed roll/ASF/Law of Resistance failure consumes the attempt), replaced the hardcoded `trackId === 'monk'` Stunning Fist check with `DND35E_SCALING_POOL_KEY.StunningFistFullLevel` populated from `monk.json`, and synced `ledger_resource_pools.ts` (`B10`).
  - **Additive Psionics `effectUnits`, Alt-Magic Registries & Tier 2 Hygiene:** Wired optional `power.effectUnits` → `applyResolvedSpellEffectsToTarget` delegation in `psionics_resolver.ts` without modifying existing SRD power JSONs or allowlisted parity entries; introduced `PACT_AUGMENTATION_UNITS`, `SHADOW_MYSTERY_CATEGORY_UNITS`, and `TRUENAME_LEXICON_UNITS`; extracted `synthesizeRaceFromProgressionTier` / `resolveRaceDefaultStageTableId`, `FEAT_SLOT_POLICIES`, `classifyDnD35eItemRole`, and `resolveClassSpellAcquisitionMode`; and cleared the remaining post-M234 affliction `kind ===` checks via `resolveAfflictionBehaviorProfile`.

---
