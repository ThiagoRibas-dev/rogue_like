# Phase 2 Implementation Plan — Milestone 214: Declarative Settlement Categories (DMG Table 5–2), Cultural Demographic Profiles & Ring-2 Cohort Ledger

*Status: Phase 2 Plan Pass (Awaiting Explicit User Approval Before Phase 3 Coding)*
*Confirmed Phase 1 Decisions Applied:*
- **Ready Cash Ownership:** Independent liquid gold pool per individual shop (`ShopComponent.readyCashRemainingBaseUnits` & `ShopComponent.readyCashCapBaseUnits`).
- **GP Limit / Ready Cash Enforcement:** Reject sale with a clear GP limit or remaining ready-cash notice (`executeSellItem` + `TradeModal.tsx`).
- **Prosperity & Food Stock Scarcity Curve:** Narrower linear curve clamped to `[0.80, 1.25]`.
- **UI Projections:** Both `TradeModal.tsx` and `LegendsModal.tsx`.
- **Three-Tier Discipline:** Strict separation of Tier 1 Console primitives, Tier 2 Cartridge hooks, and Tier 3 JSON content declarations.

---

## 1. Three-Tier Architecture & Generalization Re-Evaluation

### Concrete Layering Map (Console vs. Cartridge vs. Content)

| Layer | Responsibility & Concrete Artifacts | Reuse Contract & Explicit Non-Goals |
| :--- | :--- | :--- |
| **Tier 1 — Core Console Primitives** (`src/types/`, `src/constants/`, `src/utils/`, `src/systems/`, `src/map/`, `src/core/`, `src/editor/`, `src/rendering/`) | 1. **Settlement & Demographic Zod Schemas (`src/types/campaign/settlement_demographics.ts` re-exported from `src/types/campaign.types.ts`):** `SettlementCategoryDefinitionSchema`, `DemographicProfileDefinitionSchema`, `WildEcologyRuleSchema`, `SettlementScarcityConfigSchema`.<br>2. **Ring-2 Cohort & Ecology Data (`src/types/macro_world.types.ts`):** `UrbanPopulationCohort`, `HighestLevelNpcEntry`, `WildPopulationBucket`, optional fields on `MacroSiteRecord`, `MacroWorldState`, `MacroSimCampaignContext`.<br>3. **Worker-Safe Dice SPOC (`src/utils/dice.ts`):** Extracted pure `rollDeterministicDice` & `deterministicUnitFloat` shared between `age_stage.system.ts`, `worldgen_continent.ts`, and `macro_world.system.ts`.<br>4. **Hybrid Resolution & Economy SPOC (`src/systems/macro/settlement_registry.ts`):** `resolveSettlementCategory`, `resolveAllSettlementCategories`, `resolveDemographicProfile`, `resolveAllDemographicProfiles`, `resolveMacroSiteForArea`, `computeSettlementReadyCashCapBaseUnits`, `resolveShopEconomyProfile`, `initializeShopReadyCash`.<br>5. **Trade & Restock Wiring (`src/utils/trade.ts`, `src/systems/shop.system.ts`, `src/systems/map/site_materializer.ts`, `src/core/ecs/ecs_spawner.ts`):** Linear `[0.80, 1.25]` scarcity curve, GP-limit item filtering, per-shop `readyCashRemainingBaseUnits` tracking & replenishment, sale rejection messages.<br>6. **Ring-2 Cohort & Ecology Kernel (`src/map/worldgen_continent.ts`, `src/systems/macro/legends_simulator.ts`, `src/systems/macro/macro_world.system.ts`):** Declarative category matching by population, deterministic cohort seeding, Table 5–3 class rolling (including generic `bonusRollRules`), fractional-flow stage aging, raid casualties, and clamped predator-prey `WildPopulationBucket` ticks.<br>7. **Console UI Projections (`TradeModal.tsx`, `LegendsModal.tsx`):** Render settlement tier badge, shop ready cash / cap, GP limit, scarcity breakdown, cohorts, and Table 5–3 highest-level locals—zero `rulesetId` branching. | **Contract:** Every Console schema/system uses opaque string IDs (`classOrTrackId`, `speciesId`, `stageId`, `occupationId`, `categoryId`) and active currency base units.<br>**Non-Goals:** Never reference D&D tier IDs (`thorp`), SRD class names (`wizard`), or SRD alignment/power-center politics in Tier 1 `.ts`. Defer Ring-2 → Ring-1 NPC materialization (`Promote/Demote`) to **M215** (`promotedIndices` preserved as empty `[]`). |
| **Tier 2 — Ruleset Cartridge (`dnd35e`)** (`src/rulesets/dnd35e/`) | 1. **`DnD35SystemContentSchema` & `DND35E_SYSTEM_CONTENT_FILES`:** Load & Zod-validate `settlement_categories.json` and `demographic_profiles.json`.<br>2. **`src/rulesets/dnd35e/lifecycle_resolver.ts` + `dnd35e_ruleset.ts`:** Implement `RulesetContract.resolveSettlementCategory`, `resolveAllSettlementCategories`, `resolveDemographicProfile`, and `resolveAllDemographicProfiles` reading `getDnD35SystemContent(state.campaign)`.<br>3. **Optional `evaluateTradePriceModifier` Compatibility:** Keep existing CHA/skill/standing Cartridge hooks additive and non-overlapping with Tier 1 settlement scarcity `[0.80, 1.25]`. | **Contract:** Cartridge is the SRD/DMG data host and future M215 race/class hydrator without inventing parallel Tier 1 math.<br>**Non-Goals:** Do not import `dnd35e` in `world_sim.worker.ts`; do not duplicate tier selection or shop math in Cartridge. |
| **Tier 3 — System Content & Campaign JSON** (`public/data/rulesets/dnd35e/`, `public/data/campaigns/`) | 1. **`public/data/rulesets/dnd35e/settlement_categories.json`:** DMG Table 5–2 (`thorp`..`metropolis`) in `cp` base units (`4000`..`10000000`), `readyCashFormulaDivisor: 20`, `nonAdultMultiplier: 1.3`, `garrisonRatio: 0.01`, `militiaRatio: 0.05`, `communityModifier`, `highestLevelRollCount`, plus declarative `bonusRollRules` for Thorp/Hamlet 5% (`+10`) druid/ranger rule.<br>2. **`public/data/rulesets/dnd35e/demographic_profiles.json`:** `human_frontier`, `dwarven_hold`, `elven_enclave`, `halfling_shire`, `gnomish_warren`, `orcish_war_camp` using SRD races, occupations/archetypes, DMG Table 5–3 class dice, `defaultExclusivityClauses`, `culturalTabooTags`.<br>3. **Classic `default` Campaign Showcase:** `settlement_categories.json` (`gold` base units `40`..`100000`), `demographic_profiles.json` (`human_settlers`, `woodland_rangers`), `areas.json` (`safe_hub` bound to `small_town` / `human_settlers`), `rules.json` (`macroWorld.wildEcologyRules`).<br>4. **`dnd35e-crypt` Campaign Showcase:** `areas.json` (`safe_hub` bound to `village` / `human_frontier`). | **Contract:** Modders can author any new settlement tier, cultural demographic profile, or biome ecology web purely in JSON.<br>**Litmus Result:** 100% pass—zero `.ts` edits required for new settlements, cultures, classes, or wildlife chains. |

