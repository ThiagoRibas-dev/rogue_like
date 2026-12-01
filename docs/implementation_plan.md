# Milestone 205 Implementation Plan — Social Action Registry, Two-Stage Procedural Dialogue Engine, Cartridge Eligibility & Multi-Dimensional Exclusivity (`Phase 54 — Pillar 1A`)

## 0. Architectural Mandate & Design Compliance

This plan implements **Milestone 205** (`docs/MILESTONES.md:2754-2761`, Phase 54 Pillar 1A) in strict compliance with `AGENTS.md` and `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§K.3`, `§O.1–§O.7`, `§P`, `§Q`, `§R`, `§S.1–§S.2`, `§T.1–§T.5`):
- **Rule 11 (Zero `any`):** Every schema, function parameter, and return value uses strict TypeScript interfaces and Zod schemas.
- **Rule 12 (Zero Magic Values):** Every threshold, patience delta, synergy range, and default registry entry lives in `src/constants/social.constants.ts`.
- **Rule 16 (Three-Tier Placement Heuristic):**
  - **Tier 1 (Console Engine):** `src/systems/social/social_action_executor.ts`, `src/systems/social/procedural_dialogue.ts`, `src/systems/social/exclusivity.ts`, `src/systems/social/privacy.ts`, `src/systems/social/bond_synergies.ts`, `src/systems/dialogue.system.ts`, `src/systems/language.system.ts`.
  - **Tier 2 (Ruleset Cartridge):** `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`, `src/rulesets/classic/classic_stats.ts`.
  - **Tier 3 (System Content & Campaign Registries):** `social_actions.json` (`socialActions`), `dialogue_pools.json` (`dialoguePools`), `bond_types.json` (`bondTypes`), and `rules.lifeSim` (`LifeSimRulesConfigSchema`).
- **Rule 19 (4-Layer Decision Matrix & Hierarchical `sourcePath`):** Wildermyth-style bond tactical synergies emit declarative `StatModifier` packages with hierarchical `sourcePath: "bond:<bondKind>/<targetId>/<synergyId>"` consumed by `resolveTypedModifiersWithBreakdown` (D&D 3.5e) and `getEffectiveAttack` / `getEffectiveDefense` (Classic).
- **Rule 21 (Zero Content-ID Branching):** Zero `if (actionId === 'flirt')` or `if (bondKind === 'spouse')` in `.ts` engine code; all behavior is driven by declarative schema properties on `SocialActionDefinition`, `BondTypeDefinition`, and `DialogueSnippetRule`.
- **Rule 22 (Authentic Live-Pipeline Testing):** Verified end-to-end via `tests/phase54_m205_social_actions_exclusivity.test.ts` through live gameplay entry points (`executeSocialAction`, `resolveDialogueTree`, `composeProceduralDialogueLine`, `obfuscateQuotedSpeechOnly`, `isPrivateLocation`, `activeRuleset.evaluateInterpersonalEligibility`, `activeRuleset.evaluateBondExclusivityBreach`, and live combat/DAG evaluation).
- **Rule 23 (Single-Point-of-Contact Primitives):** Every recurring operation routes through one canonical SPOC owner before feature callers are wired.

---

## 1. Single-Point-of-Contact (SPOC) & Reuse Table (`Rule #23`)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Declarative Social Action Execution** (gates, skill rolls, patience, gift preference matching, encounter momentum, opinion deltas, bond mutations, exclusivity breach triggers) | **Create (Step 4):** `executeSocialAction(state, initiatorId, targetId, actionId, options?)` in `src/systems/social/social_action_executor.ts` | `executeSocialInteraction` (`src/systems/social.system.ts`), `applyIntent` (`src/systems/apply.system.ts` for `DialogueSelectIntent` with `socialActionId` and `UseSkillIntent`), `applySocialConsequence` (`src/systems/trigger/social_consequences.ts`) | Evicts hardcoded `switch (action)` in `src/systems/social.system.ts:278-378` and prevents duplicate patience/opinion/bond math in dialogue or trigger handlers. |
| **Procedural Dialogue Composition & Slot-Grammar Expansion** (11-block fact bag, Ruskin fuzzy scoring, `{slot:*}` expansion, speaker cooldowns) | **Create (Step 3):** `composeProceduralDialogueLine(state, speakerId, listenerId, category, options?)` in `src/systems/social/procedural_dialogue.ts` | `resolveDialogueTree` (`src/systems/dialogue.system.ts`), `executeSocialAction` (`src/systems/social/social_action_executor.ts`), `getEntityBarks` (`src/systems/nemesis/nemesis_presentation.ts`), `handleTalkToEntity` deflection (`src/actions/dialogue.actions.ts`) | Eliminates parallel bark/deflection pipelines (`DEFAULT_DEFLECTION_LINES` in `dialogue.actions.ts` and bespoke string pickers in `nemesis_presentation.ts`). |
| **Stage 1 Dialogue Hub & Static Tree Injection** | **Extend (Step 5):** `resolveDialogueTree(state, dialogueId, targetId)` in `src/systems/dialogue.system.ts` | `DialogueModal` (`src/rendering/ui/modals/DialogueModal.tsx`), `handleDialogueModalInput` (`src/core/input/modal_input.ts`), `resolveKeyboardIntent` (`src/systems/intent.system.ts`), `applyIntent` (`src/systems/apply.system.ts`) | Single entry point for both pure procedural hubs (`__procedural_hub__`) and authored quest trees augmented with `[Social & Personal...]`. |
| **Quoted-Speech Language Obfuscation** (preserving English body-language narration outside quotes) | **Extend (Step 3):** `obfuscateQuotedSpeechOnly(text, languageId, seedOffset?)` in `src/systems/language.system.ts` | `DialogueModal` (`src/rendering/ui/modals/DialogueModal.tsx`), `composeProceduralDialogueLine` (`src/systems/social/procedural_dialogue.ts`) | Reuses `obfuscateDialogueText` phoneme cipher internals without breaking third-person narration cues (`*growls softly*`). |
| **Interpersonal Eligibility & Multi-Dimensional Exclusivity** | **Create & Wire (Step 2):** `evaluateActorInterpersonalEligibility` & `evaluateActorBondExclusivityBreaches` in `src/systems/social/exclusivity.ts` + `RulesetContract.evaluateInterpersonalEligibility` / `evaluateBondExclusivityBreach` in `src/rulesets/dnd35e/skills/attitude_projection.ts` | `executeSocialAction` (`src/systems/social/social_action_executor.ts`), `resolveDialogueTree` (`src/systems/dialogue.system.ts`) | Centralizes creature-type/intelligence/consent gates and 6-scope emotional/physical exclusivity evaluation (`none`, `strict_dyad`, `within_household`, `within_clan_or_faction`, `within_culture`, `rank_asymmetric`). |
| **Spatial Privacy & 3D LoS Witness Check** | **Create (Step 2):** `isPrivateLocation(state, areaId, coord, participantIds, options?)` in `src/systems/social/privacy.ts` | `executeSocialAction` (`requiresPrivacy: true`), `resolveDialogueTree` (`__procedural_hub__` option availability) | Reuses `has3DLineOfSight` (`src/utils/los_3d.ts`) and area room bounds (`src/types/area.types.ts`) rather than ad-hoc distance checks. |
| **Wildermyth-Style Bond Tactical Synergies** | **Create (Step 6):** `collectActiveBondTacticalSynergies(state, actorId)` in `src/systems/social/bond_synergies.ts` | `evaluateEntityDAG` (`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`), `getEffectiveAttack` / `getEffectiveDefense` (`src/rulesets/classic/classic_stats.ts`) | Emits canonical `StatModifier`s with hierarchical `sourcePath: "bond:<bondKind>/<targetId>/<synergyId>"` consumed by existing stat engines. |

