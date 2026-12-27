# Milestone 246 — Implementation Plan (`docs/implementation_plan.md`)

**Milestone:** M246 — Spells (Conjuration, Necromancy, Universal), Conditions, Diseases & Poisons Parity  
**Phase:** Phase 2 — Concrete Solution Space, Schema Stress-Testing & Integration Design  
**Status:** Awaiting User Approval before Phase 3 (Coding)

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

Re-testing each confirmed Phase 1 generalization against exact TypeScript interfaces, Zod schemas, and call flows:

| Generalization | Concrete Code-Level Design | Reuse Contract | Explicit Non-Goals | Still Valid? |
| --- | --- | --- | --- | --- |
| **G1: Tier 1 Condition Semantics (`blocksAttacks`, `causesConfusion`)** | Extend `ConditionFlagDefinition` and `ResolvedActorConditionSemantics` in `src/systems/status/status_condition_semantics.ts` with `blocksAttacks?: boolean` and `causesConfusion?: boolean`; register `calmed: { blocksAttacks: true }`, `pinned: { blocksMovement: true }`, `confused: { causesConfusion: true }` in `DEFAULT_CONDITION_FLAGS`. Bridge D&D 3.5e `can_attack: false`, `can_move: false`, and `confused_behavior: true` ruleOverrides via `dnd35e_ruleset.ts:getActorConditionFlagIds`. | Any ruleset or campaign status/condition declaring `blocksAttacks`, `blocksMovement`, or `causesConfusion` automatically gates `lifecycle.system.ts` (hostile intents), `movement.system.ts`, `ai.system.ts` (confused wandering & calmed non-aggression), and `friendly_fire.ts` (`isActorRecklessOverrideActive`). | Does **not** import D&D 3.5e ruleKeys into Tier 1; does **not** implement D&D's full 4-branch d% Confusion table in Tier 1 (Tier 1 stays random-wandering + reckless friendly-fire override). | **YES** |
| **G2: Tier 1 `RulesetContract.canActorPassSolidObstacle`** | Add optional `canActorPassSolidObstacle?(state: Readonly<GameState>, entityId: EntityId, tileDef: TileDefinition, x: number, y: number, z: number): boolean` on `RulesetContract` (`src/types/ruleset.types.ts`). Invoked in `movement.system.ts:processMoveIntent` inside the `canTraverse` lambda only when `canTraverseTile` returns `false` on an in-bounds solid obstacle tile. Implemented in `dnd35e_ruleset.ts` to allow passing solid non-force/non-lead walls when the actor has `DND35E_RULE_KEY.PhaseDoorActive`, `ethereal_wall_passage`, `planarPhase === 'ethereal'`, or `condition:incorporeal`. | Unlocks solid-wall traversal for *Phase Door*, *Ethereal Jaunt*, incorporeal creatures (Ghosts/Shadows/Wraiths), and modded phasing effects across all maps. | Never bypasses `isInMapBounds`, never bypasses entity occupancy checks, never bypasses force barriers (`tags.includes('force')`) or lead-lined/outer-boundary tiles (`tags.includes('lead')` / `tags.includes('indestructible')`), and never intercepts `bumpTransition` doors for normal actors. | **YES** |
| **G3: Tier 2 `terrain_sculpt` Semantic Tile Fallback** | Add optional `fallbackTileTags: z.array(z.string()).default([])` on `terrain_sculpt` in `spell_system.types.ts`. In `spell_cast_units.ts:case 'terrain_sculpt'`, if `campaign.tiles[unit.targetTileId]` is missing, resolve the first `campaign.tiles` entry whose `tags` match `fallbackTileTags` (or for `sculptMode === 'fill'`, any `!walkable && isSolidObstacle` tile). Also allow `requiredSourceTags: ['walkable']` to match walkable floor tiles so `wall_of_stone` only builds on open floor squares! | Makes `wall_of_stone` (and future terrain-creating spells like *Wall of Iron* or *Move Earth*) work identically across all 5 campaigns regardless of tile naming (`stone_wall` vs `wall` vs `dungeon_wall`). | Does **not** alter existing `stone_shape` (`carve`) or `transmute_rock_to_mud` behavior when `targetTileId` exists in `campaign.tiles`. | **YES** |
| **G4: Tier 2 Declarative `incomingDamageRiders` on `DnD35EffectBundle`** | Add `DnD35IncomingDamageRiderSchema` (`riderId`, `requiredDamageTypes`, `abilityDamage`, `bonusDamageDice`, `bonusDamageType`, `condition`) and `incomingDamageRiders` array to `DnD35EffectBundleSchema` (`effect_system.types.ts`). Evaluated in `dnd35e_damage_processor.ts` whenever net post-mitigation HP damage `> 0` and the incoming damage instance is NOT itself tagged `'incoming_damage_rider'` (cycle guard). | One generic data-driven debuff/vulnerability mechanism powers *Bleed* (`1` Con damage on piercing/slashing hit, bloodless immune), *Amplify Damage* (`+1d6` untyped bonus damage on physical hit), and any future modded vulnerability/bleed curse. | Does **not** trigger when DR or immunity reduces HP damage to `0` (per SRD injury rule); does **not** add a new Tier 1 ECS component or touch Ring-2 save schemas; does **not** recurse on rider-spawned damage. | **YES** |

---

