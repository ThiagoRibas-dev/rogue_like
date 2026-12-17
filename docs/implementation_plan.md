# Implementation Plan — Wave 221C Audit Remediation & `UseAbility` Handler Inversion

*Phase 2 Plan (`AGENTS.md`) — Consolidates all findings from the Wave 221C post-implementation audit together with the scoped Cartridge `UseAbility` handler-inversion refactor.*

---

## 1. Objectives & Scope

1. **Invert `IntentType.UseAbility` + Targeting Dispatch (`dnd35e` Cartridge IoC):** Replace the 4 parallel `if/else` prefix & targeting-verb chains duplicated across `dnd35e_turn_budget.ts` (1,334L) and `dnd35e_ruleset.ts` (1,101L) with a single compile-time-enforced `DnD35eUseAbilityHandler` registry, preventing forgotten turn-budget hooks and affordability/energy-cost drift permanently.
2. **Fix All Functional Bugs & Missing Runtime Wiring Identified in the Audit:**
   - Batch 9 (`pact_magic`, `shadow_magic`, `truename_magic`) turn-budget action costs + aimed targeting support.
   - Quicken Power `metaSum.actionOverride` parity across affordability, energy cost, and targeting confirmation.
   - `triggerStatusEffectRelease` + `lethal_interception.ts` execution of `releasePowerId`, `releaseSpellId`, `releaseConditionId`, and `releaseDamageDice`/`releaseDamageType`.
   - Broken stat-target strings: `shadow_magic.ts:243` (`'skill_concentration'` → canonical `'skill:concentration'` + `'skill_all'`) and `pact_magic.ts:153` (`'skill'` → canonical `'skill_all'`).
   - Vestige `companionGrant` spawning & pact-expiry cleanup in `pact_magic.ts` (and removal of the tautological `DEFAULT_BINDER_ABILITY_COOLDOWN_FLOOR > 0` check).
   - Live runtime wiring for all 6 orphan/test-only Wave 221C exports (`canLearnShadowMystery`, `computeShadowcasterPathBonusFeats`, `dismissActorEffect`, `executeActivePerceptionCheck`, `resolveEffectiveScentDetectionRangeFt`, `recordVestigeDisobedience`) and `isFreeXpSource` item-wish activation.
3. **Modularize the 5 Oversized Wave 221C Files (`<= 250L` target, strictly `< 300L` ESLint cap):** Split `pact_magic.ts` (452L), `psionic_focus.ts` (378L), `wish_effect_resolver.ts` (357L), `steal_arcana.ts` (353L), and `taint.ts` (345L) into focused cohesive modules.
4. **Close Remaining Purity, Raw-String, Validator, UI, `default` Campaign Showcase & Audit Catalogue Gaps:**
   - Replace raw static tag/stat/field/ruleKey strings in Wave 221C modules with `DND35E_*` protocol constants.
   - Remove the 2 remaining content-ID leftovers (`ledger_choices.ts:113` `'class:ranger'`, `spell_cast_resolver.ts:334,567` `'metamagic_specialist'`), plus stale JSDoc in `tactical_doctrine.ts:117`.
   - Add remaining `dnd35e_validator.ts` checks (`spellListExpansions`, `skillActionCostOverrides`, `wishDescriptor`, `releasePowerId`/`releaseSpellId`).
   - Render Psionic Focus badge, PLA augmentation `−/+` stepper, and XP cost badge in `DnD35eQuickcastOverlay.tsx` + `dnd35e_quickcast_model.ts`.
   - Update `public/data/campaigns/default/` showcase (`areas.json`, `items.json`, `entities.json`).
   - Update `primitives-cartridge.jsonl` with Wave 221C SPOCs, schemas, `testEvidence`, and new/updated primitive families, regenerate SSOT via `bun scripts/map-codebase.ts`, and re-verify all 8 stages of `./verify.sh` + `validate-audit-catalogue.ts`.

---

## 2. Phase 2 Checklist — Generalization, SPOC, Declarative Purity & Cascading Effects

### 2.1 Re-Evaluating Generalizations Against Concrete Design

