# Implementation Plan — Phase 64: Unified Disease & Poison Systems (Pass 1: M229–M232)

*Phase 2 Solution-Space Plan built from confirmed `./docs/research_notes.md` and aligned with `docs/MILESTONES.md` (Phase 64: M229–M232; Pass 2 harvesting/crafting/exotics in M233–M234; full 1,677-file rules-content parity audit in Phase 65: M235–M252).*  
*Note: The prior Playtest Stabilization implementation plan is preserved in git history (`cd0dd8ed`).*

---

## 0. Confirmed Architecture & Reasonable Defaults for Open Preferences

Before approving implementation, please review the **3 open product-behavior defaults** baked into this plan (all parameterized cleanly so adjusting any one of them is a 1-line option/constant change):

1. **Scoped Phasing (Pass 1 = M229–M232 first; Pass 2 = M233–M234 later):**
   - **Pass 1 (this plan):** Ships the complete **Tier 1 Console** multi-stage affliction engine (`M229`), **Tier 2 D&D 3.5e** disease/poison/ravage/ability-loss/cure/Heal-skill engine (`M230`), **Tier 3 SRD** 11 core diseases + 28 DMG poisons + bestiary venoms + Pass-1-critical spell/race/class/item parity fixes (`M231`), and **UI/testing/SSOT** (`M232`).
   - **Pass 2 (deferred to M233–M234):** Venom harvesting (`venom_gland`), `Craft (poisonmaking)`, Dragon #322 magic-poison crafting recipes/UI, opt-in NPC-to-NPC contagion spread, and exotic BoED/Positoxin/Antimagic/Psychic packs. Pass 1 still puts the declarative Pass-2 schema hooks (`qualities`, `contagious`, `targetingAndBypass`) in place so Pass 2 drops in purely via JSON + thin handlers without rewriting Tier 1 or Tier 2.
2. **Disease Incubation Visibility (`hiddenDiseaseIncubation` option):**
   - **Default (`false`):** Incubating diseases are **visible** in HUD/Inspector/Character Sheet with `"Incubating — onset in XdY (Nh)"` so players get transparent roguelike feedback.
   - **Optional Toggle (`DnD35RulesetOptionsSchema.hiddenDiseaseIncubation: true`):** Enables Rules Compendium p. 46 "blind DM save" mode — hiding incubating entries (`isHiddenUntilOnset: true`) from player UI until onset hits or a `Heal` check (`DC = disease DC`) / diagnostic effect sets `diagnosed: true`.
3. **Time-Skip & Rest Interruption Policy:**
   - During `advanceWorldTimeBulk` / `advanceWorldTimeBulkAsync`, rest/travel **interrupts** cleanly when a player's affliction (a) hits **onset or a damaging/worsening stage**, or (b) drops an ability score to `0`, collapses, or kills the player — so a multi-day travel skip doesn't silently drain a poisoned/diseased player from 14 CON to 0 CON off-screen. Successful recovery saves tick quietly in the log without aborting travel. Controlled via `StatusProgressionState.interruptsTimeSkip` (can easily be tightened to 0-score/death-only if preferred).

---

## 1. Phase 2 Architectural Checklists

### 1.1 Re-Evaluate Console Generalizations Against Concrete Design

| Proposed Primitive | Tier & File(s) | Concrete Reuse Contract | Explicit Non-Goals / Boundaries | Verdict |
| --- | --- | --- | --- | --- |
| **`StatusProgressionState` on `ActiveStatusEffect` + `O(stages)` event jump** | Tier 1 `src/types/components/actor_components.types.ts`, `src/systems/status/{status_tick,status_apply,status_mutation_helpers}.ts`, `src/systems/world_time_skip.ts` | Ruleset-agnostic state machine stored directly on `ActiveStatusEffect.progressionState`: holds `kind`, `payloadId`, `stage`, `turnsUntilNextCheck`, `intervalTurns`, `stageIndex`, `consecutiveSuccesses`, `recoverySavesRequired`, `maxStages`, `overrideDc`, `dcEscalationOffset`, `origin`, `deliveryVector`, `treatmentSaveBonus`, `lockedByTags`, `isHiddenUntilOnset`, `diagnosed`, `interruptsTimeSkip`. Console advances timers in `O(stages)` jumps, freezes countdown while suspended (`suspend_status_tag:`), and calls `RulesetContract.resolveStatusProgressionStage?`. | **Non-Goals:** No separate `AfflictionComponent` ECS type; no Fortitude/Will math, ability scores, spell resistance, or alignment logic in Tier 1; Classic ruleset keeps using `secondaryTriggerAfterTurns` seamlessly. | **GENERALIZE IN EXISTING `StatusEffectsComponent`** |
| **Multi-instance stacking key (`instanceKey` / `statusDefId` fallback)** | Tier 1 `src/types/components/actor_components.types.ts`, `src/systems/status/status_apply.ts` | Adds optional `allowStacking?: boolean` (or explicit `effectKey` / `baseStatusId`) on `ActiveStatusEffectMetadata` so multiple simultaneous doses of the same poison (`Black Adder Venom` bite 1 + bite 2) run independent 10-round secondary clocks, while diseases (`effectId = 'disease:filth_fever'`) default to single-instance non-stacking. | Must NOT require dynamically mutating `campaign.status` at runtime; HUD/tooltip projection falls back to `active.displayName`/`active.baseStatusId`. | **EXTEND `applyStatusEffect` SAFELY** |
| **Tag-based purge & treatment helpers** | Tier 1 `src/systems/status/status_mutation_helpers.ts` + `RulesetContract.tryPurgeStatusEffect?` | `purgeStatusEffectsMatchingTag(state, entityId, requiredTag, options)` filters active effects carrying `requiredTag` (in `grantedTags` or `campaign.status[id].tags`), checks `lockedByTags` prerequisites, invokes optional `RulesetContract.tryPurgeStatusEffect?` (for CL checks / gripping save-credit / SR), and removes cured effects via `commitStatusEffectsComponent` + `appendExpiredStatusHistory(..., 'cured' \| 'removed')` + `notifyExpiredStatusEffects`. `applyTreatmentBonusToStatusEffects` writes `treatmentSaveBonus` onto matching progression effects. | Console never encodes Mummy Rot's `DC 20` or Heal skill's `+4 competence` bonus directly; those parameters pass in via arguments / Cartridge hook. | **GENERALIZE THIN CONSOLE PURGE/TREATMENT SPOC** |
| **`O(stages)` Local Hazard Step Cap** | Tier 1 `src/systems/world_time_skip.ts` + `src/systems/status/status_mutation_helpers.ts` | Replace boolean `hasPerTurnStatusActivity` bottleneck inside `world_time_skip.ts` with `getLocalHazardStepCap(state, defaultCap)` + `getNextStatusProgressionJumpCap(state, entityId)` so an active `progressionState` with `turnsUntilNextCheck > 1` (and no per-turn DoT/HoT/`Wound`/`Breath`/`Field`) jumps in `Math.min(BULK_CADENCE_STEP_SIZE, nextCheckTurns, shortestSuspendingWard)` strides instead of `1`-turn loops! | Does NOT bypass per-turn ticking for `perTurnDamage`, `perTurnHeal`, `ongoingBurn`, `sightAnchoredToEntityId`, `Wound`, `Breath`, or `Field`. | **FIX CRITICAL TIME-SKIP BOTTLENECK IN TIER 1** |
| **D&D 3.5e Affliction Registries (`diseases/` + `poisons/`) & Tier 2 Engine** | Tier 2 `src/rulesets/dnd35e/afflictions/*` + Tier 3 `public/data/rulesets/dnd35e/{diseases,poisons}/*.json` | Standalone `DnD35AfflictionDefinitionSchema` loaded via `DND35E_SYSTEM_CONTENT_FILES` and memoized inside `DnD35SystemContentSchema` (`systemContentCache`). Unifies diseases, poisons, ravages, positoxins, and monster venoms. | Do NOT push `DnD35AfflictionDefinitionSchema` into Tier 1 `src/types/`; do NOT author 200 splatbook entries in Pass 1 (ship core SRD + Pass-1 monsters/spells first). | **KEEP IN TIER 2 / TIER 3** |

---

