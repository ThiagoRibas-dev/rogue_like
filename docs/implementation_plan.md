# Phase 2 Implementation Plan — Milestone 244: Feats Parity (Part 2: M–Z)

**Date:** 2026-12-26  
**Status:** Awaiting User Approval (Gate 2)  
**Scope:** Close all **59 automated M244 parity findings** across **50 unique M–Z feats** + all **9 hidden RAW defects** + generalized **form-based spellcasting component gating** (Wild Shape, Polymorph, Baleful Polymorph, Shapechange) + declarative **Shock Trooper** (`Directed Bull Rush` & `Domino Rush`) tactical options.

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Proposed Primitive / Extension | Concrete Interface / Schema & File | Reuse Contract | Explicit Non-Goals / Boundaries | Final Verdict |
| --- | --- | --- | --- | --- |
| **Form-Based Spellcasting Component Capability (`resolveActorFormCastingCapability`)** | New pure SPOC helper in `src/rulesets/dnd35e/magic/spell_cast_components.ts` called by `spell_cast_resolver.ts` | Inspects the actor's active highest-priority form overlay (`PropertyOverlayComponent`: `wild_shape`, `polymorph`, `baleful_polymorph`, `shapechange`) or base race (`creatureType`, `anatomyBodyPlan`, `tags`, `suppressedSlots`) to return `{ canSpeakVerbal, canPerformSomatic, isWildShapeForm, blockingFormLabel }`. Honors `DND35E_RULE_KEY.AllowCastingInWildShape` / `trait:cast_in_wild_shape` strictly for Wild Shape forms, and `Silent Spell` / `Still Spell` (`metamagic.suppressVerbal` / `suppressSomatic`) universally. | Does **not** alter Silence zones, Deafness ASF, or Grapple somatic checks (those remain in `spellcasting.ts` / `spell_cast_resolver.ts`). Does **not** bypass `polymorph` / `baleful_polymorph` via *Natural Spell* (RAW: *Natural Spell* only applies while using Wild Shape). | **Adopt (Tier 2 SPOC)** |
| **Declarative Bull Rush Tactical Options (`bull_rush_vector_redirect` & `bull_rush_collision_trip`)** | Extend `DnD35TacticalOptionSchema.kind` in `src/rulesets/dnd35e/types/system/effect_system.types.ts`, evaluate in `tactical_options.ts`, consume generically in `bull_rush_resolver.ts` | Any feat, class feature, or monster ability can declare diagonal push redirection (`maxLateralStepsPerPushSquare`, `requiresCharge`) or secondary-entity collision trip (`triggersOnEntityCollision`, `suppressAoO`, `tripBothTargets`) purely in JSON. | **Zero** Shock Trooper ID checks in `bull_rush_resolver.ts`. Collision trip never recurses into another bull rush; respects immovable/trip-immune targets. | **Adopt (Tier 2 SPOC extension)** |
| **Sudden Metamagic via Extended `resourceSubstitutedMetamagic`** | Extend `DnD35ResourceSubstitutedMetamagicSchema` in `dnd35e_system.types.ts` & `planMetamagicSubstitutions` in `magic/spell_cast_helpers.ts` | Add optional `requiredPoolId?: string`, `allowedMetamagicFeatIds?: string[]`, `noCastingTimeIncrease?: boolean` and allow `costPerSlotBump` to be `>= 0` (nonnegative). Reuses the existing metamagic substitution + slot-free + pool-spend pipeline (`Divine Metamagic`, `Metamagic Song`, and all 4 `sudden_*` feats). | Does **not** create a parallel metamagic execution path or duplicate Empower/Enlarge/Maximize/Widen math. | **Adopt (Tier 2 SPOC extension)** |
| **Split-Move Attack Eligibility SPOC (`resolveSplitMoveAttackEligibility`)** | New focused module `src/rulesets/dnd35e/combat/split_move_attack.ts` (unifying `spring_attack`, `shot_on_the_run`, `ride_by_attack`, and existing `flyby_attack`) | Single source of truth for verifying split-move attack eligibility (remaining speed budget before+after attack, attack modality `melee | ranged | mounted_charge | fly`, and AoO immunity against the attacked target). | Does **not** modify Tier 1 `movement.system.ts`; grid tile stepping remains ruleset-agnostic. | **Adopt (Tier 2 SPOC)** |
| **Variable Dial Temp HP (`tempHpPerPoint`, `tempHpDurationRounds`)** | Extend `activatedAbilities[].variableDial` in `effect_system.types.ts`, `tactical_doctrine.ts`, and `combat_exchange_pipeline.ts` | Any BAB/fixed-capped dial can grant non-stacking temporary HP (`Math.max(existing, granted)`) upon executing a melee attack / full attack / qualifying martial strike (`requiredStrikeTagsAny`), expiring at the start of the actor's next turn. | Does **not** stack across iterative strikes in the same full attack; overlaps with existing temp HP per RAW. | **Adopt (Tier 2 SPOC extension)** |
| **Weapon Strike Rider Kinds (`crit_bonus_dice` & `knockback_on_hit`)** | Extend `DnD35WeaponStrikeRiderSchema` in `effect_system.types.ts`, `declarative_strike_riders.ts`, and `strike_declarative_rider_apply.ts` | `crit_bonus_dice` scales extra crit dice by `(critMultiplier - 1)` (serving *Overwhelming Critical* and any bursting/epic crit effect). `knockback_on_hit` evaluates an optional Fort save (`10 + 1/2 HD + abilityMod`), size gate (`maxTargetRelativeSizeDelta`), and self/effect tag condition before calling Tier 1 `displaceEntityAlongVector` (no AoO). | Uses Tier 1 `displaceEntityAlongVector` directly; does not trigger Dungeon Crasher wall-slam damage unless explicitly opted in. | **Adopt (Tier 2 SPOC extension)** |
| **Prerequisite Equivalence (`countsAsFeatIds`)** | Add `countsAsFeatIds?: string[]` to `DnD35FeatDefinitionSchema` & expand owned feat sets in `prerequisites.ts` (`expandOwnedFeatIdsWithEquivalents`) | Any feat declaring `countsAsFeatIds: ['dodge']` or `['power_attack']` automatically satisfies `feat` prerequisite AST nodes across character creation, level-up, prestige classes, and validator checks. | One-hop expansion from owned feats (no transitive chains unless authored); zero save-schema changes. | **Adopt (Tier 2 SPOC extension)** |
| **Declarative Skill Substitution (`skillSubstitutions`)** | Add `DnD35SkillSubstitutionSchema` on `effectBundle` / feat + consume in `skills/skill_verb_helpers.ts` & `skills/social_combat_skill_verbs.ts` | Lets any feat/feature substitute one skill's check total (`substituteSkillId`, e.g., `concentration`) for `targetSkillId` (e.g., `intimidate`) when `condition` matches (`effectTagsAny: ['skill_context:duel_of_wills', 'skill_context:demoralize']`). | Read-only evaluation at check time; never mutates stored `skillRanks`. | **Adopt (Tier 2 SPOC extension)** |
| **Multi-Class Level Matrix Stacking (`stackClassIds` / `classLevelStackingOverrides`)** | Add `DnD35ClassLevelStackingOverrideSchema` on feat/bundle & consume in `modifiers/dynamic_formulas.ts` (`evaluateLevelMatrix`) | Allows feats like *Song of the White Raven* (and future *Swift Hunter* / *Daring Outlaw* / *Ascetic Mage*) to add levels from listed `sourceClassIds` into `targetClassId` when evaluating `level_matrix` / `class_level` formulas for matching `targetStatPrefix` or `poolId`. | Keeps Horizon 1 `levelHistory` and `tracks` immutable; computed purely during Horizon 2/3 formula evaluation. | **Adopt (Tier 2 SPOC extension)** |
| **Lethal Stabilize Intercept (`poolAction.kind: 'lethal_stabilize_intercept'`)** | Extend `DnD35PoolActionDescriptorSchema` & `combat/lethal_interception.ts` | When an actor drops from `previousHp >= minPreviousHp` (default `1`) to `<= deathHpThreshold`, spends 1 use from the pool (`immediate`/`free`), clamps HP to `clampHp` (`-9`), sets `isStable = true`, and prevents death. | Only triggers when `previousHp >= minPreviousHp` (RAW *Tempting Fate* CS p. 81 does not save someone already at `<= 0` HP). | **Adopt (Tier 2 SPOC extension)** |
| **Daily-Capped Pool Action Cost Override (`fuelPoolId` / `fuelPoolTag`)** | Extend `DnD35PoolActionCostOverrideSchema` in `effect_system.types.ts`, `ledger_resource_pools.ts`, and `pool_ability_resolver.ts` | Any `poolActionCostOverride` (such as *Quicken Legacy* 3/day) can declare `fuelPoolId` so the speed upgrade is only offered while that daily pool has charges and automatically spends 1 charge on activation. | Zero bespoke per-feat counter fields on `DnD35EntityData`; reuses `ResourcePoolComponent` & daily rest refresh. | **Adopt (Tier 2 SPOC extension)** |

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Form V/S spellcasting capability | **Extend** `src/rulesets/dnd35e/magic/spell_cast_components.ts` (`resolveActorFormCastingCapability`) | `magic/spell_cast_resolver.ts` (before slot/action spend) | Prevents Wild-Shape-only silo; covers Polymorph, Baleful Polymorph, Shapechange, and base race forms in one place. |
| Bull Rush vector redirect & collision trip | **Extend** `combat/tactical_options.ts` + `combat/bull_rush_resolver.ts` | `resolveBullRushImpact` | Prevents hardcoding Shock Trooper inside `bull_rush_resolver.ts`. |
| Sudden metamagic substitution | **Extend** `magic/spell_cast_helpers.ts` (`planMetamagicSubstitutions`, `summarizeMetamagic`) | `magic/spell_cast_resolver.ts` | Reuses Divine Metamagic / Metamagic Song path with 0 slot bump + optional `noCastingTimeIncrease`. |
| Split-move attack (melee, ranged, mounted, flight) | **Create** `combat/split_move_attack.ts` (`resolveSplitMoveAttackEligibility`) | `spring_attack`, `shot_on_the_run`, `ride_by_attack`, `flyby_attack` callers | Eliminates 4 fragmented split-move / AoO-suppression checks. |
| Mounted combat feats (`mounted_archery`, `spirited_charge`, `trample`, `ride_by_attack`) | **Extend** `companions/ride_mount_tactics.ts`, `cartridge/dnd35e_ranged_adapter.ts`, `combat/charge_resolver.ts`, `combat/maneuvers_conditions.ts` | Mounted ranged attacks, mounted charge damage, mounted overrun/trample | Reuses existing `overrun_no_avoid` & `resolveChargeOutcome` rather than creating parallel combat paths. |
| Ranged tactics (`manyshot`, `rapid_reload`, `snatch_arrows`) | **Extend** `cartridge/dnd35e_ranged_adapter.ts` & `cartridge/action_budget_hydration.ts` | `resolveDnD35eRangedAttack`, crossbow reload action cost, arrow-catch reaction | Reuses M243 `deflect_arrows` reaction gating & ammo consumption. |
| Melee / movement / flight tactics (`quick_draw`, `run`, `whirlwind_attack`, `stunning_fist`, `snatch`, `wingover`) | **Extend** `cartridge/action_budget_hydration.ts`, `combat/cleave_whirlwind.ts`, `combat/pool_ability_resolver.ts`, `combat/maneuvers_conditions.ts`, `spatial/dnd35e_spatial_3d.ts`, `skills/terrain_traversal_resolver.ts` | Weapon draw cost, Run 4x/5x + running Jump `+4`, Whirlwind full-attack execution, Stunning Fist strike activation, Snatch improved grab, Wingover 180° turn | Reuses existing `resolveWhirlwindTargets`, `resolveStunningFistAttempt`, and `terrain_traversal_resolver.ts` `hasRunningStart`. |
| Crit-scaled bonus dice & knockback riders | **Extend** `combat/declarative_strike_riders.ts` + `combat/strike_declarative_rider_apply.ts` | `combat/combat_exchange_phases.ts` / `combat/strike_on_hit_damage.ts` | Reuses M243 rider pipeline; zero feat-ID branches for *Overwhelming Critical* / *Tiger Blooded*. |
| Temporary HP variable dial | **Extend** `combat/tactical_doctrine.ts` + `combat/combat_exchange_pipeline.ts` | `evaluateTacticalDoctrineModifiers` + post-melee-attack grant | Reuses Power Attack / Combat Expertise dial machinery for *Stone Power*. |
| Prerequisite equivalence | **Extend** `src/rulesets/dnd35e/prerequisites.ts` (`expandOwnedFeatIdsWithEquivalents`) | `evaluatePrerequisiteAST` + builder prerequisite contexts | Eliminates one-off feat-ID alias checks across builder & validator. |
| Skill substitution & strategic knowledge context | **Extend** `skills/skill_verb_helpers.ts`, `skills/social_combat_skill_verbs.ts`, `skills/living_world_intel_skills.ts` | Demoralize / Duel of Wills checks & tactical advantage Knowledge checks | Reuses `evaluateActorSkillCheck` SPOC for *Unnerving Calm* and *Veteran Knowledge*. |
| Ally-adjacency tag & White Raven Defense aura | **Extend** `semantic_tags.ts` (`adjacent:ally`), `cartridge/dnd35e_dag_adapter.ts` (`resolveEntitySituationalTagContext`) | DAG evaluation & `dnd35e_passive_aura_helper.ts` | Generic `adjacent:ally` tag reusable across all teamwork/phalanx/White Raven feats. |
| Melee crit & polymorph immunity parity (`oaken_resilience`) | **Extend** `combat/combat_exchange_phases.ts` (`immune:critical_hits` via `hasActorImmunity`) & `magic/spell_cast_effects.ts` (`case 'form_overlay'` hostile `immune:polymorph` check) | Melee crits & hostile polymorph spells | Ensures all 6 canonical `immune:*` tags on *Oaken Resilience* work end-to-end. |
| Lethal stabilize intercept (`tempting_fate`) | **Extend** `combat/lethal_interception.ts` (`evaluateLethalDamageInterception`) | `cartridge/dnd35e_damage_processor.ts` (pass `previousHp`) | Runs cleanly inside the existing priority chain alongside *Fortunate Fate*, *Delay Death*, and *Defensive Roll*. |
| Parity scanner & consumer index | **Extend** `scripts/audit-content-parity/ruleset_checks.ts` & `src_consumer_index.ts` | `bun scripts/audit-content-parity.ts --write` | Recognizes the 9 already-wired feat schema keys + `'transaction:'` & `'skill_context:'` dynamic tag prefixes. |

