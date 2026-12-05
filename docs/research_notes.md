# Phase 1 Research Notes — Milestone 214: Declarative Settlement Categories (DMG Table 5–2), Cultural Demographic Profiles & Ring-2 Cohort Ledger

*Status: Phase 1 Research Pass (Awaiting User Confirmation before Phase 2 Implementation Plan)*
*Reference Milestone: `docs/MILESTONES.md` — Phase 59, Milestone 214*
*Design Lineage: `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (`§M.1`, `§N.1–N.3`, `§R.3 #6`, `§S.1 #10`, `§S.2 #4`)*

---

## 1. Executive Problem Framing

Right now, the engine has two separate macro/economic halves that do not yet speak a shared data-driven settlement language:

1. **Macro World (`src/systems/macro/`, `src/map/worldgen_continent.ts`)** models `MacroSiteRecord` with a flat integer `population`, `prosperity`, `foodStock`, and coarse `kind` (`'settlement' | 'stronghold' | 'ruin' | 'dungeon' | 'shrine'`). Sites have no declarative size category (Thorp through Metropolis), no cultural/species demographic composition, no DMG Table 5–3 highest-level local roster, no compact Ring-2 demographic cohort buckets (`UrbanPopulationCohort[]`), and no regional wildlife ecology (`WildPopulationBucket[]`).
2. **Trade & Shops (`src/utils/trade.ts`, `src/systems/shop.system.ts`, `src/systems/map/site_materializer.ts`, `src/rendering/ui/modals/TradeModal.tsx`)** currently give merchants **infinite liquid gold** when buying from the player (`executeSellItem`), generate shop restock and caravan stock solely from `buyTags` without checking item price against any settlement GP limit, and compute trade prices without reacting to the settlement's live `prosperity` or `foodStock` scarcity.

Milestone 214 bridges these two halves cleanly across all three architectural tiers:
- **Declarative `settlement_categories.json` & `demographic_profiles.json`** following the hybrid Ruleset + Campaign override pattern established by M212 (`stage_tables.json`, `species_compatibility.json`).
- **Unified Settlement Economy Wiring** connecting settlement GP limits, DMG ready cash caps, and linear prosperity/foodStock pricing curves into `trade.ts`, `shop.system.ts`, `site_materializer.ts`, and `TradeModal.tsx`.
- **Compact Ring-2 Demographic Cohort & Wild Ecology Tick Engine** running deterministically in $O(\text{sites} \times \text{cohorts} + \text{regions} \times \text{buckets})$ inside `advanceMacroWorldTicks` (including `world_sim.worker.ts` offload) and seeded during `generateMacroWorld` / `runLegendsSimulation`.
- **Validator & Test Parity** across `campaign_validator.ts`, `scripts/run-validator.ts`, editor reference indexing, and live-pipeline tests.

### D&D 3.5e DMG Table 5–2 & Table 5–3 Ground Truth (DMG pp. 137–139)

Verified against D&D 3.5e SRD / DMG 3.5e and local class registry (`public/data/rulesets/dnd35e/classes/` already contains all 16 Table 5–3 classes: `adept`, `aristocrat`, `barbarian`, `bard`, `cleric`, `commoner`, `druid`, `expert`, `fighter`, `monk`, `paladin`, `ranger`, `rogue`, `sorcerer`, `warrior`, `wizard`):

| Category ID | Adult Pop Range | GP Limit (gp) | GP Limit (3.5e `cp` Base Units) | Community Mod | Table 5–3 Rolls | Garrison Ratio |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `thorp` | 20 – 80 | 40 gp | `4,000` | `-3` (+10 on 5% wilderness exception for druid/ranger) | 1 | `0.01` (guards) / `0.05` (militia) |
| `hamlet` | 81 – 400 | 100 gp | `10,000` | `-2` (+10 on 5% wilderness exception for druid/ranger) | 1 | `0.01` / `0.05` |
| `village` | 401 – 900 | 200 gp | `20,000` | `-1` | 1 | `0.01` / `0.05` |
| `small_town` | 901 – 2,000 | 800 gp | `80,000` | `+0` | 1 | `0.01` / `0.05` |
| `large_town` | 2,001 – 5,000 | 3,000 gp | `300,000` | `+3` | 1 | `0.01` / `0.05` |
| `small_city` | 5,001 – 12,000 | 15,000 gp | `1,500,000` | `+6` | 2 (keep highest) | `0.01` / `0.05` |
| `large_city` | 12,001 – 25,000 | 40,000 gp | `4,000,000` | `+9` | 3 (keep highest) | `0.01` / `0.05` |
| `metropolis` | 25,001 – 100,000 | 100,000 gp | `10,000,000` | `+12` | 4 (keep highest) | `0.01` / `0.05` |

