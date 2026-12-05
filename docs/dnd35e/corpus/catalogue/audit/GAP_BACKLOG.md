# D&D 3.5e Audit Gap Backlog

This backlog consolidates currently validated primitive gaps into implementation-ready batches. It is a review workspace, not an implementation plan. Batch membership is derived from the gap records in this directory and ordered by dependency, not by lore or domain label. Console gaps are now appended below; they are grouped by `suggestedBatch` in `gaps-console.jsonl`. Current gap-register counts: 28 Cartridge gaps and 103 Console gaps, for 131 total primitive gaps.

## Batch 1 — Live attack/action-economy completion

**Tier:** Cartridge  
**Gap IDs:** `cartridge:ranged-weapon-attack-pipeline`, `cartridge:action-taxonomy-orchestrator`, `cartridge:maneuver-state-orchestration`, `cartridge:aoe-emanation-support`, `cartridge:generic-special-attack-effect-units`, `cartridge:special-attack-live-verification`, `cartridge:action-point-spend-live-pipeline`

**Why this is one batch:** these gaps form the missing attack and action spine. Ranged attacks, non-standard actions, maneuvers, area emanations, and special attacks all need to consume one action/targeting lifecycle rather than each introducing a parallel combat pipeline. Action-point spending belongs in that same lifecycle because it augments the d20 roll produced by attacks, checks, saves, and maneuvers under one per-round cap.

**Dependency order:**

1. `cartridge:action-taxonomy-orchestrator` — canonical action catalog and intent orchestration.
2. `cartridge:ranged-weapon-attack-pipeline` — extend the completed action/attack lifecycle to ranged weapons.
3. `cartridge:maneuver-state-orchestration` — route grapple/bullrush/disarm/trip state through the action lifecycle.
4. `cartridge:aoe-emanation-support` — area/shape validation through the targeting lifecycle.
5. `cartridge:generic-special-attack-effect-units` — declarative special-attack effects.
6. `cartridge:action-point-spend-live-pipeline` — live spend pipeline for the action-point pool, its die ladder, and the one-per-round guard.
7. `cartridge:special-attack-live-verification` — remaining live-pipeline evidence for generic special attacks; the dragon breath SPOC already has live evidence.

**Shared reuse:** extend `resolveDnD35eMeleeAttack`, `executeCombatStrikeExchange`, `resolveAttackRoll`, `resolveCombatManeuver`, `rollActionPointBonus`, `consumeActionCostFromBudget`, and the action-budget SPOCs listed in the gap records.

**Completion gate:** one canonical action lifecycle handles ready, delay, aid, draw/drop, mount/dismount, ranged attacks, maneuvers, AoE, and special attacks, and canonical action-point spending runs through that same lifecycle; no new content-ID branch gates the pipeline.

## Batch 2 — Spellcasting and concentration completion

**Tier:** Cartridge  
**Gap IDs:** `cartridge:spell-material-focus-enforcement`, `cartridge:concentration-maintenance-damage-pipeline`, `cartridge:summon-composition-live-verification`

**Why this is one batch:** spell execution is incomplete in three connected ways: component availability, damage-driven concentration maintenance, and provenance-aware summoned-actor composition. They should land together because each exercises the live spell pipeline.

**Dependency order:**

1. `cartridge:spell-material-focus-enforcement` — declarative material/focus availability and consumption.
2. `cartridge:concentration-maintenance-damage-pipeline` — hook live damage into concentration maintenance.
3. `cartridge:summon-composition-live-verification` — live evidence for summon composition.

**Shared reuse:** extend the existing spell execution/manifestation entry points and actor trigger/lifecycle hooks rather than adding a spell-specific damage path.

**Completion gate:** component enforcement, concentration maintenance, and summoned-actor composition are exercised through live-pipeline tests.

## Batch 3 — Creature advancement and template matrices

