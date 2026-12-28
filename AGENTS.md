# AGENTS.md — Roguelike Project (TypeScript + ROT.js + Vite)

*Source of truth for Code Standards, General Principles, and Phase Checklists.*

## 0. Golden Rules (General Principles)

### Tool & Workflow
1. **Prioritize built-in tools** over shell commands (e.g., use file viewer tools instead of `cat`).
2. **Never commit or push** unless explicitly requested. When requested, first summarize changes and propose a commit message for review, then wait for confirmation before committing/pushing.
3. **Keep tracking up to date.** Update task checklists and milestones immediately as each step completes.
4. **Consult artifacts first.** Review existing research reports, design docs, and SSOT maps before planning.
5. **Wait for authorization.** Never execute a plan or write code before explicit user approval.
6. **Credit external work.** Whenever incorporating third-party libraries, assets, tilesets, algorithms, or adapted content, update `CREDITS.md` (and preserve required `LICENSE.txt` / `NOTICE.txt` files) with proper author, source, and license attribution.

### Communication
7. **Prioritize communication over code.** Brainstorm thoroughly before committing to an architecture.
8. **NEVER assume — ASK.** Stop and clarify ambiguous requirements; list assumptions explicitly for confirmation.
9. **Analyze bugs first.** Present root-cause analysis and a fix plan for feedback before editing code.
10. **Push back on bad design.** Challenge flawed or over-engineered designs with concrete alternatives; execute cleanly when instructions are sound.

### Core Coding & Architecture Principles
11. **NEVER hallucinate APIs.** Check source/docs or ask if unsure about ROT.js, Vite, or dependency APIs.
12. **NEVER use `any`.** Use `unknown` + narrowing, generics, or branded types.
13. **NEVER use magic values.** Every gameplay literal must be a named constant, enum member, or JSON registry value.
14. **Prefer SMALL changes.** Address one logical change at a time; avoid unrelated refactors.
15. **Avoid unnecessary nesting.** Keep control flow flat with early returns and guard clauses.
16. **Three-Tier Placement (Console over Cartridge Silos):**
    - **Tier 1 — Core Console (`src/core/`, `src/systems/`, `src/types/`):** Ruleset-agnostic primitives (`EquipmentSlotInstance[]`, overlays, tag-conditional modifiers, spatial zones/fields, companion lifecycles, social/faction state). Reuse, evolve at Console level, or extend in a Cartridge as needs arise.
    - **Tier 2 — Ruleset Cartridge (`src/rulesets/<id>/`):** Pure baseline math/laws of a tabletop system (e.g., D&D 3.5e 18-type stacking, BAB + weapon routines, d20 maneuvers). Thin Cartridge components/facades are welcome if ECS-pure.
    - **Tier 3 — System Content (`public/data/rulesets/<id>/*.json`):** Feats, races, classes, templates, spells, deities, policies, and items authored as data parameterizing Tier 2 baselines.
17. **Baseline Rules + `StatModifier` vs. `RuleOverride`:** Baseline resolvers accept declarative **Modifiers** (numeric shifts) and **Rule Overrides** (qualitative switches)—never content branches like `if (hasFeat(...))`. Any countable, stepped, multiplicative, or percentage (`0–100%`) mechanic with stacking competition (`extra_full_bab_attacks`, `fortification`, `miss_chance`) MUST be a `StatModifier` resolved via `resolveTypedModifiersWithBreakdown`—never a boolean `ruleKey` or fixed enum. Reserve `RuleOverride` strictly for non-numeric behavioral switches.
18. **Universal Actor Symmetry & Composable Diffs:** Never split "Monster" vs. "PC" schemas or pipelines. Every actor (PC, NPC, animal, livestock, dragon) shares the same ECS primitives; variants use composable templates, progression tracks, and non-destructive overlays.
19. **Unified Effect Providers & `sourcePath` Provenance (4-Layer Matrix):**
    - **Layer A — Semantic Tags:** Zero-math predicates (`size:large`, `type:undead`, `armor:heavy`) for condition matching (`selfTags*`, `targetTags*`, `effectTags*`).
    - **Layer B — Effect Bundles:** Declarative `StatModifier`s, `RuleOverride`s, and virtual grants tagged with slash-delimited `sourcePath` provenance (e.g., `"class:cleric/domain:war/weapon_focus:longsword"`), indexed by `buildEffectProvenanceIndex` and revocable via `revokeModifiersByPathPrefix`.
    - **Layer C — Scaling Pools (`ResourcePoolComponent` / `scalingPools`):** Numeric capacities scaling with level/class/abilities, referenced by bundles/spawners instead of hardcoded class checks.
    - **Layer D — Domain Resolvers:** Baseline math/simulation resolvers consuming Layers A–C with zero content-ID branches.
