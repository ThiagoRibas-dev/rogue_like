# Implementation Plan — Milestone 233: Corpse Venom Harvesting, Craft (poisonmaking) & Dragon #322 Magic Poison Qualities

*Phase 2 Solution-Space Plan built from `./docs/research_notes.md` and confirmed user clarifications, aligned with `docs/MILESTONES.md` (Milestone 233: Tasks 233.1 & 233.2).*  
*Note: The prior Pass 1 (M229–M232) implementation plan is preserved in git history (`312b0c97`).*

---

## 0. Confirmed User Choices & Explicit Defaults

All 4 primary product decisions were confirmed during Phase 1 clarification:

1. **Generic Tier 1 Harvesting Basis + D&D 3.5e Venom Extraction:** Evolve Tier 1 `corpse.system.ts` with ruleset-agnostic `CorpseHarvestYieldOverride` descriptors and a `RulesetContract.resolveCorpseHarvestProfiles?` hook. Harvesting a slain venomous corpse auto-extracts a raw venom gland item valued at `1/6` of the poison's market price; the `Craft (poisonmaking)` skill check runs during refinement.
2. **Skill, Workbench & Workshop Integration:** Add `craft_poisonmaking` skill JSON (`public/data/rulesets/dnd35e/skills/craft_poisonmaking.json`), expose **Poisonmaking** and **Magic Poison Infusion (`Brew Potion`)** tabs inside `DnD35eWorkbenchModal.tsx`, and wire Workshop crafting bills (`workshop.system.ts`).
3. **`Contagious` 1-Touch Contact Triggers:** Unarmed/natural hits (both directions), grapples (both directions), touch-range spells (`targetId !== casterId`), and `Heal` skill checks performed on another creature (`patientId !== healerId`, because D&D 3.5e First Aid / Treat Poison / Treat Disease require skin-to-skin contact; self-Heal never re-exposes the healer).
4. **Full `Brew Potion` Infusion Execution:** Support full crafting execution (feat check, `poisonCost × SL × CL` market pricing, gold/XP/downtime deduction, item mutation/creation) via `item_construction.ts` and `DnD35eWorkbenchModal.tsx`, not pricing metadata alone.

Two transparent RAW defaults (easy 1-constant adjustments if desired before approval):
- **`Craft (poisonmaking)` Weekly Progress Rate:** `check × DC` **gp/week** (Complete Adventurer p. 97 RAW & `docs/MILESTONES.md` line 3056, rather than generic Craft `sp/week`).
- **`Concentrated` + `Potent` Stacking:** D&D 3.5e Maximize + Empower RAW (`maxVal + Math.floor(normalRoll * 0.5)`), while `concentrated` alone yields `maxVal` and `potent` alone yields `Math.floor(normalRoll * 1.5)`.

---

## 1. Phase 2 Architectural Checklists

### 1.1 Re-Evaluate Console Generalizations Against Concrete Design

| Proposed Primitive | Tier & File(s) | Concrete Reuse Contract | Explicit Non-Goals / Boundaries | Verdict |
| --- | --- | --- | --- | --- |
| **`CorpseHarvestYieldOverride` + `RulesetContract.resolveCorpseHarvestProfiles?`** | Tier 1 `src/types/components/world_components.types.ts`, `src/types/ruleset.types.ts`, `src/systems/corpse.system.ts` | At corpse creation (`spawnCorpseForSlainEntity`), Console calls `ruleset.resolveCorpseHarvestProfiles?.(state, victimId)` while the slain actor is still in ECS, merges returned `yieldTag` values into `corpse.harvestableTags`, and stores pure-JSON overrides on `corpse.harvestYieldOverrides`. `spawnHarvestYieldItemForActor` applies `itemId`, `customName`, `customDescription`, `customBaseValue`, `customCurrencyUnit`, `extraTags`, and `harvestMetadata` to the spawned item. | **Non-Goals:** Zero `poisonId`, `craftDc`, or D&D `1/6` formulas in Tier 1; zero retained `EntityId` back-references to the slain actor (sleep/wake & save safe). | **KEEP IN TIER 1** |
| **Per-instance item valuation & metadata (`customBaseValue`, `customCurrencyUnit`, `customMetadata`, `coatingOverride`)** | Tier 1 `src/types/components/item_components.types.ts`, `src/systems/currency.system.ts`, `src/utils/trade.ts`, `src/systems/shop.system.ts` | `resolveItemBaseValueInBaseUnits(campaign, itemDef, itemComp?)` and `getEffectiveItemPriceInBaseUnits(state, campaign, itemId, context, itemComp?)` prefer `itemComp.customBaseValue` over `itemDef.baseValue` before applying standard currency conversion and merchant buyback/appraise multipliers. `coatingOverride` mirrors existing `CoatingComponent` fields cleanly. | **Non-Goals:** No nested objects/`Map`/`Set` in `customMetadata` (flat `Record<string, string \| number \| boolean>` only); never mutates `campaign.items` templates at runtime. | **KEEP IN TIER 1** |
| **Parameterized Workshop Bill Hook (`recipeContext` + `RulesetContract.onWorkshopRecipeCompleted?`)** | Tier 1 `src/types/components/world_components.types.ts`, `src/types/ruleset.types.ts`, `src/systems/labor/workshop.system.ts` | `WorkshopBill` accepts optional pure-JSON `recipeContext?: Readonly<Record<string, string \| number \| boolean>>`. When a bill completes in `advanceWorkshopBillWork`, if `ruleset.onWorkshopRecipeCompleted` is defined and handles the recipe, it transforms/stamps the crafted output item (or applies skill-check ruin/retry state) through the standard Workshop loop. | **Non-Goals:** `workshop.system.ts` remains completely ignorant of `Craft (poisonmaking)`, DCs, or Alchemy `-4` penalties; Classic and non-hooked recipes run unchanged. | **KEEP IN TIER 1** |
| **Quality & Contagion Slots on `StatusProgressionState`** | Tier 1 `src/types/components/actor_components.types.ts` | Adds optional pure-JSON fields `qualities?: ReadonlyArray<string>`, `grippingDegree?: number`, `contagiousChargesRemaining?: number`, and `suppressPeriodicDamage?: boolean` to `StatusProgressionState`. Console ticks & serializes them opaquely; Tier 2 reads/mutates them in progression, rest, cure, and contagion SPOCs. | **Non-Goals:** No Dragon #322 rules or quality validation in Tier 1. | **KEEP IN TIER 1** |