### 1.2 SPOC & Reuse Table (with Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit | Call Sites Routed Through It | Eviction / Bypass Prevented |
| --- | --- | --- | --- |
| **Timed status advancement, jumps & suspension** | **Extend** `advanceActorStatusEffectsByTurns` (`src/systems/status/status_tick.ts`) + `getLocalHazardStepCap` (`src/systems/world_time_skip.ts`) | `processStatusEffectsTick`, `advanceLocalElapsedTimeByTurns`, `advanceWorldTimeBulk`, `advanceWorldTimeBulkAsync` | **Evicts** dead `ActiveStatusEffect.pendingSecondarySave` field & per-turn `stepCap = 1` spin-loop on 1–3 day incubations. |
| **Ability damage / drain & 0-score collapse** | **Create (Step 1)** `applyDnD35eAbilityLossToActor` (`src/rulesets/dnd35e/combat/ability_loss_helper.ts`) wrapping existing `applyAbilityScoreLoss` + `evaluateAbilityCollapseState` (`abilities.ts`) + `syncDnD35eVitalityAfterHpChange` | `affliction_progression.ts`, `affliction_exposure.ts`, `spell_cast_effects.ts` (`case 'ability_harm'`), `strike_declarative_rider_apply.ts`, `invariant_enforcement.ts`, `breath_weapon_resolver.ts`, `strike_on_hit_damage.ts` | **Evicts** 6 inline `{ ...curAb, damage: curAb.damage + dmg }` mutations that bypassed `evaluateAbilityCollapseState` (`paralyzed`/`unconscious`/`Death`). |
| **Affliction immunity & compound/origin checks** | **Create (Step 1)** `checkActorAfflictionImmunity` (`src/rulesets/dnd35e/afflictions/affliction_immunity.ts`) | `affliction_exposure.ts`, `affliction_progression.ts`, `resolveNaturalWeaponOnHitRiders`, `weapon_coating_on_hit.ts`, `declarative_strike_riders.ts` | Replaces scattered `immunities.includes('poison')` / `con.base === null` checks that miss `origin:ex` vs `origin:su` (`Monk` Purity of Body / `Shadowcaster`) and compound `effect:poison+vector:inhaled` (`Necklace of Adaptation`). |
| **Saving throws with vector, effectTags, treatment bonus & reactions** | **Reuse** `resolveActorSavingThrow` (`src/rulesets/dnd35e/combat/saving_throw_resolver.ts`) | `affliction_exposure.ts`, `affliction_progression.ts`, `combat_exchange_phases.ts` (`resolveNaturalWeaponOnHitRiders`), `weapon_coating_on_hit.ts` | **Evicts** raw `resolveSavingThrow` call in `combat_exchange_phases.ts:361` (fixes broken `Antitoxin`, Dwarven `+2`, `Scavenging Gullet`, `Ability Focus`, rerolls). |
| **Disease/Poison/Ravage exposure (all vectors)** | **Create** `exposeActorToAffliction` (`src/rulesets/dnd35e/afflictions/affliction_exposure.ts`) | `combat_exchange_phases.ts` (natural weapons), `weapon_coating_on_hit.ts` (coated strikes), `weapon_coating_resolver.ts` (natural-1 mishaps), `strike_declarative_rider_apply.ts` (ravages/weapons), `spell_cast_effects.ts` (`contagion`, `poison`), traps/fields/consumables | **Evicts** `durationRounds: 10 sickened` poison placeholder, generic `'poison'` coating mishaps, and custom ravage queued saves. |
| **Delayed / periodic / recovery stage resolution** | **Create** `resolveDnD35eAfflictionStage` (`src/rulesets/dnd35e/afflictions/affliction_progression.ts`) wired into `RulesetContract.resolveStatusProgressionStage` | Called by Console `status_tick.ts` whenever `progressionState.turnsUntilNextCheck === 0` | **Evicts** `invariant_enforcement.ts:1382` (`resolveExpiredRavageSecondarySave`) and `dnd35e_active_effects.ts:153` ravage expiry hook. |
| **Cure, lock-breaking & medical treatment** | **Create** `cureOrTreatDnD35eAfflictions` (`src/rulesets/dnd35e/afflictions/affliction_cure.ts`) routing through Console `purgeStatusEffectsMatchingTag` / `applyTreatmentToStatusEffects` | `spell_cast_effects.ts` (`remove_disease`, `neutralize_poison`, `heal`, `remove_curse`, `break_enchantment`, `panacea`, etc.), `dungeon_skill_verbs.ts` (`Treat Poison` / `Treat Disease`), `antitoxin`/curative items | **Evicts** brittle `spell_cast_effects.ts:1004` `cureSet` filter (which skipped `expiredHistory`/`onStatusEffectExpired`) and fixes `dungeon_skill_verbs.ts:459` `neutralizePendingSecondaryStatuses` over-curing! |
| **Conjuration [Healing] Mummy Rot CL Gate** | **Extend** `applyDnD35eHealingToActor` (`src/rulesets/dnd35e/combat/maneuver_healing.ts`) | All HP healing spells/potions/wands passing `spellSubschool: 'healing'` | Enforces Mummy Rot `healingCasterLevelCheckDc` (DC 20 CL check or healing fails unless unlocked) in one SPOC! |
| **Natural rest ability-damage healing lock** | **Extend** `applyEightHourRestToActor` (`src/rulesets/dnd35e/magic/rest_recovery.ts`) | Overnight rest & multi-day rest loops | Checks `DND35E_RULE_KEY.PreventNaturalAbilityHealing` (from `Dripping Decay` / active afflictions) before decrementing `entry.damage`. |

---

### 1.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Core disease & poison mechanics** | Hardcoded `if (id === 'mummy_rot')` or `if (id === 'wyvern_poison')` | `DnD35AfflictionDefinitionSchema` (`poisons/*.json` & `diseases/*.json`) with `kind`, `magicClass`, `deliveryVectors`, `defaultDc`, `saveType`, `incubation`, `initialStage`, `periodicStage`, `recovery`, `cureRequirements`, `targetingAndBypass`, `qualities`, `onZeroScoreOrDeath` | **YES** — any new SRD/custom disease/poison is 100% JSON. |
| **Class `Ex` vs `Su`/`Sp` immunity gating** | Hardcoding `if (classId === 'monk')` or `if (spellId === 'contagion')` | `origin:ex \| su \| sp` semantic tag on afflictions + structured immunity tokens (`immunity:poison`, `immunity:disease:nonmagical` / predicate rules `"effect:disease+origin:ex"`, `"effect:poison+origin:ex"`) resolved cleanly in `checkActorAfflictionImmunity` | **YES** — works for Monk, Paladin, Druid, Shadowcaster, or any mod prestige class. |
| **Compound item immunities (`Necklace of Adaptation`)** | Checking item ID `necklace_of_adaptation` in `combat_exchange_phases.ts` | Compound `+`-joined immunity tokens (e.g. `"effect:poison+vector:inhaled"`) where **all** `+` terms must match the incoming effect tags (`['effect:poison', 'vector:inhaled', ...]`) | **YES** — any cloak/helm/spell/race can express compound immunities in JSON. |
| **BoED Ravages (`Touch of Golden Ice`) & Positoxins** | `sourcePath?.endsWith('/ravage')` in `invariant_enforcement.ts` | Entries in `diseases/` or `poisons/` (or `kind: 'ravage' \| 'positoxin'`) using `targetingAndBypass: { requiredTargetTagsAny: ['alignment:evil'], bypassImmunityTags: ['poison', 'undead'], addSourceCharismaToDamage: true, extraEvilTierBonusDamage: 1 }` | **YES** — feats/spells reference `afflictionId: 'golden_ice_ravage'` via `OnHitRiderDescriptor` or `SpellEffectUnit`. |
| **Weapon coating toxin identity** | Hardcoding `'poison'` status ID on dip/mishap | Optional `poisonId: zRef('poison')` + `dcOverride` + `qualities` on `item.coating` & `CoatingComponent` (keeping `statusId` fallback for non-poison coatings like oils/holy water) | **YES** — authoring *Drow Poison Vial* or *Purple Worm Venom Flask* is pure JSON. |
| **Curse-locked diseases (`Mummy Rot`) & `Gripping` poisons** | Special-casing `mummy_rot` inside `remove_disease` & `heal` spells | `cureRequirements: { requiredLockTagsClearedFirst: ['lock:curse'], casterLevelCheckDc: 20, healingCasterLevelCheckDc: 20, neutralizeCountsAsSaves: 0, spellResistanceFromDc: false }` | **YES** — any curse-disease, *Gripping* poison, or spell-resistant poison is pure JSON. |
| **Zod hot-loop safety** | Calling `.parse()` inside ticks/DAG | Memoize `diseases` & `poisons` via `CachedSystemContentEntry` in `dnd35e_system.types.ts` (validated once at load/cache build). Zero `.parse()` in `status_tick`, `affliction_progression`, or `projectDnD35eActiveEffects`. | **YES** |

---

### 1.4 Cascading Effects & Dependency Audit