20. **Three-Horizon Computation Boundaries:** Separate **Horizon 1** (immutable `levelHistory` ledger), **Horizon 2** (rebuilt totals: `tracks`, `feats`, `skillRanks`, `scalingPools`, `spellbooksByClass` keeping conditional modifiers intact), and **Horizon 3** (live equipment/environment tag projection without invalidating `levelHistory`).
21. **Behavioral Traits & Macro-Behavior Strategies (Zero Scattered Taxonomy Branching):** Never scatter exclusive `if (def.kind === ...)` / subtype-taxonomy branches across multiple resolvers. Treat taxonomy labels (`kind`, `category`, `subschool`, etc.) as display metadata plus a **single-point default preset resolver** (e.g., `resolveAfflictionBehaviorProfile(def)`) that projects orthogonal, JSON-overridable **behavioral traits** (`effectTags`, `stackingMode`, `cadence`, `concealableDuringIncubation`, `diagnosableByHeal`, `craftable`, `trigger` blocks). Engine resolvers must be organized around a small number of **macro-behavior clusters** (triggers, temporal lifecycle, stacking/multiplicity, tag-based immunity/suspension/curing, payload execution) dispatched via typed strategy maps (`Record<Mode, HandlerFn>`) rather than taxonomy switches.
22. **Validate → Execute → Commit for Fallible Actions & Resource Costs:** For any action that can fail or be blocked (item activation, spell/SLA casting, crafting, charge/pool/action-budget expenditure, conditional state mutation), prefer strict **Validate → Execute → Commit** ordering over mutate-then-rollback: (1) run all read-only preconditions (possession, target resolution, action budget availability, resource pool sufficiency) against clean `state` without mutating it; (2) execute fallible sub-resolvers against clean `state` and return their failure result directly on `!success` so blocked-action diagnostics/messages are preserved with zero partial state; (3) commit resource deductions, action-budget writes, and non-fallible side effects only after all fallible steps succeed.

---

## 1. Agent Workflow & Phase Checklists

Major features and milestones run through **four checklist-gated phases**. Core architectural checks—especially **Console generalization**, **SPOC reuse**, **declarative purity**, and **cascading effects**—are intentionally run **twice from two perspectives**: first in **Research** (problem space & domain discovery) and again in **Planning** (concrete solution space & schema stress-testing). Every checklist ends with a **self-extending step** requiring task-specific questions/checks to be added and worked through explicitly.

**Iterative Multi-Pass Documents:** Neither `./docs/research_notes.md` nor `./docs/implementation_plan.md` needs to be written in one shot. Treat both as living documents built in **iterations/passes** as we inspect code, brainstorm, challenge assumptions, and sharpen trade-offs together—each pass refining or appending findings until the full phase checklist is satisfied and confirmed at the gate.

