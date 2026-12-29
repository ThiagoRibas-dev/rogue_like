# Phase 66 — Behavioral Traits & Macro-Behavior Strategy Audit Report

> **Milestone:** Milestone 253 (`Task 253.1` & `Task 253.2`) — *Codebase Evaluation & Taxonomy-Branching Audit*
> **Reference Archetypes:**
> - **Rule #21 (`AGENTS.md`)** — M234 Afflictions (`src/rulesets/dnd35e/afflictions/affliction_profile.ts`: `resolveAfflictionBehaviorProfile` + typed `RECOVERY_STRATEGIES` map) and `src/rulesets/dnd35e/combat/on_hit_rider_strategies.ts` (`ON_HIT_RIDER_STRATEGIES`).
> - **Rule #22 (`AGENTS.md`)** — M250 `Validate → Execute → Commit` (`src/rulesets/dnd35e/equipment/item_activation.ts` and `src/rulesets/dnd35e/magic/sla_resolver.ts`).
> **Status:** Complete permanent reference for executing **Milestones `254a`–`254f`** (zero `src/` or JSON edits performed in M253).

---

## 1. Audit Scope & Methodology

Audited **350+ TypeScript files** across four parallel domain sweeps, spot-checking critical defects directly in source:

- **Domain A — Tier 1 Core Console:** `src/systems/status/`, `src/systems/effects/`, `src/systems/trigger/`, `src/systems/combat/`, `src/systems/inventory/`, `src/systems/physics/`, `src/systems/map/`, `src/systems/lifecycle/`, top-level simulation `src/systems/*.ts`, `src/actions/`, `src/core/`.
- **Domain B — Tier 2 Magic, Alternate Systems, Progression, Families, Builder & UI:** `src/rulesets/dnd35e/magic/`, `cartridge/ability_*.ts`, `progression/`, `archetype/`, `families/`, `builder/`, `ui/`, `types/system/`.
- **Domain C — Tier 2 Combat, Equipment, Skills, Cartridge, Modifiers, Spatial, Companions & Classic:** `src/rulesets/dnd35e/combat/`, `equipment/`, `skills/`, `cartridge/` (non-handler files), `modifiers/`, `spatial/`, `companions/`, `src/rulesets/classic/`.
- **Domain D — Tier 1 AI, Social, Faction, Macro-World & Narrative:** `src/ai/`, `src/systems/social/`, `psychology/`, `religion/`, `rivalry/`, `scheme/`, `nemesis/`, `labor/`, `macro/`, `ending/`, top-level social/AI/quest/economy `src/systems/*.ts`.

*(Line numbers reflect commit `3d008c3bd`; symbol names are paired with every citation so future Phase 66 sessions can locate sites even after earlier `M254*` edits shift line numbers.)*

---

## 2. Verified Live Bugs Ledger (`B1`–`B10`)