- **DMG Ready Cash Formula:** `(GP Limit / 2) * (Adult Population / 10)` = `(gpLimitInBaseUnits * adultPopulation) / 20` (stored as an integer in base currency units).
- **DMG Non-Adult Population:** DMG p. 137 states Table 5–2 populations count adults only; children/dependents add +10% to +40% (1.1x–1.4x total multiplier; `§S.2 #4` suggests `nonAdultMultiplier` configurable per category/profile, e.g., `1.3` default or `1.5` for larger young populations).
- **DMG Table 5–3 Highest-Level Locals Base Dice (clamped to `[1, 20]` when rolled, skipped if `<= 0`):**
  - `adept: 1d6`, `aristocrat: 1d4`, `barbarian: 1d4` (or `1d8` in barbarian cultures), `bard: 1d6`, `cleric: 1d6`, `commoner: 4d4`, `druid: 1d6`, `expert: 3d4`, `fighter: 1d8`, `monk: 1d4` (or `1d8` where monastic), `paladin: 1d3`, `ranger: 1d3`, `rogue: 1d8`, `sorcerer: 1d4`, `warrior: 2d4`, `wizard: 1d4`.

---

## 2. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| DMG Table 5–2 settlement tiers (`thorp`..`metropolis`) | Tier 1 `SettlementCategoryDefinition` registry (hybrid `CampaignData.settlementCategories` + `RulesetContract.resolveSettlementCategory?`) | Sci-fi colonies (`outpost` -> `megacity`), Classic roguelike towns, and D&D 3.5e settlements all need population bounds, max trade item value, liquid cash formula, and garrison ratios. Follows M212 `stageTables` IoC pattern exactly. | Do **not** hardcode D&D 3.5e tier names (`thorp`, `metropolis`) or 3.5e-only alignment/power-center politics inside Tier 1 TS. Keep those in Tier 3 JSON or future M215+ social/political extensions. | **Generalize to Tier 1 + Tier 3 JSON** |
| Cultural/racial settlement composition + Table 5–3 class ceilings | Tier 1 `DemographicProfileDefinition` registry (hybrid `CampaignData.demographicProfiles` + `RulesetContract.resolveDemographicProfile?`) | Reused immediately by M214 cohort seeding, M215 Ring-2->Ring-1 Promote/Demote (materializing town NPCs with authentic species/stage/occupation/class levels), and M217/M219 cultural social norms (`defaultExclusivityClauses` reusing `ExclusivityClauseSchema` + `culturalTabooTags`). | Do **not** couple `DemographicProfileDefinition` directly to `DnD35ClassId` enums in Tier 1; keep `highestLevelNpcTable` keyed by opaque `classOrTrackId: string` + declarative dice expression (`1d8`, `4d4`) and optional bonus-roll rules (e.g., wilderness 5% `+10` chance). | **Generalize to Tier 1 + Tier 3 JSON** |
| Trade GP limit, ready cash cap, and prosperity/food scarcity pricing | Unified Tier 1 SPOC `resolveSettlementEconomyContext(state, areaId?, shopEntity?)` in `src/systems/economy/settlement_trade_context.ts` (or `src/utils/trade.ts` + `src/systems/shop.system.ts`) | Eliminates fragmentation across 4 consumers (`getTradePriceBreakdown`, `executeSellItem`, `restockShop`, `site_materializer.ts` caravans) and gives `TradeModal.tsx` a single live-projected economy summary without touching `macroWorld` internals in UI. | Do **not** build a full Ring-2 multi-commodity supply/demand market simulator (`§N.3 #2` explicitly rejects full DF/Victoria price webs in favor of linear scarcity curves bounded to `[0.65, 1.50]`). Do **not** constrain unbound/dungeon shops that have no site or category binding. | **Generalize SPOC; keep pricing linear** |
| Ring-2 `UrbanPopulationCohort[]` & `WildPopulationBucket[]` | Tier 1 `MacroSiteRecord.cohorts`, `MacroSiteRecord.highestLevelLocals`, `MacroWorldState.wildPopulations` + pure tick engine in `macro_world.system.ts` | Directly serves M215 Promote/Demote (`promotedIndices: number[]`), M218 regional famine/disease/wildlife depletion, and M220 Legends history inspection—all staying pure JSON and $O(\text{sites} \times \text{cohorts})$ inside `world_sim.worker.ts`. | Do **not** implement M215 Promote/Demote entity instantiation or individual NPC name/memory tracking in Ring 2; Ring 2 stores integer cohort counts + reserved `promotedIndices: number[]` only. Do **not** import `RulesetContract` into `world_sim.worker.ts`. | **Generalize to Tier 1 Ring-2 primitive; defer M215 Promote/Demote** |
| Regional wildlife ecology (`WildPopulationBucket`) | Declarative `wildEcologyRules` (biome/species predator-prey profiles) packed into `MacroSimCampaignContext` | Lets modders define any biome predator/prey web (e.g. `deer`/`wolf`, `giant_rat`/`dire_bat`, `rothe`/`hook_horror`) in JSON instead of hardcoding `deer` and `wolf` in `macro_world.system.ts`. | Do **not** model spatial migration grids, tile-level grazing, or continuous floating-point chaos; use clamped discrete predator-prey steps per region bucket with hard `[0, carryingCapacity]` bounds and optional minimum recovery floor / immigration trickle. | **Generalize declaratively; keep math clamped & integer** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

