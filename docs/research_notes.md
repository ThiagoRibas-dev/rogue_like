# Research Notes — Task 255.1b-3: Tome of Battle Discipline Batch 3 — Brute & Devotion Trio (63 Remaining + 10 Existing Entries)

> **Phase:** Phase 1 — Research Pass (Problem Space, Corpus Audit & Primitive Gap Discovery)
> **Scope:** Author all **63** remaining official maneuvers & stances across **Devoted Spirit** (21), **Stone Dragon** (21), and **Tiger Claw** (21) from `docs/dnd35e/corpus/compendium/maneuvers/`, plus audit & polish the **10** already-authored maneuvers in those 3 disciplines. Completing this batch brings the Tome of Battle registry from **145 → 208 / 208** (100% official ToB maneuver coverage).
> **Goal:** Zero flavor-only degradation, zero content-ID branches, 100% generic/reusable primitives, and authentic live-pipeline tests.

---

## Phase 1 Research Checklist

- [x] **Console-First Composition & Anti-Silo Trade-Off Check** (§2)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (§3)
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check** (§4)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (§5)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (§6 — 5 domain nuances investigated)

---

## 1. Corpus Audit Summary (63 Remaining + 10 Existing Entries)

All **73** verbatim compendium `.md` files under `docs/dnd35e/corpus/compendium/maneuvers/{devoted_spirit,stone_dragon,tiger_claw}/` and all **10** existing JSON files under `public/data/rulesets/dnd35e/maneuvers/` were audited against current engine primitives.

| Discipline | Compendium Total | Already Authored | Remaining (255.1b-3) | Expressible Today (Pure JSON) | Require Reusable Primitives / Fixes |
| --- | :-: | :-: | :-: | :-: | :-: |
| **Devoted Spirit** | 26 | 5 (`crusaders_strike`, `divine_surge`, `martial_spirit`, `revitalizing_strike`, `vanguard_strike`) | **21** | **3** (`foehammer`, `shield_block`, `aura_of_chaos`) | **18** (`iron_guards_glare`, `defensive_rebuke`, `thicket_of_blades`, `entangling_blade`, `daunting_strike`, `doom_charge`, `law_bearer`, `radiant_charge`, `tide_of_chaos`, `aura_of_perfect_order`, `aura_of_triumph`, `aura_of_tyranny`, `rallying_strike`, `castigating_strike`, `shield_counter`, `divine_surge_greater`, `immortal_fortitude`, `strike_of_righteous_vitality`) |
| **Stone Dragon** | 24 | 3 (`mountain_hammer`, `stone_bones`, `stonefoot_stance`) | **21** | **4** (`elder_mountain_hammer`, `iron_bones`, `ancient_mountain_hammer`, `adamantine_bones`) | **17** (`charging_minotaur`, `stone_vise`, `bonecrusher`, `crushing_weight_of_the_mountain`, `roots_of_the_mountain`, `stone_dragons_fury`, `bonesplitting_strike`, `boulder_roll`, `overwhelming_mountain_strike`, `giants_stance`, `mountain_avalanche`, `crushing_vise`, `irresistible_mountain_strike`, `colossus_strike`, `earthstrike_quake`, `strength_of_stone`, `mountain_tombstone_strike`) |
| **Tiger Claw** | 23 | 2 (`hunters_sense`, `wolf_fang_strike`) | **21** | **3** (`blood_in_the_water`, `soaring_raptor_strike`, `pouncing_charge`) | **18** (`sudden_leap`, `claw_at_the_moon`, `rabid_wolf_strike`, `flesh_ripper`, `leaping_dragon_stance`, `wolverine_stance`, `death_from_above`, `fountain_of_blood`, `dancing_mongoose`, `rabid_bear_strike`, `wolf_climbs_the_mountain`, `hamstring_attack`, `prey_on_the_weak`, `swooping_dragon_strike`, `girallon_windmill_flesh_rip`, `raging_mongoose`, `wolf_pack_tactics`, `feral_death_blow`) |
| **Total** | **73** | **10** *(5 polish items identified below)* | **63** | **10 (16%)** | **53 (84%)** |

---

### Complete 73-Maneuver Inventory & Primitive Mapping

#### A. Devoted Spirit (26 Total: 5 Existing + 21 Remaining)

