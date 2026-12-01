# Milestone 204 Implementation Plan — Sparse Pairwise `SocialGraphComponent`, `OpinionModifier` Ledger, 4-Quadrant Interpersonal Matrix & Deceased Soul Archive (Rev. 2)

**Phase:** Phase 54 — Post-M200 Five Pillars (Pillar 1A: Social Graph, Interpersonal Matrix & Diegetic Attitude)
**Status:** Revised with Deceased Actor Archive (`GameState.deceasedActors`) & Afterlife / Death Disposition Hook (`RulesetContract.resolveActorDeathDisposition`) — Ready for User Review & Approval (`AGENTS.md` Steps 4 & 5 — do NOT edit codebase files until explicitly approved)
**Confirmed Research Reference:** `docs/research_notes.md` (Rev. 2) + User Resurrection & Afterlife Directive
**Governing Specs:** `docs/MILESTONES.md` (M204, M213), `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§K.1`, `§K.3`, `§N.1`–`§N.3`, `§R.3 #1/#4/#7`, `§S.1 #2/#3/#11`, `§S.2 #1`), `docs/ARCHITECTURE.md` (§9.44–§9.46), `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`

---

## 1. Objective & Locked User Directives

Replace player-only `MemoryComponent.relationshipAxes` with a universal, sparse pairwise `SocialGraphComponent` (`A → B` edges for any pair of actors, including NPC-to-NPC), add a timed decaying `OpinionModifier` ledger, implement the 4-quadrant interpersonal matrix (`affection × attraction × resentment / fear`) and derived opinion breakdown, integrate two-way Grudge ↔ Attitude interoperability, wire D&D 3.5e non-destructive Attitude projection + Cartridge-gated social insight access (Sense Motive / Knowledge / persisted discoveries), enforce strict breaking save schema versioning (`v2`), and provide a normalized reconstructable deceased-actor archive & Cartridge death-disposition/afterlife hook ready for resurrection (*Raise Dead*, *Resurrection*, *True Resurrection*, *Wish*).