---

### 1.2 SPOC & Reuse Table (Step-1 Units Scheduled First)

| Operation / Concern | Canonical SPOC Unit | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Canonical Dragon #322 quality tokens, validation, normalization & `Brew Potion` SL/CL pricing** | **Create (Step 1)** `src/rulesets/dnd35e/afflictions/affliction_qualities.ts` | `affliction_schemas.ts`, `affliction_exposure.ts`, `affliction_payload.ts`, `affliction_progression.ts`, `affliction_cure.ts`, `affliction_contagion.ts`, `affliction_crafting.ts`, `item_construction.ts`, `dnd35e_validator.ts`, `DnD35eWorkbenchModal.tsx` | Eliminates all fuzzy string/regex checks (e.g., `/^gripping/`), duplicated SL/CL tables, and `def.qualities` vs instance `qualities` drift. |
| **Corpse harvest yield overrides** | **Extend (Step 1)** `spawnCorpseForSlainEntity` & `spawnHarvestYieldItemForActor` (`src/systems/corpse.system.ts`) + `resolveDnD35eCorpseHarvestProfiles` (`affliction_crafting.ts`) | All combat kills & corpse `harvest` intents across every ruleset | Fixes missing `'venom_gland'` on non-vermin venomous creatures (`wyvern`, `medusa`) and avoids hardcoding monster IDs. |
| **Per-instance item pricing** | **Extend (Step 1)** `resolveItemBaseValueInBaseUnits` (`currency.system.ts`) + `getEffectiveItemPriceInBaseUnits` (`trade.ts`) | `executeSellItem` (`shop.system.ts`), Workbench pricing previews, item tooltips | Prevents harvested glands (`1/6` value) and magic poisons (`poisonCost × SL × CL`) from selling for template fallback `0 gp` / `1 gp`. |
| **Quality-adjusted dice evaluation (`concentrated` / `potent`)** | **Create (Step 2)** `evaluateAfflictionDiceWithQualities` in `affliction_payload.ts` backed by `computeDiceExpressionMaximum` & `rollDiceExpression` (`math/dice.ts`) | Initial & periodic ability damage/drain, HP damage, and variable condition `durationDice` in `affliction_payload.ts` | Prevents inconsistent math between HP damage, ability damage, and condition durations. |
| **1-touch `contagious` contact transfer** | **Create (Step 2)** `triggerContagiousPoisonContactTransfer` (`src/rulesets/dnd35e/afflictions/affliction_contagion.ts`) | `strike_on_hit_effects.ts` (unarmed/natural), `maneuvers_conditions.ts` (grapple), `spell_cast_resolver.ts` (touch spell), `dungeon_skill_verbs.ts` (`Heal` on other actor) | Single atomic charge decrement + `'contagious'`-stripped exposure call across all 4 contact vectors. |
| **Poisonmaking weekly crafting & `Brew Potion` magic poison infusion** | **Create (Step 3)** `src/rulesets/dnd35e/afflictions/affliction_crafting.ts` + `item_construction.ts` (`executeBrewMagicPoisonConstruction`) | `DnD35eWorkbenchModal.tsx`, `workshop.system.ts` (`onWorkshopRecipeCompleted`), `downtime_activity.system.ts` | Single source of truth for `1/3` vs `1/6` gland discount, `check × DC` gp/week, ruin-on-fail-by-5+, Alchemy `-4`, and `poisonCost × SL × CL`. |

---

