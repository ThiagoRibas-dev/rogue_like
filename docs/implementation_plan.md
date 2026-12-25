# Milestone 241 — Non-Dragon Monster Races Parity: Phase 2 Implementation Plan

**Status:** Phase 2 Plan — **Awaiting Explicit User Approval Before Editing Any Code or JSON**  
**Scope:** Complete parity across all **99** Milestone 241 bestiary races (97 non-dragon/non-humanoid races + `wyvern` + M240-deferred `troglodyte`), incorporating all confirmed user decisions:
1. **Generic Tier 1 Console Aura-Anchored Status Primitive** (`ActiveStatusAuraAnchor` + inline `grantedModifiers`) + **Tier 2 Cartridge Declarative Proximity Aura Emitter** (`DnD35ProximityAuraDescriptor`).
2. **D&D 3.5e-Specific Vision Toggle (`gaze_defense` stance group)**: `normal_gaze` / `avert_eyes` (50% gaze avoidance, 50% concealment to gaze-bearers) / `close_eyes` (dynamically applies full D&D 3.5e `blinded` + 100% gaze immunity) paired with **permanent `petrified`** gaze attacks.
3. **All Group B + Group C Monster Specials In-Scope** (since no later milestone in `docs/MILESTONES.md` covers them): Regeneration, Vampire Spawn Fast Healing fix, Scent tracking, Fiend Subtypes (`tanar_ri`, `baatezu`), On-Hit Rider SPOC fixes + `ability_damage`/`ability_drain`/`improved_grab`+Constrict/Extract/`rust_equipment`/`engulf`, multi-hit `rendProfile`, Beholder Antimagic Cone + 10 Eye Rays, Mind Flayer Mind Blast + Extract, Rust Monster Rust, Manticore Ranged Spikes Volley, Vrock Spores + Stunning Screech, Chimera & Iron Golem Breath Weapons, Displacer Beast Displacement.
4. **Full RAW Statblock SLAs** (with At-Will `usesPerDay: 0` support and 22 clean SRD spell JSONs so every RAW statblock validates with zero missing spell IDs).

---

## 1. Phase 2 Checklist Verification (`AGENTS.md`)

### 1.1 Re-Evaluating Generalizations Against Concrete Design

| Primitive | Tier | Reuse Contract | Explicit Non-Goals | Concrete Verdict |
| --- | --- | --- | --- | --- |
| `ActiveStatusAuraAnchor` + `grantedModifiers` on `ActiveStatusEffect` + `status_aura_anchor.ts` | **Tier 1 Console** | Any system (D&D 3.5e, Classic, campaign scripts) can turn *any* normal `ActiveStatusEffect` into a continuous (`lingerRoundsOnExit: 0`) or lingering (`lingerRoundsOnExit: N`, e.g., Bard songs = 5 rds) spatial aura via `applyStatusEffect(..., { auraAnchor, grantedModifiers })`. Automatically drops on exit/anchor-loss on movement steps (`lifecycle.system.ts`), freezes inside & counts down outside on turn ticks (`status_tick.ts`), respects bulk time-skips (`hasPerTurnStatusActivity`), and surfaces in the Status Effects UI bar. | Does **not** know about D&D 3.5e saving throws, AMF suppression, gaze aversion, or 24h save immunity. Does **not** rewrite existing working `dnd35e_passive_aura_helper.ts` or `pool_ability_resolver.ts` in M241. | **Keep at Tier 1 Console** — tiny, pure JSON-serializable, zero ruleset coupling. |
| `DnD35ProximityAuraDescriptor` + `evaluateProximityAuras` | **Tier 2 Cartridge** | Any race, template, class feature, feat, or subtype `DnD35EffectBundle` can emit a spatial proximity aura with optional `saveGate`, standard effect payload (`statusEffectId`, `conditionId`, `lowHdConditionId`, `modifiers`, `grantedTags`, `afflictionId`, `breakOnHitSource`), and 3 persistence modes (`while_in_aura`, `linger_after_exit`, `detached_duration`). Consolidates legacy `template.auraOfMenace` and `trait:aura_of_calm` under one SPOC (`evaluatePeaceAndMenaceAuras` preserved as alias). Directly powers M242 True Dragons' Frightful Presence next milestone. | Does **not** replace `FieldComponent` environmental tile hazards (fire/acid/oil puddles) or spell-cast aura emitters (`spell_aura_resolver.ts`). | **Keep at Tier 2 Cartridge** — eliminates 4 fragmented aura silos. |
| `gaze_defense` Tactical Stance Group (`normal_gaze` / `avert_eyes` / `close_eyes`) | **Tier 2 D&D 3.5e** (reusing Tier 1 `TacticalDoctrineComponent` + `stance.system.ts`) | Reuses `TacticalDoctrineComponent.activeStanceGroups['gaze_defense']` and `toggleConsoleStanceGroup`. In D&D 3.5e DAG (`dnd35e_dag_adapter.ts`), `close_eyes` dynamically injects `'blinded'` into `effectiveConditions` (giving exact SRD `-2 AC`, lost Dex to AC, 50% miss chance, `-4` Search/Str/Dex checks, and `condition:blinded` gaze immunity) without clobbering real blindness in `dndData.conditions`. `avert_eyes` grants `trait:averting_eyes` (50% gaze avoidance + 50% concealment to gaze-bearers). | Explicitly **D&D 3.5e-only** (per User Q2); never exposed in Classic roguelike UI or Tier 1 Console defaults. | **Reuse Tier 1 `stance.system.ts`; wire semantics & UI projection strictly in Tier 2 D&D 3.5e.** |
| `DnD35RegenerationProfile` on `DnD35EffectBundle` | **Tier 2 Cartridge** | Any race, template, or spell bundle declaring `regeneration: { ratePerRound, lethalBypassDamageTagsAny, requireAllBypassTags?, category }` converts non-bypassed incoming damage to `nonlethalDamage` in `dnd35e_damage_processor.ts` and heals `nonlethalDamage` by `ratePerRound` at turn start in `dnd35e_lifecycle_adapter.ts` (even while unconscious). | Does **not** handle severed-limb regrowth tabletop downtime; does **not** alter Tier 1 `naturalHealingPerRound` (which remains for living natural rest/Classic). | **Keep at Tier 2 Cartridge** — reuses existing `nonlethalDamage` & vitality knockout rules. |
| `isEntityInAntimagicZone` + `DnD35AntimagicConeProfile` | **Tier 2 Cartridge** | Single SPOC checking both Tier 1 `FieldComponent` (`fieldType === 'antimagic_field'`) and directional `antimagicCone` emitters (facing vector, `rangeFt`, `halfAngleDeg`, LoS, active toggle). Queried automatically by `dnd35e_dag_adapter.ts`, `spellcasting.ts`/`sla_resolver.ts`, `evaluateProximityAuras`, and `executeLiveDnD35eSpecialAttackUnit`. | Does **not** introduce a separate cone-renderer or Ring-2 worker state; facing direction stores cleanly on `DnD35EntityData.antimagicConeState` (pure scalar `{ active, dirX, dirY }`). | **Keep at Tier 2 Cartridge** — unifies *Antimagic Field* spell and Beholder's 150-ft Antimagic Cone. |
| Extended `OnHitRiderDescriptor` + `DnD35RendProfile` + Extended `DnD35SpecialAttackUnit` | **Tier 2 Cartridge** | Typed strategy map in `resolveNaturalWeaponOnHitRiders` (`ability_damage`, `ability_drain`, `improved_grab`+Constrict/Extract, `rust_equipment` via Tier 1 `durability.system.ts`, `engulf`, `energy_drain`, `paralysis`/`condition`, afflictions); declarative `rendProfile` evaluated at end of full-attack loop in `dnd35e_combat_adapter.ts`; `DnD35SpecialAttackUnit` extended with `castSpellId`/ranged touch/ongoing DoT for Beholder Eye Rays, Mind Blast, and Vrock Spores/Screech. | Does **not** build a full multi-turn tabletop grapple pin-escape submenu beyond live `grappled`/`pinned` + Constrict/Extract triggers; does **not** hardcode monster IDs anywhere. | **Keep at Tier 2 Cartridge** — zero monster-ID branching, 100% moddable in JSON. |