## 2. SPOC & Reuse Table (Step 1 First)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Condition behavioral gating (`blocksAttacks`, `blocksMovement`, `causesConfusion`) | **Extend** `src/systems/status/status_condition_semantics.ts` (`resolveActorConditionSemantics`, `DEFAULT_CONDITION_FLAGS`) + `src/rulesets/dnd35e/dnd35e_ruleset.ts` (`getActorConditionFlagIds`) | `src/systems/lifecycle.system.ts`, `src/systems/movement.system.ts`, `src/systems/ai.system.ts`, `src/systems/combat/friendly_fire.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts` | **Old-Brain Eviction:** Removes duplicated inline `state.campaign.status[e.effectId]?.flags?.confused` checks in `ai.system.ts:554` and `friendly_fire.ts:141`. |
| Solid-wall phase traversal | **Extend** `src/types/ruleset.types.ts` (`canActorPassSolidObstacle`), `src/systems/movement.system.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts` | `movement.system.ts:processMoveIntent` | Prevents spell-specific teleport hacks or hardcoded `phase_door` checks inside Tier 1 movement. |
| Single-action & half-speed budgeting | **Extend** `src/rulesets/dnd35e/cartridge/action_budget_hydration.ts` (`hydrateEntityRoundActionBudget`, `computeActorTacticalLandSpeedFt`) | `dnd35e_turn_budget.ts`, `dnd35e_ruleset.ts`, `shapeshift.ts` | Prevents scattered `condition:slowed` checks; unifies `staggered_to_single_action` and half-speed rounding (min 5 ft). |
| Mind-control authority & attitude | **Extend** `src/rulesets/dnd35e/companions/command_authority_profile.ts` + `src/rulesets/dnd35e/skills/attitude_projection.ts` | Companion command resolution & directed attitude projection | Prevents hardcoded `'dominated'`-only silos; any condition/spell with `mind_controlled: true` works identically. |
| Invisibility concealment negation & stealth outline | **Extend** `src/rulesets/dnd35e/spatial/cover_senses.ts` (`evaluateConcealmentAndSenses`) + `src/rulesets/dnd35e/spatial/stealth_resolver.ts` (`isActorDusted` / outline check) | `combat_exchange_phases.ts`, `dnd35e_ranged_adapter.ts`, `stealth_resolver.ts` | Eliminates gap where `glitterdust` only reduced Hide without negating 50% invisibility concealment in melee/ranged combat. |
| Undispellable curse/effect gate | **Extend** `src/rulesets/dnd35e/magic/spell_cast_units.ts:case 'dispel'` | All `dispel` spells (`dispel_magic`, `greater_dispel_magic`, etc.) | Prevents *Dispel Magic* from illegally stripping *Bestow Curse* or other `effect:undispellable` / `curse:undispellable` effects while `remove_curse` still lifts them. |
| Incoming damage vulnerability/bleed riders | **Extend** `src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts` + `effect_system.types.ts` | All queued damage processing (`processDnD35eDamage`) | Replaces dead tags (`wound:bleed_con_1`) and dead vulnerabilities (`physical_amplified_1d6`) with one live damage-taken SPOC. |
| Planar transit & terrain sculpting | **Extend** `src/rulesets/dnd35e/magic/planar_transit_resolver.ts` (`'plane_shift'`) + `src/rulesets/dnd35e/magic/spell_cast_units.ts` (`terrain_sculpt` tag fallback + `planar_transit`) | `astral_projection`, `dimension_door`, `greater_teleport`, `plane_shift`, `wall_of_stone` | Evicts legacy dead `stat_bundle` stubs in teleport/planar spells and prevents silent `terrain_sculpt` no-ops on non-default wall tile IDs. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Attack / movement / confusion blocking (`calmed`, `pinned`, `confused`) | `if (condId === 'calmed') return false;` | `ruleOverrides` (`can_attack: false`, `can_move: false`, `confused_behavior: true`) bridged into Tier 1 `ResolvedActorConditionSemantics` (`blocksAttacks`, `blocksMovement`, `causesConfusion`) | **YES** |
| Domination authority (`dominated`) | `conditionIds.includes('dominated')` only | `DND35E_RULE_KEY.MindControlled` (`mind_controlled: true`) checked alongside `dominated` | **YES** |
| Slowed single-action + half speed (`slowed`) | `if (condId === 'slowed') speed /= 2;` | `DND35E_RULE_KEY.StaggeredToSingleAction` (`staggered_to_single_action: true`) + `DND35E_RULE_KEY.HalveMovementSpeed` (`halve_movement_speed: true`) | **YES** |
| Wall passage (`phase_door`, `ethereal_jaunt`) | `if (spellId === 'phase_door') passWall = true;` | `DND35E_RULE_KEY.PhaseDoorActive` / tag `ethereal_wall_passage` / `planarPhase === 'ethereal'` / `condition:incorporeal` via `canActorPassSolidObstacle` | **YES** |
| Undispellable curse (`bestow_curse`) | `if (spellId === 'bestow_curse') skipDispel;` | `DND35E_STATUS_TAG.Undispellable` (`effect:undispellable` + `curse:undispellable`) checked on active status `grantedTags` / `spellDef` in `case 'dispel'` | **YES** |
| Invisibility concealment negation (`glitterdust`) | `if (hasStatus('spell:glitterdust')) miss = 0;` | `DND35E_RULE_KEY.NegateInvisibilityConcealment` (`negate_invisibility_concealment: true`) evaluated in `cover_senses.ts`, melee/ranged adapters, and `stealth_resolver.ts` | **YES** |
| On-hit piercing/slashing Con bleed (`bleed`) & physical damage amplification (`amplify_damage`) | `if (hasTag('wound:bleed_con_1')) ...` | `DnD35EffectBundle.incomingDamageRiders` (`requiredDamageTypes`, `abilityDamage`, `bonusDamageDice`, `condition`) evaluated in `dnd35e_damage_processor.ts` | **YES** |
| Permanent stone wall (`wall_of_stone`) | Hardcoded `wall_of_stone` tile spawner | `terrain_sculpt` (`sculptMode: "fill"`, `requiredSourceTags: ["walkable"]`, `targetTileId: "stone_wall"`, `fallbackTileTags: ["stone", "wall"]`) | **YES** |
| Genies (`djinni`, `efreeti`, `janni`) special attacks & Heat/Air Mastery | Hardcoded genie combat branches | Standard `DnD35RaceDefinition`: `movementModes`, `naturalWeapons`, `specialAttacks` (Whirlwind), `traitBundles` (`weaponStrikeRiders` for Efreeti Heat, `passiveAura` for Djinni Air Mastery, `trait:telepathy`), `slaUnlocksByTier`, `defaultEquipment` | **YES** |