| Bug ID | Severity | Owner Milestone | File, Line(s) & Symbol | Exact Live Defect |
| --- | --- | --- | --- | --- |
| **B1** | **High** | **`M254a`** | `src/systems/status/status_apply.ts` (`L140–L295`, `applyStatusEffect`) | Refresh/merge `else` branch manually duplicates 45+ field spreads and **silently drops 8 fields**: `energyAbsorptionRemaining`, `declaredRollBonus`, `ageYearsDelta`, `ageStageOffset`, `breaksOnHostileAction`, `decoyPool`, `onMovementStepDamage`, `illusionMask`. |
| **B2** | **High** | **`M254a`** | `src/systems/trigger/systemic.ts` (`L74–L125`, `processTraps`) | **Rule #22 violation:** Disarms trap, increments `triggerCount`, sets cooldown, and adds visible `Renderable` **before** checking `captureProfile` target tag filters (`continue` at `L124`). Non-matching actors permanently disarm and reveal capture traps without triggering them. |
| **B3** | **High** | **`M254a`** | `src/systems/effects.system.ts` (`L323–L341`, `processUseAbilityIntent`) | **Rule #22 violation:** Commits `activationBudget` via `consumeActorAbilityActivationBudget` **before** calling fallible `activeRuleset.resolveUseAbility`, burning the budget when an ability fails or is blocked. |
| **B4** | **High** | **`M254e`** | `src/systems/social/social_action_executor.ts` (`L1612, L1628` vs `L1638–L1680`) | **Rule #22 violation:** Calls `consumeOneGiftItemFromInventory` and `consumeHook` **before** fallible `activeRuleset.resolveTamingCheck` returns `outcome: 'blocked'`, permanently destroying the item/hook on blocked actions. *(Related low-med leak: `src/systems/religion.system.ts:1038–1046` consumes offered item before `convertRivalAltarOrShrine`.)* |
| **B5** | **High** | **`M254b`** | `src/rulesets/dnd35e/combat/pool_ability_resolver.ts` (`L3554–L3571`, `executeDnD35eResourcePoolAbility`) | **Rule #22 violation:** Calls `consumeActionAndCharges` **before** `executeDeclarativePoolAction` (which returns raw `GameState` with no `success` signal), leaking charges and action budget on failed `cast_sla_spell`, `animate_corpse_zone`, `ranged_touch_ray`, etc. |
| **B6** | **High** | **`M254b`** | `src/rulesets/dnd35e/magic/{psionics_resolver.ts:364–563, pact_magic.ts:220–277, shadow_magic.ts:225–299, truename_magic.ts:173–259, wish_effect_resolver.ts:165–169}` | **5 Rule #22 violations across magic subsystems:** PP/focus/XP/action/cooldown/daily-use/Law-of-Resistance/Wish-XP are committed **before** target validation or fallible `wish`/`planarTransit`/`resolveWishOptionOutcome` execution; Pact/Shadow/Truename still return `success: true` on `No Target`. Also `psionics_resolver.ts:519–534` and `spell_cast_resolver.ts:1039–1046` use `actionBudget: undefined` mutate-then-restore hacks instead of `bypassActionCost: true`. |
| **B7** | **High** | **`M254e`** | `src/systems/ai.system.ts` (`L615–L637`) vs `src/systems/psychology/thoughts.system.ts` (`L56–L89`, `DEFAULT_MENTAL_BREAK_KINDS`) | `ai.system.ts` bypasses `resolveMentalBreakKinds(campaign)` and checks `category === 'berserk' \| 'withdraw'`, whereas defaults use `'extreme' \| 'major' \| 'minor'` and `aiOverrideBehavior: 'berserk'` (unregistered in `BEHAVIOR_REGISTRY`) — **`Tantrum` silently falls through to `wanderBehavior`**. |
| **B8** | **Med** | **`M254a`** | `src/systems/effects.system.ts:224–312` vs `apply.system.ts:917–1009` vs `trigger/player.ts:81–160` vs `light_emitter.system.ts:649–658` | 4 divergent consumable paths: `processUseItemIntent` drops `onItemConsumed`, `trigger/player.ts` skips both `activationBudget` and `onItemConsumed`, and `light_emitter.system.ts` deletes multi-charge oil flasks instead of decrementing charges. |
| **B9** | **Med** | **`M254c`** | `src/rulesets/dnd35e/cartridge/dnd35e_melee_helpers.ts:251–270` + `dnd35e_combat_adapter.ts:247–300` & `combat/maneuver_resolver.ts:234–324` | **Rule #22 violations:** Melee action budget commits before per-strike reach/volley checks (`anyStrikeAttempted === false` still burns action); martial strike expends deck card + action budget before fallible `resolveDnD35eMeleeAttack`. |
| **B10** | **Med** | **`M254a` / `M254b` / `M254e`** | `ledger_resource_pools.ts:801–819` vs `pool_ability_resolver.ts:3279–3305`; `gossip.system.ts` vs `knowledge.system.ts`; `healing.system.ts:107–125` & `rest.system.ts:255–270`; `pact_magic.ts:257` | Active copy-paste drift: `ledger_resource_pools` omits `animate_corpse_zone` / `toggle_meta_breath` / `reserve_save_or_condition`; `knowledge.system.ts` misses `AreaRespawned` / `DeedWitnessed`; `healing.system.ts` & `rest.system.ts` ignore `isStatusEffectSuspended` and `baseStatusId`; `pact_magic.ts:257` turns `'ex'` vestige abilities into `'sp'`. |

---

## 3. Domain-by-Domain Taxonomy Smell & Duplication Inventory

