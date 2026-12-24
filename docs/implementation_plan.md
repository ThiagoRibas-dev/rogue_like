# Milestone 237 — Core 11 PHB Classes Parity — Implementation Plan (Phase 2)

**Goal:** Achieve full D&D 3.5e SRD mechanical parity across all 11 PHB base classes (`barbarian`, `bard`, `cleric`, `druid`, `fighter`, `monk`, `paladin`, `ranger`, `rogue`, `sorcerer`, `wizard`), resolve all **134 automated M237 parity findings** and **8 hidden bugs**, evict hardcoded Rage math from `.ts` in favor of declarative JSON primitives, and verify through authentic live-pipeline tests and `./verify.sh` (all 8 stages).

---

## 1. Re-Evaluated Generalizations Against Concrete Design (Phase 2 Checklist #1)

| Primitive | Concrete Type / Schema Contract | Reuse Contract | Explicit Non-Goals |
| --- | --- | --- | --- |
| **Weekly Resource Refresh (`'weekly'`)** | Tier 1 `ResourceRefreshCycle` union (`actor_components.types.ts:762`) + `ecs_lifecycle.ts:286` (`currentDay - lastRefreshedDay >= 7`) + `world_time_skip.ts:414` + `rest_recovery.ts:342` + Tier 2 `DnD35ResourcePoolDescriptorSchema.refreshCycle`. | Any pool or charge-bearing status across any ruleset or mod can declare `refreshCycle: 'weekly'` and refresh strictly once every 7 in-game calendar days via `lastRefreshedDay`. | No arbitrary cron/calendar date schedules or lunar phases. |
| **Post-Status Expiry Follow-Up Condition** | Tier 1 `ActiveStatusEffect` & `ActiveStatusEffectMetadata`: optional `onExpireConditionId?: string`, `onExpireDurationRounds?: number`, `onExpireSuppressedByTags?: ReadonlyArray<string>`. Tier 2 `status_buff` schema forwards them; `onDnD35eStatusEffectExpired` (`dnd35e_active_effects.ts`) applies the condition on natural expiry unless suppressed by selfTags. | Any timed buff/burnout ability (Barbarian Rage → `fatigued`, Druidic Avenger Rage, future Frenzy/Haste burnout in M238–M241) declares its hangover purely in JSON. | Never fires on `replaceExisting` refresh (only when `status_tick.ts` or natural duration expiry fires `onStatusEffectExpired`). Does NOT couple Tier 1 status ticker to D&D condition enums. |
| **Class-Feature `damageReduction`, `creatureTypeOverride`, `grantedSubtypes`, `milestoneOfFeatureId`** | Tier 2 `DnD35ClassFeatureDetailSchema` (`effect_system.types.ts:1386`): optional `damageReduction`, `creatureTypeOverride`, `grantedSubtypes`, `milestoneOfFeatureId`. Folded in `dnd35e_dag_adapter.ts` & `semantic_tags.ts`. | Serves Barbarian DR `1/-..5/-`, Monk Perfect Self (DR `10/magic` + `outsider` / `native`), Rogue `sneak_attack_2d6..10d6` milestones, and future M238–M239 classes (Dwarven Defender, Dragon Disciple, Dread Necromancer). | DRs overlap (best applies via `resolveEffectiveDamageReduction` SPOC), never auto-stacked additively. `creatureTypeOverride` is Horizon-3 projected without destructively erasing base race `creatureType` in `levelHistory`. |
| **Level-Gated `RuleOverride` (`minClassLevel`)** | Tier 2 `DnD35RuleOverrideEntrySchema`: optional `minClassLevel?: number`. Checked inside `collectActiveClassAndDomainRuleOverrides` (`ledger_modifiers.ts:339`) against `track.levels`. | Enables Monk `unarmed_strike` (`1d6 → 1d8 → 1d10 → 2d6 → 2d8 → 2d10`) and any future level-tiered rule override without inventing synthetic feature IDs or `.ts` lookup tables. | Does not introduce arbitrary formula evaluation on string rule values. |
| **Linear `class_level` Modifier Formula** | Tier 2 `DnD35ModifierValueFormulaSchema`: add `kind: 'class_level'` (`classId?: string`, `multiplier`, `flatOffset`, `min?`, `maxCap?`) resolved in `dynamic_formulas.ts:286`. | Drives Monk `diamond_soul` (`SR = 10 + monk level`), Bard `bardic_knowledge` (`bard level`), and any future linear class-level modifier (including epic L21+ scaling). | Stepped progressions (`inspire_courage`, `flurry_of_blows` penalty) continue using existing `level_matrix`. |
| **Unarmed-Only DR Bypass (`unarmed_bypass:`)** | Tier 2 `DND35E_TAG_PREFIX.UnarmedBypassPrefix = 'unarmed_bypass:'` (`protocol_keys.constants.ts`), consumed in `attack_routine.ts:445` ONLY when `!wpn.isArmed`. | Drives Monk Ki Strike (`magic`, `lawful`, `adamantine`) and any future unarmed-only class/feat/item without leaking bypass onto held manufactured weapons. | Does not alter existing `weapon_bypass:` (which remains weapon-wide). |
| **HP-Bank Pool Healing (`multiplyClassLevelByAbilityMod` + `consumeActualHealedAmount` + `targetMode`)** | Tier 2 `DnD35ResourcePoolDescriptorSchema`: optional `multiplyClassLevelByAbilityMod?: boolean` (`max = floor(perClassLevel * L) * max(0, abilityMod)`). `self_heal` poolAction: optional `consumeActualHealedAmount?: boolean`, `targetMode?: 'self' | 'self_or_chosen_ally'`, `rangeFt?: number`. | Drives Paladin `lay_on_hands` (`L × CHA` HP bank, self or adjacent ally) and Monk `wholeness_of_body` (`2 × L` HP bank, self) with exact partial-draw consumption. | Does not change existing 1-charge-per-use `self_heal` pools (`consumeActualHealedAmount` defaults to `false`). |
| **Melee Save-or-Effect Pool Action (`melee_save_or_effect`)** | Tier 2 `DnD35PoolActionDescriptorSchema`: new `kind: 'melee_save_or_effect'` (`rangeFt`, `requireUnarmed`, `saveType`, `dcBase`, `dcLevelSource`, `dcLevelDivisor`, `dcClassId`, `dcAbility`, `effectKind: 'death' | 'condition'`, `conditionId?`, `durationRounds?`, `effectTags`, `targetCondition?`). | Drives Monk `quivering_palm` (`1/week`, Fort DC `10 + floor(monk/2) + WIS` or die, crit/construct/undead/ooze/plant/incorporeal immune) and future M238–M239 melee save-or-die/condition abilities (Assassin Death Attack, etc.). | Uses `resolveActorSavingThrow` SPOC so Evasion/Mettle/rerolls/immunities work automatically. |
| **SLA `casterLevelDivisor` + `status_buff` `sameSourceStackKey` & `fuelPoolTag` Fixes** | Tier 2 `cast_sla_spell`: optional `casterLevelDivisor?: number` (`Math.max(1, Math.floor(rawCl / divisor))`). `pool_ability_resolver.ts`: forward `sameSourceStackKey`, `stackWithSameTypeGroup`, `capByActorMetric` in `status_buff` & `aoe_ally_buff`; fallback `poolAction.alternatePoolTag ?? entry?.fuelPoolTag` for `status_buff`; add `includeGrantedAbilityModInDuration` on `status_buff`. | Fixes Monk `abundant_step` (`CL = floor(monk/2)`), Barbarian `rage_1` → `greater_rage` → `mighty_rage` `sameSourceStackKey` overlap + improved CON duration, and Bard multi-song `fuelPoolTag` spending. | Zero new action kinds; strictly hardens existing canonical SPOCs. |

