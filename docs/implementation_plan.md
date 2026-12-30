# Milestone 254f — Phase 2 Implementation Plan
## Tier 1 Declarative Interaction Verb Registry (`apply.system.ts`) & Minor SPOC Cleanups

> **Phase:** Phase 2 — Implementation Plan Pass (Solution Space & Concrete Contracts)
> **Milestone:** Milestone 254f (`Task 254f.1` & `Task 254f.2`) in [MILESTONES.md](file:///d:/Projects/Game%20Dev/rogue-like/docs/MILESTONES.md#L3259-L3264)
> **Confirmed Research:** [research_notes.md](file:///d:/Projects/Game%20Dev/rogue-like/docs/research_notes.md)
> **User Confirmations:** Q1 = Yes (fix verb-menu drifts: custom `campaign.reactions`, `build`, `talk` tile `z`, consumable/disguise target parity); Q2 = Keep current `provokeActorHostility` in `attack` (future systemic personality-driven provocation noted for later).

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1)
- [x] **SPOC, Reuse & Old-Brain Eviction Table (SPOC-First Step Ordering)** (§2)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3)
- [x] **Cascading Effects & Dependency (`lint:arch`) Check** (§4)
- [x] **Authentic Live-Pipeline Test Strategy** (§5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§6 — 5 implementation traps resolved explicitly)

---

## 1. Console-First Composition, Concrete Interfaces & Polymorphic Units

### 1.1 Foundation SPOCs (Step 1 — Zero Cycles, Downward-Only)

#### A. `resolveItemDisplayName` in `src/core/ecs/ecs_display.ts` *(Extend — Tier 1 Core SPOC)*
- **Reuse contract:** Single canonical resolver for item display names honoring `itemComp.customName?.trim()` → `identifiedItems.has(itemId) ? itemDef?.name : (itemUnidentifiedNames.get(itemId) ?? itemDef?.unidentifiedName)` → `itemComp.itemId` → `fallback`.
- **Non-goals:** Does not mutate state or perform world-storage lookup when the caller already holds `ItemComponent`. `resolveEntityDisplayName`'s item branch delegates directly to it.

```ts
export function resolveItemDisplayName(
  state: Readonly<GameState>,
  itemComp: Readonly<ItemComponent> | undefined,
  itemDef?: Readonly<ItemDefinition> | undefined,
  fallback = 'item'
): string {
  if (!itemComp) return fallback;
  if (itemComp.customName && itemComp.customName.trim().length > 0) {
    return itemComp.customName;
  }
  const resolvedDef = itemDef ?? state.campaign.items[itemComp.itemId];
  const isIdentified = state.identifiedItems.has(itemComp.itemId);
  const candidate = isIdentified
    ? resolvedDef?.name
    : (state.itemUnidentifiedNames.get(itemComp.itemId) ?? resolvedDef?.unidentifiedName);
  if (candidate && candidate.trim().length > 0) {
    return candidate;
  }
  return itemComp.itemId.trim().length > 0 ? itemComp.itemId : fallback;
}
```
Callers routed through it (6 sites): `ecs_display.ts`, `systems/inventory/equipment_slots.ts`, `systems/effects.system.ts` (both pre- and post-identify), `systems/projectile.system.ts`, `systems/zap.system.ts`, `core/input/inventory_input.ts`.

#### B. `collectConeTiles` in `src/utils/grid.ts` *(Extend — Tier 1 Pure Geometry SPOC)*
- **Reuse contract:** Pure 2D grid cone tile collector for Console 45° cone targeting (`zap.system.ts`) and friendly-fire preview (`friendly_fire.ts:buildConePreviewTiles`).
- **Non-goals:** Intentionally separate from D&D 3.5e 90° `computeAoEAffectedSquares` (5-10-5 feet + cover/wall LoE) and `light_emitter.system.ts` (`CardinalFacing` point-in-cone).