1. **Downward Dependency Direction (`lint:arch`):**
   - Tier 1 (`src/types/components/actor_components.types.ts`, `src/types/ruleset.types.ts`, `src/constants/protocol_keys.constants.ts`, `src/systems/status/*`, `src/systems/world_time_skip.ts`) **never** imports `src/rulesets/dnd35e/*`. All cartridge interaction happens strictly via `RulesetContract` optional hooks (`resolveStatusProgressionStage?`, `tryPurgeStatusEffect?`) and `ActiveEffectDisplayDTO`.
   - Tier 2 (`src/rulesets/dnd35e/afflictions/*`) depends downward on `constants/`, `types/`, `abilities.ts`, `combat/ability_loss_helper.ts`, `combat/saving_throw_resolver.ts`, `utils/`, and Console `systems/status/`. Never creates circular imports back into `dnd35e_ruleset.ts`.
2. **Save-Schema Backward Compatibility:**
   - All new fields on `ActiveStatusEffect` (`progressionState`, `baseStatusId`, `allowStacking`), `CoatingComponent` (`poisonId`, `dcOverride`, `qualities`), `StatusEffectDefinition` (`progression?`), and `DnD35RulesetOptions` (`hiddenDiseaseIncubation`) are strictly **optional (`?:`)**. Existing saved games load with zero migration needed.
   - Pure JSON serialization enforced: zero `Map`/`Set` inside components or `progressionState`.
3. **System Content Cache & Validation Sync:**
   - `DND35E_SYSTEM_CONTENT_FILES` in `src/rulesets/dnd35e/system_content_files.ts` automatically plugs into `src/core/loader/system_content_loader.ts` and `scripts/run-validator.ts`.
   - **Critical sync:** `CachedSystemContentEntry`, `isCachedEntryFresh`, and `buildCacheEntry` in `src/rulesets/dnd35e/types/dnd35e_system.types.ts:737–795` MUST include `diseasesRef` and `poisonsRef` so editor mutations or test swaps invalidate the `WeakMap` cache immediately.
   - `DnD35eRuleset.getReferenceOptions` (`dnd35e_ruleset.ts:653`) adds `'disease'` and `'poison'` kinds so `zRef('disease')` / `zRef('poison')` dropdowns in the Campaign Editor auto-populate from registry keys.
   - `validateDnD35eSystemContentIntegrity` (`dnd35e_validator.ts`) checks inner ID parity for `diseases` and `poisons`, and cross-checks every `diseaseId` / `poisonId` / `afflictionId` reference in `races`, `feats`, `spells`, and `items`.
4. **Lateral Content & `default` Campaign Showcase:**
   - Update `public/data/campaigns/default/` encounters/items/loot (`poisoned_dagger` / `antitoxin` / `venomous` creature encounter + healer scroll) so `default` showcases real multi-stage poison/disease mechanics alongside `dnd35e-crypt` (`dire_rat`, `ghoul`, `mummy`, `giant_spider`).
   - Update `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`, `docs/ssot/ssot_*.json`, and regenerate via `bun scripts/map-codebase.ts` in M232.

---

## 2. Step-by-Step Implementation Design (Pass 1: M229–M232)

### Milestone 229 — Tier 1 Console Multi-Stage Affliction Primitives

#### Step 229.1: Protocol Keys & Tier 1 Types (`actor_components.types.ts`, `entity.ts`, `item_components.types.ts`, `campaign/item.ts`, `ruleset.types.ts`)

1. **`src/constants/protocol_keys.constants.ts`:**
   - Add `CONSOLE_STATUS_KEY` entries & expiry reason:
     - `EffectTagPoisonPrefix: 'effect:poison'`, `EffectTagDiseasePrefix: 'effect:disease'`, `LockTagPrefix: 'lock:'`, `VectorTagPrefix: 'vector:'`, `OriginTagPrefix: 'origin:'`.
     - Add `'cured'` to `StatusEffectExpiryReason` in `actor_components.types.ts`:
       ```ts
       export type StatusEffectExpiryReason =
         | 'duration'
         | 'removed'
         | 'replaced'
         | 'broken_on_hit'
         | 'stance_lost'
         | 'secondary_resolved'
         | 'cured';
       ```

2. **`src/types/components/actor_components.types.ts` (`StatusProgressionState` & `ActiveStatusEffect`):**
   - Replace dead `pendingSecondarySave` semantics (keeping optional legacy type deprecated/read-migrated if any old save happens to hold it, or remove in M230 once `strike_declarative_rider_apply.ts` migrates) and add pure-JSON `StatusProgressionState`:
     ```ts
     export type StatusProgressionStageKind =
       | 'incubating'
       | 'secondary_pending'
       | 'repeating'
       | 'recovered';

     export interface StatusTreatmentBonus {
       readonly value: number;
       readonly bonusType: string;
       readonly remainingUses: number;
       readonly providerEntityId?: EntityId | undefined;
     }

     export interface StatusProgressionState {
       readonly kind: string;
       readonly payloadId: string;
       readonly stage: StatusProgressionStageKind;
       readonly stageIndex: number;
       readonly turnsUntilNextCheck: number;
       readonly intervalTurns?: number | undefined;
       readonly consecutiveSuccesses: number;
       readonly totalSuccesses: number;
       readonly recoverySavesRequired?: number | undefined;
       readonly maxStages?: number | undefined;
       readonly overrideDc?: number | undefined;
       readonly dcEscalationOffset?: number | undefined;
       readonly origin?: 'ex' | 'su' | 'sp' | undefined;
       readonly deliveryVector?: string | undefined;
       readonly treatmentSaveBonus?: StatusTreatmentBonus | undefined;
       readonly lockedByTags?: ReadonlyArray<string> | undefined;
       readonly isHiddenUntilOnset?: boolean | undefined;
       readonly diagnosed?: boolean | undefined;
       readonly asymptomaticCarrier?: boolean | undefined;
       readonly interruptsTimeSkip?: boolean | undefined;
       readonly lastCheckTurn?: number | undefined;
       readonly lastOutcome?: 'failed' | 'saved' | 'onset' | 'treated' | undefined;
     }
     ```
   - Add to `ActiveStatusEffect` (and `ActiveStatusEffectMetadata` in `status_condition_semantics.ts`):
     ```ts
     readonly progressionState?: StatusProgressionState | undefined;
     /** Canonical `campaign.status` key when `effectId` is an instance-unique key (e.g., stacked poison bites). */
     readonly baseStatusId?: string | undefined;
     ```

3. **`src/types/ruleset.types.ts` (`RulesetContract` + `ActiveEffectDisplayDTO`):**
   - Add optional Cartridge hooks:
     ```ts
     export interface StatusProgressionTickResult {
       readonly state: GameState;
       readonly outcome: 'continue' | 'resolved_cured' | 'resisted_stay';
       readonly nextProgressionState?: StatusProgressionState | undefined;
       readonly additionalDurationTurns?: number | undefined;
       readonly interruptReason?: string | undefined;
     }

     export interface StatusPurgeAttemptResult {
       readonly state: GameState;
       readonly handled: boolean;
       readonly cured: boolean;
       readonly updatedEffect?: ActiveStatusEffect | undefined;
       readonly message?: string | undefined;
     }

     // On RulesetContract:
     resolveStatusProgressionStage?(
       state: GameState,
       entityId: EntityId,
       activeEffect: ActiveStatusEffect,
       statusDef: StatusEffectDefinition | undefined
     ): StatusProgressionTickResult;

     tryPurgeStatusEffect?(
       state: GameState,
       entityId: EntityId,
       activeEffect: ActiveStatusEffect,
       context: {
         readonly requiredTag: string;
         readonly casterLevel?: number | undefined;
         readonly purgeKind: 'magic_cure' | 'curse_unlock' | 'neutralize' | 'treatment';
         readonly bypassLocks?: boolean | undefined;
         readonly extraTags?: ReadonlyArray<string> | undefined;
       }
     ): StatusPurgeAttemptResult;
     ```
   - Extend `ActiveEffectDisplayDTO`:
     ```ts
     readonly stageLabel?: string | undefined;
     readonly nextCheckInTurns?: number | undefined;
     readonly lockLabel?: string | undefined;
     ```

4. **`src/types/components/item_components.types.ts` & `src/types/campaign/item.ts`:**
   - Extend `CoatingComponent` and `ItemDefinitionSchema.coating` with additive optional fields:
     ```ts
     readonly poisonId?: string | undefined;
     readonly dcOverride?: number | undefined;
     readonly qualities?: ReadonlyArray<string> | undefined;
     ```
     and in Zod (`src/types/campaign/item.ts:166`):
     ```ts
     poisonId: zRef('poison').optional(),
     dcOverride: z.number().int().min(1).optional(),
     qualities: z.array(z.string()).optional(),
     ```

#### Step 229.2: Tier 1 Status Progression, `O(stages)` Event-Jump, Purge & Treatment (`status_apply.ts`, `status_tick.ts`, `status_mutation_helpers.ts`, `world_time_skip.ts`)