Grep & file inspection across all touched systems revealed the following canonical SPOC owners and current gaps:

| Operation / Concern | Current Owner(s) | Fragmentation / Gap Found | M214 Consolidation Target |
| :--- | :--- | :--- | :--- |
| **Trade price calculation & breakdown** | `src/utils/trade.ts` (`getTradePriceBreakdown`, `calculateBuyPrice`, `calculateSellPrice`) | Clean SPOC for base value, charisma/appraise/negotiation, faction standing, and reputation modifiers—but has **no** settlement scarcity (`prosperity` / `foodStock`) multiplier and no settlement GP limit / ready cash metadata. | Extend `getTradePriceBreakdown` (accepting optional `SettlementEconomyContext` or resolving via a single pure helper) so both `shop.system.ts` and `TradeModal.tsx` see identical numbers. |
| **Buying, selling, and shop restocking** | `src/systems/shop.system.ts` (`executeBuyItem`, `executeSellItem`, `restockShop`) | `executeSellItem` pays infinite gold; `restockShop` filters only by `buyTags` and `!item.currencyGrant`, ignoring `gpLimitInBaseUnits`. Also does not deduct/credit community `readyCashRemainingBaseUnits`. | Route `executeSellItem`, `executeBuyItem`, and `restockShop` through the canonical settlement economy SPOC (checking GP limit, checking & mutating community/shop ready cash, and capping restocked items by `gpLimitInBaseUnits`). |
| **Caravan merchant spawning** | `src/systems/map/site_materializer.ts` (`spawnCaravanEntities` lines 201 & 329) | Inline item-filtering loop (`Object.values(campaign.items).filter(...)`) duplicates `restockShop` tag filtering and ignores `gpLimitInBaseUnits`—plus caravan arrival does not inject liquid cash into the settlement's `readyCashRemainingBaseUnits`. | Route caravan stock selection through a shared `filterShopEligibleItems` / `resolveSettlementEconomyContext` SPOC and top up settlement ready cash on caravan arrival. |
| **Area -> MacroSite lookup** | `src/systems/map/site_materializer.ts:659` (`areaDef?.macroSiteId ?? rules.macroWorld?.areaSiteBindings?.[areaId]`) and `src/systems/macro/legends_simulator.ts:132` | Duplicated inline lookup pattern. | Extract a tiny canonical helper `resolveMacroSiteForArea(state, areaId)` used by `site_materializer.ts`, `shop.system.ts`, `trade.ts`, and `TradeModal.tsx`. |
| **Currency denomination / base-unit conversion** | `src/systems/currency.system.ts` (`resolveCurrencyConfig`, `toBaseUnits`, `formatBaseUnits`) | Already a clean SPOC! Handles Classic (`gold = 1`) vs D&D 3.5e (`cp = 1`, `gp = 100`). | Reuse `formatBaseUnits` in `TradeModal.tsx` and `shop.system.ts` error/limit messages—zero hardcoded `"gp"` strings in Tier 1! |
| **Hybrid Ruleset + Campaign Registry Resolution** | M212 pattern (`src/systems/lifecycle/age_stage.system.ts:199`, `src/rulesets/dnd35e/lifecycle_resolver.ts`, `src/core/loader.ts`) | Proven precedence: `campaign.<registry>[id]` -> `ruleset.resolve<Thing>?(state, id)`. | Reuse identical hybrid pattern for `settlementCategories` and `demographicProfiles` (plus `resolveAllSettlementCategories` / `resolveAllDemographicProfiles` for worldgen/validator/editor). |
| **Macro World Seeding & Ticks** | `src/map/worldgen_continent.ts`, `src/systems/macro/legends_simulator.ts`, `src/systems/macro/macro_world.system.ts`, `src/systems/macro/macro_world_sync.ts` | `buildMacroSimContext(campaign)` currently builds only `{ factionTemplates, maxWorldEntities, ... }`; `advanceMacroWorldTicks` mutates scalar `site.population` during raids/growth without touching cohorts or wild buckets. | Extend `MacroSimCampaignContext` with compact pure-JSON `settlementCategories`, `demographicProfiles`, `stageTransitions`, and `wildEcologyProfiles`. Keep `site.population` derived/synced with cohort totals whenever `site.cohorts` is active. |
| **Campaign & Ruleset Validation** | `src/editor/campaign_validator.ts`, `scripts/run-validator.ts`, `src/editor/reference_index.ts` | Validates `stageTables` & `speciesCompatibility` via `noDefaultFallbackKeys` and `validateRulesetDiskParity`, but has no checks yet for `settlementCategories` or `demographicProfiles`. | Add `settlementCategories` & `demographicProfiles` cross-reference checks (valid species/stage/occupation/class/taboo/category IDs, positive ranges, valid dice strings) + `ReferenceTargetKind` entries in `reference_index.ts`. |

