# Milestone 205 Research Notes: Declarative `SocialAction` Registry, Composable Procedural Dialogue Engine (`§T`), Multi-Dimensional Exclusivity, Spatial Privacy & `rules.lifeSim` Tone Layering

## 1. Rules & Architectural Standards Reiteration (`AGENTS.md` & `docs/ARCHITECTURE.md`)

1. **Strict TypeScript & Zero `any` / Zero Magic Literals (`Rules #11, #12`):**
   - Zero `any` types (`unknown` + type narrowing or Zod inference only).
   - `exactOptionalPropertyTypes: true` enforced across all new schemas, interfaces, and return types.
   - All numeric thresholds, default patience/cooldowns, specificity weights, privacy radii, bond synergy distances/bonuses, and default seed actions/pools must live in named constants (`src/constants/social.constants.ts` or domain constants).
2. **Three-Tier Placement Heuristic (`Rule #16`):**
   - **Tier 1 — Core Console Engine (`src/systems/social/`, `src/systems/dialogue.system.ts`, `src/actions/dialogue.actions.ts`, `src/types/campaign/`, `src/types/ruleset.types.ts`):**
     - `executeSocialAction` SPOC (`src/systems/social/social_action_executor.ts`) & `social.system.ts` integration.
     - Stage 1 Universal Dynamic Dialogue Hub Synthesizer (`__procedural_hub__` & static dialogue hub injection in `src/systems/dialogue.system.ts`).
     - Stage 2 Ruskin Context-Query + Slot-Grammar Line Composer (`src/systems/social/procedural_dialogue.ts`, unifying `getEntityBarks` and `DEFAULT_DEFLECTION_LINES`).
     - Spatial Privacy Evaluator (`isPrivateLocation` in `src/systems/social/privacy.ts`).
     - Multi-Dimensional Exclusivity & Bond Types Evaluator (`evaluateActorBondExclusivityBreaches` in `src/systems/social/exclusivity.ts`).
     - Wildermyth-style Bond Tactical Synergies (`evaluateActorBondTacticalSynergies` in `src/systems/social/bond_synergies.ts`).
     - `rules.lifeSim` Content & Tone Profile (`LifeSimRulesConfigSchema` in `src/types/campaign/meta.ts`).
   - **Tier 2 — Ruleset Cartridge (`src/rulesets/dnd35e/`, `src/rulesets/classic/`):**
     - `RulesetContract.evaluateInterpersonalEligibility?(state, actorId, targetId, kind: 'romance' | 'intimacy' | 'reproduction' | 'taming')`: D&D 3.5e checks living/conscious status, sapience (`INT >= 3` for `'romance' | 'intimacy'`; `'taming'` targets non-sapient or animal/magical beast creatures via *Wild Empathy* / *Handle Animal*), mindless/undead/construct exemptions (unless overridden by declarative tags), and attitude/grudge state.
     - `RulesetContract.evaluateBondExclusivityBreach?(state, actorId, partnerId, actionCategory, clauses)`: Evaluates declarative `ExclusivityClause[]` (`dimension: 'emotional' | 'physical'`, `allowedScope`, `exceptionTags`) with zero default monogamy unless a bond/culture/vow defines a clause.
     - D&D 3.5e `dnd35e_dag_adapter.ts` & Classic `classic_stats.ts` consume nearby active bond tactical synergy `StatModifier`s (`sourcePath: "bond:<bondKind>/<targetId>/<modId>"`, `Rule #19`).
   - **Tier 3 — Declarative Campaign & Seed Content (`social_actions.json`, `dialogue_pools.json`, `bond_types.json`):**
     - Optional top-level `CampaignData` registries (`socialActions`, `dialoguePools`, `bondTypes`) overlaid over rich built-in Console seed registries (`DEFAULT_SOCIAL_ACTIONS`, `DEFAULT_DIALOGUE_POOLS`, `DEFAULT_BOND_TYPES`), identical to the Milestone 201 `needDefinitions` / `jobTypes` pattern.
3. **Zero Content-ID Branching (`Rule #21` — "New Content Mod" Litmus Test):**
   - `executeSocialAction`, `resolveDialogueTree`, `composeProceduralDialogueLine`, `isPrivateLocation`, `evaluateBondExclusivityBreach`, and `evaluateActorBondTacticalSynergies` must **never** hardcode branches on specific action IDs (`if (actionId === 'flirt')`), specific bond names (`if (bondKind === 'spouse')`), or specific item/race IDs.
   - Instead, all behavior is driven by declarative fields on `SocialActionDefinition` (`category`, `toneGate`, `patienceCost`, `cooldownTurns`, `requires`, `skillCheck`, `preferenceMatchMode`, `onSuccess`, `onFailure`, `dialogueCategorySuccess`, `dialogueCategoryFailure`), `BondTypeDefinition` (`exclusivityClauses`, `tacticalSynergies`, `polarity`, `roleTags`), and `DialogueSnippetRule` (`allOf`, `scoreBoostIf`, `templates`).