---

## 2. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream (Callers, Emitters, Data Authors, Tests) | Downstream (Consumers, Renderers, Validators, Save Schemas) | Lateral (Sibling JSONs, Editor Forms, Prompt Kits, SSOT Docs) |
| :--- | :--- | :--- | :--- |
| **`SocialActionDefinitionSchema`, `DialogueSnippetRuleSchema`, `BondTypeDefinitionSchema` (`src/types/campaign/social.ts`, `src/types/campaign.types.ts`)** | Campaign JSON authors (`social_actions.json`, `dialogue_pools.json`, `bond_types.json`), default baseline tables in `src/constants/social.constants.ts`. | `src/core/loader.ts` (`normalizeInstalledCampaignData` & optional fetches), `scripts/run-validator.ts` (`noDefaultFallbackKeys`), `executeSocialAction`, `composeProceduralDialogueLine`, `evaluateActorBondExclusivityBreaches`. | `src/editor/workspace_file_service.ts` (`CAMPAIGN_FILES`), `src/editor/blank_slate_campaign.ts` (`createBlankCampaignData`). |
| **`LifeSimRulesConfigSchema` (`rules.lifeSim` in `src/types/campaign/meta.ts`)** | `rules.json` in campaigns, test fixtures overriding `intimacyMode` / `privacyMode` / `fertilityMode` / `autonomyMode`. | `executeSocialAction` (gates `intimacy` actions when `intimacyMode === 'off'`), `resolveDialogueTree`, `isPrivateLocation`. | Existing campaigns omit `rules.lifeSim` and receive `.optional()` defaults seamlessly. |
| **`DirectedSocialEdge` extensions (`currentPatience`, `patienceExhaustedUntilHour`, `actionCooldownsUntilHour`, `encounterPositiveMomentum` in `src/types/components/actor_components.types.ts`)** | `executeSocialAction`, `appendOpinionEvent` / `ensureDirectedSocialEdge` in `src/systems/social/opinion_ledger.ts`. | `resolveDialogueTree` (hub option availability & exhausted patience lockout), save/load serialization (`src/core/storage.ts` passes component state cleanly with optional fields). | `tests/phase54_m204_social_graph_deceased_ledger.test.ts` remains 100% compatible because all new edge fields are optional. |
| **Stage 1 Procedural Hub & `DialogueOption` extensions (`socialActionId`, `giftItemId`, `nonVerbal` in `src/types/dialogue.types.ts`)** | `resolveDialogueTree` (`src/systems/dialogue.system.ts`), `resolveKeyboardIntent` (`src/systems/intent.system.ts`, opening `__procedural_hub__` on bump/talk to living conscious non-hostile actors). | `applyIntent` (`src/systems/apply.system.ts` intercepts `DialogueSelectIntent` options with `socialActionId`), `DialogueModal.tsx` & `modal_input.ts` (allows `nonVerbal: true` options even when `!comprehension.understood`, renders quoted-speech ciphering). | `src/actions/dialogue.actions.ts` (`handleTalkToEntity` opens `__procedural_hub__` or uses `composeProceduralDialogueLine` for deflection). |
| **Wildermyth-Style Bond Tactical Synergies (`src/systems/social/bond_synergies.ts`)** | Active bonds (`lover`, `spouse`, `sworn_friend`, `oath_kin`, `rival`) on `SocialGraphComponent.edges[targetId].bonds` + 3D spatial proximity. | `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts` (`CachedEntityDAGEntry` includes `bondSynergySignature` for cache invalidation) and `src/rulesets/classic/classic_stats.ts`. | `docs/ssot/ssot_console.json`, `docs/SSOT_CONSOLE.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/MILESTONES.md`. |

---

## 3. Declarative Purity & Anti-Hardcoding Audit Table (`Rule #21`)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Social action prerequisites, skill checks, patience costs, opinion deltas, and bond transitions** | `if (actionId === 'propose') { if (affection < 75) return; addBond('spouse'); }` | `SocialActionDefinitionSchema` (`category`, `patienceCost`, `cooldownHours`, `requiresPrivacy`, `requiresPositiveMomentum`, `skillId`, `dcBase`, `dcDislikeDivisor`, `requiredOpinionMinimums`, `requiredBondsAny`, `forbiddenBondsAny`, `grantsBond`, `removesBonds`, `triggersExclusivityCheck`, `onSuccessOpinions`, `onFailureOpinions`, `consumesGiftItem`) in `social_actions.json` / `DEFAULT_SOCIAL_ACTIONS`. | **Yes** — Campaign authors can add custom social actions (e.g., `challenge_to_duel`, `swear_blood_oath`, `serenade`) in `social_actions.json` with zero `.ts` edits. |
| **Marriage / courtship exclusivity & jealousy triggers across cultures** | `if (hasBond('spouse') && newTarget !== spouseId) triggerCheatingBetrayal()` | `BondTypeDefinitionSchema` (`exclusivityClauses: ExclusivityClause[]` with `dimension: 'emotional' | 'physical'`, `allowedScope: 'none' | 'strict_dyad' | 'within_household' | 'within_clan_or_faction' | 'within_culture' | 'rank_asymmetric'`, `maxPartners`, `requiredPartnerSocialRankMaxOffset`, `breachOpinionEvent`) in `bond_types.json` / `DEFAULT_BOND_TYPES` + per-bond `BondEntry.exclusivityScope` override. | **Yes** — Monogamous, polyamorous, clan-endogamous, or rank-asymmetric noble bonds are defined purely in `bond_types.json` or per-bond metadata. |
| **Non-verbal beast / plant dialogue vs. spoken language** | `if (actor.speciesId === 'wolf') showBeastMenu()` | `LanguageProfileComponent` (`nonSpeakableLanguages` / `comprehendedSpeakableLanguages` from `languages.json` `speakableByDefault: false`) + `SocialActionDefinition.nonVerbal: boolean` and `eligibilityCategory: 'taming'`. | **Yes** — Any custom creature with a non-speakable language automatically receives non-verbal interaction options and transitions to spoken dialogue when its language is comprehended. |
| **Bond tactical combat buffs** | `if (isAdjacentToSpouse(actor)) ac += 1;` | `BondTypeDefinitionSchema.tacticalSynergies: BondTacticalSynergyDefinition[]` (`id`, `maxRangeTiles`, `modifiers: StatModifier[]`, `classicAttackBonus`, `classicDefenseBonus`) projected by `collectActiveBondTacticalSynergies` with `sourcePath: "bond:<bondKind>/<targetId>/<synergyId>"`. | **Yes** — Custom bond types in `bond_types.json` can declare any `StatModifier` tactical synergy without touching combat or DAG code. |
| **Procedural dialogue selection across 11 character building blocks** | Hardcoded `if (isGrudge) return "I hate you"` branches in dialogue code | `DialogueSnippetRuleSchema` (`category`, `allOf: DialogueFactPredicate[]`, `scoreBoostIf: WeightedDialogueFactPredicate[]`, `templates: string[]`, `slotPools: Record<string, string[]>`, `cooldownTurns`) in `dialogue_pools.json` / `DEFAULT_DIALOGUE_POOLS`. | **Yes** — New dialogue lines, personality reactions, and slot grammars are authored purely as `DialogueSnippetRule` records in `dialogue_pools.json`. |