---

## 4. Three-Tier Placement & Declarative Purity Check

| Tier | Files / Artifacts | Responsibilities |
| :--- | :--- | :--- |
| **Tier 1 — Core Console** | `src/types/macro_world.types.ts`, `src/types/campaign.types.ts`, `src/types/campaign/world.ts`, `src/types/campaign/meta.ts`, `src/types/ruleset.types.ts`, `src/constants/macro_world.constants.ts`, `src/systems/macro/macro_world.system.ts`, `src/systems/macro/macro_world_sync.ts`, `src/systems/macro/legends_simulator.ts`, `src/map/worldgen_continent.ts`, `src/utils/trade.ts`, `src/systems/shop.system.ts`, `src/systems/map/site_materializer.ts`, `src/rendering/ui/modals/TradeModal.tsx`, `src/core/loader.ts`, `src/editor/campaign_validator.ts`, `src/editor/reference_index.ts` | Ruleset-agnostic Zod schemas (`SettlementCategoryDefinitionSchema`, `DemographicProfileDefinitionSchema`, `UrbanPopulationCohortSchema`, `WildPopulationBucketSchema`, `WildEcologyProfileSchema`), deterministic Table 5–3 dice-expression roller, `resolveSettlementEconomyContext` SPOC, scarcity price curve, Ring-2 cohort aging/births/raid-casualty & clamped ecology tick engine, editor/validator wiring. **Zero D&D class/race/tier IDs in `.ts`.** |
| **Tier 2 — Ruleset Cartridge (`dnd35e`)** | `src/rulesets/dnd35e/types/dnd35e_system.types.ts`, `src/rulesets/dnd35e/system_content_files.ts`, `src/rulesets/dnd35e/lifecycle_resolver.ts` (or `settlement_resolver.ts`), `src/rulesets/dnd35e/index.ts` | Loads `settlement_categories.json` and `demographic_profiles.json` into `DnD35SystemContent` and exposes `resolveSettlementCategory`, `resolveAllSettlementCategories`, `resolveDemographicProfile`, `resolveAllDemographicProfiles` on `RulesetContract`. |
| **Tier 3 — System Content (JSON)** | `public/data/rulesets/dnd35e/settlement_categories.json`, `public/data/rulesets/dnd35e/demographic_profiles.json`, `public/data/campaigns/default/settlement_categories.json`, `public/data/campaigns/default/demographic_profiles.json`, `public/data/campaigns/default/rules.json`, `public/data/campaigns/default/areas.json`, `public/data/campaigns/dnd35e-crypt/areas.json` (or `rules.json`) | Pure data definitions: DMG Table 5–2 tiers (`thorp`..`metropolis`), DMG Table 5–3 class dice tables & cultural profiles (`human_frontier`, `dwarven_hold`, `elven_enclave`, `halfling_shire`, `orcish_war_camp`, etc.), Classic `default` showcase categories/profiles + wild ecology rules (`deer`/`wolf`, etc.). |

