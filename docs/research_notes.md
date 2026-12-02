# Research Notes — Milestone 208 (Phase 56): Unified `DeedReactionRule` Approval Engine, Fame/Infamy & Jurisdictional Crime/Bounty SPOC

> **Scope:** Phase 56 — Milestone 208 (`docs/MILESTONES.md` lines 2783–2792)  
> **Status:** Research Compiled — Pending User Confirmation Before Code Edits  

---

## 1. Core Architectural Constraints & Rules Reiterated (`AGENTS.md` & `ARCHITECTURE.md`)

1. **Strict TypeScript Discipline (`Rule #11`, §3):** Zero `any`, explicit return types on all functions, `readonly` defaults, exhaustive `switch` statements (`assertNever`), and `exactOptionalPropertyTypes: true` (never assign `undefined` explicitly to optional fields — omit keys conditionally).
2. **Zero Magic Values (`Rule #12`):** Every gameplay threshold, bounty cap, fine multiplier, bribe DC offset, jail term, and renown modifier constant lives in `src/constants/reputation.constants.ts` or `src/constants/social.constants.ts`.
3. **Three-Tier Placement Heuristic (`Rule #16`):**
   - **Tier 1 Console (`src/systems/`, `src/types/`, `src/constants/`, `src/core/`):** Declarative `DeedReactionRule`, orthogonal **Fame** & **Infamy** renown storage/decay/tiers, universal `projectDeedTargetTags`, `LawProfileDefinition` jurisdictional rules, `BountyRecord` ledger + alias-isolation, and Guard resolution dialogue/consequence SPOCs.
   - **Tier 2 Cartridge (`src/rulesets/dnd35e/`, `src/rulesets/classic/`):** Translates `fame_tier` / `infamy_tier` / `wanted_tier` into ruleset skill modifiers (`Diplomacy`, `Intimidate`, `Gather Information` in D&D 3.5e) and trade/intimidation modifiers (Classic), plus projects Cartridge-specific target semantic tags (`type:*`, `subtype:*`, `alignment:*`) cleanly via `RulesetContract`.
   - **Tier 3 Content (`public/data/`):** `law_profiles.json` per campaign/faction/region, entity/faction `deedReactionRules`, and (in M209) `deities.json` reusing the exact `DeedReactionRule` schema.
4. **Baseline Rules + Declarative Modifiers / 4-Layer Matrix (`Rule #17`, `Rule #19`):** Fame/Infamy/Wanted mechanical bonuses in D&D 3.5e must emit tagged `StatModifier`s (`bonusType: 'circumstance'`, `sourcePath: 'reputation:renown/fame' | 'reputation:renown/infamy' | 'crime:wanted'`) evaluated through the 4-Stage Stat DAG — never ad-hoc inline skill arithmetic.
5. **Zero Content-ID Branching (`Rule #21`):** Engine/cartridge TypeScript code must never hardcode deity IDs, faction IDs, crime IDs, or settlement IDs (`if (deityId === 'heironeous')`). All approval/disapproval, rival-religion edicts, crime penalties, and bounties are data-driven tag/profile rules passing the *"New Content Mod" Litmus Test*.
6. **Single-Point-of-Contact & Zero Parallel Pipelines (`Rule #23`):** All deeds, kills, renown updates, bounty filings, disguise-to-true-actor bounty linking, currency debits, time skips, and guard settlements route through canonical SPOCs.
7. **Diegetic UI Separation:** Player-facing tooltips (`src/rendering/inspect_tooltip.ts`) and procedural Ruskin dialogue lines expose qualitative fame/infamy/wanted reputation strictly diegetically — zero raw numbers; raw Fame, Infamy, and Bounty ledgers are shown only inside `src/rendering/ui/modals/DebugOverlay.tsx`.
8. **Authentic Live-Pipeline Testing (`Rule #22`):** Integration and milestone tests build live characters/states, invoke live actions/dialogues/intents/deeds, and verify full Save/Load persistence.

---

## 2. Codebase Audit & Current State (Observed Architecture)

### 2.1 Deed Evaluation & Kill Hook (`src/systems/reputation.system.ts`, `src/systems/death.system.ts`)
- `evaluateWitnessedDeed(state, deed)` (M206) currently executes in 7 unified steps:
  1. Internal `evaluateDeedAgainstActorReligion` & `evaluateDeedAgainstInvariantTracks` (`skipInternalDeedChecks` opt-out).
  2. `findDeedWitnesses` (3D LoS within `witnessRadiusTiles`).
  3. `IdentityMaskComponent` suspicion absorption (`disguiseBlockedPublicFallout: true` while `suspicion < maxSuspicion`).
  4. Per-witness personal reactions: kin/bond harm (`OpinionModifier`), `PreferencesComponent.tabooTags`, `MemoryComponent.values`, faction-allied crime grudges, or positive-deed respect (`>= 20` severity).
  5. Faction standing delta & allied ripple (`adjustActorFactionStanding`).
  6. `SecretRecord` creation & `PendingRumorPropagation` seeding.
  7. `GameEventType.DeedWitnessed` emission.
