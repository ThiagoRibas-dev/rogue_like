# Implementation Plan — Milestone 208 (Phase 56): Unified `DeedReactionRule` Approval Engine, Fame/Infamy & Jurisdictional Crime/Bounty SPOC

> **Reference:** [docs/research_notes.md](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/docs/research_notes.md) & [docs/MILESTONES.md](file:///export/DownloadsSSD/Projects/Game%20Dev/rogue-like/docs/MILESTONES.md#L2783-L2792)  
> **Status:** Drafted & Enhanced — Pending User Authorization Before Code Edits (`AGENTS.md` Golden Rule #5)

---

## 1. Single-Point-of-Contact (SPOC) & Reuse Table (`Rule #23`)

| Operation / Concern | Canonical SPOC Unit | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Tag-conditional approval / disapproval** | **Create** `src/systems/social/deed_reaction.ts` (`matchesDeedReactionRule`, `evaluateDeedReactionRules`, `projectDeedTargetTags`) | `reputation.system.ts`, `crime.system.ts`, future M209 `religion.system.ts` | Prevents per-system `if (tag === ...)` switch chains for NPCs, Factions, Law Profiles, and Deities. |
| **Orthogonal Fame & Infamy renown** | **Create** helpers in `src/systems/reputation.system.ts` (`recordActorRenownDelta`, `getEffectiveFame`, `getEffectiveInfamy`, `classifyFameTier`, `classifyInfamyTier`) | `evaluateWitnessedDeed`, `crime.system.ts`, `procedural_dialogue.ts`, `dnd35e_dag_adapter.ts`, `classic_ruleset.ts` | Prevents Fame/Infamy cancellation (`Rule #18`) and centralizes qualitative tier thresholds. |
| **Deed & Universal Kill evaluation** | **Extend** `evaluateWitnessedDeed` & `processReputationOnKill` (`src/systems/reputation.system.ts`) | `death.system.ts`, `processReputationOnDamageEvents`, `social_consequences.ts` (`evaluate_deed`) | Ensures hostile kills (`act:kill_hostile` + `targetTags`) reach internal Deity/Faction edicts and Fame rules without corrupting neutral crime penalties. |
| **Disguise Alias ID & Bounty Linking** | **Extend** `applyIdentityMask` (`disguise.system.ts`) + **Create** `linkAliasBountiesToTrueActor` (`crime.system.ts`) | `evaluateWitnessedDeed` (blown disguise), `evaluateDisguiseSuspicion`, `executeSocialAction('expose_secret')` | Eliminates split alias-to-actor bounty merge logic across stealth and social paths. |
| **Jurisdictional Crime, Bounty & Guard Settlement** | **Create** `src/systems/crime.system.ts` (`resolveJurisdictionLawProfile`, `recordCrimeBounty`, `resolveGuardBountySettlement`, `classifyActorWantedTier`) | `evaluateWitnessedDeed`, `social_consequences.ts`, `dialogue.system.ts`, `save.ts` | Single warrant ledger (`GameState.bounties`) using canonical `currency.system.ts` & `world_time_skip.ts`. |
| **Cartridge Renown & Target Tag Hooks** | **Extend** `RulesetContract` (`projectActorSemanticTags?`), `dnd35e_dag_adapter.ts`, `classic_ruleset.ts` | `projectDeedTargetTags`, `evaluateActorSkillCheck`, D&D 3.5e Sheet/Dialogue, Classic checks | Pure Layer B `StatModifier`s with `renownSignature` cache invalidation; zero UI/dialogue duplication. |

---

## 2. Declarative Purity & Anti-Hardcoding Audit (`Rule #21`)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Rival deity / faction kill favors** | `if (killerDeity === 'heironeous' && victimDeity === 'hextor')` in `.ts` | `DeedReactionRuleSchema` (`deedTagsAny: ['act:kill']`, `targetTagsAny: ['deity:hextor']`) + `projectDeedTargetTags` (`deity:<id>`, `faction:<id>`, `type:<id>`, `alignment:<id>`) | **Yes** |
| **Faction crimes, fines & contraband confiscations** | Hardcoded switch on `'act:theft'` / `'act:murder'` fine amounts in `.ts` | `LawProfileDefinitionSchema` + `CrimeOffenseRuleSchema` in campaign `law_profiles.json` | **Yes** |
| **Guard bribes & jail duration scaling** | Fixed constants ignoring settlement severity | Declarative `LawProfileDefinition` fields (`bribeMultiplier` default `0.65`, `jailTurnsPerFineUnit`, `confiscateStolenOnArrest`, `allowBribe`, `allowFineSettlement`) + contextual disposition failure reaction + Fallback Console defaults | **Yes** |
| **Fame/Infamy/Wanted skill modifiers** | `if (skillId === 'intimidate') bonus += infamyTier * 2` inside dialogue | Campaign-configurable `rules.reputation.renownSkillModifiers` table (`RenownSkillModifierTableSchema`, with Console `DEFAULT_RENOWN_SKILL_MODIFIERS` fallback) mapped into pure Layer B `StatModifier`s (`type: 'circumstance'`, `sourcePath: 'reputation:...'`) in Cartridge | **Yes** |
| **Guard & Renown dialogue lines** | Inline string building inside `dialogue.system.ts` | `DialogueContextFactBag` (`listener.fameTier`, `listener.infamyTier`, `listener.wantedTier`) + Stage 2 `DIALOGUE_SNIPPET_RULES` | **Yes** |

---

## 3. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| `DeedReactionRuleSchema`, `LawProfileDefinitionSchema` (`social.ts`) | `law_profiles.json`, `entities/*.json`, M209 `deities.json` | `deed_reaction.ts`, `crime.system.ts`, `campaign_validator.ts`, `ZodFormRenderer` | `campaign.constants.ts`, `loader.ts`, `editor_config.ts`, `blank_slate_campaign.ts`, `workspace_file_service.ts`, `generate-ai-prompt-kit.ts`, `tests/_helpers/fixtures.ts` |
| `MemoryComponent` renown fields + `IdentityMaskComponent.aliasId` + `SecretRecord.linkedAliasId` | `createDefaultMemoryComponent`, `applyIdentityMask`, `recordSecret` | `reputation.system.ts`, `crime.system.ts`, `dnd35e_dag_adapter.ts`, `classic_ruleset.ts`, `DebugOverlay.tsx`, `save.ts` | Inspect tooltip stays diegetic (zero numbers); existing `IdentityMask` tests without `aliasId` degrade safely to fallback `alias:actor_<id>` |
| `GameState.bounties` + `CURRENT_SAVE_SCHEMA_VERSION = 4` | `crime.system.ts` (`recordCrimeBounty`, `resolveGuardBountySettlement`) | `save.ts` (`serializeGameState`, `deserializeGameState`, `computeSafeNextEntityId`, `pruneBountiesOnSave`), `DebugOverlay.tsx` | Update `deeds_secrets_hooks.test.tsx:766` & `psychology_needs_registries.test.ts:171` to expect `CURRENT_SAVE_SCHEMA_VERSION === 4` |
| `processReputationOnKill` + `DeedEvaluationPayload` enrichment | `death.system.ts` (`processDeathSystem`) | `reputation.system.ts`, `religion.system.ts`, `dnd35e/skills/attitude_projection.ts` | Preserves non-penalizing dungeon combat when `!cfg.penalizeHostileFactions` |
| `resolve_bounty` Consequence + Guard Dialogue Injection | `dialogue.system.ts` (`buildProceduralHubDialogueTree`, static injection) | `social_consequences.ts` -> `resolveGuardBountySettlement` -> `currency.system.ts` / `world_time_skip.ts` | `procedural_dialogue.ts` `DialogueContextFactBag` & Ruskin snippets |
| `public/data/campaigns/{default,dnd35e-crypt,shroudgarde}/law_profiles.json` | Campaign authors & M208 fixtures | `scripts/run-validator.ts` (`ai-prompt-kit` mirror check!) | Sync `public/data/ai-prompt-kit/law_profiles.json` or `scripts/generate-ai-prompt-kit.ts` |

---

## 4. Detailed Implementation Steps & Code Snippets

### Step 1: Constants, Zod Schemas, Components & Save v4 Contracts
**Files:**
- `src/constants/reputation.constants.ts` (add renown tiers, `DEFAULT_RENOWN_SKILL_MODIFIERS`, default offense fine/jail/bribe rates, bounty cap, timed `OPINION_MOD_BRIBE_ATTEMPT_ID`)
- `src/constants/social.constants.ts` (add `DEED_TAG.Kill`, `DEED_TAG.KillHostile`, `DEED_TAG.Necromancy`, `DEED_TAG.Bribery`, `BARK`/opinion constants)
- `src/types/campaign/meta.ts` (add optional `RenownSkillModifierTableSchema` on `ReputationConfigSchema` so Fame/Infamy/Wanted skill modifiers are declarative & campaign-tunable)
- `src/constants/save.constants.ts` (bump `CURRENT_SAVE_SCHEMA_VERSION = 4`, `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 4`)
- `src/types/campaign/social.ts` (add `DeedReactionRuleSchema`, `CrimeOffenseRuleSchema`, `LawProfileDefinitionSchema`)
- `src/types/campaign/entity.ts` (add optional `deedReactionRules: z.array(DeedReactionRuleSchema).optional()` on `EntityTemplateSchema`)
- `src/types/campaign.types.ts` (add `lawProfiles: z.record(z.string(), LawProfileDefinitionSchema).default({})` to `CampaignDataSchema`)
- `src/types/components/actor_components.types.ts` (extend `MemoryComponent` with `fame?`, `infamy?`, `factionFame?`, `factionInfamy?`, `deedReactionRules?`)
- `src/types/components/world_components.types.ts` (extend `IdentityMaskComponent` with `aliasId?`, `aliasDisplayName?`)
- `src/types/game-state.types.ts` (add `SecretRecord.linkedAliasId?`, `BountyOffenseEntry`, `BountyRecord`, `GameState.bounties?`, `SerializedGameState.bounties?`)
- `src/types/ruleset.types.ts` (extend `DeedEvaluationPayload` with `targetTags?`, `effectTags?`; extend `RulesetReligionDeedOutcome` with `whisperText?`; add `RulesetContract.projectActorSemanticTags?`)
- `src/types/trigger.types.ts` (add `resolve_bounty` to `ConsequenceActionSchema`)
- `src/types/events/interaction_events.types.ts` & `src/types/events.types.ts` (optional `BountyRecordedEvent` / `BountyResolvedEvent` if emitted cleanly)

```ts
// src/types/campaign/social.ts
export const DeedReactionPolaritySchema = z.enum(['approve', 'disapprove', 'edict', 'anathema']);
export type DeedReactionPolarity = z.infer<typeof DeedReactionPolaritySchema>;

export const DeedReactionSeveritySchema = z.enum(['minor', 'moderate', 'major', 'mortal']);
export type DeedReactionSeverity = z.infer<typeof DeedReactionSeveritySchema>;

export const DeedReactionRuleSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1).optional(),
    polarity: DeedReactionPolaritySchema,
    severity: DeedReactionSeveritySchema.default('moderate'),
    deedTagsAny: z.array(z.string().min(1)).default([]),
    deedTagsAll: z.array(z.string().min(1)).default([]),
    effectTagsAny: z.array(z.string().min(1)).default([]),
    targetTagsAny: z.array(z.string().min(1)).default([]),
    targetTagsAll: z.array(z.string().min(1)).default([]),
    targetTagsNone: z.array(z.string().min(1)).default([]),
    opinionDelta: z.number().int().default(0),
    standingDelta: z.number().int().default(0),
    fameDelta: z.number().int().default(0),
    infamyDelta: z.number().int().default(0),
    favorDelta: z.number().int().default(0),
    penanceAdded: z.number().int().nonnegative().default(0),
    axisDeltas: z.record(z.string(), z.number().int()).optional(),
    addsPersonalGrudge: z.boolean().default(false),
    whisperText: z.string().min(1).optional(),
    barkText: z.string().min(1).optional()
  })
  .strict();
export type DeedReactionRule = z.infer<typeof DeedReactionRuleSchema>;

export const CrimeOffenseRuleSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    deedTagsAny: z.array(z.string().min(1)).min(1),
    targetTagsNone: z.array(z.string().min(1)).default([]),
    baseFineUnits: z.number().int().nonnegative().default(50),
    infamyDelta: z.number().int().nonnegative().default(10),
    arrestable: z.boolean().default(true),
    confiscateStolen: z.boolean().default(true),
    allowFineSettlement: z.boolean().default(true),
    allowBribe: z.boolean().default(true),
    jailTurnsOverride: z.number().int().positive().optional()
  })
  .strict();
export type CrimeOffenseRule = z.infer<typeof CrimeOffenseRuleSchema>;

export const RenownTierSkillBonusSchema = z
  .object({
    diplomacy: z.number().int().default(0),
    gatherInformation: z.number().int().default(0),
    intimidate: z.number().int().default(0)
  })
  .strict();

export const RenownSkillModifierTableSchema = z
  .object({
    fame: z.record(z.string().min(1), RenownTierSkillBonusSchema).optional(),
    infamy: z.record(z.string().min(1), RenownTierSkillBonusSchema).optional(),
    wanted: z.record(z.string().min(1), RenownTierSkillBonusSchema).optional()
  })
  .strict();

// Attached to `ReputationConfigSchema` (`src/types/campaign/meta.ts`):
// `renownSkillModifiers: RenownSkillModifierTableSchema.optional()`
// Cartridge falls back to `DEFAULT_RENOWN_SKILL_MODIFIERS` (`+1/+2/+3` across known/renowned/legendary Diplomacy+Gather Info and shady/feared/notorious Intimidate, with `-1/-2` Diplomacy drag at feared/notorious).

export const LawProfileDefinitionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    factionId: z.string().min(1),
    areaIds: z.array(z.string().min(1)).default([]),
    guardTagsAny: z.array(z.string().min(1)).default(['role:guard', 'guard']),
    bribeMultiplier: z.number().positive().default(0.65),
    bribeBaseDc: z.number().int().positive().default(15),
    jailTurnsPerFineUnit: z.number().nonnegative().default(4),
    minJailTurns: z.number().int().positive().default(120),
    offenses: z.array(CrimeOffenseRuleSchema).default([]),
    deedReactionRules: z.array(DeedReactionRuleSchema).default([])
  })
  .strict();
export type LawProfileDefinition = z.infer<typeof LawProfileDefinitionSchema>;
```

```ts
// src/types/game-state.types.ts
export interface BountyOffenseEntry {
  readonly offenseId: string;
  readonly label: string;
  readonly deedTags: ReadonlyArray<string>;
  readonly fineUnits: number;
  readonly recordedTurn: number;
  readonly areaId?: string | undefined;
}

export type WantedTier = 'none' | 'petty' | 'wanted' | 'notorious' | 'marked_for_capture';

export interface BountyRecord {
  readonly bountyId: string;
  readonly jurisdictionId: string;
  readonly factionId: string;
  /** True `EntityId` when unmasked or exposed; omitted while isolated to an unblown `IdentityMaskComponent` alias. */
  readonly offenderEntityId?: EntityId | undefined;
  /** Persistent mask alias ID when committed disguised (`IdentityMaskComponent.aliasId`). */
  readonly aliasId?: string | undefined;
  readonly aliasDisplayName?: string | undefined;
  readonly totalFineUnits: number;
  readonly arrestable: boolean;
  readonly confiscateStolen: boolean;
  readonly allowFineSettlement: boolean;
  readonly allowBribe: boolean;
  readonly offenses: ReadonlyArray<BountyOffenseEntry>;
  readonly lastUpdatedTurn: number;
  readonly status: 'active' | 'cleared_fine' | 'cleared_bribe' | 'cleared_jail';
}
```

### Step 2: Create Tier 1 `DeedReactionRule` SPOC (`src/systems/social/deed_reaction.ts`)
Pure evaluation & Layer A target semantic tag projection reusable across NPCs, Factions/Laws, and M209 Deities:

```ts
// src/systems/social/deed_reaction.ts
export function projectDeedTargetTags(
  state: Readonly<GameState>,
  targetEntityId?: EntityId,
  targetFactionId?: string
): ReadonlyArray<string> {
  const tags = new Set<string>();
  if (targetFactionId) {
    tags.add(`faction:${targetFactionId}`);
  }
  if (targetEntityId === undefined) return Array.from(tags);

  const entityFaction = (getComponent(state, targetEntityId, ComponentType.Faction) as FactionComponent | undefined)
    ?.factionId;
  if (entityFaction) tags.add(`faction:${entityFaction}`);

  const religion = getComponent(state, targetEntityId, ComponentType.Religion) as ReligionComponent | undefined;
  if (religion?.deityOrPatronId) {
    tags.add(`deity:${religion.deityOrPatronId}`);
  }

  const tagsComp = getComponent(state, targetEntityId, ComponentType.Tags) as TagsComponent | undefined;
  for (const t of tagsComp?.tags ?? []) {
    tags.add(t);
  }

  const cartridgeTags = getActiveRuleset(state as GameState).projectActorSemanticTags?.(state, targetEntityId) ?? [];
  for (const ct of cartridgeTags) {
    tags.add(ct);
  }
  return Array.from(tags);
}

export function evaluateDeedReactionRules(
  rules: ReadonlyArray<DeedReactionRule>,
  deedTags: ReadonlyArray<string>,
  effectTags: ReadonlyArray<string> = [],
  targetTags: ReadonlyArray<string> = []
): DeedReactionAggregate {
  const deedSet = new Set(deedTags);
  const effectSet = new Set(effectTags);
  const targetSet = new Set(targetTags);
  // Filter each rule by deedTagsAny/All, effectTagsAny, targetTagsAny/All/None, and sum signed deltas + messages.
}
```

### Step 3: Extend `reputation.system.ts`, `disguise.system.ts` & `death.system.ts`
1. **Non-canceling Fame & Infamy helpers (`src/systems/reputation.system.ts`):**
   - `recordActorRenownDelta(state, actorId, { fameDelta, infamyDelta, factionId? })`: updates `fame` (positive renown) and `infamy` (negative notoriety) monotonically via `Math.max(0, ...)` without ever letting Fame subtract from Infamy or vice-versa. Also updates `factionFame[factionId]` / `factionInfamy[factionId]`.
   - `getEffectiveFame(state, actorId, factionId?)` / `getEffectiveInfamy(...)` + `classifyFameTier` / `classifyInfamyTier` (`obscure | known | renowned | legendary` & `clean | shady | feared | notorious`).
2. **Disguise Alias Isolation (`src/systems/disguise.system.ts`):**
   - `applyIdentityMask` populates `aliasId` (`mask_${actorId}_${disguisedAsFactionId}_${state.globalTurn ?? 0}`) & optional `aliasDisplayName`.
3. **Wire Unified `DeedReactionRule`, Renown, Alias-Aware Bounty & Universal Kill Routing (`src/systems/reputation.system.ts` & `src/systems/death.system.ts`):**
   - In `evaluateWitnessedDeed`:
     - Compute `targetTags = projectDeedTargetTags(nextState, deed.targetEntityId, deed.targetFactionId)` and include `{ targetTags, effectTags }` inside `deedPayload`.
     - If `deed.targetFactionId` has a matching `LawProfileDefinition`, evaluate `lawProfile.deedReactionRules` via `evaluateDeedReactionRules`; for each living witness carrying `deedReactionRules` (on `MemoryComponent` or `EntityTemplate`), evaluate witness rules via `evaluateDeedReactionRules` and apply `opinionDelta`, `axisDeltas`, `addsPersonalGrudge`, `fameDelta`/`infamyDelta`, and `barkText`.
     - Apply base Fame / Infamy deltas (`positive` deed -> `fameDelta`, `negative` crime -> `infamyDelta` only when unmasked / blown or non-public witness rules match, keeping masked crimes out of public Fame/Infamy until blown/exposed).
     - **Important Fix for Witnessed Disguised Crime (M208):** When `witnessIds.length > 0 && deed.polarity === 'negative'` AND the actor wears an unblown `IdentityMaskComponent` whose suspicion stays `< maxSuspicion`:
       - Still file any matching jurisdictional `BountyRecord` strictly under `aliasId` (isolated from true `actorId`), and attach `linkedAliasId: mask.aliasId` if a crime Secret is recorded!
       - If `nextSuspicion >= maxSuspicion` (disguise blown!), call `linkAliasBountiesToTrueActor(nextState, mask.aliasId, deed.actorId)`.
   - In `processReputationOnKill(state, victimId, killerId)`:
     - Resolve whether `victimId` was hostile (`matrixRel === 'hostile' || victimAttitude === 'hostile'`).
     - If **non-hostile** (or `cfg.penalizeHostileFactions`): route through `applyReputationCrime` (`act:kill`, `act:kill_nonhostile`, `act:murder`).
     - If **hostile** and `!cfg.penalizeHostileFactions`: still invoke `evaluateWitnessedDeed(state, { actorId: killerId, targetEntityId: victimId, targetFactionId: victimFaction, deedTags: [DEED_TAG.Kill, DEED_TAG.KillHostile], severity: DEED_KILL_SEVERITY, polarity: 'positive', isKill: true, skipStandingPenalty: true, skipWitnessCrimeGrudge: true, createSecretIfUnexposed: false })` so M208 faction vendettas / heroic Fame and M209 rival-religion edicts (*Heironeous vs. Hextor*) fire on dungeon kills!

### Step 4: Create `src/systems/crime.system.ts` & Wire `expose_secret`
**File:** `src/systems/crime.system.ts`
- `resolveJurisdictionLawProfile(state, factionId?, areaId?)`
- `recordCrimeBounty(state, input)` -> creates or merges into active `BountyRecord` keyed by `${jurisdictionId}::${aliasId ?? offenderEntityId}`; handles alias-isolation automatically.
- `linkAliasBountiesToTrueActor(state, aliasId, trueEntityId)` -> merges any active alias `BountyRecord`s onto `trueEntityId` (updating `offenderEntityId` and deduplicating into existing true-actor jurisdiction warrant if one already exists!).
- Hook `linkAliasBountiesToTrueActor` into:
  1. Disguise blown branch in `reputation.system.ts` & `evaluateDisguiseSuspicion` in `disguise.system.ts`.
  2. `expose_secret` branch in `src/systems/social/social_action_executor.ts` when `chosenSecret.linkedAliasId` is defined!
- `getActiveBountiesForActor(state, actorId)` (checks true `offenderEntityId` **or**, when actor currently wears an unblown mask, its `aliasId` for visible warrant checks!).
- `getEffectiveActorBountiesForGuard(state, actorId)`: resolves active bounty in the guard's jurisdiction matching either the actor's visible unblown `aliasId` (if masked) or `actorId` (if unmasked).
- `classifyActorWantedTier(totalFineUnits)`: returns `'none' | 'petty' | 'wanted' | 'notorious' | 'marked_for_capture'`.
- `resolveGuardBountySettlement(state, actorId, guardId, jurisdictionId, mode: 'pay_fine' | 'bribe' | 'serve_jail', options?: { forcedRoll?: number })`:
  - `'pay_fine'`: checks `getEntityCurrencyBalance >= totalFineUnits`, debits via `addEntityCurrency(state, actorId, -totalFineUnits)`, optional stolen-tagged item confiscation, marks `BountyRecord.status = 'cleared_fine'`. **Does NOT erase `MemoryComponent.infamy` or witness `grudges`.**
  - **Three-Way Settlement Tradeoff:**
    - `'pay_fine'`: `100%` fine gold cost, safe settlement, confiscates tagged stolen goods, blocked when active warrant includes non-finable capital offenses.
    - `'bribe'`: `bribeCost = Math.round(totalFineUnits * lawProfile.bribeMultiplier)` (`0.65` default — cheaper than paying full fine), avoids stolen-item confiscation, and can settle arrest-only warrants with corruptible guards. Runs Diplomacy/Bluff or Console skill contest against `lawProfile.bribeBaseDc` (scaled by guard honesty/values). On success, marks `status = 'cleared_bribe'`; leaves `infamy` & grudges intact. On failure, **never** hardcodes instant hostility: applies a timed `OPINION_MOD_BRIBE_ATTEMPT_ID` opinion penalty (heavier on fail-by-5+ or high-honesty/lawful guards via `MemoryComponent.values`) + `Resentment` axis delta + optional `act:bribery` deed, letting `resolveEffectiveActorAttitude` flip to `'hostile'` contextually only if guard disposition crosses the hostile threshold (otherwise the bribe is rejected and `[Pay Fine]` / `[Submit to Arrest]` remain available).
    - `'serve_jail'`: `0` gold, computes `jailTurns = offenseOverride ?? Math.max(lawProfile.minJailTurns, totalFineUnits * lawProfile.jailTurnsPerFineUnit)`, calls `advanceWorldTimeBulk(state, jailTurns, actorId)` + confiscates flagged stolen items + marks `status = 'cleared_jail'`. Leaves `infamy` & grudges intact.
- `collectBountyEntityIds` & `pruneBountiesOnSave` for `src/core/save.ts`.

### Step 5: Guard Dialogue Options, `DialogueContextFactBag` & `DebugOverlay`
1. `src/types/trigger.types.ts` & `src/systems/trigger/social_consequences.ts`:
   - Add `{ type: 'resolve_bounty', mode: 'pay_fine' | 'bribe' | 'serve_jail', jurisdictionId?: string }` consequence handler calling `resolveGuardBountySettlement`.
2. `src/systems/dialogue.system.ts`:
   - Add `canOfferGuardWarrantOptions(state, listenerId, npcEntityId)` checking `isActorGuard(state, npcEntityId)` and `getEffectiveActorBountiesForGuard(state, listenerId, npcEntityId)`.
   - Inject `[Address Active Warrant...]` node (`__hub_guard_warrant__`) with `[Pay Fine (...)]`, `[Attempt Bribe (...)]`, `[Submit to Arrest (... days/hours)]`, `[Back]` into BOTH `buildProceduralHubDialogueTree` and `injectProceduralSocialBranchIntoStaticTree`.
3. `src/systems/social/procedural_dialogue.ts`:
   - Populate `listener.fame`, `listener.infamy`, `listener.fameTier`, `listener.infamyTier`, `listener.wantedTier`, `listener.activeBountyFine` inside `buildDialogueContextFactBag`.
   - Add Ruskin contextual guard & renown snippets (`slot_opener_guard_wanted`, `slot_opener_renowned_hero`, `slot_opener_infamous_villian`, `guard_bounty_settled_*`).
4. `src/rendering/ui/modals/DebugOverlay.tsx`:
   - Add `Fame`, `Infamy`, per-faction renown, and active/cleared `GameState.bounties` sections strictly inside `DebugOverlay.tsx` (keep `inspect_tooltip.ts` 100% free of raw numbers).

### Step 6: Cartridge Modifier Channels & `projectActorSemanticTags`
1. `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`:
   - Extract helper `collectRenownAndWantedModifiers(state, entityId)` reading `state.campaign.rules.reputation?.renownSkillModifiers ?? DEFAULT_RENOWN_SKILL_MODIFIERS` and emitting `StatModifier`s with `type: 'circumstance'` and `sourcePath: 'reputation:renown/<tier>' | 'crime:wanted/<tier>'`:
     - Default table grants `fameTier === 'known' | 'renowned' | 'legendary'` -> `+1 / +2 / +3` `circumstance` to `skill:diplomacy` and `skill:gather_information`, and `infamyTier === 'shady' | 'feared' | 'notorious'` -> `+1 / +2 / +3` `circumstance` to `skill:intimidate` (with `-1 / -2` `skill:diplomacy` drag at `feared` / `notorious`), while any campaign can override tiers/values declaratively via `rules.reputation.renownSkillModifiers`.
     - Note on D&D 3.5e stacking: same-type `'circumstance'` modifiers **stack** unless sharing identical `sourceId` (and we'll use distinct `'reputation_fame'`, `'reputation_infamy'`, `'crime_wanted'` sourceIds!).
   - Add `renownSignature: string` (`${fame}:${infamy}:${wantedTier}`) to `CachedEntityDAGEntry` so `evaluateDnD35eEntityDAG` invalidates immediately when Fame, Infamy, or Bounty state changes.
   - Implement `projectDnD35eActorSemanticTags(state, entityId)` returning `type:<creatureType>`, `subtype:<s >`, `alignment:<code>` and wire into `dnd35eRulesetContract.projectActorSemanticTags`.
2. `src/rulesets/classic/classic_ruleset.ts`:
   - Wire `getActorSkillModifier` (Classic renown charisma/intimidation channel for bribe/persuade/intimidate) and optional renown annotation inside `evaluateClassicTradePriceModifier` when Fame/Infamy reaches notable tiers.

### Step 7: Loader, Editor, Validator, Save v4 & Campaign `law_profiles.json`
1. Wire `lawProfiles` (`law_profiles.json`) cleanly across `campaign.constants.ts`, `loader.ts`, `blank_slate_campaign.ts`, `workspace_file_service.ts`, `editor_config.ts`, `scripts/run-validator.ts`, `scripts/generate-ai-prompt-kit.ts`, and `tests/_helpers/fixtures.ts`.
2. Wire `GameState.bounties` serialization/deserialization, `collectBountyEntityIds` into `computeSafeNextEntityId`, and `pruneBountiesOnSave` in `src/core/save.ts` at Save Schema `v4`.
3. Add starter `law_profiles.json` in `public/data/campaigns/default/law_profiles.json` (mirrored to `public/data/ai-prompt-kit/law_profiles.json`), `public/data/campaigns/dnd35e-crypt/law_profiles.json`, and `public/data/campaigns/shroudgarde/law_profiles.json` covering standard `town` offenses (`act:theft`, `act:murder`, `act:assault`, `act:necromancy`, `act:desecration`) + heroic `act:kill_hostile` renown reward rule.

### Step 8: Live Tests, SSOT Sync & Verification
1. Create `tests/social/deed_reactions_fame_crime.test.tsx` (`Rule #22` live pipeline):
   - Evaluates `DeedReactionRule` matching `deedTagsAny`, `effectTagsAny`, and `targetTagsAny` (including hostile kill with `deity:hextor` + `type:undead` projecting via `projectDeedTargetTags`).
   - Verifies orthogonal non-canceling **Fame** and **Infamy**.
   - Verifies disguised crime isolates `BountyRecord` under `IdentityMaskComponent.aliasId`, then `executeSocialAction('expose_secret')` & blown disguise link alias bounties to the true `EntityId`.
   - Verifies Guard `[Address Active Warrant...]` fine, bribe, and jail settlement (`advanceWorldTimeBulk`) clear active bounties while preserving `infamy` and witness `grudges`.
   - Verifies `DialogueContextFactBag` tiers, Ruskin openers, D&D 3.5e DAG skill modifiers + cache invalidation, `DebugOverlay` SSR, and Save `v4` round-trip (`v3` throws `IncompatibleSaveVersionError`).
2. Update the two existing `CURRENT_SAVE_SCHEMA_VERSION` tests (`tests/social/deeds_secrets_hooks.test.tsx:766`, `tests/social/psychology_needs_registries.test.ts:171`) to assert `4`.
3. Register `src/systems/social/deed_reaction.ts` and `src/systems/crime.system.ts` in `docs/ssot/ssot_console.json`, run `bun scripts/map-codebase.ts`, and pass all 8 stages of `./verify.sh`.

---

## 5. Confirmed Design Decisions

1. **Declarative Fame / Infamy Circumstance Bonus Table:** Approved `+1 / +2 / +3` defaults across `known / renowned / legendary` (`Diplomacy` & `Gather Information`) and `shady / feared / notorious` (`Intimidate`, with `-1 / -2` `Diplomacy` drag at `feared` / `notorious`), backed by `ReputationConfigSchema.renownSkillModifiers` (`RenownSkillModifierTableSchema` in `src/types/campaign/meta.ts`) with `DEFAULT_RENOWN_SKILL_MODIFIERS` fallback so every campaign can tune modifiers declaratively.
2. **Bribe Tradeoff & Contextual Failure Hostility:** Approved `bribeMultiplier` default of `0.65` (cheaper than `pay_fine`, avoids stolen-item confiscation, settles arrest-only warrants on corruptible guards) and contextual failure handling: failed bribes apply a timed `OPINION_MOD_BRIBE_ATTEMPT_ID` opinion penalty (heavier on fail-by-5+ or high-honesty/lawful guards via `MemoryComponent.values`) + `Resentment` axis delta + optional `act:bribery` deed, letting `resolveEffectiveActorAttitude` flip to `'hostile'` naturally only when contextual disposition drops below the hostile threshold.
3. **Starter `law_profiles.json` Defaults:** Approved shipping baseline `town` crime offenses (`act:theft`, `act:murder`, `act:assault`, `act:necromancy`, `act:desecration`) and a baseline heroic `act:kill_hostile` Fame reward rule in `default`, `dnd35e-crypt`, and `shroudgarde`.