### "New Content Mod" Litmus Test
> *"If a campaign author adds a brand-new JSON settlement category (e.g., `drow_underdark_city` with `gpLimitInBaseUnits: 5000000`, `readyCashFormulaDivisor: 15`) and a brand-new demographic profile (e.g., `drow_matriarchy` with `speciesWeights: { drow: 0.75, duergar: 0.15, quaggoth: 0.10 }`, `highestLevelNpcTable: { cleric: "1d8", wizard: "1d6", fighter: "1d6" }`, `defaultExclusivityClauses`, `culturalTabooTags: ["taboo:surface_sun"]`) tomorrow, would they have to edit a `.ts` file?"*

**Answer: NO.** Every piece of behavior—population bounds, GP limit, ready cash formula, community modifier, roll count, wilderness bonus-roll chance (modeled as a generic optional `bonusRollRules?: { chancePercent, bonusModifier, eligibleClassIds }[]`), species/stage/occupation weights, stage progression durations (read from `stage_tables.json` via `isJuvenile` / `canReproduce` / `minAgeYears`), and biome predator-prey links—is purely declarative JSON!

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned Change | Upstream (Callers, Importers, Fixtures, Tests) | Downstream (Renderers, Validators, Serializers, Workers, Saves) | Lateral (Sibling Campaigns, Editor, Docs, Parallel Systems) |
| :--- | :--- | :--- | :--- |
| **1. Add `settlementCategories` & `demographicProfiles` to `CampaignDataSchema` & `DnD35SystemContent`** | `loader.ts` (fetch + fallback + installedCampaign merge), `blank_slate_campaign.ts`, `RulesetContract` hooks, test campaign builders. | `campaign_validator.ts`, `scripts/run-validator.ts` (`noDefaultFallbackKeys` + `validateRulesetDiskParity`), Zod parse at load time. | `src/constants/campaign.constants.ts` (classification), `src/rendering/editor/editor_config.ts`, `src/editor/reference_index.ts` (`ReferenceTargetKind`), `public/data/campaigns/default/` showcase JSONs, `public/data/rulesets/dnd35e/` JSONs. |
| **2. Extend `MacroSiteRecord` & `MacroWorldState` (`settlementCategoryId`, `demographicProfileId`, `cohorts`, `highestLevelLocals`, `readyCashRemainingBaseUnits`, `readyCashCapBaseUnits`, `wildPopulations`)** | `worldgen_continent.ts` (initial site categorization, cohort seeding, regional wild buckets), `legends_simulator.ts` (history simulation & area bindings), `macro_world_sync.ts` (passing resolved maps into `buildMacroSimContext`). | `world_sim.worker.ts` & `worker_bridge.ts` (structured clone of `MacroSimCampaignContext` & `MacroTickDeltaBatch`), `save.ts` (v5 backward compatibility—all new fields optional), `LegendsModal.tsx` (optional cohort/category/ready-cash inspection). | `site_materializer.ts` (site -> area economy/caravan sync), `settlement.system.ts` (homestead population/rank stays compatible; `MacroSiteRecord.population` synced to cohort total). |
| **3. Extend `AreaDefinitionSchema` with optional `settlementCategoryId` / `demographicProfileId`** | `areas.json` in `default` and `dnd35e-crypt` (optional showcase bindings), campaign editor forms. | `resolveSettlementEconomyContext` can enforce settlement GP limits & ready cash in static town areas even when `rules.macroWorld.enabled === false`. | `reference_index.ts` (reverse lookup for `settlementCategoryId` / `demographicProfileId`), `campaign_validator.ts` (dangling ID checks). |
| **4. Wire `gpLimit`, `readyCash`, and scarcity curve into `trade.ts`, `shop.system.ts`, `site_materializer.ts`, `TradeModal.tsx`** | `executeSellItem`, `executeBuyItem`, `restockShop`, `spawnCaravanEntities`, `getTradePriceBreakdown`. | `TradeModal.tsx` (display settlement tier, GP limit, remaining ready cash, scarcity price modifier breakdown; disable/explain sells exceeding GP limit or ready cash). | Existing economy tests (`tests/economy/currency_trade_campaign.test.ts`, `tests/economy/shop_restock.test.ts` etc.)—must remain 100% green for unbound/dungeon shops! |
| **5. Add Ring-2 demographic & wild ecology tick to `advanceMacroWorldTicks`** | `advanceMacroWorldTicks` callers (`macro_world_sync.ts`, `legends_simulator.ts`, `worker_bridge.ts`, `world_sim.worker.ts`, existing macro world tests). | `MacroTickDeltaBatch` applies updated `sites` (including `cohorts`, `population`, `readyCashRemainingBaseUnits`) and `wildPopulations`. Must stay strictly deterministic under `createMacroRng` and within 5 MB save budget. | `docs/ARCHITECTURE.md`, `docs/MILESTONES.md`, `docs/ssot/ssot_*.json` -> `docs/SSOT_CONSOLE.md` & `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts`. |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

