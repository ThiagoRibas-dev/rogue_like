# Implementation Plan — Milestone 239: Prestige Classes Parity

> **Phase 2 (Solution Space)** · Built from confirmed `./docs/research_notes.md` (baseline commit `ca5ad187`, 24 prestige class JSONs, 115 initial parity findings).
> **Confirmed User Decisions:**
> 1. **Q1:** Include all Tier 2 generalizations (`DnD35PassiveAuraSchema.recipientScope`, `ability_modifier.capByClassLevelId`, canonical `'weapon:ranged'` emission, class-feature `nextRoundSaveRetry` fixing `rogue` / `binder` / `shadowdancer` together, and 4-axis alignment detection + scaling aura strength in `aura_detection_resolver.ts`).
> 2. **Q2:** Honestly defer bespoke/ambiguous prestige abilities (zero hollow stubs) and explicitly record every deferred feature in `docs/MILESTONES.md`.
> 3. **Q3:** Build a reusable Tier 2 movement primitive (`movement_speed_from_land:*` multiplier RuleOverride) for effects that grant a movement mode speed derived from land speed, unifying `dragon_disciple.dd_wings`, existing `swim_speed_step_up`, and future templates/spells.

---

## 1. Phase 2 Checklist

- [x] **Re-Evaluate Generalizations Against Concrete Design** (Section 2)
- [x] **SPOC & Reuse Table** (Section 3 — SPOC primitives scheduled as Step 1)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 4)
- [x] **Cascading Effects & Dependency Check** (Section 5)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 6)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 7)
- [x] **Concrete Code Snippets & Diffs** (Section 8)

---

## 2. Re-Evaluation of Tier 2 Generalizations Against Concrete Design

Every proposed generalization was stress-tested against the actual TypeScript interfaces, Zod schemas, hot-loop call sites, and save/cache boundaries:

### G1. `DnD35PassiveAuraSchema.recipientScope` (`'allies' | 'enemies' | 'all'`, default `'allies'`)
- **Concrete Code Check:**
  - `src/rulesets/dnd35e/types/system/effect_system.types.ts` (`DnD35PassiveAuraSchema`): add `recipientScope: z.enum(['allies', 'enemies', 'all']).default('allies')`.
  - `src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts`:
    - `computePassiveAuraSourcesCacheSignature` (lines 187–210) ALREADY hashes all living, conscious aura bearers regardless of faction/hostility — zero cache invalidation risk.
    - `collectPassiveAuraModifiersForEntity` (lines 222–263): move the hostility guard from the outer entity loop (`if (sourceId !== entityId && isHostile(...)) continue;`) into the per-aura loop, branching cleanly on `aura.recipientScope ?? 'allies'`:
      - `'allies'`: skip if `(sourceId === entityId && !aura.includeSelf)` or `(sourceId !== entityId && isHostile(state, entityId, sourceId))`.
      - `'enemies'`: skip if `sourceId === entityId` or `!isHostile(state, entityId, sourceId)`.
      - `'all'`: skip only if `sourceId === entityId && !aura.includeSelf`.
- **Verdict:** **Keep (Tier 2).** 12 lines of code, zero save bloat, default `'allies'` is 100% backward-compatible with `paladin.aura_of_courage` and all existing auras.
- **Reuse Contract:** Any passive aura targeting allies, enemies, or everyone within `radiusFt` (Blackguard *Aura of Despair*, Marshal auras, Hexblade *Dark Companion*, future monster fear/stench/despair auras).
- **Explicit Non-Goals:** Does not model save-negates/24-hour-immunity monster fear auras or line-of-effect fog; those belong to dedicated spatial/save triggers when needed.

### G2. `ability_modifier.capByClassLevelId` + Shared `evaluateAbilityModifierFormula` SPOC
- **Concrete Code Check:**
  - `src/rulesets/dnd35e/types/system/effect_system.types.ts` (`DnD35ModifierValueFormulaSchema`) and `src/rulesets/dnd35e/types/stats.types.ts` (`StatModifierValueFormula`): add optional `capByClassLevelId?: string | undefined` to the `'ability_modifier'` union branch.
  - Discovery during Phase 2 inspection: `ability_modifier` formula evaluation is currently duplicated in TWO sites (`src/rulesets/dnd35e/modifiers/dynamic_formulas.ts:321` and `src/rulesets/dnd35e/combat/saving_throw_resolver.ts:315`). Extracting a small exported pure helper `evaluateAbilityModifierFormula` in `dynamic_formulas.ts` eliminates that duplication and ensures both DAG resolution and live conditional save resolution honor `capByClassLevelId`.
  - Math:
    ```ts
    const rawMod = Math.floor((effectiveScore - 10) / 2);
    const clamped = formula.minZero ? Math.max(0, rawMod) : rawMod;
    let computed = Math.trunc(clamped * (formula.multiplier ?? 1));
    if (formula.capByClassLevelId) {
      const cap = tracks.find((t) => t.trackId === formula.capByClassLevelId)?.levels ?? 0;
      computed = Math.min(computed, cap);
    }
    ```
- **Verdict:** **Keep (Tier 2).** Clean, minimal, pure-math, zero hot-loop allocations.
- **Reuse Contract:** Duelist *Canny Defense* (`INT` mod to AC capped by `duelist` level), Swashbuckler / Invisible Blade / future class-level-capped ability bonuses.
- **Explicit Non-Goals:** Does not cap by total HD or arbitrary expression strings; those would be separate explicit union variants if ever needed.

### G3. Reusable Movement Speed Derived from Land Speed (`movement_speed_from_land:*`)
- **Concrete Code Check:**
  - `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` (`DND35E_RULE_KEY`): add:
    - `MovementSpeedFromLandPrefix: 'movement_speed_from_land:'`
    - `FlySpeedFromLandMultiplier: 'movement_speed_from_land:fly'`
    - `SwimSpeedFromLandMultiplier: 'movement_speed_from_land:swim'`
    - `ClimbSpeedFromLandMultiplier: 'movement_speed_from_land:climb'`
    - `BurrowSpeedFromLandMultiplier: 'movement_speed_from_land:burrow'`
    (Automatically picked up by `CANONICAL_RULE_KEYS`!)
  - `src/rulesets/dnd35e/modifiers/dag_helpers.ts` (`DnD35ActorStatDAGInput`): add optional `readonly movementSpeedFromLandMultipliers?: Readonly<Partial<Record<'fly' | 'swim' | 'climb' | 'burrow', number>>> | undefined;`.
  - `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`: in the rule-override scan loop, extract the maximum positive numeric `ov.value` for each `movement_speed_from_land:<mode>` rule whose `ov.condition` passes `matchesEntityTagCondition`, and pass `movementSpeedFromLandMultipliers` into `evaluateDnD35ActorStatDAG`.
  - `src/rulesets/dnd35e/modifiers/dag_resolver.ts`: in Stage 4 movement speed resolution:
    - For `fly`, `swim`, `climb`, `burrow`: fold legacy `swimSpeedStepUp` into `Math.max(mults?.swim ?? 0, input.swimSpeedStepUp ? 0.5 : 0)`.
    - Compute `derivedFromLand = mult > 0 ? Math.floor(landSpeedFt * mult) : undefined`.
    - Compute `baseMode = Math.max(baseMovement[mode] ?? 0, derivedFromLand ?? 0)` (only when a base speed or derived speed exists or a non-zero `modeModTotal` exists), then apply `modeModTotal` and `flyBlockedByArmorOrLoad` (for `fly`).
  - `src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts` (`resolveDnD35eMovementModes`):
    - Read `dag?.dagResult.derivedMovementSpeedsFt`!
    - For `fly`: if `derivedMovementSpeedsFt?.fly !== undefined`, use it (so `dd_wings` yields exact `landSpeedFt`, e.g., `30 ft` human, `20 ft` dwarf, `40 ft` with Fast Movement — and `0` if blocked by heavy armor!). Only fall back to `DEFAULT_MAGIC_FLY_SPEED_FT` (`60`) when `canFlyOverride === true` and `derivedMovementSpeedsFt?.fly === undefined` (preserving *Fly* spell `60 ft` and `favored_soul_wings` `60 ft`).
    - Also propagate `derivedMovementSpeedsFt.swim`, `climb`, and `burrow` into the returned `MovementModes` (fixing an existing gap where `dag_resolver.ts` computed derived swim/climb/burrow speeds but `resolveDnD35eMovementModes` dropped them!).
