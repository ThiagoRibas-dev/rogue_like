# D&D 3.5e Audit Gap Backlog

This backlog consolidates all **269** validated primitive gaps (**151 Cartridge** + **118 Console**) into **16** dependency-ordered implementation batches. It is a review workspace derived directly from `gaps-cartridge.jsonl` and `gaps-console.jsonl`, not an implementation plan.

- **Total primitive gaps:** `269` (`151` Cartridge across Batches 1–11; `118` Console across Batches 12–16)
- **Zero-citation gap review (W15):** `3` Cartridge gaps remain zero-citation by design (Tier-3 provenance and schema-hygiene checks: `cartridge:extra-content-stage-table-provenance`, `cartridge:noncanonical-reproduction-parameter-provenance`, `cartridge:unimplemented-invariant-watched-rules`), and `100` Console gaps are Console-internal architectural, schema, UI/persistence, or test-coverage gaps (`18` Console gaps have direct domain-entry citations).

## Batch 1 — Live attack, action-economy, and maneuver spine

**Tier:** Cartridge  
**Gap count:** 15  
**Gap IDs:** `cartridge:action-taxonomy-orchestrator`, `cartridge:action-point-spend-live-pipeline`, `cartridge:ranged-weapon-attack-pipeline`, `cartridge:maneuver-state-orchestration`, `cartridge:aoe-emanation-support`, `cartridge:generic-special-attack-effect-units`, `cartridge:special-attack-live-verification`, `cartridge:charge-bonus-profile-selection`, `cartridge:charge-path-single-turn-allowance`, `cartridge:spring-attack-move-attack-flow`, `cartridge:attacker-specific-cover-denial`, `cartridge:aoo-pushback-opposed-strength-displacement`, `cartridge:attack-redirection-reaction-action`, `cartridge:attack-roll-reroll-on-miss`, `cartridge:attack-take10-and-iterative-gating`

**Why this is one batch:** These gaps form the missing attack, action, reaction, and maneuver spine. Ranged attacks, non-standard actions, maneuvers, area emanations, special attacks, attack rerolls/redirection, charge variants, and action-point spending must share one action/targeting lifecycle rather than spawning parallel combat pipelines.

**Dependency order:**

1. `cartridge:action-taxonomy-orchestrator` — canonical action catalog and intent orchestration.
2. `cartridge:ranged-weapon-attack-pipeline`, `cartridge:maneuver-state-orchestration`, and `cartridge:aoe-emanation-support` — route ranged weapons, maneuvers, and AoE shapes through the unified lifecycle.
3. `cartridge:charge-bonus-profile-selection`, `cartridge:charge-path-single-turn-allowance`, `cartridge:spring-attack-move-attack-flow`, and `cartridge:attacker-specific-cover-denial` — unify movement-coupled attack and cover geometry.
4. `cartridge:action-point-spend-live-pipeline`, `cartridge:generic-special-attack-effect-units`, `cartridge:special-attack-live-verification`, `cartridge:aoo-pushback-opposed-strength-displacement`, `cartridge:attack-redirection-reaction-action`, `cartridge:attack-roll-reroll-on-miss`, and `cartridge:attack-take10-and-iterative-gating` — complete reaction/reroll riders and live verification.

**Shared reuse:** Extend `src/rulesets/dnd35e/action_economy.ts`, `src/rulesets/dnd35e/combat/attack_resolver.ts`, `src/rulesets/dnd35e/combat/charge_resolver.ts`, `src/rulesets/dnd35e/combat/maneuvers_conditions.ts`, `src/rulesets/dnd35e/magic/aoe_rest.ts`, `src/rulesets/dnd35e/action_economy_reactions.ts`, and the action-budget SPOCs listed in the gap records.

**Completion gate:** One canonical action lifecycle handles ready, delay, aid, draw/drop, mount/dismount, ranged attacks, maneuvers, charges, AoE, reactions, special attacks, and action-point spending without content-ID branches.

## Batch 2 — Combat riders, weapon penetration, movement modes, and breath/stunning economy

**Tier:** Cartridge  
**Gap count:** 16  
**Gap IDs:** `cartridge:movement-mode-speed-modifier-and-prerequisite`, `cartridge:elevation-and-fall-movement-riders`, `cartridge:natural-weapon-reach-modifier`, `cartridge:carrying-capacity-and-plane-gravity-modifiers`, `cartridge:designated-opponent-conditional-dodge-ac`, `cartridge:crit-gated-on-hit-save-rider`, `cartridge:encounter-state-on-hit-riders`, `cartridge:feat-granted-aligned-weapon-damage-riders`, `cartridge:per-weapon-extra-attack-rider`, `cartridge:sustained-weapon-damage-riders`, `cartridge:weapon-scoped-damage-reduction-penetration`, `cartridge:delayed-secondary-save-rider`, `cartridge:breath-cooldown-sign-adjustment`, `cartridge:metabreath-shape-swap`, `cartridge:stunning-fist-use-economy`, `cartridge:break-object-ability-check-action`

**Why this is one batch:** Weapon-scoped riders, conditional dodge/reach/DR penetration, movement-mode speeds, and breath/stunning use economies all extend the combat strike exchange and spatial traversal SPOCs.