| Proposed Generalization | Tier & Boundary | Reuse Contract | Explicit Non-Goals (Where to Stop) | Verdict |
| --- | --- | --- | --- | --- |
| **`DnD35eUseAbilityHandler<TParsed>` Registry** (`ability_dispatch_registry.ts` + `ability_handler.types.ts`) | **Tier 2 Cartridge (`src/rulesets/dnd35e/cartridge/`)** | Every `IntentType.UseAbility` family registers ONE handler owning `parse`, `resolveCostAndPreflight`, `execute`, optional `targetingVerbs`, `resolveTargetedActionCost`, and `executeTargeted`. Both `dnd35e_turn_budget.ts` and `dnd35e_ruleset.ts` delegate exclusively through `findAbilityHandler` / `findAbilityHandlerByTargetingVerb`. | Do **not** push to Tier 1 Console (no second cartridge needs identical sub-dispatch yet). Do **not** absorb `Move`, `MeleeAttack`, `FireAimed`, `CastSpell`, or `Apply` intents (distinct lifecycles). | **Adopt (Tier 2 Cartridge)** |
| **Leaf `action_budget_hydration.ts` Extraction** | **Tier 2 Cartridge (`src/rulesets/dnd35e/cartridge/`)** | Houses pure leaf budget/speed helpers (`hydrateEntityRoundActionBudget`, `isEntityCurrentlyOnTurn`, `computeActorTacticalLandSpeedFt`, `hasEquippedQuickDrawContainer`) imported by combat/magic resolvers without depending on `ability_dispatch_registry.ts` or `dnd35e_turn_budget.ts`. | Do **not** move intent affordability or energy-cost consumption into the leaf module. | **Adopt (Required for `lint:arch` acyclicity)** |
| **Acyclic `triggerStatusEffectRelease` Payload Dispatcher** | **Tier 2 Cartridge (`effect_lifecycle_resolver.ts` + caller callback / `lethal_interception.ts`)** | `effect_lifecycle_resolver.ts` atomically consumes charges/effects and directly resolves leaf-safe payloads (`releaseConditionId`, `releaseDamageDice`/`releaseDamageType`, `bonusHealDice`), while accepting an optional `dispatchSpawned` callback (or returning `spawnedPowerIds`/`spawnedSpellIds` executed by `lethal_interception.ts` via `executePsionicPower` / `executeDnD35eSpellCast` with `bypassCost: true`). | Never import `psionics_resolver.ts` or `spell_cast_resolver.ts` from `effect_lifecycle_resolver.ts` (would introduce a cycle). | **Adopt** |

### 2.2 SPOC & Reuse Table (with Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Round action-budget hydration & on-turn check | **Create (Extract)** `src/rulesets/dnd35e/cartridge/action_budget_hydration.ts` | All 15 combat/magic/cartridge callers + `dnd35e_turn_budget.ts` | Eliminates reverse dependency from resolvers back into `dnd35e_turn_budget.ts`, unlocking acyclic handler inversion |
| `UseAbility` prefix parsing, cost/preflight, execution & targeting confirmation | **Create** `src/rulesets/dnd35e/cartridge/ability_handler.types.ts` + `ability_dispatch_registry.ts` (plus thin grouped handler modules `ability_handlers_magic.ts`, `ability_handlers_tactical.ts`) | `dnd35e_turn_budget.ts` (`evaluateIntentAffordability`, `resolveDnD35eActionEnergyCost`) & `dnd35e_ruleset.ts` (`resolveUseAbility`, `resolveAimedAction`) | **Old-Brain Eviction:** deletes all 4 duplicated `if/else` prefix & targeting-verb chains (~300+ lines removed across both files) |
| Vestige companion spawn & expiry cleanup | **Reuse** `upsertLinkedServantActor` / `spawnSummonedRaceActor` in `companions/companion_spawning.ts` | `pact_magic.ts` (`bindVestige`) & `dnd35e_lifecycle_adapter.ts` (expired bound-vestige pruning) | Prevents bespoke entity-spawning logic inside `pact_magic.ts` |
| Active Spot/Listen perception checks | **Reuse** `executeActivePerceptionCheck` in `skills/perception_check_resolver.ts` | `skill_verbs.ts` (`spot` / `listen` verbs) & `dnd35e_turn_budget.ts` (`Apply` verb action cost via `resolveActiveSkillActionCost`) | Wires orphaned `perception_check_resolver.ts` into live gameplay |
| Wind-adjusted Scent range | **Reuse** `resolveEffectiveScentDetectionRangeFt` in `spatial/sense_resolver.ts` | `spatial/cover_senses.ts` (Scent detection & pinpoint range evaluation) | Eliminates hardcoded flat `scentRangeFt` ignoring wind/conditions |
| Shadowcaster mystery learning gate & path bonus feats | **Reuse** `canLearnShadowMystery` & `computeShadowcasterPathBonusFeats` in `magic/shadow_magic.ts` | `builder/builder_validation.ts` (mystery selection check) & `builder/builder_feats.ts` (Shadowcaster path bonus feat slots) | Eliminates dead export `canLearnShadowMystery` and test-only `computeShadowcasterPathBonusFeats` |
| Manual effect dismissal (`dismissible: true`) | **Reuse** `dismissActorEffect` in `magic/effect_lifecycle_resolver.ts` | Registered `dismiss_effect:<effectId>` handler in `ability_dispatch_registry.ts` | Wires test-only `dismissActorEffect` into live `UseAbility` dispatch |
| Item-triggered Wish (`isFreeXpSource: true`) | **Reuse** `executeWishLikeEffect` in `magic/wish_effect_resolver.ts` | `equipment/item_activation.ts` (when an activated item ability or spell has `wishDescriptor`, passes `isFreeXpSource: true`) | Prevents double-charging or blocking item wishes (e.g. *Ring of Three Wishes*) on caster XP |

