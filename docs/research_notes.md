# Milestone 204 Research Notes — Sparse Pairwise `SocialGraphComponent`, `OpinionModifier` Ledger & 4-Quadrant Interpersonal Matrix (Rev. 2 — Locked User Directives)

**Phase:** Phase 54 — Post-M200 Five Pillars (Pillar 1A: Social Graph, Interpersonal Matrix & Diegetic Attitude)
**Date:** 2026-12-01
**Status:** Revised with all 4 User Architectural Directives locked in (awaiting confirmation to advance to Step 4 `implementation_plan.md`)
**Governing Design Specs:**
- `docs/MILESTONES.md` (Milestone 204, lines 2747–2752)
- `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§K.1`, `§K.3`, `§N.1`–`§N.3`, `§R.3 #1/#4`, `§S.1 #2/#3/#11`, `§S.2 #1`)
- `docs/ARCHITECTURE.md` (§9.44–§9.46)
- `docs/SSOT_CONSOLE.md` & `docs/SSOT_DND35E.md`

---

## 1. Reiterated Rules & Architectural Standards (`AGENTS.md`)

1. **Three-Tier Placement Heuristic (Rule #16):**
   - **Tier 1 (Console Engine):** `SocialGraphComponent`, `DirectedSocialEdge`, `OpinionModifierEntry`, `BondSlotRecord`, `DeceasedSocialTargetRecord`, `DiscoveredSocialInsightRecord`, `InterpersonalQuadrant`, sparse edge CRUD/pruning/memorial SPOC (`src/systems/social/social_graph.system.ts`), derived opinion, grudge interoperability & 4-quadrant calculator (`src/systems/social/opinion_calculator.ts`), strict save-version guard (`IncompatibleSaveVersionError`, `CURRENT_SAVE_SCHEMA_VERSION = 2`, `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2`), `rules.social` configuration schema, diegetic tooltip projection gated by `RulesetContract.evaluateSocialInsightAccess`, and `DebugOverlay` pairwise inspector.
   - **Tier 2 (D&D 3.5e Cartridge):**
     - `RulesetContract.projectAttitudeFromOpinion` projecting Console opinion (`-100..100`) onto the D&D 3.5e 5-step Attitude ladder (`hostile | unfriendly | indifferent | friendly | helpful`) with grudge interoperability and non-destructive Charm/Fascinate/Dominated/Calmed status-layer floors (`src/rulesets/dnd35e/skills/attitude_projection.ts`).
     - `RulesetContract.evaluateSocialInsightAccess` gating diegetic social impressions, motives, and third-party bonds via passive Take-10 D&D 3.5e skills (`sense_motive`, `knowledge_local`, `knowledge_nobility`, `knowledge_history`) + persisted dialogue/rumor investigation discoveries.
   - **Tier 3 (Declarative Data):** Declarative `attitudeFloor` / `attitudeAppliesToSourceOnly` fields on D&D 3.5e condition JSONs (`charmed.json`, `dominated.json`, `calmed.json`, `fascinated.json`) and optional campaign `rules.social` weights in `rules.json`.
2. **Strict TypeScript & Purity (Rules #10–#14):** Zero `any`, zero magic literals (all bounds, thresholds, DCs, weights, and caps in `src/constants/social.constants.ts` / `src/constants/personality.constants.ts` / `src/rulesets/dnd35e/skills/skill_constants.ts`), `exactOptionalPropertyTypes: true` compliance, explicit return types, exhaustive `switch` with `assertNever`, flat early returns, immutable state updates.
3. **Orthogonality (`§R.3 #1 & #4`):** Keep `NeedsComponent` (unary homeostasis), `MemoryComponent` (unary mood/facets/values/thoughts), `PreferencesComponent` (intrinsic tastes/taboos/attractions), and `SocialGraphComponent` (sparse directed pairwise edges + discovered social insights) strictly separated. Never duplicate preference data onto edges.
4. **Zero Content-ID Branching (Rule #21):**
   - Console opinion & quadrant logic must never branch on specific campaign faction/bond/axis IDs; weights and custom axes (e.g. `obedience`, `corruption`) are driven by `campaign.rules.social` + named canonical constants.
   - D&D 3.5e `projectAttitudeFromOpinion` must never branch on `spellId === 'charm_person'` or `conditionId === 'charmed'` — it reads declarative `attitudeFloor` metadata from `DnD35ConditionDefinition` and/or semantic `attitude_floor:<tier>` tags on `ActiveStatusEffect.grantedTags`.
   - Secret bonds are identified by declarative role tag `'secret'` (never hardcoded bond kind names).
5. **Single-Point-of-Contact & Old-Brain Eviction (Rule #23):** Completely evict `MemoryComponent.relationshipAxes` (zero dual-write shims, zero legacy fallback) and route all 8 former call sites through `getDirectedSocialAxes` / `adjustDirectedSocialAxis`, and route attitude checks through `resolveEffectiveActorAttitude`.
6. **Authentic Live-Pipeline Testing (Rule #22):** Integration tests spawn actors through `spawnEntity` / `applyCharacterCreationToPlayer`, exercise live triggers, friendly-fire reactions, death memorial recording, grudge formation & permanent forgiveness vs temporary *Charm Person*, trade calculations, Sense Motive / Knowledge insight gating, `serializeGameState` / `deserializeGameState` round-trips & `IncompatibleSaveVersionError` rejection, plus Preact SSR verification of `DebugOverlay` and `buildInspectTooltip`.

---

## 2. Locked User Architectural Directives (Round 1 Feedback)

| # | Topic | Locked User Decision |
|---|---|---|
| **1** | **Dead-Entity Records in the Relationship Web** | Prune heavy dead ECS entities from active world/save as usual, **but keep a lean memorial record (`DeceasedSocialTargetRecord`) on preserved `DirectedSocialEdge`s** (capturing `displayName`, `templateId`, `factionId`, `diedAtTurn`, `killerEntityId`, `causeOfDeath`) whenever the edge carries bonds (`kin`, `spouse`, `parent`, `child`, `friend`, `rival`, etc.) or significant history/vengeance motivation. Prune only unbonded, insignificant/decayed edges to unreachable entities. Scan `SocialGraph` IDs in `computeSafeNextEntityId` so dead kin IDs are never recycled onto new spawns. |
| **2** | **No Backwards Compatibility + Strict Breaking Save Schema Version** | **Evict `MemoryComponent.relationshipAxes` completely** (zero legacy mirror or fallback). Bump `CURRENT_SAVE_SCHEMA_VERSION = 2` and add `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2` in `src/constants/save.constants.ts`. Reject incompatible saves cleanly via `IncompatibleSaveVersionError` in `deserializeGameState` / `loadGame` rather than trying to load or migrate incompatible schemas. Clean up the 3 all-zero placeholder `"relationshipAxes"` blocks in `default`, `dnd35e-crypt`, `megacampaign` (and `ai-prompt-kit` mirror) and update M201/M203 tests accordingly. |
| **3** | **Grudge ↔ Attitude/Disposition Two-Way Interoperability** | Grudges and Attitude interoperate cleanly instead of being an unbreakable override:<br>• Acquiring a **personal grudge** shifts effective attitude **toward Hostile** (stepping `Helpful/Friendly` down toward `Indifferent/Unfriendly`, and `Indifferent/Unfriendly` down to `Hostile`, plus immediate combat hostility on unprovoked assault/betrayal) and contributes an explainable grudge penalty in `computeDirectedOpinion`.<br>• **Permanently** raising opinion/attitude back past neutral into `Friendly`/`Helpful` (via real social actions, gifts, reparations, quests, or non-temporary Diplomacy — **never** via temporary magic overrides like *Charm Person* / *Dominate* / *Fascinate* / *Calm Emotions*) calls **`reconcileGrudgeIfForgiven`**, suppressing and removing the personal grudge (which automatically clears grudge hostility in `utils/faction.ts` too!).<br>• Temporary magic applies a pure read-time non-destructive `attitudeFloor` that never clears the underlying grudge. |
| **4** | **Cartridge-Conditional Social Knowledge & Investigation** | Gate social tooltip visibility through a new Cartridge contract **`RulesetContract.evaluateSocialInsightAccess(state, observerId, subjectId)`** paired with a persisted **`discoveredSocialInsights`** ledger on `SocialGraphComponent` (ready for M205 procedural dialogue investigation & M206 secrets/rumors):<br>• **D&D 3.5e Cartridge:** Uses passive Take-10 **Sense Motive** (`sense_motive`: DC 15 reveals quadrant impression, DC 20 PHB "Hunch" reveals diegetic key motives/modifiers) for reading how an NPC feels about you; uses passive Take-10 best relevant **Knowledge** (`knowledge_local`, `knowledge_nobility`, `knowledge_history`: DC 15) OR explicit dialogue/rumor discoveries for knowing public third-party bonds/kinship; bonds tagged `'secret'` are never revealed by passive hover alone (requiring explicit dialogue investigation / secret discovery).<br>• **Debug Mode (`DebugOverlay.tsx` / `UIMode.Debug`):** Always bypasses insight gating to display raw numerical axes, timed modifiers, compatibility/preference math, and all pairwise edges (including secret bonds and deceased memorials). |

---

## 3. Milestone 204 Task-to-Architecture Mapping

| M204 Task | Primary Targets | Governing Specs & Rules |
|---|---|---|
| **Task 1: Sparse Pairwise `SocialGraphComponent`, Memorial Web, Eviction of `Memory.relationshipAxes` & Strict Save Version v2** | `src/types/components/actor_components.types.ts`, `src/types/components.types.ts`, `src/constants/social.constants.ts`, `src/constants/personality.constants.ts`, `src/constants/save.constants.ts`, `src/systems/social/social_graph.system.ts`, `src/systems/death.system.ts`, `src/core/save.ts`, `src/editor/campaign_validator.ts`, `src/types/campaign/entity.ts`, 3 campaign `entities.json` + `ai-prompt-kit` mirror, plus all 8 former `relationshipAxes` call sites | `§K.1`, `§N.3 #1`, `§R.3 #1`, Locked Decisions #1 & #2, Rules #16, #18, #23 |
| **Task 2: Derived Opinion Score, Grudge Interoperability & 4-Quadrant Axis Model** | `src/systems/social/opinion_calculator.ts`, `src/types/campaign/meta.ts` (`SocialRulesConfigSchema` on `rules.social`), `src/systems/world_clock.system.ts` (`getTurnsPerDay`), `src/utils/faction.ts` | `§K.1`, `§R.3 #4`, `§S.1 #2–#3`, `§S.2 #1`, Locked Decision #3, Rules #12, #21, #23 |
| **Task 3: D&D 3.5e Attitude Projection & Social Insight Access Hooks** | `src/types/ruleset.types.ts` (`projectAttitudeFromOpinion`, `evaluateSocialInsightAccess`, `SocialInsightAccessResult`), `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`, `src/rulesets/dnd35e/types/system/effect_system.types.ts`, `public/data/rulesets/dnd35e/conditions/{charmed,dominated,calmed,fascinated}.json`, `src/rulesets/dnd35e/system_content_files.ts`, `src/rulesets/dnd35e/types/dnd35e.types.ts`, `src/rulesets/dnd35e/skills/trade_social_checks.ts` | `§K.3`, `§R.3 #7`, Locked Decisions #3 & #4, Rules #16, #17, #21, #23 |
| **Task 4: Cartridge-Gated Diegetic Inspection & Debug Graph Overlay** | `src/rendering/inspect_tooltip.ts`, `src/rendering/ui/modals/DebugOverlay.tsx`, `tests/phase54_m204_social_graph_opinion.test.tsx`, `tests/phase53_m201_registries_psychology_spoc.test.ts`, `tests/phase53_m203_friendly_fire_spoc.test.ts` | `§S.1 #11`, Locked Decisions #2 & #4, Rules #22, #23 |

---

## 4. Existing Primitives & Fragmentation Audit (`AGENTS.md` Rule #23)

| Operation / Concern | Current Implementation(s) Found in Codebase | Fragmentation / Gap Identified | M204 SPOC Action (Old-Brain Eviction) |
|---|---|---|---|
| **1. Reading directed relationship axes** | Scattered across 6 files:<br>• `src/utils/trade.ts:251–267`<br>• `src/systems/trigger/social.ts:222–241`<br>• `src/systems/social.system.ts:72–79`<br>• `src/systems/social.system.ts:151–165` (`getWillingnessToShare`)<br>• `src/systems/ai.system.ts:215–243` (`BondPresent`)<br>• `src/rendering/inspect_tooltip.ts:182–194` | All 6 read player-only `MemoryComponent.relationshipAxes`; NPC-to-NPC edges cannot exist; `affection` & `attraction` missing from `RelationshipAxisKey`; `ai.system.ts` ignores non-player bonds. | **Evict `MemoryComponent.relationshipAxes` completely.** Route all 6 sites through **`getDirectedSocialAxes(state, observerId, targetId)`** / **`getDirectedSocialEdge(state, observerId, targetId)`** in `src/systems/social/social_graph.system.ts` (update `getWillingnessToShare(state, npcId, targetId)` cleanly). |
| **2. Writing directed relationship axes** | Scattered across 2 files:<br>• `src/systems/trigger/social_consequences.ts:184–217` (`modify_relationship_axis`)<br>• `src/systems/reputation.system.ts:368–416` (`recordFriendlyFireMemory`) | Both clamp inline (`-100..100`) and overwrite `MemoryComponent.relationshipAxes`; friendly fire records no pairwise edge or timed `OpinionModifierEntry`. | Route both through **`adjustDirectedSocialAxis(state, observerId, targetId, axis, delta)`** and **`addOpinionModifier(state, observerId, targetId, input)`** in `social_graph.system.ts` (friendly fire adds timed `hit_by_friendly_fire` `OpinionModifierEntry` + calls `reconcileGrudgeIfForgiven` on positive shifts). |
| **3. Bond slot & death memorial tracking** | None (only `ControllerLinkComponent` for summons/companions and `MemoryComponent.grudges`). | No typed bonds (`friend`, `rival`, `partner`, `spouse`, `parent`, `child`, `oath_kin`), no secret-bond tagging, and dead targets lose all relationship/killer context on entity removal. | Create **`addOrUpdateSocialBond` / `removeSocialBond` / `recordSocialTargetDeath`** in `social_graph.system.ts`; call `recordSocialTargetDeath` from `death.system.ts` before `removeEntity`; let `ai.system.ts` `BondPresent` check both `ControllerLink` and `SocialGraph` bonds. |
| **4. Grudge formation & reconciliation** | `src/utils/faction.ts:146–156, 207–238` (`getFactionRelation`, `provokeActorHostility`) and `src/systems/reputation.system.ts:345` (`appendGrudgeToEntity`). | Grudges are a permanent binary override (`return 'hostile'`) that never interact with opinion/attitude and can never be forgiven even after massive permanent goodwill. | Add **`hasPersonalGrudge(state, observerId, targetId)`**, **`clearPersonalGrudge(state, observerId, targetId)`**, and **`reconcileGrudgeIfForgiven(state, observerId, targetId)`** in `opinion_calculator.ts` / `social_graph.system.ts`: grudges apply a downward attitude step & `-50` opinion penalty, and permanent (non-magical) improvement past neutral into `Friendly/Helpful` clears the grudge. |
| **5. Actor semantic tag collection** | Duplicated inline in `src/core/ecs/ecs_spawner.ts:435–445`. | `computeDirectedOpinion` needs live semantic tags (`tags`, `traits`, `faction:<id>`, `job:<id>`, `hobby:<id>`, `occupation:<id>`, `type:<creatureType>`, `deity:<id>`) to score against `PreferencesComponent`. | Create reusable SPOC **`collectActorSocialTags(state, entityId)`** in `src/systems/social/opinion_calculator.ts`. |
| **6. Save schema versioning & pruning** | `src/constants/save.constants.ts` (`CURRENT_SAVE_SCHEMA_VERSION = 1`), `src/core/save.ts` (`migrateSerializedGameState`, `pruneOrphanEntities`, `pruneExpiredThoughtsFromState`, `computeSafeNextEntityId`). | Currently silently migrates v0→v1 and does not prune `SocialGraphComponent` or reject incompatible schema versions. | Bump `CURRENT_SAVE_SCHEMA_VERSION = 2`, add `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2` + **`IncompatibleSaveVersionError`** in `save.ts` (rejecting `< MIN_SUPPORTED` or `> CURRENT` saves cleanly); prune expired modifiers & unbonded insignificant dead edges while preserving bonded/memorialized kin edges; scan `SocialGraph` IDs in `computeSafeNextEntityId`. |
| **7. Effective D&D 3.5e Attitude & Insight Access** | `trade_social_checks.ts`, `social_combat_skill_verbs.ts`, `trigger/social.ts` read raw `AttitudeComponent?.attitude`; `inspect_tooltip.ts:182–194` prints raw numeric axes; `DebugOverlay.tsx` only shows AI & Schedule. | No opinion-to-attitude projection, no non-destructive Charm/Fascinate/Dominate/Calmed floor layer, no Cartridge skill/investigation gating on social insights, and raw numbers leaked to normal tooltips. | Add `RulesetContract.projectAttitudeFromOpinion` + `RulesetContract.evaluateSocialInsightAccess` + Console SPOC **`resolveEffectiveActorAttitude`** & **`recordDiscoveredSocialInsight`**; gate `inspect_tooltip.ts` through `evaluateSocialInsightAccess` (diegetic only); add full raw Social Graph & Opinion Breakdown Inspector to `DebugOverlay.tsx`. |

---

## 5. Detailed Subsystem Architecture

### 5.1 `SocialGraphComponent` & Memorial Web (`src/types/components/actor_components.types.ts`, `src/systems/social/social_graph.system.ts`)
- `ComponentType.SocialGraph = 'SocialGraph'` registered in `components.types.ts` and `campaign_validator.ts`.
- `OpinionModifierEntry`: `{ modifierId, label, value, appliedTurn, expiresAtTurn?, decayPerDay?, stackCount, maxStacks, sourceTags? }` — linear daily decay toward `0` via `getTurnsPerDay(state)` from `world_clock.system.ts`; never flips sign; expired once `currentTurn >= expiresAtTurn` or decayed to `0`.
- `BondSlotRecord`: `{ bondKind, strength (0..100), establishedTurn, roleTags? }` (e.g., `roleTags: ['kin', 'memorial']`, `['secret']`, `['bond_polarity:positive']` — 100% open & declarative per `Rule #21`).
- `DeceasedSocialTargetRecord`: `{ displayName, templateId?, factionId?, diedAtTurn, killerEntityId?, causeOfDeath? }` — stamped onto every `DirectedSocialEdge` pointing to `victimId` inside `death.system.ts` via `recordSocialTargetDeath(state, victimId, killerId, causeOfDeath)` before `removeEntity` deletes the corpse/actor's heavy ECS components.
- `DiscoveredSocialInsightRecord`: `{ subjectEntityId, knownImpression: boolean, knownMotives: boolean, discoveredThirdPartyTargetIds: ReadonlyArray<EntityId>, discoveredAtTurn: number, source: 'skill_check' | 'dialogue' | 'rumor' }` — persisted on the observer's `SocialGraphComponent.discoveredInsights` (ready for M205 procedural dialogue `Ask About` / `Gather Information` and M206 Secrets/Hooks).
- `DirectedSocialEdge`: `{ targetEntityId, axes: Readonly<Record<string, number>>, opinionModifiers, bonds, lastInteractionTurn, interactionCounts?, targetMemorial? }`.
- `SocialGraphComponent`:
  ```ts
  export interface SocialGraphComponent {
    readonly type: ComponentType.SocialGraph;
    readonly edges: Readonly<Record<string, DirectedSocialEdge>>;
    readonly discoveredInsights?: Readonly<Record<string, DiscoveredSocialInsightRecord>> | undefined;
  }
  ```
- **Save Pruning (`pruneSocialGraphOnSave`):**
  - `SocialGraphComponent` edges are **weak references** in `pruneOrphanEntities` (never keep dead ECS components alive).
  - Keeps any dead/unreachable edge that has `bonds.length > 0` OR (`targetMemorial !== undefined` AND significant attachment/killer motivation: `killerEntityId !== undefined` or max `|axis| >= 40` or `|activeModifierSum| >= 25`).
  - Drops unbonded insignificant edges to unreachable/dead actors and empty neutral edges (`all axes === 0 && modifiers.length === 0 && bonds.length === 0 && !targetMemorial`).
  - Enforces `MAX_TRACKED_RELATIONS_PER_ACTOR = 48` (never evicting bonded/memorial kin edges ahead of casual acquaintances).
  - `computeSafeNextEntityId` scans surviving `SocialGraphComponent.edges` (`targetEntityId` and `targetMemorial?.killerEntityId`) so preserved dead kin `EntityId`s can never collide with newly spawned entities after save/load!

### 5.2 Strict Breaking Save Schema Guard (`src/constants/save.constants.ts`, `src/core/save.ts`)
- `CURRENT_SAVE_SCHEMA_VERSION = 2 as const`
- `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2 as const`
- `export class IncompatibleSaveVersionError extends Error` (carrying `foundVersion`, `minSupportedVersion`, `currentVersion`).
- `validateSaveSchemaVersion(raw)` called at the top of `deserializeGameState` (and `loadGame` catches it cleanly with a clear console warning/error, refusing to load incompatible older/newer saves).
- Remove obsolete v0→v1 legacy migration shims from `save.ts` (keep `migrateSerializedGameState` as a clean version-validated entry point that rejects `< MIN_SUPPORTED_SAVE_SCHEMA_VERSION` and returns validated v2 payloads cleanly).

### 5.3 Derived Opinion Score, 4-Quadrant Matrix & Grudge Interoperability (`src/systems/social/opinion_calculator.ts`)
- **Canonical Axes (`RelationshipAxisKey`):** `Loyalty`, `Fear`, `Respect`, `Debt`, `Resentment`, `Affection`, `Attraction` (plus open campaign axes like `obedience` / `corruption`, all clamped `-100..100`).
- **4-Quadrant Classifier (`InterpersonalQuadrant`):**
  - `RomanticDevotion`: `affection >= 50 && attraction >= 50 && resentment < 50`
  - `AntagonisticIntimacy`: `attraction >= 50 && (affection <= -30 || resentment >= 50 || hasBond('rival'))`
  - `PlatonicKinship`: `affection >= 60 && attraction <= 15`
  - `CoerciveDominance`: `(fear >= 50 || (axes['obedience'] ?? 0) >= 50) && affection <= 15`
  - `Neutral`: fallback (diegetic label derived from opinion band).
- **`computeDirectedOpinion(state, observerId, targetId)` Breakdown:**
  1. Faction Standing Baseline (`getEffectiveStandingBetween` × configurable weight + matrix hostile/friendly baseline).
  2. Directed Axes weighted sum (`rules.social.axisOpinionWeights` overrides + named defaults).
  3. Active decayed `OpinionModifierEntry` items (each listed individually in `breakdown[]`).
  4. `MemoryComponent.values` & `facets` compatibility.
  5. `PreferencesComponent` tag affinities, `tabooTags`, and `attractionTags` against `collectActorSocialTags(state, targetId)`.
  6. Active `BondSlotRecord` contributions (via `rules.social.bondOpinionWeights` or declarative `bond_polarity:positive|negative` `roleTags`).
  7. Active Personal Grudge penalty (`GRUDGE_OPINION_PENALTY = -50`, itemized in `breakdown[]` alongside an `ungrudgedTotal` field used for permanent reconciliation checks!).
- **Grudge ↔ Attitude Interoperability:**
  - `computeAttitudeFromOpinionWithGrudge`:
    - When `observer` holds a personal grudge against `target`, effective attitude steps downward toward Hostile (via the `-50` grudge penalty + 1-step downward clamp so `Helpful/Friendly` drops to at most `Indifferent`, and `Indifferent/Unfriendly` drops to `Hostile`).
    - **`reconcileGrudgeIfForgiven(state, observerId, targetId)`** (invoked automatically after permanent positive axis / non-temporary opinion-modifier / bond updates — NEVER by temporary status effects): evaluates `computeDirectedOpinion`'s `ungrudgedTotal` (pure permanent standing without magic floors). If permanent projected attitude reaches `Friendly` or higher (`ungrudgedTotal >= GRUDGE_FORGIVENESS_OPINION_THRESHOLD`, default `+25`), removes `targetId` from `observer`'s `MemoryComponent.grudges`, appends a diegetic forgiveness thought/note, and restores non-hostile standing in `getFactionRelation`!

### 5.4 D&D 3.5e Attitude Projection & Cartridge-Gated Social Insight (`src/rulesets/dnd35e/skills/attitude_projection.ts`)
- **`projectDnD35eAttitudeFromOpinion(state, observerId, targetId, opinionScore)`:**
  - Base 5-step ladder (`<= -50`: `hostile`, `-49..-15`: `unfriendly`, `-14..14`: `indifferent`, `15..59`: `friendly`, `>= 60`: `helpful`).
  - Scans `StatusEffectsComponent.activeEffects` on `observerId` for declarative `attitudeFloor` (from `DnD35ConditionDefinition.attitudeFloor` via `linkedConditionId`/`effectId` OR semantic tag `attitude_floor:<tier>` in `grantedTags`).
  - When `attitudeAppliesToSourceOnly` is true (default for Charm/Dominate/Fascinate), applies only when `eff.sourceEntityId === targetId` (or unset).
  - Non-destructively lifts attitude to `max(baseTier, floorTier)` — never mutates `SocialGraphComponent`, `AttitudeComponent`, or `MemoryComponent.grudges`!
  - Declarative Tier 3 JSON updates: `charmed.json` (`attitudeFloor: 'friendly'`), `dominated.json` (`attitudeFloor: 'helpful'`), `calmed.json` (`attitudeFloor: 'indifferent', attitudeAppliesToSourceOnly: false`), and new `fascinated.json` (`attitudeFloor: 'indifferent'`, registered in `system_content_files.ts` and `dnd35e.types.ts`).
- **`evaluateDnD35eSocialInsightAccess(state, observerId, subjectId)`:**
  - Reads persisted `discoveredInsights[String(subjectId)]` on `observerId`'s `SocialGraphComponent` (populated by explicit dialogue investigation / rumors / future M205 actions via `recordDiscoveredSocialInsight`).
  - Computes passive Take-10 D&D 3.5e skill totals via existing `evaluateActorSkillCheck(..., 'take10')` SPOC:
    - **`sense_motive`:** Always shows overt `Disposition` + direct bonds with `observerId`; Take-10 `>= 15` (or `knownImpression`) reveals `QuadrantImpression`; Take-10 `>= 20` (PHB p. 81 "Hunch") or `knownMotives` reveals diegetic key motives/modifiers (labels only, never raw numbers).
    - **Best of `knowledge_local`, `knowledge_nobility`, `knowledge_history`:** Take-10 `>= 15` reveals public (`!roleTags.includes('secret')`) third-party bonds/kinship on `subjectId` (plus any explicitly discovered third-party target IDs in `discoveredInsights`, which is the ONLY non-debug way to reveal `'secret'` bonds!).
- **Inspect Tooltip & Debug Overlay (`src/rendering/inspect_tooltip.ts`, `src/rendering/ui/modals/DebugOverlay.tsx`):**
  - `inspect_tooltip.ts`: Queries `evaluateSocialInsightAccess` (with Console default when Cartridge omits the hook). Renders strictly diegetic labels (`Disposition`, optional `Impression`, optional `Key Motives`, visible `Bonds`, and discovered/public third-party ties like `Kin / Bonds`). Zero raw numbers in normal gameplay!
  - `DebugOverlay.tsx`: Adds a **Social Graph & Opinion Inspector** section for actors under cursor (or selected), bypassing insight gating to show: effective projected Attitude (with active magic floor badge if Charmed/Dominated/Fascinated/Calmed), active grudge flag, full pairwise edges table (including secret bonds and deceased `targetMemorial` records with killer/turn), raw axis values, quadrant, active `OpinionModifierEntry` rows (value, stacks, daily decay, expiry), and full `computeDirectedOpinion` breakdown!

---

## 6. Cascading Effects Matrix (`AGENTS.md` Rule #15)

| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Renderers / Serializers / Validators) | Lateral (Mirrors / Sibling Registries / Docs / Tests) |
|---|---|---|---|
| **Add `ComponentType.SocialGraph` & evict `MemoryComponent.relationshipAxes`** | `social_graph.system.ts`, `reputation.system.ts`, `trigger/social_consequences.ts`, `death.system.ts` | `utils/trade.ts`, `trigger/social.ts`, `social.system.ts`, `ai.system.ts`, `inspect_tooltip.ts`, `DebugOverlay.tsx`, `save.ts`, `campaign_validator.ts`, `EntityTemplateSchema` | Remove 3 zero-placeholder blocks in `default/entities.json`, `dnd35e-crypt/entities.json`, `megacampaign/entities.json`, AND `ai-prompt-kit/entities.json` mirror; update M203 test; update `SSOT_CONSOLE.md` & `ARCHITECTURE.md` |
| **Bump `CURRENT_SAVE_SCHEMA_VERSION = 2` & add `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2` + `IncompatibleSaveVersionError`** | `save.constants.ts`, `save.ts` (`serializeGameState`, `deserializeGameState`, `loadGame`) | Any save loader UI / test deserializing old v0/v1 payloads | Update `tests/phase53_m201_registries_psychology_spoc.test.ts` to assert strict rejection of `< v2` saves & clean v2 round-trips |
| **Memorial edges (`DeceasedSocialTargetRecord`) on death & `save.ts` ID high-water-mark** | `death.system.ts` (`recordSocialTargetDeath`), `social_graph.system.ts` (`pruneSocialGraphOnSave`) | `save.ts` (`pruneOrphanEntities`, `computeSafeNextEntityId`, `serializeGameState`), `DebugOverlay.tsx`, future M205/M206/M209 vengeance/genealogy systems | `docs/SSOT_CONSOLE.md`, `tests/phase54_m204_social_graph_opinion.test.tsx` |
| **Grudge ↔ Attitude two-way interoperability (`reconcileGrudgeIfForgiven`)** | `social_graph.system.ts` (permanent axis/modifier/bond updates), `reputation.system.ts`, `utils/faction.ts` (`provokeActorHostility`) | `utils/faction.ts` (`getFactionRelation`), `opinion_calculator.ts` (`computeDirectedOpinion`, `resolveEffectiveActorAttitude`), `trade_social_checks.ts` | Existing hostility & M203 betrayal tests (verified to still trigger immediate combat hostility on betrayal/assault) |
| **Add `RulesetContract.projectAttitudeFromOpinion` + `evaluateSocialInsightAccess` + declarative `attitudeFloor` on conditions** | `dnd35e_ruleset.ts`, `opinion_calculator.ts`, `inspect_tooltip.ts`, `DebugOverlay.tsx`, `trade_social_checks.ts` | `DnD35ConditionDefinitionSchema`, `public/data/rulesets/dnd35e/conditions/{charmed,dominated,calmed,fascinated}.json`, `system_content_files.ts`, `dnd35e.types.ts` (`ConditionId`) | `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_DND35E.md`, `scripts/run-validator.ts` (100% disk parity) |
| **Add `RulesConfigSchema.social` (`SocialRulesConfigSchema`) & `getTurnsPerDay(state)`** | Campaign `rules.json`, Campaign Editor auto-form, `world_clock.system.ts` | `opinion_calculator.ts`, `social_graph.system.ts` | `docs/SSOT_CONSOLE.md`, `run-validator.ts` |

---

## 7. Verification of No Remaining Open Ambiguities

All 4 architectural questions have been answered and locked cleanly with zero remaining contradictions:
- **Zero-breakage check on combat hostility:** Immediate unprovoked assault (`provokeActorHostility`) still adds the grudge and immediately shifts effective attitude to `Hostile` (so combat self-defense and M203 companion betrayal work identically), while sustained permanent reconciliation (non-magical) can later forgive and remove the grudge.
- **Zero-spamming check on Knowledge/Sense Motive:** Passive hover uses deterministic **Take-10** (`sense_motive` / `knowledge_*`) plus persisted `discoveredSocialInsights` from explicit dialogue/rumor investigation, avoiding hover re-roll exploits while cleanly laying the exact socket M205 procedural dialogue will write into.
- **Strict Save Schema v2:** Cleanly rejects incompatible `< v2` saves with `IncompatibleSaveVersionError` and removes all `MemoryComponent.relationshipAxes` baggage across engine, schema, campaigns, and mirror.

Ready to advance to **Step 4 & Step 5 (`docs/implementation_plan.md`)** upon user confirmation.