---

### 1.2 SPOC & Reuse Table (with Step-1 Ordering & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit | Action | Call Sites Routed Through It | Bypass / Duplication Prevented & Old-Brain Eviction |
| --- | --- | --- | --- | --- |
| Aura-anchored status tether (`while_in_aura` / `linger_after_exit`) | `src/systems/status/status_aura_anchor.ts` (`isStatusAuraAnchorSatisfied`, `syncActorAuraAnchoredStatuses`) | **Create (Step 1)** | `src/systems/lifecycle.system.ts` (movement step), `src/systems/status/status_tick.ts` (turn tick), `src/systems/status/status_mutation_helpers.ts` (`hasPerTurnStatusActivity`) | Prevents stale continuous buffs/debuffs after walking out of range and avoids duplicating countdown logic per ruleset. |
| Inline status modifiers on `ActiveStatusEffect` | `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts` (`statusComp.activeEffects` loop) | **Extend (Step 1)** | Aura-applied status debuffs/buffs (e.g., Aura of Menace `-2` attack/AC/saves, Bard songs) | Eliminates need to duplicate `campaign.status` entries for every bundle-defined aura modifier. |
| Antimagic zone suppression (radial field + directional cone) | `src/rulesets/dnd35e/magic/antimagic_zone.ts` (`isEntityInAntimagicZone`, `setActorAntimagicConeFacing`) | **Create (Step 1)** | `dnd35e_dag_adapter.ts`, `sla_resolver.ts`, `spell_cast_execution.ts`, `evaluateProximityAuras`, `executeLiveDnD35eSpecialAttackUnit` | **Evicts manual-only `contextOverride.inAntimagicField` blindspot**; ensures *Antimagic Field* spell AND Beholder's 150-ft Antimagic Cone suppress `su`/`sp`/magic identically (including Beholder's own eye rays into its cone!). |
| D&D 3.5e Vision / Gaze defense stance | `src/rulesets/dnd35e/combat/gaze_defense.ts` (`DND35E_GAZE_DEFENSE_STANCE_OPTIONS`, `resolveActorGazeDefenseMode`, `actorEmitsGazeAura`) | **Create (Step 1)** | `dnd35e_dag_adapter.ts`, `dnd35e_ui_hotbar.ts`, `combat_exchange_phases.ts` (`resolveStrikePreAttackContext`), `evaluateProximityAuras` | Prevents clobbering real `blinded` conditions when toggling `close_eyes` on/off; prevents gaze logic from leaking into Classic. |
| Declarative proximity auras & save gating | `src/rulesets/dnd35e/combat/proximity_aura_resolver.ts` (`evaluateProximityAuras`, `collectActorProximityAuras`) | **Create (Step 2) + Evict Old Brain** | `dnd35e_lifecycle_adapter.ts` (turn start & movement step), `invariant_enforcement.ts` (`evaluatePeaceAndMenaceAuras` becomes thin alias) | **Old-Brain Eviction:** Replaces hardcoded 2-source `evaluatePeaceAndMenaceAuras` branching (`template.auraOfMenace` + `trait:aura_of_calm`) and removes fake `bite` contact stench from `troglodyte.json`. |
| Natural weapon on-hit riders + zero-HP touch + Rend | `resolveNaturalWeaponOnHitRiders` (`combat_exchange_phases.ts`), `resolveAttackRoll` (`attack_roll.ts`), `dnd35e_combat_adapter.ts` (full-attack Rend check) | **Extend & Fix (Step 3)** | `combat_exchange_roll_phase.ts`, `strike_on_hit_damage.ts`, `dnd35e_combat_adapter.ts`, all natural-weapon monsters | Fixes 4 existing bugs (`hasActorImmunity`, `resolveActorSavingThrow`, optional save + ability loss, `excludedTargetTagsAny`), routes Improved Grab through `executeDnD35eGrappleAction` and Rust through `durability.system.ts`. |
| Regeneration vs. Fast Healing | `dnd35e_damage_processor.ts`, `dnd35e_lifecycle_adapter.ts`, `collectActorRegenerationProfiles` | **Extend (Step 4) + Evict Old Brain** | `troll.json`, `ogre_mage.json`, `pit_fiend.json`, `vampire_spawn.json` | **Old-Brain Eviction:** Removes broken `natural_healing_per_round` on `vampire_spawn` (→ `fast_healing: 2`) and `ogre_mage` (→ `regeneration`), removes bogus `vulnerabilities: ["fire", "acid"]` on `troll`. |
| Special attacks (Beholder Eye Rays, Mind Blast, Vrock Spores/Screech) & At-Will SLAs | `executeLiveDnD35eSpecialAttackUnit` (`breath_weapon_resolver.ts`), `collectRaceSlaUnlocks` (`races.ts`) | **Extend (Step 5)** | `beholder.json`, `mind_flayer.json`, `vrock.json`, `manticore.json`, all RAW SLA races | Reuses existing `DnD35SpecialAttackUnit` + `sla_resolver.ts` (which already honors `usesPerDay <= 0` as At-Will!). |
| Creature-type & subtype inheritance + Scent tracking | `archetype_resolver.ts`, `dnd35e_dag_adapter.ts`, `living_world_field_skills.ts` (`resolveSurvivalForageOrTrack`) | **Extend (Step 6)** | `subtypes/{tanar_ri,baatezu}.json`, all 15 creature types, all 37 Scent races (`wolf`, `dire_wolf`, `riding_dog`) | Eliminates copy-pasted Demon/Devil immunities/resistances and fixes `dead_tag_no_src_consumer` on `races/wolf`. |

---

### 1.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Continuous / lingering / save-gated auras (Stench, Despair, Fear Aura, Aura of Menace, Petrifying Gaze, Evil Gaze, Bard songs) | `if (raceId === 'troglodyte' \|\| raceId === 'ghast')` or `switch (aura.kind)` | `DnD35EffectBundle.proximityAuras: DnD35ProximityAuraDescriptor[]` with orthogonal fields: spatial envelope, optional `saveGate`, standard payload, `isGazeAttack`, and `persistence: 'while_in_aura' \| 'linger_after_exit' \| 'detached_duration'` → Tier 1 `ActiveStatusAuraAnchor` | **YES** |
| Regeneration (Troll, Ogre Mage, Pit Fiend) | Hardcoded `if (raceId === 'troll')` fire/acid check | `DnD35EffectBundle.regeneration: { ratePerRound, lethalBypassDamageTagsAny, requireAllBypassTags?, category }` | **YES** |
| Ghoul vs. Ghast paralysis elf exemption | `if (raceId === 'ghoul' && isElf)` | `OnHitRiderDescriptor.excludedTargetTagsAny: ["subtype:elf"]` (present on `ghoul`, absent on `ghast`) | **YES** |
| Non-HP contact touches (Shadow Str damage, Rust Monster antennae) | `if (weapon.id === 'incorporeal_touch') hpDmg = 0` | `NaturalWeaponDescriptor.dealsNoHpDamage: true`, `isTouchAttack: true`, `OnHitRiderDescriptor.type: 'ability_damage' \| 'rust_equipment'` with optional `saveType`/`dc` | **YES** |
| Improved Grab, Constrict, Extract, Engulf, Rend | Per-monster grapple/rend switch statements | `OnHitRiderDescriptor.type: 'improved_grab' \| 'engulf'` (`constrictDamageDice`, `extractRequiredHits`, `engulfDamageDice`) + `DnD35EffectBundle.rendProfile` (`requiredNaturalWeaponId`, `minHitsInRoutine`, `damageDice`, `strMultiplier`) | **YES** |
| Beholder Antimagic Cone & 10 Eye Rays | Custom `beholder.ts` AI/combat module | `DnD35EffectBundle.antimagicCone` (`rangeFt: 150, halfAngleDeg: 45`) + `DnD35RaceDefinition.specialAttacks` (`castSpellId`, `requiresRangedTouch: true`, `fixedCasterLevel: 13`, `fixedSaveDc: 18`, `maxRaysPerArc: 3`) | **YES** |
| Vrock Spores & Stunning Screech / Mind Flayer Mind Blast | Hardcoded monster abilities in `lifecycle` | `DnD35RaceDefinition.specialAttacks` (`shape: 'burst' \| 'cone'`, `ongoingDamageDice`/`ongoingDamageRounds`, `excludedTargetTagsAny`, `cooldownRounds`) | **YES** |
| At-Will SLAs | Sentinel `usesPerDay: 999` or separate `atWillSlas` alias field | Canonical `DnD35SlaUnlockEntry.usesPerDay: 0` (already handled as `isUnlimited` in `sla_resolver.ts:79` & `dnd35e_quickcast_model.ts:798`!) | **YES** |

