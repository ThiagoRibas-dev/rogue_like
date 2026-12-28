# Milestone 251 Implementation Plan — Ruleset Status/Effects & All 5 Campaigns Alignment

> **Phase 2 Status:** Draft complete — awaiting explicit User approval before modifying any codebase or campaign files.
> **Confirmed Scope (from `./docs/research_notes.md` & User Q1–Q4):**
> - **Q1:** Delete redundant/drifted ruleset shadow copies from `dnd35e-crypt` and `realms-of-shroudgarde`, fix `realms-of-shroudgarde/fields.json`, promote shared `burning` & `regeneration` into `public/data/rulesets/dnd35e/status.json`, and update `scripts/build-realms-of-shroudgarde.ts` in lockstep.
> - **Q2:** Add declarative `movementSpeedMultiplier` to Tier 1 `StatusEffectDefinitionSchema` + Console SPOC `resolveStatusMovementSpeedMultiplier`, wire `statusDef.conditionFlags` into D&D 3.5e `effectiveConditions`, and wire typed `customStatModifiers` + non-duplicating `statusDef.statModifiers` fallback projection in `dnd35e_dag_adapter.ts`.
> - **Q3:** Align all shared Classic statuses (`poison` + `antitoxin`, `regeneration`, `limping`, `snared`), `smoke` field tags, shared item defects (`short_sword`, wands, `"organic"` tags) and `baseValue` across `default`, `megacampaign`, and `shroudgarde`, plus update `scripts/data_importers/compile_megacampaign.ts`.
> - **Q4:** Upgrade `scripts/audit-content-parity/campaign_drift.ts` & `ruleset_checks.ts` to detect `dnd35e` `items.json` shadow copies (Tier A) and `reactions.json` / `effects.json` dangling `statusId` refs (Tier C), classify intentional campaign scenario configs (`rules.json`, `tag_registry.json`, `trait_registry.json`) as Tier B, and regenerate `CONTENT_PARITY_REPORT.md` & `content_parity_baseline.json`.
> - **Q5 (User Request):** Consolidate all 5 fragmented D&D 3.5e `isMetal` checks (`invariant_enforcement.ts`, `on_hit_rider_strategies.ts`, `special_materials.ts`, `item_crafting.ts`, `semantic_tags_context.ts`) onto the canonical Tier 1 Console SPOC `isMaterialMetallic` (`src/utils/material_registry.ts`).

---

## 1. Phase 2 Checklist

### Checklist Item 1 — Re-Evaluating Generalizations Against Concrete Design

1. **Tier 1 `StatusEffectDefinition.movementSpeedMultiplier` + `resolveStatusMovementSpeedMultiplier` SPOC (`src/types/campaign/entity.ts`, `src/systems/status/status_condition_semantics.ts`):**
   - **Code-level re-check:** Cleanly separates multiplicative speed scaling (`0.5×`, `2×`, `0.25×`, etc.) from flat additive `statModifiers.speed` (Classic energy points vs D&D 3.5e feet). Works cleanly with existing `collectSuspendedStatusSets` / `isStatusEffectSuspended` so suspended statuses never scale speed!
   - **Reuse contract:** `resolveStatusMovementSpeedMultiplier(state: Readonly<GameState>, entityId: EntityId): number` returns the compounded multiplicative product (`1` when no active non-suspended status declares `movementSpeedMultiplier`), clamped to `[MIN_STATUS_SPEED_MULTIPLIER, MAX_STATUS_SPEED_MULTIPLIER]` (`[0.1, 10]`). Both `classic_stats.ts` and D&D 3.5e (`dnd35e_dag_adapter.ts` → `dag_resolver.ts` & `action_budget_hydration.ts`) consume this single SPOC.
   - **Explicit non-goals:** Does NOT apply to non-land speed modes automatically unless derived from land speed via `movementSpeedFromLandMultipliers` (in D&D 3.5e, `computeModeSpeed` already derives land-proportional modes from `landSpeedFt`). Does NOT replace D&D 3.5e `HalveMovementSpeed` rule overrides on `conditions/slowed.json` (both compose cleanly via `(halveMovementSpeed ? 0.5 : 1) * movementSpeedMultiplier`).

2. **D&D 3.5e `statusDef.conditionFlags` & `statusDef.statModifiers` Projection (`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`):**
   - **Code-level re-check:**
     - `statusDef.conditionFlags`: iterating active non-suspended statuses and checking `sysContent?.conditionEffects?.[flagId] !== undefined` safely projects any valid D&D 3.5e condition ID (e.g., `helpless` on `sleeping`) into `effectiveConditions` without hardcoding status IDs, and respects status wards (`isStatusEffectSuspended`)!
     - `statusDef.statModifiers`: tracking `coveredTargets = new Set<string>()` from `statusDef.customStatModifiers` ensures that when a canonical D&D 3.5e status declares typed `customStatModifiers` (e.g., `divine_blessing` `+1 sacred` `attack`/`ac`), the fallback bridge skips those targets and NEVER double-counts, while simple campaign-editor statuses (`bless`, `weakness`) that only declare `statModifiers` seamlessly work in D&D 3.5e!
     - **Unit guard for `statModifiers.speed`:** Skip `statusDef.statModifiers.speed` whenever `statusDef.movementSpeedMultiplier !== undefined` OR `coveredTargets.has('speed')`.
   - **Explicit non-goals:** Does NOT invent bonus types for raw `statModifiers` (fallback uses `'untyped'`; typed D&D 3.5e bonuses belong in `customStatModifiers`).

