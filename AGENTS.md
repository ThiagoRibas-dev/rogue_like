# AGENTS.md — Roguelike Project (TypeScript + ROT.js + Vite)

*This document is the source of truth for Code Standards, General Rules, and Workflows.*

## 0. Golden Rules

### Tool & Workflow Rules
1. **Prioritize built-in tools** over console commands (e.g., use file viewer tools rather than `cat` in bash).
2. **Never commit or push** to a git repository, unless the User explicitly requests it. If the User asks for a git commit or push, first you summarize what will get commited and asks for a review of the commit message, then ask for a confirmation of the commit and/or push opperation.
3. **Always keep tracking up to date.** Update task checklists and milestones immediately after completing a step, not just at the very end of the task.
4. **Consult artifacts first.** Always review existing artifacts (like research reports or design docs) when building a new plan.
5. **Wait for authorization.** Never move on to executing a plan or writing code before the User gives explicit approval.

### Communication Rules
6. **Prioritize communication over code.** Brainstorm extensively before committing to an architecture.
7. **NEVER assume. ASK.** If a task is ambiguous or under-specified, stop and ask clarifying questions. List any assumptions explicitly and ask the user to confirm them.
8. **Analyze bugs first.** When dealing with a bug, show the analysis and a fix plan, then ask the user for feedback before implementing it.
9. **Push back on bad design.** Do not blindly agree with the user. If a requested architecture is flawed, over-engineered, or wrong, point it out and propose alternatives with arguments. If instructions are perfect, execute them.

### Coding Rules
10. **NEVER hallucinate APIs.** If you are unsure if a function exists in ROT.js, Vite, or a dependency, refer to the docs or ask. Do not invent plausible API calls.
11. **NEVER use `any`.** There are zero acceptable uses of `any`. Use `unknown` + type narrowing, generics, or branded types.
12. **NEVER use magic values.** Every literal value affecting gameplay must be a named constant or enum member. No exceptions.
13. **Prefer SMALL changes.** Each response should address one logical change. Do not refactor unrelated code while implementing a feature.
14. **Avoid unnecessary nesting.** Keep code flat where possible. Use early returns to avoid deeply nested if/else blocks.
15. **Map cascading effects in all three directions.** Before proposing an architecture — and again before writing code — enumerate the impact of every change across three axes:
    - **Upstream:** who calls, imports, emits, produces, or constructs this (call sites, event emitters, data authors, mocks/fixtures, tests).
    - **Downstream:** what consumes or derives from this (renderers, validators, serializers, ledger/telemetry consumers, save schemas).
    - **Lateral:** what mirrors or shares the same data or registry (sibling campaign JSONs, editor forms, generator kits, docs, parallel records).
    Trigger on **any** change to behaviour, ordering, or data shape — not only on interface or enum changes. Record the result as a Cascading Effects Matrix (`Change | Upstream | Downstream | Lateral`) in the research artifact and the implementation plan.
16. **Leverage Generic Console Systems over Cartridge Silos (Three-Tier Placement Heuristic):** Always evaluate where a concept belongs across three tiers—leaning toward the Console whenever reusable:
    - **Tier 1 — Core Console Engine (`src/core/`, `src/systems/`, `src/types/`):** Structural and simulation primitives reusable by any RPG ruleset (anatomical `EquipmentSlotInstance[]` body graphs, layered stat/property overlays, tag-conditional modifier evaluation, persistent spatial fields/auras, minion/companion lifecycles, Attitude/Faction state). Note: An existing Console primitive (such as `EquipmentSlotInstance`) is not frozen—use it as-is when it already fits, or evolve it at the Console level / extend it at the Cartridge level when new domain needs arise (e.g., limb-group linking, slot melding/suppression).
    - **Tier 2 — Ruleset Cartridge (`src/rulesets/<id>/`):** Pure baseline mathematical laws of that tabletop system (e.g., D&D 3.5e 18-type bonus stacking, iterative BAB + manufactured/natural weapon combination math, d20 opposed maneuver resolution). Thin Cartridge-level components (e.g., `WildShapeOverlayComponent`) or stateless service/repository facades that wrap and coordinate Console and Cartridge functions are welcome, provided they preserve strict ECS data purity.
    - **Tier 3 — System Content (`public/data/rulesets/<id>/*.json`):** Feats, races, racial HD progressions, classes, templates, spells, and items expressed as data that parameterize, modify, or override Tier 2 baselines.
