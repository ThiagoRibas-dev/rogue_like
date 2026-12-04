# Milestone 213 — Phase 1 Research Notes
**Scope:** Personal Ambitions, Heir Succession & Declarative End-State / `LegacySummaryDTO` Framework (Phase 58, second half — `docs/MILESTONES.md`, `§G`, `§M.3`, `§M.4`, `§O.5`)

> **Status:** Phase 1 Research Pass (Problem Space & Codebase Discovery). No source code has been modified. Waiting for User confirmation before Phase 2 (`docs/implementation_plan.md`).

---

## 1. Executive Problem Framing

Milestone 212 established chronological aging, configurable life-stage tables, multi-gender reproduction, pregnancy/hatching/growth, and first-class `HouseholdRecord` primitives. However, the engine still has only **one** hardwired campaign exit: `death.system.ts` sets `isGameOver: true, uiMode: UIMode.GameOver`, calls `deleteSave()`, and opens `GameOverModal.tsx` with level + last 5 log messages.

Milestone 213 transforms campaign progression, personal fulfillment, retirement, victory, and generational continuation into **first-class, data-driven Tier 1 Console primitives**:
1. **Personal Ambitions (`AmbitionComponent` + `ambitions.json`):** Declarative life goals for both the player and NPCs (obeying Universal Actor Symmetry) that evaluate through the canonical `evaluateCondition` SPOC, emit thoughts/moods (`addTimedThought`), stamp chronicle facts, and can optionally drive campaign endings.
2. **Declarative End-State & Multi-Tier Epilogue Framework (`end_conditions.json` + `UIMode.CampaignEnding`):** Campaign-authored `victory`, `defeat`, and `retire` end conditions with priority ordering, `allowContinueAfter` sandbox continuation, and AwSW-inspired (`§O.5`) conditional `epilogueFragments` gated by world facts, social bonds, homestead rank, renown, religion, and completed ambitions.
3. **`LegacySummaryDTO` & `CampaignEndingModal.tsx`:** A unified, live-projected legacy chronicle summarizing generations/lineage, completed ambitions, homestead/settlement rank, renown/deity favor, key surviving bonds & archived deceased, chronicle milestones, conditional epilogue cards, and optional Cartridge-specific summary lines (e.g., D&D 3.5e class/level/alignment/patron).
4. **Opt-In Heir Succession (`rules.lifeSim.allowHeirContinuation` + Voluntary Homestead Retirement):** When enabled, player death (or voluntary retirement from `HomesteadModal.tsx`) evaluates eligible adult household/kin successors across both the active area and dormant `state.areas`, lets the player choose an heir (or end the run), and executes a clean cross-area protagonist handoff without prematurely wiping the save or soft-locking quests/settlements.

---