1. **`status_apply.ts` (`applyStatusEffect`):**
   - Persist `progressionState` and `baseStatusId` onto `ActiveStatusEffect`.
   - Lookup `def = state.campaign.status[metadata?.baseStatusId ?? effectId]`.
   - Add `allowMultipleInstances?: boolean | undefined` to `ActiveStatusEffectMetadata`; when true, auto-generate deterministic unique `effectId` (`${baseId}#${(statuses?.activeEffects.filter(...).length ?? 0) + 1}`) OR callers pass deterministic instance keys (`affliction:poison:${poisonId}:${globalTurn}:${seq}`) with `baseStatusId: 'poison'`.

2. **`status_mutation_helpers.ts`:**
   - Export `resolveStatusDefForEffect(state, active)` checking `state.campaign.status[active.baseStatusId ?? active.effectId]`.
   - Split `hasPerTurnStatusActivity` vs `getNextStatusProgressionJumpCap`:
     - `hasPerTurnStatusActivity(state, entityId)` returns `true` ONLY when an active non-suspended effect has:
       - `sightAnchoredToEntityId !== undefined`, OR
       - `(def?.perTurnDamage ?? 0) > 0` or `(def?.perTurnHeal ?? 0) > 0`, OR
       - `def?.secondaryTriggerAfterTurns !== undefined && eff.secondaryResolved !== true` (legacy single-stage Console effects, which will jump too once below check triggers `turnsUntilNextCheck <= 1`), OR
       - `eff.progressionState !== undefined && eff.progressionState.stage !== 'recovered' && eff.progressionState.turnsUntilNextCheck <= 1`.
     - Add `getNextStatusProgressionJumpCap(state: Readonly<GameState>, entityId: EntityId): number | undefined`:
       - Computes the minimum across active effects of:
         - For **non-suspended** effects with `progressionState` (`stage !== 'recovered'` and `turnsUntilNextCheck > 1`): `eff.progressionState.turnsUntilNextCheck - 1`? Better yet: `eff.progressionState.turnsUntilNextCheck`! When `advanceActorStatusEffectsByTurns` jumps by `step = min(remaining, minTurnsUntilNextCheck)`, decrementing `turnsUntilNextCheck -= step` brings `turnsUntilNextCheck === 0`, immediately firing `resolveDueProgressionStages` in the same loop iteration with **zero** wasted 1-turn steps!
         - For any **suspended** effect with `progressionState` whose suspending ward (`suspend_status_tag:...`) has finite `duration > 0`: include `ward.duration` so we wake immediately on the exact turn the ward expires!
   - Add two clean Console SPOCs in `status_mutation_helpers.ts`:
     - `purgeStatusEffectsMatchingTag(state, entityId, requiredTag, options?)`
     - `applyTreatmentToStatusEffects(state, entityId, requiredTag, bonus)` (writes `progressionState.treatmentSaveBonus` cleanly).

3. **`status_tick.ts` (`advanceActorStatusEffectsByTurns`):**
   - Clean `O(stages)` loop:
     ```ts
     while (remaining > 0) {
       if (hasPerTurnStatusActivity(nextState, entityId)) {
         nextState = tickActorStatusEffectsSingleTurn(nextState, entityId);
         remaining -= 1;
         continue;
       }
       const jumpCap = getNextStatusProgressionJumpCap(nextState, entityId);
       const step = jumpCap !== undefined ? Math.min(remaining, Math.max(1, jumpCap)) : remaining;
       // 1) Decrement non-suspended effect durations & non-suspended progressionState.turnsUntilNextCheck by `step`.
       // 2) For any effect whose progressionState.turnsUntilNextCheck hits 0 during this jump:
       //    invoke resolveProgressionStageForEffect(nextState, entityId, updatedEffect, def)!
       // 3) Commit updated activeEffects + expiredEffects ('duration' / 'cured'), notifyExpiredStatusEffects.
       remaining -= step;
     }
     ```
   - Inside both `tickActorStatusEffectsSingleTurn` and the bulk step above, when `progressionState` reaches `turnsUntilNextCheck <= 0`:
     - Call `ruleset.resolveStatusProgressionStage?.(nextState, entityId, active, def)` (falling back cleanly to Console-default message if undefined).
     - If `res.outcome === 'resolved_cured'`, move effect to `expiredEffects` with reason `'cured'` (and record in `expiredHistory`).
     - If `res.nextProgressionState`, update the effect in `nextActiveEffects` (ensuring `isPermanent` stays `true` while `stage !== 'recovered'` for open-ended diseases, or adjusting `duration` if `additionalDurationTurns` is returned).
     - If `res.interruptReason` is present and `active.progressionState.interruptsTimeSkip === true`, emit/record a transient turn interrupt note (or return via `world_time_skip.ts` inspection!).

4. **`world_time_skip.ts` (`getLocalHazardStepCap`):**
   - Replace lines 87–95 (`hasActivePerTurnLocalHazard`) and lines 379, 456 (`stepCap = ...`):
     ```ts
     function getLocalHazardStepCap(state: Readonly<GameState>, defaultCap: number): number {
       let cap = defaultCap;
       for (const entityId of state.entities) {
         if (hasPerTurnStatusActivity(state, entityId)) return 1;
         if (getComponent(state, entityId, ComponentType.Wound) !== undefined) return 1;
         if (getComponent(state, entityId, ComponentType.Breath) !== undefined) return 1;
         if (getComponent(state, entityId, ComponentType.Field) !== undefined) return 1;
         const nextStageCap = getNextStatusProgressionJumpCap(state, entityId);
         if (nextStageCap !== undefined && nextStageCap < cap) {
           cap = Math.max(1, nextStageCap);
         }
       }
       return cap;
     }
     ```
   - Track player affliction onset/stage escalation during `advanceWorldTimeBulk` / `advanceWorldTimeBulkAsync` so if `playerId` triggers a damaging/incapacitating stage during a rest/travel jump (`lastCheckTurn === nextState.globalTurn` and `interruptsTimeSkip === true` and `lastOutcome === 'failed' || 'onset'`), `interruptedReason` wakes the player cleanly!

---

### Milestone 230 — Tier 2 D&D 3.5e Core Disease, Poison & Ability-Loss Engine

#### Step 230.1: Shared Ability-Loss SPOC & Natural Healing Gate (`combat/ability_loss_helper.ts`, `magic/rest_recovery.ts`, `combat/maneuver_healing.ts`)

1. **`src/rulesets/dnd35e/combat/ability_loss_helper.ts`:**
   - Single SPOC `applyDnD35eAbilityLossToActor`:
     ```ts
     export interface AbilityLossDelta {
       readonly ability: AbilityId;
       readonly kind: 'damage' | 'drain';
       readonly amount: number;
       readonly minimumScore?: number | undefined;
     }

     export function applyDnD35eAbilityLossToActor(
       state: GameState,
       targetId: EntityId,
       deltas: ReadonlyArray<AbilityLossDelta>,
       options?: {
         readonly killerId?: EntityId | undefined;
         readonly conditionEffects?: Readonly<Record<string, DnD35ConditionEffectDefinition>> | undefined;
       }
     ): {
       readonly state: GameState;
       readonly applied: ReadonlyArray<{ readonly ability: AbilityId; readonly kind: 'damage' | 'drain'; readonly amount: number }>;
       readonly collapseState: AbilityCollapseState;
     }
     ```
   - Calls `applyAbilityScoreLoss` (`abilities.ts`) for each non-null ability, checks `evaluateAbilityCollapseState`, updates `conditions` (`paralyzed` / `unconscious`), adds `ComponentType.Death` if `collapseState === 'dead'` (syncing `syncDnD35eVitalityAfterHpChange`), and handles **CON loss retroactive HP check** cleanly if applicable (`maxHp` drop cannot drop below `fighter.hp` without syncing vitality).
   - Migrate all 5 inline `curAb.damage + amt` callers (`spell_cast_effects.ts:1034`, `strike_declarative_rider_apply.ts:105`, `invariant_enforcement.ts:1156,1460`, `breath_weapon_resolver.ts:591,880`, `strike_on_hit_damage.ts:392`) onto `applyDnD35eAbilityLossToActor`.

2. **Rule keys in `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`:**
   - Add `DND35E_RULE_KEY.PreventNaturalAbilityHealing = 'prevent_natural_ability_healing'` and `DND35E_RULE_KEY.PreventMagicalAbilityHealing = 'prevent_magical_ability_healing'`.
   - Extend `DND35E_IMMUNITY_KEY` with `'disease'` and `'disease:nonmagical'` / `'poison:nonmagical'` constants if missing.