---

## 2. SPOC & Reuse Table (Built Before Callers)

| Operation / Concern | Canonical SPOC Unit | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Deterministic dice rolling (`"2d20"`, `"4d4"`)** | `src/utils/dice.ts` (`rollDeterministicDice`, `deterministicUnitFloat`) *(Extract Step 1)* | `age_stage.system.ts`, `worldgen_continent.ts`, `macro_world.system.ts`, `settlement_registry.ts` | Eliminates duplicate regex dice parser and prevents worker threads from importing `age_stage.system.ts`. |
| **Hybrid Settlement Category & Demographic Profile lookup** | `src/systems/macro/settlement_registry.ts` (`resolveSettlementCategory`, `resolveDemographicProfile`, `resolveAll*`) *(Create Step 1)* | `buildMacroSimContext`, `resolveShopEconomyProfile`, `campaign_validator.ts`, `LegendsModal.tsx` | Single Precedence SPOC (`campaign -> ruleset`) mirroring M212 `resolveLifeStageTable`. |
| **Area → MacroSite & Area → SettlementCategory lookup** | `resolveMacroSiteForArea(state, areaId)` & `resolveShopEconomyProfile(state, shopEntityId, areaId?)` in `settlement_registry.ts` *(Create Step 1)* | `site_materializer.ts`, `shop.system.ts`, `trade.ts`, `ecs_spawner.ts`, `TradeModal.tsx` | Replaces inline `areaDef?.macroSiteId ?? rules.macroWorld?.areaSiteBindings?.[areaId]` copies and ensures consistent GP limit + ready cash caps across UI & backend. |
| **Shop Ready Cash initialization & replenishment** | `computeSettlementReadyCashCapBaseUnits(category, adultPop, fallbackAdultPop)` & `resolveEffectiveShopReadyCash(state, shopEntityId, shop)` in `settlement_registry.ts` *(Create Step 1)* | `ecs_spawner.ts`, `shop.system.ts` (`executeSellItem`, `executeBuyItem`, `restockShop`), `site_materializer.ts` (`spawnCaravanEntities`, `caravan_arrived`), `TradeModal.tsx` | Guarantees lazy-migrated existing saves & newly spawned shops always share exact DMG cap math `floor((gpLimit * adultPop) / divisor)`. |
| **Settlement GP Limit item filtering** | `filterItemsBySettlementGpLimit(items, gpLimitInBaseUnits, currencyConfig, buyTags)` in `utils/trade.ts` *(Extend Step 2)* | `restockShop` (`shop.system.ts`), `spawnCaravanEntities` / `caravan_arrived` (`site_materializer.ts`) | Eliminates inline duplicate tag loops in `site_materializer.ts` and enforces GP limit on both town restocks and arriving caravans. |
| **Trade scarcity price curve `[0.80, 1.25]`** | `computeSettlementScarcityModifier(site, itemTags, rulesConfig)` inside `utils/trade.ts` (`getTradePriceBreakdown` + `getEffectiveItemPriceInBaseUnits`) | `shop.system.ts`, `TradeModal.tsx` | Ensures identical price displayed in `TradeModal.tsx` and charged/paid in `executeBuyItem` / `executeSellItem`. |

