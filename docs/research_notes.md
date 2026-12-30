# Milestone 254f — Phase 1 Research Notes
## Tier 1 Declarative Interaction Verb Registry (`apply.system.ts`) & Minor SPOC Cleanups

> **Phase:** Phase 1 — Research Pass (Problem Space & Architectural Discovery)
> **Milestone:** Milestone 254f (`Task 254f.1` & `Task 254f.2`) in [MILESTONES.md](file:///d:/Projects/Game%20Dev/rogue-like/docs/MILESTONES.md#L3259-L3264)
> **Architectural Mandates:** `AGENTS.md` Rules #16, #17, #21, #22 + **Pre-1.0 No Legacy Fallbacks Rule** (zero parallel waterfalls, zero circular dependencies, canonical SPOC reuse).

---

## Phase 1 Research Checklist

- [x] **Console-First Composition & Anti-Silo Trade-Off Check** (§1 — Generalization & Anti-Silo Decision Table)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (§2 — Exact line-level fragmentation across `apply.system.ts` and all 9 cleanup targets)
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check** (§3 — Tier map + "New Content Mod" Litmus Test)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (§4 — Cascading Effects Matrix)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (§5 — 5 task-specific nuances & traps investigated explicitly)

---

## 1. Console-First Composition & Anti-Silo Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Dual waterfalls in `apply.system.ts` (`processApplyIntent` 798 LOC + `collectRawValidVerbsForTarget` 145 LOC + `TOUCH_INTERACTION_VERBS`) | `VerbHandlerDescriptor` polymorphic registry in `src/systems/apply/` (`verb_handler.types.ts`, `interaction_reach.ts`, `verb_handlers_interaction.ts`, `verb_handlers_world.ts`) | Pairs `{ id, verbs, requiresReach, matches, collectValidVerbs, execute }` so validity projection, reach gating, and execution cannot silently drift; supports both static verbs and open campaign registries (`farmingVerbs`, `husbandryVerbs`, `reactions`, `socialActions`, ruleset skill verbs) uniformly. | Do **not** merge `IRuleset.resolveSkillVerb` / `getValidRulesetVerbsForTarget` into Console handlers—keep them as an ordered IoC descriptor inside the registry so Cartridge rules stay cleanly decoupled. | **Lift into `src/systems/apply/`** |
| 6 duplicated item display-name blocks (`ecs_display.ts`, `equipment_slots.ts`, `effects.system.ts` ×2, `projectile.system.ts`, `zap.system.ts`, `inventory_input.ts`) | `resolveItemDisplayName(state, itemComp, itemDef?)` in `src/core/ecs/ecs_display.ts` | Single canonical implementation honoring `itemComp.customName?.trim()`, `identifiedItems`, and `itemUnidentifiedNames` across all logs/UI/menus; `core/ecs/` is downward-importable by `core/input/`, `systems/`, and `rendering/`. | Do **not** force `EntityId` lookup when callers already hold `ItemComponent` + `ItemDefinition` (accept `(state, itemComp, itemDef?)` directly, and delegate `resolveEntityDisplayName`'s item branch to it). | **Extend `src/core/ecs/ecs_display.ts`** |
| Duplicated 45° cone tile math (`zap.system.ts` & `friendly_fire.ts:buildConePreviewTiles`) | `collectConeTiles(originX, originY, targetX, targetY, rangeTiles, halfSpreadRadians?)` in `src/utils/grid.ts` | Eliminates drift between live cone targeting (`zap.system.ts`, which lacked the `dx === 0 && dy === 0` guard) and friendly-fire preview (`friendly_fire.ts`). Both files already import `utils/grid.ts`. | Do **not** merge D&D 3.5e 90° `computeAoEAffectedSquares` (5-10-5 feet + cover/wall LoE) or `light_emitter.system.ts` (`CardinalFacing` point-in-cone). | **Extend `src/utils/grid.ts`** |
| `resolveGravityMovementModes` (`gravity.system.ts`) duplicating `getEntityMovementModes` (`movement_displacement.ts`) | `getEntityMovementModes(state: Readonly<GameState>, entityId: EntityId)` in new leaf `src/systems/movement_modes.ts` | `movement_displacement.ts:39` already imports `gravity.system.ts` (`resolveGravityForEntity`), so importing back from `movement_displacement.ts` would create a direct cycle. Extracting to a tiny leaf breaks the cycle and lets us widen `state` to `Readonly<GameState>` cleanly. | Re-export `getEntityMovementModes` from `movement_displacement.ts` so all 13+ existing callers require zero import churn. | **Extract `src/systems/movement_modes.ts`** |
| `isOffensiveItemEffect` (`friendly_fire.ts`) vs. `isOffensiveUseAbilityIntent` (`lifecycle.system.ts`) | Unified `isOffensiveItemEffect(state, effectDef, opts?)` in `src/systems/combat/friendly_fire.ts` | Single source of truth for classifying `ItemEffectDefinition` offensiveness across friendly-fire gating (`zap.system.ts`, `friendly_fire.ts`) and AI/condition attack restrictions (`lifecycle.system.ts`, `ai.system.ts`). | Keep `defaultWhenUndefined` caller-selectable (default `true` for FF safety; `lifecycle.system.ts` returns `false` when `effectDef` is absent). | **Extend `friendly_fire.ts` & reuse in `lifecycle.system.ts`** |
| `parseSimpleDiceTotal` (`field.system.ts`) | Reuse `rollDeterministicDice` (`src/utils/dice.ts`) | Eliminates ad-hoc regex dice parser; supports flat numbers and negative modifiers cleanly using identical `rng.getUniform()` sequence. | Wrap at call site with `Math.max(1, rollDeterministicDice(...))` to preserve minimum 1 shock damage. | **Reuse `src/utils/dice.ts`** |
| Site delta switches (`site_materializer.ts`), durability tool/wear ternaries (`durability.system.ts`), classic stat modifier loops (`classic_stats.ts`), life-cycle catch-up loops (`chunk_catchup.ts`) | File-local exhaustive profile maps / helpers (`SITE_DELTA_BEHAVIOR_PROFILES`, `DURABILITY_TOOL_ROLE_DEFAULT_TAG`, `COMBAT_WEAR_TRIGGER_CONFIG_KEY`, `accumulateClassicStatModifier`, `syncSingleActorLifeCycleToTurn`) | High locality, zero cross-file consumers, compile-time exhaustiveness via `Record<Union, ...>` without unnecessary file proliferation. | Do **not** over-extract single-file domain helpers into `src/utils/` when only one module consumes them. | **Keep co-located SPOCs** |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

### 2.1 Task 254f.1 — `src/systems/apply.system.ts` (1,231 LOC)
**Correction to Milestone Description:** `activeRuleset.resolveApplyIntent` does **not** exist on `IRuleset` (`src/types/ruleset.types.ts`). The real IoC hooks used by `apply.system.ts` are:
1. `activeRuleset.resolveSkillVerb?(state, intent)` (`L841` — after core/world/labor/disguise handlers, **before** `processReactions` at `L851` and item fallbacks).
2. `activeRuleset.getValidRulesetVerbsForTarget?(state, sourceEntityId, target)` (`L1158`).
3. `activeRuleset.resolveInteractionReachTiles?(state, actorId, verb, reachTiles, toolEntityId)` (`L190`).
4. `activeRuleset.resolveShove?(state, actorId, targetId)` (`L520`).
5. `activeRuleset.projectActorSemanticTags?(state, actorId)` (`L95`) & `onItemConsumed?` (`L984`).

**Concrete Drift & Bugs Surfaced Between `processApplyIntent` (L292–1028) and `collectRawValidVerbsForTarget` (L1034–1170):**
1. **Custom Reaction Verbs Bug (`L1147` — New Content Mod Litmus Failure):** `collectRawValidVerbsForTarget` loops over hardcoded `VERBS` (`for (const verb of VERBS)`), so any custom verb authored in `campaign.reactions` is **never** discovered by the Verb Menu! Collecting unique `reaction.verb` values from `state.campaign.reactions` fixes this completely.
2. **`build` Missing from Valid Verbs (`L724–750`):** `processApplyIntent` executes `build` (`constructTerrainTile`), but `collectRawValidVerbsForTarget` never projects `'build'` on tiles with a `colonyState.designations` blueprint.
3. **`talk` Tile `z` Bug (`L389`):** Uses `target.z ?? 0` instead of `actorPos?.z ?? 0` (unlike `attack` and `shove`).
4. **Consumable (`eat`/`drink`/`apply`) Target Drift (`L916–1008` vs `L1050–1058`):** `collectRawValidVerbsForTarget` ignores `target.type === 'item'` when `toolEntityId === undefined` and gates `'eat'` on `evaluateActorItemEdibility` (which only passes for `trait:eat_any_organic_matter`), hiding `'eat'` on normal consumable food items.
5. **Disguise `apply` Target Drift (`L819–838` vs `L1076–1083`):** Valid checks `target.type === 'entity'` while execute checks `toolEntityId` or `target.type === 'item'`.
6. **17× Duplicated `ApplyResolvedEvent` Object Literals:** Consolidate into `buildApplyResolvedEvent(intent)`.
7. **3× Duplicated Entity-or-Tile Lookup (`talk`, `attack`, `shove`):** Consolidate into `resolveTargetEntityAtTile(state, actorId, target, predicate)`.
8. **Intentional Exclusions to Preserve:** Trade verbs (`buy`, `sell`, `barter`, `appraise`, `haggle`) are modal-only (`TradeModal.tsx`) and intentionally return `[]` from `collectValidVerbs`.

**Proposed `lint:arch`-Safe Split (all files <= 280 LOC, zero cycles, all 8 existing `apply.system.ts` exports preserved):**
- `src/systems/apply/verb_handler.types.ts` (~75 LOC)
- `src/systems/apply/interaction_reach.ts` (~135 LOC)
- `src/systems/apply/verb_handlers_interaction.ts` (~255 LOC) — `throw`, `zap`, `trade`, `social`, `command`, `talk`, `attack`, `shove`, `companion_orders`
- `src/systems/apply/verb_handlers_world.ts` (~275 LOC) — `harvest`, `pray`, `offer`, `mine`/`chop`, `build`, `craft`, `farming`, `husbandry`, `disguise_apply`, `ruleset_skill`, `reactions`, `ignite`, `dip_refuel`, `consumable`, `organic_scavenge`, `evaluateActorItemEdibility`
- `src/systems/apply.system.ts` (~150 LOC) — ordered `VERB_HANDLER_REGISTRY`, derived `TOUCH_INTERACTION_VERBS`, `processApplyIntent`, `collectRawValidVerbsForTarget`, `hasOutOfReachVerbsForTarget`, `getValidVerbsForTarget`, `getVerbOptionsForTarget`, plus re-exports of the 8 existing public exports.

### 2.2 Task 254f.2 — 9 Low-Risk SPOC Cleanups
1. **`src/systems/map/site_materializer.ts`** *(note: `systems/map/`, not `systems/macro/`)*: 5 scattered `delta.kind ===` checks across `spawnSiteDeltaEffects` (`L277–422`), `materializeMacroSitesForChunk` (`L549, 628`), and `materializeMacroSitesForArea` (`L731, 789`). Zero other files switch on `MacroSiteDeltaKind`.
2. **`src/systems/durability.system.ts`**: Nested ternaries in `resolveDurabilityToolTags` (`L173–181`) and `evaluateOptInCombatWear` (`L379–384`).
3. **`src/rulesets/classic/classic_stats.ts`**: 4 duplicated modifier loops (`L77–90`, `L115–125`, `L131–141`, `L146–156`); loops 2–4 were missing `'attack_bonus'` and `'max_hp'` aliases.
4. **Shared `resolveItemDisplayName` (`src/core/ecs/ecs_display.ts`)**: 6 duplicated sites (`ecs_display.ts:32–47`, `equipment_slots.ts:140–150`, `effects.system.ts:249–252 & 285–288`, `projectile.system.ts:171–173`, `zap.system.ts:70–72`, `inventory_input.ts:101–107`). Sites 2–6 ignored `itemComp.customName`.
5. **Shared `collectConeTiles` (`src/utils/grid.ts`)**: Duplicated in `zap.system.ts:130–149` (missing `dx === 0 && dy === 0` guard) and `friendly_fire.ts:668–694` (`buildConePreviewTiles`).
6. **Unified `isOffensiveItemEffect` (`src/systems/combat/friendly_fire.ts` + `src/systems/lifecycle.system.ts`)**: Minor diffs on `effectDef === undefined` (`true` vs `false`), `'spawn_actor_link'` (`true` vs `false` unless hostile filter), and `targetFilters.factions.includes('hostile')`.
7. **`src/systems/field.system.ts`**: `parseSimpleDiceTotal` (`L81–91`, called at `L406`) replaced with `Math.max(1, rollDeterministicDice(rule.shockDamageDice))` (`src/utils/dice.ts`).
8. **`src/systems/physics/chunk_catchup.ts`**: Duplicated life-cycle/gestation/egg-hatch loops in `applyAnalyticalActorCatchUp` (`L290–322`) and `syncActiveActorsLifeCycleToTurn` (`L389–428`).
9. **`src/systems/gravity.system.ts`**: `resolveGravityMovementModes` (`L61–67`) is 100% identical to `movement_displacement.ts:166–176` (`getEntityMovementModes`). Extract to leaf `src/systems/movement_modes.ts` to avoid a `gravity.system.ts` ↔ `movement_displacement.ts` cycle.

---

## 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Tier 1 Console (`src/core/`, `src/utils/`, `src/systems/`):** Owns `VerbHandlerDescriptor` registry, `resolveItemDisplayName`, `collectConeTiles`, `getEntityMovementModes`, `isOffensiveItemEffect`, `SITE_DELTA_BEHAVIOR_PROFILES`, durability lookup maps, and `syncSingleActorLifeCycleToTurn`. Zero `rulesetId` or Tier 3 content-ID branches.
- **Tier 2 Cartridge (`src/rulesets/classic/classic_stats.ts`):** Owns `accumulateClassicStatModifier`; `src/rulesets/dnd35e/` remains untouched (IoC hooks preserved verbatim).
- **Tier 3 Content (`public/data/`):** Zero schema changes needed.
- **"New Content Mod" Litmus Test:**
  - Previously **FAILED** for custom verbs authored in `campaign.reactions` (hardcoded `VERBS` loop at `apply.system.ts:1147`).
  - With the `reactions` descriptor scanning `state.campaign.reactions`, a mod author adding a brand-new reaction verb in JSON gets automatic Verb Menu discovery, reach gating, and execution with **0 `.ts` edits**.

---

## 4. Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Split `apply.system.ts` into `src/systems/apply/*` + `VerbHandlerDescriptor` registry | `action.registry.ts`, `movement.system.ts`, `gameplay_input.ts`, `mouse_input.ts`, `targeting.system.ts`, 17+ test files (0 breaks via preserved re-exports) | `VerbMenuPopover.tsx`, `modal_input.ts` (newly surfaces custom reaction verbs & fixed consumable/build verbs — verify existing verb-menu tests!) | `docs/ssot/ssot_console.json`, `docs/SSOT_CONSOLE.md`, primitive fingerprints |
| `resolveItemDisplayName` in `ecs_display.ts` | `equipment_slots.ts`, `effects.system.ts`, `projectile.system.ts`, `zap.system.ts`, `inventory_input.ts` | Combat/item message logs now honor `itemComp.customName` consistently | `docs/ssot/ssot_console.json` |
| `collectConeTiles` in `utils/grid.ts` | `zap.system.ts`, `friendly_fire.ts` | Cone wand self-target (`dx=0, dy=0`) now returns `[]` matching FF preview | `docs/ssot/ssot_console.json` |
| `isOffensiveItemEffect` unified | `friendly_fire.ts`, `zap.system.ts`, `lifecycle.system.ts`, `ai.system.ts` | Allied `spawn_actor_link` items no longer falsely trigger friendly-fire blocking; hostile-filtered items classify as offensive | Existing M203 / lifecycle tests |
| `getEntityMovementModes` extracted to `systems/movement_modes.ts` | `gravity.system.ts`, `movement_displacement.ts` (re-exports for 13+ callers) | Zero circular dependency; `Readonly<GameState>` signature removes `as GameState` casts | `docs/ssot/ssot_console.json` |
| `SITE_DELTA_BEHAVIOR_PROFILES`, durability maps, `classic_stats.ts`, `field.system.ts`, `chunk_catchup.ts` | Internal callers only | Preserves existing behavior (with `Math.max(1, rollDeterministicDice(...))` floor on shock damage) | Primitive fingerprints |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

1. **Q1 — Preserving `TOUCH_INTERACTION_VERBS` Backward Compatibility for External Tests/Callers:**
   - *Finding:* `TOUCH_INTERACTION_VERBS` is exported from `apply.system.ts` and referenced in tests. Deriving it from `VERB_HANDLER_REGISTRY` (plus any static touch verbs owned by ruleset/reaction descriptors like `search`, `unlock`, `disarm`, `feint`, `heal`, `apply`, `dip`, `ignite`, `eat`, `drink`) guarantees zero regressions while keeping the registry as the single source of truth.
2. **Q2 — Fixing Verb-Menu Drifts vs. Existing Exact-List Assertions (`tests/ui/inspect_reach_verbmenu.test.ts`):**
   - *Finding:* Fixing `build` projection, custom `reactions` verbs, and consumable `target.type === 'item'` without `toolEntityId` may add newly valid verbs in verb-menu tests. During Phase 2/3 we must audit `inspect_reach_verbmenu.test.ts` and `open_vocabularies_and_economy.test.ts` to confirm whether they assert exact verb sets or `.toContain(...)`.
3. **Q3 — `attack` Pre-Check `provokeActorHostility` (`apply.system.ts:442–444`):**
   - *Finding:* `provokeActorHostility` currently mutates hostility before `processMeleeAttackIntent` runs. Should we keep that behavior (attempting to attack a neutral NPC provokes them even if the swing is blocked/misses) or gate it on `processMeleeAttackIntent`? Keeping it makes diegetic sense for attempted assault, whereas gating only on `allowed` would prevent provoking when paralyzed/unable to act — worth confirming with the user.
4. **Q4 — `gravity.system.ts` ↔ `movement_displacement.ts` Cycle Trap:**
   - *Finding:* Direct import would violate `AGENTS.md` §8 (no cycles). Extracting `getEntityMovementModes` to `src/systems/movement_modes.ts` (and re-exporting from `movement_displacement.ts`) gives 0 cycles and 0 caller breakage.
5. **Q5 — `isOffensiveItemEffect` Parity on `spawn_actor_link` & `effectDef === undefined`:**
   - *Finding:* `friendly_fire.ts` treats `effectDef === undefined` as `true` (fail-safe FF) whereas `lifecycle.system.ts` treats it as `false` (don't block an unknown ability). Passing `{ defaultWhenUndefined: false }` from `lifecycle.system.ts` and classifying `spawn_actor_link` as non-offensive (unless `targetFilters.factions.includes('hostile')`) unifies both cleanly without breaking M203 FF tests.