### 2.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative / Protocol Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Favored Enemy default owner provenance (`ledger_choices.ts:113`) | `defaultFavoredEnemyOwner ?? 'class:ranger'` | `defaultFavoredEnemyOwner ?? DND35E_SOURCE_PREFIX.FeatureFavoredEnemy` (or derive owner from first class track carrying a `favored_enemy` choice feature, falling back to generic `'feature:favored_enemy'`) | **Yes** |
| Spontaneous metamagic no-time-increase pool (`spell_cast_resolver.ts:334,567`) | Hardcoded `poolComp?.pools['metamagic_specialist']` / `p.label === 'Metamagic Specialist'` | Match any resource pool whose descriptor carries `grantsRuleKey: DND35E_RULE_KEY.SpontaneousMetamagicNoTimeIncrease` or `selfTag: DND35E_TRAIT_TAG.MetamagicSpecialist` (keeping pool ID lookup strictly declarative from actor pools/class features, consuming that matched `poolId`) | **Yes** |
| Concentration, all-skills, saves, silence & condition targets across Batch 6/8/9 | Raw strings `'skill_concentration'`, `'skill'`, `'skill:concentration'`, `'skill_all'`, `'skill_check'`, `'save_all'`, `'max_hp'`, `'dr_amount'`, `'field_silence'`, `'component:verbal'`, `'unconscious'`, `'pact_binding_check'` | Add missing canonical keys to `DND35E_STAT_TARGET`, `DND35E_FIELD_TAG`, `DND35E_COMPONENT_TAG`, `DND35E_CONDITION_ID`, and `DND35E_PACT_KEY` in `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` and import everywhere | **Yes** |

### 2.4 Cascading Effects Matrix & Dependency Plan

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Extract `action_budget_hydration.ts` | 15 combat/magic/cartridge callers update import path directly to `action_budget_hydration.ts` (NOT re-exported through `dnd35e_turn_budget.ts` for internal callers) | `dnd35e_turn_budget.ts` imports leaf helpers cleanly | Register in `docs/ssot/ssot_dnd35e.json` & run `map-codebase.ts` |
| Add `ability_dispatch_registry.ts` + handlers | `dnd35e_turn_budget.ts` & `dnd35e_ruleset.ts` delegate `UseAbility` + targeting confirmation | Existing `UseAbility` & targeting tests must remain 100% green; new `processIntent` tests verify every Batch 9 / Quicken / `dismiss_effect` path | Update `docs/ssot/ssot_dnd35e.json`; verify `lint:arch` = 0 cycles |
| Fix `shadow_magic.ts:243` & `pact_magic.ts:153` stat targets + `companionGrant` | `dnd35e_dag_adapter.ts`, `skill_synergies.ts`, `companion_spawning.ts` | Shadowcaster defensive Concentration rolls now receive `skill:concentration` & `skill_all` bonuses; Binder disobedience penalties now reduce skill checks; bound vestiges with `companionGrant` spawn/clean up companions | Update `m221c_batch9_alternate_magic.test.ts` to assert real skill check reduction & companion spawn |
| Fix `triggerStatusEffectRelease` + `lethal_interception.ts` | `psionics_resolver.ts` / `spell_cast_resolver.ts` (`contingency_psionic`) | `on_lethal_hp_threshold` executes `releasePowerId`/`releaseSpellId` (`bypassCost: true`) and applies `releaseConditionId` / `releaseDamageDice` | Update `m221c_batch8_psionics_and_wish.test.ts` to test live lethal interception executing stored contingent power |
| Modularize 5 >300L files into `<=250L` modules | Importers updated (or original file kept as thin `<=240L` public SPOC importing new internal helper module to preserve existing import paths) | Zero ESLint `max-lines` warnings across all Wave 221C files; zero Knip / orphan export regressions | Register all new helper `.ts` files in `docs/ssot/ssot_dnd35e.json` & regenerate `docs/SSOT_DND35E.md` |
| Validator, UI, `default` campaign & `primitives-cartridge.jsonl` | `dnd35e_validator.ts`, `dnd35e_quickcast_model.ts`, `DnD35eQuickcastOverlay.tsx`, `public/data/campaigns/default/*.json` | `run-validator.ts` validates all 5 campaigns with 0 errors/warnings; Quickcast renders Focus + PLA Aug stepper + XP badge; `validate-audit-catalogue.ts` exits `0` with updated SPOCs/schemas/evidence | Recompute `runtimeFingerprint` LAST after Prettier formatting |

