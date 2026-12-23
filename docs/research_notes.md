# Phase 1 Research Notes — Milestone 233: Corpse Venom Harvesting, Craft (poisonmaking) & Dragon #322 Magic Poison Qualities

*Status: Phase 1 (Problem Space & Architectural Discovery) — paired with Phase 2 (`docs/implementation_plan.md`) and awaiting explicit user approval before modifying source files.*  
*Note: Prior Pass 1 (M229–M232) research notes are preserved in git history (`312b0c97`).*

---

## 0. Problem Space & Confirmed Scope

Milestone 233 (`docs/MILESTONES.md`, lines 3054–3060) completes Pass 2's crafting, harvesting, and magic-poison layer on top of the unified Tier 1/Tier 2 affliction engine shipped in M229–M232:

1. **Task 233.1 — Generic Corpse Harvesting Evolution + D&D 3.5e Venom Harvesting & `Craft (poisonmaking)`:**
   - Evolve the existing Tier 1 `corpse.system.ts` harvesting primitive so any ruleset can attach structured per-yield overrides (item ID, custom display name, per-instance valuation, extra tags, and pure-JSON metadata) when a corpse spawns.
   - Plug D&D 3.5e into that generic foundation so slaying any venomous creature (`wyvern`, `giant_spider`, `giant_centipede`, `monstrous_scorpion`, `medusa`, or any custom mod race carrying a `poisonId` natural-weapon rider) automatically yields a tagged `'venom_gland'` harvest item valued at **`1/6` of the poison's market price** (saleable at merchants or consumed to reduce `Craft (poisonmaking)` out-of-pocket raw material costs from `1/3` to `1/6`).
   - Add the `craft_poisonmaking` skill (`public/data/rulesets/dnd35e/skills/craft_poisonmaking.json`) and implement RAW Complete Adventurer pp. 97–98 weekly crafting (`check × DC` gp/week, ruin half raw materials on fail by `5+`, `Craft (alchemy)` substitution at `-4` penalty), wired into `DnD35eWorkbenchModal.tsx` and Tier 1 `workshop.system.ts` bills.
2. **Task 233.2 — Composable Dragon #322 Magic Poison Qualities & `Brew Potion` Infusion:**
   - Wire all 8 composable qualities at both **definition level** and **item-instance level**:
     - `concentrated` (maximizes variable damage dice & variable durations),
     - `potent` (`+50%` damage & variable durations),
     - `gripping:1..5` (blocks natural ability healing until `N` consecutive daily saves succeed; `neutralize_poison` counts as `1` save),
     - `mounting` (`+2` DC per failed save, capped at `2 × baseDc`),
     - `repeating` (daily secondary damage after initial 1-minute secondary stage),
     - `destructive` (converts ability damage to permanent ability drain when reducing a score to `0`),
     - `contagious` (1-touch contact transfer via unarmed/natural hits, grapples, touch spells, and `Heal` on another creature),
     - `spell_resistant` (`SR = baseDc` against magical cures).
   - Wire full `Brew Potion` magic-poison infusion (`poisonCost × SL × CL` pricing metadata, gold/XP/downtime cost, feat check) into `brew_potion.json`, `item_construction.ts`, and `DnD35eWorkbenchModal.tsx`.

### User Clarifications Confirmed Before Planning
1. **Venom Extraction:** Auto-extract raw venom gland on corpse `harvest`; `Craft (poisonmaking)` check occurs during refinement. Confirmed that Tier 1 corpse harvesting is evolved generically so D&D 3.5e plugs into it cleanly.
2. **Skill & UI Exposure:** Add `craft_poisonmaking` skill JSON, expose both Poisonmaking and Magic Poison Infusion in `DnD35eWorkbenchModal.tsx`, and integrate Workshop bills (`workshop.system.ts`).
3. **`Contagious` Contact Triggers:** Unarmed/natural hits, grapples, touch spells, and `Heal` on another actor (`patientId !== healerId` — physical skin-to-skin medical contact; self-Heal never triggers self-re-exposure).
4. **`Brew Potion` Scope:** Full `Brew Potion` crafting execution via `item_construction.ts` and `DnD35eWorkbenchModal.tsx` (not pricing metadata alone).