- **Verdict:** **Keep (Tier 2).** Eliminates duplicated magic-speed logic, generalizes *Dragon Disciple Wings* (1×), *Half-Dragon Wings* (2×), *Swim Speed Step-Up* (0.5×), and *Spider Climb* / *Burrow* equivalents cleanly.
- **Reuse Contract:** Any race, template, class feature, feat, or spell granting a movement mode equal to `k × landSpeedFt` (respecting live armor/encumbrance land speed and fly armor/load gating).
- **Explicit Non-Goals:** Does not replace fixed-speed movement grants (`baseMovementSpeeds`, e.g. *Fly* spell fixed `60 ft` / `40 ft` in medium/heavy armor) — both coexist cleanly via `Math.max(baseMode, derivedFromLand)`.

### G4. Canonical `'weapon:ranged'` Tag Emission in Ranged Attack Context
- **Concrete Code Check:**
  - `src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts:174-178`: emit `'weapon:ranged'` alongside `['ranged', 'attack:ranged']` in `rangedEffectTags` (mirroring `'weapon:melee'` in `src/rulesets/dnd35e/combat/attack_routine.ts:306`).
- **Verdict:** **Keep (Tier 2).** 1-line fix that enables `arcane_archer.enhance_arrow_1` (`effectTagsAny: ['weapon:ranged']`) AND fixes the latent bug in `righteous_cohort_of_kiri_jolith.json:163` (`rc_empower_leader`), which ALREADY gated on `effectTagsAny: ['weapon:ranged']`.
- **Reuse Contract:** Any ranged-only attack or damage bonus (Arcane Archer *Enhance Arrow*, Righteous Cohort *Empower Leader*, Point Blank Shot equivalents, bow-only enchantments).
- **Explicit Non-Goals:** Does not distinguish bows vs. crossbows vs. thrown weapons (those already use weapon proficiency/category tags if needed).

### G5. Class-Feature `nextRoundSaveRetry` + 4-Axis Alignment Detection & Aura Scaling
- **Concrete Code Check — `nextRoundSaveRetry`:**
  - `src/rulesets/dnd35e/types/system/effect_system.types.ts`: define `DnD35NextRoundSaveRetrySchema = z.object({ requiredTagsAny: z.array(z.string()) })` and add `nextRoundSaveRetry: DnD35NextRoundSaveRetrySchema.optional()` to `DnD35ClassFeatureDetailSchema`.
  - `src/rulesets/dnd35e/types/dnd35e_system.types.ts`: reuse `DnD35NextRoundSaveRetrySchema` on `DnD35FeatDefinitionSchema` (removing inline duplicate).
  - `src/rulesets/dnd35e/combat/saving_throw_resolver.ts`:
    - In `maybeScheduleNextRoundSaveRetry`: if no feat scheduled a retry, iterate the actor's active class tracks and unlocked features (`level <= track.levels`). Skip suppressed features (`suppressed.includes(featureId)` or `suppressed.includes(track.trackId)`). CRITICAL: evaluate `detail.activationCondition` against projected self tags via `isActivationConditionMet` so conditional class features like `binder.soul_guardian_slippery_mind` (`selfTagsAll: ['pact:bound_vestige']`) ONLY schedule a retry when their condition is active!
    - In `processPendingSaveRetryOnTurnStart`: resolve display label from `sysContent?.feats?.[id]?.name`, falling back to matching class `featureDetails[id]?.name`, then `pending.grantedByFeatId`. (Keeping the serialized field name `grantedByFeatId` preserves 100% save-file backward compatibility!)
- **Concrete Code Check — 4-Axis Alignment Detection & Scaling Aura Power:**
  - `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` (`DND35E_DETECT_KEY`): add `SenseDetectGood: 'senses:detect_good'`, `SenseDetectLaw: 'senses:detect_law'`, `SenseDetectChaos: 'senses:detect_chaos'`.
  - `src/rulesets/dnd35e/magic/aura_detection_resolver.ts`:
    - Generalize `resolveEvilAuraStrength` → `resolveAlignmentAuraStrength(dnd, targetTags, axis)`: add `dnd.scalingPools?.[`aura_${axis}_effective_level`] ?? 0` to `clericLevels` so Blackguard *Aura of Evil* (and Paladin *Aura of Good* / future divine aura classes) use the SRD Cleric/Paladin/Blackguard aura strength table (`>= 11 overwhelming, >= 5 strong, >= 2 moderate, else faint`) without any `trackId === 'blackguard'` branch! Restrict the Undead HD sub-table (`>= 21 / 9 / 3`) strictly to `axis === 'evil'` per SRD *Detect Evil*.
    - Replace the evil-only sweep block with a typed 4-axis descriptor table (`evil`, `good`, `lawful`, `chaotic`), populating `alignmentAuras` for every active `senses:detect_*` sense on the observer.
    - Preserve `detectEvilActive: boolean` on `AuraDetectionSweepResult` and add `readonly activeAlignmentAxes: ReadonlyArray<'evil' | 'good' | 'lawful' | 'chaotic'>`.
- **Verdict:** **Keep (Tier 2).** Fixes `rogue.slippery_mind`, `binder.soul_guardian_slippery_mind`, `shadowdancer.slippery_mind`, `blackguard.detect_good`, and `blackguard.aura_of_evil` cleanly with zero class-ID branching.
- **Explicit Non-Goals:** Does not implement alignment-masking spells (*Undetectable Alignment*) beyond tag suppression, nor 3-round concentration stun from overwhelming opposite-alignment auras.

---