*Hot-loop Zod rule:* Zero uncached `.parse()` calls in turn/movement/DAG/combat loops — all new schemas validate strictly at load/validator boundaries (`dnd35e_validator.ts` / `loader.ts`).

---

### 1.4 Cascading Effects & Dependency Check

- **Downward Dependencies (`lint:arch`):**
  - `src/types/components/actor_components.types.ts` ← pure types only (imports nothing from `systems/` or `rulesets/`).
  - `src/systems/status/status_aura_anchor.ts` ← imports only `core/ecs`, `types/`, `utils/grid` (or distance helper) & `systems/fov` / `systems/status/status_mutation_helpers` — **ZERO imports from `src/rulesets/`**.
  - `src/rulesets/dnd35e/magic/antimagic_zone.ts`, `combat/gaze_defense.ts`, `combat/proximity_aura_resolver.ts` ← strictly inside Tier 2 Cartridge; `dnd35e_dag_adapter.ts` & `dnd35e_lifecycle_adapter.ts` call downward into them without cycles.
- **Save-Schema Compatibility:**
  - `ActiveStatusEffect.auraAnchor` and `ActiveStatusEffect.grantedModifiers` are strictly optional plain-JSON objects/arrays → 100% backwards-compatible with existing saves.
  - `DnD35EntityData.antimagicConeState` (`{ active: boolean; dirX: number; dirY: number }`) and `attachedTentacleTargetId` / `attachedTentacleCount` are strictly optional plain-JSON scalars → 100% backwards-compatible.
  - `save.ts` (`validateTacticalDoctrineComponent`) only rejects undeclared stances when `campaign.stanceGroups` is explicitly provided — verify `gaze_defense` does not fail save validation (either exempt cartridge built-in stance groups or guard cleanly in `validateTacticalDoctrineComponent`!).
- **Existing Test Parity Audit:**
  - `tests/dnd35e/morality_vows/vows_sanctified_invariants.test.tsx`: imports `evaluatePeaceAndMenaceAuras` → keep exported alias delegating straight to `evaluateProximityAuras`.
  - `tests/dnd35e/m222d_bestiary_swarm_livestock.test.ts`: checks `troglodyte`, `ogre_mage`, `vampire_spawn`, `basilisk`, `rust_monster` hydration/registry → verify every assertion stays green (update only if asserting legacy `natural_healing_per_round`).
  - `tests/dnd35e/playtest_conditions_and_rest.test.ts`: tests `ghoul` claw paralysis against a non-elf PC → remains green (human/dwarf still paralyzed; elf now immune!).
- **Registry & Validator Parity:**
  - Register `tanar_ri` & `baatezu` in `SUBTYPE_IDS` (`src/rulesets/dnd35e/system_content_files.ts`).
  - Register `pit_fiend_venom` in `POISON_IDS` (`src/rulesets/dnd35e/system_content_files.ts`).
  - Register the 22 newly authored RAW SRD spells in `src/rulesets/dnd35e/system_content_spell_ids_*.ts`.
  - Update `default` campaign showcase & `docs/MILESTONES.md`, `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md` (via `bun scripts/map-codebase.ts`) in Phase 4.

---

## 2. Step-by-Step Concrete Implementation Blueprint (Code & Schema Snippets)

### Step 1 — Tier 1 Console Primitives & Core Tier 2 Helper SPOCs

#### 1A. Tier 1 `ActiveStatusAuraAnchor` + Inline `grantedModifiers` (`src/types/components/actor_components.types.ts`)
```ts
/** Spatial aura anchor metadata tying an ActiveStatusEffect's lifecycle to an emitter's proximity. */
export interface ActiveStatusAuraAnchor {
  readonly anchorEntityId: EntityId;
  readonly auraId: string;
  readonly radiusFt: number;
  readonly requireAnchorConscious?: boolean | undefined;
  readonly requireLineOfSight?: boolean | undefined;
  readonly requiredAnchorStatusId?: string | undefined;
  /** 0 = pure continuous aura (drops immediately on exit); N > 0 = lingers N rounds after leaving/anchor loss. */
  readonly lingerRoundsOnExit: number;
  /** Remaining linger rounds once anchor condition breaks; cleared if actor re-enters before expiry. */
  readonly exitCountdownRemaining?: number | undefined;
}
```
Add onto `ActiveStatusEffect` (and `ActiveStatusEffectMetadata` in `status_apply.ts`):
```ts
  readonly auraAnchor?: ActiveStatusAuraAnchor | undefined;
  readonly grantedModifiers?: ReadonlyArray<ActiveStatusModifierEntry> | undefined;
```
Extend `StatusEffectExpiryReason` in `src/types/components/actor_components.types.ts`:
```ts
export type StatusEffectExpiryReason = 'duration_elapsed' | 'sight_lost' | 'stance_lost' | 'aura_exited' | 'dispelled';
```

#### 1B. Tier 1 SPOC `src/systems/status/status_aura_anchor.ts`
- `isStatusAuraAnchorSatisfied(state, targetId, anchor)`:
  - Validates anchor entity still exists; if `requireAnchorConscious !== false`, requires anchor `FighterComponent.hp > 0` (and not dead/destroyed).
  - If `requiredAnchorStatusId` is set, verifies anchor's `StatusEffectsComponent` has that active effect.
  - Checks 2D/3D footprint-to-footprint distance (`<= anchor.radiusFt`, using 5 ft/tile consistent with `field.system.ts`).
  - If `requireLineOfSight === true`, checks tile LoS between anchor and target.
- `syncActorAuraAnchoredStatuses(state, movedOrChangedEntityId)`:
  - Scans `movedOrChangedEntityId`'s own aura-anchored statuses AND every other entity's statuses where `eff.auraAnchor?.anchorEntityId === movedOrChangedEntityId`.
  - If anchor is **satisfied**: clears `exitCountdownRemaining` (cancels linger countdown if re-entered!).
  - If anchor is **broken** and `lingerRoundsOnExit === 0`: removes effect immediately and calls `notifyExpiredStatusEffects(..., 'aura_exited')`.
  - If anchor is **broken** and `lingerRoundsOnExit > 0`: arms `exitCountdownRemaining = anchor.lingerRoundsOnExit` (if not already armed) so `status_tick.ts` counts it down per round.