### 1.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Venomous corpse detection** | `if (raceId === 'wyvern' \|\| raceId === 'medusa')` | Inspect `naturalWeapons[].riders[].poisonId` against `systemContent.poisons` inside `resolveDnD35eCorpseHarvestProfiles` | **YES** — any new race JSON with a `poisonId` rider auto-yields its gland at `1/6` value. |
| **Poison quality tokens (`gripping:1..5`, etc.)** | Regex `/^gripping\(?(\d+)\)?$/i` or fuzzy substring matching | Explicit `z.enum([...])` over `DND35E_POISON_QUALITY_VALUES` (`'concentrated'`, `'potent'`, `'gripping:1'`..`'gripping:5'`, `'mounting'`, `'repeating'`, `'destructive'`, `'contagious'`, `'spell_resistant'`) + `Record<DnD35PoisonQuality, DnD35PoisonQualitySpec>` lookup map | **YES** — validated at load/edit time by Zod with zero regexes and zero runtime `.parse()`. |
| **Raw venom gland matching for `1/6` craft discount** | Checking item name substring `"Wyvern"` | Structured `customMetadata.kind === 'raw_venom_reagent' && customMetadata.poisonId === targetPoisonId` (plus semantic tags `'raw_venom_reagent'`, `'poison_source:<id>'`) | **YES** — works identically for any custom poison ID regardless of localization/naming. |
| **`Brew Potion` feat construction profile** | Hardcoding `if (featId === 'brew_potion')` inside `item_construction.ts` | Declarative `itemCreationProfile: { kind: 'potion', baseGpFactor: 25, xpDivisor: 25, zeroLevelFactor: 0.5, minXpCost: 1, maxSpellOrPowerLevel: 3, cooperativeXpAllowed: true, baseDaysPerThousandGp: 1 }` in `brew_potion.json` | **YES** — any custom potion-brewing feat with `kind: 'potion'` works automatically. |
| **Natural ability healing block (`gripping`)** | Hardcoding `if (eff.effectId.includes('gripping'))` in `rest_recovery.ts` | `affliction_exposure.ts` stamps `DND35E_STATUS_TAG.PreventNaturalAbilityHealing` into `grantedTags`; `rest_recovery.ts` checks that tag generically | **YES** — any future disease, curse, or poison adding `prevent_natural_ability_healing` blocks natural healing. |

---

### 1.4 Cascading Effects & Dependency Audit

1. **Downward Dependency Rules (`lint:arch`):**
   - Tier 1 (`src/types/`, `src/constants/`, `src/systems/`, `src/utils/`) never imports `src/rulesets/dnd35e/*`.
   - New Tier 2 modules (`affliction_qualities.ts`, `affliction_contagion.ts`, `affliction_crafting.ts`) import downward from `constants/`, `types/`, `math/dice.ts`, `afflictions/affliction_schemas.ts`, `afflictions/affliction_exposure.ts`, `combat/ability_loss_helper.ts`, `equipment/item_construction.ts`, and Tier 1 systems (`downtime_activity.system.ts`, `corpse.system.ts`, `inventory.system.ts`, `currency.system.ts`). Zero circular imports with `dnd35e_ruleset.ts`.
2. **Save-Schema Backward Compatibility:**
   - Every new field (`CorpseComponent.harvestYieldOverrides`, `WorkshopBill.recipeContext`, `ItemComponent.{customBaseValue,customCurrencyUnit,customMetadata,coatingOverride}`, `StatusProgressionState.{qualities,grippingDegree,contagiousChargesRemaining,suppressPeriodicDamage}`, `DnD35EntityData.poisonmakingProjects`) is strictly optional (`?:`) and pure JSON (no `Map`/`Set`).
3. **Validator, Registry & Test Parity:**
   - `SKILL_IDS` in `src/rulesets/dnd35e/system_content_files.ts` adds `'craft_poisonmaking'` → update `tests/dnd35e/character_builder/skills_matrix.test.ts:41` (`55 → 56`) and verify `'craft_poisonmaking'` is auto-expanded for classes with `'craft'`.
   - `validateDnD35eSystemContentIntegrity` (`dnd35e_validator.ts`) validates all `qualities` on `poisons/*.json` against `DND35E_POISON_QUALITY_VALUES` and validates `brew_potion.json` `itemCreationProfile`.
   - `public/data/campaigns/default/{items.json,rules.json}` adds `raw_venom_gland`, `crafted_poison_vial`, `corpseHarvestYields` entry for `'venom_gland'`, and `craft_poisonmaking` workshop recipe so `default` actively showcases M233.
   - `docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_CONSOLE.md`, `docs/SSOT_DND35E.md`, `docs/MILESTONES.md` regenerated and verified at 0 SSOT parity errors.

---

## 2. Detailed Step-by-Step Design & Integration Snippets

### Step 1 — Tier 1 Generic Primitives & Canonical Quality Constants