**Dependency order:**

1. `cartridge:movement-mode-speed-modifier-and-prerequisite`, `cartridge:elevation-and-fall-movement-riders`, `cartridge:natural-weapon-reach-modifier`, and `cartridge:carrying-capacity-and-plane-gravity-modifiers` — declarative speed, gravity, elevation, and reach modifiers.
2. `cartridge:designated-opponent-conditional-dodge-ac`, `cartridge:crit-gated-on-hit-save-rider`, `cartridge:encounter-state-on-hit-riders`, `cartridge:feat-granted-aligned-weapon-damage-riders`, `cartridge:per-weapon-extra-attack-rider`, `cartridge:sustained-weapon-damage-riders`, `cartridge:weapon-scoped-damage-reduction-penetration`, and `cartridge:delayed-secondary-save-rider` — declarative strike and hit riders.
3. `cartridge:breath-cooldown-sign-adjustment`, `cartridge:metabreath-shape-swap`, `cartridge:stunning-fist-use-economy`, and `cartridge:break-object-ability-check-action` — remaining tactical economy and object-break hooks.

**Shared reuse:** Extend `src/rulesets/dnd35e/combat/attack_resolver.ts`, `src/rulesets/dnd35e/combat/object_durability_resolver.ts`, `src/rulesets/dnd35e/types/system/effect_system.types.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`, and `src/rulesets/dnd35e/skills.ts`.

**Completion gate:** All weapon, movement-mode, and metabreath/stunning modifiers resolve declaratively through the strike and traversal SPOCs with live tests.

## Batch 3 — Spellcasting, metamagic, components, and spatial spell geometry

**Tier:** Cartridge  
**Gap count:** 15  
**Gap IDs:** `cartridge:spell-material-focus-enforcement`, `cartridge:spell-xp-cost-and-penance-assignment`, `cartridge:concentration-maintenance-damage-pipeline`, `cartridge:casting-time-reduction-descriptor`, `cartridge:metamagic-descriptor-extensions`, `cartridge:alignment-differentiated-metamagic-damage-unit`, `cartridge:delivery-and-temporal-spell-damage-conditions`, `cartridge:descriptor-conditional-spell-resistance-modifier`, `cartridge:voluntary-sr-setaside-toggle`, `cartridge:item-caster-level-override`, `cartridge:multiplicative-range-modifiers`, `cartridge:spell-created-cover-geometry-and-total-cover-thresholds`, `cartridge:spell-specific-summon-control-budget`, `cartridge:summon-composition-live-verification`, `cartridge:planar-transit-action-surface`

**Why this is one batch:** Spell execution, metamagic scaling, SR toggles, component/XP costs, cover geometry, and planar/summon control all converge on `executeDnD35eSpellCast` and its descriptor schemas.

**Dependency order:**

1. `cartridge:spell-material-focus-enforcement`, `cartridge:spell-xp-cost-and-penance-assignment`, and `cartridge:concentration-maintenance-damage-pipeline` — resource and concentration gates.
2. `cartridge:casting-time-reduction-descriptor`, `cartridge:metamagic-descriptor-extensions`, `cartridge:alignment-differentiated-metamagic-damage-unit`, `cartridge:delivery-and-temporal-spell-damage-conditions`, `cartridge:descriptor-conditional-spell-resistance-modifier`, `cartridge:voluntary-sr-setaside-toggle`, `cartridge:item-caster-level-override`, and `cartridge:multiplicative-range-modifiers` — declarative metamagic and SR/CL descriptors.
3. `cartridge:spell-created-cover-geometry-and-total-cover-thresholds`, `cartridge:spell-specific-summon-control-budget`, `cartridge:summon-composition-live-verification`, and `cartridge:planar-transit-action-surface` — spatial cover, summon control, and planar transit.

**Shared reuse:** Extend `src/rulesets/dnd35e/magic/spell_cast_resolver.ts`, `src/rulesets/dnd35e/magic/metamagic_dispel.ts`, `src/rulesets/dnd35e/magic/aoe_rest.ts`, `src/rulesets/dnd35e/companions.ts`, and `src/rulesets/dnd35e/types/system/effect_system.types.ts`.

**Completion gate:** Components, XP, concentration, metamagic, SR toggles, spell cover, and summon control resolve through the single spell-cast pipeline with live tests.

## Batch 4 — Creature advancement, template matrices, and lifecycle provenance

**Tier:** Cartridge / Tier 3 collaboration  
**Gap count:** 6  
**Gap IDs:** `cartridge:creature-advancement-explicit-hd-matrices`, `cartridge:template-eligibility-matrix`, `cartridge:class-level-age-category-projection`, `cartridge:monster-sla-activation-pipeline`, `cartridge:extra-content-stage-table-provenance`, `cartridge:noncanonical-reproduction-parameter-provenance`

**Why this is one batch:** Explicit HD-by-HD advancement, template eligibility, age-category projection, monster SLAs, and Tier-3 lifecycle provenance govern creature synthesis and M212 lifecycle/reproduction transparency.

**Dependency order:**

