# Milestone 206 Research Notes — Unified `WitnessedDeed` Evaluator SPOC, Diegetic Morality, Secrets & Hooks

> **Phase:** Phase 54 (Post-M200 Five Pillars — Pillar 1A)  
> **Milestone:** Milestone 206 (`docs/MILESTONES.md` lines 2763–2767)  
> **Primary Design References:** `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§K.4`, `§O.3`, `§O.7`, `§P`, `§Q #4`, `§R.2 #3`, `§S.1 #11`), `docs/ARCHITECTURE.md` (`§9.44–§9.48`), `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`, `AGENTS.md` (Golden Rules #1–#23).

---

## 1. Governing Architectural Standards & Constraints

All design and implementation work for Milestone 206 must adhere strictly to:
1. **ECS Data Purity & Immutability (`AGENTS.md §2–3`):** Pure functions transforming immutable `GameState`; strict TypeScript (`exactOptionalPropertyTypes: true`, zero `any`, explicit return types, exhaustive switches, zero magic literals — Rules #11, #12).
2. **Three-Tier Placement (`Rule #16`):**
   - **Tier 1 Console (`src/systems/`, `src/types/`, `src/constants/`, `src/utils/`, `src/core/`, `src/rendering/`):** Generic `WitnessedDeed` witness & consequence SPOC, normalized `SecretRecord` & `HookRecord` registries, gossip/investigation secret propagation, declarative `SocialAction` confrontation/exposure/leverage execution, diegetic dialogue/trade hooks, and Developer Debug Overlay inspector.
   - **Tier 2 Ruleset Cartridge (`src/rulesets/dnd35e/`):** Pure ruleset-specific hooks via `RulesetContract` (`evaluateDeedAgainstReligion?`, `evaluateDeedAgainstInvariants?`) evaluating alignment-descriptor deity tenets and vow/oath `watchedRules` without leaking 3.5e concepts into Tier 1.
   - **Tier 3 Content (`public/data/campaigns/*.json`, `rules.religion`, `social_actions.json`, `dialogue_pools.json`):** Declarative deed-tag tenets, virtue/taboo rules, social action entries, and procedural dialogue snippet rules.
3. **Zero Content-ID Branching (`Rule #21`):** Never branch on hardcoded deity IDs (`'pelor'`), template IDs (`'town_guard'`), faction IDs, or feat IDs (`'vow_of_poverty'`). Use semantic tags (`role:guard`, `role:clergy`, `act:*`), `rules.religion` tenet tables, `MemoryComponent.values` (`rules.psychology.valueTagBindings`), `PreferencesComponent.tabooTags`, `BondSlotRecord.roleTags` (`kin`), and `InvariantTrackEntry.watchedRules`.
4. **Acyclic Architecture (`lint:arch` / `.dependency-cruiser.cjs`):** `src/utils/trade.ts` lives under `src/utils/` (forbidden from participating in runtime cycles). Therefore `src/systems/social/secrets_hooks.system.ts` MUST remain strictly leaf-oriented and **never** import `src/utils/trade.ts` or `src/systems/reputation.system.ts`.
5. **Diegetic Player Presentation (`§S.1 #11`):** Morality, deity favor, penance debt, secrets, and hooks must NEVER leak as raw numerical meters in normal player UI/tooltips/dialogue. They are communicated strictly through diegetic cues (greetings, clergy/guard tone, atonement counsel, shop price annotations, gossip, and confrontation options), while full numerical breakdowns live exclusively in `DebugOverlay.tsx` gated behind `debugModeEnabled`.
6. **Authentic Live-Pipeline Testing (`Rule #22`) & SPOC Reuse (`Rule #23`):** Zero synthetic shortcut fixtures where live actors/systems can run; consolidate fragmented witness/consequence paths into one SPOC before adding new features.

---

## 2. Existing Primitives & Fragmentation Audit (`Rule #23`)

A direct audit of `src/` uncovered five major fragmentation points that Milestone 206 must consolidate rather than fork:

### 2.1 Fragmented 3D LoS Witness Scans (3 Separate Loops)
| File & Symbol | Current Behavior | Limitation / Fragmentation |
| :--- | :--- | :--- |
| `src/systems/reputation.system.ts:155` (`findCrimeWitnesses`) | Scans living, conscious, non-player actors within `radiusTiles` with 3D LoS (`has3DLineOfSight`) to victim or attacker. | Hard-filters to actors allied with `victimFactionId`. Completely misses neutral witnesses, third-party witnesses who care via personal values/taboos, same-deity observers, or kin/spouses belonging to a different faction! |
| `src/systems/social/privacy.ts:85` (`evaluateLocationPrivacy`) | Scans living, conscious non-participant actors within `maxWitnessDistanceTiles` with 3D LoS to `coord` (or same room). | Returns raw `witnessIds` without evaluating disguise suspicion (`IdentityMaskComponent`), values, taboos, or downstream reputation/gossip consequences. |
| `src/systems/social/social_action_executor.ts:1386` | Calls `evaluateLocationPrivacy(..., { privacyModeOverride: 'strict_spatial_los' })` inline during Step 12 to check if an aggrieved romantic partner witnessed an exclusivity breach. | Ignores all non-partner third-party LoS witnesses! If a townsperson catches a married NPC having an affair, no `SecretRecord` is created and no gossip can ever reach the betrayed spouse. |

### 2.2 Disconnected Moral, Religious, Vow & Gossip Pipelines
| Subsystem | Current State in Codebase | Gap Addressed by `evaluateWitnessedDeed` |
| :--- | :--- | :--- |
| **Crime Reputation (`reputation.system.ts`)** | `applyReputationCrime(state, attackerId, victimId, isKill)` updates `IdentityMaskComponent`, `MemoryComponent.factionStandings` + allied ripple, witness `grudges`, and `witnessed_crime` `OpinionModifier`. | Only accepts `(attackerId, victimId, isKill)` combat crimes. Ignores `SocialGraph` kin/spouse/lover bonds to `victimId`, witness `MemoryComponent.values` & `PreferencesComponent.tabooTags`, non-combat deeds (`act:theft`, `act:charity`, `act:desecration`, `act:exclusivity_breach`), secrets, and gossip. |
| **Religion & Piety (`religion.system.ts`)** | Exports `recordDeityFavorDelta`, `recordTabooViolation`, `atonePenanceAtAltar`, `prayAtAltarOrShrine`. | **Zero live callers** of `recordTabooViolation` exist anywhere in `src/`! No declarative bridge evaluates deeds against an actor's `ReligionComponent` or `rules.religion` deity tenets. |
| **Vows & Invariants (`invariant_track.system.ts` & `invariant_enforcement.ts`)** | `InvariantTrackComponent` stores `watchedRules` and calls `RulesetContract.onActorInvariantStateChanged` on breach. | Only checked by D&D 3.5e gear/alignment/combat hooks; general witnessed/committed deeds (`act:harm_innocent`, `act:murder`, `act:desecration`, `act:theft`) do not trigger invariant track evaluation. |
| **Gossip & Rumors (`gossip.system.ts` & `actions/dialogue.actions.ts`)** | `processRumorPropagationEvents` listens to `EntityDied`, `SchemeAdvanced`, `RivalryScheduled`, `RivalryResolved`, `AreaRespawned` (plus `MACRO_WORLD_RUMOR_RULE_ID` bypass in `deliverPendingRumorsToArea`). `processGossipIntent` copies a rumor string into `playerMemory.knowledge` with `tags: []`. | No `DeedWitnessed` event in `GameEventType`; no `DEED_GOSSIP_RUMOR_RULE_ID` allowing witness-sourced scandals/heroics to enter `pendingRumors` automatically; gossiping a secret rumor does not add the listener to a `SecretRecord`'s `knowerEntityIds` and does not gate sensitive secrets via `getWillingnessToShare`. |
| **Investigation & Schemes (`investigation.system.ts` & `scheme_recruitment.ts`)** | `ClueDiscovered` adds a `'secret'` knowledge entry and suspect `implicatesEntityId`; `scheme_recruitment.ts` evaluates `compromiseScore > 50` for random confessions. | No bridge turning `ClueDiscovered` into a leverageable `SecretRecord`, and no way for a player holding a `HookRecord` on a scheme minion (`AgreementComponent`) to compel confession/compliance cleanly via `executeSocialAction`. |

### 2.3 Missing Diegetic Feedback Consumers
- **`src/systems/social/procedural_dialogue.ts`**: `buildDialogueContextFactBag` currently projects 11 blocks including `speaker.deityId`, `rel.sameDeity`, and `speaker.hasActiveVows`, **but** does not yet project:
  - listener faction standing tier (`reviled | distrusted | neutral | respected | revered`),
  - listener deity piety tier (`anathema | disfavored | neutral | favored | chosen`) & `listener.hasPenanceDebt`,
  - speaker clergy/guard role flags (derived declaratively from tags/occupation/ReligionComponent),
  - secret/hook awareness (`rel.listenerHasSecretOnSpeaker`, `rel.speakerHasSecretOnListener`, `rel.listenerHasHookOnSpeaker`, `rel.listenerHookStrength`, `rel.speakerHasHookOnListener`).
- **`src/systems/dialogue.system.ts`**: `buildProceduralSocialBranchNode` exposes `resolveSocialActions` but has no dynamic secret-confrontation / secret-exposure / hook-leverage options or clergy atonement counsel branch.
- **`src/utils/trade.ts`**: `getTradePriceBreakdown` computes standing, haggling, annoyed/grateful, facets, social axes, and ruleset modifier — **but** does not yet factor in active `HookRecord` leverage discounts or shared-deity piety favor/penance modifiers.
- **`src/rendering/ui/modals/DebugOverlay.tsx`**: Already displays AI/Schedule, Social vs Player breakdown, edges, and Deceased Soul Archive — needs a **Standing, Piety, Secrets & Hooks** developer section.

---

## 3. Data-Model & Save Persistence Analysis

### 3.1 Normalized `SecretRecord` & `HookRecord` Registries on `GameState`
Following the exact M204 `GameState.deceasedActors` precedent (`§N.3 #1`, 5 MB save budget), secrets and hooks are stored in normalized top-level `GameState` records rather than duplicated across every actor's component:
- `GameState.socialSecrets?: Readonly<Record<string, SecretRecord>>`
- `GameState.socialHooks?: Readonly<Record<string, HookRecord>>`
- **Save Compatibility:** Because both fields are optional on `GameState` and `SerializedGameState` (hydrating cleanly to `undefined` / `{}` when omitted), **`CURRENT_SAVE_SCHEMA_VERSION = 2` remains 100% backward-compatible with M204/M205 v2 saves** without breaking existing save tests.
- **Entity ID Safety & Save Pruning (`src/core/save.ts`):**
  - `collectSecretsAndHooksEntityIds` registers all `subjectEntityId`, `accompliceEntityId`, `knowerEntityIds`, `holderEntityId`, and `targetEntityId` references into `computeSafeNextEntityId` so preserved IDs are never recycled.
  - `pruneSecretsAndHooksOnSave` trims expired/consumed hooks, prunes dead/unreachable entity references (preserving archived deceased IDs), and enforces soft caps (`MAX_STORED_SECRETS = 128`, `MAX_STORED_HOOKS = 128`).

### 3.2 `WitnessedDeed` SPOC Contract (`§K.4`)
```ts
export interface WitnessedDeed {
  readonly actorId: EntityId;
  readonly targetEntityId?: EntityId | undefined;
  readonly deedTags: ReadonlyArray<string>; // e.g., ['act:harm_innocent', 'act:murder', 'act:theft', 'act:charity', 'act:desecration', 'act:exclusivity_breach']
  readonly severity: number;                // 1..100
  readonly polarity?: 'negative' | 'positive' | 'neutral' | undefined;
  readonly areaId: string;
  readonly coord: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly requireLoSWitnesses: boolean;
  readonly witnessRadiusTiles?: number | undefined;
  readonly targetFactionId?: string | undefined;
  readonly isKill?: boolean | undefined;
  readonly summary?: string | undefined;
  readonly secretCategory?: SecretCategory | undefined;
  readonly createSecretIfUnexposed?: boolean | undefined;
  readonly skipStandingPenalty?: boolean | undefined;
}
```

### 3.3 Single-Pass Consequence Flow in `evaluateWitnessedDeed(state, deed)`
1. **3D LoS Witness Sweep + `IdentityMaskComponent` Escalation:**
   - Scans all living, conscious non-actor entities within `radiusTiles` with 3D LoS (`has3DLineOfSight`) to `deed.coord`, `actorPos`, or `targetPos` (excluding slain victim on `isKill`).
   - If `actorId` wears an unblown `IdentityMaskComponent` and the deed is negative/suspicious with witnesses present, escalates `suspicion` (scaled by `severity` / `isKill`); if suspicion stays below `maxSuspicion`, logs suspicion warning and shields public faction standing & personal witness grudges (while still evaluating actor's own internal religion/vows!).
2. **Witness Personal Reactions (`SocialGraphComponent`, `MemoryComponent`, `PreferencesComponent`):**
   - For every witness, evaluates:
     - **Kin / Positive Bond Amplification:** Checks `SocialGraphComponent` edges from `witness -> targetEntityId` for kin (`BOND_ROLE_TAG_KIN`), romantic (`spouse`, `lover`, `courting`), or positive (`friend`, `sworn_friend`, `oath_kin`) bonds! Harming or killing a witness's kin/lover amplifies opinion penalty (`×2.0` kin/spouse, `×1.5` lover/friend), adds `resentment` axis, appends a personal grudge, and emits `ThoughtSlot.WitnessedKinHarmed` (even across different factions!).
     - **Taboo & Value Evaluation:** Checks `deed.deedTags` against witness `PreferencesComponent.tabooTags` (triggers strong disapproval + `ThoughtSlot.WitnessedTabooDeed`), `PreferencesComponent.tagAffinities` (positive/negative reaction), and `MemoryComponent.values` via `rules.psychology.valueTagBindings` (M201 declarative map — e.g. `peace`, `compassion`, `honor`, `piety`!).
     - **Faction Ally Crime Reaction:** Preserves M204 behavior (`witnessed_crime` `OpinionModifier` + grudge when `witness` is allied to `victimFactionId` on negative combat/crime deeds).
     - **Positive Deed Appreciation:** For `polarity: 'positive'` deeds (`act:charity`, `act:mercy`, `act:heroism`, `act:atonement`), witnesses whose values/affinities/factions align grant positive `witnessed_virtue` `OpinionModifier`s and `respect`/`affection` axis bumps!
3. **Faction Standing & Allied Ripple (`MemoryComponent.factionStandings`):**
   - Applies standing delta (negative for crimes/hostile deeds, positive for pro-faction virtuous deeds) plus `alliedFactionRippleRatio` using existing `resolveReputationConfig`.
4. **Religion & Deity Piety (`religion.system.ts`):**
   - Invokes `evaluateDeedAgainstActorReligion(state, deed)`: checks `rules.religion` declarative tenets/taboos AND optional `RulesetContract.evaluateDeedAgainstReligion?(state, deed)` (D&D 3.5e checks deity/actor alignment ethos against deed tags without hardcoding deity IDs). Calls `recordTabooViolation` or `recordDeityFavorDelta`!
5. **Vows & Invariant Tracks (`invariant_track.system.ts`):**
   - Invokes `evaluateDeedAgainstInvariantTracks(state, deed)`: checks active `InvariantTrackEntry.watchedRules` / `watchedDeedTags` AND optional `RulesetContract.evaluateDeedAgainstInvariants?(state, deed)`. Calls `markInvariantTrackViolated` when a deed breaks an active vow/oath!
6. **Secrets & Gossip Propagation (`secrets_hooks.system.ts` & `gossip.system.ts`):**
   - Emits `GameEventType.DeedWitnessed` onto `state.events`.
   - When a deed qualifies as a secret (`createSecretIfUnexposed` or negative severity `>= DEFAULT_SECRET_MIN_SEVERITY` for taboos/exclusivity breaches/covert crimes), records/updates a `SecretRecord` via `recordSecret(...)` with witnesses + participants as initial knowers and enqueues a `DEED_GOSSIP_RUMOR_RULE_ID` pending rumor linked to `secretId` (or public deed rumor) into `state.pendingRumors` so `gossip.system.ts` propagates it across areas!

---

## 4. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream (Callers, Emitters, Authors, Tests) | Downstream (Consumers, Renderers, Validators, Saves) | Lateral (Sibling Systems, Registries, Docs) |
| :--- | :--- | :--- | :--- |
| **1. Generalized `evaluateWitnessedDeed` SPOC (`reputation.system.ts`)** | `applyReputationCrime`, `processReputationOnDamageEvents`, `processReputationOnKill`, `social_action_executor.ts` (exclusivity breach & `expose_secret`), future M207–214 theft/homestead/quest deeds, trigger consequences (`evaluate_deed`). | `SocialGraphComponent` edges/modifiers, `MemoryComponent` standings/grudges/thoughts, `ReligionComponent` favor/penance, `InvariantTrackComponent` status, `GameState.socialSecrets`, `GameState.events` (`DeedWitnessed`), `gossip.system.ts` (`pendingRumors`). | `reputation.constants.ts`, `personality.constants.ts` (`ThoughtSlot`), `src/types/events/interaction_events.types.ts`, `src/types/events.types.ts`, `DebugOverlay.tsx` event formatter, `docs/EMERGENT_SYSTEMS_INTERACTION.md`. |
| **2. Normalized `GameState.socialSecrets` & `GameState.socialHooks` (`secrets_hooks.system.ts`)** | `evaluateWitnessedDeed`, `social_action_executor.ts` (`confront_secret`, `expose_secret`, `call_in_hook`, exclusivity breach), `investigation.system.ts` (`ClueDiscovered`), `dialogue.actions.ts` (`processGossipIntent`), `knowledge.system.ts` (`transferKnowledge`). | `save.ts` (`serializeGameState`, `deserializeGameState`, `computeSafeNextEntityId`, `pruneSecretsAndHooksOnSave`), `utils/trade.ts` (`getTradePriceBreakdown`), `dialogue.system.ts` (`buildProceduralSocialBranchNode`), `procedural_dialogue.ts` (`DialogueContextFactBag`), `DebugOverlay.tsx`. | `src/types/game-state.types.ts`, `src/constants/social.constants.ts`, `src/core/bootstrap.ts` / `tests/helpers.ts` (optional fields default cleanly to `undefined`), `docs/ssot/ssot_console.json`. |
| **3. Declarative `rules.religion` & Cartridge Deed Hooks (`religion.system.ts`, `invariant_track.system.ts`, `ruleset.types.ts`, `dnd35e_ruleset.ts`)** | `evaluateWitnessedDeed`, `CampaignRulesSchema` (`src/types/campaign/meta.ts`), `dnd35e_ruleset.ts`. | `ReligionComponent` (`favorScore`, `penanceDebt`, `taboosViolated`), `InvariantTrackComponent` (`status: 'violated'`), `onActorInvariantStateChanged` (D&D 3.5e BoED vow suppression), `procedural_dialogue.ts` (clergy reactions), `utils/trade.ts` (clergy/piety pricing). | `src/types/campaign/meta.ts`, `src/editor/blank_slate_campaign.ts` (optional), `scripts/run-validator.ts`, `docs/ssot/ssot_dnd35e.json`. |
| **4. New Social Actions (`confront_secret`, `expose_secret`, `call_in_hook`) & Consequence Fields** | `DEFAULT_SOCIAL_ACTIONS` (`social_action_executor.ts`), `dialogue.system.ts` hub synthesis, `social_consequences.ts` (`execute_social_action` forwarding `secretId` & `useHookId`). | `SocialGraphComponent` (resentment/fear/opinion penalties on blackmail), `GameState.socialHooks` (hook grant/consume/cooldown), `GameState.socialSecrets` (`exposed = true`), `AgreementComponent` (scheme minion confession on hook leverage), `procedural_dialogue.ts` reply rules. | `src/types/trigger.types.ts`, `src/types/dialogue.types.ts`, `src/types/campaign/social.ts`, `DialogueModal.tsx` (automatically renders hub options without needing bespoke modal hacks!). |
| **5. Gossip Secret Propagation (`gossip.system.ts`, `dialogue.actions.ts`, `knowledge.system.ts`)** | `evaluateWitnessedDeed` queuing `DEED_GOSSIP_RUMOR_RULE_ID` rumors, `RumorItem.secretId` / `RumorItem.deedTags` optional fields, `processGossipIntent` checking URR `getWillingnessToShare` before divulging secret rumors. | `MemoryComponent.rumorPool` & `MemoryComponent.knowledge`, `SecretRecord.knowerEntityIds` updated when player/NPC learns a secret rumor via gossip or `transferKnowledge`, `deliverPendingRumorsToArea` handling `DEED_GOSSIP_RUMOR_RULE_ID`. | `src/types/components/actor_components.types.ts` (`RumorItem`), `src/types/campaign/social.ts` (`RumorItemSchema`), `src/types/knowledge.types.ts`. |
| **6. Diegetic Feedback & Debug Inspector (`procedural_dialogue.ts`, `dialogue.system.ts`, `trade.ts`, `DebugOverlay.tsx`)** | `buildDialogueContextFactBag`, `DEFAULT_DIALOGUE_POOLS`, `buildProceduralHubDialogueTree`, `getTradePriceBreakdown`, `DebugOverlay.tsx`. | Player dialogue text, clergy atonement counsel, guard/clergy/blackmailed greetings, trade buy/sell multipliers & annotations, Developer Debug Overlay (`debugModeEnabled` only). | `src/rendering/inspect_tooltip.ts` (verify NO raw morality/secret/hook numbers leak into non-debug Look tooltip — preserves `§S.1 #11`!), `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/MILESTONES.md`. |

---

## 5. Architecture & Edge-Case Risk Review (`Rule #9`)

1. **No Raw Number Leaks (`§S.1 #11`):** `inspect_tooltip.ts` must NOT display raw faction standing numbers, deity favor numbers, or secret/hook internals. All player-facing cues stay strictly qualitative/diegetic (greetings, clergy warnings, trade annotations like `"Leverage (-10%)"` / `"Sacred Disfavor (+15%)"`, and dialogue options).
2. **Preventing Double-Penalties on Combat Crimes:** Because `applyReputationCrime` will delegate to `evaluateWitnessedDeed`, existing M203/M204 tests that assert exact standing penalties (`-5` attack, `-25` kill), witness grudges, disguise suspicion, and `witnessed_crime` opinion modifiers (`-30`) must remain 100% deterministic and non-duplicated! We achieve this by keeping `applyReputationCrime` as the combat-crime adapter building a `WitnessedDeed` (`deedTags: isKill ? ['act:kill_nonhostile', 'act:murder'] : ['act:attack_nonhostile', 'act:assault']`, `severity: isKill ? 80 : 35`, `polarity: 'negative'`) and letting `evaluateWitnessedDeed` apply standing/grudge/opinion once cleanly.
3. **Preventing Infinite Recursion Between `expose_secret` and `evaluateWitnessedDeed`:** When `expose_secret` calls `evaluateWitnessedDeed` to broadcast public scandal fallout, pass `createSecretIfUnexposed: false` so exposing a secret never spawns a recursive duplicate secret!
4. **Preventing Circular Dependencies (`lint:arch`):**
   - `secrets_hooks.system.ts` imports ONLY `types/*`, `constants/*`, `core/ecs.ts`, `systems/message.system.ts`, `systems/world_clock.system.ts`, `systems/social/social_graph.system.ts`, and `systems/social/opinion_calculator.ts`.
   - `reputation.system.ts` imports `secrets_hooks.system.ts`, `religion.system.ts`, `invariant_track.system.ts`.
   - `social_action_executor.ts` imports `secrets_hooks.system.ts` and `reputation.system.ts`.
   - `utils/trade.ts` imports read-only `getStrongestUsableHook` from `secrets_hooks.system.ts` (acyclic!).
5. **Scheme Minion Compliance Cleanliness:** Rather than importing `scheme_recruitment.ts` into `social_action_executor.ts`, `call_in_hook` checks `ComponentType.Agreement` directly on `targetId` (pure ECS component read), sets `compromiseScore = 100`, removes `AgreementComponent`, emits `ClueDiscovered` implicating `agreement.mastermindId`, and records a scheme secret—reusing the exact Tier 1 Event Ledger & ECS components with zero tight coupling!
