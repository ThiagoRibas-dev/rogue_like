# Project Milestones: Rogue-like

This document outlines the high-level roadmap for the project, organizing our progression from a basic moving character to a fully modular, extensible roguelike with a robust engine.

## 🟢 Milestone 1: The Foundation

Establish the strict structural and architectural patterns that the rest of the game will rely on.

- [x] Initial Vite + ROT.js + TypeScript environment setup.
- [x] Basic ECS (Entity-Component-System) structure (`createEntity`, `addComponent`, queries).
- [x] Immutable GameState definition.
- [x] Data-Driven Tile Registry (decoupling rendering/logic from map arrays).
- [x] Player rendering and basic grid movement with collision against walls.
- [x] **Implement Seeded RNG wrapper (`src/core/rng.ts`).**
- [x] **Implement Keybinds configuration (`src/constants/keybinds.constants.ts`).**
- [x] **Implement a Message Log scaffold/stub (`src/systems/message.system.ts`).**

## 🟢 Milestone 2: Map Generation & Vision

Introduce procedural generation and line-of-sight to make the world feel like a true dungeon.

- [x] Integrate `ROT.Map.Digger` for procedural dungeon generation.
- [x] Implement Map wrappers to handle rooms and corridors.
- [x] Implement `ROT.FOV.PreciseShadowcasting` for Field of View.
- [x] Update Renderer to only draw explored/visible tiles.
- [x] Implement a **static centered** Camera/Viewport system.
- [x] Implement Stairs and multiple dungeon levels (Up, Down, Ground Floor).

## 🟢 Milestone 3: The Engine, Scheduling, & Extensible Actions

Transition from simple input-driven updates to a robust turn queue with a generalized, pluggable action system.

- [x] Implement `ROT.Scheduler.Speed` and the formal Game Loop.
- [x] **Formalize the Command (intent) -> Action (validation) -> Event (result) distinction.**
- [x] Design an Extensible Action System (actions are classes/functions that return intents).
- [x] Support Contextual 'Interact' Actions and Aimed/AoE actions.
- [x] **Implement an Entity Spatial Index (fast "what is at X,Y?" lookups).**
- [x] **Implement Debug/Cheat tools (reveal map, god mode, spawn entity).**

## 🟢 Milestone 4: Entities & Combat (MVP Baseline)

Bring the dungeon to life with interactive actors and the core combat loop.

- [x] Implement the Entity Registry (Data-driven spawning).
- [x] **Define basic Entity Stat schema (HP, attack, defense).**
- [x] **Implement Bump-to-Attack collision resolution.**
- [x] Implement the Combat System (Baseline Health only for MVP, attack stats, melee damage).
- [x] Implement a basic AI System (Wandering, Hunting).
- [x] Connect combat events to the Message Log UI.
- [x] Implement Monster Death.
- [x] **Implement Player Death state flag (halt game processing).**

## 🟢 Milestone 5: Items & Inventory (Complete)

- [x] Create a data-driven Item Registry (consumables, weapons, armor)
- [x] Add ItemComponent, InventoryComponent, EquipmentComponent
- [x] Add ground items and Pick Up / Drop mechanics
- [x] Add Consumable items with targeted effects (health potions, scrolls)
- [x] Implement "Bonus at Query Time" stat calculation for Equipment slots
- [x] Render inventory UI panel for interaction

## 🟢 Milestone 6: XP & Leveling (Complete)

Transform the mechanical systems into a cohesive game experience.

- [x] XP and Leveling System for the Player.
- [x] Fully wire the HTML HUD (Health bars, XP bars, stats) to the GameState.

## 🟢 Milestone 7: Persistence & Game Flow

Implement the full lifecycle of a play session.

- [x] Implement the Initial Page (Main Menu).
- [x] Implement starting a New Game / full Game Over screens.
- [x] Implement Saving/Loading (serializing the immutable `GameState` to `localStorage`).

---

# 🚀 Phase 2: Post-MVP Expansion

Features to be added once the core MVP loop is playable and balanced.

_(Note: Premium UI Polish is treated as a continuous concern and should be integrated into every milestone rather than being its own distinct phase.)_

## 🟢 Milestone 8: Status Effects & Abilities

Add temporary, duration-based modifiers to entities, and implement the `DamageArea` effect type already stubbed in `effects.system.ts`.

- [x] Define `StatusEffectComponent` and a declarative `StatusEffectDefinition` registry (effect ID, stat modifiers, duration, per-turn damage/heal, behavior flags like `stunned`/`confused`).
- [x] Add a `status-effect.system.ts` that ticks durations each turn, applies per-turn effects (e.g., poison damage), and removes expired effects.
- [x] Integrate status effects into `getEffectiveStats()` so active buffs/debuffs modify attack, defense, maxHp, and speed dynamically.
- [x] Implement concrete damage-over-time effects: **Poison** (HP loss per turn).
- [x] Implement concrete stat-modifier effects: **Haste** (speed buff), **Weakness** (attack debuff).
- [x] Implement concrete crowd-control effects: **Stun** (skip turn), **Confusion** (randomize movement direction).
- [x] Implement the `DamageArea` item effect type in `effects.system.ts` (currently stubbed), using the existing targeting/AoE infrastructure.
- [x] Create consumable items that apply status effects (e.g., Scroll of Confusion, Potion of Haste, Venom Dagger on-hit poison).
- [x] Render active status effects on the player in the HUD sidebar (icon/label + remaining duration).
- [x] Ensure status effects serialize/deserialize correctly with the M7 save system.

## 🟢 Milestone 9: Advanced AI & Factions

Refactor the monolithic `processAITurn` into composable behavior modules and introduce a faction system that governs who attacks whom.

- [x] Define a `FactionComponent` and a Faction Hostility Matrix (data-driven lookup: faction A vs. faction B → hostile / neutral / friendly).
- [x] Refactor bump-to-attack and AI targeting to consult the hostility matrix instead of assuming "all non-player entities are enemies."
- [x] Design a composable AI Behavior interface (e.g., `AIBehaviorFn: (state, entityId) => Intent | null`) and a priority-ordered behavior pipeline.
- [x] Extract the current hunt/wander logic from `ai.system.ts` into discrete behavior modules (`hunt.behavior.ts`, `wander.behavior.ts`).
- [x] Implement **Flee** behavior (disengage when HP falls below a configurable threshold).
- [x] Implement **Ranged Attack** behavior (maintain distance, prefer ranged items/abilities).
- [x] Implement **Spell-Casting** behavior (use status-effect abilities from M8 on targets).
- [x] Define data-driven AI Profiles that compose behaviors with parameters (aggro radius, flee threshold, preferred spell list) and assign them via the Entity Registry.
- [x] Add at least two new monster templates that showcase the new AI (e.g., a ranged archer, a mage that casts confusion).

## 🟢 Milestone 10: Deep Mechanics

Layer in identification mystery, resource pressure, and environmental hazards on top of the mature combat and AI systems.

- [x] Implement an **Identification System**: unidentified items display randomized placeholder names (e.g., "Murky Potion") until identified.
- [x] Randomize unidentified names per run using the seeded RNG so that the same item type gets a consistent placeholder within a single playthrough.
- [x] Add identification methods: **Scroll of Identify**, and **identify-on-use** (using a consumable reveals its true name for future pickups).
- [x] Implement a **Hunger/Satiation System**: `HungerComponent` with a satiation counter that decrements each turn.
- [x] Define hunger thresholds (Satiated → Normal → Hungry → Starving) with gameplay consequences (starving = HP loss per turn via status effect).
- [x] Add **Food items** to the Item Registry and Loot Tables.
- [x] Implement **Interactive Terrain: Doors** (closed doors block FOV/movement; Interact opens them; monsters can bash them).
- [x] Implement **Interactive Terrain: Traps** (hidden until stepped on or detected; trigger status effects like poison or teleportation).
- [x] Add **terrain movement cost modifiers** to the Tile Registry (e.g., shallow water = 2x movement cost via speed penalty).

## 🟢 Milestone 11: Modding & Extensibility (Data-Driven Engine)

Extract all hardcoded registries and tables into external data files, and build the loading/validation pipeline.

- [x] Design a **Campaign Manifest** JSON schema (campaign name, starting stats, floor generation parameters, which data files to load).
- [x] Extract the **Entity Registry** (monster/NPC prefabs) from TypeScript constants to loadable `.json` files.
- [x] Extract **Spawn Tables & Loot Tables** from TypeScript constants to `.json` files.
- [x] Extract **Item Registry & Effect Definitions** to `.json` files.
- [x] Extract **Status Effect Definitions** to `.json` files.
- [x] Extract **AI Profiles & Faction Hostility Matrix** to `.json` files.
- [x] Extract **Tile Registry & Terrain Properties** to `.json` files.
- [x] Implement a robust **Loader & Validation** pipeline that fetches, parses, and validates all data files at game start (with clear error messages for malformed data).
- [x] Add **Theme & Tileset** support: custom ASCII glyph mappings, color palettes, and message log templates selectable per campaign.
- [x] Implement a **Campaign Selection** screen on the Main Menu that lists available campaigns from loaded manifests.

## 🟢 Milestone 12: RTwP (Real-Time with Pause) Engine Toggle (Complete)

Re-use the pure systems architecture to support an optional real-time mode alongside the existing turn-based mode.

- [x] **Phase 1: Architectural Foundation**: Refactor Intent results to explicitly return `{ state, success }` to eliminate 0-energy inference, and decouple hardcoded terrain/trigger logic (doors, traps) into data-driven definitions.
- [x] Implement a **real-time game loop** using `requestAnimationFrame` that continuously advances entity turns based on elapsed time and speed.
- [x] Add a **Pause state** that freezes the real-time loop while allowing UI interaction (inventory, menus).
- [x] Implement **Command Queuing** so the player can issue orders while paused, which execute when unpaused.
- [x] Add an **Engine Mode Toggle** (turn-based vs. RTwP) accessible from settings or the Main Menu.
- [x] Add **UI controls** for RTwP: pause/unpause button, speed controls (1x, 2x, 4x), and visual indicators of the current mode.

## 🟢 Milestone 13: UI Architecture & UX Polish (Complete)

Overhaul the user interface to support robust UX models and dynamic layouts based on modern roguelike UI research.

- [x] Create a **3-column layout** instead of 2 to support more UI panels.
- [x] Expand the game to use the **browser's full viewport** instead of a constrained subset.
- [x] Migrate persistent inventory to a **Floating Semi-Modal Overlay** for better scalability.
- [x] Add a dedicated **Equipment panel** separate from the inventory.
- [x] Implement **View Controls** (Rotate 45° and 3D Tilt) to dynamically change the canvas perspective.
- [x] Implement **World-Space Feedback** (floating combat text, danger telegraphs, hit animations) to supplement the message log.
- [x] Build a **Tooltip / Inspect Architecture** (nested hover inspects for stats, status effects, and map entities) to explain rules in-context.
- [x] Implement **Accessibility as a Core System** (UI/Font scaling, contrast modes, disable animations).
- [x] Build an **Input Rebinding Menu** to customize keyboard controls.
- [x] Update the new game flow to include the campaign selection screen.

---

# 🚀 Phase 3: Deep Narrative & Advanced Systems

Transitioning from a flat simulation into a world with causal narrative depth, supported by highly scalable architecture.

## 🟢 Milestone 14: Stabilization & Polish

Ensure the foundation is rock-solid and balanced before introducing massive systemic complexity.

- [x] **Audit Combat Math**: Normalize HP, damage scaling, and status effect scaling to ensure mid-to-late game viability.
- [x] **RTwP Robustness**: Implement strict error boundaries and fallback states in the Real-Time loop to prevent silent soft-locks during complex interactions.
- [x] **UI Edge Cases**: Refine floating combat text, tooltips, and log grouping to gracefully handle dozens of simultaneous events (e.g., AoE explosions).

## 🟢 Milestone 15: Core Architecture (Commands & Tags)

Low-risk, high-reward refactoring to support combinatorial depth.

- [x] **The Command Pattern**: Define a formal `Action` interface (e.g., `execute(state, entityId): ActionResult`). Crucially, Actions must emit structured `Events` to form a unified event ledger.
- [x] **Migrate Intents**: Refactor `applyIntentWithCost` and the massive `switch` statement into discrete, self-contained Action objects (e.g., `WalkAction`, `AttackAction`).
- [x] **Tags Component**: Add a `TagsComponent` to entities and `AreaTags` to maps for semantic descriptors (e.g., `["undead", "fire_aligned"]`, `["forest", "surface"]`).
- [x] **Traits Component**: Add a `TraitsComponent` for mechanical modifiers (e.g., `Regeneration`, `Fragile`).
- [x] **System Integration**: Update `getEffectiveStats()` and AI behaviors to dynamically query Traits and Tags instead of hardcoded component checks.

## 🟢 Milestone 16: World Interconnectivity & Biomes (Complete)

Move away from a strict vertical dungeon descent into an interconnected "overworld" of distinct zones.

- [x] **Area Data Model**: Rename internal concepts of "Floor" and "Level" to "Area" or "Zone" within the `GameState`.
- [x] **Biome Generators**: Update Map Generation to select `ROT.Map` algorithms dynamically based on Area tags (e.g., `Cellular` for wild/forests, `BSP` for urban/villages).
- [x] **Contextual Spawns**: Modify `spawnWeights` to filter the global entity/item pools by the Area's semantic tags.
- [x] **Lateral Transitions**: Add `EdgeTransitionComponent` and `PortalComponent` to handle walking off the map or entering buildings.
- [x] **Entity Migration**: Extend the existing stair-transition `migratingEntities` logic to seamlessly move the player's party through these new lateral portals.
- [x] **Static Hubs**: Add support for parsing purely static map definitions (e.g., a hand-crafted starting tavern) that seamlessly connect to procedural zones.

## 🟢 Milestone 17: Persistent Entities & Relationships (Complete)

The missing prerequisite for procedural narrative: entities that exist and act outside the player's immediate vicinity.

- [x] **Global Persistence**: Extract unique/named NPCs into a global `PersistentEntities` map on `GameState` that survives regardless of the active floor.
- [x] **Sleep/Wake Pipeline**: Build logic that syncs persistent NPCs into the active ECS arrays when the player enters their Area, and packages them back out when the player leaves.
- [x] **Memory Component**: Allow NPCs to track a history of interactions, grudges, and faction alignments.
- [x] **Faction Standing UI**: Build a player-facing interface to track reputation and standing with various global factions.

## 🟢 Milestone 18: Component-Driven Combat Pipeline (Complete)

**Goal:** Transition combat resolution from a monolithic intent handler to a true ECS pipeline, setting the stage for AoE, DoTs, and environmental hazards.

- [x] **Damage Components:** Introduce `DamageComponent` to represent incoming damage events.
- [x] **Damage System:** Build `damage.system.ts` to process `DamageComponents`, reducing HP, applying on-hit effects, and emitting floating text.
- [x] **Death System:** Build `death.system.ts` to handle entities that reach 0 HP (XP distribution, drops, removal) independently of what killed them.
- [x] **Refactor Combat Logic:** Update `processMeleeAttackIntent` to simply calculate initial attack vs defense and attach a `DamageComponent`, delegating the rest to the pipeline.

## 🟢 Milestone 19: The Social Layer (Complete)

**Goal:** Introduce dialogue, quests, and rich interaction menus.

- [x] **Conversation UI**: Build an interactive, branching dialogue modal for speaking with friendly or neutral NPCs.
- [x] **Memory-Driven Dialogue**: Connect the dialogue system to the `MemoryComponent`, allowing NPCs to alter their responses based on past interactions, faction standing, or grudges.
- [x] **Declarative Quests**: Implement logic for friendly NPCs to assign missions (e.g., retrieve item, slay monster) directly to the player using JSON-defined quests.
- [x] **Quest Journal UI**: Build a dedicated interface panel for the player to track active, failed, and completed quests.
- [x] **In-Context Wiki / Encyclopedia**: Implement nested hover-to-explain tooltips for highlighted keywords (Entities, Items, Status Effects) directly within the dialogue and quest UIs.
- [x] **Procedural Quests**: Implement a dynamic quest generator that builds randomized missions at runtime from JSON templates (e.g., bounties), storing them in the GameState.
- [x] **Quest OR-Gates:** Extend `QuestSchema` with `logicalOperator: 'AND' | 'OR'` to allow quests to be completed by fulfilling any single objective in an array.
- [x] **Dialogue Data Router:** Extend the Zod schemas in `campaign.types.ts` to support `DialogueCondition` and `DialogueEffect` discriminated unions.
- [x] **Dynamic Intent Pipeline:** Update `intent.system.ts` to catch a new `InteractIntent`, read the target's `DialogueComponent`, evaluate conditions against the `GameState`, and trigger standard UI routing or effects.
- [x] **Dynamic Hostility (Attitudes):** Replace hardcoded hostility checks in `ai.system.ts` with an `AttitudeComponent` that can change dynamically based on actions, enabling foes to become neutral or friendly.

## 🟢 Milestone 20: The Adversarial Layer (Schemes & Investigation) (Complete)

Introduce systemic villains that act against the player, pairing the background simulation tightly with the investigation UI.

- [x] **Scheme & Mission Data**: Define the JSON schemas for Villain Schemes, intermediary Agreements, and Missions.
- [x] **Unique Token Pools**: Implement the "Bag/Deck" pattern to enforce global spawning limits so unique villains or key items cannot be duplicated.
- [x] **Scheme Simulator**: Build the background system that hooks directly into the `ROT.Scheduler.Speed` (decoupled from player input) to advance villain goals and dispatch missions across Areas.
- [x] **Clue Generation**: Mechanically drop physical evidence or generate witness memories whenever a mission executes (emitting structured `ClueEvents`).
- [x] **Investigation Board UI**: Build a "conspiracy board" UI engineered as a filtered view of the global _Event Ledger_, allowing the player to naturally review discovered clues and expose active schemes.

---

# 🚀 Phase 4: Campaign Creator & Modular Tooling (Refined)

Features to allow building, testing, and sharing campaigns using structured JSON data and custom map configurations.

## 🟢 Milestone 21: Editor Foundation & Database Forms (Complete)

**Goal:** Create the basic workspace shell, modular form templates, and simple string/number fields for JSON data editing, with direct local workspace interaction.

- [x] **Developer Workspace Toggle & Routing**
  - Add a "Dev Tools" action button on the Main Menu screen.
  - Setup screen switching between the main game state and the editor workspace state in [src/main.ts](src/main.ts) and [src/core/game-loop.ts](src/core/game-loop.ts).
  - Ensure entering the editor halts active schedulers, hides the main game canvas, and opens the editor layout.
- [x] **Top-Level Editor Workspace & Dependency Graph Guard**
  - Create a dedicated [src/editor/](src/editor/) directory at the top of the dependency graph (peer to `main.ts`).
  - Implement the controller logic in [src/editor/campaign_editor.ts](src/editor/campaign_editor.ts) and loading service in [src/editor/workspace_file_service.ts](src/editor/workspace_file_service.ts) using the browser's `showDirectoryPicker()` API.
  - Keep [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts) as a pure rendering/view module that only imports downward (from `types`, `constants`, `utils`) and communicates with the editor controller via upward event/command dispatching.
- [x] **Dual Import/Export Fallback**
  - Integrate a fallback drag-and-drop `.zip` reader/writer in [src/editor/workspace_file_service.ts](src/editor/workspace_file_service.ts) for browsers that do not support directory pickers.
  - Allow compiling all edited registries into a single ZIP archive for distribution.
- [x] **⭐ Undo/Redo + Change History (JSON Patch)**
  - Implement an editor command stack in [src/editor/campaign_editor.ts](src/editor/campaign_editor.ts) over the in-memory campaign document using **JSON Patch (RFC 6902) deltas** rather than full-state snapshots, so history is cheap and memory-stable.
  - Bind `Ctrl+Z` / `Ctrl+Shift+Z` to undo/redo changes in forms.
  - _RNG Note:_ This stack tracks editor changes only. We document that gameplay turn-rewinds require RNG checkpointing due to state-counter dependencies in [src/core/rng.ts](src/core/rng.ts).
- [x] **⭐ Fast Iteration & "Round-Trip" Goal**
  - Establish a fast-path re-injection of the in-memory doc to the campaign loader [src/core/loader.ts](src/core/loader.ts) to avoid full page reload on playtest.
  - Track iteration speeds in the developer toolbar.
- [x] **Scaffolding Selector (New Campaign Wizard)**
  - Create a startup editor wizard screen in [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts).
  - **Clone Template Option:** Clone the existing `default` campaign templates as a starting point.
  - **Blank Slate Option:** Initialize empty arrays and raw baseline files for an adventure built from scratch.
  - **Example Campaign:** Ship a small, annotated reference campaign to teach designers how templates connect.
- [x] **Modular DOM Database Editor Components**
  - Design a modular CSS layout in [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts): Left sidebar list and Right editing pane.
  - Build granular, reusable DOM field elements in Vanilla TS: `StringField`, `NumberField`, `ColorPickerField`, `ListField`, and `NestedRecordField`.
  - **⭐ Zod-Driven Form Generation:** Refactor the editor renderer to recursively parse Zod schema definitions (`ZodObject`, `ZodOptional`, `ZodArray`, etc.) so that all possible fields are presented to the user, even on newly created empty objects.
  - **⭐ `ReferenceField` / Autocomplete Pickers:** Fields referencing IDs (e.g. entities to factions, items to effects) render as searchable dropdowns rather than raw text to prevent link errors, reading live tables in [src/types/campaign.types.ts](src/types/campaign.types.ts).
- [x] **Zod Schema Compiler & Link Auditor**
  - Hook Zod's `safeParse` to validate fields on input change, showing validation errors inline based on Zod types in [src/types/campaign.types.ts](src/types/campaign.types.ts).
  - Implement a **Campaign Auditor** utility in [src/editor/campaign_editor.ts](src/editor/campaign_editor.ts) to audit cross-registry links.
  - Display error counts in the dev toolbar; block Playtest and Export when unresolved Zod errors exist.
- [x] **Live Playtest Mode**
  - Add a "Play Test" button that serializes the campaign, injects it into memory in [src/core/loader.ts](src/core/loader.ts), clears active save files in [src/core/save.ts](src/core/save.ts), and runs the game.
  - **⭐ "Return to Editor" Re-entry:** Preserve the editor document state across playtest detours in [src/main.ts](src/main.ts) so authors return to the exact object they were editing.

## 🟢 Milestone 22: The Trigger System (Events → Conditions → Consequences) ⭐ KEYSTONE

Promote scattered condition/action primitives into a single, unified, event-reactive trigger engine.

- [x] **Generalize the Event Surface**
  - Audit and expand the existing `GameEventType` enum and event ledger in [src/types/events.types.ts](src/types/events.types.ts); ensure all state changes publish uniformly in [src/core/game-loop.ts](src/core/game-loop.ts).
- [x] **Declarative Trigger Schema**
  - Define Zod `TriggerDefinition` `{ id, event, conditions[], consequences[] }` serializable to JSON in [src/types/trigger.types.ts](src/types/trigger.types.ts).
  - **Conditions:** Composable predicates (e.g., `entityHasTag`, `factionStandingBetween`, `hasMemoryFact`).
  - **Consequences:** Extensible effect types (e.g., `modify_standing`, `complete_quest`, `spawn_entity`, `emit_clue`).
- [x] **Trigger Routing via Buckets**
  - Refactor [src/systems/trigger.system.ts](src/systems/trigger.system.ts) to index triggers by event type (`event → triggers`) on campaign load for fast O(1) matching during game ticks, replacing old local checks.
- [x] **Authoring UI: The Trigger Card Builder**
  - Create the trigger-card composer interface in [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts) of `WHEN [event] IF [conditions...] THEN [consequences...]` using reference dropdowns.
- [x] **⭐ Power-User Scripting Hatch**
  - **Phase A:** Ship declarative core triggers first.
  - **Phase B:** Add a sandboxed `run_script` consequence in [src/systems/trigger.system.ts](src/systems/trigger.system.ts) that evaluates event/state context as a pure function and returns new declarative consequences (maintaining determinism and serialization).
- [x] **⭐ De-risked Trigger Migration Loop**
  - **Phase 1 Clue Migration:** Port clue drops inside [src/systems/investigation.system.ts](src/systems/investigation.system.ts) to triggers first to test the engine with low blast radius.
  - **Phase 2 Validator Helper:** Implement a basic headless state-diffing runner in `src/editor/campaign_validator.ts` early to assert the default campaign generates identical gameplay logs before and after refactoring.
  - **Phase 3 Narrative Migrations:** Port heavy NPC dialogues and quest events to triggers once diff-testing passes.

## 🟢 Milestone 23: Narrative Architect (Dialogue, Quests & Flow)

Construct narrative structures and test conditional triggers in-editor on top of the Trigger System.

- [x] **Conversation Editor (Tree-First, Scope-Protected)**
  - Build a folder-style nested branching list dialogue editor in [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts), modifying dialogue schemas in [src/types/dialogue.types.ts](src/types/dialogue.types.ts).
- [x] **Dialogue Triggers**
  - Refactor options in [src/rendering/ui/dialogue.ui.ts](src/rendering/ui/dialogue.ui.ts) to gate choices and trigger node consequences directly using the Milestone 22 condition/consequence pickers, removing legacy action structures.
- [x] **Quest Sequence Designer**
  - Drag-and-drop quest stages, configuring objective parameters and journal logs mapped to schemas in [src/types/quests.types.ts](src/types/quests.types.ts).
- [x] **Quest-Trigger Integration**
  - Update quest state tracking in [src/systems/quest.system.ts](src/systems/quest.system.ts) so quest stage changes publish events; triggers can easily hook into them (e.g. spawning a boss when quest stage reaches X).
- [x] **Emergent Dialogue Gating Simulator (State Injector)**
  - Integrate an editor sidebar panel in [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts) to mock player memory fact logs and standings from `MemoryComponent` in [src/types/components.types.ts](src/types/components.types.ts), highlighting visible dialogue branches.

## 🟢 Milestone 24: World & Area Builder (Complete)

Provide visual environment design and portal networking.

- [x] **Visual Grid Painter**
  - Setup a tile painter canvas in [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts) utilizing `ROT.Display` or custom Canvas elements, painting tiles mapped to [src/types/game-state.types.ts](src/types/game-state.types.ts) (`Tile` and `GameMap`) and properties in [src/types/campaign.types.ts](src/types/campaign.types.ts) (`TileDefinitionSchema`).
  - Integrate undo/redo command stack patches with paint brush actions.
- [x] **Dynamic Spawner & Portal Markers**
  - Paint procedural spawner nodes and configure portal connections in [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts), mapping them to `PortalComponent` in [src/types/components.types.ts](src/types/components.types.ts).
  - Modify [src/systems/map.system.ts](src/systems/map.system.ts) to parse dynamic spawners on level load/wakeup.
- [x] **Area Graph Editor**
  - A link node layout of `areas.json` in [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts) showing overworld topology and transition connectivity based on `areas` structures in [src/types/campaign.types.ts](src/types/campaign.types.ts).
- [x] **Live Generator Sandbox**
  - Real-time preview of cellular/digger parameters inside [src/rendering/editor_ui.ts](src/rendering/editor_ui.ts) by invoking [src/map/generator.ts](src/map/generator.ts) with seed rerolling and exit pathfinding reachability checks.

## 🟢 Milestone 25: Simulation Lab & Campaign Validator

Real-time simulation testing and campaign-wide sanity check validations.

- [x] **⭐ Campaign Smoke-Test / Validator**
  - Build out the final automated asynchronous checker in [src/editor/campaign_validator.ts](src/editor/campaign_validator.ts): starting area reachability, complete path graph solvability, quest parameter sanity, and trigger loop/recursion traps. Block exports on major validation failures and show a loading state in the UI.
- [x] **Observability Overlays**
  - Connect debug logs and trigger tracer panels in [src/rendering/ui/debug.ui.ts](src/rendering/ui/debug.ui.ts) to visualize events and system state. Required to effectively debug upcoming simulations.
- [x] **Emergent AI Arena**
  - Spawn selected actor templates in a headless sandbox environment. Extract and reuse existing engine logic by stepping through [src/systems/ai.system.ts](src/systems/ai.system.ts) and [src/systems/damage.system.ts](src/systems/damage.system.ts) to output clean text logs for debugging AI math and behaviors without duplicating game logic.
- [x] **Scheme Acceleration Simulator**
  - Run background mastermind villain schemes in [src/systems/scheme.system.ts](src/systems/scheme.system.ts) in a fast-forward loop, verifying clue compilation on the Investigation Board UI in [src/rendering/ui/investigation.ui.ts](src/rendering/ui/investigation.ui.ts).

## 🟢 Milestone 26: Visual Editor Enhancements (Drag-and-Drop & Previews)

Enhance the Developer Tools to feel like a modern visual game engine rather than just a smart forms editor.

- [x] **Targeted DOM Updates (Cursor Loss Fix):** Refactor the editor controller and renderer to use differential updates instead of full-tree re-renders on keystrokes, which is a strict prerequisite for drag-and-drop.
- [x] **Sidebar Search & Filtering:** Add a search bar to the middle pane to easily locate specific entities or items in massive campaigns.
- [x] **Unsaved Changes Protection:** Add a `beforeunload` event listener to warn users of unsaved changes before closing the tab.
- [x] **Dialogue Tree Editor:** Built a specialized nested-list editor for dialogue nodes and options instead of using the generic JSON form.
- [x] **World Area Graph:** Built a topology node-link graph view to visualize Area portal connections.
- [x] **Faction Matrix Data-Grid:** Replace the generic nested Zod object form for faction hostility with a 2D interactive grid UI.
- [x] **Visual Glyph & Color Previews:** Update the editor panel to render the literal ASCII glyph in its defined color when editing entities and tiles.
- [x] **Drag-and-Drop Form Elements:** Upgrade the Zod-driven arrays and lists in `src/rendering/ui/zod_form_renderer.ts` to support drag-and-drop reordering.
- [x] **Drag-and-Drop Linking:** Implement dragging an Item from the sidebar into a Monster's loot table.
- [x] **Live Map Previews:** Add an inset Canvas view when editing an Area or Map Template to instantly visualize what the procedural generation parameters or static map layout will look like.

## 🟢 Milestone 27: Engine Data Structures & Render Optimizations

Transition the ECS internal data structures from arrays to constant-time dictionaries and optimize the per-frame render loop.

- [x] **O(1) Component Access:** Refactor `GameState.components` from `ReadonlyArray<Component>` to an `O(1)` dictionary `Readonly<Record<string, Component>>` keyed by `ComponentType`.
- [x] **Array Loop Elimination:** Remove expensive `.filter` and `.find` operations across the codebase by adopting the new `getComponent`, `addComponent`, and `removeComponent` architecture.
- [x] **FOV Caching:** Decouple FOV `PreciseShadowcasting` math from the active render loop. Recompute FOV only when a new `fovNeedsUpdate` flag is tripped by a system (like moving or opening a door).
- [x] **O(1) Spatial Rendering:** Eliminate the global `queryEntities` rendering loop. Instead, iterate exactly over the camera viewport bounds, retrieving standing entities via `state.spatialIndex` to ensure the render layer scales perfectly regardless of the total number of entities in the dungeon.

## 🟢 Milestone 28: Campaign Packaging & Standalone Distribution

Implement packaging structure and install operations for modular campaigns.

- [x] **Campaign Manifest & Versioning**
  - Edit metadata block (name, version, author, description, tags) and enforce strict schema versioning checks in [src/core/loader.ts](src/core/loader.ts).
- [x] **IndexedDB Workspace Storage**
  - Migrate the Campaign Editor's active workspaces to use IndexedDB, entirely replacing the experimental File System Access API (`showDirectoryPicker`). This ensures the editor works seamlessly on all modern browsers. Maintain "Export/Import ZIP" for sharing campaigns.
- [x] **⭐ Standalone Baked Campaigns (No Load Order)**
  - Implement package cloning in [src/editor/campaign_editor.ts](src/editor/campaign_editor.ts) to duplicate all asset dependencies directly on campaign creation, making campaigns completely self-contained.
- [x] **One-Click Install / Import**
  - Add an "Install Campaign" (.zip) drag-and-drop or file picker to the main menu.
  - Use `JSZip` to extract the uploaded JSON files in-memory, validate them against our Zod schemas, and persist the extracted campaign object directly into a new IndexedDB `installed_campaigns` store.
- [x] **The Hybrid Campaign Loader**
  - Refactor `loadCampaignRegistry()` in [src/core/loader.ts](src/core/loader.ts) to query both the hardcoded `public/` directory AND the IndexedDB `installed_campaigns` store, merging them into a single list for the Campaign Select UI.
  - Refactor `loadCampaign(id)` to attempt loading the requested ID from IndexedDB first. If not found, gracefully fall back to the `public/` folder `fetch()`. This completely removes the need for manual file transfers or backend servers.

---

# 🚀 Phase 5: Interaction Combinatorics & Roguelike Depth

**Goal:** Close the classic roguelike interaction-depth gap by adding more verbs, more target surfaces, and persistent world-state modifications — without hardcoding item-specific special cases. This phase should produce the “70% NetHack/Qud feel” through tag-based combinatorics, strong observability, and designer-authorable reactions.

## 🟢 Milestone 29: Unified Apply Intent & Verb Vocabulary ⭐ KEYSTONE

Unify bespoke item-use, terrain interaction, and aimed interaction plumbing behind one canonical verb/tool/target pipeline.

- [x] Define `ApplyIntent` in `src/types/intents/interaction.intents.ts` with `actorId`, `verb`, optional `toolEntityId`, and a target union covering self, entity, item, and tile targets.
- [x] Add `IntentType.Apply` to `src/types/intents/intent.enum.ts` and route it through `src/actions/action.registry.ts` without adding a new monolithic switch/router to the core game loop.
- [x] Keep existing `UseItemIntent`, `InteractIntent`, and targeting flows as temporary compatibility wrappers/adapters in `src/core/game-loop.ts` until migration is complete.
- [x] Define an initial deterministic verb set in a new constants file (e.g., `src/constants/verbs.constants.ts`): `apply`, `throw`, `kick`, `open`, `close`, `lock`, `unlock`, `dip`, `zap`, `ignite`, `read`, and `eat`.
- [x] Emit structured `ApplyResolvedEvent` and `ApplyFailedEvent` in `src/types/events.types.ts` so interactions are visible to the event ledger, triggers, debugging, and editor tests.
- [x] Ensure all Apply outcomes return explicit `{ state, success }` and deterministic energy costs to `src/core/game-loop.ts`, preserving RTwP compatibility.

## 🟢 Milestone 30: Reaction System 2.0 — Verb + Source/Target Matchers

Upgrade the existing tag-based reaction system into the primary combinatorial interaction engine.

- [x] Extend `ReactionDefinitionSchema` in `src/types/campaign.types.ts` with `verb`, `sourceMatcher`, `targetMatcher`, optional `contextMatcher`, `priority`, and declarative `consequences`.
- [x] Update `src/systems/reaction.system.ts` to allow matchers to check tags, traits (`src/types/components.types.ts`), item categories, tile tags, field types, and faction/memory context.
- [x] Validate all tag references in `ReactionDefinitionSchema` against the campaign `tagRegistry` at load time in `src/core/loader.ts`.
- [x] Implement deterministic tie-breaking in `processReactions()`: higher priority first, then stable ID ordering.
- [x] Add explicit ambiguity handling for conflicting reactions, including editor warnings in `src/editor/campaign_validator.ts` for same-priority overlaps.
- [x] Emit `ReactionResolvedEvent { reactionId, verb, sourceId, target, whyMatched }` from `src/systems/reaction.system.ts` for observability.
- [x] Add a Reaction Trace panel to `src/rendering/ui/debug.ui.ts` and the Simulation Lab so designers can see exactly why a reaction did or did not fire.
- [x] Migrate existing legacy reactions in `public/campaigns/default/data/` to the new schema.
- [x] **Migrate legacy `UseItemIntent` and `InteractIntent` entirely over to the `ApplyIntent` pipeline, removing the old wrappers from `action.registry.ts`.**
- [x] **Environmental Tile-Based Reactions:** Extend `ReactionTargetMatcherSchema` to accept `targetType: 'tile'` and update `reaction.system.ts` to fetch and react against tile definition tags from `tiles.json`.

## 🟢 Milestone 31: Throwing, Projectiles & On-Impact Consequences

Implement the highest-ROI roguelike verb: throwing items and resolving their impact through the targeting/reaction pipeline.

- [x] Implement `throw` as an Apply verb reusing the existing targeting crosshair and line-trace infrastructure from `src/actions/targeting.actions.ts`.
- [x] Add deterministic projectile resolution in a new `src/systems/projectile.system.ts` or within the targeting system: range, blocked tiles, hit entities, miss scatter, item weight, and stack quantity handling.
- [x] Support on-impact consequences through `src/systems/reaction.system.ts`: shatter, explode, spill field, apply status, create noise, break item, or land on the floor.
- [x] Add core throwable content to the JSON registries: rocks, throwing knives, throwable potions, bombs/flasks, and nets.
- [x] Allow selected AI profiles (`src/ai/`) to throw items when they have line of sight and appropriate inventory/tools.
- [x] Render projectile travel and impact with floating text / transient visual effects in `src/rendering/renderer.ts`.
- [x] Add validator tests in `src/editor/campaign_validator.ts` ensuring thrown unique/key items cannot be silently destroyed unless explicitly allowed.

## 🟢 Milestone 32: Containers, Locks & Forceful Access Problems (Complete)

Turn doors, chests, and storage objects into procedural tactical/loot/access challenges.

- [x] Add `ContainerComponent` or extend `InventoryComponent` semantics in `src/types/components.types.ts` so chest entities can hold item entity IDs safely.
- [x] Add `LockComponent { difficulty, keyTag?, locked, jammed?, breakable? }` to `src/types/components.types.ts` for doors, chests, cages, and special containers.
- [x] Implement `open`, `close`, `lock`, `unlock`, and `kick` as Apply verbs resolved by reactions and the existing `InteractableComponent`.
- [x] Add lockpick/key workflows using tag matching (`src/systems/reaction.system.ts`) rather than specific item IDs.
- [x] Support force-open attempts with noise emission, break chance, tool damage, and possible faction/reputation consequences.
- [x] Support trap-on-open behavior via the existing Trigger System (`src/systems/trigger.system.ts`) instead of bespoke chest logic.
- [x] Build a container UI panel in `src/rendering/ui/container.ui.ts` for viewing/taking items from opened containers.
- [x] Add editor support in `src/rendering/editor_ui.ts` for container inventory, lock difficulty, key tags, and trap-trigger references.
- [x] Extend the Campaign Validator (`src/editor/campaign_validator.ts`) to flag critical quest items placed behind inaccessible locks.
- [x] **Static Chest Inventories:** Update `map.system.ts` to allow the `placedEntities` array in `areas.json` to define an optional `inventory` array, overriding random loot generation for specific quest/boss chests.

## 🟢 Milestone 33: Fields & Lightweight Substance Simulation (Complete)

Represent persistent environmental effects as entities rather than building a full fluid simulation.

- [x] Define `FieldComponent { fieldType, intensity, duration, spreadRuleId }` in `src/types/components.types.ts` and a data-driven `FieldDefinitionSchema` in `src/types/campaign.types.ts`.
- [x] Build `src/systems/field.system.ts` to tick duration, decay intensity, process deterministic spread, and apply effects to occupants.
- [x] Ship an initial field set in the default campaign data: `fire`, `smoke`, and `poison_gas`.
- [x] Integrate fields with FOV (`src/map/fov.ts`), movement (`src/systems/movement.system.ts`), damage (`src/systems/damage.system.ts`), status effects, and `src/rendering/renderer.ts`.
- [x] Allow reactions between fields, items, and terrain via `src/systems/reaction.system.ts`: fire ignites flammable tags, smoke blocks sight, poison gas applies poison, water extinguishes fire.
- [x] Ensure fields serialize correctly across saves, area sleep/wake (`src/core/save.ts`), and inactive area storage.
- [x] Add debug overlay rendering in `src/rendering/ui/debug.ui.ts` for field type, intensity, duration, and spread decisions.

## 🟢 Milestone 34: Dip/Coat, Wands/Zaps, Fountains & Altars

Add the first compact content pack that proves the unified Apply + Reaction architecture creates combinatorial depth.

- [x] Implement `dip` reactions in `src/systems/reaction.system.ts` for item-to-item and item-to-terrain interactions.
- [x] Support temporary item coatings such as poisoned blades or coated arrows with finite on-hit charges, updating `getEffectiveStats` or weapon hit resolution.
- [x] Implement `zap` delivery modes for wands in targeting logic: beam, bolt, cone, and simple bounce/reflection where tractable.
- [x] Add terrain-as-content entities: fountains, altars, shrines, and sacrificial surfaces utilizing `InteractableComponent` + semantic tags.
- [x] Create reaction examples in `public/campaigns/default/data/reactions.json`: dip weapon in poison, dip item in fountain, ignite oil/fire tags, sacrifice corpse at altar, zap wand at entity/tile.
- [x] Add campaign data examples and editor presets in `src/rendering/editor_ui.ts` so designers can clone working interaction templates.
- [x] Surface all hidden consequences through messages (`src/systems/message.system.ts`), clues, tooltips, or Reaction Trace entries.

## 🟢 Milestone 35: Action Discovery, Verb Menu & Interaction UX

Make the expanded interaction vocabulary discoverable instead of requiring players to memorize every verb.

- [x] Add a “smart apply” default action in input handling that chooses the highest-confidence valid verb while still allowing manual override.
- [x] Use a dry-run validation path in `src/actions/action.registry.ts` to show why an action is valid or invalid without mutating the `GameState`.
- [x] Add tooltip explanations in `src/rendering/ui/tooltip.ui.ts` for tool tags, target tags, reaction previews, lock difficulty, and field hazards.
- [x] Extend key rebinding in `src/constants/keybinds.constants.ts` for new verbs and preserve accessibility settings.
- [x] Add a tutorial/example campaign segment demonstrating throw, unlock, kick, dip, zap, and field reactions.
- [x] Add tracking of the player's overall investigation progress directly to `InvestigationKnowledge`.
- [x] Create an `InvestigationStalledEvent` that emits when the player hasn't uncovered any scheme clue for `500` turns.
- [x] Ensure the existing Trigger System can intercept this event and author a fallback consequence (like spawning a frightened witness).

## 🟢 Milestone 35.5: Sprite Rendering Engine (Complete)

Introduce graphical tile support as a drop-in alternative to the traditional ASCII rendering.

- [x] **Tile-based Layout Backend**: Refactor the display factory (`src/rendering/display.ts`) to initialize `ROT.Display` with a `layout: 'tile'` backend when a campaign theme includes `spriteSheets`.
- [x] **Dynamic Atlas Composition**: Build an async sprite loader that combines multiple spritesheets into a single `<canvas>` atlas at runtime, calculating offset coordinates for seamless multi-spritesheet support.
- [x] **Multi-Tile Stacking**: Implement `drawCell` logic to layer multiple sprites per tile (e.g., drawing a monster over an item over a floor tile) to preserve ECS spatial integrity visually.
- [x] **Fog-of-War Visuals**: Add a dedicated overlay `<canvas>` for rendering transparent shadows over out-of-sight tiles in sprite mode, ensuring lighting works cleanly on graphical tiles.
- [x] **Editor Integration**: Update the Campaign Editor's static Map Painter and dynamic Generator Sandbox to seamlessly preview sprite layouts when the campaign is configured for it.
- [x] **Strict Typings & Fallbacks**: Provide full fallback to ASCII mode if sprites fail to load, and ensure strict `undefined` object/array checking across rendering methods.

---

# 🚀 Phase 6: Encounter Director & Tactical Procedural Generation

**Goal:** Replace flat spawn-table population with an algorithmic “Game Master” that spends area budgets across tactical axes: objective, advantages, hazards, and chaos. This phase turns procedural rooms into authored-feeling combat puzzles.

## 🟢 Milestone 36: Area Budgets, Spawn Roles & Director Schemas (Complete) ⭐ KEYSTONE

Add the data model the Encounter Director needs to reason about difficulty and encounter composition.

- [x] Extend `AreaDefinitionSchema` with `crBudget`, `encounterProfileId`, optional `directorTags`, and budget scaling by depth/difficulty.
- [x] Extend entity templates with `crCost`, role tags, encounter tags, and optional director hints.
- [x] Define spawn pools that filter by area tags, biome tags, faction tags, role tags, and global token-pool availability.
- [x] Define data for encounter ingredients: objectives/proteins, optimizers/appetizers, hazards/sides, chaos/desserts.
- [x] Add dynamic trait/template costs, such as `elite`, `volatile`, `fiendish`, `armored`, or `cowardly`.
- [x] Validate all costs and role tags in the Campaign Validator.
- [x] Add editor fields and tooltips for budgets, role tags, spawn pools, and dynamic templates.

## 🟢 Milestone 37: Encounter Director Core — Protein/Appetizer/Sides/Dessert

Implement the budget-spending algorithm inside area/room population.

- [x] Hook the Encounter Director into `src/map/generator.ts` after terrain generation and before final entity placement.
- [x] Split encounter budget across tactical axes: main objective, player advantages, environmental hazards, and chaotic disruptors.
- [x] Generate an explicit Director Receipt recording budget inputs, selected ingredients, rejected candidates, and final cost.
- [x] Support both room-local encounters and area-wide encounter plans.
- [x] Allow static areas to opt out or to use hand-authored director markers.
- [x] Preserve strict seed determinism for all selection and placement decisions.

## 🟢 Milestone 38: Dynamic Templates, Sub-Biomes & Token Pools

Make procedural generation adaptive without losing designer control.

- [x] Implement dynamic trait/template application as budget padding for under-cost encounters.
- [x] Add sub-biome generation: rooms can acquire tags such as `spider_nest`, `corrupted`, `flooded`, `burned`, or `shrine_vault`.
- [x] Filter enemy, item, field, and hazard candidates by combined area + sub-biome tags.
- [x] Integrate existing token-pool/bag rules so uniques, elites, and extinctable populations obey global limits.
- [x] Support contextual loot generation based on encounter tags and defeated actors (death system drops + appetizer axis).
- [x] Add optional "bones-like" persistent remains/content hooks for future dead-adventurer or previous-run artifacts.
- [x] Add regression tests proving unique actors/items cannot be duplicated by the Director.
- [x] Procedural Portal & Glyph Auto-Placement (Flat-Level Transitions)
  - Allow `"direction": "portal"` inside procedural connections.
  - Add optional `portalTemplateId` and `placementSide` (`"top"`, `"bottom"`, `"left"`, `"right"`, `"any"`) to `AreaConnectionSchema`.
  - During map generation, dynamically select a wall tile matching `placementSide`, spawn `portalTemplateId`, and attach a `PortalComponent`.

## 🟢 Milestone 39: Encounter Director Sandbox & Validation UI (Complete)

Give designers a window into the Director before relying on it in real campaigns.

- [x] Add an Encounter Director preview panel to the editor's Simulation Lab.
- [x] Let designers select an area, seed, budget, and encounter profile, then reroll deterministic previews.
- [x] Render the generated map, placed actors, hazards, fields, portals, loot, and objectives.
- [x] Show the Director Receipt with "why chosen" and "why rejected" explanations.
- [x] Integrate AI Arena simulations against generated encounters and summarize survival, damage, and turn-count telemetry.
- [x] Add validator checks for overspent budgets, empty candidate pools, unreachable objectives, unavoidable lethal hazards, and impossible exits.
- [x] Block export on fatal Director configuration errors.

## 🟢 Milestone 40: Macro/Micro Integration — Schemes Mutate Encounters (Complete)

Let the existing Scheme Simulator influence future area generation and encounter composition.

- [x] Allow schemes to mutate area tags, sub-biome probabilities, encounter profiles, or budget modifiers.
- [x] Let villain agreements reserve encounter slots/tokens for minions, lieutenants, clues, or ritual objectives.
- [x] Surface scheme-driven area changes through investigation clues, rumors, map annotations, or faction dialogue.
- [x] Ensure inactive/generated areas reconcile scheme mutations safely during sleep/wake and reload.
- [x] Extend the Scheme Acceleration Simulator to display how schemes change encounter generation over time.
- [x] Add fail-graceful behavior when a scheme references an exhausted token pool or an unavailable area.

## 🟢 Milestone 41: Tactical Content Pass — First Directed Biomes

Prove the Director with a compact but high-quality content set.

- [x] Build at least four directed encounter families: orc camp, corrupted forest, spider nest, and shrine vault.
- [x] Ensure each family uses at least three Phase 5 interaction ingredients: locks, fields, throwing, altars/fountains, or dip/zap reactions.
- [x] Add designer-authored examples showing static, parameterized, and fully dynamic encounter variants.
- [x] Balance initial CR budgets, rewards, hazard severity, and escape routes through Simulation Lab telemetry.
- [x] Update the default campaign so generated rooms start feeling like tactical puzzles rather than random monster piles.
- [x] Add "Play Encounter" interactive sandbox mode to test generated encounters firsthand.

## 🟢 Milestone 42: "Hot Path" Dijkstra Mapping & Spawning (Complete)

Use Dijkstra shortest-path calculations to identify critical player-to-portal routes and focus major encounters along them.

- [x] **Dijkstra Hot Path Mapping:** Use `ROT.Path.Dijkstra` to map the critical route from the player's spawn point to area portals/exits in `src/map/generator.ts`.
- [x] **Radius Expansion (Approach 3):** Expand the Dijkstra path by a radius thickness (defaults to `1` for digger maps and scales dynamically with cellular map sizes) to define the hot path coordinates.
- [x] **Spawning Preference:** Weight the Encounter Director so major monsters (`protein`) and hazards/traps (`side`) prefer spawning on or near the hot path.
- [x] **Modding Schema Overrides:** Add optional `hotPathRadius` override support to `AreaDefinitionSchema` for custom campaign design.

## 🟢 Milestone 43: Advanced Biome Algorithms (DLA/Voronoi)

Expand the world generator with algorithms that produce more organic, sprawling terrain.

- [x] **DLA Generator:** Implement a Diffusion Limited Aggregation (DLA) walker in `src/map/generator.ts` to carve out highly organic, sprawling cave networks (creating a distinct feel from ROT.js Cellular).
- [x] **Voronoi Sub-Biomes:** Implement a Voronoi partitioning utility. Use it after primary map generation to overlay localized thematic zones (e.g., drawing a distinct "fungal patch" or "bandit camp" inside a larger map).
- [x] **Zod Schema Updates:** Add `dla` to the allowed map generator types in `CampaignData`. Add `subBiomeRules` arrays allowing designers to configure Voronoi overlays in the editor.
- [x] **Encounter Integration:** Make the Encounter Director aware of Voronoi boundaries so it can spawn themed clusters (e.g., restricting spider spawns strictly to the "spider nest" Voronoi cell).

---

# 🚀 Phase 7: Chronicle, Personality & Nemesis

**Goal:** Give important entities identity, memory, growth, autonomy, and surfacing. This phase turns repeated interactions into personal stories while reusing the existing Memory, AI, Faction, Trigger, Scheme, and Investigation infrastructure.

## 🟢 Milestone 44: Chronicle & Identity Layer ⭐ KEYSTONE

Create a generalized memory/identity wrapper for entities the player may care about.

- [x] Add a `ChronicleComponent` or expand `MemoryComponent` with identity hooks, player interaction score, scars, relationships, and important event references.
- [x] Generate salient names, titles, mannerisms, and visual identity cues from data-driven tables.
- [x] Support promotion of eligible generic entities into persistent named entities when they become narratively important.
- [x] Store chronicle-bearing entities safely in `persistentEntities` across area transitions.
- [x] Record compact event excerpts rather than unbounded raw logs to avoid save bloat.
- [x] Add debug/dossier UI showing identity, PIS, recent memories, scars, and current location.

## 🟢 Milestone 45: Personality Facets, Values, Stress & Core Memories (Complete)

Add Dwarf-Fortress-inspired internal causality without making a separate AI stack.

- [x] Define data schemas for personality facets, values, needs/goals, stress, thoughts, and core memories.
- [x] Generate facet/value distributions deterministically, with extreme traits rare and therefore memorable.
- [x] Implement event-to-memory filters: defeat, mercy, humiliation, betrayal, gift, rescue, faction harm, and repeated combat style.
- [x] Accumulate stress from negative memories and promote extreme/repeated memories into core memories.
- [x] Let core memories mutate facets and values permanently.
- [x] Add editor tools for inspecting and manually seeding personalities, values, and core memories.
- [x] Surface internal changes through logs, barks, dialogue options, or dossier updates so the system is not invisible.

## 🟢 Milestone 46: Personality-Weighted AI & Social Gating (Complete)

Make personality mechanically visible through behavior and dialogue.

- [x] Refactor AI behavior evaluation to support numeric weights where needed, allowing personality facets to multiply existing hunt/flee/ranged/spell/wander preferences.
- [x] Connect values/core memories to faction standing changes and hostility shifts where appropriate.
- [x] Add Trigger/Dialogue condition predicates for facets, values, stress thresholds, memories, grudges, and PIS.
- [x] Gate dialogue options based on personality: cruel NPCs reject comfort, honorable NPCs respond to mercy, fearful NPCs are more intimidatable, etc.
- [x] Add behavior surfacing barks: cowardly retreat lines, vengeful charge lines, grateful ally lines, suspicious merchant lines.
- [x] Add tests proving personality modifies decisions without breaking deterministic AI resolution.

## 🟢 Milestone 47: Social Memory & Interaction Tracking ⭐ KEYSTONE (Complete)

Build the data layer for NPCs as persistent social agents. Extend `MemoryComponent` so NPCs remember what they know, count how often they've interacted with the player, and accumulate temporary social states that influence future dialogue and trade.

- [x] Extend `MemoryComponent` with a `knowledge` record: structured facts the NPC knows about schemes, areas, hazards, other NPC locations, and hidden loot. Knowledge items are typed (`rumor`, `location`, `weakness`, `secret`) and tagged for query filtering.
- [x] Add interaction counters to `MemoryComponent`: `timesTalked`, `timesTraded`, `timesIntimidated`, `timesHelped`, `timesBetrayed`. Each increments deterministically when the player engages in the corresponding social action.
- [x] Add a `patienceThreshold` to NPCs derived from personality facets (M45): determines how many times they'll repeat information before refusing or demanding payment.
- [x] Implement `annoyed` and `grateful` as temporary NPC states stored on `MemoryComponent`. These modify dialogue options, trade prices, and rumor sharing for a configurable duration after specific player actions (e.g., intimidating an NPC sets `annoyed` for 50 turns).
- [x] Extend `ConditionPredicateSchema` (M22) with dialogue conditions: `has_knowledge`, `interaction_count`, `patience_below`, `is_annoyed`, `is_grateful` — all queryable from dialogue trees and triggers.
- [x] Extend `ConsequenceActionSchema` (M22) with social consequence types: `record_interaction`, `set_patience`, `modify_knowledge` — so dialogues and reactions can write back to NPC memory.
- [x] Surface interaction history and social state in the `/debug` inspect tooltip: "Talked to 3 times" / "Currently: annoyed" / "Patience: 2/5" / "Knows: spider_nest location".

**Testable in game:** Use `/debug` to inspect an NPC before and after talking to them. Interaction counters increment. Use a trigger to set `annoyed` state — verify the debug tooltip shows the change. Set `patienceThreshold` to 1, ask the same question twice, verify the NPC refuses the second time.

## 🟢 Milestone 48: Knowledge Brokering — NPCs as Information Sources (Complete)

Make NPCs into walking repositories of world knowledge. The player can ask about topics they've heard of, NPCs respond based on what they actually know, and knowledge flows organically from world events into the NPC social graph.

- [x] Implement knowledge propagation: when the Event Ledger (M15) records a major event (EntityDied, QuestCompleted, SchemeAdvanced, boss spawned), eligible NPCs in connected or faction-aligned areas add corresponding `knowledge` entries deterministically, with a configurable propagation delay.
- [x] Add `ask_about` as a dialogue verb: the player selects a topic from their own knowledge pool (things they've learned from other NPCs, clues, or direct experience) and the NPC responds based on what they know. Gating: faction standing (M9) + personality facets (M45) + `annoyed`/`grateful` state (M47).
- [x] Add a `transfer_knowledge` dialogue consequence type that writes structured knowledge from the NPC's `MemoryComponent.knowledge` into the player's investigation/knowledge records.
- [x] Support knowledge-as-currency: NPCs can trade information for gold, favors, items, or reciprocal information, resolved through the Trigger System (M22) by gating knowledge access behind a `grant_quest` or `change_standing` consequence.
- [x] NPCs refuse to answer if they don't know the topic, with personality-appropriate deflection lines ("Never heard of it." / "Ask someone who cares." / "That information will cost you.").

**Testable in game:** Kill a boss in `dungeon_1`. Return to the `safe_hub` barkeep. Use `ask_about` → select the boss's name. The barkeep says "Word is someone killed the troll in the upper dungeons." This works because the `EntityDied` event propagated knowledge. Now talk to the scout NPC — they don't know about the boss (not in their knowledge pool), so they deflect.

## 🟢 Milestone 49: Trade & Barter Economy (Complete)

Give NPCs the ability to buy, sell, and barter items with the player. Prices respond to faction standing, personality, and social history — the same item costs different amounts from different merchants.

- [x] Add a `ShopComponent { inventory: EntityId[], markupMultiplier: number, buyTags: string[], sellTags: string[] }` to NPC entities in the ECS, making any NPC capable of being a merchant.
- [x] Build a `trade.ui.ts` panel with buy/sell grid, per-item pricing, haggling feedback, and gold display. Reuses the existing container UI architecture from M32 (Containers).
- [x] Implement `getEffectivePrice(baseValue, shop, buyerEntity, sellerEntity)` utility that dynamically queries: base item value × NPC markup × faction standing modifier (M9, M17) × personality facet modifier (M45: greedy overcharges, generous undercharges) × social state (M47: `annoyed` markup, `grateful` discount).
- [x] Implement `barter` reaction verb: the player offers items from inventory to offset gold costs, resolved through the Reaction System (M30) matching item `tags` against the shop's `buyTags`. "I'll give you this goblin sword plus 10 gold for the health potion."
- [x] Add `intimidate` and `persuade` as social Apply verbs using personality-weighted contest resolution (player's faction standing + traits vs. NPC's courage/valor facets from M45) to temporarily modify `markupMultiplier` for the current trade session.
- [x] Allow NPC shops to issue procedural fetch-quests when specific inventory tags are depleted: "I'm low on iron ore — bring me 3 ingots and I'll pay double." Uses the procedural quest template system (M19).
- [x] Shop inventories persist across area transitions via the Sleep/Wake + PersistentEntity pipeline (M17). A merchant's stock doesn't reset when you leave and return.
- [x] **Dialogue Integration (Barter UI & Services)**: Instead of the initially planned hotkeys or hardcoded interactions, implement `open_barter` and `trigger_service` as `DialogueEffect`s. The Barter UI will be summoned seamlessly if the player selects a dialogue option to trade with an entity holding a `ShopComponent`.
- [x] **Service Spells Component**: Introduce `ServicesComponentSchema` to allow NPCs to cast spells on the player for a fee, driven by the Dialogue Router.

**Testable in game:** Walk up to the `safe_hub` merchant, talk to them to open branching dialogue, select the trade option to open the trade panel, see items with prices. Buy a health potion. Gold decreases, potion appears in inventory. Talk to a different merchant — notice prices differ. Intimidate the merchant — prices drop 20% for this session. Barter a goblin sword to cover part of the cost.

## 🟢 Milestone 50: Gossip & Rumors — Social Information Propagation (Complete)

Turn the Event Ledger into a social rumor mill. Major world events generate gossip that spreads organically through the NPC social graph. Players can ask for gossip and hear different things from different people.

- [x] Add a `rumorPool` to `MemoryComponent`: a capped array of structured rumor fragments (text + source event reference + freshness timestamp). Each NPC has their own pool representing what they've heard.
- [x] Implement rumor propagation algorithm: when the Event Ledger records a `major` event, the system selects eligible NPCs (in connected areas, same faction, or gossip-tagged) and adds contextual rumors after a configurable delay. Rumors spread to adjacent areas on subsequent propagation ticks.
- [x] Add `gossip` as a dialogue verb: the player asks "What's the word around here?" and the NPC shares a rumor from their `rumorPool`, highest freshness first. Sharing consumes the rumor (NPC won't repeat it) unless it's marked as `persistent`.
- [x] NPCs share rumors unprompted as flavor barks before the dialogue option list: "You hear the barkeep muttering about strange lights in the old caves..."
- [x] Implement rumor freshness decay: rumors older than a configurable threshold become "stale" and are replaced by newer ones. Rumors that are confirmed true (the player witnesses the event) are removed from NPC pools.
- [x] NPCs who hear a rumor they already know react appropriately: "You already told me that." (annoyed increment) or "Yes, I heard about the troll too — terrible business." (social bonding).
- [x] Connect rumors to the Investigation Board (M20): scheme-related clues can propagate as rumors, giving players an organic way to discover villain activities without finding physical clues.

**Testable in game:** Advance a scheme via `/debug fast-forward-schemes`. Talk to the `safe_hub` barkeep → use `gossip` → hear "Strange figures have been seen near the goblin camp." Talk to another NPC — they haven't heard yet (propagation delay). Wait N turns → now they know too. Return to the first NPC — they won't repeat the same rumor (consumed).

## 🟢 Milestone 51: Social Commerce Authoring & Campaign Content Pass (Complete)

Wire the M47–M50 systems into the Campaign Editor and ship a default campaign content pass that proves every system works together in a coherent player experience.

- [x] Extend the Dialogue Tree editor in `src/rendering/ui/dialogue_editor.ts` (M23) with knowledge-gating nodes (condition: `has_knowledge`), trade-node types (opens `trade.ui.ts` directly), rumor-injection slots (injects a rumor into the dialogue flow), and social state preview (shows which branches are gated by `annoyed`/`grateful`/`patience_below`).
- [x] Add a Trade Inventory editor panel for NPC entities: configure `ShopComponent` fields (markup, buy/sell tags, initial stock) with the existing Zod-driven form renderer, using item autocomplete for inventory slots.
- [x] Add a Knowledge Simulator to the editor's Simulation Lab: given a campaign state snapshot (or a seed + event timeline), renders a node graph showing which NPCs hold which knowledge, what rumors are circulating in each area, and how information propagates across area connections. Designers can step forward in time to see rumor spread.
- [x] Add a Social Graph overlay to the Area Graph Editor (M24): colored edges showing trade routes (NPCs to shop-eligible NPCs), rumor propagation paths, and knowledge dependencies between NPCs across areas.
- [x] **Default campaign content:**
  - Add a merchant NPC to `safe_hub` with a curated shop inventory (health potion, rations, bronze key), buy/sell tags, and personality facets that influence pricing.
  - Author three knowledge-bearing NPCs: a barkeep (rumors about schemes), a scout (area hazard info — "watch out for the spider nest"), a scholar (scheme clues — "the villain's sigil was seen near the old altar").
  - Create a rumor propagation chain: Scheme Simulator villain activities (M20) generate rumors that cascade from `dungeon_2` through to `safe_hub` via gossip-eligible NPCs, giving players organic breadcrumbs.
  - Add a trade tutorial moment: in `safe_hub`, an NPC offers a free item in exchange for information about the first dungeon, demonstrating both `ask_about` and `barter` in a single interaction.
- [x] Validate all new schemas (`ShopComponent`, knowledge/rumor shapes, social consequence types) through the Campaign Validator (M25), blocking export on broken knowledge chains or unreachable merchant stock.

**Testable in game:** Open the editor. Design a merchant with inventory using the new Trade panel. Open the Knowledge Simulator — see which NPCs would know about the troll boss after it spawns. Playtest the campaign: talk to the barkeep (gossip), ask the scout (ask_about spider_nest), trade with the merchant (buy health potion), notice the scholar has a clue about the villain. All four M47–M50 systems work together in one coherent hub area.

## 🟢 Milestone 52: Nemesis Hierarchy, Promotion & Cheating Death (Complete)

Build the core Shadow-of-Mordor-style loop of rise, survival, revenge, and replacement.

- [x] Define hierarchy data: grunts, champions/captains, lieutenants, chiefs/bosses, faction-specific titles, and vacancies.
- [x] Promote entities based on PIS, victories, surviving defeat, killing allies, humiliating the player, or completing off-screen goals.
- [x] Implement controlled “cheat death” events with scars, changed stats/traits, changed dialogue, and strict pacing cooldowns.
- [x] Fill hierarchy vacancies deterministically via candidates from the faction/area pool.
- [x] Display known hierarchy information in a Nemesis/Dossier UI, with unknown slots and clue-gated reveals.
- [x] Emit promotion, vacancy, scar, and return events to the event ledger and investigation surfaces.

## 🟢 Milestone 53: Background Rivalries & Power Struggles (Complete)

Let important NPCs act autonomously even when the player is elsewhere. This milestone connects to M48 (Knowledge: NPCs learn about rivalries) and M50 (Gossip: rumors about power struggles spread through the social graph).

- [x] Build a `nemesis.system.ts` or extend the scheme scheduler to tick power struggles, duels, betrayals, recruitment, territory shifts, and training.
- [x] Resolve off-screen conflicts using deterministic combat/contest summaries rather than full map simulation.
- [x] Allow the player to intercept, sabotage, or support scheduled rivalry events through quests, rumors, or map objectives — surfaced via M48's `ask_about` and M50's `gossip` verbs so players learn about rivalry opportunities through NPC dialogue.
- [x] Rivalry outcomes propagate as structured knowledge (M48): defeated champions, demoted captains, and new hierarchy vacancies are added to eligible NPCs' `MemoryComponent.knowledge` in connected areas.
- [x] Major rivalry events (betrayals, assassinations, promotions) generate gossip fragments (M50) that spread through the NPC social graph, giving players organic awareness of off-screen power shifts.
- [x] Handle dead/missing/intercepted participants defensively by cancelling, replacing, or transforming events into visible failures.
- [x] Add fast-forward simulation and debug receipts for rivalry outcomes.
- [x] Integrate rivalry outcomes with factions, schemes, area tags, encounter budgets, and NPC shop inventories (M49 — a merchant whose supplier was killed in a rivalry may have depleted stock).

## 🟢 Milestone 54: Adversarial Resilience & Escalation (Complete)

Give the conspiracy teeth, memory, and adaptability. Builds on M45 (Personality) and M47 (Social Memory) to make schemes react to player interference.

- [x] **MICE Recruitment:** Cross-reference villain leverage preferences with target NPC personality facets to select the most effective leverage and record it in the `AgreementComponent`.
- [x] **Compromise Tracking:** Add `compromiseScore` to `MemoryComponent` that increments as NPCs commit crimes, powering blackmail, confessions, and repair decisions.
- [x] **Local Repair Logic:** When a scheme node dies, have remaining nodes evaluate their compromise and personality to independently abandon, continue, reroute, or confess.
- [x] **Scheme Momentum:** Allow schemes to enter a `leaderless` state when the mastermind dies, where existing minions continue executing their phase mutations independently.
- [x] **Retaliation Escalation:** Track `conspiracyAwareness` on schemes that increases when players disrupt nodes, triggering escalating countermeasures (scouts, ambushes, assassins) via `areaMutations`.

## 🟢 Milestone 55: Player Manipulation & Relationship Levers (Complete)

Give players ways to intentionally shape the emerging cast. This milestone builds on the M47–M50 social commerce foundation: social memory (M47) tracks what the player has done, knowledge brokering (M48) determines what NPCs know about the player's reputation, trade (M49) uses relationship axes as pricing modifiers, and gossip (M50) spreads stories about the player's actions.

- [x] Add relationship axes to `MemoryComponent` (M47): `loyalty`, `fear`, `resentment`, `respect`, `debt`, `ideologicalAlignment` — numeric values (-100 to +100) that NPCs track for the player and other entities.
- [x] Relationship axes dynamically modify trade pricing in `getEffectivePrice()` (M49): high `loyalty` discounts, high `fear` discounts temporarily, high `resentment` surcharges, high `debt` reduces markup.
- [x] Relationship axes gate knowledge sharing (M48): NPCs with low `loyalty` or high `fear` are more likely to share sensitive information under pressure; NPCs with high `resentment` refuse to share anything positive about the player.
- [x] Relationship axes feed into `intimidate`/`persuade` contest resolution (M49): high `fear` makes intimidation easier; high `respect` makes persuasion easier.
- [x] Add interaction/dialogue consequences for spare, humiliate, recruit, brand/convert, ransom, gift, intimidate, apologize, or argue values — all of which set M47's `annoyed`/`grateful` states and modify relationship axes.
- [x] Let companions/allies become nemeses if betrayed, abandoned, or ideologically opposed (relationship axes drop below threshold → faction change).
- [x] Support value mutation through arguments/dialogue and facet mutation through experiences (M44, M45).
- [x] Add Trigger consequences for relationship mutation and hierarchy manipulation.
- [x] Surface manipulation risks clearly so players understand why an ally defected or enemy became obsessed — surfaced through M47's interaction history tooltip and M51's Knowledge Simulator.

## 🟢 Milestone 56: Nemesis Surfacing & Narrative UX

Make the system legible, dramatic, and emotionally sticky.

- [x] Add encounter introductions, revenge callouts, death/escape lines, victory taunts, and memory-specific dialogue fragments.
- [x] Show scars, titles, changed glyph/color/traits, and notable history in inspect tooltips and dossier screens.
- [x] Connect rumors, witnesses, clues, and investigation board entries to nemesis changes.
- [x] Add a chronicle timeline for the player, factions, and notable NPCs.
- [x] Add accessibility options to shorten/collapse repeated dramatic presentations.
- [x] Ensure every major off-screen narrative event has at least one player-facing surface: message, rumor, clue, board entry, quest, or map change.

---

# 🚀 Phase 8: Drama Director & Dynamic Composition

**Goal:** Use the Event Ledger + Trigger System as a pacing-aware Drama Director that dynamically composes narrative triggers for characters, factions, areas, dungeons, and artifacts.

## 🟢 Milestone 57: Event Ledger 2.0 & Player Interest Scoring (Complete) ⭐ KEYSTONE

Turn the event ledger into a durable, queryable narrative substrate without storing infinite noise.

- [x] Add event importance tiers and long-lived compact summaries for narratively meaningful events.
- [x] Implement Player Interaction Score for entities, factions, areas, artifacts, and possibly dungeons.
- [x] Add deterministic decay/boost rules so recent and repeated interactions matter more.
- [x] Store references from chronicle entries to ledger summaries rather than duplicating full event payloads.
- [x] Add query helpers for “most interesting enemy,” “recently harmed faction,” “area with escalating danger,” etc.
- [x] **Unified Knowledge Migration:** Refactor the Investigation Board UI to read dynamically from the player's `MemoryComponent.knowledge` (filtered by tags) instead of storing a parallel array of string `discoveredClues`, fully unifying the game's knowledge architecture.
- [x] Add debug timeline visualization and exportable simulation logs.

## 🟢 Milestone 58: Drama Trigger Composer — Runtime Trigger Generation (Complete)

Generate specific narrative triggers from reusable primitives instead of hand-authoring every permutation.

- [x] Define composer primitives: condition snippets, consequence snippets, dialogue/bark snippets, spawn/location constraints, and cooldown rules.
- [x] Implement deterministic binding variables such as `$NEMESIS_ID`, `$ALLY_ID`, `$AREA_ID`, `$FACTION_ID`, and `$ARTIFACT_ID`.
- [x] Compose full `TriggerDefinition` objects at runtime and inject them into active campaign data.
- [x] Rebuild trigger buckets safely after dynamic trigger injection/removal.
- [x] Validate generated triggers using the same Zod and Campaign Validator paths as authored triggers.
- [x] Add editor UI for previewing generated triggers and optionally baking them into static campaign data.

## 🟢 Milestone 59: Pacing Governor & Surprise Budget (Complete)

Prevent emergent drama from becoming spammy, unfair, or tonally incoherent.

- [x] Add a global and per-domain drama budget that limits extreme events such as ambushes, betrayals, returns from death, and rescues.
- [x] Add safe-context checks: no unfair ambushes during onboarding, unavoidable death spirals, critical UI states, or just after another major event.
- [x] Add cooldowns per character, faction, area, and event type.
- [x] Support foreshadowing requirements for high-impact events: rumor, clue, omen, visible preparation, or investigation board entry.
- [x] Add fallback events for invalidated setups, such as participant death or inaccessible area.
- [x] Surface Drama Director decisions in debug receipts.

## 🟢 Milestone 60: Scheme Compiler & Contextual Investigation (Complete)

Move from fully hand-authored schemes to dynamically assembled conspiracies driven by world events.

- [x] **Phase Blocks & Recipes:** Split monolithic `SchemeTemplate`s into reusable `PhaseBlock`s (ingredients) and `SchemeRecipe`s (constraints).
- [x] **Scheme Compiler:** Build a pure function that assembles a runtime `SchemeComponent` from a recipe + world state, ensuring identical execution to hand-authored schemes.
- [x] **History-Derived Triggers:** Use `ChronicleComponent` events (e.g., exile, territory loss, humiliation) to trigger the Scheme Compiler, generating schemes out of emergent gameplay.
- [x] **Contextual Clues:** Add `narrativeVerb` and `evidenceTags` to Phase Blocks, allowing the Investigation system to generate context-aware clues (e.g., "alchemical residue" for disruption phases).

## 🟢 Milestone 61: Generalized Chronicles for Regions, Dungeons & Artifacts (Complete)

Apply the Nemesis pattern beyond NPCs wherever identity/memory/growth/autonomy/surfacing makes sense.

- [x] **Architectural Refactor:** Convert Areas and Factions into standard ECS Global Entities, attaching `TagsComponent` and `MemoryComponent` to replace hardcoded `GameState` arrays (`factionPis`, `areaMutations`, etc.), establishing the foundation for robust narrative tracking.
- [x] Add chronicle support for artifacts: owner genealogy, kills, curses/blessings, grudges, awakened traits, and inscriptions.
- [x] Add chronicle support for factions: internal schisms, vendettas, debts, leadership changes, and goals.
- [x] Let the Encounter Director and Scheme Simulator read chronicle state when generating future content.
- [x] Surface region/artifact/faction history in map UI, item inspect, investigation board, and dialogue.
- [x] Keep all chronicle data compact and serializable.

## 🟢 Milestone 62: Authoring Continuum Tools — Static, Blueprint, Dynamic (Complete)

Make the three authoring levels explicit in the Campaign Editor.

- [x] Label editor objects as Static, Parameterized Blueprint, or Dynamic Primitive where appropriate.
- [x] Provide “generated object inspectors” showing the exact JSON produced by Encounter Director or Drama Composer algorithms.
- [x] Allow designers to bake a generated result into static data for hand-polishing.
- [x] Add primitive libraries for encounters, reactions, personality memories, drama triggers, and scheme consequences.
- [x] Teach validators to evaluate both authored source data and representative generated outputs.
- [x] Update campaign export so all dynamic rules and primitives remain self-contained and installable.

## 🟢 Milestone 63: Narrative Simulation Lab & Fuzzer (Complete)

Stress-test emergent narrative systems across many seeds before they reach players.

- [x] Extend the Simulation Lab to run hundreds of deterministic narrative simulations headlessly.
- [x] Output timelines of promotions, betrayals, area mutations, clue discovery, quest failures, and major drama events.
- [x] Detect softlocks, unobservable scheme progress, orphaned triggers, impossible participants, runaway event loops, and save-size explosions.
- [x] Add deterministic replay support for a failing simulation seed and input/event sequence.
- [x] Add aggregate metrics: average drama events per hour, repeated event frequency, clue-to-event ratio, and unresolved scheme count.
- [x] Block export on fatal narrative simulation failures when campaigns opt into advanced systems.
- [x] Group and reorganize the Campaign Editor sidebar menus into collapsible categories to reduce viewport overflow.

---

# 🚀 Phase 9: Default Campaign Vertical Slice, Balance & Release Hardening

**Goal:** Convert the systemic engine into a coherent playable campaign and robust creator platform. This phase is less about new architecture and more about proving the full stack through content, balance, polish, and documentation.

## 🟢 Milestone 64: Default Campaign Vertical Slice (Complete)

Ship a compact campaign that exercises every major system in a coherent arc.

- [x] Build a 60–90 minute default campaign with a starting hub, multiple directed biomes, at least one scheme, and at least one nemesis-capable faction.
- [x] Include interaction tutorials for throwing, locks, fields, dip/zap, altars/fountains, investigation, and nemesis surfacing.
- [x] Add a clear campaign objective and finale that can be won, failed, or transformed by systemic outcomes.
- [x] Ensure all mainline quests have fail-graceful states if NPCs die, areas mutate, or key items are lost.
- [x] Add content-review passes for message tone, tooltip clarity, encounter readability, and UI pacing.

## 🟢 Milestone 65: Balance, Telemetry & Deterministic Replay QA

Create repeatable ways to tune and debug the game as a game, not just an engine.

- [x] Add automated balance simulations for combat, hunger, loot economy, encounter budgets, and scheme pressure.
- [x] Add seed-based replay capture for bug reports and deterministic regression tests.
- [x] Track difficulty metrics: player deaths, damage taken, resources consumed, flee frequency, average encounter duration, and quest completion rate.
- [x] Use AI Arena and Encounter Director simulations to tune CR costs and dynamic templates.
- [x] Add performance benchmarks for large maps, many entities, many fields, and many triggers.
- [x] Establish target performance budgets for browser play and editor simulations.

## 🟢 Milestone 66: Campaign Editor UX Refactor & Consolidation (Complete)

Transform the editor workspace into a scalable, multi-pane application.

- [x] Implement a professional IDE-style layout (Slim Icons -> Category List -> Workspace) to maximize horizontal real estate for forms and node editors.
- [x] Consolidate related data into single views using workspace tabs (e.g., an "Adversary Director" view that tabs between Villains, Schemes, Agreements, and Hierarchies).
- [x] Add searchable and resizable panels, allowing users to collapse or focus on specific parts of the workspace.

## 🟢 Milestone 67: Release Robustness & Distribution Polish

Prepare for public builds and long-term iteration.

- [x] Harden IndexedDB import/export/uninstall flows, including orphaned saves and version mismatch UX.
- [x] Audit accessibility: keyboard-only play, scaling, contrast, animation reduction, tooltip readability, and modal focus trapping.
- [x] Test browser compatibility across Chromium, Firefox, Safari, and mobile/tablet where feasible.
- [x] Add graceful error boundaries for campaign loading, runtime simulation errors, editor validation crashes, and corrupt saves.
- [x] Optimize production bundle size and loading time.
- [x] Prepare deployment packaging for itch.io/GitHub Pages and update README screenshots/instructions.

## 🟢 Milestone 68: Modding Documentation, Examples & Creator Onboarding

Make the system understandable to campaign authors.

- [x] Write schema reference docs (seeded from `generate-ai-prompt-kit.ts` output) with annotated walkthroughs using the default campaign as the worked example.
- [x] Add in-editor help text, warning explanations, and "fix-it" suggestions for common validation errors.
- [x] Provide a creator checklist (`docs/CREATOR_GUIDE.md`) for packaging, installing, validating, and playtesting campaigns, including AI-assisted authoring via the prompt kit.
- [x] Add a designer-facing glossary for engine concepts: tags vs traits, intents vs events, reactions vs triggers, static vs dynamic data.

---

# 🚀 Phase 10: Architectural Refactoring & Core Engine Stabilization

**Goal:** Harden engine stability, enforce strict compliance with `AGENTS.md`, decompose monolithic modules (especially `src/main.ts` into a dedicated `session_controller.ts`), and stabilize turn-step and persistence boundaries before introducing V2 Engine loop/renderer decoupling.

## 🟢 Milestone 69: Rule Compliance & Determinism Hardening (Completed)

Eliminate rule deviations, upward dependency leaks, and non-deterministic logic that would corrupt time-sliced or worker-backed execution.

- [x] Eliminate `any` casts in `src/rendering/ui/ui_utils.ts` by introducing generic element type parameters `<T extends HTMLElement>`.
- [x] Enforce seeded PRNG determinism by replacing `Math.random()` with `rng` from `src/core/rng.ts` in visualizer and telemetry tools (`narrative_fuzzer.ts`, `director_sandbox.ui.ts`, `knowledge_simulator.ui.ts`, `world_graph.ts`).
- [x] Migrate 35 DOM clearing operations (`innerHTML = ''`) to `replaceChildren()` (109 total `.innerHTML` uses in pre-Phase-10 tree; 0 clearing sites remain today, 41 `replaceChildren()` call sites in current `src/`).
- [x] Extract `RoomBounds` from `src/map/encounter_director.ts` to `src/types/encounter.types.ts` to eliminate inverted imports into `src/types/game-state.types.ts`.
- [x] Remove upward action imports in `src/systems/ai.system.ts` and `src/systems/trigger/social.ts`.

## 🟢 Milestone 70: Architectural Monolith Decomposition & Session Orchestration (Completed)

Split overgrown modules exceeding the ~250-line guideline into cohesive, single-responsibility files to establish clean seams for message queues and decoupled presentation.

- [x] Extract session lifecycle, loop wiring, and presentation orchestration from `src/main.ts` (745 LOC -> 98 LOC bootstrap) into `src/core/session_controller.ts` (630 LOC) and fog overlay helpers in `src/rendering/display.ts`.
- [x] Decompose `src/systems/nemesis.system.ts` (833 LOC -> 11 LOC facade) into `nemesis_tracker.ts`, `nemesis_hierarchy.ts`, `nemesis_adaptation.ts`, and `nemesis_presentation.ts` (`src/systems/nemesis/`).
- [x] Split `src/rendering/ui/director_sandbox.ui.ts` (828 LOC -> 214 LOC facade) into `director_telemetry_view.ts` and `director_controls.ts` (`src/rendering/ui/director/`).
- [x] Decompose `src/editor/simulation/narrative_fuzzer.ts` (664 LOC -> 215 LOC runner) into `fuzzer_invariants.ts` (166 LOC), `fuzzer_mock_state.ts` (284 LOC), and `fuzzer_telemetry.ts` (112 LOC).

## 🟢 Milestone 71: Core Engine, Turn Loop & Persistence Stabilization (Completed)

Formalize state transitions, turn step invariants, and entity cold storage boundaries so every simulation step produces a compact, leak-free state snapshot.

- [x] Implement bounded `resolveStateStabilization(state: GameState): GameState` pipeline with a 16-iteration guard (`MAX_STABILIZATION_ITERATIONS = 16`) to safely process cascading damage, hazards, and reactive triggers (`src/core/state_stabilizer.ts`).
- [x] Implement deep recursive entity packaging and orphan entity pruning sweeps in `src/core/ecs.ts` and `src/core/save.ts` (`pruneOrphanEntities`, `collectOwnedEntityIds`) for area sleep/wake transitions.
- [x] Isolate sandbox and demo bootstrap routines from `src/core/bootstrap.ts` into dedicated setup modules (`src/core/bootstrap_sandbox.ts`, `initializeCampaignWorldEntities`).

---

# 🚀 Phase 11: V2 Engine — Decoupled Frame Loop, Message-Queue Glue & Pure Dumb Renderer

**Goal:** Guarantee butter-smooth 60 FPS framerates during Real-Time with Pause (RTwP) mode and _Dwarf Fortress_ / _Caves of Qud_-scale world simulations by decoupling simulation ticks from presentation frames via message queues, turning `renderer.ts` into a pure dumb canvas renderer, throttling persistence out of the hot loop, and time-slicing heavy generation/simulation work.

## 🟢 Milestone 72: Decoupled Frame Loop, Message-Queue Glue & Debounced Persistence (Completed)

Eliminate synchronous `render()`, 17-panel DOM rebuilds, and `localStorage` serialization inside individual actor sub-steps (`processTurn` / `updateState`).

- [x] **Layer Decoupling via Message / Event Queues**: Introduce explicit typed queues (`InputCommandQueue` from UI/Input to Simulation, and `PresentationEventQueue` / dirty flags from Simulation to Renderer, DOM UI, and Persistence) in `src/core/session_controller.ts` and `src/core/game-loop.ts` so simulation, presentation, and storage never block or synchronously re-enter each other.
- [x] **60Hz Frame-Synced Presenter Pass**: Decouple `updateState()` from direct rendering; mutate/advance `currentState` in memory during actor turns (`scheduler.ts`) and run a single `requestAnimationFrame` presenter pass at most once per display frame when state is marked dirty.
- [x] **Debounced & Checkpointed Persistence**: Remove synchronous `saveGame()` (`JSON.stringify` + `localStorage.setItem`) and `saveCurrentReplay()` calls from `updateState()`. Trigger persistence asynchronously/debounced on safe checkpoints (player turn settle, RTwP pause, area transitions, modal close, or periodic cooldown).
- [x] **Selective UI Dirty-Domain Tracking**: Track dirty UI domains (`hud`, `log`, `inventory`, `modal`, `camera`) in the presentation queue so passive NPC ticks do not rebuild unchanged DOM panels.

## 🟢 Milestone 73: Pure Dumb Canvas Renderer & Presentational `ViewportSnapshot` (Completed)

Enforce strict model-view separation (inspired by `slashman/jsrl`) by splitting ECS view projection from canvas drawing.

- [x] **Presentational Viewport Projector (`src/rendering/viewport_snapshot.ts`)**: Build a pure `buildViewportSnapshot(state, viewportW, viewportH): ViewportSnapshot` projector that pre-computes visible/explored cells, z-sorted entity stacks, camera offsets, fog-of-war state, active visual effects, and inspect tooltip DTOs using flat pre-allocated buffers and integer coordinate indexing (`y * width + x` instead of per-tile `${x},${y}` string allocations).
- [x] **Pure Dumb Canvas Renderer (`src/rendering/renderer.ts`)**: Refactor `renderer.ts` to accept only `(display, snapshot: ViewportSnapshot)` with zero imports from `ecs.ts`, `ComponentType`, or `GameState`.
- [x] **Dirty-Cell Canvas Diffing**: Replace full-frame `display.clear()` redraws in `renderer.ts` with cell-level diffing against the previous `ViewportSnapshot` so only changed viewport cells are redrawn each frame, keeping the display adapter swappable for future WebGL/PixiJS batch backends (`FlameNeon/pixi.js`).

## 🟢 Milestone 74: Cooperative Frame-Budgeted Scheduler, Tiered World Simulation & Worker Offload (Completed)

Prevent browser lock-ups during turn storms, large-scale world ticks, and multi-stage procedural generation.

- [x] **Frame-Budgeted Cooperative Scheduler (`src/core/scheduler.ts`)**: Wrap `runTurnBasedLoop`, `rtwpLoop`, and fast-forward batching in a `FRAME_BUDGET_MS = 4` (`performance.now()`) time budget that yields back to the frame presenter when exceeded while keeping conflicting player inputs locked until the turn slice settles.
- [x] **Tiered World Simulation Cadence**: Separate active-zone micro-simulation (every turn: FOV, A*, combat, reactions) from off-screen macro-simulation (coarse global turn cadence for `scheme.system.ts`, `world_events.system.ts`, `rivalry.system.ts`, and `gossip.system.ts`) and delta catch-up on area wake (`src/core/simulation_cadence.ts`, `src/systems/map.system.ts`).
- [x] **Stage-Sliced Generators & RNG Determinism Guard**: Add cooperative `function*` generator pipelines (`generateAreaAsync`, `runNarrativeFuzzerAsync`) that yield `{ stage, progress }` checkpoints between heavy stages (`Base Carve → DLA/Voronoi → Dijkstra Hot-Path → Room Spawning → Fuzzer Turn Batches`) while snapshotting/restoring `ROT.RNG.getState()` across every yield boundary (`src/map/generator_stages.ts`, `src/map/generator_async.ts`, `src/editor/simulation/narrative_fuzzer_async.ts`).
- [x] **Smooth Non-Blocking Loading & Background Worker Offload**: Drive a continuous UI progress overlay (`src/rendering/ui/loading_overlay.ui.ts`, `#loading-overlay`) from yielded generation checkpoints during area transitions and Fuzzer runs, and provide a typed Web Worker bridge (`src/worker/worker_bridge.ts`, `src/worker/fuzzer.worker.ts`, `src/worker/map.worker.ts`) over serializable message boundaries for background chunk generation and headless multi-seed fuzzing with automatic main-thread fallback.

## 🟢 Milestone 75: Gameplay HUD & RTwP Controls Refinements (Completed)

Enhance tactile responsiveness, situational awareness, and menu management atop the decoupled RTwP event loop.

- [x] Add configurable RTwP auto-pause triggers in `src/core/auto_pause.ts`, evaluated in `src/core/game-loop.ts` from the simulation event queue (hostile/nemesis newly spotted in FOV, player HP below threshold, detrimental statuses applied, narrative triggers). FOV perception is surfaced via a new `GameEventType.EntitySpotted` emitted by the auto-pause evaluator from the pure query `getVisibleHostileEntityIds()` in `src/systems/map.system.ts`, keeping the systems layer event-free and the transient sighting dedupe in `core`.
- [x] Centralize modal ESC-key stack management (LIFO) and auto-pause synchronization across all overlays (`src/core/modal_manager.ts`).
- [x] Add dynamic contextual verb illumination in `renderVerbMenu` indicating valid interactions on adjacent targets (`getVerbOptionsForTarget` + all-verb rendering).
- [x] Add filter chips (Scheme, Faction, Nemesis, Area) to `src/rendering/ui/investigation.ui.ts` (`src/constants/investigation_filter.constants.ts`).

## 🟢 Milestone 76: Campaign Creator & Developer Tooling UX (Completed)

Streamline authoring workflows, navigation, and validation diagnostics.

- [x] Implement interactive validation diagnostics (canonical path normalizer `src/editor/validation_path.ts`, navigator `src/editor/validation_navigator.ts`, persistent bottom dock `src/rendering/ui/validation_panel.ui.ts`, `editor_toolbar.ts` cleanup).
- [x] Introduce `<details>` / `<summary>` accordion rendering in `src/rendering/ui/zod_form_renderer.ts` (`expandedPaths` persistence, `data-field-path`, descendant error badges).
- [x] Build a reverse-reference ("Where Used") inspector (`src/editor/reference_index.ts` cached `WeakMap`, `src/rendering/ui/where_used.ui.ts` drawer, `dialogue_editor.ts` node references).
- [x] Implement "Playtest from Here" contextual tile spawning (`src/rendering/ui/area_playtest_menu.ui.ts`, `area_editor.ts` `contextmenu`, `session_controller.ts` / `bootstrap.ts` `spawnOverride`).

---

# 🚀 Phase 12: Tactical Presentation, Edge-Folded HUD & RimWorld/DF/Ultima UX Overhaul

**Goal:** Maximize map viewport presence, visual atmosphere, and mouse-first tactical ergonomics (inspired by _Dwarf Fortress Steam_, _RimWorld_, and classic _Ultima_) while preserving all Phase 10/11 V2 Engine invariants (pure `renderer.ts`, `ViewportSnapshot` projection, 60Hz `PresentationDomain` dirty tracking, and `InputCommandQueue` routing).

## 🟢 Milestone 77: Full-Viewport Canvas Stage & Dwarf Fortress-Style Edge-Folded Icon HUD (Completed)

Eliminate permanent horizontal/vertical UI bars and header clutter in favor of a full-bleed map stage flanked by collapsible edge-pinned icon tabs.

- [x] **Zero-Vertical-Obstruction Full-Viewport Layout (`index.html`, `src/styles/layout.css`, `src/styles/hud.css`)**: Replaced the rigid 3-column grid and top/bottom horizontal bars with a `100vw × 100vh` map canvas stage (`#game-canvas-wrapper`) flanked by pointer-transparent left and right floating stacks (`#hud-left-stack`, `#hud-right-stack`).
- [x] **Edge-Pinned `44×44px` Icon Folding (`.hud-edge-tab`, `.hud-card.folded`)**: Instead of collapsing into wide `288px` headers that consume horizontal viewport space, folded HUD panels collapse flush against the left/right screen edges into compact `44×44px` icon tabs (`⏱` Chronos & Camera, `♥` Adventurer Vitals, `⚔` Gear & Quick Belt, `✦` Conditions, `⊞` Command Dock, `⌖` Tactical Scanner, `📜` Chronicle Log) with zero `min-height` bloat on `.log-card.folded`.
- [x] **Live Edge-Tab Telemetry Badges (`src/rendering/ui/hud.ui.ts`)**: Folded icon tabs display live micro-badges (`#edge-badge-time` turn/RTwP state, `#edge-badge-vitals` HP%, `#edge-badge-gear` equipped slot count, `#edge-badge-status` active condition count with hidden-when-zero behavior, `#edge-badge-scanner` inspected target indicator, and `#edge-badge-log` event counter) so players retain critical telemetry while the viewport is 95%+ unobstructed.
- [x] **Global `[Tab]` HUD Collapse/Expand & Auto-Unfold Ergonomics (`src/core/input/mouse_input.ts`, `src/rendering/ui/inspect_view.ui.ts`)**: Added `toggleAllHudPanelsFolded()` (`[Tab]` key and `#btn-toggle-hud-fold`) to collapse or expand all 7 side panels at once, while automatically unfolding `#inspect-panel` when keyboard examine mode (`[X]`) is invoked.

## 🟢 Milestone 78: Tactical Canvas Telemetry, FOV-Clipped Torchlight & Fog-of-War Alignment (Completed)

Project rich in-world tactical overlays and atmospheric lighting directly over the map canvas without violating `renderer.ts` purity.

- [x] **Pure Tactical Viewport Snapshot (`src/rendering/tactical_snapshot.ts`, `src/rendering/viewport_snapshot.types.ts`)**: Projected unit health ratios, faction hostility attitudes (`getFactionRelation` -> `player`, `hostile`, `neutral`, `friendly`), status effect pips, currently visible FOV cell coordinates (`visibleCells`), and Bresenham path preview steps (`getBresenhamLine`) into `TacticalViewportDTO` on `ViewportSnapshot`, keeping `renderer.ts` 100% ECS-free.
- [x] **FOV-Clipped Warm Torchlight & 2D Telemetry Overlay (`src/rendering/ui/tactical_overlay.ui.ts`)**: Built a 60Hz 2D canvas presenter (`#tactical-overlay`) that renders warm radial torchlight strictly clipped (`ctx.clip()`) to `tactical.visibleCells` so unexplored void stays pitch-black (`#000000`), alongside in-world micro health bars, hostility pips, animated corner-bracket cursor, and path preview dots.
- [x] **Letterboxed Fog-of-War & VFX Canvas Alignment (`src/rendering/ui/vfx_overlay.ui.ts`)**: Synchronized `#fog-overlay` CSS bounds (`left`, `top`, `width`, `height`) and internal bitmap dimensions directly with the letterboxed ROT.js `<canvas>` element and eliminated double-offsetting so explored fog-of-war dimming aligns pixel-for-pixel across all aspect ratios.

## 🟢 Milestone 79: Runtime 2D Pixel-Art Sprite Mode vs. Classic ASCII Toggle (Completed)

Allow seamless live switching between classic roguelike ASCII glyphs and 2D pixel-art tiles across every campaign.

- [x] **Procedural 32×32 Pixel-Art Tile & Sprite Atlas (`src/rendering/procedural_sprites.ts`)**: Built `buildProceduralSpriteAtlas()` to deterministically synthesize textured 32×32 pixel-art terrain tiles (stone walls, masonry, floors, doors, stairs, foliage, water, hazards) and shaded character/item silhouettes for campaigns without external PNG sprite sheets.
- [x] **Live 2D Tiles / ASCII Mode Toggle (`src/rendering/display.ts`, `src/core/settings.ts`)**: Added `renderMode: 'auto' | 'sprites' | 'ascii'` to `VisualFeedbackSettings` and implemented `toggleRenderMode()` / `isSpriteModeActive()` so clicking the `2D Tiles` / `ASCII` camera button re-initializes the ROT.js display adapter and redraws the current `ViewportSnapshot` on the fly.

## 🟢 Milestone 80: Mouse-First Tactical Controls, Context Verb Menu & Side HUD Widgets (Completed)

Unify keyboard precision with full mouse-driven inspection, movement, contextual actions, and quick-access HUD widgets.

- [x] **Non-Mutating Mouse Hover Inspection & Left-Click Smart Action (`src/core/hover_state.ts`, `src/core/input/mouse_input.ts`)**: Added hover tile/entity inspection (`setHoveredViewportCell` marking `PresentationDomain.Hud` and `Camera` dirty without mutating `GameState`) and left-click adjacent movement, bump-attack, dialogue initiation, or examine fallback.
- [x] **Floating Right-Click Context Verb Menu (`src/rendering/ui/verb_menu.ui.ts`, `UIMode.VerbMenu`)**: Transformed the verb menu into a cursor-anchored floating popover with clamped viewport coordinates, valid target illumination, and direct mouse click routing through `InputCommandQueue`.
- [x] **Ultima Mini Paper-Doll, Quick Belt & RimWorld Alert Ribbons (`src/rendering/ui/hud_paperdoll.ui.ts`, `src/rendering/ui/hud_alerts.ui.ts`, `src/rendering/ui/hud_dock.ui.ts`, `src/rendering/ui/hud.ui.ts`)**: Added an interactive 5-slot equipment paper-doll (`Head`, `MainHand`, `OffHand`, `Body`, `Accessory`), a `[1]–[5]` quick-use consumable belt, top-right clickable status/hazard/hostile alert ribbons, a 2-column command dock with live hotkey badges, and `All | Combat | Speech | World` Chronicle Log filter tabs.

## 🟢 Milestone 81: Dwarf Fortress Steam / Dark Fantasy CRPG Material & HUD Consolidation Overhaul (Completed)

Replace generic web-dashboard styling (frosted glass, soft rounded cards, neon cyan accents, and stacked accordion headers) with forged dark-fantasy CRPG plates and headerless game gauges.

- [x] **Forged Iron, Stone & Burnished Brass Material Palette (`src/styles/core.css`, `src/styles/hud.css`, `src/styles/modals.css`, `src/styles/inventory.css`)**: Replaced translucent glass (`backdrop-filter: blur`) and `#00ffff` neon cyan with opaque dark iron/slate surfaces (`#121419` / `#16181f`), `0px–1px` sharp corners, double-beveled burnished brass (`#9e782f` / `#dfb15b`) and chiseled stone (`#3d4350`) borders with `1px` pitch-black pixel keylines, raised 3D bevel buttons, and hard pixel drop shadows (`3px 3px 0 #000`).
- [x] **CRPG Typography Pairing (`index.html`, `src/styles/core.css`)**: Replaced `'Outfit'` with **`Cinzel`** (carved serif display for area banners, drawer headers, and modal titles) paired with **`JetBrains Mono`** for all HUD gauges, tabular numbers, sockets, and logs.
- [x] **Consolidated Headerless Vitals & Chronos Gauge Plate (`index.html`, `src/styles/hud.css`, `src/rendering/ui/hud.ui.ts`)**: Merged the left-side `Chronos & Camera`, `Adventurer Vitals`, and `Conditions` accordion cards into a single compact, headerless **Adventurer & Chronos Gauge Plate** featuring an engraved area banner (`⚜`), segmented **HP** and **XP** recessed troughs with 10% tick notches (`.bar-ticks`), sunken `ATK / DEF / SAT` sockets, inline auto-collapsing condition pills, and a tactile beveled time/camera strip.
- [x] **Sunken `5×2` Equipment & Quick-Belt Socket Strip (`src/rendering/ui/hud_paperdoll.ui.ts`, `src/styles/hud.css`)**: Aligned the 5 equipment slots (`HEAD`, `MAIN`, `OFF`, `BODY`, `ACC`) and 5 `[1]–[5]` quick-belt slots into a `5×2` grid of `44×44px` recessed iron/stone sockets (`inset 2px 2px 0 #000`) with gilded brass framing on equipped/filled items.

---

# 🚀 Phase 13: Pluggable Ruleset Cartridge Architecture & `classic` Extraction _(Branch: `master`)_

**Goal:** Transform the engine into a multi-ruleset "Console + Cartridge" architecture following the **Rule of Three**. Extract the existing Milestones 1–81 mechanics into the `"classic"` ruleset cartridge (`src/rulesets/classic/`), establish the Domain-Driven `RulesetContract` dependency-injection boundary, and upgrade the game/editor UX to `New Game -> Ruleset Selection -> Campaign Selection` on `master` before branching individual ruleset cartridges.

## 🟢 Milestone 82: Domain-Driven `RulesetContract`, Component Namespacing & DI Registry (Completed)

Define the explicit runtime contract between the ruleset-agnostic Console Engine (`src/core/`, `src/map/`, `src/systems/`, `src/rendering/`) and pluggable Ruleset Cartridges (`src/rulesets/<rulesetId>/`).

- [x] **Ruleset Contract & Port Interfaces (`src/types/ruleset.types.ts`, `src/rulesets/ruleset.types.ts`)**: Define `RulesetId` (`'classic' | 'dnd35e'`), `RulesetMetadata` (name, description, tactical features, supported campaign schema version), and the `RulesetContract` interface covering:
  - _Entity Hydration & Validation Ports_: `validateCampaignRuleset()`, and ruleset-scoped view group descriptors (`getEditorViewGroups()`) for the Campaign Editor.
  - _Combat, Check & Damage Resolution Ports_: `resolveMeleeAttack()`, `processDamage()`, `grantActorXp()`, and `getEffectiveActorStats()`.
  - _UI & Presentation Ports_: `projectHudVitals()` and `getEditorViewGroups()`.
- [x] **Runtime Cartridge Registry & DI Lookup (`src/rulesets/registry.ts`)**: Implement `registerRuleset(contract)`, `getRuleset(rulesetId): RulesetContract`, `getAllRulesets()`, and `getActiveRuleset(state: GameState): RulesetContract` (resolved from `state.campaign.manifest.rulesetId`), eliminating raw ruleset `switch` statements in core engine loops.
- [x] **ECS Component Slice Isolation (`src/types/components.types.ts`)**: Added `ComponentType.RulesetData = 'RulesetData'` and `RulesetDataComponent` (`rulesetId: RulesetId`, `data: Readonly<Record<string, unknown>>`) so `classic` and `dnd35e` never pollute a single monolithic `CombatStatsComponent` with dozens of optional fields under `exactOptionalPropertyTypes: true`.

## 🟢 Milestone 83: `classic` Ruleset Cartridge Extraction (`src/rulesets/classic/`) (Completed)

Encapsulate the existing Milestones 1–81 combat, progression, status, and character-sheet implementation into the canonical `"classic"` cartridge with zero behavioral regressions.

- [x] **`classic` Combat, Stats & Progression Adapter (`src/rulesets/classic/classic_combat.ts`, `classic_stats.ts`, `classic_ruleset.ts`)**: Moved the existing flat `ATK - DEF` combat formula, level/XP progression, damage pipeline, and equipment stat aggregation behind the `classic` `RulesetContract` implementation (`classicRulesetContract`).
- [x] **`classic` UI & Editor Descriptors (`src/rulesets/classic/classic_stats.ts`, `classic_ruleset.ts`)**: Bound HUD `ATK / DEF` socket projection (`projectClassicHudVitals`) and Campaign Editor view groups to `"classic"`.
- [x] **Core Loop Delegation & Zero-Regression Audit (`src/utils/stats.ts`, `src/systems/combat.system.ts`, `src/systems/damage.system.ts`, `src/systems/death.system.ts`, `src/rendering/ui/hud.ui.ts`)**: Routed `getEffectiveStats()`, `processMeleeAttackIntent()`, `processDamageSystem()`, `grantXp()`, and `renderPlayerStats()` through `getActiveRuleset(state)` and verified that all existing unit/integration tests and campaigns (`default`, `megacampaign`, `shroudgarde`) pass `./verify.sh` with 0 errors.

## 🟢 Milestone 84: `New Game -> Ruleset Selection -> Campaign Selection`, Editor Scoping & `dnd35e` Skeleton (Completed)

Surface ruleset selection to players and campaign authors and register the `dnd35e` cartridge entry point before branching `DND35`.

- [x] **Campaign Manifest `rulesetId` Binding (`src/types/campaign/meta.ts`, `public/data/campaigns.json`, `public/data/campaigns/*/manifest.json`)**: Added `rulesetId: RulesetIdSchema.default('classic')` to `CampaignManifestSchema` and `CampaignRegistryEntrySchema` and tagged `default`, `megacampaign`, and `shroudgarde` as `"classic"`.
- [x] **Two-Stage Title Screen Flow (`index.html`, `src/rendering/ui/menus.ui.ts`, `src/core/session_controller.ts`)**: Upgraded the New Game flow to **New Game $\rightarrow$ Ruleset Selection (`Classic Roguelike` vs. `Dungeons & Dragons 3.5e (SRD)`) $\rightarrow$ Campaign Selection** (filtering available campaigns by the chosen `rulesetId` via `UIMode.RulesetSelect`).
- [x] **Ruleset-Scoped Campaign Editor & `dnd35e` Cartridge Skeleton (`src/rendering/editor/editor_toolbar.ts`, `src/rendering/editor_ui.ts`, `src/editor/campaign_validator.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`)**: Added the `#editor-ruleset-badge` indicator in the Campaign Editor toolbar, scoped editor view groups and deep campaign validation to the active ruleset, and registered the `dnd35e` cartridge skeleton (`dnd35eRulesetContract` projecting `BAB` and `AC` HUD sockets) ready for feature development on the `DND35` branch.

---

# 🚀 Phase 14: D&D 3.5e Cartridge Layer 1 — Core Math, Dice, Ability & Typed Modifier Engine _(Branch: `DND35`)_

**Goal:** Implement the foundational D&D 3.5e mathematical primitives inside `src/rulesets/dnd35e/`: seeded `d20` / `NdX+C` expressions, abstract multiplier rules, the 6-Ability Score / Nonability / Damage / Drain model, and the 18-type Bonus Stacking Resolver.

## 🟢 Milestone 85: Seeded Dice Expression Evaluator, `d20` Bounds & D&D Multiplier Math (Completed)

Establish deterministic dice and rounding primitives in `src/rulesets/dnd35e/math/`.

- [x] **Seeded `NdX+C` & Roll-Keep Expression Evaluator (`src/rulesets/dnd35e/math/dice.ts`)**: Parse and roll arbitrary dice expressions (`1d8+3`, `2d6`, `4d6kh3`) through `src/core/rng.ts`, returning `DiceRollResult` (`total`, `rolls: ReadonlyArray<number>`, `keptRolls`, `flatModifier`, `expression`) for combat log and inspect breakdowns.
- [x] **Configurable `d20` Roll Primitive (`rollD20` in `src/rulesets/dnd35e/math/dice.ts`)**: Implement `D20RollMode` (`'attack' | 'save' | 'skill_check' | 'ability_check' | 'caster_level_check' | 'initiative'`), enforcing natural `1` automatic failure and natural `20` automatic success _only_ for `'attack'` and `'save'` modes (`/docs/rules/core_mechanics.md`).
- [x] **D&D Floor Rounding & Abstract Multiplier Combinator (`src/rulesets/dnd35e/math/multipliers.ts`)**: Implement universal floor rounding (`Math.floor`) and `combineAbstractMultipliers(multipliers: ReadonlyArray<number>): number` enforcing $M_{\text{total}} = 1 + \sum (M_i - 1)$ (so two $\times 2$ modifiers combine into $\times 3$, and $\times 2 + \times 1.5 \rightarrow \times 2.5$) vs. `combineRealWorldMultipliers()` (sequential multiplication for weight, distance, and light radius per `/docs/rules/combat/multiplying.md`).

## 🟢 Milestone 86: Six-Ability Score Model, Nonabilities (`null`) & Ability Damage/Drain State (Completed)

Implement the D&D 3.5e ability score model in `src/rulesets/dnd35e/abilities.ts` and `src/rulesets/dnd35e/types/dnd35e.types.ts`.

- [x] **Ability Score Component & Modifier Formula (`AbilityScoresRecord`)**: Store `Record<AbilityId, AbilityScoreState>` (`str`, `dex`, `con`, `int`, `wis`, `cha`) with `{ base: number | null, inherentBonus: number, damage: number, drain: number, tempPenalty: number }` and compute $\text{Mod} = \lfloor (\text{EffectiveScore} - 10) / 2 \rfloor$.
- [x] **Nonability (`null`) vs. Score `0` Collapse Semantics**:
  - When `base === null` (Nonability `—`): return modifier `+0`, block Ability Damage/Drain/Penalties to that ability, grant Fortitude save immunity (unless `affectsObjects: true`) and route `Concentration` checks to `CHA` when `CON === null` (Undead/Constructs), and grant mind-affecting immunity when `INT === null`.
  - When an active score drops to `0` from Damage/Drain: apply `Dead` if `CON <= 0`, `Paralyzed`/`Helpless` if `STR <= 0` or `DEX <= 0`, and `Unconscious` if `INT <= 0`, `WIS <= 0`, or `CHA <= 0` (`/docs/rules/special-abilities/ability-score-loss.md`).
- [x] **Temporary Penalty Floor vs. Damage/Drain Tracking**: Enforce that temporary Ability Penalties (`Ray of Enfeeblement`, `Fatigued`, `Entangled`) cannot reduce an effective ability score below `1`, whereas `damage` ($\lfloor \text{damage}/2 \rfloor$ penalty, heals `1 pt/day` on 8-hour rest) and `drain` (permanent reduction) can reduce effective scores to `0`.

## 🟢 Milestone 87: Typed Bonus Stacking Resolver & Contextual Stat Queries (Completed)

Build the query-time 18-type modifier stacking engine in `src/rulesets/dnd35e/modifiers.ts`.

- [x] **Typed Modifier Collector & Stacking Matrix (`resolveTypedModifiers`)**: Group active `StatModifier` entries by `BonusType` (`alchemical`, `armor`, `circumstance`, `competence`, `deflection`, `dodge`, `enhancement`, `inherent`, `insight`, `luck`, `morale`, `natural_armor`, `profane`, `racial`, `resistance`, `sacred`, `shield`, `size`, `untyped`).
  - Apply `Math.max` per non-stacking positive bonus type; sum `dodge` (unless `loseDexToAC`), differently-sourced `circumstance`, `untyped`, and all penalties (`value < 0`).
  - Fold compound `armor_enhancement`, `shield_enhancement`, and `natural_armor_enhancement` into their parent `armor`/`shield`/`natural_armor` bonus before comparing sources; treat Masterwork weapon `+1` attack as an `enhancement` bonus so it never stacks with magical weapon enhancement (`/docs/rules/combat/armor-class.md`).
  - Support dynamic suppression (`Antimagic Field` suppresses `magical`, `spell`, `su`, and `sp` source tags at query time without mutating stored components).
- [x] **Contextual Stat & AC Triplet Query Engine (`computeEffectiveAC`)**: Compute `fullAC`, `touchAC` (stripping `armor`, `shield`, `natural_armor` and their enhancements), and `flatFootedAC` (stripping positive `DEX` and `dodge` bonuses unless the entity has `Uncanny Dodge`), plus itemized `ACBreakdownDTO` tooltips for the HUD and inspect panel.

---

# 🚀 Phase 15: D&D 3.5e Cartridge Layer 2 — Progression Curves, Entity Chassis & Check Resolution _(Branch: `DND35`)_

**Goal:** Build the mathematical curve evaluators for Base Attack Bonus, Base Saving Throws, Hit Dice/Level aggregation, generic Skill/Ability/Opposed check resolution, and prerequisite AST validation inside `src/rulesets/dnd35e/`.

## 🟢 Milestone 88: Progression Curve Evaluators & Multi-Source Hit Dice / Level Chassis (Completed)

Provide pure mathematical progression curves in `src/rulesets/dnd35e/progression.ts` that any class or creature type definition in JSON can reference.

- [x] **Base Attack Bonus (`BAB`) & Iterative Step-Down Evaluators**: Implement `full` ($L$), `three_quarters` ($\lfloor 0.75L \rfloor$), and `half` ($\lfloor 0.5L \rfloor$) BAB curve formulas and `getIterativeBabSequence(totalBab): ReadonlyArray<number>` returning `[B, B-5, B-10, B-15]` (capped at 4 iterative attacks while $B - 5k \ge 1$; temporary attack bonuses never grant extra iterative attacks).
- [x] **Base Saving Throw Curve Evaluators**: Implement `good` ($2 + \lfloor L/2 \rfloor$) and `poor` ($\lfloor L/3 \rfloor$) progression formulas for `Fortitude`, `Reflex`, and `Will`.
- [x] **Multi-Source Hit Dice (`HD`) & Effective Character Level (`ECL`) Aggregator**: Sum `racialHitDice` and `classLevels` into unified `totalHD`, `totalBab`, base saves, XP thresholds ($\frac{\text{ECL}(\text{ECL}-1)}{2} \times 1000$), general feat entitlement ($\lfloor \text{HD} / 3 \rfloor + 1$), ability increase entitlement ($\lfloor \text{HD} / 4 \rfloor$), and Hit Point pools ($d4, d6, d8, d10, d12$ + `CON` mod per HD, minimum `1` HP/HD, maximized at 1st HD).

## 🟢 Milestone 89: Generic Skill Check, Ability Check, Opposed Roll & Prerequisite Engine (Completed)

Unify non-combat and tactical check resolution in `src/rulesets/dnd35e/skills.ts` and `src/rulesets/dnd35e/prerequisites.ts`.

- [x] **Skill & Ability Check Resolver (`resolveSkillCheck`)**:
  - Support half-rank storage (`0.5` per skill point on cross-class skills) while using whole ranks ($\lfloor \text{Ranks} \rfloor$) for check rolls: $d20 + \lfloor \text{Ranks} \rfloor + \text{KeyAbilityMod} + \text{Synergy} + \text{TypedBonuses} + (\text{ACP} \times \text{acpMultiplier})$ against static DCs.
  - Enforce `trainedOnly` gates ($\lfloor \text{Ranks} \rfloor < 1 \rightarrow$ blocked), rank caps ($\text{HD} + 3$ class vs. $(\text{HD} + 3)/2$ cross-class), declarative 5-rank Synergy bonuses (`+2` untyped when $\lfloor \text{Ranks} \rfloor \ge 5$), and `acpMultiplier: 0 | 1 | 2` (handling Swim's `2 × ACP` per `/docs/rules/skills/skill-basics.md`).
- [x] **Opposed Check & `Take 10 / Take 20` Mechanics (`resolveOpposedCheck`)**: Resolve symmetric opposed rolls (ties broken by higher total modifier, then seeded `rng` coin flip) and threat-gated `Take 10` (blocked when threatened/distracted or on `Use Magic Device`) and `Take 20` (blocked when failure carries a penalty/trap trigger; consumes $20\times$ action duration).
- [x] **Generic Prerequisite AST Evaluator (`evaluatePrerequisiteAST`)**: Validate recursive requirement trees (`and`, `or`, `not`, `min_ability`, `min_bab`, `min_skill_ranks`, `has_feat`, `has_tag`, `min_caster_level`, `size_in`) for feat selection, item usage, and Campaign Editor validation.

---

# 🚀 Phase 16: D&D 3.5e Cartridge Layer 3 — Spatial Grid, Footprint/Reach, Cover & Multi-Spectrum Senses _(Branch: `DND35`)_

**Goal:** Implement D&D 3.5e 5-ft tactical geometry, reach rings, cover/flanking raycasting, and multi-spectrum senses in `src/rulesets/dnd35e/spatial/`.

## 🟢 Milestone 90: 5-Foot Grid Metric, `1-2-1-2` Diagonals, Multi-Tile Footprints & Reach Rings (Completed)

Enforce tabletop spatial geometry in `src/rulesets/dnd35e/spatial/grid_geometry.ts`.

- [x] **`1-2-1-2` Diagonal Distance Metric & Hard-Corner Blocking (`measureDnD35DistanceFt`, `isDiagonalStepBlockedByHardCorner`)**: Alternate diagonal step costs (`5 ft`, `10 ft`, `5 ft`, `10 ft` via $\text{orth} + \lfloor 1.5 \times \text{diag} \rfloor$) and block diagonal movement/melee across any tile corner adjacent to an impassable wall.
- [x] **9-Tier Creature Size Matrix & $N\times N$ Footprints (`SIZE_METRICS`, `computeFootprintSquares`)**:
  - Support `Large` ($2\times 2$), `Huge` ($3\times 3$), `Gargantuan` ($4\times 4$), and `Colossal` ($6\times 6$) footprints alongside `Tiny`, `Diminutive`, and `Fine` (`0 ft` natural reach: they do not threaten adjacent squares and must enter a target's tile to make a melee attack).
- [x] **Threatened Reach Rings & Dead Zones (`computeThreatenedSquares`)**: Compute threatened squares from `[minReachFt, maxReachFt]` (distinguishing `Large (tall)` `[5, 10]` from `Large (long)` `[5, 5]`, and reach weapons `[10, 10]` with adjacent dead zones unless `hasFlexibleReach: true`).

## 🟢 Milestone 91: Cover, Soft Cover, Flanking & Line-of-Effect Raycasting (Completed)

Derive tactical positioning modifiers directly from grid geometry in `src/rulesets/dnd35e/spatial/cover_senses.ts`.

- [x] **Corner-to-Corner Cover & Soft Cover Raycaster (`evaluateCover`)**:
  - Grant `Cover` (`+4` AC, `+2` Reflex saves, and **prevent executing Attacks of Opportunity** against the covered target), `Improved Cover` (`+8` AC, `+4` Reflex), and `Total Cover` (blocks Line of Effect).
  - Grant creature-interposed `Soft Cover` (`+4` AC vs. ranged attacks, no Reflex bonus, does not block AoOs).
- [x] **Flanking Geometry Resolver (`isFlankingTarget`)**: Grant `+2` melee attack bonus when an attacker and an allied combatant who **actively threatens** the defender occupy opposite sides or opposite corners across the defender's center.

## 🟢 Milestone 92: Illumination States, Multi-Spectrum Senses & Concealment Miss-Chance (Completed)

Decouple ambient lighting from observer sensory capabilities in `src/rulesets/dnd35e/spatial/cover_senses.ts`.

- [x] **Per-Tile Illumination & Multi-Spectrum Sensory Resolver (`evaluateConcealmentAndSenses`)**: Evaluate `Bright`, `Shadowy` (`20%` Concealment), and `Darkness` (`50%` Total Concealment) across `lowLightVision`, `darkvisionRangeFt`, `blindsenseRangeFt`, `blindsightRangeFt`, `tremorsenseRangeFt`, and `scentRangeFt`.
- [x] **Concealment (`20%`) & Total Concealment (`50%`) Combat & AoO Gating**: Compute net Concealment miss-chance % for any attacker-defender pair, enforce `Blind-Fight` miss-chance re-roll hooks, and **prohibit executing Attacks of Opportunity against any target with Total Concealment (`50%`)**.

---

# 🚀 Phase 17: D&D 3.5e Cartridge Layer 4 — Round Lifecycle, 5-Tier Action Economy & Interrupt (`AoO`) Engine _(Branch: `DND35`)_

**Goal:** Reconcile D&D 3.5e's 6-second tactical round, 5-tier action economy (`Full-Round`, `Standard`, `Move`, `Swift`, `Immediate`), and LIFO Pre-Action Attack of Opportunity (`AoO`) interrupts with responsive grid-roguelike movement.

## 🟢 Milestone 93: 6-Second Combat Round Lifecycle, Initiative, 5-Tier Action Budget & Swift/Immediate Debt (Completed)

Manage round transitions and granular action/movement budgets in `src/rulesets/dnd35e/action_economy.ts`.

- [x] **5-Tier Action Budget, Swift vs. Immediate Cross-Turn Debt & Action Substitutions (`DnD35ActionBudget`)**:
  - Track `standardRemaining`, `moveRemaining`, `movementRemainingFt`, `swiftRemaining`, `immediateUsedOffTurn`, `fiveFootStepAvailable`, and `distanceMovedThisRoundFt`.
  - Enforce `Immediate` off-turn debt consuming the actor's `Swift` action on their next turn, `Standard -> Move` downgrades, and `5-Foot Step` gating (`distanceMovedThisRoundFt === 0` and non-difficult terrain).

## 🟢 Milestone 94: LIFO Pre-Action Interrupt Stack & Attack of Opportunity (`AoO`) Pipeline (Completed)

Allow threatening entities to interrupt provoking actions before primary execution in `src/rulesets/dnd35e/action_economy.ts`.

- [x] **LIFO Reaction Stack & Per-Opportunity / Movement Deduplication (`filterAndOrderAoOReactors`)**:
  - Order reactions in **Last-In, First-Out (LIFO)** order bounded by `MAX_AOO_CHAIN_DEPTH = 4`.
  - Enforce `Combat Reflexes` (`max(1, 1 + dexMod)` AoOs and flat-footed AoO permission), Cover/Total Concealment suppression, **One AoO Per Opportunity**, and **Movement Provocation Deduplication** per round.

---

# 🚀 Phase 18: D&D 3.5e Cartridge Layer 5 — Physical Combat, Maneuvers, Typed Damage/DR & Vitality _(Branch: `DND35`)_

**Goal:** Implement full D&D 3.5e attack sequences, two-weapon/natural weapon matrices, multi-step special combat maneuvers, typed damage mitigation (`DR`, Energy Resistance, Object Hardness), `-1..-9 / -10` vitality, saving throws, and canonical conditions in `src/rulesets/dnd35e/combat/`.

## 🟢 Milestone 95: Attack Roll, Critical Confirmation, Iterative/TWF/Natural Weapons & Encumbrance Solver (Completed)

Implement physical attack sequences and equipment constraints in `src/rulesets/dnd35e/combat/attack_resolver.ts`.

- [x] **AC Triplet Targeting & Critical Confirmation Pipeline (`resolveAttackRoll`)**: Resolve Concealment miss-chance % (with `Blind-Fight` re-roll), roll $d20 + \text{AtkBonus} \ge \text{TargetAC}$, check `critThreatMin`, roll Critical Confirmation, and multiply base weapon dice + flat bonuses using `combineAbstractMultipliers` while leaving extra/precision dice unmultiplied (and stripping precision dice against concealment or crit-immune targets).
- [x] **Full Attack Iteratives, Two-Weapon Fighting & Natural Weapons (`buildFullAttackSequence`)**: Apply TWF penalties (`-6/-10`, `-4/-4` light, `-2/-2` TWF + light), handedness `STR` multipliers (`1.5x` two-handed, `0.5x` off-hand, `1.0x` negative `STR`), and secondary natural weapon penalties (`-5` or `-2` with `Multiattack`).
- [x] **Carrying Capacity & Encumbrance Solver (`computeEncumbranceState`)**: Compute Light/Medium/Heavy load thresholds from `STR` and size category, enforcing Max DEX, ACP, and encumbered speed (`30 ft -> 20 ft`).

## 🟢 Milestone 96: Special Combat Maneuvers, Typed Damage Mitigation (`DR`, Resistance, Hardness), Vitality & Saves (Completed)

Implement maneuvers, damage mitigation, and condition state machines in `src/rulesets/dnd35e/combat/damage_vitality.ts` and `maneuvers_conditions.ts`.

- [x] **Multi-Step Special Combat Maneuvers (`resolveCombatManeuver`)**: Implement the 4-step maneuver pipeline (Provocation check, Preliminary Touch Attack, Opposed Roll with `4 × sizeRank` special size modifiers, and `-20` single-limb `Improved Grab`) for `Trip`, `Bull Rush`, `Disarm`, `Sunder`, `Overrun`, `Grapple`, and `Feint`.
- [x] **Typed Damage Mitigation (`mitigateIncomingDamage`)**: Evaluate Immunity (`0x`), Vulnerability (`+50%`), boolean `DamageReductionRule` (automatically suppressing secondary injury riders when `DR` reduces physical damage to `0`), Energy Resistance, and Object Hardness.
- [x] **Lethal vs. Nonlethal HP, Dying (`-1..-9`) & Condition Escalation (`evaluateVitalityStatus`, `rollDyingStabilization`, `resolveSavingThrow`, `applyConditionWithEscalation`)**: Track `Disabled` (`0 HP`), `Dying` (`-1..-9 HP` with `10%` stabilization), `Dead` (`-10 HP`, or `0 HP` for `CON: null` Undead/Constructs), `Evasion`/`Improved Evasion` saves, and condition escalation (`Shaken -> Frightened -> Panicked`, `Fatigued -> Exhausted`).

---

# 🚀 Phase 19: D&D 3.5e Cartridge Layer 6 — Vancian/Spontaneous Spellcasting, AoE Geometry & 8-Hour Rest _(Branch: `DND35`)_

**Goal:** Build the apex `dnd35e` systems for `Ex`/`Sp`/`Su` capabilities, Vancian prepared vs. spontaneous spellcasting, Line-of-Effect AoE geometry, and roguelike 8-hour rest & open-slot preparation in `src/rulesets/dnd35e/magic/`.

## 🟢 Milestone 97: Capability Classification (`Ex`/`Sp`/`Su`), Vancian/Spontaneous Engine & 7-Step Cast Pipeline (Completed)

Unify spells, supernatural/spell-like abilities, and AoE templates in `src/rulesets/dnd35e/magic/spellcasting.ts` and `aoe_rest.ts`.

- [x] **Capability Classification Matrix & Bonus/Spontaneous Slots (`CAPABILITY_RULES`, `computeBonusSpellSlots`, `convertPreparedSlotSpontaneously`)**: Enforce `Spell / Ex / Sp / Su` rules, minimum casting ability gate ($\text{Score} \ge 10 + L$), bonus daily spell slots ($\lfloor (\text{Mod} - L + 4)/4 \rfloor$ for $L \ge 1$, `0` for cantrips), and spontaneous cure/inflict conversion.
- [x] **7-Step Cast Resolution & Line-of-Effect AoE Geometry (`resolveCastPipeline`, `computeAoEAffectedSquares`)**: Execute Antimagic/Silence check, Deafened 20% verbal / Arcane Spell Failure %, Cast Defensively ($\text{DC } 15 + L$) or AoO + damage Concentration ($\text{DC } 10 + \text{Dmg} + L$), `Burst` / `Spread` / `Cone` / `Line` AoE geometry, Spell Resistance ($d20 + \text{CL} \ge \text{SR}$), and Saving Throw DC ($10 + L + \text{KeyMod}$).

## 🟢 Milestone 98: Roguelike 8-Hour Rest, Recent-Cast Retention & 15-Minute Open Slot Preparation (Completed)

Connect tabletop recovery mechanics to roguelike dungeon pacing in `src/rulesets/dnd35e/magic/aoe_rest.ts`.

- [x] **8-Hour Recent Cast Retention & Open Slot Preparation (`resolveEightHourRest`, `prepareOpenSpellSlot`)**: Enforce the **Recent Casting Limit** (`restCompletionTurn - castTimestampTurn < 4800` rounds cannot be refreshed), 15-minute (`150` rounds) open-slot preparation, natural HP healing ($\text{1 HP} \times \text{Level}$), and `1 pt` Ability Damage recovery.

---

# 🚀 Phase 20: D&D 3.5e Content Showcase Campaign & Cartridge Integration _(Branch: `DND35` -> Merge to `master`)_

**Goal:** Wire the 6-Layer D&D 3.5e engine into `dnd35eRulesetContract`, provide SRD 3.5e archetypes and the `dnd35e-crypt` showcase campaign, and verify 100% green checks across the 8-step verification pipeline.

## 🟢 Milestone 99: SRD Archetype Registry, `dnd35eRulesetContract` Integration & `dnd35e-crypt` Showcase Campaign (Completed)

Deliver the playable D&D 3.5e showcase campaign and cartridge integration in `src/rulesets/dnd35e/` and `public/data/campaigns/dnd35e-crypt/`.

- [x] **SRD 3.5e Archetype Registry & `dnd35eRulesetContract` Integration (`src/rulesets/dnd35e/srd_archetypes.ts`, `srd_registry.ts`, `dnd35e_ruleset.ts`)**: Wired `computeDnD35eEffectiveStats`, `resolveDnD35eMeleeAttack` ($d20 + \text{Atk} \ge \text{AC}$, crit confirmation, weapon dice + STR), `processDnD35eDamage` (`DR 5/bludgeoning`, Energy Resistance, `-1..-9 / -10` vitality, `CON: null` Undead 0 HP destruction), `grantDnD35eXp` (triangular XP table), and `projectDnD35eHudVitals` (`ECL`, `BAB`, `Full AC`).
- [x] **Playable `dnd35e-crypt` Showcase Campaign & 6-Layer Test Suite (`public/data/campaigns/dnd35e-crypt/`, `tests/dnd35e_cartridge.test.ts`)**: Registered _"The Sunless Reliquary (SRD 3.5e)"_ under `"rulesetId": "dnd35e"` and verified all 6 layers (`Milestones 85–99`) in `tests/dnd35e_cartridge.test.ts` and `./verify.sh`.

## 🟢 Milestone 100: Three-Tier Separation & Per-Cartridge System Content Schemas (Completed)

Formalize the strict 3-tier boundary between the TypeScript Rules Engine (mechanical building blocks), declarative System Content ("Core Rulebooks" shared across all campaigns of a ruleset), and declarative Campaign Content ("Adventure Modules").

- [x] **Per-Cartridge System Content Schemas (`src/rulesets/dnd35e/types/dnd35e_system.types.ts`, `src/types/campaign/system_content.ts`, `src/types/campaign.types.ts`)**: Isolated ruleset-specific schemas (`DnD35ArchetypeSchema`, `DnD35ClassSchema`, `DnD35SkillSchema`, `DnD35FeatSchema`, `DnD35SpellSchema`) inside `src/rulesets/dnd35e/types/`, keeping the shared `CampaignDataSchema.systemContent` as an opaque/generic ruleset dictionary (`Record<string, unknown>`) to preserve clean cartridge boundaries without schema contamination.
- [x] **Contract-Driven System File Manifests & Parsing (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`, `src/rulesets/classic/classic_ruleset.ts`)**: Extended `RulesetContract` with `getSystemContentFiles()` and `parseSystemContent()`, enabling each cartridge to authoritatively declare its own system files and validate them against internal schemas. Removed dummy `feats.json` and `spells.json` from `classic/`.
- [x] **Declarative System Content Registries (`public/data/rulesets/dnd35e/`, `public/data/rulesets/classic/`)**: Extracted all SRD 3.5e archetypes (`player`, `skeleton`, `wolf`, `ogre`, `troll`, `default_creature`), core classes (`fighter`, `rogue`, `cleric`, `wizard`), skills, feats, and spells into pure declarative JSON under `public/data/rulesets/dnd35e/` and deleted the hardcoded `src/rulesets/dnd35e/srd_archetypes.ts` module.
- [x] **Two-Layer Data Inheritance Pipeline (`src/core/loader.ts`, `tests/helpers.ts`, `scripts/run-validator.ts`, `scripts/bootstrap-campaign.ts`, `src/rulesets/dnd35e/srd_registry.ts`)**: Updated the runtime loader, headless test fixture loader, and CLI campaign validator to load and validate `public/data/rulesets/<rulesetId>/` system content dynamically via `ruleset.getSystemContentFiles()` beneath `public/data/campaigns/<campaignId>/` campaign content (`{ ...systemCategory, ...campaignCategory }`), allowing campaigns to inherit or override system-level archetypes, items, entities, and statuses seamlessly.

## 🟢 Milestone 101: Campaign Editor Ruleset Cartridge Parity & Developer Tooling Integration (Completed)

Bring the top-tier Campaign Creator (`src/editor/`, `src/rendering/editor/`, and `src/rendering/ui/`) to 100% parity with the 2-tier (`Ruleset -> Campaign`) and 3-tier (`Rules Engine -> System Content -> Campaign Content`) architecture.

- [x] **Ruleset-Aware Campaign Creation Modal (`src/rendering/editor/editor_toolbar.ts`, `src/editor/workspace_file_service.ts`)**: Replaced the legacy binary confirmation prompt with a 2-step modal dialog allowing authors to select their target Ruleset (`🐉 D&D 3.5e` or `⚔️ Classic`) and starting template (`Blank Slate` seeded with ruleset archetypes, or clone an existing campaign like `dnd35e-crypt` or `default`).
- [x] **Bundled Disk Campaign Browser on Workspace Splash (`src/rendering/editor/editor_workspace.ts`)**: Upgraded the welcome/empty screen to present both saved browser IndexedDB workspaces and disk campaigns fetched via `loadCampaignRegistry()`, organized neatly by ruleset with 1-click loading into the editor.
- [x] **Dynamic ViewGroup Resolution (`src/rendering/editor/editor_sidebar.ts`, `src/rendering/editor/editor_workspace.ts`)**: Replaced static array lookups with `getRuleset(doc.manifest?.rulesetId).getEditorViewGroups(VIEW_GROUPS)` across sidebar and workspace tabs so ruleset-specific views and tabs render without desync.
- [x] **System Archetype Reference Resolution (`src/rendering/ui/ui_utils.ts`)**: Added `archetypeId` option resolution in `getReferenceOptions()` pulling keys from `doc.systemContent.archetypes` with the `[ARCHETYPE]` badge, giving entity forms guided auto-complete dropdowns instead of raw text inputs.
- [x] **Automated Tier 2 System Content Re-Hydration (`src/core/loader.ts`, `src/editor/workspace_file_service.ts`, `src/rendering/ui/zod_form_renderer.ts`)**: Exported `loadRulesetSystemContent(rulesetId)` from `loader.ts` and wired automated re-hydration during blank campaign creation, ZIP package extraction, and runtime ruleset switches in the Manifest form.

---

# 🚀 Phase 21: Pre-Content Engine & Cartridge Primitives (Console Reuse + Cartridge Mechanics) _(Branch: `DND35`)_

**Goal:** Implement the 18 missing primitives (`PRIM-1.1` through `PRIM-5.1`) isolated during the Pass 2 System Content Audit and Wave 3 _Incursion_ Comparative Analysis (`docs/audits/dnd35e_rules_audit.md`) before authoring large-scale SRD content. In strict accordance with **AGENTS.md Rule 16** and **DECISIONS.md #10** (_Generic Console Systems over Cartridge Silos_), generalizable primitives are elevated to the shared Core Console (`src/types/`, `src/systems/`), while tabletop-specific math and schema rules reside in the D&D 3.5e Cartridge (`src/rulesets/dnd35e/`).

### Architectural Boundary Matrix (Console vs. Cartridge vs. System Content)

| Capability / Primitive | Target Tier | Architectural Location | Rationale (AGENTS.md Rules 16–18 & DECISIONS.md #7/#10–#12) |
| :--- | :---: | :--- | :--- |
| **Tag-Based Conditional Modifiers (`PRIM-1.7`)** | **Console + Cartridge** | `src/systems/reaction.system.ts` (`getEntityMatcherData`) + `src/rulesets/dnd35e/modifiers.ts` | Entity/effect tag matching (`targetTagsAll`, `targetTagsAny`, `effectTagsAny`) is ruleset-agnostic; 18-type bonus stacking remains in `dnd35e`. |
| **Layered Property & Stat Overlays (`PRIM-1.5`, `PRIM-2.3`)** | **Console + Cartridge** | `OverlayStackComponent` / property projection in `src/types/` + `src/rulesets/dnd35e/` | Composable, non-destructive override/modifier layers (Templates, *Wild Shape*, *Polymorph*, *Enlarge Person*) apply to any symmetrical Actor without mutating base state. |
| **Anatomical Equipment Slot Topologies (`M105`)** | **Console + Content** | `EquipmentSlotInstance[]` in `src/types/components.types.ts` + `EquipmentSlotEnum` in `src/types/campaign/item.ts` | Supports arbitrary actor anatomies natively (2-armed humanoid, 0-handed dog/quadruped, 6-armed/0-footed Marilith) via relational slot arrays rather than hardcoded human slot keys. |
| **Standing Tactical Doctrines & Immediate Reactions (`PRIM-3.1`, `PRIM-3.2`)** | **Console + Content** | `TacticalDoctrineComponent` in `src/types/components.types.ts` + declarative JSON `doctrineDescriptor` / `reactionDescriptor` | Eliminates modal `yn()` popups mid-combat across all rulesets and preserves RTwP flow; HUD dynamically renders sliders/toggles from active feats/abilities. |
| **Rechargeable Resource Pools (`PRIM-2.2`)** | **Console** | `ResourcePoolComponent` in `src/types/components.types.ts` | Named charge pools (`rage`, `turn_undead`, `smite`, `ki`, `stamina`, `luck`) with configurable refresh cycles (`round`, `encounter`, `rest_8h`) apply to any RPG ruleset. |
| **Persistent & Entity-Attached Spatial Fields (`PRIM-4.2`)** | **Console** | `FieldComponent` in `src/types/components.types.ts` + `src/systems/field.system.ts` | Extends existing Console fields with `attachedEntityId` mobile emanations, duration ticking, and tag-filtered entry/turn-start effects (*Silence*, *Consecrate*, *Cloudkill*). |
| **Multi-Mode Movement (`PRIM-1.2`)** | **Console + Cartridge** | `MovementModes` in `src/types/` & `movement.system.ts` + flight maneuverability in `dnd35e/spatial/` | `land`, `fly`, `swim`, `burrow`, `climb` terrain traversal is shared Console logic; 5-tier D&D flight maneuverability (`perfect`..`clumsy`) stays in the cartridge. |
| **Minion / Companion Lifecycle & Attitude/Faction Routing** | **Console** | `MinionComponent` / `AttitudeComponent` in `src/types/components.types.ts` + `src/systems/ai.system.ts` | Every entity is a symmetrical Actor whose allegiance/behavior is governed by Faction, Attitude (which *Diplomacy* modifies), and optional summon/companion lifecycle rules. |
| **Baseline Combat, Manufactured+Natural/Multi-Limbed Attacks, Maneuvers & Vancian Math (`PRIM-1.3..1.4`, `1.6`, `2.1`, `3.3..3.4`, `4.1`, `4.3..4.4`, `5.1`)** | **Cartridge** | `src/rulesets/dnd35e/` | Pure baseline mathematical laws parameterized by declarative **Modifiers** and **Rule Overrides** (zero hardcoded `hasFeat` branches in baseline resolvers). |
| **Races, Racial HD, Templates, 11 Classes, PrCs, Feats, Skills, Spells, Equipment** | **System Content** | `public/data/rulesets/dnd35e/*.json` | 100% declarative JSON rulebooks that supply modifiers, rule overrides, and composable actor building blocks (`DECISIONS.md` #7, #11, #12). |

## 🟢 Milestone 102: Shared Console Primitives — Tag Matchers, Layered Overlays, Doctrines, Resource Pools, Attached Fields & Minion Lifecycles (Completed)

Elevate reusable building blocks into the ruleset-agnostic Core Engine ("The Console") so both `dnd35e` and future rulesets benefit without code duplication.

- [x] **Console Entity/Effect Tag Matcher Utility (`PRIM-1.7` Core — `src/systems/reaction.system.ts`, `src/types/`)**: Extract and export a pure, zero-allocation helper `matchesTagCondition(state, targetEntityId, effectTags, condition)` leveraging `getEntityMatcherData()` (`targetTagsAll`, `targetTagsAny`, `sourceTagsAny`, `effectTagsAny`) for use by combat resolvers, saving throws, and stat calculators across any cartridge.
- [x] **Console Layered Property/Stat Overlay Engine (`PRIM-1.5` & `PRIM-2.3` Core — `src/types/components.types.ts`)**: Introduce a generic, serializable **Overlay Layer Stack** (`PropertyOverlayLayer`) allowing templates, form changes (*Wild Shape*, *Polymorph*), and temporary effects to non-destructively override or modify specific actor properties (`sizeCategory`, `abilityScores`, `naturalWeapons`, `movementModes`, `suppressedSlotTypes`, `tagsAdd`/`tagsRemove`) in priority order without mutating underlying base components.
- [x] **`TacticalDoctrineComponent` & Declarative Doctrine Schema (`PRIM-3.1` & `PRIM-3.2` Core — `src/types/components.types.ts`)**: Add `ComponentType.TacticalDoctrine = 'TacticalDoctrine'` storing `settings: Readonly<Record<string, boolean | number | string>>` (e.g., `{ power_attack: 4, combat_expertise: 2, cast_defensively: true, auto_aoo: true, auto_deflect_arrows: true }`) and define the declarative `DoctrineDescriptorSchema` (slider bounds, `maxFormula`, stat trade-offs, and immediate reaction toggles) so zero feats or spells are hardcoded into UI or engine loops.
- [x] **`ResourcePoolComponent` & Refresh Lifecycle (`PRIM-2.2` Core — `src/types/components.types.ts`)**: Add `ComponentType.ResourcePool = 'ResourcePool'` storing named pool records `{ poolId, label, current, max, maxFormula, refreshCycle: 'round' | 'encounter' | 'short_rest' | 'rest_8h' }` to track daily/encounter abilities (Rage, Turn/Rebuke Undead, Smite Evil, Bardic Music, Wild Shape, Ki, Stunning Fist, racial spell-like uses).
- [x] **Mobile & Persistent Spatial Field Extensions (`PRIM-4.2` Core — `src/types/components.types.ts`, `src/systems/field.system.ts`)**: Extend `FieldComponent` and `FieldDefinitionSchema` to support `attachedEntityId?: EntityId` (mobile emanations that move with their bearer, such as *Silence* or *Magic Circle Against Evil*), `affectedTagFilter`, `suppressedTags` (e.g., `verbal_casting`, `magical`), and `onEnter` / `onTurnStart` / `onExit` effect hooks.
- [x] **Multi-Mode Movement & Symmetrical Actor/Minion Lifecycle (`PRIM-1.2` Core — `src/types/`, `src/systems/movement.system.ts`, `src/systems/ai.system.ts`)**: Support structured movement speeds `{ land: number, fly?: number, swim?: number, burrow?: number, climb?: number }`, Attitude/Faction-driven AI target selection (where any Actor can be hostile, neutral, or friendly/allied via `AttitudeComponent`), and summon/companion lifespan & floor-transition rules.

## 🟢 Milestone 103: Cartridge Symmetrical Actor Primitives — Subtypes, Declarative Overrides, Manufactured+Natural Attacks, Riders & Templates (Completed)

Complete the symmetrical D&D 3.5e Actor, Combat, Maneuver, and Template mechanical baselines in `src/rulesets/dnd35e/` using declarative modifiers and rule overrides (`DECISIONS.md` #11 & #12).

- [x] **Symmetrical Actor Subtypes & Automatic Tag Projection (`PRIM-1.1` — `src/rulesets/dnd35e/types/dnd35e_system.types.ts`, `srd_registry.ts`)**: Ensure all Actors (PCs, NPCs, creatures) share the exact same chassis schema (`creatureType`, `subtypes`, `tracks` for Racial HD and Class levels, `anatomySlots`, `naturalWeapons`, `movementModes` with `flyManeuverability`), automatically projecting semantic tags (`type:humanoid`, `subtype:goblinoid`, `subtype:orc`, `type:giant`, `type:outsider`) onto `TagsComponent`.
- [x] **Tag-Based Conditional Stat Modifiers & Rule Override Hooks (`PRIM-1.7` Cartridge — `src/rulesets/dnd35e/modifiers.ts`, `combat/`)**:
  - Extend `StatModifier` with `condition?: StatModifierCondition` evaluated via the Console tag matcher to power Dwarf `+1` attack vs. `subtype:orc`/`subtype:goblinoid`, Dwarf/Gnome `+4` dodge AC vs. `type:giant`, Elf `+2` save vs. `school:enchantment`, Ranger Favored Enemy, Smite, and `Bane` weapons.
  - Replace hardcoded `hasFeat(...)` flags in combat and maneuver resolvers with **Declarative Rule Overrides & Parameter Modifiers** (`maneuver:trip:provokes_aoo = false`, `maneuver:trip:followup_attack = true`, `secondary_natural_penalty` modified from `-5` to `-2` by *Multiattack*, `twf_primary_penalty` / `twf_offhand_penalty` modified by the *Two-Weapon / Multiweapon Fighting* feat data).
- [x] **Manufactured + Natural Weapon & Multi-Limbed Full-Attack Baseline (`PRIM-1.3` — `src/rulesets/dnd35e/combat/attack_resolver.ts`)**:
  - Implement the complete SRD **Manufactured and Natural Weapon Fighting** and **Multi-Limbed** baseline:
    1. Pure natural routine: primary natural weapon(s) at full BAB (`1.0x STR` or `1.5x STR` if sole natural weapon) + secondary natural weapons at `BAB + secondary_natural_penalty` (`-5` baseline, `-2` via *Multiattack* modifier, `0.5x STR`).
    2. Combined Manufactured + Natural routine: manufactured weapon in primary hand executes full iterative BAB sequence (plus any off-hand weapon attacks across $N$ extra weapon-bearing limbs, e.g., a 6-armed Marilith), while all natural weapons not occupying those weapon hands are automatically demoted to **secondary natural attacks** (`-5` baseline, `-2` with *Multiattack*, `0.5x STR`) without imposing TWF penalties on the primary manufactured weapon!
- [x] **Post-Hit Special Attack Trigger Hooks & Pounce (`PRIM-1.4` — `src/rulesets/dnd35e/combat/attack_resolver.ts`, `maneuvers_conditions.ts`)**: Wire declarative `onHitTrigger` hooks into existing maneuver/save resolvers (`improved_grab` invoking `resolveGrapple` with override `{ provokesAoO: false }`, wolf `trip` invoking `resolveTrip` with `{ provokesAoO: false, canBeCounterTripped: false }`, `poison` Fortitude save vs. initial/secondary ability damage, `energy_drain` negative levels) and `chargeModifier: 'pounce'` (full attack at the end of a Charge).
- [x] **Symmetrical Inherited & Acquired Actor Templates (`PRIM-1.5` & `PRIM-1.6` — `src/rulesets/dnd35e/progression.ts`, `srd_registry.ts`)**:
  - Implement `applyInheritedTemplate(actorChassis, template)` (`PRIM-1.5`) as a composable diff/overlay applicable to any Actor (e.g., *Fiendish* applied to a baseline Dog or Minotaur, *Half-Dragon* applied to a Human Fighter).
  - Implement `applyAcquiredTemplate(actorChassis, template)` (`PRIM-1.6`) that algorithmically transforms an Actor's Racial/Class `HitDieTrack[]` (e.g., *Skeleton* or *Zombie* converting racial HD to `d12` Undead, stripping class HD where specified, setting `CON: null`, recalculating BAB/saves/HP) both at spawn time and mid-combat when *Animate Dead* is cast on a slain actor.

## 🟢 Milestone 104: Cartridge Class, Form Overlay, Stance & Magic Primitives — ACFs, Wild Shape/Polymorph, Doctrines, Metamagic & Concentration (Completed)

Complete the class feature, layered form transformation, feat doctrine, and spellcasting engine primitives in `src/rulesets/dnd35e/`.

- [x] **Alternate Class Feature (`ACF`) Swap Pipeline & Class Progression Table Schema (`PRIM-2.1` — `src/rulesets/dnd35e/types/dnd35e_system.types.ts`, `progression.ts`)**: Expand `DnD35ClassDefinitionSchema` with level-by-level `featureGrants`, spell slot tables (`spellsPerDay`, `spellsKnown`), and `acfSwaps` (1-for-1 feature replacements at specified class levels, such as *Whirling Frenzy* replacing *Rage* or *Pounce* replacing *Fast Movement*).
- [x] **Polymorph / Wild Shape Layered Actor Overlay & Cartridge Facade (`PRIM-2.3` — `src/rulesets/dnd35e/progression.ts`, `modifiers.ts`)**: Provide a thin Cartridge-level component/service facade (e.g., `WildShapeOverlayComponent` / `projectWildShapeOverlay`) wrapping the Console's **Layered Property/Stat Overlay** engine. Apply *Wild Shape*, *Polymorph*, *Alter Self*, and *Enlarge/Reduce Person* as non-destructive overlay layers that override physical ability scores (`STR`, `DEX`, `CON`), size category, anatomical slots, movement modes, natural armor, and natural weapons from the target Actor archetype while preserving mental scores (`INT`, `WIS`, `CHA`), HP, base saves, and BAB, and marking incompatible equipment slots as `melded/suppressed` (unless tagged `wild_melds_active`).
- [x] **Doctrine Trade-Off Sliders, Reaction Defense Hooks & Full-Attack Modifiers (`PRIM-3.1`, `PRIM-3.2`, `PRIM-3.3` — `src/rulesets/dnd35e/combat/attack_resolver.ts`, `action_economy.ts`)**:
  - Evaluate `TacticalDoctrineComponent` trade-offs in `resolveAttackRoll` and `computeEffectiveAC` (*Power Attack* $1:1$ one-handed / $1:2$ two-handed / $0$ light weapon damage scaling; *Combat Expertise* attack-to-Dodge AC trade-off; *Fighting Defensively* $-4$ atk / $+2$ Dodge AC or $+3$ with 5 ranks in Tumble).
  - Process immediate/once-per-round reaction hooks (`PRIM-3.2`: *Deflect Arrows*, *Snatch Arrows*, Rogue *Defensive Roll*, *Feather Fall*) and full-attack sequence modifiers (`PRIM-3.3`: *Whirlwind Attack* striking every foe in reach, *Rapid Shot* $+1$ ranged attack at $-2$, *Manyshot*, Monk *Flurry of Blows*).
- [x] **Metamagic Runtime Wrapper & Cast Sub-Choices (`PRIM-3.4` — `src/rulesets/dnd35e/magic/spellcasting.ts`)**: Implement `MetamagicPreparedSlot` and extend `CastSpellIntent` with optional `subChoiceId` (for *Resist Energy*, *Protection from [Alignment]*, *Summon Monster* creature choice) and `metamagicFeatIds`, supporting slot level adjustments ($+1$ to $+4$), *Empower Spell* ($\times 1.5$ variable dice), *Maximize Spell* (max variable dice), *Extend Spell* ($\times 2$ duration), *Quicken Spell* (`swift` action, no AoO), *Silent Spell* (strips `verbal`), *Still Spell* (strips `somatic`), and *Heighten Spell* (raises effective spell level and Save DC).
- [x] **Concentration Maintainer, Dispel Magic & Counterspell Hooks (`PRIM-4.1`, `PRIM-4.3`, `PRIM-4.4` — `src/rulesets/dnd35e/magic/spellcasting.ts`, `aoe_rest.ts`)**:
  - Wire existing `resolveConcentrationCheck` into active `Concentration` spells (`PRIM-4.1`), defensive casting, and damage interrupts (`DC 10 + damageTaken + spellLevel`).
  - Implement `resolveDispelCheck(dispellerCL, targetEffectCL, cap)` (`PRIM-4.3`: $1\text{d}20 + \min(\text{CL}, \text{cap}) \ge 11 + \text{targetCL}$) for targeted and area *Dispel Magic* / *Greater Dispel Magic*.
  - Implement readied *Counterspell* interrupt resolution (`PRIM-4.4`: `Spellcraft DC 15 + spellLevel` to identify, expending matching spell or *Dispel Magic* to negate).

## 🟢 Milestone 105: Anatomical Equipment Slot Topologies, Special Materials & Equipment Physics (Completed)

Evolve the Console's `EquipmentSlotInstance` structure and Cartridge extensions to support arbitrary actor anatomies, limb-linked natural/manufactured weapon interactions, and D&D 3.5e material/sizing physics.

- [x] **Evolving Console `EquipmentSlotInstance` & Anatomical Slot Topologies (`src/types/campaign/item.ts`, `src/types/components.types.ts`, `src/rulesets/dnd35e/`)**:
  - Reuse the Console's `EquipmentComponent.slots: EquipmentSlotInstance[]` foundation while extending `EquipmentSlotInstance` at the Console/Cartridge level as needed (e.g., optional `limbGroupId?: string` to link a `held` weapon slot with that limb's `claw`/`slam` natural weapon so the combat resolver knows which limb's natural attack is occupied, `occupiedBySlotId?: string` for two-handed weapon occupation across a pair of hands, and `suppressed?: boolean` when melded by *Wild Shape* / *Polymorph*).
  - Expand `EquipmentSlotEnum` (`head`, `eyes`, `neck`, `shoulders`, `torso`, `body`, `waist`, `arm`, `hand`, `finger`, `leg`, `foot`, `held`) so any Actor's `EquipmentComponent.slots` models its true anatomy:
    - **Humanoid**: 1 `head`, 1 `eyes`, 1 `neck`, 1 `shoulders`, 1 `torso`, 1 `body`, 1 `waist`, 2 `arm` (bracers), 2 `hand` (gloves/gauntlets), 2 `finger` (rings), 2 `foot` (boots), and 2 `held` (weapon/shield hands).
    - **Quadruped / Canine (e.g., Dog, Wolf)**: 1 `head`, 1 `eyes`, 1 `neck`, 1 `body` (barding), 4 `leg`/`foot`, 0 `hand` / `held` slots.
    - **Multi-Limbed / Serpentine (e.g., 6-Armed Marilith)**: 1 `head`, 1 `eyes`, 1 `neck`, 1 `torso`, 6 `arm` (bracer slots), 6 `hand` (glove/gauntlet slots), 6 `held` (wielding 6 swords or shields simultaneously via *Multiweapon Fighting*), and 0 `leg`/`foot` slots.
  - Ensure all foreign-key traversals (`save_manager.ts`, floor transitions, `inventory.system.ts`) iterate `equipment.slots` relationally without hardcoded human slot keys, and enforce D&D 3.5e's 4 activation modes (`continuous`, `command_word`, `spell_trigger`, `spell_completion`).
- [x] **Special Material Physics Transformer (`PRIM-5.1` — `src/rulesets/dnd35e/modifiers.ts`, `combat/attack_resolver.ts`)**: Implement `applyMaterialPhysics(item, material)` to automatically compute *Mithral* transformations (armor category reduced 1 step `Heavy -> Medium -> Light`, Max Dex $+2$, ACP reduced by $3$ to min $0$, ASF reduced by $10\%$, weight $\times 0.5$), *Adamantine* armor innate `DR` (`1/-` Light, `2/-` Medium, `3/-` Heavy) and hardness $<20$ bypass, *Alchemical Silver* (`silver` bypass tag, $-1$ damage on piercing/slashing), *Cold Iron* (`cold_iron` bypass tag), and *Darkwood* (weight $\times 0.5$, shield ACP $-2$).
- [x] **Weapon Sizing Steps & Handedness Mismatch Penalties (`src/rulesets/dnd35e/combat/attack_resolver.ts`)**: Implement canonical weapon damage die step scaling (`1d2 <-> 1d3 <-> 1d4 <-> 1d6 <-> 1d8 <-> 2d6 <-> 3d6 <-> 4d6 <-> 6d6 <-> 8d6`) for `Enlarge Person`, `Reduce Person`, and non-Medium wielders, plus inappropriate weapon size penalties ($-2$ per size category difference and shifted handedness: Light $\leftrightarrow$ One-Handed $\leftrightarrow$ Two-Handed).

---

# 🚀 Phase 22: D&D 3.5e System Content Pillar 1 — Playable Races, Creature Family Progression Engines, Templates & Bestiary _(Branch: `DND35`)_

**Goal:** Populate `public/data/rulesets/dnd35e/` with comprehensive, 100% data-driven SRD Races, Inherited/Acquired Creature Templates, decomposed Creature Type / Parametric Family Progression Tracks, and a rich Monster Manual Bestiary built atop Phase 21's primitives.

## 🟢 Milestone 106: Playable SRD Races & Monstrous Races Registry (`public/data/rulesets/dnd35e/races/<id>.json`)

Author declarative race definitions with ability adjustments, size/movement modes, senses, favored classes, weapon familiarity, automatic languages, and conditional tag-based modifiers (`PRIM-1.7`).

- [x] **Core 7 Player's Handbook Races (`races/<id>.json`)**:
  - **Human**: Medium, 30 ft, +1 bonus general feat at 1st level, +4 skill points at 1st level (+1/level), Favored Class: `any`.
  - **Dwarf**: Medium, 20 ft (unencumbered by heavy armor/load), `+2 CON / -2 CHA`, Darkvision 60 ft, Stonecunning (`+2` Search/Spot on stonework), Stability (`+4` vs. Bull Rush/Trip), `+2` racial save vs. `descriptor:poison` and spells/spell-like effects, `+1` racial attack vs. `subtype:orc` and `subtype:goblinoid`, `+4` dodge AC vs. `type:giant`, Dwarven Weapon Familiarity, Favored Class: `fighter`.
  - **Elf**: Medium, 30 ft, `+2 DEX / -2 CON`, Low-Light Vision, immunity to magic `sleep`, `+2` racial save vs. `school:enchantment`, Martial Weapon Proficiencies (longsword, rapier, longbow, shortbow), `+2` Listen/Search/Spot, passive 5-ft secret door detection, Favored Class: `wizard`.
  - **Gnome**: Small (`+1` size AC/attack, `+4` Hide, `-4` Grapple), 20 ft, `+2 CON / -2 STR`, Low-Light Vision, `+2` racial save vs. `school:illusion`, `+1` DC to cast `school:illusion`, `+1` racial attack vs. `subtype:kobold` and `subtype:goblinoid`, `+4` dodge AC vs. `type:giant`, `+2` Listen/Craft (Alchemy), Gnome Hooked Hammer familiarity, 1/day SLAs (*dancing lights*, *ghost sound*, *prestidigitation*, *speak with animals*), Favored Class: `bard`.
  - **Half-Elf**: Medium, 30 ft, Low-Light Vision, `sleep` immunity, `+2` save vs. `school:enchantment`, `+1` Listen/Search/Spot, `+2` Diplomacy/Gather Information, `subtype:elf` blood tag, Favored Class: `any`.
  - **Half-Orc**: Medium, 30 ft, `+2 STR / -2 INT / -2 CHA` (min 3 INT), Darkvision 60 ft, `subtype:orc` blood tag, Favored Class: `barbarian`.
  - **Halfling**: Small, 20 ft, `+2 DEX / -2 STR`, `+1` racial bonus on all saving throws, `+2` morale save vs. `descriptor:fear`, `+1` racial attack with thrown weapons and slings, `+2` Climb/Jump/Listen/Move Silently, Favored Class: `rogue`.
- [x] **SRD Subraces, Planetouched & Monstrous Playable Races (`races/<id>.json`)**: Author **Drow** (`+2 DEX, +2 INT, +2 CHA, -2 CON`, SR $11 + \text{HD}$, Darkvision 120 ft, Light Blindness, 1/day *darkness*/*faerie fire*/*dancing lights*, `LA +2`), **Duergar** (`LA +1`), **Svirfneblin / Deep Gnome** (`LA +3`), **Tiefling** (`Outsider [Native]`, Darkvision 60 ft, Cold/Electricity/Fire Resistance 5, *darkness* 1/day, `LA +1`), **Aasimar** (`Outsider [Native]`, Acid/Cold/Electricity Resistance 5, *daylight* 1/day, `LA +1`), **Goblin** (`LA +0`), **Kobold** (`LA +0`), **Orc** (`+4 STR, -2 INT/WIS/CHA`, Light Sensitivity, `LA +0`), **Hobgoblin** (`LA +1`), and **Bugbear** (3 Racial HD + `LA +1`).

## 🟢 Milestone 107: Inherited & Acquired Creature Templates Registry (`public/data/rulesets/dnd35e/templates/<id>.json`)

Author declarative SRD templates that can be applied to any base archetype at spawn time, in the Campaign Editor, or via runtime spells (*Animate Dead*).

- [x] **Inherited Templates (`templates/<id>.json` via `PRIM-1.5`)**:
  - **Celestial Creature**: Converts Animal/Vermin to `Magical Beast`, adds `extraplanar` & `good` subtypes, Darkvision 60 ft, HD-tiered Acid/Cold/Electricity Resistance (`5` or `10`), HD-tiered `DR` (`5/magic` at 4–7 HD, `10/magic` at 8+ HD), `SR = min(25, HD + 5)`, and `Smite Evil` 1/day (`+HD` damage).
  - **Fiendish Creature**: Converts Animal/Vermin to `Magical Beast`, adds `extraplanar` & `evil` subtypes, Darkvision 60 ft, HD-tiered Cold/Fire Resistance (`5` or `10`), HD-tiered `DR` (`5/magic` or `10/magic`), `SR = min(25, HD + 5)`, and `Smite Good` 1/day (`+HD` damage).
  - **Half-Dragon**: Converts type to `Dragon`, `+8 STR, +2 CON, +2 INT, +2 CHA`, `+4` Natural Armor, Claw/Bite natural weapons, Wings (if Large+), Breath Weapon (`6d8` cone/line 1/day by dragon variety), and elemental immunity + `LA +3`.
  - **Half-Fiend / Half-Celestial**: Outsider type conversion, scaled SLA progression by HD, flight speed, natural armor, ability boosts, and `LA +4`.
- [x] **Acquired Templates (`templates/<id>.json` via `PRIM-1.6`)**:
  - **Skeleton Template**: Rebuilds type to `Undead`, `CON: null`, `INT: null`, `WIS: 10`, `CHA: 1`, `+2 DEX`, converts all racial HD to `d12` (drops class HD), `BAB = 0.5 × HD`, good Will save, size-tiered natural armor, claw attack, `DR 5/bludgeoning`, Cold immunity, and *Improved Initiative* bonus feat.
  - **Zombie Template**: Rebuilds type to `Undead`, `CON: null`, `INT: null`, `+2 STR, -2 DEX`, doubles base HD (in `d12`s), `Single Actions Only` trait (restricted to a single Move or Standard action per round), slam attack, `DR 5/slashing`, and *Toughness* bonus feat.
  - **Lich, Vampire & Ghost Templates**: High-tier Undead acquired templates (`d12` HD conversion, `CON: null`, Lich paralyzing touch + `DR 15/bludgeoning and magic` + Fear Aura; Vampire blood drain + energy drain 2 negative levels + `DR 10/silver and magic` + fast healing 5; Ghost `incorporeal` subtype + manifestation + rejuvenation).

## 🟢 Milestone 108: Reverse-Engineering Creature Families into Composable Progression Tracks (`src/rulesets/dnd35e/progression.ts` & `public/data/rulesets/dnd35e/`)

Reverse-engineer and decompose SRD Creature Types, Monster Advancement rules, and multi-stage creature families (True Dragons, Elementals, Constructs/Golems) into parametric progression tracks so actors are synthesized from composable building blocks rather than copy-pasted statblocks (`DECISIONS.md` #12.4).

- [x] **15 SRD Creature Type & 20 Subtype Modular Registries (`creature_types/<id>.json`, `subtypes/<id>.json`, `progression.ts`)**:
  - Formalize the 15 SRD Creature Types (`Aberration`, `Animal`, `Construct`, `Dragon`, `Elemental`, `Fey`, `Giant`, `Humanoid`, `Magical Beast`, `Monstrous Humanoid`, `Ooze`, `Outsider`, `Plant`, `Undead`, `Vermin`) and 20 SRD Subtypes (`Air`, `Aquatic`, `Archon`, `Chaotic`, `Cold`, `Earth`, `Elf`, `Evil`, `Extraplanar`, `Fire`, `Giant`, `Goblinoid`, `Good`, `Incorporeal`, `Lawful`, `Native`, `Orc`, `Reptilian`, `Shapechanger`, `Water`) as individual modular JSON definitions with reusable `DnD35EffectBundle` trait grants (`traitBundles` / `effectBundle`), defining Hit Die size (`d6`, `d8`, `d10`, `d12`), BAB progression (`Full 1.0`, `Medium 0.75`, `Poor 0.5`), Good/Poor Saving Throws, Skill Point multiplier (`2 + INT` to `8 + INT`, `0` if mindless `INT: null`), Construct bonus HP by size (`+10` Small to `+80` Colossal), and automatic type/subtype immunities and traits.
- [x] **Monster Advancement by Hit Dice & Size Step Delta Engine (`progression.ts`)**:
  - Implement the SRD **Improving Monsters** pipeline allowing any Actor race to advance along its `advancementRanges` (e.g., `4–6 HD (Medium); 7–12 HD (Large)`), automatically applying the canonical SRD Size Change Table deltas (`Fine <-> Colossal` adjustments to `STR`, `DEX`, `CON`, Natural Armor, Size AC/Attack modifier, Grapple/Hide modifier, Reach/Space, and natural weapon die step scaling) plus earned Racial HD feats (every 3 HD) and ability score increases (every 4 HD).
- [x] **Unified Race Chassis (`races/<id>.json`) & Multi-Tier `rhdProgression` for True Dragons & Elementals (`family_synthesizer.ts`)**:
  - Unify all playable races, monstrous humanoids, monster species, 10 True Dragon varieties (**Chromatic**: `Black`, `Blue`, `Green`, `Red`, `White`; **Metallic**: `Brass`, `Bronze`, `Copper`, `Gold`, `Silver`), and 4 Elementals (`Air`, `Earth`, `Fire`, `Water`) into 75 modular `public/data/rulesets/dnd35e/races/<id>.json` files (eliminating the legacy `archetypes/` and `dragon_families.json` split).
  - Separate intrinsic racial traits from `rhdProgression: { creatureTypeId, saveCurveOverrides?, tiers: ReadonlyArray<DnD35RaceRhdTier> }`, driving 12-Age-Category True Dragon scaling (with creature-specific `unlockedNaturalWeapons` on age tiers) and 6-Size-Tier Elemental scaling (with subtype-specific `saveCurveOverrides`).

## 🟢 Milestone 109: Expanded SRD Monster Manual Bestiary & Dungeon Ecology (`public/data/rulesets/dnd35e/races/<id>.json` & `entities.json`)

Populate the concrete D&D 3.5e creature registry across all 15 SRD Creature Types from CR 1/4 to CR 15+ using Milestone 108's unified `races/<id>.json` + `rhdProgression` tracks and Phase 21's primitives.

- [x] **Low-CR Dungeon Ecology (CR 1/4 – CR 3)**: Dire Rat (Filth Fever disease rider), Kobold, Goblin, Orc, Hobgoblin, Gnoll, Bugbear, Giant Fire Beetle, Wolf / Dire Wolf (`trip` on bite), Black Bear (`improved_grab`), Giant Spider (Web + `STR` poison), Giant Centipede (`DEX` poison), Stirge (attach + blood drain), Ghoul / Ghast (paralysis touch, elves immune to ghoul paralysis), Wight (energy drain), Shadow (`incorporeal`, `1d6 STR` damage), Gelatinous Cube (`ooze`, paralysis + acid engulf, transparent), Rust Monster (metal equipment corrosion), Gargoyle (`DR 10/magic`).
- [x] **Mid-CR Tactical Monsters (CR 4 – CR 8)**: Owlbear (`improved_grab`), Minotaur (`Natural Cunning` immunity to maze/flanking, `Powerful Charge 4d6+6`), Displacer Beast (`50%` displacement miss chance, 10-ft tentacle reach), Basilisk / Medusa (Petrifying Gaze Fort save), Manticore (tail spikes volley + flight), Troll (Regeneration 5 bypassed by `fire`/`acid`, Rend `2d6+9`), Wraith (`incorporeal`, `1d6 CON` drain), Mummy (Despair paralysis aura + Mummy Rot curse/disease, `DR 5/-`, fire vulnerability), Mind Flayer / Illithid (`SR 25`, Mind Blast 60-ft cone stun, 4 tentacles `improved_grab` + brain extraction), Beholder / Eye Tyrant (All-Around Vision, Antimagic Central Eye Cone + Eye Rays), Hill/Stone/Frost/Fire Giants (Rock Throwing + Greatclub reach).
- [x] **High-CR Apex Threats & Multi-Limbed/Parametric Instantiations (CR 9 – CR 15+)**: 6-Armed **Marilith** (`Outsider [Chaotic, Evil, Extraplanar]`, 6 `held`/`arm`/`hand` anatomical slots + *Multiweapon Fighting* + tail slam `improved_grab`/`constrict`), Iron/Stone/Flesh Golems, instantiated Air/Earth/Fire/Water Elementals (`Small` through `Elder`), Chromatic & Metallic Dragons across age categories (`Wyrmling` through `Great Wyrm`), Balor & Pit Fiend (`DR 15/cold_iron and good` or `silver and good`, regeneration, at-will SLAs).
- [x] **Unified Effect Providers, Universal `DnD35EffectBundle`, Hierarchical Provenance (`sourcePath`) & 4-Stage Topological Sub-Stat DAG (`src/rulesets/dnd35e/modifiers.ts`, `srd_registry.ts`, `level_ledger.ts`, `dnd35e_ruleset.ts`)**:
  - Formalize all structural building blocks (`Size`, `CreatureType`, `Subtype`, `Race`, `Template`, `Class`, `Domain`, `Feat`, `Skill`, `Condition`, `Load/Armor`, `TacticalStance`) as declarative Effect Providers backed by the recursive `DnD35EffectBundle` primitive (`passive` / `activated` / `toggle` / `triggered` usage modes, `virtualFeatGrants` with `ignorePrerequisites`, `activatedAbilityGrants`, `activationCondition`, and `suppressedBundleIds` trade-away support), emitting hierarchical `sourcePath` modifiers evaluated via `selfTags*`, `targetTags*`, and `effectTags*` conditions, indexed by `buildEffectProvenanceIndex` and revocable via `revokeModifiersByPathPrefix`.
  - Implement `evaluateDnD35ActorStatDAG` with single-pass $O(N)$ bucket partitioning across **Stage 1 (`'size'`)** (dynamic `size:<effectiveSize>` projection and `buildSizeEffectProviderModifiers`), **Stage 2 (`'str'..'cha'`)** (cascading ability score resolution), **Stage 3 (Compound Defenses)** (`natural_armor`, `worn_armor_bonus`, `worn_shield_bonus` with constituent `OriginLayer` attribution and `effectTags` propagation), and **Stage 4 (Terminal Combat Stats)** (dynamic CHA Incorporeal Deflection synchronization, `maxDexBonus` capping, `[Force]` touch AC preservation, `resolveTypedModifiersWithBreakdown` winner/shadowed/suppressed diagnostics, and mutual `targetTags` combat evaluation via `evaluateDnD35eEntityDAG`).

---

# 🚀 Phase 23: D&D 3.5e System Content Pillar 2 — Core 11 Classes, 5 NPC Classes, Prestige Classes, ACFs & Character Builder _(Branch: `DND35` — In Progress)_

**Goal:** Author all 11 SRD Base Classes, 5 SRD NPC Classes (`Warrior`, `Expert`, `Adept`, `Aristocrat`, `Commoner`), 22 Cleric Domains, 10 Prestige Classes, and Alternate Class Features across modular `public/data/rulesets/dnd35e/classes/<classId>.json` and `public/data/rulesets/dnd35e/domains/<domainId>.json` files using a **Rulebook-Faithful Class Header + Level-by-Level Progression Table (`progression: ReadonlyArray<DnD35ClassLevelRow>`)** and reusable `DnD35EffectBundle` grants, and build the full interactive D&D 3.5e Character Creation & Level-Up Advancement UI with a **Chronological Actor Level Ledger (`levelHistory`)** supporting interleaved multiclassing and permanent level drain rollback.

## 🟢 Milestone 110: Complete 11 SRD Base Classes, 5 SRD NPC Classes, Cleric Domains & Alternate Class Features (`public/data/rulesets/dnd35e/classes/<classId>.json` & `domains/<domainId>.json`) _(Completed)_

Expand the class and domain registries to modular per-file definitions in `public/data/rulesets/dnd35e/classes/<classId>.json` (11 PHB Base Classes + 5 DMG NPC Classes + 10 Prestige Classes) and `public/data/rulesets/dnd35e/domains/<domainId>.json` (22 Cleric Domains with named `grantedPowerBundle: DnD35EffectBundle`), modeled as level-invariant **Class Headers** paired with explicit level-by-level **Progression Tables** (`progression: ReadonlyArray<DnD35ClassLevelRow>`):

- [x] **Martial & Hybrid Base Classes (`Barbarian`, `Fighter`, `Monk`, `Paladin`, `Ranger`, `Rogue`)**:
  - **Barbarian**: `d12`, Full BAB, Fast Movement (`+10 ft`), Illiteracy, Rage / Greater Rage / Mighty Rage (`ResourcePoolComponent`), Tireless Rage, Uncanny Dodge, Improved Uncanny Dodge, Trap Sense (`+1..+6`), Indomitable Will, `DR 1/-..5/-`.
  - **Fighter**: `d10`, Full BAB, Fighter Bonus Feat progression at 1st and every even level (`2, 4, 6..20`) flagged via `bonusFeatSlot: true` on level rows.
  - **Monk**: `d8`, 3/4 BAB, all Good saves, Unarmored AC Bonus (`WIS mod + floor(level/5)`), Unarmed Strike scaling (`1d6 -> 2d10`), Flurry of Blows (`-2/-2 -> -1/-1 -> +0/+0` + Greater Flurry), Fast Movement (`+10..+60 ft`), Evasion / Improved Evasion, Still Mind, Ki Strike (`magic`, `lawful`, `adamantine`), Purity of Body, Wholeness of Body, Diamond Body, Abundant Step, Diamond Soul (`SR 10 + level`), Quivering Palm, Perfect Self.
  - **Paladin**: `d10`, Full BAB, `LG` alignment, Aura of Good, *Detect Evil* at will, Smite Evil (`1..5/day`, `+CHA` atk, `+level` dmg vs. `alignment:evil`), Divine Grace (`+CHA` to all saves), Lay on Hands (`level × CHA mod` HP pool), Aura of Courage (10-ft fear immunity/bonus field), Divine Health, Turn Undead (`level - 3`), 1st–4th level prepared Divine casting from 4th level.
  - **Ranger**: `d8`, Full BAB, Good Fort/Ref, 6 skill pts, Favored Enemy progression (1st, 5th, 10th, 15th, 20th using `PRIM-1.7` tag modifiers), Track, Combat Style track (`Archery`: *Rapid Shot* $\to$ *Manyshot* $\to$ *Improved Precise Shot* OR `Two-Weapon`: *TWF* $\to$ *Improved TWF* $\to$ *Greater TWF* in light/no armor across `effectBundle.virtualFeatGrants` with `ignorePrerequisites: true` and `activationCondition: { selfTagsForbidden: ['load:medium_armor', 'load:heavy_armor'] }`), Endurance, Woodland Stride, Evasion, Camouflage, Hide in Plain Sight, 1st–4th level prepared Divine casting.
  - **Rogue**: `d6`, 3/4 BAB, Good Ref, 8 skill pts, Sneak Attack (`+1d6` to `+10d6`), Trapfinding, Evasion, Trap Sense, Uncanny Dodge / Improved Uncanny Dodge, and 10th+ level Rogue Special Abilities (*Crippling Strike* `2 STR` dmg, *Defensive Roll*, *Improved Evasion*, *Opportunist* AoO, *Slippery Mind*, *Skill Mastery*).
- [x] **Arcane & Divine Full/Spontaneous Casters (`Bard`, `Cleric`, `Druid`, `Sorcerer`, `Wizard`)**:
  - **Bard**: `d6`, 3/4 BAB, Good Ref/Will, 6 skill pts, 0th–6th spontaneous Arcane casting (no ASF in light armor), Bardic Knowledge (`level + INT`), and Bardic Music (`ResourcePoolComponent`: *Inspire Courage* `+1..+4` morale save vs. fear and competence atk/dmg, *Countersong*, *Fascinate*, *Inspire Competence* `+2` skill, *Suggestion*, *Inspire Greatness*, *Song of Freedom*, *Inspire Heroics*).
  - **Cleric & SRD Deity Domains**: `d8`, 3/4 BAB, Good Fort/Will, 0th–9th prepared Divine casting + `domainSpellSlots: { "1": 1, ... }` per spell level (1–9 matching *Table: The Cleric*), Spontaneous *Cure* (Good) or *Inflict* (Evil) conversion, Turn/Rebuke Undead (`3 + CHA mod/day`, $1\text{d}20 + \text{CHA}$ check for max HD turned and $2\text{d}6 + \text{level} + \text{CHA}$ total HD affected, destroying undead with $\text{HD} \le \text{level}/2$), and all 22 SRD Domains (`Air`, `Animal`, `Chaos`, `Death`, `Destruction`, `Earth`, `Evil`, `Fire`, `Good`, `Healing`, `Knowledge`, `Law`, `Luck`, `Magic`, `Plant`, `Protection`, `Strength`, `Sun`, `Travel`, `Trickery`, `War`, `Water`) authored in `domains/<domainId>.json` with named `grantedPowerBundle` (`domain_power_<domainId>`).
  - **Druid**: `d8`, 3/4 BAB, Good Fort/Will, 0th–9th prepared Divine casting + spontaneous *Summon Nature's Ally*, Nature Sense, Woodland Stride, Trackless Step, Resist Nature's Lure (`+4` save vs. `type:fey`), Venom Immunity, Wild Shape (`PRIM-2.3`: Small/Medium Animal at 5th $\to$ Large at 8th $\to$ Tiny at 11th $\to$ Plant at 12th $\to$ Huge at 15th $\to$ Elemental at 16th–20th), and Animal Companion progression.
  - **Sorcerer**: `d4`, 1/2 BAB, Good Will, 0th–9th high-volume spontaneous Arcane casting (`spellsPerDay` & `spellsKnown` on level rows), Summon Familiar.
  - **Wizard & School Specializations**: `d4`, 1/2 BAB, Good Will, 0th–9th prepared Spellbook Arcane casting, Scribe Scroll, Wizard Bonus Feats (`5, 10, 15, 20`), and Specialist Wizard options (Abjurer, Conjurer, Diviner, Enchanter, Evoker, Illusionist, Necromancer, Transmuter: `+1` school slot/level, `+2` Spellcraft on specialty, 2 prohibited schools).
- [x] **5 SRD NPC Classes (`Warrior`, `Expert`, `Adept`, `Aristocrat`, `Commoner`)**:
  - Authored in `classes/{warrior,expert,adept,aristocrat,commoner}.json` (`isNpcClass: true`, levels 1–20) with `computeNpcClassCrContribution` (`level - 1` CR for creatures without racial HD; `floor(level / 2)` CR for creatures with racial HD), `NONELITE_ABILITY_ARRAY` (`[13, 12, 11, 10, 9, 8]`), and template `stripClassLevels` parity.
- [x] **Alternate Class Features (`acfSwaps` via `PRIM-2.1`)**: Author *Whirling Frenzy* (Barbarian), *Lion Spirit Totem Pounce* (Barbarian), *Wolf Totem Improved Trip* (Barbarian), *Dungeon Crasher* (Fighter), *Decisive Strike* (Monk), *Invisible Fist* (Monk), *Charging Smite* (Paladin), *Distracting Attack* (Ranger), *Penetrating Strike* (Rogue: half sneak attack dice vs. crit-immune targets when flanking), *Domain Spontaneity* (Cleric), and *Immediate Magic / Abrupt Jaunt* (Specialist Wizard).

## 🟢 Milestone 111: SRD Prestige Classes & Multiclassing Rules (`public/data/rulesets/dnd35e/classes/<classId>.json`) _(Completed)_

Author iconic SRD Prestige Classes in modular per-class JSON files (`public/data/rulesets/dnd35e/classes/<classId>.json`, merged into `systemContent.classes`) with explicit `progression` tables, per-row `advancesSpellcasting: 'arcane' | 'divine' | 'both' | 'any'`, and prerequisite AST validation (`evaluatePrerequisiteAST()` in `src/rulesets/dnd35e/prerequisites.ts`).

- [x] **SRD Prestige Class Registry (`classes/<classId>.json`)**:
  - **Arcane Archer** (`BAB +6`, Elf/Half-Elf, *Point Blank Shot*, *Precise Shot*, *Weapon Focus (bow)*, 1st-level arcane casting $\to$ Enhance Arrow `+1..+5`, Imbue Arrow AoE, Seeker Arrow, Phase Arrow, Hail of Arrows, Arrow of Death).
  - **Assassin** (`Evil` alignment, `Hide 8`, `Move Silently 8`, `Disguise 4` $\to$ Sneak Attack `+1d6..+5d6`, Death Attack 3-round study Fort save, Poison Use, `+1..+5` save vs. poison, Uncanny Dodge, Hide in Plain Sight, Assassin spell list).
  - **Blackguard** (`BAB +6`, `Evil`, `Hide 5`, *Cleave*, *Power Attack*, *Improved Sunder* $\to$ Aura of Evil, *Detect Good*, Poison Use, Dark Blessing `+CHA` to saves, Smite Good, Aura of Despair `-2` save aura within 10 ft, Command Undead, Sneak Attack, Blackguard spell list).
  - **Dragon Disciple**, **Duelist** (Canny Defense `+INT` Dodge AC, Precise Strike `+1d6..+2d6`), **Dwarven Defender** (`Defensive Stance`: `+2 STR, +4 CON, +2 resistance saves, +4 dodge AC` while stationary), **Eldritch Knight** (`Full BAB` + rows 2–10 `advancesSpellcasting: 'arcane'`), **Loremaster**, **Mystic Theurge** (rows 1–10 `advancesSpellcasting: 'both'`), and **Shadowdancer** (*Hide in Plain Sight*, *Shadow Jump* dimension door pool, *Summon Shadow*).
- [x] **Multiclass XP Penalty & Prestige Class Exemption (`src/rulesets/dnd35e/progression.ts`)**: Enforce that base classes remain within 1 level of each other (ignoring the race's `favoredClass` and all Prestige Classes) or incur a `-20%` XP penalty per uneven base class, with a campaign rule toggle to enable/disable multiclass XP penalties.

## 🟢 Milestone 112: Interactive D&D 3.5e Character Creation Wizard, Chronological Level Ledger & Level-Up Advancement UI _(Completed)_

Build a dedicated CRPG character creation and level-up workflow (`src/rendering/ui/dnd35e_char_builder.ui.ts`, `dnd35e_char_builder_steps.ui.ts`, `dnd35e_level_up.ui.ts`, and `src/rulesets/dnd35e/character_builder.ts`) backed by a **Chronological Actor Level Ledger (`levelHistory`)** in `src/rulesets/dnd35e/level_ledger.ts`.

- [x] **7-Step Character Creation Wizard**:
  1. **Race Selection**: Browse playable races (`races/<id>.json`) with live previews of ability modifiers, size/speed, vision modes, racial traits, and favored class.
  2. **Class & ACF Selection**: Choose starting base class (`classes/<classId>.json`), inspect a live **Class Table Preview** (Levels 1–5), optional Specialist Wizard school or Cleric Domains (2 domains), Ranger Favored Enemy, and optional Alternate Class Feature swaps (`PRIM-2.1`).
  3. **Ability Score Allocation**: Toggle between **Standard 25/28/32-Point Buy**, **Standard Elite Array (`15, 14, 13, 12, 10, 8`)**, and **Seeded `4d6kh3` Roll** with live modifier, carrying capacity, and bonus spell slot previews.
  4. **Skill Point Allocation**: Spend `(classPoints + INT mod) × 4` (+4 for Human) across `skills/<id>.json` with `1 pt = 1 rank` for class skills (max `HD + 3`) and `1 pt = 0.5 rank` for cross-class skills (max `(HD + 3)/2`), highlighting 5-rank synergies.
  5. **Feat Selection**: Pick general feats (+1 Human bonus feat, +1 Fighter bonus feat) with live AST prerequisite filtering (`evaluatePrerequisiteAST` showing green/red requirement badges).
  6. **Starting Spells / Domains**: Select starting Wizard spellbook / Sorcerer or Bard known spells / Cleric Domains.
  7. **Starting Equipment Package**: Select a curated class equipment kit or spend starting gold (`gp`) in a pre-game outfitter.
- [x] **Interactive Level-Up Modal & Chronological Level Ledger (`levelHistory`)**: When `grantDnD35eXp` crosses the next `ECL` triangular XP threshold, trigger a level-up notification banner allowing the player to choose their next class level (Base Class or eligible Prestige Class previewing exact table row stats), roll/take-average Hit Die + `CON` mod (min 1), allocate skill points, select every-4th-HD ability score increases, pick earned General/Class Bonus Feats, and learn new spells. All level choices are appended to `levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>`, enabling exact interleaved multiclassing, temporary negative levels (`applyNegativeLevelsToActor`), and deterministic permanent level drain rollback (`applyPermanentLevelDrainToActor`).

## 🟢 Milestone 112.5: Full-Screen 2-Pane Character Creation & Level-Up UX Overhaul, Playable Race Filtering & Class Spell-List Tagging _(Completed)_

Refine the Character Creation Wizard (`dnd35e_char_builder.ui.ts`, `dnd35e_char_builder_steps.ui.ts`, `dnd35e_inspector.ui.ts`), Level-Up Modal (`dnd35e_level_up.ui.ts`), and supporting schemas (`character_builder.ts`, `skills.ts`, `dnd35e_system.types.ts`) based on playtesting feedback.

- [x] **Full-Screen 2-Pane Master/Detail Modal Layout & Scroll Preservation (`dnd35e_char_builder.ui.ts`, `dnd35e_char_builder_steps.ui.ts`, `dnd35e_inspector.ui.ts`, `dnd35e_level_up.ui.ts`)**:
  - Expand the Character Creation Wizard and Level-Up Modal to a near-full-screen (`95vw`, `90vh`) two-column layout: a scrollable **Master List** on the left and a dedicated **Detail / Inspector & Sub-Selection Pane** (`src/rendering/ui/dnd35e_inspector.ui.ts`) on the right.
  - Preserve `scrollTop` (`captureScrollPositions` / `restoreScrollPositions` keyed by `[data-scroll-pane]`) across state updates and re-renders on both panes so clicking an option, incrementing a skill rank, or toggling a feat never resets scroll position to the top.
- [x] **Playable Race Filtering vs. Monstrous Species Toggle (`races/<id>.json`, `dnd35e_system.types.ts`)**:
  - Add `isPlayableRace: z.boolean().default(false)` to `DnD35RaceDefinitionSchema` (setting `true` on the 7 PHB Core Races and 7 standard playable subraces/humanoids) so Step 1 defaults to a clean 14-race Playable Race roster, with a **"Show Monstrous / Savage Species (RHD / LA)"** toggle for players who wish to play monstrous actors from the unified `races/<id>.json` registry.
  - Display full racial ability modifiers, size/reach, movement modes, senses, automatic/bonus languages, favored class, and racial `traitBundles` in the right-hand inspector pane.
- [x] **Class 1–20 Progression Inspector, Specialist Prohibited Schools & Draft Reset Hygiene (`character_builder.ts`, `dnd35e_char_builder.ui.ts`)**:
  - In Step 2's right-hand detail pane, render the selected class's full **Level 1–20 Progression Table** (`BAB`, `Fort/Ref/Will`, `Special Features`, `Spells per Day`) alongside sub-selection controls: Cleric 2-Domain picker (previewing each domain's `grantedPowerBundle` and 1st–9th domain spells), Specialist Wizard School + Prohibited School picker (`1` for Diviner, `2` for other schools, `divination` cannot be prohibited), Ranger Favored Enemy / Combat Style, and Alternate Class Feature (`acfSwaps`) toggles.
  - Automatically sanitize/reset downstream `skillRanks`, `selectedFeats`, `knownSpells`, `selectedDomains`, and `specialistSchool` via `sanitizeDraftOnRaceOrClassChange` when switching `classId` or `raceId` so stale cross-class skill investments or invalid spells never carry over.
- [x] **Ability Score Allocator State Machine (`point_buy` vs. `elite_array` vs. `rolled_4d6kh3`)**:
  - Fix the header status display to branch explicitly on `draft.abilityMethod`: show `Point-Buy Cost: X / 28 pts` only in `point_buy` mode, show `Standard Elite Array (15, 14, 13, 12, 10, 8)` in `elite_array` mode, and show `Rolled (4d6 drop lowest)` with a `[Re-Roll]` button in `rolled_4d6kh3` mode.
  - In `elite_array` and `rolled_4d6kh3` modes, provide ability-score swap/assignment controls so players can freely assign their rolled or array values across `STR`, `DEX`, `CON`, `INT`, `WIS`, and `CHA`, while displaying `Base Score + Racial Adj = Final Score (Modifier)` across all three modes.
- [x] **Skill Rank Counter Controls (`[−]` / `[+]`), Full 42-Skill SRD Registry & Bonus Breakdown (`dnd35e_char_builder_steps.ui.ts`, `skills/<id>.json`)**:
  - Expand `public/data/rulesets/dnd35e/skills/<id>.json` to all 42 SRD skills (including sub-skills for `Craft` and `Knowledge`) with complete 5-rank `synergyFromSkills`, `synergyNotes`, `actions`, `rankThresholdModifiers`, and `retryAllowed` / `take10Allowed` / `take20Allowed` flags enforced in `resolveSkillCheck`.
  - Replace the single `+1 Rank / Reset` toggle button with explicit `[−]` and `[+]` stepper buttons (`+1.0` rank per skill point for Class Skills up to `HD + 3`; `+0.5` rank per skill point for Cross-Class Skills up to `(HD + 3) / 2`), strictly clamping rank investment to available skill points and preventing negative or over-budget allocations.
  - Separate **Invested Ranks** from **Bonuses** in a multi-column breakdown (`Skill Name (Key Ability)` | `Class / Cross-Class` (including Cleric Domain `classSkillsAdded` and `grantedClassSkills`) | `Ranks [−] X [+]` | `Ability Mod` | `Synergy / Racial Bonus` | `Total Modifier`), with right-pane detail inspection of skill DCs, action cost, Retry/Take 10/Take 20 rules, Armor Check Penalty multiplier, and bidirectional 5-rank synergies (`getSkillsGrantedSynergyBy`).
- [x] **Feat Slot Budget Enforcement & Class/Domain Spell Tagging (`levelByClass`, `levelByDomain`)**:
  - Enforce exact feat slot budgets in Step 5 (`computeFirstLevelFeatSlotBudget`: `1 General Feat` + `1 Human Bonus Feat` if Human + `1 Fighter Bonus Feat` restricted to `[Fighter Bonus Feat]` tagged feats if Fighter 1), with a right-hand Feat Inspector displaying the full prerequisite AST check (`evaluatePrerequisiteAST`) and `effectBundle` description.
  - Add `levelByClass: z.record(z.string(), z.number().int().min(0).max(9))` and `levelByDomain: z.record(z.string(), z.number().int().min(1).max(9))` to `DnD35SpellDefinitionSchema` across 23 starter 0th/1st-level spells in `public/data/rulesets/dnd35e/spells/<id>.json`, and filter Step 6 (`renderSpellsStep`) and Level-Up spell selection strictly via `isSpellSelectableForDraft` (checking `spell.levelByClass[classId]` and prohibited school exclusions) so divine casters and arcane casters only see spells belonging to their class spell list.

## 🟢 Milestone 112.6: Combat Sequence & Inventory Wiring, Declarative Doctrine Descriptors, Level-Up Decoupling & Multi-Mode Floor Traversal

Bridge foundational integration gaps between Phase 21/22/23 primitives and live gameplay loops prior to Phase 24 content expansion.

- [x] **Full-Round Attack Routine & Equipped Weapon Resolution (`dnd35e_ruleset.ts`, `attack_resolver.ts`)**:
  - Wire `buildFullAttackSequence` into `resolveDnD35eMeleeAttack` for full-round attack actions, sequencing iterative attacks, off-hand weapons, and secondary natural attacks.
  - Dynamically derive attack parameters (weapon dice, threat range, crit multiplier, damage type, and material properties) from the actual item entities equipped in the actor's `held` hand slots instead of falling back to flat baseline properties on `DnD35EntityData`.
- [x] **Character Creation Starting Equipment Physical Materialization (`character_builder.ts`)**:
  - Update `commitCharacterCreation` so selected starting equipment packages instantiate actual item entities in the player's `InventoryComponent` and equip starting armaments into `EquipmentComponent.slots`.
- [x] **Decoupled Interactive Level-Up Progression (`dnd35e_ruleset.ts`, `dnd35e_level_up.ui.ts`)**:
  - Refactor `grantDnD35eXp` so crossing an XP threshold does not automatically mutate `tracks` and HP in the background; preserve the XP threshold trigger strictly for the interactive Level-Up HUD alert and `applyLevelUpToActor()`, maintaining 100% fidelity with `levelHistory`.
- [x] **Declarative Doctrine Descriptors (`doctrineDescriptor` in `attack_resolver.ts` & `feats/*.json`)**:
  - Refactor `evaluateTacticalDoctrineModifiers` to consume declarative `doctrineDescriptor` trade-off configurations from active `DnD35EffectBundle`s (scaling attack penalties into damage or dodge AC based on handedness and dial values) instead of hardcoding feat-specific keys in Cartridge code.
- [x] **Lightweight Multi-Mode Traversal (`movement.system.ts`, `grid.ts`)**:
  - Extend `processMoveIntent` to check `movementModes` against non-solid impassable terrain (chasms, liquid, pits) allowing actors with `fly > 0` or `swim > 0` to pass without requiring a full 3D Z-axis console overhaul.

## 🟢 Milestone 112.7: Inappropriately Sized Weapon Effort Ladder, Two-Handed Grip & Double-Weapon Toggles, Multi-Limb / Natural Demotion & Per-Strike Power Attack Handedness (Complete)

Complete the SRD 3.5e weapon-wielding physics, grip mode state machine, multi-limb attack sequencing, and per-strike handedness resolution across manufactured, double, and natural weapons.

- [x] **Inappropriately Sized Weapon Effort Ladder & Attack Penalties (`equipment_physics.ts`)**:
  - Fix `evaluateWeaponWieldingProfile` to compute effective effort via the exact 3-step ladder $\text{Index}_{\text{eff}} = \text{Index}_{\text{base}} + (\text{Rank}(\text{WeaponSize}) - \text{Rank}(\text{WielderSize})) \in [0, 2]$ (`0: light`, `1: one_handed`, `2: two_handed`), properly rejecting out-of-bounds shifts (such as a Medium creature attempting to wield a Small Light weapon where $\text{Index}_{\text{eff}} = -1$) while permitting valid $\pm 2$-step shifts (such as a Large creature wielding a Small Two-Handed weapon as `'light'` at `-4` attack penalty).
  - Resolve `weaponSize` from item tags (`weaponSize:<size>`, defaulting to `'medium'`) so damage dice scale strictly from `weaponSize` while `wielderSize` determines effort shift and the $-2 \times |\Delta\text{Size}|$ attack roll penalty.
- [x] **Two-Handed Grip Toggle, Double-Weapon Mode & Weapon Exceptions (`components.types.ts`, `equipment_physics.ts`, `dnd35e_ruleset.ts`)**:
  - Add `gripMode?: 'one_handed' | 'two_handed' | 'double_weapon_twf'` (or `wieldTwoHanded?: boolean`) to `TacticalDoctrineComponent`.
  - When an actor wields an effective `'one_handed'` weapon and has a free hand (an unoccupied `held` / `hand` slot with no shield or off-hand weapon), allow toggling into `'two_handed'` grip ($1.5\times \text{STR}$ damage, $1:2$ Power Attack, and occupying the free hand's `limbGroupId` for the round), while enforcing the SRD **Rapier exception** (`cannot_two_hand_str`: cannot be wielded two-handed for $1.5\times \text{STR}$ or $2\times$ Power Attack) and **Light weapon rule** (two-handing an effective `'light'` weapon grants no $1.5\times \text{STR}$ or $2\times$ Power Attack benefit).
  - Support **Bastard Sword / Dwarven Waraxe** handedness-dependent proficiency (`1H Exotic` vs. `2H Martial`, with Dwarves treating Dwarven Waraxes as Martial in 1H) and **Double Weapons** (e.g., *Quarterstaff*, *Orc Double Axe*, *Dire Flail*, *Two-Bladed Sword*: toggleable between single-end `'two_handed'` mode with $1.5\times \text{STR}$ / $0$ TWF penalty and `'double_weapon_twf'` mode treated as `one_handed` primary + `light` off-hand).
- [x] **Limb Occupation Filtering, Primary-to-Secondary Natural Demotion & Multi-Armed (`3+` Hands) Sequencing (`dnd35e_ruleset.ts`, `attack_resolver.ts`)**:
  - Populate `naturalWeaponLimbs` and `occupiedLimbGroupIds` from the actor's equipped/two-handed `EquipmentComponent.slots` when calling `buildFullAttackSequence` in `resolveDnD35eMeleeAttack`, so natural weapons on occupied limbs (e.g., a `Claw` on a hand holding a sword, shield, or two-handed grip) are suppressed and all remaining unblocked natural weapons (even normally primary ones like `Bite` or `Gore`) are automatically demoted to `natural_secondary` (`-5` penalty, or `-2` with *Multiattack*, and $0.5\times \text{STR}$ damage) without imposing TWF penalties on the manufactured weapon.
  - Extend `resolveEquippedWeaponProfile` and `buildFullAttackSequence` to support multi-armed creatures ($3+$ `held` hand slots, e.g., 6-armed Marilith) with `1` primary hand and $N-1$ off-hand weapons.
- [x] **Per-Strike Power Attack Handedness Resolution (`attack_resolver.ts`, `dnd35e_ruleset.ts`)**:
  - Decouple Power Attack's damage bonus from the actor-wide flat `dagResult.damageBonus` during full-attack execution so each individual strike in a mixed routine computes its own Power Attack damage multiplier from that strike's effective handedness (`2x` for `'two_handed'`, `1x` for `'one_handed'`, `'primary_natural_sole'`, or natural weapons, and `0x` for `'light'` weapons—preventing main-hand Power Attack damage from bleeding onto a light off-hand weapon).

## 🟢 Milestone 112.8: Programmatic SSOT Responsibility Registries, Parity Validator, Markdown Generator & Docs Reorganization

Reorganize `/docs`, establish canonical Single Source of Truth (SSOT) responsibility maps for the Console Engine and D&D 3.5e Cartridge, and enforce 100% architectural coverage and export parity programmatically via continuous validation.

- [x] **Documentation Reorganization (`docs/`)**:
  - Restructure `/docs` into clean subfolders (`ssot/`, `dnd35e/`, `guides/`, `archive/`), preserving only living core references at the root (`ARCHITECTURE.md`, `DECISIONS.md`, `MILESTONES.md`, `SSOT_CONSOLE.md`, `SSOT_DND35E.md`).
  - Update all `@see /docs/...` JSDoc links in source code to reference new clean paths.
- [x] **SSOT Responsibility Registries (`docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json`)**:
  - Author comprehensive JSON registries covering 100% of TypeScript source files (251 Console Engine files and 33 D&D 3.5e files).
  - Explicitly define domain, architectural tier, responsibility, canonical entry points, ownership boundaries (includes/excludes), and forbidden anti-patterns for every module.
- [x] **SSOT Parity Engine & Markdown Generator (`scripts/ssot_parity.ts`, `scripts/map-codebase.ts`)**:
  - Implement `validateSsotRegistries` enforcing complete partition, zero orphan files, live AST export validation, and synchronized markdown maps.
  - Upgrade `scripts/map-codebase.ts` to generate `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md` and support `--check` mode (`bun run map:ssot`).
- [x] **Continuous Verification & Process Integration (`scripts/run-validator.ts`, `tests/`, `AGENTS.md`)**:
  - Wire SSOT parity verification directly into `scripts/run-validator.ts` and author unit test suite `tests/ssot_registry_parity.test.ts`.
  - Update `AGENTS.md` Kickoff Step 4 (SSOT verification and old-brain eviction) and After Writing Code Step 11 (SSOT registry maintenance).

## 🟢 Milestone 112.9: Unified Character Creation & Level-Up Step Components, Declarative Multiclass Composition, 3-Horizon Stat Pipeline, Per-Class Spellbooks, Mandatory Step Gating, Filter Chips & Divine Prayerbook Rules (Complete)

Unify the duplicated step UI between Character Creation (`src/rendering/ui/dnd35e_char_builder.ui.ts`, `src/rendering/ui/dnd35e_char_builder_steps.ui.ts`) and Level-Up (`src/rendering/ui/dnd35e_level_up.ui.ts`), model SRD 3.5e Multiclass Characters restrictions and cross-class feature stacking declaratively in JSON (`classes/<id>.json`, `dnd35e_system.types.ts`), enforce the 3-Horizon Computation boundary across `level_ledger.ts`, `srd_registry.ts`, and `modifiers.ts`, refactor spellbooks to be keyed per base casting class, and enforce mandatory choice validation, filterable Feat/Spell catalogs, and Divine vs. Arcane spell acquisition rules.

- [x] **Unified Reusable Step Component Architecture (`dnd35e_char_builder_steps.ui.ts`, `dnd35e_char_builder.ui.ts`, `dnd35e_level_up.ui.ts`)**:
  - Eliminate the duplicate inline Skills, Feats, and Class rendering in `dnd35e_level_up.ui.ts` by refactoring `dnd35e_char_builder_steps.ui.ts` into parameterized, reusable step components (`renderSharedClassStep`, `renderSharedSkillsStep`, `renderSharedFeatsStep`, `renderSharedClassSpellStep`) consumed by both Level 1 Character Creation and Level 2–20 Level-Up advancement.
- [x] **Declarative Class Restrictions, Cross-Class Feature Upgrade & Scaling Pool Schema (`dnd35e_system.types.ts`, `classes/<id>.json`, `level_ledger.ts`)**:
  - **Zero Hardcoded Class IDs**: Model class restrictions and cross-class stacking rules declaratively on `DnD35ClassDefinitionSchema` and `DnD35ClassFeatureDetailSchema` / `DnD35EffectBundleSchema`:
    - **Declarative Literacy & Conditional Restrictions (`grantsLiteracy`, `activationCondition`, `grantedTags`)**: Add `grantsLiteracy: z.boolean().default(true)` to `DnD35ClassDefinitionSchema` (`false` in `barbarian.json`) and `grantedTags` to `DnD35ClassFeatureDetailSchema`. Any class with `grantsLiteracy: true` projects `trait:literate` onto the actor (as does spending 2 skill points on literacy); `barbarian.json`'s `illiteracy` feature declares `activationCondition: { selfTagsNone: ['trait:literate'] }` and `grantedTags: ['trait:illiterate']` so a 1st-level Barbarian is illiterate until they gain a literate class level or spend 2 skill points, and any literate character who later multiclasses into Barbarian never becomes illiterate—with zero `if (classId === 'barbarian')` branches in code.
    - **Declarative Duplicate Feature Upgrade (`upgradeOnDuplicateFeatureId`)**: Add `upgradeOnDuplicateFeatureId?: string` to `DnD35ClassFeatureDetailSchema`. In `barbarian.json` and `rogue.json` (and future Uncanny Dodge classes), `uncanny_dodge` declares `"upgradeOnDuplicateFeatureId": "improved_uncanny_dodge"`. When `rebuildActorStateFromLevelHistory` aggregates features across class tracks and encounters a second grant of `uncanny_dodge`, it generically upgrades the grant to `improved_uncanny_dodge`.
    - **Declarative Cross-Class Scaling Pools (`scalingPoolContribution` $\to$ `dndData.scalingPools`)**: Add `scalingPoolContribution?: { poolId: string; multiplier?: number; offset?: number; minClassLevel?: number }` to `DnD35ClassFeatureDetailSchema`:
      - `uncanny_dodge` in `barbarian.json` & `rogue.json`: `{ "poolId": "uncanny_dodge_effective_level", "multiplier": 1, "offset": 0 }` (determining the `sum + 4` Rogue level needed to flank).
      - `turn_undead` in `cleric.json` (`{ "poolId": "turn_undead_effective_level", "multiplier": 1, "offset": 0 }`) and `paladin.json` (`{ "poolId": "turn_undead_effective_level", "multiplier": 1, "offset": -3, "minClassLevel": 4 }`).
      - `summon_familiar` in `wizard.json` & `sorcerer.json`: `{ "poolId": "familiar_master_effective_level", "multiplier": 1, "offset": 0 }`.
      - Aggregate all active pool contributions into `dndData.scalingPools: Readonly<Record<string, number>>` during `rebuildActorStateFromLevelHistory`.
- [x] **3-Horizon Computation Boundary & Live Situational Self-Tag Projection (`level_ledger.ts`, `srd_registry.ts`, `modifiers.ts`, `dnd35e_char_builder_steps.ui.ts`)**:
  - **Horizon 1 — Commit-Time Ledger (`levelHistory` in Character Creation & Level-Up)**:
    - Compute per-level skill point budgets strictly from **permanent base Intelligence** (`base + racial + level-up 4th-HD increases + inherentBonus`, excluding temporary buffs or equipped enhancement items per SRD).
    - Separate **Character-Wide Skill Max Rank Cap** (`isEverClassSkill`: max rank is $\text{CharacterLevel} + 3$ if the skill belongs to **any** owned class track in `levelHistory` or selected Cleric domains; otherwise $(\text{CharacterLevel} + 3) / 2$) from **Per-Level Skill Point Purchase Cost** (`isActiveLevelClassSkill`: `1 pt = 1.0 rank` if a class skill of the specific class being leveled right now; `1 pt = 0.5 rank` if cross-class for the class being leveled right now, even when the max cap remains $\text{CharacterLevel} + 3$). Fix the bug in `dnd35e_level_up.ui.ts` where taking a second class wrongly halved the max rank cap of prior class skills.
  - **Horizon 2 — Deterministic Progression Rebuild (`rebuildActorStateFromLevelHistory`)**:
    - Rebuild `tracks`, aggregated `skillRanks`, permanent `feats`, `scalingPools`, and `spellbooksByClass` from `levelHistory`.
    - Emit class feature, domain, racial, and feat `StatModifier`s **with their `condition: { selfTagsAll, selfTagsAny, selfTagsNone }` preserved** (rather than pre-filtering them out at rebuild time) so situational equipment/load/stance changes can toggle them dynamically at Horizon 3 without mutating `levelHistory` or re-running level-up.
  - **Horizon 3 — Live Situational Evaluation (`projectDnD35ActorSemanticTags` & `evaluateDnD35ActorStatDAG`)**:
    - Expand `projectDnD35ActorSemanticTags` to project live situational tags from currently equipped armor/shields (`armor:none`, `armor:light`, `armor:medium`, `armor:heavy`, `shield:none`, `shield:any`, `armor_material:metal`), encumbrance (`load:light`, `load:medium`, `load:heavy`), active conditions/stances, and permanent literacy/feature tags (`trait:literate`, `trait:illiterate`) so DAG Stage 1–4 evaluation and `resolveTypedModifiersWithBreakdown` dynamically activate or suppress conditional features (such as Barbarian *Fast Movement*, Ranger *Combat Style*, or Monk *AC Bonus*) with full `'tag_condition'` provenance.
- [x] **Per-Class Spellbook State, Prestige `advancesSpellcasting` Target Selection & Dynamic Per-Class Spell Steps (`dnd35e.types.ts`, `level_ledger.ts`, `progression.ts`, `character_builder.ts`, `spellcasting.ts`)**:
  - Partition spell repertoires and level-history spell acquisitions by base casting class ID: add `advancedSpellcastingClassIds?: ReadonlyArray<string>` and `learnedSpellsByClass?: Readonly<Record<string, ReadonlyArray<string>>>` to `DnD35CharacterLevelRecord`, and `spellbooksByClass?: Readonly<Record<string, DnD35ClassSpellbookState>>` to `DnD35EntityData` so multiclass casters (e.g. *Wizard / Sorcerer* or *Wizard / Cleric / Mystic Theurge*) maintain strictly isolated spell lists, Caster Levels, governing ability scores (`INT` vs. `WIS` vs. `CHA`), Save DCs, and Arcane Spell Failure rules, and track which class's spell list each cast spell originates from.
  - Update `computeEffectiveClassCastingLevel` and `renderSharedClassStep` so that when leveling in a Prestige Class with `advancesSpellcasting: 'arcane' | 'divine' | 'both' | 'any'`, the player explicitly chooses which eligible base casting class(es) to advance (auto-selected when only one eligible base class exists for that tradition).
  - Instead of mixing multiple spellbooks in one panel, dynamically append **one dedicated `renderSharedClassSpellStep` tab per advanced class that requires manual spell selection** during Level-Up (e.g. `4. Wizard Spellbook (+2 Spells)` and `5. Sorcerer Spells Known` for a dual-arcane *Mystic Theurge*).
- [x] **Divine Prayerbook Automatic Spell List Access & Arcane Selection Budgets (`character_builder.ts`, `dnd35e_char_builder_steps.ui.ts`)**:
  - Exempt Divine `prepared_prayerbook` classes (**Cleric**, **Druid**, **Paladin**, **Ranger**) from manual spell selection in Character Creation and Level-Up, since SRD divine prayerbook casters automatically know all spells on their class list (plus Domain spells for Clerics) when preparing daily slots. Do not spawn a manual spell-picker step for Divine or non-casting classes (allowing direct progression from Feats to Equipment/Confirm, or showing an automatic Divine Prayerbook + Domain summary).
  - Enforce authentic SRD spell selection budgets per advanced Arcane class: **Wizard** (`prepared_spellbook`) automatically receives all 0th-level cantrips (excluding prohibited schools) at Level 1 plus $3 + \max(0, \text{INT mod})$ 1st-level spells, and gains $+2$ free spells of any castable level per subsequent effective Wizard level; **Sorcerer** and **Bard** (`spontaneous`) select their exact incremental `spellsKnown` deltas per spell level.
- [x] **Mandatory Choice Validation & Step/Tab Navigation Gating (`character_builder.ts`, `dnd35e_char_builder.ui.ts`, `dnd35e_level_up.ui.ts`)**:
  - Implement pure step-validation functions (`validateCharacterCreationStep`, `validateLevelUpStep`) checking that all mandatory choices for each step are complete:
    - **Race**: Valid race selected.
    - **Class & Paths**: Valid class and allowed alignment selected; Clerics must select exactly `2` Domains; Specialist Wizards must select valid Prohibited Schools (`validateSpecialistSchoolSelection`); Rangers must select a Favored Enemy; Level-Up every-4th-HD ability score increase and Prestige `advancesSpellcasting` target(s) selected.
    - **Ability Scores (Lv 1)**: Point-Buy cost must equal `draft.pointBuyBudget` in `point_buy` mode.
    - **Skills**: Skill points allocated within budget and rank caps.
    - **Feats**: Selected feats equal `budget.totalSlots`, respecting General vs. Class Bonus slot constraints.
    - **Per-Class Spells**: Required Arcane spellbook / known spells selected for that specific class tab.
    - **Equipment (Lv 1)**: Valid starting equipment package selected.
  - Disable both the **`Next Step →`** / **`Confirm`** buttons and forward **Top Step Tab buttons** (`idx > highestUnlockedStep`) until all mandatory choices on the current and prior steps are satisfied, displaying a clear inline validation prompt indicating which mandatory choice is still required.
- [x] **Feat & Spell Step Filter Buttons (`dnd35e_char_builder_steps.ui.ts`)**:
  - Add category & eligibility filter buttons (`All`, `Eligible`, `General`, `Fighter Bonus`, `Combat / Maneuver`, `Metamagic`, `Spellcasting`) to `renderSharedFeatsStep`.
  - Add spell-level filter buttons (`All`, `0lvl`, `1lvl`, `2lvl`, etc., derived dynamically from castable spell levels for that class) to `renderSharedClassSpellStep`.

---

# 🚀 Phase 24: D&D 3.5e System Content Pillars 3 & 5 — Complete SRD Skills, Feats, Weapons, Armor & Magic Items _(Branch: `DND35`)_

**Goal:** Expand the modular per-record registries in `public/data/rulesets/dnd35e/skills/<id>.json`, `feats/<id>.json`, and `items/<id>.json` (registered in `src/rulesets/dnd35e/system_content_files.ts`) to cover the complete SRD tactical skill matrix, feat prerequisite trees, mundane/exotic armaments, special materials, and magic item compendium—with every passive bonus, rule override, tactical stance, and active capability expressed as a `DnD35EffectBundle` emitting hierarchical `sourcePath` provenance into the **4-Stage Topological Sub-Stat DAG (`evaluateDnD35ActorStatDAG`)**.

## 🟢 Milestone 113: Complete SRD Skill Matrix & Active Dungeon/Combat Skill Verbs (Complete)

Expand `public/data/rulesets/dnd35e/skills/<id>.json` to the full 50-skill SRD modular registry with `effectBundle?: DnD35EffectBundle` rank-threshold grants and active dungeon/combat skill action descriptors, and wire skill checks into the verb and action pipelines.

- [x] **Full 50-Skill SRD Modular Registry (`skills/<id>.json` & `system_content_files.ts`)**: Author all SRD skills as individual modular JSON definitions with `keyAbility`, `trainedOnly`, `acpMultiplier` (`0`, `1`, or `2` for `Swim`), 5-rank `synergyFromSkills` links, and `effectBundle` rank-threshold/action grants (`sourcePath: "skill:<id>/..."`):
  - `Appraise`, `Balance` (5 ranks projects `trait:balance_uncanny_flat_footed` keeping Dex to AC while balancing; synergies from `Tumble`), `Bluff` (*Feint in Combat* standard action, or move action with *Improved Feint* rule override; synergies to `Diplomacy`, `Disguise`, `Intimidate`, `Sleight of Hand`), `Climb`, `Concentration` (defensive casting & spell maintenance), `Craft (alchemy, armorsmithing, bowmaking, trapmaking, weaponsmithing)`, `Decipher Script`, `Diplomacy` (shifts NPC `AttitudeComponent` across `Hostile -> Unfriendly -> Indifferent -> Friendly -> Helpful`; synergies from `Bluff`, `Knowledge (nobility)`, `Sense Motive`), `Disable Device`, `Disguise`, `Escape Artist` (synergy to/from `Use Rope` / grapple checks), `Forgery`, `Gather Information`, `Handle Animal`, `Heal` (`DC 15` First Aid stabilizes dying, Long-Term Care doubles natural healing, Treat Poison/Disease), `Hide`, `Intimidate` (*Demoralize Opponent*: Standard action vs. `10 + target HD + WIS mod` + fear bonuses to apply `Shaken` for 1 round), `Jump` (synergy to/from `Tumble`), `Knowledge (arcana, architecture, dungeoneering, geography, history, local, nature, nobility, religion, the planes)` (Monster Lore check `DC 10 + CR` reveals creature immunities/DR/vulnerabilities in the inspect tooltip), `Listen`, `Move Silently`, `Open Lock` (`DC 20..40` on `LockComponent`), `Perform`, `Profession`, `Ride`, `Search` (active/passive trap and secret door detection, respecting Rogue `trait:trapfinding` for `DC > 20`), `Sense Motive` (resists `Feint` and `Bluff`), `Sleight of Hand`, `Speak Language`, `Spellcraft` (`DC 15 + spellLevel` identifies spell being cast for Counterspell; `DC 20 + spellLevel` identifies scroll/potion; synergies to `Use Magic Device` on scrolls), `Spot`, `Survival` (*Track* feat surface DCs; 5 ranks grants `+2` synergy to `Knowledge (nature)`), `Swim`, `Tumble` (`DC 15` move at half speed through threatened squares without AoO; `DC 25` move through enemy square; 5+ ranks emits `ruleOverride` enhancing *Fighting Defensively* to `+3` Dodge AC and *Total Defense* to `+6` Dodge AC), `Use Magic Device` (`DC 20` activate wand, `DC 20 + CL` decipher/cast scroll, `DC 25` emulate ability score or race, `DC 30` emulate alignment), and `Use Rope`.
- [x] **Remediation — Stance Tag Projection & Declarative Skill Rank Threshold Tags (`dnd35e_ruleset.ts`, `srd_registry.ts`)**:
  - Project `stance:fighting_defensively` and `stance:total_defense` from `TacticalDoctrineComponent` into `mergedSelfTags` inside `evaluateDnD35eEntityDAG` so `tumble.json`'s 5-rank threshold Dodge AC bonuses (`+1` Fighting Defensively / `+2` Total Defense) activate properly when `effectiveTumbleRanks` is zeroed to prevent double-counting.
  - Update `projectDnD35ActorSemanticTags` to evaluate `grantedTags` declaratively from `skillRegistry[skillId].rankThresholdModifiers` rather than relying solely on hardcoded rank checks.
- [x] **Remediation — Tier 1 / Tier 2 Boundary Enforcement & Full Stat-DAG Skill Verb Dispatcher (`ruleset.types.ts`, `skill_verbs.ts`, `apply.system.ts`, `social.system.ts`, `zap.system.ts`, `viewport_snapshot.ts`)**:
  - Remove inline `rulesetId === 'dnd35e'` branches, untyped `Record<string, unknown>` casts, and raw `.base` ability math from Tier 1 Console modules (`apply.system.ts`, `social.system.ts`, `zap.system.ts`, `viewport_snapshot.ts`), routing cleanly through `RulesetContract` hooks (`resolveSkillVerb`, `getValidRulesetVerbsForTarget`, `validateWandActivation`, `projectInspectLoreLines`).
  - Implement Tier 2 `src/rulesets/dnd35e/skill_verbs.ts` (`evaluateActorSkillCheck`, `resolveDnD35eSkillVerb`) evaluating skill checks through the full 4-Stage Topological Stat DAG (incorporating effective ability scores, 5-rank synergies, Armor Check Penalty, typed `StatModifier`s, and fear condition penalties).
- [x] **Remediation — Stateful Dungeon & Combat Skill Verb Mutations (`skill_verbs.ts`)**:
  - Wire `unlock` (`resolveOpenLockCheck`) to read `LockComponent.difficulty` and mutate `LockComponent.locked = false` on success; wire `disarm` (`resolveDisableTrapCheck`) to check `trapfinding`, remove `TrapComponent` on success, or spring `TrapComponent.triggered = true` on a `-5` mishap; wire `search` (`resolveTrapSearchCheck`) to scan nearby tiles for hidden `TrapComponent`s; wire `heal` (`resolveHealSkillCheck`) to stabilize targets (`isStable: true`).
  - Allow `intimidate` and `feint` to target any creature (including combat monsters without `MemoryComponent`), applying `'shaken'` on a successful `resolveDemoralizeCheck` and `'flat_footed'` on a successful `resolveFeintCheck` (with non-humanoid `-4` and animal-intelligence `-8` penalties), and wire `persuade` (`resolveDiplomacyCheck`) to update `AttitudeComponent`.
  - Gate Monster Lore inspect tooltip lines (`Type`, `DR`, `SR`) in `Normal` UI mode behind the player's passive (Take 10) Knowledge check matching the creature's type (`CREATURE_TYPE_TO_KNOWLEDGE_SKILL`, `DC = 10 + HD` via `resolveMonsterLoreCheck`).
- [x] **Remediation — Named Constants & `min_skill_ranks` Prerequisite Validator (`skills.ts`, `aoe_rest.ts`, `dnd35e_validator.ts`)**:
  - Extract all gameplay literals across `skills.ts`, `skill_verbs.ts`, and `aoe_rest.ts` into exported, JSDoc-documented named constants (`AGENTS.md` Rule 12).
  - Extend `validatePrerequisiteNodeReferences` in `dnd35e_validator.ts` to verify that every `min_skill_ranks` prerequisite AST node references a valid skill ID in `sys.skills`.

## 🟢 Milestone 114: Complete SRD Feat Registry, Combat Chains & Metamagic Trees (`public/data/rulesets/dnd35e/feats/<id>.json`) (Complete)

Author the full SRD feat catalog as modular `public/data/rulesets/dnd35e/feats/<id>.json` files using recursive `prerequisites` AST nodes and unified `effectBundle: DnD35EffectBundle` definitions (`usageMode: 'passive' | 'activated' | 'toggle' | 'variable_dial' | 'triggered'`, `modifiers`, `ruleOverrides`, `activatedAbilities`, and `metamagicDescriptor` rules) with `sourcePath: "feat:<id>/..."` provenance feeding `evaluateDnD35ActorStatDAG`.

- [x] **Melee, Tactical Stance & Maneuver Feat Chains (`feats/<id>.json`)**:
  - *Power Attack* (`variable_dial` `0..BAB`) $\to$ *Cleave* (`triggered` extra attack on drop) $\to$ *Great Cleave*; *Improved Bull Rush* (`maneuver:bull_rush:bonus +4`, `maneuver:bull_rush:provokes_aoo = false`); *Improved Overrun*; *Improved Sunder* (`maneuver:sunder:bonus +4`, `maneuver:sunder:provokes_aoo = false`).
  - *Combat Expertise* (`variable_dial` `0..min(5, BAB)`) $\to$ *Improved Disarm*, *Improved Feint* (feint as Move action), *Improved Trip* (`maneuver:trip:bonus +4`, `maneuver:trip:provokes_aoo = false`, `maneuver:trip:followup_attack = true`), *Whirlwind Attack* (`PRIM-3.3` full-attack against all adjacent enemies).
  - *Dodge* (`+1` Dodge AC) $\to$ *Mobility* (`+4` Dodge AC vs. movement AoOs) $\to$ *Spring Attack* (move before and after melee attack without provoking AoO from target).
  - *Weapon Finesse* (`ruleOverride: use_dex_for_light_finesse_melee_attack`), *Weapon Focus* (`+1` atk) $\to$ *Weapon Specialization* (`+2` dmg, Fighter 4th) $\to$ *Greater Weapon Focus* (`+1` atk, Fighter 8th) $\to$ *Greater Weapon Specialization* (`+2` dmg, Fighter 12th), *Improved Critical* (doubles weapon threat range; does not stack with *Keen*).
  - *Two-Weapon Fighting* (`twf_primary_penalty` / `twf_offhand_penalty` reduced to `-4/-4`, or `-2/-2` with light off-hand) $\to$ *Two-Weapon Defense* (`+1` shield AC, `+2` when fighting defensively) $\to$ *Improved Two-Weapon Fighting* (`BAB +6`, 2nd off-hand attack at `-5`) $\to$ *Greater Two-Weapon Fighting* (`BAB +11`, 3rd off-hand attack at `-10`).
  - *Improved Unarmed Strike* $\to$ *Improved Grapple* (`+4` grapple, `maneuver:grapple:provokes_aoo = false`) / *Deflect Arrows* (`triggered` reaction) $\to$ *Snatch Arrows* / *Stunning Fist* (`activated` via `ResourcePoolComponent`: `Fort DC 10 + 1/2 HD + WIS mod` stuns for 1 round).
- [x] **Ranged, Defensive, Save, Skill & Monster Feats (`feats/<id>.json`)**:
  - *Point Blank Shot* (`+1` atk/dmg within 30 ft) $\to$ *Precise Shot* (negates `-4` penalty for firing into melee) $\to$ *Improved Precise Shot* (`BAB +11, DEX 19`, ignores anything less than total cover/concealment); *Far Shot* ($\times 1.5$ projectile range, $\times 2$ thrown range); *Rapid Shot* (`toggle` full-attack modifier); *Manyshot* (`activated` standard action volley); *Shot on the Run*; *Rapid Reload* (light crossbow reload is free action, heavy is move action); *Quick Draw* (draw weapon as free action).
  - *Combat Reflexes* (`max_aoo_per_round = 1 + DEX mod`, allows AoOs while flat-footed), *Blind-Fight* (reroll miss chance from concealment, invisible melee attackers gain no `+2` bonus), *Improved Initiative* (`+4` initiative), *Toughness* (`+3` HP), *Endurance* $\to$ *Diehard* (automatically stabilize at `-1..-9 HP` and act as `Disabled` instead of unconscious), *Iron Will*, *Lightning Reflexes*, *Great Fortitude*, *Skill Focus*, *Alertness*, *Stealthy*, *Nimble Fingers*, *Acrobatic*, *Agile*, *Athletic*, *Deceitful*, *Deft Hands*, *Diligent*, *Investigator*, *Magical Aptitude*, *Negotiator*, *Persuasive*, *Self-Sufficient*.
  - Monster Feats: *Multiattack* (shifts `secondary_natural_penalty` from `-5` to `-2`), *Multiweapon Fighting* $\to$ *Improved / Greater Multiweapon Fighting* (for 3+ armed actors like Mariliths), *Ability Focus* (`+2` DC to a special attack), *Awesome Blow*, *Empower Spell-Like Ability*, *Quicken Spell-Like Ability*, *Flyby Attack*, *Hover*, *Improved Natural Armor* (`+1` natural armor), *Improved Natural Attack* (increases natural weapon damage by 1 size step), *Snatch*, *Wingover*.
- [x] **Spellcasting & Metamagic Feats (`feats/<id>.json`)**:
  - *Combat Casting* (`+4` Concentration when casting defensively or grappling), *Spell Focus* (`+1` DC to chosen school) $\to$ *Greater Spell Focus* (`+1` additional DC), *Spell Penetration* (`+2` CL check vs. SR) $\to$ *Greater Spell Penetration* (`+2` additional vs. SR), *Augment Summoning* (`+4` enhancement `STR` and `CON` to summoned creatures), *Natural Spell* (`ruleOverride: allow_spellcasting_in_wild_shape`), *Eschew Materials*.
  - Metamagic (`PRIM-3.4`): *Empower Spell* (`+2` slot), *Enlarge Spell* (`+1` slot, doubles range), *Extend Spell* (`+1` slot, $\times 2$ duration), *Heighten Spell* (variable slot), *Maximize Spell* (`+3` slot), *Quicken Spell* (`+4` slot, swift action), *Silent Spell* (`+1` slot), *Still Spell* (`+1` slot), *Widen Spell* (`+3` slot, $+100\%$ burst/emanation/spread area).

## 🟢 Milestone 115: Complete SRD Weapons, Armors, Special Materials & Magic Item Compendium (`public/data/rulesets/dnd35e/items/<id>.json`) (Complete)

Define a modular `public/data/rulesets/dnd35e/items/<id>.json` registry (`DnD35ItemDefinitionSchema` registered in `system_content_files.ts`) where mundane armaments, special materials, and magic items carry `effectBundle?: DnD35EffectBundle` modifiers emitted with `sourcePath: "item:<itemId>/..."` that feed directly into `evaluateDnD35ActorStatDAG` (Stages 1–4) when equipped in `EquipmentComponent.slots`.

- [x] **Simple, Martial & Exotic Weapons (`items/<id>.json`)**:
  - **Simple**: Gauntlet, Unarmed Strike, Dagger (`1d4`, `19–20/×2`, 10 ft thrown), Punching Dagger (`×3`), Spiked Gauntlet, Light Mace, Sickle, Club, Heavy Mace, Morningstar (`bludgeoning and piercing`), Shortspear, Longspear (`reach 10 ft`, brace vs. charge), Quarterstaff (double weapon `1d6/1d6`), Spear, Heavy/Light Crossbow, Dart, Javelin, Sling.
  - **Martial**: Throwing Axe, Light Hammer, Handaxe (`×3`), Kukri (`18–20/×2`), Light Pick (`×4`), Sap (nonlethal), Short Sword, Battleaxe (`1d8/×3`), Flail (`+2` disarm, trip), Longsword (`1d8`, `19–20/×2`), Heavy Pick (`×4`), Rapier (`18–20/×2`, finesse), Scimitar (`18–20/×2`), Trident, Warhammer (`1d8/×3`), Falchion (`2d4`, `18–20/×2`), Glaive (`1d10`, `×3`, reach), Greataxe (`1d12/×3`), Greatclub (`1d10`), Greatsword (`2d6`, `19–20/×2`), Guisarme (`2d4/×3`, reach, trip), Halberd (`1d10/×3`, trip), Lance (reach), Ranseur (`2d4/×3`, reach, `+2` disarm), Scythe (`2d4/×4`, trip), Shortbow / Composite Shortbow, Longbow / Composite Longbow (`STR` rating bonus to damage).
  - **Exotic**: Kama, Nunchaku, Sai, Siangham, Bastard Sword (`1d10`, 1H exotic / 2H martial), Dwarven Waraxe (`1d10/×3`, 1H exotic / 2H martial), Whip (15 ft reach, nonlethal, trip/disarm), Orc Double Axe, Spiked Chain (`2d4`, 5 ft & 10 ft reach, finesse, trip, `+2` disarm), Dwarven Urgrosh, Gnome Hooked Hammer, Two-Bladed Sword, Hand Crossbow, Repeating Crossbow, Shuriken, Bolas, Net.
- [x] **Light, Medium & Heavy Armors, Shields & Special Material Variants (`items/<id>.json` via `PRIM-5.1`)**:
  - **Light**: Padded (`+1 AC, Max Dex +8, ACP 0, ASF 5%`), Leather (`+2 AC, Max Dex +6, ACP 0, ASF 10%`), Studded Leather (`+3 AC, Max Dex +5, ACP -1, ASF 15%`), Chain Shirt (`+4 AC, Max Dex +4, ACP -2, ASF 20%`), **Mithral Chain Shirt** (`+4 AC, Max Dex +6, ACP 0, ASF 10%`).
  - **Medium**: Hide (`+3 AC`), Scale Mail (`+4 AC`), Chainmail (`+5 AC`), Breastplate (`+5 AC, Max Dex +3, ACP -4, ASF 25%`), **Mithral Full Plate** (treated as Medium armor: `+8 AC, Max Dex +3, ACP -3, ASF 25%`).
  - **Heavy**: Splint Mail (`+6 AC`), Banded Mail (`+6 AC`), Half-Plate (`+7 AC`), Full Plate (`+8 AC, Max Dex +1, ACP -6, ASF 35%`), **Adamantine Full Plate** (`DR 3/-`).
  - **Shields**: Buckler (`+1 AC`, allows bow use without penalty, `-1` atk if attacking with buckler arm), Light Wooden/Steel Shield (`+1 AC`), Heavy Wooden/Steel Shield (`+2 AC`), **Darkwood Heavy Shield** (`ACP 0`), Tower Shield (`+4 AC`, `-2` attack rolls, `Max Dex +2`, can grant Total Cover as a Standard action).
- [x] **Weapon/Armor Magical Properties, Wondrous Items (Anatomical Slots), Rings, Rods, Staves, Wands, Scrolls & Potions (`items/<id>.json`)**:
  - **Weapon & Armor Properties**: `+1` to `+5` Enhancement (emitting `enhancement` bonus to `worn_armor_bonus` / `worn_shield_bonus` in DAG Stage 3 or weapon attack/damage), *Flaming*, *Frost*, *Shock*, *Corrosive*, *Screaming*, *Flaming/Frost/Shock Burst*, *Keen*, *Ghost Touch* (emits `effectTags: ['ghost_touch']` so DAG Stage 4 preserves armor/shield AC against incorporeal touch attacks), *Holy*, *Unholy*, *Axiomatic*, *Anarchic*, *Bane* (`undead`, `giant`, `orc`, `goblinoid`, `dragon`, `evil_outsider` via `targetTagsAny`), *Disruption* (Undead Will DC 14 or destroyed on bludgeoning hit), *Wounding*, *Speed*, *Vorpal*, *Brilliant Energy*, *Animated* Shield, *Fortification* (Light `25%` / Moderate `75%` / Heavy `100%`), *Spell Resistance* (`13/15/17/19`), *Shadow*, *Silent Moves*, *Slick*.
  - **Wondrous Items & Rings (`effectBundle` with `sourcePath: "item:<id>/..."`)**: *Headband of Intellect* (`+2/+4/+6` enhancement `INT`), *Periapt of Wisdom* (`+2/+4/+6` enhancement `WIS`), *Cloak of Charisma* (`+2/+4/+6` enhancement `CHA`), *Belt of Giant Strength* (`+4/+6` enhancement `STR`), *Gloves of Dexterity* (`+2/+4/+6` enhancement `DEX`), *Amulet of Health* (`+2/+4/+6` enhancement `CON`), *Amulet of Natural Armor* (`+1..+5` enhancement to `natural_armor` in DAG Stage 3), *Amulet of Mighty Fists* (`+1..+5` enhancement to natural/unarmed attacks), *Ring of Protection* (`+1..+5` `deflection` AC), *Cloak of Resistance* (`+1..+5` `resistance` to all saves), *Bracers of Armor* (`+1..+8` `armor` AC with `effectTags: ['force']`), *Boots of Speed* (free-action *Haste* 10 rounds/day via `ResourcePoolComponent`), *Boots of Striding and Springing* (`+10 ft` enhancement speed, `+5` competence `Jump`), *Cloak of Elvenkind* (`+5` competence `Hide`), *Boots of Elvenkind* (`+5` competence `Move Silently`), *Goggles of Night* (Darkvision 60 ft), *Ring of Evasion*, *Ring of Freedom of Movement*, *Ring of Invisibility*, *Ring of Regeneration*, *Bag of Holding* (`I–IV` weight reduction), *Handy Haversack* (retrieving item is a Move action that does not provoke AoO).
  - **Consumables & Charged Items**: Potions/Oils (*Cure Light/Moderate/Serious Wounds*, *Barkskin*, *Shield of Faith*, *Bull's Strength*, *Invisibility*, *Heroism*, *Neutralize Poison*, *Remove Paralysis*), Arcane/Divine Scrolls (`spell_completion`), Wands (`50` charges, `spell_trigger`), Staves (*Staff of Fire*, *Staff of Frost*, *Staff of Healing*, *Staff of Power*), and Metamagic Rods (*Lesser/Normal/Greater Empower, Extend, Maximize, Quicken, Silent*).

## 🟢 Milestone 115.1: Declarative Rule-Override Routing, Codified Crit Threat Expansion, Per-Strike Weapon-Scoped Modifiers & Data-Driven Cleanup (Complete)

Eliminate the remaining hardcoded feat/skill/class/weapon checks across `src/rulesets/dnd35e/` and `src/rendering/ui/dnd35e_char_builder_feats.ui.ts`, routing all combat rule overrides, critical threat range expansions, weapon-specific feat bonuses, tactical doctrine dials, Tumble defensive fighting synergy, monster class curve hydration, and feat category filters through declarative JSON definitions and the 4-Stage Topological Stat DAG (`AGENTS.md` Rules 12, 16, 17, 19, and 20).

- [x] **Codified Non-Stacking Critical Threat Expansion (`stats.types.ts`, `stacking_engine.ts`, `weapon_profile_parser.ts`, `attack_routine.ts`, `dnd35e_equipped_item_dag.ts`, `feats/improved_critical*.json`)**:
  - Add `'threat_expansion'` to `BonusType` (`src/rulesets/dnd35e/types/stats.types.ts` and `DnD35BonusTypeSchema`) as a non-stacking bonus type in `resolveTypedModifiersWithBreakdown`.
  - Have `magicalProperties.keen` (in `collectEquippedItemDAGContributions`) and `improved_critical.json` (plus weapon-specific `improved_critical_<weaponId>`) emit `{ targetStat: 'crit_threat_doubling', value: 1, bonusType: 'threat_expansion', condition: { effectTagsAny: ['weapon:<weaponId>'] } }` with full `sourcePath` provenance (`item:<id>/keen` vs. `feat:improved_critical/threat_expansion`).
  - Resolve per-strike critical threat expansion via `resolveTypedModifiersWithBreakdown` in `resolveActorAttackRoutine` (`attack_routine.ts`) and remove the hardcoded `hasImprovedCrit` / `isKeen || hasImprovedCrit` feat-ID check from `weapon_profile_parser.ts`, so *Keen*, *Improved Critical*, and *Keen Edge* automatically compete in the `'threat_expansion'` bucket (recording shadowed losers in `shadowedModifiers`) while allowing any `'untyped'` threat modifier to stack.
- [x] **Pure Declarative `featRuleOverrides` Routing in Combat, DAG & Proficiency Resolvers (`dnd35e_dag_adapter.ts`, `dnd35e_combat_adapter.ts`, `weapon_profile_parser.ts`)**:
  - Remove direct `dndData.feats?.includes('weapon_finesse' | 'two_weapon_fighting' | 'multiweapon_fighting' | 'multiattack')` checks from `evaluateDnD35eEntityDAG` (`dnd35e_dag_adapter.ts`) and derive `hasWeaponFinesse` and `CombatRuleOverrides` (`twfPrimaryPenalty`, `twfOffHandPenalty`, `secondaryNaturalPenalty`, `extraOffHandAttacks`) strictly from active `ruleOverrides` (`use_dex_for_light_finesse_melee_attack`, `twf_primary_penalty`, `twf_offhand_penalty`, `secondary_natural_penalty`, `extra_offhand_attacks`).
  - Remove direct `attackerData.feats?.includes('cleave' | 'great_cleave')` checks from `resolveDnD35eMeleeAttack` (`dnd35e_combat_adapter.ts`) and evaluate Cleave / Great Cleave eligibility from active `ruleOverrides` (`cleave_followup_on_drop`, `great_cleave_unlimited_on_drop`).
  - Replace hardcoded `exotic_weapon_proficiency` and `weaponItemId.includes('dwarven')` checks in `evaluateNonproficiencyPenalty` (`weapon_profile_parser.ts`) with declarative `familiaritySubtypes` and active `ruleOverrides` / self-tags (`proficiency:exotic`, `proficiency:weapon:<id>`).
- [x] **Per-Strike Weapon-Scoped Feat & Item Modifiers (`attack_routine.ts`, `dnd35e_dag_adapter.ts`, `feats/weapon_focus*.json`, `feats/weapon_specialization.json`, `feats/greater_weapon_*.json`)**:
  - Pass candidate `statModifiers` and actor `selfTags` into `resolveActorAttackRoutine` (`attack_routine.ts`) and evaluate per-strike weapon-scoped modifiers using `effectTags: ['weapon:<id>', 'weapon_category:<simple|martial|exotic>', 'weapon_effort:<light|one_handed|two_handed>', 'attack_source:<manufactured|natural>']`.
  - Scope `weapon_focus_*.json`, `weapon_specialization.json`, `greater_weapon_focus.json`, and `greater_weapon_specialization.json` modifiers with `condition: { effectTagsAny: ['weapon:<id>'] }` so weapon-specific attack/damage bonuses apply strictly to strikes made with the matching weapon rather than bleeding across all weapons in a mixed full-attack routine.
- [x] **Data-Driven Tactical Doctrine Dials & Pure Tumble Rank-Threshold Synergy (`tactical_doctrine.ts`, `dnd35e_dag_adapter.ts`)**:
  - Extract active `TacticalDialDescriptor[]` dynamically from the actor's owned feats/features (`featDef.effectBundle.activatedAbilities[].variableDial` in `power_attack.json` and `combat_expertise.json`), keeping `CANONICAL_TACTICAL_DIALS` only as a fallback when no system content registry is loaded.
  - Remove the duplicate `hasTumbleSynergy = dndFloor(tumbleRanks) >= 5` branch from `evaluateTacticalDoctrineModifiers` (`tactical_doctrine.ts`) and the `effectiveTumbleRanks` workaround from `dnd35e_dag_adapter.ts`, so `tactical_doctrine.ts` emits only baseline stance modifiers (`+2` Fighting Defensively, `+4` Total Defense) while `tumble.json`'s 5-rank `rankThresholdModifiers` (conditioned on `stance:fighting_defensively` / `stance:total_defense`) supply the additional `+1` / `+2` Dodge AC declaratively.
- [x] **Data-Driven Class Curves, Literacy, Domain Spell Slots, Skill Take-10/20 Flags & UI Feat Category Filters (`race_hydrator.ts`, `semantic_tags.ts`, `dnd35e_combat_adapter.ts`, `builder_spells.ts`, `skills.ts`, `dnd35e_char_builder_feats.ui.ts`)**:
  - Update `hydrateRaceAsArchetype` (`race_hydrator.ts`) to read `babCurve`, `fortCurve`, `refCurve`, and `willCurve` directly from `clsDef` (`sysContent.classes[cl.classId]`) instead of checking `cl.classId === 'warrior' || cl.classId === 'fighter'`.
  - Pass `sysContent?.classes` and `sysContent?.skills` into `projectDnD35ActorSemanticTags` inside `dnd35e_combat_adapter.ts` and remove the legacy `'barbarian'` string check from `semantic_tags.ts`.
  - Update `getSpellLevelForClass` (`builder_spells.ts`) to check `domainIds.length > 0` (or class `domainSpellSlots` presence) rather than `classId === 'cleric'`, and update `resolveSkillCheck` (`skills.ts`) to rely strictly on `params.definition.take10Allowed === false` / `take20Allowed === false` without checking `skillId === 'use_magic_device'`.
  - Replace the hardcoded `COMBAT_FEAT_IDS` array and substring heuristics in `classifyFeatCategory` (`src/rendering/ui/dnd35e_char_builder_feats.ui.ts`) with declarative classification derived from `feat.isFighterBonusFeat`, `feat.metamagicDescriptor`, and `feat.effectBundle`.

---

# 🚀 Phase 25: D&D 3.5e System Content Pillar 4 — Comprehensive SRD Grimoire (0th–9th Level Arcane & Divine Spells) _(Branch: `DND35`)_

**Goal:** Expand the modular spell registry in `public/data/rulesets/dnd35e/spells/<id>.json` into a comprehensive SRD 3.5e Grimoire (levels 0–9 across Wizard/Sorcerer, Cleric, Druid, Bard, Paladin, Ranger, Assassin, Blackguard, and 22 Cleric Domains) with explicit `levelByClass`, `levelByDomain`, `subschool`, `descriptors` (`['mind_affecting', 'fear', 'fire', 'force', ...]`), and `effectBundle?: DnD35EffectBundle` grants emitting `sourcePath: "spell:<spellId>:<castId>/..."` provenance into the 4-Stage Topological Stat DAG, paired with `FieldComponent` spatial zones (`PRIM-4.2`), Concentration Maintainers (`PRIM-4.1`), Dispel resolvers (`PRIM-4.3` via `revokeModifiersByPathPrefix`), and Polymorph overlays (`PRIM-2.3`).

## 🟢 Milestone 116: Low-Level Tactical Spells (0th–3rd Level Arcane & Divine) (`public/data/rulesets/dnd35e/spells/<id>.json`)

Upgrade `DnD35SpellDefinitionSchema` with `levelByClass`, `levelByDomain`, `levelByAccessTag`, `subschool`, `descriptors`, `effectUnits`, and `effectBundle`, and author the foundational dungeon-crawling spell repertoire (Levels 0–3 + complex multi-role tethered showcase *Battletide*) in `public/data/rulesets/dnd35e/spells/<id>.json`.

- [x] **0th–1st Level Spells (`spells/<id>.json`)**:
  - **Arcane**: *Acid Splash* (`1d3` ranged touch, no SR), *Ray of Frost*, *Daze* (`Will negates`, `descriptors: ['mind_affecting']`, Humanoid $\le 4$ HD), *Resistance*, *Detect Magic* (`Concentration`), *Light*, *Mage Armor* (`+4` `armor` AC with `effectTags: ['force']` so DAG Stage 4 applies it vs. incorporeal touch attacks), *Shield* (`+4` `shield` AC with `effectTags: ['force']`, `ruleOverride: immune_magic_missile`), *Grease* (10-ft square field: `Ref save` or fall `prone`, `Balance DC 10` to move), *Sleep* (`4 HD` pool in 10-ft burst, lowest HD first, `descriptors: ['mind_affecting', 'sleep']`), *Color Spray* (15-ft cone: unconscious/blinded/stunned by HD), *Charm Person*, *Magic Missile* ($1\text{ to }5$ missiles at CL $1,3,5,7,9$, `descriptors: ['force']`), *Burning Hands* (15-ft cone), *Shocking Grasp* (`+3` attack if target wears metal), *True Strike* (`+20` `insight` on next attack, ignores concealment), *Ray of Enfeeblement* (`1d6 + min(5, floor(CL/2))` `STR` penalty, min 1 `STR`), *Enlarge Person* / *Reduce Person* (emits Stage 1 `'size'` modifier `+1` or `-1` step in the Stat DAG, automatically cascading size deltas and weapon dice scaling), *Expeditious Retreat* (`+30 ft` enhancement speed), *Feather Fall* (`Immediate` action).
  - **Divine**: *Guidance*, *Cure Minor Wounds*, *Virtue* (`1` temp HP), *Bless* (50-ft burst `+1` `morale` attack and save vs. `descriptor:fear`), *Bane*, *Command*, *Divine Favor* (`+1..+3` `luck` atk/dmg), *Shield of Faith* (`+2..+5` `deflection` AC), *Sanctuary* (`Will save` required to attack target), *Protection from Evil/Chaos/Good/Law* (`+2` `deflection` AC and `+2` `resistance` save conditional on `sourceTagsAny: ['alignment:evil']`, blocks mental control and summoned natural attacks), *Entangle* (40-ft radius difficult terrain + `Entangled` condition), *Faerie Fire* (negates concealment/blur/invisibility), *Shillelagh*, *Produce Flame*, *Cure Light Wounds* / *Inflict Light Wounds* (`1d8 + min(5, CL)`).
- [x] **2nd–3rd Level Spells (`spells/<id>.json`)**:
  - **Offense & Rays**: *Scorching Ray* ($1\text{ to }3$ `4d6` fire ranged touch rays at CL $3, 7, 11$), *Melf's Acid Arrow* (`2d4` acid per round for $1 + \lfloor\text{CL}/3\rfloor$ rounds, no SR), *Shatter*, *Sound Burst* (`1d8` sonic + `Fort save` stun), *Spiritual Weapon* (force weapon attacking at `BAB + WIS mod`), *Fireball* (`min(10, CL)d6` 20-ft spread), *Lightning Bolt* (`min(10, CL)d6` 120-ft line), *Searing Light* (`5d8` vs. general, `10d6` vs. `type:undead`, `10d8` vs. light-vulnerable undead), *Vampiric Touch* (`min(10, floor(CL/2))d6` melee touch damage granted as temporary HP).
  - **Control, Zones & Debuffs (`PRIM-4.2`)**: *Web* (20-ft spread field: `Ref save` or grappled/entangled, flammable), *Glitterdust* (10-ft spread: `Will save` or `Blinded`, outlines invisible creatures for `-40` Hide), *Darkness* / *Daylight* (20-ft illumination shift field), *Silence* (20-ft mobile/stationary emanation suppressing `verbal_casting` and `descriptor:sonic` damage), *Consecrate* / *Desecrate* (20-ft Undead turning/stat modifier zone), *Invisibility Purge* (5 ft/CL mobile aura stripping invisibility), *Hold Person* (`Will negates` paralysis with each-round retry), *Blindness/Deafness* (`Fort negates`), *Ghoul Touch*, *Slow* (`Will negates`: staggered to single standard/move action, `-1` atk/AC/Ref, half speed), *Stinking Cloud* (20-ft cloud: `Fort save` or `Nauseated`), *Sleet Storm*.
  - **Buffs & Utility (`effectBundle` with `sourcePath: "spell:<id>/..."`)**: *Bull's Strength*, *Cat's Grace*, *Bear's Endurance*, *Fox's Cunning*, *Owl's Wisdom*, *Eagle's Splendor* (`+4` `enhancement` to ability in DAG Stage 2), *Barkskin* (`+2..+5` `enhancement` to `natural_armor` in DAG Stage 3), *Mirror Image* (`1d4 + floor(CL/3)` figment decoys), *Blur* (`20%` concealment), *Displacement* (`50%` concealment), *Blink*, *Invisibility*, *See Invisibility*, *Resist Energy* (`10/20/30` energy resistance at CL $1, 7, 11$), *Protection from Energy* (absorbs `12 × CL` max 120 energy damage), *Haste* (1 extra full-attack strike, `+1` untyped atk, `+1` `dodge` AC/Ref, `+30 ft` `enhancement` speed), *Fly* (`60 ft` good flight), *Keen Edge*, *Greater Magic Weapon* (`+1..+5` weapon enhancement), *Magic Vestment* (`+1..+5` `enhancement` to `worn_armor_bonus` / `worn_shield_bonus` in DAG Stage 3), *Prayer* (`+1` `luck` to allies, `-1` to foes), *Dispel Magic* (`PRIM-4.3` stripping spell effects via `revokeModifiersByPathPrefix`), *Remove Curse*, *Remove Disease*, *Remove Blindness/Deafness*, *Cure Moderate/Serious Wounds*, *Battletide*.

## 🟢 Milestone 117: Mid- & High-Level Spells (4th–9th Level Arcane & Divine) (`public/data/rulesets/dnd35e/spells/<id>.json`) (Complete)

Complete the high-level SRD spell progression (Levels 4–9) across modular `public/data/rulesets/dnd35e/spells/<id>.json` files for advanced dungeon levels, boss encounters, and high-ECL play.

- [x] **4th–6th Level Spells (`spells/<id>.json`)**:
  - **4th Level**: *Dimension Door* (instant tactical teleport, ends actor's turn), *Stoneskin* (`DR 10/adamantine` absorbing up to `10 × CL` max 150 damage), *Greater Invisibility* (does not break on attack), *Evard's Black Tentacles* (20-ft grapple field: `CL + 4 + 4` grapple bonus dealing `1d6+4` bludgeoning/round), *Solid Fog* (20-ft fog reducing speed to 5 ft and `-2` melee atk/dmg, no save), *Ice Storm* (`3d6` bludgeoning + `2d6` cold in 20-ft cylinder, no save), *Wall of Fire* / *Wall of Ice* (linear/ring barrier fields), *Phantasmal Killer* (`Will disbelief` then `Fort partial 3d6` or instant death, `descriptors: ['mind_affecting', 'fear', 'death']`), *Fear* (30-ft cone `Panicked` or `Shaken`), *Enervation* (`1d4` negative levels ranged touch via `applyNegativeLevelsToActor`, no save), *Divine Power* (BAB becomes equal to Character Level, `+6` `enhancement` `STR`, `+1` temp HP/CL), *Freedom of Movement* (automatic success on grapple/escape artist, immune to paralysis/solid fog/web/slow), *Death Ward* (immunity to `descriptor:death` spells, energy drain, and negative energy), *Restoration* (cures ability drain and negative levels), *Flame Strike* (10-ft cylinder `min(15, CL)d6`: half fire, half divine power), *Cure Critical Wounds*, *Neutralize Poison*.
  - **5th Level**: *Cone of Cold* (60-ft cone `min(15, CL)d6` cold), *Cloudkill* (20-ft mobile poison gas killing $\le 3$ HD, `Fort` save vs. death for 4–6 HD, `1d4 CON` damage/round for 6+ HD), *Hold Monster*, *Feeblemind* (`INT` and `CHA` drop to 1, `-4` save for arcane casters), *Baleful Polymorph* (`PRIM-2.3`), *Telekinesis* (`Concentration` or instantaneous combat maneuver / violent thrust), *Wall of Force* (immutable invisible barrier blocking LoE), *Wall of Stone*, *Righteous Might* (Stage 1 `'size'` `+1` step, `+4` `size` `STR`, `+2` `size` `CON`, `+2` `enhancement` to `natural_armor`, `DR 3/5/9 evil` or `good`), *Slay Living* (melee touch `Fort DC` or die, `3d6 + CL` on save, `descriptors: ['death']`), *Spell Resistance* (`SR = 12 + CL`), *True Seeing* (120 ft sees through darkness, invisibility, blur, displacement, illusions, and polymorph), *Breath of Life* / *Raise Dead*.
  - **6th Level**: *Disintegrate* (`2 × CL d6` max `40d6` ranged touch ray, `Fort partial 5d6`), *Chain Lightning* (`min(20, CL)d6` primary + half to `CL` secondary targets), *Flesh to Stone* / *Stone to Flesh*, *Antimagic Field* (10-ft mobile emanation suppressing all `magical`, `spell`, `sp`, and `su` effects), *Globe of Invulnerability* (suppresses 0th–4th level spells in 10-ft emanation), *Greater Dispel Magic* (`PRIM-4.3` up to `+20` CL check), *Heal* (restores `10 × CL` max 150 HP and cures blinded, confused, dazed, dazzled, deafened, diseased, exhausted, fatigued, feebleminded, insanity, nauseated, poisoned, sickened, stunned, and ability damage) / *Harm*, *Blade Barrier* (`min(15, CL)d6` force wall), *Heroes' Feast*.
- [x] **7th–9th Level Apex Spells & Summoning Chains (`spells/<id>.json`)**:
  - **Summoning Progression**: *Summon Monster I–IX* and *Summon Nature's Ally I–IX* (1-round casting time, spawning celestial/fiendish/elemental/animal allies synthesized from unified `races/<id>.json` + `templates/<id>.json` for `1 round/CL` with *Augment Summoning* `+4` enhancement `STR`/`CON` support).
  - **7th–9th Level**: *Finger of Death* (`Fort partial 3d6 + CL` or die), *Delayed Blast Fireball* (`min(20, CL)d6`), *Prismatic Spray* (7-color random ray table), *Power Word Blind / Stun / Kill* (HP-threshold no-save compulsion: $\le 100$ / $\le 150$ / $\le 200$ HP), *Forcecage*, *Spell Turning* (`1d4 + 6` spell levels reflected), *Holy Word / Blasphemy / Dictum / Word of Chaos* (CL-differential `deafened` / `blinded` / `paralyzed` / `killed` + extraplanar banishment), *Fire Storm*, *Regenerate*, *Horrid Wilting* (`min(20, CL)d6` desiccation, `d8` vs. water/plant), *Polar Ray* (`min(25, CL)d6` cold ray), *Mind Blank* (total immunity to `descriptor:mind_affecting` and `school:divination`), *Iron Body* (`DR 15/adamantine`, `+6` enhancement `STR`, `-6` penalty `DEX`, poison/crit immunity), *Shapechange* (`PRIM-2.3` free-action form shifting across `races/<id>.json`), *Meteor Swarm* (4 × `2d6` bludgeoning ranged touch + `6d6` fire 40-ft spreads), *Energy Drain* (`2d4` negative levels), *Wail of the Banshee* (`Fort` save or die in 40-ft spread), *Implosion*, *Mass Heal*, *Miracle* / *Wish*, and *Time Stop* (`1d4 + 1` rounds of apparent time to buff/reposition/summon).

---

# 🚀 Phase 26: D&D 3.5e Tactical HUD, Character Sheet, Spellbook UI, Active Combat/Skill Loops & Showcase Campaign Polish _(Branch: `DND35` -> Merge to `master`)_

**Goal:** Surface every D&D 3.5e system and content pillar through tactile dark-fantasy CRPG UI panels (Doctrine & Maneuver Bar, 6-Tab Character Sheet with DAG Provenance Tooltips, Vancian Spellbook & Domain Preparation, Active Class Feature & Skill Action Bar, Interactive Level-Up Trigger) wired directly into `dnd35eRulesetContract` and the main game loop, and upgrade `dnd35e-crypt` (*The Sunless Reliquary*) into a deep showcase adventure before merging `DND35` into `master`.

## 🟢 Milestone 118: D&D 3.5e Character Sheet, Visual Anatomical Paper Doll, Tactical Doctrine & Maneuver Bar, Vancian Spellbook, In-Game UI Overhaul & Resizable Layout Panels (Complete)

Build and polish the ruleset-specific UI views (`src/rendering/ui/dnd35e_sheet.ui.ts`, `dnd35e_spellbook.ui.ts`, `dnd35e_doctrine_bar.ui.ts`, `equipment.ui.ts`), Console UI Slot & Modal Host API (`src/rendering/ui/cartridge_ui_registry.ts`, `src/rendering/ui/dnd35e_ui_adapter.ts`), and core layout splitters (`src/styles/layout.css`, `src/rendering/ui/resizable_panels.ui.ts`), wiring all D&D 3.5e combat maneuvers, full-attack routines, class ability activations, skill verbs, and interactive level-ups into a cohesive dark-fantasy CRPG interface.

- [x] **Console UI Slot & Modal Host API & Cartridge UI Adapter (`src/rendering/ui/cartridge_ui_registry.ts`, `src/rendering/ui/dnd35e_ui_adapter.ts`, `src/core/modal_manager.ts`)**:
  - Evict all D&D 3.5e-specific `UIMode` members (`UIMode.CharCreation`, `UIMode.LevelUp`) and direct cartridge imports from Tier 1 Console files (`game-state.types.ts`, `presenter.ts`, `session_dom.ts`, `session_controller.ts`, `input_handler.ts`, `hud_alerts.ui.ts`).
  - Provide a generic Console UI Slot & Modal Host API (`UIMode.CartridgeModal`, `activeCartridgeModalId`, `IntentType.ToggleCartridgeModal`) so any ruleset cartridge can register custom modals (`'char_creation'`, `'level_up'`, `'character_sheet'`, `'spellbook'`), command dock items, HUD alert ribbons, and side-stack HUD panels without modifying Tier 1 Console files.
- [x] **HUD Tactical Doctrine Dials, Combat Maneuvers, Active Class Abilities & Level-Up Banner (`src/rendering/ui/dnd35e_doctrine_bar.ui.ts`, `dnd35e_doctrine_actions.ts`)**:
  - Dynamically render compact HUD sliders and toggle switches from the player's active `DnD35EffectBundle` (`variable_dial`, `toggle`, `triggered`) and `TacticalDoctrineComponent` entries (*Power Attack* `0..BAB` slider, *Combat Expertise* `0..min(5, BAB)` slider, *1H / 2H / Double-Weapon Grip* toggle, *Fighting Defensively / Total Defense* toggle) so tactical stances adjust in 1 click without mid-turn modal popups.
  - Display live `5-Tier Action Budget` pips (`Standard`, `Move`, `Swift / Immediate Debt`, `AoO`) and surface a glowing HUD **`[Level Up Available!]`** alert ribbon and hotkey (`L`) opening `dnd35e_level_up.ui.ts` whenever XP crosses the next `ECL` threshold.
- [x] **Visual D&D 3.5e Anatomical Paper Doll & In-Game HUD Overhaul (`src/rendering/ui/equipment.ui.ts`, `src/rendering/ui/inventory.ui.ts`, `src/styles/modals.css`)**:
  - Replace the flat text-list equipment sidebar with a visual **Anatomical Paper Doll** layout positioning interactive slot cards (`Head`, `Eyes`, `Neck`, `Shoulders`, `Torso`, `Body/Armor`, `Waist`, `Arms/Wrists`, `Hands`, `Ring L`, `Ring R`, `Feet`, `Main Hand`, `Off Hand` + dynamic extra limb / Wild Shape melded slot states), showing equipped item icons/glyphs, 4-char slot tags, and click-to-unequip actions.
- [x] **7-Tab D&D 3.5e Character Sheet (`src/rendering/ui/dnd35e_sheet.ui.ts`, `dnd35e_sheet_overview_tab.ui.ts`, `dnd35e_sheet_skills_tab.ui.ts`, `dnd35e_sheet_feats_abilities_tab.ui.ts`)**:
  - **Overview & Combat DAG Breakdown Tab**: 6 Ability Scores with effective modifiers, `Full / Touch / Flat-Footed AC` breakdown (`evaluateDnD35ActorStatDAG` active/shadowed diagnostics), `Fort / Ref / Will` save breakdowns, and Full-Attack Routine strike preview (`attackRoutine.strikes`).
  - **Classes, Racial HD & Level History Tab**: Chronological breakdown of `levelHistory` (`1..20`) and Hit Die tracks (`tracks`).
  - **Dynamic Anatomical Equipment Paper Doll Tab**: Full-size interactive paper doll shared with the Inventory modal.
  - **Skills, Feats & Special Abilities Tabs**: Full SRD skill table (`Total = Ranks + KeyMod + Synergy + Typed - ACP`) with direct `[Use]` buttons for active dungeon/combat skills (*Search*, *Open Lock*, *Disable Device*, *Intimidate*, *Diplomacy*, *Heal*), plus categorized Feats, Special Abilities & Cleric Domains, and Active Conditions.
- [x] **Class-Tabbed Vancian Spellbook, Spontaneous Casting & 8h Rest UI (`src/rendering/ui/dnd35e_spellbook.ui.ts`, `dnd35e_spellbook_actions.ts`)**:
  - Render dedicated top-level **Class Spellbook Tabs** from `dndData.spellbooksByClass` so multiclass and *Mystic Theurge* casters manage each class's spellbook/prayerbook, slot matrix, and Caster Level independently.
  - Allow Prepared Casters to assign known/prayerbook spells into daily Level 0–9 slots, unprepare open slots, and trigger an 8-hour Rest (`executeEightHourRest`) to refresh daily spell slots and heal natural HP.
- [x] **General Resizable Panels & Drag Splitters (`src/rendering/ui/resizable_panels.ui.ts`, `src/styles/layout.css`, `src/core/settings.ts`)**:
  - Add interactive drag-splitter handles between the main game panels (`#splitter-left-hud`, `#splitter-right-hud`) with clamped viewport bounds, `localStorage` persistence (`updatePanelLayout`), and automatic ROT.js canvas viewport reflow (`syncDisplayLayout`).

### 🟢 Milestone 119: _"The Sunless Reliquary"_ Full SRD Content Showcase & Campaign Editor Verification (Complete)

Upgrade `public/data/campaigns/dnd35e-crypt/` and the verification suite to exercise every Phase 21–26 primitive and content registry.

- [x] **Multi-Zone Showcase Campaign (`public/data/campaigns/dnd35e-crypt/areas.json`)**:
  - Expand *The Sunless Reliquary* into a multi-area adventure featuring the **Outfitter Sanctuary Hub**, **Goblinoid & Orcish Outer Warrens**, **The Desecrated Ossuary**, and **The Reliquary Sanctum**.
- [x] **Comprehensive Verification & `DND35 -> master` Merge Readiness (`tests/dnd35e_phase26_ui_and_showcase.test.ts`)**:
  - Added unit and headless integration tests covering the Console UI Slot & Modal Host API, D&D 3.5e UI Adapter, LIFO `CartridgeModal` stack, Level-Up alert ribbon & dock gating, Tactical Doctrine sliders/stances/grip modes feeding the 4-Stage Stat DAG, Vancian Spellbook preparation/rest loops, and *The Sunless Reliquary* showcase zones.
  - Verified 100% green execution across `./verify.sh` (TypeScript strict check, Prettier, ESLint, dependency-cruiser DAG, Knip dead-code check, `bun test` across 157 test suites, Vite production build, and `run-validator.ts` across all 4 campaigns, 788 ruleset files, and 394 SSOT source files).

## 🟢 Milestone 120: Console & Cartridge UI Unification, Master Dossier, Dual-Column Paper Doll & HUD Bottom Dock (Complete)

Unified the Tier 1 Console Host UI and Tier 2 Cartridge UI adapters (`ICartridgeUIAdapter`, `classicUIAdapter`, `dnd35eUIAdapter`) with live ECS/DAG state projection, zero mock/showcase fallbacks, a 4-tab Master Character Dossier, a dual-column symmetrical Paper Doll with 12-item compact stash and ground loot grids, and a unified HUD Bottom Dock with interactive stance toggles and variable dial steppers.

- [x] **Tier 1 Console UI Host & Live Cartridge Adapters (`src/rendering/ui/cartridge_ui.types.ts`, `dnd35e_ui_adapter.ts`, `classic_ui_adapter.ts`)**:
  - Standardized `ICartridgeUIAdapter` projection contracts (`projectHotbarData`, `projectMasterDossierData`, `projectInspectCardData`) reading exclusively from live ECS components and the 4-Stage Topological Stat DAG (`evaluateDnD35eEntityDAG`).
- [x] **HUD Bottom Dock, Interactive Stances & Dial Steppers (`src/rendering/ui/hud_bottom_dock.ui.ts`, `dnd35e_ui_actions.ts`)**:
  - Wired single-click tactical stances (*Fighting Defensively*, *Total Defense*, *Two-Handed Grip*), `-` / `+` dial steppers (*Power Attack*, *Combat Expertise*), and dynamically gated dock buttons (hiding *Spellbook* for non-casters and highlighting *Level Up* when XP reaches the next ECL threshold).
- [x] **4-Tab Master Character Dossier & Dual-Column Paper Doll (`src/rendering/ui/console_master_dossier.ui.ts`, `console_paper_doll.ui.ts`)**:
  - Replaced legacy split sheets with a unified 4-tab Master Dossier (*Overview & Defenses*, *Equipment & Stash*, *Skills*, *Feats & Progression*) featuring a symmetrical left/right anatomical Paper Doll around the central silhouette and a 12-slot scrollable Stash & Ground Loot grid.

## 🟢 Milestone 121: D&D 3.5e Feature-Driven Progression & Tagged Companion Architecture (Complete)

Eliminated all hardcoded class-ID checks (`classId === 'cleric' | 'wizard' | 'druid' | 'ranger' | 'rogue'`) and magic progression level constants (`RANGER_COMBAT_STYLE_LEVEL`, `RANGER_IMPROVED_COMBAT_STYLE_LEVEL`, `RANGER_COMBAT_STYLE_MASTERY_LEVEL`, `RANGER_ANIMAL_COMPANION_MIN_LEVEL`, `RANGER_FAVORED_ENEMY_UPGRADE_LEVELS`, `ROGUE_SPECIAL_ABILITY_LEVELS`, `CLERIC_REQUIRED_DOMAIN_COUNT`) from character creation, draft sanitization, level-up validation, and UI projections, replacing them with declarative class feature and scaling-pool inspections. Unified servant lifecycle management under a tag-driven `companions: ReadonlyArray<DnD35CompanionEntry>` architecture evaluated through the 4-Stage Topological Stat DAG (`evaluateDnD35ActorStatDAG`).

- [x] **Declarative Feature-Driven Class Progression & ACF Reactivity (`src/rulesets/dnd35e/progression/ledger_choices.ts`, `character_builder.ts`, `builder_validation.ts`, `builder_levelup_validation.ts`)**:
  - Gated all class choice mechanics (Combat Styles, Favored Enemies, Animal Companions, Cleric Domains, Wizard Specialist Schools, Rogue Special Abilities) strictly on active features (`collectClassFeaturesUpToLevel`) and scaling pool contributions (`animal_companion_effective_level`, `familiar_master_effective_level`).
  - Toggling an Alternate Class Feature (e.g. `wizard_abrupt_jaunt_1` replacing `summon_familiar`) now automatically suppresses the replaced feature's UI picker, validation requirements, and virtual feat grants while clearing invalidated draft state.
  - Enabled Summon Familiar picker for Sorcerers at character creation.
- [x] **Data-Driven Content Cleanup & Strict Effect Bundle Schema (`public/data/rulesets/dnd35e/`, `effect_system.types.ts`)**:
  - Normalized all 9 familiar `masterEffectBundle` definitions in `races.json` (including `weasel`) to canonical `DnD35EffectBundle` schemas with structured `virtualFeatGrants: [{ featId, ignorePrerequisites: true }]` and restored strict Zod validation on `DnD35EffectBundleSchema`.
  - Added `cleric_domains` to `cleric.json` level-1 features, removed the phantom static modifier on `favored_enemy_1` in `ranger.json`, and added `bonusFeatPool` metadata plus ability descriptions to `rogue.json`.
- [x] **Tagged Companion Architecture & 4-Stage Stat DAG (`src/rulesets/dnd35e/companions.ts`, `level_ledger.ts`, `builder_hydrator_creation.ts`)**:
  - Unified companion and familiar storage under `companions: ReadonlyArray<DnD35CompanionEntry>` with multi-tag support (`tags: ['animal_companion', 'familiar']`).
  - Refactored `syncActorCompanionsAndFamiliars` to advance servant Hit Die tracks and evaluate AC, HP, attack bonuses, saving throws, and size modifiers through `evaluateDnD35ActorStatDAG`.
- [x] **Verification & SSOT Parity**:
  - Re-mapped SSOT registries (`docs/ssot/ssot_dnd35e.json`), updated canonical documentation (`docs/SSOT_DND35E.md`), and passed all 8 stages of `./verify.sh` with 165/165 passing tests.

## 🟢 Milestone 122: End-to-End Quest & Narrative Lifecycle Wiring (Complete)

Resolved the five foundational gaps between declarative quest schemas and runtime execution across the Console engine:

- [x] **Universal Objective Emission & Retroactive Evaluation (`src/systems/quest.system.ts`, `inventory.system.ts`, `map.system.ts`, `apply.system.ts`)**:
  - Connected `'gather'` objective emission to item pickups (`processPickUpIntent`) and added retroactive inventory inspection in `grantQuest()` so pre-existing items immediately count toward quest progress.
  - Connected `'explore'` objective emission to area transitions (`processChangeAreaIntent`) and retroactive current-area checks in `grantQuest()`.
  - Connected `'interact'` objective emission to verb applications on entity targets with `TemplateComponent` (`processApplyIntent`).
- [x] **Inversion of Responsibility: Exhaustive Reward Dispatch (`QuestRewardApplierMap`)**:
  - Replaced open-ended `for-if` branching in `completeQuest()` with an exhaustive `QUEST_REWARD_APPLIERS` dictionary mapping `'xp'`, `'item'`, `'standing'`, and `'event'`.
  - Added item spawning with inventory overflow placement at the player's feet, faction standing adjustments on `MemoryComponent`, and world event emissions.
- [x] **Quest Failure Lifecycle & Journal UI Polish (`src/systems/quest.system.ts`, `quest.ui.ts`, `src/types/events.types.ts`)**:
  - Implemented `failQuest()`, `fail_quest` consequence action, and `GameEventType.QuestFailed`.
  - Updated `quest.ui.ts` to filter out hidden quests (`isHidden`), render failed quests in distinct red styling (`#e74c3c`), and display a Rewards Preview on active quests.
- [x] **Procedural Bounties & Dynamic Shop Restock Integration (`procedural-quest.system.ts`, `shop.system.ts`, `trigger/quest.ts`)**:
  - Fixed entity `targetTags` filtering in `procedural-quest.system.ts` so monster bounty templates query `entityDef.tags`, `roleTags`, and `encounterTags`.
  - Added `generate_procedural_quest` trigger consequence and connected `restockShop()` to auto-grant dynamic restock supply contracts directly to the player's `QuestLogComponent`.
- [x] **Multi-Stage Quest Chaining & Static Validation (`src/types/quests.types.ts`, `quest.validator.ts`)**:
  - Added `nextQuestId: z.string().optional()` to `QuestSchema` and auto-chained follow-up quests in `completeQuest()`.
  - Upgraded `src/editor/validator/quest.validator.ts` to exhaustively validate quest rewards, `nextQuestId` references, and explore/interact targets.

## 🟢 Milestone 123: Composable Armament Inheritance, First-Class Item Enhancements & Base Weapon Tag Matching (Complete)

Established a data-driven armament inheritance engine, made item enhancements first-class objects with damage riders, and fixed weapon-targeted feats and deity favored weapon matching for magic and material variants:

- [x] **Armament Inheritance & Recursive Template Resolution (`src/rulesets/dnd35e/equipment/weapon_profile_parser.ts`, `src/types/campaign/item.ts`, `src/types/components/item_components.types.ts`)**:
  - Added `baseItemId: z.string().optional()` and `enhancements: z.array(z.string()).optional()` to `ItemDefinitionSchema` and `DnD35ItemDefinitionSchema`.
  - Added serializable instance overrides (`customName`, `customDescription`, `specialMaterial`, `enhancementBonus`, `enhancements`) to `ItemComponent`.
  - Built `resolveEffectiveItemDefinition()` to recursively resolve base item physics (damage dice, crit threat/multiplier, effort, category, weight) and merge with preset overrides and runtime ECS component properties.
  - Migrated enchanted and special material presets (`flaming_longsword_plus1`, `longsword_plus1`, `masterwork_longsword`, `cold_iron_longsword`, `keen_rapier_plus1`, `adamantine_greataxe`, `ghost_touch_full_plate_plus1`, `animated_heavy_steel_shield_plus1`, etc.) to inherit from canonical base weapons.
- [x] **First-Class Item Enhancements & Damage Riders (`public/data/rulesets/dnd35e/item_enhancements.json`, `item_system.types.ts`, `effect_system.types.ts`)**:
  - Registered `item_enhancements.json` containing first-class SRD weapon and armor enhancements (*Flaming*, *Flaming Burst*, *Frost*, *Icy Burst*, *Shock*, *Shocking Burst*, *Keen*, *Ghost Touch*, *Holy*, *Unholy*, *Speed*, *Animated*, *Fortification*).
  - Defined schemas for `DnD35WeaponDamageRider` (`on_hit` / `on_crit`, dice, `diceByCritMultiplier`) and `DnD35ItemEnhancement`, expanding `DnD35EffectBundle.category` to support `'item'`.
  - Integrated damage rider rolling into `resolveDnD35eMeleeAttack` in `dnd35e_combat_adapter.ts`, emitting typed energy damage instances processed through full resistance/immunity mitigation.
- [x] **Universal Base Weapon Tagging (`baseWeaponId`) & Strike Scoping (`weapon_profile_parser.ts`, `attack_routine.ts`)**:
  - Enriched `EquippedWeaponProfile` and `DnD35ResolvedStrikeProfile` with `baseWeaponId = itemDef.baseItemId ?? itemDef.id` and resolved `damageRiders`.
  - Updated `strikeEffectTags` to emit both canonical base weapon tags (`weapon:<baseWeaponId>`) and variant tags (`weapon:<itemId>`).
  - Fixed Weapon Focus, Weapon Specialization, Improved Critical, and Cleric War Domain deity favored weapon bonuses so magic and material variants retain all feat and domain modifiers.
  - Evaluated nonproficiency penalties and racial weapon familiarities against the base weapon chassis.
- [x] **Feat & Domain Picker Deduplication & Prerequisite Isolation (`dnd35e_char_builder_class_options.ui.ts`, `dnd35e_char_builder_feats.ui.ts`, `prerequisites.ts`)**:
  - Exported `getCanonicalBaseWeapons()` to filter out magic and material variants, populating the War Domain deity weapon selector and Feat target picker exclusively with canonical base weapons.
  - Fixed `has_feat` prerequisite evaluation in `evaluatePrerequisiteAST` to strictly match the requested `targetId`, preventing cross-weapon qualification leakages (e.g. Weapon Focus: Dagger incorrectly qualifying for Weapon Specialization: Longsword).
- [x] **Validation & Regression Test Suite (`dnd35e_validator.ts`, `tests/dnd35e_equipment_m115.test.ts`)**:
  - Added integrity validation in `dnd35e_validator.ts` for `itemEnhancements` and item `baseItemId` references.
  - Added unit test suite in `tests/dnd35e_equipment_m115.test.ts` verifying canonical weapon filtering, recursive inheritance, ECS instance overrides (Holy Avenger), on-hit fire damage riders, variant feat matching, and strict prerequisite evaluation.
  - Passed all 8 stages of `verify.sh` with 179 passing tests across 29 test suites.

## 🟢 Milestone 124: Full-Pipeline Item Inheritance, Parameterized Feat Binding, Unified Stacking Primitives, Weapon Enhancement Scoping & SRD Combat Fidelity (Complete)

Completed the full-pipeline Horizon 2/Horizon 3 integration and post-M123 audit remediation across item inheritance, parameterized feat binding, unified `StatModifier` stacking primitives, lateral spell/feat JSON parity, SRD critical hit immunity, `Blind-Fight`, and *Bane* weapons:

- [x] **Horizon 3 Full-Pipeline Item Inheritance & Weapon-Scoped Enhancement Modifiers (`src/rulesets/dnd35e/equipment/item_inheritance.ts`, `dnd35e_equipped_item_dag.ts`, `semantic_tags_context.ts`, `equipment_physics.ts`, `dnd35e_ui_projection.ts`, `srd_registry.ts`)**:
  - Wired `resolveEffectiveItemDefinition(rawItemDef, state.campaign.items, itemComp)` across every Horizon 3 consumer and UI projection, and stripped redundant `weaponStats` / `armorStats` blocks from 17 variant item JSONs.
  - Added `scopeWeaponModifiers` in `collectEquippedItemDAGContributions` so weapon-intrinsic modifiers (`crit_threat_doubling`, `extra_full_bab_attacks`, `strike_attack`, `strike_damage`) emitted by a weapon's `effectBundle` or `enh.effectBundle` are scoped to `['weapon:<id>', 'weapon:<baseItemId>']` and never leak from an off-hand weapon onto a main-hand weapon.
  - Updated `getEquippedItemBonuses` in `srd_registry.ts` to resolve item inheritance and avoid summing weapon attack bonuses across dual-wielded weapons.
- [x] **Horizon 2 Parameterized Feat Binding & `EntityTagCondition` `effectTagsAll`/`effectTagsNone` (`ledger_modifiers.ts`, `effect_bundle.ts`, `reaction.system.ts`)**:
  - Wired `parseParameterizedFeatId` and `resolveFeatEffectBundle` into `buildFeatEffectModifiers` and `collectActiveFeatRuleOverrides`, binding weapon (`weapon:<id>`), skill (`skill:<id>`), school (`school:<id>`), and special ability (`ability:<id>`) targets at Horizon 2.
  - Added `effectTagsAll` and `effectTagsNone` evaluation to `matchesEntityTagCondition` in `src/systems/reaction.system.ts`.
- [x] **Unified `StatModifier` Stacking Primitives (`extra_full_bab_attacks`, `fortification`, `miss_chance`) & Lateral Spell/Subtype/Feat Parity (`stats.types.ts`, `dag_resolver.ts`, `attack_routine.ts`, `full_attack_sequence.ts`, `attack_roll.ts`, `spells/*.json`, `feats/*.json`)**:
  - Added `'haste'` to `BonusType` and resolved `extra_full_bab_attacks`, `fortification` (`0–100%`), and `miss_chance` (`0–100%`) through `resolveTypedModifiersWithBreakdown`.
  - Migrated `haste.json`, `battletide.json`, `blur.json`, `displacement.json`, `incorporeal.json`, and 13 feat JSONs (`spell_focus`, `greater_spell_focus`, `spell_penetration`, `greater_spell_penetration`, `improved_turning`, `extra_turning`, `ability_focus`, `ability_focus_poison`, `improved_{trip,bull_rush,disarm,overrun,sunder}`) from legacy `ruleOverrides` to canonical `StatModifier`s.
- [x] **SRD Combat Fidelity: Alignment Tags, Conditional Riders, *Bane* Weapons, *Animated* Shields, Crit Immunity, `Blind-Fight` & Weapon Proficiency (`semantic_tags.ts`, `dnd35e_combat_adapter.ts`, `weapon_profile_parser.ts`, `item_enhancements.json`)**:
  - Projected actor alignment semantic tags (`alignment:good`, `alignment:evil`, `alignment:lawful`, `alignment:chaotic`, `alignment:neutral`), gated `strike.damageRiders` against attacker/defender tags, and implemented `baneCreatureType` (`+2` attack/damage and `+2d6` on-hit damage against `type:<bane>` / `subtype:<bane>`).
  - Expanded `targetImmuneToCrits` in `resolveDnD35eMeleeAttack` to check `defenderData.immunities.includes('critical_hits')` and Elemental/Ooze/Plant/Swarm/Incorporeal tags (unless negated by *Ghost Touch*), wired `hasBlindFight`, aligned feat `ruleKey`s in `buildCombatRuleOverridesFromActiveRules`, and removed hardcoded `dndData.feats?.includes(...)` fallbacks from `dnd35e_dag_adapter.ts`.

## 🟢 Milestone 125: Console Stance Groups, Retaliation Riders, Mobile Aura Lifecycles & Iterative Spell Strikes (Complete)

Established a generic Tier 1 stance group and triggered reaction subsystem in the Console Engine, complemented by Tier 2 Cartridge resolvers for target-side retaliatory shields, dynamic mobile emanations, and isolated iterative spell strikes, showcased by *Blade Tempest Invocation*:

- [x] **Console Tier 1 Stance Groups & Triggered Reactions (`src/types/components/actor_components.types.ts`, `src/systems/stance.system.ts`, `src/types/ui_adapter.types.ts`, `console_hotbar.ui.ts`)**:
  - Extended `TacticalDoctrineComponent` with `activeStanceGroups?: Readonly<Record<string, string>>` and `triggeredUsesThisRound?: Readonly<Record<string, number>>`.
  - Implemented `toggleConsoleStanceGroup()`, `resolveActiveStanceInGroup()`, `projectConsoleStanceSelfTags()`, `canUseTriggeredReactionThisRound()`, `incrementTriggeredReactionUse()`, and `resetTriggeredReactionsForNewRound()`.
  - Added `groupId?: string` to `UIStanceModeEntry` and `UIStanceActionData` with `data-stance-group` attribute in `console_hotbar.ui.ts`.
- [x] **Target-Side Retaliatory Reaction Shields (`src/rulesets/dnd35e/combat/retaliation_resolver.ts`, `spell_system.types.ts`, `dnd35e_combat_adapter.ts`)**:
  - Implemented `resolveRetaliationRiders()` supporting `melee_adjacent` triggers, 1/round quota consumption via `TacticalDoctrineComponent`, bypass DR check, and energy resistance/immunity mitigation.
  - Extended `DnD35SpellEffectUnitSchema` with `retaliation_rider`.
  - Wired retaliation resolution directly into defender processing on melee hit in `resolveDnD35eMeleeAttack`.
- [x] **Dynamic Mobile Aura Emanations & Illumination Yielding (`src/rulesets/dnd35e/magic/spell_aura_resolver.ts`, `cover_senses.ts`, `dnd35e_dag_adapter.ts`, `src/types/components/world_components.types.ts`)**:
  - Extended `FieldComponent` with `spellId`, `castId`, `casterLevel`, `auraSaveMemory`, and `illuminationOverride`.
  - Implemented `evaluateActiveSpellAuraContributions()` and `resolveAuraFirstEntrySaveAndSr()` projecting dynamic stat modifiers, granted tags, senses, and quicken cast caps with per-cast save memory.
  - Implemented `resolveEffectiveTileIllumination()` resolving competing light and darkness descriptors and field boundaries.
- [x] **Isolated Iterative Spell-Attack Routines (`src/rulesets/dnd35e/magic/spell_strike_resolver.ts`, `effect_system.types.ts`)**:
  - Implemented `resolveIterativeSpellStrike()` calculating BAB + casting stat modifier iteratives, deity favored weapon critical profiles, spell penetration, and SR checking on the first successful strike.
  - Added `DnD35SpellStrikeDescriptorSchema` to `DnD35ActivatedAbilityDescriptorSchema`.
- [x] **Flanking DAG Stacking & Tag Projection (`src/rulesets/dnd35e/modifiers/dag_helpers.ts`, `dag_resolver.ts`, `semantic_tags.ts`)**:
  - Mapped `saving_throw: 'saves'` in `mapTargetToCategory`.
  - Resolved `flankingBonus` via `2 + resolveTypedModifiers('flanking_attack_bonus')` in DAG evaluation and projected active stance tags into actor self-tags.
- [x] **Showcase Spell: Blade Tempest Invocation & Comprehensive Unit Test Suite (`public/data/rulesets/dnd35e/spells/blade_tempest_invocation.json`, `tests/dnd35e_m125_blade_tempest.test.ts`)**:
  - Authored Level 7 Cleric/Sorcerer/Wizard homebrew spell JSON showcasing all 6 primitives: mobile emanation field, light aura, flanking bonus modifiers, reactive lash retaliation rider, Battle Cadence stance options (Whirlwind Parry vs Spectral Assault), and Quicken Spell grant.
  - Authored comprehensive test suite in `tests/dnd35e_m125_blade_tempest.test.ts` with 7/7 passing tests.

## 🟢 Milestone 126: Unified Console Turn/Step Lifecycle Windows & Composable Cartridge Combat Exchange Pipeline (Complete)

Re-engineer actor turn/step lifecycles and combat resolution around canonical interrupt/resolution windows (`TurnStart`, `MovementStep`, `TurnEnd`, and the 5-phase `CombatExchangePipeline`), eliminating procedural cartridge leakage in the Console loop and unifying melee, follow-up, and spell-strike resolution:

- [x] **Tier 1 Console Actor Lifecycle Windows (`src/systems/lifecycle.system.ts`, `src/types/ruleset.types.ts`, `src/core/game-loop.ts`, `src/core/loop/intent_cost_resolver.ts`)**:
  - Defined canonical Console lifecycle windows (`runActorTurnStart`, `runActorMovementStep`, `resolveActorActionEnergyCost`) that execute symmetrically for both Player and AI actors.
  - Automatically reset `TacticalDoctrineComponent.triggeredUsesThisRound` via `resetTriggeredReactionsForNewRound()` on every actor's `TurnStart` window.
  - Evicted hardcoded `if (rulesetId === 'dnd35e')` action-budget and step-consumption logic from `src/core/loop/intent_cost_resolver.ts`, delegating cleanly through optional `RulesetContract` lifecycle windows (`onActorTurnStart`, `onActorMovementStep`, `resolveActionEnergyCost`).
- [x] **Step-Synchronized Mobile Emanations & Automatic Aura First-Entry Save/SR (`src/systems/field.system.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`)**:
  - Synchronized `anchorEntityId` mobile emanation positions immediately on each 5-ft `MovementStep` (`syncAnchoredFieldsForEntity`) so caster-anchored fields move step-by-step with the caster.
  - Triggered automatic aura entry save/SR evaluation (`evaluateActorAuraEntrySaves`) whenever an actor steps into a tile covered by an active spell emanation field or starts their turn inside one, recording `'saved' | 'failed' | 'sr_blocked'` in `field.auraSaveMemory`.
- [x] **Tier 2 Composable 5-Phase Combat Exchange Pipeline (`src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts`, `src/rulesets/dnd35e/combat/combat_exchange_phases.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`)**:
  - Decomposed the monolithic `resolveDnD35eMeleeAttack` into a modular 5-phase `CombatExchangePipeline`:
    1. `PreAttackPhase` (`resolveStrikePreAttackContext`): Evaluates `resolveEffectiveTileIllumination` + `evaluateConcealmentAndSenses` and `isFlankingTarget` (injecting `dagResult.flankingBonus`).
    2. `StrikeRollPhase`: Executes `resolveAttackRoll` with synthesized flanking, illumination miss chance, fortification, and critical immunity.
    3. `OnHitRidersPhase`: Evaluates conditional weapon/enhancement `damageRiders` (*Flaming*, *Bane*, *Holy*) and queues typed `DamageComponent` instances.
    4. `PostStrikeReactionPhase`: Evaluates target-side `retaliation_rider`s (`resolveRetaliationRiders`) and updates defender reaction quotas on `TacticalDoctrineComponent`.
    5. `OnDropFollowupPhase` (`resolveOnDropCleaveFollowup`): Evaluates `Cleave` / `Great Cleave` follow-up eligibility when a strike drops a defender to `<= 0` HP and executes the bonus strike against an adjacent threatening foe.
- [x] **HUD Stance Dock Aura Projection & Max-Lines Modularity Remediation (`src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts`, `src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts`)**:
  - Wired `auraContrib.stanceGroupOptions` into `buildActorStanceModes()` so spell/aura-granted stance groups (such as *Blade Tempest Invocation*'s `battle_cadence`) project into the HUD Stance Dock alongside feat-granted stances.
  - Remediated ESLint `max-lines` warnings across `dnd35e_combat_adapter.ts`, `weapon_profile_parser.ts`, and `ledger_modifiers.ts` (`0` errors, `0` warnings).
- [x] **End-to-End Lifecycle & Combat Pipeline Regression Suite (`tests/dnd35e_m126_lifecycle_pipeline.test.ts`)**:
  - Verified multi-round reaction quota resets across turns, per-step mobile aura movement + automatic entry saves, live flanking bonus + shadowy illumination miss chance in melee exchanges, Cleave follow-up strike execution, and aura-granted stance dock projection (5/5 passing tests).

---

# 🚀 Phase 29: SSOT Architectural Hygiene, Cartridge Boundary Purification & Declarative Monster/Template De-Hardcoding

Purify Tier 1 vs. Tier 2 dependency boundaries, evict cross-tier re-export smuggling barrels and duplicate files, rebalance SSOT domain taxonomy, and replace remaining hardcoded TypeScript monster/template definitions with Tier 3 declarative JSON rules.

## 🟢 Milestone 127: Cartridge Boundary Purification, Duplicate Eviction & SSOT Domain Rebalancing (Complete)

- [x] **Evict Cartridge Barrel from Tier 1 `src/rulesets/registry.ts` & Scope `.dependency-cruiser.cjs`**:
  - Removed all 112 lines of D&D 3.5e and Classic re-exports from `src/rulesets/registry.ts` so `registry.ts` contains strictly the 53-line Tier 1 `RulesetContract` registry (`registerRuleset`, `getRuleset`, `getAllRulesets`, `getActiveRuleset`).
  - Scoped `.dependency-cruiser.cjs` (`no-direct-cartridge-imports-outside-registry` & `no-cross-cartridge-ui-imports`) so Tier 2 Cartridge UI modules (`src/rendering/ui/dnd35e_*.ts`, `src/rendering/ui/classic_ui_registration.ts`) import directly from their own cartridge modules while Tier 1 Console modules remain strictly isolated.
- [x] **Delete Duplicate `fuzzer.types.ts` & Consolidate Classic/D&D UI Adapter Naming**:
  - Deleted `src/editor/simulation/fuzzer.types.ts` (100% duplicate of `src/types/fuzzer.types.ts`) and repointed all 7 simulation and worker callers to `src/types/fuzzer.types.ts`.
  - Moved `src/rulesets/default/ui/default_ui_adapter.ts` $\rightarrow$ `src/rulesets/classic/ui/classic_ui_adapter.ts` (removing the orphan `src/rulesets/default/` directory) and renamed `src/rendering/ui/{dnd35e,classic}_ui_adapter.ts` $\rightarrow$ `src/rendering/ui/{dnd35e,classic}_ui_registration.ts` to eliminate duplicate filenames.
- [x] **Deduplicate Tactical Constants & Rebalance SSOT Domain Taxonomy (`ssot_console.json`, `ssot_dnd35e.json`)**:
  - Deduplicated `FLANKING_ATTACK_BONUS` (`cover_senses.ts`) and `FEET_PER_GRID_SQUARE` (`grid_geometry.ts`) across `combat_exchange_phases.ts`, `dag_resolver.ts`, and `dnd35e_lifecycle_adapter.ts`.
  - Rebalanced SSOT domain taxonomy across `docs/ssot/ssot_console.json` (`Core Console: AI Behavior Trees & Tactics`, `Core Console: Web Workers & Async Simulation`, `Ruleset Cartridge: Classic Sci-Fi`) and `docs/ssot/ssot_dnd35e.json` (`D&D 3.5e: Cartridge Adapters, Core & Validation`, `D&D 3.5e: Character Builder, Progression & Ledger`, `D&D 3.5e: Races, Templates, Bestiary & Companions`).

## 🟢 Milestone 128: Declarative Magic-Immunity Exceptions, Template JSON Unification & Barrel Shim Eviction (Complete)

- [x] **Declarative Golem Magic-Immunity Exceptions (`base_system.types.ts`, `creature_system.types.ts`, `family_synthesizer.ts`, `races/*_golem.json`)**:
  - Replaced hardcoded `if (golemArchetypeId === 'flesh_golem' | 'iron_golem' | 'clay_golem' | 'stone_golem')` branches in `evaluateGolemMagicInteraction` with declarative `magicImmunityExceptions` rules (`DnD35MagicImmunityExceptionSchema`) on `DnD35RaceDefinition` / `DnD35Archetype` and Tier 3 JSON definitions in `flesh_golem.json`, `iron_golem.json`, `clay_golem.json`, and `stone_golem.json`.
- [x] **Evict Hardcoded TypeScript Templates (`src/rulesets/dnd35e/templates/srd_templates.ts`)**:
  - Deleted `src/rulesets/dnd35e/templates/srd_templates.ts` (`CELESTIAL_TEMPLATE`, `FIENDISH_TEMPLATE`, `SKELETON_TEMPLATE`, `ZOMBIE_TEMPLATE`, `LICH_TEMPLATE`) and updated `tests/dnd35e_phase21_primitives.test.ts` to query `getDnD35Template` from Tier 3 System Content (`public/data/rulesets/dnd35e/templates/*.json`).
- [x] **Evict Pure Pass-Through Re-Export Shims (`builder_hydrator.ts`, Multi-Hop Re-Exports)**:
  - Removed pure pass-through barrel shim `src/rulesets/dnd35e/builder/builder_hydrator.ts` and multi-hop re-exports in `character_builder.ts`, verifying 0 errors across all 8 stages of `verify.sh`.
- [x] **Symmetrical Parameterized Feat Unification (`public/data/rulesets/dnd35e/feats/`, `races/*.json`, `system_content_feat_ids.ts`)**:
  - Deleted redundant static feat JSON files (`weapon_focus_*.json`, `ability_focus_poison.json`) and migrated all monster race definitions and test suites to universal parameterized feat IDs (`weapon_focus:<weaponId>`, `ability_focus:<abilityId>`).

---

# 🚀 Phase 30: Universal Actor Symmetry, Unified Race/Archetype Hydration & Real Monster Armament Equipping

Eliminate remaining structural asymmetries between Players, NPCs, and Creatures in accordance with **AGENTS.md Rule 18** (*Universal Actor Symmetry & Composable Diffs*): unify the split race/archetype hydration pipelines, evaluate class features and modifiers for non-player `defaultClassLevels`, initialize anatomical `EquipmentComponent` slots from `anatomyBodyPlan` for all actors, and equip armed monsters with real items in `EquipmentComponent` so weapon-targeted feats (`weapon_focus:<weaponId>`) and sizing physics operate identically across all actors.

## 🟢 Milestone 129: Unified Race & Actor Hydration Pipeline, Class Ledger Parity & Legacy Schema Eviction

- [x] **Unify Race Hydration Pipeline (`src/rulesets/dnd35e/races.ts`, `src/rulesets/dnd35e/archetype/race_hydrator.ts`, `src/rulesets/dnd35e/archetype_resolver.ts`)**:
  - Ensure both `applyRaceToActorChassis` and `hydrateRaceAsArchetype` / `hydrateArchetypeData` evaluate the full set of racial mechanics: `race.traitBundles` (`evaluateEffectBundle`), `race.conditionalModifiers`, `race.saveBonuses`, `race.spellResistanceFormula`, `buildCreatureTypeAndSubtypeModifiers`, and `creatureTypeEngine.goodSaveBySubtype`.
  - Prevent Monster Manual 1st-level Warrior feats (`raceDef.feats` when `raceDef.defaultClassLevels.length > 0`) from leaking onto Player Characters during character creation (`builder_hydrator_creation.ts`).
- [x] **Class Feature & Modifier Parity for Non-Player `defaultClassLevels` (`src/rulesets/dnd35e/archetype/race_hydrator.ts`, `src/rulesets/dnd35e/archetype_resolver.ts`)**:
  - Evaluate `collectActiveClassFeaturesAndPools`, `buildClassAndDomainEffectModifiers`, and `collectActiveGrantedAndVirtualFeats` when hydrating non-player actors with `defaultClassLevels` or `options.classLevels`.
- [x] **Evict Legacy Feat Prefix Fallbacks, Duplicate `improved_critical` Injection & Dead Schemas (`effect_bundle.ts`, `weapon_profile_parser.ts`, `dragon_synthesizer.ts`, `elemental_synthesizer.ts`, `creature_system.types.ts`, `templates.ts`)**:
  - Remove `KNOWN_PARAMETERIZED_FEAT_PREFIXES` underscore fallback from `parseParameterizedFeatId` in `effect_bundle.ts`.
  - Remove duplicate `hasImprovedCrit` injection from `parseEquippedItem` in `weapon_profile_parser.ts`.
  - Remove dead `DnD35DragonFamiliesData` legacy fallbacks from `dragon_synthesizer.ts`, `elemental_synthesizer.ts`, `archetype_resolver.ts`, `base_system.types.ts`, and `dnd35e_system.types.ts`.
  - Remove duplicate singular `energyResistance` key from `DnD35TemplateSchema` and `DnD35TemplateHdTierSchema` (standardizing on `energyResistances` in template JSON schemas).

## 🟢 Milestone 130: Anatomical Equipment Slot Auto-Initialization & Declarative Monster/NPC Armament Loadouts

- [x] **Anatomical `EquipmentComponent` & `InventoryComponent` Initialization on Actor Spawn (`src/core/ecs/ecs_spawner.ts`, `src/systems/inventory/equipment_slots.ts`)**:
  - Wire `buildAnatomyEquipmentSlots(bodyPlan)` into `spawnEntity` so every Actor automatically receives anatomical `EquipmentComponent` slots with linked `limbGroupId`s (`humanoid_biped`, `quadruped`, `marilith_6arm`, `avian`, `serpentine`) and an `InventoryComponent`.
- [x] **Declarative `defaultEquipment` Loadouts & Natural Weapon Completion (`creature_system.types.ts`, `public/data/rulesets/dnd35e/races/*.json`, `races.json`, `ecs_spawner.ts`)**:
  - Add `defaultEquipment` (`ReadonlyArray<{ itemId: string; equipSlot?: string }>`) to `DnD35RaceDefinitionSchema` and `DnD35ArchetypeSchema`, and auto-equip `defaultEquipment` items into `EquipmentComponent` slots when spawning non-player actors.
  - Populate `defaultEquipment` across armed SRD bestiary races (`orc`, `goblin`, `hobgoblin`, `kobold`, `bugbear`, `gnoll`, `ogre`, `hill_giant`, `stone_giant`, `frost_giant`, `fire_giant`, `ettin`, `minotaur`, `balor`, `marilith`, `skeleton`) and add missing natural weapons (`skeleton` claw, `zombie` slam, `manticore` spikes) so `resolveAllEquippedWeaponProfiles` and weapon-targeted feats (`weapon_focus:greataxe`, `weapon_focus:longsword`, `weapon_focus:greatclub`, `weapon_focus:morningstar`, `weapon_focus:spikes`) resolve through the real equipment & natural weapon pipeline.

---

# 🚀 Phase 31: Tier 1 Console Companion AI, Tactical Stance Packages & Command Directives

Establish a ruleset-agnostic **Tier 1 Console** companion AI and command architecture (`ControllerLinkComponent` stances, focus-target directives, `follow` behavior, leash/stance target filtering, corridor position-swapping, and context verb / dialogue / targeting controls), paired with **Tier 2 Cartridge** companion/summon AI wiring and **Tier 3 Campaign Content** AI profiles (`companion_default`).

## 🟢 Milestone 131: Companion AI Behaviors, Stance Packages, Focus-Target Directives & Corridor Position-Swapping (Complete)

- [x] **Tier 1 Console `ControllerLinkComponent` Directives & `follow` Behavior (`src/types/components/actor_components.types.ts`, `src/types/components.types.ts`, `src/types/campaign/entity.ts`, `src/ai/follow.behavior.ts`, `src/ai/companion_targeting.ts`, `src/ai/hunt.behavior.ts`, `src/ai/ranged.behavior.ts`, `src/ai/spell.behavior.ts`, `src/systems/ai.system.ts`)**:
  - Extended `ControllerLinkComponent` with `stance?: CompanionStance` (`'aggressive' | 'defensive' | 'passive' | 'hold'`), `commandTargetId?: EntityId`, `followDistance?: number`, and `leashRadius?: number`.
  - Added `follow` to `AIBehaviorEntrySchema` and `BEHAVIOR_REGISTRY`, stepping linked companions toward `controllerEntityId` via `ROT.Path.AStar` + distance-ranked fallback when Chebyshev distance exceeds `followDistance` and suppressing movement when `stance === 'hold'`.
  - Added shared `resolveAITarget` and `sanitizeCompanionControllerLink` (`src/ai/companion_targeting.ts`) across `huntBehavior`, `rangedBehavior`, and `spellBehavior` to enforce `leashRadius` return-to-master priority, `stance === 'passive'` attack suppression, `stance === 'hold'` movement suppression, `stance === 'defensive'` master-proximity filtering, and `commandTargetId` focus-target priority (auto-clearing stale/dead targets in `processAITurn`).
- [x] **Tier 1 Console Companion Orders (Verbs, Dialogue Consequences, Targeting Mode & Corridor Bump-Swap) (`src/constants/verbs.constants.ts`, `src/systems/apply.system.ts`, `src/systems/companion_commands.system.ts`, `src/systems/dialogue.system.ts`, `src/actions/dialogue.actions.ts`, `src/rendering/ui/dialogue.ui.ts`, `src/systems/intent.system.ts`, `src/systems/targeting.system.ts`, `src/types/game-state.types.ts`, `src/actions/targeting.actions.ts`, `src/systems/movement.system.ts`, `src/types/trigger.types.ts`, `src/systems/trigger/social_consequences.ts`, `src/rendering/inspect_tooltip.ts`)**:
  - Added companion command verbs (`command`, `order_follow`, `order_defend`, `order_attack`, `order_hold`, `order_target`) to `VERBS` and wired interact/verb dispatch (`processInteractIntent` opens `__companion_orders__` when interacting with a controlled companion lacking custom dialogue):
    - On a controlled companion: `command` opens the dynamic Companion Orders dialogue tree (`__companion_orders__` resolved via `resolveDialogueTree`), while `order_attack` (`'aggressive'`), `order_defend` (`'defensive'`), `order_follow` (`'passive'`), `order_hold` (`'hold'`), and `order_target` (enters targeting mode to designate a target) execute directly from the right-click Verb Menu.
    - On a hostile actor (when the player has $\ge 1$ active companion): `order_target` is valid directly on the enemy from the right-click Verb Menu, ordering all active companions to focus that target (`commandTargetId`) and shifting `'passive'` companions to `'defensive'`.
  - Supported `context.verb === 'order_target'` in `processFireAimedIntent` (`targeting.system.ts`) and canvas left-click aiming (`mouse_input.ts`) so aiming at a tile with a hostile actor assigns `commandTargetId` with 0 energy cost.
  - Added `set_companion_stance` and `order_companion_target` to `ConsequenceActionSchema` and `socialConsequences`.
  - Updated `processMoveIntent` (`movement.system.ts`) so bumping into a friendly `ControllerLink` companion (without a custom `DialogueComponent`) swaps positions if both tiles are traversable, preventing corridor deadlocks.
  - Projected companion `Stance` and active `Target` in `buildInspectTooltip` (`inspect_tooltip.ts`).
- [x] **Tier 1 Game-Loop Actor Auto-Enrollment & Tier 2 D&D 3.5e Companion Spawning (`src/core/game-loop.ts`, `src/rulesets/dnd35e/companions.ts`)**:
  - Updated `updateState` in `src/core/game-loop.ts` to idempotently call `addActor(id)` for any `Actor` entity in `newState.entities`, ensuring companions and summons created mid-session are enrolled in `ROT.Scheduler.Action`.
  - Updated `upsertLinkedServantActor` (`src/rulesets/dnd35e/companions.ts`) to spawn new companions on an adjacent unoccupied walkable tile, attach `AIComponent` (`profileId: 'companion_default'`), initialize anatomical `EquipmentComponent` / `InventoryComponent`, and preserve existing `stance` / `commandTargetId` / `followDistance` / `leashRadius` on level-up re-syncs (defaulting familiars to `'passive'` and animal companions to `'defensive'`).
- [x] **Tier 3 Campaign Content & Verification (`public/data/campaigns/{default,dnd35e-crypt,megacampaign,shroudgarde}/ai.json`, `src/editor/blank_slate_campaign.ts`, `tests/companion_ai_commands.test.ts`, `docs/ssot/ssot_console.json`)**:
  - Added `companion_default` AI profile (`[{ behaviorId: 'hunt', aggroRadius: 6 }, { behaviorId: 'follow', followDistance: 2, leashRadius: 8 }]`) across all 4 campaign `ai.json` registries and `blank_slate_campaign.ts`.
  - Added integration tests in `tests/companion_ai_commands.test.ts` and verified 100% pass across `./verify.sh` (`213/213` tests, 432 SSOT source files, 745 ruleset files, 4 campaigns).

---

# 🚀 Phase 32: Live On-Hit Rider Combat Pipeline, Owned-Target Prerequisite Gating & Rule 21 Legacy Eviction

Complete live natural weapon `OnHitRiderDescriptor` execution inside the combat exchange pipeline, enforce per-target ownership gating (`Ability Focus` and `Improved Natural Attack`), and eliminate remaining legacy Rule 21 content-ID branches across cartridge resolvers and builders.

## 🟢 Milestone 132: Post-Audit Remediation — Live On-Hit Rider Pipeline, Owned-Target Gating & Rule 21 Eviction (Complete)

- [x] **Live `OnHitRiderDescriptor` Combat Pipeline Wiring (`src/rulesets/dnd35e/combat/{full_attack_sequence,attack_routine,combat_exchange_pipeline}.ts`, `src/rulesets/dnd35e/cartridge/{dnd35e_equipped_item_dag,dnd35e_dag_adapter}.ts`)**:
  - Threaded `NaturalWeaponDescriptor.riders` from `buildActorNaturalWeaponLimbs` through `NaturalWeaponLimbEntry.riders` and `DnD35ResolvedStrikeProfile.onHitRiders`.
  - Wired `onHitRiders` evaluation inside Phase 3 (`OnHitRidersPhase`) of `executeCombatStrikeExchange`, gating `'injury'` riders through `mitigateIncomingDamage` + `shouldTriggerOnHitRider`, enforcing `immunities` and CON-nonability Fortitude immunity, resolving dynamic save DCs via `resolveSpecialAbilitySaveDc` (+2 bonus from `ability_focus:<ability>` via `StatModifier`s on `DnD35EntityDAGResult.statModifiers`), rolling `resolveSavingThrow`, and applying `'paralyzed'`, `negativeLevels`, and `'sickened'` payloads on failed saves.
- [x] **Owned-Target Prerequisite Gating & Dropdown Filtering (`prerequisite_types.ts`, `prerequisites.ts`, `builder_prereq_{helpers,context}.ts`, `builder_{draft,levelup}_prereq_context.ts`, `races.ts`, `semantic_tags.ts`, `dnd35e_char_builder_feat_row.ui.ts`, `dnd35e_char_builder_feats.ui.ts`, `dnd35e_feat_spell_inspector.ui.ts`)**:
  - Added `naturalWeaponIds` to `PrerequisiteEvalContext` (populated via `collectActorNaturalWeaponIds` across runtime actor, creation draft, and level-up contexts) and updated `min_natural_attacks` to require ownership of `context.targetId` when evaluated for a target (`Improved Natural Attack`).
  - Projected specific `special_attack:<id>` semantic tags across `races.ts` (`breath_weapon`, `rider.type`, `rider.riderId`), `semantic_tags.ts` (`pounce`, `riders`, `featDef.effectBundle.grantedTags`), `templates/half_dragon_*.json`, `classes/{rogue,assassin,paladin,blackguard,cleric}.json`, `domains/sun.json`, and `feats/stunning_fist.json`.
  - Added `$selected` tag interpolation (`special_attack:$selected`) in `evaluatePrerequisiteAST` and updated `ability_focus.json` prerequisites plus `getFeatTargetOptions` / `buildFeatTargetSelect` / `formatPrerequisiteLeafLabel` to filter dropdown choices cleanly to owned special attacks and owned natural weapons.
- [x] **Evict Pre-Existing Legacy Rule 21 Content-ID Branches (`effect_bundle.ts`, `builder_prereq_proficiencies.ts`, `progression/ledger_choices.ts`, `semantic_tags.ts`, `item_system.types.ts`, `effect_system.types.ts`, `domains/war.json`, `classes/ranger.json`, `items/*bow.json`)**:
  - Evicted feat-ID prefix/substring branching in `resolveFeatEffectBundle` (`effect_bundle.ts`) in favor of `featDef.repeatable?.targetCategory` and `baseBundle.category === 'proficiency'`.
  - Added `proficiencyEquivalentWeaponId` (`DnD35WeaponStatsSchema`), `grantsDeityFavoredWeaponProficiencyAndFocus` (`DnD35DomainDefinitionSchema`), and `combatStyleFeatByChoice` (`DnD35ClassFeatureDetailSchema`), replacing hardcoded bow, War domain, and Ranger combat style ID checks in `builder_prereq_proficiencies.ts` and `ledger_choices.ts`.
  - Removed the hardcoded `'illiteracy'` exception in `semantic_tags.ts` so `barbarian.json` `activationCondition: { selfTagsNone: ['trait:literate'] }` governs tag projection purely via `isActivationConditionMet`.
  - Expanded regression coverage in `tests/dnd35e_feat_mechanics_fixes.test.ts` and updated `docs/dnd35e/SPECIAL_ATTACKS_AND_TAGS.md` and `docs/DECISIONS.md`.

---

# 🚀 Phase 33: Entity-Agnostic Console Turn Model, Cartridge Action Economy & Per-Entity Action Budgets

Decouple the Tier 1 Console turn loop from ruleset action-economy assumptions and eliminate `isPlayer` special-casing across turn lifecycle, action budget evaluation, and round progression so that:
1. **Tier 1 Console (`src/core/game-loop.ts`, `src/core/loop/intent_cost_resolver.ts`, `src/systems/lifecycle.system.ts`)** manages only turn start/end boundaries, intra-turn continuation (`energyCost === 0` keeps the active entity's turn open; `energyCost > 0` concludes the turn and advances `ROT.Scheduler.Action`), and intent supply (asynchronous human input queue vs. synchronous AI controller).
2. **Tier 2 Cartridge (`src/rulesets/<id>/`)** defines the ruleset's general action model (e.g., D&D 3.5e 6-second round with `Standard`, `Move`, `Swift/Immediate`, `5-Foot Step`, `movementRemainingFt`, and `AoO` quotas; or future AP / 3-Action / Action+Bonus models) and resolves action resource consumption identically for all actors (player, companions, summons, enemies).
3. **Per-Entity Action Resources & Budget Modifiers** attach directly to each entity and hydrate dynamically at turn start from that entity's traits, conditions, and `StatModifier`s (e.g., `trait:single_actions_only` / `staggered` / `slowed` single-action restrictions, or `extra_standard_actions` / `extra_move_actions` / `extra_swift_actions` grants), while AI behaviors query action availability to chain intra-round actions (`Move + Attack`, `Double Move`, `Full-Attack`, `Swift + Standard`) and terminate their turn cleanly when no further valid actions remain.

## 🟢 Milestone 133: Entity-Agnostic Turn Lifecycle, Symmetric Cartridge Action Budgets & AI Intra-Round Execution (Complete)

- [x] **Tier 1 Entity-Agnostic Console Turn Loop (`src/core/game-loop.ts`, `src/core/scheduler.ts`, `src/core/loop/intent_cost_resolver.ts`, `src/systems/lifecycle.system.ts`, `src/types/ruleset.types.ts`)**:
  - Unified `turnStartProcessedForActor` latching across all actors so `runActorTurnStart` (status effect ticks, AI cooldown ticks, reaction resets, and `ruleset.onActorTurnStart`) executes strictly once per turn and remains latched across all `energyCost === 0` intra-turn actions (`MAX_INTRA_TURN_ACTIONS = 24` safety cap).
  - Updated `src/core/scheduler.ts` (`activeContinuationActor` + `currentScheduleActor`) so `setTurnDuration(<= 0)` preserves active actor continuation across Turn-0 scheduler actors without hitting `ROT.Scheduler.Action`'s `0 || 1` coercion.
  - Isolated `Player` vs. `AI` / `Scheme` differences strictly to **Intent Supply** (waiting on `inputQueue` vs. invoking `processAITurn` with an implicit turn-ending `Wait` when `processAITurn` returns `null` or fails), and scoped `'You wait a moment.'` to `Player` in `action.registry.ts`.
  - Added tile-displacement detection (`didDisplaceTile`) + `preActionState` threading in `intent_cost_resolver.ts` so bump-attacks/bump-doors neither trigger false companion steps nor double-consume movement.
  - Exposed `canActorPerformIntent`, `hasActorActedThisTurn`, and `hasActorMovementInProgress` on `RulesetContract` and `lifecycle.system.ts`.
- [x] **Tier 2 Cartridge Action Model & Per-Entity Action Budget Hydration (`src/rulesets/dnd35e/action_economy.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`, `src/rulesets/dnd35e/magic/spell_cast_helpers.ts`, `src/rulesets/dnd35e/templates.ts`)**:
  - Removed the `if (!isPlayer)` bypass in `resolveDnD35eActionEnergyCost` so all actors consume their own `DnD35ActionBudget` symmetrically across every `IntentType` (exhaustive `assertNever`).
  - Added `hydrateEntityRoundActionBudget` to initialize each entity's `DnD35ActionBudget` at turn start from its DAG/tags, conditions (`nauseated`, `staggered`, `flat_footed`), vitality status, off-turn immediate reactions, and `StatModifier`s (`extra_standard_actions`, `extra_move_actions`, `extra_swift_actions`, `extra_aoo`).
  - Enforced `moveRemaining >= 1` for Full-Round attacks/spells and PHB p. 138 post-attack/spell partial movement forfeiture, and evicted remaining Rule 21 `templateId === 'skeleton' | 'zombie'` branches in `templates.ts`.
- [x] **Budget-Aware AI Behaviors & Intra-Round Chaining (`src/systems/ai.system.ts`, `src/ai/{hunt,wander}.behavior.ts`)**:
  - Gated AI behavior intent selection against `canActorPerformIntent` and scoped AI barks to `!hasActorActedThisTurn`.
  - Gated `huntBehavior` distance steps on `canActorPerformIntent(MeleeAttack) || hasActorMovementInProgress`, enabling multi-step `Move + Attack`, `Double Move`, and `Full-Attack` turns while stopping ranged casters/archers from charging into melee after spending their Standard action; capped `wanderBehavior` to one unacted step per round.
- [x] **Verification & Regression Suite (`tests/dnd35e_npc_action_budget.test.ts`, `tests/companion_ai_commands.test.ts`)**:
  - Updated `tests/companion_ai_commands.test.ts` and added 6 integration tests in `tests/dnd35e_npc_action_budget.test.ts` verifying once-per-round status/cooldown ticking on moving NPCs, prevention of the "Move 25 ft + Full-Attack" exploit, Full-Attack when starting adjacent, per-entity `singleActionsOnly` / `nauseated` / `extra_standard_actions` budgets, ranged caster hold-position behavior, and full 8-stage `./verify.sh` parity.

---

# 🚀 Phase 34: Standardized CRPG Character Sheet, 3-Tab Structural Architecture & Reactive Inventory Integration

Re-architect the D&D 3.5e Character Sheet (`src/rendering/ui/dnd35e_sheet*.ui.ts`) into a cohesive, standardized 3-tab CRPG modal with balanced 3-column distribution on Tab 1, direct terminology, live interactive abilities/stances, reactive paper doll / inventory integration, and party companion roster tracking.

## 🟢 Milestone 134: Standardized 3-Column Character Sheet, Active Abilities / Stances, Paper Doll & Companions Roster (Complete)

- [x] **Standardized 3-Tab Architecture & Direct Terminology (`src/rendering/ui/dnd35e_sheet.ui.ts`, `src/styles/console_prototype.css`)**:
  - Restructured the Character Sheet modal into 3 standardized tabs: `⚔ Character`, `📜 Progression & Features`, and `🐾 Companions (N)` (displaying live active companion count).
  - Enforced a uniform typographic hierarchy across all views (`--fs-primary` 15–16px bold for hero stats and titles, `--fs-secondary` 12px semibold for row labels, and `--fs-tertiary` 10px monospace/muted for details, tags, and hotkey badges).
  - Adopted direct, crisp headers (`SKILLS`, `ATTACKS & MANEUVERS`, `PAPERDOLL & EQUIPMENT`, `ACTIVE ABILITIES & POOLS`, `LEVEL PROGRESSION`) across all columns, dropping verbose legacy labels.
- [x] **Tab 1 Column 1: Identity, Vitals, Defenses, Active Conditions & Filterable Skills (`src/rendering/ui/dnd35e_sheet_overview_tab.ui.ts`)**:
  - Rendered identity header (Name, Alignment, Race, Class, Level, ECL), HP / XP bars, and defense summary (AC, Touch, Flat-Footed, Saves, BAB, Grapple).
  - Added dedicated **Active Conditions** strip with interactive badges and comprehensive penalty breakdowns via `summarizeConditionEffects`, falling back to `[ Normal ]` when unhindered.
  - Rendered 2-column Ability Scores grid with base scores and modifiers.
  - Implemented compact, scrollable Skills table with `[All / Trained]` toggle, cross-class indicator (`[*]`), key ability prefix, total modifier, and purchased ranks.
- [x] **Tab 1 Column 2: Attacks, Combat Maneuvers, Active Abilities & Tactical Stances (`src/rendering/ui/dnd35e_sheet_attacks_tab.ui.ts`)**:
  - Projected full-attack weapon routine with manufactured and natural weapons, attack modifiers, damage expressions, crit threat/multipliers, and damage types.
  - Implemented Combat Maneuvers table detailing Trip, Disarm, Sunder, Bull Rush, and Grapple with bonuses and behavioral tags (`[provokes]`, `[vs ATK]`, `[2x vs obj]`).
  - Added Active Abilities & Scaling Pools (e.g., *Turn Undead*, *Smite Evil*, *Wild Shape*) with clickable `[Use]` buttons that immediately close the sheet modal (`closeCartridgeModal`) and queue `IntentType.UseAbility` (or transition to targeting/aiming mode).
  - Integrated Tactical Stances (Fighting Defensively, Power Attack) bound dynamically to `TacticalDoctrineComponent`.
- [x] **Tab 1 Column 3: Reactive 12-Slot Paper Doll & 5-Column Backpack (`src/rendering/ui/dnd35e_sheet_equipment_tab.ui.ts`)**:
  - Integrated Tier 1 Console Paper Doll supporting 12 anatomical equipment slots (Head, Neck, Cloak, Body, Wrist, Shield, Main-Hand, Off-Hand, Ring L, Ring R, Legs, Feet) and 4 swappable weapon set toggles (`[Set I]`–`[Set IV]`).
  - Integrated 5-column scrollable Backpack grid with high-contrast `[a-z]` hotkey badges, category filtering (`[All]`, `[Wpn]`, `[Arm]`, `[Pot]`, `[Scr]`, `[Key]`), slot/type/az sorting, carry load gauge (Light/Medium/Heavy), and inspect card tooltips.
  - Maintained strict Tier 1/Tier 2 boundaries: consumed generic `UIInventoryModel` and `ConsoleInventoryCallbacks` without leaking ruleset types into Tier 1 Console widgets.
- [x] **Tab 2 & Tab 3: Progression Ledger, Feats, Traits & Party Companions Roster (`src/rendering/ui/dnd35e_sheet_progression_tab.ui.ts`, `src/rendering/ui/dnd35e_sheet_companions_tab.ui.ts`)**:
  - Tab 2 displays categorized Feats and Traits on the left and an immutable level-by-level advancement ledger (Horizon 1) on the right detailing Class/RHD, HP rolls, skill point budgets, and feats/features gained.
  - Tab 3 queries `getPlayerCompanions(state, playerId)` and renders an interactive companion roster with Name, Creature Type, HD, HP, Stance badge (`Aggressive`, `Defensive`, `Passive`, `Hold`), Distance/Location, and an atmospheric empty state.
- [x] **Legacy Eviction & SSOT Synchronization (`docs/ssot/ssot_dnd35e.json`, `docs/SSOT_DND35E.md`)**:
  - Evicted obsolete split tabs `src/rendering/ui/dnd35e_sheet_feats_abilities_tab.ui.ts` and `src/rendering/ui/dnd35e_sheet_skills_tab.ui.ts`, keeping all files under 250 LOC and passing Knip dead code audits and SSOT parity checks.

---

# 🚀 Phase 35: Alternate Class Features (ACF) Mechanics, Declarative Capabilities & Core Class Expansion

Bridge the execution gap between ACF progression selection and live gameplay mechanics: bind all ACF swaps to declarative `featureDetails` (tags, bonus feats, stat modifiers, and resource pools), wire combat and tactical execution pipelines (Pounce charge attack routines, Whirling Frenzy stances, Dungeon Crasher wall impacts, Decisive Strike multipliers, Penetrating Strike precision damage on immune targets, and Abrupt Jaunt teleports), eliminate Rule 21 content-ID branching in spontaneous spellcasting, and expand missing ACF selections across the remaining core base classes (Druid, Sorcerer, Bard).

## 🟢 Milestone 135: ACF Declarative Schema Alignment, `featureDetails` Binding & Rule 21 Anti-Hardcoding (Complete)

- [x] **Declarative `featureDetails` Binding for All Base Class ACFs (`public/data/rulesets/dnd35e/classes/*.json`, `src/rulesets/dnd35e/types/system/class_system.types.ts`)**:
  - Complete `featureDetails` entries for all existing 10 ACFs across `barbarian.json`, `cleric.json`, `fighter.json`, `monk.json`, `paladin.json`, `ranger.json`, `rogue.json`, and `wizard.json` so `grantedFeature` IDs (`pounce`, `improved_trip`, `whirling_frenzy`, `domain_spontaneity`, `dungeon_crasher_1`, `decisive_strike`, `invisible_fist`, `charging_smite`, `distracting_attack`, `penetrating_strike`, `abrupt_jaunt`) resolve real data instead of returning `undefined`.
  - Wire `grantedFeats: ["improved_trip"]` for Wolf Totem Barbarian (`barbarian_wolf_totem_2`) in `barbarian.json` so `collectActiveGrantedAndVirtualFeats` awards Improved Trip without requiring Combat Expertise.
  - Wire `grantedTags: ["special_attack:pounce"]` on `pounce` in `barbarian.json`, and ensure `hasPounce` evaluation in `level_ledger.ts` / `semantic_tags.ts` is driven dynamically from `activeClassFeatures.includes('pounce')` across all level-ups and archetype hydrations.
  - Wire `resourcePool` on `wizard_abrupt_jaunt_1` (`poolId: 'abrupt_jaunt'`, `maxBase: 0`, `abilityModStat: 'int'`, `refreshCycle: 'rest_8h'`) and `barbarian_whirling_frenzy_1` (`poolId: 'whirling_frenzy'`, `maxBase: 1`, `refreshCycle: 'rest_8h'`).
- [x] **Rule 21 Declarative Spontaneous Conversion Refactoring (`src/rulesets/dnd35e/types/system/effect_system.types.ts`, `src/rulesets/dnd35e/magic/spellbook_slots.ts`, `public/data/rulesets/dnd35e/classes/cleric.json`)**:
  - Extend `DnD35ClassFeatureDetailSchema` with optional declarative `spontaneousConversionMode?: 'cure_or_inflict' | 'domain' | 'summon_nature_ally'`.
  - Evict the hardcoded `a === 'cleric_domain_spontaneity_1' || a === 'domain_spontaneity'` content-ID check in `getSpontaneousConversionTargets` (`spellbook_slots.ts`) in favor of querying the active features' declarative conversion capabilities (`resolveActiveSpontaneousConversionModes`), converting into the Cleric's single chosen domain (`spontaneousDomainId ?? domains[0]`) and permitting *Cure* / *Inflict* preparation in `domain` spell slots (`canPrepareSpellInDomainSlot`, PHB II p. 37 *Spontaneous Domain Casting*).
- [x] **Cross-Reference Validation Hardening (`src/rulesets/dnd35e/validation/class_race_validator.ts`)**:
  - Add validator checks verifying that every `grantedFeature` in `classDef.acfSwaps` is registered either in `classDef.featureDetails` or exists in `systemContent.feats` (for direct feat grants).
  - Add validator checks ensuring any ACF declaring a `resourcePool` or `modifiers` conforms to the effect bundle / DAG schema.

## 🟢 Milestone 136: Active ACF Mechanical Pipeline Integration (Combat, Stances, Relational Flanking & Immediate Reactions) (Complete)

- [x] **Relational Flanking Graph & `flanking` / `flanked` Status Synchronization (`src/rulesets/dnd35e/spatial/flanking_graph.ts`, `src/rulesets/dnd35e/types/dnd35e.types.ts`)**:
  - Track directional flanking pairs (`flankingTargetIds`, `flankedByEntityIds`) on `DnD35EntityData.flankingRelations` and keep `'flanking'` / `'flanked'` status effects synced automatically across movement steps, Bull Rush pushes, Abrupt Jaunt teleports, Distracting Attack hits, and turn starts.
  - Support declarative overrides (`trait:offset_flanking`, `trait:island_of_blades`, `trait:adaptable_flanker`, `trait:flank_alone` / `rule:flank_alone`, `status:distracted_flanked`) and defender immunities (`trait:all_around_vision`, `trait:immune_flanking`, `improved_uncanny_dodge` rogue-level threshold).
- [x] **Combat Pipeline Integration: Pounce, Bull Rush & Dungeon Crasher (Tiers 1 & 2), Penetrating Strike, Charging Smite & Distracting Attack (`src/rulesets/dnd35e/combat/{bull_rush_resolver,combat_acf_riders,combat_exchange_pipeline}.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`, `public/data/rulesets/dnd35e/classes/{fighter,rogue,paladin}.json`)**:
  - **Pounce**: Enforces full-attack execution at the conclusion of a Charge move (`>= 10 ft`) when the actor possesses `special_attack:pounce` or `hasPounce`.
  - **Bull Rush & Dungeon Crasher Tiers 1 & 2**: Resolves spatial push-back on Bull Rush and triggers wall-slam bludgeoning damage (`4d6 + 2 * STR` at Fighter Level 2 via `dungeon_crasher_1`; `8d6 + 3 * STR` at Fighter Level 6 via `dungeon_crasher_2`).
  - **Penetrating Strike**: When flanking a target immune to critical hits/sneak attacks (or fortification-negated), rolls `floor(N/2)d6` precision damage; wired Rogue `sneak_attack_*` `scalingPoolContribution` (`sneak_attack_dice`).
  - **Charging Smite**: Grants `+CHA` attack and `+3 * smiteLevel` damage on Charge Smite Evil strikes against `alignment:evil` targets, refunding `1` `smite_evil` pool charge on miss or non-evil target.
  - **Distracting Attack**: Applies `distracted_flanked` to hit targets until the start of the Ranger's next turn, updating the Relational Flanking Graph immediately.
- [x] **Tactical Stances, Two-Step Targeting & Off-Turn Immediate Reaction Policies (`src/rulesets/dnd35e/combat/{immediate_reactions,attack_routine,tactical_doctrine}.ts`, `src/types/components/actor_components.types.ts`, `src/rulesets/dnd35e/cartridge/{dnd35e_dag_adapter,dnd35e_lifecycle_adapter,dnd35e_turn_budget}.ts`, `src/rendering/ui/dnd35e_sheet_attacks_tab.ui.ts`)**:
  - **Whirling Frenzy**: Evaluates `doctrine.whirlingFrenzy` and `status:pool_whirling_frenzy_active` (`+4/+6/+8 STR`, `+2/+3/+4 dodge AC/Ref`, `+1` full-BAB strike at `-2` penalty).
  - **Decisive Strike**: Collapses full-round routine to a single strike at `-2` dealing `2x` damage and granting `decisive_strike_aoo_active` for AoOs until next turn.
  - **Invisible Fist**: Consumes an Immediate Action, grants `invisible_active` (`trait:invisible`) for 1 round, and enforces a 3-round `invisible_fist_cooldown`.
  - **Abrupt Jaunt & Configurable Reaction Policies**: Implements interactive two-step targeting (`maxRangeTiles: 2`, confirmed via `FireAimed` without premature action expenditure) alongside `TacticalDoctrineComponent.reactionPolicies` (`off`, `before_melee_attack`, `before_any_attack`, `on_enemy_adjacent_move`) hooked into movement steps, melee attacks, hotbar stances, and character sheet cyclers, verified with `tests/dnd35e_m136_acf_mechanics.test.ts`.

## 🟢 Milestone 137: Core Class ACF Expansion (Druid, Sorcerer, Bard) & Regression Parity (Complete)

- [x] **Author Core Base Class ACFs (`public/data/rulesets/dnd35e/classes/{druid,sorcerer,bard}.json`)**:
  - **Druid**:
    - *Druidic Avenger* (Unearthed Arcana p. 51): Trades animal companion and wild empathy (via `alsoReplacesFeatures`) for Fast Movement (`+10 ft`), Rage (`1/day` at L1 + `1/day` per 5 levels), and `+2` Survival bonus.
    - *Shapeshift* (PHB II p. 39): Trades Wild Shape and animal companion for at-will swift-action Predator (L1), Aerial (L5), and Ferocious Slayer (L8) form combat stat overlays (`src/rulesets/dnd35e/shapeshift.ts`) with typed `statModifiers` (`+4`/`+2`/`+8` enhancement to STR and Natural Armor, `+2` competence to Reflex in Aerial Form), natural weapons (`naturalWeaponsOverride`), movement mode overrides, and hotbar stance modes.
  - **Sorcerer**:
    - *Metamagic Specialist* (PHB II p. 61): Trades summon familiar to apply metamagic feats without increasing spontaneous casting time (`consumeSpellActionBudget` bypass + `metamagic_specialist` pool `3 + INT mod` uses/day).
  - **Bard**:
    - *Bardic Knack* (PHB II p. 35): Trades Bardic Knowledge to use `max(1, floor(bardLevel / 2))` (via `scalingPools.bardic_knack_level`) as an effective skill rank floor across skill checks (including trained-only skills) and character sheet projections.
    - *Healing Hymn* (Complete Champion p. 47): Trades Fascinate to apply `healing_hymn_active` when performing and add `+Perform ranks` to healing spells cast by self or allies within `30 ft` (including positive-energy damage against undead).
- [x] **Testing, SSOT Documentation & Full Parity Verification (`tests/dnd35e_m137_acf_mechanics.test.ts`, `docs/SSOT_DND35E.md`, `docs/DECISIONS.md`)**:
  - Authored unit + end-to-end integration tests in `tests/dnd35e_m137_acf_mechanics.test.ts` and `tests/dnd35e_spellbook_slots.test.ts` covering all Druid, Sorcerer, Bard, and Cleric ACFs alongside existing M135/M136 ACF suites.
  - Updated `docs/DECISIONS.md`, synced `docs/ssot/ssot_dnd35e.json` (`map-codebase.ts`), and passed all 8 stages of `./verify.sh`.

---

# 🚀 Phase 36: Incursion Tactical Mechanics, Spatial Metamagic, Reactive Counterspelling & Unified Stat/Skill Snapshots

Port high-leverage tactical mechanics surfaced from the *Incursion* comparative audit (`docs/incursion/INCURSION_FEATURES_AND_MECHANICS.md`, `docs/incursion/INCURSION_SSOT.md`) using strictly composable Tier 2 predicates, unify actor skill snapshots onto the 4-Stage Topological Stat DAG, and modularize oversized cartridge modules.

## 🟢 Milestone 138: Incursion Tactical Mechanics, Unified Stat/Skill Snapshot Registry & Module Hygiene (Complete)

- [x] **Modular Type & Hot-Path Housekeeping (`src/rulesets/dnd35e/types/stats.types.ts`, `combat/`, `magic/`, `ui/`)**:
  - Extracted `stats.types.ts` out of `dnd35e.types.ts` and streamlined `dnd35e_turn_budget.ts`, `attack_routine.ts`, `combat_exchange_pipeline.ts`, `immediate_reactions.ts`, `retaliation_resolver.ts`, `spellbook_slots.ts`, and `dnd35e_ui_hotbar.ts` cleanly beneath the 300-line ESLint threshold.
- [x] **Unified Actor Skill Snapshot Registry on `DnD35EntityDAGResult` (`src/rulesets/dnd35e/skills/skill_synergies.ts`, `cartridge/dnd35e_dag_adapter.ts`, `modifiers/dag_resolver.ts`)**:
  - Added single-pass `resolveActorSkillsSnapshot` (incorporating class/cross-class ranks, 5-rank synergies, ACP, condition modifiers, Bardic Knack floor, and *Knowledge Devotion* tiers) directly onto `DnD35EntityDAGResult`, eliminating redundant per-caller skill and ability calculations across character sheet tabs, skill verbs, and combat resolvers.
- [x] **Composable Target Filtering, Spatial Metamagic & AI Friendly-Fire Avoidance (`src/rulesets/dnd35e/magic/target_category_filter.ts`, `public/data/rulesets/dnd35e/feats/{judicious_spell,reach_spell}.json`, `src/ai/spell.behavior.ts`)**:
  - Implemented `target_category_filter.ts` evaluating relational target categories (`self`, `ally`, `enemy`, `door`, `trap`, etc.).
  - Authored *Judicious Spell* (excludes allies from AoE blasts) and *Reach Spell* (projects melee touch spells up to 30 ft) and updated `spell.behavior.ts` with target-category AoE prediction to prevent AI friendly fire.
- [x] **Off-Turn Reactive Counterspelling, *Knowledge Devotion* & Trap Ownership Inversion (`src/rulesets/dnd35e/magic/counterspell_interrupt.ts`, `public/data/rulesets/dnd35e/feats/{improved_counterspell,knowledge_devotion}.json`, `src/rulesets/dnd35e/skills/dungeon_skill_verbs.ts`)**:
  - Implemented off-turn reactive counterspelling (`counterspell_interrupt.ts` + *Improved Counterspell*) gated by Immediate Action turn budget policies and Spellcraft identification checks.
  - Authored *Knowledge Devotion* (*Complete Champion* p. 60) mapping Knowledge skill checks against studied creature types to typed attack/damage bonuses, and upgraded `Disable Device` (`>= DC + 5`) to reset and invert trap faction ownership cleanly.
  - Added `tests/dnd35e_incursion_enhancements.test.ts` and `docs/incursion/INCURSION_SSOT.md`.

---

# 🚀 Phase 37: Multi-Tile Creature Footprints, SRD Squeezing, Tactical Speed Scaling & Scaled Canvas Rendering

Extend the Tier 1 Console spatial index and Tier 2 D&D 3.5e geometry rules to support true $W \times H$ multi-tile creatures, elongated non-square footprints with cardinal auto-rotation, SRD squeezing and pass-through physics, armor speed adjustments, and proportional multi-tile canvas rendering.

## 🟢 Milestone 139: Multi-Tile Footprints, SRD Squeezing, Tactical Movement & Scaled Rendering (Complete)

- [x] **Multi-Tile Occupancy & Cardinal Auto-Rotation (`src/systems/movement_footprint.ts`, `src/rulesets/dnd35e/spatial/footprint_resolver.ts`, `src/core/ecs/ecs_core.ts`, `public/data/rulesets/dnd35e/races/{gelatinous_cube,giant_centipede}.json`)**:
  - Implemented default (`Fine`–`Colossal`) square footprints plus declarative `footprint` / `footprintsBySize` / `isCompletelyFillingSpace` schemas on races/archetypes (`gelatinous_cube`, `giant_centipede`) with automatic cardinal rotation (`rotation: 0 | 90 | 180 | 270`).
  - Synchronized multi-tile `GameState.spatialIndex` entries dynamically across entity spawn, size-step changes, and *Wild Shape* / *Shapeshift* form shifts.
- [x] **SRD Squeezing, Hard-Corner Diagonals, Pass-Through Rules & Armor Tactical Speed (`src/systems/movement.system.ts`, `src/rulesets/dnd35e/action_economy.ts`, `src/rulesets/dnd35e/modifiers/dag_resolver.ts`)**:
  - Implemented SRD Squeezing (`-4` Attack / `-4` AC, `2x` movement cost, `4x` on difficult terrain) when traversing corridors narrower than the creature's space, alongside hard-corner diagonal movement blocking and alternating `1-2-1-2` diagonal distance math.
  - Implemented pass-through traversal for friendly actors, helpless foes, `>= 3` size category differentials, and Tiny/Diminutive/Fine `0-ft` reach square sharing.
  - Applied SRD armor tactical speed scaling (`30 ft -> 20 ft`, `20 ft -> 15 ft`, bypassed by `trait:unencumbered_speed`) and allowed healing of living creatures below `0 HP` down to their DAG-resolved `deathHpThreshold` (`damage_vitality.ts`).
- [x] **Scaled Multi-Tile Canvas Rendering & Regression Suite (`src/rendering/viewport_snapshot.ts`, `src/rendering/tactical_snapshot.ts`, `src/rendering/ui/tactical_overlay.ui.ts`, `tests/dnd35e_size_footprint_movement.test.ts`)**:
  - Rendered multi-tile tactical bounding frames, full-width composite HP bars, and scaled sprites/glyphs (including sub-tile visual scaling for `Tiny`–`Fine` creatures) alongside comprehensive tests in `tests/dnd35e_size_footprint_movement.test.ts`.

---

# 🚀 Phase 38: Diurnal World Clock, Area Environment Lighting, Declarative `conditionEffects`, Bulk Rest/Wait & Light Exposure

Unify global timekeeping across Turn-Based and RTwP modes, introduce explicit area environmental profiles and diurnal sky lighting, extract all 19 D&D 3.5e conditions into declarative JSON definitions, and wire bulk rest/wait simulation with SRD hunger pacing and Light Blindness/Sensitivity rules.

## 🟢 Milestone 140: World Clock, Environment Lighting, Declarative `conditionEffects`, Rest Time-Skip & Cross-Area Wake Fixes (Complete)

- [x] **Declarative `conditionEffects` Registry (`public/data/rulesets/dnd35e/conditions/*.json`, `conditions.json`, `src/rulesets/dnd35e/combat/condition_registry.ts`, `maneuvers_conditions.ts`)**:
  - Extracted all 19 canonical D&D 3.5e conditions into modular JSON files conforming to `DnD35ConditionDefinitionSchema`, driving `summarizeConditionEffects`, `applyConditionWithEscalation`, and `buildConditionStatModifiers` (including `dazzled` `-1` Attack/Spot/Search) with zero hardcoded `switch` tables.
- [x] **Tier 1 Diurnal World Clock & Area Environment Profiles (`src/systems/world_clock.system.ts`, `src/constants/world_clock.constants.ts`, `src/types/campaign/{meta,world}.ts`, `src/systems/lifecycle.system.ts`, `src/rendering/ui/hud.ui.ts`)**:
  - Added configurable `rules.worldClock` (`dawn`, `day`, `dusk`, `night` phases, `secondsPerGlobalTurn: 6`) and explicit `AreaDefinition.environmentType` (`outdoors` | `indoors` | `underground`), `ambientIllumination`, `respawnEscalationPerCycle`, and `maxRespawnEscalation` across all 4 campaigns.
  - Moved `globalTurn` advancement, controller overlay ticks, and cadence processing to Player Turn Start in `runActorTurnStart` for exact 1:1 6-second turn pacing across Turn-Based and RTwP modes, surfaced in the HUD clock readout.
- [x] **Sync/Async Bulk Rest & Wait Simulation (`src/systems/world_time_skip.ts`, `src/systems/hunger.system.ts`, `src/systems/map/map_wake_respawn.ts`, `src/rendering/ui/dnd35e_rest_actions.ts`)**:
  - Added `advanceWorldTimeBulk` and `advanceWorldTimeBulkAsync` supporting 8-hour rests and configurable `waitTargets` (`dawn`, `night`) with visible-hostile gating, loading-bar progress, `"While you rested:"` world event digests, SRD hunger drain (`satiationLossPerStandardTurn: 0.035`), food satiation scaling, and lazy cross-area respawn CR escalation.
- [x] **Horizon 3 Light/Env Tags, Drow Light Blindness & Cross-Area Wake Remediation (`src/rulesets/dnd35e/spatial/{light_exposure,cover_senses}.ts`, `semantic_tags_context.ts`, `tests/dnd35e_day_night_environment.test.ts`)**:
  - Projected `env:*`, `time:*`, and tile `light:*` (`light:sunlight`, `light:bright`, `light:shadowy`, `light:darkness`) tags driving Drow *Light Blindness* (1-round `blinded` + prolonged `dazzled` state machine), Kobold/Orc/Duergar *Light Sensitivity*, spell illumination overrides (*Light*, *Daylight*, *Darkness*), and conditional *Knowledge (Dungeoneering/Nature)* / *Survival* synergies.
  - Fixed cross-area `areaIdOverride` lookups in `resolveAreaEnvironmentProfile`, preserved `savedTargetArea.lastSpawnTurn` across `wakeSavedAreaFloor`, summed total `tracks` levels during 8-hour rest HP recovery, and immediately cleared sunlight blindness inside `Darkness` spatial fields.

---

# 🚀 Phase 39: Telemetry-Driven Engine & Render Loop Optimization + Selection Modal UX

Eliminate hot-path simulation and DOM redraw bottlenecks identified from live `perfTracker` session telemetry (`dnd35e-crypt`, turns `4906–4912`) while giving ruleset and campaign descriptions spacious, readable selection modals.

## 🟢 Milestone 141: Turn Loop, Cross-State DAG Cache, Flanking Fast-Skip, Dirty-Domain Diffing & Modal Layout (Complete)

- [x] **Cross-State, Budget-Resilient `evaluateDnD35eEntityDAG` Memoization (`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`)**:
  - Replaced per-`GameState` DAG caching (which missed on every unrelated actor step) with `campaignEntityDagCache` (`WeakMap<object, Map<EntityId, CachedEntityDAGEntry>>`) keyed by `state.campaign`, invalidating strictly on structural component references, equipped item references, active `Field` snapshots (including `sourceFactionId`), or area environment changes while merging fresh transient `actionBudget` and `flankingRelations` on cache hits.
- [x] **Spatial Reach Pre-Filtering & Movement-Step Fast-Skip (`src/rulesets/dnd35e/spatial/flanking_graph.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`)**:
  - Deferred `resolveEntitySituationalTagContext` and `projectDnD35ActorSemanticTags` inside `syncSpatialFlankingGraph` into a lazy per-sync cache invoked only for hostile pairs within `maxReachFt`.
  - Guarded step-level flanking updates in `onDnD35eActorMovementStep` behind `hasRelevantFlankingNeighborForStep` (`12`-tile / `60`-ft neighborhood or pre-existing flanking edge).
- [x] **Direct AI Turn Settlement & Debounced Persistence (`src/core/game-loop.ts`, `tests/dnd35e_npc_action_budget.test.ts`)**:
  - Added `settleRemainingActorTurn` so AI actors concluding an intra-turn action with `intent: null` clear remaining `actionBudget` directly (running `processFieldsTick`, conditional stabilization, and player exploration updates when needed) without dispatching a duplicate `Wait` pass.
  - Removed synchronous per-step `saveCheckpoint(nextState)` calls in favor of `updateState` debounced persistence and area-transition/game-over checkpoints.
- [x] **Viewport/Player-Scoped Dirty Domains, Menu Render Guard & Selection Modal Sizing (`src/core/presentation_queue.ts`, `src/rendering/presenter.ts`, `index.html`, `tests/dirty_domains.test.ts`)**:
  - Scoped `markDirtyFromStateDiff` (`classifyPresentationComponentDiff`) so off-screen NPC moves/turns outside `cachedFov` no longer trigger redundant `Entities`, `HUD`, or `Inventory` redraws.
  - Gated `renderMenus` in `presenter.ts` to execute only when `state.uiMode !== UIMode.Game`.
  - Expanded `#ruleset-selection-overlay` and `#campaign-selection-overlay` modals to `50vw x 100vh` centered with scrollable content panes (`index.html`), verified with `tests/dirty_domains.test.ts` and full 8-stage `./verify.sh` (`295/295` passing tests across 41 suites, `471` SSOT files).

---

# 🚀 Phase 40: Multi-Denomination Currency Engine, Pluggable Trade & Social Systems, Statblock Hydration, CR-to-XP Scaling, Monetary Items & Flagship "Realms of Shroudgarde" Mega-Campaign

Establish a modular, multi-denomination currency engine, overhaul trade and barter with Cartridge-pluggable social skill mechanics (Appraise, Diplomacy, Bluff, Intimidate), implement post-spawn statblock hydration, DMG Table 2-6 CR-to-XP scaling, death drops (loot, gear, currency), author D&D 3.5e monetary items & gemstones, and synthesize the flagship mega-campaign **`realms-of-shroudgarde`** (~75 interconnected areas, towns, roads, towers, shallow/deep dungeons).

## 🟢 Milestone 142: Multi-Denomination Currency Engine, D&D 3.5e Monetary Standards & Auto-Absorbing Purse Balance (Complete)

- [x] **Tier 1 Multi-Denomination Currency Engine (`src/types/campaign/meta.ts`, `src/types/campaign/item.ts`, `src/types/components/item_components.types.ts`, `src/systems/currency.system.ts`)**:
  - Implemented base-unit multi-denomination currency math (`CurrencyDenominationSchema`, `CurrencyConfigSchema`, `RulesConfigSchema.currency`).
  - Added pure conversion and formatting helpers (`toBaseUnits`, `convertCurrency`, `decomposeToCoins`, `formatCurrency`, `resolveItemBaseValueInBaseUnits`, `getEntityCurrencyBalance`, `setEntityCurrencyBalance`, `addEntityCurrency`, `transferEntityCurrency`).
- [x] **D&D 3.5e Monetary Standards & UI Adapter Projections (`src/rulesets/dnd35e/currency.ts`, `src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts`, `src/rulesets/classic/ui/classic_ui_adapter.ts`, `src/rendering/ui/console_inventory.ui.ts`)**:
  - Authored canonical D&D 3.5e exchange ratios (`1 pp = 10 gp = 20 ep = 100 sp = 1000 cp`).
  - Auto-absorbs picked up `currencyGrant` items into actor purse balance in `inventory.system.ts`.
  - Initialized starting gold packages (`startingGoldGp * 100` cp) during character creation and hydrator passes.
  - Projected formatted currency purse balances onto UI adapter and rendered them in the inventory footer.

## 🟢 Milestone 143: Pluggable Trade & Barter System, TradePriceBreakdown, Merchant Social Dynamics & D&D 3.5e Dialogue Skill Checks (Complete)

- [x] **Cartridge-Pluggable Trade & Social Contracts (`src/types/ruleset.types.ts`, `src/constants/verbs.constants.ts`, `src/types/intents/intent.enum.ts`, `src/types/intents/intent.union.ts`, `src/actions/action.registry.ts`)**:
  - Added `RulesetContract` hooks: `getDefaultCurrencyConfig`, `evaluateTradePriceModifier`, `resolveTradeSocialSkill`, `evaluateDialogueSkillCheck`, `getActorSkillModifier`.
  - Added trade verbs (`buy`, `sell`, `appraise`, `haggle`) and `CloseTrade` intent closing `UIMode.Trade`.
- [x] **Social Triggers & Consequences (`src/types/trigger.types.ts`, `src/systems/trigger/player.ts`, `src/systems/trigger/social.ts`, `src/systems/trigger/social_consequences.ts`, `src/actions/dialogue.actions.ts`)**:
  - Implemented `has_currency`, `attitude_tier`, and `skill_modifier` trigger conditions.
  - Implemented `modify_currency`, `set_attitude`, `modify_session_markup`, and `skill_check` trigger consequences.
- [x] **D&D 3.5e Social Trade Resolvers (`src/rulesets/dnd35e/skills/trade_social_checks.ts`, `src/utils/trade.ts`, `src/systems/shop.system.ts`, `src/rendering/ui/trade.ui.ts`)**:
  - Implemented `evaluateDnD35eTradePriceModifier`, `resolveDnD35eTradeSocialSkill` (Appraise, Diplomacy, Bluff, Intimidate), and `evaluateDnD35eDialogueSkillCheck`.
  - Implemented `TradePriceBreakdown` with attitude, hierarchy vacancy, memory facets, and cartridge modifiers.
  - Rewrote `shop.system.ts` and `trade.ui.ts` with transparent breakdown annotations, merchant attitude, and Cartridge action buttons.

## 🟢 Milestone 144: Pre-Combat/Post-Spawn Statblock Hydration, DMG Table 2-6 CR-to-XP Scaling & Death Drops (Complete)

- [x] **Template Schemas & Referential Validation (`src/types/campaign/entity.ts`, `src/editor/validator/entity.validator.ts`)**:
  - Added declarative `defaultEquipment`, `lootDrops`, and `currencyDrop` to `EntityTemplateSchema` with referential integrity validation.
- [x] **DMG Table 2-6 CR-to-XP Scaling Table (`src/rulesets/dnd35e/progression/cr_xp_table.ts`)**:
  - Implemented exact DMG Table 2-6 CR-vs-ECL calculation (`computeDnD35eCrXp`, `resolveDnD35eEntityCr`, `resolveDnD35eKillXpReward`).
- [x] **Post-Spawn Statblock Hydration & Death Drop Processing (`src/rulesets/dnd35e/cartridge/dnd35e_spawn_hydrator.ts`, `src/core/ecs/ecs_spawner.ts`, `src/systems/death.system.ts`)**:
  - Hydrated `RulesetDataComponent` from archetype/template, computed DAG HP (HD + CON + feats), updated `FighterComponent`, and synced spatial footprint on entity spawn.
  - Distributed DMG kill XP, dropped non-`no_drop` inventory/equipped items, rolled `lootDrops`, and dropped rolled `currencyDrop` coins on actor death.

## 🟢 Milestone 145: Canonical D&D 3.5e Monetary Coins, Gemstones & Coin Pouches System Content Compendium (Complete)

- [x] **Monetary Items & Gemstone System Content (`public/data/rulesets/dnd35e/items/*.json`, `src/rulesets/dnd35e/system_content_item_ids.ts`)**:
  - Authored 11 canonical monetary and gemstone items: `copper_coin`, `silver_coin`, `electrum_coin`, `gold_coin`, `platinum_coin`, `coin_pouch_silver`, `coin_pouch_gold`, `gem_chalcedony`, `gem_ruby`, `gem_diamond`, `gem_sapphire`.
  - Registered all items in `system_content_item_ids.ts`, passing 779 modular ruleset files with zero orphans and 100% key parity.

## 🟢 Milestone 146: Flagship Mega-Campaign "The Realms of Shroudgarde" (Complete)

- [x] **Campaign Generation & Registration (`scripts/build-realms-of-shroudgarde.ts`, `public/data/campaigns.json`, `public/data/campaigns/realms-of-shroudgarde/`)**:
  - Authored automated generator synthesizing 34 campaign JSON files under `realms-of-shroudgarde` using `dnd35e` ruleset.
  - Built 75 interconnected areas (Hub, Towns, Wilderness Roads, Caves of Chaos, 3 multi-floor Towers, Sunless Crypts, Moathouse, TOEE Levels 1–4, Zuggtmoy Fane, NetHack Dungeons of Doom, Incursion Goblin Warrens & deep vaults).
  - Authored 56 entity templates (player, vendors, guards, bosses, bestiary humanoids, undead, beasts, elementals), 11 skill-keyed dialogue trees, 16 quests, villains, and factions.
- [x] **Parity, Topology & Regression Verification (`verify.sh`, `scripts/run-validator.ts`, `scripts/map-codebase.ts`, `docs/CAMPAIGN_TOPOLOGIES.md`, `tests/currency_trade_and_campaign.test.ts`)**:
  - All 5 campaigns passed validation with 0 errors and 0 warnings.
  - Mapped complete campaign topology into `docs/CAMPAIGN_TOPOLOGIES.md`.
  - Added comprehensive 10-test suite `tests/currency_trade_and_campaign.test.ts` (310/310 passing across 43 test suites).

---

# 🚀 Phase 41: Shared Sprite Pack Architecture, SSOT Partitioning & Ruleset Hygiene

Decouple reusable 32x32 sprite tilesets into a shared asset repository with per-sprite priority fallback and live Settings switching, enforce a strict 3-way SSOT registry partition with hard-error canonical export uniqueness, extract generic rest/stance primitives to Tier 1 Console, eliminate Rule 21 content-ID branches, and complete Quickcast per-domain spontaneous conversion support.

## 🟢 Milestone 147: Shared Sprite Packs Repository, DCSS CC0 Primary Pack, Settings Switcher & Attributions (Complete)

- [x] **Shared Sprite Packs Pipeline & 32rogues / DCSS Bundles (`public/data/sprite_packs/`, `src/utils/sprite_pack.ts`, `src/core/loader/sprite_pack_loader.ts`, `scripts/run-validator.ts`)**:
  - Established `public/data/sprite_packs/` with `catalog.json`, DCSS CC0 primary pack (`6,185` sprites across 9 sheets + `118` aliases) and 8-sheet `32rogues` fallback pack (`Seth Boyles`), merged priority-first per `spriteId` in `resolveThemeSpriteSheets`.
  - Added disk parity validation for shared sprite packs in `scripts/run-validator.ts`.
- [x] **Live Tileset Pack Switcher, Credits Panel & Hand/Backpack Fixes (`src/rendering/ui/settings_attributions.ts`, `src/rendering/ui/hud_dock.ui.ts`, `CREDITS.md`, `src/rulesets/dnd35e/equipment/`)**:
  - Added runtime `preferredSpritePack` switcher in Settings (`applyDisplaySettingsUpdate`) and an in-game Credits & Attributions section synced with `CREDITS.md`.
  - Hardened equipment hand counts, 2H grip toggle gating, and backpack hotkeys.

## 🟢 Milestone 148: 3-Way SSOT Partition, Console Rest Primitives, Rule 21 Purity & Quickcast Domain Spontaneity (Complete)

- [x] **3-Way Disjoint SSOT Partition & Old-Brain Eviction (`docs/ssot/ssot_{console,classic,dnd35e}.json`, `scripts/ssot_parity.ts`, `src/systems/{rest,stance}.system.ts`, `src/rulesets/dnd35e/magic/{rest_recovery,spellbook_actions}.ts`)**:
  - Partitioned SSOT into 3 disjoint registries (`console`, `classic`, `dnd35e`) with `tier2_types` tagging and hard-error uniqueness checks across all `canonicalEntryPoints`.
  - Extracted Tier 1 Console rest/wait safety primitives (`src/systems/rest.system.ts`) and `updateActorTacticalDoctrine` (`src/systems/stance.system.ts`), moved D&D 3.5e rest recovery and Vancian slot reducers into `src/rulesets/dnd35e/magic/`, and removed superseded legacy inventory/equipment UIs.
  - Eliminated remaining Rule 21 content-ID branches across quickcast, hotbar, spellbook, shapeshift, race hydration, and archetype resolution.
- [x] **Test Determinism & Quickcast Per-Domain Spontaneous Radio Group (`tests/helpers.ts`, `src/rulesets/dnd35e/combat/combat_exchange_phases.ts`, `src/rulesets/dnd35e/magic/spellbook_slots.ts`, `src/rulesets/dnd35e/ui/dnd35e_quickcast_{modifiers,model}.ts`, `src/rendering/ui/dnd35e_quickcast.ui.ts`)**:
  - Defaulted `buildGameState` to deterministic RNG seeding (`DEFAULT_TEST_RNG_SEED = 42` with `null` opt-out) and forwarded `forcedAttackRoll` into `resolveOnDropCleaveFollowup`.
  - Added `SpontaneousConversionFilter`, `resolveEligibleSpontaneousDomainIds`, individual `spontaneous:domain:<id>` Quickcast modifier toggles, radio-group exclusivity across all `spontaneous:*` chips, and prepared non-general slot preservation in Quickcast rows.

---

# 🚀 Phase 42: Character Creation Review & Identity Experience, SRD Goods & Services & Weight-Based Encumbrance

Upgrade the Character Creation Wizard into a full CRPG character forging experience with a dedicated final Review & Identity step, live pixel-art Sprite Picker (Suggested, Character Sheets, and Full Catalogue), Character Sheet portraits, complete SRD Goods & Services items composed via `baseItemId` inheritance, all 11 PHB/SRD Class Starting Kits, Custom Loadout shopping with class starting gold, automated starting-kit referential validation, and follow-up live weight-based encumbrance enforcement.

## 🟢 Milestone 149: Character Creation Review & Identity Step, Sprite Picker, Portrait Integration, 11 Class Kits & Custom Loadout Shop (Completed)

- [x] **Phase 1 — Tier 1 Console Sprite Atlas Thumbnails, Declarative Catalog & Character Sheet Portrait**:
  - Add optional `isCharacterSpriteSheet` to `SpriteSheetSourceSchema` (`src/types/campaign/meta.ts`), stamp `dcss` (`actors`) and `32rogues` (`rogues`), and add `collectCatalogSpriteEntries` & `suggestCharacterSprites` (`src/utils/sprite_pack.ts`).
  - Cache active atlas snapshot + `renderSpriteToDataUrl` (`src/rendering/sprite_atlas.ts`, `src/rendering/display.ts`).
  - Add pure `spriteId` / `glyph` / `glyphColor` fields to `UICharacterSheetModel` (`src/types/ui_adapter.types.ts`, `dnd35e_ui_char_sheet.ts`) and render crisp pixel-art character portraits inside `.crpg-character-portrait` (`src/rendering/ui/console_dossier.ui.ts`, `src/styles/console_prototype.css`).
- [x] **Phase 2 — Tier 3 SRD Goods & Services Compendium (`baseItemId` Root/Downstream Composition), Class Starting Wealth & Capacity `30`**:
  - Add `startingGoldDice`, `averageStartingGoldGp`, and `defaultStartingPackageId` to `DnD35ClassDefinitionSchema` and `public/data/rulesets/dnd35e/classes/*.json` (11 PC + 5 NPC classes).
  - Author 81 modular SRD Adventuring Gear, Light Sources, Ammunition, Class Tools/Skill Kits, Alchemical Substances, and Starter Clothing Outfits in `public/data/rulesets/dnd35e/items/*.json` using Root -> Downstream `baseItemId` composition, register all IDs in `ITEM_IDS`, align `dnd35e-crypt/items.json` `backpack`, and raise default slot capacity to `30` (`entities.json`, `ecs_spawner_equipment.ts`).
- [x] **Phase 3 — Tier 2 Builder: 11 SRD Class Packages, Custom Kit Shop Math, Validator Guards & Pure Hydration**:
  - Expand `starting_packages.ts` with all 11 PHB/SRD Class Starting Packages + 4 legacy kits (using canonical SRD items) and pure starting-wealth, cost, encumbrance-weight, and kit-customization helpers.
  - Add automated starting-package & class `defaultStartingPackageId` validation in `checkDnD35eRuleset` (`src/rulesets/dnd35e/dnd35e_validator.ts`), and switch `dnd35e_ui_adapter.ts` `maxWeightLbs` to `computeEncumbranceState(...).heavyMaxLb`.
  - Extend `CharacterCreationDraft`, `sanitizeDraftOnRaceOrClassChange`, `validateCharacterCreationStep`, and `applyCharacterCreationToPlayer` to support custom loadouts, free starter outfits, `characterTitle`, `mannerisms`, `glyphColor`, and `spriteId` while remaining 100% pure/immutable for live Summary previews.
- [x] **Phase 4 — Character Creation Wizard UI Overhaul (`dnd35e_char_builder_{equipment,summary}.ui.ts`, `dnd35e_char_builder.ui.ts`)**:
  - Upgrade Equipment step into a dedicated Preset Kit Inspector + Custom Gear Shop (class starting gold average/roll, Free Starter Outfit selector, category tabs, affordable filter, live `computeEncumbranceState` load meter).
  - Remove top-bar `Name:` input and add the final **`Review & Identity`** (`'summary'`) step featuring Name + Randomize, Title/Epithet, ASCII Glyph Color swatches, Character Traits/Mannerisms, Suggested/Characters/Full-Catalogue Sprite Picker, and authoritative live Character Summary (`applyCharacterCreationToPlayer` -> `projectCharacterSheetData`).
- [x] **Phase 5 — Tests, SSOT Sync & 8-Stage Verification**:
  - Add regression coverage in `tests/dnd35e_classes_builder.test.ts` (and `tests/console_ui_architecture.test.ts` encumbrance expectation), sync `docs/ssot/ssot_{console,dnd35e}.json` via `bun scripts/map-codebase.ts`, and pass all 8 stages of `./verify.sh`.

## 🟢 Milestone 150: Live Symmetric Weight-Based Encumbrance Enforcement & DAG Inventory Cache Invalidation (Complete)

- [x] **Canonical Carried Weight & SRD STR > 20 / Quadruped Scaling (`tactical_doctrine.ts`, `dnd35e_ui_adapter.ts`)**: Added `computeActorCarriedWeightLbs(state, entityId)` deduplicating equipped + inventory items (including `baseItemId` inheritance and excluding up to 1 `starter_outfit` per SRD) and extended `computeEncumbranceState` for STR > 20 (`×4` per `+10` STR) and quadruped carry multipliers.
- [x] **Horizon 3 `armor:*` & `load:*` Tag Projection Ordering (`semantic_tags_context.ts`, `semantic_tags.ts`, `barbarian.json`, `druid.json`, `monk.json`)**: Replaced the hardcoded `loadCategory: 'light'` with live computed load tiers (`'light' | 'medium' | 'heavy' | 'overloaded'`) and emitted `armor:*` and `load:*` tags prior to class-feature `activationCondition` checks so Barbarian *Fast Movement*, Druid, and Monk features respond dynamically for all actors.
- [x] **DAG Enforcement & Inventory Cache Invalidation (`dnd35e_dag_adapter.ts`, `dnd35e_turn_budget.ts`, `tests/dnd35e_encumbrance.test.ts`)**: Enforced SRD non-stacking worst-of-armor-or-load Max Dex Bonus and ACP, overloaded `5 ft` tactical speed, effective-STR load re-evaluation (*Ray of Enfeeblement*), and `inventoryRef` / `inventoryItemRefs` DAG cache invalidation on pickup/drop.

## 🟢 Milestone 151: Unified 6-Second Round Clock across TB & RTwP (Complete)

- [x] **6-Second Real-Time Round Baseline (`src/constants/scheduler.constants.ts`, `src/core/scheduler.ts`, `src/rendering/ui/hud_alerts.ui.ts`)**: Aligned `DND_ROUND_DURATION_MS = 6000` (`RTWP_MS_PER_100_DURATION = 6000` at `1×` speed = 1 full 6-second D&D round = `100` scheduler energy units, `HALF_ROUND_ENERGY_COST = 50`) and fixed `getActorRemainingScheduleTime` to return `ROT.EventQueue`'s relative remaining delta directly.
- [x] **Unified Action Budget across TB & RTwP (`src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts`, `src/core/game-loop.ts`, `src/systems/lifecycle.system.ts`)**: Activated `DnD35ActionBudget` across both modes with zero-drift cumulative Move energy scaling modulated per actor's live `tacticalSpeedFt`, 100-energy gated `runActorTurnStart` (`rtwpRoundEnergyElapsed`), and lossless mid-round TB ↔ RTwP mode toggling.
- [x] **RTwP 6-Second Round Cadence Parity & Regression Tests (`tests/unified_round_clock.test.ts`)**: Verified 6-second round duration, proportional `3.0s` Move + `3.0s` Standard actions, per-actor *Haste* / Difficult Terrain / Heavy Armor speed scaling, single-per-round status ticks, and mid-round mode switching.

## 🟢 Milestone 152: Centralized Tier 1 Spatial Displacement Kernel & Explicit Triggered Charge Action (Complete)

- [x] **Three-Tier Passability Evaluator (`src/systems/movement_displacement.ts`, `src/types/campaign/world.ts`)**: Upgraded binary `canTraverseTile` to `evaluateTileTraversal(tileDef, movementModes, state, x, y)` returning `{ passability: 'unimpeded' | 'difficult' | 'hazardous' | 'solid_obstacle', moveCostMultiplier, triggersSolidCollision, blocksCharge, hazardKind? }` driven declaratively by tile metadata and world-owned `CrossingComponent` spans (Rule 21), shared across player movement, forced displacement, teleports, and AI/companion A* pathfinding (`follow.behavior.ts`, `companions.ts`).
- [x] **Single Atomic Displacement Pipeline (`displaceEntityStep`, `displaceEntityAlongVector`, `lifecycle.system.ts`, `ruleset.types.ts`)**: Consolidated `voluntary_walk`, `charge_step`, `forced_push`, `forced_pull`, `teleport`, and `swap` through one Tier 1 Console kernel supporting both anchor translations and same-anchor footprint squeeze/rotation (`anchorMoved: boolean`), syncing `spatialIndex` & `fovNeedsUpdate`, triggering traps/anchored fields/`TileEntered`, and passing `DisplacementContext` (with `interaction?: InteractionChain`) into `runActorMovementStep` / `onActorMovementStep`.
- [x] **Migrate Fragmented Callers (`movement.system.ts`, `bull_rush_resolver.ts`, `immediate_reactions.ts`)**: Routed Friendly Swap, Bull Rush (`forced_push` -> Dungeon Crasher only on `stopReason === 'solid_obstacle'`, safe ledge stop on follow-up), and footprint-consistent transactional Abrupt Jaunt (`teleport`) through the centralized kernel.
- [x] **Explicit Triggered Charge Action (`charge_resolver.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_ruleset.ts`, `dnd35e_turn_budget.ts`, `dnd35e_ui_hotbar.ts`, AI behaviors)**: Removed passive `distanceMovedFt >= 10` Charge detection; added an explicit targeted **Charge** action validating declarative `blocks_charge` condition overrides (`dagResult.canCharge`), multi-mode charge speed (`land`/`fly`), and reach weapon geometry (`reachFt`, `strikesAdjacent`), applying `'charging'` (`-2` AC) prior to movement steps so AoOs observe the penalty, recording actual `distanceMovedThisRoundFt`, and resolving a single charge strike unless `trait:pounce` is active.

## 🟢 Milestone 153: Per-Area Rest Pressure ("Doom Clock"), Bulk Scheme Progression, Camp Watch Ambushes & Logistics (Complete)

- [x] **Tier 1 Per-Area Rest Pressure Config (`src/types/campaign/{world,meta}.ts`, `world_clock.system.ts`, `map_wake_respawn.ts`)**: Added `RestPressureConfigSchema` (`safeRest`, `ambushChancePerWatch`, `watchDurationHours`, `schemeTickMultiplier`, `respawnRateMultiplier`, `alarmDecayTurns`) as campaign defaults in `rules.json` with partial per-area overrides via `RestPressureOverrideSchema` on `AreaDefinition.restPressure` and respawn timer scaling (`computeEffectiveRespawnTimerTurns`).
- [x] **Bulk Scheme Progression, Shared Local Elapsed-Time Tick & Watch-Shift Ambushes (`world_time_skip.ts`, `rest.system.ts`, `rest_recovery.ts`)**: Wired `processSchemeTurn` into `stepBulkMacroCadence` scaled by `schemeTickMultiplier` and wired shared local elapsed-time resolvers (`advanceActorStatusEffectsByTurns`, `advanceActorBreathByTurns`, `advanceActorLightEmittersByTurns`, `advanceCrossingsByTurns`, `advanceAIAlertnessDecayByTurns`, `advanceFieldsByTurns`) into `advanceWorldTimeBulk`; implemented watch-chunked bulk rest (`executeWatchChunkedBulkRest`, `executeWatchChunkedBulkRestAsync`) evaluating camp gear (`bedroll`/`winter_blanket`/`tent` + active `'campfire'` field or illuminated `LightEmitterComponent`), spawning camp patrol ambushes, and running opposed Watch checks vs. ambush DC.
- [x] **Quick-Draw Belts, Two-Stage Poison, `healers_kit` & Captive `manacles` (`dnd35e_turn_budget.ts`, `status-effect.system.ts`, `apply.system.ts`, `dungeon_skill_verbs.ts`)**: Granted 1 free `IntentType.EquipItem` per round for items `<= 3 lbs` when wearing a `'quick_draw_container'` (`bandoleer` / `potion_belt`); wired 10-round secondary poison saves (`resolveStatusSecondaryStage` projecting declarative `StatusEffectDefinition.saveModifiers` like `antitoxin`'s `+5` alchemical Fort bonus vs. `effect:poison` through the Stat DAG); wired `healers_kit` (`'medical_kit'`) `+2` circumstance modifier, `2×` Long-Term Care rest recovery, DC 15 `limping` cure & pending secondary poison neutralization; and bound helpless/sleeping captives with `manacles` (DC 30/26) or `masterwork_manacles` (DC 35/28) using declarative `bound.json` (`attemptEscapeOrBreakRestraints`).

## 🟢 Milestone 154: Symmetric Terrain Traversal (Water, Gaps/Pits, World-Owned Crossings), Field Transmutations & `dip` (`CoatingComponent`) Hazards (Complete)

- [x] **World-Owned Crossing Entities, `BreathComponent` & Multi-Hop `InteractionChain` (Tier 1 Console)**: Added declarative crossing entities/surfaces (`bridge`, `rope_line`, `ladder_span`, `frozen_surface`) via `CrossingComponent` (`src/systems/crossing.system.ts`) integrated into `evaluateTileTraversal` and `canTraverseTile`, generic `BreathComponent` submersion countdowns (`src/systems/breath.system.ts`), and first-class multi-hop `InteractionChain` provenance (`src/types/interaction_provenance.types.ts`, `src/systems/interaction_provenance.system.ts`).
- [x] **Water Depth Tiers & Single Pit-Entry Fall Invariant (Tier 2 D&D 3.5e)**: Implemented `shallow_water`/`bog` (`2×` cost, `-2` Move Silently/Tumble via `getShallowWaterStealthAndTumblePenalty`, fire-extinguishing via `extinguishActorFireInWater`) vs. `deep_water` (`Swim` DC 10/15 with `2×` live M150 ACP, sinking & `2 × CON` breath turns via `resolveDeepWaterSwimCheck`), 1–2 tile gap `Jump` checks (`resolveGapJumpTraversal`), single pit-entry fall damage (`1d6/10ft` + `prone` on entry/collapse only, with turn-start pit occupancy attempting `resolvePitClimbTraversal`), and declarative `ItemCrossingRecipeSchema` rigging (`deployCrossingGearAtTile` consuming `ladder_10ft` or `grappling_hook` + `rope_hempen_50ft`/`rope_silk_50ft`).
- [x] **Transactional Field Transmutations, Weapon-Bound `dip` (`CoatingComponent`) & SRD Floor Hazards (`field.system.ts`, `apply.system.ts`, `floor_hazard_resolver.ts`)**: Committed declarative `FieldInteractionRule`s (`oil` + `fire` with orthogonal BFS chain ignition, `water` + `cold` -> frozen bridge/slip, `water` + `electricity` shock, `fire` + `water` -> steam `blocksSight`, `smokestick`) in a single transaction inside `spawnField`; wired declarative `ItemCoatingMetadataSchema` `dip` (`resolveDipWeaponCoating`) onto `ComponentType.Coating` consumed strictly when the coated `weaponEntityId` hits in `combat_exchange_pipeline.ts`; and added symmetric `caltrops` (targeting `dagResult.acBreakdown.footAC`, bypassed at half speed), `marbles`, and `grease`/`ice` (`+5` DC when charging/running).

## 🟢 Milestone 155: Acoustics (`emitSoundEvent` + AI Alertness), Dynamic `LightEmitterComponent` & Symmetric 6s-Cadence Stealth (Complete)

- [x] **Acoustic Sound Ripple System & Sleeping Listener Wake-Up (`src/systems/sound.system.ts`, AI behaviors)**: Flood-fill sound propagation attenuated by walls and closed doors (`soundAttenuation`); sleeping listeners suffer `-10` `SLEEPING_AWARENESS_PENALTY` on `Listen` and wake up (`removeStatusEffect('sleeping')`) on detection; AI tracks `lastHeardPos` + `alertnessState: 'unaware' | 'suspicious' | 'alerted'` and investigates noise (`tickAIAlertnessDecay`, `tryAcousticInvestigation`); player HUD receives directional sound cues from unseen noisy actors (`describeSoundDirection`).
- [x] **Dynamic Light Sources & `'ignite'` Verb Pipeline (`LightEmitterComponent`, `src/systems/light_emitter.system.ts`, `apply.system.ts`, `cover_senses.ts`)**: Radial & directional (`bullseye_lantern` cone via `isPointWithinEmitterCone`) light emitters with fuel drain (`processActorLightEmittersTick`), `'ignite'` verb projection/execution (`canIgniteLightEmitterItem`, `igniteLightEmitter` with `flint_and_steel`/`tindertwig`/`sunrod`), and `dip` oil refueling (`refuelLightEmitter`), carried symmetrically by players, companions, and NPC guards.
- [x] **Symmetric 6s-Cadence Stealth vs. Detection (`src/rulesets/dnd35e/spatial/stealth_resolver.ts`, `Hide`/`Move Silently` vs. `Spot`/`Listen`)**: Manual Stealth skill toggle (`skill:stealth`) defaulting to half-speed (no `-5` penalty) with a Fast Stealth toggle (`skill:fast_stealth`); opposed checks run on the M151 6-second round cadence plus immediate state-change re-checks; **instant break without auto-pause** (`breakActorStealth`); manual re-entry gated by unobserved/cover/concealment + 1-round cooldown; Darkvision, Low-Light Vision, Scent, Tremorsense, and `flour_pouch` counter-invisibility dust (`applyFlourPouchDust`, reducing concealment miss chance `50% -> 20%`).

## 🟢 Milestone 156: Baseline SRD Object/Durability Engine, Structural Doors, Spellbook Rarity, Auto Monster Lore, Corpse Ecology & Piety/Disguise (Complete)

- [x] **Baseline SRD Object/Durability Engine & Declarative Hydration (`StructuralComponent`, `durabilityConfig` in `rules.json`, `src/systems/durability.system.ts`, `src/rulesets/dnd35e/combat/object_durability_resolver.ts`, `ecs_spawner.ts`, `ecs_item_promoter.ts`)**: Hydrated `StructuralComponent` from `EntityStructuralConfigSchema` / `ItemStructuralConfigSchema`, routed structural melee & projectile attacks through `applySrdObjectAttackDamage` (Hardness & HP by material, Object AC `10 + size - 5 - 2`, Energy multipliers Acid/Sonic `1×`, Fire/Elec `1/2`, Cold `1/4`, Ranged `1/2`, crit/nonlethal immunity, magic `+1` = `+2` hardness / `+10` `effectiveMaxHp`, Adamantine hardness <= 20 bypass, Break DC with size mods & `-2` at `<=50%` `effectiveMaxHp`), and modeled `0 HP` as a **repairable `ruined` state** (`repairRuinedItem` restoring up to `effectiveMaxHp`).
- [x] **Structural Doors & Dungeon Engineering (`durability.system.ts`, `object_durability_resolver.ts`, `dungeon_skill_verbs.ts`)**: Wired `open`/`close`/`kick`/`lock` with `syncStructuralDoorState` (synchronizing tile walkability/transparency and entity glyph `'/'` vs `'+'`), door spiking/wedging (`spikeDoorWithWedge` consuming `iron_spike` + `'hammer_tool'`, `+2` Break DC per spike), `pole_10ft` range-2 trap probing (`probeTrapWithReachTool`), and `crowbar`/`portable_ram` break bonuses (`+2`) symmetrically for all actors.
- [x] **Spellbook Rarity Tags, Bulk-Clock Transcription, Class-List Wand Activation & Auto `Knowledge` Monster Lore (`src/rulesets/dnd35e/magic/spellbook_loot.ts`, `src/rulesets/dnd35e/skills/monster_lore_tracker.ts`, `skill_verbs.ts`)**: Supported `rarity:common|uncommon|rare|forbidden` on spells; gated `spawnArcaneCasterSpellbookLoot` and `transcribeSpellFromBook` on arcane spellbook-scribing class tracks + class spell list validation while routing transcription hours through `advanceWorldTimeBulk`; auto-triggered `evaluateAndRecordMonsterLore` at player turn start (`onDnD35eActorTurnStart`) for visible monsters in `state.cachedFov` and on inspect; and checked `zappable.spellId` against class spell lists in `validateDnD35eWandActivation` before falling back to `UMD DC 20`.
- [x] **Physical Corpse Economy, Piety & 5-Step Active Disguise Precedence (`src/systems/corpse.system.ts`, `src/systems/religion.system.ts`, `src/systems/disguise.system.ts`, `faction.ts`, `apply.system.ts`)**: Suppressed corpses for elemental/incorporeal creatures in `spawnCorpseForSlainEntity` and wired `'harvest'` (`harvestCorpseEntity` spawning concrete inventory yield items); wired `'pray'` (`prayAtAltarOrShrine` resolving `deity:<id>` tags without silent deity defaults); and wired `'apply'` on `disguise_kit` (`applyDisguiseFromTool`) with 5-step `getFactionRelation` precedence (`IdentityMaskComponent`).

---

# 🚀 Phase 43: Unified Preact UI Architecture, Semantic Theming, Full Keyboard Mapping & Gameplay UI Rewrite

Rebuild the entire Gameplay UI and Keyboard/Input stack onto **Preact (`preact` ~4KB gzipped)**, a single **3-Theme Semantic CSS Token (`--ui-*`)** contract (`parchment`, `retro-crt`, `obsidian-brass`), a priority-ordered **`InputScopeManager` + `CommandRegistry`** with automatic `TextInputGuard` (eliminating text-input hotkey hijacking), a contextual **`F1` Help Panel**, **`F6` Keyboard HUD Focus**, and Editor-ready shared primitives (keeping the ROT.js Canvas renderer pure Vanilla TS). See [docs/implementation_plan.md](./implementation_plan.md).

## 🟢 Milestone 157: UI Runtime Foundation, `.tsx` SSOT Parity & 3-Theme Semantic Token Engine (Complete)

- [x] **Preact + `.tsx` Toolchain & Guardrail Parity (`package.json`, `tsconfig.json`, `vite.config.ts`, `knip.json`, `.dependency-cruiser.cjs`, `scripts/{ssot_parity,map-codebase,check-file-length}.ts`)**: Install `preact` (and `happy-dom` + `preact-render-to-string` for component tests), enable `react-jsx` (`jsxImportSource: "preact"`), mount `<AppUiRoot />` cleanly beside `#game-canvas-wrapper`, and update SSOT/lint/dependency-cruiser rules for `.tsx` and `src/rendering/ui/cartridges/{classic,dnd35e}/`.
- [x] **Unified `--ui-*` Semantic & Editor-Density Token Layer (`src/styles/tokens.css`, `themes/{parchment,retro-crt,obsidian-brass}.css`, `a11y.css`, `primitives.css`)**: Consolidate all 4 disconnected color systems into `--ui-*` semantic tokens covering surfaces, ink, borders, focus rings, accents, status colors, elevation, z-layers, typography, and `[data-ui-density="compact"]` for Phase 44 Editor readiness.
- [x] **Single Theme Authority & Doc/Font Sync (`src/rendering/ui/core/console_theme.ts`, `index.html`, `docs/UI_UX_STANDARDS.md`)**: Resolve `effectiveTheme` strictly via `auto | parchment | retro-crt | obsidian-brass` on `document.documentElement.dataset.uiTheme`, retire dead `--console-*` inline property injection and forced cartridge overrides, and synchronize loaded fonts and `docs/UI_UX_STANDARDS.md`.

## 🟢 Milestone 158: Scoped `InputScopeManager`, `TextInputGuard`, Declarative `CommandRegistry` & Full Keymap Engine (Complete)

- [x] **Scoped Input Dispatcher & Automatic `TextInputGuard` (`src/core/input/input_scope_manager.ts`, `text_input_guard.ts`)**: Replace all scattered `window.addEventListener('keydown')` listeners with a single 8-tier priority dispatcher (`rebind_capture` -> `system_dialog` -> `help_overlay` -> `active_modal` -> `hud_focus` -> `targeting_inspect` -> `world_gameplay` -> `editor`) plus `isEditableEventTarget()` so typing in any `<input>`, `<textarea>`, `<select>`, or `[contenteditable]` never triggers gameplay or modal shortcuts unless explicitly flagged `allowInTextInput: true`.
- [x] **Declarative `CommandRegistry` & Multi-Slot Modifier `KeyChord`s (`src/core/input/command_registry.ts`, `src/core/settings.ts`, `src/types/input.types.ts`)**: Support modifier chords (`ctrl`, `shift`, `alt`, `meta`), `event.code` vs `event.key` normalization, multi-slot bindings per command, scoped conflict detection, cartridge-contributed command registration, and lossless migration of v1 `localStorage` & `public/data/campaigns/*/keybinds.json`.
- [x] **Browser-Safe `F*` Keys & Default Collision Fixes**: Intercept `F1` (Contextual Help), `F6` (HUD Focus), and `F2` (Editor Playtest) safely via `preventDefault()` while leaving `F5`/`F11`/`F12` unbound; fix `Shift+L` Ledger, `\` Fold HUD (reclaiming `Tab` for focus/target cycling), `Escape` Pause/Settings in gameplay, `Shift+ArrowUp/Down` Hotbar Banks, and Numpad `7/9/1/3` 8-way diagonals (with selectable Modern / Classic Vi-Keys presets).
- [x] **Input & Keymap Regression Suite (`tests/input_scope_and_keymap.test.ts`)**: Verify scope precedence, `TextInputGuard` isolation across all input types, modifier chords, `F1`/`F6` interception, scoped conflict detection, cartridge command rebinding, and v1->v2 migration.

## 🟢 Milestone 159: Editor-Ready Shared Primitive Kit, Live Focus Hooks, `ConsoleModalHost` & `DialogService` (Complete)

- [x] **`PresentationDomain`-Gated Preact Store (`src/rendering/ui/core/ui_store.ts`, `src/rendering/presenter.ts`)**: Bridge immutable `GameState` snapshots and transient UI slices into Preact strictly on dirty `PresentationDomain` updates so off-screen NPC turns incur zero DOM re-renders.
- [x] **Shared Accessible Primitive Kit (`src/rendering/ui/primitives/*`)**: Build `ModalShell`, `Panel`, `SplitPane`, `Toolbar`, `Accordion`, `TreeList`, `Tabs`, `ListBox`, `GridNav`, `Button`, `IconButton`, `Stepper`, `FormField`, `TextInput`, `NumberInput`, `Select`, `Checkbox`, `Chip`, `Badge`, `StatChip`, `Keycap` (live `CommandRegistry`-bound `<kbd>`), `TooltipHost`, and `ToastHost`.
- [x] **Live Focus Management, `ConsoleModalHost` & `DialogService` (`focus_hooks.ts`, `dialog_service.ts`, `DialogHost.tsx`, `ConsoleModalHost.tsx`)**: Implement dynamic `useFocusTrap` (live DOM query + previous-focus restoration, retiring stale `src/utils/a11y.ts`) and `useRovingFocus` (`vertical`/`horizontal`/`grid`), build the generic `ConsoleModalHost`, and replace `modal.ui.ts` + all gameplay `alert()`/`confirm()`/`prompt()` calls (`session_dom.ts`, `session_settings.ts`) with async `DialogService` + Preact tests (`tests/ui_primitives_focus.test.tsx`).

## 🟢 Milestone 160: Contextual `F1` Help Panel, Menus, Selection Flows & Full Keybind Matrix Settings Rewrite (Complete)

- [x] **Contextual & Cartridge-Aware `F1` Help Panel (`HelpModal.tsx`, `HelpReminderChip.tsx`)**: Build the global `[F1]` overlay with 3 tabs — **This Screen** (auto-scoped shortcuts & guidance for current `InputScope`/`UIMode`), **All Keybinds** (searchable live bindings), and **Ruleset Guide** (declarative `CartridgeUIDefinition.helpSections`) — plus a subtle persistent `[F1] Help` reminder chip in gameplay HUD and modal footers.
- [x] **Menus & Selection Screens Rewrite (`src/rendering/ui/menus/*`)**: Rewrite `MainMenu`, `RulesetSelectModal`, `CampaignSelectModal`, `GameOverModal`, and `LoadingOverlay` with 100% keyboard navigation (Arrows/`Enter`/`Escape`), list search/details, campaign install/uninstall via `DialogService`, and full 3-theme parity.
- [x] **Settings & Multi-Slot Keybind Matrix Rewrite (`SettingsModal.tsx`, `KeybindMatrix.tsx`)**: Rewrite Settings with searchable command categories, scope tags, multi-slot `KeyChord` capture & clearing, inline conflict warnings, Modern vs. Classic Vi-Keys presets, live 3-theme / UI scale / tileset / high-contrast / auto-pause controls, and Credits & Attributions.

## 🟢 Milestone 161: Tactical Floating HUD, `F6` Keyboard HUD Focus Mode & Context Verb Popover Rewrite (Complete)

- [x] **Tactical HUD Rewrite (`src/rendering/ui/hud/*`)**: Rewrite `HudRoot`, `VitalsCard` (removing duplicate raw HP write), `ChronosStrip` (TB/RTwP, `1x/2x/4x`, `45°`, `3D`, zoom, settings), `CommandDockCard` (live `<Keycap>`s, 2D/ASCII toggle), `TacticalScannerCard`, `ChronicleLogCard` (keyboard filter tabs & scrollable log), `AlertsStack`, and `BottomActionDock` (single `ui_store` `activeBank`, keyboard-operable stances & steppers, `Shift+Up/Down` bank cycling, action pips, End Turn).
- [x] **`F6` Keyboard HUD Focus & Context `VerbMenuPopover` (`HudFocusScope`, `VerbMenuPopover.tsx`)**: Wire `F6` region cycling across all HUD cards and controls (`Esc` returns immediately to map control), and rewrite `VerbMenuPopover` with Arrow + `1–9` + `Enter` + `Esc` keyboard selection.

## 🟢 Milestone 162: Console Master Dossier, Paperdoll/Stash, Trade & World Modals Rewrite (Complete)

- [x] **Master Dossier & Inventory Rewrite (`ConsoleDossierView.tsx`, `PaperDollWidget.tsx`, `CompactStashWidget.tsx`)**: Replace all `<div>` slots and `.innerHTML` fragments with semantic `<button>` grids, 2D `GridNav` arrow traversal, keyboard-triggered Item Inspect Card (`?`/`Alt+I`), Weapon Set `I–IV` shortcuts, category/sort controls, and full keyboard access beyond slot `#26`.
- [x] **Trade & World Narrative/Diagnostic Modals Rewrite (`TradeModal`, `DialogueModal`, `QuestsModal`, `FactionsModal`, `InvestigationModal`, `NemesisDossierModal`, `LedgerModal`, `DebugOverlay`)**: Deliver dual-pane keyboard Trade (Buy/Sell + Cartridge social haggle shortcuts), Arrow + `1–9` + `Enter` Dialogue, filterable Quests/Investigation/Factions/Nemesis/Ledger/Debug views with 100% 3-theme compliance.

## 🟢 Milestone 163: D&D 3.5e & Classic Cartridge Modals Rewrite (Sheet, Spellbook, Quickcast, Inspector) (Complete)

- [x] **Classic Cartridge UI Migration (`src/rendering/ui/cartridges/classic/classic_ui_registration.tsx`)**: Migrate Classic Dossier registration onto `ConsoleModalHost`, remove `#dnd35e-sheet-overlay` coupling and forced `retro-crt` override, and supply Classic commands + `helpSections`.
- [x] **D&D 3.5e Gameplay Modals Rewrite (`src/rendering/ui/cartridges/dnd35e/*`)**: Rewrite `DnD35eSheetModal`, `DnD35eSpellbookModal`, `DnD35eQuickcastOverlay`, `DnD35eInspector`, and `dnd35e_ui_registration.tsx` onto shared primitives, registering canonical Cartridge commands (`dnd35e:sheet`, `dnd35e:inventory`, `dnd35e:quickcast`, `dnd35e:spellbook`, `dnd35e:rest_8h`, `dnd35e:level_up`) and declarative D&D 3.5e `helpSections` with 100% keyboard navigation.

## 🟢 Milestone 164: D&D 3.5e Character Creation Wizard & Level-Up Advancement Rewrite (Complete)

- [x] **Character Creation Wizard Rewrite (`DnD35eCharBuilderModal.tsx`)**: Rewrite all builder steps (Race/Abilities point-buy steppers, Class/Domains/ACFs, Skills, Feats, Spells, Equipment Kits & Custom Gear Shop with search, Review & Identity with Name/Title/Traits/Glyph Color/Sprite Picker) onto shared Preact primitives with `TextInputGuard`-protected inputs and full keyboard traversal.
- [x] **Level-Up Advancement Rewrite (`DnD35eLevelUpModal.tsx`)**: Rewrite multiclass track selection, ability boost, skill rank allocation, feat/spell selection, and confirmation footer with complete keyboard and 3-theme support.

## 🟢 Milestone 165: Legacy Gameplay DOM/CSS Eviction, `index.html` Slimdown & Phase 43 Verification Sweep (Complete)

- [x] **Legacy Gameplay Eviction & `index.html` Slimdown**: Strip all 17 static `<div class="modal-overlay">` blocks and hardcoded inline styles from `index.html`, retire superseded imperative gameplay UI files and legacy stylesheets (`core.css`, `hud.css`, `modals.css`, `console_prototype.css`), and audit zero remaining gameplay `.innerHTML`, inline color hacks, or native dialogs.
- [x] **Docs, SSOT Parity & Verification Sweep**: Update `docs/UI_UX_STANDARDS.md`, `docs/ARCHITECTURE.md`, and 3-way SSOT registries (`bun scripts/map-codebase.ts`) and verify 0 errors across all 8 stages of `./verify.sh` (`bun test`, `tsc`, `eslint`, `depcruise`, `knip`, `vite build`, `run-validator.ts`).

## 🟢 Milestone 166: Post-Phase-43 Gameplay UI, Parchment Contrast, Adaptive Layouts & Reach-Gated Fuzzy Verb Menu Polish (Complete)

- [x] **Parchment Theme Naming, Dark Leather Keycap Contrast & D&D 3.5e Hover/Table Surfaces (`SettingsModal.tsx`, `tokens.css`, `parchment.css`, `primitives.css`, `dnd35e.css`)**: Rename `'Warm Tactical Parchment'` to **`'Parchment'`**, style `.ui-kbd` in Parchment as **Dark Leather with Cream Text** (`--ui-kbd-bg` / `--ui-kbd-ink`), and replace dark `--ui-bg-canvas` leaks on `.ui-dnd-list-row:hover`, `.ui-dnd-table-scroll`, and `.ui-dnd-quickcast-count` with semantic surface/hover tokens.
- [x] **Full-Height Selection Modals & Content-Adaptive Left Columns (`ModalShell.tsx`, `primitives.css`, `RulesetSelectModal.tsx`, `CampaignSelectModal.tsx`, `dnd35e.css`, `CharBuilderClassStep.tsx`, `DnD35eLevelUpClassStep.tsx`, `class_race_validator.ts`)**: Add `fullHeight` (`90vh`) support to `ModalShell` for `RulesetSelectModal` and `CampaignSelectModal`; make the left selection column in `SplitPane` and `.ui-dnd-wizard-stage` adapt to its content + comfortable bounds while giving the right detail column the remaining width (`1fr`); resolve raw class `featureDetails` IDs (`aura`, `cleric_domains`, `deity_domains`, `spontaneous_casting`, `turn_or_rebuke_undead`) to human-readable labels in `CharBuilderClassStep` and `DnD35eLevelUpClassStep`; and enforce `progression[].features` coverage in `class_race_validator.ts`.
- [x] **HUD Polish: Single-Row `End Turn`, Compact Chronicle Log Tabs, Unified `Pack [I]` Dock Command & Ruleset-Aware `"Inspect"` Card (`BottomActionDock.tsx`, `hud.css`, `CommandDockCard.tsx`, `dnd35e_ui_registration.tsx`, `TacticalScannerCard.tsx`, `inspect_tooltip.ts`, `ruleset.types.ts`, `dnd35e_ruleset.ts`)**: Keep `End Turn` on the same row as the hotbar slots; fit `All | Combat | Speech | World` inside the `280px` Chronicle Log card without horizontal overflow; consolidate D&D 3.5e's duplicate `Sheet (C)` / `Pack (I)` dock commands into a single `Pack [I]` button opening the unified Inventory & Character Sheet modal; rename `"Tactical Scanner"` to **`"Inspect"`**; and add `RulesetContract.projectInspectStats` so D&D 3.5e projects **HP, AC (Touch / Flat-Footed), BAB & Saves** while keeping `Patience`.
- [x] **`Look` (`[X]`) + `Enter` Reticle Targeting, Extensible Interaction Reach & Auto-Focused Fuzzy `VerbMenuPopover` (`gameplay_input.ts`, `apply.system.ts`, `reaction.system.ts`, `ruleset.types.ts`, `VerbMenuPopover.tsx`, `modal_input.ts`, `input_scope_manager.ts`)**: Route `action.verb_menu` (`Enter`/`m`) to the active `inspectMode` reticle tile; enforce physical/touch interaction reach (`resolveActorInteractionReachTiles` + `RulesetContract.resolveInteractionReachTiles` hook for reach tools like `pole_10ft` and spell/ability extensions like *Mage Hand*); filter `VerbMenuPopover` to valid verbs only; and render an auto-focused fuzzy search input with open option list navigable via `ArrowUp`/`ArrowDown`/mouse and `Enter`/`Escape`.

## 🟢 Milestone 167: D&D 3.5e Mechanics, Modifier Targets, Spell Effect Units & SRD Content Parity (Complete)

- [x] **Canonical StatModifier Target Wiring & Normalization (`dag_helpers.ts`, `ac_breakdown.ts`, `skill_synergies.ts`, `spell_cast_helpers.ts`, `turning_resolver.ts`, `public/data/rulesets/dnd35e/*.json`)**: Connect and normalize all orphaned modifier targets (`saves_all`, `save_reflex`, `save_fear`, `ac_deflection`, `ac_insight`, `skill_hide`, `skill_swim`, `caster_level_check_vs_sr`, `effective_turning_level`) across the D&D 3.5e DAG, AC breakdown, SR penetration, and Turn Undead resolvers.
- [x] **Spontaneous Slot `maxDaily === 0` Guard & Cure-Spell Condition Cleanup (`spell_cast_helpers.ts`, `spell_cast_effects.ts`, `conditions/*.json`)**: Fix `hasAvailableDnD35eSpellCapacity` so `maxDaily === 0` rejects spontaneous casting; prevent `case 'condition'` in `spell_cast_effects.ts` from pushing cure-only placeholder IDs (`"none"`, `"heal_restoration"`) onto `StatusEffectsComponent`; and author any missing referenced condition JSON definitions.
- [x] **Direct Spell Effect Unit Handlers & `spell_modifiers.ts` Pipeline Integration (`spell_cast_effects.ts`, `spell_cast_resolver.ts`, `spell_cast_units.ts`, `spell_modifiers.ts`)**: Implement direct handlers for `quicken_cast_grant`, `retaliation_rider`, and `form_overlay` in `spell_cast_effects.ts`, and wire `resolveEffectiveCasterLevel`, `resolveEffectiveSpellSaveDC`, and `buildSummonedCreatureModifiers` into the active spellcasting and summon pipelines.
- [x] **SRD Magic Item `effectId` Wiring, 39 Spell `effectUnits` Population & Legacy Monolith Cleanup (`public/data/rulesets/dnd35e/items/*.json`, `spells/*.json`, `races/*.json`, `loader.ts`)**: Wire `potion_of_cure_light_wounds`, `potion_of_bulls_strength`, `scroll_of_mage_armor`, `wand_of_magic_missile`, and `staff_of_fire` to their canonical D&D 3.5e spell effects; populate mechanical `effectUnits` / `effectBundle` for the 39 empty SRD spells; and split `races.json` into modular `races/*.json` while retiring stale root monoliths.

## 🟢 Milestone 168: Active Buffs, Debuffs & Spell Duration Lifecycle, Expiration, Dispel Sync & UI Observability (Complete)

- [x] **Tier 1 Console Duration & Status Lifecycle (`world_clock.constants.ts`, `duration.ts`, `world_clock.system.ts`, `rest.system.ts`, `actor_components.types.ts`, `ruleset.types.ts`, `status-effect.system.ts`, `world_time_skip.ts`)**: Extend `ActiveStatusEffect` with polarity/provenance/tooltip metadata (`displayName`, `summary`, `polarity`, `color`, `sourcePath`, `casterLevel`, `linkedConditionId`, `grantedTags`, `isPermanent`), replace static 6-second `ROUNDS_PER_*` Console constants with clock-parameterized `getTurnsPerMinute`/`Hour`/`Day` + `formatTurnDurationCompact`/`Verbose` and `RulesetContract.getDefaultWorldClockConfig()` (`campaign.rules.worldClock` -> ruleset -> neutral `'t'`/`'turn'` Console fallback, mirrored in `src/rulesets/dnd35e/world_clock.ts`), restrict `hasActivePerTurnLocalHazard` to per-turn ticks, fast-forward passive timers in $O(k)$ during bulk skips, and add `RulesetContract.onStatusEffectExpired` & `projectActiveEffects`.
- [x] **D&D 3.5e Spell Duration, Expiration, Dispel Sync & Stacking Parity (`spell_duration.ts`, `spell_cast_effects.ts`, `spell_cast_units.ts`, `spell_aura_resolver.ts`, `dnd35e_active_effects.ts`, `srd_registry.ts`, `dnd35e_dag_adapter.ts`, `attack_routine.ts`)**: Parse all 28 SRD duration formats (`round/level`, `min/level`, `10 min/level`, `hour/level`, dice/compound, concentration, permanent, Extend Spell `2×`), register timed/permanent buff/debuff/condition statuses, preserve same-cast modifiers in `appendTargetModifiers`, sync *Dispel Magic* CL & condition/status cleanup, propagate `weapon:magic` -> `'magic'` DR bypass, enforce weapon damage `'enhancement'` competition, and preserve DAG cache hits across countdown ticks.
- [x] **Polarity-Aware UI Observability (`DataDisplay.tsx`, `VitalsCard.tsx`, `hud_alerts.ui.ts`, `auto_pause_signals.ts`, `tactical_snapshot.ts`, `inspect_tooltip.ts`, `DnD35eSheetOverviewCol.tsx`, `dnd35e_ui_projection.ts`)**: Surface unified timed buffs, debuffs, conditions, form overlays, and spatial auras with monotonic (`Xd -> Xh -> Xm -> Xr` / `Perm`) badges, hover tooltips, and DAG stat breakdowns across HUD Vitals, Inspect, Canvas Pips, and Character Sheet while keeping friendly buffs out of warning `AlertsStack` and detrimental auto-pause.

---

# 🟢 Phase 44: Campaign Editor Rewrite on Shared Preact Primitives, Schema Auto-Discovery, Scoped Input & Unified Themes (Completed)

Rebuilt the Campaign Creator directly onto Phase 43's Preact Primitive Kit, `--ui-*` semantic theme tokens (`[data-ui-density="compact"]`), `InputScopeManager` (`EditorScope`), and `DialogService` — unifying category tabs, foreign-key reference pickers, and `"Where Used"` reverse-reference indexing directly from `CampaignDataSchema` so new campaign schemas require zero duplicate editor wiring.

## 🟢 Milestone 169: Schema-Driven Category Auto-Discovery, `<AppUiRoot />` Editor Shell, `EditorScope` Input, `DialogService` Migration & Validation Dock (Completed)

- [x] **Schema-Driven Category & Panel Auto-Discovery (`src/types/campaign.types.ts`, `src/constants/campaign.constants.ts`, `src/rendering/editor/editor_config.ts`)**: Derived `CampaignCategorySchemas` and `panelType` (`'dictionary'` for `ZodRecord`, `'singleton'` for `ZodObject`/`ZodArray`, `'custom'` only for bespoke visual overrides) automatically from `CampaignDataSchema.shape`; enforced compile-time exhaustive `Record<keyof CampaignData, CampaignCategoryMeta>` metadata with automatic group bucketing so all 36 top-level categories are authorable without manual sync lists.
- [x] **Preact Editor Workspace Shell & `<AppUiRoot />` Hosting (`src/rendering/ui/editor/{EditorShell,EditorToolbar,EditorActivityBar,EditorSidebar,EditorSplash,NewCampaignModal,ValidationDock}.tsx`, `AppUiRoot.tsx`, `presenter.ts`)**: Mounted `<EditorShell />` (`[data-ui-density="compact"]`) inside `#ui-root` (`<AppUiRoot />`) when `uiMode === UIMode.Editor`, built on Phase 43 primitives (`Toolbar`, `ModalShell`, `Tabs`, `ListBox`, drag-and-drop resizable sidebar, persistent collapsible `ValidationDock`), removed `#editor-layout` from `index.html`, and unified 3-theme (`Obsidian & Brass`, `Parchment`, `Retro CRT`) support via `src/styles/views/editor.css`.
- [x] **Editor Scope, Leak Fix & Dialog Migration (`input_scope_manager.ts`, `dialog_service.ts`, `campaign_editor.ts`)**: Wired `EditorInputHook` (`Ctrl+Z`/`Ctrl+Shift+Z`/`Ctrl+Y` guarded by `TextInputGuard`, `Ctrl+S`, `F2`, `F1` Editor help) with clean Preact unmount disposal, and replaced all editor `alert()`/`confirm()`/`prompt()` and legacy modal calls with `dialogService` + `toastService`.

## 🟢 Milestone 170: Declarative Preact Zod Form Engine (`ZodRecord` & `ZodDiscriminatedUnion`), Unified Schema Reference Resolver & Where-Used Inspector (Completed)

- [x] **Preact Recursive Zod Form Engine (`src/rendering/ui/editor/forms/{ZodFormRenderer,ZodFormContainers,ZodFormPrimitives,ZodRecordEditor,ZodUnionEditor}.tsx`, `zod_form_helpers.ts`)**: Rebuilt recursive Zod form generation onto Preact `FormField`/`Accordion`/`Select`/`TextInput`/`NumberInput`/`Checkbox` components with cursor preservation, `ZodDefault`-aware default instantiation, numeric array append indices (`/${arr.length}`), first-class **`ZodRecord` keyed-dictionary editors**, and **`ZodDiscriminatedUnion` / `ZodUnion` variant switchers**.
- [x] **Unified Schema Foreign-Key Resolver & Generic `"Where Used"` Indexer (`src/editor/reference_index.ts`, `src/rendering/ui/ui_utils.ts`, `src/rendering/ui/editor/WhereUsedDrawer.tsx`)**: Unified `resolveFieldReferenceKind` across `getReferenceOptions` and `buildReferenceIndex`, cleared all 3 `knip.json` `ignore` entries, and mounted interactive `<WhereUsedDrawer />` click-through path navigation (`editorStore.navigateToPath`).

## 🟢 Milestone 171: Multi-Z Visual & Graph Editor Workspaces (Multi-Z Area Painter, Streaming Sandbox, World Graph, Dialogue Tree, Faction Matrix, Trigger Composer) (Completed)

- [x] **Multi-Z (`zLevels`) Area Editor, Static Painter & World Graph (`src/rendering/ui/editor/views/{AreaEditor,AreaStaticPainter,AreaPlaytestMenu,WorldGraph}.tsx`, `bootstrap.ts`, `session_dom.ts`)**: Ported static tile/entity/item painter, generator preview, and `WorldGraph` onto Preact + `--ui-*` tokens with a **Multi-Z Slice Bar (`Z+0`, `+ Z Above`, `+ Z Below`, `Remove Z`)** editing `staticMap.zLevels`, Z-filtered `placedEntities[].z` painting, and 3D `(x, y, z)` context-menu playtest spawning.
- [x] **Dialogue Tree, Faction Matrix & Trigger Composer Preact Workspaces (`src/rendering/ui/editor/views/{DialogueEditor,DialogueSimulatorPanel,FactionMatrixEditor,TriggerComposer}.tsx`)**: Rebuilt `DialogueEditor` + `DialogueSimulatorPanel`, symmetric `FactionMatrixEditor`, and `TriggerComposer` onto Preact primitives, `ModalShell`, `dialogService`, and `--ui-*` semantic theme tokens.

## 🟢 Milestone 172: Simulation Tooling Rewrite & Legacy Imperative UI Eviction (Completed)

- [x] **Simulation & Fuzzer Panels Rewrite (`src/rendering/ui/editor/labs/{SimulationLab,AiArena,DirectorSandbox,KnowledgeSimulator,NarrativeFuzzer,BalanceLab}.tsx`, `director_telemetry_view.ts`)**: Ported all 5 Campaign Editor simulation labs behind shared `<Tabs />` onto Preact primitives and `--ui-*` semantic tokens while slimming `director_telemetry_view.ts` to pure telemetry helpers.
- [x] **Legacy Imperative Editor & Modal Eviction & Final Verification Sweep (`tests/phase44_preact_editor.test.tsx`)**: Deleted all 29 legacy imperative `.ts` editor/form/modal modules and `src/styles/editor.css`, removed `#editor-layout`, emptied `knip.json` `ignore`, synchronized `docs/ssot/ssot_console.json`, `docs/SSOT_CONSOLE.md`, `docs/ARCHITECTURE.md`, and `docs/DECISIONS.md`, and verified all 8 stages of `./verify.sh` pass with 0 errors.

---

# 🟢 Phase 45: High-Throughput ECS Hot-Path & Chunked `TypedArray` SoA Ground Plane (Completed)

Upgrade the Tier 1 Core Console substrate to sustain Dwarf Fortress / RimWorld simulation density at 60 FPS without breaking 100% compatibility with existing 2D dungeon campaigns, `RulesetContract`, or D&D 3.5e rules. Replaces full-map index rebuilds and repeated intermediate `Map` cloning with incremental $O(1)$ spatial patching, batched tick transactions, flyweight `TypedArray` SoA world chunks, async Worker streaming, and delta-only IndexedDB chunk storage.

## 🟢 Milestone 173: Incremental $O(1)$ `spatialIndex` & Batched Per-Tick ECS Transactions (Completed)

- [x] **Incremental Footprint-Scoped `spatialIndex` Patching (`src/core/ecs/ecs_core.ts`, `ecs_lifecycle.ts`, `map.system.ts`)**: Introduced `patchSpatialIndexForEntity` and `patchSpatialIndexInPlace` to add/remove only an entity's old vs. new footprint keys in $O(k)$ rather than running full-floor $O(N)$ `updateSpatialIndex` rebuilds on every `Position` write, `removeEntity`, or `moveToLimbo`, keeping `updateSpatialIndex` for full save rehydration and transitions.
- [x] **Batched Per-Tick ECS Transactions (`src/core/ecs/ecs_batch.ts`, `ecs.ts`)**: Added opt-in `withEcsBatch` / `withEcsBatchState` transaction helpers eliminating redundant intermediate `new Map(state.components)` allocations across `spawnEntity`, `generateAndPopulateAreaFloor`, friendly swaps, and chunk sleep/wake while preserving untouched entity component reference identity (`PresentationEventQueue` / `campaignEntityDagCache`) and post-commit immutability (`deepFreezeGameState`).
- [x] **ECS Hot-Path & Immutability Verification (`tests/m173_ecs_spatial_batch.test.ts`)**: Verified identical `spatialIndex` outputs vs. full rebuild across 1x1, multi-tile, and limbo moves, batched reference-equality invariants, and 2,000-entity spawn/move throughput.

## 🟢 Milestone 174: Chunked `TypedArray` SoA World Grid (`WorldChunk`), Flyweight Palettes & `MapAccessor` Compatibility Facade (Completed)

- [x] **Flyweight Tile Palette & `WorldChunk` SoA Buffers (`src/types/world-chunk.types.ts`, `src/constants/world_chunk.constants.ts`, `src/map/{world_chunk,tile_palette}.ts`)**: Built deterministic flyweight `TilePaletteRegistry` indexing `campaign.tiles` (`0 = void/unloaded`, `1..N = tileId`) and `WorldChunk` (configurable via `streamingConfig.chunkSize`, `DEFAULT_CHUNK_SIZE = 16`, SoA `TypedArray` layers: `tileType: Uint16Array`, `materialId: Uint16Array`, `fluid: Uint8Array`, `temperature: Int16Array`, `flags: Uint8Array`, `regionId: Uint16Array`, plus `dirtyFlags` bitmask and `lastSimulatedTurn`).
- [x] **Coordinate-Safe World Indexing & `MapAccessor` Facade (`src/utils/grid.ts`, `src/map/map_accessor.ts`)**: Added signed 26-bit world coordinate packing (`packWorldCoord` / `unpackWorldCoord`) and chunk coordinate math replacing bounded `y * width + x` lookups in `cachedFov`, `fov.ts`, and render/system lookups, exposed via unified `MapAccessor` bridging finite `GameMap.tiles` and `ChunkedWorldGrid`.
- [x] **Full `.map.tiles` Consumer Migration (`src/{core,map,systems,rulesets,rendering,ai,actions,editor}/**`)**: Migrated all `.map.tiles` and `cachedFov` call sites (movement, displacement, FOV, viewport/tactical snapshots, inspect tooltips, D&D 3.5e spatial/spell resolvers, sound, light, rest) onto `MapAccessor` with zero regressions (`tests/m174_world_chunk_accessor.test.ts`).

## 🟢 Milestone 175: Seamless Overworld Chunk Streaming, Async Worker Prefetching & Delta-Only IndexedDB Persistence (Completed)

- [x] **Declarative `streaming_overworld` Generator & Ring 0/1 Windowing (`src/types/campaign/world.ts`, `src/map/chunk_generator.ts`, `src/systems/map/chunk_streaming.ts`)**: Added declarative `streamingConfig` (configurable `chunkSize`, `activeRadiusChunks`, `prefetchRadiusChunks`, `evictRadiusChunks`, `worldSeed`, `biomePalette`) to `AreaDefinitionSchema` and deterministically streamed ground-plane chunks around the active anchor (`Ring 0` loaded window + recursive entity pack/wake on chunk eviction).
- [x] **Pooled Async Chunk Worker & Delta-Only IndexedDB Storage (`src/worker/map.worker.ts`, `worker_bridge.ts`, `src/core/chunk_store.ts`, `src/core/save.ts`)**: Added batched pooled worker generation (`generate_chunk_batch`) transferring zero-copy `ArrayBuffer` responses (with main-thread fallback) and persisted **only** mutated (`CHUNK_DIRTY_PERSIST`) chunks as compact binary buffers in IndexedDB `WORLD_CHUNKS_STORE` (or headless memory fallback) while keeping `localStorage` `SerializedGameState` slim.
- [x] **Default Campaign Streaming Overworld Showcase & Phase 45 Sweep (`public/data/campaigns/default/*`, `tests/m175_chunk_streaming.test.ts`)**: Connected `endless_frontier` (`streaming_overworld`) to `outer_crossroads` in `default`, synced `ai-prompt-kit` and SSOT registries, verified delta-only persistence and configurable `16×16`/`32×32` streaming round-trips, and passed all 8 `./verify.sh` stages.

---

# 🟢 Phase 46: True Multi-Z Voxel Space, 3D Vision, HPA\* Pathfinding & Z-Aware Cartridges (Completed)

Evolve the chunked ground plane into a true multi-Z voxel world (`(x, y, z)`) with vertical line of sight, multi-floor peeking, hierarchical 3D pathfinding, and cartridge-agnostic Z-level mechanics.

## 🟢 Milestone 176: 3D Coordinates (`PositionComponent.z`), Multi-Z Chunks, Ramps/Stairs & Gravity/Falling (Completed)

- [x] **3D ECS Position & Voxel Chunk Indexing (`src/types/components/world_components.types.ts`, `src/core/ecs/ecs_core.ts`, `src/map/world_chunk.ts`)**: Added optional `z: number` (default `0` for 100% 2D compatibility) to `PositionComponent` and uniform `spatialIndex` (`"x,y,z"`), extended chunks to `(cx, cy, cz)` vertical slices via signed 3D packing (`packWorldCoord3D`), and added `open_air` / `ramp` / `stair` / `climbable` traversal traits + static `zLevels` validation.
- [x] **Vertical Movement, Gravity & Falling System (`src/systems/movement_displacement.ts`, `src/systems/gravity.system.ts`)**: Resolved up/down ramps and stairs (`<`/`>`) seamlessly during normal movement, added unsupported fall detection (`resolveGravityForEntity`) with ruleset delegation and Console fallback, and preserved deterministic multi-tile 3D footprints (`watchtower_overlook` + vertical `endless_frontier` showcased in `default`).

## 🟢 Milestone 177: Multi-Z Viewport Peeking, 3D Line-of-Sight & Vertical Lighting Propagation (Completed)

- [x] **3D Shadowcasting & Vertical Light Attenuation (`src/map/fov_3d.ts`, `src/systems/light_emitter.system.ts`)**: Extended FOV (`computeFOV3D`, `has3DLineOfSight`) and mobile light emitters (`evaluateDynamicLightAtTile`) across vertical openings (ceilings, hatches, parapets, chasms, towers) while keeping horizontal 2D maps $O(r^2)$ fast.
- [x] **Multi-Z Canvas Renderer & Peeking (`src/rendering/viewport_snapshot.ts`, `src/rendering/renderer.ts`, `src/rendering/ui/hud/ChronosStrip.tsx`)**: Rendered depth-dimmed lower Z-levels beneath `open_air` chasm/balcony tiles (`Z-1`, `Z-2`, `Z-3` atmospheric depth tinting) plus `AdjustCameraZIntent` (`PageUp`/`[` / `PageDown`/`]` / `Home`) Z-slice camera peeking controls.

## 🟢 Milestone 178: Hierarchical 3D Region Pathfinding (`RegionGrid` / HPA\*) & Shared Dijkstra Flow Fields (Completed)

- [x] **Chunk Connectivity `RegionGrid` & HPA\* Portal Graph (`src/map/region_graph.ts`, `src/ai/pathfinding_hpa.ts`)**: Partitioned walkable contiguous pockets into per-chunk `regionId`s (`Uint16Array`) linked by horizontal boundary and vertical `stairs`/`ramp`/`ladder` portal edges, providing $O(1)$ disconnected-target detection and fast cross-Z 3D routing.
- [x] **Shared Multi-Agent Dijkstra Flow Fields (`src/ai/flow_field.ts`)**: Computed LRU-cached shared target/goal 3D distance fields sampled by AI agents (`follow`, `hunt`, `flee`) in $O(1)$ per step with automatic `CHUNK_DIRTY_REGION` invalidation when structural doors or terrain change.

## 🟢 Milestone 179: Z-Aware `RulesetContract` Hooks & D&D 3.5e 3D Mechanics (Completed)

- [x] **Ruleset 3D Combat & Movement Hooks (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/**`)**: Added optional 3D distance, elevation advantage, cover, and fall-mitigation hooks to `RulesetContract`, wiring D&D 3.5e 3D spell radii (`computeAoEAffectedSquares3D`), *Fly*/*Feather Fall* DAG overrides, *Climb* wall scaling, high-ground `+1` melee bonus, and `1d6` per 10 ft falling damage.

---

# 🟢 Phase 47: Active-Chunk Cellular Physics, Terrain Sculpting & RimWorld/DF Agent Substrate (Completed)

Turn loaded chunks into a dynamic Dwarf Fortress / RimWorld simulation: dirty-flagged cellular fluids and heat, digging and structural support, agent psychology/moods, and designation-driven autonomous labor.

## 🟢 Milestone 180: Dirty-Bitset Cellular Physics & Analytical Sleep Catch-Up (Complete)

- [x] **Dirty-Chunk Cellular Fluids & Temperature Diffusion (`src/systems/physics/fluid_physics.ts`, `temperature_physics.ts`)**: Simulate liquid depth `1/7..7/7` (water/magma/oil) with vertical spillover, hydrostatic flow, obsidian/steam phase transitions, and ambient heat diffusion **only** across chunks holding active `dirtyFlags` bits (auto-sleeping settled chunks at zero CPU cost).
- [x] **Analytical Chunk Sleep Catch-Up (`src/systems/physics/chunk_catchup.ts`)**: Track `lastSimulatedTurn` per chunk and compute closed-form catch-up on wake (fire burnout, equilibrium fluid drainage, temperature normalization, crop/growth progression, spoilage) without per-turn ticking while dormant.

## 🟢 Milestone 181: Dynamic Terrain Sculpting, Construction & Structural Support (Complete)

- [x] **Mining, Channeling, Smoothing & Building (`src/systems/construction.system.ts`, `src/map/structural_support.ts`)**: Support runtime terrain voxel mutation (`tileType` + `materialId` updates flagging `dirtyFlags`), item/boulder drops from mined rock, floor/wall/bridge construction consuming materials, and connected-support cave-in checks.
- [x] **Cartridge Spell & Ability Terrain Hooks (`src/rulesets/dnd35e/**`)**: Integrate D&D 3.5e earth/stone sculpting spells (*Passwall*, *Stone Shape*, *Transmute Rock to Mud*) and *Create Water* directly with live voxel terrain and fluid layers.

## 🟢 Milestone 182: Universal Needs, Thoughts, Mood & Stress Engine (Complete)

- [x] **Needs & Thought Memory Pipeline (`src/systems/psychology/needs.system.ts`, `thoughts.system.ts`)**: Extend Tier 1 `PersonalityComponent`, `HungerComponent`, and `MemoryComponent` with configurable needs (rest, nourishment, shelter, comfort, social, safety) and decaying/stacking situational thoughts driving mood thresholds, inspiration, and mental breaks across both Adventure Mode NPCs and Fortress colonists.

## 🟢 Milestone 183: Designation Layer, Job-Reservation Blackboard, Stockpiles, Hauling AI & Workshop Crafting DAGs (Complete)

- [x] **Spatial Designations, Stockpiles & Atomic Job Reservations (`src/systems/labor/designation.system.ts`, `job_blackboard.ts`, `stockpile.system.ts`)**: Add player/AI designation overlays (mine, chop, haul, build, harvest), typed item-filter stockpile zones, and conflict-free atomic job/item/tool reservation tokens.
- [x] **Autonomous Hauling, Work Orders & Workshop Crafting DAG (`src/ai/labor.behavior.ts`, `src/systems/labor/workshop.system.ts`)**: Implement priority-based labor utility scoring and multi-step recipe/bill queues inside the shared `ActionIntent` pipeline so both autonomous villages and player-controlled strongholds run deterministically in RTwP or Turn-Based mode.

---

# 🟢 Phase 48: Ring 2 Parallel Macro-World Simulation & Offline Legends Worldgen (Completed)

Add Dwarf Fortress's continent-wide living history layer: an offline multi-century Worldgen / Legends generator plus a background Ring 2 Web Worker advancing factions, armies, caravans, weather, and rumors seamlessly alongside local gameplay.

## 🟢 Milestone 184: Dedicated Ring 2 Macro-World Simulation Worker (Complete)

- [x] **Macro-World Worker & Deterministic Turn-Boundary Sync (`src/worker/world_sim.worker.ts`, `src/systems/macro/macro_world.system.ts`, `macro_world_sync.ts`)**: Offloaded continent-scale simulation (settlement economies, caravan routes, faction troop movements, off-screen scheme/rumor propagation, and seasonal weather fronts modulating outdoor ambient temperatures) to a persistent Web Worker (`world_sim.worker.ts`) using an isolated deterministic PRNG (`createMacroRng`) emitting ordered site-mutation delta batches synced cleanly at world-clock turn boundaries and bulk time skips.

## 🟢 Milestone 185: Offline Multi-Century Legends Worldgen Worker (Complete)

- [x] **Pre-Play Historical Simulator (`src/worker/legends_worldgen.worker.ts`, `src/map/worldgen_continent.ts`, `src/systems/macro/legends_simulator.ts`)**: Generated continental heightmaps/biomes/rivers/roads/civilizations and simulated `N` years/centuries off-thread with live `LoadingOverlay` progress to forge Eras, dynasties, living & slain figures, forged artifacts, ruins, and historical grudges seeded onto Turn 1 via `seedGameStateFromLegends`.

## 🟢 Milestone 186: Site Materialization on Chunk Wake, Legends Browser UI & Systemic Substrate Verification Sweep (Complete)

- [x] **Macro-Delta Site Materialization & Legends Modal (`src/systems/map/site_materializer.ts`, `src/rendering/ui/modals/LegendsModal.tsx`)**: Materialized Ring 2 world mutations idempotently into Ring 0 streaming chunks and `macroSiteId`-bound finite areas (intact towns, smoldering burnt sites with embers/smoke/scarred traumatized survivors, ancient tombs with custom-named artifacts, and passing caravans with stocked `ShopComponent`s + rumors); built accessible 5-tab Preact `<LegendsModal />` (`UIMode.Legends`, `Shift+H`, Command Dock, Ledger/Dossier cross-links); and verified full 8-stage `./verify.sh` + SSOT parity sweep.

---

# 🟢 Phase 49: Daggerfall-Style 3D Multi-Z Dungeon Automap, Campaign Editor 3D Atlas & Standalone Interactive 3D HTML Generator (Completed)

Deliver a zero-dependency 3D multi-Z voxel automap and holistic campaign topology atlas inspired by Daggerfall Unity's 3D dungeon maps — shared across gameplay (`UIMode.Automap`, `M` key + Command Dock), the Campaign Editor (`AreaEditor` local 3D view + `WorldGraph` holistic 3D Campaign Atlas), and an offline standalone interactive 3D HTML artifact (`bun run map:campaign --write`).

## 🟢 Milestone 187: Shared Zero-Dependency 3D Voxel Scene Extractor, Fixed-Seed Holistic Campaign Layout Solver & `<canvas>` 3D Renderer (Complete)

- [x] **3D Automap Types & Constants (`src/types/automap3d.types.ts`, `src/constants/automap3d.constants.ts`)**: Defined `AutomapNote`, `AutomapVoxelCell3D`, `AutomapBeacon3D`, `AutomapPortalSpline3D`, `AutomapAreaCluster3D`, `AutomapScene3D`, `AutomapCameraState3D`, `AutomapZCutawayMode` (`'ghost_above' | 'isolate_z' | 'full_stack'`), and `AutomapHitResult3D`, plus named projection, shading, beacon color, and fixed preview seed constants (`DEFAULT_ATLAS_PREVIEW_SEED = 1337`).
- [x] **Declarative Multi-Z Voxel Scene Extractor & Holistic Campaign 3D Layout Solver (`src/rendering/automap3d/automap3d_scene.ts`, `automap3d_holistic.ts`)**: Built `buildAreaVoxelScene3D` (reading `MapAccessor` across finite `tiles`/`zSlices` and `chunkGrid`, classifying floor slabs, hollow-shell corridor walls, 3D stairs/ramps/ladders, fluids, torch embers, and vertical red/green/gold plumb-line beacons with zero Rule 21 content-ID branching) and `buildCampaignHolisticScene3D` (synthesizing all campaign areas deterministically with fixed seed while restoring `ROT.RNG.getState()`, packing 3D area bounding boxes via BFS along `up`/`down`/cardinal connections, and linking inter-area portals with 3D splines).
- [x] **Zero-Dependency HTML5 `<canvas>` 3D Projector & Screen-Space Picker (`src/rendering/automap3d/automap3d_renderer.ts`, `src/rendering/ui/primitives/Automap3DViewport.tsx`)**: Implemented perspective & isometric 3D projection, exact back-to-front depth sorting, directional face lighting, upper-Z ghosting (`ghost_above`), vertical plumb-line beacons, torch glow points, screen-space ray/box hit-testing (`pickAutomapVoxelAtScreenPoint`), and a reusable Preact `<Automap3DViewport />` component supporting mouse/keyboard orbit, pan, zoom, Z-cutaway controls, and hover/click inspection.

## 🟢 Milestone 188: In-Game 3D Automap Modal (`UIMode.Automap`, `M` Keybind, Fog-of-War & Custom Map Notes) & Campaign Editor Local + Holistic 3D Views (Complete)

- [x] **In-Game `<Automap3DModal />` & `M` Keybind Wiring (`src/rendering/ui/modals/Automap3DModal.tsx`, `src/types/game-state.types.ts`, `src/types/intents/*`, `src/actions/*`, `src/core/input/*`, `src/core/save.ts`, `src/rendering/ui/hud_dock.ui.ts`, `AppUiRoot.tsx`)**: Added `UIMode.Automap`, `IntentType.ToggleAutomap`, `SetAutomapNoteIntent`, `panel.automap` bound to `M` (`{ key: 'm' }`, shifting `action.verb_menu` to `Enter` + `Shift+M` with lossless v1/v2 migration), Command Dock `3D Map` button, explored-only fog-of-war filtering (with God-Mode full reveal toggle), and persistent player map notes (`GameState.automapNotes`).
- [x] **Campaign Editor Local Area 3D View & Holistic 3D Campaign Atlas (`src/rendering/ui/editor/views/AreaEditor.tsx`, `WorldGraph.tsx`)**: Added a `2D Slice | 3D Dungeon View` toggle in `AreaEditor` (previewing both static multi-Z `zLevels` maps and fixed/rerollable procedural areas in 3D) and a `2D Topology Graph | 3D Campaign Atlas` toggle in `WorldGraph` (rendering the entire fixed-seed campaign in 3D with click-to-select area navigation).

## 🟢 Milestone 189: Standalone Offline Interactive 3D HTML Campaign Atlas (`scripts/visualize-campaign.ts`, `scripts/visualize_campaign_html.ts`) & Phase 49 Verification Sweep (Complete)

- [x] **Standalone Interactive 3D HTML Artifact (`scripts/visualize-campaign.ts`, `scripts/visualize_campaign_html.ts`, `docs/campaign_atlas_3d.html`)**: Extended `bun run map:campaign [--write]` to compile fixed-seed 3D scenes for all campaigns and emit a self-contained, zero-dependency interactive HTML viewer (`docs/campaign_atlas_3d.html`) alongside `docs/CAMPAIGN_TOPOLOGIES.md`.
- [x] **Regression Suite, SSOT Parity & 8-Stage Verification (`tests/phase49_automap3d.test.tsx`, `docs/ssot/ssot_console.json`, `verify.sh`)**: Added unit and Preact component tests verifying 3D voxel extraction, explored fog-of-war filtering, fixed-seed RNG state preservation, holistic 3D area layout, map note persistence, keybind conflict freedom, and standalone HTML generation across all 8 `./verify.sh` stages.

---

# 🟢 Phase 50: Playtest UX Polish, Content Provenance, Console Language System, Social/Shove Verbs, Digger Door Framing & 3-Tier Keybind Overhaul (Completed)

Resolve playtest usability, map-generation, language-comprehension, social-combat, and keybind-ergonomics issues across Console, Cartridge, and System/Campaign Content while upholding Rule 21 zero-hardcoding purity.

## 🟢 Milestone 190: Two-Pane Modal Scrollbars, Top-Bar Z Coordinate, Content Provenance (`sourceOrigin`), Fuzzy Search & Conditional Level-Up Feats Tab (Complete)

- [x] **Independent Dual-Pane Modal Scrollbars (`ModalShell.tsx`, `primitives.css`, `dnd35e.css`, `DnD35eCharBuilderModal`, `DnD35eLevelUpModal`, `DnD35eSpellbookModal`, `DnD35eSheetModal`, `QuestsModal`, `InvestigationModal`, `NemesisDossierModal`, `LegendsModal`, `TradeModal`)**: Added `scrollMode="panes"` to lock outer modal body overflow (`overflow: hidden`) and give each left/right sub-pane its own independent vertical scrollbar.
- [x] **Always-On Top-Bar `Z` Coordinate & Conditional Level-Up Feats Tab (`ChronosStrip.tsx`, `DnD35eLevelUpModal.tsx`)**: Updated the top coordinate badge to always render `X:<x> Y:<y> Z:<z>` (alongside `View:<viewZ>` when peeking), and omitted the `Feats` step tab from Level-Up whenever `totalFeatSlots === 0`.
- [x] **Universal Content Provenance Tagging (`ContentSourceOriginSchema` in `src/types/campaign/meta.ts`, `base_system.types.ts`, `dnd35e_system.types.ts`, `DnD35eInspector.tsx`, `judicious_spell.json`)**: Added `'srd' | 'non_srd' | 'second_party' | 'third_party' | 'homebrew'` provenance metadata (defaulting to `'srd'`), tagged `judicious_spell.json` as `"homebrew"`, and rendered origin badges across inspect cards.
- [x] **Shared Fuzzy Search & Expanded Feat/Skill Filters (`src/utils/fuzzy_match.ts`, `DnD35eSharedFeatsStep.tsx`, `DnD35eSharedSkillsStep.tsx`, `VerbMenuPopover.tsx`)**: Extracted shared `scoreFuzzyTextMatch`, removed redundant `[Fighter]` suffixes from feat list rows, added fuzzy search inputs to Feats & Skills steps, added `Metamagic`, `Combat`, `Fighter Bonus`, `Spellcasting`, `Skill & Utility`, `Proficiency`, `Monster / Natural`, and `Homebrew / Non-SRD` feat filters, and added `Knowledge` plus `STR..CHA` attribute filters for skills.

## 🟢 Milestone 191: Procedural Digger Door Framing, Gateway Portal Visuals, Console Language System & Social/Shove Verbs (`talk`, `attack`, `shove` + `immovable`) (Complete)

- [x] **Scoped Procedural Digger Door Framing & Gateway Edge Portals (`src/map/generator_stages.ts`, `src/systems/map/map_generation_spawner.ts`, `public/data/campaigns/realms-of-shroudgarde/`)**: Validated `ROT.Map.Digger` `r.getDoors()` placements for an opposing solid wall frame (`W+E` or `N+S`) and zero orthogonally adjacent procedural doors while leaving magical portals and *Gate* spells unconstrained; replaced stair-down visuals on horizontal town edge portals with gateway/archway sprites.
- [x] **Console Language Comprehension & Phonetic Cipher (`src/systems/language.system.ts`, `src/rulesets/dnd35e/skills/language_comprehension.ts`, `DialogueModal.tsx`, 5 SRD communication spells)**: Implemented deterministic language-flavored phonetic text obfuscation (`obfuscateDialogueText`) when speaker and listener lack a shared language, wired `RulesetContract.evaluateLanguageComprehension` to handle spoken tongues, non-speaking creatures (`animal`/`plant`/`vermin`/`ooze`/mindless undead/`hp <= 0`), and declarative `lang:speak_all` (*Tongues*), `lang:comprehend_all` (*Comprehend Languages*), `lang:speak_creature_type:<type>` (*Speak with Animals/Plants/Dead*), and `trait:telepathy`.
- [x] **Look/Verb Menu `talk`, `attack`, `shove`, Friendly Aim & `immovable` Flag (`verbs.constants.ts`, `apply.system.ts`, `targeting.system.ts`, `movement_displacement.ts`, `bull_rush_resolver.ts`, `dnd35e_ruleset.ts`)**: Added `talk`, `attack`, and `shove` verbs (with Aim `F` able to target friendly/neutral actors), enforced `provokeActorHostility` on offensive verbs, gated forced displacement behind `isEntityImmovable` (`EntityTemplate.immovable` or `trait:immovable`), and routed hostile `shove` in D&D 3.5e to stationary Bull Rush knockback without advancing the attacker.

## 🟢 Milestone 192: 3-Tier Command/Keybind Overhaul, Default-Off Developer Debug Mode, Help Grouping & Pre-Phase-50 Migration (Complete)

- [x] **Developer Debug Mode Gate (`settings.ts`, `SettingsModal.tsx`, `shortcut_input.ts`, `CommandDockCard.tsx`, `Automap3DModal.tsx`)**: Added `debugModeEnabled` (default `false`) toggled in `Settings -> Save & Diagnostics`, blocking `Alt+R`, `Alt+G`, `Alt+E`, and `Alt+\`` shortcuts and hiding Debug Dock buttons, Help entries, and Omniscient 3D Map reveal unless enabled.
- [x] **3-Tier Command Classification & Conflict-Free Re-Mapping (`input.types.ts`, `command_catalog.ts`, `hud_dock.ui.ts`, `dnd35e_ui_registration.tsx`, `classic_ui_registration.tsx`, `HelpModal.tsx`, `KeybindMatrix.tsx`, `keybind_migration.ts`, `public/data/campaigns/*/keybinds.json`, `tests/phase50_ux_languages_keybinds.test.tsx`)**: Tagged every command as `'primary' | 'secondary' | 'tertiary'`, fixed stale Command Dock IDs (`combat.target_toggle` on `F`, `action.wait` on `Space`, `dnd35e:rest_8h` on `R`, `dnd35e:level_up` on `U`, `action.verb_menu` on `V`/`Enter`, `panel.factions` on `J` [`Shift+Y` in `classic_vi`], `panel.investigation` on `K` [`Shift+K` in `classic_vi`]), grouped `HelpModal` keybinds by tier, implemented lossless pre-Phase-50 migration (`keybindRevision = 3`), and verified 0 conflicts + all 8 `./verify.sh` stages.

---

# ✅ Phase 51: Level-20 D&D 3.5e Benchmark Architecture & Phased Subsystems Roadmap (Completed)

Stress-test and evolve the Tier 1 Core Console, Tier 2 D&D 3.5e Cartridge, and Tier 3 Declarative JSON catalogs against the full Level-20 benchmark suite (**Triel Fitheaben**, **Remi the Celestial Raven Harrier**, and **Myn / Myndylth the Dragon Cohort**) per `docs/dnd35e/L20_BENCHMARK_PRELIMINARY_RESEARCH.md` and `docs/implementation_plan.md` while upholding `AGENTS.md` Rules #16–21 (zero content-ID silos or hardcoding).

## 🟢 Milestone 193 (Phase A): Core Repo Bugfixes, Exalted/Perfection Stacking, Metamagic Pipeline, Dynamic Reserve Formulas, Action Points & Skill Tricks (Complete)

- [x] **Fix Pre-Existing Repo Bugs & Missing SRD Spells (`domains/sun.json`, `templates/celestial.json`, `item_enhancements.json`, `spells/divine_power.json`, `spells/holy_word.json`, `spellbook_slots.ts`, `spells/{sunbeam,lesser_restoration}.json`)**: Fixed Sun L7 to `sunbeam`, Celestial HD-tiered DR (`DR 5/magic` 4–11 HD, `DR 10/magic` 12+ HD) without `"good"` subtype, `keen` `requiredDamageTypes` (`piercing`/`slashing`) across item DAG & weapon profile parser, `divine_power` War 4 + `1 temp HP/CL` (`0d1` unit), `holy_word` 4-tier `maxHdRelativeToCl` ladder + `-4` Will banishment `saveModifier`, `spellbook_slots.ts` PrC `effectiveCasterLevel` lookup, and authored `sunbeam` + `lesser_restoration`.
- [x] **`exalted` & `perfection` Bonus Types + Configurable Ruleset Options (`stats.types.ts`, `stacking_engine.ts`, `provenance.ts`, `meta.ts`, `base_system.types.ts`)**: Implemented BoED `'exalted'` AC competition vs. `armor`, Touch AC exclusion, and Incorporeal Touch / *brilliant energy* preservation; added `RulesConfig.rulesetOptions` / `DnD35RulesetOptionsSchema` (`actionPointsMode`, `allowRelaxedDomainTradeOrder`, `stackSameSourceResourceBonus`, `turningPoolBoostDistribution`, `sanctifiedStripAbilitiesPolicy`, `psionicsMagicTransparency`, `craftingTimeMode`) via `resolveDnD35eRulesetOptions`.
- [x] **`Practiced Spellcaster` HD Cap, Metamagic Engine & Dynamic `valueFormula` (`spell_modifiers.ts`, `metamagic_dispel.ts`, `spell_duration.ts`, `dynamic_formulas.ts`, `semantic_tags.ts`)**: Added `capByActorMetric: 'total_hd'` before uncapped CL modifiers; implemented *Persistent Spell* (`24_hours` via `getTurnsPerDay`, fixed/personal eligibility), *Divine Metamagic* (`resourceSubstitutedMetamagic` pool fuel), and *Metamagic Rods* (`metamagicRodDescriptor`, `3/day` recharge on 8h rest); added `valueFormula` (`highest_available_spell_level` for *Holy Warrior*), `deity:<id>` / `deity_offers_domain:<id>` tags, and mixed-case alignment tags.
- [x] **Tier 1 `on_level_up` Pool Cycle, Action Points & Skill Tricks (`actor_components.types.ts`, `action_points.ts`, `skill_tricks/collector_of_stories.json`, `tests/phase51_phaseA_core_rules.test.ts`)**: Added `'on_level_up'` `ResourceRefreshCycle` and `sameSourceStackKey`, Eberron/UA Action Points curves, declarative `DnD35SkillTrickDefinitionSchema` (`2` SP, `1/lvl`, `floor(HD/2)` cap, `1/encounter` *Collector of Stories* on `skill_use:monster_lore` with Skill Check `context` propagation), 8/8 Phase A tests (77 assertions), and SSOT parity sync.

## 🟢 Milestone 194 (Phase B): Item Composition, Augment Sockets, MIC Slot-Combining, Item Overlays & Crafting Workbench (Complete)

- [x] **Augment Sockets & Limbo Packaging (`attachedSockets[]`, `moveToLimbo`, *Lesser Crystal of Return*)**: Added Tier 1 `ItemComponent.attachedSockets[]`, `combinedEffects[]`, `itemOverlays[]`, and `attunedSinceDay` with recursive `attachedSockets` ownership preservation across `collectOwnedEntityIds`, `pruneOrphanEntities`, and `moveToLimbo`, plus permanent-actual-enhancement gating (`Least` MWK / `Lesser` `+1` / `Greater` `+3`).
- [x] **MIC Slot-Combining, Crafting Engine & Workbench (`combinedEffects[]`, `crafting_rules.json`, `item_crafting.ts`, `DnD35eWorkbenchModal.tsx`, `craftingTimeMode`)**: Implemented SRD pricing/GP/XP/days + `+5`/`+10` caps + hardness/HP scaling + MIC Table 6–11 zero-surcharge slot affinities in `crafting_rules.json`, `<DnD35eWorkbenchModal />` (`Shift+W`), optional `simulated_downtime` `WorldClock` advancement (`advanceWorldTimeBulk`), `attunementDaysRequired` (*Ring of Sustenance* 7-day `WorldClock` tracking), `relicGate` (*Boots of the Unending Journey*), `grantBudgetAction` (*Belt of Battle* 1/2/3 Swift charges via `item_activation.ts`), and `initiativeBonus` DAG resolution (`dag_resolver.ts` + `dnd35e_ui_char_sheet.ts`).
- [x] **Item-Targeted Spell Overlays & Triel Benchmark Gear (`itemOverlays[]`, *Magic Vestment*, *Greater Magic Weapon*, *Sacred Item*, *Blurring*, *Restful*, *Durable*, *Sanctified*)**: Added `'item_overlay'` spell effect unit on `magic_vestment.json` & `greater_magic_weapon.json` with `max(perm, overlay)` combat/armor scaling and `tickEntityItemOverlays` cleanup; fixed `collectEquippedArcaneSpellFailure` and `resolveDnD35eItemHandRequirement` (`0`-hand worn garments); added non-stacking `sameSourceStackKey` on *Nightstick*, conditional pools on *Reliquary Holy Symbol*, `wielding:deity_favored_weapon` + *Gauntlets of War*, *Animated* shield ACP/ASF preservation, and 13 benchmark item JSONs in `public/data/rulesets/dnd35e/items/`.

## 🟢 Milestone 194.1 (Phase B Audit Remediation & Unified Multi-Limb/Item Sub-Target Picker Primitive) (Complete)

- [x] **Tier 1 Unified Sub-Target Picker Primitive & Gear Change Hook (`game-state.types.ts`, `ruleset.types.ts`, `targeting.system.ts`, `equipment_slots.ts`, `inventory.system.ts`, `input_scope_manager.ts`, `SubTargetPickerModal.tsx`, `AppUiRoot.tsx`)**: Added ruleset-agnostic `SubTargetRef` (`'item' | 'natural_limb' | 'all_matching' | 'batch'`), `SubTargetCandidateDTO`, `PendingSubTargetSelection`, `RulesetContract.collectSubTargetCandidates`, and `RulesetContract.onActorGearChanged`; wired `processFireAimedIntent` to auto-target single candidates (with explicit ownership log) and autonomous NPCs while pausing player multi-candidate casts into `<SubTargetPickerModal />` (`a–z`/`1–9`/`Escape`, zero turn/slot cost until confirmed); hooked `onActorGearChanged` on equip/unequip/pickup/drop/grant.
- [x] **Tier 2 Multi-Hand & Multi-Limb Sub-Target Resolution (`spell_system.types.ts`, `spell_subtarget.ts`, `spell_cast_effects.ts`, `attack_routine.ts`, `magic_fang.json`, `greater_magic_fang.json`, `magic_vestment.json`)**: Added declarative `DnD35SubTargetFilterSchema` and agnostic `allMatchingOption` (`label?`, `fixedBonusMagnitude?`, `filterOverride?`, `exclusive?`) on `'item_overlay'`; implemented per-limb `natural_limb:<id>#<idx>` strike/DR-magic targeting with independent coexistence across limbs (e.g., *Magic Fang* on `Claw #1` & `Claw #2` of a 6-limb Large Dragon) plus bulk `all_matching` (*Greater Magic Fang* `+1` to all natural weapons); formatted explicit ownership logs (`"<Spell> (+N) was cast on <Target> worn/wielded/carried by / of <Owner>."`); authored `magic_fang.json` & `greater_magic_fang.json` and added `strength: 3` domain to `magic_vestment.json`.
- [x] **Phase B Post-Implementation Audit Fixes (`ring_of_sustenance.json`, `dnd35e_dag_adapter.ts`, `dnd35e_equipped_item_dag.ts`, `srd_registry.ts`, `item_inheritance.ts`, `item_crafting.ts`, `weapon_profile_parser.ts`, `item_activation.ts`, `rest_recovery.ts`, `spell_cast_units.ts`, `dnd35e_active_effects.ts`, `DnD35eWorkbenchModal.tsx`, `dnd35e_ui_hotbar.ts`, `dnd35e_ui_registration.tsx`, `tests/phase51_phaseB_items_crafting.test.ts`)**: Fixed `ring_of_sustenance` slot (`"finger"`), DAG cache `envDay` invalidation, `getEquippedItemBonuses` overlay propagation, template-enhancement preservation & downgrade/masterwork/inventory guards in `item_crafting.ts`, `DnD35eWorkbenchModal` merged registry + existing enhancements + `tower_shield` + multi-tier MIC + `Grant Magic Glow`, multi-hand `isHandWieldSlot` + `item_ability:` hotbar projection & dispatch, RTwP/ownership/multi-pool fixes in `item_activation.ts`, 2-hour fast rest + heavy/medium armor sleep fatigue + unconditional pool resync in `rest_recovery.ts`, targeted `Dispel Magic` + HUD buff pills for `itemOverlays`, `relicGate.minHitDice` & relic/item `immunities`, and expanded `phase51_phaseB_items_crafting.test.ts` to 7/7 tests.

## 🟢 Milestone 194.2: Console & Cartridge `as const` Protocol Key Registries & DR Bypass Normalization (Complete)

- [x] **Tier 1 Console & Tier 2 Cartridge Protocol Key Registries (`src/constants/protocol_keys.constants.ts`, `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`, `AGENTS.md`)**: Created canonical `as const` object registries, derived union types, and typed builders/parsers (`CONSOLE_EFFECT_ID_PREFIX`, `CONSOLE_TRAIT_TAG`, `CONSOLE_CREATURE_TYPE_TAG`, `CONSOLE_LANG_TAG`, `buildItemAbilityEffectId`/`parseItemAbilityEffectId`, `DR_BYPASS_KEY`, `buildBypassTag`, `normalizeBypassTag`, `hasBypassTag`, `DND35E_TAG_PREFIX`, `DND35E_ARMOR_TAG`, `DND35E_LOAD_TAG`, `DND35E_ALIGNMENT_TAG`, `DND35E_WIELDING_TAG`, `DND35E_NATURAL_LIMB_KEY`, `DND35E_TRAIT_TAG`, `DND35E_IMMUNITY_KEY`); migrated 8 Tier 1 Console files and 13 high-churn Tier 2 protocol files; codified both the Protocol Key Registry convention and the Level-by-Level / HD-by-HD Progression Matrix rule in `AGENTS.md`.
- [x] **Live DR / Hardness / Incorporeal Bypass Fix & Validator Parity (`damage_vitality.ts`, `combat_exchange_pipeline.ts`, `weapon_profile_parser.ts`, `special_materials.ts`, `attack_routine.ts`, `retaliation_resolver.ts`, `dragon_synthesizer.ts`, `scripts/run-validator.ts`, `tests/protocol_keys_and_dr_bypass.test.ts`)**: Normalized `'bypass:*'` / `'material:*'` / `'alchemical_silver'` tags against bare monster DR keys (`+1` weapons, Cold Iron, Adamantine DR + hardness `< 20`, Silver, Holy/Unholy, Ghost Touch), enabled `DR_BYPASS_KEY.All` to bypass `DR X/-` per SRD Spells/Supernatural rules, added Stage 8 validator enforcement across `races/*.json`, `templates/*.json`, `items/*.json`, and `item_enhancements.json`, and synced SSOT registries & docs.

## 🟢 Milestone 195 (Phase C): Classes, ACFs, Domain/Devotion Trades, Dual Turning Pools, Tag-Unified Smites/Channeling & Companions (Complete)

- [x] **ACFs, Domain-Power / Whole-Domain Trades & Coexisting Turning Pools (*Lightbringer*, `Destroy Undead`, `Turn Undead`, *Law Devotion*)**: Implemented multi-level `stagedSwaps` ACFs (`cleric_lightbringer_1`, `monk_overwhelming_attack`), domain granted-power trades (`tradedDomainPowers`, *Ordained Champion Combat Feats* preserving domain spells), whole-domain Devotion trades (`tradedDomainsForDevotion`, `allowRelaxedDomainTradeOrder`), *Destroy Undead* 30-ft positive energy burst (`1d6/lvl`, `DC 10 + lvl + CHA`, incorporeal auto-hit, Turn Resistance subtraction), explicit `1..N` `level_matrix` dynamic formulas, and coexisting `destroy_undead` + `turn_undead` pools under `turningPoolBoostDistribution` (`per_matching_pool` / `per_creature_kind` / `single_designated_pool`).
- [x] **Tag-Unified `Smite` / `Channel Spell`, Arbitrary Pool Action Costs & Benchmark Classes**: Parameterized pool activations via `consumeActionCostFromBudget` across `standard`/`move`/`full_round`/`swift`/`immediate`/`free`/`none`; implemented declarative `DnD35SmiteProfile` (*Ordained Champion Smite*, *KotR Smite Undead* nat-20 unconfirmed double & incorporeal reroll), `channel_spell.ts` (`channelSpellIntoWeapon`, `dischargeChanneledSpellOnHit` single-target SR/Save), *Parrying Shield* (`includeShieldInTouchAc`), *Enduring Life* CON-mod minutes grace window, *Holy Warrior* WIS-for-STR favored-weapon override, *Rapid Spontaneous Domain Casting*, *Divine Bulwark* timed DR overlays, and authored `cleric.json`, `monk.json`, `ordained_champion.json`, `knight_of_the_raven.json`, `righteous_cohort_of_kiri_jolith.json` (L3/L6 bonus feats per *Text Trumps Table*), `parrying_shield.json`, `enduring_life.json`, `lasting_life.json`, and `law_devotion.json`.
- [x] **Quasi-Familiar Scaling, `next_dawn` Respawn & Harrier Commands (Remi)**: Implemented Master total-HD template scaling (`effectiveTotalHdOverride`), Master base-save inheritance (`inheritMasterBaseSaves`), `half_master_max_hp`, `no_provoke_movement_aoo`, `respawnPolicy: 'next_dawn'` (`syncDeadCompanionRespawnMarkers` / `processPendingDawnCompanionRespawns`), `harrier_orders.ts` (`harry` Swift 30 ft., automatic `baffle` Will save -> `0` AoOs, automatic `falter` follow + 5-ft step AoO provocation), and 5 benchmark test groups in `tests/phase51_phaseC_classes_smites_companions.test.ts`.

## 🟢 Milestone 195.1 (Phase C Audit Remediation & Canonical 3.5e RAW Alignment) (Complete)

- [x] **P0 Runtime Fixes & Live HUD/Picker Wiring (`level_ledger.ts`, `builder_hydrator_levelup.ts`, `ledger_resource_pools.ts`, `dnd35e_ui_hotbar.ts`, `SubTargetPickerModal.tsx`, `dnd35e_ruleset.ts`, `dnd35e_turn_budget.ts`, `channel_spell.ts`, `companions.ts`, `dnd35e_lifecycle_adapter.ts`)**: Fixed two-pass `companionUpgradeTags` merge (KotR L2 Baffle / L6 Falter), gated `domainPowerTradeOption` and `grantsBonusDomain` to `newlyGainedFeatures` at the new class level (closing OC L2–L5 domain-trade exploit), moved `syncActorCompanionsAndFamiliars` after `fighter.maxHp` updates, hooked `expireNegativeLevelGraceIfElapsed` into `onDnD35eWorldHourElapsed`, fixed `processPendingDawnCompanionRespawns` logging to only report respawned entries, fixed `channel_spell` sourcePath prefix (`spell:channel_spell/...`) for Dispel Magic + `'all_hits_this_round'` discharge mode + live `SubTargetPickerModal` (`SubTargetRef` `kind: 'spell_choice'`), added `unlimitedUses` / `fuelPoolTag` / `fuelPoolCost` on `ResourcePoolEntry` so *Ordained Smite*, *Divine Bulwark*, *Fist of the Gods*, and 0-charge *Law Devotion* project cleanly on the live HUD, and fixed `attack_ability_override`/`damage_ability_override` + `'weapon:melee'` in `attack_routine.ts`.
- [x] **Canonical 3.5e RAW Alignment & Unified "Available to Cast" Reserve Feats (`dynamic_formulas.ts`, `dnd35e_dag_adapter.ts`, `pool_ability_resolver.ts`, `spell_cast_units.ts`, `spell_cast_resolver.ts`, `prerequisites.ts`, `public/data/rulesets/dnd35e/{classes,feats}/*.json`)**: Added `min_base_save` prerequisite AST node; implemented generic `passiveAura` projection (pre-resolving `valueFormula` against source actor) for *Lesser/Greater Aura of Discipline* & *Empower Leader*; wired `status_buff` `poolAction.ruleOverrides` in DAG (`oc_holy_warrior` WIS-for-STR 5-round Swift buff vs. distinct *Holy Warrior [Reserve]* feat with unified prepared + spontaneous-conversion + higher-slot spontaneous "available to cast" evaluation); wired `LightIlluminationMultiplier` (`KotR Light Focus 2x`), `bypassSpontaneousMetamagicTimeIncrease` (`Rapid Spontaneous Casting`), conditional `spell_resistance` (`Unswerving Honor`), `shed_negative_level_will` (*Lasting Life*), `aoe_remove_negative_levels_turning` (*Burst of Vitality*), strict RAW prerequisites across *Righteous Cohort of Kiri-Jolith*, *Enduring Life*, *Lasting Life*, and *Parrying Shield*, and cleaned up all remaining Rule 21 / Rule 12 literal violations in Phase C modules.
- [x] **Rule #22 Codification & Authentic Live-Pipeline Test Suite (`AGENTS.md`, `tests/phase51_phaseC_classes_smites_companions.test.ts`)**: Codified Golden Rule #22 (**Authentic Live-Pipeline Testing**) in `AGENTS.md` and rewrote all 5 Phase C test groups (142 assertions) to build characters chronologically via `applyCharacterCreationToPlayer` + `applyLevelUpToActor`, equip real items, and invoke live Console/Cartridge pipelines (`buildActorHotbarSlots`, `SubTargetPickerModal`, `resolveUseAbility`, `executeDnD35eSpellCast`, `executeCombatStrikeExchange`, `onDnD35eWorldHourElapsed`, `onDnD35eActorMovementStep`, `onDnD35eActorTurnStart`) with zero manual companion or synthetic-statblock shortcuts.

## 🟢 Milestone 196 (Phase D): Tome of Battle Engine — Tactical Deck, Delayed Damage Buffer, Initiator Level & Crusader (Complete)

- [x] **Tier 1 Tactical Deck, Turn-End Hook & `DelayedDamageBufferComponent` (`tactical_deck.system.ts`, `delayed_damage.system.ts`, `lifecycle.system.ts`, `game-loop.ts`)**: Implemented ruleset-agnostic `known / readied / granted / withheld / expended` `TacticalDeckComponent` (`random_draw_auto_refresh`, `action_recovery`, `encounter_once`), `RulesetContract.onActorTurnEnd` / `runActorTurnEnd`, and `DelayedDamageBufferComponent` with self-turn next-turn deferral (`deferredNextTurnAmount -> pendingDrainAmount`), `hp_first` / `buffer_first` healing split, and non-rebuffered turn-end drain.
- [x] **Cartridge Initiator Resolver, *Crusader* L1–20 Class & Benchmark Maneuvers/Feats (`initiator.ts`, `maneuver_healing.ts`, `maneuver_resolver.ts`, `combat_exchange_pipeline.ts`, `dynamic_formulas.ts`, `tests/phase51_phaseD_tome_of_battle.test.ts`)**: Implemented `computeActorInitiatorLevel` (`initiator + floor(nonInitiator / 2)`), sequential/fixed-point maneuver & stance prerequisite validation, *Steely Resolve* + *Furious Counterstrike* (`1 + floor(pool / 5)`), stance mutual exclusion, *Mettle* (`mettle_fort_will_negate`), *Zealous Surge* failed-save reroll, `terrain:solid_ground` gate, *Crusader* L1–20 chassis (`public/data/rulesets/dnd35e/classes/crusader.json`), *Martial Lore*, *Extra Granted Maneuver* / *Martial Study* / *Martial Stance*, and all 6 benchmark maneuvers/stance (*Martial Spirit*, *Douse the Flames*, *Mountain Hammer*, *Revitalizing Strike*, *White Raven Strike*, *Divine Surge*).

## 🟢 Milestone 196.1 (Phase D SPOC Consolidation, Audit Remediation & Initiator UI) (Complete)

- [x] **Golden Rule #23 & 6 Single-Point-of-Contact (SPOC) Consolidations (`AGENTS.md`, `footprint_resolver.ts`, `dnd35e_combat_adapter.ts`, `maneuver_resolver.ts`, `saving_throw_resolver.ts`, `delayed_damage.system.ts`, `effects.system.ts`, `action_economy.ts`, `initiator.ts`)**: Codified Golden Rule #23 (**Single-Point-of-Contact Primitives & Zero Parallel Pipelines**) plus mandatory Research Fragmentation Audits and Plan SPOC Tables in `AGENTS.md`; consolidated **SPOC #1** melee reach & threat bands (`resolveActorMeleeReachBand`, `isWithinMeleeReachBand`, `isTargetWithinMeleeReach`) across all 7 callers (honoring Tiny 0-ft reach & reach weapon dead zones); unified **SPOC #2** melee strike orchestration by extending `resolveDnD35eMeleeAttack` with `forceSingleStrike`, `strikeOverlay`, `allowStructuralTarget`, `forcedAttackRoll`, and `enforceReach` and routing `maneuver_resolver.ts` exclusively through it (inheriting *Total Defense*, *Abrupt Jaunt*, *Invisible Fist*, and reach validation); created acyclic **SPOC #3** `resolveActorSavingThrow` (`saving_throw_resolver.ts`) and migrated all 6 save callers (fixing double-save bug in spells/channeling and extending *Zealous Surge* + *Mettle* to auras, harrier orders, pool bursts, and terrain traps); unified **SPOC #4** delayed-buffer healing (`DelayedDamageBufferComponent.healPriority`, `effects.system.ts` potions, `pool_ability_resolver.ts`); unified **SPOC #5** action affordability (`canAffordActionCost` across hotbar); and extracted **SPOC #6** shared maneuver/stance/feat validators (`validateActorManeuverAndStanceSelections`, `validateManeuverGrantingFeats`, `countBaseFeatOccurrences`).
- [x] **Phase D Audit Remediation, RAW Parity & Level-1 Crusader Catalog (`initiator.ts`, `crusader.json`, `martial_study.json`, `martial_stance.json`, `rest_recovery.ts`, `ledger_level_drain.ts`, `level_ledger.ts`, `class_race_validator.ts`, `public/data/rulesets/dnd35e/maneuvers/*.json`)**: Eliminated all Rule #21 hardcoded `'martial_study'`/`'martial_stance'` branches in `initiator.ts`, respected `suppressedBundleIds` on `extraInitialGranted`, routed cross-discipline *Martial Study* onto an existing adept's primary deck (ToB p. 31), added `targetCategory: 'maneuver' | 'stance'` and `maxRepeats: 3` enforcement, added Crusader non-True-Neutral `allowedAlignments`, wired 8-hour rest `recoverActorTacticalDecks`, permanent level drain `syncActorTacticalDecksAndDelayedBuffer` + clean `grantedClassSkills`/maneuver omission in `rebuildActorStateFromLevelHistory`, `initiatorProfile` matrix bounds validation, and 4 canonical Level-1 Crusader maneuvers (`crusaders_strike`, `vanguard_strike`, `stone_bones`, `leading_the_attack`) so Level-1 Crusader creation is 100% playable end-to-end.
- [x] **Full Initiator UI & Rule #22 Test Remediation (`DnD35eSharedManeuversStep.tsx`, `DnD35eSharedFeatsStep.tsx`, `DnD35eCharBuilderModal.tsx`, `DnD35eLevelUpModal.tsx`, `DnD35eSheetAttacksCol.tsx`, `dnd35e_doctrine_actions.ts`, `tests/phase51_phaseD_tome_of_battle.test.ts`)**: Built shared 2-pane `<DnD35eSharedManeuversStep />` (discipline filters, fuzzy search, even-level swaps, inspector) wired into both Character Creation and Level-Up modals, added maneuver/stance target pickers + `maxRepeats` gating to `<DnD35eSharedFeatsStep />`, fixed Level-Up UI `grantedClassSkills` merge, routed `martial_stance` clicks through Swift-action `UseAbility` and synced `DelayedDamageBufferComponent.healPriority` on toggle, added the Character Sheet `Martial Initiator` summary card, remediated all Phase D tests to strict Rule #22 authenticity (chronological leveling + natural turn-end deck cycling), added Tests 6–8 covering all 6 SPOCs & Preact SSR smoke checks, and synced SSOT registries.

## ✅ Milestone 197 (Phase E): Incarnum, Psionics, Invariant-Guarded Progressive Tracks, Playable Dragons & Full Subsystem UI (Completed — 197.1–197.8)

Phase E is split into **8 focused, independently verifiable sub-milestones** delivering full Tier 1 Console primitives, Tier 2 D&D 3.5e Cartridge engines, Tier 3 declarative JSONs (including **Gold**, **Purple**, and **Iron** Dragon chassis + *Vow of Poverty* / *Nonviolence* / *Peace*), **full Quickcast / Character Sheet / PaperDoll / Builder UI integration**, and comprehensive post-Phase E audit remediation:

### ✅ Milestone 197.1 (Phase E.1): Tier 1 Mutable Point Allocator, Chakra Slot-Locks & Incarnum Engine Core (Completed)

- [x] **Tier 1 `PointAllocationComponent` & Slot-Locking Overlays (`actor_components.types.ts`, `item_components.types.ts`, `src/systems/point_allocation.system.ts`, `equipment_slots.ts`)**: Added generic JSON-serializable mutable point pool component (`totalPoints`, `allocations`, `capacityByReceptacle`, `reallocatedThisRound`) with Swift-action reallocation, plus `EquipmentSlotInstance.lockedByOverlayId` blocking mundane gear across all matching slots on physically bound chakras (`isEquipmentSlotBlocked` / `syncEquipmentSlotOverlayLocks`) while preserving non-locking virtual slots (`totem`).
- [x] **Tier 2 Incarnum Schema, Dynamic Formula & Meldshaping Engine (`incarnum_system.types.ts`, `magic/incarnum.ts`, `modifiers/dynamic_formulas.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_equipped_item_dag.ts`, `equipment_physics.ts`, `dnd35e_turn_budget.ts`, `dnd35e_ruleset.ts`)**: Added `allocated_points` `valueFormula` (`multiplier`, `flatOffset`), explicit HD-by-HD Essentia Capacity matrix (`1–5: 1, 6–11: 2, 12–17: 3, 18–20: 4`) + class chakra capacity bonuses, `CON - 10` meldshaping cap, dynamic extra-limb natural weapon injection via `limbGroupId` (*Girallon Arms* claws coexisting with held weapons, *Unicorn Horn* gore), and at-will teleport activation (*Blink Shirt* Standard shaped / Move Totem-bound with turn-end lock).
- [x] **Tier 3 Incarnum JSONs & Live-Pipeline Tests (`classes/totemist.json`, `feats/shape_soulmeld.json`, `soulmelds/{girallon_arms,incarnate_avatar,blink_shirt,unicorn_horn}.json`, `tests/phase51_phaseE1_incarnum.test.ts`)**: Authored complete L1–20 *Totemist* HD-by-HD matrix, repeatable targeted *Shape Soulmeld* (`targetCategory: 'soulmeld'`), and all 4 soulmelds; verified via authentic live creation/level-up/combat/Swift-reinvestment/level-drain/save-load tests, SSOT parity (614 files), and all 8 stages of `./verify.sh` (`545 pass`, `0 fail`, `9103 expect()`).

### ✅ Milestone 197.2 (Phase E.2): Full Incarnum UI (Quickcast Integration, Sheet Meldshaping Panel, PaperDoll Slot Locks & Builder Pickers) (Completed)

- [x] **Quickcast Incarnum Integration (`dnd35e_quickcast_model.ts`, `DnD35eQuickcastOverlay.tsx`, `dnd35e_ui_registration.tsx`)**: Integrated shaped soulmeld activated abilities (e.g., *Blink Shirt* teleport with live Essentia-scaled range and Standard/Move cost) AND an inline Swift-action **Essentia Reinvestment Tray** (`−`/`+` steppers per shaped receptacle showing live capacity caps & remaining pool) directly into Quickcast, unlocking `[Z]` Quickcast for meldshapers even with zero spells.
- [x] **Character Sheet Meldshaping Panel, PaperDoll Chakra Locks & Hotbar (`DnD35eSheetIncarnumPanel.tsx`, `DnD35eSheetAttacksCol.tsx`, `dnd35e_ui_projection.ts`, `PaperDollWidget.tsx`, `dnd35e_ui_hotbar.ts`)**: Added interactive soulmeld shaping/unshaping, Chakra Bind/Unbind selectors (distinguishing virtual non-locking `Totem ✦` bind vs physical `🔒` slot-locking binds), PaperDoll visual lock indicators (`lockedByOverlayId` / `lockedOverlayLabel` / `Bound` tag), and Hotbar soulmeld teleport dispatch.
- [x] **Builder & Level-Up Soulmeld Pickers (`DnD35eSharedFeatsStep.tsx`, `DnD35eSharedSoulmeldsStep.tsx`, `DnD35eCharBuilderModal.tsx`, `DnD35eLevelUpModal.tsx`, `builder_*.ts`)**: Wired `targetCategory: 'soulmeld'` into `DnD35eSharedFeatsStep.tsx` for *Shape Soulmeld*, added `<DnD35eSharedSoulmeldsStep />` / `<CharBuilderSoulmeldsStep />` to Character Creation and Level-Up wizards with full validation/hydration, updated SSOT registries, and verified via `tests/phase51_phaseE2_incarnum_ui.test.tsx`.

### ✅ Milestone 197.3 (Phase E.3): XPH Psionics Engine Core, `PR <-> SR` Transparency, Declarative Immediate Reactions & *Phrenic Creature* (Completed)

- [x] **SPOC `PR <-> SR` Resistance & Generalized Declarative Immediate Reactions (`magic/resistance_resolver.ts`, `combat/immediate_reactions.ts`, `combat/saving_throw_resolver.ts`)**: Created canonical `resolveEffectiveResistanceAgainstEffect` & `applyMagicPsionicDamageMitigation` honoring campaign `psionicsMagicTransparency` (`true`: `max(SR, PR)`; `false`: domain-separated) across spells, channeled spells, and psionics; replaced hardcoded `abrupt_jaunt` / `invisible_fist` branches in `immediate_reactions.ts` with declarative trigger windows (`on_will_save`, `on_incoming_psionic_or_spell`, `before_melee_attack`, `before_any_attack`, `on_enemy_adjacent_move`).
- [x] **Tier 2 Psionics Schema & Manifestation/PLA Resolver (`psionics_system.types.ts`, `magic/psionics_scaling.ts`, `magic/psionics_resolver.ts`, `ledger_resource_pools.ts`, `templates.ts`)**: Added `power_points` pool (`Naturally Psionic` `+1 PP`), Manifester Level augmentation cap (`basePp + augment <= ML`), auto-augmented PLAs (`ML = Total HD`, DC `10 + lvl + CHA`), and explicit HD-by-HD `plaUnlocksByHd` template progression matrix.
- [x] **Tier 3 *Phrenic Creature* & All 16 Phrenic Psionic Powers (`templates/phrenic.json`, `psionic_powers/*.json`, `tests/phase51_phaseE3_psionics.test.ts`)**: Authored `phrenic.json` (`+2 INT/+2 WIS/+4 CHA`, `LA +2`, `subtype: psionic`, `PR = HD + 10`, 1–20 HD PLA matrix) and all 16 Phrenic powers including Immediate-action *Empty Mind*, *Intellect Fortress*, and *Tower of Iron Will*; verified transparency toggle, augmentation cap, and off-turn reactions via 5 live-pipeline tests (`49 expect()`).

### ✅ Milestone 197.4 (Phase E.4): Full Psionics UI (Quickcast Psionics/PLA Accordions + Augmentation Chips, Sheet Panel & Reaction Toggles) (Completed)

- [x] **Quickcast Psionics & PLA Integration (`dnd35e_quickcast_model.ts`, `DnD35eQuickcastOverlay.tsx`, `dnd35e_spell_cast_ui.ts`, `dnd35e_ui_registration.tsx`)**: Added collapsible **PSIONICS & PSI-LIKE ABILITIES** accordion in Quickcast with discipline glyphs, PP balance / ML badge, auto-augmented PLA tiles with remaining daily uses and live DCs, manifested Psionic Power tiles with live `−`/`+` Augmentation PP steppers clamped to `min(ML - basePP, currentPP - basePP)`, and unified `initiatePsionicAbilityFromUI` dispatch (unlocking `[Z]` Quickcast for psionic/PLA actors even without spells).
- [x] **Character Sheet Psionics, PR Readout, Reaction Policies & Hotbar (`DnD35eSheetAttacksCol.tsx`, `DnD35eSheetOverviewCol.tsx`, `immediate_reactions.ts`, `dnd35e_ui_hotbar.ts`, `tests/phase51_phaseE4_psionics_ui.test.tsx`)**: Rendered `PR` (+ `SR ↔ PR Transparency` tooltip) on the Overview defenses grid, added the dedicated **Psionics & Psi-Like Abilities** section on Column 2 with PP / PR / Transparency readout, PLA `Use` buttons, and generic `getNextDeclarativeReactionTrigger` toggles (`on_will_save` *Empty Mind*, `on_incoming_psionic_or_spell` *Intellect Fortress* / *Tower of Iron Will*), updated Hotbar PLA dispatch without `pool:` double-prefixing, and verified via Preact SSR + live pipeline tests.

### ✅ Milestone 197.5 (Phase E.5): Tier 1 Invariant-Guarded Progressive Tracks, BoED Vows (*Poverty*, *Nonviolence*, *Peace*), *Sanctified Creature*, Exalted Feats & Full UI (Completed)

- [x] **Tier 1 `InvariantTrackComponent` & Non-Retroactive Progressive Tracks (`src/systems/invariant_track.system.ts`, `invariant_enforcement.ts`, `builder_feats.ts`, `level_ledger.ts`, `stacking_engine.ts`)**: Watched declarative actor invariants (`no_magic_or_masterwork_gear`, `no_armor_or_shield`, `alignment_must_match_allowed`, `no_lethal_harm_on_humanoids_or_helpless`, `no_lethal_harm_on_living`) via `onActorGearChanged`, turn-start alignment/gear checks, and combat resolution, automatically revoking `sourcePath`/suppressed modifiers & DR/resistances via `onActorInvariantStateChanged` with `atoneActorInvariantTrack`; enforced non-retroactive bonus exalted feats (`buildOwnedFeatAcquisitionLevelMap`, `grantOnAcquisition`) and declarative `allowedFeatCategories` on `FeatSlotDescriptor`; supported *Vow of Peace* stacking Exalted AC exception via `stackWithSameTypeGroup`.
- [x] **BoED Vows, *Sanctified Creature*, *Ex-Righteous Cohort* & Exalted Feats (`templates/sanctified_creature.json`, `conditions/{aura_of_menace,golden_ice_ravage}.json`, `feats/{sacred_vow,vow_of_poverty,vow_of_nonviolence,vow_of_peace,touch_of_golden_ice,nimbus_of_light,sanctify_natural_attack,lliiras_blessing,stigmata}.json`)**: Implemented *Vow of Poverty* L1–20 HD-by-HD scaling, *Vow of Nonviolence* (`+4` nonlethal spell/psionic/ability Save DC), *Vow of Peace* (*Aura of Calm* 20-ft *calm emotions*, `+2` nat armor / `+2` deflection / `+2` stacking Exalted AC, and *Shatter Weapons* Fort save on melee hit), *Sanctified Creature* (`flipAlignmentAxis`, `flipDrBypass`, `grantsAllLanguages`, *Light Ray*, *Aura of Menace* 24h per-source immunity & break-on-hit), Ex-Righteous Cohort suppression cascade, *Touch of Golden Ice* ravaging Evil foes, *Lliira's Blessing* next-round save retry, and *Stigmata* CON-damage healing pool.
- [x] **Full Vow / Invariant UI & Tests (`DnD35eSheetProgressionTab.tsx`, `DnD35eSheetOverviewCol.tsx`, `DnD35eSharedFeatsStep.tsx`, `DnD35eLevelUpModal.tsx`, `DnD35eInspector.tsx`, `tests/phase51_phaseE5_vows_sanctified.test.tsx`)**: Rendered Invariant Track status cards, breach alerts on Overview, `EXALTED` category badges, Exalted filter chip & live acquisition bonus slots in Creation & Level-Up modals, updated SSOT registries, and verified via 3 live-pipeline/SSR tests (`67 expect()`).

### ✅ Milestone 197.6 (Phase E.6): Playable Dragon RHD + LA Progression, Multi-Mode Breath Weapons, Per-Weapon Reach, Combined Unarmed+Natural Combat & *Overwhelming Attack Monk* (Completed)

- [x] **Chronological Dragon RHD + LA in `levelHistory`, *Wyrm of War* & *Dragon Cohort* (`level_ledger.ts`, `dragon_synthesizer.ts`, `dragon_tier_effects.ts`, `builder_hydrator_*.ts`, `companions.ts`, `templates/wyrm_of_war.json`, `feats/dragon_cohort.json`)**: Supported `entryKind: 'racial_hd'` + per-tier `levelAdjustment`, `movementModes`, `innateCasterLevel`, and `unlockedBundles` inside `levelHistory` alongside class levels; implemented *Wyrm of War* (`bonusFeatPerNHitDice: 4`, martial/armor/shield proficiencies) and *Dragon Cohort* (`cohortEclReduction: 3`, full-progression autonomous cohort binding).
- [x] **Combat Fixes, Per-Weapon Reach & Multi-Mode Breath Engine (`attack_routine.ts`, `dnd35e_equipped_item_dag.ts`, `footprint_resolver.ts`, `dnd35e_combat_adapter.ts`, `combat/breath_weapon_resolver.ts`, `monk.json`)**: Fixed `monk.json` `monk_ac_bonus` (`+WIS` + `+1/5 monk levels` untyped to AC/Touch/FF when unarmored/unshielded/light-load) and `unarmed_base_medium_dice` scaling alongside `monk_overwhelming_attack` ACF (`stagedSwaps` L1/L2/L6); fixed `attack_routine.ts` combined Iterative Unarmed Strike + Secondary Natural Weapons routine; propagated per-weapon `reachFt` (`10 ft` Bite vs `5 ft` Claws/Wings/Tail) with per-strike reach filtering in Full Attack; projected `weapon:simple` / `weapon:natural` for *Intuitive Attack* (`feats/intuitive_attack.json`) and wired *Improved Multiattack* (`feats/improved_multiattack.json`); built Multi-Mode Breath Weapon SPOC (shared `1d4`-round recharge, `cone`/`line`/size-scaled `burst`, split energy damage, ability-damage/sleep cones, *Energy Blade* ephemeral iterative touch weapon excluding Bite, and *Entangling Exhalation* toggleable meta-breath).
- [x] **Classic Gold, Purple & Iron Dragon Tier 3 Definitions (`races/dragon_gold.json`, `races/dragon_purple.json`, `races/dragon_iron.json`)**: Upgraded `dragon_gold.json` with exact SRD Very Young 11 HD (`LA +5`, `60/fly 200/swim 60`, *Water Breathing*, *Alternate Form*, dual *Cone of Fire* + *Cone of Weakening Gas*, Bite `10 ft` reach) and authored full 12-age-tier `dragon_purple.json` and `dragon_iron.json`.

### ✅ Milestone 197.7 (Phase E.7): Full Playable Dragon / Breath / Template UI & 3-Chassis Myn Authentic Live-Pipeline Benchmark Suite (Completed)

- [x] **Full Quickcast Breath / Meta-Breath UI & Builder Dragon/Template/Cohort UI (`DnD35eQuickcastOverlay.tsx`, `dnd35e_quickcast_model.ts`, `dnd35e_spell_cast_ui.ts`, `dnd35e_ui_registration.tsx`, `dnd35e_ui_hotbar.ts`, `CharBuilderRaceAbilitiesStep.tsx`, `CharBuilderClassStep.tsx`, `CharBuilderSummaryStep.tsx`, `DnD35eCharBuilderModal.tsx`, `DnD35eLevelUpClassStep.tsx`, `DnD35eLevelUpModal.tsx`, `DnD35eInspector.tsx`, `DnD35eSheetCompanionsTab.tsx`, `builder_core.ts`, `character_builder.ts`, `templates.ts`, `races.ts`)**: Integrated collapsible multi-mode **BREATH WEAPONS & META-BREATH** controls (live `breathCooldownRemainingRounds` recharge indicator, shared `resolveBreathWeaponSaveDc` including *Vow of Nonviolence* `+4` `damage_mode:nonlethal` Save DC, and clickable *Entangling Exhalation* free-action toggle chip) into Quickcast & Hotbar (`[Z]` Quickcast unlocked for breath actors even with 0 spells); added Playable Dragon Age-Tier selector, chronological 1-HD vs Tier RHD start toggle, Inherited Template / Sovereign Archetype multi-select, Racial HD creation/level-up tracks, and `computeCreationDraftEclSummary` live ECL breakdown to Character Creation & Level-Up modals; upgraded `DnD35eSheetCompanionsTab.tsx` with live AC/Touch/FF/BAB/Saves/PR, ACL + `Dragon Cohort (-3 ECL)` badge, Breath status, and equipped gear; unified `syncAppliedTemplatesForTotalHd` (scaling template PR/SR & HD-unlocked PLAs across level-up/drain) and racial/subtype `immunities` + `vulnerabilities` propagation in `races.ts`.
- [x] **3-Chassis Myn Authentic Live-Pipeline Benchmark Suite (`tests/phase51_phaseE7_myn_benchmark.test.tsx`)**: Verified all 3 RAW-legal ECL 21 Myn builds chronologically from Level 1 through 14 HD / ECL 21 via live creation, level-up, combat, breath, psionics, incarnum, vows, cohort binding, and Preact SSR rendering (`192 expect()`): (1) **Classic Gold Dragon** (`11 HD Gold + LA 5 + Phrenic LA 2 + Wyrm of War + OA Monk 1 + Totemist 2` with *VoP* + *VoNonviolence* + *VoPeace*), (2) **Purple Dragon** (`10 HD Purple + LA 3 + Phrenic LA 2 + Sanctified LA 2 + Wyrm of War + OA Monk 2 + Totemist 2` -> Tri-Mode Breath *Energy Blade* / *Burst of Blinding Power*), and (3) **Iron Dragon** (`10 HD Iron + LA 5 + Phrenic LA 2 + Wyrm of War + OA Monk 2 + Totemist 2` -> *Superheated Sparks* / *Sleep Gas* + per-weapon reach + L20 Triel cohort binding), passing all 8 `./verify.sh` stages.

### ✅ Milestone 197.8 (Phase E.8): Phase E Audit Remediation, RAW Alignment & Protocol Hygiene (Completed)

- [x] **Rule #21 Protocol Key Hygiene & Generic Schema Generalization (`protocol_keys.constants.ts`, `dnd35e.types.ts`, `effect_system.types.ts`, `creature_system.types.ts`, `resistance_resolver.ts`, `psionics_resolver.ts`, `immediate_reactions.ts`, `dnd35e_ruleset.ts`, `dnd35e_turn_budget.ts`, `pool_ability_resolver.ts`, `stigmata.json`, `sanctified_creature.json`, `dragon_gold.json`)**: Added `DND35E_PSIONICS_KEY`, `DND35E_REACTION_KEY`, and `DND35E_BREATH_KEY` protocol constants replacing legacy feature-named strings (`'abrupt_jaunt'`, `'intellect_fortress_active'`, `'tower_of_iron_will_pr:'`, `'entangling_exhalation_burn'`); replaced `entanglingExhalationActive` with generic `activeMetaBreathFeatIds`; renamed `'stigmata_touch_heal'`/`stigmataSteps` to `'con_sacrifice_touch_heal'`/`sacrificeSteps`; marked `dragon_gold.json` `isPlayableRace: true`; and wired `stripSpecialAttacksPolicy` (`'campaign_option'` on `sanctified_creature.json`) to `sanctifiedStripAbilitiesPolicy` across `templates.ts`, `builder_hydrator_creation.ts`, `dnd35e_spawn_hydrator.ts`, and `companions.ts` (RAW `'all_su_and_sla'` stripping racial breath weapons vs `'preserve_breath_weapon'` retaining them).
- [x] **Incarnum, Psionics, Vows, Ravage & Breath SPOC Fixes (`magic/incarnum.ts`, `magic/psionics_resolver.ts`, `combat/invariant_scaling.ts`, `src/systems/invariant_track.system.ts`, `combat/invariant_enforcement.ts`, `dnd35e_active_effects.ts`, `families/dragon_tier_effects.ts`, `combat/breath_weapon_resolver.ts`, `dnd35e_ui_hotbar.ts`, `dnd35e_quickcast_model.ts`)**: Filtered `boundEffectsByChakra` by `suppressedBundleIds` and forwarded `stackWithSameTypeGroup`; routed psionic `'cone'` powers and directional `'cone'`/`'line'` breaths through canonical `computeAoEAffectedSquares`; always merged unbaked feat `save_dc` bonuses in `resolveActorSaveDcBonusFromModifiers`; eliminated duplicate breach statuses/logs and preserved independent Ex-Righteous Cohort breaches on master atonement; routed all 4 BoED saves through live DAG + `resolveActorSavingThrow`, checked `mind_affecting` immunity + *Vow of Nonviolence* `+4` DC + `'calmed'` escalation on *Aura of Calm*, and wired dice-rolled initial + expiration-triggered secondary *Touch of Golden Ice* ravage saves (`resolveExpiredRavageSecondarySave`); extracted `computeBreathAbilityDamageCount` SPOC (`Math.ceil(tier / divisor)`), restricted *Entangling Exhalation* to damaging breaths, preserved stronger existing SR/DR in `syncEntityDragonAgeTier`, guarded breath cooldown prior to Standard Action spend, and updated Quickcast/regression suites across all 5 Phase E test files + `docs/{ARCHITECTURE,DECISIONS,MILESTONES}.md`.

## ✅ Milestone 198 (Phase F): Advanced Track 6 Spells, Reactive Interrupt UX & End-to-End Level-20 Benchmark Suite (Completed — 198.1–198.5)

### ✅ Milestone 198.1 (Phase F.1): Reactive Interception, Contingency Watchers & Dual-Mode Reaction UX (Completed)

- [x] **Dual-Mode Reaction Policies & Tier 1 `PendingReactionPrompt` (`actor_components.types.ts`, `game-state.types.ts`, `autopause.constants.ts`, `auto_pause.ts`, `immediate_reactions.ts`, `counterspell_interrupt.ts`, `DnD35eSheetAttacksCol.tsx`)**: Extend `ImmediateReactionPolicy` with `mode: 'auto_trigger' | 'auto_pause_prompt' | 'pre_arm_next_roll'` and triggers `'on_lethal_hp_threshold' | 'on_skill_check' | 'on_any_save'`; add generic Tier 1 `GameState.pendingReactionPrompt` + `'reaction_opportunity'` RTwP auto-pause + `resolvePendingReactionPrompt` continuation SPOC across Turn-Based and RTwP.
- [x] **Lethal-HP Contingency Watchers, Death-Threshold Suppression & *Diehard* (`dnd35e_combat_adapter.ts`, `damage_vitality.ts`, `dnd35e_active_effects.ts`, `dnd35e_turn_budget.ts`, `spell_cast_units.ts`)**: Wire pre-death SPOC `evaluateLethalDamageInterception` for *Fortunate Fate* (auto-discharging full *Heal* `min(150, 10*CL)` + condition cure before `ComponentType.Death`) and *Delay Death* (`suppress_hp_death_threshold` ruleOverride + expiry vitality re-check in `onDnD35eStatusEffectExpired` + *Diehard* conscious-below-`-9` handling).
- [x] **Dischargeable Buffs & Live-DAG *Lliira's Blessing* Retry (`saving_throw_resolver.ts`, `dnd35e_lifecycle_adapter.ts`, `skill_verb_helpers.ts`, `floor_hazard_resolver.ts`)**: Add stateful `resolveActorSkillCheckWithReactions` SPOC for `on_skill_check` / Pre-Arm discharge (*Divine Insight*) and `on_any_save` / `before_any_attack` discharge (*Visions of the Future*); pass live DAG save modifiers into `processPendingSaveRetryOnTurnStart` (*Lliira's Blessing*).

### ✅ Milestone 198.2 (Phase F.2): Track 6.1 & 6.2 Engine Primitives & Declarative Spells (Completed)

- [x] **Real `Spell Turning` Level-Pool SPOC & Personal Modal Spell `toggleGroup` (`magic/spell_turning.ts`, `spell_cast_resolver.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_ui_hotbar.ts`)**: Implement real `reflects_targeted_spells` level-pool tracking (`1d4+6` for *Spell Turning*, `1d4+3` for *Holy Star* Mode 1) with full reflection, partial-turn resistance, and turning resonance; project personal active spell `toggleGroup` modes (*Holy Star* 3 modes + 90-ft Fire Bolt ray) onto the stance bar & DAG.
- [x] **Multi-Cast Prepared Slots, Position Swap, Item-Overlay On-Hit Triggers, `Brilliant Energy` & Relational Deity Tags (`dnd35e.types.ts`, `spell_cast_helpers.ts`, `spell_subtarget.ts`, `spell_cast_effects.ts`, `item_components.types.ts`, `combat_exchange_pipeline.ts`, `retaliation_resolver.ts`, `spell_aura_resolver.ts`)**: Add `preparedSlots[].remainingCasts` + `spell_slot_multiply` (*Triadspell*); generic `swap_positions` (*Protective Interposition*); extend `ItemOverlayTriggerDescriptor` for Phase 3 melee hits & Phase 4 armor/shield retaliation (*Sacred Item*); pass `brilliant_energy` `effectTags` into defender DAG & skip undead/constructs/objects (*Brilliant Aura*); inject `relation:same_deity` / `relation:different_deity` / `relation:wears_caster_holy_symbol` tags (*Hand of the Faithful*, *Recitation*).
- [x] **Author All 9 Track 6.1–6.2 Spell JSONs (`fortunate_fate`, `delay_death`, `triadspell`, `protective_interposition`, `holy_star`, `visions_of_the_future`, `sacred_item`, `brilliant_aura`, `hand_of_the_faithful`)**: Register in `SPELL_IDS` & verify with unit + live-pipeline tests.

### ✅ Milestone 198.3 (Phase F.3): Track 6.3 & 6.4 Engine Primitives, Remaining Spells & Legacy Spell Fixes (Completed)

- [x] **Active Spell Immunities/Energy Resistances in DAG, Fast Healing, Weapon-Damage Halving, Spell Breaths, Slippery Fields & Multi-Ray Healing (`dnd35e_dag_adapter.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_lifecycle_adapter.ts`, `dragon_tier_effects.ts`, `breath_weapon_resolver.ts`, `floor_hazard_resolver.ts`, `spell_cast_effects.ts`)**: Project active spell `immunities` & dynamic CL-scaled `energyResistances` in `evaluateDnD35eEntityDAGInternal` and evaluate defender DAG before `mitigateIncomingDamage`; add turn-start `fast_healing` tick via `applyDnD35eHealingToActor` (*Mass Lesser Vigor*); enforce `halves_weapon_damage` (*Sublime Revelry*); project spell-granted breath modes into `resolveActorBreathWeaponModes` (*Dragon Breath*); add declarative `slipperyBalanceDc` on `FieldComponent` (*Ice Slick* + *Grease*); support `projectileCountScaling` on `healing` units (*Irian's Light*) and ongoing catch-on-fire burn riders (*Lava Missile*).
- [x] **Author 19 Remaining Track 6.3–6.4 Spells + 2 Summon Mount Races + 4 Legacy Spell Fixes**: Author `elation`, `recitation`, `lesser_holy_transformation`, `righteous_wrath_of_the_faithful`, `dragon_breath`, `mass_lesser_vigor`, `sublime_revelry`, `snowshoes`, `delay_disease`, `delay_poison`, `mass_resist_energy`, `superior_resistance`, `mass_death_ward`, `ice_slick`, `lava_missile`, `shivering_touch`, `irians_light`, `divine_insight`, `valiant_steed` plus `races/{pegasus,unicorn}.json` (`isPlayableRace: false`), and patch pre-existing `resist_energy`, `heroes_feast`, `holy_word`, and `grease`.

### ✅ Milestone 198.4 (Phase F.4): End-to-End Level-20 Triel / Remi / Myn Benchmark Suite & Final Verification (Completed)

- [x] **Authentic Level-20 Triel / Remi / Myn Live-Pipeline Regression Suite (`tests/phase51_phaseF4_l20_benchmark.test.tsx`)**: Built Triel Fitheaben (L20), Remi (Celestial Raven Harrier), and Myn (RAW-legal Dragon Cohort ECL 21 -> ACL 18) via `applyCharacterCreationToPlayer` + chronological `applyLevelUpToActor` + real workbench enchanting & item equipping; fixed DMG p. 176 entry-only PrC prerequisite checks (`builder_hydrator_levelup.ts`, `builder_levelup_validation.ts`, `DnD35eLevelUpClassStep.tsx`) and Tier 2 merged-registry metamagic rod lookup (`spell_cast_helpers.ts`); verified BAB, AC, saves, CL 20, dual turning pools (non-stacking Nightsticks), DMM Persist, Lesser Extend Rod, Crusader maneuvers + Steely Resolve 5 two-phase drain, *Blink Shirt*, vows/exalted feats, breath weapons, PLAs, all Track 6.1–6.4 spells, dual-mode reactive interrupts across TB & RTwP, full Preact UI SSR, and full 8-stage `./verify.sh` + doc/SSOT parity.

### ✅ Milestone 198.5 (Phase F.5): Milestone 198 Audit Remediation, True Prompt Suspension/Replay & Declarative Status Suspension (Completed)

- [x] **True `auto_pause_prompt` Suspension/Continuation, Multi-Reactor `reactorId` & Real On-Turn Immediate Action Tracking (`game-state.types.ts`, `lifecycle.system.ts`, `dnd35e_turn_budget.ts`, `immediate_reactions.ts`, `lethal_interception.ts`, `counterspell_interrupt.ts`, `pending_reaction_resolver.ts`, `dnd35e_combat_adapter.ts`, `saving_throw_resolver.ts`, `skill_verb_helpers.ts`)**: Added `GameState.activeTurnEntityId` + `isEntityCurrentlyOnTurn` SPOC so immediate actions correctly enforce Swift budget when on-turn vs next-turn Swift debt off-turn; scoped multi-reactor prompt `optionId`s + `PendingReactionOption.reactorId`; implemented true suspension and Accept/Decline replay for melee attacks (including *Abrupt Jaunt* blink-out-of-reach miss), saving throws, and skill checks; switched unconfigured player/companion dischargeable wards to safe `'pre_arm_next_roll'` default; enabled *Divine Insight* discharge on Take 10 / Take 20.
- [x] **Rule #12/#21/#23 Compliance, Declarative *Delay Poison*/*Delay Disease* Suspension & Edge-Case Hardening (`protocol_keys.constants.ts`, `stacking_engine.ts`, `combat_exchange_pipeline.ts`, `attack_routine.ts`, `spell_cast_helpers.ts`, `dnd35e_active_effects.ts`, `dnd35e_lifecycle_adapter.ts`, `spell_cast_effects.ts`, `spell_cast_resolver.ts`, `status-effect.system.ts`, `dnd35e_ruleset.ts`, `invariant_enforcement.ts`, `hand_of_the_faithful.json`, `delay_poison.json`, `delay_disease.json`, `tests/phase51_phaseF5_audit_remediation.test.ts`)**: Replaced raw `'brilliant_energy'` literals with `DR_BYPASS_KEY.BrilliantEnergy`, removed `holy_symbol`/`delay_death` content-ID checks, replaced magic numbers with named constants, routed *Delay Death* expiry through `evaluateLethalDamageInterception` and *Irian's Light* undead rays through `resolveAttackRoll` SPOC, added `canFootprintOccupySwapDestination` bounds/occupancy check in `swap_positions`, implemented live DAG + caster spell DC in `evaluateActorAuraEntrySaves` (`targetRole: 'area_occupant'` on *Hand of the Faithful*), narrowed *Sublime Revelry* to weapon/attack tags, fixed *Lliira's Blessing* retry to revoke `sourcePath` modifiers and `linkedConditionId`s, implemented generic `suspend_status_tag:<tag>` status suspension in `status-effect.system.ts` with live DAG immunity checks on secondary saves, removed stray asset file, fixed `docs/{ARCHITECTURE,DECISIONS}.md` paths, and verified 11 new live-pipeline regression tests across all 8 `./verify.sh` stages (`596 pass, 0 fail`).

---

# ✅ Phase 52 (Temporary Hygiene Phase): Full Protocol Key Registry Migration & Legacy Literal Sweep (Completed)

Follow-up hygiene sweep to finish migrating any remaining legacy raw string literals across minor Console and Cartridge call sites onto the canonical `as const` Protocol Key Registries established in Milestone 194.2 (`src/constants/protocol_keys.constants.ts` and `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`), ensuring zero straggling protocol string literals remain anywhere in `src/`.

## ✅ Milestone 199: Complete Remaining Legacy Protocol Literal Sweep & Extended Validator Parity (Completed)

- [x] **Remaining Tier 2 Cartridge Trait & Tag Literal Sweep**: Audited and migrated all 25 remaining minor/legacy raw `'trait:*'`, `'type:*'`, `'subtype:*'`, `'feature:*'`, `'status:*'`, `'armor:*'`, and `'alignment:*'` literals across `semantic_tags.ts`, `semantic_tags_context.ts`, `floor_hazard_resolver.ts`, `combat_exchange_phases.ts`, `combat_exchange_pipeline.ts`, `bull_rush_resolver.ts`, `dag_resolver.ts`, `invariant_enforcement.ts`, `dnd35e_ruleset.ts`, `races.ts`, `flanking_graph.ts`, `attack_routine.ts`, `breath_weapon_resolver.ts`, `counterspell_interrupt.ts`, `spell_cast_resolver.ts`, `ledger_features_spells.ts`, `builder_draft_prereq_context.ts`, `builder_prereq_proficiencies.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_dag_adapter.ts`, `charge_resolver.ts`, `spell_cast_effects.ts`, `light_exposure.ts`, `dnd35e_system.types.ts`, and `templates.ts` onto `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`.
- [x] **Convert Pre-Existing Range-Bucketed HD Scaling (`hdTieredScaling` / `advancementByHd`) to HD-by-HD Matrices**: Replaced legacy `DnD35AdvancementRangeSchema` / `advancementRanges` and `DnD35TemplateHdTierSchema` / `hdTieredScaling` with `DnD35AdvancementHdEntrySchema` (`advancementByHd`) and `DnD35TemplateHdMatrixEntrySchema` (`hdScalingByHd`); authored explicit 1–20 HD matrices in `templates/celestial.json` and `templates/fiendish.json` (fixing SRD Fiendish `DR 10/magic` at `12+ HD` and removing non-SRD `"evil"` subtype); updated `syncAppliedTemplatesForTotalHd` SPOC to dynamically re-sync template DR and energy resistances across level-up and level drain; authored explicit `advancementByHd` matrices in `races/{ogre,owlbear,wolf}.json` and stripped empty `"advancementRanges": []` from 72 race JSONs.
- [x] **Extended Tier 1 & Tier 2 Validator Cross-Checks**: Expanded `scripts/run-validator.ts` (`validateRulesetDiskParity`) to validate `hdScalingByHd` DR bypass tags and recursively cross-check all `trait:*`, `armor:*`, `load:*`, `alignment:*`, `lang:*`, and `bypass:*` tags across ruleset JSONs against `VALID_DND35E_*_TAGS`, `VALID_DR_BYPASS_KEYS`, and `isValidConsoleLangTag()`, fixing non-canonical `"armor:restful"` in `item_enhancements.json`.
- [x] **ESLint AST Guardrail & Live-Pipeline Regression Suite**: Added a `no-restricted-syntax` override in `.eslintrc.cjs` banning raw `Literal[value=/^(bypass|natural_limb|item_ability|pool):/]` strings in `src/**/*.ts(x)` outside `protocol_keys.constants.ts`, updated SSOT registries (`docs/ssot/ssot_dnd35e.json` + `docs/SSOT_DND35E.md`), and verified via `tests/phase52_m199_protocol_hygiene.test.ts` and `./verify.sh`.

---

## ✅ Milestone 200: Player Resource-Exhaustion & Blocked-Action Sprite Feedback + Pre-Action Affordability SPOC (Completed)

Ensure that when a player attempts an action they lack resources for (e.g., bump-attacking with 0 Standard actions remaining, casting without slots, moving with 0 ft remaining) or attempts a blocked action (e.g., *Total Defense* melee lock, out-of-reach target, obstacle/wall bump), the engine preserves determinism (`ROT.RNG`), skips invalid off-turn reactions, logs cleanly to the Chronicle, and renders plain unstyled text atop the player's sprite so feedback remains unmistakable even when the Chronicle Log is folded.

- [x] **SPOC #1 — Tier 1 Deterministic Feedback & Above-Actor VFX Primitive (`src/systems/feedback.system.ts`, `game-state.types.ts`, `viewport_snapshot.types.ts`, `viewport_snapshot.ts`, `vfx_overlay.ui.ts`, `layout.css`)**: Added optional `anchor?: 'center' | 'above_actor'` and `dedupeKey?: string` fields to `VisualEffect` / `VisualEffectDTO`; created `addAboveActorFloatingText` and `reportActorActionBlocked` using a deterministic monotonic counter (zero `ROT.RNG` consumption), multi-tile `Footprint` top-center anchoring, held-key `dedupeKey` replacement, and plain unstyled `.visual-effect--above-actor` typography (`white-space: nowrap`, no pill/border chrome).
- [x] **SPOC #2 & #3 — Structured Pre-Action Affordability Gate & Action-Cost Reason Unification (`ruleset.types.ts`, `lifecycle.system.ts`, `intent_cost_resolver.ts`, `action_economy.ts`, `dnd35e_turn_budget.ts`, `dnd35e_lifecycle_adapter.ts`, `dnd35e_ruleset.ts`, `item_activation.ts`)**: Extended `consumeActionCostFromBudget` with structured short labels (`"No Standard Action"`, `"No Move Action"`, `"No Swift Action"`, `"No Full-Round Action"`) in `action_economy.ts`; removed duplicate budget helper in `item_activation.ts`; extended `RulesetContract` / `lifecycle.system.ts` with `evaluateActorIntentAffordability` (`canActorPerformIntent` becomes a `.allowed` wrapper); gated actor intents pre-dispatch in `applyIntentWithCost` so unaffordable Console actions (`PickUp`, `EquipItem`, `UnequipItem`, `Apply`, `Interact`, 0-ft `Move`) reject with unified sprite + log feedback instead of mutating state or prematurely calling `clearBudgetAndEndRound`.
- [x] **SPOC #4 — Fix Bump-Attack Budget, Reaction Ordering & Structural Strike Check (`dnd35e_combat_adapter.ts`, `movement.system.ts`, `apply.system.ts`, `zap.system.ts`)**: Enforced `canAttack` and `actionBudget.standardRemaining >= 1` **before** `evaluateOffTurnImmediateReactions` (preventing spurious *Abrupt Jaunt* reactions on unaffordable attacks) and **before** `applySrdObjectAttackDamage` on structural objects; routed bump-attack, blocked movement (`Ouch! You bumped into ...`, `Something is in the way.`), `Total Defense`, `Out of Reach`, empty/unusable target failures, and `0`-charge wand zaps through `reportActorActionBlocked`.
- [x] **Unify Tier 2 D&D 3.5e Resource-Exhaustion & Blocked-Action Callers (`maneuver_resolver.ts`, `pool_ability_resolver.ts`, `spell_cast_resolver.ts`, `spell_cast_helpers.ts`, `charge_resolver.ts`, `channel_spell.ts`, `harrier_orders.ts`, `psionics_resolver.ts`, `incarnum.ts`, `item_activation.ts`, `dnd35e_ruleset.ts`)**: Routed missing action budget, empty spell slots/fuel, exhausted pool/item charges, ungranted maneuver attempts, psionics/incarnum budget or pool failures, and blocked charges through `reportActorActionBlocked` with compact head-text labels.
- [x] **Authentic Live-Pipeline Verification (`Rule #22`) & SSOT Parity**: Added `tests/phase52_m200_action_feedback.test.ts` proving unaffordable actions leave `ROT.RNG` untouched, do not fire `before_melee_attack` immediate reactions or damage structural objects, preserve remaining Swift actions, emit `dedupeKey`-deduplicated `above_actor` `visualEffects` + Chronicle log entries, anchor multi-tile `Footprint` actors at top-center, updated `docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_CONSOLE.md`, and `docs/SSOT_DND35E.md`, and verified all 8 stages of `./verify.sh`.

---

# 🌿 Phase 53: Post-M200 Five Pillars — Data-Driven Registries, Agency, Schedules & Unified Friendly-Fire (Pillar 2 + Foundation)

Establish the data-driven registries (`JobType`, `Occupation`, `NeedDefinition`, `PreferencesComponent`), eliminate pre-existing `Rule #21` & `Rule #23` psychology/social/labor debt, upgrade `ai.system.ts` to backward-compatible Utility AI with modulo-hour/calendar `ScheduleComponent` and analytical LOD catch-up, and unify friendly-fire resolution and AI dispositions across all 6 combat/spell/projectile pipelines per `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§J`, `§L`, `§N`, `§R`, `§S`).

## ✅ Milestone 201: Save Versioning, Psychology SPOC Consolidation & Open `NeedDefinition` / `JobType` / `Occupation` Registries (Completed)

Eliminate the split-brain thought writer (`recordThought` vs `addTimedThought`), facet-name drift, and closed `LaborKind` / `DesignationKind` unions identified in `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§J.1`, `§J.3`, `§J.4`, `§L.3`, `§N.1`) before layering new life-sim components.

- [x] **Save Schema Versioning & Migration Runner (`src/core/save.ts`, `src/constants/save.constants.ts`, `src/types/game-state.types.ts`)**: Added `CURRENT_SAVE_SCHEMA_VERSION = 1`, `saveSchemaVersion`, and `migrateSerializedGameState` to `src/core/save.ts` (`§J.4`, `§N.3`), extended `collectOwnedEntityIds` / `collectExtraReferencedEntityIds` and `computeSafeNextEntityId` hooks for upcoming graph/household references, and enforced save-size budget guardrails (`MAX_SAVE_SIZE_BYTES` + `measureSaveSizeBytes` + `pruneExpiredThoughtsFromState`).
- [x] **Consolidate Thought & Psychology SPOC (`src/core/loader.ts`, `src/systems/personality.system.ts`, `src/systems/psychology/thoughts.system.ts`, `src/utils/psychology_facets.ts`, `public/data/campaigns/*/personality_generation.json`)**: Fixed `loadCampaign` (`loader.ts`) omitting `personality_generation.json`; deleted duplicate untimed `personality.system.ts:recordThought` (`Rule #23`, `§J.1`, `§R.2 #4`) so all combat/indignity thought emission routes through `thoughts.system.ts:addTimedThought` + `recalculateActorMood` with declarative `deedTags`; replaced literal facet/trait keys across `thoughts.system.ts`, `personality.system.ts`, `social.system.ts`, and `utils/trade.ts` with declarative `rules.psychology` `facetBindings` / `valueTagBindings` / `socialTraitModifiers` and added `shroudgarde/personality_generation.json`.
- [x] **Declarative `NeedDefinition` Registry (`src/systems/psychology/needs.system.ts`, `src/types/campaign/meta.ts`, `public/data/campaigns/default/need_definitions.json`)**: Replaced the hardcoded 6-need logic in `createNeedsComponentForActor` and `processActorNeedsTick` (`§J.1`, `§S.1 #6`) with the open `NeedDefinition` registry (`need_definitions.json` + `rules.psychology.needDefinitions`), preserving the 6 canonical defaults (`rest, nourishment, shelter, comfort, social, safety`), supporting opt-in custom needs with declarative `thoughtTriggers[]`, and skipping `nourishment`/`rest`/`comfort` for `type:undead` / `type:construct` via `exemptTagsAny`.
- [x] **Evict Closed `LaborKind` & `DesignationKind` Unions (`src/types/colony.types.ts`, `src/constants/verbs.constants.ts`, `src/systems/labor/job_registry.ts`, `src/systems/labor/workshop.system.ts`, `src/systems/labor/designation.system.ts`)**: Generalized `LaborKind`, `DesignationKind`, and `Verb` (`KnownVerb | (string & NonNullable<unknown>)`) into open data-driven IDs validated against Tier 3 `job_types.json` and `occupations.json` (`resolveJobTypes`, `validateDesignationWithJobType`, `buildInitialLaborProfile`), removed `DEFAULT_CRAFTING_RECIPES` from `workshop.system.ts`, and added `occupationId`, `primaryJobTypeId`, and `hobbyId` on `LaborProfileComponent` (`§O.2`, `§Q #1`).
- [x] **Intrinsic `PreferencesComponent` & 3-Layer Seeded Generator (`src/types/components/actor_components.types.ts`, `src/systems/psychology/preferences.system.ts`, `src/types/ruleset.types.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`)**: Implemented `PreferencesComponent` (`tagAffinities`, `tabooTags`, `attractionTags`, `excludedAttractionTags` per `§K.2`, `§R.3 #4`) and 3-layer seeded `generateActorPreferences` (`species -> culture -> individual`) from `preference_pools.json`; wired per-campaign `rules.workRate` (`WorkRateConfigSchema`), `computeFocusWorkRateMultiplier`, `computeCampaignCraftingStepGain`, and `RulesetContract.evaluateStatModifierTotal('work_rate_multiplier')` (`Rule #17`, `§L.3`).
- [x] **Validator, Editor, Prompt-Kit, SSOT & Live-Pipeline Verification (`src/editor/validator/entity.validator.ts`, `src/editor/campaign_validator.ts`, `scripts/generate-ai-prompt-kit.ts`, `tests/phase53_m201_registries_psychology_spoc.test.ts`)**: Registered `needDefinitions`, `jobTypes`, `occupations`, and `preferencePools` across editor configs, `reference_index.ts`, `ui_utils.ts`, campaign validators, and `generate-ai-prompt-kit.ts`; updated `docs/ssot/ssot_console.json`; verified all features via `Rule #22` live-pipeline tests and all 8 stages of `./verify.sh`.

## ✅ Milestone 202: Utility AI Response Curves, `ScheduleComponent`, Place Tags & Analytical LOD Catch-Up (Completed)

Give every NPC autonomous daily routines and explainable multi-consideration goal selection without per-turn offscreen CPU cost (`docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` `§L.1`, `§L.2`, `§R.2 #6`, `§R.3 #3`, `§S.1 #7`).

- [x] **Backward-Compatible Utility AI Scorer (`src/systems/ai.system.ts`, `src/constants/schedule.constants.ts`, `src/types/campaign/entity.ts`)**: Extended `AIBehaviorEntrySchema` (`§L.1`) with optional `considerations: UtilityConsideration[]` across all 11 `UtilityConsiderationKind` inputs (`need_deficit`, `hp_ratio`, `schedule_match`, `threat_proximity`, `ally_hp_low`, `bond_present`, `trait_tag`, `facet_value`, `place_tag_match`, `cohesion`, `has_available_job`), 4 response curves (`linear`, `quadratic`, `logistic`, `threshold` + `invert`), additive weighted scoring, and activity hysteresis (`hysteresisBonus`), while keeping legacy `weightModifiers` profiles 100% compatible.
- [x] **Modulo-Hour & Calendar-Override `ScheduleComponent` (`src/types/components/actor_components.types.ts`, `src/systems/schedule.system.ts`, `src/systems/world_clock.system.ts`)**: Implemented `ScheduleComponent`, `ScheduleTemplate`, & `ScheduleBlockSpec` (`§L.2`, `§O.5`, `§O.7`, `§S.1 #7`) supporting wrap-around `startHour..endHour` windows, modulo `everyHours` intervals, diurnal phase aliases (`dawn`, `day`, `dusk`, `night` resolved from `rules.worldClock.phases`), `seasons`, cyclic `WeekdayKind` (`getWeekdayForDay`), and `rules.calendarFestivals` date overrides, hydrated from `schedules.json` with `scheduleOverrides > scheduleId > occupation.defaultScheduleTemplateId` precedence.
- [x] **Unified Place-Tag Binding & Routine Behaviors (`src/systems/labor/job_blackboard.ts`, `src/ai/pathfinding_hpa.ts`, `src/ai/routine.behavior.ts`, `src/ai/labor.behavior.ts`)**: Indexed area `place:*` anchors (`place:home`, `place:workplace`, `place:tavern`, `place:shrine`, `place:shop`, `place:patrol_route` per `§R.2 #2`) in `ColonyState.placeAnchors`, extracted the shared 3D HPA* stepping SPOC `computeHpaStepForActor` (`Rule #23`), and implemented `selectRoutineActionWithState` / `routineBehavior` (`Work`, `Eat`, `Worship`, `Sleep`, `Patrol`, `Socialize`, `Leisure`, and declarative `block.applyVerb`).
- [x] **Analytical Schedule Catch-Up SPOC (`src/systems/physics/chunk_catchup.ts`, `src/systems/psychology/needs.system.ts`, `chunk_streaming.ts`, `map.system.ts`, `world_time_skip.ts`)**: Implemented monotonic `NeedsComponent.lastSyncTurn` (`syncActorNeedsToTurn`) and `applyAnalyticalActorCatchUp` (`§J.4`, `§L.2`, `§R.2 #6`) at all 3 wake boundaries (`advanceWorldTimeBulk`, `processChangeAreaIntent`, `updateStreamingWorldWindow`) so offscreen (`!isTileKeyInFov`) actors analytically advance needs/mood and relocate to their scheduled `placeTag` anchor in $O(1)$ without teleporting in-FOV actors.
- [x] **AI Decision Inspector in Developer Debug Overlay & Live Tests (`src/rendering/ui/modals/DebugOverlay.tsx`, `src/core/save.ts`, `tests/phase53_m202_utility_ai_schedules.test.ts`)**: Exposed transient `AIComponent.lastUtilitySnapshot` and `ScheduleComponent` state in the Developer Debug Overlay (`debugModeEnabled`, `§S.1 #11`), stripped transient snapshots during `serializeGameState`, updated editor/validators/prompt-kit/SSOT (`ssot_console.json`), and verified diurnal routines, 3D HPA* navigation, need interrupts, and 3-boundary offscreen catch-up in `default` and `shroudgarde`.

## ✅ Milestone 203: Unified Friendly-Fire Policy SPOC, AI Dispositions & Ally-Hit Reactions (Completed)

Consolidate the 6 divergent friendly-fire implementations audited in `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§J.2`, `§L.4`, `§N.1`, `§S.1 #12`, `§S.2 #5`) into one Tier 1 SPOC with Tier 2 D&D 3.5e RAW defaults.

- [x] **Canonical Friendly-Fire Policy SPOC (`src/systems/combat/friendly_fire.ts`, `src/constants/friendly_fire.constants.ts`, `src/types/campaign/meta.ts`, `src/types/ruleset.types.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`)**: Created `resolveEffectiveFriendlyFirePolicy`, `canAttackHarmTarget`, `predictFriendlyFireExposure`, `resolveActorFriendlyFireDisposition`, `evaluateDispositionAllowsAttack`, and `evaluateTargetingModeFriendlyFire`, evaluating precedence: campaign `rules.combat.friendlyFirePolicy` → `RulesetContract.resolveFriendlyFirePolicy?` (`dnd35e` default `'aoe_only'`) → `DEFAULT_CONSOLE_FRIENDLY_FIRE_POLICY`, while honoring declarative `skipAllies` (Judicious Spell / ally-exempt bursts), `isOffensive`, `isExplicitTarget`, and `allowSelfHit`.
- [x] **Wire All 6 Core + 2 Audit Combat, Breath, Spell, Zap, Projectile, Psionics & Pool Pipelines (`target_category_filter.ts`, `spell_cast_resolver.ts`, `breath_weapon_resolver.ts`, `combat_exchange_phases.ts`, `spatial_effects.ts`, `zap.system.ts`, `projectile.system.ts`, `psionics_resolver.ts`, `pool_ability_resolver.ts`)**: Routed all 8 AoE, breath, cleave, beam/cone, bolt, thrown projectile, psionic, and resource-pool burst pipelines through `canAttackHarmTarget`, fixing 3.5e breath weapons ignoring allies and adding policy-aware line-of-fire interception for bolts and thrown projectiles.
- [x] **AI Friendly-Fire Dispositions & Diegetic Targeting Cursor Warnings (`src/ai/spell.behavior.ts`, `src/ai/ranged.behavior.ts`, `src/systems/ai.system.ts`, `src/rendering/tactical_snapshot.ts`, `src/rendering/viewport_snapshot.ts`, `src/rendering/ui/tactical_overlay.ui.ts`, `src/rendering/ui/dnd35e_spell_cast_ui.ts`)**: Replaced inline `wouldAbilityHarmFriendlies` and guarded ranged spells/throws with `predictFriendlyFireExposure` + `evaluateDispositionAllowsAttack` across `cautious`, `pragmatic` (2:1), `reckless`, and `fanatic` dispositions (plus automatic `confused`/`berserk` reckless overrides), and surfaced diegetic `!` warnings on both Tactical Overlay canvas and ASCII/ROT targeting cursors.
- [x] **Inline-Damage Stabilization Fix, Ally-Hit Reaction Hook & Live Tests (`src/core/loop/intent_cost_resolver.ts`, `src/core/state_stabilizer.ts`, `src/systems/reputation.system.ts`, `tests/phase53_m203_friendly_fire_spoc.test.ts`)**: Captured `preDispatchEventCount` before `dispatchAction` so inline D&D 3.5e `EntityDamaged` events trigger `processReputationOnDamageEvents`; emitted `'act:friendly_fire'`, `ThoughtSlot.HitByFriendlyFire`, relationship axis shifts, overhead floating barks, and the 3-strike / severe-hit companion escalation curve; updated SSOT & verified all 8 stages of `./verify.sh`.

---

# 💞 Phase 54: Post-M200 Five Pillars — Sparse Social Graph, 4-Quadrant Romance/Intimacy, Composable Procedural Dialogue & Diegetic Deeds (Pillar 1A)

Replace player-only `MemoryComponent.relationshipAxes` with a sparse pairwise `SocialGraphComponent`, add the timed explainable `OpinionModifier` ledger, implement the 4-quadrant interpersonal matrix (`affection` $\times$ `attraction` $\times$ `resentment`/`fear`) with Cartridge-conditioned multi-dimensional exclusivity, build the composable procedural dialogue & universal NPC interaction engine (*Solasta* / *Wizardry 8* / *Elona+* / Elan Ruskin GDC 2012 Context-Query & *Wildermyth*/*Tracery* slot grammars), and unify crimes, deity taboos, vows, secrets, and hooks under `evaluateWitnessedDeed` per `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§K`, `§O.3`–`§O.6`, `§P`, `§Q`, `§R`, `§S`, `§T`).

## ✅ Milestone 204: Sparse Pairwise `SocialGraphComponent`, `OpinionModifier` Ledger, Grudge Interop & Deceased Soul Archive (Completed)

- [x] **Sparse Pairwise `SocialGraphComponent`, Strict Save Schema v2 & Legacy Eviction (`src/types/components/actor_components.types.ts`, `src/constants/social.constants.ts`, `src/systems/social/social_graph.system.ts`, `src/core/save.ts`)**: Implemented `SocialGraphComponent`, `DirectedSocialEdge`, `OpinionModifierEntry` (with stacking & linear daily decay via `getTurnsPerDay`), `BondSlotRecord`, `DeceasedSocialTargetRecord`, and `DiscoveredSocialInsightRecord`; permanently evicted player-only `MemoryComponent.relationshipAxes` and migrated `utils/trade.ts`, `trigger/social.ts`, `trigger/social_consequences.ts`, `social.system.ts`, `reputation.system.ts`, `ai.system.ts`, and `inspect_tooltip.ts`; bumped `CURRENT_SAVE_SCHEMA_VERSION = 2` (`MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2`) with `IncompatibleSaveVersionError` and save-time pruning/ID-collision protection.
- [x] **Derived Opinion Score, 4-Quadrant Matrix & Declarative Cartridge-Moldable Grudge ↔ Attitude Interoperability (`src/systems/social/opinion_calculator.ts`, `src/utils/faction.ts`, `src/systems/map.system.ts`, `src/core/auto_pause_signals.ts`)**: Implemented `computeDirectedOpinion(state, observerId, targetId)`, `resolveInterpersonalQuadrant`, `resolveEffectiveGrudgePolicy` (Console defaults → `rules.social` → Cartridge `RulesetContract.resolveGrudgePolicy?`), `resolveEffectiveActorAttitude` (preserving explicitly authored non-neutral `AttitudeComponent` values and applying single-step grudge penalty without double-penalizing), and `reconcileGrudgeIfForgiven`; unified `getFactionRelation`/`isHostile`, visible hostile FOV queries, and auto-pause spotting through `resolveEffectiveActorAttitude` while syncing witnessed crimes and D&D 3.5e Diplomacy checks (`applyDnD35eDiplomacyAttitudeShift` + `TradeModal.tsx`) directly with `SocialGraphComponent`.
- [x] **D&D 3.5e Attitude Projection, Social Insight, Afterlife & Resurrection Hygiene (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/systems/deceased_archive.system.ts`, `src/systems/death.system.ts`, `src/systems/corpse.system.ts`)**: Implemented `projectAttitudeFromOpinion` (with declarative `attitudeFloor` & strict `sourceOnly` on `charmed`/`dominated`/`fascinated`/`calmed` condition JSONs), `resolveDnD35eGrudgePolicy`, `evaluateSocialInsightAccess`, `resolveActorDeathDisposition` (Great Wheel/deity afterlife routing, summoned banishment, `soul_destroyed`, `phylactery_reforming`), normalized `GameState.deceasedActors` archival (stripping transient `StatusEffects`, traversing active + dormant areas + streaming `evictedChunkEntities` + deceased archives), exact-EntityId `restoreDeceasedActorToWorld` (cleaning cross-area dormant corpses), and `RulesetContract.onActorResurrected` (`sanitizeDnD35eResurrectedActor`).
- [x] **Cartridge-Gated Diegetic Tooltip, Developer Debug Overlay & Live Tests (`src/rendering/inspect_tooltip.ts`, `src/rendering/ui/modals/DebugOverlay.tsx`, `src/core/session/session_dom.ts`, `tests/phase54_m204_social_graph_opinion.test.tsx`)**: Surfaced Cartridge-gated diegetic disposition (`canSeeDisposition`), impressions, visible bonds, label-only key motives, and public `(Deceased)` ties in Look/Inspect tooltips while exposing raw opinion breakdowns, `[SECRET]` bonds, deceased memorials, and the Deceased Soul Archive inside `DebugOverlay.tsx`, plus explicit Incompatible Save Version UI alerts and `discoveredInsights` save pruning; verified all 8 stages of `./verify.sh`.

## ✅ Milestone 205: Declarative `SocialAction` Registry, Composable Procedural Dialogue Engine (`§T`), Multi-Dimensional Exclusivity & `rules.lifeSim` Tone Layering (Completed)

- [x] **Unified `executeSocialAction` SPOC & `social_actions.json` (`src/systems/social/social_action_executor.ts`, `src/systems/social.system.ts`, `src/types/campaign/social.ts`)**: Replaced hardcoded `'intimidate' | 'persuade' | 'feint'` branches and `'fearsome' | 'charismatic'` trait checks in `social.system.ts` with declarative `SocialActionDefinition` execution (`chat, compliment, insult, gift, share_meal, joke, flirt, confess, propose, break_up, console, boast, intimidate, persuade, feint, spend_the_night, soothe_beast`) routed from dialogue options, world `ApplyIntent` verbs, and `SocialAction` trigger consequences, honoring URR-style `patienceCost`, hourly patience recovery, cooldowns, preference tag matching (`gift_loved` vs `gift_disliked`), and AwSW-style encounter positive momentum gating.
- [x] **Universal Dynamic Dialogue Hub Synthesizer (`src/systems/dialogue.system.ts`, `src/actions/dialogue.actions.ts`, `src/rendering/ui/modals/DialogueModal.tsx`, `src/core/input/modal_input.ts`)**: Replaced the static `"They have nothing to say."` fallback with the Stage 1 Dynamic Dialogue Tree Topology Synthesizer, generating a context-sensitive `__procedural_hub__` for any living, conscious, non-hostile actor (and merging a `[Social & Personal...]` branch into authored static dialogue trees unless `suppressProceduralHub: true`) covering social/skill actions, inventory gift submenus, services (`[Trade / Barter]`), and non-speaking creature interactions (`nonVerbal: true` options `Soothe Beast`, `Offer Food / Gift`, `Intimidate`, `Leave` that unlock full makeup-driven dialogue under *Speak with Animals / Plants*), while filtering `condition`-gated options inside `DialogueModal.tsx` and `modal_input.ts`.
- [x] **Ruskin Fuzzy Pattern Matching & Slot-Grammar Line Composer (`src/systems/social/procedural_dialogue.ts`, `src/systems/language.system.ts`, `src/systems/nemesis/nemesis_presentation.ts`, `src/actions/dialogue.actions.ts`)**: Implemented Stage 2 `composeProceduralDialogueLine` over the 11-building-block `DialogueContextFactBag` (creature type/species, occupation/class/faction, mental stats, alignment/deity/values, 50-facet personality, urgent homeostatic needs/mood, preferences/ideals, 4-quadrant pairwise `SocialGraph` opinion/axes/bonds/grudge/patience, nemesis rank/scars, environment/privacy/action context, and language comprehension), scoring `DialogueSnippetRule`s via Ruskin specificity (`allOf.length * 100`) + weighted `scoreBoostIf` predicates with recursive `{{slot:category}}` / `{{fact:key}}` expansion, selectively ciphering only quoted speech (`"..."`) via `obfuscateQuotedSpeechOnly` while preserving third-person English body-language cues, and consolidating `getEntityBarks` and `DEFAULT_DEFLECTION_LINES` behind `composeProceduralDialogueLine` (`Rule #23`).
- [x] **Cartridge Eligibility & Multi-Dimensional Exclusivity (`src/systems/social/exclusivity.ts`, `src/types/ruleset.types.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`)**: Implemented `RulesetContract.evaluateInterpersonalEligibility` (`'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming'`, enforcing mindless construct/undead/ooze/plant and beast Wild Empathy / *Speak with Animals* guards plus `PreferencesComponent` attraction/taboo tags) and `RulesetContract.evaluateBondExclusivityBreach` with declarative `ExclusivityClause[]` split by **`dimension`** (`'emotional' | 'physical'`) and **`allowedScope`** (`'none' | 'strict_dyad' | 'within_household' | 'within_clan_or_faction' | 'within_culture' | 'rank_asymmetric'`, never assuming monogamy when `exclusivityClauses` is empty).
- [x] **Spatial Privacy Check & `rules.lifeSim` Content/Tone Profile (`src/systems/social/privacy.ts`, `src/types/campaign/meta.ts`)**: Implemented `evaluateLocationPrivacy` and `isPrivateLocation(state, areaId, coord, participants)` combining 3D Line-of-Sight witness detection (`has3DLineOfSight` from `src/map/fov_3d.ts`) across conscious non-participant actors with enclosing room/home anchor bounds, and added `LifeSimRulesConfigSchema` (`rules.lifeSim`: `intimacyMode: 'off' | 'romantic_fade' | 'systemic_intimacy'`, `fertilityMode`, `privacyMode`, `autonomyMode`, `socialPatienceMax`, `socialPatienceRecoveryPerHour`).
- [x] **Wildermyth-Style Bond Tactical Synergies (`src/systems/social/bond_synergies.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`, `src/rulesets/classic/classic_stats.ts`, `tests/phase54_m205_social_actions_exclusivity.test.ts`)**: Implemented `collectActiveBondTacticalSynergies` projecting active social bonds (`lover`, `spouse`, `friend`, `rival`, `oath_kin`) into conditional Layer B `StatModifier`s with hierarchical `sourcePath: "bond:<bondKind>/<targetId>/<synergyId>"` (`Rule #19`) in both D&D 3.5e `evaluateEntityDAG` and Classic `computeClassicEffectiveStats`; verified all 6 deliverables via `Rule #22` live-pipeline tests and all 8 stages of `./verify.sh`.

## ✅ Milestone 206: Unified `WitnessedDeed` Evaluator SPOC, Diegetic Morality, Secrets & Hooks (Completed)

- [x] **Unified `evaluateWitnessedDeed` SPOC (`src/systems/reputation.system.ts`, `src/systems/religion.system.ts`, `src/systems/invariant_track.system.ts`, `src/systems/gossip.system.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`)**: Generalized `findCrimeWitnesses` into `findDeedWitnesses` + `evaluateWitnessedDeed(state, deed)` (`§K.4`, `§R.2 #3`, with `applyReputationCrime` delegating cleanly to it) so a single 3D LoS + `IdentityMaskComponent` witness sweep simultaneously updates: (1) witness personal `SocialGraphComponent` opinion modifiers, thoughts, taboos, value clashes, and cross-faction kin/bond harm vengeance grudges, (2) `MemoryComponent.factionStandings` & allied ripples, (3) `ReligionComponent` deity favor & taboo penance (`evaluateDeedAgainstActorReligion` + D&D 3.5e alignment ethos hook), (4) `InvariantTrackComponent` vow/oath watches (`evaluateDeedAgainstInvariantTracks` + D&D 3.5e vow rules hook), and (5) `DEED_GOSSIP_RUMOR_RULE_ID` rumor & secret propagation.
- [x] **CK3 / URR Secrets, Weak/Strong Hooks & Strict Save Schema v3 (`src/systems/social/secrets_hooks.system.ts`, `src/systems/gossip.system.ts`, `src/actions/dialogue.actions.ts`, `src/systems/investigation.system.ts`, `src/systems/social/social_action_executor.ts`, `src/core/save.ts`)**: Added normalized `GameState.socialSecrets` (`SecretRecord`) and `GameState.socialHooks` (`HookRecord`) with configurable `rules.social.weakHookDurationDays` / `strongHookCooldownDays`, strict Save Schema `v3` round-trip/orphan pruning, URR `getWillingnessToShare` gating on secret gossip, `ClueDiscovered` scheme secrets, third-party exclusivity breach secret creation, and declarative `confront_secret`, `expose_secret`, `call_in_hook` (merchant `sessionMarkupModifier` discounts, annoyance clear, secret rumor extraction, and `AgreementComponent` minion confession), plus inline `useHookId` social check bonuses.
- [x] **Diegetic Player Feedback, Decoupled Relational Pricing & Debug Standing/Secrets Panel (`src/systems/social/opinion_calculator.ts`, `src/rulesets/classic/classic_ruleset.ts`, `src/systems/social/procedural_dialogue.ts`, `src/systems/dialogue.system.ts`, `src/rendering/ui/modals/DebugOverlay.tsx`, `tests/phase54_m206_deeds_secrets_hooks.test.tsx`)**: Expressed morality, deity favor/penance, standing, secrets, and hooks strictly diegetically through Ruskin greetings/replies, `[Seek Counsel on Atonement]`, passive relational axes (`fear`/`resentment`/`debt`), and shared-deity opinion → Attitude → D&D 3.5e & Classic trade pricing (keeping `src/utils/trade.ts` fully decoupled with zero raw leaks in `inspect_tooltip.ts`), exposed the full Morality/Piety/Vows, Secrets, and Hooks registries strictly inside `DebugOverlay.tsx`, and verified via `Rule #22` live-pipeline tests and all 8 stages of `./verify.sh`.

---

# 🧪 Phase 55: Test Suite Domain Consolidation & Cross-Concern Integration Suites

Reorganize the flat 101-file `tests/` root from chronological milestone dumps into domain-aligned subdirectories (`core`, `world`, `combat`, `social`, `ai`, `economy`, `ui`, `dnd35e/`, `integration`), deduplicate overlapping setup boilerplate into shared `Rule #22` live-pipeline helpers, and add cross-concern integration suites so Phases 56+ land in clean permanent homes.

## ✅ Milestone 207: Test Suite Domain Consolidation, Shared Live-Pipeline Helpers & Cross-Concern Integration Suites

- [x] **Domain Subdirectory Reorganization (`tests/_helpers/`, `tests/core/`, `tests/world/`, `tests/combat/`, `tests/social/`, `tests/ai/`, `tests/economy/`, `tests/ui/`, `tests/dnd35e/{character_builder,combat,magic,morality_vows,bestiary_benchmarks}/`, `tests/integration/`)**: Reorganized all 101 legacy root test suites into 9 domain folders with 12 non-destructive merges (`101 → 88` domain files), evicting `tests/helpers.ts` and keeping 100% recursive `bun test` discovery intact.
- [x] **Live SPOC Promotion & Shared Live-Pipeline Fixtures (`src/` + `tests/_helpers/{fixtures,dnd35e_live,ui_dom}.ts`)**: Promoted 4 canonical engine/cartridge SPOCs (`isPlayerEntity`/`getPlayerEntityId` in `src/core/ecs/ecs_core.ts`, `findOpenAdjacentTile` in `src/map/map_accessor.ts`, `grantAndEquipItemToActor` in `src/systems/inventory.system.ts`, and `hydratePreparedSpellSlot` in `src/rulesets/dnd35e/magic/spellbook_actions.ts`), migrated ~90 `src/` files + core/test bypasses to `getPlayerEntityId`/`isPlayerEntity`/`setTileIdAt`, extracted `tests/_helpers/`, and synced SSOT registries (`map-codebase.ts`, 652 files / 100% parity).
- [x] **Cross-Concern Integration Conjunction Suites (`tests/integration/`)**: Added 4 `Rule #22` live-pipeline suites (`social_stealth_deeds_save.test.ts`, `combat_3d_friendly_fire_social.test.ts`, `dnd35e_vow_revocation_resurrection_social.test.ts`, `world_schedule_catchup_determinism.test.ts`), bringing total verification to **647 pass / 0 fail / 11,277 assertions across 92 files** and **8/8 `./verify.sh` stages passing**.

---

# ⚖️ Phase 56: Post-M200 Five Pillars Expansion — Unified Approval Engine, Fame/Infamy & Crime Ledger, and *Elona/Elin* Worship/Edicts/Anathemas

Complete the morality, renown, jurisdictional law, and divine-worship pillars on top of M206's `evaluateWitnessedDeed` SPOC before homesteads and demographics layer onto them.

## 🟢 Milestone 208: Unified `DeedReactionRule` Approval Engine, Fame/Infamy & Jurisdictional Crime/Bounty SPOC

- [x] **Unified `DeedReactionRule` Approval/Disapproval Engine (`src/systems/social/deed_reaction.ts`, `src/systems/reputation.system.ts`, `src/types/campaign/social.ts`)**: Extracted shared Tier 1 `DeedReactionRuleSchema` (`approve | disapprove | edict | anathema`, `deedTagsAny/All`, `effectTagsAny`, `targetTagsAny/All/None`, signed deltas, bark/whisper hooks) and `projectDeedTargetTags` (combining `faction:*`, `deity:*`, Console `TagsComponent`, and `RulesetContract.projectActorSemanticTags?`), routing hostile kill deeds (`act:kill`, `act:kill_hostile`) through `evaluateWitnessedDeed` alongside individualized witness & jurisdictional `DeedReactionRule`s.
- [x] **Non-Canceling Fame & Infamy Magnitudes (`src/types/components/actor_components.types.ts`, `src/systems/reputation.system.ts`, `src/rulesets/`)**: Separated orthogonal non-canceling **Fame** (`obscure | known | renowned | legendary`) and **Infamy** (`clean | shady | feared | notorious`) globals and per-faction maps in `MemoryComponent`, projecting campaign-configurable `rules.reputation.renownSkillModifiers` (`DEFAULT_RENOWN_SKILL_MODIFIERS` fallback) into D&D 3.5e Layer B `StatModifier`s with `renownSignature` DAG cache invalidation and Classic skill/trade channels.
- [x] **Jurisdictional Crime Profiles, Bounty Ledger & Guard Flows (`law_profiles.json`, `src/systems/crime.system.ts`, `src/systems/dialogue.system.ts`, `src/core/save.ts`)**: Added `LawProfileDefinition` (`lawProfiles`) with starter town laws in `default`, `dnd35e-crypt`, and `shroudgarde`; persisted alias-isolated `GameState.bounties` linked to true `EntityId` on `expose_secret` or blown disguises; implemented Guard `[Address Active Warrant...]` three-way settlement (`pay_fine`, contextual `bribe` at `0.65` default without hardcoded hostility, and scaled `serve_jail` time skip via `advanceWorldTimeBulk` + `processUnequipItemIntent` stolen-item confiscation) preserving `infamy` & grudges; bumped `CURRENT_SAVE_SCHEMA_VERSION = 4` with `DebugOverlay` observability, campaign cross-reference validation, and live tests (`tests/social/deed_reactions_fame_crime.test.tsx`).

## 🟢 Milestone 209: *Elona/Elin* Worship Loop, `DeityDefinition` Registry, Edicts/Anathemas & D&D 3.5e Cleric/Paladin/Druid Enforcement

- [x] **Declarative `DeityDefinition` Registry & *Elona/Elin* Edicts/Anathemas (`deities.json`, `src/systems/religion.system.ts`, `src/systems/social/tag_affinity.ts`)**: Added Cartridge-extensible `DeityDefinition` schemas (`patronKind: 'deity' | 'pantheon' | 'philosophy' | 'spirit' | 'patron'`, `avatarTemplateId?: string`, shared `tagAffinities` & `tabooTags` encoding allied/rival deities, factions, races, creature types, alignments, and offering tastes, `deedReactionRules` edicts/anathemas via `evaluateDeedReactionRules`, cumulative `favorTierBoons` with `sourcePath: "religion:<deityId>/tier:<tier>"` in D&D 3.5e DAG and Classic stats, `prayerInterventions`, `apostasyWrath`, and Ruskin `whisperSnippets`) plus indirect clergy/devout patron `tagAffinities`/`tabooTags` projection in `computeDirectedOpinion`.
- [x] **Altar Offerings, Shrine Conversion & Prayer Intervention (`src/systems/religion.system.ts`, `src/systems/social/social_action_executor.ts`, `src/systems/apply.system.ts`, `src/systems/targeting.system.ts`)**: Shared `evaluateItemTagAffinity` SPOC across NPC gifts and the altar `'offer'` verb (supporting direct `toolEntityId` and `SubTargetPickerModal` fallback); implemented rival shrine conversion (`convertRivalAltarOrShrine` mutating `deity:<id>` tag, emitting `act:desecration` via `evaluateWitnessedDeed`, and applying rival wrath), cooldown-gated prayer aid vs. rebuke/smite (`lastInterventionTurn`), and apostasy switching (`adoptOrSwitchPatronDeity`).
- [x] **D&D 3.5e Cleric, Paladin & Druid Patron Enforcement (`src/rulesets/dnd35e/`, `public/data/rulesets/dnd35e/deities/`)**: Authored all 19 core PHB/SRD Greyhawk deities (`public/data/rulesets/dnd35e/deities/*.json`); enforced 1-step deity alignment & offered domain validation in `builder_validation.ts`, `ReligionComponent` hydration in `builder_hydrator_creation.ts`, and Patron Deity picker in `CharBuilderClassOptions.tsx`; wired `cleric_patron_grace` (1-step alignment, non-anathema, opposed-descriptor divine spell block), `paladin_code_of_conduct` (`LG`, evil-association & dishonorable-act checks), and `druid_oath` (`isMetal: true` armor/shield with 24h post-removal lock & hourly auto-recovery + nature desecration) onto `InvariantTrackComponent` & `suppressedBundleIds`, plus actionable `[Undergo Rite of Atonement]` (`perform_atonement` consequence) in `[Seek Counsel on Atonement]`; verified via `Rule #22` live tests (`tests/social/m209_religion_worship.test.ts`, `tests/dnd35e/morality_vows/m209_divine_patron_enforcement.test.ts`).

---

# 🏡 Phase 57: Post-M200 Five Pillars — Unified Homestead & Settlement Spine, Elin Policies, Farming/Livestock & *Digimon World* / 3.5e Tiered Command Authority (Pillar 1B)

Unify player homesteads and NPC settlements onto the `MacroSiteRecord` + `ColonySimulationState` spine (`§R.1`, `§R.2 #1`), add *Elin*-style Hearthstone governance, policies, territory `fertilityCap`, farming, livestock pastures, shops/lodging, and implement the *Digimon World* / D&D 3.5e Leadership 5-tier `CommandGranularityTier` model per `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§L.3`, `§O.1`–`§O.2`, `§P`, `§Q`, `§R`, `§S.2 #2`).

## ✅ Milestone 210: Unified Homestead & Settlement Spine, Hearthstone Policies, Territory Fertility Cap, Farming & Livestock

- [x] **Unified Homestead `MacroSiteRecord` + `ColonySimulationState` Spine (`src/types/macro_world.types.ts`, `src/types/colony.types.ts`, `src/systems/labor/`)**: Bind player homesteads and NPC settlements to the same `MacroSiteRecord` + `ColonySimulationState` architecture (`§R.1`, `§R.2 #1`), adding Hearthstone/settlement rank, `activePolicies: string[]` (`policies.json`: *Delegated Farming, Weed Control, Soil Enhancement, Open for Business, Auto-Tax/Shipping*), a Shipping Chest stockpile receiver, and bed-quality resident output scaling (`§O.2`, `§Q #2`).
- [x] **Territory Fertility Cap, Crop Plots & Analytical Growth Catch-Up (`src/systems/labor/farming.system.ts`, `src/systems/physics/chunk_catchup.ts`)**: Implement *Elin*-style scalar territory `fertilityCap` (boosted by Farmer residents, bed quality, and policies; drained by active crops/weeds, `§O.2`, `§Q #2`), `CropPlotState` (`till, sow, water, tend, harvest` designations, season windows via `readSeasonalCalendar`, weather moisture via `getActiveOutdoorWeatherAt`, adjacent seed-strain quality propagation), and $O(1)$ `applyCropPlotCatchUp` on chunk/area wake (`§L.3`, `§R.2 #6`).
- [x] **Pasture Zones & Livestock Actor Husbandry (`src/systems/labor/pasture.system.ts`)**: Add `PastureZone` (`cells, carryingCapacity, speciesTags, forageLevel`, `§L.3`, `§O.1`, `§O.2`) to `ColonySimulationState`; model livestock as standard Actors (`Rule #18`) with `ControllerLinkComponent` (`role: 'livestock'`) and periodic care/yield tasks (`feed, milk, shear, collect_egg`) on `job_blackboard.ts` plus analytical catch-up yields.
- [x] **Delegated Shopkeeper, Lodging/Tourism & Civic Notice-Board Jobs (`src/systems/labor/settlement_economy.system.ts`, `src/systems/procedural-quest.system.ts`, `tests/economy/homestead_farming_livestock.test.ts`)**: Enable assigning a resident/companion as a Shopkeeper or Innkeeper (`Charisma + Negotiation` scaling passive sales/lodging income and property tax/upkeep ticks during catch-up, `§O.1`, `§O.2`, `§O.7`) and expand town notice boards with repeatable non-combat/hybrid jobs (*delivery, farmhand, harvest, tavern shift, escort, street performance*); verify end-to-end via `Rule #22` live tests.

## ✅ Milestone 211: *Digimon World* / D&D 3.5e Leadership Tiered Command Authority & Homestead Management UI

- [x] **5-Tier `CommandGranularityTier` Contract (`src/types/ruleset.types.ts`, `src/systems/companion_commands.system.ts`)**: Implement `RulesetContract.resolveCommandAuthority(state, leaderId, targetId)` and `resolveCommandAuthorityProfile(state, leaderId, targetId)` returning `'none' | 'broad_delegation' | 'schedule_and_policy' | 'tactical_directive' | 'direct_control'` across `battle`, `work`, `schedule`, and `mount` domains (`§S.1 #5`, `§S.2 #2`), plus 5-slot Custom-GX / FFXII `CompanionGambitRule[]` scripting evaluated in `companion_targeting.ts` and `ai.system.ts`.
- [x] **D&D 3.5e Leadership, Intelligence, Handle Animal & Ride Command Resolver (`src/rulesets/dnd35e/command_authority.ts`, `src/rulesets/dnd35e/companions.ts`, `public/data/rulesets/dnd35e/feats/leadership.json`)**: Author the D&D 3.5e `Leadership` feat (Leadership score = `Level + CHA mod + M208 Fame/Infamy + M210 Stronghold + Familiar/Companion + StatModifier('leadership_score')`, Cohort ECL cap & Level 1–6 Follower table), full PHB p. 74–75 `Handle Animal` (distinguishing Druid/Ranger class `animal_companion` `+4` Link & bonus tricks from tamed/purchased beasts, all 12 SRD tricks including 2-slot `attack_unnatural` and `down` disengage gate, all 7 General Purposes, wounded `+2` & non-animal `+5` DCs, Epic creature training, and untrained CHA fallback), and PHB p. 80 `Ride` (all 12 SRD Ride tasks, war-trained vs. non-war mount combat control, 5-rank Handle Animal `+2` synergy, military saddle/bareback/ill-suited modifiers, and exponential Spur Mount damage).
- [x] **Homestead Resident Board & Tier-Gated Companion Directives UI (`src/rendering/ui/modals/HomesteadModal.tsx`, `src/rendering/ui/cartridges/dnd35e/DnD35eSheetCompanionsTab.tsx`, `tests/ai/command_authority_homestead_ui.test.tsx`)**: Build the Homestead Resident & Policy Board modal (`UIMode.Homestead`, `IntentType.ToggleHomestead`, hotkeys `O`/`P`, HUD Dock, and Hearthstone dialogue bridge; `Job + Hobby` assignment, exclusive bed/room binding, policy toggles, pasture/crop overview, and Gambit/Trick/Mount controls) and dynamically gate companion/resident order menus by their live `CommandGranularityTier`; verify with Preact SSR and `Rule #22` live-pipeline tests.

---

# 🧬 Phase 58: Post-M200 Five Pillars — Life Cycle, Households, Cartridge-Controlled Reproduction, Weighted Cross-Species Inheritance & Taming (Pillar 1C)

Bring multi-generational continuity, biological aging, households, taming, and Cartridge-controlled cross-species reproduction online per `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§M.3`, `§M.4`, `§O.4`, `§R.3 #2/#5`, `§S.1 #8–#9`, `§S.2 #3`).

## ✅ Milestone 212: `LifeCycleComponent`, PHB Aging Stage Tables, `HouseholdRecord`, Taming & Weighted Crossbreeding

- [x] **`LifeCycleComponent` & Stage-Overlay Engine (`src/types/components/actor_components.types.ts`, `src/systems/lifecycle/age_stage.system.ts`, `stage_tables.json`)**: Implement `LifeCycleComponent` (`birthTurn, stageTableId, currentStageId, lifespanDays, gestation`, `§M.3`, `§R.3 #5`) applying non-destructive `StatModifier` and `RuleOverride` bundles via `sourcePath: "lifecycle:stage/<stageId>"` (`Rule #19`) as actors cross `infant -> child -> adolescent -> adult -> middle -> old -> venerable` thresholds (including exact D&D 3.5e PHB racial aging physical/mental modifiers and natural max-age mortality).
- [x] **Top-Level `HouseholdRecord` Registry (`src/types/game-state.types.ts`, `src/systems/social/household.system.ts`, `src/core/save.ts`)**: Add `GameState.households: Record<string, HouseholdRecord>` (`id, name, headEntityId, memberEntityIds[], homeAreaId, homeCoord, sharedStockpileId?, treasuryCopper, livestockEntityIds[]`, `§M.3`, `§R.3 #2`) orthogonal to political `Faction`s, with full orphan-pruning and ID-safety in `save.ts`.
- [x] **Cartridge-Controlled Reproduction SPOC & Weighted `species_compatibility.json` (`src/systems/lifecycle/reproduction.system.ts`, `src/types/ruleset.types.ts`, `species_compatibility.json`)**: Implement `resolveReproductionAttempt` and `RulesetContract.resolveReproductionParams` (`§M.3`, `§O.4`, `§S.1 #8–#9`, `§S.2 #3`) evaluating additive `fertility` / `virility` `StatModifier`s (`<= 0` guaranteeing contraception), species gestation/egg tables (`gestationDaysMultiplier`), and weighted multi-outcome crossbreeding (`OffspringOutcomeEntry[]`: e.g. Father X + Mother Y $\rightarrow$ weighted chances of X, Y, or Hybrid Z constructed via `Rule #18` template composition + blended facets/preferences + automatic `parent`/`child` bonds in `SocialGraphComponent`; default fallback: same-species only).
- [x] **Taming, Capture & Juvenile Domestication (`src/systems/companion_commands.system.ts`, `tests/social/lifecycle_reproduction_taming.test.ts`)**: Extend `ControllerLinkComponent` (`role, bondStrength, domesticated, careNeedIds`, `§M.3`) and route capture traps, food-taming, D&D 3.5e *Wild Empathy* / *Handle Animal* rearing, and juvenile-to-adult domestication through `executeSocialAction`; verify aging, egg/live birth, weighted hybrids, and taming via `Rule #22` live-pipeline tests.

## ✅ Milestone 213: Personal Ambitions, Heir Succession & Declarative End-State / `LegacySummaryDTO` Framework

- [x] **Declarative `end_conditions.json`, `UIMode.CampaignEnding` & `LegacySummaryDTO` (`src/types/ending.types.ts`, `src/systems/ending/end_condition.system.ts`, `src/systems/ending/ambition.system.ts`, `src/systems/ending/item_legacy.system.ts`, `end_conditions.json`, `ambitions.json`)**: Add `UIMode.CampaignEnding` (`'victory' | 'defeat' | 'retirement' | 'milestone'`, preserving `UIMode.GameOver` as terminal defeat fallback, `§M.4`), implement universal `AmbitionComponent` (with character creation selection and experiential discovery) and universal `ItemLegacyComponent` (multi-track progression, wielder bonds, durability profile, permanent `ItemOverlayEntry` projection, and legend rumor emission), evaluate declarative `end_conditions.json` triggers at turn end (plus voluntary Homestead "Retire"), and compile `LegacySummaryDTO` (years lived, homestead rank, household & romance/rival epilogues resolved from AwSW-style choice/bond flags `§O.5`, faction/Fame/Infamy/deity standing, completed ambitions, consecrated heirlooms, and chronicle highlights).
- [x] **Heir Succession & Continuation Option (`src/systems/ending/succession.system.ts`, `src/systems/death.system.ts`, `src/systems/social/household.system.ts`, `src/rendering/ui/menus/CampaignEndingModal.tsx`, `tests/social/ambitions_succession_legacy.test.tsx`)**: Support optional campaign `allowHeirContinuation` (`Decision #3`, `§M.3`) allowing a slain or retired protagonist with an eligible adult `HouseholdRecord` heir or sworn successor to transfer player control, household ownership, settlement leadership, companion links, active quests, and consecrated family heirlooms seamlessly (including cross-area dormant floor wake-up, corpse-run non-heirloom drop on death, and elder NPC preservation on retirement) instead of terminating the world; verify via Preact UI and `Rule #22` live-pipeline tests.

---

# ✅ Phase 58.5 (Architecture & Hygiene Phase): Tier 1 ECS Zero-Barrel Decomposition & 5-Bucket World-Storage SPOC Consolidation (Completed)

Decompose the legacy `src/core/ecs.ts` barrel into focused, cycle-free Tier 1 leaf modules (`Rule #8`) and unify all cross-world entity lookup, traversal, mutation, ownership closure, removal, and relocation onto canonical 5-bucket SPOCs (`'active' | 'persistent' | 'area' | 'active_evicted' | 'area_evicted'`), resolving dormant chunk / partial-closure edge cases and eliminating ad-hoc bucket loops across engine, gameplay, and UI layers (`Rule #23`).

## ✅ Milestone 213.1: Tier 1 ECS Zero-Barrel Decomposition & 5-Bucket World-Storage SPOC Consolidation (Completed)

- [x] **Zero-Barrel `src/core/ecs/` Leaf Decomposition (Evicted `src/core/ecs.ts`)**: Split `src/core/ecs.ts` into cohesive leaf modules with zero barrel re-exports (`ecs_core.ts`, `ecs_spatial.ts`, `ecs_display.ts`, `ecs_ownership.ts`, `ecs_chunk_storage.ts`, `ecs_world_storage.ts`, `ecs_world_traversal.ts`, `ecs_world_removal.ts`, `ecs_world_relocation.ts`, `ecs_world_limbo.ts`, `ecs_batch.ts`, `ecs_lifecycle.ts`, `ecs_spawner.ts`, `ecs_spawner_equipment.ts`, `ecs_item_promoter.ts`) and migrated all direct leaf imports across `src/` and `tests/` with 0 circular architecture violations in `src/core/ecs/*`.
- [x] **Canonical 5-Bucket World-Storage, Traversal, Removal & Relocation SPOCs (`ecs_world_storage.ts`, `ecs_world_traversal.ts`, `ecs_world_removal.ts`, `ecs_world_relocation.ts`, `ecs_world_limbo.ts`, `ecs_chunk_storage.ts`)**: Unified lookup (`locateEntityInWorld`, `isEntityIdInUse`, `getWorldEntityComponent`), COW single-entity mutation with dormant spatial sync (`updateEntityComponentsInWorld`), whole-world iteration/mapping (`forEachWorldEntity`, `someWorldEntityComponents`, `mapAllWorldEntityComponents` with `@remarks` `spatialIndex` contract), COW-clean removal (`removeEntityFromWorld` isolating entity vs. component/spatial clones), and safe multi-bucket relocation (`relocateEntityToActiveArea`, `moveToLimbo`, `wakeEntityIntoActiveArea`).
- [x] **Ownership Closure, Container Pointer Scrubbing & Evicted-Chunk Integrity (`ecs_ownership.ts`, `ecs_chunk_storage.ts`, `ecs_world_relocation.ts`)**: Added sibling resolution via `loc.parentEntityId` for chained `ownedEntities` followers inside evicted chunks; enforced `shouldControlledEntityFollowAcrossAreas` inside `partitionDormantChunkOwnedByFollowers` (keeping held companions and sub-followers anchored in evicted chunks); blocked `!includeOwned` parent extraction (`'split_owned_closure_blocked'`) from `'persistent'`/`'area'` closures; scrubbed moved/removed child IDs across active/persistent/area/evicted containers via shared `scrubRemovedChildIdsFromComponents`; and stripped stale `PositionComponent` from non-spatial owned items during relocation.
- [x] **System/UI Consolidation, Save Safety & Verification (`src/core/save.ts`, `src/systems/{nemesis,rivalry,scheme,social,ending}/`, `InvestigationModal.tsx`, `NemesisDossierModal.tsx`, `debug_handlers.actions.ts`, `tests/core/ecs_world_storage.test.ts`)**: Consolidated save inspection, `LifeCycle`/labor/schedule/social/item-legacy foreign-key traversal, rivalry scheduling, nemesis vacancy/hierarchy promotion, investigation/dossier UIs, and debug mastermind scans onto canonical `ecs_world_*` and `forEachDormantChunkEntity` SPOCs; synced `docs/ssot/ssot_console.json` + `docs/SSOT_CONSOLE.md` (`5,046 exports across 694 files`); verified with `tests/core/ecs_world_storage.test.ts` (`6` integration suites covering all 5 buckets, COW invariants, closure splitting, chained/held followers, and pointer scrubbing) plus `tsc`, `eslint`, `lint:deadcode`, `validate:campaigns`, and `npm run build`.

---

# 🌍 Phase 59: Post-M200 Five Pillars — DMG Settlement Categories, Cultural Demographic Profiles, Ring-2 Population Cohorts & Ecology (Pillar 1D + Pillar 4 Foundation)

Scale the Ring-2 macro-world to thousands of inhabitants with compact demographic cohorts, D&D 3.5e DMG Table 5–2 settlement economies, cultural demographic profiles (*Dwarven Stronghold* vs. *Human Market Town*), deterministic Promote/Demote materialization, and wild predator/prey ecology per `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§M.1`, `§M.2`, `§R.3 #6`, `§S.1 #10`, `§S.2 #4`).

## ✅ Milestone 214: Declarative Settlement Categories (DMG Table 5–2), Cultural Demographic Profiles & Ring-2 Cohort Ledger (Completed)

- [x] **Declarative `settlement_categories.json` & `demographic_profiles.json` (`src/types/campaign/settlement_demographics.ts`, `src/rulesets/dnd35e/`, `public/data/{rulesets/dnd35e,campaigns/default}/`)**: Implemented ruleset-agnostic `SettlementCategoryDefinition` (`thorp..metropolis` with DMG Table 5–2 adult population bounds, `nonAdultMultiplier`, `gpLimitInBaseUnits`, `readyCashFormulaDivisor`, `garrisonRatio`, `militiaRatio`, `communityModifier`, `highestLevelRollCount`, and generic `bonusRollRules`), `DemographicProfileDefinition` (`speciesWeights`, `stageWeights`, `occupationWeights`, DMG Table 5–3 `highestLevelNpcTable`, `defaultExclusivityClauses`, `culturalTabooTags`), and `WildEcologyRule`, exposed through `RulesetContract` (`lifecycle_resolver.ts`, `dnd35e_ruleset.ts`) and campaign overlays (`default` & `dnd35e-crypt`).
- [x] **Wire Settlement `gpLimit` & Per-Shop `readyCash` into Trade & Shops (`src/systems/macro/settlement_registry.ts`, `src/utils/trade.ts`, `src/systems/shop.system.ts`, `src/systems/map/site_materializer.ts`, `src/core/ecs/ecs_spawner.ts`, `TradeModal.tsx`)**: Connected merchant restocking, arriving caravans, and `executeSellItem` to settlement `gpLimitInBaseUnits` and independent per-shop `readyCashRemainingBaseUnits` / `readyCashCapBaseUnits` (`floor((gpLimit * adultPop) / readyCashFormulaDivisor)`), with explicit GP limit / ready-cash rejection notices, purchase & caravan liquidity replenishment, bounded `[0.80, 1.25]` linear `prosperity`/`foodStock` scarcity pricing (`computeSettlementScarcityMultiplier`), and live `<TradeModal />` projections.
- [x] **Compact Ring-2 `UrbanPopulationCohort` & `WildPopulationBucket` Tick (`src/utils/dice.ts`, `src/systems/macro/macro_demographics.ts`, `src/systems/macro/macro_world.system.ts`, `src/systems/macro/legends_simulator.ts`, `src/map/worldgen_continent.ts`, `LegendsModal.tsx`)**: Seeded `MacroSiteRecord.cohorts: UrbanPopulationCohort[]` (invariant `sum === site.population`), rolled DMG Table 5–3 `highestLevelLocals`, packed compact worker-safe M212 stage tables via `buildMacroSimContextWithRuleset`, ticked $O(\text{sites} \times \text{cohorts})$ demographic births, probabilistic stage aging, proportional raid casualties, and clamped `[0, carryingCapacity]` predator-prey `WildPopulationBucket` dynamics in `advanceMacroWorldTicks`, and projected demographic cohorts & notable locals in `<LegendsModal />`.
- [x] **Validator, Editor & Economy/Demographics Tests (`src/editor/`, `scripts/run-validator.ts`, `tests/world/settlement_demographics_cohorts.test.ts`)**: Added `campaign_validator.ts`, `reference_index.ts`, `editor_config.ts`, `blank_slate_campaign.ts`, and `run-validator.ts` schema/reference parity checks across all rulesets & campaigns, and verified DMG GP limits, per-shop ready cash rejection/replenishment, bounded scarcity pricing, dwarven vs. human town cohorts, Table 5–3 local rolls, and multi-season Ring-2 cohort/ecology ticks in `tests/world/settlement_demographics_cohorts.test.ts`.

## ✅ Milestone 215: Deterministic Cohort Promote/Demote Bridge (`population_bridge.ts`) & Classic Showcase (`shroudgarde`) (Completed)

- [x] **Deterministic Promote / Demote SPOC (`src/systems/macro/population_bridge.ts`, `src/systems/map/site_materializer.ts`, `src/systems/map/chunk_streaming.ts`, `src/systems/map.system.ts`, `src/systems/death.system.ts`, `src/core/save.ts`)**: Implemented `promoteCohortMemberToEntity`, `demoteEntityToCohort`, `demoteEligibleCohortEntities`, `materializeSiteCohortResidents`, `recordCohortMemberDeath`, and `pruneDemotedDeltasOnSave` (`§M.2`), synthesizing deterministic `Identity`, `Preferences`, `Memory`, Turn-0-anchored `LifeCycle`, `Schedule`, and `LaborProfile` from `hashCohortSeed(cohortId, memberIndex)` with isolated `ROT.RNG`, overlaying LRU-capped (`32` per site) `DemotedIndividualDelta` records (`§N.3 #1`), enforcing the 6-gate Significance Gate (`evaluateDemotionEligibility`), cleaning unpositioned owned items & reservations, and permanently reconciling cohort counts on death in `death.system.ts`.
- [x] **Classic Life-Sim Showcase in `shroudgarde`, Manifest Capability Badges & Minimal `default` Fixtures (`public/data/campaigns/{shroudgarde,default}/`, `src/rendering/ui/menus/CampaignSelectModal.tsx`, `tests/integration/promote_demote_shroudgarde.test.ts`)**: Enabled declarative `manifest.features` (`lifeSim, schedules, ecology`, `§N.3 #4–#5`, `§S.1 #1`) projected in `<CampaignSelectModal />`, outfitted `shroudgarde` with settlement categories, `shroudgarde_borderfolk` demographic profile + non-persistent cohort templates (`border_farmer`, `border_watch`), crops (`wheat`, `turnip`), civic policies, social bonds & actions, hearthstone, notice board, pasture livestock, and wild ecology rules, plus `default` cohort template mappings; verified full Promote $\rightarrow$ Scar/Acquaintance $\rightarrow$ Area Demote $\rightarrow$ Time Skip $\rightarrow$ Re-Promote, all 6 Significance Gates, permanent death reconciliation, 32-entry LRU cap + save-budget round-trip, and `shroudgarde` validation/UI badges in `tests/integration/promote_demote_shroudgarde.test.ts`.

---

# 🛠️ Phase 60: Campaign Editor & Mod Tooling UX Overhaul

Streamline campaign creation and modding after all Phase 53–59 schemas are frozen—replacing cross-tab form hunting with Compound Task Workbenches, `Ctrl+K` navigation, inline creation drawers, domain micro-widgets, a Playtest-to-Editor bridge, and layered Mod overrides so the flagship Phase 61 campaign can be built and validated directly inside the editor.

## ✅ Milestone 216: Comparative Editor & Mod Tools Research, Schema Metadata Conventions & UX Blueprint (Completed)

- [x] **Comparative Toolset Research & Workflow Benchmark (`docs/EDITOR_UX_RESEARCH.md`)**: Researched best-in-class RPG/mod toolsets (*NWN Aurora, LDtk/Tiled, RPG Maker MZ, Creation Kit, Wildermyth, Ink/Yarn Spinner, Godot Inspector*) against our current Preact + `ZodFormRenderer` Campaign Editor (`src/rendering/editor/editor_config.ts`, `src/rendering/ui/editor/`), identifying cross-tab authoring bottlenecks and defining Compound Task Workbenches + Command Palette UX flows.
- [x] **Declarative Editor Metadata, 100% Reference Parity & Layered Mod Manifest Architecture (`docs/EDITOR_UX_RESEARCH.md`, `src/types/editor_metadata.types.ts`, `src/editor/schema_metadata_index.ts`, `src/utils/campaign_mod_merge.ts`, `src/core/loader.ts`, `src/editor/workspace_file_service.ts`, `tests/editor/mod_manifest_and_schema_meta.test.ts`, `tests/ui/campaign_editor.test.tsx`)**: Implemented direct `_def.editorMeta` schema annotations (`withEditorMeta`, `zRef`, `zRefArray`, `zTagArray`, `zColor`), cycle-safe `WeakMap` AST trie indexer, 100% `EditorReferenceKind` parity across all 54 campaign dictionaries/dropdowns + scalar `<ZodRecordEditor />` `<Select />` support, and sparse `baseCampaignId` + `deletedRecords` deep-merge mod layering across loader, ZIP I/O, validator, and link auditor; verified with targeted drift guard, UI tests, and `./verify.sh`.

## ✅ Milestone 217: Campaign Editor UX Overhaul — Command Palette, Slide-Over Reference Drawers, Domain Micro-Widgets & Compound Workbenches (Completed)

- [x] **Global Command Palette (`Ctrl+K`) & Bottom Problems Drawer (`src/editor/command_palette_index.ts`, `src/editor/validation_quick_fixes.ts`, `src/rendering/ui/editor/CommandPaletteModal.tsx`, `src/rendering/ui/editor/ValidationDock.tsx`, `src/core/input/command_catalog.ts`, `src/core/input/input_scope_manager.ts`)**: Implemented fuzzy `Ctrl+K` Command Palette (`scoreFuzzyTextMatch`) indexing all Workbenches, schema categories, campaign records, `tagRegistry` tags, and live validation issues with segmented kind filters and keyboard navigation, paired with `Ctrl+\`` Validation Problems Dock featuring severity/search filters and one-click undoable Quick Fixes (`buildValidationQuickFixes`).
- [x] **Inline `+ New` Slide-Over Reference Drawers & Domain Micro-Widgets (`src/editor/default_record_builder.ts`, `src/editor/topology_layout.ts`, `src/rendering/ui/editor/InlineReferenceDrawer.tsx`, `src/rendering/ui/editor/widgets/`, `src/rendering/ui/editor/forms/`, `src/rendering/ui/editor/views/DialogueEditor.tsx`)**: Added depth-1 scratch-isolated slide-over reference creation drawer committing `[add target, link parent]` in a single atomic undoable patch batch, plus declarative `widgetHint`-driven inline micro-widgets: 24h `Schedule24hStripWidget` (splitting midnight wrap-around & highlighting gaps), live `UtilityCurveSvgWidget` (reusing `evaluateResponseCurve`), searchable `TagChipsField` (`tagRegistry` + protocol keys), and stateless auto-layout SVG `TopologyGraphSvg` maps for Dialogues, Quests, and Schemes.
- [x] **Compound Task Workbenches, Playtest Bridge & Mod Override Packing (`src/rendering/ui/editor/workbenches/`, `src/rendering/ui/editor/playtest_bridge.ts`, `src/rendering/ui/hud/`, `src/rendering/ui/editor/EditorToolbar.tsx`, `src/editor/campaign_editor.ts`, `tests/editor/editor_ux_overhaul.test.ts`, `tests/ui/editor_ux_overhaul_ui.test.tsx`)**: Added dedicated `🛠️ Workbenches` Activity Bar group (`NpcWorkbench`, `SettlementWorkbench`, `DeityLawWorkbench`) with `"Open Raw Tab →"` jump links, Playtest-to-Editor Inspect tooltip `"Edit in Editor"` button + `Shift+F2` HUD return strip strictly gated to active playtest sessions, and `Base Campaign` selector + `"Export Mod Patch"` ZIP toolbar action; verified with headless & Preact UI test suites and full 8-stage verification.

---

# 🐉 Phase 61: Post-M200 Five Pillars — D&D 3.5e Parity Remediation, Living-World Primitives & Unified Campaign (Pillar 5 + Pillar 4)

Resolve the remaining Console and Cartridge primitive gaps identified in `docs/dnd35e/corpus/catalogue/audit/GAP_BACKLOG.md` (**269 gaps** across **16 dependency-ordered batches**), remediate `declared-only` artifacts and intake priority `authorable-now` + canonical SRD creatures/livestock/spells/feats, and author the flagship **Unified D&D 3.5e Living-World Campaign** (dogfooding the Phase 60 Editor Workbenches) exercising every Console and Cartridge system simultaneously per `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`Pillar 4`, `Pillar 5`, `§J.5`, `§S`).

## ✅ Milestone 218: Full D&D 3.5e Corpus & Primitive-Gap Catalogue Audit (`9,473` Entries, `224` Families, `269` Gaps) (Completed)

- [x] **Deterministic Corpus Inventory, Git Lineage & 9-Domain Audit Ledgers (`scripts/audit-dnd35e-corpus.ts`, `scripts/validate-audit-catalogue.ts`, `docs/dnd35e/corpus/catalogue/audit/*.jsonl`)**: Audited 100% of canonical corpus entries (`9,473 / 9,473`, `0` pending) across `classes` (`360`), `deities` (`38`), `feats` (`1,966`), `items` (`405`), `monsters` (`975` sparse stubs), `psionics` (`430`), `races` (`395`), `rules` (`250`), and `spells` (`4,654`) with tracked Git blob lineage, runtime SHA-256 fingerprints, and strict clause-level test verification (`161` `verified-implemented`, `418` `declared-only`, `344` `authorable-now`, `5,696` `composition-required`, `551` `cartridge-primitive-missing`, `37` `console-primitive-missing`, `2,210` `source-blocked`, `56` `reference-only`).
- [x] **Console & Cartridge Primitive Family Registries (`audit/primitives-console.jsonl`, `audit/primitives-cartridge.jsonl`, `audit/console-primitives/*.jsonl`, `scripts/merge-console-primitives.ts`)**: Catalogued all `224` primitive families (`182` Tier-1 Console + `42` Tier-2 Cartridge) and `221` normalized fingerprints with canonical SPOCs, schemas, live entry points, test evidence, and explicit missing capabilities.
- [x] **Bidirectional Gap Registry, Reverse Gap Inventory & 16-Batch Backlog (`audit/gaps-cartridge.jsonl`, `audit/gaps-console.jsonl`, `audit/GAP_BACKLOG.md`, `audit/REVERSE_GAPS.md`, `audit/VALIDATION.md`)**: Synchronized `269` primitive gaps (`151` Cartridge in Batches 1–11 + `118` Console in Batches 12–16) with bidirectional `affectedEntryIds`, inventoried `311` reverse game-only Tier-3 artifacts and `802` campaign actor evidence records, refreshed all 8 shared catalogue indexes (`README.md`, `GAME_CONTENT.md`, `RULES_CORPUS.md`, `RULES_AND_PRIMITIVES.md`, `CLASSES.md`, `MONSTERS.md`, `SPELLS.md`, `audit/VALIDATION.md`), and archived intermediate audit process docs to `docs/archive/2026-12-06/`.

## ✅ Milestone 219: Tier-1 Console Extensibility, Open Vocabularies & Simulation Foundations (`GAP_BACKLOG` Batches 12–16 · `118 / 118` Console Gaps Closed — Completed)

- [x] **Task 219.1 — Versioned World-Chunk & Deceased-Archive Schema Contracts (`Batch 12.1`, `src/core/save.ts`, `src/map/world_chunk.ts`, `src/systems/deceased_archive.system.ts`, `src/utils/save_errors.ts`, `tests/core/versioned_chunk_and_archive.test.ts`)**: Implemented strict schema versioning (`CURRENT_STREAMING_WORLD_SCHEMA_VERSION`, `CURRENT_ARCHIVE_SCHEMA_VERSION`, `WORLD_CHUNK_MIGRATIONS`, exhaustive `COMPONENT_ARCHIVE_POLICY`, and strict unversioned payload rejection via `IncompatibleSaveVersionError`) for `console:world-chunk-schema-versioning-and-migration` and `console:archive-schema-versioned-restore-validation`.
- [x] **Task 219.2 — Declarative Actor, Survival, Material & World-Gen Schemas (`Batch 12.2`, `src/types/campaign/{vocabularies,meta,entity,item}.ts`, `src/utils/material_registry.ts`, `src/systems/`, `tests/core/m219_track_d_declarative_schemas.test.ts`, `tests/systems/m219b_track_a_declarative_schemas.test.ts`)**: Closed all `18 / 18` Batch 12.2 declarative configuration gaps across Waves 219A + 219B — adding 12 open top-level `CampaignData` registries (wired across loader, ZIP I/O, editor config, `EditorReferenceKind`, and UI dropdowns), unified `MaterialDefinitionSchema` (`isMetal`, durability, repair tools, structural load/span — evicting `NON_METAL_SPECIAL_MATERIALS`), declarative `rules.{hunger,rest,campWatch,corpse,cadence}`, open `anatomyBodyPlans` / `slotAliases` / `needRecoveryDrivers` / `languages` / `scheduleActivityKinds` / `utilityConsiderations`, `runDungeonGenerationPipeline` stage contracts, and actor/item namespaced `resourcePools` refresh routing.
- [x] **Task 219.3 — Open Data-Driven Vocabularies for Command, Husbandry, Settlement & Terrain (`Batch 13.1`, `src/types/campaign/vocabularies.ts`, `src/utils/vocabulary_registry.ts`, `src/systems/environment_tags.ts`, `src/systems/{companion_commands,labor/*}.system.ts`, `tests/world/{open_vocabularies_and_economy,terrain_surface_layers,vessel_location_context}.test.ts`)**: Replaced closed TypeScript unions with precedence-merged open declarative registries (`resolveMergedVocabulary`) for `console:command-authority-domain-taxonomy-extensibility`, `console:companion-gambit-vocabulary-extensibility`, `console:farming-verb-vocabulary-extensibility`, `console:husbandry-verb-vocabulary-extensibility`, `console:settlement-role-vocabulary-extensibility`, `console:terrain-surface-layer-tags`, and `console:vessel-location-context-tags`.
- [x] **Task 219.4 — Console Religion Worship, Item-Activation Calendar & Natural Healing Hooks (`Batch 13.2`, `src/systems/religion/clergy_rites.ts`, `src/systems/trigger/consequence_executor.ts`, `src/systems/effects/{activation_budget,actor_link_effects}.ts`, `src/systems/healing.system.ts`, `src/systems/labor/settlement_economy.system.ts`)**: Implemented `console:religion-clergy-rite-eligibility`, `console:religion-consequence-action-coverage`, `console:religion-deity-tenet-source-unification`, `console:item-activation-use-budget-calendar`, `console:item-triggered-actor-composition-path`, `console:natural-healing-rate-and-bleed-wounds`, and `console:settlement-economy-policy-authorability` (verified across `m219_religion_completion.test.ts`, `m219_item_activation_and_links.test.ts`, `natural_healing_and_bleed.test.ts`, and `open_vocabularies_and_economy.test.ts`).
- [x] **Task 219.5 — Spatial Index, Non-Rectangular Footprints, Crossings & Cost-Aware Pathfinding (`Batch 14.1`, `src/core/ecs/ecs_spatial.ts`, `src/utils/{footprint_geometry,grid}.ts`, `src/map/{map_invalidation,region_graph}.ts`, `src/systems/{crossing,movement_cost}.ts`, `src/ai/{flow_field,pathfinding_hpa,companion_targeting}.ts`, `tests/map/m219b_track_b_spatial_geometry_pathfinding.test.ts`)**: Closed all `13 / 13` Batch 14.1 spatial & pathfinding gaps — adding deterministic per-index spatial epochs (`cloneSpatialIndex`, `getSpatialIndexEpoch`) + lazy `8×8` coarse bucketed `queryEntitiesInRadius`, `mutateMapTile` atomic tile invalidation, non-rectangular `footprintCells` and multi-tile `CrossingComponent.spanCells` + `validateCrossingChain`, `accumulateRouteTerrainCost`, cost-weighted `RegionGraph`, movement-mode-aware Dial's-bucket `FlowField`, full `planPath3D` with footprint-safe string-pulling smoothing, and `RangeError`-guarded `packWorldCoord` / `packWorldCoord3D`.
- [x] **Task 219.6 — Turn-Window Lifecycle, Status Semantics, Overlays, 3D Physics, Macro Terrain, Importers & Persistence (`Batch 14.2–14.3` & `Batch 15`, `src/core/cache_invalidation.ts`, `src/systems/{lifecycle,status-effect,delayed_damage,sound,structural_support,schedule}.system.ts`, `src/systems/combat/friendly_fire.ts`, `src/core/persistence_service.ts`, `scripts/data_importers/tables/*.json`)**: Closed all `28 / 28` Batch 14.2–14.3 & Batch 15 gaps — wiring Console-owned turn-window invariants & delayed damage turn-end drain (evicting duplicate D&D 3.5e Steely Resolve drain), bulk-advance cache invalidation, `expiredHistory` FIFO cap (`20`), Console secondary-stage dice/save default resolver, strict `CONSOLE_STATUS_KEY` suspension + `unsuspendable`, open `conditionFlags`/`slotOverlayOwners`/`aiBehaviors`/`mentalBreakKinds`/`inspirationKinds`/`investigationRules`, `inventory` overflow reporting, unified `matchesTargetFilters`, persisted `lastUtilityDecision`, cross-area `placeAnchorsByArea`, `WeakMap`-isolated cached area exposure index, multi-Z 3D acoustics, per-zone `gravityMultiplier`, material-aware `evaluateStructuralLoad`, bidirectional `validateMaterialPaletteParity`, infinite procedural macro terrain sampling, spawn density budget rebalancing, declarative JSON importer translation tables, and `PersistenceService` `visibilitychange`/`pagehide` flushing (verified across `m219b_track_c_lifecycle_status_conditions.test.ts`, `m219b_track_d_overlays_ai_investigation.test.ts`, and `m219b_track_e_physics_macro_persistence_importers.test.ts`, plus full SSOT + Audit Catalogue sync closing `118 / 118` Console gaps and transitioning `console-primitive-missing: 37 -> 0`).
- [x] **Task 219.7 — Console Live-Pipeline Verification Suite (`Batch 16`, `tests/core/`, `tests/systems/`, `tests/ui/`)**: Landed all `43 / 43` automated Batch 16 Console verification suites across `m219_track_e1_bootstrap_persistence_io.test.ts` (11 gaps), `m219_track_e2_ecs_lifecycle_scheduler_replay.test.ts` (11 gaps), `m219_track_e3_triggers_schemes_reactions_worldgen.test.ts` (10 gaps), and `m219_track_e4_ui_input_session_tooling.test.tsx` (11 gaps).

## ✅ Milestone 220: Cartridge Combat, Action-Economy, Maneuver Picker & Companion/Mount Spine (`GAP_BACKLOG` Batches 1, 2 & 10 · `65` Cartridge Gaps Closed — Completed)

- [x] **Task 220.1 — Canonical Action Taxonomy Orchestrator, Ranged Pipeline & Maneuver/AoE Routing (`Batch 1.1–1.2`, `src/rulesets/dnd35e/action_economy.ts`, `src/rulesets/dnd35e/combat/{attack_resolver,maneuvers_conditions}.ts`, `src/rulesets/dnd35e/magic/aoe_rest.ts`, `tests/dnd35e/combat/m220_combat_movement_riders.test.ts`)**: Implemented `cartridge:action-taxonomy-orchestrator` (`DnD35TacticalActionId`, `resolveDnD35TacticalActionCost`, `executeDnD35TacticalAction` across ready, delay, aid another, draw/sheathe, drop, mount/dismount, concentrate, activate item, feint, demoralize, total defense, fight defensively), `cartridge:ranged-weapon-attack-pipeline` (range increments up to 5 thrown / 10 projectile, projectile ammo consumption, 50% thrown recovery, point-blank/rapid/manyshot routing, and 72 ranged weapon corpus items), `cartridge:maneuver-state-orchestration` (`executeDnD35eCombatManeuver` for grapple, trip, bull rush, disarm, sunder, overrun), and `cartridge:aoe-emanation-support` (`cone`, `line`, `cylinder`, `spread`, `emanation` + persistent aura fields).
- [x] **Task 220.2 — Charge/Spring-Attack Geometry, Reactions, Rerolls & Special Attacks (`Batch 1.3–1.4`, `src/rulesets/dnd35e/combat/{action_points,charge_resolver,full_attack_sequence,breath_weapon_resolver}.ts`, `src/rulesets/dnd35e/action_economy_reactions.ts`, `tests/dnd35e/combat/m220_combat_movement_riders.test.ts`)**: Closed `cartridge:charge-bonus-profile-selection`, `cartridge:charge-path-single-turn-allowance` (`validateChargePathWithTurns` with up to `charge_max_turns` 90° pivot points), `cartridge:spring-attack-move-attack-flow` (`executeSpringAttackSequence`), `cartridge:attacker-specific-cover-denial`, `cartridge:action-point-spend-live-pipeline` (`resolveActionPointSpendForD20`), `cartridge:generic-special-attack-effect-units` & `cartridge:special-attack-live-verification` (`executeCreatureSpecialAttack` for gaze, constriction, swallow whole, trample, rake, and pounce), `cartridge:aoo-pushback-opposed-strength-displacement` (`resolveAooPushbackReaction`), `cartridge:attack-redirection-reaction-action` (`resolveAttackRedirectionReaction`), `cartridge:attack-roll-reroll-on-miss`, and `cartridge:attack-take10-and-iterative-gating`.
- [x] **Task 220.3 — Movement-Mode Speeds, Weapon Strike Riders, DR Penetration & Breath/Stunning Economy (`Batch 2`, `src/rulesets/dnd35e/modifiers/{dag_helpers,dag_resolver}.ts`, `src/rulesets/dnd35e/spatial/{dnd35e_spatial_3d,footprint_resolver}.ts`, `src/rulesets/dnd35e/equipment_physics.ts`, `src/rulesets/dnd35e/combat/{combat_exchange_pipeline,pool_ability_resolver,object_durability_resolver}.ts`, `tests/dnd35e/combat/m220_combat_movement_riders.test.ts`)**: Implemented all 16 `Batch 2` gaps: movement/elevation/gravity/reach modifiers (`cartridge:movement-mode-speed-modifier-and-prerequisite` with `min_movement_speed` AST node and `derivedMovementSpeedsFt`, `cartridge:elevation-and-fall-movement-riders`, `cartridge:natural-weapon-reach-modifier`, `cartridge:carrying-capacity-and-plane-gravity-modifiers`), conditional dodge & 7 declarative strike riders (`cartridge:designated-opponent-conditional-dodge-ac`, `cartridge:crit-gated-on-hit-save-rider`, `cartridge:encounter-state-on-hit-riders`, `cartridge:feat-granted-aligned-weapon-damage-riders`, `cartridge:per-weapon-extra-attack-rider`, `cartridge:sustained-weapon-damage-riders`, `cartridge:weapon-scoped-damage-reduction-penetration`, `cartridge:delayed-secondary-save-rider`), and breath/stunning/break-object actions (`cartridge:breath-cooldown-sign-adjustment`, `cartridge:metabreath-shape-swap`, `cartridge:stunning-fist-use-economy`, `cartridge:break-object-ability-check-action`).
- [x] **Task 220.4 — Unified Maneuver-Granting Feat Picker (`Martial Study` / `Martial Stance`) & Multiclass Initiator Awareness (`src/rendering/ui/cartridges/dnd35e/{DnD35eSharedFeatsStep,DnD35eSharedManeuversStep,DnD35eCharBuilderModal,DnD35eLevelUpModal}.tsx`, `src/rulesets/dnd35e/combat/initiator.ts`, `tests/dnd35e/combat/m220_maneuvers_companions_command.test.ts`)**: Replaced the inline feat-parameter `<Select>` dropdown for maneuver/stance-granting feats (*Martial Study*, *Martial Stance*) with the shared `DnD35eSharedManeuversStep` selection UI (`Rule #23`), surfacing the `Maneuvers` step tab whenever any selected feat declares `grantsManeuverSelection` (`Rule #21`) and enforcing *Tome of Battle* p. 39 per-class Initiator Level (`computeClassInitiatorLevel`: `classLevel + floor((totalHD - classLevel) / 2)`), discipline/prerequisite gates, max maneuver level, already-known exclusions, and per-class recovery deck binding (`knownManeuversByClass`, `readiedManeuversByClass`, `featManeuverClassBindings`) across multiclass martial adepts (*Crusader + Warblade + Swordsage*).
- [x] **Task 220.5 — Companion, Familiar, Mount & Leadership Cohort Acquisition Lifecycle (`Batch 10.1–10.2`, `public/data/rulesets/dnd35e/{command_authority,leadership,familiars}.json`, `src/rulesets/dnd35e/{command_authority,companions,leadership_resolver,ride_mount_resolver}.ts`, `tests/dnd35e/combat/m220_maneuvers_companions_command.test.ts`)**: Evicted duplicate TS tables into canonical Tier-3 JSON (`cartridge:command-authority-duplicate-content-source`, `cartridge:leadership-table-tier3-declarativization`, `cartridge:ride-mount-task-content-branching` via declarative `MountRideTaskDefinition` flags) and implemented `cartridge:companion-bond-effect-mirroring` (`resolveShareSpellCastOnCompanions`), `cartridge:companion-pp-reserve-and-manifestation` (`transferMasterPpToPsicrystal`), `cartridge:exalted-companion-effective-level-selection` (`computeExaltedCompanionAdjustment`), `cartridge:familiar-and-psicrystal-acquisition-content` (`summonFamiliarOrPsicrystal`), `cartridge:feat-level-summon-activation-and-use-pools` (`activateFeatLevelSummon`), `cartridge:monster-empathy-and-monstrous-companion-lifecycle`, `cartridge:mount-companion-acquisition-lifecycle` (`callSpecialMount`), `cartridge:leadership-cohort-binding-enforcement`, and `cartridge:leadership-cohort-recruitment-lifecycle` (`recruitCohort` parameterized by declarative `cohortGrantProfile` for *Leadership*, *Dragon Cohort*, and class-feature *Thralls*).
- [x] **Task 220.6 — `Handle Animal`, `Wild Empathy`, `Ride` Mounted Combat & Group Command Projection (`Batch 10.3–10.5`, `src/rulesets/dnd35e/{handle_animal_resolver,ride_mount_resolver,command_authority}.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`, `src/systems/companion_commands.system.ts`, `tests/dnd35e/combat/m220_maneuvers_companions_command.test.ts`)**: Closed all 22 remaining `Batch 10` gaps across Handle Animal/Wild Empathy (`cartridge:class-companion-bonus-trick-selection`, `cartridge:feat-specific-handle-animal-target-override`, `cartridge:handle-animal-class-agnostic-bonus`, `cartridge:handle-animal-trick-capacity-modifiers`, `cartridge:spell-granted-arbitrary-trick-execution`, `cartridge:wild-empathy-animal-target-taxonomy`, `cartridge:wild-empathy-canonical-outcome-and-timing`), Ride/mounted combat (`cartridge:mount-movement-mode-declarative-state`, `cartridge:mounted-combat-lifecycle`, `cartridge:mounted-combat-reactive-negation`, `cartridge:mounted-cover-reflex-bonus`, `cartridge:mounted-state-modifier-condition`, `cartridge:ride-canonical-task-and-acp-parity`, `cartridge:ride-mount-eligibility-predicates`), and linked-mount/group authority (`cartridge:feat-to-linked-mount-modifier-projection`, `cartridge:companion-attack-event-coupling`, `cartridge:crew-and-vessel-command-orchestration`, `cartridge:leadership-follower-capacity-modifiers`, `cartridge:leadership-score-range-extension`, `cartridge:rally-check-and-command-range-resolver`, `cartridge:teamwork-benefit-membership-resolver`, `cartridge:tribe-and-follower-membership-predicate`).

## ✅ Milestone 221: Cartridge Spellcasting, Resurrection/Afterlife Willingness, Maintenance DAG, Divine Invariants & Subsystems (`GAP_BACKLOG` Batches 3–9 & 11 + `2` M220-Registered Gaps + `1` M220 Ride Caveat · `88` Open Cartridge Gaps, Split into Waves 221A–221C — Completed)

### ✅ Milestone 221A (Wave 221A): Spellcasting Pipeline, Resurrection & Afterlife Willingness (`GAP_BACKLOG` Batch 3 · `15` Cartridge Gaps + Resurrection — Completed)

- [x] **Task 221A.0 — Automated Orphan & Test-Only Runtime Export Auditor (`scripts/audit-orphan-exports.ts`, `package.json` `lint:orphans`, `verify.sh` / `verify.bat` Stage `5b/8`, `tests/core/audit_orphan_exports.test.ts`)**: Added an AST-based runtime function export auditor tracking live vs. test-only vs. dead exports across `src/` with transitive re-export resolution and `@public-api` / `@test-helper` JSDoc support.
- [x] **Task 221A.1 — Spell Component/XP Enforcement, Concentration, Metamagic Descriptors & Spatial/Summon Control (`Batch 3`, `src/rulesets/dnd35e/magic/{spell_cast_components,concentration_lifecycle,planar_transit_resolver,spell_cast_resolver,metamagic_dispel,aoe_rest}.ts`, `src/rulesets/dnd35e/progression/xp_expenditure.ts`, `tests/dnd35e/magic/dnd35e_{spell_integrity_concentration,metamagic_sr_item_cl,spatial_cover_summons_transit}.test.ts`)**: Implemented all 15 `Batch 3` gaps: material/focus/XP/penance & concentration gates (`cartridge:spell-material-focus-enforcement`, `cartridge:spell-xp-cost-and-penance-assignment`, `cartridge:concentration-maintenance-damage-pipeline`), metamagic/SR/CL/range descriptors (`cartridge:casting-time-reduction-descriptor`, `cartridge:metamagic-descriptor-extensions`, `cartridge:alignment-differentiated-metamagic-damage-unit`, `cartridge:delivery-and-temporal-spell-damage-conditions`, `cartridge:descriptor-conditional-spell-resistance-modifier`, `cartridge:voluntary-sr-setaside-toggle`, `cartridge:item-caster-level-override`, `cartridge:multiplicative-range-modifiers`), and spatial cover/summon/planar hooks (`cartridge:spell-created-cover-geometry-and-total-cover-thresholds`, `cartridge:spell-specific-summon-control-budget`, `cartridge:summon-composition-live-verification`, `cartridge:planar-transit-action-surface`).
- [x] **Task 221A.2 — Resurrection, Soul Willingness, Level/Con Loss & Afterlife Integration (`src/systems/corpse.system.ts`, `src/systems/social/deceased_soul_dialogue.ts`, `src/rulesets/dnd35e/magic/resurrection_resolver.ts`, `public/data/rulesets/dnd35e/reincarnate_tables.json`, `public/data/rulesets/dnd35e/spells/`, `tests/dnd35e/magic/dnd35e_resurrection_afterlife_corpse.test.ts`)**: Implemented 7-layer priority-ordered `resolveCorpseDecayTurns`, authored and wired *Revivify*, *Raise Dead*, *Resurrection*, *True Resurrection*, *Reincarnate*, *Speak with Dead*, and *Wish* revival mode backed by Tier-1 `GameState.deceasedActors`, `restoreDeceasedActorToWorld`, `RulesetContract.resolveActorDeathDisposition`, canonical level/Constitution loss & creature-type restrictions, and social/deity/ambition soul willingness negotiation via M205 `UIMode.Dialogue`.
- [x] **Task 221A.3 — Wave 221A Audit Catalogue Freshness & Gap-Closure Sync (`docs/dnd35e/corpus/catalogue/audit/`, `scripts/validate-audit-catalogue.ts`, `scripts/recompute-primitive-fingerprints.ts`)**: Marked all 15 `Batch 3` Cartridge gaps closed in `gaps-cartridge.jsonl` (`73` open, `80` closed), promoted 3 Cartridge families (`inventory:crafting-economy`, `magic:metamagic-concentration-dispel`, `spatial:movement-reach`) to `complete`, updated Console/Cartridge primitive SPOCs and verbatim test citations, and refreshed all family/global fingerprints and domain row lineage so `validate-audit-catalogue.ts` exits `0` with `0` stale records.

### ✅ Milestone 221B (Wave 221B): Creature Advancement, Maintenance DAG & Divine Invariants (`GAP_BACKLOG` Batches 4, 5 & 7 · `37` Cartridge Gaps — Completed)

- [x] **Task 221B.1 — Explicit HD Advancement Matrices, Template Eligibility & Lifecycle Provenance (`Batch 4`, `src/rulesets/dnd35e/{creature_advancement,archetype_resolver,lifecycle_resolver,magic/sla_scaling,magic/sla_resolver}.ts`, `public/data/rulesets/dnd35e/{stage_tables,species_compatibility}.json`, `tests/dnd35e/creatures/dnd35e_advancement_templates_sla_provenance.test.ts`)**: Closed all 6 `Batch 4` gaps (`cartridge:creature-advancement-explicit-hd-matrices`, `cartridge:template-eligibility-matrix`, `cartridge:class-level-age-category-projection`, `cartridge:monster-sla-activation-pipeline`, `cartridge:extra-content-stage-table-provenance`, `cartridge:noncanonical-reproduction-parameter-provenance`).
- [x] **Task 221B.2 — Healing/Rest SPOC Unification, Condition/Resistance DAG Projection & Feat Pool/Reroll Economy (`Batch 5`, `src/rulesets/dnd35e/combat/{maneuver_healing,condition_registry,pool_ability_resolver,roll_intervention}.ts`, `src/rulesets/dnd35e/cartridge/{dnd35e_dag_adapter,dnd35e_equipped_item_dag}.ts`, `tests/dnd35e/combat/dnd35e_{healing_condition_item_dag,pools_dials_roll_intervention_bardic}.test.ts`)**: Closed all 18 `Batch 5` gaps across maintenance & DAG projection (`cartridge:healing-rest-spoc-unification`, `cartridge:healing-subschool-healing-denial`, `cartridge:condition-modifier-dag-integration`, `cartridge:equipped-item-energy-resistance-dag-projection`, `cartridge:ability-modifier-self-heal-formula`), scaling pools (`cartridge:feat-to-scaling-pool-contribution`, `cartridge:repeatable-feat-pool-stacking-per-copy`, `cartridge:owned-feat-count-value-formula`, `cartridge:feat-granted-pool-action-cost-override`, `cartridge:wild-shape-use-feat-expenditure`, `cartridge:cross-feat-variable-dial-reference`), and conditional buffs/rerolls (`cartridge:ally-buff-alignment-conditional-bonus-typing`, `cartridge:single-ally-activated-buff-targeting`, `cartridge:declared-luck-bonus-roll-choice`, `cartridge:luck-reroll-economy`, `cartridge:reroll-trigger-condition-scoping`, `cartridge:reserve-gated-save-or-condition-activation`, `cartridge:performance-eligibility-and-duration-modifiers`).
- [x] **Task 221B.3 — Divine Turning Attribution, Religious Class/Patron Invariants & Language Semantics (`Batch 7`, `src/rulesets/dnd35e/combat/{invariant_enforcement,invariant_scaling}.ts`, `src/systems/invariant_track.system.ts`, `src/rulesets/dnd35e/skills/{attitude_projection,language_comprehension}.ts`, `tests/dnd35e/religion/dnd35e_{turning_zone_animation_languages,religious_invariants_revocation}.test.ts`)**: Closed all 13 `Batch 7` gaps (`cartridge:divine-pool-live-turning-verification`, `cartridge:turning-undead-semantic-attribution`, `cartridge:rebuke-driven-corpse-animation-composition`, `cartridge:religious-class-cohort-alignment-gate`, `cartridge:religious-class-level-progression-gating`, `cartridge:religious-class-neutrality-alignment-clause`, `cartridge:religious-class-opposed-alignment-casting-restriction`, `cartridge:religious-class-scaling-pool-revocation`, `cartridge:religious-class-violation-suppression-scope`, `cartridge:feat-benefit-patron-favor-revocation-restoration`, `cartridge:unimplemented-invariant-watched-rules`, `cartridge:declarative-language-knowledge-metadata`, `cartridge:language-comprehension-live-verification`).
- [x] **Task 221B.4 — Wave 221B Audit Catalogue Freshness & Gap-Closure Sync (`docs/dnd35e/corpus/catalogue/audit/`, `scripts/validate-audit-catalogue.ts`, `scripts/recompute-primitive-fingerprints.ts`)**: Marked all 37 `Batches 4, 5 & 7` Cartridge gaps closed in `gaps-cartridge.jsonl` (`36` open, `117` closed) with verbatim live-test evidence, refreshed family/global fingerprints and domain row runtime lineage so `validate-audit-catalogue.ts` and `freshness_gate.ts` exit `0` with `0` stale records, and regenerated `ai-prompt-kit/` via `bun run generate:prompt-kit`.

### ✅ Milestone 221C (Wave 221C): Predicates, Psionics, Alternate Magic, M220 Absorption Residuals & Declarative Purity (`GAP_BACKLOG` Batches 6, 8, 9, 11 + `2` Newly Registered Gaps + `1` M220 Caveat · `36 / 36` Open Gaps Closed · Completed)

- [x] **Task 221C.1 — Prerequisites, Tactical/Sense/Skill Predicates, Incarnum/Taint & Psionics/Alternate Magic (`Batches 6, 8 & 9`, `src/rulesets/dnd35e/{builder/prerequisites,combat/tactical_options,combat/steal_arcana,spatial/sense_resolver,equipment/item_construction,magic/}.ts`, `tests/dnd35e/m221c_batch{6,8,9}*.test.ts`)**: Closed all 14 `Batch 6` prerequisite/predicate/subsystem gaps, 13 `Batch 8` psionic focus/augmentation/skill/fee/XP/permanence/interplanar/wish-like gaps, and 3 `Batch 9` alternate class-magic primitives (`cartridge:pact-magic-vestige-binding-resolution`, `cartridge:shadow-mystery-binding-resolution` [strictly *Tome of Magic* RAW], `cartridge:truename-utterance-recitation-resolution`).
- [x] **Task 221C.2 — M220 Absorption Residuals: Item-Granted Special Attacks, Ammunition Breakage & Ride Task/ACP Caveat (`src/rulesets/dnd35e/{equipment/item_activation,cartridge/dnd35e_ranged_adapter,ride_mount_resolver}.ts`, `public/data/rulesets/dnd35e/command_authority.json`, `tests/dnd35e/m221c_residuals_and_batch11.test.ts`)**: Closed `cartridge:item-granted-special-attack-execution` & `cartridge:ammunition-breakage-lifecycle` and resolved `cartridge:ride-canonical-task-and-acp-parity` Caveat C1 across all 17 canonical Ride tasks with *PHB* p. 80 footnote-1 RAW ACP parity.
- [x] **Task 221C.3 — Settlement Community-Size Predicates & Zero Content-ID Branch Remediation (`Batch 11`, `src/rulesets/dnd35e/settlement_economy_resolver.ts`, `tests/dnd35e/m221c_residuals_and_batch11.test.ts`)**: Closed `cartridge:settlement-community-size-eligibility`, `cartridge:settlement-economy-per-actor-modifiers`, `cartridge:feat-granted-social-action-with-settlement-lookup`, and completed `cartridge:declarative-content-id-branch-removal` across 25 Tier-2 sites + Option 3 `sourcePath` domain provenance + 6 Tier-1 Console extensions.
- [x] **Task 221C.4 — Wave 221C Final M221 Audit Catalogue Absorption, Handler Inversion & Freshness Gate Verification (`docs/dnd35e/corpus/catalogue/`, `src/rulesets/dnd35e/cartridge/{ability_dispatch_registry,action_budget_hydration,ability_handlers_*}.ts`, `scripts/validate-audit-catalogue.ts`)**: Absorbed `Batches 6, 8, 9 & 11`, both M220-registered gaps, and the cleared Ride Caveat C1 into `gaps-cartridge.jsonl` (`153 total, 0 open, 153 closed`), promoted all 42 Cartridge primitive families in `primitives-cartridge.jsonl` to `complete`, inverted `IntentType.UseAbility` + targeting-verb dispatch into `ability_dispatch_registry.ts` with leaf `action_budget_hydration.ts` and modular `<300L` split SPOCs (`pact_magic_dag.ts`, `metapsionic_resolver.ts`, `wish_effect_handlers.ts`, `steal_arcana_state.ts`, `taint_summary.ts`), synced `ssot_dnd35e.json` + `SSOT_DND35E.md`, refreshed all 224 family fingerprints + `inventory.json`, confirmed **`0` open Cartridge gaps** & **`0` open Console gaps** under `validate-audit-catalogue.ts`, and passed full verification (`bun test --timeout 15000 --parallel --no-isolate`, `tsc`, `lint`, `lint:arch`, `lint:deadcode`, `lint:orphans`, `build`, `run-validator.ts`).

## ✅ Milestone 222: Tier-3 Parity Remediation (`409` `declared-only` / `90` Shipped M220–M221C Artifacts), Exhaustive `authorable-now` Intake (`406`) & SRD Bestiary/Livestock (Completed)

- [x] **Wave 222A (Task 222.1 + Q4 Primitives) — Tier-1/Tier-2 Extensions, `212` `declared-only` + `19` Unlinked Spells & `10` Psionic Powers (`src/systems/downtime_activity.system.ts`, `src/systems/status/status_condition_semantics.ts`, `src/rulesets/dnd35e/`, `public/data/rulesets/dnd35e/{conditions,spells,psionic_powers}/`, `tests/dnd35e/{m222a_primitives_skills_conditions,magic/m222a_declared_*}.test.ts`)**: Implemented Tier-1 `executeDowntimeActivity` SPOC and extended `DEFAULT_CONDITION_FLAGS` (`causesForcedFlee`, `grantsInvisibility`), Tier-2 `DnD35ConditionId` (`14` SRD condition IDs + `conditions/*.json`), `incomingDamageMultipliers` (`damage_vitality.ts` / `races.ts` / `dnd35e_damage_processor.ts`), Race `stageTableId`/`defaultHusbandryProfile` hydration + non-vocal animal language guard (`dnd35e_spawn_hydrator.ts`, `races.ts`), `babEqualsCharacterLevel` in DAG/attack routine (`divine_power`), `partialSaveDamageDice` (`disintegrate`), `maxTargetHp` (`microcosm`), and `living_world_skill_checks.ts` (`decipher_script`, `forgery`, `gather_information`, `profession`, `sleight_of_hand`, `survival`). Fixed audited clause/targeting/effect discrepancies across spell & psionic JSONs and verified all `231` spells (`executeDnD35eSpellCast`) and `10` `declared-only` psionic powers (`executePsionicPower`) plus all new primitives via live-pipeline tests.
- [x] **Wave 222B (Task 222.2 + Shipped M220–M221C Parity) — `103` `declared-only` Feats, `20` Items, `12` Classes, `12` Races, `14` Rules & `92` Shipped Artifacts (`src/rulesets/dnd35e/{combat/damage_vitality,cartridge/dnd35e_damage_processor,progression/ledger_resource_pools,effect_bundle,combat/roll_intervention,system_content_feat_ids}.ts`, `public/data/rulesets/dnd35e/{feats,items}/`, `tests/dnd35e/m222b_*.test.ts`)**: Wired `absorbDamageIntoTempHp` first-loss absorption in `dnd35e_damage_processor.ts`, `syncActorFeatLightAura` (`lightAuraRadiusFt` -> `LightEmitterComponent`), `'initiative'` roll intervention (`Lucky Start`), and `resolveFeatEffectBundle` SPOC merge for top-level `modifiers`/`ruleOverrides`; remediated `6` items (`goggles_of_night`, `amulet_of_mighty_fists_plus1`, `boots_of_speed`, `bag_of_holding_type_i`, `handy_haversack`, `darkwood_buckler`) and `4` existing feats (`improved_natural_armor`, `endurance`, `mobility`, `rapid_shot`); authored & registered `5` missing `declared-only` feats (`draconic_power`, `invisible_needle`, `magic_sensitive`, `lucky_start`, `keen_strike`); and verified all `103` `declared-only` feats, `20` items/enhancements, `12` classes, `12` races, `14` rules, `90` shipped M220–M221C artifacts, `sacred_vow`, and `rapid_shot` via `4` live-pipeline test suites (keeping `19` `declared-only` deities strictly below `verified-implemented`).
- [x] **Wave 222C-1 (Task 222.3 Part 1) — Exhaustive `authorable-now` Spells (`175`) & Psionic Powers (`19`) (`public/data/rulesets/dnd35e/{spells,psionic_powers}/`, `src/rulesets/dnd35e/{magic/{planar_transit_resolver,spell_cast_effects,psionics_resolver},combat/maneuvers_conditions,ui/dnd35e_ui_char_sheet,system_content_*_ids*}.ts`, `tests/dnd35e/magic/`)**: Authored all `175` A–D `authorable-now` spells and `19` `authorable-now` psionic powers, split monolithic ID registries under `system_content_{psionic,spell}_ids*.ts` (`<300L`), extracted the shared `executePositionSwap` SPOC (`planar_transit_resolver.ts`), bridged spell `effectBundle.damageReduction` into timed `temporaryDamageReductions` (`spell_cast_effects.ts`), wired `grantedTags` status projection and non-offensive buff polarity in `psionics_resolver.ts`, exported `resolveManeuverStatBonus` for live grapple maneuvers and character-sheet projection (`maneuvers_conditions.ts`, `dnd35e_ui_char_sheet.ts`), remediated sense/modifier/immunity/trigger keys across audited JSONs, synced `ssot_dnd35e.json` + `SSOT_DND35E.md`, and verified all `194` newly authored entries + audit remediations via live `executeDnD35eSpellCast` / `executePsionicPower` suites (`m222c_authorable_*.test.ts`).
- [x] **Wave 222C-2 (Task 222.3 Part 2) — Exhaustive `authorable-now` Feats (`96` Newly Authored / `330` Total) & SRD Items (`47` Items / `17` Enhancements / `304` Total) (`public/data/rulesets/dnd35e/{feats,items,item_enhancements,effects,status}/`, `src/rulesets/dnd35e/{cartridge/dnd35e_passive_aura_helper,cartridge/dnd35e_dag_adapter,cartridge/dnd35e_equipped_item_dag,combat/,equipment/weapon_profile_parser,magic/,modifiers/,system_content_*_ids*}.ts`, `tests/dnd35e/m222c2_authorable_{feats,items}.test.ts`)**: Implemented generic Tier-2 declarative extensions with zero content-ID branching (`dnd35e_passive_aura_helper.ts` proximity passive auras + WeakMap cache signature + `resolveSaveAbilityOverrides`, `PropertyOverlayComponent.grantedTags` DAG projection, `ability_modifier.multiplier` & `total_hd` dynamic formulas, non-crit/ability-damage/form-reversion `crit_gated_save` strike riders, equipped item/enhancement `weaponStrikeRiders`/`grantedLanguages`/SR/DR & Adamantine armor DR `1/2/3`, `rangeIncrementMultiplier`/`grantsThrownRangeIncrementFt`, `SubstituteWillForPsionicSaves`, `ProvokePostStrikeAoo`, `target_grants_attacker_{attack,damage}_bonus`, `excludedMetamagicFeatIds`, and `natural_healing_multiplier`/`natural_healing_rest_bonus`); authored all `96` unshipped `authorable-now` feats, `47` SRD items, `17` SRD weapon/armor enhancements, `4` elixir effects/statuses, and `mithral_chain_shirt.json` description fix (`ACP 0, ASF 10%`); added missing `"waist"` equipment slot & `metamagic_rod:*` tags to both D&D 3.5e campaigns; split oversized ID registries under `system_content_{feat,item}_ids_*.ts` + `system_content_world_ids.ts` (`<300L`); synced `ssot_dnd35e.json` + `SSOT_DND35E.md`; and verified end-to-end via live creation, level-up, equip, rest, combat, and activation suites (`m222c2_authorable_feats.test.ts`, `m222c2_authorable_items.test.ts`).
- [x] **Wave 222C-3 (Task 222.3 Part 3) — Exhaustive `authorable-now` Classes (`22`), UA Variant Races (`47`), Supporting Feats, Epic Chassis Scaling & Class Spell-List Tagging (`public/data/rulesets/dnd35e/`, `src/rulesets/dnd35e/`, `tests/dnd35e/`)**:
  - **222C-3a — Tier-2 Cartridge Primitives & Epic Progression:** Wire SRD `HD >= 21` Epic Attack Bonus (`+floor((HD-19)/2)`) and `HD >= 22` Epic Save Bonus (`+floor((HD-20)/2)`) into `aggregateProgressionChassis` (`progression.ts`, keeping `MAX_ITERATIVE_ATTACKS = 4`); add declarative `ruleOverrides` ASF exemptions (`collectEquippedArcaneSpellFailure`), `'spontaneous_full_list'` spell acquisition & `spellListAliasIds` lookup in progression/builder SPOCs, optional `bonusSlotsAbility` (`Archivist` HoH RAW `Int` DCs / `Wis` bonus slots), optional `saveDcAbility` (`Favored Soul` `Cha` slots / `Wis` DCs) & `addsDomainSpellsToKnown` (`Mystic`), `target: 'spell_damage'` modifier resolution (`Warmage Edge`), `Weapon Aptitude` `effectiveClassLevelContribution`, `bonusFeatPoolIgnorePrerequisites` & feat-category/tag pool filtering, `High Arcana` slot sacrifice & `Wonderworker` bonus-slot allocation, `Divine Strike` `critImmunityBypassTags`, and `Ranged Precision` / `Close Combat Shot` / `Extended Precision` / `Duskblade` `Spell Power` + cast-and-channel action options.
  - **222C-3b — Supporting Feats, `22` Classes (`11` Base + `11` Prestige) & `47` UA Variant Races:** Author supporting prerequisite/auto-grant/bonus-pool/Epic/ToB/Luck feats (`favored`, `sharp_shooting`, `sudden_empower`/`enlarge`/`widen`/`maximize`, 11 missing Epic feats for `Legendary Dreadnought`, 6 `Warblade` bonus-list feats, `Fortune's Friend` luck feats, `favored_of_the_companions`/`knight_of_stars`), all `11` base classes (`archivist`, `beguiler`, `duskblade`, `favoredsoul`, `incarnate`, `jesterbase`, `mystic`, `soulborn`, `swordsage`, `warblade`, `warmage`) + `11` prestige classes (`archmage`, `forestreeve`, `fortunesfriend`, `jobber`, `legendarydreadnought`, `mamluk`, `orderofthebowinitiate`, `ronin`, `skullclanhunter` [d6], `urbansavant`, `wonderworker` [d6]), and all `47` UA variant races (`10` elemental + `37` environmental including `ua_aquatic_elf`, correcting the stale `"16"` count claim from `audit/rules.jsonl:223`).
  - **222C-3c — Dedicated Class Spell-List Tagging Task (`spells/*.json` `levelByClass`):** Tag existing matching `public/data/rulesets/dnd35e/spells/*.json` entries with official PHB II / CArc / Dragon Compendium `levelByClass` levels for `beguiler` (`52` on-disk matches), `warmage` (`47` unique matches), `duskblade` (`36` matches), and `jesterbase` (`50` matches), alongside `spellListAliasIds: ["cleric"]` for `archivist`, `favoredsoul`, and `mystic`.
  - **222C-3d — Live-Pipeline Verification:** Verify all 22 classes, 47 variant races, Epic BAB/Save thresholds (`Legendary Dreadnought`), dual-ability casting, full-list/aliased spellbooks, bonus-feat prerequisites, precision/ranged riders, and `18` `authorable-now` deities deferred cleanly to M223.
- [x] **Wave 222D (Task 222.4) — SRD Bestiary, Domestic Livestock, Mounts, Swarm & `compendium/monsters/` Backfill (`public/data/rulesets/dnd35e/{races,subtypes,templates}/`, `src/systems/labor/pasture.system.ts`, `src/rulesets/dnd35e/`, `docs/dnd35e/corpus/compendium/monsters/`, `scripts/audit-dnd35e-corpus/source_inventory.ts`)**: Repair drifted animals/non-vocal monsters (`wolf.json`, `riding_dog.json`, `19` non-vocal/mindless races with `automaticLanguages: []`), author `subtypes/swarm.json` + multi-tag `incomingDamageMultipliers` / Swarm combat primitives, wire Tier-1 `RulesetContract.resolveActorHusbandryProfile?` + Layer-A tag-gated husbandry yields (`requiredSelfTagsAll`/`requiredSelfTagsNone`) + `default` campaign livestock `raceId`/`lifeCycle` binding, add `ovine`/`caprine`/`porcine` stage/compatibility entries, and author `~35–38` missing SRD statblocks across:
  1. **Domestic Livestock, Beasts of Burden & Mounts:** *Cow/Cattle, Sheep, Goat, Pig, Chicken/Poultry, Mule, Donkey, Light Horse, Heavy Horse, Light Warhorse, Heavy Warhorse, Pony, War Pony, Riding Dog, Camel*.
  2. **Regional Wilderness Predators & Ecology Buckets (CR 1/4–8):** *Rat Swarm, Wolf, Dire Wolf, Black Bear, Brown Bear, Dire Bear, Boar, Dire Boar, Badger, Wolverine, Giant Eagle, Owl, Falcon/Hawk, Viper, Constrictor Snake, Giant Spider, Monstrous Scorpion, Ankheg, Bulette, Owlbear, Griffon, Wyvern, Manticore, Troll, Ettin, Hill Giant*.
  3. **Signature Cultural & Dungeon Archetypes (CR 1/2–20):** *Kobold, Goblin, Hobgoblin, Bugbear, Orc, Gnoll, Lizardfolk, Troglodyte, Duergar, Drow, Gargoyle, Minotaur, Ogre, Ogre Mage, Mind Flayer, Wight, Wraith, Mummy, Vampire Spawn, Mohrg, Nightwalker, Iron/Stone/Flesh/Clay Golems, and Planar Outsiders*.
  Plus upgrade `source_inventory.ts` (`extractMonsterEntries`) and backfill full canonical SRD statblock markdown into matching `docs/dnd35e/corpus/compendium/monsters/**/*.md` files, verified with live hydration, advancement, swarm mitigation, and husbandry tests. *(Verified: 37 new races [playable 64 → 66], 19 repaired non-vocal races + `riding_dog`/`badger`/10 familiars + `wolf.json` scent fix, `subtypes/swarm.json` [21 total], 4 yield items, 85 monster `.md` files [73 in-place + 12 new], 3 engine fixes in `archetype_resolver.ts`/`dnd35e_dag_adapter.ts`/`damage_vitality.ts`, 1,661 ruleset files & 5 campaigns 0 errors, 836 source files 100% SSOT coverage, `m222d_bestiary_swarm_livestock.test.ts` 5/5 pass [311 assertions], and 1,000 suite tests + 3 parallel-timeout files passing in isolation; `validate-audit-catalogue.ts` stale `console:*` fingerprints deferred to Wave 222E.)*
- [x] **Wave 222E (Task 222.5) — Full Corpus Re-Audit, Readiness Promotion & Final Verification (`scripts/audit-dnd35e-corpus.ts`, `scripts/validate-audit-catalogue.ts`)**: Run `recompute-primitive-fingerprints.ts` → `refreshCompletedRowLineage()` → `audit-dnd35e-corpus.ts` → curated `lane_patch.ts` promotions across verified `declared-only`, `authorable-now`, `90` newly shipped `cartridge-primitive-missing`, and backfilled `monsters` entries (`0` pending, `0` validation errors, `0` deity promotions to `verified-implemented`), sync `VALIDATION.md` / `REVERSE_GAPS.md` / `RULES_AND_PRIMITIVES.md` / `ARCHITECTURE.md` / `DECISIONS.md` / `SSOT_*.md`, and pass all 8 stages of `./verify.sh`. *(Verified: 3-layer lineage wipe prevention + open-gap validation + `reverse_gap_records.ts` fix + `registry_index.ts` fixes [`Skill:`, `item_enhancements.json`, `jesterbase`, `17` spell aliases, rings/rods/SR]; `224/224` primitive families `complete` [`182` Console + `42` Cartridge], `0` anchor diagnostics, `153/153` Cartridge gaps closed [`0` open]; `1,481` `f18b4e8` reviews restored + `9` family-less `rules` rows mapped; `996` promotions [`390` `declared-only` + `386` `authorable-now` + `90` shipped + `45` Wave 222C-3 feats + `85` complete monsters] → `1,159` `verified-implemented`, `298` unshipped reclassified to `composition-required`, `2` DMG snippets to `reference-only`, `0` deities `verified-implemented`, `9,485/9,485` `complete`, `0` pending, `0` `legacy-unverified`; `tests/core/audit_catalogue_lineage.test.ts` + full verification green.)*
- [x] **Task 222.6 (Deferred Follow-Up from Wave 222D) — Emergent Reproduction Overrides, Dynamic Hybrid Synthesis, Pasture AI & Genealogy Graph (`src/systems/lifecycle/`, `src/systems/labor/pasture.system.ts`, `src/ai/`, `src/types/game-state.types.ts`)**:
  - **Layer-3 Runtime Compatibility Map Overrides:** Extend `collectAllSpeciesCompatibilityRules` with scoped, `sourcePath`-revocable runtime `SpeciesCompatibilityRule` providers (world/area rituals, artifacts, or actor status effects with optional `expiresAtTurn` and `bypassOntologyGate?: boolean`) so magical effects/curses can declaratively add or override pairings (e.g., *male human + female bovine → minotaur*, *male pig + female bovine → cow-pig*, or bloodline curses overriding `human_same`) without bespoke tags or subsystems.
  - **Dynamic Parent-Blending Offspring Synthesis & Race-Based Delivery:** Remove the hard requirement that `gestation_egg.system.ts` only spawns pre-authored `campaign.entities[templateId]`, and add a declarative `synthesisMode: 'blend_parents'` outcome path (`PropertyOverlay` + unioned `species:*` tags + blended natural weapons/abilities/yields) so cross-species hybrids emerge from existing primitives without hand-authored hybrid JSON files.
  - **Pasture-Zone AI & Autonomous Livestock Breeding:** Teach AI movement (`wander.behavior.ts` / `routine.behavior.ts`) to respect `ControllerLink.assignedZoneId` (`PastureZone`) for grazing/herding, and wire compatible-pair `resolveReproductionAttempt` triggers into pasture daily catch-up and/or a rancher `"breed"` husbandry command.
  - **Immutable Genealogy / Heritage Graph (`GameState.genealogy` & `genealogy.system.ts`):** Persist compact, JSON-serializable biological parentage records (`{ entityId, parentIds, birthTurn, speciesKey, raceId?, bloodlineTags }`) in `finalizeNewbornOffspring` that survive death, area unloading, and severed social bonds, and expose pure BFS bloodline queries (`getAncestors`, `getDescendants`, `getBloodRelatives`) to power future emergent effects such as *Familicide*, bloodline curses, dynastic claims, and livestock pedigrees. *(Verified across `task_222_6_emergent_reproduction.test.ts` and all 8 stages of `./verify.sh`.)*

## ✅ Milestone 223: Flagship Unified D&D 3.5e Living-World Campaign (World Bible, Multi-Settlement Continent, Homestead & Victory Paths)

- [x] **Task 223.1 — Unified 3.5e Campaign World Bible & Seeded Multi-Biome Continent (`docs/dnd35e/UNIFIED_CAMPAIGN_DESIGN.md`, `public/data/campaigns/realms-of-shroudgarde/`)**: Authored the World Bible, `coastal_port` demographic profile, `authoredSites` + `civilizedFactionIds` continent worldgen (`src/map/worldgen_continent.ts`, `src/systems/macro/macro_world.system.ts`), `systemic_intimacy` life-sim rules, and expanded `realms-of-shroudgarde` from 75 → 80 interconnected areas (adding `ironhearth_hold`, `sylvanmere_enclave`, `hearthvale_homestead`, `saltwind_port`, `saltwind_dockside`) with 6 authored cultural sites and wild ecology rules.
- [x] **Task 223.2 — Pantheon Deities, Jurisdictional Law Profiles & Competing Faction/Nemesis Hierarchies (`src/systems/religion/deity_registry.ts`, `public/data/rulesets/dnd35e/deities/`, `public/data/campaigns/realms-of-shroudgarde/`)**: Added acyclic leaf SPOC `deity_registry.ts` + `RulesetContract.resolveAllDeities`, 18 non-SRD corpus deities (total 37 ruleset deities; `lendys` kept `source-blocked`), campaign patron `zuggtmoy_patron` (38 merged), 5 `law_profiles.json` with `contrabandItemTags`, 3-level contraband enforcement (L1 inspection/confiscation, L2 merchant buyback refusal + fence bypass, L3 `inspect_contraband` dialogue consequence), generic item concealment & sense-piercing bypass (`concealed:*` / `senses:*` / `suppressedTags`), dual creature-or-item spell sub-targeting (`invisibility.json` `effectUnits`), 3 new cultural factions (`13` total), schemes, phase blocks, nemesis hierarchies, and rumor/knowledge propagation.
- [x] **Task 223.3 — Homestead Claiming, Husbandry/Farming, Leadership Cohorts & 4-Quadrant Social/Household Loops (`public/data/campaigns/realms-of-shroudgarde/`)**: Wired Hearthstone, notice boards, crops (including `moonleaf`), livestock (`dairy_cow`, `wool_sheep`, `barn_chicken`), cultural leaders, altars, Customs Inspector Vance (`customs_inspector_vance_tree`), Black-Market Fence Kestrel, romanceable/cohort-eligible NPCs, baseline schedules/needs/preferences/quest templates, and unified `resolveActorPrimarySettlement` SPOC (`src/systems/labor/settlement.system.ts`).
- [x] **Task 223.4 — Four Declarative Victory/Retirement Paths & Live-Pipeline Campaign Tests (`public/data/campaigns/realms-of-shroudgarde/end_conditions.json`, `ambitions.json`, `tests/integration/unified_dnd35e_campaign.test.ts`)**: Authored 6 ambitions and 4 victory paths plus retirement (`retirement_golden_years`) with dynamic epilogue fragments, verified with live-pipeline tests (including 3-seed deterministic worldgen, 38 merged deities, L2/L1 contraband + *Invisibility* dual sub-target + `senses:see_invisibility` + `suppressedTags`, and owned-settlement resolution), full `verify.sh`, SSOT parity, and `dcss` + `32rogues` sprite parity.

---

# 🎮 Phase 62: Post-M200 Five Pillars — Final Controls, Keybind & Diegetic UX Hygiene Pass (Pillar 3)

Scheduled deliberately **last** (`Decision #8` in `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md`) so every social, worship, crime, homestead, schedule, companion-authority, and campaign-ending interaction introduced in Phases 53–61 is audited and unified once under a clean, conflict-free control and feedback surface.

## ✅ Milestone 224: Final Controls, Keybind & Diegetic UX Coherence Audit

- [x] **Task 224.1 — Unified Verb, Modal & Keybind Audit (`src/constants/verbs.constants.ts`, `src/core/input/`, `src/rendering/ui/`, `public/data/campaigns/*/keybinds.json`)**: Added `VERB_METADATA` covering all 67 `KnownVerb`s + campaign-aware `resolveVerbPresentation` / `sortVerbsForDisplay`, upgraded `VerbMenuPopover` with category headers, `1–9` quick-pick `<Keycap />` badges, and list-first focus (`/` or letter to filter, `Escape` clears filter first), bumped `CURRENT_KEYBIND_REVISION = 4` (`panel.homestead` `[o, p]` → `[o]`, `classic_vi` backfill fix, `clearCommandBindings`), normalized stock campaign `keybinds.json` to `{}`, unified `modal_input.ts` on `commandId`, registered `UIMode.CampaignEnding` in `InputScopeManager`, migrated `HomesteadModal` tabs onto `<Tabs />`, and replaced stale hardcoded key copy (`Backspace`, `[`/`]`, `[U]`, `O/P`) with dynamic bindings.
- [x] **Task 224.2 — Diegetic Feedback, Blocked-Action Polish & Final 8-Stage Verification (`src/rendering/diegetic_descriptors.ts`, `src/rendering/inspect_tooltip.ts`, `src/systems/`, `tests/ui/controls_ux_hygiene.test.tsx`)**: Added Tier-1 `diegetic_descriptors.ts` SPOC (aligned to canonical `DEITY_FAVOR_*`, `*_LOYALTY_*`, `STRESS_CORE_MEMORY_THRESHOLD`, and `FERTILITY_STRAINED_GROWTH_THRESHOLD` constants) gating raw social/psychology/morality/colony/fame/bed-quality numbers behind `getDebugModeEnabled()` across `inspect_tooltip.ts`, `FactionsModal`, `NemesisDossierModal`, `HomesteadModal`, and `CampaignEndingModal`; fixed `VerbMenuPopover` mount focus (`initialFocusRef: listRef`) and `Escape` filter-clear; removed stale `ChronosStrip` `(Backspace)` tooltip and unused `CampaignEndingHook.onConfirmPrimary`; mirrored active targeting friendly-fire warnings in `inspect_tooltip.ts`; rolled out player-guarded `reportActorActionBlocked` across `apply.system.ts`, `gameplay_input.ts`, `social_action_executor.ts`, `religion.system.ts`, `clergy_rites.ts`, `companion_commands.system.ts`, `settlement.system.ts`, `farming.system.ts`, `pasture.system.ts`, `construction.system.ts`, `corpse.system.ts`, `light_emitter.system.ts` (incl. `refuelLightEmitter`), `disguise.system.ts` (`applyDisguiseFromTool`), and `resurrection_resolver.ts`; rewrote vacuous assertions in `tests/ui/controls_ux_hygiene.test.tsx`; updated `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, SSOT (`841` unique registered files, `6,350` exports), and audit catalogue (`9485` complete, `0` legacy-unverified); verified full checks + `controls_ux_hygiene.test.tsx`.

---

# 🧰 Phase 63: Self-Adapting Campaign Editor, Cartridge Tooling & In-Game Dev Console Overhaul

Close the functional bugs, loader/ZIP divergences, D&D 3.5e cartridge blind spots, authoring UX friction, and read-only Dev Tool limitations surfaced in the post-M224 audit—prioritizing **dynamic, schema- and registry-driven tooling** (`CAMPAIGN_SCHEMA_REGISTRY`, Cartridge Zod schema introspection, `DEBUG_COMMAND_REGISTRY`, generic ECS inspection, and an automated `scripts/audit-dev-tools.ts` parity gate in `verify.sh`) so the Editor and Dev Console automatically adapt as Console and Cartridge schemas evolve.

## ✅ Milestone 225: Canonical Campaign Manifest SPOC, Playtest Bridge, Dynamic Defaults & Responsive Validation

Eliminate data loss, playtest session hijacking, parallel file-list drift, hardcoded content IDs, and synchronous main-thread freezes across the Editor and Campaign Loader.

- [x] **Task 225.1 — Single Canonical `CAMPAIGN_SCHEMA_REGISTRY` SPOC (`src/constants/campaign_manifest.constants.ts`, `src/core/loader.ts`, `src/editor/workspace_file_service.ts`, `src/editor/campaign_editor.ts`, `src/rendering/editor/editor_config.ts`, `src/editor/command_palette_index.ts`, `src/rendering/ui/editor/forms/ZodFormPrimitives.tsx`)**: Unify standalone `loadCampaign()`, `MOD_OPTIONAL_CAMPAIGN_FILES`, `workspace_file_service.ts`, `editor_config.ts`, and `command_palette_index.ts` onto one TypeScript-exhaustive `Record<keyof CampaignData, CampaignCategoryDescriptor>` (`filename`, `storage: 'file' | 'transient' | 'ruleset_hydrated'`, `optional`, `groupId`, `tier: 'primary' | 'vocabulary'`, `label`, `customPanel`) so all 22 previously ignored M219 JSON files load on disk, `trigger_templates.json` optionality is unified, transient `triggerBuckets` is auto-excluded from editable tabs, campaign `keybinds.json` is preserved, ruleset-owned base records are stripped cleanly on ZIP export while `loadRulesetBaseContent()` + `normalizeInstalledCampaignData()` hydrate reliably on ZIP import, IDB restore, and `manifest.rulesetId` switches (clearing stale `systemContent` when switching back to `classic`).
- [x] **Task 225.2 — Playtest Bridge Hygiene, Quota Safety & Cartridge Boot Parity (`src/rendering/ui/editor/playtest_bridge.ts`, `src/core/loader.ts`, `src/core/session/session_dom.ts`, `src/rendering/ui/editor/EditorToolbar.tsx`)**: Strip `systemContent` (and ruleset-only base content) before staging playtest payloads (or persist via IndexedDB handoff) to prevent 5 MB `sessionStorage` `QuotaExceededError` on D&D 3.5e campaigns; scope/clear `editor_active_document` so playtesting never hijacks subsequent `EditorSplash` loads, Main Menu campaign starts, or Mod Patch base-campaign diffs; wire `applyCartridgeNewGameHook`, `applySettingsToDOM()`, and `markAllDomainsDirty()` on playtest launch; and pass the active editor `CampaignData` into `PlaySandboxEncounter` instead of hardcoding `'default'`.
- [x] **Task 225.3 — Dynamic Campaign Defaults SPOC & Visual Painter / Simulator / Quick-Fix Remediation (`src/editor/campaign_defaults.ts`, `src/rendering/ui/editor/views/{AreaEditor,AreaStaticPainter,DialogueSimulatorPanel,FactionMatrixEditor}.tsx`, `src/editor/simulation/{arena_state_factory,fuzzer_mock_state}.ts`, `src/editor/balance_simulator.ts`, `src/rendering/ui/editor/labs/{DirectorSandbox,BalanceLab}.tsx`, `src/editor/validation_quick_fixes.ts`)**: Introduce a shared `resolveCampaignDefaults(doc)` helper dynamically deriving `defaultWalkableTileId`, `defaultWallTileId`, `defaultPlayerTemplateId`, `defaultHostileTemplateId`, and campaign asset `basePath` from live campaign data—evicting hardcoded `'floor'`, `'orc'`, `'player'`, and broken JSON-Pointer `basePath` usage across `AreaStaticPainter`, `AreaEditor`, `arena_state_factory.ts`, `balance_simulator.ts` (plus selectable combatant pickers in `BalanceLab`), `DirectorSandbox`, and `fuzzer_mock_state.ts` (fixing the `'protein'` typo); fix `DialogueSimulatorPanel` to construct valid `ComponentBag` objects instead of arrays; guard `ValidationQuickFix` against array-backed categories and symmetric `factions` creation; and switch `FactionMatrixEditor` cell updates from `'replace'` to `'add'`.
- [x] **Task 225.4 — Responsive Validation Pipeline & Async Fuzzer Separation (`src/rendering/ui/editor/editor_store.ts`, `src/editor/campaign_editor.ts`, `src/editor/campaign_validator.ts`, `src/rendering/ui/editor/ValidationDock.tsx`)**: Decouple synchronous `validateWithFuzzer()` (500 simulated turns on UI thread) from live edit validation—running debounced schema + link validation on edits while exposing explicit / worker-offloaded Fuzzer QA via `runFuzzerOffload`—and debounce live `CampaignDataSchema.safeParse()` so typing on 300 KB+ D&D 3.5e campaigns stays smooth; add automated regression tests covering manifest parity, playtest isolation, ZIP round-trips, dynamic simulator arenas, and validation responsiveness.

## ✅ Milestone 226: Schema-Driven Cartridge Editor IoC, Auto-Typed `rulesetData` Forms & Self-Updating Workbenches

Eliminate Tier-1/Tier-2 IoC leaks in the editor, drive D&D 3.5e `rulesetData` forms and reference pickers dynamically from Cartridge Zod schemas and `systemContent`, and ensure Workbenches stay in sync as schemas evolve.

- [x] **Task 226.1 — Tier-1 Cartridge Editor Contract & Blank-Slate IoC (`src/types/ruleset.types.ts`, `src/types/editor_metadata.types.ts`, `src/editor/ruleset_editor_bridge.ts`, `src/editor/blank_slate_campaign.ts`, `src/rendering/ui/ui_utils.ts`, `src/rulesets/{classic,dnd35e}/`)**: Extend `RulesetContract` with optional schema-driven editor hooks—`getRulesetDataSchemas?(): { entity?, item?, rulesetOptions? }`, `getReferenceOptions?(doc, kind)`, and `createBlankSlateSeed?()`—evicting hardcoded `rulesetId === 'dnd35e'` branching and classic equipment slots from `blank_slate_campaign.ts`, and auto-indexing `doc.systemContent` dictionaries dynamically instead of maintaining manual dropdown switches.
- [x] **Task 226.2 — Auto-Rendered D&D 3.5e `rulesetData` Forms & Reference Parity (`src/rulesets/dnd35e/types/system/entity_ruleset_data.types.ts`, `src/rulesets/dnd35e/types/system/{item_system,base_system}.types.ts`, `src/rendering/ui/editor/forms/{ZodFormRenderer,ZodFormContainers,ZodFormPrimitives,zod_form_helpers}.tsx`, `src/editor/{default_record_builder,campaign_link_auditor,reference_index}.ts`)**: Annotate canonical D&D 3.5e `EntityTemplate.rulesetData` / `ItemData` / `RulesetOptions` Zod schemas with `_def.editorMeta` (`zRef('spell')`, `zRef('feat')`, `zRef('race')`, `zRef('class')`, `zRef('domain')`, `zRef('maneuver')`, `zRef('psionicPower')`, `zRef('soulmeld')`, `zTagArray`) plus `z.ZodLazy` and `isNullable` vs `isExplicitlyOptional` form safety so `ZodFormRenderer` automatically renders typed, validated forms and `WhereUsed` indexes nested `rulesetData` references; include `spell:<id>` entries in `effect` reference options matching `campaign_link_auditor.ts`.
- [x] **Task 226.3 — Self-Updating Compound Workbenches (`src/rendering/ui/editor/workbenches/{WorkbenchShell,SettlementWorkbench,DeityLawWorkbench,NpcWorkbench}.tsx`, `src/styles/views/editor.css`)**: Upgrade `SettlementWorkbench` to project merged ruleset defaults (`resolveMergedDemographicProfilesForCampaign` / `resolveMergedSettlementCategoriesForCampaign`) with one-click `"Override in Campaign"` via shared `<WorkbenchRulesetDefaultBanner />` plus a `Macro World & Sites` tab (`rules.macroWorld`); expand curated sections in `DeityLawWorkbench` (`description`, `symbol`, `portfolio`, `oneStepAlignmentRule`, `homePlane`, `allowedAlignments`, `domains`, `offeringValueWeight`, `favorTierBoons`, `altarTakeover`, `prayerInterventions`, `apostasyWrath`, `whisperSnippets`) and `NpcWorkbench` (identity/actor/languages/labor/equipment/inventory/shop/services/traits/husbandry/lifecycle/`rulesetData`, with `spriteId` surfaced via the lazy **Additional Schema Fields** accordion until M227.2 adds searchable comboboxes); and add a dynamic `<WorkbenchAdditionalFieldsCard />` auto-fallback accordion (`Object.keys(schema.shape) - curatedKeys - hiddenKeys`) powered by `workbenchGroup` metadata so newly added schema fields never silently vanish from workbenches.

## ✅ Milestone 227: Authoring UX, Dynamic Navigation Tiering & Visual Workspace Upgrades

Make day-to-day campaign building fast, legible, and safe across large living-world campaigns (`80+` areas, `500+` items/spells/entities) using metadata-driven navigation, searchable schema widgets, and complete visual view CRUD.

- [x] **Task 227.1 — Manifest-Driven Navigation Tiering, Toolbar Declutter & WIP Export Escape Hatch (`src/rendering/editor/editor_config.ts`, `src/rendering/ui/editor/EditorToolbar.tsx`, `src/rendering/ui/primitives/MenuDropdown.tsx`, `src/styles/views/editor.css`)**: Automatically route `tier: 'vocabulary'` registries from `CAMPAIGN_SCHEMA_REGISTRY` out of the 37-tab `Actors & Inventory` bar into a dedicated **Engine Vocabularies / Advanced** group (keeping `tagRegistry` & `systemContent` in `Core Config`) so primary authoring groups stay compact; streamline the top toolbar into structured `File ▾` and `Mod ▾` menus; and restore an explicit **"Export WIP Anyway"** confirmation path (both direct menu options and validation-error fallback dialog) so validation errors never block work-in-progress backups.
- [x] **Task 227.2 — Schema Form & Sidebar Ergonomics (`src/rendering/ui/editor/EditorSidebar.tsx`, `src/editor/{editor_id_validation,schema_metadata_index,reference_index}.ts`, `src/rendering/ui/primitives/{SearchableCombobox,SpriteThumbnail}.tsx`, `src/rendering/ui/editor/forms/{ZodFormRenderer,ZodFormContainers,ZodFormPrimitives,ZodRecordEditor}.tsx`)**: Upgrade `EditorSidebar` with record counts, sort toggles (ID/Name), per-item validation badges, lazy reference-checked delete warnings powered by `ReferenceIndex`, and `:` support in IDs for namespaced tags (`role:guard`, `act:charity`); add searchable fuzzy combobox selectors (`scoreFuzzyTextMatch`, auto-upgrade at `20+` options and all sprite pickers), `z.ZodTuple` renderer, automatic key-level `zRef` foreign-key pickers & AST indexing in `ZodRecordEditor` (`z.record(zRef('entity'), ...)` for `spawnWeights`, `lootTable`, `occupationWeights`, `cohortTemplateByOccupation`), and `spriteId` thumbnail previews alongside ASCII glyphs.
- [x] **Task 227.3 — Rich Visual View Upgrades (`src/editor/{dialogue_tree_ops,faction_matrix_ops}.ts`, `src/rendering/ui/world_graph_canvas.ts`, `src/rendering/ui/editor/{PlaytestLaunchModal,playtest_bridge}.ts*`, `src/rendering/ui/editor/views/{DialogueEditor,AreaEditor,WorldGraph,FactionMatrixEditor,TriggerComposer}.tsx`)**: Add full CRUD to `DialogueEditor` (delete/atomic rename nodes, delete/reorder options, set `startNodeId`, edit `languageId`/`onKnownNodeId`/`onUnknownNodeId`/`suppressProceduralHub`, schema-driven `dynamicType`); render `placedEntities` in `AreaEditor`'s 2D procedural preview with **"← World Graph"** and **"▶ Playtest from Here"** (`<PlaytestLaunchModal />` defaulting to non-destructive staged override); add cursor-anchored zoom/pan, fit-all, fuzzy search, bidirectional curved arrows, simulation cooling, and pill-backed zoom-LOD labels to `WorldGraph` for 80+ area campaigns; add a symmetry toggle + Where-Used link to `FactionMatrixEditor`; and add deterministic baked IDs, schema-driven entity/item/area/status pickers, and explicit value-type modes to `TriggerComposer` variable bindings.

## ✅ Milestone 228: Self-Discovering In-Game Dev Console, Generic ECS Inspector & Automated Tooling Parity Gate

Transform the read-only `DebugOverlay` telemetry modal into a dynamic, registry-driven interactive Developer Console and lock in permanent anti-drift verification via `scripts/audit-dev-tools.ts`.

- [x] **Task 228.1 — Declarative `DEBUG_COMMAND_REGISTRY`, Tabbed Dev Console UI & CSS Token Migration (`src/core/debug_command_registry.ts`, `src/rendering/ui/modals/DebugOverlay.tsx`, `src/styles/views/`, `src/core/input/shortcut_input.ts`)**: Define a single declarative `DEBUG_COMMAND_REGISTRY` (`id`, `category`, `label`, `description`, optional Zod `paramsSchema` with `zRef(...)`, optional `shortcutCommandId`, `buildIntent`) so `DebugOverlay` auto-renders interactive command buttons and live searchable pickers (`entity`, `item`, `area`, `status`, `faction`, `deity`) directly from `state.campaign`—immediately surfacing previously unreachable `DebugFastForwardSchemes` and `DebugPromote`; organize `DebugOverlay` into clean tabs (**Telemetry & Events** | **Commands & World** | **Actor & ECS Inspector** | **Social, Crime & Piety**), replace all inline `style={{ ... }}` with semantic `--ui-*` CSS classes, and derive event-trace filter pills dynamically from `Object.values(GameEventType)`.
- [x] **Task 228.2 — Dynamic World, Clock, Teleport, Spawner & Progression Mutator Intents (`src/types/intents/debug.intents.ts`, `src/actions/{debug.actions,debug_handlers.actions,action.registry}.ts`)**: Replace hardcoded `'orc'` spawning with searchable entity and item spawners by template ID (defaulting via `resolveCampaignDefaults`); register debug commands/intents for Area/Coordinate Teleport, World Clock advancement (`+1h`, Dawn, Night, Next Day/Season/Festival), Ring-2 Macro Tick / Weather Front triggers, Actor mutators (Full Heal + Restore Spell Slots/Pools, Grant XP / Trigger Level-Up, Grant Currency, Apply/Clear Status, Reset Needs & Mood), and Social/Faction/Piety/Bounty adjustments (Faction Standing, Deity Favor/Penance, Clear Bounties).
- [x] **Task 228.3 — Generic Live ECS Component Inspector, Cartridge Provenance Hook & `scripts/audit-dev-tools.ts` Parity Gate (`src/rendering/ui/modals/DebugOverlay.tsx`, `src/types/ruleset.types.ts`, `src/rulesets/dnd35e/`, `scripts/audit-dev-tools.ts`, `verify.sh`, `verify.bat`, `package.json`)**: Build a generic live Actor Inspector in `DebugOverlay` that lets developers select the player, cursor entity, or any world entity and dynamically inspect **every attached `ComponentType`** in `state.components.get(entityId)` (automatically tracking future components without UI edits), augmented by an optional `ruleset.getDebugActorDiagnostics?(state, entityId)` hook for D&D 3.5e derived stats, spellbooks, and `sourcePath` modifier provenance; add `scripts/audit-dev-tools.ts` (`lint:devtools` wired into `verify.sh` / `verify.bat`) verifying (1) 100% `CampaignDataSchema` ↔ `CAMPAIGN_SCHEMA_REGISTRY` ↔ on-disk campaign JSON parity, (2) 100% `ZodFormRenderer` AST coverage across Console + Cartridge schemas with zero unexpected raw-JSON fallbacks, (3) 100% `zRef` dropdown + link-auditor parity, and (4) 100% `IntentType.Debug*` ↔ `DEBUG_COMMAND_REGISTRY` coverage + zero hardcoded campaign content IDs in editor/debug code; verify end-to-end with headless + Preact UI test suites and full verification.

---

# ☣️ Phase 64: Unified Affliction Primitives, Disease & Poison Simulation, Crafting & Contagion

Replace single-shot status timers, dead `pendingSecondarySave` metadata, bespoke ravage silos, and `durationRounds: 10` monster-rider placeholders with a two-layer architecture grounded in `docs/research_notes.md`: ruleset-agnostic **Tier 1 Console** timed multi-stage progression, suspension, jump-skipping, and purge/treatment primitives, topped by a **Tier 2/3 D&D 3.5e** Disease, Poison, Ravage/Affliction, Positoxin, Spell, Treatment, Crafting, and Contagion engine.

## ✅ Milestone 229: Tier-1 Console Multi-Stage Affliction Primitives, `O(stages)` Time-Skip & Tag-Based Purge/Treatment (Completed)

Evolve `StatusEffectsComponent` and `src/systems/status/` without introducing a parallel `AfflictionComponent` or leaking ruleset-specific math into Tier 1 Console.

- [x] **Task 229.1 — `StatusProgressionState` Schema & Dead-Path Eviction (`src/types/components/actor_components.types.ts`, `src/types/campaign/entity.ts`, `src/systems/status/status_apply.ts`, `src/systems/status/status_condition_semantics.ts`)**: Add optional additive `progressionState` on `ActiveStatusEffect` (phase `'incubating' | 'active' | 'awaiting_secondary'`, `turnsUntilNextCheck`, `repeatIntervalTurns`, `consecutiveSuccesses`, `recoverySavesRequired`, `maxStages`, `treatmentSaveBonus`, `lockedByTags`, `isHiddenUntilOnset`, `sourcePayloadId`, `origin`, `deliveryVector`, `overrideDc`), keeping saves 100% JSON-serializable and backward-compatible; unify or evict the currently unwired `ActiveStatusEffect.pendingSecondarySave` field.
- [x] **Task 229.2 — `O(stages)` Event-Jump Time Advancement & Suspension Freeze (`src/systems/status/status_tick.ts`, `src/systems/status/status_mutation_helpers.ts`, `src/systems/world_time_skip.ts`)**: Upgrade `advanceActorStatusEffectsByTurns` to compute the minimum `turnsUntilNextCheck` across active non-suspended effects and jump directly to each due check in `O(stages)` (supporting `1–4` day / `14,400+`-turn disease incubations during rest/travel without per-turn loops), freezing countdowns strictly under `suspend_status_tag:` wards and signaling rest/time-skip interruption on fatal/incapacitating onset callbacks.
- [x] **Task 229.3 — Tag-Based Purge, Lock Gating & Treatment SPOC (`src/systems/status/status_mutation_helpers.ts`, `src/types/ruleset.types.ts`)**: Add `purgeStatusEffectsMatchingTag` and `applyTreatmentToStatusEffects` supporting tag targets (`effect:poison`, `effect:disease`), optional prerequisite lock checks (`lockedByTags`), optional ruleset `resolveStatusProgressionStage` / `tryPurgeStatusEffect` / `canApplyStatusEffect` hooks, and `"counts as N saves"` vs. `"instant remove"` vs. `"next-save bonus"` semantics; preserve full `expiredHistory` auditability on every removal/replacement.

## ✅ Milestone 230: Tier-2 D&D 3.5e Core Disease, Poison & Ability-Loss Engine (Pass 1 — Completed)

Implement the canonical D&D 3.5e exposure, progression, ability-loss, and cure pipelines on top of Milestone 229 primitives—evicting the `pendingSecondarySave` gap and the bespoke `resolveExpiredRavageSecondarySave` silo.

- [x] **Task 230.1 — Declarative `DiseaseDefinition` / `PoisonDefinition` Zod Schemas & Shared Ability-Loss SPOC (`src/rulesets/dnd35e/afflictions/affliction_schemas.ts`, `src/rulesets/dnd35e/combat/ability_loss_helper.ts`)**: Author Zod schemas supporting `kind` (`disease | poison | ravage | affliction | positoxin`), `magicClass` (`ex | su | sp`), `deliveryVectors`, `defaultDc`/`saveType`, `incubation` (`immediate` or dice + unit), multi-term `initialEffects`/`periodicEffects` (ability damage/drain, HP damage, conditions, `drainEscalationSave`, `prevent_hp_recovery`, `prevent_natural_ability_healing`, threshold triggers like *Blinding Sickness*, `onDeathOrZeroScore` hooks), `recovery` (`consecutive_saves | total_saves | magic_only | single_stage`), `cureRequirements`, `targetingAndBypass`, and composable Dragon #322 `qualities`; extract `applyDnD35eAbilityLossToActor` SPOC (wrapping `applyAbilityScoreLoss` + `evaluateAbilityCollapseState`) and replace inline `curAb.damage + amt` mutations across `invariant_enforcement.ts`, `strike_declarative_rider_apply.ts`, `breath_weapon_resolver.ts`, and `strike_on_hit_damage.ts`.
- [x] **Task 230.2 — Canonical Exposure & Progression Pipeline (`src/rulesets/dnd35e/afflictions/affliction_exposure.ts`, `src/rulesets/dnd35e/afflictions/affliction_progression.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`)**: Implement `exposeActorToAffliction` checking live DAG immunities, `Ex`/`Su`/`Sp` distinctions (e.g., Monk *Purity of Body* vs. magical/supernatural diseases), `antimagic` bypass, and routing **all** initial and periodic saves through `resolveActorSavingThrow` (honoring `deliveryVector`, `effectTags`, *Antitoxin* `+5`, Dwarven `+2`, *Scavenging Gullet*, *Ability Focus*, reroll pools, and reaction prompts); implement `resolveStatusProgressionStage` for incubation → automatic onset (no save for disease), 1-minute secondary poison saves, repeating daily saves, `consecutiveSuccesses` recovery, `damage_drain_escalation`, `ravage` alignment/Charisma scaling, and `resistedByStatusIds` parity.
- [x] **Task 230.3 — Tag-Based Cure, Lock-Clearing, Healing Gate & RAW `Heal` Skill (`src/rulesets/dnd35e/afflictions/affliction_cure.ts`, `src/rulesets/dnd35e/magic/spell_cast_effects.ts`, `src/rulesets/dnd35e/skills/dungeon_skill_verbs.ts`, `src/rulesets/dnd35e/combat/maneuver_healing.ts`)**: Route `neutralize_poison`, `remove_disease`, `Heal`, `remove_curse`/`break_enchantment`, and curative consumables through `affliction_cure.ts` (matching `effect:poison`/`effect:disease` tags across `on_hit_rider:*` and weapon/item toxins, enforcing `healingCasterLevelCheckDc` and curse-lock prerequisites for *Mummy Rot* / *Scourge*, `spellResistanceFromDc`, and `gripping` save credit); split `Heal` skill First Aid (`DC 15` stabilize) from RAW **Treat Poison / Treat Disease** (check vs. affliction DC → `+4` competence bonus on next save); and evict `resolveExpiredRavageSecondarySave` once ravages route through the unified progression engine.

## ✅ Milestone 231: Core SRD Disease/Poison Registries, Bestiary Rider Migration & Delivery Integration (Pass 1 — Completed)

Replace prose descriptions and `durationRounds: 10` `sickened` placeholders with authoritative Tier-3 JSON definitions wired across natural attacks, weapon coatings, traps, clouds, and spells.

- [x] **Task 231.1 — Loadable `diseases/` & `poisons/` Registries (`src/core/loader.ts`, `src/rulesets/dnd35e/srd_registry.ts`, `src/rulesets/dnd35e/types/dnd35e_system.types.ts`, `scripts/run-validator.ts`)**: Register `diseases` and `poisons` in the D&D 3.5e system content loader, validator cross-reference checks, Vite bundle build, and editor reference pickers; author the core SRD diseases (`blinding_sickness`, `cackle_fever`, `demon_fever`, `devil_chills`, `filth_fever`, `ghoul_fever`, `mindfire`, `mummy_rot`, `red_ache`, `shakes`, `slimy_doom`) and core SRD poisons (all 28 DMG injury/contact/ingested/inhaled toxins plus monster venoms referenced by existing bestiary races).
- [x] **Task 231.2 — Natural-Weapon, Weapon-Coating, Spell & Cloud Wiring (`src/rulesets/dnd35e/combat/combat_exchange_phases.ts`, `src/rulesets/dnd35e/combat/weapon_coating_resolver.ts`, `src/rulesets/dnd35e/combat/strike_declarative_rider_apply.ts`, `src/systems/field.system.ts`, `public/data/rulesets/dnd35e/races/*.json`)**: Route `resolveNaturalWeaponOnHitRiders` through `exposeActorToAffliction` (applying real `abilityDamageStat`/dice/secondary saves while keeping attacker-specific DC overrides); carry declarative `poisonId` + qualities on `CoatingComponent` and weapon mishaps (`weapon_coating_resolver.ts`, including natural-1 attack-roll Reflex `DC 15` self-exposure if authored); update `ghoul`, `dire_rat`, `rat_swarm` (both `1d3 Dex` and `1d3 Con`), `mummy` (`type: 'disease'` + `curse` lock + `Su`), `wyvern`, `giant_spider`, `giant_centipede`, `monstrous_scorpion`, and `medusa` JSONs (leaving `troglodyte` stench as a `poison`-typed `sickened` effect per SRD); wire `contagion`, `poison`, `delay_poison`, `delay_disease`, `neutralize_poison`, `remove_disease`, `antitoxin`, and `periapt_of_proof_against_poison` cleanly onto the new SPOCs.

## ✅ Milestone 232: Diagnostics UI, Blind Incubation Option & Pass 1 Verification (Completed)

Surface clear source/stage/countdown telemetry for players (solving the *"what is afflicting me?"* playtest issue), add optional secret-save incubation, and prove the entire lifecycle through live-pipeline tests.

- [x] **Task 232.1 — Active-Effect Stage Projection & Optional Secret Incubation (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts`, `src/rendering/ui/`)**: Extend `ActiveEffectDisplayDTO` with optional `stageLabel` (`"Incubating"`, `"Stage 2/2"`, `"Recovery 1/2"`, `"Suppressed"`), `nextCheckIn`, and `isHidden` (hiding incubating diseases until onset or diagnosis via `Heal` / *Detect Disease* when the campaign ruleset option enables blind initial saves); display affliction source, delivery vector, and lock hints (e.g., *"Curse-locked: Break Enchantment / Remove Curse required"*) in HUD vitals, Inspect tooltip, and Character Sheet.
- [x] **Task 232.2 — Authentic Live-Pipeline Test Suite & SSOT Sync (`tests/dnd35e/afflictions/`, `docs/ssot/`, `docs/SSOT_*.md`)**: Add live-pipeline tests covering: (a) *Wyvern* / *Spider* / *Scorpion* 2-stage poison with *Antitoxin* (`+5` alchemical) & *Dwarven* (`+2`) & `Delay Poison` suspension, (b) *Filth Fever* `1d3 day` `O(stages)` jump incubation → no-save onset → daily saves → 2-in-a-row recovery, (c) *Mummy Rot* `Ex`/`Su` Monk interaction + `DC 20` healing CL block + `remove_curse` then `remove_disease` sequence, (d) `Scavenging Gullet` `ingested` vector save, (e) *Treat Poison/Disease* `+4` competence bonus vs. First Aid, (f) *Ability Damage* `0`-score collapse (`STR=0` paralyzed, `CON=0` dead) + `prevent_natural_ability_healing`, (g) `golden_ice_ravage` routed through the unified stage resolver, and (h) save/load round-trip; update SSOT registries, primitive fingerprints, and pass all 8 stages of `./verify.sh`.

## ✅ Milestone 233: Venom Harvesting, `Craft (poisonmaking)` & Dragon #322 Magic Poison Qualities (Pass 2)

Expand the economic and crafting loop on top of the M229–M231 schemas and the existing `corpse.system.ts` `'venom_gland'` harvest tag.

- [x] **Task 233.1 — Corpse Venom Harvesting & `Craft (poisonmaking)` (`src/rulesets/dnd35e/afflictions/affliction_crafting.ts`, `src/systems/corpse.system.ts`, `src/systems/labor/workshop.system.ts`)**: Consume `'venom_gland'` corpse harvests into raw venom reagents (`1/6` market value sale or raw-material discount), implement `Craft (poisonmaking)` weekly progress (`check × DC` gp/week, ruin on fail by `5+`, `Craft (alchemy)` substitution at `-4` penalty), and integrate with existing crafting/workshop actions and inventory items.
- [x] **Task 233.2 — Composable Dragon #322 Magic Poison Qualities (`affliction_schemas.ts`, `affliction_exposure.ts`, `affliction_progression.ts`, `affliction_cure.ts`)**: Fully wire item-instance and definition-level poison qualities—`concentrated` (max damage/duration), `potent` (`+50%`), `gripping(1..5)` (blocks natural healing until `N` daily saves; `neutralize_poison` counts as 1 save), `mounting` (`+2` DC per fail up to `2×`), `repeating` (daily secondary damage), `destructive` (converts damage to permanent drain at `0`), `contagious` (1-touch contact transfer), and `spell_resistant` (`SR = base DC`)—plus `Brew Potion` pricing metadata (`poisonCost × SL × CL`).

## ✅ Milestone 234: Contagion, Environmental Vectors & Extended Splatbook Packs (Pass 2)

Unlock optional gritty campaign mechanics and high-level/exotic toxin categories using purely declarative Milestone 230 schemas with zero core engine rewrites.

- [x] **Task 234.1 — Opt-In Contagion, Tainted Water/Food & Environmental Exposure (`src/systems/field.system.ts`, `src/rulesets/dnd35e/afflictions/affliction_exposure.ts`)**: Add declarative opt-in contact contagion hooks (including `asymptomaticCarrier` on natural `1` initial save if campaign-enabled and stage-gated contagiousness like *Darkrot* / *Dancing Death*), tainted food/water container contamination hooks, and area-hazard environmental disease triggers (sewers/unsanitary damage > Con, biting insect clouds/swarms, and `Detect Disease` / `Heal` `DC 20` diagnosis).
- [x] **Task 234.2 — Extended Exotic Toxin Packs & Ability-Healing Modifiers (Optional Tier-3 Content Packs)**: Add declarative support/content packs for BoED **Ravages & Afflictions**, Libris Mortis **Positoxins** (undead-affecting), **Magic-Infused / Antimagic Poisons** (bypassing magical immunities, magical save bonuses, and magical ability restoration), **Psychic Poisons** (Will save on mind-affecting/divination spellcasting against tainted targets), and `prevent_natural_ability_healing` / `prevent_magical_ability_healing` modifier enforcement inside daily rest recovery.

---

# 🔎 Phase 65: Systematic Rules Content ↔ Engine Parity Audit (Prose-Only, Missing Traits & Tag Alignment)

Systematically audit every D&D 3.5e ruleset registry (**1,762 JSON files across 21 directories** + 12 top-level files, incl. Phase 64's `diseases/` and `poisons/`) and all **5 campaigns** (`default`, `dnd35e-crypt`, `megacampaign`, `realms-of-shroudgarde`, `shroudgarde`) to eliminate prose-only features, missing PHB/SRD traits, inert/orphaned tags, schema mismatches, and drifted campaign shadow-copies surfaced during the Phase 64 audit.

Milestones **M236–M251** are balanced by actual data density (~**135–250 KB** per ruleset slice) and dependency order (foundation taxonomy first, then classes/races/dragons, feats/skills/subsystems, the 4 balanced spell-school buckets, items, and finally cross-campaign alignment).

## ✅ Milestone 235: Automated Content-Parity Scanner & Baseline Report

Build read-only discovery tooling first so every subsequent cleanup milestone works from an exhaustive, verifiable inventory rather than ad-hoc greps.

- [x] **Task 235.1 — `scripts/audit-content-parity.ts` Scanner**: Inspect all 21 ruleset registries (`classes`, `conditions`, `creature_types`, `deities`, `diseases`, `domains`, `feats`, `items`, `maneuvers`, `poisons`, `psionic_powers`, `races`, `shadow_mysteries`, `skill_tricks`, `skills`, `soulmelds`, `spells`, `subtypes`, `templates`, `truename_utterances`, `vestiges`) plus the 12 top-level files (1,762 JSON files) and classify entries as `wired`, `prose-only`, `tag-or-schema-mismatch`, `missing-reference`, or `intentionally-narrative`, sharing extracted core protocol-tag validation (`scripts/shared/protocol_tag_validator.ts`) with `scripts/run-validator.ts`.
- [x] **Task 235.2 — Prioritized Parity Report & Baseline JSON (`docs/dnd35e/CONTENT_PARITY_REPORT.md`, `docs/dnd35e/content_parity_baseline.json`)**: Emit a deterministic grouped backlog keyed to M236–M251 separating engine primitive gaps, schema/tag alignment, and pure JSON fixes, plus a tiered cross-campaign drift diff across all 5 campaigns.

## ✅ Milestone 236: Foundation Taxonomy, Domains, Deities & Ruleset Tables (~315 KB, 111 files + tables)

Audit the foundational definitions that classes, races, and spells inherit from (`creature_types/` 15, `subtypes/` 21, `templates/` 16, `domains/` 22, `deities/` 37, plus `familiars.json`, `leadership.json`, `command_authority.json`, `stage_tables.json`, `species_compatibility.json`, `demographic_profiles.json`, `settlement_categories.json`, `reincarnate_tables.json`).

- [x] **Task 236.1 — Creature Types, Subtypes & Templates (`creature_types/`, `subtypes/`, `templates/`)**: Verify all 15 creature types, 21 subtypes, and 16 templates (incl. `half_fiend` poison immunity, `half_celestial` disease immunity) for missing traits, immunities, and `Ex`/`Su`/`Sp` qualifiers; align canonical `DND35E_IMMUNITY_KEY` tokens, add `native` and `psionic` subtypes, enforce pure SRD `lich` (no SR, d12 HD, `polymorph` immunity, `+4` Turn Resistance, `+8` stealth/perception), wire `auto_succeed_move_silently` on `incorporeal`, `weapon_bypass:<align>` on alignment subtypes, and `hdScalingByHd` / existing SLAs / declarative Smites on `half_celestial` & `half_fiend`.
- [x] **Task 236.2 — Domains, Deities & Ruleset Tables (`domains/`, `deities/`, top-level tables)**: Verify all 22 domains (incl. `destruction.json` → `contagion`), 37 deities, `familiars.json`, `leadership.json`, and core progression/compatibility tables resolve every granted power, spell, and domain reference cleanly; wire `death`, `destruction`, `strength`, `travel`, `animal`, and `magic` granted powers via canonical SPOC primitives and populate thematic `prayerInterventions` across all 18 non-PHB deities.

## ✅ Milestone 237: Core 11 PHB Classes Parity (11 files, 175.9 KB)

Audit the 11 core PHB classes (`barbarian`, `bard`, `cleric`, `druid`, `fighter`, `monk`, `paladin`, `ranger`, `rogue`, `sorcerer`, `wizard`) first so the highest-traffic player features reach full parity.

- [x] **Task 237.1 — Core PHB Class Features & Confirmed Fixes (`public/data/rulesets/dnd35e/classes/`)**: Resolved all 134 M237 parity findings cleanly across all 11 PHB classes + `feats/mighty_rage.json`, generalized Tier 1 (`weekly` refresh, post-expiry `onExpireConditionId` + tag suppression) & Tier 2 (`class_level` linear formulas, `minClassLevel` rule overrides, feature `damageReduction`/`creatureTypeOverride`/`grantedSubtypes`/`milestoneOfFeatureId`, `unarmed_bypass:`, `melee_save_or_effect`, partial HP-bank `self_heal` + `multiplyClassLevelByAbilityMod`, `casterLevelDivisor`, `sameSourceStackKey` forwarding on `status_buff`/`aoe_ally_buff`, auto-derived `evasionTier`, situational/passive-aura conditional save projection in `resolveActorSavingThrow`, natural terrain `Camouflage`, and evicted hardcoded `status:rage_active` logic from `combat_acf_riders.ts`), fixed origin/immunity scopes (`purity_of_body`, `diamond_body`, `venom_immunity`, `divine_health`) and SRD stacking (`barbarian.indomitable_will` untyped vs morale, `rage` untyped STR/CON + improved CON duration), and verified end-to-end via `tests/dnd35e/m237_core_phb_classes_parity.test.ts` and all 8 `verify.sh` stages.

## ✅ Milestone 238: Non-PHB Base Classes Parity (23 files, 195.1 KB)

Audit the 23 non-PHB base classes (`duskblade`, `archivist`, `shadowcaster`, etc.).

- [x] **Task 238.1 — Non-PHB Base Class Features & Origin Scoping**: Extended shared Tier 1 (`CONSOLE_TRAIT_TAG.NoBreathe` in `breath.system.ts`) and Tier 2 primitives (`DND35E_FEATURE_TAG.DivineGrace`, `DND35E_TRAIT_TAG.SeeInDarkness`/`NoBreathe`, `SensoryProfile.seeInDarkness`, `TileLightReading.isMagicalDarkness` + `evaluateConcealmentAndSenses` magical-darkness gating, `hasActorImmunity` SPOC in `semantic_tags.ts`, and `pact:bound_vestige` DAG ordering before class-feature condition evaluation); fixed 4 runtime bugs (missing `energy_drain` melee rider immunity check in `combat_exchange_phases.ts`, `immunities[]`-only checks bypassing `immune:*` tags in `spell_cast_units.ts`/`psionics_resolver.ts`/`invariant_enforcement.ts`, additive `umbral_sight_60` darkvision value `30` yielding `60 ft` total instead of `90 ft`, and missing `feature:divine_grace` tag on `paladin.json` so Paladin/Crusader multiclass suppresses `indomitable_soul` instead of double-stacking CHA to Will); wired `favoredsoul.favored_soul_wings`, `shadowcaster` (`umbral_sight_30`/`60`, `sustaining_shadow_1..4`, mystery milestones), `binder` (`soul_guardian_*` gated on `pact:bound_vestige`), `beguiler.trapfinding`, `soulborn.timeless_body`, `incarnate.true_incarnation`, `crusader` (`steely_resolve_10..30`/`crusader_smite_2` milestones), and `soulknife` (`mind_blade_enhancement_1..5`/`psychic_strike_2d8..5d8` milestones); updated `scripts/audit-content-parity/` (`directKeys` + `flight:` open prefix); verified end-to-end via `tests/dnd35e/m238_non_phb_base_classes_parity.test.ts` and all 8 `verify.sh` stages. Honestly deferred (no stubs): `soulborn.incarnum_defense`/`share_incarnum_defense`, `binder_bonus_feat` (7 of 8 Tome of Magic feats not yet authored), `archivist.dark_knowledge*`, `beguiler.surprise_casting*`, `duskblade.quick_cast`, `jesterbase.jesters_performance`, `swordsage.dual_boost`, `totemist.*`, `truenamer.*`, and `warblade.battle_*`.

## ✅ Milestone 239: Prestige Classes Parity (24 files, 166.4 KB)

Audit all 24 prestige classes (e.g., `assassin`, `blackguard`, `skullclanhunter`, `knight_of_the_raven`, `righteous_cohort_of_kiri_jolith`).

- [x] **Task 239.1 — Prestige Class Prerequisites & Features**: Built 5 reusable Tier 2 primitives (`DnD35PassiveAuraSchema.recipientScope` `'allies' | 'enemies' | 'all'`, `ability_modifier.capByClassLevelId` via shared `evaluateAbilityModifierFormula` SPOC, `movement_speed_from_land:*` land-derived movement modes surfaced through `resolveDnD35eMovementModes` preserving 60 ft magic-flight fallback, canonical `weapon:ranged` emission in `dnd35e_ranged_adapter.ts`, and class-feature `nextRoundSaveRetry` + 4-axis alignment detection with `aura_${axis}_effective_level` scaling); fixed hidden bugs (`blackguard.dark_blessing` flat `+2` → CHA mod, `duelist.canny_defense` flat `+2` → INT mod capped by `duelist` level + shield exclusion on Canny Defense & Grace, missing `sneak_attack_dice` scaling pools on `assassin` and `blackguard`, dead `target: 'dr'` modifiers on `legendarydreadnought` and `mamluk` migrated to canonical `damageReduction`, `immunity:*` prefix drift on `righteous_cohort_of_kiri_jolith` and `skullclanhunter`, `urbansavant.eyes_of_the_city` `sense:low_light_vision` → `trait:low_light_vision`, and latent `weapon:ranged` gap affecting `righteous_cohort_of_kiri_jolith.rc_empower_leader`); wired `arcane_archer.enhance_arrow_1..5`, `assassin`, `blackguard`, `dragon_disciple`, `duelist`, `dwarven_defender`, `legendarydreadnought`, `mamluk`, `righteous_cohort_of_kiri_jolith`, `shadowdancer`, `skullclanhunter`, `urbansavant`, plus `rogue.slippery_mind` and `binder.soul_guardian_slippery_mind`; calibrated `scripts/audit-content-parity/` (`caster_advancement` rows, `nextRoundSaveRetry`/`grantsBonusDomain`/`companionUpgradeTags`/`domainPowerTradeOption`, `senses:detect_*`), dropping M239 findings from `115` → `27` (0 tag/schema mismatches, 0 dead tags); verified via `tests/dnd35e/m239_prestige_classes_parity.test.ts` and `bash verify.sh`. **Explicitly deferred (no hollow stubs):**
  - `arcane_archer`: `imbue_arrow`, `seeker_arrow`, `phase_arrow`, `hail_of_arrows`, `arrow_of_death`
  - `blackguard`: `fiendish_servant` (companion summoning/progression)
  - `dragon_disciple`: `dd_claws_and_bite`, `dd_breath_weapon_2d8`, `dd_breath_weapon_4d8`, draconic-heritage energy immunity on `dd_dragon_apotheosis`
  - `duelist`: `enhanced_mobility`, `precise_strike_1d6`, `precise_strike_2d6`, `acrobatic_charge`, `elaborate_parry`, `deflect_arrows_duelist`
  - `dwarven_defender`: `mobile_defense` (stance movement-break + 5-ft step exception)
  - `forestreeve`: `natures_rejuvenation`
  - `fortunesfriend`: `lucky_strike`
  - `jobber`: `favored_mark`
  - `legendarydreadnought`: `unstoppable`, `unmovable`
  - `loremaster`: `lore`, `true_lore`
  - `mamluk`: `rally`
  - `ronin`: `banzai_charge`, `infamy`
  - `shadowdancer`: `shadow_illusion`, `shadow_jump_20..160`
  - `skullclanhunter`: `track_undead`, `immunity_undead_fear` (source-scoped fear immunity), ability-damage half of `immunity_ability_damage_drain`
  - `urbansavant`: `urban_savvy`

## ✅ Milestone 240: Humanoid Races Parity (65 files, 159.5 KB)

Audit all 65 humanoid races (all playable PHB/subrace entries plus humanoid monsters).

- [x] **Task 240.1 — Playable & Humanoid Racial Traits (`public/data/rulesets/dnd35e/races/`)**: All 36 automated M240 findings resolved (`36` → `0`). Added shared `normalizeSaveTargetStat`, equipped-item conditional saves in `computeMarginalConditionalSaveBonus`, `classificationOverride: 'sp'` for SLAs, generic spell descriptor/subschool/condition immunity gates (`sleep`, `paralysis`, `phantasm`, etc.), and live hourly environmental cold/heat exposure (`environmental_exposure.ts`, `cold_weather_outfit` in `slot:back`, `endure_elements`, nonlethal recovery suppression). Scoped saves/immunities/skills/DCs/existing-spell SLAs across dwarf, duergar, earth_dwarf, gnome, svirfneblin, elf, half_elf, drow, halfling, air_gnome/air_goblin (`trait:no_breathe`, `immune:suffocation`, `immune:inhaled_poison`), and all 18 `arctic_*`/`desert_*` (`env:cold`/`env:heat`) races; verified `jungle_halfling` UA accuracy. Missing spells (`dancing_lights`, `ghost_sound`, `prestidigitation`) noted for later; `troglodyte` 30-ft Stench aura deferred to Task 241.1.

## ✅ Milestone 241: Non-Dragon Monster Races Parity (97 files, 233.7 KB)

Audit all 97 non-dragon, non-humanoid bestiary races (`animal` 38, `magical_beast` 12, `undead` 11, `outsider` 9, `giant` 8, `elemental` 4, `construct` 4, `vermin` 4, `aberration` 3, `monstrous_humanoid` 3, etc.).

- [x] **Task 241.1 — Bestiary Traits, Immunities & Natural-Weapon Riders**: All automated M241 parity findings resolved (`0` remaining). Added generic Tier 1 `ActiveStatusAuraAnchor` (`status_aura_anchor.ts`) + Tier 2 `proximity_aura_resolver.ts` (troglodyte/ghast stench, basilisk/medusa gaze, frightful presence, `lingerRoundsOnExit`, save-immunity gates), D&D 3.5e `gaze_defense` vision toggle (`normal_gaze`/`avert_eyes`/`close_eyes`), typed on-hit rider strategies (`on_hit_rider_strategies.ts`: paralysis/ghoul-elf exemption, energy drain, ability damage, rust, blood drain, rend/grab/constrict/engulf), Regeneration & Fast Healing (`regeneration_helper.ts`), Beholder 150-ft directional Antimagic Cone (`antimagic_zone.ts`), Displacer Beast concealment, scent tracking, breath/spike special attacks (`special_attack_executor.ts`, `breath_weapon_resolver.ts`), `baatezu`/`tanar_ri` subtypes, `pit_fiend_venom` poison, and 22 RAW monster spells/SLAs.

## ✅ Milestone 242: True Dragon Races Parity (13 files, 249.0 KB)

Audit all 13 dragon files (`dragon` type alone is ~249 KB because each encodes full 12-age-category progression matrices).

- [x] **Task 242.1 — Dragon Age-Category Matrices, Breath Weapons & Immunities**: All automated M242 findings resolved (`0` remaining). Audited all 13 `creatureType: "dragon"` races (`dragon_{black,blue,green,red,white,brass,bronze,copper,gold,silver,iron,purple}.json` + `wyvern.json`) against verbatim `d20srd.org` 3.5e SRD tables: evicted legacy singular `race.breathWeapon`, restored verbatim 12-tier matrices (HD, Size, Ability Deltas, Natural Armor, Speeds/Maneuverability, DR `5/5/10/10/15/15/20/20/magic`, SR, CR, LA, Class Skills, Breath Dice & Size Ranges), corrected Silver immunity (`acid`+`cold`) & `fire` vulnerability, wired all 5 Metallic secondary breaths (`Brass` Sleep Gas, `Bronze` Repulsion Gas via Tier 1 `forced_flee` + `forcedFleeSourceEntityId`, `Copper` Slow Gas, `Gold` Weakening Gas, `Silver` Paralyzing Gas), added Tier 2 `resolveActiveProgressionTier` SPOC, `frightfulPresence` Ex aura projection, `innateCasterLevel` spellbook stacking, `resolveWeightedSpellLoadout` deterministic NPC spell selection (`guaranteedSpells` + `weightedPool`), Wyvern `improved_grab` on-hit rider, Purple Dragon `ignore_skill_size_penalty:hide`, and 7 new combat dragon SLA spells (`dominate_person`, `sunburst`, `gust_of_wind`, `reverse_gravity`, `spider_climb`, `insect_plague`, `wall_of_ice`). Remaining non-combat utility SLAs explicitly handed off to M246/M248/M249.
- [x] **Task 242b.1 — Unified Reversible Age/Size Progression & Verbatim SRD Compendium Parity**: Migrated all 16 tiered races (12 True Dragons + 4 Elementals) to stepwise `abilityAdjustmentsStep` / `naturalArmorBonusStep` with carry-forward fields via memoized `foldProgressionTierSnapshot` + `resolveEffectiveProgressionTier` (`families/progression_tier_projection.ts`). Evicted destructive `syncEntityDragonAgeTier`; kept Horizon 1 `abilityScores.base`, `naturalArmorBonus`, `LifeCycleComponent.birthTurn`, and `levelHistory` immutable for both PCs and NPCs. Added Tier 1 `ActiveStatusEffect.{ageYearsDelta,ageStageOffset}` + `collectActiveAgeShiftFromStatuses` for lossless forward/backward aging, expanded `dragon_external` to all 12 SRD year thresholds + added `wyvern` stage table, fixed `LifeCycleComponent` `initialStageId` init on spawn/builder, fixed Frightful Presence `panicked` `forcedFleeSourceEntityId` tag merge in `applyAuraPayload`, added `movement_speed_fixed:<mode>` (`spider_climb` flat 20 ft), delegated `computeMaxSlaCasterLevel` to `resolveSlaCasterLevel`, updated all 10 `DRAGON *.md` compendium stubs + `docs/dnd35e/true_dragon_parity_ledger.md`, and applied verbatim SRD CR/LA/ability/speed/breath/SLA/classSkill/traitBundle parity across all 10 SRD True Dragons.

## ✅ Milestone 243: Feats Parity — Part 1: A–L (169 files, incl. new PHB2 `infernal_sorcerer_heritage`)

Audit the first alphabetical half of `public/data/rulesets/dnd35e/feats/` (filenames `a*`–`l*`).

- [x] **Task 243.1 — Feats A–L Wiring & Conditional Tags**: All automated M243 parity findings resolved (`0` remaining in `bun scripts/audit-content-parity.ts`, down from `39`; M244 also dropped `66` → `59`). Applied all D1–D5 decisions: fixed hidden A–L bugs (`saving_throw_resolver.ts` `targetTags`, 6 PHB `itemCreationProfile`s, `armor_skin`/`draconic_skin`/`deformity_skin` natural-armor stacking, `guerrilla_*` `classSkillsAdded` builder wiring, `intuitive_attack` dedup, `lliiras_blessing` PGtF p. 176 tags), authored PHB2 p. 80 `infernal_sorcerer_heritage.json` for `infernal_sorcerer_resistance` RAW, wired PHB p. 139 `unarmed_strike_lethal` nonlethal damage routing, wired `good_karma` default-on toggle + reaction prompt, deferred missing cantrip SLAs (`dancing_lights`, `message`) to M248 Task 248.2, added supporting Tier 2 SPOCs (charge profiles, declarative instant-death riders, maneuver strike damage/DC modifiers, shield-bash AC suppression, hover/flyby spatial hooks, conditional passive auras), updated parity scanner checks, refreshed SSOT & primitive fingerprints, and added live-pipeline `tests/dnd35e/m243_feats_al_parity.test.ts`.

## ✅ Milestone 244: Feats Parity — Part 2: M–Z (199 files, 190.6 KB)

Audit the second alphabetical half of `public/data/rulesets/dnd35e/feats/` (filenames `m*`–`z*`).

- [x] **Task 244.1 — Feats M–Z Wiring & Conditional Tags**: All automated M244 parity findings resolved across the 199 `m*`–`z*` feat JSON files (23 JSONs updated). Enforced form-aware V/S spellcasting gates (`natural_spell`, `polymorph`, `baleful_polymorph`, `silent_spell`, `still_spell`), wired Sudden Metamagic (`sudden_empower`, `sudden_enlarge`, `sudden_maximize`, `sudden_widen`) via existing metamagic pipeline + 1/day pool & zero slot bump / no spontaneous cast-time hike, implemented declarative Shock Trooper (`directed_bull_rush` / `domino_rush`), added `split_move_attack.ts` SPOC unifying Spring Attack / Shot on the Run / Ride-By Attack / Flyby Attack, wired mounted/ranged/flight feats (`mounted_archery`, `spirited_charge`, `trample`, `manyshot`, `rapid_reload`, `snatch_arrows`, `quick_draw`, `run`, `whirlwind_attack`, `stunning_fist`, `snatch`, `wingover`), ToB/Epic/Luck/Knowledge feats (`overwhelming_critical`, `stone_power`, `tiger_blooded`, `unnerving_calm`, `white_raven_defense`, `tempting_fate`, `veteran_knowledge`), and hidden RAW fixes (`oaken_resilience`, `shadow_heritage`, `thri_kreen_carapace`, `midnight_dodge`, `song_of_the_white_raven`, `quicken_legacy`, `quicken_spell_like_ability`, `protection_devotion`, `rapid_shot`, `shadowborn_warrior`). Also fixed live-pipeline engine bugs uncovered during testing: DAG `selfTags` forwarding in `dnd35e_melee_helpers.ts`, `effectiveBab` fallback for Stone Power in `combat_exchange_pipeline.ts`, `wielding:*` / `wielding:discipline_weapon:*` tag projection in `dnd35e_passive_aura_helper.ts`, and `autoStabilized` preservation across `lethal_interception.ts` -> `dnd35e_damage_processor.ts` -> `syncDnD35eVitalityAfterHpChange`. Added live-pipeline `tests/dnd35e/m244_feats_mz_parity.test.ts` (6/6 passing).

## ✅ Milestone 245: Skills, Skill Tricks & Alternate Subsystems Parity (134 files: 129 existing + 5 new Level 1 ToB stances)

Audit `skills/` (56, 66.5 KB), `skill_tricks/` (1, 1.5 KB), `psionic_powers/` (42, 39.4 KB), `maneuvers/` (24: 19 existing + 5 new Level 1 stances), `soulmelds/` (4, 10.9 KB), `shadow_mysteries/` (3, 2.8 KB), `truename_utterances/` (3, 4.5 KB), and `vestiges/` (2, 3.4 KB).

- [x] **Task 245.1 — Skills & Skill Tricks (`skills/`, `skill_tricks/`)**: Resolved all M245 skill findings (`0` remaining in `bun scripts/audit-content-parity.ts`). Wired `knowledge_religion` 5+ ranks `+2` untyped `cha_check` synergy scoped to `pool_action:turning` (preserving `skill_ranks_5plus:knowledge_religion` for `reliquary_holy_symbol.json`), aligned `balance` flat-footed exception via `self:balancing` context tag (`trait:balance_uncanny_flat_footed`), and removed non-RAW `knowledge_nature` synergy from `search`.
- [x] **Task 245.2 — Non-Spell Subsystems (`psionic_powers/`, `maneuvers/`, `soulmelds/`, `shadow_mysteries/`, `truename_utterances/`, `vestiges/`)**: Resolved all baseline & hidden RAW findings across all 73 existing subsystem files (24 JSONs updated, 8 Tome of Magic entries aligned to `sourceOrigin: "non_srd"`) and authored all 5 missing Level 1 ToB stances (`leading_the_charge`, `bolstering_voice`, `stance_of_clarity`, `step_of_the_wind`, `hunters_sense`). Generalized existing Tier 2 SPOCs (`DnD35WeaponStrikeRider` with `weaponCondition` / `apply_status_bundle` / `opposed_trip_throw`, `DnD35PassiveAura` on stances, `StatModifierValueFormula` `initiator_level` / `level_matrix` `skill_ranks`, `EntityTagCondition.targetSizeLargerThanSelf`, `excludeSourceEntityId` on `target_grants_attacker_attack_bonus`, `conditionalGrantedTags` live DAG fix, `temporaryDamageReductions` status cleanup, `ignore_difficult_terrain:all`, `ability_damage_healing_per_round` / `ability_drain_healing_per_hour`, `rendProfile` on soulmeld binds, `requiresUnsuppressedSign` on vestige natural weapons, `partialSaveDurationRounds` on psionic powers, and empty-tile `spatial_field` dispatch in `alternate_magic_helpers.ts`). Refreshed scanner & baseline (`0` M245 findings), updated `m221c_batch6_feats_senses_stances.test.ts` / `m221c_batch9_alternate_magic.test.ts` / `m222c_authorable_psionics.test.ts` to RAW, and added live-pipeline `tests/dnd35e/m245_skills_subsystems_parity.test.ts` (6/6 passing).

## ✅ Milestone 246: Spells — Conjuration, Necromancy, Universal, Conditions, Diseases & Poisons (239 files, ~296 KB)

Audit `conjuration`, `necromancy`, `universal` spells plus `conditions/` (48, 24.6 KB), `diseases/` (20, 21.0 KB), and `poisons/` (48, 45.7 KB).

- [x] **Task 246.1 — Conjuration, Necromancy, Universal, Conditions, Diseases & Poisons Parity**: Generalized Tier 1 Console condition flags (`blocksAttacks`, `causesConfusion`) and `RulesetContract.canActorPassSolidObstacle`, plus Tier 2 protocol keys, `DnD35IncomingDamageRider` (non-recursive incoming riders in `dnd35e_damage_processor.ts`), `terrain_sculpt` `fallbackTileTags`, `planar_transit` `plane_shift` + unlimited-destination range bypass (`teleport`, `greater_teleport`, `plane_shift`), `dispel` undispellable roots + declarative curse-tag curing in `remove_curse`, `negate_invisibility_concealment` across concealment/stealth/combat, `passiveAura` & `weaponStrikeRiders` collection from `raceDef.traitBundles`. Updated conditions (`slowed`, `deafened`, `fascinated`), 14 flagged spells (`airbubble`, `astral_projection`, `dimension_door`, `greater_teleport`, `plane_shift`, `bestow_curse`, `bleed`, `amplify_damage`, `death_ward`, `heal_mass`, `stinking_cloud`, `ghoul_touch`, `summon_monster_iii`, `heroes_feast`), authored 8 new spells (`wall_of_stone`, `wall_of_thorns`, `summon_natures_ally_iv`, `summon_natures_ally_viii`, `summon_monster_ix`, `create_food_and_water`, `freezing_fog`, `summon_djinni`) + 3 SRD Genies (`djinni`, `efreeti`, `janni`), wired all M236/M242 domain/template/dragon handoffs, and verified via live-pipeline `tests/dnd35e/m246_spells_conditions_afflictions_parity.test.ts` (4/4 passing, 109 assertions). *(Follow-up handoff: remaining non-M246 genie SLAs `major_creation` [Conjuration], `wind_walk` [Transmutation], `wall_of_fire` [Evocation], and `permanent_image` [Illusion] deferred to M248/M249.)*

## ✅ Milestone 247: Spells — Abjuration & Divination (116 files on disk)

Audit `abjuration` (69) and `divination` (47) spells.

- [x] **Task 247.1 — Abjuration & Divination Parity**: Resolved all `70` baseline M247 parity findings (`0` remaining in `bun scripts/audit-content-parity.ts`), fixed hidden RAW bug `"target": "saving_throw"` → `"target": "saves"` on all 4 `protection_from_*` spells, and completed M236 handoffs (`domains/knowledge.json` L5 → `true_seeing`, `domains/evil.json` L8 → `unholy_aura`, `templates/half_fiend.json` HD 13 → `unholy_aura` 3/day). Added Tier 1 Console SPOC `src/systems/information_query.system.ts` (`executeInformationQuery`, `GameEventType.InformationQueried`, `TrapComponent.detected`, `FieldComponent.interactionWards`, `ActiveStatusEffect.abilityDamageAbsorptionRemaining`, `RulesetContract.evaluateMovementStep` & `onInformationQuery`), Tier 2 Cartridge SPOC `src/rulesets/dnd35e/combat/interaction_ward_resolver.ts` (`evaluateIncomingInteractionWards`, `evaluateMovementApproachWards`, `breakWardsOnHostileAction`), tag-based mental control suspension (`effect:mental_control` / `effect:possession`), finite DR absorption (`remainingAbsorb`), bounded 2-pass non-recursive `shield_other` splitting, `divination_ward_dc` CL checks, `never_flat_footed`, `trait:evasion_breath_weapons`, and updated 54 spell JSONs + `dominated.json`/`charmed.json`. Verified via live-pipeline `tests/dnd35e/m247_abjuration_divination_parity.test.ts` (6/6 passing, 58 assertions).

## ✅ Milestone 248: Spells — Evocation, Enchantment & Illusion (138 files on disk)

Audit `evocation`, `enchantment`, and `illusion` spells plus M236/M242/M243/M246 handoffs.

- [x] **Task 248.1 — Evocation, Enchantment & Illusion Parity**: Resolved all `17` baseline M248 parity findings (`0` remaining in `bun scripts/audit-content-parity.ts`; actionable corpus dropped `166 -> 149`), fixed `12` silent RAW/hollow spell bugs (`bless`, `bane`, `prayer`, `heroism`, `disguise_self`, `miracle`, `prismatic_spray`, `unholy_blight`, `mislead`, `persistent_image`, `project_image`, `searing_light` construct damage, `righteous_wrath_of_the_faithful` `haste` stacking, `trait:sunlight_vulnerability` on `wraith`/`vampire_spawn`/`vampire`). Generalized Tier 1 Console fields (`ActiveStatusEffect.breaksOnHostileAction`, `decoyPool`, `onMovementStepDamage`, `illusionMask`; `FieldComponent.hazardDamage`, `illusionMask`; `RulesetContract.interceptInformationQuery`), Tier 2 SPOCs `src/rulesets/dnd35e/combat/decoy_interception.ts` (`resolveIncomingDecoyInterception` across melee/ranged/spell-strike), `src/rulesets/dnd35e/magic/illusion_mask_resolver.ts` (divination/aura masking for `magic_aura`, `false_vision`, `screen`, `veil`, `hallucinatory_terrain`, `mirage_arcana`, `persistent_image`, `permanent_image`), `evaluateUnseenAttackerStatus` in `sense_resolver.ts` (reusing `resolveActorCombatConcealment` in reverse; evicted static `+2` from `conditions/invisible.json`), `Fire Shield` modal Warm/Chill retaliation & `incomingDamageMultipliers` (`selfTagsAll`, `zeroOnSuccessfulRefHalf`), active-spell `weaponStrikeRiders` (`blessing_of_the_righteous`), `random_effect_table` (`prismatic_spray`), `grant_temporary_sla` (`imbue_with_spell_ability`), and movement/field hazard evaluation in `dnd35e_lifecycle_adapter.ts` (`bloodbriars`, `wall_of_fire`, `whirlwind`). Authored 13 M236/M242/M246 handoff spells (`wind_wall`, `whirlwind`, `wall_of_fire`, `hallow`, `unhallow`, `mass_charm_monster`, `charm_reptiles`, `geas_quest`, `ventriloquism`, `hallucinatory_terrain`, `veil`, `mirage_arcana`, `permanent_image`) and wired swaps into `domains/{air,fire,evil}.json`, `templates/{half_celestial,half_fiend}.json`, `races/dragon_{black,blue,gold}.json`, and `races/efreeti.json` (preserving SRD-verbatim `persistent_image` on `races/djinni.json`). Verified via live-pipeline `tests/dnd35e/m248_evocation_enchantment_illusion_parity.test.ts` (6/6 passing, 110 assertions).
- [x] **Task 248.2 — M243 Feat & Racial Cantrip SLA Handoff (`dancing_lights`, `message`)**: Authored declarative SRD cantrip definitions `public/data/rulesets/dnd35e/spells/dancing_lights.json` (Evocation `[Light]`, shadowy illumination spatial field) and `public/data/rulesets/dnd35e/spells/message.json` (Transmutation `[Language-Dependent]`), registered both in `system_content_spell_ids_*.ts`, and wired `message` 1/day SLA into `feats/communicator.json` and `dancing_lights` 1/day SLA into `races/drow.json`.

## ✅ Milestone 249: Spells — Transmutation (148 files on disk)

Audit all `transmutation` spells plus M236/M242/M246 handoffs and missing SRD `*_mass` siblings.

- [x] **Task 249.1 — Transmutation Parity**: Resolved all `18` baseline M249 parity findings (`0` remaining in `bun scripts/audit-content-parity.ts`; actionable corpus dropped `149 -> 131`, and `unrecognized_immunity_token` dropped to `0` repo-wide across `1,843` files). Fixed ~24 hidden RAW/hollow bugs including `keen_edge` (`item_overlay` + `crit_threat_doubling`), `shillelagh` (`item_overlay` + `+1` + `weapon_damage_size_step: 2` on club/quarterstaff), `magic_weapon` (`item_overlay` +1), `align_weapon`/`align_weapon_mass` (caster-alignment `bypass:<align>` tags), `gaseous_form` (`DR 10/magic`, `movement_speed_fixed:fly: 10`, `sneak_attack` immunity, S/M/DF components), `iron_body` (`DR 15/adamantine`, `halve_movement_speed`, full SRD immunities incl. `blindness`/`deafness`/`electricity`/`stunning`/`ability_damage`), `righteous_might` (CL-tiered `DR 3/6/9` evil/good, `natural_armor_enhancement` non-stacking with *Barkskin*, `strength: 5` domain), `fly` (`movement_speed_fixed:fly: 60` without boosting land speed, focus component), `levitate` (`immune_falling_damage` + vertical lift), `slow` (`halve_movement_speed` + `maxTargetsScaling`), `blink` (`non_visual_miss_chance: 50`, `outgoing_miss_chance: 20`, area `0.5x`, `'blinking'` solid-wall passage), `anvil_of_the_kami` (24-hour duration + generic `crafting_prereq_substitute_max_level: 5` inside `providersSatisfyPrerequisite`), `spell_resistance` (`school: abjuration`, `magic: 5`/`protection: 5`), `command_plants` (`perCL: 14400`, `type:plant`), `control_plants` (`type:plant`), `armored_vermin` (`natural_armor_enhancement`, `type:vermin`), `adrenaline_surge` (`origin:summoned`), `algid_enhancement` (`subtype:cold` + caps), `armor_lock` (`halve_movement_speed`), `baleful_polymorph` (`permanent`), `disintegrate` (`targeting.mode: ray`), `bloodlust` (`level: 4`), `air_walk` (`air: 4` domain), standardized `targeting.maxTargetsScaling` enforcement across `*_mass`/`haste`/`slow`/`feather_fall`, updated ToM `augment_truefriend.json` (`spellthief: 2`), and removed typo duplicate `augment_truefiend.json`. Authored **6** handoff spells (`water_breathing`, `corrupt_water`, `transmute_mud_to_rock`, `move_earth`, `wind_walk`, `major_creation`) + **6** missing SRD `*_mass` spells (`bears_endurance_mass`, `eagles_splendor_mass`, `foxs_cunning_mass`, `owls_wisdom_mass`, `enlarge_person_mass`, `reduce_person_mass`), and wired `domains/water.json` slot `"3"` → `water_breathing`, `races/dragon_black.json` tier `"6"` → `corrupt_water`, `races/dragon_copper.json` tiers `"8"`/`"12"` → `transmute_mud_to_rock`/`move_earth`, and `races/djinni.json` tier `"7"` → `wind_walk`/`major_creation` (keeping Black/Green/Bronze/Gold dragons SRD-verbatim on `(Ex)` *Water Breathing*). Verified via live-pipeline `tests/dnd35e/m249_transmutation_parity.test.ts` (5/5 passing, 82 assertions).

## ✅ Milestone 250: Items, Item Enhancements & Crafting Rules (308 files + 2 tables, 297.2 KB)

Audit `items/` (308: 114 tools/wondrous, 106 armor, 77 weapons, 11 consumables; 267.3 KB), `item_enhancements.json` (25.2 KB), and `crafting_rules.json` (4.7 KB).

- [x] **Task 250.1 — Magic Tools, Wondrous Items, Consumables & Compound Tags**: Resolved all `46` remaining M250 parity findings (`0` remaining in `bun scripts/audit-content-parity.ts`; actionable corpus dropped `119 -> 73`, `dead_tag_no_src_consumer = 0`, `tag-or-schema = 0`, `missing-ref = 0`). Fixed `bottle_of_air` (`immunities`), `belt_of_dwarvenkind` (`skill_context:stonework` + `-2` CHA vs non-dwarf/gnome/halfling), `lens_of_detection` (`skill_context:tracking`), `expandable_pole` (`probeReachFt: 11`), `everburning_torch`/`candle`/`common_lamp` (`lightSource` + implicit carried/dropped/enhancement light emitters), `belt_of_giant_strength_plus{2,4,6}` & `potion_belt` (`waist` slot), `darkwood_heavy_shield` deduped tag, `thieves_tools` PHB `-2` improvised penalty, `activateEquippedItemAbility` SLA dispatch (`spellLikeSpellId`), and full declarative functionality for alchemical splash/thrown weapons (`acid_flask`, `alchemists_fire`, `holy_water`, `thunderstone`, `tanglefoot_bag`, `smokestick`, `oil_flask`, `flour_pouch` via `splash_weapon_resolver.ts`), `glyph_seal`/`glyph_seal_greater`, and `shapesand` (`item_utility_resolvers.ts`).
- [x] **Task 250.2 — Weapons, Armor, Enhancements & Crafting Rules**: Consolidated armor math into `resolveEffectiveArmorStats` SPOC (fixing Mithral `-10%` ASF in `collectEquippedArcaneSpellFailure` and stripping redundant inline `armorStats` from 5 inherited armors), wired `crystal_of_return_{least,lesser,greater}` with anti-clobbering per-item `grantsFreeDraw`, `callRangeFt: 30` recall, and `grantsReturning`, enforced `ammo:*` compatibility on bows/crossbows/slings, updated `item_enhancements.json` (`holy`/`unholy` opposite-aligned negative levels, `bane` conditional `+2`/`2d6`, `brilliant_energy` permanent 20-ft light), and added `"back"` slot affinity to `crafting_rules.json`. Verified via live-pipeline `tests/dnd35e/m250_items_enhancements_crafting_parity.test.ts` (8/8 passing, 76 assertions).

## ✅ Milestone 251: Ruleset Status/Effects & All 5 Campaigns Alignment (5 campaigns)

Audit ruleset `status.json` & `effects.json` plus rule-bearing files across all 5 campaigns (`default`, `dnd35e-crypt`, `megacampaign`, `realms-of-shroudgarde`, `shroudgarde`).

- [x] **Task 251.1 — Cross-Campaign Rule-File Alignment & Declarative Primitives**: Added Tier 1 `movementSpeedMultiplier` + `resolveStatusMovementSpeedMultiplier` SPOC (wired into Classic and D&D 3.5e without double-halving armor speeds), projected status `conditionFlags` into D&D 3.5e `effectiveConditions` & `mergedSelfTags` (`sleeping` -> `helpless`), wired `customStatModifiers` + non-duplicating `statModifiers` fallback bridge (`divine_blessing`, `divine_wrath`, `haste`, `bless`), promoted shared `burning`/`regeneration` into `public/data/rulesets/dnd35e/status.json`, cleaned shadow copies and fixed `fields.json` across both D&D 3.5e campaigns (syncing `scripts/build-realms-of-shroudgarde.ts`), aligned Classic campaigns (`default`, `megacampaign`, `shroudgarde`, plus `scripts/data_importers/compile_megacampaign.ts`), consolidated all 5 D&D 3.5e `isMetal` checks onto Tier 1 `isMaterialMetallic` (`src/utils/material_registry.ts`), and upgraded `scripts/audit-content-parity/` to `M251 findings: 0, Tier A: 0, Tier C: 0`. Verified via `tests/dnd35e/m251_status_effects_and_campaigns_alignment.test.ts` and `tests/scripts/audit_content_parity.test.ts`.

## ✅ Milestone 252: Permanent Parity Gate & Live-Pipeline Regression Verification

Lock in the cleanup so newly authored JSON can never silently ship prose-only again.

- [x] **Task 252.1 — CI/Verification Gate & Explicit Allowlist (`scripts/audit-content-parity/`, `docs/dnd35e/content_parity_allowlist.json`, `verify.sh`, `verify.bat`)**: Added Zod-validated `allowlist.ts` (`prose-only`-only, milestone-agnostic `registry/entryId[.subKey]#code` keys, stale/duplicate/missing/invalid rejection, unconditional Tier A/C drift failure), closed the fail-open `DnD35SystemContentSchema` parse skip with deterministic `system_content_schema_invalid` findings, documented all **72** explicitly deferred M238/M239 features (`M255.1`: 7, `M255.2`: 9, `M255.3`: 11, `M255.4`: 3, `M256`: 42) in `docs/dnd35e/content_parity_allowlist.json`, wired `"lint:parity": "bun scripts/audit-content-parity.ts --check"` as stage **`[5d/8]`** in `verify.sh`/`verify.bat`, and regenerated `CONTENT_PARITY_REPORT.md` / `content_parity_baseline.json` (**0 blocking findings, 0 Tier A/C drift, 72 allowlisted, 0 stale**).
- [x] **Task 252.2 — Live-Pipeline Tests & SSOT Sync (`tests/dnd35e/m252_phase65_live_pipeline_regression.test.ts`, `tests/scripts/audit_content_parity.test.ts`, `docs/SSOT_*.md`, `docs/DECISIONS.md`)**: Expanded gate calibration tests (stale-artifact regeneration hint, unallowlisted vs. allowlisted `prose-only`, disallowed `tag-or-schema-mismatch`/`missing-reference` bypass rejection, Tier A/C fail vs. Tier B pass, stale/duplicate/missing/malformed allowlist, fail-closed `system_content_schema_invalid`), added cross-milestone Phase 65 live-pipeline regression tests across real Dwarf Cleric L7, Drow Wizard L7 vs. Adult Red Dragon, save/load round-trip, and shipped campaigns (`dnd35e-crypt`, `realms-of-shroudgarde`, `default`), recorded **Decision 35**, and synced SSOT maps.

---

# 🧩 Phase 66: Behavioral Traits & Macro-Behavior Strategy Refactoring

**Goal:** Audit the existing Console (`src/systems/`, `src/core/`) and Ruleset Cartridge (`src/rulesets/dnd35e/`, `src/rulesets/classic/`) codebases for scattered subtype/taxonomy switches (`if (def.kind === ...)`, exclusive category branches, and fragmented trigger/temporal/stacking logic) and systematically refactor high-leverage areas onto **Rule 21 (`AGENTS.md`)**: single-point preset profiles projecting orthogonal, JSON-overridable behavioral traits consumed by small macro-behavior strategy engines, while enforcing **Rule 22 (`Validate → Execute → Commit`)**. _(Afflictions were already migrated in Milestone 234 as the reference pattern; full codebase findings, live bugs `B1`–`B10`, and explicit "Keep As-Is" guardrails are documented in `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`.)_

## ✅ Milestone 253: Codebase Evaluation & Taxonomy-Branching Audit

Evaluate the codebase to identify every subsystem where exclusive subtype/taxonomy branching causes fragility, duplication, or mod-hostile coupling, and rank them by maintenance leverage.

- [x] **Task 253.1 — Subsystem Inventory & Smell Scan**: Audited 350+ TypeScript files across Tier 1 Console (`src/systems/`, `src/ai/`, `src/actions/`, `src/core/`) and Tier 2 Cartridges (`src/rulesets/dnd35e/`, `src/rulesets/classic/`), cataloging scattered taxonomy switches (`poolAction.kind`, `CAPABILITY_RULES`, `social_action_executor.ts`, `apply.system.ts`, fields/fluids/crossings/hazards/materials, companion stances/roles, combat maneuvers, immediate reactions, tiered monster synthesis, quest objectives), 10 verified live bugs (`B1`–`B10`), and clean single-point discriminated unions/FSMs to keep untouched.
- [x] **Task 253.2 — Prioritized Refactoring Backlog & Milestone Breakdown**: Published permanent evaluation report in `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`, recorded **Decision 36** in `docs/DECISIONS.md`, and split Phase 66 into 6 topologically ordered, Phase 67-aligned milestones (`Milestone 254a`–`254f`, preserving `M255`–`M256` IDs for `docs/dnd35e/content_parity_allowlist.json`).

## ✅ Milestone 254a: Tier 1 Status Lifecycle, Consumable/Activation SPOC & Rule #22 Fixes

Stabilize the Tier 1 Console status, activation, trap, and damage-queue kernel that all Phase 66/67 systems rest on (`B1`, `B2`, `B3`, `B8`, `B10`).

- [x] **Task 254a.1 — Status Stacking, Metadata Merge & Temporal Lifecycle (`src/systems/status/`, `healing.system.ts`, `rest.system.ts`, `trigger/systemic.ts`)**: Replace the dual 45-field manual spread in `status_apply.ts` with a single metadata merge helper + typed `StatusStackingMode` strategy map (fixing `B1`: 8 silently dropped refresh fields); unify single-turn & bulk countdown/anchor expiry into `evaluateStatusTemporalStep` (`status_tick.ts`); route `wakeSleepingActor` & `applyHealAndCureConsequence` through `removeStatusEffect`; route `healing.system.ts` & `rest.system.ts` through `resolveStatusDefForEffect` + `isStatusEffectSuspended` (`B10`).
- [x] **Task 254a.2 — Unified Activation Budget, Consumable SPOC, `queueDamageInstance` & Trap Rule #22 (`activation_budget.ts`, `effects.system.ts`, `apply.system.ts`, `trigger/player.ts`, `trigger/systemic.ts`, `zap.system.ts`, `light_emitter.system.ts`, `durability.system.ts`)**: Split `validateActivationBudget` / `commitActivationBudget` (fixing `B3`: `processUseAbilityIntent` budget burn on failure); unify 4 consumable flows & 6 charge-deduction copies onto `activateConsumableItem` + `consumeItemChargeOrRemove` (fixing `B8`: dropped `onItemConsumed` & `light_emitter` multi-charge oil deletion); move `captureProfile` filtering ahead of trap disarm/reveal in `processTraps` (`B2`); extract `queueDamageInstance` SPOC across 12 call sites.

## ✅ Milestone 254b: Tier 2 Resource Pool Action Engine, Capability Profiles, Magic Rule #22 & Psionics `effectUnits`

Eliminate the highest-severity Tier 2 taxonomy scatter (`poolAction.kind`, `CAPABILITY_RULES`, tiered races) and prepare alternate magic systems for Phase 67 (`M255.2`–`M256`) (`B5`, `B6`, `B10`).

- [x] **Task 254b.1 — Console Primitives, `POOL_ACTION_DESCRIPTORS` & Polymorphic `POOL_ACTION_UNITS` (`targeting_primitives.ts`, `action_transaction.ts`, `combat/pool_ability_resolver.ts` + callers)**: Extracted Tier 1 Console primitives (`enterTargetingMode`, `pickLivingTargetAtPosition`, `collectTargetsInScope`, `runValidatedAction`, `canConsumeResourcePool`); decomposed the `pool_ability_resolver.ts` monolith into `pool_action_descriptors.ts` + exhaustive `POOL_ACTION_UNITS` (`combat/pool_actions/*`), enforcing Rule #22 (`B5`), eliminating scattered `poolAction.kind` branches, fixing `ledger_resource_pools.ts` drift (`B10`), and replacing the hardcoded `t.trackId === 'monk'` check with `monk.json` `scalingPoolContribution` (`stunning_fist_full_progression_level`).
- [x] **Task 254b.2 — `CAPABILITY_UNITS`, Magic/Psionics/Wish Rule #22 & Additive Psionics `effectUnits` (`magic/`, `modifiers/capability_units.ts`, `cartridge/ability_handlers_*.ts`, `types/system/`)**: Promoted `CAPABILITY_RULES` into self-contained `CAPABILITY_UNITS` + `isOriginSuppressedByAntimagic` (fixing `pact_magic.ts` `'ex' -> 'sp'` bug); enforced two-zone Rule #22 across `psionics_resolver.ts`, `pact_magic.ts`, `shadow_magic.ts`, `truename_magic.ts`, and `wish_effect_resolver.ts` (`B6`); unified `computeScalingRangeFt`, `resolveActorSaveModifierFromDAG`, and shared Zod enums; wired additive `power.effectUnits` → `applyResolvedSpellEffectsToTarget` delegation in `psionics_resolver.ts` (preserving all 42 existing SRD power JSONs and 72 parity allowlist rows); added `SHADOW_MYSTERY_CATEGORY_UNITS`, `TRUENAME_LEXICON_UNITS`, and `PACT_AUGMENTATION_UNITS`.
- [x] **Task 254b.3 — Generic Tiered Race Synthesizer & Tier 2 Hygiene (`families/tiered_race_synthesizer.ts`, `builder/builder_feats.ts`, `magic/spell_cast_effects.ts`, `combat/invariant_enforcement.ts`, `equipment/item_role.ts`, `magic/spell_acquisition_mode.ts`)**: Added generic `synthesizeRaceFromProgressionTier` / `resolveRaceDefaultStageTableId` wired into `dnd35e_spawn_hydrator.ts` and `builder_hydrator_creation.ts`; replaced hardcoded wizard bonus feat IDs with exhaustive `FEAT_SLOT_POLICIES`; cleared the 2 post-M234 affliction `kind ===` stragglers via `resolveAfflictionBehaviorProfile`; extracted `classifyDnD35eItemRole` SPOC and deduplicated `resolveClassSpellAcquisitionMode`; verified via `tests/systems/m254b_console_targeting_transactions.test.ts` and `tests/dnd35e/m254b_pool_magic_psionics_hygiene.test.ts`.

## ✅ Milestone 254c: Tier 2 Combat Pipelines — Reactions, Maneuvers, Breath/Special Attacks & Melee/Ranged Phases

Consolidate parallel Tier 2 combat loops to accelerate `M255.1` (Tome of Battle) and `M256` martial/prestige features (`B9`).

- [x] **Task 254c.1 — Immediate Reaction Orchestrator & `COMBAT_MANEUVER_UNITS` (`systems/combat/reaction_prompt.ts`, `combat/reaction_orchestrator.ts`, `combat/immediate_reactions.ts`, `combat/lethal_interception.ts`, `magic/counterspell_interrupt.ts`, `combat/roll_intervention.ts`, `combat/maneuvers_conditions.ts`)**: Extracted Tier 1 `reaction_prompt.ts` (`isPlayerOrCompanionReactor`, `resolveReactionPolicyMode`, `clearPreArmedReactionPolicy`, `raisePendingReactionPrompt`) and Tier 2 `reaction_orchestrator.ts` (`validateImmediateOrSwiftAction`, `commitValidatedActionBudget`, `INCOMING_REACTION_POOL_UNITS`), routing immediate/swift validation, prompt building, and ally-intercept execution across `immediate_reactions.ts`, `lethal_interception.ts`, `counterspell_interrupt.ts`, and `roll_intervention.ts` (`B9` Site 4); collapsed combat maneuver branching into exhaustive polymorphic `COMBAT_MANEUVER_UNITS` across all 7 maneuvers (`trip`, `bull_rush`, `disarm`, `sunder`, `overrun`, `grapple`, `feint`).
- [x] **Task 254c.2 — Unified AoE Engine, Shared Strike Phases & Turn-Budget SPOC (`combat/aoe_save_payload_engine.ts`, `combat/breath_weapon_resolver.ts`, `combat/strike_shared_phases.ts`, `combat/strike_on_hit_damage.ts`, `combat/on_hit_rider_strategies.ts`, `cartridge/dnd35e_ranged_adapter.ts`, `cartridge/dnd35e_combat_adapter.ts`, `combat/maneuver_resolver.ts`, `skills/perception_check_resolver.ts`, `cartridge/dnd35e_turn_budget.ts`, `spatial/grid_geometry.ts`)**: Unified `executeDragonBreathWeaponMode` and `executeLiveDnD35eSpecialAttackUnit` onto `executeAoESavePayloadLoop` (geometric cone/line targeting + Reflex Evasion parity); shared pre/post strike phases and atomic batched damage (`strike_shared_phases.ts`) between melee and ranged adapters while fixing Rule #22 `B9` Sites 1–3 with live-budget commit preservation; extracted `resolveIntentActionCostProfile` SPOC (preserving RTwP `selfManagedBudget` energy settlement), `measureFootprintToFootprintDistance3DFt`, declarative `ON_HIT_RIDER_PRE_SAVE_CHECKS`, and weapon `mountedChargeDamageMultiplier` (PHB p. 118 RAW + `combineAbstractMultipliers`); verified via `tests/dnd35e/m254c_combat_pipelines_parity.test.ts`.

## ✅ Milestone 254d: Tier 1/2 Environmental, Hazard, Material & Corpse Profiles

Eliminate string-sniffing, synthetic fallback fields, and hardcoded material/creature taxonomies across fields, fluids, crossings, floor hazards, special materials, and corpse harvesting (**No Legacy Fallbacks**).

- [x] **Task 254d.1 — `FieldBehaviorProfile`, `FluidBehaviorProfile`, `CrossingBehaviorProfile` & Zone-Trait Bridge (`utils/{field,fluid,crossing}_profiles.ts`, `types/campaign/world.ts`, `field.system.ts`, `physics/{fluid_physics,temperature_physics,chunk_catchup}.ts`, `crossing.system.ts`, `movement_displacement.ts`, `map/region_graph.ts`, `rest.system.ts`)**: Promoted existing `FieldComponent` zone traits (`blocksLoS`, `blocksLoE`, `suppressedTags`, `movementCostMultiplier`, `hazardDamage`, `spellId`, `casterLevel`, `obscurementProfile`, `illuminationOverride`) + `FieldStepHazardSchema` (`puncture | slippery | trigger_spell`) onto `FieldDefinitionSchema` and hydrated them in `spawnFieldRaw`; evicted `ensureFieldDefinitionExists` and `builtInFields` allowlist; updated all 5 campaigns' `fields.json` + `scripts/build-realms-of-shroudgarde.ts` (plus `dead_magic_zone` showcase in `default/fields.json`); replaced field sniffing, magic `=== 2` magma literal, `Water || Oil` check, 3× `crossingKind === 'bridge' ? 1 : 2`, and hardcoded `'frozen ice sheet'` expiry message with pure `src/utils/*_profiles.ts` SPOCs.
- [x] **Task 254d.2 — Declarative Floor Hazards, `TOOL_APPLY_STRATEGIES`, Data-Driven Special Materials & Tag-Driven Corpse Harvesting (`combat/floor_hazard_*.ts`, `combat/splash_weapon_resolver.ts`, `skills/tool_apply_strategies.ts`, `skills/dungeon_skill_verbs.ts`, `utils/material_registry.ts`, `equipment/special_materials.ts`, `equipment/weapon_profile_parser.ts`, `corpse.system.ts`)**: Replaced 4× duplicated hazard-tag lists with `ItemDefinition.deployment` + `FieldComponent.stepHazard` (`puncture`, `slippery`, `trigger_spell`) and adopted M254a `consumeItemChargeOrRemove` + `queueDamageInstance`; extracted polymorphic `TOOL_APPLY_STRATEGIES`; extended `MaterialDefinitionSchema` + `DEFAULT_CONSOLE_MATERIALS` with `weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases`, and optional `equipmentModifiers` (widening `DnD35SpecialMaterialSchema` to open `z.string().min(1)`, removing all 3 `switch (material)` blocks & hardcoded 5-material loop, showcasing `chitin` in `default/rules.json`); replaced 11 hardcoded `creatureType` checks & `fieldType.includes('fire')` in `corpse.system.ts` with `DEFAULT_CORPSE_HARVEST_RULES` (`excludeTagsAny`) + `incineratesCorpse`. Verified via `tests/dnd35e/m254d_environmental_hazard_material_corpse_profiles.test.ts` (4/4, 60 assertions).

## ✅ Milestone 254e: Tier 1 Social Actions, Companion Stances, AI Mental Breaks, Quests & Event Propagation

Remove content-ID branching and live bugs across social actions, companion AI, mental breaks, quests, and gossip/knowledge (`B4`, `B7`, `B10`).

- [x] **Task 254e.1 — Declarative Social Action Profiles & Rule #22 Hardening (`systems/social/social_action_executor.ts`, `systems/social/social_action_handlers.ts`, `utils/social_action_profiles.ts`, `dialogue.system.ts`, `types/campaign/social.ts`, `religion.system.ts`, `ending/succession.system.ts`)**: Added orthogonal behavioral traits to `SocialActionDefinitionSchema` (`opensGiftPicker`, `itemFilterMode`, `giftAlwaysSucceeds`, `taming`, `secretHookAction`, `contestPowerAxis`, `traitModifierKey`, `affectsMerchantMarkup`, `memoryCounterKey`, `triggersReproduction`, `countsAsPositiveMomentum`, `replyCategoryOnSuccess`/`Failure`) + multi-bond `removeBondKinds` / `removeBondRoleTagsAny`; extracted `resolveSocialActionBehaviorProfile` + exhaustive polymorphic `ITEM_FILTER_STRATEGIES`, `SECRET_CATEGORY_HANDLERS`, `SECRET_HOOK_ACTION_HANDLERS`, and `resolveSocialCheckStrategy` (eliminating 34 hardcoded checks + 2 dialogue checks, enabling `shroudgarde#give_gift` and `default#offer_peace_gift`); enforced Rule #22 via `runValidatedAction` on `executeSocialAction` (`B4`) and `offerAtAltarOrShrine` rival-altar takeover; drove `succession.system.ts` strictly from `BondTypeDefinition.roleTags` via `resolveBondTypes` and evicted `SUCCESSION_KIN_BOND_KINDS`.
- [x] **Task 254e.2 — Companion Stances/Roles, Mental Break Fix, Quest Objective Profiles & Gossip/Knowledge SPOC (`utils/companion_profiles.ts`, `utils/quest_objective_profiles.ts`, `systems/event_propagation.ts`, `ai/`, `systems/ai.system.ts`, `companion_commands.system.ts`, `labor/`, `psychology/`, `quest.system.ts`, `procedural-quest.system.ts`, `gossip.system.ts`, `knowledge.system.ts`, `editor/`)**: Added `COMPANION_STANCE_PROFILES` & `CONTROLLER_LINK_ROLE_PROFILES` across `core/`, `ai/`, `systems/`, `rulesets/dnd35e/`, and `rendering/`; fixed `B7` (`DEFAULT_MENTAL_BREAK_KINDS` valid `AIBehaviorKey`s + `resolveMentalBreakExecutionProfile` in `ai.system.ts` & `friendly_fire.ts`, unified `resolveInspirationKinds` work-rate multipliers in `preferences.system.ts`, promoted `AIBehaviorFn` / `BEHAVIOR_REGISTRY` to stateful `{ intent, state }`); added `QUEST_OBJECTIVE_PROFILES` + co-located polymorphic objective units (fixing `deliver` cohort protection & non-civic notice-board rejection); extracted `src/systems/event_propagation.ts` eliminating `gossip.system.ts` / `knowledge.system.ts` / `knowledge_sim_helpers.ts` drift (`B10`). Verified via `tests/systems/m254e_social_ai_quests_propagation.test.ts` (5/5, 35 assertions).

## ✅ Milestone 254f: Tier 1 Declarative Interaction Verb Registry (`apply.system.ts`) & Minor SPOC Cleanups

Decompose the 1,231-line `apply.system.ts` dual-waterfall monolith and finish remaining low-risk SPOC hygiene.

- [x] **Task 254f.1 — `VerbHandlerDescriptor` Registry for `apply.system.ts` (`systems/apply.system.ts`, `systems/apply/{verb_handler.types,interaction_reach,verb_handlers_interaction,verb_handlers_world}.ts`)**: Decomposed the mirrored `processApplyIntent` + `collectRawValidVerbsForTarget` waterfalls into paired `{ id, verbs, requiresReach, matches, collectValidVerbs, execute }` handler descriptors (`VERB_HANDLER_REGISTRY`), preserving the `IRuleset.resolveSkillVerb` / `getValidRulesetVerbsForTarget` IoC boundary (`ruleset_skill` strictly before `reactions`), fixing custom `campaign.reactions` verb discovery, `'build'` projection, `'talk'` tile elevation `z`, consumable/disguise target parity, and 17× `ApplyResolvedEvent` duplication while preserving all 8 public exports.
- [x] **Task 254f.2 — Low-Risk SPOC Hygiene (`site_materializer.ts`, `durability.system.ts`, `classic_stats.ts`, `ecs_display.ts`, `utils/grid.ts`, `zap.system.ts`, `friendly_fire.ts`, `lifecycle.system.ts`, `field.system.ts`, `chunk_catchup.ts`, `gravity.system.ts`, `movement_modes.ts`)**: Added `SITE_DELTA_BEHAVIOR_PROFILES` (`systems/map/site_materializer.ts`), exhaustive `DURABILITY_TOOL_ROLE_DEFAULT_TAG` & `COMBAT_WEAR_TRIGGER_CONFIG_KEY` maps (`durability.system.ts`), shared `accumulateClassicStatModifier` (`classic_stats.ts`), canonical `resolveItemDisplayName` (`core/ecs/ecs_display.ts`, routing 6 sites), shared `collectConeTiles` (`utils/grid.ts` → `zap.system.ts` + `friendly_fire.ts`), unified `isOffensiveItemEffect` (`friendly_fire.ts` + `lifecycle.system.ts`), replaced `parseSimpleDiceTotal` with `rollDeterministicDice` (`field.system.ts`), extracted `syncSingleActorLifeCycleToTurn` (`chunk_catchup.ts`), and extracted acyclic `getEntityMovementModes` leaf (`systems/movement_modes.ts` → `gravity.system.ts` + `movement_displacement.ts`). Verified via `tests/systems/m254f_verb_registry_and_spoc_cleanups.test.ts`.

---

# 📚 Phase 67: Official D&D 3.5e Content Catalog Parity

**Goal:** Author the complete official D&D 3.5e catalogs across every alternate and core magic/martial subsystem—using official source material to surface and build any remaining missing Console/Cartridge mechanical building blocks so the engine can declaratively express the full breadth of D&D 3.5e rules without content-ID branching.

> **Architectural Invariants for All Phase 67 Milestones (Guide for Future Agents):**
> 1. **Unified Capability Execution & Status Projection (`src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts`):** Spells, SLAs, Psionic Powers, Martial Maneuvers, Shadow Mysteries, Truename Utterances, Vestige active abilities, Soulmeld/Chakra active abilities, and feat/class pool abilities MUST execute effects through `executeUnifiedCapabilityEffects` (`spell_cast_effects.ts` + `aoe_save_payload_engine.ts`), project active status buffs/riders through `resolveActiveStatusCapabilitySource` (with unified `isOriginSuppressedByAntimagic` gating), and enforce action economy through Rule #22 `validateCapabilityActionCost` / `commitCapabilityActionCost`. Capabilities differ ONLY in **resource spent**, **`CapabilityClassification`** (`spell` | `sp` | `su` | `ex`), and **semantic tags**—never create parallel per-subsystem effect engines or spell-only active-status scans.
> 2. **Unified Prestige Advancement (`src/rulesets/dnd35e/progression/prestige_advancement.ts`):** Every Prestige Class that advances an existing class's progression (Spellcasting, Martial Initiator, Psionics, Shadow Magic, Pact Binding, Truenaming, Incarnum, or dual-progression combinations) MUST compose onto `advancedPrestigeTargets: Partial<Record<PrestigeAdvancementSlotKey, string>>` (`arcane | divine | any_spellcasting | martial_initiator | psionics | shadow_magic | pact_binding | truenaming | incarnum`), `advancesSubsystems`, and `deckMode: 'standalone' | 'attaches_to_existing'`. Never add subsystem-specific target-class fields (no `advancedPsionicClassId`, `advancedInitiatorClassId`, etc.).
> 3. **Pre-1.0 Clean Root Fixes (Zero Legacy Fallbacks):** Fix root schemas, callers, JSON registries, and tests directly; never preserve deprecated alias fields or dual-read fallbacks.
> 4. **Declarative Purity & Reusable Building Blocks:** Reuse Tier 1 multi-slot stances (`activeStanceGroups: Record<string, ReadonlyArray<string>>`), Tier 1 reaction prompts (`reaction_prompt.ts`), Tier 2 polymorphic capability registries, generic `parameterizedChoice` (`classFeatureChoiceValues`), and declarative `RuleOverride` action-cost waivers (e.g., `dual_boost` pattern) whenever authoring new subsystem abilities or class features.

## ⬜ Milestone 255: Full Official Catalog Parity — Maneuvers, Mysteries, Utterances, Soulmelds, Vestiges, Powers & Spells

Expand each Tier 3 content registry from its representative parity subset to full official catalog coverage, starting by establishing the shared unified capability & prestige-advancement foundations (`255.1a`) and then building each subsystem catalog cleanly on top of them (`255.1b → 255.2 → 255.3 → 255.4`).

- [x] **Task 255.1a — Unified Martial & Capability Execution Primitives, Unified Prestige Advancement, ToB Multiclassing & Class Parity**:
  - Upgrade Tier 1 `activeStanceGroups` directly to `Record<string, ReadonlyArray<string>>` + `trimConsoleStanceGroupToCapacity` (`stance.system.ts`) and consolidate all martial-stance sites onto plural Antimagic-aware `resolveActiveMartialStanceDefinitions`.
  - Create Tier 2 `src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts` (`resolveActiveStatusCapabilitySource`, `buildSyntheticCapabilitySpell`, `executeUnifiedCapabilityEffects`, `validateCapabilityActionCost`, `commitCapabilityActionCost`) and migrate `dnd35e_dag_adapter.ts`, `strike_on_hit_damage.ts`, and `psionics_resolver.ts` onto it.
  - Generalize `prestige_casting.ts` → `prestige_advancement.ts` (`PrestigeAdvancementSlotKey` covering `arcane | divine | any_spellcasting | martial_initiator | psionics | shadow_magic | pact_binding | truenaming | incarnum` and `advancedPrestigeTargets`), fix per-class & full-PrC Initiator Level (`computeClassInitiatorLevel`), add `deckMode: 'standalone' | 'attaches_to_existing'`, and split per-deck recovery policies (`full_recovery_swift_attack` for Warblade vs `single_recovery_full_round` for Swordsage vs `random_draw_auto_refresh` for Crusader).
  - Build polymorphic `MANEUVER_TYPE_UNITS` & `MARTIAL_COUNTER_UNITS` (strikes, boosts, counters, stances), wire all 7 `M255.1` Warblade/Swordsage allowlisted features + 5 companion stubs (including generic `parameterizedChoice`), author **Master of Nine** (`master_of_nine.json`) + 4 official proof maneuvers (`burning_blade`, `moment_of_perfect_mind`, `wall_of_blades`, `hatchlings_flame`), and extract `system_content_maneuver_ids.ts`.
  - _Allowlist cleanup (`M252`): prune all **7** matching `M255.1` rows (`swordsage`, `warblade`) from `docs/dnd35e/content_parity_allowlist.json` (enforced automatically as stale-entry errors by `[5d/8] lint:parity`)._
- [x] **Task 255.1b-0 — Tome of Battle Reusable Martial & Capability Engine Primitives**: Wire the 5 unwired `DnD35ManeuverStrikeProfileSchema` fields (`aoeExcludeAllyTags`, `rangedTouchAttack`, `convertsAllWeaponDamageType`, `bypassDamageReductionTypes`, `noStrengthBonus`), add `maneuverType: 'utility'`, `actionCost: 'move'`, and per-maneuver `saveDcAbility` (`str | dex | con | int | wis | cha | highest_str_dex`), and deliver reusable primitive gaps `G1–G6` (melee-hit `effectUnits` & post-hit AoE bursts via `capability_effect_bridge.ts`, charge/multi-target/ranged-touch/scaling strike modes, targeted utility/ally/tile maneuvers + reusable `initiative_shift` / `grant_ally_action` / `cleanse_conditions` effect units, counter unit completions incl. IL scaling / approach-teleport / touch counter / `roll_intervention.ts` rerolls / ally-window counters, unified `retaliation_resolver.ts` + declarative reactive stance triggers & `RuleOverride`s, and on-drop/on-hit ally-coordination/rend hooks) verified through authentic live-pipeline tests.
- [x] **Task 255.1b-1 — Tome of Battle Discipline Batch 1: Core Martial Trio (53 entries)**: Author all remaining official *Iron Heart* (19), *Diamond Mind* (19), and *White Raven* (15) maneuvers & stances (Levels 1–9) from `docs/dnd35e/corpus/compendium/maneuvers/` as Zod-validated JSON with 0 parity findings and live-pipeline tests.
- [x] **Task 255.1b-2 — Tome of Battle Discipline Batch 2: Elemental & Shadow Trio (64 entries)**: Author all remaining official *Desert Wind* (24), *Shadow Hand* (22), and *Setting Sun* (18) maneuvers & stances (Levels 1–9) from `docs/dnd35e/corpus/compendium/maneuvers/` as Zod-validated JSON with 0 parity findings and live-pipeline tests.
- [x] **Task 255.1b-3 — Tome of Battle Discipline Batch 3: Brute & Devotion Trio (63 entries)**: Author all remaining official *Devoted Spirit* (21), *Stone Dragon* (21), and *Tiger Claw* (21) maneuvers & stances (Levels 1–9) from `docs/dnd35e/corpus/compendium/maneuvers/` as Zod-validated JSON (completing all **208/208** official Tome of Battle maneuvers & stances) with 0 parity findings and live-pipeline tests.
- [x] **Task 255.1b-4 — Remaining Official Tome of Battle Prestige Classes (7 PrCs)**: Author the 7 remaining official *Tome of Battle* Prestige Classes from `docs/dnd35e/corpus/compendium/classes/prestige/tome_of_battle/` (*Bloodclaw Master*, *Bloodstorm Blade*, *Deepstone Sentinel*, *Eternal Blade*, *Jade Phoenix Mage*, *Ruby Knight Vindicator*, *Shadow Sun Ninja*) using `prestige_advancement.ts` (`martial_initiator` + dual `arcane`/`divine` slots where RAW) and `deckMode: 'attaches_to_existing'`, with 0 parity findings and live-pipeline tests.
- [x] **Task 255.2 — Tome of Magic Full Catalogs (`shadow_mysteries/`, `truename_utterances/`, `vestiges/`)**: Author the complete official selection of Shadow Mysteries (Fundamentals + Apprentice/Initiate/Master paths), Truename Utterances (all 3 Lexicons, Normal & Reversed), and Vestiges (Levels 1–8 + 4 Epic), all **15** Tome of Magic Prestige Classes, **15** ToM bonus/recitation feats, `fortify_armor` canonical rename (save schema v6), unified `capability_effect_bridge.ts` routing, `prestige_advancement.ts` stacking, and prune all **9** `M255.2` allowlist rows.
- [x] **Task 255.2-ext — Tome of Magic Deep Engine Primitives (`M255.2-ext` Deferred Mechanics)**: Wired the remaining novel Tome of Magic class/vestige/feat primitives into reusable Tier 1/Tier 2 SPOCs (`energy_affinity.ts` negative-energy affinity healing/inversion, `crit_immunity.ts` unified `crit_bypass_immune:` / `sneak_bypass_crit_immune:` across 6 combat/spell sites, extended `ActiveStatusFreeMetamagicGrant` with `metamagicFeatIds` / `anyOwnedMetamagic` / `overrideCastingTime`, `ActiveStatusEffect.immuneCapabilityIds`, `pact_magic.ts` `suppressBoundVestige` / `expelBoundVestige` / `exploitAbilityId` / `isPermanent` / `auto_succeed_patron_binding` / `rapid_pact_making`, `counterspell_interrupt.ts` + `spell_cast_units.ts` *Noctumancer* rewards, `roll_intervention.ts` pool-funded `substituteSkillId` for *Disciple of the Word*, and Bucket A pure-JSON upgrades for `child_of_night`, `master_of_shadow`, `knight_of_the_sacred_seal`, `tenebrous_apostate`, and `scion_of_dantalion`) verified via `tests/dnd35e/m255_2_ext_tom_deep_primitives.test.ts`.
- [x] **Task 255.3a — Magic of Incarnum Full Catalog, Engine Bridge, 10 PrCs & 4 Races (`soulmelds/`, MoI PrCs & races)**: Bridge `incarnum.ts` onto `capability_effect_bridge.ts` (`executeSoulmeldGrantedAbility` + `'soulmeld_ability'` in `capability_status_source.ts`) and `prestige_advancement.ts` (`'incarnum'`), author all **67** official *Magic of Incarnum* soulmelds (`63` new + `4` existing), all **10** MoI Prestige Classes (*Incandescent Champion*, *Incarnum Blade*, *Ironsoul Forgemaster*, *Necrocarnate*, *Sapphire Hierarch*, *Soulcaster*, *Spinemeld Warrior*, *Totem Rager*, *Umbral Disciple*, *Witchborn Binder*), all **4** MoI races (*Azurin*, *Duskling*, *Rilkan*, *Skarn*), wire all **8** Incarnum `M255.3` allowlist features (`incarnate` ×4, `soulborn` ×2, `totemist` ×2), and prune those **8** rows from `docs/dnd35e/content_parity_allowlist.json` (`56 → 48`).
- [x] **Task 255.3b — Expanded Psionics & Complete Psionic Full Catalog (`psionic_powers/`, XPH + CPsi base classes & PrCs)**: Wired `prestige_advancement.ts` (`'psionics'`) into `psionics_resolver.ts`, `Elude Touch` `touch_ac` DAG cap, `Font of Power` (`psionic_zero_pp_cost`), `manifesterLevelFormula: 'class_minus_4'` (*Divine Mind*), `uniquePowersPerDayByClassLevel` (*Erudite*), `wild_surge_max_boost` (*Wilder*), `manifestedWeaponProfile` ranged/touch support (*Soulbow*, *Pyrokineticist*), and `resolveEffectivePoolActionCost` class-feature overrides (*Soulknife* `free_draw`). Registered **430** unique XPH/CPsi powers (`plane_shift_psionic` added, 3 duplicates consolidated, 18 unregistered `trait:*` + 5 `immunity:*` tags normalized), **34** mantles (15 standard + 4 elemental variants added), **24** psionic base/prestige classes, **11** psionic playable races, **21** new XPH/CPsi feats (including `psicrystal_affinity`, `extra_aura`, `mantle_focus`), and `autohypnosis` skill. Verified via `tests/dnd35e/m255_3b_psionics_full_catalogs.test.ts` and all content-parity/validator checks (`0` blocking, `0` tag-or-schema, `0` missing-ref, `45` allowlisted).
- [x] **Task 255.3b-ext — Expanded Psionics & Complete Psionic Deep Parity: Remaining Compendium Feats & 154 Tag-Only Psionic Powers**:
  - Upgraded all **154** formerly tag-only XPH/CPsi psionic powers in `public/data/rulesets/dnd35e/psionic_powers/` to full mechanical execution via `capability_effect_bridge.ts` (`effectUnits`, `modifiers`, `appliesStatusId`, `damageDice`, `healDice`, `planarTransit`, `effectLifecycle`, `stat_bundle` rule overrides for `overland_flight_psionic` & `catfall`, and Will-save burst invisibility on `cloud_mind_mass`) plus reusable Tier 1/Tier 2 SPOCs (`adjustResourcePoolCharge` / `transferResourcePoolCharge`, `resource_pool_delta`, `catapsi` inbound PP surcharge spatial fields, `psionic_focus` + `resolveFocusRiderBypassTags`, `power_damage` modifier consumption).
  - Authored and wired all **161** remaining XPH & *Complete Psionic* compendium feats across Metapsionic, Item Creation, Focus/Combat, Manifesting/PP/ML, Mind Blade, Psionic-Racial (27 racial `race_in` prerequisites), Host (shared PLA pools), Illithid Heritage (`feat_count` scaling), Ectopic Form (`summoned_creature:*`), Wilder/Lurk/Soulknife/Divine Mind class support, and General/Utility (`open_minded` skill budget, `mind_strike_swift` swift psychic strike).
  - Consolidated surfaced psionics SPOC gaps (`resolveHdCappedLevelBonus` with class-scoped `manifester_level:<classId>` targeting for *Practiced Manifester*, `resolveResistancePenetrationModifierBonus`, `DnD35ItemCreationProfile` psionic kinds in `item_construction.ts`, `computeMaxAllowedBonusPowerLevel` for *Expanded Knowledge* UI/validation, melee + ranged `on_weapon_strike` focus riders, `enlarge_power`/`chain_power`/`paraelemental_power`/`dazzling_energy`, Overchannel + *Talented*, Wilder Enervation modifiers, and feat-granted `plaUnlocksByHd` across all 4 PLA consumers), verified via authentic live-pipeline tests in `tests/dnd35e/m255_3b_ext_psionics_deep_parity.test.ts` and full 8-stage verification.
- [ ] **Task 255.4 — Core SRD & Splatbook Spell Catalog Completion (`spells/`)**: Complete official spell catalog coverage across all schools and levels (0–9), verifying every authored entry passes the permanent content-parity gate and live-pipeline tests.
  - _Implementation guidance:_ Ensure all spells and SLA features (`duskblade.arcane_attunement`, `shadowdancer.shadow_illusion`, `loremaster.true_lore`) share `capability_effect_bridge.ts` (`spell` vs `sp` classification, Antimagic & SR rules, Rule #22 Validate→Commit action/resource gating) with zero divergent SLA-only effect pipelines.
  - _Allowlist cleanup (`M252`): prune the **3** matching `M255.4` rows (`duskblade.arcane_attunement`, `shadowdancer.shadow_illusion`, `loremaster.true_lore`) from `docs/dnd35e/content_parity_allowlist.json` as each feature is wired (enforced automatically as stale-entry errors by `[5d/8] lint:parity`)._

## ⬜ Milestone 256: Deferred Non-PHB & Prestige Class Features Parity (42 Allowlisted Entries)

Wire the remaining **42** explicitly deferred non-subsystem class features tracked in `docs/dnd35e/content_parity_allowlist.json` (`targetMilestone: "M256"`) so zero `deferred-mechanic` allowlist rows remain.

> _Implementation guidance:_ Reuse the unified foundations from `255.1a` wherever applicable—active/triggered class abilities (`archivist.dark_knowledge_*`, `dragon_disciple.dd_breath_weapon_*`, `shadowdancer.shadow_jump_*`, `arcane_archer.*`, `jesterbase.jesters_performance`, `mamluk.rally`) should execute effects, status projections, and `Ex`/`Su`/`Sp` Antimagic rules via `capability_effect_bridge.ts`; action-economy waivers (`duskblade.quick_cast`) should follow the declarative `RuleOverride` action-waiver pattern established by `swordsage.dual_boost`; and selectable class-feature bindings should compose onto generic `parameterizedChoice` (`classFeatureChoiceValues`).

_Allowlist cleanup (`M252`): retire each feature's row from `docs/dnd35e/content_parity_allowlist.json` and regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` / `content_parity_baseline.json` as it lands (enforced automatically by `[5d/8] lint:parity`)._

- [ ] **Task 256.1 — Non-PHB Base Class Features (17 entries)**: Wire `archivist` (`dark_knowledge_dread_secret`, `dark_knowledge_foe`, `dark_knowledge_foreknowledge`, `dark_knowledge_puissance`), `beguiler` (`cloaked_casting_dc_2`, `cloaked_casting_overcome_sr`, `cloaked_casting_sr_2`, `surprise_casting`, `surprise_casting_move`), `duskblade` (`quick_cast`, `spell_power_2`, `spell_power_3`, `spell_power_4`, `spell_power_5`), `favoredsoul` (`energy_resistance_10`), `jesterbase` (`jesters_performance`), and `spellthief` (`steal_spell_grace`) declaratively and prune matching `M256` allowlist rows.
- [ ] **Task 256.2 — Prestige Class Features (25 entries)**: Wire `arcane_archer` (`arrow_of_death`, `hail_of_arrows`, `phase_arrow`, `seeker_arrow`), `dragon_disciple` (`dd_breath_weapon_2d8`, `dd_breath_weapon_4d8`), `duelist` (`enhanced_mobility`, `precise_strike_1d6`, `precise_strike_2d6`), `forestreeve` (`natures_rejuvenation`), `fortunesfriend` (`lucky_strike`), `jobber` (`favored_mark`), `legendarydreadnought` (`unmovable`, `unstoppable`), `loremaster` (`lore`), `mamluk` (`rally`), `ronin` (`banzai_charge`, `infamy` — `#feature_id_wired_no_json`, distinct from global renown axis), `shadowdancer` (`shadow_jump_20`, `shadow_jump_40`, `shadow_jump_80`, `shadow_jump_160`), `skullclanhunter` (`immunity_undead_fear`, `track_undead`), and `urbansavant` (`urban_savvy`) declaratively and prune matching `M256` allowlist rows.

---

# 🔧 Phase 68: Cross-Cutting SPOC Generalization & Schema Consolidation

**Goal:** Eliminate source-blind effect collectors, subsystem-trapped mechanics, magic-value `DND35E_RULE_KEY` booleans, and one-off flat schema fields surfaced during the Phase 67 Tome of Battle audit so every declarative rule primitive is universally composable across classes, domains, feats, races/monsters, templates, equipped items, stances, spells, and active statuses with zero `.ts` edits ("New Content Mod" Litmus Test, `AGENTS.md` Rules 16–21).

## ⬜ Milestone 257: Effect-Bundle Unification & Declarative SPOC Generalization

### Reasoning & Architectural Motivation
During the Milestone 255 (`Task 255.1b-3`) audit, refactoring *Aura of Perfect Order*'s hardcoded `take_eleven_uses_per_round` into the generic `DnD35EffectBundle.rollSubstitutions` SPOC exposed a wider recurring anti-pattern across the D&D 3.5e cartridge:
1. **Source-blind collectors silently drop valid content:** Different combat/magic resolvers each hand-walk a different subset of an actor's active effect providers (some skip stances/statuses, others skip equipped items, templates, domains, or class features). Whenever a new item, monster trait, prestige class, or stance grants an existing capability (such as a reroll, retaliation, or on-hit damage rider), it silently fails to fire until someone patches the collector.
2. **Universal D&D 3.5e mechanics are trapped inside martial `stanceProfile`s:** Mechanics like constriction damage in a grapple, on-hit healing auras, lethal-save survival, turn-boundary aura pulses, and movement-anchored constraints are core tabletop building blocks shared by monsters (*Constrictor Snake*, *Kraken*), magic weapons (*Vampiric*), classes (*Rogue Defensive Roll*, *Dwarven Defender Defensive Stance*), and spells—not exclusive to Tome of Battle stances.
3. **Magic-value boolean rule keys violate Rules 17 & 21:** Hardcoding single skills (`ignore_skill_size_penalty:hide`, `auto_succeed_move_silently`), 5 separate ASF armor/shield booleans, 3 separate difficult-terrain booleans, duplicate damage-ability booleans, or fixed-count booleans (`deflect_ranged_once_per_round`) forces a new TypeScript enum key and resolver branch every time a new splatbook or campaign author tweaks the parameter (e.g., "Take 15 on Reflex", "ignore ASF for exotic shields", or "deflect 2 ranged attacks/round").
4. **Flat single-ability schema sprawl increases maintenance cost:** `DnD35StrikeProfile` (45+ flat fields) and `ActiveStatusEffect` have accumulated one-off fields for single abilities instead of composing onto reusable effect units or structured behavior payloads.

Consolidating these four areas into canonical, source-agnostic SPOCs removes entire classes of silent integration bugs and drastically accelerates future splatbook, monster, item, and prestige-class authoring. _(Can be executed anytime after `255.1b-3`, either ahead of `M255.2`–`M256` to simplify them or right after Phase 67 completes.)_

- [ ] **Task 257.1 — Unified Active Effect-Provider Collector SPOC (`collectAllActiveActorEffectBundles`)**:
  - **Problem:** Four separate resolvers each scan a partial subset of an actor's active effect sources with divergent Antimagic/suppression logic:
    - `src/rulesets/dnd35e/combat/roll_intervention.ts` (`collectEligibleRollRerollCandidates`): walks classes, domains, feats, races, templates, and items, but **skips active stances and active statuses**.
    - `src/rulesets/dnd35e/combat/strike_on_hit_damage.ts`: walks `strikeOverlay`, stances, feats, races, and the equipped weapon, but **skips class features, domains, templates, non-weapon worn items, and active statuses**.
    - `src/rulesets/dnd35e/combat/retaliation_resolver.ts`: walks spell modifiers, stances, and active statuses, but **skips feats, equipped items, templates, and race bundles**.
    - `src/rulesets/dnd35e/combat/stance_reactive_triggers.ts`: walks `collectActorEffectBundles`, stances, and active statuses, but **skips equipped items**.
  - **Deliverable:** Create a single canonical Tier 2 SPOC `collectAllActiveActorEffectBundles(state, entityId, sysContent, options?)` returning normalized, provenance-tagged (`sourcePath`, `sourceOrigin`, `classification`) active bundles across all 9 live actor sources (class features, domains, feats, races/RHD, templates, equipped items, active stances, active status capability sources, and projected passive auras) with centralized `isOriginSuppressedByAntimagic` and `suppressedBundleIds` filtering. Migrate `roll_intervention.ts` (both `rollSubstitutions` and `rollRerolls`), `strike_on_hit_damage.ts`, `retaliation_resolver.ts`, and `stance_reactive_triggers.ts` onto it, removing duplicate source-walking loops.

- [ ] **Task 257.2 — Promote Stance-Trapped Mechanics onto `DnD35EffectBundle` (Universal Actor/Item/Spell Availability)**:
  - **Problem:** Five reusable tabletop mechanics currently live exclusively under `DnD35ManeuverStanceProfileSchema` (`src/rulesets/dnd35e/types/system/maneuver_system.types.ts`), making them unusable by monsters, magic items, feats, prestige classes, and spells:
    - **`constrictProfile`** (`src/rulesets/dnd35e/combat/grapple_resolver.ts`): move to `DnD35EffectBundleSchema.constrictProfiles` so both grappling stances (*Crushing Weight of the Mountain*) and monster/item traits (*Constrictor Snake*, *Roper*, *Kraken*) resolve through one unified grapple constrict lookup via Task 257.1.
    - **`onMeleeHitHeal`** (`src/rulesets/dnd35e/combat/maneuver_healing.ts`): move to `DnD35EffectBundleSchema.onHitHeals` (generalized with `attackKinds`, `targetCondition`, `sharedWithAlliesWithinFt`) so *Aura of Triumph*, *Vampiric* weapons, Paladin/class auras, and feats share one resolver.
    - **`lethalSaveSurviveConfig`** (`src/rulesets/dnd35e/combat/lethal_interception.ts`): unify `stanceProfile.lethalSaveSurviveConfig`, Rogue's hardcoded `DND35E_RULE_KEY.DefensiveRollInterception`, and boolean `DND35E_RULE_KEY.LethalSaveSurviveAt1Hp` into a single declarative `DnD35EffectBundleSchema.lethalSaveInterceptions` array (parameterized by `saveType`, `dcFormula`, `surviveAtHp`, `halfDamageOnSuccess`, `cadence`, `endSourceOnSuccess`, `exhaustionCost`).
    - **`endOfTurnAllyDrain`** (`src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`): generalize into `DnD35EffectBundleSchema.turnBoundaryAuraPulses` (`phase: 'start_of_turn' | 'end_of_turn'`, `radiusFt`, `targetScope`, `effect` [HP damage/heal/status], `optionalSelfEffectPerTarget`) so *Aura of Tyranny*, damaging environmental auras, and healing aura items share one lifecycle pulse engine.
    - **`maxMoveFtBeforeEnd`** (`src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`): generalize into a movement-anchored constraint on stances/statuses (`movementAnchorConstraint: { maxMoveFt, onExceed: 'end_source' | 'suppress_until_next_turn' }`) reusable by *Roots of the Mountain*, *Dwarven Defender Defensive Stance*, and anchored buffs.
  - **Deliverable:** Migrate all 5 schemas onto `DnD35EffectBundle` (and Tier 1/2 status metadata where appropriate), update all existing maneuver/class JSONs directly (zero legacy fallback reads), and prove cross-source reuse in live-pipeline tests (e.g., monster constrict + item on-hit heal + stance/class lethal interception).

- [ ] **Task 257.3 — Retire Magic-Value & Hardcoded-Count `DND35E_RULE_KEY` Booleans**:
  - **Problem:** Multiple `DND35E_RULE_KEY` entries in `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` bake specific skills, equipment categories, terrain tags, or fixed numeric counts into boolean rule keys instead of parameterized specs or countable `StatModifier`s:
    - **Roll-substitution stragglers:** Fold `AllowTake10UnderStress` (`skill_verb_helpers.ts`), `AllowTake10ManifesterLevelCheck` (`psionics_resolver.ts`), and `take10OnAttackRoll` (`attack_roll.ts` / `combat_exchange_roll_phase.ts`) into the generic `DnD35EffectBundle.rollSubstitutions` SPOC (adding `'manifester_level_check'` / `'caster_level_check'` to `DnD35RollKindSchema` and `allowUnderStress` / `timing` options) and retire the 3 legacy booleans.
    - **Single-skill booleans:** Replace `IgnoreSkillSizePenaltyHide` (`ignore_skill_size_penalty:hide`) and `AutoSucceedMoveSilently` (`auto_succeed_move_silently` in `stealth_resolver.ts`) with skill-parameterized declarative specs (`ignoreSkillSizePenaltySkillIds` / `autoSucceedSkillIds` or skill-keyed rule overrides) so any skill can be targeted from JSON.
    - **5 separate ASF booleans:** Replace `IgnoreAsfLightArmor`, `IgnoreAsfMediumArmor`, `IgnoreAsfHeavyArmor`, `IgnoreAsfLightShield`, and `IgnoreAsfHeavyShield` (`spell_cast_helpers.ts`) with a generic category/tag-filtered ASF exemption or percentage reduction spec (`asfIgnoreEquipmentTags` / conditional `arcane_spell_failure` `StatModifier`s) so *Battle Caster*, *Warmage*, *Beguiler*, *Duskblade*, *Mithral*, and *Twilight* share one math path.
    - **3 difficult-terrain booleans:** Replace `IgnoreSnowIceDifficultTerrain`, `IgnoreNaturalUndergrowthDifficultTerrain`, and `IgnoreAllDifficultTerrain` (`terrain_traversal_resolver.ts`) with tag-filtered `ignoreDifficultTerrainTags: string[]` (with `'*'` for all terrain).
    - **Duplicate & countable booleans:** Remove `WeaponDamageAbilityDex` (`attack_routine.ts`) by migrating remaining JSON callers onto generic `DamageAbilityOverride` (`value: 'dex'`); convert `DeflectRangedOncePerRound` into a countable `StatModifier` (`deflect_ranged_uses_per_round`) resolved via `resolveTypedModifiersWithBreakdown` (honoring `AGENTS.md` Rule 17 so feats/classes granting multiple deflections per round stack cleanly).
  - **Deliverable:** Update schemas, resolvers, `protocol_keys.constants.ts`, all referencing JSON files, parity scanner checks, and live-pipeline tests with zero legacy fallback keys left behind.

- [ ] **Task 257.4 — Consolidate One-Off Fields on `DnD35StrikeProfile` & `ActiveStatusEffect`**:
  - **Problem:** Two central data structures have accumulated single-ability flat fields that obscure the core schema and duplicate existing generic primitives:
    - **`DnD35StrikeProfile`** (`src/rulesets/dnd35e/types/system/maneuver_system.types.ts`, 45+ flat fields): decompose single-maneuver switches into reusable sub-profiles or existing generic `effectUnits`:
      - Replace `fullHealSpellRestoration` (`strike_on_hit_effects.ts`) by routing *Strike of Righteous Vitality* through the existing canonical `heal` spell `effectUnits` via `capability_effect_bridge.ts`.
      - Replace `targetManufacturedWeaponOnly` + `willHalfPenaltyBundle` (`maneuver_strike_unit.ts`) with generic `targetPrerequisiteTagsAny` / `targetRequiresEquippedCategory` + standard on-hit save-partial status riders.
      - Group spatial strike geometry (`enclosingTrailBurst`, `bendableGroundPath`, `occupyLargerTargetSquare`, `preLandMaxFt`) into a typed discriminated `spatialGeometry` / `movementRider` sub-object so standard melee strikes stay lean and new path/trail/occupy shapes compose without adding top-level booleans.
    - **`ActiveStatusEffect`** (`src/types/components/actor_components.types.ts`): group D&D-style ad-hoc roll/spatial status fields (`saveReplacementRoll`, `saveReplacementEffectTagsAny`, `declaredRollBonus`, `sharedSquareAnchorEntityId`) into clean, optional structured payload objects (e.g., `rollInterventionPayload`, `spatialAnchorPayload`) so `status_apply.ts` metadata merging, save serialization, and Tier 1 Console clarity stay clean and extensible.
  - **Deliverable:** Refactor schemas, update all maneuver/pool/status call sites and JSON definitions directly (no dual-read aliases), verify save/load round-trip serialization, and confirm 0 parity/SSOT/test regressions across `verify.sh`.