- Hook into:
  - `src/systems/lifecycle.system.ts` (movement step, right beside `syncAnchoredFieldsForEntity(nextState, entityId)`).
  - `src/systems/status/status_tick.ts` (mirrors `sightAnchoredToEntityId` at lines 251–269: while `isStatusAuraAnchorSatisfied` is true, freeze duration/countdown; when broken, decrement `exitCountdownRemaining` or expire immediately with reason `'aura_exited'`).
  - `src/systems/status/status_mutation_helpers.ts` (`hasPerTurnStatusActivity` returns `true` when any effect has `auraAnchor !== undefined`).

#### 1C. Inline `ActiveStatusEffect.grantedModifiers` Projection (`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`)
Inside `for (const activeEffect of statusComp?.activeEffects ?? [])` (lines 800–834):
- Before `if (!statusDef) continue;`, project `activeEffect.grantedModifiers` (if unsuspended and not AMF-suppressed when `origin === 'su' || origin === 'sp'`):
```ts
    if (activeEffect.grantedModifiers && activeEffect.grantedModifiers.length > 0) {
      for (const gm of activeEffect.grantedModifiers) {
        const origin = (gm.origin ?? 'mundane') as StatModifier['origin'];
        if (inAntimagicField && (origin === 'su' || origin === 'sp')) continue;
        extraModifiers.push({
          targetStat: gm.targetStat as StatModifier['targetStat'],
          value: gm.value,
          bonusType: gm.bonusType as StatModifier['bonusType'],
          sourceId: gm.sourceId ?? `status:${activeEffect.effectId}`,
          sourcePath: gm.sourcePath ?? `status:${activeEffect.effectId}/${gm.targetStat}`,
          origin
        });
      }
    }
```

#### 1D. Canonical Tier 2 Antimagic Zone SPOC (`src/rulesets/dnd35e/magic/antimagic_zone.ts`)
- Add `DnD35AntimagicConeProfileSchema` on `DnD35EffectBundleSchema`:
```ts
export const DnD35AntimagicConeProfileSchema = z.object({
  coneId: z.string(),
  name: z.string(),
  rangeFt: z.number().int().positive().default(150),
  halfAngleDeg: z.number().positive().max(90).default(45),
  category: z.enum(['su', 'sp']).default('su'),
  blocksSelfMagicInCone: z.boolean().default(true)
});
```
- Add optional `antimagicConeState?: { readonly active: boolean; readonly dirX: number; readonly dirY: number } | undefined` on `DnD35EntityData`.
- `isEntityInAntimagicZone(state, entityId)`:
  1. Checks `FieldComponent` at `entityId`'s position for `fieldType === 'antimagic_field'`.
  2. Checks every conscious actor with a race/bundle `antimagicCone` whose `antimagicConeState?.active !== false` (default active facing nearest foe or `(1, 0)`): verifies distance `> 0 && <= rangeFt`, dot-product angle `<= halfAngleDeg`, and `has3DLineOfSight`.
- `isTargetInsideEmitterAntimagicCone(state, emitterId, targetId)`: lets a Beholder's own eye rays check whether `targetId` lies inside the Beholder's active Antimagic Cone (`blocksSelfMagicInCone: true` → ray fizzles per SRD!).
- Wire `isEntityInAntimagicZone(state, entityId)` into `dnd35e_dag_adapter.ts:656` (`const inAntimagicField = contextOverride?.inAntimagicField === true || isEntityInAntimagicZone(state, entityId)`), `sla_resolver.ts`, `spell_cast_execution.ts`, `evaluateProximityAuras`, and `executeLiveDnD35eSpecialAttackUnit`.

#### 1E. D&D 3.5e Vision / Gaze Defense Stance Group (`src/rulesets/dnd35e/combat/gaze_defense.ts`)
- Constants in `protocol_keys.constants.ts`:
  - `DND35E_GAZE_DEFENSE_KEY = { StanceGroup: 'gaze_defense', Normal: 'normal_gaze', AvertEyes: 'avert_eyes', CloseEyes: 'close_eyes', TagAvertingEyes: 'trait:averting_eyes', TagEyesClosed: 'trait:eyes_closed', TagGazeAttack: 'trait:gaze_attack' } as const`
- `DND35E_GAZE_DEFENSE_STANCE_OPTIONS: ReadonlyArray<ConsoleStanceGroupOption>`:
  1. `{ groupId: 'gaze_defense', stanceId: 'normal_gaze', label: 'Normal Vision', isDefaultInGroup: true, tooltipText: 'Normal vision (no gaze protection).' }`
  2. `{ groupId: 'gaze_defense', stanceId: 'avert_eyes', label: 'Avert Eyes', grantsSelfTag: 'trait:averting_eyes', tooltipText: 'Avert Eyes (50% chance to avoid gaze attacks; gaze-bearers gain 50% concealment against you).' }`
  3. `{ groupId: 'gaze_defense', stanceId: 'close_eyes', label: 'Close Eyes', grantsSelfTags: ['trait:eyes_closed', 'condition:blinded'], tooltipText: 'Close Eyes (100% immune to gaze attacks; you are Blinded while eyes remain closed).' }`
- Integration:
  - `dnd35e_dag_adapter.ts`: pass `DND35E_GAZE_DEFENSE_STANCE_OPTIONS` into `projectConsoleStanceSelfTags`; when `doctrine?.activeStanceGroups?.['gaze_defense'] === 'close_eyes'`, append `'blinded'` to `effectiveConditions` (if not already present) so all D&D 3.5e `blinded` modifiers, rule overrides (`loses_dex_to_ac`), and 50% attack miss chance apply cleanly!
  - `combat_exchange_phases.ts` (`resolveStrikePreAttackContext`):
    - If attacker has `condition:blinded` (including via `close_eyes`), ensure `concealmentMissChance = Math.max(concealmentMissChance, 50)` (unless attacker has Blindsight within range).
    - If attacker has `trait:averting_eyes` and defender emits an active gaze aura (`actorEmitsGazeAura(state, defenderId)`), set `concealmentMissChance = Math.max(concealmentMissChance, 50)`.
  - `dnd35e_ui_hotbar.ts` (`projectUIStanceModes`): append `DND35E_GAZE_DEFENSE_STANCE_OPTIONS` so the player can toggle Normal Vision / Avert Eyes / Close Eyes directly in the D&D 3.5e Tactical Bar (zero Classic impact).
  - `stance.system.ts` (`validateTacticalDoctrineComponent`): accept built-in cartridge stance groups safely or allow `gaze_defense` when validating D&D 3.5e saves.

---

### Step 2 — Tier 2 Declarative Proximity Aura Emitter (`DnD35ProximityAuraDescriptor` + `evaluateProximityAuras`)

