# Milestone 254a — Tier 1 Status Lifecycle, Consumable/Activation SPOC & Rule #22 Fixes (Phase 1 Research)

> **Milestone Spec:** `docs/MILESTONES.md` — **Phase 66: Behavioral Traits & Macro-Behavior Strategy Refactoring**, **Milestone 254a** (`Task 254a.1`: Status Stacking, Metadata Merge & Temporal Lifecycle; `Task 254a.2`: Unified Activation Budget, Consumable SPOC, `queueDamageInstance` & Trap Rule #22).
> **Parent Audit Reference:** `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md` (Bugs **`B1`**, **`B2`**, **`B3`**, **`B8`**, and the Tier 1 slice of **`B10`**).
> **Rules Governed:** `AGENTS.md` Rule #16 (Three-Tier Console Placement), Rule #21 (Behavioral Traits & Macro-Behavior Strategies), Rule #22 (`Validate → Execute → Commit`), and §8 (Downward Acyclic Dependencies).

---

## Phase 1 Research Checklist

- [x] **Console Generalization & Anti-Silo Trade-Off Check** (Section 1)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (Section 2)
- [x] **Three-Tier & Declarative Purity Check + "New Content Mod" Litmus Test** (Section 3)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (Section 4)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (Section 5)

---

## 1. Console Generalization & Anti-Silo Trade-Off Check

Every change in `M254a` stabilizes the Tier 1 Core Console kernel shared by both Classic and D&D 3.5e cartridges (and all downstream Phase 66/67 milestones).

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Status Apply/Refresh Metadata Merge & Stacking** (`src/systems/status/status_apply.ts`, `src/types/campaign/entity.ts`) | Single `extractStatusMetadataPatch` (compile-time exhaustive key map) + typed `Record<StatusStackingMode, StatusStackingStrategyFn>` + optional declarative `StatusEffectDefinition.stackingMode` | Fixes **`B1`** (8 silently dropped fields on refresh: `energyAbsorptionRemaining`, `declaredRollBonus`, `ageYearsDelta`, `ageStageOffset`, `breaksOnHostileAction`, `decoyPool`, `onMovementStepDamage`, `illusionMask`). Eliminates structural drift between create and refresh paths, and lets campaign authors declare `stackingMode` (`'refresh_max' \| 'replace' \| 'stack_instances' \| 'extend'`) directly in `status.json` without `.ts` edits. | Keep D&D 3.5e-specific affliction recovery rules (`consecutive_saves`, `magic_only`) in Tier 2 `afflictions/`. Preserve backward-compatible `metadata.replaceExisting` and `metadata.allowMultipleInstances` precedence so all 60+ existing call sites remain intact without mass churn. | **Generalize in Tier 1** |
| **Status Temporal Step & Expiry/Suspension SPOCs** (`status_tick.ts`, `healing.system.ts`, `rest.system.ts`, `reproduction.system.ts`, `trigger/systemic.ts`) | Unified `evaluateStatusTemporalStep` helper inside `status_tick.ts` (shared by `step = 1` and `step = k` bulk jumps); route all removals through `removeStatusEffect` and all def/suspension reads through `resolveStatusDefForEffect` + `isStatusEffectSuspended` | Eliminates duplicated countdown/progression/secondary-stage logic across single-turn and bulk tick paths, fixes bulk-path secondary-stage provenance loss, fixes **`B10`** (Tier 1) across `healing.system.ts`, `rest.system.ts`, and newly discovered `reproduction.system.ts:175`, and guarantees `expiredHistory` + `onStatusEffectExpired` + gravity sync on `wakeSleepingActor` and `applyHealAndCureConsequence`. | Do **not** merge `syncActorAuraAnchoredStatuses` (`status_aura_anchor.ts`) into `status_tick.ts`—movement-step immediate aura sync is a distinct event trigger, though it can share the same anchor-countdown transition logic if helpful. Do **not** break $O(k)$ bulk jump performance during 4,800-turn rests. | **Generalize in Tier 1** |
| **Activation Budget Rule #22 Split** (`src/systems/effects/activation_budget.ts`, `src/systems/effects.system.ts`) | Split `consumeItemActivationBudget` / `consumeActorAbilityActivationBudget` into pure read-only `validate*ActivationBudget` + explicit `commit*ActivationBudget` (keeping `consume*` as thin compatibility wrappers) | Fixes **`B3`** (`processUseAbilityIntent` burning actor ability budgets when `activeRuleset.resolveUseAbility` fails or blocks). Gives every Console and Cartridge caller a canonical Rule #22 Validate → Execute → Commit primitive for calendar-driven budgets (`turn` / `day` / `week` / `custom_turns`). | Keep D&D 3.5e spell-slot/pool/action-economy validation in Tier 2 (`M254b`). Do **not** auto-mutate `ItemComponent` or `ActorComponent` inside `validate*` (pure read-only inspection only). | **Generalize in Tier 1** |
| **Consumable Activation & Charge Deduction SPOCs** (`effects.system.ts`, `apply.system.ts`, `trigger/player.ts`, `reaction.system.ts`, `light_emitter.system.ts`, `durability.system.ts`, `disguise.system.ts`, `religion.system.ts`, `social_action_executor.ts`, `zap.system.ts`) | `activateConsumableItem` (in `src/systems/effects/consumable_activation.ts` or `effects.system.ts`) + `consumeItemChargeOrRemove` (in `src/systems/inventory/item_charges.ts` or `inventory.system.ts`) with `onDepleted: 'destroy' \| 'keep_at_zero'` | Fixes **`B8`** (dropped `onItemConsumed` in `processUseItemIntent` & `trigger/player.ts`; missing `activationBudget` and `activationContext` in `trigger/player.ts`; multi-charge oil flask deletion in `light_emitter.system.ts:649–650`). Consolidates **4** consumable flows and **9** charge-deduction copies across Tier 1. | Keep `projectile.system.ts:261–289` ground-drop relocation outside `consumeItemChargeOrRemove` (throwing a 1-charge spear moves it to the floor with `PositionComponent`, it does not destroy or keep it in inventory; only its stacked `destroyOnImpact` decrement branch is charge-like). Keep D&D 3.5e UMD / scroll-mishap / wand-CL rules in Tier 2 `item_activation.ts`. | **Generalize in Tier 1 (with explicit boundary for throwables)** |
| **Damage Queueing SPOC** (`src/systems/combat/damage_queue.ts`) | Acyclic leaf helpers `queueDamageInstance(state, targetId, instance)` and `queueDamageInstances(state, targetId, instances)` | Eliminates **17** copy-pasted `getComponent(Damage) → spread/create → addComponent(Damage)` blocks across **13** Tier 1 files (`src/systems/` + `src/map/structural_support.ts`), and provides a zero-cycle primitive ready for **22+** Tier 2 Cartridge sites in `M254b`/`M254c`. | Must live in an acyclic leaf module (`src/systems/combat/damage_queue.ts`), **NOT** in `src/systems/damage.system.ts`, because `damage.system.ts` imports `status-effect.system.ts` (`status_tick.ts`), which queues damage (see Section 5, Q1). Do **not** pull Tier 2 cartridge call-site migrations into `M254a` scope (`M254b`/`M254c` will adopt them cleanly). | **Generalize in Tier 1 (leaf module)** |
| **Trap `captureProfile` Rule #22 Ordering** (`src/systems/trigger/systemic.ts`) | Reorder `processTraps` to validate `captureProfile` tag filters (`allowedTargetTagsAny` / `excludedTargetTagsAny`) **before** disarming/revealing/emitting `TrapTriggered` | Fixes **`B2`** directly at the canonical trap trigger SPOC: non-matching actors no longer permanently disarm, reveal, or increment `triggerCount` on capture snares. | No new abstraction layer needed—pure Validate → Execute → Commit reordering inside `processTraps`. | **Fix in-place (Rule #22)** |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

Full grep audit across `src/` surfaced **every** fragmented site—including **4 additional Tier 1 bypasses** (`reproduction.system.ts:175`, `disguise.system.ts:126`, `religion.system.ts:753`, `social_action_executor.ts:1108`) and **5 additional Tier 1 `DamageComponent` sites** (`map/structural_support.ts:298, 324`, second sites in `status_tick.ts`, `spatial_effects.ts`, `field.system.ts`) beyond the M253 audit headline count.

### 2.1 Status Lifecycle, Definitions, Suspension & Removal

| Fragmented Operation | Canonical SPOC Owner | Audited Fragmented / Drifted Sites (Exact File, Line & Symbol) | Defect / Drift Found |
| --- | --- | --- | --- |
| **Status creation vs. refresh metadata spread** | `src/systems/status/status_apply.ts` (`applyStatusEffect`) | `status_apply.ts:128–203` (create: 45+ fields) vs `status_apply.ts:226–293` (refresh `else`: 37+ fields) | **`B1` (High):** Refresh silently drops **8** fields (`energyAbsorptionRemaining`, `declaredRollBonus`, `ageYearsDelta`, `ageStageOffset`, `breaksOnHostileAction`, `decoyPool`, `onMovementStepDamage`, `illusionMask`). |
| **Status temporal countdown / expiry** | `src/systems/status/status_tick.ts` (`advanceActorStatusEffectsByTurns`) | `status_tick.ts:152–387` (`tickActorStatusEffectsSingleTurn`) vs `status_tick.ts:435–527` (bulk fast path) | Duplicated progression countdown, secondary-stage evaluation, expiry messaging, `expiredHistory`, `notifyExpiredStatusEffects`, and `DamageComponent` write; bulk path silently drops `sourceEntityId`, `interaction`, and affliction log message when `secondaryTriggerAfterTurns` resolves during a bulk jump. |
| **Status removal** | `src/systems/status/status_mutation_helpers.ts` (`removeStatusEffect`) | 1. `src/systems/rest.system.ts:720–726` (`wakeSleepingActor`)<br>2. `src/systems/trigger/systemic.ts:208–220` (`applyHealAndCureConsequence`) | Both directly filter `activeEffects` and call `addComponent`, bypassing `expiredHistory`, `ruleset.onStatusEffectExpired` (modifier/sourcePath revocation!), and `resolveGravityForEntity`. |
| **Status definition lookup & suspension respect** | `resolveStatusDefForEffect` (`status_mutation_helpers.ts:59`) + `collectSuspendedStatusSets` / `isStatusEffectSuspended` (`status_condition_semantics.ts:267, 286`) | 1. `src/systems/healing.system.ts:113–134` (`resolveActorVitalityProfile`)<br>2. `src/systems/rest.system.ts:262–280` (`evaluateRestSafety`)<br>3. **`src/systems/lifecycle/reproduction.system.ts:172–182`** (`resolveEffectiveFertility` — *newly discovered*) | All 3 do `state.campaign.status[active.effectId]` (broken for stacked `effectId#2` instances with `baseStatusId`) and ignore `isStatusEffectSuspended` (**`B10`** Tier 1). |

*(Note: `status_condition_semantics.ts:395, 478` already reads `eff.baseStatusId ?? eff.effectId` and checks `isStatusEffectSuspended`, and can optionally reuse `resolveStatusDefForEffect` or stay cycle-free since `status_mutation_helpers.ts` imports `status_condition_semantics.ts`.)*

### 2.2 Consumable Activation, Activation Budgets & Item Charge Deduction

| Fragmented Operation | Canonical SPOC Owner | Audited Fragmented / Drifted Sites (Exact File, Line & Symbol) | Defect / Drift Found |
| --- | --- | --- | --- |
| **Calendar activation budget check + commit** | `src/systems/effects/activation_budget.ts` (`validate*` / `commit*`) | 1. `src/systems/effects.system.ts:257–268` (`processUseItemIntent`)<br>2. `src/systems/effects.system.ts:329–349` (`processUseAbilityIntent`)<br>3. `src/systems/apply.system.ts:929–945` (`processApplyIntent`)<br>4. `src/systems/trigger/player.ts:80–159` (*missing completely!*) | **`B3` (High):** `processUseAbilityIntent` mutates `abilityActivationBudgets` **before** calling fallible `activeRuleset.resolveUseAbility`, burning budget on failed casts. `trigger/player.ts` skips `activationBudget` entirely. |
| **Consumable item activation flow** | New Tier 1 SPOC `activateConsumableItem` | 1. `src/systems/effects.system.ts:227–316` (`processUseItemIntent`)<br>2. `src/systems/apply.system.ts:917–1010` (`apply`/`drink`/`eat` consumable)<br>3. `src/systems/trigger/player.ts:80–159` (`apply_item_effect` + `consume_item` invoked by `reactions.json:use_consumable` across all 5 campaigns!)<br>4. `src/systems/apply.system.ts:1014–1065` (`eat` organic scavenge — shares charge deduction & `onItemConsumed`, distinct nourishment payload) | **`B8` (Med):** `processUseItemIntent` drops `onItemConsumed` (tainted food/potions skip `onDnD35eItemConsumed`!); `trigger/player.ts` drops `activationBudget`, `activationContext`, `onItemConsumed`, and `def.consumable.charges`, and destroys budgeted items! |
| **Item charge decrement / inventory removal** | New Tier 1 SPOC `consumeItemChargeOrRemove` | 1. `src/systems/effects.system.ts:295–309` (`processUseItemIntent`)<br>2. `src/systems/apply.system.ts:977–995` (consumable apply)<br>3. `src/systems/apply.system.ts:1039–1054` (organic scavenge eat)<br>4. `src/systems/trigger/player.ts:138–153` (`consume_item`)<br>5. `src/systems/light_emitter.system.ts:643–650` (`refuelLightEmitter`)<br>6. `src/systems/durability.system.ts:578–593` (`spikeDoorWithIronSpike`)<br>7. `src/systems/zap.system.ts:203–205` (`processWandZap` — `onDepleted: 'keep_at_zero'`)<br>8. **`src/systems/disguise.system.ts:125–142`** (`applyDisguiseWithTool` — *newly discovered*)<br>9. **`src/systems/religion.system.ts:753–771`** (`consumeOneOfferedItemFromInventory` — *newly discovered*)<br>10. **`src/systems/social/social_action_executor.ts:1108–1126`** (`consumeOneGiftItemFromInventory` — *newly discovered*) | **`B8` (Med):** `light_emitter.system.ts:643–650` unconditionally deletes multi-charge oil flasks (`removeEntity`) instead of decrementing `charges`. Nine other sites hand-roll the same inventory filter + `removeEntity` / `charges - 1` boilerplate. *(Boundary: `projectile.system.ts:261–289` relocates 1-charge throwables to the map floor and is kept separate.)* |

### 2.3 `DamageComponent` Queue Appends (Tier 1 Complete Audit)

Grep confirmed **17** Tier 1 queue-append sites across **13 files** (all pure append-or-create operations with zero custom logic):

1. `src/systems/effects.system.ts:113–127` (`applyItemEffect` case `'damage'`)
2. `src/systems/effects/spatial_effects.ts:121–137` (`resolveDamageNearestEffect`)
3. `src/systems/effects/spatial_effects.ts:173–190` (`resolveDamageAreaEffect`)
4. `src/systems/status/status_tick.ts:333–362` (`tickActorStatusEffectsSingleTurn`)
5. `src/systems/status/status_tick.ts:500–509` (`advanceActorStatusEffectsByTurns` bulk path — merges into unified step)
6. `src/systems/healing.system.ts:343–348` (`processBleedTick` — multi-instance array → `queueDamageInstances`)
7. `src/systems/trigger/systemic.ts:306–324` (`systemicConsequences.damage`)
8. `src/systems/trigger/systemic_entity.ts:208–222` (`systemicEntityConsequences.damage_area`)
9. `src/systems/projectile.system.ts:205–218` (`processThrowIntent` base damage)
10. `src/systems/physics/fluid_physics.ts:294–299` (magma contact damage)
11. `src/systems/gravity.system.ts:216–224` (`resolveGravityForEntity` Console fallback fall damage)
12. `src/systems/breath.system.ts:195–204` (`tickActorBreath` drowning damage)
13. `src/systems/lifecycle.system.ts:182–201` (`runActorTurnEnd` delayed damage buffer drain)
14. `src/systems/field.system.ts:437–450` (conductive-water shock damage)
15. `src/systems/field.system.ts:622–636` (per-turn field hazard damage)
16. `src/map/structural_support.ts:298–306` (strained-ceiling partial cave-in damage)
17. `src/map/structural_support.ts:324–329` (collapsed-ceiling crush damage)

*(22+ additional sites exist in Tier 2 `src/rulesets/dnd35e/` & `src/rulesets/classic/`; they are outside `M254a` scope and will cleanly adopt the same leaf SPOC during `M254b`/`M254c`.)*

---

## 3. Three-Tier & Declarative Purity Check

### Tier Mapping
- **Tier 1 — Core Console (`src/systems/`, `src/types/campaign/entity.ts`):**
  - `StatusStackingMode` (`'refresh_max' | 'replace' | 'stack_instances' | 'extend'`) + `STATUS_STACKING_STRATEGIES` map + single compile-time-exhaustive metadata patch helper.
  - `evaluateStatusTemporalStep` + `removeStatusEffect` + `resolveStatusDefForEffect` + `isStatusEffectSuspended`.
  - `validateItemActivationBudget` / `commitItemActivationBudget` / `validateActorAbilityActivationBudget` / `commitActorAbilityActivationBudget`.
  - `activateConsumableItem` + `consumeItemChargeOrRemove` + `processReactions` exhausted-budget guard.
  - `queueDamageInstance` / `queueDamageInstances` (`src/systems/combat/damage_queue.ts`).
  - `processTraps` Rule #22 `captureProfile` ordering.
- **Tier 2 — Ruleset Cartridge (`src/rulesets/dnd35e/`, `src/rulesets/classic/`):**
  - **Zero ruleset-specific branching added to Tier 1.** All existing IoC boundaries remain untouched: `ruleset.onStatusEffectExpired`, `ruleset.resolveStatusSecondaryStage`, `ruleset.resolveStatusProgressionStage`, `ruleset.resolveItemEffect`, `ruleset.onItemConsumed`, `ruleset.resolveUseAbility`, `ruleset.resolveActorEffectiveTags`, `ruleset.onSpellTrapTriggered`.
- **Tier 3 — Campaign / System Content (`public/data/`):**
  - Optional additive `stackingMode?: 'refresh_max' | 'replace' | 'stack_instances' | 'extend'` on `StatusEffectDefinitionSchema` (`src/types/campaign/entity.ts`). All existing `status.json` files remain 100% valid with default `'refresh_max'`.

### "New Content Mod" Litmus Test
> *"If a campaign author adds a brand-new JSON entry with this same behavior tomorrow, would they have to edit a `.ts` file?"*

- **Custom stacking/extending/replacing status effect:** Author adds `"stackingMode": "extend"` or `"stackingMode": "stack_instances"` or `"stackingMode": "replace"` in `status.json` → **zero `.ts` edits required.**
- **Custom calendar-budgeted consumable or multi-charge fuel/tool item:** Author declares `activationBudget` and/or `charges` on the item JSON → works identically whether invoked via Inventory `UseItem`, Direct `Apply`/`Drink`/`Eat`, `reactions.json:use_consumable`, or `refuelLightEmitter` → **zero `.ts` edits required.**
- **Custom tainted consumable or capture snare:** Author attaches taint metadata or `captureProfile` tags in JSON → `onItemConsumed` fires across ALL consumable paths and non-matching actors never disarm/reveal the snare → **zero `.ts` edits required.**

---

## 4. Cascading Effects Map (`Upstream / Downstream / Lateral`)

| Planned Change | Upstream (Callers, Data Authors, Tests) | Downstream (Renderers, Validators, Serializers, Save Schemas) | Lateral (Sibling Campaigns, Docs, Architecture Gates) |
| --- | --- | --- | --- |
| **`StatusEffectDefinitionSchema.stackingMode` + `status_apply.ts` strategy map & metadata merge (`B1`)** | 60+ `applyStatusEffect` callers passing `replaceExisting` / `allowMultipleInstances` stay 100% compatible (explicit runtime metadata overrides `def.stackingMode`, which defaults to `'refresh_max'`). | `ActiveStatusEffect` JSON save shape is **unchanged** (zero migration needed); `StatusEffectDefinitionSchema` adds one optional field (`stackingMode`). Campaign validator (`run-validator.ts`) accepts existing JSON without changes. | All 5 campaigns' `status.json` remain valid; `[5d/8] lint:parity` unaffected (still 0 blocking / 0 stale / 72 allowlisted). Optionally showcase `stackingMode` in `default` campaign or live-pipeline test. |
| **Unified `evaluateStatusTemporalStep` (`status_tick.ts`)** | `processStatusEffectsTick`, `advanceActorStatusEffectsByTurns`, `world_time_skip.ts`, `rest.system.ts`. | Bulk-jump secondary-stage damage now preserves `sourceEntityId`, `interaction`, and affliction log message matching single-turn ticking. `StatusEffectsComponent` serialization unchanged. | RTwP and Turn-Based parity preserved; `advanceActorStatusEffectsByTurns` keeps its $O(k)$ bulk jump for multi-day rests/incubations. |
| **`wakeSleepingActor` & `applyHealAndCureConsequence` → `removeStatusEffect`** | `sound.system.ts:369`, `rest.system.ts:699`, `trigger/systemic.ts:340`, divine prayer interventions. | Removed statuses now record `'removed'`/`'cured'` in `expiredHistory`, invoke `ruleset.onStatusEffectExpired` (revoking any `sourcePath` modifiers!), and run `resolveGravityForEntity`. | Verify `tests/systems/pacing_and_core_events.test.ts` and `tests/world/rest_and_camp_watch.test.ts` (or equivalent sound/sleep tests) still pass with `expiredHistory` populated. |
| **`healing.system.ts`, `rest.system.ts`, `reproduction.system.ts` → `resolveStatusDefForEffect` + `isStatusEffectSuspended` (`B10`)** | Rest safety checks, vitality profile calculation, fertility/virility calculation. | Stacked statuses (`effectId#2` via `baseStatusId`) are now properly recognized for vitality, rest blocking, and fertility; suspended statuses (e.g., under `Delay Poison`) no longer erroneously block rest or alter vitality/fertility! | Check whether any rest/healing test applies a suspended damaging status expecting rest to block (none should—suspension means inactive). |
| **Rule #22 `validate*` / `commit*` activation budget split (`B3`)** | `processUseAbilityIntent`, `processUseItemIntent`, `apply.system.ts`, `reaction.system.ts`, `tests/items/m219_item_activation_and_links.test.ts`. | Failed `activeRuleset.resolveUseAbility` calls no longer mutate `ActorComponent.abilityActivationBudgets`. Existing `consumeItemActivationBudget` / `consumeActorAbilityActivationBudget` exports remain as thin wrappers for backward compatibility. | Verify `docs/SSOT_CONSOLE.md` updated for new `activation_budget.ts` exports. |
| **`activateConsumableItem` + `consumeItemChargeOrRemove` + `processReactions` guard (`B8`)** | `effects.system.ts`, `apply.system.ts`, `trigger/player.ts`, `reaction.system.ts`, `light_emitter.system.ts`, `durability.system.ts`, `disguise.system.ts`, `religion.system.ts`, `social_action_executor.ts`, `zap.system.ts`. | `processUseItemIntent` & `trigger/player.ts` now fire `onItemConsumed` (catching tainted consumables in D&D 3.5e); `trigger/player.ts` honors `activationBudget`, `activationContext`, and `def.consumable.charges`; `light_emitter` decrements multi-charge oil flasks instead of deleting them. | All 5 campaigns' `reactions.json` (`use_consumable`) continue working unmodified! Note: `religion.system.ts:1038–1046` & `social_action_executor.ts:1612` Rule #22 call-order fixes stay in `M254e`, while their identical charge-decrement helpers safely delegate to `consumeItemChargeOrRemove` now. |
| **`processTraps` `captureProfile` ordering (`B2`)** | `lifecycle.system.ts:275`, `tests/social/lifecycle_reproduction_taming.test.ts`, `tests/dnd35e/m250_items_enhancements_crafting_parity.test.ts`, `tests/systems/m219_track_e3_triggers_schemes_reactions_worldgen.test.ts`. | Non-matching actors leave `TrapComponent` armed, hidden (no `Renderable` added), with unchanged `triggerCount` / `cooldownUntilTurn`, and emit no `TrapTriggered` event. | Zero save-schema changes. |
| **`queueDamageInstance` / `queueDamageInstances` in `src/systems/combat/damage_queue.ts`** | 17 call sites across 13 Tier 1 files (`src/systems/` + `src/map/structural_support.ts`). | Identical `DamageComponent` ECS state; eliminates 17 boilerplate blocks and prevents future `DamageInstance` drop/overwrite bugs. | Strictly acyclic under `lint:arch` (`.dependency-cruiser.cjs`); update `docs/ssot/ssot_console.json` & regenerate `docs/SSOT_CONSOLE.md`. |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

### Q1. Where must `queueDamageInstance` live to avoid a circular dependency under `AGENTS.md §8` & `lint:arch`?
- **Investigation:** `src/systems/damage.system.ts` imports `breakStatusEffectsOnHitBySource` from `./status-effect.system.ts`, which re-exports `status_tick.ts`. `status_tick.ts` queues damage instances. Placing `queueDamageInstance` in `damage.system.ts` would create an import cycle: `damage.system.ts → status-effect.system.ts → status_tick.ts → damage.system.ts`. Furthermore, `src/map/structural_support.ts` also queues damage.
- **Resolution:** Place `queueDamageInstance` and `queueDamageInstances` in a pure leaf module **`src/systems/combat/damage_queue.ts`** that imports **only** `addComponent` / `getComponent` from `../../core/ecs/ecs_core.ts` and types from `../../types/components.types.ts` & `../../types/game-state.types.ts`. Zero cycles with `status/`, `map/`, `effects/`, `trigger/`, or either ruleset cartridge.

### Q2. How do `reactions.json:use_consumable` (`[apply_item_effect, consume_item]`) and `apply.system.ts:917` interact when a consumable has `activationBudget` (or hybrid `activationBudget` + finite `charges`)?
- **Investigation:** In all 5 shipped campaigns, `reactions.json` defines `use_consumable` matching `verb: 'apply'` + `categories: ['consumable']` with two sequential consequences: `{ type: 'apply_item_effect' }` followed by `{ type: 'consume_item' }`. `apply.system.ts:852` invokes `processReactions` *before* reaching `apply.system.ts:917`.
  - If an item has **both** `activationBudget` (e.g., `1/day`) **and** explicit finite `charges` (e.g., `5`), after Use #1 commits the budget, `usesRemaining` becomes `0` before `consume_item` runs—so `consume_item` alone cannot distinguish *"just used its last daily charge (decrement `charges` to 4)"* from *"was already exhausted (block and do NOT decrement `charges`)"*.
  - Furthermore, if `processReactions` unconditionally returns `success: true` when `apply_item_effect` was blocked by an exhausted budget, `apply.system.ts` would still emit `ApplyResolved` and burn the player's turn; conversely, if `processReactions` logs a message AND returns `success: false`, `apply.system.ts:917` would fall through and double-log!
- **Resolution:**
  1. In `processReactions` (`src/systems/reaction.system.ts`), before executing `winningReaction.consequences`, if any consequence is `apply_item_effect` targeting an item with a `budgetDef`, run read-only `validateItemActivationBudget`. If `!allowed`, report/log the exhaustion reason once and return `{ state, success: false, blocked: true }`.
  2. In `apply.system.ts:852`, if `result.blocked === true`, return `{ state: result.state, success: false }` immediately (no fallthrough, no double-log, no turn burned, no `consume_item` charge burn, no `ItemUsed` event).
  3. Inside `trigger/player.ts`, `apply_item_effect` delegates to `activateConsumableItem(..., { consumeCharges: false, emitItemUsedEvent: false })` (so standalone global triggers still enforce `activationBudget`, `activationContext`, identification, and `onItemConsumed`), and `consume_item` delegates to `consumeItemChargeOrRemove` respecting `!budgetDef || hasExplicitFiniteCharges` and `def.consumable.charges`.

### Q3. How do we make `B1` (metadata drop on status refresh) structurally impossible to reintroduce?
- **Investigation:** `ActiveStatusEffect` (`src/types/components/actor_components.types.ts:327–414`) has 45+ optional fields. Three of those (`reactiveAfflictionId`, `reactiveAfflictionDc`, `brokenWardIds`) are internal runtime fields written directly by `spell_cast_units.ts:979` and `interaction_ward_resolver.ts:444`, not part of `ActiveStatusEffectMetadata`. All other payload fields live on `ActiveStatusEffectMetadata` (`status_condition_semantics.ts:32–82`), mixed with two control booleans (`replaceExisting`, `allowMultipleInstances`).
- **Resolution:** Define `type ActiveStatusPayloadMetadata = Omit<ActiveStatusEffectMetadata, 'replaceExisting' | 'allowMultipleInstances' | 'stackingMode'>` and a single compile-time-verified key table `ACTIVE_STATUS_METADATA_KEYS: Record<keyof ActiveStatusPayloadMetadata, true>` used by `buildStatusMetadataPatch(metadata)` (emitting only keys with `!== undefined` to strictly honor `exactOptionalPropertyTypes`). Both new-effect creation and `refresh_max` / `extend` strategies spread the exact same patch—making creation/refresh drift a **TypeScript compile error**.

### Q4. Are there hidden parity traps between single-turn and $O(k)$ bulk ticking in `status_tick.ts`?
- **Investigation:** Inspecting `status_tick.ts` lines 152–387 vs 435–527 revealed two subtle issues:
  1. When `secondaryTriggerAfterTurns` resolves during an $O(k)$ bulk jump (`rem > 1`, so `hasPerTurnStatusActivity` is `false` and `getNextStatusProgressionJumpCap` caps `step = rem`), lines 497–511 create a `DamageInstance` **without** `sourceEntityId` or `interaction` and omit the affliction log message, unlike the single-turn path (lines 331–350).
  2. When a status has `auraAnchor` or `sightAnchoredToEntityId`, `hasPerTurnStatusActivity` (`status_mutation_helpers.ts:309`) forces `step = 1` every turn (so spatial/LOS checks run per turn). In our unified `evaluateStatusTemporalStep(state, entityId, active, def, step, progDue)`, handling `auraAnchor` / `sightAnchoredToEntityId` / `isPermanent` / finite `duration - step` in one pure temporal evaluator guarantees identical countdown, expiry reason (`'duration'` vs `'aura_exited'`), expiry messaging, and secondary-stage provenance across both `step = 1` and `step > 1` without sacrificing $O(k)$ bulk speed!

### Q5. What side effects change when `wakeSleepingActor`, `applyHealAndCureConsequence`, and `consumeItemChargeOrRemove` switch to canonical SPOCs?
- **Investigation:**
  1. **`wakeSleepingActor` (`rest.system.ts:720`) & `applyHealAndCureConsequence` (`trigger/systemic.ts:208`):** Routing through `removeStatusEffect` adds `expiredHistory` entries (`'removed'` for waking, `'cured'` for healing cures), calls `ruleset.onStatusEffectExpired`, and runs `resolveGravityForEntity`. All three are strictly desirable (e.g., curing a status that granted `sourcePath` modifiers or flight now cleans up properly). Note: `applyHealAndCureConsequence` checks `cureSet.has(eff.effectId)`—we should match `cureSet.has(eff.effectId) || (eff.baseStatusId !== undefined && cureSet.has(eff.baseStatusId))` so curing `'poison'` also cures stacked `'poison#2'` instances!
  2. **`consumeItemChargeOrRemove` depletion policies:** Auditing all 10 Tier 1 charge-decrement sites revealed 3 distinct behaviors:
     - **`onDepleted: 'destroy'`** (default): potions, scrolls, food, oil flasks (`light_emitter.system.ts:643`), iron spikes (`durability.system.ts:578`), disguise kits (`disguise.system.ts:125`), religious offerings (`religion.system.ts:753`), social gifts (`social_action_executor.ts:1108`), and reaction `consume_item` (`trigger/player.ts:138`). Removes from owner's inventory (if present) and calls `removeEntity`.
     - **`onDepleted: 'keep_at_zero'`**: wands (`zap.system.ts:204`) decrement `charges` to `0` while keeping the empty wand item in inventory.
     - **Out-of-scope (`projectile.system.ts:261–289`)**: 1-charge thrown items drop onto the map tile (`PositionComponent`), which is item relocation rather than consumption; only `destroyOnImpact` stacks decrement charges. Leaving `projectile.system.ts` outside `consumeItemChargeOrRemove` prevents awkward boolean-flag over-abstraction.
  3. **`processUseAbilityIntent` (`B3`) when `resolveUseAbility` opens a targeting/modal UI:** When `activeRuleset.resolveUseAbility(state, intent)` returns `success: false`, zero budget is committed. When it returns `success: true`, we should check whether the outcome actually executed or merely opened a targeting/sub-target prompt (`state.uiMode === UIMode.Targeting`), or commit on `success: true` when not merely transitioning into targeting mode (for Console `UseAbility` with `activationBudget`, effects execute immediately and return `success: true`, preserving `m219_item_activation_and_links.test.ts`). We will confirm the exact targeting-mode guard during Phase 2 planning.

---

## 6. Readiness for Phase 2 (Implementation Plan)

All 5 Phase 1 Research Checklist items are complete and verified directly against source files. Ready to proceed to **Phase 2 (`./docs/implementation_plan.md`)** once the User confirms this research pass.