3. **Rest & Healing Gates:**
   - `rest_recovery.ts:192` (`applyEightHourRestToActor`): evaluate `preRestDag = evaluateDnD35eEntityDAG(nextState, actorId)` *before* healing abilities; if any active `ruleOverride` has `prevent_natural_ability_healing === true` (or active affliction with `suppressesNaturalAbilityHealing`), skip decrementing `entry.damage` and log a rest note (`"Natural ability recovery is prevented by an active affliction."`).
   - `maneuver_healing.ts` (`applyDnD35eHealingToActor`): when `opts.sourceKind === 'spell' && opts.spellSubschool?.toLowerCase() === 'healing'`, check active `StatusEffects` for any `progressionState` with locked Mummy-Rot-style healing gate (`healingCasterLevelCheckDc`, unless `unlockTags` already cleared). If locked, require a `d20 + casterLevel` check against `healingCasterLevelCheckDc` (passed via `opts.casterLevel`, or deny/log cleanly). Note: Add optional `casterLevel?: number | undefined` + `casterId?: EntityId | undefined` to `ApplyDnD35HealingOptions`!

#### Step 230.2: Affliction Zod Schemas & Registry Integration (`afflictions/affliction_schemas.ts`, `dnd35e_system.types.ts`, `system_content_files.ts`, `dnd35e_ruleset.ts`, `dnd35e_validator.ts`)

1. **`src/rulesets/dnd35e/afflictions/affliction_schemas.ts`:**
   ```ts
   export const DnD35AfflictionKindSchema = z.enum(['disease', 'poison', 'ravage', 'affliction', 'positoxin']);
   export const DnD35AfflictionMagicClassSchema = z.enum(['ex', 'su', 'sp']);
   export const DnD35AfflictionVectorSchema = z.enum([
     'injury', 'contact', 'inhaled', 'ingested', 'spell', 'swarm', 'environmental', 'aura'
   ]);

   export const DnD35AfflictionAbilityDeltaSchema = z.object({
     ability: AbilityIdSchema,
     dice: z.string().min(1),
     mode: z.enum(['damage', 'drain']).default('damage'),
     secondaryDrainThresholdChance: z.boolean().optional() // e.g., rules option or explicit drain escalation
   });

   export const DnD35AfflictionStageConditionSchema = z.object({
     conditionId: DnD35ConditionIdSchema,
     durationDice: z.string().optional(),
     durationUnit: z.enum(['round', 'minute', 'hour', 'day']).default('round'),
     onlyOnZeroConOrCollapse: z.boolean().optional()
   });

   export const DnD35AfflictionStagePayloadSchema = z.object({
     abilityDeltas: z.array(DnD35AfflictionAbilityDeltaSchema).default([]),
     hpDamageDice: z.string().optional(),
     hpDamageType: z.string().optional(),
     conditions: z.array(DnD35AfflictionStageConditionSchema).default([]),
     /** Optional secondary save to convert damage into drain (e.g., Demon Fever, Slimy Doom, Devil Chills). */
     drainEscalationSave: z.object({
       saveType: z.enum(['fort', 'ref', 'will']).default('fort'),
       dcOffset: z.number().int().default(0),
       requireRepeatSaveOnFail: z.boolean().default(true)
     }).optional(),
     /** Conditional threshold secondary save (e.g., Blinding Sickness: >= 2 Str damage -> second Fort save or permanently blinded). */
     thresholdCheck: z.object({
       triggerAbility: AbilityIdSchema,
       minSingleRollDamage: z.number().int().positive(),
       saveType: z.enum(['fort', 'ref', 'will']).default('fort'),
       onFailConditionId: DnD35ConditionIdSchema,
       permanent: z.boolean().default(true)
     }).optional(),
     preventNaturalAbilityHealing: z.boolean().default(false),
     preventMagicalAbilityHealing: z.boolean().default(false),
     specialHookTag: z.string().optional() // declarative tag for later Pass-2 hooks (e.g. 'shriek_compulsion')
   });

   export const DnD35AfflictionDefinitionSchema = z.object({
     id: z.string().min(1),
     name: z.string().min(1),
     kind: DnD35AfflictionKindSchema,
     magicClass: DnD35AfflictionMagicClassSchema.default('ex'),
     deliveryVectors: z.array(DnD35AfflictionVectorSchema).min(1),
     saveType: z.enum(['fort', 'will', 'ref']).default('fort'),
     defaultDc: z.number().int().min(1),
     /** Incubation (disease/ravage) or Secondary delay (poison: 1 minute = 10 rounds). */
     incubation: z.object({
       mode: z.enum(['immediate', 'dice', 'fixed']).default('immediate'),
       dice: z.string().optional(),
       turns: z.number().int().nonnegative().optional(),
       unit: z.enum(['round', 'minute', 'hour', 'day']).default('day')
     }).default({ mode: 'immediate', turns: 0, unit: 'round' }),
     initialEffects: DnD35AfflictionStagePayloadSchema.optional(),
     periodicEffects: z.object({
       saveOnTrigger: z.boolean().default(true), // false for D&D disease onset (no save at onset!), true for poison secondary & daily disease saves
       intervalDiceOrFixed: z.string().default('1 day'),
       intervalTurns: z.number().int().positive().optional(),
       maxStages: z.number().int().positive().optional(), // 2 for classic 2-stage poison; omitted for open-ended diseases
       payload: DnD35AfflictionStagePayloadSchema
     }),
     recovery: z.object({
       mode: z.enum(['consecutive_saves', 'total_saves', 'magic_only', 'single_stage']).default('single_stage'),
       savesRequired: z.number().int().nonnegative().default(1)
     }),
     cureRequirements: z.object({
       requiredLockTagsFirst: z.array(z.string()).default([]), // e.g. ['lock:curse'] for Mummy Rot
       casterLevelCheckDc: z.number().int().positive().optional(), // Mummy Rot DC 20 CL check
       healingCasterLevelCheckDc: z.number().int().positive().optional(), // Mummy Rot DC 20 CL check for conjuration(healing)
       neutralizeCountsAsSaves: z.number().int().nonnegative().optional(), // 1 for Gripping poison
       spellResistanceFromDc: z.boolean().default(false) // Dragon #322 spell_resistant
     }).default({ requiredLockTagsFirst: [], spellResistanceFromDc: false }),
     targetingAndBypass: z.object({
       requiredTargetTagsAny: z.array(z.string()).optional(),
       bypassImmunityTags: z.array(z.string()).optional(),
       addSourceCharismaToDamage: z.boolean().default(false),
       extraEvilTierBonusDamage: z.number().int().nonnegative().default(0),
       antimagic: z.boolean().default(false)
     }).default({ addSourceCharismaToDamage: false, extraEvilTierBonusDamage: 0, antimagic: false }),
     qualities: z.array(z.string()).default([]), // e.g., ['gripping:2', 'mounting']
     contagious: z.object({
       enabled: z.boolean().default(false),
       vectors: z.array(DnD35AfflictionVectorSchema).default([])
     }).optional(),
     onZeroScoreOrDeath: z.object({
       spawnRaceId: z.string().optional(),
       applyTemplateId: z.string().optional(),
       permanentConditionId: DnD35ConditionIdSchema.optional()
     }).optional(),
     marketPriceGp: z.number().nonnegative().optional(),
     craftDc: z.number().int().positive().optional(),
     description: z.string().default('')
   });
   ```
   - Export `DnD35AfflictionDefinition = z.infer<typeof DnD35AfflictionDefinitionSchema>`.

2. **Schema references & System Content wiring:**
   - Extend `OnHitRiderDescriptorSchema` (`src/rulesets/dnd35e/types/system/base_system.types.ts`) with optional `poisonId?: string` and `diseaseId?: string` (or `afflictionId?: string`), keeping `abilityDamageStat`, `initialDamageDice`, `secondaryDamageDice`, `secondaryDelayRounds` supported cleanly as inline fallback when `afflictionId` isn't specified!
   - Add `hiddenDiseaseIncubation: z.boolean().default(false)` to `DnD35RulesetOptionsSchema` (`base_system.types.ts:309`).
   - Add `diseases: z.record(z.string(), DnD35AfflictionDefinitionSchema).optional().default({})` and `poisons: z.record(z.string(), DnD35AfflictionDefinitionSchema).optional().default({})` to `DnD35SystemContentSchema` AND update `CachedSystemContentEntry`, `isCachedEntryFresh`, and `buildCacheEntry` in `dnd35e_system.types.ts`.
   - Register `{ key: 'diseases', directory: 'diseases' }` and `{ key: 'poisons', directory: 'poisons' }` in `DND35E_SYSTEM_CONTENT_FILES` (`system_content_files.ts`).
   - Update `DnD35eRuleset.getReferenceOptions` (`dnd35e_ruleset.ts:653`) for `kind === 'disease'` and `kind === 'poison'`.
   - Update `validateDnD35eSystemContentIntegrity` (`dnd35e_validator.ts`) for ID parity on `diseases` & `poisons` + dangling `poisonId` / `diseaseId` / `afflictionId` checks across `races`, `feats`, `items`, `spells`.