### Domain A — Tier 1 Core Console
| Taxonomy / Cluster | Exact File(s), Line(s) & Symbol(s) | Branches / Copies | Owner |
| --- | --- | --- | --- |
| **Status lifecycle, refresh merge & SPOC bypasses** | `status_apply.ts` (`L123–L286`, `applyStatusEffect`), `status_tick.ts` (`L123–L133, L242–L297, L441–L492`), `status_aura_anchor.ts` (`L132–L173`), `status_mutation_helpers.ts` (`L289–L366`), `trigger/systemic.ts` (`L206–L215`, `applyHealAndCureConsequence`), `rest.system.ts` (`L255–L270, L623–L626`, `wakeSleepingActor`), `healing.system.ts` (`L107–L125`, `resolveActorVitalityProfile`) | 4 lifecycle loops, 2× 45-field spreads (drops 8 fields), 4 SPOC bypasses | `M254a` |
| **Consumable activation, budgets & charges** | `effects.system.ts` (`L224–L350`, `processUseItemIntent`, `processUseAbilityIntent`), `apply.system.ts` (`L917–L1053`), `trigger/player.ts` (`L81–L160`), `zap.system.ts` (`L71–L205`), `durability.system.ts` (`L579–L594`), `projectile.system.ts` (`L255–L279`), `light_emitter.system.ts` (`L649–L658`) | 4 consumable flows, 6 charge-deduction copies | `M254a` |
| **`DamageComponent` queue append** | `effects.system.ts:116–128`, `effects/spatial_effects.ts:113–190`, `status_tick.ts:323–347, 496–506`, `field.system.ts:410–422, 623–636`, `fluid_physics.ts:294–299`, `trigger/systemic.ts:299–316`, `trigger/systemic_entity.ts:191–204`, `projectile.system.ts:198–212`, `healing.system.ts:339–344`, `gravity.system.ts:206–218`, `breath.system.ts:196–205`, `lifecycle.system.ts:193–211` | **12 copies across 11 files** | `M254a` |
| **Field identity / substring sniffing (`fieldType`)** | `field.system.ts` (`L89–L123, L163–L173, L364–L366, L480–L507, L687–L691`), `physics/fluid_physics.ts` (`L123–L135`), `physics/temperature_physics.ts` (`L59–L90`), `corpse.system.ts` (`L585`), `rest.system.ts` (`L346`) | 5 files, 15+ string/substring sniffs + dup `findFireFieldId` | `M254d` |
| **Fluid kinds (`water`/`magma`/`oil`)** | `physics/fluid_physics.ts` (`L101, L154, L161, L246, L293, L385`), `physics/temperature_physics.ts` (`L145` magic `=== 2`), `physics/chunk_catchup.ts` (`L69`) | 3 files, 7 sites | `M254d` |
| **Crossing kinds (`bridge`/`frozen_surface`)** | `crossing.system.ts` (`L245` hardcoded ice thaw message, `L284`), `movement_displacement.ts` (`L328, L338`), `field.system.ts` (`L150`) | 3 files, 5 sites | `M254d` |
| **D&D 3.5e `creatureType` leak in Tier 1 Console** | `corpse.system.ts` (`L40–L50, L70–L94, L134–L144, L275–L282`) | 4 functions, 11 `creatureType` checks | `M254d` |
| **Interaction verb waterfall (`ApplyIntent.verb`)** | `apply.system.ts` (`L111–L145` `TOUCH_INTERACTION_VERBS`, `L287–L1085` `processApplyIntent`, `L1091–L1236` `collectRawValidVerbsForTarget`) | 40+ mirrored branches (1,293 LOC) | `M254f` |
| **Site delta kinds & minor Console helpers** | `map/site_materializer.ts` (`L277–L419, L549, L628, L731, L789`, 8 checks), `durability.system.ts` (`L173–L183, L339–L344`), `zap.system.ts` (`L66–L69, L129–L149`), `friendly_fire.ts` (`L112–L126, L663–L688`), `lifecycle.system.ts` (`L404–L415`), `field.system.ts` (`L74–L87` `parseSimpleDiceTotal`), `chunk_catchup.ts` (`L285–L323` vs `L393–L433`), `gravity.system.ts` (`L60–L66`) | Low-risk SPOC cleanups | `M254f` |