## 3. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Passive aura recipient filtering | **Extend** `collectPassiveAuraModifiersForEntity` (`dnd35e_passive_aura_helper.ts`) | `dnd35e_dag_adapter.ts`, `blackguard.aura_of_despair`, `paladin.aura_of_courage` | Prevents bespoke enemy-debuff aura resolver or hardcoded Blackguard aura check |
| `ability_modifier` formula evaluation (+ class-level cap) | **Create / Extract** `evaluateAbilityModifierFormula` (`dynamic_formulas.ts`) | `resolveDynamicModifierValue` (`dynamic_formulas.ts`), `saving_throw_resolver.ts:315`, `duelist.canny_defense`, `blackguard.dark_blessing` | Eliminates duplicated `ability_modifier` formula math between `dynamic_formulas.ts` and `saving_throw_resolver.ts` |
| Land-speed-derived movement modes (`fly`/`swim`/`climb`/`burrow`) | **Extend** `evaluateDnD35ActorStatDAG` (`dag_resolver.ts`) + `resolveDnD35eMovementModes` (`dnd35e_spatial_3d.ts`) | `dnd35e_dag_adapter.ts`, `dragon_disciple.dd_wings`, legacy `swim_speed_step_up` | Prevents hardcoded `dd_wings` fly speed in `spatial_3d.ts`; unifies DAG-derived swim/climb/burrow speeds with 3D spatial movement |
| Ranged attack semantic tag emission | **Extend** `resolveDnD35eRangedAttack` (`dnd35e_ranged_adapter.ts`) | `arcane_archer.enhance_arrow_1`, `righteous_cohort_of_kiri_jolith.rc_empower_leader` | Prevents melee weapons inheriting ranged enhancement bonuses and fixes silent no-op on existing `'weapon:ranged'` consumers |
| 1-round delayed save retry (*Slippery Mind*) | **Extend** `maybeScheduleNextRoundSaveRetry` & `processPendingSaveRetryOnTurnStart` (`saving_throw_resolver.ts`) | `rogue.slippery_mind`, `binder.soul_guardian_slippery_mind`, `shadowdancer.slippery_mind`, existing feat retries | Eliminates feature-ID checking; shares one schema (`DnD35NextRoundSaveRetrySchema`) across feats & class features |
| Alignment aura detection & strength scaling | **Extend** `executeAuraDetectionSweep` (`aura_detection_resolver.ts`) | `paladin.detect_evil`, `blackguard.detect_good`, `blackguard.aura_of_evil` | Prevents copy-pasting evil-only sweep into 4 separate functions; avoids class-ID branches for Blackguard aura strength |
| Class feature parity classification (caster advancement + schema keys) | **Extend** `hasGeneralBackingMechanics` & class feature loop (`scripts/audit-content-parity/ruleset_checks.ts`) | All 24 prestige classes + `audit_content_parity.test.ts` | Eliminates 23 false positives on `caster_advancement` rows and missing valid schema keys |

**Implementation Order:** All SPOC extensions above are scheduled as **Step 1** before any JSON or test files consume them.

---

## 4. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Blackguard *Aura of Despair* (`-2` saves to enemies within `10 ft`) | `if (hasFeature(source, 'aura_of_despair'))` in save resolver | `passiveAura: { radiusFt: 10, includeSelf: false, recipientScope: 'enemies', modifiers: [{ target: 'saves', value: -2, type: 'untyped' }] }` | **Yes** |
| Duelist *Canny Defense* (`+INT` to AC, max `duelist` level, no armor/shield) | `if (trackId === 'duelist') ac += Math.min(intMod, lvl)` | `modifiers: [{ target: 'ac', value: 0, type: 'dodge', valueFormula: { kind: 'ability_modifier', ability: 'int', minZero: true, capByClassLevelId: 'duelist' }, condition: { selfTagsNone: ['armor:light', 'armor:medium', 'armor:heavy', 'shield:equipped'] } }]` | **Yes** |
| Dragon Disciple *Wings* (`fly = 1× land speed`, average maneuverability) | `if (hasTag('dd_wings')) fly = landSpeed` | `grantedTags: ['flight:average']`, `ruleOverrides: [{ id: 'dd_wings_fly_land', ruleKey: 'movement_speed_from_land:fly', value: 1 }]` | **Yes** |
| Arcane Archer *Enhance Arrow* (`+1..+5` ranged only) | Hardcoded bow enhancement bonus in `ranged_adapter.ts` | `level_matrix` `1/2/3/4/5` on `attack` & `damage` with `type: 'enhancement'` + `condition: { effectTagsAny: ['weapon:ranged'] }` | **Yes** |
| *Slippery Mind* (Rogue, Binder, Shadowdancer) | `if (hasTag('feature:slippery_mind'))` in `saving_throw_resolver.ts` | `nextRoundSaveRetry: { requiredTagsAny: ['enchantment'] }` (honoring `activationCondition` for Binder) | **Yes** |
| Blackguard *Detect Good* & *Aura of Evil* | `if (trackId === 'blackguard')` in `aura_detection_resolver.ts` | `resourcePool` `status_buff` granting `senses:detect_good`; `aura_of_evil` grants `aura:evil` + `scalingPoolContribution` (`aura_evil_effective_level`) | **Yes** |
| Damage Reduction on Dwarven Defender, Legendary Dreadnought, Mamluk | Non-canonical `modifiers: [{ target: 'dr', value: 3 }]` (silently ignored!) | Canonical `damageReduction: { amount: 3 | 6 | 2, bypassTags: [] }` | **Yes** |
| Milestone progression markers (`sneak_attack_2d6`, `dd_ac_bonus_2`, `enhance_arrow_2`, `dd_natural_armor_2`) | Duplicating scaling pools or leaving empty prose stubs | `milestoneOfFeatureId` pointing to the canonical scaling feature (or additive `resourcePool` for uses/day milestones like `smite_good_2..3` and `defensive_stance_2..5`, matching `paladin.smite_evil_2` and `barbarian.rage_2`) | **Yes** |

- **Zero uncached Zod `.parse()` in hot loops:** All new schema fields are parsed strictly at load time in `loader.ts` and read as plain typed fields during DAG/combat/save/spatial execution.
- **Canonical field names only:** Zero alias sprawl. Existing `target: 'dr'` dead aliases in `legendarydreadnought.json` and `mamluk.json` are removed and migrated to canonical `damageReduction`.

---