17. **Baseline Rules + Declarative Overrides & Modifiers (No Feat/Content Spaghetti):** Baseline ruleset resolvers (e.g., Trip, Grapple, Full-Attack, Two-Weapon Fighting, Secondary Natural Attacks) must never hardcode `if (hasFeat('multiattack'))` or `if (hasFeat('improved_trip'))` branches. Instead, baseline mechanics must accept **Modifiers** (shifting numerical parameters like `secondary_natural_penalty` from `-5` to `-2`, or `twf_primary_penalty`) and **Rule Overrides / Hooks** (changing behavioral flags like `provokesAoO: false` or granting `onSuccessFollowupAttack: true`) supplied declaratively by feats, items, templates, or status effects. **Crucial `StatModifier` vs `RuleOverride` Boundary**: Whenever a mechanic represents a count, step, multiplier, or percentage (`0–100%`) with stacking or non-stacking competition (e.g. `extra_full_bab_attacks` with `type: 'haste'`, `fortification`, `miss_chance`), it MUST be modeled as a `StatModifier` and resolved via `resolveTypedModifiersWithBreakdown` — **never** as a boolean `ruleKey` or a fixed enum. Reserve `RuleOverride` strictly for qualitative behavioral switches that have no numeric or stacking dimension.
18. **Universal Actor Symmetry & Composable Diffs:** Do not create separate "Monster Statblock" vs. "Player Character" schemas or pipelines. Every actor (PC, NPC, animal, 6-armed Marilith, or dragon) is an **Actor** composed of the exact same building blocks: Racial Hit Dice / Base Race, Class tracks, Anatomical Equipment Slots, Natural & Manufactured Weapons, Skills, Feats, Abilities, and Faction/Attitude/AI. Variants and creature families (*Fiendish Dire Rat*, *Zombie Ogre*, *Wild Shape*, the 15 Creature Type Racial HD engines, Monster Size/HD advancement, Dragon 12-Age-Category ladders, Elemental size ladders) are built via composable templates, parametric progression tracks, and non-destructive stat/property overlay layers rather than monolithic copy-pasted statblocks.
19. **Unified Effect Providers & Hierarchical Provenance (`sourcePath`) [The 4-Layer Decision Matrix]:** Anything on an actor that emits mechanical effects must be classified into exactly one of four canonical layers—never inventing ad-hoc branches:
    - **Layer A — Semantic Tags:** Situational or state predicates with zero numerical calculation (e.g. `size:large`, `type:undead`, `armor:heavy`, `trait:flanked`). Used exclusively by conditions (`selfTags*`, `targetTags*`, `effectTags*`).
    - **Layer B — Effect Bundles (`DnD35EffectBundle`):** Declarative packages of `StatModifier`s, `RuleOverride`s, and `virtualFeatGrants` carrying hierarchical `sourcePath` provenance (e.g. feats, racial traits, domain powers, stance toggles, spell buffs). Feats parameterized by weapon/skill/school (e.g. `weapon_focus:longsword`) resolve into effect bundles targeting `effectTagsAll: ['weapon:<id>']`. Tiered abilities (*Light/Moderate/Heavy Fortification*, *Blur/Displacement*) are modeled as named Effect Bundles emitting numeric `StatModifier`s with arbitrary percentages (e.g. `value: 25 | 75 | 100`, `target: 'fortification'`), allowing custom campaign values without hardcoded schema enums.
    - **Layer C — Scaling Pools (`ResourcePoolComponent` / `scalingPools`):** Numeric capacities that scale dynamically with level, class progression, or ability scores (e.g. `turn_undead_level`, `animal_companion_effective_level`, `wild_shape_uses`, `ki_pool`). They are referenced by effect bundles or lifecycle spawners, never hardcoding class level checks in gameplay systems.
    - **Layer D — Domain Resolvers:** Baseline mathematical and simulation resolvers (e.g. Attack Routine, Grapple, Maneuvers, Spellcasting Slots, Turning Undead, Companion Synchronization). They read Layers A–C as inputs; they never hardcode `if (hasFeat(...))` or `if (classId === ...)`.
    Furthermore, because effect bundles can be temporary or nested, every emitted modifier/grant must carry a slash-delimited **`sourcePath`** (e.g., `"class:cleric/domain:war/weapon_focus:longsword"` or `"spell:shapechange/form:iron_golem/type:construct/trait:construct_bonus_hp"`) indexed by `buildEffectProvenanceIndex` and revocable via `revokeModifiersByPathPrefix`.