4. **Single-Point-of-Contact (SPOC) Primitives & Zero Parallel Pipelines (`Rule #23`):**
   - Every recurring operation touched by Milestone 205 must route through a single canonical SPOC unit (audited in Section 2 below).

---

## 2. Existing Primitives & Fragmentation Audit (`Rule #23`)

| Operation / Concern | Existing Call Sites & Fragmentation Discovered | Canonical SPOC Strategy for Milestone 205 |
|---|---|---|
| **1. Social Action Execution (`intimidate`, `persuade`, `feint`, `gift`, courtship, etc.)** | - `src/systems/social.system.ts:35` (`processSocialIntent`) hardcodes `'intimidate'` and `'persuade'` branches (`PsychologyVerb.Intimidate`, `PsychologyVerb.Persuade`), ignores `'feint'` in Classic, and hardcodes markup delta `-0.2` / `+0.2`.<br>- `src/rulesets/dnd35e/skills/social_combat_skill_verbs.ts:34` (`resolveSocialCombatSkillVerb`) resolves D&D 3.5e combat/world `persuade`, `intimidate`, `feint`.<br>- `src/systems/apply.system.ts:273` only forwards `intimidate \| persuade \| feint` to `processSocialIntent`.<br>- `src/systems/trigger/social_consequences.ts:332` (`skill_check`) resolves dialogue skill checks via `activeRuleset.evaluateDialogueSkillCheck`. | **Unify in `executeSocialAction(state, actorId, targetId, actionId, options?)` (`src/systems/social/social_action_executor.ts`):**<br>- Evaluates `SocialActionDefinition` from merged `resolveSocialActions(state.campaign)`.<br>- Preserves D&D 3.5e combat maneuver verbs (`feint` -> `flat_footed`, combat `intimidate` -> `shaken` demoralize) when invoked as tactical combat verbs, while routing social/dialogue interactions (`compliment, insult, gift, share_meal, joke, flirt, confess, propose, break_up, console, boast, intimidate, persuade, feint, spend_the_night`) through `executeSocialAction`.<br>- Adds a `{ type: 'execute_social_action', actionId, giftItemEntityId? }` trigger/dialogue consequence so Stage 1 dialogue hub options invoke the exact same SPOC as direct `ApplyIntent` verbs and autonomous Utility AI. |
| **2. Dynamic & Static Dialogue Tree Resolution (`Talk` verb / `InteractIntent`)** | - `src/systems/intent.system.ts:27` (`processInteractIntent`) rejects any NPC lacking `DialogueComponent` (unless `isPlayerControlledCompanion`) with `"They have nothing to say."`<br>- `src/systems/apply.system.ts:298` (`talk` verb on tile) only matches entities with `DialogueComponent` or `isPlayerControlledCompanion`.<br>- `src/systems/dialogue.system.ts:19` (`resolveDialogueTree`) only synthesizes `COMPANION_ORDERS_DIALOGUE_ID` (`__companion_orders__`) and otherwise looks up `state.campaign.dialogues[treeId]`. | **Unify in `resolveDialogueTree(state, treeId, npcEntityId)` (`src/systems/dialogue.system.ts`):**<br>- Update `processInteractIntent` and `apply.system.ts` (`talk`) so **any** living, conscious non-hostile actor (`ComponentType.Actor` or `ComponentType.Dialogue`) opens dialogue (defaulting to `PROCEDURAL_HUB_DIALOGUE_ID = '__procedural_hub__'`).<br>- When `treeId === '__procedural_hub__'`, synthesize the full context-sensitive universal hub.<br>- When `treeId` is an authored quest/static tree in `state.campaign.dialogues`, merge a `[Social & Personal...]` (and `[Companion Directives...]` if subordinate) branch into the root node unless `node.suppressProceduralHub === true` or `tree.suppressProceduralHub === true`. |
| **3. Procedural Line, Bark & Deflection Composition** | - `src/systems/nemesis/nemesis_presentation.ts:13` (`getEntityBarks`) pools flat tag/trait strings from `tagRegistry` & `traitRegistry` (called by `classic_combat.ts:80`, `nemesis_adaptation.ts:155`, `death.system.ts:134`).<br>- `src/actions/dialogue.actions.ts:230` (`processAskAboutIntent`) picks a random line from `npcMemory?.deflectionLines ?? DEFAULT_DEFLECTION_LINES`.<br>- Neither uses actor makeup (race, class, job/hobby, alignment, deity, facets, preferences, vocal register, mood/needs, schedule/place/weather, 4-quadrant social graph) or language ciphering. | **Unify behind `composeProceduralDialogueLine(state, request)` (`src/systems/social/procedural_dialogue.ts`):**<br>- Implements Stage 2 Ruskin fuzzy specificity scoring + recursive `{slot:*}` grammar expansion.<br>- `getEntityBarks(state, entityId, barkType, listenerId?)` and `processAskAboutIntent` deflection lines route through `composeProceduralDialogueLine`, while still honoring any explicit `tagRegistry`/`traitRegistry` barks and `npcMemory.deflectionLines` as high-specificity candidate rules so 100% of existing campaign barks/tests keep working! |
| **4. Language Comprehension & Quoted-Speech Ciphering** | - `src/systems/language.system.ts:234` (`obfuscateDialogueText`) ciphers every word in the string.<br>- `src/rendering/ui/modals/DialogueModal.tsx:82` passes the entire `textToRender` to `obfuscateDialogueText`, which also ciphers third-person stage directions / body-language cues if mixed with speech. | **Extend `src/systems/language.system.ts` with `obfuscateQuotedSpeechOnly(text, languageId, seedOffset)`:**<br>- If `text` contains quoted segments (`"..."`), ciphers **only** the text inside double quotes while leaving third-person narrative/body-language cues outside quotes in readable English (`§T.3`). If `text` has no quotes (legacy raw speech string), ciphers the whole string as before for backward compatibility.<br>- For `animal_speech` / `plant_speech` when uncomprehended, allows non-verbal hub options (`Offer Food`, `Soothe / Wild Empathy`, `Intimidate`, `Leave`) to remain selectable even when `canSpeakBack === false`! |
| **5. Spatial Line-of-Sight Witness Sweep & Privacy Checks** | - `src/systems/reputation.system.ts:123-206` (`canObserverSeeTarget`, `findCrimeWitnesses`) already performs 3D Chebyshev distance + `has3DLineOfSight` witness scans across living, conscious non-skipping actors. | **Create `isPrivateLocation(state, areaId, coord, participants, options?)` in `src/systems/social/privacy.ts` reusing `has3DLineOfSight` + room/door enclosure checks:**<br>- Reuses the same 3D LoS + conscious-observer predicates (excluding `participants`) so `executeSocialAction` (`requires.requirePrivacy`) and M206's `evaluateWitnessedDeed` share one spatial witness/privacy primitive. |
| **6. Multi-Dimensional Bond Exclusivity & Jealousy Detection** | - Currently no exclusivity evaluator exists; `BondSlotRecord` in `SocialGraphComponent` has `{ bondKind, strength, establishedTurn, roleTags }`. | **Create `evaluateActorBondExclusivityBreaches` (`src/systems/social/exclusivity.ts`) + `RulesetContract.evaluateBondExclusivityBreach?`:**<br>- Resolves `BondTypeDefinition` from `resolveBondTypes(state.campaign)` (`bond_types.json`), checking `exclusivityClauses` (`dimension: 'emotional' \| 'physical'`, `allowedScope: 'none' \| 'strict_dyad' \| 'within_household' \| 'within_clan_or_faction' \| 'within_culture' \| 'rank_asymmetric'`, `breachSeverity`, `exceptionTags`). Monogamy is **never** assumed unless a clause declares it. |
| **7. Tactical Combat Stat Projection (D&D 3.5e DAG & Classic Stats)** | - `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts:514-570` scans nearby entities for `passiveAura` modifiers.<br>- `src/rulesets/classic/classic_stats.ts` computes Classic effective attack/defense. | **Create `collectActiveBondTacticalSynergies(state, entityId)` (`src/systems/social/bond_synergies.ts`):**<br>- Evaluates active `SocialGraphComponent` bonds against `BondTypeDefinition.tacticalSynergies` when the bonded target is alive on the same floor within `radiusTiles`.<br>- Emits declarative modifiers carrying `sourcePath: "bond:<bondKind>/<targetEntityId>/<modifierId>"` (`Rule #19`), consumed by `dnd35e_dag_adapter.ts` and `classic_stats.ts`. |