| ID | Lvl / Type | Verbatim RAW Summary | Status / Cluster |
| --- | --- | --- | --- |
| `crusaders_strike` | L1 Strike | Hit foe with differing alignment → heal self/ally (10 ft) `1d6 + IL (max +5)`. | **Existing** — *Polish:* add `relation:alignment_differs` gate (§6.1) |
| `vanguard_strike` | L1 Strike | Hit foe → allies gain `+4` attack vs target until start of your next turn. | **Existing** — matches RAW |
| `martial_spirit` | L1 Stance | Each successful melee attack heals self or ally (30 ft) for `2` HP. | **Existing** — matches RAW |
| `iron_guards_glare` | L1 Stance | Threatened enemies take `-4` attack vs your allies (not you). | **C4** (reach-scoped passive aura + exclude source on `attack`) |
| `foehammer` | L2 Strike | `+2d6` dmg, overcomes DR (not unattended object hardness). | **Expressible Today** |
| `shield_block` | L2 Counter | Imm action: adjacent ally gets `shield AC + 4` vs 1 attack. | **Expressible Today** (`allyAcBonusMode: 'shield_plus_flat'`) |
| `defensive_rebuke` | L3 Boost | 1 rd; each foe you hit provokes AoO from you if they melee-attack anyone other than you. | **C4** (`provokes_aoo_on_attack_other_than_source` target debuff) |
| `revitalizing_strike` | L3 Strike | Hit foe with differing alignment → heal self/ally (10 ft) `3d6 + IL (max +10)`. | **Existing** — *Polish:* add `relation:alignment_differs` gate (§6.1) |
| `thicket_of_blades` | L3 Stance | Any movement by threatened foe (incl. 5-ft step & Withdraw) provokes AoO. | **C4** (`five_foot_step_provokes_aoo` + Withdraw suppression) |
| `divine_surge` | L4 Strike | `+8d8` extra melee damage. | **Existing** — matches RAW |
| `entangling_blade` | L4 Strike | `+2d6` dmg; hit reduces all target speeds by `20 ft` until end of its next turn (fliers at 0 ft fall). | **C1** (all-mode speed penalty + 0-fly fall check) |
| `daunting_strike` | L5 Strike | Hit → target Will save (`DC = damage dealt`) or shaken 1 min. | **C1** (`saveDcMode: 'damage_dealt'`) |
| `doom_charge` | L5 Strike [Evil] | Full-round Charge; vs Good foe: `+6d6` dmg + gain `DR 10/-` until next turn. Prereq: Evil. | **C1** (conditional charge bonus/rider on `alignment:good`) |
| `law_bearer` | L5 Strike [Law] | Full-round Charge; vs Chaotic foe: `+8` atk, `+4d6` dmg + `+5` AC & saves until next turn. Prereq: Lawful. | **C1** (conditional charge bonus/rider on `alignment:chaotic`) |
| `radiant_charge` | L5 Strike [Good] | Full-round Charge; vs Evil foe: `+6d6` dmg + gain `DR 10/-` until next turn. Prereq: Good. | **C1** (conditional charge bonus/rider on `alignment:evil`) |
| `tide_of_chaos` | L5 Strike [Chaos] | Full-round Charge; vs Lawful foe: `+8` atk, `+4d6` dmg + total concealment (50%) until next turn. Prereq: Chaotic. | **C1** (conditional charge bonus/rider on `alignment:lawful`) |
| `aura_of_chaos` | L6 Stance [Chaos] | Melee damage dice explode on maximum roll. | **Expressible Today** (`exploding_max_damage_dice`) |
| `aura_of_perfect_order` | L6 Stance [Law] | 1/round treat any d20 (attack, save, skill/ability check) as `11`. | **C2** (extend `take_eleven_uses_per_round` to saves & skills) |
| `aura_of_triumph` | L6 Stance [Good] | You & allies within 10 ft BOTH heal `4` HP whenever either hits an Evil foe in melee. | **C3** (ally-shared + target-conditioned `onMeleeHitHeal`) |
| `aura_of_tyranny` | L6 Stance [Evil] | End of your turn: deal `2` dmg to each willing ally within 10 ft; heal `1` HP per ally drained. | **C3** (`endOfTurnAllyDrain` in `onDnD35eActorTurnEnd`) |
| `rallying_strike` | L6 Strike | Hit foe with differing alignment → you + all allies within 30 ft heal `3d6 + IL (max +15)`. | **C1** (`onHitHeal.targetScope: 'all_allies'` + `alignment_differs`) |
| `castigating_strike` | L7 Strike | Hit foe with differing alignment → primary `+8d6` & Fort `17+Cha` or `-2` atk 1 min; 30-ft foes `5d6` & `-2` atk (Fort half/negates penalty). | **C1** (`postHitAoe` + primary save rider + `alignment_differs`) |
| `shield_counter` | L7 Counter | Imm action when threatened foe attacks: shield bash at `-2`; if hit, target's next attack auto-misses. | **C5** (shield-bash attack-negate counter mode) |
| `divine_surge_greater` | L8 Strike (Full-rd) | `+6d8` dmg; voluntarily take up to `IL` Con dmg for `+1` atk & `+2d8` dmg per Con; flat-footed until next turn. | **C1** (`voluntaryConSacrifice` + `onInitiateSelfStatusBundle`) |
| `immortal_fortitude` | L8 Stance | When reduced to `<= 0 HP`, Fort save (`DC = |neg HP|`) to survive at `1 HP`; stance ends after 3 attempts. | **C3** (polish `lethal_save_survive_at_1hp` threshold, DC & 3-attempt cap) |
| `strike_of_righteous_vitality` | L9 Strike | Hit foe with differing alignment → self or ally (10 ft) receives full `Heal` spell (`CL = char lvl`, `10/lvl max 150` + cures conditions/ability dmg). | **C1** (`onHitHeal` full-Heal / spell-effect bridge) |

#### B. Stone Dragon (24 Total: 3 Existing + 21 Remaining)

*Discipline-wide RAW invariant:* All 24 Stone Dragon maneuvers & stances require standing on solid ground (`initiationCondition: { selfTagsAll: ['terrain:solid_ground'] }`). Four stances (`stonefoot_stance`, `roots_of_the_mountain`, `giants_stance`, `strength_of_stone`) immediately end if the initiator moves `> 5 ft` for any reason.

