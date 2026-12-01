# Milestone 203 Implementation Plan — Unified Friendly-Fire Policy SPOC, AI Dispositions & Ally-Hit Reactions

> **Status:** Draft + Enhanced Code Diffs — **Awaiting Explicit User Approval (`AGENTS.md` Rule #5)** before modifying any source files.
> **Prerequisite Research:** `./docs/research_notes.md` (Milestone 203).
> **Target Milestone:** `docs/MILESTONES.md` — Milestone 203 (*Unified Friendly-Fire Policy SPOC, AI Dispositions & Ally-Hit Reactions*).

---

## 1. Goal & Architecture Summary

Unify every AoE, breath, cleave, bolt, beam, cone, projectile, psionic burst, and spatial damage pipeline under a single **Tier 1 Console SPOC** (`src/systems/combat/friendly_fire.ts`) driven by campaign `rules.combat.friendlyFirePolicy` and `RulesetContract.resolveFriendlyFirePolicy?`. Replace duplicated AI ally checks with disposition-aware gating (`cautious` / `pragmatic` / `reckless` / `fanatic` + confused/berserk overrides), surface diegetic friendly-fire warnings on both Tactical Overlay and ASCII/ROT targeting cursors, fix the latent inline-damage reputation bypass in `state_stabilizer.ts`, and wire graduated ally-hit reactions (`'act:friendly_fire'`, warning barks, `ThoughtSlot.HitByFriendlyFire`, `relationshipAxes` resentment/loyalty shifts, companion stance degradation, and hostility provocation).

---

## 2. Single-Point-of-Contact (SPOC) & Reuse Table (`AGENTS.md` Rule #23)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
|---|---|---|---|
| **Effective Friendly-Fire Policy Resolution** | **Create (Step 1):** `resolveEffectiveFriendlyFirePolicy(state)` in `src/systems/combat/friendly_fire.ts` + **Extend:** `RulesetContract.resolveFriendlyFirePolicy?` (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`) | `canAttackHarmTarget`, `predictFriendlyFireExposure`, `tactical_snapshot.ts`, `viewport_snapshot.ts` | Eliminates per-pipeline hardcoded friendly-fire assumptions. |
| **Per-Target Harm Gate** | **Create (Step 1):** `canAttackHarmTarget(state, attackerId, targetId, deliveryKind, opts?)` in `src/systems/combat/friendly_fire.ts` | `target_category_filter.ts`, `spell_cast_resolver.ts`, `breath_weapon_resolver.ts`, `combat_exchange_phases.ts`, `spatial_effects.ts`, `zap.system.ts`, `projectile.system.ts`, `psionics_resolver.ts`, `pool_ability_resolver.ts` | Evicts hardcoded `!isHostile(...)` in `breath_weapon_resolver.ts:359`, `combat_exchange_phases.ts:206`, `spell_cast_resolver.ts:740`, `psionics_resolver.ts:286`, `pool_ability_resolver.ts:434`, and ungated hits in `zap.system.ts` / `projectile.system.ts` / `spatial_effects.ts`. |
| **AoE & Line-of-Fire Exposure Prediction** | **Create (Step 1):** `predictFriendlyFireExposure(state, attackerId, query)` in `src/systems/combat/friendly_fire.ts` | `spell.behavior.ts`, `ranged.behavior.ts`, `tactical_snapshot.ts`, `viewport_snapshot.ts`, `target_category_filter.ts` (`predictSpellAoEVictims`) | **Old-Brain Eviction:** Deletes `wouldAbilityHarmFriendlies` in `src/ai/spell.behavior.ts:20–41`; adds missing LoF check to `ranged.behavior.ts` and missing UI cursor warning to both renderers. |
| **AI Disposition Resolution & Gate** | **Create (Step 1):** `resolveActorFriendlyFireDisposition(state, actorId, override?)` + `evaluateDispositionAllowsAttack(disposition, exposure)` in `src/systems/combat/friendly_fire.ts` | `ai.system.ts`, `spell.behavior.ts`, `ranged.behavior.ts` | Eliminates hardcoded cautious-only AI casting and centralizes `confused` / `berserk` reckless overrides. |
| **Post-Damage Ally-Hit & Reputation Reaction** | **Extend (Step 5):** `processReputationOnDamageEvents(state, startIndex)` in `src/systems/reputation.system.ts` fed via `resolveStateStabilization(state, initialEventIndex)` (`src/core/state_stabilizer.ts`, `src/core/loop/intent_cost_resolver.ts`) | Every damage pipeline (Classic melee/zap/projectile + D&D 3.5e melee/spell/breath/maneuver/psionics/pool) | Fixes latent event-window bypass where inline `processDnD35eDamage()` calls skipped `processReputationOnDamageEvents`; prevents duplicating ally-hit reactions inside individual resolvers. |

---

## 3. Cascading Effects Matrix (`AGENTS.md` Rule #15)

| Change | Upstream | Downstream | Lateral |
|---|---|---|---|
| **Create `src/constants/friendly_fire.constants.ts` & `src/systems/combat/friendly_fire.ts`** | Imported by 9 combat/spell/effect pipelines, 2 AI behaviors, `ai.system.ts`, and 2 viewport snapshot builders. | Pure stateless simulation; passes `.dependency-cruiser.cjs` (`src/rulesets/registry.ts` only, zero cartridge/rendering imports). | Register in `docs/ssot/ssot_console.json`, run `bun scripts/map-codebase.ts`, update `docs/ARCHITECTURE.md`. |
| **Add `CombatRulesConfigSchema` to `RulesConfigSchema` (`src/types/campaign/meta.ts`)** | `public/data/campaigns/*/campaign.json` (`rules.combat`). | `scripts/run-validator.ts`, `scripts/generate-ai-prompt-kit.ts`, `resolveEffectiveFriendlyFirePolicy`, `reputation.system.ts`. | Backward-compatible optional field across all 5 campaigns; add showcase defaults in `shroudgarde` / `default` campaign JSONs if desired. |
| **Add `resolveFriendlyFirePolicy?` to `RulesetContract` (`src/types/ruleset.types.ts`) & `dnd35e_ruleset.ts`** | `resolveEffectiveFriendlyFirePolicy` via `getRulesetContract`. | `dnd35e` defaults to `'aoe_only'`; Classic falls back to Console default `'aoe_only'`. | Existing test mocks implementing `RulesetContract` unaffected (optional hook); verify `ssot_dnd35e.json` parity. |
| **Wire 6+2 pipelines through `canAttackHarmTarget`** | `spell_cast_resolver`, `target_category_filter`, `breath_weapon_resolver`, `combat_exchange_phases`, `spatial_effects`, `zap.system`, `projectile.system`, `psionics_resolver`, `pool_ability_resolver`. | Breath weapons now harm allies under `'aoe_only'`; bolts/projectiles pass through non-targeted allies under `'never'`/`'aoe_only'` and intercept under `'line_of_fire'`/`'always'`; `'never'` protects allies across all 8 pipelines. | Run full 618+ test regression suite to verify zero unintended breaks (especially `phase51_phaseE6_dragons_breath`, `m179_dnd35e_3d_mechanics`, `dnd35e_incursion_enhancements`). |
| **AI `friendlyFireDisposition` (`entity.ts`, `actor_components.types.ts`, `ecs_spawner.ts`, `ai.system.ts`, `spell.behavior.ts`, `ranged.behavior.ts`)** | `entities.json` (`ai.friendlyFireDisposition`), `ai_profiles.json` (`friendlyFireDisposition` & behavior override), `StatusEffectsComponent` (`confused`), `MemoryComponent` (`activeMentalBreak.kind === 'berserk'`). | `AIComponent.friendlyFireDisposition` hydrated at spawn; AI casters and ranged attackers evaluate `predictFriendlyFireExposure` + `evaluateDispositionAllowsAttack`. | Optional field keeps all existing campaign JSONs and save files valid; add `'spell'` to `AIBehaviorEntrySchema` if needed so `entities.json` / `ai_profiles.json` can author spell behaviors cleanly; update `generate-ai-prompt-kit.ts`. |
| **Targeting Cursor Warning (`viewport_snapshot.types.ts`, `tactical_snapshot.ts`, `viewport_snapshot.ts`, `tactical_overlay.ui.ts`)** | `state.targetingMode` (populated by `dnd35e_spell_cast_ui.ts`, `targeting.system.ts`, `psionics_resolver.ts`, `apply.system.ts`). | `TacticalCursorDTO.friendlyFireWarning` renders pulsing amber/red cursor brackets + `!` markers over endangered allies/neutrals + label badge in canvas overlay & ASCII viewport. | Read-only render projection; zero impact on headless sim determinism. |
| **Unified `initialEventIndex` (`intent_cost_resolver.ts` -> `state_stabilizer.ts`) + `'act:friendly_fire'` (`reputation.system.ts`, `personality.constants.ts`, `actor_components.types.ts`)** | All damage resolvers emitting `GameEventType.EntityDamaged`. | First-hit ally barks, `ThoughtSlot.HitByFriendlyFire`, `relationshipAxes` (`resentment`/`loyalty`), `MemoryComponent.friendlyFireHitsReceived`, companion stance drop -> link severance & hostility; neutral/friendly provocation now triggers for D&D 3.5e spells/breath too. | Verify `tests/reputation_standing.test.ts` and all D&D 3.5e combat/spell tests remain green; add M203 live-pipeline tests. |

---

## 4. Declarative Purity & Anti-Hardcoding Audit Table (`AGENTS.md` Rule #21)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
|---|---|---|---|
| **Campaign friendly-fire mode** | Hardcoding `if (rulesetId === 'dnd35e') ...` inside `zap.system.ts` or `breath_weapon_resolver.ts` | `rules.combat.friendlyFirePolicy` in `RulesConfigSchema` + `RulesetContract.resolveFriendlyFirePolicy?` hook | **YES** — any new campaign or custom ruleset sets its policy in JSON or its contract without editing engine `.ts`. |
| **Ally-exempt spells / metamagic / pool abilities** | Checking `if (featId === 'judicious_spell' \|\| featId === 'sculpt_spell')` or `if (poolId === 'turn_undead')` in resolver `.ts` | Generic `skipAllies?: boolean` option fed by metamagic flag (`meta.flags.judicious`), spell/power `targetScope`, or declarative JSON flag `excludeAllies?: boolean` on pool actions | **YES** — a new ally-exempt feat, spell, or pool ability sets the declarative flag in JSON with zero `.ts` edits. |
| **NPC tolerance for hitting own allies** | Checking `if (factionId === 'undead' \|\| templateId.includes('cultist'))` in `spell.behavior.ts` | Declarative `friendlyFireDisposition: 'cautious' \| 'pragmatic' \| 'reckless' \| 'fanatic'` on `EntityTemplateSchema.ai`, `AIProfileSchema`, and `SharedUtilityBehaviorFields`, with runtime status/break overrides (`confused` / `berserk`) | **YES** — any campaign author sets `friendlyFireDisposition` in `entities.json` or `ai_profiles.json` with zero `.ts` edits. |
| **Ally-hit warning/betrayal thresholds & thought** | Hardcoding magic numbers `15`, `-10`, `0.5`, `3` inline inside `reputation.system.ts` | Named constants in `src/constants/friendly_fire.constants.ts` + optional campaign overrides in `rules.combat.friendlyFireThresholds` + `ThoughtSlot.HitByFriendlyFire` in `DEFAULT_THOUGHT_DEFINITIONS` (overridable via `rules.psychology.thoughtDefinitions`) | **YES** — campaigns can customize thought mood/duration and tolerance thresholds purely in `campaign.json`. |

---

## 5. Detailed Step-by-Step Implementation Plan (Enhanced with Code Diffs)

### Step 1: Canonical Constants, Enums, Schema, Ruleset Hook & `src/systems/combat/friendly_fire.ts` SPOC

#### 1A. Create `src/constants/friendly_fire.constants.ts`
```ts
/** Campaign / ruleset policy governing when attacks can harm non-hostile targets. */
export enum FriendlyFirePolicy {
  /** Attacks never harm allies or neutrals unless explicitly targeted directly as single-target attacks. */
  Never = 'never',
  /** Area-of-effect spells, breaths, beams, cones, and explosions harm allies; lines of fire and cleave spare them. */
  AoEOnly = 'aoe_only',
  /** AoEs plus ranged bolts/projectiles intercept allies standing in the line of fire. */
  LineOfFire = 'line_of_fire',
  /** Every delivery kind (AoE, breath, line-of-fire, cleave, melee) can harm allies and neutrals. */
  Always = 'always'
}

/** Mechanical delivery category evaluated by the Friendly-Fire Policy SPOC. */
export enum AttackDeliveryKind {
  SingleTarget = 'single_target',
  AreaEffect = 'area_effect',
  Breath = 'breath',
  LineOfFire = 'line_of_fire',
  Cleave = 'cleave'
}

/** Per-actor / per-profile AI tactical attitude toward harming allies. */
export enum FriendlyFireDisposition {
  /** Never fires if any ally or neutral would be harmed. */
  Cautious = 'cautious',
  /** Fires if enemies hit strictly outnumber allies hit (configurable ratio >= 2:1 by default). */
  Pragmatic = 'pragmatic',
  /** Ignores allies in the blast/line, as long as at least one hostile is hit and self is not harmed. */
  Reckless = 'reckless',
  /** Fires even if self and allies are caught in the blast, as long as at least one hostile is hit. */
  Fanatic = 'fanatic'
}

/** Default Console-level friendly-fire policy when neither campaign nor ruleset overrides it. */
export const DEFAULT_CONSOLE_FRIENDLY_FIRE_POLICY = FriendlyFirePolicy.AoEOnly;

/** Default D&D 3.5e RAW friendly-fire policy (AoEs & breath weapons harm allies; lines/cleave spare them). */
export const DND35E_DEFAULT_FRIENDLY_FIRE_POLICY = FriendlyFirePolicy.AoEOnly;

/** Default AI disposition when neither entity template nor AI profile specifies one. */
export const DEFAULT_AI_FRIENDLY_FIRE_DISPOSITION = FriendlyFireDisposition.Cautious;

/** Minimum enemy-to-ally ratio required for `FriendlyFireDisposition.Pragmatic` to fire into mixed groups. */
export const PRAGMATIC_MIN_ENEMIES_PER_ALLY = 2;

/** Semantic deed tag recorded on friendly-fire incidents (consumed by M203 reactions & M204+ social graph). */
export const DEED_TAG_FRIENDLY_FIRE = 'act:friendly_fire';

/** Companion friendly-fire escalation thresholds and social axis deltas. */
export const FF_COMPANION_STANCE_DROP_STRIKES = 2;
export const FF_COMPANION_BETRAYAL_STRIKES = 3;
export const FF_COMPANION_SEVERE_HP_RATIO = 0.5;
export const FF_STRIKE1_RESENTMENT_DELTA = 15;
export const FF_STRIKE1_LOYALTY_DELTA = -10;
export const FF_STRIKE2_RESENTMENT_DELTA = 25;
export const FF_STRIKE2_LOYALTY_DELTA = -20;
export const FF_BETRAYAL_RESENTMENT_DELTA = 40;
export const FF_BETRAYAL_LOYALTY_DELTA = -40;
export const FF_NON_COMPANION_RESENTMENT_DELTA = 20;
export const FF_THOUGHT_MOOD_DELTA = -12;
export const FF_THOUGHT_DURATION_TURNS = 50;
export const FF_THOUGHT_MAX_STACKS = 3;

/** Status effect IDs whose active presence escalates an actor's AI disposition to `Reckless`. */
export const RECKLESS_OVERRIDE_STATUS_IDS: ReadonlySet<string> = new Set(['confused']);

/** Diegetic HUD / viewport colors & glyphs for friendly-fire cursor warnings. */
export const FF_WARNING_COLOR_AMBER = '#f59e0b';
export const FF_WARNING_COLOR_CRIMSON = '#ef4444';
export const FF_WARNING_ASCII_BG = '#7f1d1d';
export const FF_WARNING_ASCII_FG = '#fef08a';
export const FF_WARNING_MARKER_GLYPH = '!';
export const FF_BARK_STRIKE_1 = 'Watch your fire!';
export const FF_BARK_STRIKE_2 = 'Enough! Watch where you aim!';
export const FF_BARK_BETRAYAL = "You've turned on me!";
```

#### 1B. Extend `RulesConfigSchema` (`src/types/campaign/meta.ts`) & `RulesetContract` (`src/types/ruleset.types.ts`)
- In `src/types/campaign/meta.ts`:
  ```ts
  export const CombatRulesConfigSchema = z.object({
    friendlyFirePolicy: z.nativeEnum(FriendlyFirePolicy).optional(),
    companionStanceDropStrikes: z.number().int().min(1).optional(),
    companionBetrayalStrikes: z.number().int().min(1).optional(),
    companionSevereHpRatio: z.number().min(0.05).max(1).optional()
  });
  ```
  Attach `combat: CombatRulesConfigSchema.optional()` onto `RulesConfigSchema`.
- In `src/types/ruleset.types.ts`:
  ```ts
  /** Optional ruleset-default friendly-fire policy when campaign `rules.combat.friendlyFirePolicy` is omitted. */
  readonly resolveFriendlyFirePolicy?: (state: GameState) => FriendlyFirePolicy;
  ```
- In `src/rulesets/dnd35e/dnd35e_ruleset.ts`:
  ```ts
  resolveFriendlyFirePolicy: (state: GameState): FriendlyFirePolicy =>
    state.campaign.rules.combat?.friendlyFirePolicy ?? DND35E_DEFAULT_FRIENDLY_FIRE_POLICY,
  ```

#### 1C. Create `src/systems/combat/friendly_fire.ts` (Canonical SPOC)
Core exported API (strict return types, zero `any`, exhaustive `switch` with `assertNever`):
```ts
export interface CanAttackHarmTargetOptions {
  /** True for harmful/offensive attacks; false for beneficial buffs/heals (always allowed on allies). */
  readonly isOffensive?: boolean;
  /** Declarative ally-exemption flag (e.g. Judicious/Sculpt metamagic, ally-exempt pool bursts). */
  readonly skipAllies?: boolean;
  /** True when the attacker explicitly selected this specific target entity (allows intentional single-target attacks). */
  readonly isExplicitTarget?: boolean;
  /** True when the delivery geometry can include the caster/attacker's own tile (e.g. centered fireball). */
  readonly allowSelfHit?: boolean;
  /** Optional policy override for simulation/testing. */
  readonly policyOverride?: FriendlyFirePolicy;
}

export interface FriendlyFireExposureQuery {
  readonly deliveryKind: AttackDeliveryKind;
  readonly originPos: { readonly x: number; readonly y: number; readonly z?: number };
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number };
  /** Explicit affected tile coordinates (for precomputed cones/lines/AoE squares) OR circular `radiusTiles`. */
  readonly affectedTiles?: ReadonlyArray<{ readonly x: number; readonly y: number; readonly z?: number }>;
  /** Circular radius in tiles around `targetPos` when `affectedTiles` is omitted (for AreaEffect). */
  readonly radiusTiles?: number;
  /** True to check 3D Bresenham line-of-fire tiles from `originPos` to `targetPos` (for LineOfFire). */
  readonly traceLineOfFire?: boolean;
  readonly isOffensive?: boolean;
  readonly skipAllies?: boolean;
  readonly allowSelfHit?: boolean;
  /** Optional tile wall/line-of-effect predicate. */
  readonly isWallAt?: (x: number, y: number) => boolean;
}

export interface FriendlyFireExposureResult {
  readonly hostileIds: ReadonlyArray<EntityId>;
  readonly allyIds: ReadonlyArray<EntityId>;
  readonly neutralIds: ReadonlyArray<EntityId>;
  readonly hitsSelf: boolean;
  readonly policy: FriendlyFirePolicy;
}
```
- **`resolveEffectiveFriendlyFirePolicy(state)`:**
  1. Returns `state.campaign.rules.combat.friendlyFirePolicy` if defined.
  2. Otherwise queries `getRulesetContract(state.campaign.rules.rulesetId)?.resolveFriendlyFirePolicy?.(state)`.
  3. Falls back to `DEFAULT_CONSOLE_FRIENDLY_FIRE_POLICY` (`FriendlyFirePolicy.AoEOnly`).
- **`canAttackHarmTarget(state, attackerId, targetId, deliveryKind, opts)`:**
  - If `opts?.isOffensive === false` -> returns `true` (beneficial effects unaffected).
  - If `attackerId === targetId`: returns `Boolean(opts?.allowSelfHit)` only when policy permits self-harm (not `Never`, and not `skipAllies`).
  - If `isHostile(state, attackerId, targetId)` -> returns `true`.
  - Now `targetId` is non-hostile (ally, companion, or neutral):
    - If `opts?.skipAllies` -> returns `false`.
    - If `deliveryKind === AttackDeliveryKind.SingleTarget` -> returns `Boolean(opts?.isExplicitTarget)` (deliberate attack on a neutral/ally is allowed; accidental non-target hit is not).
    - Exhaustive `switch (policy)` with `assertNever(policy)`:
      - `FriendlyFirePolicy.Never`: `return false;`
      - `FriendlyFirePolicy.AoEOnly`: `return deliveryKind === AttackDeliveryKind.AreaEffect || deliveryKind === AttackDeliveryKind.Breath;`
      - `FriendlyFirePolicy.LineOfFire`: `return deliveryKind === AttackDeliveryKind.AreaEffect || deliveryKind === AttackDeliveryKind.Breath || deliveryKind === AttackDeliveryKind.LineOfFire;`
      - `FriendlyFirePolicy.Always`: `return true;`
- **`predictFriendlyFireExposure(state, attackerId, query)`:**
  - Resolves candidate affected tiles (via `query.affectedTiles`, or 3D Bresenham via `getLinePoints3D` for `traceLineOfFire`, or circular Chebyshev/Euclidean radius + `evaluateCover` LoE check when `radiusTiles !== undefined`).
  - Evaluates every living `Fighter` occupying an affected tile (accounting for multi-tile footprints `footprintWidth` / `footprintHeight`) through `canAttackHarmTarget(...)`.
  - Classifies harmed entities into `hostileIds`, `allyIds` (companion or `isFriendly` or same faction), `neutralIds` (neither hostile nor ally), and `hitsSelf`.
  - Crucial property: If policy is `Never` (or `AoEOnly` on a `LineOfFire` bolt, or `skipAllies: true`), `canAttackHarmTarget` returns `false` for allies -> `allyIds` is empty -> both AI and HUD automatically know allies are safe!
- **`resolveActorFriendlyFireDisposition(state, actorId, behaviorOverride?)`:**
  - Checks `StatusEffectsComponent` for `RECKLESS_OVERRIDE_STATUS_IDS` (`confused`) and `MemoryComponent.activeMentalBreak?.kind === 'berserk'` -> returns `FriendlyFireDisposition.Reckless`.
  - Otherwise returns `behaviorOverride ?? aiComp?.friendlyFireDisposition ?? profile?.friendlyFireDisposition ?? DEFAULT_AI_FRIENDLY_FIRE_DISPOSITION`.
- **`evaluateDispositionAllowsAttack(disposition, exposure)`:**
  - If `exposure.hostileIds.length === 0` -> `return false`.
  - Exhaustive `switch (disposition)` with `assertNever(disposition)`:
    - `Cautious`: `return !exposure.hitsSelf && exposure.allyIds.length === 0 && exposure.neutralIds.length === 0;`
    - `Pragmatic`: `return !exposure.hitsSelf && (exposure.allyIds.length === 0 || exposure.hostileIds.length >= exposure.allyIds.length * PRAGMATIC_MIN_ENEMIES_PER_ALLY);`
    - `Reckless`: `return !exposure.hitsSelf;`
    - `Fanatic`: `return true;`

---

### Step 2: Wire All 6 (+2 Audit) Combat / Spell / Breath / Zap / Projectile Pipelines

1. **D&D 3.5e Spells (`src/rulesets/dnd35e/magic/target_category_filter.ts` & `spell_cast_resolver.ts`):**
   - In `enumerateSpellTargets`: replace `if (skipAllies && isOffensive && (id === casterId || !isHostile(...))) continue;` with:
     ```ts
     const deliveryKind =
       spell.areaShape !== undefined && spell.areaShape !== 'none'
         ? AttackDeliveryKind.AreaEffect
         : AttackDeliveryKind.SingleTarget;
     if (
       isOffensive &&
       !canAttackHarmTarget(state, casterId, id, deliveryKind, {
         isOffensive: true,
         skipAllies,
         isExplicitTarget: deliveryKind === AttackDeliveryKind.SingleTarget,
         allowSelfHit: deliveryKind === AttackDeliveryKind.AreaEffect && spell.areaShape !== 'cone'
       })
     ) {
       continue;
     }
     ```
   - In `spell_cast_resolver.ts:738`: replace the duplicated `meta.flags.judicious && !isHostile(...)` check with the same `canAttackHarmTarget(...)` call.
   - Update `predictSpellAoEVictims` to accept optional `skipAllies?: boolean` (default `false`) and delegate directly through `enumerateSpellTargets` (which now honors `canAttackHarmTarget`).
2. **D&D 3.5e Breath Weapons (`src/rulesets/dnd35e/combat/breath_weapon_resolver.ts:359`):**
   - Replace `if (!isHostile(nextState, actorId, candId)) continue;` with:
     ```ts
     if (
       !canAttackHarmTarget(nextState, actorId, candId, AttackDeliveryKind.Breath, {
         isOffensive: true,
         allowSelfHit: false
       })
     ) {
       continue;
     }
     ```
3. **D&D 3.5e Cleave (`src/rulesets/dnd35e/combat/combat_exchange_phases.ts:206`):**
   - Replace `isHostile(state, attackerId, candId)` with:
     ```ts
     canAttackHarmTarget(state, attackerId, candId, AttackDeliveryKind.Cleave, {
       isOffensive: true,
       allowSelfHit: false
     })
     ```
4. **Generic Spatial Area Effects (`src/systems/effects/spatial_effects.ts:135`):**
   - In `resolveDamageAreaEffect`: after `matchesTargetFilters`, add:
     ```ts
     if (
       sourceEntityId !== undefined &&
       !canAttackHarmTarget(nextState, sourceEntityId, entityId, AttackDeliveryKind.AreaEffect, {
         isOffensive: true,
         skipAllies: effectDef.targetFilters?.factions?.includes('hostile') === true,
         allowSelfHit: false
       })
     ) {
       continue;
     }
     ```
5. **Zaps (`src/systems/zap.system.ts:102–149`):**
   - **Bolt** (lines 102–108): check `canAttackHarmTarget(nextState, intent.entityId, id, AttackDeliveryKind.LineOfFire, { isOffensive: true, isExplicitTarget: pt.x === targetX && pt.y === targetY })`. If `false`, bolt passes safely over the non-targeted ally to continue down the ray!
   - **Beam / Cone** (lines 137–149): check `canAttackHarmTarget(nextState, intent.entityId, id, AttackDeliveryKind.AreaEffect, { isOffensive: true, allowSelfHit: false })`.
6. **Thrown / Ranged Projectiles (`src/systems/projectile.system.ts:118–131`):**
   - When iterating along the 3D Bresenham ray and finding a living `Fighter` `targetId` at `pt`:
     ```ts
     const isDestinationTile = pt.x === intent.targetX && pt.y === intent.targetY && pt.z === targetZ;
     if (
       !canAttackHarmTarget(nextState, intent.entityId, targetId, AttackDeliveryKind.LineOfFire, {
         isOffensive: true,
         isExplicitTarget: isDestinationTile
       })
     ) {
       continue; // Passes safely past non-targeted ally under 'never' / 'aoe_only'
     }
     ```
7. **Bonus Audit Pipelines (`psionics_resolver.ts:285–288` & `pool_ability_resolver.ts:434`):**
   - `psionics_resolver.ts`: for offensive `burst_self` / `cone` powers (`power.targetScope !== 'area_allies'`), gate via `canAttackHarmTarget(runningState, casterId, candId, AttackDeliveryKind.AreaEffect, { isOffensive: true, skipAllies: power.targetScope === 'area_enemies' })`.
   - `pool_ability_resolver.ts` (`aoe_damage` action): add optional `excludeAllies?: boolean` to the Zod pool action schema (`src/rulesets/dnd35e/types/dnd35e_system_content.types.ts`) and gate via `canAttackHarmTarget(nextState, actorId, candId, AttackDeliveryKind.AreaEffect, { isOffensive: true, skipAllies: action.excludeAllies ?? true })`.

---

### Step 3: AI Friendly-Fire Dispositions (`entity.ts`, `actor_components.types.ts`, `ecs_spawner.ts`, `ai.system.ts`, `spell.behavior.ts`, `ranged.behavior.ts`)

1. **Schemas & Component:**
   - `src/types/campaign/entity.ts`:
     - Add `friendlyFireDisposition: z.nativeEnum(FriendlyFireDisposition).optional()` to `EntityTemplateSchema.ai`, `AIProfileSchema`, and `SharedUtilityBehaviorFields`.
     - Add `'spell'` entry to `AIBehaviorEntrySchema` discriminated union so campaign JSONs can author spell behaviors cleanly with full Zod validation.
   - `src/types/components/actor_components.types.ts`:
     - Add `readonly friendlyFireDisposition?: FriendlyFireDisposition | undefined;` to `AIComponent`.
   - `src/core/ecs/ecs_spawner.ts`:
     - Hydrate `friendlyFireDisposition` onto `AIComponent` when defined on `template.ai` (omitting key when undefined for `exactOptionalPropertyTypes`).
2. **AI Dispatch (`src/systems/ai.system.ts`):**
   - Resolve `const effectiveDisposition = resolveActorFriendlyFireDisposition(state, entityId, entry.friendlyFireDisposition);` and pass `friendlyFireDisposition: effectiveDisposition` inside `params` to behavior functions.
3. **Evict `wouldAbilityHarmFriendlies` in `src/ai/spell.behavior.ts`:**
   - Delete lines 20–41 (`wouldAbilityHarmFriendlies`) completely.
   - For AoE abilities (`effect.type === 'damage_area'`), call:
     ```ts
     const exposure = predictFriendlyFireExposure(state, entityId, {
       deliveryKind: AttackDeliveryKind.AreaEffect,
       originPos: pos,
       targetPos,
       radiusTiles: effect.radius ?? 2,
       isOffensive: true,
       skipAllies: effect.targetFilters?.factions?.includes('hostile') === true
     });
     const disposition = resolveActorFriendlyFireDisposition(state, entityId, params.friendlyFireDisposition);
     if (!evaluateDispositionAllowsAttack(disposition, exposure)) {
       continue;
     }
     ```
4. **Add Line-of-Fire Guard to `src/ai/ranged.behavior.ts`:**
   - Before returning `IntentType.Throw` or ranged `IntentType.UseAbility`, compute `predictFriendlyFireExposure(state, entityId, { deliveryKind: AttackDeliveryKind.LineOfFire, originPos: pos, targetPos, traceLineOfFire: true, isOffensive: true })` and check `evaluateDispositionAllowsAttack(disposition, exposure)`. If blocked (e.g. a cautious archer has an ally blocking the line under `'line_of_fire'` or `'always'`), return `null` so the utility/priority stack falls through to repositioning/re-flanking!

---

### Step 4: Player Targeting Cursor Diegetic Friendly-Fire Warning

1. **DTO Extension (`src/rendering/viewport_snapshot.types.ts`):**
   ```ts
   export interface TacticalFriendlyFireWarningDTO {
     readonly allyCount: number;
     readonly neutralCount: number;
     readonly hitsSelf: boolean;
     readonly severity: 'warn' | 'critical';
     readonly label: string;
     readonly affectedCoords: ReadonlyArray<{ readonly vx: number; readonly vy: number }>;
   }
   ```
   Attach `readonly friendlyFireWarning?: TacticalFriendlyFireWarningDTO | undefined;` to `TacticalCursorDTO`.
2. **Shared Targeting Exposure Helper (`src/systems/combat/friendly_fire.ts`):**
   - Export `evaluateTargetingModeFriendlyFire(state: GameState): FriendlyFireExposureResult | undefined` that inspects `state.targetingMode` (`active`, `x`, `y`, `z`, `radius`, `context`):
     - `cast_spell`: determines AoE shape/tiles (circle/cone/line via `computeAoEAffectedSquares` or `radius`) and `skipAllies` (`context.castOptions?.metamagicFeatIds` / `judicious`), calling `predictFriendlyFireExposure`.
     - `zap`: distinguishes bolt (`LineOfFire`, `traceLineOfFire: true`) vs beam/cone (`AreaEffect`) from the wand/item's zap geometry.
     - `throw`: evaluates `LineOfFire` (`traceLineOfFire: true`) from player position to cursor.
     - Fallback when `targetingMode.radius > 0`: evaluates circular `AreaEffect` around `(x, y)`.
3. **Wire Both Renderers:**
   - `src/rendering/tactical_snapshot.ts`: populate `cursor.friendlyFireWarning` using `evaluateTargetingModeFriendlyFire(state)`, mapping each endangered ally/neutral position to viewport coordinates `(vx, vy)` and formatting `label` (e.g. `"! 1 ALLY IN BLAST"`, `"! 2 ALLIES + SELF"`, `"! ALLY IN LINE"`).
   - `src/rendering/ui/tactical_overlay.ui.ts`: when `cursor.friendlyFireWarning` is present, render amber (`FF_WARNING_COLOR_AMBER`) or crimson (`FF_WARNING_COLOR_CRIMSON`, when `hitsSelf` or `allyCount >= 2`) brackets around cursor, `!` markers over each `affectedCoords` tile, and a crisp diegetic micro-tag near the cursor.
   - `src/rendering/viewport_snapshot.ts`: in ASCII/ROT targeting highlight pass, highlight endangered ally tiles with `FF_WARNING_ASCII_FG` / `FF_WARNING_ASCII_BG` and render `FF_WARNING_MARKER_GLYPH` (`!`) badge so ASCII-only players get identical tactile feedback.

---

### Step 5: Ally-Hit Reaction, Companion Escalation & Inline-Damage Event Window Fix

1. **Fix Inline-Damage Event Window (`src/core/loop/intent_cost_resolver.ts` & `src/core/state_stabilizer.ts`):**
   - In `src/core/loop/intent_cost_resolver.ts`:
     ```ts
     const preDispatchEventCount = state.events.length;
     // ... execute intent ...
     nextState = resolveStateStabilization(nextState, preDispatchEventCount);
     ```
   - In `src/core/state_stabilizer.ts`:
     ```ts
     export function resolveStateStabilization(
       state: GameState,
       initialEventIndex?: number
     ): GameState {
       let nextState = state;
       for (let i = 0; i < MAX_STABILIZATION_ITERATIONS; i++) {
         const prevEventCount = nextState.events.length;
         nextState = processDamageSystem(nextState);
         const reputationStartIndex =
           i === 0 && initialEventIndex !== undefined
             ? Math.min(initialEventIndex, prevEventCount)
             : prevEventCount;
         nextState = processReputationOnDamageEvents(nextState, reputationStartIndex);
         // ... rest unchanged ...
       }
     ```
2. **Add `ThoughtSlot.HitByFriendlyFire` & `MemoryComponent.friendlyFireHitsReceived`:**
   - `src/constants/personality.constants.ts`: add `HitByFriendlyFire = 'hit_by_friendly_fire'` to `ThoughtSlot` and register default descriptor in `DEFAULT_THOUGHT_DEFINITIONS` (`moodDelta: FF_THOUGHT_MOOD_DELTA`, `durationTurns: FF_THOUGHT_DURATION_TURNS`, `maxStacks: FF_THOUGHT_MAX_STACKS`).
   - `src/types/components/actor_components.types.ts`: add `readonly friendlyFireHitsReceived?: number | undefined;` to `MemoryComponent`.
3. **Enhance `processReputationOnDamageEvents` (`src/systems/reputation.system.ts`):**
   - Extract a clean helper `applyFriendlyFireAllyReaction(state, attackerId, victimId, damageAmount)`:
     - Checks if victim is non-hostile to `attackerId` (`victimId !== attackerId && !isHostile(state, attackerId, victimId)`).
     - Reads campaign thresholds (`rules.combat?.companionStanceDropStrikes ?? FF_COMPANION_STANCE_DROP_STRIKES`, etc.).
     - **Case A — Controlled Companion (`ControllerLinkComponent.controllerEntityId === attackerId`):**
       - Increments `friendlyFireHitsReceived` on `MemoryComponent`, records deed tag `DEED_TAG_FRIENDLY_FIRE` (`'act:friendly_fire'`) in `facts`, pushes `ThoughtSlot.HitByFriendlyFire` via `addTimedThought`.
       - Evaluates severity: `isLethalOrSevere = victimHp <= 0 || damageAmount >= victimMaxHp * severeHpRatio`.
       - **Strike 1 (non-severe):** shifts `relationshipAxes` (`resentment +15`, `loyalty -10`), emits overhead bark `FF_BARK_STRIKE_1` (`"Watch your fire!"`) via `addAboveActorFloatingText`, logs combat warning message. Companion remains linked & allied.
       - **Strike 2 (non-severe):** shifts `relationshipAxes` (`resentment +25`, `loyalty -20`), updates `ControllerLinkComponent` (`stance: 'passive'`, removes `commandTargetId`), emits `FF_BARK_STRIKE_2`, logs stance drop message.
       - **Strike 3+ OR `isLethalOrSevere`:** shifts `relationshipAxes` (`resentment +40`, `loyalty -40`), increments `timesBetrayed`, removes `ControllerLinkComponent` (severing bond), emits `FF_BARK_BETRAYAL`, and calls `provokeActorHostility(nextState, victimId)`.
     - **Case B — Non-Companion Friendly / Neutral NPC (town guards, merchants, allied faction NPCs):**
       - Updates `MemoryComponent` (`friendlyFireHitsReceived + 1`, `resentment +20`, `ThoughtSlot.HitByFriendlyFire`, deed tag `'act:friendly_fire'`), applies existing faction standing penalty & `provokeActorHostility`, and emits overhead warning bark when surviving.

---

### Step 6: Campaign JSON, Validators, Prompt Kit, SSOT, Docs & Rule #22 Live-Pipeline Tests

1. **Validator & Prompt Kit:**
   - Verify `scripts/run-validator.ts` validates `rules.combat` & `friendlyFireDisposition` cleanly via the updated Zod schemas.
   - Update `scripts/generate-ai-prompt-kit.ts` schema documentation if `rules.combat` or `friendlyFireDisposition` is surfaced in campaign schema docs, and confirm `ai-prompt-kit` parity check passes.
2. **SSOT & Docs:**
   - Register `src/systems/combat/friendly_fire.ts` and `src/constants/friendly_fire.constants.ts` in `docs/ssot/ssot_console.json`.
   - Run `bun scripts/map-codebase.ts` to regenerate `docs/SSOT_CONSOLE.md` and `docs/SSOT_DND35E.md`.
   - Update `docs/ARCHITECTURE.md` (documenting the Tier 1 Friendly-Fire SPOC and unified event-window stabilization) and `docs/MILESTONES.md` (marking Milestone 203 complete after verification).
3. **Authentic Live-Pipeline Test Suite (`tests/phase53_m203_friendly_fire_spoc.test.ts` — Rule #22):**
   - **Test 1 — Policy Matrix Across All Pipelines (`never` / `aoe_only` / `line_of_fire` / `always`):**
     - Live D&D 3.5e *Fireball* (`executeDnD35eSpellCast`), *Dragon Breath* (`executeDnD35eBreathWeapon`), *Cleave* (`resolveOnDropCleaveFollowup`), Classic `resolveDamageAreaEffect`, `Zap` bolt & beam (`applyIntentWithCost`), and `Throw` projectile (`applyIntentWithCost`) across all 4 policies + Judicious Spell (`skipAllies: true`) exemption.
   - **Test 2 — AI Friendly-Fire Dispositions & Confused/Berserk Overrides:**
     - Real AI turns via `processAISystem` for `cautious` (holds AoE & ranged shot when ally in blast/line), `pragmatic` (fires at 2:1 enemies:ally, holds at 1:1), `reckless` (fires with ally in blast, holds if self in blast), `fanatic` (fires even hitting self), and `cautious` + `confused` status -> dynamically acts `reckless`.
   - **Test 3 — Player Targeting Cursor Friendly-Fire Warning DTO & ASCII Snapshot:**
     - Enter live spell/throw/zap `targetingMode` aiming near an ally; verify `buildTacticalSnapshot` produces `cursor.friendlyFireWarning` (`allyCount: 1`, `affectedCoords`, `label`) under `'aoe_only'`, clears warning when `judicious` metamagic is enabled or when policy is `'never'`, and reflects `!` danger styling in `buildViewportSnapshot`.
   - **Test 4 — End-to-End Ally-Hit Reactions Through `applyIntentWithCost` -> `resolveStateStabilization`:**
     - Cast a real D&D 3.5e AoE spell & breath weapon hitting a controlled companion through `applyIntentWithCost`:
       - Verify Strike 1 triggers overhead bark, `ThoughtSlot.HitByFriendlyFire`, `'act:friendly_fire'` fact, resentment/loyalty shift, and companion stays allied.
       - Verify Strike 2 degrades companion `ControllerLinkComponent.stance` to `'passive'` and clears `commandTargetId`.
       - Verify Strike 3 (or severe/lethal hit) severs `ControllerLinkComponent` and provokes hostility (`isHostile === true`).
     - Verify hitting a non-companion friendly NPC with a D&D 3.5e spell now properly triggers `processReputationOnDamageEvents` (regression test for the inline-damage bypass fix!).

---

## 6. Verification Pipeline (`AGENTS.md` §1 Step 8)

Upon completion of implementation, execute `./verify.sh` covering all 8 stages with 0 errors:
1. `bun x tsc --noEmit`
2. `bun run format`
3. `bun run lint --fix`
4. `bun run lint:arch` (verifying `src/systems/combat/friendly_fire.ts` obeys `.dependency-cruiser.cjs`)
5. `bun run lint:deadcode`
6. `bun test` (all 618+ existing tests + new M203 suite)
7. `bun run build`
8. `bun run scripts/run-validator.ts` (campaign, ruleset, prompt-kit & SSOT parity)

---

## 7. Open Questions for User Approval

Please confirm before we begin implementing Step 1:
1. **Inline `processDnD35eDamage` Reputation-Event Fix:** Confirm wiring `preDispatchEventCount` from `intent_cost_resolver.ts` into `resolveStateStabilization(state, initialEventIndex)` so D&D 3.5e spells/breath weapons trigger `processReputationOnDamageEvents` cleanly.
2. **Default Policy:** Confirm `'aoe_only'` as the default for both D&D 3.5e and Classic fallback (with per-campaign override via `rules.combat.friendlyFirePolicy`).
3. **Companion Graduated Escalation:** Confirm the 3-strike companion curve (Strike 1 = bark + thought + resentment/loyalty shift; Strike 2 = stance drops to `'passive'` + clears `commandTargetId`; Strike 3 or >=50% max HP / lethal = severs `ControllerLink` + provokes hostility), while unlinked friendlies/neutrals provoke immediately.
4. **Bonus Pipelines (`psionics_resolver.ts` & `pool_ability_resolver.ts`):** Confirm routing those 2 additional D&D 3.5e AoE resolvers through `canAttackHarmTarget` alongside the 6 core pipelines for 100% Rule #23 SPOC coverage.