```mermaid
flowchart TD
    P1["Phase 1: Research (Problem Space)<br/>Iterative passes -> Research Checklist -> ./docs/research_notes.md"]
    G1{"Research Confirmed?"}
    P2["Phase 2: Plan (Solution Space)<br/>Iterative passes + Snippets/Diffs -> ./docs/implementation_plan.md"]
    G2{"Plan Approved?"}
    P3["Phase 3: Coding<br/>Implement -> Live Tests -> During-Coding Checklist"]
    P4["Phase 4: Verification & Audit<br/>verify.sh (8 stages) -> Post-Implementation Checklist"]

    P1 --> G1
    G1 -- Revise / Next Pass --> P1
    G1 -- Confirmed --> P2
    P2 --> G2
    G2 -- Revise / Next Pass --> P2
    G2 -- Approved --> P3
    P3 --> P4
```

### Phase 1 — Research Pass (`./docs/research_notes.md`)
*Perspective: Problem space, codebase discovery, and long-term architectural leverage.*
Review `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/SSOT_*.md`, relevant source files, and upcoming milestones in `docs/MILESTONES.md`. Build `./docs/research_notes.md` (and session artifact) iteratively across as many passes as needed as ideas and code discoveries evolve, completing every item below before the gate:

- [ ] **Console Generalization & Anti-Silo Trade-Off Check:** For each proposed feature, ask: *Can this be modeled as a reusable Tier 1 Console primitive (or an evolution of an existing one) to prevent silos and serve adjacent systems/future milestones?* Include a **Generalization & Anti-Silo Decision Table** (`Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict`) arguing both **why** to generalize and **where to stop** (avoiding over-abstraction, god-objects, or Ring-2/save bloat).
- [ ] **Existing Primitives & Fragmentation Audit (SPOC):** Grep call sites for every recurring operation touched (attacks, reach, saves, healing, action costs, catch-up, zones, dialogue, builder validation, UI pickers). Identify canonical SPOC owners to reuse/extend or fragmented inline logic (2+ sites) to consolidate first.
- [ ] **Three-Tier & Declarative Purity Check:** Map Tier 1 Console vs. Tier 2 Cartridge vs. Tier 3 JSON. Apply the **"New Content Mod" Litmus Test**: *"If a campaign author adds a brand-new JSON entry with this same behavior tomorrow, would they have to edit a `.ts` file?"* If yes, replace content-ID/bespoke-property/taxonomy (`kind === ...`) branching with generic behavioral traits, single-point preset profiles, and tag fields.
- [ ] **Cascading Effects Map (`Upstream / Downstream / Lateral`):** Trigger on any change to behavior, ordering, or data shape. Record a **Cascading Effects Matrix** (`Change | Upstream | Downstream | Lateral`):
  - **Upstream:** callers, importers, event emitters, data authors, mocks/fixtures, tests.
  - **Downstream:** renderers, validators, serializers, ledger/telemetry consumers, save schemas.
  - **Lateral:** sibling campaign JSONs, editor forms, generator kits, docs, parallel records.
- [ ] **Task-Specific Research Considerations *(Self-Extending)*:** Generate 2–5 additional questions, risks, or domain nuances unique to *this* task (e.g., Ring-2 worker serialization, catch-up monotonicity, save budgets, ruleset edge cases), append them to the checklist in `docs/research_notes.md`, and investigate/answer each one explicitly.

**STOP HERE and present `./docs/research_notes.md` to the User. Iterate until the User explicitly confirms the research before starting Phase 2.**

---

### Phase 2 — Implementation Plan Pass (`./docs/implementation_plan.md`)
*Perspective: Concrete solution design, schema ergonomics, and implementation stress-testing.*
Build `./docs/implementation_plan.md` (and session artifact) iteratively from confirmed research, checking `utils/`, `constants/`, `types/`, and `docs/SSOT_*.md` to prevent duplicate ownership. Start with structure/architecture passes, refine with user feedback, and finish with a detail pass adding precise code snippets or diffs showing exact integration without removing justifications:

- [ ] **Re-Evaluate Generalizations Against Concrete Design:** With real interfaces, Zod schemas, files, and call flows drafted, re-test each Console generalization: *is it still the right decision at the code level — why and why not?* Document each new/extended primitive's **reuse contract** and **explicit non-goals**.
- [ ] **SPOC & Reuse Table:** Include `Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented`. Schedule new/extended SPOC units as **Step 1** before feature callers and map **Old-Brain Eviction** when replacing legacy paths.
- [ ] **Declarative Purity & Canonical Schema Audit:** Include `Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test?`. Confirm canonical field names (no alias sprawl) and zero uncached Zod `.parse()` in hot loops.
- [ ] **Cascading Effects & Dependency Check:** Re-verify the **Cascading Effects Matrix** against exact planned file edits, checking downward dependency rules (`lint:arch`), save-schema migrations, SSOT boundaries, `default` campaign showcase updates, and editor/validator parity.
- [ ] **Authentic Live-Pipeline Test Strategy:** Plan milestone/integration tests through real gameplay entry points (`applyCharacterCreationToPlayer`, chronological `applyLevelUpToActor`, real equip, live Console/Cartridge hooks) rather than synthetic `DnD35EntityData` shortcut blobs. (Direct fixtures only for isolated pure-math unit tests.)
- [ ] **Task-Specific Planning Considerations *(Self-Extending)*:** Generate 2–5 implementation-specific edge cases, ordering traps, migration risks, or failure modes unique to *this* plan, append them to the checklist in `docs/implementation_plan.md`, and resolve each one explicitly.

**STOP HERE and wait for explicit User approval of `./docs/implementation_plan.md` before modifying codebase files.**

---

### Phase 3 — During Implementation / Coding
*Perspective: Code craft, strictness, and plan fidelity while writing code.*
Implement the approved plan step-by-step and run this checklist before invoking verification scripts:

- [ ] **Strict TypeScript & Hygiene:** Zero `any`, zero magic gameplay literals, explicit return types, `exactOptionalPropertyTypes` honored (omit optional keys instead of assigning `undefined`), exhaustive `switch` with `assertNever`, flat guard clauses, JSDoc on exports, zero unused imports/variables.
- [ ] **Zero Content-ID / Taxonomy Branching & Zero Parallel Pipelines:** Every behavioral branch reads declarative behavioral traits / single-point profile defaults / tag metadata (zero scattered `def.kind === ...` checks), and every recurring operation routes through its canonical SPOC unit.
- [ ] **ECS Purity, Determinism & Hot-Loop Discipline:** Pure JSON-serializable components (no `Map`/`Set`), shared `rng` only (no `Math.random()`/`Date.now()`), downward dependency direction respected, no uncached Zod `.parse()` in turn/DAG/render loops.
- [ ] **Authentic Live-Pipeline Tests:** Integration/milestone tests exercise real creation, equipment, and live system hooks.
- [ ] **Plan Fidelity Audit:** Audit every modified/created file against `./docs/implementation_plan.md` to confirm nothing was skipped, half-wired, or silently deviated from.
- [ ] **Task-Specific Coding Checks *(Self-Extending)*:** Add and verify 1–4 invariants surfaced while coding (e.g., strict-type findings, interaction ordering, backward-compat defaults, UI projection guards).

---

