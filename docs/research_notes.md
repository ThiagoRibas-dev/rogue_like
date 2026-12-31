# Phase 1 Research Notes — Task 255.2-ext: Tome of Magic Deep Engine Primitives

> **Milestone Context:** Phase 67 (`Milestone 255`) — Follow-up to **Task 255.2** (which delivered all 51 vestiges, 69 shadow mysteries, 65 truename utterances, 15 ToM feats, 15 ToM prestige classes, `capability_effect_bridge.ts` routing, `prestige_advancement.ts` stacking, and Save Schema v6).
> **Goal:** Wire the remaining novel Tome of Magic mechanics (PrC features, vestiges, and ToM feats that were stubbed as tag-only or minimal `status_buff` shells in Task 255.2) into reusable, zero-content-ID-branching Tier 1/Tier 2 primitives, and clean up the stale sub-bullets under `Task 255.2-ext` in `docs/MILESTONES.md`.

---

## 1. Full Inventory of Stubbed / Deferred Tome of Magic Mechanics

A live programmatic scan of all **15 Tome of Magic Prestige Classes**, **33 ToM feats**, and key **51 vestiges** surfaced **two clean buckets**:

### Bucket A — Pure JSON Wiring onto *Already-Existing* Engine Primitives (Zero New TS Needed)
These features were left as tag-only stubs in Task 255.2 even though the engine already supports their mechanics natively:
- `child_of_night.con_sustaining_shadow_3` → `"immunities": ["poison", "disease"]`.
- `child_of_night.con_sustaining_shadow_4` → `"grantedTags": ["trait:breathless", "trait:no_eat_or_sleep"]`.
- `master_of_shadow.mos_cold_immunity` → `"immunities": ["cold"]` + `"energyResistances": { "cold": 999 }`.
- `shadowblade.sb_see_in_darkness` → `"grantedTags": ["sense:see_in_darkness"]` + `sense_range:darkvision`.
- `knight_of_the_sacred_seal.aligned_strike` → existing alignment DR bypass tags / `RuleOverride`s (same pattern as Monk Ki Strike / Paladin).
- `fiendbinder.bind_tormented_soul` → existing Diehard / act-normally-at-negative-HP status tag/override for 3 rounds (`act_normally_when_disabled`).
- `recitation_of_the_sanguine_state` → `poolAction: { kind: "cleanse_conditions" }` (neutralize poison).
- `recitation_of_the_fortified_state` → `poolAction: { kind: "status_buff" }` with scaling natural armor (`floor(truenamerLevel / 3)`).
- `sudden_ability_focus` → `poolAction: { kind: "status_buff" }` granting `+2` `spell_dc` / `ability_dc` for 1 round.
- `bereft.obscure_personal_truename` & `acolyte_of_the_ego.aote_recitation_feat` → `bonusFeatGrant`.
- `brimstone_speaker.tongue_of_fire_5d6` / `8d6` & `heavenly_entreaty` / `greater_heavenly_entreaty` → pool/scaling upgrades on the class's existing `tongue_of_fire` / `heavenly_entreaty` features.
- `shadowblade.unseen_weapon_*` (`unexpected`, `ephemeral`, `shadowy`, `far_shadow`, `free_action`) → activated `poolAction`s (`deny_target_dex`, `+2d6` bonus damage, `melee_touch_attack`, `+10 ft` reach, free-action cost waiver).

### Bucket B — Genuinely Novel Reusable Engine Primitives (5 Clean Mechanism Families)
Every major deferred mechanic listed in `docs/MILESTONES.md` collapses into **5 reusable Tier 2 primitives** (with 1 small Tier 1 status-payload extension):

1. **Unified Negative-Energy Affinity SPOC (`hasNegativeEnergyAffinity`):**
   - **Problem today:** `spell_cast_effects.ts` (`case 'healing'`) only checks `creatureType === 'undead'` / `'type:undead'` / `'undead'` for `invertsForUndead`, and `case 'damage'` with `damageType === 'negative'` does **not** invert to heal undead or negative-energy-affinity targets at all!
   - **Unlocks:** **Acererak** (*Undead Healing*: `negative_energy_affinity` / `healed_by_negative_energy`), *Tomb-Tainted Soul*, and all SRD Undead vs *Inflict* / *Harm* / *Cure* spells.