**Locked Directives:**
1. **Normalized Deceased Actor Archive + Memorial Web + Afterlife Hook:**
   - **Lightweight O(1) Edge Memorials (`DirectedSocialEdge.targetMemorial`):** Preserved on bonded/significant survivor edges (`{ displayName, templateId?, factionId?, diedAtTurn, killerEntityId?, causeOfDeath?, disposition?, afterlifeDestinationId? }`) so tooltips, kinship webs, and vengeance triggers never need extra lookups or duplicate actor snapshots.
   - **Normalized Top-Level Soul / Resurrection Archive (`GameState.deceasedActors`):** Stores **one single canonical stripped ECS snapshot** (`DeceasedActorArchiveRecord`) per notable, bonded, unique, companion, or Cartridge-archived dead actor — retaining full `Identity`, `Fighter`/stats, `RulesetData` (level history, classes, feats, spells, skills), `Memory`, `Preferences`, `SocialGraph`, `Chronicle`, `Religion`, `Faction`, `Tags`, `Renderable`, `Actor`, and cleared `Equipment` slots while stripping transient/world-bound components (`Position`, `Death`, `Damage`, `AI.lastUtilitySnapshot`, dropped inventory items, expired thoughts/modifiers). Links physical corpses via `CorpseComponent.sourceEntityId`.
   - **Canonical Restoration SPOC (`restoreDeceasedActorToWorld`):** Re-hydrates a dead actor back into the world with its **exact original `EntityId`** (so every surviving relative's bonds, axes, and grudges reconnect seamlessly) and strips `targetMemorial` across surviving actors' `SocialGraphComponent` edges.
   - **Cartridge Death-Disposition / Afterlife Hook (`RulesetContract.resolveActorDeathDisposition?`):** Lets each ruleset define whether a dying actor suffers `'mortal_death'`, departs to an `'afterlife'` plane (e.g., D&D 3.5e Outer Planes by deity/alignment), is `'banished_native_plane'` (summons / extraplanar), undergoes `'phylactery_reforming'`, or suffers `'soul_destroyed'`, controlling `resurrectable`, `spawnsCorpse`, `afterlifeDestinationId`, and `shouldArchive`.
   - **Safe ID Non-Recycling:** `computeSafeNextEntityId` scans surviving `SocialGraph` edges AND `deceasedActors` (`entityId`, `killerEntityId`, `corpseEntityId`) so dead actors' IDs are never recycled onto new spawns.
   - **Future Milestone Note Recorded:** Added **Resurrection, Soul Willingness & Afterlife Integration** to **Milestone 213** in `docs/MILESTONES.md` (hooking *Revivify / Raise Dead / Resurrection / True Resurrection / Reincarnate / Speak with Dead / Wish* into `deceasedActors`, `SocialGraph`, `Needs`/`Memory`/`Religion`, and M205 procedural dialogue so dead souls can evaluate whether they are willing to return).
2. **Zero Backwards Compatibility + Strict Save Schema v2:** Completely evict `MemoryComponent.relationshipAxes` (no dual-write shims, no legacy fallback). Bump `CURRENT_SAVE_SCHEMA_VERSION = 2` and add `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2` + `IncompatibleSaveVersionError` in `src/core/save.ts`, cleanly refusing to load saves `< 2` or `> 2`. Remove the 3 zero-placeholder `"relationshipAxes"` blocks in `default`, `dnd35e-crypt`, `megacampaign` and `ai-prompt-kit/default-campaign/entities.json`.
3. **Grudge ↔ Attitude Two-Way Interoperability:** Holding a personal grudge applies a `-50` opinion penalty and steps effective attitude downward toward `Hostile` (`Helpful/Friendly` drops to at most `Indifferent`; `Indifferent/Unfriendly` drops to `Hostile`; unprovoked combat assault/betrayal in `provokeActorHostility` remains immediately hostile). **Permanently** raising opinion back into `Friendly`/`Helpful` (strictly excluding temporary magic floors) invokes `reconcileGrudgeIfForgiven`, removing the grudge from `MemoryComponent.grudges` and restoring non-hostile standing.
4. **Cartridge-Conditional Social Insight Access:** Add `RulesetContract.evaluateSocialInsightAccess?(state, observerId, subjectId)` paired with persisted `SocialGraphComponent.discoveredInsights`. D&D 3.5e uses deterministic passive Take-10 `sense_motive` (DC 15 quadrant impression, DC 20 PHB "Hunch" diegetic key motives) and best of `knowledge_local` / `knowledge_nobility` / `knowledge_history` (DC 15 public third-party bonds). Bonds tagged `'secret'` are never revealed by passive hover alone. `DebugOverlay.tsx` always bypasses insight gating to show full raw numbers, modifiers, breakdown, secret bonds, memorials, and afterlife/archive status.

---

## 2. Single-Point-of-Contact (SPOC) & Reuse Table + Old-Brain Eviction (`AGENTS.md` Rule #23)

Foundational constants/types and all SPOC units are scheduled **first** (Steps 1–4) before migrating callers (Step 5) and building Cartridge/UI integrations (Steps 6–7).

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
|---|---|---|---|
| **World turns per day calculation** | **Extend** `src/systems/world_clock.system.ts` → `getTurnsPerDay(state)` | `social_graph.system.ts` (`evaluateOpinionModifierValue`) | Eliminates inline `hoursPerDay * 3600 / secondsPerGlobalTurn` math in decay calculators. |
| **Pairwise Social Edge, Axis, Modifier, Bond, Memorial & Insight CRUD** | **Create** `src/systems/social/social_graph.system.ts` (`getDirectedSocialEdge`, `getDirectedSocialAxes`, `adjustDirectedSocialAxis`, `addOpinionModifier`, `removeOpinionModifier`, `evaluateOpinionModifierValue`, `addOrUpdateSocialBond`, `removeSocialBond`, `getSocialBonds`, `recordSocialTargetDeath`, `clearSocialTargetMemorial`, `hasAnySocialGraphReferenceTo`, `recordDiscoveredSocialInsight`, `getDiscoveredSocialInsight`, `pruneSocialGraphOnSave`, `collectSocialGraphEntityIds`) | `utils/trade.ts`, `trigger/social.ts`, `trigger/social_consequences.ts`, `social.system.ts`, `reputation.system.ts`, `ai.system.ts`, `death.system.ts`, `deceased_archive.system.ts`, `core/save.ts`, `opinion_calculator.ts`, `attitude_projection.ts`, `inspect_tooltip.ts`, `DebugOverlay.tsx` | **Old-Brain Eviction:** Completely removes `MemoryComponent.relationshipAxes` and all 8 inline clamp/read sites across the codebase. |
| **Deceased Actor Archival, Afterlife Disposition & World Restoration** | **Create** `src/systems/deceased_archive.system.ts` (`resolveActorDeathDisposition`, `shouldArchiveDeceasedActor`, `buildStrippedDeceasedSnapshot`, `archiveDeceasedActor`, `getDeceasedActorRecord`, `restoreDeceasedActorToWorld`, `pruneDeceasedArchiveOnSave`, `collectDeceasedArchiveEntityIds`) | `death.system.ts`, `core/save.ts`, `DebugOverlay.tsx`, future M213 *Raise Dead / Resurrection / True Resurrection / Wish / Speak with Dead* spells | Prevents duplicating heavy ECS blobs inside every survivor's `SocialGraph` edge; guarantees original `EntityId` preservation and automatic memorial cleanup on revival. |
| **Derived Opinion, 4-Quadrant Matrix, Grudge Forgiveness & Effective Attitude** | **Create** `src/systems/social/opinion_calculator.ts` (`resolveSocialRulesConfig`, `collectActorSocialTags`, `resolveInterpersonalQuadrant`, `formatDiegeticImpression`, `computeDirectedOpinion`, `hasPersonalGrudge`, `clearPersonalGrudge`, `reconcileGrudgeIfForgiven`, `resolveEffectiveActorAttitude`, `evaluateActorSocialInsight`) | `trigger/social_consequences.ts`, `trade_social_checks.ts`, `inspect_tooltip.ts`, `DebugOverlay.tsx`, future M205/M206 dialogue & rumor systems | Eliminates scattered raw `AttitudeComponent?.attitude` reads, ad-hoc grudge hostility overrides, and duplicated actor tag collectors. |
| **D&D 3.5e Attitude Projection, Social Insight Access & Death Disposition / Afterlife** | **Create** `src/rulesets/dnd35e/skills/attitude_projection.ts` (`projectDnD35eAttitudeFromOpinion`, `evaluateDnD35eSocialInsightAccess`, `resolveDnD35eActorDeathDisposition`) wired into `dnd35e_ruleset.ts` | `opinion_calculator.ts`, `deceased_archive.system.ts`, `death.system.ts` (via `RulesetContract`), `trade_social_checks.ts`, `inspect_tooltip.ts`, `DebugOverlay.tsx` | Reuses existing `evaluateActorSkillCheck(..., 'take10')` SPOC (`skill_verb_helpers.ts`) and `getDnD35SystemContent`; zero hardcoded monster/spell/condition ID checks. |
| **Strict Save Schema Versioning** | **Extend** `src/core/save.ts` (`IncompatibleSaveVersionError`, `validateSaveSchemaVersion`, `pruneSocialGraphOnSave`, `pruneDeceasedArchiveOnSave`, `computeSafeNextEntityId` social & archive scans) | `serializeGameState`, `deserializeGameState`, `loadGame` | Evicts legacy v0→v1 migration shims and prevents silent corruption on incompatible saves. |

### Old-Brain Eviction Checklist (8 Legacy Sites + Data Cleanup)
1. `src/types/components/actor_components.types.ts:348` — Remove `relationshipAxes` from `MemoryComponent`.
2. `src/types/campaign/entity.ts:55` — Remove `relationshipAxes` from `EntityTemplateSchema`.
3. `src/utils/trade.ts:251–267` — Replace `memory?.relationshipAxes` reads with `getDirectedSocialAxes(state, shopEntityId, buyerEntityId)`.
4. `src/systems/trigger/social.ts:222–241` — Replace `memory?.relationshipAxes` reads with `getDirectedSocialAxes(state, ownerId, subjectId)`.
5. `src/systems/trigger/social_consequences.ts:184–217` — Replace inline `relationshipAxes` clamp/write with `adjustDirectedSocialAxis(...)` + `reconcileGrudgeIfForgiven(...)`.
6. `src/systems/social.system.ts:72–79, 151–165` — Replace `memory.relationshipAxes` reads with `getDirectedSocialAxes(state, npcId, playerId)` and update `getWillingnessToShare(state, npcId, targetId?)`.
7. `src/systems/reputation.system.ts:368–416` (`recordFriendlyFireMemory`) — Replace inline `relationshipAxes` writes with `adjustDirectedSocialAxis(...)` + timed `addOpinionModifier(..., { modifierId: 'hit_by_friendly_fire', ... })`.
8. `src/systems/ai.system.ts:215–243` (`UtilityConsiderationKind.BondPresent`) & `src/rendering/inspect_tooltip.ts:182–194` — Replace `relationshipAxes` reads with `getDirectedSocialEdge` (any actor pair) and Cartridge-gated diegetic social sections.
9. **Data Cleanup:** Delete all-zero `"relationshipAxes"` placeholder blocks on `"merchant"` in `public/data/campaigns/{default,dnd35e-crypt,megacampaign}/entities.json` AND `ai-prompt-kit/default-campaign/entities.json`.

---

## 3. Declarative Purity & Anti-Hardcoding Audit Table (`AGENTS.md` Rule #21)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
|---|---|---|---|
| **Charm / Dominate / Fascinate / Calmed attitude floor** | `if (eff.effectId === 'charmed' \|\| eff.effectId === 'charm_person') floor = 'friendly'` | Add optional `attitudeFloor?: AttitudeTier` and `attitudeAppliesToSourceOnly?: boolean` to `DnD35ConditionDefinitionSchema` + author on `charmed.json`, `dominated.json`, `calmed.json`, `fascinated.json`, plus support semantic tag `attitude_floor:<tier>` on any `ActiveStatusEffect.grantedTags`. | **YES** — Any new spell or condition JSON granting `attitudeFloor` or `attitude_floor:<tier>` works with zero `.ts` edits. |
| **Death disposition / afterlife plane routing** | `if (templateId === 'lich' \|\| templateId === 'balor')` | `RulesetContract.resolveActorDeathDisposition?` reads declarative actor tags (`'summoned'`, `'death_disposition:banish_native_plane'`, `'death_disposition:soul_destroyed'`, `'death_disposition:phylactery'`, `'afterlife_plane:<id>'`, `'resurrectable'`), `ReligionComponent.deityId`, and D&D 3.5e creature type/subtypes/alignment (`construct`, `undead`, `outsider` + `native` subtype, alignment outer planes). | **YES** — Any new deity, undead/phylactery boss, outsider, or custom plane-bound creature works via JSON tags/fields with zero `.ts` edits. |
| **Custom social axes & opinion weights (e.g., `obedience`, `corruption`)** | Hardcoding fixed switch/weights over only 5–7 built-in axes | `SocialRulesConfigSchema` (`rules.social`) in `src/types/campaign/meta.ts` supports open `axisOpinionWeights`, `bondOpinionWeights`, `dominanceAxisKeys`, `archiveAllDeceasedActors`, and configurable thresholds over named defaults. | **YES** — Campaign authors add custom axes/weights in `rules.json` without editing `.ts`. |
| **Secret vs. public social bonds & bond polarity** | `if (bond.bondKind === 'secret_lover' \|\| bond.bondKind === 'conspirator')` | Declarative `roleTags` on `BondSlotRecord`: `'secret'` hides a bond from passive Knowledge hover until explicitly discovered; `'bond_polarity:positive'` / `'bond_polarity:negative'` (plus `rules.social.bondOpinionWeights`) drive opinion contribution for arbitrary custom `bondKind`s. | **YES** — Any custom campaign bond kind declares `'secret'` or polarity in data. |
| **Skill-gated social inspection** | Hardcoding D&D `sense_motive` or `knowledge_local` inside `inspect_tooltip.ts` | Tier 1 `inspect_tooltip.ts` calls `evaluateActorSocialInsight(state, playerId, entityId)` → delegates to `RulesetContract.evaluateSocialInsightAccess?`. D&D 3.5e Cartridge encapsulates passive Take-10 `sense_motive` & `knowledge_*` DCs in `attitude_projection.ts`. | **YES** — Classic or future non-D&D Cartridges plug in their own insight rules with zero Console edits. |
| **Notable / resurrectable archive eligibility** | Checking hardcoded NPC IDs | Structural predicate (`shouldArchiveDeceasedActor`): archives whenever referenced by any `SocialGraph` edge, carrying `Identity` / `Chronicle` / `Nemesis` / `ControllerLink` / `Player` / `Religion`, tagged `'unique'` / `'notable'` / `'resurrectable'` / `'afterlife_soul'`, or requested via `deathDisposition.shouldArchive` / `rules.social.archiveAllDeceasedActors`. | **YES** — Works universally for every actor under Universal Actor Symmetry (`Rule #18`). |

---

## 4. Cascading Effects Matrix (`AGENTS.md` Rule #15)

| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Renderers / Serializers / Validators) | Lateral (Mirrors / Sibling Registries / Docs / Tests) |
|---|---|---|---|
| **Step 1: Add `ComponentType.SocialGraph`, `DeceasedActorArchiveRecord`, `CorpseComponent.sourceEntityId`, `SocialRulesConfigSchema`, `RelationshipAxisKey.{Affection,Attraction}`, evict `MemoryComponent.relationshipAxes`, bump `CURRENT_SAVE_SCHEMA_VERSION = 2`** | `social.constants.ts`, `personality.constants.ts`, `save.constants.ts`, `actor_components.types.ts`, `world_components.types.ts`, `components.types.ts`, `game-state.types.ts`, `campaign/meta.ts`, `campaign/entity.ts`, `ruleset.types.ts` | `campaign_validator.ts` (`KNOWN_COMPONENT_TYPES`), `save.ts`, `corpse.system.ts`, all 8 former `relationshipAxes` consumers, Campaign Editor auto-forms for `rules.social` | Remove 3 placeholder blocks in `default`, `dnd35e-crypt`, `megacampaign` + `ai-prompt-kit/default-campaign/entities.json`; update M201 & M203 tests |
| **Step 2: Export `getTurnsPerDay(state)` from `world_clock.system.ts` & wire `sourceEntityId` in `corpse.system.ts`** | `social_graph.system.ts`, `death.system.ts` | Linear daily decay math & corpse-to-soul archival linking (`CorpseComponent.sourceEntityId`) | `docs/SSOT_CONSOLE.md` |
| **Step 3: Create `src/systems/social/social_graph.system.ts` & `src/systems/deceased_archive.system.ts`** | `death.system.ts`, `reputation.system.ts`, `trigger/social_consequences.ts`, `opinion_calculator.ts`, future M205/M206/M213 systems | `save.ts` (`pruneSocialGraphOnSave`, `pruneDeceasedArchiveOnSave`, `collectSocialGraphEntityIds`, `collectDeceasedArchiveEntityIds`), `utils/trade.ts`, `trigger/social.ts`, `social.system.ts`, `ai.system.ts`, `inspect_tooltip.ts`, `DebugOverlay.tsx` | `docs/ssot/ssot_console.json`, `docs/SSOT_CONSOLE.md`, `tests/phase54_m204_social_graph_opinion.test.tsx` |
| **Step 4: Create `src/systems/social/opinion_calculator.ts`** | `trigger/social_consequences.ts`, `trade_social_checks.ts`, `inspect_tooltip.ts`, `DebugOverlay.tsx` | `utils/faction.ts` (automatically observes cleared `MemoryComponent.grudges`), `RulesetContract.projectAttitudeFromOpinion`, `RulesetContract.evaluateSocialInsightAccess` | `docs/ssot/ssot_console.json`, `docs/SSOT_CONSOLE.md`, existing hostility/M203 betrayal tests |
| **Step 5: Migrate 8 legacy call sites + wire `resolveActorDeathDisposition` / `recordSocialTargetDeath` / `archiveDeceasedActor` in `death.system.ts` + strict save v2 & pruning in `save.ts`** | `death.system.ts`, `reputation.system.ts`, `trigger/social_consequences.ts` | `trade.ts`, `trigger/social.ts`, `social.system.ts`, `ai.system.ts`, `save.ts` (`serializeGameState`, `deserializeGameState`, `loadGame`, `computeSafeNextEntityId`) | Update `tests/phase53_m201_registries_psychology_spoc.test.ts` & `tests/phase53_m203_friendly_fire_spoc.test.ts`; verify zero remaining `relationshipAxes` references |
| **Step 6: D&D 3.5e `attitude_projection.ts` (Attitude + Social Insight + Death Disposition/Afterlife), `fascinated.json`, declarative `attitudeFloor` on conditions, wire `dnd35e_ruleset.ts` & `trade_social_checks.ts`** | `DnD35ConditionDefinitionSchema`, `conditions/{charmed,dominated,calmed,fascinated}.json`, `system_content_files.ts`, `dnd35e.types.ts`, `skill_constants.ts` | `opinion_calculator.ts`, `deceased_archive.system.ts`, `death.system.ts`, `trade_social_checks.ts`, `inspect_tooltip.ts`, `DebugOverlay.tsx`, `scripts/run-validator.ts` | `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_DND35E.md` |
| **Step 7: Cartridge-Gated Diegetic `inspect_tooltip.ts` & Debug Social Graph / Soul Archive Panel in `DebugOverlay.tsx`** | `opinion_calculator.ts`, `social_graph.system.ts`, `deceased_archive.system.ts` | Viewport tooltip rendering (`InspectTooltipDTO`), Developer Debug Modal (`UIMode.Debug`) | Preact SSR assertions in `tests/phase54_m204_social_graph_opinion.test.tsx` |
| **Step 8: Live-Pipeline Tests, SSOT Parity, Architecture & Milestone Docs** | All M204 modules | All 8 stages of `verify.sh` (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `run-validator`) | `docs/ssot/*.json`, `docs/SSOT_*.md`, `docs/ARCHITECTURE.md` (§9.47), `docs/MILESTONES.md` (M204 & M213 note) |