---

## 2. SPOC & Reuse Table (Phase 2 Checklist #2)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Rage Bonuses & Scaling** | **Evict Old Brain** (`combat_acf_riders.ts:500–540` `status:rage_active` branch deleted) → route through `status_buff` (`pool_ability_resolver.ts`) + `sameSourceStackKey` (`stacking_engine.ts`). | `barbarian.json` (`rage_1`, `greater_rage`, `mighty_rage`), `druid.json` (Druidic Avenger `rage`), `feats/mighty_rage.json`. | Eliminates `+8 STR/CON, -4 AC` double-stacking bug and deletes hardcoded Rage math from `.ts`. |
| **Evasion / Improved Evasion** | **Extend** `resolveActorSavingThrow` (`saving_throw_resolver.ts:430`) to auto-derive `evasionTier` from `dag.selfTags` (`feature:improved_evasion` / `trait:improved_evasion` / `feature:evasion`) whenever `saveType === 'ref'` and `params.evasionTier === undefined`. | Spells, traps, breath weapons, special attacks, and all Reflex saves. | Prevents spells/traps from bypassing Evasion when callers omit `evasionTier`. |
| **Damage Reduction (DR)** | **Extend** `dnd35e_dag_adapter.ts:1507` to collect `detail.damageReduction` from active class features into `mergedTempDr` → consumed by `resolveEffectiveDamageReduction`. | `barbarian.damage_reduction_1..5`, `monk.perfect_self`, and all future class DRs. | Reuses single DR arbitration SPOC (`damage_vitality.ts:62`). |
| **Trap Reflex & AC Bonuses** | **Reuse** `resolveTypedModifiersWithBreakdown` on `ref` (`untyped`) & `ac` (`dodge`) with `condition: { effectTagsAny: ['trap'] }`, `sameSourceStackKey: 'trap_sense'`. | `barbarian.trap_sense_1..6`, `rogue.trap_sense_1..6`, `fighter.dungeon_crasher_1/2`. | Evicts dead `save_trap` / `ac_trap` stat targets that had zero engine consumers. |
| **Weekly & Daily Pool Refresh** | **Extend** `refreshResourcePools` (`src/core/ecs/ecs_lifecycle.ts:286`) + `world_time_skip.ts:414` + `rest_recovery.ts:342`. | `paladin.remove_disease_1..5`, `monk.quivering_palm`, all future weekly abilities. | Reuses `lastRefreshedDay` watermark instead of adding parallel timers. |
| **HP-Bank Healing** | **Extend** `self_heal` in `pool_ability_resolver.ts:1139` & `2780` with `consumeActualHealedAmount` + `targetMode` (`resolvePoolRecipientTarget`). | `paladin.lay_on_hands`, `monk.wholeness_of_body`. | Prevents 13× full-pool healing exploit on Lay on Hands without duplicating healing/buffer logic (`applyDnD35eHealingToActor`). |
| **Unarmed DR Bypass & Unarmed Dice** | **Extend** `attack_routine.ts:445` (`unarmed_bypass:` gated on `!wpn.isArmed`) + **Reuse** `unarmed_base_medium_dice` (`attack_routine.ts:466`). | `monk.ki_strike_magic/lawful/adamantine`, `monk.unarmed_strike`. | Prevents Ki Strike from applying to manufactured weapons; avoids Monk-only dice table in `.ts`. |
| **Natural Terrain Camouflage** | **Extend** `hasDirectHostileObserverWithoutConcealment` / `canActorEnterStealth` (`stealth_resolver.ts:180`) to honor `trait:camouflage_natural` in natural environments (`env:outdoors` / natural terrain). | `ranger.camouflage` and future wilderness stealth classes. | Keeps all stealth gating in one canonical SPOC. |
| **Multi-Song Bardic Music** | **Reuse** existing `fuelPoolTag: 'pool:bardic_music'` + `aoe_ally_buff` / `status_buff` / `cast_sla_spell` (after fixing `status_buff` `fuelPoolTag` fallback at `pool_ability_resolver.ts:2738`). | `bard.bardic_music`, `countersong`, `fascinate`, `inspire_competence`, `inspire_greatness`, `inspire_heroics`, `song_of_freedom`. | Zero bespoke Bard song dispatcher in `.ts`; preserves `Lingering Song`, `Requiem`, `Extra Music` integration automatically. |

*Ordering Rule:* All SPOC extensions and Old-Brain Evictions are scheduled as **Steps 1–2** before editing any Tier 3 class JSONs (**Step 3**) or tests (**Step 5**).

---

## 3. Declarative Purity & Canonical Schema Audit (Phase 2 Checklist #3)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | :---: |
| **Barbarian Rage + Greater/Mighty Rage + Fatigue** | `if (selfTags.includes('status:rage_active'))` in `combat_acf_riders.ts`. | `status_buff` with `sameSourceStackKey: "rage_*"`, `includeGrantedAbilityModInDuration: true`, `onExpireConditionId: "fatigued"`, `onExpireSuppressedByTags: ["trait:tireless_rage"]`; conditional `+6/+8` on `greater_rage`/`mighty_rage`. | **YES** |
| **Barbarian DR `1/-..5/-` & Monk Perfect Self DR `10/magic`** | Hardcoded `if (barbLevel >= 7)` in `damage_vitality.ts`. | `damageReduction: { amount, bypassTags }` directly on `DnD35ClassFeatureDetailSchema`. | **YES** |
| **Monk Unarmed Dice `1d6 → 2d10`** | `MONK_UNARMED_DICE_TABLE[level]` in `attack_routine.ts`. | `ruleOverrides` with `ruleKey: "unarmed_base_medium_dice"` and `minClassLevel: 1/4/8/12/16/20` on `monk.unarmed_strike`. | **YES** |
| **Monk Flurry / Greater Flurry** | `if (hasFeature('flurry_of_blows'))` in `attack_routine.ts`. | Toggleable `status_buff` (`toggleOffIfActive: true`, `unlimitedUses: true`, `actionCost: "free"`) emitting `extra_full_bab_attacks` (`+1`, upgraded to `+2` at L11 via `level_matrix` / `greater_flurry`) + `attack` penalty (`-2/-1/0` via `level_matrix`) gated on `armor:none`. | **YES** |
| **Monk Slow Fall `20..90 ft` & `Any`** | `Math.floor(monkLevel / 2) * 10` in `dnd35e_spatial_3d.ts`. | `modifiers: [{ target: "slow_fall_ft", value: 20..90, sameSourceStackKey: "monk_slow_fall" }]` + `ruleOverrides: [{ ruleKey: "immune_falling_damage", value: true }]`. | **YES** |
| **Monk Diamond Soul (`SR = 10 + monk level`)** | `if (hasFeature('diamond_soul')) sr = 10 + monkLevel`. | `modifiers: [{ target: "spell_resistance_floor", value: 0, valueFormula: { kind: "class_level", classId: "monk", multiplier: 1, flatOffset: 10 }, type: "untyped" }]`. | **YES** |
| **Paladin Lay on Hands & Monk Wholeness of Body** | Dedicated `lay_on_hands` / `wholeness_of_body` action cases. | `multiplyClassLevelByAbilityMod: true` + `self_heal` with `consumeActualHealedAmount: true`, `targetMode: "self_or_chosen_ally"`. | **YES** |
| **Monk Quivering Palm (`1/week`)** | Hardcoded `quivering_palm` action case. | `refreshCycle: "weekly"` + generic `melee_save_or_effect` (`requireUnarmed: true`, `saveType: "fort"`, `dcLevelDivisor: 2`, `dcAbility: "wis"`, `effectKind: "death"`, `targetCondition`). | **YES** |
| **Paladin Remove Disease (`1..5/week`) & Monk Abundant Step / Empty Body & Druid A Thousand Faces** | Custom spell-cast handlers per class. | `cast_sla_spell` (`remove_disease`, `dimension_door` with `casterLevelDivisor: 2`, `ethereal_jaunt`, `alter_self`) + additive `resourcePool` uses. | **YES** |
| **Bard Inspire Courage Scaling & Songs** | Hardcoded `if (bardLevel >= 8) bonus = 2`. | Remove passive modifiers from `inspire_courage_1`; `bardic_music.poolAction` uses `level_matrix` (`1→1, 8→2, 14→3, 20→4`) for `attack`, `damage` (`competence`), and `will` vs `charm`/`fear` (`morale`); sibling songs use `fuelPoolTag: "pool:bardic_music"`. | **YES** |
| **Immunity Prefix Canonicalization** | Supporting `"immunity:"` forever in JSON. | Replace `"immunity:*"` with canonical `"immune:*"` on `druid.json`, `monk.json`, `paladin.json`. | **YES** |