---

## 4. Step-by-Step Implementation Blueprint & Code Snippets

### Step 1: Constants, Zod Schemas & Campaign Loader Wiring

#### 1.1 `src/constants/social.constants.ts`
Extend `src/constants/social.constants.ts` with named constants for social actions, conversation patience, spatial privacy, bond tactical synergies, and baseline registries (`Rule #12`):

```ts
/** Canonical dialogue tree ID synthesized for the Stage 1 Dynamic Dialogue Hub. */
export const PROCEDURAL_HUB_DIALOGUE_ID = '__procedural_hub__';

/** Node IDs within the synthesized Stage 1 Dynamic Dialogue Hub. */
export const PROCEDURAL_HUB_ROOT_NODE_ID = 'hub_root';
export const PROCEDURAL_HUB_SOCIAL_BRANCH_NODE_ID = 'hub_social_branch';
export const PROCEDURAL_HUB_GIFT_BRANCH_NODE_ID = 'hub_gift_branch';

/** Baseline URR-style conversation patience capacity when an edge has no currentPatience initialized. */
export const DEFAULT_CONVERSATION_PATIENCE_MAX = 100;

/** Minimum patience floor (0) below which an NPC refuses further social actions until recovery. */
export const CONVERSATION_PATIENCE_FLOOR = 0;

/** Default recovery lockout window in world hours when an NPC's conversation patience reaches 0. */
export const DEFAULT_PATIENCE_EXHAUSTION_LOCKOUT_HOURS = 4;

/** Patience restored per elapsed world hour when not locked out. */
export const PATIENCE_RECOVERY_PER_WORLD_HOUR = 25;

/** Default maximum 3D LoS witness check distance (in tiles) for spatial privacy evaluation. */
export const DEFAULT_PRIVACY_MAX_WITNESS_DISTANCE_TILES = 8;

/** Default maximum tactical bond synergy range (in tiles) when not overridden by BondTypeDefinition. */
export const DEFAULT_BOND_SYNERGY_MAX_RANGE_TILES = 3;

/** Minimum Intelligent creature INT score threshold in D&D 3.5e for sentient romance/intimacy consent. */
export const DND35E_SENTIENT_CONSENT_MIN_INT = 3;
```

*(Also exports `DEFAULT_SOCIAL_ACTIONS`, `DEFAULT_BOND_TYPES`, and `DEFAULT_DIALOGUE_POOLS` so campaigns that omit `social_actions.json`, `bond_types.json`, or `dialogue_pools.json` have complete declarative coverage for all 17 canonical social actions, 11 bond types with tactical synergies, and all 11 character building blocks.)*

#### 1.2 `src/types/campaign/meta.ts` — `LifeSimRulesConfigSchema` (`rules.lifeSim`)
Add `LifeSimRulesConfigSchema` to `RulesConfigSchema` in `src/types/campaign/meta.ts`:

```ts
export const LifeSimIntimacyModeSchema = z.enum(['off', 'romantic_fade', 'systemic_intimacy']);
export type LifeSimIntimacyMode = z.infer<typeof LifeSimIntimacyModeSchema>;

export const LifeSimFertilityModeSchema = z.enum(['off', 'narrative_only', 'biological_simulation']);
export type LifeSimFertilityMode = z.infer<typeof LifeSimFertilityModeSchema>;

export const LifeSimPrivacyModeSchema = z.enum(['strict_spatial_los', 'relaxed_room', 'unrestricted']);
export type LifeSimPrivacyMode = z.infer<typeof LifeSimPrivacyModeSchema>;

export const LifeSimAutonomyModeSchema = z.enum(['off', 'background_autonomous']);
export type LifeSimAutonomyMode = z.infer<typeof LifeSimAutonomyModeSchema>;

export const LifeSimRulesConfigSchema = z
  .object({
    intimacyMode: LifeSimIntimacyModeSchema.default('romantic_fade'),
    fertilityMode: LifeSimFertilityModeSchema.default('biological_simulation'),
    privacyMode: LifeSimPrivacyModeSchema.default('strict_spatial_los'),
    autonomyMode: LifeSimAutonomyModeSchema.default('background_autonomous')
  })
  .strict();

export type LifeSimRulesConfig = z.infer<typeof LifeSimRulesConfigSchema>;
```
And inside `RulesConfigSchema`:
```ts
    /** Optional Phase 54 life-simulation tone, intimacy, privacy, and autonomy configuration. */
    lifeSim: LifeSimRulesConfigSchema.optional()
```