#### 1A. `src/constants/protocol_keys.constants.ts`
Add canonical, non-content mechanical keys:
```ts
export const DND35E_POISON_QUALITY = {
  Concentrated: 'concentrated',
  Potent: 'potent',
  Gripping1: 'gripping:1',
  Gripping2: 'gripping:2',
  Gripping3: 'gripping:3',
  Gripping4: 'gripping:4',
  Gripping5: 'gripping:5',
  Mounting: 'mounting',
  Repeating: 'repeating',
  Destructive: 'destructive',
  Contagious: 'contagious',
  SpellResistant: 'spell_resistant',
} as const;

export type DnD35PoisonQualityToken =
  (typeof DND35E_POISON_QUALITY)[keyof typeof DND35E_POISON_QUALITY];

export const DND35E_POISON_QUALITY_VALUES: readonly [
  DnD35PoisonQualityToken,
  ...DnD35PoisonQualityToken[],
] = [
  DND35E_POISON_QUALITY.Concentrated,
  DND35E_POISON_QUALITY.Potent,
  DND35E_POISON_QUALITY.Gripping1,
  DND35E_POISON_QUALITY.Gripping2,
  DND35E_POISON_QUALITY.Gripping3,
  DND35E_POISON_QUALITY.Gripping4,
  DND35E_POISON_QUALITY.Gripping5,
  DND35E_POISON_QUALITY.Mounting,
  DND35E_POISON_QUALITY.Repeating,
  DND35E_POISON_QUALITY.Destructive,
  DND35E_POISON_QUALITY.Contagious,
  DND35E_POISON_QUALITY.SpellResistant,
];

export const CONSOLE_HARVEST_METADATA_KEY = {
  Kind: 'kind',
  RawVenomReagent: 'raw_venom_reagent',
  BrewedMagicPoison: 'brewed_magic_poison',
  PoisonSourceTagPrefix: 'poison_source:',
} as const;
```

#### 1B. Tier 1 Component & Contract Extensions
- `src/types/components/world_components.types.ts`:
  ```ts
  export type PrimitiveMetadataValue = string | number | boolean;
  export type PrimitiveMetadataRecord = Readonly<Record<string, PrimitiveMetadataValue>>;

  export interface CorpseHarvestYieldOverride {
    readonly yieldTag: string;
    readonly itemId?: string;
    readonly customName?: string;
    readonly customDescription?: string;
    readonly customBaseValue?: number;
    readonly customCurrencyUnit?: string;
    readonly extraTags?: ReadonlyArray<string>;
    readonly harvestMetadata?: PrimitiveMetadataRecord;
  }
  ```
  Add `readonly harvestYieldOverrides?: Readonly<Record<string, CorpseHarvestYieldOverride>>;` to `CorpseComponent`, and `readonly recipeContext?: PrimitiveMetadataRecord;` to `WorkshopBill`.
- `src/types/components/item_components.types.ts`:
  ```ts
  export interface ItemCoatingOverride {
    readonly statusId?: string;
    readonly poisonId?: string;
    readonly dcOverride?: number;
    readonly qualities?: ReadonlyArray<string>;
    readonly maxCharges?: number;
  }
  ```
  Add `readonly customBaseValue?: number;`, `readonly customCurrencyUnit?: string;`, `readonly customMetadata?: PrimitiveMetadataRecord;`, and `readonly coatingOverride?: ItemCoatingOverride;` to `ItemComponent`.
- `src/types/components/actor_components.types.ts`:
  Extend `StatusProgressionState` with:
  ```ts
  readonly qualities?: ReadonlyArray<string>;
  readonly grippingDegree?: number;
  readonly contagiousChargesRemaining?: number;
  readonly suppressPeriodicDamage?: boolean;
  ```
- `src/types/ruleset.types.ts`:
  Add optional hooks to `RulesetContract`:
  ```ts
  resolveCorpseHarvestProfiles?: (
    state: GameState,
    victimId: EntityId
  ) => ReadonlyArray<CorpseHarvestYieldOverride>;

  onWorkshopRecipeCompleted?: (
    state: GameState,
    params: {
      readonly workshopId: EntityId;
      readonly workerId: EntityId;
      readonly bill: WorkshopBill;
      readonly recipe: CraftingRecipeDefinition;
      readonly spawnedItemIds: ReadonlyArray<EntityId>;
      readonly consumedIngredientMetadata: ReadonlyArray<PrimitiveMetadataRecord>;
    }
  ) => { readonly state: GameState; readonly handled?: boolean; readonly messages?: ReadonlyArray<string> };
  ```
- `src/systems/corpse.system.ts`:
  In `spawnCorpseForSlainEntity`, call `ruleset?.resolveCorpseHarvestProfiles?.(state, victimId)` before removing/replacing the slain entity, union any returned `yieldTag` into `harvestableTags`, and store `harvestYieldOverrides`. In `spawnHarvestYieldItemForActor`, merge the matching `CorpseHarvestYieldOverride` onto the spawned item's `ItemComponent` and `TagsComponent`.
