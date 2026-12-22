# Implementation Plan — Playtest Stabilization, Performance, Conditions, Rest, Builder/UI & Placement Validation

*Phase 2 Solution-Space Plan built from confirmed `./docs/research_notes.md` and user gate decisions (Q1: RAW PHB p. 145 solo negative-HP hourly recovery; Q2: skip `realms-of-shroudgarde/areas.json` safe-rest tag edits for now; Q3: hard validator error on static non-walkable placements + runtime procedural placement validation & error-retry).*

---

## 0. Confirmed Scope & User Decisions

This plan covers **11 verified workstreams** across Tier 1 Console, Tier 2 D&D 3.5e Cartridge, Tier 3 System Content, Editor Validators, and UI:

1. **RHD Visibility Gate** (`hasRaceRacialHitDice` SPOC + drop `.default({})` from `DnD35RhdProgressionSchema`).
2. **Psionic & Metapsionic Feat Prerequisites** (RAW XPH distinction: `metapsionic` → `min_manifester_level: 1`; `psionic` → declarative psionic-creature check + backfill 19 feats in JSON).
3. **Character Creation & Modal Layout Fixes** (`primitives.css`, `dnd35e.css`, `DnD35eSharedFeatsStep.tsx`).
4. **Gear Shop Proficiency Resolution** (`CharBuilderGearShop.tsx` via `resolveEffectiveItemDefinition` + `baseItemId`).
5. **Shroudgarde Town Square Turn Performance** (memoized `getDnD35ItemsRegistry`, per-entity passive aura `WeakMap` cache, flanking-graph fast-path).
6. **Turn-Based Command Queue Spillover Prevention** (`game-loop.ts`, replay-safe & RTwP-safe).
7. **Progress & Features Human-Readable Labels** (canonical Tier 2 parameterized-ID formatter for `buildActorFeatureEntries` & `dnd35e_ui_char_sheet.ts`).
8. **Conditions (`PARALYZED`, `SICKENED`, `FLAT FOOTED`) & Movement/Action Blocking** (rider durations + 13 race backfills, `StatusFlatFootedUntilTurnStart` for ambush/feint, `DEFAULT_CONDITION_FLAGS` + `RulesetContract.getActorConditionFlagIds?` hook, legacy-save unlinked-condition cleanup).
9. **Camp Ambush Spawning Fixes** (`spawnCampAmbushPatrol` LOS/reachability + weighted random pick from `spawnWeights`; **no** `realms-of-shroudgarde/areas.json` safe-tag edits per Q2).
10. **Static Validator Hard Errors + Procedural Runtime Placement Validation & Error-Retry** (`area.validator.ts`, exported `resolveSafePlacedCoords` SPOC used by both `bootstrap.ts` and `map_generation_spawner.ts`, plus defensive bump-to-talk tile/range guard in `movement.system.ts`).
11. **Negative-HP Downed / Dying / Stabilization / RAW Hourly Recovery & Rest Safety** (`evaluateActorDownedState`, `evaluateActorStabilizationTick`, `applyDnD35eHealingToActor` vitality sync, `world_time_skip.ts` & `rest.system.ts` vitality checks, PHB p. 145 solo hourly 10% auto-recovery loop).

---

## 1. Phase 2 Architectural Checklists

### 1.1 Re-Evaluate Generalizations Against Concrete Design

| Proposed Primitive | Tier & File | Reuse Contract | Explicit Non-Goals / Boundaries | Verdict |
| --- | --- | --- | --- | --- |
| **`RulesetContract.getActorConditionFlagIds?`** | Tier 1 `src/types/ruleset.types.ts` + `src/systems/status/status_condition_semantics.ts` | Optional read-only hook returning active cartridge condition IDs (`ReadonlyArray<string>`) for an entity so Tier 1 `resolveActorConditionSemantics()` merges `StatusEffectsComponent` + cartridge conditions through one `DEFAULT_CONDITION_FLAGS` matrix (`paralyzed`, `stunned`, `unconscious`, `helpless`, `dying`, etc.). | Must NOT return raw math modifiers, damage formulas, or UI strings; must NOT mutate state; Classic ruleset omits it (falls back to `StatusEffectsComponent` only). | **GENERALIZE (thin 1-method hook)** |
| **`resolveSafePlacedCoords` + `computeReachableFloorKeys`** | Tier 1 `src/systems/map/map_generation_spawner.ts` | Canonical SPOC validating that any placed entity, room monster, or room item lands on an in-bounds, `tileDef.walkable === true`, unoccupied, and (for fixed-bounds areas) reachable-from-`startPos` floor tile, logging a structured warning and retrying via BFS + full-map fallback before refusing to spawn on a wall. | Must NOT silently teleport actors in live combat (strictly generation/spawn/wake-time); must NOT flood unbounded chunk grids (capped BFS when `map.chunkGrid !== undefined`). | **GENERALIZE (export & strengthen existing SPOC)** |
| **Downed / Dying / Stabilization (`evaluateActorDownedState` + `evaluateActorStabilizationTick`)** | Tier 1 `src/systems/death.system.ts` (already exists!) + Tier 2 `src/rulesets/dnd35e/cartridge/dnd35e_downed_state.ts` | Wire D&D 3.5e into the **existing** Tier 1 `RulesetContract` hooks instead of inventing a parallel Console hook. Tier 1 `world_time_skip.ts` & `rest.system.ts` read canonical `ComponentType.Death`, `FighterComponent.vitalityState`, and `resolveActorConditionSemantics().skipsTurn`. | Do NOT embed D&D `-10 HP` or `10%` stabilization math in Tier 1 `death.system.ts` or `rest.system.ts`; keep RAW thresholds & hourly recovery math in Tier 2 `dnd35e_downed_state.ts`. | **REUSE EXISTING TIER 1 HOOKS** |
| **Camp Ambush LOS & Weighted Spawning** | Tier 1 `src/systems/rest.system.ts` | `spawnCampAmbushPatrol` filters candidate tiles by walkability, occupancy, same-room / unobstructed LOS or passable path to player, and selects templates using `ROT.RNG.getWeightedValue(spawnWeights)`. | Do NOT add D&D CR/EL math into Tier 1 `rest.system.ts`; keep `spawnWeights` ruleset-agnostic. | **FIX IN TIER 1** |
| **Parameterized Feature / Feat Label Formatter** | Tier 2 `src/rulesets/dnd35e/ui/dnd35e_label_formatter.ts` | Pure helper formatting parameterized feat IDs (`weapon_focus:longsword` → `Weapon Focus (Longsword)`), class features, domains, and conditions from `DnD35SystemContent`. | Cartridge-specific naming conventions (`feat:target`); do NOT push into Tier 1 Console. | **KEEP IN TIER 2** |
| **Psionic Creature Prerequisite (`has_psionic_capability`)** | Tier 2 `src/rulesets/dnd35e/prerequisite_types.ts` + `prerequisites.ts` | New `PrerequisiteNode` variant `{ type: 'is_psionic_creature' }` evaluating XPH RAW criteria (`manifesterLevel >= 1`, `power_points >= 1`, `subtype:psionic`, or feat/race/template granting a PP reserve or PLA). | Do NOT hardcode feat IDs (`wild_talent`) inside `prerequisites.ts`; read declarative `grantsPowerPoints` / `scalingPools.power_points` / `manifesterLevel` / `subtype:psionic` computed in the prereq context builders. | **KEEP IN TIER 2** |