| ID | Lvl / Type | Verbatim RAW Summary | Status / Cluster |
| --- | --- | --- | --- |
| `charging_minotaur` | L1 Strike (Full-rd) | Charge + Bull Rush (no AoO for move or bull rush); win Str check → `2d6 + Str` bludgeoning + push without following. | **C6** (`chargeProfile.bullRushOnly` + `bullRushDamageDice`) |
| `stone_bones` | L1 Strike | Hit → gain `DR 5/adamantine` for 1 rd. | **Existing** — matches RAW |
| `stonefoot_stance` | L1 Stance | `+2` Str checks, `+2` AC vs larger foes; ends if moved `> 5 ft`. | **Existing** — *Polish:* add `maxMoveFtBeforeEnd: 5` (**C3**) |
| `mountain_hammer` | L2 Strike | `+2d6` dmg, overcomes DR & hardness, usable on unattended objects. | **Existing** — matches RAW |
| `stone_vise` | L2 Strike | `+1d6` dmg; grounded target Fort `12+Str` or speed `0 ft` (all modes) for 1 rd. | **C1** (target-ground conditional `immobilized` status) |
| `bonecrusher` | L3 Strike | `+4d6` dmg; Fort `13+Str` or `+10` to confirm crits vs target until healed to full HP (crit-immune immune). | **C1** (`target_grants_attacker_crit_confirm_bonus` + `clearOnFullHp`) |
| `crushing_weight_of_the_mountain` | L3 Stance | Gain Constrict (`2d6 + 1.5× Str` bludgeoning) on successful grapple check. | **C5** (`constrictProfile` in `grapple_resolver.ts`) |
| `roots_of_the_mountain` | L3 Stance | `+10` vs bull rush/overrun/trip/grapple; `-10` Tumble in threatened space; `DR 2/-`; ends if moved `> 5 ft`. | **C3 + C4** (reach aura Tumble penalty + `DR 2/-` + `maxMoveFtBeforeEnd: 5`) |
| `stone_dragons_fury` | L3 Strike | `+4d6` extra dmg vs constructs or objects (usable with Sunder). | **C1** (conditional bonus dice for `type:construct` / `target:object` + `allowStructuralTarget`) |
| `bonesplitting_strike` | L4 Strike | Normal dmg + `2` Con damage (no save). | **C1** (no-save ability damage strike rider) |
| `boulder_roll` | L4 Boost (Full-rd) | Overrun with `+4` Str check, no AoO for move or overrun, cannot be knocked prone on failure. | **C6** (live Overrun action/boost wired to `COMBAT_MANEUVER_UNITS.overrun`) |
| `overwhelming_mountain_strike` | L4 Strike | `+2d6` dmg; grounded target Fort `14+Str` or loses move action for 1 rd. | **C2** (`suppress_move_action` RuleOverride in `hydrateEntityRoundActionBudget`) |
| `elder_mountain_hammer` | L5 Strike | `+6d6` dmg, overcomes DR & hardness, usable on unattended objects. | **Expressible Today** |
| `giants_stance` | L5 Stance | Weapons/unarmed deal damage as 1 size larger (max Large); ends if moved `> 5 ft`. | **C3** (`weapon_damage_size_step` gated on `selfTagsNone: [size:large+]` + `maxMoveFtBeforeEnd: 5`) |
| `mountain_avalanche` | L5 Strike (Full-rd) | Move up to `2×` speed, trample foes of size `<=` yours (`2d6 + 1.5× Str`, max 1/rd per foe; partial overlap Ref `15+Str` half or AoO). | **C6** (`trampleMoveStrike` path-move strike) |
| `crushing_vise` | L6 Strike | `+4d6` dmg; grounded target speed `0 ft` (all modes) for 1 rd (no save). | **C1** (unconditional target-ground `immobilized` status) |
| `iron_bones` | L6 Strike | Hit → gain `DR 10/adamantine` for 1 rd. | **Expressible Today** |
| `irresistible_mountain_strike` | L6 Strike | `+4d6` dmg; grounded target Fort `16+Str` or loses standard action for 1 rd. | **C2** (`suppress_standard_action` RuleOverride in `hydrateEntityRoundActionBudget`) |
| `ancient_mountain_hammer` | L7 Strike | `+12d6` dmg, overcomes DR & hardness, usable on unattended objects. | **Expressible Today** |
| `colossus_strike` | L7 Strike | `+6d6` dmg; Fort `17+Str` (`-2` smaller / `+2` larger) or hurled `1d4` squares (no AoO) and knocked prone. | **C6** (`knockback_on_hit` dice squares + prone + relative size DC mod) |
| `adamantine_bones` | L8 Strike | Hit → gain `DR 20/adamantine` for 1 rd. | **Expressible Today** |
| `earthstrike_quake` | L8 Strike | 20-ft burst centered on self (ignores walls, affects allies too); grounded creatures Ref `18+Str` or prone. | **C6** (`executeAoEStrike` with `aoeIgnoreWalls`, `aoeIncludeAllies`, `aoeTargetCondition`) |
| `strength_of_stone` | L8 Stance | Immune to critical hits; ends if moved `> 5 ft`. | **C3** (`immunities: ['critical_hits']` + `maxMoveFtBeforeEnd: 5`) |
| `mountain_tombstone_strike` | L9 Strike | Normal dmg + `2d6` Con damage (no save). | **C1** (no-save ability damage strike rider) |

#### C. Tiger Claw (23 Total: 2 Existing + 21 Remaining)