---

## 5. Step-by-Step Implementation Specification (Enhanced with Code Snippets)

### Step 1 — Constants, Component Types, GameState Archive, Campaign Rules & Ruleset Contract Foundations

#### 1.1 Create `src/constants/social.constants.ts`
Centralize every social graph, opinion calculation, 4-quadrant, grudge interoperability, memorial retention, deceased archive cap, and insight constant (zero magic literals per Rule #12):
- Axis & opinion bounds (`SOCIAL_AXIS_MIN = -100`, `SOCIAL_AXIS_MAX = 100`, `SOCIAL_OPINION_MIN = -100`, `SOCIAL_OPINION_MAX = 100`, `SOCIAL_BOND_STRENGTH_MIN = 0`, `SOCIAL_BOND_STRENGTH_MAX = 100`).
- Soft pruning caps (`MAX_TRACKED_RELATIONS_PER_ACTOR = 48`, `MAX_ARCHIVED_DECEASED_ACTORS = 128`, `SOCIAL_MEMORIAL_SIGNIFICANT_AXIS_THRESHOLD = 40`, `SOCIAL_MEMORIAL_SIGNIFICANT_MODIFIER_THRESHOLD = 25`).
- Grudge interoperability (`GRUDGE_OPINION_PENALTY = -50`, `GRUDGE_FORGIVENESS_OPINION_THRESHOLD = 25`).
- `InterpersonalQuadrant` enum (`RomanticDevotion`, `AntagonisticIntimacy`, `PlatonicKinship`, `CoerciveDominance`, `Neutral`) + named quadrant thresholds.
- `DEFAULT_AXIS_OPINION_WEIGHTS`, `DEFAULT_DOMINANCE_AXIS_KEYS`, faction/values/facets/preferences/bond default weights, 5-step default attitude thresholds (`-50 / -15 / 14 / 59`).
- Declarative tags (`BOND_ROLE_TAG_SECRET = 'secret'`, `BOND_ROLE_TAG_KIN = 'kin'`, `BOND_ROLE_TAG_MEMORIAL = 'memorial'`, `BOND_ROLE_TAG_POLARITY_POSITIVE`, `BOND_ROLE_TAG_POLARITY_NEGATIVE`, `TAG_PREFIX_ATTITUDE_FLOOR = 'attitude_floor:'`, `TAG_PREFIX_AFTERLIFE_PLANE = 'afterlife_plane:'`, `TAG_DEATH_BANISH_NATIVE_PLANE = 'death_disposition:banish_native_plane'`, `TAG_DEATH_SOUL_DESTROYED = 'death_disposition:soul_destroyed'`, `TAG_DEATH_PHYLACTERY = 'death_disposition:phylactery'`, `ARCHIVABLE_ACTOR_TAGS = ['unique', 'notable', 'resurrectable', 'afterlife_soul']`).
- Friendly-fire timed opinion modifier constants (`OPINION_MOD_FRIENDLY_FIRE_ID = 'hit_by_friendly_fire'`, value `-15`, maxStacks `3`, decayPerDay `5`, durationTurns `400`).

#### 1.2 Update `src/constants/personality.constants.ts` & `src/constants/save.constants.ts`
- `src/constants/personality.constants.ts`: Add `Affection = 'affection'` and `Attraction = 'attraction'` to `RelationshipAxisKey`.
- `src/constants/save.constants.ts`:
  ```ts
  export const CURRENT_SAVE_SCHEMA_VERSION = 2 as const;
  export const MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2 as const;
  ```

#### 1.3 Update Component, World & GameState Types
- `src/types/components/actor_components.types.ts`:
  - Remove `relationshipAxes` from `MemoryComponent`.
  - Add `ActorDeathDisposition = 'mortal_death' | 'afterlife' | 'banished_native_plane' | 'soul_destroyed' | 'phylactery_reforming'`.
  - Add `OpinionModifierEntry`, `BondSlotRecord`, `DeceasedSocialTargetRecord` (with optional `disposition?: ActorDeathDisposition` & `afterlifeDestinationId?: string`), `SocialInsightDiscoverySource`, `DiscoveredSocialInsightRecord`, `DirectedSocialEdge`, and `SocialGraphComponent`.
- `src/types/components/world_components.types.ts`:
  - Add `readonly sourceEntityId?: EntityId | undefined;` to `CorpseComponent`.
- `src/types/components.types.ts` & `src/editor/campaign_validator.ts`:
  - Register `ComponentType.SocialGraph = 'SocialGraph'` and export all new interfaces.
- `src/types/game-state.types.ts`:
  - Add `DeceasedActorArchiveRecord`:
    ```ts
    /** Normalized stripped ECS archive for a deceased/afterlife-bound actor enabling exact-ID resurrection. */
    export interface DeceasedActorArchiveRecord {
      readonly entityId: EntityId;
      readonly displayName: string;
      readonly templateId?: string | undefined;
      readonly factionId?: string | undefined;
      readonly diedAtTurn: number;
      readonly deathAreaId: string;
      readonly deathPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
      readonly killerEntityId?: EntityId | undefined;
      readonly causeOfDeath?: string | undefined;
      readonly disposition: ActorDeathDisposition;
      readonly afterlifeDestinationId?: string | undefined;
      readonly resurrectable: boolean;
      readonly corpseEntityId?: EntityId | undefined;
      readonly archivedComponents: Readonly<Record<string, Component>>;
    }
    ```
  - Add `readonly deceasedActors?: Readonly<Record<string, DeceasedActorArchiveRecord>> | undefined;` to BOTH `GameState` and `SerializedGameState`.

#### 1.4 Update `src/types/campaign/meta.ts`, `src/types/campaign/entity.ts` & `src/types/ruleset.types.ts`
- `src/types/campaign/meta.ts`: Add `SocialRulesConfigSchema` (including `axisOpinionWeights`, `bondOpinionWeights`, `dominanceAxisKeys`, `factionStandingWeight`, `grudgeOpinionPenalty`, `grudgeForgivenessThreshold`, `maxTrackedRelations`, `archiveAllDeceasedActors`) onto `RulesConfigSchema.social`.
- `src/types/campaign/entity.ts`: Remove `relationshipAxes` from `EntityTemplateSchema`.
- `src/types/ruleset.types.ts`: Add `AttitudeProjectionResult`, `SocialInsightAccessResult`, `ActorDeathDispositionResult`, and optional `RulesetContract` hooks:
  ```ts
  projectAttitudeFromOpinion?(
    state: Readonly<GameState>,
    observerId: EntityId,
    targetId: EntityId,
    opinionScore: number
  ): AttitudeProjectionResult;

  evaluateSocialInsightAccess?(
    state: Readonly<GameState>,
    observerId: EntityId,
    subjectId: EntityId
  ): SocialInsightAccessResult;

  resolveActorDeathDisposition?(
    state: Readonly<GameState>,
    victimId: EntityId,
    killerId?: EntityId,
    causeOfDeath?: string
  ): ActorDeathDispositionResult;
  ```

---

### Step 2 — World Clock Helper & Corpse Source Link (`world_clock.system.ts`, `corpse.system.ts`)

1. `src/systems/world_clock.system.ts`: Export `getTurnsPerDay(state: Readonly<GameState>): number`.
2. `src/systems/corpse.system.ts`: Stamp `sourceEntityId: victimId` on `CorpseComponent` inside `spawnCorpseForSlainEntity`.

---

### Step 3 — Tier 1 Sparse Social Graph SPOC (`src/systems/social/social_graph.system.ts`) & Deceased Actor Archive SPOC (`src/systems/deceased_archive.system.ts`)

#### 3.1 `src/systems/social/social_graph.system.ts` [NEW]
Pure, immutable, acyclic leaf SPOC:
- `createDefaultSocialGraphComponent`, `getDirectedSocialEdge`, `getDirectedSocialAxes`, `evaluateOpinionModifierValue`, `adjustDirectedSocialAxis`, `addOpinionModifier`, `removeOpinionModifier`, `addOrUpdateSocialBond`, `removeSocialBond`, `getSocialBonds`.
- `recordSocialTargetDeath(state, victimId, options)` — stamps `DeceasedSocialTargetRecord` (including `disposition` & `afterlifeDestinationId`) onto every `DirectedSocialEdge` referencing `victimId` across active, dormant area, and persistent entities.
- `clearSocialTargetMemorial(state, restoredEntityId)` — removes `targetMemorial` across every `SocialGraphComponent` edge pointing to `restoredEntityId` when an actor is resurrected!
- `hasAnySocialGraphReferenceTo(state, targetId): boolean` — lets `deceased_archive.system.ts` know in O(actors) whether any survivor holds an edge/bond to `victimId`.
- `recordDiscoveredSocialInsight`, `getDiscoveredSocialInsight`.
- `pruneSocialGraphFromComponents`, `pruneSocialGraphOnSave`, `collectSocialGraphEntityIds`.

#### 3.2 `src/systems/deceased_archive.system.ts` [NEW]
Pure, immutable, acyclic Tier 1 lifecycle SPOC (imports `social_graph.system.ts`, `ecs.ts`, `scheduler.ts`, `rulesets/registry.ts`):
- `resolveActorDeathDisposition(state, victimId, killerId?, causeOfDeath?): ActorDeathDispositionResult`
  - Delegates to `getActiveRuleset(state).resolveActorDeathDisposition?`, defaulting to `{ disposition: 'mortal_death', resurrectable: true, spawnsCorpse: true }`.
- `shouldArchiveDeceasedActor(state, victimId, dispositionResult): boolean`
  - Returns `true` if:
    - `dispositionResult.shouldArchive === true` OR `state.campaign.rules.social?.archiveAllDeceasedActors === true`
    - OR `victimId` has `Identity`, `Chronicle`, `Nemesis`, `ControllerLink`, `Player`, or `Religion`
    - OR `victimId` carries any tag in `ARCHIVABLE_ACTOR_TAGS` (`'unique'`, `'notable'`, `'resurrectable'`, `'afterlife_soul'`)
    - OR `hasAnySocialGraphReferenceTo(state, victimId)` is true!
  - Returns `false` for disposable unnamed trash mobs with no relationships/identity/notability (keeping saves lean under 5 MB!).
- `buildStrippedDeceasedSnapshot(state, victimId): Readonly<Record<string, Component>>`
  - Copies the entity's components while **omitting** transient/world-bound components: `Position`, `Death`, `Damage`, `Velocity`, `PendingActions`, `Field`, `Shop` (merchant stock was already dropped/cleaned), and **sanitizing**:
    - `Inventory`: cleared to `{ ...inv, items: [] }` (carried gear already dropped onto the floor on death, preventing dangling/duplicated item refs!).
    - `Equipment`: slots preserved with `equippedItem: null` (preserving anatomical body slots while avoiding dangling item IDs).
    - `AI`: strips `lastUtilitySnapshot`.
    - `Memory`: strips expired `thoughts`.
    - `SocialGraph`: strips expired `opinionModifiers`.
- `archiveDeceasedActor(state, victimId, dispositionResult, context): GameState`
  - Stores one normalized `DeceasedActorArchiveRecord` under `state.deceasedActors[String(victimId)]`.
- `getDeceasedActorRecord(state, entityId): DeceasedActorArchiveRecord | undefined`
- `restoreDeceasedActorToWorld(state, entityId, targetPos, options?): { readonly state: GameState; readonly restored: boolean; readonly reason?: string | undefined }`
  - Options: `{ restoredHp?: number | undefined; restoredHpRatio?: number | undefined; bypassResurrectableCheck?: boolean | undefined; removeCorpse?: boolean | undefined }`.
  - Validates the archive record exists, `entityId` is not already live, and `(record.resurrectable || options?.bypassResurrectableCheck === true)` (while `disposition === 'soul_destroyed'` always rejects unless `bypassResurrectableCheck` is explicitly true).
  - Re-hydrates `record.archivedComponents` back onto the **exact original `EntityId`** (`state.entities` + `state.components`), sets `PositionComponent` at `targetPos`, restores `Fighter.hp` cleanly (clamped `1..maxHp`), removes the record from `state.deceasedActors`, optionally removes `record.corpseEntityId` if `removeCorpse` is true, calls `clearSocialTargetMemorial(nextState, entityId)`, re-registers actor in scheduler (`addActor`), and calls `updateSpatialIndex`.
- `pruneDeceasedArchiveOnSave(state): GameState`
  - Strips any expired thoughts/modifiers inside archived records; if count exceeds `MAX_ARCHIVED_DECEASED_ACTORS` (`128`), evicts oldest records that are NOT referenced by any surviving `SocialGraph` edge and NOT tagged `'unique'`/`'notable'`/`'afterlife_soul'`.
- `collectDeceasedArchiveEntityIds(deceasedActors, pushRef): void`
  - Feeds `entityId`, `killerEntityId`, `corpseEntityId`, and any nested `SocialGraph` IDs inside `archivedComponents` into `computeSafeNextEntityId`.

---

### Step 4 — Tier 1 Derived Opinion, 4-Quadrant Matrix & Grudge Interoperability SPOC (`src/systems/social/opinion_calculator.ts` [NEW])

- `collectActorSocialTags`, `resolveInterpersonalQuadrant`, `formatDiegeticImpression`, `hasPersonalGrudge`, `clearPersonalGrudge`, `computeDirectedOpinion`, `projectDefaultConsoleAttitude`, `applyGrudgeAttitudeStep`, `resolveEffectiveActorAttitude`, `reconcileGrudgeIfForgiven`, `evaluateActorSocialInsight`.
- Exact two-way Grudge ↔ Attitude behavior:
  - Holding a grudge adds `GRUDGE_OPINION_PENALTY = -50` to `computeDirectedOpinion.total` (while preserving `ungrudgedTotal`) and steps effective base attitude downward toward `Hostile` (`Helpful/Friendly → Indifferent`, `Indifferent/Unfriendly → Hostile`).
  - Temporary magic floors (`Charm Person`, `Dominate`, `Fascinate`, `Calm Emotions`) lift effective attitude purely at read time without clearing the grudge.
  - Permanent positive changes (`reconcileGrudgeIfForgiven`) evaluate `ungrudgedTotal >= GRUDGE_FORGIVENESS_OPINION_THRESHOLD` (`+25`, zero magic floors) to remove the personal grudge from `MemoryComponent.grudges`, lift forced-hostile `AttitudeComponent`, and restore non-hostile standing in `utils/faction.ts`.

---

### Step 5 — Evict & Migrate All 8 Legacy Sites + Death Archive/Memorial Hook + Strict Save Schema v2

1. Migrate `src/utils/trade.ts`, `src/systems/trigger/social.ts`, `src/systems/trigger/social_consequences.ts`, `src/systems/social.system.ts`, `src/systems/reputation.system.ts`, `src/systems/ai.system.ts`.
2. **`src/systems/death.system.ts`:**
   - After `!cheatResult.shouldCheatDeath`, call `const deathDisposition = resolveActorDeathDisposition(nextState, entityId, resolvedKillerId, deathComp.causeOfDeath)`.
   - Emit `deathDisposition.deathMessage` if provided.
   - Respect `deathDisposition.spawnsCorpse` when calling `spawnCorpseForSlainEntity` (capturing `corpseEntityId`).
   - Before `cleanupDeadEntityOrphans` and `removeEntity(nextState, entityId)`:
     - Call `recordSocialTargetDeath(nextState, entityId, { killerId: resolvedKillerId, causeOfDeath: deathComp.causeOfDeath, disposition: deathDisposition.disposition, afterlifeDestinationId: deathDisposition.afterlifeDestinationId })`.
     - If `shouldArchiveDeceasedActor(nextState, entityId, deathDisposition)`, call `archiveDeceasedActor(nextState, entityId, deathDisposition, { deathAreaId: nextState.currentAreaId, deathPos: pos, killerEntityId: resolvedKillerId, causeOfDeath: deathComp.causeOfDeath, corpseEntityId })`.
3. **`src/core/save.ts`:**
   - Add `IncompatibleSaveVersionError` & `validateSaveSchemaVersion` rejecting `< 2` or `> 2`, removing legacy v0→v1 migration shims.
   - Serialize & deserialize `deceasedActors` cleanly.
   - Wire `pruneSocialGraphOnSave` + `pruneDeceasedArchiveOnSave` in `pruneOrphanEntities` / `serializeGameState`, and `collectSocialGraphEntityIds` + `collectDeceasedArchiveEntityIds` in `computeSafeNextEntityId`.
   - Catch `IncompatibleSaveVersionError` cleanly in `loadGame`.
4. **Campaign & Mirror Cleanup:** Remove all-zero `"relationshipAxes"` blocks on `"merchant"` in `default`, `dnd35e-crypt`, `megacampaign`, and `ai-prompt-kit/default-campaign/entities.json`.

---

### Step 6 — Tier 2 D&D 3.5e Attitude Projection, Social Insight Access & Death Disposition / Afterlife

1. Add `attitudeFloor` & `attitudeAppliesToSourceOnly` to `DnD35ConditionDefinitionSchema`, author them on `charmed.json` (`friendly`), `dominated.json` (`helpful`), `calmed.json` (`indifferent`, universal), create `fascinated.json` (`indifferent`), and register `'fascinated'` in `system_content_files.ts` and `dnd35e.types.ts`.
2. Add Sense Motive / Knowledge DC constants to `src/rulesets/dnd35e/skills/skill_constants.ts`.
3. Create `src/rulesets/dnd35e/skills/attitude_projection.ts` exporting:
   - `projectDnD35eAttitudeFromOpinion`
   - `evaluateDnD35eSocialInsightAccess`
   - `resolveDnD35eActorDeathDisposition`:
     - Purely declarative via tags, `ReligionComponent.deityId`, and `DnD35EntityData` (`creatureType`, `subtypes`, `alignment`):
       - `'summoned'` or `'death_disposition:banish_native_plane'` → `'banished_native_plane'` (`resurrectable: false, spawnsCorpse: false, shouldArchive: false`).
       - `'death_disposition:soul_destroyed'` → `'soul_destroyed'` (`resurrectable: false, spawnsCorpse: false, shouldArchive: true`).
       - `'death_disposition:phylactery'` → `'phylactery_reforming'` (`resurrectable: false, spawnsCorpse: true, shouldArchive: true`).
       - `construct` / `undead` (without `'resurrectable'` tag) → `'mortal_death'` (`resurrectable: false, spawnsCorpse: true`).
       - Non-native `outsider` → `'afterlife'` (`afterlifeDestinationId: 'outer_plane:native'`, `resurrectable: false`, `spawnsCorpse: true` — requiring *True Resurrection*/*Wish* `bypassResurrectableCheck`).
       - Standard mortal creatures → `'afterlife'` (`afterlifeDestinationId` derived from explicit `'afterlife_plane:<id>'` tag, `deity:<deityId>`, or alignment-mapped Outer Plane, `resurrectable: true`, `spawnsCorpse: true`).
4. Wire all 3 hooks in `src/rulesets/dnd35e/dnd35e_ruleset.ts` and switch `evaluateDnD35eTradePriceModifier` (`trade_social_checks.ts`) to `resolveEffectiveActorAttitude`.

---

### Step 7 — Cartridge-Gated Diegetic Inspect Tooltip & Developer Debug Social Graph / Soul Archive Overlay

1. **`src/rendering/inspect_tooltip.ts`:** Remove raw numeric `relationshipAxes`; render Cartridge-gated diegetic `Disposition`, optional `Impression`, direct `Bonds`, optional `Key Motives` (labels only, zero numbers), and visible/discovered third-party ties (`Kin / Ties`, marking deceased ties as `(Deceased)`).
2. **`src/rendering/ui/modals/DebugOverlay.tsx`:** Expand cursor actor inspection with the **Social Graph & Opinion Inspector** (bypassing insight gating: effective vs base Attitude, active magic floor badge, grudge status, itemized opinion breakdown, raw axes, active decaying modifiers, `[SECRET]` bonds, deceased memorials) PLUS a compact **Deceased / Afterlife Soul Archive** summary showing archived entity count, names, dispositions, afterlife planes, and `resurrectable` status.

---

### Step 8 — Authentic Live-Pipeline Tests (`Rule #22`), SSOT Registries & Documentation

1. Create `tests/phase54_m204_social_graph_opinion.test.tsx` testing:
   - Sparse pairwise asymmetry, linear daily modifier decay/stacking, 4 quadrants + custom `rules.social` axes, derived opinion breakdown.
   - Two-way Grudge ↔ Attitude interoperability (temporary *Charm Person* vs permanent `reconcileGrudgeIfForgiven`).
   - Death disposition (`resolveDnD35eActorDeathDisposition`: mortal afterlife plane vs summoned banishment vs soul_destroyed), `GameState.deceasedActors` archival, `CorpseComponent.sourceEntityId` linking, save/load v2 preservation & `computeSafeNextEntityId` non-recycling, AND full **`restoreDeceasedActorToWorld`** round-trip verifying exact original `EntityId`, intact D&D 3.5e class/stats/memory/social graph, automatic `targetMemorial` clearing on surviving relatives, and `IncompatibleSaveVersionError` on v0/v1/v999 payloads.
   - Cartridge-gated `buildInspectTooltip` (Sense Motive / Knowledge Take-10 + `'secret'` bond hiding + `recordDiscoveredSocialInsight`) vs `DebugOverlay` Preact SSR.
2. Update `tests/phase53_m201_registries_psychology_spoc.test.ts` and `tests/phase53_m203_friendly_fire_spoc.test.ts`.
3. Update `docs/ssot/ssot_console.json` (add `social.constants.ts`, `social_graph.system.ts`, `opinion_calculator.ts`, `deceased_archive.system.ts`) & `docs/ssot/ssot_dnd35e.json` (add `attitude_projection.ts`), run `bun scripts/map-codebase.ts`, update `docs/ARCHITECTURE.md` (§9.47) & `docs/MILESTONES.md`, and run all 8 stages of `bash verify.sh`.

---

**Awaiting explicit User approval before editing any codebase files (`AGENTS.md` Rule #5).**