- `src/systems/currency.system.ts`, `src/utils/trade.ts`, `src/systems/shop.system.ts`:
  Add optional `itemComp?: ItemComponent` parameter to `resolveItemBaseValueInBaseUnits` and `getEffectiveItemPriceInBaseUnits`. When `itemComp?.customBaseValue !== undefined`, convert `itemComp.customBaseValue` in `itemComp.customCurrencyUnit ?? defaultUnit`. Pass `itemComp` in `executeSellItem`.

---

### Step 2 — Dragon #322 Composable Magic Poison Qualities (Task 233.2 Core Engine)

#### 2A. `src/rulesets/dnd35e/afflictions/affliction_qualities.ts` (Step-1 SPOC)
- Defines `DND35E_POISON_QUALITY_SPECS: Readonly<Record<DnD35PoisonQualityToken, DnD35PoisonQualitySpec>>`:
  | Quality Token | Label | Spell Level (`SL`) | Min Caster Level (`CL`) |
  | --- | --- | :---: | :---: |
  | `concentrated` | Concentrated | 1 | 1 |
  | `potent` | Potent | 2 | 3 |
  | `gripping:1` | Gripping (1) | 1 | 1 |
  | `gripping:2` | Gripping (2) | 2 | 3 |
  | `gripping:3` | Gripping (3) | 3 | 5 |
  | `gripping:4` | Gripping (4) | 4 | 7 |
  | `gripping:5` | Gripping (5) | 5 | 9 |
  | `mounting` | Mounting | 2 | 3 |
  | `repeating` | Repeating | 3 | 5 |
  | `destructive` | Destructive | 3 | 5 |
  | `contagious` | Contagious | 2 | 3 |
  | `spell_resistant` | Spell-Resistant | 2 | 3 |
- Pure functions:
  - `isDnD35PoisonQualityToken(value: string): value is DnD35PoisonQualityToken` (O(1) lookup against `DND35E_POISON_QUALITY_SPECS`, zero regex!).
  - `resolveEffectivePoisonQualities(defQualities, instanceQualities)`: merges, validates, deduplicates, and collapses multiple `gripping:N` tokens to the highest degree.
  - `getGrippingDegreeFromQualities(qualities): 0 | 1 | 2 | 3 | 4 | 5` (explicit switch / lookup map).
  - `calculateMagicPoisonBrewPricing(basePoisonCostGp, qualities, casterLevel?)`:
    - `spellLevel = sum(spec.spellLevel)` across normalized qualities.
    - `minCasterLevel = max(spec.minCasterLevel)`.
    - `effectiveCasterLevel = Math.max(minCasterLevel, casterLevel ?? minCasterLevel)`.
    - `marketPriceGp = basePoisonCostGp * spellLevel * effectiveCasterLevel` (`poisonCost × SL × CL` per `docs/MILESTONES.md`!).
    - `enhancementDeltaGp = Math.max(0, marketPriceGp - basePoisonCostGp)`.
    - `craftGoldCostGp = Math.floor(enhancementDeltaGp / 2)` (assuming player supplies the base poison vial; total raw cost including vial = `basePoisonCostGp + craftGoldCostGp`).
    - `xpCost = Math.max(1, Math.floor(enhancementDeltaGp / 25))` (or `Math.max(1, Math.floor(marketPriceGp / 25))` — let's use `Math.max(1, Math.floor(marketPriceGp / 25))` matching `Brew Potion` `xpDivisor: 25` on the final magic item's market price per DMG p. 286!).
    - `craftingDays = Math.max(1, Math.ceil(marketPriceGp / 1000))` (DMG p. 286: 1 day per 1,000 gp of base price, minimum 1 day).

#### 2B. Propagation & Resolution Across Affliction Engine
1. **`weapon_coating_resolver.ts` & `weapon_coating_on_hit.ts`:**
   - Read `sourceItemComp.coatingOverride` merged over `itemDef.coating` (`poisonId`, `dcOverride`, `qualities`).
   - Store `qualities` on `CoatingComponent`; forward `qualitiesOverride` into `exposeActorToAffliction` on weapon hit AND natural-1 self-poisoning mishap.
2. **`affliction_exposure.ts`:**
   - Compute `mergedQualities = resolveEffectivePoisonQualities(def.qualities, params.qualitiesOverride)`.
   - Compute `grippingDegree = getGrippingDegreeFromQualities(mergedQualities)`.
   - If `grippingDegree > 0`, add `DND35E_STATUS_TAG.PreventNaturalAbilityHealing` to `grantedTags`.
   - Persist `qualities: mergedQualities`, `grippingDegree` (if `> 0`), and `contagiousChargesRemaining: 1` (if `'contagious'` present) on `StatusProgressionState`.
   - Pass `mergedQualities` to `applyDnD35eAfflictionStagePayload` for initial stage (`concentrated`, `potent`, `destructive`).