---

## 3. Declarative Purity, Canonical Schemas & Key Snippets

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes Litmus Test? |
| :--- | :--- | :--- | :---: |
| **Thorp/Hamlet 5% +10 Druid/Ranger rule (DMG p. 139)** | `if (cat.id === 'thorp' && (cls === 'druid' || cls === 'ranger')) bonus = 10;` | Generic `bonusRollRules?: [{ chancePercent: 5, bonusModifier: 10, eligibleClassIds: ['druid', 'ranger'] }]` on `SettlementCategoryDefinitionSchema` | **Yes** |
| **Adult vs. Non-Adult cohort classification** | `if (cohort.stageId === 'juvenile') ...` | Compiled `MacroStageTransitionSummary` read from `stage_tables.json` (`isJuvenile`, `canReproduce`, `durationDays`) packed into `MacroSimCampaignContext` | **Yes** |
| **Site category selection at worldgen** | Hardcoded switch `archetype === 'capital' ? 'small_city' : ...` | Match target adult population against loaded `settlementCategories` sorted by `minAdultPopulation`, with `defaultSettlementCategoryId` fallback | **Yes** |
| **Cultural species/occupation/exclusivity defaults** | Hardcoding dwarf vs. human tables in TypeScript | `DemographicProfileDefinitionSchema` with `speciesWeights`, `stageWeights`, `occupationWeights`, `highestLevelNpcTable`, `defaultExclusivityClauses` (reusing `ExclusivityClauseSchema`), `culturalTabooTags` | **Yes** |
| **Wild predator-prey ecology** | Hardcoding `'deer'` and `'wolf'` constants in `macro_world.system.ts` | Declarative `wildEcologyRules` (`WildEcologyRuleSchema[]`) in `rules.macroWorld` with `biomes`, `speciesId`, `trophicRole`, `preySpeciesIds`, `baseCarryingCapacity`, `naturalGrowthRate`, `predationRate`, `minRecoveryFloor` | **Yes** |