---

## 3. Deep-Dive Architectural Mapping by Task

### 3.1 Task 1: Unified `executeSocialAction` SPOC & `social_actions.json` (`§K.3`, `§O.3`, `§O.5`, `§R.2 #5`)
- **Schema (`src/types/campaign/social.ts`):**
  - `SocialActionCategorySchema = z.enum(['friendly', 'romantic', 'intimacy', 'hostile', 'commerce', 'mentorship', 'ritual', 'command'])`
  - `SocialActionToneGateSchema = z.enum(['always', 'romantic_fade_or_higher', 'systemic_intimacy_only'])`
  - `SocialActionEffectSchema` (discriminated union on `type`):
    - `axis_delta`: `{ type: 'axis_delta', target: 'actor_to_target' | 'target_to_actor' | 'mutual', axis: string, amount: number }`
    - `opinion_modifier`: `{ type: 'opinion_modifier', target: 'actor_to_target' | 'target_to_actor' | 'mutual', modifierId: string, label: string, value: number, durationTurns?: number, decayPerDay?: number, maxStacks?: number }`
    - `bond_transition`: `{ type: 'bond_transition', target: 'actor_to_target' | 'target_to_actor' | 'mutual', bondKind: string, strengthDelta: number, initialStrength?: number, removeBondKinds?: string[], roleTags?: string[] }`
    - `need_satisfy`: `{ type: 'need_satisfy', target: 'actor' | 'target' | 'both', needId: string, delta: number }`
    - `thought_slot`: `{ type: 'thought_slot', target: 'actor' | 'target' | 'both', thoughtSlot: string, fallbackSummary?: string }`
    - `markup_delta`: `{ type: 'markup_delta', delta: number }`
    - `momentum_shift`: `{ type: 'momentum_shift', delta: number }`
  - `SocialActionDefinitionSchema`:
    - `id`, `label`, `category`, `toneGate` (default `'always'`), `patienceCost` (default `1`), `cooldownTurns` (default `10`), `nonVerbalAllowed` (optional boolean for beast/animal interactions like `offer_food`, `soothe`).
    - `requires`: `{ minOpinion?, maxOpinion?, axisBounds?: Record<string, { min?, max? }>, requiredBonds?, forbiddenBonds?, requirePrivacy?: boolean, requireEligibilityKind?: 'romance' | 'intimacy' | 'reproduction' | 'taming', requiredPlaceTags?, minMomentum?, requiredItemTag? }`.
    - `skillCheck`: `{ cartridgeSkillRef: string, resistanceFacetKey?: string, baseDc: number, scalingAxisKey?: string, scalingAxisWeight?: number }`.
    - `preferenceMatchMode`: `'none' | 'gift_item' | 'conversation_topic' | 'actor_tags'`.
    - `exclusivityDimension`: `'emotional' | 'physical' | undefined` (triggers `evaluateActorBondExclusivityBreaches` when present!).
    - `dialogueCategorySuccess`, `dialogueCategoryFailure`, `onSuccess: SocialActionEffect[]`, `onFailure?: SocialActionEffect[]`, `deedTags?: string[]`.