3. **`affliction_payload.ts`:**
   - `evaluateAfflictionDiceWithQualities(dice, qualities, rng)`:
     - `concentrated && potent`: `computeDiceExpressionMaximum(dice) + Math.floor(rollDiceExpression(dice, rng).total * 0.5)`.
     - `concentrated`: `computeDiceExpressionMaximum(dice)`.
     - `potent`: `Math.floor(rollDiceExpression(dice, rng).total * 1.5)`.
     - Neither: `rollDiceExpression(dice, rng).total`.
   - Apply to ability damage/drain, HP damage, and condition `durationDice` (scaling fixed numeric damage by `1.5×` when `potent` is active).
   - **`destructive`:** Before applying each `'damage'` ability delta via `applyDnD35eAbilityLossToActor`, read the target's current effective ability score (`Math.max(0, base - damage - drain)`). If `effectiveBefore - amount <= 0`, convert that delta's mode to `'drain'` (permanent ability drain)!
4. **`affliction_progression.ts`:**
   - Read merged `qualities = resolveEffectivePoisonQualities(def.qualities, prog.qualities)`.
   - **`mounting`:** On failed save, `dcEscalationOffset = Math.min(baseDc, (prog.dcEscalationOffset ?? 0) + 2)` (capped at `2 × baseDc`).
   - **Transition after 1-minute secondary stage (`stage === 'secondary_pending'`):**
     - If `hasRepeating` OR `grippingDegree > 0`: instead of expiring after stage 2, transition into `stage: 'repeating'`, `intervalTurns: turnsPerDay`, `turnsUntilNextCheck: turnsPerDay`, `consecutiveSuccesses: 0`, `recoverySavesRequired: hasRepeating ? Math.max(2, grippingDegree) : grippingDegree`, `suppressPeriodicDamage: !hasRepeating`.
   - **During `'repeating'` stage:**
     - On failed save: reset `consecutiveSuccesses = 0`; apply `mounting` DC escalation if present; apply secondary payload ONLY when `!prog.suppressPeriodicDamage`.
     - On successful save: increment `consecutiveSuccesses`; if `>= prog.recoverySavesRequired`, recover & expire (removing `prevent_natural_ability_healing`).
5. **`affliction_cure.ts` & `rest_recovery.ts`:**
   - **`spell_resistant`:** Check `qualities.includes('spell_resistant') || def.cureRequirements.spellResistanceFromDc === true`. Roll `1d20 + casterLevel` vs `SR = prog.overrideDc ?? def.defaultDc`; on failure, block the magical cure.
   - **`gripping:1..5` cure interaction:** In `tryDnD35ePurgeStatusEffect`, when `grippingDegree > 0` (or `def.cureRequirements.neutralizeCountsAsSaves > 0`), `neutralize_poison` increments `consecutiveSuccesses` by `1` (or `neutralizeCountsAsSaves`). If the new count reaches `recoverySavesRequired`, purge normally; otherwise keep the effect active with updated `consecutiveSuccesses` and return `{ allowed: false, mutatedProgressionState, reason: 'gripping_save_credited' }`.
   - **`rest_recovery.ts`:** Inside `applyEightHourRestToActor`, before decrementing `entry.damage`, verify no active status effect carries `DND35E_STATUS_TAG.PreventNaturalAbilityHealing`.
6. **`affliction_contagion.ts` (4 Contact Sites):**
   - `triggerContagiousPoisonContactTransfer(state, actorAId, actorBId, contactKind, options)`:
     - Checks `actorA → actorB` (and `actorB → actorA` when `bidirectional: true`).
     - Finds active status effects on carrier with `progressionState.contagiousChargesRemaining > 0`.
     - Decrements `contagiousChargesRemaining` to `0` on the carrier immediately.
     - Strips `'contagious'` from `qualities` and calls `exposeActorToAffliction(state, recipientId, payloadId, { vectorOverride: 'contact', dcOverride: activeDc, qualitiesOverride: strippedQualities, sourceEntityId: carrierId })`.
   - Wired into:
     1. `strike_on_hit_effects.ts` (when `strike.isNaturalOrUnarmed === true`, bidirectional),
     2. `maneuvers_conditions.ts` (on grapple touch/hold connection, bidirectional),
     3. `spell_cast_resolver.ts` (on touch-range spell hitting `targetId !== casterId` without weapon delivery, bidirectional),
     4. `dungeon_skill_verbs.ts` (`case 'heal'` when `patientId !== intent.entityId`, carrier = patient → recipient = healer).

---

### Step 3 — `Craft (poisonmaking)`, `Brew Potion` Infusion, Workshop Bills & Workbench UI (Tasks 233.1 & 233.2)

1. **`public/data/rulesets/dnd35e/skills/craft_poisonmaking.json` & `system_content_files.ts`:**
   - Add `craft_poisonmaking.json` (`ability: "int"`, `trainedOnly: false`, `armorCheckPenalty: false`, `tags: ["skill:craft", "skill:poisonmaking"]`).
   - Add `'craft_poisonmaking'` to `SKILL_IDS`.