### Existing Gaps Found in Code
1. **`corpse.system.ts` misses non-vermin venomous races & loses victim provenance:**
   - `deriveHarvestableCorpseTags` (`src/systems/corpse.system.ts:82`) only adds `'venom_gland'` for `creatureType === 'vermin' || tags.includes('poisonous') || tags.includes('venomous')`. `wyvern.json` (`dragon`) and `medusa.json` (`monstrous_humanoid`) carry venomous natural-weapon riders (`poisonId: 'wyvern_poison'`, `'medusa_venom'`) without those corpse tags, so they never yield `'venom_gland'`.
   - Once the slain entity is converted into a corpse entity, the corpse has no structured link to which specific poison or market value its gland came from.
2. **Tier 1 Trade/Valuation (`currency.system.ts`, `trade.ts`, `shop.system.ts`) only reads template `ItemDefinition.baseValue`:**
   - `resolveItemBaseValueInBaseUnits` and `getEffectiveItemPriceInBaseUnits` ignore per-instance overrides on `ItemComponent`. That blocks dynamic item pricing for both harvested venom glands (`1/6` of source poison's market value) and crafted/infused magic poisons (`poisonCost × SL × CL`).
3. **`ItemComponent` has no instance-level coating override (`item_components.types.ts`):**
   - `weapon_coating_resolver.ts` reads `itemDef.coating` from the static template JSON. Crafted poisons and magic-infused poison vials need per-instance `poisonId`, `dcOverride`, `qualities`, and pricing metadata without mutating `campaign.items` at runtime.
4. **Partial Dragon #322 quality wiring in M230–M232:**
   - `affliction_schemas.ts` already accepts a `qualities` string array, and `affliction_progression.ts` has a stubbed `mounting` check reading `def.qualities` only, while `affliction_cure.ts` reads `def.cureRequirements.spellResistanceFromDc` / `neutralizeCountsAsSaves` only. None of the 8 qualities propagate from item instances into `StatusProgressionState`, and `concentrated`, `potent`, `gripping:1..5`, `repeating`, `destructive`, `contagious`, and instance-level `mounting`/`spell_resistant` are not yet implemented.
5. **Missing `craft_poisonmaking` skill & `brew_potion` `itemCreationProfile`:**
   - `SKILL_IDS` (`system_content_files.ts`) has 55 skills (`craft_alchemy`, `craft_weaponsmithing`, etc.) and no `craft_poisonmaking`. Note that `getEffectiveClassSkillIds` in `character_builder.ts` automatically expands `'craft'` to every `craft_*` sub-skill, and `tests/dnd35e/character_builder/skills_matrix.test.ts:41` asserts `Object.keys(sys.skills).length === 55`.
   - `feats/brew_potion.json` currently lacks `itemCreationProfile`, and `DnD35ItemCreationProfileSchema.kind` omits `'potion'`.

---

## 1. Phase 1 Checklist

- [x] **Console Generalization & Anti-Silo Trade-Off Check**
- [x] **Existing Primitives & Fragmentation Audit (SPOC)**
- [x] **Three-Tier & Declarative Purity Check**
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)**
- [x] **Task-Specific Research Considerations *(Self-Extending)***

---