---

## 3. Concrete Step-by-Step Execution Plan

### Step 1 — Extract Leaf `action_budget_hydration.ts` & Build `UseAbility` Handler Registry (Inversion)
1. **Create `src/rulesets/dnd35e/cartridge/action_budget_hydration.ts`** (`<= 190L`):
   - Move `FULL_ROUND_ENERGY_COST`, `isEntityCurrentlyOnTurn`, `hasEquippedQuickDrawContainer`, `hydrateEntityRoundActionBudget`, `computeActorTacticalLandSpeedFt` out of `dnd35e_turn_budget.ts`.
   - Update all 15 internal `src/rulesets/dnd35e/**` callers (`dnd35e_combat_adapter.ts`, `dnd35e_lifecycle_adapter.ts`, `dnd35e_melee_helpers.ts`, `harrier_orders.ts`, `charge_resolver.ts`, `immediate_reactions.ts`, `lethal_interception.ts`, `maneuver_resolver.ts`, `pool_ability_resolver.ts`, `channel_spell.ts`, `counterspell_interrupt.ts`, `pending_reaction_resolver.ts`, `rest_recovery.ts`, `spell_cast_resolver.ts`, `shapeshift.ts`) to import directly from `action_budget_hydration.ts`.
   - Keep re-exports in `dnd35e_turn_budget.ts` ONLY if external tests import them from `dnd35e_turn_budget.ts` (zero cycles because internal resolvers no longer import `dnd35e_turn_budget.ts`).
2. **Create `src/rulesets/dnd35e/cartridge/ability_handler.types.ts`** (`<= 70L`):
   - Define `DnD35eUseAbilityPreflightResult` (`allowed`, `actionCost`, `headText?`, `reason?`, `selfManagedBudget?`, `isFullRoundRequiresZeroMove?`) and `DnD35eUseAbilityHandler<TParsed>` (`id`, `parse`, `targetingVerbs?`, `resolveCostAndPreflight`, `execute`, `resolveTargetedActionCost?`, `executeTargeted?`).
3. **Create focused handler modules (`<= 240L` each) + composition table:**
   - `src/rulesets/dnd35e/cartridge/ability_handlers_magic.ts`: Handlers for:
     - `sla:` (SLA + Meta-SLA preflight, targeting, execution)
     - `psi:` / `pla:` (Psionics + PLA + Metapsionics — **fixes Quicken Power `metaSum.actionOverride`** in BOTH affordability, energy cost, AND targeting confirmation!)
     - `spell_ability:` (Active spell rays)
     - `bind_vestige:` (standard ritual or `:rushed` full-round)
     - `suppress_vestige_sign:` (`swift` action!)
     - `use_vestige_ability:` (reads `ability.actionCost`; if `ability.targetScope !== 'self'`, enters `targetingMode` with verb `DND35E_PACT_KEY.VerbUseVestigeAbility` and executes targeted via `executeTargeted`!)
     - `cast_shadow_mystery:` (reads `mystery.castingTime`; if `mystery.targetScope !== 'self'`, enters `targetingMode` with verb `DND35E_SHADOW_MAGIC_KEY.VerbCastMystery` and executes targeted!)
     - `recite_truename_utterance:` (reads `utterance.speakingTime`; supports `:reversed`, optional target selection via `targetingMode` with verb `DND35E_TRUENAME_KEY.VerbReciteUtterance`, resolving target entity / item at `targetPos`!)
     - `dismiss_effect:` (`standard` action — wires `dismissActorEffect` live!)
     - `dnd35e:lower_spell_resistance` (`standard`), `dnd35e:release_concentration` (`free`), `dnd35e:designate_sanctum` / `dnd35e:clear_sanctum` (`free`), `channel_spell` (`move`).
   - `src/rulesets/dnd35e/cartridge/ability_handlers_tactical.ts`: Handlers for:
     - `charge` (`full_round`, zero move), `item_ability:` (with `selfManagedBudget: true`), `reallocate_points:` (`swift`), `soulmeld:` (teleport targeting), `maneuver:` (personal/stance direct, strike targeting), `harrier_harry` (`swift` + targeting), `dnd35e:command_summon:` (`free` / `move` per summon control rules), `skill:stealth` (`free`), `skill:fast_stealth` (`free`), `shapeshift` (`swift`), `pool:` (`resolveEffectivePoolActionCost` + ally/enemy targeting).
   - `src/rulesets/dnd35e/cartridge/ability_dispatch_registry.ts` (`<= 90L`): Ordered `DND35E_USE_ABILITY_HANDLERS` array, `findDnD35eAbilityHandler(effectId)` (returns `{ handler, parsed }`), and `findDnD35eAbilityHandlerByTargetingVerb(verb)`.