**Tier:** Cartridge / Tier 3 collaboration  
**Gap IDs:** `cartridge:creature-advancement-explicit-hd-matrices`, `cartridge:template-eligibility-matrix`

**Why this is one batch:** explicit HD-by-HD advancement and template eligibility matrices share the same deterministic progression/template authoring surface. Both remove range bucketing and implicit template rules.

**Dependency order:**

1. `cartridge:creature-advancement-explicit-hd-matrices` — explicit HD/level matrices for creature advancement.
2. `cartridge:template-eligibility-matrix` — deterministic eligibility for overlays after matrices exist.

**Completion gate:** creature advancement and template eligibility are authored declaratively by level/HD and validated without TypeScript content branches.

## Batch 4 — Actor maintenance and condition integration

**Tier:** Cartridge / Console integration  
**Gap IDs:** `cartridge:healing-rest-spoc-unification`, `cartridge:condition-modifier-dag-integration`, `cartridge:equipped-item-energy-resistance-dag-projection`

**Why this is one batch:** healing/rest recovery, active condition modifiers, and equipped-item energy resistances are all derived actor-state maintenance. They must use the same stat/overlay and lifecycle path or rest recoveries, condition modifiers, and item resistances will diverge.

**Dependency order:**

1. `cartridge:healing-rest-spoc-unification` — one healing/rest recovery SPOC.
2. `cartridge:condition-modifier-dag-integration` — project active conditions into the stat DAG through the unified maintenance path.
3. `cartridge:equipped-item-energy-resistance-dag-projection` — project declared equipped-item energy resistances through the same DAG and mitigation path.

**Completion gate:** rest/healing state, condition-derived modifiers, and equipped-item energy resistances resolve through one lifecycle and are covered by live-pipeline evidence.

## Batch 5 — Semantic completeness and live evidence

**Tier:** Cartridge  
**Gap IDs:** `cartridge:turning-undead-semantic-attribution`, `cartridge:divine-pool-live-turning-verification`, `cartridge:declarative-language-knowledge-metadata`, `cartridge:language-comprehension-live-verification`

**Why this is one batch:** turning and language lack deterministic semantic attribution and live evidence. These are canonical semantic-primitive gaps, not separate one-off features.

**Dependency order:**

1. `cartridge:turning-undead-semantic-attribution` — deterministic turnability checks.
2. `cartridge:divine-pool-live-turning-verification` — live turning evidence against real divine pools.
3. `cartridge:declarative-language-knowledge-metadata` — canonical declarative language knowledge.
4. `cartridge:language-comprehension-live-verification` — live language comprehension evidence.

**Completion gate:** turning targets and language comprehension are derived from declarative data and verified through live entry points.

## Batch 6 — Psionic augmentation selection completion

**Tier:** Cartridge  
**Gap IDs:** `cartridge:psionic-pla-augmentation-selection`

**Why this is one batch:** psionic manifestation is already live-verified, so the remaining primitive blocker is explicit PLA augmentation selection rather than another general manifestation pipeline. It lands as one augmentation-selection gap that must also carry live evidence.

**Dependency order:**

1. `cartridge:psionic-pla-augmentation-selection` — explicit chosen augmentation values, then live manifestation and augmentation evidence for that selected path.

**Completion gate:** a chosen psionic augmentation resolves through the live power pipeline with deterministic cost/effect scaling.

## Batch 7 — Declarative purity remediation

**Tier:** Cartridge / Tier 2 code  
**Gap ID:** `cartridge:declarative-content-id-branch-removal`

**Why this is last:** it is a cleanup batch that should follow the concrete primitive work above so new behavior enters through declarative schema fields from the start.

**Completion gate:** no D&D 3.5e Cartridge branch infers a general capability from a Tier 3 content ID or bespoke sub-property.

## Batch 8 — Alternate class magic primitives

**Tier:** Cartridge / Tier 3 collaboration  
**Gap IDs:** `cartridge:pact-magic-vestige-binding-resolution`, `cartridge:shadow-mystery-binding-resolution`, `cartridge:truename-utterance-recitation-resolution`