1. `cartridge:creature-advancement-explicit-hd-matrices` and `cartridge:template-eligibility-matrix` — explicit HD/level matrices and declarative template eligibility.
2. `cartridge:class-level-age-category-projection` and `cartridge:monster-sla-activation-pipeline` — class-scaled age categories and monster SLA execution.
3. `cartridge:extra-content-stage-table-provenance` and `cartridge:noncanonical-reproduction-parameter-provenance` — explicit Tier-3 provenance markers distinguishing canonical PHB tables from simulation-only defaults.

**Shared reuse:** Extend `src/rulesets/dnd35e/creature_advancement.ts`, `src/rulesets/dnd35e/archetype_resolver.ts`, `src/rulesets/dnd35e/lifecycle_resolver.ts`, `src/rulesets/dnd35e/magic/spell_cast_resolver.ts`, and `public/data/rulesets/dnd35e/stage_tables.json`.

**Completion gate:** Creature advancement, templates, SLAs, and simulation-only vs. canonical life-stage/reproduction rows are authored declaratively with explicit provenance.

## Batch 5 — Actor maintenance, condition DAG projection, and declarative effects/pools

**Tier:** Cartridge / Console integration  
**Gap count:** 18  
**Gap IDs:** `cartridge:healing-rest-spoc-unification`, `cartridge:healing-subschool-healing-denial`, `cartridge:condition-modifier-dag-integration`, `cartridge:equipped-item-energy-resistance-dag-projection`, `cartridge:ability-modifier-self-heal-formula`, `cartridge:feat-to-scaling-pool-contribution`, `cartridge:repeatable-feat-pool-stacking-per-copy`, `cartridge:owned-feat-count-value-formula`, `cartridge:feat-granted-pool-action-cost-override`, `cartridge:wild-shape-use-feat-expenditure`, `cartridge:cross-feat-variable-dial-reference`, `cartridge:ally-buff-alignment-conditional-bonus-typing`, `cartridge:single-ally-activated-buff-targeting`, `cartridge:declared-luck-bonus-roll-choice`, `cartridge:luck-reroll-economy`, `cartridge:reroll-trigger-condition-scoping`, `cartridge:reserve-gated-save-or-condition-activation`, `cartridge:performance-eligibility-and-duration-modifiers`

**Why this is one batch:** Healing/rest SPOCs, condition and resistance DAG projections, pool stacking/formulas, reroll conditions, and conditional buffs share the same stat DAG and resource-pool lifecycle.

**Dependency order:**

1. `cartridge:healing-rest-spoc-unification`, `cartridge:healing-subschool-healing-denial`, `cartridge:condition-modifier-dag-integration`, `cartridge:equipped-item-energy-resistance-dag-projection`, and `cartridge:ability-modifier-self-heal-formula` — unify maintenance and DAG projection.
2. `cartridge:feat-to-scaling-pool-contribution`, `cartridge:repeatable-feat-pool-stacking-per-copy`, `cartridge:owned-feat-count-value-formula`, `cartridge:feat-granted-pool-action-cost-override`, `cartridge:wild-shape-use-feat-expenditure`, and `cartridge:cross-feat-variable-dial-reference` — generalize pool stacking and feat pool scaling.
3. `cartridge:ally-buff-alignment-conditional-bonus-typing`, `cartridge:single-ally-activated-buff-targeting`, `cartridge:declared-luck-bonus-roll-choice`, `cartridge:luck-reroll-economy`, `cartridge:reroll-trigger-condition-scoping`, `cartridge:reserve-gated-save-or-condition-activation`, and `cartridge:performance-eligibility-and-duration-modifiers` — conditional buff, reroll, and reserve triggers.

**Shared reuse:** Extend `src/rulesets/dnd35e/combat/maneuver_healing.ts`, `src/rulesets/dnd35e/combat/condition_registry.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`, `src/rulesets/dnd35e/combat/pool_ability_resolver.ts`, and `src/core/ecs/ecs_lifecycle.ts`.

**Completion gate:** Rest/healing, condition/item DAG projections, repeatable feat pools, and conditional buffs/rerolls resolve through one lifecycle with live tests.

## Batch 6 — Prerequisites, class/feat predicates, and subsystem hooks

**Tier:** Cartridge / Tier 3 collaboration  
**Gap count:** 14  
**Gap IDs:** `cartridge:manifester-level-prerequisite-node`, `cartridge:class-feature-selection-predicate-and-riders`, `cartridge:feat-authored-tactical-option-sets`, `cartridge:feat-authored-opposed-social-attack`, `cartridge:feat-granted-sense-activation-and-overlay`, `cartridge:feat-granted-class-domain-spell-list-expansion`, `cartridge:free-action-active-skill-surface`, `cartridge:ingestion-vector-conditional-saves`, `cartridge:martial-stance-and-discipline-tags`, `cartridge:taint-subsystem`, `cartridge:soulknife-mind-blade-and-essentia-investment`, `cartridge:soulmeld-reshape-activation`, `cartridge:spellthief-steal-spell`, `cartridge:ritual-and-item-construction-subsystem`

**Why this is one batch:** Missing prerequisite nodes, feat-authored tactical/sense/spell-list predicates, and specialized subsystems (Taint, Soulknife/Incarnum, Spellthief, item construction) belong together so declarative schemas stay unified.