4. **Evict Old-Brain `if/else` chains from `dnd35e_turn_budget.ts` & `dnd35e_ruleset.ts`:**
   - In `dnd35e_turn_budget.ts`:
     - `evaluateIntentAffordability` (`case IntentType.UseAbility`): single ~25-line lookup via `findDnD35eAbilityHandler(intent.effectId)` + `consumeActionCostFromBudget`.
     - Targeting-mode overrides (`L809–817`, `L1080–1087`, `L1121–1129`): single lookup via `findDnD35eAbilityHandlerByTargetingVerb(verb)?.resolveTargetedActionCost?.(...)`.
     - `resolveDnD35eActionEnergyCost` (`case IntentType.UseAbility`): checks `state.pendingSubTargetSelection` OR `state.targetingMode?.active && findDnD35eAbilityHandlerByTargetingVerb(...)` (returns `energyCost: 0` cleanly without hardcoded verb list!), checks `budgetAlreadyMutated`, else calls `handler.resolveCostAndPreflight(...)` and consumes `actionCost` ONLY when `!selfManagedBudget`.
   - In `dnd35e_ruleset.ts`:
     - `resolveUseAbility`: delegates to `findDnD35eAbilityHandler(intent.effectId)`.
     - `resolveAimedAction`: delegates owned targeting verbs to `findDnD35eAbilityHandlerByTargetingVerb(context.verb)?.executeTargeted(...)` (keeping `cast_spell` directly handled since `CastSpell` is its own intent).

### Step 2 — Fix Functional Bugs & Wire All 6 Orphan/Test-Only Exports + Item Wishes
1. **Protocol Constants (`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`):**
   - Add canonical constants for `DND35E_STAT_TARGET` (`SkillConcentration: 'skill:concentration'`, `SkillAll: 'skill_all'`, `SkillCheck: 'skill_check'`, `SaveAll: 'save_all'`, `MaxHp: 'max_hp'`, `DrAmount: 'dr_amount'`, `Attack: 'attack'`, `Damage: 'damage'`, `Ac: 'ac'`, `Initiative: 'initiative'`, `PactBindingCheck: 'pact_binding_check'`), `DND35E_FIELD_TAG.Silence: 'field_silence'`, `DND35E_COMPONENT_TAG.Verbal: 'component:verbal'`, `DND35E_CONDITION_ID.Unconscious: 'unconscious'`, `DND35E_LIFECYCLE_KEY.VerbDismissEffect: 'dismiss_effect'`, `DND35E_PACT_KEY.VerbDisobeyVestige: 'disobey_vestige'`.
   - Replace every raw string flagged in the audit across `pact_magic.ts`, `shadow_magic.ts`, `truename_magic.ts`, `alternate_magic_helpers.ts`, `psionic_focus.ts`, and `taint.ts`.
2. **Fix Buggy `targetStat` Strings & Vestige `companionGrant`:**
   - `shadow_magic.ts`: filter `m.targetStat === DND35E_STAT_TARGET.SkillConcentration || m.targetStat === DND35E_STAT_TARGET.SkillAll`.
   - `pact_magic.ts`: emit `DND35E_STAT_TARGET.SkillAll` (`'skill_all'`) instead of `'skill'` for Poor-Pact disobedience penalties; remove tautological `DEFAULT_BINDER_ABILITY_COOLDOWN_FLOOR > 0`; spawn `vestige.companionGrant` in `bindVestige` via `spawnSummonedRaceActor` (`companions/companion_spawning.ts`) linked with `pact_vestige:<vestigeId>` castId & 24h duration, and prune expired vestige companions when pacts expire in `dnd35e_lifecycle_adapter.ts`.
   - Wire `recordVestigeDisobedience` into the `disobey_vestige:<vestigeId>` handler (or Pact influence check hook) so runtime actors/scripts can trigger Poor-Pact disobedience cleanly (zero test-only exports).
3. **Fix `triggerStatusEffectRelease` + `lethal_interception.ts`:**
   - In `effect_lifecycle_resolver.ts`: execute leaf-safe `tr.releaseConditionId` (via `applyStatusEffect` with `tr.releaseDurationRounds ?? 1`), `tr.releaseDamageDice`/`tr.releaseDamageType` (via `evaluateDiceExpression` logged/applied cleanly or returned in a structured payload), and accept an optional `onSpawnedEffect?: { readonly executePower?: (state: GameState, powerId: string) => GameState; readonly executeSpell?: (state: GameState, spellId: string) => GameState }` callback.
   - In `lethal_interception.ts`: pass `onSpawnedEffect` (or iterate `relRes.spawnedPowerIds` / `relRes.spawnedSpellIds`) to actually manifest/cast triggered contingent powers/spells with `bypassCost: true`! (Verify `lint:arch` remains 0 cycles; if `lethal_interception.ts` cannot import `psionics_resolver.ts` directly without a cycle, check `psionics_resolver.ts` imports first and use a tiny acyclic bridge or `applyResolvedSpellEffectsToTarget` + power unit evaluation.)
