# Milestone 255 (Phase 67) — Phase 1 Research Notes
## Task 255.1b: Tome of Battle — Full Official 9-Discipline Maneuver & Stance Catalog (~204 Entries) + Reusable Capability & Strike Primitives

> **Phase:** Phase 1 — Research Pass (Problem Space & Architectural Discovery — Pass 1)
> **Milestone:** Milestone 255 → **Task 255.1b** in `docs/MILESTONES.md` (follows committed `255.1a` `faeee015`)
> **Architectural Mandates:** `AGENTS.md` Rules #14, #16, #17, #21, #22 + **Unified Capability Invariant** (spells, SLAs, psionics, maneuvers, mysteries, utterances, and pool abilities share one effect/status/action-economy foundation) + **Pre-1.0 Zero Legacy Fallbacks**.
> **Official Rules Sources:** `srd.dndtools.org`, `realmshelps.net`, `new.dndtools.org`, `dndtools.one` (*Tome of Battle: The Book of Nine Swords*, Chapter 4 pp. 47–95).

---

## Phase 1 Research Checklist

- [x] **Console-First Composition & Anti-Silo Trade-Off Check** (§1 — Generalization & Anti-Silo Decision Table)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (§2 — Full 9-Discipline Inventory, Unwired Schema Fields, Spell-Only Silos, and 6 Reusable Primitive Gaps)
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check** (§3 — Tier Map + "New Content Mod" Litmus Test)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (§4 — Cascading Effects Matrix)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (§5 — 5 Task-Specific Risks, Scope & Phasing Questions)

---

## 0. Current Baseline & Official Catalog Scope

- **Existing authored maneuvers (`public/data/rulesets/dnd35e/maneuvers/`):** **28** files (0 parity findings, 0 allowlisted).
- **Complete official *Tome of Battle* catalog (Levels 1–9 across all 9 disciplines):** Exactly **208** maneuvers & stances (**180 new JSON entries** to author in Phase 3):
- **Local Reference Corpus:** All 208 maneuvers & stances, raw rules, and master indexes are fully fetched and archived in `docs/dnd35e/corpus/compendium/maneuvers/` (all 208 `.md` files + `README.md`), `docs/dnd35e/corpus/compendium/sources/rules/blade-magic.md`, and `docs/dnd35e/corpus/rules/magic/blade_magic.md`.