2. **`public/data/rulesets/dnd35e/feats/brew_potion.json` & `effect_system.types.ts`:**
   - Add `'potion'` to `DnD35ItemCreationProfileSchema.kind`.
   - Add `itemCreationProfile` to `brew_potion.json`.
3. **`src/rulesets/dnd35e/afflictions/affliction_crafting.ts`:**
   - `resolveDnD35eCorpseHarvestProfiles(state, victimId)`: extracts best venomous `naturalWeapons[].riders[].poisonId`, computes `rawValueGp = Math.max(1, Math.floor(poisonDef.marketPriceGp / 6))`, emits `'venom_gland'` `CorpseHarvestYieldOverride` pointing to `raw_venom_gland`.
   - `findMatchingRawVenomGland(state, actorId, poisonId)`: locates an owned inventory item with `customMetadata.kind === 'raw_venom_reagent' && customMetadata.poisonId === poisonId`.
   - `executeDnD35eCraftPoisonmakingWeek(state, params)`:
     - Supports `useAlchemySubstitution?: boolean` (`-4` penalty on `craft_alchemy` check instead of `craft_poisonmaking`).
     - On batch start, deducts raw material gold (`Math.floor(marketPriceGp / 6)` if consuming a matching `raw_venom_gland`, else `Math.floor(marketPriceGp / 3)`).
     - Advances 7 days via `executeDowntimeActivity` (when `craftingTimeMode === 'simulated_downtime'`).
     - Resolves skill check via `resolveActorSkillCheck` vs `craftDc = poisonDef.craftDc ?? poisonDef.defaultDc`.
     - If `total >= craftDc`: `progressGp += total * craftDc`. When `progressGp >= marketPriceGp`, spawns `crafted_poison_vial` with `customName: poisonDef.name`, `customBaseValue: poisonDef.marketPriceGp`, `customCurrencyUnit: 'gp'`, `coatingOverride: { poisonId: poisonDef.id, dcOverride: poisonDef.defaultDc, qualities: poisonDef.qualities }` and clears the project.
     - If `craftDc - total >= 5`: ruins half raw materials (`pendingReplacementCostGp = Math.ceil(batchRawCostGp / 2)`, zero progress added).
     - If `craftDc - total <= 4`: zero progress, no materials ruined.
   - `executeDnD35eBrewMagicPoison(state, params)` (also routed through `item_construction.ts`):
     - Verifies actor has a feat whose `itemCreationProfile.kind === 'potion'` (`brew_potion`), meets `casterLevel >= minCasterLevel`, owns the base poison vial (`itemEntityId`), and has sufficient gold + XP (protecting against level-drop XP drain per DMG rules, reusing `item_construction.ts` XP guards).
     - Deducts gold, XP, and crafting days (`executeDowntimeActivity`).
     - Mutates/spawns the infused poison vial with merged `coatingOverride.qualities`, `customBaseValue: pricing.marketPriceGp`, `customName: '<Qualities> <Poison Name>'`, and `customMetadata` recording `brewPotionPricing` (`basePoisonCostGp`, `spellLevel`, `casterLevel`, `marketPriceGp`, `craftGoldCostGp`, `xpCost`, `craftingDays`).
   - `onDnD35eWorkshopRecipeCompleted`: handles `poisonmaking` workshop bills cleanly, applying `Craft (poisonmaking)` check, consuming any supplied `raw_venom_gland` metadata for the `1/6` discount, and stamping the resulting `crafted_poison_vial` with full `coatingOverride` + `customBaseValue`.
4. **`src/rendering/ui/cartridges/dnd35e/DnD35eWorkbenchModal.tsx`:**
   - Add **Poisonmaking** and **Magic Poison (`Brew Potion`)** sections/tabs within the existing Workbench modal using live ECS projection (owned inventory glands, owned poison vials, live `Craft (poisonmaking)` & `Craft (alchemy) -4` skill modifiers, active multi-week progress, live `poisonCost × SL × CL` cost preview, and Workshop bill enqueue button when standing at a registered poisonmaking workshop).
5. **`public/data/campaigns/default/{items.json,rules.json}`:**
   - Add `raw_venom_gland` (template base item overridden per corpse), `crafted_poison_vial` (usable coated vial template overridden per crafted/infused poison), `corpseHarvestYields` entry for `'venom_gland'`, and a `craft_poisonmaking` recipe entry in `rules.json`.

---

## 3. Authentic Live-Pipeline Test Strategy

All tests assert on **structured ECS components, progression state, and typed return DTOs** (zero fuzzy string or regex assertions on prose logs!):