4. **Wire Remaining Orphan/Test-Only Exports & Item Wishes:**
   - `canLearnShadowMystery`: call in `builder/builder_validation.ts` (validating newly chosen Shadowcaster mysteries) and test explicitly in `m221c_batch9_alternate_magic.test.ts`.
   - `computeShadowcasterPathBonusFeats`: call in `builder/builder_feats.ts` (`computeLevelUpFeatSlots`) so leveling Shadowcasters receive their earned `floor(distinctPaths / 2)` bonus feat slots automatically when crossing path thresholds.
   - `executeActivePerceptionCheck`: wire `spot` and `listen` verbs in `skill_verbs.ts` (calling `executeActivePerceptionCheck`) and hook `resolveActiveSkillActionCost` for `'spot'` and `'listen'` in `dnd35e_turn_budget.ts` (`case IntentType.Apply`), so *Quick Reconnoiter* works end-to-end via live `Apply` intents!
   - `resolveEffectiveScentDetectionRangeFt`: call inside `spatial/cover_senses.ts` (when computing Scent detection / pinpoint range) so wind direction & downwind/upwind modifiers actually affect live stealth/detection!
   - `isFreeXpSource` item wishes: in `equipment/item_activation.ts`, when an item ability triggers a spell or power carrying `wishDescriptor`, pass `wishRequest: { ..., isFreeXpSource: true }` so *Ring of Three Wishes* / wish items never debit the wielder's XP.
5. **Clean Up Remaining Purity Leftovers:**
   - `progression/ledger_choices.ts:113`: replace `'class:ranger'` fallback with generic `'feature:favored_enemy'`.
   - `magic/spell_cast_resolver.ts:334,567`: resolve the spontaneous-metamagic-no-time-increase pool declaratively by scanning actor resource pools / class feature pool definitions granting `DND35E_RULE_KEY.SpontaneousMetamagicNoTimeIncrease` or `DND35E_TRAIT_TAG.MetamagicSpecialist`, consuming that matched `poolId` instead of hardcoded `'metamagic_specialist'`.
   - `combat/tactical_doctrine.ts:117`: remove stale JSDoc reference to `CANONICAL_TACTICAL_DIALS`.

### Step 3 — Modularize the 5 Oversized New Wave 221C Files (`<= 250L` Each)
Keep each public SPOC file at its existing import path (`<= 240L`) and extract cohesive internal helpers (`<= 240L`) with zero circular dependencies and zero orphan exports:
1. **`pact_magic.ts` (452L → ~220L)** + **`pact_magic_dag.ts` (~180L):** Extract `resolveEffectiveBinderLevel`, `materializeAugmentationModifiers`, `collectActorPactMagicDAGContributions`, and `checkVestigeSpecialRequirements` into `pact_magic_dag.ts` (keeping `bindVestige`, `toggleVestigeSignSuppression`, `recordVestigeDisobedience`, `executeVestigeGrantedAbility` in `pact_magic.ts`).
2. **`psionic_focus.ts` (378L → ~220L)** + **`metapsionic_resolver.ts` (~160L):** Extract `MetapsionicSummary`, `summarizeMetapsionics`, and `resolvePsionicFocusRiders` into `metapsionic_resolver.ts` (updating direct callers cleanly; keeping focus gain/expend/clear/sync in `psionic_focus.ts`).
3. **`wish_effect_resolver.ts` (357L → ~210L)** + **`wish_effect_handlers.ts` (~170L):** Extract the per-kind resolution handlers (`inherent_ability_bonus`, `resurrection`, `planar_transit`, `heal_and_cure`, `grant_stat_bundle`, `restore_spent_xp`) into `wish_effect_handlers.ts`.
4. **`steal_arcana.ts` (353L → ~210L)** + **`steal_arcana_state.ts` (~150L):** Extract `resolveActorStealArcanaCapabilities`, `appendStolenArcanaWithCap`, `pruneExpiredStolenArcana`, `findStolenArcanaEntryForSpellOrPower`, and `consumeStolenArcanaEntry` into `steal_arcana_state.ts`.
5. **`taint.ts` (345L → ~190L)** + **`taint_summary.ts` (~170L):** Extract `TaintSeverityTier`, `ActorTaintThresholds`, `ActorTaintSummary`, `isActorTaintImmune`, `resolveActorTaintSummary`, and `detectActorTaintAura` into `taint_summary.ts` (keeping `applyTaintDelta` mutation & side-effects in `taint.ts`).