| Discipline | Primary Class(es) | Key Skill | Existing | Remaining | Total | Iconic Mechanical Archetypes Covered | Local Corpus Path |
| --- | --- | --- | ---: | ---: | ---: | --- | --- |
| **Desert Wind** | Swordsage | Tumble | 3 | 24 | 27 | Fire boosts, cones/lines/bursts, ranged touch, flying/wall charges, fire retaliation stance, elemental summon (*Distracting Ember*) | [`compendium/maneuvers/desert_wind/`](docs/dnd35e/corpus/compendium/maneuvers/desert_wind/) |
| **Devoted Spirit** | Crusader | Intimidate | 5 | 21 | 26 | Healing strikes/bursts, alignment charges, anti-ally-attack auras (*Iron Guard's Glare*, *Thicket of Blades*), lethal-save stance (*Immortal Fortitude*), ally shield counters | [`compendium/maneuvers/devoted_spirit/`](docs/dnd35e/corpus/compendium/maneuvers/devoted_spirit/) |
| **Diamond Mind** | Warblade, Swordsage | Concentration | 3 | 19 | 22 | Concentration-replaces-save/dmg/multiplier (*Insightful/Nightmare Blades*), touch strike, initiative boost, swift move, iterative avalanche, *Time Stands Still* (2 full attacks) | [`compendium/maneuvers/diamond_mind/`](docs/dnd35e/corpus/compendium/maneuvers/diamond_mind/) |
| **Iron Heart** | Warblade | Balance | 2 | 19 | 21 | Multi-target adjacent strikes (*Steel Wind*, *Mithral Tornado*, *Adamantine Hurricane*), condition purge (*Iron Heart Surge*), attack/save reroll counters, +100 dmg finisher | [`compendium/maneuvers/iron_heart/`](docs/dnd35e/corpus/compendium/maneuvers/iron_heart/) |
| **Setting Sun** | Swordsage | Sense Motive | 2 | 18 | 20 | Opposed trip/throws + line throws (*Comet/Ballista/Tornado Throw*), position swap (*Clever Positioning*), Sense Motive AC, attack-redirect counters (*Scorpion Parry*, *Fool's Strike*) | [`compendium/maneuvers/setting_sun/`](docs/dnd35e/corpus/compendium/maneuvers/setting_sun/) |
| **Shadow Hand** | Swordsage | Hide | 3 | 22 | 25 | Shadow teleports (*Jaunt/Stride/Blink* — Std/Move/Swift), ranged touch shadow strikes, invisibility boost, ability/energy drain, paralysis, random-table finisher (*Five-Shadow Creeping Ice*) | [`compendium/maneuvers/shadow_hand/`](docs/dnd35e/corpus/compendium/maneuvers/shadow_hand/) |
| **Stone Dragon** | All 3 | Balance | 3 | 21 | 24 | Ground-contact `initiationCondition`, DR/hardness bypass, temporary DR strikes, bull rush/overrun/trample charges, immobilize/action-denial strikes, crit immunity stance, CON damage | [`compendium/maneuvers/stone_dragon/`](docs/dnd35e/corpus/compendium/maneuvers/stone_dragon/) |
| **Tiger Claw** | Warblade, Swordsage | Jump | 2 | 21 | 23 | Jump-check strikes, pouncing charge, extra weapon attacks (*Dancing/Raging Mongoose*), on-crit stacking stance (*Blood in the Water*), on-drop AoE/rend boosts, save-or-die (*Feral Death Blow*) | [`compendium/maneuvers/tiger_claw/`](docs/dnd35e/corpus/compendium/maneuvers/tiger_claw/) |
| **White Raven** | Crusader, Warblade | Diplomacy | 5 | 15 | 20 | Ally-empowering charges (*Battle/War Leader's/War Master's Charge*), ally free-attack/move/initiative boosts (*White Raven Tactics*, *Flanking Maneuver*, *Order Forged from Chaos*), flanking/AoO stances | [`compendium/maneuvers/white_raven/`](docs/dnd35e/corpus/compendium/maneuvers/white_raven/) |
| **TOTAL** | | | **28** | **180** | **208** | | |

---

## 1. Console-First Composition & Anti-Silo Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Maneuvers targeting tiles, allies, or ranged enemies (*Shadow Jaunt/Stride/Blink*, *Distracting Ember*, *White Raven Tactics*, *Fan the Flames*, *Shadow Garrote*) | Reuse Tier 1 `enterTargetingMode` & `pickLivingTargetAtPosition` (`src/systems/targeting_primitives.ts`) | Console targeting mode already handles range-capped tile selection, hostile/ally/structural filtering, and AoE aim without ruleset coupling. | Range formulas (`close`, `fixed` ft, melee reach) and maneuver initiation stay in Tier 2 `ability_handlers_combat.ts`. | **Reuse Tier 1 `targeting_primitives.ts`; extend Tier 2 maneuver targeting** |
| On-hit melee Strike secondary effects (*Dazing Strike*, *Drain Vitality*, *Mountain Tombstone Strike*, *Enervating Shadow Strike*, *Clever Positioning*, *Death Mark*, *Rallying Strike*, *Five-Shadow Creeping Ice*) | Compose onto Tier 2 `executeUnifiedCapabilityEffects` (`capability_effect_bridge.ts`) — already used by Spells, Psionics, AoE Strikes, Boosts, Counters | **One ~25-line bridge call** in `strike_on_hit_effects.ts` immediately reuses all 25+ `DnD35SpellEffectUnit` types (`condition`, `ability_harm`, `energy_drain`, `save_or_die`, `healing`, `swap_positions`, `random_effect_table`, `dispel`, `planar_transit`, `summon`, `spatial_field`) for melee strikes and post-hit AoEs with zero duplicate resolvers. | Keep physical weapon roll/damage math in `combat_exchange_pipeline.ts`; `effectUnits` run only on confirmed hits (or post-hit burst). | **Compose melee strikes onto `capability_effect_bridge.ts`** |
| Spell-only `retaliation_rider` lookup in `retaliation_resolver.ts:201–215` | Extend `collectDirectSpellRetaliationRiders` to query `resolveActiveStatusCapabilitySource` + `resolveActiveMartialStanceDefinitions` | Unblocks *Holocaust Cloak*, *Rising Phoenix*, and future Psionic/Mystery/Soulmeld retaliation shields through one unified capability path instead of duplicating retaliation logic. | Keep retaliation damage resolution in Tier 2 `retaliation_resolver.ts`. | **Generalize `retaliation_resolver.ts` onto unified capability sources** |
| 11+ Charge Strikes (*Battle/War Leader's/War Master's Charge*, *Pouncing Charge*, *Searing/Salamander Charge*, *Doom/Radiant/Law/Chaos Charge*, *Charging Minotaur*) | Compose onto existing Tier 2 `executeDnD35eChargeAction` (`charge_resolver.ts:622`) by accepting optional `strikeOverlay` + `chargeOverrides` (`noAoO`, `allowFullAttack`, `flyDuringCharge`, `flatDamageBonus`, `bullRushOnHit`) | Prevents a parallel charge movement/line-validation/AoO implementation; reuses `validateChargeLine`, `displaceEntityAlongVector`, and `resolveDnD35eMeleeAttack` (including deferred reaction prompts!). | Keep D&D 3.5e charge geometry & AoO rules in Tier 2 `charge_resolver.ts` (not Tier 1 Console). | **Extend Tier 2 `charge_resolver.ts` SPOC; compose Charge Strikes onto it** |
| Attack & save reroll Counters (*Lightning Recovery*, *Iron Heart Focus*) | Compose onto existing Tier 2 `tryExecuteDeclarativeRollReroll` (`roll_intervention.ts:498`) / `runAttackRollWithDeclarativeReroll` (`strike_shared_phases.ts:135`) | Reuses the single-reroll anti-recursion guard, bonus delta (`+2` for *Lightning Recovery*), and outcome logging already shared by Luck feats, Cleric domains, and Psionic Luck. | Counter card expenditure & immediate-action cost stay in `maneuver_counter_units.ts`. | **Compose `reroll_attack_or_save` onto existing reroll hooks** |
| Reactive combat-trigger stances (*Blood in the Water* on-crit stack, *Pearl of Black Doubt* on-miss stack, *Shifting Defense* on-miss 5-ft step, *Thicket of Blades* 5-ft step AoO, *Stance of Alacrity* free counter/rd, *Press the Advantage* 2× 5-ft step) | Express via declarative `RuleOverride` keys & generic `DnD35ReactiveCombatTrigger` entries on `DnD35ManeuverStanceProfile` (and `EffectBundle`) | Any feat, stance, item, or spell can reuse `five_foot_step_provokes_aoo`, `extra_five_foot_step_per_round`, `free_counter_once_per_round`, `exploding_max_damage_dice`, `on_crit_stacking_bonus`, `on_miss_vs_self_stacking_ac`, `on_miss_vs_self_free_step` without stance-ID checks. | Avoid building an arbitrary Turing-complete scripting engine in Tier 1; keep triggers to a small, exhaustive discriminated union of tactical combat hooks. | **Add bounded generic `RuleOverride`s + stance reactive hooks in Tier 2** |
| Move-action & utility maneuvers (*Shadow Jaunt/Stride/Blink*, *Iron Heart Surge*, *White Raven Tactics*, *Order Forged from Chaos*, *Quicksilver Motion*, *Moment of Alacrity*) | Add `'move'` to `DnD35ManeuverDefinitionSchema.actionCost` (already supported by `action_economy.ts:225` & `capability_action_economy.ts`!) and support targeted/tile/ally `boost` / `utility` execution via `capability_effect_bridge.ts` | Zero new action-economy code needed; `planar_transit`, `dispel`, `summon`, and ally initiative/action-refresh units become reusable by spells, psionics, mysteries, and maneuvers alike. | Do not invent a 5th `maneuverType` if official ToB classifies non-strike/boost/counter maneuvers cleanly (or add `'utility'` explicitly as a 5th polymorphic unit in `MANEUVER_TYPE_UNITS` — see §5 Q1). | **Add `'move'` action cost + unified utility/targeted execution in Tier 2** |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

### 2.1 Already-Declared Schema Fields That Are Currently Unwired (Must Wire First!)
In `src/rulesets/dnd35e/types/system/maneuver_system.types.ts:82–88`, **5 fields** were already added to `DnD35ManeuverStrikeProfileSchema` in `255.1a` but are NOT yet consumed by `maneuver_strike_unit.ts` / `strike_on_hit_damage.ts`:
1. `aoeExcludeAllyTags` (`maneuver_system.types.ts:82`) — not forwarded to `aoeSavePayload.excludedTargetTagsAny` in `maneuver_strike_unit.ts:105`.
2. `rangedTouchAttack` (`maneuver_system.types.ts:83`) — not routed in `maneuver_strike_unit.ts` or `ability_handlers_combat.ts` (*Fan the Flames*, *Shadow Garrote*, *Shadow Noose*).
3. `convertsAllWeaponDamageType` (`maneuver_system.types.ts:84`) — not applied in `strike_on_hit_damage.ts` (*Burning Brand*, *Emerald/Elemental conversions*).
4. `bypassDamageReductionTypes` (`maneuver_system.types.ts:87`) — not appended to `strikeOverlay.extraBypassTags` in `maneuver_strike_unit.ts:239`.
5. `noStrengthBonus` (`maneuver_system.types.ts:88`) — not respected in `strike_on_hit_damage.ts`.

### 2.2 Six Bounded, Reusable Engine Primitive Gaps Surfaced by the Full ~204 Catalog

| # | Gap / Missing Reusable Primitive | Affected ToB Maneuvers (Examples) | Canonical SPOC Owner to Extend |
| --- | --- | --- | --- |
| **G1** | **Melee-hit `effectUnits` & post-hit AoE burst execution** — `maneuver_strike_unit.ts` only invokes `executeUnifiedCapabilityEffects` for standalone AoE strikes, ignoring `maneuverDef.effectUnits` on melee strikes | ~35+ strikes: *Dazing Strike*, *Disrupting Blow*, *Stone Vise*, *Drain Vitality*, *Bloodletting Strike*, *Strength Draining Strike*, *Bonesplitting Strike*, *Mountain Tombstone Strike*, *Enervating Shadow Strike*, *Feral Death Blow*, *Clever Positioning*, *Death Mark*, *Rallying Strike*, *Castigating Strike*, *Strike of Righteous Vitality*, *Five-Shadow Creeping Ice*, *Hand of Death*, *Obscuring Shadow Veil*, *Clinging Shadow Strike* | `strike_on_hit_effects.ts` + `maneuver_strike_unit.ts` → `capability_effect_bridge.ts` |
| **G2** | **General Strike Modes (`attackRoutineMode`, `multiTargetMode`, `chargeStrike`, `rangedTouchAttack`, `extraFlatDamage`, `damageMultiplier`, `skillReplacesDamage`, `woundedTargetBonusDice`, extended `preAttackSkillCheck`)** | ~38+ strikes: *Steel Wind*, *Mithral Tornado*, *Adamantine Hurricane*, *Flashing Sun*, *Time Stands Still*, *Avalanche of Blades*, *Ruby/Diamond Nightmare Blade*, *Insightful / Greater Insightful Strike*, *Strike of Perfect Clarity*, *Finishing Move*, *Claw at the Moon*, *Soaring Raptor Strike*, *Death from Above*, *Shadow Blade Technique*, + all 11 Charge Strikes (*Pouncing Charge*, *Battle/War Leader's/War Master's Charge*, *Searing/Salamander Charge*, *Doom/Radiant/Law/Chaos Charge*, *Charging Minotaur*) + 3 Ranged Touch Strikes (*Fan the Flames*, *Shadow Garrote*, *Shadow Noose*) | `maneuver_strike_unit.ts`, `charge_resolver.ts`, `combat_exchange_pipeline.ts`, `strike_on_hit_damage.ts`, `ability_handlers_combat.ts` |
| **G3** | **Move-action & Utility / Ally-Targeted / Tile-Targeted Maneuvers** (`actionCost: 'move'`, `rangeFt`, `targetScope: 'self' | 'ally' | 'allies_in_radius' | 'tile'`, plus reusable `initiative_shift` / `grant_ally_action` / `cleanse_conditions` effect units) | ~14 maneuvers: *Shadow Jaunt/Stride/Blink*, *Iron Heart Surge*, *Distracting Ember*, *White Raven Tactics*, *Order Forged from Chaos*, *Moment of Alacrity*, *Quicksilver Motion*, *Sudden Leap*, *Iron Heart Endurance*, *Tactical Strike*, *Flanking Maneuver*, *Swarming Assault*, *Lion's Roar*, *Clarion Call*, *Fountain of Blood* | `maneuver_system.types.ts`, `maneuver_type_units.ts`, `ability_handlers_combat.ts`, `spell_cast_effects.ts` (for reusable `effectUnits`) |
| **G4** | **Counter Unit Completions** (`flatBonusScalesWithIl`, `evadeMode: 'away_from_attacker' | 'adjacent_to_attacker'`, `touchDamageDice` on `counter_melee_strike`, real save/attack reroll wiring on `reroll_attack_or_save`, ally-window counters via `evaluateAllyAttackInterceptReactions`) | ~12 counters: *Diamond Defense*, *Leaping Flame*, *Mirrored Pursuit*, *Fire Riposte*, *Lightning Recovery*, *Iron Heart Focus*, *Shield Block*, *Shield Counter*, *Scorpion Parry*, *Manticore Parry*, *Fool's Strike*, *Counter Charge* | `maneuver_counter_registry.ts`, `maneuver_counter_units.ts`, `saving_throw_resolver.ts`, `combat_exchange_roll_phase.ts`, `immediate_reactions.ts` |
| **G5** | **Unified Retaliation Riders & Reactive Stance Hooks** (generalize `retaliation_resolver.ts` beyond `sys.spells`, plus declarative `RuleOverride`s & stance triggers: `five_foot_step_provokes_aoo`, `extra_five_foot_step_per_round`, `free_counter_once_per_round`, `exploding_max_damage_dice`, `take_eleven_once_per_round`, `on_crit_stacking_bonus`, `on_miss_vs_self_stacking_ac`, `on_miss_vs_self_free_step`, `on_drop_foe_free_aoo`, `lethal_save_survive_at_1hp`) | ~14 stances: *Holocaust Cloak*, *Rising Phoenix*, *Thicket of Blades*, *Press the Advantage*, *Stance of Alacrity*, *Aura of Chaos*, *Aura of Perfect Order*, *Immortal Fortitude*, *Blood in the Water*, *Pearl of Black Doubt*, *Shifting Defense*, *Prey on the Weak*, *Ghostly Defense*, *Crushing Weight of the Mountain* | `retaliation_resolver.ts`, `dnd35e_dag_adapter.ts`, `action_economy.ts`, `reaction_orchestrator.ts`, `combat_exchange_roll_phase.ts`, `combat_exchange_pipeline.ts` |
| **G6** | **Boost & Strike On-Hit / On-Drop / Ally-Coordination Hooks** (`onDropFoeEffect` for *Fountain of Blood* / *Lion's Roar* / *Clarion Call*; `onHitAlliesFreeAttack` / `onHitAlliesFreeStep` for *Flanking Maneuver* / *Swarming Assault* / *Tactical Strike*; `rendOnMultiHit` for *Girallon Windmill Flesh Rip*) | ~8 boosts/strikes across Tiger Claw & White Raven | `combat_exchange_roll_phase.ts` (`finalizePostHitStrikeFollowup`), `strike_on_hit_effects.ts`, `maneuver_type_units.ts` |

### 2.3 Canonical SPOCs Already Verified Ready to Reuse As-Is
- `capability_action_economy.ts` (`validateCapabilityActionCost` / `commitCapabilityActionCost`) — already supports `'move'` via `consumeActionCostFromBudget` (`action_economy.ts:225`)!
- `capability_effect_bridge.ts` (`executeUnifiedCapabilityEffects`) + `capability_status_source.ts` — already projects `maneuver:*` buffs, modifiers, `ruleOverrides`, `weaponStrikeRiders`, and `isOriginSuppressedByAntimagic`!
- `declarative_strike_riders.ts` — already supports `aligned_damage` (with `flatBonusPerCasterLevelMultiplier` + cap), `per_weapon_extra_attack` (*Dancing/Raging Mongoose*!), `sustained_damage` (*Lingering Inferno*), `dr_penetration`, `knockback_on_hit` (*Colossus Strike*), `apply_status_bundle` (with `damageReduction` for *Stone/Iron/Adamantine Bones*, `excludeSourceActorFromTargetGrants` for *Leading the Attack*), `opposed_trip_throw` (*Mighty/Devastating/Comet/Soaring Throw*), and `crit_gated_save`!
- `spell_system.types.ts` — already supports `planar_transit` (*Shadow Jaunt/Stride/Blink*), `summon` (*Distracting Ember*), `dispel` (*Iron Heart Surge*), `swap_positions` (*Clever Positioning*), `ability_harm` (*Drain Vitality*, *Bloodletting Strike*, *Strength Draining Strike*, *Bonesplitting Strike*, *Mountain Tombstone Strike*, *Hamstring Attack*, *Mind Strike*), `energy_drain` (*Enervating Shadow Strike*), `save_or_die` (*Feral Death Blow*), `random_effect_table` (*Five-Shadow Creeping Ice*), `spatial_field` (*Ring of Fire*, *Salamander Charge*), `healing` (*Strike of Righteous Vitality*, *Rallying Strike*), and `condition`!
- `cleave_whirlwind.ts` (`resolveWhirlwindTargets`) — ready for multi-target adjacent strikes!

---

## 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Tier 1 Console:** Zero changes needed — reuses `targeting_primitives.ts`, `stance.system.ts`, `tactical_deck.system.ts`, `status-effect.system.ts`, `movement_displacement.ts`, `reaction_prompt.ts`.
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):** All 6 primitive gaps (**G1–G6**) are expressed strictly as generic, schema-driven mechanisms (`strikeProfile`, `stanceProfile`, `boostProfile`, `counterProfile`, `effectUnits`, `RuleOverride` keys, and polymorphic `MANEUVER_TYPE_UNITS` / `MARTIAL_COUNTER_UNITS`). **Zero maneuver-ID, discipline-ID, or class-ID branches in `.ts`!**
- **Tier 3 System Content (`public/data/rulesets/dnd35e/maneuvers/*.json`):** All ~175 new official maneuvers & stances authored purely as Zod-validated JSON and registered in `src/rulesets/dnd35e/system_content_maneuver_ids.ts`.
- **"New Content Mod" Litmus Test:** Any campaign author adding a custom 10th martial discipline (e.g., *Falling Star*, *Coin's Edge*, *Fool's Grip*) with charge strikes, teleport maneuvers, counter-rerolls, retaliation stances, or post-hit AoE bursts will require **0 `.ts` edits**!

---

## 4. Cascading Effects Matrix

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Wire `effectUnits` on melee strike hits + extend `strikeProfile` (`G1`, `G2`) | `maneuver_system.types.ts`, `maneuver_strike_unit.ts`, `charge_resolver.ts`, `ability_handlers_combat.ts` | `combat_exchange_pipeline.ts`, `strike_on_hit_damage.ts`, `strike_on_hit_effects.ts`, `pending_reaction_resolver.ts` (deferred charge/strike replay) | `docs/ssot/ssot_dnd35e.json`, `primitives-cartridge.jsonl` fingerprints |
| Add `actionCost: 'move'` + utility/ally/tile maneuver targeting (`G3`) | `maneuver_system.types.ts`, `maneuver_type_units.ts`, `ability_handlers_combat.ts` | `dnd35e_ui_hotbar.ts`, `capability_action_economy.ts` (already supports `'move'`), `capability_effect_bridge.ts` | Reusable by `M255.2` Mysteries/Utterances & `M255.3` Psionics/Soulmelds |
| Complete `MARTIAL_COUNTER_UNITS` reroll, approach-teleport, touch-counter, ally-counter (`G4`) | `maneuver_counter_registry.ts`, `maneuver_counter_units.ts` | `saving_throw_resolver.ts`, `combat_exchange_roll_phase.ts`, `immediate_reactions.ts`, `pending_reaction_resolver.ts` | Zero breaking changes to existing M255.1a counter tests |
| Generalize `retaliation_resolver.ts` + stance/boost reactive hooks (`G5`, `G6`) | `retaliation_resolver.ts`, `dnd35e_dag_adapter.ts`, `action_economy.ts`, `reaction_orchestrator.ts` | `combat_exchange_roll_phase.ts`, `combat_exchange_pipeline.ts`, `dnd35e_melee_helpers.ts` | `protocol_keys.constants.ts` (new canonical `RuleOverride` constants) |
| Author ~175 official maneuvers in `public/data/rulesets/dnd35e/maneuvers/*.json` | `system_content_maneuver_ids.ts`, `loader.ts` | `scripts/run-validator.ts` (disk parity), `scripts/audit-content-parity.ts` (`[5d/8] lint:parity` — 0 prose-only findings), `CONTENT_PARITY_REPORT.md`, `content_parity_baseline.json`, `dist/.../system_content.bundle.json` | Character Builder / Level-Up maneuver pickers auto-populate all 9 disciplines (Levels 1–9)! |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

1. **Sub-Phasing & Commit Hygiene for ~175 Maneuvers (Rule #14 — Prefer SMALL changes):**
   - Authoring 6 reusable engine primitive extensions + ~175 JSON maneuvers + live-pipeline tests in a single monolithic edit risks hasty JSON definitions and massive unwieldy diffs.
   - **Recommended split inside Milestone 255.1b** (each pass verified cleanly with `verify.sh`):
     - **255.1b-0 (Engine Primitives Pass):** Wire **G1–G6** + live-pipeline unit/integration tests proving every single new primitive works end-to-end.
     - **255.1b-1 (Discipline Batch 1 — Core Martial Trio):** *Iron Heart* (~18), *Diamond Mind* (~18), *White Raven* (~17) → ~53 maneuvers.
     - **255.1b-2 (Discipline Batch 2 — Elemental & Shadow Trio):** *Desert Wind* (~23), *Shadow Hand* (~22), *Setting Sun* (~17) → ~62 maneuvers.
     - **255.1b-3 (Discipline Batch 3 — Brute & Devotion Trio):** *Devoted Spirit* (~18), *Stone Dragon* (~21), *Tiger Claw* (~21) → ~60 maneuvers.
   - **Question for User:** Do you want to run 255.1b in this 4-pass cadence (Primitives → Batch 1 → Batch 2 → Batch 3) and should we include the optional ToB Prestige Classes (*Jade Phoenix Mage*, *Ruby Knight Vindicator*, *Eternal Blade*) as a follow-up **255.1b-4** pass or defer them?

2. **`maneuverType` for Non-Strike/Non-Boost/Non-Counter Maneuvers (*Shadow Jaunt/Stride/Blink*, *Iron Heart Surge*, *Order Forged from Chaos*):**
   - In *Tome of Battle* RAW, *Shadow Jaunt/Stride/Blink*, *Iron Heart Surge*, and *Order Forged from Chaos* have **no subtype** (listed simply as `Shadow Hand 2`, `Iron Heart 3`, `White Raven 6` — neither Strike, Boost, Counter, nor Stance).
   - Adding `'utility'` (or `'other'`) as a 5th enum member to `DnD35ManeuverDefinitionSchema.maneuverType` + a 5th polymorphic unit in `MANEUVER_TYPE_UNITS` is far cleaner and truer to RAW than mislabeling *Shadow Jaunt* as a `'boost'` or `'strike'` (since Swordsage *Dual Boost* must NOT waive *Shadow Blink*, and *Mastery of Nine* strike bonuses must NOT apply to *Iron Heart Surge*!).
   - **Verdict:** Recommend adding `maneuverType: 'utility'` (representing RAW subtype-less maneuvers) to `MANEUVER_TYPE_UNITS`.

3. **Stone Dragon Ground-Contact `initiationCondition` Consistency:**
   - Official *ToB* p. 81 mandates that **all** Stone Dragon maneuvers & stances require the initiator to be in physical contact with the ground (`initiationCondition: { selfTagsNone: ['movement:flying', 'movement:swimming', 'condition:levitating'] }`).
   - Existing `mountain_hammer.json`, `stone_bones.json`, `stonefoot_stance.json` should be verified to use the exact same canonical tag gate across all 24 Stone Dragon entries!

4. **Rule #22 Deferred Reaction Prompt Safety on Charge Strikes & Multi-Target Strikes:**
   - In `255.1a`, we established strict Rule #22 `Validate → Execute → Commit` with `deferredStrikeManeuver` so melee strikes never expend cards or actions early when a defender triggers an `auto_pause_prompt` reaction.
   - When adding **Charge Strikes** (`charge_resolver.ts`), **Ranged Touch Strikes**, and **Multi-Target Strikes** (*Steel Wind* / *Mithral Tornado* / *Adamantine Hurricane*), we MUST preserve this invariant:
     - Charge Strikes validate reach/path/budget BEFORE moving and pass `deferredStrikeManeuver` through `resolveDnD35eMeleeAttack` (and only expend the card + action budget once the charge resolves, not on `deferred: true`).
     - Multi-Target Strikes only expend the card + action once at least the first attack resolves (or defer cleanly on prompt).

5. **File Length (`<= 300 lines`), Parity Gate (`[5d/8] lint:parity`), and Bundle Budget:**
   - Keep any new helper modules strictly `<= 300` lines (e.g., splitting new strike/stance reactive helpers cleanly into focused files like `maneuver_charge_and_multi.ts` / `stance_reactive_triggers.ts` rather than bloating `maneuver_strike_unit.ts` or `combat_exchange_roll_phase.ts`).
   - Every single authored maneuver JSON must pass `[5d/8] lint:parity` with **0 prose-only findings and 0 allowlist additions**, and every discipline's prerequisite tree (`minManeuversInDiscipline`) must be RAW-accurate so Level 1–20 builds validate cleanly.