*Zero uncached Zod `.parse()` calls in hot loops* — all new Zod fields live in load-time schemas (`effect_system.types.ts`, `spell_system.types.ts`).

---

## 4. Cascading Effects & Dependency Check

- **Downward Dependency Direction (`lint:arch`):**
  - `src/types/ruleset.types.ts` ← `src/systems/movement.system.ts` & `src/rulesets/dnd35e/dnd35e_ruleset.ts` (strictly downward, zero cycles).
  - `src/systems/status/status_condition_semantics.ts` ← `lifecycle.system.ts`, `movement.system.ts`, `ai.system.ts`, `combat/friendly_fire.ts` (all Tier 1; zero Cartridge imports).
  - `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` ← all Tier 2 resolvers (leaf constants).
- **Manifest & Validator Parity:**
  - Add 8 new spell IDs to `src/rulesets/dnd35e/system_content_spell_ids_c_to_h.ts` (`create_food_and_water`, `freezing_fog`) and `src/rulesets/dnd35e/system_content_spell_ids_i_to_z.ts` (`summon_djinni`, `summon_monster_ix`, `summon_natures_ally_iv`, `summon_natures_ally_viii`, `wall_of_stone`, `wall_of_thorns`).
  - Add 3 new genie race IDs (`djinni`, `efreeti`, `janni`) to `src/rulesets/dnd35e/system_content_world_ids.ts` (`RACE_IDS`).
  - Check `scripts/audit-content-parity/src_consumer_index.ts` (if any new protocol keys are defined in `protocol_keys.constants.ts`, verify the consumer index detects their real `src/` consumers automatically).
  - Run `bun run format`, `bun scripts/recompute-primitive-fingerprints.ts`, `bun scripts/prepare-audit-lanes.ts --refresh`, `bun scripts/map-codebase.ts`, and full `./verify.sh`.

---

## 5. Step-by-Step Implementation Plan (with Integration Snippets)

### Step 1 — Tier 1 Console Primitives (`status_condition_semantics.ts`, `ruleset.types.ts`, `lifecycle.system.ts`, `movement.system.ts`, `ai.system.ts`, `friendly_fire.ts`)

1. **`src/systems/status/status_condition_semantics.ts`:**
   - Extend `ConditionFlagDefinition` and `ResolvedActorConditionSemantics`:
     ```ts
     export interface ConditionFlagDefinition {
       readonly skipsTurn?: boolean | undefined;
       readonly blocksActions?: boolean | undefined;
       readonly blocksMovement?: boolean | undefined;
       readonly blocksAttacks?: boolean | undefined;
       readonly causesForcedFlee?: boolean | undefined;
       readonly causesConfusion?: boolean | undefined;
     }
     ```
   - Add to `DEFAULT_CONDITION_FLAGS`:
     ```ts
     calmed: { blocksAttacks: true },
     pinned: { blocksMovement: true },
     confused: { causesConfusion: true },
     ```
   - Project `blocksAttacks` and `causesConfusion` in `resolveActorConditionSemantics` (also honoring `statusDef?.flags?.confused === true` for backward compatibility with campaign `status.json` entries!).
2. **`src/systems/lifecycle.system.ts` (`evaluateActorIntentAffordability`):**
   - Gate offensive intents (`IntentType.MeleeAttack`, `IntentType.FireAimed`) when `semantics.blocksAttacks` is true:
     ```ts
     const isAttackIntent = intent.type === IntentType.MeleeAttack || intent.type === IntentType.FireAimed;
     if (isAttackIntent && semantics.blocksAttacks) {
       return {
         allowed: false,
         headText: 'Calmed',
         reason: 'Active status conditions prevent taking offensive attack actions.'
       };
     }
     ```
3. **`src/systems/ai.system.ts` (`processAITurn`) & `src/systems/combat/friendly_fire.ts` (`isActorRecklessOverrideActive`):**
   - Replace inline `state.campaign.status[e.effectId]?.flags?.confused` checks with `resolveActorConditionSemantics(state, entityId).causesConfusion`.
   - In `ai.system.ts`, after resolving an AI behavior intent, if `condSem.blocksAttacks` and the chosen intent is `MeleeAttack` or `FireAimed` (or a bump-move into a hostile actor), suppress it to `null` (wait) instead of attacking.
4. **`src/types/ruleset.types.ts` & `src/systems/movement.system.ts`:**
   - Add optional hook on `RulesetContract`:
     ```ts
     canActorPassSolidObstacle?(
       state: Readonly<GameState>,
       entityId: EntityId,
       tileDef: TileDefinition,
       x: number,
       y: number,
       z: number
     ): boolean;
     ```
   - In `movement.system.ts:processMoveIntent`:
     ```ts
     const ruleset = getActiveRuleset(state);
     const placement = resolveMovementFootprintPlacement({
       state,
       entityId,
       fromPos: position,
       dx,
       dy,
       targetZ,
       canTraverse: (def, tx, ty) =>
         canTraverseTile(def, movementModes, state, tx, ty, targetZ) ||
         (def !== undefined &&
           ruleset.canActorPassSolidObstacle?.(state, entityId, def, tx, ty, targetZ) === true)
     });
     ```