- **15 Canonical Seed Actions in `DEFAULT_SOCIAL_ACTIONS`:**
  1. `chat` / `small_talk` (`friendly`)
  2. `compliment` (`friendly`)
  3. `insult` (`hostile`)
  4. `gift` (`friendly`, `preferenceMatchMode: 'gift_item'` matching inventory item tags against `PreferencesComponent.tagAffinities` & `tabooTags` -> `gift_react_loved`, `gift_react_liked`, `gift_react_disliked`, consuming 1 gifted item!)
  5. `share_meal` (`friendly`, satisfies `nourishment` & `social`)
  6. `joke` (`friendly`)
  7. `flirt` (`romantic`, `requireEligibilityKind: 'romance'`, `exclusivityDimension: 'emotional'`, branches between `flirt_react_devoted` and `flirt_react_antagonistic` when quadrant is `AntagonisticIntimacy`!)
  8. `confess` (`romantic`, `requireEligibilityKind: 'romance'`, `exclusivityDimension: 'emotional'`, establishes `dating` / `paramour` bond)
  9. `propose` (`romantic`, `requireEligibilityKind: 'romance'`, `exclusivityDimension: 'emotional'`, requires existing `dating`/`lover` or high opinion/affection, establishes `spouse` bond)
  10. `break_up` (`hostile`, removes `dating`/`lover`/`paramour` bond, adds negative opinion modifier)
  11. `console` (`friendly`, reduces target stress / boosts mood & affection)
  12. `boast` (`friendly`, shifts `respect`)
  13. `intimidate` (`hostile`, shifts `fear`, `resentment`, `sessionMarkupModifier`)
  14. `persuade` (`commerce` / `friendly`, shifts opinion/loyalty & `sessionMarkupModifier`, delegates attitude shift in D&D 3.5e)
  15. `feint` (`hostile`, Bluff vs Sense Motive social/tactical trick)
  16. `spend_the_night` (`intimacy`, `toneGate: 'romantic_fade_or_higher'`, `requireEligibilityKind: 'intimacy'`, `requires.requirePrivacy: true`, `exclusivityDimension: 'physical'`, satisfies `intimacy`/`rest`/`comfort`, supports both Romantic Devotion and Antagonistic Intimacy quadrants!).
  17. `soothe_beast` (`mentorship`, `nonVerbalAllowed: true`, `requireEligibilityKind: 'taming'`, *Wild Empathy* / *Handle Animal* calming/bonding with non-speaking animals).
