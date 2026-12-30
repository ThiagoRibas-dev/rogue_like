# Implementation Plan — Tier 1 Reaction/Deck Contract Decoupling & Rule #17 Countable Martial Modifiers

> **Phase:** Phase 2 — Implementation Plan Pass (Solution Space & Concrete Contracts)
> **Trigger:** Deferred architectural items from the M255.1a / M255.1b-0 audit (`AGENTS.md` Rules #16, #17, #21 + **Pre-1.0 No Legacy Fallbacks Rule**).
> **Why Now:** None of the 200+ Tome of Battle maneuver JSONs have been authored yet (M255.1b full catalog is next). Fixing these 3 contracts **before** authoring the catalog prevents locking D&D 3.5e leaks and boolean `RuleOverride`s into hundreds of JSON files and save schemas.

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1)
- [x] **SPOC, Reuse & Old-Brain Eviction Table (SPOC-First Step Ordering)** (§2)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3)
- [x] **Cascading Effects & Downstream Caller Matrix (`lint:arch` Safe)** (§4)
- [x] **Authentic Live-Pipeline Test Strategy** (§5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§6 — 4 migration & safety traps resolved explicitly)

---

## 1. Baseline Contract Changes (3 Independent Contracts)

### Contract A — Decouple Tier 1 `PendingReactionPrompt` from D&D 3.5e / ToB (`Rule #16`)

**Problem:** `src/types/game-state.types.ts:355-455` currently hardcodes D&D 3.5e spellcasting (`spellId`, `classId`, `effectiveCasterLevel`, `govAbScore`, `concMod`, `totalBab`, `saveType: 'fort' | 'ref' | 'will'`) and Tome of Battle internals (`maneuverId`, `switchToStanceId`, `defenseAcFloor`, `deferredStrikeManeuver.consumedDualBoostLatch`, D&D 5-tier `actionCost`, `deferredDeckRecovery`, `replacementAllowAutoFailOnOne`) directly inside Tier 1 Console `GameState`.

**Baseline Tier 1 Contract (`src/types/game-state.types.ts`):**
Keep ONLY what Tier 1 Console UI (`PendingReactionPromptModal.tsx`, `AppUiRoot.tsx`, `input_scope_manager.ts`) and `src/systems/combat/reaction_prompt.ts` actually read (`optionId`, `reactionKey`, `label`, `detail`, `actionCostLabel`, `reactorId`, plus an opaque JSON-serializable `cartridgeData`):

```ts
/** Single actionable option presented in an off-turn immediate reaction prompt modal (Tier 1 Console). */
export interface PendingReactionOption {
  readonly optionId: string;
  readonly reactionKey: string;
  readonly label: string;
  readonly detail: string;
  readonly actionCost: 'immediate' | 'free';
  /** Specific acting entity for this option when multiple party reactors offer reactions in one prompt. */
  readonly reactorId?: EntityId | undefined;
  /** Opaque, JSON-serializable ruleset-owned option payload (narrowed via cartridge helper). */
  readonly cartridgeOption?: Readonly<Record<string, unknown>> | undefined;
}

/** Opaque, JSON-serializable continuation context stored while awaiting player confirmation. */
export interface PendingReactionDeferredContext {
  readonly kind: string;
  /** Opaque, JSON-serializable ruleset-owned continuation state (narrowed via cartridge helper). */
  readonly payload: Readonly<Record<string, unknown>>;
}
```
*(Note: `PendingReactionPrompt` itself keeps `promptId`, `trigger`, `actorId`, `title`, `summary`, `options`, `deferredContext` — zero changes needed in `AppUiRoot.tsx`, `input_scope_manager.ts`, or `PendingReactionPromptModal.tsx`!)*

