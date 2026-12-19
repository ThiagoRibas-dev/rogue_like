# D&D 3.5e Audit Gap Backlog

This backlog tracks all **153** registered Cartridge primitive gaps across the dependency-ordered implementation batches (**Batches 1–11**), following **Milestone 219**'s closure of all **118 / 118** Tier-1 Console primitive gaps (**Batches 12–16**), **Milestone 220**'s closure of **65** Cartridge primitive gaps (**Batches 1, 2, 10**), **Milestone 221A**'s closure of **15 / 15** Cartridge gaps (**Batch 3**), **Milestone 221B**'s closure of **37 / 37** Cartridge gaps (**Batches 4, 5, 7**), and **Milestone 221C**'s closure of the final **36 / 36** Cartridge primitive gaps (**Batches 6, 8, 9, 11** + M220 residuals + `ride-canonical-task-and-acp-parity` Caveat C1).

- **Open primitive gaps:** `0` (`0` open Cartridge across Batches 1–11 — **`153 / 153` Cartridge gaps closed** across M220 [`65`], M221A [`15`], M221B [`37`], and M221C [`36`]; `0` open Console — all `118 / 118` Console gaps in Batches 12–16 closed across Milestone 219 Waves 219A + 219B)
- **Ledger reference note:** `gaps-cartridge.jsonl` retains all `153` Cartridge gap records with explicit lifecycle fields (`status: "closed"`, `closedInMilestone`, `closedInBatch`, `closureNote`, and verbatim `closureEvidence` titles) as permanent historical provenance. **Wave 222E (Task 222.5)** completed the full re-audit: `90` shipped rows promoted to `verified-implemented`, `298` unshipped rows reclassified to `composition-required` (`primitiveGapIds: []`, closed gap IDs preserved in `evidence`), and `validate-audit-catalogue.ts` now enforces open-gap citations on `*-primitive-missing` (`0` rows, `0` open gaps, `153` closed).
- **Zero-citation gap review (W15):** All `3` zero-citation Cartridge provenance/hygiene gaps (`cartridge:extra-content-stage-table-provenance`, `cartridge:noncanonical-reproduction-parameter-provenance`, `cartridge:unimplemented-invariant-watched-rules`) were closed in **Milestone 221B** (`0` open zero-citation gaps remain).

## Batch 1 — Live attack, action-economy, and maneuver spine *(Closed — Milestone 220)*

**Tier:** Cartridge  
**Status:** ✅ Closed (`15 / 15` resolved in Milestone 220; `0` open)  
**Closed Gap IDs:** `cartridge:action-taxonomy-orchestrator`, `cartridge:action-point-spend-live-pipeline`, `cartridge:ranged-weapon-attack-pipeline`, `cartridge:maneuver-state-orchestration`, `cartridge:aoe-emanation-support`, `cartridge:generic-special-attack-effect-units`, `cartridge:special-attack-live-verification`, `cartridge:charge-bonus-profile-selection`, `cartridge:charge-path-single-turn-allowance`, `cartridge:spring-attack-move-attack-flow`, `cartridge:attacker-specific-cover-denial`, `cartridge:aoo-pushback-opposed-strength-displacement`, `cartridge:attack-redirection-reaction-action`, `cartridge:attack-roll-reroll-on-miss`, `cartridge:attack-take10-and-iterative-gating`

**Verification:** Covered by `tests/dnd35e/combat/m220_combat_movement_riders.test.ts` (`1. Task 220.1 — Action Taxonomy Orchestrator, Ranged Weapon Attack Pipeline, Live Maneuvers & AoE Emanations` and `2. Task 220.2 — Action Points, Charge Profiles/Turns, Spring Attack, Cover Denial, Reactions, Rerolls & Special Attacks`).

## Batch 2 — Combat riders, weapon penetration, movement modes, and breath/stunning economy *(Closed — Milestone 220)*