## 2. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Creature-specific corpse harvests (`venom_gland` carrying source poison, value, name, metadata)** | **Evolve Tier 1 `CorpseComponent` + `corpse.system.ts` + `RulesetContract.resolveCorpseHarvestProfiles?`** | Every ruleset and mod needs creature-specific harvests (dragon scales by dragon age/color, venom glands by monster toxin, elemental cores, monster hides by CR/size) without creating 200 duplicate template items in `items.json`. Computing yield profiles via a ruleset hook at `spawnCorpseForSlainEntity` keeps Tier 1 100% ruleset-agnostic while preserving rich provenance after the slain actor leaves combat. | Do **not** embed `poisonId`, `craftDc`, or D&D `1/6` math in Tier 1 `CorpseComponent`. Keep `CorpseHarvestYieldOverride` generic (`yieldTag`, `itemId?`, `customName?`, `customDescription?`, `customBaseValue?`, `customCurrencyUnit?`, `extraTags?`, `harvestMetadata?` with flat primitive values only). | **Generalize in Tier 1 `corpse.system.ts` + `CorpseComponent`** |
| **Dynamic per-instance item pricing (harvested glands, crafted poisons, magic-infused vials)** | **Extend Tier 1 `ItemComponent` (`customBaseValue?`, `customCurrencyUnit?`, `customMetadata?`) + `resolveItemBaseValueInBaseUnits` / `getEffectiveItemPriceInBaseUnits`** | Merchants, appraisals, loot tables, and crafting all benefit when an item instance can carry its exact market value (e.g., masterwork/enchanted/infused consumables, graded reagents, art objects) without requiring one static JSON item per variant. | Do **not** bypass merchant buyback multipliers, charisma/appraise modifiers, or currency conversion rules; `customBaseValue` only substitutes for `itemDef.baseValue` at the root valuation SPOC. Never store functions or nested `Map`/`Set` in `customMetadata`. | **Generalize in Tier 1 `ItemComponent` + `currency.system.ts` / `trade.ts`** |
| **Workshop bills producing parameterized crafted outputs (poisonmaking bills)** | **Extend Tier 1 `WorkshopBill` (`recipeContext?`) + `RulesetContract.onWorkshopRecipeCompleted?`** | Existing `workshop.system.ts` bills handle generic static `outputItemId` only. Adding an optional pure-JSON `recipeContext` record and an optional post-completion ruleset hook lets any cartridge produce custom-crafted items (specific poisons, custom potions, tailored gear) through the exact same Workshop queue, bill worker loop, and downtime system. | Do **not** bake D&D `Craft (poisonmaking)` check-vs-DC or ruin-on-fail-by-5 math into `workshop.system.ts`. Workshop bills advance labor and delegate D&D skill-check/ruin/output stamping to the Tier 2 hook (or Workbench SPOC). | **Generalize thin hook in Tier 1 `workshop.system.ts`** |
| **Instance-level weapon coating payloads (`poisonId`, `dcOverride`, `qualities`)** | **Extend Tier 1 `ItemComponent` with optional `coatingOverride` mirroring `CoatingComponent`** | `CoatingComponent` and `ItemDefinitionSchema.coating` already exist in Tier 1 (`item_components.types.ts`, `campaign/item.ts`) with `poisonId`, `dcOverride`, `qualities`. Adding the exact same optional shape on `ItemComponent` lets crafted/infused poison vials work automatically with existing `resolveDipWeaponCoating` and `weapon_coating_on_hit`. | Do **not** add D&D-specific quality math or Dragon #322 tables into Tier 1. Tier 1 stores opaque string quality tokens only; Tier 2 validates and interprets them. | **Mirror existing `CoatingComponent` shape on `ItemComponent`** |
| **Dragon #322 Magic Poison Qualities & `Craft (poisonmaking)` / `Brew Potion` Math** | **Keep strictly in Tier 2 (`src/rulesets/dnd35e/afflictions/`)** | All 8 qualities (`concentrated`, `potent`, `gripping:1..5`, `mounting`, `repeating`, `destructive`, `contagious`, `spell_resistant`), Complete Adventurer `check × DC` gp/week, Alchemy `-4` penalty, and `poisonCost × SL × CL` are pure D&D 3.5e rules. | Would leak D&D-specific tabletop mechanics into Classic or custom rulesets if placed in Tier 1. | **Keep in Tier 2 D&D 3.5e Cartridge** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Existing Canonical SPOC | Fragmented / Missing Call Sites Found | Consolidation Direction |
| --- | --- | --- | --- |
| **Corpse creation & harvesting** | `src/systems/corpse.system.ts` (`spawnCorpseForSlainEntity`, `spawnHarvestYieldItemForActor`, `harvestCorpseTag`) | `deriveHarvestableCorpseTags` checks only `vermin`/`poisonous`/`venomous`, missing `wyvern`/`medusa` natural-weapon poison riders; `spawnHarvestYieldItemForActor` spawns bare template items with no victim provenance. | Invoke `RulesetContract.resolveCorpseHarvestProfiles?` once in `spawnCorpseForSlainEntity`, persist `harvestYieldOverrides` on `CorpseComponent`, and apply overrides in `spawnHarvestYieldItemForActor`. |
| **Item base value & merchant pricing** | `resolveItemBaseValueInBaseUnits` (`currency.system.ts`) + `getEffectiveItemPriceInBaseUnits` (`trade.ts`) | `executeSellItem` (`shop.system.ts`) passes only `itemId`, never inspecting `ItemComponent` instance overrides. | Accept optional `itemComp?: ItemComponent` in both SPOCs and pass the concrete `ItemComponent` from `shop.system.ts` (and UI pricing tooltips). |
| **Dice maximization & rolling** | `computeDiceExpressionMaximum` & `rollDiceExpression` (`src/rulesets/dnd35e/math/dice.ts`) | `affliction_payload.ts` currently calls only `rollDiceExpression`, ignoring `concentrated` and `potent`. | Route all affliction ability damage/drain, HP damage, and variable condition durations through one helper `evaluateAfflictionDiceWithQualities` backed by `dice.ts`. |
| **Poison quality token parsing & normalization** | *None yet* (currently raw `def.qualities?.includes('mounting')` in `affliction_progression.ts`) | `affliction_progression.ts` checks only `def.qualities`; `affliction_cure.ts` ignores `qualities` entirely; `weapon_coating_resolver.ts` / `weapon_coating_on_hit.ts` do not forward instance `qualities`. | Create Step-1 SPOC `src/rulesets/dnd35e/afflictions/affliction_qualities.ts` with canonical `DND35E_POISON_QUALITY` tokens, strict lookup tables (zero regex!), merge/dedupe, gripping degree extraction, and Brew Potion SL/CL pricing math. |
| **Contagious 1-touch contact transfer** | *None yet* | Physical skin-contact happens in 4 distinct sites: unarmed/natural melee (`strike_on_hit_effects.ts`), grapple (`maneuvers_conditions.ts`), touch spells (`spell_cast_resolver.ts`), and `Heal` on another actor (`dungeon_skill_verbs.ts`). | Create one SPOC `triggerContagiousPoisonContactTransfer` (`affliction_contagion.ts`) and invoke it from all 4 contact sites (zero duplicated transfer logic). |
| **Natural ability healing during rest** | `applyEightHourRestToActor` (`src/rulesets/dnd35e/magic/rest_recovery.ts`) | Currently checks `DND35E_RULE_KEY.PreventNaturalAbilityHealing` via rule overrides; needs to also honor active affliction `grantedTags` carrying `prevent_natural_ability_healing` (stamped by `gripping:1..5`). | Check `hasActiveStatusTag(state, entityId, DND35E_STATUS_TAG.PreventNaturalAbilityHealing)` inside `rest_recovery.ts` alongside rule overrides. |
| **Magical item creation (`Brew Potion`) & crafting UI** | `item_construction.ts` + `DnD35eWorkbenchModal.tsx` + `downtime_activity.system.ts` | `item_construction.ts` supports scroll/wand/staff/wondrous/etc. but lacks `'potion'` profile and magic-poison infusion; `DnD35eWorkbenchModal.tsx` has no Poisonmaking or Magic Poison Infusion views. | Extend `DnD35ItemCreationProfileSchema`, `brew_potion.json`, `item_construction.ts`, and `DnD35eWorkbenchModal.tsx` cleanly rather than building a second modal. |