**Step 1 Ordering:** All shared schema definitions (`effect_system.types.ts`, `dnd35e_system.types.ts`, `protocol_keys.constants.ts`) and core SPOC units (`spell_cast_components.ts`, `split_move_attack.ts`, `tactical_options.ts`, `prerequisites.ts`, `declarative_strike_riders.ts`, `dynamic_formulas.ts`, `semantic_tags.ts`) are implemented **first** before feature callers and JSON data updates.

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Form V/S spellcasting & Natural Spell | `if (hasWildShape && !hasFeat('natural_spell'))` | `resolveActorFormCastingCapability` reads active form overlay `creatureType` / `anatomyBodyPlan` / `tags` + `DND35E_RULE_KEY.AllowCastingInWildShape` / `trait:cast_in_wild_shape` | **Yes** — any new race/form/wild-shape feat works via JSON. |
| Shock Trooper Directed Bull Rush & Domino Rush | `if (hasFeat('shock_trooper'))` inside `bull_rush_resolver.ts` | `tacticalOptions`: `kind: 'bull_rush_vector_redirect'` & `kind: 'bull_rush_collision_trip'` | **Yes** — any feat/monster can author lateral push or domino trip in JSON. |
| Sudden Empower / Enlarge / Maximize / Widen | Custom `sudden_*` switch in `spell_cast_resolver.ts` | Existing 1/day `resourcePool` + `resourceSubstitutedMetamagic` (`requiredPoolId`, `allowedMetamagicFeatIds`, `baseCost: 1`, `costPerSlotBump: 0`, `noCastingTimeIncrease: true`, `requiresOwnedTargetFeat: false`) | **Yes** — any Sudden Metamagic feat (e.g., Sudden Still/Silent/Quicken) is pure JSON. |
| Overwhelming Critical | `if (hasFeat('overwhelming_critical'))` in crit damage | `weaponStrikeRiders`: `kind: 'crit_bonus_dice'` (`dicePerMultiplierStep: '1d6'`) | **Yes** — any crit-scaled bonus dice feat/weapon is pure JSON. |
| Stone Power | `if (hasFeat('stone_power'))` temp HP branch | `activatedAbilities[].variableDial`: `maxCapRule: 'fixed_5'`, `attackDeltaPerPoint: -1`, `tempHpPerPoint: 2`, `tempHpDurationRounds: 1` + `countsAsFeatIds: ['power_attack']` | **Yes** — any temp-HP combat dial feat is pure JSON. |
| Tiger Blooded | `if (hasFeat('tiger_blooded'))` push branch | `weaponStrikeRiders`: `kind: 'knockback_on_hit'` (`pushDistanceFt: 5`, `saveType: 'fort'`, `dcBase: 10`, `dcHalfHd: true`, `dcAbility: 'str'`, `maxTargetRelativeSizeDelta: 0`, `attackerCondition`, `effectTagsAny`) | **Yes** — any knockback strike feat/maneuver is pure JSON. |
| Unnerving Calm | `if (hasFeat('unnerving_calm'))` in Intimidate | `skillSubstitutions: [{ targetSkillId: 'intimidate', substituteSkillId: 'concentration', condition: { effectTagsAny: ['skill_context:duel_of_wills', 'skill_context:demoralize'] } }]` + conditional `+4` modifier | **Yes** — any skill-swap feat is pure JSON. |
| White Raven Defense | Hardcoded ally-adjacent AC check | Self modifier (`selfTagsAll: ['martial_stance:discipline:white_raven', 'adjacent:ally']`, `selfTagsNone: ['condition:flat_footed']`) + `passiveAura` (`radiusFt: 5`, `includeSelf: false`, `sourceCondition` checking `martial_stance:discipline:white_raven` + `wielding:discipline_weapon:white_raven` + not flat-footed) | **Yes** — pure JSON using generic `adjacent:ally` tag. |
| Tempting Fate | `if (hasFeat('tempting_fate'))` in damage processor | `resourcePool` (`1/day`) + `poolAction: { kind: 'lethal_stabilize_intercept', clampHp: -9, minPreviousHp: 1, autoStabilize: true }` | **Yes** — any 1/day death-clamp ability is pure JSON. |
| Song of the White Raven Inspire Courage stacking | Hardcoded Bard+Crusader+Warblade sum in `bard.json` | `classLevelStackingOverrides: [{ targetClassId: 'bard', addClassIds: ['crusader', 'warblade'], targetScopeTagsAny: ['inspire_courage'] }]` consumed in `evaluateLevelMatrix` | **Yes** — serves all multiclass stacking feats via JSON. |
| Quicken Legacy 3/day cap | Hardcoded `quicken_legacy` counter | `effectBundle.resourcePool` (`poolId: 'quicken_legacy_uses'`, `maxBase: 3`, `refreshCycle: 'rest_8h'`) + `poolActionCostOverrides[].fuelPoolId: 'quicken_legacy_uses'` | **Yes** — any daily-capped action-cost accelerator is pure JSON. |
| Midnight Dodge / Stone Power prereq equivalence | Hardcoded feat alias map | `countsAsFeatIds: ['dodge']` / `['power_attack']` on `DnD35FeatDefinitionSchema` | **Yes** — zero alias sprawl in `.ts`. |