#### Step 230.3: Core Affliction Immunity, Exposure, Progression & Cure Modules (`src/rulesets/dnd35e/afflictions/`)

1. **`affliction_immunity.ts` (`checkActorAfflictionImmunity`):**
   - Evaluates:
     - `targetingAndBypass.requiredTargetTagsAny` (e.g., Golden Ice only affects `alignment:evil` — non-evil targets are unaffected!).
     - Ability score nullability (`CON === null` grants Fort-save immunity unless `affectsObjects` or `bypassImmunityTags` includes `'construct'` / `'undead'` — e.g., Positoxins affect `type:undead` even with `CON === null`!).
     - `immunities` list & `selfTags` (`immune:*`):
       - Direct tag match (`effect:poison`, `effect:disease`, `poison`, `disease`, `ravage`, `mind_affecting`).
       - **Origin-gated immunity:** `immunity:disease:nonmagical` / `disease:nonmagical` (Monk *Purity of Body*, Shadowcaster *Sustaining Shadow*) blocks **only** when `magicClass === 'ex'` (does **not** block `Contagion` (`sp`) or `Mummy Rot` (`su`)!).
       - **Compound `+`-tag immunity:** Any immunity token containing `+` (e.g. `"effect:poison+vector:inhaled"` on `Necklace of Adaptation`) blocks if and only if **every** term in the compound token matches `afflictionTags` (`['effect:poison', 'vector:inhaled', 'origin:ex', ...]`).
     - Respects `targetingAndBypass.bypassImmunityTags` (e.g., Ravages carry `bypassImmunityTags: ['poison']`, Positoxins carry `['poison', 'undead']`).

2. **`affliction_exposure.ts` (`exposeActorToAffliction`):**
   - Inputs: `{ state, targetId, sourceEntityId?, afflictionId, overrideDc?, vectorOverride?, immediateOnset?, skipInitialSave?, suppressIfAlreadyActive?, forcedSaveRoll?, interaction?, sourcePath?, casterLevel? }`.
   - Resolves `afflictionDef = sysContent.poisons?.[afflictionId] ?? sysContent.diseases?.[afflictionId]`.
   - Checks `checkActorAfflictionImmunity` (plus `Delay Poison` / `Delay Disease` suspending ward tags — if a creature already has `suspend_status_tag:effect:poison`, RAW Delay Poison makes the creature immune to **new** poison damage while active, though we can either track a delayed clock or note temporary suppression cleanly via `ActiveStatusEffect` entering `'suspended'`!).
   - Checks **duplicate disease policy**: if `kind === 'disease'` and `suppressIfAlreadyActive !== false` and target already has an active `progressionState` with `payloadId === afflictionId`, skip duplicate infection (RAW PHB/Rules Compendium). For **poisons** (`kind === 'poison'`), each dose gets a unique instance key (`poison:${afflictionId}:${turn}:${seq}`) so multiple spider bites or coated strikes each resolve independently!
   - Computes effective DC (`overrideDc ?? def.defaultDc`) + `resolveSpecialAbilitySaveDc` if from attacker's special ability (`Ability Focus`).
   - Unless `skipInitialSave === true`: calls canonical `resolveActorSavingThrow` passing `deliveryVector` and `effectTags: [`effect:${def.kind}`, `origin:${def.magicClass}`, `vector:${vector}`, ...]`.
   - On **save failure**:
     - If **Disease / Ravage with `incubation.mode !== 'immediate'` AND `!immediateOnset`** (`Contagion` sets `immediateOnset: true`!):
       - Computes deterministic incubation turns using `rollDeterministicDice` + `turnsPerHour`/`turnsPerDay` helpers (`getEffectiveWorldClockConfig(state)`).
       - Reads `hiddenDiseaseIncubation` option to set `isHiddenUntilOnset` + `diagnosed: false`.
       - Applies permanent-until-resolved `ActiveStatusEffect` (`effectId: 'disease:' + def.id`, `baseStatusId: 'diseased'`, `grantedTags: ['effect:disease', 'origin:' + def.magicClass, ...(def.cureRequirements.requiredLockTagsFirst)]`, `progressionState: { kind: def.kind, payloadId: def.id, stage: 'incubating', stageIndex: 0, turnsUntilNextCheck: incubationTurns, intervalTurns, consecutiveSuccesses: 0, totalSuccesses: 0, recoverySavesRequired: def.recovery.savesRequired, overrideDc: effectiveDc, origin: def.magicClass, deliveryVector: vector, lockedByTags: def.cureRequirements.requiredLockTagsFirst, isHiddenUntilOnset, diagnosed: !isHiddenUntilOnset, interruptsTimeSkip: true }`).
     - If **Poison** (or `immediateOnset === true` disease):
       - Immediately applies `initialEffects` payload via `applyAfflictionStagePayload` (`applyDnD35eAbilityLossToActor`, HP damage, conditions, Mummy Rot lock modifiers / `PreventNaturalAbilityHealing` stat modifier if applicable).
       - Schedules `secondary_pending` (`turnsUntilNextCheck = 10` rounds / `incubation.turns` for 1-minute poison secondary; or `intervalTurns` = 1 day for immediate-onset Contagion disease!).
   - Also supports **natural-1 asymptomatic carrier** optional rule cleanly (`asymptomaticCarrier: true`).

3. **`affliction_progression.ts` (`resolveDnD35eAfflictionStage`):**
   - Called via `RulesetContract.resolveStatusProgressionStage`:
     - **Case `'incubating'` → Onset:**
       - Per D&D 3.5e RAW (`periodicEffects.saveOnTrigger === false` for diseases): **no save**! Automatically applies onset `periodicEffects.payload` via `applyDnD35eAbilityLossToActor`, sets `diagnosed: true`, `isHiddenUntilOnset: false`, logs dramatic `[Affliction Onset]` message (`interruptReason` set for player!), and schedules next daily check (`turnsUntilNextCheck = intervalTurns`, `stage = 'repeating'`, `stageIndex = 1`).
     - **Case `'secondary_pending'` or `'repeating'`:**
       - Re-checks `checkActorAfflictionImmunity` (if creature just transformed into undead/construct or gained `Venom Immunity`, suppresses/resolves cleanly).
       - Consumes `progressionState.treatmentSaveBonus` (`1` use!) by passing `extraModifiers` / situational competence bonus into `resolveActorSavingThrow`, with `deliveryVector` & `effectTags`.
       - **On Save Success:**
         - Increment `consecutiveSuccesses` and `totalSuccesses`.
         - If `maxStages === 2` (2-stage poison) or `(recoveryMode === 'consecutive_saves' && consecutiveSuccesses >= savesRequired)` or `(recoveryMode === 'total_saves' && totalSuccesses >= savesRequired)`:
           - Logs `[Recovery] Creature recovers from <Name>!` and returns `{ outcome: 'resolved_cured' }` (revoking all linked `sourcePath` modifiers & unlinked condition via `onDnD35eStatusEffectExpired`).
         - Otherwise schedules next periodic interval (`turnsUntilNextCheck = intervalTurns`).
       - **On Save Failure:**
         - Reset `consecutiveSuccesses = 0`.
         - If `qualities` includes `'mounting'`, increment `dcEscalationOffset += 2` (capped at `2 * baseDc`).
         - Apply `periodicEffects.payload` (`abilityDeltas`, `hpDamageDice`, `conditions`, `drainEscalationSave`, `thresholdCheck` such as Blinding Sickness ≥ 2 Str damage → Fort save or permanently `blinded`).
         - If `stageIndex + 1 >= maxStages` (e.g., 2-stage poison after secondary damage finishes, with `0` ongoing recovery saves needed), resolve/expire cleanly once secondary resolves (preserving permanent/timed secondary conditions like Drow Poison `unconscious` `2d4 hr` as a separate condition/status!). Otherwise schedule next periodic check.
         - If actor hit `0` ability score (`collapseState`) and `def.onZeroScoreOrDeath` is set (`ghoul_fever` → rise as ghoul or apply template/condition), trigger declarative death/transform outcome!

