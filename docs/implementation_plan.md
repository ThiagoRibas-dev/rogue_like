# Implementation Plan — Milestone 207: Live SPOC Promotion, Test Suite Domain Consolidation & Cross-Concern Integration Suites

**Milestone:** Milestone 207 (Phase 55)  
**Research Reference:** [research_notes.md](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/docs/research_notes.md)  
**Target Outcome:** Promote 4 recurring live-engine/cartridge SPOCs into `src/`, consolidate `101` flat test files into **9 domain folders** (`88` consolidated suites via **12** clean merges + **4** new `tests/integration/` suites = **92** suites + `3` `tests/_helpers/` modules), eliminate exact-duplicate test helpers, preserve **100%** of existing tests (**643** baseline tests / **11,165** assertions), and pass all **8** stages of `./verify.sh`.

---

## 1. Non-Negotiable Constraints & Architectural Guardrails

- **Strict TypeScript:** Zero `any`, explicit return types on every function, `exactOptionalPropertyTypes` respected (omit optional fields instead of setting `undefined`), zero magic gameplay numbers (`Rule #12`), clean early returns (`Rule #14`).
- **Module Boundaries (`.dependency-cruiser.cjs`):**
  - `src/map/map_accessor.ts` must NOT import from `src/core/` or `src/systems/` (zero circular dependencies).
  - `src/core/` and `src/systems/` remain 100% Ruleset-agnostic (no imports from `src/rulesets/{classic,dnd35e}/`).
- **Zero Dropped Tests or Weakened Assertions:** Every `describe`/`test`/`it` case and assertion across all `101` legacy suites stays intact.
- **Authentic Live Pipelines (`Rule #22`):** `tests/_helpers/dnd35e_live.ts` and `tests/integration/` must construct D&D 3.5e actors through `applyCharacterCreationToPlayer` and `applyLevelUpToActor` and exercise live Console/Cartridge entry points.
- **Concurrent Agent Boundary:** Never touch or modify any file under `docs/dnd35e/` or `.dsh-tmp/`.

---

## 2. Single-Point-of-Contact (SPOC) & Reuse Table (`Rule #23`)

| Operation / Concern | Canonical SPOC Unit (Action) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Player Entity Lookup & Guard** | `getPlayerEntityId(state)` & `isPlayerEntity(state, id)` (`Create` in `src/core/ecs/ecs_core.ts`, re-export in `src/core/ecs.ts`) | `mouse_input.ts`, `input_scope_manager.ts`, `auto_pause_signals.ts`, `auto_pause.ts`, `game-loop.ts`, `inventory.system.ts`, + 8 test suites | 96 scattered `ComponentType.Player !== undefined` checks in `src/` + 8 duplicated `getPlayerId`/`findPlayerId` test helpers |
| **3D Adjacent Open Tile Lookup** | `findOpenAdjacentTile(state, origin, opts?)` (`Create` in `src/map/map_accessor.ts`) | Summon/drop/placement callers & `tests/dnd35e/` suites (`classes_smites_companions`, `tome_of_battle_maneuvers`), `tests/integration/` | Stale broken `findOpenNeighborTile` (`map.tiles[cy][cx]` + `campaign.terrain` bug) |
| **3D Tile Mutation** | `setTileIdAt(map, x, y, tileId, z)` (`Reuse` existing `src/map/map_accessor.ts:212`) | `tests/combat/{terrain_fields_hazards,acoustics_light_stealth}.test.ts` | Duplicated 2D `setMapTileAt` bypassing `zSlices` and `chunkGrid` |
| **Grant & Auto-Equip Item** | `grantAndEquipItemToActor(state, actorId, itemId)` (`Create` in `src/systems/inventory.system.ts`) | 5 D&D 3.5e test suites (`phaseC`, `phaseD`, `phaseE1`, `phaseF2`, `phaseF3`), future M211/M215 NPC loadouts | Duplicated 5-line `grantItemToActorInventory` + `processEquipItemIntent` dance |
| **Programmatic Slot Hydration** | `hydratePreparedSpellSlot(state, actorId, classId, spellId, opts?)` (`Create` in `src/rulesets/dnd35e/magic/spellbook_actions.ts`) | 3 Phase 51 test suites (`F1`, `F2`, `F3`), future NPC caster hydration (while keeping `prepareSpellIntoSlot` rest-safety gated) | Direct `dnd.spellbooksByClass[classId].preparedSlots` array mutation bypassing `reconcilePreparedSlots` / `preparedSpellIds` sync |
| **Shared Test Harness** | `tests/_helpers/{fixtures,dnd35e_live,ui_dom}.ts` (`Create` & evict `tests/helpers.ts`) | All 88 reorganized domain suites + 4 new `tests/integration/` suites | Root `tests/helpers.ts` `__dirname` depth breakage + duplicated `makeKeyEvent`, `buildOpenArenaState`, `createRealPlayerEntity`, `levelUpActorTo` |