**Dependency order:**

1. `cartridge:manifester-level-prerequisite-node` and `cartridge:class-feature-selection-predicate-and-riders` — prerequisite and class-feature predicate primitives.
2. `cartridge:feat-authored-tactical-option-sets`, `cartridge:feat-authored-opposed-social-attack`, `cartridge:feat-granted-sense-activation-and-overlay`, `cartridge:feat-granted-class-domain-spell-list-expansion`, `cartridge:free-action-active-skill-surface`, `cartridge:ingestion-vector-conditional-saves`, and `cartridge:martial-stance-and-discipline-tags` — declarative feat predicates and overlays.
3. `cartridge:taint-subsystem`, `cartridge:soulknife-mind-blade-and-essentia-investment`, `cartridge:soulmeld-reshape-activation`, `cartridge:spellthief-steal-spell`, and `cartridge:ritual-and-item-construction-subsystem` — subsystem resolvers.

**Shared reuse:** Extend `src/rulesets/dnd35e/builder/builder_validation.ts`, `src/rulesets/dnd35e/progression/ledger_modifiers.ts`, `src/rulesets/dnd35e/magic/incarnum.ts`, and `src/rulesets/dnd35e/types/system/effect_system.types.ts`.

**Completion gate:** Prerequisites, feat-authored tactical/skill/sense surfaces, and subsystem tracks resolve declaratively without TypeScript content-ID branches.

## Batch 7 — Divine, turning, religious enforcement, and language semantics

**Tier:** Cartridge  
**Gap count:** 13  
**Gap IDs:** `cartridge:divine-pool-live-turning-verification`, `cartridge:turning-undead-semantic-attribution`, `cartridge:rebuke-driven-corpse-animation-composition`, `cartridge:religious-class-cohort-alignment-gate`, `cartridge:religious-class-level-progression-gating`, `cartridge:religious-class-neutrality-alignment-clause`, `cartridge:religious-class-opposed-alignment-casting-restriction`, `cartridge:religious-class-scaling-pool-revocation`, `cartridge:religious-class-violation-suppression-scope`, `cartridge:feat-benefit-patron-favor-revocation-restoration`, `cartridge:unimplemented-invariant-watched-rules`, `cartridge:declarative-language-knowledge-metadata`, `cartridge:language-comprehension-live-verification`

**Why this is one batch:** Turning/rebuking semantics, religious class/invariant enforcement, patron favor revocation, and language knowledge share declarative alignment, invariant, and semantic-attribution boundaries.

**Dependency order:**

1. `cartridge:divine-pool-live-turning-verification`, `cartridge:turning-undead-semantic-attribution`, and `cartridge:rebuke-driven-corpse-animation-composition` — deterministic turning and rebuke composition.
2. `cartridge:religious-class-cohort-alignment-gate`, `cartridge:religious-class-level-progression-gating`, `cartridge:religious-class-neutrality-alignment-clause`, `cartridge:religious-class-opposed-alignment-casting-restriction`, `cartridge:religious-class-scaling-pool-revocation`, `cartridge:religious-class-violation-suppression-scope`, `cartridge:feat-benefit-patron-favor-revocation-restoration`, and `cartridge:unimplemented-invariant-watched-rules` — complete invariant and patron enforcement.
3. `cartridge:declarative-language-knowledge-metadata` and `cartridge:language-comprehension-live-verification` — declarative language knowledge and live tests.

**Shared reuse:** Extend `src/rulesets/dnd35e/combat/invariant_enforcement.ts`, `src/rulesets/dnd35e/religion_hooks.ts`, `src/rulesets/dnd35e/magic/spell_cast_resolver.ts`, `src/systems/religion.system.ts`, and `src/systems/language.system.ts`.

**Completion gate:** Turning, religious invariants, patron favor revocation, and language comprehension are data-driven, enforced at runtime, and live-tested.

## Batch 8 — Psionics augmentation, focus, XP, plane, permanence, and wish-like resolution

**Tier:** Cartridge / Tier 3 collaboration  
**Gap count:** 13  
**Gap IDs:** `cartridge:psionic-focus-subsystem`, `cartridge:psionic-focus-economy`, `cartridge:psionic-pla-augmentation-selection`, `cartridge:psionic-skill-registry-extension`, `cartridge:take10-manifester-level-checks`, `cartridge:inbound-pp-surcharge-on-manifesters`, `cartridge:metapsionic-fee-economy`, `cartridge:swift-pp-fueled-maneuver-recovery`, `cartridge:quintessence-substance-layer`, `cartridge:psionic-xp-cost-economy`, `cartridge:psionic-permanence-trigger-release-economy`, `cartridge:psionic-interplanar-resolution`, `cartridge:wish-like-effect-resolution`

**Why this is one batch:** Psionic manifestation is already live-verified, so the remaining psionic blockers cluster around focus economy, PLA augmentation selection, metapsionic PP fees, XP costs, permanence, interplanar behavior, and wish-like resolution.

**Dependency order:**