- **Zero uncached Zod `.parse()` in hot loops:** All new fields are validated at load time by existing `DnD35FeatDefinitionSchema` / `DnD35EffectBundleSchema`.
- **Canonical field & tag names:** Canonical `immune:*` (replacing `immunity:*` on `oaken_resilience`), `light:shadowy` / `light:darkness` (replacing `lighting:dim` / `lighting:darkness`), `skill_context:tactical_advantage` & `skill_context:running_jump`, `adjacent:ally`, and preserving `allow_casting_in_wild_shape` (asserted by existing test `tests/dnd35e/character_builder/feats_registry_and_mechanics.test.ts:256`).

---

## 4. Cascading Effects & Dependency Check

| Planned Change | Upstream Callers / Fixtures | Downstream Consumers / Validation | Lateral Mirrors / Docs |
| --- | --- | --- | --- |
| `protocol_keys.constants.ts` new `DND35E_RULE_KEY` entries | None broken (additive constants) | `ruleset_checks.ts`, `src_consumer_index.ts`, feat JSONs | `CONTENT_PARITY_REPORT.md` |
| `effect_system.types.ts` & `dnd35e_system.types.ts` optional/defaulted schema extensions | Zero breaking changes (all new fields optional or defaulted) | `scripts/run-validator.ts` (`dnd35e_validator.ts`), builder UI, `tactical_doctrine.ts` | `docs/SSOT_DND35E.md` (if new `.ts` file `split_move_attack.ts` added -> update `docs/ssot/ssot_dnd35e.json` & run `bun scripts/map-codebase.ts`) |
| `resolveActorFormCastingCapability` in `spell_cast_components.ts` -> `spell_cast_resolver.ts` | Spellcast callers & tests | Blocks V/S spells in non-speaking/non-handed forms (e.g., wolf/bear Wild Shape or frog Baleful Polymorph); allows spells in speaking/handed Polymorph forms (e.g., giant/humanoid/fey) or with Still/Silent Spell or *Natural Spell* (Wild Shape only) | Verify zero regressions across all 1,184 existing tests |
| `previousHp` passed to `evaluateLethalDamageInterception` in `dnd35e_damage_processor.ts` | Optional param (`previousHp?: number`) — backward compatible with all direct test callers | Enables *Tempting Fate* RAW gate (`previousHp >= 1`) | Add `lethal_stabilize_intercept` branch in `pool_ability_resolver.ts` (exhaustive switch!) |
| `combat_exchange_phases.ts` melee `immune:critical_hits` + `spell_cast_effects.ts` hostile `immune:polymorph` | Existing combat & polymorph tests | Honors status-granted `immune:*` tags (`oaken_resilience`) in both melee and spells | Verify existing polymorph self-buff tests still work (hostile/unwilling check only, or `casterId !== targetId && isHostile`) |
| `ruleset_checks.ts` (9 already-wired feat keys) + `src_consumer_index.ts` (`transaction:`, `skill_context:`) | `scripts/audit-content-parity.ts` | Regenerate `CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json` via `bun scripts/audit-content-parity.ts --write` so `tests/scripts/audit_content_parity.test.ts` stays byte-identical | Also check `tests/core/audit_catalogue_lineage.test.ts`: run `bun run format` BEFORE `bun scripts/recompute-primitive-fingerprints.ts` |
| **Downward Dependency Check (`lint:arch`)** | New `src/rulesets/dnd35e/combat/split_move_attack.ts` only imports from `types/`, `constants/`, `cartridge/dnd35e_dag_adapter.ts` or pure types (no cycles!) | Checked explicitly via `bun run lint:arch` in `./verify.sh` | Registered in `docs/ssot/ssot_dnd35e.json` |