### Q1. Base Currency Unit Alignment (`cp` vs `gold`) & Exact `readyCashFormulaDivisor` Semantics
- **Finding:** `DEFAULT_CONSOLE_CURRENCY_CONFIG` uses `baseUnitId: 'gold'` (`multiplier: 1`), whereas `DND35E_DEFAULT_CURRENCY_CONFIG` (`src/rulesets/dnd35e/currency.ts`) uses `baseUnitId: 'cp'` (`gp.baseMultiplier = 100`).
  - Therefore in `public/data/rulesets/dnd35e/settlement_categories.json`, a Thorp's 40 gp limit is `gpLimitInBaseUnits: 4000` (cp) and a Metropolis's 100,000 gp limit is `10000000` (cp).
  - In Classic `public/data/campaigns/default/settlement_categories.json`, `gpLimitInBaseUnits` is in `gold` (`40`..`100000`) because `default` uses `baseUnitId: 'gold'` (`1:1`).
- **Ready Cash Formula Ambiguity Resolved:** DMG p. 137 states `readyCash = (gpLimit / 2) * (adultPopulation / 10) = (gpLimit * adultPopulation) / 20`. To eliminate magic divisor `2` in TypeScript (`Rule #13`), the cleanest formula is:
  $$\text{readyCashCapBaseUnits} = \left\lfloor \frac{\text{gpLimitInBaseUnits} \times \text{adultPopulation}}{\text{readyCashFormulaDivisor}} \right\rfloor$$
  where DMG 3.5e sets `readyCashFormulaDivisor: 20` (yielding exact DMG parity: e.g., Village with 600 adults and 200 gp = 20,000 cp -> `20,000 * 600 / 20 = 600,000 cp = 6,000 gp`).

### Q2. Ring-2 Worker Isolation (`world_sim.worker.ts`) & 5 MB `localStorage` Save Budget
- **Worker Bundle Isolation:** `src/worker/world_sim.worker.ts` imports `advanceMacroWorldTicks` from `src/systems/macro/macro_world.system.ts`. If `macro_world.system.ts` imported `src/rulesets/registry.ts`, Vite would bundle the entire D&D 3.5e ruleset into the worker thread. Instead:
  - Main-thread callers (`macro_world_sync.ts`, `legends_simulator.ts`) resolve ruleset + campaign registries via `getRuleset(campaign.rulesetId)` and pass pure-JSON compact maps into `buildMacroSimContext(campaign, options)`.
  - `world_sim.worker.ts` remains zero-dependency and purely data-driven.