- **Schema & Hot-Loop Verification:** Zero new uncached Zod `.parse()` calls in turn/DAG/render loops (all new fields live inside existing load-time-validated schemas). Canonical field names only (zero alias sprawl).

---

## 4. Detailed Step-by-Step Implementation Plan & Integration Snippets

### Step 1 — Tier 1 Core Console Primitives (`weekly` refresh & generic post-expiry metadata)

1. **`src/types/components/actor_components.types.ts`**
   - Extend `ResourceRefreshCycle` (line 762):
     ```ts
     export type ResourceRefreshCycle =
       | 'round'
       | 'encounter'
       | 'short_rest'
       | 'rest_8h'
       | 'daily'
       | 'weekly'
       | 'on_level_up';
     ```
   - Extend `ActiveStatusEffect` (around line 360):
     ```ts
     /** Optional follow-up condition ID applied when this status expires naturally (e.g., post-rage fatigue). */
     readonly onExpireConditionId?: string | undefined;
     /** Optional duration in rounds for `onExpireConditionId` (defaults to encounter/10 rounds when omitted). */
     readonly onExpireDurationRounds?: number | undefined;
     /** If the bearer has ANY of these semantic tags on expiry, `onExpireConditionId` is suppressed. */
     readonly onExpireSuppressedByTags?: ReadonlyArray<string> | undefined;
     ```
2. **`src/systems/status/status_condition_semantics.ts` & `src/systems/status/status_apply.ts`**
   - Mirror the 3 optional `onExpire*` fields on `ActiveStatusEffectMetadata` and spread them conditionally onto `nextActive` in `applyStatusEffect` (honoring `exactOptionalPropertyTypes`).
3. **`src/core/ecs/ecs_lifecycle.ts`**
   - Add `const WEEKLY_REFRESH_INTERVAL_DAYS = 7;` and handle `entry.refreshCycle === 'weekly'` in `refreshResourcePools` (after the `'daily'` block at line 299):
     ```ts
     if (entry.refreshCycle === 'weekly') {
       const canAdvanceWeek =
         entry.lastRefreshedDay === undefined || currentDay - entry.lastRefreshedDay >= WEEKLY_REFRESH_INTERVAL_DAYS;
       if ((cycle === 'weekly' || cycle === 'daily') && canAdvanceWeek) {
         if (entry.current !== entry.max || entry.lastRefreshedDay !== currentDay) {
           nextPools[poolId] = { ...entry, current: entry.max, lastRefreshedDay: currentDay };
           changed = true;
         } else {
           nextPools[poolId] = entry;
         }
       } else {
         nextPools[poolId] = entry;
       }
       continue;
     }
     ```
   - Notice allowing `(cycle === 'weekly' || cycle === 'daily') && canAdvanceWeek` means ANY existing caller triggering `'daily'` rollover (`world_time_skip.ts`, `rest_recovery.ts`, `dnd35e_lifecycle_adapter.ts`, `debug_actor_handlers.actions.ts`) automatically refreshes `'weekly'` pools strictly once 7 full calendar days have elapsed — zero missed call sites!
   - Also check `matchesRefreshCycle` in `ecs_lifecycle.ts` so `refreshStatusEffectCharges` handles `'weekly'` cleanly.

---

### Step 2 — Tier 2 Cartridge Schemas, Protocol Keys & SPOC Resolvers