3. **Ruleset Base Inheritance & Parity Scanner Generalization (`scripts/audit-content-parity/`):**
   - **Code-level re-check:** Passing `baseItemsMap` (raw merged `public/data/rulesets/dnd35e/items/*.json`) into `CampaignDriftContext` lets `campaign_drift.ts` check `items.json` shadow copies alongside `status.json` and `effects.json` using one unified loop — flagging both drifted shadow copies (`shadow_copy_drifts_from_ruleset_base`) AND redundant identical shadow copies (`redundant_ruleset_shadow_copy`) in `dnd35e` campaigns!
   - **Explicit non-goals:** Does NOT merge or flatten `classic` campaigns into a new `rulesets/classic/` base directory (rejected in Phase 1). Does NOT weaken Tier A checks for `status.json`, `effects.json`, `fields.json`, `items.json`, or `law_profiles.json`.

4. **Tier 1 `isMaterialMetallic` SPOC Consolidation (`src/utils/material_registry.ts` + 5 D&D 3.5e Callers):**
   - **Code-level re-check:** `src/utils/material_registry.ts` lives in `utils/` (bottom of the dependency DAG), so every `systems/` and `rulesets/dnd35e/` module can import `isMaterialMetallic` with zero circular imports. Expanding `DEFAULT_CONSOLE_MATERIALS` with `cold_iron`, `silver`, `alchemical_silver`, `bronze`, `copper`, and `brass` and making `state` optional on `resolveMaterialDefinition` / `isMaterialMetallic` lets both stateful resolvers (`invariant_enforcement.ts`, `on_hit_rider_strategies.ts`, `semantic_tags_context.ts`, `religion.system.ts`) and pure helpers (`special_materials.ts`, `item_crafting.ts`) route through one single precedence chain:
     1. Explicit `materialId` → `MaterialDefinition.isMetal` (from `campaign.rules.materials` + `DEFAULT_CONSOLE_MATERIALS`) wins unconditionally.
     2. Explicit negative tags (`'material:non_metal'`, `'non_metal'`) or a `material:<id>` tag whose `MaterialDefinition.isMetal === false` → returns `false` BEFORE checking generic `'metal'` or legacy `armorStats.isMetal` (fixing Rust Monster / Druid vow bugs on `darkwood`, `dragonhide`, and custom mod `chitin`!).
     3. Explicit positive tags (`'material:metal'`, `'metal'`, `'metallic'`, `'armor_material:metal'`) or a `material:<id>` / bare material tag whose `MaterialDefinition.isMetal === true` → returns `true`.
     4. Legacy fallback → `fallbackArmorIsMetal === true`.
   - **Explicit non-goals:** Does NOT delete `armorStats.isMetal` from `DnD35ItemDefinitionSchema` or strip it from 300+ existing JSON files (kept strictly as backward-compatible fallback parameter to `isMaterialMetallic`).

---

### Checklist Item 2 — SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Active status movement speed multiplier** | **CREATE** `resolveStatusMovementSpeedMultiplier` in `src/systems/status/status_condition_semantics.ts` (Step 1) | `computeClassicEffectiveStats` (`classic_stats.ts`), `evaluateDnD35eEntityDAG` (`dnd35e_dag_adapter.ts`), `computeActorTacticalLandSpeedFt` (`action_budget_hydration.ts`) | Eliminates ad-hoc `statusDef.movementSpeedMultiplier` loops, guarantees status-ward suspension parity (`isStatusEffectSuspended`), and removes one-turn-only speed halving blind spots. |
| **D&D 3.5e multiplicative land speed resolution** | **EXTEND** `DnD35ActorStatDAGInput.movementSpeedMultiplier` in `src/rulesets/dnd35e/modifiers/dag_helpers.ts` & `computeEffectiveLandSpeed` in `dag_resolver.ts` (Step 1) | `dnd35e_dag_adapter.ts` → `evaluateDnD35ActorStatDAG`, `computeActorTacticalLandSpeedFt` (`action_budget_hydration.ts`) | Prevents double-scaling between `dagResult.speed` and `computeActorTacticalLandSpeedFt` (mirrors existing `hasHalveRuleOverride` unscaled-delta guard). |
| **D&D 3.5e static status stat & condition projection** | **EXTEND** `evaluateDnD35eEntityDAG` in `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts` (Step 2) | All D&D 3.5e attack/AC/HP/speed/action-economy/HUD consumers | Eliminates silent dropping of `statusDef.statModifiers` and `statusDef.conditionFlags` in D&D 3.5e while preventing double-counting with `customStatModifiers`. |
| **Ruleset base content hydration** | **REUSE** `applyRulesetContentToRecord` (`src/core/loader/campaign_hydration.ts`) & `scripts/run-validator.ts` | `dnd35e-crypt` & `realms-of-shroudgarde` runtime load, editor hydration, and validation | **Old-Brain Eviction:** Deletes 10 drifted/stale items + 6 statuses + 1 effect from `dnd35e-crypt` and 3 drifted items + 3 statuses from `realms-of-shroudgarde`. |
| **Cross-campaign drift & dangling status audit** | **EXTEND** `scanDnD35eRuleset` & `scanCampaignDrift` (`scripts/audit-content-parity/`) (Step 6) | `scripts/audit-content-parity.ts`, `tests/scripts/audit_content_parity.test.ts` | Closes the `void ctx.knownItemIds` blind spot, catches redundant & drifted `dnd35e` shadow copies across `items`/`status`/`effects`, and checks `reactions.json` + `effects.json` for dangling `statusId`s. |
| **Metallic item/material detection** | **EXTEND** `isMaterialMetallic` & `DEFAULT_CONSOLE_MATERIALS` in `src/utils/material_registry.ts` (Step 1B) | `religion.system.ts`, `invariant_enforcement.ts`, `on_hit_rider_strategies.ts`, `special_materials.ts`, `item_crafting.ts`, `semantic_tags_context.ts` | **Old-Brain Eviction:** Deletes duplicate `METALLIC_MATERIAL_TOKENS`, `METAL_MATERIALS`, hardcoded `darkwood`/`dragonhide` branches, and broken `armorStats.isMetal` short-circuits; enables custom `campaign.rules.materials` everywhere. |

