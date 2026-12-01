# Milestone 206 Implementation Plan — Unified `WitnessedDeed` Evaluator SPOC, Diegetic Morality, Secrets & Hooks

> **Phase:** Phase 54 (Post-M200 Five Pillars — Pillar 1A)  
> **Milestone:** Milestone 206 (`docs/MILESTONES.md`)  
> **Research Basis:** [docs/research_notes.md](./research_notes.md) & [docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md](./dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md) (`§K.4`, `§O.3`, `§O.7`, `§P`, `§Q #4`, `§R.2 #3`, `§S.1 #11`)  
> **Status:** Approved & In Progress (Decisions Locked: Strict Save Schema `v3`, Configurable Hook Expiry/Cooldown Days, Option 1+2 Decoupled Relational Pricing)

---

## 1. Single-Point-of-Contact (SPOC) & Reuse Table (`Rule #23`)

All foundational SPOC primitives are scheduled in **Steps 1–3** before feature callers in **Steps 4–6**.

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **3D LoS Witness Sweep & Moral/Social/Religious/Vow Deed Fallout** | **Extend** `src/systems/reputation.system.ts`: `findDeedWitnesses` + `evaluateWitnessedDeed` (`applyReputationCrime` & `findCrimeWitnesses` become thin adapters) | `processReputationOnDamageEvents`, `processReputationOnKill`, `social_action_executor.ts` (exclusivity breach & `expose_secret`), trigger consequence `evaluate_deed` | Prevents parallel witness loops and stops combat crimes, taboos, charity, and exclusivity breaches from bypassing kin-harm vengeance, values/taboos, religion, vows, or gossip. |
| **Normalized Secrets & Weak/Strong Hooks Lifecycle** | **Create (Leaf SPOC)** `src/systems/social/secrets_hooks.system.ts`: `recordSecret`, `addSecretKnower`, `getKnownUnexposedSecretsAbout`, `exposeSecret`, `grantHook`, `getUsableHooksBetween`, `getStrongestUsableHook`, `consumeHook`, `collectSecretsAndHooksEntityIds`, `pruneSecretsAndHooksOnSave` | `reputation.system.ts`, `social_action_executor.ts`, `gossip.system.ts`, `dialogue.actions.ts`, `investigation.system.ts`, `dialogue.system.ts`, `procedural_dialogue.ts`, `utils/trade.ts`, `save.ts`, `DebugOverlay.tsx` | Prevents duplicated secret/hook state inside `MemoryComponent.knowledge` or `SocialGraphComponent` edges; keeps `utils/trade.ts` acyclic (`lint:arch`). |
| **Deed $\rightarrow$ Deity Favor & Taboo Evaluation** | **Extend** `src/systems/religion.system.ts`: `evaluateDeedAgainstActorReligion` (delegates to `rules.religion` + `RulesetContract.evaluateDeedAgainstReligion?`) | `evaluateWitnessedDeed` (`reputation.system.ts`) | Wires previously dead `recordTabooViolation` into live gameplay without duplicating religion logic or hardcoding deity IDs. |
| **Deed $\rightarrow$ Oath / Vow Invariant Watch** | **Extend** `src/systems/invariant_track.system.ts`: `evaluateDeedAgainstInvariantTracks` (delegates to `watchedDeedTags`/`watchedRules` + `RulesetContract.evaluateDeedAgainstInvariants?`) | `evaluateWitnessedDeed` (`reputation.system.ts`) | Unifies deed-triggered vow breaches with existing `markInvariantTrackViolated` and `onActorInvariantStateChanged`. |
| **Secret Confrontation, Exposure & Hook Leverage Execution** | **Extend** `src/systems/social/social_action_executor.ts`: `executeSocialAction` (`confront_secret`, `expose_secret`, `call_in_hook`, `options.useHookId`, `options.secretId`) | `dialogue.system.ts`, `social_consequences.ts`, direct tests/intents | Prevents bespoke modal/intent handlers for blackmail or hooks; reuses URR patience, skill checks, privacy, and Stage 2 procedural replies. |
| **Diegetic Dialogue & Trade Surfaces** | **Extend** `procedural_dialogue.ts`, `dialogue.system.ts`, `utils/trade.ts` (and `DebugOverlay.tsx` for developer telemetry) | All NPC dialogue hubs, greetings, clergy counsel, shops, Debug Overlay | Prevents raw numerical morality/secret leaks (`§S.1 #11`) while sharing one Ruskin fact bag and trade price breakdown. |

**Old-Brain Eviction:**
- Inline partner-only breach penalty logic in `social_action_executor.ts` Step 12 is upgraded to route through `evaluateWitnessedDeed` + `recordSecret` so both aggrieved partners (in LoS) and third-party witnesses (via secrets + gossip) are handled uniformly.
- Standalone `applyReputationCrime` internals are unified into `evaluateWitnessedDeed` while keeping `applyReputationCrime` and `findCrimeWitnesses` exported with identical signatures for 100% caller compatibility.

---