1. `cartridge:psionic-focus-subsystem`, `cartridge:psionic-focus-economy`, `cartridge:psionic-pla-augmentation-selection`, and `cartridge:psionic-skill-registry-extension` — focus state, augmentation choice, and psionic skills.
2. `cartridge:take10-manifester-level-checks`, `cartridge:inbound-pp-surcharge-on-manifesters`, `cartridge:metapsionic-fee-economy`, `cartridge:swift-pp-fueled-maneuver-recovery`, and `cartridge:quintessence-substance-layer` — PP fee/surcharge and psionic action hooks.
3. `cartridge:psionic-xp-cost-economy`, `cartridge:psionic-permanence-trigger-release-economy`, `cartridge:psionic-interplanar-resolution`, and `cartridge:wish-like-effect-resolution` — XP, permanence, planar, and wish-like laws.

**Shared reuse:** Extend `src/rulesets/dnd35e/magic/psionics_resolver.ts`, `src/rulesets/dnd35e/combat/pool_ability_resolver.ts`, `src/rulesets/dnd35e/skills.ts`, `src/rulesets/dnd35e/action_economy.ts`, and `src/rulesets/dnd35e/types/dnd35e.types.ts`.

**Completion gate:** Psionic focus, augmentation, fees, XP, permanence, interplanar targeting, and wish-like outcomes resolve declaratively and pass live tests.

## Batch 9 — Alternate class magic primitives

**Tier:** Cartridge / Tier 3 collaboration  
**Gap count:** 3  
**Gap IDs:** `cartridge:pact-magic-vestige-binding-resolution`, `cartridge:shadow-mystery-binding-resolution`, `cartridge:truename-utterance-recitation-resolution`

**Why this is one batch:** Binder, Shadowcaster, and Truenamer each need declarative class-magic descriptors plus a generic Cartridge resolver and resource owner rather than per-class hardcoding.

**Dependency order:**

1. `cartridge:pact-magic-vestige-binding-resolution` — vestige descriptors, binding action/check economy, sign state, and pact augmentation.
2. `cartridge:shadow-mystery-binding-resolution` — mystery/path descriptors, prerequisites, uses, and Magic Points.
3. `cartridge:truename-utterance-recitation-resolution` — utterance/truename descriptors, recitation classes, and Law of Resistance/Names checks.

**Shared reuse:** Extend `src/rulesets/dnd35e/progression/spellbook_builder.ts`, `src/rulesets/dnd35e/magic/spell_cast_resolver.ts`, `src/rulesets/dnd35e/progression/ledger_modifiers.ts`, `src/core/ecs/ecs_lifecycle.ts`, and the live spell-cast entry point.

**Completion gate:** All three alternate casting systems are declared and resolved through generic Cartridge primitives without feature-name branches.

## Batch 10 — Companions, mounts, Ride, Handle Animal, and Leadership/Command Authority

**Tier:** Cartridge / Console integration  
**Gap count:** 34  
**Gap IDs:** `cartridge:command-authority-duplicate-content-source`, `cartridge:leadership-table-tier3-declarativization`, `cartridge:ride-mount-task-content-branching`, `cartridge:companion-bond-effect-mirroring`, `cartridge:companion-pp-reserve-and-manifestation`, `cartridge:exalted-companion-effective-level-selection`, `cartridge:familiar-and-psicrystal-acquisition-content`, `cartridge:feat-level-summon-activation-and-use-pools`, `cartridge:monster-empathy-and-monstrous-companion-lifecycle`, `cartridge:mount-companion-acquisition-lifecycle`, `cartridge:leadership-cohort-binding-enforcement`, `cartridge:leadership-cohort-recruitment-lifecycle`, `cartridge:class-companion-bonus-trick-selection`, `cartridge:feat-specific-handle-animal-target-override`, `cartridge:handle-animal-class-agnostic-bonus`, `cartridge:handle-animal-trick-capacity-modifiers`, `cartridge:spell-granted-arbitrary-trick-execution`, `cartridge:wild-empathy-animal-target-taxonomy`, `cartridge:wild-empathy-canonical-outcome-and-timing`, `cartridge:mount-movement-mode-declarative-state`, `cartridge:mounted-combat-lifecycle`, `cartridge:mounted-combat-reactive-negation`, `cartridge:mounted-cover-reflex-bonus`, `cartridge:mounted-state-modifier-condition`, `cartridge:ride-canonical-task-and-acp-parity`, `cartridge:ride-mount-eligibility-predicates`, `cartridge:feat-to-linked-mount-modifier-projection`, `cartridge:companion-attack-event-coupling`, `cartridge:crew-and-vessel-command-orchestration`, `cartridge:leadership-follower-capacity-modifiers`, `cartridge:leadership-score-range-extension`, `cartridge:rally-check-and-command-range-resolver`, `cartridge:teamwork-benefit-membership-resolver`, `cartridge:tribe-and-follower-membership-predicate`

**Why this is one batch:** Companion acquisition, linked-mount/companion riders, Handle Animal/Wild Empathy, Ride maneuvers, and Leadership/Command Authority share `companions.ts`, `handle_animal_resolver.ts`, `ride_mount_resolver.ts`, `command_authority.ts`, and `leadership.constants.ts`. Consolidating them prevents duplicate Tier-3/TS command tables.