---

### Checklist Item 3 — Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **`limping` / `snared` persistent speed reduction** | `if (hasStatus(state, id, 'limping')) speed /= 2` in `action_budget_hydration.ts` | `StatusEffectDefinitionSchema.movementSpeedMultiplier?: number` (`0.5` in `status.json`) resolved via `resolveStatusMovementSpeedMultiplier` | **YES** — any mod status declaring `"movementSpeedMultiplier": 0.5` or `2` works automatically in Classic & D&D 3.5e. |
| **`sleeping` helpless AC & DEX=0 penalty** | `if (hasStatus(state, id, 'sleeping')) effectiveConditions.push('helpless')` | `"conditionFlags": ["helpless"]` in `status.json` projected generically when `sysContent.conditionEffects[flagId]` exists | **YES** — any mod status with `"conditionFlags": ["helpless" \| "blinded" \| "entangled" \| ...]` projects into D&D 3.5e conditions automatically. |
| **`divine_wrath` / `divine_blessing` / `haste` / `bless` typed D&D 3.5e stat bonuses** | Hardcoding `divine_blessing` `+1 sacred` in `religion.system.ts` | Typed `customStatModifiers` in `status.json` + generic non-duplicating `statusDef.statModifiers` fallback bridge in `dnd35e_dag_adapter.ts` | **YES** — any mod status using either `customStatModifiers` or `statModifiers` works without `.ts` changes. |
| **`realms-of-shroudgarde` floor fields (`fire_field`, `poison_cloud`)** | Special-casing `fire_field` ID in `field.system.ts` | Canonical `FieldDefinitionSchema` fields (`damagePerTurn: 5`, `blocksSight: true`, `statusEffectId: "poison"`), removing invalid `"duration"` key | **YES** — standard Tier 1 `FieldDefinitionSchema`. |
| **Metallic material checks (Druid vows, Rust Monster, crafting, armor tags)** | Hardcoded `mat === 'darkwood' \|\| mat === 'dragonhide'` and per-file `METAL_MATERIALS` / `METALLIC_MATERIAL_TOKENS` sets | Tier 1 `MaterialDefinition.isMetal` (`DEFAULT_CONSOLE_MATERIALS` + `campaign.rules.materials`) + `material:*` tags via `isMaterialMetallic` SPOC | **YES** — a campaign author adding `"chitin": { "isMetal": false }` or `"orichalcum": { "isMetal": true }` in `rules.json.materials` gets automatic Druid vow, Rust Monster, crafting, and tag behavior with zero `.ts` edits. |

- **Canonical Schema & Hot-Loop Audit:** Zero alias sprawl (`movementSpeedMultiplier` is a single canonical name), zero uncached Zod `.parse()` in turn/DAG/render loops (validated only at campaign load / editor boundaries).

---

### Checklist Item 4 — Cascading Effects & Dependency Check

- **Downward Dependency Direction (`lint:arch`):**
  - `src/types/campaign/entity.ts` (types) → no new imports.
  - `src/systems/status/status_condition_semantics.ts` (systems) → exports `resolveStatusMovementSpeedMultiplier`; already imported by `dnd35e_dag_adapter.ts` and `classic_stats.ts` (wait: check `classic_stats.ts` imports `systems/religion.system.ts`, `systems/lifecycle/age_stage.system.ts`, `systems/social/bond_synergies.ts` — importing `status_condition_semantics.ts` follows the exact same `rulesets → systems` downward edge!).
  - `action_budget_hydration.ts` → already imports from `systems/inventory/` and `systems/reaction.system.ts`; importing `resolveStatusMovementSpeedMultiplier` from `systems/status/status_condition_semantics.ts` is strictly acyclic!
- **Save Schema Compatibility:** Zero breaking changes to persisted `GameState` or `ActiveStatusEffect` (new field lives on static `StatusEffectDefinition` in campaign/ruleset JSON).
- **SSOT Boundaries:** Adding `resolveStatusMovementSpeedMultiplier` to `src/systems/status/status_condition_semantics.ts` will be synced to `docs/ssot/ssot_console.json` and regenerated via `bun scripts/map-codebase.ts` in Phase 4!
- **`default` Campaign Showcase:** `default/status.json` gains `movementSpeedMultiplier: 0.5` on `limping` & `snared`, `conditionFlags: ["helpless"]` on `sleeping`, `tags` on `holy_water_splash`, and `regeneration` so `drink_fountain` actively heals!
- **Generator Parity:** Both `scripts/build-realms-of-shroudgarde.ts` and `scripts/data_importers/compile_megacampaign.ts` updated in lockstep so re-running them preserves 0 Tier A drift.

---

### Checklist Item 5 — Authentic Live-Pipeline Test Strategy

