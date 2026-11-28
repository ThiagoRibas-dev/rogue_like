# Implementation Plan — Milestone 197.1 (Phase E.1): Tier 1 Mutable Point Allocator, Slot-Locking Overlays & Incarnum Engine Core

*Drafted & enhanced per confirmed [`docs/research_notes.md`](./research_notes.md), [`docs/MILESTONES.md`](./MILESTONES.md), and `AGENTS.md` Steps 4–5 (Rules #13, #15, #16, #17, #21, #22, and #23). Follow-up sub-milestones `197.2` (Full Incarnum UI + Quickcast) through `197.7` (Full Dragon UI + 3-Chassis Myn Benchmark) are tracked sequentially in `docs/MILESTONES.md`.*

---

## 1. Single-Point-of-Contact (SPOC) & Reuse Table (Rule #23)

| Operation / Concern | Canonical SPOC Unit (`Reuse / Extend / Create`) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **SPOC #1: Mutable Point Allocation Pool** | **Create** Tier 1 `PointAllocationComponent` (`src/types/components/actor_components.types.ts`, `components.types.ts`) + `src/systems/point_allocation.system.ts` (`syncPointAllocationPool`, `reallocatePoolPoints`, `getAllocatedPoints`, `resetPointAllocationTurnFlags`) | `incarnum.ts`, `dnd35e_lifecycle_adapter.ts` (turn-start reset), `dnd35e_dag_adapter.ts` (cache key + `DynamicFormulaRuntimeContext`), `dnd35e_ruleset.ts` (`UseAbility`), future point allocators | Prevents ruleset-siloed Essentia state blobs and guarantees clamping (`0 <= alloc <= capacity`, `sum <= totalPoints`) in one pure Tier 1 module. |
| **SPOC #2: Equipment Slot-Locking Overlays** | **Extend** `EquipmentSlotInstance` (`item_components.types.ts`) with `lockedByOverlayId?: string` + add helpers in `src/systems/inventory/equipment_slots.ts` (`lockEquipmentSlotsByOverlay`, `unlockEquipmentSlotsByOverlay`, `isEquipmentSlotBlocked`) | `processEquipItemIntent` (`equipment_slots.ts`), `collectEquippedItemDAGContributions` (`dnd35e_equipped_item_dag.ts`), `syncActorIncarnumState` (`incarnum.ts`), future `PaperDollWidget` (`197.2`) | Prevents chakra binds from mutating/destroying equipped gear or duplicating `suppressed` Wild Shape melding logic; preserves non-locking virtual slots (`totem`). |
| **SPOC #3: Dynamic Allocated-Point Scaling** | **Extend** `DnD35ModifierValueFormulaSchema` (`effect_system.types.ts`) & `resolveDynamicModifierValues` (`modifiers/dynamic_formulas.ts`) with `kind: 'allocated_points'` | `dnd35e_dag_adapter.ts` passes `pointAllocations` in `DynamicFormulaRuntimeContext`; soulmelds (*Girallon Arms*, *Incarnate Avatar*, *Unicorn Horn*) evaluate live Essentia bonuses automatically | Eliminates imperative `if (essentia > 0)` math loops across DAG, skills, AC, and attacks. |
| **SPOC #4: Incarnum Meldshaping, Chakra Binds & Natural-Weapon / Teleport Engine** | **Create** `src/rulesets/dnd35e/types/system/incarnum_system.types.ts` + `src/rulesets/dnd35e/magic/incarnum.ts` (`computeEssentiaCapacityForHd`, `computeActorMeldshapingSummary`, `shapeActorSoulmeld`, `bindActorSoulmeldToChakra`, `syncActorIncarnumState`, `executeSoulmeldActivatedAbility`, `reallocateActorEssentia`) | `builder_hydrator_creation.ts`, `builder_hydrator_levelup.ts`, `ledger_level_drain.ts`, `rest_recovery.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_equipped_item_dag.ts`, `dnd35e_ruleset.ts`, `dnd35e_turn_budget.ts` | Single canonical source for Essentia Capacity curves, CON-10 cap, `Shape Soulmeld` bonus slots, chakra locks, dynamic natural weapons, and *Blink Shirt* teleport (reusing `displaceEntityStep` & `consumeActionCostFromBudget`!). |

---

## 2. Cascading Effects Matrix (Rule #15)

| Change | Upstream (Callers / Producers / Data) | Downstream (Consumers / Renderers / Validators) | Lateral (Sibling Files / Tests / Docs) |
| :--- | :--- | :--- | :--- |
| **`PointAllocationComponent` + `point_allocation.system.ts`** | `incarnum.ts`, `dnd35e_ruleset.ts`, `dnd35e_lifecycle_adapter.ts` | `dnd35e_dag_adapter.ts` (`CachedEntityDAGEntry` adds `pointAllocationRef`!), `dynamic_formulas.ts`, `save.ts` (auto-serializes plain JSON) | Register in `docs/ssot/ssot_console.json` & regenerate `SSOT_CONSOLE.md`. |
| **`EquipmentSlotInstance.lockedByOverlayId` + `equipment_slots.ts`** | `syncActorIncarnumState` (`incarnum.ts`) locks matching physical slot (`arms`, `heart`, `brow`, `hands`, `feet`, `shoulders`, `throat`, `waist`, `crown`, `soul`) when `locksEquipmentSlot: true`; skips lock when `totem` (`locksEquipmentSlot: false`) or `split_chakra` rule override is active | `processEquipItemIntent` rejects equipping into locked slots; `dnd35e_equipped_item_dag.ts` skips `slot.lockedByOverlayId !== undefined` slots when collecting item DAG contributions | Wild Shape `suppressed` melding remains independent; `197.2` PaperDoll displays locked state cleanly. |
| **`DnD35SoulmeldDefinitionSchema` + `DnD35ClassMeldshaperProfileSchema` + `DnD35SystemContent.soulmelds`** | Loaded via `system_content_files.ts` (`totemist.json`, `shape_soulmeld.json`, `soulmelds/*.json`); `DnD35FeatRepeatableSchema.targetCategory` adds `'soulmeld'` | `dnd35e_validator.ts` validates `meldshaperProfile` matrices and `soulmelds` cross-references; `dnd35e_dag_adapter.ts` collects soulmeld modifiers/tags/ruleOverrides & `buildActorNaturalWeaponLimbs` includes chakra-granted natural weapons; `dnd35e_turn_budget.ts` enforces Swift cost on `reallocate_points:` and Standard/Move cost on `soulmeld:` activations | Add `incarnum_system.types.ts` & `incarnum.ts` to `docs/ssot/ssot_dnd35e.json` & regenerate `SSOT_DND35E.md`; new `tests/phase51_phaseE1_incarnum.test.ts`. |
| **Swift-Action Reallocation & *Blink Shirt* Teleport (`dnd35e_ruleset.ts`, `dnd35e_turn_budget.ts`)** | `UseAbility` (`reallocate_points:<poolId>`, `soulmeld:<meldId>:<abilityId>`) & `FireAimed` (`verb: 'soulmeld_teleport'`) | Reuses `consumeActionCostFromBudget` (`action_economy.ts`) and `displaceEntityStep({ mode: 'teleport' })` (`movement_displacement.ts`) + `evaluateCover` line-of-effect; *Blink Shirt* clears remaining round actions (`endsTurnAfterUse: true` per *Dimension Door* RAW) | Prepares clean dispatch targets for `197.2` Quickcast & Sheet controls. |

---

## 3. Declarative Purity & Anti-Hardcoding Audit Table (Rule #21)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| *Incarnate Avatar* alignment-gated Essentia AC/Atk/Dmg | `if (meldId === 'incarnate_avatar' && alignment === 'LG') ...` | `shapedBundle.modifiers[]` with `valueFormula: { kind: 'allocated_points', poolId: 'essentia', receptacleId: 'incarnate_avatar', multiplier: 1 }` and `condition: { selfTagsAll: ['alignment:good'] }` | **Yes** — any custom alignment-gated soulmeld works purely in JSON. |
| *Girallon Arms* Totem bind adding +2 Claws + Essentia enhancement | `if (boundMeld === 'girallon_arms') addClaws(2)` | `boundEffectsByChakra.totem.grantedNaturalWeapons: [NaturalWeaponDescriptor]` + `modifiers` with `valueFormula: { kind: 'allocated_points' }` targeting `strike_attack` / `strike_damage` conditioned on `effectTagsAny: ['weapon:girallon_claw']` | **Yes** — *Unicorn Horn* Gore and any custom Totem/Chakra natural weapon use the exact same field. |
| *Blink Shirt* Standard teleport upgrading to Move action when Totem-bound | `if (meldId === 'blink_shirt' && boundToTotem) cost = 'move'` | `activatedAbilities[].teleportProfile: { baseRangeFt: 10, rangeFtPerPoint: 10, endsTurnAfterUse: true }` with `actionCost: 'standard'` on shaped ability and `boundEffectsByChakra.totem.activatedAbilityActionCostOverride: 'move'` | **Yes** — any custom teleporting soulmeld or bind upgrade works in JSON. |
| *Totem* chakra not blocking physical gear slots | `if (chakra === 'totem') skipLock()` hardcoded inside equip system | Declarative `CHAKRA_SLOT_DEFINITIONS` registry where each chakra defines `equipmentSlotType: EquipmentSlot \| null` (`totem` has `equipmentSlotType: null`, `locksEquipmentSlot: false`) | **Yes**. |
| *Shape Soulmeld* feat granting +1 soulmeld from any class list | `if (featId === 'shape_soulmeld') ...` | Declarative `feat.grantsSoulmeldSelection: { allowAnyClassList: true, bonusShapedSlot: true }` + `repeatable: { mode: 'targeted', targetCategory: 'soulmeld' }` | **Yes**. |

---

## 4. Step-by-Step Implementation & Exact Code Snippets

### Step 1: Tier 1 `PointAllocationComponent`, `point_allocation.system.ts` & `EquipmentSlotInstance.lockedByOverlayId` (`SPOC #1` & `SPOC #2`)

#### 1.1 `src/types/components/actor_components.types.ts` & `src/types/components.types.ts`

```ts
// src/types/components/actor_components.types.ts
/** Serializable state for one mutable integer point allocation pool (e.g., Essentia). */
export interface PointAllocationPoolState {
  readonly poolId: string;
  readonly totalPoints: number;
  readonly allocations: Readonly<Record<string, number>>;
  readonly capacityByReceptacle: Readonly<Record<string, number>>;
  readonly defaultCapacity: number;
  readonly reallocatedThisRound?: boolean | undefined;
}

/** Component tracking ruleset-agnostic mutable integer point pools assigned across receptacles. */
export interface PointAllocationComponent {
  readonly type: ComponentType.PointAllocation;
  readonly pools: Readonly<Record<string, PointAllocationPoolState>>;
}
```

Add `PointAllocation = 'PointAllocation'` to `ComponentType` enum and `PointAllocationComponent` to the `Component` union in `src/types/components.types.ts`.

#### 1.2 `src/systems/point_allocation.system.ts`

```ts
import { addComponent, getComponent, removeComponent } from '../core/ecs.ts';
import {
  ComponentType,
  type PointAllocationComponent,
  type PointAllocationPoolState
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';

export interface ReallocatePointsResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly reason?: string | undefined;
}

/** Reads the currently allocated points for `receptacleId` inside `poolId` (returns `0` if absent). */
export function getAllocatedPoints(
  comp: PointAllocationComponent | undefined,
  poolId: string,
  receptacleId: string
): number {
  return Math.max(0, comp?.pools[poolId]?.allocations[receptacleId] ?? 0);
}

/** Synchronizes a pool's `totalPoints` and per-receptacle capacities, clamping any overflow deterministically. */
export function syncPointAllocationPool(
  state: GameState,
  entityId: EntityId,
  config: {
    readonly poolId: string;
    readonly totalPoints: number;
    readonly defaultCapacity: number;
    readonly capacityByReceptacle: Readonly<Record<string, number>>;
    readonly validReceptacleIds: ReadonlyArray<string>;
  }
): GameState {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;
  const prevPool = existing?.pools[config.poolId];
  const validSet = new Set(config.validReceptacleIds);
  let remainingBudget = Math.max(0, config.totalPoints);
  const clampedAllocations: Record<string, number> = {};

  for (const rId of config.validReceptacleIds) {
    if (!validSet.has(rId)) continue;
    const prevVal = Math.max(0, prevPool?.allocations[rId] ?? 0);
    const cap = Math.max(0, config.capacityByReceptacle[rId] ?? config.defaultCapacity);
    const nextVal = Math.min(prevVal, cap, remainingBudget);
    if (nextVal > 0) {
      clampedAllocations[rId] = nextVal;
      remainingBudget -= nextVal;
    }
  }

  const nextPool: PointAllocationPoolState = {
    poolId: config.poolId,
    totalPoints: Math.max(0, config.totalPoints),
    allocations: clampedAllocations,
    capacityByReceptacle: { ...config.capacityByReceptacle },
    defaultCapacity: Math.max(0, config.defaultCapacity),
    ...(prevPool?.reallocatedThisRound === true ? { reallocatedThisRound: true } : {})
  };

  return addComponent(state, entityId, {
    type: ComponentType.PointAllocation,
    pools: { ...(existing?.pools ?? {}), [config.poolId]: nextPool }
  });
}

/** Validates and applies a new point allocation map across receptacles within pool & capacity bounds. */
export function reallocatePoolPoints(
  state: GameState,
  entityId: EntityId,
  poolId: string,
  requestedAllocations: Readonly<Record<string, number>>
): ReallocatePointsResult {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;
  const pool = existing?.pools[poolId];
  if (!pool) {
    return { state, success: false, reason: `No point allocation pool "${poolId}" on actor.` };
  }

  let totalRequested = 0;
  const normalized: Record<string, number> = {};
  for (const [receptacleId, rawAmount] of Object.entries(requestedAllocations)) {
    const amount = Math.floor(rawAmount);
    if (amount < 0) {
      return { state, success: false, reason: `Negative allocation for "${receptacleId}" is not allowed.` };
    }
    const cap = pool.capacityByReceptacle[receptacleId] ?? pool.defaultCapacity;
    if (amount > cap) {
      return {
        state,
        success: false,
        reason: `Allocation ${amount} for "${receptacleId}" exceeds receptacle capacity ${cap}.`
      };
    }
    totalRequested += amount;
    if (amount > 0) normalized[receptacleId] = amount;
  }

  if (totalRequested > pool.totalPoints) {
    return {
      state,
      success: false,
      reason: `Requested ${totalRequested} points exceeds pool total ${pool.totalPoints}.`
    };
  }

  const nextState = addComponent(state, entityId, {
    type: ComponentType.PointAllocation,
    pools: {
      ...existing.pools,
      [poolId]: { ...pool, allocations: normalized, reallocatedThisRound: true }
    }
  });
  return { state: nextState, success: true };
}

/** Clears per-round `reallocatedThisRound` flags on turn start. */
export function resetPointAllocationTurnFlags(state: GameState, entityId: EntityId): GameState {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;
  if (!existing) return state;
  let changed = false;
  const nextPools: Record<string, PointAllocationPoolState> = {};
  for (const [k, pool] of Object.entries(existing.pools)) {
    if (pool.reallocatedThisRound === true) {
      changed = true;
      const { reallocatedThisRound: _cleared, ...rest } = pool;
      nextPools[k] = rest;
    } else {
      nextPools[k] = pool;
    }
  }
  return changed ? addComponent(state, entityId, { type: ComponentType.PointAllocation, pools: nextPools }) : state;
}

/** Removes a named point allocation pool (and strips the component when empty). */
export function removePointAllocationPool(state: GameState, entityId: EntityId, poolId: string): GameState {
  const existing = getComponent(state, entityId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;
  if (!existing || !existing.pools[poolId]) return state;
  const { [poolId]: _removed, ...rest } = existing.pools;
  if (Object.keys(rest).length === 0) return removeComponent(state, entityId, ComponentType.PointAllocation);
  return addComponent(state, entityId, { type: ComponentType.PointAllocation, pools: rest });
}
```

#### 1.3 `src/types/components/item_components.types.ts` & `src/systems/inventory/equipment_slots.ts`

```ts
// src/types/components/item_components.types.ts
export interface EquipmentSlotInstance {
  readonly id: string;
  readonly slotType: EquipmentSlot;
  readonly equippedItem: EntityId | null;
  readonly limbGroupId?: string | undefined;
  readonly occupiedBySlotId?: string | undefined;
  readonly suppressed?: boolean | undefined;
  /** Non-null when an overlay (e.g., Chakra Bind) occupies/locks this physical equipment slot. */
  readonly lockedByOverlayId?: string | undefined;
}
```

In `src/systems/inventory/equipment_slots.ts`:
- Add `isEquipmentSlotBlocked(slot: EquipmentSlotInstance): boolean` (`slot.suppressed === true || slot.lockedByOverlayId !== undefined`).
- Update `findMatchingSlotsForRequestedType` (line 105) to filter `!isEquipmentSlotBlocked(s)` and, if all matching slots for `slotType` are locked by an overlay, emit a clear message (`Cannot equip ${itemName}: ${slotType} slot is locked by an active overlay.`).
- Export `syncEquipmentSlotOverlayLocks(state, entityId, overlayPrefix, desiredLocksBySlotType)` so `incarnum.ts` cleanly locks/unlocks physical slots without mutating `equippedItem` or disturbing Wild Shape `suppressed` flags.
- Update `src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts` (line 111) to skip `slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined`.

---

### Step 2: Extend `DnD35ModifierValueFormulaSchema` & `dynamic_formulas.ts` (`SPOC #3`)

In `src/rulesets/dnd35e/types/system/effect_system.types.ts` (lines 48–75) and `src/rulesets/dnd35e/types/stats.types.ts`, add:

```ts
  z.object({
    kind: z.literal('allocated_points'),
    poolId: z.string(),
    receptacleId: z.string(),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0)
  })
```

In `src/rulesets/dnd35e/modifiers/dynamic_formulas.ts`:
- Extend `DynamicFormulaRuntimeContext` with `readonly pointAllocations?: PointAllocationComponent | undefined;`.
- Handle `case 'allocated_points':` using `getAllocatedPoints(runtimeContext?.pointAllocations, f.poolId, f.receptacleId) * (f.multiplier ?? 1) + (f.flatOffset ?? 0)`.
- In `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`:
  - Add `readonly pointAllocationRef: PointAllocationComponent | undefined;` to `CachedEntityDAGEntry` and its equality check so DAG caches invalidate immediately on Swift Essentia reinvestment!
  - Pass `pointAllocations` into `resolveDynamicModifierValues(...)`.

---

### Step 3: Tier 2 Incarnum Schemas & Engine (`src/rulesets/dnd35e/types/system/incarnum_system.types.ts`, `src/rulesets/dnd35e/magic/incarnum.ts`) (`SPOC #4`)

#### 3.1 `src/rulesets/dnd35e/types/system/incarnum_system.types.ts`

```ts
export const DnD35ChakraIdSchema = z.enum([
  'crown',
  'feet',
  'hands',
  'arms',
  'brow',
  'shoulders',
  'throat',
  'waist',
  'heart',
  'soul',
  'totem'
]);
export type DnD35ChakraId = z.infer<typeof DnD35ChakraIdSchema>;

export const DnD35SoulmeldTeleportProfileSchema = z.object({
  baseRangeFt: z.number().int().positive(),
  rangeFtPerPoint: z.number().int().nonnegative().default(0),
  endsTurnAfterUse: z.boolean().default(true),
  requiresLineOfEffect: z.boolean().default(true)
});

export const DnD35SoulmeldChakraBindEffectSchema = z.object({
  description: z.string().default(''),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  grantedNaturalWeapons: z.array(NaturalWeaponDescriptorSchema).default([]),
  activatedAbilityActionCostOverride: z
    .enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none'])
    .optional(),
  activatedAbilities: z.array(DnD35ActivatedAbilityDescriptorSchema).default([])
});

export const DnD35SoulmeldDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  classLists: z.array(z.string()).min(1),
  chakras: z.array(DnD35ChakraIdSchema).min(1),
  alignmentDescriptors: z.array(z.enum(['good', 'evil', 'law', 'chaos'])).default([]),
  description: z.string(),
  shapedBundle: DnD35EffectBundleSchema.optional(),
  teleportAbility: z
    .object({
      abilityId: z.string(),
      name: z.string(),
      actionCost: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none']).default('standard'),
      teleportProfile: DnD35SoulmeldTeleportProfileSchema
    })
    .optional(),
  boundEffectsByChakra: z.record(DnD35ChakraIdSchema, DnD35SoulmeldChakraBindEffectSchema).default({})
});
export type DnD35SoulmeldDefinition = z.infer<typeof DnD35SoulmeldDefinitionSchema>;

/** Explicit level-by-level meldshaping progression matrix on `DnD35ClassDefinitionSchema`. */
export const DnD35ClassMeldshaperProfileSchema = z.object({
  meldshaperListId: z.string(),
  governingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('con'),
  soulmeldsByClassLevel: z.record(z.string(), z.number().int().nonnegative()),
  essentiaByClassLevel: z.record(z.string(), z.number().int().nonnegative()),
  chakraBindsByClassLevel: z.record(z.string(), z.number().int().nonnegative()),
  unlockedChakrasByClassLevel: z.record(z.string(), z.array(DnD35ChakraIdSchema)).default({}),
  bonusCapacityByChakraAtLevel: z
    .record(z.string(), z.record(DnD35ChakraIdSchema, z.number().int().nonnegative()))
    .default({})
});
```

Extend:
- `DnD35ClassDefinitionSchema` with `meldshaperProfile: DnD35ClassMeldshaperProfileSchema.optional()`.
- `DnD35FeatDefinitionSchema` with `grantsSoulmeldSelection: z.object({ allowAnyClassList: z.boolean().default(true), bonusShapedSlot: z.boolean().default(true) }).optional()`.
- `DnD35FeatRepeatableSchema.targetCategory` enum with `'soulmeld'`.
- `DnD35SystemContentSchema` with `soulmelds: z.record(z.string(), DnD35SoulmeldDefinitionSchema).default({})`.
- `DnD35EntityData` (`dnd35e.types.ts`) with:
  ```ts
  readonly shapedSoulmelds?: ReadonlyArray<string> | undefined;
  readonly boundSoulmelds?: Readonly<Record<string, string>> | undefined; // chakraId -> soulmeldId
  ```

#### 3.2 `src/rulesets/dnd35e/magic/incarnum.ts`

Canonical functions:
- `ESSENTIA_CAPACITY_BY_HD: Readonly<Record<number, number>>` — explicit HD-by-HD lookup (`1..5 -> 1`, `6..11 -> 2`, `12..17 -> 3`, `18..20 -> 4`), plus `computeEssentiaCapacityForHd(totalHd: number): number`.
- `CHAKRA_TO_EQUIPMENT_SLOT: Readonly<Record<DnD35ChakraId, EquipmentSlot | null>>` (`totem: null`, `arms: 'arms'`/`'wrists'` matching existing `EquipmentSlot` enum — verify exact `EquipmentSlot` enum values before writing!).
- `computeActorMeldshapingSummary(dndData, sysContent)` — computes `totalEssentia`, `maxShapedSoulmelds` (`min(classCap, max(0, conScore - 10)) + shapeSoulmeldFeatBonus`), `maxChakraBinds`, `unlockedChakras`, `bonusCapacityByChakra`, `extraSoulmeldsFromFeats` (strictly reading `featDef.grantsSoulmeldSelection` — zero Rule #21 feat-ID checks!).
- `shapeActorSoulmeld(state, entityId, soulmeldId)` & `unshapeActorSoulmeld(state, entityId, soulmeldId)` — validates class list or `grantsSoulmeldSelection` eligibility and max shaped cap, updates `dndData.shapedSoulmelds`, and calls `syncActorIncarnumState`.
- `bindActorSoulmeldToChakra(state, entityId, soulmeldId, chakraId)` & `unbindActorChakra(state, entityId, chakraId)` — validates `unlockedChakras`, `maxChakraBinds`, `meld.chakras.includes(chakraId)`, updates `dndData.boundSoulmelds`, and calls `syncActorIncarnumState`.
- `syncActorIncarnumState(state, entityId)` — syncs `PointAllocationComponent` (`poolId: 'essentia'`) with `capacityByReceptacle` (adding `bonusCapacityByChakra[chakra]` for bound melds, e.g. `+1` on Totem bind!), syncs `EquipmentSlotInstance.lockedByOverlayId` (skipped for `totem` or when `split_chakra` override active), and stays pure/idempotent across creation, level-up, rest, and permanent level drain.
- `collectActorIncarnumDAGContributions(dndData, pointAllocComp, sysContent, activeSelfTags)` — returns `{ modifiers, grantedTags, ruleOverrides, grantedNaturalWeapons }` for `dnd35e_dag_adapter.ts` and `buildActorNaturalWeaponLimbs` (so *Girallon Arms* +2 Claws and *Unicorn Horn* Gore enter the normal Stage 4 attack routine automatically!).
- `reallocateActorEssentia(state, entityId, allocations)` — consumes 1 Swift Action via `consumeActionCostFromBudget(budget, 'swift')` (SPOC #5) and delegates to `reallocatePoolPoints(state, entityId, 'essentia', allocations)` (SPOC #1).
- `initiateSoulmeldTeleportTargeting` & `executeSoulmeldTeleport(state, entityId, meldId, targetX, targetY)` — computes range `baseRangeFt + essentia * rangeFtPerPoint`, resolves action cost (`boundEffectsByChakra[boundChakra]?.activatedAbilityActionCostOverride ?? teleportAbility.actionCost`), validates LoE (`evaluateCover`) & tile passability, executes `displaceEntityStep({ mode: 'teleport', provokesAoO: false })`, consumes action cost via `consumeActionCostFromBudget`, and if `endsTurnAfterUse` is true, ends remaining movement/standard actions cleanly!

---

### Step 4: Wire Into Ruleset Dispatch, Turn Budget, Lifecycle, DAG & Validator

- `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`: Inject `collectActorIncarnumDAGContributions` modifiers/tags/ruleOverrides + pass `grantedNaturalWeapons` into `buildActorNaturalWeaponLimbs` + pass `pointAllocations` into `resolveDynamicModifierValues` + track `pointAllocationRef` in `CachedEntityDAGEntry`.
- `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`: Call `resetPointAllocationTurnFlags(nextState, entityId)` on `onDnD35eActorTurnStart`.
- `src/rulesets/dnd35e/dnd35e_ruleset.ts` & `dnd35e_turn_budget.ts`: Support `UseAbility` prefixes `reallocate_points:essentia` (Swift) and `soulmeld:<meldId>` (teleport targeting -> `FireAimed` `verb: 'soulmeld_teleport'`).
- `src/rulesets/dnd35e/builder/builder_hydrator_creation.ts`, `builder_hydrator_levelup.ts`, `progression/ledger_level_drain.ts`, `magic/rest_recovery.ts`: Call `syncActorIncarnumState`.
- `src/rulesets/dnd35e/system_content_files.ts`, `system_content_feat_ids.ts`, `dnd35e_validator.ts`: Register `totemist`, `shape_soulmeld`, and `soulmelds/*` JSONs and validate schema/matrix integrity.

---

### Step 5: Tier 3 Incarnum JSON Definitions

1. **`public/data/rulesets/dnd35e/classes/totemist.json`:** Complete L1–20 HD-by-HD progression matrix (`d8`, 3/4 BAB, Good Fort & Ref, Poor Will, `4 + INT` skills, `grantsLiteracy: false`, *Wild Empathy*, L2 *Totem Chakra Bind (+1 capacity)*, L5 Crown/Feet/Hands, L9 Arms/Brow/Shoulders, L14 Throat/Waist, L17 Heart; L1–20 `soulmeldsByClassLevel`, `essentiaByClassLevel`, `chakraBindsByClassLevel`).
2. **`public/data/rulesets/dnd35e/feats/shape_soulmeld.json`:** General/Incarnum feat, Prereq `CON 13`, `repeatable: { mode: 'targeted', targetCategory: 'soulmeld' }`, `grantsSoulmeldSelection: { allowAnyClassList: true, bonusShapedSlot: true }`.
3. **`public/data/rulesets/dnd35e/soulmelds/girallon_arms.json`:** Totemist (`arms`, `totem`); Shaped: `+2` competence Climb & Grapple + `+2` per Essentia; Totem bind: injects 2 Claw natural attacks (`id: 'girallon_claw'`, `1d4` Medium -> scales to `1d6` Large automatically via `scaleWeaponDamageDice`!) + `+1` enhancement on attack & damage per Essentia invested (`effectTagsAny: ['weapon:girallon_claw']`).
4. **`public/data/rulesets/dnd35e/soulmelds/incarnate_avatar.json`:** Incarnate (`soul`); alignment-gated Essentia scaling via `valueFormula: { kind: 'allocated_points', poolId: 'essentia', receptacleId: 'incarnate_avatar' }`:
   - `alignment:good` -> `+1` insight AC per Essentia (`2 Essentia` -> `+2 insight AC`)
   - `alignment:law` -> `+1` insight melee attack per Essentia
   - `alignment:evil` -> `+2` insight melee damage per Essentia
   - `alignment:chaos` -> `+1` insight ranged attack per Essentia
   - Soul bind -> immunity to critical hits & sneak attack.
5. **`public/data/rulesets/dnd35e/soulmelds/blink_shirt.json`:** Totemist (`heart`, `totem`); Shaped: at-will Standard Action teleport (`10 + 10 * essentia` ft, `endsTurnAfterUse: true`); Totem bind: `activatedAbilityActionCostOverride: 'move'`.
6. **`public/data/rulesets/dnd35e/soulmelds/unicorn_horn.json`:** Totemist (`brow`, `totem`); Shaped: `+2` competence Move Silently & Wild Empathy + `+2` per Essentia; Brow bind: `trait:detect_evil`; Totem bind: injects natural Gore (`1d6` Medium, `+1` enhancement atk/dmg per Essentia, extra damage vs evil/undead).

---

### Step 6: Authentic Live-Pipeline Verification (`tests/phase51_phaseE1_incarnum.test.ts`) & `./verify.sh`

1. **Test 1 (Totemist 2 Live Progression & Essentia Capacity):** Build legal Human via `applyCharacterCreationToPlayer` (Totemist 1, `CON 16`) + level up to Totemist 2 via `applyLevelUpToActor` taking `shape_soulmeld:incarnate_avatar`; verify `maxShapedSoulmelds = 4` (3 class + 1 feat), `essentia = 2`, `totem` chakra unlocked (`+1` capacity on Totem-bound meld), and Essentia Capacity scales by Total HD (`1–5: 1`, `6–11: 2`, `12–17: 3`, `18–20: 4`).
2. **Test 2 (Swift-Action Reinvestment & Live DAG Invalidation):** Shape *Incarnate Avatar* (LG/NG actor) + *Girallon Arms* (bound to `totem`); allocate `2` Essentia to *Incarnate Avatar* (at 6+ HD) via Swift action -> verify `+2 insight AC` immediately in `evaluateDnD35eEntityDAG`, Swift action consumed, and reallocating `1` to *Girallon Arms* immediately shifts `+2` Climb/Grapple & `+1` enhancement on `girallon_claw` attacks!
3. **Test 3 (Physical Slot Lock vs. Non-Locking Totem Bind):** Bind *Girallon Arms* to `totem` -> verify physical hand/wrist/arms slots remain unlocked & equippable AND 2 extra Claw attacks appear in `attackRoutine.strikes`. Bind a soulmeld to a physical chakra (`arms` at Totemist 9) -> verify `EquipmentSlotInstance.lockedByOverlayId` blocks equipping mundane gear in that slot and unbinding restores it cleanly.
4. **Test 4 (*Blink Shirt* Teleport Action Economy & Totem Upgrade):** Activate shaped *Blink Shirt* (`0` Essentia -> `10 ft`, `1` Essentia -> `20 ft`) as Standard Action via live `UseAbility` -> `FireAimed` -> verify teleport displacement & turn-end lock; bind *Blink Shirt* to `totem` -> verify Move Action cost!
5. **Test 5 (Level Drain & Save Round-Trip):** Apply permanent level drain rolling Totemist 2 -> 1 -> verify Totem bind auto-unbinds, Essentia pool clamps cleanly, and `saveGameState` / `loadGameState` round-trips `PointAllocationComponent` & `lockedByOverlayId` losslessly.
6. **SSOT & 8-Stage Verification:** Update `docs/ssot/ssot_console.json` & `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts`, and execute `./verify.sh` (all 8 stages green with 0 errors).