---

## 4. Three-Tier & Declarative Purity Check

### Placement Map
- **Tier 1 — Core Console:**
  - `src/types/components/world_components.types.ts`: `CorpseHarvestYieldOverride` on `CorpseComponent`; optional `recipeContext?: Readonly<Record<string, string | number | boolean>>` on `WorkshopBill`.
  - `src/types/components/item_components.types.ts`: `ItemCoatingOverride`, `customBaseValue?`, `customCurrencyUnit?`, `customMetadata?`, `coatingOverride?` on `ItemComponent`.
  - `src/types/components/actor_components.types.ts`: optional `qualities?: ReadonlyArray<string>`, `grippingDegree?: number`, `contagiousChargesRemaining?: number`, `suppressPeriodicDamage?: boolean` on `StatusProgressionState`.
  - `src/types/ruleset.types.ts`: optional `resolveCorpseHarvestProfiles?` and `onWorkshopRecipeCompleted?` hooks on `RulesetContract`.
  - `src/systems/corpse.system.ts`, `src/systems/currency.system.ts`, `src/utils/trade.ts`, `src/systems/shop.system.ts`, `src/systems/labor/workshop.system.ts`.
  - `src/constants/protocol_keys.constants.ts`: canonical poison quality constants, `prevent_natural_ability_healing` tag constant, and `raw_venom_reagent` / `poison_source:` key builders.