Create a dedicated integration test suite `tests/dnd35e/m251_status_effects_and_campaigns_alignment.test.ts` exercising **real live pipelines** (zero synthetic `DnD35EntityData` shortcut blobs):
1. **Live Caltrops → `limping` multi-turn half-speed & Heal/Rest cure:** Create a real Level 1 Fighter via `applyCharacterCreationToPlayer` on `loadCampaignFromDisk('dnd35e-crypt')`, step onto caltrops via `resolveCaltropsStepHazard` (forced hit), verify `limping` is active AND `evaluateDnD35eEntityDAG` (`derivedMovementSpeedsFt.land === 15`) + `computeActorTacticalLandSpeedFt` (`15 ft`, NOT double-halved to `5 ft`!) persist across turns, AND verify medium armor + `limping` (`20 ft -> 10 ft`), AND verify `movementSpeedMultiplier: 2` accelerates `30 ft -> 60 ft`, AND verify Classic `computeClassicEffectiveStats` scales `100 -> 50` (and `100 -> 200` for `2×`) while respecting status suspension wards!
2. **Live `divine_blessing`, `divine_wrath`, `snared`, `sleeping`, `haste`, `bless` in D&D 3.5e DAG:** Apply each status via `applyStatusEffect` on an authentic created character and assert:
   - `divine_blessing` grants `+1 sacred` to attack, AC, and saves (zero double-counting with `statModifiers`!).
   - `divine_wrath` applies `-2 untyped` to attack, AC, and saves (zero double-counting!).
   - `snared` halves tactical land speed (`30 ft -> 15 ft`) without applying `-50 ft`.
   - `sleeping` projects `helpless` (`-4` AC, `loses_dex_to_ac`, `condition:helpless` tag, `skipsTurn: true`).
   - `haste` (campaign-local in `dnd35e-crypt` / `realms-of-shroudgarde`) grants `+30 ft` enhancement speed (`30 ft -> 60 ft`), and `bless` grants `+1 morale` attack!
3. **All 5 Campaigns Load & Alignment Verification (`loadCampaignFromDisk`):**
   - `dnd35e-crypt`: inherits canonical SRD `chainmail` (`isMetal: true`, `tags: ["armor","medium","metal"]`, `baseValue: 150`), `scale_mail` (`isMetal: true`), `leather_armor` (`armorStats` +2 AC), `short_sword` (`weaponStats` 1d6 piercing), `fertilized_egg` (`currencyUnit: "cp"`), `poison`, `antitoxin`, `limping`, `burning`, `regeneration`, `antitoxin_dose`.
   - `realms-of-shroudgarde`: inherits canonical SRD `barn_egg`, `fresh_milk`, `raw_wool` (`currencyUnit: "cp"`), canonical `poison` (`detrimental: true`, secondary stage, `resistedByStatusIds: ["antitoxin"]`), `burning`, `regeneration`; `fields.json[fire_field].damagePerTurn === 5` and `fields.json[poison_cloud].statusEffectId === 'poison'`.
   - `default`, `megacampaign`, `shroudgarde`: all 3 have `regeneration` & `antitoxin` & aligned `poison`, `smoke` has `tags: ["smoke"]`, `megacampaign` `short_sword` has `weight: 3, attackBonus: 3, baseValue: 10`, `shroudgarde` wands have no legacy `charges` key and `hay_bale` has `"organic"`.
4. **Parity Scanner Regression Gate (`tests/scripts/audit_content_parity.test.ts`):**
   - Assert `m251Issues === []`, `tierADrift === []` (0 Tier A drifts across all 5 campaigns!), and `tierCDrift === []` (0 dangling status/effect refs across fields, items, effects, and reactions!).
5. **Live `isMaterialMetallic` SPOC Consolidation Verification:**
   - Verify custom non-metal campaign material (e.g., `chitin` with `isMetal: false` in `campaign.rules.materials`) AND `dragonhide`/`darkwood` on a base-metal armor (`chainmail` / `full_plate`):
     - `resolveEffectiveArmorStats(itemDef, { state })` returns `isMetal: false`,
     - Druid `no_metal_armor_or_shield` invariant (`invariant_enforcement.ts`) permits wearing it without vow violation,
     - Rust Monster `rust_equipment` (`on_hit_rider_strategies.ts`) does NOT target/rust it,
     - `isItemMetalMaterial` (`item_crafting.ts`) returns `false`,
     - `resolveEntitySituationalTagContext` (`semantic_tags_context.ts`) reports `isMetalArmorOrShield: false`.
   - Verify custom metallic campaign material (e.g., `orichalcum` with `isMetal: true`) and canonical `cold_iron`/`mithral`/`chainmail` return `true` across all 5 callers!

---

### Checklist Item 6 — Task-Specific Planning Considerations *(Self-Extending)*

1. **Trap 1 — Double-Halving / Double-Scaling Speed in `action_budget_hydration.ts`:**
   - `evaluateDnD35ActorStatDAG` scales `dagResult.speed` using `effectiveMultiplier = (halve ? 0.5 : 1) * statusSpeedMultiplier`. Meanwhile `computeActorTacticalLandSpeedFt` previously subtracted `resolvedSpeed - baseActorSpeed` to recover flat speed bonuses when `!hasHalveRuleOverride`!
   - **Resolution:** Set `hasSpeedMultiplier = hasHalveRuleOverride || statusSpeedMultiplier !== 1` in `computeActorTacticalLandSpeedFt` so whenever ANY multiplier is active, `speedBonusFt` is computed directly from `statModifiers` (`targetStat === 'speed' | 'land_speed' | 'speed:land'`), armor reduction runs next, and `effectiveMultiplier = (isSlowedHalfSpeed ? 0.5 : 1) * statusSpeedMultiplier` is applied **strictly once**!