- **Gaps for M208 / M209:**
  - `WitnessedDeed` lacks `effectTags?: ReadonlyArray<string>` and resolved `targetTags?: ReadonlyArray<string>`, so neither Faction/NPC rules nor M209 Deities can match target properties (`deity:hextor`, `faction:cult`, `type:undead`, `alignment:CE`) or effect descriptors (`descriptor:evil`).
  - `DeedEvaluationPayload` (passed to Cartridges) only carries `{ actorId, targetEntityId, deedTags, severity, polarity, isKill }` — it lacks `targetTags` and `effectTags`.
  - `processReputationOnKill` delegates directly to `applyReputationCrime`, which **early-returns** when `!cfg.penalizeHostileFactions` and the victim is hostile (`matrixRel === 'hostile' || victimAttitude === 'hostile'`). Consequence: killing a hostile worshipper of Hextor, an undead monster, or a wanted bandit **never** reaches internal Religion/Deity edicts, Invariant tracks, or positive Fame/Faction vendetta rules!

### 2.2 Renown (`MemoryComponent`), Disguises & Secrets
- `MemoryComponent` (`src/types/components/actor_components.types.ts:328`) currently stores `factionStandings: Record<string, number>`, `grudges`, `facts`, `facets`, `values`, `stress`, `thoughts`, `knowledge`, `rumorPool`, etc. It has **no** separate `fame`, `infamy`, `factionFame`, or `factionInfamy`.
- `IdentityMaskComponent` (`src/types/components/world_components.types.ts:393`) stores `{ type, disguisedAsFactionId, disguisedAsRaceId?, disguiseCheckTotal, suspicion, maxSuspicion }`. It lacks a persistent `aliasId` and `aliasDisplayName`, preventing crimes committed under a disguise from being billed against an isolated alias warrant ledger that only links back to the real actor when the disguise is blown or the crime secret is exposed.
- `SecretRecord` (`src/types/game-state.types.ts`) is indexed on `GameState.socialSecrets`. Adding an optional `linkedAliasId?: string` on `SecretRecord` (set when a witnessed/investigated disguised deed or cover secret is recorded) allows `executeSocialAction('expose_secret')` to transfer all outstanding `BountyRecord`s from `aliasId` to `subjectEntityId` automatically without hacking separate crime-secret code.

### 2.3 Religion & Attitudes (`src/systems/religion.system.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`)
- `evaluateDeedAgainstActorReligion` checks `RulesetContract.evaluateDeedAgainstReligion?` first, then falls back to `FALLBACK_DEFAULT_TABOO_DEED_TAGS` / `FALLBACK_DEFAULT_VIRTUE_DEED_TAGS`. Extending `RulesetContract.evaluateDeedAgainstReligion` cleanly by enriching `DeedEvaluationPayload` keeps backward compatibility while making rival-deity and descriptor edicts available in M208 and seamlessly powering M209 `DeityDefinition` rules.

### 2.4 Procedural Dialogue, Guards & Trade
- `src/systems/social/procedural_dialogue.ts` builds `DialogueContextFactBag` (lines 970–1147) and already computes `speaker.isGuard` via `isActorGuard(state, speakerId)`, `listener.deityFavorTier`, and `listener.standingTier`. Missing keys: `listener.fame`, `listener.infamy`, `listener.fameTier`, `listener.infamyTier`, `listener.wantedTier`, `listener.activeBountyFine`, `listener.activeBountyIsAlias`.
- `src/systems/dialogue.system.ts` already injects contextual root branches into both `buildProceduralHubDialogueTree` and `injectProceduralSocialBranchIntoStaticTree` (see `[Seek Counsel on Atonement]` via `canOfferClergyAtonementCounsel`). We can mirror this exact injection pattern cleanly for `[Address Active Warrant...]` when speaking to a Guard (`isActorGuard`) in a jurisdiction where the listener (visible alias or true identity) has an active bounty!
- `src/systems/trigger/social_consequences.ts` uses an exhaustive `satisfies Partial<Record<ConsequenceAction['type'], ...>>` map. Adding `{ type: 'resolve_bounty', settlementMode: 'pay_fine' | 'bribe' | 'serve_jail' }` integrates Guard resolution directly through canonical `DialogueOption.consequences`.
- `src/systems/currency.system.ts` already exposes canonical `getEntityCurrencyBalance` and `addEntityCurrency` (`-amount` atomic debit rejecting insufficient funds).
- `src/systems/world_time_skip.ts` already exposes canonical `advanceWorldTimeBulk(state, turns, playerId)` for jail sentences!