### Concrete Zod Schemas & TypeScript Interfaces

#### A. New File: `src/types/campaign/settlement_demographics.ts` (re-exported via `src/types/campaign.types.ts`)
```ts
import { z } from 'zod';
import { ExclusivityClauseSchema } from './social.ts';

export const BonusClassRollRuleSchema = z.object({
  id: z.string().min(1),
  chancePercent: z.number().min(0).max(100),
  bonusModifier: z.number().int(),
  eligibleClassIds: z.array(z.string().min(1)).min(1)
});
export type BonusClassRollRule = z.infer<typeof BonusClassRollRuleSchema>;

export const SettlementCategoryDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  minAdultPopulation: z.number().int().nonnegative(),
  maxAdultPopulation: z.number().int().positive(),
  nonAdultMultiplier: z.number().min(1).max(3).default(1.3),
  gpLimitInBaseUnits: z.number().int().nonnegative(),
  readyCashFormulaDivisor: z.number().positive().default(20),
  garrisonRatio: z.number().min(0).max(1).default(0.01),
  militiaRatio: z.number().min(0).max(1).default(0.05),
  communityModifier: z.number().int(),
  highestLevelRollCount: z.number().int().positive().default(1),
  bonusRollRules: z.array(BonusClassRollRuleSchema).optional(),
  eligibleSiteArchetypes: z.array(z.string().min(1)).optional()
});
export type SettlementCategoryDefinition = z.infer<typeof SettlementCategoryDefinitionSchema>;

export const DemographicProfileDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  speciesWeights: z.record(z.string().min(1), z.number().nonnegative()),
  stageWeights: z.record(z.string().min(1), z.number().nonnegative()).optional(),
  occupationWeights: z.record(z.string().min(1), z.number().nonnegative()),
  highestLevelNpcTable: z.record(z.string().min(1), z.string().min(1)),
  defaultExclusivityClauses: z.array(ExclusivityClauseSchema).default([]),
  culturalTabooTags: z.array(z.string().min(1)).default([])
});
export type DemographicProfileDefinition = z.infer<typeof DemographicProfileDefinitionSchema>;

export const WildTrophicRoleSchema = z.enum(['prey', 'predator', 'scavenger']);
export type WildTrophicRole = z.infer<typeof WildTrophicRoleSchema>;

export const WildEcologyRuleSchema = z.object({
  id: z.string().min(1),
  speciesId: z.string().min(1),
  trophicRole: WildTrophicRoleSchema,
  biomes: z.array(z.string().min(1)).min(1),
  baseCarryingCapacity: z.number().int().positive(),
  initialFillRatio: z.number().min(0).max(1).default(0.6),
  naturalGrowthRate: z.number().min(0).max(1).default(0.08),
  predationRate: z.number().min(0).max(1).default(0.04),
  preySpeciesIds: z.array(z.string().min(1)).default([]),
  minRecoveryFloor: z.number().int().nonnegative().default(2),
  settlementPressureWeight: z.number().min(0).max(1).default(0.15)
});
export type WildEcologyRule = z.infer<typeof WildEcologyRuleSchema>;
```