1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`**
   - Add to `DND35E_TAG_PREFIX`:
     - `Form: 'form:'`
     - `UnarmedBypassPrefix: 'unarmed_bypass:'`
   - Add canonical trait/terrain/sense tags:
     - `DND35E_TRAIT_TAG.TirelessRage: 'trait:tireless_rage'`
     - `DND35E_TRAIT_TAG.CamouflageNatural: 'trait:camouflage_natural'`
     - `DND35E_TRAIT_TAG.TracklessStep: 'trait:trackless_step'`
     - `DND35E_TRAIT_TAG.SwiftTracker: 'trait:swift_tracker'`
     - `DND35E_TRAIT_TAG.BardicKnowledge: 'trait:bardic_knowledge'`
     - `DND35E_RULE_KEY.IgnoreNaturalUndergrowthDifficultTerrain: 'ignore_difficult_terrain:natural_undergrowth'`
     - `DND35E_DETECT_KEY.SenseDetectEvil: 'senses:detect_evil'` (and ensure `senses:detect_evil` is in `CANONICAL_PROTOCOL_TAGS`).

2. **`src/rulesets/dnd35e/types/system/effect_system.types.ts`**
   - `DnD35ModifierValueFormulaSchema`: add `kind: 'class_level'` (`classId?: string`, `multiplier: number = 1`, `flatOffset: number = 0`, `min?: number`, `maxCap?: number`).
   - `DnD35RuleOverrideEntrySchema`: add `minClassLevel: z.number().int().positive().optional()`.
   - `DnD35ResourcePoolDescriptorSchema`: add `'weekly'` to `refreshCycle` (and `DnD35EffectLifecycleDescriptorSchema.chargeRefreshCycle`), add `multiplyClassLevelByAbilityMod: z.boolean().optional()`.
   - `DnD35PoolActionDescriptorSchema`:
     - `self_heal`: add `consumeActualHealedAmount: z.boolean().optional()`, `targetMode: z.enum(['self', 'self_or_chosen_ally']).optional()`, `rangeFt: z.number().int().positive().optional()`.
     - `status_buff`: add `onExpireConditionId: z.string().optional()`, `onExpireDurationRounds: z.number().int().positive().optional()`, `onExpireSuppressedByTags: z.array(z.string()).optional()`, `includeGrantedAbilityModInDuration: z.boolean().optional()`.
     - `cast_sla_spell`: add `casterLevelDivisor: z.number().positive().optional()`.
     - Add `melee_save_or_effect` union member (see Section 1 contract).
   - `DnD35ClassFeatureDetailSchema`: add `damageReduction: DnD35DamageReductionSchema.optional()`, `creatureTypeOverride: z.string().optional()`, `grantedSubtypes: z.array(z.string()).optional()`, `milestoneOfFeatureId: z.string().optional()`.
   - Check `src/rulesets/dnd35e/types/stats.types.ts` (or wherever `StatModifier.valueFormula` mirrors `DnD35ModifierValueFormula`) to ensure TypeScript types stay 100% synced.

3. **SPOC Resolver Updates:**
   - **`src/rulesets/dnd35e/combat/combat_acf_riders.ts` (Old-Brain Eviction):**
     - Delete lines 500–540 (hardcoded `status:rage_active` branch and unused `RAGE_*` constants if unreferenced elsewhere). Keep `whirling_frenzy` intact.
   - **`src/rulesets/dnd35e/modifiers/dynamic_formulas.ts`:**
     - Add `case 'class_level':` inside `resolveDynamicModifierValues` (reads `dndData.tracks` for `formula.classId`, or highest non-racial class track when omitted, computes `Math.trunc(lvl * multiplier + flatOffset)` clamped by `min`/`maxCap`).
   - **`src/rulesets/dnd35e/progression/ledger_modifiers.ts`:**
     - In `collectActiveClassAndDomainRuleOverrides` (line 339): filter `detail.ruleOverrides` by `ro.minClassLevel === undefined || track.levels >= ro.minClassLevel`.
   - **`src/rulesets/dnd35e/progression/ledger_resource_pools.ts`:**
     - At line 824–830: when `rp.multiplyClassLevelByAbilityMod === true`, compute `max = Math.max(0, rp.maxBase + levelContrib * abilContrib)` (so `maxBase: 0, perClassLevel: 1, abilityModStat: 'cha', multiplyClassLevelByAbilityMod: true` yields `paladinLevel * max(0, chaMod)`!).
     - At line 1162–1165: preserve `lastRefreshedDay` for BOTH `'daily'` and `'weekly'` pools (`entry.refreshCycle === 'daily' || entry.refreshCycle === 'weekly'`).
   - **`src/rulesets/dnd35e/combat/pool_ability_resolver.ts`:**
     - Forward `sameSourceStackKey`, `stackWithSameTypeGroup`, `capByActorMetric` in BOTH `aoe_ally_buff` (line 999) and `status_buff` (line 1382).
     - Fix line 2738–2749: for `status_buff`, fallback `poolAction.alternatePoolTag ?? entry?.fuelPoolTag` and `poolAction.alternatePoolCost ?? entry?.fuelPoolCost ?? 1`.
     - In `status_buff` (line 1373):
       - When `action.includeGrantedAbilityModInDuration === true` and `action.abilityDurationStat` is set, re-evaluate `effectiveAbilityModifiers[stat]` *after* attaching `buffMods` (or add the granted stat delta `/ 2`) so Rage lasts `3 + improved CON mod` rounds!
       - Pass `onExpireConditionId`, `onExpireDurationRounds`, `onExpireSuppressedByTags` into `applyStatusEffect` metadata.
       - Call `syncDnD35eVitalityAfterHpChange` when CON modifiers are applied so max/current HP reflects Rage's CON bonus immediately.
     - In `self_heal` (line 1139) + pre-spend check (before line 2931):
       - When `poolAction.kind === 'self_heal' && poolAction.consumeActualHealedAmount === true`: resolve recipient via `resolvePoolRecipientTarget(state, actorId, poolAction.targetMode ?? 'self', poolAction.rangeFt ?? 5, options?.targetEntityId)`; compute `missingHp = Math.max(0, recFighter.maxHp - recFighter.hp)`; if `missingHp <= 0`, return `{ state: addMessage(...), success: false }` without spending charges/action; otherwise consume `pointsToSpend = Math.min(entry.current, missingHp)` charges and heal recipient by `pointsToSpend` HP via `applyDnD35eHealingToActor`.
     - In `cast_sla_spell` (line 2476): apply `action.casterLevelDivisor` (`Math.max(1, Math.floor(rawCl / action.casterLevelDivisor))`).
     - Add `case 'melee_save_or_effect':` (with preflight target check before spending charge, just like `melee_touch_hp_threshold_death` at line 2921!): verifies adjacent hostile target, optional `requireUnarmed` check (`!dag.resolvedWeapons.primary.isArmed`), `targetCondition` tag check (immunity to death/crit/construct/undead/etc.), computes DC `dcBase + floor(lvl / dcLevelDivisor) + abilityMod`, rolls save via `resolveActorSavingThrow`, and on failed save either kills (`effectKind === 'death'`, setting HP to `-10` / `DeathComponent` via damage processor) or applies `conditionId` for `durationRounds`.
   - **`src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts`:**
     - In `onDnD35eStatusEffectExpired` (line 77): if `expiredEffect.onExpireConditionId` is present, check `dag.selfTags` against `expiredEffect.onExpireSuppressedByTags`; if not suppressed, apply `expiredEffect.onExpireConditionId` (e.g. `'fatigued'`) via `applyStatusEffect` (with `linkedConditionId: expiredEffect.onExpireConditionId`, adding condition to `dndData.conditions` cleanly).
     - Ensure `status_apply.ts` does NOT invoke `onStatusEffectExpired` on `replaceExisting` refresh (let's verify during Step 2 — `status_apply.ts` only appends `expiredHistory` with `'replaced'`, does NOT call `notifyExpiredStatusEffects`!).
   - **`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts` & `src/rulesets/dnd35e/semantic_tags.ts`:**
     - Collect active class-feature `damageReduction` into `mergedTempDr` in `dnd35e_dag_adapter.ts:1507` (respecting `suppressedIds` and `activationCondition`).
     - Collect active class-feature `creatureTypeOverride` and `grantedSubtypes` in `dnd35e_dag_adapter.ts` and `semantic_tags.ts` (so Monk L20 `perfect_self` projects `type:outsider`, `subtype:native`, and `mergedDndData.creatureType = 'outsider'`, `subtypes` includes `'native'`).
     - In `semantic_tags.ts`: if `dndData.arcaneSchool && dndData.arcaneSchool !== 'universal'`, project `school:${dndData.arcaneSchool}` (used by `wizard.arcane_school_specialization`).
   - **`src/rulesets/dnd35e/combat/saving_throw_resolver.ts`:**
     - At line 430, auto-derive `evasionTier` when `resolvedSaveType === 'ref' && params.evasionTier === undefined`: inspect `evaluateDnD35eEntityDAG(runningState, params.entityId)?.selfTags` for `feature:improved_evasion` / `trait:improved_evasion` → `'improved_evasion'`, else `feature:evasion` → `'evasion'`, else `'none'`. Pass resolved `evasionTier` to both initial and reroll `resolveSavingThrow` calls!
   - **`src/rulesets/dnd35e/combat/attack_routine.ts`:**
     - At line 445, add `extraUnarmedBypassTags` filtered from `DND35E_TAG_PREFIX.UnarmedBypassPrefix` (`unarmed_bypass:`) and include them in `strikeBypassTags` **only when `!wpn.isArmed`**.
   - **`src/rulesets/dnd35e/spatial/stealth_resolver.ts`:**
     - Inside `hasDirectHostileObserverWithoutConcealment` / `canActorEnterStealth`, honor `DND35E_TRAIT_TAG.CamouflageNatural` (`trait:camouflage_natural`) when actor is in natural terrain (`env:outdoors` / natural biome) so Ranger Camouflage permits hiding without cover/concealment (while still requiring not being directly observed unless also possessing `trait:hide_in_plain_sight`).

---

### Step 3 — Tier 3 System Content (All 11 PHB Classes + `feats/mighty_rage.json`)

1. **`barbarian.json`:**
   - `rage_1`: fix `str`/`con` from `morale` → `untyped` with `sameSourceStackKey: "rage_str"` / `"rage_con"`, `will` `+2 morale` with `sameSourceStackKey: "rage_will"`, `ac` `-2 untyped`, `includeGrantedAbilityModInDuration: true`, `onExpireConditionId: "fatigued"`, `onExpireDurationRounds: 10`, `onExpireSuppressedByTags: ["trait:tireless_rage"]`.
   - `rage_2..6`: additive `resourcePool: { poolId: "rage", maxBase: 1, refreshCycle: "rest_8h", actionCost: "free", poolTags: ["pool:rage"] }`.
   - `greater_rage`: `grantedTags: ["trait:greater_rage"]` + conditional `modifiers` (`+6 str/con untyped`, `+3 will morale`, `sameSourceStackKey: "rage_*"`, `condition: { selfTagsAll: ["status:rage_active"] }`).
   - `mighty_rage`: `grantedTags: ["trait:mighty_rage"]` + conditional `modifiers` (`+8 str/con untyped`, `+4 will morale`, `sameSourceStackKey: "rage_*"`, `condition: { selfTagsAll: ["status:rage_active"] }`). (Mirror exact same conditional modifiers into `public/data/rulesets/dnd35e/feats/mighty_rage.json`!)
   - `indomitable_will`: `modifiers: [{ id: "indomitable_will_save", target: "will", value: 4, type: "morale", condition: { selfTagsAll: ["status:rage_active"], effectTagsAny: ["enchantment"] } }]`.
   - `tireless_rage`: `grantedTags: ["trait:tireless_rage"]`.
   - `damage_reduction_1..5`: `damageReduction: { amount: 1..5, bypassTags: [] }` (`DR 1/-` through `DR 5/-`).
   - `trap_sense_1..6`: `modifiers` on `ref` (`untyped`, `+1..+6`, `sameSourceStackKey: "trap_sense"`) and `ac` (`dodge`, `+1..+6`, `sameSourceStackKey: "trap_sense_ac"`), `condition: { effectTagsAny: ["trap"] }`.
   - `uncanny_dodge` / `improved_uncanny_dodge`: explicit `grantedTags: ["feature:uncanny_dodge"]` / `["feature:improved_uncanny_dodge", "trait:improved_uncanny_dodge"]` (parity clarity + zero reliance on implicit ID-only projection).

2. **`bard.json`:**
   - `bardic_music`: update `poolAction` (`aoe_ally_buff`, `includeSelf: true`, `performanceTag: "bardic_music"`, `isMindAffecting: true`) to scale via `level_matrix` (`source: "class_level", sourceId: "bard"`, `{ "1": 1, "8": 2, "14": 3, "20": 4 }`) on `attack` (`competence`), `damage` (`competence`), and `will` (`morale`, `condition: { effectTagsAny: ["charm", "fear"] }`).
   - `inspire_courage_1`: **remove passive permanent `modifiers`** (fixes always-on bug!); keep `milestoneOfFeatureId: "bardic_music"` + `grantedTags: ["feature:inspire_courage"]`.
   - `inspire_courage_2..4`: `milestoneOfFeatureId: "bardic_music"` (progression milestones for the `level_matrix` above).
   - `bardic_knowledge`: `scalingPoolContribution: { poolId: "bardic_knowledge_level", multiplier: 1, offset: 0, minClassLevel: 1 }`, `grantedTags: ["trait:bardic_knowledge"]`, plus `modifiers` on `bardic_knowledge` (`class_level: bard` + `ability_modifier: int`).
   - `countersong`: `resourcePool` (`poolId: "bard_countersong", maxBase: 0, fuelPoolTag: "pool:bardic_music", fuelPoolCost: 1`, `actionCost: "standard"`, `poolAction`: `aoe_ally_buff` 30 ft `+4 competence` saves vs `sonic`/`language_dependent`, 10 rounds).
   - `fascinate`: `resourcePool` (`poolId: "bard_fascinate", maxBase: 0, fuelPoolTag: "pool:bardic_music", fuelPoolCost: 1`, `actionCost: "standard"`, `poolAction`: `opposed_social_attack` `perform` vs Will/HD+WIS 90 ft applying `dazed` / `fascinated`).
   - `inspire_competence`: `resourcePool` (`poolId: "bard_inspire_competence", maxBase: 0, fuelPoolTag: "pool:bardic_music", fuelPoolCost: 1`, `actionCost: "standard"`, `poolAction`: `status_buff` `targetMode: "chosen_ally"`, 30 ft, `+2 competence` to `skill_checks`, 20 rounds).
   - `inspire_greatness`: `resourcePool` (`poolId: "bard_inspire_greatness", maxBase: 0, fuelPoolTag: "pool:bardic_music", fuelPoolCost: 1`, `actionCost: "standard"`, `poolAction`: `aoe_ally_buff` 30 ft `includeSelf: true`, `+2 competence` `attack`, `+1 competence` `fort`, `+10 temp_hp` / `max_hp` untyped, 5 rounds).
   - `inspire_heroics`: `resourcePool` (`poolId: "bard_inspire_heroics", maxBase: 0, fuelPoolTag: "pool:bardic_music", fuelPoolCost: 1`, `actionCost: "standard"`, `poolAction`: `status_buff` `targetMode: "self_or_chosen_ally"`, 30 ft, `+4 morale` `fort`/`ref`/`will`, `+4 dodge` `ac`, 5 rounds).
   - `song_of_freedom` (if present in `bard.json` — verify during coding): `fuelPoolTag: "pool:bardic_music"` + `cast_sla_spell: "break_enchantment"`.

3. **`cleric.json`:**
   - Already mechanically sound (`spontaneous_casting` has `spontaneousConversionMode: "cure_or_inflict"`, `cleric_domains` & `deity_domains` have `grantsChoiceKind: "domains"`). Scanner update in Step 4 resolves both false positives cleanly.

4. **`druid.json`:**
   - `nature_sense`: **add missing `+2 untyped` modifiers** on `knowledge_nature` and `survival`!
   - `venom_immunity`: normalize `"immunity:poison"` → `"immune:poison"` and update description to `"Immunity to all poisons."`.
   - `resist_natures_lure`: `modifiers` `+4 untyped` on `fort`, `ref`, `will` with `condition: { effectTagsAny: ["fey"] }`.
   - `woodland_stride`: `ruleOverrides: [{ id: "druid_woodland_stride", ruleKey: "ignore_difficult_terrain:natural_undergrowth", value: true }]`.
   - `trackless_step`: `grantedTags: ["trait:trackless_step"]`.
   - `a_thousand_faces`: `resourcePool` (`poolId: "a_thousand_faces", maxBase: 1, unlimitedUses: true, actionCost: "standard"`, `poolAction: { kind: "cast_sla_spell", spellId: "alter_self", casterLevelSource: "class_level", classId: "druid", scalingAbility: "wis" }`).
   - `wild_shape_elemental_1..3_huge`: dedicated additive `wild_shape_elemental` pool (`maxBase: 1`, `allowedCreatureTypes: ["elemental"]`, `levelSourceId: "wild_shape_level"`, yielding 1/2/3 daily elemental uses at L16/18/20!).
   - Druidic Avenger ACF `rage`: fix `str`/`con` `morale` → `untyped` + `sameSourceStackKey: "rage_*"` + `includeGrantedAbilityModInDuration: true` + `onExpireConditionId: "fatigued"` + `onExpireSuppressedByTags: ["trait:tireless_rage"]`.

5. **`fighter.json`:**
   - `fighter_bonus_feat_1..20`: already wired via `bonusFeatSlotCategory: "fighter_bonus"` (resolved by Step 4 scanner update).
   - `dungeon_crasher_1` & `dungeon_crasher_2`: replace dead `save_trap` / `ac_trap` with canonical `ref` (`untyped`, `+2`/`+4`, `sameSourceStackKey: "trap_sense"`) and `ac` (`dodge`, `+2`/`+4`, `sameSourceStackKey: "trap_sense_ac"`) with `condition: { effectTagsAny: ["trap"] }`.

6. **`monk.json`:**
   - `unarmed_strike`: add level-gated `ruleOverrides` (`unarmed_base_medium_dice`: `"1d6"` L1, `"1d8"` L4, `"1d10"` L8, `"2d6"` L12, `"2d8"` L16, `"2d10"` L20).
   - `flurry_of_blows`: toggleable `status_buff` (`poolId: "flurry_of_blows", maxBase: 1, unlimitedUses: true, actionCost: "free", toggleOffIfActive: true, statusId: "flurry_of_blows_active"`, `modifiers`: `extra_full_bab_attacks` via `level_matrix` `1→1, 11→2`, `attack` via `level_matrix` `1→-2, 5→-1, 9→0`, `condition: { selfTagsAll: ["armor:none"] }`).
   - `greater_flurry`: `milestoneOfFeatureId: "flurry_of_blows"`, `grantedTags: ["feature:greater_flurry"]`.
   - `evasion` / `improved_evasion`: explicit `grantedTags: ["feature:evasion"]` / `["feature:improved_evasion", "trait:improved_evasion"]`.
   - `fast_movement_monk_1..6`: `activationCondition: { selfTagsAll: ["armor:none"], selfTagsNone: ["load:medium", "load:heavy"] }`, `modifiers: [{ target: "speed", value: 10..60, type: "enhancement", sameSourceStackKey: "monk_fast_movement" }]`.
   - `still_mind`: `modifiers: [{ target: "will", value: 2, type: "untyped", condition: { effectTagsAny: ["enchantment"] } }]`.
   - `ki_strike_magic` / `ki_strike_lawful` / `ki_strike_adamantine`: `grantedTags: ["unarmed_bypass:magic"]`, `["unarmed_bypass:lawful"]`, `["unarmed_bypass:adamantine"]`.
   - `slow_fall_20..90`: `modifiers: [{ target: "slow_fall_ft", value: 20..90, type: "untyped", sameSourceStackKey: "monk_slow_fall" }]`; `slow_fall_any`: `ruleOverrides: [{ id: "monk_slow_fall_any", ruleKey: "immune_falling_damage", value: true }]`.
   - `purity_of_body`: `"immunity:disease:nonmagical"` → `"immune:disease:nonmagical"`.
   - `wholeness_of_body`: `resourcePool: { poolId: "wholeness_of_body", maxBase: 0, perClassLevel: 2, refreshCycle: "rest_8h", actionCost: "standard", poolAction: { kind: "self_heal", healFormula: "class_level", consumeActualHealedAmount: true, targetMode: "self" } }`.
   - `diamond_body`: `"immunity:poison"` → `"immune:poison"`.
   - `abundant_step`: `resourcePool` (`poolId: "abundant_step", maxBase: 1, refreshCycle: "rest_8h", actionCost: "move"`, `poolAction: { kind: "cast_sla_spell", spellId: "dimension_door", casterLevelSource: "class_level", classId: "monk", casterLevelDivisor: 2, scalingAbility: "wis" }`).
   - `diamond_soul`: `modifiers: [{ id: "diamond_soul_sr", target: "spell_resistance_floor", value: 0, valueFormula: { kind: "class_level", classId: "monk", multiplier: 1, flatOffset: 10 }, type: "untyped" }]`.
   - `quivering_palm`: `resourcePool` (`poolId: "quivering_palm", maxBase: 1, refreshCycle: "weekly", actionCost: "standard"`, `poolAction: { kind: "melee_save_or_effect", rangeFt: 5, requireUnarmed: true, saveType: "fort", dcBase: 10, dcLevelSource: "class_level", dcLevelDivisor: 2, dcClassId: "monk", dcAbility: "wis", effectKind: "death", effectTags: ["death"], targetCondition: { selfTagsNone: ["type:construct", "type:ooze", "type:plant", "type:undead", "subtype:incorporeal", "immune:critical"] } }`).
   - `empty_body`: `resourcePool` (`poolId: "empty_body", maxBase: 0, perClassLevel: 1, refreshCycle: "rest_8h", actionCost: "move"`, `poolAction: { kind: "cast_sla_spell", spellId: "ethereal_jaunt", casterLevelSource: "class_level", classId: "monk", scalingAbility: "wis" }`).
   - `perfect_self`: `damageReduction: { amount: 10, bypassTags: ["magic"] }`, `creatureTypeOverride: "outsider"`, `grantedSubtypes: ["native"]`.

7. **`paladin.json`:**
   - `detect_evil`: `resourcePool` (`poolId: "detect_evil", maxBase: 1, unlimitedUses: true, actionCost: "standard"`, `poolAction: { kind: "status_buff", statusId: "detect_evil_active", durationRounds: 10, toggleOffIfActive: true, grantedTags: ["senses:detect_evil"] }`).
   - `divine_grace`: replace flat `value: 2` with `value: 0, valueFormula: { kind: "ability_modifier", ability: "cha", minZero: true }` on `fort`, `ref`, `will`.
   - `lay_on_hands`: fix `resourcePool` to `{ poolId: "lay_on_hands", maxBase: 0, perClassLevel: 1, abilityModStat: "cha", multiplyClassLevelByAbilityMod: true, refreshCycle: "rest_8h", actionCost: "standard", poolAction: { kind: "self_heal", healFormula: "level_times_ability_mod", abilityId: "cha", consumeActualHealedAmount: true, targetMode: "self_or_chosen_ally", rangeFt: 5 } }`.
   - `aura_of_courage`: `grantedTags: ["immune:fear"]`, `passiveAura: { auraId: "paladin_aura_of_courage", radiusFt: 10, includeSelf: false, modifiers: [{ id: "aura_of_courage_fear", target: "will", value: 4, type: "morale", condition: { effectTagsAny: ["fear"] } }] }` (note: add `fort`/`ref` too or `saves` vs fear — check PHB p. 44: "+4 morale bonus on saving throws against fear effects", so emit `+4 morale` on `fort`, `ref`, and `will` with `effectTagsAny: ["fear"]`!).
   - `divine_health`: `"immunity:disease"` → `"immune:disease"`.
   - `smite_evil_2..5`: additive `resourcePool: { poolId: "smite_evil", maxBase: 1, refreshCycle: "rest_8h", actionCost: "free", poolTags: ["pool:smite_evil"] }`.
   - `remove_disease_1`: `resourcePool: { poolId: "remove_disease", maxBase: 1, refreshCycle: "weekly", actionCost: "standard", poolAction: { kind: "cast_sla_spell", spellId: "remove_disease", casterLevelSource: "class_level", classId: "paladin", scalingAbility: "cha" } }`.
   - `remove_disease_2..5`: additive `resourcePool: { poolId: "remove_disease", maxBase: 1, refreshCycle: "weekly", actionCost: "standard" }`.

8. **`ranger.json`:**
   - `favored_enemy_1..5`: already wired via `grantsChoiceKind: "favored_enemy"` (Step 4 scanner update).
   - `woodland_stride`: `ruleOverrides: [{ id: "ranger_woodland_stride", ruleKey: "ignore_difficult_terrain:natural_undergrowth", value: true }]`.
   - `swift_tracker`: `grantedTags: ["trait:swift_tracker"]` + `modifiers: [{ id: "swift_tracker_survival", target: "survival", value: 5, type: "untyped", condition: { effectTagsAny: ["tracking_fast_movement"] } }]`.
   - `evasion`: add explicit `grantedTags: ["feature:evasion"]` (already has `activationCondition: { selfTagsAny: ["armor:none", "armor:light"] }`).
   - `camouflage`: `grantedTags: ["trait:camouflage_natural"]`.

9. **`rogue.json`:**
   - `sneak_attack_2d6..10d6`: add `milestoneOfFeatureId: "sneak_attack_1d6"` (zero double-counting; `sneak_attack_1d6` already computes `0.5 * L + 0.5`).
   - `evasion`: add `activationCondition: { selfTagsAny: ["armor:none", "armor:light"] }` + `grantedTags: ["feature:evasion"]`.
   - `uncanny_dodge` / `improved_uncanny_dodge`: explicit `grantedTags: ["feature:uncanny_dodge"]` / `["feature:improved_uncanny_dodge", "trait:improved_uncanny_dodge"]`.
   - `trap_sense_1..6`: `modifiers` on `ref` (`untyped`, `+1..+6`, `sameSourceStackKey: "trap_sense"`) and `ac` (`dodge`, `+1..+6`, `sameSourceStackKey: "trap_sense_ac"`), `condition: { effectTagsAny: ["trap"] }`.

10. **`sorcerer.json`:** Zero findings (verify clean).

11. **`wizard.json`:**
    - `wizard_bonus_feat_5/10/15/20`: already wired via `bonusFeatSlotCategory: "wizard_bonus"` (Step 4 scanner update).
    - `arcane_school_specialization`: add `grantedTags: ["trait:arcane_school_specialization"]` and `+2 untyped` `spellcraft` modifier gated on specialist school (`condition: { selfTagsAny: ["school:abjuration", "school:conjuration", "school:divination", "school:enchantment", "school:evocation", "school:illusion", "school:necromancy", "school:transmutation"], effectTagsAny: ["learn_specialist_spell"] }`).

---

### Step 4 — Parity Scanner Accuracy (`scripts/audit-content-parity/`)

1. **`scripts/audit-content-parity/src_consumer_index.ts`:**
   - Add `'form:'` and `'unarmed_bypass:'` to `OPEN_DYNAMIC_TAG_PREFIXES`, and `'senses:detect_evil'` to `CANONICAL_PROTOCOL_TAGS`.
2. **`scripts/audit-content-parity/ruleset_checks.ts`:**
   - In `hasPoolActionPayload`: also return `true` when `typeof p['maxBase'] === 'number' && p['maxBase'] > 0 && typeof p['poolId'] === 'string'` (additive pool extensions like `druid.wild_shape_2..6`, `barbarian.rage_2..6`, `paladin.smite_evil_2..5`).
   - In `hasGeneralBackingMechanics` (`directKeys`): add canonical engine-consumed class-feature keys `'bonusFeatSlotCategory'`, `'grantsChoiceKind'`, `'spontaneousConversionMode'`, `'scalingPoolContribution'`, `'companionGrant'`, `'combatStyleFeatByChoice'`, `'milestoneOfFeatureId'`, `'creatureTypeOverride'`.
3. Regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` via `bun scripts/audit-content-parity.ts` and confirm **0 M237 findings**!