---

### 1.2 SPOC & Reuse Table (with Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Check whether a race actually has Racial HD** | **Create** `hasRaceRacialHitDice(raceDef)` in `src/rulesets/dnd35e/builder/builder_ecl.ts` | `CharBuilderClassStep.tsx`, `DnD35eLevelUpClassStep.tsx`, `computeCreationDraftEclSummary` | Evicts truthy `raceDef.rhdProgression !== undefined` checks broken by Zod `.default({})`. |
| **Resolve item proficiency across variants (Masterwork / Cold Iron / Magic)** | **Reuse** `resolveEffectiveItemDefinition()` (`src/rulesets/dnd35e/equipment_physics.ts`) + **Create** `isActorProficientWithItem(itemDef, sys, profs)` in `src/rulesets/dnd35e/proficiencies.ts` | `CharBuilderGearShop.tsx`, future equipment/merchant UI | Evicts inline `proficientWeaponIds.includes(item.id)` check that failed on `longsword_mwk` / `longsword_cold_iron`. |
| **Read D&D 3.5e merged item registry** | **Extend** `getDnD35ItemsRegistry(campaign)` in `src/rulesets/dnd35e/srd_registry.ts` with `WeakMap` memoization + `registerDerivedWorldCacheClearer` | `dnd35e_passive_aura_helper.ts`, `equipment_physics.ts`, `dnd35e_ui_char_sheet.ts`, all 15+ callers | Eliminates repeated `{ ...sys.items, ...campaign.items }` spread allocations inside per-turn / per-NPC hot loops. |
| **Collect entity passive auras** | **Extend** `collectSourcePassiveAuras(state, entityId)` in `src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts` with per-entity-components `WeakMap` cache | `evaluateActorAuraEntrySaves`, `onDnD35eActorTurnStart`, `onDnD35eActorMovementStep` | Eliminates `O(N²)` re-scanning of unchanged NPCs' equipment/feats/races every turn. |
| **Format parameterized D&D 3.5e feat / feature / domain slugs** | **Create** `formatDnD35eFeatLabel`, `formatDnD35eFeatureLabel`, `formatDnD35eDomainLabel` in `src/rulesets/dnd35e/ui/dnd35e_label_formatter.ts` | `buildActorFeatureEntries` (`dnd35e_ui_projection.ts`), `projectDnD35eCharacterSheet` (`dnd35e_ui_char_sheet.ts`), `DnD35eSharedFeatsStep.tsx` target labels | Evicts raw `id.replace(/_/g, ' ')` fallback that displayed `martial weapon proficiency:longsword`. |
| **Evaluate actor movement / action / turn-skip condition semantics** | **Extend** `resolveActorConditionSemantics(state, entityId)` in `src/systems/status/status_condition_semantics.ts` via `RulesetContract.getActorConditionFlagIds?` | `movement.system.ts`, `game-loop.ts`, `rest.system.ts`, `world_time_skip.ts`, `dnd35e_turn_budget.ts` | Evicts silent blindness of Tier 1 movement/turn-skip to cartridge `dndData.conditions` (`paralyzed`, `unconscious`, `dying`). |
| **Apply & sync actor downed / dying / stable / conscious vitality state** | **Reuse** Tier 1 `resolveActorDownedState` + `processDyingAndStabilizationTick` (`src/systems/death.system.ts`); **Create** Tier 2 `src/rulesets/dnd35e/cartridge/dnd35e_downed_state.ts` wired to `RulesetContract` | `dnd35e_damage_processor.ts`, `dnd35e_active_effects.ts`, `applyDnD35eHealingToActor`, `dnd35e_ruleset.ts` | Evicts unlinked negative-HP handling where `-1..-9 HP` left `vitalityState: 'alive'` without `'unconscious'`/`'dying'` or stabilization ticks. |
| **Validate & retry safe tile placement during area generation & boot** | **Extend & Export** `resolveSafePlacedCoords` + `computeReachableFloorKeys` in `src/systems/map/map_generation_spawner.ts` | `src/core/bootstrap.ts` (`placedEntities`, room monsters, room items) AND `generateAndPopulateAreaFloor` (`map_generation_spawner.ts`) | **Old-Brain Eviction:** Evicts raw `spawnEntity(state, template, ent.x, ent.y)` and unchecked room random spawns in `bootstrap.ts` that spawned NPCs inside walls. |

*Scheduling rule:* All new/extended SPOC units above are implemented in **Step 1** before updating their callers in Steps 2–5.

---

### 1.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Race RHD availability** | `if (race.id === 'dragon_red' \|\| race.creatureType === 'giant')` | Optional `rhdProgression?: DnD35RhdProgression` (no `.default({})`) checked via `hasRaceRacialHitDice(raceDef)` (`baseHdCount > 0 \|\| tiers.length > 0 \|\| racialHitDice !== undefined`). | **YES** — any new race JSON with `rhdProgression.baseHdCount > 0` or `tiers` automatically exposes RHD; humanoid races omitting it do not. |
| **Psionic vs. Metapsionic feat prerequisites** | `if (feat.id.startsWith('psionic_')) return hasWildTalent;` | New `PrerequisiteNode` `{ type: 'is_psionic_creature' }` checking declarative `manifesterLevel >= 1 \|\| scalingPools.power_points >= 1 \|\| tags.includes('subtype:psionic') \|\| hasPsionicReserve`; `metapsionic` uses existing `{ type: 'min_manifester_level', minManifesterLevel: 1 }`. Backfilled in `feats.json` + validated in `feat.validator.ts` / `prerequisites.ts`. | **YES** — any mod feat with `{ "type": "is_psionic_creature" }` or `{ "type": "min_manifester_level", "minManifesterLevel": 1 }` works and renders in Inspector with zero `.ts` edits. |
| **Natural weapon rider duration** | `if (rider.appliedConditionId === 'paralyzed') rounds = roll('1d4+1')` | Extend `OnHitRiderDescriptorSchema` (`base_system.types.ts:193`) with canonical `durationDice?: string` alongside existing `durationRounds?: number`. Backfill all 13 race riders in `public/data/rulesets/dnd35e/races/*.json`; add a safe non-permanent fallback constant (`DEFAULT_RIDER_CONDITION_ROUNDS = 1`) only if a malformed mod omits both. | **YES** — any new monster JSON declares `"durationDice": "1d4+1"` or `"durationRounds": 3` directly on its rider. |
| **Variant item proficiency (Masterwork / Cold Iron / Adamantine / Magic)** | `if (item.id.includes('longsword'))` | Canonical `baseItemId` + `resolveEffectiveItemDefinition()` inheriting `weaponStats.proficiencyCategory`, `armorStats.armorCategory`, and `tags` from the base prototype item. | **YES** — any modded `"mythril_longsword"` with `"baseItemId": "longsword"` automatically inherits proficiency. |
| **Condition movement / action / turn-skip blocking** | `if (dndData.conditions.includes('paralyzed')) return blocked;` inside `movement.system.ts` | Tier 1 `DEFAULT_CONDITION_FLAGS` (`status_condition_semantics.ts`) + `RulesetContract.getActorConditionFlagIds?` so any cartridge condition (`paralyzed`, `unconscious`, `helpless`, `dying`, `stunned`, `petrified`) flows through the single Tier 1 semantics table. | **YES** — any new ruleset or status effect using canonical flags works uniformly across movement, AI, turns, and rest. |
| **Negative-HP conscious / auto-stabilize exceptions (Diehard, etc.)** | `if (dndData.feats.includes('diehard'))` | Existing declarative `DND35E_RULE_KEY.ActWhileNegativeHp` and `DND35E_RULE_KEY.AutoStabilizeNegativeHp` rule overrides evaluated via DAG. | **YES** — any feat, spell, or template granting those rule keys automatically works. |