- **Save Budget Verification:** Suppose a continent has 24 sites, each with 6–10 cohorts (`~90` bytes JSON each) and 16 `highestLevelLocals` (`~45` bytes each), plus 8 regions × 4 `wildPopulations` (`~80` bytes each):
  - `24 * (10 * 90 + 16 * 45) + 32 * 80` ≈ **41 KB** raw JSON (< 0.9% of the 5 MB `localStorage` budget).
  - All new fields on `MacroSiteRecord` and `MacroWorldState` are optional (`exactOptionalPropertyTypes: true`), so existing v5 saves load cleanly with zero breaking schema migration required.

### Q3. Aligning `UrbanPopulationCohort.stageId` with M212 `stage_tables.json` & Syncing `MacroSiteRecord.population`
- **Finding:** `public/data/campaigns/default/stage_tables.json` and `public/data/rulesets/dnd35e/stage_tables.json` define species-specific stage IDs (`juvenile`, `adult`, `middle`, `old`, `venerable` for humanoids; `pup`/`adult`/`elder` for wolves; `adult` only for `ageless`).
- **Design Resolution:** Do **not** hardcode `'juvenile' | 'adult' | 'elder'` in `macro_world.system.ts`. Instead, `buildMacroSimContext` compiles each species' `LifeStageTable` into a compact `MacroStageProgressionSummary` (`stages: { stageId, isJuvenile, canReproduce, durationDays }[]`, `mortalityEnabled`, `maxAgeDays`).
  - **Adult count** for DMG `readyCash` = sum of cohorts where `!stage.isJuvenile`.
  - **Births** scale from cohorts where `stage.canReproduce === true`, modified by `site.foodStock` / `site.prosperity`, entering the first juvenile stage (or first stage if none).
  - **Stage aging** advances a deterministic fractional flow (`count * tickDays / stage.durationDays`, using deterministic RNG remainder rounding so small villages still age smoothly without integer-truncation freeze!) into the next stage, and applies natural mortality on the terminal stage when `mortalityEnabled` is true.
  - **Raid casualties** remove casualties proportionally across non-empty cohorts (weighting adult/combatant occupations higher if desired), and **`MacroSiteRecord.population` is always recomputed as the exact sum of `cohort.count + cohort.promotedIndices.length`** whenever `cohorts` is present, preventing any drift with `LegendsModal.tsx` or existing tests.