| ID | Lvl / Type | Verbatim RAW Summary | Status / Cluster |
| --- | --- | --- | --- |
| `blood_in_the_water` | L1 Stance | Stacking `+1` untyped atk & dmg on each crit; expires if `> 1 min` (10 rds) without crit. | **Expressible Today** (`on_crit_stacking_bonus`) |
| `hunters_sense` | L1 Stance | Gain Scent special ability (`30 ft`). | **Existing** — *Polish:* add `grantedTags: ['trait:scent']` |
| `sudden_leap` | L1 Boost (Swift) | Make Jump check and move straight-line Jump distance (provokes AoO unless Tumble). | **C7** (`jumpBoostMove` boost unit) |
| `wolf_fang_strike` | L1 Strike | Dual-weapon strike (1 attack each hand at `-2`; off-hand unarmed allowed; stops if 1st drops foe to `-1`). | **Existing** — *Polish:* verify stop-on-drop & off-hand unarmed nuance |
| `claw_at_the_moon` | L2 Strike | Pre-attack Jump check vs target AC: success → `+2d6` dmg + `+4` crit confirm; fail → normal attack. | **C7** (`preAttackSkillCheck.onSuccessCritConfirmBonus`) |
| `rabid_wolf_strike` | L2 Strike | `+4` atk, `+2d6` dmg, `-4` AC until start of next turn (applies even on miss). | **C1** (`onInitiateSelfStatusBundle`) |
| `flesh_ripper` | L3 Strike | Hit → Fort `13+Str` or `-4` atk & `-4` AC for 1 rd (or `critMultiplier` rds on crit; crit-immune immune). | **C1** (`durationEqualsCritMultiplierOnCrit` + `immuneIfCritImmune`) |
| `leaping_dragon_stance` | L3 Stance | `+10 ft` enhancement on Jump checks; all jumps treated as running jumps. | **C7** (`always_running_jump` RuleOverride + `skill:jump` `+10`) |
| `soaring_raptor_strike` | L3 Strike | Only vs larger foe; Jump vs target AC: fail → attack negated; success → `+4` atk, `+6d6` dmg. | **Expressible Today** (`preAttackSkillCheck` + `targetSizeLargerThanSelf`) |
| `wolverine_stance` | L3 Stance | Attack while grappling with any 1H weapon, no `-4` grapple atk penalty, `+4` dmg vs larger grappling foe. | **C5** (`ignore_grappled_attack_penalty` + `grapple_allow_one_handed_weapon`) |
| `death_from_above` | L4 Strike | Adjacent foe; Jump DC 20: success → leap over target, `+4d6` dmg, target flat-footed, land adjacent (`<= 20 ft`); fail → normal attack. | **C7** (`preAttackSkillCheck.onSuccessLandAdjacentToTargetMaxFt`) |
| `fountain_of_blood` | L4 Boost (Swift) | After dropping living foe in threatened area: `+1d6` to dropped foe + 30-ft foes Will `14+Str+priorDrops` or shaken 1 min. | **C3** (`foesDroppedThisTurnCount` + boost AoE fear burst) |
| `dancing_mongoose` | L5 Boost (Swift) | End of turn: `+1` extra attack at highest BAB per wielded weapon (max 2 extra if TWF), same foe. | **C2** (per-weapon `extra_per_weapon_full_bab_attacks` + cap) |
| `pouncing_charge` | L5 Strike (Full-rd) | Charge + Full Attack (`+2` charge bonus applies to all attacks). | **Expressible Today** (`chargeProfile.grantsFullAttack: true`) |
| `rabid_bear_strike` | L6 Strike | `+4` atk, `+10d6` dmg, `-4` AC until start of next turn (applies even on miss). | **C1** (`onInitiateSelfStatusBundle`) |
| `wolf_climbs_the_mountain` | L6 Strike (Full-rd) | Only vs larger foe; enter target's square (no AoO), attack `+5d6`, remain inside gaining cover (`+4` AC) vs all incl. target; target moving provokes AoO. | **C8** (`occupyLargerTargetSquare` + shared-square cover/AoO status) |
| `hamstring_attack` | L7 Strike | Hit → `1d8` Dex dmg + `-10 ft` speed for 1 min (Fort `17+Str` halves BOTH Dex dmg & speed penalty). | **C1** (Fort-half combined ability-damage + speed-penalty rider) |
| `prey_on_the_weak` | L7 Stance | Whenever any enemy within 10 ft drops to `<= -1 HP` (from any source), make an AoO against any threatened foe. | **C3** (extend `on_drop_foe_free_aoo` with `triggerRadiusFt: 10`, any-attacker drop) |
| `swooping_dragon_strike` | L7 Strike | Jump over target: success → no AoO, target loses Dex to AC, `+10d6` dmg, Fort `DC = Jump roll` or stunned 1 rd; fail → land adjacent (AoO) + normal attack. | **C7 + C1** (`jumpOverTarget` + `saveDcMode: 'pre_attack_skill_roll'`) |
| `girallon_windmill_flesh_rip` | L8 Boost (Swift) | Wielding 2+ weapons; end-of-turn Rend per struck foe (`2→8d6`, `+2d6`/extra hit up to `8→20d6`, no Str). | **C2** (existing `rendProfile` + fix `strMultiplier: 0` negative-Str bug + `wielding:two_weapons`) |
| `raging_mongoose` | L8 Boost (Swift) | End of turn: `+2` extra attacks at highest BAB per wielded weapon (max 4 extra if TWF), any foes. | **C2** (per-weapon `extra_per_weapon_full_bab_attacks` + cap) |
| `wolf_pack_tactics` | L8 Stance | Each successful melee hit allows a `5-ft` step (no AoO from struck foe), up to current speed per round. | **C3** (`on_melee_hit_free_step` reactive trigger capped at speed) |
| `feral_death_blow` | L9 Strike (Full-rd) | Adjacent foe; Jump vs target AC: success → flat-footed attack; on dmg, Fort `19+Str` or instant death (`-10 HP`), save still deals `+20d6` (crit-immune immune to death); fail → normal attack. | **C1** (Fort-partial `saveFailInstantDeath` + `saveSuccessExtraDamageDice: '20d6'`) |