*Hot-loop Zod check:* Zero uncached `.parse()` calls introduced in turn, DAG, or render loops; `getDnD35ItemsRegistry` memoizes via `WeakMap` and `OnHitRiderDescriptorSchema` / `DnD35RhdProgressionSchema` parse at load time only.

---

### 1.4 Cascading Effects & Dependency Check

- **Downward dependency direction (`lint:arch`):**
  - `src/types/ruleset.types.ts` (adds optional `getActorConditionFlagIds?`) → pure types only, zero new imports.
  - `src/systems/status/status_condition_semantics.ts` → already imports `getRuleset`? Verify! If `status_condition_semantics.ts` is in `systems/status/` and `getRuleset` is in `core/ruleset_registry.ts`, check `lint:arch`! (`systems` importing `core` is allowed per codebase conventions — e.g. `death.system.ts` imports `getRuleset` from `../core/ruleset_registry.ts` — confirmed!).
  - `src/core/bootstrap.ts` importing `resolveSafePlacedCoords` and `computeReachableFloorKeys` from `../systems/map/map_generation_spawner.ts` → already imports `spawnAreaPortalEntity` from `../systems/map/map_generation_spawner.ts`! Zero new edges.
  - `src/rulesets/dnd35e/ui/dnd35e_label_formatter.ts` → pure Tier 2 UI leaf depending only on `../types/dnd35e_system.types.ts` and `../feats/feat_id_parser.ts` (or `parseParameterizedFeatId`).
  - `src/rulesets/dnd35e/cartridge/dnd35e_downed_state.ts` → Tier 2 cartridge leaf depending on `core/ecs`, `core/rng`, `systems/message`, `systems/damage`, `rulesets/dnd35e/cartridge/dnd35e_dag_adapter`, `rulesets/dnd35e/combat/damage_vitality`, `rulesets/dnd35e/srd_registry`.
- **Save-schema migrations & legacy saves:**
  - Zero breaking changes to save JSON shape (`FighterComponent.vitalityState`, `DnD35EntityData.isStable`, `DnD35EntityData.conditions`, `StatusEffectsComponent` all already exist!).
  - Legacy saves where the player already has orphaned `'paralyzed'`, `'flat_footed'`, or `-1..-9 HP` with `vitalityState: 'alive'` are gracefully reconciled at turn-start / load (see Section 3, Consideration B).
- **SSOT & Validator Parity:**
  - Two new Tier 2 files (`src/rulesets/dnd35e/ui/dnd35e_label_formatter.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_downed_state.ts`) → register in `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`.
  - All 5 campaigns (`default`, `dnd35e-crypt`, `megacampaign`, `shroudgarde`, `realms-of-shroudgarde`) audited against the hardened `area.validator.ts` (`staticBad = 0` already confirmed; `scripts/run-validator.ts` must pass with 0 errors across every campaign).
  - `default` campaign parity: `area.validator.ts` + runtime `resolveSafePlacedCoords` + `spawnCampAmbushPatrol` + `resolveActorConditionSemantics` automatically protect `default` campaign as well.
  - Editor & Prerequisite Schema Parity: Adding `'is_psionic_creature'` to `PrerequisiteNode` requires updating **all** exhaustive consumers:
    1. `src/rulesets/dnd35e/prerequisite_types.ts`
    2. `src/rulesets/dnd35e/types/system/base_system.types.ts` (or wherever `PrerequisiteNodeSchema` Zod schema lives!)
    3. `src/rulesets/dnd35e/prerequisites.ts` (`evaluatePrerequisiteAST` + `formatPrerequisiteNode` / inspector formatter if present)
    4. Any editor prerequisite validator/serializer (will `grep` all `'min_manifester_level'` sites in Step 1 to guarantee 100% parity!).

---

## 2. Step-by-Step Implementation Plan & Concrete Integration Details

### Step 1 — Canonical SPOC Primitives & Contracts (Foundation)

1. **`src/types/ruleset.types.ts`:**
   Add optional hook on `RulesetContract`:
   ```ts
   /**
    * Optional ruleset hook returning active cartridge-specific condition IDs (e.g. `'paralyzed'`,
    * `'unconscious'`, `'dying'`) so Tier 1 `resolveActorConditionSemantics()` enforces movement,
    * action, and turn-skip semantics uniformly without importing cartridge internals.
    */
   getActorConditionFlagIds?(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string>;
   ```

2. **`src/systems/status/status_condition_semantics.ts`:**
   - Extend `DEFAULT_CONDITION_FLAGS` with:
     ```ts
     unconscious: { blocksMovement: true, blocksActions: true, skipsTurn: true },
     helpless: { blocksMovement: true, blocksActions: true, skipsTurn: true },
     dying: { blocksMovement: true, blocksActions: true, skipsTurn: true },
     ```
   - In `resolveActorConditionSemantics(state, entityId)`, collect effect IDs from `StatusEffectsComponent.activeEffects` **plus** `getRuleset(state.campaign.rulesetId).getActorConditionFlagIds?.(state, entityId) ?? []`.

3. **`src/rulesets/dnd35e/srd_registry.ts`:**
   - Memoize `getDnD35ItemsRegistry(campaign)` with a `WeakMap<CampaignData, { itemsRef: unknown; sysItemsRef: unknown; merged: Record<string, ItemDefinition> }>()` (re-invalidates automatically if either `campaign.items` or `sysContent.items` reference changes) AND register a clearer with `registerDerivedWorldCacheClearer` (if an explicit clearable map is used, or WeakMap GC + ref check guarantees zero stale reads even across mutated test campaigns).

4. **`src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts`:**
   - Cache `collectSourcePassiveAuras(state, sourceId)` in a `WeakMap<object, ReadonlyArray<ResolvedPassiveAura>>` keyed on the entity's component dictionary (`state.components.get(sourceId)`), validated against `campaign` identity via a nested/outer `WeakMap<CampaignData, WeakMap<object, ...>>` (same pattern as `dnd35e_dag_adapter.ts`). Because ECS updates replace the entity's component record immutably on any equipment/status/data change, unchanged NPCs hit O(1) cache!