2. **Trap 2 — `default` / `dnd35e-crypt` / `realms-of-shroudgarde` Tests Asserting Old Shadow-Copied `items.json` or `status.json`:**
   - Checked `tests/combat/terrain_fields_hazards.test.ts:473`: uses an inline campaign fixture for `limping` — unaffected, and real `dnd35e-crypt` tests will now get the real SRD `short_sword`, `leather_armor`, `chainmail`, `scale_mail` (which all have proper `weaponStats` / `armorStats` and `baseValue`!).
   - Checked `tests/social/m209_religion_worship.test.ts` & `tests/dnd35e/m236_foundation_taxonomy_domains_deities.test.ts`: test presence of `divine_blessing` / `divine_wrath` — unaffected, and combat math is now RAW-accurate!
   - Checked `tests/dnd35e/combat/items_sockets_crafting.test.ts:481` (`sleeping` Listen check): Listen is WIS-based, unaffected by `helpless` DEX/AC changes; `tests/combat/acoustics_light_stealth.test.ts` & `tests/combat/rest_pressure_logistics.test.ts` also check Listen / manacles (which *expect* sleeping actors to be helpless!).
3. **Trap 3 — `campaign_drift.ts` Comparing Raw Disk `items.json` vs Zod-Parsed `sys.items`:**
   - If `campaign_drift.ts` compared raw campaign JSON against Zod-parsed `sys.items` (which injects `.default(...)` fields not written in raw JSON), valid overrides could show false diffs!
   - **Resolution:** Pass `baseItemsMap` built directly from raw `public/data/rulesets/dnd35e/items/*.json` files (just like `baseStatusMap` and `baseEffectsMap` are read raw from disk!), AND flag **any** `dnd35e` campaign entry whose key exists in `baseStatusMap` / `baseEffectsMap` / `baseItemsMap` as either `shadow_copy_drifts_from_ruleset_base` (if mechanically different) or `redundant_ruleset_shadow_copy` (if mechanically identical).
4. **Trap 4 — `tests/scripts/audit_content_parity.test.ts` Negative Calibration Lines 92–95:**
   - Currently lines 92–95 assert `tierADrift.length > 0` and `tierADrift.some(d => d.code === 'shadow_copy_drifts_from_ruleset_base') === true` (written back in M235 as a pre-fix negative calibration!).
   - **Resolution:** Move M251 into the positive calibration block (`m251Issues === []`, `tierADrift === []`, `tierCDrift === []`) and add a unit test calling `scanCampaignDrift` against an in-memory / temp-fixture drifted campaign (or verifying the negative calibration via `soulborn` / `ronin` + a focused unit test for `scanCampaignDrift` catching `shadow_copy_drifts_from_ruleset_base`, `redundant_ruleset_shadow_copy`, and `dangling_reaction_status_ref`!) so negative calibration stays rock-solid without leaving intentional bugs in shipped campaigns!

---

## 2. Step-by-Step Implementation & Exact Code Snippets

### Step 1 — Tier 1 Console `movementSpeedMultiplier` Schema & SPOC + D&D 3.5e DAG Speed Multiplier

1. **`src/types/campaign/entity.ts` (`StatusEffectDefinitionSchema`, around line 267):**
```ts
  statModifiers: z
    .object({
      attack: z.number().int().optional(),
      defense: z.number().int().optional(),
      maxHp: z.number().int().optional(),
      speed: z.number().int().optional()
    })
    .optional(),
  /** Optional multiplicative movement speed factor (e.g. `0.5` for half-speed limping, `2` for double speed). */
  movementSpeedMultiplier: z.number().positive().max(10).optional(),
  customStatModifiers: z.array(LifeStageStatModifierSchema).optional(),
```

2. **`src/systems/status/status_condition_semantics.ts` (add canonical SPOC `resolveStatusMovementSpeedMultiplier`):**
```ts
const MIN_STATUS_SPEED_MULTIPLIER = 0.1;
const MAX_STATUS_SPEED_MULTIPLIER = 10;

/**
 * Resolves the compounded movement speed multiplier from all active, non-suspended
 * status effects on `entityId` that declare `movementSpeedMultiplier` (defaults to `1`).
 *
 * @param state Readonly GameState.
 * @param entityId Target actor EntityId.
 * @returns Clamped multiplicative speed factor in `[0.1, 10]` (`1` when unaffected).
 */
export function resolveStatusMovementSpeedMultiplier(
  state: Readonly<GameState>,
  entityId: EntityId
): number {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeEffects = statuses?.activeEffects ?? [];
  if (activeEffects.length === 0) return 1;

  const suspended = collectSuspendedStatusSets(activeEffects);
  let multiplier = 1;
  let hasAny = false;
  for (const eff of activeEffects) {
    if (eff.duration <= 0 && eff.isPermanent !== true) continue;
    const def = state.campaign.status[eff.baseStatusId ?? eff.effectId];
    if (isStatusEffectSuspended(eff, def, suspended)) continue;
    if (def?.movementSpeedMultiplier !== undefined && def.movementSpeedMultiplier > 0) {
      multiplier *= def.movementSpeedMultiplier;
      hasAny = true;
    }
  }
  if (!hasAny) return 1;
  return Math.min(MAX_STATUS_SPEED_MULTIPLIER, Math.max(MIN_STATUS_SPEED_MULTIPLIER, multiplier));
}
```

3. **`src/rulesets/classic/classic_stats.ts` (consume `resolveStatusMovementSpeedMultiplier` & respect suspended statuses):**
```ts
  const statusSpeedMultiplier = resolveStatusMovementSpeedMultiplier(state, entityId);
  const rawFinalSpeed = Math.max(0, baseSpeed + speedBonus);
  const finalSpeed =
    statusSpeedMultiplier !== 1 && rawFinalSpeed > 0
      ? Math.max(1, Math.floor(rawFinalSpeed * statusSpeedMultiplier))
      : rawFinalSpeed;
```