**Tier:** Cartridge  
**Status:** ✅ Closed (`16 / 16` resolved in Milestone 220; `0` open)  
**Closed Gap IDs:** `cartridge:movement-mode-speed-modifier-and-prerequisite`, `cartridge:elevation-and-fall-movement-riders`, `cartridge:natural-weapon-reach-modifier`, `cartridge:carrying-capacity-and-plane-gravity-modifiers`, `cartridge:designated-opponent-conditional-dodge-ac`, `cartridge:crit-gated-on-hit-save-rider`, `cartridge:encounter-state-on-hit-riders`, `cartridge:feat-granted-aligned-weapon-damage-riders`, `cartridge:per-weapon-extra-attack-rider`, `cartridge:sustained-weapon-damage-riders`, `cartridge:weapon-scoped-damage-reduction-penetration`, `cartridge:delayed-secondary-save-rider`, `cartridge:breath-cooldown-sign-adjustment`, `cartridge:metabreath-shape-swap`, `cartridge:stunning-fist-use-economy`, `cartridge:break-object-ability-check-action`

**Verification:** Covered by `tests/dnd35e/combat/m220_combat_movement_riders.test.ts` (`3. Task 220.3 — Movement Speeds & min_movement_speed, Elevation/Fall, Natural Reach, Gravity, 7 Weapon Riders, Breath/Stunning & Break Object`).

## Batch 3 — Spellcasting, metamagic, components, and spatial spell geometry *(Closed — Milestone 221A)*

**Tier:** Cartridge  
**Status:** ✅ Closed (`15 / 15` resolved in Milestone 221A; `0` open)  
**Closed Gap IDs:** `cartridge:spell-material-focus-enforcement`, `cartridge:spell-xp-cost-and-penance-assignment`, `cartridge:concentration-maintenance-damage-pipeline`, `cartridge:casting-time-reduction-descriptor`, `cartridge:metamagic-descriptor-extensions`, `cartridge:alignment-differentiated-metamagic-damage-unit`, `cartridge:delivery-and-temporal-spell-damage-conditions`, `cartridge:descriptor-conditional-spell-resistance-modifier`, `cartridge:voluntary-sr-setaside-toggle`, `cartridge:item-caster-level-override`, `cartridge:multiplicative-range-modifiers`, `cartridge:spell-created-cover-geometry-and-total-cover-thresholds`, `cartridge:spell-specific-summon-control-budget`, `cartridge:summon-composition-live-verification`, `cartridge:planar-transit-action-surface`

**Verification:** Covered by `tests/dnd35e/magic/dnd35e_spell_integrity_concentration.test.ts` (B3.1–B3.3), `tests/dnd35e/magic/dnd35e_metamagic_sr_item_cl.test.ts` (B3.4–B3.11), and `tests/dnd35e/magic/dnd35e_spatial_cover_summons_transit.test.ts` (B3.12–B3.15).

## Batch 4 — Creature advancement, template matrices, and lifecycle provenance *(Closed — Milestone 221B)*

**Tier:** Cartridge / Tier 3 collaboration  
**Status:** ✅ Closed (`6 / 6` resolved in Milestone 221B; `0` open)  
**Closed Gap IDs:** `cartridge:creature-advancement-explicit-hd-matrices`, `cartridge:template-eligibility-matrix`, `cartridge:class-level-age-category-projection`, `cartridge:monster-sla-activation-pipeline`, `cartridge:extra-content-stage-table-provenance`, `cartridge:noncanonical-reproduction-parameter-provenance`

**Verification:** Covered by `tests/dnd35e/creatures/dnd35e_advancement_templates_sla_provenance.test.ts` (Gaps 1–6).

## Batch 5 — Actor maintenance, condition DAG projection, and declarative effects/pools *(Closed — Milestone 221B)*

**Tier:** Cartridge / Console integration  
**Status:** ✅ Closed (`18 / 18` resolved in Milestone 221B; `0` open)  
**Closed Gap IDs:** `cartridge:healing-rest-spoc-unification`, `cartridge:healing-subschool-healing-denial`, `cartridge:condition-modifier-dag-integration`, `cartridge:equipped-item-energy-resistance-dag-projection`, `cartridge:ability-modifier-self-heal-formula`, `cartridge:feat-to-scaling-pool-contribution`, `cartridge:repeatable-feat-pool-stacking-per-copy`, `cartridge:owned-feat-count-value-formula`, `cartridge:feat-granted-pool-action-cost-override`, `cartridge:wild-shape-use-feat-expenditure`, `cartridge:cross-feat-variable-dial-reference`, `cartridge:ally-buff-alignment-conditional-bonus-typing`, `cartridge:single-ally-activated-buff-targeting`, `cartridge:declared-luck-bonus-roll-choice`, `cartridge:luck-reroll-economy`, `cartridge:reroll-trigger-condition-scoping`, `cartridge:reserve-gated-save-or-condition-activation`, `cartridge:performance-eligibility-and-duration-modifiers`