- **Patience, Cooldown & Encounter Momentum Tracking (`DirectedSocialEdge`):**
  - Extend `DirectedSocialEdge` (`src/types/components/actor_components.types.ts`) with optional sparse fields:
    - `actionCooldowns?: Readonly<Record<string, number>> | undefined` (maps `actionId -> availableAtTurn`)
    - `conversationPatience?: { readonly remaining: number; readonly resetAtTurn: number } | undefined` (initializes from `resolveBoundFacetValue(facets, ..., FacetBindingKey.TalkPatience)` scaled around `DEFAULT_PATIENCE_THRESHOLD = 5`; resets after `PATIENCE_RECOVERY_TURNS`)
    - `encounterMomentum?: number | undefined` (`-3..+3`, AwSW-style warming/cooling modifier adding `+2 * momentum` to social skill checks and preventing single-turn gift/flirt spam!).

### 3.2 Task 2: Universal Dynamic Dialogue Hub Synthesizer (`src/systems/dialogue.system.ts`, `src/actions/dialogue.actions.ts`, `src/systems/intent.system.ts`)
- **`PROCEDURAL_HUB_DIALOGUE_ID = '__procedural_hub__'`:**
  - Talking to any living, conscious non-hostile actor without a `DialogueComponent` opens `__procedural_hub__`.
  - Talking to an actor *with* a `DialogueComponent` opens their authored `dialogueComp.dialogueId`, and `resolveDialogueTree` non-destructively injects a `[Social & Personal...]` option on the start node (leading to `__procedural_hub_root__` inside the resolved tree, with a `[Back to Main Topic]` option returning to `tree.startNodeId`) unless `suppressProceduralHub: true` is set on the tree or start node.
  - Inside the Procedural Hub:
    - Root greeting text is synthesized dynamically via `composeProceduralDialogueLine(state, { category: 'greeting', speakerId: npcEntityId, listenerId: playerId })`.
    - Category sub-menus or direct quick options keep the option list clean and readable (`<= 9` options per screen for `1–9` keyboard quick-pick!):
      1. ** Friendly & Small Talk** (`Chat`, `Compliment`, `Joke`, `Console`, `Boast`, `Share Meal`, `Give Gift...`)
      2. ** Courtship & Personal** (`Flirt`, `Confess Feelings`, `Propose`, `Spend the Night`, `Break Up` — dynamically filtered by `rules.lifeSim.intimacyMode`, eligibility, and axis/bond prerequisites!)
      3. ** Pressure & Manipulation** (`Persuade`, `Intimidate`, `Bluff / Feint`, `Insult`)
      4. ** Information & Rumors** (`Ask About...`, `Hear Rumors` if `rumorPool` non-empty)
      5. ** Trade / Services** (`Trade` if `ShopComponent` or high affinity/helpful attitude)
      6. ** Companion Directives** (routes to `__companion_orders__` nodes if `isPlayerControlledCompanion`).
    - For **Non-Speaking Creatures (`animal_speech` / `plant_speech`)** when `!comprehension.understood`:
      - Instead of locking all buttons (`disabled={!canRespond}`), `DialogueModal.tsx` and `modal_input.ts` allow options marked `nonVerbal: true` (or inside `__procedural_hub__` when interacting non-verbally: `Offer Food / Gift`, `Soothe Beast (Wild Empathy / Handle Animal)`, `Intimidate`, `Walk Away`)!
      - The header displays the phonetic animal vocalization in quotes plus an English diegetic body-language cue outside quotes (which `obfuscateQuotedSpeechOnly` preserves in English!).