4. **`src/rulesets/dnd35e/modifiers/dag_helpers.ts` & `src/rulesets/dnd35e/modifiers/dag_resolver.ts`:**
- Add `readonly movementSpeedMultiplier?: number | undefined;` to `DnD35ActorStatDAGInput`.
- In `dag_resolver.ts:467-469`:
```ts
    const rawTotal = Math.max(0, baseVal + bonus);
    const effectiveMultiplier =
      (input.halveMovementSpeed === true ? 0.5 : 1) * (input.movementSpeedMultiplier ?? 1);
    return effectiveMultiplier !== 1
      ? Math.max(5, Math.floor((rawTotal * effectiveMultiplier) / 5) * 5)
      : rawTotal;
```

5. **`src/rulesets/dnd35e/cartridge/action_budget_hydration.ts` (`computeActorTacticalLandSpeedFt`, lines 180–212):**
```ts
  const statusSpeedMultiplier = resolveStatusMovementSpeedMultiplier(state, entityId);
  const hasSpeedMultiplier = hasHalveRuleOverride || statusSpeedMultiplier !== 1;
  const speedBonusFt = hasSpeedMultiplier
    ? resolveTypedModifiersWithBreakdown(
        (dagEval?.statModifiers ?? []).filter(
          (m) => m.targetStat === 'speed' || m.targetStat === 'land_speed' || m.targetStat === 'speed:land'
        ),
        { selfTags }
      ).total
    : resolvedSpeed - baseActorSpeed;
  ...
  const isSlowedHalfSpeed = selfTags.includes('condition:slowed') || hasHalveRuleOverride;
  const effectiveSpeedMultiplier = (isSlowedHalfSpeed ? 0.5 : 1) * statusSpeedMultiplier;
  const speedAfterSlowFt =
    effectiveSpeedMultiplier !== 1
      ? Math.max(
          FEET_PER_GRID_SQUARE,
          Math.floor((armorAdjustedFt * effectiveSpeedMultiplier) / FEET_PER_GRID_SQUARE) * FEET_PER_GRID_SQUARE
        )
      : armorAdjustedFt;
```

---

### Step 1B — Consolidate Metallic Material Detection onto Tier 1 `isMaterialMetallic` SPOC

1. **`src/utils/material_registry.ts`:**
   - Add `cold_iron`, `silver`, `alchemical_silver`, `bronze`, `copper`, and `brass` (`isMetal: true`) to `DEFAULT_CONSOLE_MATERIALS`.
   - Make `state` optional (`state?: Readonly<GameState> | undefined`) on `resolveMaterialDefinition` and `isMaterialMetallic` so pure helpers fall back cleanly to `DEFAULT_CONSOLE_MATERIALS` when `state` is omitted.
   - Normalize `materialId` case-insensitively and check `material:<id>` non-metal tags before positive `'metal'` / legacy `fallbackArmorIsMetal`:
```ts
export function resolveMaterialDefinition(
  state: Readonly<GameState> | undefined,
  materialId: string | undefined
): MaterialDefinition | undefined {
  if (!materialId) return undefined;
  const normalized = materialId.trim().toLowerCase();
  if (normalized.length === 0) return undefined;
  const campaignMat = state?.campaign.rules.materials?.[normalized];
  const defaultMat = DEFAULT_CONSOLE_MATERIALS[normalized];
  if (campaignMat && defaultMat) {
    return {
      ...defaultMat,
      ...campaignMat,
      ...(defaultMat.durability || campaignMat.durability
        ? { durability: { ...(defaultMat.durability ?? {}), ...(campaignMat.durability ?? {}) } }
        : {})
    };
  }
  return campaignMat ?? defaultMat;
}

export function isMaterialMetallic(
  state: Readonly<GameState> | undefined,
  materialId: string | undefined,
  itemTags?: ReadonlyArray<string>,
  fallbackArmorIsMetal?: boolean
): boolean {
  if (materialId) {
    const cleanId = materialId.trim().toLowerCase().replace(/^material:/, '');
    if (cleanId === 'non_metal') return false;
    if (cleanId === 'metal' || cleanId === 'metallic') return true;
    const def = resolveMaterialDefinition(state, cleanId);
    if (def?.isMetal !== undefined) return def.isMetal;
  }
  if (itemTags && itemTags.length > 0) {
    let sawPositiveMetalTag = false;
    for (const rawTag of itemTags) {
      const lower = rawTag.trim().toLowerCase();
      if (lower === 'material:non_metal' || lower === 'non_metal') return false;
      if (lower === 'material:metal' || lower === 'metal' || lower === 'metallic' || lower === 'armor_material:metal') {
        sawPositiveMetalTag = true;
        continue;
      }
      const isPrefixedMat = lower.startsWith('material:');
      const cleanToken = isPrefixedMat ? lower.slice('material:'.length) : lower;
      const matDef = resolveMaterialDefinition(state, cleanToken);
      if (matDef?.isMetal === false) return false;
      if (matDef?.isMetal === true) sawPositiveMetalTag = true;
    }
    if (sawPositiveMetalTag) return true;
  }
  return fallbackArmorIsMetal === true;
}
```
2. **Route all 5 D&D 3.5e callers through `isMaterialMetallic`:**
   - `src/rulesets/dnd35e/combat/invariant_enforcement.ts:297-306`: replace hardcoded `darkwood`/`dragonhide` & raw tag checks with `isArmorOrShield && isMaterialMetallic(state, effectiveMaterial, itemTags, dndItemDef.armorStats?.isMetal === true)`.
   - `src/rulesets/dnd35e/combat/on_hit_rider_strategies.ts:273-292`: remove `METALLIC_MATERIAL_TOKENS`, pass `itemComp.specialMaterial ?? def.specialMaterial ?? structural?.materialTag` + merged `def.tags` & overlay tags + `def.armorStats?.isMetal === true` into `isMaterialMetallic`.
   - `src/rulesets/dnd35e/equipment/special_materials.ts:207-276`: accept optional `state?: Readonly<GameState>` in `resolveEffectiveArmorStats` options and replace `Boolean(armorStats.isMetal) && !isDarkwood` with `isMaterialMetallic(options?.state, rawMat, tags, armorStats.isMetal === true)`.
   - `src/rulesets/dnd35e/equipment/item_crafting.ts:85-91`: remove `METAL_MATERIALS`, update `isItemMetalMaterial(itemDef, itemComp?, state?)` to delegate directly to `isMaterialMetallic(state, itemComp?.specialMaterial ?? itemDef.specialMaterial, itemDef.tags, itemDef.armorStats?.isMetal === true)`.
   - `src/rulesets/dnd35e/semantic_tags_context.ts:118-140`: pass `{ state }` to `resolveEffectiveArmorStats(itemDef, { state })` and replace raw `itemTags.includes('metal') || itemTags.includes('armor_material:metal')` fallback with `isMaterialMetallic(state, itemComp?.specialMaterial ?? itemDef.specialMaterial, itemTags, itemDef.armorStats?.isMetal === true)`.