**Verification:** Covered by `tests/dnd35e/combat/dnd35e_healing_condition_item_dag.test.ts` (Gaps 20–23) and `tests/dnd35e/combat/dnd35e_pools_dials_roll_intervention_bardic.test.ts` (Gaps 24–37).

## Batch 6 — Prerequisites, class/feat predicates, and subsystem hooks *(Closed — Milestone 221C)*

**Tier:** Cartridge / Tier 3 collaboration  
**Status:** ✅ Closed (`14 / 14` resolved in Milestone 221C; `0` open)  
**Closed Gap IDs:** `cartridge:manifester-level-prerequisite-node`, `cartridge:class-feature-selection-predicate-and-riders`, `cartridge:feat-authored-tactical-option-sets`, `cartridge:feat-authored-opposed-social-attack`, `cartridge:feat-granted-sense-activation-and-overlay`, `cartridge:feat-granted-class-domain-spell-list-expansion`, `cartridge:free-action-active-skill-surface`, `cartridge:ingestion-vector-conditional-saves`, `cartridge:martial-stance-and-discipline-tags`, `cartridge:taint-subsystem`, `cartridge:soulknife-mind-blade-and-essentia-investment`, `cartridge:soulmeld-reshape-activation`, `cartridge:spellthief-steal-spell`, `cartridge:ritual-and-item-construction-subsystem`

**Verification:** Covered by `tests/dnd35e/m221c_batch6_feats_senses_stances.test.ts` (Gaps 1–9) and `tests/dnd35e/m221c_batch6_subsystems.test.ts` (Gaps 10–14).

## Batch 7 — Divine, turning, religious enforcement, and language semantics *(Closed — Milestone 221B)*

**Tier:** Cartridge  
**Status:** ✅ Closed (`13 / 13` resolved in Milestone 221B; `0` open)  
**Closed Gap IDs:** `cartridge:divine-pool-live-turning-verification`, `cartridge:turning-undead-semantic-attribution`, `cartridge:rebuke-driven-corpse-animation-composition`, `cartridge:religious-class-cohort-alignment-gate`, `cartridge:religious-class-level-progression-gating`, `cartridge:religious-class-neutrality-alignment-clause`, `cartridge:religious-class-opposed-alignment-casting-restriction`, `cartridge:religious-class-scaling-pool-revocation`, `cartridge:religious-class-violation-suppression-scope`, `cartridge:feat-benefit-patron-favor-revocation-restoration`, `cartridge:unimplemented-invariant-watched-rules`, `cartridge:declarative-language-knowledge-metadata`, `cartridge:language-comprehension-live-verification`

**Verification:** Covered by `tests/dnd35e/religion/dnd35e_turning_zone_animation_languages.test.ts` (Gaps 7–9, 18–19) and `tests/dnd35e/religion/dnd35e_religious_invariants_revocation.test.ts` (Gaps 10–17).

## Batch 8 — Psionics augmentation, focus, XP, plane, permanence, and wish-like resolution *(Closed — Milestone 221C)*

**Tier:** Cartridge / Tier 3 collaboration  
**Status:** ✅ Closed (`13 / 13` resolved in Milestone 221C; `0` open)  
**Closed Gap IDs:** `cartridge:psionic-focus-subsystem`, `cartridge:psionic-focus-economy`, `cartridge:psionic-pla-augmentation-selection`, `cartridge:psionic-skill-registry-extension`, `cartridge:take10-manifester-level-checks`, `cartridge:inbound-pp-surcharge-on-manifesters`, `cartridge:metapsionic-fee-economy`, `cartridge:swift-pp-fueled-maneuver-recovery`, `cartridge:quintessence-substance-layer`, `cartridge:psionic-xp-cost-economy`, `cartridge:psionic-permanence-trigger-release-economy`, `cartridge:psionic-interplanar-resolution`, `cartridge:wish-like-effect-resolution`

**Verification:** Covered by `tests/dnd35e/m221c_batch8_psionics_and_wish.test.ts` (Gaps 15–27).

## Batch 9 — Alternate class magic primitives *(Closed — Milestone 221C)*