4. **`affliction_cure.ts` (`cureOrTreatDnD35eAfflictions` + `tryDnD35ePurgeStatusEffect`):**
   - **Unlocking Curse Locks (`remove_curse` / `break_enchantment`):**
     - When `purgeKind === 'curse_unlock'`, searches effects with `lockedByTags` including `'lock:curse'`, rolls `1d20 + casterLevel` vs `casterLevelCheckDc` (e.g. `DC 20` for Mummy Rot). On success, removes `'lock:curse'` from `lockedByTags`!
   - **Curing Magic (`remove_disease` / `neutralize_poison` / `heal`):**
     - Routes through Console `purgeStatusEffectsMatchingTag(state, targetId, requiredTag, { casterLevel, purgeKind })` which invokes `Dnd35eRuleset.tryPurgeStatusEffect`:
       - Checks `lockedByTags` (cannot cure `Mummy Rot` until `'lock:curse'` is cleared!).
       - Checks `spellResistanceFromDc`: rolls `1d20 + casterLevel >= effectiveDc` if Spell-Resistant poison.
       - Checks `neutralizeCountsAsSaves` (`Gripping` poison): decrements required saves instead of instant cure unless exhausted.
       - On cure: returns `{ cured: true }`, which removes status with reason `'cured'` and fires `onDnD35eStatusEffectExpired` (cleaning up modifiers & linked conditions cleanly).
   - **Heal Skill (`dungeon_skill_verbs.ts` `case 'heal'`):**
     - **Stop calling `neutralizePendingSecondaryStatuses` on DC 15 First Aid!**
     - Split cleanly / run both checks on target:
       - Dying/bleeding (`hp < 0`): DC 15 First Aid → stabilize (`isStable: true`) + bleed cure (`HEAL_CURED_LIMP_STATUS_IDS`).
       - Active poison/disease (any `StatusEffects` with `effect:poison` or `effect:disease` lacking active `treatmentSaveBonus`): run `Heal` check (`1d20 + healSkillMod`) vs the affliction's effective DC! On success, call `applyTreatmentToStatusEffects(state, targetId, 'effect:poison' | 'effect:disease', { value: 4, bonusType: 'competence', remainingUses: 1, providerEntityId: actorId })`, plus reveal `diagnosed: true` (if hidden incubation) and message `"Treat Disease/Poison succeeds (+4 competence bonus on next saving throw)!"`.

5. **Call-Site Wiring & Evictions:**
   - `combat_exchange_phases.ts:300` (`resolveNaturalWeaponOnHitRiders`): When `rider.poisonId` or `rider.diseaseId` is present (or `rider.type === 'poison' | 'disease'` with dice/stats), route through `exposeActorToAffliction(...)` instead of the `durationRounds: 10 sickened` stub + raw `resolveSavingThrow`!
   - `weapon_coating_on_hit.ts:120` & `weapon_coating_resolver.ts:144,180`: Route coated strikes and natural-1 mishaps (Reflex DC 15 or Poison Use exempt) through `exposeActorToAffliction` using `coating.poisonId` (falling back to `'black_adder_venom'` or item mapping if legacy save omits `poisonId`).
   - `strike_declarative_rider_apply.ts` & `invariant_enforcement.ts`: Evict `pendingSecondarySave` and `resolveExpiredRavageSecondarySave`; route ravages (`golden_ice_ravage` etc.) through `exposeActorToAffliction`.
   - `spell_cast_effects.ts`: Route `case 'condition'` cure tags (`cureSet`) through `cureOrTreatDnD35eAfflictions` + `removeStatusEffect`, add `afflictionId?: string` / `afflictionChoiceTag?: string` on `contagion`/`poison` spell effect units (calling `exposeActorToAffliction` with spell DC & `immediateOnset: true`!).
   - `dnd35e_dag_adapter.ts`: Ensure conditions/modifiers tied to a **suspended** status effect (e.g., while `Delay Poison` / `Delay Disease` is active) are suppressed cleanly by checking `collectSuspendedStatusSets(statuses.activeEffects)`!

---

### Milestone 231 — Tier 3 Core SRD Content, Bestiary Wiring & Pass-1 Parity

1. **Core SRD Diseases (`public/data/rulesets/dnd35e/diseases/` — 11 files + `golden_ice_ravage`):**
   - `blinding_sickness.json` (Ingested DC 16, `1d3 days`, `1d4 Str` + threshold ≥ 2 Str → Fort DC 16 or permanent `blinded`, 2 consecutive saves)
   - `cackle_fever.json` (Inhaled DC 16, `1 day`, `1d6 Wis`, 2 consecutive saves)
   - `demon_fever.json` (Injury DC 18, `1 day`, `1d6 Con` + `drainEscalationSave` Fort DC 18 or 1 point permanent drain, 2 consecutive saves)
   - `devil_chills.json` (Injury DC 14, `1d4 days`, `1d4 Str`, **3** consecutive saves!)
   - `filth_fever.json` (Injury DC 12, `1d3 days`, `1d3 Dex` + `1d3 Con`, 2 consecutive saves)
   - `mindfire.json` (Inhaled DC 12, `1 day`, `1d4 Int`, 2 consecutive saves)
   - `mummy_rot.json` (Contact DC 16, `su`, `1 minute` incubation [`10` turns!], `1d6 Con` + `1d6 Cha`, `recovery: magic_only`, `requiredLockTagsFirst: ['lock:curse']`, `casterLevelCheckDc: 20`, `healingCasterLevelCheckDc: 20`, `onZeroScoreOrDeath` dust/dead)
   - `red_ache.json` (Injury DC 15, `1d3 days`, `1d6 Str`, 2 consecutive saves)
   - `shakes.json` (Contact DC 13, `1 day`, `1d8 Dex`, 2 consecutive saves)
   - `slimy_doom.json` (Contact DC 14, `1 day`, `1d4 Con` + `drainEscalationSave` Fort DC 14, 2 consecutive saves)
   - `ghoul_fever.json` (Injury DC 12, `1 day`, `1d3 Con` + `1d3 Dex`, 2 consecutive saves, `onZeroScoreOrDeath` ghoul rise note)
   - `golden_ice_ravage.json` (Exalted Ravage replacing bespoke ravage pipeline: `kind: 'ravage'`, `contact`, DC 14, `1d6 Dex` initial / `2d6 Dex` secondary at 10 turns, `targetingAndBypass: { requiredTargetTagsAny: ['alignment:evil'], bypassImmunityTags: ['poison', 'undead'], addSourceCharismaToDamage: true, extraEvilTierBonusDamage: 1 }`)

2. **Core DMG Poisons (`public/data/rulesets/dnd35e/poisons/` — 28 DMG table poisons + monster venoms):**
   - Full DMG Table 3-16 (p. 297): `nitharit`, `sassone_leaf_residue`, `malyss_root_paste`, `terinav_root`, `black_lotus_extract`, `dragon_bile`, `oil_of_taggit`, `arsenic`, `id_moss`, `lich_dust`, `dark_reaver_powder`, `ungol_dust`, `insanity_mist`, `burnt_othur_fumes`, `tiny_centipede_poison`, `small_centipede_poison`, `medium_spider_venom`, `large_scorpion_venom`, `wyvern_poison`, `purple_worm_poison`, `greenblood_oil`, `bloodroot`, `blue_whinnis`, `shadow_essence` (1 Str drain / 2d6 Str), `deathblade`, `drow_poison` (unconscious `1 minute` → `2d4 hours`), `giant_wasp_poison`, `medusa_venom` (1d6 Str / 2d6 Str).
   - Plus `troglodyte_stench_sickness` / bestiary links verified cleanly (`troglodyte_stench` stays `poison` origin with `sickened` `10` rounds — RAW!).

3. **Bestiary Race & Pass-1-Critical Class/Race/Spell/Item Fixes:**
   - **Races:**
     - `wyvern.json` → `poisonId: "wyvern_poison"` (DC 17)
     - `mummy.json` → `diseaseId: "mummy_rot"` (DC 16, `su`)
     - `ghoul.json` → `diseaseId: "ghoul_fever"` (DC 12) + paralysis rider intact
     - `dire_rat.json` & `rat_swarm.json` → `diseaseId: "filth_fever"` (DC 11/12)
     - `giant_spider.json` → `poisonId: "medium_spider_venom"` (size/HD DC override)
     - `giant_centipede.json` → `poisonId: "small_centipede_poison"`
     - `monstrous_scorpion.json` → `poisonId: "large_scorpion_venom"`
     - `medusa.json` → `poisonId: "medusa_venom"`
     - `dwarf.json` → add `+2` racial `StatModifier` on `'saving_throw'` scoped with `effectTagsAny: ['effect:poison']`!
   - **Classes (Pass-1 poison/disease immunity parity):**
     - `monk.json` (`purity_of_body` → `"disease:nonmagical"`, `diamond_body` → `"poison"`), `druid.json` (`venom_immunity` → `"poison"`), `paladin.json` (`divine_health` → `"disease"`), `shadowcaster.json` (`sustaining_shadow` → `"disease:nonmagical"` & `"poison:nonmagical"` instead of blanket immunity!).
   - **Spells & Items:**
     - Create `spells/poison.json` (Cleric 4 / Druid 3, touch attack, Fort DC `10 + SL + ability` or `1d10 Con` initial + `1d10 Con` at 10 rounds using `afflictionId` / `poison` payload!).
     - Update `spells/contagion.json` (uses real SRD disease `blinding_sickness` / `filth_fever` / etc. with `immediateOnset: true` — no incubation!).
     - Update `spells/heal.json` (`curesConditions` adds `'diseased'`).
     - Update `spells/remove_disease.json`, `spells/neutralize_poison.json`, `spells/delay_poison.json`, `spells/delay_disease.json` (canonical `effect:disease` / `effect:poison` tags & `suspend_status_tag:` alignment).
     - Update `items/necklace_of_adaptation.json` (`immunities: ["effect:poison+vector:inhaled", "gas", "suffocation", "drowning"]`), `items/antitoxin.json`, `items/periapt_of_proof_against_poison.json`, `feats/touch_of_golden_ice.json`.
   - **Default Campaign (`public/data/campaigns/default/`):**
     - Ensure at least one dungeon encounter/chest showcases a coated weapon (`drow_poison` or `black_adder_venom`), `antitoxin`, and a diseased/venomous foe (`dire_rat` / `giant_spider`).