### Q4. Community `readyCash` Pool Granularity, Replenishment & Unbound Shop Compatibility
- **Finding:** In DMG 3.5e, ready cash is a **community-level** liquid pool shared across local merchants (so the party cannot bypass a Village's 6,000 gp ready cash cap simply by walking next door to a second shopkeeper).
- **Pool Ownership & Replenishment:**
  - When an area resolves to a `MacroSiteRecord`, `site.readyCashRemainingBaseUnits` (initialized to `readyCashCapBaseUnits`) tracks the community's liquid gold.
  - On each Ring-2 macro tick, `readyCashRemainingBaseUnits` regenerates toward `readyCashCapBaseUnits` (e.g., +10%–25% of cap per macro tick scaled by `prosperity`), and active caravan arrivals (`caravan_arrived`) inject a replenishment bonus.
  - When a player buys from a merchant, the spent coins replenish `readyCashRemainingBaseUnits` (clamped to `readyCashCapBaseUnits` or allowing slight surplus).
  - When an area has **no `MacroSiteRecord`** and **no `AreaDefinition.settlementCategoryId`** (e.g., dungeon peddlers, legacy test fixtures), `resolveSettlementEconomyContext` returns `null` -> shops behave exactly as before (unconstrained), guaranteeing 100% backward compatibility with all existing trade tests!
  - If an area defines `AreaDefinition.settlementCategoryId` *without* an active `MacroWorldState` (`macroWorld.enabled === false`), we can still enforce `gpLimitInBaseUnits` and track ready cash on a lightweight fallback or per-area economy state (or optional `ShopComponent.readyCashRemainingBaseUnits`)—see Open Question #1 & #4 below.

### Q5. Clamped Lotka-Volterra Stability for Regional `WildPopulationBucket[]`
- **Finding:** Unclamped predator-prey difference equations oscillate wildly or crash to negative/NaN counts over 100–500 Legends simulation ticks.
- **Stability Guarantees:**
  - Every `WildPopulationBucket` stores `{ regionId, speciesId, count, carryingCapacity, trophicRole: 'prey' | 'predator' | 'scavenger', preySpeciesIds?, naturalGrowthRate?, predationRate? }`.
  - Per Ring-2 tick:
    1. **Prey logistic growth:** $\Delta N_{\text{prey}} = \text{round}\!\left(r \cdot N \cdot \left(1 - \frac{N}{K}\right) - \text{predationLoss}\right)$, clamped to $[0, K]$.
    2. **Predator response:** grows proportionally to available prey ratio $N_{\text{prey}} / K_{\text{prey}}$ minus baseline starvation attrition when prey is scarce, clamped to $[0, K_{\text{pred}}]$.
    3. **Immigration floor (anti-extinction lock):** optional small immigration recovery (`0` or `1` when adjacent regions or wilderness refuge have stock, or configurable `minRecoveryFloor`) prevents permanent world-wide wildlife death after 200 Legends years unless explicitly eradicated.
    4. **Settlement pressure:** nearby high-population sites lightly reduce carrying capacity / apply hunting pressure, creating organic frontier ecology around expanding towns.

---

## 7. Open Design Questions for User Confirmation Before Phase 2

Before drafting `./docs/implementation_plan.md`, please confirm your preferences on these four design choices:

1. **Community Ready Cash Pool & Unbound Areas:**
   - **Recommended:** Track `readyCashRemainingBaseUnits` on `MacroSiteRecord` (shared across all merchants in that settlement), regenerating on Ring-2 macro ticks + caravan arrivals + player purchases; for static town areas using `AreaDefinition.settlementCategoryId` when `macroWorld` is disabled, track a fallback pool on `ShopComponent` (initialized from the category's midpoint adult population). Unbound/dungeon shops remain unconstrained.
2. **Selling Items Above Settlement GP Limit or Remaining Ready Cash:**
   - **Recommended:** Strict DMG enforcement with clear UI explanation in `TradeModal.tsx`: reject selling any single item whose effective sell value exceeds `gpLimitInBaseUnits` (the town lacks any buyer for an item that expensive) OR exceeds `readyCashRemainingBaseUnits` (town is out of liquid gold until restock/caravan), while allowing the player to buy items or sell cheaper items normally. *(Alternative: allow partial-value fire-sale capped at remaining ready cash.)*
3. **Scarcity / Prosperity Pricing Curve (`§N.3 #2`):**
   - **Recommended:** Bounded linear multiplier clamped to `[0.65, 1.50]` driven by `site.prosperity` and `site.foodStock`:
     - Low `foodStock` raises prices on `food` / `consumable` tagged items (`up to +50%` during famine); surplus lowers them (`down to -25%`).
     - Low `prosperity` slightly depresses buyback prices (merchants pay less) and raises scarce luxury goods; high `prosperity` normalizes prices and boosts restock variety.
4. **UI Surface Scope for Milestone 214:**
   - **Recommended:** Update `TradeModal.tsx` to display the settlement's Category badge, GP Limit, remaining Ready Cash (formatted via `formatBaseUnits`), and scarcity price modifier line in the price breakdown tooltip, plus extend `LegendsModal.tsx` site detail rows to show Settlement Category, Demographic Profile, top cohort breakdown, and notable Highest-Level Locals (`Table 5–3`).

---

### Phase 1 Research Checklist Status
- [x] **Console Generalization & Anti-Silo Trade-Off Check** (Section 2)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (Section 3)
- [x] **Three-Tier & Declarative Purity Check + "New Content Mod" Litmus Test** (Section 4)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (Section 5)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (Section 6: Q1–Q5)
- [ ] **User Confirmation Gate** — Awaiting User confirmation of Research Notes and answers to Section 7 before starting Phase 2 (`./docs/implementation_plan.md`).