### Phase 4 — After Implementation / Verification & Audit
*Perspective: End-to-end verification, architectural honesty, regression safety, and documentation parity.*
Run `./verify.sh` (or `.\verify.bat` on Windows) across all 8 stages (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`), then complete this checklist:

- [ ] **8-Stage Verification Passed:** 0 errors across all 8 stages of `./verify.sh` / `.\verify.bat`.
- [ ] **Cascading Effects Re-Verified:** Updated the Cascading Effects Matrix with anything discovered while coding; confirmed zero missed upstream callers, downstream consumers, or lateral mirrors.
- [ ] **Architecture & Generalization Compliance Audit:** Audited finished code against `ARCHITECTURE.md`, `AGENTS.md`, and confirmed Research/Planning verdicts—explicitly checking for leftover silos, content-ID branches, bypassed SPOCs, schema alias drift, and synthetic test shortcuts.
- [ ] **Documentation, Attributions & SSOT Sync:** Update `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, and `docs/MILESTONES.md` as applicable, and update `CREDITS.md` (plus required `LICENSE.txt` / `NOTICE.txt` files) whenever third-party libraries, assets, algorithms, or adapted content were incorporated. For added/moved/deleted `.ts` files or shifted ownership, update `docs/ssot/ssot_*.json`, regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`, and confirm 0 SSOT parity errors.
- [ ] **Manual Play-Test Scenario:** Provided a concrete in-game play-test action sequence for the user.
- [ ] **Task-Specific Post-Implementation Checks *(Self-Extending)*:** Identify 2–5 subtle failure modes specific to *this* feature in real play or future milestones (e.g., save/load round-trips, chunk sleep/wake catch-up, RTwP vs. Turn-Based parity, edge-case UI states) and verify each one explicitly before concluding.

---

## 2. Project Overview

| Key | Value |
| --- | --- |
| Genre | Dual-mode traditional roguelike (Turn-based and RTwP, grid, ASCII) |
| Language / Toolkit | TypeScript (strict), ROT.js (`rot-js`), bun, Vite, ES2022+ (itch.io) |
| Architecture | ECS-lite (no framework), immutable `GameState` passed through turns |

---

## 3. TypeScript Strictness & Style Guide

- **`exactOptionalPropertyTypes: true`:** Omit optional properties via conditional spread instead of assigning `undefined`.
- **Explicit Returns & Typed Params:** Always annotate return types and parameter types.
- **Shapes vs. Unions:** `interface` for object shapes; `type` for unions/intersections.
- **Branded IDs & Readonly:** Use branded IDs (`EntityId`, etc.), `readonly` properties, `ReadonlyArray<T>`, and `satisfies` over `as`.
- **Exhaustive `switch` & Discriminated Unions:** End union/enum switches with `default: return assertNever(x)`. Keep `IntentType` and `GameState` changes verified via `./verify.sh`.
- **Style:** JSDoc (`@param`, `@returns`, description) on all exports; precise function names (`applyMeleeDamage`); flat guard clauses.

---

## 4. ECS & Data Structure Constraints

- **Pure Serializable Components:** Plain data interfaces only—no methods, no `Map`/`Set` (must serialize cleanly via `JSON.stringify`; use `Record<string, T>` and `ReadonlyArray<T>`).
- **Template vs. Component Alignment:** Templates hold class data (`string[]`); components hold instance data matching JSON types.
- **Sleep/Wake & Foreign Keys:** Copy component arrays for cold storage (never retain live references). Traverse and package all foreign-key `EntityId`s (inventory, links, companions) across area transitions.

---

## 5. Data-Driven & JSON Rules

- **Default Campaign Showcase:** Update the `default` campaign to actively showcase every new engine feature.
- **Zod Schemas & Discriminated Unions:** All JSON conforms to Zod schemas with exported `z.infer` types. Mirror runtime `type` switches with `z.discriminatedUnion('type', [...])`, never `z.record(z.string(), z.unknown())`.
- **Load/Edit-Time Validation Only:** Validate at load/import/editor boundaries or memoize via `WeakMap<object, T>`—never uncached in turn, DAG, or render loops.
- **IDs, Constants & Protocol Keys:** Use literal string IDs for moddable data, `src/constants/` for engine constants, and `protocol_keys.constants.ts` (`as const` + typed builders) for mechanical keys/prefixes (never Tier 3 content IDs).
- **Level/HD Matrices:** Author progressions and level-indexed abilities as explicit per-level/per-HD tables rather than `minHd`/`maxHd` range buckets.
- **Loader, Editor & Tags:** Register new registries in `src/core/loader.ts`; derive editor dropdowns from canonical Enums/Zod/`CampaignData` keys; share reference resolvers; prefer semantic `tags` over `itemId` checks.

---

## 6. ROT.js & Determinism

- **Encapsulate ROT.js:** Never call `ROT.FOV.*` or `ROT.Map.*` outside `fov.ts` / `generator.ts`.
- **Seed Determinism:** Never call `Math.random()` or `Date.now()`; use `src/core/rng.ts` and deterministic counters (`nextEntityId`).

---

## 7. UI & View Layer Rules

- **Controller vs. View:** `main.ts` wires, `input_handler.ts` maps intents, `rendering/ui/` renders views; systems return state and never touch the DOM.
- **Console Host vs. Cartridge UI (IoC):** Tier 1 Console UI (`src/rendering/ui/`) must never branch on `rulesetId` or import cartridge rules; delegate via `ICartridgeUIAdapter` and `CartridgeUIDefinition`.
- **Live Component-Reactive Projection:** Project sheets, hotbars, stances, and dials strictly from live ECS/DAG state through `ICartridgeUIAdapter` (single source of truth). Empty state yields empty collections—zero mock/showcase fallbacks.
- **DOM Safety:** Never use `.innerHTML` for rich text; build nodes via `document.createElement()`. Guard against double-export clashes in UI hubs.

---

## 8. Project Structure & Codebase Mapping

- **One concern per file:** Split files when responsibilities diverge or exceed ~250 lines.
- **Downward Dependencies (No Cycles):** `main → core → systems → map/rendering → types/constants/utils`. Extract static types/enums/schemas into `src/types/` or `src/constants/`.
- **No Barrel Files (`index.ts`) & No Inline `import()` Types:** Use direct top-level imports.
- **Codebase Map:** Run `bun scripts/map-codebase.ts` to inspect exports and regenerate `docs/SSOT_*.md`.

---

## 9. Common Pitfalls — Do NOT

| ❌ Don't | ✅ Do Instead |
| --- | --- |
| Use `any` or raw string component keys | Use `unknown`/generics and `ComponentType` enum |
| Call `Math.random()`, `Date.now()`, or ROT.js directly | Use `src/core/rng.ts`, deterministic counters, `fov.ts`/`generator.ts` |
| Put rendering in systems or store derived FOV caches | Return immutable state; compute derived views on render |
| Mutate arrays/objects you don't own | Clone or use immutable updates |
| Skip phase checklists or code before approval | Complete checklists in `research_notes.md` & `implementation_plan.md` and wait for approval |
| Model countable/stacking mechanics as booleans/enums | Express them as `StatModifier`s for the stacking engine |
| Hardcode editor dropdowns or inject mock UI items | Derive options from canonical schemas; project live ECS state |
| Branch on `rulesetId` in Console UI or content IDs in `.ts` | Delegate via `CartridgeUIDefinition` and generic Zod/tag fields |
| Run uncached Zod `.parse()` in hot loops | Validate at load/edit boundaries or memoize via `WeakMap<object, T>` |
| Use synthetic shortcut fixtures in integration tests | Use real creation/level-up/equip and live Console/Cartridge hooks |
| Copy-paste sibling pipelines or bypass SPOCs | Extend and route through the canonical SPOC unit (extracting first if fragmented) |
| Scatter `if (def.kind === ...)` taxonomy branches across resolvers | Resolve orthogonal behavioral traits via one single-point preset profile and dispatch macro-behavior strategies |
| Mutate action budgets/charges before fallible steps and roll back on failure | Follow **Validate → Execute → Commit**: check preconditions read-only, run fallible steps on clean state, then commit costs on success |

---

## 10. Reference Docs

- `docs/ARCHITECTURE.md` · `docs/SSOT_CONSOLE.md` · `docs/SSOT_DND35E.md` · `docs/SSOT_CLASSIC.md` · `docs/DECISIONS.md` · `docs/MILESTONES.md`
- External: [ROT.js](https://ondras.github.io/rot.js/hp/) · [TypeScript Handbook](https://www.typescriptlang.org/docs/handbook/) · [Vite Guide](https://vitejs.dev/guide/)