**Tier:** Cartridge / Tier 3 collaboration  
**Status:** ✅ Closed (`3 / 3` resolved in Milestone 221C; `0` open)  
**Closed Gap IDs:** `cartridge:pact-magic-vestige-binding-resolution`, `cartridge:shadow-mystery-binding-resolution` (*Tome of Magic* RAW: dual MAD Int cast gate / Cha Save DC, Spell `1/day` → SLA `2/day` → Su `3/day`, duplicate-mystery uses without inflating `floor(distinctPaths / 2)` bonus feats, biological *Sustaining Shadow*, zero Magic Points), `cartridge:truename-utterance-recitation-resolution`

**Verification:** Covered by `tests/dnd35e/m221c_batch9_alternate_magic.test.ts` (Gaps 28–30).

## Batch 10 — Companions, mounts, Ride, Handle Animal, and Leadership/Command Authority *(Closed — Milestone 220)*

**Tier:** Cartridge / Console integration  
**Status:** ✅ Closed (`34 / 34` resolved in Milestone 220; `0` open)  
**Closed Gap IDs:** `cartridge:command-authority-duplicate-content-source`, `cartridge:leadership-table-tier3-declarativization`, `cartridge:ride-mount-task-content-branching`, `cartridge:companion-bond-effect-mirroring`, `cartridge:companion-pp-reserve-and-manifestation`, `cartridge:exalted-companion-effective-level-selection`, `cartridge:familiar-and-psicrystal-acquisition-content`, `cartridge:feat-level-summon-activation-and-use-pools`, `cartridge:monster-empathy-and-monstrous-companion-lifecycle`, `cartridge:mount-companion-acquisition-lifecycle`, `cartridge:leadership-cohort-binding-enforcement`, `cartridge:leadership-cohort-recruitment-lifecycle`, `cartridge:class-companion-bonus-trick-selection`, `cartridge:feat-specific-handle-animal-target-override`, `cartridge:handle-animal-class-agnostic-bonus`, `cartridge:handle-animal-trick-capacity-modifiers`, `cartridge:spell-granted-arbitrary-trick-execution`, `cartridge:wild-empathy-animal-target-taxonomy`, `cartridge:wild-empathy-canonical-outcome-and-timing`, `cartridge:mount-movement-mode-declarative-state`, `cartridge:mounted-combat-lifecycle`, `cartridge:mounted-combat-reactive-negation`, `cartridge:mounted-cover-reflex-bonus`, `cartridge:mounted-state-modifier-condition`, `cartridge:ride-canonical-task-and-acp-parity`, `cartridge:ride-mount-eligibility-predicates`, `cartridge:feat-to-linked-mount-modifier-projection`, `cartridge:companion-attack-event-coupling`, `cartridge:crew-and-vessel-command-orchestration`, `cartridge:leadership-follower-capacity-modifiers`, `cartridge:leadership-score-range-extension`, `cartridge:rally-check-and-command-range-resolver`, `cartridge:teamwork-benefit-membership-resolver`, `cartridge:tribe-and-follower-membership-predicate`

**Verification:** Covered by `tests/dnd35e/combat/m220_maneuvers_companions_command.test.ts` (`2. Task 220.5 — Tier 3 Command Authority / Leadership / Familiars JSON, Companion/Familiar/Mount/Cohort Lifecycle` and `3. Task 220.6 — Handle Animal / Wild Empathy, Ride & Mounted Combat Lifecycle, Cross-Actor Mount Projection & Group Command`).

## Batch 11 — Settlement economy/social actions, M220 residuals, and declarative purity remediation *(Closed — Milestone 221C)*

**Tier:** Cartridge / Tier 2 code  
**Status:** ✅ Closed (`6 / 6` gaps + M220 Ride caveat C1 resolved in Milestone 221C; `0` open)  
**Closed Gap IDs:** `cartridge:settlement-community-size-eligibility`, `cartridge:settlement-economy-per-actor-modifiers`, `cartridge:feat-granted-social-action-with-settlement-lookup`, `cartridge:declarative-content-id-branch-removal`, `cartridge:item-granted-special-attack-execution`, `cartridge:ammunition-breakage-lifecycle` (plus `cartridge:ride-canonical-task-and-acp-parity` caveat cleared to *PHB* p. 80 footnote-1 RAW parity)

**Verification:** Covered by `tests/dnd35e/m221c_residuals_and_batch11.test.ts` (Gaps 31–36 + Caveat C1).

## Batch 12 — Console declarative configuration and schema gaps *(Closed — Milestone 219)*