### 2.5 Cartridge Modifier Channels (`src/rulesets/dnd35e/`, `src/rulesets/classic/`)
- `evaluateDnD35eEntityDAG` (`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`) already consumes Console `MemoryComponent.moodTier` (lines 683–692) and `SocialGraphComponent` bonds (lines 694–703) using cache-invalidation keys (`moodTier`, `bondSynergySignature`) in `CachedEntityDAGEntry` (lines 150–151, 358–359). Note that `skill:diplomacy`, `skill:intimidate`, and `skill:gather_information` modifiers emitted into `extraModifiers` automatically flow through `evaluateDnD35ActorStatDAG` -> `evaluateActorSkillCheck` -> `getDnD35eActorSkillModifier`!
- Classic trade pricing (`src/rulesets/classic/classic_ruleset.ts`) reads `resolveEffectiveActorAttitude`; exposing a classic renown/intimidate hook or `getActorSkillModifier` / renown social bonus on `classicRulesetContract` keeps Console/Cartridge symmetry clean.

### 2.6 Campaign Schema, Loader, Editor, Validator & Save Schema v4
- Adding optional top-level campaign dictionary `law_profiles.json` (`campaign.lawProfiles: Record<string, LawProfileDefinition>`) mirrors `bond_types.json` (`bondTypes`) across exactly **10 touchpoints**: `src/types/campaign/social.ts`, `src/types/campaign.types.ts`, `src/constants/campaign.constants.ts`, `src/core/loader.ts`, `src/editor/blank_slate_campaign.ts`, `src/editor/workspace_file_service.ts`, `src/rendering/editor/editor_config.ts`, `scripts/run-validator.ts`, `tests/_helpers/fixtures.ts`, and `scripts/generate-ai-prompt-kit.ts` (plus `public/data/ai-prompt-kit/` parity!).
- Save schema currently sits at `CURRENT_SAVE_SCHEMA_VERSION = 3` (`MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 3`) in `src/constants/save.constants.ts`. Bumping to **`4`** (`CURRENT = 4`, `MIN_SUPPORTED = 4`) when adding `GameState.bounties` / `SerializedGameState.bounties` and `SecretRecord.linkedAliasId` requires updating `collectBountyEntityIds` + `pruneBountiesOnSave` in `src/core/save.ts`, plus the two existing schema-version assertions in `tests/social/deeds_secrets_hooks.test.tsx:766` and `tests/social/psychology_needs_registries.test.ts:171`.

---

## 3. Mandatory Existing Primitives & Fragmentation Audit (`Rule #23`)

