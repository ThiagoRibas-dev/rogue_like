# Milestone 254e — Phase 2 Implementation Plan
## Tier 1 Social Actions, Companion Stances, AI Mental Breaks, Quests & Event Propagation (`B4`, `B7`, `B10`)

> **Phase:** Phase 2 — Implementation Plan Pass (Solution Space & Concrete Contracts)
> **Milestone:** Milestone 254e (`Task 254e.1` & `Task 254e.2`) in [MILESTONES.md](file:///d:/Projects/Game%20Dev/rogue-like/docs/MILESTONES.md#L3248-L3253)
> **Confirmed Research:** [research_notes.md](file:///d:/Projects/Game%20Dev/rogue-like/docs/research_notes.md)
> **Architectural Mandates:** `AGENTS.md` Rules #16, #17, #21, #22 + **Pre-1.0 No Legacy Fallbacks Rule** (zero `actionId ===` / `bondKind ===` / `breakKind ===` fallback shims; canonical schemas, `DEFAULT_*` definitions, campaign JSONs, and callers updated directly).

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

Every new pure profile module lives in **`src/utils/`** (zero upward imports, zero cycles) so `src/core/`, `src/ai/`, `src/systems/`, `src/rulesets/`, `src/rendering/`, and `src/editor/` all compose downward cleanly. Stateful/orchestration SPOCs live in **`src/systems/`**.

### 1.1 Pure Profile Modules (`src/utils/`) — Step 1 Foundation

#### A. `src/utils/social_action_profiles.ts` *(New — Tier 1 Pure SPOC)*
- **Reuse contract:** Single-point projection of orthogonal behavioral traits from `SocialActionDefinition` (with **zero `def.id ===` fallback table**), plus shared `resolveTargetFeedTags`. Imported by `social_action_executor.ts` and `dialogue.system.ts`.
- **Non-goals:** Does NOT execute ECS mutations or hold a scripting AST; execution lives in the typed strategy maps inside `social_action_executor.ts`.

```ts
export type SocialItemFilterMode = 'any_gift' | 'target_feed_tags';
export type SocialSecretHookAction = 'confront_secret' | 'expose_secret' | 'call_in_hook';
export type SocialMemoryCounterKey = 'timesIntimidated' | 'timesTalked';
export type SocialTamingCheckMode = 'wild_empathy' | 'rear_wild';

export interface SocialTamingBehaviorProfile {
  readonly rulesetCheckMode?: SocialTamingCheckMode | undefined;
  readonly requireRulesetSupport: boolean;
  readonly baseBondGain: number;
  readonly lovedItemBondBonus: number;
}

export interface SocialActionBehaviorProfile {
  readonly actionId: string;
  readonly consumesItemFromInventory: boolean;
  readonly itemFilterMode: SocialItemFilterMode;
  readonly opensGiftPicker: boolean;
  readonly giftAlwaysSucceeds: boolean;
  readonly taming?: SocialTamingBehaviorProfile | undefined;
  readonly secretHookAction?: SocialSecretHookAction | undefined;
  readonly contestPowerAxis?: string | undefined;
  readonly traitModifierKey: string;
  readonly affectsMerchantMarkup: boolean;
  readonly memoryCounterKey?: SocialMemoryCounterKey | undefined;
  readonly triggersReproduction: boolean;
  readonly countsAsPositiveMomentum: boolean;
  readonly replyCategoryOnSuccess: string;
  readonly replyCategoryOnFailure: string;
}

export function resolveSocialActionBehaviorProfile(
  def: Readonly<SocialActionDefinition>
): SocialActionBehaviorProfile {
  const defaultPositive = def.category !== 'coercive' && def.category !== 'hostile';
  return {
    actionId: def.id,
    consumesItemFromInventory: def.consumesItemFromInventory,
    itemFilterMode: def.itemFilterMode ?? 'any_gift',
    opensGiftPicker: def.opensGiftPicker === true,
    giftAlwaysSucceeds: def.giftAlwaysSucceeds === true,
    ...(def.taming !== undefined
      ? {
          taming: {
            ...(def.taming.rulesetCheckMode !== undefined ? { rulesetCheckMode: def.taming.rulesetCheckMode } : {}),
            requireRulesetSupport: def.taming.requireRulesetSupport,
            baseBondGain: def.taming.baseBondGain,
            lovedItemBondBonus: def.taming.lovedItemBondBonus
          }
        }
      : {}),
    ...(def.secretHookAction !== undefined ? { secretHookAction: def.secretHookAction } : {}),
    ...(def.contestPowerAxis !== undefined ? { contestPowerAxis: def.contestPowerAxis } : {}),
    traitModifierKey: def.traitModifierKey ?? def.id,
    affectsMerchantMarkup: def.affectsMerchantMarkup === true,
    ...(def.memoryCounterKey !== undefined ? { memoryCounterKey: def.memoryCounterKey } : {}),
    triggersReproduction: def.triggersReproduction === true,
    countsAsPositiveMomentum: def.countsAsPositiveMomentum ?? defaultPositive,
    replyCategoryOnSuccess: def.replyCategoryOnSuccess ?? 'social_reply',
    replyCategoryOnFailure: def.replyCategoryOnFailure ?? 'social_reject'
  };
}
```

#### B. `src/utils/companion_profiles.ts` *(New — Tier 1 Pure SPOC)*
- **Reuse contract:** Exhaustive behavioral profiles for closed unions `CompanionStance` and `ControllerLinkRole`. Imported downward by `core/ecs/ecs_ownership.ts`, `ai/{companion_targeting,follow,hunt}`, `systems/{ai,companion_commands,labor/settlement,labor/pasture,lifecycle/gestation_egg}`, `rulesets/dnd35e/{command_authority,handle_animal_resolver,companions/command_authority_profile}`, and `rendering/{inspect_tooltip,ui/modals/HomesteadModal,ui/cartridges/dnd35e/DnD35eSheetCompanionsTab}`.
- **Non-goals:** Closed compile-time unions (not open campaign JSON vocabularies); does not touch `companion_targeting.ts` Gambit evaluation (`Keep As-Is`).

```ts
export const DEFAULT_COMPANION_STANCE: CompanionStance = 'defensive';
export const COMPANION_STANCE_ORDER: ReadonlyArray<CompanionStance> = [
  'aggressive',
  'defensive',
  'passive',
  'hold'
];

export type CompanionTargetEngagementMode = 'none' | 'defend_radius' | 'leash_radius' | 'unrestricted';

export interface CompanionStanceProfile {
  readonly stance: CompanionStance;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly uiTone: 'danger' | 'info' | 'neutral' | 'warning';
  readonly verb: 'order_attack' | 'order_defend' | 'order_follow' | 'order_hold';
  readonly dialogueOptionId: string;
  readonly dialogueOptionText: string;
  readonly allowedInCoarseDelegation: boolean;
  readonly initiatesCombat: boolean;
  readonly evaluatesGambits: boolean;
  readonly followsController: boolean;
  readonly followsAcrossAreas: boolean;
  readonly enforcesLeash: boolean;
  readonly restrictsHoldMeleeToReach: boolean;
  readonly allowsMeleeAdvance: boolean;
  readonly targetEngagementMode: CompanionTargetEngagementMode;
  readonly requiresDownTrickToEnterFromCombat: boolean;
  readonly countsAsAggressiveCombatStance: boolean;
  readonly clearsCommandTargetOnEnter: boolean;
  readonly focusTargetPromoteToStance?: CompanionStance | undefined;
}

export interface ControllerLinkRoleProfile {
  readonly role?: ControllerLinkRole | undefined;
  readonly isLivestock: boolean;
  readonly isSettlementResidentRole: boolean;
  readonly isTacticalCompanionEligible: boolean;
  readonly eligibleForSettlementRoster: boolean;
  readonly autoEnrollsOffspringInPasture: boolean;
  readonly countsAsDomesticLivestockBeast: boolean;
  readonly defaultStance: CompanionStance;
  readonly defaultFollowsAcrossAreas: boolean;
  readonly defaultTags: ReadonlyArray<string>;
}
```
Exports: `COMPANION_STANCE_PROFILES`, `resolveCompanionStanceProfile(stance?)`, `resolveCompanionStanceByVerb(verb)`, `CONTROLLER_LINK_ROLE_PROFILES`, `resolveControllerLinkRoleProfile(role?)`.

In `src/ai/companion_targeting.ts`, pair `resolveCompanionStanceProfile` with an exhaustive polymorphic `COMPANION_STANCE_ENGAGEMENT_FILTERS: Readonly<Record<CompanionStance, (ctx) => boolean>>` so `resolveAITarget` invokes `COMPANION_STANCE_ENGAGEMENT_FILTERS[stance](ctx)` directly (zero `if (stance === 'defensive') ... if (stance === 'aggressive')`).

#### C. `src/utils/quest_objective_profiles.ts` *(New — Tier 1 Pure SPOC)*
- **Reuse contract:** Exhaustive metadata profile keyed by `QuestObjectiveType` (`QuestObjective['type']`). Imported downward by `quest.system.ts`, `procedural-quest.system.ts`, `settlement_hubs.ts`, `cohort_demotion_helpers.ts`, `editor/validator/quest.validator.ts`, and `editor/reference_index.ts`.
- **Non-goals:** Pure metadata only (no `GameState` imports); executable objective units stay co-located in `quest.system.ts` and `procedural-quest.system.ts` to prevent cycles. `QUEST_REWARD_APPLIERS` remains untouched (`Keep As-Is`).

```ts
export type QuestObjectiveType = QuestObjective['type'];
export type QuestObjectiveTargetKind = 'entity' | 'item' | 'area' | 'abstract';

export interface QuestObjectiveProfile {
  readonly type: QuestObjectiveType;
  readonly targetKind: QuestObjectiveTargetKind;
  readonly warnIfItemMissingFromLootTable: boolean;
  readonly singleTargetProceduralAmount: boolean;
  readonly canExecuteAtNoticeBoard: boolean;
  readonly noticeBoardActionLabel?: string | undefined;
  readonly noticeBoardActionPriority: number;
  readonly protectsCohortActor: boolean; // true iff targetKind === 'entity'
}
```

### 1.2 Shared Systems SPOCs & Polymorphic Units

#### D. `src/systems/event_propagation.ts` *(New — Tier 1 Event Propagation SPOC for `B10`)*
- **Reuse contract:** Canonical event metadata extractor + area connectivity + template formatting + NPC eligibility + delivery completion + delay countdown shared by `gossip.system.ts`, `knowledge.system.ts`, and `rendering/ui/editor/labs/knowledge_sim_helpers.ts`.
- **Polymorphic design:** Typed `EVENT_PROPAGATION_EXTRACTORS` registry covering `EntityDied`, `SchemeAdvanced`, `RivalryScheduled`, `RivalryResolved`, `AreaRespawned`, and `DeedWitnessed` (plus `registerEventPropagationExtractor` for custom events). Both `gossip.system.ts` and `knowledge.system.ts` call `extractEventPropagationMetadata(event, state)`, permanently eliminating `B10` drift.

#### E. Polymorphic Strategy Maps in `src/systems/social/social_action_executor.ts` & `src/systems/social/social_action_handlers.ts`
To keep `social_action_executor.ts` cleanly scoped and readable (AGENTS.md §8), extract the self-contained polymorphic strategy registries into **`src/systems/social/social_action_handlers.ts`**:
1. **`ITEM_FILTER_STRATEGIES: Readonly<Record<SocialItemFilterMode, SocialItemFilterStrategy>>`** — `{ filterItems(state, targetId, rawGiftable), missingHeadText, missingReason }` (shared by `dialogue.system.ts` beast hub too!).
2. **`SECRET_CATEGORY_HANDLERS: Readonly<Record<SecretCategory, SecretCategoryHandler>>`** — exhaustive over all 6 `SecretCategory` values: `{ resolveScandalTargetFaction, excludeTargetFromWitnesses, applyPostExposeFallout }`.
3. **`SECRET_HOOK_ACTION_HANDLERS: Readonly<Record<SocialSecretHookAction, SecretHookActionHandler>>`** — exhaustive over `'confront_secret' | 'expose_secret' | 'call_in_hook'`: `{ allowsInlineHookBoost, formatHubOptionLabel, execute }`. Reused directly by `dialogue.system.ts` (`formatHubOptionLabel`) so `L309` (`actionDef.id === 'call_in_hook'`) is eliminated!
4. **`resolveSocialCheckStrategy(profile, actionDef, giftAffinity)`** — returns one of 4 self-contained `SocialCheckStrategy` units (`rulesetTamingCheckStrategy`, `giftAffinityCheckStrategy`, `skillOrContestCheckStrategy`, `autoSuccessCheckStrategy`) implementing `resolve(cleanState, plan)`.

#### F. Mental Break SPOC (`B7`) & Stateful `AIBehaviorFn` (`src/types/ai.types.ts`, `thoughts.system.ts`, `ai.system.ts`, `preferences.system.ts`, `friendly_fire.ts`)
- **`src/types/ai.types.ts`**:
  ```ts
  export interface AIBehaviorResult {
    readonly intent: Intent | null;
    readonly state: GameState;
  }

  export type AIBehaviorFn = (
    state: GameState,
    entityId: EntityId,
    params: Readonly<Record<string, unknown>>
  ) => AIBehaviorResult;

  export type StatelessAIBehaviorFn = (
    state: GameState,
    entityId: EntityId,
    params: Readonly<Record<string, unknown>>
  ) => Intent | null;

  export function asStatefulAIBehavior(fn: StatelessAIBehaviorFn): AIBehaviorFn {
    return (state, entityId, params) => ({ intent: fn(state, entityId, params), state });
  }
  ```
- **`src/systems/psychology/thoughts.system.ts`**:
  - Fix `DEFAULT_MENTAL_BREAK_KINDS`:
    - `Berserk`: `aiOverrideBehavior: AIBehaviorKey.Hunt`, `aggroRadiusOverride: MENTAL_BREAK_BERSERK_AGGRO_RADIUS`, `causesRecklessFriendlyFire: true`
    - `Tantrum`: `aiOverrideBehavior: AIBehaviorKey.Hunt`, `aggroRadiusOverride: MENTAL_BREAK_BERSERK_AGGRO_RADIUS`
    - `HideInRoom`: `aiOverrideBehavior: AIBehaviorKey.Flee`, `hpThresholdOverride: MENTAL_BREAK_HIDE_HP_THRESHOLD`
    - `DazeWander`: `aiOverrideBehavior: AIBehaviorKey.Wander`
  - Align `DEFAULT_INSPIRATION_KINDS` to canonical live baseline (`InspiredCraft: 2.0`, `WorkFrenzy: 1.5`, omit `workRateMultiplier` on `InspiredValor`).
  - Export exhaustive `MENTAL_BREAK_CATEGORY_DEFAULTS: Readonly<Record<MentalBreakDefinition['category'], MentalBreakCategoryDefault>>` and SPOC **`resolveMentalBreakExecutionProfile(campaign, breakKind)`** returning `{ behaviorId, params, causesRecklessFriendlyFire }`.
- **`src/systems/ai.system.ts`**:
  - `BEHAVIOR_REGISTRY` holds uniform stateful `AIBehaviorFn` entries (wrapping pure read-only behaviors via `asStatefulAIBehavior`, registering stateful `laborBehavior` and `routineBehavior` directly).
  - Delete `if (entry.behaviorId === AIBehaviorKey.Labor) ... else if (entry.behaviorId === AIBehaviorKey.Routine)` at `L755–765` — single uniform call `const res = behaviorFn(nextState, entityId, params); nextState = res.state; intent = res.intent;`.
  - Replace `L612–643` mental break override with `resolveMentalBreakExecutionProfile(state.campaign, breakKind)` -> `resolveAIBehaviorHandler(profile.behaviorId, state.campaign)` -> stateful `{ intent, state }` propagation!
- **`src/systems/combat/friendly_fire.ts:146`**:
  - Replace `memoryComp?.activeMentalBreak?.kind === CanonicalMentalBreakKind.Berserk` with active expiry check (`expiresAtTurn > (state.globalTurn ?? 0)`) + `resolveMentalBreakExecutionProfile(state.campaign, activeBreak.kind).causesRecklessFriendlyFire`.
- **`src/systems/psychology/preferences.system.ts`**:
  - Empty `DEFAULT_WORK_RATE_CONFIG.inspirationMultipliers: {}` (zero duplication).
  - In `computeFocusWorkRateMultiplier`, resolve `const inspMult = cfg.inspirationMultipliers[kind] ?? resolveInspirationKinds(state.campaign)[kind]?.workRateMultiplier;`.

---

## 2. SPOC, Reuse & Old-Brain Eviction Table

### Execution Order (Step 1 SPOCs First!)
- **Step 1 (Schemas, Constants & Pure SPOCs):** `types/campaign/social.ts`, `types/campaign/vocabularies.ts`, `types/ai.types.ts`, `constants/social.constants.ts`, `constants/ending.constants.ts` (evict `SUCCESSION_KIN_BOND_KINDS`), `utils/social_action_profiles.ts`, `utils/companion_profiles.ts`, `utils/quest_objective_profiles.ts`, `systems/event_propagation.ts`, `systems/social/social_action_handlers.ts`, `systems/social/social_graph.system.ts` (`removeSocialBondsByRoleTags`).
- **Step 2 (Task 254e.1 Callers & Rule #22):** `exclusivity.ts` (`DEFAULT_BOND_TYPES`), `gestation_egg.system.ts` (offspring/parent roleTags), `social_action_executor.ts` (`DEFAULT_SOCIAL_ACTIONS` + `runValidatedAction` + zero `actionId ===`), `dialogue.system.ts` + `DialogueModal.tsx` (generalized gift picker + hook label), `religion.system.ts` (`runValidatedAction` on rival altar takeover), `succession.system.ts` (pure `roleTags` + `resolveBondTypes` + best-priority selection).
- **Step 3 (Task 254e.2 Callers & `B7`/`B10`):** `thoughts.system.ts`, `preferences.system.ts`, `friendly_fire.ts`, `labor.behavior.ts`, `routine.behavior.ts`, `ai.system.ts`, `companion_targeting.ts`, `follow.behavior.ts`, `hunt.behavior.ts`, `ecs_ownership.ts`, `companion_commands.system.ts`, `settlement.system.ts`, `pasture.system.ts`, `dnd35e/{command_authority,handle_animal_resolver,companions/command_authority_profile}`, `rendering/{inspect_tooltip,DnD35eSheetCompanionsTab,HomesteadModal}`, `quest.system.ts`, `procedural-quest.system.ts`, `settlement_hubs.ts`, `cohort_demotion_helpers.ts`, `editor/{validator/quest.validator,reference_index}`, `gossip.system.ts`, `knowledge.system.ts`, `knowledge_sim_helpers.ts`.
- **Step 4 (Campaign JSONs, Prompt Kit, Tests & SSOT):** Update `shroudgarde/{social_actions,bond_types}.json`, add minimal `default/{social_actions,bond_types,mental_break_kinds,inspiration_kinds}.json` showcase, run `bun run generate:prompt-kit`, update `m219b_track_d_overlays_ai_investigation.test.ts:184`, write `tests/systems/m254e_social_ai_quests_propagation.test.ts`, update `docs/ssot/ssot_console.json` + regenerate `docs/SSOT_*.md` + primitive fingerprints, and run 8-stage `.\verify.bat`.

### SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Fallible action transactions (Rule #22) | **Reuse** `runValidatedAction` (`src/systems/effects/action_transaction.ts`) | `social_action_executor.ts` (`B4`), `religion.system.ts` (`offerAtAltarOrShrine` rival takeover) | Gift/hook burn on blocked taming; tribute burn on failed altar conversion |
| Item charge/unit depletion | **Reuse** `consumeItemChargeOrRemove` (`src/systems/inventory/item_charges.ts`) | Already used in `social_action_executor.ts` & `religion.system.ts` (now strictly in `commit`) | Ad-hoc inventory removal |
| Bond registry resolution | **Reuse & Extend** `resolveBondTypes` (`exclusivity.ts`) + **Create** `removeSocialBondsByRoleTags` (`social_graph.system.ts`) | `succession.system.ts`, `social_action_executor.ts`, `reputation.system.ts` | Raw `state.campaign.bondTypes` lookup; hardcoded `break_up` & kin lists |
| Social action trait projection & handlers | **Create** `src/utils/social_action_profiles.ts` + `src/systems/social/social_action_handlers.ts` | `social_action_executor.ts`, `dialogue.system.ts` | 30 `actionId ===` + 3 `SecretCategory` + 2 dialogue ID checks |
| Companion stance & role traits | **Create** `src/utils/companion_profiles.ts` | 15 files across `core/`, `ai/`, `systems/`, `rulesets/dnd35e/`, `rendering/` | 19+ stance branches & 11+ role branches + 3 duplicate UI label tables |
| Mental break execution & reckless escalation (`B7`) | **Create** `resolveMentalBreakExecutionProfile` (`thoughts.system.ts`) | `ai.system.ts`, `combat/friendly_fire.ts` | Unregistered `'berserk'` key; `Tantrum -> wander`; custom breaks ignored in AI/FF |
| Inspiration work-rate multipliers | **Extend** `resolveInspirationKinds` (`thoughts.system.ts`) | `preferences.system.ts`, `inspect_tooltip.ts` | Divergent `DEFAULT_WORK_RATE_CONFIG.inspirationMultipliers` ignoring custom JSON |
| Stateful AI behavior execution | **Extend** `AIBehaviorFn` (`types/ai.types.ts`) + `BEHAVIOR_REGISTRY` (`ai.system.ts`) | `ai.system.ts`, `labor.behavior.ts`, `routine.behavior.ts` | `if (Labor) / else if (Routine)` bypasses; lost state on mental-break overrides |
| Quest objective metadata & execution | **Create** `src/utils/quest_objective_profiles.ts` + co-located `QUEST_RETROACTIVE_PROGRESS_RESOLVERS` & `PROCEDURAL_OBJECTIVE_UNITS` | `quest.system.ts`, `procedural-quest.system.ts`, `settlement_hubs.ts`, `cohort_demotion_helpers.ts`, `quest.validator.ts`, `reference_index.ts` | 6 files duplicating objective taxonomy; `deliver` cohort mismatch; non-civic shift fallthrough |
| Gossip & Knowledge event propagation (`B10`) | **Create** `src/systems/event_propagation.ts` | `gossip.system.ts`, `knowledge.system.ts`, `knowledge_sim_helpers.ts` | Missing `AreaRespawned` & `DeedWitnessed` in knowledge; 6 copy-pasted helpers |

### Old-Brain Eviction Table (No Legacy Fallbacks!)

| Evicted Legacy Code | Replacement |
| --- | --- |
| `SUCCESSION_KIN_BOND_KINDS` (`constants/ending.constants.ts:81–89`) + 13 hardcoded `kind ===` checks in `succession.system.ts:68–79` | Pure `roleTags` lookup via `resolveBondTypes(state.campaign)` (`offspring`, `parent`, `spouse`, `kin`) selecting best priority |
| Singular `SocialActionOpinionOutcomeSchema.removeBondKind` + hardcoded `break_up` array (`social_action_executor.ts:1859`) | Canonical `removeBondKinds` (`zRefArray('bondType')`) + `removeBondRoleTagsAny` (`zTagArray()`) |
| All 30 `actionId ===` / `!==` checks + 3 `chosenSecret.category ===` checks in `social_action_executor.ts` + 2 in `dialogue.system.ts` | Orthogonal fields on `SocialActionDefinitionSchema` + `resolveSocialActionBehaviorProfile` + polymorphic strategy registries |
| `ai.system.ts:614–637` raw `campaign.mentalBreakKinds` & hardcoded `Berserk`/`HideInRoom` branches | `resolveMentalBreakExecutionProfile(state.campaign, breakKind)` + `DEFAULT_MENTAL_BREAK_KINDS` fixed to valid `AIBehaviorKey`s |
| `DEFAULT_WORK_RATE_CONFIG.inspirationMultipliers` duplicate table (`preferences.system.ts:69–72`) | Empty `{}` default; live lookup falls through to `resolveInspirationKinds(state.campaign)[kind]?.workRateMultiplier` |
| Lossy `laborBehavior`/`routineBehavior` stateless wrappers + `if (Labor) / else if (Routine)` bypass in `ai.system.ts:755–765` | Uniform stateful `AIBehaviorFn` (`{ intent, state }`) in `BEHAVIOR_REGISTRY` |
| Duplicate `areAreasConnected`, `formatString`, `getEventIdPlaceholder`, `getEventSourceArea`, `isNPCEligible`, `isItemFullyDelivered` in `gossip.system.ts` & `knowledge.system.ts` | Single `src/systems/event_propagation.ts` SPOC |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Shortcut | Chosen Generic / Polymorphic / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Gift picker routing (`gift` / `give_gift`) | `if (actionDef.id === 'gift')` | `SocialActionDefinition.opensGiftPicker: true` + parameterized `buildProceduralGiftNode(..., giftActionId)` | **Yes** (`shroudgarde#give_gift` & `default#offer_peace_gift` work with 0 `.ts` edits) |
| Feed vs. gift filtering & auto-success | `if (actionId === 'feed_wild_beast')` | `itemFilterMode: 'any_gift' \| 'target_feed_tags'`, `giftAlwaysSucceeds: true` + `ITEM_FILTER_STRATEGIES` | **Yes** |
| Beast taming check & bond gain | `if (actionId === 'wild_empathy' \|\| 'rear_wild_beast')` & 4-ID check | `taming: { rulesetCheckMode?, requireRulesetSupport, baseBondGain, lovedItemBondBonus }` + `rulesetTamingCheckStrategy` | **Yes** |
| Secret & hook actions & fallout | `if (actionId === 'confront_secret' \| 'expose_secret' \| 'call_in_hook')` + `chosenSecret.category ===` | `secretHookAction` + `SECRET_HOOK_ACTION_HANDLERS` + `SECRET_CATEGORY_HANDLERS` | **Yes** |
| Romantic / rival / oath bond severing | `actionId === 'break_up' ? [...] : []` | `onSuccess.removeBondKinds` (`zRefArray('bondType')`) + `onSuccess.removeBondRoleTagsAny` (`zTagArray()`) | **Yes** (works for romantic, rival, ally, oath, household families) |
| Classic contest axis, trait key, trade markup, counters, reproduction, momentum, replies | 12 `actionId ===` checks in `social_action_executor.ts` | `contestPowerAxis`, `traitModifierKey`, `affectsMerchantMarkup`, `memoryCounterKey`, `triggersReproduction`, `countsAsPositiveMomentum`, `replyCategoryOnSuccess`, `replyCategoryOnFailure` | **Yes** |
| Heir succession kinship priority | `SUCCESSION_KIN_BOND_KINDS` & `kind === 'child' \| 'spouse'` | `BondTypeDefinition.roleTags` (`BOND_ROLE_TAG_OFFSPRING`, `BOND_ROLE_TAG_PARENT`, `BOND_ROLE_TAG_SPOUSE`, `BOND_ROLE_TAG_KIN`) via `resolveBondTypes` | **Yes** (`default#sworn_ward` & custom campaign bonds work with 0 `.ts` edits) |
| Mental breaks & reckless FF | `breakKind === CanonicalMentalBreakKind.Berserk` | `MentalBreakDefinition` (`aiOverrideBehavior`, `aggroRadiusOverride`, `hpThresholdOverride`, `causesRecklessFriendlyFire`) + `resolveMentalBreakExecutionProfile` | **Yes** (`default#blood_frenzy` drives AI & FF with 0 `.ts` edits) |
| Inspiration crafting work rate | Hardcoded `DEFAULT_WORK_RATE_CONFIG.inspirationMultipliers` | `InspirationDefinition.workRateMultiplier` via `resolveInspirationKinds` (with `rules.workRate.inspirationMultipliers` as optional campaign override) | **Yes** (`default#artisan_trance` scales work rate with 0 `.ts` edits) |

### Canonical Zod Schema Additions (`mod_manifest_and_schema_meta.test.ts` Safe!)
- **`src/types/campaign/social.ts`**:
  - On `SocialActionOpinionOutcomeSchema`: replace `removeBondKind` with:
    - `removeBondKinds: zRefArray('bondType').optional()`
    - `removeBondRoleTagsAny: zTagArray().optional()`
  - On `SocialActionDefinitionSchema` (all `.optional()`, preserving `.strict()` and existing JSON compatibility):
    - `itemFilterMode: z.enum(['any_gift', 'target_feed_tags']).optional()`
    - `opensGiftPicker: z.boolean().optional()`
    - `giftAlwaysSucceeds: z.boolean().optional()`
    - `taming: z.object({ rulesetCheckMode: z.enum(['wild_empathy', 'rear_wild']).optional(), requireRulesetSupport: z.boolean().default(false), baseBondGain: z.number().int().min(0).default(0), lovedItemBondBonus: z.number().int().min(0).default(0) }).strict().optional()`
    - `secretHookAction: z.enum(['confront_secret', 'expose_secret', 'call_in_hook']).optional()`
    - `contestPowerAxis: z.string().min(1).optional()`
    - `traitModifierKey: z.string().min(1).optional()`
    - `affectsMerchantMarkup: z.boolean().optional()`
    - `memoryCounterKey: z.enum(['timesIntimidated', 'timesTalked']).optional()`
    - `triggersReproduction: z.boolean().optional()`
    - `countsAsPositiveMomentum: z.boolean().optional()`
    - `replyCategoryOnSuccess: z.string().min(1).optional()`
    - `replyCategoryOnFailure: z.string().min(1).optional()`
- **`src/types/campaign/vocabularies.ts`**:
  - On `MentalBreakDefinitionSchema`: add `causesRecklessFriendlyFire: z.boolean().optional()`.
- **Zero uncached `.parse()` in hot loops:** All schema validation stays at campaign load/editor boundaries.

---

## 4. Cascading Effects & Dependency (`lint:arch`) Check

### Exact Planned File Map
- **New Files (5):**
  1. `src/utils/social_action_profiles.ts` *(pure, imports `types/` only)*
  2. `src/utils/companion_profiles.ts` *(pure, imports `types/` & type-only `constants/verbs.constants.ts`)*
  3. `src/utils/quest_objective_profiles.ts` *(pure, imports type-only `types/quests.types.ts`)*
  4. `src/systems/social/social_action_handlers.ts` *(polymorphic item/secret/hook/check handlers)*
  5. `src/systems/event_propagation.ts` *(shared gossip/knowledge event propagation SPOC)*
- **Modified Source Files:**
  - Types & Constants: `src/types/campaign/social.ts`, `src/types/campaign/vocabularies.ts`, `src/types/ai.types.ts`, `src/constants/social.constants.ts`, `src/constants/ending.constants.ts`.
  - Task 254e.1 Systems: `src/systems/social/exclusivity.ts`, `src/systems/social/social_graph.system.ts`, `src/systems/social/social_action_executor.ts`, `src/systems/dialogue.system.ts`, `src/systems/religion.system.ts`, `src/systems/ending/succession.system.ts`, `src/systems/lifecycle/gestation_egg.system.ts`, `src/rendering/ui/modals/DialogueModal.tsx`.
  - Task 254e.2 Systems, AI, Core, Tier 2, Rendering & Editor:
    - `src/systems/psychology/thoughts.system.ts`, `src/systems/psychology/preferences.system.ts`, `src/systems/combat/friendly_fire.ts`, `src/systems/ai.system.ts`, `src/ai/labor.behavior.ts`, `src/ai/routine.behavior.ts`.
    - `src/ai/companion_targeting.ts`, `src/ai/follow.behavior.ts`, `src/ai/hunt.behavior.ts`, `src/core/ecs/ecs_ownership.ts`, `src/systems/companion_commands.system.ts`, `src/systems/labor/settlement.system.ts`, `src/systems/labor/pasture.system.ts`, `src/rulesets/dnd35e/companions/command_authority_profile.ts`, `src/rulesets/dnd35e/command_authority.ts`, `src/rulesets/dnd35e/handle_animal_resolver.ts`, `src/rendering/inspect_tooltip.ts`, `src/rendering/ui/cartridges/dnd35e/DnD35eSheetCompanionsTab.tsx`, `src/rendering/ui/modals/HomesteadModal.tsx`.
    - `src/systems/quest.system.ts`, `src/systems/procedural-quest.system.ts`, `src/systems/labor/settlement_hubs.ts`, `src/systems/macro/cohort_demotion_helpers.ts`, `src/editor/validator/quest.validator.ts`, `src/editor/reference_index.ts`.
    - `src/systems/gossip.system.ts`, `src/systems/knowledge.system.ts`, `src/rendering/ui/editor/labs/knowledge_sim_helpers.ts`.
- **Campaign JSONs & Scripts:**
  - `public/data/campaigns/shroudgarde/social_actions.json` (`give_gift` → `"opensGiftPicker": true`).
  - `public/data/campaigns/shroudgarde/bond_types.json` (add canonical `"bond_polarity:positive"`/`"negative"`, `"kin"`, `"spouse"` to `friend`/`romance`/`spouse`/`rival`/`kin`).
  - **Minimal `default` Showcase (4 optional files):**
    - `public/data/campaigns/default/social_actions.json`: `offer_peace_gift` (`opensGiftPicker: true`, `consumesItemFromInventory: true`, `onSuccess: { removeBondRoleTagsAny: ["bond:rival"] }`).
    - `public/data/campaigns/default/bond_types.json`: `sworn_ward` (`roleTags: ["bond_polarity:positive", "kin", "offspring"]`).
    - `public/data/campaigns/default/mental_break_kinds.json`: `blood_frenzy` (`category: "extreme"`, `aiOverrideBehavior: "hunt"`, `aggroRadiusOverride: 10`, `causesRecklessFriendlyFire: true`).
    - `public/data/campaigns/default/inspiration_kinds.json`: `artisan_trance` (`category: "craft"`, `workRateMultiplier: 1.75`).
  - `scripts/generate-ai-prompt-kit.ts` (update `social_actions.json` cross-reference doc row + regenerate `ai-prompt-kit`).
  - `docs/ssot/ssot_console.json` (+ `bun scripts/map-codebase.ts` + `bun scripts/recompute-primitive-fingerprints.ts`) + `docs/MILESTONES.md`.
- **Dependency (`lint:arch`) Safety:** Zero cycles; `src/utils/*` imports only `types/` and type-only `constants/`; `src/core/ecs/ecs_ownership.ts` imports downward into `src/utils/companion_profiles.ts`; `src/editor/*` imports downward into `src/utils/quest_objective_profiles.ts`; `src/systems/event_propagation.ts` imports only `core/ecs/ecs_core.ts` and `types/*`.
- **Save-Schema Parity:** Zero breaking save changes (all new schema fields live on `CampaignData` definitions).

---

## 5. Authentic Live-Pipeline Test Strategy

1. **Update 1 Existing Test Signature:**
   - `tests/systems/m219b_track_d_overlays_ai_investigation.test.ts:184` — update `registerAIBehaviorHandler` test callback to return `{ intent, state }`.
2. **New Authentic Live-Pipeline Suite: `tests/systems/m254e_social_ai_quests_propagation.test.ts`** (loading real `default`, `shroudgarde`, and `dnd35e-crypt` campaigns from disk via `loadCampaignFromDisk`, exercising live `executeSocialAction`, `buildProceduralHubDialogueTree`, `offerAtAltarOrShrine`, `listEligibleSuccessors`, `processAITurn`, `isActorRecklessOverrideActive`, `computeFocusWorkRateMultiplier`, `grantQuest`, `executeCivicShiftOrPerformance`, `processKnowledgePropagationEvents`, and `deliverPendingKnowledgeToArea`):
   - **Test 1 — `B4` Rule #22 Social Action Hardening (`Validate → Execute → Commit`):**
     - Blocked `wild_empathy` (Fighter without capability) carrying a gift + inline hook leaves BOTH the inventory item AND the hook untouched (`outcome: 'blocked'`).
     - Custom social action combining `consumesItemFromInventory: true` + `taming: { rulesetCheckMode: 'wild_empathy', requireRulesetSupport: true }` preserves both item and hook on blocked check, AND consumes them when allowed (even on a failed roll).
   - **Test 2 — Religion Rival-Altar Takeover Rule #22:**
     - `offerAtAltarOrShrine` against a rival altar where `convertRivalAltarOrShrine` returns `converted: false` (e.g., deity forbids takeover or same deity tag) preserves the sacred tribute item in inventory; when conversion succeeds, the item is consumed.
   - **Test 3 — "New Content Mod" Social Actions, Gift Picker (`shroudgarde` & `default`), Bond Role-Tag Removal & Heir Succession:**
     - `shroudgarde`'s `give_gift` and `default`'s `offer_peace_gift` BOTH open gift picker branches in `buildProceduralHubDialogueTree` with `actionId: 'give_gift'` / `'offer_peace_gift'`.
     - Executing `default`'s `offer_peace_gift` consumes a gift AND removes a `'rival'` bond via `removeBondRoleTagsAny: ['bond:rival']`.
     - Executing `break_up` removes Shroudgarde's custom `'romance'` bond (`bond:romantic`) alongside default romantic bonds.
     - `default`'s `sworn_ward` (`roleTags: ['bond_polarity:positive', 'kin', 'offspring']`) surfaces in `listEligibleSuccessors` with Priority 1 (`Child`), ahead of `spouse` (Priority 2) and `kin` (Priority 3), even when bonds are attached in reverse array order — zero hardcoded `bondKind` strings!
   - **Test 4 — `B7` Mental Breaks (`Tantrum`, Custom `blood_frenzy`), Custom `artisan_trance` Inspiration & Stateful `BEHAVIOR_REGISTRY`:**
     - Actor with active `CanonicalMentalBreakKind.Tantrum` placed near a hostile chooses a `MeleeAttack`/`Move` hunt intent (NOT `wanderBehavior`).
     - Actor with `default`'s custom `blood_frenzy` (`aiOverrideBehavior: 'hunt'`, `causesRecklessFriendlyFire: true`) hunts via AI override AND sets `isActorRecklessOverrideActive(...) === true` (and returns `false` once expired!).
     - Actor with `default`'s custom `artisan_trance` (`workRateMultiplier: 1.75`) scales `computeFocusWorkRateMultiplier` by `1.75x`.
     - Custom stateful behavior registered via `registerAIBehaviorHandler` mutates `GameState` and persists through `processAITurn`.
   - **Test 5 — Companion Stances/Roles, Quest Objectives & `B10` Gossip/Knowledge Parity:**
     - `resolveCompanionStanceProfile` & `resolveControllerLinkRoleProfile` drive `hold` cross-area exclusion (`shouldControlledEntityFollowAcrossAreas`), `passive` Gambit gating, and `livestock` exclusion from tactical companions & settlement rosters.
     - `executeCivicShiftOrPerformance` rejects a `'kill'` quest without advancing `globalTurn` or crediting progress, while `'deliver'` / `'work_shift'` / `'skill_performance'` work as expected.
     - `processKnowledgePropagationEvents` + `deliverPendingKnowledgeToArea` propagate BOTH `AreaRespawned` and `DeedWitnessed` with exact resolved `{eventId}` and `sourceAreaId` matching `gossip.system.ts` (`B10`).

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Gift Actions & `onSuccess` Bond Grants/Removals (`social_action_executor.ts:1805–1865`):**
   - *Trap:* Currently `if (actionDef.consumesItemFromInventory && giftAffinity !== undefined)` skips `applySocialActionOutcomeEffects` completely, silently ignoring `onSuccess.addBond` (on `shroudgarde#give_gift`) and `onSuccess.removeBondRoleTagsAny` (on `default#offer_peace_gift`).
   - *Resolution:* Keep gift-affinity axis/opinion math inside the gift branch (no double-counting `gift`'s affection delta), and extract `applySocialActionBondOutcomeEffects(state, targetId, initiatorId, outcomeSpec)` so bond additions/removals execute for **every** action (including gift actions!) when `actionSucceeded` (or `onFailure` on failure).
2. **`exactOptionalPropertyTypes: true` & Schema Meta Enforcement (`mod_manifest_and_schema_meta.test.ts`):**
   - *Trap:* Adding raw `z.array(z.string())` for bond references or tag arrays fails `tests/editor/mod_manifest_and_schema_meta.test.ts`, and assigning `undefined` to optional properties fails `tsc`.
   - *Resolution:* Use `zRefArray('bondType')` for `removeBondKinds` and `zTagArray()` for `removeBondRoleTagsAny`, update `src/editor/reference_index.ts:182` to map `removeBondKinds` → `'bondType'`, and use conditional spreads everywhere (`...(x !== undefined ? { x } : {})`).
3. **`runValidatedAction` Blocked vs. Failed-Roll Transaction Semantics:**
   - *Trap:* Treating a failed Diplomacy/Intimidate roll as `success: false` inside `runValidatedAction` would skip `commit`, leaking infinite free retries without patience/cooldown/hook expenditure!
   - *Resolution:* Inside `executeSocialAction`, `runValidatedAction`'s `execute` returns `success: checkRes.allowed` (aborts `commit` ONLY when blocked, fixing `B4`), while forwarding `checkRes.actionSucceeded` into `commit` and the outer `ExecuteSocialActionResult`.
4. **Protocol Prefix Lint & Bond Role-Tag Constants:**
   - *Trap:* ESLint `no-restricted-syntax` flags inline protocol prefix strings in `src/`, and `resolveKinBondLabel` previously returned on first matching bond regardless of priority.
   - *Resolution:* Define all canonical bond role-tag constants (`BOND_ROLE_TAG_OFFSPRING = 'offspring'`, `BOND_ROLE_TAG_PARENT = 'parent'`, `BOND_ROLE_TAG_SPOUSE = 'spouse'`, `BOND_ROLE_TAG_ROMANTIC = 'bond:romantic'`, `BOND_ROLE_TAG_ALLY = 'bond:ally'`, `BOND_ROLE_TAG_RIVAL = 'bond:rival'`, `BOND_ROLE_TAG_FAMILY = 'bond:family'`) once in `src/constants/social.constants.ts` and import them everywhere; iterate ALL bonds in `resolveKinBondLabel` tracking the minimum `priority` (Child=1 < Spouse=2 < Kin=3).
5. **Preserving Ergonomic Direct Callers When Promoting `AIBehaviorFn` to Stateful:**
   - *Trap:* `huntBehavior`, `fleeBehavior`, `followBehavior`, `wanderBehavior` are called directly in `ai.system.ts:598` (forced flee) and `follow.behavior.ts:151` (`syncShareInitiativeCompanionsOnMove`) expecting `Intent | null`.
   - *Resolution:* Keep those pure read-only functions typed as `StatelessAIBehaviorFn` (`Intent | null`) and register them in `BEHAVIOR_REGISTRY` via `asStatefulAIBehavior(fn)`. Only `laborBehavior` and `routineBehavior` (which genuinely mutate state) are direct stateful `AIBehaviorFn`s returning `{ intent, state }`.