---

### Summary of Reusable Primitive Clusters (C1–C8)

| Cluster | Generic Primitive / Fix | Batch 3 Maneuvers Unlocked | Broader Reuse (Spells, Monsters, Feats, M256) |
| --- | --- | --- | --- |
| **C1: Strike Riders, Alignment & Conditional Charges** | `relation:alignment_differs` tag; conditional charge bonuses/riders; `onInitiateSelfStatusBundle`; `saveDcMode: 'damage_dealt' \| 'pre_attack_skill_roll'`; no-save & Fort-half ability-dmg + speed-penalty riders; `target_grants_attacker_crit_confirm_bonus` + `clearOnFullHp`; `durationEqualsCritMultiplierOnCrit` + `immuneIfCritImmune`; `voluntaryConSacrifice`; `onHitHeal` `all_allies` & `Heal`-spell bridge; `saveFailInstantDeath` + `saveSuccessExtraDamageDice` | `crusaders_strike`, `revitalizing_strike`, `entangling_blade`, `daunting_strike`, `doom_charge`, `law_bearer`, `radiant_charge`, `tide_of_chaos`, `rallying_strike`, `castigating_strike`, `divine_surge_greater`, `strike_of_righteous_vitality`, `stone_vise`, `bonecrusher`, `stone_dragons_fury`, `bonesplitting_strike`, `crushing_vise`, `mountain_tombstone_strike`, `rabid_wolf_strike`, `flesh_ripper`, `rabid_bear_strike`, `hamstring_attack`, `feral_death_blow` | *Smite* alignment charges, *Heal* / mass-heal effects, Crippling Strike / wounding weapons, *Finger of Death* / *Slay Living* partial-death riders, *Hamstring* / *Caltrops* speed penalties |
| **C2: Action-Budget Suppression, Per-Weapon Extra Attacks & Take-11** | `suppress_move_action` & `suppress_standard_action` RuleOverrides; `extra_per_weapon_full_bab_attacks` (+ `maxTotalExtraAttacks`); fix `rendProfile` `strMultiplier === 0` negative-Str bug; extend `take_eleven_uses_per_round` to saves & skills | `aura_of_perfect_order`, `overwhelming_mountain_strike`, `irresistible_mountain_strike`, `dancing_mongoose`, `girallon_windmill_flesh_rip`, `raging_mongoose` | *Slow* / stagger variants, *Time Stop* / action-denial spells, *Haste* / TWF extra-attack buffs, Law devotion / deterministic d20 features |
| **C3: Stance Move-Cap, Turn-End Drain & Reactive Hooks** | `stanceProfile.maxMoveFtBeforeEnd`; `stanceProfile.endOfTurnAllyDrain` (`onDnD35eActorTurnEnd`); `onMeleeHitHeal` ally-shared + target-conditioned; `lethal_save_survive_at_1hp` (`<= 0 HP`, `DC = |neg HP|`, 3-attempt cap); `on_drop_foe_free_aoo` radius/any-attacker; `on_melee_hit_free_step` (speed-capped); `foesDroppedThisTurnCount` | `stonefoot_stance`, `roots_of_the_mountain`, `giants_stance`, `strength_of_stone`, `aura_of_triumph`, `aura_of_tyranny`, `immortal_fortitude`, `fountain_of_blood`, `prey_on_the_weak`, `wolf_pack_tactics` | Stationary stances/spells, vampiric/tyrannical party auras, *Diehard* / *Delay Death* survival hooks, *Cleave*-like nearby drop triggers, skirmisher free-step feats |
| **C4: Reach-Scoped Passive Auras & AoO-Provoke Debuffs** | `DnD35PassiveAura.radiusMode: 'fixed' \| 'melee_reach'`; `excludeSourceActorFromTargetGrants` on `attack` / `melee_attack`; `provokes_aoo_on_attack_other_than_source` target debuff; Withdraw suppression under `five_foot_step_provokes_aoo` | `iron_guards_glare`, `defensive_rebuke`, `thicket_of_blades`, `roots_of_the_mountain` | *Goad* / Knight's Test of Mettle / tank aggro marks, *Stand Still* / *Hold the Line* threatened-area control |
| **C5: Shield Counter & Grapple/Constrict/Wolverine** | Shield-bash counter mode (`requireShieldEquipped`, `attackPenalty`, `negatesAttackOnHit`); stance/bundle `constrictProfile` in `grapple_resolver.ts`; `ignore_grappled_attack_penalty` & `grapple_allow_one_handed_weapon` RuleOverrides | `shield_counter`, `crushing_weight_of_the_mountain`, `wolverine_stance` | Monster *Constrict* / *Boa* templates, *Close-Quarters Fighting* / grapple-specialist feats, shield-parry PrCs |
| **C6: Charge Bull-Rush, Overrun, Trample & AoE Quake** | `chargeProfile.bullRushOnly` + damage; live Overrun boost/action onto `COMBAT_MANEUVER_UNITS.overrun`; `trampleMoveStrike` (2× speed trample); `knockback_on_hit` dice squares + prone + size DC mod; `executeAoEStrike` `aoeIgnoreWalls` / `aoeIncludeAllies` / `aoeTargetCondition` | `charging_minotaur`, `boulder_roll`, `mountain_avalanche`, `colossus_strike`, `earthstrike_quake` | Monster *Trample* (elephants, dragons, giants), *Improved Overrun* / *Dungeon Crasher*, *Earthquake* ground bursts |
| **C7: Jump Boost Movement & Aerial Strike Extensions** | `jumpBoostMove` (swift Jump movement); `always_running_jump` RuleOverride; `preAttackSkillCheck` `onSuccessCritConfirmBonus`, `onSuccessLandAdjacentToTargetMaxFt`, `jumpOverTarget` | `sudden_leap`, `claw_at_the_moon`, `leaping_dragon_stance`, `death_from_above`, `swooping_dragon_strike` | *Leap Attack*, *Battle Jump*, *Ring of Jumping*, athletic dive-attack monsters |
| **C8: Shared-Square Occupancy** | `occupyLargerTargetSquare` strike mode + `sharedSquareTargetEntityId` status metadata (grants `+4` cover AC vs all incl. host; provokes AoO if host moves away) | `wolf_climbs_the_mountain` | *Underfoot Combat* / *Confound the Big Folk* (Races of the Wild), Tiny/Small swarm or kobold underfoot tactics |