---

## 3. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| Add `getPlayerEntityId` & `isPlayerEntity` (`ecs_core.ts`, `ecs.ts`) + migrate core callers | `mouse_input.ts`, `input_scope_manager.ts`, `auto_pause.ts`, `auto_pause_signals.ts`, `game-loop.ts`, `inventory.system.ts`, 8 test files | Zero behavior delta (`state.entities.find(...)` / `getComponent !== undefined`); zero `depcruise` or serialization change | Remaining `ComponentType.Player` lookups outside touched core modules remain valid and can adopt cleanly later |
| Add `findOpenAdjacentTile` (`map_accessor.ts`) | 2 D&D 3.5e suites + new integration suites | Deterministic 3D ring search checking `isInMapBounds`, `getTileDefAt?.walkable`, and `spatialIndex` (`Actor` / closed `Structural`) | Fixes broken `map.tiles[cy][cx]` / `campaign.terrain` logic in legacy `findOpenNeighborTile` |
| Add `grantAndEquipItemToActor` (`inventory.system.ts`) | 5 D&D 3.5e suites (`classes_smites_companions`, `tome_of_battle_maneuvers`, `incarnum_engine_and_ui`, `spells_track_6_1_6_2`, `spells_track_6_3_6_4`) | Delegates directly to `grantItemToActorInventory` + `processEquipItemIntent`, updating inventory, equipment, and `onActorGearChanged` | Existing `grantItemToActorInventory` callers (`quest.system.ts`, `trigger/player.ts`) stay unchanged |
| Add `hydratePreparedSpellSlot` (`spellbook_actions.ts`) | 3 Phase 51 suites (`reactive_interception`, `spells_track_6_1_6_2`, `spells_track_6_3_6_4`) | Keeps `preparedSlots` and `preparedSpellIds` synchronized via `persistUpdatedSpellbookSlots` | Interactive `prepareSpellIntoSpecificSlot` / `prepareSpellIntoSlot` preserve 15-min clock + rest safety |
| Split `tests/helpers.ts` → `tests/_helpers/{fixtures,dnd35e_live,ui_dom}.ts` | All `tests/**/*.test.{ts,tsx}` files | `REPO_ROOT = join(__dirname, '..', '..')`; verified via `knip` (`tests/**/*.ts` project glob) | `makeRecordingDisplay`, `deepFreezeGameState`, `loadCampaignFromDisk`, `buildGameState` remain drop-in exports |
| Move 101 test files & execute 12 merges (`101 → 88`) | Relative paths updated (`../src/` → `../../src/` or `../../../src/`; `../scripts/` → `../../scripts/`) | `bun test` recursive suite discovery; 643 baseline tests & >= 11,165 assertions intact | Top-level `beforeEach` isolation verified per merged `describe` block so sibling suites never leak state |
| Add 4 `tests/integration/` suites + sync SSOT docs | Exercises live SPOCs & `tests/_helpers/` | Final suite count = `92` test files (`647+` tests); `ssot_console.json`, `ssot_dnd35e.json`, `SSOT_*.md`, `MILESTONES.md` updated | Sets pattern for Phases 56–62 suites (`tests/social/`, `tests/world/`, `tests/integration/`) |