1. **Corpse Venom Harvesting & Trade Pipeline (`tests/dnd35e/afflictions/poison_harvesting_crafting.test.ts`):**
   - Spawn real `wyvern` via `applyCharacterCreationToPlayer` / live monster factory → `spawnCorpseForSlainEntity` → verify `corpse.harvestableTags` includes `'venom_gland'` and `corpse.harvestYieldOverrides['venom_gland'].customBaseValue === 500` (`3000 / 6`).
   - Execute `harvestCorpseTag` → verify harvested item carries `customMetadata.poisonId === 'wyvern_poison'`, `customBaseValue === 500`.
   - Execute `executeSellItem` at a merchant → verify payout derives from `500 gp` base value (not template `0 gp`).
   - Execute `executeDnD35eCraftPoisonmakingWeek` with the harvested gland → verify raw material cost drops from `1/3` (`1000 gp`) to `1/6` (`500 gp`), weekly progress increments by `total × DC` gp, fail-by-`5+` triggers material ruin, `Craft (alchemy)` substitution applies exact `-4` penalty, and completion spawns a usable `crafted_poison_vial` with `coatingOverride.poisonId === 'wyvern_poison'` and `customBaseValue === 3000`.
   - Queue and advance a real Tier 1 `workshop.system.ts` bill with `recipeContext: { poisonId: 'medium_spider_venom' }` → verify `onWorkshopRecipeCompleted` produces a properly stamped poison vial.
2. **All 8 Dragon #322 Composable Qualities & `Brew Potion` Pipeline (`tests/dnd35e/afflictions/magic_poison_qualities.test.ts`):**
   - Build a caster with `brew_potion` feat via `applyCharacterCreationToPlayer` + chronological `applyLevelUpToActor`, infuse a real poison vial via `executeDnD35eBrewMagicPoison` with composed qualities → verify `marketPriceGp === poisonCost × SL × CL`, gold/XP deduction, and `coatingOverride.qualities`.
   - Dip a real weapon (`resolveDipWeaponCoating`) with the infused vial and strike a target (`executeCombatStrikeExchange`) → verify `qualities` propagate to `StatusProgressionState`.
   - Verify each quality individually and in combination:
     - `concentrated` produces exact `computeDiceExpressionMaximum` damage/duration;
     - `potent` scales by `+50%`; `concentrated + potent` follows `max + floor(roll * 0.5)`;
     - `gripping:3` blocks overnight ability healing in `applyEightHourRestToActor`, counts `neutralize_poison` as `1` save (leaving `consecutiveSuccesses === 1` without purging until 3rd save);
     - `mounting` escalates DC by `+2` per fail up to `2 × baseDc`;
     - `repeating` continues dealing daily secondary damage via `advanceActorStatusEffectsByTurns`;
     - `destructive` converts ability damage to permanent `drain` when reaching `0`;
     - `contagious` transfers once on (a) unarmed/natural hit, (b) grapple, (c) touch spell, and (d) `Heal` on another actor (and NOT on self-Heal), decrements `contagiousChargesRemaining` to `0`, and strips `'contagious'` from recipient;
     - `spell_resistant` blocks magical cures unless `1d20 + CL >= baseDc`.
3. **Skill Matrix & Full Verification:**
   - Update `tests/dnd35e/character_builder/skills_matrix.test.ts` (`55 → 56` skills + verify `'craft_poisonmaking'` auto-expansion).
   - Run full 8-stage `./verify.sh` (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`) and regenerate SSOT maps.

---

## 4. Task-Specific Planning Considerations *(Self-Extending)*

1. **Exact Optional Property Types (`exactOptionalPropertyTypes: true`):** Every new optional field on `CorpseHarvestYieldOverride`, `ItemComponent`, `StatusProgressionState`, and `WorkshopBill` must be conditionally spread (`...(val !== undefined ? { key: val } : {})`) rather than assigned `undefined`.
2. **Multi-Stage `gripping` + `mounting` Escalation Without Re-Dealing Damage:** When a victim has `gripping:3` + `mounting` (without `repeating`), failing a daily gripping save must NOT deal secondary damage (`suppressPeriodicDamage: true`), yet MUST still increment `dcEscalationOffset` (`+2`, capped at `baseDc`) and reset `consecutiveSuccesses = 0`.
3. **`destructive` Partial-vs-Full Threshold Edge Case:** When an actor has `3` effective Con and takes `4` Con damage from a `destructive` poison, effective Con reaches `0` — converting that stage's ability damage into permanent Con drain (`drain += 4`, triggering `evaluateAbilityCollapseState` → death at `0` Con). When effective Con is `12` and they take `4` Con damage (`12 - 4 = 8 > 0`), it remains normal ability damage (not drain).
4. **Ruin-on-Fail-by-5+ State Recovery in Multi-Week Projects:** If a crafter fails a weekly `Craft (poisonmaking)` check by `5+` mid-project, existing accumulated `progressGp` is preserved (RAW Complete Adventurer p. 97 / PHB p. 70), while `pendingReplacementGoldGp = Math.ceil(batchRawCostGp / 2)` must be paid before the next week's check can run — preventing an accidental soft-lock or silent free retry.
5. **No Uncached Zod `.parse()` in Hot Loops:** `DND35E_POISON_QUALITY_SPECS` lookup (`Object.prototype.hasOwnProperty.call` / `in` check) is O(1) plain object lookup; Zod validation of `qualities` runs strictly at load time in `CachedSystemContentEntry` and in `dnd35e_validator.ts`.