5. **`src/rulesets/dnd35e/builder/builder_ecl.ts` & `src/rulesets/dnd35e/types/system/creature_system.types.ts`:**
   - Change line 335 of `creature_system.types.ts` from `rhdProgression: DnD35RhdProgressionSchema.default({})` to `rhdProgression: DnD35RhdProgressionSchema.optional()`.
   - Export SPOC helper in `builder_ecl.ts`:
     ```ts
     /** Returns true when `raceDef` genuinely grants Racial Hit Dice or an RHD progression ladder. */
     export function hasRaceRacialHitDice(raceDef: DnD35RaceDefinition | undefined): boolean {
       if (!raceDef) return false;
       if (raceDef.racialHitDice !== undefined && raceDef.racialHitDice.count > 0) return true;
       const prog = raceDef.rhdProgression;
       if (!prog) return false;
       return prog.baseHdCount > 0 || prog.tiers.length > 0;
     }
     ```

6. **`src/rulesets/dnd35e/proficiencies.ts`:**
   - Export canonical SPOC `isActorProficientWithItem(itemDef, sys, profs)` that resolves `const eff = resolveEffectiveItemDefinition(itemDef, sys)`:
     - Checks weapon proficiency against **both** `eff.id` and `eff.baseItemId` (and `itemDef.id`), plus `eff.weaponStats?.proficiencyCategory` (`'simple' | 'martial' | 'exotic'`), plus `eff.tags` (`weapon:simple`, `weapon:martial`, `weapon:<baseId>`).
     - Checks armor/shield proficiency against `eff.armorStats?.armorCategory` (`'light' | 'medium' | 'heavy' | 'shield' | 'tower'`).

7. **`src/rulesets/dnd35e/ui/dnd35e_label_formatter.ts` (New Leaf):**
   - Uses `parseParameterizedFeatId(rawId)` to format:
     - `formatDnD35eFeatLabel(featId, sys)` → e.g. `martial_weapon_proficiency:longsword` → `Martial Weapon Proficiency (Longsword)`, `weapon_focus:longsword` → `Weapon Focus (Longsword)`, `spell_focus:evocation` → `Spell Focus (Evocation)`, `skill_focus:knowledge_arcana` → `Skill Focus (Knowledge (Arcana))`.
     - `formatDnD35eTargetLabel(targetId, sys)` → resolves in priority order: `sys.items[id]?.name`, `sys.skills[id]?.name`, `sys.feats[id]?.name`, `sys.maneuvers?.[id]?.name`, `sys.soulmelds?.[id]?.name`, `sys.classes[id]?.name`, `sys.domains?.[id]?.name`, fallback title-cased `toTitleCase(id)`.
     - `formatDnD35eClassFeatureLabel(featureId, sys, classIds?)` → resolves from `classDef.featureDetails[id]?.name`, parameterized `base:target`, fallback title-cased label.
     - `formatDnD35eDomainLabel(domainId, sys)` → `Domain: ${sys.domains?.[domainId]?.name ?? toTitleCase(domainId)}`.

8. **`src/systems/map/map_generation_spawner.ts`:**
   - Export `computeReachableFloorKeys(state, map, startX, startY, startZ = 0): ReadonlySet<string>` (bounded flood-fill over walkable tiles for fixed-bounds maps; returns `undefined` on infinite chunk grids so chunked maps fall back to local BFS).
   - Export hardened `resolveSafePlacedCoords(state, map, occupiedCoords, desiredX, desiredY, desiredZ = 0, options?: { reachableKeys?: ReadonlySet<string>; contextLabel?: string; allowOccupiedItemStack?: boolean }): { readonly x: number; readonly y: number; readonly z: number; readonly relocated: boolean } | null`:
     1. Validate `(desiredX, desiredY, desiredZ)` is in-bounds, `isMapTileWalkable`, not in `occupiedCoords` (unless `allowOccupiedItemStack`), and in `reachableKeys` (when provided & non-empty).
     2. If invalid, log `console.warn('[PlacementGuard] ... retrying safe walkable tile')` and run BFS expansion (cap raised to `4096` nodes).
     3. If BFS misses (e.g., entity desired coord is far inside solid rock on a large digger/cellular map), scan `reachableKeys` (or all in-bounds walkable tiles on fixed maps) and pick the closest unoccupied walkable tile by Euclidean distance!
     4. If literally zero valid tiles exist, log `console.error('[PlacementGuard] Failed to place ...')` and return `null` (caller skips spawning rather than putting an entity inside a wall).

---

### Step 2 — Conditions, Natural-Weapon Riders, Flat-Footed & Negative-HP Downed/Rest Rules

1. **Natural Weapon Rider Durations (`base_system.types.ts`, `combat_exchange_phases.ts`, 13 Race JSONs):**
   - Add `durationDice: z.string().optional()` to `OnHitRiderDescriptorSchema` (`src/rulesets/dnd35e/types/system/base_system.types.ts:193`).
   - Add named constant `DEFAULT_RIDER_CONDITION_DURATION_ROUNDS = 1` in `src/rulesets/dnd35e/combat/combat_exchange_phases.ts`.
   - In `combat_exchange_phases.ts:392–413`: compute `durationRounds = rider.durationDice ? Math.max(1, rollDiceString(rider.durationDice).total) : (rider.durationRounds ?? DEFAULT_RIDER_CONDITION_DURATION_ROUNDS)`. Always attach a timed `ActiveStatusEffect` (`isPermanent: false`, `duration: durationRounds`, `displayName`, `summary` citing the source creature & rider name!) so conditions NEVER become permanent unlinked entries and players always see the exact source and remaining turns!
   - Backfill RAW durations in the **13 race JSON files** under `public/data/rulesets/dnd35e/races/`:
     - `ghoul.json` (bite, claw ×2): paralysis `durationDice: "1d4+1"` (RAW SRD Ghoul paralysis = 1d4+1 rounds).
     - `ghast.json`: paralysis `durationDice: "1d4+1"` (and stench sickened `durationDice: "1d6+4"` min → `durationRounds: 10` or matching dice).
     - `gelatinous_cube.json`: paralysis `durationDice: "3d6"` (RAW 3d6 rounds).
     - `dire_rat.json`, `rat_swarm.json`, `mummy.json`: disease riders (verify exact condition vs disease mechanics; if applying a condition, set finite duration or route through disease incubation rather than permanent condition).
     - `giant_spider.json`, `giant_centipede.json`, `monstrous_scorpion.json`, `wyvern.json`: poison riders (set finite `durationRounds` if `appliedConditionId` is present; ability damage riders keep secondary ticks).
     - `medusa.json`: verify petrification/poison rider fields (do not make non-petrify riders permanent).