**Tier:** Console  
**Status:** ✅ Closed (`20 / 20` resolved across Wave 219A + Wave 219B; `0` open)  
**Closed Gap IDs:** `console:archive-schema-versioned-restore-validation`, `console:camp-watch-ambush-configuration`, `console:declarative-anatomy-body-plan-schema`, `console:declarative-breath-configuration`, `console:declarative-condition-predicate-registry`, `console:declarative-corpse-yield-and-decay-configuration`, `console:declarative-disguise-modifier-hooks`, `console:declarative-hunger-thresholds`, `console:declarative-language-knowledge-metadata`, `console:declarative-need-recovery-drivers`, `console:declarative-rest-blocking-conditions`, `console:declarative-schedule-activity-kinds`, `console:declarative-slot-alias-and-hand-requirement-registry`, `console:declarative-stance-and-doctrine-schema`, `console:declarative-utility-consideration-inputs`, `console:generation-stage-contract`, `console:material-driven-durability-configuration`, `console:religion-material-affinity-rule-declarativization`, `console:resource-pool-declarative-schema-and-refresh-routing`, `console:world-chunk-schema-versioning-and-migration`

**Verification:** Covered by `tests/core/versioned_chunk_and_archive.test.ts`, `tests/core/m219_track_d_declarative_schemas.test.ts`, and `tests/systems/m219b_track_a_declarative_schemas.test.ts`.

## Batch 13 — Console extensibility, religion worship, settlement, and item-activation lifecycle *(Closed — Milestone 219)*

**Tier:** Console  
**Status:** ✅ Closed (`14 / 14` resolved in Wave 219A; `0` open)  
**Closed Gap IDs:** `console:command-authority-domain-taxonomy-extensibility`, `console:companion-gambit-vocabulary-extensibility`, `console:farming-verb-vocabulary-extensibility`, `console:husbandry-verb-vocabulary-extensibility`, `console:item-activation-use-budget-calendar`, `console:item-triggered-actor-composition-path`, `console:natural-healing-rate-and-bleed-wounds`, `console:religion-clergy-rite-eligibility`, `console:religion-consequence-action-coverage`, `console:religion-deity-tenet-source-unification`, `console:settlement-economy-policy-authorability`, `console:settlement-role-vocabulary-extensibility`, `console:terrain-surface-layer-tags`, `console:vessel-location-context-tags`

**Verification:** Covered by `tests/world/open_vocabularies_and_economy.test.ts`, `tests/world/terrain_surface_layers.test.ts`, `tests/world/vessel_location_context.test.ts`, `tests/systems/m219_religion_completion.test.ts`, `tests/systems/m219_item_activation_and_links.test.ts`, and `tests/systems/natural_healing_and_bleed.test.ts`.

## Batch 14 — Console simulation and lifecycle gaps *(Closed — Milestone 219)*

**Tier:** Console  
**Status:** ✅ Closed (`39 / 39` resolved across Wave 219A + Wave 219B; `0` open)  
**Closed Gap IDs:** `console:cache-invalidation-on-bulk-advance`, `console:cached-area-exposure-index`, `console:condition-flag-semantics-registry`, `console:coordinate-range-guard`, `console:cross-area-place-anchor-cache`, `console:crossing-chain-connectivity-validation`, `console:cumulative-terrain-cost-accumulator`, `console:data-driven-cadence-intervals`, `console:delayed-damage-buffer-turn-end-wiring`, `console:dying-and-stabilization-state`, `console:full-path-planning-api`, `console:incoming-social-edge-query`, `console:infinite-macro-terrain-sampling`, `console:inventory-capacity-encumbrance-parity`, `console:inventory-overflow-reporting`, `console:investigation-event-type-extension`, `console:item-effect-targeting-spoc-unification`, `console:material-palette-bidirectional-parity`, `console:movement-mode-aware-flow-fields`, `console:multi-entity-displacement-transaction`, `console:multi-tile-crossing-geometry`, `console:multi-z-acoustic-propagation`, `console:non-rectangular-footprint-geometry`, `console:open-ai-behavior-registry`, `console:open-mental-break-kind-registry`, `console:pathfinding-cost-and-smoothing`, `console:per-zone-gravity-layer`, `console:persisted-utility-decision-trace`, `console:slot-suppression-overlay-ownership-registry`, `console:spatial-index-epoch-versioning`, `console:spatial-index-target-query`, `console:spawn-density-budget-rebalancing`, `console:status-effect-expiry-history`, `console:status-secondary-stage-console-default-resolver`, `console:status-suspension-protocol-key-registry`, `console:structural-load-model`, `console:tile-mutation-invalidation-spoc`, `console:traversal-cost-weighted-region-graph`, `console:turn-window-ordering-invariants`