## 5. Cascading Effects & Dependency Check

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| `DnD35PassiveAuraSchema.recipientScope` (default `'allies'`) | Zod schema + class JSON (`blackguard.json`) | `dnd35e_passive_aura_helper.ts`, `dnd35e_dag_adapter.ts` | Existing auras (`paladin.aura_of_courage`, `knight.bulwark`, etc.) default to `'allies'` with zero edits needed |
| `ability_modifier.capByClassLevelId` + `evaluateAbilityModifierFormula` | `effect_system.types.ts`, `stats.types.ts`, `duelist.json` | `dynamic_formulas.ts`, `saving_throw_resolver.ts` | Verified downward import direction (`combat/saving_throw_resolver.ts` already imports from `modifiers/dynamic_formulas.ts`? **CHECKED:** let's verify `lint:arch` — `combat/` → `modifiers/` is already permitted, verified in `saving_throw_resolver.ts` imports!) |
| `movement_speed_from_land:*` + `resolveDnD35eMovementModes` reading `derivedMovementSpeedsFt` | `protocol_keys.constants.ts`, `dag_helpers.ts`, `dragon_disciple.json` | `dnd35e_dag_adapter.ts`, `dag_resolver.ts`, `dnd35e_spatial_3d.ts` | Preserves `60 ft` fallback for `can_fly` (*Fly* spell, `favored_soul_wings`) while unblocking derived swim/climb/burrow speeds in 3D movement |
| Emit `'weapon:ranged'` in `dnd35e_ranged_adapter.ts` | `arcane_archer.json` | `dnd35e_ranged_adapter.ts`, `resolveTypedModifiersWithBreakdown` | Immediately activates pre-existing `righteous_cohort_of_kiri_jolith.rc_empower_leader` (`effectTagsAny: ['weapon:ranged']`) |
| `nextRoundSaveRetry` on `DnD35ClassFeatureDetailSchema` | `effect_system.types.ts`, `dnd35e_system.types.ts`, `rogue.json`, `binder.json`, `shadowdancer.json` | `saving_throw_resolver.ts` (`maybeScheduleNextRoundSaveRetry`, `processPendingSaveRetryOnTurnStart`) | Save-schema compatible (reuses existing `pendingSaveRetry.grantedByFeatId` field); fixes M237 `rogue` and M238 `binder` alongside M239 `shadowdancer` |
| 4-axis alignment detection (`senses:detect_good/law/chaos`) + `aura_${axis}_effective_level` | `protocol_keys.constants.ts`, `src_consumer_index.ts`, `blackguard.json` | `aura_detection_resolver.ts`, `scripts/audit-content-parity` | Preserves `detectEvilActive` on `AuraDetectionSweepResult`; zero breaking change to existing callers/tests |
| Prestige JSON edits (13 prestige files + `rogue.json` + `binder.json`) | `public/data/rulesets/dnd35e/classes/*.json` | `loader.ts`, `scripts/run-validator.ts`, `scripts/audit-content-parity.ts` | Regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` & `docs/dnd35e/content_parity_baseline.json`; update 2 obsolete negative-calibration assertions in `tests/scripts/audit_content_parity.test.ts` to point at M240 `races/arctic_dwarf` and M250 `items/thieves_tools` |
| Deferred feature tracking (User Q2) | Confirmed research deferral list | `docs/MILESTONES.md` | Explicit deferred list added under Milestone 239 (and cross-referenced for future bespoke/companion/maneuver milestones) |

- **SSOT / Architecture Rules (`lint:arch`):** No new `.ts` files are added (all edits extend existing canonical modules), so no SSOT file-map churn unless exported symbol lists change (`bun scripts/map-codebase.ts` will be verified in Phase 4).

---

## 6. Authentic Live-Pipeline Test Strategy

Create **`tests/dnd35e/m239_prestige_classes_parity.test.ts`** exercising real gameplay entry points (`applyCharacterCreationToPlayer`, chronological `applyLevelUpToActor`, real weapon/armor/shield equipping, live `evaluateDnD35eEntityDAG`, `resolveDnD35eRangedAttack`, `resolveDnD35eMeleeAttack`, `resolveActorSavingThrow`, `processPendingSaveRetryOnTurnStart`, `executeAuraDetectionSweep`, `resolveDnD35eMovementModes`, and `activateResourcePoolAction`) — **zero synthetic `DnD35EntityData` shortcut blobs**:

1. **Arcane Archer (`arcane_archer`)**: Level a Fighter/Wizard into Arcane Archer L1 → L9; equip a composite longbow + arrows AND a longsword. Verify `enhance_arrow_1` applies `+1` at L1 and `+5` at L9 on live ranged attacks (`weapon:ranged`) while giving **+0** on melee attacks.
2. **Assassin (`assassin`)**: Level a Rogue/Assassin to L5/L10; verify `sneak_attack_dice` stacks Rogue + Assassin (`+1d6` at A1, `+5d6` at A9), `save_bonus_against_poison` gives `+5` vs `['poison']` (and `+0` vs non-poison) without stacking `1+2+3+4+5`, and `improved_uncanny_dodge` / `hide_in_plain_sight_shadow` project canonical tags.
3. **Blackguard (`blackguard`)**:
   - Level into Blackguard L1 → L10 with CHA 16 (`+3`).
   - Verify `dark_blessing` gives `+3` (NOT hardcoded `+2`!) to Fort/Ref/Will.
   - Verify `aura_of_despair` imposes `-2` on saving throws of a hostile creature within `10 ft`, `+0` on an enemy at `15 ft`, and `+0` on an allied creature within `10 ft` or self!
   - Activate `detect_good` pool action and run `executeAuraDetectionSweep` against a Good paladin/creature and an Evil creature: detects the Good aura (`alignmentAxis: 'good'`), ignores Evil. Also verify a Paladin with `detect_evil` detects the Blackguard L5 as a **strong** evil aura via `aura:evil` + `aura_evil_effective_level`!
   - Verify `smite_good` pool max scales `1` (L2) → `2` (L5) → `3` (L10) and `smite_good_damage_level` equals Blackguard level.
   - Verify `sneak_attack_dice` scales accurately: L3 = `0`, L4 = `1`, L6 = `1`, L7 = `2`, L9 = `2`, L10 = `3`.
4. **Dragon Disciple (`dragon_disciple`)**:
   - Level a Sorcerer into Dragon Disciple L1 → L10.
   - Verify `dd_natural_armor` scales `+1` (L1), `+2` (L4), `+3` (L7), `+4` (L10) (no stacking bug).
   - Verify cumulative ability boosts at L10: `+8 STR` (`+2` L2, `+2` L4, `+4` L10), `+2 CON` (L6), `+2 INT` (L8), `+2 CHA` (L10).
   - Verify `dd_blindsense` gives `30 ft` at L5 and `60 ft` at L10 (NOT `90 ft`!).
   - Verify `dd_wings` at L9 gives `fly = 30 ft` for a human (`landSpeed = 30 ft`), `fly = 20 ft` for a dwarf (`landSpeed = 20 ft`), and `fly = 0` when wearing heavy armor (while `favored_soul_wings` / *Fly* spell still yields `60 ft`!).
   - Verify `dd_dragon_apotheosis` at L10 sets `creatureType === 'dragon'`, grants `trait:low_light_vision`, `immune:sleep`, `immune:paralysis`, and `darkvision = 60 ft`.
5. **Duelist (`duelist`)**:
   - Level a Fighter (INT 18, `+4` mod) into Duelist L1 → L5.
   - Verify `canny_defense` adds `+1` AC at Duelist L1 (capped by class level!), `+4` AC at Duelist L5 (capped by INT mod), and drops to `+0` when wearing light armor OR equipping a shield!
   - Verify `grace` adds `+2` Reflex when unarmored & no shield, and drops to `+0` when equipping a shield!
   - Verify `improved_reaction` gives `+2` initiative at L2 and `+4` at L8 (NOT `+6`!).
6. **Dwarven Defender (`dwarven_defender`)**:
   - Level a Dwarf Fighter into Dwarven Defender L1 → L10.
   - Verify `dd_ac_bonus` dodge AC scales `+1/+2/+3/+4` at L1/4/7/10.
   - Activate `defensive_stance_1`: verify `+2 STR`, `+4 CON`, `+2` resistance on Fort/Ref/Will, `+4` dodge AC, pool max scales `1..5/day` at L1/3/5/7/9, and fatigue applies on expiration.
   - Verify `trap_sense` (+1 at L4, +2 at L8) and `damageReduction` (`3/-` at L6, `6/-` at L10).
7. **Shadowdancer, Rogue & Binder (*Slippery Mind*)**:
   - Shadowdancer L10: fails an enchantment Will save → `pendingSaveRetry` scheduled → `processPendingSaveRetryOnTurnStart` succeeds and clears the condition. Verify `darkvision = 60 ft`, `evasion`, `improved_evasion`, `improved_uncanny_dodge`, `defensive_roll`, `hide_in_plain_sight`.
   - Binder L13 (`soul_guardian_slippery_mind`): verify retry does **NOT** trigger without a bound vestige (`pact:bound_vestige` absent), and **DOES** trigger when `pact:bound_vestige` is active!
   - Rogue L10 (`slippery_mind`): verify retry triggers on failed enchantment save.
8. **Remaining Prestige Parity & Bugfixes**:
   - `legendarydreadnought` L1/L6 (`damageReduction` `3/-` and `6/-`, no dead `target: 'dr'`).
   - `mamluk` L3/L5 (`zealot` `+2` saves vs `mind_affecting`/`sleep`/`paralysis`/`stun`/`death`; `fanaticism` `damageReduction` `2/-`).
   - `righteous_cohort_of_kiri_jolith` (`rc_unswerving_honor` grants canonical `immune:mind_affecting`, `immune:charms`, `immune:compulsion`, `immune:fear`; `rc_empower_leader` now works on ranged attacks!).
   - `skullclanhunter` (canonical `immune:disease`, `immune:paralysis`, `immune:ability_drain`, `immune:energy_drain`; zero dead `immunity:*` tags).
   - `urbansavant` (`trait:low_light_vision`; `continuing_education` gives `+1/+2/+3` to Knowledge skills at L2/6/10).

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **`blackguard.sneak_attack_1d6` `scalingPoolContribution` Rounding Accuracy:**
   - `ledger_features_spells.ts:103` computes `Math.max(0, Math.floor(track.levels * multiplier + offset))` when `track.levels >= minClassLevel`.
   - Using `{ poolId: 'sneak_attack_dice', multiplier: 0.3334, offset: -0.3334, minClassLevel: 4 }`:
     - L4: `floor(4*0.3334 - 0.3334) = floor(1.0002) = 1`
     - L5: `floor(1.3336) = 1`, L6: `floor(1.6670) = 1`
     - L7: `floor(2.0004) = 2`, L8: `floor(2.3338) = 2`, L9: `floor(2.6672) = 2`
     - L10: `floor(3.0006) = 3` (exact DMG p. 182 table, and remains exact past epic L100+!).
2. **Conditional Class-Feature Gating for `binder.soul_guardian_slippery_mind`:**
   - `binder.json` gates `soul_guardian_slippery_mind` with `activationCondition: { selfTagsAll: ['pact:bound_vestige'] }`.
   - Therefore `maybeScheduleNextRoundSaveRetry` MUST project active self tags (via `projectDnD35ActorSemanticTags` + active status tags) and check `isActivationConditionMet(detail.activationCondition, activeTags)` before scheduling a class-feature retry.
3. **Exact Knowledge Skill IDs for `urbansavant.continuing_education`:**
   - Verified against `public/data/rulesets/dnd35e/skills/`: all 11 canonical Knowledge skill IDs are `knowledge_arcana`, `knowledge_architecture`, `knowledge_dungeoneering`, `knowledge_geography`, `knowledge_history`, `knowledge_local`, `knowledge_nature`, `knowledge_nobility`, `knowledge_planes`, `knowledge_psionics`, `knowledge_religion`.
   - `urbansavant.json` uses a single `level_matrix` (`{ "2": 1, "6": 2, "10": 3 }`) across those 11 `skill:knowledge_*` targets (note: `continuing_education` appears in progression at L2, L6, L10 — since `ledger_features_spells.ts` deduplicates `seenFeatures` by ID, the single feature detail evaluates its `level_matrix` once against current `urbansavant` class level!).
4. **`resolveDnD35eMovementModes` Fallback Preservation (`dd_wings` vs *Fly* Spell / `favored_soul_wings`):**
   - `favored_soul_wings` and *Fly* spell grant `ruleKey: 'can_fly'` (`canFlyOverride = true`) WITHOUT a `movement_speed_from_land:fly` rule override, so their `derivedMovementSpeedsFt?.fly` is `undefined` and they continue falling back to `DEFAULT_MAGIC_FLY_SPEED_FT` (`60 ft`).
   - `dragon_disciple.dd_wings` grants `ruleKey: 'movement_speed_from_land:fly', value: 1` (and does NOT set `can_fly`), so `dag_resolver.ts` computes `derivedMovementSpeedsFt.fly = flyBlockedByArmorOrLoad ? 0 : landSpeedFt`, and `resolveDnD35eMovementModes` surfaces that exact speed (including `0` when blocked by heavy armor/load!).
5. **Additive Resource Pool Milestones (`smite_good_2..3`, `defensive_stance_2..5`) vs `milestoneOfFeatureId`:**
   - Verified in `paladin.json` (`smite_evil_2`) and `barbarian.json` (`rage_2`): `ledger_resource_pools.ts` sums `maxBase` across features sharing the same `poolId` while retaining `poolAction` from the first/defining feature.
   - Therefore `smite_good_2`, `smite_good_3`, and `defensive_stance_2..5` MUST use additive `resourcePool: { poolId, maxBase: 1, refreshCycle: 'rest_8h', actionCost: 'free', poolTags: [...] }` (so live pool max genuinely increments to 2/day, 3/day, ..., 5/day!), whereas pure scaling-table/formula milestones (`enhance_arrow_2..5`, `sneak_attack_2d6..5d6`, `dd_natural_armor_2..3`, `dd_ac_bonus_2..4`) use `milestoneOfFeatureId`.
6. **Downward Import Check (`lint:arch`) for `saving_throw_resolver.ts` → `dynamic_formulas.ts`:**
   - `saving_throw_resolver.ts` is in `src/rulesets/dnd35e/combat/` and `dynamic_formulas.ts` is in `src/rulesets/dnd35e/modifiers/`. Both are inside the same ruleset cartridge; `combat/` already imports from `modifiers/` (e.g., `modifiers/stacking.ts`). Zero cycle introduced.

---

## 8. Concrete Code Snippets & Diffs

### Step 1 — Tier 2 SPOC Primitives (`src/rulesets/dnd35e/`)

#### 1A. `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`
Add canonical rule keys for `movement_speed_from_land:*` and alignment detect sense keys:
```ts
// Inside DND35E_RULE_KEY:
  MovementSpeedFromLandPrefix: 'movement_speed_from_land:',
  FlySpeedFromLandMultiplier: 'movement_speed_from_land:fly',
  SwimSpeedFromLandMultiplier: 'movement_speed_from_land:swim',
  ClimbSpeedFromLandMultiplier: 'movement_speed_from_land:climb',
  BurrowSpeedFromLandMultiplier: 'movement_speed_from_land:burrow',

// Inside DND35E_DETECT_KEY:
  SenseDetectEvil: 'senses:detect_evil',
  SenseDetectGood: 'senses:detect_good',
  SenseDetectLaw: 'senses:detect_law',
  SenseDetectChaos: 'senses:detect_chaos',
```

#### 1B. `src/rulesets/dnd35e/types/system/effect_system.types.ts` & `src/rulesets/dnd35e/types/stats.types.ts` & `src/rulesets/dnd35e/types/dnd35e_system.types.ts`
1. `DnD35ModifierValueFormulaSchema` (`effect_system.types.ts`) & `StatModifierValueFormula` (`stats.types.ts`):
```ts
  z.object({
    kind: z.literal('ability_modifier'),
    ability: DnD35AbilityIdSchema,
    minZero: z.boolean().default(false),
    multiplier: z.number().optional(),
    /** Optional class track ID whose level caps the resulting modifier (e.g. Duelist Canny Defense). */
    capByClassLevelId: z.string().optional()
  }),
```
2. `DnD35PassiveAuraSchema` (`effect_system.types.ts`):
```ts
  /** Which creatures within radiusFt receive this aura's modifiers/tags (default 'allies'). */
  recipientScope: z.enum(['allies', 'enemies', 'all']).default('allies'),
```
3. `DnD35NextRoundSaveRetrySchema` (`effect_system.types.ts`, reused on both `DnD35ClassFeatureDetailSchema` and `DnD35FeatDefinitionSchema`):
```ts
export const DnD35NextRoundSaveRetrySchema = z.object({
  requiredTagsAny: z.array(z.string())
});
export type DnD35NextRoundSaveRetry = z.infer<typeof DnD35NextRoundSaveRetrySchema>;
```
Add `nextRoundSaveRetry: DnD35NextRoundSaveRetrySchema.optional()` to `DnD35ClassFeatureDetailSchema` and reuse it on `DnD35FeatDefinitionSchema`.

#### 1C. `src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts`
Move hostility check inside the `for (const aura of sourceAuras)` loop:
```ts
    const hostile = sourceId !== entityId && isHostile(state, entityId, sourceId);
    // ... distance check ...
    for (const aura of sourceAuras) {
      const scope = aura.recipientScope ?? 'allies';
      if (scope === 'allies') {
        if (sourceId === entityId && !aura.includeSelf) continue;
        if (hostile) continue;
      } else if (scope === 'enemies') {
        if (sourceId === entityId || !hostile) continue;
      } else {
        if (sourceId === entityId && !aura.includeSelf) continue;
      }
      if (distFt > aura.radiusFt) continue;
      // ... apply aura.modifiers ...
    }
```

#### 1D. `src/rulesets/dnd35e/modifiers/dynamic_formulas.ts`
Export shared `evaluateAbilityModifierFormula`:
```ts
/**
 * Evaluates an `ability_modifier` dynamic value formula with optional min-zero clamp,
 * multiplier, and class-level cap (`capByClassLevelId`, e.g. Duelist Canny Defense).
 */
export function evaluateAbilityModifierFormula(
  formula: Extract<StatModifierValueFormula, { readonly kind: 'ability_modifier' }>,
  abilityScore: number,
  tracks: ReadonlyArray<HitDieTrack>
): number {
  const rawMod = Math.floor((abilityScore - 10) / 2);
  const clamped = formula.minZero ? Math.max(0, rawMod) : rawMod;
  const scaled = Math.trunc(clamped * (formula.multiplier ?? 1));
  if (!formula.capByClassLevelId) return scaled;
  const classCap = tracks.find((t) => t.trackId === formula.capByClassLevelId)?.levels ?? 0;
  return Math.min(scaled, classCap);
}
```
Route both `resolveDynamicModifierValue` (`dynamic_formulas.ts:321`) and `saving_throw_resolver.ts:315` through `evaluateAbilityModifierFormula`.

#### 1E. `src/rulesets/dnd35e/modifiers/dag_helpers.ts`, `dag_resolver.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_spatial_3d.ts`
- `dag_helpers.ts`: add `readonly movementSpeedFromLandMultipliers?: Readonly<Partial<Record<'fly' | 'swim' | 'climb' | 'burrow', number>>> | undefined;` to `DnD35ActorStatDAGInput`.
- `dnd35e_dag_adapter.ts`: scan `combinedRuleOverrides` for `ov.ruleKey.startsWith(DND35E_RULE_KEY.MovementSpeedFromLandPrefix)` where `typeof ov.value === 'number' && ov.value > 0` and `matchesEntityTagCondition`, storing the max multiplier per mode (`fly | swim | climb | burrow`) and passing into `evaluateDnD35ActorStatDAG`.
- `dag_resolver.ts`: for each of `'fly' | 'swim' | 'climb' | 'burrow'`:
  ```ts
  const modeMult =
    mode === 'swim'
      ? Math.max(input.movementSpeedFromLandMultipliers?.swim ?? 0, input.swimSpeedStepUp === true ? 0.5 : 0)
      : (input.movementSpeedFromLandMultipliers?.[mode] ?? 0);
  const derivedFromLand = modeMult > 0 ? Math.floor(landSpeedFt * modeMult) : undefined;
  const baseMode = baseMovement[mode];
  const effectiveBase =
    baseMode !== undefined || derivedFromLand !== undefined
      ? Math.max(baseMode ?? 0, derivedFromLand ?? 0)
      : undefined;
  ```
  Then apply `modeModTotal` and `flyBlockedByArmorOrLoad` (setting `fly = 0` when blocked by heavy/medium armor or load unless `allowFlyInMediumArmorOrLoad`).
- `dnd35e_spatial_3d.ts` (`resolveDnD35eMovementModes`):
  - Read `const derived = dag?.dagResult.derivedMovementSpeedsFt;`.
  - Compute `fly`:
    - If `derived?.fly !== undefined`, start from `derived.fly` (honors exact `landSpeedFt` and armor-block `0`).
    - Else if `canFlyOverride` and `!flyBlocked`, fall back to `Math.max(baseFly, DEFAULT_MAGIC_FLY_SPEED_FT)`.
    - Else `flyBlocked ? 0 : baseFly`.
  - Compute `swim`, `climb`, `burrow` as `Math.max(baseVal, derived?.[mode] ?? 0)` when `derived?.[mode] !== undefined`.

#### 1F. `src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts`
```ts
  const rangedEffectTags: string[] = ['ranged', 'attack:ranged', 'weapon:ranged'];
```

#### 1G. `src/rulesets/dnd35e/combat/saving_throw_resolver.ts`
- In `maybeScheduleNextRoundSaveRetry`: after checking `dndData.feats`, if no feat matched, project self tags (combining `projectDnD35ActorSemanticTags(...)` with active status tags) and check every unlocked class feature detail (`detail.nextRoundSaveRetry`), skipping suppressed features and checking `isActivationConditionMet(detail.activationCondition, activeSelfTags)`. On match, schedule `pendingSaveRetry` with `grantedByFeatId: detail.id`.
- In `processPendingSaveRetryOnTurnStart`: look up display name in `sysContent?.feats?.[id]?.name`, falling back to class `featureDetails[id]?.name`, then `pending.grantedByFeatId`.

#### 1H. `src/rulesets/dnd35e/magic/aura_detection_resolver.ts`
- Define typed `ALIGNMENT_DETECT_SPECS` for `'evil' | 'good' | 'lawful' | 'chaotic'`.
- Update `resolveAlignmentAuraStrength(dnd, targetTags, axis)`:
  - `const auraPoolLevel = dnd.scalingPools?.[`aura_${axis}_effective_level`] ?? 0;`
  - `const divineAuraLevel = clericLevels + auraPoolLevel;`
  - Use Cleric/Paladin/Blackguard aura table when `isOutsiderOrElemental || divineAuraLevel > 0`; restrict Undead table to `axis === 'evil'`.
- Evaluate all active `activeAlignmentAxes` in `executeAuraDetectionSweep`, preserving `detectEvilActive` on `AuraDetectionSweepResult` and adding `activeAlignmentAxes`.

---

### Step 2 — Prestige Class JSON Parity Fixes (+ `rogue.json` / `binder.json`)

| File | Exact Edits |
| --- | --- |
| `arcane_archer.json` | `enhance_arrow_1`: `level_matrix` `1/2/3/4/5` at L1/3/5/7/9 on `attack` & `damage` (`type: 'enhancement'`, `condition: { effectTagsAny: ['weapon:ranged'] }`). `enhance_arrow_2..5`: `milestoneOfFeatureId: 'enhance_arrow_1'`. |
| `assassin.json` | `sneak_attack_1d6`: add `scalingPoolContribution: { poolId: 'sneak_attack_dice', multiplier: 0.5, offset: 0.5, minClassLevel: 1 }`. `sneak_attack_2d6..5d6`: `milestoneOfFeatureId: 'sneak_attack_1d6'`. `save_bonus_against_poison_1..5`: `modifiers: [{ target: 'saves', value: 1..5, type: 'untyped', sameSourceStackKey: 'assassin_poison_save', condition: { effectTagsAny: ['poison'] } }]`. `improved_uncanny_dodge`: `grantedTags: ['feature:improved_uncanny_dodge', 'trait:improved_uncanny_dodge']`. `hide_in_plain_sight_shadow`: `grantedTags: ['feature:hide_in_plain_sight', 'trait:hide_in_plain_sight']`. |
| `blackguard.json` | `aura_of_evil`: `grantedTags: ['aura:evil']` + `scalingPoolContribution: { poolId: 'aura_evil_effective_level', multiplier: 1, offset: 0, minClassLevel: 1 }`. `dark_blessing`: replace flat `value: 2` with `value: 0, valueFormula: { kind: 'ability_modifier', ability: 'cha', minZero: true }`. `detect_good`: at-will `resourcePool` `status_buff` granting `senses:detect_good` (exact `paladin.detect_evil` pattern). `aura_of_despair`: `passiveAura: { auraId: 'blackguard_aura_of_despair', radiusFt: 10, includeSelf: false, recipientScope: 'enemies', modifiers: [{ id: 'aura_of_despair_saves', target: 'saves', value: -2, type: 'untyped' }] }`. `smite_good_1`: add `scalingPoolContribution` (`smite_good_damage_level`, mult 1, offset 0, minClassLevel 2) + `smiteProfile` (`targetTagsAny: ['alignment:good']`, `attackAbility: 'cha'`, `damageScalingSource: 'scaling_pool'`, `damageScalingId: 'smite_good_damage_level'`) + `poolTags: ['pool:smite_good']`. `smite_good_2..3`: additive `resourcePool` (`poolId: 'smite_good'`, `maxBase: 1`, `refreshCycle: 'rest_8h'`, `actionCost: 'free'`, `poolTags: ['pool:smite_good']`). `sneak_attack_1d6`: add `scalingPoolContribution: { poolId: 'sneak_attack_dice', multiplier: 0.3334, offset: -0.3334, minClassLevel: 4 }`. `sneak_attack_2d6..3d6`: `milestoneOfFeatureId: 'sneak_attack_1d6'`. |
| `dragon_disciple.json` | `dd_natural_armor_1`: `level_matrix` `{ "1": 1, "4": 2, "7": 3, "10": 4 }` (`type: 'natural_armor'`, `sameSourceStackKey: 'dragon_disciple_natural_armor'`). `dd_natural_armor_2..3`: `milestoneOfFeatureId: 'dd_natural_armor_1'`. `dd_ability_boost_str_4`: `str +2` untyped. `dd_ability_boost_con_2`: `con +2` untyped. `dd_ability_boost_int_2`: `int +2` untyped. `dd_blindsense_30` / `dd_blindsense_60`: `sense_range:blindsense` `30` / `60` (`sameSourceStackKey: 'dragon_disciple_blindsense'`). `dd_wings`: `grantedTags: ['flight:average']`, `ruleOverrides: [{ id: 'dd_wings_fly_land', ruleKey: 'movement_speed_from_land:fly', value: 1 }]`. `dd_dragon_apotheosis`: `creatureTypeOverride: 'dragon'`, `grantedTags: ['trait:low_light_vision', 'immune:sleep', 'immune:paralysis']`, `modifiers: [str +4, cha +2, sense_range:darkvision +60 (sameSourceStackKey: 'dragon_disciple_darkvision')]`. |
| `duelist.json` | `canny_defense`: replace flat `value: 2` with `value: 0, valueFormula: { kind: 'ability_modifier', ability: 'int', minZero: true, capByClassLevelId: 'duelist' }`, add `'shield:equipped'` to `selfTagsNone`. `grace`: add `'shield:equipped'` to `selfTagsNone`. `improved_reaction_2` / `improved_reaction_4`: `target: 'initiative'`, `value: 2 / 4`, `type: 'untyped'`, `sameSourceStackKey: 'duelist_improved_reaction'`. |
| `dwarven_defender.json` | `dd_ac_bonus_1`: `level_matrix` `{ "1": 1, "4": 2, "7": 3, "10": 4 }` (`target: 'ac'`, `type: 'dodge'`, `sameSourceStackKey: 'dwarven_defender_ac_dodge'`). `dd_ac_bonus_2..4`: `milestoneOfFeatureId: 'dd_ac_bonus_1'`. `uncanny_dodge`: add `grantedTags: ['feature:uncanny_dodge']`. `defensive_stance_1`: `resourcePool` `status_buff` (`+2 str`, `+4 con`, `+2 resistance fort/ref/will`, `+4 dodge ac`, `durationRounds: 3`, `abilityDurationStat: 'con'`, `includeGrantedAbilityModInDuration: true`, `blockedBySelfTagsAny: ['condition:fatigued', 'condition:exhausted']`, `onExpireConditionId: 'fatigued'`, `onExpireDurationRounds: 10`, `grantedTags: ['status:defensive_stance']`). `defensive_stance_2..5`: additive `resourcePool` (`poolId: 'defensive_stance'`, `maxBase: 1`, `refreshCycle: 'rest_8h'`, `actionCost: 'free'`, `poolTags: ['pool:defensive_stance']`). `trap_sense_1..2`: `ref` + `ac` dodge vs `['trap']` (`sameSourceStackKey`). `damage_reduction_3` / `damage_reduction_6`: `damageReduction: { amount: 3 | 6, bypassTags: [] }`. `improved_uncanny_dodge`: `grantedTags: ['feature:improved_uncanny_dodge', 'trait:improved_uncanny_dodge']`. |
| `legendarydreadnought.json` | Migrate `thick_skinned` (`3/-`) & `thick_skinned_2` (`6/-`) from ignored `modifiers: [{ target: 'dr' }]` to canonical `damageReduction: { amount: 3 | 6, bypassTags: [] }`. |
| `mamluk.json` | Migrate `fanaticism` from ignored `target: 'dr'` to `damageReduction: { amount: 2, bypassTags: [] }`. Wire `zealot`: `modifiers: [{ id: 'mamluk_zealot_saves', target: 'saves', value: 2, type: 'untyped', condition: { effectTagsAny: ['mind_affecting', 'sleep', 'paralysis', 'stun', 'death'] } }]`. |
| `righteous_cohort_of_kiri_jolith.json` | `rc_unswerving_honor`: `['immunity:mind_affecting', 'immunity:charm', 'immunity:compulsion', 'immunity:fear']` → `['immune:mind_affecting', 'immune:charms', 'immune:compulsion', 'immune:fear']`. |
| `shadowdancer.json` | `hide_in_plain_sight_shadow`: `grantedTags: ['feature:hide_in_plain_sight', 'trait:hide_in_plain_sight']`. `darkvision_60`: `modifiers: [{ id: 'shadowdancer_darkvision_60', target: 'sense_range:darkvision', value: 60, type: 'untyped', sameSourceStackKey: 'shadowdancer_darkvision' }]`. `evasion`: `grantedTags: ['feature:evasion']`. `improved_evasion`: `grantedTags: ['feature:improved_evasion', 'trait:improved_evasion']`. `improved_uncanny_dodge`: `grantedTags: ['feature:improved_uncanny_dodge', 'trait:improved_uncanny_dodge']`. `defensive_roll`: exact `rogue.defensive_roll` `resourcePool` (`poolId: 'defensive_roll'`, `maxBase: 1`, `refreshCycle: 'rest_8h'`) + `grantedTags: ['feature:defensive_roll']`. `slippery_mind`: `grantedTags: ['feature:slippery_mind', 'trait:slippery_mind']` + `nextRoundSaveRetry: { requiredTagsAny: ['enchantment'] }`. |
| `skullclanhunter.json` | `immunity_disease` → `immune:disease`; `immunity_paralysis` → `immune:paralysis`; `immunity_ability_damage_drain` → `immune:ability_drain`; `immunity_energy_drain` → `immune:energy_drain`; `immunity_undead_fear` → remove inert `immunity:fear_undead` tag (honestly deferred as source-scoped undead fear immunity). |
| `urbansavant.json` | `eyes_of_the_city`: `sense:low_light_vision` → `trait:low_light_vision`. `continuing_education`: `level_matrix` `{ "2": 1, "6": 2, "10": 3 }` on all 11 canonical `skill:knowledge_*` targets (`type: 'untyped'`, `sameSourceStackKey: 'urbansavant_continuing_education_<skill>'`). |
| `rogue.json` & `binder.json` | Add `nextRoundSaveRetry: { requiredTagsAny: ['enchantment'] }` to `rogue.slippery_mind` and `binder.soul_guardian_slippery_mind`. |

---

### Step 3 — Parity Scanner Calibration & Baseline Regeneration

1. `scripts/audit-content-parity/ruleset_checks.ts`:
   - Add `'grantsBonusDomain'`, `'companionUpgradeTags'`, `'domainPowerTradeOption'`, `'nextRoundSaveRetry'` to `directKeys` in `hasGeneralBackingMechanics`.
   - In the class `featureDetails` check loop, recognize `detail['category'] === 'caster_advancement'` as wired when at least one `progression` row with `advancesSpellcasting` references that feature ID.
2. `scripts/audit-content-parity/src_consumer_index.ts`:
   - Add `DND35E_DETECT_KEY.SenseDetectGood`, `DND35E_DETECT_KEY.SenseDetectLaw`, `DND35E_DETECT_KEY.SenseDetectChaos` to `CANONICAL_PROTOCOL_TAGS`.
3. `tests/scripts/audit_content_parity.test.ts`:
   - Update the 2 obsolete negative-calibration assertions (`urbansavant` dead tag → `races/arctic_dwarf` M240; `assassin.improved_uncanny_dodge` likely-id-wired → `items/thieves_tools` M250).
4. Run `bun scripts/audit-content-parity.ts --write` to regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json`.

---

### Step 4 — Explicit Deferred Features Update (`docs/MILESTONES.md`)

Record Milestone 239 completion AND explicitly list every honestly deferred prestige class feature in `docs/MILESTONES.md` (per User Q2):
- **Arcane Archer:** `imbue_arrow`, `seeker_arrow`, `phase_arrow`, `hail_of_arrows`, `arrow_of_death`
- **Blackguard:** `fiendish_servant` (companion summoning/progression)
- **Dragon Disciple:** `dd_claws_and_bite`, `dd_breath_weapon_2d8`, `dd_breath_weapon_4d8`, draconic-heritage energy immunity on `dd_dragon_apotheosis`
- **Duelist:** `enhanced_mobility`, `precise_strike_1d6`, `precise_strike_2d6`, `acrobatic_charge`, `elaborate_parry`, `deflect_arrows_duelist`
- **Dwarven Defender:** `mobile_defense` (stance movement-break + 5-ft step exception)
- **Forest Reeve:** `natures_rejuvenation`
- **Fortune's Friend:** `lucky_strike`
- **Jobber:** `favored_mark`
- **Legendary Dreadnought:** `unstoppable`, `unmovable`
- **Loremaster:** `lore`, `true_lore`
- **Mamluk:** `rally`
- **Ronin:** `banzai_charge`, `infamy`
- **Shadowdancer:** `shadow_illusion`, `shadow_jump_20..160`
- **Skullclan Hunter:** `track_undead`, `immunity_undead_fear` (source-scoped fear immunity), ability-damage half of `immunity_ability_damage_drain`
- **Urban Savant:** `urban_savvy`

---

## 9. Verification Plan (Phase 4)

Run `bash verify.sh` (all 8 stages: `tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`), inspect updated M239 parity report counts, confirm 0 SSOT parity errors, and supply a concrete manual play-test scenario.