2. **`flat_footed` Turn-Start Expiry (`dnd35e_ruleset.ts`, `maneuvers_conditions.ts`, `social_combat_skill_verbs.ts`, `dnd35e_lifecycle_adapter.ts`):**
   - Add helper `applyFlatFootedUntilTurnStart(state, targetId, sourceLabel)` in `dnd35e_lifecycle_adapter.ts` (or a small shared helper) that adds `'flat_footed'` to `dndData.conditions` AND attaches `DND35E_MANEUVER_KEY.StatusFlatFootedUntilTurnStart` (`duration: 1`, `isPermanent: false`, `summary: sourceLabel`) to `StatusEffectsComponent`.
   - Route `onAmbushSurprise()` (`dnd35e_ruleset.ts:385–399`) and `social_combat_skill_verbs.ts:201` (Bluff feint) through `applyFlatFootedUntilTurnStart` (and callers of `maneuvers_conditions.ts:344` feint).
   - In `onDnD35eActorTurnStart` (`dnd35e_lifecycle_adapter.ts:303–318`):
     - Always strip `'flat_footed'` from `dndData.conditions` when the actor begins their turn (unless an active timed status effect explicitly re-asserts `'flat_footed'`!), fixing both new turns and legacy saves stuck with unlinked `'flat_footed'`.
     - **Legacy-save guard:** If `dndData.conditions` contains `'paralyzed'` or `'sickened'` with NO corresponding active `StatusEffectsComponent` entry and NO active ambient/equipment aura granting it, strip the orphaned condition and log a one-time notice (`"Lingering effect cleared."`) so existing saves are never permanently bricked!

3. **D&D 3.5e Downed / Dying / Stabilization / Healing / RAW Hourly Recovery — Full Declarative Negative-HP Matrix (`dnd35e_downed_state.ts`, `damage_vitality.ts`, `dnd35e_damage_processor.ts`, `dnd35e_active_effects.ts`, `maneuver_healing.ts`, `dnd35e_ruleset.ts`, `death.system.ts`, `world_time_skip.ts`, `rest.system.ts`):**
   - **Single Source of Truth (`evaluateVitalityStatus` + DAG):** Do NOT hardcode `-10 HP` or special-case Diehard anywhere. Every downed/stabilization/recovery check reads the DAG-resolved negative-HP profile:
     - `deathHpThreshold`: `dag.dagResult.deathHpThreshold` (derived from `DND35E_DEATH_HP_THRESHOLD` `-10`, `0` for `con === null` Undead/Constructs, and **all** `'death_hp_threshold'` `StatModifier`s from feats/spells/templates/items that widen or alter the negative-HP range!).
     - `suppressDeathThreshold`: `DND35E_RULE_KEY.SuppressHpDeathThreshold` (e.g. *Delay Death*, *Deathless Frenzy* — creature does not die from HP below `deathHpThreshold` while active, and dies immediately upon expiry if still `<= deathHpThreshold`).
     - `actWhileNegativeHp`: `DND35E_RULE_KEY.ActWhileNegativeHp` (e.g. *Diehard*, *Boar/Orc Ferocity*, *Remain Conscious* — actor remains conscious rather than falling `'unconscious'` at negative HP; single-action `disabled` budget is already enforced by `action_budget_hydration.ts:137`).
     - `autoStabilizeNegativeHp`: `DND35E_RULE_KEY.AutoStabilizeNegativeHp` (e.g. *Diehard*, *Periapt of Wound Closure* — automatically sets `isStable: true` when reduced to negative HP).
     - `consciousWhileStableNegativeHp?: boolean` (optional boolean on `DnD35EntityData` — set `true` when a stable character wakes up conscious-disabled via RAW PHB p. 145 hourly recovery while still at negative HP; automatically cleared if the actor takes damage again or heals to `>= 0 HP`).
     - `nonlethalDamage`: respected through `evaluateVitalityStatus` (`nonlethalDamage > currentHp` → `'unconscious'`, `nonlethalDamage === currentHp` → `'staggered'`).
   - **Exact Interaction Matrix (Tier 2 `evaluateVitalityStatus` → Tier 1 `FighterComponent.vitalityState: 'alive' | 'dying' | 'stable' | 'dead'`):**
     - **Standard Living Actor (`-1 .. deathHpThreshold+1`, no overrides):** `vitalityState: 'dying'`, `isStable: false` (reset to `false` on fresh lethal damage below `0 HP`), conditions include `'dying'` + `'unconscious'` (blocks movement/actions/turns). Stabilizes on 10% roll → `vitalityState: 'stable'`, removes `'dying'`, retains `'unconscious'`.
     - **Diehard (`ActWhileNegativeHp` + `AutoStabilizeNegativeHp`):** Auto-stabilizes (`isStable: true`), remains conscious (`!isUnconscious`), maps to Tier 1 `vitalityState: 'alive'` (with Tier 2 `evaluateVitalityStatus` returning `'disabled'` so `action_budget_hydration.ts` enforces single-action budget), clears `'dying'` & `'unconscious'`, and **can rest** without false `"collapsed or died"` abort.
     - **Ferocity (`ActWhileNegativeHp` WITHOUT `AutoStabilizeNegativeHp`, e.g. Boar / Dire Boar / Orc):** Remains **conscious** (`!isUnconscious`, keeps acting — no `'unconscious'` condition!) while **still dying** (`vitalityState: 'dying'`, `isStable: false`, rolls 10% stabilize or bleeds `-1 HP/round` until reaching `deathHpThreshold` or stabilized!). Also fix `dnd35e_damage_processor.ts:263` so non-player actors with `ActWhileNegativeHp` (like Boars/Orcs) or player companions do NOT bypass negative HP and die instantly at `0 HP`!
     - **Delay Death / Deathless Frenzy (`SuppressHpDeathThreshold`):** Below `deathHpThreshold`, survives without `ComponentType.Death`: unconscious & dying unless paired with `ActWhileNegativeHp` (e.g. *Diehard + Delay Death* stays conscious & acting!). When the buff expires, `dnd35e_active_effects.ts` re-evaluates via the same sync helper and kills the actor if still `<= deathHpThreshold`.
     - **Disabled at `0 HP` (or woken conscious-disabled at negative HP):** `vitalityState: 'alive'`, `!isUnconscious`, no `'dying'`/`'unconscious'` conditions, single-action budget via `action_budget_hydration.ts`, allowed to rest.
     - **Healing (`applyDnD35eHealingToActor`):** Calls `syncDnD35eVitalityAfterHpChange` so healing back to `> 0 HP` (or `>= 0 HP` with nonlethal resolved) restores `vitalityState: 'alive'`, sets `isStable: true`, clears `consciousWhileStableNegativeHp`, and removes `'dying'` & `'unconscious'`.
   - **RAW PHB p. 145 Solo Hourly Recovery (User Decision Q1):**
     - In `src/systems/death.system.ts:603`, allow `processDyingAndStabilizationTick` to dispatch to `ruleset.evaluateActorStabilizationTick` when `fighter.vitalityState === 'dying' || fighter.vitalityState === 'stable'` (default non-hook fallback still only processes `'dying'`).
     - In `dnd35e_downed_state.ts` (`evaluateDnD35eActorStabilizationTick`):
       - When `vitalityState === 'dying'` (`!isStable` and `hp < 0`): roll `rollDyingStabilization(hp, undefined, deathHpThreshold)` (respecting DAG `deathHpThreshold` and `SuppressHpDeathThreshold`). On stabilize → set `isStable: true`, `vitalityState: hasActWhileNegativeHp ? 'alive' : 'stable'`, clear `'dying'`. On bleed failure → apply `-1 HP`; die only if `nextHp <= deathHpThreshold && !suppressDeathThreshold`.
       - When `isPlayerEntity && dndData.isStable && fighter.hp < 0 && !isConscious && !hasLivingHostileInArea && !hasConsciousAllyInArea`: run RAW PHB p. 145 hourly 10% recovery loop (advancing 1 hour per roll via `advanceWorldTime`, checking `deathHpThreshold` & `suppressDeathThreshold` on each failed `-1 HP` hour, bounded so it never loops infinitely):
         - On 10% success → set `consciousWhileStableNegativeHp: true`, `vitalityState: 'alive'`, remove `'unconscious'` & `'dying'`, log `"After <N> hour(s) unconscious, you wake up disabled at <HP> HP."`
         - On bleed reaching `deathHpThreshold` (when `!suppressDeathThreshold`) → trigger death cleanly.
   - **Wire `dnd35e_ruleset.ts`:**
     - `getActorConditionFlagIds: (state, entityId) => getDnD35EntityData(state, entityId).conditions ?? []`
     - `evaluateActorDownedState: evaluateDnD35eActorDownedState`
     - `evaluateActorStabilizationTick: evaluateDnD35eActorStabilizationTick`
   - **Rest & Time-Skip Collapse Safety (`world_time_skip.ts:370,449`, `rest.system.ts`):**
     - Replace raw `fighter.hp <= 0` collapse checks with canonical `isActorCollapsedOrDead(state, entityId)`:
       `getComponent(state, entityId, ComponentType.Death) !== undefined || fighter.vitalityState === 'dead' || fighter.vitalityState === 'dying' || (fighter.hp <= 0 && resolveActorConditionSemantics(state, entityId).skipsTurn)`.
     - Conscious stable actors at `<= 0 HP` (0 HP Disabled, Diehard at `-1..-9 HP` or extended `deathHpThreshold`, or woken conscious-disabled via PHB p. 145) can rest cleanly without false `"You collapsed or died during the time skip!"` aborts; truly dying or unconscious actors are blocked with an accurate message.

