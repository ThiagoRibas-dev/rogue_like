# Phase 2 Implementation Plan — Task 255.2-ext: Tome of Magic Deep Engine Primitives

> **Status:** Awaiting explicit user approval before editing codebase files.
> **Confirmed Research Decisions:**
> - **Q1 = Option A (Everything):** Wire all Bucket A pure-JSON PrC/feat upgrades (~22 features) + all 5 reusable Tier 2 primitives in Bucket B (Negative-Energy Affinity, Crit/Precision Immunity Bypass, Extended Free-Metamagic + Bound-Vestige Lifecycle, Reactive Counterspell & Dispel Rewards, and Pool-Funded Skill-for-Roll Substitution) + clean wiring of remaining ToM PrCs, feats, and vestiges (*Acererak*, *Kas*, *Gaia*).
> - **Q2 = Yes:** `case 'damage'` with `damageType === 'negative'` in `spell_cast_effects.ts` heals actors matching `hasNegativeEnergyAffinity`, symmetrical with `invertsForUndead` on `healing`.
> - **Q3 = Sure:** Keep `CURRENT_SAVE_SCHEMA_VERSION = 6` (all additions are strictly additive optional fields).

---

## 1. Phase 2 Architectural Checklists

### [x] 1. Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design
- **Tier 1 Console Extensions (`src/types/components/actor_components.types.ts`, `src/systems/status/status_apply.ts`):**
  - Extend `ActiveStatusFreeMetamagicGrant` with optional `metamagicFeatIds?: ReadonlyArray<string>`, `anyOwnedMetamagic?: boolean`, and `overrideCastingTime?: 'swift' | 'immediate'` (making `metamagicFeatId` optional when `metamagicFeatIds` or `anyOwnedMetamagic` is set).
  - Add optional `immuneCapabilityIds?: ReadonlyArray<string>` to `ActiveStatusEffect` (reusable by *Shadow's Persistence*, *Spell Immunity*, *Spellblade*, etc.).
  - **Reuse contract:** Tier 1 stores and serializes these plain JSON payloads on `StatusEffectsComponent` and merges them in `status_apply.ts` without interpreting D&D 3.5e metamagic or spell rules.
  - **Explicit non-goals:** Tier 1 never evaluates metamagic slot math, energy polarity, or vestige bindings.
- **Tier 2 Cartridge SPOCs (composed on Tier 1 `TagsComponent`, `StatusEffectsComponent`, `ResourcePoolComponent`, `runValidatedAction`):**
  1. `src/rulesets/dnd35e/magic/energy_affinity.ts` (**New leaf SPOC**): `hasNegativeEnergyAffinity(dndData, selfTags)` — single source of truth for positive/negative energy inversion.
  2. `src/rulesets/dnd35e/combat/crit_immunity.ts` (**New leaf SPOC**): `resolveTargetCritImmunity(params)` — single source of truth for critical-hit & sneak-attack immunity bypass (`crit_bypass_immune:<tag>`, `sneak_bypass_crit_immune:<tag>`, `*` wildcard).
  3. `src/rulesets/dnd35e/magic/pact_magic.ts` + `pact_magic_dag.ts` (**Extended SPOCs**): `suppressBoundVestige`, `expelBoundVestige`, `exploitVestigeOnBind`, `suppressedUntilTurn`, `exploitedAbilityId`, `isPermanent`, auto-succeed patron binding via `RuleOverride` / `parameterizedChoice`.
  4. `src/rulesets/dnd35e/magic/spell_cast_helpers.ts` + `spell_cast_resolver.ts` (**Extended SPOCs**): multi-feat & `anyOwnedMetamagic` free metamagic, `overrideCastingTime` action-cost override, and `immuneCapabilityIds` target immunity guard.
  5. `src/rulesets/dnd35e/magic/counterspell_interrupt.ts` + `spell_cast_effects.ts` (**Extended SPOCs**): `innate_counterspell_any_slot` equal-or-higher slot matching, `counterspell_retain_half_slot` slot restoration, `dispel_capture_cl_bonus` post-dispel/counter CL buff, and `counterspell_grant_spell_immunity` 1-min `immuneCapabilityIds` status.
  6. `src/rulesets/dnd35e/combat/roll_intervention.ts` (**Extended SPOC**): `substituteSkillId` on `DnD35RollSubstitutionSpec` (with existing `cadence: 'resource_pool'`, `poolId`, `costPerUse`) so saves and skill checks can substitute a live rolled skill check (e.g., Truespeak funded by `stunning_fist`).

### [x] 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Positive/Negative energy inversion | **Create** `hasNegativeEnergyAffinity` (`src/rulesets/dnd35e/magic/energy_affinity.ts`) | `spell_cast_effects.ts` (`case 'healing'` & `case 'damage'`) | Eliminates inline `isUndead` check in `healing` and fixes missing `negative` damage healing on undead / *Acererak* |
| Critical-hit & precision immunity bypass | **Create** `resolveTargetCritImmunity` (`src/rulesets/dnd35e/combat/crit_immunity.ts`) | `combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, `combat_acf_riders.ts`, `spell_cast_effects.ts`, `spell_cast_resolver.ts`, `spell_cast_units.ts` | Eliminates 6 divergent `immunities.includes('critical_hits')` checks and unifies `crit_bypass_immune:` + `sneak_bypass_crit_immune:` |
| Free metamagic & casting-time override | **Extend** `planMetamagicSubstitutions` & `consumeSpellActionBudget` (`spell_cast_helpers.ts`, `spell_cast_resolver.ts`) | `pool_units_buffs_healing.ts` (`status_buff`), `spell_cast_resolver.ts` | Prevents bespoke *Anima Mage* metamagic/casting code paths |
| Bound vestige suppression / expulsion / exploitation | **Extend** `pact_magic.ts` & `pact_magic_dag.ts` (`suppressBoundVestige`, `expelBoundVestige`) | `pool_units_buffs_healing.ts` (`status_buff` with `suppressBoundVestigeRounds`), `executeVestigeGrantedAbility`, `collectActorPactMagicDAGContributions`, `bindVestige` | Prevents suppressed vests or exploited abilities from leaking passive stats or active abilities |
| Reactive counterspell & dispel rewards | **Extend** `counterspell_interrupt.ts` & `spell_cast_effects.ts` (`case 'dispel'`) | `findBestCounterspellSlot`, `commitCounterspellSlotReaction`, `evaluateReactiveCounterspellInterrupt`, `spell_cast_effects.ts` | Prevents parallel *Noctumancer* counterspell system; reuses Tier 1 reaction prompts & `ActiveStatusEffect.immuneCapabilityIds` |
| Pool-funded skill-for-roll substitution | **Extend** `tryConsumePreRollSubstitution` (`roll_intervention.ts`) | `saves.ts`, `skills.ts` / `skill_verb_helpers.ts` | Prevents bespoke *Disciple of the Word* Truespeak-for-save/skill branches |

### [x] 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Shortcut | Chosen Generic / Polymorphic Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| *Acererak* Undead Healing | `if (vestigeId === 'acererak')` | `grantedTags: ["negative_energy_affinity"]` read by `hasNegativeEnergyAffinity` | **Yes** |
| *Kas* & *Gaia* Crit/Precision Bypass | `if (vestigeId === 'kas' \|\| vestigeId === 'gaia')` | `grantedTags: ["crit_bypass_immune:type:undead", "sneak_bypass_crit_immune:type:undead"]` (`DND35E_TAG_PREFIX.CritBypassImmunePrefix`) | **Yes** |
| *Anima Mage* Vestige Metamagic & Casting | `if (classId === 'anima_mage')` | `poolAction` (`suppressBoundVestigeRounds: 5`, `freeMetamagicNextSpell: { anyOwnedMetamagic: true }` / `{ metamagicFeatIds: ['silent_spell','still_spell'], overrideCastingTime: 'immediate' }`) + `ruleKey: "exploit_vestige_bonus_slot"` | **Yes** |
| *Noctumancer* Counterspell & Capture | `if (classId === 'noctumancer')` | `ruleOverrides`: `innate_counterspell_any_slot`, `counterspell_retain_half_slot`, `dispel_capture_cl_bonus`, `counterspell_grant_spell_immunity` | **Yes** |
| *Disciple of the Word* Truespeak Substitutions | `if (classId === 'disciple_of_the_word')` | `DnD35RollSubstitutionSpec` with `substituteSkillId: "truespeak"`, `cadence: "resource_pool"`, `poolId: "stunning_fist"` | **Yes** |
| *Knight of the Sacred Seal* Patron & *Scion of Dantalion* Favored | `if (classId === 'scion_of_dantalion')` | `ruleKey: "auto_succeed_patron_binding"` + `autoSucceedBindingVestigeIds` / `parameterizedChoice` | **Yes** |

### [x] 4. Cascading Effects & Dependency Check
- **Downward dependency (`lint:arch`):**
  - `energy_affinity.ts` and `crit_immunity.ts` are pure leaf modules importing only `protocol_keys.constants.ts` and `dnd35e.types.ts` — zero cycles possible.
  - `pact_magic.ts` already imports `pact_magic_dag.ts`; `pool_units_buffs_healing.ts` can safely call `suppressBoundVestige` from `pact_magic.ts` (verify `depcruise` stays 0 cycles).
- **SSOT Registry:** Register both new files (`src/rulesets/dnd35e/magic/energy_affinity.ts` and `src/rulesets/dnd35e/combat/crit_immunity.ts`) in `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts`.
- **Content Parity Audit (`lint:parity`):** Register every new `DND35E_RULE_KEY` and `DND35E_TAG_PREFIX.CritBypassImmunePrefix` in `protocol_keys.constants.ts` (and verify `scripts/audit-content-parity/src_consumer_index.ts` indexes them so `tag-or-schema=0` and `blocking=0`).

### [x] 5. Authentic Live-Pipeline Test Strategy
- Create `tests/dnd35e/m255_2_ext_tom_deep_primitives.test.ts` testing every primitive end-to-end through live character creation (`applyCharacterCreationToPlayer`), chronological level-ups (`applyLevelUpToActor`), live `bindVestige`, live `executePoolAbility`, live `resolveSpellCast`, live `evaluateReactiveCounterspellInterrupt`, live `resolveMeleeAttackExchange`, and live `resolveSavingThrow`:
  1. **Cluster 1 (Negative-Energy Affinity):** *Acererak* bound to living Binder heals from `negative` damage spell (*Inflict*) and takes `positive` damage from `healing` spell (*Cure*); standard living actor behaves normally.
  2. **Cluster 2 (Crit & Precision Immunity Bypass):** *Kas*-bound actor confirms critical hit & deals Sneak Attack against Undead (`immunity: critical_hits`); *Gaia*-bound actor confirms critical hit against Construct/Ooze/Undead; unbuffed attacker cannot crit them.
  3. **Cluster 3 (Anima Mage & Pact Lifecycle):**
     - *Vestige Metamagic* suppresses bound vestige for 5 rounds (passive tags/mods disappear in DAG and `executeVestigeGrantedAbility` is blocked), arms `anyOwnedMetamagic`, and lets next spell apply *Empower Spell* at 0 slot bump.
     - *Vestige Casting* casts a standard-action spell as an immediate action with free `silent_spell` + `still_spell`.
     - *Exploit Vestige* (`-5` binding check) foregoes 1 granted ability (blocked when executed) and grants +1 bonus arcane spell slot on Good Pact.
     - *Expel Vestige* removes a bound vestige early; *Tenebrous Apostate* `eternal_bondage` keeps Tenebrous permanently bound; *Scion of Dantalion* auto-succeeds Dantalion binding.
  4. **Cluster 4 (Noctumancer Counterspell & Dispel Rewards):**
     - *Innate Counterspell* counters an enemy spell by expending any equal-or-higher slot; *Retain Power* restores a half-level slot; *Capture Magic's Shadow* grants `+floor(level/2)` CL buff on next cast; *Shadow's Persistence* grants 1-minute `immuneCapabilityIds` blocking a second cast of the same spell!
  5. **Cluster 5 (Disciple of the Word Skill Substitution):**
     - *Word of Reflexes Exalted* spends 1 `stunning_fist` charge via `roll_intervention.ts` to substitute a live `truespeak` roll for a Reflex saving throw; *Word of Movement Sublime* substitutes `truespeak` for Jump/Tumble/Balance.
  6. **Cluster 6 (Bucket A JSON Parity & Live Verification):**
     - Verify `child_of_night` (`poison`/`disease` immunity, `trait:breathless`), `master_of_shadow` (`cold` immunity), `shadowblade` (`sense:see_in_darkness`, `unseen_weapon_*` pools), `knight_of_the_sacred_seal` (`aligned_strike`), `fiendbinder` (`bind_tormented_soul`), `recitation_of_the_sanguine_state`, `recitation_of_the_fortified_state`, and `sudden_ability_focus`.

### [x] 6. Task-Specific Planning Considerations *(Self-Extending)*
1. **Negative-energy damage healing cap & dead targets:** When `case 'damage'` inverts `damageType === 'negative'` to heal a `hasNegativeEnergyAffinity` target, route through `healEntity` (or clamp to `fighter.maxHp` and skip `fighter.hp <= 0` dead targets) and respect `saved && saveEffect === 'half'` (willing targets can forego saves as normal).
2. **`anyOwnedMetamagic` validation:** In `planMetamagicSubstitutions`, when `freeGrant.anyOwnedMetamagic === true`, only waive slot level increase for metamagic feats the caster **actually owns** in `casterDnd.feats` and explicitly requested in `castContext.metamagicFeatIds` (waiving the first requested owned metamagic feat, not blindly applying every metamagic feat on the sheet!).
3. **Skill substitution return value in `saves.ts`:** `tryConsumePreRollSubstitution` currently returns `substitutedValue` (a d20 natural roll 1–20). For `substituteSkillId` (where Truespeak replaces the **entire** save/check total, not just the d20 die), return `substitutedTotal?: number` alongside `substitutedValue?: number` so `saves.ts` / `skills.ts` uses `substitutedTotal` directly as the final roll total (with natural 1/20 auto-fail/succeed disabled since skill checks don't auto-fail on 1 per D&D 3.5e RAW!).
4. **Preventing regression in existing undead damage tests:** Before editing `spell_cast_effects.ts`, grep `tests/` for `'negative'` + `undead` to verify no test assumes negative-energy spells damage undead.

---

## 2. Step-by-Step Execution Plan & Concrete Integration Snippets

### Step 1 — Canonical Tier 1 & Tier 2 Leaf SPOCs + Protocol Keys
1. **`src/types/components/actor_components.types.ts` & `src/systems/status/status_apply.ts`:**
   - Extend `ActiveStatusFreeMetamagicGrant` (`metamagicFeatId?`, `metamagicFeatIds?`, `anyOwnedMetamagic?`, `overrideCastingTime?`).
   - Add `immuneCapabilityIds?: ReadonlyArray<string>` to `ActiveStatusEffect` and pass it through `applyStatusEffect` options.
2. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`:**
   - Add `DND35E_TAG_PREFIX.CritBypassImmunePrefix: 'crit_bypass_immune:'`.
   - Add `DND35E_RULE_KEY` entries:
     - `ExploitVestigeBonusSlot: 'exploit_vestige_bonus_slot'`
     - `InnateCounterspellAnySlot: 'innate_counterspell_any_slot'`
     - `CounterspellRetainHalfSlot: 'counterspell_retain_half_slot'`
     - `DispelCaptureClBonus: 'dispel_capture_cl_bonus'`
     - `CounterspellGrantSpellImmunity: 'counterspell_grant_spell_immunity'`
     - `AutoSucceedPatronBinding: 'auto_succeed_patron_binding'`
     - `RapidPactMaking: 'rapid_pact_making'`
     - `EternalBondage: 'eternal_bondage'`
3. **`src/rulesets/dnd35e/magic/energy_affinity.ts` (New Leaf SPOC):**
   ```ts
   export function hasNegativeEnergyAffinity(
     dndData: Pick<DnD35EntityData, 'creatureType'>,
     selfTags: ReadonlyArray<string>
   ): boolean {
     return (
       dndData.creatureType === 'undead' ||
       selfTags.includes(DND35E_CREATURE_TYPE_TAG.Undead) ||
       selfTags.includes('undead') ||
       selfTags.includes('negative_energy_affinity') ||
       selfTags.includes('healed_by_negative_energy')
     );
   }
   ```
4. **`src/rulesets/dnd35e/combat/crit_immunity.ts` (New Leaf SPOC):**
   ```ts
   export function resolveTargetCritImmunity(params: {
     readonly attackerSelfTags?: ReadonlyArray<string> | undefined;
     readonly targetSelfTags?: ReadonlyArray<string> | undefined;
     readonly targetImmunities?: ReadonlyArray<string> | undefined;
     readonly mode?: 'crit' | 'sneak' | undefined;
   }): { readonly immune: boolean; readonly bypassed: boolean }
   ```
   - Checks `targetImmunities.includes('critical_hits')` (or `type:undead` / `type:construct` / `type:ooze` / `type:elemental` / `type:plant` if immune); if immune, checks attacker tags matching `crit_bypass_immune:<targetTag>` (or `sneak_bypass_crit_immune:<targetTag>` when `mode === 'sneak'`, plus `*` wildcard).

### Step 2 — Wire SPOCs into Combat, Magic, Pact & Roll-Intervention Resolvers
1. **Negative-Energy Affinity (`src/rulesets/dnd35e/magic/spell_cast_effects.ts`):**
   - Route `case 'healing'` (`invertsForUndead`) through `hasNegativeEnergyAffinity`.
   - In `case 'damage'`, when `unit.damageType === 'negative'` and `hasNegativeEnergyAffinity(targetDnd, targetSelfTags)` is true, heal the target via `healEntity` (clamped to `maxHp`, respecting `saved && saveEffect === 'half'`) instead of calling `queueDamageOnEntity`.
2. **Crit & Precision Immunity Bypass:**
   - Route `combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, `combat_acf_riders.ts`, `spell_cast_effects.ts`, `spell_cast_resolver.ts`, and `spell_cast_units.ts` through `resolveTargetCritImmunity`.
3. **Extended Free-Metamagic & `immuneCapabilityIds` (`spell_cast_helpers.ts`, `spell_cast_resolver.ts`, `pool_units_buffs_healing.ts`, `effect_system.types.ts`):**
   - Support `metamagicFeatIds`, `anyOwnedMetamagic`, and `overrideCastingTime` in `DnD35PoolActionDescriptorSchema` (`status_buff`), `planMetamagicSubstitutions`, and `consumeSpellActionBudget`.
   - In `spell_cast_resolver.ts` / `spell_cast_effects.ts`, skip effect application on any target carrying an active status whose `immuneCapabilityIds` includes `spell.id` (logging immunity clearly).
4. **Pact Magic Lifecycle (`dnd35e.types.ts`, `pact_magic.ts`, `pact_magic_dag.ts`, `pool_units_buffs_healing.ts`):**
   - Add optional `suppressedUntilTurn`, `exploitedAbilityId`, `isPermanent` to `DnD35BoundVestigeState`.
   - In `pact_magic_dag.ts`, skip vestiges with `suppressedUntilTurn !== undefined && suppressedUntilTurn > currentTurn` and treat `isPermanent === true` as never expiring.
   - In `pact_magic.ts`:
     - Block `executeVestigeGrantedAbility` when vestige is suppressed or `bound.exploitedAbilityId === abilityId`.
     - Add `suppressBoundVestige(state, actorId, vestigeId, durationRounds)` (callable from `status_buff` `poolAction` when `suppressBoundVestigeRounds > 0`, picking the first active unsuppressed vestige if `vestigeId` omitted).
     - Add `expelBoundVestige(state, actorId, vestigeId)` (Rule #22 validated, re-rolls binding check to clear a non-permanent vestige).
     - Extend `bindVestige` options with `exploitAbilityId?: string` (`-5` check, grants +1 bonus arcane spell slot on Good Pact when `exploit_vestige_bonus_slot` rule override is present), `autoSucceed` when `auto_succeed_patron_binding` matches, and `rapidPact` ignoring rushed `-10` when `rapid_pact_making` is present.
5. **Counterspell & Dispel Rewards (`counterspell_interrupt.ts`, `spell_cast_effects.ts`):**
   - In `findBestCounterspellSlot`: when `hasInnateCounterspellAnySlot` (`innate_counterspell_any_slot` + available `innate_counterspell` pool charge), allow any slot of level `>= targetSpell.level`.
   - In `commitCounterspellSlotReaction`: consume `innate_counterspell` charge if used; if `counterspell_retain_half_slot`, restore 1 expended slot of level `max(1, Math.floor(targetSpell.level / 2))`; if `dispel_capture_cl_bonus`, apply 1-round `+max(1, Math.floor(targetSpell.level / 2))` `caster_level` status buff; if `counterspell_grant_spell_immunity`, apply 10-round status with `immuneCapabilityIds: [targetSpell.id]`.
   - In `spell_cast_effects.ts` (`case 'dispel'`): when a dispel removes at least one enemy spell/mystery, trigger `dispel_capture_cl_bonus` and `counterspell_grant_spell_immunity` on the caster identically!
6. **Pool-Funded Skill-for-Roll Substitution (`effect_system.types.ts`, `roll_intervention.ts`, `saves.ts`, `skills.ts`):**
   - Add `substituteSkillId: z.string().optional()` to `DnD35RollSubstitutionSpecSchema` (and make `substituteValue` optional).
   - In `tryConsumePreRollSubstitution`: when `spec.substituteSkillId` is set, compute the live skill modifier via `evaluateDnD35eEntityDAG`, roll `1d20 + skillMod`, deduct `spec.poolId` (`spec.costPerUse`), and return `{ substituted: true, substitutedTotal: skillRollTotal }`.
   - Honor `substitutedTotal` in `saves.ts` (`resolveSavingThrow`) and `skill_verb_helpers.ts` / `skills.ts`.

### Step 3 — Update Tier 3 ToM JSONs (Bucket A + Bucket B)
- **Vestiges:**
  - `kas.json`: Replace unwired `"crit_undead_allowed"` with `"crit_bypass_immune:type:undead"` and `"sneak_bypass_crit_immune:type:undead"`.
  - `gaia.json`: Add `"crit_bypass_immune:type:aberration"`, `"crit_bypass_immune:type:construct"`, `"crit_bypass_immune:type:ooze"`, `"crit_bypass_immune:type:undead"` (and matching `sneak_bypass_crit_immune:` tags).
  - `acererak.json`: Already carries `"negative_energy_affinity"` and `"healed_by_negative_energy"` — now live-wired!
- **ToM Prestige Classes (Bucket A + B):**
  - `anima_mage.json`: Wire `exploit_vestige`, `vestige_metamagic` (`suppressBoundVestigeRounds: 5`, `freeMetamagicNextSpell: { anyOwnedMetamagic: true, tradition: "arcane" }`), and `vestige_casting` (`metamagicFeatIds: ["silent_spell", "still_spell"]`, `overrideCastingTime: "immediate"`).
  - `noctumancer.json`: Wire `capture_magics_shadow`, `innate_counterspell`, `innate_counterspell_retain`, `shadows_persistence`.
  - `disciple_of_the_word.json`: Wire `word_of_movement_sublime`, `word_of_reflexes_exalted` (via `rollSubstitutions` `substituteSkillId: "truespeak"`, `poolId: "stunning_fist"`), and remaining combat words onto existing `poolAction`s (`ignore_dr`, `dispel`, `immediate_self_status`).
  - `child_of_night.json`, `master_of_shadow.json`, `shadowblade.json`, `knight_of_the_sacred_seal.json`, `fiendbinder.json`, `brimstone_speaker.json`, `bereft.json`, `acolyte_of_the_ego.json`, `scion_of_dantalion.json`, `tenebrous_apostate.json`, `shadowsmith.json`: Wire all Bucket A + Pact/Summon/Item-Overlay upgrades cleanly with zero dead tokens.
- **ToM Feats:**
  - `expel_vestige.json`, `rapid_pact_making.json`, `sudden_ability_focus.json`, `recitation_of_the_fortified_state.json`, `recitation_of_the_sanguine_state.json`: Wire onto their corresponding `ruleOverrides` / `poolAction`s.

### Step 4 — Tests, Docs, SSOT & 8-Stage Verification
- Add `tests/dnd35e/m255_2_ext_tom_deep_primitives.test.ts` (Clusters 1–6).
- Register `energy_affinity.ts` and `crit_immunity.ts` in `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_DND35E.md`.
- Check off **Task 255.2-ext** (and clean up the stale Task 255.2 sub-bullets) in `docs/MILESTONES.md`.
- Run `bun scripts/audit-content-parity.ts --write` (confirm `blocking=0, tag-or-schema=0`), refresh primitive fingerprints, and pass all 8 stages of `.\verify.bat`.