Add `DnD35ProximityAuraDescriptorSchema` to `src/rulesets/dnd35e/types/system/effect_system.types.ts` and attach `proximityAuras: z.array(DnD35ProximityAuraDescriptorSchema).default([])` to `DnD35EffectBundleSchema`:
```ts
export const DnD35ProximityAuraDescriptorSchema = z.object({
  auraId: z.string(),
  name: z.string(),
  radiusFt: z.number().int().positive(),
  category: z.enum(['ex', 'su', 'sp']).default('su'),
  recipientScope: z.enum(['allies', 'enemies', 'all']).default('enemies'),
  includeSelf: z.boolean().default(false),
  requiresLineOfSight: z.boolean().default(false),
  requireAnchorConscious: z.boolean().default(true),
  isGazeAttack: z.boolean().default(false),
  requiredTargetTagsAny: z.array(z.string()).default([]),
  excludedTargetTagsAny: z.array(z.string()).default([]),
  blockedByTargetTagsAny: z.array(z.string()).default([]),
  maxTargetHdBelowSource: z.boolean().default(false),
  saveGate: z.object({
    saveType: z.enum(['fort', 'ref', 'will']),
    dcBase: z.number().int().default(10),
    dcScaling: z.enum(['half_hd', 'full_hd', 'none']).default('half_hd'),
    dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    dcBonus: z.number().int().default(0),
    effectTags: z.array(z.string()).default([]),
    immunityCheckKeys: z.array(z.string()).default([]),
    immunityOnSaveHours: z.number().int().nonnegative().default(24)
  }).optional(),
  persistence: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('while_in_aura') }),
    z.object({ mode: z.literal('linger_after_exit'), lingerRounds: z.number().int().positive() }),
    z.object({
      mode: z.literal('detached_duration'),
      durationRounds: z.number().int().positive().optional(),
      durationDice: z.string().optional(),
      durationHours: z.number().int().positive().optional(),
      isPermanent: z.boolean().default(false)
    })
  ]),
  payload: z.object({
    statusEffectId: z.string().optional(),
    conditionId: DnD35ConditionIdSchema.optional(),
    lowHdConditionId: DnD35ConditionIdSchema.optional(),
    lowHdMaxThreshold: z.number().int().positive().optional(),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
    grantedTags: z.array(z.string()).default([]),
    afflictionId: z.string().optional(),
    polarity: z.enum(['buff', 'debuff', 'neutral']).default('debuff'),
    breakOnHitSource: z.boolean().default(false)
  })
});
```
Create `src/rulesets/dnd35e/combat/proximity_aura_resolver.ts`:
- `collectActorProximityAuras(state, sourceId, sourceDag)`: collects `proximityAuras` from active race, template, class feature, feat, and subtype `traitBundles` (skipping AMF-suppressed `su`/`sp` auras via `isEntityInAntimagicZone`), PLUS projects legacy `template.auraOfMenace` and `trait:aura_of_calm` into the exact same normalized descriptor shape!
- `evaluateProximityAuras(state, actorId, options?)`:
  - Checks both auras emitted BY `actorId` onto nearby targets AND auras emitted BY nearby sources onto `actorId`.
  - Evaluates spatial radius, `requiresLineOfSight`, `recipientScope`, `requiredTargetTagsAny`, `excludedTargetTagsAny`, `blockedByTargetTagsAny`, `maxTargetHdBelowSource`.
  - If `isGazeAttack`: skips targets with `condition:blinded` / `trait:sightless`; if target has `trait:averting_eyes`, rolls 50% avoidance (`rng.getUniform() < 0.5`) — logs `[Avert Eyes]` avoidance and skips save for that round.
  - If `saveGate`: checks `auraImmunityUntilTurnBySource[key] > state.globalTurn`, `hasActorImmunity`, Con-null Fort immunity (`con.base === null`), computes formula DC (`dcBase + hdPart + abilityMod + dcBonus + AbilityFocus`), calls `resolveActorSavingThrow`, and on save writes `globalTurn + immunityOnSaveHours * 600` (pruning stale keys `<= globalTurn`).
  - Applies payload:
    - `while_in_aura` → `applyStatusEffect` with `auraAnchor: { ..., lingerRoundsOnExit: 0 }` and inline `grantedModifiers`.
    - `linger_after_exit` → `applyStatusEffect` with `auraAnchor: { ..., lingerRoundsOnExit: persistence.lingerRounds }`.
    - `detached_duration` → standard timed/permanent `applyStatusEffect` (plus `linkedConditionId` + `applyConditionWithEscalation` for conditions like `sickened`/`paralyzed`/`panicked`/`petrified`, and `breakOnHitSourceEntityId` when `breakOnHitSource: true`).
- Wire `evaluateProximityAuras` into `dnd35e_lifecycle_adapter.ts` (turn start & movement step), and turn `evaluatePeaceAndMenaceAuras` in `invariant_enforcement.ts` into a thin backwards-compatible alias!

---

### Step 3 — Natural Weapons, On-Hit Rider SPOC Fixes & Combat Specials (Group B + Group C)

1. **`NaturalWeaponDescriptorSchema` (`src/rulesets/dnd35e/types/system/base_system.types.ts`):**
   - Add optional: `isTouchAttack?: boolean`, `dealsNoHpDamage?: boolean`, `isRanged?: boolean`, `rangeIncrementFt?: number`, `volleyPoolId?: string`.
   - Propagate `isTouchAttack`, `dealsNoHpDamage`, `isRanged`, `rangeIncrementFt` in `attack_routine.ts` (`DnD35ResolvedStrikeProfile`).
   - In `attack_roll.ts`: accept `dealsNoHpDamage?: boolean`; when `true` (or `weaponDice === '0'`), return `totalDamage: 0, baseMultipliedDamage: 0` cleanly (skipping the `Math.max(1, ...)` clamp).
   - In `strike_on_hit_damage.ts`: skip queueing a `DamageInstance` when `strike.dealsNoHpDamage === true && multipliedBaseDamage === 0`.
2. **`OnHitRiderDescriptorSchema` (`base_system.types.ts`) & `resolveNaturalWeaponOnHitRiders` (`combat_exchange_phases.ts`):**
   - Extend `type` enum with `'ability_damage' | 'ability_drain' | 'improved_grab' | 'rust_equipment' | 'engulf'`.
   - Make `saveType` and `dc` `.optional()`.
   - Add optional: `excludedTargetTagsAny`, `attackerTempHpGain`, `constrictDamageDice`, `constrictDamageType`, `singleLimbPenalty`, `maxTargetSizeDelta`, `extractOnFullAttach`, `extractRequiredHits`, `engulfDamageDice`, `engulfDamageType`, `engulfConditionId`.
   - Fix all 4 bugs in `resolveNaturalWeaponOnHitRiders`:
     - Enforce `requiredTargetTagsAny` and `excludedTargetTagsAny` (so `ghoul` paralysis skips `subtype:elf` while `ghast` paralysis hits elves!).
     - Replace raw `defenderData.immunities.includes(...)` with `hasActorImmunity(defenderData.immunities, defenderSelfTags, ...)` (pass `defenderSelfTags` into `resolveNaturalWeaponOnHitRiders`).
     - Replace bare `resolveSavingThrow` with canonical `resolveActorSavingThrow` (incorporating conditional Dwarf/Halfling/item save bonuses, Mettle, rerolls).
     - Handle no-save riders (`saveType === undefined`) cleanly (Shadow `1d6` Str damage, Stirge `1d4` Con blood drain, Improved Grab opposed grapple).
   - Dispatch rider payloads via typed strategy map (`Record<OnHitRiderType, HandlerFn>`):
     - `ability_damage` / `ability_drain`: calls `applyDnD35eAbilityLossToActor` + grants optional `attackerTempHpGain` (`Math.max(curTempHp, gain)` per SRD temp HP stacking — Wraith +5 temp HP, Wight/Vampire Spawn +5 temp HP on Energy Drain!).
     - `improved_grab`: checks target size `<= attackerSize + (maxTargetSizeDelta ?? 0)`, calls existing `executeDnD35eGrappleAction({ bypassesTouchAttack: true, singleLimbImprovedGrab: rider.singleLimbPenalty })`; on grapple success:
       - If `constrictDamageDice`, queues automatic constrict damage (`constrictDamageDice + Str bonus`)!
       - If `extractOnFullAttach`, increments attacker's `attachedTentacleCount` on `defenderId`; when count reaches `extractRequiredHits` (4 for Mind Flayer) or on subsequent maintained grapple, executes **Extract** (fatal brain extraction / massive lethal damage on living creatures with brains!).
     - `rust_equipment`: inspects defender's equipped metallic armor, shield, or weapon (checking material tags `iron`/`steel`/`metal`/`mithral`/`adamantine`/`cold_iron`/`silver`). Nonmagical unattended/normal metal fails automatically or attended/magical metal gets Ref save (`resolveActorSavingThrow`, DC 17); on failure, marks the item ruined (`hp: 0, ruined: true`) via `durability.system.ts` and unequips it cleanly!
     - `engulf`: Ref save (`resolveActorSavingThrow`, DC 13); on failure, pulls target into attacker's footprint, applies `pinned` + queues `engulfDamageDice` (`1d6` acid) + fires secondary paralysis save (`cube_paralysis`, DC 20).
