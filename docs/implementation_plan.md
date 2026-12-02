# Implementation Plan — Milestone 209 (Phase 56): *Elona/Elin* Worship Loop, `DeityDefinition` Registry, Edicts/Anathemas & D&D 3.5e Cleric/Paladin/Druid Enforcement

> **Scope Reference:** `docs/MILESTONES.md` (Milestone 209) & `docs/research_notes.md`.
> **Status:** Revised to maximize generic shared Console primitives and indirect system hooks — **NO codebase files modified prior to explicit approval (`AGENTS.md` Golden Rule #5).**

---

## 1. Single-Point-of-Contact (SPOC) & Reuse Table (Rule #23)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Deity / Patron Definition Lookup** | **Create** `resolveDeityDefinition(state, deityId)` in `src/systems/religion.system.ts` (+ optional `RulesetContract.resolveDeityDefinition?`) | `religion.system.ts`, `opinion_calculator.ts`, `dnd35e_dag_adapter.ts`, `classic_stats.ts`, `invariant_enforcement.ts`, `builder_validation.ts`, `procedural_dialogue.ts` | Eliminates split lookups between `campaign.deities` (Tier 1) and `sysContent.deities` (Tier 2). |
| **Item & Tag Affinity Scoring (Gifts + Offerings + Allies/Rivals)** | **Extract & Share** `evaluateItemTagAffinity(tagAffinities, tabooTags, itemTags)` + `evaluateDeityRelationPolarity(deity, targetTags)` in `src/systems/social/tag_affinity.ts` (reusing `PreferencesComponent` `-100..+100` scale!) | `social_action_executor.ts` (NPC gifts), `religion.system.ts` (altar offerings, allied/rival shrines, clergy compatibility), `opinion_calculator.ts` (indirect clergy/worshiper opinion!) | Eliminates bespoke `DeityOfferingRuleSchema` and separate `alliedRaces/enemyRaces/alliedFactions/enemyFactions/alliedDeities/rivalDeities` silos. |
| **Edict & Anathema Deed Evaluation** | **Reuse** `evaluateDeedReactionRules` (`src/systems/social/deed_reaction.ts`) on `deity.deedReactionRules` | `evaluateDeedAgainstActorReligion` (`src/systems/religion.system.ts`) | Identical `DeedReactionRule[]` schema and evaluator across NPCs, LawProfiles, and Deities. |
| **Prayer Aid, Rebuke & Apostasy Effects** | **Reuse** `executeConsequences` (`src/systems/trigger.system.ts`) + **Extend** `ConsequenceActionSchema` with generic `heal` and `perform_atonement` | `prayAtAltarOrShrine`, `adoptOrSwitchPatronDeity`, `convertRivalAltarOrShrine`, `social_consequences.ts` | Eliminates bespoke `DeityPrayerInterventionEffectSchema`; deities reuse the full Console consequence engine (`apply_status`, `heal`, `damage`, `give_item`, `spawn_entity`, `emit_event`). |
| **Diegetic God Whispers** | **Reuse** Ruskin `DialogueSnippetRule[]` (`procedural_dialogue.ts`) + `DeedReactionRule.whisperText` | `emitDeityWhisper` helper in `religion.system.ts` | Full template interpolation, cooldowns, fact-bag predicates, and global fallbacks in `dialogue_pools.json`. |
| **Altar Offering Item Picker** | **Reuse** `SubTargetPickerModal` (`GameState.pendingSubTargetSelection`) | `apply.system.ts` (when `offer` invoked without `toolEntityId`) -> `targeting.system.ts` | Zero bespoke altar-offering UI modal. |
| **Shrine Desecration Fallout** | **Reuse** `evaluateWitnessedDeed` (`src/systems/reputation.system.ts`) | `convertRivalAltarOrShrine` (emits `DEED_TAG.Desecration` with `['altar', 'deity:<oldDeityId>']`) | Guarantees witnesses, law profiles, bounties, and gossip fire automatically. |
| **Favor-Tier Layer B Boons** | **Generalize** `BondTacticalStatModifierSpecSchema` -> `Tier1StatModifierSpecSchema` (`social.ts`) + **Create** `collectActiveDeityFavorBoons` (`religion.system.ts`) | `dnd35e_dag_adapter.ts` (`religionSignature` cache key), `classic_stats.ts` | Exact same Layer B projection pattern as M207 Bond Tactical Synergies. |
| **1-Step Alignment & Opposed Descriptor Math** | **Create** `isAlignmentWithinOneStep` & `getOpposedAlignmentDescriptors` (`src/rulesets/dnd35e/combat/invariant_scaling.ts`) | `builder_validation.ts`, `invariant_enforcement.ts`, `spell_cast_resolver.ts` | Single mathematical source of truth for the 3×3 alignment step grid (PHB p. 32–33). |
| **Class Casting & Feature Suppression** | **Create** `isClassCastingSuppressed` & `isClassFeatureSuppressed` (`invariant_scaling.ts`), driven by `suppressedBundleIds` tokens synced by `onActorInvariantStateChangedHandler` | `spell_cast_resolver.ts`, `pool_ability_resolver.ts`, `wild_shape.ts`, `ledger_modifiers.ts`, `ledger_resource_pools.ts`, `dnd35e_ui_hotbar.ts` | Single declarative suppression gate for Ex-Cleric, Ex-Paladin, and Ex-Druid power loss. |
| **Clergy Atonement Ritual** | **Create** `performClergyAtonementRite` (`religion.system.ts`, reusing `atoneInvariantTrack`) | `social_consequences.ts` (`perform_atonement`), `dialogue.system.ts` (`HUB_ATONEMENT_COUNSEL_NODE_ID`) | Unifies `penanceDebt` clearing, `InvariantTrackComponent` restoration, and `DEED_TAG.Atonement` emission. |

---

## 2. Declarative Purity & Anti-Hardcoding Audit Table (Rule #21)

| Behavior | Rejected Imperative Shortcut | Chosen Generic / Shared Declarative Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Allies, Rivals, Favored Peoples & Sworn Enemies** | Separate `alliedDeities`, `rivalDeities`, `enemyRaces`, `enemyFactions` arrays & hardcoded opinion switches | Shared `tagAffinities: Record<string, number>` (`-100..+100`) + `tabooTags: string[]` (same primitive as `PreferencesComponent`), projected indirectly into `opinion_calculator.ts` & checked via `evaluateDeityRelationPolarity`! | **Yes** — handles deities, factions, races, creature types, alignments, or custom mod tags uniformly. |
| **Weighted *Elona/Elin* Altar Offerings** | Hardcoded item-ID checks or bespoke `DeityOfferingRuleSchema` duplicating preference weights | Same `tagAffinities` (`-100..+100`) + `tabooTags` scored via shared `evaluateItemTagAffinity` SPOC (shared with NPC gifting!), plus `acceptUnmatchedOfferings` (`boolean`) and `offeringValueWeight` (`number`). | **Yes** — graduated `sacred`/`loved`/`liked`/`disliked`/`abhorred` tastes & strict altar diets authored purely via tags. |
| **Edicts & Anathemas** | Separate edict/anathema schemas or `if (deityId === 'pelor')` | Shared `deedReactionRules: DeedReactionRule[]` (same field & schema as `LawProfileDefinition` & `MemoryComponent`) evaluated by `evaluateDeedReactionRules`. | **Yes** — any deity, concept, or philosophy authors arbitrary tag-conditional edicts/anathemas. |
| **Prayer Aid, Rebuke & Apostasy Wrath** | Bespoke `DeityPrayerInterventionEffectSchema` (`healRatio`, `smiteDamage`, `cureDebuffIds`, ...) | Standard `ConsequenceAction[]` (`apply_status`, `heal`, `damage`, `give_item`, `spawn_entity`, `emit_event`, etc.) executed through `executeConsequences`! | **Yes** — gods can heal, bless, smite, gift relics, summon heralds, or trigger events using existing Console consequences. |
| **Diegetic God Whispers** | Bespoke 9-key whisper string map with custom string formatting | Standard Ruskin `DialogueSnippetRule[]` (`whisperSnippets`) scored through `procedural_dialogue.ts` + optional `DeedReactionRule.whisperText`. | **Yes** — supports fact-bag conditions, cooldowns, template tokens, and campaign-wide fallbacks. |
| **Druid Metal Armor / Shield Prohibition** | `if (itemId === 'chainmail' \|\| itemId.includes('steel'))` | `watchedRules: ['no_metal_armor_or_shield']` + `gearViolationCooldownHours: 24` in `druid.json`, reading existing `itemDef.armorStats?.isMetal === true` / `'metal'` tag. | **Yes** — darkwood/dragonhide (`isMetal: false`) automatically pass; custom metal gear triggers 24h lockout. |
| **Cleric / Paladin / Druid Power Loss** | `if (classId === 'paladin' && fallen) blockSmite()` | `invariantProfile` on class `featureDetails` declares `suppressCastingClassId`, `suppressFeatureClassId`, `suppressFeatureCategories`, `suppressDomains`, `forbiddenDeedTags`, `forbiddenEffectTags`. | **Yes** — any custom divine/oath class gets identical revocation & atonement purely via JSON. |

---

## 3. Cascading Effects Matrix (Rule #15)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| **1. `DeityDefinitionSchema` + `campaign.deities` (`deities.json`) + `DnD35DeityDefinitionSchema` (`public/data/rulesets/dnd35e/deities/*.json`)** | `loader.ts`, `system_content_loader.ts`, `DND35E_SYSTEM_CONTENT_FILES`, `workspace_file_service.ts` | `resolveDeityDefinition`, `religion.system.ts`, `opinion_calculator.ts`, `dnd35e_dag_adapter.ts`, `classic_stats.ts`, `builder_validation.ts`, `CharBuilderClassOptions.tsx`, `campaign_validator.ts`, `run-validator.ts` | `blank_slate_campaign.ts`, `tests/_helpers/fixtures.ts`, `editor_config.ts`, `scripts/generate-ai-prompt-kit.ts`, `docs/SSOT_*.md` |
| **2. Extract `tag_affinity.ts` SPOC + merge `projectActorSemanticTags` into `collectActorSocialTags` + indirect deity affinity projection in `opinion_calculator.ts`** | `social_action_executor.ts`, `religion.system.ts`, `opinion_calculator.ts` | Clergy & devout followers automatically warm toward allied faiths/favored peoples and distrust rival faiths/sworn enemies; NPC gifts & altar offerings share identical affinity tiers | Existing opinion & gifting tests (`tests/social/`) |
| **3. Add generic `heal` & `perform_atonement` to `ConsequenceActionSchema`** | `religion.system.ts` (interventions/wrath), `dialogue.system.ts`, campaign triggers | `trigger.system.ts`, `social_consequences.ts`, `atoneInvariantTrack`, `onActorInvariantStateChanged` | `trigger.types.ts`, `procedural_dialogue.ts`, `DebugOverlay.tsx` |
| **4. Optional v4-compatible fields on `ReligionComponent` & `InvariantTrackEntry`** | `religion.system.ts`, `invariant_enforcement.ts`, `builder_hydrator_creation.ts` | `save.ts` (v4 backward-compatible), `DebugOverlay.tsx`, `procedural_dialogue.ts` | `world_components.types.ts`, `actor_components.types.ts`, existing save/social tests |
| **5. `'offer'` verb (`VERBS.Offer`) + `SubTargetPickerModal` altar offering flow** | `verbs.constants.ts`, `apply.system.ts`, `targeting.system.ts` | `offerAtAltarOrShrine`, `convertRivalAltarOrShrine`, `evaluateWitnessedDeed(DEED_TAG.Desecration)` | Context menu / `getValidVerbsForTarget` |
| **6. Favor-tier Layer B Boons (`sourcePath: "religion:<deityId>/tier:<tier>"`) + DAG `religionSignature`** | `ReligionComponent` mutations, `adoptOrSwitchPatronDeity` | `dnd35e_dag_adapter.ts` (`CachedEntityDAGEntry`), `classic_stats.ts`, HUD / Character Sheet | Mirrors M207 `bondSynergySignature` & M208 `renownSignature` |
| **7. Declarative `DnD35InvariantProfileSchema` extensions + `suppressedBundleIds` tokens + Cleric/Paladin/Druid JSONs** | `cleric.json`, `paladin.json`, `druid.json`, `invariant_enforcement.ts`, `onDnD35eWorldHourElapsed` | `spell_cast_resolver.ts`, `pool_ability_resolver.ts`, `wild_shape.ts`, `ledger_modifiers.ts`, `ledger_resource_pools.ts`, `dnd35e_ui_hotbar.ts` | Existing Exalted/Vow tests (`tests/dnd35e/morality_vows/`) |
| **8. Builder `ReligionComponent` hydration & Cleric 1-step deity/domain validation** | `builder_hydrator_creation.ts`, `builder_validation.ts`, `CharBuilderClassOptions.tsx` | Newly created actors with `deityId` start with live `ReligionComponent` + class `InvariantTrackComponent` | Preserves "Cleric of an Ideal" (`deityId === undefined`) per PHB p. 32 |

---

## 4. Detailed Step-by-Step Implementation Plan

### Step 1: Shared Console Primitives (`tag_affinity.ts`, `social.ts`, `trigger.types.ts`, `social.constants.ts`, `campaign.deities` Registry)

1. **Shared Tag Affinity SPOC (`src/systems/social/tag_affinity.ts`):**
   - Extract and generalize `evaluateGiftTagAffinity` from `social_action_executor.ts` into a pure, shared Tier 1 SPOC usable by BOTH NPC gift-giving and altar offerings:
     ```ts
     export type ItemTagAffinityTier = 'sacred' | 'loved' | 'liked' | 'neutral' | 'disliked' | 'abhorred';

     export interface ItemTagAffinityResult {
       readonly tier: ItemTagAffinityTier;
       readonly peakScore: number;
       readonly matchedTabooTag?: string | undefined;
       readonly strongestTag?: string | undefined;
     }

     export function evaluateItemTagAffinity(
       tagAffinities: Readonly<Record<string, number>>,
       tabooTags: ReadonlyArray<string>,
       itemTags: ReadonlyArray<string>
     ): ItemTagAffinityResult;

     export type RelationPolarity = 'allied' | 'neutral' | 'rival';

     export function evaluateDeityRelationPolarity(
       deity: Pick<DeityDefinition, 'tagAffinities' | 'tabooTags'>,
       targetTags: ReadonlyArray<string>
     ): { readonly polarity: RelationPolarity; readonly score: number };
     ```
   - Named threshold constants in `src/constants/social.constants.ts` (Rule #12):
     - `TAG_AFFINITY_SACRED_MIN = 70` (triggers `'sacred'` offering & rival altar takeover eligibility!)
     - `TAG_AFFINITY_ABHORRED_MAX = -40` (triggers `'abhorred'` sacrilege alongside `tabooTags`)
     - `DEITY_RELATION_ALLIED_MIN = 25` (`tagAffinities['deity:<otherId>'] >= 25` -> allied faith!)
     - `DEITY_RELATION_RIVAL_MAX = -25` (`<= -25` or in `tabooTags` -> rival faith!)
     - `DEITY_OFFERING_BASE_FAVOR = 6`, `DEITY_OFFERING_FAVOR_SCALE_DIVISOR = 4`, `DEITY_OFFERING_VALUE_DIVISOR = 25`, `DEITY_OFFERING_MAX_VALUE_BONUS = 10`, `DEITY_OFFERING_ABHORRED_PENANCE = 15`, `DEITY_OFFERING_DISLIKED_FAVOR_PENALTY = -6`
     - `DEITY_PRAYER_INTERVENTION_DEFAULT_COOLDOWN_TURNS = 200`
     - `DEITY_ALTAR_TAKEOVER_DESECRATION_SEVERITY = 70`
     - `DEITY_CLERGY_OPINION_AFFINITY_WEIGHT = 0.2` / `DEITY_DEVOUT_OPINION_AFFINITY_WEIGHT = 0.1`
     - `DEED_TAG`: add `DesecrateNature: 'act:desecrate_nature'`, `PoisonUse: 'act:poison_use'`, `Betrayal: 'act:betrayal'`, `Apostasy: 'act:apostasy'`.
2. **Unified `DeityDefinitionSchema` (`src/types/campaign/social.ts`):**
   - Generalize `BondTacticalStatModifierSpecSchema` -> `Tier1StatModifierSpecSchema` (exporting `BondTacticalStatModifierSpecSchema = Tier1StatModifierSpecSchema` as a backward-compatible alias!).
   - Author lean, ultra-reusable `DeityDefinitionSchema` composing ONLY shared Console primitives:
     ```ts
     export const PatronKindSchema = z.enum(['deity', 'pantheon', 'philosophy', 'spirit', 'patron']);

     export const DeityFavorTierKeySchema = z.enum(['favored', 'chosen']);

     export const DeityFavorTierBoonSchema = z
       .object({
         label: z.string().min(1),
         dnd35eModifiers: z.array(Tier1StatModifierSpecSchema).default([]),
         classicAttackBonus: z.number().int().default(0),
         classicDefenseBonus: z.number().int().default(0),
         grantedTags: z.array(z.string().min(1)).default([])
       })
       .strict();

     export const DeityDefinitionSchema = z
       .object({
         id: z.string().min(1),
         name: z.string().min(1),
         title: z.string().min(1).optional(),
         patronKind: PatronKindSchema.default('deity'),
         description: z.string().min(1).optional(),
         symbol: z.string().min(1).optional(),
         portfolio: z.string().min(1).optional(),
         allowedAlignments: z.array(z.string().min(1)).optional(),
         /**
          * Unified `-100..+100` affinity map (same primitive as `PreferencesComponent.tagAffinities`)
          * encoding allied/rival deities (`deity:*`), favored/enemy factions/races/types (`faction:*`,
          * `race:*`, `type:*`, `alignment:*`), AND weighted altar offering tastes (`healing`, `sun`,
          * `food`, `scroll`, `metal`, `category:weapon`, etc.).
          */
         tagAffinities: z.record(z.string(), z.number().int().min(-100).max(100)).default({}),
         /** Hard taboos & abhorrences (same primitive as `PreferencesComponent.tabooTags`). */
         tabooTags: z.array(z.string().min(1)).default([]),
         /** Optional strict Elona-style diet: if false, unmatched offerings are politely refused without consumption. */
         acceptUnmatchedOfferings: z.boolean().default(true),
         /** Multiplier scaling item base value into offering favor (0 disables value scaling). */
         offeringValueWeight: z.number().nonnegative().default(1),
         /** Unified edicts & anathemas (same `DeedReactionRule[]` schema as `LawProfileDefinition` & `MemoryComponent`). */
         deedReactionRules: z.array(DeedReactionRuleSchema).default([]),
         /** Layer B passive favor-tier boons (`sourcePath: "religion:<deityId>/tier:<tier>"`). */
         favorTierBoons: z.partialRecord(DeityFavorTierKeySchema, DeityFavorTierBoonSchema).default({}),
         /** Rival shrine conversion rules. */
         altarTakeover: z
           .object({
             allowed: z.boolean().default(true),
             minFavorTier: z.enum(['neutral', 'favored', 'chosen']).default('favored'),
             favorBonusOnSuccess: z.number().int().nonnegative().default(15),
             desecrationSeverity: z.number().int().positive().default(70)
           })
           .strict()
           .optional(),
         /** Cooldown-gated prayer interventions executing standard Console `ConsequenceAction[]`! */
         prayerInterventions: z
           .object({
             cooldownTurns: z.number().int().positive().default(200),
             favoredAid: z.array(ConsequenceActionSchema).default([]),
             chosenAid: z.array(ConsequenceActionSchema).default([]),
             anathemaRebuke: z.array(ConsequenceActionSchema).default([])
           })
           .strict()
           .optional(),
         /** Apostasy & shrine-desecration wrath executing standard Console `ConsequenceAction[]`! */
         apostasyWrath: z
           .object({
             durationTurns: z.number().int().positive().default(100),
             consequences: z.array(ConsequenceActionSchema).default([])
           })
           .strict()
           .optional(),
         /** Diegetic god whispers reusing standard Ruskin `DialogueSnippetRule[]`! */
         whisperSnippets: z.array(DialogueSnippetRuleSchema).default([])
       })
       .strict();
     ```
   - Wire `deities: z.record(z.string(), DeityDefinitionSchema).default({})` across `campaign.types.ts`, `campaign.constants.ts`, `loader.ts`, `blank_slate_campaign.ts`, `workspace_file_service.ts`, `editor_config.ts`, `campaign_validator.ts`, `run-validator.ts`, and `tests/_helpers/fixtures.ts`.
3. **Generic Console Consequences (`src/types/trigger.types.ts` + `src/systems/trigger.system.ts` / `social_consequences.ts`):**
   - Add two general-purpose, non-deity-specific `ConsequenceAction` variants:
     ```ts
     z.object({
       type: z.literal('heal'),
       targetId: z.string().optional(),
       amount: z.number().int().nonnegative().optional(),
       ratio: z.number().min(0).max(1).optional(),
       cureStatusIds: z.array(z.string().min(1)).optional()
     }),
     z.object({
       type: z.literal('perform_atonement')
     })
     ```
   - `heal` restores HP (capped at `maxHp`, routing via `FighterComponent` / `applyDnD35eHealingToActor` when applicable) and removes listed `cureStatusIds` from `StatusEffectsComponent` — reusable across shrines, dialogue healers, potions, and deity aid!
4. **Backward-Compatible Component & Contract Extensions:**
   - `ReligionComponent` (`world_components.types.ts`): add optional `lastPrayerInterventionTurn?`, `lastAltarTakeoverTurn?`, `formerDeityIds?`, `wrathUntilTurnByDeity?`.
   - `InvariantTrackEntry` (`actor_components.types.ts`): add optional `lockedUntilTurn?`, `requiresAtonement?`.
   - `RulesetContract` (`ruleset.types.ts`): add optional `resolveDeityDefinition?(state: Readonly<GameState>, deityId: string): DeityDefinition | undefined`.

---

### Step 2: Indirect Social Opinion Hooks (`opinion_calculator.ts` & `social_action_executor.ts`)

1. **`collectActorSocialTags` (`opinion_calculator.ts:200`):**
   - Merge Cartridge semantic tags from `getActiveRuleset(state as GameState)?.projectActorSemanticTags?.(state as GameState, entityId)` so `race:*`, `type:*`, `subtype:*`, and `alignment:*` automatically participate in **all** `PreferencesComponent` and `DeityDefinition` affinity checks!
2. **Indirect Read-Time Deity Affinity Projection (`opinion_calculator.ts:608`):**
   - Alongside existing same-deity piety standing (`SHARED_DEITY_*`), when `observerRel` resolves to a `DeityDefinition` (and observer is clergy — `tags` contains `'role:clergy'` / `'clergy'` — or devout at `'favored'` / `'chosen'` tier):
     - Evaluate `observerDeity.tagAffinities` and `observerDeity.tabooTags` against `targetTags` (scaled by `DEITY_CLERGY_OPINION_AFFINITY_WEIGHT` or `DEITY_DEVOUT_OPINION_AFFINITY_WEIGHT`, skipping `deity:<sameId>` which is already scored by the shared-deity block).
     - Result: Clerics of Corellon automatically warm to elves & Ehlonna worshipers and distrust orcs & Gruumsh worshipers; Clerics of Pelor automatically despise undead & Nerull worshipers — **zero hardcoded inter-faith tables, zero stale state on apostasy!**
3. **Reuse Shared `evaluateItemTagAffinity` in `social_action_executor.ts`:**
   - Refactor `evaluateGiftTagAffinity` (`social_action_executor.ts:892`) to delegate directly to the shared `evaluateItemTagAffinity` SPOC (mapping `'sacred' | 'loved' -> 'loved'`, `'abhorred' | 'disliked' -> 'disliked'`, `'liked' | 'neutral' -> 'liked'`), preserving 100% existing NPC gifting behavior while eliminating duplicate code.

---

### Step 3: Core Religion Engine (`src/systems/religion.system.ts`)

Upgrade `src/systems/religion.system.ts` with canonical SPOCs built purely on the shared primitives:
1. **`resolveDeityDefinition(state, deityId)`:** Checks `state.campaign.deities[deityId] ?? getActiveRuleset(state)?.resolveDeityDefinition?.(state, deityId)`.
2. **`emitDeityWhisper(state, actorId, deity, category, fallbackText)`:**
   - Scores `deity.whisperSnippets` + campaign `dialoguePools` matching `category` (e.g., `'deity_whisper_edict'`, `'deity_whisper_anathema'`, `'deity_whisper_offering_sacred'`, `'deity_whisper_offering_loved'`, `'deity_whisper_offering_rejected'`, `'deity_whisper_offering_abhorred'`, `'deity_whisper_prayer_aid'`, `'deity_whisper_prayer_rebuke'`, `'deity_whisper_apostasy'`, `'deity_whisper_takeover'`) via Ruskin's existing snippet engine (falling back cleanly to `fallbackText`), logging as `MessageLogCategory.Flavor`.
3. **`collectActiveDeityFavorBoons(state, actorId)`:**
   - Returns active `DeityFavorTierBoon`s for `favored` / `chosen` tiers (when `penanceDebt === 0`) tagged with `sourcePath: "religion:<deityId>/tier:<tier>"`.
4. **`evaluateDeedAgainstActorReligion(state, deed)` (Upgrade):**
   - Runs optional Cartridge `evaluateDeedAgainstReligion?`.
   - Evaluates `deity.deedReactionRules` via M208's **`evaluateDeedReactionRules`** SPOC!
   - Also supports automatic `tagAffinities` / `tabooTags` resonance when no explicit rule matched (e.g., slaying a target matching `tabooTags` or `tagAffinities <= DEITY_RELATION_RIVAL_MAX` grants modest edict favor; harming a non-hostile target matching `tagAffinities >= DEITY_RELATION_ALLIED_MIN` incurs anathema penalty — purely opt-in via tags!).
   - Falls back to legacy `campaign.rules.religion.deityTenets` only if no `DeityDefinition` exists.
5. **`adoptOrSwitchPatronDeity(state, actorId, newDeityId)`:**
   - Adopts cleanly if unaffiliated.
   - If switching away from `oldDeityId`:
     - Records `oldDeityId` in `formerDeityIds`.
     - If `oldDeity` is **not** allied with `newDeityId` (`evaluateDeityRelationPolarity(oldDeity, ['deity:' + newDeityId]).polarity !== 'allied'`), executes `oldDeity.apostasyWrath.consequences` via **`executeConsequences`**, records `wrathUntilTurnByDeity[oldDeityId]`, emits `'deity_whisper_apostasy'`, and emits `DEED_TAG.Apostasy` via `evaluateWitnessedDeed(..., { skipInternalDeedChecks: true })`.
     - Switches `deityOrPatronId = newDeityId`, resets `favorScore = 0`, `penanceDebt = 0` (old favor boons automatically disappear via `religionSignature` DAG change).
6. **`offerAtAltarOrShrine(state, actorId, altarEntityId, itemEntityId, options?)`:**
   - Builds combined `itemTags` (`itemDef.tags`, `category:<cat>`, `item:<id>`, `material:<mat>`, plus `metal` if `armorStats?.isMetal`).
   - Evaluates `evaluateItemTagAffinity(targetDeity.tagAffinities, targetDeity.tabooTags, itemTags)`:
     - **Own / Unclaimed Altar:**
       - If `'neutral'` and `deity.acceptUnmatchedOfferings === false`: refuses politely without consuming item (`'deity_whisper_offering_rejected'`).
       - If `'disliked'`: minor penalty (`DEITY_OFFERING_DISLIKED_FAVOR_PENALTY`), refuses item without consuming (`'deity_whisper_offering_rejected'`).
       - If `'abhorred'`: consumes/destroys profaning item, applies strong negative favor + `DEITY_OFFERING_ABHORRED_PENANCE`, records taboo, emits `'deity_whisper_offering_abhorred'`.
       - If `'liked' | 'loved' | 'sacred' | 'neutral' (accepted)`: consumes 1 item/charge via shared inventory helper, computes favor delta from `peakScore` + scaled `itemDef.baseValue * offeringValueWeight`, updates `favorScore`, emits matching whisper!
     - **Rival / Other Altar (`altarDeityId !== actorDeityId`):**
       - Checks `evaluateDeityRelationPolarity(actorDeity, ['deity:' + altarDeityId])`:
         - If `'allied'`: accepts respectfully without desecration (small goodwill).
         - Otherwise: if actor's patron allows `altarTakeover`, actor meets `minFavorTier`, AND offering scores `'sacred'` or `'loved'` for the actor's patron (or `options?.attemptConversion === true`), delegates to `convertRivalAltarOrShrine`! Else rejects with rival deity rebuke.
7. **`convertRivalAltarOrShrine(state, actorId, altarEntityId)`:**
   - Replaces `deity:<oldDeityId>` with `deity:<newDeityId>` on altar's `TagsComponent`.
   - Grants `altarTakeover.favorBonusOnSuccess` + `'deity_whisper_takeover'`.
   - Runs `oldDeity.apostasyWrath.consequences` via **`executeConsequences`**.
   - Calls **`evaluateWitnessedDeed`** emitting `DEED_TAG.Desecration` with `targetTags: ['altar', 'deity:<oldDeityId>']`.
8. **`prayAtAltarOrShrine(state, actorId, altarEntityId, options?)`:**
   - Unaffiliated actor -> adopts altar deity cleanly.
   - Allied deity altar -> safe respectful prayer (no rival rebuke!).
   - Rival deity altar -> if `options?.switchPatron === true`, calls `adoptOrSwitchPatronDeity`; otherwise warns & executes rival `anathemaRebuke` if rival.
   - Own deity altar:
     - `anathema` -> cooldown-gated `anathemaRebuke` via **`executeConsequences`** + `'deity_whisper_prayer_rebuke'`.
     - `penanceDebt > 0` (non-anathema) -> altar penance relief.
     - `favored` / `chosen` -> if off cooldown (`globalTurn - (lastPrayerInterventionTurn ?? -Infinity) >= cooldownTurns`), executes `chosenAid` (or `favoredAid`) via **`executeConsequences`**, stamps `lastPrayerInterventionTurn = globalTurn`, emits `'deity_whisper_prayer_aid'`.
9. **`performClergyAtonementRite(state, clergyEntityId, penitentEntityId)`:**
   - Verifies clergy compatibility: same deity OR allied deity (`evaluateDeityRelationPolarity === 'allied'`) OR neutral/compatible clergy with no rival conflict (`!== 'rival'`).
   - Restores eligible `atoneable` violated `InvariantTrackEntry` records via `atoneInvariantTrack` (reporting diegetically if alignment/gear prerequisites must be fixed first).
   - Clears `ReligionComponent.penanceDebt` and lifts `favorScore` from `anathema` to `DEITY_FAVOR_DISFAVORED_THRESHOLD`.
   - Emits `DEED_TAG.Atonement` via `evaluateWitnessedDeed(..., { skipInternalDeedChecks: true })`.

---

### Step 4: Altar `'offer'` Verb, `SubTargetPickerModal` & Actionable Clergy Atonement Dialogue

1. **`src/constants/verbs.constants.ts`:** Add `'offer'` to `KnownVerb` and `Offer: 'offer'` to `VERBS`.
2. **`src/systems/apply.system.ts` & `src/systems/targeting.system.ts`:**
   - Expose `'offer'` in `getValidVerbsForTarget` whenever `isAltarOrShrineEntity` is true.
   - Direct `ApplyIntent { verb: 'offer', toolEntityId }` calls `offerAtAltarOrShrine`; missing `toolEntityId` populates `pendingSubTargetSelection` with backpack items annotated with diegetic qualitative tags (`"Sacred offering"`, `"Favored offering"`, `"Disfavored"`, `"Abhorred"` — zero raw numbers!) and resolves via `targeting.system.ts`!
3. **`src/systems/dialogue.system.ts` & `src/systems/trigger/social_consequences.ts`:**
   - Expand `canOfferClergyAtonementCounsel` to check `penanceDebt > 0 || favorTier === 'anathema' || hasViolatedAtoneableInvariantTrack` AND allow allied clergy (`evaluateDeityRelationPolarity === 'allied'`)!
   - Add actionable `[Undergo Rite of Atonement]` option in `HUB_ATONEMENT_COUNSEL_NODE_ID` dispatching `{ type: 'perform_atonement' }`.

---

### Step 5: Layer B Favor Boons in D&D 3.5e DAG & Classic Stats

1. **`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`:**
   - Add `religionSignature` to `CachedEntityDAGEntry` (`${deityOrPatronId}:${tier}:${penanceDebt > 0 ? 1 : 0}`).
   - Project `collectActiveDeityFavorBoons` as Layer B `StatModifier`s with `sourcePath: "religion:<deityId>/tier:<tier>"` and merge `grantedTags` into `selfTags`.
2. **`src/rulesets/classic/classic_stats.ts`:**
   - Apply `classicAttackBonus` and `classicDefenseBonus` from `collectActiveDeityFavorBoons`.

---

### Step 6: D&D 3.5e `DnD35DeityDefinitionSchema` & 19 Core PHB/SRD Deities (`public/data/rulesets/dnd35e/deities/`)

1. **`src/rulesets/dnd35e/types/system/effect_system.types.ts` & `dnd35e_system.types.ts`:**
   - `DnD35DeityDefinitionSchema = DeityDefinitionSchema.extend({ deityAlignment, oneStepAlignmentRule, domains, favoredWeaponId, homePlane? }).strict()`.
   - Add `deities` to `DnD35SystemContentSchema` and `DEITY_IDS` (19 PHB/SRD Core Deities) to `DND35E_SYSTEM_CONTENT_FILES`.
   - Wire `resolveDeityDefinition` on `dnd35eRulesetContract`.
2. **Author 19 Core PHB/SRD Deities (`public/data/rulesets/dnd35e/deities/*.json`) & `status.json`:**
   - `boccob`, `corellon_larethian`, `ehlonna`, `erythnul`, `fharlanghn`, `garl_glittergold`, `gruumsh`, `heironeous`, `hextor`, `kord`, `moradin`, `nerull`, `obad_hai`, `olidammara`, `pelor`, `st_cuthbert`, `vecna`, `wee_jas`, `yondalla`.
   - Each uses the shared `tagAffinities` (encoding allied/rival gods, favored/enemy races & creature types, AND offering tastes!), `tabooTags`, `deedReactionRules`, `favorTierBoons`, `ConsequenceAction[]` prayer interventions & apostasy wrath, `whisperSnippets`, plus accurate PHB alignment, SRD Core domains, and canonical `favoredWeaponId`.
   - Add `divine_wrath` & `divine_blessing` status effects to `public/data/rulesets/dnd35e/status.json`.

---

### Step 7: D&D 3.5e Cleric, Paladin & Druid Patron Enforcement (`invariant_scaling.ts`, `invariant_enforcement.ts`, `spell_cast_resolver.ts`, `pool_ability_resolver.ts`, `wild_shape.ts`)

1. **Alignment & Suppression SPOCs (`invariant_scaling.ts`):**
   - `isAlignmentWithinOneStep(actorAlignment, deityAlignment, explicitAllowedAlignments?)` (PHB p. 32 3×3 grid + no True Neutral cleric of non-neutral deity + St. Cuthbert override).
   - `getOpposedAlignmentDescriptors(actorAlignment, deityAlignment?)` (PHB p. 33 opposed spell descriptor prohibition).
   - `isClassCastingSuppressed(dndData, classId)` & `isClassFeatureSuppressed(dndData, classId, featureId, category)` backed by canonical tokens in `suppressedBundleIds` (`class_casting:<id>`, `class_features:<id>:<cat>`, `class_domains:<id>`).
2. **Extend `DnD35InvariantProfileSchema` (`effect_system.types.ts`):**
   - Add declarative `watchedRules`: `'no_metal_armor_or_shield'`, `'deity_alignment_within_one_step'`, `'deity_not_anathema'`, `'no_evil_association'`, `'no_dishonorable_or_evil_acts'`, `'no_nature_desecration'`.
   - Add declarative revocation fields: `suppressCastingClassId?`, `suppressFeatureClassId?`, `suppressFeatureCategories?`, `suppressDomains?`, `forbiddenDeedTags?`, `forbiddenEffectTags?`, `gearViolationCooldownHours?`.
3. **Author Class Invariants in Tier 3 JSON:**
   - `cleric.json` (`cleric_patron_grace`), `paladin.json` (`paladin_code_of_conduct`), `druid.json` (`druid_oath` with `gearViolationCooldownHours: 24`).
4. **Enforce Across Live Entry Points:**
   - `onActorInvariantStateChangedHandler` syncs suppression tokens into `suppressedBundleIds` + refreshes `ResourcePoolComponent`.
   - `evaluateActorGearInvariants` enforces `no_metal_armor_or_shield` via existing `armorStats.isMetal === true` / `'metal'` tag; removing metal gear starts 24h `lockedUntilTurn` cooldown auto-restored by `onDnD35eWorldHourElapsed` (unless `requiresAtonement === true` from nature desecration/alignment shift).
   - `evaluateActorAlignmentInvariants` & `evaluateDeedAgainstInvariants` enforce 1-step deity alignment, `deity_not_anathema`, `no_evil_association` (checking party/companion allies for evil alignment/tag), and declarative `forbiddenDeedTags`/`forbiddenEffectTags`.
   - Gate `executeDnD35eSpellCast` (class casting suppression + PHB p. 33 opposed alignment descriptors), `pool_ability_resolver.ts`, `wild_shape.ts`, `ledger_modifiers.ts`, and `ledger_resource_pools.ts`.

---

### Step 8: Character Builder Hydration/Validation & Debug Telemetry

1. **`builder_validation.ts`:** Validate Cleric 1-step alignment & deity-offered domains when `draft.deityId` is set (keeping `deityId === undefined` valid for "Cleric of an Ideal" per PHB p. 32).
2. **`builder_hydrator_creation.ts`:** Attach `ComponentType.Religion` when `draft.deityId` is set and auto-populate `deityFavoredWeaponId` from resolved deity.
3. **`CharBuilderClassOptions.tsx`:** Add Patron Deity picker (including "None / Ideal") sourced from `sys.deities` with domain filtering & favored weapon auto-sync.
4. **`DebugOverlay.tsx`:** Display raw `lastPrayerInterventionTurn`, `wrathUntilTurnByDeity`, `formerDeityIds`, and `InvariantTrackEntry.lockedUntilTurn` (debug-only; player UI stays 100% diegetic).

---

### Step 9: Authentic Live-Pipeline Tests (`Rule #22`) & Full 8-Stage Verification (`./verify.sh`)

1. **`tests/social/m209_religion_worship.test.ts`:**
   - `resolveDeityDefinition`, shared `evaluateItemTagAffinity` (both NPC gift & altar offering), strict vs. open altar diet, `tagAffinities` indirect clergy opinion (allies/rivals/favored races/sworn enemies like undead!), `DeedReactionRule` edicts/anathemas, rival altar conversion (`act:desecration` + wrath), cooldown-gated `ConsequenceAction[]` prayer aid & rebuke, apostasy wrath & boon revocation, Classic stats projection, and v4 save/load round-trip.
2. **`tests/dnd35e/morality_vows/m209_divine_patron_enforcement.test.ts`:**
   - Real **Cleric of Pelor** via `applyCharacterCreationToPlayer`: `ReligionComponent` hydration, 1-step alignment/domain validation, Layer B favor boons in DAG (`sourcePath: "religion:pelor/tier:favored"`), opposed `[Evil]` spell block, falling -> casting & Turn Undead suppressed -> `[Undergo Rite of Atonement]` restores grace.
   - Real **Paladin of Heironeous**: `paladin_code_of_conduct` violated by evil/dishonorable deed OR evil companion association -> Smite Evil, Lay on Hands, Divine Grace, and spells suppressed -> clergy atonement restores powers.
   - Real **Druid of Obad-Hai**: `hide_armor` (`isMetal: false`) passes; `chainmail` (`isMetal: true`) violates `druid_oath` -> spells & Wild Shape suppressed -> unequip starts 24h cooldown -> advancing 24 world hours auto-restores without atonement; `act:desecrate_nature` requires full clergy atonement.
3. **Run `./verify.sh` (all 8 stages)** and sync `docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_*.md`, `docs/ARCHITECTURE.md`, and `docs/MILESTONES.md`.