---

### Milestone 232 — UI Diagnostics, Blind Incubation Option, Live-Pipeline Tests & SSOT Sync

1. **UI Diagnostics (`src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts` + HUD/Sheet/Tooltip consumers):**
   - `projectDnD35eActiveEffects`:
     - Skip entries where `eff.progressionState?.isHiddenUntilOnset === true && eff.progressionState.diagnosed !== true`.
     - Populate `stageLabel` (`"Incubating"`, `"Secondary in 8r"`, `"Stage 2 • Saves 1/2"`, `"Cursed (Requires Remove Curse)"`), `nextCheckInTurns`, and `lockLabel`.
   - Render `stageLabel` & `lockLabel` subtly in `VitalsCard.tsx`, `inspect_tooltip.ts`, and `DnD35eSheetOverviewCol.tsx` (following clean zero-pill typography).

2. **Authentic Live-Pipeline Test Suite (`tests/dnd35e/afflictions/`):**
   - Every test uses `applyCharacterCreationToPlayer`, chronological `applyLevelUpToActor`, real combat attacks / spell casts / `Heal` verb / `applyEightHourRestToActor` / `advanceWorldTimeBulk`:
     1. **Poison 2-Stage & `O(stages)` Jump:** Wyvern bite (`2d6 Con` initial on failed Fort, 10-round secondary `2d6 Con`), `Delay Poison` freezes countdown mid-rest & resumes after expiry, double spider bite runs two independent poison clocks.
     2. **Coated Weapon & Mishap:** Coating dagger with `drow_poison`, hitting goblin (`unconscious 1m -> 2d4h`), natural-1 mishap without Poison Use triggers self-exposure save.
     3. **Disease Incubation → Onset → Consecutive Recovery & Rest Interruption:** Dire Rat `filth_fever` (`1d3 days` incubation jumped in `O(stages)` without spin-loop, automatic onset `1d3 Dex + 1d3 Con` with no save + interrupts player rest, Heal skill `Treat Disease` grants `+4 competence` on next save, 2 consecutive saves cure; First Aid DC 15 no longer cancels secondary poison).
     4. **Mummy Rot Curse Lock & Healing Gate:** Mummy hit applies `su` Mummy Rot; Monk `Purity of Body` does NOT block it (`su`), `Paladin` `Divine Health` DOES block it; `remove_disease` fails while `'lock:curse'` present; `Conjuration [Healing]` fails DC 20 CL check; `remove_curse` CL 20 unlocks, then `remove_disease` cures!
     5. **Immunity Precision:** `Dwarf` gets `+2` vs poison; `Monk 5` blocks `filth_fever` (`ex`) but not `contagion` (`sp`); `Necklace of Adaptation` blocks `burnt_othur_fumes` (`inhaled`) but NOT `wyvern_poison` (`injury`).
     6. **Ravages & Dripping Decay Hook:** `Touch of Golden Ice` executes via unified affliction pipeline (`alignment:evil` filter, `cha` bonus, `10r` secondary `2d6 Dex`) with zero legacy `resolveExpiredRavageSecondarySave`; `prevent_natural_ability_healing` blocks 8h ability-damage recovery.
     7. **Blind Incubation Toggle & Save/Load Round-Trip:** `hiddenDiseaseIncubation: true` hides incubating Filth Fever in `projectDnD35eActiveEffects` until onset or Heal diagnosis; `JSON.parse(JSON.stringify(state))` round-trip preserves full `progressionState` cleanly.

3. **SSOT & Verification:**
   - Update `docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/MILESTONES.md`.
   - Run `bun scripts/map-codebase.ts` and `./verify.sh` across all 8 stages.

---

## 3. Task-Specific Planning Considerations *(Self-Extending)*

1. **The `world_time_skip.ts` `stepCap = 1` Trap on Multi-Day Disease Incubation:**
   - *Trap:* Before this plan, `hasPerTurnStatusActivity` returned `true` for any unresolved secondary stage, which forced `world_time_skip.ts:379,456` into `stepCap = 1` (43,200 single-turn macro ticks for a 3-day sleep!).
   - *Resolution:* Separating `hasPerTurnStatusActivity` (`turnsUntilNextCheck <= 1` or per-turn DoT/HoT) from `getNextStatusProgressionJumpCap` guarantees `world_time_skip` leaps in full `BULK_CADENCE_STEP_SIZE` strides and lands directly on `turnsUntilNextCheck === 0`.
2. **Multiple Poison Doses vs. Duplicate Disease Exposure (`effectId` Key Collision):**
   - *Trap:* `applyStatusEffect` normally overwrites/extends when `effectId` matches. If two Wyvern bites happen 3 turns apart, overwriting `effectId: 'poison:wyvern_poison'` would erase bite #1's secondary timer!
   - *Resolution:* Diseases use deterministic single key `disease:${id}` (re-exposure while infected skips duplicate disease), whereas poisons create distinct instance keys `poison:${id}:${turn}:${seq}` with `baseStatusId: 'poison'`, preserving independent secondary clocks and letting `purgeStatusEffectsMatchingTag(..., 'effect:poison')` still cure all active poisons at once.
3. **`Delay Poison` Mid-Expiry During `advanceWorldTimeBulk`:**
   - *Trap:* If `Delay Poison` has `50` turns left and an active poison has `4` turns until secondary, jumping `BULK_CADENCE_STEP_SIZE` (`600`) inside one macro step without stopping at ward expiry could mis-attribute turns or miss post-expiry timing.
   - *Resolution:* `getNextStatusProgressionJumpCap` includes any active suspending ward's remaining `duration` whenever at least one suspended `progressionState` exists on the actor — so `advanceWorldTimeBulk` stops cleanly on the exact turn `Delay Poison` expires, unfreezes the poison's `turnsUntilNextCheck`, and jumps 4 turns later to resolve the secondary save accurately!
4. **`DnD35SystemContentSchema` `WeakMap` Cache Staleness (`dnd35e_system.types.ts`):**
   - *Trap:* Adding `diseases` & `poisons` to `DND35E_SYSTEM_CONTENT_FILES` without adding `diseasesRef`/`poisonsRef` to `CachedSystemContentEntry` and `isCachedEntryFresh` would silently return stale cached `DnD35SystemContent` if an editor edits a poison!
   - *Resolution:* Explicitly add `diseasesRef` & `poisonsRef` to `CachedSystemContentEntry`, `isCachedEntryFresh`, and `buildCacheEntry` in Step 230.2.
5. **Conjuration [Healing] CL Check & Ability-Damage Prevention Interactions (`maneuver_healing.ts` & `spell_cast_effects.ts`):**
   - *Trap:* `spell_cast_effects.ts` calls `applyDnD35eHealingToActor` for HP spells like *Cure Light Wounds* and *Heal*, and calls `Heal` spell's condition cures (`Heal` must cure *both* `poison` and `disease`, unlike `Neutralize Poison` or `Remove Disease`). If *Heal* runs HP healing *before* curing Mummy Rot, it could be blocked by Mummy Rot's `healingCasterLevelCheckDc`!
   - *Resolution:* Order `Heal` spell's `cure` effect unit *before* HP restoration (already standard if `condition` unit precedes `heal` — or verify ordering in `spells/heal.json`), while standard `Cure Light/Moderate/Serious/Critical Wounds` run `applyDnD35eHealingToActor` which enforces Mummy Rot's `healingCasterLevelCheckDc` (DC 20 CL check) before restoring any HP!

---

*Awaiting explicit user approval of `./docs/implementation_plan.md` (and confirmation of the 3 Section 0 defaults) before modifying any codebase files in Phase 3.*