**Why this is one batch:** Binder, Shadowcaster, and Truenamer each need the same kind of missing primitive: declarative class-magic descriptors plus a generic Cartridge resolver and resource owner. Shipping one as a special case would repeat the same parallel-pipeline defect in three places.

**Dependency order:**

1. `cartridge:pact-magic-vestige-binding-resolution` — vestige descriptors, binding action/check economy, sign state, pact augmentation, and Soul Guardian handoff.
2. `cartridge:shadow-mystery-binding-resolution` — mystery/path descriptors, prerequisites, uses, Magic Points, and Sustaining Shadow follow-up.
3. `cartridge:truename-utterance-recitation-resolution` — utterance/truename descriptors, recitation classes, and Law of Resistance/Names checks.

**Shared reuse:** extend `DnD35ClassDefinitionSchema`, `DnD35ClassFeatureDetailSchema`, `buildActorResourcePoolsComponent`, `executeDnD35eResourcePoolAbility`, and the live spell-cast entry point; no Binder/Shadowcaster/Truenamer branch.

**Completion gate:** all three alternate casting systems are declared and resolved through generic Cartridge primitives, not feature-name branches.

## Batch 9 — Psionic XP, plane, permanence, and wish-like resolution

**Tier:** Cartridge / Tier 3 collaboration  
**Gap IDs:** `cartridge:psionic-xp-cost-economy`, `cartridge:psionic-permanence-trigger-release-economy`, `cartridge:psionic-interplanar-resolution`, `cartridge:wish-like-effect-resolution`

**Why this is one batch:** the remaining psionic archetypes share four absent resolution laws rather than separate one-off features: XP costs, permanent/triggered effects, interplanar travel, and abstract wish/miracle outcomes.

**Dependency order:**

1. `cartridge:psionic-xp-cost-economy` — declarative XP prices and spend/restore path first, because several plane/permanence powers also cost XP.
2. `cartridge:psionic-permanence-trigger-release-economy` — declarative permanent, dismissal, charge-cycle, and triggered-release duration state.
3. `cartridge:psionic-interplanar-resolution` — generic plane separation, linked targets, gestation/demiplane timelines, and traveller-plane traits.
4. `cartridge:wish-like-effect-resolution` — declarative abstract outcome tables and caster-level limits.

**Shared reuse:** extend `executePsionicPower`, `resolvePsionicPowerScale`, `executeDnD35eSpellCast`, `buildActorResourcePoolsComponent`, and the generic duration/effect schemas; no power-ID branch.

**Completion gate:** psionic XP, permanence/trigger state, interplanar target behavior, and wish-like outcomes are all resolved declaratively and live-tested.

## Validation rule for every batch

Before work starts, the batch must preserve the current catalogue lineage:

- Every affected canonical entry must point at the relevant gap IDs.
- Every gap must keep a named existing SPOC to extend, schema/state change, save-compatibility impact, UI/editor impact, required live test, and affected entry list.
- A gap closes only when its named tests are present in the live verification suite, not merely because the description was edited.

## Console gap batches

### Batch 10 — Console declarative configuration and schema gaps

**Tier:** Console  
**Gap IDs:** `console:archive-schema-versioned-restore-validation`, `console:camp-watch-ambush-configuration`, `console:declarative-anatomy-body-plan-schema`, `console:declarative-breath-configuration`, `console:declarative-condition-predicate-registry`, `console:declarative-corpse-yield-and-decay-configuration`, `console:declarative-disguise-modifier-hooks`, `console:declarative-hunger-thresholds`, `console:declarative-language-knowledge-metadata`, `console:declarative-need-recovery-drivers`, `console:declarative-rest-blocking-conditions`, `console:declarative-schedule-activity-kinds`, `console:declarative-slot-alias-and-hand-requirement-registry`, `console:declarative-stance-and-doctrine-schema`, `console:declarative-utility-consideration-inputs`, `console:generation-stage-contract`, `console:material-driven-durability-configuration`, `console:resource-pool-declarative-schema-and-refresh-routing`, `console:world-chunk-schema-versioning-and-migration`