```ts
export const DEFAULT_CONSOLE_CONE_HALF_SPREAD_RADIANS = Math.PI / 8;

export function collectConeTiles(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  rangeTiles: number,
  halfSpreadRadians = DEFAULT_CONSOLE_CONE_HALF_SPREAD_RADIANS
): ReadonlyArray<{ readonly x: number; readonly y: number }> {
  const dx = targetX - originX;
  const dy = targetY - originY;
  if (dx === 0 && dy === 0) return [];
  const mainAngle = Math.atan2(dy, dx);
  const radius = Math.ceil(rangeTiles);
  const tiles: Array<{ readonly x: number; readonly y: number }> = [];
  for (let y = originY - radius; y <= originY + radius; y++) {
    for (let x = originX - radius; x <= originX + radius; x++) {
      if (x === originX && y === originY) continue;
      const dist = Math.hypot(x - originX, y - originY);
      if (dist > rangeTiles) continue;
      const angle = Math.atan2(y - originY, x - originX);
      let diff = Math.abs(angle - mainAngle);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      if (diff <= halfSpreadRadians) {
        tiles.push({ x, y });
      }
    }
  }
  return tiles;
}
```

#### C. `getEntityMovementModes` Leaf in `src/systems/movement_modes.ts` *(New Leaf — Breaks `gravity.system.ts` ↔ `movement_displacement.ts` Cycle)*
- **Reuse contract:** Widened `getEntityMovementModes(state: Readonly<GameState>, entityId: EntityId): ReadonlySet<MovementMode> | undefined`. Imported by both `gravity.system.ts` (evicting `resolveGravityMovementModes`) and `movement_displacement.ts` (which re-exports `getEntityMovementModes` so 13+ existing callers require zero import churn).
- **Non-goals:** Pure read-only projection; zero mutation, zero physics logic.

#### D. Unified `isOffensiveItemEffect` in `src/systems/combat/friendly_fire.ts` *(Extend — Tier 1 SPOC)*
- **Reuse contract:** Canonical classifier for `ItemEffectDefinition` offensiveness shared by `friendly_fire.ts`, `zap.system.ts`, and `lifecycle.system.ts:isOffensiveUseAbilityIntent`.
- **Signature & rules:**
  ```ts
  export function isOffensiveItemEffect(
    state: Readonly<GameState>,
    effectDef: ItemEffectDefinition | undefined,
    opts?: { readonly defaultWhenUndefined?: boolean | undefined }
  ): boolean
  ```
  - `!effectDef` → `opts?.defaultWhenUndefined ?? true` (`friendly_fire.ts` / `zap.system.ts` default `true`; `lifecycle.system.ts` passes `{ defaultWhenUndefined: false }`).
  - `effectDef.targetFilters?.factions?.includes('hostile') === true` → `true`.
  - `NON_OFFENSIVE_ITEM_EFFECT_TYPES`: `new Set(['heal', 'satiate', 'identify', 'spawn_actor_link'])` → `false`.
  - `effectDef.type === 'apply_status' && effectDef.statusId !== undefined` → `statusDef?.detrimental !== false`.
  - All remaining (`'damage'`, `'damage_nearest'`, `'damage_area'`) → `true`.

---

### 1.2 Declarative `VerbHandlerDescriptor` Registry (`src/systems/apply/` — Task 254f.1)

Split `src/systems/apply.system.ts` (1,231 LOC) into 5 focused, acyclic modules (each <= 280 LOC, zero barrel files):