- **Tier 2 — D&D 3.5e Cartridge (`src/rulesets/dnd35e/`):**
  - `afflictions/affliction_qualities.ts` (Step-1 SPOC: canonical quality enum/const, strict validator, merge/normalization, gripping degree resolver, Brew Potion SL/CL pricing table & calculator).
  - `afflictions/affliction_contagion.ts` (Step-1 SPOC: `triggerContagiousPoisonContactTransfer`).
  - `afflictions/affliction_crafting.ts` (corpse venom harvest profile resolver, `Craft (poisonmaking)` weekly check/progress/ruin/Alchemy `-4` substitution, `Brew Potion` magic-poison infusion execution, workshop completion hook).
  - Updates to `afflictions/{affliction_schemas,affliction_exposure,affliction_payload,affliction_progression,affliction_cure}.ts`, `magic/rest_recovery.ts`, `combat/{weapon_coating_resolver,weapon_coating_on_hit,strike_on_hit_effects,maneuvers_conditions}.ts`, `magic/spell_cast_resolver.ts`, `skills/dungeon_skill_verbs.ts`, `equipment/item_construction.ts`, `types/system/effect_system.types.ts`, `dnd35e_ruleset.ts`, `dnd35e_validator.ts`, `system_content_files.ts`, `cartridge/dnd35e_active_effects.ts`.
  - UI: `src/rendering/ui/cartridges/dnd35e/DnD35eWorkbenchModal.tsx`.
- **Tier 3 — System Content & Showcase Campaign (`public/data/`):**
  - `public/data/rulesets/dnd35e/skills/craft_poisonmaking.json`.
  - `public/data/rulesets/dnd35e/feats/brew_potion.json` (add `itemCreationProfile` with `kind: "potion"`).
  - `public/data/campaigns/default/{items.json,rules.json}` (add `raw_venom_gland`, `crafted_poison_vial`, `poisonmaking` workshop crafting recipe, and showcase poisonmaker workbench).

### "New Content Mod" Litmus Test
*"If a campaign author adds a brand-new venomous creature (`basilisk_viper.json` with a `poisonId: 'acidic_fang_venom'` rider) and a brand-new magic poison definition (`grim_rot.json` with `qualities: ['gripping:3', 'destructive', 'spell_resistant']`), would they have to edit a `.ts` file?"*
- **No.** Slaying `basilisk_viper` automatically emits a `venom_gland` corpse harvest priced at `1/6` of `acidic_fang_venom.marketPriceGp` and recognized as a raw-material discount by `Craft (poisonmaking)` and Workshop bills. `grim_rot` automatically enforces `gripping:3`, `destructive`, and `spell_resistant` via canonical quality tokens with zero content-ID checks.

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| **Add `craft_poisonmaking` skill JSON & `SKILL_IDS` entry** | `system_content_loader.ts`, `character_builder.ts` (`getEffectiveClassSkillIds` auto-expands `'craft'` to include `craft_poisonmaking`), `skills_matrix.test.ts` (`55 → 56` skill count assertion!). | Skill sheet UI, `resolveActorSkillCheck`, `dnd35e_validator.ts`. | Character creation/level-up tests, `docs/SSOT_DND35E.md`. |
| **Add `CorpseHarvestYieldOverride` & `RulesetContract.resolveCorpseHarvestProfiles`** | `spawnCorpseForSlainEntity` callers (combat kill pipeline, tests). | `harvestCorpseTag`, `spawnHarvestYieldItemForActor`, inventory serialization (save/load JSON). | `public/data/campaigns/default/items.json` (`raw_venom_gland`), `rules.json` (`corpseHarvestYields`), Classic ruleset (leaves optional hook undefined → zero impact). |
| **Add `ItemComponent.customBaseValue` / `coatingOverride` / `customMetadata`** | `spawnHarvestYieldItemForActor`, `affliction_crafting.ts`, `weapon_coating_resolver.ts`. | `resolveItemBaseValueInBaseUnits`, `getEffectiveItemPriceInBaseUnits`, `executeSellItem`, `weapon_coating_on_hit.ts`, item inspection tooltips, save JSON. | `default` campaign `crafted_poison_vial` template item. |
| **Extend `StatusProgressionState` with `qualities`, `grippingDegree`, `contagiousChargesRemaining`, `suppressPeriodicDamage`** | `exposeActorToAffliction`, `weapon_coating_on_hit.ts`, `weapon_coating_resolver.ts`. | `resolveDnD35eAfflictionStage`, `tryDnD35ePurgeStatusEffect`, `applyEightHourRestToActor`, `projectDnD35eActiveEffects` (HUD/tooltip stage & quality display), `triggerContagiousPoisonContactTransfer`. | All 4 contact transfer call sites (unarmed/natural strike, grapple, touch spell, Heal). |
| **Extend `DnD35ItemCreationProfileSchema` with `'potion'` & update `brew_potion.json`** | `system_content_loader.ts`, `dnd35e_validator.ts`. | `item_construction.ts`, `DnD35eWorkbenchModal.tsx`. | Existing item-construction tests (`item_construction.test.ts`). |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