**Dependency order:**

1. `cartridge:command-authority-duplicate-content-source`, `cartridge:leadership-table-tier3-declarativization`, and `cartridge:ride-mount-task-content-branching` — eliminate duplicate TS vs. JSON content tables first.
2. `cartridge:companion-bond-effect-mirroring`, `cartridge:companion-pp-reserve-and-manifestation`, `cartridge:exalted-companion-effective-level-selection`, `cartridge:familiar-and-psicrystal-acquisition-content`, `cartridge:feat-level-summon-activation-and-use-pools`, `cartridge:monster-empathy-and-monstrous-companion-lifecycle`, `cartridge:mount-companion-acquisition-lifecycle`, `cartridge:leadership-cohort-binding-enforcement`, and `cartridge:leadership-cohort-recruitment-lifecycle` — acquisition, summoning, and cohort lifecycle.
3. `cartridge:class-companion-bonus-trick-selection`, `cartridge:feat-specific-handle-animal-target-override`, `cartridge:handle-animal-class-agnostic-bonus`, `cartridge:handle-animal-trick-capacity-modifiers`, `cartridge:spell-granted-arbitrary-trick-execution`, `cartridge:wild-empathy-animal-target-taxonomy`, and `cartridge:wild-empathy-canonical-outcome-and-timing` — Handle Animal and Wild Empathy parity.
4. `cartridge:mount-movement-mode-declarative-state`, `cartridge:mounted-combat-lifecycle`, `cartridge:mounted-combat-reactive-negation`, `cartridge:mounted-cover-reflex-bonus`, `cartridge:mounted-state-modifier-condition`, `cartridge:ride-canonical-task-and-acp-parity`, and `cartridge:ride-mount-eligibility-predicates` — Ride and mounted combat parity.
5. `cartridge:feat-to-linked-mount-modifier-projection`, `cartridge:companion-attack-event-coupling`, `cartridge:crew-and-vessel-command-orchestration`, `cartridge:leadership-follower-capacity-modifiers`, `cartridge:leadership-score-range-extension`, `cartridge:rally-check-and-command-range-resolver`, `cartridge:teamwork-benefit-membership-resolver`, and `cartridge:tribe-and-follower-membership-predicate` — cross-actor projection and group command.

**Shared reuse:** Extend `src/rulesets/dnd35e/command_authority.ts`, `src/rulesets/dnd35e/companions.ts`, `src/rulesets/dnd35e/handle_animal_resolver.ts`, `src/rulesets/dnd35e/ride_mount_resolver.ts`, `src/rulesets/dnd35e/constants/leadership.constants.ts`, and `src/systems/companion_commands.system.ts`.

**Completion gate:** Single JSON source of truth drives companions, Handle Animal, Ride, Leadership, and group command predicates with live-pipeline tests.

## Batch 11 — Settlement economy/social actions and declarative purity remediation

**Tier:** Cartridge / Tier 2 code  
**Gap count:** 4  
**Gap IDs:** `cartridge:settlement-community-size-eligibility`, `cartridge:settlement-economy-per-actor-modifiers`, `cartridge:feat-granted-social-action-with-settlement-lookup`, `cartridge:declarative-content-id-branch-removal`

**Why this is one batch:** Settlement purchase-limit/community-size predicates close the Cartridge economy gap, and `cartridge:declarative-content-id-branch-removal` lands last after concrete primitive batches so remaining Tier-2 content-ID branches can be retired cleanly.

**Dependency order:**

1. `cartridge:settlement-community-size-eligibility`, `cartridge:settlement-economy-per-actor-modifiers`, and `cartridge:feat-granted-social-action-with-settlement-lookup` — settlement size/limit predicates and temporary social attitude changes.
2. `cartridge:declarative-content-id-branch-removal` — audit and remove remaining Tier-3 content-ID branches in `src/rulesets/dnd35e/`.

**Shared reuse:** Extend `src/rulesets/dnd35e/settlement_economy_resolver.ts`, `src/rulesets/dnd35e/effect_bundle.ts`, `src/rulesets/dnd35e/modifiers/stacking_engine.ts`, and `src/rulesets/dnd35e/progression/ledger_modifiers.ts`.

**Completion gate:** Settlement size/limit modifiers resolve declaratively and no D&D 3.5e Cartridge branch infers a general capability from a Tier-3 content ID.

## Batch 12 — Console declarative configuration and schema gaps

**Tier:** Console  
**Gap count:** 20  
**Gap IDs:** `console:archive-schema-versioned-restore-validation`, `console:camp-watch-ambush-configuration`, `console:declarative-anatomy-body-plan-schema`, `console:declarative-breath-configuration`, `console:declarative-condition-predicate-registry`, `console:declarative-corpse-yield-and-decay-configuration`, `console:declarative-disguise-modifier-hooks`, `console:declarative-hunger-thresholds`, `console:declarative-language-knowledge-metadata`, `console:declarative-need-recovery-drivers`, `console:declarative-rest-blocking-conditions`, `console:declarative-schedule-activity-kinds`, `console:declarative-slot-alias-and-hand-requirement-registry`, `console:declarative-stance-and-doctrine-schema`, `console:declarative-utility-consideration-inputs`, `console:generation-stage-contract`, `console:material-driven-durability-configuration`, `console:religion-material-affinity-rule-declarativization`, `console:resource-pool-declarative-schema-and-refresh-routing`, `console:world-chunk-schema-versioning-and-migration`