3. **Declarative Multi-Hit `DnD35RendProfileSchema` (`effect_system.types.ts` + `dnd35e_combat_adapter.ts`):**
   - `rendProfile?: { requiredNaturalWeaponId: string; minHitsInRoutine: number; damageDice: string; strMultiplier: number; damageType: DnD35DamageType; label?: string }` on `DnD35EffectBundleSchema`.
   - In `dnd35e_combat_adapter.ts` full-attack loop: track `hitsByNaturalWeaponId` across strikes against `defenderId`; after loop (while defender still alive), evaluate any active `rendProfile` on attacker's race/template bundles — if `hits >= minHitsInRoutine`, apply automatic Rend damage (`damageDice + floor(strMod * strMultiplier)`).

---

### Step 4 — Declarative Regeneration & Fast Healing Fix

- Add `DnD35RegenerationProfileSchema` on `DnD35EffectBundleSchema`:
```ts
export const DnD35RegenerationProfileSchema = z.object({
  ratePerRound: z.number().int().positive(),
  lethalBypassDamageTagsAny: z.array(z.string()).min(1),
  requireAllBypassTags: z.boolean().default(false),
  category: z.enum(['ex', 'su']).default('ex')
});
```
- `collectActorRegenerationProfiles(state, entityId, dag)` (respecting AMF suppression when `category === 'su'`).
- In `src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts`: before subtracting lethal HP from `fighter.hp`, if actor has active regeneration and the incoming damage instance tags do NOT satisfy `lethalBypassDamageTagsAny` (and damage is not untyped/starvation/suffocation/death-effect), route `finalDamage` into `dndData.nonlethalDamage` instead of `fighter.hp`, re-evaluate vitality status (`staggered` when `nonlethal === hp`, `unconscious` when `nonlethal > hp`), and log `[Regeneration: converted X damage to nonlethal]`.
- In `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`: right next to `fast_healing` (lines 421–451), heal `nonlethalDamage` by `max(ratePerRound)` each turn (even when unconscious, as long as `fighter.hp > -10` / not dead).
- Fix `vampire_spawn.json` (`natural_healing_per_round: 2` → `fast_healing: 2`), `troll.json` (remove `vulnerabilities: ["fire", "acid"]`, add `regeneration` 5 bypassed by `fire`/`acid`), `ogre_mage.json` (replace `natural_healing_per_round: 5` with `regeneration` 5 bypassed by `fire`/`acid`), `pit_fiend.json` (add `regeneration` 5 bypassed by `good`).

---

### Step 5 — Monster Special Attacks (`Beholder`, `Mind Flayer`, `Vrock`, `Manticore`) & At-Will RAW SLAs