---

## 5. Authentic Live-Pipeline Test Strategy

Create **`tests/dnd35e/m244_feats_mz_parity.test.ts`** exercising real character creation (`applyCharacterCreationToPlayer`), chronological `applyLevelUpToActor`, real equipment equipping, real Wild Shape / Polymorph overlays, real combat resolution, and real spellcasting entry points (no synthetic `DnD35EntityData` shortcut blobs):

1. **Form-Based Spellcasting Component Gate (`natural_spell` + Polymorph + Baleful Polymorph):**
   - Druid enters Wild Shape (wolf/animal form): casting a V+S spell (`cure_light_wounds` / `entangle`) fails with form restriction; casting with `natural_spell` succeeds; casting a Silent+Still spell without `natural_spell` succeeds.
   - Wizard under `polymorph` into a speaking, hand-equipped humanoid/giant form retains V+S spellcasting; under `baleful_polymorph` (non-speaking animal form), V+S spellcasting is blocked even if the caster somehow had `natural_spell` (since *Natural Spell* is Wild Shape-only), while Silent+Still still succeeds.
2. **Sudden Metamagic (`sudden_empower`, `sudden_enlarge`, `sudden_maximize`, `sudden_widen`):**
   - Real Sorcerer/Wizard casts `fireball` / `magic_missile` using `sudden_maximize` via `executeDnD35eSpellCast`: 0 spell slot level bump, no casting-time increase for spontaneous caster, pool decrements `1 -> 0`, second cast blocked until rest.
3. **Shock Trooper (`heedless_charge`, `directed_bull_rush`, `domino_rush`):**
   - Real Fighter with `power_attack`, `improved_bull_rush`, `shock_trooper`:
     - `Directed Bull Rush`: charging Bull Rush redirects push diagonally (`lateralDirection`) by 1 square per square pushed.
     - `Domino Rush`: bull rushing target A into adjacent target B triggers free trip attempts against both A and B without AoO.
4. **Mounted Feats (`mounted_archery`, `ride_by_attack`, `spirited_charge`, `trample`):**
   - Real mounted Fighter: `mounted_archery` halves mounted ranged penalties (`-4 -> -2` double move, `-8 -> -4` run); `ride_by_attack` passes `resolveSplitMoveAttackEligibility` without provoking AoO from target; `spirited_charge` applies `2x` melee charge damage (`3x` with lance); `trample` denies overrun avoidance (`overrun_no_avoid`) and grants mount hoof strike on prone target.
5. **Ranged & Mobility Feats (`manyshot`, `rapid_reload`, `shot_on_the_run`, `snatch_arrows`, `quick_draw`, `run`, `spring_attack`, `whirlwind_attack`, `stunning_fist`, `snatch`, `wingover`):**
   - `manyshot`: standard-action volley fires `2` arrows at BAB 6 (`-4`), `3` at BAB 11 (`-6`), `4` at BAB 16 (`-8`), applying precision damage once.
   - `rapid_reload`: reduces light/hand crossbow reload from move -> free, heavy crossbow from full_round -> move.
   - `snatch_arrows`: catching a deflected projectile adds it to inventory / returns thrown weapon instead of dropping it.
   - `quick_draw`: weapon draw action cost evaluates to `free` (instead of `move`).
   - `run`: run multiplier evaluates to `5x` (`4x` in heavy armor) + `+4` untyped bonus on running Jump via `terrain_traversal_resolver.ts`.
   - `spring_attack` / `shot_on_the_run`: split-move eligibility allows move-before + attack + move-after without AoO from target.
   - `whirlwind_attack`: full-attack routine strikes every hostile target in reach once at full BAB.
   - `stunning_fist`: activates unarmed stun attempt via `resolveStunningFistAttempt` / strike pipeline, applying `stunned` on failed Fort save and decrementing daily pool.
   - `snatch`: natural claw/bite hit on qualifying smaller target initiates free Improved Grab without AoO.
   - `wingover`: flying turn check allows 180° free turn (spending 10 ft movement) without maneuverability violation.
6. **ToB, Epic, Luck & Strategic Knowledge Feats:**
   - `overwhelming_critical`: confirmed crit with x2 weapon adds `+1d6`, x3 adds `+2d6`, x4 adds `+3d6`.
   - `stone_power`: dial value `3` applies `-3` attack and grants `6` temp HP for 1 round (non-stacking across iterative attacks); counts as `power_attack` for prerequisites.
   - `tiger_blooded`: Tiger Claw strike while raging/wild-shaped/shifting knocks equal-or-smaller foe back 5 ft on failed Fort save (`10 + 1/2 HD + Str`) without AoO.
   - `unnerving_calm`: substitutes Concentration for Intimidate on `skill_context:demoralize` / `skill_context:duel_of_wills` with `+4` bonus.
   - `white_raven_defense`: grants `+1` AC self while in White Raven stance adjacent to an ally (not flat-footed) and `+1` AC passive aura to adjacent allies when wielding a White Raven discipline weapon.
   - `tempting_fate`: requires a luck feat; when dropping from `>= 1` HP to `<= -10` HP, clamps to `-9` HP & stabilizes (1/day); does NOT save if already at `<= 0` HP.
   - `veteran_knowledge`: `+2` Knowledge bonus applies when `skill_context:tactical_advantage` is active; `isFighterBonusFeat === true`.
