# Milestone 254e — Phase 1 Research Notes
## Tier 1 Social Actions, Companion Stances, AI Mental Breaks, Quests & Event Propagation (`B4`, `B7`, `B10`)

> **Phase:** Phase 1 — Research Pass (Problem Space & Codebase Discovery)
> **Milestone:** Milestone 254e (`Task 254e.1` & `Task 254e.2`) in [MILESTONES.md](file:///d:/Projects/Game%20Dev/rogue-like/docs/MILESTONES.md#L3248-L3253)
> **Permanent Audit Reference:** [PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md](file:///d:/Projects/Game%20Dev/rogue-like/docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md)
> **Architectural Mandates:** `AGENTS.md` Rules #16, #17, #21, #22 + **Pre-1.0 No Legacy Fallbacks Rule** (evict all `actionId ===` / `bondKind ===` / `breakKind ===` fallback shims; fix canonical schemas, shipped `DEFAULT_*` tables, campaign JSONs, and downstream callers/tests directly).

---

## Phase 1 Research Checklist

- [x] **Console-First Composition & Anti-Silo Trade-Off Check** (§1)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (§2)
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check ("New Content Mod" Litmus Test)** (§3)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (§4)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (§5 — 5 domain-specific questions investigated & resolved)

---

## 1. Console-First Composition & Anti-Silo Decision Table

Milestone 254e operates almost entirely inside **Tier 1 Core Console** (`src/utils/`, `src/systems/`, `src/ai/`, `src/core/`, `src/types/`, `src/constants/`), with light downward consumption by **Tier 2 Cartridge** (`src/rulesets/dnd35e/`), **Rendering** (`src/rendering/`), and **Editor** (`src/editor/`).

### Architectural Layering (`lint:arch` / `.dependency-cruiser.cjs`)
Verified against [.dependency-cruiser.cjs](file:///d:/Projects/Game%20Dev/rogue-like/.dependency-cruiser.cjs):
- `src/ai/` and `src/systems/` mutually reference each other (`ai.system.ts` imports 10 modules from `src/ai/*`, while `src/ai/*` imports 15+ modules from `src/systems/*`).
- `src/core/ecs/ecs_ownership.ts` imports ONLY `src/types/*` and `./ecs_world_storage.ts` — it must never import `src/systems/` or `src/ai/`.
- `src/utils/` has `no-circular-in-foundation-and-cartridges` enforcement and is safely imported downward by `core/`, `ai/`, `systems/`, `rulesets/`, `rendering/`, and `editor/`.

### Generalization & Anti-Silo Decision Table

| Feature / Silo | Candidate Tier 1 Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| 34 hardcoded `actionId ===` & `SecretCategory` checks in `social_action_executor.ts` + 2 in `dialogue.system.ts` | Pure `src/utils/social_action_profiles.ts` (`resolveSocialActionBehaviorProfile`) + polymorphic `SECRET_HOOK_ACTION_HANDLERS`, `SECRET_CATEGORY_HANDLERS`, `ITEM_FILTER_STRATEGIES`, `SocialCheckStrategy` | Unblocks modded social actions (`shroudgarde/social_actions.json#give_gift`, feat-granted `grantedSocialActions`, custom blackmail/taming actions) across both Classic & D&D 3.5e with zero `.ts` edits | **Boundary:** Do NOT build a generic scripting VM or arbitrary expression AST inside `SocialActionDefinition`. Keep orthogonal, finite behavioral trait fields + closed exhaustive strategy registries | **Generalize in Tier 1** |
| Blocked gift/hook burn (`B4`) & rival-altar offering burn (`religion.system.ts:1027`) | Reuse M254b Tier 1 **`runValidatedAction`** (`src/systems/effects/action_transaction.ts`) + M254a **`consumeItemChargeOrRemove`** (`src/systems/inventory/item_charges.ts`) | Eliminates copy-pasted ad-hoc validate/commit blocks; structurally guarantees zero resource loss on blocked/failed fallible sub-resolvers | **Boundary:** `executeSocialAction` must distinguish *blocked* (`allowed: false` -> abort commit) from *failed roll* (`allowed: true, actionSucceeded: false` -> commit patience, cooldown, `onFailure`, and spent hook) | **Reuse existing Tier 1 SPOC** |
| Hardcoded kin/spouse strings in `succession.system.ts:53–87` & `SUCCESSION_KIN_BOND_KINDS` | Reuse **`resolveBondTypes`** (`src/systems/social/exclusivity.ts:343`) + canonical `BOND_ROLE_TAG_*` constants (`offspring`, `parent`, `spouse`, `kin`, `bond:romantic`) | Eliminates `bondKind ===` string lists in `succession.system.ts` AND enables tag-driven romantic bond breakup; matches existing `reputation.system.ts:460` SPOC | **Boundary:** Do not create a second bond registry; enrich `DEFAULT_BOND_TYPES` + `shroudgarde/bond_types.json` + `gestation_egg.system.ts` directly | **Reuse & extend Tier 1 SPOC** |
| 19+ `CompanionStance` & 11+ `ControllerLinkRole` checks across `core/`, `ai/`, `systems/`, `dnd35e/`, `rendering/` | Pure **`src/utils/companion_profiles.ts`** (`COMPANION_STANCE_PROFILES`, `CONTROLLER_LINK_ROLE_PROFILES`, `resolveCompanionStanceProfile`, `resolveControllerLinkRoleProfile`) | Single source of truth for AI targeting/following/leashing, cross-area migration (`ecs_ownership.ts`), authority profiles, settlement rosters, pasture enrollment, and UI labels/tones | **Boundary:** Keep `CompanionStance` and `ControllerLinkRole` as closed finite enums (not open campaign vocabularies) to avoid save/AI complexity; keep Gambit interpreter in `companion_targeting.ts` untouched (`Keep As-Is`) | **Generalize in `src/utils/`** |
| Broken Mental Break dispatch (`B7`), inspiration multiplier drift, & lossy stateless `AIBehaviorFn` (`Labor`/`Routine` bypass) | **`resolveMentalBreakExecutionProfile`** in `thoughts.system.ts` + `causesRecklessFriendlyFire` schema trait + stateful **`AIBehaviorFn`** (`{ intent, state }`) in `src/types/ai.types.ts` | Fixes `Tantrum -> wander` bug, makes custom `mentalBreakKinds` & `inspirationKinds` work end-to-end (AI, friendly fire, work rate), and lets `registerAIBehaviorHandler` override/mutate state uniformly for all behaviors | **Boundary:** Keep read-only built-in behaviors (`hunt`, `flee`, `follow`, `ranged`, `spell`, `wander`) clean via `asStatefulAIBehavior(...)` wrapper so direct unit callers (`syncShareInitiativeCompanionsOnMove`, forced flee) stay ergonomic; keep Utility curves & considerations untouched (`Keep As-Is`) | **Generalize in Tier 1** |
| `QuestObjective.type` re-derived across 6 files (runtime + editor + cohort demotion) | Pure **`src/utils/quest_objective_profiles.ts`** (`QUEST_OBJECTIVE_PROFILES`) + co-located polymorphic runtime maps (`QUEST_RETROACTIVE_PROGRESS_RESOLVERS`, `PROCEDURAL_OBJECTIVE_UNITS`) | Keeps `quest.system.ts`, `procedural-quest.system.ts`, `settlement_hubs.ts`, `cohort_demotion_helpers.ts`, `quest.validator.ts`, and `reference_index.ts` guaranteed in sync with zero circular imports | **Boundary:** Do NOT refactor `QUEST_REWARD_APPLIERS` (`Keep As-Is`) and do NOT merge `quest.system.ts` and `procedural-quest.system.ts` (avoid cycle) | **Split pure metadata (`src/utils/`) + co-located handlers** |
| Duplicated & drifted event propagation in `gossip.system.ts` vs `knowledge.system.ts` (`B10`) + editor lab | **`src/systems/event_propagation.ts`** (`extractEventPropagationMetadata`, `areAreasConnected`, `formatPropagationTemplate`, `isPropagationNpcEligible`, `isPropagationItemFullyDelivered`, `tickPendingPropagationDelays`) | Fixes `B10` (`knowledge.system.ts` dropping `AreaRespawned` & `DeedWitnessed` IDs and source areas) and deletes ~130 lines of verbatim duplication + aligns editor lab (`knowledge_sim_helpers.ts`) | **Boundary:** Keep `investigation.system.ts` separate (it uses distinct `{field}` reflection for detective clue events, not `{eventId}` rumor/knowledge propagation) | **Extract Tier 1 SPOC** |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

### 2.1 Task 254e.1 — Social Actions, Dialogue, Religion & Succession

1. **[social_action_executor.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/social/social_action_executor.ts) (30 `actionId` checks + 3 `chosenSecret.category` checks + `B4` Rule #22 violation):**
   - **Item filtering & messaging (L1553–1588):** `actionId === 'feed_wild_beast'` (3 sites) filters inventory by `tamingProfile.feedTags ?? ['food', 'edible']` and customizes `'No Food'` / missing-food copy.
   - **Inline hook guard (L1622):** `actionId !== 'call_in_hook'` skips inline-hook consumption when the action itself calls in a primary hook.
   - **Ruleset taming check routing (L1638–1690):** `actionId === 'wild_empathy' || actionId === 'rear_wild_beast'` (4 checks) picks `mode`, hard-blocks `'wild_empathy'` if ruleset lacks `resolveTamingCheck`, and falls back to `d20 >= 10` for `'rear_wild_beast'`.
   - **Gift auto-success (L1691):** `actionId === 'feed_wild_beast' ? true : giftAffinity !== 'disliked'`.
   - **Classic contest power axis (L1774–1779):** `actionId === 'intimidate'` (`fear`) vs `actionId === 'persuade'` (`respect`); plus L1706 passes raw `actionId` to `resolveSocialTraitBonus`.
   - **Multi-bond removal (L1859):** `actionId === 'break_up' ? ['courting', 'lover', 'spouse', 'consort', 'concubine'] : []` (only existed because `SocialActionOpinionOutcomeSchema` had singular `removeBondKind`).
   - **Secret & hook outcomes (L1868–2059):** `actionId === 'confront_secret'`, `'expose_secret'`, `'call_in_hook'`, plus **3 `chosenSecret.category ===` checks** (`L1904` `'crime'` scandal faction, `L1916` `'exclusivity_breach'` witness exclusion, `L1923` `'exclusivity_breach'` partner fallout).
   - **Reproduction & beast taming progression (L2062–2109):** `actionId === 'spend_the_night'` (L2062, L2066 hardcoded `sourceActionId`), 4 beast action IDs (`soothe_beast`, `feed_wild_beast`, `wild_empathy`, `rear_wild_beast`) and 3-way ternary computing `bondGain` (L2072–2090).
   - **Merchant markup & memory counters (L2152–2166):** `actionId === 'intimidate' || actionId === 'persuade'` + `timesIntimidated` vs `timesTalked`.
   - **Momentum polarity (L2184):** `actionDef.category !== 'coercive' && actionId !== 'break_up'`.
   - **Procedural reply categories (L2202–2209):** 4 `else if` checks (`soothe_beast`, `confront_secret`, `expose_secret`, `call_in_hook`).
   - **Live Bug `B4` (Rule #22):** `L1612` (`consumeOneGiftItemFromInventory`) and `L1628` (`consumeHook`) mutate state **before** `L1638–1690` (`resolveTamingCheck`), permanently destroying items/hooks if taming returns `allowed: false` (`outcome: 'blocked'`).
2. **[dialogue.system.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/dialogue.system.ts) (2 `actionDef.id ===` checks + hardcoded gift node):**
   - `L282`: `if (actionDef.id === 'gift')` — **live bug:** `public/data/campaigns/shroudgarde/social_actions.json` defines `give_gift` (`category: 'gift'`, `consumesItemFromInventory: true`), which never opens the gift picker!
   - `L309`: `if (actionDef.id === 'call_in_hook' && topHook !== undefined)` — diegetic leverage label formatting.
   - `L95–125`: `buildProceduralGiftNode` hardcodes `actionId: 'gift'` instead of parameterizing `giftActionId` (cascading to [DialogueModal.tsx:88](file:///d:/Projects/Game%20Dev/rogue-like/src/rendering/ui/modals/DialogueModal.tsx#L88) which checks `node.id === PROCEDURAL_HUB_GIFT_NODE_ID`).
   - `L415–487`: Non-verbal beast hub checks `feedTags` (duplicates `social_action_executor.ts:1554–1561` — can share `resolveTargetFeedTags`). *(Note: `hub_beast_feed`, `hub_beast_wild_empathy`, `hub_beast_rear` option IDs are directly asserted by `tests/social/lifecycle_reproduction_taming.test.ts:1086–1106`.)*
3. **[religion.system.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/religion.system.ts) (Rule #22 leak):**
   - `L1027–1028` (`offerAtAltarOrShrine`): calls `consumeOneOfferedItemFromInventory` **before** fallible `convertRivalAltarOrShrine`, destroying the sacred tribute if `converted === false`. Verified all other offering/prayer/clergy-rite paths are already Rule #22 compliant (`consumeItemChargeOrRemove` is already used at `L758`).
4. **[succession.system.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/ending/succession.system.ts) (`resolveKinBondLabel` L53–87):**
   - Hardcodes 13 literal `bondKind` strings + `SUCCESSION_KIN_BOND_KINDS` ([ending.constants.ts:81–89](file:///d:/Projects/Game%20Dev/rogue-like/src/constants/ending.constants.ts#L81-L89), zero other callers).
   - **Two additional bugs found:** (a) reads raw `state.campaign.bondTypes?.[bond.bondKind]` instead of `resolveBondTypes(state.campaign)` (ignoring `DEFAULT_BOND_TYPES` `roleTags` completely!), and (b) returns on the *first* matching bond in array order instead of selecting the lowest `priority` (highest precedence: Child=1 < Spouse=2 < Kin=3).
   - **Campaign drift found:** [shroudgarde/bond_types.json](file:///d:/Projects/Game%20Dev/rogue-like/public/data/campaigns/shroudgarde/bond_types.json) overrides `spouse` (`["bond:romantic", "bond:household"]`) and `kin` (`["bond:family"]`), dropping `bond_polarity:positive`, `kin`, and `spouse` tags from `DEFAULT_BOND_TYPES`.

### 2.2 Task 254e.2 — Companion Stances/Roles, AI Mental Breaks, Quests & Event Propagation

1. **Companion Stances (`CompanionStance`) — 19+ sites across 9 files (4 bonus catches outside M253 list!):**
   - AI/Core: [companion_targeting.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/ai/companion_targeting.ts#L218) (`L218, 390, 617–629, 687–712`), [follow.behavior.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/ai/follow.behavior.ts#L60) (`L60, 142`), [hunt.behavior.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/ai/hunt.behavior.ts#L40) (`L40`), [ai.system.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/ai.system.ts#L651) (`L651`), **Bonus:** [ecs_ownership.ts:38](file:///d:/Projects/Game%20Dev/rogue-like/src/core/ecs/ecs_ownership.ts#L38) (`if (link.stance === 'hold') return false;`).
   - Commands: [companion_commands.system.ts](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/companion_commands.system.ts#L87-L103) (`L87–103, 924–954, 1040–1041, 1189–1217, 1399–1405`).
   - **Bonus UI duplicates:** [inspect_tooltip.ts:102–107, 445](file:///d:/Projects/Game%20Dev/rogue-like/src/rendering/inspect_tooltip.ts#L102-L107), [DnD35eSheetCompanionsTab.tsx:67–81](file:///d:/Projects/Game%20Dev/rogue-like/src/rendering/ui/cartridges/dnd35e/DnD35eSheetCompanionsTab.tsx#L67-L81), [HomesteadModal.tsx:92, 175](file:///d:/Projects/Game%20Dev/rogue-like/src/rendering/ui/modals/HomesteadModal.tsx#L92).
2. **`ControllerLink.role` — 11+ sites across 7 files (3 bonus catches in `dnd35e/`!):**
   - Console: [companion_commands.system.ts:601, 608, 845](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/companion_commands.system.ts#L601-L608), [settlement.system.ts:393, 672](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/labor/settlement.system.ts#L393), [gestation_egg.system.ts:786–795](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/lifecycle/gestation_egg.system.ts#L786-L795), [pasture.system.ts:223–228](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/labor/pasture.system.ts#L223-L228).
   - **Bonus Tier 2 catches:** [command_authority_profile.ts:81, 88](file:///d:/Projects/Game%20Dev/rogue-like/src/rulesets/dnd35e/companions/command_authority_profile.ts#L81-L88), [command_authority.ts:270](file:///d:/Projects/Game%20Dev/rogue-like/src/rulesets/dnd35e/command_authority.ts#L270), [handle_animal_resolver.ts:169](file:///d:/Projects/Game%20Dev/rogue-like/src/rulesets/dnd35e/handle_animal_resolver.ts#L169).
3. **Mental Breaks, Inspirations (`B7`) & Stateful AI Registry:**
   - [thoughts.system.ts:56–88](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/psychology/thoughts.system.ts#L56-L88): `DEFAULT_MENTAL_BREAK_KINDS` sets `aiOverrideBehavior: 'berserk'` (unregistered in `BEHAVIOR_REGISTRY`) on `Berserk` & `Tantrum` and omits `aggroRadiusOverride` / `hpThresholdOverride`.
   - [ai.system.ts:612–643](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/ai.system.ts#L612-L643): Bypasses `resolveMentalBreakKinds(state.campaign)` and checks `category === 'berserk' | 'withdraw'`, causing **`Tantrum`** (`category: 'major'`, `aiOverrideBehavior: 'berserk'`) to **silently fall through to `wanderBehavior`** (`B7`).
   - **Bonus catch:** [friendly_fire.ts:146](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/combat/friendly_fire.ts#L146) hardcodes `activeMentalBreak?.kind === CanonicalMentalBreakKind.Berserk` (ignoring expiry and custom campaign berserk breaks).
   - **Inspiration drift:** `DEFAULT_INSPIRATION_KINDS` (`thoughts.system.ts:92–112`: `InspiredCraft: 1.5`, `WorkFrenzy: 1.35`, `InspiredValor: 1.25`) diverges from `DEFAULT_WORK_RATE_CONFIG.inspirationMultipliers` ([preferences.system.ts:69–72](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/psychology/preferences.system.ts#L69-L72)) and [default/rules.json:273–276](file:///d:/Projects/Game%20Dev/rogue-like/public/data/campaigns/default/rules.json#L273-L276) (`InspiredCraft: 2.0`, `WorkFrenzy: 1.5`), and `computeFocusWorkRateMultiplier` (`L314–320`) completely ignores `resolveInspirationKinds(state.campaign)`!
   - **Stateful AI Registry:** [ai.types.ts:11–15](file:///d:/Projects/Game%20Dev/rogue-like/src/types/ai.types.ts#L11-L15) (`AIBehaviorFn` returns `Intent | null`), forcing `ai.system.ts:755–765` to hardcode `if (Labor) ... else if (Routine)` bypasses around `BEHAVIOR_REGISTRY`, while lossy `laborBehavior`/`routineBehavior` discard `.state`! Only **1** external caller of `registerAIBehaviorHandler` exists in the entire repository (`tests/systems/m219b_track_d_overlays_ai_investigation.test.ts:184`).
4. **Quest Objective Taxonomy — 6 files (3 bonus catches!):**
   - Runtime: [quest.system.ts:263–277](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/quest.system.ts#L263-L277), [procedural-quest.system.ts:40–99, 137–141, 321–399](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/procedural-quest.system.ts#L40-L99), [settlement_hubs.ts:229–237](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/labor/settlement_hubs.ts#L229-L237).
   - **Bonus catches:** [quest.validator.ts:21–90](file:///d:/Projects/Game%20Dev/rogue-like/src/editor/validator/quest.validator.ts#L21-L90), [reference_index.ts:240–245](file:///d:/Projects/Game%20Dev/rogue-like/src/editor/reference_index.ts#L240-L245), [cohort_demotion_helpers.ts:32–38, 108](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/macro/cohort_demotion_helpers.ts#L32-L38).
5. **Gossip vs. Knowledge Event Propagation (`B10`):**
   - [gossip.system.ts:30–160, 307–324](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/gossip.system.ts#L30-L160) vs [knowledge.system.ts:32–146, 202–230, 360–377](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/knowledge.system.ts#L32-L146): 6 duplicated helpers (`areAreasConnected`, `formatString`, `getEventIdPlaceholder`, `getEventSourceArea`, `isNPCEligible`, `isItemFullyDelivered`, delay ticker) with **live drift (`B10`)** — `knowledge.system.ts` is missing `AreaRespawned` and `DeedWitnessed` in both ID and source-area extraction.
   - **Bonus editor lab catch:** [knowledge_sim_helpers.ts:65–83](file:///d:/Projects/Game%20Dev/rogue-like/src/rendering/ui/editor/labs/knowledge_sim_helpers.ts#L65-L83) duplicates eligibility with `some` instead of `every` and one-way connection checks.

---

## 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

### Self-Contained Polymorphic Units (`unit.doThing(...)` — Rule #21)
| Subsystem | Self-Contained Unit / Registry | Eliminated Conditional Cascade |
| --- | --- | --- |
| Secret exposure fallout | `SECRET_CATEGORY_HANDLERS: Record<SecretCategory, SecretCategoryHandler>` (`resolveScandalTargetFaction`, `excludeTargetFromWitnesses`, `applyPostExposeFallout`) | 3 `chosenSecret.category ===` branches in `social_action_executor.ts` |
| Secret & hook social actions | `SECRET_HOOK_ACTION_HANDLERS: Record<SocialSecretHookAction, SecretHookActionHandler>` (`allowsInlineHookBoost`, `formatHubOptionLabel`, `execute`) | 4 `actionId ===` branches in `social_action_executor.ts` + `dialogue.system.ts:309` |
| Social item filtering | `ITEM_FILTER_STRATEGIES: Record<SocialItemFilterMode, SocialItemFilterStrategy>` (`filterItems`, `missingHeadText`, `missingReason`) | 3 `actionId === 'feed_wild_beast'` branches + duplicated feed-tag lookup in `dialogue.system.ts` |
| Social check resolution | `resolveSocialCheckStrategy(profile)` -> `strategy.resolve(ctx)` (`rulesetTaming` / `giftAffinity` / `skillOrContest` / `autoSuccess`) | 7 `actionId ===` branches in `social_action_executor.ts` |
| Companion targeting bounds | Exhaustive `COMPANION_STANCE_TARGETING_STRATEGIES: Record<CompanionStance, ...>` in `companion_targeting.ts` + `COMPANION_STANCE_PROFILES` in `src/utils/companion_profiles.ts` | 19+ `stance ===` branches across 9 files |
| AI Behavior Execution | Stateful `BEHAVIOR_REGISTRY: Map<string, AIBehaviorFn>` returning `{ intent, state }` | `if (Labor) ... else if (Routine)` bypass in `ai.system.ts:755–765` + stateless mental-break override |
| Quest Objectives | `QUEST_OBJECTIVE_PROFILES` (`src/utils/quest_objective_profiles.ts`) + `QUEST_RETROACTIVE_PROGRESS_RESOLVERS` + `PROCEDURAL_OBJECTIVE_UNITS` | 6 files branching on `obj.type` / `objectiveType` |
| Event Propagation | Registry-backed `extractEventPropagationMetadata(event, state)` in `src/systems/event_propagation.ts` | Drifted `switch (event.type)` copies in `gossip.system.ts` & `knowledge.system.ts` |

### "New Content Mod" Litmus Test (Zero Legacy Fallbacks!)
1. **Custom Social Action JSON** (e.g., `present_tribute` with `opensGiftPicker: true`, `taming: { baseBondGain: 15, lovedItemBondBonus: 10 }`, or `blackmail_noble` with `secretHookAction: 'confront_secret'`, or `renounce_vows` with `removeBondRoleTagsAny: ['bond:romantic']`, `countsAsPositiveMomentum: false`): works end-to-end in dialogue hub, gift picker, executor, and reply composer with **0 `.ts` edits** and **0 `actionId ===` fallback tables**.
2. **Custom Bond Type JSON** (e.g., `ward` with `roleTags: ["bond_polarity:positive", "kin", "offspring"]` or `blood_sworn_consort` with `roleTags: ["bond_polarity:positive", "kin", "spouse", "bond:romantic"]`): automatically surfaces in `listEligibleSuccessors` with Priority 1 (`Child`) or Priority 2 (`Spouse`), and is cleanly severed by breakup actions — **0 `.ts` edits**.
3. **Custom Mental Break & Inspiration JSON** (e.g., `blood_frenzy` with `aiOverrideBehavior: "hunt"`, `aggroRadiusOverride: 10`, `causesRecklessFriendlyFire: true`; or `artisan_trance` with `workRateMultiplier: 1.75`): automatically drives AI override, escalates friendly fire, and scales crafting work rate — **0 `.ts` edits**.

---

## 4. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Orthogonal fields on `SocialActionDefinitionSchema` + multi-bond removal (`types/campaign/social.ts`) | `DEFAULT_SOCIAL_ACTIONS`, `shroudgarde/social_actions.json`, `wanderers_diplomacy.json`, `dnd35e/types/system/effect_system.types.ts` | `src/utils/social_action_profiles.ts`, `social_action_executor.ts`, `dialogue.system.ts`, `editor/reference_index.ts` (`removeBondKinds` -> `'bondType'` ref!), `mod_manifest_and_schema_meta.test.ts` (`zRef`/`zRefArray`/`zTagArray` checks) | `scripts/generate-ai-prompt-kit.ts` (`L901–905`), `docs/ssot/ssot_console.json` + `SSOT_CONSOLE.md` |
| Generalized gift picker (`opensGiftPicker`) in `dialogue.system.ts` | `buildProceduralSocialBranchNode`, `buildProceduralGiftNode` | [DialogueModal.tsx:88](file:///d:/Projects/Game%20Dev/rogue-like/src/rendering/ui/modals/DialogueModal.tsx#L88) (recognize per-action gift node prefix as non-verbal/pre-ciphered) | `shroudgarde/social_actions.json#give_gift`, `tests/social/social_actions_dialogue.test.ts` |
| Rule #22 `runValidatedAction` in `executeSocialAction` (`B4`) & `offerAtAltarOrShrine` | `dialogue.actions.ts`, `social_consequences.ts`, `social.system.ts`, `apply.system.ts` | `InventoryComponent`, `GameState.socialHooks`, `ReligionComponent` (zero leak on blocked actions) | `lifecycle_reproduction_taming.test.ts`, `deeds_secrets_hooks.test.tsx`, `m209_religion_worship.test.ts` |
| Bond `roleTags`-driven `resolveKinBondLabel` & eviction of `SUCCESSION_KIN_BOND_KINDS` | `DEFAULT_BOND_TYPES` (`exclusivity.ts`), `BOND_ROLE_TAG_*` (`social.constants.ts`), `gestation_egg.system.ts:755–764` | `listEligibleSuccessors` (`succession.system.ts`), `buildLegacySummaryDTO` (`end_condition.system.ts`) | `shroudgarde/bond_types.json`, `ambitions_succession_legacy.test.tsx` |
| `src/utils/companion_profiles.ts` (`CompanionStance` & `ControllerLinkRole`) | `companion_targeting.ts`, `follow.behavior.ts`, `hunt.behavior.ts`, `ecs_ownership.ts`, `ai.system.ts`, `companion_commands.system.ts`, `settlement.system.ts`, `pasture.system.ts`, `gestation_egg.system.ts`, `dnd35e/{command_authority,handle_animal_resolver,companions/command_authority_profile}` | `inspect_tooltip.ts`, `DnD35eSheetCompanionsTab.tsx`, `HomesteadModal.tsx` | `companion_commands.test.ts`, `m220_maneuvers_companions_command.test.ts`, SSOT maps |
| `B7` Mental Break + Inspiration SPOC + Stateful `AIBehaviorFn` | `MentalBreakDefinitionSchema` (`vocabularies.ts`), `DEFAULT_MENTAL_BREAK_KINDS`, `DEFAULT_INSPIRATION_KINDS`, `types/ai.types.ts`, `labor.behavior.ts`, `routine.behavior.ts` | `ai.system.ts`, `friendly_fire.ts:146`, `preferences.system.ts`, `inspect_tooltip.ts` | **`tests/systems/m219b_track_d_overlays_ai_investigation.test.ts:184`** (update `registerAIBehaviorHandler` test return shape!), `psychology_needs_registries.test.ts`, `friendly_fire_spoc.test.ts`, `default/rules.json` (already 2.0 / 1.5) |
| `src/utils/quest_objective_profiles.ts` + co-located objective handlers | `quest.system.ts`, `procedural-quest.system.ts`, `settlement_hubs.ts`, `cohort_demotion_helpers.ts` | `editor/validator/quest.validator.ts`, `editor/reference_index.ts` | `quest_lifecycle.test.ts`, `homestead_farming_livestock.test.ts`, SSOT maps |
| `B10` `src/systems/event_propagation.ts` | `gossip.system.ts`, `knowledge.system.ts` | `knowledgePropagation` now handles `AreaRespawned` & `DeedWitnessed` identically to `gossip.system.ts` | `rendering/ui/editor/labs/knowledge_sim_helpers.ts` (align bidirectional connectivity & `every` tag matching), `macro_world_and_legends.test.ts` |

*(Save-schema impact: **ZERO breaking changes** — `SocialActionDefinition`, `BondTypeDefinition`, `MentalBreakDefinition`, and `InspirationDefinition` reside in `CampaignData`, not persisted save state; `BondSlotRecord.roleTags` is already persisted.)*

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

1. **Rule #22 "Blocked" vs. "Failed Roll" Distinction in `runValidatedAction` (`social_action_executor.ts`):**
   - `runValidatedAction` skips `commit` whenever `execute` returns `success: false`.
   - For social actions, a **blocked** attempt (`allowed === false`, e.g., Fighter attempting `wild_empathy` or `rear_wild_beast` on an adult uncaptured beast) MUST abort commit so gift items and inline hooks are untouched (`B4`).
   - By contrast, an **allowed but failed skill roll** (`allowed === true, actionSucceeded === false`, e.g., failed Diplomacy/Intimidate check) MUST still commit patience cost, cooldown, `onFailure` deltas, and inline hook expenditure (the hook was spent to reduce the check DC).
   - **Resolution:** Inside `executeSocialAction`, `runValidatedAction`'s `execute` returns `success: checkRes.allowed` (encoding "not blocked") while carrying `checkRes.actionSucceeded` into `commit` and the final `ExecuteSocialActionResult`.

2. **How should `break_up` bond removal be expressed declaratively (`removeBondKinds` vs `removeBondRoleTagsAny`)?**
   - Currently `SocialActionOpinionOutcomeSchema` has singular `removeBondKind` (used only in `DEFAULT_SOCIAL_ACTIONS` on `propose` and `break_up`; **0 campaign JSONs** use it), and `social_action_executor.ts:1859` hardcodes `['courting', 'lover', 'spouse', 'consort', 'concubine']` for `break_up`.
   - **Recommended:** Replace singular `removeBondKind` with canonical `removeBondKinds?: ReadonlyArray<string>` (`zRefArray('bondType')`) **AND** add orthogonal `removeBondRoleTagsAny?: ReadonlyArray<string>` (`zTagArray()`)!
     - `propose` sets `removeBondKinds: ['courting']` (surgical upgrade to `spouse`).
     - `break_up` sets `removeBondRoleTagsAny: [BOND_ROLE_TAG_ROMANTIC]` (`'bond:romantic'`), and we tag all romantic defaults (`courting`, `lover`, `spouse`, `consort`, `concubine`) with `BOND_ROLE_TAG_ROMANTIC` — which **also automatically matches `shroudgarde/bond_types.json`'s custom `romance` bond** (`roleTags: ["bond:romantic"]`)!

3. **Canonical `DEFAULT_INSPIRATION_KINDS` Baseline Values (`thoughts.system.ts` vs `preferences.system.ts` / `default/rules.json`):**
   - `thoughts.system.ts` had `InspiredCraft: 1.5`, `WorkFrenzy: 1.35`, `InspiredValor: 1.25` (unused dead numbers — never read by `preferences.system.ts`!).
   - `preferences.system.ts` AND `public/data/campaigns/default/rules.json:273–276` BOTH use `InspiredCraft: 2.0`, `WorkFrenzy: 1.5`, and omit `InspiredValor` (`1.0` neutral work rate since valor is combat-oriented).
   - **Resolution:** Set `DEFAULT_INSPIRATION_KINDS` to the live canonical values (`InspiredCraft: 2.0`, `WorkFrenzy: 1.5`, omit `workRateMultiplier` on `InspiredValor`), empty `DEFAULT_WORK_RATE_CONFIG.inspirationMultipliers: {}`, and resolve `cfg.inspirationMultipliers[kind] ?? resolveInspirationKinds(state.campaign)[kind]?.workRateMultiplier` in `computeFocusWorkRateMultiplier`. Zero regression for `default` or existing tests, and custom `campaign.inspirationKinds` now actually affect work rate!

4. **Two Subtle Live Edge Cases Discovered in Quest Objectives (`cohort_demotion_helpers.ts` & `procedural-quest.system.ts`):**
   - In [cohort_demotion_helpers.ts:32–38](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/macro/cohort_demotion_helpers.ts#L32-L38), `COHORT_QUEST_ACTOR_OBJECTIVE_TYPES` includes `'deliver'` alongside `'kill' | 'talk' | 'interact' | 'escort'`, even though `deliver.targetId` is an **item ID** (`quest.validator.ts:62`), not an entity ID. Keeping `protectsCohortActor: false` for `'deliver'` (true only when `targetKind === 'entity'`) is more accurate, OR we can keep `'deliver'` matching if a quest ever tagged an NPC — wait: `deliver` only ever validates against `campaign.items[targetId]`, so `targetKind === 'entity'` is strictly cleaner!
   - In [procedural-quest.system.ts:394–398](file:///d:/Projects/Game%20Dev/rogue-like/src/systems/procedural-quest.system.ts#L394-L398), `executeCivicShiftOrPerformance` silently fell through to advancing `work_shift` logic for ANY non-`deliver`/non-`skill_performance` objective (e.g., if accidentally invoked on a `'kill'` or `'explore'` quest!). Routing through `PROCEDURAL_OBJECTIVE_UNITS[pendingObj.type].executeCivicAction` fixes that cleanly by rejecting non-civic objective types (`canExecuteAtNoticeBoard === false`) without advancing world time.

5. **`friendly_fire.ts:146` Mental Break Escalation & Expiry Guard:**
   - `isActorRecklessOverrideActive` currently checks `memoryComp?.activeMentalBreak?.kind === CanonicalMentalBreakKind.Berserk` without checking `expiresAtTurn > (state.globalTurn ?? 0)` or reading custom campaign `mentalBreakKinds`.
   - Adding `causesRecklessFriendlyFire?: boolean` to `MentalBreakDefinitionSchema` (set `true` on `DEFAULT_MENTAL_BREAK_KINDS.berserk`) and checking `activeBreak.expiresAtTurn > (state.globalTurn ?? 0) && resolveMentalBreakExecutionProfile(state.campaign, activeBreak.kind).causesRecklessFriendlyFire` closes both the expiry gap and the custom-mod gap!

---

## Open Decisions to Confirm Before Phase 2 Planning

1. **`break_up` & `SocialActionOpinionOutcomeSchema` bond removal:** Confirm replacing singular `removeBondKind` (0 campaign JSON usages) with canonical `removeBondKinds` (`zRefArray('bondType')`) + `removeBondRoleTagsAny` (`zTagArray()`, used by `break_up` with `'bond:romantic'` so custom romantic bonds like Shroudgarde's `romance` are also broken cleanly).
2. **Shroudgarde JSON fixes + `default` showcase:** Confirm updating `shroudgarde/social_actions.json` (`give_gift` -> `opensGiftPicker: true`) and `shroudgarde/bond_types.json` (add canonical `bond_polarity:*`, `kin`, `spouse` role tags) directly. Should we also add a minimal custom showcase entry to `default/` (or keep `default/` lean and cover custom mod entries via `m254e` live-pipeline tests)?
3. **Quest objective edge-case fixes (`cohort_demotion_helpers.ts` & `executeCivicShiftOrPerformance`):** Confirm deriving `protectsCohortActor` cleanly from `targetKind === 'entity'` (`kill`, `talk`, `interact`, `escort` — excluding item-targeted `deliver`) and rejecting non-civic objectives in `executeCivicShiftOrPerformance` instead of falling through to `work_shift`.