| Recurring Operation / Concern | Existing Code State | Canonical SPOC Decision | Rationale / Duplicate Avoided |
| :--- | :--- | :--- | :--- |
| **Deed semantic evaluation & fallout** | `evaluateWitnessedDeed` in `src/systems/reputation.system.ts` | **Extend** `evaluateWitnessedDeed` | Keeps single entry point for LoS witnesses, disguise check, kin/taboo/values, standing, Fame/Infamy, `DeedReactionRule`, bounty creation, secrets, and events. |
| **Rule-based Approve/Disapprove matching** | Scattered ad-hoc tag checks in `reputation.system.ts`, `religion.system.ts`, `attitude_projection.ts` | **Create** `src/systems/social/deed_reaction.ts` (`DeedReactionRule`, `evaluateDeedReactionRules`, `projectDeedTargetTags`) | Single reusable matcher (`deedTagsAny/All`, `effectTagsAny`, `targetTagsAny/All/None`) for Factions, NPCs, Law Profiles, and M209 Deities (`Rule #17`, `#19`). |
| **Kill -> Deed routing** | `processReputationOnKill` exits early on hostile victims | **Extend** `processReputationOnKill` in `reputation.system.ts` | Routes ALL kills (`act:kill` + `act:kill_hostile` or `act:kill_nonhostile`) with projected `targetTags` through `evaluateWitnessedDeed`; hostile kills skip `applyReputationCrime` standing/bounty penalties when `!cfg.penalizeHostileFactions`, while still triggering edicts/vendettas/Fame. |
| **Target entity tag projection** | Inline reads in `attitude_projection.ts:746` & `opinion_calculator.ts:207` | **Create** `projectDeedTargetTags` in `deed_reaction.ts` + optional `RulesetContract.projectActorSemanticTags` | Avoids duplicating `TagsComponent`, `FactionComponent`, `ReligionComponent`, and Cartridge `creatureType` / `alignment` checks across `crime`, `reputation`, and `religion`. |
| **Orthogonal Fame / Infamy renown** | Missing; only signed `factionStandings` exist | **Create** helpers in `reputation.system.ts`: `recordActorRenownDelta`, `getEffectiveFame`, `getEffectiveInfamy`, `classifyFameTier`, `classifyInfamyTier` | Guarantees Fame and Infamy never cancel each other (`fame += pos`, `infamy += neg`) across global and per-faction buckets. |
| **Crime, Bounty & Alias Isolation** | Missing (`applyReputationCrime` only edits standing & grudge) | **Create** `src/systems/crime.system.ts` (`resolveJurisdictionLawProfile`, `recordCrimeBounty`, `linkAliasBountiesToTrueActor`, `resolveGuardBountySettlement`, `collectBountyEntityIds`, `pruneBountiesOnSave`) | Centralizes warrant ledger (`GameState.bounties`), disguise alias isolation (`bountySubjectKey`), secret-exposure linking, confiscation, fine/bribe/jail resolution, and save hygiene. |
| **Currency fine/bribe debit & jail skip** | Canonical helpers already exist in `currency.system.ts` & `world_time_skip.ts` | **Reuse** `addEntityCurrency`, `getEntityCurrencyBalance`, `formatCurrency`, and `advanceWorldTimeBulk` | Zero custom wallet mutation or manual `globalTurn +=` hacks. |
| **Guard dialogue injection** | `dialogue.system.ts` injects `[Seek Counsel on Atonement]` identically | **Extend** `dialogue.system.ts` (`canOfferGuardWarrantOptions` + shared injection path for Hub and Static guard trees) + `social_consequences.ts` (`resolve_bounty`) | Guard settlement UI works consistently whether a Guard uses procedural dialogue or an authored static `DialogueComponent`. |
| **Cartridge renown skill/price channels** | `dnd35e_dag_adapter.ts` injects mood & bond synergy modifiers into DAG | **Extend** `evaluateDnD35eEntityDAG` + `CachedEntityDAGEntry` (`renownSignature`) + `classic_ruleset.ts` | Skill checks (`Diplomacy`, `Intimidate`, `Gather Information`) stay 100% consistent across tooltips, sheets, dialogue, and trade. |
| **Disguise Identity Lifecycle** | `applyIdentityMask` & `evaluateDisguiseSuspicion` in `disguise.system.ts` | **Extend** `IdentityMaskComponent` (`aliasId`, `aliasDisplayName`), `applyIdentityMask`, and `linkAliasBountiesToTrueActor` on blown mask / `expose_secret` | Links alias bounties in one canonical place whenever a mask is stripped or secret exposed. |

---

## 4. M208 → M209 Forward Alignment (Rival Religions & Universal Worship)

By designing `DeedReactionRule` with Layer A tag predicates (`deedTagsAny`, `deedTagsAll`, `effectTagsAny`, `targetTagsAny`, `targetTagsAll`, `targetTagsNone`) and enriching `DeedEvaluationPayload` with `targetTags` + `effectTags`:
- Killing an NPC worshipping a rival god (`targetTags: ['deity:hextor', 'faction:iron_gauntlet', 'type:humanoid', 'alignment:LE']`) fires `act:kill` + `act:kill_hostile` (or `act:kill_nonhostile`) into `evaluateWitnessedDeed`.
- In **M208**, a faction `LawProfileDefinition` or `EntityTemplate.deedReactionRules` can immediately reward slaying hostiles (`deedTagsAny: ['act:kill_hostile']`, `targetTagsAny: ['faction:bandits']` → `+fameDelta`, `+standingDelta`) or punish crimes (`act:theft`, `act:murder`, `act:necromancy`) via `LawProfileDefinition.offenses`.
- In **M209**, `DeityDefinition.edicts` / `DeityDefinition.anathemas` will embed the **exact same `DeedReactionRuleSchema` array**, requiring zero changes to `deed_reaction.ts`, `death.system.ts`, or `evaluateWitnessedDeed`.

---