2. **Unified Critical-Hit & Precision Immunity Bypass SPOC (`resolveEffectiveCritImmunity`):**
   - **Problem today:** `combat_acf_riders.ts` checks `sneak_bypass_crit_immune:<tag>` **only** for Sneak Attack, while all 5 critical-hit resolution call sites (`combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, `spell_cast_effects.ts`, `spell_cast_resolver.ts`, `spell_cast_units.ts`) compute `targetImmuneToCrits` solely from `defender.immunities.includes('critical_hits')` (ignoring attacker bypass tags). Meanwhile `kas.json` uses an unwired `"crit_undead_allowed"` tag and `gaia.json` omits precision/crit immunity bypass vs aberrations/constructs/oozes/undead.
   - **Unlocks:** **Kas** (*Undead Reaper*: `crit_bypass_immune:type:undead` + `sneak_bypass_crit_immune:type:undead`), **Gaia** (*Earth's Fury*: bypass crit/precision immunity on `type:aberration`, `type:construct`, `type:ooze`, `type:undead`), *Gravestrike*, *Golemstrike*, *Vinestrike*, and *Swift Hunter*.

3. **Extended Free-Metamagic Status + Bound-Vestige Lifecycle Primitives (`pact_magic.ts` + `spell_cast_helpers.ts`):**
   - **Problem today:**
     - `ActiveStatusEffect.freeMetamagicNextSpell` (`spell_cast_helpers.ts:685`) only supports a single fixed `metamagicFeatId` and cannot waive casting time to `immediate` or apply *any* owned metamagic feat chosen at cast time.
     - `DnD35BoundVestigeState` (`dnd35e.types.ts:573`) has no `suppressedUntilTurn`, `exploitedAbilityId`, or `isPermanent` fields, and `pact_magic.ts` has no `suppressBoundVestige` or `expelBoundVestige` SPOCs or auto-succeed patron binding check support.
   - **Unlocks:**
     - **Anima Mage**: *Vestige Metamagic* (swift action: suppress 1 bound vestige for 5 rounds → arm `anyOwnedMetamagic: true` free-metamagic status), *Exploit Vestige* (forego 1 granted ability at `-5` binding check → +1 bonus arcane spell slot on Good Pact), *Vestige Casting* (immediate action + free `['silent_spell', 'still_spell']` + `overrideCastingTime: 'immediate'`).
     - **Feats**: *Expel Vestige* (`expelBoundVestige` 1/day re-bind check), *Rapid Pact Making* (1/day full-round bind without rushed `-10`).
     - **PrCs**: *Knight of the Sacred Seal* (`patron_vestige` auto-succeed), *Scion of Dantalion* (`favored_of_dantalion` auto-succeed + suppress sign), *Tenebrous Apostate* (`eternal_bondage` permanent bound vestige).

4. **Reactive Counterspell & Dispel Reward Hooks (`counterspell_interrupt.ts` + `spell_cast_effects.ts`):**
   - **Problem today:** `findBestCounterspellSlot` only matches same-spell, `dispel`, or *Improved Counterspell* (same school +1 level); it has no generic hook for equal-or-higher-slot universal counterspelling, slot restoration, post-dispel CL boost, or temporary immunity to a countered/dispelled spell ID.
   - **Unlocks:** **Noctumancer** (*Innate Counterspell*, *Innate Counterspell: Retain Power*, *Capture Magic's Shadow*, *Shadow's Persistence*) and any future counterspell-specialist PrC/feat (e.g., *Archmage Mastery of Counterspelling*, *Spellfire*).

5. **Pool-Funded Skill-for-Roll Substitution (`roll_intervention.ts`):**
   - **Problem today:** `DnD35RollSubstitutionSpec` supports fixed `takeValue` (e.g., Take 10 / Take 11), but does not yet support **substituting a live skill check** (e.g., `substituteSkillId: 'truespeak'`) funded by a resource pool (`costPoolId: 'stunning_fist'`, `costAmount: 1`) on saves, skill checks, or opposed maneuver/spell checks.
   - **Unlocks:** **Disciple of the Word** (*Word of Movement Sublime*, *Word of the Stance Unyielding*, *Word of Reflexes Exalted*, *Word of Harm Avoided*, *Word of Mystic Deflection*, *Word of the Strike Unstoppable*, *Word of the Fist Unraveling*) and any future skill-for-save/check feat or class feature.

---

## 2. Phase 1 Checklist

### [x] 1. Console-First Composition & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Anima Mage *Vestige Metamagic* & *Vestige Casting* | Extend `ActiveStatusEffect.freeMetamagicNextSpell` (Tier 1 status payload in `actor_components.types.ts`) with `metamagicFeatIds?: string[]`, `anyOwnedMetamagic?: boolean`, `overrideCastingTime?: 'swift' \| 'immediate'` | Already lives on `ActiveStatusEffect` (JSON-serializable, save-safe); extending the existing payload avoids a parallel status field or Anima-Mage-only branch. | Keep metamagic math & slot-level waiver strictly in Tier 2 `spell_cast_helpers.ts`; Tier 1 only stores the serializable payload. | **Extend Tier 1 payload; keep logic in Tier 2** |
| Noctumancer *Shadow's Persistence* (1-min immunity to a specific countered/dispelled spell ID) | Optional `immuneSpellIds?: ReadonlyArray<string>` on `ActiveStatusEffect` (or generic `immuneCapabilityIds?: ReadonlyArray<string>`) | Any future ward (*Spell Immunity*, *Globe of Invulnerability*, *Shadow's Persistence*, *Spellblade*) can grant temporary immunity to specific capability IDs via standard timed `ActiveStatusEffect` expiration with zero custom timers. | Keep it a simple `ReadonlyArray<string>` on `ActiveStatusEffect`; do not add spell-school/level logic to Tier 1. | **Extend Tier 1 (`immuneCapabilityIds`)** |
| Negative-Energy Affinity, Crit/Precision Bypass, Pact Suppression/Expulsion, Counterspell Hooks, Skill Substitution | Tier 2 Cartridge SPOCs (`energy_affinity.ts`, `crit_immunity.ts`, `pact_magic.ts`, `counterspell_interrupt.ts`, `roll_intervention.ts`) | Strictly D&D 3.5e tabletop mechanics (positive/negative energy polarity, d20 critical confirmation, Pact Magic vestiges, Vancian counterspelling, d20 skill substitution). Composing onto Tier 1 `TagsComponent`, `StatusEffectsComponent`, `ResourcePoolComponent`, and `runValidatedAction` keeps Tier 1 ruleset-agnostic. | Lifting D&D 3.5e energy polarity or vestige bindings into Tier 1 would pollute the ruleset-agnostic Console with system-specific rules. | **Keep in Tier 2; compose on Tier 1 primitives** |

### [x] 2. Existing Primitives & Fragmentation Audit (SPOC)
- **Negative-energy inversion:** Currently **fragmented / half-wired** — `spell_cast_effects.ts:761` checks `isUndead` inline for `healing` only, while `damage` (`negative`) never checks it. **Consolidate** into a single Tier 2 leaf SPOC `hasNegativeEnergyAffinity(dndData, selfTags)` used by both `case 'healing':` and `case 'damage':`.
- **Critical-hit immunity:** Currently **fragmented across 5 call sites** (`combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, `spell_cast_effects.ts:773`, `spell_cast_resolver.ts:2211`, `spell_cast_units.ts:694`), plus a 6th site (`combat_acf_riders.ts:355`) that alone checks `sneak_bypass_crit_immune:`. **Consolidate** into a single Tier 2 SPOC `resolveTargetCritImmunity(attackerSelfTags, defenderSelfTags, defenderImmunities)` so all 6 sites honor `crit_bypass_immune:<tag>` and `sneak_bypass_crit_immune:<tag>` identically.
- **Free metamagic:** Already has a canonical SPOC in `spell_cast_helpers.ts` (`planMetamagicSubstitutions` / `commitMetamagicSubstitutions`). **Extend** in place.
- **Counterspell:** Already has a canonical SPOC in `counterspell_interrupt.ts` (`evaluateReactiveCounterspellInterrupt` / `findBestCounterspellSlot`). **Extend** in place.
- **Roll substitution:** Already has a canonical SPOC in `roll_intervention.ts` (`tryConsumePreRollSubstitution` / `collectActorRollSubstitutionCandidates`). **Extend** in place.
- **Pact binding lifecycle:** Already has a canonical SPOC in `pact_magic.ts` (`bindVestige`, `executeVestigeGrantedAbility`). **Extend** with `suppressBoundVestige` and `expelBoundVestige` (using `runValidatedAction`).