**Why this is one batch:** These gaps cover missing declarative configuration, schema, or metadata that reusable Console primitives currently read from hardcoded constants, ad-hoc handlers, or page-local tables.

**Dependency order:**

1. `console:world-chunk-schema-versioning-and-migration` and `console:archive-schema-versioned-restore-validation` first, because versioned persistence and restore layouts stabilize downstream state.
2. Remaining declarative registries, body plans, schedules, thresholds, and resource-pool schemas grouped by affected Console family.

**Shared reuse:** Extend the affected Console families in `src/types/`, `src/systems/`, and `src/core/` without creating cartridge-specific or content-ID schema branches.

**Completion gate:** Each declared schema is validated by tests, resolvers read data rather than content IDs, and save compatibility is preserved.

## Batch 13 — Console extensibility, religion worship, settlement, and item-activation lifecycle

**Tier:** Console  
**Gap count:** 14  
**Gap IDs:** `console:command-authority-domain-taxonomy-extensibility`, `console:companion-gambit-vocabulary-extensibility`, `console:farming-verb-vocabulary-extensibility`, `console:husbandry-verb-vocabulary-extensibility`, `console:item-activation-use-budget-calendar`, `console:item-triggered-actor-composition-path`, `console:natural-healing-rate-and-bleed-wounds`, `console:religion-clergy-rite-eligibility`, `console:religion-consequence-action-coverage`, `console:religion-deity-tenet-source-unification`, `console:settlement-economy-policy-authorability`, `console:settlement-role-vocabulary-extensibility`, `console:terrain-surface-layer-tags`, `console:vessel-location-context-tags`

**Why this is one batch:** These 14 Console gaps turn closed vocabularies (command domains, gambits, farming/husbandry verbs, civic roles, settlement policies, surface/vessel tags) and religion/item-activation hooks into open data-driven Console contracts.

**Dependency order:**

1. Open vocabulary registries (`console:command-authority-domain-taxonomy-extensibility`, `console:companion-gambit-vocabulary-extensibility`, `console:farming-verb-vocabulary-extensibility`, `console:husbandry-verb-vocabulary-extensibility`, `console:settlement-role-vocabulary-extensibility`, `console:terrain-surface-layer-tags`, `console:vessel-location-context-tags`).
2. Item-activation, healing-rate, settlement-economy, and religion-worship completion (`console:item-activation-use-budget-calendar`, `console:item-triggered-actor-composition-path`, `console:natural-healing-rate-and-bleed-wounds`, `console:settlement-economy-policy-authorability`, `console:religion-clergy-rite-eligibility`, `console:religion-consequence-action-coverage`, `console:religion-deity-tenet-source-unification`).

**Shared reuse:** Extend `src/types/command_authority.types.ts`, `src/systems/companion_commands.system.ts`, `src/systems/farming.system.ts`, `src/systems/settlement_governance.system.ts`, `src/systems/religion.system.ts`, `src/systems/inventory.system.ts`, and `src/systems/healing.system.ts`.

**Completion gate:** All open vocabularies and lifecycle hooks resolve declaratively from campaign/ruleset data with zero hardcoded role/verb/rite IDs.

## Batch 14 — Console simulation and lifecycle gaps

**Tier:** Console  
**Gap count:** 39  
**Gap IDs:** `console:cache-invalidation-on-bulk-advance`, `console:cached-area-exposure-index`, `console:condition-flag-semantics-registry`, `console:coordinate-range-guard`, `console:cross-area-place-anchor-cache`, `console:crossing-chain-connectivity-validation`, `console:cumulative-terrain-cost-accumulator`, `console:data-driven-cadence-intervals`, `console:delayed-damage-buffer-turn-end-wiring`, `console:dying-and-stabilization-state`, `console:full-path-planning-api`, `console:incoming-social-edge-query`, `console:infinite-macro-terrain-sampling`, `console:inventory-capacity-encumbrance-parity`, `console:inventory-overflow-reporting`, `console:investigation-event-type-extension`, `console:item-effect-targeting-spoc-unification`, `console:material-palette-bidirectional-parity`, `console:movement-mode-aware-flow-fields`, `console:multi-entity-displacement-transaction`, `console:multi-tile-crossing-geometry`, `console:multi-z-acoustic-propagation`, `console:non-rectangular-footprint-geometry`, `console:open-ai-behavior-registry`, `console:open-mental-break-kind-registry`, `console:pathfinding-cost-and-smoothing`, `console:per-zone-gravity-layer`, `console:persisted-utility-decision-trace`, `console:slot-suppression-overlay-ownership-registry`, `console:spatial-index-epoch-versioning`, `console:spatial-index-target-query`, `console:spawn-density-budget-rebalancing`, `console:status-effect-expiry-history`, `console:status-secondary-stage-console-default-resolver`, `console:status-suspension-protocol-key-registry`, `console:structural-load-model`, `console:tile-mutation-invalidation-spoc`, `console:traversal-cost-weighted-region-graph`, `console:turn-window-ordering-invariants`