#### B. Ring-2 Types (`src/types/macro_world.types.ts`) & `ShopComponent` (`src/types/components/world_components.types.ts`)
```ts
export interface UrbanPopulationCohort {
  readonly id: string;
  readonly speciesId: string;
  readonly stageId: string;
  readonly occupationId: string;
  readonly count: number;
  readonly promotedIndices: ReadonlyArray<number>;
}

export interface HighestLevelNpcEntry {
  readonly classOrTrackId: string;
  readonly level: number;
}

export interface WildPopulationBucket {
  readonly regionId: string;
  readonly biome: MacroBiomeKind;
  readonly speciesId: string;
  readonly trophicRole: 'prey' | 'predator' | 'scavenger';
  readonly count: number;
  readonly carryingCapacity: number;
  readonly naturalGrowthRate: number;
  readonly predationRate: number;
  readonly preySpeciesIds: ReadonlyArray<string>;
  readonly minRecoveryFloor: number;
}
```
Added **optional** (`exactOptionalPropertyTypes` safe, v5 save backward-compatible) fields:
- `MacroSiteRecord`:
  - `readonly settlementCategoryId?: string | undefined;`
  - `readonly demographicProfileId?: string | undefined;`
  - `readonly adultPopulation?: number | undefined;`
  - `readonly cohorts?: ReadonlyArray<UrbanPopulationCohort> | undefined;`
  - `readonly highestLevelLocals?: ReadonlyArray<HighestLevelNpcEntry> | undefined;`
- `MacroWorldState`:
  - `readonly wildPopulations?: ReadonlyArray<WildPopulationBucket> | undefined;`
- `ShopComponent`:
  - `readonly readyCashRemainingBaseUnits?: number | undefined;`
  - `readonly readyCashCapBaseUnits?: number | undefined;`
  - `readonly macroSiteId?: string | undefined;`
- `AreaDefinitionSchema`:
  - `settlementCategoryId: z.string().optional()`
  - `demographicProfileId: z.string().optional()`