### 3.3 Task 3: Ruskin Fuzzy Pattern Matching & Slot-Grammar Line Composer (`src/systems/social/procedural_dialogue.ts`, `dialogue_pools.json`)
- **`buildDialogueContextFactBag(state, speakerId, listenerId, extraFacts?)`:**
  - Projects all 11 character building-block dimensions (`§T.3`):
    1. Ancestry / Creature Type / Subtypes (`speaker:race:*`, `speaker:type:*`, `speaker:subtype:*`, `listener:race:*`, etc.)
    2. Class / Vows (`speaker:class:*`, `speaker:vow:*`)
    3. Occupation & Hobby (`speaker:job:*`, `speaker:hobby:*`)
    4. Alignment & Deity (`speaker:alignment:*`, `speaker:deity:*`, `relation:same_deity`)
    5. Personality Facets & Core Values (`speaker:facet:<key>` numeric + `speaker:facet_high:<key>` `>= 70` / `speaker:facet_low:<key>` `<= 30`, `speaker:value:<key>`)
    6. Likes, Dislikes & Taboos (`speaker:likes:*`, `speaker:dislikes:*`, `listener:violates_taboo`)
    7. Vocal Register (`speaker:register:formal | slang | scholarly | gruff | devout | playful`, derived deterministically from explicit `register:*` tag, occupation, or dominant facets)
    8. Physiological Needs & Mood Tier (`speaker:mood:<tier>`, `speaker:need_low:<id>`, numeric `speaker:need:<id>`)
    9. Active Schedule, Place & Weather (`world:activity:<id>`, `world:place:<tag>`, `world:phase:<phase>`, `world:season:<season>`, `world:weather:<kind>`)
    10. 4-Quadrant Relationship & Bonds (`relation:attitude:<tier>`, `relation:quadrant:<quadrant>`, `relation:bond:<kind>`, numeric `relation:opinion`, `relation:axis.<key>`)
    11. Conversational Patience & Momentum (`speaker:patience_low`, numeric `relation:patience`, `relation:momentum`).
- **Ruskin Specificity Scorer & Recursive `{slot:*}` Expander:**
  - Evaluates all `DialogueSnippetRule`s matching `category` from `resolveDialoguePools(state.campaign)` (+ dynamic rules adapted from `tagRegistry[tag].barks`, `traitRegistry[trait].barks`, and `npcMemory.deflectionLines`).
  - Filters out rules on cooldown (`ruleId` in recent dialogue memory) or failing any criterion in `allOf`.
  - Computes score = `sum(allOf.specificityWeight ?? 10) + sum(matching scoreBoostIf.specificityWeight ?? 5)`.
  - Selects deterministically from the top-scoring rules using seeded hash `(worldSeed, globalTurn, speakerId, listenerId, category, depth)`.
  - Recursively expands `{slot:<slotCategory>}` (up to `MAX_GRAMMAR_RECURSION_DEPTH = 4`) and variable tokens (`{speaker.name}`, `{listener.name}`, `{speaker.title}`, `{speaker.deity}`, `{speaker.job}`, `{world.area}`).
  - Passes the resulting line through `renderDialogueLineWithLanguage(state, listenerId, speakerId, expandedText)` which applies `obfuscateQuotedSpeechOnly` when `!comprehension.understood`.

### 3.4 Task 4: Cartridge Eligibility & Multi-Dimensional Exclusivity (`src/types/ruleset.types.ts`, `src/systems/social/exclusivity.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`, `bond_types.json`)
- **`RulesetContract.evaluateInterpersonalEligibility?(state, actorId, targetId, kind)`:**
  - D&D 3.5e implementation:
    - Rejects dead/destroyed targets.
    - For `'romance' | 'intimacy'`: requires both actors to be sapient (`INT >= 3`, not mindless `int.base === null`), not constructs/undead unless tagged `trait:sapient_romance_eligible`, and for `'intimacy'` checks that target attitude is not `'hostile'` (unless quadrant is `AntagonisticIntimacy` and target opinion/attraction meets antagonistic threshold).
    - For `'reproduction'`: checks sapience/life-form compatibility (living corporeal creatures; undead/constructs ineligible unless tagged).
    - For `'taming'`: requires target to be `'animal' | 'magical_beast' | 'vermin' | 'plant'` (or tagged `tameable`).
- **`RulesetContract.evaluateBondExclusivityBreach?(state, actorId, partnerId, dimension, thirdPartyActorId?)` & `evaluateActorBondExclusivityBreaches`:**
  - Checks all existing bonds on `actorId` (and `partnerId`) against `BondTypeDefinition.exclusivityClauses` (plus any cultural/religious/vow clauses on the actor).
  - For each clause matching `dimension` (`'emotional' | 'physical'`):
    - `'none'`: no breach (default — monogamy is **never** enforced unless a clause specifies otherwise).
    - `'strict_dyad'`: breaches if `actorId` holds this bond with any living `otherTargetId !== partnerId` (unless `exceptionTags` match active festival/deity/actor tags).
    - `'within_household'`: permitted if `otherTargetId` and `partnerId` share a `household:*` tag or controller/household group; otherwise breaches.
    - `'within_clan_or_faction'`: permitted if `otherTargetId` and `partnerId` share the same `FactionComponent.factionId` or `clan:*` tag.
    - `'within_culture'`: permitted if they share a `culture:*` tag.
    - `'rank_asymmetric'`: permitted if `actorId` outranks `otherTargetId` in `NemesisComponent.tier` or fighter level.
  - When a breach is detected and witnessed (or occurs with a bonded partner present), applies a timed jealousy/betrayal `OpinionModifier` (`exclusivity_breach_jealousy`) and `resentment` axis delta on the aggrieved partner(s), and returns structured `BondExclusivityBreachResult[]` ready for M206's `SecretRecord` / `evaluateWitnessedDeed`.