**Why this is one batch:** These 39 reusable Console simulation gaps span pathfinding, spatial indexing, crossings/footprints, time/cadence, status/lifecycle, inventory durability, AI dispatch, and structural/gravity simulation.

**Dependency order:**

1. Foundational indexes and geometry first: spatial indexing, tile-mutation invalidation, footprints, crossings, traversal costs, and pathfinding.
2. Lifecycle and turn/time invariants next: delayed damage, dying/stabilization, cache invalidation, status semantics, and turn windows.
3. Domain simulation consumers last: inventory overflow/encumbrance, AI dispatch, spawning, social queries, acoustic/gravity, structural load, and schedule anchoring.

**Shared reuse:** Route queries through the owning Console primitives rather than duplicating spatial, pathfinding, status, or inventory logic in cartridges or `src/systems/`.

**Completion gate:** Spatial, time, and mutation-invalidation operations each have one owning Console primitive with deterministic tests and zero content-ID branches.

## Batch 15 — Console UI/tooling and persistence gaps

**Tier:** Console  
**Gap count:** 2  
**Gap IDs:** `console:importer-translation-table-declarativization`, `console:persistence-flush-on-visibility-change`

**Why this is one batch:** Both gaps sit at the persistence/tooling boundary: declarative import translation tables and safe debounced save flushing when the page becomes hidden.

**Dependency order:**

1. `console:importer-translation-table-declarativization` — author import translation mappings declaratively while keeping `compile_megacampaign` stable.
2. `console:persistence-flush-on-visibility-change` — flush debounced saves safely on page visibility change/unload.

**Shared reuse:** Reuse the existing debounced persistence service and dataset import pipeline without forking saving or importing logic.

**Completion gate:** Imports are data-driven and page hide/close cannot drop or duplicate debounced saves.

## Batch 16 — Console live test and verification coverage

**Tier:** Console  
**Gap count:** 43  
**Gap IDs:** `console:auto-pause-evaluation-facade-tests`, `console:blank-slate-campaign-validation-test-coverage`, `console:campaign-link-auditor-test-coverage`, `console:campaign-loader-fetch-path-tests`, `console:campaign-store-test-harness`, `console:campaign-zip-import-export-test-coverage`, `console:compact-stash-widget-render-test-coverage`, `console:dataset-import-pipeline-test-coverage`, `console:debounced-persistence-unit-tests`, `console:editor-undo-redo-test-coverage`, `console:equipment-initialization-verification`, `console:file-length-hygiene-check-test-coverage`, `console:generation-stage-determinism-tests`, `console:global-trigger-engine-loop-tests`, `console:inventory-capacity-live-tests`, `console:inventory-drop-lifecycle-tests`, `console:inventory-key-dispatch-tests`, `console:item-inspect-popover-render-test-coverage`, `console:master-dossier-view-render-test-coverage`, `console:modal-stack-nesting-and-pause-restoration-tests`, `console:new-game-bootstrap-tests`, `console:overlay-footprint-projection-tests`, `console:per-subsystem-bulk-time-replay-verification`, `console:performance-and-telemetry-harness-tests`, `console:point-allocation-pool-direct-tests`, `console:pointer-dispatch-unit-tests`, `console:promoted-entity-identity-verification`, `console:reaction-orchestration-live-verification`, `console:replay-round-trip-determinism-tests`, `console:rtwp-frame-loop-and-engine-mode-switch-tests`, `console:sandbox-bootstrap-tests`, `console:scheme-phase-live-verification`, `console:session-controller-lifecycle-tests`, `console:session-dom-tests`, `console:shortcut-dispatch-unit-tests`, `console:sprite-pack-loader-fetch-tests`, `console:tactical-deck-lifecycle-direct-tests`, `console:toast-and-tooltip-service-test-coverage`, `console:trap-state-schema-and-runaway-tests`, `console:trigger-graph-live-verification`, `console:trigger-template-validation-tests`, `console:validation-path-navigator-test-coverage`, `console:world-entities-init-tests`

**Why this is one batch:** These 43 gaps track missing automated proof for existing or newly landed Console primitives across bootstrap, ECS/storage, triggers, schemes, UI primitives, and determinism/replay.

**Dependency order:**

1. Land coverage for newly modified Console primitives alongside their implementation batch.
2. Prioritize live-pipeline and replay/determinism suites over isolated render-only checks.

**Shared reuse:** Use the existing Bun test harness and deterministic Console entry points without introducing parallel test fixtures.

**Completion gate:** Every Console family cites verbatim live test titles in `AUDIT_PROGRESS.md`, and closed gaps reference real passing test titles.

## Validation rule for every batch

Before implementation starts on any batch, preserve the current catalogue lineage:

- Every affected canonical entry must point at the relevant gap IDs (where applicable).
- Every gap must retain a named existing SPOC to extend, schema/state change, save-compatibility impact, UI/editor impact, required live test, and synchronized `affectedEntryIds`.
- A gap closes only when its named tests exist and pass in the live verification suite.
