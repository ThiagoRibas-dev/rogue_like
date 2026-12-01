# Milestone 203 Research Notes — Unified Friendly-Fire Policy SPOC, AI Dispositions & Ally-Hit Reactions

> **Status:** Research Complete — Awaiting User Review & Plan Approval (`AGENTS.md` §1 Steps 1–5; Rule #5).
> **Scope:** Milestone 203 (*Phase 53 — Post-M200 Five-Pillar Roadmap: Friendly-Fire Unification, AI Dispositions, Targeting Warnings & Ally-Hit Social Consequences*).
> **Authoritative Spec References:**
> - `docs/MILESTONES.md` (lines 2732–2740)
> - `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§J.2`, `§L.4`, `§N.1–N.3`, `§S.2 #5`)
> - `docs/ARCHITECTURE.md`, `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`

---

## 1. Core Rules & Standards Reiteration (`AGENTS.md` & `docs/ARCHITECTURE.md`)

All work in Milestone 203 obeys the following non-negotiable architectural laws:

1. **Three-Tier Placement Heuristic (Rule #16):**
   - **Tier 1 — Core Console Engine (`src/systems/combat/friendly_fire.ts`, `src/constants/friendly_fire.constants.ts`, `src/types/`, `src/systems/`, `src/ai/`):** Owns the universal `FriendlyFirePolicy` / `AttackDeliveryKind` / `FriendlyFireDisposition` contracts, `canAttackHarmTarget(...)`, `predictFriendlyFireExposure(...)`, AI disposition gating, targeting cursor warning projection, and the `'act:friendly_fire'` reputation/companion reaction handler.
   - **Tier 2 — Ruleset Cartridge (`src/rulesets/dnd35e/`):** Implements `RulesetContract.resolveFriendlyFirePolicy?` (`dnd35e_ruleset.ts`) returning `'aoe_only'` by default (honoring campaign `rules.combat.friendlyFirePolicy` overrides) and routes D&D 3.5e spells, breath weapons, cleave, and AoE abilities through the Tier 1 SPOC.
   - **Tier 3 — Campaign / System Content (`public/data/campaigns/*/campaign.json`, `entities.json`, `ai_profiles.json`):** Author campaign-level `rules.combat.friendlyFirePolicy`, optional ally-hit tolerance thresholds, and per-creature/profile `friendlyFireDisposition` declaratively in JSON.
2. **Zero `any` (Rule #11) & Zero Magic Values (Rule #12):** Every policy string, delivery kind, disposition, damage/hit threshold, loyalty/resentment delta, thought slot, mood delta, and HUD warning color/glyph is backed by a strict enum or named constant in `src/constants/friendly_fire.constants.ts` (and `src/constants/personality.constants.ts`).
3. **Strict TypeScript (`exactOptionalPropertyTypes: true`, explicit return types, exhaustive `switch` with `assertNever`):** Optional properties are omitted rather than assigned `undefined`.
4. **Zero Content-ID Branching (Rule #21 — "New Content Mod" Litmus Test):** Engine and Cartridge TypeScript code must never branch on specific feat/spell/item/faction IDs (e.g., `featId === 'judicious_spell'` or `featId === 'sculpt_spell'` or `factionId === 'undead'`). Ally-exemption must flow through declarative metadata (`skipAllies`, `metamagic.judicious`, `RuleOverride` / `excludeAllies`) and per-actor `friendlyFireDisposition` fields.
5. **Single-Point-of-Contact Primitives & Zero Parallel Pipelines (Rule #23):** Every combat, spell, breath, zap, projectile, and AI AoE evaluation must call the single `src/systems/combat/friendly_fire.ts` SPOC rather than ad-hoc `!isHostile(...)` gates or inline AoE ally scans (`wouldAbilityHarmFriendlies`).
6. **Authentic Live-Pipeline Testing (Rule #22):** Milestone 203 integration tests must exercise live actor creation, real spell casting, breath weapon resolution, zap/projectile firing, AI turns, targeting cursor snapshots, and `applyIntentWithCost` -> `resolveStateStabilization` -> `processReputationOnDamageEvents` end-to-end.
7. **Dependency-Cruiser & ECS Purity (`.dependency-cruiser.cjs`):**
   - Verified `.dependency-cruiser.cjs` lines 1–97: `src/systems/combat/friendly_fire.ts` may import `src/types/`, `src/constants/`, `src/utils/`, `src/core/`, and `src/rulesets/registry.ts` (exempted from circularity at line 15), and must never import `src/rulesets/dnd35e/` directly or `src/rendering/`.
   - `src/rulesets/dnd35e/*` and `src/rendering/*` may cleanly import `src/systems/combat/friendly_fire.ts`.
   - Note: `src/systems/combat/` does not currently exist; creating `src/systems/combat/friendly_fire.ts` requires registering it in `docs/ssot/ssot_console.json` and regenerating `docs/SSOT_CONSOLE.md` via `bun scripts/map-codebase.ts`.

---

## 2. Verified Codebase Findings

### 2.1 The 6+ Combat / Spell / Breath / Zap / Projectile Pipelines (Current Inconsistent State)

| # | Pipeline & Exact Location | Current Ally-Hit Behavior | Specific Gap vs Milestone 203 & D&D 3.5e RAW |
|---|---|---|---|
| 1 | **D&D 3.5e Spells** — `src/rulesets/dnd35e/magic/target_category_filter.ts:100–242`, `src/rulesets/dnd35e/magic/spell_cast_resolver.ts:550–565, 735–745` | `enumerateSpellTargets(..., skipAllies)` hits allies in offensive AoEs by default unless `skipAllies` (`meta.flags.judicious`) is true. Line 738 re-checks `meta.flags.judicious && !isHostile(...)` manually. `predictSpellAoEVictims` (lines 222–242) only wraps `enumerateSpellTargets` with `skipAllies = false`. | Does not consult `canAttackHarmTarget` / campaign `rules.combat.friendlyFirePolicy`. Cannot honor `'never'` campaign mode or `'always'` / `'aoe_only'` consistently. Duplicates `judicious` hostility check at `spell_cast_resolver.ts:738`. |
| 2 | **D&D 3.5e Breath Weapons** — `src/rulesets/dnd35e/combat/breath_weapon_resolver.ts:355–365` | **Line 359:** `if (!isHostile(nextState, actorId, candId)) continue;` — **hardcoded ally immunity!** | **Breaks D&D 3.5e RAW!** A dragon's cone/line breath weapon silently passes through allies and neutrals with zero damage. Must route through `canAttackHarmTarget(state, actorId, candId, AttackDeliveryKind.Breath, { isOffensive: true })`. |
| 3 | **D&D 3.5e Cleave / Great Cleave** — `src/rulesets/dnd35e/combat/combat_exchange_phases.ts:200–215` | **Line 206:** `isHostile(state, attackerId, candId)` — only cleaves hostiles. | Correctly skips allies under `'never'`/`'aoe_only'`/`'line_of_fire'`, **but** ignores `'always'` policy (or confused/berserk reckless melee cleave) and doesn't consult the SPOC (`AttackDeliveryKind.Cleave`). |
| 4 | **Generic Spatial Area Effects** — `src/systems/effects/spatial_effects.ts:117–169` | `resolveDamageAreaEffect` iterates `state.entities` within radius and only filters via `matchesTargetFilters` (line 135). Hits allies unless `targetFilters.factions` specifies `['hostile']`. | Does not consult `canAttackHarmTarget` (`AttackDeliveryKind.AreaEffect`). Ignores campaign `friendlyFirePolicy: 'never'` and cannot honor ally-exempt overrides uniformly. |
| 5 | **Zaps (Wands / Bolts / Beams / Cones)** — `src/systems/zap.system.ts:95–155` | Bolts stop at the first living `Fighter` (lines 102–108); beams & cones hit every non-self `Fighter` on affected tiles (lines 137–149). Zero friendly-fire policy check! | Bolts hit allies even under `'never'` or `'aoe_only'`; beams/cones hit allies even under `'never'`. Needs `canAttackHarmTarget` with `AttackDeliveryKind.LineOfFire` (bolts) and `AttackDeliveryKind.AreaEffect` (beams/cones). |
| 6 | **Thrown / Ranged Projectiles** — `src/systems/projectile.system.ts:115–145` | 3D Bresenham ray stops at the first living `Fighter` along the path (lines 118–131). Zero friendly-fire policy check! | An ally standing between the thrower and an enemy intercepts the projectile even under `'never'` or `'aoe_only'`. Needs `canAttackHarmTarget` with `AttackDeliveryKind.LineOfFire` (passing safely through unharmable allies when policy is `'never'`/`'aoe_only'`, and intercepting when policy is `'line_of_fire'`/`'always'`, or when the ally is the explicit intended target). |
| 7 *(Bonus Audit Catch)* | **D&D 3.5e Psionic AoEs** — `src/rulesets/dnd35e/magic/psionics_resolver.ts:285–288` | Hardcodes `if (power.targetScope === 'area_enemies' && !isHostile(...)) continue;` for `burst_self` / `cone` powers; raw non-`area_enemies` blasts lack policy gating. | Should route offensive AoE psionic targets through `canAttackHarmTarget(state, casterId, candId, AttackDeliveryKind.AreaEffect, { skipAllies: power.targetScope === 'area_enemies' })` so campaign `'never'` policy also shields allies from untargeted psionic bursts. |
| 8 *(Bonus Audit Catch)* | **D&D 3.5e Resource Pool AoE Bursts** — `src/rulesets/dnd35e/combat/pool_ability_resolver.ts:430–435` | Hardcodes `if (!isHostile(nextState, actorId, candId)) continue;` on `aoe_damage` pool abilities. | Should route through `canAttackHarmTarget` with `skipAllies: action.excludeAllies ?? true` (backward-compatible default for Turn Undead / Channel / Smite bursts, while allowing indiscriminate AoE pool abilities to opt into `excludeAllies: false` declaratively in JSON). |

> **Existing Test Safety Verification (`tests/phase51_phaseE6_dragons_breath.test.ts`):** Inspected lines 300–360 — the Iron Dragon's breath test places both test targets (`foeId` and `behindId`) in `factionId: 'monsters'` (hostile to the player dragon) and verifies directional cone geometry. No existing breath weapon test assumes allies stand safely inside a dragon's cone.

---

### 2.2 CRITICAL LATENT BUG DISCOVERED — Inline `processDnD35eDamage` Bypasses `processReputationOnDamageEvents`

During codebase verification of `src/core/state_stabilizer.ts` and `src/systems/reputation.system.ts`, we uncovered a major structural bug affecting ALL D&D 3.5e damage pipelines:

- **`src/core/state_stabilizer.ts:24–27`:**
  ```ts
  const prevEventCount = nextState.events.length;
  nextState = processDamageSystem(nextState);
  nextState = processReputationOnDamageEvents(nextState, prevEventCount);
  ```
- **Why this works for Classic combat:** Classic attacks attach a `DamageComponent` during intent execution; `processDamageSystem` runs *inside* `resolveStateStabilization`, pushing `GameEventType.EntityDamaged` at indices `>= prevEventCount`.
- **Why this FAILS for D&D 3.5e spells, breath weapons, maneuvers, psionics, and pool abilities:**
  - `spell_cast_resolver.ts` (lines 861, 1014, 1307), `breath_weapon_resolver.ts` (lines 222, 447), `maneuver_resolver.ts` (line 267), `pool_ability_resolver.ts` (lines 492, 925), and `psionics_resolver.ts` (line 77) all call `processDnD35eDamage()` **inline during intent execution** (inside `applyIntent` / `executeAction`).
  - By the time `applyIntentWithCost` (`src/core/loop/intent_cost_resolver.ts:116`) invokes `resolveStateStabilization(nextState)`, those `EntityDamaged` events are **already sitting in `nextState.events` at indices `< prevEventCount`**!
  - Therefore, `processReputationOnDamageEvents(nextState, prevEventCount)` **never sees them**. Without fixing this event-window boundary, Milestone 203's ally-hit reputation/companion reactions would fire for Classic zaps/projectiles but silently **never fire** for D&D 3.5e *Fireball* or *Dragon Breath*!
- **Root-Cause Fix:**
  - Capture `const preDispatchEventCount = state.events.length;` before dispatching the intent in `applyIntentWithCost` (`src/core/loop/intent_cost_resolver.ts`).
  - Add an optional `initialEventIndex?: number` parameter to `resolveStateStabilization(state, initialEventIndex)` (`src/core/state_stabilizer.ts`).
  - On stabilization pass `i === 0`, scan `EntityDamaged` events starting from `initialEventIndex !== undefined ? Math.min(initialEventIndex, prevEventCount) : prevEventCount`; on subsequent cascade passes (`i > 0`), scan from `prevEventCount` as before.
  - Because `processDamageSystem` only emits new events at indices `>= prevEventCount`, zero events are double-counted and **every** damage source (Classic melee, projectiles, zaps, D&D 3.5e melee, spells, breath weapons, maneuvers, psionics) flows cleanly through one single `processReputationOnDamageEvents` SPOC!

---

### 2.3 AI Friendly-Fire Evaluation & Dispositions

- **`src/ai/spell.behavior.ts:20–41, 80–90`:**
  - Contains an inline, duplicated helper `wouldAbilityHarmFriendlies(state, entityId, targetPos, radius)` that does a naive Euclidean circle scan (`dx*dx + dy*dy <= radius*radius`) ignoring walls/LoE, ignoring cone/line geometry, ignoring campaign `friendlyFirePolicy`, and hardcoding cautious behavior for every NPC caster.
  - Has a second inline check at lines 80–90 duplicating the same guard before returning `UseAbility`.
- **`src/ai/ranged.behavior.ts:71–79`:**
  - Throws items or fires ranged effects (`UseAbility` / `Throw`) with **zero** line-of-fire ally exposure check.
- **`src/systems/ai.system.ts:410–615`:**
  - Already handles `confused` status and `activeMentalBreak` (`Berserk`, `HideInRoom`).
  - Passes merged `params` to behavior functions (`spellBehavior`, `rangedBehavior`), giving us a clean path to pass resolved `friendlyFireDisposition` (with runtime overrides: confused / berserk actors automatically escalate to `reckless`!).
- **`src/types/campaign/entity.ts`:**
  - `EntityTemplateSchema.ai` (lines 70–85) currently accepts `{ profileId, aggroRadius, wanders }`.
  - `AIProfileSchema` (lines 310–350) and `SharedUtilityBehaviorFields` (lines 240–270) have no `friendlyFireDisposition` field yet.
  - **Bonus Schema Catch:** `ai.system.ts:76` registers `AIBehaviorKey.Spell` (`'spell'`), yet `AIBehaviorEntrySchema` (`entity.ts:272–309`) omits `'spell'` from its discriminated union. Adding `friendlyFireDisposition` cleanly to `EntityTemplateSchema.ai`, `AIProfileSchema`, `SharedUtilityBehaviorFields`, and `AIComponent` (`src/types/components/actor_components.types.ts:98–115`) — and hydrating it in `src/core/ecs/ecs_spawner.ts:119–127` — keeps all AI authoring 100% schema-validated and JSON-driven.

---

### 2.4 Player Targeting Cursor & Diegetic Friendly-Fire Warning

- **Targeting State (`src/types/game-state.types.ts:95–135`):**
  - `GameState.targetingMode` holds `{ active, x, y, z?, radius?, maxRangeTiles?, context?: TargetingContext }`.
  - `TargetingContext` currently supports `verb` (`'cast_spell'`, `'zap'`, `'throw'`, `'order_harry'`, `'initiate_maneuver'`, `'manifest_power'`, etc.), `spellId`, `itemEntityId`, `castOptions` (including `metamagicFeatIds` / `judicious`), and `convertedSpellId`.
- **Two Rendering Paths (Both Must Stay Synchronized):**
  1. **ASCII / ROT Viewport (`src/rendering/viewport_snapshot.ts:295–315`):** Renders cursor `X` (`#000000`/`#ffff00`) and circular AoE tiles `*` (`#ffdd88`/`#7c2d12`). Can tint endangered ally tiles with a distinct amber/red danger highlight (`!`) when `predictFriendlyFireExposure` reports allies in the blast or line of fire.
  2. **Tactical Overlay / Sprite Mode (`src/rendering/tactical_snapshot.ts:226–309` -> `src/rendering/viewport_snapshot.types.ts:125–175` -> `src/rendering/ui/tactical_overlay.ui.ts:248–294`):**
     - `tactical_snapshot.ts` builds `TacticalCursorDTO` (`vx, vy, attitude, pathSteps`).
     - `tactical_overlay.ui.ts` draws corner brackets around the cursor and Bresenham path dots.
     - Extending `TacticalCursorDTO` with an optional `friendlyFireWarning` payload (`allyCount`, `neutralCount`, `hitsSelf`, `affectedAllyCoords`, `label`) lets `tactical_overlay.ui.ts` render pulsing amber/crimson warning brackets, `!` badges over endangered allies/neutrals, and a diegetic micro-banner (`! 1 ALLY IN BLAST` / `! LINE OF FIRE`) directly in the world viewport — driven 100% by `predictFriendlyFireExposure(...)`.

---

### 2.5 Ally-Hit Reactions, Companions & Pre-M204 Social Hooks

- **`src/systems/reputation.system.ts:230–345`:**
  - `processReputationOnDamageEvents` currently listens for `GameEventType.EntityDamaged`, detects when `sourceEntityId` is the player and `victim` is non-hostile, applies generic faction standing penalty, and calls `provokeActorHostility` immediately on any non-hostile hit (`isNeutralOrFriendly` — wait: for controlled companions/party members, an accidental single AoE clip should NOT immediately turn a loyal companion hostile on hit #1 unless lethal, whereas repeated hits or lethal damage MUST degrade compliance and eventually break trust!).
- **Existing Tier 1 Primitives Ready Today (Pre-M204 `SocialGraphComponent`):**
  - `MemoryComponent` (`src/types/components/actor_components.types.ts:323–350`) already stores:
    - `relationshipAxes?: Readonly<Record<string, number>>` (`loyalty`, `resentment`, `respect`, `fear`),
    - `thoughts?: ReadonlyArray<Thought>` (managed via `addTimedThought` + `ThoughtSlot` in `src/systems/psychology/thoughts.system.ts` & `src/constants/personality.constants.ts`),
    - `grudges`, `factionStandings`, `timesBetrayed`.
  - `ControllerLinkComponent` (`src/types/components/actor_components.types.ts:408–419`) stores `controllerEntityId`, `tags`, `stance?: CompanionStance`, `commandTargetId?: EntityId`.
  - `src/systems/feedback.system.ts` exposes `addAboveActorFloatingText` for diegetic overhead warning barks (e.g., `"Watch your fire!"`, `"Enough — I'm out!"`).
  - `src/utils/faction.ts` exposes `provokeActorHostility`, `isHostile`, `isFriendly`, `isCompanionOf`.
- **Clean M203 -> M204–M208 Forward-Compatibility:**
  - Emitting a structured friendly-fire reaction record (updating `MemoryComponent.relationshipAxes` `resentment`/`loyalty`, pushing `ThoughtSlot.HitByFriendlyFire`, tracking `friendlyFireHitsReceived` on `MemoryComponent`, recording deed tag `'act:friendly_fire'`, and emitting an optional `GameEventType.FriendlyFireIncident` or structured event payload) satisfies M203 completely today while giving M204 (`SocialGraphComponent`), M205 (witnesses/gossip), and M208 (command refusal) a clean, zero-refactor hook to subscribe to!

---

## 3. Existing Primitives & Fragmentation Audit (`AGENTS.md` Rule #23)

| Recurring Operation | Current Fragmented Call Sites | Status / Problem | Canonical M203 SPOC Owner |
|---|---|---|---|
| **Can attack harm target?** (Policy + Hostility + Self + Ally-Exemption) | `target_category_filter.ts:130`, `spell_cast_resolver.ts:740`, `breath_weapon_resolver.ts:359`, `combat_exchange_phases.ts:206`, `spatial_effects.ts:135`, `zap.system.ts:102,139`, `projectile.system.ts:122`, `psionics_resolver.ts:286`, `pool_ability_resolver.ts:434` | **Fragmented across 9 sites** with 4 incompatible rules (breath blocks allies, spells hit allies, zaps/projectiles always hit allies, cleave skips allies). | `canAttackHarmTarget` in `src/systems/combat/friendly_fire.ts` (delegating default policy lookup to `resolveEffectiveFriendlyFirePolicy` -> `RulesetContract.resolveFriendlyFirePolicy?`). |
| **Predict friendly-fire exposure** (Allies/neutrals/self in AoE or line-of-fire) | `spell.behavior.ts:20–41` (`wouldAbilityHarmFriendlies`), `target_category_filter.ts:222–242` (`predictSpellAoEVictims`), missing entirely in `ranged.behavior.ts` & `tactical_snapshot.ts` | **Duplicated & incomplete** (AI ignores walls/cones/lines/policy; UI shows zero ally warning; ranged AI has no LoF check). | `predictFriendlyFireExposure` in `src/systems/combat/friendly_fire.ts` (reused by AI `spell.behavior.ts`, AI `ranged.behavior.ts`, `tactical_snapshot.ts`, `viewport_snapshot.ts`, and `target_category_filter.ts`). |
| **Evaluate AI disposition gate** (`cautious` / `pragmatic` / `reckless` / `fanatic` + `confused`/`berserk` overrides) | Hardcoded `if (wouldAbilityHarmFriendlies(...)) continue` in `spell.behavior.ts:80` | **Hardcoded cautious-only**; impossible for fanatics/undead/dragons/confused actors to act in character. | `evaluateDispositionAllowsAttack` + `resolveActorFriendlyFireDisposition` in `src/systems/combat/friendly_fire.ts`. |
| **Resolve effective campaign/ruleset policy** | None (implicit per pipeline) | **Missing**; no `rules.combat.friendlyFirePolicy` schema or `RulesetContract` hook. | `resolveEffectiveFriendlyFirePolicy` in `src/systems/combat/friendly_fire.ts` + `RulesetContract.resolveFriendlyFirePolicy?`. |
| **Post-damage reputation & ally-hit reaction** | `state_stabilizer.ts:24–27` + `reputation.system.ts:230–345` | **Latent bypass bug:** inline `processDnD35eDamage()` emits `EntityDamaged` before `resolveStateStabilization` records `prevEventCount`, skipping `processReputationOnDamageEvents`. | `processReputationOnDamageEvents` (`src/systems/reputation.system.ts`) fed via unified event-window `initialEventIndex` from `intent_cost_resolver.ts` -> `state_stabilizer.ts`. |

---

## 4. Cascading Effects Matrix (`AGENTS.md` Rule #15)

| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Renderers / Validators / Saves) | Lateral (Mirrors / Sibling Campaigns / Docs / Tests) |
|---|---|---|---|
| **New `src/systems/combat/friendly_fire.ts` & `src/constants/friendly_fire.constants.ts`** | Imported by `target_category_filter.ts`, `spell_cast_resolver.ts`, `breath_weapon_resolver.ts`, `combat_exchange_phases.ts`, `spatial_effects.ts`, `zap.system.ts`, `projectile.system.ts`, `psionics_resolver.ts`, `pool_ability_resolver.ts`, `spell.behavior.ts`, `ranged.behavior.ts`, `tactical_snapshot.ts`, `viewport_snapshot.ts`. | Pure simulation module; zero save schema mutation. Must pass `.dependency-cruiser.cjs` (only imports `rulesets/registry.ts`, never concrete cartridges). | Register in `docs/ssot/ssot_console.json`, regenerate `docs/SSOT_CONSOLE.md`, update `docs/ARCHITECTURE.md`. |
| **`RulesConfigSchema.combat` (`friendlyFirePolicy`, optional ally-hit thresholds) in `src/types/campaign/meta.ts`** | Authored in `public/data/campaigns/*/campaign.json` (`rules.combat`); read by `resolveEffectiveFriendlyFirePolicy` & `reputation.system.ts`. | `scripts/run-validator.ts` Zod validation; `scripts/generate-ai-prompt-kit.ts` schema reference; save files inherit campaign config (non-breaking optional field). | All 5 campaigns (`default`, `shroudgarde`, `cyberpunk`, `dnd35e_test`, `scifi`) remain valid with `rules.combat` optional; add explicit showcase values in `shroudgarde` / `default` if desired. |
| **`RulesetContract.resolveFriendlyFirePolicy?` in `src/types/ruleset.types.ts` & `dnd35e_ruleset.ts`** | Called by `resolveEffectiveFriendlyFirePolicy` via `getRulesetContract(state.campaign.rules.rulesetId)`. | Classic ruleset omits hook -> Console default `'aoe_only'` (or `'never'` — see Open Question #1); D&D 3.5e returns `'aoe_only'`. | Update `docs/ssot/ssot_dnd35e.json` / `docs/SSOT_DND35E.md` if needed; check mock `RulesetContract` fixtures in tests. |
| **Wire `breath_weapon_resolver.ts` through `canAttackHarmTarget`** | `executeDnD35eBreathWeapon` & breath weapon tests (`phase51_phaseE6_dragons_breath.test.ts`, `phase51_phaseE7_myn_benchmark.test.tsx`). | Allies/neutrals inside a dragon's cone/line now take damage & saves under `'aoe_only'`/`'always'`, and emit `EntityDamaged` events triggering ally-hit reactions! | Verify all existing breath tests pass; add new M203 live-pipeline tests verifying breath hits allies under `'aoe_only'` and spares allies under `'never'`. |
| **Wire `zap.system.ts` & `projectile.system.ts` through `canAttackHarmTarget`** | `apply.system.ts` (`IntentType.Zap`, `IntentType.Throw`), AI `ranged.behavior.ts`. | Under `'never'`/`'aoe_only'`, non-targeted allies along a bolt/projectile line do not intercept shots; under `'line_of_fire'`/`'always'`, allies in the line intercept and trigger ally-hit reactions. | Existing `tests/m179_dnd35e_3d_mechanics.test.ts` and ranged tests unaffected when shooting hostiles; add new M203 policy matrix tests. |
| **AI `friendlyFireDisposition` (`entity.ts`, `actor_components.types.ts`, `ecs_spawner.ts`, `ai.system.ts`, `spell.behavior.ts`, `ranged.behavior.ts`)** | Campaign `entities.json` (`ai.friendlyFireDisposition`), `ai_profiles.json` (`friendlyFireDisposition` / behavior override), runtime status (`confused`) & `activeMentalBreak` (`berserk`). | `ecs_spawner.ts` hydrates `AIComponent.friendlyFireDisposition`; `spell.behavior.ts` & `ranged.behavior.ts` gate AoEs & shots via `evaluateDispositionAllowsAttack`; old `wouldAbilityHarmFriendlies` evicted. | Optional field on `AIComponent` & schemas -> 100% backward compatible with existing saves & campaigns; update `generate-ai-prompt-kit.ts` & validator if needed. |
| **Targeting Cursor Friendly-Fire Warning (`viewport_snapshot.types.ts`, `tactical_snapshot.ts`, `viewport_snapshot.ts`, `tactical_overlay.ui.ts`)** | `GameState.targetingMode` (from `dnd35e_spell_cast_ui.ts`, `targeting.system.ts`, `psionics_resolver.ts`, `apply.system.ts` zap/throw). | `TacticalCursorDTO.friendlyFireWarning` rendered as amber/crimson brackets + `!` markers on endangered allies in both Tactical Overlay canvas and ASCII/ROT viewport. | Purely visual DTO projection; zero mutation of headless simulation state; verify `diagnose_render.ts` / headless rendering tests pass. |
| **Unified `initialEventIndex` in `intent_cost_resolver.ts` -> `state_stabilizer.ts` + `'act:friendly_fire'` in `reputation.system.ts`** | All damage emitters (`processDamageSystem`, `processDnD35eDamage`, `zap.system.ts`, `projectile.system.ts`, `spatial_effects.ts`). | `processReputationOnDamageEvents` now catches **all** D&D 3.5e spell/breath/maneuver/psionic hits as well as Classic hits; applies graduated companion reaction (bark + resentment/loyalty + `ThoughtSlot.HitByFriendlyFire` -> stance drop -> `ControllerLink` severance & hostility) and faction penalties on non-companion neutrals/friendlies. | Check existing tests that harm non-hostiles via D&D 3.5e spells/breath to ensure none unexpectedly break; update `personality.constants.ts` (`ThoughtSlot.HitByFriendlyFire`). |

---

## 5. Architectural Pushbacks, Latent Bugs & Open Questions (`AGENTS.md` Rule #9)

Before writing code, please confirm these 4 architectural decisions:

1. **Inline `processDnD35eDamage` Reputation-Event Bypass (Recommended Fix):**
   - *Finding:* Because `spell_cast_resolver.ts`, `breath_weapon_resolver.ts`, `maneuver_resolver.ts`, `pool_ability_resolver.ts`, and `psionics_resolver.ts` call `processDnD35eDamage()` inline *before* `resolveStateStabilization`, `processReputationOnDamageEvents` currently misses **100%** of D&D 3.5e spell and breath friendly-fire damage.
   - *Proposal:* Pass `preDispatchEventCount` from `applyIntentWithCost` (`intent_cost_resolver.ts`) into `resolveStateStabilization(state, initialEventIndex)` so pass 0 scans all `EntityDamaged` events emitted during intent execution and stabilization alike. Also guard direct test calls to `executeDnD35eSpellCast` / `executeDnD35eBreathWeapon` by documenting that full reputation reactions run through the live turn pipeline (`applyIntentWithCost` / `resolveStateStabilization`).
2. **Default Console Policy vs D&D 3.5e Ruleset Policy:**
   - *Proposal:* Default `FriendlyFirePolicy` for `dnd35e` ruleset = `'aoe_only'` (D&D 3.5e RAW: fireballs, cones, breath weapons, bursts harm allies; single-target bolts/projectiles/melee cleave spare allies unless aimed directly at them). Default fallback for Classic / unspecified rulesets = `'aoe_only'` (matching existing `spatial_effects.ts` + `zap` beam/cone behavior while protecting allies from accidental bolt/throw interception unless a campaign sets `'line_of_fire'` or `'always'`). Campaigns can override freely via `rules.combat.friendlyFirePolicy`.
3. **Graduated Companion Friendly-Fire Tolerance vs Instant Neutral Provocation:**
   - *Pushback against instant hostility for companions:* For unlinked neutrals/friendlies (town guards, merchants), hitting them with an AoE or shot should still apply faction penalty & hostility as today (or 1 warning if minor splash? — standard roguelike expectation is that blasting a town guard provokes guards). **However**, for controlled companions (`ControllerLinkComponent` linking victim -> attacker), turning a party member permanently hostile on a single 4-HP splash clip feels terrible.
   - *Proposal:* Graduated companion reaction curve (all thresholds named constants & overridable via `rules.combat`):
     - **Strike 1 (non-lethal):** Overhead warning bark (`"Watch your fire!"`), `ThoughtSlot.HitByFriendlyFire`, `relationshipAxes.resentment += 15`, `relationshipAxes.loyalty -= 10`, `friendlyFireHitsReceived = 1`, deed tag `'act:friendly_fire'` logged. Companion stays allied.
     - **Strike 2 (non-lethal):** Stern warning bark (`"Enough! Watch where you aim!"`), `resentment += 25`, `loyalty -= 20`, companion stance drops to `'passive'` & clears `commandTargetId` (refuses aggressive orders until calmed/re-ordered).
     - **Strike 3+ OR Lethal / Severe Threshold (e.g., damage >= 50% of victim's max HP or drops victim <= 0 HP):** Betrayal bark (`"You've turned on me!"`), `timesBetrayed += 1`, severs `ControllerLinkComponent`, and calls `provokeActorHostility`.
   - *Bonus:* Non-companion neutral/friendly actors still provoke hostility immediately (plus record `'act:friendly_fire'` & resentment/thought if they survive).
4. **Scope of Bonus Audit Catches (`psionics_resolver.ts` & `pool_ability_resolver.ts`):**
   - `POST_M200_FIVE_PILLARS_RESEARCH.md §J.2` lists 6 pipelines (`target_category_filter`, `breath_weapon_resolver`, `combat_exchange_phases`, `spatial_effects`, `zap.system`, `projectile.system`). Our audit found 2 additional D&D 3.5e AoE resolvers (`psionics_resolver.ts:286` and `pool_ability_resolver.ts:434`) that also hardcode `!isHostile(...)`.
   - *Proposal:* Wire both through `canAttackHarmTarget` as well (`skipAllies: power.targetScope === 'area_enemies'` for psionics; `skipAllies: action.excludeAllies ?? true` for pool abilities) so there are **zero** remaining raw `!isHostile` AoE gates in the entire codebase (100% Rule #23 compliance).