1. **Extend `DnD35SpecialAttackUnitSchema` (`effect_system.types.ts`) & `DnD35RaceDefinitionSchema` (`creature_system.types.ts`):**
   - Add `specialAttacks: z.array(DnD35SpecialAttackUnitSchema).default([])` to `DnD35RaceDefinitionSchema` and `DnD35EffectBundleSchema`.
   - Extend `DnD35SpecialAttackUnitSchema` with optional fields:
     - `category: z.enum(['ex', 'su', 'sp']).default('su')`
     - `castSpellId?: string`, `fixedCasterLevel?: number`, `fixedSaveDc?: number`, `requiresRangedTouch?: boolean`, `arcGroupId?: string`, `maxUsesPerRoundInArc?: number` (for **Beholder's 10 Eye Rays**: CL 13, DC 18, 150-ft ranged touch, max 3 rays per arc, blocked inside own Antimagic Cone via `isTargetInsideEmitterAntimagicCone`!).
     - `ongoingDamageDice?: string`, `ongoingDamageRounds?: number`, `ongoingDamageType?: DnD35DamageType` (for **Vrock's Spores**: 5-ft burst 1d8 + ongoing 1d2/rd for 10 rounds!).
     - `excludedTargetTagsAny?: string[]` (for **Vrock's Stunning Screech** exempting `subtype:tanar_ri`).
     - `cooldownRounds?: number`.
   - Update `executeLiveDnD35eSpecialAttackUnit` (`breath_weapon_resolver.ts`) to honor `isEntityInAntimagicZone` / `isTargetInsideEmitterAntimagicCone`, `excludedTargetTagsAny`, `hasActorImmunity`, ranged touch attack roll (`requiresRangedTouch`), `castSpellId` dispatch via `executeCastSlaSpell`, and `ongoingDamageDice` status DoT application.
2. **At-Will SLAs (`usesPerDay: 0`):**
   - Relax `DnD35SlaUnlockEntrySchema.usesPerDay` (`creature_system.types.ts:92`) from `positive()` to `nonnegative()` (`0` = At-Will).
   - Update `collectRaceSlaUnlocks` (`races.ts:512`), `templates.ts:295,312`, and `sla_scaling.ts:151` with helper `mergeSlaUsesPerDay(prev, next)`: if either is `0` (At-Will), return `0`; otherwise `Math.max(prev, next)`.
3. **Author the 22 Missing SRD Spells for Full RAW Statblocks (Zero Hollow Shells!):**
   - Author clean, mechanically executable SRD JSONs in `public/data/rulesets/dnd35e/spells/` (registered in `system_content_spell_ids_*.ts`) using 100% existing `SpellEffectUnit` primitives:
     - *Charm/Compulsion/Mind:* `charm_monster`, `dominate_monster`, `insanity`, `mass_hold_monster`, `scare`, `suggestion`.
     - *Detection/Divination/Light:* `continual_flame`, `detect_chaos`, `detect_evil`, `detect_good`, `detect_law`, `true_seeing`.
     - *Buff/Aura/Utility/Transit:* `heroism`, `levitate`, `plane_shift`, `teleport`, `telekinesis`, `unholy_aura`, `unholy_blight`.
     - *Illusion/Transmutation:* `persistent_image`, `project_image`, `polymorph` (authored with genuine `SpellEffectUnit` status/tag/form effects so Beholder/Ogre Mage/Pit Fiend/Balor/Marilith/Nightwalker/Mind Flayer RAW SLAs execute and validate cleanly; noted in `docs/MILESTONES.md` M246–M249 for deeper spell-tier polish if desired).
   - Wire exact RAW statblock SLAs (`at-will = 0`, `3/day`, `1/day`, exact SRD CL) on: `pit_fiend`, `balor`, `marilith`, `bearded_devil`, `dretch`, `vrock`, `lantern_archon`, `ogre_mage`, `unicorn`, `pegasus`, `mind_flayer`, `nightwalker`, `aasimar`, `tiefling`.

---

### Step 6 — Fiend Subtypes, Creature-Type/Subtype Hydration, Scent Tracking & All Remaining Tier 3 Bestiary JSON Updates

1. **Fiend Subtypes & Poison:**
   - Create `public/data/rulesets/dnd35e/subtypes/tanar_ri.json` (immunities: `electricity`, `poison`; `energyResistances: { acid: 10, cold: 10, fire: 10 }`; `grantedTags: ['subtype:tanar_ri', 'trait:telepathy']`).
   - Create `public/data/rulesets/dnd35e/subtypes/baatezu.json` (immunities: `fire`, `poison`; `energyResistances: { acid: 10, cold: 10 }`; `grantedTags: ['subtype:baatezu', 'trait:see_in_darkness', 'trait:telepathy']`).
   - Add `energyResistances: z.record(z.string(), z.number().int().nonnegative()).default({})` on `DnD35SubtypeDefinitionSchema` (`creature_system.types.ts:473`), merge subtype `energyResistances` + `traitBundles[].energyResistances` in BOTH `archetype_resolver.ts` and `dnd35e_dag_adapter.ts`, and merge `creatureTypeDef.immunities` in `archetype_resolver.ts`.
   - Register `'tanar_ri'` and `'baatezu'` in `SUBTYPE_IDS` (`src/rulesets/dnd35e/system_content_files.ts`).
   - Create `public/data/rulesets/dnd35e/poisons/pit_fiend_venom.json` (Injury, Fort DC 27, Initial 1d6 Con, Secondary Death) and register in `POISON_IDS`.
2. **Scent Tracking Fix (Automated Parity Finding #1 → 0):**
   - Add `DND35E_TRACKING_TAG = { Scent: 'tracking:scent' } as const` in `protocol_keys.constants.ts`.
   - In `resolveSurvivalForageOrTrack` (`living_world_field_skills.ts:192-204`): when `mode === 'track'` and actor has Scent (`(dag.dndData.senses?.scentRangeFt ?? 0) > 0 || dag.selfTags.includes('trait:scent')`), push `DND35E_TRACKING_TAG.Scent` onto `effectTags`.
   - Add `+4` racial scent-tracking conditional modifier to `dire_wolf.json` and `riding_dog.json` (matching `wolf.json`).
3. **Full Tier 3 Bestiary JSON Updates Across M241 Roster:**
   - `troglodyte.json`: Remove fake `bite` contact stench rider; add 30-ft Stench `proximityAuras` (Fort DC 13, `sickened` 10 rds, `poison`, exempts `race:troglodyte`, 24h save immunity).
   - `ghoul.json`: Add `excludedTargetTagsAny: ["subtype:elf"]` on bite & claw paralysis riders.
   - `ghast.json`: Add 10-ft Stench `proximityAuras` (Fort DC 15, `sickened` `1d6+4` min), `ghoul_fever` (DC 15) on bite, `ghast_paralysis` (DC 15, affects elves!) on claws.
   - `mummy.json`: Add 30-ft Despair `proximityAuras` (Will DC 16, `paralyzed` `1d4` rds, LoS, `fear`/`mind_affecting`/`su`, 24h immunity).
   - `basilisk.json` & `medusa.json`: Add 30-ft Petrifying Gaze `proximityAuras` (`isGazeAttack: true`, `requiresLineOfSight: true`, Fort DC 13 / DC 15, permanent `petrified`, `immunityOnSaveHours: 0`).
   - `nightwalker.json`: Add 30-ft Evil Gaze `proximityAuras` (`isGazeAttack: true`, Will DC 24, `paralyzed` `1d8` rds) + full RAW SLAs.
   - `lantern_archon.json`: Add 20-ft Aura of Menace `proximityAuras` (Will DC 13, `-2` attack/AC/saves, 24h, `breakOnHitSource: true`) + ranged touch `light_ray` (30 ft) + RAW At-Will SLAs (`aid`, `continual_flame`, `detect_evil`, `greater_teleport`).
   - `shadow.json`: `incorporeal_touch` (`isTouchAttack: true`, `dealsNoHpDamage: true`, `damageDice: "0"`, no-save `1d6` Str `ability_damage` rider).
   - `wraith.json`: `incorporeal_touch` (`isTouchAttack: true`, `1d4` negative + Fort DC 14 `1d6` Con `ability_drain` rider + `attackerTempHpGain: 5`).
   - `stirge.json`: `touch_proboscis` (`isTouchAttack: true`, `dealsNoHpDamage: true`, `1d4` Con `ability_damage` blood-drain rider).
   - `wight.json` & `vampire_spawn.json`: Add `attackerTempHpGain: 5` on energy drain riders; fix `vampire_spawn` `fast_healing: 2`.
   - `viper.json`: Add `black_adder_venom` injury poison rider on `bite`.
   - `troll.json`: Remove bogus `vulnerabilities: ["fire", "acid"]`, add Regeneration 5 (`fire`/`acid` bypass) + Rend (`2+` claw hits → `2d6 + 1.5×Str` slashing).
   - `ogre_mage.json`: Replace `natural_healing_per_round: 5` with Regeneration 5 (`fire`/`acid` bypass) + RAW SLAs (`darkness`/`invisibility` At-Will, `charm_person`/`cone_of_cold`/`gaseous_form`/`polymorph`/`sleep` 1/day).
   - `pit_fiend.json`: Inherit `baatezu`, add 20-ft Fear Aura (Will DC 27), Regeneration 5 (`good` bypass), `devil_chills` (DC 27) + `pit_fiend_venom` (DC 27) on bite, Constrict/Improved Grab on `tail_slap`, and RAW SLAs.
   - `balor.json`, `marilith.json`, `dretch.json`, `vrock.json`, `bearded_devil.json`: Inherit `tanar_ri` / `baatezu`, wire RAW SLAs, add `vrock` Spores & Stunning Screech `specialAttacks`, add `marilith` Constrict on `tail_slam`.
   - `beholder.json`: Add 150-ft directional `antimagicCone` + 10 Eye Rays `specialAttacks` (CL 13, DC 18, 150-ft ranged touch, 3 rays/arc).
   - `mind_flayer.json`: Add Mind Blast (60-ft cone Will DC 17 `stunned` `3d4` rds) + Tentacle Improved Grab & Extract + RAW SLAs (`charm_monster`, `detect_thoughts`, `levitate`, `plane_shift`, `suggestion`, `astral_projection`).
   - `rust_monster.json`: `antennae` (`isTouchAttack: true`, `dealsNoHpDamage: true`, `rust_equipment` Ref DC 17 rider).
   - `constrictor_snake.json`, `bulette.json`, `owlbear.json`: Add `improved_grab` (+ `constrictDamageDice: "1d3"` on `constrictor_snake`).
   - `gelatinous_cube.json`: Add `engulf` rider (Ref DC 13, `1d6` acid + `pinned` + `cube_paralysis`).
   - `manticore.json`: Set `spikes` as `isRanged: true`, `rangeIncrementFt: 180`, 24/day volley pool.
   - `chimera.json` & `iron_golem.json`: Add SRD `breathWeapons` (20-ft fire cone 3d8 Ref DC 17; 10-ft poisonous gas cloud Fort DC 19).
   - `displacer_beast.json`: Add Displacement (`miss_chance: 50`, `type: "concealment"`, `origin: "su"`).
   - `elemental_fire.json`: Remove legacy `energyResistances: { fire: 100 }`.
   - `aasimar.json`, `tiefling.json`, `unicorn.json`, `pegasus.json`: Wire RAW SLAs (`daylight` 1/day; `darkness` 1/day; `detect_evil` At-Will + `cure_light_wounds` 3/day + `cure_moderate_wounds`/`neutralize_poison`/`greater_teleport` 1/day; `detect_good`/`detect_evil` At-Will).

---

## 3. Authentic Live-Pipeline Test Strategy (`tests/dnd35e/m241_non_dragon_monster_races_parity.test.ts`)

All integration tests spawn real actors through `createLiveDnD35eActor` / `spawnEntityFromArchetype`, real equipment, real movement steps (`lifecycle.system.ts`), real turn ticks (`status_tick.ts` & `onDnD35eActorTurnStart`), and real combat exchanges (`resolveDnD35eMeleeAttack`):
1. **Tier 1 `ActiveStatusAuraAnchor` Lifecycle:** Continuous aura (`lingerRoundsOnExit: 0`) applies on entry and **drops immediately on movement step exit**; lingering aura (`lingerRoundsOnExit: 5`, e.g., Bard song model) freezes while inside, counts down 5 rounds after leaving, and resets countdown if re-entering before expiry; inline `grantedModifiers` project into live DAG.
2. **Tier 2 Proximity Auras + Vision Toggle (`gaze_defense`):**
   - `troglodyte` 30-ft Stench (Fort DC 13, `sickened` 10 rds, 24h save immunity, exempts Troglodytes) & `ghast` 10-ft Stench (living only, undead immune) & `mummy` Despair (LoS-gated) & `pit_fiend` Fear Aura (exempts `subtype:baatezu`) & `lantern_archon` Aura of Menace (`-2` attack/AC/saves, breaks on hitting Archon).
   - `basilisk` / `medusa` Petrifying Gaze: normal vision fails → permanent `petrified`; `avert_eyes` grants 50% gaze avoidance + 50% concealment to gaze-bearer; `close_eyes` dynamically applies full D&D 3.5e `blinded` (`-2 AC`, lost Dex, 50% miss chance) + 100% gaze immunity, and switching back to `normal_gaze` clears stance-blindness without clearing real spell blindness.
3. **Regeneration & Fast Healing:**
   - `vampire_spawn` heals 2 HP/round at turn start (undead no longer blocked!).
   - `troll` converts slashing/bludgeoning damage to `nonlethalDamage` (falls unconscious when `nonlethal > hp`, heals 5 nonlethal/round while unconscious), takes **normal 1× lethal damage** from fire/acid (not 1.5×!).
   - `pit_fiend` converts non-good damage to nonlethal and takes lethal damage from `good`-aligned attacks.
4. **On-Hit Rider SPOC Fixes & Group C Monster Specials:**
   - `ghoul` paralysis skips `subtype:elf`, affects humans; `ghast` paralysis affects elves AND transmits `ghoul_fever` on bite.
   - `shadow` touch deals **0 HP damage** and `1d6` Str damage (no save); `wraith` touch deals `1d4` negative + Fort DC 14 `1d6` Con drain + 5 temp HP; `viper` bite delivers `black_adder_venom`.
   - `troll` full-attack hitting with 2 claws triggers automatic `2d6 + 1.5×Str` **Rend**.
   - `constrictor_snake` Improved Grab grapples + deals Constrict damage; `rust_monster` antennae touch ruins metal armor via `durability.system.ts`; `gelatinous_cube` Engulf pins + deals acid + paralysis.
   - `beholder` 150-ft directional Antimagic Cone suppresses magic/SLAs/items AND blocks its own Eye Rays fired into the cone, while Eye Rays outside the cone execute real spells (CL 13, DC 18).
   - `mind_flayer` Mind Blast stuns in 60-ft cone + 4-tentacle Improved Grab → Extract; `vrock` Spores apply initial 1d8 + ongoing 1d2/rd DoT & Stunning Screech exempts `subtype:tanar_ri`; `manticore` ranged Spikes volley fires at range.
5. **Fiend Subtypes, Scent Tracking, Breath Weapons, Displacement & RAW SLAs:**
   - `tanar_ri` & `baatezu` inherit immunities + energy resistances across all 6 fiends; `elemental_fire` relies cleanly on `subtype:fire`.
   - `wolf`, `dire_wolf`, `riding_dog` receive `+4` Survival bonus when tracking via `tracking:scent` emission.
   - `chimera` & `iron_golem` breath weapons execute cleanly; `displacer_beast` gains 50% Su concealment (suppressed in AMF!).
   - At-Will (`usesPerDay: 0`) & daily RAW SLAs hydrate and cast cleanly across `pit_fiend`, `balor`, `ogre_mage`, `lantern_archon`, `unicorn`, `aasimar`, `tiefling`.

---

## 4. Task-Specific Planning Considerations *(Self-Extending — Resolved)*

1. **Movement-Step Ordering (`syncActorAuraAnchoredStatuses` vs `evaluateProximityAuras`):**
   - *Trap:* If `evaluateProximityAuras` runs *before* `syncActorAuraAnchoredStatuses`, an actor stepping out of a continuous aura might get re-tagged or evaluated in wrong order.
   - *Resolution:* In `lifecycle.system.ts`, `syncActorAuraAnchoredStatuses` runs FIRST at the Tier 1 movement step (immediately pruning exited `while_in_aura` statuses and arming `linger_after_exit` countdowns), and `onDnD35eActorMovementStep` (`evaluateProximityAuras`) runs immediately AFTER to apply any newly entered auras!
2. **Stance-Imposed `blinded` vs. Real `blinded` Condition (`close_eyes`):**
   - *Trap:* Mutating `dndData.conditions.push('blinded')` on toggling `close_eyes` would either fail to clean up cleanly or accidentally cure a real *Blindness/Deafness* spell when opening eyes.
   - *Resolution:* Never mutate `dndData.conditions` for `close_eyes`! Inject `'blinded'` purely dynamically inside `dnd35e_dag_adapter.ts`'s `effectiveConditions` computation AND `semantic_tags.ts` (`condition:blinded` via `grantsSelfTags`). Opening eyes immediately restores normal vision unless a real `'blinded'` condition exists on `dndData.conditions`!
3. **`save.ts` Stance Validation for Cartridge Built-In Stances (`gaze_defense`):**
   - *Trap:* `validateTacticalDoctrineComponent` checks `activeStanceGroups` against `campaign.stanceGroups` — if a campaign JSON declares `stanceGroups` without listing cartridge-native `gaze_defense` (or `martial_stance`), saving/loading a player with `avert_eyes` active could fail validation!
   - *Resolution:* Allow cartridge-registered built-in stance groups (`gaze_defense`, `martial_stance`, `steely_resolve_heal`, `shapeshift`) in `validateTacticalDoctrineComponent` or merge cartridge stance groups at validation boundary so saves ALWAYS round-trip cleanly.
4. **Beholder Antimagic Cone Self-Suppression vs. Eye Rays:**
   - *Trap:* If `isEntityInAntimagicZone` treated the Beholder's own square as inside its cone, the Beholder couldn't fire Eye Rays in *other* directions either.
   - *Resolution:* Cones originate *outside* the emitter's own footprint (`distFt > 0`) in the cone's facing sector (`angle <= halfAngleDeg`); `isTargetInsideEmitterAntimagicCone(state, beholderId, targetId)` blocks only eye rays aimed at targets inside that cone, matching SRD p. 26!
5. **Rust Monster Magic vs. Nonmagical Metal & Unarmed/Natural Immunity:**
   - *Trap:* Rust Monster's antennae should NOT rust wooden clubs, leather armor, or unarmed strikes, and attended magical metal items get a Ref DC 17 save (`items` using owner's or item's Ref save).
   - *Resolution:* Filter equipped armor/shield/weapon by canonical metallic material tags (`iron`, `steel`, `metal`, `mithral`, `adamantine`, `cold_iron`, `silver`, `bronze`, `copper`, `gold`); nonmagical metal rusts automatically on touch (or Ref DC 17 if attended per SRD), and magical metal rolls Ref DC 17 via `resolveActorSavingThrow` before `durability.system.ts` marks `ruined: true`.

---

**STOPPING HERE FOR EXPLICIT USER APPROVAL.** Please review `./docs/implementation_plan.md` and let me know if you want any adjustments before I begin Phase 3 implementation!