### [x] 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check
- **Zero content-ID branching:** None of the 5 primitives will ever check `if (classId === 'anima_mage')`, `if (vestigeId === 'kas')`, or `if (vestigeId === 'acererak')`.
  - *Acererak* sets `"grantedTags": ["negative_energy_affinity"]` (already present!).
  - *Kas* sets `"grantedTags": ["crit_bypass_immune:type:undead", "sneak_bypass_crit_immune:type:undead"]`.
  - *Gaia* sets `"grantedTags": ["crit_bypass_immune:type:aberration", "crit_bypass_immune:type:construct", "crit_bypass_immune:type:ooze", "crit_bypass_immune:type:undead", "sneak_bypass_crit_immune:..."]`.
  - *Anima Mage* uses declarative `poolAction` (`suppressVestigeRounds: 5`, `freeMetamagicNextSpell: { anyOwnedMetamagic: true }`) and `ruleOverrides` (`exploit_vestige_bonus_slot`).
  - *Noctumancer* uses declarative `ruleOverrides` (`innate_counterspell_any_slot`, `counterspell_retain_half_slot`, `dispel_capture_cl_bonus`, `counterspell_grant_spell_immunity`).
  - *Disciple of the Word* uses declarative `rollSubstitutions` (`substituteSkillId: 'truespeak'`, `costPoolId: 'stunning_fist'`).