---

### Step 3 — Performance & Turn-Based Command Queue Discipline

1. **Flanking Graph Fast-Path (`src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts` & `src/rulesets/dnd35e/spatial/flanking_graph.ts`):**
   - Inside `syncSpatialFlankingGraph(state)` (`flanking_graph.ts:284`):
     - Collect living combatants first (lightweight component read, BEFORE calling `resolveActorMeleeReachBand`!).
     - Check whether **any** pair of combatants is mutually hostile (`hasAnyHostilePair`), OR any combatant currently has stale `'flanked'`/`'flanking'` status or non-empty `flankingRelations`.
     - If `!hasAnyHostilePair && !hasAnyStaleFlankingState`, return `state` immediately in `O(N)` with zero DAG/reach/tag evaluations!
     - In Town Square (all peaceful townsfolk, zero hostiles), this turns `N` full DAG/reach/tag sweeps per NPC turn into an instant `~0.02 ms` early return!
2. **Turn-Based Input Queue Spillover (`src/core/game-loop.ts`):**
   - Import `getIsPlayingReplay` from `./replay.ts`.
   - In `queuePlayerIntent(intent)`:
     - When `state.engineMode === EngineMode.TurnBased && !getIsPlayingReplay() && !isImmediateIntent(intent)`:
       - If the engine is currently locked / executing NPC turns (`!isAwaitingPlayerInput()`), drop excess queued movement/action inputs instead of buffering them across rounds!
       - Also cap/replace pending TurnBased queue so rapid key-repeat cannot pile up 5 moves while a turn resolves.
   - In `processTurn()` after a player intent consumes energy (`result.energyCost > 0`):
     - When `state.engineMode === EngineMode.TurnBased && !getIsPlayingReplay()`: call `clearInputQueue()` so leftover buffered inputs never spill into the player's next round!
   - Preserve 100% of **RTwP** pause-and-queue behavior, **immediate UI intents** (`ToggleInventory`, `ToggleCharacterSheet`, etc.), and **deterministic replay playback** (`getIsPlayingReplay() === true`).

---

### Step 4 — Builder, Progression Labels & Modal UI Fixes

1. **RHD Visibility (`CharBuilderClassStep.tsx:59`, `DnD35eLevelUpClassStep.tsx:57`):**
   - Replace `selectedRace?.rhdProgression !== undefined` with `hasRaceRacialHitDice(selectedRace)`.
2. **Psionic / Metapsionic Feat Prerequisites:**
   - Add `{ readonly type: 'is_psionic_creature' }` to `PrerequisiteNode` (`prerequisite_types.ts`), Zod schema (`base_system.types.ts` / `prerequisite_schema`), `evaluatePrerequisiteAST` & prerequisite label formatter (`prerequisites.ts`), and editor prereq support (verify via `grep` for `'min_manifester_level'`).
   - Add `isPsionicCreature?: boolean` (or compute in `builder_draft_prereq_context.ts`, `builder_levelup_prereq_context.ts`, `builder_prereq_context.ts` from: `manifesterLevel >= 1 || (scalingPools?.power_points ?? 0) >= 1 || tags.includes('subtype:psionic') || hasFeatGrantingPowerPoints || hasRaceOrTemplatePowerPoints || hasPla`).
   - Backfill the **19 psionic/metapsionic feats** in `public/data/rulesets/dnd35e/feats.json`:
     - `metapsionic` feats (`quicken_power`, `split_psionic_ray`, `stygian_power`, `transdimensional_power`, `twin_power`, `unconditional_power`) → wrap/add `{ "type": "min_manifester_level", "minManifesterLevel": 1 }` (preserving any existing prereqs via `and`).
     - `psionic` feats (`psicrystal_containment`, `psionic_affinity`, `psionic_body`, `psionic_charge`, `psionic_endowment`, `psionic_hole`, `psionic_mastery`, `psionic_meditation`, `psionic_weapon`, `psithief`, `psychic_luck`, `psychic_renewal`, `thri_kreen_carapace`) → wrap/add `{ "type": "is_psionic_creature" }` (note: `psionic_body` & `psionic_talent` / `wild_talent` — verify `wild_talent` & `hidden_talent` do NOT require `is_psionic_creature`, since RAW they *grant* psionic status to non-psionic characters!).
3. **Gear Shop Proficiency (`src/rendering/ui/cartridges/dnd35e/CharBuilderGearShop.tsx:89–114`):**
   - Replace inline proficiency check with `isActorProficientWithItem(itemDef, sys, profs)` so Cold Iron Longsword, Masterwork Longsword, and all `baseItemId` variants resolve proficiency identically to their base prototype.