1. **`src/systems/apply/verb_handler.types.ts`** (~80 LOC):
   - `VerbHandlerResult`, `VerbValidityContext`, `VerbHandlerDescriptor`:
     ```ts
     export interface VerbHandlerResult {
       readonly state: GameState;
       readonly success: boolean;
       readonly events?: ReadonlyArray<GameEvent> | undefined;
     }

     export interface VerbValidityContext {
       readonly state: GameState;
       readonly sourceEntityId: EntityId;
       readonly target: ApplyIntentTarget;
       readonly toolEntityId?: EntityId | undefined;
     }

     export interface VerbHandlerDescriptor {
       readonly id: string;
       readonly verbs?: ReadonlyArray<Verb> | undefined;
       readonly requiresReach: boolean | ((state: GameState, verb: Verb, target: ApplyIntentTarget) => boolean);
       readonly matches: (state: GameState, intent: ApplyIntent) => boolean;
       readonly collectValidVerbs: (ctx: VerbValidityContext) => ReadonlyArray<Verb>;
       readonly execute: (state: GameState, intent: ApplyIntent) => VerbHandlerResult | null;
     }
     ```
   - Shared helpers:
     - `buildApplyResolvedEvent(intent: ApplyIntent): ApplyResolvedEvent` (eliminates 17 duplicate object literals).
     - `emitInteractQuestEventIfApplicable(state: GameState, intent: ApplyIntent): GameState`.
     - `resolveTargetEntityAtTile(state, actorId, target, predicate)` (unifies `talk`, `attack`, `shove` entity/tile lookup and fixes `talk`'s `target.z ?? 0` → `actorPos?.z ?? 0`).

2. **`src/systems/apply/interaction_reach.ts`** (~135 LOC):
   - `resolveActorInteractionReachTiles`, `computeInteractionTargetDistanceTiles`, `isTargetWithinInteractionReach`, `isCustomYieldVerbOnTarget`, `hasReachProbeTool`.
   - `isTargetWithinInteractionReach` checks a `requiresReach` predicate supplied by the registry (preserving `TOUCH_INTERACTION_VERBS` + dynamic `farmingVerbs` / `husbandryVerbs` / custom yield verbs).

3. **`src/systems/apply/verb_handlers_interaction.ts`** (~255 LOC):
   - Ordered descriptors: `throw`, `zap`, `trade` (`collectValidVerbs: () => []` — modal-only), `social`, `command`, `talk`, `attack` (keeps `provokeActorHostility` per Q2), `shove`, `companion_orders`.
   - `throw` / `zap` use strict `intent.toolEntityId !== undefined` (fixing truthy check).

4. **`src/systems/apply/verb_handlers_world.ts`** (~275 LOC):
   - `evaluateActorItemEdibility` + ordered descriptors: `harvest`, `pray`, `offer`, `mine_chop`, `build` (**projects `'build'` on tiles with matching `colonyState.designations` blueprint**), `craft`, `farming`, `husbandry`, `disguise_apply` (aligned target checks), `ruleset_skill` (`activeRuleset.resolveSkillVerb` + `getValidRulesetVerbsForTarget`, staying strictly **before** `reactions`!), `reactions` (**scans unique `reaction.verb` values from `state.campaign.reactions`**, fixing custom JSON reaction discovery!), `ignite_fallback`, `dip_refuel_fallback`, `consumable` (aligned `target.type === 'item'` & `'eat'` projection), `organic_scavenge`.

5. **`src/systems/apply.system.ts`** (~150 LOC):
   - `VERB_HANDLER_REGISTRY: ReadonlyArray<VerbHandlerDescriptor>` in exact canonical dispatch order.
   - `TOUCH_INTERACTION_VERBS: ReadonlySet<Verb>` derived from `VERB_HANDLER_REGISTRY` (plus static ruleset touch verbs `search`, `unlock`, `disarm`, `feint`, `heal`, `apply`, `dip`, `ignite`, `eat`, `drink`) so all external imports/tests remain 100% compatible.
   - `processApplyIntent` iterates `VERB_HANDLER_REGISTRY`, stopping on the first matching descriptor returning a non-`null` `VerbHandlerResult`.
   - `collectRawValidVerbsForTarget` unions `descriptor.collectValidVerbs(ctx)` across `VERB_HANDLER_REGISTRY`.
   - Preserves all 8 existing public exports (`evaluateActorItemEdibility`, `TOUCH_INTERACTION_VERBS`, `resolveActorInteractionReachTiles`, `computeInteractionTargetDistanceTiles`, `isTargetWithinInteractionReach`, `processApplyIntent`, `hasOutOfReachVerbsForTarget`, `getValidVerbsForTarget`, `getVerbOptionsForTarget`) via direct re-exports.

---

### 1.3 Co-Located Low-Risk SPOC Cleanups (Task 254f.2)

- **`src/systems/map/site_materializer.ts`**: Exhaustive `SITE_DELTA_BEHAVIOR_PROFILES: Readonly<Record<MacroSiteDeltaKind, SiteDeltaBehaviorProfile>>` (`isRaidOrBurn`, `traumaThoughtSlot?`, `spawnsEmbersAndSmoke`, `effectKind: 'trauma' | 'caravan_arrival' | 'rebuild_guard' | 'none'`) replacing all 5 scattered `delta.kind ===` branches.
- **`src/systems/durability.system.ts`**: Exhaustive `DURABILITY_TOOL_ROLE_DEFAULT_TAG: Readonly<Record<DurabilityToolRole, string>>` (plus `includeMaterialRepairTags` or profile map) and `COMBAT_WEAR_TRIGGER_CONFIG_KEY: Readonly<Record<CombatWearTrigger, 'enableFumbleWearChance' | 'enableHardArmorWearChance' | 'enableCritArmorWearChance'>>`.
- **`src/rulesets/classic/classic_stats.ts`**: File-local `accumulateClassicStatModifier(totals, targetStat, value)` called by all 4 modifier loops (equipment, bonds, deity boons, life stages).
- **`src/systems/field.system.ts`**: Delete `parseSimpleDiceTotal`; replace `L406` with `Math.max(1, rollDeterministicDice(rule.shockDamageDice))` (`src/utils/dice.ts`).
- **`src/systems/physics/chunk_catchup.ts`**: Extract file-private `syncSingleActorLifeCycleToTurn(state, entityId, targetTurn)` called by both `applyAnalyticalActorCatchUp` and `syncActiveActorsLifeCycleToTurn` (checking `Death` before scanning carried eggs).

---

## 2. SPOC, Reuse & Old-Brain Eviction Table

### Step Ordering (SPOC-First!)
- **Step 1 (Foundation SPOCs):** `core/ecs/ecs_display.ts` (`resolveItemDisplayName`), `utils/grid.ts` (`collectConeTiles`), `systems/movement_modes.ts` (`getEntityMovementModes`), `systems/combat/friendly_fire.ts` (`isOffensiveItemEffect` unified).
- **Step 2 (Task 254f.2 Callers & Co-Located SPOCs):** Wire `resolveItemDisplayName` (5 callers), `collectConeTiles` (`zap.system.ts`, `friendly_fire.ts`), `getEntityMovementModes` (`gravity.system.ts`, `movement_displacement.ts`), `isOffensiveItemEffect` (`lifecycle.system.ts`), `rollDeterministicDice` (`field.system.ts`), `SITE_DELTA_BEHAVIOR_PROFILES` (`site_materializer.ts`), durability lookup maps (`durability.system.ts`), `accumulateClassicStatModifier` (`classic_stats.ts`), and `syncSingleActorLifeCycleToTurn` (`chunk_catchup.ts`).
- **Step 3 (Task 254f.1 `apply.system.ts` Decomposition):** Create `src/systems/apply/{verb_handler.types,interaction_reach,verb_handlers_interaction,verb_handlers_world}.ts` and refactor `src/systems/apply.system.ts` onto `VERB_HANDLER_REGISTRY`.
- **Step 4 (Tests, SSOT Sync & 8-Stage Verification):** Write `tests/systems/m254f_verb_registry_and_spoc_cleanups.test.ts`, update `docs/ssot/ssot_console.json` + regenerate `docs/SSOT_*.md` + primitive fingerprints + `docs/MILESTONES.md`, and run 8-stage `.\verify.bat`.

### Old-Brain Eviction Table

| Evicted Legacy Code | Replacement |
| --- | --- |
| 798-LOC `processApplyIntent` + 145-LOC `collectRawValidVerbsForTarget` dual waterfalls + 17× `ApplyResolvedEvent` literals | Ordered `VERB_HANDLER_REGISTRY` across `src/systems/apply/*` + `buildApplyResolvedEvent` |
| `for (const verb of VERBS)` hardcoded reaction discovery (`apply.system.ts:1147`) | Dynamic unique `reaction.verb` scan from `state.campaign.reactions` |
| 5 scattered `delta.kind ===` branches in `site_materializer.ts` | Exhaustive `SITE_DELTA_BEHAVIOR_PROFILES` |
| Nested tool-role & wear-trigger ternaries in `durability.system.ts` | Exhaustive `DURABILITY_TOOL_ROLE_DEFAULT_TAG` & `COMBAT_WEAR_TRIGGER_CONFIG_KEY` |
| 4 copy-pasted modifier loops in `classic_stats.ts` | Shared `accumulateClassicStatModifier` |
| 5 duplicate item display-name blocks (`equipment_slots`, `effects`, `projectile`, `zap`, `inventory_input`) | Canonical `resolveItemDisplayName` in `core/ecs/ecs_display.ts` |
| Duplicate 45° cone math in `zap.system.ts` & `friendly_fire.ts` | Canonical `collectConeTiles` in `utils/grid.ts` |
| Duplicate `isOffensiveUseAbilityIntent` effect switch in `lifecycle.system.ts` | Unified `isOffensiveItemEffect` in `combat/friendly_fire.ts` |
| Ad-hoc `parseSimpleDiceTotal` in `field.system.ts` | Canonical `rollDeterministicDice` in `utils/dice.ts` |
| Duplicate life-cycle/gestation catch-up loop in `chunk_catchup.ts` | Shared `syncSingleActorLifeCycleToTurn` |
| Duplicate `resolveGravityMovementModes` in `gravity.system.ts` | Leaf `src/systems/movement_modes.ts` (`getEntityMovementModes`) |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Shortcut | Chosen Generic / Polymorphic Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Custom campaign reaction verb discovery | `for (const verb of VERBS)` hardcoded loop | Scan unique `reaction.verb` entries from `state.campaign.reactions` inside `reactions` descriptor | **Yes** |
| Verb execution + validity + reach | Parallel `if (verb === ...)` waterfalls across 2 functions + 1 Set | Paired `VerbHandlerDescriptor` units in `VERB_HANDLER_REGISTRY` | **Yes** |
| Macro site delta materialization | 5 `delta.kind === ...` branches | Exhaustive `Record<MacroSiteDeltaKind, SiteDeltaBehaviorProfile>` | **Yes** (closed engine enum) |
| Durability tool role & combat wear | Nested ternaries | Exhaustive `Record<DurabilityToolRole, ...>` & `Record<CombatWearTrigger, ...>` | **Yes** |
| Item display names | Inline `identifiedItems.has(...)` copies | Single `resolveItemDisplayName` honoring `customName` & identification | **Yes** |

- **Schema changes:** None required (zero Zod schema changes, zero save-schema changes).

---

## 4. Cascading Effects & Dependency (`lint:arch`) Check

- **New Files (5):**
  1. `src/systems/movement_modes.ts` *(imports `core/ecs/ecs_core.ts`, `rulesets/registry.ts`, `types/*` — zero cycles)*
  2. `src/systems/apply/verb_handler.types.ts` *(imports `core/ecs/ecs_core.ts`, `types/*`, `systems/quest.system.ts`)*
  3. `src/systems/apply/interaction_reach.ts` *(imports `core/ecs/*`, `rulesets/registry.ts`, `systems/durability.system.ts`, `systems/labor/farming.system.ts`, `systems/labor/husbandry.system.ts`)*
  4. `src/systems/apply/verb_handlers_interaction.ts` *(imports `verb_handler.types.ts` + interaction/combat/social/trade/companion systems)*
  5. `src/systems/apply/verb_handlers_world.ts` *(imports `verb_handler.types.ts` + world/religion/labor/disguise/reaction/item systems)*
- **Modified Files (16):**
  - `src/systems/apply.system.ts`
  - `src/core/ecs/ecs_display.ts`, `src/core/input/inventory_input.ts`, `src/systems/inventory/equipment_slots.ts`, `src/systems/effects.system.ts`, `src/systems/projectile.system.ts`, `src/systems/zap.system.ts`
  - `src/utils/grid.ts`, `src/systems/combat/friendly_fire.ts`, `src/systems/lifecycle.system.ts`
  - `src/systems/map/site_materializer.ts`, `src/systems/durability.system.ts`, `src/rulesets/classic/classic_stats.ts`, `src/systems/field.system.ts`, `src/systems/physics/chunk_catchup.ts`, `src/systems/gravity.system.ts`, `src/systems/movement_displacement.ts`
- **Docs & SSOT:** `docs/ssot/ssot_console.json`, regenerated `docs/SSOT_CONSOLE.md`, primitive fingerprints, `docs/MILESTONES.md`.
- **Dependency Direction (`lint:arch`):** Strictly downward, zero barrel files (`index.ts`), zero circular imports.

---

## 5. Authentic Live-Pipeline Test Strategy

Create **`tests/systems/m254f_verb_registry_and_spoc_cleanups.test.ts`** exercising real gameplay entry points (`loadCampaignFromDisk('default')`, `processApplyIntent`, `getValidVerbsForTarget`, `getVerbOptionsForTarget`, `materializeMacroSitesForArea`, `resolveDurabilityToolTags`, `evaluateOptInCombatWear`, `computeClassicEffectiveStats`, `resolveItemDisplayName`, `collectConeTiles`, `isOffensiveItemEffect`, `isOffensiveUseAbilityIntent`, `processFieldInteractions`, `applyAnalyticalActorCatchUp`, `syncActiveActorsLifeCycleToTurn`, `isEntitySupportedAt`):

1. **Test 1 — `VerbHandlerDescriptor` Registry, Custom Reaction Verb Discovery, `build` Projection & `talk` Tile `z` Fix:**
   - Register a brand-new custom reaction verb (e.g., `'polish_relic'`) in `campaign.reactions` and verify BOTH `getValidVerbsForTarget` / `getVerbOptionsForTarget` surface `'polish_relic'` AND `processApplyIntent` executes it cleanly (New Content Mod Litmus Test).
   - Verify `'build'` appears in `getValidVerbsForTarget` for a tile with a `colonyState.designations` blueprint and executes via `processApplyIntent`.
   - Verify `'talk'` on a tile at `z = 1` finds an NPC at the actor's elevation (`z = 1`) instead of hardcoding `z = 0`.
   - Verify consumable food items targeted directly (`target.type === 'item'`, no `toolEntityId`) project `'eat'`/`'drink'`/`'apply'` consistently with execution.
2. **Test 2 — `resolveItemDisplayName` & `collectConeTiles` Parity:**
   - Verify custom-named items (`itemComp.customName`) and unidentified/identified items resolve identically across `resolveItemDisplayName`, `resolveEntityDisplayName`, `zap`, `throw`, and `effects` logs.
   - Verify `collectConeTiles` returns `[]` on self-target (`dx === 0 && dy === 0`) and matches `predictFriendlyFireExposure` preview tiles for directional cones.
3. **Test 3 — Unified `isOffensiveItemEffect`, `rollDeterministicDice` in `field.system.ts`, & `getEntityMovementModes` in `gravity.system.ts`:**
   - Verify `isOffensiveItemEffect` classifies `spawn_actor_link` as non-offensive (unless hostile-filtered) and respects `defaultWhenUndefined` for `isOffensiveUseAbilityIntent`.
   - Verify `field.system.ts` shock damage uses `rollDeterministicDice` with `>= 1` floor (including flat numeric strings).
   - Verify `gravity.system.ts:isEntitySupportedAt` honors `PropertyOverlay.movementModesOverride` (`fly`) via `getEntityMovementModes` with zero cycle.
4. **Test 4 — `SITE_DELTA_BEHAVIOR_PROFILES`, Durability Maps, `classic_stats.ts` Aliases, & `chunk_catchup.ts` Parity:**
   - Verify `site_materializer.ts` handles `site_burned`, `site_raided`, `caravan_arrived`, and `site_rebuilt` via `SITE_DELTA_BEHAVIOR_PROFILES`.
   - Verify `durability.system.ts` tool roles & combat wear triggers resolve cleanly via exhaustive maps.
   - Verify `classic_stats.ts` applies `'attack_bonus'` and `'max_hp'` aliases consistently across bond synergies, deity boons, and life stages.
   - Verify `syncActiveActorsLifeCycleToTurn` and `applyAnalyticalActorCatchUp` share identical gestation/egg-hatch/natural-death behavior.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Exact Dispatch Ordering Between `ruleset_skill` and `reactions` (`apply.system.ts:840–870`):**
   - *Trap:* Moving `reactions` above `ruleset_skill` would intercept D&D 3.5e skill verbs (`search`, `unlock`, `disarm`, `heal`, `apply`) before the active cartridge handles them.
   - *Resolution:* Keep `ruleset_skill` immediately before `reactions`, and keep `ignite_fallback`, `dip_refuel_fallback`, `consumable`, and `organic_scavenge` strictly after `reactions` (exact current priority).
2. **`collectRawValidVerbsForTarget` Tool-Item vs. Target-Item Consumable Semantics:**
   - *Trap:* Existing tests (`inspect_reach_verbmenu.test.ts`) may call `getValidVerbsForTarget(state, playerId, { type: 'entity', entityId: npcId })` or `{ type: 'item', entityId: itemId }` expecting specific verbs.
   - *Resolution:* Only project consumable verbs (`eat`/`drink`/`apply`) when the resolved item actually has a matching `ItemDefinition.consumable` / `effects` entry (and `apply` for disguise tools only when `isDisguiseToolItem` matches), avoiding noisy false-positive verbs on non-consumable items.
3. **`isOffensiveItemEffect` & M203 Friendly-Fire Regression Safety:**
   - *Trap:* Changing `spawn_actor_link` to non-offensive could affect an M203 test if any test uses a `spawn_actor_link` wand to test offensive FF blocking.
   - *Resolution:* Run `tests/combat/friendly_fire_spoc.test.ts` immediately after Step 1/2 to confirm 100% M203 parity.
4. **No Accidental `as` Casts When Widening `getEntityMovementModes`:**
   - *Trap:* `IRuleset.getEntityMovementModes?(state: GameState, entityId: EntityId)` may take `GameState` instead of `Readonly<GameState>`.
   - *Resolution:* Widen `IRuleset.getEntityMovementModes?(state: Readonly<GameState>, entityId: EntityId)` in `src/types/ruleset.types.ts` (strictly backwards-compatible for all implementers because `Readonly<GameState>` is a supertype in contravariant? Wait: parameter widening on a method interface requires implementers to accept `Readonly<GameState>` too—check `dnd35e_ruleset.ts` and widen its parameter if needed, or check both implementers during Step 1!).
5. **Preserve `resolveVerbPresentation` & `TOUCH_INTERACTION_VERBS` Exact Exports:**
   - *Trap:* Dropping `TOUCH_INTERACTION_VERBS` or changing its type from `ReadonlySet<Verb>` would break existing tests.
   - *Resolution:* Derive `TOUCH_INTERACTION_VERBS` from `VERB_HANDLER_REGISTRY` plus static ruleset touch verbs as a `ReadonlySet<Verb>` and re-export all 8 existing `apply.system.ts` symbols.