#### C. Scarcity Price Curve & Trade Integration (`src/utils/trade.ts`, `src/systems/shop.system.ts`)
- **`computeSettlementScarcityDelta(site, itemTags)`** (exact bounded `[0.80, 1.25]` linear curve):
  - `prosperityDelta`: `(50 - site.prosperity) / 50 * 0.15` (so prosperity `0` → `+0.15`, prosperity `100` → `-0.15` on scarcity costs; wait—let's keep food/consumables responsive to `foodStock` too!).
  - Specifically, for items tagged `food` or `consumable` (or generic scarcity blend):
    - `foodNorm = clamp((site.foodStock - 50) / 50, -1, 1)` (negative during famine, positive during surplus)
    - `prosperityNorm = clamp((site.prosperity - 50) / 50, -1, 1)`
    - Raw factor `1.0 + (-foodNorm * foodWeight - prosperityNorm * prosperityWeight)`, where `foodWeight = 0.20` for food-tagged items (else `0.05`) and `prosperityWeight = 0.05` when scarce / `-0.05`... Wait: let's make sure the **settlement multiplier itself** stays cleanly clamped to **`[0.80, 1.25]`** (`SETTLEMENT_SCARCITY_MIN_MULT = 0.80`, `SETTLEMENT_SCARCITY_MAX_MULT = 1.25`), and expresses its contribution as `multiplier *= scarcityMult` (or additive `scarcityMult - 1.0`) annotated cleanly as `Settlement Economy (+20%)` / `Settlement Surplus (-12%)`!
    - Also adjust `sellMultiplier` gently when town prosperity is depressed (`< 40`, slight markdown, still clamped safely by existing arbitrage bounds).
- **`executeSellItem` (`src/systems/shop.system.ts`)**:
  1. Resolve `economyCtx = resolveShopEconomyProfile(state, shopEntityId)`.
  2. If `economyCtx` exists (merchant belongs to a settled area or site with a `SettlementCategoryDefinition`):
     - Compute `effectiveCashCap` & `remainingCash = shop.readyCashRemainingBaseUnits ?? economyCtx.defaultReadyCashCapBaseUnits`.
     - Check **GP Limit**: resolve item base market value (`itemBaseValueUnits`) AND/OR effective sell price against `economyCtx.category.gpLimitInBaseUnits`. If `sellPrice > economyCtx.category.gpLimitInBaseUnits` (or base value > GP limit—wait: DMG p. 137 "Gold Piece Limit: maximum price of an item the community typically buys or sells", checking `itemBaseValueUnits > gpLimitInBaseUnits || sellPrice > gpLimitInBaseUnits` — wait: what if an item is normally 80 gp = 8000 cp, and at 25% sellback it's 20 gp in a Thorp whose GP limit is 40 gp? Checking `itemBaseValueUnits > gpLimitInBaseUnits` rejects selling an 80 gp longsword+armor piece in a 40 gp Thorp, whereas a 15 gp item passes! Checking `itemBaseValueUnits > gpLimitInBaseUnits || sellPrice > gpLimitInBaseUnits` enforces exact DMG item-tier caps cleanly AND provides clear message: `"This ${category.label} market cannot broker items valued above ${formatCurrency(gpLimit, cfg)}."`).
     - Check **Shop Ready Cash**: if `sellPrice > remainingCash`, reject with: `"${shopName} only has ${formatCurrency(remainingCash, cfg)} in ready cash remaining (needs ${formatCurrency(sellPrice, cfg)})."`
     - On successful sale: deduct `sellPrice` from `readyCashRemainingBaseUnits` (initializing `readyCashCapBaseUnits` if not yet stamped on `ShopComponent`).
- **`executeBuyItem` (`src/systems/shop.system.ts`)**:
  - When a buyer purchases an item in a settlement with `economyCtx`, add `price` back to `shop.readyCashRemainingBaseUnits` (clamped to `Math.max(remainingCash, cap)` up to `cap * 1.25` or simply `Math.min(cap * 2, remainingCash + price)` so merchants gain liquidity from sales!).
- **`restockShop` & Caravan Materialization (`site_materializer.ts`)**:
  - Filter eligible items via `filterItemsBySettlementGpLimit` (`resolveItemBaseValueInBaseUnits(item, cfg) <= gpLimitInBaseUnits` when `economyCtx` is active).
  - On `restockShop`, replenish `shop.readyCashRemainingBaseUnits` back to `cap`.
  - When `caravan_arrived` materializes in a site's bound area, replenish nearby local shops' `readyCashRemainingBaseUnits` (+50% of cap, clamped to cap) in addition to spawning the caravan merchant (whose own `ShopComponent` also gets `readyCashCapBaseUnits` initialized!).

#### D. Ring-2 Cohort & Wild Ecology Tick (`src/systems/macro/macro_world.system.ts`)
Inside `advanceMacroWorldTicks` for each `tick` and `site`:
1. **Cohort Births & Aging:**
   - Look up `stageTableSummary` per cohort's `speciesId` (default fallback if species table missing: `isJuvenile: false`, `canReproduce: true`, `durationDays: 3650`).
   - Compute `reproducingCount` (sum of `cohort.count` where `stage.canReproduce`), scale effective birth rate by `site.foodStock / 100` and seasonal multiplier (`winter` slightly lower). Add newborn counts into `(speciesId, firstStageId, firstDefaultOccupationId)` cohort using fractional remainder rounding via `rngFn()`.
   - Advance aging across sequential stages: for each non-terminal stage, compute `aged = probabilisticRound(cohort.count * tickDays / durationDays, rngFn)` and move to `nextStageId` preserving occupation (or promoting juvenile `'dependent'` / first occupation to adult profile occupations weighted by `profile.occupationWeights`!).
   - Terminal stage natural deaths when `mortalityEnabled`: remove `probabilisticRound(count * terminalAttritionRate, rngFn)`.
2. **Raid Casualties (`sites[target.id]`):**
   - Instead of only shrinking scalar `site.population`, apply `(1 - SITE_RAID_POP_RATIO)` casualties proportionally across non-empty cohorts (preserving `promotedIndices` and keeping at least `SITE_RAID_MIN_POP` total if site remains non-ruined), then recompute `site.population` & `site.adultPopulation` directly from `cohorts`!
3. **Wild Ecology Tick (`wildPopulations`):**
   - Group current `WildPopulationBucket`s by `regionId` (`"rx_ry"` on `4x4` or `8x8` macro grid sectors).
   - For each prey bucket: compute nearby settlement hunting pressure from intact sites in sector, logistic growth `r * N * (1 - N / K)`, subtract predator consumption weighted by local predator counts, apply `minRecoveryFloor` if `count === 0 && K > 0` (soft trickle `1` with small probability so ecosystems recover slowly), clamp `[0, carryingCapacity]`.
   - For each predator bucket: growth/attrition driven by `sum(prey.count) / sum(prey.carryingCapacity)`, clamped `[0, carryingCapacity]`.

---

## 4. Cascading Effects & Architectural Parity Verification

- **Downward Dependencies (`lint:arch`):** `src/utils/dice.ts` (zero upward deps) ← `age_stage.system.ts`, `worldgen_continent.ts`, `macro_world.system.ts`, `settlement_registry.ts`. Zero imports of `rulesets/registry.ts` inside `macro_world.system.ts` or `worldgen_continent.ts` so `world_sim.worker.ts` & `legends_worldgen.worker.ts` remain isolated!
- **All Registry & Editor Touchpoints Checked:**
  - `src/types/campaign.types.ts` (`CampaignDataSchema`: `settlementCategories`, `demographicProfiles`)
  - `src/constants/campaign.constants.ts` (`AUTHORING_LEVELS`)
  - `src/rendering/editor/editor_config.ts` (`CAMPAIGN_CATEGORY_META`)
  - `src/editor/blank_slate_campaign.ts` (`settlementCategories: {}`, `demographicProfiles: {}`)
  - `src/editor/reference_index.ts` (`settlementCategoryId` → `'settlementCategory'`, `demographicProfileId` → `'demographicProfile'`, `occupationWeights` → `'occupation'`, `speciesId` / `culturalTabooTags` tag indexing)
  - `src/editor/campaign_validator.ts` (validate positive `maxAdultPopulation >= minAdultPopulation`, valid Table 5–3 dice notation, valid `occupationWeights` keys against `campaign.occupations`, valid `AreaDefinition.settlementCategoryId` & `demographicProfileId`)
  - `scripts/run-validator.ts` (`noDefaultFallbackKeys` includes `'settlementCategories'`, `'demographicProfiles'`; Ruleset disk parity checks pass)
  - `src/core/loader.ts` (fetch optional `settlement_categories.json` & `demographic_profiles.json`, merge ruleset/campaign cleanly)
- **Save Schema Parity:** All new fields on `MacroSiteRecord`, `MacroWorldState`, and `ShopComponent` are optional with lazy defaults; existing `CURRENT_SAVE_SCHEMA_VERSION = 5` saves remain 100% readable with zero migration failure.
- **Docs & SSOT Sync (Phase 4):** Run `bun scripts/map-codebase.ts` and update `docs/ssot/ssot_*.json`, `docs/MILESTONES.md`, `docs/ARCHITECTURE.md` after implementation.

---

## 5. Authentic Live-Pipeline Test Strategy (`tests/world/settlement_demographics_cohorts.test.ts`)

All tests will use **real campaign loading (`loadCampaignFromDisk`)**, **real entity spawning (`spawnEntity`)**, **real `executeBuyItem` / `executeSellItem` / `restockShop`**, **real `generateContinentalMacroWorld` / `simulateWorldLegendsAsync` / `advanceMacroWorldTicks` / `syncMacroWorldAtTurnBoundary`**, and **real `validateCampaign`**:
1. **DMG Table 5–2 & Table 5–3 Validation & Cartridge Resolution:** Verify `dnd35e` loads all 8 Table 5–2 categories (`40 gp` = `4000 cp` thorps through `100,000 gp` = `10000000 cp` metropolises) and 6 cultural demographic profiles via `RulesetContract`, and verify deterministic Table 5–3 class rolling + 5% wilderness bonus rule + 1–20 level cap.
2. **GP Limit, Per-Shop Ready Cash & Bounded `[0.80, 1.25]` Scarcity Pricing:**
   - Spawn real shops in a `thorp` (`40 gp` limit) and a `small_town` (`800 gp` limit); test selling cheap vs expensive real items (`longsword`, expensive magic/masterwork item), verifying exact GP-limit rejection messages, exact per-shop `readyCashRemainingBaseUnits` depletion & second-sale cash rejection, player purchase crediting ready cash back, `restockShop` honoring `gpLimitInBaseUnits` and replenishing ready cash, caravan arrival cash/cargo caps, and unbound dungeon merchant backward compatibility.
   - Vary `MacroSiteRecord.foodStock` & `prosperity` (`0`..`100`) and verify `getTradePriceBreakdown` scarcity multiplier stays strictly within `[0.80, 1.25]` and reflects famine food markups.
3. **Cultural Cohort Seeding & Population Parity:** Seed a `dwarven_hold` stronghold vs `human_frontier` town via `generateContinentalMacroWorld` / `simulateWorldLegendsAsync`; verify dwarf vs human species weights, Table 5–3 class locals, juvenile/adult split matching `nonAdultMultiplier`, and exact `sum(cohorts.count) === site.population`.
4. **Ring-2 Cohort Aging, Births, Raid Casualties & Clamped Predator-Prey Ecology:** Run `advanceMacroWorldTicks` across 150+ ticks (`~2+ seasons / multi-year`), verifying stage aging progression, food-modulated births, raid cohort reductions synced with `site.population`, non-negative integer counts, predator/prey oscillation without NaN/runaway/negative collapse, and `syncMacroWorldAtTurnBoundary` round-trip purity (`JSON.stringify`).

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Per-Shop Ready Cash Scaling on Existing Campaigns Without Overwhelming Small Towns:** Using DMG's `(gpLimitInBaseUnits * adultPopulation) / readyCashFormulaDivisor` gives realistic town liquid reserves (e.g., Village with 600 adults & 200 gp = 20,000 cp → `600,000 cp` = `6,000 gp`). When `ShopComponent` spawns in a `MacroSite` or static `settlementCategoryId` area, initializing `readyCashCapBaseUnits` and `readyCashRemainingBaseUnits` deterministically (using `adultPopulation ?? Math.floor((cat.minAdultPopulation + cat.maxAdultPopulation) / 2)`) means `default` (`gold = 1`) and `dnd35e` (`cp = 1`) automatically scale identically without any currency hardcoding.
2. **Preventing Integer Truncation Freeze on Cohort Aging:** A Thorp with 15 youths and a 15-year juvenile span ages only `15 * (100 turns / 1440 turns_per_day) / 5475 days ≈ 0.00019` people per tick. Using `Math.floor()` directly would freeze Thorp aging forever! Instead, `probabilisticRound(expectedFloat, rngFn)` (standard integer part + 1 if `rngFn() < fractionalPart`) preserves unbiased stochastic expectation and determinism under `createMacroRng` while remaining pure integer JSON.
3. **Zero Cohort Drift From Existing Legends Worldgen Population Changes:** During `simulateWorldLegendsAsync`, conflicts or growth can change `site.population`. Rescaling/re-syncing `site.cohorts` cleanly after Legends history finishes (before Turn 1 starts) guarantees Turn 1 begins with `sum(cohorts.count) === site.population` and `highestLevelLocals` freshly rolled for the final surviving settlement category!
4. **Preventing Infinite Arbitrage Between `[0.80, 1.25]` Scarcity & Sell-Back Ratio:** Notice `trade.ts` already computes `finalBuyMultiplier` first and derives `maxSellAllowed = Math.min(MAX_SELL_TO_SHOP_MULTIPLIER, finalBuyMultiplier * MAX_SELL_TO_BUY_RATIO)`. Because settlement scarcity modifies `multiplier` *before* `finalBuyMultiplier` is computed, the existing `MAX_SELL_TO_BUY_RATIO (0.85)` invariant stays 100% unbreakable across all scarcity states!

---

### Phase 2 Plan Checklist Status
- [x] **Re-Evaluate Generalizations Against Concrete Design** (Section 1)
- [x] **SPOC & Reuse Table** (Section 2)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 3)
- [x] **Cascading Effects & Dependency Check** (Section 4)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 6)
- [ ] **User Approval Gate** — Awaiting explicit User approval before Phase 3 implementation.