---

## 4. Declarative Purity & Anti-Hardcoding Audit Table (`Rule #21`)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative / Parameterized Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| Finding an open adjacent tile | Checking hardcoded `'stone_floor'` ID or legacy `campaign.terrain` | Inspects `getTileDefAt(state, cx, cy, z)?.walkable === true` and `Structural.isOpen` / `Actor` occupancy on `spatialIndex` | **Yes** — works with any campaign tile ID & door/actor template |
| Granting & equipping items | Mutating `EquipmentComponent.slots['main_hand']` directly by item ID | Routes through `grantItemToActorInventory` + `processEquipItemIntent` reading item `slot`/`weaponStats` schemas | **Yes** — honors anatomy slots, two-handed rules, and `onActorGearChanged` |
| Hydrating prepared spell slots | Hardcoding class slot arrays or bypassing `spellbooksByClass` | Uses `ensureHydratedClassSlots`, `prepareOpenDnD35Slot`, `persistUpdatedSpellbookSlots` from `classes/*.json` & `spells/*.json` | **Yes** — works for any custom Vancian caster class or domain spell |
| `createLiveDnD35eActor` & `levelUpActorTo` | Constructing manual `DnD35EntityData` JSON blobs or hardcoding feat IDs in helper logic | Parameterizes `{ raceId, classId, abilityScores, featIds, skillRanks, domainIds }` cleanly through `applyCharacterCreationToPlayer` & `applyLevelUpToActor` | **Yes** — works with any Ruleset class, race, feat, or domain |

---

## 5. Step-by-Step Execution Plan with Concrete Code Snippets

### Step 1: Promote Live `src/` SPOC Primitives & Migrate Core Call Sites

#### 1A. `getPlayerEntityId` & `isPlayerEntity` (`src/core/ecs/ecs_core.ts` & `src/core/ecs.ts`)
Add at the bottom of `src/core/ecs/ecs_core.ts` and re-export from `src/core/ecs.ts`:

```ts
/**
 * Returns `true` when `entityId` currently carries a `PlayerComponent`.
 */
export function isPlayerEntity(state: Readonly<GameState>, entityId: EntityId): boolean {
  return state.components.get(entityId)?.[ComponentType.Player] !== undefined;
}

/**
 * Resolves the active player's `EntityId` from `GameState`, or `undefined` if none exists.
 */
export function getPlayerEntityId(state: Readonly<GameState>): EntityId | undefined {
  return state.entities.find((id) => state.components.get(id)?.[ComponentType.Player] !== undefined);
}
```

Re-export both in `src/core/ecs.ts` (`export { ..., isPlayerEntity, getPlayerEntityId } from './ecs/ecs_core.ts';`).  
Migrate duplicated core call sites onto `getPlayerEntityId` / `isPlayerEntity`:
- `src/core/input/mouse_input.ts` (3× `getPlayerEntityId(state)` at L238, L263, L278)
- `src/core/input/input_scope_manager.ts` (`getPlayerEntityId(state)` at L186)
- `src/core/auto_pause_signals.ts` (`getPlayerEntityId(state)` at L235)
- `src/core/auto_pause.ts` (`isPlayerEntity(after, actorEntityId)` at L28)
- `src/core/game-loop.ts` (`isPlayerEntity(...)` at L233, L241)
- `src/systems/inventory.system.ts` (`isPlayerEntity(state, recipientId)` at L249)

#### 1B. 3D-Aware `findOpenAdjacentTile` (`src/map/map_accessor.ts`)
Import `ComponentType`, `type StructuralComponent` (type-only) from `../types/components.types.ts` and `toSpatialKey` from `../utils/grid.ts` (zero `src/core/` imports → zero circular dependency). Append:

```ts
const ADJACENT_TILE_DEFAULT_MAX_RADIUS = 2;

const CARDINAL_THEN_DIAGONAL_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1]
];

function isTileBlockedByEntity(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z: number,
  ignoreEntityId?: EntityId
): boolean {
  const occupyingIds = state.spatialIndex.get(toSpatialKey(x, y, z)) ?? [];
  for (const occId of occupyingIds) {
    if (ignoreEntityId !== undefined && occId === ignoreEntityId) continue;
    const comps = state.components.get(occId);
    if (!comps) continue;
    if (comps[ComponentType.Actor] !== undefined) return true;
    const structural = comps[ComponentType.Structural] as StructuralComponent | undefined;
    if (structural && structural.isOpen !== true && structural.ruined !== true) return true;
  }
  return false;
}

/** Options controlling adjacent open-tile search around an origin coordinate. */
export interface FindOpenAdjacentTileOptions {
  readonly maxRadius?: number | undefined;
  readonly requireUnoccupied?: boolean | undefined;
  readonly ignoreEntityId?: EntityId | undefined;
}

/**
 * Finds the nearest walkable (and optionally unoccupied) tile adjacent to `origin` in 3D map space.
 * Searches Chebyshev rings `1..maxRadius` (cardinals before diagonals), returning `null` if none qualify.
 */
export function findOpenAdjacentTile(
  state: Readonly<GameState>,
  origin: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: FindOpenAdjacentTileOptions
): { readonly x: number; readonly y: number; readonly z: number } | null {
  const z = origin.z ?? 0;
  const maxRadius = Math.max(1, Math.trunc(options?.maxRadius ?? ADJACENT_TILE_DEFAULT_MAX_RADIUS));
  const requireUnoccupied = options?.requireUnoccupied ?? true;

  for (let radius = 1; radius <= maxRadius; radius++) {
    const offsets: Array<readonly [number, number]> = [];
    if (radius === 1) {
      offsets.push(...CARDINAL_THEN_DIAGONAL_OFFSETS);
    } else {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          offsets.push([dx, dy]);
        }
      }
    }

    for (const [dx, dy] of offsets) {
      const cx = origin.x + dx;
      const cy = origin.y + dy;
      if (!isInMapBounds(state.map, cx, cy, z)) continue;
      if (getTileDefAt(state, cx, cy, z)?.walkable !== true) continue;
      if (requireUnoccupied && isTileBlockedByEntity(state, cx, cy, z, options?.ignoreEntityId)) continue;
      return { x: cx, y: cy, z };
    }
  }
  return null;
}
```

#### 1C. `grantAndEquipItemToActor` (`src/systems/inventory.system.ts`)
Append to `src/systems/inventory.system.ts` (uses existing `grantItemToActorInventory` and `processEquipItemIntent`):

```ts
/**
 * Grants a single instance of `itemId` to `recipientId` and attempts to equip it immediately
 * through the canonical `processEquipItemIntent` anatomical slot pipeline.
 */
export function grantAndEquipItemToActor(
  state: GameState,
  recipientId: EntityId,
  itemId: string
): {
  readonly state: GameState;
  readonly itemEntityId: EntityId | undefined;
  readonly equipped: boolean;
  readonly droppedOnGround: boolean;
} {
  const preInv = getComponent(state, recipientId, ComponentType.Inventory) as InventoryComponent | undefined;
  const preCount = preInv?.items.length ?? 0;
  const granted = grantItemToActorInventory(state, recipientId, itemId, 1);
  if (granted.droppedOnGround) {
    return { state: granted.state, itemEntityId: undefined, equipped: false, droppedOnGround: true };
  }
  const postInv = getComponent(granted.state, recipientId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!postInv || postInv.items.length <= preCount) {
    return { state: granted.state, itemEntityId: undefined, equipped: false, droppedOnGround: false };
  }
  const itemIdx = postInv.items.length - 1;
  const itemEntityId = postInv.items[itemIdx];
  if (itemEntityId === undefined) {
    return { state: granted.state, itemEntityId: undefined, equipped: false, droppedOnGround: false };
  }
  const equipRes = processEquipItemIntent(granted.state, recipientId, itemIdx);
  return {
    state: equipRes.state,
    itemEntityId,
    equipped: equipRes.success,
    droppedOnGround: false
  };
}
```