20. **Three-Horizon Computation Boundaries:** When evaluating actor progression and stats, maintain strict boundaries across three computation horizons:
    - **Horizon 1 (Level History Ledger):** Permanent, immutable level-by-level choices (`levelHistory`: HD gains, class selections, INT-based skill point budgets at time of gain).
    - **Horizon 2 (Aggregated Progression Layers):** Rebuilds accumulated structural totals (`tracks`, `feats`, `skillRanks`, `scalingPools`, `spellbooksByClass`) while preserving conditional stat modifiers (`condition: 'self:armor:heavy'`) in component state.
    - **Horizon 3 (Live Equipment & Tag Projection):** Projects active situational tags (`armor:heavy`, `load:heavy`, `trait:literate`) dynamically from current inventory/environment without re-evaluating or invalidating `levelHistory`.
21. **Zero Content-ID or Bespoke-Property Branching in Engine/Cartridge Code (The "New Content Mod" Litmus Test):** Tier 1 (Console) and Tier 2 (Cartridge, UI Projectors, Prerequisite Builders, Tag Projectors) TypeScript code must **never** branch on specific Tier 3 content IDs (`if (featId === 'rapid_reload')`, `if (domId === 'sun')`, `if (itemId === 'bastard_sword')`, `if (featureId.startsWith('sneak_attack'))`) or bespoke sub-property existence (`if (raceDef.breathWeapon !== undefined)`) to infer a general capability, semantic tag, or UI filter.
    - **The "New Content Mod" Litmus Test:** Before writing any `if` condition or lookup `Set` in `.ts`, ask: *"If a campaign author adds a brand-new JSON weapon, feat, race, domain, or class feature with this same behavior tomorrow, would they have to edit a `.ts` file?"* If the answer is **yes**, the design is **forbidden**. Instead, add or reuse a generic declarative field in the Zod schema (`grantedTags`, `weaponProficiencyFilter`, `allowedTargets`, `targetCategory`, `isExotic1HMartial2H`) and author the behavior in the Tier 3 JSON files.
22. **Authentic Live-Pipeline Testing (No Synthetic Shortcut Fixtures):** Integration and milestone tests must replicate actual gameplay as closely as possible — building actors through `applyCharacterCreationToPlayer` and chronological level-by-level `applyLevelUpToActor`, selecting real feats/ACFs/domains/skills, equipping real items through inventory/equipment systems, and exercising live Console and Cartridge entry points (`buildActorHotbarSlots`, `resolveUseAbility`, `onDnD35eActorTurnStart`, `onDnD35eActorMovementStep`, `onDnD35eWorldHourElapsed`, `executeCombatStrikeExchange`, `executeDnD35eSpellCast`, etc.) rather than manually assembling synthetic `DnD35EntityData` blobs with pre-populated constants or injected tags. Direct data-fixture construction is acceptable only for isolated pure-math unit tests (e.g., dice, stacking math, prerequisite AST evaluation).
23. **Single-Point-of-Contact (SPOC) Primitives & Zero Parallel Pipelines:** Every recurring gameplay or simulation operation (e.g., melee strike orchestration, melee reach/threat bands, actor saving throws, HP/buffer healing, action-budget affordability, character creation/level-up validation) must have **one** canonical reusable unit (module/function) owning its cross-cutting invariants (reactions, riders, rerolls, overrides, provenance).
    - **Reuse & Extend, Never Fork:** Before implementing a feature that performs an existing operation (e.g., a Martial Strike executing a melee attack, or an aura triggering a save), inspect the canonical orchestrator and extend its options/parameters rather than calling lower-level internals directly or copy-pasting a sibling pipeline.
    - **Compartmentalize First:** If a needed operation is scattered inline across 2+ call sites (e.g., raw `rollD20('save')`, inline `SIZE_METRICS[...].naturalReachTallFt`, direct `fighter.hp +`, or ad-hoc `budget.standardRemaining < 1` checks), extract/unify it into one canonical SPOC unit **before** building the new feature on top of it.

---

## 1. Agent Workflow & Process

### Workflow Visual Map