### Step 4 — Validator, Quickcast UI, `default` Campaign Showcase & Audit Catalogue Sync
1. **`src/rulesets/dnd35e/dnd35e_validator.ts`:** Add integrity validation for:
   - `feat.spellListExpansions` / `effectBundle.spellListExpansions` (non-empty spell/domain/list references exist in `sys.spells` / `sys.domains` / `sys.classes`);
   - `feat.skillActionCostOverrides` (referenced `skillId` exists in `sys.skills`);
   - `spell.wishDescriptor` & `power.wishDescriptor` (non-empty `options`, unique `option.id`s);
   - `effectLifecycle.triggerRelease.releasePowerId` / `releaseSpellId` (referenced IDs exist in `sys.psionicPowers` / `sys.spells`).
2. **Quickcast UI (`src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts` + `src/rendering/ui/cartridges/dnd35e/DnD35eQuickcastOverlay.tsx`):**
   - Add `readonly xpCost: number;` onto `QuickcastPsionicTile` (0 for PLAs, `powerDef.xpCost` for manifested powers).
   - In `DnD35eQuickcastOverlay.tsx`:
     - Show Focus status badge in the Psionics accordion header (`Focus ${psionics.psionicFocusCurrent}/${psionics.psionicFocusMax}` when `psionicFocusMax > 0`).
     - Render the `− / +` augmentation stepper on `plaTiles` whenever `tile.canAugment` is true (matching `manifestedTiles`).
     - Render an XP badge (`${tile.xpCost} XP`) on psionic tiles when `tile.xpCost > 0`.
3. **`public/data/campaigns/default/` Showcase Updates (`AGENTS.md` §5):**
   - `areas.json`: set explicit `settlementCategoryId` values across showcase hubs (e.g., `safe_hub` already has `small_town`; add `village` / `small_city` on appropriate hub/bastion areas so settlement-size predicates and *Resourceful Buyer* / *Animate City* are live-testable).
   - `items.json`: tag organic food/corpse items with `organic` / `corpse` where applicable and add a showcase recoverable-ammunition item (`ammunitionBreakage`) + showcase magic/psionic/alt-magic items so `default` actively demonstrates Wave 221C features (validate via `run-validator.ts`).
4. **Audit Catalogue & SSOT Sync:**
   - Update `docs/ssot/ssot_dnd35e.json` with every new/split module from Steps 1 & 3, and run `bun scripts/map-codebase.ts` (`0` SSOT parity errors).
   - Update `docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl` to record Wave 221C's new SPOCs, schemas, `runtimeEntryPoints`, `testEvidence`, and closed `missingCapabilities` (and register new families if appropriate for Pact Magic / Shadow Magic / Truenaming / Taint / Wish-like / Settlement Economy without breaking `validate-audit-catalogue.ts` invariants), then recompute `runtimeFingerprint` across `inventory.json`, `primitives-console.jsonl`, and `primitives-cartridge.jsonl` **after** final formatting.

---

## 4. Authentic Live-Pipeline Verification Strategy

Extend the Wave 221C test suites with **real `processIntent` / `dnd35eRulesetContract`** assertions (not just direct helper calls):
1. **`tests/dnd35e/m221c_batch9_alternate_magic.test.ts`:**
   - Drive `bind_vestige:`, `bind_vestige:<id>:rushed`, `suppress_vestige_sign:` (after spending a standard action — proving swift affordability!), `use_vestige_ability:` (targeted enemy via `targetingMode` + `resolveAimedAction`), `cast_shadow_mystery:` (targeted enemy via `targetingMode` + `resolveAimedAction`), `recite_truename_utterance:` (targeted ally/enemy & `:reversed` via `targetingMode` + `resolveAimedAction`) through `evaluateActorIntentAffordability`, `resolveUseAbility`, `resolveAimedAction`, and `resolveActionEnergyCost`.
   - Assert Poor-Pact disobedience penalty reduces actual resolved skill checks (`skill_all`), Shadowcaster defensive Concentration check includes `skill:concentration` bonuses, Vestige `companionGrant` spawns and despawns on expiry, and `canLearnShadowMystery` + `computeShadowcasterPathBonusFeats` execute inside builder validation & level-up feat slot computation.
2. **`tests/dnd35e/m221c_batch8_psionics_and_wish.test.ts`:**
   - Drive Quickened psionic power through BOTH `evaluateActorIntentAffordability`, `resolveActionEnergyCost`, AND targeting confirmation — verifying swift action cost everywhere.
   - Drive `dismiss_effect:<id>` via `IntentType.UseAbility`.
   - Trigger *Contingency (Psionic)* via live `lethal_interception` (`on_lethal_hp_threshold`) and assert the stored `releasePowerId` / `releaseConditionId` actually executes.
   - Verify item-triggered Wish with `isFreeXpSource: true` debits `0` XP.