### Domain B — Tier 2 Magic, Alternate Systems, Progression, Families, Builder & UI
| Taxonomy / Cluster | Exact File(s), Line(s) & Symbol(s) | Branches / Copies | Owner |
| --- | --- | --- | --- |
| **`poolAction.kind` across magic/UI/progression (+ lateral combat)** | `progression/ledger_resource_pools.ts` (`L473, L801–L819`, 9 checks — drifted!), `ui/dnd35e_ui_hotbar.ts` (`L412–L453`, 6 checks), `cartridge/ability_handlers_tactical.ts` (`L155, L157`, 2 checks) — plus Domain C lateral callers | **75+ total branches across 10 files** | `M254b` |
| **`CAPABILITY_RULES` bypasses (`spell`/`sp`/`su`/`ex`)** | `magic/spellcasting.ts:194`, `shadow_magic.ts:256–293` (6), `spell_cast_resolver.ts:523, 607, 695` (3), `spell_cast_components.ts:367`, `alternate_magic_helpers.ts:225`, `aura_detection_resolver.ts:114`, `pact_magic.ts:257` (`'ex' -> 'sp'` bug), `builder/builder_prereq_helpers.ts:366` | 15 branches across 8 files | `M254b` |
| **Magic/Psionics/Wish delivery duplication & Rule #22** | `psionics_resolver.ts` (`L101–L123, L364–L563, L560–L873`), `alternate_magic_helpers.ts` (`L81–L93, L127–L296`), `spell_cast_helpers.ts` (`L715–L780`), `pact_magic.ts:220–277`, `shadow_magic.ts:225–299`, `truename_magic.ts:173–259`, `wish_effect_resolver.ts:165–169`, `ability_handlers_alt_magic.ts:26–59`, `ability_handlers_combat.ts:114–310`, `incarnum.ts:936–951` | 3 range copies, 6 hand-rolled `targetingMode` objects, 2 inline save helpers, `consumeSpellActionBudget` bypass, 5 Rule #22 violations, copy-pasted Zod enums in `types/system/` | `M254b` |
| **Tiered monster synthesis (`dragon` vs `elemental`)** | `archetype/race_hydrator.ts` (`L32–L41`), `families/dragon_synthesizer.ts`, `families/elemental_synthesizer.ts` | 2 branches, ~85% duplicated assembly | `M254b` |
| **Shadow mystery categories, Truename lexicon & Pact augmentations** | `magic/shadow_magic.ts` (`L64–L199`, 9 checks), `magic/truename_magic.ts` (`L82, L89`), `magic/pact_magic_dag.ts` (`L104–L137`, 8-case switch) | 19 branches across 3 files | `M254b` |
| **Item role checks, Wizard feat IDs, spell acquisition dup & M234 straggler** | `channel_spell.ts:58, 221`, `spell_subtarget.ts:64, 539`, `builder_prereq_proficiencies.ts:281, 310`, `dnd35e_ui_adapter.ts:181`, `dnd35e_ui_hotbar.ts:666`, `dnd35e_ui_projection.ts:141–143` (10 checks); `builder_feats.ts:23–33, 50–87` (9 hardcoded IDs); `ledger_features_spells.ts:258–266` vs `builder_spell_eligibility.ts:128–141`; `spell_cast_effects.ts:1211` (`affDef?.kind === 'poison'`) | 21 checks + 1 content-ID list + 1 M234 straggler | `M254b` |