#### 1.3 `src/types/campaign/social.ts` — Declarative Schemas for `social_actions.json`, `bond_types.json`, and `dialogue_pools.json`
Extend `src/types/campaign/social.ts` with:
- `ExclusivityDimensionSchema` (`'emotional' | 'physical'`)
- `ExclusivityAllowedScopeSchema` (`'none' | 'strict_dyad' | 'within_household' | 'within_clan_or_faction' | 'within_culture' | 'rank_asymmetric'`)
- `ExclusivityClauseSchema` (`dimension`, `allowedScope`, `maxPartners?`, `requiredPartnerSocialRankMaxOffset?`, `breachOpinionEventType`, `witnessEscalationOpinionEventType?`)
- `BondTacticalSynergyDefinitionSchema` (`id`, `name`, `maxRangeTiles`, `dnd35eModifiers`: array of `{ target, value, type }`, `classicAttackBonus?`, `classicDefenseBonus?`)
- `BondTypeDefinitionSchema` (`id`, `name`, `category`, `reciprocalByDefault`, `exclusivityClauses`, `tacticalSynergies`)
- `InterpersonalEligibilityCategorySchema` (`'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming'`)
- `SocialActionCategorySchema` (`'friendly' | 'romantic' | 'hostile' | 'tactical' | 'gift' | 'beast'`)
- `SocialActionOpinionOutcomeSchema` (`eventType`, `targetSide: 'target_to_initiator' | 'initiator_to_target' | 'both'`, `deltas?: OpinionAxesDelta`)
- `SocialActionDefinitionSchema`:
  ```ts
  export const SocialActionDefinitionSchema = z
    .object({
      id: z.string().min(1),
      name: z.string().min(1),
      description: z.string().min(1),
      category: SocialActionCategorySchema,
      eligibilityCategory: InterpersonalEligibilityCategorySchema.default('general'),
      nonVerbal: z.boolean().default(false),
      patienceCost: z.number().int().min(0).default(10),
      cooldownHours: z.number().min(0).default(0),
      requiresPrivacy: z.boolean().default(false),
      requiresPositiveMomentum: z.boolean().default(false),
      consumesGiftItem: z.boolean().default(false),
      skillId: z.string().min(1).optional(),
      dcBase: z.number().int().default(10),
      dcDislikeDivisor: z.number().positive().default(5),
      requiredOpinionMinimums: OpinionAxesDeltaSchema.optional(),
      requiredBondsAny: z.array(z.string().min(1)).optional(),
      forbiddenBondsAny: z.array(z.string().min(1)).optional(),
      grantsBond: z.string().min(1).optional(),
      grantsReciprocalBond: z.boolean().default(true),
      removesBonds: z.array(z.string().min(1)).optional(),
      triggersExclusivityDimension: ExclusivityDimensionSchema.optional(),
      momentumDeltaOnSuccess: z.number().int().default(1),
      momentumDeltaOnFailure: z.number().int().default(-1),
      onSuccessOpinions: z.array(SocialActionOpinionOutcomeSchema).default([]),
      onFailureOpinions: z.array(SocialActionOpinionOutcomeSchema).default([]),
      dialoguePoolCategoryOnSuccess: z.string().min(1).default('social_reply'),
      dialoguePoolCategoryOnFailure: z.string().min(1).default('social_reject')
    })
    .strict();
  ```
- `DialogueFactOperatorSchema` (`'eq' | 'neq' | 'gte' | 'lte' | 'includes' | 'not_includes'`)
- `DialogueFactPredicateSchema` (`factKey: string`, `op: DialogueFactOperatorSchema`, `value: z.union([z.string(), z.number(), z.boolean()])`)
- `WeightedDialogueFactPredicateSchema` (`predicate: DialogueFactPredicateSchema`, `weight: z.number()`)
- `DialogueSnippetRuleSchema`:
  ```ts
  export const DialogueSnippetRuleSchema = z
    .object({
      id: z.string().min(1),
      category: z.string().min(1),
      priority: z.number().int().default(0),
      cooldownTurns: z.number().int().min(0).default(3),
      allOf: z.array(DialogueFactPredicateSchema).default([]),
      scoreBoostIf: z.array(WeightedDialogueFactPredicateSchema).default([]),
      templates: z.array(z.string().min(1)).min(1),
      slotPools: z.record(z.string().min(1), z.array(z.string().min(1))).default({})
    })
    .strict();
  ```

#### 1.4 `src/types/components/actor_components.types.ts` — Extending `DirectedSocialEdge` and `BondEntry`
Extend `BondEntry` with optional `exclusivityScope?: ExclusivityAllowedScope` (allowing individual couples/pacts to override the default cultural `BondTypeDefinition` exclusivity scope) and extend `DirectedSocialEdge` with optional conversation patience, cooldown, and encounter momentum state:
```ts
export interface DirectedSocialEdge {
  readonly axes: OpinionAxes;
  readonly ledger: ReadonlyArray<OpinionEvent>;
  readonly bonds: ReadonlyArray<BondEntry>;
  readonly firstMetTurn: number;
  readonly lastInteractionTurn: number;
  /** Remaining URR-style conversation patience [0, 100]. Defaults to 100 when omitted. */
  readonly currentPatience?: number;
  /** World hour at which patience was last updated (used for passive patience regeneration). */
  readonly lastPatienceUpdatedHour?: number;
  /** World hour until which this actor refuses further social actions due to exhausted patience. */
  readonly patienceExhaustedUntilHour?: number;
  /** Map of socialActionId -> world hour until which that specific action is on cooldown for this dyad. */
  readonly actionCooldownsUntilHour?: Readonly<Record<string, number>>;
  /** AwSW-style encounter momentum counter for gating high-stakes actions within an active conversation. */
  readonly encounterPositiveMomentum?: number;
}
```

#### 1.5 `src/types/dialogue.types.ts` — Stage 1 Hub & Action Metadata on `DialogueNodeSchema` & `DialogueOptionSchema`
Extend `DialogueOptionSchema` and `DialogueNodeSchema` in `src/types/dialogue.types.ts`:
```ts
export const DialogueOptionSchema = z
  .object({
    text: z.string().min(1),
    nextNodeId: z.string().nullable(),
    condition: TriggerConditionSchema.optional(),
    consequences: z.array(TriggerConsequenceSchema).optional(),
    /** Optional declarative social action ID executed when this dialogue option is selected. */
    socialActionId: z.string().min(1).optional(),
    /** Optional inventory item entity ID offered as a gift when `socialActionId` consumes a gift item. */
    giftItemId: z.number().int().optional(),
    /** When true, this option is non-verbal (e.g. Soothe Beast, Offer Food) and remains selectable even across a language barrier. */
    nonVerbal: z.boolean().optional()
  })
  .strict();

export const DialogueNodeSchema = z
  .object({
    id: z.string().min(1),
    speaker: z.string().min(1),
    text: z.string().min(1),
    options: z.array(DialogueOptionSchema),
    /** When true, suppresses automatic injection of the `[Social & Personal...]` procedural hub option. */
    suppressProceduralHub: z.boolean().optional()
  })
  .strict();
```