#### 1D. `hydratePreparedSpellSlot` (`src/rulesets/dnd35e/magic/spellbook_actions.ts`)
Add programmatic slot-seeding SPOC in `spellbook_actions.ts` (preserving `prepareSpellIntoSpecificSlot` / `prepareSpellIntoSlot` rest safety + 15-min world clock for gameplay commands):

```ts
/**
 * Programmatically seeds an available spell slot (for NPC caster hydration or live test setup)
 * without requiring out-of-combat rest checks or advancing the world clock, while keeping
 * `preparedSlots` and `preparedSpellIds` synchronized via `persistUpdatedSpellbookSlots`.
 */
export function hydratePreparedSpellSlot(
  state: GameState,
  actorId: EntityId,
  classId: string,
  spellId: string,
  spellLevel: number,
  options?: { readonly isDomainSlot?: boolean | undefined }
): GameState {
  const dndData = getDnD35EntityData(state, actorId);
  const book = (dndData.spellbooksByClass ?? {})[classId];
  if (!book) {
    throw new Error(`Missing spellbook "${classId}" on actor #${actorId}`);
  }

  const hydrated = [...ensureHydratedClassSlots(state, actorId, book)];
  const wantsDomain = options?.isDomainSlot === true;
  const openIdx = hydrated.findIndex(
    (s) =>
      s.spellLevel === spellLevel &&
      !s.expended &&
      !s.preparedSpellId &&
      (wantsDomain ? s.slotKind === 'domain' : s.slotKind !== 'domain')
  );
  if (openIdx >= 0) {
    const target = hydrated[openIdx]!;
    const prep = prepareOpenDnD35Slot(target, spellId, spellLevel, false);
    if (prep.success) {
      hydrated[openIdx] = prep.entry;
      return persistUpdatedSpellbookSlots(state, actorId, dndData, classId, book, hydrated);
    }
  }

  const fallbackIdx = hydrated.length;
  const fallbackSlot: DnD35PreparedSlotEntry = {
    slotId: `${classId}_L${spellLevel}_${wantsDomain ? 'D' : 'G'}_hydrated_${fallbackIdx}`,
    slotIndex: fallbackIdx,
    spellLevel,
    slotKind: wantsDomain ? 'domain' : 'general',
    preparedSpellId: spellId,
    expended: false
  };
  return persistUpdatedSpellbookSlots(state, actorId, dndData, classId, book, [...hydrated, fallbackSlot]);
}
```

---

### Step 2: Create `tests/_helpers/` SPOC Harness (3 Modules)

1. **`tests/_helpers/fixtures.ts`** *(replaces `tests/helpers.ts`)*:
   - Fix `export const REPO_ROOT = join(__dirname, '..', '..');` (2 levels up from `tests/_helpers/`).
   - Export `DEFAULT_TEST_RNG_SEED`, `loadCampaignFromDisk`, `buildGameState`, `makeRecordingDisplay`, `RecordedDraw`, `deepFreezeGameState`.
   - Add `buildOpenArenaState(rulesetCampaign = 'dnd35e-crypt', options?: { width?: number; height?: number; tileId?: string }): { readonly state: GameState; readonly playerId: EntityId }`.
2. **`tests/_helpers/dnd35e_live.ts`**:
   - Authentic `Rule #22` wrappers delegating directly to `applyCharacterCreationToPlayer` & `applyLevelUpToActor`:
     - `createLiveDnD35eActor(state, opts)` (creates/replaces player or NPC entity cleanly on open tile via `applyCharacterCreationToPlayer`).
     - `levelUpActorTo(state, actorId, classId, targetHd, opts?)` (chronologically calls `applyLevelUpToActor` up to `targetHd`).
     - `buildClericDraft(...)` (clean reusable draft helper).