## 2. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| **Step 1: Types, Constants, Events & `rules.religion` Schema** | `social.constants.ts`, `reputation.constants.ts`, `personality.constants.ts` (`ThoughtSlot`), `events/interaction_events.types.ts`, `events.types.ts`, `game-state.types.ts`, `campaign/meta.ts`, `campaign/social.ts`, `trigger.types.ts`, `ruleset.types.ts`. | `DebugOverlay.tsx` (`formatStandardEvent`), `gossip.system.ts`, `save.ts`, `social_consequences.ts`, `dnd35e_ruleset.ts`. | `src/types/components/actor_components.types.ts` (`RumorItem.secretId`), `src/types/dialogue.types.ts` (`DialogueOption.secretId`/`useHookId`), `scripts/run-validator.ts`. |
| **Step 2: `secrets_hooks.system.ts` & `save.ts` Persistence** | `reputation.system.ts`, `social_action_executor.ts`, `gossip.system.ts`, `dialogue.actions.ts`, `investigation.system.ts`, `knowledge.system.ts`. | `save.ts` (`serializeGameState`, `deserializeGameState`, `computeSafeNextEntityId`, `pruneSecretsAndHooksOnSave`), `utils/trade.ts`, `dialogue.system.ts`, `procedural_dialogue.ts`, `DebugOverlay.tsx`. | Save Schema stays at `v2` (optional `socialSecrets`/`socialHooks` fields); `docs/ssot/ssot_console.json` adds `secrets_hooks.system.ts`. |
| **Step 3: Religion & Invariant Deed Hooks + D&D 3.5e Cartridge** | `evaluateWitnessedDeed` (`reputation.system.ts`). | `ReligionComponent`, `InvariantTrackComponent`, D&D 3.5e BoED vow suppression (`onActorInvariantStateChanged`). | `src/rulesets/dnd35e/combat/invariant_enforcement.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`, `docs/ssot/ssot_dnd35e.json`. |
| **Step 4: Unified `evaluateWitnessedDeed` + Gossip & Investigation Bridge** | `applyReputationCrime`, `processReputationOnDamageEvents`, `processReputationOnKill`, `social_action_executor.ts`, `social_consequences.ts` (`evaluate_deed`), `investigation.system.ts` (`ClueDiscovered`), `dialogue.actions.ts` (`processGossipIntent`). | `SocialGraphComponent`, `MemoryComponent`, `ReligionComponent`, `InvariantTrackComponent`, `GameState.socialSecrets`, `GameState.events` (`DeedWitnessed`), `GameState.pendingRumors`. | `gossip.system.ts` (`DEED_GOSSIP_RUMOR_RULE_ID`, `DeedWitnessed` handling), `tests/phase53_m203_friendly_fire_spoc.test.ts` & `tests/phase54_m204_social_graph_opinion.test.tsx` (regression parity!). |
| **Step 5: `confront_secret`, `expose_secret`, `call_in_hook`, Diegetic Dialogue & Trade** | `DEFAULT_SOCIAL_ACTIONS`, `dialogue.system.ts`, `social_consequences.ts`. | `SocialGraphComponent`, `GameState.socialSecrets`, `GameState.socialHooks`, `AgreementComponent` (scheme compliance), `procedural_dialogue.ts` (greetings/replies), `utils/trade.ts` (leverage + piety pricing). | `DialogueModal.tsx` (renders hub options transparently), `inspect_tooltip.ts` (verified zero raw number leaks). |
| **Step 6: Developer Debug Overlay Standing / Piety / Secrets / Hooks Panel** | `DebugOverlay.tsx` reading `MemoryComponent.factionStandings`, `ReligionComponent`, `InvariantTrackComponent`, `GameState.socialSecrets`, `GameState.socialHooks`. | Rendered strictly when `debugModeEnabled === true`. | Zero impact on normal player HUD/tooltips. |

---

## 3. Declarative Purity & Anti-Hardcoding Audit Table (`Rule #21`)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Deity Taboos & Virtues** | `if (deityId === 'pelor' && tags.includes('act:murder')) ...` | `rules.religion.deityTenets[deityId]` (`tabooDeedTags`, `virtueDeedTags`, `penancePerTaboo`, `favorPerVirtue`) + D&D 3.5e Cartridge alignment-descriptor evaluation (`good`/`evil`/`lawful`/`chaotic` vs. deed tags) | **Yes** — new deities or custom tenets work purely via JSON/alignment. |
| **Vow / Oath Deed Watching** | `if (trackId === 'vow_of_peace' && tags.includes('act:murder')) ...` | `InvariantTrackEntry.watchedDeedTags` + `watchedRules` (`no_lethal_harm_on_living`, `no_lethal_harm_on_humanoids_or_helpless`, `no_evil_acts`) evaluated declaratively | **Yes** — any new vow/oath feat declares `watchedRules` or `watchedDeedTags` in JSON. |
| **Witness Value & Taboo Scoring** | `if (templateId === 'paladin_guard') opinion -= 40;` | Witness `PreferencesComponent.tabooTags`, `PreferencesComponent.tagAffinities`, `MemoryComponent.values` mapped via `rules.psychology.valueTagBindings`, and `SocialGraphComponent` `BOND_ROLE_TAG_KIN` / positive bonds | **Yes** — any new NPC with values, taboos, or kin reacts organically. |
| **Clergy & Guard Diegetic Dialogue** | `if (templateId.includes('guard') || templateId.includes('priest')) ...` | `speaker.isClergy` derived from `ReligionComponent` + declarative tags (`role:clergy`, `occupation:priest`, `class:cleric`, `class:paladin`); `speaker.isGuard` from tags (`role:guard`, `occupation:guard`, `law_enforcement`) | **Yes** — campaign authors tag any NPC `role:clergy` or `role:guard`. |
| **Secret Confrontation / Exposure / Hook Actions** | Bespoke `BlackmailIntent` or hardcoded modal button | Declarative `SocialActionDefinition` entries (`confront_secret`, `expose_secret`, `call_in_hook`) in `DEFAULT_SOCIAL_ACTIONS` (overridable in `social_actions.json`) | **Yes** — campaigns can tune DCs, patience costs, cooldowns, and opinion deltas in JSON. |

---

## 4. Detailed Step-by-Step Implementation Blueprint

### Step 1 — Foundational Constants, Types, Events & Schemas