---

## 2. Console-First Composition & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Status expiring when healed to full HP (`bonecrusher`) | Tier 1 `ActiveStatusEffect.clearOnFullHp?: boolean` (`actor_components.types.ts`) | Ruleset-agnostic lifecycle flag (bleed/grievous-wound effects cleared upon reaching max HP) evaluated in a single place whenever HP is restored. | Keep optional boolean; zero save migration burden. | **Lift optional `clearOnFullHp` to Tier 1 `ActiveStatusEffect`** |
| Shared-square occupancy (`wolf_climbs_the_mountain`) | Tier 1 `evaluateFootprintOccupancy` (`movement_footprint.ts`) + optional `sharedSquareAnchorEntityId?: EntityId` on `ActiveStatusEffect` | Footprint occupancy is owned by Tier 1 `movement_footprint.ts`; adding an opt-in `allowOverlapWithEntityId` / anchor check avoids duplicating occupancy bypasses or corrupting spatial collision. | Keep cover (`+4 AC`) and AoO-on-host-move math in Tier 2 D&D 3.5e adapters. | **Extend Tier 1 `evaluateFootprintOccupancy` with opt-in entity overlap + keep cover/AoO in Tier 2** |
| Target speed reduced to 0 (`stone_vise`, `crushing_vise`) | Existing Tier 1 `DEFAULT_CONDITION_FLAGS.immobilized` (`status_condition_semantics.ts`) | Already exists in Tier 1 (`blocksMovement: true`, `blocksActions: false`) and is enforced by `movement.system.ts`. | Do NOT add a duplicate `speed_zero` Console flag; compose onto `immobilized` + Tier 2 speed projection. | **Reuse existing Tier 1 `immobilized`** |
| Action-budget suppression (`overwhelming_mountain_strike`, `irresistible_mountain_strike`) | Tier 2 `DND35E_RULE_KEY.SuppressMoveAction` / `SuppressStandardAction` | D&D 3.5e Standard/Move/Swift action-budget buckets are strictly Cartridge-specific (`action_budget_hydration.ts`). | Do NOT leak D&D 3.5e action categories into Tier 1 Console. | **Keep in Tier 2** |
| Movement-ending stances (`maxMoveFtBeforeEnd`), Jump strikes, Constrict, Bull-Rush Charge, Trample, Shield Counter, Alignment tags | Tier 2 `dnd35e` maneuver/combat/lifecycle modules | All govern D&D 3.5e tabletop rules (5-ft steps, Jump DCs, BAB iteratives, alignment axes, shield AC, grapple checks). | Tier 1 already supplies `onActorMovementStep`, `onActorTurnEnd`, `StatusEffectsComponent`, and `PositionComponent`. | **Compose in Tier 2 atop existing Tier 1 hooks** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

Grep + full-file audits across `src/rulesets/dnd35e/` uncovered **7 ready-to-reuse SPOCs** and **4 concrete pre-existing bugs/gaps** to fix cleanly instead of building parallel paths:

1. **`dnd35e_combat_adapter.ts` (`rendProfile`, line 717) — Bug Found:**
   - Currently computes `const strBonus = strMod > 0 ? dndFloor(strMod * rend.strMultiplier) : strMod;`.
   - When `rend.strMultiplier === 0` (*Girallon Windmill Flesh Rip* explicitly adds no Strength bonus) and an actor has `strMod < 0`, it erroneously applies a negative Str penalty.
   - **Fix:** `const strBonus = rend.strMultiplier === 0 ? 0 : strMod > 0 ? dndFloor(strMod * rend.strMultiplier) : strMod;`.
2. **`lethal_interception.ts` (`lethal_save_survive_at_1hp`, line 525) — RAW Gap Found:**
   - Currently triggers only at `params.newHp <= deathThreshold` (`-10`) with `DC = damage` and no attempt counter.
   - RAW *Immortal Fortitude* (ToB p. 59) triggers whenever damage reduces you to **`<= 0 HP`**, sets Fort `DC = |negative HP|` (e.g., `-12 HP` → `DC 12`; `0 HP` → `DC 0` / min 1?), and **automatically ends the stance after 3 save attempts**.
   - **Fix:** Add declarative parameters on `stanceProfile` (e.g., `lethalSaveTriggerHpThreshold`, `lethalSaveDcMode`, `lethalSaveMaxAttempts`) with backward-compatible defaults (`deathThreshold`, `'damage'`, unlimited) so existing callers are unaffected.