3. **`tests/_helpers/ui_dom.ts`**:
   - Export `makeKeyEvent(key, opts?: Partial<KeyboardEventInit>): KeyboardEvent` with consistent typing across UI/input tests.

---

### Step 3: Domain Directory Reorganization, Helper Migration & 12 Merges (`101 → 88` files)

Execute in **3 verified batches** so any import or isolation issue is caught immediately:

1. **Batch 3A — `tests/core/` (`14 → 11`), `tests/world/` (`12 → 11`), `tests/combat/` (`7 → 7`):**
   - Move/rename files into `tests/core/`, `tests/world/`, `tests/combat/` per Section 4 of `research_notes.md`.
   - Execute the **4 merges**:
     - `ruleset_registry` + `ruleset_invariants` → `tests/core/ruleset_contract.test.ts`
     - `area_transition_integrity` + `floor_transition_entity_id_and_loader` → `tests/core/area_transitions_and_loader.test.ts`
     - `protocol_keys_and_dr_bypass` + `phase52_m199_protocol_hygiene` → `tests/core/protocol_keys_and_hygiene.test.ts`
     - `legends_worldgen` + `macro_world_worker` → `tests/world/macro_world_and_legends.test.ts`
   - Update imports (`../../src/`, `../../scripts/`, `../_helpers/fixtures.ts`), replace `setMapTileAt` with `setTileIdAt(state.map, ...)`, replace local `getPlayerId` with `getPlayerEntityId`.
   - Run `bun test` — verify **643** pass, 0 fail.

2. **Batch 3B — `tests/social/` (`7 → 6`), `tests/ai/` (`3 → 3`), `tests/economy/` (`1 → 1`), `tests/ui/` (`15 → 12`):**
   - Move/rename files into `tests/social/`, `tests/ai/`, `tests/economy/`, `tests/ui/`.
   - Execute the **3 merges** (4 file reductions):
     - `psychology_engine` + `phase53_m201_registries_psychology_spoc` → `tests/social/psychology_needs_registries.test.ts`
     - `canvas_mount` + `renderer` + `viewport_resize` → `tests/ui/canvas_renderer_viewport.test.ts`
     - `ui_runtime_mount` + `ui_primitives_focus` → `tests/ui/ui_runtime_primitives.test.tsx`
   - Update imports (`../../src/`, `../../scripts/`, `../_helpers/{fixtures,ui_dom}.ts`), replace local `getPlayerId`/`findPlayerId` with `getPlayerEntityId`, local `makeKeyEvent` with `tests/_helpers/ui_dom.ts`, local `buildOpenArenaState` with `tests/_helpers/fixtures.ts`.
   - Run `bun test` — verify **643** pass, 0 fail.