### Step 2 — Tier 2 Protocol Keys & Zod Schemas (`protocol_keys.constants.ts`, `effect_system.types.ts`, `spell_system.types.ts`)

1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`:**
   - Add to `DND35E_RULE_KEY`:
     - `CanAttack: 'can_attack'`
     - `CanMove: 'can_move'`
     - `ConfusedBehavior: 'confused_behavior'`
     - `MindControlled: 'mind_controlled'`
     - `StaggeredToSingleAction: 'staggered_to_single_action'`
     - `HalveMovementSpeed: 'halve_movement_speed'`
     - `NegateInvisibilityConcealment: 'negate_invisibility_concealment'`
     - `PhaseDoorActive: 'phase_door_active'`
   - Add `DND35E_STATUS_TAG` (or under existing tag constants):
     - `Undispellable: 'effect:undispellable'`
     - `CurseUndispellable: 'curse:undispellable'`
     - `EtherealWallPassage: 'ethereal_wall_passage'`
2. **`src/rulesets/dnd35e/types/system/effect_system.types.ts`:**
   - Add `DnD35IncomingDamageRiderSchema` and attach `incomingDamageRiders: z.array(DnD35IncomingDamageRiderSchema).default([])` to `DnD35EffectBundleSchema`:
     ```ts
     export const DnD35IncomingDamageRiderSchema = z.object({
       riderId: z.string(),
       requiredDamageTypes: z.array(DnD35DamageTypeSchema).default([]),
       requirePhysical: z.boolean().default(false),
       abilityDamage: z
         .object({
           ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
           dice: z.string().default('1'),
           harmKind: z.enum(['damage', 'drain']).default('damage')
         })
         .optional(),
       bonusDamageDice: z.string().optional(),
       bonusDamageType: DnD35DamageTypeSchema.default('untyped'),
       condition: DnD35ModifierTagConditionSchema.optional()
     });
     ```
3. **`src/rulesets/dnd35e/types/system/spell_system.types.ts`:**
   - Add `fallbackTileTags: z.array(z.string()).default([])` to `terrain_sculpt` unit schema.
   - Add `'plane_shift'` to `planar_transit`'s `transitKind` enum.

### Step 3 — Tier 2 Cartridge Resolvers (`dnd35e_ruleset.ts`, `dnd35e_dag_adapter.ts`, `action_budget_hydration.ts`, `command_authority_profile.ts`, `attitude_projection.ts`, `cover_senses.ts`, `stealth_resolver.ts`, `combat_exchange_phases.ts`, `dnd35e_ranged_adapter.ts`, `spell_cast_units.ts`, `planar_transit_resolver.ts`, `dnd35e_damage_processor.ts`, `strike_on_hit_damage.ts`)

1. **`dnd35e_ruleset.ts`:**
   - In `getActorConditionFlagIds(state, entityId)`: also inspect active condition/DAG `ruleOverrides`:
     - `can_attack === false` → push `'calmed'`
     - `can_move === false` → push `'pinned'`
     - `confused_behavior === true` → push `'confused'`
   - Implement `canActorPassSolidObstacle(state, entityId, tileDef, x, y, z)`:
     - Reject if `tileDef.tags` contains `'force'`, `'lead'`, or `'indestructible'` (or `!tileDef.isSolidObstacle && tileDef.walkable === false && (tileDef.hazardKind === 'pit' || tileDef.hazardKind === 'chasm' || tileDef.hazardKind === 'deep_water')` — walls only, not bottomless chasms!).
     - Allow if `dndData.planarPhase === 'ethereal'`, `selfTags.includes('condition:incorporeal')`, `selfTags.includes('ethereal_wall_passage')`, or `ruleOverrides` contains `phase_door_active === true`.
2. **`dnd35e_dag_adapter.ts`:**
   - Compute `canAttack`: `doctrineMod.canAttack && !combinedRuleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.CanAttack && r.value === false)`.
   - Also check `dnd35e_turn_budget.ts` / `evaluateActorIntentAffordability` if needed so `can_attack === false` / `can_move === false` are consistently honored in D&D 3.5e affordability too.
3. **`action_budget_hydration.ts`:**
   - In `hydrateEntityRoundActionBudget`: include `ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.StaggeredToSingleAction && r.value === true)` in `singleActionOnly`.
   - In `computeActorTacticalLandSpeedFt`: halve `armorAdjustedFt` (rounded down to 5-ft increments, minimum `5` ft) when `dagEval?.ruleOverrides` has `halve_movement_speed === true` OR `staggered_to_single_action === true` OR `selfTags.includes('condition:slowed')`.
4. **`command_authority_profile.ts` & `attitude_projection.ts`:**
   - In `command_authority_profile.ts:87`: extend `isDominated` to also check `targetDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.MindControlled && r.value === true)`.
   - In `attitude_projection.ts:160–188`: when an active status/condition declares `ruleOverrides` with `mind_controlled === true` (and matches `sourceEntityId === targetId` when `attitudeAppliesToSourceOnly` is true), treat it as granting `'helpful'` attitude floor even if `attitudeFloor` wasn't duplicated on a modded condition.
5. **`cover_senses.ts`, `stealth_resolver.ts`, `combat_exchange_phases.ts`, `dnd35e_ranged_adapter.ts`:**
   - In `cover_senses.ts:evaluateConcealmentAndSenses`: add optional `invisibilityConcealmentNegated?: boolean` to `options`; when `targetInvisible && options.invisibilityConcealmentNegated`, invisibility yields `0%` concealment (no 50% or 20% miss chance).
   - In `stealth_resolver.ts`: add helper `hasNegateInvisibilityConcealment(state, entityId)` checking `StatusEffects` / `evaluateDnD35eEntityDAG(state, entityId)?.ruleOverrides` for `DND35E_RULE_KEY.NegateInvisibilityConcealment` (`value === true`), and have `isActorDusted` (or stealth checks) treat outlined actors as unable to hide (`canActorEnterStealth` / `canActorMaintainStealth`).
   - In `combat_exchange_phases.ts:122` and `dnd35e_ranged_adapter.ts`: check `DND35E_RULE_KEY.NegateInvisibilityConcealment` on `defenderEval.ruleOverrides` (e.g. *Glitterdust* outlining the invisible defender) AND on `attackerEval.ruleOverrides` (pre-wiring M247 observer sight like *Greater Arcane Sight*), passing `invisibilityConcealmentNegated: true` to `evaluateConcealmentAndSenses` (and zeroing invisibility concealment in ranged combat when negated!).
6. **`spell_cast_units.ts` (`dispel`, `terrain_sculpt`, `planar_transit`):**
   - In `case 'dispel'`: build a helper `isStatusUndispellable(eff, sysContent)` returning `true` when `eff.grantedTags` (or its backing spell's `effectBundle`/`stat_bundle` `grantedTags`) includes `'effect:undispellable'` or `'curse:undispellable'`. Skip undispellable roots during `dispel` (logging a clear message that the curse/effect cannot be dispelled by *Dispel Magic*).
   - In `case 'terrain_sculpt'`:
     - Resolve tile ID via `unit.targetTileId` first; if absent from `nextState.campaign.tiles`, find a matching tile using `unit.fallbackTileTags` (e.g., `!t.walkable && t.isSolidObstacle` preferring tiles tagged with any `fallbackTileTags`).
     - Support `'walkable'` inside `requiredSourceTags` (adding `'walkable'` to `tileTags` when `curDef.walkable && !curDef.isSolidObstacle`) so `wall_of_stone` (`sculptMode: "fill"`) cleanly fills open floor tiles without overwriting existing walls or doors.
   - In `planar_transit_resolver.ts`: handle `transitKind === 'plane_shift'` in `executeDnD35ePlanarTransit` (relocating willing/failed-save targets via long-range transit when a target coordinate is provided, or shifting planar phase when no coordinate is provided, while enforcing `isActorTransitBlocked` / Dimensional Anchor!).
7. **`dnd35e_damage_processor.ts`:**
   - Collect active unsuspended `incomingDamageRiders` from active spell `StatusEffectsComponent` entries (matching `spellDef.effectBundle.incomingDamageRiders` and `unit.effectBundle.incomingDamageRiders`).
   - After `mitigateIncomingDamage`, if `mitigated.finalDamage > 0` and `!inst.tags.includes('incoming_damage_rider')`:
     - For each matching rider (checking `requiredDamageTypes`, `requirePhysical`, and `rider.condition` via `matchesEntityTagCondition`):
       - If `rider.abilityDamage`: apply via `applyAbilityScoreLossesToActor` (honoring living/bloodless `condition` and `CON: null` guard).
       - If `rider.bonusDamageDice`: roll via `evaluateDiceExpression`, add to `bufferableDamage` (or apply direct non-recursive damage), and log cleanly.
8. **`strike_on_hit_damage.ts` (for Efreeti `Heat (Ex)`):**
   - Verify whether `strike_on_hit_damage.ts` already collects `weaponStrikeRiders` from `raceDef.traitBundles`; if not, add a 5-line collection from `sysContent?.races?.[attackerData.raceId]?.traitBundles` so Efreeti's `Heat (Ex)` (`+1d6` fire on melee slam/hit) executes live through the exact same SPOC!

### Step 4 — Update Flagged + Unflagged M246 Condition JSONs (`7` files)

- `conditions/calmed.json`: keep `can_attack: false` (now enforced end-to-end by Tier 1 + Tier 2).
- `conditions/confused.json`: keep `confused_behavior: true` (now enforced end-to-end in AI + friendly-fire).
- `conditions/dominated.json`: keep `mind_controlled: true` (now enforced in command authority + attitude projection).
- `conditions/pinned.json`: keep `can_move: false` (now enforced in `status_condition_semantics` + movement + affordability).
- `conditions/slowed.json`: keep `staggered_to_single_action: true` and add `{ "id": "slowed_half_speed", "ruleKey": "halve_movement_speed", "value": true }` so both single-action and PHB p. 280 half-speed are declarative.
- `conditions/deafened.json`: add PHB p. 307 `-4` Initiative modifier (`{ "id": "deafened_init_pen", "target": "initiative", "value": -4, "type": "untyped" }`).
- `conditions/fascinated.json`: normalize `skill_spot`/`skill_listen` to canonical `skill:spot` / `skill:listen`.

### Step 5 — Update Flagged + Unflagged M246 Spell JSONs (`14` files)

1. `spells/airbubble.json`: replace `breath:water_pocket` with `trait:water_breathing`, `immune:drowning`, `immune:suffocation`.
2. `spells/astral_projection.json`: replace stub `stat_bundle` with `type: "planar_transit"`, `transitKind: "astral_projection"`.
3. `spells/dimension_door.json`: remove dead legacy `stat_bundle` (`mobility:dimension_door`, `dimension_door_active`); keep `dimension_door_transit`.
4. `spells/greater_teleport.json`: replace stub `stat_bundle` with `type: "planar_transit"`, `transitKind: "long_range_teleport"`, `endsCasterTurnAfterTransit: false`.
5. `spells/plane_shift.json`: replace empty stub `stat_bundle` with `type: "planar_transit"`, `transitKind: "plane_shift"`, `endsCasterTurnAfterTransit: false`.
6. `spells/phase_door.json`: keep `phase_door_active: true` and `ethereal_wall_passage` (now actively consumed by `canActorPassSolidObstacle`).
7. `spells/bestow_curse.json`: add `effect:undispellable` alongside `curse:undispellable` (both honored by `case 'dispel'`).
8. `spells/bleed.json`: remove dead `wound:bleed_con_1` and bogus immediate `1d1` `ability_harm`; author `incomingDamageRiders` entry (`requiredDamageTypes: ["piercing", "slashing"]`, `abilityDamage: { ability: "con", dice: "1", harmKind: "damage" }`, `condition: { selfTagsNone: ["type:undead", "type:construct", "type:plant", "type:ooze"] }`).
9. `spells/amplify_damage.json`: replace dead `vulnerabilities: ["physical_amplified_1d6"]` with `incomingDamageRiders` entry (`requirePhysical: true`, `bonusDamageDice: "1d6"`, `bonusDamageType: "untyped"`).
10. `spells/death_ward.json`: remove redundant dead `ruleOverrides` (`immune_death_effects`, `immune_energy_drain`); keep `immunities: ["death_effects", "energy_drain", "negative"]` (already live-projected via `dnd35e_dag_adapter.ts`).
11. `spells/glitterdust.json`: keep `negate_invisibility_concealment: true` (now enforced in melee, ranged, and stealth).
12. `spells/heal_mass.json`: set `aoeShape: "burst"`, `aoeRadiusFt: 15`, and add `curesConditions` unit matching `heal.json` (PHB p. 239).
13. `spells/stinking_cloud.json`: add `condition` unit (`conditionId: "nauseated"`, `targetRole: "area_occupant"`, Fort negates, duration `2` rounds) alongside `spatial_field` (`blocksLoS: true`, `radiusFt: 20`).
14. `spells/ghoul_touch.json`: add 10-ft carrion stench `spatial_field` (`radiusFt: 10`, anchored to paralyzed target) + `condition` (`sickened`, `targetRole: "secondary_enemy"`, Fort negates, living creatures only) per PHB p. 235.
15. `spells/summon_monster_iii.json`: replace legacy `spellResistance: false` with `allowsSpellResistance: false`, remove extraneous `target`, normalize `duration: "1 round/level"`.
16. `spells/heroes_feast.json`: align description text with PHB p. 240 RAW (`immune to poison and fear`, `+1 morale` on attacks and Will saves, `1d8 + 1/2 CL (max +10)` temp HP, cures disease and nausea).

### Step 6 — Author 8 Handoff Spells + 3 SRD Genie Races + Manifest Updates

**8 New Spells (`public/data/rulesets/dnd35e/spells/`):**
1. `wall_of_stone.json` (Conjuration [Creation] [Earth], Clr 5, Drd 6, Sor/Wiz 5, Earth 5, Instantaneous, SR no) — `terrain_sculpt` (`sculptMode: "fill"`, `requiredSourceTags: ["walkable"]`, `targetTileId: "stone_wall"`, `fallbackTileTags: ["stone", "wall"]`, `radiusTiles: 1`).
2. `wall_of_thorns.json` (Conjuration [Creation], Drd 5, Plant 5, 10 min/level, SR no) — `spatial_field` (`fieldType: "wall_of_thorns"`, `radiusFt: 10`, `blocksLoS: true`, `movementCostMultiplier: 4`) + `damage` unit (`area_occupant`, `4d6` piercing / thorn rending on entry).
3. `summon_natures_ally_iv.json` (Conjuration [Summoning], Drd 4, Rgr 4, Animal 4, 1 round/level, SR no) — `summon` pool (`brown_bear`, `dire_wolf`, `giant_eagle`, `unicorn`, `elemental_air`, `elemental_earth`, `elemental_fire`, `elemental_water`, `wolf` `1d3`).
4. `summon_natures_ally_viii.json` (Conjuration [Summoning], Drd 8, Animal 8, 1 round/level, SR no) — `summon` pool (`dire_bear` `1d3`, `elemental_air` `1d3`, `elemental_earth` `1d3`, `elemental_fire` `1d3`, `elemental_water` `1d3`, `unicorn` `1d4+1`).
5. `summon_monster_ix.json` (Conjuration [Summoning], Clr 9, Sor/Wiz 9, 1 round/level, SR no) — `summon` pool (`lantern_archon` `1d4+1`, `unicorn` `1d4+1` celestial, `bearded_devil` `1d4+1`, `vrock` `1d3`, `elemental_air` / `elemental_fire` / `elemental_earth` / `elemental_water` elder).
6. `create_food_and_water.json` (Conjuration [Creation], Clr 3, 24 hours, SR no) — `fluid_spawn` (`water`, depth `2`, radius `1`) + `stat_bundle` (`grantedTags: ["trait:sustenance"]`, `targetRole: "area_occupant"`, `validTargetCategories: ["self", "ally"]`).
7. `freezing_fog.json` (Conjuration [Creation] [Cold], Sor/Wiz 6, 1 min/level, SR no) — `spatial_field` (`fieldType: "freezing_fog"`, `radiusFt: 20`, `blocksLoS: true`, `movementCostMultiplier: 6`, `slipperyBalanceDc: 10`, `triggerSlipOnTurnStart: true`) + `damage` unit (`area_occupant`, `1d6` cold).
8. `summon_djinni.json` (Conjuration [Summoning] [Air], Clr/Sor/Wiz 7 [Brass Dragon Great Wyrm SLA], 1 round/level, SR no) — `summon` pool (`raceId: "djinni"`, `countDice: "1"`).

**3 New SRD Genie Races (`public/data/rulesets/dnd35e/races/`):**
1. `djinni.json` — Large Outsider (`air`, `extraplanar`), 7d8 RHD (all good saves), CG, CR 5, LA +6, `movementModes: { land: 20, fly: 60 }`, NA `+3`, Abilities `18/19/14/14/15/15` (`adjustments +8/+8/+4/+4/+4/+4`), Darkvision 60 ft, Immunity `acid`, Languages `auran, celestial, common, ignan`, 2 Slams `1d8` bludgeoning, Feats `combat_casting, combat_reflexes, dodge`, Racial Bonus Feat `improved_initiative`, Skills per SRD, `traitBundles` (Telepathy 100 ft `trait:telepathy`, Air Mastery `-1` attack/damage penalty aura on airborne foes), `specialAttacks` (Whirlwind Su, DC 20 Ref, `3d6` bludgeoning), `slaUnlocksByTier["7"]` (`invisibility` at-will, `create_food_and_water` 1/day, `create_water` 1/day, `persistent_image` 1/day, `gaseous_form` 1/day, `plane_shift` at-will CL 13).
2. `efreeti.json` — Large Outsider (`fire`, `extraplanar`), 10d8 RHD (all good saves), LE, CR 8, `movementModes: { land: 20, fly: 40 }`, NA `+6`, Abilities `23/17/14/12/15/15` (`adjustments +12/+6/+4/+2/+4/+4`), Darkvision 60 ft, Immunity `fire`, Vulnerability `cold`, Languages `auran, common, ignan, infernal`, 2 Slams `1d8` bludgeoning, Feats `combat_casting, combat_reflexes, dodge, quicken_spell_like_ability`, Racial Bonus Feat `improved_initiative`, Skills per SRD, `traitBundles` (Telepathy 100 ft `trait:telepathy`, Heat Ex `weaponStrikeRiders` `+1d6` fire on melee hit), `slaUnlocksByTier["10"]` (`detect_magic`, `produce_flame`, `pyrotechnics`, `scorching_ray` at-will; `invisibility` 3/day; `enlarge_person`, `reduce_person` 2/day; `wish`, `gaseous_form` 1/day; `plane_shift` at-will CL 13).
3. `janni.json` — Medium Outsider (`native`), `isPlayableRace: true`, 6d8 RHD (all good saves), N, CR 4, LA +5, Favored Class `rogue`, `movementModes: { land: 30, fly: 20 }`, NA `+1`, Abilities `16/15/12/14/15/13` (`adjustments +6/+4/+2/+4/+4/+2`), Darkvision 60 ft, Resistance `fire: 10`, Languages `common, auran, celestial`, `defaultEquipment` (`scimitar` main_hand, `longbow` off_hand/ranged or inventory, `chainmail` body), Feats `combat_reflexes, dodge, mobility`, Racial Bonus Feat `improved_initiative`, Skills per SRD, `traitBundles` (Telepathy 100 ft `trait:telepathy`, Elemental Endurance `trait:elemental_endurance` / environmental adaptation), `slaUnlocksByTier["6"]` (`invisibility` 3/day, `speak_with_animals` 3/day, `enlarge_person` 2/day, `reduce_person` 2/day, `create_food_and_water` 1/day CL 7, `ethereal_jaunt` 1/day, `plane_shift` at-will CL 13).

*(Note: SRD genie SLAs for non-M246 spells not yet authored — `major_creation`, `wind_walk`, `wall_of_fire`, `permanent_image` — will be explicitly recorded as M247/M248 handoffs in `docs/MILESTONES.md` so zero dangling spell references exist!)*

### Step 7 — Wire M236 & M242 Handoff References (`10` JSON files)

- `domains/earth.json`: level `5` `"earthquake"` → `"wall_of_stone"`.
- `domains/plant.json`: level `5` `"control_plants"` → `"wall_of_thorns"`.
- `domains/travel.json`: level `5` `"dimension_door"` → `"teleport"`.
- `domains/animal.json`: level `4` `"hold_animal"` → `"summon_natures_ally_iv"`, level `8` `"animal_shapes"` → `"summon_natures_ally_viii"`.
- `templates/half_celestial.json`: add `"17": [{ "spellId": "summon_monster_ix", "usesPerDay": 1, "casterLevelFormula": "total_hd", "scalingAbility": "cha" }]`.
- `templates/half_fiend.json`: add `"17": [{ "spellId": "summon_monster_ix", "usesPerDay": 1, "casterLevelFormula": "total_hd", "scalingAbility": "cha" }]`.
- `races/dragon_copper.json`: add tier `"10"` (Ancient) `wall_of_stone` (`1/day`).
- `races/dragon_bronze.json`: add `create_food_and_water` (`3/day`) to tier `"6"` (Adult).
- `races/dragon_white.json`: add tier `"8"` (Old) `freezing_fog` (`3/day`).
- `races/dragon_brass.json`: add tier `"12"` (Great Wyrm) `summon_djinni` (`1/day`).

### Step 8 — Authentic Live-Pipeline Parity Tests & Verification (`tests/dnd35e/m246_spells_conditions_afflictions_parity.test.ts`)

Write a comprehensive live-pipeline test suite using real character creation (`applyCharacterCreationToPlayer`), real `castDnD35eSpell`, real `processMoveIntent`, real `evaluateActorIntentAffordability`, real `processAITurn`, real `resolveDnD35eMeleeAttack`, real `processDnD35eDamage`, real `exposeActorToAffliction`, and real `spawnSummonedRaceActor` (zero synthetic `DnD35EntityData` shortcut blobs):
1. **Conditions live gating:** `calmed` blocks player `MeleeAttack`/`FireAimed` and suppresses AI attacks; `pinned` blocks movement; `confused` triggers AI random wandering AND `isActorRecklessOverrideActive`; `dominated` (`mind_controlled`) lifts command authority & attitude; `slowed` enforces `singleActionOnly` AND halves tactical land speed; `deafened` applies `-4` Initiative; `fascinated` applies `-4` Spot/Listen.
2. **Flagged spells live execution:** `airbubble` grants drowning immunity; `astral_projection`, `dimension_door`, `greater_teleport`, and `plane_shift` execute real `planar_transit` (and `dimension_door` ends turn while `greater_teleport` does not); `phase_door` lets caster walk through a solid stone wall while still blocking force walls and map bounds; `bestow_curse` resists *Dispel Magic* while remaining curable via *Remove Curse*; `bleed` inflicts `1` Con damage on piercing/slashing hit (not bludgeoning, and skipped when DR reduces HP damage to `0`); `amplify_damage` adds `+1d6` bonus damage on physical hit; `death_ward` blocks `save_or_die` and `energy_drain`; `glitterdust` negates 50% invisibility concealment to `0%` in melee/ranged combat and blocks Hide.
3. **Spot-check & affliction pipeline:** `heal` + `heal_mass` cure conditions and invert vs undead; `contagion` + `poison` (`spell_poison`) expose targets through `AfflictionBehaviorProfile`; `delay_poison` / `delay_disease` suspend progression; `neutralize_poison` / `remove_disease` / `restoration` / `lesser_restoration` cure/restore (and respect `mummy_rot` curse lock); `stinking_cloud` nauseates occupants; `ghoul_touch` paralyzes target and projects 10-ft stench aura; `heroes_feast` grants temp HP, morale bonuses, and poison/fear immunity.
4. **M236/M242 handoffs & 3 SRD Genies:** `wall_of_stone` sculpts permanent solid wall blocking movement/LoS (with semantic fallback on custom tile IDs); `wall_of_thorns` and `freezing_fog` create active fields + damage/slippery balance DC; `create_food_and_water` spawns water + `trait:sustenance`; `summon_djinni` spawns a real 7 HD Large Outsider Djinni with fly 60 ft, acid immunity, telepathy, and SLAs; `efreeti` deals `+1d6` fire Heat damage on slam hits; `janni` spawns with Chainmail/Scimitar, fire resistance 10, and SLAs; domain spells, template HD-17 SLAs, and dragon tier SLAs all resolve cleanly.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Ordering Trap — `calmed` vs. Bump-to-Attack in `movement.system.ts`:**
   - In roguelike controls, bumping into a hostile entity sends a `MoveIntent` which `movement.system.ts:355` converts into `processMeleeAttackIntent`. If `blocksAttacks` were only checked in `evaluateActorIntentAffordability` for explicit `MeleeAttackIntent`, a calmed player could still bump-attack!
   - **Resolution:** Check `condSemantics.blocksAttacks` right before `processMeleeAttackIntent` at `movement.system.ts:354` (returning a friendly `"Calmed — you cannot bring yourself to attack."` block), AND check it in `lifecycle.system.ts:evaluateActorIntentAffordability` and `ai.system.ts`!
2. **Infinite Recursion Risk — `incomingDamageRiders` in `dnd35e_damage_processor.ts`:**
   - If a rider deals bonus HP damage (like `amplify_damage`'s `+1d6`) by queuing another `DamageComponent` without tagging it, it could re-trigger on the next damage tick.
   - **Resolution:** Apply bonus HP damage directly inside the current damage loop (added to `bufferableDamage` with a combat log line) OR tag any queued rider damage with `'incoming_damage_rider'` and skip all riders when `inst.tags.includes('incoming_damage_rider')`. Adding directly to `bufferableDamage` in the same loop is both simpler and strictly non-recursive.
3. **Door Bump vs. `canActorPassSolidObstacle`:**
   - In `movement.system.ts:286`, closed doors have `bumpTransition: 'open_door'` and `walkable: false`. If a phasing actor passes straight through a closed door, that's actually authentic D&D (*Phase Door* / Ethereal creatures walk straight through closed wooden doors without opening them!). However, map edges (`!isInMapBounds`) and force walls (`tags.includes('force')`) MUST still block!
   - **Resolution:** Explicitly check `!tileDef.tags?.includes('force') && !tileDef.tags?.includes('lead') && !tileDef.tags?.includes('indestructible')` and `tileDef.isSolidObstacle === true` (so pits/chasms/deep water are NEVER treated as "solid walls" for `phase_door`!).
4. **`dnd35e_ruleset.ts:getActorConditionFlagIds` Performance / Recursion Guard:**
   - `getActorConditionFlagIds` is called from `resolveActorConditionSemantics`, which is called during movement, AI, and intent affordability. Calling full `evaluateDnD35eEntityDAG` inside `getActorConditionFlagIds` could risk recursion if DAG ever called `resolveActorConditionSemantics`.
   - **Resolution:** Verify `dnd35e_dag_adapter.ts` does NOT call `resolveActorConditionSemantics` (confirmed earlier — it only inspects `dndData.conditions` and `statusComp`), AND read `collectConditionRuleOverrides(conditions, sysContent?.conditionEffects)` directly (zero DAG recursion, O(conditions) fast path!) plus any active spell status `ruleOverrides` if needed.
5. **Backward Compatibility for Existing Tests & Parity Scanner (`CONTENT_PARITY_REPORT.md`):**
   - Adding `slowed` half-speed or `calmed` attack-gating could affect existing unit tests that didn't expect `slowed` to halve speed or `pinned` to block `MoveIntent`.
   - **Resolution:** Run `bun test` immediately after Steps 1–3 to catch any legacy test expectations early, and run `bun scripts/audit-content-parity.ts` to confirm **0 M246 parity findings** (down from 18) and **0 new findings** introduced by the 8 new spells and 3 new genie races.

---

**STOP HERE — Please review and approve `./docs/implementation_plan.md` before Phase 3 (Coding) begins.**