**New Tier 2 Typed Contract (`src/rulesets/dnd35e/types/dnd35e_reaction.types.ts`):**
Moves all D&D 3.5e / ToB discriminated unions (`DnD35PendingReactionOptionPayload` covering `'spell' | 'discharge_status' | 'pool_ability' | 'psionic' | 'counterspell' | 'maneuver_counter'` and `DnD35PendingReactionDeferredPayload` covering `'lethal_damage' | 'incoming_attack' | 'incoming_save' | 'enemy_spell' | 'skill_check'`) into `src/rulesets/dnd35e/types/`, backed by tiny typed builders & narrowers:
- `buildDnD35ReactionOption(base, payload): PendingReactionOption`
- `readDnD35ReactionOptionPayload(opt): DnD35PendingReactionOptionPayload | undefined`
- `buildDnD35DeferredContext(payload): PendingReactionDeferredContext`
- `readDnD35DeferredContext(ctx): DnD35PendingReactionDeferredPayload | undefined`

**Downstream Code Affected (Contract A):**
- **Tier 1 Console (2 files):**
  - `src/types/game-state.types.ts` (slim `PendingReactionOption` & `PendingReactionDeferredContext`)
  - `src/systems/combat/reaction_prompt.ts` (verify `buildPendingReactionPrompt` accepts generic `PendingReactionOption` & `PendingReactionDeferredContext` — already mostly generic!)
  - *(Zero edits needed in `AppUiRoot.tsx`, `input_scope_manager.ts`, `PendingReactionPromptModal.tsx` — verify `PendingReactionPromptModal.tsx` doesn't read `opt.kind` or `spellId`!)*
- **Tier 2 D&D 3.5e (1 new file + 10 modified files):**
  - New: `src/rulesets/dnd35e/types/dnd35e_reaction.types.ts`
  - Producers (construct via `buildDnD35ReactionOption` / `buildDnD35DeferredContext`): `immediate_reactions.ts`, `lethal_interception.ts`, `maneuver_counter_units.ts`, `reaction_orchestrator.ts`, `counterspell_interrupt.ts`, `strike_shared_phases.ts`, `dnd35e_combat_adapter.ts`, `charge_resolver.ts`, `saving_throw_resolver.ts`.
  - Consumers (narrow via `readDnD35ReactionOptionPayload` / `readDnD35DeferredContext`): `pending_reaction_resolver.ts`, `dnd35e_ruleset.ts`.
- **Tests (check 7 files):** `l20_triel_remi_myn_benchmark.test.tsx`, `reactive_and_spell_audit_regressions.test.ts`, `reactive_interception.test.tsx`, `m243_feats_al_parity.test.ts`, `m254c_combat_pipelines_parity.test.ts`, `m255_1a_unified_martial_primitives.test.ts`, `m255_1b_0_martial_primitives.test.ts` (most only read `options[0].optionId` / `label`; update any direct `.kind` or `.deferredContext.*` assertions to use `readDnD35ReactionOptionPayload` / `readDnD35DeferredContext`).

---

### Contract B — Decouple Tier 1 `TacticalDeckState` from ToB Class Recovery Policies (`Rule #16`)

**Problem:** `src/types/components/actor_components.types.ts:1017-1025` leaks Warblade/Swordsage class recovery names (`'full_recovery_swift_attack'`, `'single_recovery_full_round'`) and `ownerClassId` into Tier 1 `TacticalDeckState`, even though `src/systems/tactical_deck.system.ts` never distinguishes them (it only checks `refreshPolicy !== 'random_draw_auto_refresh'`). Furthermore, the refresh-policy union is copy-pasted across 3 files (`actor_components.types.ts`, `prerequisite_schema.types.ts`, `maneuver_system.types.ts`).

**Baseline Tier 1 Contract (`src/types/components/actor_components.types.ts`):**
```ts
/** Canonical ruleset-agnostic refresh policy governing a Tier 1 Tactical Deck. */
export const TACTICAL_DECK_REFRESH_POLICIES = [
  'random_draw_auto_refresh',
  'action_recovery',
  'encounter_once'
] as const;

export type TacticalDeckRefreshPolicy = (typeof TACTICAL_DECK_REFRESH_POLICIES)[number];

/** Serializable state for one named Tactical Deck (`known` / `readied` / `granted` / `withheld` / `expended`). */
export interface TacticalDeckState {
  readonly deckId: string;
  readonly refreshPolicy: TacticalDeckRefreshPolicy;
  /** Ruleset-agnostic identifier of the progression/source owning this deck (e.g. class ID or feat ID in Tier 2). */
  readonly ownerSourceId?: string | undefined;
  /** Optional ruleset-specific recovery behavior key (e.g. `'full_recovery_swift_attack'`, `'single_recovery_full_round'`). */
  readonly recoveryRuleKey?: string | undefined;
  readonly knownIds: ReadonlyArray<string>;
  readonly readiedIds: ReadonlyArray<string>;
  readonly grantedIds: ReadonlyArray<string>;
  readonly withheldIds: ReadonlyArray<string>;
  readonly expendedIds: ReadonlyArray<string>;
  readonly initialGrantedCount: number;
  readonly initializedForEncounter: boolean;
}
```

**Baseline Tier 2 Mapping (`src/rulesets/dnd35e/types/system/maneuver_system.types.ts`):**
- Keep `DnD35InitiatorRecoveryMode` (`'random_draw_auto_refresh' | 'full_recovery_swift_attack' | 'single_recovery_full_round' | 'encounter_once'`) strictly inside Tier 2 (`maneuver_system.types.ts` & shared with `prerequisite_schema.types.ts` — eliminating the 3-way copy-paste and removing `'attaches_to_existing'` from `refreshPolicy` since `deckMode: 'attaches_to_existing'` already expresses it!).
- When `initiator.ts` builds a `TacticalDeckState`, map:
  - `'random_draw_auto_refresh'` → `{ refreshPolicy: 'random_draw_auto_refresh', recoveryRuleKey: 'random_draw_auto_refresh' }`
  - `'full_recovery_swift_attack'` → `{ refreshPolicy: 'action_recovery', recoveryRuleKey: 'full_recovery_swift_attack' }`
  - `'single_recovery_full_round'` → `{ refreshPolicy: 'action_recovery', recoveryRuleKey: 'single_recovery_full_round' }`
  - `'encounter_once'` → `{ refreshPolicy: 'encounter_once', recoveryRuleKey: 'encounter_once' }`
  - `ownerSourceId: classId` (replacing `ownerClassId`).
- In `maneuver_recovery.ts` & `dnd35e_ui_hotbar.ts`, dispatch on an exhaustive Tier 2 `MARTIAL_RECOVERY_POLICY_UNITS` registry keyed by `deck.recoveryRuleKey` (also fixing Rule #21 scattered `if (deck.refreshPolicy === ...)` branches!).

**Downstream Code Affected (Contract B):**
- **Tier 1 Console (2 files):** `src/types/components/actor_components.types.ts`, `src/systems/tactical_deck.system.ts`.
- **Tier 2 D&D 3.5e (10 files):** `maneuver_system.types.ts`, `prerequisite_schema.types.ts`, `prerequisite_types.ts`, `initiator.ts`, `maneuver_recovery.ts`, `maneuver_counter_units.ts`, `maneuver_initiation_helpers.ts`, `roll_intervention.ts`, `dnd35e_ui_hotbar.ts`, `DnD35eSheetAttacksCol.tsx`.
- **Tier 3 JSONs (1 file):** `public/data/rulesets/dnd35e/classes/master_of_nine.json` (drop redundant `refreshPolicy: "attaches_to_existing"` since `deckMode: "attaches_to_existing"` already owns it; `warblade.json` & `swordsage.json` keep their Tier 2 `refreshPolicy` untouched or rename cleanly).
- **Tests (3 files):** `tests/core/m219_track_e2_ecs_lifecycle_scheduler_replay.test.ts`, `m255_1a_unified_martial_primitives.test.ts`, `m255_1b_0_martial_primitives.test.ts`.

---

### Contract C — Migrate Countable Per-Round Martial Mechanics to `StatModifier`s (`Rule #17`)

**Problem:** `ExtraFiveFootStepPerRound`, `FreeCounterOncePerRound`, and `TakeElevenOncePerRound` in `protocol_keys.constants.ts:617-620` are countable per-round quotas (`+1` step/round, `+1` free counter/round, `+1` take-11/round) authored as boolean `RuleOverride`s instead of stackable `StatModifier`s resolved via `resolveTypedModifiers` (Rule #17).

**Baseline Contract (`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`):**
- Remove `ExtraFiveFootStepPerRound`, `FreeCounterOncePerRound`, `TakeElevenOncePerRound` from `DND35E_RULE_KEY`.
- Add canonical stat targets to `DND35E_STAT_TARGET`:
  - `ExtraFiveFootStepsPerRound: 'extra_five_foot_steps_per_round'`
  - `FreeCountersPerRound: 'free_counters_per_round'`
  - `TakeElevenUsesPerRound: 'take_eleven_uses_per_round'`
- Also consolidate the 4 M255.1a `ruleKey` constants (`RuleDualBoostExtraSwiftBoost`, `RuleDualStanceRequireDistinctDisciplines`, `RuleCounterAllowsFreeStanceChange`, `RuleAdaptiveStyleRefreshAll`) into `DND35E_RULE_KEY` (re-exporting aliases on `DND35E_MANEUVER_KEY` only if needed, or updating the ~6 callers directly per No Legacy Fallbacks).

**Downstream Code Affected (Contract C — 6 source files, 1 test file, 0 existing maneuver JSONs):**
1. `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`
2. `src/rulesets/dnd35e/cartridge/action_budget_hydration.ts`: `resolveActorMaxFiveFootStepsPerRound` computes `1 + Math.max(0, resolveTypedModifiers(dag.statModifiers, DND35E_STAT_TARGET.ExtraFiveFootStepsPerRound, ...))`.
3. `src/rulesets/dnd35e/combat/reaction_orchestrator.ts`: `resolveActorFreeCountersPerRound` computes `Math.max(0, resolveTypedModifiers(dag.statModifiers, DND35E_STAT_TARGET.FreeCountersPerRound, ...))` and passes that exact quota to `canUseTriggeredReactionThisRound(doctrine, ..., maxFreeCounters)`!
4. `src/rulesets/dnd35e/combat/combat_exchange_roll_phase.ts`: `resolveActorTakeElevenUsesPerRound` computes `Math.max(0, resolveTypedModifiers(dag.statModifiers, DND35E_STAT_TARGET.TakeElevenUsesPerRound, ...))` and passes that quota to `canUseTriggeredReactionThisRound`!
5. `src/rulesets/dnd35e/combat/maneuver_counter_units.ts` & `src/rulesets/dnd35e/combat/roll_intervention.ts`: update free-counter check to use `resolveActorFreeCountersPerRound(...) > 0`.
6. `tests/dnd35e/m255_1b_0_martial_primitives.test.ts`: author `retalStance` using `statModifiers` (`targetStat: DND35E_STAT_TARGET.ExtraFiveFootStepsPerRound / FreeCountersPerRound / TakeElevenUsesPerRound`, `value: 1`, `bonusType: 'untyped'`), and add a live assertion exercising `FreeCountersPerRound` (confirming 1 free counter without spending immediate action, and 2nd counter blocked/spending immediate action) and live `TakeElevenUsesPerRound` through `resolveDnD35eMeleeAttack`!

---

## 2. SPOC, Reuse & Execution Ordering

### Step Ordering (Strictly Bottom-Up)
1. **Step 1 (Contract C — Smallest & Zero Cross-Tier Risk):** Migrate the 3 countable mechanics to `DND35E_STAT_TARGET` across the 6 D&D 3.5e files + `m255_1b_0` test. Verify with `bun test m255_1b_0`.
2. **Step 2 (Contract B — Tier 1 `TacticalDeckState` Decoupling):** Update `actor_components.types.ts` + `tactical_deck.system.ts` to `'random_draw_auto_refresh' | 'action_recovery' | 'encounter_once'` + `ownerSourceId` + `recoveryRuleKey`; add `MARTIAL_RECOVERY_POLICY_UNITS` in `maneuver_recovery.ts`; update the 10 Tier 2 files, `master_of_nine.json`, and 3 test files.
3. **Step 3 (Contract A — Tier 1 `PendingReactionPrompt` Opaque Cartridge Payload):** Create `src/rulesets/dnd35e/types/dnd35e_reaction.types.ts`; slim `src/types/game-state.types.ts` & `src/systems/combat/reaction_prompt.ts`; route the 10 Tier 2 producers/consumers through `buildDnD35*` / `readDnD35*`; update affected test assertions.
4. **Step 4 (Verification & SSOT Sync):** Register `dnd35e_reaction.types.ts` in `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts`, recompute primitive fingerprints, and pass all 8 stages of `.\verify.bat`.

### Old-Brain Eviction Table

| Evicted Legacy Code | Replacement |
| --- | --- |
| D&D/ToB fields on Tier 1 `PendingReactionOption` & `PendingReactionDeferredContext` (`game-state.types.ts`) | Opaque `cartridgeOption` / `payload` on Tier 1 + typed `DnD35PendingReactionOptionPayload` / `DnD35PendingReactionDeferredPayload` in `dnd35e_reaction.types.ts` |
| ToB policies (`full_recovery_swift_attack`, `single_recovery_full_round`) & `ownerClassId` on Tier 1 `TacticalDeckState` | Generic Tier 1 `'action_recovery'` + `ownerSourceId` + `recoveryRuleKey` + Tier 2 `MARTIAL_RECOVERY_POLICY_UNITS` |
| Boolean `ExtraFiveFootStepPerRound`, `FreeCounterOncePerRound`, `TakeElevenOncePerRound` in `DND35E_RULE_KEY` | Stackable `StatModifier` targets in `DND35E_STAT_TARGET` resolved via `resolveTypedModifiers` |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Shortcut | Chosen Generic Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Reaction modal continuation state | Hardcoding `maneuverId`/`spellId`/`consumedDualBoostLatch` on Tier 1 `GameState` | Opaque JSON-serializable `cartridgeOption` / `payload` narrowed in Tier 2 | **Yes** (any new ruleset cartridge plugs in with 0 Tier 1 edits) |
| Tactical deck recovery rules | Hardcoding Warblade/Swordsage recovery enums in Tier 1 `TacticalDeckRefreshPolicy` | Tier 1 `'action_recovery'` + `recoveryRuleKey` + Tier 2 `MARTIAL_RECOVERY_POLICY_UNITS` | **Yes** |
| Per-round 5-ft step / free counter / take-11 quotas | Boolean `RuleOverride`s hardcoding count `1` | Stackable `StatModifier`s via `resolveTypedModifiers` | **Yes** (feats/stances/items stack or compete cleanly via 18-type stacking) |

---

## 4. Cascading Effects Matrix & `lint:arch` Check

| Contract | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| **A (`PendingReactionPrompt`)** | 9 D&D 3.5e reaction producers | `PendingReactionPromptModal.tsx` (reads only Tier 1 `label`/`detail`/`optionId` — unchanged), `pending_reaction_resolver.ts`, `dnd35e_ruleset.ts`, 7 tests | `ssot_dnd35e.json`, `SSOT_DND35E.md`, primitive fingerprints |
| **B (`TacticalDeckState`)** | `initiator.ts`, `tactical_deck.system.ts`, `m219_track_e2` test | `maneuver_recovery.ts`, `maneuver_counter_units.ts`, `dnd35e_ui_hotbar.ts`, `DnD35eSheetAttacksCol.tsx`, 3 tests | `master_of_nine.json`, `maneuver_system.types.ts`, `prerequisite_schema.types.ts`, primitive fingerprints |
| **C (`Rule #17 StatModifiers`)** | `protocol_keys.constants.ts`, `m255_1b_0` test | `action_budget_hydration.ts`, `reaction_orchestrator.ts`, `combat_exchange_roll_phase.ts`, `maneuver_counter_units.ts`, `roll_intervention.ts` | Zero JSON changes (pre-catalog), primitive fingerprints |

- **Dependency Direction (`lint:arch`):** `src/types/game-state.types.ts` and `src/types/components/actor_components.types.ts` remain 100% Tier 1 pure (zero cartridge imports); `src/rulesets/dnd35e/types/dnd35e_reaction.types.ts` imports only Tier 1 `types/*` and Tier 2 `types/*` (zero cycles).

---

## 5. Authentic Live-Pipeline Test Strategy

- Update affected test assertions across the 7 reaction tests, 3 tactical-deck tests, and `m255_1b_0`.
- Add live-pipeline assertions in `m255_1b_0_martial_primitives.test.ts` verifying:
  1. Stacking two untyped `ExtraFiveFootStepsPerRound` `StatModifier`s grants 3 five-foot steps/round (proving Rule #17 stackability, impossible with a boolean `RuleOverride`).
  2. Live `FreeCountersPerRound` (`+1` untyped `StatModifier`) allows 1 counter without consuming immediate action, and consumes/blocks on the 2nd counter in the same round.
  3. Live `TakeElevenUsesPerRound` (`+1` untyped `StatModifier`) resolves through `resolveDnD35eMeleeAttack` (not a raw `resolveAttackRoll` shortcut).
  4. JSON round-trip (`JSON.stringify` / `JSON.parse`) of `state.pendingReactionPrompt` with `cartridgeOption` / `payload` preserves deferred strike/counter replay cleanly.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **`PendingReactionPromptModal.tsx` Inspection Before Editing Contract A:**
   - *Trap:* If `PendingReactionPromptModal.tsx` inspects `option.kind` for badge styling (e.g., `'spell'` vs `'maneuver_counter'`), removing `kind` from Tier 1 `PendingReactionOption` would break modal rendering.
   - *Resolution:* Before slimming `PendingReactionOption`, check `PendingReactionPromptModal.tsx`; if it uses a badge/category label, expose a generic Tier 1 `badgeLabel?: string` (like `SubTargetCandidateDTO.categoryLabel`) instead of cartridge `kind`.
2. **Save-Game Serialization Compatibility (`TacticalDeckState`):**
   - *Trap:* `TacticalDeckState` is serialized in save files; `ownerClassId` → `ownerSourceId` and `refreshPolicy` changes apply to live saves.
   - *Resolution:* Per the **Pre-1.0 No Legacy Fallbacks Rule**, update `TacticalDeckState` directly with zero runtime shim; `syncActorTacticalDecksAndDelayedBuffer` regenerates decks cleanly from `levelHistory` on load/sync.
3. **Zero `any` When Narrowing `cartridgeOption` / `payload` (`AGENTS.md` Rule #12):**
   - *Trap:* Reading `Readonly<Record<string, unknown>>` in `pending_reaction_resolver.ts` must never use `as any`.
   - *Resolution:* `readDnD35ReactionOptionPayload` and `readDnD35DeferredContext` in `dnd35e_reaction.types.ts` perform runtime type-tag checks (`typeof raw.kind === 'string' && DND35_REACTION_OPTION_KINDS.has(raw.kind)`) before narrowing to the typed discriminated union.
4. **Total Scope Sizing:**
   - Combined across all 3 contracts: **~22 modified `.ts`/`.tsx` files + 1 new types file + 1 JSON file + ~8 test files**. Cleanly executable in 3 sequential or 2 parallel batches with 0 behavior regressions.