7. **Hidden RAW & Tag-Alignment Fixes:**
   - `oaken_resilience`: active status blocks melee critical hit (`immune:critical_hits`), hostile `baleful_polymorph` (`immune:polymorph`), poison (`immune:poison`), sleep, paralysis, and stun.
   - `shadow_heritage` & `shadowborn_warrior`: conditional bonuses activate under `light:shadowy` and `light:darkness`; `shadowborn_warrior.isFighterBonusFeat === true`.
   - `thri_kreen_carapace`: stacks with an equipped *Amulet of Natural Armor* (`natural_armor_enhancement`)!
   - `midnight_dodge`: satisfies `dodge` prerequisite AST node (`countsAsFeatIds: ['dodge']`).
   - `song_of_the_white_raven`: Bard 1 / Warblade 7 gets effective Inspire Courage level 8 (`+2` morale) + swift-action activation.
   - `quicken_legacy`: accelerates legacy pool action cost up to 3 times/day, then reverts to base cost until 8h rest.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Polymorph vs. Wild Shape Form Casting Capability & Still/Silent Interaction:**
   - *Risk:* Incorrectly blocking a Wizard who polymorphed into a Hill Giant or Elf, OR allowing *Natural Spell* to bypass *Baleful Polymorph* (frog/toad).
   - *Resolution:* Derive form capability from the highest-priority active form overlay (`PropertyOverlayComponent`) first, falling back to base race definition:
     - **Speech (`canSpeakVerbal`):** True for `humanoid`, `monstrous_humanoid`, `giant`, `fey`, `outsider`, `dragon`, or forms with `trait:speech` / `languages.length > 0` (excluding `animal`, `vermin`, `ooze`, `plant` unless tagged `trait:speech` or `trait:cast_in_wild_shape` during Wild Shape). Note: Wild Shape overlays (`layerId === 'wild_shape'` or tag `'wild_shape'`) default `canSpeakVerbal = false` and `canPerformSomatic = false` unless the target form is an elemental/humanoid with hands or `allow_casting_in_wild_shape` / `trait:cast_in_wild_shape` is active!
     - **Hands (`canPerformSomatic`):** False if the active form overlay suppresses hand/weapon slots (`suppressedSlots` includes `'main_hand'`/`'off_hand'`) OR has `anatomyBodyPlan` in `['quadruped', 'serpentine', 'avians', 'amorphous', 'vermin', 'fish']` without `trait:manipulative_hands` (unless bypassed by *Still Spell* or, for Wild Shape forms only, *Natural Spell*).
     - Still Spell (`metamagic.suppressSomatic`) waives `canPerformSomatic`; Silent Spell (`metamagic.suppressVerbal`) waives `canSpeakVerbal`; SLAs (`isSla === true || spell.classification === 'sp'`) bypass both V and S per SRD.
2. **Stone Power Temporary HP Non-Stacking Across Iterative Attacks:**
   - *Risk:* A level 11 Fighter making 3 iterative melee attacks with Stone Power 5 could accidentally accumulate `30` temp HP instead of `10`.
   - *Resolution:* Set `tempHp = Math.max(curDnd.tempHp ?? 0, grantedTempHp)` and record a 1-round expiry status (`stone_power_temp_hp`, `duration: 1`) so overlapping hits refresh/take max rather than summing, and temp HP cleanly clears at the start of the actor's next turn.
3. **Shock Trooper Directed Bull Rush Diagonal Bounds & Domino Rush Recursion Guard:**
   - *Risk:* Pushing diagonally could push out of map bounds or into an occupied square; Domino Rush tripping a secondary creature must never chain into an infinite maneuver loop.
   - *Resolution:* Compute the stepped trajectory square-by-square using `displaceEntityAlongVector` / direct tile walk: if a `bull_rush_vector_redirect` option is active and `lateralDirection` (`-1` left / `+1` right perpendicular to `(dx, dy)`) is provided during a charge bull rush, clamp each step's `(stepDx, stepDy)` to `[-1, 1]` along the diagonal vector `clamp(dx + perpX, -1, 1), clamp(dy + perpY, -1, 1)`. If any step encounters a blocking creature (`stopReason === 'occupied_entity'` + `blockingEntityId`), and a `bull_rush_collision_trip` option is active, execute **one** non-recursive free trip (`resolveCombatManeuver({ maneuver: 'trip', overrides: { provokesAoO: false } })`) against both the primary defender and the blocking creature (skipping targets already prone or trip-immune).
4. **`oaken_resilience` All 6 Canonical `immune:*` Tags:**
   - *Risk:* `combat_exchange_phases.ts` did not previously check `immune:critical_hits` in melee, and `spell_cast_effects.ts` `case 'form_overlay'` did not check `immune:polymorph`.
   - *Resolution:* Wire `hasActorImmunity(defenderImmunities, defenderSelfTags, 'critical_hits')` in melee critical confirmation (`combat_exchange_phases.ts` / `strike_on_hit_damage.ts`) and check `hasActorImmunity(targetImm, targetSelfTags, 'polymorph')` in `spell_cast_effects.ts` `case 'form_overlay'` whenever `unit.overlayMode === 'baleful_polymorph' || (casterId !== targetId && isHostile(state, casterId, targetId))`. Confirm `affliction_immunity.ts` already handles `IMMUNE_TAG_PREFIX = 'immune:'` (verified at line 13!).
5. **`quicken_legacy` 3/Day Cap Without Breaking Uncapped Cost Overrides:**
   - *Risk:* Existing `poolActionCostOverrides` like *Quicken Turning* (`maxUsesPerRound: 1`, unlimited/day) and *Song of the White Raven* (unlimited/day) must not require a fuel pool.
   - *Resolution:* Add optional `fuelPoolId?: string` and `fuelPoolCost?: number` (default `1`) to `DnD35PoolActionCostOverrideSchema`. In `resolveEffectivePoolActionCost`, only check pool balance when `ov.fuelPoolId !== undefined`, return `appliedOverrideFuelPoolId` & `appliedOverrideFuelPoolCost`, and spend it in `pool_ability_resolver.ts` right where `appliedOverrideId` is committed.
6. **`sudden_*` Spontaneous Casting Time Preservation:**
   - *Risk:* In `spell_cast_helpers.ts`, applying any metamagic feat to a spontaneous caster (`Sorcerer`/`Bard`) normally increases casting time from `standard` -> `full_round` (PHB p. 88). RAW Sudden Metamagic (CArc p. 83) explicitly states it does **not** increase casting time!
   - *Resolution:* Return `noCastingTimeIncreaseMetamagicIds: ReadonlySet<string>` from `planMetamagicSubstitutions` when `subRule.noCastingTimeIncrease === true`, and only bump spontaneous casting time if at least one applied metamagic feat is NOT in `noCastingTimeIncreaseMetamagicIds`.

---

## 7. Detailed Implementation Steps & Concrete Snippets