### Domain C — Tier 2 Combat, Equipment, Skills, Cartridge & Classic
| Taxonomy / Cluster | Exact File(s), Line(s) & Symbol(s) | Branches / Copies | Owner |
| --- | --- | --- | --- |
| **`poolAction.kind` core monolith & combat callers** | `combat/pool_ability_resolver.ts` (3,900 LOC: `L946–L2990` 36-case switch + `L3029–L3506` 27 `if`s + `L3772` `trackId === 'monk'`), `immediate_reactions.ts` (8), `lethal_interception.ts` (1), `roll_intervention.ts` (1), `combat_acf_riders.ts` (4), `dnd35e_dag_adapter.ts` (3), `sense_resolver.ts` (1) | 36-case switch + 45 `if`s | `M254b` |
| **Immediate reaction & policy scan loops** | `combat/immediate_reactions.ts` (`L133, L737, L979, L1157, L1315, L1411, L1555`), `lethal_interception.ts` (`L546–L640`), `roll_intervention.ts` (`L361–L550`) | **8 parallel reaction loops**, 6 duplicate prompt builders | `M254c` |
| **Melee vs. Ranged duplicated exchange pipeline** | `cartridge/dnd35e_ranged_adapter.ts` (983 LOC) duplicating `dnd35e_combat_adapter.ts` / `dnd35e_melee_helpers.ts` / `combat_exchange_{pipeline,roll_phase,phases}.ts`; `maneuver_resolver.ts:234–324` | 1 full duplicated exchange pipeline + 2 Rule #22 leaks (`B9`) | `M254c` |
| **Breath Weapon vs. Special Attack Unit pipelines** | `combat/breath_weapon_resolver.ts` (`L266–L718` `executeDragonBreathWeaponMode` vs `L837–L1175` `executeLiveDnD35eSpecialAttackUnit`) | 2 parallel 340–450 LOC pipelines | `M254c` |
| **Combat Maneuver taxonomy (`CombatManeuverType`)** | `combat/maneuvers_conditions.ts` (`L47–L53, L194–L294, L401–L446`) | 20 branches in 3 functions | `M254c` |
| **Turn-budget cost vs. affordability mirrors** | `cartridge/dnd35e_turn_budget.ts` (`L195–L450` vs `L463–L655`) | 2 mirrored `IntentType` switches | `M254c` |
| **AMF suppression bypasses (`su`/`sp`)** | `breath_weapon_resolver.ts:843`, `proximity_aura_resolver.ts:264, 338`, `regeneration_helper.ts:49`, `dnd35e_dag_adapter.ts:938, 1775` | 6 inline bypasses of `provenance.ts:185` | `M254b` |
| **Floor hazard & tool-apply taxonomies** | `floor_hazard_item_utils.ts:157–189`, `floor_hazard_resolver.ts:97–99, 219–235`, `splash_weapon_resolver.ts:326–330`, `skills/dungeon_skill_verbs.ts:675–765` | 4× duplicated hazard tags + 12 tool-apply branches | `M254d` |
| **Special material switches (`SpecialMaterialType`)** | `equipment/special_materials.ts` (`L50–L126, L135–L166, L214–L253`) | 3 parallel switches (14 branches) | `M254d` |
| **Minor leaks & `classic_stats.ts` copy-paste** | `combat_exchange_phases.ts:380` (`rust_equipment`), `invariant_enforcement.ts:1071` (`ravage` — move in `M254b`), `combat_acf_riders.ts:68` (`lance`), `perception_check_resolver.ts:40–66` (Rule #22), `classic/classic_stats.ts:83–156` (4× stat loop) | Isolated low-risk cleanups | `M254b/c/f` |

### Domain D — Tier 1 AI, Social, Faction, Macro-World & Narrative
| Taxonomy / Cluster | Exact File(s), Line(s) & Symbol(s) | Branches / Copies | Owner |
| --- | --- | --- | --- |
| **Social action hardcoded content IDs** | `systems/social/social_action_executor.ts` (`L1567–L2220`, 29 `actionId ===` checks across 10 IDs + 3 `chosenSecret.category ===` checks), `systems/dialogue.system.ts` (`L282` `'gift'`, `L309` `'call_in_hook'`) | **31 content-ID checks** + Rule #22 bug (`B4`) | `M254e` |
| **Companion stances & `ControllerLink.role`** | `ai/companion_targeting.ts:218, 619–702`, `ai/follow.behavior.ts:60, 142`, `ai/hunt.behavior.ts:40`, `systems/ai.system.ts:651`, `companion_commands.system.ts:93–102, 600–607, 844, 924–1217`, `labor/settlement.system.ts:393, 672`, `lifecycle/gestation_egg.system.ts:786` | 17+ stance checks + 7 role checks across 7 files | `M254e` |
| **Mental break / inspiration drift & stateful AI bypass** | `systems/ai.system.ts` (`L615–L637, L722, L752–L762`), `psychology/thoughts.system.ts` (`L56–L114`), `psychology/preferences.system.ts` (`L73–L74`) | Registry drift + `Tantrum -> wander` live bug (`B7`) | `M254e` |
| **Quest objective taxonomy** | `quest.system.ts:263–274, 339`, `procedural-quest.system.ts:40–75, 138–140, 321–368`, `labor/settlement_hubs.ts:230–235` | 3 files re-deriving objective traits | `M254e` |
| **Gossip vs. Knowledge event metadata drift** | `gossip.system.ts:51–102` vs `knowledge.system.ts:65–106` | 2 copy-pasted event-type extractors (drifted!) | `M254e` |
| **Religion takeover Rule #22 & bond role-tag cleanup** | `religion.system.ts:1038–1046`, `ending/succession.system.ts:68–83` | 1 Rule #22 leak + hardcoded kin/spouse strings | `M254e` |

---

## 4. Generalization & Anti-Silo Decision Table

| Concern | Tier | Verdict | Rationale & Boundary |
| --- | --- | --- | --- |
| Status merge/stacking/temporal/suspension, consumable activation/budget/charges, `queueDamageInstance` | **Tier 1 Console** | **Generalize (`M254a`)** | Shared by both Classic & D&D 3.5e; fixes `B1`/`B2`/`B3`/`B8`/`B10`. Keep d20 affliction recovery rules in Tier 2. |
| Fields, fluids, crossings, material registry traits, tag-driven corpse defaults | **Tier 1 (traits) + Tier 2 (d20 checks)** | **Generalize (`M254d`)** | Passes "New Content Mod" litmus test for spells/hazards/materials across rulesets without leaking d20 formulas into Console. |
| Social action profiles, companion stances/roles, mental breaks, quest objectives, gossip/knowledge metadata | **Tier 1 Console** | **Generalize (`M254e`)** | Eliminates 31 content-ID checks, 24 stance/role checks, `B4`, and `B7`. Do not turn social actions into an arbitrary scripting VM. |
| `apply.system.ts` `VerbHandlerDescriptor` registry | **Tier 1 Console** | **Refactor (`M254f`)** | Guarantees validity/execute parity in a 1,293-line monolith while keeping `activeRuleset.resolveApplyIntent` IoC boundary intact. |
| `poolAction.kind`, `CAPABILITY_RULES`, tiered race synthesis, magic/psionics/wish delivery & `power.effectUnits` (Option B) | **Tier 2 Cartridge** | **Refactor (`M254b`)** | Pure D&D 3.5e laws — must NOT leak into Tier 1 Console. Additive `power.effectUnits` lets `M255.3` author XPH powers purely in JSON while keeping flat fields intact. |
| Immediate reaction orchestrator, `COMBAT_MANEUVER_PROFILES`, breath/special-attack engine, shared Melee/Ranged phases | **Tier 2 Cartridge** | **Refactor (`M254c`)** | Pure d20 combat/action-economy laws; directly accelerates `M255.1` (Tome of Battle) & `M256`. |
| Passive DAG Auras vs. Save-Gated Proximity Auras vs. Tile-Field Spell Auras | **Tier 2 Cartridge** | **Keep Separate (Permanent)** | Three genuinely distinct evaluation horizons (Horizon 3 DAG vs. actor-anchored status vs. tile-field entry memory). Share only footprint-distance + AMF helper in `M254c`. |

---

## 5. Explicit "Keep As-Is" Registry (Anti-Over-Abstraction Guardrails)

Do **NOT** refactor these clean, single-point discriminated-union dispatchers, finite state machines, or already-declarative engines:

- **Tier 1 Console:** `src/actions/action.registry.ts` (`IntentType`), `src/systems/effects.system.ts:74` (`EffectDefinition` union), `src/systems/trigger.system.ts` (`ConditionEvaluatorMap`), `src/systems/trigger/consequence_executor.ts` (`ConsequenceApplierMap`), `src/core/ecs/ecs_world_relocation.ts`, `src/systems/combat/friendly_fire.ts` policy switches, `src/systems/movement_displacement.ts:439`, `src/systems/effects/activation_budget.ts:28, 50`, `src/systems/lifecycle/reproduction.system.ts:552`, `src/systems/light_emitter.system.ts:51`, `src/systems/inventory/equipment_slots.ts`, `src/systems/status/status_condition_semantics.ts`, `src/systems/ai.system.ts` response curves & consideration evaluators, `src/ai/companion_targeting.ts` Gambit interpreter, `src/ai/routine.behavior.ts`, `src/systems/psychology/needs.system.ts`, `src/systems/quest.system.ts` (`QUEST_REWARD_APPLIERS`), `src/systems/crime.system.ts`, `src/systems/reputation.system.ts`, `src/systems/disguise.system.ts`, `src/systems/shop.system.ts`, `src/systems/social/{exclusivity,opinion_calculator,procedural_dialogue,deceased_soul_dialogue}.ts`, `src/systems/information_query.system.ts`, `src/systems/labor/{job_registry,pasture,workshop}.system.ts`, `src/systems/macro/*`, `src/systems/rivalry.system.ts`, `src/systems/nemesis/*`, `src/systems/scheme/*`, `src/systems/ending/end_condition.system.ts`.
- **Tier 2 Cartridge:** `src/rulesets/dnd35e/afflictions/*` (M234 reference), `combat/on_hit_rider_strategies.ts` (only hoist 1-line `rust_equipment` pre-save check), `cartridge/ability_dispatch_registry.ts`, `combat/declarative_strike_riders.ts`, `magic/spell_cast_effects.ts` & `spell_cast_units.ts` (`switch (unit.type)`), `magic/wish_effect_handlers.ts`, `magic/pending_reaction_resolver.ts`, `magic/illusion_mask_resolver.ts`, `magic/planar_transit_resolver.ts`, `magic/sla_scaling.ts`, `modifiers/` (18-type stacking + `dynamic_formulas.ts`), `spatial/` geometry/cover/sense switches, `combat/object_durability_resolver.ts`, `combat/split_move_attack.ts`, `combat/attack_roll.ts`, `skills/{specialized_skill_checks,trade_social_checks}.ts`, `companions/*`, `combat/splash_weapon_resolver.ts`, `src/rulesets/classic/` (except `classic_stats.ts:83–156`).

---

## 6. Dependency DAG & Phase 67 Multiplier Matrix

```mermaid
flowchart LR
    M254a["M254a: Tier 1 Status, Activation, Trap Rule 22 & Bugs (B1/B2/B3/B8/B10)"]
    M254b["M254b: Tier 2 PoolAction, Capabilities, Magic Rule 22, Psionics effectUnits & Races (B5/B6/B10)"]
    M254c["M254c: Tier 2 Reactions, Maneuvers, Breath/Special & Melee/Ranged Phases (B9)"]
    M254d["M254d: Tier 1/2 Fields, Fluids, Crossings, Hazards, Materials & Corpse"]
    M254e["M254e: Tier 1 Social Profiles, Stances, Mental Breaks, Quests & Gossip (B4/B7/B10)"]
    M254f["M254f: Tier 1 apply.system.ts Verb Registry & Minor SPOC Cleanups"]

    M255_1["Phase 67 M255.1: Tome of Battle Catalog"]
    M255_2["Phase 67 M255.2: Tome of Magic Catalog"]
    M255_3["Phase 67 M255.3: Incarnum & Psionics Catalog"]
    M255_4["Phase 67 M255.4: SRD & Splatbook Spells"]
    M256["Phase 67 M256: 42 Deferred Class Features"]

    M254a --> M254b
    M254a --> M254d
    M254a --> M254e
    M254a --> M254f
    M254b --> M254c
    M254d -.-> M254f

    M254b --> M255_2
    M254b --> M255_3
    M254b --> M255_4
    M254b --> M256
    M254c --> M255_1
    M254c --> M256
```

**Why `M254a–f` Numbering:** Preserves exact IDs `M255.1`–`M255.4` and `M256` referenced across all 72 entries in `docs/dnd35e/content_parity_allowlist.json` — zero allowlist churn.

---

## 7. Detailed Milestone Specifications (`M254a`–`M254f`)

Each milestone executes the full `AGENTS.md` Phase 1–4 checklist, includes an authentic live-pipeline test suite (`tests/dnd35e/m254*.test.ts`), passes a "New Content Mod" custom JSON entry test where applicable, verifies save/load round-trips, and clears all 8 stages of `./verify.sh` / `.\verify.bat`.

1. **`M254a` — Tier 1 Status Lifecycle, Consumable/Activation SPOC & Rule #22 Fixes (`B1`, `B2`, `B3`, `B8`, `B10`)**
   - `status_apply.ts`: single metadata merge helper + typed `StatusStackingMode` strategy map (fixes 8 dropped fields).
   - `status_tick.ts`: unify single-turn & bulk countdown/anchor expiry via `evaluateStatusTemporalStep`.
   - Route `wakeSleepingActor` & `applyHealAndCureConsequence` through `removeStatusEffect`; route `healing.system.ts` & `rest.system.ts` through `resolveStatusDefForEffect` + `isStatusEffectSuspended`.
   - Split `validateActivationBudget` / `commitActivationBudget`; unify 4 consumable flows & 6 charge-deduction copies onto `activateConsumableItem` + `consumeItemChargeOrRemove`; fix `processTraps` `captureProfile` ordering; extract `queueDamageInstance` (12 sites).
2. **`M254b` — Tier 2 Resource Pool Action Engine, Capability Profiles, Magic Rule #22 & Additive Psionics `effectUnits` (`B5`, `B6`, `B10`)**
   - Extract `resolvePoolActionBehaviorProfile` + `POOL_ACTION_STRATEGIES` (`{ validate, execute, commit? }` returning `{ state, success }`) across 10 files; fix `ledger_resource_pools.ts` drift & `trackId === 'monk'`.
   - Expand `CAPABILITY_RULES` → `resolveCapabilityBehaviorProfile` + `isOriginSuppressedByAntimagic` (19 bypasses, incl. `pact_magic.ts:257` `'ex' -> 'sp'` bug).
   - Enforce Rule #22 in `psionics_resolver.ts`, `pact_magic.ts`, `shadow_magic.ts`, `truename_magic.ts`, and `wish_effect_resolver.ts`; remove `actionBudget: undefined` hacks.
   - **Option B (Approved):** Add optional additive `power.effectUnits?: DnD35SpellEffectUnit[]` on `DnD35PsionicPowerDefinition` delegating to `applyResolvedSpellEffectsToTarget` so `M255.3` authors XPH powers purely in JSON while preserving existing flat fields.
   - Unify `computeScalingRangeFt`, `buildDnD35eTargetingSpec`, DAG save helper, `consumeActionCostFromBudget`, and shared Zod enums in `types/system/base_system.types.ts`.
   - Add `SHADOW_MYSTERY_CATEGORY_PROFILES`, `TRUENAME_LEXICON_DC_STRATEGIES`, `PACT_AUGMENTATION_SPECS`, generic `synthesizeRaceFromProgressionTier`, `classifyDnD35eItemRole`, tag-driven wizard bonus feat selection, deduplicated `resolveClassSpellAcquisitionMode`, and clear the 2 post-M234 affliction `kind ===` stragglers.
3. **`M254c` — Tier 2 Combat Pipelines: Reactions, Maneuvers, Breath/Special Attacks & Melee/Ranged Phases (`B9`)**
   - Shared `evaluateReactionCandidates` orchestrator across `immediate_reactions.ts`, `lethal_interception.ts`, and `roll_intervention.ts` (consuming `M254b`'s `resolvePoolActionBehaviorProfile`).
   - `COMBAT_MANEUVER_PROFILES` + outcome strategy map replacing 20 `maneuver ===` checks in `maneuvers_conditions.ts`.
   - Unified AoE/save/evasion/payload engine in `breath_weapon_resolver.ts`.
   - Shared modality-agnostic pre/post strike phases across melee and ranged adapters + fix Rule #22 budget-before-reach / card-expenditure leaks (`B9`).
   - `resolveIntentActionCostProfile` SPOC (`dnd35e_turn_budget.ts`), shared aura footprint-distance helper (keeping 3 horizon-distinct aura resolvers separate), `perception_check_resolver.ts` Rule #22 ordering, `rust_equipment` rider hook, and weapon charge-multiplier trait (replacing literal `'lance'`).
4. **`M254d` — Tier 1/2 Environmental, Hazard, Material & Corpse Profiles**
   - `resolveFieldBehaviorProfile`, `FLUID_BEHAVIOR_PROFILES` (fixing magic `=== 2`), `CROSSING_BEHAVIOR_PROFILES` (fixing hardcoded `'frozen ice sheet'`), shared `findFireFieldId`.
   - Declarative floor-hazard deployment/step traits + `TOOL_APPLY_STRATEGIES` in `dungeon_skill_verbs.ts` (removing 4× duplicated hazard tag lists).
   - Extended `material_registry.ts` traits replacing 3 parallel `switch (material)` blocks in `special_materials.ts`.
   - Tag-driven default harvest table replacing 11 `creatureType` checks in Tier 1 `corpse.system.ts`.
5. **`M254e` — Tier 1 Social Actions, Companion Stances, AI Mental Breaks, Quests & Event Propagation (`B4`, `B7`, `B10`)**
   - `resolveSocialActionBehaviorProfile(def)` + `SecretHookHandler` strategy map + `resolveSecretCategoryProfile` (eliminating 31 content-ID checks); Rule #22 fixes for gifts/hooks (`B4`) and rival-altar offerings (`religion.system.ts:1038–1046`); `succession.system.ts` driven by `BondTypeDefinition.roleTags`.
   - `resolveCompanionStanceProfile` + `resolveControllerRoleProfile` (24 scattered checks).
   - Route `ai.system.ts` mental breaks through `resolveMentalBreakKinds` + unify `preferences.system.ts` inspiration multipliers + stateful `BEHAVIOR_REGISTRY` handlers (fixing `B7`: `Tantrum -> wander`).
   - `resolveQuestObjectiveBehaviorProfile` + shared `resolveEventPropagationContext` (`gossip.system.ts` & `knowledge.system.ts`).
6. **`M254f` — Tier 1 Declarative Interaction Verb Registry (`apply.system.ts`) & Minor SPOC Cleanups**
   - Paired `VerbHandlerDescriptor` registry (`{ match, requiresReach, isValid, execute }`) replacing mirrored waterfalls in `apply.system.ts` (keeping `activeRuleset.resolveApplyIntent` IoC boundary intact).
   - `SITE_DELTA_BEHAVIOR_PROFILES` (`site_materializer.ts`), durability role/trigger lookup maps, `accumulateClassicStatModifier` (`classic_stats.ts`), `resolveItemDisplayName` (4 sites), `collectConeTiles`, `isOffensiveItemEffect`, `rollDeterministicDice` replacing `parseSimpleDiceTotal`, deduplicated life-cycle/gestation catch-up loop (`chunk_catchup.ts`), and `getEntityMovementModes` replacing `resolveGravityMovementModes` (`gravity.system.ts`).

---

## 8. Phase 66 Execution Verification Checklist

- [ ] Every live bug `B1`–`B10` has a failing-before / passing-after authentic live-pipeline regression test.
- [ ] Every new/refactored profile passes the **"New Content Mod" Litmus Test** (custom JSON entry test with zero `.ts` edits).
- [ ] All JSON save/load round-trips remain 100% backward-compatible with additive/optional fields only.
- [ ] `[5d/8] lint:parity` remains at **0 blocking findings, 0 Tier A/C drift, 72 allowlisted, 0 stale** throughout Phase 66 (allowlist pruning begins in Phase 67 `M255`/`M256`).
- [ ] SSOT maps (`docs/SSOT_*.md` via `bun scripts/map-codebase.ts`) and primitive fingerprints stay synced on every `M254*` milestone.