---

## 5. Cascading Effects & Dependency Check (Phase 2 Checklist #4)

- **Downward Dependency Rules (`lint:arch`):**
  - Tier 1 (`src/types/`, `src/core/ecs/`, `src/systems/`) receives ONLY generic fields (`'weekly'`, `onExpireConditionId`, `onExpireDurationRounds`, `onExpireSuppressedByTags`) — zero imports from `src/rulesets/`.
  - Tier 2 (`src/rulesets/dnd35e/`) consumes Tier 1 types cleanly.
- **Save-Schema & Backward Compatibility:** All new fields on `ActiveStatusEffect`, `ResourcePoolEntry`, and `DnD35ClassFeatureDetailSchema` are optional with safe defaults — 100% backward-compatible with existing save files.
- **Existing Test Alignment:**
  - Update `tests/dnd35e/character_builder/classes_builder.test.ts:1095–1096` from `save_trap`/`ac_trap` to `ref`/`ac` with `condition.effectTagsAny` containing `'trap'`.
  - Verify `tests/dnd35e/character_builder/acf_druid_sorcerer_bard.test.ts` (Rage activation) and `tests/dnd35e/combat/dnd35e_pools_dials_roll_intervention_bardic.test.ts` (Inspire Courage) pass cleanly with the fixed non-double-stacking Rage and active Inspire Courage!