### Step 1: Canonical Constants & Zod Schema Extensions (Tier 2 Foundation)
1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`** — Add missing canonical `DND35E_RULE_KEY` entries (matching existing feat JSON ruleKeys so zero existing tests break):
   - `AllowCastingInWildShape: 'allow_casting_in_wild_shape'`
   - `MountedArcheryHalvePenalty: 'mounted_archery_halve_penalty'`
   - `RideByAttackCharge: 'ride_by_attack_charge'`
   - `SpiritedChargeMultiplier: 'spirited_charge_multiplier'`
   - `MountedTrampleOverrun: 'mounted_trample_overrun'`
   - `ManyshotStandardVolley: 'manyshot_standard_volley'`
   - `RapidReloadCrossbow: 'rapid_reload_crossbow'`
   - `ShotOnTheRunSplitMove: 'shot_on_the_run_split_move'`
   - `SnatchDeflectedArrow: 'snatch_deflected_arrow'`
   - `DrawWeaponFreeAction: 'draw_weapon_free_action'`
   - `RunSpeedMultiplier: 'run_speed_multiplier'`
   - `SpringAttackSplitMove: 'spring_attack_split_move'`
   - `WhirlwindFullAttack: 'whirlwind_full_attack'`
   - `StunningFistAttack: 'stunning_fist_attack'`
   - `SnatchImprovedGrab: 'snatch_improved_grab'`
   - `FlyWingoverTurn: 'fly_wingover_turn'`
   - Add `DND35E_IMMUNITY_KEY.Polymorph = 'polymorph'` and `DND35E_IMMUNITY_KEY.CriticalHits = 'critical_hits'`.
2. **`src/rulesets/dnd35e/types/system/effect_system.types.ts`**:
   - Extend `activatedAbilities[].variableDial`:
     ```ts
     tempHpPerPoint: z.number().nonnegative().optional(),
     tempHpDurationRounds: z.number().int().positive().optional(),
     tempHpStatusId: z.string().optional(),
     requiredStrikeTagsAny: z.array(z.string()).optional()
     ```
   - Extend `DnD35PoolActionDescriptorSchema` with `lethal_stabilize_intercept`:
     ```ts
     z.object({
       kind: z.literal('lethal_stabilize_intercept'),
       clampHp: z.number().int().default(-9),
       minPreviousHp: z.number().int().default(1),
       autoStabilize: z.boolean().default(true),
       actionCost: z.enum(['none', 'free', 'immediate']).default('immediate')
     })
     ```
   - Extend `DnD35WeaponStrikeRiderSchema` with `crit_bonus_dice` and `knockback_on_hit`:
     ```ts
     z.object({
       kind: z.literal('crit_bonus_dice'),
       id: z.string(),
       dicePerMultiplierStep: z.string().default('1d6'),
       weaponCondition: DnD35ModifierTagConditionSchema.optional()
     }),
     z.object({
       kind: z.literal('knockback_on_hit'),
       id: z.string(),
       pushDistanceFt: z.number().int().positive().default(5),
       provokesAoO: z.boolean().default(false),
       saveType: z.enum(['fort', 'ref', 'will']).default('fort'),
       dcBase: z.number().int().default(10),
       dcHalfHd: z.boolean().default(true),
       dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
       maxTargetRelativeSizeDelta: z.number().int().optional(),
       attackerCondition: DnD35ModifierTagConditionSchema.optional(),
       effectTagsAny: z.array(z.string()).default([])
     })
     ```
   - Extend `DnD35TacticalOptionSchema`:
     ```ts
     kind: z.enum([
       'dial_penalty_redirect',
       'setup_charge_payoff',
       'bab_substitution',
       'spell_rehearsal',
       'bull_rush_vector_redirect',
       'bull_rush_collision_trip'
     ]),
     requiresCharge: z.boolean().optional(),
     maxLateralSquaresPerPushSquare: z.number().int().positive().optional(),
     suppressTripAoO: z.boolean().optional(),
     tripBothTargets: z.boolean().optional()
     ```
   - Extend `DnD35PoolActionCostOverrideSchema`:
     ```ts
     fuelPoolId: z.string().optional(),
     fuelPoolCost: z.number().int().positive().optional()
     ```
   - Add `DnD35SkillSubstitutionSchema` & `DnD35ClassLevelStackingOverrideSchema` and attach optional arrays (`skillSubstitutions`, `classLevelStackingOverrides`) to `DnD35EffectBundleSchema` and `DnD35FeatDefinitionSchema`.
3. **`src/rulesets/dnd35e/types/dnd35e_system.types.ts`**:
   - Extend `DnD35ResourceSubstitutedMetamagicSchema`:
     ```ts
     requiredPoolTag: z.string().optional(),
     requiredPoolId: z.string().optional(),
     baseCost: z.number().int().nonnegative().default(1),
     costPerSlotBump: z.number().int().nonnegative().default(1),
     allowedMetamagicFeatIds: z.array(z.string()).optional(),
     noCastingTimeIncrease: z.boolean().default(false),
     ```
   - Add `countsAsFeatIds: z.array(z.string()).default([])`, `skillSubstitutions`, and `classLevelStackingOverrides` to `DnD35FeatDefinitionSchema`.

### Step 2: Generalized Form-Based Spellcasting Component Gate & Sudden Metamagic
1. **`src/rulesets/dnd35e/magic/spell_cast_components.ts`**:
   - Export `resolveActorFormCastingCapability(state, casterId, casterDag, sysContent)` inspecting active form overlays (`PropertyOverlayComponent`: highest priority layer with `layerId === 'wild_shape'` or tags `'wild_shape'`/`'polymorphed'`/`'baleful_polymorphed'`/`'shapechanged'`) and base race definition.
   - Determine `{ canSpeakVerbal, canPerformSomatic, isWildShapeForm, blockingFormLabel }`.
   - In `magic/spell_cast_resolver.ts`, before expending slots/actions (when `!isSla && spell.classification !== 'sp'`):
     - Check effective verbal requirement (`spell.components.verbal && !metaFlags.suppressVerbal`) and somatic requirement (`spell.components.somatic && !metaFlags.suppressSomatic`).
     - If `isWildShapeForm` and caster has `allow_casting_in_wild_shape` ruleOverride or `trait:cast_in_wild_shape` tag, bypass Wild Shape V/S restrictions.
     - Otherwise, if a required V or S component is blocked by current form, abort cleanly with descriptive feedback (`reportActorActionBlocked`).
2. **`src/rulesets/dnd35e/magic/spell_cast_helpers.ts`**:
   - Extend `planMetamagicSubstitutions`:
     - Support `subRule.allowedMetamagicFeatIds` validation.
     - Support `subRule.requiredPoolId` (matching directly in `poolComp.pools`) in addition to `subRule.requiredPoolTag`.
     - Track `noCastingTimeIncreaseFeatIds: ReadonlySet<string>` when `subRule.noCastingTimeIncrease === true`.
   - Update spontaneous casting-time escalation check in `spell_cast_resolver.ts` to ignore metamagic feats in `noCastingTimeIncreaseFeatIds`.

### Step 3: Declarative Bull Rush Tactical Options (Shock Trooper) & Split-Move Attack SPOC
1. **`src/rulesets/dnd35e/combat/tactical_options.ts` & `src/rulesets/dnd35e/combat/bull_rush_resolver.ts`**:
   - Add `resolveBullRushTacticalEnhancements(options, { isCharge, selfTags, doctrineSettings })` in `tactical_options.ts`.
   - Extend `resolveBullRushImpact` params with optional `isCharge?: boolean`, `lateralDirection?: -1 | 0 | 1`, `forcedTripRolls?: { primary?: ...; secondary?: ... }`.
   - When `bull_rush_vector_redirect` is active (and `isCharge` if `requiresCharge`), step each square along the diagonal `(clamp(dx + perpX, -1, 1), clamp(dy + perpY, -1, 1))`.
   - When displacement stops due to a blocking creature (`blockingEntityId`) and `bull_rush_collision_trip` is active, execute one non-recursive free Trip against both `defenderId` and `blockingEntityId` (applying `prone` on success, respecting `suppressTripAoO`). Return `{ dominoTripTriggered, trippedEntityIds }` on `BullRushImpactResult`.
2. **`src/rulesets/dnd35e/combat/split_move_attack.ts`** (new focused SPOC module):
   - Export `resolveSplitMoveAttackEligibility(state, actorId, params: { mode: 'melee' | 'ranged' | 'mounted_charge' | 'fly'; movedBeforeFt: number; moveAfterFt: number; maxSpeedFt: number; targetEntityId?: EntityId })` checking `spring_attack_split_move`, `shot_on_the_run_split_move`, `ride_by_attack_charge`, and `flyby_attack` rule overrides, validating `movedBeforeFt + moveAfterFt <= maxSpeedFt`, and returning `{ allowed, provokesAoOFromTarget, remainingMoveFt, reason }`.

### Step 4: Mounted, Ranged, Melee, Movement & Flight Primitives
1. **Mounted (`mounted_archery`, `ride_by_attack`, `spirited_charge`, `trample`):**
   - `cartridge/dnd35e_ranged_adapter.ts`: accept `mountMoveState?: 'single' | 'double' | 'run'`; apply `-4` (double move) or `-8` (run) mounted ranged penalty, halved to `-2` / `-4` when `mounted_archery_halve_penalty` is active.
   - `combat/charge_resolver.ts` & `combat/combat_exchange_phases.ts`: when charging while mounted (`mounted:true`) with `spirited_charge_multiplier`, apply `2x` melee charge damage (`3x` if wielding a lance / `weapon:lance`).
   - `combat/maneuvers_conditions.ts` & `companions/ride_mount_tactics.ts`: honor `mounted_trample_overrun` alongside `overrun_no_avoid` (denies target avoidance on mounted overrun and triggers free mount hoof attack against knocked-prone target).
2. **Ranged (`manyshot`, `rapid_reload`, `snatch_arrows`):**
   - `cartridge/dnd35e_ranged_adapter.ts`:
     - Add `useManyshot?: boolean` option: when `manyshot_standard_volley` is active and `distanceFt <= 30`, compute arrow count `min(4, 2 + floor(max(0, bab - 6) / 5))` (requires BAB `>= 6`), apply `-(arrowCount * 2)` attack penalty, consume `arrowCount` ammo, roll base weapon damage `arrowCount` times while applying precision damage once!
     - Extend `deflect_arrows` reaction check: if defender also has `snatch_deflected_arrow` (`snatch_arrows`) and a free hand, catch the projectile (returning `snatched: true` and permitting immediate counter-throw for thrown weapons).
   - `cartridge/action_budget_hydration.ts` (or `dnd35e_ranged_adapter.ts` helper `resolveCrossbowReloadActionCost`): when `rapid_reload_crossbow` is active (matching parameterized weapon or crossbow class), step down `move -> free` (light/hand crossbow) and `full_round -> move` (heavy crossbow).
3. **Melee, Movement & Flight (`quick_draw`, `run`, `whirlwind_attack`, `stunning_fist`, `snatch`, `wingover`):**
   - `cartridge/action_budget_hydration.ts`: export `resolveDrawWeaponActionCost(state, actorId)` returning `'free'` when `draw_weapon_free_action` is active (else `'move'`); wire into equip/draw handler.
   - `cartridge/dnd35e_dag_adapter.ts` / `spatial/terrain_traversal_resolver.ts`: export `resolveRunSpeedMultiplier(ruleOverrides, armorCategory)` returning `5` (or `4` in heavy armor) when `run_speed_multiplier` is active (else `4` / `3` in heavy armor). In `terrain_traversal_resolver.ts`, project `'skill_context:running_jump'` when `params.hasRunningStart === true` so `run.json`'s `+4` Jump modifier applies automatically.
   - `combat/cleave_whirlwind.ts` & `combat/combat_exchange_pipeline.ts`: wire `canExecuteWhirlwindAttack(ruleOverrides)` (`whirlwind_full_attack`) and `executeWhirlwindFullAttack` executing one full-BAB melee strike against every hostile in reach (reusing `resolveWhirlwindTargets`).
   - `combat/pool_ability_resolver.ts`: wire `stunning_fist_attack` rule override into unarmed strike Stunning Fist eligibility/activation (reusing existing `computeStunningFistUses` & `resolveStunningFistAttempt`).
   - `combat/maneuvers_conditions.ts` / `combat/combat_exchange_phases.ts`: honor `snatch_improved_grab` (claw/bite hit vs target at least 3 size categories smaller initiates free Improved Grab without AoO).
   - `spatial/dnd35e_spatial_3d.ts`: honor `fly_wingover_turn` to permit a 180° turn (at 10 ft movement cost) regardless of maneuverability class once per round.

### Step 5: ToB, Epic, Luck, Immunities & Hidden RAW Engine Wiring
1. **`combat/declarative_strike_riders.ts` & `combat/strike_declarative_rider_apply.ts`**:
   - Handle `crit_bonus_dice` (pass `critMultiplier` into `EvaluateDeclarativeWeaponStrikeRidersParams`; when `isCriticalConfirmed && critMultiplier >= 2`, roll `(critMultiplier - 1)` instances of `dicePerMultiplierStep` and add to bonus damage).
   - Handle `knockback_on_hit` (check `attackerCondition`, `effectTagsAny`, `maxTargetRelativeSizeDelta`, roll Fort save vs `dcBase + halfHd + abilityMod`; on failure, queue push for `strike_declarative_rider_apply.ts` to call `displaceEntityAlongVector` with `provokesAoO: rider.provokesAoO`).
2. **`combat/tactical_doctrine.ts` & `combat/combat_exchange_pipeline.ts`**:
   - Return `tempHpGranted`, `tempHpDurationRounds`, `tempHpStatusId` from `evaluateTacticalDoctrineModifiers` when a dial with `tempHpPerPoint` is set > 0; apply non-stacking `Math.max(existingTempHp, tempHpGranted)` + 1-round status on melee attack/full attack in `combat_exchange_pipeline.ts`.
3. **`combat/lethal_interception.ts` & `cartridge/dnd35e_damage_processor.ts`**:
   - Pass `previousHp` into `evaluateLethalDamageInterception`.
   - Add Priority 2.6 step checking actor `resourcePool`s whose `poolAction.kind === 'lethal_stabilize_intercept'`: if `previousHp >= action.minPreviousHp`, pool has `>= 1` charge, and action budget allows `action.actionCost`, spend 1 charge, clamp `fighter.hp = action.clampHp` (`-9`), set `isStable = action.autoStabilize`, log message, and return `deathPrevented: true`.
   - Add exhaustive `case 'lethal_stabilize_intercept'` handler in `pool_ability_resolver.ts`.
4. **`prerequisites.ts` (`expandOwnedFeatIdsWithEquivalents`)**:
   - Expand `ctx.ownedFeats` with `featDef.countsAsFeatIds` inside `evaluatePrerequisiteAST` (when `sysContent?.feats` is provided) and builder prerequisite context helpers.
5. **`skills/skill_verb_helpers.ts`, `skills/social_combat_skill_verbs.ts`, `skills/living_world_intel_skills.ts`**:
   - In `evaluateActorSkillCheck`, inspect active `skillSubstitutions` matching `targetSkillId` + `condition`; if higher or applicable, substitute `substituteSkillId`'s effective modifier.
   - Project `'skill_context:demoralize'` / `'skill_context:duel_of_wills'` in `social_combat_skill_verbs.ts` and `'skill_context:tactical_advantage'` in `living_world_intel_skills.ts`.
6. **`semantic_tags.ts` & `cartridge/dnd35e_dag_adapter.ts`**:
   - Project `'adjacent:ally'` in `resolveEntitySituationalTagContext` when any living non-hostile entity (distinct from self) is within 5 ft.
7. **`modifiers/dynamic_formulas.ts`**:
   - Support `classLevelStackingOverrides` when computing `evaluateLevelMatrix` (`source === 'class_level'`) so `song_of_the_white_raven` sums `bard + crusader + warblade` levels for Inspire Courage!
8. **`progression/ledger_resource_pools.ts` & `combat/pool_ability_resolver.ts`**:
   - Honor optional `fuelPoolId` / `fuelPoolCost` on `DnD35PoolActionCostOverride` (enforcing `quicken_legacy` 3/day cap).
9. **`combat/combat_exchange_phases.ts` & `magic/spell_cast_effects.ts`**:
   - Honor `hasActorImmunity(defenderImm, defenderTags, 'critical_hits')` in melee crit confirmation.
   - Honor `hasActorImmunity(targetImm, targetTags, 'polymorph')` in `spell_cast_effects.ts` `case 'form_overlay'` for hostile/unwilling polymorph & baleful polymorph.

### Step 6: Tier 3 Feat JSON Updates (`public/data/rulesets/dnd35e/feats/*.json`)
Update the targeted M–Z feat JSONs cleanly:
- **`sudden_empower.json`, `sudden_enlarge.json`, `sudden_maximize.json`, `sudden_widen.json`:** Add `resourceSubstitutedMetamagic` linking each feat's 1/day `resourcePool` (`requiredPoolId`, `allowedMetamagicFeatIds: ['empower_spell' | 'enlarge_spell' | 'maximize_spell' | 'widen_spell']`, `baseCost: 1`, `costPerSlotBump: 0`, `requiresOwnedTargetFeat: false`, `noCastingTimeIncrease: true`).
- **`shock_trooper.json`:** Add `directed_bull_rush` (`kind: 'bull_rush_vector_redirect'`, `requiresCharge: true`, `maxLateralSquaresPerPushSquare: 1`) and `domino_rush` (`kind: 'bull_rush_collision_trip'`, `suppressTripAoO: true`, `tripBothTargets: true`) to `tacticalOptions`.
- **`oaken_resilience.json`:** Replace `immunity:*` with canonical `immune:critical_hits`, `immune:poison`, `immune:sleep`, `immune:paralysis`, `immune:stun`, and add missing `immune:polymorph`.
- **`shadow_heritage.json`, `shadowborn_warrior.json`:** Fix `["lighting:dim", "lighting:darkness"]` -> `["light:shadowy", "light:darkness"]`; set `shadowborn_warrior.isFighterBonusFeat: true`.
- **`veteran_knowledge.json`:** Replace `context:tactical_advantage` -> `skill_context:tactical_advantage`; set `isFighterBonusFeat: true`.
- **`thri_kreen_carapace.json`:** Change `type: "natural_armor_enhancement"` -> `type: "natural_armor"` + `stackWithSameTypeGroup: "natural_armor_bonus_increase"`.
- **`run.json`:** Add `+4` untyped `skill:jump` modifier gated on `effectTagsAny: ["skill_context:running_jump"]`.
- **`overwhelming_critical.json`:** Replace dead `epic:overwhelming_critical:{target}` tag with `weaponStrikeRiders: [{ kind: 'crit_bonus_dice', id: 'overwhelming_critical_dice', dicePerMultiplierStep: '1d6', weaponCondition: { effectTagsAny: ['weapon:{target}'] } }]`.
- **`stone_power.json`:** Replace dead `tob:stone_power` tag with `countsAsFeatIds: ['power_attack']` + `activatedAbilities` `variableDial` (`maxCapRule: 'fixed_5'`, `attackDeltaPerPoint: -1`, `tempHpPerPoint: 2`, `tempHpDurationRounds: 1`, `tempHpStatusId: 'stone_power_temp_hp'`).
- **`tiger_blooded.json`:** Replace dead `tob:tiger_blooded` tag with `weaponStrikeRiders: [{ kind: 'knockback_on_hit', id: 'tiger_blooded_knockback', pushDistanceFt: 5, provokesAoO: false, saveType: 'fort', dcBase: 10, dcHalfHd: true, dcAbility: 'str', maxTargetRelativeSizeDelta: 0, attackerCondition: { selfTagsAny: ['status:rage_active', 'wild_shape', 'status:shifting_active'] }, effectTagsAny: ['strike:discipline:tiger_claw'] }]`.
- **`unnerving_calm.json`:** Replace dead `tob:unnerving_calm` tag with `skillSubstitutions` (`intimidate` -> `concentration` on `skill_context:duel_of_wills` / `skill_context:demoralize`) + `+4` untyped modifier on `skill:concentration` / `skill:intimidate` in those contexts.
- **`white_raven_defense.json`:** Replace dead `tob:white_raven_defense` tag with self `+1` AC modifier (`martial_stance:discipline:white_raven` + `adjacent:ally` + not `condition:flat_footed`) + `passiveAura` (`radiusFt: 5`, `includeSelf: false`, `+1` AC for adjacent allies when `martial_stance:discipline:white_raven` + `wielding:discipline_weapon:white_raven` + not `condition:flat_footed`).
- **`tempting_fate.json`:** Replace dead `luck:tempting_fate` tag with `prerequisites: { type: 'min_feat_count', featCategory: 'general', tagsAny: ['feat:luck'], minCount: 1 }` (or exact luck-feat predicate matching existing luck feats — verified before edit) + `effectBundle.resourcePool` (`1/day`, `poolAction: { kind: 'lethal_stabilize_intercept', clampHp: -9, minPreviousHp: 1, autoStabilize: true }`).
- **`midnight_dodge.json`:** Remove dead `incarnum:midnight_dodge` tag; add `countsAsFeatIds: ['dodge']`.
- **`quicken_spell_like_ability.json` & `rapid_shot.json`:** Remove dead duplicate `ruleOverrides` (`quicken_sla_3_per_day`, `rapid_shot_extra_ranged_attack`).
- **`protection_devotion.json`:** Replace unregistered `devotion:protection` with canonical `aura:protection_devotion`.
- **`song_of_the_white_raven.json`:** Add `classLevelStackingOverrides: [{ targetClassId: 'bard', addClassIds: ['crusader', 'warblade'], targetScopeTagsAny: ['inspire_courage'] }]`.
- **`quicken_legacy.json`:** Add `effectBundle.resourcePool` (`quicken_legacy_uses`, `maxBase: 3`, `refreshCycle: 'rest_8h'`) and set `fuelPoolId: 'quicken_legacy_uses'` on its `poolActionCostOverride`.

### Step 7: Scanner Parity, Tests, SSOT, Fingerprints & Verification
1. **`scripts/audit-content-parity/ruleset_checks.ts`:** Add the 9 already-wired feat schema keys (`resourceSubstitutedMetamagic`, `poolActionCostOverrides`, `metapsionicDescriptor`, `variableDialAdjustments`, `performanceEligibilityOverrides`, `performanceDurationModifiers`, `grantsSoulmeldSelection`, `tacticalOptions`, `grantedSocialActions`) plus `skillSubstitutions` & `classLevelStackingOverrides`.
2. **`scripts/audit-content-parity/src_consumer_index.ts`:** Add `'transaction:'` and `'skill_context:'` to `OPEN_DYNAMIC_TAG_PREFIXES`.
3. Write `tests/dnd35e/m244_feats_mz_parity.test.ts` covering all scenarios in §5.
4. Run `bun scripts/audit-content-parity.ts --write` and verify **0 findings** remain across all M–Z feats!
5. Update `docs/ssot/ssot_dnd35e.json` for `src/rulesets/dnd35e/combat/split_move_attack.ts` and run `bun scripts/map-codebase.ts`.
6. Run `bun run format`, then `bun scripts/recompute-primitive-fingerprints.ts`, then full 8-stage `bash ./verify.sh`.

---

**STOP — Ready for User Approval of `./docs/implementation_plan.md` before beginning Phase 3 implementation.**