---

### Step 2 — D&D 3.5e Cartridge `statusDef.conditionFlags`, `statusDef.statModifiers` Bridge & `movementSpeedMultiplier` Wiring

In **`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`**:
1. **Lines 749–765 (`statusDef.conditionFlags` → `effectiveConditions`):**
   Collect active, non-suspended `sDef?.conditionFlags` whose `flagId` exists in `sysContent?.conditionEffects` and merge deduplicated into `baseEffectiveConditions` (also injecting `condition:${flagId}` into `selfTags` via `conditionEffects` `grantedTags` so `condition:helpless` is immediately live).
2. **Lines 944–956 (`statusDef.statModifiers` non-duplicating fallback bridge):**
```ts
    const coveredCustomTargets = new Set<string>();
    if (statusDef.customStatModifiers) {
      for (const customMod of statusDef.customStatModifiers) {
        coveredCustomTargets.add(customMod.targetStat);
        extraModifiers.push({
          targetStat: customMod.targetStat,
          value: customMod.value,
          bonusType: customMod.bonusType as StatModifier['bonusType'],
          sourceId: `status:${activeEffect.effectId}:${customMod.id}`,
          sourcePath: `status:${activeEffect.effectId}/${customMod.id}`,
          origin: 'mundane'
        });
      }
    }
    if (statusDef.statModifiers) {
      const legacyEntries: ReadonlyArray<readonly [StatModifier['targetStat'], number | undefined]> = [
        ['attack', statusDef.statModifiers.attack],
        ['ac', statusDef.statModifiers.defense],
        ['max_hp', statusDef.statModifiers.maxHp],
        ...(statusDef.movementSpeedMultiplier === undefined ? ([['speed', statusDef.statModifiers.speed]] as const) : [])
      ];
      for (const [targetStat, value] of legacyEntries) {
        if (value === undefined || value === 0 || coveredCustomTargets.has(targetStat)) continue;
        extraModifiers.push({
          targetStat,
          value,
          bonusType: 'untyped',
          sourceId: `status:${activeEffect.effectId}:stat:${targetStat}`,
          sourcePath: `status:${activeEffect.effectId}/stat:${targetStat}`,
          origin: 'mundane'
        });
      }
    }
```
3. **Lines 1549–1554 (`buildDagInput`):**
   Compute `const statusMovementSpeedMultiplier = resolveStatusMovementSpeedMultiplier(state, entityId);` and pass `...(statusMovementSpeedMultiplier !== 1 ? { movementSpeedMultiplier: statusMovementSpeedMultiplier } : {})` to `buildDagInput`.

---

### Step 3 — Canonical `public/data/rulesets/dnd35e/status.json` Updates

Update `public/data/rulesets/dnd35e/status.json`:
- `limping`: add `"movementSpeedMultiplier": 0.5`, `"tags": ["effect:wound", "effect:slow"]`.
- `sleeping`: add `"conditionFlags": ["helpless"]`.
- `holy_water_splash`: add `"tags": ["effect:holy_water", "holy"]`.
- `divine_wrath`: add `"customStatModifiers"` (`attack: -2 untyped`, `ac: -2 untyped`) alongside `statModifiers` & `saveModifiers`.
- `divine_blessing`: add `"customStatModifiers"` (`attack: 1 sacred`, `ac: 1 sacred`) alongside `statModifiers` & `saveModifiers`.
- `snared`: replace `"statModifiers": { "speed": -50 }` with `"movementSpeedMultiplier": 0.5`, `"tags": ["effect:snared"]`.
- Add canonical `burning` (`detrimental: true`, `perTurnDamage: 2`, `tags: ["effect:fire"]`) and `regeneration` (`detrimental: false`, `perTurnHeal: 2`, `tags: ["effect:healing"]`).

---

### Step 4 — D&D 3.5e Campaigns Alignment (`dnd35e-crypt` & `realms-of-shroudgarde` + Generator)

1. **`public/data/campaigns/dnd35e-crypt/`:**
   - `status.json`: delete 6 ruleset entries (`antitoxin`, `burning`, `holy_water_splash`, `limping`, `poison`, `sleeping`); align `haste` (`detrimental: false`, `statModifiers: { speed: 30 }`, `customStatModifiers` +30 ft enhancement) with `realms-of-shroudgarde`; keep `confusion`, `stun`, `weakness`.
   - `effects.json`: delete `antitoxin_dose` (inherited from `rulesets/dnd35e/effects.json`).
   - `items.json`: delete all 10 ruleset shadow copies (`backpack`, `chainmail`, `fertilized_egg`, `heavy_mace`, `heavy_wooden_shield`, `leather_armor`, `longsword`, `quarterstaff`, `scale_mail`, `short_sword`).
   - `fields.json`: add `"tags": ["smoke"]` to `smoke`.