- **"New Content Mod" Litmus Test:** PASS — a campaign author creating a brand-new undead-slaying vestige, negative-energy-healed race, counterspell PrC, or skill-for-save feat authors pure JSON with zero `.ts` edits.

### [x] 4. Cascading Effects Map (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| `ActiveStatusEffect.freeMetamagicNextSpell` extension & `immuneCapabilityIds` | `pool_units_buffs_healing.ts`, `counterspell_interrupt.ts`, `spell_cast_effects.ts` | `spell_cast_helpers.ts`, `spell_cast_resolver.ts`, `status_apply.ts`, save/load JSON serialization (optional fields, backwards-clean within v6) | `anima_mage.json`, `noctumancer.json`, `docs/SSOT_DND35E.md` |
| `DnD35BoundVestigeState` (`suppressedUntilTurn`, `exploitedAbilityId`, `isPermanent`) | `pact_magic.ts` (`bindVestige`, `suppressBoundVestige`, `expelBoundVestige`) | `pact_magic_dag.ts` (must skip suppressed vestiges & exploited abilities!), `executeVestigeGrantedAbility` (must block suppressed/exploited abilities!), save/load JSON | `anima_mage.json`, `knight_of_the_sacred_seal.json`, `scion_of_dantalion.json`, `tenebrous_apostate.json`, `expel_vestige.json`, `rapid_pact_making.json` |
| `hasNegativeEnergyAffinity` in `spell_cast_effects.ts` | All `damage` (`negative`) & `healing` (`invertsForUndead`) spells/SLAs/vestiges | Undead & *Acererak* targets heal from `negative` damage and take `positive` damage from `healing` | Verify existing undead tests (`m221c`, `m245`, `m255_2`, combat/spell tests) expect RAW *Inflict* healing on undead |
| `resolveTargetCritImmunity` across 6 combat/spell sites | `combat_exchange_roll_phase.ts`, `dnd35e_ranged_adapter.ts`, `combat_acf_riders.ts`, `spell_cast_effects.ts`, `spell_cast_resolver.ts`, `spell_cast_units.ts` | `attack_roll.ts` (`targetImmuneToCrits`), critical hits & sneak attacks vs undead/constructs/oozes/aberrations | `kas.json`, `gaia.json`, `protocol_keys.constants.ts` (`CritBypassImmunePrefix`), `audit-content-parity` consumer index |
| `DnD35RollSubstitutionSpec` skill-substitution + pool cost | `roll_intervention.ts`, `saves.ts`, `skills.ts` | Consumes `ResourcePoolComponent` charge via Rule #22 only when substitution triggers | `disciple_of_the_word.json`, `effect_system.types.ts` |

### [x] 5. Task-Specific Research Considerations *(Self-Extending)*
1. **Does `negative` damage healing undead break any existing tests?**
   - Some older spell tests might cast a `negative` damage spell at an undead test dummy expecting HP damage rather than healing. We must grep tests for `negative` + `undead` before implementing so any test assertion is checked against D&D 3.5e RAW.