#### 1.6 `src/types/ruleset.types.ts` — Cartridge Interpersonal Eligibility & Exclusivity Hooks
Extend `RulesetContract` in `src/types/ruleset.types.ts`:
```ts
export interface InterpersonalEligibilityResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export interface BondExclusivityBreach {
  readonly aggrievedPartnerId: EntityId;
  readonly actorWhoBreachedId: EntityId;
  readonly thirdPartyId: EntityId;
  readonly bondKind: string;
  readonly dimension: 'emotional' | 'physical';
  readonly allowedScope: string;
  readonly breachOpinionEventType: string;
  readonly witnessEscalationOpinionEventType?: string;
}
```
And on `RulesetContract`:
```ts
  /**
   * Evaluates biological, ontological, or ruleset eligibility for a social interaction category
   * ('general' | 'romance' | 'intimacy' | 'reproduction' | 'taming').
   */
  readonly evaluateInterpersonalEligibility?: (
    state: GameState,
    initiatorId: EntityId,
    targetId: EntityId,
    category: 'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming'
  ) => InterpersonalEligibilityResult;

  /**
   * Evaluates whether an interaction along an exclusivity dimension ('emotional' | 'physical')
   * between initiatorId and targetId breaches any existing bond held by either participant.
   */
  readonly evaluateBondExclusivityBreach?: (
    state: GameState,
    initiatorId: EntityId,
    targetId: EntityId,
    dimension: 'emotional' | 'physical'
  ) => ReadonlyArray<BondExclusivityBreach>;
```

#### 1.7 `src/types/trigger.types.ts`, `src/types/campaign.types.ts`, `src/core/loader.ts`, `src/editor/workspace_file_service.ts`, `src/editor/blank_slate_campaign.ts`, `scripts/run-validator.ts`
- Add `ExecuteSocialActionConsequenceSchema` (`type: z.literal('execute_social_action')`, `actionId: z.string().min(1)`, `initiatorEntityId?: z.number().int()`, `targetEntityId?: z.number().int()`) to `SocialConsequenceVariants` in `src/types/trigger.types.ts`.
- Register `socialActions`, `dialoguePools`, and `bondTypes` on `CampaignDataSchema` (`src/types/campaign.types.ts`), `normalizeInstalledCampaignData` & `optionalFilenames` (`src/core/loader.ts`), `CAMPAIGN_FILES` (`src/editor/workspace_file_service.ts`), `createBlankCampaignData` (`src/editor/blank_slate_campaign.ts`), and `noDefaultFallbackKeys` (`scripts/run-validator.ts`).

---

### Step 2: Spatial Privacy SPOC (`src/systems/social/privacy.ts`) & Multi-Dimensional Exclusivity SPOC (`src/systems/social/exclusivity.ts`)

#### 2.1 `src/systems/social/privacy.ts`
Create `src/systems/social/privacy.ts` providing `isPrivateLocation`:
```ts
export interface PrivacyCheckOptions {
  readonly maxWitnessDistanceTiles?: number;
  readonly requireEnclosedRoom?: boolean;
}

export interface PrivacyEvaluationResult {
  readonly isPrivate: boolean;
  readonly witnessIds: ReadonlyArray<EntityId>;
  readonly inEnclosedRoom: boolean;
  readonly reason?: string;
}

/**
 * Evaluates whether a coordinate is private for the given participants according to
 * the campaign's `rules.lifeSim.privacyMode`, checking room bounds and 3D Line of Sight
 * (`has3DLineOfSight`) for any living, conscious non-participant witnesses.
 */
export function evaluateLocationPrivacy(
  state: GameState,
  areaId: string,
  coord: Coordinate,
  participantIds: ReadonlyArray<EntityId>,
  options?: PrivacyCheckOptions
): PrivacyEvaluationResult { ... }

export function isPrivateLocation(
  state: GameState,
  areaId: string,
  coord: Coordinate,
  participantIds: ReadonlyArray<EntityId>,
  options?: PrivacyCheckOptions
): boolean {
  return evaluateLocationPrivacy(state, areaId, coord, participantIds, options).isPrivate;
}
```
- Respects `state.campaign.rules.lifeSim?.privacyMode ?? 'strict_spatial_los'`:
  - `'unrestricted'`: always returns `isPrivate: true`.
  - `'relaxed_room'`: checks that no non-participant conscious witness is inside the same room (or within 2 tiles if no rooms are defined).
  - `'strict_spatial_los'`: verifies no living, conscious non-participant actor in the same area within `maxWitnessDistanceTiles` (default `8`) has unobstructed 3D Line of Sight (`has3DLineOfSight(area.grid, witnessPos, coord)`) to `coord`.

#### 2.2 `src/systems/social/exclusivity.ts` & Cartridge Wiring (`src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`)
Create `src/systems/social/exclusivity.ts`:
- `resolveBondTypes(campaign)`: merges `DEFAULT_BOND_TYPES` with `campaign?.bondTypes ?? {}`.
- `evaluateBaselineInterpersonalEligibility(state, initiatorId, targetId, category)`:
  - Checks `rules.lifeSim?.intimacyMode === 'off'` when `category === 'intimacy'` or `'reproduction'`.
  - For `'taming'`: requires target to be a beast/non-speakable-language actor (`animal_speech` / `plant_speech` or creature type `animal` / `magical_beast` / `vermin` / `plant`).
  - For `'romance'` / `'intimacy'` / `'reproduction'`: rejects mindless/non-sentient targets or dead/unconscious targets, and checks creature ontological compatibility.
- `evaluateActorBondExclusivityBreaches(state, initiatorId, targetId, dimension)`:
  - Inspects active bonds on both `initiatorId` and `targetId`.
  - For each existing bond (with partner `P !== otherParticipant`), resolves its `BondTypeDefinition` from `resolveBondTypes(state.campaign)` and iterates matching `exclusivityClauses` for `dimension`:
    - Determine effective `allowedScope = bondEntry.exclusivityScope ?? clause.allowedScope`.
    - `'none'`: never breaches.
    - `'strict_dyad'`: breaches whenever `otherParticipant !== P` (or active partner count exceeds `clause.maxPartners ?? 1`).
    - `'within_household'`: allowed if `otherParticipant` shares `HouseholdMemberComponent.householdId` with `P` (or already holds a co-spouse/household bond with `P`); otherwise breaches.
    - `'within_clan_or_faction'`: allowed if `otherParticipant` shares `FactionComponent.factionId` with `P`; otherwise breaches.
    - `'within_culture'`: allowed if `otherParticipant` shares primary `LanguageProfileComponent` culture/language or faction with `P`; otherwise breaches.
    - `'rank_asymmetric'`: allowed if the bonded actor's social rank offset relative to `otherParticipant` satisfies `clause.requiredPartnerSocialRankMaxOffset` (e.g., noble taking a lower-rank consort); otherwise breaches.
- Wire `evaluateInterpersonalEligibility` and `evaluateBondExclusivityBreach` onto `DnD35eRuleset` (`src/rulesets/dnd35e/dnd35e_ruleset.ts` via `src/rulesets/dnd35e/skills/attitude_projection.ts`), adding D&D 3.5e creature-type / `INT >= 3` sentience checks and `type:undead` / `type:construct` / `type:ooze` biological reproduction exclusions.

---