4. **Progress & Features Human-Readable Labels (`dnd35e_ui_projection.ts`, `dnd35e_ui_char_sheet.ts`, `DnD35eSheetProgressionTab.tsx`):**
   - Route `buildActorFeatureEntries()` (`dnd35e_ui_projection.ts:292–333`) and `projectDnD35eCharacterSheet()` (`dnd35e_ui_char_sheet.ts:273–277`) through `formatDnD35eFeatLabel`, `formatDnD35eClassFeatureLabel`, and `formatDnD35eDomainLabel`.
   - Also format target `<Select>` labels in `DnD35eSharedFeatsStep.tsx:440` through `formatDnD35eTargetLabel(o, sys)` so weapon/skill/school targets show proper names (`Longsword`, `Knowledge (Arcana)`) instead of raw slugs.
5. **Modal & Feats Wizard CSS (`src/styles/primitives.css`, `src/styles/views/dnd35e.css`, `DnD35eSharedFeatsStep.tsx`):**
   - `primitives.css`: add `flex-shrink: 0;` on `.ui-tabs__list` so modal body overflow can never compress or push the tab header bar off-screen.
   - `dnd35e.css`:
     - `.ui-dnd-wizard-stage`: add `grid-template-rows: minmax(0, 1fr); min-height: 0;` and widen the left pane (`grid-template-columns: minmax(340px, 1.15fr) minmax(300px, 1fr);`) while removing the cramped `max-width: 340px` on `.ui-dnd-wizard-pane:first-child` (increase to `max-width: 480px` or remove rigid cap).
     - `.ui-dnd-wizard-pane`: structure as `display: flex; flex-direction: column; min-height: 0; overflow: hidden;` with `.ui-dnd-filter-bar { flex-shrink: 0; }` pinned cleanly above `.ui-dnd-card-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; }` (fallback `overflow-y: auto` for panes without `.ui-dnd-card-list`, e.g. inspector pane).
     - `.ui-dnd-list-row`: allow `flex-wrap: wrap; align-items: center; gap: var(--space-2);` with `.ui-dnd-list-row__main { flex: 1 1 220px; min-width: 0; }` and `.ui-dnd-list-row__actions { flex: 0 1 auto; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-left: auto; }` so feat names stay clean on a single readable line and `<Select>` + `<Button>` wrap cleanly onto a second line whenever horizontal space is tight.

---

### Step 5 — Map Placement Validation, Procedural Error-Retry & Camp Ambush Spawning

1. **Hard Validator Errors for Static Maps (`src/editor/validator/area.validator.ts`):**
   - Replace the `layout`-loop placed-entity check (which skipped `' '` via `if (char === ' ') continue;` and missed out-of-bounds coords) with a direct loop over `area.placedEntities` for every `static` area with `staticMap.layout`:
     - Out-of-bounds (`y < 0 || y >= layout.length || x < 0 || x >= row.length`) → `severity: 'error'`.
     - Space `' '` or unmapped character → `severity: 'error'` (unless `' '` is explicitly mapped to a walkable tile in `legend`).
     - Mapped tile with `!tileDef || !tileDef.walkable` → `severity: 'error'`.
   - Apply the same out-of-bounds / `' '` / non-walkable check to `area.connections` with explicit `placementX`/`placementY`.
   - For procedural areas (`generatorType !== 'static'`) with `placedEntities`: validate that `templateId` exists (already checked) and warn if coordinates exceed default map bounds, while runtime `resolveSafePlacedCoords` enforces safe placement.

2. **Runtime Placement Validation & Error-Retry (`src/core/bootstrap.ts` & `src/systems/map/map_generation_spawner.ts`):**
   - In `bootstrap.ts:157–195`:
     - Pre-build `occupiedCoords` seeded with player `startPos` and all portal positions, plus `reachableKeys = computeReachableFloorKeys(state, state.map, startPos.x, startPos.y, startPos.z ?? 0)`.
     - Route **every** room monster (`lines 161–168`), room item (`lines 170–177`, `allowOccupiedItemStack: true`), and `placedEntities` (`lines 184–195`) through `resolveSafePlacedCoords(...)`! If an entity cannot be placed anywhere walkable, log `console.error` and skip instead of spawning in a wall.
   - In `map_generation_spawner.ts` (`generateAndPopulateAreaFloor`):
     - Compute `reachableKeys = computeReachableFloorKeys(nextState, nextState.map, startPos.x, startPos.y, 0)` and pass it into `resolveSafePlacedCoords` for all `placedEntities`, encounter monsters, and loot spawns.
   - In `src/systems/movement.system.ts:444–450` (defense in depth):
     - Before bump-to-talk triggers `processInteractIntent`, confirm `blockerPos` is on a walkable tile (`getTileDefAt(state, blockerPos.x, blockerPos.y, currentZ)?.walkable !== false`) so even a legacy save with an entity trapped in a wall cannot trigger ghost dialogue through solid stone.

3. **Camp Ambush Spawning (`src/systems/rest.system.ts:432–510`):**
   - In `spawnCampAmbushPatrol`:
     - Require candidate tiles to be in-bounds, walkable, unoccupied, reachable from player, AND have unobstructed line-of-sight (`hasLineOfSight` or passable flood-fill distance `<= MAX_AMBUSH_PATH_DIST` without traversing closed/impassable tiles) so ambushers never spawn sealed behind solid walls.
     - Select monster template via `ROT.RNG.getWeightedValue(spawnWeights)` (using shared `rng` / `ROT.RNG`) instead of always picking `candidateTemplates[0]`.
   - *(Per user decision Q2: do NOT edit `public/data/campaigns/realms-of-shroudgarde/areas.json` safe tags in this batch.)*

---

### Step 6 — Authentic Live-Pipeline Tests, Verification & SSOT Sync

All integration tests will exercise real pipelines (`applyCharacterCreationToPlayer`, chronological `applyLevelUpToActor`, real equip, live `processTurn` / `onDnD35eActorTurnStart` / `processRestIntent` / `bootstrap` & `generateAndPopulateAreaFloor`):

1. **Builder & Content Live Tests (`tests/playtest_builder_and_ui_fixes.test.ts`):**
   - Humanoid race (`human`, `elf`) returns `hasRaceRacialHitDice === false`; dragon/giant race returns `true`.
   - Level-1 non-psionic Fighter cannot take any of the 19 psionic/metapsionic feats; Level-1 Psion / `wild_talent` character CAN take eligible psionic feats, while `metapsionic` feats strictly require `manifesterLevel >= 1`.
   - Fighter proficient with `longsword` resolves `isActorProficientWithItem === true` for `longsword`, `longsword_mwk`, and `longsword_cold_iron` via `resolveEffectiveItemDefinition`.
   - `buildActorFeatureEntries` formats `martial_weapon_proficiency:longsword` → `Martial Weapon Proficiency (Longsword)` and `weapon_focus:longsword` → `Weapon Focus (Longsword)` (zero raw colons/underscores).