3. **`dnd35e_passive_aura_helper.ts` (`collectPassiveAuraContributions`, line 349) — Extend SPOC:**
   - Already projects `stanceProfile.passiveAura` and supports `recipientScope: 'enemies'` + `excludeSourceActorFromTargetGrants` (currently only for `target_grants_attacker_attack_bonus` / `damage_bonus`).
   - Adding `radiusMode?: 'fixed' | 'melee_reach'` (calling `isTargetWithinMeleeReach`) and supporting `excludeSourceEntityId` on `attack` / `melee_attack` modifiers in `combat_exchange_roll_phase.ts` eliminates any need for a custom aura resolver for `iron_guards_glare` or `roots_of_the_mountain`.
4. **`dnd35e_lifecycle_adapter.ts` (`onDnD35eActorMovementStep` line 859 & `onDnD35eActorTurnEnd` line 841) — Canonical Lifecycle SPOCs:**
   - `onDnD35eActorMovementStep` already enforces `five_foot_step_provokes_aoo` (lines 937–964). Adding `maxMoveFtBeforeEnd` stance deactivation and shared-square host-move AoO here guarantees coverage for normal steps, 5-ft steps, charges, and forced displacement ("for any reason").
   - `onDnD35eActorTurnEnd` is the exact canonical home for `stanceProfile.endOfTurnAllyDrain` (`aura_of_tyranny`).
5. **`action_budget_hydration.ts` (`hydrateEntityRoundActionBudget`, line 103) — Canonical Budget SPOC:**
   - Already checks `isNauseated` and `singleActionOnly`. Adding `suppress_move_action` and `suppress_standard_action` here (alongside `createRoundActionBudget`) automatically propagates to UI hotbar affordability, Turn-Based, and RTwP.
6. **`attack_routine.ts` & `full_attack_sequence.ts` — Per-Weapon Extra Attacks SPOC:**
   - Currently `extra_full_bab_attacks` only feeds `extraPrimaryFullBabAttacks` (main-hand only). Extending `resolveActorAttackRoutine` + `buildFullAttackSequence` with a generic `extra_per_weapon_full_bab_attacks` StatModifier (adding +N full-BAB attacks to primary AND to off-hand when TWF, capped by `maxTotalExtraAttacks` or 2 weapons) covers both `dancing_mongoose` and `raging_mongoose` cleanly.
7. **`combat_exchange_roll_phase.ts` (`take_eleven_uses_per_round`, line 278) — Fragmented Take-11:**
   - Currently wired only in attack rolls (`combat_exchange_roll_phase.ts`), NOT in `saving_throw_resolver.ts` or `skills.ts`. Extracting a tiny shared SPOC helper `tryConsumeTakeElevenUse(state, actorId, dag)` and calling it from attacks, saves, and skill checks gives `aura_of_perfect_order` full RAW parity across all three d20 roll types.

---

## 4. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Tier 1 Console (`src/types/`, `src/systems/`):** Only 2 minimal, ruleset-agnostic extensions: optional `clearOnFullHp` on `ActiveStatusEffect` and opt-in shared-square anchor check in `movement_footprint.ts`. Zero D&D 3.5e knowledge leaked.
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):** All new behaviors are expressed via declarative Zod schema fields, `StatModifier`s (`target_grants_attacker_crit_confirm_bonus`, `extra_per_weapon_full_bab_attacks`), `RuleOverride`s (`suppress_move_action`, `suppress_standard_action`, `always_running_jump`, `ignore_grappled_attack_penalty`, `grapple_allow_one_handed_weapon`, `provokes_aoo_on_attack_other_than_source`), and polymorphic registry units (`MARTIAL_COUNTER_UNITS`, `REACTIVE_COMBAT_TRIGGER_UNITS`, `COMBAT_MANEUVER_UNITS`, `MANEUVER_STRIKE_UNITS`). Zero content-ID, discipline-ID, or class-ID checks anywhere in `.ts`.
- **Tier 3 System Content (`public/data/rulesets/dnd35e/maneuvers/*.json`):** 63 new JSON files + 5 existing JSON polishes (`crusaders_strike`, `revitalizing_strike`, `stonefoot_stance`, `hunters_sense`, `wolf_fang_strike`), registered in `system_content_maneuver_ids.ts` (`145` → `208`).
- **"New Content Mod" Litmus Test:** *If a campaign author adds a custom alignment-gated charge strike, a movement-capped stance, a shield-bash counter, a trample strike, a constrict stance, or an underfoot shared-square strike tomorrow purely in JSON, do they need to edit a `.ts` file?* **No — 100% pass across all 8 clusters (C1–C8).**

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| 63 new maneuver JSONs + 5 existing polishes + `system_content_maneuver_ids.ts` | `loader.ts`, `srd_registry.ts`, `dnd35e_validator.ts` | Character builder, hotbar, sheet, `lint:parity`, `content_parity_baseline.json`, `audit_content_parity.test.ts` (`1,966` → `2,029`) | `docs/MILESTONES.md` (marks 255.1b complete at 208/208), `primitives-cartridge.jsonl` |
| `stonefoot_stance.json` adds `maxMoveFtBeforeEnd: 5` | `onDnD35eActorMovementStep` | Any existing test moving `> 5 ft` while expecting `stonefoot_stance` to remain active must be audited in Phase 2 | Matches ToB p. 84 RAW for all 4 Stone Dragon stances |
| `crusaders_strike.json` & `revitalizing_strike.json` alignment-difference gate (§6.1) | `semantic_tags.ts` / `buildCasterTargetRelationalTags` | Any existing test hitting a neutral/same-alignment dummy with `crusaders_strike` or `revitalizing_strike` must be audited in Phase 2! | Consistent with `rallying_strike`, `castigating_strike`, `strike_of_righteous_vitality` |
| `take_eleven_uses_per_round` extended to saves & skills | `saving_throw_resolver.ts`, `skills.ts`, `combat_exchange_roll_phase.ts` | Uses the same `stance_take_eleven` per-round reaction slot so an actor cannot take 11 twice in one round | Full ToB p. 57 RAW parity for `aura_of_perfect_order` |
| `evaluateFootprintOccupancy` opt-in shared-square overlap (`C8`) | `movement_footprint.ts`, `movement.system.ts`, `maneuver_strike_modes.ts` | `dnd35e_combat_adapter.ts` (cover AC +4), `onDnD35eActorMovementStep` (host move provokes AoO & ends shared occupancy) | Zero impact on normal collision when no shared-square status is active |
| `clearOnFullHp` on `ActiveStatusEffect` + `rendProfile` `strMultiplier === 0` fix | `actor_components.types.ts`, `maneuver_healing.ts` / HP-restore SPOC, `dnd35e_combat_adapter.ts` | Existing saves deserialize cleanly (optional field omitted); fixes latent negative-Str rend bug | Reuses cleanly for any future wound/bleed status |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