## 5. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Renderers / Validators / Saves) | Lateral (Mirrors / Sibling Content / Docs) |
| :--- | :--- | :--- | :--- |
| **`DeedReactionRuleSchema` + `deed_reaction.ts`** | Authored in `law_profiles.json`, `entities/*.json`, and (M209) `deities.json`; constructed in `reputation.system.ts` | Evaluated by `evaluateWitnessedDeed`; `whispers[]` written to Chronicle; signed deltas applied to Opinion, Standing, Fame/Infamy, Deity Favor, Invariants | M209 `DeityDefinition`; `ai-prompt-kit` schema docs; SSOT Registry (`ssot_console.json`) |
| **`MemoryComponent` Fame/Infamy fields (`fame`, `infamy`, `factionFame`, `factionInfamy`)** | Updated exclusively via `recordActorRenownDelta` inside `reputation.system.ts` & `deed_reaction` rules; initialized default `0` in `createDefaultMemoryComponent` | Consumed by `classifyFameTier` / `classifyInfamyTier`, `DialogueContextFactBag`, `dnd35e_dag_adapter.ts` (`renownSignature`), `classic_ruleset.ts`, `DebugOverlay.tsx`, `save.ts` | Does NOT cancel each other; clearing a bounty never reduces `infamy`; `inspect_tooltip.ts` omits raw numbers |
| **`IdentityMaskComponent` (`aliasId`, `aliasDisplayName`) & `SecretRecord.linkedAliasId`** | Generated in `applyIdentityMask` (`disguise.system.ts`); stamped onto `SecretRecord` when a disguised crime occurs | Checked by `recordCrimeBounty` (stores bounty under `subjectKey = aliasId` while disguise holds) & `linkAliasBountiesToTrueActor` (merges on blown mask or `expose_secret`) | Test fixtures constructing `IdentityMask` manually without `applyIdentityMask` remain valid (`aliasId` optional -> fallback deterministic key `alias:actor_<id>` if omitted cleanly) |
| **Universal `processReputationOnKill` (`act:kill` + `targetTags`)** | Called by `death.system.ts` on all non-player kills where `resolvedKillerId !== undefined` | Gates standing/bounty crime fallout on non-hostile or `penalizeHostileFactions: true`; passes `targetTags` + `act:kill_hostile` to internal Deity/Fame/Faction `DeedReactionRule`s | `DND35e` & `Classic` kill callers; quest kill triggers unaffected (`processQuestEvent` stays separate) |
| **`LawProfileDefinitionSchema` (`law_profiles.json`) & `GameState.bounties`** | Loaded by `loader.ts` & `tests/_helpers/fixtures.ts`; mutated by `crime.system.ts` | Read by `dialogue.system.ts`, `procedural_dialogue.ts`, `crime.system.ts`, `campaign_validator.ts`, `DebugOverlay.tsx`, `save.ts` | `editor_config.ts`, `blank_slate_campaign.ts`, `workspace_file_service.ts`, `run-validator.ts`, `ai-prompt-kit` mirror |
| **Guard `resolve_bounty` consequence & Dialogue injection** | Added to `ConsequenceActionSchema` (`trigger.types.ts`); injected by `dialogue.system.ts` for `isActorGuard` NPCs | Executed by `socialConsequences.resolve_bounty` (`social_consequences.ts`) calling `resolveGuardBountySettlement` (fine/bribe/jail via `currency.system.ts` & `world_time_skip.ts`) | Must keep `Rule` 21/100% deterministic in tests via optional `forcedRoll` / deterministic RNG |
| **D&D 3.5e & Classic Skill / Renown Modifiers** | Read from `MemoryComponent` renown + `GameState.bounties` inside `evaluateDnD35eEntityDAG` and `classic_ruleset.ts` | Emits `circumstance` `StatModifier`s on `skill:diplomacy`, `skill:intimidate`, `skill:gather_information`; `renownSignature` busts `campaignEntityDagCache` | `DnD35e` Character Sheet skills display, dialogue/trade social checks |
| **`CURRENT_SAVE_SCHEMA_VERSION` (`3 -> 4`)** | `src/constants/save.constants.ts` | `serializeGameState`, `deserializeGameState`, `computeSafeNextEntityId`, `pruneBountiesOnSave` in `src/core/save.ts`; throws `IncompatibleSaveVersionError` for v3 & older | Two existing tests (`deeds_secrets_hooks.test.tsx:766`, `psychology_needs_registries.test.ts:171`) must be updated cleanly to assert `4` and rejection of `v3` |
| **Validation & SSOT Registries** | New `src/systems/social/deed_reaction.ts` & `src/systems/crime.system.ts` | `run-validator.ts` SSOT parity requires updating `docs/ssot/ssot_console.json` & running `bun scripts/map-codebase.ts`; `ai-prompt-kit` parity requires mirror sync if `default/law_profiles.json` is added | `knip` (`lint:deadcode`) requires all exported helpers/schemas to be referenced |