1. **`Craft (poisonmaking)` progress rate (`gp/week` vs generic Craft `sp/week`):**
   - *Investigation:* Standard PHB `Craft` progresses in `sp/week` (`check × DC` sp), which makes crafting a 3,000 gp Wyvern Poison take ~100 weeks. **Complete Adventurer p. 97 explicitly overrides this for `Craft (poisonmaking)` to `gp/week`** (`check × DC` gp/week — e.g., check `20 × DC 17 = 340 gp/week`, ~9 weeks for Wyvern Poison). `docs/MILESTONES.md` line 3056 matches this exact RAW rule (`check × DC gp/week`). We will implement `gp/week` cleanly as a named constant (`POISONMAKING_PROGRESS_UNIT = 'gp'`).
2. **Exact interaction between `concentrated` (Maximize) and `potent` (+50% Empower):**
   - *Investigation:* Following D&D 3.5e RAW (PHB p. 98 Maximize + Empower):
     - `concentrated` alone → `maxVal = computeDiceExpressionMaximum(dice)`.
     - `potent` alone → `roll + Math.floor(roll * 0.5)` (i.e. `Math.floor(roll * 1.5)`).
     - `concentrated` + `potent` together → `maxVal + Math.floor(normalRoll * 0.5)` (avoids runaway double multiplication while remaining strictly better than either quality alone and 100% deterministic via shared `rng`).
3. **Exact interaction between `gripping:1..5` and `repeating`:**
   - *Investigation:*
     - A standard poison has 2 stages (initial + 1-minute secondary).
     - With **`gripping:N` only**: after the 1-minute secondary stage resolves, the poison remains active in `'repeating'` mode with `suppressPeriodicDamage: true`, `intervalTurns = turnsPerDay`, `recoverySavesRequired = N`, and `prevent_natural_ability_healing` in `grantedTags`. Daily Fortitude saves do **not** re-deal damage on failure; they only track consecutive successes toward `N` to end the grip (a failed save resets `consecutiveSuccesses = 0`, and `mounting` if present still escalates DC). `neutralize_poison` counts as `1` successful save (curing immediately if `consecutiveSuccesses + 1 >= N`).
     - With **`repeating` only**: after the 1-minute secondary stage resolves, the poison continues in `'repeating'` mode (`suppressPeriodicDamage: false`, `intervalTurns = turnsPerDay`, `recoverySavesRequired = 2` consecutive daily saves per Dragon #322). Each failed daily save deals the secondary payload again.
     - With **`gripping:N` + `repeating` together**: `suppressPeriodicDamage: false`, `recoverySavesRequired = Math.max(2, N)` (or `N` if `N >= 1` — using `N` directly when `gripping:N` is explicitly chosen, or `Math.max(2, N)`? Let's use `N` when `gripping:N` is present and `2` when `repeating` alone, or `Math.max(N, 2)` when both are present — documented clearly in `implementation_plan.md`!). Daily failed saves deal secondary damage AND reset consecutive saves; natural ability healing stays blocked until cleared.
4. **Why `Heal` triggers `contagious` 1-touch transfer, and infinite-epidemic prevention:**
   - *Investigation:* D&D 3.5e `Heal` (`First Aid`, `Treat Poison`, `Treat Disease`) requires physical skin-to-skin medical contact on a patient. Triggering `contagious` only when `patientId !== healerId` captures the classic tabletop trap of a healer touching a victim coated in contagious contact poison without precautions, while guaranteeing self-Heal never causes self-re-exposure.
   - *Loop prevention:* `StatusProgressionState.contagiousChargesRemaining` starts at `1`. When triggered, the charge drops to `0` on the carrier AND `'contagious'` is stripped from `transferredQualities` passed to `exposeActorToAffliction` on the contacted target — enforcing strictly 1-touch transfer with zero possibility of chain epidemics or save bloat.
5. **Corpse persistence after slain entity removal & multi-poison monsters:**
   - *Investigation:* `spawnCorpseForSlainEntity` runs while the victim entity still exists in `state.entities`, before corpse replacement/removal. Calling `ruleset.resolveCorpseHarvestProfiles?.(state, victimId)` right there captures the highest-market-value venomous natural-weapon rider (or deterministic first rider by ID) into `corpse.harvestYieldOverrides['venom_gland']` as pure JSON. No foreign-key `EntityId` reference to the dead monster is retained — safe across chunk sleep/wake and save/load!