1. **Alignment-Difference Gate on Devoted Spirit Healing/Castigating Strikes (`crusaders_strike`, `revitalizing_strike`, `rallying_strike`, `castigating_strike`, `strike_of_righteous_vitality`):**
   - *Finding:* Verbatim RAW states the target must be *"an enemy whose alignment has at least one component different from yours"* (e.g., LG vs NG passes; TN vs TN fails). Existing `crusaders_strike.json` and `revitalizing_strike.json` omitted this check, and unaligned/default test dummies often default to True Neutral.
   - *Recommendation:* Implement the generic `relation:alignment_differs` relational tag (returns `true` whenever either `lawChaos` or `goodEvil` differs, AND treats missing/unassigned alignment on either actor as non-blocking or distinct—or strictly enforce when both actors declare an alignment).
   - *Question for User:* Should `relation:alignment_differs` be **strictly enforced** on all 5 Devoted Spirit strikes (and audit/update any existing tests where both actors had identical alignment), or treat missing alignment as eligible while enforcing whenever both have explicit alignments? *(Recommended: enforce whenever both have explicit alignments; treat unaligned/unspecified test fixtures as differing only if alignment is missing, OR strictly require differing alignments and update any matching test fixtures.)*

2. **`divine_surge_greater` (L8 Strike) Voluntary Con-Sacrifice Amount (`0` up to `IL`):**
   - *Finding:* RAW lets the initiator choose how many points of Con damage (`0` up to `Initiator Level`, e.g. `0–15`) to take before rolling for `+1` attack and `+2d8` damage per Con point. Unlike a fixed cost, this is a player-chosen numeric dial (just like `con_sacrifice_touch_heal` or Power Attack).
   - *Recommendation:* Support an explicit numeric parameter (`sacrificeAmount` / tactical dial / intent option) with a safe default (e.g. `0` by default unless specified, or a capped tactical option on `TacticalDoctrineComponent` so players can dial `0..IL` without accidentally killing themselves via Con-0 collapse, and clamp `sacrificeAmount <= Math.min(initiatorLevel, currentCon - 1)` so it never auto-suicides unless explicitly requested).
   - *Question for User:* Confirm whether `divine_surge_greater` should read an optional `sacrificeAmount` (plus a tactical dial / default `0` so initiating without setting a dial deals the base `+6d8` safely, while setting a dial/parameter sacrifices up to `IL` Con for `+1` atk & `+2d8` dmg each)?

3. **`boulder_roll` (L4 Stone Dragon Boost) Initiation Action (`1 full-round action` in ToB p. 81):**
   - *Finding:* Verbatim ToB p. 81 text & compendium `.md` list **Type: Boost** and **Initiation Action: 1 full-round action** (even though boosts are normally swift actions—it is an explicit full-round Overrun boost that lets you execute an Overrun with `+4` Str, no AoO, and no prone-on-failure).
   - *Recommendation:* Author `boulder_roll.json` with `maneuverType: "boost"`, `actionCost: "full_round"`, and wire it to execute the live Overrun maneuver (`COMBAT_MANEUVER_UNITS.overrun`) directly as part of initiating the boost (moving through the target's square if successful), matching verbatim RAW!

4. **`aura_of_tyranny` (L6 Evil Stance) "Willing Ally" Drain Policy:**
   - *Finding:* RAW states at the end of your turn you deal `2` damage to each **willing** ally within 10 ft and heal `1` HP per ally drained.
   - *Recommendation:* In single-player/party tactical play, drain living non-hostile allies within 10 ft who have `hp > 2` (so the aura doesn't silently knock dying/1-HP companions unconscious without consent, unless a future per-ally opt-out flag is set). Does that safe `hp > drainDamage` willingness threshold sound right?

5. **Scope Confirmation — Full Unified Pass for All 8 Clusters (C1–C8) & 208/208 Completion:**
   - *Finding:* All 63 remaining maneuvers + 5 existing polishes fit cleanly into 8 orthogonal, reusable clusters (C1–C8), with zero stubs and zero flavor-only fallbacks—identical in discipline and rigor to Batch 1 (`255.1b-1`) and Batch 2 (`255.1b-2`).
   - *Question for User:* Confirm we should plan and wire **all 8 clusters (C1–C8)** in one cohesive Phase 2 implementation plan to finish **100% of Tome of Battle (208/208 maneuvers & stances)**?