**Why this is one batch:** these gaps are all missing declarative configuration, schema, or metadata that reusable Console primitives currently read from hardcoded logic, page-local constants, or ad hoc source tables. They belong together because each one lands the same kind of change: declare the schema, keep the primitive resolver generic, and preserve Edit-vs-Play separation.

**Dependency order:**

1. `console:world-chunk-schema-versioning-and-migration` and `console:archive-schema-versioned-restore-validation` first, because versioned persistence and restore cannot safely change their layouts later.
2. The remaining declarative registries and thresholds, grouped by affected Console family.
3. The remaining config/threshold/registry gaps should be sequenced with their dependent console and domain review work once those dependent rows are finished.

**Shared reuse:** extend the affected Console families in `gaps-console.jsonl`; do not create a parallel cartridge or content-specific schema branch.

**Completion gate:** each declared schema is validated by tests, every resolver reads data rather than content IDs, and no schema change silently breaks save compatibility.

### Batch 11 — Console simulation and lifecycle gaps

**Tier:** Console  
**Gap IDs:** `console:cache-invalidation-on-bulk-advance`, `console:cached-area-exposure-index`, `console:condition-flag-semantics-registry`, `console:coordinate-range-guard`, `console:cross-area-place-anchor-cache`, `console:crossing-chain-connectivity-validation`, `console:cumulative-terrain-cost-accumulator`, `console:data-driven-cadence-intervals`, `console:delayed-damage-buffer-turn-end-wiring`, `console:dying-and-stabilization-state`, `console:full-path-planning-api`, `console:incoming-social-edge-query`, `console:infinite-macro-terrain-sampling`, `console:inventory-capacity-encumbrance-parity`, `console:inventory-overflow-reporting`, `console:investigation-event-type-extension`, `console:item-effect-targeting-spoc-unification`, `console:material-palette-bidirectional-parity`, `console:movement-mode-aware-flow-fields`, `console:multi-entity-displacement-transaction`, `console:multi-tile-crossing-geometry`, `console:multi-z-acoustic-propagation`, `console:non-rectangular-footprint-geometry`, `console:open-ai-behavior-registry`, `console:open-mental-break-kind-registry`, `console:pathfinding-cost-and-smoothing`, `console:per-zone-gravity-layer`, `console:persisted-utility-decision-trace`, `console:slot-suppression-overlay-ownership-registry`, `console:spatial-index-epoch-versioning`, `console:spatial-index-target-query`, `console:spawn-density-budget-rebalancing`, `console:status-effect-expiry-history`, `console:status-secondary-stage-console-default-resolver`, `console:status-suspension-protocol-key-registry`, `console:structural-load-model`, `console:tile-mutation-invalidation-spoc`, `console:traversal-cost-weighted-region-graph`, `console:turn-window-ordering-invariants`

**Why this is one batch:** these are reusable Console simulation gaps across pathfinding, spatial indexing, movement/crossings, time/cadence, status/lifecycle, inventory durability, AI dispatch, and entity lifecycle. They share the same risk: silently wrong state propagation and stale spatial/time indices.

**Dependency order:**

1. Foundational indexes and geometry first: spatial indexing, geometry/mutation invalidation, footprints, crossings, traversal costs, and pathfinding.
2. Lifecycle and turn/time invariants next: delayed damage, dying/stabilization, cache invalidation, status semantics, and turn windows.
3. Domain simulation consumers last: inventory, AI dispatch, spawning, social queries, acoustic/gravity, durability, and schedule anchoring.

**Shared reuse:** route queries through the affected Console primitives rather than duplicating spatial, pathfinding, status, or inventory logic in cartridge or CampaignEditor code.