3. **`tests/dnd35e/m221c_batch6_feats_senses_stances.test.ts`:**
   - Drive `spot` / `listen` via `IntentType.Apply` (`skill_verbs.ts` + `dnd35e_turn_budget.ts`) with *Quick Reconnoiter* (1st free, 2nd move).
   - Verify downwind/upwind Scent range through `cover_senses.ts`.
4. **Add targeted unit test for `ability_dispatch_registry.ts`:** Verify zero prefix collisions and deterministic handler matching across all registered `UseAbility` prefixes.
5. **Run Full Verification Gate:**
   - `bun scripts/map-codebase.ts`
   - `bunx tsc --noEmit`
   - `bun run format:check` / `bun run lint` (0 errors, **0 `max-lines` warnings on any Wave 221C file**)
   - `bun run lint:arch` (0 violations)
   - `bun run lint:deadcode` (Knip clean)
   - `bun scripts/audit-orphan-exports.ts --verbose` (**0 dead and 0 test-only Wave 221C exports**)
   - `bun run scripts/run-validator.ts` (0 errors, 0 warnings across all 5 campaigns)
   - `bun test --timeout 15000 --parallel --no-isolate` (all pass, 0 fail)
   - `bun run build`
   - `bun run scripts/validate-audit-catalogue.ts` (exit 0, `0 open` gaps, `0` freshness errors)

---

## 5. Task-Specific Planning Considerations *(Self-Extending)*

1. **Direct Import Migration for `action_budget_hydration.ts` (`lint:arch`):** All 15 combat/magic callers MUST update their imports directly to `action_budget_hydration.ts` rather than going through a re-export in `dnd35e_turn_budget.ts`, otherwise `dependency-cruiser` will still detect a cycle between `dnd35e_turn_budget.ts` → `ability_dispatch_registry.ts` → `maneuver_resolver.ts` → `dnd35e_turn_budget.ts`.
2. **Preventing `effect_lifecycle_resolver.ts` ↔ `psionics_resolver.ts` Cycles:** Keep `effect_lifecycle_resolver.ts` strictly leaf-level (never importing `psionics_resolver.ts` or `spell_cast_resolver.ts`). Pass the spawned-power/spell executor via callback from `lethal_interception.ts` (verifying `lethal_interception.ts` does not create a cycle with `psionics_resolver.ts` — if it would, evaluate power/spell effect units via the acyclic `spell_cast_effects.ts` / `alternate_magic_helpers.ts` bridge).
3. **Preventing Double Action-Budget Consumption (`selfManagedBudget`):** Handlers whose `execute` internally mutates `actionBudget` (such as `item_ability:`, `bind_vestige:`, `suppress_vestige_sign:`, `use_vestige_ability:`, `cast_shadow_mystery:`, `recite_truename_utterance:`) MUST set `selfManagedBudget: true` (or remove internal consumption and let `dnd35e_turn_budget.ts` be the single consumer). Standardizing on `dnd35e_turn_budget.ts` consuming budget for normal intents while respecting `budgetAlreadyMutated || selfManagedBudget` prevents both double-charging and accidental standard-action charging on free actions.
4. **Deterministic Prefix Ordering in `DND35E_USE_ABILITY_HANDLERS`:** Specific prefixes (`dnd35e:designate_sanctum:`, `channel_spell:`, `bind_vestige:`) must precede any shorter prefix, and `pool:` must remain last before default fallback.
5. **Audit Fingerprint Ordering:** Recompute `runtimeFingerprint` in `inventory.json`, `primitives-console.jsonl`, and `primitives-cartridge.jsonl` as the **very final step** after `bun run format` / `bun run lint` so Prettier never invalidates file hashes.

---

## 6. Re-plan If

- `bun run lint:arch` reports a cycle involving `lethal_interception.ts` ↔ `psionics_resolver.ts` or `ability_dispatch_registry.ts` that cannot be resolved cleanly via `action_budget_hydration.ts` or a leaf callback.
- Any existing `UseAbility` test relies on undocumented `dnd35e_turn_budget.ts` side effects (e.g., `energyCost` quirks in RTwP mode) that conflict with the unified `DnD35eUseAbilityHandler` contract.
- `validate-audit-catalogue.ts` rejects newly added `familyId` entries in `primitives-cartridge.jsonl` due to manifest/inventory cross-checks (in which case update existing families' `spoc`/`schemas`/`runtimeEntryPoints`/`testEvidence`/`missingCapabilities` and document exact schema requirements before adding brand-new family IDs).

---

## 7. Phase 2 Gate — Ready for Approval

Please review `./docs/implementation_plan.md` and confirm if you approve proceeding to **Phase 3 (Implementation)**!