2. **Conditions, Downed State, Solo Recovery & Rest Live Tests (`tests/playtest_conditions_and_rest.test.ts`):**
   - Ghoul natural-weapon paralysis rider applies a timed status effect (`duration > 0`, `isPermanent: false`) that blocks movement via `resolveActorConditionSemantics`, skips turns, and expires naturally after `1d4+1` rounds.
   - `onAmbushSurprise` applies `flat_footed` with `StatusFlatFootedUntilTurnStart` and clears cleanly on the victim's first `onDnD35eActorTurnStart`.
   - Taking damage to `-1..-9 HP` sets `vitalityState: 'dying'`, `'unconscious'`, and runs 10% stabilization ticks; healing above `0 HP` via `applyDnD35eHealingToActor` restores `vitalityState: 'alive'` and clears `'unconscious'`/`'dying'`.
   - **Negative-HP Modifiers & Overrides Matrix:**
     - **Diehard (`ActWhileNegativeHp` + `AutoStabilizeNegativeHp`):** auto-stabilizes at negative HP, stays conscious (`!isUnconscious`, single-action `disabled` budget), and completes a full camp rest at `-3 HP` without false `"collapsed or died"` abort.
     - **Ferocity (`ActWhileNegativeHp` without `AutoStabilizeNegativeHp`, e.g. Boar):** NPC does NOT die instantly at `0 HP`, stays conscious while still `vitalityState: 'dying'`, and continues bleeding `-1 HP/round` until stabilized or reaching `deathHpThreshold`.
     - **Custom `death_hp_threshold` StatModifier (e.g. `-20 HP`) & `Delay Death` (`SuppressHpDeathThreshold`):** survives past `-10 HP` down to the DAG-resolved `deathHpThreshold` (or indefinitely while `Delay Death` is active, dying cleanly upon expiry if still below threshold).
   - Solo stabilized player at `-2 HP` with no hostiles executes RAW PHB p. 145 hourly 10% auto-recovery (deterministically tested with fixed RNG seeds for both waking conscious-disabled with `consciousWhileStableNegativeHp: true` and bleeding to `deathHpThreshold` death).
   - `spawnCampAmbushPatrol` never places an ambush monster behind a solid wall and respects weighted distribution across `spawnWeights`.
3. **Performance, Queue & Map Placement Live Tests (`tests/playtest_perf_queue_placement.test.ts`):**
   - Town Square (`shroudgarde_courtyard`) full-round benchmark asserts drastic speedup & `getDnD35ItemsRegistry` referential memoization.
   - TurnBased mode clears excess `inputQueue` after energy-consuming turn without spilling into next round, while RTwP queue and `isPlayingReplay` playback remain intact.
   - `area.validator.ts` reports hard `'error'` when a static area places an entity on `' '`, wall, or out-of-bounds.
   - Procedural `digger` / `cellular` generation with an intentional wall-coordinate `placedEntities` entry retries via `resolveSafePlacedCoords` onto a reachable walkable floor tile (never on a wall).
4. **Full 8-Stage Verification & SSOT Sync:**
   - Update `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts`, and verify `./verify.sh` passes all 8 stages with 0 errors.

---

## 3. Task-Specific Planning Considerations *(Self-Extending)*

- [x] **A. Replay Playback vs. Turn-Based Queue Drain Trap:**
  - *Risk:* `src/core/replay.ts:149` preloads ALL recorded intents into `inputQueue` via `loadInputQueue(replay.intents)` before stepping through turns. Calling `clearInputQueue()` unconditionally on TurnBased turns would destroy deterministic replay playback.
  - *Resolution:* Gate both the TurnBased queue-drop in `queuePlayerIntent` and `clearInputQueue()` in `processTurn` with `!getIsPlayingReplay()`. Add a unit test verifying replay queue survival in TurnBased mode.

- [x] **B. Legacy Save Soft-Lock Reconciliation (Stuck Conditions & Negative HP):**
  - *Risk:* Existing playtest saves already have unlinked `'paralyzed'`, `'sickened'`, or `'flat_footed'` entries in `dndData.conditions`, or `-1..-9 HP` with `vitalityState: 'alive'`. Enforcing movement blocking on `'paralyzed'` could permanently freeze a loaded legacy save!
  - *Resolution:* In `onDnD35eActorTurnStart`, (1) always strip `'flat_footed'` unless backed by an active non-`UntilTurnStart` timed status; (2) strip orphaned `'paralyzed'`/`'sickened'` entries that have neither a matching active `StatusEffectsComponent` entry nor an active passive aura/equipment source; (3) reconcile negative-HP vitality via `syncDnD35eVitalityAfterHpChange` (honoring Diehard, Ferocity, Delay Death, and `deathHpThreshold`) so stabilization/recovery proceeds normally.

- [x] **C. Solo Negative-HP Hourly Recovery Loop Safety, Extended Ranges & NPC Isolation:**
  - *Risk:* If the RAW PHB p. 145 hourly 10% recovery auto-loop hardcoded `-10` or ran for downed NPCs / Ferocity beasts / Delay Death actors in combat, it could prematurely kill actors with extended `death_hp_threshold` modifiers, warp world time for NPCs, or loop forever under `SuppressHpDeathThreshold`.
  - *Resolution:* Trigger hourly auto-recovery **strictly** when `isPlayerEntity(state, entityId) && dndData.isStable && fighter.hp < 0 && !isConscious && !hasLivingHostileInArea && !hasConsciousAllyInArea`. Read `deathHpThreshold` dynamically from `dag.dagResult.deathHpThreshold` (never hardcoded `-10`), and compute iteration cap dynamically as `suppressDeathThreshold ? MAX_SUPPRESSED_RECOVERY_HOURS (24) : Math.max(1, fighter.hp - deathHpThreshold + 1)` so custom thresholds (e.g. `-25 HP`) work faithfully and `SuppressHpDeathThreshold` can never infinite-loop.

- [x] **D. `resolveSafePlacedCoords` on Chunked vs. Fixed-Bounds Maps & Multi-Z:**
  - *Risk:* Running an unbounded flood-fill (`computeReachableFloorKeys`) on an infinite chunk-grid map (`map.chunkGrid !== undefined`) would loop forever or allocate gigabytes.
  - *Resolution:* `computeReachableFloorKeys` immediately returns `undefined` when `map.chunkGrid !== undefined` (and caps visited tiles to `width * height` on fixed-bounds maps). `resolveSafePlacedCoords` skips reachability filtering when `reachableKeys === undefined` and uses bounded 4096-node local BFS around `(desiredX, desiredY, desiredZ)`.

- [x] **E. Cache Invalidation Discipline (`getDnD35ItemsRegistry` & `collectSourcePassiveAuras`):**
  - *Risk:* Memoizing merged registries or per-entity passive auras could serve stale entries when the campaign editor edits `campaign.items`, when switching campaigns, or when an actor equips/unequips an aura-granting item.
  - *Resolution:* Key `getDnD35ItemsRegistry` on `WeakMap<CampaignData, { itemsRef, sysItemsRef, merged }>` verifying strict reference equality of BOTH `campaign.items` and `sysContent.items` on every hit (rebuilding instantly on any mutation/swap), and key `collectSourcePassiveAuras` on `WeakMap<CampaignData, WeakMap<object, ReadonlyArray<ResolvedPassiveAura>>>` keyed by the immutable entity component dict (`state.components.get(sourceId)`). Any equipment/feat/status change produces a new component dict reference, guaranteeing automatic invalidation.

---

*Plan ready for User review. Awaiting explicit approval before modifying any codebase files (Phase 3).*