### 3.5 Task 5: Spatial Privacy Check & `rules.lifeSim` Content/Tone Profile (`src/systems/social/privacy.ts`, `src/types/campaign/meta.ts`)
- **`LifeSimRulesConfigSchema` (`rules.lifeSim` in `src/types/campaign/meta.ts`):**
  - `intimacyMode: z.enum(['off', 'romantic_fade', 'systemic_intimacy']).default('romantic_fade')`
  - `fertilityMode: z.enum(['off', 'simple_percent', 'cyclical']).default('simple_percent')`
  - `privacyMode: z.enum(['off', 'standard', 'strict']).default('standard')`
  - `autonomyMode: z.enum(['player_only', 'ambient_romance', 'full_social_sim']).default('ambient_romance')`
- **`isPrivateLocation(state, areaId, coord, participants, options?)` (`src/systems/social/privacy.ts`):**
  - If `rules.lifeSim?.privacyMode === 'off'`, returns `{ isPrivate: true, witnessEntityIds: [], enclosedIndoors: true }`.
  - Scans all living, conscious non-skipping actors in the active area not in `participants`:
    - Checks 3D Chebyshev radius (`DEFAULT_PRIVACY_WITNESS_RADIUS_TILES = 8`) and `has3DLineOfSight` from candidate witness to `coord` (or any participant's position).
  - In `'strict'` privacy mode, also requires the tile to be indoors/sheltered (not flagged `CHUNK_FLAG_OUTDOOR` or having an indoor/private place tag like `place:home`, `place:guest_room`, `furniture:bed` nearby).
  - Returns `{ isPrivate: boolean, witnessEntityIds: ReadonlyArray<EntityId>, enclosedIndoors: boolean, reason?: string }`.

### 3.6 Task 6: Wildermyth-Style Bond Tactical Synergies (`src/systems/social/bond_synergies.ts`, `dnd35e_dag_adapter.ts`, `classic_stats.ts`)
- **`BondTacticalSynergySpec` on `BondTypeDefinition` (`bond_types.json`):**
  - Each `BondTypeDefinition` (`friend`, `sworn_friend`, `lover`, `spouse`, `rival`, `oath_kin`, `nemesis_blood_feud`) can declare `tacticalSynergies`:
    - `{ id: string, radiusTiles: number, targetStat: 'attack' | 'ac' | 'saves' | 'damage' | 'skills', value: number, bonusType: 'morale' | 'competence' | 'circumstance' | 'untyped', requireTargetConscious?: boolean }`.
  - Built-in defaults in `DEFAULT_BOND_TYPES`:
    - `lover` / `spouse`: `+1 morale` to `attack` and `saves` within `4` tiles (`sourcePath: "bond:spouse/<targetId>/devoted_ward"`).
    - `sworn_friend` / `oath_kin`: `+1 morale` to `ac` and `saves` within `3` tiles (`sourcePath: "bond:sworn_friend/<targetId>/shield_kin"`).
    - `rival`: `+1 competence` to `attack` and `damage` within `5` tiles (`sourcePath: "bond:rival/<targetId>/fierce_rivalry"`).
- **Live Integration:**
  - `dnd35e_dag_adapter.ts` calls `collectActiveBondTacticalSynergies(state, entityId)` and appends the resulting `StatModifier`s (with `sourcePath: "bond:<bondKind>/<targetId>/<synergyId>"`), letting D&D 3.5e's 18-type stacking engine resolve morale/competence stacking automatically!
  - `classic_stats.ts` adds the resolved `attack` / `ac` (defense) bond synergy bonuses into `computeClassicEffectiveStats`.

---

## 4. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Renderers / Saves) | Lateral (Mirrors / Validators / Editor / Docs) |
|---|---|---|---|
| **1. `executeSocialAction` SPOC & `SocialActionDefinition` (`social_actions.json`)** | `apply.system.ts`, `social.system.ts` (`processSocialIntent`), `dialogue.actions.ts`, `trigger/social_consequences.ts` (`execute_social_action`) | `SocialGraphComponent` (`axes`, `opinionModifiers`, `bonds`, `actionCooldowns`, `conversationPatience`, `encounterMomentum`), `NeedsComponent`, `MemoryComponent` (`thoughts`, `sessionMarkupModifier`), `InventoryComponent` (gifting) | `CampaignDataSchema` (`socialActions`), `loader.ts`, `workspace_file_service.ts`, `blank_slate_campaign.ts`, `run-validator.ts`, `generate-ai-prompt-kit.ts` |
| **2. Stage 1 Dynamic Dialogue Hub (`__procedural_hub__`)** | `intent.system.ts` (`processInteractIntent`), `apply.system.ts` (`talk`), `dialogue.system.ts` (`resolveDialogueTree`, `startDialogue`) | `DialogueModal.tsx` (rendering options, `nonVerbal` option enablement for beast speech), `modal_input.ts` (`1–9` shortcut filtering), `dialogue.actions.ts` | `DialogueNodeSchema` / `DialogueTreeSchema` (`suppressProceduralHub?: boolean`, `nonVerbal?: boolean` on `DialogueOptionSchema`), existing dialogue tests |
| **3. Stage 2 Ruskin + Slot-Grammar Composer (`dialogue_pools.json`)** | `dialogue.system.ts`, `social_action_executor.ts`, `nemesis_presentation.ts` (`getEntityBarks`), `dialogue.actions.ts` (`processAskAboutIntent` deflection) | `language.system.ts` (`obfuscateQuotedSpeechOnly`), `DialogueModal.tsx`, message log barks | `CampaignDataSchema` (`dialoguePools`), `tagRegistry`/`traitRegistry` barks compatibility, `SSOT_CONSOLE.md` |
| **4. Multi-Dimensional Exclusivity & `bond_types.json`** | `executeSocialAction` (`flirt`, `confess`, `propose`, `spend_the_night`), `RulesetContract.evaluateInterpersonalEligibility` & `evaluateBondExclusivityBreach` | `SocialGraphComponent` (partner jealousy opinion modifiers & resentment), `attitude_projection.ts` | `CampaignDataSchema` (`bondTypes`), `RulesetContract` (`src/types/ruleset.types.ts`), `SSOT_DND35E.md` |
| **5. Spatial Privacy (`isPrivateLocation`) & `rules.lifeSim`** | `executeSocialAction` (`requires.requirePrivacy`, `toneGate`), `RulesConfigSchema` (`lifeSim`) | Blocks or penalizes non-private intimate actions, identifies witness `EntityId[]` | `src/types/campaign/meta.ts` (`LifeSimRulesConfigSchema`), Campaign Editor rules form |
| **6. Bond Tactical Synergies (`bond_synergies.ts`)** | `dnd35e_dag_adapter.ts`, `classic_stats.ts` | `DnD35ResolvedActorStats` (`attack`, `ac`, `saves`, `damage` breakdowns with `sourcePath: "bond:..."`), Classic ATK/DEF | `CachedEntityDAGEntry` cache key / invalidation in `dnd35e_dag_adapter.ts`, `SSOT_CONSOLE.md` |

---

## 5. Architectural Checks & Design Confirmations

Everything in Milestone 205 is tightly specified by `docs/MILESTONES.md` (lines 2754–2761) and `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§K.3`, `§O.3–§O.7`, `§Q #3/#5`, `§S.1 #3/#4`, `§S.2 #1`, `§T.1–§T.5`). Two quick design details worth highlighting in our research summary before moving to the Implementation Plan:

1. **DAG Cache Invalidation for Bond Tactical Synergies (`dnd35e_dag_adapter.ts`):**
   - `dnd35e_dag_adapter.ts` caches `CachedEntityDAGEntry` per `state.components`. Because `collectActiveBondTacticalSynergies(state, entityId)` depends on `SocialGraphComponent` and nearby bonded allies' positions, we will include a compact `bondSynergySignature` (or `socialGraphRef`) in `CachedEntityDAGEntry` so bond formation or moving adjacent to a bonded spouse/friend/rival immediately updates the actor's live DAG stats without stale cache hits.
2. **Legacy Test & Bark Invariance:**
   - All existing `DialogueComponent` quest trees keep their exact node IDs and options (with the injected `[Social & Personal...]` option appended at the end of root options, or suppressed when `suppressProceduralHub: true`), and `getEntityBarks` continues returning array matches from `tagRegistry`/`traitRegistry` alongside procedural rules so existing Nemesis and Dialogue tests pass with zero regressions.