## 2. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Personal Ambitions** (player life goals + NPC dreams) | Tier 1 `AmbitionComponent` (`activeAmbitionIds`, `completedAmbitionIds`, `failedAmbitionIds`, `primaryAmbitionId?`) + `ambitions.json` (`AmbitionDefinitionSchema`) | Obeys **Rule #18 (Universal Actor Symmetry)**: the same declarative schema works for player chosen ambitions, NPC personal dreams (e.g., *Master Smith*, *Found a Homestead*, *Raise an Heir*), and quest/epilogue hooks. Zero content-ID branching; mods can add arbitrary life goals in JSON. | **Boundary:** Do NOT build a Sims-style micro-whim generator, rolling daily wish slots, or rewrite Utility AI around ambitions. Ambitions are macro life milestones evaluated on low-frequency cadence (turn-end / Tier 2 daily cadence), emitting thoughts via `addTimedThought` and stamping memory facts on completion/failure. | **Generalize cleanly (Tier 1 Component + JSON Registry)** |
| **End-Condition & Ambition Predicates** | Extend existing Tier 1 `ConditionPredicateSchema` (`src/types/trigger.types.ts`) & `evaluateCondition` (`src/systems/trigger.system.ts`) | Prevents a second parallel predicate DSL! Adding ~8 generic predicates (`homestead_rank`, `household_members_count`, `has_social_bond`, `renown_threshold`, `deity_favor_threshold`, `world_years_elapsed`, `ambition_completed`, `actor_level`) unlocks them simultaneously for **triggers, dialogues, quests, ambitions, end conditions, AND AwSW epilogue fragments**. | **Boundary:** Keep predicates strictly pure, read-only, deterministic, and O(1)/O(N_small) (no pathfinding or spatial raycasts inside predicates). Avoid ruleset-specific predicates like `dnd35_has_feat`—use generic tag/fact/stat queries instead. | **Extend existing `evaluateCondition` SPOC (Zero parallel DSL)** |
| **Declarative End-States & Epilogues** | Tier 1 `end_conditions.json` (`EndConditionDefinitionSchema`) + `EpilogueFragmentSchema` + `evaluateCampaignEndConditions` | Replaces hardcoded victory/retire logic so any campaign (classic dungeon crawler, homestead sandbox, dynastic D&D 3.5e saga, or multi-ending visual-novel RPG) can declare its own `victory`, `defeat`, and `retire` triggers plus conditional epilogue cards in pure JSON. | **Boundary:** Do NOT replace `UIMode.GameOver` for classic permadeath campaigns where `allowHeirContinuation` is `false` and no custom defeat `end_conditions.json` overrides it—preserves 100% backward compatibility with existing tests and classic roguelike UX. | **Generalize (Tier 1 Registry + `UIMode.CampaignEnding`)** |
| **`LegacySummaryDTO` & Ending Screen** | Tier 1 `buildLegacySummaryDTO(state, context)` + `CampaignEndingModal.tsx` + optional `IRuleset.resolveLegacySummaryLines?` | Keeps `CampaignEndingModal.tsx` 100% ruleset-agnostic (IoC, Rule §7) while letting ruleset cartridges (e.g., D&D 3.5e) contribute optional extra summary metadata (class levels, ECL, alignment, patron deity) without Console UI branching on `rulesetId`. | **Boundary:** `LegacySummaryDTO` must be a **computed view / snapshot** generated at ending/retirement/chronicle inspection—never store bulky duplicated copies of the entire ledger or entity graph inside `GameState`. Only compact `LegacyLineageEntry[]` snapshots (previous generations' summaries) persist in `GameState.lineageHistory`. | **Generalize (Tier 1 DTO + Optional Cartridge Hook)** |
| **Heir Succession & Voluntary Retirement** | Tier 1 `listEligibleSuccessors` + `succeedToHeir` + `designateHouseholdHeir` + `rules.lifeSim.allowHeirContinuation` (`default: false`) | Serves both **death succession** (when `allowHeirContinuation: true`) and **voluntary Homestead retirement** ("Pass the Torch" from `HomesteadModal.tsx`), plus future M214+ dynastic/Chronicle views. Works identically for any ruleset or species (`AgeStage` adult/reproductive check via `stageTables`). | **Boundary:** Do NOT auto-switch areas silently without player confirmation, and do NOT auto-generate synthetic heirs out of thin air if no eligible living household/kin successor exists. If no eligible heir exists on death, present the ending/legacy screen with succession disabled (`canContinueAsHeir: false`). | **Generalize (Tier 1 Succession SPOC, Opt-In)** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

Audited across `src/systems/`, `src/core/`, `src/types/`, and `src/rendering/ui/`:

| Operation / Concern | Canonical SPOC Owner Found | Current State / Fragmentation Audit | M213 Reuse / Extension Strategy |
| --- | --- | --- | --- |
| **Condition evaluation** | `evaluateCondition` (`src/systems/trigger.system.ts` + `trigger/player.ts`, `social.ts`, `quest.ts`) | Currently supports 21 predicates (`is_player`, `faction_standing`, `has_fact`, `quest_status`, `relationship_axis`, `has_currency`, `attitude_tier`, `skill_modifier`, `has_agreement`, etc.). No predicates yet for homestead rank, household size, social bond kind, renown, deity favor, world years, ambition completion, or actor level. | **Extend in place** (`src/types/trigger.types.ts` + `src/systems/trigger/`). Route ambitions, end-conditions, and epilogue fragments exclusively through `evaluateCondition`. |
| **Situational thoughts & mood** | `addTimedThought` & `resolveConfiguredThought` (`src/systems/psychology/thoughts.system.ts`) | Already used consistently across 7 systems (`needs`, `workshop`, `personality`, `reputation`, `secrets_hooks`, `social_action_executor`, `site_materializer`). | **Reuse directly** when an ambition is fulfilled or fails. |
| **Household CRUD & headship** | `src/systems/social/household.system.ts` (`getActorHousehold`, `transferHouseholdHead`, `removeHouseholdMember`, `pruneDeadActorFromHouseholds`, `pruneHouseholdsOnSave`) | Clean SPOC created in M212. Currently `removeHouseholdMember` auto-promotes `nextMembers[0]` without respecting a player-designated heir (`designatedHeirEntityId`). | **Extend** `HouseholdRecord` with optional `designatedHeirEntityId?: EntityId` and add `setHouseholdDesignatedHeir`. Update `removeHouseholdMember` to prefer `designatedHeirEntityId` when promoting a new head. |
| **Settlement ownership & Ring-2 mirror** | `src/systems/labor/settlement.system.ts` (`resolveAreaSettlement`, `updateAreaSettlement`, `syncSettlementWithMacroSite`) | Clean SPOC. `SettlementSiteState.ownerEntityId` and `MacroSiteRecord.ownerEntityId` are kept in sync by `syncSettlementWithMacroSite`. | **Reuse** during `succeedToHeir` to transfer ownership of any settlements owned by the outgoing protagonist to the heir and sync Ring-2 macro sites. |
| **Deceased actor archival** | `src/systems/deceased_archive.system.ts` (`archiveDeceasedActor`, `shouldArchiveDeceasedActor`) | Archives significant NPCs (`Player` currently does NOT call `archiveDeceasedActor` in `death.system.ts`!). | **Reuse** on player death when continuing as an heir so the fallen founder is preserved in `state.deceasedActors` (with name, kin links, cause of death, deeds) for lineage/graveyard/social-graph continuity! |
| **Player death handling** | `src/systems/death.system.ts` (lines 134–161) | Hardcodes `isGameOver: true, uiMode: UIMode.GameOver` + immediate `deleteSave()`. Calls `pruneDeadActorFromHouseholds(nextState, entityId)` BEFORE checking for heirs (which could lose household membership context if we aren't careful about ordering!). | **Route through M213 ending/succession check:** capture household/heir eligibility BEFORE pruning, branch cleanly between classic `UIMode.GameOver` (`allowHeirContinuation: false` and no matching defeat ending) vs `UIMode.CampaignEnding` (`allowHeirContinuation: true` or matching defeat ending), and defer `deleteSave()` until true permadeath / declining continuation. |
| **Area switching & entity migration** | `src/systems/map.system.ts` (`processChangeAreaIntent`, `collectOwnedEntityIds`, `state.areas`, `state.persistentEntities`) | `state.areas[areaId]` stores cold-stored area snapshots (`entities`, `components`, `map`, etc.) while `state.persistentEntities` holds traveling/persistent records. | **Inspect & reuse** cold-area thawing helpers (extracting a small shared helper if needed) so `listEligibleSuccessors` can inspect heirs living at a dormant Homestead area and `succeedToHeir` can cleanly swap active area to the heir's area. |
| **Life-stage & age lookup** | `src/systems/lifecycle/age_stage.system.ts` (`resolveActorLifeStage`, `getActorAgeInYears`) | Canonical M212 SPOC. `LifeStageEntry` carries `canReproduce` / stage ID (`adult`, `elder`, etc.) and `ageYears`. | **Reuse** to determine whether a candidate successor has reached adulthood / succession-eligible life stage (never letting an infant/hatchling inherit active control unless explicitly configured). |
| **Renown & Religion** | `reputation.system.ts` (`ComponentType.Renown`), `religion.system.ts` (`ComponentType.Religion`, `classifyDeityFavorTier`) | Clean component-based SPOCs. | **Reuse** in new `evaluateCondition` predicates and `buildLegacySummaryDTO`. |
| **Historical ledger queries** | `src/systems/ledger_queries.ts` (`getEventsForEntity`, `getHighImportanceEvents`, `formatLedgerEventLabel`) | Clean query SPOC. | **Reuse** in `buildLegacySummaryDTO` to gather key protagonist milestones. |
| **Modal host & input routing** | `AppUiRoot.tsx`, `GameOverModal.tsx`, `HomesteadModal.tsx`, `input_scope_manager.ts` | `input_scope_manager.ts` line 174 explicitly checks `state.uiMode === UIMode.GameOver`. `HomesteadModal.tsx` has 4 tabs (`residents`, `policies`, `agriculture`, `leadership`) and uses `commitHomesteadState`. | Add `UIMode.CampaignEnding` to `input_scope_manager.ts`, mount `<CampaignEndingModal />` in `AppUiRoot.tsx`, and add a "Dynasty / Heir & Retirement" section inside `HomesteadModal.tsx` (e.g., under the `leadership` tab or dedicated `legacy` tab). |

---

## 4. Three-Tier Placement & Declarative Purity Check

### Architecture Mapping
- **Tier 1 — Core Console (`src/types/`, `src/constants/`, `src/systems/`, `src/core/`, `src/rendering/ui/`):**
  - Schemas & types: `src/types/ending.types.ts` (`AmbitionDefinitionSchema`, `EndConditionDefinitionSchema`, `EpilogueFragmentSchema`, `LegacySummaryDTO`, `LegacyLineageEntry`, `ActiveCampaignEndingState`, `SuccessorCandidateDTO`), `AmbitionComponent` in `src/types/components/actor_components.types.ts`, `UIMode.CampaignEnding` + optional `GameState` fields in `src/types/game-state.types.ts`, `allowHeirContinuation` + `retireMinAgeYears?` / `successionEligibleStages?` in `LifeSimRulesConfigSchema` (`src/types/campaign/meta.ts`), extended `ConditionPredicateSchema` in `src/types/trigger.types.ts`.
  - Constants: `src/constants/ending.constants.ts` (default succession-eligible stages, ambition evaluation defaults, legacy chronicle entry caps, default thought slots).
  - Systems:
    - `src/systems/ending/ambition.system.ts` (select/assign/abandon ambitions, evaluate active ambitions via `evaluateCondition`, grant thoughts/facts/chronicle events).
    - `src/systems/ending/end_condition.system.ts` (evaluate `campaign.endConditions` in priority order, resolve matching AwSW `epilogueFragments`, build `LegacySummaryDTO`, handle voluntary retirement & "Keep Playing" continuation).
    - `src/systems/ending/succession.system.ts` (`listEligibleSuccessors` across active + dormant areas, `designateHouseholdHeir`, `succeedToHeir` full protagonist handoff).
  - UI: `src/rendering/ui/menus/CampaignEndingModal.tsx` (100% ruleset-agnostic), `HomesteadModal.tsx` updates (heir designation, ambition picker/progress, voluntary retirement action).
- **Tier 2 — Ruleset Cartridge (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/`):**
  - Optional `IRuleset.resolveLegacySummaryLines?(state: Readonly<GameState>, actorId: EntityId): ReadonlyArray<string>` hook (tiny, pure, ECS-driven).
  - D&D 3.5e implementation projects class/level breakdown, alignment, patron deity, and Leadership score into legacy summary lines without Console UI ever checking `rulesetId === 'dnd35e'`.
- **Tier 3 — System & Campaign Content (`public/data/campaigns/<id>/`):**
  - `ambitions.json`: campaign-authored personal ambitions (e.g., *Found a Thriving Homestead*, *Build a Lasting Family*, *Slay the Dungeon Sovereign*, *Ascend in Renown*, *Devoted Champion*).
  - `end_conditions.json`: campaign-authored declarative endings (`victory`, `defeat`, `retire`) with conditional `epilogueFragments`.
  - `rules.json` (`lifeSim.allowHeirContinuation`): enabled on showcase campaign(s) where dynastic continuation is showcased, defaulting to `false` elsewhere for classic permadeath safety.

### "New Content Mod" Litmus Test
> *"If a campaign author adds a brand-new ambition (e.g., `'become_archmage_of_the_spire'`), a brand-new secret victory ending (e.g., `'dragon_pact_true_ending'`), or a brand-new conditional epilogue fragment in JSON tomorrow, would they have to edit a `.ts` file?"*

**Answer: NO.**
- Every ambition's completion conditions, failure conditions, thought slot, granted memory facts, and display text are authored purely in `ambitions.json` using generic `ConditionPredicate`s.
- Every end condition's trigger predicates, kind (`victory` / `defeat` / `retire`), priority, `allowContinueAfter`, and conditional `epilogueFragments` are authored purely in `end_conditions.json`.
- Succession eligibility reads `rules.lifeSim.successionEligibleStages` (defaulting to adult/mature/elder stages or `canReproduce` from `stageTables`) + `HouseholdRecord` / `SocialGraph` kin/spouse bonds — zero hardcoded race/class/template IDs.

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| **Extend `ConditionPredicateSchema` (+8 predicates)** | Campaign JSON authors (`triggers.json`, `dialogues.json`, `ambitions.json`, `end_conditions.json`), `TriggerDefinition` schemas | `evaluateCondition` (`src/systems/trigger.system.ts` & sub-modules), Zod validation at load/edit time | Editor predicate dropdowns / forms (`src/rendering/editor/`), `scripts/run-validator.ts` |
| **Add `AmbitionComponent` (`ComponentType.Ambition`)** | Entity templates (`entities.json` optional `ambitionIds`), player selection UI (`HomesteadModal` / character sheet), creation/spawn hooks | `src/core/ecs.ts`, `src/systems/ending/ambition.system.ts`, `src/core/save.ts` (generic component serialization), `src/systems/lifecycle.system.ts` (cadence tick) | `src/types/components.types.ts` union, `src/types/components/actor_components.types.ts`, SSOT console docs |
| **Add `ambitions` & `endConditions` optional registries to `CampaignData`** | `public/data/campaigns/*/ambitions.json`, `end_conditions.json`, `src/core/loader.ts` (`optionalFilenames`, `normalizeInstalledCampaignData`) | `CampaignDataSchema` (`src/types/campaign.types.ts`), `src/constants/campaign.constants.ts`, `src/systems/ending/*` | `src/editor/blank_slate_campaign.ts`, `src/rendering/editor/editor_config.ts`, `scripts/run-validator.ts`, all 5 built-in campaigns |
| **Add `UIMode.CampaignEnding` + `activeCampaignEnding` / `completedEndConditionIds` / `lineageHistory` on `GameState`** | `end_condition.system.ts`, `death.system.ts`, `HomesteadModal.tsx` (voluntary retire), UI intents (`ui.intents.ts`) | `AppUiRoot.tsx`, `CampaignEndingModal.tsx`, `input_scope_manager.ts`, `game-loop.ts` (pause simulation while ending modal is open), `src/core/save.ts` (`serializeGameState` / `deserializeGameState`) | Any exhaustive `switch (state.uiMode)` across codebase (must audit all sites!) |
| **Update `death.system.ts` player death path (`allowHeirContinuation`)** | Combat death, starvation, old-age death (`age_stage.system.ts`), hazards | `GameOverModal.tsx` (classic path unchanged), `CampaignEndingModal.tsx` (heir-enabled path), `deleteSave()` (deferred when continuation is offered), `deceased_archive.system.ts` (archive fallen protagonist on succession), `household.system.ts` | Existing death/permadeath tests (`death.test.ts`, `narrative_fuzzer.ts`, etc.) — must remain 100% green when `allowHeirContinuation` is `false` |
| **Add `allowHeirContinuation` (and optional succession config) to `LifeSimRulesConfigSchema`** | `rules.json` (`.strict()` schema!) | `death.system.ts`, `succession.system.ts`, `HomesteadModal.tsx` | Editor `rules.lifeSim` schema forms, `default` & `dnd35e-crypt` `rules.json` |
| **Add `designatedHeirEntityId?` to `HouseholdRecord`** | `HomesteadModal.tsx` heir selector, `setHouseholdDesignatedHeir` | `household.system.ts` (`removeHouseholdMember`, `transferHouseholdHead`), `succession.system.ts` (`listEligibleSuccessors` ordering) | `src/types/lifecycle.types.ts`, `save.ts` (strictly optional additive field) |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

### Q1. Cross-Area Heir Discovery & Area-Swap Safety (Dungeon Death While Heir Lives at Homestead)
- **Risk:** In actual play, the protagonist rarely dies in the same room as their adult child or spouse — they die in a dungeon (`dungeon_1`) while their household lives safely in `homestead` / `town_square` (cold-stored in `state.areas[homeAreaId]`). If `listEligibleSuccessors` only inspects `state.entities` (the active area), heir succession will silently fail in 90% of real deaths!
- **Findings:**
  - `state.households` is top-level on `GameState` and stores `memberEntityIds` + `homeAreaId`.
  - Cold-stored areas live in `state.areas[areaId]` (`AreaState`), which holds `entities`, `components`, `map`, etc.
  - Therefore, `listEligibleSuccessors(state, outgoingPlayerId)` MUST search:
    1. Active-area entities (`state.entities` / `state.components`), AND
    2. Dormant areas (`state.areas[areaId]`) for any living household member or kin/spouse of `outgoingPlayerId` whose life stage meets succession eligibility (adult/mature/elder or `canReproduce`, or fallback when no `Age` component is present and actor is not tagged `stage:infant`/`stage:child`).
  - When `succeedToHeir(state, outgoingPlayerId, heirEntityId, reason)` executes for a dormant-area heir:
    1. First finalize/archive or retire the outgoing protagonist in the current area (removing `ComponentType.Player` and handling death corpse/archive OR voluntary retirement into an autonomous resident NPC with `AIComponent`).
    2. Save the current area back into `state.areas[state.currentAreaId]` and thaw the heir's `targetAreaId` into active `state.entities`/`state.components`/`state.map` (reusing the exact cold-area swap mechanics from `map.system.ts`!).
    3. Promote the heir in the now-active area to protagonist (`ComponentType.Player`), strip `AIComponent` and subordinate `ControllerLinkComponent`, clear `isGameOver`, set `uiMode: UIMode.Game`, mark `fovNeedsUpdate: true`, and sync `scheduler` / game loop.

### Q2. Premature `deleteSave()` Trap & RTwP/Turn-Based Loop Resumption
- **Risk:** `death.system.ts` line 160 unconditionally calls `deleteSave()` on player death. If `allowHeirContinuation` is enabled and the player dies with an eligible heir, calling `deleteSave()` immediately destroys their persistent save (and chunk storage!) before they even click "Continue as Heir". Conversely, if they decline continuation and return to Main Menu after a `defeat` ending, the permadeath save *should* be cleaned up.
- **Findings:**
  - When `allowHeirContinuation === true` and `eligibleSuccessors.length > 0` (or when a `victory`/`retire` ending has `allowContinueAfter: true`), do **NOT** call `deleteSave()` on entering `UIMode.CampaignEnding`.
  - Only call `deleteSave()` on:
    1. Classic permadeath (`UIMode.GameOver`), OR
    2. Player clicking "Return to Main Menu" from a `defeat` `UIMode.CampaignEnding` screen without continuing as an heir.
  - Also verify `game-loop.ts` & `scheduler`: when `succeedToHeir` transitions back to `UIMode.Game` with `isGameOver: false`, the newly promoted heir must be registered in the turn scheduler (and the dead/retired protagonist removed/rescheduled appropriately) so both Turn-Based and RTwP modes resume cleanly on the very next tick.

### Q3. Victory Re-Trigger Loop Prevention & Simultaneous End-Condition Tie-Breaking
- **Risk:** If a campaign declares a `victory` ending with `allowContinueAfter: true` (e.g., *Homestead Rank 3 + Master Ambition*) and the player clicks **"Keep Playing"**, the predicate is *still true* on the very next turn — causing an infinite modal loop! Similarly, if two end conditions become true on the exact same turn, evaluation order must be deterministic.
- **Findings:**
  - Track `completedEndConditionIds?: ReadonlyArray<string>` on `GameState`.
  - Once an end condition triggers, record its `id` in `completedEndConditionIds` (unless explicitly marked `repeatable: true`, which would only make sense for voluntary `retire`). On subsequent turns, `evaluateCampaignEndConditions` skips any ID already present in `completedEndConditionIds`.
  - Sort candidate `endConditions` deterministically by `(priority desc, kind precedence [defeat > victory > retire], id asc)` before evaluating, and short-circuit on the first matching condition (no uncached Zod `.parse()` in this turn-end loop!).

### Q4. Save Schema Version v5 Additive Compatibility vs. v6 Bump
- **Risk:** Four existing test suites explicitly assert `expect(CURRENT_SAVE_SCHEMA_VERSION).toBe(5)` (`deed_reactions_fame_crime.test.tsx`, `deeds_secrets_hooks.test.tsx`, `psychology_needs_registries.test.ts`, `homestead_farming_livestock.test.ts`).
- **Findings:**
  - Every new M213 field on `GameState` (`activeCampaignEnding?`, `completedEndConditionIds?`, `lineageHistory?`), on `HouseholdRecord` (`designatedHeirEntityId?`), and the new `AmbitionComponent` in `components` is **100% additive and optional** (exact same pattern M212 used for `households?` and `Age`/`Reproduction` components, which stayed on v5!).
  - Keeping `CURRENT_SAVE_SCHEMA_VERSION = 5` preserves full backward compatibility with existing v5 saves and all 684 existing tests while serializing and deserializing every M213 field cleanly.

### Q5. Succession Ownership & Soft-Lock Prevention (Quests, Items, Companions, Settlements, Outgoing Protagonist)
- **Risk:** Simply moving `ComponentType.Player` from Parent to Heir leaves the Heir without active main quests (`QuestLogComponent`), without settlement ownership (`SettlementSiteState.ownerEntityId`), with companions/livestock still bound via `ControllerLinkComponent.controllerEntityId === oldPlayerId`, and with key quest/heirloom items stranded on a corpse in a distant dungeon!
- **Findings:**
  - `succeedToHeir` must perform a clean, atomic ownership handoff:
    1. **Household & Settlements:** Call `transferHouseholdHead(state, household.id, heirId)` and update every `SettlementSiteState` where `ownerEntityId === outgoingPlayerId` via `updateAreaSettlement` (automatically syncing `MacroSiteRecord.ownerEntityId`).
    2. **Companions & Livestock:** Re-point `ControllerLinkComponent.controllerEntityId` (and `ownerEntityId` if present) from `outgoingPlayerId` to `heirId` across active and dormant areas so hired guards, cohorts, and livestock don't become orphaned.
    3. **Quests:** Merge/transfer active `QuestLogComponent` entries from `outgoingPlayerId` to `heirId` (preserving quest progress and completed quest IDs so campaign quests never soft-lock).
    4. **Legacy / Heirloom Items & Currency:** Transfer household treasury ownership automatically (shared via `HouseholdRecord`), plus optionally transfer items tagged `tag:heirloom` / `tag:quest_item` (or configurable inheritance policy — see Question #3 below!).
    5. **Outgoing Protagonist Disposition:**
       - On **death**: archive outgoing protagonist into `state.deceasedActors` via `archiveDeceasedActor`, drop non-inherited gear/corpse in their death area as normal, and record a `LegacyLineageEntry` (`disposition: 'deceased'`).
       - On **voluntary retirement**: remove `ComponentType.Player`, ensure the retired founder has an `AIComponent` + `ScheduleComponent` (so they stay alive as an elder NPC resident of the Homestead with intact social bonds to the heir!), and record a `LegacyLineageEntry` (`disposition: 'retired'`).

---

## 7. Open Design Questions for Confirmation Before Phase 2

Before drafting `./docs/implementation_plan.md`, please confirm the research above and share your preferences on these 4 design calls:

1. **Personal Ambitions Scope (Player + NPCs):**
   - *Recommendation:* Give **both** players and NPCs `AmbitionComponent` (`ambitions.json`). Players can select/switch their primary ambition in the Homestead / Legacy UI (and fulfill multiple over a lifetime), while NPCs can optionally start with template-assigned `ambitionIds` that evaluate on Tier 2 cadence and grant timed mood thoughts/facts when fulfilled. Does that match your vision, or should NPCs also pick ambitions dynamically?
2. **Save Schema Version (`v5` additive vs. `v6` bump):**
   - *Recommendation:* Stay on `CURRENT_SAVE_SCHEMA_VERSION = 5` (all new fields strictly optional & additive, identical to M212, keeping 100% compatibility with existing v5 saves and tests). Confirm?
3. **Item & Currency Inheritance Policy on Succession (Death vs. Voluntary Retirement):**
   - *Recommendation:*
     - Shared `HouseholdRecord.treasuryCopper` and `SettlementSiteState` ownership always transfer to the heir.
     - Quest/key items (`quest_item` / `heirloom` tags) always transfer to prevent soft-locks.
     - On **voluntary retirement**, the retired founder keeps their worn gear (since they remain alive as a Homestead elder NPC) while optionally handing over personal pocket currency to the household treasury; on **death**, non-heirloom carried gear stays on the fallen protagonist's corpse in the dungeon (classic roguelike corpse-run opportunity for the heir!). Does that feel right?
4. **Default Campaign & D&D 3.5e Showcase Content:**
   - *Recommendation:* Author showcase `ambitions.json` + `end_conditions.json` (with AwSW-style conditional `epilogueFragments`) in **`default`** (with `allowHeirContinuation: true` so players can experience succession & retirement out of the box) AND add a matching D&D 3.5e legacy/ending showcase in **`dnd35e-crypt`** (while keeping `classic` / `shroudgarde` / `modern-survival` backward-compatible with `allowHeirContinuation: false` by default). Sound good?
