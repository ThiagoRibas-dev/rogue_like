# Research Notes — Milestone 209 (Phase 56): *Elona/Elin* Worship Loop, `DeityDefinition` Registry, Edicts/Anathemas & D&D 3.5e Cleric/Paladin/Druid Enforcement

> **Source of Truth Reviewed:** `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/MILESTONES.md` (§Phase 56, Milestone 209), `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md`, `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`, and `docs/dnd35e/corpus/compendium/deities/gods.md`.

---

## 1. Core Architectural Rules & Constraints

1. **Maximum Reuse & Indirect System Hooking (`AGENTS.md` Rules #16, #19, #21, #23):**
   Rather than inventing deity-specific parallel mini-languages, `DeityDefinition` (modeling deities, pantheons, spirits, eldritch patrons, or philosophies/ideals via `patronKind`) composes **existing Tier 1 Console primitives** so it hooks directly and indirectly into opinion, gifting, deeds, triggers, stat DAGs, and Ruskin dialogue:
   - **Allies, Enemies, Favored Peoples & Weighted Offering Tastes -> `tagAffinities: Record<string, number>` (`-100..+100`) + `tabooTags: string[]`** (identical to `PreferencesComponent` / `PreferencePoolDefinition`!):
     - Encodes allied/rival deities (`deity:heironeous: +70`, `deity:hextor: -90`), favored/enemy factions & races & creature types (`race:elf: +60`, `faction:sylvan_court: +50`, `type:undead: -100`, `alignment:evil: -80`), AND graduated offering preferences (`sun: +80`, `healing: +60`, `food: +25`, `metal: -60`) + sacrilegious taboos (`tabooTags: ['necromancy', 'unholy', 'poison']`) in **one** unified primitive.
     - **Indirect Hook #1 (Social Opinion):** Extending `collectActorSocialTags` in `opinion_calculator.ts` with Cartridge semantic tags (`projectActorSemanticTags`) and projecting a devout follower/clergy actor's `DeityDefinition.tagAffinities` / `tabooTags` at read-time gives inter-faith warmth, rival-faith distrust, and racial/faction/undead clergy reactions automatically — with zero stale state on apostasy.
     - **Indirect Hook #2 (Shared Gift/Offering Scorer):** Extracting one canonical `evaluateItemTagAffinity(affinities, tabooTags, itemTags)` SPOC serves **both** NPC gifting (`social_action_executor.ts`) and altar offerings (`religion.system.ts`), classifying items into `'sacred' | 'loved' | 'liked' | 'neutral' | 'disliked' | 'abhorred'` plus weighted favor scaling and optional strict *Elona* diets (`acceptUnmatchedOfferings: boolean`).
   - **Edicts & Anathemas -> `deedReactionRules: DeedReactionRule[]`** (exact same schema & property name as `LawProfileDefinition.deedReactionRules` and `MemoryComponent.deedReactionRules`, evaluated via M208's `evaluateDeedReactionRules`).
   - **Favor-Tier Passive Boons -> Shared `Tier1StatModifierSpecSchema`** (generalizing existing `BondTacticalStatModifierSpecSchema` in `src/types/campaign/social.ts`), projected with `sourcePath: "religion:<deityId>/tier:<tier>"` into both D&D 3.5e Stat DAG (`religionSignature`) and Classic stats.
   - **Prayer Interventions (Aid / Rebuke) & Apostasy Wrath -> Existing `ConsequenceAction[]` (`ConsequenceActionSchema`)!** Adding one generic `heal` consequence to `trigger.types.ts` (reusable by shrines, healers, traps, and dialogue) allows any deity's `favoredAid`, `chosenAid`, `anathemaRebuke`, and `apostasyWrath` to run standard Console consequences (`apply_status`, `heal`, `damage`, `give_item`, `spawn_entity`, `modify_standing`, `emit_event`) via `executeConsequences` — zero bespoke intervention mini-language!
   - **Diegetic God Whispers -> Existing Ruskin `DialogueSnippetRule[]` (`procedural_dialogue.ts`)** (plus `DeedReactionRule.whisperText`), giving deity whispers full template interpolation, cooldowns, fact-bag predicates, and global campaign fallbacks in `dialogue_pools.json`!
   - **Class Oath / Grace Enforcement -> Existing `InvariantTrackComponent` + `DnD35InvariantProfileSchema` + `suppressedBundleIds`** — zero separate Ex-Cleric / Ex-Paladin / Ex-Druid tracker.
2. **Zero Content-ID Branching (`Rule #21` — "New Content Mod" Litmus Test):**
   - Zero `if (deityId === 'pelor')`, `if (itemId === 'chainmail')`, or `if (classId === 'paladin')` checks in `.ts`.
   - Druid metal armor prohibition reads the existing declarative `itemDef.armorStats?.isMetal === true` / `'metal'` tag already authored on SRD armor & shield JSONs.
   - Cleric/Paladin/Druid power loss reads declarative suppression fields on each class feature's `invariantProfile` JSON.
3. **Diegetic UI Rule (`docs/UI_UX_STANDARDS.md`, M206–M208):**
   - Player-facing tooltips, altar prompts, whispers, and Ruskin dialogue display qualitative favor tiers (`anathema`..`chosen`) and diegetic whispers only — zero raw `favorScore`, `penanceDebt`, or cooldown numbers. Raw telemetry appears exclusively inside `DebugOverlay.tsx`.
4. **TypeScript Strictness & Save Compatibility (`Rule #11`, `Rule #12`):**
   - Zero `any`, zero magic literals, explicit return types, `readonly` defaults, `exactOptionalPropertyTypes: true`.
   - New optional fields on `ReligionComponent` (`lastPrayerInterventionTurn?`, `lastAltarTakeoverTurn?`, `formerDeityIds?`, `wrathUntilTurnByDeity?`) and `InvariantTrackEntry` (`lockedUntilTurn?`, `requiresAtonement?`) remain 100% backward-compatible with `CURRENT_SAVE_SCHEMA_VERSION = 4`.

---

## 2. Codebase Audit (Current State)

### 2.1 Religion System (`src/systems/religion.system.ts`, `src/types/components/world_components.types.ts`)
- **`ReligionComponent`** currently holds `{ type: ComponentType.Religion, deityOrPatronId, favorScore, penanceDebt, taboosViolated }`.
- **`prayAtAltarOrShrine`** (`religion.system.ts:214–262`) only does flat `+5` favor or full `atonePenanceAtAltar` when `penanceDebt > 0`. No `DeityDefinition` lookup, no allied vs. rival altar checks, no cooldown-gated divine aid/rebuke, no apostasy transition, no Ruskin whisper emission.
- **`evaluateDeedAgainstActorReligion`** (`religion.system.ts:271–336`) calls `RulesetContract.evaluateDeedAgainstReligion?` and legacy `campaign.rules.religion.deityTenets`, bypassing M208's `evaluateDeedReactionRules`.
- **Altar Verbs (`verbs.constants.ts`, `apply.system.ts`):** `'pray'` exists; `'offer'` does not exist yet.

### 2.2 Existing Shared Primitives Discovered for Reuse
- **`PreferencesComponent` & Gift Evaluator (`opinion_calculator.ts:537–585`, `social_action_executor.ts:892–925`):**
  - `tagAffinities: Record<string, number>` (`-100..+100`) and `tabooTags: string[]` already drive both NPC interpersonal opinion and NPC gift reactions (`GIFT_LOVED_AFFINITY_THRESHOLD = 40`, `GIFT_LIKED_AFFINITY_THRESHOLD = 10`, `GIFT_DISLIKED_AFFINITY_THRESHOLD = -10`).
  - `opinion_calculator.ts:608–647` already computes shared-deity piety bonuses/penalties (`SHARED_DEITY_*`), and `collectActorSocialTags` (`opinion_calculator.ts:200–238`) collects `deity:<id>`, `faction:<id>`, `tags`, `traits`, `occupation`, `hobby`, `template`, `facet`. Adding Cartridge `projectActorSemanticTags` into `collectActorSocialTags` lets `tagAffinities`/`tabooTags` match `race:*`, `type:*`, `subtype:*`, and `alignment:*` across the entire social engine!
- **`DeedReactionRuleSchema` & `evaluateDeedReactionRules` (`src/systems/social/deed_reaction.ts`):**
  - Already supports `polarity: 'approve' | 'disapprove' | 'edict' | 'anathema'`, `favorDelta`, `penanceAdded`, `whisperText`, `barkText`, and all deed/effect/target tag matchers.
- **`ConsequenceActionSchema` (`src/types/trigger.types.ts:118–320`):**
  - Already supports `apply_status`, `damage`, `damage_area`, `give_item`, `spawn_entity`, `modify_standing`, `emit_event`, `evaluate_deed`, `apply_item_effect`, `force_say`, etc. Missing only a generic `heal` action (with optional `cureDebuffIds`) and `perform_atonement` action!
- **`BondTacticalStatModifierSpecSchema` (`src/types/campaign/social.ts:283–291`):**
  - Already models Tier 1 typed `StatModifier` specs (`{ target, value, type }`). Can be generalized as `Tier1StatModifierSpecSchema` (retaining `BondTacticalStatModifierSpecSchema` as an alias).
- **`DialogueSnippetRuleSchema` (`src/types/campaign/social.ts:443–458`) & `procedural_dialogue.ts`:**
  - Already evaluates contextual snippet pools with fact-bag predicates, priority, cooldowns, and template interpolation.
- **`SubTargetPickerModal` (`src/rendering/ui/modals/SubTargetPickerModal.tsx`):**
  - Already provides generic item sub-target selection via `GameState.pendingSubTargetSelection` -> `targeting.system.ts`.

### 2.3 D&D 3.5e Deity, Builder, Invariant & DAG Plumbing
- **Existing SRD Assets:** All 22 SRD Core Domains exist in `public/data/rulesets/dnd35e/domains/`. All SRD armor & shields already declare `armorStats.isMetal: boolean` and `'metal'` tag.
- **Missing Registry:** `public/data/rulesets/dnd35e/deities/` does not exist yet; `DnD35SystemContentSchema` and `DND35E_SYSTEM_CONTENT_FILES` have no `deities` key yet.
- **Builder Gap:** `builder_hydrator_creation.ts` persists `deityId` on `DnD35EntityData` but never attaches `ComponentType.Religion`; `builder_validation.ts` does not validate Cleric 1-step deity alignment or deity-offered domains; `CharBuilderClassOptions.tsx` has no Patron Deity picker.
- **DAG & Classic Gap:** `CachedEntityDAGEntry` (`dnd35e_dag_adapter.ts`) lacks `religionSignature`; neither `dnd35e_dag_adapter.ts` nor `classic_stats.ts` projects favor-tier boons yet.
- **Invariant Suppression Gap:** `cleric.json`, `paladin.json`, and `druid.json` have no `invariantProfile`; `spell_cast_resolver.ts` and `pool_ability_resolver.ts` do not yet gate casting/pools on declarative class suppression tokens in `suppressedBundleIds`.
- **Atonement Gap:** `canOfferClergyAtonementCounsel` (`dialogue.system.ts:137–151`) ignores violated `atoneable` `InvariantTrackComponent` entries and `anathema` tier, and `HUB_ATONEMENT_COUNSEL_NODE_ID` only renders flavor text with `[Back]` (no actionable rite).

---

## 3. Mandatory Existing Primitives & Fragmentation Audit (Rule #23)

| Operation / Concern | Existing Canonical SPOC / State | Fragmentation / Gap Found | M209 Plan Action |
| :--- | :--- | :--- | :--- |
| **Deity / Patron Definition Lookup** | None (legacy `campaign.rules.religion.deityTenets` only has flat arrays) | Campaign deities vs. Cartridge deities need one unified lookup. | **Create** `resolveDeityDefinition(state, deityId)` SPOC in `religion.system.ts` (+ optional `RulesetContract.resolveDeityDefinition?`). |
| **Item & Tag Affinity Scoring (Gifts + Offerings + Allies/Enemies)** | Inline `evaluateGiftTagAffinity` (`social_action_executor.ts:892`) & `opinion_calculator.ts:537` | Gift scoring is private inside `social_action_executor.ts`; `collectActorSocialTags` omits Cartridge semantic tags (`race:*`, `type:*`, `alignment:*`). | **Extract & Share** `evaluateItemTagAffinity` SPOC (used by BOTH NPC gifting and altar offerings!) and merge `projectActorSemanticTags` into `collectActorSocialTags` + read-time deity affinity projection in `opinion_calculator.ts`. |
| **Edict & Anathema Deed Evaluation** | `evaluateDeedReactionRules` (`src/systems/social/deed_reaction.ts`) | `religion.system.ts` loops legacy arrays instead of calling `evaluateDeedReactionRules`. | **Reuse** `evaluateDeedReactionRules` on `deity.deedReactionRules` (keeping legacy `deityTenets` fallback only when no `DeityDefinition` exists). |
| **Prayer Aid / Rebuke / Apostasy Effects** | `executeConsequences` (`src/systems/trigger.system.ts` + `ConsequenceActionSchema`) | Bespoke deity effect structs would duplicate trigger consequences (`apply_status`, `damage`, `give_item`, `spawn_entity`). | **Reuse** `ConsequenceAction[]` via `executeConsequences`, adding one generic `heal` consequence (with optional `cureDebuffIds`) to `trigger.types.ts`! |
| **Diegetic God Whispers** | `composeProceduralDialogueLine` / `DialogueSnippetRuleSchema` (`procedural_dialogue.ts`) | Deity whispers should not invent a separate template interpolation engine. | **Reuse** `DialogueSnippetRule[]` (`deity.whisperSnippets`) + `DeedReactionRule.whisperText` scored via Ruskin's existing snippet engine (with clean fallback strings). |
| **Altar `offer` Item Selection** | `SubTargetPickerModal` (`GameState.pendingSubTargetSelection`) | Need item selection when `offer` invoked via context menu without `toolEntityId`. | **Reuse** `SubTargetPickerModal` -> `targeting.system.ts` -> `offerAtAltarOrShrine`. |
| **Shrine Desecration Fallout** | `evaluateWitnessedDeed` (`src/systems/reputation.system.ts`) | Must not duplicate witness/bounty/gossip logic on rival shrine takeover. | **Reuse** `evaluateWitnessedDeed` emitting `DEED_TAG.Desecration` with `targetTags: ['altar', 'deity:<oldDeityId>']`. |
| **Favor-Tier Layer B Boons** | `BondTacticalStatModifierSpecSchema` (`social.ts`), `dnd35e_dag_adapter.ts`, `classic_stats.ts` | No deity boon projection; `CachedEntityDAGEntry` lacks `religionSignature`. | **Generalize** `Tier1StatModifierSpecSchema` and **Create** `collectActiveDeityFavorBoons` (`sourcePath: "religion:<deityId>/tier:<tier>"`), consumed by both `dnd35e_dag_adapter.ts` and `classic_stats.ts`. |
| **Class Oath Violation & Suppression** | `InvariantTrackComponent`, `invariant_enforcement.ts`, `suppressedBundleIds` | No `invariantProfile` on Cleric/Paladin/Druid; casting & pools do not check class suppression tokens. | **Extend** `DnD35InvariantProfileSchema`, `invariant_enforcement.ts`, `spell_cast_resolver.ts`, `pool_ability_resolver.ts`, `wild_shape.ts`, `ledger_modifiers.ts`, `ledger_resource_pools.ts`. |
| **Clergy Atonement Ritual** | `atonePenanceAtAltar` + `atoneInvariantTrack` + `dialogue.system.ts` | `[Seek Counsel on Atonement]` has no actionable rite and ignores violated `InvariantTrackComponent` entries. | **Create** `performClergyAtonementRite` SPOC in `religion.system.ts`, add `perform_atonement` consequence in `trigger.types.ts` / `social_consequences.ts`, wire `[Undergo Rite of Atonement]` in `dialogue.system.ts`. |

---

## 4. Cascading Effects Matrix (Rule #15)

| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Renderers / Validators / Saves) | Lateral (Mirrors / Sibling Registries / Docs / Tests) |
| :--- | :--- | :--- | :--- |
| **Add `deities` to `CampaignData` (`deities.json`) & `DnD35SystemContent` (`public/data/rulesets/dnd35e/deities/*.json`)** | `loader.ts`, `system_content_loader.ts`, `DND35E_SYSTEM_CONTENT_FILES`, `workspace_file_service.ts` | `resolveDeityDefinition`, `religion.system.ts`, `opinion_calculator.ts`, `dnd35e_dag_adapter.ts`, `classic_stats.ts`, `builder_validation.ts`, `CharBuilderClassOptions.tsx`, `campaign_validator.ts`, `run-validator.ts` | `blank_slate_campaign.ts`, `tests/_helpers/fixtures.ts`, `editor_config.ts`, `scripts/generate-ai-prompt-kit.ts`, `docs/SSOT_*.md` |
| **Extract shared `evaluateItemTagAffinity` SPOC & merge `projectActorSemanticTags` into `collectActorSocialTags` + deity affinity opinion projection** | `social_action_executor.ts` (gifts), `religion.system.ts` (altar offerings & allied/rival checks), `opinion_calculator.ts` | Directed opinion & attitude of clergy/devout followers toward allies, rivals, favored races/factions, and sworn enemies (e.g. undead) | Existing opinion & gift tests in `tests/social/` (verify neutral/unaffiliated actors have zero regression!) |
| **Add generic `heal` & `perform_atonement` actions to `ConsequenceActionSchema`** | `religion.system.ts` (prayer aid/rebuke/wrath), `dialogue.system.ts`, campaign quests/traps/shrines | `trigger.system.ts` / `social_consequences.ts`, `atoneInvariantTrack`, `onActorInvariantStateChanged` | `trigger.types.ts`, `procedural_dialogue.ts`, `DebugOverlay.tsx` |
| **Extend `ReligionComponent` & `InvariantTrackEntry` with optional v4-compatible fields** | `religion.system.ts`, `invariant_enforcement.ts`, `builder_hydrator_creation.ts` | `save.ts` (v4 backward-compatible), `DebugOverlay.tsx`, `procedural_dialogue.ts` | `world_components.types.ts`, `actor_components.types.ts`, existing save/social tests |
| **Add `'offer'` verb (`VERBS.Offer`) + `SubTargetPickerModal` altar offering flow** | `verbs.constants.ts`, `apply.system.ts`, `targeting.system.ts` | `offerAtAltarOrShrine`, `convertRivalAltarOrShrine`, `evaluateWitnessedDeed(DEED_TAG.Desecration)` | Context menu / `getValidVerbsForTarget`, `tests/social/` |
| **Project Favor-Tier Layer B Boons (`sourcePath: "religion:<deityId>/tier:<tier>"`) + DAG `religionSignature`** | `ReligionComponent` changes, `adoptOrSwitchPatronDeity` | `dnd35e_dag_adapter.ts` (`CachedEntityDAGEntry`), `classic_stats.ts`, HUD / Character Sheet | Mirrors M207 `bondSynergySignature` & M208 `renownSignature` |
| **Extend `DnD35InvariantProfileSchema` + `suppressedBundleIds` class tokens + Cleric/Paladin/Druid JSONs** | `cleric.json`, `paladin.json`, `druid.json`, `invariant_enforcement.ts`, `onDnD35eWorldHourElapsed` | `spell_cast_resolver.ts`, `pool_ability_resolver.ts`, `wild_shape.ts`, `ledger_modifiers.ts`, `ledger_resource_pools.ts`, `dnd35e_ui_hotbar.ts` | Existing Exalted/Vow tests (`tests/dnd35e/morality_vows/`) |
| **Builder `ReligionComponent` hydration & Cleric 1-step deity/domain validation** | `applyCharacterCreationToPlayer`, `validateCharacterCreationDraft`, `CharBuilderClassOptions.tsx` | Newly created actors with `deityId` start with live `ReligionComponent` + class `InvariantTrackComponent` | Preserves "Cleric of an Ideal" (`deityId === undefined`) per PHB p. 32 |

---

## 5. Key Design Decisions & Edge Cases Verified

1. **Indirect Hooks Over Bespoke Structures:**
   - **One `tagAffinities` + `tabooTags` model** powers deity allies/rivals (`deity:*`), favored/enemy factions/races/creature types (`faction:*`, `race:*`, `type:*`, `alignment:*`), clergy social opinion (`opinion_calculator.ts`), AND weighted *Elona/Elin* altar offerings (`evaluateItemTagAffinity`, shared with NPC gift-giving!).
   - **One `deedReactionRules` model** (`DeedReactionRule[]`) powers NPCs, LawProfiles, AND Deity edicts/anathemas via M208's `evaluateDeedReactionRules`.
   - **One `ConsequenceAction[]` model** powers triggers, dialogue, AND deity prayer aid / rebuke / apostasy wrath (unlocking heals, buffs, smites, relic gifts, summons, or events without bespoke prayer schemas).
   - **One `DialogueSnippetRule[]` model** powers Ruskin dialogue AND deity whisper pools.
2. **"Cleric of an Ideal" & Non-Deity Concepts (`patronKind`):**
   - `patronKind: 'deity' | 'pantheon' | 'philosophy' | 'spirit' | 'patron'` lets abstract concepts (e.g., *The Green Faith*, *Code of Chivalry*, *Elder Evil*) use the exact same `DeityDefinition` registry.
   - Clerics created with `deityId: undefined` remain valid per PHB p. 32 so all existing builder tests continue passing.
3. **Druid 24-Hour Metal Armor Lockout (PHB p. 33):**
   - Equipping metal armor/shield (`armorStats.isMetal === true` or `'metal'` tag) violates `druid_oath` immediately; unequipping starts a 24-world-hour `lockedUntilTurn` cooldown that auto-restores in `onDnD35eWorldHourElapsed`, while nature desecration or alignment shift sets `requiresAtonement: true` and requires clergy atonement.
4. **19 Core PHB/SRD Deities (`public/data/rulesets/dnd35e/deities/`):**
   - `boccob`, `corellon_larethian`, `ehlonna`, `erythnul`, `fharlanghn`, `garl_glittergold`, `gruumsh`, `heironeous`, `hextor`, `kord`, `moradin`, `nerull`, `obad_hai`, `olidammara`, `pelor`, `st_cuthbert`, `vecna`, `wee_jas`, `yondalla` — every entry authored using the shared primitives (`tagAffinities`, `tabooTags`, `deedReactionRules`, `favorTierBoons`, `ConsequenceAction[]` interventions/wrath, `whisperSnippets`, plus D&D 3.5e alignment, domains, and favored weapon).