2. **`public/data/campaigns/realms-of-shroudgarde/` + `scripts/build-realms-of-shroudgarde.ts`:**
   - `status.json`: delete `poison`, `burning`, `regeneration` (inherited from `rulesets/dnd35e/status.json`); align `confusion` (`detrimental: true`, no empty `flags`), `haste` (`detrimental: false`, `statModifiers: { speed: 30 }`, `customStatModifiers` +30 ft enhancement, no empty `flags`), and `bless` (`detrimental: false`, `statModifiers: { attack: 1 }`, `customStatModifiers` +1 morale attack, no empty `flags`).
   - `items.json`: delete 3 ruleset shadow copies (`barn_egg`, `fresh_milk`, `raw_wool`).
   - `fields.json`: fix `fire_field` (`blocksSight: false`, `damagePerTurn: 5`, remove invalid `duration`) and `poison_cloud` (`blocksSight: true`, `statusEffectId: "poison"`, remove invalid `duration`).
   - Mirror the exact `status`, `fields`, and `campaignItems` changes in `scripts/build-realms-of-shroudgarde.ts`!

---

### Step 5 — Classic Campaigns Alignment (`default`, `megacampaign`, `shroudgarde` + Importer)

1. **`public/data/campaigns/default/`:**
   - `status.json`: add `movementSpeedMultiplier: 0.5` + `tags: ["effect:wound", "effect:slow"]` on `limping`; replace `statModifiers: { speed: -50 }` with `movementSpeedMultiplier: 0.5` + `tags: ["effect:snared"]` on `snared`; add `conditionFlags: ["helpless"]` on `sleeping`; add `tags: ["effect:holy_water", "holy"]` on `holy_water_splash`; add `regeneration` (`detrimental: false`, `perTurnHeal: 1`).
   - `items.json`: add canonical `baseValue` on `apple` (`5`), `food_ration` (`10`), `health_potion` (`20`), `potion_haste` (`40`), `scroll_identify` (`15`), `short_sword` (`10`), `wand_of_fire` (`150`), `wand_of_lightning` (`150`).
2. **`public/data/campaigns/megacampaign/` + `scripts/data_importers/compile_megacampaign.ts`:**
   - `status.json`: align `poison` with `default`, add `antitoxin` & `regeneration`.
   - `fields.json`: add `"tags": ["smoke"]` to `smoke`.
   - `items.json`: align `short_sword` (`name: "Short Sword"`, `weight: 3`, `attackBonus: 3`, `baseValue: 10`, matching `default`), add `"organic"` tag to `bones`, and backfill `baseValue` on `apple`, `food_ration`, `health_potion`, `potion_haste`, `scroll_identify`, `wand_of_fire`, `wand_of_lightning`.
   - `scripts/data_importers/compile_megacampaign.ts`: ensure canonical `defaultItems` take precedence over raw Incursion duplicates on shared IDs (so `short_sword` and `bones` never regress when re-running the importer).
3. **`public/data/campaigns/shroudgarde/`:**
   - `status.json`: align `poison` with `default` and add `antitoxin`.
   - `fields.json`: add `"tags": ["smoke"]` to `smoke`.
   - `items.json`: remove stale `"charges": 5` from `wand_of_fire` and `wand_of_lightning`; add `"organic"` tag to `hay_bale`.

---

### Step 6 — Content-Parity Scanner Upgrade, Regeneration & Tests

1. **`scripts/audit-content-parity/ruleset_checks.ts`:**
   - Add `'movementSpeedMultiplier'` and `'conditionFlags'` to `hasGeneralBackingMechanics` (`directKeys`).
   - Collect and return raw `baseItemsMap` from `public/data/rulesets/dnd35e/items/*.json` on `RulesetScanOutput`.
2. **`scripts/audit-content-parity/campaign_drift.ts` & `scripts/audit-content-parity.ts`:**
   - Pass `baseItemsMap` in `CampaignDriftContext`.
   - Move `'rules.json'`, `'tag_registry.json'`, `'trait_registry.json'` from `TIER_A_RULE_SHADOW_FILES` to `TIER_B_POLICY_FILES`.
   - Extend the `dnd35e` ruleset-shadow check to cover `'items.json'` alongside `'status.json'` and `'effects.json'`, emitting `shadow_copy_drifts_from_ruleset_base` when mechanically different and `redundant_ruleset_shadow_copy` when mechanically identical!
   - Add Tier C checks for `reactions.json` (`consequences[]` with `type === 'apply_status'` → `statusId` in `localStatuses`) and `effects.json` (`type === 'apply_status'` → `statusId` in `localStatuses`).
3. **Regenerate parity artifacts:** Run `bun scripts/audit-content-parity.ts` to update `docs/dnd35e/CONTENT_PARITY_REPORT.md` and `docs/dnd35e/content_parity_baseline.json`.
4. **Tests:**
   - Add `tests/dnd35e/m251_status_effects_and_campaigns_alignment.test.ts` (live pipeline tests + targeted `scanCampaignDrift` negative-calibration test).
   - Update `tests/scripts/audit_content_parity.test.ts` (`m251Issues === []`, `tierADrift === []`, `tierCDrift === []`).
5. **Phase 4 Verification:** Run `./verify.sh` (all 8 stages), sync `docs/ssot/ssot_console.json` + regenerate `docs/SSOT_*.md`, update `docs/MILESTONES.md`, and run `compile_applet` + `lint_applet`.
