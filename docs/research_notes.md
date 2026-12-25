# Milestone 241 — Non-Dragon Monster Races Parity: Phase 1 Research Notes

**Status:** Phase 1 Research Confirmed — Phase 2 Plan drafted in `./docs/implementation_plan.md`  
**Milestone Scope:** `docs/MILESTONES.md` Task 241.1 — Audit all **97** non-dragon, non-humanoid bestiary races + **`wyvern`** (`dragon`) + deferred **`troglodyte`** (`humanoid`, 30-ft oily Stench aura from M240) = **99 races total**, plus underlying creature-type/subtype inheritance, on-hit rider SPOC gaps, regeneration/fast-healing parity, scent tracking, and a reusable **forced-save proximity aura** primitive (also serving M242 True Dragons' Frightful Presence).

---

## 1. Roster Inventory & Baseline Findings

### 1.1 Automated Content Parity Baseline (`docs/dnd35e/CONTENT_PARITY_REPORT.md`)
- Only **1 automated finding** falls inside M241:
  - `races/wolf` (`dead_tag_no_src_consumer`): `wolf.conditionalModifiers[0].condition.effectTagsAny = ["tracking:scent"]` — `resolveSurvivalForageOrTrack` (`src/rulesets/dnd35e/skills/living_world_field_skills.ts:192-204`) builds `effectTags = ['skill:survival']` for `mode === 'track'` but never emits `'tracking:scent'` when the tracker has Scent (`senses.scentRangeFt > 0` or `trait:scent`).
- As with M240, the automated scanner only detects dead/unconsumed tags and schema drift; it does **not** catch missing SRD monster abilities, broken healing stat targets, missing subtype registries, or bypassed immunity/save SPOCs.

### 1.2 Full 99-Race M241 Inventory by Creature Type
| Creature Type | Count | Races in `public/data/rulesets/dnd35e/races/*.json` |
| --- | ---: | --- |
| `animal` | 38 | `badger`, `bat`, `bison`, `black_bear`, `boar`, `brown_bear`, `camel`, `cat`, `chicken`, `constrictor_snake`, `cow`, `dire_bear`, `dire_boar`, `dire_rat`, `dire_wolf`, `donkey`, `eagle`, `goat`, `hawk`, `heavy_horse`, `heavy_warhorse`, `light_horse`, `light_warhorse`, `mule`, `owl`, `pig`, `pony`, `rat`, `rat_swarm`, `raven`, `riding_dog`, `sheep`, `toad`, `viper`, `war_pony`, `weasel`, `wolf`, `wolverine` |
| `magical_beast` | 12 | `ankheg`, `basilisk`, `bulette`, `chimera`, `displacer_beast`, `giant_eagle`, `griffon`, `manticore`, `owlbear`, `pegasus`, `stirge`, `unicorn` |
| `undead` | 11 | `ghast`, `ghoul`, `mohrg`, `mummy`, `nightwalker`, `shadow`, `skeleton`, `vampire_spawn`, `wight`, `wraith`, `zombie` |
| `outsider` | 9 | `aasimar`, `balor`, `bearded_devil`, `dretch`, `lantern_archon`, `marilith`, `pit_fiend`, `tiefling`, `vrock` |
| `giant` | 8 | `ettin`, `fire_giant`, `frost_giant`, `hill_giant`, `ogre`, `ogre_mage`, `stone_giant`, `troll` |
| `construct` | 4 | `clay_golem`, `flesh_golem`, `iron_golem`, `stone_golem` |
| `elemental` | 4 | `elemental_air`, `elemental_earth`, `elemental_fire`, `elemental_water` |
| `vermin` | 4 | `giant_centipede`, `giant_fire_beetle`, `giant_spider`, `monstrous_scorpion` |
| `aberration` | 3 | `beholder`, `mind_flayer`, `rust_monster` |
| `monstrous_humanoid` | 3 | `gargoyle`, `medusa`, `minotaur` |
| `ooze` | 1 | `gelatinous_cube` |
| `dragon` (non-true) | 1 | `wyvern` |
| `humanoid` (M240 deferred) | 1 | `troglodyte` |
| **Total** | **99** | |

---

## 2. Deep Codebase & Content Audit Findings

### 2.1 Creature Type & Subtype Inheritance Audit
1. **All 15 `creature_types/*.json` exist and carry SRD immunities** (`construct`, `elemental`, `ooze`, `plant`, `undead`, `vermin`, `dragon`).
   - **Live DAG (`dnd35e_dag_adapter.ts:1519-1557`)** properly merges `creatureTypeDef.immunities`, `creatureTypeDef.traitBundles[].immunities`, `subDef.immunities`, and `tpl.specialQualityBundles[].immunities` into `mergedDndData.immunities`.
   - **Hydration Gap (`archetype_resolver.ts:205-220`):** `hydrateArchetypeData` merges `subtypeImmunities` into `dndData.immunities`, but **omits `creatureTypeDef.immunities`**. Any consumer inspecting `dndData.immunities` outside a full DAG pass (UI inspector, unit tests, raw entity checks) sees empty immunities on `construct`, `undead`, `vermin`, `monstrous_scorpion`, etc. Consolidating creature-type immunity merging into `hydrateArchetypeData` (matching `dnd35e_dag_adapter.ts`) removes this subtle mismatch.
2. **Two Missing Subtypes Referenced by Fiends:**
   - `balor.json` and `marilith.json` declare `subtypes: [..., "tanar_ri"]` and `pit_fiend.json` declares `subtypes: [..., "baatezu"]` — **neither `subtypes/tanar_ri.json` nor `subtypes/baatezu.json` exists!** They silently no-op at runtime (`subDef === undefined`).
   - Meanwhile, `dretch.json` and `vrock.json` omit `"tanar_ri"`, and `bearded_devil.json` omits `"baatezu"`, duplicating `immunities` and `energyResistances` inline per monster.
   - Creating `subtypes/tanar_ri.json` (SRD: immune to electricity and poison; resistance to acid 10, cold 10, fire 10; telepathy tag) and `subtypes/baatezu.json` (SRD: immune to fire and poison; resistance to acid 10, cold 10; See in Darkness / telepathy tag) lets all Demons (`balor`, `dretch`, `marilith`, `vrock`) and Devils (`bearded_devil`, `pit_fiend`) inherit canonical subtype traits cleanly! (Note: `dnd35e_dag_adapter.ts` & `archetype_resolver.ts` must also merge `subDef.traitBundles[].energyResistances` — let's verify subtype energy resistance propagation during Phase 2!)
3. **Legacy Resistance Hack on `elemental_fire.json`:**
   - `elemental_fire.json` declares `subtypes: ["extraplanar", "fire"]` (which already grants `immunities: ["fire"]` and `vulnerabilities: ["cold"]`), yet ALSO carries legacy `energyResistances: { "fire": 100 }`. Removing the bogus `fire: 100` resistance lets canonical `subtype:fire` immunity govern cleanly (and matches `fire_giant.json` / `frost_giant.json`).

### 2.2 Broken Fast Healing vs Missing Regeneration (`vampire_spawn`, `ogre_mage`, `troll`, `pit_fiend`)
- **Critical Bug in `vampire_spawn.json`:** `vampire_spawn` uses `target: "natural_healing_per_round", value: 2` in `traitBundles`. However, Tier 1 `src/systems/healing.system.ts:49-52,165-167` (`isActorNonLivingForNaturalHealing`) **zeros out `natural_healing_per_round` for `type:undead` and `type:construct`**! So Vampire Spawn's Fast Healing 2 currently heals **0 HP/round**.
  - Meanwhile, `dnd35e_lifecycle_adapter.ts:421-451` already evaluates `targetStat === 'fast_healing'` at turn start and heals **both living and undead creatures**! Switching `vampire_spawn.json` to `target: "fast_healing", value: 2` immediately fixes Vampire Spawn's Fast Healing 2 using the existing SPOC.
- **True D&D 3.5e Regeneration (`troll`, `ogre_mage`, `pit_fiend`):**
  - `troll.json` currently has **no regeneration at all** AND erroneously sets `vulnerabilities: ["fire", "acid"]` (making it take 1.5× fire/acid damage instead of SRD normal lethal damage!).
  - `ogre_mage.json` currently uses `natural_healing_per_round: 5` (which heals lethal HP instead of nonlethal damage and never converts incoming non-fire/acid damage to nonlethal!).
  - `pit_fiend.json` currently has **no Regeneration 5** (overcome by good-aligned weapons and spells with the good descriptor).
  - In `dnd35e_damage_processor.ts` + `dnd35e_lifecycle_adapter.ts`, `DnD35EntityData.nonlethalDamage` and `evaluateVitalityStatus` (staggered at `nonlethal === hp`, unconscious at `nonlethal > hp`) **already exist**! Adding a declarative `regenerationProfile` (`ratePerRound`, `lethalBypassDamageTagsAny`, `requireAllBypassTags?`) — or a `regeneration` `StatModifier` + declarative `regenerationBypassTags` on `DnD35EffectBundle` — lets `dnd35e_damage_processor.ts` route non-bypassed damage into `nonlethalDamage` and lets `dnd35e_lifecycle_adapter.ts` heal `nonlethalDamage` by `ratePerRound` each turn (even while unconscious!).

### 2.3 Four Engine Bugs in `resolveNaturalWeaponOnHitRiders` (`src/rulesets/dnd35e/combat/combat_exchange_phases.ts:326-448`)
Every non-affliction monster natural-weapon rider runs through `resolveNaturalWeaponOnHitRiders`, which currently has **4 concrete bugs**:
1. **Ignores `selfTags` Immunities (`:342-346`):** Checks `defenderData.immunities.includes(...)` directly instead of `hasActorImmunity(defenderData.immunities, defenderSelfTags, ...)`. Any immunity granted via `selfTags` (`immune:paralysis`, `immune:energy_drain`, `immune:poison`, `immune:disease`) is silently bypassed.
2. **Bypasses `resolveActorSavingThrow` (`:365-372`):** Calls raw `resolveSavingThrow(...)` instead of the canonical `resolveActorSavingThrow(...)` SPOC! This bypasses conditional save bonuses (e.g., Dwarf `+2` vs poison, Halfling `+2` vs fear, Cloak/aura situational saves), rerolls, Mettle, and immediate reactions.
3. **No `ability_damage` / `ability_drain` Rider Handler & Mandatory Save (`:389-447`, `base_system.types.ts:182-185`):** `OnHitRiderDescriptorSchema` already declares `abilityDamageStat`, `initialDamageDice`, etc., and `applyDnD35eAbilityLossToActor` (`src/rulesets/dnd35e/combat/ability_loss_helper.ts:42`) already exists as the canonical SPOC — yet `resolveNaturalWeaponOnHitRiders` has **no handler for `ability_damage` or `ability_drain`** AND requires `saveType` + `dc` even for no-save touch attacks like **Shadow** (`1d6` Str damage, no save!), **Wraith** (`1d6` Con drain, Fort DC 14 negates, +5 temp HP to wraith), and **Stirge** (`1d4` Con blood drain).
4. **No Target-Exclusion Tag Filter (`excludedTargetTagsAny`):** `OnHitRiderDescriptorSchema` has `requiredTargetTagsAny` (not even checked in `resolveNaturalWeaponOnHitRiders`!) and lacks `excludedTargetTagsAny`. In SRD, **Ghoul** paralysis does **not** affect elves (`excludedTargetTagsAny: ["subtype:elf"]`), whereas **Ghast** paralysis **does** affect elves!

### 2.4 Unified Generic Aura & Aura-Anchored Status Architecture (Pass 2 Upgrade — M241 + M242 + Future Auras)
Inspecting all existing aura mechanisms revealed **four fragmented partial pipelines**:
1. **`ActiveStatusEffect.sightAnchoredToEntityId` + `afterSightLostRounds` (`src/systems/status/status_tick.ts:251-269`):** Already proves the Tier 1 Console pattern of a *status effect that freezes while anchored to a source and counts down for `N` rounds after the anchor breaks*, but only supports sight-anchoring, not radial aura proximity or source status checks.
2. **`evaluatePeaceAndMenaceAuras` (`src/rulesets/dnd35e/combat/invariant_enforcement.ts:951-1370`):** Already hooked at BOTH `onDnD35eActorTurnStart` (`dnd35e_lifecycle_adapter.ts:383`) and `onDnD35eActorMovementStep` (`dnd35e_lifecycle_adapter.ts:562`), persists 24h save immunity in `DnD35EntityData.auraImmunityUntilTurnBySource`, and supports `breakOnHitSourceEntityId` — but hardcodes only 2 sources (`template.auraOfMenace` and `trait:aura_of_calm`).
3. **`collectPassiveAuraContributions` (`src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts:228`):** Projects continuous DAG modifiers/tags while within `radiusFt` (Marshal/Paladin auras), but cannot wrap standard status effects, cannot linger after exit (e.g., Bard songs), and cannot gate behind saving throws.
4. **`executeLiveDnD35eSpecialAttackUnit` / `processTurnStartItemSpecialAttacks` (`src/rulesets/dnd35e/combat/breath_weapon_resolver.ts:726-995`):** Only scans equipped items (`trigger === 'passive_gaze'`), never races/bundles/templates; lacks 24h save immunity memory, break-on-hit tracking, and `hasActorImmunity` / `blockedByTargetTagsAny` checks.

**Pass 2 Unified Architecture (Tier 1 Console + Tier 2 Cartridge):**
Instead of a narrow "forced-save monster aura" silo, split cleanly into **two orthogonal, composable halves**:

1. **Tier 1 Console — Spatial Aura-Anchored Status Primitive (`ActiveStatusAuraAnchor`):**
   - Extend `ActiveStatusEffect` (`src/types/components/actor_components.types.ts`) with an optional, pure JSON-serializable `auraAnchor`:
     - `anchorEntityId: EntityId`, `auraId: string`, `radiusFt: number`
     - `requireAnchorConscious?: boolean` (default `true`), `requireLineOfSight?: boolean` (default `false`), `requiredAnchorStatusId?: string` (optional — e.g., active Bard performance / stance)
     - `lingerRoundsOnExit: number` (`0` = pure continuous aura that drops immediately on exit; `N > 0` = freezes while inside & counts down `N` rounds after leaving or source stopping, e.g., Bard songs!)
     - `exitCountdownRemaining?: number` (starts ticking on exit; resets if the actor re-enters before expiry!)
   - Add one canonical Tier 1 SPOC module `src/systems/status/status_aura_anchor.ts` (`isStatusAuraAnchorSatisfied`, `syncActorAuraAnchoredStatuses`) hooked into:
     - `src/systems/lifecycle.system.ts` movement step (right alongside `syncAnchoredFieldsForEntity`, syncing both the mover AND any actor anchored to the mover so `lingerRoundsOnExit === 0` auras drop **immediately** on exit with zero stale-turn lag!),
     - `src/systems/status/status_tick.ts` (freezing while inside, ticking down `exitCountdownRemaining` when outside, expiring cleanly via `notifyExpiredStatusEffects`, and flagging `hasPerTurnStatusActivity` so bulk time-skips behave monotonically!).
   - **Payoff:** *Any* normal status effect (existing `campaign.status[id]`, condition, buff, debuff, Bard song, Marshal/Paladin aura, or Classic roguelike warmth/curse aura) can now be turned into a **continuous** or **lingering** aura effect simply by passing `auraAnchor` to `applyStatusEffect`!

2. **Tier 2 Cartridge — Generic Declarative Proximity Aura Emitter (`DnD35ProximityAuraDescriptorSchema` on `DnD35EffectBundleSchema`):**
   - Decouples **WHO emits + WHO is inside** (`auraId`, `name`, `radiusFt`, `category: 'ex' | 'su' | 'sp'`, `recipientScope: 'allies' | 'enemies' | 'all'`, `includeSelf`, `requiresLineOfSight`, `requireAnchorConscious`, `requiredTargetTagsAny`, `excludedTargetTagsAny`, `blockedByTargetTagsAny`, `maxTargetHdBelowSource`) from:
   - **Optional Save Gate** (`saveGate?: { saveType, dcBase, dcScaling, dcAbility, dcBonus, effectTags, immunityCheckKeys, immunityOnSaveHours }`):
     - Omit `saveGate` for unconditional passive/buff/debuff auras (continuous or lingering!).
     - Include `saveGate` for hostile forced-save auras (uses `resolveActorSavingThrow`, `hasActorImmunity`, Con-null Fort immunity, and `auraImmunityUntilTurnBySource`).
   - **Standard Effect Payload** (reuses ordinary status effects, conditions, inline modifiers/tags, or afflictions!):
     - `statusEffectId?`, `conditionId?`, `lowHdConditionId?` + `lowHdMaxThreshold?`, `modifiers?`, `grantedTags?`, `afflictionId?`, `polarity?`, `breakOnHitSource?`.
   - **Three Composable Persistence Modes (`persistence`):**
     - `while_in_aura` → applies effect with `auraAnchor` (`lingerRoundsOnExit: 0`): active continuously while inside, drops immediately on exit / anchor loss / AMF suppression.
     - `linger_after_exit` (`lingerRounds: N`) → applies effect with `auraAnchor` (`lingerRoundsOnExit: N`): stays frozen while inside, lingers `N` rounds after leaving or source stopping (e.g., Bard songs = 5 rounds!).
     - `detached_duration` (`durationRounds` / `durationDice` / `durationHours` / `isPermanent`) → applies a standard timed/permanent status effect with NO `auraAnchor`: runs its own duration even if the target flees the radius (e.g., Troglodyte Stench 10 rounds, Mummy Despair 1d4 rounds, Petrifying Gaze permanent, Aura of Menace 24 hours).
   - **One Canonical Tier 2 SPOC (`evaluateProximityAuras`):** Evolves `evaluatePeaceAndMenaceAuras` (keeping `evaluatePeaceAndMenaceAuras` as a thin backwards-compatible alias), hooked at turn-start and movement-step. Existing `passiveAura` (`dnd35e_passive_aura_helper.ts`) and `aoe_ally_buff` (`pool_ability_resolver.ts`) remain untouched and green in M241 to keep blast radius disciplined, while future/migrated auras can adopt `DnD35ProximityAuraDescriptor` & `auraAnchor` directly in JSON.

This single unified primitive cleanly powers all M241 + M242 + existing template/feat auras:
| Monster / Feature | Aura Type | Radius | Cat | Save Gate & Formula DC | Payload & Persistence Mode | Key Behavioral Traits |
| --- | --- | ---: | --- | --- | --- | --- |
| `troglodyte` (M240 deferred) | Stench | 30 ft | `ex` | Fort DC 13 (`10 + 1 + Con +2`) | `sickened`, `detached_duration` (10 rds) | `effectTags: ['poison', 'stench']`, `excludedTargetTagsAny: ['race:troglodyte']`, 24h save immunity |
| `ghast` | Stench | 10 ft | `ex` | Fort DC 15 (`10 + 2 + Cha +3`) | `sickened`, `detached_duration` (`1d6+4` min) | Living creatures (`conIsNull` immune), `excludedTargetTagsAny: ['race:ghast', 'type:undead']`, 24h save immunity |
| `mummy` | Despair | 30 ft | `su` | Will DC 16 (`10 + 4 + Cha +2`) | `paralyzed`, `detached_duration` (`1d4` rds) | `requiresLineOfSight: true`, `effectTags: ['fear', 'mind_affecting', 'paralysis', 'su']`, 24h save immunity |
| `pit_fiend` | Fear Aura | 20 ft | `su` | Will DC 27 (`10 + 9 + Cha +8`) | `panicked`, `detached_duration` (10 rds) | `effectTags: ['fear', 'mind_affecting', 'su']`, `excludedTargetTagsAny: ['subtype:baatezu']`, 24h save immunity |
| `lantern_archon` | Aura of Menace | 20 ft | `su` | Will DC 13 (`10 + 0 + Cha 0 +2`) | `-2` attack/AC/saves, `detached_duration` (24h, `breakOnHitSource: true`) | `effectTags: ['aura', 'su', 'mind_affecting']`, 24h save immunity, breaks on hit |
| `basilisk` | Petrifying Gaze | 30 ft | `su` | Fort DC 13 (`10 + 3 + Cha 0`) | `petrified`, `detached_duration` (`isPermanent: true`) | `requiresLineOfSight: true`, `blockedByTargetTagsAny: ['condition:blinded', 'trait:sightless']`, `immunityOnSaveHours: 0` |
| `medusa` | Petrifying Gaze | 30 ft | `su` | Fort DC 15 (`10 + 3 + Cha +2`) | `petrified`, `detached_duration` (`isPermanent: true`) | Same declarative traits as Basilisk |
| `sanctified_creature` (existing template) | Aura of Menace | 20 ft | `su` | Will (`10 + HD/2 + Cha`) | `-2` attack/AC/saves, `detached_duration` (24h, `breakOnHitSource: true`) | Consolidated into same SPOC (legacy `template.auraOfMenace` projected automatically) |
| **M242 True Dragons (next milestone!)** | Frightful Presence | `30 × ageRank` ft | `ex` | Will (`10 + HD/2 + Cha`) | `panicked` (≤4 HD) / `shaken` (≥5 HD), `detached_duration` (`4d6` rds) | `maxTargetHdBelowSource: true`, `excludedTargetTagsAny: ['type:dragon']`, 24h immunity |
| **Any Continuous / Lingering Aura (e.g. Bard Song, Warmth, Unholy Aura)** | Generic Aura | `radiusFt` | any | Optional (`saveGate` omitted or included) | Any `statusEffectId` / `modifiers`, `while_in_aura` (`linger: 0`) or `linger_after_exit` (`linger: N`) | Checked by Tier 1 `ActiveStatusAuraAnchor` on move & turn tick; freezes inside, counts down `N` rds on exit |

### 2.5 Specific Tier 3 Bestiary Content Gaps Found Across the 99 Races
#### Group A — Already Wired & Verified (Spot-Checked Clean, Need Only Engine Fixes Above)
- `dire_rat` (`filth_fever`), `rat_swarm` (`filth_fever` + `distraction` + `subtype:swarm` + 0.5 piercing/slashing), `giant_centipede` (`small_centipede_poison`), `giant_spider` (`medium_spider_venom`), `monstrous_scorpion` (`large_scorpion_venom`), `wyvern` (`wyvern_poison` DC 17), `mohrg` (`mohrg_paralysis` DC 17), `gelatinous_cube` (`cube_paralysis` DC 20), `wight` (`energy_drain` DC 14), `boar`/`dire_boar` (`act_while_negative_hp` Ferocity), `ankheg` (acid line breath weapon), `clay/flesh/iron/stone_golem` (`magicImmunityExceptions`), `zombie` (`singleActionsOnly`), `skeleton` (DR 5/bludgeoning, cold immunity), `badger`/`wolverine` (Scent + natural weapons), `aasimar`/`tiefling` (resistances), livestock & mundane animals (`cow`, `sheep`, `horse`, etc.).

#### Group B — Clear High-Impact Gaps & Inaccuracies to Fix in M241
1. **`troglodyte`** *(M240 deferred)*: Remove fake `bite` contact poison rider `troglodyte_stench`; add declarative 30-ft Stench proximity aura (Fort DC 13, `sickened` 10 rounds, `poison` effect, exempts `race:troglodyte`, 24h save immunity).
2. **`wolf` (+ `dire_wolf`, `riding_dog`)** *(Automated finding #1)*: Wire `tracking:scent` emission in `resolveSurvivalForageOrTrack` when `mode === 'track'` and the actor has Scent (`senses.scentRangeFt > 0` or `trait:scent`). Verify `dire_wolf` & `riding_dog` also receive their SRD `+4` racial Survival bonus when tracking by scent (matches `wolf.json`).
3. **`ghoul` & `ghast`**:
   - `ghoul`: Add `excludedTargetTagsAny: ["subtype:elf"]` to bite & claw paralysis riders (SRD: elves are immune to ghoul paralysis).
   - `ghast`: Add missing **10-ft Stench** proximity aura (Fort DC 15, `sickened` `1d6+4` min), add missing **`ghoul_fever`** disease rider (DC 15) on bite, and add missing **`ghast_paralysis`** rider (DC 15, `1d4+1` rounds — **affects elves!**) on claws!
4. **`mummy`**: Add missing **30-ft Despair** proximity aura (Will DC 16, `paralyzed` `1d4` rounds, `fear`/`mind_affecting`/`su`, requires LoS, 24h immunity).
5. **`basilisk` & `medusa`**: Add declarative **30-ft Petrifying Gaze** proximity aura (`basilisk` Fort DC 13; `medusa` Fort DC 15; `petrified`, LoS required, blocked by `blinded`/`sightless` & `gaze_attacks`/`petrification` immunity).
6. **`lantern_archon`**: Add declarative **20-ft Aura of Menace** proximity aura (Will DC 13, `-2` attack/AC/saves, `breakOnHitSource: true`, 24h immunity).
7. **`shadow` & `wraith` (+ `stirge`)**:
   - `shadow`: Add no-save **`1d6` Strength damage** rider (`type: 'ability_damage'`, `delivery: 'contact'`, `abilityDamageStat: 'str'`, `initialDamageDice: '1d6'`) on `incorporeal_touch` (verify zero-HP touch handling in Phase 2!).
   - `wraith`: Add **`1d6` Constitution drain** rider (`type: 'ability_drain'`, Fort DC 14 negates, `abilityDamageStat: 'con'`, `initialDamageDice: '1d6'`) on `incorporeal_touch`.
   - `stirge`: Add **`1d4` Constitution damage** blood-drain rider on `touch_proboscis` (no save once attached/hit).
8. **`viper`**: Add missing **`black_adder_venom`** (`poisons/black_adder_venom.json` exists with Fort DC 11, 1d6 Con/1d6 Con; SRD Tiny Viper is Fort DC 10, 1d6 Con/1d6 Con) injury poison rider on `bite`!
9. **`vampire_spawn`, `troll`, `ogre_mage`, `pit_fiend`**:
   - `vampire_spawn`: Fix `natural_healing_per_round: 2` → `fast_healing: 2` (currently broken due to `type:undead` natural-healing block!).
   - `troll`: Remove incorrect `vulnerabilities: ["fire", "acid"]`; add declarative **Regeneration 5** (bypassed by `fire` or `acid`).
   - `ogre_mage`: Replace `natural_healing_per_round: 5` with declarative **Regeneration 5** (bypassed by `fire` or `acid`).
   - `pit_fiend`: Add `subtypes/baatezu.json` + `"baatezu"` inheritance, **20-ft Fear Aura** (Will DC 27), **Regeneration 5** (bypassed by `good`), bite **Disease (`devil_chills`, DC 27)** + **Poison** rider, and (pending user confirmation) core SRD SLAs.
10. **`balor`, `marilith`, `dretch`, `vrock`, `bearded_devil`**:
    - Create `subtypes/tanar_ri.json` and `subtypes/baatezu.json`; wire `dretch` & `vrock` to `"tanar_ri"` and `bearded_devil` to `"baatezu"` so Demon/Devil immunities & resistances inherit cleanly from subtypes.
    - Optionally wire `balor` core SLAs (using only spells already in `public/data/rulesets/dnd35e/spells/`).
11. **`displacer_beast`**: Add **Displacement** trait bundle (`target: "miss_chance", value: 50, type: "concealment"`, `origin: "su"` — suppressed in AMF/True Seeing).
12. **`chimera` & `iron_golem`**:
    - `chimera`: Add **Breath Weapon** (`breathWeapons`: 20-ft cone of fire, 3d8 fire, Ref DC 17 half, 1d4-round recharge).
    - `iron_golem`: Add **Breath Weapon** (`breathWeapons`: 10-ft poisonous gas cloud, Fort DC 19).
13. **`elemental_fire`**: Remove legacy `energyResistances: { "fire": 100 }` (redundant with `subtype:fire` immunity).
14. **`nightwalker`**: Already has DR 15/silver+magic, SR 29, cold immunity, SLAs; its 30-ft Evil Gaze (Will DC 24 `paralyzed` 1d8 rounds, fear/mind-affecting/gaze) also drops straight into the unified proximity aura SPOC for free!

#### Group C — Complex Monster Mechanics (Confirmed In-Scope for M241 per User Q1)
*Confirmed against `docs/MILESTONES.md`: no future milestone covers these monster-specific combat specials, so all are modeled cleanly and declaratively inside M241 using reusable primitives:*
- **`beholder`**: Directional 150-ft **Antimagic Cone** (canonical `isEntityInAntimagicZone` SPOC covering both `antimagic_field` fields and directional `antimagicCone` emitters) + **10 Eye Rays** via declarative `DnD35SpecialAttackUnit` (`castSpellId`, CL 13, DC 18, 150-ft ranged touch, 3 rays/arc, blocked inside own Antimagic Cone).
- **`mind_flayer`**: **Mind Blast** (60-ft cone Will DC 17 `stunned` `3d4` rounds via `specialAttacks`) + 4-tentacle **Improved Grab** & **Extract** (via `executeDnD35eGrappleAction` + declarative `extractOnFullAttach`).
- **`rust_monster`**: **Rust** antennae touch (`dealsNoHpDamage: true`, `isTouchAttack: true`, `rust_equipment` rider Ref DC 17 ruining metallic armor/weapons via Tier 1 `durability.system.ts`).
- **Grapple-chained & multi-hit monster specials**:
  - `constrictor_snake` (Improved Grab + Constrict `1d3+4`), `bulette` / `owlbear` (Improved Grab) via `improved_grab` rider routed through existing `executeDnD35eGrappleAction`.
  - `troll` (multi-claw **Rend** `2d6 + 1.5×Str` via declarative `rendProfile` on `DnD35EffectBundle` evaluated at end of full-attack routine).
  - `manticore` (ranged **Spikes** volley: 6 spikes, 180-ft range increment, 24/day resource pool).
  - `vrock` (**Spores** 5-ft burst 1d8 + ongoing 1d2/rd for 10 rds + **Stunning Screech** 30-ft Fort DC 22 `stunned` 1 rd).
  - `gelatinous_cube` (**Engulf** Ref DC 13 pulling target into space, pinned + `1d6` acid + paralysis).

---

## 3. Phase 1 Checklist Verification (`AGENTS.md`)

### 3.1 Console Generalization & Anti-Silo Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Aura-driven status lifecycle (continuous while inside aura; lingering for `X` rounds after leaving/stopping — Bard songs, Marshal/Paladin auras, monster auras, Classic warmth/curse auras) | **Tier 1 Console** `ActiveStatusAuraAnchor` + optional `grantedModifiers` on `ActiveStatusEffect` + `status_aura_anchor.ts` SPOC (generalizing existing `sightAnchoredToEntityId` + `afterSightLostRounds`) | Ruleset-agnostic! Turns *any* normal status effect into a continuous (`linger: 0`) or lingering (`linger: N`) aura effect checked on movement & turn tick; serves D&D 3.5e monster auras, Bardic music, Paladin/Marshal auras, AND Classic roguelike spatial auras with visible Status UI badges and zero duplicated countdown logic. | Keep save-DC math (`10 + ½HD + Ability`), Fort/Ref/Will, AMF `ex`/`su`/`sp` suppression, gaze avert/close rules, and 24h save immunity in **Tier 2 Cartridge** (`DnD35ProximityAuraDescriptor`), NOT Tier 1. Do NOT rewrite existing working `dnd35e_passive_aura_helper.ts` / `pool_ability_resolver.ts` in M241 — let new/migrated auras adopt `auraAnchor` incrementally without regression churn. | **Generalize tether lifecycle at Tier 1 Console (`ActiveStatusAuraAnchor`) + emitter/save-gate at Tier 2 Cartridge (`DnD35ProximityAuraDescriptor`).** |
| Vision / Gaze Defense toggle (`normal_gaze` / `avert_eyes` / `close_eyes` applying `blinded`) | Reuse existing **Tier 1 Console** `TacticalDoctrineComponent.activeStanceGroups` + `stance.system.ts`; declare `gaze_defense` group strictly in **Tier 2 D&D 3.5e** | Zero new Tier 1 component fields; reuses `toggleConsoleStanceGroup` and `projectConsoleStanceSelfTags`; D&D 3.5e `close_eyes` dynamically projects `condition:blinded` without overwriting real blindness conditions, and `avert_eyes` applies RAW 50% gaze avoidance + 50% concealment to gaze-bearers. | Explicitly D&D 3.5e-specific per User Q2; Classic roguelike must NOT expose D&D 3.5e gaze stances. | **Reuse Tier 1 `stance.system.ts`; implement `gaze_defense` group & `blinded` projection in Tier 2 D&D 3.5e.** |
| Regeneration (lethal-to-nonlethal conversion + per-round nonlethal healing) | Tier 2 Cartridge `DnD35RegenerationProfile` on `DnD35EffectBundle` (NOT Tier 1 Console) | Reuses existing `DnD35EntityData.nonlethalDamage`, `evaluateVitalityStatus`, `dnd35e_damage_processor.ts`, and `dnd35e_lifecycle_adapter.ts`; serves Troll, Ogre Mage, Pit Fiend, Tarrasque, and future regenerating templates/spells. | Nonlethal HP pooling + typed weapon/alignment bypass (`fire`/`acid`/`good`) is D&D 3.5e-specific; Tier 1 Console already has `naturalHealingPerRound` (`healing.system.ts`) for simple per-round healing. | **Generalize at Tier 2 Cartridge** (`DnD35EffectBundle.regeneration`), reuse existing `nonlethalDamage` & turn-start lifecycle. |
| On-hit combat riders (`ability_damage`/`ability_drain`, `improved_grab`+Constrict/Extract, `rust_equipment`, `engulf`) & multi-hit `rendProfile` | Extend existing Tier 2 `OnHitRiderDescriptorSchema` + `resolveNaturalWeaponOnHitRiders` SPOC; reuse Tier 1 `durability.system.ts` & Tier 2 `executeDnD35eGrappleAction` | Eliminates parallel rider code paths; reuses `applyDnD35eAbilityLossToActor`, `resolveActorSavingThrow`, `hasActorImmunity`, `executeDnD35eGrappleAction`, and `durability.system.ts` across Shadow, Wraith, Stirge, Ghoul, Ghast, Constrictor Snake, Bulette, Owlbear, Mind Flayer, Rust Monster, Gelatinous Cube, and Troll. | Strictly D&D 3.5e natural weapon / grapple / ability-score mechanics; equipment durability mutation already lives at Tier 1 (`durability.system.ts`). | **Extend Tier 2 SPOCs & reuse Tier 1 `durability.system.ts`.** |
| Directional Antimagic Cone (`beholder`) + `antimagic_field` spatial check | Canonical Tier 2 `isEntityInAntimagicZone` SPOC checking both Tier 1 `FieldComponent` (`antimagic_field`) and declarative `DnD35EffectBundle.antimagicCone` | Unifies *Antimagic Field* spell suppression and Beholder's 150-ft directional Antimagic Cone under one SPOC queried by DAG, spellcasting, SLAs, proximity auras, and special attacks. | Antimagic `ex`/`su`/`sp` suppression rules are D&D 3.5e-specific; spatial `FieldComponent` already exists at Tier 1. | **Tier 2 SPOC (`antimagic_zone.ts`) consuming Tier 1 `FieldComponent` + declarative `antimagicCone`.** |
| Scent tracking tag (`tracking:scent`) & Fiend Subtypes (`tanar_ri`, `baatezu`) | `DND35E_TRACKING_TAG.Scent` in `resolveSurvivalForageOrTrack`; `subtypes/{tanar_ri,baatezu}.json` + subtype `energyResistances` inheritance | Activates all 37 Scent races (`wolf`, `dire_wolf`, `riding_dog`, etc.) and eliminates copy-pasted fiend immunities/resistances across all Demons and Devils. | Pure Tier 2/Tier 3 D&D 3.5e mechanics & data; zero Tier 1 footprint. | **Tier 2 SPOC extension + Tier 3 JSON.** |

---

### 3.2 Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Audited Existing Code / Call Sites | Fragmentation / Bugs Found | Canonical SPOC Strategy |
| --- | --- | --- | --- |
| Aura-anchored status lifecycle (continuous & lingering) | `status_tick.ts:251-269` (`sightAnchoredToEntityId`), `lifecycle.system.ts:267` (`syncAnchoredFieldsForEntity`), `status_mutation_helpers.ts:303` (`hasPerTurnStatusActivity`) | Only sight-anchoring existed; no radial proximity tether (`radiusFt` + `lingerRoundsOnExit`), no movement-step instant pruning for continuous (`linger: 0`) auras, and `dnd35e_dag_adapter.ts:800-834` did not read inline `ActiveStatusEffect.grantedModifiers`. | Add Tier 1 `ActiveStatusAuraAnchor` + `grantedModifiers` + `src/systems/status/status_aura_anchor.ts`, wired in `lifecycle.system.ts`, `status_tick.ts`, `hasPerTurnStatusActivity`, and `dnd35e_dag_adapter.ts`. |
| Proximity aura emission & save gating | `evaluatePeaceAndMenaceAuras` (`invariant_enforcement.ts:951`, called from `dnd35e_lifecycle_adapter.ts:383,562`), `processTurnStartItemSpecialAttacks` (`breath_weapon_resolver.ts:962`) | Hardcoded 2-source branching (template `auraOfMenace` + feat `trait:aura_of_calm`); gaze attacks only scanned on equipped items without immunity memory, sightless/blinded blocking, or avert/close gaze handling. | Consolidate into ONE canonical Tier 2 SPOC (`evaluateProximityAuras`) reading `proximityAuras` from race/template/feat/class/subtype `traitBundles` (+ projecting legacy `template.auraOfMenace` & `trait:aura_of_calm`), applying standard `ActiveStatusEffect`s with `while_in_aura` / `linger_after_exit` / `detached_duration` persistence. |
| Vision / Gaze defense stances | `stance.system.ts`, `dnd35e_ui_hotbar.ts:199-203`, `dnd35e_doctrine_actions.ts:167-184`, `dnd35e_dag_adapter.ts:698-706,910-913` | No D&D 3.5e gaze-defense stance group; closing eyes could not dynamically impose `blinded` without clobbering real conditions. | Declare `gaze_defense` stance group (`normal_gaze` / `avert_eyes` / `close_eyes`) in Tier 2 D&D 3.5e, project via `dnd35e_dag_adapter.ts` & `dnd35e_ui_hotbar.ts`, handle 50% concealment in `resolveStrikePreAttackContext` and 50% gaze avoidance in `evaluateProximityAuras`. |
| Natural weapon on-hit riders, zero-HP touch, & multi-hit Rend | `resolveNaturalWeaponOnHitRiders` (`combat_exchange_phases.ts:326-448`), `attack_roll.ts:199,236`, `dnd35e_combat_adapter.ts:221-262`, `grapple_resolver.ts` | (1) Ignores `selfTags` immunities; (2) calls bare `resolveSavingThrow`; (3) missing `ability_damage`/`ability_drain`/`improved_grab`/`rust_equipment`/`engulf` & optional save; (4) `requiredTargetTagsAny` unused & `excludedTargetTagsAny` absent; (5) `attack_roll.ts` clamps zero-HP touches to 1 HP; (6) no full-attack Rend hook. | Fix all 4 bugs + add typed rider strategy dispatch in `resolveNaturalWeaponOnHitRiders` (routing to `applyDnD35eAbilityLossToActor`, `executeDnD35eGrappleAction`, `durability.system.ts`); support `dealsNoHpDamage` in `attack_roll.ts`; evaluate declarative `rendProfile` at end of full-attack loop in `dnd35e_combat_adapter.ts`. |
| Antimagic zone spatial evaluation | `dnd35e_dag_adapter.ts:656`, `spellcasting.ts:203`, `field.system.ts` | `inAntimagicField` was only passed via manual `contextOverride`, never automatically derived from active `antimagic_field` fields or directional `antimagicCone` emitters. | Create canonical `isEntityInAntimagicZone` SPOC (`src/rulesets/dnd35e/magic/antimagic_zone.ts`) queried automatically by DAG, spellcasting, SLAs, proximity auras, and special attacks. |
| Fast Healing & Regeneration | `healing.system.ts:165` (`natural_healing_per_round` blocked for undead/construct), `dnd35e_lifecycle_adapter.ts:421-451` (`fast_healing`), `dnd35e_damage_processor.ts:170-260` | `vampire_spawn` misuses `natural_healing_per_round` (0 HP/rd); `ogre_mage` misuses `natural_healing_per_round`; `troll` & `pit_fiend` lack regeneration entirely; `troll` wrongly has fire/acid vulnerability. | Route Vampire Spawn through `fast_healing`; add Regeneration conversion in `dnd35e_damage_processor.ts` and Regeneration tick in `dnd35e_lifecycle_adapter.ts` right alongside `fast_healing`. |
| At-Will SLAs & Monster Special Attacks | `creature_system.types.ts:92` (`usesPerDay: positive`), `races.ts:512`, `sla_resolver.ts:79` (already treats `<= 0` as unlimited!), `breath_weapon_resolver.ts:726` | `DnD35SlaUnlockEntrySchema` rejected `usesPerDay: 0` (At-Will) even though `sla_resolver.ts` already supports it; `DnD35SpecialAttackUnit` lacked `castSpellId`/ranged touch/ongoing DoT support for Beholder Eye Rays & Vrock Spores. | Allow `usesPerDay: 0` (At-Will) in schema + fix merge rule (`0` dominates finite uses); extend `DnD35SpecialAttackUnit` + `executeLiveDnD35eSpecialAttackUnit` cleanly. |
| Creature Type & Subtype inheritance | `dnd35e_dag_adapter.ts:1519-1571`, `archetype_resolver.ts:203-220`, `system_content_files.ts:130` | `hydrateArchetypeData` omits `creatureTypeDef.immunities` and subtype `energyResistances`; `dnd35e_dag_adapter.ts` omits `subDef.energyResistances` / `subDef.traitBundles[].energyResistances`; `tanar_ri` & `baatezu` subtype JSONs missing. | Add `subtypes/tanar_ri.json` & `subtypes/baatezu.json` (registered in `SUBTYPE_IDS`); align `hydrateArchetypeData` and `dnd35e_dag_adapter.ts` on creature-type immunities and subtype energy resistances. |
| Tracking by Scent | `resolveSurvivalForageOrTrack` (`living_world_field_skills.ts:192-204`) | Never emits `'tracking:scent'` when tracker has Scent (`senses.scentRangeFt > 0` or `trait:scent`), leaving `wolf.json` dead. | Emit `DND35E_TRACKING_TAG.Scent` in `resolveSurvivalForageOrTrack` when `mode === 'track'` and actor has Scent. |

---

### 3.3 Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)
- **Tier 1 Console (`src/types/components/actor_components.types.ts`, `src/systems/status/`, `src/systems/lifecycle.system.ts`):**
  - Ruleset-agnostic `ActiveStatusAuraAnchor` + optional `grantedModifiers` on `ActiveStatusEffect` + `status_aura_anchor.ts` SPOC + `StatusEffectExpiryReason` `'aura_exited'`. Zero D&D 3.5e rules, zero save math, zero ruleset imports.
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):**
  - Declarative `DnD35ProximityAuraDescriptorSchema`, `DnD35RegenerationProfileSchema`, `DnD35RendProfileSchema`, `DnD35AntimagicConeProfileSchema` on `DnD35EffectBundleSchema` (zero monster IDs, zero scattered taxonomy switches).
  - D&D 3.5e-only `gaze_defense` stance group (`normal_gaze` / `avert_eyes` / `close_eyes`).
  - Extended `OnHitRiderDescriptorSchema` (`ability_damage`, `ability_drain`, `improved_grab`, `rust_equipment`, `engulf`, optional `saveType`/`dc`, `excludedTargetTagsAny`) and `NaturalWeaponDescriptorSchema` (`isTouchAttack`, `dealsNoHpDamage`, `isRanged`, `rangeIncrementFt`).
  - Extended `DnD35SpecialAttackUnitSchema` (`castSpellId`, `requiresRangedTouch`, `ongoingDamageDice`/`ongoingDamageRounds`, `maxRaysPerArc`).
  - `usesPerDay: 0` At-Will SLA support in `DnD35SlaUnlockEntrySchema`.
- **Tier 3 Content (`public/data/rulesets/dnd35e/`):**
  - New `subtypes/tanar_ri.json`, `subtypes/baatezu.json`, `poisons/pit_fiend_venom.json`, and 22 RAW SRD spells required by M241 monster statblocks & Beholder Eye Rays (all registered in `system_content_files.ts` / `system_content_spell_ids_*.ts`).
  - Updated bestiary `races/*.json` entries authoring all SRD abilities purely via declarative JSON fields.
- **"New Content Mod" Litmus Test:** *If a campaign author adds a brand-new monster, Bard song, Paladin aura, rending beast, eye-ray aberration, or Classic roguelike cursed relic tomorrow — would they have to edit any `.ts` file?* **NO — 100% authorable in JSON.**

---

### 3.4 Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Tier 1 `ActiveStatusAuraAnchor` + `grantedModifiers` + `status_aura_anchor.ts` | `applyStatusEffect` (`ActiveStatusEffectMetadata`); `lifecycle.system.ts` movement step; `status_tick.ts`; `status_mutation_helpers.ts` (`hasPerTurnStatusActivity`) | `StatusEffectsComponent` JSON save serialization (pure scalars); `dnd35e_dag_adapter.ts` inline modifier projection; `world_time_skip.ts`; Status Effects UI bar; `notifyExpiredStatusEffects` | `StatusEffectExpiryReason` union checks (`'aura_exited'`); `docs/SSOT_CONSOLE.md` |
| Tier 2 `DnD35ProximityAuraDescriptor` + `evaluateProximityAuras` | Race/template/feat/class/subtype `traitBundles`; `dnd35e_lifecycle_adapter.ts` (turn-start & movement-step hooks); `tests/dnd35e/morality_vows/vows_sanctified_invariants.test.tsx` (`evaluatePeaceAndMenaceAuras`) | `DnD35EntityData.auraImmunityUntilTurnBySource` save serialization; `StatusEffectsComponent`; combat log messages; AMF suppression; `M242` True Dragons' Frightful Presence | `dnd35e_validator.ts` schema validation; `content_parity` audit script; `docs/SSOT_DND35E.md` |
| D&D 3.5e `gaze_defense` vision stance group (`normal_gaze` / `avert_eyes` / `close_eyes`) | `dnd35e_ui_hotbar.ts`; `dnd35e_doctrine_actions.ts`; `TacticalDoctrineComponent.activeStanceGroups` | `dnd35e_dag_adapter.ts` (dynamic `'blinded'` injection when `close_eyes` active + `trait:averting_eyes` tag); `combat_exchange_phases.ts` (50% concealment vs gaze-bearers); `evaluateProximityAuras` (50% gaze avoidance / 100% blinded immunity) | `save.ts` (`validateTacticalDoctrineComponent` allows cartridge stance groups); zero Classic impact |
| `resolveNaturalWeaponOnHitRiders` + `dealsNoHpDamage` + `rendProfile` | All races with `naturalWeapons[].riders`; `attack_roll.ts`; `strike_on_hit_damage.ts`; `combat_exchange_pipeline.ts`; `dnd35e_combat_adapter.ts` | `applyDnD35eAbilityLossToActor`; `executeDnD35eGrappleAction`; `durability.system.ts`; `resolveActorSavingThrow`; `hasActorImmunity`; combat log | `OnHitRiderDescriptorSchema` callers reading optional `saveType`/`dc`; `tests/dnd35e/playtest_conditions_and_rest.test.ts` |
| `isEntityInAntimagicZone` + Beholder Antimagic Cone & 10 Eye Rays + Mind Blast + Vrock Spores/Screech + Manticore Spikes | `beholder.json`, `mind_flayer.json`, `vrock.json`, `manticore.json`; `FieldComponent` (`antimagic_field`) | `dnd35e_dag_adapter.ts`; `spellcasting.ts` / `sla_resolver.ts`; `breath_weapon_resolver.ts` (`executeLiveDnD35eSpecialAttackUnit`); `evaluateProximityAuras` | `DnD35SpecialAttackUnitSchema`; `DnD35EffectBundleSchema`; `docs/SSOT_DND35E.md` |
| Declarative `regeneration` + `vampire_spawn` `fast_healing` fix | `troll.json`, `ogre_mage.json`, `pit_fiend.json`, `vampire_spawn.json` | `dnd35e_damage_processor.ts`; `dnd35e_lifecycle_adapter.ts`; `evaluateVitalityStatus`; `dnd35e_dag_adapter.ts` | `tests/dnd35e/m222d_bestiary_swarm_livestock.test.ts`; `default` campaign showcase |
| `subtypes/tanar_ri.json`, `subtypes/baatezu.json`, `poisons/pit_fiend_venom.json`, 22 RAW SRD spells, At-Will SLA `usesPerDay: 0` | `system_content_files.ts` (`SUBTYPE_IDS`, `POISON_IDS`), `system_content_spell_ids_*.ts`, fiend/outsider/magical_beast/undead race JSONs | `archetype_resolver.ts`, `dnd35e_dag_adapter.ts`, `races.ts` (`collectRaceSlaUnlocks`), `sla_resolver.ts`, `dnd35e_validator.ts` | `scripts/run-validator.ts`; `docs/MILESTONES.md` (note early M246-M249 spells authored for M241 RAW parity) |
| `tracking:scent` emission in `resolveSurvivalForageOrTrack` | `wolf.json`, `dire_wolf.json`, `riding_dog.json`, and all 37 Scent races | `evaluateDnD35eEntityDAG` Survival tracking check; `audit_content_parity` drops M241 findings `1 → 0` | `docs/dnd35e/content_parity_baseline.json` / `CONTENT_PARITY_REPORT.md` |

---

### 3.5 Task-Specific Research Considerations *(Self-Extending)*

1. **Instant Movement-Step Exit vs. Lingering Re-Entry (`ActiveStatusAuraAnchor`):** Syncing both the mover AND actors anchored to the mover in `lifecycle.system.ts` guarantees instant drop on exit (`lingerRoundsOnExit: 0`), instant countdown arming (`lingerRoundsOnExit > 0`), and countdown cancellation on re-entry.
2. **Inline Modifiers on Aura-Applied `ActiveStatusEffect`s:** Confirmed `dnd35e_dag_adapter.ts:800-834` previously ignored direct `ActiveStatusEffect.grantedModifiers`; adding optional `grantedModifiers?: ReadonlyArray<ActiveStatusModifierEntry>` lets any aura-applied status effect carry typed modifiers without requiring a separate `campaign.status` entry.
3. **Non-HP Touch Attacks (`shadow`, `rust_monster`):** Confirmed `attack_roll.ts:199,236` previously clamped damage to `Math.max(1, ...)`; adding `dealsNoHpDamage?: boolean` lets zero-HP contact touches land cleanly with 0 HP damage while firing `contact` riders.
4. **D&D 3.5e `gaze_defense` (`close_eyes` → `blinded`):** Dynamically injecting `'blinded'` into `effectiveConditions` in `dnd35e_dag_adapter.ts` when `activeStanceGroups['gaze_defense'] === 'close_eyes'` applies full D&D 3.5e `blinded` penalties and 100% gaze immunity while preserving any real blindness condition on `dndData.conditions`.
5. **At-Will SLAs (`usesPerDay: 0`):** Confirmed `sla_resolver.ts:79,197` and `dnd35e_quickcast_model.ts:798` ALREADY treat `usesPerDay <= 0` as unlimited At-Will; only `DnD35SlaUnlockEntrySchema` (`positive()` → `nonnegative()`) and the merge helper (`0` dominates finite uses) needed alignment.
6. **Existing Subtype/Poison/Spell Manifests:** Confirmed registries live in `src/rulesets/dnd35e/system_content_files.ts` (`SUBTYPE_IDS`, `POISON_IDS`) and `src/rulesets/dnd35e/system_content_spell_ids_*.ts` (not `manifest.json`).

---

## 4. Resolved User Decisions (Confirmed — Ready for Phase 2 Plan)

1. **Group C Monster Specials (Q1):** Confirmed **in-scope for M241** (no later milestone in `docs/MILESTONES.md` covers Beholder, Mind Flayer, Rust Monster, Grapple/Constrict/Extract, Rend, Engulf, Manticore Spikes, or Vrock Spores/Screech).
2. **Petrifying Gaze & Vision Toggle (Q2):** Confirmed **permanent `petrified`** + **D&D 3.5e-specific `gaze_defense` vision toggle** (`normal_gaze` / `avert_eyes` / `close_eyes`, where `close_eyes` applies full D&D 3.5e `blinded`).
3. **RAW Statblock SLAs (Q3):** Confirmed **full RAW statblock SLAs** (including At-Will `usesPerDay: 0` and clean SRD spell authoring for the missing spells referenced by M241 RAW statblocks).
4. **Aura Architecture Directive:** Confirmed **Tier 1 Console `ActiveStatusAuraAnchor` + Tier 2 Cartridge `DnD35ProximityAuraDescriptor`** so any normal status effect can become a continuous or lingering aura checked on movement & turn tick.