- **Editor / Validator / SSOT Parity:**
  - Verify `dnd35e_validator.ts` & `scripts/run-validator.ts` validate all 11 updated class JSONs and `feats/mighty_rage.json` with 0 errors.
  - No new `.ts` files created under `src/` (only clean surgical extensions to existing SSOT owners), so SSOT parity remains 0 errors (we'll still re-run `bun scripts/map-codebase.ts` if any new exports are added).
  - Update `docs/MILESTONES.md` M237 checklist items and regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` in Phase 4.

---

## 6. Authentic Live-Pipeline Test Strategy (Phase 2 Checklist #5)

Create `tests/dnd35e/m237_core_phb_classes_parity.test.ts` exercising **real character creation (`applyCharacterCreationToPlayer`), chronological level-ups (`applyLevelUpToActor`), real equipment changes, live pool activations (`executeDnD35eResourcePoolAbility`), live status ticks (`processStatusEffects`), live saving throws (`resolveActorSavingThrow`), live combat exchanges (`evaluateDnD35eEntityDAG` / `processDnD35eDamage`), and live calendar time skips (`refreshResourcePools`):**

1. **Barbarian (L1 → L11 → L17 → L20):**
   - L1 Rage activates `rage_active`, grants **exact +4 STR, +4 CON, +2 Will, -2 AC** (verifying zero double-stacking!), lasts `3 + improved CON mod` rounds, and applies `fatigued` upon duration expiry.
   - L11 Greater Rage upgrades active Rage to **exact +6 STR, +6 CON, +3 Will** (via `sameSourceStackKey`, NOT `+10`!), grants `DR 2/-` mitigated in `processDnD35eDamage`, `Trap Sense +3` on `ref`/`ac` with `effectTags: ['trap']`, and `3/day` Rage uses.
   - L14 Indomitable Will adds `+4 morale Will` vs `enchantment` while raging; L17 Tireless Rage suppresses post-rage `fatigued`; L20 Mighty Rage upgrades active Rage to **exact +8 STR, +8 CON, +4 Will** and `DR 5/-`.
2. **Bard (L1 → L8 → L14):**
   - L1 Bard has **zero passive Inspire Courage bonus** when not singing; activating `bardic_music` applies `+1 competence` atk/dmg + `+1 morale` saves vs `charm`/`fear`.
   - L8 Bard's `bardic_music` scales to `+2`; L14 scales to `+3`; activating `bard_inspire_competence` / `bard_inspire_greatness` / `bard_inspire_heroics` / `bard_countersong` spends from the shared `bardic_music` fuel pool (`fuelPoolTag: 'pool:bardic_music'`).
3. **Druid (L1 → L9 → L13 → L16):**
   - L1 `nature_sense` grants `+2 Knowledge (nature)` & `+2 Survival`; L4 `resist_natures_lure` grants `+4` saves vs `fey`; L2 `woodland_stride` emits `ignore_difficult_terrain:natural_undergrowth`.
   - L9 `venom_immunity` grants canonical `immune:poison` (blocks both organic and magical poisons in `affliction_immunity.ts`).
   - L13 `a_thousand_faces` casts `alter_self` at-will via `cast_sla_spell`; L16 `wild_shape_elemental_1` provides a separate `wild_shape_elemental` pool (`1/day`).
4. **Monk (L1 → L4 → L7 → L10 → L13 → L15 → L16 → L20):**
   - Unarmed strike scales `1d6` (L1) → `1d8` (L4) → `2d6` (L12) → `2d10` (L20) via `attackRoutine`.
   - Flurry toggle grants `+1` extra full-BAB attack (`-2` penalty at L1, `0` at L9, `+2` extra attacks at L11) when unarmored, suppressed in armor.
   - Slow Fall scales `20 ft → 90 ft` (`sameSourceStackKey`, NOT summed!) and `immune_falling_damage` at L20; Fast Movement scales `+10..+60 ft` enhancement unarmored only.
   - Ki Strike (`unarmed_bypass:magic/lawful/adamantine`) bypasses DR unarmed, NOT with a mundane quarterstaff/club!
   - Wholeness of Body L7 has `14 HP` bank, heals exact `5` missing HP leaving `9/14`.
   - Abundant Step casts `dimension_door` at CL `floor(monk/2)`; Diamond Soul grants `SR = 10 + monk level`; Quivering Palm (`1/week`) resolves Fort DC `10 + floor(monk/2) + WIS` save-or-die unarmed (and respects undead immunity + 7-day weekly refresh); Perfect Self grants `DR 10/magic` + `type:outsider` + `subtype:native`.
5. **Paladin (L1 → L2 → L3 → L6):**
   - `detect_evil` toggles `senses:detect_evil` at-will; `divine_grace` adds exact `max(0, CHA mod)` (tested with CHA 16 → `+3`, NOT hardcoded `+2`!).
   - `lay_on_hands` L4 CHA 16 has `12 HP` bank (NOT `13` full heals!), heals `4` missing HP on self (`8/12` left), and heals `6` missing HP on an adjacent ally (`2/12` left).
   - `aura_of_courage` grants self `immune:fear` + adjacent ally `+4 morale` vs `fear`; `divine_health` grants canonical `immune:disease`; `smite_evil` scales to `2/day` at L5; `remove_disease` refreshes strictly after 7 calendar days (`weekly`).
6. **Rogue & Ranger & Wizard & Fighter:**
   - Rogue L2 `evasion` auto-applies in `resolveActorSavingThrow` (`damageMultiplier: 0` on successful Reflex save) in light/no armor and suppresses in medium/heavy armor; L3 `trap_sense_1` adds `+1` Ref/AC vs `effectTags: ['trap']`; L5 `sneak_attack_dice` is exact `3d6` (zero double-counting from `milestoneOfFeatureId`).
   - Ranger L13 `camouflage` allows stealth without cover in natural terrain (`env:outdoors`) while `woodland_stride` grants natural undergrowth bypass.
   - Parity scan verification test asserting **0 M237 findings** across all 11 PHB classes.

---

## 7. Task-Specific Planning Considerations (Self-Extending) (Phase 2 Checklist #6)

1. **`status_buff` Duration with Newly Improved CON (`3 + improved CON mod`) — Avoid Double-Counting:**
   - **Trap:** When activating `rage_1`, `status_buff` adds `+4/+6/+8 CON` via `buffMods` (or via conditional `greater_rage`/`mighty_rage` once `status:rage_active` is present!). If we compute duration *before* applying `status:rage_active`, Greater/Mighty Rage's extra `+2/+4 CON` wouldn't be active yet!
   - **Resolution:** In `pool_ability_resolver.ts` `status_buff`, when `action.includeGrantedAbilityModInDuration === true` and `action.abilityDurationStat` is set, apply `buffMods` and `statusId` first (with placeholder duration `1`), re-evaluate `evaluateDnD35eEntityDAG(nextState, recipientId)` to obtain the true post-activation `effectiveAbilityModifiers[stat]` (automatically picking up base Rage, Greater Rage, Mighty Rage, and Reckless Rage!), then update the active status effect's duration to `Math.max(action.minDurationRounds ?? 1, action.durationRounds + postAbMod)`!
2. **Post-Expiry Fatigue Must NOT Fire on `replaceExisting` Refresh or Manual Removal:**
   - **Trap:** If a status with `onExpireConditionId: "fatigued"` is refreshed via `replaceExisting: true`, we must not prematurely fatigue the actor.
   - **Resolution:** Verified `status_apply.ts` only records `'replaced'` in `expiredHistory` and does NOT call `notifyExpiredStatusEffects` (`onStatusEffectExpired` is called ONLY on actual duration expiry in `status_tick.ts` or removal). We will also verify `onDnD35eStatusEffectExpired` checks `expiredEffect.onExpireSuppressedByTags` against fresh `evaluateDnD35eEntityDAG` `selfTags` so `trait:tireless_rage` always suppresses fatigue cleanly.
3. **Bard `bardic_music` Existing Test Compatibility (`dnd35e_pools_dials_roll_intervention_bardic.test.ts`):**
   - **Trap:** Existing Bardic Music tests activate `bardic_music` and check `inspire_courage_active` and `Requiem`/`Lingering Song`.
   - **Resolution:** Keep `poolId: "bardic_music"`, `statusId: "inspire_courage_active"`, `performanceTag: "bardic_music"`, `isMindAffecting: true`, `durationRounds: 5`, and `poolTags: ["pool:bardic_music"]` completely intact on `bard.json` so all Bardic feat interactions (`Requiem`, `Lingering Song`, `Extra Music`) continue passing with zero regressions while gaining proper L1/8/14/20 scaling!
4. **HP-Bank Healing with Zero CHA Bonus (`paladin.lay_on_hands` when CHA ≤ 11):**
   - **Trap:** A Paladin with CHA 10 (`mod = 0`) has `L × 0 = 0` Lay on Hands HP; `ledger_resource_pools.ts:832` skips pools with `max <= 0`, which cleanly hides/disables Lay on Hands when CHA bonus is 0 (exact SRD PHB p. 44 RAW: *"a paladin with a Charisma bonus of +0 or lower cannot use lay on hands"*!).
   - **Resolution:** Confirmed `max <= 0` guard in `ledger_resource_pools.ts:832` already matches RAW automatically!
5. **Monk `perfect_self` Outsider Type + Resurrection Parity:**
   - **Trap:** Changing `creatureType` to `'outsider'` without `'native'` subtype could break Raise Dead / Resurrection spells (SRD: native outsiders CAN be raised/resurrected).
   - **Resolution:** Emit BOTH `creatureTypeOverride: "outsider"` AND `grantedSubtypes: ["native"]` on `monk.perfect_self` so `subtype:native` is always projected alongside `type:outsider`.

---

**STOP HERE — awaiting explicit user approval of `./docs/implementation_plan.md` before modifying any codebase files.**