2. **How should `suppressedUntilTurn` interact with `pact_magic_dag.ts`?**
   - Per *Tome of Magic* p. 51 (*Vestige Metamagic*), suppressing a bound vestige for 5 rounds suspends **all** of that vestige's granted powers (both passive modifiers/tags in `pact_magic_dag.ts` AND active `grantedAbilities` in `executeVestigeGrantedAbility`), while the vestige still occupies its binding slot until `expiresAtTurn`.
3. **Scope boundary for deeply exotic / campaign-narrative ToM PrC features:**
   - Out of the ~56 stubbed PrC features scanned above, **Bucket A (~22 features)** + **Bucket B's 5 core primitives (~20 features)** cover **~42+ features** cleanly and deterministically.
   - A small remaining handful (~10–14 features) are either **8-hour downtime rituals / custom creature-binding subsystems** (*Fiendbinder* `bind_fiend`/`double_command`, *Bereft* `word_of_unmaking` permanent anti-resurrection corpse mark), **permanent familiar-to-elemental transformation** (*Master of Shadow* `shadow_servant`), **shadow-crafted mundane/magic item conjuration** (*Shadowsmith* `shadow_craft_*` 5 tiers), or **hyper-specific single-vestige action-cost overrides** (*Scion of Dantalion* `swift_awe_of_dantalion`/`improved_thought_travel`/`read_multiple_thoughts`).
   - We should confirm with the user how deep to take those ~12 exotic PrC features in **Task 255.2-ext** vs. scoping them cleanly!
4. **Cleaning up `docs/MILESTONES.md` under Task 255.2-ext:**
   - Currently `Task 255.2-ext` still has two stale sub-bullets left over from `Task 255.2` (referencing the already-pruned 9 `M255.2` allowlist rows). We will clean those up when checking off `Task 255.2-ext`.

---

## 3. Open Questions for User Confirmation Before Phase 2

1. **Scope of Task 255.2-ext (Bucket A + 5 Core Primitives vs. Full PrC Deep-Wiring):**
   - **Option A (Recommended — Focused & High-Leverage):** Deliver **all of Bucket A** (pure JSON wiring for ~22 stubbed PrC/feat features onto existing primitives) + **all 5 reusable Tier 2 primitives in Bucket B** (Negative-Energy Affinity, Crit/Precision Bypass, Extended Free-Metamagic + Vestige Suppression/Exploitation/Expulsion/Patron, Reactive Counterspell & Dispel Rewards, and Pool-Funded Skill-for-Roll Substitution) + wire every matching vestige (*Acererak*, *Kas*, *Gaia*), ToM feat (*Expel Vestige*, *Rapid Pact Making*, *Sudden Ability Focus*, Recitations), and PrC (*Anima Mage*, *Noctumancer*, *Disciple of the Word*, *Knight of the Sacred Seal*, *Child of Night*, *Shadowblade*, *Brimstone Speaker*, *Tenebrous Apostate*, *Acolyte of the Ego*, *Bereft*, *Master of Shadow*, *Fiendbinder*, *Scion of Dantalion*). For the few exotic downtime/conjuration features (*Shadowsmith* `shadow_craft_*`, *Fiendbinder* `bind_fiend`, *Master of Shadow* `shadow_servant`), wire them cleanly onto existing `summon` / `item_overlay` / `poolAction` primitives where natural rather than building bespoke one-off subsystems.
   - **Option B:** Only build the 5 named primitives from `docs/MILESTONES.md` (*Anima Mage*, *Noctumancer*, *Disciple of the Word*, *Kas*, *Acererak*, *Gaia*) and leave the other PrC stubs untouched.
2. **Negative-Energy Damage Healing Undead (RAW D&D 3.5e):**
   - Confirm you want `case 'damage'` with `damageType === 'negative'` in `spell_cast_effects.ts` to **heal** actors matching `hasNegativeEnergyAffinity` (Undead + *Acererak* + `negative_energy_affinity`), matching `case 'healing'`'s `invertsForUndead` symmetry per D&D 3.5e RAW?
3. **Save Schema Version:**
   - All proposed additions (`freeMetamagicNextSpell` optional subfields, `immuneCapabilityIds`, and optional `DnD35BoundVestigeState` fields) are strictly additive optional fields on existing v6 structures with zero renamed/removed fields. Keep `CURRENT_SAVE_SCHEMA_VERSION = 6` (no bump needed)?