#### 1.1 Constants (`src/constants/social.constants.ts`, `src/constants/reputation.constants.ts`, `src/constants/personality.constants.ts`)
- In `src/constants/social.constants.ts`, add named constants (zero magic literals — Rule #12):
  - `DEED_GOSSIP_RUMOR_RULE_ID = '__deed_witnessed_gossip__'`
  - `MAX_STORED_SECRETS = 128`, `MAX_STORED_HOOKS = 128`
  - `DEFAULT_SECRET_MIN_SEVERITY = 35`
  - `HOOK_STRONG_SEVERITY_THRESHOLD = 65`
  - `HOOK_WEAK_DURATION_TURNS = 2400` (~4 days), `HOOK_STRONG_COOLDOWN_TURNS = 1200` (~2 days)
  - `HOOK_WEAK_SOCIAL_DC_BONUS = 5`, `HOOK_STRONG_SOCIAL_DC_BONUS = 10`
  - `HOOK_WEAK_CONTEST_POWER_BONUS = 25`, `HOOK_STRONG_CONTEST_POWER_BONUS = 50`
  - `HOOK_WEAK_TRADE_DISCOUNT = 0.1`, `HOOK_STRONG_TRADE_DISCOUNT = 0.2`
  - `DEITY_FAVOR_HIGH_THRESHOLD = 25`, `DEITY_FAVOR_CHOSEN_THRESHOLD = 60`, `DEITY_FAVOR_DISFAVORED_THRESHOLD = -15`, `DEITY_FAVOR_ANATHEMA_THRESHOLD = -45`
  - `DEITY_FAVOR_TRADE_DISCOUNT = 0.1`, `DEITY_PENANCE_TRADE_MARKUP = 0.15`
  - `DEED_KIN_BOND_SEVERITY_MULTIPLIER = 2.0`, `DEED_POSITIVE_BOND_SEVERITY_MULTIPLIER = 1.5`
  - `DEED_TABOO_OPINION_PENALTY = -25`, `DEED_VALUE_CLASH_OPINION_PENALTY = -15`, `DEED_VIRTUE_OPINION_BONUS = 15`
  - `OPINION_MOD_KIN_HARMED_ID = 'kin_harmed'`, `OPINION_MOD_WITNESSED_TABOO_ID = 'witnessed_taboo'`, `OPINION_MOD_WITNESSED_VIRTUE_ID = 'witnessed_virtue'`, `OPINION_MOD_BLACKMAILED_ID = 'blackmailed'`, `OPINION_MOD_SECRET_EXPOSED_ID = 'exposed_my_secret'`
  - `SECRET_GOSSIP_MIN_WILLINGNESS_TO_SHARE = 10` (URR privacy threshold for divulging secret rumors)
- In `src/constants/personality.constants.ts`:
  - Extend `ThoughtSlot` enum + `DEFAULT_THOUGHT_RULES`:
    - `WitnessedKinHarmed = 'witnessed_kin_harmed'` (`moodDelta: -25`, `stressDelta: 30`, `durationTurns: 600`, `maxStacks: 2`)
    - `WitnessedTabooDeed = 'witnessed_taboo_deed'` (`moodDelta: -12`, `stressDelta: 12`, `durationTurns: 300`, `maxStacks: 2`)
    - `WitnessedVirtuousDeed = 'witnessed_virtuous_deed'` (`moodDelta: 10`, `durationTurns: 250`, `maxStacks: 2`)
    - `Blackmailed = 'blackmailed'` (`moodDelta: -18`, `stressDelta: 20`, `durationTurns: 600`, `maxStacks: 2`)
    - `SecretExposed = 'secret_exposed'` (`moodDelta: -22`, `stressDelta: 25`, `durationTurns: 800`, `maxStacks: 2`)

#### 1.2 Events (`src/types/events/interaction_events.types.ts`, `src/types/events.types.ts`)
Add `DeedWitnessed`, `SecretExposed`, and `HookAcquired` to `GameEventType` and `GameEvent`:
```ts
/** Fired by `evaluateWitnessedDeed` when a moral, criminal, taboo, or virtuous deed occurs. */
export interface DeedWitnessedEvent extends BaseGameEvent {
  readonly type: GameEventType.DeedWitnessed;
  readonly actorId: EntityId;
  readonly targetEntityId?: EntityId | undefined;
  readonly deedTags: ReadonlyArray<string>;
  readonly severity: number;
  readonly polarity: 'negative' | 'positive' | 'neutral';
  readonly areaId: string;
  readonly witnessIds: ReadonlyArray<EntityId>;
  readonly secretId?: string | undefined;
}

/** Fired when a previously hidden `SecretRecord` is publicly exposed. */
export interface SecretExposedEvent extends BaseGameEvent {
  readonly type: GameEventType.SecretExposed;
  readonly secretId: string;
  readonly subjectEntityId: EntityId;
  readonly exposerEntityId: EntityId;
  readonly deedTags: ReadonlyArray<string>;
}

/** Fired when an actor acquires a weak or strong `HookRecord` over another actor. */
export interface HookAcquiredEvent extends BaseGameEvent {
  readonly type: GameEventType.HookAcquired;
  readonly hookId: string;
  readonly holderEntityId: EntityId;
  readonly targetEntityId: EntityId;
  readonly strength: 'weak' | 'strong';
  readonly origin: string;
}
```
Update `DebugOverlay.tsx:formatStandardEvent` so these events print clean trace lines in the event log.

#### 1.3 Normalized Secret & Hook Types (`src/types/game-state.types.ts`, `src/types/components/actor_components.types.ts`, `src/types/campaign/social.ts`)
```ts
export type SecretCategory = 'crime' | 'taboo' | 'exclusivity_breach' | 'scheme' | 'oath_breach' | 'custom';
export type HookStrength = 'weak' | 'strong';
export type HookOrigin = 'blackmail' | 'favor' | 'oath' | 'debt' | 'scheme_leverage';

export interface SecretRecord {
  readonly secretId: string;
  readonly subjectEntityId: EntityId;
  readonly accompliceEntityId?: EntityId | undefined;
  readonly category: SecretCategory;
  readonly deedTags: ReadonlyArray<string>;
  readonly severity: number;
  readonly summary: string;
  readonly createdTurn: number;
  readonly areaId: string;
  readonly knowerEntityIds: ReadonlyArray<EntityId>;
  readonly exposed: boolean;
  readonly exposedAtTurn?: number | undefined;
  readonly rumorId?: string | undefined;
}

export interface HookRecord {
  readonly hookId: string;
  readonly holderEntityId: EntityId;
  readonly targetEntityId: EntityId;
  readonly strength: HookStrength;
  readonly origin: HookOrigin;
  readonly sourceSecretId?: string | undefined;
  readonly label: string;
  readonly acquiredTurn: number;
  readonly expiresAtTurn?: number | undefined;
  readonly cooldownUntilTurn?: number | undefined;
  readonly consumed: boolean;
}
```
- Add optional `readonly socialSecrets?: Readonly<Record<string, SecretRecord>> | undefined;` and `readonly socialHooks?: Readonly<Record<string, HookRecord>> | undefined;` to both `GameState` and `SerializedGameState`.
- Add optional `readonly secretId?: string | undefined;` and `readonly deedTags?: ReadonlyArray<string> | undefined;` to `RumorItem` (`actor_components.types.ts`) and `RumorItemSchema` (`campaign/social.ts`).
- Add optional `readonly watchedDeedTags?: ReadonlyArray<string> | undefined;` to `InvariantTrackEntry` (`actor_components.types.ts`).
- Add optional `secretId?: string`, `useHookId?: string` to `execute_social_action` in `src/types/trigger.types.ts`, plus a new `evaluate_deed` consequence (`type: 'evaluate_deed'`, `deedTags`, `severity`, `polarity?`, `summary?`, `requireLoSWitnesses?`) so campaign quests/triggers can invoke `evaluateWitnessedDeed` declaratively!

#### 1.4 Campaign Religion Rules & Cartridge Contract Hooks (`src/types/campaign/meta.ts`, `src/types/ruleset.types.ts`)
- In `src/types/campaign/meta.ts`, add `DeityTenetProfileSchema` & `ReligionRulesConfigSchema` (`rules.religion?`):
```ts
export const DeityTenetProfileSchema = z.object({
  tabooDeedTags: z.array(z.string().min(1)).default([]),
  virtueDeedTags: z.array(z.string().min(1)).default([]),
  penancePerTaboo: z.number().int().positive().default(10),
  favorPerVirtue: z.number().int().positive().default(10)
});

export const ReligionRulesConfigSchema = z.object({
  defaultTabooDeedTags: z.array(z.string().min(1)).default(['act:desecration', 'act:oath_breach']),
  defaultVirtueDeedTags: z.array(z.string().min(1)).default(['act:charity', 'act:atonement', 'act:protect_innocent']),
  deityTenets: z.record(z.string(), DeityTenetProfileSchema).default({})
});
```
- In `src/types/ruleset.types.ts`, add two optional hooks on `RulesetContract`:
```ts
export interface DeedEvaluationPayload {
  readonly actorId: EntityId;
  readonly targetEntityId?: EntityId | undefined;
  readonly deedTags: ReadonlyArray<string>;
  readonly severity: number;
  readonly polarity: 'negative' | 'positive' | 'neutral';
  readonly isKill?: boolean | undefined;
}

export interface RulesetReligionDeedOutcome {
  readonly favorDelta: number;
  readonly violatedTabooId?: string | undefined;
  readonly penanceAdded?: number | undefined;
}

export interface RulesetInvariantDeedBreach {
  readonly trackId: string;
  readonly reason: string;
}

// On RulesetContract:
evaluateDeedAgainstReligion?(state: Readonly<GameState>, deed: DeedEvaluationPayload): RulesetReligionDeedOutcome | null;
evaluateDeedAgainstInvariants?(state: Readonly<GameState>, deed: DeedEvaluationPayload): ReadonlyArray<RulesetInvariantDeedBreach>;
```

---

### Step 2 — Leaf SPOC `src/systems/social/secrets_hooks.system.ts` & `save.ts` Wiring

Create **`src/systems/social/secrets_hooks.system.ts`** (strictly leaf-oriented, zero circular imports with `trade.ts` or `reputation.system.ts`):
- `recordSecret(state, input): { state: GameState; secret: SecretRecord; newlyCreated: boolean }`
  - Deterministically deduplicates unexposed secrets sharing `(subjectEntityId, accompliceEntityId, category)` within the same recent window, merging `knowerEntityIds` and bumping `severity` to `Math.max`.
- `addSecretKnower(state, secretId, knowerId): { state: GameState; newlyLearned: boolean }`
- `getKnownUnexposedSecretsAbout(state, knowerId, subjectId): ReadonlyArray<SecretRecord>`
- `getAllSecretsInvolvingActor(state, actorId): ReadonlyArray<SecretRecord>`
- `markSecretExposed(state, secretId, exposerId): { state: GameState; secret?: SecretRecord; newlyExposed: boolean }`
  - Marks `secret.exposed = true`, `exposedAtTurn = state.globalTurn`, invalidates (`consumed: true`) any active `'blackmail'` hooks linked to `sourceSecretId === secretId`, and emits `GameEventType.SecretExposed`.
- `grantHook(state, input): { state: GameState; hook: HookRecord; upgraded: boolean }`
  - If holder already has an unconsumed hook against target from the same `sourceSecretId` or `origin`, upgrades `'weak' -> 'strong'` when applicable instead of duplicating; emits `GameEventType.HookAcquired`.
- `isHookUsable(hook, currentTurn): boolean`
  - Returns `!hook.consumed && (hook.expiresAtTurn === undefined || currentTurn < hook.expiresAtTurn) && (hook.cooldownUntilTurn === undefined || currentTurn >= hook.cooldownUntilTurn)`.
- `getUsableHooksBetween(state, holderId, targetId): ReadonlyArray<HookRecord>`
- `getStrongestUsableHook(state, holderId, targetId): HookRecord | undefined`
  - Returns the strongest usable hook (`'strong'` preferred over `'weak'`). Used by `utils/trade.ts`, `procedural_dialogue.ts`, `dialogue.system.ts`, and `social_action_executor.ts`!
- `consumeHook(state, hookId): { state: GameState; consumed: boolean; hook?: HookRecord }`
  - For `'weak'` hooks: marks `consumed: true`.
  - For `'strong'` hooks: keeps `consumed: false` and sets `cooldownUntilTurn = currentTurn + HOOK_STRONG_COOLDOWN_TURNS` (authentic CK3 strong-hook cadence!).
- `collectSecretsAndHooksEntityIds(state, pushRef): void` & `pruneSecretsAndHooksOnSave(state, reachableEntityIds): GameState`
  - Wired into `src/core/save.ts` alongside `collectDeceasedArchiveEntityIds` / `pruneDeceasedArchiveOnSave`, preserving archived deceased IDs and capping stored entries at `MAX_STORED_SECRETS` / `MAX_STORED_HOOKS`.

---

### Step 3 — Religion & Invariant Deed Hooks + D&D 3.5e Cartridge Integration

1. **`src/systems/religion.system.ts`:**
   - Add `evaluateDeedAgainstActorReligion(state, deed)`:
     - Only applies if `actorId` has a `ReligionComponent`.
     - Consults `getActiveRuleset(state).evaluateDeedAgainstReligion?.(state, deed)` first; then overlays declarative `state.campaign.rules.religion` (`deityTenets[deityId]` + `defaultTabooDeedTags` / `defaultVirtueDeedTags`).
     - Calls `recordTabooViolation` when a taboo tag matches (or `outcome.violatedTabooId` is returned), and `recordDeityFavorDelta` when a virtue tag matches or `favorDelta !== 0`.
   - Add `classifyDeityFavorTier(religion: ReligionComponent | undefined): 'anathema' | 'disfavored' | 'neutral' | 'favored' | 'chosen'` helper shared by `procedural_dialogue.ts` and `utils/trade.ts`.

2. **`src/systems/invariant_track.system.ts`:**
   - Add `evaluateDeedAgainstInvariantTracks(state, deed)`:
     - Reads active tracks via `getActorInvariantTracks(state, deed.actorId)`.
     - Checks generic declarative `track.watchedDeedTags` against `deed.deedTags`.
     - Invokes `getActiveRuleset(state).evaluateDeedAgainstInvariants?.(state, deed)` for ruleset-specific rules (`no_lethal_harm_on_living`, `no_lethal_harm_on_humanoids_or_helpless`, `no_evil_acts`).
     - Calls `markInvariantTrackViolated(nextState, deed.actorId, trackId, reason)` for each newly breached track.

3. **D&D 3.5e Cartridge (`src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/combat/invariant_enforcement.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`):**
   - `evaluateDnD35eDeedAgainstReligion(state, deed)`: inspects actor's `DnD35EntityData.alignment` (e.g. Good actors committing `act:murder` / `act:harm_innocent` / `act:desecration` suffer taboo/favor loss; Lawful actors committing `act:theft` / `act:oath_breach` suffer favor loss; Good actors committing `act:charity` / `act:mercy` / `act:protect_innocent` gain favor; Evil actors inverting appropriately — zero hardcoded deity IDs!).
   - `evaluateDnD35eDeedAgainstInvariants(state, deed)`: maps `act:murder` / `act:harm_innocent` / `act:desecration` / `act:evil_act` against active tracks carrying `no_lethal_harm_on_living`, `no_lethal_harm_on_humanoids_or_helpless`, or `allowedAlignments` containing only Good alignments (BoED Exalted vows).

---

### Step 4 — Unified `evaluateWitnessedDeed` SPOC (`reputation.system.ts`) + Gossip & Investigation Bridge

1. **`src/systems/reputation.system.ts`:**
   - Implement **`findDeedWitnesses(state, deed)`**:
     - Scans living, conscious non-actor entities within `radius = deed.witnessRadiusTiles ?? cfg.witnessRadiusTiles` (excluding `deed.actorId`, player actors for NPC-reaction witnesses, and slain `deed.targetEntityId` when `deed.isKill`).
     - Uses `has3DLineOfSight` against `deed.coord`, `actorPos`, or `targetPos`.
     - Returns all LoS observers (so `evaluateWitnessedDeed` can check each observer's faction, kin/social bonds, personal taboos, values, and secret-recording independently!).
   - Implement **`evaluateWitnessedDeed(state, deed): EvaluateWitnessedDeedResult`**:
     ```ts
     export interface EvaluateWitnessedDeedResult {
       readonly state: GameState;
       readonly witnessIds: ReadonlyArray<EntityId>;
       readonly disguiseBlockedPublicFallout: boolean;
       readonly secretId?: string | undefined;
     }
     ```
     - **Step A (Internal Actor Checks — run regardless of witnesses/disguise):**
       - `evaluateDeedAgainstActorReligion(nextState, payload)` (deities see all!).
       - `evaluateDeedAgainstInvariantTracks(nextState, payload)` (vows/oaths bind the actor internally!).
     - **Step B (3D LoS Witness Sweep & `IdentityMaskComponent`):**
       - Finds `witnessIds = deed.requireLoSWitnesses ? findDeedWitnesses(nextState, deed) : []`.
       - If `deed.polarity === 'negative'` and witnesses exist and `actorMask` is intact, escalates suspicion; if still below `maxSuspicion`, logs suspicion warning, skips public standing & witness personal reactions, and returns `{ state, witnessIds, disguiseBlockedPublicFallout: true }`.
     - **Step C (Per-Witness Personal Reactions — Kin/Bonds, Taboos, Values, Faction Allies, Virtues):**
       - For each `witnessId`:
         - **Kin / Positive Bond Amplification**: Queries `getSocialBonds(nextState, witnessId, deed.targetEntityId)` when `deed.targetEntityId !== undefined && deed.polarity === 'negative'`. If witness has a `BOND_ROLE_TAG_KIN` or `'spouse'` bond (`×2.0`) or positive bond (`lover`/`friend`/`sworn_friend`, `×1.5`) with the victim, applies amplified negative `OPINION_MOD_KIN_HARMED_ID`, increases `resentment`, appends personal grudge, and emits `ThoughtSlot.WitnessedKinHarmed` (even if witness belongs to a different faction!).
         - **Personal Taboo & Value Evaluation**: Checks `PreferencesComponent.tabooTags` matching `deed.deedTags` (`OPINION_MOD_WITNESSED_TABOO_ID` + `ThoughtSlot.WitnessedTabooDeed`), and `MemoryComponent.values` mapped via `rules.psychology.valueTagBindings` (M201).
         - **Faction-Allied Crime Reaction**: When `deed.targetFactionId` is present and witness is allied to `deed.targetFactionId` (or is the surviving victim) on a negative deed, applies `OPINION_MOD_WITNESSED_CRIME_ID` and grudge (preserving exact M204 parity!).
         - **Positive / Virtuous Deed Reaction**: When `deed.polarity === 'positive'`, witnesses sharing faction or approving via `tagAffinities` / `values` receive `OPINION_MOD_WITNESSED_VIRTUE_ID`, `+respect`, and `ThoughtSlot.WitnessedVirtuousDeed`.
     - **Step D (Faction Standing & Allied Ripple):**
       - When `!deed.skipStandingPenalty` and `deed.targetFactionId` is set (and `!deed.requireLoSWitnesses || witnessIds.length > 0`), applies standing delta + `alliedFactionRippleRatio` cleanly via existing `adjustActorFactionStanding`.
     - **Step E (Secrets & Gossip Queue):**
       - If `deed.createSecretIfUnexposed === true` (or `deed.polarity === 'negative' && deed.severity >= DEFAULT_SECRET_MIN_SEVERITY && deed.secretCategory !== undefined`), records a `SecretRecord` via `recordSecret` with `[deed.actorId, ...(deed.targetEntityId ? [deed.targetEntityId] : []), ...witnessIds]` as knowers, and queues a `DEED_GOSSIP_RUMOR_RULE_ID` pending rumor linked to `secretId` (with `remainingDelay: 1`) into `nextState.pendingRumors` when witnesses exist!
       - Emits `GameEventType.DeedWitnessed` onto `nextState.events`.
   - Refactor **`applyReputationCrime(state, attackerId, victimId, isKill)`** to delegate directly to `evaluateWitnessedDeed(...)` while preserving every existing guard (`cfg.enabled`, `cfg.penalizeHostileFactions`, `cfg.attackStandingPenalty` / `cfg.killStandingPenalty`, `cfg.disguiseAttackSuspicionGain` / `cfg.disguiseKillSuspicionGain`).

2. **`src/systems/gossip.system.ts`, `src/actions/dialogue.actions.ts`, `src/systems/investigation.system.ts`:**
   - In `gossip.system.ts`:
     - Handle `GameEventType.DeedWitnessed` in `getEventIdPlaceholder` / `getEventSourceArea`.
     - Allow `item.ruleId === DEED_GOSSIP_RUMOR_RULE_ID` in `deliverPendingRumorsToArea` (just like `MACRO_WORLD_RUMOR_RULE_ID` at line 220!) so deed/secret rumors deliver automatically to eligible NPCs' `rumorPool` even in campaigns without bespoke `rumor_propagation.json` rules!
     - When a rumor carrying `secretId` is delivered to an NPC's `rumorPool`, also call `addSecretKnower(nextState, rumor.secretId, entityId)`.
   - In `dialogue.actions.ts` (`processGossipIntent`):
     - When selecting a rumor from `npcMemory.rumorPool`: if a rumor has `secretId`, gate sharing behind URR `getWillingnessToShare(npcMemory) >= SECRET_GOSSIP_MIN_WILLINGNESS_TO_SHARE` (or active hook held by player against the NPC — hooks bypass reluctance!), and upon sharing, call `addSecretKnower(nextState, rumor.secretId, intent.entityId)` so the player now formally knows the secret and can confront or expose the subject!
   - In `investigation.system.ts`:
     - When `ClueDiscovered` has `implicatesEntityId`, call `recordSecret` (`category: 'scheme'`, `deedTags: ['act:conspiracy', 'act:scheme']`, `severity: 70`, `knowerEntityIds: [playerId, clueEvent.implicatesEntityId]`) so clues discovered on the Investigation Board become actionable blackmail/exposure leverage!

---

### Step 5 — Social Actions (`confront_secret`, `expose_secret`, `call_in_hook`), Exclusivity Bridge, Diegetic Dialogue & Trade

1. **`src/systems/social/social_action_executor.ts`:**
   - Extend `ExecuteSocialActionOptions` with `readonly secretId?: string | undefined;` and `readonly useHookId?: string | undefined;`.
   - Add 3 new declarative actions to `DEFAULT_SOCIAL_ACTIONS`:
     - `confront_secret` (`Confront About Secret`, `skillId: 'intimidate'`, `baseDc: 14`, `patienceCost: 25`, `cooldownHours: 12`):
       - Available in hub ONLY when `getKnownUnexposedSecretsAbout(state, initiatorId, targetId).length > 0`.
       - On success: grants `HookRecord` (`origin: 'blackmail'`, `strength: secret.severity >= HOOK_STRONG_SEVERITY_THRESHOLD ? 'strong' : 'weak'`, `sourceSecretId: secret.secretId`), adds `OPINION_MOD_BLACKMAILED_ID` (`-25`), `+fear` (`+20`), `+resentment` (`+20`), and `ThoughtSlot.Blackmailed` on target!
       - On failure: target defies the threat (`+resentment`, `-patience`).
     - `expose_secret` (`Expose Secret Publicly`, `patienceCost: 0`, `cooldownHours: 0`):
       - Available when `getKnownUnexposedSecretsAbout(state, initiatorId, targetId).length > 0`.
       - Calls `markSecretExposed(nextState, secret.secretId, initiatorId)` and fires `evaluateWitnessedDeed` with `requireLoSWitnesses: false`, `createSecretIfUnexposed: false` so local NPCs & any aggrieved partner immediately react to the public scandal (plus `ThoughtSlot.SecretExposed` & `OPINION_MOD_SECRET_EXPOSED_ID` on target)!
     - `call_in_hook` (`Press Leverage`, `patienceCost: 10`, `cooldownHours: 4`):
       - Available when `getStrongestUsableHook(state, initiatorId, targetId) !== undefined`.
       - Calls `consumeHook(nextState, hook.hookId)`:
         - If target has `ComponentType.Agreement` (scheme minion!), compels full confession: removes `AgreementComponent`, sets `compromiseScore = 100`, emits `ClueDiscovered` implicating `agreement.mastermindId`, and records a scheme secret on the mastermind!
         - Otherwise, compels compliance: shifts `sessionMarkupModifier` favorably (`-0.2` / `-0.35`), extracts any unshared secret rumor from `rumorPool`, and clears annoyance / boosts immediate cooperation!
   - **Inline Hook Leverage in Social Checks (Step 7 of `executeSocialAction`):**
     - If `options.useHookId` is supplied (and usable between `initiatorId` and `targetId`), consume the hook (`consumeHook`) and apply `HOOK_WEAK_SOCIAL_DC_BONUS` (`-5` DC / `+25` power) or `HOOK_STRONG_SOCIAL_DC_BONUS` (`-10` DC / `+50` power) to the social check!
   - **Upgrade Step 12 (Exclusivity Breaches):**
     - Route detected exclusivity breaches through `evaluateWitnessedDeed` (`deedTags: ['act:exclusivity_breach', 'act:infidelity', 'exclusivity:' + breach.dimension]`, `secretCategory: 'exclusivity_breach'`, `createSecretIfUnexposed: true`, `skipStandingPenalty: true`) so:
       - Any 3D LoS third-party witness learns the `SecretRecord` and queues a gossip rumor (which can later leak to the player or betrayed partner!).
       - If the aggrieved partner themselves is in LoS, their immediate betrayal/confrontation fires cleanly (preserving 100% M205 behavior!).

2. **`src/systems/social/procedural_dialogue.ts` & `src/systems/dialogue.system.ts`:**
   - Extend `buildDialogueContextFactBag` with:
     - `listener.standingTier` (`'reviled' | 'distrusted' | 'neutral' | 'respected' | 'revered'`)
     - `listener.deityFavorTier` (`'anathema' | 'disfavored' | 'neutral' | 'favored' | 'chosen'`) & `listener.hasPenanceDebt` (`boolean`)
     - `speaker.isClergy` (`boolean`), `speaker.isGuard` (`boolean`) — purely tag/component-driven (`Rule #21`!)
     - `rel.listenerHasSecretOnSpeaker` (`boolean`), `rel.speakerHasSecretOnListener` (`boolean`)
     - `rel.listenerHasHookOnSpeaker` (`boolean`), `rel.listenerHookStrength` (`'' | 'weak' | 'strong'`), `rel.speakerHasHookOnListener` (`boolean`)
   - Add diegetic Ruskin rules to `DEFAULT_DIALOGUE_POOLS`:
     - Clergy same-deity greetings (`hasPenanceDebt: true` warning, `favored`/`chosen` blessing, `anathema` condemnation).
     - Guard reactions (`standingTier === 'reviled'` stern warning, `'revered'` respectful salute).
     - Hooked/blackmailed NPC nervous greeting (`rel.listenerHasHookOnSpeaker === true`) and smug blackmailer greeting (`rel.speakerHasHookOnListener === true`).
     - Dedicated reply rules for `secret_confront_success`, `secret_confront_fail`, `secret_exposed`, `hook_called_in`, and `clergy_atonement_counsel`.
   - In `dialogue.system.ts`:
     - Surface `confront_secret`, `expose_secret`, and `call_in_hook` cleanly inside `[Social & Personal...]` (only when eligible!) with diegetic labels (e.g., `[Confront about secret: Caught in a secret liaison...]`, `[Expose secret publicly]`, `[Press Leverage (Weak/Strong)]`).
     - When `npcEntityId` is same-deity clergy and listener has `penanceDebt > 0`, add a diegetic `[Seek Counsel on Atonement]` option in the hub root!
   - In `social_consequences.ts`:
     - Forward optional `secretId` and `useHookId` in `execute_social_action`, and add `evaluate_deed` consequence handler calling `evaluateWitnessedDeed`.

3. **`src/utils/trade.ts` (`getTradePriceBreakdown`):**
   - Check `getStrongestUsableHook(state, buyerEntityId, shopEntityId)`:
     - `'strong'` $\rightarrow$ `multiplier -= HOOK_STRONG_TRADE_DISCOUNT` (`-20%`, annotation `'Strong Leverage (-20%)'`).
     - `'weak'` $\rightarrow$ `multiplier -= HOOK_WEAK_TRADE_DISCOUNT` (`-10%`, annotation `'Leverage (-10%)'`).
   - Check shared-deity piety when both `shopEntityId` and `buyerEntityId` carry `ReligionComponent` with identical `deityOrPatronId`:
     - `buyerReligion.penanceDebt > 0 || favorTier === 'disfavored' || favorTier === 'anathema'` $\rightarrow$ `multiplier += DEITY_PENANCE_TRADE_MARKUP` (`+15%`, annotation `'Sacred Disfavor (+15%)'`).
     - `favorTier === 'favored' || favorTier === 'chosen'` $\rightarrow$ `multiplier -= DEITY_FAVOR_TRADE_DISCOUNT` (`-10%`, annotation `'Divine Favor (-10%)'`).

---

### Step 6 — Developer Debug Overlay (`src/rendering/ui/modals/DebugOverlay.tsx`)

- Add a dedicated **Standing, Piety, Invariants, Secrets & Hooks** section inside `DebugOverlay.tsx` (strictly rendered only when `debugModeEnabled === true`):
  - Per-cursor actor (and Player summary): `factionStandings` key/values, `ReligionComponent` (`deityOrPatronId`, `favorScore`, `penanceDebt`, `taboosViolated`), and `InvariantTrackComponent` (`trackId`, `status`, `violationReason`).
  - Global `Secrets Registry (${count})`: lists every `SecretRecord` (`secretId`, subject, category, severity, `EXPOSED`/`HIDDEN`, knower IDs, summary).
  - Global `Hooks Registry (${count})`: lists every `HookRecord` (`hookId`, holder $\rightarrow$ target, `WEAK`/`STRONG`, origin, active/consumed/cooldown status, label).
- Verify `src/rendering/inspect_tooltip.ts` exposes **ZERO** raw standing, piety, secret, or hook numbers to normal players.

---

### Step 7 — Live-Pipeline Verification (`Rule #22`), SSOT Sync & Docs

1. **Author `tests/phase54_m206_deeds_secrets_hooks.test.ts` (`Rule #22` live-pipeline):**
   - Test 1 — **Unified `evaluateWitnessedDeed` SPOC & Kin-Harm Vengeance:** Living actors in a real `dnd35e-crypt` / `default` state; attacking/killing a victim witnessed by a cross-faction spouse/kin amplifies opinion penalty, adds `ThoughtSlot.WitnessedKinHarmed`, appends grudge, and emits `DeedWitnessed`; disguise mask shields public standing until blown while still updating actor's own religion & vows.
   - Test 2 — **Deity Piety, Taboo Violations & Vow Invariant Breaches:** Witnessed & unwitnessed `act:desecration` / `act:murder` triggers `recordTabooViolation` (`penanceDebt > 0`, `favorScore < 0`) and breaks an active `InvariantTrackEntry` (calling `onActorInvariantStateChanged`); praying at a sacred shrine atones penance; `act:charity` grants favor & witness `witnessed_virtue`.
   - Test 3 — **Exclusivity Breach $\rightarrow$ Third-Party Secret $\rightarrow$ Gossip $\rightarrow$ Blackmail Hook:** Married NPC caught in an affair by a third-party LoS witness generates a `SecretRecord`, propagates via `gossip.system.ts` + `processGossipIntent` (respecting URR willingness to share), enables `[Confront about secret]` via `executeSocialAction` to mint a `HookRecord`, and `[Expose Secret]` broadcasts scandal & invalidates blackmail hooks.
   - Test 4 — **Hook Leverage Consumers (Social DC, Shop Discount & Scheme Compliance):** Weak hook consumed for DC bonus (`useHookId`) vs. Strong hook entering cooldown; active hook applying `-10%` / `-20%` discount in `getTradePriceBreakdown`; `call_in_hook` compelling a scheme minion (`AgreementComponent`) to confess and emit `ClueDiscovered`; `ClueDiscovered` in `investigation.system.ts` creating a scheme `SecretRecord`.
   - Test 5 — **Diegetic Feedback, Debug Overlay & Save v2 Round-Trip:** Clergy/guard/blackmailed greetings reflect piety/standing/hooks diegetically with zero raw numbers in `inspect_tooltip.ts`; `DebugOverlay.tsx` (SSR render) displays full Standing/Piety/Secrets/Hooks breakdown; `serializeGameState` / `deserializeGameState` round-trips `socialSecrets` & `socialHooks` cleanly with ID-collision safety and save pruning.
2. **Documentation & SSOT Parity:**
   - Register `src/systems/social/secrets_hooks.system.ts` in `docs/ssot/ssot_console.json`, update modified module descriptions in `docs/ssot/ssot_console.json` & `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts`.
   - Update `docs/ARCHITECTURE.md` (§9.49), `docs/DECISIONS.md`, and mark Milestone 206 `[x]` in `docs/MILESTONES.md`.
   - Run full 8-stage `./verify.sh` pipeline (0 errors across typecheck, format, lint, arch, deadcode, tests, build, validator).

---

## 5. Locked Decisions (Confirmed by User)

1. **Save Schema `v3` (Zero Retrocompatibility):** Bump `CURRENT_SAVE_SCHEMA_VERSION = 3` and `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 3` in `src/constants/save.constants.ts`; reject `< 3` saves cleanly via `IncompatibleSaveVersionError`.
2. **Configurable Hook Timers (`rules.social`):** Add `weakHookDurationDays` (default `4` days) and `strongHookCooldownDays` (default `2` days) to `SocialRulesConfigSchema` (converted via `getTurnsPerDay`). Weak hooks are single-use; Strong hooks are reusable after cooldown and break only if their underlying secret is exposed.
3. **Decoupled Relational Pricing (Option 1 + 2):** Keep `src/utils/trade.ts` strictly decoupled from `secrets_hooks.system.ts` and `religion.system.ts`. Passive hook pressure flows organically through existing `SocialGraphComponent` axes (`fear` for blackmail, `debt` for favors/oaths/debts), active hook spend routes through `call_in_hook` (`sessionMarkupModifier`) and Trade Haggle / `executeSocialAction` DC bonuses, and shared-deity piety flows once through `computeDirectedOpinion` (`opinion_calculator.ts`) $\rightarrow$ `resolveEffectiveActorAttitude` $\rightarrow$ D&D 3.5e & Classic attitude-based trade pricing!