```mermaid
flowchart TD
    subgraph Before ["Phase 1: Before Writing Code (Kickoff Flow)"]
        direction TB
        S1["1. Reiterate Rules & Standards (Review AGENTS.md & ARCHITECTURE.md)"]
        S2["2. Research (Read source files, design notes, cross-reference tasks)"]
        S3["3. Compile Research (Write to ./docs/research_notes.md, map tasks to architecture)"]
        S4["4. Plan (Draft step-by-step plan in ./docs/implementation_plan.md + Cascading Matrix)"]
        S5["5. Enhance (Add precise code snippets/diffs to ./docs/implementation_plan.md)"]
        
        S1 --> S2
        S2 --> S3
        S3 --> ResearchGate
        ResearchGate --> S4
        S4 --> S5
    end

    ResearchGate{"Research Review? (User confirms research is correct)"}
    Gate{"Plan Approved? (User gives explicit approval to write code)"}
    
    subgraph While ["Phase 2: While Writing Code"]
        direction TB
        S6["6. Write Code & Run Mental Check (No 'any', no magic values, explicit returns)"]
        S6_5["7. Plan Audit (Audit written code against ./docs/implementation_plan.md)"]
        S6 --> S6_5
    end

    subgraph After ["Phase 3: After Writing Code"]
        direction TB
        S7["8. Execute Verification (Run verify.sh / verify.bat across all 8 stages)"]
        S8["9. Re-verify Cascading Effects (Upstream / Downstream / Lateral Matrix)"]
        S9["10. Audit Architecture Compliance (Audit against ARCHITECTURE.md & AGENTS.md)"]
        S10["11. Suggest Test Scenario (Describe manual play-test action)"]
        S11["12. Update Documentation & SSOT (Sync SSOT JSONs, maps, ARCHITECTURE.md & MILESTONES.md)"]
        
        S7 --> S8
        S8 --> S9
        S9 --> S10
        S10 --> S11
    end

    S5 --> Gate
    Gate -- Approved --> S6
    Gate -- Needs Revision --> S4
    ResearchGate -- Needs Revision --> S2
    S6_5 --> S7
```

### Before Writing Code (The 6-Step Kickoff Flow)
When starting a new milestone or major feature, you MUST execute the following flow strictly in order:
1. **Reiterate rules and standards:** Acknowledge the core constraints (e.g., ECS purity, Data-Driven JSON, TypeScript strictness, no deep nesting, etc). Review `AGENTS.md` and `docs/ARCHITECTURE.md` first.
2. **Research:** Read the relevant source files, reference documents (architecture, past and future milestones, specific spec or ideas docs, etc), and design notes. Cross-reference the milestone tasks with the existing codebase to discover exactly where and how changes must happen. Explicitly map **upstream, downstream, and lateral** effects per Rule 15 — including call-site ordering and data-shape changes, not just type changes. Perform a mandatory **Existing Primitives & Fragmentation Audit (Rule 23)**: grep existing call sites for every recurring operation the milestone touches (attacks, reach, saves, healing, action costs, rest/drain/lifecycle hooks, builder validation, UI pickers) to identify the canonical SPOC owner or flag fragmented inline logic that must be consolidated first.
3. **Compile Research Document (`./docs/research_notes.md`):** Summarize your findings into `./docs/research_notes.md` (and the session artifact). Explicitly map each task to the specific architectural rules and design documents that govern it, include the **Existing Primitives & Fragmentation Audit** (calling out where existing SPOC units must be reused/extended or extracted before writing feature logic), and include the Cascading Effects Matrix. **STOP HERE and present the research document to the User. Do not proceed to Step 4 until the User explicitly confirms the research is correct and complete.**
4. **Implementation Plan Draft (`./docs/implementation_plan.md`):** Draft an initial step-by-step implementation plan in `./docs/implementation_plan.md` (and the session artifact) based strictly on the confirmed research. State open questions and request user feedback. Always check for existing utilities in `utils/`, `constants/`, and `types/` before proposing new ones to avoid duplication. Consult `docs/SSOT_CONSOLE.md` (for shared engine systems) and/or `docs/SSOT_DND35E.md` (for D&D 3.5e systems) to verify canonical entry points and ownership boundaries, preventing duplicate implementations or split-brain responsibilities. Every plan MUST contain:
   - A **Single-Point-of-Contact (SPOC) & Reuse Table** (`Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented`) per Rule 23 — scheduling any new or extended SPOC units as **Step 1** before writing feature-specific callers (and an Old-Brain Eviction mapping if replacing legacy code).
   - A **Cascading Effects Matrix** (`Change | Upstream | Downstream | Lateral`) covering every task per Rule 15.
   - A **Declarative Purity & Anti-Hardcoding Audit Table** (`Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test?`) per Rule 21.
5. **Enhance Implementation Plan (`./docs/implementation_plan.md`):** Once the high-level initial plan is formed, do a second pass to enhance `./docs/implementation_plan.md` with precise code snippets (or diffs) demonstrating exactly how the logic will be integrated, *without* removing any of the underlying rules or justifications.