### Step 3: Stage 2 Ruskin Fuzzy Pattern Matching, Slot-Grammar Composer & Quoted-Speech Ciphering

#### 3.1 `src/systems/language.system.ts` — `obfuscateQuotedSpeechOnly`
Add `obfuscateQuotedSpeechOnly(text: string, languageId: string, seedOffset = 0): string` in `src/systems/language.system.ts`:
```ts
/**
 * Obfuscates only quoted speech segments (`"..."`) using the language's deterministic
 * phoneme cipher while keeping third-person English body-language and narration outside
 * quotes completely intelligible. If the string contains no double quotes, falls back
 * to full-string obfuscation for backward compatibility with pure-speech dialogue nodes.
 */
export function obfuscateQuotedSpeechOnly(
  text: string,
  languageId: string,
  seedOffset = 0
): string {
  if (!text.includes('"')) {
    return obfuscateDialogueText(text, languageId, seedOffset);
  }
  let segmentIndex = 0;
  return text.replace(/"([^"]+)"/g, (_fullMatch, innerSpeech: string) => {
    const ciphered = obfuscateDialogueText(innerSpeech, languageId, seedOffset + segmentIndex * 31);
    segmentIndex++;
    return `"${ciphered}"`;
  });
}
```

#### 3.2 `src/systems/social/procedural_dialogue.ts` — 11-Block Fact Bag & Ruskin Composer
Create `src/systems/social/procedural_dialogue.ts`:
- `DialogueContextFactBag`: projects all 11 character building blocks for `(speakerId, listenerId)`:
  1. **Species / Anatomy / Senses:** `speaker.speciesId`, `speaker.creatureType`, `speaker.nonVerbalOnly` (`true` when the speaker's primary language is non-speakable and not comprehended by the listener)
  2. **Class / HD / Occupation:** `speaker.classId`, `speaker.occupationId`, `speaker.socialRank`, `speaker.titleId`
  3. **Ability Scores / Mental Makeup:** `speaker.lowInt`, `speaker.highCha`, `speaker.highWis`
  4. **Alignment & Ethos:** `speaker.alignment`
  5. **HEXACO Personality Facets:** `speaker.dominantTraitId`, `speaker.traits` (array of trait IDs)
  6. **Life-Sim Needs:** `speaker.urgentNeedId` (`hunger` / `rest` / `safety` / `social` when below warning threshold)
  7. **Preferences & Ideals:** `speaker.lovedTag`, `speaker.hatedTag`, `speaker.idealCategory`, `speaker.flawId`, `listener.giftPreferenceTier` (`'loved' | 'liked' | 'disliked' | 'neutral'`)
  8. **Pairwise Social Graph:** `edge.affection`, `edge.respect`, `edge.trust`, `edge.fear`, `edge.desire`, `edge.grudge`, `edge.primaryBond`, `edge.bonds`, `edge.attitudeTier`, `edge.patienceRemaining`
  9. **Nemesis History & Scars:** `speaker.nemesisKills`, `speaker.hasScar`, `speaker.hasGrievanceAgainstListener`
  10. **Situational Environment & Activity:** `env.currentActivity`, `env.isPrivate`, `env.inCombat`, `env.socialActionId`, `env.actionSucceeded`
  11. **Language Profile:** `speaker.primaryLanguageId`, `listener.comprehendsSpeaker`
- `composeProceduralDialogueLine(state, speakerId, listenerId, category, contextOverrides?)`:
  1. Resolves candidate `DialogueSnippetRule`s for `category` from `DEFAULT_DIALOGUE_POOLS` merged with `state.campaign?.dialoguePools ?? {}`.
  2. Filters rules where every predicate in `rule.allOf` passes against `factBag`, and excludes rules still on speaker cooldown.
  3. Computes Ruskin specificity score: `baseScore = rule.priority * 10 + rule.allOf.length * 15 + sum(matching scoreBoostIf weights)`.
  4. Selects deterministically from the top-scoring rule's `templates` using `(state.turnCount + speakerId * 17 + listenerId * 31)`, recursively expands `{slot:<key>}` from `rule.slotPools` and `{speakerName}`, `{listenerName}`, `{occupationName}`, `{lovedItemTag}`, `{flawText}`, `{idealText}` tokens.
  5. guarantees quoted speech (`"..."`) paired with body-language cues so `obfuscateQuotedSpeechOnly` preserves body language across language barriers.

#### 3.3 Consolidating `getEntityBarks` & `DEFAULT_DEFLECTION_LINES` (`Rule #23`)
- Update `getEntityBarks` in `src/systems/nemesis/nemesis_presentation.ts` to delegate to `composeProceduralDialogueLine` when `GameState` or pool rules match while retaining clean fallback formatting.
- Update `handleTalkToEntity` in `src/actions/dialogue.actions.ts` to open `__procedural_hub__` (or use `composeProceduralDialogueLine` when an entity cannot open the hub).

---

### Step 4: Unified `executeSocialAction` SPOC (`src/systems/social/social_action_executor.ts`)

Create `src/systems/social/social_action_executor.ts`:
```ts
export interface ExecuteSocialActionOptions {
  readonly giftItemId?: EntityId;
  readonly forceRoll?: number;
  readonly bypassCooldown?: boolean;
  readonly bypassPatience?: boolean;
}

export interface SocialActionExecutionResult {
  readonly state: GameState;
  readonly succeeded: boolean;
  readonly blockedReason?:
    | 'action_not_found'
    | 'target_invalid'
    | 'patience_exhausted'
    | 'on_cooldown'
    | 'requires_privacy'
    | 'requires_momentum'
    | 'ineligible'
    | 'opinion_too_low'
    | 'bond_prerequisite_failed'
    | 'missing_gift_item';
  readonly replyLine: string;
  readonly exclusivityBreaches: ReadonlyArray<BondExclusivityBreach>;
  readonly giftPreferenceReaction?: 'loved' | 'liked' | 'disliked' | 'neutral';
}

export function executeSocialAction(
  state: GameState,
  initiatorId: EntityId,
  targetId: EntityId,
  actionId: string,
  options?: ExecuteSocialActionOptions
): SocialActionExecutionResult { ... }
```
Execution Pipeline inside `executeSocialAction`:
1. **Lookup Definition:** Resolves `actionDef` from `resolveSocialActions(state.campaign)[actionId]`.
2. **Eligibility Gate:** Calls `activeRuleset.evaluateInterpersonalEligibility?.(state, initiatorId, targetId, actionDef.eligibilityCategory)` (or `evaluateBaselineInterpersonalEligibility`).
3. **Patience & Cooldown Gate:** Computes regenerated patience from `edge.currentPatience` and elapsed world hours (`getElapsedWorldHours(state)`). Checks `edge.patienceExhaustedUntilHour` and `edge.actionCooldownsUntilHour?.[actionId]`.
4. **Spatial Privacy Gate:** If `actionDef.requiresPrivacy`, calls `isPrivateLocation(state, state.currentAreaId, targetPos, [initiatorId, targetId])`. If not private, returns `blockedReason: 'requires_privacy'` with a contextual refusal line from `composeProceduralDialogueLine(..., 'privacy_refusal')`.
5. **Encounter Momentum Gate:** If `actionDef.requiresPositiveMomentum` and `(edge.encounterPositiveMomentum ?? 0) <= 0`, returns `blockedReason: 'requires_momentum'`.
6. **Opinion & Bond Prerequisite Gate:** Verifies `actionDef.requiredOpinionMinimums`, `requiredBondsAny`, and `forbiddenBondsAny` against `target -> initiator` edge.
7. **Gift Preference Evaluation (`consumesGiftItem: true`):**
   - Validates `options?.giftItemId` is in `initiator`'s `InventoryComponent`.
   - Matches item tags (`ItemComponent`, `FoodComponent`, item category/id) against `target`'s `PreferencesComponent` (`likedItemTags` / `dislikedItemTags` / `lovedGiftTags`).
   - Removes the gifted item from `initiator` inventory (and places it in `target` inventory if present) and applies `'gift_react_loved'`, `'gift_react_liked'`, or `'gift_react_disliked'` via `appendOpinionEvent`.
8. **Dynamic DC & Skill Roll Resolution:**
   - Computes dynamic DC: `dc = actionDef.dcBase + Math.max(0, Math.floor((-edge.axes.affection + -edge.axes.trust + edge.axes.grudge) / actionDef.dcDislikeDivisor))`.
   - Resolves skill modifier via `activeRuleset` (`persuade` / `diplomacy`, `intimidate`, `feint` / `bluff`, `soothe_beast` / `handle_animal`) or CHA modifier.
   - If `activeRuleset.resolveSkillVerb` handles a combat rider (e.g., D&D 3.5e `intimidate` applying `'shaken'` or `feint` applying `'flat_footed'`), invokes the cartridge skill verb so combat status riders remain 100% intact.
9. **Outcome Application (Opinions, Bonds, Patience, Cooldown, Momentum):**
   - Applies `onSuccessOpinions` or `onFailureOpinions` via `appendOpinionEvent`.
   - On success, applies `grantsBond` (`addBond`) and `removesBonds` (`removeBond`).
   - Deducts `actionDef.patienceCost` from `currentPatience` (setting `patienceExhaustedUntilHour` if patience hits `0`), records `actionCooldownsUntilHour[actionId]`, and updates `encounterPositiveMomentum`.
10. **Exclusivity Breach & Witness Cascade:**
    - If `actionDef.triggersExclusivityDimension` is set and the action succeeded, evaluates `activeRuleset.evaluateBondExclusivityBreach(nextState, initiatorId, targetId, actionDef.triggersExclusivityDimension)`.
    - For each breach, if the aggrieved partner has 3D LoS (`has3DLineOfSight`) to the interaction or privacy was violated, immediately appends the breach opinion event (`betrayed_trust` / `caught_cheating` -> increases `grudge`, decreases `trust` and `affection`) on the aggrieved partner's edge toward `initiatorId` / `targetId`.
11. **Stage 2 Reply Composition:** Generates `replyLine` via `composeProceduralDialogueLine` and appends a narrative message to `nextState.messages`.

Rewire `executeSocialInteraction` in `src/systems/social.system.ts`, `applySocialConsequence` in `src/systems/trigger/social_consequences.ts`, and `applyIntent` in `src/systems/apply.system.ts` to delegate directly to `executeSocialAction`.

---

### Step 5: Stage 1 Universal Dynamic Dialogue Hub Synthesizer & Non-Verbal Beast Interaction

#### 5.1 `src/systems/dialogue.system.ts` — `resolveDialogueTree`
Update `resolveDialogueTree(state, dialogueId, targetId)` in `src/systems/dialogue.system.ts`:
- **Case A (`dialogueId === PROCEDURAL_HUB_DIALOGUE_ID` or missing static dialogue):**
  - Synthesizes a multi-node `DialogueTree`:
    - `hub_root`: Greeting composed via `composeProceduralDialogueLine(state, targetId, playerId, 'greeting')`, plus context-sensitive options:
      - If target is a non-speaking beast/plant and not comprehended (`!comprehension.understood`):
        - Only non-verbal options: `[Soothe Beast]` (`socialActionId: 'soothe_beast'`, `nonVerbal: true`), `[Offer Food / Gift...]` (`nextNodeId: 'hub_gift_branch'`, `nonVerbal: true` when player has giftable items), `[Intimidate]` (`socialActionId: 'intimidate'`, `nonVerbal: true`), and `[Leave]` (`nextNodeId: null`, `nonVerbal: true`).
      - If target is intelligible (or comprehended under *Speak with Animals / Plants*):
        - `[Chat]`, `[Compliment]`, `[Joke]`, `[Ask / Social & Personal...]` (`nextNodeId: 'hub_social_branch'`), `[Offer Gift...]` (`nextNodeId: 'hub_gift_branch'`), and `[Leave]`.
    - `hub_social_branch`: Contextual social actions filtered by relationship thresholds, bonds, momentum, and `rules.lifeSim.intimacyMode` (`Flirt`, `Confess Feelings`, `Propose`, `Spend the Night`, `Share Meal`, `Console`, `Boast`, `Persuade`, `Intimidate`, `Insult`, `Break Up`, `[Back]`).
    - `hub_gift_branch`: Lists giftable items from the player's `InventoryComponent` (`socialActionId: 'gift'`, `giftItemId`, `nonVerbal: true`) + `[Back]`.
- **Case B (Authored Static Dialogue Tree in `state.campaign.dialogues[dialogueId]`):**
  - Resolves all authored nodes and appends a `[Social & Personal...]` option pointing to the synthesized `hub_social_branch` (and `hub_gift_branch`) onto the root node unless `rootNode.suppressProceduralHub === true`.

#### 5.2 `src/systems/intent.system.ts`, `src/systems/apply.system.ts`, `src/rendering/ui/modals/DialogueModal.tsx`, `src/core/input/modal_input.ts`
- **`src/systems/intent.system.ts`:** When bumping or pressing Talk on a living, conscious, non-hostile actor without an authored `DialogueComponent`, open `DialogueModal` with `dialogueId: PROCEDURAL_HUB_DIALOGUE_ID` and `targetId`.
- **`src/systems/apply.system.ts` (`DialogueSelectIntent`):** When the selected `DialogueOption` carries `socialActionId`, call `executeSocialAction(state, state.playerId, targetId, option.socialActionId, { giftItemId: option.giftItemId })` and keep the hub open (or transition to `option.nextNodeId`) displaying the NPC's procedural reply.
- **`src/rendering/ui/modals/DialogueModal.tsx` & `src/core/input/modal_input.ts`:**
  - Use `obfuscateQuotedSpeechOnly` instead of `obfuscateDialogueText` so third-person body-language narration outside `"..."` stays readable in English even when the speaker's language is unknown.
  - Keep options with `option.nonVerbal === true` (and options leading to `nextNodeId === null`) enabled even when `!comprehension.understood || !comprehension.canSpeakBack`.

---

### Step 6: Wildermyth-Style Bond Tactical Synergies (`src/systems/social/bond_synergies.ts`)

Create `src/systems/social/bond_synergies.ts`:
```ts
export interface ActiveBondTacticalSynergy {
  readonly bondKind: string;
  readonly partnerId: EntityId;
  readonly synergyId: string;
  readonly sourcePath: string;
  readonly dnd35eModifiers: ReadonlyArray<StatModifier>;
  readonly classicAttackBonus: number;
  readonly classicDefenseBonus: number;
}

/**
 * Evaluates active bonds on `actorId`'s SocialGraphComponent and emits hierarchical
 * StatModifiers (`sourcePath: "bond:<bondKind>/<partnerId>/<synergyId>"`, Rule #19)
 * for every living, conscious bonded partner within `maxRangeTiles` in the same area.
 */
export function collectActiveBondTacticalSynergies(
  state: GameState,
  actorId: EntityId
): ReadonlyArray<ActiveBondTacticalSynergy> { ... }

/**
 * Computes a compact cache signature string of active bond tactical synergies for
 * DAG memoization invalidation.
 */
export function computeBondSynergyCacheSignature(
  state: GameState,
  actorId: EntityId
): string { ... }
```
- **Default Bond Tactical Synergies in `DEFAULT_BOND_TYPES`:**
  - `lover` / `spouse`: `synergyId: 'protective_devotion'`, `maxRangeTiles: 3`, grants `+1 morale` to `ac` and `saving_throws_all` (`classicDefenseBonus: 1`).
  - `sworn_friend` / `oath_kin`: `synergyId: 'shield_wall_oath'`, `maxRangeTiles: 3`, grants `+1 morale` to `attack_rolls` and `ac` (`classicAttackBonus: 1`, `classicDefenseBonus: 1`).
  - `rival`: `synergyId: 'competitive_fury'`, `maxRangeTiles: 5`, grants `+1 morale` to `attack_rolls` and `damage_rolls` (`classicAttackBonus: 1`).
- **D&D 3.5e DAG Adapter Wiring (`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`):**
  - Add `bondSynergySignature: string` to `CachedEntityDAGEntry`.
  - In `evaluateEntityDAG`, collect modifiers from `collectActiveBondTacticalSynergies(state, entityId)` and pass them into `customModifiers` so `resolveTypedModifiersWithBreakdown` resolves morale stacking and provenance cleanly.
- **Classic Ruleset Wiring (`src/rulesets/classic/classic_stats.ts`):**
  - Add `classicAttackBonus` and `classicDefenseBonus` from `collectActiveBondTacticalSynergies(state, entityId)` into `getEffectiveAttack` and `getEffectiveDefense`.

---

### Step 7: Live-Pipeline Verification Suite, SSOT Registries & 8-Stage `verify.sh`

1. **Create `tests/phase54_m205_social_actions_exclusivity.test.ts` (`Rule #22`):**
   - **Test 1 (Declarative `executeSocialAction` SPOC, URR Patience, Cooldowns, Gift Preferences & AwSW Momentum):** Execute `chat`, `compliment`, `flirt`, `gift` (testing loved/liked/disliked inventory item tag consumption), `propose`, and `intimidate` through `executeSocialAction`; verify patience depletion, exhaustion lockout, world-hour patience regeneration, cooldown enforcement, and momentum gating.
   - **Test 2 (Stage 1 Dynamic Dialogue Hub & Non-Verbal Beast -> *Speak with Animals* Transition):** Resolve `__procedural_hub__` on an NPC without authored dialogue, verify `[Social & Personal...]` injection on authored static quest dialogue (and `suppressProceduralHub: true`), and verify talking to a Wolf (`animal_speech`) offers only non-verbal options (`Soothe Beast`, `Offer Food / Gift`, `Intimidate`, `Leave`) until `animal_speech` is added to `comprehendedSpeakableLanguages`, which unlocks full makeup-driven dialogue.
   - **Test 3 (Stage 2 Ruskin Fuzzy Pattern Matching, Slot-Grammar & Quoted-Speech Ciphering):** Verify `composeProceduralDialogueLine` selects high-specificity rules across the 11 character building blocks, expands `{slot:*}` grammars, and `obfuscateQuotedSpeechOnly` ciphers `"..."` while preserving English body-language cues outside quotes.
   - **Test 4 (Cartridge Eligibility & Multi-Dimensional 6-Scope Exclusivity Breaches):** Test `evaluateInterpersonalEligibility` (`romance`, `intimacy`, `reproduction`, `taming`) and `evaluateBondExclusivityBreach` across `'strict_dyad'`, `'within_household'`, `'within_clan_or_faction'`, `'within_culture'`, and `'rank_asymmetric'`, verifying witness LoS jealousy/grudge escalation when a `strict_dyad` spouse witnesses an infidelity action vs. zero breach under matching household/clan polyamory scopes.
   - **Test 5 (Spatial Privacy & `rules.lifeSim` Content Profile):** Verify `isPrivateLocation` blocks `spend_the_night` when a witness has 3D LoS (`has3DLineOfSight`), succeeds in an enclosed private room without witnesses, and respects `rules.lifeSim.intimacyMode === 'off'`.
   - **Test 6 (Wildermyth-Style Bond Tactical Synergies in D&D 3.5e DAG & Classic Stats):** Verify a D&D 3.5e PC constructed via `applyCharacterCreationToPlayer` fighting within 3 tiles of a bonded `spouse` or `rival` receives `sourcePath: "bond:spouse/<id>/protective_devotion"` / `"bond:rival/<id>/competitive_fury"` morale modifiers in `evaluateEntityDAG` (and Classic `getEffectiveAttack`/`getEffectiveDefense`), and loses them when moving out of range.
2. **Update SSOT & Docs:**
   - Register the 5 new modules (`src/systems/social/social_action_executor.ts`, `src/systems/social/procedural_dialogue.ts`, `src/systems/social/exclusivity.ts`, `src/systems/social/privacy.ts`, `src/systems/social/bond_synergies.ts`) in `docs/ssot/ssot_console.json` and regenerate `docs/SSOT_CONSOLE.md` & `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts`.
   - Update `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, and `docs/MILESTONES.md`.
3. **Run all 8 stages of `./verify.sh`** and confirm 0 errors/warnings.