3. **Batch 3C — `tests/dnd35e/{character_builder,combat,magic,morality_vows,bestiary_benchmarks}/` (`42 → 37`) + Evict `tests/helpers.ts`:**
   - Move/rename files into the 5 `tests/dnd35e/*/` subdomains.
   - Execute the **5 merges**:
     - `dnd35e_feats_m114` + `dnd35e_feat_mechanics_fixes` → `tests/dnd35e/character_builder/feats_registry_and_mechanics.test.ts`
     - `dnd35e_equipment_m115` + `dnd35e_m115_1` → `tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts`
     - `dnd35e_m116_spells` + `dnd35e_m117_spells` → `tests/dnd35e/magic/srd_grimoire_and_domains.test.ts`
     - `phase51_phaseE1_incarnum` + `phase51_phaseE2_incarnum_ui` → `tests/dnd35e/magic/incarnum_engine_and_ui.test.tsx`
     - `phase51_phaseE3_psionics` + `phase51_phaseE4_psionics_ui` → `tests/dnd35e/magic/psionics_engine_and_ui.test.tsx`
   - Update 2-level relative imports (`../../../src/`, `../../_helpers/{fixtures,dnd35e_live}.ts`).
   - Replace exact-duplicate local helpers: `giveAndEquipItem` → `grantAndEquipItemToActor`, `findOpenNeighborTile` → `findOpenAdjacentTile`, `setPreparedSpellOnActor` → `hydratePreparedSpellSlot`, `getPlayerId` → `getPlayerEntityId`, `buildOpenArenaState` → `tests/_helpers/fixtures.ts`, and matching `createRealPlayerEntity` / `levelUpActorTo` → `tests/_helpers/dnd35e_live.ts`.
   - Remove legacy `tests/helpers.ts` once zero callers remain.
   - Run `bun test` — verify **643** pass across **88** files, `>= 11,165` assertions, 0 fail.

---

### Step 4: Author 4 Cross-Concern Integration Suites (`tests/integration/`)

Using `tests/_helpers/` and `src/` SPOCs exclusively (`Rule #22`):
1. **`tests/integration/social_stealth_deeds_save.test.ts`** — Masked actor commits witnessed crime under `IdentityMaskComponent` → Secret + URR-gated gossip → `expose_secret` links identity, deducts standing, records Religion taboo/penance → `[Seek Counsel on Atonement]` + `prayAtAltarOrShrine` → Shared-deity merchant pricing → Save `v3` round-trip.
2. **`tests/integration/combat_3d_friendly_fire_social.test.ts`** — Multi-Z 3D LoS & elevation AoE blast → Friendly-Fire SPOC + 3-strike companion betrayal → `SocialGraphComponent` grudge + `ThoughtSlot.HitByFriendlyFire` → `resolveEffectiveActorAttitude` hostility → Procedural Ruskin Dialogue Hub shift.
3. **`tests/integration/dnd35e_vow_revocation_resurrection_social.test.ts`** — Live D&D 3.5e Exalted Vow actor (`applyCharacterCreationToPlayer` / `applyLevelUpToActor`) + bonded companion → Witnessed lethal violation → `InvariantTrackComponent` `'violated'` + live DAG AC/save bonus revocation → Companion death → `GameState.deceasedActors` → Vow atonement + `restoreDeceasedActorToWorld` exact-ID resurrection continuity.
4. **`tests/integration/world_schedule_catchup_determinism.test.ts`** — Dual-seed identical execution across multi-hour `advanceWorldTimeBulk`, offscreen `ScheduleComponent` place-anchor catch-up vs in-FOV non-teleportation, `NeedsComponent` monotonic sync, `processChangeAreaIntent` round-trip, and byte-identical `serializeGameState` determinism.

---

### Step 5: Full Verification, SSOT Registry Sync & Documentation

1. Update `docs/ssot/ssot_console.json` & `docs/ssot/ssot_dnd35e.json` descriptions where new SPOC exports were added (`ecs_core.ts`, `ecs.ts`, `map_accessor.ts`, `inventory.system.ts`, `spellbook_actions.ts`), then regenerate `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts`.
2. Run full `./verify.sh` (all **8/8 stages** must pass: `tsc --noEmit`, `format`, `lint`, `lint:arch`, `lint:filelength`, `lint:deadcode`, `bun test` across **92** suites / `>= 647` tests, `build`, `run-validator.ts`).
3. Mark **Milestone 207** `[x]` / `✅` in `docs/MILESTONES.md`, update `docs/ARCHITECTURE.md` briefly if noting `getPlayerEntityId` / `findOpenAdjacentTile` / `grantAndEquipItemToActor` SPOCs, and confirm `git status` shows zero changes under `docs/dnd35e/` or `.dsh-tmp/`.