**STOP HERE and wait for the User's explicit approval of the Implementation Plan before writing or modifying any actual codebase files.**

### While Writing Code
6. **Run the check script mentally.** Before presenting code, verify:
   - No `any` types.
   - No magic literals.
   - Zero content-ID branches (`featId === '...'`, `itemId === '...'`, `domId === '...'`) or hardcoded content `Set`s in `.ts` logic (Rule 21).
   - Zero parallel pipelines or raw primitive bypasses — every recurring operation (melee strike, reach, saving throw, healing, action cost, validation) routes through its canonical SPOC unit (Rule 23).
   - All functions have explicit return types.
   - All switch statements are exhaustive.
   - No unused imports or variables.
7. **Review against Plan:** Explicitly audit the newly written code against the approved `./docs/implementation_plan.md` to ensure no steps were missed or partially implemented before invoking the verification scripts.


### After Writing Code
8. **Execute Verification Pipeline (`verify.sh` / `verify.bat`):** Run `./verify.sh` (or `.\verify.bat` on Windows) to execute the complete 8-stage verification pipeline:
   - `[1/8]` Strict TypeScript check (`bun x tsc --noEmit`)
   - `[2/8]` Format check (`bun run format`)
   - `[3/8]` Lint check (`bun run lint --fix`)
   - `[4/8]` Architectural dependency check (`bun run lint:arch`)
   - `[5/8]` Dead-code & unused export check (`bun run lint:deadcode`)
   - `[6/8]` Regression test suite (`bun test`)
   - `[7/8]` Production build check (`bun run build`)
   - `[8/8]` Campaign, ruleset, & SSOT parity validation (`bun run scripts/run-validator.ts`)
   Ensure all 8 stages pass with 0 errors before proceeding.