**Verification:** Covered by `tests/core/m219_track_d_simulation_kernels.test.ts`, `tests/map/m219b_track_b_spatial_geometry_pathfinding.test.ts`, `tests/systems/m219b_track_c_lifecycle_status_conditions.test.ts`, `tests/systems/m219b_track_d_overlays_ai_investigation.test.ts`, and `tests/world/m219b_track_e_physics_macro_persistence_importers.test.ts`.

## Batch 15 — Console UI/tooling and persistence gaps *(Closed — Milestone 219)*

**Tier:** Console  
**Status:** ✅ Closed (`2 / 2` resolved in Wave 219B; `0` open)  
**Closed Gap IDs:** `console:importer-translation-table-declarativization`, `console:persistence-flush-on-visibility-change`

**Verification:** Covered by `tests/world/m219b_track_e_physics_macro_persistence_importers.test.ts` (`9. Declarative JSON importer translation tables (NetHack & Incursion)` and `10. PersistenceService non-Game modal save scheduling & visibilitychange/pagehide immediate flush`).

## Batch 16 — Console live test and verification coverage *(Closed — Milestone 219)*

**Tier:** Console  
**Status:** ✅ Closed (`43 / 43` resolved in Wave 219A; `0` open)  
**Closed Gap IDs:** `console:auto-pause-evaluation-facade-tests`, `console:blank-slate-campaign-validation-test-coverage`, `console:campaign-link-auditor-test-coverage`, `console:campaign-loader-fetch-path-tests`, `console:campaign-store-test-harness`, `console:campaign-zip-import-export-test-coverage`, `console:compact-stash-widget-render-test-coverage`, `console:dataset-import-pipeline-test-coverage`, `console:debounced-persistence-unit-tests`, `console:editor-undo-redo-test-coverage`, `console:equipment-initialization-verification`, `console:file-length-hygiene-check-test-coverage`, `console:generation-stage-determinism-tests`, `console:global-trigger-engine-loop-tests`, `console:inventory-capacity-live-tests`, `console:inventory-drop-lifecycle-tests`, `console:inventory-key-dispatch-tests`, `console:item-inspect-popover-render-test-coverage`, `console:master-dossier-view-render-test-coverage`, `console:modal-stack-nesting-and-pause-restoration-tests`, `console:new-game-bootstrap-tests`, `console:overlay-footprint-projection-tests`, `console:per-subsystem-bulk-time-replay-verification`, `console:performance-and-telemetry-harness-tests`, `console:point-allocation-pool-direct-tests`, `console:pointer-dispatch-unit-tests`, `console:promoted-entity-identity-verification`, `console:reaction-orchestration-live-verification`, `console:replay-round-trip-determinism-tests`, `console:rtwp-frame-loop-and-engine-mode-switch-tests`, `console:sandbox-bootstrap-tests`, `console:scheme-phase-live-verification`, `console:session-controller-lifecycle-tests`, `console:session-dom-tests`, `console:shortcut-dispatch-unit-tests`, `console:sprite-pack-loader-fetch-tests`, `console:tactical-deck-lifecycle-direct-tests`, `console:toast-and-tooltip-service-test-coverage`, `console:trap-state-schema-and-runaway-tests`, `console:trigger-graph-live-verification`, `console:trigger-template-validation-tests`, `console:validation-path-navigator-test-coverage`, `console:world-entities-init-tests`

**Verification:** Covered by `tests/core/m219_track_e1_bootstrap_persistence_io.test.ts`, `tests/core/m219_track_e2_ecs_lifecycle_scheduler_replay.test.ts`, `tests/systems/m219_track_e3_triggers_schemes_reactions_worldgen.test.ts`, and `tests/ui/m219_track_e4_ui_input_session_tooling.test.tsx`.

## Validation rule for every batch

Before implementation starts on any batch, preserve the current catalogue lineage:

- Every affected canonical entry must point at the relevant gap IDs (where applicable).
- Every gap must retain a named existing SPOC to extend, schema/state change, save-compatibility impact, UI/editor impact, required live test, and synchronized `affectedEntryIds`.
- A gap closes only when its named tests exist and pass in the live verification suite.
