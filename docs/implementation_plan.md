# Milestone 198 (Phase F) — Implementation Plan: Advanced Track 6 Spells, Reactive Interrupt UX & End-to-End Level-20 Benchmark Suite

> **Workflow Gate (`AGENTS.md` §1, Steps 4–5):** Drafted and enhanced with concrete TypeScript/JSON integration snippets strictly from the confirmed `docs/research_notes.md`, `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`, and `docs/MILESTONES.md`. **No `.ts` or `.json` files will be modified until the User explicitly approves this plan.**

---

## 1. Single-Point-of-Contact (SPOC) & Reuse Table (Rule #23)

All recurring operations route through one canonical SPOC unit. New or extended SPOCs are scheduled as **Step 1** of each sub-milestone before any feature callers or Tier 3 JSONs are wired.

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Dual-Mode Off-Turn Reaction Policy & Prompt Deferral** | **Extend** `evaluateOffTurnImmediateReactions` (`src/rulesets/dnd35e/combat/immediate_reactions.ts`) + **Create** `resolvePendingReactionPrompt` (same module) + **Extend** `GameState.pendingReactionPrompt` (`src/types/game-state.types.ts`) & `AutoPauseReason` (`src/constants/autopause.constants.ts`) | `dnd35e_combat_adapter.ts`, `saving_throw_resolver.ts`, `counterspell_interrupt.ts`, `skill_verb_helpers.ts`, `auto_pause.ts`, UI reaction prompt banner & `DnD35eSheetAttacksCol.tsx` | Eliminates split policy handling across `immediate_reactions.ts` vs `counterspell_interrupt.ts` and prevents damage/saves from committing before an `auto_pause_prompt` response. |
| **Lethal-HP Interception & Death-Threshold Suppression** | **Create** `evaluateLethalDamageInterception` (`src/rulesets/dnd35e/combat/lethal_interception.ts`) + **Extend** `evaluateVitalityStatus` (`damage_vitality.ts`), `processDnD35eDamage` (`dnd35e_combat_adapter.ts`), and `onDnD35eStatusEffectExpired` (`dnd35e_active_effects.ts`) | `processDnD35eDamage`, `onDnD35eStatusEffectExpired`, `hydrateEntityRoundActionBudget` (`dnd35e_turn_budget.ts`), `spell_cast_units.ts` (`save_or_die`) | Prevents separate ad-hoc death checks in combat, spell expiry, and save-or-die; guarantees *Fortunate Fate*, *Delay Death*, and *Diehard* share one vitality/death authority. |
| **Actor Skill Checks with Dischargeable Buffs** | **Extend** `src/rulesets/dnd35e/skills/skill_verb_helpers.ts` with `resolveActorSkillCheckWithReactions` wrapping canonical `evaluateActorSkillCheck` | `dungeon_skill_verbs.ts`, `social_combat_skill_verbs.ts`, `floor_hazard_resolver.ts` (`resolveSlipperyFloorStepHazard`), direct skill tests | Prevents inline `rollD20('skill_check', ...)` calls from bypassing armed/immediate *Divine Insight* discharge. |
| **Next-Round Save Retry (`Lliira's Blessing`)** | **Reuse & Extend** `processPendingSaveRetryOnTurnStart` (`src/rulesets/dnd35e/combat/saving_throw_resolver.ts`) fed live DAG save totals from `onDnD35eActorTurnStart` (`dnd35e_lifecycle_adapter.ts`) | `onDnD35eActorTurnStart` | Eliminates the `retryBonus = 0` bug that ignored resistance/sacred/VoP/cloak DAG modifiers while preserving acyclic imports. |
| **Spell Turning Reflection Pool** | **Create** `src/rulesets/dnd35e/magic/spell_turning.ts` (`evaluateSpellTurningInterception`, `initializeSpellTurningPool`) | `executeDnD35eSpellCast` (`src/rulesets/dnd35e/magic/spell_cast_resolver.ts`), `spell_cast_effects.ts` | Replaces inert `ruleKey: "reflects_targeted_spells"` with one authoritative reflection, partial-turn, and resonance resolver shared by *Spell Turning* and *Holy Star*. |
| **Prepared Slot Multi-Cast & Expenditure** | **Extend** `expendCasterSpellSlot` (`spell_cast_helpers.ts`) + `DnD35PreparedSlotEntry.remainingCasts` (`dnd35e.types.ts`) + `dnd35e_ui_hotbar.ts` | `executeDnD35eSpellCast`, `spell_cast_effects.ts` (`spell_slot_multiply`), `spellbook_slots.ts` (rest reset), `dnd35e_ui_hotbar.ts` | Avoids parallel "extra cast" trackers outside `preparedSlots[]`; ensures long rest cleanly resets `remainingCasts`. |
| **Personal Modal Spell Stance Toggles** | **Extend** `collectActiveSpellStanceOptions` (`spell_aura_resolver.ts` or `dnd35e_active_effects.ts`) consumed by `dnd35e_dag_adapter.ts`, `dnd35e_ui_adapter.ts`, and `buildActorStanceModes` (`dnd35e_ui_hotbar.ts`) | `evaluateDnD35eEntityDAGInternal`, `buildActorStanceModes`, `toggleDnD35eActorStance` | Reuses the exact `TacticalDoctrineComponent.activeStanceGroups` + `toggleGroup` contract already proven by *Blade Tempest* and *Law Devotion* without hardcoding *Holy Star*. |
| **Item-Overlay Contact/Hit Discharge & Brilliant Energy** | **Extend** `ItemOverlayTriggerDescriptor` (`item_components.types.ts`) + **Create** `resolveItemOverlayContactTriggers` (`combat/item_overlay_triggers.ts`) + **Extend** `executeCombatStrikeExchange` (`combat_exchange_pipeline.ts`) & `applyPostStrikeRetaliationPhase` (`retaliation_resolver.ts`) | `combat_exchange_pipeline.ts` (Phase 1 AC `brilliant_energy` pass-through + Phase 3 weapon hit), `retaliation_resolver.ts` (Phase 4 worn armor/shield contact) | Reuses existing `ItemOverlayEntry.triggerDescriptor` and `stacking_engine.ts:87` instead of inventing parallel weapon/armor proc hooks. |
| **Active Spell Immunities & Dynamic Energy Resistances** | **Extend** `evaluateDnD35eEntityDAGInternal` (`dnd35e_dag_adapter.ts`) + reorder `processDnD35eDamage` (`dnd35e_combat_adapter.ts`) to evaluate DAG prior to `mitigateIncomingDamage` | All combat damage, saving throws, condition immunity checks, `save_or_die`, UI character sheet defenses | Unlocks 9+ existing and new spells (*Death Ward*, *Mass Death Ward*, *Freedom of Movement*, *Heroes' Feast*, *Resist Energy*, *Mass Resist Energy*, *Delay Poison*, *Delay Disease*, *Sublime Revelry*) through one projection path. |
| **Relational Caster-vs-Target Deity Tags** | **Create** `buildCasterTargetRelationalTags` (`src/rulesets/dnd35e/magic/spell_cast_helpers.ts`) | `executeDnD35eSpellCast` (`spell_cast_effects.ts`), `evaluateActiveSpellAuraContributions` (`spell_aura_resolver.ts`), `evaluateActorAuraEntrySaves` (`dnd35e_lifecycle_adapter.ts`) | Eliminates any need to branch on deity IDs for *Recitation* or *Hand of the Faithful*. |
| **Turn-Start Fast Healing** | **Extend** `onDnD35eActorTurnStart` (`dnd35e_lifecycle_adapter.ts`) routing through canonical `applyDnD35eHealingToActor` (`combat/maneuver_healing.ts`) | `onDnD35eActorTurnStart` | Reuses the Steely-Resolve-aware healing SPOC and auto-stabilizes dying actors without raw `fighter.hp +` edits. |
| **Spell-Granted Breath Weapons** | **Extend** `resolveActorBreathWeaponModes` (`families/dragon_tier_effects.ts`) + `dnd35e_ui_hotbar.ts` + `dnd35e_quickcast_model.ts` | `breath_weapon_resolver.ts`, `dnd35e_ui_hotbar.ts`, `dnd35e_quickcast_model.ts` | Reuses 100% of the Phase E.6/E.7 Multi-Mode Breath SPOC (cone/line AoE, 1d4 recharge, DC scaling, meta-breath feats) for *Dragon Breath*. |
| **Declarative Slippery Floor Fields** | **Extend** `FieldComponent.slipperyBalanceDc` (`world_components.types.ts`) + `resolveSlipperyFloorStepHazard` (`floor_hazard_resolver.ts`) | `spawnField`, `spell_cast_effects.ts` (`spatial_field`), `floor_hazard_resolver.ts` | Unifies *Ice Slick* and *Grease* (`field_grease`) cleanly under one declarative Balance DC field. |

---

## 2. Declarative Purity & Anti-Hardcoding Audit Table (Rule #21)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Lethal-HP Auto-Heal Contingency (*Fortunate Fate*)** | `if (hasStatus('fortunate_fate')) heal(cl * 10)` | `ActiveStatusEffect.contingencyTrigger = { trigger: 'on_lethal_hp_threshold', healPerCl: 10, healCap: 150, cureConditionTags: [...] }` authored via `stat_bundle` / `contingency` spell effect unit. | **Yes** — any homebrew contingency spell can author its own trigger & heal/cure payload in JSON. |
| **Death Threshold Suppression (*Delay Death*)** | `if (hasStatus('delay_death')) return;` | `DND35E_RULE_KEY.SuppressHpDeathThreshold` (`ruleKey: "suppress_hp_death_threshold"`) + `spellDef.immediateReaction` (`triggerWindows: ['on_lethal_hp_threshold']`). | **Yes** — any spell/feat/item granting that `ruleKey` suppresses HP death threshold identically. |
| **Dischargeable Timed Buffs (*Visions of the Future*, *Divine Insight*)** | `if (effectId === 'divine_insight') bonus = Math.min(15, 5 + cl)` | `ActiveStatusEffect.dischargePayload = { triggerWindows, durationRoundsAfterDischarge, modifiers: [...] }` scaled cleanly at cast time via `SpellScalingFormula` (`baseValue + perCL`, `maxCap`). | **Yes** — any new dischargeable buff spell works purely via JSON `discharge_buff` unit. |
| **Spell Turning Pool (*Spell Turning*, *Holy Star*)** | `if (spellId === 'spell_turning') roll('1d4+6')` | `spell_turning_pool` effect unit (or `turnLevelsDice: "1d4+6"` / `"1d4+3"` on `stat_bundle` / modal mode) storing `remainingTurnLevels` on `ActiveStatusEffect`. | **Yes** — custom turning spells/items specify any dice formula in JSON. |
| **Slot Multiplication (*Triadspell*)** | `if (spellId === 'triadspell') slot.casts = 3` | Generic `spell_slot_multiply` `DnD35SpellEffectUnit` (`maxSpellLevel: 3, multiplier: 3`). | **Yes** — any homebrew slot-multiplying spell specifies `maxSpellLevel` & `multiplier` in JSON. |
| **Position Swap (*Protective Interposition*)** | `if (spellId === 'protective_interposition') swapPos()` | Generic `swap_positions` `DnD35SpellEffectUnit` (`provokesAoO: false, requireWillingAlly: true`). | **Yes** — any tactical swap spell/maneuver can reuse `swap_positions`. |
| **Modal Personal Spell (*Holy Star*)** | `if (hasStatus('holy_star')) addModes(...)` | Generic `modalSpellModes` / `activatedAbilities` with `toggleGroup` on `stat_bundle` / `spellDef.effectBundle`, emitting `stance:<group>:<mode>`-conditioned modifiers, turning pool, or ray action. | **Yes** — any modal timed spell projects onto stance chips automatically. |
| **Contact/Hit Discharging Item Buff (*Sacred Item*)** | `if (overlay.sourceId === 'sacred_item') ...` | Generic `ItemOverlayTriggerDescriptor` (`triggerType: 'touch_or_hit'`, `targetCondition`, `damageDice`, `damageType`, `saveType`, `onFailedSaveConditionId`, `revertsShapechanger`). | **Yes** — any holy/profane/alchemical contact ward works via JSON. |
| **Deity-Match Scaling & Immunity (*Recitation*, *Hand of the Faithful*)** | `if (spellId === 'recitation' && sameDeity) +3` | Generic relational tags `relation:same_deity`, `relation:different_deity`, `relation:wears_caster_holy_symbol` injected into `effectTags`; spells use standard `condition: { effectTagsAll: [...] }`. | **Yes** — any future deity-sensitive buff/ward works purely in JSON. |
| **Half Weapon Damage (*Sublime Revelry*)** | `if (hasStatus('sublime_revelry')) dmg = floor(dmg/2)` | `DND35E_RULE_KEY.HalvesWeaponDamage` (`ruleKey: "halves_weapon_damage"`) evaluated in `processDnD35eDamage` for `physical` / `melee` / `ranged` weapon damage instances. | **Yes** — any spell/template/stance halving weapon damage reuses this `ruleKey`. |
| **Slippery Ice/Grease Fields (*Ice Slick*, *Grease*)** | `if (fieldType === 'ice_slick' \|\| fieldType === 'field_grease')` | Declarative `slipperyBalanceDc?: number` on `spatial_field` unit & `FieldComponent`. | **Yes** — any slippery zone specifies its own Balance DC in JSON. |
| **Spell-Granted Breath (*Dragon Breath*)** | `if (hasStatus('dragon_breath')) ...` | Generic `grantedBreathModes?: DnD35BreathWeaponMode[]` on `ActiveStatusEffect` / `grant_breath_weapon` unit, merged into `resolveActorBreathWeaponModes`. | **Yes** — any breath-granting spell/item/elixir works via JSON. |

---

## 3. Cascading Effects Matrix (Rule #15)

| Change | Upstream (Callers, Producers, Data Authors) | Downstream (Consumers, Renderers, Validators, Saves) | Lateral (Mirrors, Sibling Content, Docs, Tests) |
| --- | --- | --- | --- |
| **198.1: `ImmediateReactionPolicy.mode` + `PendingReactionPrompt` + `AutoPauseReason`** | `TacticalDoctrineComponent`, `DnD35eSheetAttacksCol.tsx`, `immediate_reactions.ts`, `counterspell_interrupt.ts`, `lethal_interception.ts`, `skill_verb_helpers.ts`. | `GameState.pendingReactionPrompt` (save serialization), `AUTOPAUSE_REASON_LABELS`, `auto_pause.ts`, UI reaction prompt banner/modal, RTwP pause state. | `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`, existing immediate-reaction & counterspell tests. |
| **198.1: Lethal Interception (`Fortunate Fate` / `Delay Death` / `Diehard`) & Live-DAG `Lliira's Blessing`** | `processDnD35eDamage`, `onDnD35eStatusEffectExpired`, `evaluateVitalityStatus`, `hydrateEntityRoundActionBudget`, `onDnD35eActorTurnStart`. | `death.system.ts`, `EntityDamaged` events, combat messages/floating text, `DnD35ActionBudget` single-action disabled state. | `tests/dnd35e_combat_vitality*.test.ts`, `tests/phase51_phaseE5_vows_sanctified.test.tsx`. |
| **198.2: `Spell Turning`, `Triadspell` `remainingCasts`, `Protective Interposition` `swap_positions`, `Holy Star` modal stances, `Sacred Item` contact triggers, `Brilliant Energy` AC/target rules, Relational Deity tags** | `spell_cast_resolver.ts`, `spell_cast_helpers.ts`, `spell_cast_effects.ts`, `spell_subtarget.ts`, `spell_aura_resolver.ts`, `combat_exchange_pipeline.ts`, `retaliation_resolver.ts`, `weapon_profile_parser.ts`. | `StatusEffectsComponent` (turning levels & modal stances), `DnD35PreparedSlotEntry` (long-rest cleanup & hotbar count), `PositionComponent` spatial index updates, `stacking_engine.ts:87` AC calculation, `ItemComponent.itemOverlays`. | `spell_turning.json`, 9 new Track 6.1–6.2 spell JSONs, `system_content_spell_ids.ts`, `docs/SSOT_DND35E.md`. |
| **198.3: Active Spell `immunities`/`energyResistances` in DAG + pre-mitigation DAG lookup + `fast_healing` + `halves_weapon_damage` + spell breath modes + `slipperyBalanceDc` + multi-ray healing** | `evaluateDnD35eEntityDAGInternal` (and `areStatusEffectsStructurallyEqual` cache key!), `processDnD35eDamage`, `onDnD35eActorTurnStart`, `resolveActorBreathWeaponModes`, `resolveSlipperyFloorStepHazard`, `spell_cast_effects.ts`. | `mitigateIncomingDamage`, `saving_throw_resolver.ts`, `spell_cast_units.ts` (`save_or_die`), `dnd35e_ui_hotbar.ts`, `dnd35e_quickcast_model.ts`, character sheet defenses panel. | 4 updated legacy spells (`resist_energy`, `heroes_feast`, `holy_word`, `grease`), 19 new Track 6.3–6.4 spells, 2 new non-playable mount races (`pegasus`, `unicorn`), `system_content_spell_ids.ts`, `system_content_files.ts`, `scripts/run-validator.ts`. |
| **198.4: L20 Triel / Remi / Myn Benchmark Suite & SSOT/Doc Sync** | `tests/phase51_phaseF4_l20_benchmark.test.tsx` invoking live creation, level-up, combat, spell, maneuver, incarnum, psionics, breath, vow, and reaction entry points. | `bun test`, `./verify.sh` 8-stage pipeline, `scripts/map-codebase.ts`, `scripts/run-validator.ts`. | `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/MILESTONES.md`, `docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_*.md`. |

---

## 4. Sub-Milestone Implementation Details & Enhanced Code Snippets

---

### Sub-Milestone 198.1 (Phase F.1): Reactive Interception, Contingency Watchers & Dual-Mode Reaction UX

#### Step 198.1.1 — SPOC Types: `ImmediateReactionPolicy.mode`, `PendingReactionPrompt`, `AutoPauseReason`, Protocol Keys & Status Metadata
1. **`src/types/components/actor_components.types.ts`**:
   - Extend `ImmediateReactionTrigger` with `'on_lethal_hp_threshold' | 'on_skill_check' | 'on_any_save'`.
   - Add `ImmediateReactionPolicyMode = 'auto_trigger' | 'auto_pause_prompt' | 'pre_arm_next_roll'`.
   - Extend `ImmediateReactionPolicy` with `readonly mode?: ImmediateReactionPolicyMode | undefined; readonly preArmed?: boolean | undefined;` (defaulting omitted `mode` to `'auto_trigger'` for 100% backward compatibility).
   - Extend `ActiveStatusEffect` with optional serializable fields:
     ```ts
     export interface ActiveStatusContingency {
       readonly trigger: 'on_lethal_hp_threshold';
       readonly healPerCl?: number | undefined;
       readonly healCap?: number | undefined;
       readonly flatHeal?: number | undefined;
       readonly cureConditionIds?: ReadonlyArray<string> | undefined;
       readonly consumesStatus: boolean;
     }

     export interface ActiveStatusDischargePayload {
       readonly triggerWindows: ReadonlyArray<ImmediateReactionTrigger>;
       readonly durationRoundsAfterDischarge: number;
       readonly grantedModifiers: ReadonlyArray<{
         readonly targetStat: string;
         readonly value: number;
         readonly bonusType: string;
       }>;
       readonly grantedTags?: ReadonlyArray<string> | undefined;
       readonly actionCost: 'immediate' | 'free';
     }
     ```
     Attach `readonly contingency?: ActiveStatusContingency | undefined`, `readonly dischargePayload?: ActiveStatusDischargePayload | undefined`, `readonly dynamicEnergyResistances?: Readonly<Record<string, number>> | undefined`, `readonly remainingTurnLevels?: number | undefined`, and `readonly modalSpellId?: string | undefined` onto `ActiveStatusEffect`.
2. **`src/constants/autopause.constants.ts` & `src/types/game-state.types.ts`**:
   - Add `'reaction_opportunity'` to `AutoPauseReason` and `AUTOPAUSE_REASON_LABELS`:
     ```ts
     export type AutoPauseReason =
       | 'enemy_spotted'
       | 'nemesis_spotted'
       | 'low_health'
       | 'detrimental_status'
       | 'narrative'
       | 'reaction_opportunity';
     ```
   - Add generic Tier 1 `PendingReactionPrompt` & `PendingReactionOption` onto `GameState`:
     ```ts
     export interface PendingReactionOption {
       readonly optionId: string;
       readonly reactionKey: string;
       readonly label: string;
       readonly detail: string;
       readonly actionCost: 'immediate' | 'free';
       readonly kind: 'spell' | 'discharge_status' | 'pool_ability' | 'psionic' | 'counterspell';
       readonly spellId?: string | undefined;
       readonly classId?: string | undefined;
       readonly statusEffectId?: string | undefined;
       readonly poolId?: string | undefined;
     }

     export interface PendingReactionPrompt {
       readonly promptId: string;
       readonly reactorId: EntityId;
       readonly trigger: ImmediateReactionTrigger;
       readonly title: string;
       readonly summary: string;
       readonly options: ReadonlyArray<PendingReactionOption>;
       readonly deferredContext:
         | { readonly kind: 'lethal_damage'; readonly newHp: number; readonly killerId?: EntityId | undefined; readonly interaction?: InteractionChain | undefined }
         | { readonly kind: 'incoming_attack'; readonly attackerId: EntityId }
         | { readonly kind: 'incoming_save'; readonly saveType: 'fort' | 'ref' | 'will'; readonly dc: number }
         | { readonly kind: 'enemy_spell'; readonly casterId: EntityId; readonly spellId: string }
         | { readonly kind: 'skill_check'; readonly skillId: string; readonly dc: number };
     }
     ```
   - Add `readonly pendingReactionPrompt?: PendingReactionPrompt | undefined;` on `GameState`.
3. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`**:
   - Add to `DND35E_RULE_KEY`:
     - `SuppressHpDeathThreshold: 'suppress_hp_death_threshold'`
     - `DiehardConsciousWhileDying: 'diehard_conscious_while_dying'`
     - `HalvesWeaponDamage: 'halves_weapon_damage'`
     - `ReflectsTargetedSpells: 'reflects_targeted_spells'`
     - `IgnoreSnowIceDifficultTerrain: 'ignore_difficult_terrain:snow_ice'`
   - Add to `DND35E_TAG_PREFIX`:
     - `Relation: 'relation:'` (supporting `relation:same_deity`, `relation:different_deity`, `relation:wears_caster_holy_symbol`).

#### Step 198.1.2 — Lethal-HP Interception SPOC (`src/rulesets/dnd35e/combat/lethal_interception.ts`)
- Create cohesive module `src/rulesets/dnd35e/combat/lethal_interception.ts` (registered in `docs/ssot/ssot_dnd35e.json` at end of milestone):
  ```ts
  export interface LethalInterceptionResult {
    readonly state: GameState;
    readonly deathPrevented: boolean;
    readonly promptedForReaction: boolean;
    readonly resultingHp: number;
  }

  export function evaluateLethalDamageInterception(params: {
    readonly state: GameState;
    readonly entityId: EntityId;
    readonly newHp: number;
    readonly killerId?: EntityId | undefined;
    readonly interaction?: InteractionChain | undefined;
    readonly defenderDag?: DnD35EntityDAGResult | undefined;
  }): LethalInterceptionResult
  ```
- Execution order inside `evaluateLethalDamageInterception`:
  1. **Active Contingency Watcher (*Fortunate Fate*):** Scan `StatusEffectsComponent.activeEffects` for an entry with `contingency?.trigger === 'on_lethal_hp_threshold'`. Compute `healAmount = contingency.flatHeal ?? Math.min(contingency.healCap ?? 150, (contingency.healPerCl ?? 10) * (effect.casterLevel ?? 1))`. Cure listed conditions (`blinded`, `confused`, `dazed`, `dazzled`, `deafened`, `diseased`, `exhausted`, `fatigued`, `nauseated`, `sickened`, `stunned`), apply healing via `applyDnD35eHealingToActor`, remove the contingency status effect if `consumesStatus`, log & float `FORTUNATE FATE +<N> HP`, and return `{ deathPrevented: true, promptedForReaction: false, resultingHp }`.
  2. **Already-Active Death-Threshold Suppression (*Delay Death*):** Check `defenderDag?.ruleOverrides` for `DND35E_RULE_KEY.SuppressHpDeathThreshold === true`. If active, log `Death delayed while <status> persists!` and return `{ deathPrevented: true, promptedForReaction: false, resultingHp: newHp }`.
  3. **Armed Off-Turn Immediate Spell (*Delay Death* via `reactionPolicies`):** Scan caster's prepared/spontaneous spells with `castingTime === 'immediate'` and `immediateReaction.triggerWindows.includes('on_lethal_hp_threshold')`. Check `doctrine.reactionPolicies[policyKey]` (and off-turn `canUseOffTurnImmediateAction`):
     - If `mode === 'auto_trigger'` (or `preArmed === true`): spend off-turn Immediate Action + spell slot, apply the spell's `stat_bundle` (`suppress_hp_death_threshold`) onto `entityId`, and return `{ deathPrevented: true, promptedForReaction: false, resultingHp: newHp }`.
     - If `mode === 'auto_pause_prompt'` and `entityId` is player-controlled: set `GameState.paused = true` (in RTwP) and populate `GameState.pendingReactionPrompt` with `deferredContext: { kind: 'lethal_damage', newHp, killerId, interaction }`, returning `{ deathPrevented: true, promptedForReaction: true, resultingHp: newHp }` (death is deferred until `resolvePendingReactionPrompt` commits Accept or Decline!).
- **Expiry Re-Check (`src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts`)**:
  - In `onDnD35eStatusEffectExpired`, after removing expired status effects and revoking modifiers, re-evaluate `evaluateVitalityStatus` when the expired effect granted `suppress_hp_death_threshold` (or when `fighter.hp <= deathHpThreshold`). If `vitality.status === 'dead'` and no remaining `suppress_hp_death_threshold` override is active, attach `ComponentType.Death` immediately and log `<Name> succumbs as Delay Death expires!`.
- **Diehard Interaction (`damage_vitality.ts` & `dnd35e_turn_budget.ts`)**:
  - Extend `evaluateVitalityStatus(..., options?: { readonly suppressDeathThreshold?: boolean; readonly hasDiehard?: boolean })`:
    - When `suppressDeathThreshold` is `true`, HP `<= deathHpThreshold` does NOT return `'dead'`; instead returns `'disabled'` if `hasDiehard` (conscious, single action only) or `'dying'` otherwise.
    - `public/data/rulesets/dnd35e/feats/diehard.json` (verify/add `ruleKey: "diehard_conscious_while_dying"` if absent).

#### Step 198.1.3 — Dischargeable Buffs (*Visions of the Future*, *Divine Insight*), Skill-Check SPOC & `Lliira's Blessing` Live-DAG Fix
1. **Unified Discharge Helper in `src/rulesets/dnd35e/combat/immediate_reactions.ts`**:
   - Add `tryDischargeActiveStatusReaction(state, actorId, trigger, options?: { readonly skillId?: string })`:
     - Inspects `StatusEffectsComponent.activeEffects` for entries with `dischargePayload?.triggerWindows.includes(trigger)`.
     - Reads `doctrine.reactionPolicies['status:' + effect.effectId]` (or `preArmed === true`).
     - Under `auto_trigger` or `pre_arm_next_roll` (when `preArmed`), consumes the `actionCost` (`immediate` off-turn or `free`), applies `dischargePayload.grantedModifiers` (timed for `durationRoundsAfterDischarge` rounds or consumed on current roll if `0`), expires the dormant buff, clears `preArmed`, and returns `{ state, triggered: true, bonusModifiers, bonusTotal }`.
     - Under `auto_pause_prompt` for player, pauses RTwP and creates `GameState.pendingReactionPrompt`.
   - Extend `evaluateOffTurnImmediateReactions` (`before_melee_attack`, `before_any_attack`, `on_any_save`, `on_will_save`, `on_incoming_psionic_or_spell`) and `counterspell_interrupt.ts` to respect `policy.mode` (`auto_trigger` vs `auto_pause_prompt` vs `pre_arm_next_roll`) and share `resolvePendingReactionPrompt(state, chosenOptionId | 'decline')`.
2. **Stateful Skill-Check SPOC (`src/rulesets/dnd35e/skills/skill_verb_helpers.ts`)**:
   - Export `resolveActorSkillCheckWithReactions(state, actorId, skillId, dc, takeMode, effectTags, forcedD20)`:
     - Calls `tryDischargeActiveStatusReaction(state, actorId, 'on_skill_check', { skillId })`.
     - Passes any discharged insight modifiers (e.g. *Divine Insight* `+(5+CL) max +15`) directly into `evaluateActorSkillCheck` and returns `{ state: updatedState, check, dndData, triggeredSkillTrickIds, dischargedEffectIds }`.
   - Route `floor_hazard_resolver.ts` (`resolveSlipperyFloorStepHazard` Balance check) and `dungeon_skill_verbs.ts` / `social_combat_skill_verbs.ts` through `resolveActorSkillCheckWithReactions` so *Divine Insight* works automatically on Balance, Search, Disable Device, Diplomacy, Intimidate, Knowledge, etc.
3. **`Lliira's Blessing` Live-DAG Retry Fix (`saving_throw_resolver.ts` + `dnd35e_lifecycle_adapter.ts`)**:
   - Update `processPendingSaveRetryOnTurnStart(state, actorId, liveSaveTotals?: Readonly<Record<'fort' | 'ref' | 'will', number>>)` so when `liveSaveTotals` is supplied (passed by `onDnD35eActorTurnStart` from `evaluateDnD35eEntityDAG(state, actorId)?.dagResult.saves`), the retry uses `liveSaveTotals[entry.saveType]` directly instead of `baseSaves + abMod + 0`!
4. **UI Reaction Policy Mode Controls (`src/rendering/ui/cartridges/dnd35e/DnD35eSheetAttacksCol.tsx` + reaction prompt overlay)**:
   - Update reaction policy cards to allow toggling both Trigger Window AND Mode (`Auto` / `Prompt` / `Pre-Arm`), plus show active dischargeable buffs (*Visions of the Future*, *Divine Insight*) and immediate spells (*Delay Death*) with a 1-click **Pre-Arm Next Roll** chip.
   - Render a clean non-blocking prompt overlay when `state.pendingReactionPrompt` is defined (Accept option buttons + Decline button dispatching `resolvePendingReactionPrompt`).
5. **198.1 Tests:** `tests/phase51_phaseF1_reactive_interception.test.tsx` verifying *Fortunate Fate* lethal interception, *Delay Death* below `-10` + *Diehard* consciousness + death on expiry, *Visions of the Future* immediate discharge (`+floor(CL/2)` insight saves/dodge AC), *Divine Insight* `Pre-Arm Next Roll` skill discharge (`+(5+CL) max +15`), `Auto-Pause & Prompt` deferred continuation in RTwP & TB, and *Lliira's Blessing* retry using live DAG save bonuses.

---

### Sub-Milestone 198.2 (Phase F.2): Track 6.1 & 6.2 Engine Primitives & Spells

#### Step 198.2.1 — Real `Spell Turning` Level-Pool SPOC (`src/rulesets/dnd35e/magic/spell_turning.ts`)
- Create `src/rulesets/dnd35e/magic/spell_turning.ts` implementing SRD *Spell Turning* (`PHB p. 282`):
  ```ts
  export interface SpellTurningOutcome {
    readonly state: GameState;
    readonly outcome: 'none' | 'reflected_full' | 'partial_turn' | 'resonance_field';
    readonly newTargetId: EntityId;
    readonly partialFailureChancePercent?: number | undefined;
    readonly levelsConsumed: number;
  }

  export function evaluateSpellTurningInterception(params: {
    readonly state: GameState;
    readonly casterId: EntityId;
    readonly targetId: EntityId;
    readonly spell: DnD35SpellDefinition;
    readonly effectiveSpellLevel: number;
    readonly forcedResonanceRoll?: number | undefined;
  }): SpellTurningOutcome
  ```
- Eligibility (strictly SRD): only applies when `spell.range !== 'touch'` and `spell.aoeShape === 'single'` (targeted single-creature non-touch spells; area spells and touch spells are NOT turned).
- Pool lookup: finds active `StatusEffect` on `targetId` with `(remainingTurnLevels ?? 0) > 0` (also respecting active modal stance condition if `modalRequiredStanceTag` is present — e.g. *Holy Star* Mode 1!).
- Resolution:
  - **Turning vs. Turning Resonance:** If both caster and target have active spell turning, roll percentile resonance (SRD: 01–70 spell drained, 71–80 affects both equally, 81–97 turning fields cancel, 98–100 rift/negated).
  - **Full Turn (`remainingTurnLevels >= effectiveSpellLevel`):** Deduct `effectiveSpellLevel` from `remainingTurnLevels` (expiring status if `remainingTurnLevels === 0` and `expireWhenDepleted`), redirect `targetId = casterId`, log reflection.
  - **Partial Turn (`0 < remainingTurnLevels < effectiveSpellLevel`):** Compute SRD proportional deflection chance `Math.floor((remainingTurnLevels / effectiveSpellLevel) * 100)%`; deplete remaining levels; either reflect or let spell land.
- Wire into `executeDnD35eSpellCast` (`spell_cast_resolver.ts`) right before per-target SR/save resolution!

#### Step 198.2.2 — `Triadspell` (`remainingCasts`), `Protective Interposition` (`swap_positions`), & `Holy Star` (Personal Modal Spell Stances)
1. **Multi-Cast Prepared Slots (`dnd35e.types.ts`, `spell_cast_helpers.ts`, `spellbook_slots.ts`, `spell_subtarget.ts`, `dnd35e_ui_hotbar.ts`, `spell_cast_effects.ts`)**:
   - Add `readonly remainingCasts?: number | undefined;` onto `DnD35PreparedSlotEntry`.
   - In `expendCasterSpellSlot`:
     ```ts
     const prevSlot = hydratedSlots[targetIdx]!;
     const currentCasts = prevSlot.remainingCasts ?? 1;
     if (currentCasts > 1) {
       hydratedSlots[targetIdx] = {
         ...prevSlot,
         remainingCasts: currentCasts - 1,
         castTimestampTurn: state.globalTurn
       };
     } else {
       const { remainingCasts: _cleared, ...restSlot } = prevSlot;
       hydratedSlots[targetIdx] = {
         ...restSlot,
         expended: true,
         castTimestampTurn: state.globalTurn
       };
     }
     ```
   - In `reconcilePreparedSlots` / long rest reset: strip `remainingCasts` cleanly when refreshing slots.
   - In `dnd35e_ui_hotbar.ts`: accumulate `s.remainingCasts ?? 1` into `grp.count`.
   - Add `spell_slot_multiply` unit to `DnD35SpellEffectUnitSchema` (`maxSpellLevel`, `multiplier`, `requirePrepared: true`): targets caster's chosen prepared slot (`subTarget.kind === 'spell_choice'`) of level `<= maxSpellLevel` and sets `remainingCasts = multiplier`.
2. **Tactical Position Swap (`swap_positions` unit in `spell_system.types.ts` & `spell_cast_effects.ts`)**:
   - Add `{ type: 'swap_positions', unitId, requireWillingAlly: boolean, provokesAoO: boolean }`.
   - Atomically swaps `PositionComponent` `(x, y, z)` between `casterId` and `targetId` (verifying both footprints fit at destination tiles and updating spatial index cleanly via `addComponent`), provoking zero AoOs.
3. **Personal Modal Spell Stances (*Holy Star*)**:
   - Extend `DnD35SpellDefinition.effectBundle` / `stat_bundle` support in `dnd35e_dag_adapter.ts` and `dnd35e_ui_adapter.ts` / `dnd35e_ui_hotbar.ts`:
     - When an actor has an active timed spell `StatusEffect` whose `spellDef.effectBundle?.activatedAbilities` (or `stat_bundle.effectBundle.activatedAbilities`) declare a `toggleGroup`, project those options into `buildActorStanceModes` AND emit `stance:<toggleGroup>:<activeModeId>` into `mergedSelfTags` (defaulting to `isDefaultInGroup` when unset).
     - Any `activatedAbility` with a `rangedTouchRay` action payload (e.g. *Holy Star* Mode 3 *Fire Bolt*: 90-ft ranged touch ray `1d6/2 CL max 10d6` fire, usable once per round while in Mode 3) projects onto `buildActorHotbarSlots` while that mode is active!

#### Step 198.2.3 — `Sacred Item` (`ItemOverlayTriggerDescriptor`), `Brilliant Aura` (`brilliant_energy`), & `Hand of the Faithful` (Relational Deity Tags)
1. **Item-Overlay Contact/Hit Discharge (`item_components.types.ts`, `combat/item_overlay_triggers.ts`, `combat_exchange_pipeline.ts`, `retaliation_resolver.ts`)**:
   - Extend `ItemOverlayTriggerDescriptor` with optional declarative payload:
     ```ts
     export interface ItemOverlayTriggerDescriptor {
       readonly triggerType: 'touch_or_hit';
       readonly targetTagsAny: ReadonlyArray<string>;
       readonly targetCondition?: EntityTagCondition | undefined;
       readonly charges: number;
       readonly damageDice?: string | undefined;
       readonly damageType?: string | undefined;
       readonly saveType?: 'fort' | 'ref' | 'will' | undefined;
       readonly saveDc?: number | undefined;
       readonly onFailedSaveConditionId?: string | undefined;
       readonly onFailedSaveDurationRounds?: number | undefined;
       readonly revertsShapechanger?: boolean | undefined;
     }
     ```
   - Create `resolveItemOverlayContactTriggers(state, itemEntityId, holderId, contactingEntityId, contactingSelfTags, interaction)` that checks `matchesEntityTagCondition`, rolls `damageDice` (e.g. `min(10, CL)d4` positive energy computed at cast time into `damageDice: "${Math.min(10, cl)}d4"`), queues damage, rolls Will save via `resolveActorSavingThrow` if `saveType` set, decrements `charges` (removing overlay at 0), and logs cleanly.
   - Invoke from `combat_exchange_pipeline.ts` Phase 3 (weapon hit) AND `retaliation_resolver.ts` Phase 4 (when a hostile creature strikes someone wearing imbued armor/shield).
2. **`Brilliant Energy` Full Wiring (`combat_exchange_pipeline.ts` & `spell_cast_effects.ts`)**:
   - In `combat_exchange_pipeline.ts`:
     - If `bypassTags.includes('brilliant_energy')`:
       1. Check if defender is `type:undead`, `type:construct`, or inanimate `Structural`: brilliant energy passes harmlessly through nonliving matter -> log miss / 0 damage and return early (`hit: false`).
       2. Otherwise, evaluate defender AC via `evaluateDnD35eEntityDAG(runningState, defenderId, { targetTags: attackerSelfTags, effectTags: ['brilliant_energy'] })` so `stacking_engine.ts:87` strips armor & shield bonuses while keeping Dex, deflection, natural armor, and Exalted AC!
3. **Relational Caster-vs-Target Deity Tags (`spell_cast_helpers.ts`, `spell_cast_effects.ts`, `spell_aura_resolver.ts`, `dnd35e_lifecycle_adapter.ts`)**:
   - Create `buildCasterTargetRelationalTags(state, casterId, targetId)`:
     - Compares `casterDnd.deityId` and `targetDnd.deityId`:
       - Same non-empty deity -> `['relation:same_deity']`
       - Different / missing deity -> `['relation:different_deity']`
     - Checks if target carries/equips a holy symbol matching caster's deity (item tag `holy_symbol` + `deity:<casterDeityId>` or `holy_symbol:<casterDeityId>`) -> adds `'relation:wears_caster_holy_symbol'`.
   - Inject these tags into `effectTags` during `stat_bundle` modifier application (*Recitation*: `+3 luck` if `relation:same_deity`, else `+2 luck`) and `spatial_field` aura entry/turn-start save checks (*Hand of the Faithful*: skips if `relation:same_deity` or `relation:wears_caster_holy_symbol`; else Fort save vs `stunned` 1 rd).
4. **Author All 9 Track 6.1–6.2 Spell JSONs & Register in `SPELL_IDS`:**
   - `fortunate_fate.json`, `delay_death.json`, `triadspell.json`, `protective_interposition.json`, `holy_star.json`, `visions_of_the_future.json`, `sacred_item.json`, `brilliant_aura.json`, `hand_of_the_faithful.json`.
5. **198.2 Tests:** `tests/phase51_phaseF2_track6_1_6_2_spells.test.ts` testing every primitive & all 9 spells through live `executeDnD35eSpellCast` and combat pipelines.

---

### Sub-Milestone 198.3 (Phase F.3): Track 6.3 & 6.4 Engine Primitives, Remaining Spells & Legacy Spell Fixes

#### Step 198.3.1 — Active Spell Immunities & Dynamic Energy Resistances in DAG + Damage Mitigation
1. **`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`**:
   - In `areStatusEffectsStructurallyEqual`: also compare `dynamicEnergyResistances` and `remainingTurnLevels` so DAG cache invalidates accurately.
   - In `evaluateDnD35eEntityDAGInternal` (alongside `statusSpellRuleOverrides`, lines 717–731):
     ```ts
     const statusSpellImmunities: string[] = [];
     const statusSpellEnergyResistances: Record<string, number> = {};
     for (const activeEffect of statusComp?.activeEffects ?? []) {
       if (activeEffect.duration <= 0 && activeEffect.isPermanent !== true) continue;
       const spellDef = sysContent?.spells?.[activeEffect.effectId];
       const bundles: DnD35EffectBundle[] = [];
       if (spellDef?.effectBundle) bundles.push(spellDef.effectBundle);
       for (const unit of spellDef?.effectUnits ?? []) {
         if (unit.type === 'stat_bundle') bundles.push(unit.effectBundle);
       }
       for (const b of bundles) {
         statusSpellRuleOverrides.push(...b.ruleOverrides);
         statusSpellImmunities.push(...b.immunities);
         for (const [elem, val] of Object.entries(b.energyResistances ?? {})) {
           statusSpellEnergyResistances[elem] = Math.max(statusSpellEnergyResistances[elem] ?? 0, val);
         }
       }
       for (const [elem, val] of Object.entries(activeEffect.dynamicEnergyResistances ?? {})) {
         statusSpellEnergyResistances[elem] = Math.max(statusSpellEnergyResistances[elem] ?? 0, val);
       }
     }
     ```
   - Merge `statusSpellImmunities` into `mergedImmunities` and take `Math.max` per element across `dndData.energyResistance`, `itemContrib`, `incarnumContrib`, and `statusSpellEnergyResistances` into `mergedDndData.energyResistance`!
2. **`src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`**:
   - Move `const defenderDag = evaluateDnD35eEntityDAG(nextState, entityId);` **before** the `damageComp.instances` loop!
   - Pass `defenderDag?.dndData.immunities ?? defenderData.immunities` and `resolveEffectiveEnergyResistance(defenderDag?.dndData ?? defenderData)` into `mitigateIncomingDamage`.
   - Enforce `DND35E_RULE_KEY.HalvesWeaponDamage` (*Sublime Revelry*): when active and a damage instance carries `'melee'` or `'ranged'` + `'physical'`, halve `inst.amount` via `dndFloor(rawDamage / 2)` before mitigation!
3. **`src/rulesets/dnd35e/magic/spell_cast_units.ts` (`save_or_die`)**:
   - Check `targetDag?.dndData.immunities` for `DND35E_IMMUNITY_KEY.DeathEffects` before applying death so *Death Ward* & *Mass Death Ward* genuinely block death spells!
4. **Dynamic CL-Scaled Chosen-Element Resistance (`spell_cast_effects.ts`)**:
   - Add generic `energy_resistance_buff` (or `chosenEnergyResistance` scaling config `{ tiers: [{ minCl: 1, value: 10 }, { minCl: 7, value: 20 }, { minCl: 11, value: 30 }] }` on `stat_bundle`) so *Resist Energy* and *Mass Resist Energy* compute `10 / 20 / 30` at cast time for the chosen element (`subTarget` / default `'fire'`) and persist `dynamicEnergyResistances: { [element]: value }` onto the `ActiveStatusEffect`.

#### Step 198.3.2 — Fast Healing, Spell-Granted Breath Modes, Slippery Fields, Multi-Ray Healing & Ongoing Fire Burn
1. **Turn-Start Fast Healing SPOC (`dnd35e_lifecycle_adapter.ts`)**:
   - In `onDnD35eActorTurnStart`: sum `fast_healing` via `resolveTypedModifiersWithBreakdown(dag.statModifiers.filter(m => m.targetStat === 'fast_healing'), { selfTags })`. If `fastHealTotal > 0` and actor is alive (`fighter.hp > deathHpThreshold`), heal via `applyDnD35eHealingToActor` and set `isStable: true` if previously dying!
2. **Spell-Granted Breath Modes (`dragon_tier_effects.ts` + `spell_cast_effects.ts` + `dnd35e_ui_hotbar.ts`)**:
   - Add optional `grantedBreathModes?: ReadonlyArray<DnD35BreathWeaponMode>` onto `ActiveStatusEffect` and a declarative `grant_breath_weapon` spell effect unit (`modes`, CL-scaled dice `min(10, floor(CL / 2))d8`, `rechargeDice: '1d4'`).
   - Update `resolveActorBreathWeaponModes(dndData, sysContent, statusComp?)` to append active status-granted breath modes so *Dragon Breath* reuses 100% of `breath_weapon_resolver.ts` (including Quickcast, Hotbar, save DC, recharge clock, and meta-breath feats!).
3. **Declarative `slipperyBalanceDc` (`world_components.types.ts`, `spell_system.types.ts`, `spell_cast_effects.ts`, `floor_hazard_resolver.ts`)**:
   - Add `readonly slipperyBalanceDc?: number | undefined` to `FieldComponent` and `spatial_field` unit schema.
   - Update `resolveSlipperyFloorStepHazard` to check `activeFields.find((f) => f.field.slipperyBalanceDc !== undefined)` first, falling back to legacy `'grease'` / `'marbles'` / `'ice'` / `'frozen_surface'` / `'marbles_hazard'` item tags — and route the Balance roll through `resolveActorSkillCheckWithReactions`.
4. **Multi-Ray `healing` Unit & Ongoing Catch-on-Fire Rider (`spell_system.types.ts`, `spell_cast_effects.ts`)**:
   - Extend `healing` unit with optional `projectileCountScaling` + `requiresRangedTouchForHostile` so *Irian's Light* fires `1 + floor((CL-3)/4)` (max 3) rays dealing `2d8` positive energy to undead (ranged touch) or healing `2d8` HP to living allies.
   - Extend `damage` unit with optional `ongoingBurnOnFailedSave: { readonly saveType: 'ref'; readonly damageDice: string; readonly durationRounds: number; readonly statusId: string }` (reusing `processTurnStartBreathAndOngoingEffects` / ongoing burn tick in `dnd35e_lifecycle_adapter.ts`) so *Lava Missile* applies `1d6` fire/rd catch-on-fire cleanly.

#### Step 198.3.3 — Author 19 Remaining Track 6.3–6.4 Spells + 2 Mount Races + 4 Legacy Spell Fixes
- **19 New Spell JSONs** (registered in `SPELL_IDS`):
  - Track 6.3 (13): `elation.json`, `recitation.json`, `lesser_holy_transformation.json`, `righteous_wrath_of_the_faithful.json`, `dragon_breath.json`, `mass_lesser_vigor.json`, `sublime_revelry.json`, `snowshoes.json`, `delay_disease.json`, `delay_poison.json`, `mass_resist_energy.json`, `superior_resistance.json`, `mass_death_ward.json`.
  - Track 6.4 (6): `ice_slick.json`, `lava_missile.json`, `shivering_touch.json`, `irians_light.json`, `divine_insight.json`, `valiant_steed.json`.
- **2 New Non-Playable Summon Races** (registered in `system_content_files.ts`, `isPlayableRace: false`):
  - `public/data/rulesets/dnd35e/races/pegasus.json` (4 HD Large Magical Beast, Fly 120 ft, 2 hooves + bite).
  - `public/data/rulesets/dnd35e/races/unicorn.json` (4 HD Large Magical Beast, horn + 2 hooves, immunities to poison/charm/compulsion).
- **4 Legacy Spell Fixes**:
  - `resist_energy.json`: chosen-element `10/20/30` CL-scaled `dynamicEnergyResistances`.
  - `heroes_feast.json`: `invertsForUndead: false`, multi-ally burst radius (`30 ft`), disease/nausea cure.
  - `holy_word.json`: add `levelByDomain: { good: 7 }`.
  - `grease.json`: add `slipperyBalanceDc: 15` on `spatial_field`.
- **198.3 Tests:** `tests/phase51_phaseF3_track6_3_6_4_spells.test.ts` validating all 19 new spells, both summon mounts, and all 4 patched legacy spells via live pipelines.

---

### Sub-Milestone 198.4 (Phase F.4): End-to-End Level-20 Triel / Remi / Myn Benchmark Suite & Final Verification

1. **Authentic Rule #22 Live-Pipeline Test Suite (`tests/phase51_phaseF4_l20_benchmark.test.tsx`)**:
   - **Triel Fitheaben (Level 20):** Built chronologically from Level 1 via `applyCharacterCreationToPlayer` + 19 `applyLevelUpToActor` steps (`Cloistered Cleric` + `Ordained Champion` + `Knight of the Raven` + `Sanctified One` + `Ruby Knight Vindicator` + `Crusader`), real equipped items (including dual Nightstick non-stacking check, Metamagic Rod, Holy Symbol), real prepared spellbook, maneuvers, *Shape Soulmeld (Blink Shirt)*, and active vows/exalted feats. Asserts:
     - Exact BAB, HD, saves, AC triplet, dual turning pools (Lightbringer Destroy Undead + KotR Turn Undead), Nightstick non-stacking, DMM Persist/Quicken, spontaneous War/Sun/Good domain casting, Crusader Steely Resolve buffer + Furious Counterstrike, *Blink Shirt* teleport.
     - Live casting & resolution of flagship Track 6 combos: *Fortunate Fate* lethal save, *Delay Death* + *Diehard* survival below `-10` HP, *Visions of the Future* & *Divine Insight* immediate/pre-arm discharge, *Triadspell* 3x cast, *Holy Star* modal switches + *Spell Turning* bounce, *Brilliant Aura* bypassing plate armor while keeping Exalted AC, *Recitation* same-deity `+3` luck, *Righteous Wrath of the Faithful* non-stacking with *Haste*, *Mass Lesser Vigor* fast healing, *Sublime Revelry* weapon-damage halving, *Valiant Steed* Pegasus summon, and *Lliira's Blessing* live-DAG save retry.
   - **Remi (Celestial Raven Harrier):** Bound via live KotR Harrier progression; asserts Celestial template (`SR = HD + 5`, resistances, Smite Evil), Harrier *Harry* swift `-2 AC` debuff, and synced companion stats.
   - **Myn (RAW-Legal Sanctified/Phrenic Dragon Cohort):** Bound to Triel via *Dragon Cohort* (`-3 ECL`); asserts full Dragon RHD + template + OA Monk + Totemist progression, *Vow of Poverty* / *Vow of Nonviolence* / *Vow of Peace* invariants, Multi-Mode Breath Weapon + *Entangling Exhalation* + *Burst of Blinding Power*, Phrenic PLA transparency + immediate defenses, and Preact SSR UI rendering of sheet/Quickcast/reaction prompt!
2. **Full 8-Stage Verification & Documentation/SSOT Sync:**
   - Update `docs/ssot/ssot_console.json` & `docs/ssot/ssot_dnd35e.json` for new modules (`lethal_interception.ts`, `spell_turning.ts`, `item_overlay_triggers.ts`), run `bun scripts/map-codebase.ts` to regenerate `docs/SSOT_*.md`.
   - Sync `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, and mark Milestones `198.1`–`198.4` complete in `docs/MILESTONES.md`.
   - Execute full `./verify.sh` across all 8 stages (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `vite build`, `scripts/run-validator.ts`) and verify 0 errors!