9. **Re-verify cascading effects.** Update the plan's Cascading Effects Matrix with anything discovered while implementing. Confirm no upstream caller (call sites, emitters, data authors, mocks), downstream consumer (renderers, validators, serializers, ledger/telemetry, save schemas), or lateral mirror (sibling campaign JSONs, editor forms, kits, docs) was missed, and present those changes too.
10. **Audit Architecture Compliance.** Audit changes against `ARCHITECTURE.md` and `AGENTS.md` — explicitly checking Rule 21 (zero content-ID branching), Rule 22 (authentic live-pipeline tests), and Rule 23 (no duplicated inline logic or bypassed SPOC orchestrators across modified and adjacent subsystems) — and provide a report on compliance.
11. **Suggest a test scenario.** Describe a manual play-test action the user can take to verify the change works.
12. **Update Documentation & SSOT Registries.** If the change added or modified a system, update `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, and any other relevant document. If new `.ts` source files were created, moved, or deleted, or if subsystem responsibilities shifted, update `docs/ssot/ssot_console.json` and/or `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts` to regenerate `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md`, and ensure `bun run scripts/run-validator.ts` passes with 0 SSOT parity errors. If a milestone was completed, summarize it and update `docs/MILESTONES.md`.

---

## 2. Project Overview

| Key              | Value                                           |
| ---------------- | ----------------------------------------------- |
| Genre            | Dual-mode traditional roguelike (Turn-based and RTwP, grid, ASCII)  |
| Language          | TypeScript (strict mode)                        |
| Roguelike Toolkit | ROT.js (rot-js on npm)                         |
| Package Manager  | bun                                             |
| Bundler          | Vite                                            |
| Target           | Modern browsers (ES2022+), deployed to itch.io  |
| Architecture     | Entity-Component-System (ECS-lite, no framework)|
| State Management | Immutable game state passed through turns        |

---

## 3. TypeScript Strictness & Style Guide

### Compiler Settings
The project uses the strictest possible TS config (`tsconfig.json`).
- `exactOptionalPropertyTypes: true`: You **cannot** explicitly assign `undefined` to an optional property (e.g., `foo: undefined` throws if the type is `foo?: string`). Omit it entirely or update the type.

### Type Discipline
- **Explicit Returns:** All function signatures must have explicit return types. Do not rely on inference.
- **Typed Parameters:** All parameters must be typed. No implicit `any`.
- **Shapes vs Unions:** Prefer `interface` for object shapes. Use `type` for unions/intersections.
- **Branded IDs:** Use branded types for IDs (e.g. `EntityId = number & { __brand: symbol }`) to prevent passing a MonsterID where an ItemID is expected.
- **Readonly Default:** Use `readonly` aggressively on properties and `ReadonlyArray<T>` on parameters.
- **`satisfies` over `as`:** Use `satisfies` to validate shapes without losing strict inference.
- **Exhaustive Switch:** Every `switch` on a union/enum must include a `default: return assertNever(x)` to force a compile error when adding new variants.
- **Intents & Discriminated Unions:** Missing a member in a discriminator enum (like `IntentType`) causes TS to fail type narrowing for the entire union. Check your enums if you see massive cascading `Argument of type X is not assignable to type Y` errors.
- **GameState Refactoring Cascades:** Changing the global `GameState` breaks almost every subsystem. Rely heavily on `.\verify.bat` to hunt down and fix these cascading breaks systematically.

### Style Guide
- **Add a JSDoc comment** to every exported function, type, and constant (`@param`, `@returns`, and description).
- **Name things precisely.** `processEntities` is bad. `applyMeleeDamage` is good.
- **Flat is Better than Nested.** In complex systems (parsing intents, applying consequences), use guard clauses (early returns or `break`s) and flat `switch` statements. Avoid deeply nested `if/else` chains.

---

## 4. ECS & Data Structure Constraints

- **Pure Components:** Components are plain data interfaces with no methods.
- **No Maps/Sets in ECS:** We must avoid using `Map` or `Set` objects inside ECS Components because the `GameState` (and therefore all components) must be fully serializable to JSON via `JSON.stringify`. Use plain objects (`Record<string, T>`) and arrays (`ReadonlyArray<T>`) inside components instead.
- **Strict Type Alignment:** JSON templates describe *classes* of things (like `string[]` for grudges), while components represent *instances*. Do not try to enforce `EntityId` inside a template. Match the JSON type (e.g. `string[]`) in the component.
- **ECS State Boundaries (Sleep/Wake):** When packing components for "cold storage", you must iterate over the components individually. Do not store references to the live `GameState.components` map; copy the component arrays to prevent memory leaks or reference contamination.
- **Entity Ownership & Foreign Keys:** Entities do not "contain" other entities; they only store `EntityId`s. When moving entities between floors/states, you must traverse and package all foreign keys (like inventory items) or risk leaving them orphaned.

---

## 5. Data-Driven & JSON Rules

- **The Default Campaign as the Feature Showcase:** The `default` campaign must represent ALL of the game's engine features. Whenever a new system is added (like Encounter Director, Schemes, Dialogues), the default campaign JSON files MUST be updated to actively use and showcase those features.
- **No Magic Values:** Every literal value affecting gameplay must be in a JSON registry.
- **Zod Validation:** All JSON data must conform to Zod schemas defined in `src/types/campaign.types.ts`.
- **Zod Inferred Types:** You must explicitly export the inferred TypeScript type (e.g., `export type AreaConnection = z.infer<typeof AreaConnectionSchema>;`) if other modules need to reference the shape.
- **Enums vs. Strings:** Prefer literal string IDs over TypeScript `enum`s for data definitions (e.g., `"stone_wall"`) for seamless JSON moddability.
- **Internal Constants:** Engine-internal constants that can't be data-driven go in `src/constants/`.
- **Protocol Key Registries over Raw String Literals:** Fixed engine/ruleset mechanical protocol keys, tag prefixes, and DR/hardness bypass vocabularies must be defined in `src/constants/protocol_keys.constants.ts` (Tier 1 Console) or `src/rulesets/<id>/constants/protocol_keys.constants.ts` (Tier 2 Cartridge) as `as const` objects with derived literal-union types and typed key builders/normalizers—never scattered as ad-hoc string literals across modules. Tier 3 content IDs (`spellId`, `itemId`, `featId`) remain strictly excluded per Rule 21.
- **Level-by-Level / HD-by-HD Matrices over Range Buckets:** Character class progressions, racial HD / Dragon / Monster advancement progressions, template HD scaling, and level-indexed abilities/vows (e.g., *Vow of Poverty*, *Phrenic* PLAs) must be authored declaratively as explicit **level-by-level or HD-by-HD matrices** (`Record<number, Entry>` or per-level/HD array tables — just like `classes/*.json` `levelTable` or Action Point tables) rather than `minHd`/`maxHd` range buckets. *(Any pre-existing `hdTieredScaling` / `advancementByHd` range buckets are slated for migration in Phase 52 / M199.)*
- **The Data Pipeline is Explicit:** Creating a new JSON registry requires explicitly updating `src/core/loader.ts` to `fetch()` it.
- **Zod Schemas Must Mirror Runtime Switches:** If the runtime `switch`es on a `type` string, the Zod schema **must** use `z.discriminatedUnion('type', [...])` with explicit param shapes. Do not use `z.record(z.string(), z.unknown())`.
- **Validate at Load/Edit Boundaries, Never in Hot Query Loops:** Zod `.parse()` / `.safeParse()` over campaign or ruleset registries (`CampaignData`, `systemContent`) must execute once at load/import/editor boundaries or be memoized via a `WeakMap<object, T>` keyed on the immutable registry object reference. Never run uncached Zod validation inside per-turn combat, stat DAG (`evaluateDnD35eEntityDAG`), or 60Hz HUD/viewport projection functions.
- **Editor Dropdowns Must Derive from Canonical Sources:** Never hardcode dropdown options. Derive them from Enums, Zod, or CampaignData keys programmatically.
- **Never Duplicate Reference-Resolution Logic:** If two UIs need to resolve a reference (like populating an entity dropdown), extract it into a single utility.
- **Tag-Based Interactions:** Operating on `tags` rather than specific `itemId`s scales combinatorially. Always use tags for data-driven rules (reactions, triggers).

---

## 6. ROT.js & Determinism

- **Encapsulate ROT.js:** Do not use `ROT.FOV.*` or `ROT.Map.*` directly outside their project wrappers (`fov.ts`, `generator.ts`).
- **Strict Seed Determinism:** Never call `Math.random()` or `Date.now()`. You must use the shared `rng` instance exported from `src/core/rng.ts` and deterministic global counters (`nextEntityId`).
- **ROT.js TS Definitions:** In v2+, certain interfaces (like `DisplayOptions`) are not explicitly exported from `index.d.ts`. Use workarounds where necessary.

---

## 7. UI & View Layer Rules

- **UI Controller vs View Separation:** Split UI into DOM manipulation/state reading (Views) and DOM Event generation/Intents routing (Controllers). `main.ts` is for wiring, `input_handler.ts` for mapping, and `rendering/ui/` for Views.
- **Tier 1 Console Host vs. Tier 2 Cartridge UI Separation (Inversion of Control):** Tier 1 Console UI (`src/rendering/ui/hud_*.ui.ts`, `console_*.ui.ts`) provides generic, ruleset-agnostic structural primitives (Hotbar, Master Dossier, Paper Doll, Compact Stash, Inspect Card, Modal Host) and must never branch on `rulesetId` or import cartridge rules directly. Tier 2 Cartridges register their data projections (`ICartridgeUIAdapter`) and intent callbacks (`CartridgeUIDefinition`) into the Console UI Registry.
- **Component & Build-Reactive UI Composition:** Interactive UI surfaces—such as tactical stance toggles, numeric dial steppers, hotbar action slots, dock commands (e.g., Spellbook availability), and anatomical paper doll slots—must never be hardcoded per ruleset. They must be projected dynamically from the actor's live ECS components (`EquipmentComponent`, `InventoryComponent`, `ResourcePoolComponent`, `TacticalDoctrineComponent`, `StatusEffectsComponent`) and build state (`feats`, `spellbooksByClass`, `scalingPools`, `skillRanks`).
- **Zero Showcase/Mock Fallbacks in Production Adapters & Views:** Production UI Adapters (`ICartridgeUIAdapter`) and Views are pure state projectors, never mock data generators. When an entity has an empty inventory, no equipped gear, or partial state, adapters must return empty collections (`stashItems: []`, `currentWeightLbs: 0`) and baseline unarmed/default state—never hardcoded showcase items, fake attacks, or prototype presets.
- **Single Source of Truth for UI Projection (No View/Adapter Split-Brain):** `ICartridgeUIAdapter` owns the canonical transformation from live ECS/DAG state into `UICharacterSheetModel`, `UIInventoryModel`, and `UIHotbarModel`. DOM Views must consume these adapter models rather than duplicating item-to-UI mapping or maintaining parallel fallback logic.
- **DOM Injection & Security:** Avoid using `.innerHTML` for rich text parsing. Parse text into semantic segments and construct DOM nodes natively with `document.createElement()`.
- **Export Clashes in UI Barrel Files:** Be extremely careful not to double-export or accidentally overwrite exports in UI hubs like `src/rendering/ui.ts`, which can break routing silently.

---

## 8. Project Structure & Codebase Mapping

### Rules for File Organization
- **One concern per file.** Split files if they handle multiple responsibilities or exceed ~250 lines.
- **No circular imports.** The dependency graph flows DOWN: `main → core → systems → map/rendering → types/constants/utils`.
- **Extract Static Definitions:** Do not colocate static definitions (Enums, Types, Zod Schemas) inside logic files (like systems). Extract them into their own domain files under `src/types/` or `src/constants/` to prevent lateral dependencies and enforce the downward dependency graph.
- **Barrel files (`index.ts`) are BANNED.** Use direct imports.
- **No Inline Imports in State Definitions:** Avoid `import('./file.ts').Type` inside core state interfaces. Explicitly import at the top of the file.

### Codebase Map Script
`scripts/map-codebase.ts` scans `src/` and prints exports. Use it as a reference for existing utilities.

---

## 9. Common Pitfalls — Do NOT

| ❌ Don't                                      | ✅ Do Instead                                     |
| --------------------------------------------- | ------------------------------------------------ |
| Use `any`                                     | Use `unknown`, generics, or proper types          |
| Use raw string keys for components            | Use the `ComponentType` enum                      |
| Call `Math.random()`                          | Use the shared `rng` instance from `rng.ts`   |
| Import from ROT.js directly in gameplay code | Use the project's wrapper modules      |
| Put rendering logic in a system               | Systems return state; renderer reads state        |
| Store derived state (e.g., visible tile cache)| Recompute in the render pass from FOV             |
| Mutate arrays/objects you don't own            | Clone or use immutable update patterns            |
| Skip the plan step for multi-file changes     | Always state the plan and get confirmation first  |
| Invent boolean `ruleKey` flags or bespoke enums for countable/stacking mechanics (e.g. `haste_extra_attack: true`, `fortificationType: 'moderate'`, `concealment: 20 \| 50`) | Express them as `StatModifier`s (`target: 'extra_full_bab_attacks'` with `type: 'haste'`, `target: 'fortification'`, `target: 'miss_chance'` with arbitrary `0..100` numeric values) so the Stacking Engine handles competition and shadowing automatically |
| Leak subsystem knowledge into the game loop   | Subsystems expose query helpers (e.g., `shouldSkipTurn()`) |
| Hardcode editor dropdown values               | Derive dropdown options programmatically           |
| Inject mock/showcase items in UI adapters     | Project live ECS components (`stashItems: []` when empty) |
| Branch on `rulesetId` inside Tier 1 Console UI| Delegate projection & actions via `CartridgeUIDefinition` |
| Hardcode stances/buttons for all characters   | Project stances, dials, and dock buttons from actor components/feats |
| Run uncached Zod `.parse()` in turn/render loops | Validate at load time or memoize via `WeakMap<object, T>` on the registry reference |
| Branch on content IDs (`featId === '...'`, `itemId === '...'`, `domId === '...'`) or bespoke properties (`raceDef.breathWeapon !== undefined`) in `.ts` | Add/use generic Zod schema fields (`grantedTags`, `weaponProficiencyFilter`, `allowedTargets`, `targetCategory`, `isExotic1HMartial2H`) and configure behavior in Tier 3 JSONs (Rule 21) |
| Assemble synthetic `DnD35EntityData` shortcut fixtures or inject fake `effectTags` in integration/milestone tests | Build actors level-by-level via `applyCharacterCreationToPlayer` / `applyLevelUpToActor`, equip real items, and invoke live Console/Cartridge pipelines (Rule 22) |
| Call low-level internals directly or copy-paste a sibling pipeline (bypassing `resolveDnD35eMeleeAttack`, scattering raw `rollD20('save')`, inline reach math, direct `fighter.hp +`, or inline `actionBudget` checks) | Extend and route through the single canonical SPOC unit (`resolveDnD35eMeleeAttack`, `resolveActorMeleeReachBand`, `resolveActorSavingThrow`, `applyDnD35eHealingToActor`, `consumeActionCostFromBudget`), extracting one first if logic is fragmented (Rule 23) |

---

## 10. Reference Docs

### Internal
- **Architecture:** `docs/ARCHITECTURE.md` — subsystem descriptions and how the engine fits together.
- **Decision Log:** `docs/DECISIONS.md` — non-obvious architectural tradeoffs and their rationale.
- **Milestones:** `docs/MILESTONES.md` — roadmap, completed features, and upcoming work.

### External
- **ROT.js:** https://ondras.github.io/rot.js/hp/ and the GitHub wiki
- **TypeScript Handbook:** https://www.typescriptlang.org/docs/handbook/
- **Vite:** https://vitejs.dev/guide/