**Completion gate:** spatial/time/mutation-invalidation operations have one owning Console primitive each, with deterministic tests and no content-ID branches.

### Batch 12 — Console UI/tooling and persistence gaps

**Tier:** Console  
**Gap IDs:** `console:importer-translation-table-declarativization`, `console:persistence-flush-on-visibility-change`

**Why this is one batch:** these gaps sit at the persistence/tooling boundary: import translation is authored through the editor, and debounced saving must flush safely when the page is hidden.

**Dependency order:**

1. `console:dataset-import-pipeline` already carries related primitive work; keep its import contract stable before changing translation behavior.
2. `console:importer-translation-table-declarativization` then makes the import translation data authorable.
3. `console:persistence-flush-on-visibility-change` finalizes safe persistence behavior.

**Shared reuse:** reuse the existing debounced persistence service and campaign ZIP/import pipeline; do not fork saving or importing logic.

**Completion gate:** imports are data-driven, and page hide/close cannot silently drop or duplicate the debounced save.

### Batch 13 — Console live test and verification coverage

**Tier:** Console  
**Gap IDs:** `console:auto-pause-evaluation-facade-tests`, `console:blank-slate-campaign-validation-test-coverage`, `console:campaign-link-auditor-test-coverage`, `console:campaign-loader-fetch-path-tests`, `console:campaign-store-test-harness`, `console:campaign-zip-import-export-test-coverage`, `console:compact-stash-widget-render-test-coverage`, `console:dataset-import-pipeline-test-coverage`, `console:debounced-persistence-unit-tests`, `console:editor-undo-redo-test-coverage`, `console:equipment-initialization-verification`, `console:file-length-hygiene-check-test-coverage`, `console:generation-stage-determinism-tests`, `console:global-trigger-engine-loop-tests`, `console:inventory-capacity-live-tests`, `console:inventory-drop-lifecycle-tests`, `console:inventory-key-dispatch-tests`, `console:item-inspect-popover-render-test-coverage`, `console:master-dossier-view-render-test-coverage`, `console:modal-stack-nesting-and-pause-restoration-tests`, `console:new-game-bootstrap-tests`, `console:overlay-footprint-projection-tests`, `console:per-subsystem-bulk-time-replay-verification`, `console:performance-and-telemetry-harness-tests`, `console:point-allocation-pool-direct-tests`, `console:pointer-dispatch-unit-tests`, `console:promoted-entity-identity-verification`, `console:reaction-orchestration-live-verification`, `console:replay-round-trip-determinism-tests`, `console:rtwp-frame-loop-and-engine-mode-switch-tests`, `console:sandbox-bootstrap-tests`, `console:scheme-phase-live-verification`, `console:session-controller-lifecycle-tests`, `console:session-dom-tests`, `console:shortcut-dispatch-unit-tests`, `console:sprite-pack-loader-fetch-tests`, `console:tactical-deck-lifecycle-direct-tests`, `console:toast-and-tooltip-service-test-coverage`, `console:trap-state-schema-and-runaway-tests`, `console:trigger-graph-live-verification`, `console:trigger-template-validation-tests`, `console:validation-path-navigator-test-coverage`, `console:world-entities-init-tests`

**Why this is one batch:** these gaps are missing concrete automated proof for existing or newly landed Console primitives. They are grouped because they require real live-pipeline, render, loop, replay, determinism, or round-trip tests rather than synthetic shortcut fixtures.

**Dependency order:**

1. Add coverage for newly landed Console primitives in the same change as their primitive implementation, never after publication.
2. Prefer live-pipeline tests over render-only tests when both exist.
3. Replay/determinism and seed-sweep tests must be landed before any batch is claimed complete.

**Shared reuse:** use the existing Bun test harness and the existing affected Console deterministic entry points; do not create a parallel test pipeline.

**Completion gate:** every previously partial Console family claims `testEvidence` only for titles that exist in the cited test file, and every closed primitive gap carries a real test title.
